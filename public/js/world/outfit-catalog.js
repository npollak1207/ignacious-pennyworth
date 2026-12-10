// The bear's wardrobe as plain data: what can be made in 3D, and a validator for outfits.
// No three.js here: the server imports this file to brief the outfit designer, and the browser uses the same
// rules before building anything (bear/outfits.js turns each piece into fitted, animated 3D clothing).
//
// An outfit is { pieces: [ { type, color, color2?, pattern?, accent? }, ... ] } with at most one piece per slot.
//   type     one of TYPES below (its slot comes from the type)
//   color    main colour, "#rrggbb"
//   color2   trim / secondary colour, "#rrggbb" (stripes, lining, band, buttons, ribbon ... see each type)
//   pattern  one of the type's patterns (default: the first listed)
//   accent   one of the type's accents, or omitted

export const SLOTS = ['head', 'neck', 'body', 'back'];

export const PATTERNS = ['plain', 'rib', 'cable', 'stripes', 'plaid', 'gingham', 'dots', 'fairisle', 'tweed', 'herringbone', 'velvet', 'corduroy', 'floral'];

export const ACCENTS = {
  pompom: 'a fluffy yarn pompom',
  holly: 'a sprig of two holly leaves and red berries',
  bell: 'a small polished brass bell',
  flower: 'a little five-petal fabric flower',
  buttons: 'round buttons in the trim colour',
  star: 'a small gold star',
  brooch: 'an oval jewelled brooch in a gold setting',
};

const KNIT = ['rib', 'plain', 'cable', 'stripes', 'fairisle', 'dots'];
const WOVEN = ['plain', 'velvet', 'tweed', 'herringbone', 'plaid', 'gingham', 'stripes', 'dots', 'corduroy', 'floral'];

// Each type: slot, a one-line description, what color2 is used for, allowed patterns (first = default),
// allowed accents, and the default colours when a piece leaves them out.
export const TYPES = {
  beanie: { slot: 'head', description: 'snug hand-knitted beanie with a folded cuff, his ears poking through', color2: 'cuff stripe / pompom', patterns: KNIT, accents: ['pompom', 'star', 'flower', 'brooch', 'holly'], defaults: ['#b5523b', '#efe4cf'] },
  'stocking-cap': { slot: 'head', description: 'long floppy stocking cap whose tip flops and swings as he moves', color2: 'cuff band / pompom', patterns: ['velvet', 'rib', 'plain', 'stripes', 'fairisle', 'plaid', 'dots'], accents: ['pompom', 'bell', 'holly', 'star'], defaults: ['#9e2a2b', '#f1e7d6'] },
  beret: { slot: 'head', description: 'soft round beret worn at a jaunty tilt, with a little stalk on top', color2: 'piping', patterns: ['plain', 'velvet', 'tweed', 'herringbone', 'plaid', 'dots', 'corduroy'], accents: ['brooch', 'flower', 'star', 'holly'], defaults: ['#2c3e5c', '#c9a25e'] },
  'flat-cap': { slot: 'head', description: 'country flat cap with a short peak and a button on top', color2: 'button', patterns: ['tweed', 'herringbone', 'plaid', 'corduroy', 'plain'], accents: ['buttons', 'flower', 'holly'], defaults: ['#6b5a45', '#3a2c20'] },
  'top-hat': { slot: 'head', description: 'small dapper top hat perched between his ears, with a hat band', color2: 'hat band', patterns: ['plain', 'velvet', 'plaid', 'stripes', 'herringbone'], accents: ['flower', 'holly', 'star', 'brooch'], defaults: ['#24222a', '#8e2430'] },
  'sun-hat': { slot: 'head', description: 'wide-brimmed woven summer hat with a ribbon band', color2: 'ribbon', patterns: ['plain', 'gingham', 'dots', 'floral', 'stripes'], accents: ['flower', 'holly', 'star'], defaults: ['#dcc48e', '#6d8f6b'] },
  'flower-crown': { slot: 'head', description: 'ring of little fabric flowers and leaves around his crown', color2: 'every other flower', patterns: ['plain'], accents: [], defaults: ['#e9a3b0', '#f5e9c8'] },
  'ear-bow': { slot: 'head', description: 'satin ribbon bow tied on his right ear', color2: 'knot / centre', patterns: ['plain', 'velvet', 'gingham', 'dots', 'plaid', 'stripes', 'floral'], accents: ['brooch', 'bell', 'flower', 'star'], defaults: ['#c2424f', '#c2424f'] },
  earmuffs: { slot: 'head', description: 'fluffy earmuffs over his ears on a curved headband', color2: 'headband', patterns: ['plain'], accents: ['star', 'flower', 'holly'], defaults: ['#efe6da', '#8a6a4f'] },
  antlers: { slot: 'head', description: 'plush felt reindeer antlers', color2: 'ribbon at the base', patterns: ['plain'], accents: ['bell', 'holly', 'star'], defaults: ['#8a5a3a', '#b23a3a'] },
  scarf: { slot: 'neck', description: 'hand-knitted scarf wound round his neck, tails swinging over his tummy', color2: 'stripes', patterns: ['rib', 'cable', 'stripes', 'fairisle', 'plain', 'plaid', 'dots'], accents: ['bell', 'brooch', 'holly', 'flower', 'star'], defaults: ['#2f5b45', '#e6d8bd'] },
  'bow-tie': { slot: 'neck', description: 'neat bow tie at his throat', color2: 'knot', patterns: ['plain', 'velvet', 'dots', 'stripes', 'plaid', 'gingham', 'floral'], accents: ['brooch'], defaults: ['#7a1f2b', '#7a1f2b'] },
  neckerchief: { slot: 'neck', description: 'cotton neckerchief knotted at the front, point down over his chest', color2: 'pattern colour', patterns: ['gingham', 'plain', 'dots', 'plaid', 'floral', 'stripes'], accents: ['brooch', 'flower', 'star'], defaults: ['#3d5f8a', '#f2ede2'] },
  'bell-collar': { slot: 'neck', description: 'soft band collar with a round brass bell at the front', color2: 'bell metal tint', patterns: ['velvet', 'plain', 'plaid', 'stripes'], accents: ['holly', 'flower', 'star'], defaults: ['#8e2430', '#d8b66a'] },
  waistcoat: { slot: 'body', description: 'tailored waistcoat with pointed front hem and a row of buttons', color2: 'buttons', patterns: WOVEN, accents: ['buttons', 'brooch', 'holly', 'flower', 'star'], defaults: ['#5a4a7a', '#c9a25e'] },
  cardigan: { slot: 'body', description: 'cosy knitted cardigan with ribbed cuffs, open down the front', color2: 'ribbing / pattern', patterns: KNIT, accents: ['buttons', 'star', 'flower', 'holly', 'brooch'], defaults: ['#c8a46a', '#efe4cf'] },
  jumper: { slot: 'body', description: 'chunky knitted jumper with a crew neck and long sleeves', color2: 'ribbing / pattern', patterns: KNIT, accents: ['star', 'holly', 'flower', 'brooch'], defaults: ['#8a2f35', '#efe4cf'] },
  cape: { slot: 'back', description: 'swishy cape over his shoulders, fastened at the throat', color2: 'lining', patterns: ['velvet', 'plain', 'plaid', 'tweed', 'dots', 'stripes', 'floral'], accents: ['brooch', 'star', 'flower', 'holly'], defaults: ['#2f2a5c', '#c9a25e'] },
  satchel: { slot: 'back', description: 'little leather satchel on his hip with a strap across his chest', color2: 'strap / buckle', patterns: ['plain', 'tweed', 'plaid', 'corduroy'], accents: ['buttons', 'star', 'flower', 'brooch'], defaults: ['#7a4a2c', '#c9a25e'] },
  backpack: { slot: 'back', description: 'small rucksack on his back with straps over his shoulders', color2: 'flap / straps', patterns: ['plain', 'tweed', 'plaid', 'corduroy', 'dots'], accents: ['star', 'flower', 'brooch', 'buttons'], defaults: ['#4f6a4a', '#7a4a2c'] },
};

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

// "#abc" / "abc" / "#AABBCC" -> "#aabbcc"; anything else -> null
export function cleanColor(c) {
  if (typeof c !== 'string') return null;
  const m = c.trim().match(HEX);
  if (!m) return null;
  let h = m[1].toLowerCase();
  if (h.length === 3) h = h.replace(/./g, (x) => x + x);
  return '#' + h;
}

// Sanitize an outfit: returns { pieces: [...] } (each piece complete and valid, one per slot, first wins)
// or null when nothing valid remains. Accepts { pieces }, a bare array of pieces, or a single piece.
export function cleanOutfit3d(o) {
  if (!o || typeof o !== 'object') return null;
  const list = Array.isArray(o) ? o : Array.isArray(o.pieces) ? o.pieces : o.type ? [o] : null;
  if (!list) return null;
  const used = new Set();
  const pieces = [];
  for (const p of list.slice(0, 12)) {
    if (!p || typeof p !== 'object') continue;
    const type = typeof p.type === 'string' ? p.type.trim().toLowerCase().replace(/[\s_]+/g, '-') : '';
    const T = TYPES[type];
    if (!T || used.has(T.slot)) continue;
    used.add(T.slot);
    const piece = { type, color: cleanColor(p.color) || T.defaults[0], color2: cleanColor(p.color2) || T.defaults[1] };
    const pattern = typeof p.pattern === 'string' ? p.pattern.trim().toLowerCase() : '';
    piece.pattern = T.patterns.includes(pattern) ? pattern : T.patterns[0];
    const accent = typeof p.accent === 'string' ? p.accent.trim().toLowerCase() : '';
    if (T.accents.includes(accent)) piece.accent = accent;
    pieces.push(piece);
  }
  return pieces.length ? { pieces } : null;
}

// A compact text description of everything above, for briefing a designer.
export function catalogBrief() {
  const lines = ['Outfit format: { "pieces": [ { "type", "color": "#rrggbb", "color2": "#rrggbb", "pattern", "accent" } ] }, at most one piece per slot (head, neck, body, back).', 'Types:'];
  for (const [k, t] of Object.entries(TYPES)) {
    lines.push(`- ${k} [${t.slot}]: ${t.description}. color2 = ${t.color2}. patterns: ${t.patterns.join(', ')}.${t.accents.length ? ` accents: ${t.accents.join(', ')}.` : ''}`);
  }
  lines.push('Accents: ' + Object.entries(ACCENTS).map(([k, v]) => `${k} (${v})`).join('; ') + '.');
  return lines.join('\n');
}
