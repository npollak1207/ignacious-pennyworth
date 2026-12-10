// "Hey Ignacious", hands-free, recognised on this device. She records the phrase three times; while the app
// is open and visible, each burst of speech is turned into MFCC features and compared with her recordings
// by dynamic time warping. Nothing is sent anywhere until it matches and a conversation starts.
import { $ } from './ui.js';

const KEY = 'ig-wake';
const TPL = 'ig-wake-tpl';
const SR = 16000;
const WIN = 400; // 25 ms
const HOP = 160; // 10 ms
const NFFT = 512;
const MELS = 26;
const CEPS = 12;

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

// ---------- the listener ----------
export class Wake {
  constructor(app, onWake) {
    this.app = app;
    this.onWake = onWake;
    this.enabled = localStorage.getItem(KEY) === '1';
    try {
      this.tpl = JSON.parse(localStorage.getItem(TPL) || 'null');
    } catch {
      this.tpl = null;
    }
    this.paused = false;
    this.running = false;
    this.samples = new Float32Array(0);
    this.frames = []; // recent { e, c }
    this.floor = -60;
    this.seg = null;
    this.cool = 0;
    document.addEventListener('visibilitychange', () => this.sync());
  }

  get ready() {
    return !!this.tpl?.feats?.length;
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
    const want = this.enabled && this.ready && !this.paused && !this.training && document.visibilityState === 'visible';
    if (want && !this.running) this.start().catch(() => {});
    else if (!want && this.running && !this.training) this.stop();
    $('#wakeHint')?.classList.toggle('hidden', !(want && this.running));
  }

  async start(forTraining = false) {
    if (this.running) return;
    this.running = true;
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
    $('#wakeHint')?.classList.add('hidden');
  }

  // 10 ms of 16 kHz audio in; frames out; voice activity decides where a phrase starts and ends.
  push(chunk) {
    const all = new Float32Array(this.samples.length + chunk.length);
    all.set(this.samples);
    all.set(chunk, this.samples.length);
    let off = 0;
    while (all.length - off >= WIN) {
      this.frame(frameFeatures(all.subarray(off, off + WIN)));
      off += HOP;
    }
    this.samples = all.slice(off);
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
    const maxLen = this.ready ? Math.max(...this.tpl.feats.map((t) => t.length)) * 1.6 : 250;
    if (this.seg.quiet >= 25 || len >= Math.min(260, maxLen)) {
      const frames = this.frames.slice(Math.max(0, this.seg.start - 4), this.frames.length - Math.max(0, this.seg.quiet - 4));
      this.seg = null;
      if (frames.length >= 25) this.segment(normalise(frames.map((x) => x.c)));
    }
  }

  segment(feats) {
    if (this.training) return this.training(feats);
    if (!this.ready || performance.now() < this.cool) return;
    const d = Math.min(...this.tpl.feats.map((t) => dtw(t, feats)));
    this.lastScore = d;
    if (d <= this.tpl.thr) {
      this.cool = performance.now() + 4000;
      $('#wakeHint')?.classList.add('heard');
      setTimeout(() => $('#wakeHint')?.classList.remove('heard'), 1500);
      this.onWake?.();
    }
  }

  // Three recordings of the phrase; the threshold comes from how alike her own recordings are.
  async train(box, name) {
    const was = this.running;
    if (was) this.stop();
    const takes = [];
    box.classList.remove('hidden');
    const draw = (msg) => {
      box.innerHTML = `<p>${msg}</p><div class="takes">${[0, 1, 2].map((i) => `<i class="${i < takes.length ? 'ok' : ''}"></i>`).join('')}</div><div class="level"><i></i></div>`;
    };
    draw(`Say “Hey ${name}” the way you normally would. Take 1 of 3.`);
    this.onLevel = (l) => {
      const bar = box.querySelector('.level i');
      if (bar) bar.style.width = `${Math.round(l * 100)}%`;
    };
    try {
      await new Promise((resolve, reject) => {
        let timer;
        const arm = () => {
          clearTimeout(timer);
          timer = setTimeout(() => reject(new Error('I did not hear anything. Check the microphone and try again.')), 9000);
        };
        this.training = (feats) => {
          if (feats.length < 30 || feats.length > 220) return draw(`That was ${feats.length < 30 ? 'too short' : 'too long'}. Just “Hey ${name}”. Take ${takes.length + 1} of 3.`);
          takes.push(feats);
          if (takes.length === 3) {
            clearTimeout(timer);
            return resolve();
          }
          arm();
          draw(`Good. Again, please. Take ${takes.length + 1} of 3.`);
        };
        arm();
        this.start(true).catch(reject);
      });
    } finally {
      this.training = null;
      this.onLevel = null;
      this.stop();
    }
    const thr = thresholdFor(takes);
    if (!thr) throw new Error('Those three sounded too different. Try again, a little closer to the phone.');
    this.tpl = { feats: takes, thr, at: new Date().toISOString() };
    localStorage.setItem(TPL, JSON.stringify(this.tpl));
    box.innerHTML = `<p>Learned. Say “Hey ${name}” any time the app is open.</p>`;
    this.setEnabled(true);
    return this.tpl;
  }
}

export function wakeSupported() {
  return !!(navigator.mediaDevices?.getUserMedia && window.AudioWorkletNode && window.isSecureContext);
}

