// Small shared helpers: paths, atomic JSON files, ids, HTTP bodies, SSE, cookies.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA = process.env.BEAR_DATA_DIR ? path.resolve(process.env.BEAR_DATA_DIR) : path.join(ROOT, 'data');
export const PUBLIC = path.join(ROOT, 'public');

fs.mkdirSync(DATA, { recursive: true });

export function dataPath(...p) {
  return path.join(DATA, ...p);
}

export function readJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return typeof fallback === 'function' ? fallback() : structuredClone(fallback);
  }
}

// Write to a temp file then rename, so a crash never leaves half a JSON file.
export function writeJSON(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

export async function writeFileAtomic(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, data);
  await fsp.rename(tmp, file);
}

export function id(prefix = '') {
  return prefix + crypto.randomBytes(6).toString('base64url').replace(/[-_]/g, 'x').toLowerCase();
}

export function slugify(s, max = 28) {
  return (
    String(s || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/[\s_-]+/g, '-')
      .slice(0, max)
      .replace(/-+$/, '') || 'skill'
  );
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function today(tz) {
  // YYYY-MM-DD in the bear's home timezone, so the daily budget resets at local midnight.
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function localNow(tz) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: tz || undefined,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date());
}

export async function readBody(req, limit = 12 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error('Request body too large'), { status: 413 });
    chunks.push(c);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error('Invalid JSON'), { status: 400 });
  }
}

export function sendJSON(res, status, value, headers = {}) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(body);
}

// Server-Sent Events: one helper object per open response.
export function sse(res) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.write(': open\n\n');
  const ping = setInterval(() => !res.writableEnded && res.write(': ping\n\n'), 15000);
  res.on('close', () => clearInterval(ping));
  return {
    send(event, data) {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    end() {
      clearInterval(ping);
      if (!res.writableEnded) res.end();
    },
    get closed() {
      return res.writableEnded || res.destroyed;
    },
  };
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

let secretCache;
export function secret() {
  if (secretCache) return secretCache;
  const f = dataPath('secret');
  try {
    secretCache = fs.readFileSync(f, 'utf8').trim();
  } catch {
    secretCache = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(f, secretCache, { mode: 0o600 });
  }
  return secretCache;
}

export function sign(value) {
  return crypto.createHmac('sha256', secret()).update(String(value)).digest('base64url').slice(0, 32);
}

export function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function clip(s, n) {
  s = String(s ?? '');
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

// Strips emoji and simple emoticons from text she will see or hear (he never uses them).
const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}‍︎️⃣]/gu;
const EMOTICON = /(^|\s)(?:[:;=8][-'^]?[)(\]\[DPpOo3|\\/*]+|<\/?3+|\^_+\^|[xX]D)(?=$|\s|[.,!?])/g;
// For streamed chunks: only removes the pictographs, never touches spacing.
export function stripEmoji(s) {
  return String(s ?? '').replace(EMOJI, '');
}
export function noEmoji(s) {
  return String(s ?? '')
    .replace(EMOJI, '')
    .replace(EMOTICON, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([.,!?])/g, '$1')
    .trim();
}

export function log(...a) {
  console.log(new Date().toISOString().slice(11, 19), ...a);
}

// A hedged request: start(signal) runs once; if it has not answered after ms, it runs a second time and the
// first to answer wins (the other is cancelled). For model calls that usually answer in 2-3 s but now and
// then sit 7-12 s in a queue: the same request again usually lands somewhere quicker. A failure before the
// second start is passed on at once (so rate limits and refusals are handled as before); after it, only when
// both have failed. Resolves { value, extra } (extra: how many more were started).
export function hedged(start, ms) {
  return new Promise((resolve, reject) => {
    const ctls = [];
    let pending = 0;
    let done = false;
    let firstErr = null;
    let timer = null;
    const launch = () => {
      const ctl = new AbortController();
      ctls.push(ctl);
      pending++;
      Promise.resolve()
        .then(() => start(ctl.signal))
        .then(
          (value) => {
            if (done) return ctl.abort();
            done = true;
            clearTimeout(timer);
            for (const c of ctls) if (c !== ctl) c.abort();
            resolve({ value, extra: ctls.length - 1 });
          },
          (e) => {
            if (done) return;
            firstErr ||= e;
            if (--pending > 0) return;
            done = true;
            clearTimeout(timer);
            reject(firstErr);
          },
        );
    };
    launch();
    if (ms > 0) timer = setTimeout(() => !done && launch(), ms);
  });
}
