// Sounds made right here in the app (Web Audio, no recordings): rain, a crackling fire, ocean waves, wind, a
// summer night, soft noise, and music-box lullabies (old tunes everyone may use: Brahms' Lullaby, Twinkle
// Twinkle, Frère Jacques). Also the timer chime, his ringtone when he calls, and his own small system sounds
// (sig: his signature when he powers on, a tick while he works, a blip when he saves a memory, an upgrade, a hop
// between screens, a glitch).
// While he talks, whatever is playing dips so she can hear him.
export function createSounds() {
  let ctx = null;
  let master = null;
  let current = null;
  let stopTimer = null;
  let level = 0.7;
  const listeners = new Set();
  const ensure = () => {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      master = ctx.createGain();
      master.gain.value = 0;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  };

  // Looping noise: white, pink (softer highs) or brown (deep, like distant surf).
  const buffers = {};
  function noise(kind) {
    if (buffers[kind]) return buffers[kind];
    const len = ctx.sampleRate * 6;
    const b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        if (kind === 'white') d[i] = w * 0.5;
        else if (kind === 'pink') {
          b0 = 0.99886 * b0 + w * 0.0555179;
          b1 = 0.99332 * b1 + w * 0.0750759;
          b2 = 0.969 * b2 + w * 0.153852;
          b3 = 0.8665 * b3 + w * 0.3104856;
          b4 = 0.55 * b4 + w * 0.5329522;
          b5 = -0.7616 * b5 - w * 0.016898;
          d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
          b6 = w * 0.115926;
        } else {
          last = (last + 0.02 * w) / 1.02;
          d[i] = last * 3.5;
        }
      }
      // Fade the loop's ends into each other so it never clicks.
      const f = 2048;
      for (let i = 0; i < f; i++) {
        const t = i / f;
        d[i] = d[i] * t + d[len - f + i] * (1 - t);
      }
    }
    return (buffers[kind] = b);
  }
  function loop(kind, out) {
    const s = ctx.createBufferSource();
    s.buffer = noise(kind);
    s.loop = true;
    s.loopEnd = s.buffer.duration - 2048 / ctx.sampleRate;
    s.start(0, Math.random() * 5);
    s.connect(out);
    return s;
  }
  const filter = (type, freq, q = 0.7) => {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  };
  const gain = (v) => {
    const g = ctx.createGain();
    g.gain.value = v;
    return g;
  };
  const chain = (...nodes) => {
    for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]);
    return nodes[0];
  };
  // A short burst of noise (a raindrop, a crackle).
  function burst(at, { len = 0.03, freq = 3000, q = 1, vol = 0.1, type = 'bandpass', pan = 0 }, out) {
    const s = ctx.createBufferSource();
    s.buffer = noise('white');
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(vol, at + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, at + len);
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    chain(s, filter(type, freq, q), g, p, out);
    s.start(at, Math.random() * 5, len + 0.05);
  }
  // Runs fn every `ms` with the audio clock, for scheduling things a little ahead.
  function every(ms, fn) {
    fn();
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
  }

  // ---------- the soundscapes; each returns stop() ----------
  const SCAPES = {
    rain(out) {
      const nodes = [loop('pink', chain(filter('highpass', 500), filter('lowpass', 8000), gain(0.55), out)), loop('brown', chain(filter('lowpass', 700), gain(0.35), out))];
      const stop = every(100, () => {
        const t = ctx.currentTime + 0.1;
        for (let i = 0; i < 4 + Math.random() * 6; i++) burst(t + Math.random() * 0.1, { len: 0.01 + Math.random() * 0.03, freq: 1800 + Math.random() * 5000, q: 2 + Math.random() * 4, vol: 0.03 + Math.random() * 0.09, pan: Math.random() * 1.6 - 0.8 }, out);
      });
      return () => (stop(), nodes.forEach((n) => n.stop()));
    },
    fire(out) {
      const roar = gain(0.7);
      const nodes = [loop('brown', chain(filter('lowpass', 380), roar, out)), loop('white', chain(filter('bandpass', 2500, 0.6), gain(0.012), out))];
      const stop = every(120, () => {
        const t = ctx.currentTime + 0.12;
        roar.gain.setTargetAtTime(0.5 + Math.random() * 0.4, t, 0.4);
        const n = Math.random() < 0.15 ? 6 : Math.random() * 2.2;
        for (let i = 0; i < n; i++) burst(t + Math.random() * 0.12, { len: 0.004 + Math.random() * 0.012, freq: 1200 + Math.random() * 4500, q: 0.8, vol: 0.08 + Math.random() * 0.35, type: Math.random() < 0.5 ? 'highpass' : 'bandpass', pan: Math.random() * 1.2 - 0.6 }, out);
      });
      return () => (stop(), nodes.forEach((n) => n.stop()));
    },
    waves(out) {
      const g = gain(0.1);
      const lp = filter('lowpass', 400);
      const foamG = gain(0);
      const nodes = [loop('brown', chain(lp, g, out)), loop('pink', chain(filter('highpass', 1800), foamG, out))];
      let next = 0;
      const stop = every(500, () => {
        const now = ctx.currentTime;
        if (now < next) return;
        // One wave: it builds, breaks (bright foam) and draws back over the shingle.
        const len = 6 + Math.random() * 5;
        const t = now + 0.1;
        g.gain.setTargetAtTime(0.75 + Math.random() * 0.3, t, len * 0.18);
        lp.frequency.setTargetAtTime(1300 + Math.random() * 700, t, len * 0.18);
        foamG.gain.setTargetAtTime(0.12, t + len * 0.35, 0.4);
        g.gain.setTargetAtTime(0.12, t + len * 0.45, len * 0.16);
        lp.frequency.setTargetAtTime(350, t + len * 0.45, len * 0.18);
        foamG.gain.setTargetAtTime(0.0, t + len * 0.5, len * 0.12);
        next = now + len;
      });
      return () => (stop(), nodes.forEach((n) => n.stop()));
    },
    wind(out) {
      const bp = filter('bandpass', 400, 0.9);
      const g = gain(0.4);
      const nodes = [loop('pink', chain(bp, g, out)), loop('brown', chain(filter('lowpass', 250), gain(0.25), out))];
      const stop = every(2500, () => {
        const t = ctx.currentTime;
        bp.frequency.setTargetAtTime(220 + Math.random() * 700, t, 1.4);
        g.gain.setTargetAtTime(0.25 + Math.random() * 0.55, t, 1.2);
      });
      return () => (stop(), nodes.forEach((n) => n.stop()));
    },
    night(out) {
      const nodes = [loop('brown', chain(filter('lowpass', 300), gain(0.12), out))];
      // Two crickets, one each side, chirping in little trains of pulses.
      const crickets = [
        { f: 4300, pan: -0.6, next: 0 },
        { f: 4750, pan: 0.5, next: 0.4 },
      ];
      const stop = every(200, () => {
        const now = ctx.currentTime;
        for (const c of crickets) {
          while (c.next < now + 0.4) {
            const at = Math.max(c.next, now + 0.05);
            const pulses = 3 + Math.floor(Math.random() * 2);
            for (let i = 0; i < pulses; i++) {
              const o = ctx.createOscillator();
              o.frequency.value = c.f + Math.random() * 30;
              const g = ctx.createGain();
              const t = at + i * 0.034;
              g.gain.setValueAtTime(0, t);
              g.gain.linearRampToValueAtTime(0.045, t + 0.006);
              g.gain.linearRampToValueAtTime(0, t + 0.024);
              const p = ctx.createStereoPanner();
              p.pan.value = c.pan;
              chain(o, g, p, out);
              o.start(t);
              o.stop(t + 0.03);
            }
            c.next = at + 0.55 + Math.random() * 0.45 + (Math.random() < 0.1 ? 2 : 0);
          }
        }
      });
      return () => (stop(), nodes.forEach((n) => n.stop()));
    },
    noise(out) {
      const nodes = [loop('brown', chain(filter('lowpass', 900), gain(0.6), out))];
      return () => nodes.forEach((n) => n.stop());
    },
    lullaby(out) {
      const verb = reverb(out);
      let tune = Math.floor(Math.random() * TUNES.length);
      let next = ctx.currentTime + 0.3;
      let i = 0;
      const stop = every(250, () => {
        const now = ctx.currentTime;
        const notes = TUNES[tune].notes;
        const beat = TUNES[tune].beat;
        while (next < now + 0.6) {
          if (i >= notes.length) {
            i = 0;
            tune = (tune + 1) % TUNES.length;
            next += 2.5;
            break;
          }
          const [n, d] = notes[i++];
          if (n) tine(midi(n) + 12, next, verb);
          next += d * beat * (0.97 + Math.random() * 0.06);
        }
      });
      return () => stop();
    },
  };

  // A music-box tine: a bright attack and a long, slightly inharmonic ring.
  function tine(m, at, out) {
    const f = 440 * 2 ** ((m - 69) / 12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(0.22, at + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 2.6);
    g.connect(out);
    for (const [mult, v, decay] of [[1, 1, 2.6], [2, 0.18, 1.1], [3.98, 0.06, 0.5], [6.1, 0.03, 0.25]]) {
      const o = ctx.createOscillator();
      o.frequency.value = f * mult;
      const pg = ctx.createGain();
      pg.gain.setValueAtTime(v, at);
      pg.gain.exponentialRampToValueAtTime(0.0001, at + decay);
      o.connect(pg).connect(g);
      o.start(at);
      o.stop(at + 2.7);
    }
  }
  function reverb(out) {
    const c = ctx.createConvolver();
    const len = ctx.sampleRate * 2.4;
    const b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    }
    c.buffer = b;
    const dry = gain(0.8);
    const wet = gain(0.35);
    const input = gain(1);
    input.connect(dry).connect(out);
    input.connect(c).connect(wet).connect(out);
    return input;
  }

  function show() {
    for (const fn of listeners) fn(current?.name || null);
  }

  return {
    get playing() {
      return current?.name || null;
    },
    onChange(fn) {
      listeners.add(fn);
    },
    play(name, minutes = 0) {
      if (!SCAPES[name]) return false;
      ensure();
      this.stop(0.4);
      const out = ctx.createGain();
      out.connect(master);
      current = { name, out, stop: SCAPES[name](out) };
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(level, ctx.currentTime + 0.05, 1.2);
      clearTimeout(stopTimer);
      if (minutes > 0) stopTimer = setTimeout(() => this.stop(8), minutes * 60_000);
      show();
      return true;
    },
    // Fades out over `fade` seconds.
    stop(fade = 1.5) {
      clearTimeout(stopTimer);
      if (!current) return;
      const c = current;
      current = null;
      const t = ctx.currentTime;
      c.out.gain.setTargetAtTime(0, t, fade / 4);
      setTimeout(() => {
        try {
          c.stop();
          c.out.disconnect();
        } catch {}
      }, fade * 1000 + 300);
      show();
    },
    // He is talking: the sound dips (and comes back after).
    duck(on) {
      if (!ctx || !current) return;
      master.gain.setTargetAtTime(on ? level * 0.35 : level, ctx.currentTime, on ? 0.15 : 0.8);
    },
    // A timer is done: a bright three-note chime, three times.
    chime() {
      ensure();
      const out = gain(0.9);
      out.connect(ctx.destination);
      const t = ctx.currentTime + 0.05;
      for (let r = 0; r < 3; r++) [84, 88, 91].forEach((m, i) => tine(m - 12, t + r * 1.3 + i * 0.16, out));
      setTimeout(() => out.disconnect(), 6000);
    },
    // His ringtone: a soft rising four-note phrase, every three seconds until stopped.
    ring() {
      ensure();
      const out = gain(1.1);
      out.connect(ctx.destination);
      const phrase = () => {
        const t = ctx.currentTime + 0.05;
        [67, 71, 74, 79, 74, 79].forEach((m, i) => tine(m, t + i * 0.17, out));
      };
      phrase();
      const id = setInterval(phrase, 3000);
      return () => {
        clearInterval(id);
        out.gain.setTargetAtTime(0, ctx.currentTime, 0.1);
        setTimeout(() => out.disconnect(), 800);
      };
    },
    // His own sounds, all quiet and short. name: logo | think | done | fail | save | notice | upgrade | hop | glitch | file
    sig(name) {
      ensure();
      const out = gain(0.55);
      out.connect(ctx.destination);
      const t = ctx.currentTime + 0.03;
      const blip = (f, at, len = 0.07, v = 0.09, type = 'sine') => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = type;
        o.frequency.setValueAtTime(f, at);
        g.gain.setValueAtTime(0, at);
        g.gain.linearRampToValueAtTime(v, at + 0.006);
        g.gain.exponentialRampToValueAtTime(0.0001, at + len);
        o.connect(g).connect(out);
        o.start(at);
        o.stop(at + len + 0.05);
        return o;
      };
      const sweep = (at, len, f0, f1, v = 0.06) => {
        const n = ctx.createBufferSource();
        n.buffer = noise('pink');
        const f = ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.Q.value = 6;
        f.frequency.setValueAtTime(f0, at);
        f.frequency.exponentialRampToValueAtTime(f1, at + len);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, at);
        g.gain.linearRampToValueAtTime(v, at + len * 0.4);
        g.gain.linearRampToValueAtTime(0, at + len);
        n.connect(f).connect(g).connect(out);
        n.start(at);
        n.stop(at + len + 0.05);
      };
      const hz = (m) => 440 * 2 ** ((m - 69) / 12);
      let life = 1500;
      switch (name) {
        case 'logo':
          sweep(t, 0.9, 300, 2400, 0.05);
          [72, 79, 84, 91].forEach((m, i) => tine(m, t + 0.35 + i * 0.11, out));
          life = 3500;
          break;
        case 'think':
          blip(1320, t, 0.05, 0.035);
          break;
        case 'done':
          blip(hz(88), t, 0.09, 0.05);
          blip(hz(95), t + 0.07, 0.12, 0.045);
          break;
        case 'fail':
          blip(hz(79), t, 0.1, 0.05, 'triangle');
          blip(hz(74), t + 0.09, 0.16, 0.05, 'triangle');
          break;
        case 'save':
          blip(hz(84), t, 0.1, 0.06);
          blip(hz(91), t + 0.08, 0.1, 0.05);
          blip(hz(96), t + 0.16, 0.22, 0.04);
          break;
        case 'notice':
          tine(79, t, out);
          life = 3000;
          break;
        case 'upgrade':
          sweep(t, 1.2, 200, 3200, 0.05);
          [67, 72, 76, 79, 84, 88].forEach((m, i) => tine(m, t + 0.2 + i * 0.09, out));
          life = 4000;
          break;
        case 'hop':
          sweep(t, 0.55, 500, 4000, 0.08);
          blip(hz(91), t + 0.45, 0.12, 0.05);
          break;
        case 'glitch': {
          const n = ctx.createBufferSource();
          n.buffer = noise('white');
          const g = ctx.createGain();
          g.gain.setValueAtTime(0, t);
          for (let i = 0; i < 8; i++) g.gain.setValueAtTime(i % 2 ? 0 : 0.05, t + i * 0.035);
          g.gain.setValueAtTime(0, t + 0.3);
          n.connect(g).connect(out);
          n.start(t);
          n.stop(t + 0.35);
          blip(110, t + 0.02, 0.25, 0.04, 'square');
          break;
        }
        case 'file':
          blip(hz(45), t, 1.4, 0.05, 'sine');
          [81, 77, 74, 81].forEach((m, i) => tine(m, t + 0.25 + i * 0.22, out));
          life = 4000;
          break;
        default:
          break;
      }
      setTimeout(() => out.disconnect(), life);
    },
    names: Object.keys(SCAPES),
  };
}

const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const midi = (n) => {
  const m = /^([A-G])(#|b)?(\d)$/.exec(n);
  return 12 * (+m[3] + 1) + NOTE[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
};
const tune = (s) => s.trim().split(/\s+/).map((x) => {
  const [n, d] = x.split(':');
  return [n === 'r' ? null : n, +d || 1];
});
// Old tunes that belong to everyone.
const TUNES = [
  // Brahms, Wiegenlied (1868)
  { beat: 0.62, notes: tune('E4:.5 E4:.5 G4:2 E4:.5 E4:.5 G4:2 E4:.5 G4:.5 C5:1 B4:1.5 A4:.5 A4:1 G4:2 D4:.5 E4:.5 F4:1 D4:1 D4:.5 E4:.5 F4:2 D4:.5 F4:.5 B4:.5 A4:.5 G4:1 B4:1 C5:2 C4:.5 C4:.5 C5:2 A4:.5 F4:.5 G4:2 E4:.5 C4:.5 F4:1 G4:1 A4:1 G4:2 C4:.5 C4:.5 C5:2 A4:.5 F4:.5 G4:2 E4:.5 C4:.5 F4:1 E4:.5 D4:.5 C4:3') },
  // Twinkle, Twinkle, Little Star (traditional)
  { beat: 0.6, notes: tune('C4 C4 G4 G4 A4 A4 G4:2 F4 F4 E4 E4 D4 D4 C4:2 G4 G4 F4 F4 E4 E4 D4:2 G4 G4 F4 F4 E4 E4 D4:2 C4 C4 G4 G4 A4 A4 G4:2 F4 F4 E4 E4 D4 D4 C4:3') },
  // Frère Jacques (traditional), slowly
  { beat: 0.62, notes: tune('C4 D4 E4 C4 C4 D4 E4 C4 E4 F4 G4:2 E4 F4 G4:2 G4:.5 A4:.5 G4:.5 F4:.5 E4 C4 G4:.5 A4:.5 G4:.5 F4:.5 E4 C4 C4 G3 C4:2 C4 G3 C4:3') },
];
