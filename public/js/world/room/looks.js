// What each decorating choice looks like: one entry per id in server/decor.js (tests/decor.test.mjs checks they
// match). Colours are sRGB hex. Pure data with no three.js import, so the sheet and the tests can read it too.
//
// wall:     plaster = the colour painted over the limewash (null = bare limewash), paper = a printed wallpaper,
//           panel = the dado panelling and skirting, frame = the window joinery, relief = how much of the
//           trowelled plaster shows through (1 = all of it), rough = surface roughness, swatch = for the sheet.
// floor:    tex = which baked surface, swatch.
// rug:      shape and size in metres, swatch.
// curtains: tint, pattern (baked), glow = how much light shines through, sheen = velvet pile, swatch.
// pieces:   w/d = footprint in metres (to sit it against the wall), icon = line drawing for the sheet.
export const LOOKS = {
  wall: {
    sage: { plaster: null, paper: null, panel: 0x7c8770, frame: 0x7c8770, relief: 1, rough: 0.94, swatch: ['#efe7da', '#7c8770'] },
    'duck-egg': { plaster: 0xc4d6d2, paper: null, panel: 0x8fa8a4, frame: 0xebe7dc, relief: 0.55, rough: 0.86, swatch: ['#c4d6d2', '#8fa8a4'] },
    'cream-stripe': { plaster: 0xeee3cb, paper: 'stripe', panel: 0xd8ccb3, frame: 0xece4d3, relief: 0.2, rough: 0.82, swatch: ['#eee3cb', '#d8ccb3', 'stripe'] },
    oxblood: { plaster: 0xf1e3c9, paper: null, panel: 0x6a2624, frame: 0xe8dfcc, relief: 0.85, rough: 0.9, swatch: ['#f1e3c9', '#6a2624'] },
    willow: { plaster: 0xe6e6d2, paper: 'willow', panel: 0x6f7a5d, frame: 0xe9e4d3, relief: 0.2, rough: 0.84, swatch: ['#e6e6d2', '#6f7a5d', 'willow'] },
    study: { plaster: 0x34493b, paper: null, panel: 0x2a3b2f, frame: 0x2a3b2f, relief: 0.5, rough: 0.8, swatch: ['#34493b', '#2a3b2f'] },
  },
  floor: {
    oak: { tex: 'oak', swatch: ['#b38c66', '#9a7553', 'boards'] },
    painted: { tex: 'painted', swatch: ['#d9d5ca', '#bdb7a8', 'boards'] },
    parquet: { tex: 'parquet', swatch: ['#b8915f', '#946c44', 'herringbone'] },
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
  },
  pieces: {
    'side-table': { w: 0.2, d: 0.2 },
    fern: { w: 0.3, d: 0.26 },
    'cat-bed': { w: 0.3, d: 0.26 },
    armchair: { w: 0.32, d: 0.28 },
    gramophone: { w: 0.24, d: 0.22 },
    globe: { w: 0.22, d: 0.22 },
    bookcase: { w: 0.34, d: 0.13 },
  },
};

export const DEFAULT_LOOK = { wall: 'sage', floor: 'oak', rug: 'braided', curtains: 'linen', pieces: [] };
