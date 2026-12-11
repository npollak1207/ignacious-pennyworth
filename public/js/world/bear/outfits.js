// 3D clothes for the bear, built from outfit-catalog.js pieces. Every garment is fitted to his sculpted body:
// hats are offset surfaces of the head (ears poke through), jumpers and waistcoats are offset surfaces of the
// torso with armholes cut where the arms meet it, sleeves follow the arms, and everything worn on the body
// is skinned to the same skeleton so it breathes, bends and twists with him. Fur under a garment is pressed
// flat (fur zones) so it never pokes through.
import * as THREE from '../../../vendor/three/three.module.js';
import { RoundedBoxGeometry } from '../../../vendor/three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from '../../../vendor/three/addons/utils/BufferGeometryUtils.js';
import { TYPES, cleanOutfit3d } from '../outfit-catalog.js';
import { DIM, ZONE } from './body.js';
import { sculptSphere, sculptCapsule, gradient, basis } from './sdf.js';
import { cloth } from './textures.js';
import { Scarf, FloppyCap, makeBell, bake } from './props.js';
import { clamp, smooth } from './util.js';

const HC = [0, 0.338, -0.004]; // cranium centre (bind space)
const KNITS = ['rib', 'cable', 'stripes', 'fairisle', 'plain', 'dots'];
const _g = [0, 0, 0];
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1);

// ------------------------------------------------------------------------------------------------ materials
function fabric(piece, { knit = false, side = THREE.DoubleSide, color, color2, pattern } = {}) {
  const pat = pattern || piece.pattern || 'plain';
  const k = knit && KNITS.includes(pat);
  const t = cloth(pat, color || piece.color, color2 || piece.color2, { knit: k });
  const velvet = pat === 'velvet';
  const base = new THREE.Color(color || piece.color);
  const m = new THREE.MeshPhysicalMaterial({
    map: t.map,
    normalMap: t.normalMap,
    normalScale: new THREE.Vector2(k ? 1.1 : 0.7, k ? 1.1 : 0.7),
    roughness: velvet ? 0.72 : t.roughness,
    sheen: velvet ? 0.7 : k ? 0.45 : 0.3,
    sheenRoughness: velvet ? 0.35 : 0.6,
    sheenColor: velvet ? base.clone().multiplyScalar(1.7) : base.clone().multiplyScalar(0.7),
    side,
  });
  return m;
}
const leather = (c) => new THREE.MeshPhysicalMaterial({ color: new THREE.Color(c), roughness: 0.5, sheen: 0.3, sheenColor: new THREE.Color(c).multiplyScalar(1.4), clearcoat: 0.35, clearcoatRoughness: 0.45 });
const metal = (c) => new THREE.MeshPhysicalMaterial({ color: new THREE.Color(c), metalness: 0.85, roughness: 0.3, clearcoat: 0.4 });
const GOLD = '#d4ae5c';

// ------------------------------------------------------------------------------------------------ geometry
function geoFrom(pos, nrm, uv, index) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}
function filterTris(index, ok) {
  const out = [];
  for (let t = 0; t < index.length; t += 3) if (ok[index[t]] && ok[index[t + 1]] && ok[index[t + 2]]) out.push(index[t], index[t + 1], index[t + 2]);
  return out;
}
// Cut a mesh to keep(x, y, z): vertices just outside slide along their edges onto the boundary, so cut
// edges are smooth curves rather than stair steps. Returns { index, ok } (ok: 1 inside, 2 snapped).
function cutMesh(pos, index, count, keep) {
  const ok = new Uint8Array(count);
  for (let i = 0; i < count; i++) ok[i] = keep(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]) ? 1 : 0;
  const acc = new Float32Array(count * 3), cnt = new Uint16Array(count);
  const edge = (f, q) => {
    let lo = 0, hi = 1;
    const qx = pos[q * 3], qy = pos[q * 3 + 1], qz = pos[q * 3 + 2];
    const dx = pos[f * 3] - qx, dy = pos[f * 3 + 1] - qy, dz = pos[f * 3 + 2] - qz;
    for (let k = 0; k < 10; k++) {
      const m = (lo + hi) / 2;
      if (keep(qx + dx * m, qy + dy * m, qz + dz * m)) lo = m;
      else hi = m;
    }
    acc[f * 3] += qx + dx * lo;
    acc[f * 3 + 1] += qy + dy * lo;
    acc[f * 3 + 2] += qz + dz * lo;
    cnt[f]++;
  };
  for (let t = 0; t < index.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = index[t + e], b = index[t + ((e + 1) % 3)];
      if (ok[a] === 1 && !ok[b]) edge(b, a);
      else if (!ok[a] && ok[b] === 1) edge(a, b);
    }
  }
  for (let i = 0; i < count; i++) {
    if (ok[i] || !cnt[i]) continue;
    pos[i * 3] = acc[i * 3] / cnt[i];
    pos[i * 3 + 1] = acc[i * 3 + 1] / cnt[i];
    pos[i * 3 + 2] = acc[i * 3 + 2] / cnt[i];
    ok[i] = 2;
  }
  const out = [];
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    if (ok[a] && ok[b] && ok[c] && (ok[a] === 1 || ok[b] === 1 || ok[c] === 1)) out.push(a, b, c);
  }
  return { index: out, ok };
}

function bumpAlong(sc, fn) {
  const { pos, nrm } = sc;
  for (let i = 0; i < sc.count; i++) {
    const e = fn(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], i);
    if (!e) continue;
    pos[i * 3] += nrm[i * 3] * e;
    pos[i * 3 + 1] += nrm[i * 3 + 1] * e;
    pos[i * 3 + 2] += nrm[i * 3 + 2] * e;
  }
}
function scaleUV(uv, ku, kv) {
  for (let i = 0; i < uv.length; i += 2) {
    uv[i] *= ku;
    uv[i + 1] *= kv;
  }
}

// Skin weights from a function (x, y, z) -> [[boneIndex, weight], ...]
function skin(geo, fn) {
  const n = geo.attributes.position.count, p = geo.attributes.position.array;
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const r = fn(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]).filter((e) => e[1] > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const tot = r.reduce((s, e) => s + e[1], 0) || 1;
    r.forEach((e, k) => {
      si[i * 4 + k] = e[0];
      sw[i * 4 + k] = e[1] / tot;
    });
    if (!r.length) sw[i * 4] = 1;
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  return geo;
}
const torsoW = (I) => (x, y, z) => {
  const wc = smooth((y - 0.15) / 0.08);
  const wb = clamp(z / 0.07, 0, 1) * Math.exp(-(((y - 0.12) / 0.06) ** 2)) * 0.75;
  return [[I.spine, (1 - wc) * (1 - wb)], [I.chest, wc * (1 - wb)], [I.belly, wb]];
};
const armW = (I, s) => {
  const [sh, el, pw] = s < 0 ? [I.shL, I.elL, I.pwL] : [I.shR, I.elR, I.pwR];
  const S = [s * DIM.shoulder[0], DIM.shoulder[1], DIM.shoulder[2]];
  const P = [s * DIM.paw[0], DIM.paw[1], DIM.paw[2]];
  const a = [P[0] - S[0], P[1] - S[1], P[2] - S[2]];
  const l2 = a[0] ** 2 + a[1] ** 2 + a[2] ** 2;
  const t = (x, y, z) => ((x - S[0]) * a[0] + (y - S[1]) * a[1] + (z - S[2]) * a[2]) / l2;
  const fn = (x, y, z) => {
    const tt = t(x, y, z);
    const we = smooth((tt - 0.3) / 0.3), wp = smooth((tt - 0.78) / 0.14);
    return [[sh, 1 - we], [el, we * (1 - wp)], [pw, we * wp]];
  };
  fn.t = t;
  return fn;
};

// Point on the offset surface of field f (value = off), marching from a core point along a direction.
function surfacePoint(f, off, c, d) {
  // the outermost crossing: step inward from outside, then bisect
  const at = (t) => f(c[0] + d[0] * t, c[1] + d[1] * t, c[2] + d[2] * t) - off;
  let t = 0.3;
  while (t > 0 && at(t) > 0) t -= 0.002;
  let lo = Math.max(0, t), hi = t + 0.002;
  for (let i = 0; i < 14; i++) {
    const m = (lo + hi) / 2;
    if (at(m) > 0) hi = m;
    else lo = m;
  }
  t = (lo + hi) / 2;
  const p = [c[0] + d[0] * t, c[1] + d[1] * t, c[2] + d[2] * t];
  const n = gradient(f, p[0], p[1], p[2], [0, 0, 0]);
  return { p, n };
}
// front of the torso at (x, y): core on the axis behind, direction forward (bent toward x)
function torsoFront(f, off, x, y) {
  const d = new THREE.Vector3(x * 4, 0, 1).normalize();
  return surfacePoint(f, off, [x * 0.3, y, 0.0], [d.x, d.y, d.z]);
}

// Bake an accent object into bind space: list of { geo, mat } placed at p, facing n, with roll and scale.
function place(obj, p, n, { roll = 0, scale = 1, lift = 0.0015 } = {}) {
  obj.updateMatrixWorld(true);
  const nn = new THREE.Vector3(...n).normalize();
  _q.setFromUnitVectors(Z, nn);
  const r = new THREE.Quaternion().setFromAxisAngle(Z, roll);
  _q.multiply(r);
  _m.compose(new THREE.Vector3(...p).addScaledVector(nn, lift), _q, new THREE.Vector3(scale, scale, scale));
  const out = [];
  obj.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry.clone();
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(_m, o.matrixWorld));
    out.push({ geo: g, mat: o.material });
  });
  return out;
}

// ------------------------------------------------------------------------------------------------ accents
function accentObject(kind, piece, bear, cache = null) {
  const g = new THREE.Group();
  const M = (key, make) => {
    if (!cache) return make();
    if (!cache.has(key)) cache.set(key, make());
    return cache.get(key);
  };
  if (kind === 'holly') {
    const leafMat = new THREE.MeshPhysicalMaterial({ color: '#1f4d2c', roughness: 0.35, clearcoat: 0.7, clearcoatRoughness: 0.2 });
    const berryMat = new THREE.MeshPhysicalMaterial({ color: '#b0141c', roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 });
    const sh = new THREE.Shape();
    const L = 0.017, W = 0.0062;
    sh.moveTo(0, 0);
    const pts = 5;
    for (let i = 1; i <= pts; i++) {
      const t = i / pts;
      const w = Math.sin(t * Math.PI) * W;
      sh.lineTo(t * L - L / pts / 2, w * 0.55);
      sh.lineTo(t * L, i < pts ? w + 0.0014 : 0);
    }
    for (let i = pts - 1; i >= 1; i--) {
      const t = i / pts;
      const w = Math.sin(t * Math.PI) * W;
      sh.lineTo(t * L + L / pts / 2, -w * 0.55);
      sh.lineTo(t * L, -w - 0.0014);
    }
    sh.lineTo(0, 0);
    const leafG = new THREE.ExtrudeGeometry(sh, { depth: 0.0008, bevelEnabled: true, bevelThickness: 0.0005, bevelSize: 0.0004, bevelSegments: 1 });
    for (const a of [0.55, 2.55]) {
      const l = new THREE.Mesh(leafG, leafMat);
      l.rotation.set(0.15, a > 1 ? 0.2 : -0.2, a);
      g.add(l);
    }
    const bg = new THREE.SphereGeometry(0.0031, 12, 8);
    for (const [x, y] of [[0, 0.002], [-0.0034, -0.0012], [0.0032, -0.0016]]) {
      const b = new THREE.Mesh(bg, berryMat);
      b.position.set(x, y, 0.003);
      g.add(b);
    }
  } else if (kind === 'flower') {
    const pc = piece.color2 && piece.color2 !== piece.color ? piece.color2 : '#f4e3e8';
    const petal = M('petal' + pc, () => new THREE.MeshPhysicalMaterial({ color: new THREE.Color(pc), roughness: 0.6, sheen: 0.6, sheenColor: new THREE.Color('#ffffff') }));
    const mid = M('mid', () => new THREE.MeshPhysicalMaterial({ color: '#e0b43c', roughness: 0.5 }));
    const pg = new THREE.SphereGeometry(0.0052, 12, 8);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const p = new THREE.Mesh(pg, petal);
      p.scale.set(1, 0.62, 0.3);
      p.position.set(Math.cos(a) * 0.0055, Math.sin(a) * 0.0055, 0);
      p.rotation.z = a;
      g.add(p);
    }
    const c = new THREE.Mesh(new THREE.SphereGeometry(0.0026, 10, 8), mid);
    c.position.z = 0.0013;
    g.add(c);
  } else if (kind === 'star') {
    const sh = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const a = Math.PI / 2 + (i / 10) * Math.PI * 2;
      const r = i % 2 ? 0.0036 : 0.0085;
      if (i) sh.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      else sh.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    g.add(new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: 0.0012, bevelEnabled: true, bevelThickness: 0.0009, bevelSize: 0.0007, bevelSegments: 2 }), metal(GOLD)));
  } else if (kind === 'brooch') {
    const gem = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(piece.color2 || '#3a6fb0'), roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.02, ior: 1.7, specularIntensity: 1, envMapIntensity: 1.8 });
    const j = new THREE.Mesh(new THREE.SphereGeometry(0.0062, 18, 12), gem);
    j.scale.set(1, 0.78, 0.45);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.0066, 0.0011, 6, 28), metal(GOLD));
    rim.scale.set(1, 0.78, 1);
    g.add(j, rim);
  } else if (kind === 'bell') {
    const b = makeBell(GOLD);
    b.scale.setScalar(1.1);
    b.rotation.x = -Math.PI / 2;
    g.add(b);
  } else if (kind === 'button') {
    const m = metal(piece.color2 || GOLD);
    m.metalness = 0.55;
    const d = new THREE.Mesh(new THREE.CylinderGeometry(0.0038, 0.0038, 0.0016, 16), m);
    d.rotation.x = Math.PI / 2;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.0034, 0.0006, 6, 16), m);
    rim.position.z = 0.0008;
    g.add(d, rim);
  }
  return g;
}

// ------------------------------------------------------------------------------------------------ helpers per bone
class Item {
  constructor(bear, slot) {
    this.bear = bear;
    this.slot = slot;
    this.objects = [];
    this.disposers = [];
    this.zones = {};
    this.ear = null;
  }
  // a group under a bone whose children can be authored in bind (bear) space
  boneGroup(name) {
    const w = this.bear.body.skel.world[name];
    const g = new THREE.Group();
    g.position.set(-w[0], -w[1], -w[2]);
    this.bear.bones[name].add(g);
    this.objects.push(g);
    return g;
  }
  mesh(parent, geo, mat, { shadow = true } = {}) {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = shadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }
  skinned(geo, mat, { shadow = true } = {}) {
    const m = new THREE.SkinnedMesh(geo, mat);
    m.frustumCulled = false;
    m.castShadow = shadow;
    m.receiveShadow = true;
    this.bear.group.add(m);
    m.bind(this.bear.skeleton, new THREE.Matrix4());
    this.objects.push(m);
    return m;
  }
  // accent rigidly on a bone group
  accentRigid(parent, kind, piece, p, n, opts) {
    if (!kind) return;
    if (kind === 'pompom') {
      const pom = this.bear.makePompom(piece.color2 || piece.color, opts?.radius || 0.0125, opts?.len || 0.0075);
      pom.group.traverse((m) => (m.userData.sharedMat = true));
      pom.group.position.set(...p);
      parent.add(pom.group);
      this.disposers.push(() => pom.dispose());
      return;
    }
    const merged = groupByMat(place(accentObject(kind, piece, this.bear), p, n, opts));
    for (const { geo, mat } of merged) this.mesh(parent, geo, mat, { shadow: this.bear.quality !== 'low' }).userData.small = true;
  }
  // accent riding a skinned surface (weights from the anchor point)
  accentSkinned(kind, piece, p, n, wfn, opts) {
    if (!kind) return;
    const w = wfn(...p);
    const merged = groupByMat(place(accentObject(kind, piece, this.bear), p, n, opts));
    for (const { geo, mat } of merged) this.skinned(skin(geo, () => w), mat, { shadow: this.bear.quality !== 'low' }).userData.small = true;
  }
  setVisible(v) {
    for (const o of this.objects) o.visible = v;
  }
  dispose() {
    for (const d of this.disposers) d();
    for (const o of this.objects) {
      o.removeFromParent();
      o.traverse((m) => {
        if (m.geometry) m.geometry.dispose();
        if (m.material && !m.userData.sharedMat) m.material.dispose();
      });
    }
    this.objects = [];
  }
}

// merge several {geo, mat} with the same material into one geometry each
function groupByMat(list) {
  const by = new Map();
  for (const e of list) {
    const g = e.geo.index ? e.geo.toNonIndexed() : e.geo;
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!by.has(e.mat)) by.set(e.mat, []);
    by.get(e.mat).push(g);
  }
  return [...by].map(([mat, geos]) => ({ geo: geos.length > 1 ? mergeGeometries(geos) : geos[0], mat }));
}

// ------------------------------------------------------------------------------------------------ head pieces
const EAR_B = [-1, 1].map((s) => ({ s, B: basis(s * 0.42, -0.12, -s * 0.32), c: [s * DIM.ear[0], DIM.ear[1], DIM.ear[2]] }));
function inEarSlot(x, y, z, pad = 0.002) {
  for (const { B, c } of EAR_B) {
    const px = x - c[0], py = y - c[1], pz = z - c[2];
    const lx = B[0] * px + B[3] * py + B[6] * pz;
    const ly = B[1] * px + B[4] * py + B[7] * pz;
    const lz = B[2] * px + B[5] * py + B[8] * pz;
    const half = 0.036 * Math.sqrt(Math.max(0, 1 - (ly / 0.034) ** 2)) + pad;
    if (Math.abs(lz) < 0.0105 + pad && Math.abs(lx) < half && ly < 0.03) return true;
  }
  return false;
}

// A cap hugging the head: rows from a tilted pole down to thMax. Returns geometry (bind space) and ring info.
function headCap(bear, { pitch = -0.3, roll = 0, thMax = 1.05, offset = 0.0078, cuff = 0, cuffFrom = 0.8, puff = 0, W = 64, H = 52, ku = 13, kv = 6.5, holes = true, lip = 0.004 }) {
  const f = bear.body.fields.head;
  const B = basis(0, pitch, roll);
  const sc = sculptSphere(f, { c: HC, seg: [W, H], B, offset, tMax: 0.2 });
  const J = Math.round((thMax / Math.PI) * H);
  bumpAlong(sc, (x, y, z, i) => {
    const th = (Math.floor(i / (W + 1)) / H) * Math.PI;
    return (cuff ? cuff * smooth((th - cuffFrom) / 0.05) : 0) + (puff ? puff * Math.sin(Math.min(1, th / cuffFrom) * Math.PI * 0.9) : 0);
  });
  const pole = [B[1], B[4], B[7]];
  const thJ = (J / H) * Math.PI + 1e-4;
  const keep = (x, y, z) => {
    const dx = x - HC[0], dy = y - HC[1], dz = z - HC[2];
    const th = Math.acos(clamp((dx * pole[0] + dy * pole[1] + dz * pole[2]) / (Math.hypot(dx, dy, dz) || 1), -1, 1));
    return th <= thJ && !(holes && inEarSlot(x, y, z));
  };
  const { index, ok } = cutMesh(sc.pos, sc.index, sc.count, keep);
  // turned-under lip along the bottom ring so the edge has thickness
  const ringStart = J * (W + 1);
  const base = sc.count;
  const pos = new Float32Array((sc.count + W + 1) * 3);
  const nrm = new Float32Array((sc.count + W + 1) * 3);
  const uv = new Float32Array((sc.count + W + 1) * 2);
  pos.set(sc.pos);
  nrm.set(sc.nrm);
  uv.set(sc.uv);
  for (let i = 0; i <= W; i++) {
    const a = ringStart + i;
    for (let k = 0; k < 3; k++) {
      pos[(base + i) * 3 + k] = sc.pos[a * 3 + k] - sc.nrm[a * 3 + k] * lip;
      nrm[(base + i) * 3 + k] = sc.nrm[a * 3 + k];
    }
    uv[(base + i) * 2] = sc.uv[a * 2];
    uv[(base + i) * 2 + 1] = sc.uv[a * 2 + 1] - 0.01;
  }
  for (let i = 0; i < W; i++) {
    const a = ringStart + i, b = base + i;
    if (ok[a] && ok[a + 1]) index.push(a, b, a + 1, b, b + 1, a + 1);
  }
  scaleUV(uv, ku, kv);
  const geo = geoFrom(pos, nrm, uv, index);
  // anchor helper: point on the cap at polar angle th, azimuth ph (0 = front)
  const at = (th, ph) => {
    const j = Math.round((th / Math.PI) * H), i = Math.round((((ph / (Math.PI * 2)) % 1) + 1) % 1 * W);
    const k = j * (W + 1) + i;
    return { p: [pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]], n: [nrm[k * 3], nrm[k * 3 + 1], nrm[k * 3 + 2]] };
  };
  return { geo, at, B };
}

const BUILD = {};

BUILD.beanie = (bear, piece) => {
  const it = new Item(bear, 'head');
  const hg = it.boneGroup('head');
  const cap = headCap(bear, { pitch: -0.2, thMax: 1.27, offset: 0.0074, cuff: 0.003, cuffFrom: 1.04, puff: 0.0018 });
  it.mesh(hg, cap.geo, fabric(piece, { knit: true }));
  // pompom on the crown (default), or a badge on the cuff
  const top = cap.at(0, 0);
  if (piece.accent === 'pompom' || !piece.accent) it.accentRigid(hg, 'pompom', piece, [top.p[0], top.p[1] + 0.012, top.p[2] - 0.003], top.n, { radius: 0.0135, len: 0.0085 });
  else {
    const a = cap.at(1.15, 0.42);
    it.accentRigid(hg, piece.accent, piece, a.p, a.n, { scale: 1.1 });
  }
  it.zones[ZONE.crown] = 0.22;
  return it;
};

BUILD['stocking-cap'] = (bear, piece) => {
  const it = new Item(bear, 'head');
  const kind = piece.accent || 'pompom';
  const tip = kind === 'pompom' || kind === 'bell' ? kind : 'pompom';
  const cap = new FloppyCap(bear, {
    color: piece.color,
    band: piece.color2,
    pattern: piece.pattern,
    c2: piece.color2,
    length: 0.22,
    flop: 1,
    pompom: piece.color2,
    furPompom: tip === 'bell' ? () => {
      const b = makeBell(GOLD);
      b.scale.setScalar(1.25);
      return { group: b, dispose: () => b.traverse((o) => o.geometry?.dispose()) };
    } : (c) => bear.makePompom(c, 0.014, 0.008),
  });
  bear.group.add(cap.group);
  it.cap = cap;
  it.disposers.push(() => {
    cap.group.removeFromParent();
    cap.dispose();
  });
  if (kind === 'holly' || kind === 'star') {
    const hg = it.boneGroup('head');
    // on the cuff, front right
    const p = surfacePoint(bear.body.fields.head, 0.016, HC, new THREE.Vector3(0.5, 0.62, 0.62).normalize().toArray());
    it.accentRigid(hg, kind, piece, p.p, p.n, { scale: 1.15, roll: 0.3 });
  }
  it.update = (dt, P, shown) => cap.update(dt, P, shown ? 1 : 0);
  it.zones[ZONE.crown] = 0.3;
  return it;
};

BUILD.beret = (bear, piece) => {
  const it = new Item(bear, 'head');
  const hg = it.boneGroup('head');
  const prof = [];
  const R = 0.074, H = 0.026;
  // band (inner rim), then the soft puffed crown
  prof.push(new THREE.Vector2(0.05, -0.004), new THREE.Vector2(0.052, 0.002));
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const a = t * Math.PI;
    prof.push(new THREE.Vector2(0.052 + (R - 0.052) * Math.sin(Math.min(1, t * 1.6) * Math.PI * 0.5) * (1 - t * t * 0.98), 0.002 + Math.sin(a * 0.5) * H * (0.4 + 0.6 * t)));
  }
  prof.push(new THREE.Vector2(0.0001, H + 0.003));
  const lg = new THREE.LatheGeometry(prof, 56);
  scaleUV(lg.attributes.uv.array, 8, 3);
  const mat = fabric(piece, { knit: false });
  const g = new THREE.Group();
  g.add(new THREE.Mesh(lg, mat));
  const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.0018, 0.0026, 0.008, 10), mat);
  stalk.position.y = H + 0.006;
  g.add(stalk);
  const pip = new THREE.Mesh(new THREE.TorusGeometry(0.051, 0.0022, 8, 56), new THREE.MeshPhysicalMaterial({ color: piece.color2, roughness: 0.55, sheen: 0.5 }));
  pip.rotation.x = Math.PI / 2;
  pip.position.y = 0.0005;
  g.add(pip);
  g.position.set(0.012, 0.414, -0.006);
  g.rotation.set(-0.12, 0, -0.32);
  g.updateMatrixWorld(true);
  for (const { geo, mat: m } of groupByMat(place(g, [0, 0, 0], [0, 0, 1], { lift: 0 }))) it.mesh(hg, geo, m);
  if (piece.accent) {
    const p = new THREE.Vector3(-0.045, 0.006, 0.026).applyMatrix4(g.matrixWorld);
    it.accentRigid(hg, piece.accent, piece, p.toArray(), new THREE.Vector3(-0.6, 0.2, 0.8).normalize().toArray(), { scale: 1.05 });
  }
  it.zones[ZONE.crown] = 0.45;
  it.ear = { droop: 0.1, fold: 0.15, scale: 1 };
  return it;
};

BUILD['flat-cap'] = (bear, piece) => {
  const it = new Item(bear, 'head');
  const hg = it.boneGroup('head');
  const cap = headCap(bear, { pitch: 0.32, thMax: 0.9, offset: 0.0085, puff: 0.004, cuffFrom: 0.9, ku: 10, kv: 5, holes: true });
  const mat = fabric(piece, { knit: false });
  it.mesh(hg, cap.geo, mat);
  // peak: a stiff half-ellipse brim at the front edge, angled down
  const f = cap.at(0.9, 0);
  const sh = new THREE.Shape();
  sh.absellipse(0, 0, 0.052, 0.032, 0, Math.PI, false);
  const pg = new THREE.ExtrudeGeometry(sh, { depth: 0.0022, bevelEnabled: true, bevelThickness: 0.0008, bevelSize: 0.0008, bevelSegments: 2, curveSegments: 24 });
  pg.rotateX(Math.PI / 2 + 0.35);
  pg.translate(f.p[0], f.p[1] - 0.002, f.p[2] - 0.006);
  scaleUV(pg.attributes.uv.array, 18, 18);
  it.mesh(hg, pg, mat);
  const top = cap.at(0.06, Math.PI);
  it.accentRigid(hg, 'button', piece, top.p, top.n, { scale: 0.9 });
  if (piece.accent && piece.accent !== 'buttons') {
    const a = cap.at(0.8, 0.55);
    it.accentRigid(hg, piece.accent, piece, a.p, a.n);
  }
  it.zones[ZONE.crown] = 0.25;
  return it;
};

BUILD['top-hat'] = (bear, piece) => {
  const it = new Item(bear, 'head');
  const hg = it.boneGroup('head');
  const mat = fabric(piece, { knit: false, side: THREE.FrontSide });
  const g = new THREE.Group();
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.037, 0.033, 0.066, 40, 1, false), mat);
  crown.position.y = 0.035;
  const brimP = [new THREE.Vector2(0.03, 0.0), new THREE.Vector2(0.05, -0.001), new THREE.Vector2(0.058, 0.004), new THREE.Vector2(0.06, 0.0075), new THREE.Vector2(0.057, 0.0035), new THREE.Vector2(0.048, 0.0028), new THREE.Vector2(0.03, 0.003)];
  const brim = new THREE.Mesh(new THREE.LatheGeometry(brimP, 48), mat);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.0337, 0.0334, 0.013, 40, 1, true), new THREE.MeshPhysicalMaterial({ color: piece.color2, roughness: 0.4, sheen: 0.8, sheenColor: new THREE.Color(piece.color2), side: THREE.DoubleSide }));
  band.position.y = 0.0095;
  g.add(crown, brim, band);
  g.position.set(-0.012, 0.418, -0.004);
  g.rotation.set(-0.1, 0, 0.2);
  g.updateMatrixWorld(true);
  for (const { geo, mat: m } of groupByMat(place(g, [0, 0, 0], [0, 0, 1], { lift: 0 }))) it.mesh(hg, geo, m);
  if (piece.accent) {
    const p = new THREE.Vector3(0.028, 0.0095, 0.022).applyMatrix4(g.matrixWorld);
    it.accentRigid(hg, piece.accent, piece, p.toArray(), new THREE.Vector3(0.75, 0.05, 0.65).normalize().toArray(), { scale: 1 });
  }
  it.zones[ZONE.crown] = 0.6;
  return it;
};

BUILD['sun-hat'] = (bear, piece) => {
  const it = new Item(bear, 'head');
  const hg = it.boneGroup('head');
  const straw = fabric(piece, { knit: false, pattern: 'herringbone', color: piece.color, color2: '#' + new THREE.Color(piece.color).multiplyScalar(0.8).getHexString() });
  const g = new THREE.Group();
  const cp = [];
  for (let i = 0; i <= 12; i++) {
    const a = (i / 12) * Math.PI * 0.5;
    cp.push(new THREE.Vector2(0.0001 + Math.cos(a) * 0.072, Math.sin(a) * 0.05));
  }
  cp.reverse();
  const crown = new THREE.Mesh(new THREE.LatheGeometry(cp, 48), straw);
  const bp = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    bp.push(new THREE.Vector2(0.07 + t * 0.075, -t * t * 0.018));
  }
  const brim = new THREE.Mesh(new THREE.LatheGeometry(bp, 64), straw);
  const rib = new THREE.Mesh(new THREE.CylinderGeometry(0.0725, 0.0735, 0.014, 48, 1, true), fabric(piece, { knit: false, color: piece.color2, color2: piece.color, side: THREE.DoubleSide }));
  rib.position.y = 0.007;
  g.add(crown, brim, rib);
  scaleUV(crown.geometry.attributes.uv.array, 14, 4);
  scaleUV(brim.geometry.attributes.uv.array, 20, 3);
  scaleUV(rib.geometry.attributes.uv.array, 10, 0.4);
  g.position.set(0, 0.408, -0.012);
  g.rotation.set(-0.16, 0, 0.05);
  g.updateMatrixWorld(true);
  for (const { geo, mat: m } of groupByMat(place(g, [0, 0, 0], [0, 0, 1], { lift: 0 }))) it.mesh(hg, geo, m);
  const kind = piece.accent || 'flower';
  const p = new THREE.Vector3(0.05, 0.008, 0.052).applyMatrix4(g.matrixWorld);
  it.accentRigid(hg, kind, piece, p.toArray(), new THREE.Vector3(0.7, 0.05, 0.7).normalize().toArray(), { scale: 1.25 });
  it.zones[ZONE.crown] = 0.35;
  it.ear = { droop: 0.55, fold: 0.25, scale: 0.92 };
  return it;
};

BUILD['flower-crown'] = (bear, piece) => {
  const it = new Item(bear, 'head');
  const hg = it.boneGroup('head');
  const f = bear.body.fields.head;
  const pole = new THREE.Vector3(0, Math.cos(0.32), -Math.sin(0.32));
  const e1 = new THREE.Vector3(1, 0, 0), e2 = new THREE.Vector3().crossVectors(e1, pole).normalize(); // e2 ~ forward
  const list = [];
  const cache = new Map();
  const leaf = new THREE.MeshPhysicalMaterial({ color: '#4c6e3a', roughness: 0.5, sheen: 0.4 });
  const lg = new THREE.SphereGeometry(0.0085, 10, 6);
  const N = 14;
  for (let i = 0; i < N; i++) {
    const ph = (i / N) * Math.PI * 2;
    const th = 0.98;
    const d = pole.clone().multiplyScalar(Math.cos(th)).addScaledVector(e2, Math.sin(th) * Math.cos(ph)).addScaledVector(e1, Math.sin(th) * Math.sin(ph)).normalize();
    const s = surfacePoint(f, 0.0068, HC, d.toArray());
    if (inEarSlot(...s.p, 0.008)) continue;
    if (i % 2 === 0) {
      const pc = { ...piece, color2: (i / 2) % 2 ? piece.color2 : piece.color };
      list.push(...place(accentObject('flower', pc, bear, cache), s.p, s.n, { scale: 2.1, roll: ph, lift: 0.002 }));
    } else {
      const l = new THREE.Mesh(lg, leaf);
      l.scale.set(1.3, 0.5, 0.25);
      const o = new THREE.Group();
      o.add(l);
      list.push(...place(o, s.p, s.n, { roll: ph + 0.8, lift: 0.0005 }));
    }
  }
  for (const { geo, mat } of groupByMat(list)) it.mesh(hg, geo, mat);
  return it;
};

BUILD['ear-bow'] = (bear, piece) => {
  const it = new Item(bear, 'head');
  const eg = it.boneGroup('earR');
  const mat = fabric(piece, { knit: false });
  const g = new THREE.Group();
  for (const s of [-1, 1]) {
    const loop = new THREE.Mesh(new THREE.TorusGeometry(0.0105, 0.0042, 10, 24), mat);
    loop.scale.set(1, 0.62, 0.55);
    loop.position.set(s * 0.0115, 0, 0);
    loop.rotation.z = s * 0.25;
    g.add(loop);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.0075, 0.022, 0.0016), mat);
    tail.position.set(s * 0.006, -0.012, -0.001);
    tail.rotation.z = s * 0.35;
    g.add(tail);
  }
  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 14, 10), new THREE.MeshPhysicalMaterial({ color: piece.color2, roughness: 0.45, sheen: 0.8, sheenColor: new THREE.Color(piece.color2) }));
  knot.scale.set(0.9, 1, 0.75);
  knot.position.z = 0.0015;
  g.add(knot);
  scaleUV(g.children[0].geometry.attributes.uv.array, 2, 1);
  // at the base of his right ear, on the front of the ear, tilted to follow it
  const s = 1, B = EAR_B[1].B, c = EAR_B[1].c;
  const toW = (lx, ly, lz) => [c[0] + B[0] * lx + B[1] * ly + B[2] * lz, c[1] + B[3] * lx + B[4] * ly + B[5] * lz, c[2] + B[6] * lx + B[7] * ly + B[8] * lz];
  const p = toW(-0.02 * s, -0.008, 0.009);
  const n = new THREE.Vector3(B[2], B[5], B[8]).add(new THREE.Vector3(0.1, 0.25, 0.5)).normalize().toArray();
  const list = place(g, p, n, { roll: -0.45, lift: 0.006, scale: 1.55 });
  for (const { geo, mat: m } of groupByMat(list)) it.mesh(eg, geo, m);
  if (piece.accent) it.accentRigid(eg, piece.accent, piece, p, n, { lift: 0.0135, scale: 1.1 });
  return it;
};

BUILD.earmuffs = (bear, piece) => {
  const it = new Item(bear, 'head');
  const hg = it.boneGroup('head');
  const anchors = [];
  for (const { B, c } of EAR_B) {
    const n = [B[2], B[5], B[8]];
    const p = [c[0] + n[0] * 0.006, c[1] - 0.004 + n[1] * 0.006, c[2] + n[2] * 0.006];
    const pom = bear.makePompom(piece.color, 0.031, 0.01);
    pom.group.position.set(...p);
    pom.group.quaternion.setFromUnitVectors(Z, new THREE.Vector3(...n));
    pom.group.scale.set(1, 1.05, 0.72);
    pom.group.traverse((m) => (m.userData.sharedMat = true));
    hg.add(pom.group);
    it.disposers.push(() => pom.dispose());
    anchors.push({ p, n });
  }
  // headband over the crown
  const f = bear.body.fields.head;
  const pts = [];
  for (let i = 0; i <= 16; i++) {
    const a = -1.15 + (i / 16) * 2.3;
    const d = [Math.sin(a), Math.cos(a), -0.12];
    const s = surfacePoint(f, 0.0105, HC, new THREE.Vector3(...d).normalize().toArray());
    pts.push(new THREE.Vector3(...s.p));
  }
  pts[0].lerp(new THREE.Vector3(...anchors[0].p), 0.6);
  pts[16].lerp(new THREE.Vector3(...anchors[1].p), 0.6);
  const band = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.0034, 8, false);
  band.scale(1, 1, 1);
  it.mesh(hg, band, new THREE.MeshPhysicalMaterial({ color: piece.color2, roughness: 0.4, clearcoat: 0.5, sheen: 0.4 }));
  if (piece.accent) it.accentRigid(hg, piece.accent, piece, anchors[1].p, anchors[1].n, { lift: 0.024, scale: 1.2 });
  it.zones[ZONE.ear] = 0.2;
  it.ear = { droop: 0.15, fold: 0.1, scale: 0.45 };
  return it;
};

BUILD.antlers = (bear, piece) => {
  const it = new Item(bear, 'head');
  const hg = it.boneGroup('head');
  const felt = new THREE.MeshPhysicalMaterial({ color: piece.color, roughness: 0.85, sheen: 1, sheenRoughness: 0.5, sheenColor: new THREE.Color(piece.color).lerp(new THREE.Color('#ffffff'), 0.4) });
  const list = [];
  const seg = (a, b, r1, r2) => {
    const A = new THREE.Vector3(...a), Bv = new THREE.Vector3(...b);
    const len = A.distanceTo(Bv);
    const g = new THREE.CylinderGeometry(r2, r1, len, 12, 1, false);
    g.translate(0, len / 2, 0);
    const o = new THREE.Mesh(g, felt);
    o.position.copy(A);
    o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), Bv.clone().sub(A).normalize());
    const cap = new THREE.Mesh(new THREE.SphereGeometry(r2, 12, 8), felt);
    cap.position.copy(Bv);
    const g2 = new THREE.Group();
    g2.add(o, cap);
    list.push(...place(g2, [0, 0, 0], [0, 0, 1], { lift: 0 }));
  };
  for (const s of [-1, 1]) {
    const base = [s * 0.036, 0.418, -0.012];
    const mid = [s * 0.05, 0.458, -0.02];
    const top = [s * 0.072, 0.49, -0.024];
    seg(base, mid, 0.0072, 0.0062);
    seg(mid, top, 0.0062, 0.005);
    seg([s * 0.047, 0.45, -0.018], [s * 0.032, 0.475, -0.008], 0.0048, 0.0042);
    seg([s * 0.062, 0.475, -0.022], [s * 0.086, 0.478, -0.006], 0.0045, 0.0038);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0082, 0.0025, 8, 20), new THREE.MeshPhysicalMaterial({ color: piece.color2, roughness: 0.45, sheen: 0.8, sheenColor: new THREE.Color(piece.color2) }));
    ring.position.set(...base);
    ring.position.y += 0.004;
    ring.rotation.x = Math.PI / 2;
    const g2 = new THREE.Group();
    g2.add(ring);
    list.push(...place(g2, [0, 0, 0], [0, 0, 1], { lift: 0 }));
  }
  for (const { geo, mat } of groupByMat(list)) it.mesh(hg, geo, mat);
  if (piece.accent) it.accentRigid(hg, piece.accent, piece, [0.04, 0.424, 0.0], [0.2, 0.3, 0.93], { scale: 1.05 });
  return it;
};

// ------------------------------------------------------------------------------------------------ neck pieces
BUILD.scarf = (bear, piece) => {
  const it = new Item(bear, 'neck');
  const sc = new Scarf(bear, { color: piece.color, stripe: piece.color2, pattern: piece.pattern, c2: piece.color2, bell: piece.accent === 'bell', bellColor: GOLD });
  it.scarf = sc;
  if (sc.bell) sc.bell.scale.setScalar(1.45);
  it.disposers.push(() => sc.dispose());
  if (piece.accent && piece.accent !== 'bell') {
    const cg = it.boneGroup('chest');
    const k = sc.knot;
    it.accentRigid(cg, piece.accent, piece, [k.x - 0.004, k.y + 0.006, k.z + 0.006], [0.25, 0.15, 1], { scale: 1.1 });
  }
  it.update = (dt, P, shown) => {
    sc.setVisible(shown);
    if (shown) sc.update(dt, P);
  };
  it.setVisible = (v) => sc.setVisible(v);
  it.zones[ZONE.neck] = 0.6;
  return it;
};

// A band round the neck (bind space): ellipse centre line, rounded cross-section.
function neckBand({ y = 0.249, rx = 0.071, rz = 0.066, z0 = 0.004, h = 0.012, t = 0.005, W = 64, tilt = 0.05 }) {
  const C = 10;
  const pos = [], nrm = [], uv = [], idx = [];
  for (let i = 0; i <= W; i++) {
    const a = (i / W) * Math.PI * 2;
    const cx = Math.sin(a) * rx, cz = z0 + Math.cos(a) * rz;
    const cy = y - Math.cos(a) * tilt * 0.12; // a little lower at the front
    const ox = Math.sin(a) / rx, oz = Math.cos(a) / rz;
    const ol = Math.hypot(ox, oz);
    for (let k = 0; k <= C; k++) {
      const b = (k / C) * Math.PI * 2;
      const nx = (ox / ol) * Math.cos(b), ny = Math.sin(b), nz = (oz / ol) * Math.cos(b);
      pos.push(cx + nx * t, cy + ny * h * 0.5, cz + nz * t);
      nrm.push(nx, ny, nz);
      uv.push((i / W) * 14, (k / C) * 0.6);
    }
  }
  for (let i = 0; i < W; i++)
    for (let k = 0; k < C; k++) {
      const a = i * (C + 1) + k, b = a + C + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  return geoFrom(new Float32Array(pos), new Float32Array(nrm), new Float32Array(uv), idx);
}

BUILD['bow-tie'] = (bear, piece) => {
  const it = new Item(bear, 'neck');
  const cg = it.boneGroup('chest');
  const mat = fabric(piece, { knit: false });
  const g = new THREE.Group();
  for (const s of [-1, 1]) {
    const w = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0115, 0.022, 16, 3), mat);
    const p = w.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const yy = p.getY(i) / 0.022 + 0.5;
      p.setX(i, p.getX(i) * (1 - 0.25 * Math.sin(yy * Math.PI)));
      p.setZ(i, p.getZ(i) * 0.45);
    }
    w.geometry.computeVertexNormals();
    w.rotation.z = -s * Math.PI / 2;
    w.position.x = s * 0.012;
    g.add(w);
  }
  const knot = new THREE.Mesh(new RoundedBoxGeometry(0.0085, 0.009, 0.007, 2, 0.0025), new THREE.MeshPhysicalMaterial({ color: piece.color2, roughness: 0.45, sheen: 0.7, sheenColor: new THREE.Color(piece.color2) }));
  knot.position.z = 0.0015;
  g.add(knot);
  const p = surfacePoint(bear.body.fields.torso, 0.007, [0, 0.232, 0], [0, 0, 1]);
  const list = place(g, p.p, [0, 0.25, 1], { lift: 0.004, scale: 1.45 });
  for (const { geo, mat: m } of groupByMat(list)) it.mesh(cg, geo, m);
  if (piece.accent === 'brooch') it.accentRigid(cg, 'brooch', piece, p.p, [0, 0.25, 1], { lift: 0.013, scale: 0.9 });
  it.zones[ZONE.neck] = 0.75;
  return it;
};

BUILD.neckerchief = (bear, piece) => {
  const it = new Item(bear, 'neck');
  const cg = it.boneGroup('chest');
  const mat = fabric(piece, { knit: false });
  it.mesh(cg, neckBand({ h: 0.014, t: 0.0042, rx: 0.071, rz: 0.066, y: 0.246 }), mat);
  // the triangle point hanging down his chest, laid on the fur
  const tf = bear.body.fields.torso;
  const R = 9, Cn = 12;
  const pos = [], nrm = [], uv = [], idx = [];
  for (let j = 0; j <= R; j++) {
    const v = j / R;
    for (let i = 0; i <= Cn; i++) {
      const u = i / Cn - 0.5;
      const x = u * 2 * 0.058 * (1 - v);
      const y = 0.243 - v * 0.085;
      const s = torsoFront(tf, 0.0082 + 0.002 * Math.sin(Math.PI * (u + 0.5)) * (1 - v), x, y);
      pos.push(...s.p);
      nrm.push(...s.n);
      uv.push(u * 4, v * 4);
    }
  }
  for (let j = 0; j < R; j++)
    for (let i = 0; i < Cn; i++) {
      const a = j * (Cn + 1) + i, b = a + Cn + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  it.mesh(cg, geoFrom(new Float32Array(pos), new Float32Array(nrm), new Float32Array(uv), idx), mat);
  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.009, 14, 10), mat);
  knot.scale.set(1.1, 0.8, 0.6);
  const kp = torsoFront(tf, 0.012, 0.0, 0.244);
  const kg = new THREE.Group();
  kg.add(knot);
  for (const { geo, mat: m } of groupByMat(place(kg, kp.p, kp.n, { lift: 0.002 }))) it.mesh(cg, geo, m);
  if (piece.accent) it.accentRigid(cg, piece.accent, piece, kp.p, kp.n, { lift: 0.008, scale: 0.9 });
  it.zones[ZONE.neck] = 0.55;
  it.zones[ZONE.chestTop] = 0.75;
  return it;
};

BUILD['bell-collar'] = (bear, piece) => {
  const it = new Item(bear, 'neck');
  const cg = it.boneGroup('chest');
  const mat = fabric(piece, { knit: false });
  it.mesh(cg, neckBand({ h: 0.017, t: 0.0055, rx: 0.073, rz: 0.068, y: 0.244 }), mat);
  const bell = makeBell(piece.color2 || GOLD);
  bell.scale.setScalar(2.3);
  bell.position.set(0, 0.222, 0.083);
  cg.add(bell);
  it.objects.push(bell);
  it.bell = bell;
  it.update = (dt, P) => {
    const C = bear.ch;
    bell.rotation.z = clamp(-C.spineRoll.v * 0.4 - C.rootX.v * 8, -0.7, 0.7);
    bell.rotation.x = clamp(C.spinePitch.v * 0.5 + C.rootY.v * 6, -0.7, 0.7);
  };
  if (piece.accent) it.accentRigid(cg, piece.accent, piece, [0.03, 0.244, 0.074], [0.4, 0.1, 0.9], { scale: 1 });
  it.zones[ZONE.neck] = 0.6;
  return it;
};

// ------------------------------------------------------------------------------------------------ body pieces
function torsoGarment(bear, { offset, keep, bump, ku = 12, kv = 7.5, seg = [80, 62], armGap = 0.003 }) {
  const F = bear.body.fields;
  const sc = sculptSphere(F.torso, { c: [0, 0.12, 0], seg, s: [1, 1.15, 0.95], offset });
  if (bump) bumpAlong(sc, bump);
  // cut where an arm or a leg always covers it (not just where they lie when he sits: body.js limbHolds)
  const [aL, aR] = F.hold.arms, [lL, lR] = F.hold.legs;
  const { index } = cutMesh(sc.pos, sc.index, sc.count, (x, y, z) => keep(x, y, z) && Math.min(aL(x, y, z, armGap), aR(x, y, z, armGap)) > armGap && Math.min(lL(x, y, z, 0.002), lR(x, y, z, 0.002)) > 0.002);
  scaleUV(sc.uv, ku, kv);
  return skin(geoFrom(sc.pos, sc.nrm, sc.uv, index), torsoW(bear.body.skel.index));
}

function sleeve(bear, s, { offset, tMax = 0.74, cuff = 0.0018 }) {
  const F = bear.body.fields;
  const af = F.arms[s < 0 ? 0 : 1];
  const sc = sculptCapsule(af, { a: [s * 0.075, 0.22, -0.002], b: [s * 0.132, 0.068, 0.056], seg: [40, 30, 8], up: [0, 0, 1], offset });
  const W = armW(bear.body.skel.index, s);
  bumpAlong(sc, (x, y, z) => cuff * smooth((W.t(x, y, z) - (tMax - 0.08)) / 0.02));
  const inTorso = F.hold.torsoFromArm[s < 0 ? 0 : 1];
  const { index } = cutMesh(sc.pos, sc.index, sc.count, (x, y, z) => W.t(x, y, z) < tMax && inTorso(x, y, z, offset * 0.55) > offset * 0.55);
  scaleUV(sc.uv, 4, 4);
  return skin(geoFrom(sc.pos, sc.nrm, sc.uv, index), W);
}

function buttonsDown(it, bear, piece, off, x, ys) {
  const tf = bear.body.fields.torso;
  const tw = torsoW(bear.body.skel.index);
  const list = [];
  for (const y of ys) {
    const s = torsoFront(tf, off, x, y);
    const w = tw(...s.p);
    for (const e of place(accentObject('button', piece, bear), s.p, s.n, { lift: 0.0006 })) list.push({ ...e, w });
  }
  // one skinned mesh for all the buttons (each button rigid with its own weights)
  const geos = [];
  let mat = null;
  for (const e of list) {
    const g = e.geo.index ? e.geo.toNonIndexed() : e.geo;
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    skin(g, () => e.w);
    geos.push(g);
    mat = e.mat;
  }
  if (geos.length) it.skinned(mergeGeometries(geos), mat, { shadow: false }).userData.small = true;
}

BUILD.waistcoat = (bear, piece) => {
  const it = new Item(bear, 'body');
  const off = 0.0062;
  const vHalf = (y) => (y < 0.135 ? 0 : 0.046 * smooth((y - 0.135) / 0.1));
  const hem = (x, z) => (z > 0 ? 0.066 - 0.024 * smooth(1 - Math.abs(x) / 0.075) * smooth(z / 0.05) : 0.072);
  const geo = torsoGarment(bear, {
    offset: off,
    keep: (x, y, z) => y > hem(x, z) && y < 0.236 && !(z > 0 && Math.abs(x) < vHalf(y)) && !(z > 0.02 && Math.abs(x) < 0.0045 && y < 0.07),
  });
  const mat = fabric(piece, { knit: false });
  it.skinned(geo, mat, { shadow: false });
  buttonsDown(it, bear, piece, off + 0.001, 0, [0.124, 0.104, 0.084]);
  if (piece.accent && piece.accent !== 'buttons') {
    const s = torsoFront(bear.body.fields.torso, off, 0.04, 0.178);
    it.accentSkinned(piece.accent, piece, s.p, s.n, torsoW(bear.body.skel.index), { scale: 1.05, lift: 0.002 });
  }
  it.zones[ZONE.chestTop] = 0.45;
  it.zones[ZONE.belly] = 0.4;
  return it;
};

function knitTop(bear, piece, { open }) {
  const it = new Item(bear, 'body');
  const off = 0.0068;
  const hemY = 0.046;
  const keep = open ? (x, y, z) => y > hemY && y < 0.238 && !(z > 0 && Math.abs(x) < 0.0055 + 0.034 * smooth((y - 0.17) / 0.07)) : (x, y, z) => y > hemY && y < 0.234;
  const bump = (x, y, z) => 0.0018 * smooth(1 - (y - hemY) / 0.012) + (open ? 0.0012 * (z > 0 ? smooth(1 - (Math.abs(x) - 0.0055 - 0.034 * smooth((y - 0.17) / 0.07)) / 0.008) : 0) : 0.0018 * smooth((y - 0.224) / 0.008));
  const mat = fabric(piece, { knit: true });
  it.skinned(torsoGarment(bear, { offset: off, keep, bump, armGap: 0.0025 }), mat, { shadow: false });
  for (const s of [-1, 1]) it.skinned(sleeve(bear, s, { offset: off - 0.0004, tMax: 0.73 }), mat, { shadow: false });
  if (open) buttonsDown(it, bear, piece, off + 0.002, 0.0085, [0.165, 0.138, 0.111, 0.084, 0.06]);
  const acc = piece.accent && piece.accent !== 'buttons' ? piece.accent : null;
  if (acc) {
    const s = torsoFront(bear.body.fields.torso, off, open ? 0.04 : 0, open ? 0.17 : 0.16);
    it.accentSkinned(acc, piece, s.p, s.n, torsoW(bear.body.skel.index), { scale: open ? 1.05 : 1.6, lift: 0.0015 });
  }
  it.zones[ZONE.chestTop] = 0.35;
  it.zones[ZONE.belly] = 0.35;
  it.zones[ZONE.armUp] = 0.3;
  it.zones[ZONE.armLow] = 0.4;
  return it;
}
BUILD.cardigan = (bear, piece) => knitTop(bear, piece, { open: true });
BUILD.jumper = (bear, piece) => knitTop(bear, piece, { open: false });

// ------------------------------------------------------------------------------------------------ back pieces
BUILD.cape = (bear, piece) => {
  const it = new Item(bear, 'back');
  const F = bear.body.fields;
  const body = (x, y, z) => Math.min(F.torso(x, y, z), F.arms[0](x, y, z), F.arms[1](x, y, z), F.legs[0](x, y, z), F.legs[1](x, y, z));
  const R = 22, Cn = 40;
  const pos = new Float32Array((R + 1) * (Cn + 1) * 3), nrm = new Float32Array(pos.length), uv = new Float32Array((R + 1) * (Cn + 1) * 2);
  const span = 2.2; // radians either side of the back
  let k = 0;
  for (let j = 0; j <= R; j++) {
    const v = j / R;
    const y = 0.246 - v * 0.236;
    for (let i = 0; i <= Cn; i++) {
      const u = i / Cn * 2 - 1;
      const ph = Math.PI + u * (span - 0.35 * v); // PI = straight back (-z)
      const d = [Math.sin(ph), 0, Math.cos(ph)];
      // march out from the axis until clear of the body (shoulders, arms, tummy)
      // come in from outside until close to the body (the outer envelope: shoulders, arms, tummy)
      let r = 0.3;
      const zc = -0.005;
      const clear = 0.007 + v * 0.012;
      while (r > 0.02 && body(d[0] * r, y, zc + d[2] * r) > clear) r -= 0.002;
      // fall straight down from the shoulders: never tuck inward below them, flare a little at the hem
      r += v * v * 0.03 + Math.sin(u * 7.5) * 0.004 * v;
      pos[k * 3] = d[0] * r;
      pos[k * 3 + 1] = y + (v > 0.95 ? 0 : 0);
      pos[k * 3 + 2] = zc + d[2] * r;
      k++;
    }
  }
  // smooth radii across each row (soft folds rather than lumps), then down each column so it hangs
  {
    const rr = new Float32Array(Cn + 1);
    for (let j = 0; j <= R; j++)
      for (let pass = 0; pass < 4; pass++) {
        for (let i = 0; i <= Cn; i++) {
          const a = (j * (Cn + 1) + i) * 3;
          rr[i] = Math.hypot(pos[a], pos[a + 2] + 0.005);
        }
        for (let i = 1; i < Cn; i++) {
          const a = (j * (Cn + 1) + i) * 3;
          const r2 = Math.max(rr[i], (rr[i - 1] + 2 * rr[i] + rr[i + 1]) / 4);
          const sc = r2 / rr[i];
          pos[a] *= sc;
          pos[a + 2] = (pos[a + 2] + 0.005) * sc - 0.005;
        }
      }
  }
  for (let pass = 0; pass < 2; pass++)
    for (let i = 0; i <= Cn; i++)
      for (let j = 1; j <= R; j++) {
        const a = (j * (Cn + 1) + i) * 3, b = ((j - 1) * (Cn + 1) + i) * 3;
        const ra = Math.hypot(pos[a], pos[a + 2] + 0.005), rb = Math.hypot(pos[b], pos[b + 2] + 0.005);
        if (ra < rb - 0.002 && j > 4) {
          const s = (rb - 0.002) / ra;
          pos[a] *= s;
          pos[a + 2] = (pos[a + 2] + 0.005) * s - 0.005;
        }
      }
  const idx = [];
  for (let j = 0; j < R; j++)
    for (let i = 0; i < Cn; i++) {
      const a = j * (Cn + 1) + i, b = a + Cn + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  for (let j = 0; j <= R; j++)
    for (let i = 0; i <= Cn; i++) {
      uv[(j * (Cn + 1) + i) * 2] = (i / Cn) * 8;
      uv[(j * (Cn + 1) + i) * 2 + 1] = (j / R) * 5;
    }
  const geo = geoFrom(pos, nrm, uv, idx);
  geo.computeVertexNormals();
  const I = bear.body.skel.index;
  skin(geo, (x, y) => {
    const wc = smooth((y - 0.12) / 0.1);
    return [[I.chest, wc], [I.spine, 1 - wc]];
  });
  const mat = fabric(piece, { knit: false });
  const lining = new THREE.Color(piece.color2);
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uLining = { value: lining };
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uLining;').replace('#include <map_fragment>', '#include <map_fragment>\nif ( !gl_FrontFacing ) diffuseColor.rgb = uLining * 0.85;');
  };
  mat.customProgramCacheKey = () => 'cape-lining';
  it.skinned(geo, mat);
  // a cord across the front of the neck with the clasp
  const cg = it.boneGroup('chest');
  const a0 = new THREE.Vector3(pos[0], pos[1], pos[2]), a1 = new THREE.Vector3(pos[Cn * 3], pos[Cn * 3 + 1], pos[Cn * 3 + 2]);
  const front = surfacePoint(F.torso, 0.012, [0, 0.238, 0], [0, 0.1, 1]);
  const mid = new THREE.Vector3(...front.p);
  it.mesh(cg, new THREE.TubeGeometry(new THREE.CatmullRomCurve3([a0, a0.clone().lerp(mid, 0.5).add(new THREE.Vector3(0, -0.004, 0.012)), mid, a1.clone().lerp(mid, 0.5).add(new THREE.Vector3(0, -0.004, 0.012)), a1]), 32, 0.0017, 6, false), metal(GOLD));
  it.accentRigid(cg, piece.accent || 'brooch', piece, front.p, front.n, { scale: 1.2, lift: 0.002 });
  return it;
};

function strap(bear, path, { offset = 0.0085, width = 0.011, n = 48 }) {
  // path: [[phi, y], ...] around the torso axis; phi 0 = front (+z), positive toward +x
  const F = bear.body.fields;
  const body = (x, y, z) => Math.min(F.torso(x, y, z), F.arms[0](x, y, z), F.arms[1](x, y, z));
  const curve = new THREE.CatmullRomCurve3(path.map(([ph, y]) => new THREE.Vector3(ph, y, 0)));
  const pos = [], nrm = [], uv = [], idx = [];
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const c = curve.getPoint(i / n);
    const d = [Math.sin(c.x), 0, Math.cos(c.x)];
    const s = surfacePoint(body, offset, [0, c.y, -0.005], d);
    pts.push(s);
  }
  for (let i = 0; i <= n; i++) {
    const s = pts[i];
    const a = pts[Math.max(0, i - 1)].p, b = pts[Math.min(n, i + 1)].p;
    const t = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    const nn = new THREE.Vector3(...s.n);
    const w = new THREE.Vector3().crossVectors(t, nn).normalize().multiplyScalar(width / 2);
    for (const k of [-1, 1]) {
      pos.push(s.p[0] + w.x * k, s.p[1] + w.y * k, s.p[2] + w.z * k);
      nrm.push(nn.x, nn.y, nn.z);
      uv.push(k < 0 ? 0 : 1, i * 0.2);
    }
  }
  for (let i = 0; i < n; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  return { geo: geoFrom(new Float32Array(pos), new Float32Array(nrm), new Float32Array(uv), idx), pts };
}

BUILD.satchel = (bear, piece) => {
  const it = new Item(bear, 'back');
  const I = bear.body.skel.index;
  const strapMat = leather(piece.color2 && piece.color2 !== piece.color ? '#' + new THREE.Color(piece.color).multiplyScalar(0.7).getHexString() : piece.color);
  strapMat.side = THREE.DoubleSide;
  const st = strap(bear, [[1.45, 0.1], [0.75, 0.15], [-0.55, 0.228], [-1.5, 0.244], [-2.5, 0.225], [-3.6, 0.16], [-4.6, 0.1]], {});
  it.skinned(skin(st.geo, torsoW(I)), strapMat);
  // the bag at his right hip (screen right), hanging from the strap ends
  const body = piece.pattern === 'plain' ? leather(piece.color) : fabric(piece, { knit: false, side: THREE.FrontSide });
  const g = new THREE.Group();
  const bag = new THREE.Mesh(new RoundedBoxGeometry(0.016, 0.046, 0.056, 3, 0.006), body);
  const flap = new THREE.Mesh(new RoundedBoxGeometry(0.004, 0.03, 0.058, 2, 0.0016), body);
  flap.position.set(0.0095, 0.009, 0);
  const buckle = new THREE.Mesh(new THREE.TorusGeometry(0.0045, 0.0011, 6, 16), metal(piece.color2 || GOLD));
  buckle.rotation.y = Math.PI / 2;
  buckle.position.set(0.0122, -0.002, 0);
  g.add(bag, flap, buckle);
  g.position.set(0.118, 0.082, -0.004);
  g.rotation.set(0, 0, -0.08);
  g.updateMatrixWorld(true);
  const sg = it.boneGroup('spine');
  for (const { geo, mat } of groupByMat(place(g, [0, 0, 0], [0, 0, 1], { lift: 0 }))) it.mesh(sg, geo, mat);
  if (piece.accent && piece.accent !== 'buttons') {
    const p = new THREE.Vector3(0.0125, 0.012, 0).applyMatrix4(g.matrixWorld);
    it.accentRigid(sg, piece.accent, piece, p.toArray(), [1, 0, 0.1], { scale: 0.9 });
  }
  it.zones[ZONE.chestTop] = 0.8;
  return it;
};

BUILD.backpack = (bear, piece) => {
  const it = new Item(bear, 'back');
  const I = bear.body.skel.index;
  const body = piece.pattern === 'plain' ? new THREE.MeshPhysicalMaterial({ color: piece.color, roughness: 0.8, sheen: 0.6, sheenColor: new THREE.Color(piece.color).multiplyScalar(1.3) }) : fabric(piece, { knit: false, side: THREE.FrontSide });
  const trim = leather(piece.color2);
  trim.side = THREE.DoubleSide;
  for (const s of [-1, 1]) {
    const st = strap(bear, [[s * (Math.PI - 0.45), 0.19], [s * (Math.PI - 0.9), 0.235], [s * 1.45, 0.246], [s * 0.75, 0.215], [s * 0.85, 0.15]], { width: 0.01 });
    it.skinned(skin(st.geo, torsoW(I)), trim);
  }
  const g = new THREE.Group();
  const pack = new THREE.Mesh(new RoundedBoxGeometry(0.084, 0.098, 0.04, 3, 0.012), body);
  const flap = new THREE.Mesh(new RoundedBoxGeometry(0.086, 0.044, 0.044, 2, 0.01), trim);
  flap.position.set(0, 0.03, -0.002);
  const pocket = new THREE.Mesh(new RoundedBoxGeometry(0.05, 0.034, 0.012, 2, 0.005), body);
  pocket.position.set(0, -0.022, -0.023);
  g.add(pack, flap, pocket);
  g.position.set(0, 0.145, -0.108);
  g.rotation.x = 0.1;
  g.updateMatrixWorld(true);
  const cg = it.boneGroup('chest');
  for (const { geo, mat } of groupByMat(place(g, [0, 0, 0], [0, 0, 1], { lift: 0 }))) it.mesh(cg, geo, mat);
  if (piece.accent) {
    const p = new THREE.Vector3(0, 0.025, -0.0245).applyMatrix4(g.matrixWorld);
    it.accentRigid(cg, piece.accent === 'buttons' ? 'button' : piece.accent, piece, p.toArray(), [0, 0.1, -1], { scale: 1.2 });
  }
  return it;
};

// ------------------------------------------------------------------------------------------------ wardrobe
export class Wardrobe {
  constructor(bear) {
    this.bear = bear;
    this.items = [];
    this.key = 'null';
    this.neck = false;
    this.ear = { droop: 0, fold: 0, scale: 1 };
    this.zoneT = new Float32Array(8).fill(1);
  }
  set(outfit) {
    const clean = cleanOutfit3d(outfit);
    const key = JSON.stringify(clean);
    if (key === this.key) return;
    this.key = key;
    this.clear();
    if (clean) {
      for (const piece of clean.pieces) {
        try {
          const it = BUILD[piece.type]?.(this.bear, piece);
          if (it) {
            it.piece = piece;
            this.items.push(it);
          }
        } catch (e) {
          console.warn('outfit piece failed', piece.type, e);
        }
      }
    }
    this.neck = this.items.some((i) => i.slot === 'neck');
    this.applyQuality();
    this.update(0, this.bear.posed, 0, true);
  }
  clear() {
    for (const it of this.items) it.dispose();
    this.items = [];
    this.neck = false;
  }
  setQuality() {
    this.applyQuality();
  }
  applyQuality() {
    const low = this.bear.quality === 'low';
    for (const it of this.items) for (const o of it.objects) o.traverse((m) => m.isMesh && m.userData.small && (m.castShadow = !low));
  }
  update(dt, P, capOn, snap = false) {
    const nightcap = capOn > 0.5;
    const zt = this.zoneT.fill(1);
    let droop = 0, fold = 0, scale = 1;
    for (const it of this.items) {
      const shown = !(it.slot === 'head' && nightcap);
      if (it.shown !== shown) {
        it.shown = shown;
        if (it.setVisible) it.setVisible(shown);
      }
      if (!snap) it.update?.(dt, P, shown);
      if (!shown) continue;
      for (const k in it.zones) zt[k] = Math.min(zt[k], it.zones[k]);
      if (it.ear) {
        droop = Math.max(droop, it.ear.droop);
        fold = Math.max(fold, it.ear.fold);
        scale = Math.min(scale, it.ear.scale);
      }
    }
    if (nightcap) zt[ZONE.crown] = Math.min(zt[ZONE.crown], 0.4);
    const Zv = this.bear.fu.uZone.value;
    const k = snap ? 1 : 1 - Math.exp(-(dt || 0) * 10);
    for (let i = 0; i < 8; i++) Zv[i] += (zt[i] - Zv[i]) * k;
    const e = this.ear;
    e.droop += (droop - e.droop) * k;
    e.fold += (fold - e.fold) * k;
    e.scale += (scale - e.scale) * k;
  }
  dispose() {
    this.clear();
  }
}

export { TYPES };
