// Audio: microphone capture, gapless playback of the bear's streamed voice, and the analysis that
// drives the mouth (loudness) and mouth shape (brightness).
export class Audio {
  constructor() {
    this.ctx = null;
    this.nextTime = 0;
    this.sources = new Set();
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
      this.out.connect(this.analyser);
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
    const src = this.ctx.createBufferSource();
    src.buffer = ab;
    src.connect(this.out);
    const now = this.ctx.currentTime;
    // A small cushion on the first chunk avoids clicks when chunks arrive slightly late.
    if (this.nextTime < now + 0.02) this.nextTime = now + 0.06;
    src.start(this.nextTime);
    this.nextTime += ab.duration;
    this.sources.add(src);
    src.onended = () => this.sources.delete(src);
  }

  get playing() {
    return !!this.ctx && this.nextTime > this.ctx.currentTime + 0.01;
  }

  get remaining() {
    return this.ctx ? Math.max(0, this.nextTime - this.ctx.currentTime) : 0;
  }

  stopPlayback() {
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {}
    }
    this.sources.clear();
    if (this.ctx) this.nextTime = this.ctx.currentTime;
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
    return [Math.min(1, rms * 5.5), Math.min(1, bright * 2.2)];
  }
}
