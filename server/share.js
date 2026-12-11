// Things she shares with him from other apps. The installed app is an Android share target (see
// public/manifest.webmanifest): the share sheet POSTs multipart form data (title, text, url, image files) to
// /share with her normal login cookie. The item is kept in data/shared.json (+ data/shared/<id>.<ext> for
// pictures) and she lands back in the app with ?shared=<id>, where he reacts: he looks at a picture, and for
// a link he reads the page's title and description, fetched here on the server (public addresses only).
// Each item gets a line in his journal, with what he said about it.
import fs from 'node:fs';
import { saveHerDocs } from './docs.js';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import dns from 'node:dns';
import zlib from 'node:zlib';
import { dataPath, readJSON, writeJSON, id as newId, clip, log, sendJSON } from './util.js';

const LIST = dataPath('shared.json');
const DIR = dataPath('shared');
const MAX_BODY = 30 * 1024 * 1024;
const MAX_IMAGE = 15 * 1024 * 1024;
const KEEP = 200;

export function sharedItems() {
  return readJSON(LIST, []);
}
function saveItems(list) {
  writeJSON(LIST, list.slice(-KEEP));
}
export function sharedItem(itemId) {
  return sharedItems().find((x) => x.id === itemId) || null;
}

// What the app and the journal see (no file paths).
export function publicItem(x) {
  if (!x) return null;
  const { file, ...rest } = x;
  return { ...rest, image: file ? `/api/shared/${x.id}/image` : null };
}

// ---------- pictures ----------
// Only real pictures are kept, recognised by their first bytes (never by the name or type the sender gave).
export function sniffImage(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: 'png' };
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  if (/^GIF8[79]a/.test(buf.subarray(0, 6).toString('latin1'))) return { mime: 'image/gif', ext: 'gif' };
  const brand = buf.subarray(4, 12).toString('latin1');
  if (/^ftyp(heic|heix|hevc|mif1|msf1)/.test(brand)) return { mime: 'image/heic', ext: 'heic' };
  return null;
}

export function imagePath(item) {
  return item?.file ? path.join(DIR, path.basename(item.file)) : null;
}

// ---------- the share target ----------
const URL_IN_TEXT = /\bhttps?:\/\/[^\s<>"']+/i;

// Builds an item from the share sheet's fields. Android often puts the link in "text" instead of "url".
export function itemFromForm({ title, text, url } = {}) {
  title = clip(String(title || '').trim(), 300);
  text = clip(String(text || '').trim(), 2000);
  url = String(url || '').trim();
  if (!url) {
    const m = URL_IN_TEXT.exec(text);
    if (m) {
      url = m[0].replace(/[).,;!?]+$/, '');
      text = text.replace(m[0], '').trim();
    }
  }
  try {
    const u = new URL(url);
    url = ['http:', 'https:'].includes(u.protocol) ? u.href.slice(0, 2000) : '';
  } catch {
    url = '';
  }
  return { title, text, url };
}

async function readRaw(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error('Too big'), { status: 413 });
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

// POST /share. isAuthed: the server's normal cookie check. Answers with a redirect into the app.
export async function handleShareTarget(req, res, { isAuthed }) {
  // A share comes from the browser itself (no initiator) or from the app's own page; never from another site.
  const site = String(req.headers['sec-fetch-site'] || '');
  if (site === 'cross-site' || site === 'same-site') {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('Sharing only works from the share sheet.');
  }
  if (!isAuthed(req)) {
    res.writeHead(303, { location: '/?shared=locked', 'cache-control': 'no-store' });
    return res.end();
  }
  const ct = String(req.headers['content-type'] || '');
  if (!/^multipart\/form-data|^application\/x-www-form-urlencoded/i.test(ct)) {
    res.writeHead(303, { location: '/?shared=empty', 'cache-control': 'no-store' });
    return res.end();
  }
  let form;
  try {
    const body = await readRaw(req, MAX_BODY);
    form = await new Response(body, { headers: { 'content-type': ct } }).formData();
  } catch (e) {
    log('share failed', e.status === 413 ? 'too big' : 'unreadable form');
    res.writeHead(303, { location: `/?shared=${e.status === 413 ? 'toobig' : 'empty'}`, 'cache-control': 'no-store' });
    return res.end();
  }
  const fields = itemFromForm({ title: form.get('title'), text: form.get('text'), url: form.get('url') });
  let picture = null;
  let doc = null;
  for (const f of form.getAll('image').slice(0, 4)) {
    if (typeof f === 'string' || !f?.size || f.size > Math.max(MAX_IMAGE, 10 * 1024 * 1024)) continue;
    const buf = Buffer.from(await f.arrayBuffer());
    const kind = buf.length <= MAX_IMAGE && sniffImage(buf);
    if (kind) {
      picture = { buf, ...kind, name: clip(String(f.name || ''), 120) };
      break;
    }
    // A document (PDF, Word, text): it waits in the typing bar for her to send, with her words if she adds any.
    if (!doc) doc = saveHerDocs([{ name: String(f.name || 'document'), data: buf.toString('base64') }])[0] || null;
  }
  if (doc && !picture) {
    res.writeHead(303, { location: `/?doc=${doc.id}`, 'cache-control': 'no-store' });
    return res.end();
  }
  const r = saveShared({ ...fields, picture });
  res.writeHead(303, { location: r ? `/?shared=${r.id}` : '/?shared=empty', 'cache-control': 'no-store' });
  res.end();
}

// Stores one shared item (also used by tests). Returns the item, or null when there was nothing in it.
export function saveShared({ title = '', text = '', url = '', picture = null } = {}) {
  if (!title && !text && !url && !picture) return null;
  const item = {
    id: newId('s'),
    at: new Date().toISOString(),
    kind: picture ? 'image' : url ? 'link' : 'text',
    title,
    text,
    url,
  };
  if (picture) {
    fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
    item.file = `${item.id}.${picture.ext}`;
    item.mime = picture.mime;
    fs.writeFileSync(path.join(DIR, item.file), picture.buf, { mode: 0o600 });
  }
  if (url) item.preview = { pending: true };
  const list = sharedItems();
  list.push(item);
  // Pictures of items that fall off the end are removed too.
  for (const old of list.slice(0, Math.max(0, list.length - KEEP))) if (old.file) fs.rmSync(path.join(DIR, path.basename(old.file)), { force: true });
  saveItems(list);
  log('shared', item.kind);
  if (url) fetchPreview(item.id, url);
  return item;
}

const previews = new Map();
function fetchPreview(itemId, url) {
  const p = linkPreview(url)
    .catch((e) => ({ error: clip(e.message, 120) }))
    .then((preview) => {
      update(itemId, (x) => (x.preview = preview));
      return preview;
    })
    .finally(() => previews.delete(itemId));
  previews.set(itemId, p);
  return p;
}

function update(itemId, fn) {
  const list = sharedItems();
  const x = list.find((i) => i.id === itemId);
  if (!x) return null;
  fn(x);
  saveItems(list);
  return x;
}

// Waits (a little) for a link's title and description if they are still on their way.
export async function sharedWithPreview(itemId, waitMs = 6000) {
  const p = previews.get(itemId);
  if (p) await Promise.race([p, new Promise((r) => setTimeout(r, waitMs))]);
  return sharedItem(itemId);
}

export function setReaction(itemId, text) {
  const t = clip(String(text || '').replace(/\[\[\w+\]\]/g, '').replace(/\s+/g, ' ').trim(), 600);
  if (!t) return null;
  return update(itemId, (x) => (x.reaction = t));
}

export function deleteShared(itemId) {
  const list = sharedItems();
  const x = list.find((i) => i.id === itemId);
  if (!x) return false;
  if (x.file) fs.rmSync(path.join(DIR, path.basename(x.file)), { force: true });
  saveItems(list.filter((i) => i.id !== itemId));
  return true;
}

// For his persona: what she shared in the last few days.
export function recentShares(n = 3, days = 3) {
  const since = Date.now() - days * 86400_000;
  return sharedItems()
    .filter((x) => Date.parse(x.at) > since)
    .slice(-n)
    .map((x) => {
      const what = x.kind === 'image' ? `a picture${x.title || x.text ? ` ("${clip(x.title || x.text, 60)}")` : ''}` : x.kind === 'link' ? `a link: ${clip(x.preview?.title || x.title || x.url, 80)}` : `a note: "${clip(x.text || x.title, 80)}"`;
      return `- [${x.id}] ${x.at.slice(0, 10)}: ${what}${x.reaction ? `; you said: ${clip(x.reaction, 120)}` : ''}`;
    });
}

// The words he gets when she shares something (also sent as-is over a live voice session).
// How a share is kept in the chat history (the full prompt with its instructions is only sent once).
export function shareLabel(itemId) {
  const x = sharedItem(itemId);
  if (!x) return '[She shared something with you]';
  const what = x.kind === 'image' ? 'a picture' : x.kind === 'link' ? 'a link' : 'a note';
  const title = x.preview?.title || x.title || '';
  const words = x.text && x.kind !== 'text' ? `, saying "${x.text}"` : x.kind === 'text' ? `: "${x.text}"` : '';
  return clip(`[She shared ${what} with you${title ? `: "${title}"` : ''}${x.url ? ` (${x.url})` : ''}${words}]`, 500);
}

export function sharePrompt(item) {
  if (!item) return '';
  const lines = [`[She just shared this with you from another app (shared item ${item.id}).`];
  if (item.kind === 'image') lines.push('It is the picture attached.');
  if (item.title) lines.push(`Title: ${clip(item.title, 200)}`);
  if (item.url) lines.push(`Link: ${item.url}`);
  const pv = item.preview || {};
  if (pv.title && pv.title !== item.title) lines.push(`The page is called: ${clip(pv.title, 200)}${pv.site ? ` (${clip(pv.site, 60)})` : ''}`);
  if (pv.description) lines.push(`The page says: ${clip(pv.description, 400)}`);
  if (item.url && pv.error) lines.push('(The page itself could not be read.)');
  if (item.text) lines.push(`Her words: ${clip(item.text, 600)}`);
  lines.push('React to it naturally and briefly, as yourself. Then offer, in a few words, to remember it, add it to one of your skills, or build a little skill from it, whichever fits best.]');
  return lines.join('\n');
}

// ---------- link previews, from public addresses only ----------
export function isPrivateAddress(addr) {
  const a = String(addr || '').toLowerCase().replace(/^\[|\]$/g, '');
  const v4 = net.isIPv4(a) ? a : /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a)?.[1];
  if (v4) {
    const [p, q] = v4.split('.').map(Number);
    return (
      p === 0 || p === 10 || p === 127 || (p === 169 && q === 254) || (p === 172 && q >= 16 && q <= 31) || (p === 192 && q === 168) ||
      (p === 100 && q >= 64 && q <= 127) || (p === 192 && q === 0) || (p === 198 && (q === 18 || q === 19)) || p >= 224
    );
  }
  if (net.isIPv6(a)) return a === '::' || a === '::1' || /^f[cd]/.test(a) || /^fe[89ab]/.test(a) || /^ff/.test(a) || /^64:ff9b:/.test(a) || /^::ffff:/.test(a) || /^2001:db8:/.test(a);
  return true; // not an address at all
}

// Resolves the name itself and refuses private addresses, at the moment of connecting (so a name that
// changes its answer between a check and the request can't reach the home network).
function guardedLookup(hostname, opts, cb) {
  dns.lookup(hostname, { all: true }, (err, addrs) => {
    if (err) return cb(err);
    if (!addrs.length || addrs.some((x) => isPrivateAddress(x.address))) return cb(Object.assign(new Error('That address is not public'), { code: 'EBLOCKED' }));
    if (opts?.all) return cb(null, addrs);
    cb(null, addrs[0].address, addrs[0].family);
  });
}

function getOnce(url, { timeoutMs = 8000, maxBytes = 1_500_000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    if (!['http:', 'https:'].includes(u.protocol)) return reject(new Error('Only web links'));
    if (u.port && !['80', '443', '8080', '8443'].includes(u.port)) return reject(new Error('Unusual port'));
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host) && isPrivateAddress(host)) return reject(new Error('That address is not public'));
    if (/^(localhost|.*\.local|.*\.internal|.*\.lan|.*\.home|.*\.ts\.net)$/i.test(host)) return reject(new Error('That address is not public'));
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.get(
      u,
      {
        lookup: guardedLookup,
        timeout: timeoutMs,
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; TeddyBearLinkPreview/1.0)', accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', 'accept-encoding': 'gzip, deflate, br', 'accept-language': 'en' },
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          return resolve({ redirect: new URL(res.headers.location, u).href });
        }
        if (res.statusCode >= 400) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode}`));
        }
        const type = String(res.headers['content-type'] || '');
        if (type && !/html|xml/i.test(type)) {
          res.resume();
          return resolve({ type, body: '' });
        }
        const enc = String(res.headers['content-encoding'] || '').toLowerCase();
        const stream = enc === 'gzip' ? res.pipe(zlib.createGunzip()) : enc === 'deflate' ? res.pipe(zlib.createInflate()) : enc === 'br' ? res.pipe(zlib.createBrotliDecompress()) : res;
        const chunks = [];
        let size = 0;
        stream.on('data', (c) => {
          size += c.length;
          chunks.push(c);
          if (size > maxBytes) {
            req.destroy();
            stream.destroy();
            resolve({ type, body: Buffer.concat(chunks).toString('utf8') });
          }
        });
        stream.on('end', () => resolve({ type, body: Buffer.concat(chunks).toString('utf8') }));
        stream.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error('Timed out')));
    req.on('error', reject);
  });
}

// A public web page, following up to five redirects (each hop checked again): { url (where it ended up),
// type, body } (body is empty for anything that is not a web page).
// With { firstHopOnly: true } it only asks where a redirect points (one request, nothing more is read).
export async function fetchPage(url, opts = {}) {
  let cur = url;
  for (let hop = 0; hop < 6; hop++) {
    const r = await getOnce(cur, opts);
    if (!r.redirect) return { url: cur, type: r.type, body: r.body };
    if (opts.firstHopOnly) return { url: r.redirect, type: '', body: '' };
    cur = r.redirect;
  }
  throw new Error('Too many redirects');
}

export async function linkPreview(url) {
  const r = await fetchPage(url);
  const site = new URL(r.url).hostname.replace(/^www\./, '');
  if (!r.body) return { site, url: r.url, note: r.type ? `A ${r.type.split(';')[0]} file` : undefined };
  const meta = parseMeta(r.body);
  return { ...meta, site: meta.site || site, url: r.url };
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
function decode(s) {
  return String(s || '')
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
      if (e[0] === '#') {
        const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
      }
      return ENT[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

// The title, description and site name from a page's <head>.
export function parseMeta(html) {
  const head = String(html).slice(0, 400_000);
  const metas = {};
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const key = /\b(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    const content = /\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/i.exec(tag);
    if (key && content && !(key in metas)) metas[key] = decode(content[1] ?? content[2]);
  }
  const titleTag = decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1] || '');
  const out = {
    title: clip(metas['og:title'] || metas['twitter:title'] || titleTag, 200),
    description: clip(metas['og:description'] || metas['twitter:description'] || metas.description || '', 500),
    site: clip(metas['og:site_name'] || '', 80),
  };
  for (const k of Object.keys(out)) if (!out[k]) delete out[k];
  return out;
}

// ---------- the app's API (/api/shared...) ----------
export async function sharedApi(req, res, p, m) {
  let mm;
  if (p === '/api/shared' && m === 'GET') return sendJSON(res, 200, { items: sharedItems().slice().reverse().map(publicItem) }), true;
  if ((mm = p.match(/^\/api\/shared\/(s[a-z0-9]+)$/))) {
    if (m === 'GET') {
      const it = await sharedWithPreview(mm[1]);
      if (!it) return sendJSON(res, 404, { error: 'no such item' }), true;
      return sendJSON(res, 200, { item: publicItem(it), prompt: sharePrompt(it) }), true;
    }
    if (m === 'DELETE') return sendJSON(res, 200, { ok: deleteShared(mm[1]) }), true;
  }
  if ((mm = p.match(/^\/api\/shared\/(s[a-z0-9]+)\/image$/)) && m === 'GET') {
    const it = sharedItem(mm[1]);
    const f = imagePath(it);
    if (!f || !fs.existsSync(f)) return sendJSON(res, 404, { error: 'not found' }), true;
    res.writeHead(200, { 'content-type': it.mime || 'application/octet-stream', 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" });
    fs.createReadStream(f).on('error', () => res.destroy()).pipe(res);
    return true;
  }
  return false;
}
