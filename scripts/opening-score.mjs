#!/usr/bin/env node
// The music for the opening-night show (server/opening.js, public/js/opening.js), made here from nothing: no
// samples, no downloads, every instrument is a few lines of maths. About 97 seconds in F major, a waltz at
// 80 beats a minute (a bar is 2.25 s), and each act of the show starts on a bar line:
//   bars  0-7   the overture: a music box under the spotlight, a timpani roll and a cymbal swell, the curtain
//   bars  8-19  he wakes up: a big warm chord as the curtain opens, then light pizzicato under his lines
//   bars 20-35  the magic lantern: the theme on a felt piano with a harp, twice, the second time fuller
//   bars 36-42  the finale: a celesta lifts the last photo into its frame, the theme once more, home
//   node scripts/opening-score.mjs [out-dir]     (default data/opening; writes score.m4a, or score.wav)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const SR = 44100;
const LEN = 100;
const N = SR * LEN;
const dry = [new Float32Array(N), new Float32Array(N)];
const wet = [new Float32Array(N), new Float32Array(N)];
const BEAT = 0.75;
const BAR = 3 * BEAT;
const T = (bar, beat = 0) => bar * BAR + beat * BEAT;
const mtof = (m) => 440 * 2 ** ((m - 69) / 12);
const TAU = Math.PI * 2;

// the same score every time
let seed = 20261212;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const jit = (a) => (rnd() * 2 - 1) * a;

function bus(pan, send) {
  const a = ((Math.max(-1, Math.min(1, pan)) + 1) * Math.PI) / 4;
  return { l: Math.cos(a), r: Math.sin(a), s: send };
}
function out(i, v, b) {
  if (i < 0 || i >= N) return;
  dry[0][i] += v * b.l;
  dry[1][i] += v * b.r;
  wet[0][i] += v * b.l * b.s;
  wet[1][i] += v * b.r * b.s;
}

// ------------------------------------------------------------------------------------------------ instruments
// Struck and plucked bars: a few partials that each die away at their own rate, and a tiny click.
function bell(t, m, vel, partials, { pan = 0, send = 0.35, atk = 0.0015, click = 0.04, len = 4 } = {}) {
  const f = mtof(m);
  const b = bus(pan, send);
  const i0 = Math.round((t + jit(0.006)) * SR);
  const n = Math.round(len * SR);
  const ps = partials.filter(([r]) => f * r < 17000).map(([r, a, d]) => [TAU * f * r, a, d, rnd() * TAU]);
  for (let k = 0; k < n; k++) {
    const tt = k / SR;
    let s = 0;
    for (const [w, a, d, ph] of ps) s += a * Math.exp(-tt / d) * Math.sin(w * tt + ph);
    const env = Math.min(1, tt / atk) * (k > n - 0.25 * SR ? (n - k) / (0.25 * SR) : 1);
    if (tt < 0.004) s += click * (rnd() * 2 - 1) * (1 - tt / 0.004);
    out(i0 + k, s * env * vel, b);
  }
}
const musicBox = (t, m, vel = 0.5, o = {}) =>
  bell(t, m, vel, [[1, 1, 2.4], [1.0018, 0.35, 2.0], [2, 0.12, 1.0], [5.4, 0.08, 0.3], [8.93, 0.03, 0.1]], { send: 0.4, len: 4.5, ...o });
const celesta = (t, m, vel = 0.4, o = {}) => bell(t, m, vel, [[1, 1, 1.5], [2, 0.07, 0.5], [4, 0.15, 0.2], [6.98, 0.03, 0.07]], { send: 0.5, atk: 0.003, click: 0.015, len: 3.5, ...o });

// A felt piano: two slightly detuned strings, partials a little sharp, a soft hammer, a damper at the end.
function piano(t, m, vel, dur, { pan = 0, send = 0.3 } = {}) {
  const f0 = mtof(m);
  const b = bus(pan, send);
  const i0 = Math.round((t + jit(0.008)) * SR);
  const tau1 = Math.min(7, 3.4 * (262 / f0) ** 0.5);
  const n = Math.round((dur + 0.9) * SR);
  const ps = [];
  for (let h = 1; h <= 12; h++) {
    const fh = h * f0 * Math.sqrt(1 + 0.00025 * h * h);
    if (fh > 15000) break;
    const amp = (1 / h ** 1.5) * Math.exp(-(h - 1) * (0.55 - 0.3 * vel)) * (h === 1 ? 1 : 0.9);
    const tau = tau1 / (1 + 0.5 * (h - 1));
    for (const det of [1, 2 ** (0.8 / 1200)]) ps.push([TAU * fh * det, amp * 0.5, tau, rnd() * TAU]);
  }
  let lp = 0;
  for (let k = 0; k < n; k++) {
    const tt = k / SR;
    let s = 0;
    for (const [w, a, tau, ph] of ps) s += a * (0.55 * Math.exp(-tt / (tau * 0.22)) + 0.45 * Math.exp(-tt / tau)) * Math.sin(w * tt + ph);
    const atk = tt < 0.008 ? 0.5 - 0.5 * Math.cos((Math.PI * tt) / 0.008) : 1;
    const rel = tt > dur ? Math.exp(-(tt - dur) / 0.2) : 1;
    if (tt < 0.03) {
      lp += 0.12 * ((rnd() * 2 - 1) - lp);
      s += lp * 0.25 * (1 - tt / 0.03);
    }
    out(i0 + k, s * atk * rel * vel, b);
  }
}

// A band-limited sawtooth.
const blep = (p, dt) => (p < dt ? ((p /= dt), p + p - p * p - 1) : p > 1 - dt ? ((p = (p - 1) / dt), p * p + p + p + 1) : 0);

// Strings: each note a few detuned saws through a soft low-pass, slow to swell and slow to fade, with vibrato.
// `bright` opens the filter; `brass` adds a quick filter bloom at the start (the big chord as the curtain opens).
function strings(t0, t1, notes, vel, { atk = 1.2, rel = 1.6, bright = 0.45, pan = 0, spread = 0.7, send = 0.55, brass = 0 } = {}) {
  const n = Math.round((t1 - t0 + rel * 3) * SR);
  const i0 = Math.round(t0 * SR);
  const per = vel / Math.sqrt(5) / notes.length ** 0.35;
  notes.forEach((m, j) => {
    const f = mtof(m);
    const p0 = pan + (notes.length > 1 ? (j / (notes.length - 1)) * 2 - 1 : 0) * spread * 0.5;
    [-9, -4, 0, 4, 9].forEach((cents, v) => {
      const b = bus(p0 + (v - 2) * 0.08, send);
      const fv = f * 2 ** (cents / 1200);
      let ph = rnd();
      let ic1 = 0;
      let ic2 = 0;
      const vibRate = 4.8 + rnd() * 0.8;
      const vibPh = rnd() * TAU;
      let a1 = 0;
      let a2 = 0;
      let a3 = 0;
      const k2 = 1.3;
      const setCut = (fc) => {
        const g = Math.tan((Math.PI * Math.min(fc, 16000)) / SR);
        a1 = 1 / (1 + g * (g + k2));
        a2 = g * a1;
        a3 = g * a2;
      };
      const baseCut = Math.min(7000, fv * (1.6 + 4 * bright));
      setCut(baseCut);
      for (let k = 0; k < n; k++) {
        const tt = k / SR;
        if (brass && (k & 31) === 0) setCut(baseCut * (1 + brass * 5 * Math.exp(-tt / 0.35) * Math.min(1, tt / 0.05)));
        const vib = 1 + (2 ** ((7 * Math.min(1, tt / 1.2) * Math.sin(TAU * vibRate * tt + vibPh)) / 1200) - 1);
        const dt = (fv * vib) / SR;
        ph += dt;
        if (ph >= 1) ph -= 1;
        const x = 2 * ph - 1 - blep(ph, dt);
        const v3 = x - ic2;
        const v1 = a1 * ic1 + a2 * v3;
        const v2 = ic2 + a2 * ic1 + a3 * v3;
        ic1 = 2 * v1 - ic1;
        ic2 = 2 * v2 - ic2;
        const up = tt < atk ? Math.sin(((Math.PI / 2) * tt) / atk) ** 2 : 1;
        const end = t1 - t0;
        const down = tt > end ? Math.exp(-(tt - end) / (rel / 2.3)) : 1;
        out(i0 + k, v2 * up * down * per, b);
      }
    });
  });
}

// A plucked string (Karplus-Strong, tuned with an all-pass): the harp, and with a short ring the pizzicato.
function pluck(t, m, vel, { pan = 0, send = 0.4, ring = 3, bright = 0.6 } = {}) {
  const f = mtof(m);
  const b = bus(pan, send);
  const P = SR / f;
  let L = Math.floor(P - 0.5);
  let d = P - 0.5 - L;
  if (d < 0.1) {
    L -= 1;
    d += 1;
  }
  const C = (1 - d) / (1 + d);
  const buf = new Float32Array(L);
  let lp = 0;
  let mean = 0;
  for (let k = 0; k < L; k++) {
    lp += bright * ((rnd() * 2 - 1) - lp);
    buf[k] = lp;
    mean += lp;
  }
  mean /= L;
  for (let k = 0; k < L; k++) buf[k] -= mean;
  const loss = 0.001 ** (1 / (f * ring));
  const i0 = Math.round((t + jit(0.006)) * SR);
  const n = Math.round(Math.min(ring * 1.2, 6) * SR);
  let idx = 0;
  let prev = 0;
  let ax = 0;
  let ay = 0;
  // the string's sound through a soft low-pass, so the pluck is a pluck and not a scratch
  const lpA = 1 - Math.exp((-TAU * Math.min(4500, f * 7)) / SR);
  let lo = 0;
  for (let k = 0; k < n; k++) {
    lo += lpA * (buf[idx] - lo);
    const x = lo;
    const raw = buf[idx];
    const avg = 0.5 * (raw + prev) * loss;
    prev = raw;
    const y = C * avg + ax - C * ay;
    ax = avg;
    ay = y;
    buf[idx] = y;
    idx = idx + 1 === L ? 0 : idx + 1;
    const fade = k > n - 0.2 * SR ? (n - k) / (0.2 * SR) : 1;
    out(i0 + k, x * vel * fade, b);
  }
}
const harp = (t, m, vel = 0.35, o = {}) => pluck(t, m, vel, { ring: 3.2, bright: 0.55, send: 0.45, ...o });
const pizz = (t, m, vel = 0.3, o = {}) => pluck(t, m, vel, { ring: 0.45, bright: 0.3, send: 0.35, ...o });

// Timpani: the drum's own (not quite harmonic) modes, a pitch that settles, a soft mallet.
function timp(t, m, vel, { pan = -0.15, send = 0.45 } = {}) {
  const f = mtof(m);
  const b = bus(pan, send);
  const modes = [[1, 1, 1.7], [1.504, 0.45, 0.95], [1.742, 0.3, 0.7], [2, 0.22, 0.6], [2.245, 0.12, 0.45], [2.494, 0.08, 0.35]];
  const i0 = Math.round(t * SR);
  const n = Math.round(2.5 * SR);
  const ph = modes.map(() => rnd() * TAU);
  let lp = 0;
  for (let k = 0; k < n; k++) {
    const tt = k / SR;
    const bend = 1 + 0.02 * Math.exp(-tt / 0.03);
    let s = 0;
    modes.forEach(([r, a, dcy], j) => (s += a * Math.exp(-tt / dcy) * Math.sin(TAU * f * r * bend * tt + ph[j])));
    if (tt < 0.02) {
      lp += 0.06 * ((rnd() * 2 - 1) - lp);
      s += lp * 1.5 * (1 - tt / 0.02);
    }
    const fade = k > n - 0.3 * SR ? (n - k) / (0.3 * SR) : 1;
    out(i0 + k, s * vel * Math.min(1, tt / 0.002) * fade, b);
  }
}

// A suspended cymbal on soft mallets: noise through a few ringing bands, swelling up to `peak`, then let ring.
function cymbal(t0, peak, vel, ringOut = 2.8, { pan = 0.2, send = 0.5 } = {}) {
  const b = bus(pan, send);
  const bands = [3150, 4700, 6900, 9800].map((fc) => {
    const w = (TAU * fc) / SR;
    const r = 0.985;
    return { b1: 2 * r * Math.cos(w), b2: -r * r, y1: 0, y2: 0 };
  });
  let hp = 0;
  let last = 0;
  const i0 = Math.round(t0 * SR);
  const n = Math.round((peak - t0 + ringOut * 2) * SR);
  const up = peak - t0;
  for (let k = 0; k < n; k++) {
    const tt = k / SR;
    const x = rnd() * 2 - 1;
    hp = 0.85 * (hp + x - last);
    last = x;
    let s = hp * 0.35;
    for (const q of bands) {
      const y = 0.02 * x + q.b1 * q.y1 + q.b2 * q.y2;
      q.y2 = q.y1;
      q.y1 = y;
      s += y * 0.5;
    }
    const env = tt < up ? (tt / up) ** 2.6 : Math.exp(-(tt - up) / ringOut);
    out(i0 + k, s * env * vel, b);
  }
}

// The lantern's projector starting up: a motor and the shutter's flutter, soon very quiet.
function projector(t0, t1) {
  const b = bus(0.1, 0.25);
  const i0 = Math.round(t0 * SR);
  const n = Math.round((t1 - t0) * SR);
  let bp = 0;
  let bp2 = 0;
  for (let k = 0; k < n; k++) {
    const tt = k / SR;
    const spin = Math.min(1, tt / 0.8);
    const level = (tt < 3 ? 1 : Math.max(0.12, 1 - (tt - 3) / 3)) * (k > n - 1.5 * SR ? (n - k) / (1.5 * SR) : 1);
    const rate = 16 * spin + 2;
    const phase = (tt * rate) % 1;
    const x = rnd() * 2 - 1;
    bp += 0.25 * (x - bp);
    bp2 += 0.25 * (bp - bp2);
    const tick = phase < 0.08 ? (1 - phase / 0.08) * (bp - bp2) * 1.2 : 0;
    const motor = 0.25 * Math.sin(TAU * 55 * spin * tt) + 0.12 * Math.sin(TAU * 110 * spin * tt) + 0.05 * bp;
    out(i0 + k, (tick + motor * 0.4) * level * 0.08, b);
  }
}

// ------------------------------------------------------------------------------------------------ the score
const CH = {
  F: { bass: 41, pad: [48, 53, 57, 60], arp: [41, 48, 57, 60, 65, 60] },
  CE: { bass: 40, pad: [48, 55, 60, 64], arp: [40, 48, 55, 60, 64, 60] },
  Dm7: { bass: 38, pad: [45, 53, 57, 60], arp: [38, 45, 53, 57, 60, 57] },
  Bb: { bass: 34, pad: [46, 53, 58, 62], arp: [34, 46, 53, 58, 62, 58] },
  Gm7: { bass: 43, pad: [50, 53, 58, 62], arp: [43, 50, 53, 58, 62, 58] },
  BbC: { bass: 36, pad: [46, 53, 58, 62], arp: [36, 46, 53, 58, 62, 58] },
  C7: { bass: 36, pad: [48, 52, 55, 58], arp: [36, 48, 52, 55, 58, 55] },
  C7sus: { bass: 36, pad: [48, 53, 55, 58], arp: [36, 48, 53, 55, 58, 55] },
};
// The theme (eight bars of three beats) and the ending it has the second time.
const THEME = [
  [[69, 1], [72, 1], [77, 1]],
  [[76, 2], [74, 1]],
  [[72, 2], [69, 1]],
  [[70, 3]],
  [[67, 1], [70, 1], [74, 1]],
  [[77, 2], [76, 1]],
  [[74, 1], [72, 1], [69, 1]],
  [[67, 3]],
];
const THEME_END = [[[67, 1], [70, 1], [74, 1]], [[77, 2], [74, 1]], [[76, 1.5], [77, 0.5], [79, 1]], [[77, 3]]];
const PROG1 = ['F', 'CE', 'Dm7', 'Bb', 'Gm7', 'BbC', 'Dm7', 'C7'];
const PROG2 = ['F', 'CE', 'Dm7', 'Bb', 'Gm7', 'Bb', 'C7', 'F'];

function melody(bar0, bars, play) {
  bars.forEach((notes, i) => {
    let beat = 0;
    for (const [m, len] of notes) {
      play(T(bar0 + i, beat), m, len * BEAT, beat === 0);
      beat += len;
    }
  });
}
const padBars = (bar0, prog, vel, o = {}) => prog.forEach((c, i) => strings(T(bar0 + i), T(bar0 + i + 1) + 0.15, CH[c].pad, vel, { atk: 0.9, rel: 1.2, ...o }));

// --- Act I, the overture (0 - 18 s)
strings(0.2, T(2), [41, 48, 57], 0.2, { atk: 3.5, rel: 1.5, bright: 0.25 });
[[0.7, 84], [1.35, 89], [2.1, 93], [2.9, 86], [3.6, 91], [4.2, 96]].forEach(([t, m], i) => celesta(t, m, 0.1 + 0.02 * (i % 3), { pan: jit(0.7) }));
padBars(2, ['F', 'CE', 'Dm7', 'Bb'], 0.17, { bright: 0.3 });
melody(2, THEME.slice(0, 4), (t, m, len, first) => musicBox(t, m + 12, first ? 0.42 : 0.36, { pan: 0.1 }));
[65, 64, 62, 58].forEach((m, i) => musicBox(T(2 + i), m, 0.22, { pan: -0.15 }));
strings(T(6), T(7) + 0.2, CH.Gm7.pad, 0.22, { atk: 1.6, rel: 1.0, bright: 0.35 });
strings(T(7), T(8) + 0.05, CH.C7sus.pad.concat([36]), 0.3, { atk: 1.5, rel: 0.5, bright: 0.5 });
for (let t = T(6), i = 0; t < T(8) - 0.04; t += 0.062 + jit(0.006), i++) {
  const k = (t - T(6)) / (T(8) - T(6));
  timp(t, 36, 0.05 + 0.32 * k ** 2.2, { pan: -0.2 + (i % 2) * 0.06 });
}
cymbal(T(6), T(8), 0.55, 2.6);
// the harp's sweep up into the curtain opening
const SCALE = [53, 55, 57, 58, 60, 62, 64, 65, 67, 69, 70, 72, 74, 76, 77, 79, 81, 82, 84, 86, 88, 89];
SCALE.forEach((m, i) => harp(T(7, 1.4) + (i / SCALE.length) * (T(8) - T(7, 1.4) - 0.05), m, 0.16 + 0.12 * (i / SCALE.length), { pan: -0.4 + (0.8 * i) / SCALE.length, ring: 2 }));

// --- Act II, he wakes up (18 - 45 s)
timp(T(8), 41, 0.5);
cymbal(T(8) - 0.01, T(8), 0.0001, 2.4);
strings(T(8), T(9, 1), [41, 48, 53, 57, 60, 65, 69], 0.34, { atk: 0.06, rel: 2.6, bright: 0.55, brass: 0.8 });
strings(T(8), T(10), [29, 41], 0.24, { atk: 0.05, rel: 2.5, bright: 0.3 });
strings(T(9), T(10) + 0.4, [48, 53, 57], 0.14, { atk: 1.2, rel: 1.6, bright: 0.3 });
[84, 81, 77].forEach((m, i) => celesta(19.0 + i * 0.42, m, 0.22 - i * 0.03, { pan: 0.3 }));
const WALTZ = ['F', 'F', 'Bb', 'F', 'Dm7', 'Gm7', 'C7', 'F'];
WALTZ.forEach((c, i) => {
  const bar = 10 + i;
  const ch = CH[c];
  pizz(T(bar), ch.bass + 12 * (ch.bass < 40 ? 1 : 0), 0.6, { pan: -0.25 });
  for (const beat of [1, 2]) for (const m of ch.pad.slice(1, 3)) pizz(T(bar, beat), m + 12, 0.27, { pan: 0.25 });
  strings(T(bar), T(bar + 1) + 0.15, ch.pad, 0.13, { atk: 0.8, rel: 1.2, bright: 0.25 });
});
[[13, 0, 81], [13, 1, 84], [13, 2, 89], [16, 0, 79], [16, 1, 82], [16, 2, 88], [17, 0, 89]].forEach(([bar, beat, m]) => celesta(T(bar, beat), m, 0.2, { pan: 0.35 }));
strings(T(18), T(19) + 0.2, CH.Bb.pad, 0.2, { atk: 1.0, rel: 1.4, bright: 0.3 });
[89, 86, 82, 77, 74, 70].forEach((m, i) => celesta(T(18) + i * 0.375, m, 0.2 - i * 0.015, { pan: 0.3 - i * 0.1 }));
strings(T(19), T(20) + 0.3, CH.BbC.pad.concat([36]), 0.17, { atk: 0.8, rel: 1.2, bright: 0.25 });
projector(43.6, 52);

// --- Act III, the magic lantern (45 - 81 s)
// first time: the felt piano alone over a harp and a quiet string bed
padBars(20, PROG1, 0.17, { bright: 0.3 });
PROG1.forEach((c, i) => CH[c].arp.forEach((m, k) => harp(T(20 + i, k * 0.5), m, k ? 0.2 : 0.28, { pan: -0.35 + k * 0.12 })));
melody(20, THEME, (t, m, len, first) => piano(t, m, first ? 0.58 : 0.52, len * 0.95, { pan: 0.08 }));
// second time: fuller, the piano's left hand waltzing, a cello line underneath, swelling toward the last photo
padBars(28, PROG2, 0.18, { bright: 0.4 });
PROG2.forEach((c, i) => {
  const bar = 28 + i;
  const ch = CH[c];
  const lift = 0.85 + (0.3 * i) / 7;
  ch.arp.forEach((m, k) => harp(T(bar, k * 0.5), m + 12, (k ? 0.08 : 0.11) * lift, { pan: -0.45 + k * 0.1 }));
  piano(T(bar), ch.bass + (ch.bass < 38 ? 12 : 0), 0.4 * lift, BAR * 0.9, { pan: -0.2 });
  for (const beat of [1, 2]) for (const m of ch.pad.slice(1)) piano(T(bar, beat), m, 0.22 * lift, BEAT * 0.8, { pan: -0.1 });
});
const CELLO = [57, 55, 53, 53, 58, 62, 58, 57];
CELLO.forEach((m, i) => strings(T(28 + i), T(29 + i) + 0.1, [m], 0.16 + 0.02 * i, { atk: 0.5, rel: 0.9, bright: 0.45, pan: -0.3, spread: 0 }));
melody(28, THEME.slice(0, 4).concat(THEME_END), (t, m, len, first) => {
  piano(t, m, first ? 0.68 : 0.6, len * 0.95, { pan: 0.08 });
  if (t > T(31.9)) strings(t, t + len * 0.95, [m], 0.1, { atk: 0.15, rel: 0.5, bright: 0.5, pan: 0.2, spread: 0 });
});

// --- Act IV, the finale (81 - 97 s)
strings(T(36), T(37) + 0.2, CH.Dm7.pad, 0.15, { atk: 1.0, rel: 1.2, bright: 0.35 });
strings(T(37), T(38) + 0.2, CH.Bb.pad, 0.16, { atk: 0.8, rel: 1.2, bright: 0.35 });
piano(T(36), 41, 0.35, 2.0, { pan: -0.2 });
[48, 57, 65].forEach((m, i) => piano(T(36) + 0.09 * (i + 1), m, 0.25, 2.0, { pan: -0.1 + i * 0.1 }));
[77, 81, 84, 89, 93, 96].forEach((m, i) => celesta(T(36) + i * 0.5625, m, 0.12 + i * 0.015, { pan: -0.4 + i * 0.16 }));
// the photo lands in its frame
const LAND = T(37.5);
celesta(LAND, 89, 0.3, { pan: 0.25 });
celesta(LAND + 0.012, 96, 0.2, { pan: 0.3 });
musicBox(LAND, 89, 0.3, { pan: 0.2 });
[77, 81, 84, 89].forEach((m, i) => harp(LAND + 0.05 + i * 0.05, m, 0.12, { pan: 0.1 + i * 0.1 }));
padBars(38, ['F', 'CE'], 0.13, { bright: 0.3 });
melody(38, THEME.slice(0, 2), (t, m, len, first) => musicBox(t, m + 12, first ? 0.36 : 0.3, { pan: 0.1 }));
strings(T(40), T(41) + 0.2, CH.Bb.pad.concat([34]), 0.17, { atk: 1.0, rel: 1.3, bright: 0.35 });
CH.Bb.arp.forEach((m, k) => harp(T(40, k * 0.5), m, 0.12, { pan: -0.3 + k * 0.1 }));
strings(T(41), T(42) + 1.6, [41, 48, 55, 57, 60, 67], 0.2, { atk: 1.1, rel: 3.2, bright: 0.35 });
piano(T(41), 29, 0.3, 4.5, { pan: -0.2 });
[41, 48, 57, 65].forEach((m, i) => piano(T(41) + 0.1 * (i + 1), m, 0.24, 4.5, { pan: -0.15 + i * 0.1 }));
musicBox(T(42), 89, 0.3, { pan: 0.15 });
musicBox(T(42) + 0.75, 84, 0.18, { pan: 0.05 });

// ------------------------------------------------------------------------------------------------ the hall
// Freeverb: eight damped combs and four all-passes a side, a large warm room.
function reverb(input, spread) {
  const combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617].map((d) => ({ buf: new Float32Array(d + spread), i: 0, store: 0 }));
  const aps = [556, 441, 341, 225].map((d) => ({ buf: new Float32Array(d + spread), i: 0 }));
  const fb = 0.86;
  const damp = 0.3;
  const o = new Float32Array(N);
  for (let k = 0; k < N; k++) {
    const x = input[k] * 0.015;
    let s = 0;
    for (const c of combs) {
      const y = c.buf[c.i];
      c.store = y * (1 - damp) + c.store * damp;
      c.buf[c.i] = x + c.store * fb;
      c.i = c.i + 1 === c.buf.length ? 0 : c.i + 1;
      s += y;
    }
    for (const a of aps) {
      const b = a.buf[a.i];
      a.buf[a.i] = s + b * 0.5;
      s = b - s;
      a.i = a.i + 1 === a.buf.length ? 0 : a.i + 1;
    }
    o[k] = s;
  }
  return o;
}
const rl = reverb(wet[0], 0);
const rr = reverb(wet[1], 23);
const mix = [new Float32Array(N), new Float32Array(N)];
for (let c = 0; c < 2; c++) {
  const r = c ? rr : rl;
  let hpx = 0;
  let hpy = 0;
  for (let k = 0; k < N; k++) {
    const x = dry[c][k] + r[k] * 0.9;
    hpy = 0.9957 * (hpy + x - hpx);
    hpx = x;
    mix[c][k] = hpy;
  }
}
// level: the loudest moment just under full scale, the odd peak rounded off rather than clipped
let peak = 0;
for (let c = 0; c < 2; c++) for (let k = 0; k < N; k++) peak = Math.max(peak, Math.abs(mix[c][k]));
const gain = 0.92 / (peak || 1);
const soft = (x) => (Math.abs(x) < 0.8 ? x : Math.sign(x) * (0.8 + 0.2 * Math.tanh((Math.abs(x) - 0.8) / 0.2)));
// the last second and a half fades out
for (let c = 0; c < 2; c++)
  for (let k = 0; k < N; k++) {
    const tail = k > N - 1.5 * SR ? (N - k) / (1.5 * SR) : 1;
    mix[c][k] = soft(mix[c][k] * gain) * tail;
  }

// how loud each act is (for checking)
const rms = (a, b) => {
  let s = 0;
  for (let c = 0; c < 2; c++) for (let k = Math.round(a * SR); k < Math.round(b * SR); k++) s += mix[c][k] ** 2;
  return (10 * Math.log10(s / (2 * (b - a) * SR) + 1e-12)).toFixed(1);
};
console.log(`levels (dBFS RMS): overture ${rms(0, 18)}, waking ${rms(18, 45)}, lantern ${rms(45, 63)} / ${rms(63, 81)}, finale ${rms(81, 97)}; peak before levelling ${(20 * Math.log10(peak)).toFixed(1)} dB`);

// ------------------------------------------------------------------------------------------------ the file
const dir = path.resolve(process.argv[2] || path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'data', 'opening'));
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const wavPath = path.join(dir, 'score.wav');
const pcm = Buffer.alloc(44 + N * 4);
pcm.write('RIFF', 0);
pcm.writeUInt32LE(36 + N * 4, 4);
pcm.write('WAVEfmt ', 8);
pcm.writeUInt32LE(16, 16);
pcm.writeUInt16LE(1, 20);
pcm.writeUInt16LE(2, 22);
pcm.writeUInt32LE(SR, 24);
pcm.writeUInt32LE(SR * 4, 28);
pcm.writeUInt16LE(4, 32);
pcm.writeUInt16LE(16, 34);
pcm.write('data', 36);
pcm.writeUInt32LE(N * 4, 40);
for (let k = 0; k < N; k++)
  for (let c = 0; c < 2; c++) {
    const d = (rnd() - rnd()) / 32768;
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round((mix[c][k] + d) * 32767))), 44 + k * 4 + c * 2);
  }
fs.writeFileSync(wavPath, pcm, { mode: 0o600 });
const m4a = path.join(dir, 'score.m4a');
const tryRun = (cmd, args) => {
  try {
    execFileSync(cmd, args, { stdio: 'ignore' });
    return fs.existsSync(m4a) && fs.statSync(m4a).size > 10000;
  } catch {
    return false;
  }
};
fs.rmSync(m4a, { force: true });
if (tryRun('afconvert', ['-f', 'm4af', '-d', 'aac', '-b', '192000', '-q', '127', wavPath, m4a]) || tryRun('ffmpeg', ['-y', '-loglevel', 'error', '-i', wavPath, '-c:a', 'aac', '-b:a', '192k', m4a])) {
  fs.chmodSync(m4a, 0o600);
  fs.rmSync(wavPath);
  console.log(`wrote ${m4a} (${Math.round(fs.statSync(m4a).size / 1024)} KB)`);
} else console.log(`wrote ${wavPath} (no AAC encoder here; the WAV works too, just bigger)`);
