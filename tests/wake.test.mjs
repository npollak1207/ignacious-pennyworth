// The "Hey Ignacious" matcher, fed synthetic speech-like sounds: vowel-ish segments (a pitch with two
// formant peaks) and a hiss for the "sh". Three slightly different takes train it; it must wake on a fourth
// take of the same phrase and stay asleep for a different phrase, for a hum, and for silence.
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.document ??= { addEventListener() {}, visibilityState: 'visible', querySelector: () => null };
globalThis.localStorage ??= { getItem: () => null, setItem() {} };
globalThis.performance ??= { now: () => Date.now() };
const { Wake, frameFeatures, normalise, thresholdFor, dtw } = await import('../public/js/wake.js');

const SR = 16000;
function rng(seed) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
// segments: [ms, f0, F1, F2] (f0 0 = hiss)
function speak(segments, seed) {
  const r = rng(seed);
  const stretch = 0.9 + r() * 0.2;
  const pitch = 0.95 + r() * 0.1;
  const out = [];
  const pad = () => {
    for (let i = 0; i < SR * 0.35; i++) out.push((r() - 0.5) * 0.002);
  };
  pad();
  let phase = 0;
  for (const [ms, f0, F1, F2] of segments) {
    const n = Math.round((ms / 1000) * SR * stretch * (0.93 + r() * 0.14));
    for (let i = 0; i < n; i++) {
      const env = Math.min(1, i / 160, (n - i) / 160);
      let v = 0;
      if (!f0) v = (r() - 0.5) * 0.5;
      else {
        phase += (2 * Math.PI * f0 * pitch) / SR;
        for (let h = 1; h * f0 * pitch < 4000; h++) {
          const f = h * f0 * pitch;
          const g = Math.exp(-(((f - F1) / 160) ** 2)) + 0.7 * Math.exp(-(((f - F2) / 220) ** 2)) + 0.03;
          v += (g * Math.sin(h * phase)) / 6;
        }
      }
      out.push(v * env + (r() - 0.5) * 0.004);
    }
  }
  pad();
  return Float32Array.from(out);
}
const HEY = [[180, 130, 550, 1900], [90, 130, 350, 2300], [110, 125, 400, 2100], [140, 120, 700, 1200], [100, 120, 350, 1300], [130, 0], [160, 115, 500, 1500], [90, 0]];
const OTHER = [[220, 140, 300, 900], [160, 140, 800, 1300], [200, 0], [180, 130, 300, 2400], [150, 125, 650, 1100]];

function featuresOf(samples) {
  const frames = [];
  for (let off = 0; off + 400 <= samples.length; off += 160) {
    const f = frameFeatures(samples.subarray(off, off + 400));
    if (f.e > -45) frames.push(f.c);
  }
  return normalise(frames);
}

function listener(takes) {
  const fired = [];
  const w = new Wake({}, () => fired.push(1));
  w.tpl = { feats: takes, thr: thresholdFor(takes) };
  w.cool = 0;
  const feed = (samples) => {
    for (let i = 0; i + 160 <= samples.length; i += 160) w.push(samples.subarray(i, i + 160));
  };
  return { w, fired, feed };
}

test('features: 12 coefficients per 10 ms frame, mean-normalised', () => {
  const f = featuresOf(speak(HEY, 1));
  assert.ok(f.length > 60 && f.length < 160, `frames ${f.length}`);
  assert.equal(f[0].length, 12);
  for (let k = 0; k < 12; k++) assert.ok(Math.abs(f.reduce((a, x) => a + x[k], 0) / f.length) < 0.01);
});

test('dtw: a take is closer to another take of the same phrase than to a different phrase', () => {
  const a = featuresOf(speak(HEY, 2));
  const b = featuresOf(speak(HEY, 3));
  const c = featuresOf(speak(OTHER, 4));
  assert.ok(dtw(a, b) < dtw(a, c), `${dtw(a, b)} vs ${dtw(a, c)}`);
});

// Training goes through the same listener as waking does, exactly as in the app.
function train(seeds) {
  const takes = [];
  const w = new Wake({}, () => {});
  w.training = (feats) => takes.push(feats);
  for (const seed of seeds) {
    const x = speak(HEY, seed);
    for (let i = 0; i + 160 <= x.length; i += 160) w.push(x.subarray(i, i + 160));
  }
  return takes;
}

test('wakes on the trained phrase, not on another phrase, a hum or silence', () => {
  const takes = train([11, 12, 13]);
  assert.equal(takes.length, 3, 'each training take is one segment');
  assert.ok(thresholdFor(takes) > 0);
  let woke = 0;
  for (const seed of [21, 22, 23, 24, 25]) {
    const { fired, feed } = listener(takes);
    feed(speak(HEY, seed));
    woke += fired.length ? 1 : 0;
  }
  assert.ok(woke >= 4, `woke on ${woke} of 5 takes of the phrase`);
  let false_ = 0;
  for (const seed of [31, 32, 33, 34, 35]) {
    const { fired, feed } = listener(takes);
    feed(speak(OTHER, seed));
    false_ += fired.length;
  }
  assert.equal(false_, 0, 'woke on a different phrase');
  const hum = listener(takes);
  hum.feed(speak([[1400, 110, 300, 600]], 41));
  hum.feed(new Float32Array(SR * 2));
  assert.equal(hum.fired.length, 0, 'woke on a hum or silence');
});

test('training reports where each take is in the stream (the speech model cuts its templates there)', () => {
  const w = new Wake({}, () => {});
  const got = [];
  w.training = (feats, info) => got.push(info);
  const x = speak(HEY, 91);
  for (let i = 0; i + 160 <= x.length; i += 160) w.push(x.subarray(i, i + 160));
  assert.equal(got.length, 1);
  // speak() pads 0.35 s before and after the phrase
  const pad = SR * 0.35;
  assert.ok(Math.abs(got[0].start - pad) < SR * 0.08, `start ${got[0].start}`);
  assert.ok(Math.abs(got[0].end - (x.length - pad)) < SR * 0.1, `end ${got[0].end} of ${x.length}`);
  // the audio of the take can be cut back out of the last seconds
  const cut = w.cut(got[0].start, got[0].end);
  assert.equal(cut.length, got[0].end - got[0].start);
  assert.ok(cut.some((v) => Math.abs(v) > 0.05));
});

test('without a speech model the simple matcher is the one listening', () => {
  const { w } = listener(train([11, 12, 13]));
  assert.equal(w.mode, 'simple');
  assert.equal(w.ready, true);
});
