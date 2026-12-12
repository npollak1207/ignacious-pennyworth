// Knowing her voice. She teaches him once in Settings (reading a few sentences aloud, about 15 seconds); in a voice
// chat each thing she says is then compared with it, here on the computer: nothing is sent anywhere, no picture
// of her voice leaves the Mac, and only a few numbers are kept. When two turns in a row clearly sound like someone
// else, he is told quietly (not out loud) to be warm with them but to keep her private things to himself until it
// sounds like her again.
//
// How: 16 kHz audio in 25 ms frames (10 ms apart); the frames loud enough to be speech give 12 mel-cepstral
// numbers each (the colour of the voice) and, where the voice is voiced, its pitch. A stretch of speech becomes
// one print: the average and spread of those numbers, the middle pitch and how much it moves. Her teaching gives
// several prints, whose average and spread are kept; a turn's distance from them (in spreads, pitch counting
// most) says her, someone else, or not sure. It tells a man from her very reliably, and most other voices; a
// voice much like hers may pass as hers, so it is a kindness and a privacy guard, not a lock.
import { dataPath, readJSON, writeJSON, log, sendJSON, readBody } from './util.js';

const FILE = () => dataPath('voiceprint.json');
const RATE = 16000;
const FRAME = 400; // 25 ms
const HOP = 160; // 10 ms
const NFFT = 512;
const MELS = 26;
const CEPS = 12;
const SEG = 150; // frames of speech in one print (1.5 s)
export const THRESH = { her: 2.2, other: 3.2 };

// ---------- the sums ----------
const hamming = Float64Array.from({ length: FRAME }, (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (FRAME - 1)));
const mel = (f) => 2595 * Math.log10(1 + f / 700);
const unmel = (m) => 700 * (10 ** (m / 2595) - 1);
const FILTERS = (() => {
  const lo = mel(100);
  const hi = mel(7600);
  const pts = Array.from({ length: MELS + 2 }, (_, i) => Math.floor(((NFFT + 1) * unmel(lo + ((hi - lo) * i) / (MELS + 1))) / RATE));
  return Array.from({ length: MELS }, (_, m) => {
    const w = new Float64Array(NFFT / 2 + 1);
    for (let k = pts[m]; k < pts[m + 1]; k++) w[k] = (k - pts[m]) / Math.max(1, pts[m + 1] - pts[m]);
    for (let k = pts[m + 1]; k < pts[m + 2]; k++) w[k] = (pts[m + 2] - k) / Math.max(1, pts[m + 2] - pts[m + 1]);
    return w;
  });
})();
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
    const a = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < len / 2; k++) {
        const c = Math.cos(a * k);
        const s = Math.sin(a * k);
        const xr = re[i + k + len / 2] * c - im[i + k + len / 2] * s;
        const xi = re[i + k + len / 2] * s + im[i + k + len / 2] * c;
        re[i + k + len / 2] = re[i + k] - xr;
        im[i + k + len / 2] = im[i + k] - xi;
        re[i + k] += xr;
        im[i + k] += xi;
      }
  }
}
function cepstrum(x, at) {
  const re = new Float64Array(NFFT);
  const im = new Float64Array(NFFT);
  for (let i = 0; i < FRAME; i++) re[i] = (x[at + i] - (i ? 0.97 * x[at + i - 1] : 0)) * hamming[i];
  fft(re, im);
  const pow = new Float64Array(NFFT / 2 + 1);
  for (let k = 0; k <= NFFT / 2; k++) pow[k] = (re[k] * re[k] + im[k] * im[k]) / NFFT;
  const logm = FILTERS.map((w) => {
    let e = 0;
    for (let k = 0; k < w.length; k++) if (w[k]) e += w[k] * pow[k];
    return Math.log(e + 1e-6);
  });
  const c = new Float64Array(CEPS);
  for (let n = 1; n <= CEPS; n++) {
    let s = 0;
    for (let m = 0; m < MELS; m++) s += logm[m] * Math.cos((Math.PI * n * (m + 0.5)) / MELS);
    c[n - 1] = s;
  }
  return c;
}
// Pitch by autocorrelation (70 to 400 Hz), or 0 when the frame is not voiced.
function pitch(x, at) {
  const N = 512;
  if (at + N > x.length) return 0;
  let e0 = 0;
  for (let i = 0; i < N; i++) e0 += x[at + i] * x[at + i];
  if (!e0) return 0;
  let best = 0;
  let lag = 0;
  for (let L = Math.floor(RATE / 400); L <= Math.ceil(RATE / 70); L++) {
    let s = 0;
    let e1 = 0;
    for (let i = 0; i < N - L; i++) {
      s += x[at + i] * x[at + i + L];
      e1 += x[at + i + L] * x[at + i + L];
    }
    const r = s / Math.sqrt(e0 * e1 + 1e-9);
    if (r > best) (best = r), (lag = L);
  }
  return best > 0.5 && lag ? RATE / lag : 0;
}

// The speech frames of some audio (Int16 samples): [{ c (cepstrum), f0 }].
export function frames(pcm) {
  const x = pcm instanceof Float64Array ? pcm : Float64Array.from(pcm);
  const n = Math.floor((x.length - FRAME) / HOP) + 1;
  if (n < 1) return [];
  const rms = new Float64Array(n);
  for (let f = 0; f < n; f++) {
    let s = 0;
    for (let i = 0; i < FRAME; i++) s += x[f * HOP + i] ** 2;
    rms[f] = Math.sqrt(s / FRAME);
  }
  const sorted = [...rms].sort((a, b) => a - b);
  const floor = sorted[Math.floor(n * 0.2)] || 0;
  // (above the room's own noise; but when she talks without a pause, the quietest frames are speech too, so the
  // bar never goes above a quarter of the loudest speech)
  const top = sorted[Math.floor(n * 0.95)] || 0;
  const loud = Math.max(300, top * 0.12, Math.min(floor * 3, top * 0.25));
  const out = [];
  for (let f = 0; f < n; f++) if (rms[f] >= loud) out.push({ c: cepstrum(x, f * HOP), f0: pitch(x, f * HOP) });
  return out;
}
// One print from speech frames: [mean c (12), spread c (12), middle pitch (log2), how much it moves].
export function printOf(fr) {
  const v = [];
  for (let k = 0; k < CEPS; k++) v.push(fr.reduce((a, f) => a + f.c[k], 0) / fr.length);
  for (let k = 0; k < CEPS; k++) v.push(Math.sqrt(fr.reduce((a, f) => a + (f.c[k] - v[k]) ** 2, 0) / fr.length));
  const f0 = fr
    .map((f) => f.f0)
    .filter(Boolean)
    .sort((a, b) => a - b);
  const q = (p) => f0[Math.min(f0.length - 1, Math.floor(f0.length * p))];
  v.push(f0.length >= 5 ? Math.log2(q(0.5)) : NaN, f0.length >= 5 ? Math.log2(q(0.85) / q(0.15)) : NaN);
  return v;
}
// The smallest spread each number is allowed (so one quiet teaching does not make him jumpy), and how much each
// counts: the colour of the voice once each, its pitch three times.
const MIN_SPREAD = [...Array(CEPS).fill(1.5), ...Array(CEPS).fill(0.8), 0.12, 0.15];
const WEIGHT = [...Array(CEPS * 2).fill(1), 8, 1];

// Her teaching: several prints, kept as their average and spread.
export function learn(pcm) {
  const fr = frames(pcm);
  const prints = [];
  for (let i = 0; i + SEG <= fr.length; i += SEG) prints.push(printOf(fr.slice(i, i + SEG)));
  if (prints.length < 4) return { ok: false, error: 'That was too short or too quiet to learn your voice from: read all of it aloud, close to the phone.' };
  const dims = prints[0].length;
  const mean = [];
  const spread = [];
  for (let d = 0; d < dims; d++) {
    const xs = prints.map((p) => p[d]).filter((x) => Number.isFinite(x));
    if (!xs.length) return { ok: false, error: 'Your voice did not come through clearly: try again somewhere quieter.' };
    const m = xs.reduce((a, b) => a + b, 0) / xs.length;
    mean.push(m);
    spread.push(Math.max(MIN_SPREAD[d], Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length)));
  }
  return { ok: true, print: { mean, spread, n: prints.length } };
}
// How far a turn's voice is from hers, in spreads (0 is exactly her), or null when there is too little speech.
export function distance(print, pcm) {
  const fr = frames(pcm);
  if (fr.length < 100) return null;
  const v = printOf(fr.slice(-400));
  let s = 0;
  let w = 0;
  for (let d = 0; d < v.length; d++) {
    if (!Number.isFinite(v[d]) || !Number.isFinite(print.mean[d])) continue;
    s += WEIGHT[d] * Math.min(49, ((v[d] - print.mean[d]) / print.spread[d]) ** 2);
    w += WEIGHT[d];
  }
  return w ? Math.sqrt(s / w) : null;
}
export const verdict = (d) => (d == null ? 'unsure' : d <= THRESH.her ? 'her' : d >= THRESH.other ? 'other' : 'unsure');

// ---------- what is kept ----------
export const voiceprint = () => readJSON(FILE(), null);
export function teach(pcm) {
  const r = learn(pcm);
  if (!r.ok) return r;
  writeJSON(FILE(), { ...r.print, at: Date.now() });
  log('learned her voice');
  return { ok: true, at: Date.now() };
}
export function forget() {
  writeJSON(FILE(), null);
  return { ok: true };
}

// One voice chat: her audio since her last turn, checked when the turn ends. Two clear "someone else" turns in a
// row, and he is told; when it is her again, he is told that too.
export class VoiceCheck {
  constructor() {
    this.print = voiceprint();
    this.buf = [];
    this.len = 0;
    this.others = 0;
    this.flagged = false;
  }
  push(chunk) {
    if (!this.print) return;
    const bytes = chunk.buffer ? new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength) : new Uint8Array(chunk);
    const a = new Int16Array(bytes.slice(0, bytes.length & ~1).buffer);
    this.buf.push(a);
    this.len += a.length;
    // (her last 20 seconds at most)
    while (this.len > RATE * 20 && this.buf.length > 1) this.len -= this.buf.shift().length;
  }
  // Returns a note for him when something changed ('other' or 'her again'), else null.
  endTurn() {
    if (!this.print || !this.len) return null;
    const all = new Int16Array(this.len);
    let o = 0;
    for (const b of this.buf) all.set(b, o), (o += b.length);
    this.buf = [];
    this.len = 0;
    const v = verdict(distance(this.print, all));
    if (v === 'other') this.others++;
    else if (v === 'her') this.others = 0;
    if (!this.flagged && this.others >= 2) {
      this.flagged = true;
      return 'other';
    }
    if (this.flagged && v === 'her') {
      this.flagged = false;
      return 'her';
    }
    return null;
  }
}

// ---------- routes (behind her login) ----------
export async function voiceRoutes(req, res, url, { isAuthed }) {
  if (url.pathname !== '/api/voiceprint') return false;
  if (!isAuthed(req)) return sendJSON(res, 401, { error: 'not logged in' }), true;
  if (req.method === 'GET') {
    const p = voiceprint();
    return sendJSON(res, 200, { known: !!p, at: p?.at || null }), true;
  }
  if (req.method === 'DELETE') return sendJSON(res, 200, forget()), true;
  if (req.method !== 'POST') return sendJSON(res, 405, { error: 'GET, POST or DELETE' }), true;
  const b = await readBody(req, 2 * 1024 * 1024).catch(() => null);
  const raw = typeof b?.pcm === 'string' ? Buffer.from(b.pcm, 'base64') : null;
  if (!raw || raw.length < RATE * 2 * 6) return sendJSON(res, 400, { ok: false, error: 'That was too short: read all of it aloud.' }), true;
  const pcm = new Int16Array(Uint8Array.from(raw.subarray(0, raw.length & ~1)).buffer);
  const r = teach(pcm);
  return sendJSON(res, r.ok ? 200 : 400, r), true;
}
