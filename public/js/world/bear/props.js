// Things the bear wears and holds: the knitted scarf (a collar roll on the chest plus two tails simulated as
// verlet chains that drape over his tummy and swing as he moves), round brass spectacles, a fountain pen and a
// little notebook for building, a wooden mallet for hammering, and the flannel nightcap whose tip flops with
// a pompom on the end. Dynamic meshes are rebuilt in place each frame (no allocations).
import * as THREE from '../../../vendor/three/three.module.js';
import { mergeGeometries } from '../../../vendor/three/addons/utils/BufferGeometryUtils.js';
import { cloth } from './textures.js';
import { clamp, smooth } from './util.js';

const _m = new THREE.Matrix4();
const _v = new THREE.Vector3();

// Merge a little model's meshes into one mesh per material (fewer draw calls); keeps the group's own transform.
export function bake(group) {
  group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const byMat = new Map();
  const old = [];
  group.traverse((o) => {
    if (!o.isMesh) return;
    old.push(o);
    const g = o.geometry.index ? o.geometry.clone() : o.geometry.clone();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.applyMatrix4(_m.multiplyMatrices(inv, o.matrixWorld));
    const key = o.material;
    if (!byMat.has(key)) byMat.set(key, { list: [], cast: false, order: 0 });
    const e = byMat.get(key);
    e.list.push(g.index ? g : g.toNonIndexed());
    e.cast ||= o.castShadow;
    e.order = Math.max(e.order, o.renderOrder);
  });
  const out = new THREE.Group();
  out.name = group.name;
  out.position.copy(group.position);
  out.quaternion.copy(group.quaternion);
  out.scale.copy(group.scale);
  for (const [mat, e] of byMat) {
    const idx = e.list.every((g) => g.index);
    const geo = mergeGeometries(idx ? e.list : e.list.map((g) => (g.index ? g.toNonIndexed() : g)));
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = e.cast;
    m.renderOrder = e.order;
    out.add(m);
  }
  for (const o of old) o.geometry.dispose();
  return out;
}

// Posed transform of a bone in the bear group's space: M = groupInverse * boneWorld * boneInverse(bind).
export class Posed {
  constructor(bear) {
    this.bear = bear;
    this.inv = new THREE.Matrix4();
    this.m = {};
    this.mi = {};
  }
  begin() {
    this.bear.group.updateMatrixWorld(true);
    this.inv.copy(this.bear.group.matrixWorld).invert();
    for (const k in this.m) this.compute(k);
  }
  compute(name) {
    const sk = this.bear.skeleton;
    const i = this.bear.body.skel.index[name];
    const M = (this.m[name] ||= new THREE.Matrix4());
    M.multiplyMatrices(this.inv, sk.bones[i].matrixWorld).multiply(sk.boneInverses[i]);
    (this.mi[name] ||= new THREE.Matrix4()).copy(M).invert();
    return M;
  }
  get(name) {
    return this.m[name] || this.compute(name);
  }
}

// ---------------------------------------------------------------------------------------------------------
// Knit material: neutral knit shading in the textures, colour from vertex colours (so stripes stay crisp).
export function knitMaterial(pattern = 'rib', c1 = '#ffffff', c2 = '#ffffff') {
  const t = cloth(pattern, c1, c2);
  return new THREE.MeshPhysicalMaterial({
    map: t.map,
    normalMap: t.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    vertexColors: true,
    roughness: 0.92,
    sheen: 0.3,
    sheenRoughness: 0.6,
    sheenColor: new THREE.Color('#8f9a88'),
  });
}

// ---------------------------------------------------------------------------------------------------------
// Scarf
const COLLAR = { y: 0.251, rx: 0.081, rz: 0.069, z0: 0.006, hh: 0.0195, ht: 0.0165, knot: 0.5 };

export class Scarf {
  // opts: { color, stripe, pattern, c2, bell }
  constructor(bear, opts = {}) {
    this.bear = bear;
    const color = new THREE.Color(opts.color || '#2f5b45');
    const stripe = new THREE.Color(opts.stripe || '#e6d8bd');
    this.pattern = opts.pattern || 'rib';
    const patterned = !['rib', 'plain', 'cable'].includes(this.pattern);
    this.mat = patterned ? knitMaterial(this.pattern, opts.color || '#2f5b45', opts.c2 || '#e6d8bd') : knitMaterial(this.pattern === 'plain' ? 'plain' : this.pattern);
    const base = patterned ? new THREE.Color(1, 1, 1) : color;
    const stripeC = patterned ? new THREE.Color(1, 1, 1) : stripe;
    this.group = new THREE.Group();
    this.group.name = 'scarf';
    // collar roll, in chest-bone space
    const chestW = bear.body.skel.world.chest;
    this.collar = new THREE.Mesh(collarGeometry(base, chestW), this.mat);
    this.collar.castShadow = this.collar.receiveShadow = true;
    bear.bones.chest.add(this.collar);
    // tails, simulated in group space
    this.tails = [
      new Tail({ len: 0.165, width: 0.036, n: 11, side: 0.009, color: base, stripe: stripeC, stripes: !patterned, phase: 0 }),
      new Tail({ len: 0.128, width: 0.033, n: 9, side: -0.01, color: base, stripe: stripeC, stripes: !patterned, phase: 1 }),
    ];
    this.tailMesh = new THREE.Mesh(Tail.geometry(this.tails), this.mat);
    this.tailMesh.castShadow = this.tailMesh.receiveShadow = true;
    this.tailMesh.frustumCulled = false;
    this.group.add(this.tailMesh);
    bear.group.add(this.group);
    // the knot's rest point (bind space) and the hanging direction
    const a = COLLAR.knot;
    this.knot = new THREE.Vector3(Math.sin(a) * (COLLAR.rx + 0.004), COLLAR.y - 0.012, COLLAR.z0 + Math.cos(a) * (COLLAR.rz + 0.01));
    this.bell = null;
    if (opts.bell) {
      this.bell = makeBell(opts.bellColor);
      this.bell.position.set(this.knot.x - chestW[0], this.knot.y - 0.016 - chestW[1], this.knot.z + 0.012 - chestW[2]);
      bear.bones.chest.add(this.bell);
    }
    this.colliders = makeColliders();
    this.reset = true;
  }
  update(dt, P) {
    const M = P.get('chest');
    for (const t of this.tails) {
      t.step(dt, M, this.knot, this.colliders, P, this.reset);
      t.normals(this.colliders, P);
    }
    this.reset = false;
    Tail.write(this.tails, this.tailMesh.geometry);
    if (this.bell) {
      // a little pendulum hanging from the knot, swung by how the knot accelerates
      if (!this.pend) this.pend = new Pendulum();
      const b = this.bell;
      this.pend.step(dt, this.tails[0].vel);
      b.rotation.z = this.pend.z;
      b.rotation.x = this.pend.x;
    }
  }
  setVisible(on) {
    this.group.visible = on;
    this.collar.visible = on;
    if (this.bell) this.bell.visible = on;
  }
  dispose() {
    this.collar.removeFromParent();
    this.group.removeFromParent();
    this.bell?.removeFromParent();
    this.collar.geometry.dispose();
    this.tailMesh.geometry.dispose();
    this.mat.dispose();
  }
}

function collarGeometry(color, origin) {
  const C = COLLAR;
  const NA = 72, NT = 14;
  const pos = [], nrm = [], uv = [], col = [], idx = [];
  for (let i = 0; i <= NA; i++) {
    const f = i / NA;
    const a = f * Math.PI * 2;
    const knot = Math.exp(-(((((a - C.knot + Math.PI) % (Math.PI * 2)) - Math.PI) / 0.32) ** 2));
    const rx = C.rx, rz = C.rz;
    const cx = Math.sin(a) * rx, cz = C.z0 + Math.cos(a) * rz;
    const cy = C.y - 0.005 * Math.cos(a) - 0.004 * knot;
    // outward radial (ellipse normal in XZ)
    let ox = Math.sin(a) / rx, oz = Math.cos(a) / rz;
    const ol = Math.hypot(ox, oz);
    ox /= ol;
    oz /= ol;
    for (let j = 0; j <= NT; j++) {
      const th = (j / NT) * Math.PI * 2;
      // a wrapped, slightly twisted roll: lumps where the wraps overlap, fatter at the knot
      const lump = 1 + 0.1 * Math.sin(a * 3 + th) + 0.06 * Math.sin(a * 7 - th * 2);
      const ht = C.ht * (1 + knot * 0.55) * lump;
      const hh = C.hh * (1 + knot * 0.25) * (1 + 0.05 * Math.sin(a * 5));
      const ct = Math.cos(th), st = Math.sin(th);
      const px = cx + ox * ct * ht, py = cy + st * hh, pz = cz + oz * ct * ht;
      pos.push(px - origin[0], py - origin[1], pz - origin[2]);
      const nx = ox * ct / ht, ny = st / hh, nz = oz * ct / ht;
      const nl = Math.hypot(nx, ny, nz);
      nrm.push(nx / nl, ny / nl, nz / nl);
      uv.push((j / NT) * 2, f * 14);
      col.push(color.r, color.g, color.b);
    }
  }
  for (let i = 0; i < NA; i++) {
    for (let j = 0; j < NT; j++) {
      const a = i * (NT + 1) + j, b = a + NT + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

// Body colliders in bind space (ellipsoids on bones), inflated for the fur.
function makeColliders() {
  const F = 0.008;
  return [
    { bone: 'spine', c: [0, 0.094, 0.01], r: [0.098 + F, 0.096 + F, 0.09 + F] },
    { bone: 'chest', c: [0, 0.178, -0.006], r: [0.069 + F, 0.076 + F, 0.062 + F] },
    { bone: 'legL', c: [-0.066, 0.054, 0.06], r: [0.05, 0.048, 0.07] },
    { bone: 'legR', c: [0.066, 0.054, 0.06], r: [0.05, 0.048, 0.07] },
  ];
}

const ROW_SUB = 3;
// scarf tail physics: step size (s), swing damping relative to the knot, air drag and fur friction (per second)
const TAIL_H = 1 / 120;
const TAIL_DAMP = 7;
const TAIL_AIR = 0.8;
const TAIL_RUB = 16;

// A small bell (or tassel) hanging from a point that moves: swung by that point's acceleration, damped,
// settling in about a second. step(dt, vel) takes the anchor's velocity in metres per second.
export class Pendulum {
  constructor({ hz = 2.2, zeta = 0.22, gain = 9, max = 0.55 } = {}) {
    this.w = Math.PI * 2 * hz;
    this.zeta = zeta;
    this.gain = gain;
    this.max = max;
    this.x = this.z = this.vx = this.vz = 0;
    this.pv = null;
  }
  step(dt, vel) {
    dt = Math.min(Math.max(dt, 0.001), 0.1);
    if (!this.pv) this.pv = vel.clone();
    const acx = clamp((vel.x - this.pv.x) / dt, -30, 30), acz = clamp((vel.z - this.pv.z) / dt, -30, 30);
    this.pv.copy(vel);
    const steps = Math.min(8, Math.max(1, Math.round(dt * 120)));
    const h = dt / steps, w = this.w, c = 2 * this.zeta * w;
    for (let s = 0; s < steps; s++) {
      // pushed sideways it swings the other way (rotation.z is roll, rotation.x is pitch)
      this.vz += (-w * w * this.z - c * this.vz - acx * this.gain * 0.1) * h;
      this.vx += (-w * w * this.x - c * this.vx + acz * this.gain * 0.1) * h;
      this.z = clamp(this.z + this.vz * h, -this.max, this.max);
      this.x = clamp(this.x + this.vx * h, -this.max, this.max);
    }
  }
}

class Tail {
  constructor({ len, width, n, side, color, stripe, stripes, phase }) {
    this.len = len;
    this.w = width;
    this.n = n;
    this.seg = len / n;
    this.side = side;
    this.phase = phase;
    this.p = new Float32Array((n + 1) * 3);
    this.q = new Float32Array((n + 1) * 3); // previous
    this.nrm = new Float32Array((n + 1) * 3);
    this.swing = new THREE.Vector3();
    this.prevAnchor = new THREE.Vector3();
    // row parameters along the length, with duplicated rows at stripe edges for crisp colour changes
    const edges = stripes ? [0.7, 0.76, 0.83, 0.89] : [];
    const rows = [];
    const R = n * ROW_SUB;
    for (let i = 0; i <= R; i++) rows.push([i / R, 0]);
    for (const e of edges) rows.push([e, -1], [e, 1]);
    rows.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    this.rows = rows.map(([s, d]) => {
      const mid = d === 0 ? s : s + d * 0.0001;
      let isStripe = false;
      for (let k = 0; k < edges.length; k += 2) if (mid > edges[k] && mid < edges[k + 1]) isStripe = true;
      return { s, c: isStripe ? stripe : color };
    });
    this.color = color;
    this.fringe = 6;
  }
  // cross-section: rounded rectangle, 12 points
  static sect() {
    const out = [];
    const k = 12;
    for (let i = 0; i < k; i++) {
      const a = (i / k) * Math.PI * 2;
      const c = Math.cos(a), s = Math.sin(a);
      // superellipse
      const ex = Math.sign(c) * Math.pow(Math.abs(c), 0.35), ey = Math.sign(s) * Math.pow(Math.abs(s), 0.6);
      out.push([ex, ey, c, s]);
    }
    return out;
  }
  static geometry(tails) {
    const S = Tail.SECT.length;
    let nv = 0, idx = [];
    for (const t of tails) {
      t.vStart = nv;
      const rows = t.rows.length;
      for (let r = 0; r < rows - 1; r++) {
        for (let k = 0; k < S; k++) {
          const a = nv + r * S + k, b = nv + r * S + ((k + 1) % S), c = a + S, d = b + S;
          idx.push(a, b, c, b, d, c);
        }
      }
      nv += rows * S;
      // end cap (fan)
      t.capStart = nv;
      for (let k = 1; k < S - 1; k++) idx.push(nv - S, nv - S + k + 1, nv - S + k);
      // fringe: thin 4-sided strands, 3 rings each
      t.fStart = nv;
      for (let f = 0; f < t.fringe; f++) {
        const b0 = nv + f * 12;
        for (let r = 0; r < 2; r++) {
          for (let k = 0; k < 4; k++) {
            const a = b0 + r * 4 + k, b = b0 + r * 4 + ((k + 1) % 4), c = a + 4, d = b + 4;
            idx.push(a, b, c, b, d, c);
          }
        }
      }
      nv += t.fringe * 12;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const uv = new Float32Array(nv * 2);
    const col = new Float32Array(nv * 3);
    for (const t of tails) {
      t.rows.forEach((row, r) => {
        for (let k = 0; k < S; k++) {
          const v = t.vStart + r * S + k;
          uv[v * 2] = (k / S) * 2.2;
          uv[v * 2 + 1] = row.s * t.len * 95;
          col[v * 3] = row.c.r;
          col[v * 3 + 1] = row.c.g;
          col[v * 3 + 2] = row.c.b;
        }
      });
      for (let v = t.fStart; v < t.fStart + t.fringe * 12; v++) {
        uv[v * 2] = 0.1;
        uv[v * 2 + 1] = (v % 12) * 0.2;
        col[v * 3] = t.color.r * 0.9;
        col[v * 3 + 1] = t.color.g * 0.9;
        col[v * 3 + 2] = t.color.b * 0.9;
      }
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(idx);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.2, 0.05), 0.4);
    return g;
  }
  // The tail is stepped in small fixed steps (about 1/120 s) whatever the frame rate, so it moves the same at
  // 30, 60 or 120 frames a second. A knitted scarf is heavy and lies on his tummy: its swing is damped relative
  // to the knot (so it rides along with his body rather than flinging about), a little air drag on top, and
  // points resting on his fur are slowed further by friction.
  step(dt, M, knot, colliders, P, reset) {
    _v.copy(knot);
    _v.x += this.side;
    _v.applyMatrix4(M);
    const ax = _v.x, ay = _v.y, az = _v.z;
    const d0 = TMP_DIR.set(this.side * 0.6, -1, 0.42).normalize().transformDirection(M);
    if (reset || !this.contact) {
      this.contact = new Float32Array(this.n + 1);
      const n = this.n, p = this.p, q = this.q, seg = this.seg;
      for (let i = 0; i <= n; i++) {
        p[i * 3] = q[i * 3] = ax + d0.x * seg * i;
        p[i * 3 + 1] = q[i * 3 + 1] = ay + d0.y * seg * i;
        p[i * 3 + 2] = q[i * 3 + 2] = az + d0.z * seg * i;
      }
      this.prevAnchor.set(ax, ay, az);
      this.vel = this.vel || new THREE.Vector3();
      this.vel.set(0, 0, 0);
      this.hPrev = TAIL_H;
      // let it fall and settle before it is first seen, so it starts draped over his tummy
      for (let s = 0; s < 150; s++) this.sub(TAIL_H, ax, ay, az, 0, 0, 0, d0, colliders, P);
    }
    dt = Math.min(Math.max(dt, 0.001), 0.1);
    const steps = Math.min(8, Math.max(1, Math.round(dt / TAIL_H)));
    const h = dt / steps;
    const px = this.prevAnchor.x, py = this.prevAnchor.y, pz = this.prevAnchor.z;
    const sx = (ax - px) / steps, sy = (ay - py) / steps, sz = (az - pz) / steps;
    for (let s = 1; s <= steps; s++) this.sub(h, px + sx * s, py + sy * s, pz + sz * s, sx, sy, sz, d0, colliders, P);
    this.vel.set((ax - px) / dt, (ay - py) / dt, (az - pz) / dt);
    this.swing.set(ax - px, ay - py, az - pz);
    this.prevAnchor.set(ax, ay, az);
  }

  // one small step: (ax, ay, az) is the knot now and (dx, dy, dz) how far it moved during this step
  sub(h, ax, ay, az, dx, dy, dz, d0, colliders, P) {
    const n = this.n, p = this.p, q = this.q, seg = this.seg, contact = this.contact;
    const g = -9.8 * h * h;
    const tc = h / this.hPrev; // time-corrected verlet when the step size changes between frames
    this.hPrev = h;
    const kRel = Math.exp(-TAIL_DAMP * h), kAir = Math.exp(-TAIL_AIR * h), kRub = Math.exp(-TAIL_RUB * h);
    for (let i = 2; i <= n; i++) {
      const k = i * 3;
      const kr = contact[i] ? kRel * kRub : kRel;
      // velocity this step, split into the knot's own motion and the swing relative to it
      const vx = (p[k] - q[k]) * tc, vy = (p[k + 1] - q[k + 1]) * tc, vz = (p[k + 2] - q[k + 2]) * tc;
      const nx = (dx + (vx - dx) * kr) * kAir, ny = (dy + (vy - dy) * kr) * kAir, nz = (dz + (vz - dz) * kr) * kAir;
      q[k] = p[k];
      q[k + 1] = p[k + 1];
      q[k + 2] = p[k + 2];
      p[k] += nx;
      p[k + 1] += ny + g;
      p[k + 2] += nz;
      contact[i] = 0;
    }
    p[0] = q[0] = ax;
    p[1] = q[1] = ay;
    p[2] = q[2] = az;
    p[3] = q[3] = ax + d0.x * seg;
    p[4] = q[4] = ay + d0.y * seg;
    p[5] = q[5] = az + d0.z * seg;
    for (let it = 0; it < 4; it++) {
      for (let i = 1; i < n; i++) {
        const a = i * 3, b = a + 3;
        let dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2];
        const d = Math.hypot(dx, dy, dz) || 1e-6;
        const corr = (d - seg) / d;
        if (i === 1) {
          p[b] -= dx * corr;
          p[b + 1] -= dy * corr;
          p[b + 2] -= dz * corr;
        } else {
          p[a] += dx * corr * 0.5;
          p[a + 1] += dy * corr * 0.5;
          p[a + 2] += dz * corr * 0.5;
          p[b] -= dx * corr * 0.5;
          p[b + 1] -= dy * corr * 0.5;
          p[b + 2] -= dz * corr * 0.5;
        }
      }
      // a knitted band resists folding: keep every other point apart
      for (let i = 1; i < n - 1; i++) {
        const a = i * 3, b = a + 6;
        const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2];
        const d = Math.hypot(dx, dy, dz) || 1e-6;
        const min = seg * 1.82;
        if (d < min) {
          const corr = ((min - d) / d) * 0.25;
          if (i > 1) {
            p[a] -= dx * corr;
            p[a + 1] -= dy * corr;
            p[a + 2] -= dz * corr;
          }
          p[b] += dx * corr;
          p[b + 1] += dy * corr;
          p[b + 2] += dz * corr;
        }
      }
      for (const c of colliders) collide(p, n, c, P, contact);
    }
  }

  normals(colliders, P) {
    const n = this.n, p = this.p;
    // surface normals of the band: away from the body (nearest collider), else forward
    for (let i = 0; i <= n; i++) {
      const k = i * 3;
      let nx = 0, ny = 0, nz = 1;
      let best = 1e9;
      for (const c of colliders) {
        const cm = P.get(c.bone);
        TMP_C.set(c.c[0], c.c[1], c.c[2]).applyMatrix4(cm);
        const dx = p[k] - TMP_C.x, dy = p[k + 1] - TMP_C.y, dz = p[k + 2] - TMP_C.z;
        const d = Math.hypot(dx / c.r[0], dy / c.r[1], dz / c.r[2]);
        if (d < best) {
          best = d;
          nx = dx / (c.r[0] * c.r[0]);
          ny = dy / (c.r[1] * c.r[1]);
          nz = dz / (c.r[2] * c.r[2]);
        }
      }
      const l = Math.hypot(nx, ny, nz) || 1;
      this.nrm[k] = nx / l;
      this.nrm[k + 1] = ny / l;
      this.nrm[k + 2] = nz / l;
    }
  }
  static write(tails, geo) {
    const P = geo.attributes.position.array, N = geo.attributes.normal.array;
    const S = Tail.SECT;
    for (const t of tails) {
      const n = t.n;
      let v = t.vStart;
      for (const row of t.rows) {
        // Catmull-Rom along the chain
        const f = row.s * n;
        const i = Math.min(n - 1, Math.floor(f));
        const u = f - i;
        cr(t.p, i, u, n, TMP_P);
        cr(t.p, i, Math.min(1, u + 0.05), n, TMP_T);
        if (u + 0.05 > 1) cr(t.p, Math.min(n - 1, i + 1), 0.05, n, TMP_T);
        TMP_T.sub(TMP_P).normalize();
        // band normal (interpolated), width axis = t x n
        const k0 = i * 3, k1 = Math.min(n, i + 1) * 3;
        TMP_N.set(t.nrm[k0] * (1 - u) + t.nrm[k1] * u, t.nrm[k0 + 1] * (1 - u) + t.nrm[k1 + 1] * u, t.nrm[k0 + 2] * (1 - u) + t.nrm[k1 + 2] * u);
        TMP_W.crossVectors(TMP_T, TMP_N).normalize();
        TMP_N.crossVectors(TMP_W, TMP_T).normalize();
        const hw = t.w * 0.5 * (1 - 0.15 * smooth((0.08 - row.s) / 0.08));
        const ht = 0.0034;
        for (const [ex, ey, cx, cy] of S) {
          // lift the band off the body by its half thickness
          P[v * 3] = TMP_P.x + TMP_W.x * ex * hw + TMP_N.x * (ey * ht + ht);
          P[v * 3 + 1] = TMP_P.y + TMP_W.y * ex * hw + TMP_N.y * (ey * ht + ht);
          P[v * 3 + 2] = TMP_P.z + TMP_W.z * ex * hw + TMP_N.z * (ey * ht + ht);
          const nx = TMP_W.x * cx * 0.6 + TMP_N.x * cy, ny = TMP_W.y * cx * 0.6 + TMP_N.y * cy, nz = TMP_W.z * cx * 0.6 + TMP_N.z * cy;
          const l = Math.hypot(nx, ny, nz) || 1;
          N[v * 3] = nx / l;
          N[v * 3 + 1] = ny / l;
          N[v * 3 + 2] = nz / l;
          v++;
        }
      }
      // fringe strands from the end, hanging with gravity
      const e = n * 3;
      for (let f = 0; f < t.fringe; f++) {
        const across = (f / (t.fringe - 1) - 0.5) * t.w * 0.85;
        const bx = t.p[e] + TMP_W.x * across + TMP_N.x * 0.003, by = t.p[e + 1] + TMP_W.y * across + TMP_N.y * 0.003, bz = t.p[e + 2] + TMP_W.z * across + TMP_N.z * 0.003;
        const L = 0.017 + ((f * 7) % 3) * 0.002;
        // direction: the band's tangent, drooping toward straight down
        let dx = TMP_T.x * 0.55, dy = TMP_T.y * 0.55 - 0.45, dz = TMP_T.z * 0.55;
        const dl = Math.hypot(dx, dy, dz);
        dx /= dl;
        dy /= dl;
        dz /= dl;
        const base = t.fStart + f * 12;
        for (let r = 0; r < 3; r++) {
          const s = (r / 2) * L;
          const rad = 0.0013 * (1 - r * 0.3);
          const cx = bx + dx * s, cy = by + dy * s, cz = bz + dz * s;
          for (let k = 0; k < 4; k++) {
            const a = (k / 4) * Math.PI * 2;
            const ox = TMP_W.x * Math.cos(a) + TMP_N.x * Math.sin(a), oy = TMP_W.y * Math.cos(a) + TMP_N.y * Math.sin(a), oz = TMP_W.z * Math.cos(a) + TMP_N.z * Math.sin(a);
            const vi = base + r * 4 + k;
            P[vi * 3] = cx + ox * rad;
            P[vi * 3 + 1] = cy + oy * rad;
            P[vi * 3 + 2] = cz + oz * rad;
            N[vi * 3] = ox;
            N[vi * 3 + 1] = oy;
            N[vi * 3 + 2] = oz;
          }
        }
      }
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.normal.needsUpdate = true;
  }
}
Tail.SECT = Tail.sect();
const TMP_P = new THREE.Vector3(), TMP_T = new THREE.Vector3(), TMP_N = new THREE.Vector3(), TMP_W = new THREE.Vector3();
const TMP_C = new THREE.Vector3(), TMP_DIR = new THREE.Vector3();

function cr(p, i, u, n, out) {
  const i0 = Math.max(0, i - 1), i1 = i, i2 = Math.min(n, i + 1), i3 = Math.min(n, i + 2);
  const u2 = u * u, u3 = u2 * u;
  const f0 = -0.5 * u3 + u2 - 0.5 * u, f1 = 1.5 * u3 - 2.5 * u2 + 1, f2 = -1.5 * u3 + 2 * u2 + 0.5 * u, f3 = 0.5 * u3 - 0.5 * u2;
  out.set(
    p[i0 * 3] * f0 + p[i1 * 3] * f1 + p[i2 * 3] * f2 + p[i3 * 3] * f3,
    p[i0 * 3 + 1] * f0 + p[i1 * 3 + 1] * f1 + p[i2 * 3 + 1] * f2 + p[i3 * 3 + 1] * f3,
    p[i0 * 3 + 2] * f0 + p[i1 * 3 + 2] * f1 + p[i2 * 3 + 2] * f2 + p[i3 * 3 + 2] * f3
  );
  return out;
}

const _q = new THREE.Vector3();
function collide(p, n, c, P, contact) {
  const M = P.get(c.bone), Mi = P.mi[c.bone];
  for (let i = 2; i <= n; i++) {
    const k = i * 3;
    _q.set(p[k], p[k + 1], p[k + 2]).applyMatrix4(Mi);
    const dx = (_q.x - c.c[0]) / c.r[0], dy = (_q.y - c.c[1]) / c.r[1], dz = (_q.z - c.c[2]) / c.r[2];
    const d = Math.hypot(dx, dy, dz);
    if (d < 1 && d > 1e-5) {
      _q.set(c.c[0] + (dx / d) * c.r[0], c.c[1] + (dy / d) * c.r[1], c.c[2] + (dz / d) * c.r[2]).applyMatrix4(M);
      // friction: the band clings where it rests on fur (Tail.sub damps points marked in contact)
      if (contact) contact[i] = 1;
      p[k] = _q.x;
      p[k + 1] = _q.y;
      p[k + 2] = _q.z;
    }
  }
}

// ---------------------------------------------------------------------------------------------------------
const BRASS = () => new THREE.MeshPhysicalMaterial({ color: new THREE.Color('#c9a25e'), metalness: 1, roughness: 0.28, clearcoat: 0.3, clearcoatRoughness: 0.2 });

export function makeBell(color) {
  const g = new THREE.Group();
  const mat = BRASS();
  if (color) mat.color.set(color);
  const pts = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    pts.push(new THREE.Vector2(0.0001 + Math.sin(t * Math.PI * 0.92) * 0.0068 * (0.7 + 0.3 * t), 0.004 - t * 0.011));
  }
  const body = new THREE.Mesh(new THREE.LatheGeometry(pts, 20), mat);
  const slit = new THREE.Mesh(new THREE.BoxGeometry(0.0095, 0.0012, 0.004), new THREE.MeshStandardMaterial({ color: 0x1a120a }));
  slit.position.y = -0.0055;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0022, 0.0007, 6, 14), mat);
  ring.position.y = 0.0055;
  g.add(body, slit, ring);
  g.traverse((o) => (o.castShadow = true));
  g.name = 'bell';
  return bake(g);
}

// Round brass wire spectacles on the bridge of the muzzle (head space, offset from the head bone).
export function makeSpectacles(eye, headW) {
  const g = new THREE.Group();
  g.name = 'spectacles';
  const brass = BRASS();
  brass.roughness = 0.22;
  const R = 0.0142, wire = 0.00075;
  const lensZ = eye[2] + 0.017;
  const glass = new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0, roughness: 0.04, transparent: true, opacity: 0.16, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 2.2, depthWrite: false, specularIntensity: 1 });
  for (const s of [-1, 1]) {
    const rim = new THREE.Mesh(new THREE.TorusGeometry(R, wire, 8, 48), brass);
    rim.position.set(s * (eye[0] + 0.001), eye[1] - 0.0015, lensZ);
    rim.rotation.y = s * 0.12;
    const lens = new THREE.Mesh(new THREE.CircleGeometry(R, 32), glass);
    lens.position.copy(rim.position);
    lens.rotation.y = rim.rotation.y;
    lens.renderOrder = 5;
    g.add(rim, lens);
    // temple arm: from the outer edge back toward the ear, tucked into the fur
    const a = new THREE.Vector3(s * (eye[0] + R + 0.0005), eye[1] - 0.0005, lensZ - s * 0.0017);
    const b = new THREE.Vector3(s * 0.088, eye[1] + 0.006, 0.03);
    const c = new THREE.Vector3(s * 0.094, eye[1] + 0.004, -0.01);
    const curve = new THREE.CatmullRomCurve3([a, b, c]);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 16, wire * 0.9, 6, false), brass));
  }
  // bridge: a keyhole arc over the muzzle
  const br = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-(eye[0] - R + 0.001), eye[1] + 0.002, lensZ),
    new THREE.Vector3(0, eye[1] + 0.0075, lensZ + 0.006),
    new THREE.Vector3(eye[0] - R + 0.001, eye[1] + 0.002, lensZ),
  ]);
  g.add(new THREE.Mesh(new THREE.TubeGeometry(br, 14, wire, 6, false), brass));
  g.traverse((o) => {
    if (o.isMesh && o.material === brass) o.castShadow = true;
  });
  const baked = bake(g);
  baked.position.set(-headW[0], -headW[1], -headW[2]);
  const holder = new THREE.Group();
  holder.add(baked);
  holder.userData.inner = baked;
  return holder;
}

// Fountain pen (bone space of the paw it is held in): deep green lacquer, brass trim, a gold nib.
export function makePen() {
  const g = new THREE.Group();
  g.name = 'pen';
  const lacquer = new THREE.MeshPhysicalMaterial({ color: new THREE.Color('#123a2c'), roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.06, metalness: 0 });
  const brass = BRASS();
  const L = 0.066, r = 0.0038;
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.92, L * 0.62, 18), lacquer);
  barrel.position.y = -L * 0.05;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.06, r * 1.06, L * 0.36, 18), lacquer);
  cap.position.y = L * 0.4;
  const end = new THREE.Mesh(new THREE.SphereGeometry(r * 1.06, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), lacquer);
  end.position.y = L * 0.58;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.1, r * 1.1, 0.0026, 18), brass);
  band.position.y = L * 0.23;
  const clip = new THREE.Mesh(new THREE.BoxGeometry(0.0012, L * 0.3, 0.0016), brass);
  clip.position.set(0, L * 0.42, r * 1.15);
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.92, r * 0.7, L * 0.12, 16), lacquer);
  grip.position.y = -L * 0.42;
  const nibShape = new THREE.Mesh(new THREE.ConeGeometry(r * 0.72, L * 0.17, 12, 1, false, 0, Math.PI), brass);
  nibShape.rotation.x = Math.PI;
  nibShape.position.y = -L * 0.56;
  g.add(barrel, cap, end, band, clip, grip, nibShape);
  g.traverse((o) => (o.castShadow = true));
  return bake(g);
}

export function makeNotebook() {
  const g = new THREE.Group();
  g.name = 'notebook';
  const W = 0.056, H = 0.072, T = 0.007;
  const leather = new THREE.MeshPhysicalMaterial({ color: new THREE.Color('#5b2f22'), roughness: 0.62, sheen: 0.4, sheenColor: new THREE.Color('#a06a50'), clearcoat: 0.2, clearcoatRoughness: 0.5 });
  const pages = new THREE.MeshStandardMaterial({ color: new THREE.Color('#efe6d2'), roughness: 0.9 });
  // the top page starts ruled but blank; his pen writes on it as he works (see InkPage)
  const ink = new InkPage(W * 0.96, H * 0.96);
  const page = new THREE.MeshStandardMaterial({ map: ink.tex, roughness: 0.85 });
  const back = new THREE.Mesh(new THREE.BoxGeometry(W + 0.003, 0.0016, H + 0.003), leather);
  const block = new THREE.Mesh(new THREE.BoxGeometry(W, T - 0.002, H), pages);
  block.position.y = T / 2 - 0.0002;
  const top = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.96, H * 0.96), page);
  top.rotation.x = -Math.PI / 2;
  top.position.y = T - 0.0008;
  // ribbon bookmark
  const rib = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.0004, 0.02), new THREE.MeshStandardMaterial({ color: new THREE.Color('#8a2a2a'), roughness: 0.6 }));
  rib.position.set(W * 0.25, T - 0.0005, H / 2 + 0.008);
  g.add(back, block, top, rib);
  g.traverse((o) => (o.castShadow = true));
  const out = bake(g);
  ink.surface = T - 0.0008; // height of the top page above the book's back
  out.userData.ink = ink;
  return out;
}

// The notebook's top page: ruled lines, and ink laid down where his nib actually touches. Page coordinates are
// metres in the book's own space (x across, z down the page as he reads it), centred on the page.
export class InkPage {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.canvas = document.createElement('canvas');
    this.canvas.width = 256;
    this.canvas.height = Math.round((256 * h) / w);
    this.ctx = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    this.last = null;
    this.dirty = false;
    this.clear();
  }
  // a fresh page: cream paper, faint blue rules, a red margin line
  clear() {
    const { ctx, canvas } = this;
    const W = canvas.width, H = canvas.height;
    ctx.fillStyle = '#f4ecda';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(120,140,170,.45)';
    ctx.lineWidth = 1.2;
    for (let i = 0; i < INK.lines; i++) {
      const y = this.py(INK.top + i * INK.gap) + 1.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(190,80,70,.45)';
    ctx.beginPath();
    ctx.moveTo(this.px(INK.left - 0.002), 0);
    ctx.lineTo(this.px(INK.left - 0.002), H);
    ctx.stroke();
    this.last = null;
    this.tex.needsUpdate = true;
  }
  px(x) {
    return (x / this.w + 0.5) * this.canvas.width;
  }
  py(z) {
    return (z / this.h + 0.5) * this.canvas.height;
  }
  // ink from where the nib last touched to (x, z); lift() ends the stroke
  to(x, z) {
    const X = this.px(x), Y = this.py(z);
    if (this.last) {
      const ctx = this.ctx;
      ctx.strokeStyle = '#1d2a44';
      ctx.lineWidth = 1.6;
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(this.last[0], this.last[1]);
      ctx.lineTo(X, Y);
      ctx.stroke();
      this.dirty = true;
    }
    this.last = [X, Y];
  }
  lift() {
    this.last = null;
  }
  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    this.tex.needsUpdate = true;
  }
  dispose() {
    this.tex.dispose();
  }
}

// the page layout he writes in (metres): first line, line spacing, number of lines, left and right margins
// (the block sits toward the right of the page, where his writing paw can reach every line)
export const INK = { top: -0.022, gap: 0.0068, lines: 6, left: -0.013, right: 0.019 };

// Where the nib is after `t` seconds of writing (page coordinates), and whether it is touching the paper:
// joined-up loops along a line, a lift between words, then down to the next line; a page holds INK.lines lines.
export function inkPath(t) {
  const lineSecs = 2.6, write = 0.88;
  const k = Math.floor(t / lineSecs);
  const u = (t % lineSecs) / lineSecs;
  const line = k % INK.lines;
  const page = Math.floor(k / INK.lines);
  const lineLen = (j) => {
    if (j % INK.lines === INK.lines - 1) return 0.45; // the last line of a page is short
    const r = Math.sin((j + 1) * 12.9898) * 43758.5453;
    return 0.78 + 0.22 * (r - Math.floor(r));
  };
  const len = lineLen(k);
  const zLine = INK.top + line * INK.gap;
  if (u >= write) {
    // pen up, back to the start of the next line (or the top of a fresh page)
    const f = smooth((u - write) / (1 - write));
    const zNext = INK.top + ((line + 1) % INK.lines) * INK.gap;
    const xEnd = INK.left + len * (INK.right - INK.left);
    return { x: xEnd + (INK.left - xEnd) * f, z: zLine + (zNext - zLine) * f, down: false, line, page, along: len * (1 - f) };
  }
  const along = (u / write) * len;
  const x = INK.left + along * (INK.right - INK.left) + Math.sin(t * 24) * 0.0009;
  // letters: little loops above the line, taller now and then
  const tall = Math.sin(t * 3.7) > 0.75 ? 1.8 : 1;
  const z = zLine - Math.abs(Math.sin(t * 12)) * 0.0021 * tall;
  // words: lift the pen in the gaps between them
  const down = (along * 7.3) % 1 < 0.84;
  return { x, z: down ? z : zLine - 0.001, down, line, page, along };
}

export function makeMallet() {
  const g = new THREE.Group();
  g.name = 'mallet';
  const wood = new THREE.MeshPhysicalMaterial({ color: new THREE.Color('#b07a46'), roughness: 0.55, clearcoat: 0.4, clearcoatRoughness: 0.4 });
  const dark = new THREE.MeshPhysicalMaterial({ color: new THREE.Color('#7a4f2c'), roughness: 0.6, clearcoat: 0.3 });
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0038, 0.075, 12), wood);
  handle.position.y = 0.02;
  const head = new THREE.Mesh(new THREE.CylinderGeometry(0.0115, 0.0115, 0.034, 20), dark);
  head.rotation.z = Math.PI / 2;
  head.position.y = 0.058;
  const capA = new THREE.Mesh(new THREE.CylinderGeometry(0.0118, 0.0118, 0.003, 20), wood);
  capA.rotation.z = Math.PI / 2;
  capA.position.set(0.0165, 0.058, 0);
  const capB = capA.clone();
  capB.position.x = -0.0165;
  g.add(handle, head, capA, capB);
  g.traverse((o) => (o.castShadow = true));
  return bake(g);
}

// ---------------------------------------------------------------------------------------------------------
// Floppy cap (nightcap, stocking cap): a cone swept along a short chain. The chain's points spring toward
// their rest shape in head space and keep their spacing, so the tip lags, swings and flops as he moves.
// a cap point's rigid place part-way (f) through this frame
function tx3(T0, T, k, f) {
  return T0[k] + (T[k] - T0[k]) * f;
}

export class FloppyCap {
  // opts: { color, band, pattern, c2, flop: 1 | -1, length, pompom: color|null, fur: { uniforms, ... } }
  constructor(bear, opts = {}) {
    this.bear = bear;
    this.flop = opts.flop ?? 1;
    const N = 6;
    this.N = N;
    const L = opts.length || 0.2;
    // rest chain in head-bind space: up from the crown, then over toward his left and down
    const base = [0, 0.405, -0.016];
    const pts = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const ang = t * 1.9 * this.flop; // bends over
      const r = L / 1.9;
      pts.push([base[0] + Math.sin(ang * 0.95) * r * 0.95 * this.flop * this.flop + (1 - Math.cos(ang)) * r * 0.15 * this.flop, base[1] + Math.sin(Math.abs(ang)) * r * 0.75 - t * t * 0.03, base[2] - t * 0.02]);
    }
    // fix x so it bends correctly for flop direction
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const a = t * 1.9;
      const r = L / 1.9;
      pts[i][0] = base[0] + this.flop * (1 - Math.cos(a)) * r;
      pts[i][1] = base[1] + Math.sin(a) * r * 0.9;
    }
    this.rest = pts;
    this.p = new Float32Array((N + 1) * 3);
    this.q = new Float32Array((N + 1) * 3);
    this.seg = [];
    for (let i = 0; i < N; i++) this.seg.push(Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1], pts[i + 1][2] - pts[i][2]));
    this.ring = 20;
    this.rows = 26;
    this.bandRows = 5;
    const nv = (this.rows + this.bandRows) * (this.ring + 1) + 1;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(nv * 3);
    this.nrm = new Float32Array(nv * 3);
    const uv = new Float32Array(nv * 2), col = new Float32Array(nv * 3);
    const c1 = new THREE.Color(opts.color || '#4f6178'), cb = new THREE.Color(opts.band || '#e8dfcc');
    const patterned = opts.pattern && !['plain', 'flannel', 'rib', 'velvet'].includes(opts.pattern);
    const idx = [];
    const R = this.ring + 1;
    const totalRows = this.bandRows + this.rows;
    for (let r = 0; r < totalRows; r++) {
      const isBand = r < this.bandRows;
      for (let k = 0; k <= this.ring; k++) {
        const v = r * R + k;
        uv[v * 2] = (k / this.ring) * (isBand ? 6 : 3);
        uv[v * 2 + 1] = isBand ? r * 0.25 : (r - this.bandRows) * 0.16;
        const c = isBand ? cb : patterned ? WHITE : c1;
        col[v * 3] = c.r;
        col[v * 3 + 1] = c.g;
        col[v * 3 + 2] = c.b;
        if (r < totalRows - 1) {
          const a = v, b = v + 1, cc = v + R, d = v + R + 1;
          if (k < this.ring && r !== this.bandRows - 1) idx.push(a, cc, b, b, cc, d);
        }
      }
    }
    // tip cap vertex
    this.tipV = totalRows * R;
    for (let k = 0; k < this.ring; k++) idx.push((totalRows - 1) * R + k, this.tipV, (totalRows - 1) * R + k + 1);
    col.set([c1.r, c1.g, c1.b], this.tipV * 3);
    // connect the band's top row to the cone's first row
    for (let k = 0; k < this.ring; k++) {
      const a = (this.bandRows - 1) * R + k, b = a + 1, cc = this.bandRows * R + k, d = cc + 1;
      idx.push(a, cc, b, b, cc, d);
    }
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nrm, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(idx);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.4, 0), 0.3);
    const t = cloth(patterned ? opts.pattern : opts.pattern || 'flannel', patterned ? opts.color : '#ffffff', patterned ? opts.c2 || '#ffffff' : '#ffffff');
    const velvet = opts.pattern === 'velvet';
    this.mat = new THREE.MeshPhysicalMaterial({ map: t.map, normalMap: t.normalMap, vertexColors: true, roughness: velvet ? 0.72 : t.roughness, sheen: velvet ? 0.5 : 0.3, sheenRoughness: velvet ? 0.4 : 0.6, sheenColor: velvet ? new THREE.Color(opts.color).multiplyScalar(1.7) : new THREE.Color(opts.color || '#4f6178').multiplyScalar(1.3), side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.name = 'cap';
    this.pompom = null;
    if (opts.pompom && opts.furPompom) {
      this.pompom = opts.furPompom(opts.pompom);
    }
    this.group = new THREE.Group();
    this.group.add(this.mesh);
    if (this.pompom) this.group.add(this.pompom.group);
    this.amount = 1;
    this.reset = true;
    this.baseR = [0.058, 0.066];
  }

  // amount 0..1: how far on the head it is (0 = lifted off above the head and shrunk away)
  update(dt, P, amount = 1) {
    const M = P.get('head');
    const N = this.N, p = this.p, q = this.q, rest = this.rest;
    this.amount = amount;
    this.group.visible = amount > 0.02;
    if (!this.group.visible) {
      this.reset = true;
      return;
    }
    const lift = (1 - amount) * 0.06;
    // where each point of the cap would sit if it were rigid on his head
    const T = this.tgt || (this.tgt = new Float32Array((N + 1) * 3));
    const T0 = this.tgt0 || (this.tgt0 = new Float32Array((N + 1) * 3));
    const V = this.vel || (this.vel = new Float32Array((N + 1) * 3));
    for (let i = 0; i <= N; i++) {
      _v.set(rest[i][0], rest[i][1] + lift, rest[i][2]).applyMatrix4(M);
      T[i * 3] = _v.x;
      T[i * 3 + 1] = _v.y;
      T[i * 3 + 2] = _v.z;
    }
    if (this.reset) {
      p.set(T);
      q.set(T);
      T0.set(T);
      V.fill(0);
      this.reset = false;
      this.build(M, amount);
      return;
    }
    // A felt or velvet cap is soft but not a spring: each point is pulled toward its rigid place by a damped
    // spring (about 3.4 swings a second near the band, 2 at the tip, damped to settle after one soft overshoot),
    // the damping acts on the motion relative to his head so the cap rides along with him, and the tip may
    // lag only so far. Stepped at about 1/120 s whatever the frame rate.
    dt = Math.min(Math.max(dt, 0.001), 0.1);
    const steps = Math.min(8, Math.max(1, Math.round(dt * 120)));
    const h = dt / steps;
    for (let s = 1; s <= steps; s++) {
      const f = s / steps;
      for (let i = 2; i <= N; i++) {
        const k = i * 3;
        const u = (i - 2) / Math.max(1, N - 2);
        const w = Math.PI * 2 * (3.4 - 1.4 * u), c = 2 * 0.7 * w;
        for (let a = 0; a < 3; a++) {
          const tx = T0[k + a] + (T[k + a] - T0[k + a]) * f;
          const tv = (T[k + a] - T0[k + a]) / dt;
          V[k + a] += (w * w * (tx - p[k + a]) + c * (tv - V[k + a]) - (a === 1 ? 0.8 : 0)) * h;
          q[k + a] = p[k + a];
          p[k + a] += V[k + a] * h;
        }
        // never further than a few centimetres from the rigid shape (fast spins and jumps)
        const lim = 0.006 + 0.022 * u;
        const ex = p[k] - tx3(T0, T, k, f), ey = p[k + 1] - tx3(T0, T, k + 1, f), ez = p[k + 2] - tx3(T0, T, k + 2, f);
        const e = Math.hypot(ex, ey, ez);
        if (e > lim) {
          const r = lim / e;
          p[k] -= ex * (1 - r);
          p[k + 1] -= ey * (1 - r);
          p[k + 2] -= ez * (1 - r);
        }
      }
      for (let i = 0; i < 2; i++) for (let a = 0; a < 3; a++) p[i * 3 + a] = q[i * 3 + a] = T0[i * 3 + a] + (T[i * 3 + a] - T0[i * 3 + a]) * f;
      // keep the segment lengths (the cap does not stretch), then take the velocity from what actually moved
      for (let it = 0; it < 3; it++) {
        for (let i = 1; i < N; i++) {
          const a = i * 3, b = a + 3;
          const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2];
          const d = Math.hypot(dx, dy, dz) || 1e-6;
          const corr = (d - this.seg[i]) / d;
          p[b] -= dx * corr;
          p[b + 1] -= dy * corr;
          p[b + 2] -= dz * corr;
        }
      }
      for (let i = 2; i <= N; i++) for (let a = 0; a < 3; a++) V[i * 3 + a] = (p[i * 3 + a] - q[i * 3 + a]) / h;
    }
    T0.set(T);
    this.build(M, amount);
  }

  build(M, amount) {
    const N = this.N, p = this.p;
    const R = this.ring + 1;
    const pos = this.pos, nrm = this.nrm;
    // head frame axes (posed) for the base ring
    const ex = TMP_W.set(1, 0, 0).transformDirection(M);
    const ez = TMP_N.set(0, 0, 1).transformDirection(M);
    const sc = 0.4 + 0.6 * amount;
    // band rows: a soft rolled cuff
    const c0 = TMP_C.set(p[0], p[1], p[2]);
    const up = TMP_DIR.set(p[3] - p[0], p[4] - p[1], p[5] - p[2]).normalize();
    const prof = [[1.0, -0.004], [1.1, -0.0015], [1.13, 0.003], [1.1, 0.0075], [1.0, 0.0095]];
    for (let r = 0; r < this.bandRows; r++) {
      const [k, dy] = prof[r];
      for (let i = 0; i <= this.ring; i++) {
        const a = (i / this.ring) * Math.PI * 2;
        const ca = Math.sin(a), sa = Math.cos(a);
        const rx = this.baseR[0] * k * sc, rz = this.baseR[1] * k * sc;
        const v = r * R + i;
        pos[v * 3] = c0.x + ex.x * ca * rx + ez.x * sa * rz + up.x * dy;
        pos[v * 3 + 1] = c0.y + ex.y * ca * rx + ez.y * sa * rz + up.y * dy;
        pos[v * 3 + 2] = c0.z + ex.z * ca * rx + ez.z * sa * rz + up.z * dy;
        const ny = r === 0 ? -0.8 : r === this.bandRows - 1 ? 0.6 : (r - 2) * 0.3;
        const nx = ex.x * ca + ez.x * sa + up.x * ny, nyy = ex.y * ca + ez.y * sa + up.y * ny, nz = ex.z * ca + ez.z * sa + up.z * ny;
        const l = Math.hypot(nx, nyy, nz);
        nrm[v * 3] = nx / l;
        nrm[v * 3 + 1] = nyy / l;
        nrm[v * 3 + 2] = nz / l;
      }
    }
    // cone rows along the chain
    for (let r = 0; r < this.rows; r++) {
      const s = (r / (this.rows - 1)) * 0.999;
      const f = s * N;
      const i = Math.min(N - 1, Math.floor(f));
      const u = f - i;
      cr(p, i, u, N, TMP_P);
      cr(p, i, Math.min(1, u + 0.04), N, TMP_T);
      if (u + 0.04 > 1) cr(p, Math.min(N - 1, i + 1), 0.04, N, TMP_T);
      TMP_T.sub(TMP_P).normalize();
      // ring frame: project the head's x axis off the tangent
      const bx = TMP_V2.copy(ex).addScaledVector(TMP_T, -ex.dot(TMP_T)).normalize();
      const bz = TMP_V3.crossVectors(bx, TMP_T).normalize();
      const taper = Math.pow(1 - s, 0.9);
      const rx = (this.baseR[0] * taper + 0.0025) * sc, rz = (this.baseR[1] * taper + 0.0025) * sc;
      // slumped flannel: a few soft folds
      for (let k = 0; k <= this.ring; k++) {
        const a = (k / this.ring) * Math.PI * 2;
        const fold = 1 + 0.05 * Math.sin(a * 3 + s * 9) * (1 - s);
        const ca = Math.sin(a), sa = Math.cos(a);
        const v = (this.bandRows + r) * R + k;
        pos[v * 3] = TMP_P.x + (bx.x * ca * rx + bz.x * sa * rz) * fold;
        pos[v * 3 + 1] = TMP_P.y + (bx.y * ca * rx + bz.y * sa * rz) * fold;
        pos[v * 3 + 2] = TMP_P.z + (bx.z * ca * rx + bz.z * sa * rz) * fold;
        const nx = bx.x * ca / rx + bz.x * sa / rz, ny = bx.y * ca / rx + bz.y * sa / rz, nz = bx.z * ca / rx + bz.z * sa / rz;
        const l = Math.hypot(nx, ny, nz);
        nrm[v * 3] = nx / l;
        nrm[v * 3 + 1] = ny / l;
        nrm[v * 3 + 2] = nz / l;
      }
    }
    const t = this.tipV;
    pos[t * 3] = p[N * 3];
    pos[t * 3 + 1] = p[N * 3 + 1];
    pos[t * 3 + 2] = p[N * 3 + 2];
    nrm[t * 3] = TMP_T.x;
    nrm[t * 3 + 1] = TMP_T.y;
    nrm[t * 3 + 2] = TMP_T.z;
    const g = this.mesh.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.normal.needsUpdate = true;
    if (this.pompom) {
      this.pompom.group.position.set(p[N * 3], p[N * 3 + 1], p[N * 3 + 2]);
      this.pompom.group.scale.setScalar(sc);
    }
  }

  dispose() {
    this.group.removeFromParent();
    this.mesh.geometry.dispose();
    this.mat.dispose();
    this.pompom?.dispose?.();
  }
}
const WHITE = new THREE.Color(1, 1, 1);
const TMP_V2 = new THREE.Vector3(), TMP_V3 = new THREE.Vector3();
