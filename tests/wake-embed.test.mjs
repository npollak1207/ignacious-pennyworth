// The speech-embedding wake detector's logic, without the models: made-up embedding sequences stand in for what
// wake-worker.js produces. A "phrase" is a fixed path through embedding space; takes of it wobble and run faster
// or slower; other words take other paths.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { endDtw, distances, prep, prepAll, templateOf, enroll, EmbedDetector, withNoise, SPEECH_MEAN, DIM, STEP, OPTS } from '../public/js/senses/wake-embed.js';

function rng(seed) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const gauss = (r) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
// a path of k points in embedding space (around the speech mean, like real embeddings)
function path(seed, k = 12) {
  const r = rng(seed);
  return Array.from({ length: k }, () => Float32Array.from({ length: DIM }, (_, d) => SPEECH_MEAN[d] + gauss(r) * 8));
}
// one recording: silence-ish, then the path (stretched by speed, with wobble), then silence-ish
function say(pathPts, seed, { speed = 1, wobble = 2.5, pre = 10, post = 10 } = {}) {
  const r = rng(seed);
  const quiet = () => Float32Array.from({ length: DIM }, (_, d) => SPEECH_MEAN[d] * 0.3 + gauss(r) * 3);
  const frames = [];
  for (let i = 0; i < pre; i++) frames.push(quiet());
  const n = Math.round(pathPts.length / speed);
  const start = frames.length;
  for (let i = 0; i < n; i++) {
    const p = pathPts[Math.min(pathPts.length - 1, Math.floor(i * speed))];
    frames.push(p.map((v) => v + gauss(r) * wobble));
  }
  const end = frames.length;
  for (let i = 0; i < post; i++) frames.push(quiet());
  const embs = new Float32Array(frames.length * DIM);
  frames.forEach((f, i) => embs.set(f, i * DIM));
  const ends = Float64Array.from(frames, (_, i) => (i + 1) * STEP);
  // the phrase's audio starts ~0.4 s before its first embedding window ends, and ends at its last one
  return { embs, ends, start: (start + 1) * STEP - 6400, end: end * STEP };
}

const PHRASE = path(1);
const OTHER = path(2);
const takes = [11, 12, 13, 14, 15].map((s, i) => say(PHRASE, s, { speed: [1, 0.9, 1.1, 1, 0.95][i] }));

test('distance: the same words at another speed are close, other words are far', () => {
  const a = templateOf(takes[0], takes[0].start, takes[0].end);
  assert.ok(a.length >= 8, `template of ${a.length}`);
  const dSame = Math.min(...distances(prepAll(say(PHRASE, 21, { speed: 0.85 }).embs), [a]));
  const dOther = Math.min(...distances(prepAll(say(OTHER, 22).embs), [a]));
  assert.ok(dSame < 0.2, `same ${dSame}`);
  assert.ok(dOther > 0.6, `other ${dOther}`);
  assert.ok(endDtw(a, a) < 1e-6);
  assert.equal(endDtw(a, a.slice(0, 3)), Infinity, 'too little history to judge');
  // prep centres and normalises
  const v = prep(PHRASE[0]);
  assert.ok(Math.abs(v.reduce((s, x) => s + x * x, 0) - 1) < 1e-5);
});

test('enroll: threshold between her own takes and what must not wake him', () => {
  const model = enroll(takes);
  assert.equal(model.templates.length, 5);
  assert.ok(model.thr > Math.max(...model.loo.slice().sort((a, b) => a - b).slice(0, -1)), 'looser than her takes');
  assert.ok(model.thr < 0.5);
  // something close to the phrase heard in the room caps the threshold
  const near = say(PHRASE.map((p, i) => (i < 6 ? p : OTHER[i])), 31);
  const capped = enroll(takes, [{ embs: near.embs }]);
  assert.ok(capped.thr <= model.thr);
  assert.ok(capped.neg !== null && capped.thr <= capped.neg * 0.85 + 1e-9);
  // stored as plain numbers (it goes into localStorage)
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(model)));
});

test('enroll: one take unlike the others is dropped; too little to learn from is refused', () => {
  const odd = say(OTHER, 41);
  const model = enroll([...takes.slice(0, 4), odd]);
  assert.equal(model.dropped, 1);
  assert.equal(model.templates.length, 4);
  // a click: hardly anything between where it starts and ends
  const click = say(PHRASE.slice(0, 1), 42, { post: 0 });
  const tiny = { ...click, start: click.end - STEP, end: click.end - STEP };
  assert.throws(() => enroll([tiny, tiny, tiny]), /too short|quiet/);
});

// Streams a recording through the detector the way the app does (one embedding per 80 ms).
function listen(det, rec, t0 = 0, offset = 0) {
  const out = [];
  for (let i = 0; i < rec.ends.length; i++) {
    const end = rec.ends[i] + offset;
    out.push(det.push(rec.embs.subarray(i * DIM, (i + 1) * DIM), end, t0 + (end / 16000) * 1000));
  }
  return out;
}

test('detector: wakes once on the phrase (slow or fast), never on other words or quiet', () => {
  const model = enroll(takes);
  for (const [seed, speed] of [[51, 1], [52, 0.85], [53, 1.15]]) {
    const r = listen(new EmbedDetector(model), say(PHRASE, seed, { speed }));
    assert.equal(r.filter((x) => x.fired).length, 1, `speed ${speed}`);
    assert.ok(Math.max(...r.map((x) => x.score)) >= 1);
  }
  for (const seed of [61, 62, 63]) {
    const r = listen(new EmbedDetector(model), say(path(seed), seed));
    assert.equal(r.filter((x) => x.fired).length, 0);
    assert.ok(Math.max(...r.map((x) => x.score)) < 1);
  }
});

test('detector: a short refractory period, then it can wake again', () => {
  const model = enroll(takes);
  const det = new EmbedDetector(model);
  const a = say(PHRASE, 71, { post: 2 });
  const b = say(PHRASE, 72, { pre: 2 });
  const first = listen(det, a);
  // the same phrase again right away (well inside 1.5 s): ignored
  const again = listen(det, say(PHRASE, 73, { pre: 0, post: 0 }), 0, a.ends.at(-1));
  assert.equal(first.filter((x) => x.fired).length + again.filter((x) => x.fired).length, 1);
  // a few seconds later: wakes again
  const later = listen(det, b, 0, a.ends.at(-1) + 16000 * 5);
  assert.equal(later.filter((x) => x.fired).length, 1);
});

test('detector: a gap in the stream starts the history afresh', () => {
  const model = enroll(takes);
  const det = new EmbedDetector(model);
  const rec = say(PHRASE, 81, { pre: 0, post: 0 });
  const half = Math.floor(rec.ends.length / 2);
  // first half, then a 2 s gap (the gate closed), then the second half: no match across the gap
  const out = [];
  for (let i = 0; i < rec.ends.length; i++) {
    const end = rec.ends[i] + (i >= half ? 32000 : 0);
    out.push(det.push(rec.embs.subarray(i * DIM, (i + 1) * DIM), end, end / 16));
  }
  assert.equal(out.filter((x) => x.fired).length, 0);
});

test('noisy copies: quiet pink noise at the asked level under her voice, the same every time', () => {
  // half a second of quiet, then a second of "voice" (a tone), then quiet
  const x = Float32Array.from({ length: 16000 * 2 }, (_, i) => (i > 8000 && i < 24000 ? 0.3 * Math.sin(i / 7) : 0));
  const y = withNoise(x, 15, 3);
  assert.equal(y.length, x.length);
  assert.deepEqual(withNoise(x, 15, 3), y, 'deterministic');
  let nn = 0;
  for (let i = 0; i < x.length; i++) nn += (y[i] - x[i]) ** 2;
  const noise = Math.sqrt(nn / x.length);
  const voice = 0.3 / Math.SQRT2;
  const db = 20 * Math.log10(voice / noise);
  assert.ok(Math.abs(db - 15) < 1.5, `${db.toFixed(1)} dB below her voice`);
  assert.ok(Number.isFinite(withNoise(new Float32Array(100))[0]), 'too short to measure is still fine');
});

test('enroll: noisy copies of each take become extra templates; the threshold still comes from the clean takes', () => {
  const takes = [11, 12, 13, 14, 15].map((s) => say(PHRASE, s));
  const plain = enroll(takes);
  // a "noisy" copy: the same take, pulled a little towards the speech mean
  const noisy = takes.map((t, k) => ({ ...t, noisy: { ...say(PHRASE, 100 + k, { wobble: 4 }), start: t.start, end: t.end } }));
  const both = enroll(noisy);
  assert.equal(both.templates.length, plain.templates.length * 2);
  assert.equal(both.noisy, plain.templates.length);
  assert.deepEqual(both.loo, plain.loo);
  assert.equal(both.thr, plain.thr);
  // a take wobblier than any clean take is still recognised thanks to them
  const rough = say(PHRASE, 77, { wobble: 4 });
  const near = (m) => Math.min(...distances(prepAll(rough.embs), m.templates.map((t) => t.map((v) => Float32Array.from(v)))));
  assert.ok(near(both) <= near(plain));
  assert.ok(both.thr >= OPTS.minThr && both.thr <= OPTS.maxThr);
});
