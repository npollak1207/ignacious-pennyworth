// He designs his own room: anything she asks for, from "make the curtains yellow with tiny bees" to "completely
// redo it as a log cabin". One request to the chat model plans the room (what changes, in which colours, with
// which of the room's own patterns or a picture painted for it, which furniture in which colours, what he tells
// her); the pictures are painted by the image model, all at once; then the room changes on her screen and he
// tells her (out loud on a call, as a note otherwise). Runs in the background: the tool answers at once.
//
// What he can make is what the room can show (server/decor.js cleans every look): walls (paint, panelling,
// window frame, a wallpaper of the room's own or a painted one), the floor (oak, painted or parquet boards in any
// tint, or a painted floor), the rug (round or oblong, any size that fits, plain wool in any colour or a painted
// design), the curtains (any colour, ticking, chintz or a painted print, sheer to velvet) and up to four pieces
// of furniture, any of them in another colour.
import { config } from './config.js';
import { generate, parseJSONLoose } from './workshop-ai.js';
import { makeImage, assertBudget } from './gemini.js';
import { deliver } from './moments.js';
import { tasteBrief } from './taste.js';
import { dataPath, readJSON, writeJSON, clip, log } from './util.js';
import { reachedMilestones } from './milestones.js';
import * as D from './decor.js';

export const designHooks = {
  generate,
  makeImage,
  deliver: (x) => deliver(x),
  done: null, // (tests: called with the result)
};
const COUNT = () => dataPath('decor-design.json');
const PICTURES_PER_DAY = () => +config().budget?.roomPicturesPerDay || 12;
const isDemo = () => process.env.BEAR_DEMO === '1';
let running = null;

// The day's painted pictures so far (her timezone's date).
function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: config().timezone || undefined }).format(new Date());
}
function picturesLeft() {
  if (isDemo()) return 0;
  const c = readJSON(COUNT(), {});
  return Math.max(0, PICTURES_PER_DAY() - (c.day === today() ? c.n || 0 : 0));
}
function countPictures(n) {
  const c = readJSON(COUNT(), {});
  const day = today();
  writeJSON(COUNT(), { day, n: (c.day === day ? c.n || 0 : 0) + n });
}

// ---------- the plan ----------
const catalogList = (kind, reached) =>
  D.CATALOG[kind].map((x) => `${x.id} (${x.label}${x.unlock && !reached.has(x.unlock) ? `, LOCKED until ${D.UNLOCKS[x.unlock].toLowerCase()}` : ''})`).join(', ');

function planPrompt(request, { reached, current, pictures }) {
  const c = config();
  const history = D.decorHistory()
    .filter((h) => h.label)
    .map((h) => `- "${h.label}"`)
    .join('\n');
  let taste = '';
  try {
    taste = tasteBrief() || '';
  } catch {}
  return `You are ${c.bearName || 'a teddy bear'}, a warm caramel mohair teddy bear (fur #a8743f, oat #e9dcc6) who lives in a little room on ${c.herName || 'her'}'s phone: the corner of a well-made old room seen from a toy's eye, with a tall sash window (the real sky and weather in it), a floating oak shelf, a coat hook, the walls, the floor, a rug, curtains and up to ${D.MAX_PIECES} pieces of furniture. She asked you to change it. Design it.

What she asked: «${request}»

${D.decorLine(current)}
${history ? `Your earlier rooms (she can ask for one back by its name):\n${history}\n` : ''}${taste ? `${taste}\n` : ''}
WHAT YOU CAN CHANGE (leave out, or null, anything that stays as it is)
- wall: a ready-made one (${catalogList('wall', reached)}), or your own:
  { "plaster": "#rrggbb" or null (null = bare limewash), "panel": "#rrggbb" (the dado panelling and skirting), "frame": "#rrggbb" (the window joinery),
    "paper": null | "stripe" (fine cream stripe) | "willow" (leafy Arts and Crafts paper) | "picture", "picture": "what a painted wallpaper shows (when paper is picture)",
    "paperM": size of one repeat in metres (0.1-1.5; the wall is about 3 m high), "relief": 0-1 (how much trowelled plaster shows), "label": "a short name", "say": "how you would describe the walls" }
- floor: a ready-made one (${catalogList('floor', reached)}), or your own:
  { "tex": "oak" | "painted" | "parquet" | "picture", "tint": "#rrggbb" or null (multiplies the wood), "wash": 0-0.8 (limed toward pale cream),
    "picture": "what a painted floor shows: tiles, stone, carpet, grass…", "tileM": size of one repeat in metres (0.2-3), "label", "say" }
- rug: a ready-made one (${catalogList('rug', reached)}; none = no rug), or your own:
  { "shape": "round" | "rect", "w": width in metres (0.5-1.6), "d": depth in metres (0.4-1.2; round rugs ignore it), "color": "#rrggbb" (plain wool), "picture": null or "the design woven into the rug, seen from above", "label", "say" }
- curtains: ready-made (${catalogList('curtains', reached)}), or your own:
  { "tint": "#rrggbb" or null (natural linen; with a picture, null keeps the print's own colours and a tint dyes it), "pattern": null | "ticking" | "chintz" | "picture", "picture": "what a painted fabric print shows",
    "patternM": size of one repeat in metres (0.04-0.6), "glow": 0-1 (how much daylight shines through: 1 sheer linen, 0.1 heavy), "sheen": 0-1 (velvet pile), "label", "say" }
- pieces: the full list of furniture (at most ${D.MAX_PIECES}; LOCKED ones cannot be used yet): ${catalogList('pieces', reached)}
- colors: { "<piece id>": "#rrggbb" } to cover a piece's upholstery, cushions or paint in another colour ({ "<piece id>": null } puts its own colour back). Only these can change colour: ${D.RECOLOR.join(', ')}
- restore: the name of one of your earlier rooms, if she asked for one back (then nothing else is needed)

HOW
- Change only what she asked for. If she asks for a whole new look, a theme or to completely redo it, change everything (walls, floor, rug, curtains, furniture and its colours) so it all belongs together.
- Use a ready-made choice or the room's own patterns when they fit; plain colours look best for most things. Paint a picture only for what colours and the room's patterns cannot do (a motif, a theme, a material like marble or grass), at most ${pictures} picture${pictures === 1 ? '' : 's'}${pictures ? '' : ' (none today: use colours and the room\'s own patterns)'}.
- Pictures: describe only the pattern or material itself (motif, colours, style), never a room or a scene in perspective. Wallpaper, floors and curtain prints repeat, so a small even motif is best.
- Colours that go together, with enough contrast that a caramel bear stands out against the wall behind him. Real-looking materials, never garish unless she asks for that.
- "say": one or two warm sentences, in your own voice, telling her what you did (spoken aloud: no lists, no emoji, no colour codes). "label": a short name for this room (2-4 words), e.g. "The log cabin".

Answer with JSON only:
{ "say": "...", "label": "...", "restore": null, "wall": null, "floor": null, "rug": null, "curtains": null, "pieces": null, "colors": null }`;
}

export async function planDesign(request, { reached = new Set(), current = D.decor(), pictures = picturesLeft() } = {}) {
  const r = await designHooks.generate({
    model: config().models.chat,
    prompt: planPrompt(request, { reached, current, pictures }),
    json: true,
    thinking: 'LOW',
    maxOutputTokens: 6000,
    kind: 'room-design',
  });
  const plan = parseJSONLoose(r.text);
  if (!plan || typeof plan !== 'object') throw new Error('the design came back unreadable');
  return plan;
}

// ---------- the pictures ----------
const PICTURE = {
  wall: (p) => `A seamless, tileable wallpaper pattern: ${p}. Shown flat and straight-on like a scanned wallpaper sample, the pattern running off every edge so the tile repeats without a visible seam. Even, soft lighting, no shadows, no perspective, no room, no frame or border, no text, letters or people.`,
  floor: (p) => `A seamless, tileable floor surface seen from directly above: ${p}. Flat and evenly lit, the pattern running off every edge so the tile repeats without a visible seam. No perspective, no furniture, no shadows, no frame or border, no text.`,
  curtains: (p) => `A seamless, tileable fabric print: ${p}. A flat textile swatch seen straight-on, the print running off every edge so it repeats without a visible seam. Even lighting, no folds, no shadows, no frame or border, no text.`,
  rug: (p, look) =>
    look?.shape === 'round'
      ? `A round (circular) rug seen from directly above: ${p}. The circle exactly fills the square picture, touching all four edges, with any border following the circle; the four corners outside the circle are plain ${look.color || 'cream'}. Flat and evenly lit, woven texture, no fringe, no floor, no perspective, no shadows, no text.`
      : `An oblong rug seen from directly above, the whole rug filling the picture right to its edges: ${p}. Flat and evenly lit, woven texture, no fringe, no floor or background around it, no perspective, no shadows, no text.`,
};
// the picture's shape: square tiles; a rug in its own proportions
const RATIOS = [['1:1', 1], ['5:4', 1.25], ['4:3', 4 / 3], ['3:2', 1.5], ['16:9', 16 / 9]];
function aspectFor(kind, look) {
  if (kind !== 'rug' || look?.shape === 'round') return '1:1';
  const r = (+look?.w || 1.3) / (+look?.d || 0.86);
  return RATIOS.reduce((a, b) => (Math.abs(b[1] - r) < Math.abs(a[1] - r) ? b : a))[0];
}

async function paint(kind, what, look) {
  const img = await designHooks.makeImage(PICTURE[kind](clip(String(what), 400), look), { aspect: aspectFor(kind, look) });
  return D.savePicture(img);
}

// The plan, made into the room: his own looks added (with their pictures), then one change. Returns what to
// tell her.
export async function runDesign(request) {
  const plan = await planDesign(request, { reached: new Set(reachedMilestones().map((m) => m.id)) });
  if (plan.restore) {
    const r = D.restoreDecor(plan.restore);
    if (r?.ok) return { ok: true, say: clip(String(plan.say || `I've put back ${plan.restore}.`), 400), restored: true, decor: r.decor };
  }
  // which surfaces want a picture, within today's pictures
  let left = picturesLeft();
  const wants = [];
  const pic = (kind, look, field) => {
    if (!look || typeof look !== 'object') return;
    const asks = look[field] === 'picture' || (field === 'pic' && look.picture);
    if (!asks) return;
    if (left > 0 && String(look.picture || '').trim()) {
      left--;
      wants.push({ kind, look, field });
    } else look[field] = null; // (no picture today: the plain colour stays)
  };
  pic('wall', plan.wall, 'paper');
  pic('floor', plan.floor, 'tex');
  pic('rug', plan.rug, 'pic');
  pic('curtains', plan.curtains, 'pattern');
  let failed = 0;
  await Promise.all(
    wants.map(async (w) => {
      try {
        w.look[w.field] = `pic:${await paint(w.kind, w.look.picture, w.look)}`;
      } catch (e) {
        failed++;
        log('room picture failed', w.kind, clip(e.message, 160));
        w.look[w.field] = w.kind === 'floor' ? 'oak' : null;
      }
    }),
  );
  if (wants.length) countPictures(wants.length - failed);
  // his own looks become choices, then the room changes in one go
  const change = {};
  const label = clip(String(plan.label || '').trim(), 40);
  const state = D.decorState();
  const now = D.decor();
  // a ready-made one that does not exist or has not arrived yet is left out (the rest still changes)
  const ready = (kind, id) => now[kind] === id || state.catalog[kind].some((x) => x.id === id && !x.locked && !x.custom);
  for (const kind of ['wall', 'floor', 'rug', 'curtains']) {
    const x = plan[kind];
    if (x === null || x === undefined) continue;
    if (typeof x === 'string') {
      if (ready(kind, x)) change[kind] = x;
      else log('room design: no ready-made', kind, clip(x, 40));
    }
    else if (typeof x === 'object') {
      if (kind === 'rug' && x.shape === 'none') change.rug = 'none';
      else change[kind] = D.addCustom(kind, { label: x.label || label, ...x });
    }
  }
  // furniture that has not arrived yet (or does not exist) stays out; the rest goes in
  if (Array.isArray(plan.pieces)) {
    const open = new Set(state.catalog.pieces.filter((x) => !x.locked).map((x) => x.id));
    change.pieces = [...new Set(plan.pieces.map(String))].filter((id) => open.has(id) || now.pieces.includes(id)).slice(0, D.MAX_PIECES);
  }
  if (plan.colors && typeof plan.colors === 'object') change.colors = plan.colors;
  let r = D.setDecor(change, { by: 'him', label });
  // a locked or unknown piece, or a stray colour: the rest still goes in
  if (!r.ok && (change.pieces || change.colors)) {
    const { pieces: _p, colors: _c, ...rest } = change;
    r = D.setDecor(rest, { by: 'him', label });
  }
  if (!r.ok) throw new Error(r.error || 'the design did not fit the room');
  const say = clip(String(plan.say || '').trim(), 400) || "I've redone my room.";
  return { ok: true, say, changed: r.changed, painted: wants.length - failed, failed, decor: r.decor };
}

// The tool's way in: starts it and answers at once.
export function startDesign(request) {
  request = clip(String(request || '').trim(), 1200);
  if (!request) return { ok: false, error: 'What should the room be like? Ask her.' };
  if (running) return { ok: false, error: 'You are already redoing your room; it will be ready in a moment.' };
  try {
    assertBudget(0.15);
  } catch {
    return { ok: false, error: 'There is not enough of the day left for redecorating; the ready-made choices still work.' };
  }
  const t0 = Date.now();
  let result = null;
  let error = null;
  running = runDesign(request)
    .then((r) => {
      result = r;
      log('room designed', `${Math.round((Date.now() - t0) / 1000)} s`, r.restored ? 'restored' : `${(r.changed || []).join(', ') || 'nothing changed'}${r.painted ? `, ${r.painted} picture(s)` : ''}${r.failed ? `, ${r.failed} picture(s) failed` : ''}`);
      return designHooks.deliver({
        kind: 'note',
        text: r.say,
        voiceNote: `Your room has just changed on her screen. ${r.failed ? 'One of the pictures you painted did not come out, so that part is a plain colour for now. ' : ''}Tell her what you did in a sentence or two, and ask if she likes it.`,
      });
    })
    .catch((e) => {
      error = e;
      log('room design failed', clip(e.message, 200));
      return designHooks.deliver({ kind: 'note', text: "I tried to redo my room the way you asked, but it didn't come together just now. Shall I try again in a bit?" });
    })
    .catch((e) => log('room design: telling her failed', clip(e.message, 200)))
    .finally(() => {
      running = null;
      designHooks.done?.(result, error);
    });
  return {
    ok: true,
    started: true,
    note: 'Started. Tell her in a few words that you are redecorating now; it changes on her screen by itself in about ten seconds, or up to a minute if you are painting new patterns. Do not describe the result yet: you will be told when it is done.',
  };
}
export const designing = () => !!running;

D.decorHooks.design = startDesign;
