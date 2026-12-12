// The theatre's own sounds for opening night (opening.js), made here in code rather than recorded: the house
// murmuring before the lights go down, the projector's motor and the clunk of each slide, applause for the
// curtain call, the whoosh of a rose. Each returns an AudioBuffer for the given context.

// a small seeded random, so each sound is the same every time it is made
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

// RBJ biquad band-pass (constant 0 dB peak), run over a Float32Array in place
function bandpass(x, sr, f, q) {
  const w = (2 * Math.PI * f) / sr;
  const al = Math.sin(w) / (2 * q);
  const a0 = 1 + al;
  const b0 = al / a0;
  const b2 = -al / a0;
  const a1 = (-2 * Math.cos(w)) / a0;
  const a2 = (1 - al) / a0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = b0 * x[i] + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = y;
    x[i] = y;
  }
  return x;
}

function lowpass1(x, sr, f) {
  const a = 1 - Math.exp((-2 * Math.PI * f) / sr);
  let y = 0;
  for (let i = 0; i < x.length; i++) x[i] = y += a * (x[i] - y);
  return x;
}

function normalise(chs, peak) {
  let m = 1e-9;
  for (const c of chs) for (let i = 0; i < c.length; i++) m = Math.max(m, Math.abs(c[i]));
  for (const c of chs) for (let i = 0; i < c.length; i++) c[i] *= peak / m;
}

function buffer(ctx, chs) {
  const b = ctx.createBuffer(chs.length, chs[0].length, ctx.sampleRate);
  chs.forEach((c, i) => b.copyToChannel(c, i));
  return b;
}

// A hall's reverb: decaying stereo noise, for a ConvolverNode.
export function hall(ctx, seconds = 1.6) {
  const sr = ctx.sampleRate;
  const n = Math.round(sr * seconds);
  const r = rng(7);
  const chs = [new Float32Array(n), new Float32Array(n)];
  for (const c of chs) {
    for (let i = 0; i < n; i++) c[i] = (r() * 2 - 1) * Math.exp((-6.2 * i) / n) * (i < sr * 0.012 ? i / (sr * 0.012) : 1);
    lowpass1(c, sr, 5200);
  }
  normalise(chs, 0.5);
  return buffer(ctx, chs);
}

// Many people clapping: each clapper has their own hands (pitch, brightness), pace and place in the room.
// `swell` (0..1 over the buffer) says how many are clapping when.
export function applause(ctx, seconds, swell = (u) => Math.min(1, u * 6) * (1 - Math.max(0, u - 0.75) * 4)) {
  const sr = ctx.sampleRate;
  const n = Math.round(sr * seconds);
  const r = rng(42);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const people = 34;
  const clap = Math.round(sr * 0.05);
  const tmp = new Float32Array(clap);
  for (let p = 0; p < people; p++) {
    const f = 900 + r() * 1700;
    const q = 0.8 + r() * 1.4;
    const tau = sr * (0.004 + r() * 0.006);
    const rate = 3.2 + r() * 2.2;
    const pan = r();
    const gain = 0.35 + r() * 0.65;
    const keen = r(); // how soon they join in
    // their own clap sound, made once and varied a little each time
    for (let i = 0; i < clap; i++) tmp[i] = (r() * 2 - 1) * Math.exp(-i / tau);
    bandpass(tmp, sr, f, q);
    let t = r() * 0.4;
    while (t < seconds) {
      const u = t / seconds;
      if (r() < swell(u) * (0.55 + 0.45 * keen)) {
        const at = Math.round(t * sr);
        const g = gain * (0.7 + r() * 0.3);
        const gl = g * Math.cos((pan * Math.PI) / 2);
        const gr = g * Math.sin((pan * Math.PI) / 2);
        for (let i = 0; i < clap && at + i < n; i++) {
          L[at + i] += tmp[i] * gl;
          R[at + i] += tmp[i] * gr;
        }
      }
      t += (1 / rate) * (0.85 + r() * 0.3);
    }
  }
  // (the hiss off the top: hands, not static)
  lowpass1(L, sr, 7500);
  lowpass1(R, sr, 7500);
  normalise([L, R], 0.9);
  return buffer(ctx, [L, R]);
}

// A house full of people talking quietly before the show: many voices, none of them words.
export function murmur(ctx, seconds) {
  const sr = ctx.sampleRate;
  const n = Math.round(sr * seconds);
  const r = rng(11);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const voice = new Float32Array(n);
  const f2 = new Float32Array(n);
  for (let v = 0; v < 14; v++) {
    for (let i = 0; i < n; i++) voice[i] = r() * 2 - 1;
    f2.set(voice);
    // two formants, somewhere in the range of a speaking voice
    bandpass(voice, sr, 350 + r() * 450, 3);
    bandpass(f2, sr, 1000 + r() * 1300, 4);
    // syllables: soft bumps, in phrases with pauses
    const env = new Float32Array(n);
    let t = r() * 0.5;
    while (t < seconds) {
      const phrase = 0.8 + r() * 2.2;
      const end = Math.min(seconds, t + phrase);
      while (t < end) {
        const len = 0.09 + r() * 0.16;
        const a = Math.round(t * sr);
        const m = Math.round(len * sr);
        const h = 0.5 + r() * 0.5;
        for (let i = 0; i < m && a + i < n; i++) env[a + i] = Math.max(env[a + i], h * Math.sin((Math.PI * i) / m) ** 2);
        t += len + r() * 0.06;
      }
      t += 0.3 + r() * 1.1;
    }
    const pan = r();
    const g = (0.5 + r() * 0.5) / Math.sqrt(14);
    for (let i = 0; i < n; i++) {
      const s = (voice[i] + 0.6 * f2[i]) * env[i] * g;
      L[i] += s * Math.cos((pan * Math.PI) / 2);
      R[i] += s * Math.sin((pan * Math.PI) / 2);
    }
  }
  lowpass1(L, sr, 2600);
  lowpass1(R, sr, 2600);
  normalise([L, R], 0.8);
  return buffer(ctx, [L, R]);
}

// The projector: a small motor's hum with the shutter's flutter, made to loop.
export function motor(ctx, seconds = 4) {
  const sr = ctx.sampleRate;
  const n = Math.round(sr * seconds);
  const r = rng(5);
  const c = new Float32Array(n);
  const noise = new Float32Array(n);
  for (let i = 0; i < n; i++) noise[i] = r() * 2 - 1;
  bandpass(noise, sr, 1800, 0.7);
  // whole numbers of cycles over the loop, so it joins without a click
  const f0 = Math.round(47 * seconds) / seconds;
  const flutter = Math.round(18 * seconds) / seconds;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const hum = Math.sin(2 * Math.PI * f0 * t) * 0.5 + Math.sin(2 * Math.PI * 2 * f0 * t) * 0.3 + Math.sin(2 * Math.PI * 3 * f0 * t) * 0.12;
    const shutter = 0.5 + 0.5 * Math.sin(2 * Math.PI * flutter * t);
    c[i] = hum * 0.5 + noise[i] * (0.25 + 0.5 * shutter ** 3);
  }
  // fade the noise's own ends into each other
  const x = Math.round(sr * 0.05);
  for (let i = 0; i < x; i++) {
    const k = i / x;
    c[i] = c[i] * k + c[n - x + i] * (1 - k);
  }
  normalise([c], 0.6);
  return buffer(ctx, [c.subarray(0, n - x)]);
}

// The slide carrier sliding across and dropping into place: a dull clunk with a rattle.
export function clunk(ctx) {
  const sr = ctx.sampleRate;
  const n = Math.round(sr * 0.32);
  const r = rng(3);
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const slide = t < 0.12 ? (r() * 2 - 1) * 0.18 * Math.sin((Math.PI * t) / 0.12) : 0;
    const hit = t >= 0.12 ? Math.exp(-(t - 0.12) * 55) * (Math.sin(2 * Math.PI * 140 * t) * 0.8 + (r() * 2 - 1) * 0.5) : 0;
    c[i] = slide + hit;
  }
  lowpass1(c, sr, 3200);
  normalise([c], 0.7);
  return buffer(ctx, [c]);
}

// A rose thrown from the stalls: a soft rush of air.
export function whoosh(ctx) {
  const sr = ctx.sampleRate;
  const n = Math.round(sr * 0.55);
  const r = rng(9);
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = r() * 2 - 1;
  bandpass(c, sr, 900, 0.6);
  for (let i = 0; i < n; i++) {
    const u = i / n;
    c[i] *= Math.sin(Math.PI * u) ** 2 * (0.6 + 0.4 * Math.sin(Math.PI * u * 2.2));
  }
  normalise([c], 0.6);
  return buffer(ctx, [c]);
}
