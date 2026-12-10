// Custom artwork for skills: a few bespoke illustrations painted by the image model in one house style, so his
// apps look like they belong together. Used sparingly: the spec decides where a picture adds real value (a
// header, an empty state, a game board, a card), at most 3 per build and a few a day (about 4 cents each).
// Every picture is checked by its bytes (PNG or WebP only, size and dimensions limited) before it is stored
// with the skill's files; the frame serves it inline as a data: URL, which its CSP already allows.
import { makeImage, spendToday } from './gemini.js';
import { config } from './config.js';
import { shrinkImage } from './harness.js';
import { saveAsset, imageKind, MAX_ASSET_BYTES } from './skills.js';
import { dataPath, readJSON, writeJSON, today, clip } from './util.js';

const FILE = dataPath('art.json');
export const PER_BUILD = 3;
export const ROLES = ['header', 'empty', 'board', 'card', 'background', 'spot'];
const SIZES = { header: 768, board: 768, background: 768, empty: 512, card: 512, spot: 384 };

export const HOUSE_STYLE =
  'House style: a refined storybook-meets-stationery illustration, like a plate from a beautifully printed modern book or a letterpress card. Gouache and fine ink line on warm paper, subtle paper grain, soft natural light, calm composition with generous negative space. Palette only: linen #efe8dd, warm paper #fbf8f3, honey oak #b98b5a, espresso #241d18, brass #9f7a43, muted forest green #3d5c4a, a touch of oxblood #8c3d38. Grown-up and elegant, never childish or cartoonish, no cute faces, no neon, no gradients like clip art, no text, no letters, no numbers, no logos, no borders or frames, no people\'s faces.';

const ROLE_NOTES = {
  header: 'Wide header illustration (landscape, about 2:1), the subject on one side with quiet space for a title on the other.',
  empty: 'A small still-life vignette for an empty state, centred, fading softly into the paper at the edges.',
  board: 'A game board or playing surface seen from directly above, flat and evenly lit, crisp edges, nothing else in the picture.',
  card: 'A small square illustration for a card, one simple subject, centred.',
  background: 'A very quiet, low-contrast background texture with a few motifs near the edges, nothing in the centre.',
  spot: 'A tiny spot illustration, one simple object, centred on plain paper.',
};

export function paintPrompt({ prompt, role = 'spot', accent } = {}) {
  return `${clip(String(prompt || '').trim(), 900)}\n${ROLE_NOTES[role] || ROLE_NOTES.spot}${accent && /^#[0-9a-f]{6}$/i.test(accent) ? ` Let ${accent} be the accent colour.` : ''}\n${HOUSE_STYLE}`;
}

// The bytes the image model sent: PNG, WebP or JPEG (decoded in Chrome, then re-encoded as WebP).
export function sourceKind(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  return imageKind(buf);
}

// Width and height from a PNG or WebP header (no decoder needed).
export function dimensions(buf) {
  const k = imageKind(buf);
  if (k === 'png') return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  if (k === 'webp') {
    const chunk = buf.subarray(12, 16).toString('latin1');
    if (chunk === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    if (chunk === 'VP8L') {
      const b = buf.readUInt32LE(21);
      return { width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff) };
    }
    if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
  }
  return null;
}

// What may be stored: PNG or WebP by its bytes, at most 600 KB and 1024 px a side.
export function validateStored(buf) {
  const kind = imageKind(buf);
  if (!kind) return { ok: false, error: 'not a PNG or WebP picture' };
  if (buf.length > MAX_ASSET_BYTES) return { ok: false, error: `too big (${Math.round(buf.length / 1024)} KB)` };
  const d = dimensions(buf);
  if (!d || d.width < 8 || d.height < 8 || d.width > 1024 || d.height > 1024) return { ok: false, error: `unexpected size ${d ? `${d.width}x${d.height}` : '(unreadable)'}` };
  return { ok: true, kind, ...d, bytes: buf.length };
}

function state() {
  const d = readJSON(FILE, {});
  const day = today(config().timezone);
  return d.day === day ? d : { day, count: 0, usd: 0 };
}

export function perDay() {
  return Math.max(0, Math.min(40, +config().budget?.imagesPerDay || 8));
}

// May one more picture be painted? `painted` is how many this build already has.
export function canPaint({ painted = 0 } = {}) {
  if (painted >= PER_BUILD) return { ok: false, why: `at most ${PER_BUILD} pictures per build` };
  const s = state();
  if (s.count >= perDay()) return { ok: false, why: `the day's ${perDay()} pictures are painted` };
  if (spendToday().left < 0.25) return { ok: false, why: 'the day is nearly out of budget' };
  return { ok: true };
}

function count(usd) {
  const s = state();
  s.count++;
  s.usd = +(s.usd + (usd || 0)).toFixed(4);
  writeJSON(FILE, s);
}

// Paints one picture for a version and stores it with the skill. Returns { file, role, bytes, width, height }.
// `make` and `shrink` are the image model and Chrome's re-encoder (replaced in tests).
export async function paint({ sid, n, name, prompt, role = 'spot', accent, painted = 0 }, { make = makeImage, shrink = shrinkImage } = {}) {
  const can = canPaint({ painted });
  if (!can.ok) throw Object.assign(new Error(`Not painting ${name}: ${can.why}`), { capped: true });
  const before = spendToday().usd;
  const pic = await make(paintPrompt({ prompt, role, accent }));
  count(Math.max(0, spendToday().usd - before));
  const raw = Buffer.from(String(pic?.data || ''), 'base64');
  const src = sourceKind(raw);
  if (!src || !/^image\/(png|webp|jpeg)$/.test(pic?.mime || '')) throw new Error('The image model did not send a PNG, WebP or JPEG picture');
  if (raw.length > 12_000_000) throw new Error('The picture the model sent is too big');
  const out = await shrink(raw.toString('base64'), `image/${src}`, SIZES[role] || 512);
  const v = validateStored(out);
  if (!v.ok) throw new Error(`The painted picture failed its check: ${v.error}`);
  const file = await saveAsset(sid, n, name, out, v.kind);
  return { file, role, bytes: v.bytes, width: v.width, height: v.height };
}

export const _test = { state, ROLE_NOTES };
