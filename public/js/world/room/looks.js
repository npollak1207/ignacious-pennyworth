// What each decorating choice looks like: one entry per id in server/decor.js (tests/decor.test.mjs checks they
// match). Colours are sRGB hex. Pure data with no three.js import, so the sheet and the tests can read it too.
//
// wall:     plaster = the colour painted over the limewash (null = bare limewash), paper = a printed wallpaper,
//           panel = the dado panelling and skirting, frame = the window joinery, relief = how much of the
//           trowelled plaster shows through (1 = all of it), rough = surface roughness, swatch = for the sheet.
// floor:    tex = which baked surface, tint = a colour it is multiplied by (sRGB), wash = how far it is limed
//           toward pale cream (0..1), swatch.
// rug:      shape and size in metres, swatch.
// curtains: tint, pattern (baked), glow = how much light shines through, sheen = velvet pile, swatch.
// pieces:   w/d = footprint in metres (to sit it against the wall). What he does at each piece (sit, lie, look)
//           is in pieces.js (userData.use).
export const LOOKS = {
  wall: {
    sage: { plaster: null, paper: null, panel: 0x7c8770, frame: 0x7c8770, relief: 1, rough: 0.94, swatch: ['#efe7da', '#7c8770'] },
    'duck-egg': { plaster: 0xc4d6d2, paper: null, panel: 0x8fa8a4, frame: 0xebe7dc, relief: 0.55, rough: 0.86, swatch: ['#c4d6d2', '#8fa8a4'] },
    'cream-stripe': { plaster: 0xeee3cb, paper: 'stripe', panel: 0xd8ccb3, frame: 0xece4d3, relief: 0.2, rough: 0.82, swatch: ['#eee3cb', '#d8ccb3', 'stripe'] },
    oxblood: { plaster: 0xf1e3c9, paper: null, panel: 0x6a2624, frame: 0xe8dfcc, relief: 0.85, rough: 0.9, swatch: ['#f1e3c9', '#6a2624'] },
    willow: { plaster: 0xe6e6d2, paper: 'willow', panel: 0x6f7a5d, frame: 0xe9e4d3, relief: 0.2, rough: 0.84, swatch: ['#e6e6d2', '#6f7a5d', 'willow'] },
    study: { plaster: 0x34493b, paper: null, panel: 0x2a3b2f, frame: 0x2a3b2f, relief: 0.5, rough: 0.8, swatch: ['#34493b', '#2a3b2f'] },
    blush: { plaster: 0xf0d6cf, paper: null, panel: 0xc99a91, frame: 0xf3e7df, relief: 0.6, rough: 0.88, swatch: ['#f0d6cf', '#c99a91'] },
    butter: { plaster: 0xf2e2a8, paper: null, panel: 0xd8c587, frame: 0xf4ecd6, relief: 0.6, rough: 0.88, swatch: ['#f2e2a8', '#d8c587'] },
    lavender: { plaster: 0xdcd5e4, paper: null, panel: 0x9d94ab, frame: 0xeeeaf2, relief: 0.6, rough: 0.88, swatch: ['#dcd5e4', '#9d94ab'] },
    navy: { plaster: 0xeeeae0, paper: null, panel: 0x2c3a55, frame: 0xeeeae0, relief: 0.8, rough: 0.88, swatch: ['#eeeae0', '#2c3a55'] },
    terracotta: { plaster: 0xd49274, paper: null, panel: 0xa45f45, frame: 0xf0e2d2, relief: 0.75, rough: 0.92, swatch: ['#d49274', '#a45f45'] },
  },
  floor: {
    oak: { tex: 'oak', swatch: ['#b38c66', '#9a7553', 'boards'] },
    painted: { tex: 'painted', swatch: ['#d9d5ca', '#bdb7a8', 'boards'] },
    parquet: { tex: 'parquet', swatch: ['#b8915f', '#946c44', 'herringbone'] },
    walnut: { tex: 'oak', tint: 0x8a6a55, swatch: ['#7a5a43', '#5e4331', 'boards'] },
    whitewashed: { tex: 'oak', wash: 0.55, swatch: ['#e3dccf', '#cbc2b2', 'boards'] },
    'sage-painted': { tex: 'painted', tint: 0xb4c4a6, swatch: ['#a9b99b', '#8d9e80', 'boards'] },
  },
  rug: {
    braided: { shape: 'round', r: 0.62, swatch: ['#e6dccb', '#5f7a62', 'rings'] },
    striped: { shape: 'rect', w: 1.3, d: 0.86, swatch: ['#e9dfcc', '#8a3e30', 'bands'] },
    sheepskin: { shape: 'pelt', w: 0.98, d: 0.72, swatch: ['#f3ecdf', '#e0d4bf', 'fleece'] },
    persian: { shape: 'rect', w: 1.38, d: 0.94, swatch: ['#8c2f2a', '#283a5c', 'medallion'] },
    none: { shape: null, swatch: ['#b38c66', '#9a7553', 'none'] },
  },
  curtains: {
    linen: { tint: 0xffffff, pattern: null, glow: 1, sheen: 0, rough: 0.9, swatch: ['#eee6d8', '#ddd2bf'] },
    ticking: { tint: 0xffffff, pattern: 'ticking', glow: 0.85, sheen: 0, rough: 0.88, swatch: ['#eee8db', '#45607e', 'ticking'] },
    rose: { tint: 0xffffff, pattern: 'chintz', glow: 0.8, sheen: 0, rough: 0.86, swatch: ['#efe4d6', '#c98a83', 'floral'] },
    velvet: { tint: 0x3d5a45, pattern: null, glow: 0.12, sheen: 1, rough: 1, swatch: ['#3d5a45', '#2a4031'] },
    mustard: { tint: 0xd9a63e, pattern: null, glow: 0.75, sheen: 0, rough: 0.9, swatch: ['#d9a63e', '#b98a2f'] },
    blush: { tint: 0xeec3bb, pattern: null, glow: 0.9, sheen: 0, rough: 0.9, swatch: ['#eec3bb', '#d6a59c'] },
    sage: { tint: 0xa9bb9c, pattern: null, glow: 0.8, sheen: 0, rough: 0.9, swatch: ['#a9bb9c', '#8c9f80'] },
    'navy-velvet': { tint: 0x26324d, pattern: null, glow: 0.1, sheen: 1, rough: 1, swatch: ['#26324d', '#1a2338'] },
  },
  pieces: {
    'side-table': { w: 0.2, d: 0.2 },
    fern: { w: 0.3, d: 0.26 },
    'cat-bed': { w: 0.3, d: 0.26 },
    armchair: { w: 0.32, d: 0.28 },
    gramophone: { w: 0.24, d: 0.22 },
    globe: { w: 0.22, d: 0.22 },
    bookcase: { w: 0.34, d: 0.13 },
    bed: { w: 0.36, d: 0.62 },
    'floor-cushion': { w: 0.3, d: 0.3 },
    'rocking-chair': { w: 0.27, d: 0.34 },
    'olive-tree': { w: 0.3, d: 0.3 },
    desk: { w: 0.34, d: 0.4 },
    'toy-chest': { w: 0.3, d: 0.17 },
    easel: { w: 0.26, d: 0.22 },
  },
};

export const DEFAULT_LOOK = { wall: 'sage', floor: 'oak', rug: 'braided', curtains: 'linen', pieces: [] };

// ------------------------------------------------------------------------------------------- his own designs
// Looks he designed himself (server/decor.js keeps them, colours as "#rrggbb"), added to LOOKS so the room and
// the sheet treat them like the ready-made ones. A pattern can be one of the room's own or one of his painted
// pictures ("pic:<id>", served at /api/decor/pic/<id>).
const num = (h) => (typeof h === 'string' && /^#[0-9a-f]{6}$/i.test(h) ? parseInt(h.slice(1), 16) : null);
const shade = (h, f) => {
  const n = num(h);
  if (n == null) return h;
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(Math.min(255, Math.max(0, v * f))));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
};
export const isPic = (v) => typeof v === 'string' && /^pic:p[a-z0-9]{6,20}$/.test(v);
export const picUrl = (v) => (isPic(v) ? `/api/decor/pic/${v.slice(4)}` : null);
const WOOD = { oak: '#b38c66', painted: '#d9d5ca', parquet: '#b8915f' };

export function lookFrom(kind, x) {
  if (!x || typeof x !== 'object') return null;
  const base = { label: x.label || 'His own design', say: x.say || '', custom: true };
  if (kind === 'wall') {
    const pat = x.paper === 'stripe' || x.paper === 'willow' ? x.paper : isPic(x.paper) ? x.paper : undefined;
    return { ...base, plaster: num(x.plaster), paper: pat || null, paperM: x.paperM || 0.35, panel: num(x.panel) ?? 0x7c8770, frame: num(x.frame) ?? num(x.panel) ?? 0x7c8770, relief: x.relief ?? 0.6, rough: x.rough ?? 0.88, swatch: [x.plaster || '#efe7da', x.panel || '#7c8770', ...(pat ? [pat] : [])] };
  }
  if (kind === 'floor') {
    const tex = isPic(x.tex) ? x.tex : WOOD[x.tex] ? x.tex : 'oak';
    const tint = num(x.tint);
    const a = x.tint || WOOD[tex] || '#b38c66';
    return { ...base, tex, ...(tint != null ? { tint } : {}), wash: x.wash || 0, tileM: x.tileM || 0.6, swatch: [a, shade(a, 0.82), isPic(tex) ? tex : tex === 'parquet' ? 'herringbone' : 'boards'] };
  }
  if (kind === 'rug') {
    const shape = x.shape === 'round' ? 'round' : 'rect';
    const w = x.w || 1.2;
    return { ...base, shape, r: w / 2, w, d: shape === 'round' ? w : x.d || 0.86, color: num(x.color) ?? 0xe6dccb, pic: isPic(x.pic) ? x.pic : null, swatch: [x.color || '#e6dccb', shade(x.color || '#e6dccb', 0.78), isPic(x.pic) ? x.pic : shape === 'round' ? 'plain-round' : 'plain'] };
  }
  if (kind === 'curtains') {
    const pattern = x.pattern === 'ticking' || x.pattern === 'chintz' ? x.pattern : isPic(x.pattern) ? x.pattern : null;
    const a = x.tint || '#eee6d8';
    return { ...base, tint: num(x.tint) ?? 0xffffff, pattern, patternM: x.patternM || 0.2, glow: x.glow ?? 0.85, sheen: x.sheen ?? 0, rough: x.sheen > 0.5 ? 1 : 0.9, swatch: [a, shade(a, 0.86), ...(pattern ? [pattern === 'chintz' ? 'floral' : pattern] : [])] };
  }
  return null;
}

// looks: { wall: { id: look }, floor: {...}, rug: {...}, curtains: {...} } as the server sends them.
export function addLooks(looks) {
  if (!looks || typeof looks !== 'object') return;
  for (const kind of ['wall', 'floor', 'rug', 'curtains'])
    for (const [id, x] of Object.entries(looks[kind] || {})) {
      if (!/^d[wfrc]-[a-z0-9]{4,12}$/.test(id)) continue;
      const look = lookFrom(kind, x);
      if (look) LOOKS[kind][id] = look;
    }
}

// A piece's upholstery in another colour: each of its fabric colours takes the new colour's hue and depth, keeping
// its own light and shade (pale piping stays pale, a dark seat stays darker); near-whites and creams stay as they are.
export function recolor(hex, to) {
  const t = typeof to === 'number' ? to : num(to);
  if (t == null) return hex;
  const hsl = (n) => {
    const r = ((n >> 16) & 255) / 255;
    const g = ((n >> 8) & 255) / 255;
    const b = (n & 255) / 255;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const l = (mx + mn) / 2;
    if (mx === mn) return [0, 0, l];
    const d = mx - mn;
    const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h / 6, s, l];
  };
  const [h0, s0, l0] = hsl(hex);
  if (l0 > 0.8 || (s0 < 0.22 && l0 > 0.72)) return hex;
  const [h, s, l] = hsl(t);
  // the new colour's lightness, moved as far as this part was from the piece's usual middle tone
  const L = Math.min(0.92, Math.max(0.06, l + (l0 - 0.45) * 0.6));
  const q = L < 0.5 ? L * (1 + s) : L + s - L * s;
  const p = 2 * L - q;
  const ch = (x) => {
    x = (x + 1) % 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  const rgb = s === 0 ? [L, L, L] : [ch(h + 1 / 3), ch(h), ch(h - 1 / 3)];
  return rgb.reduce((n, v) => (n << 8) | Math.round(v * 255), 0);
}
