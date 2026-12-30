// How his room is decorated: the walls, the floor, the rug, the curtains and up to four pieces of furniture or
// plants (he gets up and uses them now and then: sits in the chair, naps in the bed, plays the gramophone). She chooses in the "Decorate his room" sheet, or asks him and he does it with the decorate_room tool.
// Some things in the sheet only arrive with a milestone (server/milestones.js), so the room slowly becomes theirs.
// Beyond the sheet, anything she asks for he designs himself (server/roomdesign.js): his own looks for the walls,
// floor, rug and curtains (any colours, the room's own patterns, or a picture painted for it), the furniture in
// other colours, a whole new room. Those are kept here as custom looks, with the pictures in data/decor-pics/,
// and every change can be undone (the last few rooms are kept).
// Kept in data/decor.json; every change is broadcast to the app as a `decor` event.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { dataPath, readJSON, writeJSON, log, clip } from './util.js';
import { reachedMilestones } from './milestones.js';

const FILE = dataPath('decor.json');
export const MAX_PIECES = 4;
// his own looks kept per kind (the oldest not in the room or its history go first), and rooms kept for undo
export const MAX_CUSTOM = 24;
export const MAX_HISTORY = 12;
const PICS = () => dataPath('decor-pics');

// `say` is how he describes it in his own words; `unlock` is a milestone id.
export const CATALOG = {
  wall: [
    { id: 'sage', label: 'Sage panelling', say: 'limewashed walls over sage-green panelling' },
    { id: 'duck-egg', label: 'Duck-egg blue', say: 'duck-egg blue walls' },
    { id: 'cream-stripe', label: 'Cream stripe', say: 'warm cream wallpaper with a fine stripe' },
    { id: 'oxblood', label: 'Oxblood panels', say: 'oxblood-red panelling under warm cream walls' },
    { id: 'willow', label: 'Willow leaf paper', say: 'a leafy willow-bough wallpaper', unlock: 'one-month' },
    { id: 'study', label: 'Dark green study', say: 'deep green study walls', unlock: 'one-year' },
    { id: 'blush', label: 'Blush pink', say: 'soft blush-pink walls over rose panelling' },
    { id: 'butter', label: 'Butter yellow', say: 'sunny butter-yellow walls' },
    { id: 'lavender', label: 'Lavender', say: 'pale lavender walls with grey-lilac panelling' },
    { id: 'navy', label: 'Navy panels', say: 'deep navy panelling under chalk-white walls', unlock: 'one-week' },
    { id: 'terracotta', label: 'Terracotta', say: 'warm terracotta walls', unlock: 'hundred-days' },
  ],
  floor: [
    { id: 'oak', label: 'Oak boards', say: 'wide oak floorboards' },
    { id: 'painted', label: 'Painted boards', say: 'painted floorboards' },
    { id: 'parquet', label: 'Herringbone parquet', say: 'a herringbone parquet floor', unlock: 'hundred-days' },
    { id: 'walnut', label: 'Dark walnut', say: 'dark walnut floorboards' },
    { id: 'whitewashed', label: 'Whitewashed boards', say: 'pale whitewashed floorboards' },
    { id: 'sage-painted', label: 'Sage painted boards', say: 'sage-green painted floorboards', unlock: 'one-month' },
  ],
  rug: [
    { id: 'braided', label: 'Braided wool', say: 'a round braided wool rug' },
    { id: 'striped', label: 'Striped wool', say: 'a striped wool rug' },
    { id: 'sheepskin', label: 'Sheepskin', say: 'a soft sheepskin', unlock: 'first-memory' },
    { id: 'persian', label: 'Persian', say: 'an old Persian rug', unlock: 'fifty-memories' },
    { id: 'none', label: 'Bare boards', say: 'no rug' },
  ],
  curtains: [
    { id: 'linen', label: 'Natural linen', say: 'natural linen curtains' },
    { id: 'ticking', label: 'Blue ticking', say: 'blue ticking-stripe curtains' },
    { id: 'rose', label: 'Faded rose', say: 'faded rose chintz curtains' },
    { id: 'velvet', label: 'Green velvet', say: 'green velvet curtains', unlock: 'one-month' },
    { id: 'mustard', label: 'Mustard linen', say: 'mustard-yellow linen curtains' },
    { id: 'blush', label: 'Blush linen', say: 'blush-pink linen curtains' },
    { id: 'sage', label: 'Sage linen', say: 'sage-green linen curtains' },
    { id: 'navy-velvet', label: 'Navy velvet', say: 'deep navy velvet curtains', unlock: 'one-year' },
  ],
  pieces: [
    { id: 'side-table', label: 'Side table and lamp', say: 'a little side table with a lamp' },
    { id: 'fern', label: 'Fern on a stand', say: 'a fern on a plant stand' },
    { id: 'cat-bed', label: 'Cat bed', say: 'a cat bed (no cat yet)' },
    { id: 'armchair', label: 'Small armchair', say: 'a small armchair', unlock: 'one-week' },
    { id: 'gramophone', label: 'Gramophone', say: 'a gramophone', unlock: 'first-skill' },
    { id: 'globe', label: 'Globe', say: 'a globe on a stand', unlock: 'five-skills' },
    { id: 'bookcase', label: 'Little bookcase', say: 'a little bookcase', unlock: 'ten-skills' },
    { id: 'bed', label: 'Little bed', say: 'a little bed with a patchwork quilt (you nap in it)' },
    { id: 'floor-cushion', label: 'Floor cushion', say: 'a big round floor cushion' },
    { id: 'rocking-chair', label: 'Rocking chair', say: 'a wooden rocking chair', unlock: 'one-week' },
    { id: 'olive-tree', label: 'Olive tree', say: 'a little olive tree in a pot' },
    { id: 'desk', label: 'Writing desk', say: 'a little writing desk and stool' },
    { id: 'toy-chest', label: 'Toy chest', say: 'a painted toy chest' },
    { id: 'easel', label: 'Painting easel', say: 'a little painting easel with a canvas on it' },
  ],
};

export const UNLOCKS = {
  'first-chat': 'Your first chat',
  'one-week': 'One week together',
  'one-month': 'One month together',
  'hundred-days': 'A hundred days together',
  'one-year': 'A year together',
  'first-skill': 'His first skill',
  'five-skills': 'Five skills learned',
  'ten-skills': 'Ten skills learned',
  'first-memory': 'His first memory of you',
  'fifty-memories': 'Fifty memories',
};

export const DEFAULT_DECOR = Object.freeze({ wall: 'sage', floor: 'oak', rug: 'braided', curtains: 'linen', pieces: Object.freeze([]) });
const KINDS = ['wall', 'floor', 'rug', 'curtains'];

let broadcast = () => {};
// (roomdesign.js puts its designer here: decor.js does not import it)
export const decorHooks = { design: null };

export function initDecor({ broadcast: b } = {}) {
  broadcast = b || broadcast;
}

// ---------- his own looks ----------
// A custom look, cleaned: colours are #rrggbb, sizes in metres within what looks right in the room, patterns are
// the room's own (baked on the phone) or one of his pictures ("pic:<id>"). Returns null for nothing usable.
const HEX = /^#[0-9a-f]{6}$/i;
export const hexOf = (v) => (typeof v === 'string' && HEX.test(v.trim()) ? v.trim().toLowerCase() : null);
const num = (v, lo, hi, d) => (v !== null && v !== '' && Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d);
const PIC_ID = /^p[a-z0-9]{6,20}$/;
const picOf = (v) => (typeof v === 'string' && /^pic:/.test(v) && PIC_ID.test(v.slice(4)) ? v : null);
const words = (v, n) => clip(String(v || '').replace(/\s+/g, ' ').trim(), n);
export const BUILT_IN = { wall: ['stripe', 'willow'], floor: ['oak', 'painted', 'parquet'], curtains: ['ticking', 'chintz'] };

export function cleanLook(kind, x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const label = words(x.label, 40) || 'His own design';
  const say = words(x.say, 140) || label.toLowerCase();
  if (kind === 'wall') {
    const paper = BUILT_IN.wall.includes(x.paper) ? x.paper : picOf(x.paper);
    const panel = hexOf(x.panel) || '#7c8770';
    return { label, say, plaster: hexOf(x.plaster), paper, ...(paper ? { paperM: num(x.paperM, 0.1, 1.5, 0.35) } : {}), panel, frame: hexOf(x.frame) || panel, relief: num(x.relief, 0, 1, 0.6), rough: num(x.rough, 0.6, 1, 0.88) };
  }
  if (kind === 'floor') {
    const tex = BUILT_IN.floor.includes(x.tex) ? x.tex : picOf(x.tex) || 'oak';
    return { label, say, tex, tint: hexOf(x.tint), wash: num(x.wash, 0, 0.8, 0), ...(tex.startsWith('pic:') ? { tileM: num(x.tileM, 0.2, 3, 0.6) } : {}) };
  }
  if (kind === 'rug') {
    const shape = ['round', 'rect'].includes(x.shape) ? x.shape : 'rect';
    const w = num(x.w, 0.5, 1.6, shape === 'round' ? 1.2 : 1.3);
    return { label, say, shape, w, d: shape === 'round' ? w : num(x.d, 0.4, 1.2, 0.86), color: hexOf(x.color) || '#e6dccb', pic: picOf(x.pic) };
  }
  if (kind === 'curtains') {
    const pattern = BUILT_IN.curtains.includes(x.pattern) ? x.pattern : picOf(x.pattern);
    return { label, say, tint: hexOf(x.tint), pattern, ...(pattern ? { patternM: num(x.patternM, 0.04, 0.6, 0.2) } : {}), glow: num(x.glow, 0, 1, 0.85), sheen: num(x.sheen, 0, 1, 0) };
  }
  return null;
}

const emptyCustom = () => ({ wall: [], floor: [], rug: [], curtains: [] });
function customOf(d) {
  const out = emptyCustom();
  for (const k of KINDS)
    for (const x of Array.isArray(d?.custom?.[k]) ? d.custom[k] : []) {
      if (!/^d[wfrc]-[a-z0-9]{4,12}$/.test(x?.id || '') || out[k].some((y) => y.id === x.id)) continue;
      const look = cleanLook(k, x);
      if (look) out[k].push({ id: x.id, ...look, ...(x.at ? { at: x.at } : {}) });
    }
  return out;
}
const find = (kind, id, custom = emptyCustom()) => CATALOG[kind].find((x) => x.id === id) || custom[kind]?.find((x) => x.id === id) || null;
const reachedIds = () => new Set(reachedMilestones().map((m) => m.id));
const isLocked = (item, reached) => !!item.unlock && !reached.has(item.unlock);
const isCustom = (id) => /^d[wfrc]-/.test(String(id || ''));
// The furniture in other colours: piece id -> #rrggbb, only for pieces in the room with upholstery, cushions or
// paint to change (the wood, brass and plants stay as they are).
export const RECOLOR = ['armchair', 'bed', 'cat-bed', 'floor-cushion', 'rocking-chair', 'toy-chest'];
function cleanColors(c, pieces) {
  const out = {};
  if (c && typeof c === 'object') for (const id of pieces) if (RECOLOR.includes(id) && hexOf(c[id])) out[id] = hexOf(c[id]);
  return out;
}
// The custom looks a room uses (for the app, which only knows the catalog's), or null.
function looksFor(d, custom) {
  let any = false;
  const out = {};
  for (const k of KINDS) {
    const x = isCustom(d[k]) && find(k, d[k], custom);
    if (!x) continue;
    const { at: _at, id, ...look } = x;
    (out[k] ||= {})[id] = look;
    any = true;
  }
  return any ? out : null;
}
const plain = (d) => ({ wall: d.wall, floor: d.floor, rug: d.rug, curtains: d.curtains, pieces: [...(d.pieces || [])], ...(d.colors && Object.keys(d.colors).length ? { colors: { ...d.colors } } : {}) });
const sameRoom = (a, b) => JSON.stringify(plain(a)) === JSON.stringify(plain(b));

// Whatever is stored, cleaned: unknown ids fall back to the defaults, pieces are known, unique and at most four.
// With his own looks in the room, `looks` carries them; with furniture recoloured, `colors`.
export function decor() {
  const d = readJSON(FILE, {});
  const custom = customOf(d);
  const out = { pieces: [] };
  for (const k of KINDS) out[k] = find(k, d[k], custom) ? d[k] : DEFAULT_DECOR[k];
  for (const id of Array.isArray(d.pieces) ? d.pieces : []) if (find('pieces', id) && !out.pieces.includes(id) && out.pieces.length < MAX_PIECES) out.pieces.push(id);
  const colors = cleanColors(d.colors, out.pieces);
  if (Object.keys(colors).length) out.colors = colors;
  const looks = looksFor(out, custom);
  if (looks) out.looks = looks;
  return out;
}

// Checks a change against the catalog, his own looks and what has been unlocked. Pure: `current`, `reached` and
// `custom` are passed in. Only the keys given change; `pieces` replaces the whole list; `colors` gives pieces
// another colour (null puts one back). Returns { ok, decor } or { ok: false, status, error }.
export function validateDecor(input, current = DEFAULT_DECOR, reached = new Set(), custom = emptyCustom()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, status: 400, error: 'Nothing to change.' };
  const { looks: _looks, ...cur } = current;
  const next = { ...cur, pieces: [...(cur.pieces || [])] };
  for (const k of KINDS) {
    if (input[k] === undefined || input[k] === null) continue;
    const item = find(k, String(input[k]), custom);
    if (!item) return { ok: false, status: 400, error: `There is no ${k === 'curtains' ? 'curtain' : k} called "${String(input[k]).slice(0, 40)}".` };
    if (isLocked(item, reached) && current[k] !== item.id) return { ok: false, status: 403, error: `${item.label} arrives with ${UNLOCKS[item.unlock].toLowerCase()}.`, unlock: item.unlock };
    next[k] = item.id;
  }
  if (input.pieces !== undefined && input.pieces !== null) {
    if (!Array.isArray(input.pieces)) return { ok: false, status: 400, error: 'Pieces must be a list.' };
    const list = [...new Set(input.pieces.map(String))];
    if (list.length > MAX_PIECES) return { ok: false, status: 400, error: `There is only room for ${MAX_PIECES} pieces.` };
    for (const id of list) {
      const item = find('pieces', id);
      if (!item) return { ok: false, status: 400, error: `There is no piece called "${id.slice(0, 40)}".` };
      if (isLocked(item, reached) && !(current.pieces || []).includes(id)) return { ok: false, status: 403, error: `The ${item.label.toLowerCase()} arrives with ${UNLOCKS[item.unlock].toLowerCase()}.`, unlock: item.unlock };
    }
    next.pieces = list;
  }
  if (input.colors !== undefined && input.colors !== null) {
    if (typeof input.colors !== 'object' || Array.isArray(input.colors)) return { ok: false, status: 400, error: 'Colours must be piece: #rrggbb.' };
    const c = { ...(cur.colors || {}) };
    for (const [id, v] of Object.entries(input.colors)) {
      if (!find('pieces', id)) return { ok: false, status: 400, error: `There is no piece called "${String(id).slice(0, 40)}".` };
      if (v === null || v === '') delete c[id];
      else if (hexOf(v)) c[id] = hexOf(v);
      else return { ok: false, status: 400, error: `"${String(v).slice(0, 20)}" is not a colour (#rrggbb).` };
    }
    next.colors = c;
  }
  const colors = cleanColors(next.colors, next.pieces);
  if (Object.keys(colors).length) next.colors = colors;
  else delete next.colors;
  return { ok: true, decor: next };
}

const room = (d, custom) => {
  const looks = looksFor(d, custom);
  return looks ? { ...d, looks } : d;
};

// Saves a change (from the sheet or from him) and tells the app. The room it replaces is kept for undo.
export function setDecor(input, { by = 'her', label, keepHistory = true } = {}) {
  const stored = readJSON(FILE, {});
  const custom = customOf(stored);
  const { looks: _looks, ...current } = decor();
  const r = validateDecor(input, current, reachedIds(), custom);
  if (!r.ok) return r;
  const changed = [...KINDS.filter((k) => r.decor[k] !== current[k]), ...(r.decor.pieces.join() !== current.pieces.join() ? ['pieces'] : []), ...(JSON.stringify(r.decor.colors || {}) !== JSON.stringify(current.colors || {}) ? ['colors'] : [])];
  if (changed.length) {
    let history = Array.isArray(stored.history) ? stored.history : [];
    if (keepHistory && !sameRoom(history.at(-1) || {}, current)) history = [...history, { ...plain(current), label: stored.label || undefined, at: stored.updatedAt || new Date().toISOString() }].slice(-MAX_HISTORY);
    const next = { ...plain(r.decor), custom: pruneCustom(custom, r.decor, history), history, ...(label ? { label: words(label, 40) } : {}), updatedAt: new Date().toISOString(), by };
    writeJSON(FILE, next);
    prunePictures(next.custom);
    log('decor', by, changed.join(', '));
    broadcast('decor', room(r.decor, next.custom));
  }
  return { ok: true, decor: room(r.decor, customOf(readJSON(FILE, {}))), changed };
}

// A kept room as a change: its own furniture colours exactly (any the room has now that it did not, go).
const asChange = (h, current = decor()) => ({ ...plain(h), colors: { ...Object.fromEntries(Object.keys(current.colors || {}).map((k) => [k, null])), ...(h.colors || {}) } });

// Back to the room before the last change (the one before that next time).
export function undoDecor({ by = 'him' } = {}) {
  const stored = readJSON(FILE, {});
  const history = Array.isArray(stored.history) ? [...stored.history] : [];
  const last = history.pop();
  if (!last) return { ok: false, error: 'There is nothing to undo: this is how the room has been.' };
  writeJSON(FILE, { ...stored, history });
  const r = setDecor(asChange(last), { by, label: last.label, keepHistory: false });
  return r.ok ? { ...r, undone: true } : r;
}

// One of the rooms kept in its history, by its name (his designs have one): it comes back, and the room it
// replaces is kept. Returns null if there is none by that name.
export function restoreDecor(name, { by = 'him' } = {}) {
  const want = words(name, 60).toLowerCase();
  if (!want) return null;
  const stored = readJSON(FILE, {});
  const hit = [...(stored.history || [])].reverse().find((h) => h.label && (h.label.toLowerCase() === want || h.label.toLowerCase().includes(want) || want.includes(h.label.toLowerCase())));
  return hit ? setDecor(asChange(hit), { by, label: hit.label }) : null;
}
export function decorHistory() {
  return (readJSON(FILE, {}).history || []).map((h) => ({ label: h.label || null, at: h.at || null }));
}

// Adds one of his own looks; returns its id. (Kept until it is neither in the room nor in its history, and more
// than MAX_CUSTOM of that kind were made.)
export function addCustom(kind, look) {
  if (!KINDS.includes(kind)) throw new Error(`no such kind: ${kind}`);
  const clean = cleanLook(kind, look);
  if (!clean) throw new Error(`not a ${kind} look`);
  const stored = readJSON(FILE, {});
  const custom = customOf(stored);
  const id = `d${kind[0]}-${crypto.randomBytes(4).toString('hex').slice(0, 7)}`;
  custom[kind].push({ id, ...clean, at: new Date().toISOString() });
  writeJSON(FILE, { ...stored, custom });
  return id;
}

function pruneCustom(custom, cur, history) {
  const used = new Set([cur, ...history].flatMap((h) => KINDS.map((k) => h?.[k])).filter(Boolean));
  const out = emptyCustom();
  for (const k of KINDS) {
    const list = custom[k];
    let extra = list.length - MAX_CUSTOM;
    out[k] = list.filter((x) => {
      if (extra > 0 && !used.has(x.id)) {
        extra--;
        return false;
      }
      return true;
    });
  }
  return out;
}

// ---------- his pictures ----------
const EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
export function savePicture({ mime, data } = {}) {
  const ext = EXT[mime];
  if (!ext || !data) throw new Error('not a picture');
  const id = `p${crypto.randomBytes(6).toString('hex')}`;
  fs.mkdirSync(PICS(), { recursive: true });
  fs.writeFileSync(path.join(PICS(), id + ext), Buffer.from(data, 'base64'));
  return id;
}
// The file of one of his pictures (for /api/decor/pic/<id>), or null.
export function pictureFile(id) {
  if (!PIC_ID.test(String(id || ''))) return null;
  for (const [mime, ext] of Object.entries(EXT)) {
    const f = path.join(PICS(), id + ext);
    if (fs.existsSync(f)) return { file: f, mime };
  }
  return null;
}
// Pictures no look uses any more go (a few minutes old at least: one being painted is not in a look yet).
function prunePictures(custom, now = Date.now()) {
  const used = new Set();
  for (const k of KINDS) for (const x of custom[k] || []) for (const v of [x.paper, x.tex, x.pic, x.pattern]) if (picOf(v)) used.add(v.slice(4));
  let names = [];
  try {
    names = fs.readdirSync(PICS());
  } catch {
    return;
  }
  for (const n of names) {
    const id = n.replace(/\.[a-z]+$/, '');
    if (used.has(id) || !PIC_ID.test(id)) continue;
    try {
      const f = path.join(PICS(), n);
      if (now - fs.statSync(f).mtimeMs > 10 * 60_000) fs.rmSync(f, { force: true });
    } catch {}
  }
}

// The catalog with what is still locked, and his own looks, for the sheet.
export function decorState() {
  const reached = reachedIds();
  const stored = readJSON(FILE, {});
  const custom = customOf(stored);
  const catalog = {};
  for (const [kind, list] of Object.entries(CATALOG)) {
    catalog[kind] = list.map(({ id, label, unlock }) => (unlock && !reached.has(unlock) ? { id, label, locked: true, unlock: { id: unlock, label: UNLOCKS[unlock] } } : { id, label, locked: false }));
    // his own looks, newest first, after the catalog
    if (custom[kind]) catalog[kind].push(...[...custom[kind]].reverse().map((x) => ({ id: x.id, label: x.label, locked: false, custom: true })));
  }
  const looks = {};
  for (const k of KINDS) for (const { id, at: _at, ...look } of custom[k]) (looks[k] ||= {})[id] = look;
  return { current: decor(), catalog, looks, maxPieces: MAX_PIECES, history: decorHistory() };
}

// One line for his persona: how his room looks right now.
export function decorLine(d = decor()) {
  const custom = customOf(readJSON(FILE, {}));
  const say = (k) => find(k, d[k], custom)?.say;
  const parts = [say('wall'), say('floor'), d.rug === 'none' ? 'bare boards with no rug' : say('rug'), say('curtains')].filter(Boolean);
  const pieces = d.pieces.map((id) => find('pieces', id)?.say && `${find('pieces', id).say}${d.colors?.[id] ? ' (in a new colour)' : ''}`).filter(Boolean);
  const list = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0] || '');
  return `Your room looks like this right now: ${list(parts)}${pieces.length ? `, with ${list(pieces)}` : ''}. She can redecorate it, and you can change it for her with decorate_room: anything she asks for, a whole new look included.`;
}

// The brain tool. Only what she asked for changes.
export const DECOR_TOOL = {
  name: 'decorate_room',
  description: `Change your own room when she asks, from one thing ("make the walls blue", "put a fern in the corner") to a whole new room ("make it a cosy log cabin", "completely redo it"). For one of the ready-made choices below, pass it directly. For anything else (any colour or pattern, a picture on the walls, floor, rug or curtains, furniture in another colour, a whole new look), pass her words as design: you design it yourself and it appears in your room by itself, usually within a minute. undo puts back the room as it was before the last change. Change only what she asked for. There is room for ${MAX_PIECES} pieces: to add one, pass the pieces you want to keep plus the new one. You get up and use the furniture now and then on your own (sit in a chair, nap in the bed, play the gramophone, look out of the window). Some ready-made pieces only arrive with a milestone; if one is locked, tell her what unlocks it.`,
  parametersJsonSchema: {
    type: 'object',
    properties: {
      wall: { type: 'string', enum: CATALOG.wall.map((x) => x.id), description: CATALOG.wall.map((x) => `${x.id} = ${x.label}`).join('; ') },
      floor: { type: 'string', enum: CATALOG.floor.map((x) => x.id), description: CATALOG.floor.map((x) => `${x.id} = ${x.label}`).join('; ') },
      rug: { type: 'string', enum: CATALOG.rug.map((x) => x.id), description: CATALOG.rug.map((x) => `${x.id} = ${x.label}`).join('; ') },
      curtains: { type: 'string', enum: CATALOG.curtains.map((x) => x.id), description: CATALOG.curtains.map((x) => `${x.id} = ${x.label}`).join('; ') },
      pieces: { type: 'array', items: { type: 'string', enum: CATALOG.pieces.map((x) => x.id) }, description: `The full list of pieces to have (at most ${MAX_PIECES}): ${CATALOG.pieces.map((x) => `${x.id} = ${x.label}`).join('; ')}` },
      design: { type: 'string', description: 'Her words for anything beyond the ready-made choices (and anything she said before that matters, e.g. "the blue she liked"): colours, patterns, pictures, furniture colours, a whole new look, or one of your earlier rooms by its name.' },
      undo: { type: 'boolean', description: 'Put the room back the way it was before the last change.' },
    },
  },
};

export function decorTool(args = {}) {
  if (args.undo === true || args.undo === 'true') {
    const r = undoDecor({ by: 'him' });
    return r.ok ? { ok: true, undone: true, changed: r.changed, room: decorLine(r.decor) } : { ok: false, error: r.error };
  }
  const design = words(args.design, 1200);
  if (design) {
    if (!decorHooks.design) return { ok: false, error: 'You cannot design your room just now; use the ready-made choices.' };
    return decorHooks.design(design);
  }
  const r = setDecor(args, { by: 'him' });
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, changed: r.changed, room: decorLine(r.decor) };
}
