// Speech embeddings for "Hey Ignacious", in a worker so the bear's animation never waits on them. 16 kHz audio
// in; every 80 ms one 96-number embedding out. openWakeWord's melspectrogram model turns audio into 32-band mel
// frames (10 ms apart); its speech-embedding model turns the last 76 frames (about 0.78 s) into an embedding that
// says what was said rather than how it sounded. Both run here with ONNX Runtime Web on the CPU (WebAssembly,
// one thread). Nothing leaves the device.
//
// in:  { type: 'init' }                       -> { type: 'ready', ms } | { type: 'error', message }
//      { type: 'audio', samples }             -> { type: 'emb', embs, ends, n } for each new 80 ms step (only while
//                                                 there is sound worth listening to, unless gate is 'on')
//      { type: 'gate', on: 'auto' | 'on' }       'on' computes every step (training, the live test)
//      { type: 'reset' }                          forget the stream (after a pause)
//      { type: 'clip', id, samples }          -> { type: 'clip', id, embs, ends, n } a whole recording from a fresh start
const ORT = '/vendor/onnxruntime-web/ort.wasm.bundle.min.mjs';
const WASM = '/vendor/onnxruntime-web/ort-wasm-simd-threaded.wasm';
const MODELS = '/vendor/onnx-wakeword/';
const CHUNK = 1280; // 80 ms
const CTX = 480; // three hops of history, so each chunk gives exactly 8 mel frames
const WIN = 76; // mel frames per embedding
const DIM = 96;

let ort = null;
let melS = null;
let embS = null;

async function init() {
  const t0 = performance.now();
  ort = await import(ORT);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = { wasm: WASM };
  ort.env.logLevel = 'error';
  const o = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
  [melS, embS] = await Promise.all([ort.InferenceSession.create(`${MODELS}melspectrogram.onnx`, o), ort.InferenceSession.create(`${MODELS}embedding_model.onnx`, o)]);
  return Math.round(performance.now() - t0);
}

// One stream of audio: keeps the sample history the mel model needs and the last 76 mel frames.
class Stream {
  constructor() {
    this.pending = new Float32Array(0);
    this.hist = new Float32Array(CTX);
    this.mel = new Float32Array(WIN * 32).fill(1); // as openWakeWord starts
    this.pos = 0; // samples consumed
    // a simple energy gate: embeddings are only worth computing around sound louder than the room
    this.floor = -60;
    this.hot = 0;
  }

  async push(x, gate) {
    const all = new Float32Array(this.pending.length + x.length);
    all.set(this.pending);
    all.set(x, this.pending.length);
    const embs = [];
    const ends = [];
    let off = 0;
    for (; all.length - off >= CHUNK; off += CHUNK) {
      const chunk = all.subarray(off, off + CHUNK);
      const input = new Float32Array(CTX + CHUNK);
      input.set(this.hist);
      input.set(chunk, CTX);
      this.hist = input.slice(CHUNK);
      this.pos += CHUNK;
      // loudness of this chunk against a slowly following room level
      let e = 0;
      for (let i = 0; i < CHUNK; i++) e += chunk[i] * chunk[i];
      const db = 10 * Math.log10(e / CHUNK + 1e-10);
      if (db > this.floor + 9 && db > -62) this.hot = 20; // keep listening ~1.6 s after the last loud chunk
      else this.hot = Math.max(0, this.hot - 1);
      this.floor = db < this.floor + 9 ? this.floor * 0.95 + db * 0.05 : Math.min(this.floor + 0.05, db - 9);
      // mel frames, always (cheap), so a later embedding has its full context
      for (let i = 0; i < input.length; i++) input[i] *= 32767; // the models expect int16-scaled audio
      const r = await melS.run({ [melS.inputNames[0]]: new ort.Tensor('float32', input, [1, input.length]) });
      const m = r[melS.outputNames[0]].data; // [1,1,8,32]
      const frames = m.length / 32;
      this.mel.copyWithin(0, frames * 32);
      for (let i = 0; i < m.length; i++) this.mel[(WIN - frames) * 32 + i] = m[i] / 10 + 2;
      if (gate !== 'on' && !this.hot) continue;
      const er = await embS.run({ [embS.inputNames[0]]: new ort.Tensor('float32', this.mel.slice(), [1, WIN, 32, 1]) });
      embs.push(er[embS.outputNames[0]].data.slice(0, DIM));
      ends.push(this.pos);
    }
    this.pending = all.slice(off);
    return { embs, ends };
  }
}

function pack({ embs, ends }) {
  const out = new Float32Array(embs.length * DIM);
  embs.forEach((e, i) => out.set(e, i * DIM));
  return { embs: out, ends: Float64Array.from(ends), n: embs.length };
}

let stream = new Stream();
let gate = 'auto';
let chain = Promise.resolve();
const queue = (fn) => (chain = chain.then(fn).catch((e) => postMessage({ type: 'error', message: String(e?.message || e) })));

self.onmessage = (ev) => {
  const m = ev.data;
  if (m.type === 'init') {
    queue(async () => {
      try {
        const ms = await init();
        postMessage({ type: 'ready', ms });
      } catch (e) {
        postMessage({ type: 'error', message: String(e?.message || e), fatal: true });
      }
    });
  } else if (m.type === 'gate') gate = m.on === 'on' ? 'on' : 'auto';
  else if (m.type === 'reset') queue(async () => (stream = new Stream()));
  else if (m.type === 'audio') {
    queue(async () => {
      if (!embS) return;
      const t0 = performance.now();
      const p = pack(await stream.push(m.samples, gate));
      if (p.n) postMessage({ type: 'emb', ...p, ms: performance.now() - t0 }, [p.embs.buffer, p.ends.buffer]);
    });
  } else if (m.type === 'clip') {
    queue(async () => {
      const s = new Stream();
      const p = pack(await s.push(m.samples, 'on'));
      postMessage({ type: 'clip', id: m.id, ...p }, [p.embs.buffer, p.ends.buffer]);
    });
  }
};
