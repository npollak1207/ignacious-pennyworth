// How his room is decorated: the walls, the floor, the rug, the curtains and up to four pieces of furniture or
// plants (he gets up and uses them now and then: sits in the chair, naps in the bed, plays the gramophone). She chooses in the "Decorate his room" sheet, or asks him and he does it with the decorate_room tool.
// Some things only arrive with a milestone (server/milestones.js), so the room slowly becomes theirs.
// Kept in data/decor.json; every change is broadcast to the app as a `decor` event.
import { dataPath, readJSON, writeJSON, log } from './util.js';
import { reachedMilestones } from './milestones.js';

const FILE = dataPath('decor.json');
export const MAX_PIECES = 4;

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

export function initDecor({ broadcast: b } = {}) {
  broadcast = b || broadcast;
}

const find = (kind, id) => CATALOG[kind].find((x) => x.id === id) || null;
const reachedIds = () => new Set(reachedMilestones().map((m) => m.id));
const isLocked = (item, reached) => !!item.unlock && !reached.has(item.unlock);

// Whatever is stored, cleaned: unknown ids fall back to the defaults, pieces are known, unique and at most two.
export function decor() {
  const d = readJSON(FILE, {});
  const out = { pieces: [] };
  for (const k of KINDS) out[k] = find(k, d[k]) ? d[k] : DEFAULT_DECOR[k];
  for (const id of Array.isArray(d.pieces) ? d.pieces : []) if (find('pieces', id) && !out.pieces.includes(id) && out.pieces.length < MAX_PIECES) out.pieces.push(id);
  return out;
}

// Checks a change against the catalog and what has been unlocked. Pure: `current` and `reached` are passed in.
// Only the keys given change; `pieces` replaces the whole list. Returns { ok, decor } or { ok: false, status, error }.
export function validateDecor(input, current = DEFAULT_DECOR, reached = new Set()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, status: 400, error: 'Nothing to change.' };
  const next = { ...current, pieces: [...(current.pieces || [])] };
  for (const k of KINDS) {
    if (input[k] === undefined || input[k] === null) continue;
    const item = find(k, String(input[k]));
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
  return { ok: true, decor: next };
}

// Saves a change (from the sheet or from him) and tells the app.
export function setDecor(input, { by = 'her' } = {}) {
  const current = decor();
  const r = validateDecor(input, current, reachedIds());
  if (!r.ok) return r;
  const changed = [...KINDS.filter((k) => r.decor[k] !== current[k]), ...(r.decor.pieces.join() !== current.pieces.join() ? ['pieces'] : [])];
  if (changed.length) {
    writeJSON(FILE, { ...r.decor, updatedAt: new Date().toISOString(), by });
    log('decor', by, changed.join(', '));
    broadcast('decor', r.decor);
  }
  return { ok: true, decor: r.decor, changed };
}

// The catalog with what is still locked, for the sheet.
export function decorState() {
  const reached = reachedIds();
  const catalog = {};
  for (const [kind, list] of Object.entries(CATALOG)) {
    catalog[kind] = list.map(({ id, label, unlock }) => (unlock && !reached.has(unlock) ? { id, label, locked: true, unlock: { id: unlock, label: UNLOCKS[unlock] } } : { id, label, locked: false }));
  }
  return { current: decor(), catalog, maxPieces: MAX_PIECES };
}

// One line for his persona: how his room looks right now.
export function decorLine(d = decor()) {
  const say = (k) => find(k, d[k])?.say;
  const parts = [say('wall'), say('floor'), d.rug === 'none' ? 'bare boards with no rug' : say('rug'), say('curtains')].filter(Boolean);
  const pieces = d.pieces.map((id) => find('pieces', id)?.say).filter(Boolean);
  const list = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0] || '');
  return `Your room looks like this right now: ${list(parts)}${pieces.length ? `, with ${list(pieces)}` : ''}. She can redecorate it, and you can change it for her with decorate_room.`;
}

// The brain tool. Only what she asked for changes.
export const DECOR_TOOL = {
  name: 'decorate_room',
  description: `Change something in your own room when she asks (e.g. "make the walls blue", "put a fern in the corner"). Change only what she asked for. There is room for ${MAX_PIECES} pieces: to add one, pass the pieces you want to keep plus the new one. You get up and use the furniture now and then on your own (sit in a chair, nap in the bed, play the gramophone, look out of the window). Some options only arrive with a milestone; if one is locked, tell her what unlocks it.`,
  parametersJsonSchema: {
    type: 'object',
    properties: {
      wall: { type: 'string', enum: CATALOG.wall.map((x) => x.id), description: CATALOG.wall.map((x) => `${x.id} = ${x.label}`).join('; ') },
      floor: { type: 'string', enum: CATALOG.floor.map((x) => x.id), description: CATALOG.floor.map((x) => `${x.id} = ${x.label}`).join('; ') },
      rug: { type: 'string', enum: CATALOG.rug.map((x) => x.id), description: CATALOG.rug.map((x) => `${x.id} = ${x.label}`).join('; ') },
      curtains: { type: 'string', enum: CATALOG.curtains.map((x) => x.id), description: CATALOG.curtains.map((x) => `${x.id} = ${x.label}`).join('; ') },
      pieces: { type: 'array', items: { type: 'string', enum: CATALOG.pieces.map((x) => x.id) }, description: `The full list of pieces to have (at most ${MAX_PIECES}): ${CATALOG.pieces.map((x) => `${x.id} = ${x.label}`).join('; ')}` },
    },
  },
};

export function decorTool(args = {}) {
  const r = setDecor(args, { by: 'him' });
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, changed: r.changed, room: decorLine(r.decor) };
}
