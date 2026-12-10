// What you see through the window: one shader on a plane just behind the glass. It traces the view ray out
// into an imaginary world (sky gradient, sun or moon, stars, drifting clouds, a far ridge, rooftops and trees,
// a garden hedge), then adds the weather (rain streaks, snow, fog, lightning) and what sits on the glass
// itself (droplets that run and refract, frost in the corners of the panes).
import { THREE } from './util.js';
import { GLSL_NOISE } from './bake.js';

const VERT = /* glsl */ `
varying vec3 vW;
void main(){
  vec4 w = modelMatrix * vec4(position, 1.);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uTop, uHor, uGlow, uSunCol;
uniform vec3 uSunDir; uniform float uSunDisc;
uniform vec3 uMoonDir; uniform float uMoon, uStars;
uniform float uCloud; uniform vec3 uCloudLit, uCloudShade;
uniform float uRain, uSnow, uFog, uFlash, uFrost, uWet, uLit, uSnowCap, uBolt;
uniform vec3 uFogCol, uNear, uFar, uReflect;
uniform vec4 uOpen;
uniform float uMeet;
varying vec3 vW;

float fbm1(float x){ return fbm(vec2(x, 0.37), 4); }

vec3 sceneColor(vec3 rd, out float cloudOut){
  float az = atan(rd.x, -rd.z);
  float e = rd.y;
  // --- sky
  float t = smoothstep(-.02, .18, e);
  vec3 col = mix(uHor, uTop, pow(t, .75));
  float mu = dot(rd, uSunDir);
  col += uGlow * (pow(max(mu, 0.), 5.) * .45 + pow(max(mu, 0.), 60.) * 1.4);
  // stars
  float starA = 0.;
  if (uStars > .01) {
    vec2 sp = vec2(az, e) * 260.;
    vec2 si = floor(sp);
    float sh = hash12(si);
    vec2 so = hash22(si + 3.) * .7 + .15;
    float sd = length(fract(sp) - so);
    float tw = .65 + .35 * sin(uTime * (1.5 + sh * 3.) + sh * 40.);
    starA = smoothstep(.16, .0, sd) * smoothstep(.965, 1., sh) * tw * 3.5;
    vec2 sp2 = vec2(az, e) * 520.;
    float sh2 = hash12(floor(sp2) + 9.);
    starA += smoothstep(.12, .0, length(fract(sp2) - .5)) * smoothstep(.985, 1., sh2) * 1.2;
    starA *= uStars * smoothstep(.0, .06, e);
  }
  // moon
  float moonA = 0.;
  if (uMoon > .01) {
    float mm = dot(rd, uMoonDir);
    float mr = sqrt(max(0., 2. * (1. - mm)));
    vec3 rt = normalize(cross(uMoonDir, vec3(0., 1., 0.)));
    vec3 up = cross(rt, uMoonDir);
    vec2 ml = vec2(dot(rd, rt), dot(rd, up)) / .0125;
    float disc = smoothstep(1., .9, length(ml));
    float maria = fbm(ml * 1.6 + 3., 4);
    float lit = smoothstep(-.35, .25, ml.x * .5 + ml.y * .2 + .3); // a fat waxing gibbous
    vec3 mc = vec3(1., .97, .9) * (.75 + .25 * smoothstep(.62, .4, maria)) * mix(.06, 1., lit);
    col = mix(col, mc * 5. * uMoon, disc * uMoon);
    col += vec3(.75, .8, 1.) * exp(-mr * 45.) * .6 * uMoon;
    moonA = disc;
  }
  col += vec3(1., .97, .9) * starA * (1. - moonA);
  // sun disc (low sun at dawn and dusk)
  float disc = smoothstep(.99955, .99985, mu) * uSunDisc;
  // --- clouds on a plane above
  float dens = 0.;
  if (e > 0.) {
    float tc = 1. / max(e, .012);
    vec2 cp = rd.xz * tc * .35 + vec2(uTime * .018, uTime * .006);
    float n = fbm(cp, 6);
    float th = mix(.78, .3, uCloud);
    dens = smoothstep(th, th + .22, n);
    float n2 = fbm(cp + uSunDir.xz * .25, 4);
    float lit = clamp((n - n2) * 4. + .55, 0., 1.);
    vec3 cc = mix(uCloudShade, uCloudLit, lit);
    cc += uGlow * pow(max(mu, 0.), 8.) * (1. - dens) * 1.5; // silver lining
    dens *= smoothstep(.0, .05, e);
    col = mix(col, cc, dens);
    col = mix(col, uCloudShade, smoothstep(.72, 1., uCloud) * .85);
  } else {
    col = mix(col, uCloudShade, smoothstep(.72, 1., uCloud) * .85);
  }
  col += uSunCol * disc * 22. * (1. - dens);
  cloudOut = dens;
  // lightning: the whole sky flares, and sometimes a bolt
  col += vec3(.8, .86, 1.) * uFlash * (2.2 + 3. * dens);
  if (uFlash > .05) {
    float bx = uBolt + (fbm1(e * 38. + uBolt * 50.) - .5) * .05 + (fbm1(e * 140. + 3.) - .5) * .012;
    float bolt = smoothstep(.0016, .0, abs(az - bx)) * step(.0, e) * step(e, .13);
    col += vec3(.9, .93, 1.) * bolt * uFlash * 18.;
  }
  // --- far ridge
  float hf = .024 + .02 * fbm1(az * 5. + 1.3);
  float hazeFar = .55 + .3 * uFog;
  if (e < hf) col = mix(uFar, uHor, hazeFar);
  // --- rooftops and trees
  float cw = .045;
  float ci = floor(az / cw);
  float cf = fract(az / cw);
  float hh = hash11(ci * 1.37 + 4.);
  float house = step(.42, hh);
  float inset = .1 + .12 * hash11(ci + 11.);
  float inH = step(inset, cf) * step(cf, 1. - inset) * house;
  float tx = (cf - inset) / (1. - 2. * inset);
  float wallTop = .006 + .012 * hash11(ci + 7.);
  float roofH = .008 + .012 * hash11(ci + 3.);
  float hip = hash11(ci + 21.);
  float roof = wallTop + roofH * (hip > .5 ? (1. - abs(tx * 2. - 1.)) : min(1., (1. - abs(tx * 2. - 1.)) * 2.5));
  float chx = .2 + .6 * hash11(ci + 5.);
  float chim = step(abs(tx - chx), .05) * (wallTop + roofH * .8 + .006);
  float hTop = inH * max(roof, chim);
  float tree = .006 + .03 * pow(fbm1(az * 55. + 7.), 1.6) * (.55 + .45 * sin(az * 9. + 1.));
  tree *= 1. - inH * .9;
  float mid = max(hTop, tree);
  if (e < mid) {
    bool isRoof = hTop > tree && e > wallTop;
    bool isWall = hTop > tree && e <= wallTop;
    vec3 mc = mix(uNear, uHor, .42 + .35 * uFog);
    if (isRoof) {
      mc = mix(uNear * 1.25, uHor, .38 + .35 * uFog);
      mc = mix(mc, mix(vec3(.85, .88, .92), uHor, .3) * (.6 + .4 * length(uHor)), uSnowCap * smoothstep(wallTop, wallTop + .004, e) * .85);
    }
    if (isWall) {
      mc = mix(uNear * 1.5 + .01, uHor, .32 + .35 * uFog);
      // lit windows at night: small warm rectangles in the facades
      vec2 wg = vec2(tx * 4., e / max(wallTop, .001) * 2.);
      vec2 wi = floor(wg);
      vec2 wf = fract(wg);
      float on = step(.45, hash12(wi + ci * 13.)) * step(.2, wf.x) * step(wf.x, .7) * step(.25, wf.y) * step(wf.y, .75);
      mc += vec3(1., .72, .38) * on * uLit * 1.6;
    }
    if (!isRoof && !isWall) mc *= .85 + .3 * fbm(vec2(az * 700., e * 700.), 3);
    col = mc;
  }
  // --- the garden hedge right outside
  float hedge = -.012 + .006 * fbm1(az * 90.) + .003 * sin(az * 300.);
  if (e < hedge) {
    vec3 hc = uNear * (.55 + .5 * fbm(vec2(az * 900., e * 900.), 3));
    hc = mix(hc, vec3(.8, .83, .88) * length(uHor) * .7, uSnowCap * .7);
    col = mix(hc, uHor, .15 + .45 * uFog);
  }
  // --- fog
  float fogAmt = uFog * (.55 + .45 * (1. - smoothstep(.0, .2, e)));
  col = mix(col, uFogCol, fogAmt);
  return col;
}

float rainLayer(vec2 g, float t, float sc, float sp, float len){
  vec2 p = g * vec2(sc, sc * .12);
  p.x += p.y * .9;
  float c = floor(p.x);
  float r = hash11(c * 1.7 + sc);
  float y = p.y + t * sp * (.8 + .4 * r) + r * 13.;
  float f = fract(y);
  float seg = smoothstep(.0, .04, f) * smoothstep(len, len * .3, f);
  float lx = abs(fract(p.x) - .5 - (r - .5) * .5);
  return seg * smoothstep(.09, .0, lx) * step(.35, r);
}

float snowLayer(vec2 g, float t, float sc, float sp, float sz, float seed){
  vec2 p = g * sc;
  p.y += t * sp;
  p.x += sin(t * .7 + p.y * .9 + seed) * .35;
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 o = hash22(i + seed) * .6 + .2;
  float on = step(.3, hash12(i + seed + 3.));
  return on * smoothstep(sz, sz * .25, length(f - o));
}

void main(){
  vec3 rd = normalize(vW - cameraPosition);
  vec2 g = vW.xy;
  float t = uTime;
  // ---------------- droplets on the glass (they refract the world behind them)
  vec2 off = vec2(0.);
  float dm = 0.;
  float hl = 0.;
  #if QUALITY > 0
  if (uWet > .01) {
    // still beads
    for (int L = 0; L < 2; L++) {
      float sc = L == 0 ? 36. : 80.;
      vec2 p = g * sc + float(L) * 7.;
      vec2 i = floor(p), f = fract(p);
      vec2 o = hash22(i) * .6 + .2;
      float r = (L == 0 ? .16 : .2) + .2 * hash12(i + 5.);
      float on = step(1. - uWet * (L == 0 ? .5 : .65), hash12(i + 2.));
      vec2 d = (f - o) / r;
      float l = dot(d, d);
      float m = on * smoothstep(1., .75, l);
      off += d * m * (L == 0 ? .035 : .018);
      dm = max(dm, m);
      hl += on * smoothstep(.25, .0, length(d - vec2(-.35, .4))) * m;
    }
    // running drops with little trails
    float cs = 18.;
    float ci = floor(g.x * cs);
    float cr = hash11(ci * 3.1 + 1.);
    if (cr > .35) {
      float h = uOpen.w - uOpen.y;
      float spd = (.05 + .12 * hash11(ci + 4.)) * h;
      float jerk = t + .25 * sin(t * 1.7 + cr * 30.) + .15 * sin(t * 3.1 + cr * 11.);
      float py = uOpen.w - mod(cr * 37. * h + jerk * spd, h * 1.25);
      float px = (ci + .5 + (cr - .5) * .5) / cs + sin(g.y * 45. + cr * 6.) * .0018;
      vec2 d = vec2((g.x - px) / .0046, (g.y - py) / .006);
      d.y = d.y < 0. ? d.y : d.y * .7;
      float m = smoothstep(1., .7, dot(d, d)) * uWet;
      off += d * m * .03;
      dm = max(dm, m);
      hl += smoothstep(.3, .0, length(d - vec2(-.3, .45))) * m;
      float above = g.y - py;
      float trail = step(0., above) * smoothstep(.12 * h, 0., above) * smoothstep(.0018, .0006, abs(g.x - px));
      float bead = smoothstep(.35, .0, abs(fract(above * 80. + cr) - .5) * 2. - .3) * trail;
      dm = max(dm, bead * .6 * uWet);
      off += vec2(0., .006) * bead * uWet;
    }
  }
  #endif
  vec3 rd2 = normalize(rd + vec3(-off, 0.) * 1.2);
  float cl;
  vec3 col = sceneColor(rd2, cl);
  // ---------------- rain and snow outside
  if (uRain > .01) {
    float rs = rainLayer(g, t, 70., 9., .5) * .7 + rainLayer(g + 3.1, t, 130., 13., .4) * .5;
    #if QUALITY > 1
    rs += rainLayer(g + 7.7, t, 260., 17., .35) * .35;
    #endif
    col = mix(col, mix(col, vec3(.85, .88, .92) * (.25 + length(uHor) * .6), .6), rs * uRain);
  }
  if (uSnow > .01) {
    float sn = snowLayer(g, t, 22., .55, .11, 1.) + snowLayer(g, t, 40., .8, .09, 7.) * .8;
    #if QUALITY > 1
    sn += snowLayer(g, t, 75., 1.1, .07, 13.) * .6;
    #endif
    col = mix(col, vec3(.95, .96, 1.) * (.35 + length(uHor) * .55), clamp(sn, 0., 1.) * uSnow);
  }
  // ---------------- on the glass: droplets, frost, reflections
  col *= 1. - dm * .25;
  col += hl * (.25 + length(uHor) * .35) * uWet;
  if (uFrost > .01) {
    vec2 lp = (g - uOpen.xy) / (uOpen.zw - uOpen.xy);
    float my = (uMeet - uOpen.y) / (uOpen.w - uOpen.y);
    float px = fract(lp.x * 3.);
    float py = lp.y < my ? fract(lp.y / my * 2.) : fract((lp.y - my) / (1. - my) * 2.);
    vec2 e2 = min(vec2(px, py), 1. - vec2(px, py));
    float n = fbm(g * 60., 4);
    float corner = length(e2 * vec2(1., 1.25)) - (n - .5) * .25;
    float edge = min(e2.x, e2.y) * 2.2 - (n - .5) * .15;
    float m = 1. - smoothstep(.06, .32, min(corner, edge + .08));
    m *= .6 + .4 * smoothstep(.0, .5, 1. - lp.y); // more at the bottom
    float veins = 1. - abs(fbm(g * 240., 4) * 2. - 1.);
    veins = smoothstep(.7, .98, veins);
    float fr = m * (.55 + .45 * veins) * uFrost;
    col = mix(col, vec3(.86, .9, .96) * (.12 + length(col) * .7 + length(uHor) * .2), fr * .85);
  }
  col += uReflect * (.6 + .4 * smoothstep(.0, .2, rd.y));
  gl_FragColor = vec4(col * .93, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function makeSkyMaterial(quality = 2) {
  const u = (v) => ({ value: v });
  return new THREE.ShaderMaterial({
    defines: { QUALITY: quality },
    uniforms: {
      uTime: u(0),
      uTop: u(new THREE.Color()),
      uHor: u(new THREE.Color()),
      uGlow: u(new THREE.Color()),
      uSunCol: u(new THREE.Color()),
      uSunDir: u(new THREE.Vector3(0, 0.1, -1)),
      uSunDisc: u(0),
      uMoonDir: u(new THREE.Vector3(-0.1, 0.11, -1).normalize()),
      uMoon: u(0),
      uStars: u(0),
      uCloud: u(0.2),
      uCloudLit: u(new THREE.Color()),
      uCloudShade: u(new THREE.Color()),
      uRain: u(0),
      uSnow: u(0),
      uFog: u(0),
      uFlash: u(0),
      uFrost: u(0),
      uWet: u(0),
      uLit: u(0),
      uSnowCap: u(0),
      uBolt: u(-0.2),
      uFogCol: u(new THREE.Color()),
      uNear: u(new THREE.Color()),
      uFar: u(new THREE.Color()),
      uReflect: u(new THREE.Color(0, 0, 0)),
      uOpen: u(new THREE.Vector4()),
      uMeet: u(1),
    },
    vertexShader: VERT,
    fragmentShader: `${GLSL_NOISE}\n${FRAG}`,
    toneMapped: true,
  });
}
