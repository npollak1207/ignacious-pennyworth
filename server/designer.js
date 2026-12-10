// The bear designs things for himself: outfits he wears (seasonal, or when she asks) and a little object
// for each skill that then sits on the shelf in his room. Every drawing is plain SVG from the allowlist
// in public/js/svgsafe.js. He renders it in headless Chrome, looks at the picture, and fixes it once
// before anyone sees it.
import fs from 'node:fs';
import path from 'node:path';
import { ai, record, assertBudget, textOf, spendToday } from './gemini.js';
import { config } from './config.js';
import { renderPage, chromePath } from './harness.js';
import { sanitizeSvg } from '../public/js/svgsafe.js';
import { dataPath, readJSON, writeJSON, id as newId, clip, log } from './util.js';
import { parts } from './clock.js';
import * as skills from './skills.js';
import { onBuildEvent } from './builder.js';
import { deliver, routine } from './moments.js';
import { tasteBrief } from './taste.js';

const WARDROBE = dataPath('wardrobe.json');
const ROOM = dataPath('room.json');
const THUMBS = dataPath('wardrobe');
let base = 'http://127.0.0.1:8787';
let broadcast = () => {};

export function initDesigner({ baseUrl, broadcast: b }) {
  base = baseUrl || base;
  broadcast = b || broadcast;
  fs.mkdirSync(THUMBS, { recursive: true });
  // Draw room objects for any skill that doesn't have one yet (e.g. made before the room existed),
  // and the wardrobe's picture of him in just his scarf.
  setTimeout(() => fillRoom().catch((e) => log('room fill failed', e.message)), 30_000);
  setTimeout(() => redrawThumbs().catch((e) => log('wardrobe pictures failed', e.message)), 8_000);
  onBuildEvent((ev) => {
    if (ev.type === 'done' && ev.ok && !ev.revision) setTimeout(() => designObject(ev.skill).catch((e) => log('room object failed', e.message)), 2000);
  });
}

// ---------- shared drawing brief ----------
const STYLE = `Style: a refined, grown-up illustration in flat vector shapes, like the artwork of a well-made heirloom toy or an elegant picture book for adults, never cartoonish or cute-for-kids. Natural proportions, simple confident silhouettes, a calm muted palette (oat, linen, walnut, sage, slate blue, deep plum, terracotta, brass #b08d57, ink #2b2420) with at most five colours; subtle shading with two-stop gradients and a slightly darker tone of each colour for edges and seams (no black outlines). Textile pieces should look like real tailoring: wool, tweed, velvet, knit, felt, with neat seams and small stitched details. Restrained and balanced, never busy, no faces on objects, no glitter. Colours must sit well beside a warm caramel mohair bear (#a8743f) and oat (#e9dcc6).
Allowed elements ONLY: g, path, circle, ellipse, rect, line, polyline, polygon, defs, linearGradient, radialGradient, stop. Allowed attributes: geometry, fill, stroke, stroke-width, stroke-linecap, stroke-linejoin, stroke-dasharray, opacity, fill-opacity, stroke-opacity, fill-rule, transform, id, offset, stop-color, stop-opacity, gradientUnits, gradientTransform. Colours as hex or url(#id) for your own gradients. No text, images, filters, masks, clip paths, styles, classes, scripts or links. Use fewer than 120 shapes.`;

const BEAR_MAP = `The bear's SVG coordinates (viewBox -210 -262 420 510; x grows right, y grows down):
- He is a classic jointed mohair teddy: caramel fur, cream muzzle, small black glass-bead eyes, a stitched nose and mouth, felt paw pads.
- Head: a rounded shape from y=-190 (top) to y=20 (chin), widest at y=-82 where x runs -122..122. Ears: circles r=38 centered (-84,-158) and (84,-158). Eyes are small beads (r≈12) at (-44,-92) and (44,-92) (keep y -112..-72 clear). Muzzle: a cream oval from y=-80 to y=3, about 108 wide; the nose sits at (0,-62). On screen the head is drawn a little smaller (scaled 0.91 toward the chin at (0,18)); draw head pieces in these coordinates and they scale with it.
- Neck: his usual knitted scarf is a curved band from x=-92..92: top edge "M-92 2 C-62 30 62 30 92 2", bottom edge "C60 62 -60 62 -90 30"; a tail hangs from (44,58) down to y≈150.
- Body: y=20 (shoulders) to y=240 (seat), widest x=-128..128 around y=140. No belly patch: plain fur with a stitched seam running down the middle (x=0, y 44..236). Arms hang from (-94,66) and (94,66) down to y≈176, about 46 wide. Feet: ellipses at (-74,204) and (74,204).`;

const SLOTS = `Slots (each optional; give an empty string for slots you don't use):
- head: worn on the head and moves with it (hats, bows, flower crowns, earmuffs, headbands, antlers). It must sit ON the head: a hat brim around y=-150 resting between or in front of the ears, a bow near an ear. Never cover the eyes or face.
- neck: replaces his usual scarf (a different scarf, bow tie, collar, bandana, necklace). Wrap it around the neck band area (y about -5..70); a tail may hang lower.
- body: drawn over his chest and tummy (a waistcoat, a cardigan edge, buttons, a pocket square, a sweater pattern). Shapes should follow his body outline and stay inside x -120..120.
- back: drawn behind his whole body (a cape, wings, a backpack, a scarf trailing behind).`;

function parseJSON(text) {
  const t = String(text || '').replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
  try {
    return JSON.parse(t);
  } catch {
    const m = t.match(/\{[\s\S]*\}/);
    return m ? JSON.parse(m[0]) : null;
  }
}

async function ask({ parts: p, kind, thinking = 'MEDIUM', maxOutputTokens = 16000 }) {
  assertBudget(0.25);
  const model = config().models.builder;
  const resp = await ai.models.generateContent({
    model,
    contents: [{ role: 'user', parts: p }],
    config: { responseMimeType: 'application/json', maxOutputTokens, thinkingConfig: { thinkingLevel: thinking } },
  });
  record(kind, model, resp.usageMetadata);
  return parseJSON(textOf(resp));
}

const png = (buf) => ({ inlineData: { mimeType: 'image/png', data: Buffer.from(buf).toString('base64') } });

// ---------- outfits ----------
function cleanOutfit(o) {
  const out = {};
  let shapes = 0;
  for (const slot of ['head', 'neck', 'body', 'back']) {
    const { svg, count } = sanitizeSvg(o?.[slot] || '', { prefix: '' });
    if (svg && count) out[slot] = svg;
    shapes += count;
  }
  return shapes ? out : null;
}

async function renderOutfit(outfit) {
  return renderPage({
    url: `${base}/preview.html`,
    viewport: { width: 420, height: 510, deviceScaleFactor: 1 },
    setup: async (page) => {
      await page.waitForFunction('window.__ready === true', { timeout: 8000 });
      await page.evaluate((o) => window.__dress(o), outfit);
    },
    waitMs: 500,
  });
}

export function wardrobe() {
  return readJSON(WARDROBE, { current: null, items: [], manual: null });
}

export function currentOutfit() {
  const w = wardrobe();
  const it = w.items.find((x) => x.id === w.current);
  return it ? { id: it.id, name: it.name, occasion: it.occasion, slots: it.slots } : null;
}

export function publicWardrobe() {
  const w = wardrobe();
  return { current: w.current, items: w.items.map((x) => ({ id: x.id, name: x.name, occasion: x.occasion, createdAt: x.createdAt, thumb: `/api/wardrobe/${x.id}.png` })) };
}

export function wear(outfitId, { manual = true } = {}) {
  const w = wardrobe();
  if (outfitId && outfitId !== 'none' && !w.items.some((x) => x.id === outfitId)) return { ok: false, error: 'No outfit with that id' };
  w.current = outfitId && outfitId !== 'none' ? outfitId : null;
  // If she changes it by hand, the season doesn't overrule her until the next occasion.
  if (manual) w.manual = occasionFor(new Date()).key;
  writeJSON(WARDROBE, w);
  broadcast('outfit', currentOutfit());
  return { ok: true, wearing: currentOutfit()?.name || 'just my scarf' };
}

// The wardrobe's pictures are redrawn when the bear himself is redrawn (bump BEAR_LOOK in that case).
const BEAR_LOOK = 'jointed-mohair-1';
async function redrawThumbs() {
  if (!chromePath()) return;
  const stamp = path.join(THUMBS, '.look');
  const fresh = fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8').trim() === BEAR_LOOK;
  const todo = [{ id: 'none', slots: null }, ...wardrobe().items];
  for (const it of todo) {
    const f = path.join(THUMBS, `${it.id}.png`);
    if (fresh && fs.existsSync(f) && fs.statSync(f).size > 0) continue;
    try {
      fs.writeFileSync(f, await renderOutfit(it.slots));
    } catch (e) {
      log('wardrobe picture failed', it.id, e.message);
    }
  }
  if (!fresh) {
    fs.writeFileSync(stamp, BEAR_LOOK);
    log('wardrobe pictures redrawn', todo.length);
  }
}

export function thumbPath(outfitId) {
  return /^(w[a-z0-9]+|none)$/.test(outfitId) ? path.join(THUMBS, `${outfitId}.png`) : null;
}

let designing = false;
export async function designOutfit({ idea, occasion, by = 'her' } = {}) {
  if (!chromePath()) throw new Error('Chrome is needed to try outfits on');
  if (designing) throw new Error('Already designing something');
  designing = true;
  const c = config();
  try {
    const brief = idea ? `${c.herName} asked: "${clip(idea, 500)}"` : `It's ${occasion.label}. Design a seasonal outfit for it.`;
    const first = await ask({
      kind: 'design',
      parts: [
        {
          text: `You are ${c.bearName}, a teddy bear, designing an outfit for yourself to wear on screen. ${brief}
${BEAR_MAP}
${SLOTS}
${STYLE}
${tasteBrief()}
Keep it tasteful and refined, like real tailoring; one to three pieces is plenty.
Answer with JSON only: {"name": "short outfit name", "say": "one short spoken sentence you'd say showing it off", "head": "<g>...</g>", "neck": "", "body": "", "back": ""}`,
        },
      ],
    });
    let outfit = cleanOutfit(first);
    if (!outfit) throw new Error('The drawing came out empty');
    // Look in the mirror and fix it once.
    const shot = await renderOutfit(outfit);
    const second = await ask({
      kind: 'design',
      thinking: 'LOW',
      parts: [
        png(shot),
        {
          text: `This is a render of you wearing your new outfit "${clip(first.name, 60)}". Look carefully: does each piece sit where it should (a hat resting on the head, not floating or sunk into it; nothing covering the eyes; a neck piece wrapping the neck)? Are the shapes clean and the colours harmonious? Fix anything off and return the full outfit as JSON in the same format (keep "name" and "say"). If it already looks great, return it unchanged.
${BEAR_MAP}
${SLOTS}
${STYLE}
Current outfit JSON: ${JSON.stringify({ name: first.name, say: first.say, ...outfit })}`,
        },
      ],
    });
    outfit = cleanOutfit(second) || outfit;
    const item = {
      id: newId('w'),
      name: clip(second?.name || first.name || 'New outfit', 40),
      say: clip(second?.say || first.say || '', 200),
      occasion: occasion?.key || 'custom',
      idea: idea ? clip(idea, 300) : null,
      by,
      slots: outfit,
      createdAt: new Date().toISOString(),
    };
    try {
      fs.writeFileSync(path.join(THUMBS, `${item.id}.png`), await renderOutfit(outfit));
    } catch (e) {
      log('outfit thumbnail failed', e.message);
    }
    const w = wardrobe();
    w.items.push(item);
    w.items = w.items.slice(-40);
    w.current = item.id;
    if (by === 'her') w.manual = occasionFor(new Date()).key;
    writeJSON(WARDROBE, w);
    broadcast('outfit', currentOutfit());
    log('outfit designed', item.name);
    return item;
  } finally {
    designing = false;
  }
}

// Seasons and occasions, by her local date.
export function occasionFor(date) {
  const p = parts(date, config().timezone);
  const md = p.m * 100 + p.d;
  const list = [
    [101, 207, 'winter', 'snowy midwinter (cozy knits, snowflakes, earmuffs)'],
    [208, 215, 'valentines', "Valentine's week (hearts, roses, sweet and romantic)"],
    [216, 531, 'spring', 'spring (flowers, fresh pastels, a light scarf)'],
    [601, 831, 'summer', 'summer (sunny, breezy, playful)'],
    [901, 1020, 'autumn', 'autumn (falling leaves, warm oranges, a cozy knit)'],
    [1021, 1031, 'halloween', 'Halloween week (cozy and elegant, never scary)'],
    [1101, 1130, 'harvest', 'late autumn and Thanksgiving time (harvest colours, warm and grateful)'],
    [1201, 1231, 'holidays', 'the winter holidays (festive, twinkly, cozy)'],
  ];
  const hit = list.find(([a, b]) => md >= a && md <= b) || list[0];
  return { key: `${hit[2]}-${p.y}`, season: hit[2], label: hit[3] };
}

routine('wardrobe', {
  at: '07:00',
  windowMin: 14 * 60,
  enabled: () => config().proactive?.outfits !== false && !spendToday().sleepy && !!chromePath(),
  run: async () => {
    const occ = occasionFor(new Date());
    const w = wardrobe();
    const cur = w.items.find((x) => x.id === w.current);
    if (w.manual === occ.key || cur?.occasion === occ.key) return;
    // Something from the same season last year? Wear it again.
    const again = [...w.items].reverse().find((x) => x.occasion.split('-')[0] === occ.season);
    if (again) {
      w.current = again.id;
      writeJSON(WARDROBE, w);
      broadcast('outfit', currentOutfit());
      await deliver({ kind: 'outfit', text: `Look, I found my ${again.name} again! It's that time of year.` });
      return;
    }
    const item = await designOutfit({ occasion: occ, by: 'bear' });
    await deliver({ kind: 'outfit', text: item.say || `I made myself something new to wear: ${item.name}!` });
  },
});

// ---------- room objects ----------
export function room() {
  return readJSON(ROOM, { objects: {} });
}

export async function designObject(sid, { force = false } = {}) {
  const s = skills.getSkill(sid);
  if (!s || !(s.live || s.pending)) return null;
  const r = room();
  if (r.objects[sid] && !force) return r.objects[sid];
  if (!chromePath() || spendToday().sleepy) return null;
  const c = config();
  const first = await ask({
    kind: 'design',
    parts: [
      {
        text: `You are ${c.bearName}, a teddy bear with a cozy room. Every skill you learn becomes a little object on the shelf in your room. Design the object for this skill:
"${s.name}": ${clip(s.description, 300)}
Make it an elegant, recognisable keepsake that hints at what the skill does (for a countdown a small brass desk calendar, for a game a wooden puzzle box, for a journal a cloth-bound book with a ribbon). It stands on a shelf, seen from the front.
Draw it in a 120 x 120 box (viewBox "0 0 120 120"): centred on x=60, standing with its base on y=112, about 70-100 units tall, with a soft shadow ellipse under it at y≈112.
${STYLE}
${tasteBrief()}
Answer with JSON only: {"svg": "<g>...</g>", "label": "two or three word name for the object"}`,
      },
    ],
    maxOutputTokens: 12000,
  });
  let { svg } = sanitizeSvg(first?.svg, { prefix: '' });
  if (!svg) return null;
  const page = (inner) =>
    `<!DOCTYPE html><html><body style="margin:0;background:#efe8dd"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="240" height="240">${inner}</svg></body></html>`;
  try {
    const shot = await renderPage({ html: page(svg), viewport: { width: 240, height: 240, deviceScaleFactor: 1 } });
    const second = await ask({
      kind: 'design',
      thinking: 'LOW',
      maxOutputTokens: 12000,
      parts: [
        png(shot),
        {
          text: `This is how your shelf object for "${s.name}" renders. Is it clear what it is, centred, standing on its base at y≈112, nicely shaped and coloured, nothing cut off? Fix anything off and return JSON in the same format; if it already looks lovely, return it unchanged.
${STYLE}
Current JSON: ${JSON.stringify({ svg, label: first.label })}`,
        },
      ],
    });
    const again = sanitizeSvg(second?.svg, { prefix: '' }).svg;
    if (again) svg = again;
  } catch (e) {
    log('room object check skipped', e.message);
  }
  const obj = { svg, label: clip(first.label || s.name, 40), createdAt: new Date().toISOString() };
  const r2 = room();
  r2.objects[sid] = obj;
  writeJSON(ROOM, r2);
  broadcast('room', { skill: sid, object: obj });
  log('room object designed', sid);
  return obj;
}

async function fillRoom() {
  const r = room();
  for (const s of skills.listSkills()) {
    if ((s.live || s.pending) && !r.objects[s.id]) await designObject(s.id);
  }
}
