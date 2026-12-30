// Things that come and go when she redecorates (rugs, furniture, his teacup, a visiting robin) dissolve in and
// out instead of popping. While it fades, each mesh wears a twin of its own material that throws away a growing
// share of its pixels (world-space noise rising from the floor, with a faint warm edge). Both the twins and the
// ordinary materials are compiled off the main thread before a fade starts (compileAsync), and every mesh goes
// back to its ordinary material when the fade ends, so the steady state draws nothing slower and no program that
// already exists is ever recompiled.
import { THREE } from './util.js';

const FRAG = /* glsl */ `
uniform float uShow;
varying vec3 vFadeW;
float fadeH(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float fadeNoise(vec3 p){
  vec3 q = p * 46.;
  vec3 i = floor(q), f = fract(q);
  f = f * f * (3. - 2. * f);
  float n = mix(mix(mix(fadeH(i), fadeH(i + vec3(1., 0., 0.)), f.x), mix(fadeH(i + vec3(0., 1., 0.)), fadeH(i + vec3(1., 1., 0.)), f.x), f.y),
                mix(mix(fadeH(i + vec3(0., 0., 1.)), fadeH(i + vec3(1., 0., 1.)), f.x), mix(fadeH(i + vec3(0., 1., 1.)), fadeH(i + vec3(1., 1., 1.)), f.x), f.y), f.z);
  n = n * .8 + fadeH(floor(p * 900.)) * .2;
  // things gather from the floor up
  return clamp(mix(n, clamp(p.y * 1.6, 0., 1.), .35), .01, .99);
}`;

// Adds the dissolve to a material, after the patches of `base` (the material it is a twin of).
function dissolve(mat, u, base) {
  const prev = base.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(base, sh, r);
    sh.uniforms.uShow = u;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vFadeW;').replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      {
        vec4 fw = vec4(transformed, 1.);
        #ifdef USE_INSTANCING
          fw = instanceMatrix * fw;
        #endif
        vFadeW = (modelMatrix * fw).xyz;
      }`,
    );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG}`)
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        float fadeN = fadeNoise(vFadeW);
        if (fadeN > uShow) discard;
        float fadeEdge = (1. - smoothstep(0., .07, uShow - fadeN)) * step(uShow, .995);`,
      )
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1., .76, .45) * fadeEdge * .5;');
  };
  const prevKey = base.customProgramCacheKey.bind(base);
  mat.customProgramCacheKey = () => `${prevKey()}|dissolve`;
  return mat;
}

const smooth = (v) => v * v * (3 - 2 * v);

// Fades one object (a group of meshes) in and out. update() costs nothing when nothing is happening.
export class Fader {
  constructor(obj, { stage, dur = 1.1 } = {}) {
    this.obj = obj;
    this.stage = stage;
    this.dur = dur;
    this.u = { value: 1 };
    this.v = obj.visible ? 1 : 0;
    this.target = this.v;
    this.state = 'steady';
    this.meshes = [];
    this.ticket = 0;
    this.proxy = null;
    obj.traverse((o) => {
      if (!o.isMesh || !o.material || o.material.visible === false) return;
      o.userData.steady = o.material;
      o.userData.cast ??= o.castShadow;
      this.meshes.push(o);
    });
  }

  get shown() {
    return this.target > 0.5;
  }

  twinOf(m) {
    if (!m.userData.twin) {
      const s = m.userData.steady;
      // clone() deep-copies userData through JSON; the twin shares it instead (patch uniforms: time, sway...)
      const ud = s.userData;
      s.userData = {};
      const t = s.clone();
      s.userData = ud;
      t.userData = ud;
      m.userData.twin = dissolve(t, this.u, s);
    }
    return m.userData.twin;
  }

  wear(fading) {
    for (const m of this.meshes) m.material = fading ? this.twinOf(m) : m.userData.steady;
  }

  // Both versions of every material, compiled without blocking (resolves at once when they already exist).
  prepare() {
    const r = this.stage.renderer;
    if (!this.proxy) {
      this.proxy = new THREE.Group();
      for (const m of this.meshes) {
        for (const mat of [m.userData.steady, this.twinOf(m)]) {
          // (clone() would copy userData through JSON: the materials kept there, textures and all)
          const ud = m.userData;
          m.userData = {};
          const p = m.clone(false);
          m.userData = ud;
          p.material = mat;
          this.proxy.add(p);
        }
      }
    }
    if (!r.compileAsync) return Promise.resolve();
    try {
      return r.compileAsync(this.proxy, this.stage.camera, this.stage.scene).catch(() => {});
    } catch {
      return Promise.resolve();
    }
  }

  // on: show or hide. instant: no fade (start-up, or nothing to see).
  show(on, { instant = false } = {}) {
    const target = on ? 1 : 0;
    if (target === this.target && !instant) return;
    this.target = target;
    const ticket = ++this.ticket;
    if (instant || !this.stage?.renderer) {
      this.v = target;
      this.u.value = target;
      this.wear(false);
      this.obj.visible = on;
      this.setCast(on);
      this.state = 'steady';
      return;
    }
    if (this.state === 'fading') return; // already on the move: it just turns round
    if (!this.obj.visible && target === 0) {
      this.v = 0;
      this.state = 'steady';
      return;
    }
    this.state = 'compiling';
    this.prepare().then(() => {
      if (ticket !== this.ticket) return;
      if (!this.obj.visible && this.target === 0) {
        this.state = 'steady';
        return;
      }
      this.wear(true);
      this.u.value = smooth(this.v);
      this.obj.visible = true;
      this.state = 'fading';
    });
  }

  setCast(on) {
    for (const m of this.meshes) m.castShadow = on && m.userData.cast && m.userData.castOK !== false;
  }

  update(dt) {
    if (this.state !== 'fading') return;
    const step = dt / this.dur;
    this.v = this.target > this.v ? Math.min(this.target, this.v + step) : Math.max(this.target, this.v - step);
    this.u.value = smooth(this.v);
    this.setCast(this.v > 0.55);
    if (this.v === this.target) {
      this.state = 'steady';
      this.wear(false);
      this.obj.visible = this.target > 0;
      this.setCast(this.target > 0);
    }
  }

  dispose() {
    for (const m of this.meshes) {
      m.userData.twin?.dispose();
      m.userData.twin = null;
    }
    this.proxy = null;
  }
}
