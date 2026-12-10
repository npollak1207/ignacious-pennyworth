// "Hey Ignacious" from speech embeddings: pure logic, no DOM or models, so it can be tested in Node.
// wake-worker.js turns audio into one 96-number speech embedding every 80 ms (openWakeWord's feature models).
// Her recordings of the phrase become templates: the run of embeddings across each take. While listening, the
// latest embeddings are compared with every template by dynamic time warping (so she can say it faster or slower),
// using cosine distance after taking away what all speech has in common. Close enough to any template = wake.
// Each take also gets a copy with quiet noise under it, so a noisy room still sounds like her. The threshold comes
// from her own takes (how far each is from the others), capped by sounds that must not wake him (the room between
// takes, her takes played backwards). Measured with scripts/wake-eval.mjs: see the numbers there.

export const DIM = 96;
export const STEP = 1280; // samples per embedding at 16 kHz (80 ms)
const SR = 16000;

// What ordinary speech looks like on average in this embedding (measured on about two hours of varied talk);
// subtracting it makes the cosine distance about the words rather than about "someone is talking".
export const SPEECH_MEAN = Float32Array.from([-10.835, 15.072, 5.522, 4.446, 3.756, 24.163, 10.217, -1.943, 10.037, 18.662, -14.194, -4.539, 7.137, -4.023, -3.099, 7.089, 0.82, -5.975, 3.431, -8.713, 4.161, 17.819, -12.594, 4.656, -4.091, 9.431, -19.237, 7.134, 9.612, 4.082, -19.99, 11.511, -25.125, -2.437, -4.172, 6.082, 26.126, 21.179, 2.36, 26.635, -4.31, 3.378, 44.776, -17.942, -7.271, -7.25, -12.931, 8.671, 15.566, -1.631, -12.849, 8.115, 5.935, -10.651, -12.816, -14.114, -8.312, 27.789, -17.682, -4.719, 4.328, 8.256, 1.037, -6.017, 22.687, 11.931, -4.011, -6.731, -7.534, -6.192, 1.306, 16.658, 4.74, -13.551, 19.486, 0.282, -4.681, -9.553, -24.04, -30.611, 5.807, 18.693, 19.216, -5.425, 12.4, 6.898, 3.884, -4.64, -3.197, 27.457, 0.591, 15.909, 19.89, -20.942, 6.816, 13.735]);

export const OPTS = {
  // which embeddings make a template: those whose 0.78 s window ends between these offsets from the phrase
  from: 0.35, // s after it starts
  to: 0.25, // s after it ends
  // threshold: a margin over how far her takes are from each other, never as loose as the sounds that must not wake
  // him. In the evaluation no stretch of ordinary talk came closer than 0.40 to anyone's takes, hence the cap.
  margin: 0.18,
  negMargin: 0.85,
  minThr: 0.28,
  maxThr: 0.4,
  tooDifferent: 0.5, // takes further apart than this are not the same phrase: ask again
  noiseDb: 15, // the noisy copy of each take: pink noise this far below her voice
  refractoryMs: 1500,
};

// A take with quiet pink noise under it, `db` below the loud part (her voice). Deterministic for a given seed.
export function withNoise(x, db = OPTS.noiseDb, seed = 1) {
  let s = seed >>> 0 || 1;
  const r = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
  const n = new Float32Array(x.length);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0;
  let nn = 0;
  for (let i = 0; i < x.length; i++) {
    const w = r() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    n[i] = b0 + b1 + b2 + b3 + b4 + b5 + w * 0.5362;
    nn += n[i] * n[i];
  }
  // her level: the loudest 30% of 20 ms frames
  const fr = [];
  for (let i = 0; i + 320 <= x.length; i += 320) {
    let e = 0;
    for (let j = 0; j < 320; j++) e += x[i + j] * x[i + j];
    fr.push(e / 320);
  }
  fr.sort((a, b) => b - a);
  const top = fr.slice(0, Math.max(1, Math.floor(fr.length * 0.3)));
  const voice = Math.sqrt(top.reduce((a, v) => a + v, 0) / Math.max(1, top.length));
  const g = voice / ((Math.sqrt(nn / Math.max(1, x.length)) || 1) * 10 ** (db / 20));
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = x[i] + n[i] * g;
  return out;
}

// Centred, unit-length copy of one embedding.
export function prep(e, off = 0) {
  const v = new Float32Array(DIM);
  let s = 0;
  for (let k = 0; k < DIM; k++) {
    const x = e[off + k] - SPEECH_MEAN[k];
    v[k] = x;
    s += x * x;
  }
  s = Math.sqrt(s) || 1;
  for (let k = 0; k < DIM; k++) v[k] /= s;
  return v;
}

// All embeddings of a recording (Float32Array n*96) -> array of prepared vectors.
export function prepAll(embs) {
  const out = [];
  for (let i = 0; i + DIM <= embs.length; i += DIM) out.push(prep(embs, i));
  return out;
}

function dot(a, b) {
  let s = 0;
  for (let k = 0; k < DIM; k++) s += a[k] * b[k];
  return s;
}

// Distance (0 = identical, ~1 = unrelated) between template T and the end of history H: the template's last
// embedding is matched to the newest one, its first may land anywhere 0.6-1.5x its length back.
export function endDtw(T, H) {
  const n = T.length;
  const m = Math.min(H.length, Math.round(n * 1.5));
  const lo = Math.ceil(n * 0.6);
  if (!n || m < lo) return Infinity;
  const INF = 1e9;
  let prev = new Float64Array(m + 1).fill(INF);
  let cur = new Float64Array(m + 1);
  prev[0] = 0;
  for (let i = 1; i <= n; i++) {
    cur.fill(INF);
    const t = T[n - i];
    for (let j = 1; j <= m; j++) {
      const d = 1 - dot(t, H[H.length - j]);
      cur[j] = d + Math.min(prev[j - 1], prev[j], cur[j - 1]);
    }
    [prev, cur] = [cur, prev];
  }
  let best = Infinity;
  for (let j = lo; j <= m; j++) best = Math.min(best, (prev[j] / (n + j)) * 2);
  return best;
}

// The template inside one take: { embs, ends } from the worker, and where the speech was (sample positions on the
// same clock as ends).
export function templateOf({ embs, ends }, start, end, o = OPTS) {
  const v = prepAll(embs);
  const out = [];
  for (let i = 0; i < v.length; i++) if (ends[i] >= start + o.from * SR && ends[i] <= end + o.to * SR) out.push(v[i]);
  return out;
}

// Smallest distance from any template, at every step of a recording (prepared vectors).
export function distances(V, templates) {
  const maxN = Math.max(...templates.map((t) => t.length));
  const keep = Math.round(maxN * 1.5);
  const out = [];
  for (let i = 0; i < V.length; i++) {
    const H = V.slice(Math.max(0, i - keep + 1), i + 1);
    let d = Infinity;
    for (const T of templates) d = Math.min(d, endDtw(T, H));
    out.push(d);
  }
  return out;
}

// Her takes -> a wake model. takes: [{ embs, ends, start, end }]; negatives: [{ embs }] (recordings that must not
// wake him). Returns { templates, thr, loo, neg, dropped } or throws with a message she can act on.
// takes: [{ embs, ends, start, end, noisy?: { embs, ends, start, end } }] (noisy: the same take through withNoise)
export function enroll(takes, negatives = [], o = OPTS) {
  let all = takes
    .map((t) => ({ T: templateOf(t, t.start, t.end, o), V: prepAll(t.embs), N: t.noisy ? templateOf(t.noisy, t.noisy.start, t.noisy.end, o) : null }))
    .filter((t) => t.T.length >= 4);
  if (all.length < 3) throw new Error('Those recordings were too short or too quiet. Try again, a little closer to the phone.');
  // how far each take is from the others (leave one out), listening to the whole take as the detector would
  const looOf = (xs) => xs.map((x, i) => Math.min(...distances(x.V, xs.filter((_, j) => j !== i).map((y) => y.T))));
  let loo = looOf(all);
  // one take unlike the rest (a cough, a different phrase) is dropped rather than loosening everything
  let dropped = 0;
  const sorted = [...loo].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const worst = loo.indexOf(Math.max(...loo));
  if (all.length >= 4 && loo[worst] > Math.max(2 * median, median + 0.15)) {
    all = all.filter((_, i) => i !== worst);
    loo = looOf(all);
    dropped = 1;
  }
  // her takes, and their noisy copies (the threshold comes from the clean ones)
  const temps = [...all.map((x) => x.T), ...all.map((x) => x.N).filter((T) => T && T.length >= 4)];
  const s = [...loo].sort((a, b) => a - b);
  // a margin over her own variation (second-worst take, so one odd take does not decide it)
  let thr = s[Math.max(0, s.length - 2)] + o.margin;
  let neg = Infinity;
  for (const n of negatives) {
    const V = prepAll(n.embs);
    if (V.length) neg = Math.min(neg, ...distances(V, temps));
  }
  if (Number.isFinite(neg)) thr = Math.min(thr, neg * o.negMargin);
  thr = Math.max(o.minThr, Math.min(o.maxThr, thr));
  if (s[0] > o.tooDifferent) throw new Error('Those sounded too different from each other. Try again, the same way each time.');
  const round = (v) => Array.from(v, (x) => +x.toFixed(4));
  return { v: 3, templates: temps.map((t) => t.map(round)), noisy: temps.length - all.length, thr: +thr.toFixed(4), loo: loo.map((x) => +x.toFixed(4)), neg: Number.isFinite(neg) ? +neg.toFixed(4) : null, dropped };
}

// Listens to the stream of embeddings and says when the phrase was just heard.
export class EmbedDetector {
  constructor(model, o = OPTS) {
    this.o = o;
    this.thr = model.thr;
    this.templates = model.templates.map((t) => t.map((v) => Float32Array.from(v)));
    this.keep = Math.round(Math.max(...this.templates.map((t) => t.length)) * 1.5);
    this.H = [];
    this.lastEnd = null;
    this.until = -Infinity;
    this.armed = true;
  }

  reset() {
    this.H = [];
    this.lastEnd = null;
  }

  // e: one embedding (96 numbers), end: its sample position, now: ms. -> { d, score, fired }
  // score is thr/d: 1 or more means close enough.
  push(e, end, now) {
    if (this.lastEnd != null && end - this.lastEnd > STEP * 1.5) this.H = []; // a gap in the stream
    this.lastEnd = end;
    this.H.push(prep(e));
    if (this.H.length > this.keep) this.H.shift();
    let d = Infinity;
    for (const T of this.templates) d = Math.min(d, endDtw(T, this.H));
    const score = Number.isFinite(d) ? this.thr / Math.max(d, 1e-6) : 0;
    let fired = false;
    if (d > this.thr) this.armed = true;
    else if (this.armed && now >= this.until) {
      fired = true;
      this.armed = false;
      this.until = now + this.o.refractoryMs;
      this.H = []; // the same words must not count twice
    }
    return { d, score, fired };
  }
}
