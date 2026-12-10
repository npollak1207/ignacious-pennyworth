// Light you can see: the shafts of sun (or moon) that come through the panes, striped by the glazing bars,
// and dust motes that drift through the room and only sparkle where the light catches them.
import { THREE, rng } from './util.js';
import { L } from './arch.js';

const PANE = /* glsl */ `
uniform vec3 uLd;      // direction the light travels (into the room)
uniform vec4 uGX;      // glass left/right (x) and bar half width, softness
uniform vec4 uGY;      // lower glass y0,y1, upper glass y0,y1
uniform float uGlassZ;
// project a room point back along the light onto the glass; returns (paneMask, distance travelled)
vec2 paneAt(vec3 p){
  float c = (p.z - uGlassZ) / uLd.z;
  vec3 q = p - uLd * c;
  float w = uGX.z, s = uGX.w;
  float m = smoothstep(uGX.x - s, uGX.x + s, q.x) * smoothstep(uGX.y + s, uGX.y - s, q.x);
  float inLow = smoothstep(uGY.x - s, uGY.x + s, q.y) * smoothstep(uGY.y + s, uGY.y - s, q.y);
  float inUp = smoothstep(uGY.z - s, uGY.z + s, q.y) * smoothstep(uGY.w + s, uGY.w - s, q.y);
  m *= max(inLow, inUp);
  float gw = (uGX.y - uGX.x) / 3.;
  float bx = min(abs(q.x - uGX.x - gw), abs(q.x - uGX.x - 2. * gw));
  m *= smoothstep(w - s, w + s, bx);
  float my = q.y < (uGY.y + uGY.z) * .5 ? (uGY.x + uGY.y) * .5 : (uGY.z + uGY.w) * .5;
  m *= smoothstep(w - s, w + s, abs(q.y - my));
  return vec2(m * step(0., c), c);
}
`;

const SHAFT_V = /* glsl */ `
varying vec3 vW;
void main(){ vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;

const SHAFT_F = /* glsl */ `
uniform vec3 uCol;
uniform float uI, uTime;
uniform vec4 uBox; // x0,x1 of the opening, y0,y1
uniform vec4 uHole; // where the bear sits (centre, radius): the haze thins around and behind him
varying vec3 vW;
${PANE}
float h3(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float n3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }
void main(){
  vec3 ro = cameraPosition;
  vec3 rd = normalize(vW - ro);
  // exit from the light prism: walls of the projected opening, the floor, a maximum depth
  float tEx = 2.6;
  // q(t) = e + rd t - uLd * c(t), c(t) = (e.z + rd.z t - G) / uLd.z
  vec3 dq = rd - uLd * (rd.z / uLd.z);
  vec3 e = vW;
  vec3 q0 = e - uLd * ((e.z - uGlassZ) / uLd.z);
  if (abs(dq.x) > 1e-5) { float t1 = (uBox.x - q0.x) / dq.x, t2 = (uBox.y - q0.x) / dq.x; tEx = min(tEx, max(t1, t2)); }
  if (abs(dq.y) > 1e-5) { float t1 = (uBox.z - q0.y) / dq.y, t2 = (uBox.w - q0.y) / dq.y; tEx = min(tEx, max(t1, t2)); }
  if (rd.y < 0.) tEx = min(tEx, -e.y / rd.y);
  tEx = max(tEx, 0.);
  float acc = 0.;
  float jit = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  for (int i = 0; i < STEPS; i++) {
    float t = (float(i) + jit) / float(STEPS) * tEx;
    vec3 p = e + rd * t;
    vec2 pc = paneAt(p);
    float dens = .55 + .45 * n3(p * 6. + vec3(0., uTime * .05, uTime * .03));
    // the bear and the space behind him (a capsule running back toward the wall) stay clear of haze
    vec3 ha = uHole.xyz, hb = uHole.xyz + vec3(0., -.1, -1.35);
    vec3 pa = p - ha, ba = hb - ha;
    float hd = length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0., 1.));
    dens *= mix(.15, 1., smoothstep(uHole.w * .8, uHole.w * 2.2, hd));
    acc += pc.x * dens * exp(-pc.y * .32) * smoothstep(0., .25, p.y + .05);
  }
  acc *= tEx / float(STEPS);
  float mu = dot(rd, -uLd);
  float phase = .35 + 1.4 * pow(max(mu, 0.), 6.);
  vec3 col = uCol * acc * uI * phase;
  gl_FragColor = vec4(col, 1.);
}`;

const DUST_V = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime, uPix, uI, uAmb;
varying float vA;
${PANE}
void main(){
  vec3 p = position;
  float t = uTime * (.6 + aSeed.w * .6);
  p += vec3(sin(t * .13 + aSeed.x * 6.28) * .09 + sin(t * .37 + aSeed.y * 9.) * .025,
            sin(t * .11 + aSeed.y * 6.28) * .06 + sin(t * .29 + aSeed.z * 7.) * .02,
            sin(t * .09 + aSeed.z * 6.28) * .08 + sin(t * .41 + aSeed.x * 5.) * .02);
  vec2 pc = paneAt(p);
  float tw = .55 + .45 * sin(uTime * (2. + aSeed.w * 4.) + aSeed.x * 40.);
  vA = (pc.x * exp(-pc.y * .2) * uI + uAmb) * tw;
  vec4 mv = viewMatrix * vec4(p, 1.);
  gl_PointSize = uPix * (.0016 + .0016 * aSeed.w) / -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

const DUST_F = /* glsl */ `
uniform vec3 uCol;
varying float vA;
void main(){
  vec2 c = gl_PointCoord - .5;
  float a = smoothstep(.5, .0, length(c));
  gl_FragColor = vec4(uCol * a * a * vA, 1.);
}`;

export class Atmosphere {
  constructor(room) {
    this.room = room;
    this.group = new THREE.Group();
    this.group.name = 'atmosphere';
    const { X0, X1, Y0, Y1, GLASS, MEET } = L;
    const gx0 = X0 + 0.072;
    const gx1 = X1 - 0.072;
    this.ld = new THREE.Vector3(0.4, -0.5, 0.7).normalize();
    const shared = {
      uLd: { value: this.ld },
      uGX: { value: new THREE.Vector4(gx0, gx1, 0.0085, 0.004) },
      uGY: { value: new THREE.Vector4(Y0 + 0.075, MEET - 0.014, MEET + 0.016, Y1 - 0.075) },
      uGlassZ: { value: GLASS },
      uTime: { value: 0 },
    };
    this.shared = shared;

    // the prism the light fills: the opening swept along the light direction
    const geo = new THREE.BufferGeometry();
    this.corners = [
      [X0, Y0],
      [X1, Y0],
      [X1, Y1],
      [X0, Y1],
    ];
    const pos = new Float32Array(8 * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    // near quad 0-3 (on the glass), far quad 4-7; faces wound outward
    geo.setIndex([0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7, 4, 5, 6, 4, 6, 7, 0, 3, 2, 0, 2, 1]);
    this.shaftMat = new THREE.ShaderMaterial({
      defines: { STEPS: 7 },
      uniforms: { ...shared, uCol: { value: new THREE.Color() }, uI: { value: 0 }, uBox: { value: new THREE.Vector4(X0, X1, Y0, Y1) }, uHole: { value: new THREE.Vector4(0, 0.2, 0.03, 0.25) } },
      vertexShader: SHAFT_V,
      fragmentShader: SHAFT_F,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide,
    });
    this.shaft = new THREE.Mesh(geo, this.shaftMat);
    this.shaft.frustumCulled = false;
    this.shaft.renderOrder = 5;
    this.shaft.name = 'shafts';
    this.group.add(this.shaft);
    this.updatePrism();

    // dust
    const N = 420;
    const R = rng(5);
    const dp = new Float32Array(N * 3);
    const ds = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) {
      dp[i * 3] = -1.1 + R() * 2.0;
      dp[i * 3 + 1] = 0.05 + R() * 1.25;
      dp[i * 3 + 2] = -1.35 + R() * 1.9;
      ds[i * 4] = R();
      ds[i * 4 + 1] = R();
      ds[i * 4 + 2] = R();
      ds[i * 4 + 3] = R();
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(dp, 3));
    dg.setAttribute('aSeed', new THREE.BufferAttribute(ds, 4));
    this.dustMat = new THREE.ShaderMaterial({
      uniforms: { ...shared, uCol: { value: new THREE.Color() }, uI: { value: 0 }, uAmb: { value: 0.02 }, uPix: { value: 1000 } },
      vertexShader: DUST_V,
      fragmentShader: DUST_F,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.dust = new THREE.Points(dg, this.dustMat);
    this.dust.frustumCulled = false;
    this.dust.renderOrder = 6;
    this.dust.name = 'dust';
    this.dustN = N;
    this.group.add(this.dust);
  }

  updatePrism() {
    const pos = this.shaft.geometry.attributes.position;
    const z = L.GLASS;
    const ld = this.ld;
    for (let i = 0; i < 4; i++) {
      const [x, y] = this.corners[i];
      pos.setXYZ(i, x, y, z);
      pos.setXYZ(i + 4, x + ld.x * 6, y + ld.y * 6, z + ld.z * 6);
    }
    pos.needsUpdate = true;
  }

  setQuality(q) {
    this.shaftMat.defines.STEPS = q === 'high' ? 7 : 4;
    this.shaftMat.needsUpdate = true;
    this.shaft.visible = q !== 'low';
    this.dust.geometry.setDrawRange(0, q === 'high' ? this.dustN : q === 'medium' ? Math.floor(this.dustN * 0.45) : 0);
    this.dust.visible = q !== 'low';
  }

  update(dt, time) {
    const room = this.room;
    const sd = room.sunDir;
    if (sd) {
      const nx = -sd.x;
      const ny = -sd.y;
      const nz = -sd.z;
      if (Math.abs(nx - this.ld.x) + Math.abs(ny - this.ld.y) + Math.abs(nz - this.ld.z) > 1e-4) {
        this.ld.set(nx, ny, nz);
        this.updatePrism();
      }
    }
    const sun = room.lights.sun;
    const shaft = room.shaftAmount();
    this.shared.uTime.value = time;
    this.shaftMat.uniforms.uI.value = shaft * sun.intensity * 0.024;
    this.shaftMat.uniforms.uCol.value.copy(sun.color);
    this.dustMat.uniforms.uI.value = shaft * Math.min(1.2, sun.intensity * 0.5);
    this.dustMat.uniforms.uCol.value.copy(sun.color);
    this.dustMat.uniforms.uAmb.value = 0.015 + room.lights.lamp.intensity * 0.004;
    const st = room.stage;
    if (st) this.dustMat.uniforms.uPix.value = (st.renderer.getPixelRatio() * st.size.y) / 0.61;
    this.shaft.visible = room.quality !== 'low' && shaft > 0.01;
    this.dust.visible = room.quality !== 'low';
  }

  dispose() {
    this.shaft.geometry.dispose();
    this.dust.geometry.dispose();
    this.shaftMat.dispose();
    this.dustMat.dispose();
  }
}
