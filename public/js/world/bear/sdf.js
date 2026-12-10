// Signed-distance sculpting. Each body part is described as a smooth blend of soft primitives (ellipsoids,
// tapered capsules) and turned into a clean mesh by pushing a template surface (a sphere or a capsule wrapped
// around the part's core) out along its rays until it meets the distance-field surface. Normals come from
// the field's gradient, so the result is perfectly smooth with no seams, at whatever density we ask for.
//
// All functions take plain numbers (no vectors), so a part's field can be evaluated thousands of times at
// start-up without creating garbage.

export function smin(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
export function smax(a, b, k) {
  return -smin(-a, -b, k);
}

// Rotation basis from yaw (Y), pitch (X), roll (Z) in radians, applied as R = Ry * Rx * Rz.
// Returned as a 9-array, row-major, mapping LOCAL -> WORLD. Use toLocal() for the inverse.
export function basis(yaw = 0, pitch = 0, roll = 0) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cx = Math.cos(pitch), sx = Math.sin(pitch);
  const cz = Math.cos(roll), sz = Math.sin(roll);
  // Rz
  const z = [cz, -sz, 0, sz, cz, 0, 0, 0, 1];
  const x = [1, 0, 0, 0, cx, -sx, 0, sx, cx];
  const y = [cy, 0, sy, 0, 1, 0, -sy, 0, cy];
  return mul3(y, mul3(x, z));
}
export function mul3(a, b) {
  const r = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return r;
}

// Ellipsoid (approximate but well-behaved distance), optionally rotated by basis B (local -> world).
export function ellipsoid(cx, cy, cz, rx, ry, rz, B = null) {
  return (x, y, z) => {
    let px = x - cx, py = y - cy, pz = z - cz;
    if (B) {
      const lx = B[0] * px + B[3] * py + B[6] * pz;
      const ly = B[1] * px + B[4] * py + B[7] * pz;
      const lz = B[2] * px + B[5] * py + B[8] * pz;
      px = lx;
      py = ly;
      pz = lz;
    }
    const ax = px / rx, ay = py / ry, az = pz / rz;
    const k0 = Math.sqrt(ax * ax + ay * ay + az * az);
    const bx = ax / rx, by = ay / ry, bz = az / rz;
    const k1 = Math.sqrt(bx * bx + by * by + bz * bz);
    return k1 < 1e-9 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
  };
}

// Tapered capsule from a (radius r1) to b (radius r2).
export function roundCone(ax, ay, az, bx, by, bz, r1, r2) {
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const l2 = bax * bax + bay * bay + baz * baz;
  const rr = r1 - r2;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  return (x, y, z) => {
    const pax = x - ax, pay = y - ay, paz = z - az;
    const yy = pax * bax + pay * bay + paz * baz;
    const zz = yy - l2;
    const qx = pax * l2 - bax * yy, qy = pay * l2 - bay * yy, qz = paz * l2 - baz * yy;
    const x2 = qx * qx + qy * qy + qz * qz;
    const y2 = yy * yy * l2;
    const z2 = zz * zz * l2;
    const k = Math.sign(rr) * rr * rr * x2;
    if (Math.sign(zz) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
    if (Math.sign(yy) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
    return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - r1;
  };
}

export function sphere(cx, cy, cz, r) {
  return (x, y, z) => Math.sqrt((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2) - r;
}

// Gradient (unnormalised) by central differences.
export function gradient(f, x, y, z, out, e = 0.0004) {
  out[0] = f(x + e, y, z) - f(x - e, y, z);
  out[1] = f(x, y + e, z) - f(x, y - e, z);
  out[2] = f(x, y, z + e) - f(x, y, z - e);
  const l = Math.hypot(out[0], out[1], out[2]) || 1;
  out[0] /= l;
  out[1] /= l;
  out[2] /= l;
  return out;
}

// March from core point c along unit direction d until the field turns positive; returns t at the surface.
function rayHit(f, cx, cy, cz, dx, dy, dz, tMax) {
  let t = 0;
  let d = f(cx, cy, cz);
  if (d > 0) return 0;
  let guard = 0;
  while (d < 0 && t < tMax && guard++ < 200) {
    t += Math.max(-d * 0.9, 0.0004);
    d = f(cx + dx * t, cy + dy * t, cz + dz * t);
  }
  // bisect back to the crossing
  let lo = Math.max(0, t - Math.max(0.0004, Math.abs(d) * 2 + 0.0008));
  let hi = t;
  for (let i = 0; i < 14; i++) {
    const m = (lo + hi) * 0.5;
    if (f(cx + dx * m, cy + dy * m, cz + dz * m) < 0) lo = m;
    else hi = m;
  }
  return (lo + hi) * 0.5;
}

// Template: UV sphere around center c, with its poles along the local Y of basis B, rays stretched by s
// (so vertex density follows an elongated part). Returns a mesh conforming to field f.
//   opts: { c:[x,y,z], seg:[around, rows], s:[sx,sy,sz], B, tMax, offset }
export function sculptSphere(f, { c, seg, s = [1, 1, 1], B = null, tMax = 0.4, offset = 0 }) {
  const [W, H] = seg;
  const n = (W + 1) * (H + 1);
  const pos = new Float32Array(n * 3);
  const nrm = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  const g = [0, 0, 0];
  let k = 0;
  for (let j = 0; j <= H; j++) {
    const v = j / H;
    const th = v * Math.PI; // 0 at +Y pole
    for (let i = 0; i <= W; i++) {
      const u = i / W;
      const ph = u * Math.PI * 2;
      let lx = Math.sin(th) * Math.sin(ph) * s[0];
      let ly = Math.cos(th) * s[1];
      let lz = Math.sin(th) * Math.cos(ph) * s[2];
      let dx = lx, dy = ly, dz = lz;
      if (B) {
        dx = B[0] * lx + B[1] * ly + B[2] * lz;
        dy = B[3] * lx + B[4] * ly + B[5] * lz;
        dz = B[6] * lx + B[7] * ly + B[8] * lz;
      }
      const l = Math.hypot(dx, dy, dz) || 1;
      dx /= l;
      dy /= l;
      dz /= l;
      const t = rayHit(f, c[0], c[1], c[2], dx, dy, dz, tMax);
      let px = c[0] + dx * t, py = c[1] + dy * t, pz = c[2] + dz * t;
      gradient(f, px, py, pz, g);
      if (offset) {
        px += g[0] * offset;
        py += g[1] * offset;
        pz += g[2] * offset;
      }
      pos[k * 3] = px;
      pos[k * 3 + 1] = py;
      pos[k * 3 + 2] = pz;
      nrm[k * 3] = g[0];
      nrm[k * 3 + 1] = g[1];
      nrm[k * 3 + 2] = g[2];
      uv[k * 2] = u;
      uv[k * 2 + 1] = 1 - v;
      k++;
    }
  }
  return { pos, nrm, uv, index: gridIndex(W, H), count: n };
}

// Template: capsule wrapped around the segment a->b; rays leave the nearest point on the axis.
//   opts: { a, b, seg:[around, alongCylinder, cap], tMax, offset, up }
export function sculptCapsule(f, { a, b, seg, tMax = 0.3, offset = 0, up = [0, 0, 1] }) {
  const [W, L, C] = seg;
  const ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2];
  const len = Math.hypot(ex, ey, ez);
  const e = [ex / len, ey / len, ez / len];
  // perpendicular frame
  let u = cross(e, up);
  if (Math.hypot(...u) < 1e-4) u = cross(e, [1, 0, 0]);
  u = norm(u);
  const w = norm(cross(u, e)); // (e, u, w) chosen so the grid winds counter-clockwise seen from outside
  const rows = C + L + C; // hemisphere a, cylinder, hemisphere b
  const n = (W + 1) * (rows + 1);
  const pos = new Float32Array(n * 3);
  const nrm = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  const g = [0, 0, 0];
  let k = 0;
  for (let j = 0; j <= rows; j++) {
    let s, ang; // s along the axis 0..1, ang: polar angle from -e (0) to +e (pi)
    if (j <= C) {
      s = 0;
      ang = (j / C) * (Math.PI / 2);
    } else if (j <= C + L) {
      s = (j - C) / L;
      ang = Math.PI / 2;
    } else {
      s = 1;
      ang = Math.PI / 2 + ((j - C - L) / C) * (Math.PI / 2);
    }
    const cx = a[0] + ex * s, cy = a[1] + ey * s, cz = a[2] + ez * s;
    for (let i = 0; i <= W; i++) {
      const ph = (i / W) * Math.PI * 2;
      const ca = -Math.cos(ang), sa = Math.sin(ang);
      const dx = e[0] * ca + (u[0] * Math.cos(ph) + w[0] * Math.sin(ph)) * sa;
      const dy = e[1] * ca + (u[1] * Math.cos(ph) + w[1] * Math.sin(ph)) * sa;
      const dz = e[2] * ca + (u[2] * Math.cos(ph) + w[2] * Math.sin(ph)) * sa;
      const t = rayHit(f, cx, cy, cz, dx, dy, dz, tMax);
      let px = cx + dx * t, py = cy + dy * t, pz = cz + dz * t;
      gradient(f, px, py, pz, g);
      if (offset) {
        px += g[0] * offset;
        py += g[1] * offset;
        pz += g[2] * offset;
      }
      pos[k * 3] = px;
      pos[k * 3 + 1] = py;
      pos[k * 3 + 2] = pz;
      nrm[k * 3] = g[0];
      nrm[k * 3 + 1] = g[1];
      nrm[k * 3 + 2] = g[2];
      uv[k * 2] = i / W;
      uv[k * 2 + 1] = j / rows;
      k++;
    }
  }
  return { pos, nrm, uv, index: gridIndex(W, rows), count: n };
}

export function gridIndex(W, H) {
  const idx = [];
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const a = j * (W + 1) + i;
      const b = a + W + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  return idx;
}

export function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
export function norm(a) {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}
