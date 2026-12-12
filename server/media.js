// What he shows in the conversation besides words, the way a chat assistant does:
//   - code, in any language, and what it printed when he ran it (coderun.js runs it in a locked sandbox);
//   - pictures he draws (or changes) with the image model;
//   - graphics: an SVG diagram or chart, or a small self-contained HTML page (an interactive chart, an
//     animation, a little demo), shown in a locked frame with no network.
// Each item lives in data/media/<id>/ (item.json plus any files) and becomes a line of the conversation, so
// it is in her history, it can be searched, and he sees a short description of it in later turns.
import fs from 'node:fs';
import path from 'node:path';
import { dataPath, readJSON, writeJSON, sign, safeEqual, clip, today, log } from './util.js';
import { config } from './config.js';
import { runCode, languages, resolveLanguage } from './coderun.js';
import { makeImage, spendToday } from './gemini.js';
import { PACER } from './frame.js';
import { history } from './memory.js';
import { threeImportMap } from './frame.js';

const DIR = () => dataPath('media');
const dirOf = (id) => path.join(DIR(), id);
const okId = (id) => /^m[a-z0-9]{6,20}$/.test(String(id || ''));
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', html: 'text/html', csv: 'text/csv', txt: 'text/plain', json: 'application/json', md: 'text/markdown', ics: 'text/calendar', pdf: 'application/pdf' };

const newId = () => `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function save(item, files = []) {
  const id = newId();
  const dir = dirOf(id);
  fs.mkdirSync(dir, { recursive: true });
  const names = [];
  for (const f of files) {
    const name = path.basename(String(f.name)).replace(/[^\w.-]/g, '_').slice(0, 60);
    if (!name || name === 'item.json') continue;
    fs.writeFileSync(path.join(dir, name), f.buf);
    names.push({ name, mime: f.mime, bytes: f.buf.length });
  }
  const full = { id, at: new Date().toISOString(), ...item, files: names };
  writeJSON(path.join(dir, 'item.json'), full);
  return full;
}

export const saveMedia = (item, files) => save(item, files);
// Writes back an item already saved (its files stay as they are).
export function updateMedia(item) {
  if (!okId(item?.id) || !getMedia(item.id)) return;
  writeJSON(path.join(dirOf(item.id), 'item.json'), item);
}

export function getMedia(id) {
  if (!okId(id)) return null;
  return readJSON(path.join(dirOf(id), 'item.json'), null);
}

// One file of an item, for /api/media/<id>/<name>.
export function mediaFile(id, name) {
  const item = getMedia(id);
  const f = item?.files?.find((x) => x.name === path.basename(String(name || '')));
  if (!f) return null;
  return { file: path.join(dirOf(id), f.name), mime: f.mime };
}

// The locked frame an HTML graphic runs in carries a signed token (the frame has no cookie).
export const mediaToken = (id) => sign(`media:${id}`);
export const checkMediaToken = (id, t) => okId(id) && t && safeEqual(t, mediaToken(id));

// What the screen needs to show an item (no big payloads: files are fetched by URL).
export function publicItem(item) {
  if (!item) return null;
  const { id, kind, title, language, code, stdout, stderr, ok, stopped, exitCode, phase, ran, prompt, at, version, svg } = item;
  return {
    id,
    kind,
    title,
    at,
    ...(kind === 'code' ? { language, code, ran: !!ran, ok, stdout, stderr, stopped, exitCode, phase, version } : {}),
    ...(kind === 'picture' ? { prompt } : {}),
    ...(kind === 'photo' ? { from: 'her' } : {}),
    ...(kind === 'graphic' ? { svg: !!svg, frame: item.html ? `/mframe/${id}?t=${mediaToken(id)}` : null } : {}),
    ...(kind === 'link' ? { url: item.url, site: item.site, description: item.description, note: item.note } : {}),
    ...(kind === 'links' ? { sources: item.sources, queries: item.queries } : {}),
    // cards from his everyday helpers (handy.js, research.js): a message to send, an event, places, a report
    ...(CARD_KINDS.has(kind) || LIVE_KINDS.has(kind) ? { card: item.card } : {}),
    ...(kind === 'doc' ? { from: 'her', name: item.name, docKind: item.docKind } : {}),
    files: (item.files || []).map((f) => ({ name: f.name, mime: f.mime, bytes: f.bytes, url: `/api/media/${id}/${encodeURIComponent(f.name)}` })),
  };
}

// The line it becomes in the conversation: what he can see of it in later turns (and what search finds).
export function historyText(item) {
  if (item.kind === 'code') {
    const head = `[${item.ran ? 'Ran' : 'Showed'} ${item.languageName || item.language} code${item.title ? `: ${item.title}` : ''}]`;
    const out = item.ran ? `\n[It printed]\n${clip(item.stdout || '(nothing)', 700)}${item.stderr ? `\n[Errors]\n${clip(item.stderr, 400)}` : ''}${item.files?.length ? `\n[It made ${item.files.map((f) => f.name).join(', ')}]` : ''}` : '';
    return `${head}\n${clip(item.code, 2200)}${out}`;
  }
  if (item.kind === 'picture') return `[A picture he drew: ${clip(item.prompt, 300)}]`;
  if (item.kind === 'graphic') return `[A ${item.html ? 'live graphic' : 'diagram'} he showed: ${clip(item.title || '', 120)}]`;
  if (item.kind === 'link') return `[A link he showed her: ${clip(item.title || '', 120)} <${item.url}>]`;
  if (item.kind === 'links') {
    if (!item.sources?.length) return `[He searched Google for: ${(item.queries || []).join('; ')}]`;
    return `[Sources of his answer${item.queries?.length ? ` (searched: ${item.queries.join('; ')})` : ''}: ${item.sources.map((s) => `${s.title} <${s.url}>`).join(', ')}]`;
  }
  if (CARD_KINDS.has(item.kind) || LIVE_KINDS.has(item.kind) || item.kind === 'doc') return item.line || '[Something he showed]';
  return '[Something he showed]';
}
export const CARD_KINDS = new Set(['message', 'event', 'places', 'report', 'document', 'draft', 'gfile', 'gfiles']);
// Shown by their own code on her screen (media-ui.js): a list (lists.js), a song or a video he made
// (studio.js), a YouTube video he watched (watch.js).
export const LIVE_KINDS = new Set(['list', 'song', 'video', 'youtube']);

// The page an HTML graphic runs in (served with the skill frames' locked-down policy).
export function mediaFrameHtml(id) {
  const item = getMedia(id);
  if (!item?.html) return null;
  const html = String(item.html);
  // The same frame pacing as skill apps: at most 60 frames a second, none while hidden.
  const base = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;background:#fbf8f3;color:#241d18;font:15px/1.5 Georgia,serif}</style><script>${PACER.replace(/<\/script/gi, '<\\/script')}</script>`;
  // 3D (three.js from this server) works here as in his apps.
  const head = base + threeImportMap(html);
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => m + head);
  return `<!doctype html><html><head>${head}</head><body>${html}</body></html>`;
}

// ---------- the four things he can do ----------

const LANG_NAMES = { python: 'Python', javascript: 'JavaScript', typescript: 'TypeScript', ruby: 'Ruby', perl: 'Perl', php: 'PHP', bash: 'Bash', zsh: 'zsh', c: 'C', cpp: 'C++', objc: 'Objective-C', swift: 'Swift', java: 'Java', go: 'Go', rust: 'Rust', kotlin: 'Kotlin', lua: 'Lua', r: 'R', julia: 'Julia', haskell: 'Haskell', sql: 'SQL', tcl: 'Tcl', awk: 'awk' };
const prettyLang = (l) => LANG_NAMES[resolveLanguage(l)] || String(l || 'code').slice(0, 24);

// Runs a program and shows it with its output. Returns what the model needs to explain it.
export async function runAndShow({ language, code, stdin = '', title = '' }) {
  const r = await runCode({ language, code, stdin });
  if (r.error && !r.language) return { ok: false, error: r.error };
  const files = (r.files || []).map((f) => ({ name: f.name, mime: f.mime, buf: Buffer.from(f.base64, 'base64') }));
  const item = save(
    {
      kind: 'code',
      title: clip(String(title || ''), 80),
      language: r.language,
      languageName: prettyLang(r.language),
      version: r.version,
      code: String(code),
      ran: true,
      ok: r.ok,
      phase: r.phase,
      exitCode: r.exitCode,
      stopped: r.stopped || '',
      stdout: clip(r.stdout || '', 20000),
      stderr: clip(r.stderr || '', 6000),
      ms: r.ms,
    },
    files,
  );
  return {
    item,
    answer: {
      ok: r.ok,
      shown: true,
      ...(r.phase === 'build' && !r.ok ? { compileErrors: clip(r.stderr, 2500) } : {}),
      output: clip(r.stdout || '', 4000),
      ...(r.stderr && r.phase !== 'build' ? { errors: clip(r.stderr, 2000) } : {}),
      ...(r.stopped ? { stopped: r.stopped } : {}),
      ...(files.length ? { madeFiles: files.map((f) => f.name), note: 'Pictures, SVG and HTML files it made are shown with it.' } : {}),
      seconds: +(r.ms / 1000).toFixed(1),
    },
  };
}

export function showCode({ language, code, title = '' }) {
  const src = String(code || '');
  if (!src.trim()) return { answer: { ok: false, error: 'There is no code to show.' } };
  const id = resolveLanguage(language);
  const item = save({ kind: 'code', title: clip(String(title || ''), 80), language: id || String(language || 'text').toLowerCase().slice(0, 24), languageName: prettyLang(language), code: src.slice(0, 200_000), ran: false });
  return { item, answer: { ok: true, shown: true } };
}

// SVG goes on screen as an image (no scripts run in an <img>); HTML runs in a locked frame.
export function showGraphic({ title = '', svg = '', html = '' }) {
  const s = String(svg || '').trim();
  const h = String(html || '').trim();
  if (!s && !h) return { answer: { ok: false, error: 'Give svg or html.' } };
  if (s && !/^<svg[\s>]/i.test(s.replace(/^<\?xml[^>]*>\s*/i, ''))) return { answer: { ok: false, error: 'svg must be one <svg> element.' } };
  if (s.length > 400_000 || h.length > 400_000) return { answer: { ok: false, error: 'That graphic is too big (over 400 KB).' } };
  if (h && /<(script|link|img|iframe)[^>]+(src|href)\s*=\s*["']?https?:/i.test(h)) return { answer: { ok: false, error: 'The page cannot load anything from the internet: inline the code and draw the pictures yourself.' } };
  let svgText = s;
  if (svgText && !/xmlns=/.test(svgText)) svgText = svgText.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  const files = svgText ? [{ name: 'graphic.svg', mime: 'image/svg+xml', buf: Buffer.from(svgText) }] : [];
  const item = save({ kind: 'graphic', title: clip(String(title || ''), 80), svg: !!svgText, html: h || undefined }, files);
  return { item, answer: { ok: true, shown: true } };
}

function pictureState() {
  const f = path.join(DIR(), 'pictures-today.json');
  const d = readJSON(f, {});
  const day = today(config().timezone);
  return { f, s: d.day === day ? d : { day, count: 0 } };
}
export const picturesPerDay = () => Math.max(0, Math.min(60, +config().budget?.chatPicturesPerDay || 16));

// The most recent picture in the conversation (for "make it blue", "now add a hat").
function lastPicture() {
  const h = history();
  for (let i = h.length - 1; i >= Math.max(0, h.length - 40); i--) {
    const it = h[i].media && getMedia(h[i].media);
    if (it?.kind === 'picture' && it.files?.[0]) return { item: it, buf: fs.readFileSync(path.join(dirOf(it.id), it.files[0].name)) };
  }
  return null;
}

// Draws a picture (or changes the last one). `make` and `shrink` are replaceable in tests.
export async function drawPicture({ prompt, change = false }, { make = makeImage, shrink } = {}) {
  const p = String(prompt || '').trim();
  if (!p) return { answer: { ok: false, error: 'Say what to draw.' } };
  const { f, s } = pictureState();
  if (s.count >= picturesPerDay()) return { answer: { ok: false, error: `Today's ${picturesPerDay()} pictures are drawn; more tomorrow.` } };
  if (spendToday().left < 0.2) return { answer: { ok: false, error: "Today's budget is nearly used up." } };
  const base = change ? lastPicture() : null;
  if (change && !base) return { answer: { ok: false, error: 'There is no earlier picture in this conversation to change; draw a new one.' } };
  const instruction = base ? `Change this picture: ${p}. Keep everything else about it the same.` : `${p}\n(No text or lettering in the picture unless asked for. No watermark.)`;
  const pic = await make(instruction, base ? { images: [{ mime: base.item.files[0].mime, data: base.buf.toString('base64') }] } : {});
  s.count++;
  writeJSON(f, s);
  let buf = Buffer.from(String(pic?.data || ''), 'base64');
  let mime = pic?.mime || 'image/png';
  if (!/^image\/(png|jpeg|webp)$/.test(mime) || buf.length < 100) throw new Error('The image model did not send a picture');
  if (shrink !== null && buf.length > 900_000) {
    try {
      const sh = shrink || (await import('./harness.js')).shrinkImage;
      buf = await sh(buf.toString('base64'), mime, 1280);
      mime = 'image/webp';
    } catch (e) {
      log('could not shrink a chat picture', e.message);
    }
  }
  const ext = mime.split('/')[1].replace('jpeg', 'jpg');
  const item = save({ kind: 'picture', title: clip(p, 80), prompt: clip(p, 600), changedFrom: base?.item.id }, [{ name: `picture.${ext}`, mime, buf }]);
  return { item, answer: { ok: true, shown: true } };
}

// Tool descriptions, with the languages this computer actually has.
export function mediaDeclarations(mode) {
  const langs = languages().map((l) => l.id);
  const live = mode === 'live';
  return [
    {
      name: 'run_code',
      description: `Write a program and run it on the Mac, in a locked sandbox (no internet, no files of hers; up to 20 seconds). Use it whenever code would get the answer right: maths, dates, money, statistics, unit conversions, puzzles, simulations, text and data processing, checking an idea; and whenever she asks you to write or test code. A program can make a chart or picture by writing a .svg, .png or .html file in its folder; it is shown with the code. She sees the code and its output on her screen${live ? ', so never read code out: say what it found in plain words' : ''}. Installed: ${langs.join(', ')}. Only each language's standard library is there (Python has no numpy or matplotlib): for charts, plots and diagrams (an orbit, a graph of the numbers) use ${langs.includes('r') ? "R's built-in graphics (png(\"plot.png\", width=900, height=900); plot(...); dev.off()) or " : ''}write an .svg yourself. If the numbers feed a decision, run the sums here and pass the results to think_deeply. If it fails, read the error, fix the code and run it once more; if it fails twice, tell her plainly.`,
      parametersJsonSchema: {
        type: 'object',
        properties: {
          language: { type: 'string', description: `One of: ${langs.join(', ')}` },
          code: { type: 'string', description: 'The whole program. Print the results you need. Java: a public class Main.' },
          stdin: { type: 'string', description: 'Input for the program, if any' },
          title: { type: 'string', description: 'A few words saying what it does' },
        },
        required: ['language', 'code'],
      },
    },
    {
      name: 'show_code',
      description: `Show code on her screen without running it: when she asks for code to use somewhere else, in any language (including ones not installed here), or a long or formatted piece of code${live ? ' (never read code out loud)' : ''}.`,
      parametersJsonSchema: {
        type: 'object',
        properties: { language: { type: 'string' }, code: { type: 'string' }, title: { type: 'string', description: 'A file name or a few words' } },
        required: ['language', 'code'],
      },
    },
    {
      name: 'draw_picture',
      description: `Paint a picture for her with the image model and show it on her screen: an illustration, a scene, a card, a portrait of something, a logo idea. With change=true it changes the last picture you drew instead ("make the sky pinker"). Not for diagrams, charts or exact text and numbers (show_graphic), your own clothes (design_outfit) or your room (decorate_room). About ${picturesPerDay()} a day.`,
      parametersJsonSchema: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'A rich description: subject, setting, style, colours, mood, composition' },
          change: { type: 'boolean', description: 'true to change the last picture instead of drawing a new one' },
        },
        required: ['prompt'],
      },
    },
    {
      name: 'show_graphic',
      description: 'Show a graphic you write yourself: a diagram, chart, timeline, map, plan or explainer as one <svg>; or something interactive or animated (a chart she can tap, a small demo, a visual explanation) as a self-contained HTML page with inline <style> and <script> and no internet (for 3D, import * as THREE from "three" in a module script works: three.js is served for you). Use it when a picture explains better than words and exact shapes, labels or numbers matter; give svg or html, not both. For a painted picture use draw_picture; for a chart computed from data, run_code can draw it.',
      parametersJsonSchema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          svg: { type: 'string', description: 'One complete <svg> element with a viewBox (house colours: paper #fbf8f3, ink #241d18, brass #9f7a43, forest #3d5c4a, rose #e46f7e)' },
          html: { type: 'string', description: 'A complete small HTML page (instead of svg) for anything interactive or animated' },
        },
        required: ['title'],
      },
    },
  ];
}

// ---------- pictures she shares (uploaded, pasted, dropped or taken with the camera) ----------
const PIC_KIND = (buf) => (buf[0] === 0xff && buf[1] === 0xd8 ? 'jpeg' : buf.slice(0, 4).toString('hex') === '89504e47' ? 'png' : buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP' ? 'webp' : buf.slice(0, 4).toString() === 'GIF8' ? 'gif' : null);
export const MAX_PICTURES = 6;

// Keeps her pictures (checked to really be pictures, at most six, 8 MB each) so they show in the conversation
// and he can look at them again in the next few turns. Returns [{ id, mime, data }] (data: base64).
export function saveHerPictures(images = []) {
  const out = [];
  for (const img of (Array.isArray(images) ? images : []).slice(0, MAX_PICTURES)) {
    const buf = Buffer.from(String(img?.data || ''), 'base64');
    const kind = buf.length > 64 && buf.length <= 8 * 1024 * 1024 ? PIC_KIND(buf) : null;
    if (!kind) continue;
    const mime = `image/${kind}`;
    const item = save({ kind: 'photo', from: 'her', title: 'A picture she shared' }, [{ name: `photo.${kind.replace('jpeg', 'jpg')}`, mime, buf }]);
    out.push({ id: item.id, mime, data: buf.toString('base64') });
  }
  return out;
}

// Pictures she shared before, by id, in the shape saveHerPictures gives (Try again and Edit send them again).
export function keptPictures(ids = []) {
  const out = [];
  for (const id of Array.isArray(ids) ? ids.slice(0, MAX_PICTURES) : []) {
    const it = getMedia(id);
    const f = it?.kind === 'photo' && it.files?.[0];
    if (!f) continue;
    try {
      out.push({ id, mime: f.mime, data: fs.readFileSync(path.join(dirOf(id), f.name)).toString('base64') });
    } catch {}
  }
  return out;
}

// Her recent pictures again, as model parts, for follow-up questions ("and the one on the left?").
export function pictureParts(ids = [], max = 4) {
  const parts = [];
  for (const id of ids) {
    if (parts.length >= max) break;
    const it = getMedia(id);
    const f = it?.kind === 'photo' && it.files?.[0];
    if (!f) continue;
    try {
      parts.push({ inlineData: { mimeType: f.mime, data: fs.readFileSync(path.join(dirOf(id), f.name)).toString('base64') } });
    } catch {}
  }
  return parts;
}

export const MEDIA_TOOLS = new Set(['run_code', 'show_code', 'draw_picture', 'show_graphic']);

// Runs one of the four. Shows the item through fx (the screen, and the conversation history). Returns the
// tool answer for the model.
export async function runMediaTool(name, args, fx) {
  let r;
  if (name === 'run_code') r = await runAndShow(args);
  else if (name === 'show_code') r = showCode(args);
  else if (name === 'show_graphic') r = showGraphic(args);
  else if (name === 'draw_picture') {
    fx({ type: 'express', action: 'think' });
    r = await drawPicture(args).catch((e) => {
      log('draw_picture failed', e.message);
      return { answer: { ok: false, error: "The drawing didn't come out this time. Tell her briefly and offer to try again, maybe described differently." } };
    });
  } else return { ok: false, error: 'unknown' };
  if (r.item) fx({ type: 'media', item: publicItem(r.item), text: historyText(r.item) });
  return r.answer || { ok: false, error: r.error || "It didn't work this time. Tell her briefly and offer to try again." };
}

export const _test = { save, okId, historyText };
