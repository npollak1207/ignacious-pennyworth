// Small helpers shared by the room modules: seeded randomness, geometry builders with UVs in metres,
// merging, and colour easing without allocations.
import { THREE } from '../stage.js';
import { mergeGeometries } from '../../../vendor/three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from '../../../vendor/three/addons/geometries/RoundedBoxGeometry.js';

export { THREE, mergeGeometries, RoundedBoxGeometry };

// Mulberry32: a tiny deterministic generator so the room looks the same every time.
export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// A box whose UVs are measured in metres (so tiling textures keep their scale on every face).
export function box(w, h, d, x = 0, y = 0, z = 0, { round = 0, seg = 2, uv = 1 } = {}) {
  const g = round > 0 ? new RoundedBoxGeometry(w, h, d, seg, Math.min(round, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4)) : new THREE.BoxGeometry(w, h, d);
  metreUV(g, uv);
  g.translate(x, y, z);
  return g;
}

// Planar UVs from the normal's dominant axis, in metres * scale. Works for any geometry (boxes, lathes, extrusions).
export function metreUV(g, scale = 1) {
  const p = g.attributes.position;
  const n = g.attributes.normal || (g.computeVertexNormals(), g.attributes.normal);
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i));
    const ay = Math.abs(n.getY(i));
    const az = Math.abs(n.getZ(i));
    let u, v;
    if (ay >= ax && ay >= az) {
      u = p.getX(i);
      v = p.getZ(i);
    } else if (ax >= az) {
      u = p.getZ(i);
      v = p.getY(i);
    } else {
      u = p.getX(i);
      v = p.getY(i);
    }
    uv[i * 2] = u * scale;
    uv[i * 2 + 1] = v * scale;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

// Merges geometries after making them compatible (non-indexed, position/normal/uv only).
export function merge(list) {
  const clean = list.filter(Boolean).map((g) => {
    let x = g.index ? g.toNonIndexed() : g;
    if (!x.attributes.normal) x.computeVertexNormals();
    if (!x.attributes.uv) metreUV(x);
    for (const k of Object.keys(x.attributes)) if (!['position', 'normal', 'uv'].includes(k)) x.deleteAttribute(k);
    x.morphAttributes = {};
    x.clearGroups();
    return x;
  });
  if (!clean.length) return new THREE.BufferGeometry();
  return mergeGeometries(clean, false);
}

// A moulding profile (array of [out, up] points, metres) extruded along +X for `len`, starting at x0.
// The profile's "out" axis becomes +Z (away from the wall), "up" becomes +Y.
export function moulding(profile, len, x0 = 0, y0 = 0, z0 = 0) {
  const s = new THREE.Shape();
  s.moveTo(0, profile[0][1]);
  for (const [o, u] of profile) s.lineTo(o, u);
  s.lineTo(0, profile[profile.length - 1][1]);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false, curveSegments: 6 });
  // shape X -> world +Z, extrusion +Z -> world -X
  g.rotateY(-Math.PI / 2);
  g.translate(x0 + len, y0, z0);
  g.computeVertexNormals();
  metreUV(g);
  return g;
}

// A vertical moulding: the same profile run up the wall (extruded along +Y from y0). `side` = -1 puts the
// profile's "up" axis toward -X (a casing on the right of an opening), +1 toward +X (on the left).
export function mouldingUp(profile, len, x, y0, z0, side = 1) {
  const g = moulding(profile, len, 0, 0, 0);
  g.rotateZ(side > 0 ? -Math.PI / 2 : Math.PI / 2);
  // after rotation the run is along -Y (side>0) or +Y (side<0); normalise to start at y0
  g.computeBoundingBox();
  g.translate(x, y0 - g.boundingBox.min.y, z0);
  metreUV(g);
  return g;
}

// A lathe (profile [r, y]) with planar top-down UVs in metres.
export function lathe(points, seg = 32, phiStart = 0, phiLen = Math.PI * 2) {
  const g = new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(Math.max(0, r), y)), seg, phiStart, phiLen);
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, Math.atan2(p.getZ(i), p.getX(i)) * 0.05 + 0.5, p.getY(i));
  return g;
}

// Exponential easing toward a target, frame-rate independent. k ~ 1/seconds.
export const ease = (cur, target, dt, k = 1.6) => cur + (target - cur) * (1 - Math.exp(-dt * k));

export function easeColor(cur, target, dt, k = 1.6) {
  const f = 1 - Math.exp(-dt * k);
  cur.r += (target.r - cur.r) * f;
  cur.g += (target.g - cur.g) * f;
  cur.b += (target.b - cur.b) * f;
  return cur;
}

export const col = (hex) => new THREE.Color(hex);

// Makes every mesh in a group cast/receive shadows as asked.
export function shadows(obj, cast, receive = true) {
  obj.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = cast;
      o.receiveShadow = receive;
    }
  });
  return obj;
}

export function mesh(geo, mat, { cast = false, receive = true, name } = {}) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = receive;
  if (name) m.name = name;
  return m;
}
