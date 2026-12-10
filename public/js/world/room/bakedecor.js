// Surfaces for redecorating, painted on the GPU the first time each is chosen (see bake.js for how): a
// herringbone parquet, painted floorboards, a fine-striped wallpaper, a willow-bough wallpaper after the
// Arts and Crafts papers, a Persian rug, a striped flat-woven wool rug, a sheepskin, blue ticking and a faded
// rose chintz for the curtains. Every pass writes colour (sRGB) and a height in alpha for the normal map.
import { THREE } from './util.js';
import { FLOOR_SRC } from './bake.js';

// Herringbone: oak blocks 4:1 (24 x 6 cm), one tile = 8 x 8 block widths = 48 cm. uMode 1 = roughness.
const PARQUET = /* glsl */ `
uniform float uMode;
void main(){
  vec2 p = vUv * 8.;
  vec2 c = floor(p);
  float d = mod(c.x - c.y, 8.);
  float along, across, horiz;
  vec2 id;
  if (d < 4.) { horiz = 1.; float x0 = c.x - d; along = (p.x - x0) / 4.; across = fract(p.y); id = vec2(x0, c.y); }
  else { horiz = 0.; float y0 = c.y + d - 7.; along = (p.y - y0) / 4.; across = fract(p.x); id = vec2(c.x, y0); }
  id = mod(id, 8.);
  float pid = id.x * 13. + id.y * 7. + horiz * 3.;
  float hA = hash11(pid * 7.13 + .5), hB = hash11(pid * 3.31 + 1.7), hC = hash11(pid * 9.71 + 2.9);
  // growth rings across the block, cathedral figure along it
  float L = along * .24, W = across * .06;
  float cc = .2 + .6 * hA;
  float x = (across - cc) * .06;
  float r = sqrt(x * x + .0002 + .0016 * hB) + L * (.01 + .02 * hC) * (hA > .5 ? 1. : -1.);
  r += (vnoise(vec2(across * 6., L * 9. + pid * 3.)) - .5) * .004;
  float g = fract(r * (260. + 140. * hC));
  float late = smoothstep(.45, .8, g) * (1. - smoothstep(.86, 1., g));
  float pore = smoothstep(.72, .9, vnoise(vec2(across * 70. + pid * 17., L * 34.)));
  float tone = .84 + .26 * hash11(pid * 1.9 + 4.4) + (horiz > .5 ? .035 : -.035);
  vec3 early = srgb(vec3(.72, .56, .40));
  vec3 lateC = srgb(vec3(.46, .33, .22));
  vec3 col = mix(early, lateC, late * .72) * tone;
  col *= 1. - pore * .3;
  float eu = min(L, .24 - L);
  float ev = min(W, .06 - W);
  float e = min(eu, ev);
  float gap = 1. - smoothstep(.0004, .0009, e);
  float bevel = smoothstep(.0004, .0022, e);
  float wear = fbm(vec2(p.x * .4, p.y * .4), 3);
  float h = .55 + .08 * late - .12 * pore + .04 * (wear - .5);
  h = mix(.05, h, bevel);
  h = mix(0., h, 1. - gap);
  col = mix(col, srgb(vec3(.12, .08, .05)), gap);
  col *= mix(.84, 1., bevel);
  if (uMode > .5) {
    float rough = .32 + .1 * (1. - late) + .2 * pore + .1 * wear;
    outColor = vec4(vec3(mix(rough, .95, gap)), 1.);
  } else outColor = vec4(col, clamp(h, 0., 1.));
}`;

// A fine stripe on warm cream paper. One tile = 30 cm (ten repeats).
const STRIPE = /* glsl */ `
void main(){
  vec2 p = vUv;
  float fib = pfbm(p * vec2(40., 160.), vec2(40., 160.), 3);
  float u = fract(p.x * 10.);
  float wob = (pnoise(vec2(p.y * 30., p.x * 10.), vec2(30., 10.)) - .5) * .004;
  float line = smoothstep(.012, .004, abs(u - .5 + wob)) + smoothstep(.009, .003, abs(u - .43 + wob)) * .8 + smoothstep(.009, .003, abs(u - .57 + wob)) * .8;
  float band = smoothstep(.2, .18, abs(u - .5)) * .5;
  vec3 ground = srgb(vec3(.93, .885, .79));
  vec3 ink = srgb(vec3(.70, .62, .50));
  vec3 col = mix(ground, ground * vec3(.97, .955, .93), band);
  col = mix(col, ink, clamp(line, 0., 1.) * .8);
  col *= .97 + .05 * fib;
  outColor = vec4(col, .5 + .2 * fib - .1 * line);
}`;

// Willow boughs: wavy stems running up the paper with long narrow leaves in three greens. One tile = 27 cm.
const WILLOW = /* glsl */ `
float leaf(vec2 p, vec2 a, float ang, float len, float wid){
  vec2 d = p - a;
  float c = cos(ang), s = sin(ang);
  vec2 q = vec2(c * d.x + s * d.y, -s * d.x + c * d.y);
  float t = clamp(q.x / len, 0., 1.);
  float w = wid * sin(3.14159 * pow(t, .8));
  float inside = step(0., q.x) * step(q.x, len);
  return inside * (w - abs(q.y - .004 * sin(t * 3.14159)));
}
float stemX(float y, float k){ return .17 + k * .33 + .06 * sin(6.2831853 * y + k * 2.1) + .025 * sin(12.566 * y + k * 4.7); }
void main(){
  vec2 p = vUv;
  vec3 ground = srgb(vec3(.88, .88, .79));
  vec3 col = ground;
  float h = .5;
  float best = -1.;
  vec3 leafCol = vec3(0.);
  float vein;
  // stems (each wraps round the tile in y; check the copies either side in x)
  for (int k = 0; k < 3; k++) {
    float fk = float(k);
    for (int w = -1; w <= 1; w++) {
      float ox = float(w);
      float sx = stemX(p.y, fk) + ox;
      float sd = abs(p.x - sx);
      if (sd < .0035) { col = srgb(vec3(.47, .42, .30)); h = .62; }
      // leaves every 1/18 of the tile, alternating sides, hanging down and out
      float ly = p.y * 18.;
      for (int j = -2; j <= 2; j++) {
        float li = floor(ly) + float(j);
        float y0 = li / 18.;
        float side = mod(li + fk, 2.) < 1. ? 1. : -1.;
        float hsh = hash11(li * 3.7 + fk * 11.);
        vec2 a = vec2(stemX(y0, fk) + ox, y0);
        float ang = side > 0. ? -.55 - .5 * hsh : 3.14159 + .55 + .5 * hsh;
        float len = .085 + .045 * hash11(li * 1.3 + fk);
        float d = leaf(vec2(p.x, p.y), a, ang, len, .011 + .004 * hsh);
        // the same leaf one tile up or down (wraps)
        d = max(d, leaf(vec2(p.x, p.y - 1.), a, ang, len, .011 + .004 * hsh));
        d = max(d, leaf(vec2(p.x, p.y + 1.), a, ang, len, .011 + .004 * hsh));
        if (d > 0. && hsh + fk * .13 > best) {
          best = hsh + fk * .13;
          float tone = hash11(li * 5.1 + fk * 3.);
          leafCol = tone < .33 ? srgb(vec3(.42, .52, .36)) : tone < .66 ? srgb(vec3(.55, .62, .45)) : srgb(vec3(.36, .47, .45));
          // a darker outline and a pale midrib, as if printed from two blocks
          leafCol = mix(leafCol * .68, leafCol, smoothstep(0., .0022, d));
          vein = smoothstep(.0012, .0, abs(d - (.011 + .004 * hsh) * .62)) * .5;
          leafCol = mix(leafCol, srgb(vec3(.8, .82, .68)), vein);
        }
      }
    }
  }
  if (best > -1.) { col = leafCol; h = .66; }
  float fib = pfbm(p * vec2(60., 60.), vec2(60.), 3);
  col *= .96 + .06 * fib;
  outColor = vec4(col, h + .1 * fib);
}`;

// A Persian rug: madder field, a lobed central medallion, corner spandrels, an indigo main border between
// two guard stripes, scattered flower motifs, knotted pile and a little honest wear. x along the length.
const PERSIAN = /* glsl */ `
uniform vec2 uSize;
float diamond(vec2 p, vec2 c, vec2 r){ vec2 d = abs(p - c) / r; return 1. - (d.x + d.y); }
void main(){
  vec2 m = vUv * uSize;             // metres, origin at a corner
  vec2 q = vUv;
  float fr = .018;                  // fringe band at each short end (texture only; the strands are geometry)
  if (q.x < fr / uSize.x || q.x > 1. - fr / uSize.x) { outColor = vec4(srgb(vec3(.86, .82, .72)), .45); return; }
  vec2 b = vec2(min(m.x - fr, uSize.x - fr - m.x), min(m.y, uSize.y - m.y)); // distance to the woven edge
  float e = min(b.x, b.y);
  // old vegetable dyes, softened by a century of feet and sun
  vec3 madder = srgb(vec3(.50, .21, .17));
  vec3 rose = srgb(vec3(.63, .40, .33));
  vec3 indigo = srgb(vec3(.19, .23, .32));
  vec3 ivory = srgb(vec3(.83, .78, .67));
  vec3 saffron = srgb(vec3(.71, .56, .33));
  vec3 green = srgb(vec3(.36, .42, .34));
  vec3 col = madder;
  // borders
  if (e < .012) col = indigo;
  else if (e < .024) { col = ivory; float t = fract((b.x < b.y ? m.y : m.x) * 40.); col = mix(col, madder, step(.6, t) * step(t, .8)); }
  else if (e < .088) {
    col = indigo;
    vec2 bp = vec2(b.x < b.y ? m.y : m.x, e - .056);
    float rep = fract(bp.x * 9.) - .5;
    float ros = length(vec2(rep * .111, bp.y));
    col = mix(col, saffron, smoothstep(.016, .012, ros));
    col = mix(col, madder, smoothstep(.009, .006, ros));
    col = mix(col, ivory, smoothstep(.003, .001, ros));
    float vine = abs(bp.y - .018 * sin(bp.x * 9. * 6.2831853));
    col = mix(col, ivory * .85, smoothstep(.0035, .0015, vine) * step(.012, ros));
  }
  else if (e < .1) { col = ivory; float dots = step(.5, fract((b.x < b.y ? m.y : m.x) * 60.)); col = mix(col, madder, dots * .8); }
  else {
    // field
    vec2 c = uSize * .5;
    vec2 f = abs(m - c);
    // small flowers on a lattice
    vec2 g = fract(m * 11.) - .5;
    float fl = smoothstep(.22, .16, length(g)) * step(.5, hash12(floor(m * 11.)));
    col = mix(col, rose, fl * .7);
    col = mix(col, ivory, smoothstep(.07, .03, length(g)) * fl);
    // the medallion
    vec2 dm = (m - c) / vec2(.34, .26);
    float ang = atan(dm.y, dm.x);
    float md = 1. - (abs(dm.x) + abs(dm.y)) + .07 * cos(ang * 8.) + .03 * cos(ang * 16.);
    if (md > 0.) {
      col = md > .82 ? saffron : md > .62 ? madder : md > .42 ? ivory : md > .22 ? indigo : ivory;
      vec2 ds = (m - c) / .075;
      float star = 1. - length(ds) + .18 * cos(atan(ds.y, ds.x) * 8.);
      if (star > 0.) col = indigo;
      if (star > .45) col = saffron;
      if (md > .42 && md < .62) col = mix(col, green, step(.6, fract((f.x + f.y) * 30.)) * .7);
    }
    // corner spandrels
    vec2 k = uSize * .5 - .1 - f;
    vec2 dk = k / vec2(.24, .17);
    float sp = 1. - (dk.x + dk.y) + .06 * cos(atan(dk.y, dk.x) * 10.);
    if (sp > 0. && md <= 0.) col = sp > .08 ? indigo : ivory;
    if (sp > .3 && md <= 0.) col = mix(indigo, rose, step(.6, fract((k.x + k.y) * 40.)) * .6);
  }
  // abrash: hand-dyed wool varies in bands across the length
  col *= .92 + .1 * pnoise(vec2(m.x * 5., 0.), vec2(1e3));
  // knots and pile
  vec2 kn = fract(m * vec2(260., 240.));
  float knot = sin(kn.x * 3.14159) * sin(kn.y * 3.14159);
  float pile = vnoise(m * 900.) * .5 + vnoise(m * 2400.) * .5;
  float wear = smoothstep(.62, .78, fbm(m * 4.5, 4)) * smoothstep(.2, .35, e);
  col *= .88 + .12 * knot + .06 * pile;
  col = mix(col, col * .78 + ivory * .12, wear * .6);
  col = mix(col, vec3(dot(col, vec3(.3, .59, .11))) * vec3(1.05, .98, .9), .14);
  float h = .55 + .25 * knot + .15 * pile - .25 * wear;
  outColor = vec4(col, h);
}`;

// A flat-woven wool rug in bands, ribbed by the weave. x along the length.
const STRIPED = /* glsl */ `
uniform vec2 uSize;
vec3 band(float t){
  vec3 oat = srgb(vec3(.84, .79, .69));
  vec3 rust = srgb(vec3(.56, .29, .21));
  vec3 ink = srgb(vec3(.23, .27, .35));
  vec3 sage = srgb(vec3(.55, .60, .50));
  vec3 mus = srgb(vec3(.74, .60, .35));
  float i = mod(floor(t * 64.), 16.);
  if (i < 3.) return oat;
  if (i < 4.) return rust;
  if (i < 5.) return oat;
  if (i < 6.) return ink;
  if (i < 7.) return ink;
  if (i < 8.) return oat;
  if (i < 9.) return mus;
  if (i < 11.) return oat;
  if (i < 12.) return sage;
  if (i < 13.) return sage;
  if (i < 14.) return oat;
  if (i < 15.) return rust;
  return oat;
}
void main(){
  vec2 m = vUv * uSize;
  float fr = .018;
  if (m.x < fr || m.x > uSize.x - fr) { outColor = vec4(srgb(vec3(.86, .82, .72)), .45); return; }
  float t = (m.x - fr) / (uSize.x - 2. * fr);
  float s = abs(t - .5) * 2.;        // symmetric from the middle
  vec3 col = band(s * .5 + .5);
  // a little hand-woven unevenness at each colour change
  col = mix(col, band(s * .5 + .5 + .0012 * sin(m.y * 70.)), .5);
  // weft ribs across, warp threads along
  float rib = .5 + .5 * sin(m.x * 6.2831853 * 210.);
  float warp = .5 + .5 * sin(m.y * 6.2831853 * 120.);
  float yarn = vnoise(m * vec2(600., 90.));
  col *= .86 + .1 * rib + .05 * warp + .06 * yarn;
  col *= .94 + .08 * pnoise(vec2(m.y * 3., m.x * 1.), vec2(1e3));
  // the selvedge is rolled and a touch darker
  float edge = min(m.y, uSize.y - m.y);
  col *= mix(.8, 1., smoothstep(.0, .012, edge));
  float h = .45 + .3 * rib + .1 * yarn;
  h *= mix(.7, 1., smoothstep(.0, .01, edge));
  outColor = vec4(col, h);
}`;

// Sheepskin: soft locks of wool, each a little curl, lighter at the tips.
const FLEECE = /* glsl */ `
void main(){
  vec2 p = vUv * 14.;
  vec2 i = floor(p), f = fract(p);
  float best = 9., second = 9.;
  vec2 bo = vec2(0.);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y));
    vec2 c = o + hash22(i + o) * .8 + .1 - f;
    float d = dot(c, c);
    if (d < best) { second = best; best = d; bo = c; } else if (d < second) second = d;
  }
  float lock = 1. - smoothstep(0., .55, sqrt(best));
  float crev = smoothstep(.0, .18, sqrt(second) - sqrt(best));
  float ang = atan(bo.y, bo.x);
  float curl = .5 + .5 * sin(ang * 3. + sqrt(best) * 18.);
  float fib = vnoise(vUv * vec2(900., 900.));
  vec3 base = srgb(vec3(.93, .89, .80));
  vec3 tip = srgb(vec3(.98, .96, .91));
  vec3 deep = srgb(vec3(.80, .74, .63));
  vec3 col = mix(deep, mix(base, tip, lock * curl), .55 + .45 * crev);
  col *= .93 + .08 * fib;
  float h = lock * (.6 + .4 * curl) * crev + fib * .1;
  outColor = vec4(col, h);
}`;

// Blue ticking: one broad and two narrow stripes, woven. One tile = 8 cm, the stripes run down the curtain.
const TICKING = /* glsl */ `
void main(){
  vec2 p = vUv;
  float u = fract(p.x * 2.);
  float s = smoothstep(.006, .0, abs(u - .5) - .045) + smoothstep(.004, .0, abs(u - .38) - .012) + smoothstep(.004, .0, abs(u - .62) - .012);
  float thread = .5 + .5 * sin(p.y * 6.2831853 * 56.);
  vec3 ground = srgb(vec3(.92, .89, .81));
  vec3 blue = srgb(vec3(.27, .37, .52));
  vec3 col = mix(ground, mix(blue, blue * 1.15, thread), clamp(s, 0., 1.));
  outColor = vec4(col, .5);
}`;

// Faded rose chintz: soft cabbage roses and leaves scattered on cream. One tile = 24 cm.
const CHINTZ = /* glsl */ `
vec4 rose(vec2 p, vec2 c, float r, float seed){
  vec2 d = p - c;
  float l = length(d) / r;
  if (l > 1.15) return vec4(0.);
  float a = atan(d.y, d.x);
  float petals = .5 + .5 * sin(a * 5. + seed * 6. + l * 9.);
  float swirl = .5 + .5 * sin(a * 2. - l * 14. + seed);
  vec3 pink = srgb(vec3(.82, .55, .52));
  vec3 deep = srgb(vec3(.66, .35, .35));
  vec3 cream = srgb(vec3(.93, .84, .76));
  vec3 col = mix(deep, pink, petals * .6 + swirl * .4);
  col = mix(col, cream, smoothstep(.55, 1., l) * .35 * petals);
  float edge = smoothstep(1.02 + .12 * petals, .95, l);
  return vec4(col, edge);
}
vec4 leafy(vec2 p, vec2 c, float ang, float len){
  vec2 d = p - c;
  float co = cos(ang), si = sin(ang);
  vec2 q = vec2(co * d.x + si * d.y, -si * d.x + co * d.y);
  float t = q.x / len;
  if (t < 0. || t > 1.) return vec4(0.);
  float w = .32 * len * sin(3.14159 * t);
  float m = smoothstep(.0, .004, w - abs(q.y));
  vec3 col = mix(srgb(vec3(.48, .56, .44)), srgb(vec3(.62, .68, .55)), step(0., q.y));
  return vec4(col, m);
}
void main(){
  vec2 p = vUv;
  vec3 col = srgb(vec3(.94, .90, .82));
  for (int k = 0; k < 4; k++) {
    float fk = float(k);
    vec2 c = vec2(fract(.17 + fk * .29 + .11 * sin(fk * 3.)), fract(.21 + fk * .37));
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 cc = c + vec2(float(x), float(y));
      for (int j = 0; j < 3; j++) {
        float fj = float(j);
        vec4 lf = leafy(p, cc, fk * 1.7 + fj * 2.1, .09 + .02 * fj);
        col = mix(col, lf.rgb, lf.a * .85);
      }
      vec4 r = rose(p, cc, .045 + .01 * mod(fk, 2.), fk * 1.3);
      col = mix(col, r.rgb, r.a);
    }
  }
  col = mix(col, srgb(vec3(.94, .90, .82)), .18); // faded by years of sun
  outColor = vec4(col, .5);
}`;

const SPECS = {
  parquet: (b) => {
    const t = b.make(PARQUET, { w: 1024, h: 1024, uniforms: { uMode: { value: 0 } }, normal: 6 });
    t.material.uniforms.uMode.value = 1;
    t.roughnessMap = b.run(t.material, 512, 512, false).texture;
    return t;
  },
  painted: (b) => {
    const t = b.make(FLOOR_SRC, { w: 1024, h: 1024, uniforms: { uMode: { value: 2 } }, normal: 0 });
    t.material.uniforms.uMode.value = 3;
    t.roughnessMap = b.run(t.material, 512, 512, false).texture;
    return t;
  },
  stripe: (b) => b.make(STRIPE, { w: 512, normal: 1.5 }),
  willow: (b) => b.make(WILLOW, { w: 1024, normal: 2 }),
  persian: (b) => b.make(PERSIAN, { w: 1024, h: 704, uniforms: { uSize: { value: new THREE.Vector2(1.38, 0.94) } }, normal: 5, wrap: THREE.ClampToEdgeWrapping }),
  striped: (b) => b.make(STRIPED, { w: 1024, h: 680, uniforms: { uSize: { value: new THREE.Vector2(1.3, 0.86) } }, normal: 5, wrap: THREE.ClampToEdgeWrapping }),
  sheepskin: (b) => b.make(FLEECE, { w: 512, normal: 6 }),
  ticking: (b) => b.make(TICKING, { w: 256, normal: 0 }),
  chintz: (b) => b.make(CHINTZ, { w: 512, normal: 0 }),
};

// Bakes one surface: { map, normalMap?, roughnessMap? }.
export function bakeDecor(baker, kind) {
  const t = SPECS[kind](baker);
  t.material.dispose();
  delete t.material;
  return t;
}
