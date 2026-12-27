// Audio: microphone capture, gapless playback of the bear's streamed voice, and the analysis that
// drives the mouth (loudness) and mouth shape (brightness).

// His voice on its way out: the low rumble a phone's speaker cannot play taken off (it only muddies the words and
// costs loudness), a touch of presence where words are made, and a gentle leveller so every piece of a reply, and
// every speech model, comes out about as loud as the rest; a limiter on the end so nothing ever crackles.
// makeup: the leveller's make-up gain (tuned so ordinary speech comes out about as loud as before).
export function voiceChain(ctx, { makeup = 0.8 } = {}) {
  const low = ctx.createBiquadFilter();
  low.type = 'highpass';
  low.frequency.value = 110;
  low.Q.value = 0.7;
  const presence = ctx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = 3200;
  presence.Q.value = 0.9;
  presence.gain.value = 2.5;
  const level = ctx.createDynamicsCompressor();
  level.threshold.value = -34;
  level.knee.value = 12;
  level.ratio.value = 3.5;
  level.attack.value = 0.006;
  level.release.value = 0.3;
  const gain = ctx.createGain();
  gain.gain.value = makeup;
  const limit = ctx.createDynamicsCompressor();
  limit.threshold.value = -6;
  limit.knee.value = 0;
  limit.ratio.value = 20;
  limit.attack.value = 0.001;
  limit.release.value = 0.08;
  // and whatever still gets past it rounded off gently below full scale (as tape would), never clipped hard
  const soft = ctx.createWaveShaper();
  const curve = new Float32Array(1025);
  for (let i = 0; i < curve.length; i++) {
    const x = i / 512 - 1; // the curve spans input -1..1 (beyond that it holds its ends)
    const a = Math.abs(x);
    curve[i] = Math.sign(x) * (a <= 0.8 ? a : 0.8 + 0.18 * Math.tanh((a - 0.8) / 0.18));
  }
  soft.curve = curve;
  low.connect(presence).connect(level).connect(gain).connect(limit).connect(soft);
  return { input: low, output: soft };
}

const BARGE_IN_FADE_MS = 40;

export class Audio {
  constructor() {
    this.ctx = null;
    this.nextTime = 0;
    this.sources = new Set();
    this.playGain = null;
    this.fading = new Set();
    this.mic = null;
    this.micLevel = 0;
    this.onChunk = null;
  }

  async ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'interactive' });
      this.out = this.ctx.createGain();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.smoothingTimeConstant = 0.35;
      const voice = voiceChain(this.ctx);
      this.out.connect(voice.input);
      voice.output.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
      this.td = new Float32Array(this.analyser.fftSize);
      this.fd = new Uint8Array(this.analyser.frequencyBinCount);
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    return this.ctx;
  }

  // ---------- microphone ----------
  async startMic(onChunk) {
    await this.ensure();
    if (this.mic) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    if (!this.workletLoaded) {
      await this.ctx.audioWorklet.addModule('/js/mic-worklet.js');
      this.workletLoaded = true;
    }
    const src = this.ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(this.ctx, 'mic-capture');
    const sink = this.ctx.createGain();
    sink.gain.value = 0;
    src.connect(node);
    node.connect(sink);
    sink.connect(this.ctx.destination);
    node.port.onmessage = (e) => {
      this.micLevel = this.micLevel * 0.6 + e.data.level * 0.4;
      onChunk?.(e.data.pcm, e.data.level);
    };
    this.mic = { stream, src, node, sink };
  }

  stopMic() {
    if (!this.mic) return;
    this.mic.node.port.onmessage = null;
    try {
      this.mic.src.disconnect();
      this.mic.node.disconnect();
      this.mic.sink.disconnect();
    } catch {}
    for (const t of this.mic.stream.getTracks()) t.stop();
    this.mic = null;
    this.micLevel = 0;
  }

  // ---------- playback ----------
  playPCM(buf, rate = 24000) {
    if (!this.ctx) return;
    const i16 = new Int16Array(buf);
    if (!i16.length) return;
    const ab = this.ctx.createBuffer(1, i16.length, rate);
    const ch = ab.getChannelData(0);
    for (let i = 0; i < i16.length; i++) ch[i] = i16[i] / 32768;
    this.schedule(ab);
  }

  async playEncoded(base64) {
    await this.ensure();
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const ab = await this.ctx.decodeAudioData(bytes.buffer);
    this.schedule(ab);
    return ab.duration;
  }

  schedule(ab) {
    if (!this.playGain) {
      this.playGain = this.ctx.createGain();
      this.playGain.gain.value = 1;
      this.playGain.connect(this.out);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = ab;
    src.connect(this.playGain);
    const now = this.ctx.currentTime;
    // A small cushion on the first chunk avoids clicks when chunks arrive slightly late.
    if (this.nextTime < now + 0.02) this.nextTime = now + 0.06;
    src._startTime = this.nextTime;
    src.start(this.nextTime);
    this.nextTime += ab.duration;
    const sources = this.sources;
    sources.add(src);
    src.onended = () => sources.delete(src);
  }

  get playing() {
    return !!this.ctx && this.nextTime > this.ctx.currentTime + 0.01;
  }

  get remaining() {
    return this.ctx ? Math.max(0, this.nextTime - this.ctx.currentTime) : 0;
  }

  // Smoothly ramp the active playback gain down (~40 ms by default) before stopping and clearing
  // the queue, so barge-in interruptions trail off cleanly without an audible click.
  stopPlayback(fadeMs = BARGE_IN_FADE_MS) {
    const ctx = this.ctx;
    const sources = this.sources;
    const gainNode = this.playGain;
    this.sources = new Set();
    this.playGain = null;
    if (ctx) this.nextTime = ctx.currentTime;
    if (!ctx || (!sources.size && !gainNode)) return;

    const fadeSec = Math.max(0, Number(fadeMs) || 0) / 1000;
    if (fadeSec > 0 && gainNode && sources.size) {
      const now = ctx.currentTime;
      const stopAt = now + fadeSec + 0.005;
      const g = gainNode.gain;
      try {
        g.cancelScheduledValues(now);
        g.setValueAtTime(g.value, now);
        g.linearRampToValueAtTime(0, now + fadeSec);
      } catch {}

      const pending = [];
      for (const s of sources) {
        if (typeof s._startTime === 'number' && s._startTime >= stopAt) {
          try {
            s.stop();
          } catch {}
          try {
            s.disconnect();
          } catch {}
        } else {
          try {
            s.stop(stopAt);
          } catch {
            try {
              s.stop();
            } catch {}
          }
          pending.push(s);
        }
      }

      let done = false;
      const entry = {
        timer: null,
        cleanup: () => {
          if (done) return;
          done = true;
          clearTimeout(entry.timer);
          this.fading.delete(entry);
          for (const s of pending) {
            try {
              s.stop();
            } catch {}
            try {
              s.disconnect();
            } catch {}
          }
          try {
            gainNode.disconnect();
          } catch {}
        },
      };
      this.fading.add(entry);
      entry.timer = setTimeout(entry.cleanup, Math.ceil((fadeSec + 0.02) * 1000));
      entry.timer?.unref?.();
    } else {
      for (const s of sources) {
        try {
          s.stop();
        } catch {}
        try {
          s.disconnect();
        } catch {}
      }
      try {
        gainNode?.disconnect();
      } catch {}
    }
  }

  // Loudness 0..1 and brightness 0..1 of what is playing right now.
  outputLevels() {
    if (!this.ctx || !this.playing) return [0, 0.5];
    this.analyser.getFloatTimeDomainData(this.td);
    let s = 0;
    for (let i = 0; i < this.td.length; i++) s += this.td[i] * this.td[i];
    const rms = Math.sqrt(s / this.td.length);
    this.analyser.getByteFrequencyData(this.fd);
    const binHz = this.ctx.sampleRate / this.analyser.fftSize;
    let lo = 0;
    let hi = 0;
    for (let i = 1; i < this.fd.length; i++) {
      const hz = i * binHz;
      if (hz < 300 || hz > 6000) continue;
      if (hz < 1800) lo += this.fd[i];
      else hi += this.fd[i];
    }
    const bright = hi / (lo + hi + 1);
    this.outLevel = Math.min(1, rms * 5.5);
    return [this.outLevel, Math.min(1, bright * 2.2)];
  }

  // Loudness of what is playing in three bands, 0..1 each: low ~80-500 Hz, mid ~500-2000 Hz, high ~2-6 kHz
  // (the bear's mouth shapes: ah / ee / oo / closed). Uses the spectrum read by outputLevels() this frame.
  outputBands() {
    const b = (this.bands ||= [0, 0, 0]);
    b[0] = b[1] = b[2] = 0;
    if (!this.ctx || !this.playing || !this.outLevel) return b;
    const binHz = this.ctx.sampleRate / this.analyser.fftSize;
    const min = this.analyser.minDecibels, span = this.analyser.maxDecibels - min;
    const n = [0, 0, 0];
    for (let i = 1; i < this.fd.length; i++) {
      const hz = i * binHz;
      if (hz < 80 || hz > 6000) continue;
      const k = hz < 500 ? 0 : hz < 2000 ? 1 : 2;
      b[k] += 10 ** ((min + (this.fd[i] / 255) * span) / 20); // byte dB -> amplitude
      n[k]++;
    }
    // per-band average, tilted up a little toward the highs (speech falls off with frequency)
    const tilt = [1, 1.8, 3.2];
    let max = 1e-9;
    for (let k = 0; k < 3; k++) max = Math.max(max, (b[k] = (b[k] / (n[k] || 1)) * tilt[k]));
    for (let k = 0; k < 3; k++) b[k] = Math.min(1, (b[k] / max) * this.outLevel);
    return b;
  }
}
