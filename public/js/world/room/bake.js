// Procedural textures, painted once at start-up on the GPU (a fullscreen pass into a render target each),
// so the room gets film-grade surfaces (limewashed plaster, oak boards, a braided wool rug, linen, kraft paper,
// terracotta) without any image files and without slow per-pixel JavaScript. Normal maps are derived from the
// height each pass writes into alpha.
import { THREE } from './util.js';

export const GLSL_NOISE = /* glsl */ `
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float hash11(float p){ p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
// periodic value noise (period in cells)
float pnoise(vec2 p, vec2 per){
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  float a = hash12(mod(i, per)), b = hash12(mod(i + vec2(1., 0.), per));
  float c = hash12(mod(i + vec2(0., 1.), per)), d = hash12(mod(i + vec2(1., 1.), per));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float pfbm(vec2 p, vec2 per, int oct){
  float s = 0., a = .5, n = 0.;
  for (int i = 0; i < 7; i++){ if (i >= oct) break; s += a * pnoise(p, per); n += a; p *= 2.; per *= 2.; a *= .5; }
  return s / n;
}
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash12(i), hash12(i + vec2(1., 0.)), u.x), mix(hash12(i + vec2(0., 1.)), hash12(i + vec2(1., 1.)), u.x), u.y);
}
float fbm(vec2 p, int oct){
  float s = 0., a = .5, n = 0.;
  for (int i = 0; i < 7; i++){ if (i >= oct) break; s += a * vnoise(p); n += a; p = p * 2.03 + 17.1; a *= .5; }
  return s / n;
}
vec3 srgb(vec3 c){ return pow(c, vec3(2.2)); }
`;

const VERT = /* glsl */ `
in vec3 position;
out vec2 vUv;
void main(){ vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }
`;

// ---------------------------------------------------------------- the shaders (write albedo rgb + height a)
const PLASTER = /* glsl */ `
void main(){
  vec2 p = vUv; // one tile = 1 m of wall
  vec2 w = vec2(pfbm(p * 3., vec2(3.), 4), pfbm(p * 3. + 5.2, vec2(3.), 4)) - .5;
  vec2 q = p + w * .12;
  float big = pfbm(q * 4., vec2(4.), 5);
  float mid = pfbm(q * 11. + 3.1, vec2(11.), 4);
  // trowelled layers: soft plateaus with slightly raised edges where one pass of the trowel overlaps another
  float l1 = pfbm(q * 6. + 9.3, vec2(6.), 5);
  float l2 = pfbm(q * 13. + 1.7, vec2(13.), 4);
  float plat = smoothstep(.47, .53, l1) * .6 + smoothstep(.49, .55, l2) * .4;
  float ridge = exp(-pow((l1 - .5) * 38., 2.)) * .5 + exp(-pow((l2 - .52) * 34., 2.)) * .35;
  float grain = pfbm(p * 90., vec2(90.), 3);
  float pits = smoothstep(.78, .86, pfbm(p * 140. + 4., vec2(140.), 2));
  float h = .42 * plat + .22 * ridge + .18 * big + .12 * grain - .12 * pits;
  // limewash: cloudy, chalky, warm; brushed lighter and darker patches
  vec3 warm = srgb(vec3(.905, .862, .792));
  vec3 cool = srgb(vec3(.93, .905, .86));
  vec3 deep = srgb(vec3(.84, .785, .705));
  float cloud = pfbm(q * 2.5 + 7., vec2(2.5), 5);
  vec3 c = mix(warm, cool, smoothstep(.35, .7, cloud));
  c = mix(c, deep, smoothstep(.55, .78, mid) * .45);
  c *= .965 + .07 * big + .03 * grain;
  c *= 1. - .06 * pits - .025 * ridge;
  outColor = vec4(c, clamp(h, 0., 1.));
}`;

// Oak floorboards: 8 boards (18 cm) across, 4.8 m along, two staggered end joints per board. uMode 1 = roughness;
// 2 and 3 = the same boards painted (colour, roughness), worn back to the oak along the edges and where feet go.
export const FLOOR_SRC = /* glsl */ `
uniform float uMode;
void main(){
  float bx = vUv.x * 8.;
  float bi = floor(bx);
  float bu = fract(bx);
  float along = vUv.y * 4.8;
  float j1 = hash11(bi * 3.7 + 1.) * 4.8;
  float j2 = mod(j1 + 1.6 + hash11(bi * 5.1 + 2.) * 1.5, 4.8);
  float a1 = mod(along - j1, 4.8);
  float span = mod(j2 - j1, 4.8);
  float seg = a1 < span ? 0. : 1.;
  float vv = seg < .5 ? a1 : a1 - span;                // metres from the plank's own start
  float plen = seg < .5 ? span : 4.8 - span;
  float pid = bi * 2. + seg;
  float hA = hash11(pid * 7.13 + .5), hB = hash11(pid * 3.31 + 1.7), hC = hash11(pid * 9.71 + 2.9);
  // growth rings around a pith below the surface: cathedral arches along the board
  float c = .25 + .5 * hA;
  float x = (bu - c) * .18;
  float d = .012 + .05 * hB;
  float r = sqrt(x * x + d * d) + vv * (.004 + .01 * hC) * (hA > .5 ? 1. : -1.);
  r += (fbm(vec2(bu * 4., vv * 1.3 + pid * 13.), 4) - .5) * .006;
  float freq = 220. + 160. * hC;
  float g = fract(r * freq);
  float late = smoothstep(.45, .8, g) * (1. - smoothstep(.86, 1., g));
  // open pores of oak: short dark streaks along the grain
  float pore = smoothstep(.72, .9, vnoise(vec2(bu * 260. + pid * 31., vv * 9.)));
  pore *= .55 + .45 * (1. - late);
  float fleck = smoothstep(.9, .97, vnoise(vec2(bu * 90. + pid * 7., vv * 35.))) * step(.62, hB);
  float tone = .86 + .24 * hash11(pid * 1.9 + 4.4) + (fbm(vec2(bu * 2., vv * .4 + pid), 3) - .5) * .12;
  vec3 early = srgb(vec3(.70, .57, .43));
  vec3 lateC = srgb(vec3(.47, .36, .26));
  vec3 col = mix(early, lateC, late * .75) * tone;
  col *= 1. - pore * .32;
  col = mix(col, srgb(vec3(.83, .70, .53)), fleck * .5);
  col = mix(col, col * vec3(1.02, .98, .94), hash11(pid * 2.3)); // some boards warmer
  // gaps and eased edges between boards and at the butt joints
  float eu = min(bu, 1. - bu) * .18;
  float ev = min(vv, plen - vv);
  float e = min(eu, ev);
  float gap = 1. - smoothstep(.0006, .0012, e);
  float bevel = smoothstep(.0006, .003, e);
  float wear = fbm(vec2(bu * 3. + pid, vv * .7), 3);
  float h = .55 + .08 * late - .12 * pore + .05 * (wear - .5);
  h = mix(.05, h, bevel);
  h = mix(0., h, 1. - gap);
  col = mix(col, srgb(vec3(.13, .09, .06)), gap);
  col *= mix(.82, 1., bevel);
  if (uMode > 1.5) {
    // two coats of soft grey-white floor paint, brushed along the boards
    float brush = vnoise(vec2(bu * 40. + pid, vv * 2.)) * .6 + vnoise(vec2(bu * 160., vv * 8. + pid)) * .4;
    vec3 paint = srgb(vec3(.75, .735, .69)) * (.95 + .05 * tone + .05 * (brush - .5));
    float worn = smoothstep(.6, .78, fbm(vec2(bu * 3. + pid * 2.1, vv * 1.6), 4) + (1. - bevel) * .5 + smoothstep(.06, .0, min(eu, ev) * 5.) * .2);
    vec3 pc = mix(paint, col * .95, worn * .85);
    pc = mix(pc, paint * .3, gap);
    pc *= mix(.9, 1., bevel);
    if (uMode > 2.5) outColor = vec4(vec3(mix(mix(.5 + .08 * brush, .42, worn), .95, gap)), 1.);
    else outColor = vec4(pc, 1.);
    return;
  }
  if (uMode > .5) {
    float rough = .36 + .1 * (1. - late) + .22 * pore + .08 * (1. - wear);
    rough = mix(rough, .95, gap);
    outColor = vec4(vec3(rough), 1.);
  } else outColor = vec4(col, clamp(h, 0., 1.));
}`;

// Oak for furniture: one continuous board, grain along u. One tile = 0.6 m along x 0.6 m across.
const OAK = /* glsl */ `
uniform vec3 uTint;
void main(){
  vec2 p = vUv;
  float x = (p.y - .5) * .6;
  float wob = (pfbm(vec2(p.x * 3., p.y * 2.), vec2(3., 2.), 4) - .5) * .02;
  float r = sqrt(x * x + .0009) + sin(p.x * 6.2831853) * .006 + wob;
  float g = fract(r * 260.);
  float late = smoothstep(.45, .8, g) * (1. - smoothstep(.86, 1., g));
  float pore = smoothstep(.72, .9, pnoise(vec2(p.x * 40., p.y * 420.), vec2(40., 420.)));
  float tone = .92 + .16 * pfbm(vec2(p.x * 2., p.y * 5.), vec2(2., 5.), 3);
  vec3 col = mix(srgb(uTint), srgb(uTint * vec3(.72, .66, .6)), late * .7) * tone;
  col *= 1. - pore * .3;
  float h = .5 + .1 * late - .15 * pore;
  outColor = vec4(col, h);
}`;

// A braided wool rug seen from above: a continuous spiral braid of three strands (chevrons), muted bands.
const RUG = /* glsl */ `
vec3 ringCol(float k, float s){
  vec3 lin = srgb(vec3(.85, .81, .73));
  vec3 oat = srgb(vec3(.75, .70, .60));
  vec3 whe = srgb(vec3(.72, .64, .51));
  vec3 sto = srgb(vec3(.70, .67, .60));
  vec3 sag = srgb(vec3(.55, .60, .50));
  vec3 fst = srgb(vec3(.26, .34, .28));
  vec3 cla = srgb(vec3(.62, .46, .37));
  vec3 esp = srgb(vec3(.30, .23, .18));
  vec3 a = oat, b = lin, c = oat;
  if (k < 3.) { a = lin; b = oat; c = lin; }
  else if (k < 4.) { a = oat; b = sag; c = oat; }
  else if (k < 8.) { a = oat; b = whe; c = lin; }
  else if (k < 9.) { a = sag; b = fst; c = sag; }
  else if (k < 10.) { a = sag; b = oat; c = sag; }
  else if (k < 15.) { a = lin; b = oat; c = sto; }
  else if (k < 16.) { a = cla; b = oat; c = cla; }
  else if (k < 21.) { a = oat; b = lin; c = whe; }
  else if (k < 23.) { a = sag; b = sag; c = oat; }
  else if (k < 25.) { a = fst; b = sag; c = fst; }
  else if (k < 26.) { a = oat; b = lin; c = oat; }
  else { a = fst; b = esp; c = fst; }
  return s < .5 ? a : s < 1.5 ? b : c;
}
void main(){
  vec2 p = (vUv - .5) * 2.;
  float rr = length(p);
  float th = atan(p.y, p.x);
  float R = .62;
  float bw = .0212 / R;
  float t = rr / bw - th / 6.2831853;
  float k = floor(t);
  float s = fract(t);
  // How far along the one continuous braid this point is, in turns. It is the same on both sides of where the
  // spiral starts (th = +-pi), so nothing about the braid jumps there.
  float u = k + th / 6.2831853 + .5;
  // Loops are counted by length along the braid (pi * width * u^2 from the centre), so they stay evenly spaced
  // as the rings grow; a whole number of loops per ring would have to step somewhere and break the braid.
  float q = 3.14159265 * bw * R * u * u / .0135;
  float side = step(.5, s);
  float a = side > .5 ? (s - .5) * 2. : s * 2.;               // across this half, 0..1
  float ph = q + (side > .5 ? (1. - a) : a) * .75 + side * .5;  // slant one way on each half
  float f = fract(ph);
  float L = floor(ph);
  float lobe = pow(max(0., sin(3.14159 * f)), .55) * pow(max(0., sin(3.14159 * clamp(a, 0., 1.))), .45);
  float strand = mod(L * 2. + side, 3.);
  // A colour change is worked in one strand at a time, a little apart, and at a different spot on each ring
  // (never all at one straight line across the rug).
  float kc = floor(u - .5 + .3 * sin(u * 2.1) + strand * .06);
  vec3 col = ringCol(kc, strand);
  float fuzz = vnoise(p * 900.) * .6 + vnoise(p * 2300.) * .4;
  col *= .88 + .16 * lobe;
  col *= .94 + .1 * fuzz;
  col *= 1. - .35 * (1. - smoothstep(.0, .12, min(s, 1. - s)));
  col *= .95 + .05 * vnoise(p * 7.) + .05 * vnoise(vec2(u * 2.3, 5.));  // each stretch of braid a shade apart
  float h = lobe * .8 + fuzz * .2;
  h *= smoothstep(.0, .1, min(s, 1. - s)) * .6 + .4;
  if (rr > 1.) { col = srgb(vec3(.26, .34, .28)); h = .3; }
  outColor = vec4(col, h);
}`;

// Linen: a plain weave with slubs and flecks. One tile = 8 cm.
const LINEN = /* glsl */ `
uniform vec3 uTint;
void main(){
  vec2 p = vUv * 56.;
  vec2 i = floor(p), f = fract(p);
  float slubX = pnoise(vec2(i.y * 7.3, p.x * .25), vec2(392., 14.));
  float slubY = pnoise(vec2(i.x * 5.1, p.y * .25), vec2(280., 14.));
  float wx = 1. - abs(f.y - .5) * 2.; // weft thread profile (runs along x)
  float wy = 1. - abs(f.x - .5) * 2.;
  wx = pow(max(wx, 0.), .6 - .3 * slubX);
  wy = pow(max(wy, 0.), .6 - .3 * slubY);
  float over = mod(i.x + i.y, 2.);
  float h = mix(max(wx * .9, wy * .7), max(wx * .7, wy * .9), over);
  float tone = .92 + .1 * hash12(vec2(i.y, 3.)) * .7 + .1 * hash12(vec2(i.x, 9.)) * .5;
  float fleck = smoothstep(.93, .99, pnoise(p * .7, vec2(39.2)));
  vec3 col = srgb(uTint) * tone * (.86 + .14 * h);
  col = mix(col, col * .78, fleck * .6);
  outColor = vec4(col, h);
}`;

// Kraft paper and card: fibres. uTint sets the colour.
const PAPER = /* glsl */ `
uniform vec3 uTint;
void main(){
  vec2 p = vUv;
  float fib = pfbm(vec2(p.x * 60., p.y * 6.), vec2(60., 6.), 4) * .5 + pfbm(vec2(p.x * 7., p.y * 70.), vec2(7., 70.), 4) * .5;
  float blot = pfbm(p * 5., vec2(5.), 4);
  float speck = smoothstep(.86, .95, pnoise(p * 180., vec2(180.)));
  vec3 col = srgb(uTint) * (.9 + .16 * fib + .06 * blot) * (1. - .25 * speck);
  outColor = vec4(col, fib * .7 + blot * .3);
}`;

// Terracotta: mottled fired clay with chalky bloom.
const CLAY = /* glsl */ `
void main(){
  vec2 p = vUv;
  float m = pfbm(p * 6., vec2(6.), 5);
  float g = pfbm(p * 80., vec2(80.), 3);
  float bloom = smoothstep(.55, .8, pfbm(p * 3. + 4., vec2(3.), 5));
  vec3 col = mix(srgb(vec3(.70, .42, .29)), srgb(vec3(.78, .52, .38)), m);
  col = mix(col, srgb(vec3(.86, .80, .72)), bloom * .45);
  col *= .92 + .14 * g;
  outColor = vec4(col, g * .6 + m * .4);
}`;

const NORMAL = /* glsl */ `
uniform sampler2D uH;
uniform vec2 uTexel;
uniform float uStrength;
void main(){
  float l = texture(uH, vUv - vec2(uTexel.x, 0.)).a, r = texture(uH, vUv + vec2(uTexel.x, 0.)).a;
  float d = texture(uH, vUv - vec2(0., uTexel.y)).a, u = texture(uH, vUv + vec2(0., uTexel.y)).a;
  vec3 n = normalize(vec3((l - r) * uStrength, (d - u) * uStrength, 1.));
  outColor = vec4(n * .5 + .5, 1.);
}`;

export class Baker {
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(g, null);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    this.maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.targets = [];
  }

  material(frag, uniforms = {}) {
    return new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERT,
      fragmentShader: `precision highp float;\nin vec2 vUv;\nout vec4 outColor;\n${GLSL_NOISE}\n${frag}`,
      uniforms,
      depthTest: false,
      depthWrite: false,
    });
  }

  run(mat, w, h, srgb, wrap = THREE.RepeatWrapping) {
    const rt = new THREE.WebGLRenderTarget(w, h, {
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: wrap,
      wrapT: wrap,
      anisotropy: this.maxAniso,
      colorSpace: srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace,
    });
    const r = this.renderer;
    const prev = r.getRenderTarget();
    const prevAuto = r.autoClear;
    r.autoClear = false;
    this.quad.material = mat;
    r.setRenderTarget(rt);
    r.render(this.scene, this.cam);
    r.setRenderTarget(prev);
    r.autoClear = prevAuto;
    this.targets.push(rt);
    return rt;
  }

  // albedo (+height in alpha) and a normal map from that height
  make(frag, { w = 512, h = w, uniforms = {}, normal = 4, nw, nh, wrap } = {}) {
    const m = this.material(frag, uniforms);
    const rt = this.run(m, w, h, true, wrap);
    const out = { map: rt.texture };
    if (normal) {
      const nm = this.material(NORMAL, {
        uH: { value: rt.texture },
        uTexel: { value: new THREE.Vector2(1 / w, 1 / h) },
        uStrength: { value: normal },
      });
      out.normalMap = this.run(nm, nw || w, nh || h, false, wrap).texture;
      nm.dispose();
    }
    out.material = m;
    return out;
  }

  bakeAll() {
    const t = {};
    t.plaster = this.make(PLASTER, { w: 512, normal: 5 });
    const floor = this.make(FLOOR_SRC, { w: 1024, h: 1024, uniforms: { uMode: { value: 0 } }, normal: 6 });
    floor.material.uniforms.uMode.value = 1;
    floor.roughnessMap = this.run(floor.material, 512, 512, false).texture;
    t.floor = floor;
    t.oak = this.make(OAK, { w: 512, uniforms: { uTint: { value: new THREE.Vector3(0.76, 0.6, 0.43) } }, normal: 3 });
    t.oakDark = this.make(OAK, { w: 256, uniforms: { uTint: { value: new THREE.Vector3(0.42, 0.3, 0.21) } }, normal: 3 });
    t.rug = this.make(RUG, { w: 1024, normal: 7 });
    t.linen = this.make(LINEN, { w: 256, uniforms: { uTint: { value: new THREE.Vector3(0.9, 0.86, 0.79) } }, normal: 3 });
    t.kraft = this.make(PAPER, { w: 256, uniforms: { uTint: { value: new THREE.Vector3(0.7, 0.55, 0.38) } }, normal: 2 });
    t.card = this.make(PAPER, { w: 256, uniforms: { uTint: { value: new THREE.Vector3(0.93, 0.9, 0.84) } }, normal: 1.2 });
    t.clay = this.make(CLAY, { w: 256, normal: 2 });
    for (const k of Object.keys(t)) {
      t[k].material.dispose();
      delete t[k].material;
    }
    return t;
  }

  // frees the render target behind one baked texture (a surface that is no longer used)
  release(tex) {
    const i = this.targets.findIndex((rt) => rt.texture === tex);
    if (i < 0) return;
    this.targets[i].dispose();
    this.targets.splice(i, 1);
  }

  dispose() {
    for (const rt of this.targets) rt.dispose();
    this.targets = [];
  }
}
