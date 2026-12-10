// "Hey Ignacious", hands-free, recognised on this device. She records the phrase five times. While the app is
// open and visible, a small speech model (senses/wake-worker.js: openWakeWord's melspectrogram and speech-embedding
// models in ONNX Runtime Web) turns the microphone into one embedding every 80 ms, and senses/wake-embed.js
// compares the latest ones with her recordings. If the model can't load on this device, the original matcher
// takes over: each burst of speech becomes MFCC features, compared with her recordings by dynamic time warping.
// Nothing is sent anywhere until it matches and a conversation starts.
import { $ } from './ui.js';
import { enroll, EmbedDetector, STEP, DIM, withNoise, OPTS as EMB_OPTS } from './senses/wake-embed.js';

const KEY = 'ig-wake';
const TPL = 'ig-wake-tpl'; // MFCC templates (the fallback matcher)
const EMB = 'ig-wake-emb'; // speech-model templates
const SR = 16000;
const WIN = 400; // 25 ms
const HOP = 160; // 10 ms
const NFFT = 512;
const MELS = 26;
const CEPS = 12;
export const TAKES = 5;

// ---------- features ----------
const hamming = Float32Array.from({ length: WIN }, (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (WIN - 1)));
const mel = (f) => 2595 * Math.log10(1 + f / 700);
const imel = (m) => 700 * (10 ** (m / 2595) - 1);
const FILTERS = (() => {
  const lo = mel(80);
  const hi = mel(7600);
  const pts = Array.from({ length: MELS + 2 }, (_, i) => Math.floor(((NFFT + 1) * imel(lo + ((hi - lo) * i) / (MELS + 1))) / SR));
  return Array.from({ length: MELS }, (_, m) => [pts[m], pts[m + 1], pts[m + 2]]);
})();
const DCT = Array.from({ length: CEPS }, (_, k) => Float32Array.from({ length: MELS }, (_, m) => Math.cos((Math.PI * (k + 1) * (m + 0.5)) / MELS)));

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const a = i + j;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

const re = new Float32Array(NFFT);
const im = new Float32Array(NFFT);
// One frame -> { e: log energy (dB), c: 12 cepstral coefficients }
export function frameFeatures(x) {
  re.fill(0);
  im.fill(0);
  let e = 0;
  for (let i = 0; i < WIN; i++) {
    const v = (x[i] - (i ? 0.97 * x[i - 1] : 0)) * hamming[i];
    re[i] = v;
    e += x[i] * x[i];
  }
  fft(re, im);
  const p = new Float32Array(NFFT / 2 + 1);
  for (let k = 0; k <= NFFT / 2; k++) p[k] = re[k] * re[k] + im[k] * im[k];
  const lm = new Float32Array(MELS);
  for (let m = 0; m < MELS; m++) {
    const [a, b, c] = FILTERS[m];
    let s = 0;
    for (let k = a; k < b; k++) s += p[k] * ((k - a) / Math.max(1, b - a));
    for (let k = b; k < c; k++) s += p[k] * ((c - k) / Math.max(1, c - b));
    lm[m] = Math.log(s + 1e-9);
  }
  const c = new Float32Array(CEPS);
  for (let k = 0; k < CEPS; k++) {
    let s = 0;
    for (let m = 0; m < MELS; m++) s += lm[m] * DCT[k][m];
    c[k] = s;
  }
  return { e: 10 * Math.log10(e / WIN + 1e-10), c };
}

// Cepstral mean normalisation over a segment.
export function normalise(frames) {
  const mean = new Float32Array(CEPS);
  for (const f of frames) for (let k = 0; k < CEPS; k++) mean[k] += f[k] / frames.length;
  return frames.map((f) => Array.from(f, (v, k) => +(v - mean[k]).toFixed(3)));
}

// DTW of template t against the start of segment s, open at the end (she may keep talking after the phrase).
export function dtw(t, s) {
  const n = t.length;
  const m = Math.min(s.length, Math.round(n * 1.6));
  if (m < n * 0.6) return Infinity;
  const INF = 1e18;
  let prev = new Float64Array(m + 1).fill(INF);
  prev[0] = 0;
  let cur = new Float64Array(m + 1);
  for (let i = 1; i <= n; i++) {
    cur.fill(INF);
    const ti = t[i - 1];
    // keep the path near the diagonal (Sakoe-Chiba band) so different words can't stretch into a match
    const lo = Math.max(1, Math.floor(i * 0.55) - 8);
    const hi = Math.min(m, Math.ceil(i * 1.7) + 8);
    for (let j = lo; j <= hi; j++) {
      const sj = s[j - 1];
      let d = 0;
      for (let k = 0; k < CEPS; k++) {
        const x = ti[k] - sj[k];
        d += x * x;
      }
      d = Math.sqrt(d);
      cur[j] = d + Math.min(prev[j], prev[j - 1], cur[j - 1]);
    }
    [prev, cur] = [cur, prev];
  }
  let best = Infinity;
  for (let j = Math.floor(n * 0.6); j <= m; j++) best = Math.min(best, prev[j] / (n + j));
  return best;
}

// How close a new phrase must be: a little looser than the furthest apart her own recordings were.
export function thresholdFor(takes) {
  const d = [];
  for (let i = 0; i < takes.length; i++) for (let j = 0; j < takes.length; j++) if (i !== j) d.push(dtw(takes[i], takes[j]));
  const finite = d.filter(Number.isFinite);
  if (finite.length < d.length - 2) return null;
  return +(Math.max(...finite) * 1.15).toFixed(3);
}

// Can this device run the speech model? (a worker and WebAssembly; the rest is the same as the microphone)
export function modelSupported() {
  return typeof Worker === 'function' && typeof WebAssembly === 'object';
}

// ---------- the speech model, in a worker ----------
class Ear {
  constructor(onEmb, onFail) {
    this.onEmb = onEmb;
    this.buf = new Float32Array(STEP);
    this.n = 0;
    this.clips = new Map();
    this.worker = new Worker('/js/senses/wake-worker.js', { type: 'module' });
    this.ready = new Promise((resolve, reject) => {
      this.worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'ready') resolve(m);
        else if (m.type === 'emb') {
          for (let i = 0; i < m.n; i++) this.onEmb(m.embs.subarray(i * DIM, (i + 1) * DIM), m.ends[i]);
        } else if (m.type === 'clip') {
          this.clips.get(m.id)?.(m);
          this.clips.delete(m.id);
        } else if (m.type === 'error' && m.fatal) reject(new Error(m.message));
      };
      this.worker.onerror = (e) => reject(new Error(e.message || 'The speech model did not load'));
    });
    this.ready.catch((e) => onFail?.(e));
    this.worker.postMessage({ type: 'init' });
  }

  // 10 ms pieces in; 80 ms pieces to the worker
  feed(chunk) {
    for (let i = 0; i < chunk.length; i++) {
      this.buf[this.n++] = chunk[i];
      if (this.n === STEP) {
        const s = this.buf;
        this.worker.postMessage({ type: 'audio', samples: s }, [s.buffer]);
        this.buf = new Float32Array(STEP);
        this.n = 0;
      }
    }
  }

  reset() {
    this.n = 0;
    this.worker.postMessage({ type: 'reset' });
  }

  gate(on) {
    this.worker.postMessage({ type: 'gate', on: on ? 'on' : 'auto' });
  }

  clip(samples) {
    const id = Math.random().toString(36).slice(2);
    return new Promise((resolve) => {
      this.clips.set(id, resolve);
      this.worker.postMessage({ type: 'clip', id, samples });
    });
  }

  close() {
    this.worker.terminate();
  }
}

// ---------- the listener ----------
export class Wake {
  constructor(app, onWake) {
    this.app = app;
    this.onWake = onWake;
    this.enabled = localStorage.getItem(KEY) === '1';
    const load = (k) => {
      try {
        return JSON.parse(localStorage.getItem(k) || 'null');
      } catch {
        return null;
      }
    };
    this.tpl = load(TPL);
    this.emb = load(EMB);
    this.paused = false;
    this.running = false;
    this.samples = new Float32Array(0);
    this.base = 0; // stream position (samples) of samples[0]
    this.frames = []; // recent { e, c, at }
    this.floor = -60;
    this.seg = null;
    this.cool = 0;
    this.ear = null;
    this.earFailed = false;
    this.det = null;
    this.ring = new Float32Array(SR * 8); // the last 8 s of audio, for cutting out takes
    document.addEventListener('visibilitychange', () => this.sync());
  }

  get ready() {
    return !!(this.tpl?.feats?.length || this.emb?.templates?.length);
  }

  // Which matcher is listening: 'model' (speech embeddings) or 'simple' (MFCC + DTW).
  get mode() {
    return this.det ? 'model' : 'simple';
  }

  restore() {
    this.sync();
  }

  setEnabled(on) {
    this.enabled = !!on;
    localStorage.setItem(KEY, on ? '1' : '0');
    this.sync();
  }

  pause(p) {
    this.paused = p;
    this.sync();
  }

  sync() {
    const want = this.enabled && this.ready && !this.paused && !this.training && !this.testing && document.visibilityState === 'visible';
    if (want && !this.running) this.start().catch(() => {});
    else if (!want && this.running && !this.training && !this.testing) this.stop();
    $('#wakeHint')?.classList.toggle('hidden', !(want && this.running));
  }

  // The speech model, when this device can run it. Falls back to the simple matcher for good if it fails.
  useEar() {
    if (this.ear || this.earFailed || !modelSupported()) return this.ear;
    this.ear = new Ear(
      (e, end) => this.onEmb(e, end),
      () => {
        this.earFailed = true;
        this.ear?.close();
        this.ear = null;
        this.det = null;
      },
    );
    return this.ear;
  }

  async start(forTraining = false) {
    if (this.running) return;
    this.running = true;
    // a fresh stream: positions start at 0 here and in the worker
    this.base = 0;
    this.samples = new Float32Array(0);
    if (forTraining || this.emb?.templates?.length) {
      const ear = this.useEar();
      if (ear) {
        ear.reset();
        ear.gate(forTraining);
        // while training, embeddings are only collected; the detector listens otherwise (and in "Try it")
        if (this.emb?.templates?.length && (!forTraining || this.testing)) this.det = new EmbedDetector(this.emb);
      }
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      this.ctx = new AudioContext();
      await this.ctx.audioWorklet.addModule('/js/wake-worklet.js');
      const src = this.ctx.createMediaStreamSource(this.stream);
      this.node = new AudioWorkletNode(this.ctx, 'wake-tap');
      this.node.port.onmessage = (e) => this.push(e.data);
      src.connect(this.node);
      if (this.ctx.state !== 'running') await this.ctx.resume().catch(() => {});
    } catch (e) {
      this.running = false;
      this.stop();
      if (!forTraining) {
        this.enabled = false;
        localStorage.setItem(KEY, '0');
      }
      throw e;
    }
    if (!forTraining) $('#wakeHint')?.classList.remove('hidden');
  }

  stop() {
    this.running = false;
    try {
      this.node?.disconnect();
      this.ctx?.close();
    } catch {}
    for (const t of this.stream?.getTracks() || []) t.stop();
    this.node = this.ctx = this.stream = null;
    this.samples = new Float32Array(0);
    this.frames = [];
    this.seg = null;
    this.det = null;
    $('#wakeHint')?.classList.add('hidden');
  }

  // 10 ms of 16 kHz audio in; frames out; voice activity decides where a phrase starts and ends.
  push(chunk) {
    this.ear?.feed(chunk);
    const end = this.base + this.samples.length + chunk.length;
    for (let i = 0; i < chunk.length; i++) this.ring[(end - chunk.length + i) % this.ring.length] = chunk[i];
    const all = new Float32Array(this.samples.length + chunk.length);
    all.set(this.samples);
    all.set(chunk, this.samples.length);
    let off = 0;
    while (all.length - off >= WIN) {
      this.frame({ ...frameFeatures(all.subarray(off, off + WIN)), at: this.base + off + WIN });
      off += HOP;
    }
    this.samples = all.slice(off);
    this.base += off;
  }

  // Audio from the last 8 s, by stream position.
  cut(from, to) {
    const end = this.base + this.samples.length;
    from = Math.max(from, end - this.ring.length + 1, 0);
    to = Math.min(to, end);
    const out = new Float32Array(Math.max(0, to - from));
    for (let i = 0; i < out.length; i++) out[i] = this.ring[(from + i) % this.ring.length];
    return out;
  }

  frame(f) {
    const speech = f.e > this.floor + 11 && f.e > -58;
    // the noise floor follows the quiet parts of the room
    if (!speech) this.floor = this.floor * 0.985 + f.e * 0.015;
    else this.floor = Math.min(this.floor + 0.004, f.e - 11);
    this.level = Math.max(0, Math.min(1, (f.e - this.floor) / 30));
    this.onLevel?.(this.level);
    this.frames.push(f);
    if (this.frames.length > 400) {
      this.frames.shift();
      if (this.seg) this.seg.start = Math.max(0, this.seg.start - 1);
    }
    if (!this.seg) {
      const last = this.frames.slice(-3);
      if (last.length === 3 && last.every((x) => x.e > this.floor + 11 && x.e > -58)) this.seg = { start: this.frames.length - 3, quiet: 0 };
      return;
    }
    this.seg.quiet = speech ? 0 : this.seg.quiet + 1;
    const len = this.frames.length - this.seg.start;
    const maxLen = this.tpl?.feats?.length ? Math.max(...this.tpl.feats.map((t) => t.length)) * 1.6 : 250;
    if (this.seg.quiet >= 25 || len >= Math.min(260, maxLen)) {
      const frames = this.frames.slice(Math.max(0, this.seg.start - 4), this.frames.length - Math.max(0, this.seg.quiet - 4));
      this.seg = null;
      if (frames.length >= 25) this.segment(normalise(frames.map((x) => x.c)), { start: frames[0].at - WIN, end: frames[frames.length - 1].at });
    }
  }

  // A burst of speech ended: training takes it; otherwise the simple matcher checks it (unless the model listens).
  segment(feats, info) {
    if (this.training) return this.training(feats, info);
    if (this.det || !this.tpl?.feats?.length || performance.now() < this.cool) return;
    const d = Math.min(...this.tpl.feats.map((t) => dtw(t, feats)));
    this.lastScore = d;
    if (this.testing) return this.onTest?.({ score: this.tpl.thr / d, fired: d <= this.tpl.thr });
    if (d <= this.tpl.thr) this.fire();
  }

  // One embedding from the speech model.
  onEmb(e, end) {
    if (this.collect) this.collect.push({ e: Float32Array.from(e), end });
    if (!this.det || this.training) return;
    const r = this.det.push(e, end, performance.now());
    this.lastScore = r.score;
    if (this.testing) return this.onTest?.(r);
    if (r.fired && performance.now() >= this.cool) this.fire();
  }

  fire() {
    this.cool = performance.now() + 4000;
    $('#wakeHint')?.classList.add('heard');
    setTimeout(() => $('#wakeHint')?.classList.remove('heard'), 1500);
    this.onWake?.();
  }

  // Five recordings of the phrase. The speech model learns from them (and from the room between them, and from
  // the takes played backwards: sounds like her that must not wake him); the simple matcher keeps its own copy.
  async train(box, name) {
    const was = this.running;
    if (was) this.stop();
    const takes = [];
    box.classList.remove('hidden');
    const draw = (msg) => {
      box.innerHTML = `<p>${msg}</p><div class="takes">${Array.from({ length: TAKES }, (_, i) => `<i class="${i < takes.length ? 'ok' : ''}"></i>`).join('')}</div><div class="level"><i></i></div>`;
    };
    draw(`Say “Hey ${name}” the way you normally would. Take 1 of ${TAKES}.`);
    this.onLevel = (l) => {
      const bar = box.querySelector('.level i');
      if (bar) bar.style.width = `${Math.round(l * 100)}%`;
    };
    this.collect = [];
    let model = null;
    try {
      await new Promise((resolve, reject) => {
        let timer;
        const arm = () => {
          clearTimeout(timer);
          timer = setTimeout(() => reject(new Error('I did not hear anything. Check the microphone and try again.')), 9000);
        };
        this.training = (feats, info) => {
          if (feats.length < 30 || feats.length > 220) return draw(`That was ${feats.length < 30 ? 'too short' : 'too long'}. Just “Hey ${name}”. Take ${takes.length + 1} of ${TAKES}.`);
          // the take with a little of the room before it (the speech model looks back 0.76 s)
          const from = Math.max(0, info.start - SR * 0.8);
          takes.push({ feats, ...info, audio: this.cut(from, info.end + SR * 0.25), pre: info.start - from });
          if (takes.length === TAKES) {
            clearTimeout(timer);
            return resolve();
          }
          arm();
          draw(`Good. Again, please. Take ${takes.length + 1} of ${TAKES}.`);
        };
        arm();
        this.start(true).catch(reject);
      });
      this.training = null;
      if (this.ear) {
        box.innerHTML = '<p>Learning your voice…</p>';
        model = await this.learn(takes).catch((e) => {
          if (e?.userFacing) throw e;
          return null; // the model is not available here: the simple matcher still works
        });
      }
    } finally {
      this.training = null;
      this.onLevel = null;
      this.collect = null;
      this.stop();
    }
    const feats = takes.map((t) => t.feats);
    const thr = thresholdFor(feats);
    if (!thr && !model) throw new Error('Those sounded too different. Try again, a little closer to the phone.');
    this.tpl = thr ? { feats, thr, at: new Date().toISOString() } : null;
    localStorage.setItem(TPL, JSON.stringify(this.tpl));
    this.emb = model;
    if (model) localStorage.setItem(EMB, JSON.stringify(model));
    else localStorage.removeItem(EMB);
    box.innerHTML = `<p>Learned. Say “Hey ${name}” any time the app is open.</p>`;
    this.setEnabled(true);
    return this.tpl;
  }

  // Templates from the stream of embeddings collected while she recorded.
  async learn(takes) {
    await this.ear.ready;
    const last = takes[takes.length - 1].end + SR * 0.4;
    for (let i = 0; i < 40 && !(this.collect.at(-1)?.end >= last); i++) await new Promise((r) => setTimeout(r, 50));
    const all = this.collect.slice();
    const pick = (lo, hi) => {
      const xs = all.filter((x) => x.end >= lo && x.end <= hi);
      const embs = new Float32Array(xs.length * DIM);
      xs.forEach((x, i) => embs.set(x.e, i * DIM));
      return { embs, ends: Float64Array.from(xs, (x) => x.end) };
    };
    const items = takes.map((t) => ({ ...pick(t.start - SR * 0.8, t.end + SR * 0.8), start: t.start, end: t.end }));
    // sounds that must not wake him: the room between takes, and each take backwards (her voice, other "words")
    const negatives = [];
    const busy = (end) => takes.some((t) => end >= t.start - SR * 0.2 && end <= t.end + SR * 0.9);
    const room = all.filter((x) => !busy(x.end));
    if (room.length >= 4) {
      const embs = new Float32Array(room.length * DIM);
      room.forEach((x, i) => embs.set(x.e, i * DIM));
      negatives.push({ embs });
    }
    for (const t of takes) if (t.audio.length > SR * 0.5) negatives.push(await this.ear.clip(t.audio.slice().reverse()));
    // and each take again with quiet noise under it, so a noisy room still sounds like her
    for (const [k, t] of takes.entries()) {
      if (t.audio.length < SR * 0.5) continue;
      const n = await this.ear.clip(withNoise(t.audio, EMB_OPTS.noiseDb, k + 1));
      items[k].noisy = { embs: n.embs, ends: n.ends, start: t.pre, end: t.pre + (t.end - t.start) };
    }
    try {
      return { ...enroll(items, negatives), at: new Date().toISOString() };
    } catch (e) {
      e.userFacing = true;
      throw e;
    }
  }

  // "Try it": listen for a while and report how close each try comes (score 1 = enough to wake him), without
  // waking him. onTest gets { score, fired }.
  async test(onTest, ms = 15000) {
    if (!this.ready) throw new Error('Teach it your voice first.');
    const was = this.running;
    if (was) this.stop();
    this.testing = true;
    this.onTest = onTest;
    try {
      await this.start(true);
      await this.ear?.ready.catch(() => {});
      await new Promise((r) => {
        this.endTest = r;
        setTimeout(r, ms);
      });
    } finally {
      this.testing = false;
      this.onTest = null;
      this.endTest = null;
      this.stop();
      this.sync();
    }
  }

  stopTest() {
    this.endTest?.();
  }
}

export function wakeSupported() {
  return !!(navigator.mediaDevices?.getUserMedia && window.AudioWorkletNode && window.isSecureContext);
}
