// The bear's body: a classic jointed mohair teddy, about 40 cm seated, built procedurally.
//
// Every part (head, muzzle, ears, eyelids, torso, arms, legs) is sculpted from a smooth signed-distance field and
// meshed at two densities: a fine one for the opaque base layer and a lighter one for the fur shells. All parts
// are merged into one skinned geometry bound to a small skeleton, so the whole furry body costs one draw call
// for the base and one (instanced) for the pile, while still bending at the joints, breathing, blinking,
// raising the brows and dropping the jaw.
//
// Space: metres, floor y = 0, bear facing +Z. "L" parts are on screen-left (-x), "R" on screen-right (+x).
import * as THREE from '../../../vendor/three/three.module.js';
import { ellipsoid, roundCone, sphere, smin, smax, basis, sculptSphere, sculptCapsule, gradient } from './sdf.js';
import { smooth, clamp, rng } from './util.js';

// ---------------------------------------------------------------------------------------------------------
// Proportions
export const DIM = {
  eyeR: 0.0088,
  eye: [0.0385, 0.343, 0.072], // z is refined below so the bead sits a set depth into the head
  lidOut: 0.0095,
  lidIn: 0.0089,
  headC: [0, 0.338, -0.004],
  nose: [0, 0.3215, 0.112],
  mouthY: 0.2925,
  jawPivot: [0, 0.3, 0.05],
  shoulder: [0.077, 0.199, 0.0],
  elbow: [0.1, 0.143, 0.024],
  wrist: [0.123, 0.097, 0.042],
  paw: [0.13, 0.08, 0.05],
  hip: [0.056, 0.056, 0.022],
  ankle: [0.077, 0.048, 0.096],
  foot: [0.081, 0.054, 0.104],
  ear: [0.074, 0.398, -0.014],
  browY: 0.37,
};

const BONES = [
  ['base', null, [0, 0, 0]],
  ['root', 'base', [0, 0, 0]],
  ['hips', 'root', [0, 0.06, 0]],
  ['spine', 'hips', [0, 0.095, 0]],
  ['chest', 'spine', [0, 0.178, -0.006]],
  ['belly', 'spine', [0, 0.11, 0.05]],
  ['head', 'chest', [0, 0.252, 0.004]],
  ['jaw', 'head', DIM.jawPivot],
  ['earL', 'head', [-0.07, 0.382, -0.012]],
  ['earR', 'head', [0.07, 0.382, -0.012]],
  ['browL', 'head', [-DIM.eye[0], DIM.browY, 0.078]],
  ['browR', 'head', [DIM.eye[0], DIM.browY, 0.078]],
  ['eyeL', 'head', [-DIM.eye[0], DIM.eye[1], DIM.eye[2]]],
  ['eyeR', 'head', [DIM.eye[0], DIM.eye[1], DIM.eye[2]]],
  ['lidUL', 'head', [-DIM.eye[0], DIM.eye[1], DIM.eye[2]]],
  ['lidLL', 'head', [-DIM.eye[0], DIM.eye[1], DIM.eye[2]]],
  ['lidUR', 'head', [DIM.eye[0], DIM.eye[1], DIM.eye[2]]],
  ['lidLR', 'head', [DIM.eye[0], DIM.eye[1], DIM.eye[2]]],
  ['shL', 'chest', [-DIM.shoulder[0], DIM.shoulder[1], DIM.shoulder[2]]],
  ['elL', 'shL', [-DIM.elbow[0], DIM.elbow[1], DIM.elbow[2]]],
  ['pwL', 'elL', [-DIM.wrist[0], DIM.wrist[1], DIM.wrist[2]]],
  ['shR', 'chest', DIM.shoulder],
  ['elR', 'shR', DIM.elbow],
  ['pwR', 'elR', DIM.wrist],
  ['legL', 'hips', [-DIM.hip[0], DIM.hip[1], DIM.hip[2]]],
  ['ftL', 'legL', [-DIM.ankle[0], DIM.ankle[1], DIM.ankle[2]]],
  ['legR', 'hips', DIM.hip],
  ['ftR', 'legR', DIM.ankle],
];

export function buildSkeleton() {
  const bones = {};
  const list = [];
  const world = {};
  for (const [name, parent, p] of BONES) {
    const b = new THREE.Bone();
    b.name = name;
    world[name] = p;
    const pp = parent ? world[parent] : [0, 0, 0];
    b.position.set(p[0] - pp[0], p[1] - pp[1], p[2] - pp[2]);
    if (parent) bones[parent].add(b);
    bones[name] = b;
    list.push(b);
  }
  bones.base.updateMatrixWorld(true);
  const index = Object.fromEntries(list.map((b, i) => [b.name, i]));
  return { bones, list, index, world };
}

// ---------------------------------------------------------------------------------------------------------
// Fields

const E = DIM.eye;
const eyeSocket = (side) => sphere(side * E[0], E[1], E[2], DIM.eyeR + 0.0013);

function headBase() {
  const cran = ellipsoid(0, 0.338, -0.004, 0.098, 0.088, 0.086);
  const cheekL = ellipsoid(-0.043, 0.303, 0.03, 0.058, 0.048, 0.054);
  const cheekR = ellipsoid(0.043, 0.303, 0.03, 0.058, 0.048, 0.054);
  const browL = ellipsoid(-0.036, DIM.browY, 0.062, 0.025, 0.012, 0.018);
  const browR = ellipsoid(0.036, DIM.browY, 0.062, 0.025, 0.012, 0.018);
  const back = ellipsoid(0, 0.34, -0.03, 0.085, 0.074, 0.064);
  return (x, y, z) => {
    let d = smin(cran(x, y, z), smin(cheekL(x, y, z), cheekR(x, y, z), 0.03), 0.035);
    d = smin(d, back(x, y, z), 0.02);
    return smin(d, Math.min(browL(x, y, z), browR(x, y, z)), 0.016);
  };
}
// Seat the glass eyes: find the face surface in front of each eye and sink the bead's centre 3.4 mm under it.
{
  const f = headBase();
  let z = 0.15;
  for (let i = 0; i < 100; i++) {
    const d = f(DIM.eye[0], DIM.eye[1], z);
    if (d < 0.00002) break;
    z -= d * 0.9;
  }
  DIM.eye[2] = z - 0.0034;
  // the eye and lid bones pivot at the seated bead's centre (BONES was written before the depth was known)
  for (const b of BONES) if (/^(eye|lid)/.test(b[0])) b[2] = [Math.sign(b[2][0]) * DIM.eye[0], DIM.eye[1], DIM.eye[2]];
}

export function headField() {
  const base = headBase();
  const sockL = eyeSocket(-1), sockR = eyeSocket(1);
  return (x, y, z) => smax(base(x, y, z), -Math.min(sockL(x, y, z), sockR(x, y, z)), 0.0025);
}

export function muzzleField() {
  const main = ellipsoid(0, 0.304, 0.07, 0.045, 0.034, 0.05);
  const bridge = ellipsoid(0, 0.322, 0.074, 0.03, 0.025, 0.04);
  const chin = ellipsoid(0, 0.287, 0.064, 0.034, 0.022, 0.04);
  return (x, y, z) => smin(smin(main(x, y, z), bridge(x, y, z), 0.02), chin(x, y, z), 0.016);
}

function earField(side) {
  // ear-local frame: disc facing +Z, then yawed outward and rolled outward
  const B = basis(side * 0.42, -0.12, -side * 0.32);
  const [cx, cy, cz] = [side * DIM.ear[0], DIM.ear[1], DIM.ear[2]];
  const disc = ellipsoid(0, 0, 0, 0.036, 0.033, 0.009);
  const cup = sphere(0, 0.004, 0.0325, 0.032);
  const f = (x, y, z) => {
    const px = x - cx, py = y - cy, pz = z - cz;
    const lx = B[0] * px + B[3] * py + B[6] * pz;
    const ly = B[1] * px + B[4] * py + B[7] * pz;
    const lz = B[2] * px + B[5] * py + B[8] * pz;
    return smax(disc(lx, ly, lz), -cup(lx, ly, lz), 0.005);
  };
  // rays leave from a little behind the disc centre so they spread evenly over the cup
  const core = [cx - B[2] * 0.003, cy - B[5] * 0.003, cz - B[8] * 0.003];
  return { f, B, c: [cx, cy, cz], core };
}

export function torsoField() {
  const belly = ellipsoid(0, 0.094, 0.01, 0.098, 0.096, 0.09);
  const chest = ellipsoid(0, 0.178, -0.006, 0.069, 0.076, 0.062);
  const hump = ellipsoid(0, 0.19, -0.03, 0.054, 0.05, 0.046);
  return (x, y, z) => {
    let d = smin(belly(x, y, z), chest(x, y, z), 0.05);
    d = smin(d, hump(x, y, z), 0.03);
    return smax(d, -(y - 0.004), 0.02);
  };
}

function armField(side) {
  const s = side;
  const up = roundCone(s * 0.075, 0.2, -0.002, s * DIM.wrist[0], DIM.wrist[1], DIM.wrist[2], 0.03, 0.0245);
  const P = DIM.paw;
  const pawB = basis(-s * 0.55, 0.35, s * 0.15);
  const paw = ellipsoid(s * P[0], P[1], P[2], 0.0255, 0.03, 0.023, pawB);
  return (x, y, z) => smin(up(x, y, z), paw(x, y, z), 0.022);
}

function legField(side) {
  const s = side;
  const H = DIM.hip, A = DIM.ankle, F = DIM.foot;
  const thigh = roundCone(s * H[0], H[1], H[2], s * A[0], A[1], A[2], 0.047, 0.036);
  const footB = basis(s * 0.25, -0.22, 0);
  const foot = ellipsoid(s * F[0], F[1], F[2], 0.037, 0.046, 0.03, footB);
  return (x, y, z) => smax(smin(thigh(x, y, z), foot(x, y, z), 0.025), -(y - 0.002), 0.01);
}

// ---------------------------------------------------------------------------------------------------------
// Assembly

const lin = (hex) => new THREE.Color(hex); // THREE.Color stores linear values from hex (colour management on)

export const FUR_COLORS = {
  mohair: lin('#a8743f'),
  muzzle: lin('#ad8f68'),
  earIn: lin('#a07a52'),
  lid: lin('#7e5430'),
};

class Accum {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.si = [];
    this.sw = [];
    this.fa = [];
    this.fc = [];
    this.ft = [];
    this.idx = [];
    this.n = 0;
  }
  // part: { pos, nrm, index, count }, attr(i, x,y,z, nx,ny,nz) -> { bones:[..4], w:[..4], len, dens, zone, lust, comb:[3], tint:THREE.Color }
  add(part, attr, cull = null, cullDepth = 0.006) {
    const base = this.n;
    const keep = new Uint8Array(part.count);
    for (let i = 0; i < part.count; i++) {
      const x = part.pos[i * 3], y = part.pos[i * 3 + 1], z = part.pos[i * 3 + 2];
      const nx = part.nrm[i * 3], ny = part.nrm[i * 3 + 1], nz = part.nrm[i * 3 + 2];
      keep[i] = cull ? (cull(x, y, z) > -cullDepth ? 1 : 0) : 1;
      const a = attr(x, y, z, nx, ny, nz);
      this.pos.push(x, y, z);
      this.nrm.push(nx, ny, nz);
      // dominant bone first: the fur shader reads its inertia from skinIndex.x
      const order = [0, 1, 2, 3].sort((p, q) => a.w[q] - a.w[p]);
      for (const o of order) {
        this.si.push(a.bones[o]);
        this.sw.push(a.w[o]);
      }
      this.fa.push(a.len, a.dens, a.zone, a.lust);
      this.fc.push(...a.comb);
      this.ft.push(a.tint.r, a.tint.g, a.tint.b);
    }
    const ix = part.index;
    for (let t = 0; t < ix.length; t += 3) {
      const a = ix[t], b = ix[t + 1], c = ix[t + 2];
      if (!keep[a] && !keep[b] && !keep[c]) continue;
      // drop degenerate triangles at the template poles
      if (a === b || b === c || a === c) continue;
      this.idx.push(base + a, base + b, base + c);
    }
    this.n += part.count;
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    g.setAttribute('furA', new THREE.Float32BufferAttribute(this.fa, 4));
    g.setAttribute('furC', new THREE.Float32BufferAttribute(this.fc, 3));
    g.setAttribute('furT', new THREE.Float32BufferAttribute(this.ft, 3));
    g.setIndex(this.n > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.22, 0), 0.6);
    return g;
  }
}

// Comb: project a preferred direction onto the surface tangent plane.
function tangentDir(dx, dy, dz, nx, ny, nz, k) {
  const d = dx * nx + dy * ny + dz * nz;
  let tx = dx - nx * d, ty = dy - ny * d, tz = dz - nz * d;
  const l = Math.hypot(tx, ty, tz) || 1;
  return [(tx / l) * k, (ty / l) * k, (tz / l) * k];
}

// Small deterministic hash noise in space (for lock-to-lock variation of the comb and tint).
function hash3(x, y, z) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
  let r = 0;
  for (let k = 0; k < 8; k++) {
    const ox = k & 1, oy = (k >> 1) & 1, oz = (k >> 2) & 1;
    const w = (ox ? ux : 1 - ux) * (oy ? uy : 1 - uy) * (oz ? uz : 1 - uz);
    r += w * hash3(ix + ox, iy + oy, iz + oz);
  }
  return r;
}

const ZONE = { body: 0, crown: 1, chestTop: 2, belly: 3, armUp: 4, armLow: 5, neck: 6, ear: 7 };
export { ZONE };

// hi = base layer density, lo = fur shell density (each shell multiplies it)
// ------------------------------------------------------------------------------------ poses, for culling
// The range his limbs move through (bear3d.js: legs rotate x = -lift, y = side * splay about the hip; shoulders
// 'XZY' with x = -fwd, z = side * raise): a kick while sitting to a long stride with his legs drawn in under him
// (walk.js STAND), arms tucked in to reaching up and out.
const LIFTS = [0.8, 0.5, 0.25, -0.25, -0.55, -0.85, -1.15, -1.4, -1.6, -1.8, -2.0];
const SPLAYS = [0, -0.13, -0.26];
const FWDS = [-0.6, -0.2, 0.2, 0.6, 1.0, 1.4, 1.8, 2.2, 2.6];
const RAISES = [-0.3, 0.1, 0.5, 0.9, 1.3, 1.7, 2.1, 2.5];
const rotX = (a) => [1, 0, 0, 0, Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a)];
const rotY = (a) => [Math.cos(a), 0, Math.sin(a), 0, 1, 0, -Math.sin(a), 0, Math.cos(a)];
const rotZ = (a) => [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];
const mul3 = (A, B) => [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c]));

// f seen through a limb's poses: f at P + R(p - P) (move: true) or P + R^T(p - P) (the limb's own field, posed),
// for each R. Returns (x, y, z, t) => a value above t as soon as one pose (or the rest pose) puts p more than t
// outside, else the largest value found (so "<= t" means: within t of inside, whatever the pose).
function ever(f, P, Rs, move) {
  return (x, y, z, t) => {
    let v = f(x, y, z);
    if (v > t) return v;
    const dx = x - P[0], dy = y - P[1], dz = z - P[2];
    for (const R of Rs) {
      const w = move
        ? f(P[0] + R[0] * dx + R[1] * dy + R[2] * dz, P[1] + R[3] * dx + R[4] * dy + R[5] * dz, P[2] + R[6] * dx + R[7] * dy + R[8] * dz)
        : f(P[0] + R[0] * dx + R[3] * dy + R[6] * dz, P[1] + R[1] * dx + R[4] * dy + R[7] * dz, P[2] + R[2] * dx + R[5] * dy + R[8] * dz);
      if (w > t) return w;
      if (w > v) v = w;
    }
    return v;
  };
}

// For each side: arms / legs = is a point of the body ever outside that limb; torsoFromArm / torsoFromLeg = is a
// point of the limb (in its rest place) ever outside the torso.
export function limbHolds(torsoF, arms, legs) {
  const out = { arms: [], legs: [], torsoFromArm: [], torsoFromLeg: [] };
  for (const s of [-1, 1]) {
    const i = s < 0 ? 0 : 1;
    const S = [s * DIM.shoulder[0], DIM.shoulder[1], DIM.shoulder[2]];
    const H = [s * DIM.hip[0], DIM.hip[1], DIM.hip[2]];
    const armRs = FWDS.flatMap((f) => RAISES.map((r) => mul3(rotX(-f), rotZ(s * r))));
    const legRs = LIFTS.flatMap((l) => SPLAYS.map((sp) => mul3(rotX(-l), rotY(s * sp))));
    out.arms[i] = ever(arms[i], S, armRs, false);
    out.legs[i] = ever(legs[i], H, legRs, false);
    out.torsoFromArm[i] = ever(torsoF, S, armRs, true);
    out.torsoFromLeg[i] = ever(torsoF, H, legRs, true);
  }
  return out;
}

export function buildBody({ hi = 0.5, lo = 0.31 } = {}) {
  const skel = buildSkeleton();
  const I = skel.index;
  const headF = headField();
  const headB = headBase(); // no eye sockets: the coarse shell mesh must not bridge them
  const muzF = muzzleField();
  const torsoF = torsoField();
  const ears = [earField(-1), earField(1)];
  const arms = [armField(-1), armField(1)];
  const legs = [legField(-1), legField(1)];
  const T = new THREE.Color();
  const tint = (c, k = 1) => T.copy(c).multiplyScalar(k);
  const mohairVar = (x, y, z) => 0.74 + vnoise(x * 60, y * 60, z * 60) * 0.16 + (y > 0.3 ? 0.03 : 0);
  const jitter = (x, y, z, k) => [(vnoise(x * 90, y * 90, z * 90) - 0.5) * k, (vnoise(x * 90 + 7, y * 90, z * 90) - 0.5) * k, (vnoise(x * 90, y * 90 + 13, z * 90) - 0.5) * k];
  const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

  // --- attribute functions per part ---
  const headAttr = (x, y, z, nx, ny, nz) => {
    let bones = [I.head, 0, 0, 0], w = [1, 0, 0, 0];
    // brows: a soft patch of forehead rides on each brow bone
    for (const s of [-1, 1]) {
      const d = Math.hypot(x - s * E[0], (y - DIM.browY) * 1.4, z - (E[2] - 0.002));
      const bw = smooth(1 - d / 0.024) * 0.9;
      if (bw > 0.001) {
        bones = [I.head, s < 0 ? I.browL : I.browR, 0, 0];
        w = [1 - bw, bw, 0, 0];
      }
    }
    // eye surroundings: short, so the glass beads sit clear of the pile
    const de = Math.min(Math.hypot(x + E[0], y - E[1], z - E[2]), Math.hypot(x - E[0], y - E[1], z - E[2]));
    const nearEye = smooth((de - 0.0098) / 0.008);
    const browD = Math.min(Math.hypot(x + 0.036, (y - DIM.browY - 0.002) * 1.6, z - (E[2] - 0.004)), Math.hypot(x - 0.036, (y - DIM.browY - 0.002) * 1.6, z - (E[2] - 0.004)));
    const browK = smooth(1 - browD / 0.016);
    const len = (0.0066 + (y > 0.38 ? 0.0008 : 0)) * (0.3 + 0.7 * nearEye) * (1 + browK * 0.15);
    // fur flows back from the face and down the cheeks
    const comb = add3(tangentDir(x - 0, y - 0.3, z - 0.12, nx, ny, nz, 0.75), jitter(x, y, z, 0.55));
    const zone = y > 0.378 || (y > 0.345 && z < 0.045) ? ZONE.crown : y < 0.275 ? ZONE.neck : ZONE.body;
    const t = tint(FUR_COLORS.mohair, mohairVar(x, y, z) * (1 - browK * 0.16));
    return { bones, w, len, dens: 1, zone, lust: 1, comb, tint: t };
  };

  const muzAttr = (x, y, z, nx, ny, nz) => {
    // lower lip and chin ride on the jaw
    const below = smooth((DIM.mouthY + 0.002 - y) / 0.012); // a soft band, so the coarse shell mesh follows the base
    const lat = smooth((0.04 - Math.abs(x)) / 0.02);
    const front = smooth((z - 0.06) / 0.02);
    const jw = clamp(below * lat * front, 0, 1);
    // pile is shorter right around the mouth line, so the embroidery reads cleanly
    const mouthD = Math.abs(y - DIM.mouthY);
    const ml = 0.45 + 0.55 * smooth(mouthD / 0.004);
    const comb = add3(tangentDir(x, y - 0.32, z - 0.13, nx, ny, nz, 0.5), jitter(x, y, z, 0.3));
    return { bones: [I.head, I.jaw, 0, 0], w: [1 - jw, jw, 0, 0], len: 0.0017 * ml, dens: 2.1, zone: ZONE.body, lust: 0.45, comb, tint: tint(FUR_COLORS.muzzle, 0.95 + vnoise(x * 80, y * 80, z * 80) * 0.1) };
  };

  const earAttr = (side) => {
    const { B, c } = ears[side < 0 ? 0 : 1];
    return (x, y, z, nx, ny, nz) => {
      const px = x - c[0], py = y - c[1], pz = z - c[2];
      const lx = B[0] * px + B[3] * py + B[6] * pz;
      const ly = B[1] * px + B[4] * py + B[7] * pz;
      const lnz = B[2] * nx + B[5] * ny + B[8] * nz;
      const rr = Math.hypot(lx / 0.034, (ly - 0.003) / 0.031);
      // inner face: forward-facing and inside the rim
      const inner = smooth((lnz - 0.35) / 0.3) * smooth((0.78 - rr) / 0.12);
      const len = 0.0058 * (1 - inner) + 0.0011 * inner;
      const t = tint(FUR_COLORS.mohair, mohairVar(x, y, z)).lerp(FUR_COLORS.earIn, inner);
      const comb = add3(tangentDir(lx * 0 + x - c[0], y - c[1] + 0.02, z - c[2], nx, ny, nz, 0.4 * (1 - inner)), jitter(x, y, z, 0.3));
      return { bones: [side < 0 ? I.earL : I.earR, 0, 0, 0], w: [1, 0, 0, 0], len, dens: 1 + inner * 1.2, zone: ZONE.ear, lust: 1 - inner * 0.6, comb, tint: t.clone() };
    };
  };

  const torsoAttr = (x, y, z, nx, ny, nz) => {
    const wc = smooth((y - 0.15) / 0.08);
    const wb = clamp(z / 0.07, 0, 1) * Math.exp(-(((y - 0.12) / 0.06) ** 2)) * 0.75;
    let bones = [I.spine, I.chest, I.belly, 0];
    let w = [(1 - wc) * (1 - wb), wc * (1 - wb), wb, 0];
    // centre seam: the pile parts either side of it
    const seamD = Math.abs(x);
    const seam = z > 0 && y > 0.03 && y < 0.235 ? smooth(1 - seamD / 0.012) : 0;
    let comb = tangentDir(0, -1, 0.15, nx, ny, nz, 0.8);
    comb = add3(comb, [Math.sign(x || 1) * seam * 0.9, 0, 0]);
    comb = add3(comb, jitter(x, y, z, 0.55));
    const len = 0.0072 * (1 - seam * 0.55) * (y > 0.22 ? 0.85 : 1);
    const zone = y > 0.22 ? ZONE.neck : y > 0.14 ? ZONE.chestTop : ZONE.belly;
    return { bones, w, len, dens: 1, zone, lust: 1, comb, tint: tint(FUR_COLORS.mohair, mohairVar(x, y, z) * (1 - seam * 0.12)) };
  };

  // arms: shoulder -> elbow -> paw blend along the arm, paw pad region bald (the felt pad sits there)
  const armAttr = (side) => {
    const s = side;
    const [shB, elB, pwB] = s < 0 ? [I.shL, I.elL, I.pwL] : [I.shR, I.elR, I.pwR];
    const S = [s * DIM.shoulder[0], DIM.shoulder[1], DIM.shoulder[2]];
    const P = [s * DIM.paw[0], DIM.paw[1], DIM.paw[2]];
    const ax = P[0] - S[0], ay = P[1] - S[1], az = P[2] - S[2];
    const al2 = ax * ax + ay * ay + az * az;
    const pad = PAD.paw(s);
    return (x, y, z, nx, ny, nz) => {
      const t = ((x - S[0]) * ax + (y - S[1]) * ay + (z - S[2]) * az) / al2;
      const we = smooth((t - 0.3) / 0.3);
      const wp = smooth((t - 0.78) / 0.14);
      const w = [1 - we, we * (1 - wp), we * wp, 0];
      const pd = padDist(pad, x, y, z, nx, ny, nz);
      const bald = smooth((1.12 - pd) / 0.25);
      const comb = add3(tangentDir(ax, ay, az, nx, ny, nz, 0.75), jitter(x, y, z, 0.55));
      const zone = t < 0.45 ? ZONE.armUp : ZONE.armLow;
      return { bones: [shB, elB, pwB, 0], w, len: 0.0062 * (1 - bald), dens: 1, zone, lust: 1, comb, tint: tint(FUR_COLORS.mohair, mohairVar(x, y, z)) };
    };
  };

  const legAttr = (side) => {
    const s = side;
    const [lgB, ftB] = s < 0 ? [I.legL, I.ftL] : [I.legR, I.ftR];
    const H = [s * DIM.hip[0], DIM.hip[1], DIM.hip[2]];
    const F = [s * DIM.foot[0], DIM.foot[1], DIM.foot[2]];
    const ax = F[0] - H[0], ay = F[1] - H[1], az = F[2] - H[2];
    const al2 = ax * ax + ay * ay + az * az;
    const pad = PAD.foot(s);
    return (x, y, z, nx, ny, nz) => {
      const t = ((x - H[0]) * ax + (y - H[1]) * ay + (z - H[2]) * az) / al2;
      const wf = smooth((t - 0.62) / 0.25);
      const pd = padDist(pad, x, y, z, nx, ny, nz);
      const bald = smooth((1.1 - pd) / 0.2);
      const comb = add3(tangentDir(ax, ay - 0.02, az, nx, ny, nz, 0.7), jitter(x, y, z, 0.55));
      return { bones: [lgB, ftB, 0, 0], w: [1 - wf, wf, 0, 0], len: 0.0064 * (1 - bald), dens: 1, zone: ZONE.body, lust: 1, comb, tint: tint(FUR_COLORS.mohair, mohairVar(x, y, z)) };
    };
  };

  // --- other-part fields for culling hidden triangles ---
  // His arms and legs move, so a bit of one part hidden inside another is cut away only if it stays hidden in
  // every pose (sitting, he would look whole either way; standing, his thighs swing down and his tummy and hips
  // would show holes where they had been).
  const hold = limbHolds(torsoF, arms, legs);
  const D = 0.006; // = Accum.add's cullDepth: hidden deeper than a strand of fur
  const cullHead = (x, y, z) => Math.min(torsoF(x, y, z) + 0.004, muzF(x, y, z));
  const cullMuz = (x, y, z) => headF(x, y, z);
  const cullTorso = (x, y, z) => Math.min(headF(x, y, z), hold.arms[0](x, y, z, -D), hold.arms[1](x, y, z, -D), hold.legs[0](x, y, z, -D), hold.legs[1](x, y, z, -D));
  const cullArm = (s) => (x, y, z) => hold.torsoFromArm[s < 0 ? 0 : 1](x, y, z, -D);
  const cullLeg = (s) => (x, y, z) => hold.torsoFromLeg[s < 0 ? 0 : 1](x, y, z, -D);
  const cullEar = (x, y, z) => headF(x, y, z);

  const res = (a) => Math.max(6, Math.round(a));
  const meshes = { hi: new Accum(), lo: new Accum() };
  const parts = [
    // [name, sculpt(levelScale), attr, cull]
    ['head', (k, lo) => sculptSphere(lo ? headB : headF, { c: [0, 0.335, 0.005], seg: [res(100 * k), res(72 * k)], s: [1, 0.92, 1] }), headAttr, cullHead],
    ['muzzle', (k) => sculptSphere(muzF, { c: [0, 0.304, 0.066], seg: [res(64 * k), res(40 * k)], s: [1, 0.8, 1] }), muzAttr, cullMuz],
    ['torso', (k) => sculptSphere(torsoF, { c: [0, 0.12, 0], seg: [res(76 * k), res(54 * k)], s: [1, 1.15, 0.95] }), torsoAttr, cullTorso],
  ];
  for (const s of [-1, 1]) {
    const e = ears[s < 0 ? 0 : 1];
    parts.push([`ear${s}`, (k) => sculptSphere(e.f, { c: e.core, seg: [res(44 * Math.max(k, 0.5)), res(30 * Math.max(k, 0.5))], B: [e.B[0], e.B[1], e.B[2], e.B[3], e.B[4], e.B[5], e.B[6], e.B[7], e.B[8]], s: [1, 0.95, 0.35] }), earAttr(s), cullEar]);
    parts.push([`arm${s}`, (k) => sculptCapsule(arms[s < 0 ? 0 : 1], { a: [s * 0.075, 0.22, -0.002], b: [s * 0.132, 0.068, 0.056], seg: [res(36 * k), res(28 * k), res(9 * k)], up: [0, 0, 1] }), armAttr(s), cullArm(s)]);
    parts.push([`leg${s}`, (k) => sculptCapsule(legs[s < 0 ? 0 : 1], { a: [s * 0.05, 0.06, -0.004], b: [s * 0.081, 0.053, 0.112], seg: [res(36 * k), res(26 * k), res(9 * k)], up: [0, 1, 0] }), legAttr(s), cullLeg(s)]);
  }
  for (const [, sculpt, attr, cull] of parts) {
    meshes.hi.add(sculpt(hi, false), attr, cull);
    meshes.lo.add(sculpt(lo, true), attr, cull);
  }
  // eyelids (fur-covered caps that rotate over the glass eyes)
  for (const s of [-1, 1]) {
    for (const upper of [true, false]) {
      const bone = upper ? (s < 0 ? I.lidUL : I.lidUR) : s < 0 ? I.lidLL : I.lidLR;
      const lid = lidPart(s, upper);
      const attr = (x, y, z, nx, ny, nz) => {
        // the rim (lash line) is darker
        const cx = s * E[0];
        const lt = lid.rim(x - cx, y - E[1], z - E[2]);
        return { bones: [bone, 0, 0, 0], w: [1, 0, 0, 0], len: 0.0007 * (1 - lt * 0.6), dens: 1.8, zone: ZONE.body, lust: 0.6, comb: tangentDir(0, -1, 0.2, nx, ny, nz, 0.3), tint: tint(FUR_COLORS.lid, 1 - lt * 0.6) };
      };
      meshes.hi.add(lid.mesh(0.9), attr);
      meshes.lo.add(lid.mesh(0.5), attr);
    }
  }
  return {
    skel,
    hi: meshes.hi.geometry(),
    lo: meshes.lo.geometry(),
    fields: { head: headF, muzzle: muzF, torso: torsoF, arms, legs, hold },
  };
}

// ---------------------------------------------------------------------------------------------------------
// Eyelids: a thin spherical cap around the eye (outer and inner surface joined by a rounded rim). The upper lid
// covers the upper hemisphere at rotation 0; rotating it about the eye's x axis opens (negative) or closes it.
function lidPart(side, upper) {
  const R1 = DIM.lidOut, R0 = DIM.lidIn;
  const th1 = upper ? 1.62 : 1.2; // polar extent from the pole (radians)
  const rimOf = (x, y, z) => {
    const r = Math.hypot(x, y, z) || 1;
    const th = Math.acos(clamp((upper ? y : -y) / r, -1, 1));
    return smooth((th - (th1 - 0.35)) / 0.35);
  };
  const mesh = (k) => {
    const W = Math.max(8, Math.round(28 * k)), H = Math.max(3, Math.round(10 * k));
    const rows = H * 2 + 2; // outer rows, rim, inner rows
    const pos = [], nrm = [];
    for (let j = 0; j <= rows; j++) {
      let r, th, nsign;
      if (j <= H) {
        th = (j / H) * th1;
        r = R1;
        nsign = 1;
      } else if (j === H + 1) {
        th = th1 + 0.06;
        r = (R0 + R1) / 2;
        nsign = 1;
      } else {
        th = th1 - ((j - H - 2) / H) * th1;
        r = R0;
        nsign = -1;
      }
      for (let i = 0; i <= W; i++) {
        const ph = (i / W) * Math.PI * 2;
        // pole along +Y (upper) or -Y (lower)
        let x = Math.sin(th) * Math.sin(ph), y = Math.cos(th), z = Math.sin(th) * Math.cos(ph);
        if (!upper) y = -y;
        let nx = x, ny = y, nz = z;
        if (j === H + 1) {
          // rim normal points along the lid edge outward
          const ex = Math.cos(th1) * Math.sin(ph), ey = -Math.sin(th1), ez = Math.cos(th1) * Math.cos(ph);
          nx = ex;
          ny = upper ? ey : -ey;
          nz = ez;
        } else {
          nx *= nsign;
          ny *= nsign;
          nz *= nsign;
        }
        pos.push(side * E[0] + x * r, E[1] + y * r, E[2] + z * r);
        nrm.push(nx, ny, nz);
      }
    }
    const index = [];
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < W; i++) {
        const a = j * (W + 1) + i, b = a + W + 1;
        if (upper) index.push(a, b, a + 1, b, b + 1, a + 1);
        else index.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
    return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), index, count: pos.length / 3 };
  };
  return { mesh, rim: rimOf };
}

// ---------------------------------------------------------------------------------------------------------
// Felt pads: centre, outward normal and in-plane radii for each paw and foot pad.
export const PAD = {
  // the paw's flat side faces in toward the body and forward (see armField's paw basis)
  paw(s) {
    const n = norm3([-s * 0.49, -0.34, 0.8]);
    const P = DIM.paw;
    return { c: [s * P[0] + n[0] * 0.022, P[1] + n[1] * 0.022, P[2] + n[2] * 0.022], n, up: [0, 1, 0], rx: 0.0165, ry: 0.0195 };
  },
  // the sole faces forward, a little up and out (see legField's foot basis)
  foot(s) {
    const n = norm3([s * 0.24, 0.22, 0.946]);
    const F = DIM.foot;
    return { c: [s * F[0] + n[0] * 0.029, F[1] + n[1] * 0.029, F[2] + n[2] * 0.029], n, up: [0, 1, 0], rx: 0.0255, ry: 0.034 };
  },
};
function norm3(a) {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
}
// Elliptical distance (1 = pad edge) of a surface point from a pad, only on the pad-facing side.
function padDist(p, x, y, z, nx, ny, nz) {
  const dx = x - p.c[0], dy = y - p.c[1], dz = z - p.c[2];
  const along = dx * p.n[0] + dy * p.n[1] + dz * p.n[2];
  const facing = nx * p.n[0] + ny * p.n[1] + nz * p.n[2];
  if (facing < 0.2 || along < -0.012) return 9;
  const u = norm3(crossv(p.up, p.n));
  const v = crossv(p.n, u);
  const lu = dx * u[0] + dy * u[1] + dz * u[2];
  const lv = dx * v[0] + dy * v[1] + dz * v[2];
  return Math.hypot(lu / p.rx, lv / p.ry);
}
function crossv(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

// A pad conforming to its paw or foot: a grid over the ellipse, projected onto the field surface along -n,
// lifted into a soft pillow. Returns raw arrays (bind space) and planar UVs (0.5, 0.5 = centre).
export function padMesh(field, p, { rings = 8, around = 28, lift = 0.0014, bulge = 0.0016 } = {}) {
  const u = norm3(crossv(p.up, p.n));
  const v = crossv(p.n, u);
  const pos = [], nrm = [], uv = [];
  const g = [0, 0, 0];
  for (let j = 0; j <= rings; j++) {
    const r = j / rings;
    for (let i = 0; i <= around; i++) {
      const a = (i / around) * Math.PI * 2;
      const lu = Math.cos(a) * r * p.rx, lv = Math.sin(a) * r * p.ry;
      // start outside the surface and march inward along -n
      let px = p.c[0] + u[0] * lu + v[0] * lv + p.n[0] * 0.02;
      let py = p.c[1] + u[1] * lu + v[1] * lv + p.n[1] * 0.02;
      let pz = p.c[2] + u[2] * lu + v[2] * lv + p.n[2] * 0.02;
      for (let k = 0; k < 60; k++) {
        const d = field(px, py, pz);
        if (d < 0.00005) break;
        px -= p.n[0] * d * 0.9;
        py -= p.n[1] * d * 0.9;
        pz -= p.n[2] * d * 0.9;
      }
      gradient(field, px, py, pz, g);
      const h = lift * (1 - r * r * 0.6) + bulge * Math.sqrt(Math.max(0, 1 - r * r));
      pos.push(px + g[0] * h, py + g[1] * h, pz + g[2] * h);
      // tilt the normal outward toward the rim for the rounded pillow edge
      const tilt = r * r * 0.5;
      const ox = u[0] * Math.cos(a) + v[0] * Math.sin(a), oy = u[1] * Math.cos(a) + v[1] * Math.sin(a), oz = u[2] * Math.cos(a) + v[2] * Math.sin(a);
      const n = norm3([g[0] + ox * tilt, g[1] + oy * tilt, g[2] + oz * tilt]);
      nrm.push(...n);
      uv.push(0.5 + Math.cos(a) * r * 0.5, 0.5 + Math.sin(a) * r * 0.5);
    }
  }
  const index = [];
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < around; i++) {
      const a = j * (around + 1) + i, b = a + around + 1;
      index.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  return { pos, nrm, uv, index };
}
