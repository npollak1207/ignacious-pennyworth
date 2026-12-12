// Pictures from her Google Photos, with Google's own picker: she taps "From Google Photos", picks up to six in
// Google's page (he never sees her library, only what she picks), and they are added to her message like any
// picture she shares. The picker session is deleted as soon as they are in.
import { clip, log } from './util.js';
import { gfetch, gapi, photosReady } from './google.js';

const API = 'https://photospicker.googleapis.com/v1';
const MAX = 6;
const MAX_BYTES = 8 * 1024 * 1024;
export const photoHooks = { gfetch: (u, o) => gfetch(u, o), gapi: (u, o) => gapi(u, o), now: () => Date.now() };

// Sessions she started here (so the app can only ask about its own): id -> { at }.
const mine = new Map();
const okId = (id) => /^[\w-]{6,200}$/.test(String(id || ''));

const seconds = (d) => parseFloat(String(d || '').replace(/s$/, '')) || 0;

export async function startPick() {
  if (!photosReady()) return { ok: false, status: 400, error: 'Connect Google in Settings first (on the computer he lives on), so you can pick from Google Photos.' };
  for (const [k, v] of mine) if (photoHooks.now() - v.at > 60 * 60_000) mine.delete(k);
  try {
    const s = await photoHooks.gapi(`${API}/sessions`, { method: 'POST', body: { pickingConfig: { maxItemCount: String(MAX) } } });
    if (!s?.id || !s.pickerUri) return { ok: false, status: 502, error: 'Google Photos did not open a picker.' };
    mine.set(s.id, { at: photoHooks.now() });
    return { ok: true, id: s.id, url: `${s.pickerUri.replace(/\/$/, '')}/autoclose`, every: Math.max(2, Math.min(10, seconds(s.pollingConfig?.pollInterval) || 3)), within: Math.min(1800, seconds(s.pollingConfig?.timeoutIn) || 900) };
  } catch (e) {
    log('photos picker failed', e.status || '', clip(e.message, 160));
    if (e.reason === 'FAILED_PRECONDITION') return { ok: false, status: 400, error: 'That Google account has no Google Photos.' };
    return { ok: false, status: 502, error: 'Google Photos could not be reached just now.' };
  }
}

// Has she picked yet? When she has: the pictures, as { data (base64), mime }, and the session goes.
export async function pickResult(id) {
  if (!okId(id) || !mine.has(id)) return { ok: false, status: 404, error: 'No such picker.' };
  let s;
  try {
    s = await photoHooks.gapi(`${API}/sessions/${encodeURIComponent(id)}`);
  } catch (e) {
    if (e.status === 404) mine.delete(id);
    return { ok: false, status: e.status === 404 ? 404 : 502, error: e.status === 404 ? 'That picker has closed.' : 'Google Photos could not be reached just now.' };
  }
  if (!s.mediaItemsSet) return { ok: true, waiting: true };
  const items = [];
  let token = '';
  for (let page = 0; page < 3 && items.length < MAX; page++) {
    const j = await photoHooks.gapi(`${API}/mediaItems?sessionId=${encodeURIComponent(id)}&pageSize=${MAX}${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`);
    items.push(...(j.mediaItems || []));
    token = j.nextPageToken;
    if (!token) break;
  }
  const pictures = [];
  let videos = 0;
  for (const it of items.slice(0, MAX)) {
    const f = it.mediaFile || {};
    if (it.type === 'VIDEO' || /^video\//.test(f.mimeType || '')) {
      videos++;
      continue;
    }
    if (!f.baseUrl || !/^https:\/\/[\w.-]+\.(googleusercontent|google)\.com\//.test(f.baseUrl)) continue;
    try {
      // A copy at most 2048 pixels across (Google makes it a JPEG; the original stays in her library).
      const r = await photoHooks.gfetch(`${f.baseUrl}=w2048-h2048`, { timeoutMs: 30_000 });
      if (!r.ok) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 64 || buf.length > MAX_BYTES) continue;
      const mime = buf[0] === 0xff && buf[1] === 0xd8 ? 'image/jpeg' : buf.slice(0, 4).toString('hex') === '89504e47' ? 'image/png' : buf.slice(8, 12).toString() === 'WEBP' ? 'image/webp' : null;
      if (mime) pictures.push({ data: buf.toString('base64'), mime });
    } catch (e) {
      log('a google photo did not download', clip(e.message, 120));
    }
  }
  mine.delete(id);
  photoHooks.gapi(`${API}/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
  log('google photos picked', pictures.length, videos ? `(${videos} videos left out)` : '');
  return { ok: true, pictures, ...(videos ? { videos } : {}) };
}

// She closed the picker without choosing: the session goes.
export async function cancelPick(id) {
  if (!okId(id) || !mine.has(id)) return { ok: true };
  mine.delete(id);
  await photoHooks.gapi(`${API}/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
  return { ok: true };
}

export const _test = { mine };
