// Things he does on his own when nobody is talking to him: reading a little storybook (turning the pages),
// a cup of tea, gazing out of the window, an afternoon doze, humming to himself, knitting a few rows of his
// scarf, polishing his spectacles. Each lasts from half a minute to a few minutes, they are rare, and any
// interaction (her voice, a touch, a new mode) ends the current one within half a second.
//
// Every pastime is a pose layer (targets scaled by an envelope u, like a long action) plus small props placed
// in bear space each frame from the posed paws. Props are built the first time they are needed.
import * as THREE from '../../../vendor/three/three.module.js';
import { DIM } from './body.js';
import { bake, makeSpectacles } from './props.js';
import { cloth } from './textures.js';
import { keys, win, bell, smooth, clamp, lerp, rnd, noise1 } from './util.js';

function arm(T, side, u, pose) {
  for (const k in pose) {
    const key = side + k;
    T[key] = lerp(T[key], pose[k], u);
  }
}

// name: [weight, min s, max s]
const KINDS = {
  read: [3, 45, 140],
  tea: [2.5, 35, 80],
  window: [2, 20, 45],
  doze: [1.5, 60, 180],
  hum: [1.5, 14, 30],
  knit: [2, 40, 110],
  polish: [1.5, 30, 34],
};
export const PASTIMES = Object.keys(KINDS);

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0);

export class Pastimes {
  constructor(bear) {
    this.bear = bear;
    this.group = new THREE.Group();
    this.group.name = 'pastime-props';
    bear.group.add(this.group);
    this.props = {};
    this.cur = null;
    this.next = rnd(45, 90);
    this.lastName = null;
    this.burst = null;
    this.win = new THREE.Vector3(-1, 0.3, 0.35);
  }

  get name() {
    return this.cur && this.cur.end == null ? this.cur.name : null;
  }
  get active() {
    return !!this.cur;
  }

  // Start one now (the lab, or the bear's own choice). len in seconds (optional).
  start(name, t, len) {
    if (!KINDS[name]) return false;
    if (this.cur) this.finish();
    const [, a, b] = KINDS[name];
    this.cur = { name, t0: t, len: len || rnd(a, b), end: null, fade: 0.45, d: { side: Math.random() < 0.5 ? -1 : 1 } };
    this.lastName = name;
    this.prop(name);
    return true;
  }

  // Ends the current one gracefully: quick (interaction) or slow (it simply ran its course).
  stop(t, quick = true) {
    if (this.cur && this.cur.end == null) {
      this.cur.end = t;
      this.cur.fade = quick ? 0.45 : 1.4;
      // remembered for a little while, so he can say what she caught him doing
      this.lastEndAt = t;
      this.lastRan = t - this.cur.t0;
    }
  }

  finish() {
    for (const k in this.props) this.props[k].group.visible = false;
    this.cur = null;
  }

  // His choice, by how lively he is (bear3d setEnergy, from energy.js): sleepy, he dozes off more and hums
  // less; bright, he hums and polishes more and hardly dozes. Never the same one twice running.
  pick() {
    const e = this.energy ?? 0.85;
    let sum = 0;
    const w = {};
    for (const [k, [wt]] of Object.entries(KINDS)) {
      w[k] = k === this.lastName ? 0 : k === 'doze' ? (e < 0.5 ? 3.5 : e < 0.75 ? 2 : 0.4) : (k === 'hum' || k === 'polish') && e > 0.9 ? wt * 1.4 : k === 'hum' && e < 0.5 ? wt * 0.5 : wt;
      sum += w[k];
    }
    let r = Math.random() * sum;
    for (const k in w) if ((r -= w[k]) <= 0) return k;
    return 'read';
  }

  // calm: he is idle and nobody has interacted for a while. Returns the envelope (0 when nothing runs).
  update(dt, t, T, S, calm) {
    this.burst = null;
    if (!this.cur) {
      if (calm && t > this.next) this.start(this.pick(), t);
      if (!this.cur) return 0;
    }
    const c = this.cur;
    if (!calm && c.end == null) this.stop(t, true);
    if (c.end == null && t - c.t0 > c.len) this.stop(t, false);
    const e = t - c.t0;
    const u = smooth(e / 1.4) * (c.end == null ? 1 : 1 - smooth((t - c.end) / c.fade));
    if (c.end != null && t - c.end >= c.fade) {
      this.finish();
      this.next = t + rnd(60, 180);
      return 0;
    }
    c.u = u;
    this[c.name](u, e, T, S, c.d, t);
    return u;
  }

  // --- the pastimes (u envelope, e seconds since start, d per-run state)
  read(u, e, T, S, d) {
    const pose = { Raise: -0.1, Fwd: 0.8, Elb: 0.35, ElbS: -0.55, WrP: -0.2, Twist: 0.55 };
    arm(T, 'l', u, pose);
    arm(T, 'r', u, pose);
    // turning a page every so often: the right paw lifts across, the leaf flips
    d.turnAt ??= rnd(7, 12);
    if (e > d.turnAt + 1.4) d.turnAt = e + rnd(9, 16);
    const tp = clamp((e - d.turnAt) / 1.4, 0, 1);
    d.leaf = tp;
    const lift = bell(tp);
    T.rFwd += 0.18 * lift * u;
    T.rElbS += -0.3 * lift * u;
    T.rWrR += -0.25 * lift * u;
    // reading along the lines
    const line = (e % 2.6) / 2.6;
    const row = Math.floor(e / 2.6) % 8;
    const sx = line < 0.88 ? -0.3 + 0.6 * (line / 0.88) : 0.3 - 0.6 * smooth((line - 0.88) / 0.12);
    let gx = tp > 0 && tp < 1 ? 0.25 : sx;
    let gy = 1.05 + row * 0.03;
    // now and then a peek up at her over the book
    d.peekAt ??= rnd(12, 20);
    if (e > d.peekAt + 2) d.peekAt = e + rnd(14, 26);
    const pk = S.lookOn ? win((e - d.peekAt) / 2, 0, 1, 0.15, 0.25) : 0;
    if (S.cam) {
      gx = lerp(gx, S.cam[0], pk);
      gy = lerp(gy, S.cam[1], pk);
    }
    T.gx = lerp(T.gx, gx, u);
    T.gy = lerp(T.gy, gy, u);
    T.headPitch += (0.2 - 0.12 * pk) * u;
    T.spinePitch += 0.04 * u;
    T.smile = lerp(T.smile, 0.45 + 0.35 * pk, u);
    // the story: a chuckle, a gasp or an "aww" now and then
    d.beatAt ??= rnd(14, 24);
    if (e > d.beatAt + 2) {
      d.beatAt = e + rnd(16, 30);
      d.beat = ['chuckle', 'gasp', 'aww'][Math.floor(Math.random() * 3)];
    }
    const b = d.beat ? win((e - d.beatAt) / 2, 0, 1, 0.15, 0.3) : 0;
    if (b > 0) {
      if (d.beat === 'chuckle') {
        const sh = Math.sin(e * Math.PI * 2 * 6) * b;
        T.chestY += Math.abs(sh) * 0.0014 * u;
        T.smile = lerp(T.smile, 1, b * u);
        T.lidB = Math.max(T.lidB, 0.55 * b * u);
        T.open = Math.max(T.open, 0.08 * Math.abs(sh) * u);
      } else if (d.beat === 'gasp') {
        T.browY += 0.6 * b * u;
        T.eye = Math.max(T.eye, 1 + 0.08 * b * u);
        T.open = Math.max(T.open, 0.25 * b * u);
        T.headPitch += -0.05 * b * u;
      } else {
        T.headRoll += 0.12 * b * u;
        T.lidB = Math.max(T.lidB, 0.45 * b * u);
        T.browTilt += 0.35 * b * u;
        T.smile = lerp(T.smile, 0.8, b * u);
      }
    }
  }

  tea(u, e, T, S, d) {
    const cupRest = { Raise: -0.08, Fwd: 0.85, Elb: 0.5, ElbS: -0.55, WrP: -0.1, Twist: 0.5 };
    const sipPose = { Raise: -0.2, Fwd: 1.28, Elb: 0.5, ElbS: -0.5, Twist: 0.5, WrP: 0.4 };
    arm(T, 'r', u, { Raise: -0.1, Fwd: 0.8, Elb: 0.4, ElbS: -0.5, WrP: -0.25, Twist: 0.55 });
    d.sipAt ??= rnd(3, 5);
    if (e > d.sipAt + 4.6) d.sipAt = e + rnd(7, 13);
    const sp = clamp((e - d.sipAt) / 4.6, 0, 1);
    const lift = keys(sp, [[0, 0], [0.22, 1], [0.6, 1], [0.82, 0], [1, 0]]);
    const drink = win(sp, 0.25, 0.58, 0.2, 0.25);
    const ahh = win(sp, 0.7, 1, 0.2, 0.4);
    d.lift = lift;
    d.drink = drink;
    arm(T, 'l', u, cupRest);
    arm(T, 'l', u * lift, sipPose);
    T.headPitch += (0.12 - 0.2 * drink) * u;
    T.lidTL = Math.max(T.lidTL, 0.75 * drink * u);
    T.lidTR = Math.max(T.lidTR, 0.75 * drink * u);
    T.smile = lerp(T.smile, 0.5 + 0.4 * ahh, u);
    T.lidB = Math.max(T.lidB, 0.45 * ahh * u);
    T.browY += 0.3 * ahh * u;
    T.chestY += 0.0015 * ahh * u;
    T.open = lerp(T.open, 0, drink * u);
    const gx = lerp(lerp(0.15, -0.1, lift), S.cam ? S.cam[0] : 0, ahh * 0.8);
    const gy = lerp(lerp(0.55, 0.25, lift), S.cam ? S.cam[1] : 0, ahh * 0.8);
    T.gx = lerp(T.gx, gx, u);
    T.gy = lerp(T.gy, gy, u);
  }

  window(u, e, T, S, d) {
    const w = this.win;
    const yaw = clamp(Math.atan2(w.x, w.z), -1.05, 1.05);
    const pitch = clamp(Math.atan2(-w.y, Math.hypot(w.x, w.z)), -0.5, 0.3);
    // a slow look, now and then a small sigh, the head resting a little to one side
    d.sighAt ??= rnd(8, 14);
    if (e > d.sighAt + 2.4) d.sighAt = e + rnd(11, 20);
    const sigh = bell((e - d.sighAt) / 2.4);
    T.gx = lerp(T.gx, yaw / 0.72 + noise1(e * 0.15, 9) * 0.08, u);
    T.gy = lerp(T.gy, pitch / 0.42 + noise1(e * 0.13, 8) * 0.06, u);
    T.spineYaw += yaw * 0.06 * u;
    T.headRoll += -Math.sign(yaw) * 0.08 * u;
    T.lidTL = Math.max(T.lidTL, (0.22 + 0.1 * sigh) * u);
    T.lidTR = Math.max(T.lidTR, (0.22 + 0.1 * sigh) * u);
    T.smile = lerp(T.smile, 0.5, u);
    T.chestY += 0.0022 * sigh * u;
    T.headPitch += 0.05 * sigh * u;
    T.browTilt += 0.15 * u;
    S.breathRate = lerp(S.breathRate || 0.27, 0.2, u);
    // a paw tucked under the chin
    const s = yaw < 0 ? 'r' : 'l';
    arm(T, s, u * 0.85, { Raise: -0.2, Fwd: 1.4, Elb: 0.55, ElbS: -0.45, Twist: 0.5, WrP: 0.6 });
  }

  doze(u, e, T, S, d) {
    const sink = smooth(e / 7);
    d.stirAt ??= rnd(35, 60);
    if (e > d.stirAt + 3) d.stirAt = e + rnd(40, 75);
    const stir = win((e - d.stirAt) / 3, 0, 1, 0.12, 0.5);
    const cyc = Math.sin(e * Math.PI * 2 * 0.16);
    T.headPitch += (0.16 + 0.16 * sink + 0.03 * cyc - 0.22 * stir) * u;
    T.headRoll += d.side * (0.1 + 0.06 * sink) * u;
    T.spinePitch += (0.04 + 0.03 * sink) * u;
    arm(T, 'l', u * 0.8, { Raise: 0.04, Fwd: 0.12, Elb: 0.12 });
    arm(T, 'r', u * 0.8, { Raise: 0.04, Fwd: 0.12, Elb: 0.12 });
    const shut = lerp(0.45, 1, smooth(e / 3.5)) * (1 - 0.55 * stir);
    T.lidTL = Math.max(T.lidTL, shut * u);
    T.lidTR = Math.max(T.lidTR, shut * u);
    T.smile = lerp(T.smile, 0.4, u);
    T.open = Math.max(T.open, 0.05 * Math.max(0, cyc) * sink * u);
    T.earL += 0.12 * u;
    T.earR += 0.12 * u;
    T.browY += -0.15 * u;
    T.gy = lerp(T.gy, 0.6, u);
    T.gx = lerp(T.gx, 0, u);
    S.breathRate = lerp(S.breathRate || 0.27, 0.16, u);
    S.noBlink = u > 0.5 && stir < 0.3;
    d.zT ??= 0;
    if (sink > 0.6 && stir < 0.1 && e - d.zT > 3.4) {
      d.zT = e;
      this.burst = 'z';
    }
  }

  hum(u, e, T, S, d) {
    const f = 0.55;
    const s = Math.sin(e * Math.PI * 2 * f);
    const s2 = Math.sin(e * Math.PI * 2 * f - 0.7);
    T.rootRoll += s * 0.03 * u;
    T.spineRoll += s * 0.035 * u;
    T.headRoll += s2 * 0.09 * u;
    T.headPitch += (Math.sin(e * Math.PI * 4 * f) * 0.025 - 0.03) * u;
    T.lidTL = Math.max(T.lidTL, 0.55 * u);
    T.lidTR = Math.max(T.lidTR, 0.55 * u);
    T.smile = lerp(T.smile, 0.75, u);
    T.wide = lerp(T.wide, 0.88, u);
    T.blush = Math.max(T.blush, 0.3 * u);
    // paws pat his knees in time, a foot taps
    const pat = Math.max(0, Math.sin(e * Math.PI * 2 * f * 2));
    arm(T, 'l', u, { Raise: 0.06, Fwd: 0.38 + 0.12 * pat * (s > 0 ? 1 : 0.3), Elb: 0.3 });
    arm(T, 'r', u, { Raise: 0.06, Fwd: 0.38 + 0.12 * pat * (s < 0 ? 1 : 0.3), Elb: 0.3 });
    T.rFoot += 0.25 * pat * u;
    T.gx = lerp(T.gx, 0.25 * s2, u);
    T.gy = lerp(T.gy, -0.1, u);
    d.noteT ??= 0;
    if (e - d.noteT > 2.6 && u > 0.8) {
      d.noteT = e;
      this.burst = 'note';
    }
  }

  knit(u, e, T, S, d) {
    d.lookAt ??= rnd(10, 16);
    if (e > d.lookAt + 2.8) d.lookAt = e + rnd(12, 20);
    const insp = win((e - d.lookAt) / 2.8, 0, 1, 0.2, 0.25);
    const ph = e * Math.PI * 2 * 1.05;
    const poke = Math.max(0, Math.sin(ph)) * (1 - insp);
    const wrap = Math.cos(ph) * (1 - insp);
    const pose = { Raise: -0.08, Fwd: 0.95 + 0.25 * insp, Elb: 0.45 + 0.2 * insp, ElbS: -0.62, WrP: -0.1, Twist: 0.5 };
    arm(T, 'l', u, pose);
    arm(T, 'r', u, pose);
    T.rElbS += -0.1 * poke * u;
    T.rFwd += 0.05 * wrap * u;
    T.rWrR += 0.2 * wrap * u;
    T.lElbS += 0.04 * poke * u;
    T.headPitch += (0.22 - 0.08 * insp) * u;
    T.headRoll += (-0.04 + 0.12 * insp * d.side) * u;
    T.gx = lerp(T.gx, 0.05 * Math.sin(ph), u);
    T.gy = lerp(T.gy, 0.75 - 0.2 * insp, u);
    T.smile = lerp(T.smile, 0.5 + 0.35 * insp, u);
    T.browY += 0.25 * insp * u;
    T.lidB = Math.max(T.lidB, 0.3 * insp * u);
    d.ph = ph;
    d.insp = insp;
  }

  polish(u, e, T, S, d) {
    // 0-1.5 specs in hand; polish; a huff on the lens (~5 s); polish; up to the light (~13 s); on (~16 s)
    const huff = win((e - 4.8) / 1.6, 0, 1, 0.25, 0.3);
    const light = win((e - 12.5) / 3, 0, 1, 0.2, 0.25);
    const on = smooth((e - 15.8) / 1.2);
    const rub = (1 - huff) * (1 - light) * (1 - on) * smooth((e - 1.2) / 0.8);
    const ph = e * Math.PI * 2 * 1.3;
    const hold = { Raise: -0.05, Fwd: 1.05, Elb: 0.6, ElbS: -0.45, WrP: -0.3, Twist: 0.45 };
    arm(T, 'r', u * (1 - on), hold);
    T.rFwd += (0.35 * huff + 0.55 * light) * u;
    T.rElb += (0.35 * huff - 0.3 * light) * u;
    T.rRaise += 0.25 * light * u;
    arm(T, 'r', u * on * bell(clamp((e - 15.8) / 1.6, 0, 1)), { Raise: -0.2, Fwd: 1.45, Elb: 0.5, ElbS: -0.45, Twist: 0.5, WrP: 0.6 });
    arm(T, 'l', u * (1 - on), { Raise: -0.08 + 0.04 * Math.cos(ph) * rub, Fwd: 1.0 + 0.07 * Math.sin(ph) * rub, Elb: 0.6, ElbS: -0.72 + 0.06 * Math.cos(ph) * rub, Twist: 0.4 });
    T.open = Math.max(T.open, 0.4 * huff * u);
    T.wide = lerp(T.wide, 0.78, huff * u);
    T.headPitch += (0.14 * (1 - light) * (1 - on) - 0.12 * light) * u;
    T.lidTR = Math.max(T.lidTR, 0.65 * light * u);
    T.browAsym += 0.5 * light * u;
    T.spec = Math.max(T.spec, on * u);
    T.smile = lerp(T.smile, 0.45 + 0.4 * on, u);
    T.lidB = Math.max(T.lidB, 0.35 * on * u);
    const gUp = light;
    T.gx = lerp(T.gx, lerp(0.1, 0.15, gUp), u * (1 - on));
    T.gy = lerp(T.gy, lerp(0.55, -0.2, gUp), u * (1 - on));
    if (on > 0 && S.cam) {
      T.gx = lerp(T.gx, S.cam[0], on * u * 0.8);
      T.gy = lerp(T.gy, S.cam[1], on * u * 0.8);
    }
    d.held = u * (1 - on) * smooth((e - 0.3) / 0.8);
    d.rub = rub;
  }

  // ------------------------------------------------------------------------------------------------ props
  prop(name) {
    if (this.props[name] || !BUILD[name]) return this.props[name];
    const p = BUILD[name]();
    p.group.visible = false;
    this.group.add(p.group);
    this.props[name] = p;
    return p;
  }

  setQuality(q) {
    for (const k in this.props) this.props[k].group.traverse((o) => o.isMesh && (o.castShadow = q !== 'low'));
  }

  // Place the props for the current pastime (after posing). P: Posed, bear: the Bear3D.
  place(P) {
    for (const k in this.props) this.props[k].group.visible = false;
    const c = this.cur;
    if (!c || !this.props[c.name]) return;
    const p = this.props[c.name];
    const s = smooth(clamp(c.u * 1.25, 0, 1));
    if (s < 0.02) return;
    p.group.visible = true;
    const b = this.bear;
    const gl = _a.copy(b.gripL).applyMatrix4(P.get('pwL'));
    const gr = _b.copy(b.gripR).applyMatrix4(P.get('pwR'));
    p.place(gl, gr, c.d, s, P, b);
  }

  dispose() {
    for (const k in this.props) {
      this.props[k].group.traverse((o) => {
        o.geometry?.dispose();
        if (o.material) {
          o.material.map?.dispose?.();
          o.material.dispose();
        }
      });
    }
    this.group.removeFromParent();
  }
}

// -------------------------------------------------------------------------------------------- prop models
function dataTex(w, h, fn) {
  const d = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = fn(x, y);
    const i = (y * w + x) * 4;
    d[i] = c[0];
    d[i + 1] = c[1];
    d[i + 2] = c[2];
    d[i + 3] = 255;
  }
  const t = new THREE.DataTexture(d, w, h);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

// A printed storybook spread: two pages of text lines, a small picture (a moon over hills) on the left.
function storyPages() {
  const W = 256, H = 176;
  let seed = 7;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const lineEnds = Array.from({ length: 40 }, () => 0.75 + r() * 0.25);
  return dataTex(W, H, (x, y0) => {
    const y = H - 1 - y0;
    let c = [243, 235, 218];
    const page = x < W / 2 ? 0 : 1;
    const px = x - page * (W / 2);
    // gutter shading
    const g = Math.min(Math.abs(x - W / 2) / 14, 1);
    const sh = 0.86 + 0.14 * g;
    if (px > 12 && px < 116) {
      const pic = page === 0 && y > 14 && y < 74 && px > 20 && px < 108;
      if (pic) {
        const u = (px - 20) / 88, v = (y - 14) / 60;
        c = [66, 88, 122];
        if ((u - 0.7) ** 2 + ((v - 0.3) * 0.68) ** 2 < 0.012) c = [238, 222, 160];
        const hill = 0.72 - 0.12 * Math.sin(u * 5.5) - 0.08 * Math.sin(u * 13 + 1);
        if (v > hill) c = [72, 104, 74];
        if (v > hill + 0.12) c = [52, 82, 58];
      } else {
        const top = page === 0 ? 84 : 18;
        const ly = y - top;
        const row = Math.floor(ly / 9);
        if (ly >= 0 && row < (page === 0 ? 9 : 16) && ly % 9 >= 3 && ly % 9 <= 5) {
          const end = 12 + 104 * lineEnds[(row + page * 17) % 40];
          const word = Math.sin(px * 0.9 + row * 3.1) > -0.75;
          if (px < end && word) c = [92, 82, 72];
        }
      }
    }
    return [c[0] * sh, c[1] * sh, c[2] * sh];
  });
}

const BUILD = {
  read() {
    const group = new THREE.Group();
    const book = new THREE.Group();
    const PW = 0.044, PH = 0.06;
    const cover = new THREE.MeshPhysicalMaterial({ color: new THREE.Color('#2e4a3d'), roughness: 0.7, sheen: 0.4, sheenColor: new THREE.Color('#6d8f7a') });
    const edge = new THREE.MeshStandardMaterial({ color: new THREE.Color('#efe5cf'), roughness: 0.9 });
    const tex = storyPages();
    const print = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, side: THREE.DoubleSide });
    for (const s of [-1, 1]) {
      const half = new THREE.Group();
      half.rotation.z = s * 0.2;
      const board = new THREE.Mesh(new THREE.BoxGeometry(PW + 0.003, 0.0018, PH + 0.004), cover);
      board.position.set(s * (PW / 2 + 0.001), -0.0034, 0);
      const block = new THREE.Mesh(new THREE.BoxGeometry(PW, 0.004, PH), edge);
      block.position.set(s * (PW / 2 + 0.0008), -0.0005, 0);
      const page = new THREE.Mesh(new THREE.PlaneGeometry(PW, PH), print);
      page.rotation.x = -Math.PI / 2;
      page.position.set(s * (PW / 2 + 0.0008), 0.0016, 0);
      const uv = page.geometry.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setX(i, s < 0 ? uv.getX(i) * 0.5 : 0.5 + uv.getX(i) * 0.5);
      half.add(board, block, page);
      book.add(half);
    }
    // spine
    const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, PH + 0.004, 10, 1, false, Math.PI / 2, Math.PI), cover);
    spine.rotation.x = Math.PI / 2;
    spine.position.y = -0.0035;
    book.add(spine);
    const baked = bake(book);
    // the leaf that turns: pivots on the spine, starts lying on the right page
    const leafPivot = new THREE.Group();
    const lg = new THREE.PlaneGeometry(PW, PH, 6, 1);
    lg.rotateX(-Math.PI / 2);
    lg.translate(PW / 2 + 0.0008, 0.0019, 0);
    const luv = lg.attributes.uv;
    for (let i = 0; i < luv.count; i++) luv.setX(i, 0.5 + luv.getX(i) * 0.5);
    const leaf = new THREE.Mesh(lg, print);
    leafPivot.add(leaf);
    const root = new THREE.Group();
    root.add(baked, leafPivot);
    group.add(root);
    group.traverse((o) => o.isMesh && (o.castShadow = true));
    const base = lg.attributes.position.array.slice();
    return {
      group,
      place(gl, gr, d, s, P, bear) {
        // between the paws, tilted up toward his eyes (and a little toward the room, so the pages show)
        const mid = _c.copy(gl).add(gr).multiplyScalar(0.5);
        const eyes = _d.set(0, 0.34, 0.06).applyMatrix4(P.get('head'));
        root.position.copy(mid).add(_x.set(0, 0.012, 0.012));
        const face = eyes.sub(root.position).normalize().add(_y.set(0, 0.55, 0.45)).normalize();
        _z.copy(gl).sub(gr);
        _z.y = 0;
        _z.normalize(); // across the spread, from his left page to his right page
        _x.crossVectors(_z, face).normalize(); // down the page, toward him
        _y.crossVectors(_x, _z).normalize(); // the page normal
        _m.makeBasis(_z, _y, _x);
        root.quaternion.setFromRotationMatrix(_m);
        root.scale.setScalar(s * 1.3);
        // the leaf flips over with a little curl
        const tp = d.leaf || 0;
        const a = 0.2 + (Math.PI - 0.4) * smooth(tp);
        leafPivot.rotation.z = a;
        const pa = lg.attributes.position.array;
        const curl = Math.sin(Math.PI * tp) * 0.35;
        for (let i = 0; i < pa.length; i += 3) {
          const x = base[i];
          const k = x / (PW + 0.0008);
          pa[i] = x * Math.cos(curl * k * k);
          pa[i + 1] = base[i + 1] + x * Math.sin(curl * k * k);
        }
        lg.attributes.position.needsUpdate = true;
        leaf.visible = tp > 0 && tp < 1;
      },
    };
  },

  tea() {
    const group = new THREE.Group();
    const porcelain = new THREE.MeshPhysicalMaterial({ color: new THREE.Color('#f5f0e6'), roughness: 0.22, clearcoat: 0.8, clearcoatRoughness: 0.12 });
    const gold = new THREE.MeshStandardMaterial({ color: new THREE.Color('#d4ae5c'), metalness: 1, roughness: 0.3 });
    const blue = new THREE.MeshStandardMaterial({ color: new THREE.Color('#41608f'), roughness: 0.35 });
    const teaM = new THREE.MeshPhysicalMaterial({ color: new THREE.Color('#5a2e14'), roughness: 0.08, clearcoat: 1 });
    const v = (pts) => pts.map(([x, y]) => new THREE.Vector2(x, y));
    // cup (origin at its foot)
    const cup = new THREE.Group();
    cup.add(new THREE.Mesh(new THREE.LatheGeometry(v([[0, 0], [0.0095, 0], [0.0102, 0.0018], [0.0125, 0.007], [0.0148, 0.015], [0.0154, 0.0198], [0.0151, 0.0203], [0.0142, 0.0198], [0.0137, 0.015], [0.0115, 0.007], [0.0085, 0.0028], [0, 0.0028]]), 28), porcelain));
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.01525, 0.00045, 6, 40), gold);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.0201;
    const band = new THREE.Mesh(new THREE.LatheGeometry(v([[0.01305, 0.0105], [0.0145, 0.0158]]), 28), blue);
    const tea = new THREE.Mesh(new THREE.CircleGeometry(0.0136, 24), teaM);
    tea.rotation.x = -Math.PI / 2;
    tea.position.y = 0.0168;
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.0048, 0.0013, 8, 18, Math.PI * 1.25), porcelain);
    handle.position.set(-0.0158, 0.0115, 0);
    handle.rotation.z = Math.PI * 0.38;
    cup.add(rim, band, tea, handle);
    const cupB = bake(cup);
    // saucer (origin at its centre, base)
    const saucer = new THREE.Group();
    saucer.add(new THREE.Mesh(new THREE.LatheGeometry(v([[0, 0], [0.012, 0], [0.0135, 0.0012], [0.022, 0.0032], [0.0262, 0.0058], [0.0258, 0.0064], [0.021, 0.0043], [0.0128, 0.0024], [0, 0.0024]]), 32), porcelain));
    const srim = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.0004, 6, 48), gold);
    srim.rotation.x = Math.PI / 2;
    srim.position.y = 0.0062;
    saucer.add(srim);
    const saucerB = bake(saucer);
    group.add(cupB, saucerB);
    group.traverse((o) => o.isMesh && (o.castShadow = true));
    return {
      group,
      place(gl, gr, d, s, P) {
        // the saucer flat in his left paw (screen right), the cup on it or lifted to his mouth in the other
        saucerB.position.copy(gr).add(_c.set(-0.016, 0.004, 0.012));
        saucerB.rotation.set(0, 0, 0);
        saucerB.scale.setScalar(s);
        const lift = d.lift || 0;
        const onSaucer = _c.copy(saucerB.position).add(_d.set(0, 0.0024, 0));
        const inPaw = _d.copy(gl).add(_x.set(0.014, 0.002, 0.024));
        cupB.position.copy(onSaucer).lerp(inPaw, smooth(lift));
        cupB.rotation.set(-0.95 * (d.drink || 0), -0.6, 0.55 * (d.drink || 0), 'YXZ');
        cupB.scale.setScalar(s);
      },
    };
  },

  knit() {
    const group = new THREE.Group();
    const wood = new THREE.MeshPhysicalMaterial({ color: new THREE.Color('#c9a26b'), roughness: 0.45, clearcoat: 0.5 });
    const mkNeedle = () => {
      const g = new THREE.Group();
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0011, 0.0011, 0.07, 8), wood);
      shaft.position.y = 0.035;
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.0011, 0.004, 8), wood);
      tip.position.y = 0.072;
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.0024, 10, 8), wood);
      g.add(shaft, tip, knob);
      return bake(g);
    };
    const nL = mkNeedle(), nR = mkNeedle();
    const t = cloth('rib', '#2f5b45', '#2f5b45');
    const yarn = new THREE.MeshPhysicalMaterial({ map: t.map, normalMap: t.normalMap, normalScale: new THREE.Vector2(1.2, 1.2), roughness: 0.92, sheen: 0.3, sheenColor: new THREE.Color('#8f9a88'), side: THREE.DoubleSide });
    const sg = new THREE.PlaneGeometry(0.046, 0.04, 4, 4);
    sg.translate(0, -0.02, 0);
    const sp = sg.attributes.position;
    for (let i = 0; i < sp.count; i++) sp.setZ(i, 0.002 * Math.sin(sp.getX(i) * 140) + 0.004 * (sp.getY(i) / -0.04) ** 2);
    sg.computeVertexNormals();
    const swatch = new THREE.Mesh(sg, yarn);
    const ballMat = new THREE.MeshPhysicalMaterial({ map: cloth('cable', '#2f5b45', '#2f5b45').map, roughness: 0.95, sheen: 0.3, sheenColor: new THREE.Color('#8f9a88') });
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.017, 20, 14), ballMat);
    const strandMat = new THREE.MeshStandardMaterial({ color: new THREE.Color('#2f5b45'), roughness: 0.9 });
    const strand = new THREE.Mesh(new THREE.CylinderGeometry(0.0006, 0.0006, 1, 5, 1, true), strandMat);
    group.add(nL, nR, swatch, ball, strand);
    group.traverse((o) => o.isMesh && (o.castShadow = true));
    const needle = (n, from, to, s) => {
      const dir = _x.copy(to).sub(from).normalize();
      n.quaternion.setFromUnitVectors(_up, dir);
      n.position.copy(from).addScaledVector(dir, -0.012);
      n.scale.setScalar(s);
    };
    return {
      group,
      place(gl, gr, d, s, P) {
        const mid = _c.copy(gl).add(gr).multiplyScalar(0.5);
        const tipL = _d.copy(mid).add(_y.set(0.008, 0.038, 0.022));
        needle(nL, gl, tipL, s);
        const tipR = _z.copy(mid).add(_y.set(-0.008, 0.036, 0.026 + 0.004 * Math.sin(d.ph || 0)));
        needle(nR, gr, tipR, s);
        // the work hangs from the left needle, facing out
        const a = _y.copy(tipL).sub(gl).normalize();
        const hang = _x.copy(gl).addScaledVector(a, 0.04);
        swatch.position.copy(hang);
        _z.set(0, 0.25, 1).normalize();
        const yv = _d.crossVectors(_z, a).normalize().negate();
        if (yv.y < 0) yv.negate();
        const zv = _c.crossVectors(a, yv).normalize();
        _m.makeBasis(a, yv, zv);
        swatch.quaternion.setFromRotationMatrix(_m);
        swatch.scale.setScalar(s * (0.85 + 0.15 * Math.min(1, (d.ph || 0) / 400)));
        // the ball of yarn on the floor by his side, a strand up to the work
        ball.position.set(0.155, 0.017, 0.11);
        ball.rotation.y = (d.ph || 0) * 0.01;
        ball.scale.setScalar(s);
        const from = _c.set(0.152, 0.03, 0.108);
        const to = _d.copy(hang).add(_x.set(0, -0.022, 0.004));
        const dv = _z.copy(to).sub(from);
        const L = dv.length();
        strand.position.copy(from).addScaledVector(dv, 0.5);
        strand.quaternion.setFromUnitVectors(_up, dv.normalize());
        strand.scale.set(s, L, s);
      },
    };
  },

  polish() {
    const group = new THREE.Group();
    const specs = makeSpectacles(DIM.eye, [0, DIM.eye[1] - 0.0015, DIM.eye[2] + 0.017]);
    const cg = new THREE.PlaneGeometry(0.034, 0.034, 6, 6);
    const cp = cg.attributes.position;
    for (let i = 0; i < cp.count; i++) {
      const x = cp.getX(i), y = cp.getY(i);
      cp.setZ(i, 0.004 * Math.sin(x * 180 + y * 90) - 0.012 * (x * x + y * y) * 40);
    }
    cg.computeVertexNormals();
    const clothM = new THREE.MeshPhysicalMaterial({ color: new THREE.Color('#e4d2a2'), roughness: 0.95, sheen: 0.6, sheenColor: new THREE.Color('#fff2cf'), side: THREE.DoubleSide });
    const rag = new THREE.Mesh(cg, clothM);
    group.add(specs, rag);
    group.traverse((o) => o.isMesh && (o.castShadow = true));
    return {
      group,
      place(gl, gr, d, s, P) {
        const h = d.held || 0;
        specs.visible = h > 0.02;
        // spectacles held up in his left paw (screen right), lenses toward him
        specs.position.copy(gr).add(_c.set(-0.03, 0.03, 0.012));
        specs.rotation.set(-0.3, 0.45, 0.1);
        specs.scale.setScalar(Math.max(0.001, h));
        rag.position.copy(gl).add(_c.set(0.008, 0.006, 0.01));
        rag.rotation.set(-0.6, 0.4, 0.3);
        rag.scale.setScalar(s * smooth(h * 2));
        rag.visible = h > 0.02;
      },
    };
  },
};
