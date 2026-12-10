// The face details that are not fur: glass-bead eyes, the satin-stitched nose, and the embroidered mouth.
//
// Eyes: two glass beads on their own bones (one skinned draw call). Dark chocolate iris and a black pupil are
// painted in the shader from the bead's rest normal, under a clear-coated glass surface that mirrors the room.
// Nose: a padded shield of satin stitches conforming to the muzzle, with a thread normal map and an anisotropic
// sheen along the stitches.
// Mouth: an embroidered line (the philtrum from the nose plus the lip curve) and the mouth opening. Both are
// rebuilt each frame in rest space on the muzzle surface and skinned to the head and jaw bones, so when the
// jaw drops the lower lip goes with the chin and the dark mouth (with a hint of tongue) opens between them.
import * as THREE from '../../../vendor/three/three.module.js';
import { DIM, padMesh } from './body.js';
import { gradient } from './sdf.js';
import { satin } from './textures.js';
import { clamp, smooth } from './util.js';

const E = DIM.eye;

// ---------------------------------------------------------------------------------------------------------
export function buildEyes(skel) {
  const I = skel.index;
  const parts = [];
  for (const s of [-1, 1]) {
    const g = new THREE.SphereGeometry(DIM.eyeR, 34, 22);
    g.rotateX(Math.PI / 2); // pole faces forward: the pupil
    const n = g.attributes.normal.array;
    g.setAttribute('eyeN', new THREE.Float32BufferAttribute(n.slice(), 3));
    g.translate(s * E[0], E[1], E[2]);
    const cnt = g.attributes.position.count;
    const si = new Uint16Array(cnt * 4), sw = new Float32Array(cnt * 4);
    for (let i = 0; i < cnt; i++) {
      si[i * 4] = s < 0 ? I.eyeL : I.eyeR;
      sw[i * 4] = 1;
    }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    g.deleteAttribute('uv');
    parts.push(g);
  }
  const geo = mergeSimple(parts);
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0x000000,
    roughness: 0.16,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.025,
    ior: 1.52,
    specularIntensity: 1,
    envMapIntensity: 1.6,
  });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 eyeN;\nvarying vec3 vEyeN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEyeN = eyeN;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vEyeN;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        {
          vec3 en = normalize( vEyeN );
          float ea = acos( clamp( en.z, -1.0, 1.0 ) );
          float eang = atan( en.y, en.x );
          // fibres of the glass iris: fine radial streaks with a warmer ring
          float fib = 0.5 + 0.5 * sin( eang * 37.0 ) * sin( eang * 11.0 + 1.7 );
          vec3 glass = vec3( 0.010, 0.0055, 0.0035 );
          vec3 iris = mix( vec3( 0.055, 0.024, 0.010 ), vec3( 0.16, 0.075, 0.028 ), smoothstep( 0.42, 0.78, ea ) * ( 0.6 + 0.4 * fib ) );
          iris *= 1.0 - 0.6 * smoothstep( 0.78, 0.9, ea );
          float pupil = smoothstep( 0.37, 0.41, ea );
          vec3 c = mix( vec3( 0.002, 0.0015, 0.001 ), iris, pupil );
          c = mix( c, glass, smoothstep( 0.88, 1.0, ea ) );
          diffuseColor.rgb = c;
        }`
      );
  };
  mat.customProgramCacheKey = () => 'bear-eye';
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.name = 'eyes';
  mesh.frustumCulled = false;
  return mesh;
}

function mergeSimple(geos) {
  const out = new THREE.BufferGeometry();
  const names = Object.keys(geos[0].attributes);
  for (const k of names) {
    const a0 = geos[0].attributes[k];
    const arr = new a0.array.constructor(geos.reduce((n, g) => n + g.attributes[k].array.length, 0));
    let o = 0;
    for (const g of geos) {
      arr.set(g.attributes[k].array, o);
      o += g.attributes[k].array.length;
    }
    out.setAttribute(k, new THREE.BufferAttribute(arr, a0.itemSize, a0.normalized));
  }
  const idx = [];
  let base = 0;
  for (const g of geos) {
    for (const i of g.index.array) idx.push(i + base);
    base += g.attributes.position.count;
  }
  out.setIndex(idx);
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Nose: shield outline (wider at the top), projected on the muzzle along its normal at the nose centre.
export function buildNose(field, headBone, headWorld) {
  const c = DIM.nose;
  const n = [0, 0.5, 0.866];
  const hw = 0.0158, hh = 0.0108;
  const inside = (x, y) => {
    // superellipse, pinched toward the bottom
    const yy = y / hh;
    const wx = x / (hw * (0.62 + 0.38 * smooth((yy + 1) / 1.6)));
    return Math.pow(Math.abs(wx), 2.6) + Math.pow(Math.abs(yy), 2.4);
  };
  const ringR = (a) => {
    let lo = 0, hi = 0.03;
    for (let i = 0; i < 24; i++) {
      const m = (lo + hi) / 2;
      if (inside(Math.cos(a) * m, Math.sin(a) * m) < 1) lo = m;
      else hi = m;
    }
    return lo;
  };
  // the pad helper projects an ellipse; we reuse its projector by building rings ourselves
  const rings = 10, around = 40;
  const u = [1, 0, 0];
  const v = [0, n[2], -n[1]]; // up along the slope
  const pos = [], nrm = [], uv = [];
  const g = [0, 0, 0];
  for (let j = 0; j <= rings; j++) {
    const r = j / rings;
    for (let i = 0; i <= around; i++) {
      const a = (i / around) * Math.PI * 2;
      const R = ringR(a) * r;
      const lx = Math.cos(a) * R, ly = Math.sin(a) * R;
      let px = c[0] + u[0] * lx + v[0] * ly + n[0] * 0.02;
      let py = c[1] + u[1] * lx + v[1] * ly + n[1] * 0.02;
      let pz = c[2] + u[2] * lx + v[2] * ly + n[2] * 0.02;
      for (let k = 0; k < 80; k++) {
        const d = field(px, py, pz);
        if (d < 0.00003) break;
        px -= n[0] * d * 0.9;
        py -= n[1] * d * 0.9;
        pz -= n[2] * d * 0.9;
      }
      gradient(field, px, py, pz, g);
      const prof = Math.sqrt(Math.max(0, 1 - Math.pow(r, 3)));
      const lift = 0.0012 + 0.0028 * prof;
      pos.push(px + g[0] * lift - headWorld[0], py + g[1] * lift - headWorld[1], pz + g[2] * lift - headWorld[2]);
      uv.push(0.5 + lx / (2 * hw), 0.5 + ly / (2 * hh));
      nrm.push(0, 0, 1);
    }
  }
  const index = [];
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < around; i++) {
      const a = j * (around + 1) + i, b = a + around + 1;
      index.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#24170f'),
    roughness: 0.55,
    normalMap: satin(),
    normalScale: new THREE.Vector2(0.55, 0.55),
    sheen: 0.5,
    sheenColor: new THREE.Color('#5e4a3c'),
    sheenRoughness: 0.4,
    specularIntensity: 0.5,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'nose';
  mesh.castShadow = true;
  headBone.add(mesh);
  return mesh;
}

// ---------------------------------------------------------------------------------------------------------
// Mouth: surface lookup grid over the lower muzzle (rest space), then per-frame curves.
export class Mouth {
  constructor(field, skel) {
    this.skel = skel;
    const I = skel.index;
    this.head = I.head;
    this.jaw = I.jaw;
    // surface grid: z and normal for (x, y)
    const GX = 33, GY = 29;
    this.g = { x0: -0.034, x1: 0.034, y0: 0.282, y1: 0.33, GX, GY, z: new Float32Array(GX * GY), n: new Float32Array(GX * GY * 3) };
    const gr = [0, 0, 0];
    for (let j = 0; j < GY; j++) {
      for (let i = 0; i < GX; i++) {
        const x = this.g.x0 + ((this.g.x1 - this.g.x0) * i) / (GX - 1);
        const y = this.g.y0 + ((this.g.y1 - this.g.y0) * j) / (GY - 1);
        let z = 0.14;
        for (let k = 0; k < 80; k++) {
          const d = field(x, y, z);
          if (d < 0.00003) break;
          z -= d * 0.9;
        }
        gradient(field, x, y, z, gr);
        const k = j * GX + i;
        this.g.z[k] = z;
        this.g.n[k * 3] = gr[0];
        this.g.n[k * 3 + 1] = gr[1];
        this.g.n[k * 3 + 2] = gr[2];
      }
    }
    this.N = 22; // points across the lip
    const N = this.N;
    // per-frame point buffers (rest space)
    this.up = new Float32Array((N + 1) * 3);
    this.lo = new Float32Array((N + 1) * 3);
    this.upN = new Float32Array((N + 1) * 3);
    this.loN = new Float32Array((N + 1) * 3);
    this.loW = new Float32Array(N + 1);
    this.phil = new Float32Array(6 * 3);
    this.philN = new Float32Array(6 * 3);
    // --- thread mesh: philtrum (6 pts) + upper (N+1) + lower (N+1) tubes, SIDES verts per ring
    this.SIDES = 6;
    const rings = 6 + (N + 1) * 2;
    const tv = rings * this.SIDES + 4; // + 2 end caps x 2 (unused centre verts kept simple)
    this.tPos = new Float32Array(tv * 3);
    this.tNrm = new Float32Array(tv * 3);
    this.tSI = new Uint16Array(tv * 4);
    this.tSW = new Float32Array(tv * 4);
    const tIdx = [];
    const S = this.SIDES;
    const strip = (r0, count) => {
      for (let r = r0; r < r0 + count - 1; r++) {
        for (let s = 0; s < S; s++) {
          const a = r * S + s, b = r * S + ((s + 1) % S), c = (r + 1) * S + s, d = (r + 1) * S + ((s + 1) % S);
          tIdx.push(a, b, c, b, d, c);
        }
      }
    };
    strip(0, 6);
    strip(6, N + 1);
    strip(6 + N + 1, N + 1);
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(this.tPos, 3).setUsage(THREE.DynamicDrawUsage));
    tg.setAttribute('normal', new THREE.BufferAttribute(this.tNrm, 3).setUsage(THREE.DynamicDrawUsage));
    // BufferAttribute (not Uint16BufferAttribute, which copies the array) so the bone indices written by update()
    // reach the GPU; with a copy every stitch stayed bound to the root bone and the mouth didn't follow his head.
    tg.setAttribute('skinIndex', new THREE.BufferAttribute(this.tSI, 4));
    tg.setAttribute('skinWeight', new THREE.BufferAttribute(this.tSW, 4).setUsage(THREE.DynamicDrawUsage));
    tg.setIndex(tIdx);
    tg.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.3, 0.1), 0.2);
    this.threadMat = new THREE.MeshPhysicalMaterial({ color: new THREE.Color('#2a1b14'), roughness: 0.5, sheen: 0.6, sheenColor: new THREE.Color('#6e5a4c'), sheenRoughness: 0.4 });
    this.thread = new THREE.SkinnedMesh(tg, this.threadMat);
    this.thread.name = 'mouth-thread';
    this.thread.frustumCulled = false;
    // --- interior: (N+1) x (R+1) grid between the lips
    this.R = 5;
    const iv = (N + 1) * (this.R + 1);
    this.iPos = new Float32Array(iv * 3);
    this.iNrm = new Float32Array(iv * 3);
    this.iCol = new Float32Array(iv * 3);
    this.iSI = new Uint16Array(iv * 4);
    this.iSW = new Float32Array(iv * 4);
    const iIdx = [];
    for (let r = 0; r < this.R; r++) {
      for (let i = 0; i < N; i++) {
        const a = r * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
        iIdx.push(a, c, b, b, c, d);
      }
    }
    const ig = new THREE.BufferGeometry();
    ig.setAttribute('position', new THREE.BufferAttribute(this.iPos, 3).setUsage(THREE.DynamicDrawUsage));
    ig.setAttribute('normal', new THREE.BufferAttribute(this.iNrm, 3).setUsage(THREE.DynamicDrawUsage));
    ig.setAttribute('color', new THREE.BufferAttribute(this.iCol, 3).setUsage(THREE.DynamicDrawUsage));
    ig.setAttribute('skinIndex', new THREE.BufferAttribute(this.iSI, 4));
    ig.setAttribute('skinWeight', new THREE.BufferAttribute(this.iSW, 4).setUsage(THREE.DynamicDrawUsage));
    ig.setIndex(iIdx);
    this.inner = new THREE.SkinnedMesh(ig, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, color: 0xffffff }));
    this.inner.name = 'mouth-inner';
    this.inner.frustumCulled = false;
    this.inner.renderOrder = 2;
    this.thread.renderOrder = 3;
    this.inner.material.polygonOffset = true;
    this.inner.material.polygonOffsetFactor = -2;
    this.inner.material.polygonOffsetUnits = -2;
    this.c = new THREE.Color();
    this.update({ smile: 0.35, wide: 1, open: 0, tongue: 0 });
  }

  // Surface point at (x, y) with an outward offset, written to out[o..o+2]; normal to nOut.
  surf(x, y, off, out, o, nOut) {
    const g = this.g;
    const fx = clamp(((x - g.x0) / (g.x1 - g.x0)) * (g.GX - 1), 0, g.GX - 1.001);
    const fy = clamp(((y - g.y0) / (g.y1 - g.y0)) * (g.GY - 1), 0, g.GY - 1.001);
    const ix = Math.floor(fx), iy = Math.floor(fy);
    const tx = fx - ix, ty = fy - iy;
    const k00 = iy * g.GX + ix, k10 = k00 + 1, k01 = k00 + g.GX, k11 = k01 + 1;
    const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
    const z = g.z[k00] * w00 + g.z[k10] * w10 + g.z[k01] * w01 + g.z[k11] * w11;
    let nx = g.n[k00 * 3] * w00 + g.n[k10 * 3] * w10 + g.n[k01 * 3] * w01 + g.n[k11 * 3] * w11;
    let ny = g.n[k00 * 3 + 1] * w00 + g.n[k10 * 3 + 1] * w10 + g.n[k01 * 3 + 1] * w01 + g.n[k11 * 3 + 1] * w11;
    let nz = g.n[k00 * 3 + 2] * w00 + g.n[k10 * 3 + 2] * w10 + g.n[k01 * 3 + 2] * w01 + g.n[k11 * 3 + 2] * w11;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    out[o] = x + nx * off;
    out[o + 1] = y + ny * off;
    out[o + 2] = z + nz * off;
    nOut[o] = nx;
    nOut[o + 1] = ny;
    nOut[o + 2] = nz;
  }

  // s: smile -1..1, wide: 0.55..1.5, open 0..1 (shapes the opening; the jaw bone does the drop), tongue 0..1,
  // round 0..1 (an "oo": narrower, the upper lip flatter and the opening rounder)
  update({ smile, wide, open, tongue, round = 0 }) {
    const N = this.N;
    const rd = clamp(round, 0, 1);
    const W = 0.0118 * clamp(wide, 0.6, 1.45) * (1 - 0.28 * rd);
    const yc = DIM.mouthY;
    const sm = clamp(smile, -1, 1);
    const OFF = 0.0024;
    const dip = (0.0026 + 0.0012 * Math.max(0, sm) - 0.001 * Math.max(0, -sm)) * (1 - 0.55 * rd);
    const lift = 0.0052 * sm;
    const o = clamp(open, 0, 1);
    for (let i = 0; i <= N; i++) {
      const x = -W + (2 * W * i) / N;
      const t = Math.abs(x) / W;
      // upper lip: dips down from the centre stitch and curls up (smile) or down (sad) at the corners
      const yU = yc - dip * Math.sin(Math.PI * Math.min(1, t * 1.05)) * (1 - 0.25 * t) + lift * t * t * t;
      this.surf(x, yU, OFF, this.up, i * 3, this.upN);
      // lower lip: a rounder curve below the upper one; the jaw pulls it further down
      const yL = yU - 0.0002 - o * 0.0055 * (1 + 0.25 * rd) * Math.pow(Math.max(0, 1 - t * t), 0.7 - 0.25 * rd);
      this.surf(x, yL, OFF, this.lo, i * 3, this.loN);
      this.loW[i] = smooth((1 - t) / 0.55) * 0.95 + 0.05;
    }
    // philtrum: from under the nose down to the centre of the lip
    const yTop = DIM.nose[1] - 0.0098;
    for (let k = 0; k < 6; k++) {
      const y = yTop + ((yc - 0.0002 - yTop) * k) / 5;
      this.surf(0, y, OFF, this.phil, k * 3, this.philN);
    }
    // --- thread tubes
    const S = this.SIDES;
    const rad = 0.00072;
    let ring = 0;
    const lowerVis = smooth((o - 0.04) / 0.08);
    ring = this.tube(this.phil, this.philN, 6, ring, rad, null, 0);
    ring = this.tube(this.up, this.upN, N + 1, ring, rad, null, 0);
    ring = this.tube(this.lo, this.loN, N + 1, ring, rad * lowerVis, this.loW, -0.00015);
    this.thread.geometry.attributes.position.needsUpdate = true;
    this.thread.geometry.attributes.normal.needsUpdate = true;
    this.thread.geometry.attributes.skinWeight.needsUpdate = true;
    // --- interior between the lips
    const R = this.R;
    const tg = clamp(tongue, 0, 1);
    for (let r = 0; r <= R; r++) {
      const f = r / R;
      for (let i = 0; i <= N; i++) {
        const k = r * (N + 1) + i;
        for (let a = 0; a < 3; a++) {
          this.iPos[k * 3 + a] = this.up[i * 3 + a] * (1 - f) + this.lo[i * 3 + a] * f - this.upN[i * 3 + a] * 0.0001;
          this.iNrm[k * 3 + a] = this.upN[i * 3 + a];
        }
        const w = this.loW[i] * f;
        this.iSI[k * 4] = this.head;
        this.iSI[k * 4 + 1] = this.jaw;
        this.iSW[k * 4] = 1 - w;
        this.iSW[k * 4 + 1] = w;
        // colour: deep shadow under the upper lip, the tongue rising from the bottom centre
        const t = Math.abs(i / N - 0.5) * 2;
        const tongueK = (0.25 + 0.75 * tg) * smooth((f - 0.35) / 0.5) * smooth((0.75 - t) / 0.5);
        this.c.setRGB(0.028 + 0.03 * f, 0.008 + 0.006 * f, 0.006 + 0.004 * f);
        this.c.lerp(TONGUE, tongueK * 0.9);
        this.iCol[k * 3] = this.c.r;
        this.iCol[k * 3 + 1] = this.c.g;
        this.iCol[k * 3 + 2] = this.c.b;
      }
    }
    const ig = this.inner.geometry.attributes;
    ig.position.needsUpdate = ig.normal.needsUpdate = ig.color.needsUpdate = ig.skinWeight.needsUpdate = true;
    this.inner.visible = o > 0.02;
  }

  // Tube along points P (normals Nn), weights per point (jaw share) or null (head only).
  tube(P, Nn, count, ring, rad, w, push) {
    const S = this.SIDES;
    for (let i = 0; i < count; i++) {
      const i0 = Math.max(0, i - 1), i1 = Math.min(count - 1, i + 1);
      let tx = P[i1 * 3] - P[i0 * 3], ty = P[i1 * 3 + 1] - P[i0 * 3 + 1], tz = P[i1 * 3 + 2] - P[i0 * 3 + 2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl;
      ty /= tl;
      tz /= tl;
      const nx = Nn[i * 3], ny = Nn[i * 3 + 1], nz = Nn[i * 3 + 2];
      // binormal = t x n
      let bx = ty * nz - tz * ny, by = tz * nx - tx * nz, bz = tx * ny - ty * nx;
      const bl = Math.hypot(bx, by, bz) || 1;
      bx /= bl;
      by /= bl;
      bz /= bl;
      // taper the ends a little, like thread pulled into the fabric
      const end = Math.min(i, count - 1 - i);
      const r = rad * (end === 0 ? 0.55 : 1);
      const jw = w ? w[i] : 0;
      for (let s = 0; s < S; s++) {
        const a = (s / S) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const ox = nx * ca + bx * sa, oy = ny * ca + by * sa, oz = nz * ca + bz * sa;
        const v = (ring + i) * S + s;
        this.tPos[v * 3] = P[i * 3] + ox * r * 1.0 + nx * (push - r * 0.25);
        this.tPos[v * 3 + 1] = P[i * 3 + 1] + oy * r * 0.8 + ny * (push - r * 0.25);
        this.tPos[v * 3 + 2] = P[i * 3 + 2] + oz * r * 1.0 + nz * (push - r * 0.25);
        this.tNrm[v * 3] = ox;
        this.tNrm[v * 3 + 1] = oy;
        this.tNrm[v * 3 + 2] = oz;
        this.tSI[v * 4] = this.head;
        this.tSI[v * 4 + 1] = this.jaw;
        this.tSW[v * 4] = 1 - jw;
        this.tSW[v * 4 + 1] = jw;
      }
    }
    return ring + count;
  }
}
const TONGUE = new THREE.Color('#a0524e');

// Felt pads on paws and feet, plus the claw stitches above them. One skinned mesh.
export function buildPads(skel, fields, PAD, feltTex) {
  const I = skel.index;
  const pos = [], nrm = [], uv = [], si = [], sw = [], col = [], idx = [];
  const addPart = (m, bone, color) => {
    const base = pos.length / 3;
    for (let i = 0; i < m.pos.length / 3; i++) {
      pos.push(m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]);
      nrm.push(m.nrm[i * 3], m.nrm[i * 3 + 1], m.nrm[i * 3 + 2]);
      uv.push(m.uv ? m.uv[i * 2] : 0.5, m.uv ? m.uv[i * 2 + 1] : 0.5);
      si.push(bone, 0, 0, 0);
      sw.push(1, 0, 0, 0);
      col.push(color.r, color.g, color.b);
    }
    for (const k of m.index) idx.push(base + k);
  };
  const white = new THREE.Color(1, 1, 1);
  const claw = new THREE.Color(0.06, 0.035, 0.022);
  for (const s of [-1, 1]) {
    const armF = fields.arms[s < 0 ? 0 : 1];
    const legF = fields.legs[s < 0 ? 0 : 1];
    const pp = PAD.paw(s), fp = PAD.foot(s);
    addPart(padMesh(armF, pp, { lift: 0.0012, bulge: 0.0012 }), s < 0 ? I.pwL : I.pwR, white);
    addPart(padMesh(legF, fp, { lift: 0.0012, bulge: 0.0016 }), s < 0 ? I.ftL : I.ftR, white);
    // claw stitches: short raised threads running from the pad edge up over the paw and the toes
    for (const [p, f, bone, n, len] of [[pp, armF, s < 0 ? I.pwL : I.pwR, 4, 0.011], [fp, legF, s < 0 ? I.ftL : I.ftR, 4, 0.012]]) {
      for (let k = 0; k < n; k++) {
        const ang = Math.PI / 2 + ((k - (n - 1) / 2) * 0.42);
        const pts = [];
        for (let q = 0; q <= 5; q++) {
          const r = 0.92 + (q / 5) * (len / p.ry) * 0.9;
          pts.push(onSurface(f, p, Math.cos(ang) * r, Math.sin(ang) * r, 0.0009));
        }
        addPart(tubeMesh(pts, 0.0007, 5), bone, claw);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  g.setIndex(idx);
  const mat = new THREE.MeshPhysicalMaterial({ map: feltTex.map, normalMap: feltTex.normalMap, vertexColors: true, roughness: 0.92, sheen: 0.8, sheenRoughness: 0.6, sheenColor: new THREE.Color('#d9c4a4') });
  const mesh = new THREE.SkinnedMesh(g, mat);
  mesh.name = 'pads';
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// Point on a field surface in pad coordinates (pad radii units), lifted by `lift`.
function onSurface(field, p, a, b, lift) {
  const u = norm([p.up[1] * p.n[2] - p.up[2] * p.n[1], p.up[2] * p.n[0] - p.up[0] * p.n[2], p.up[0] * p.n[1] - p.up[1] * p.n[0]]);
  const v = [p.n[1] * u[2] - p.n[2] * u[1], p.n[2] * u[0] - p.n[0] * u[2], p.n[0] * u[1] - p.n[1] * u[0]];
  const lu = a * p.rx, lv = b * p.ry;
  let x = p.c[0] + u[0] * lu + v[0] * lv, y = p.c[1] + u[1] * lu + v[1] * lv, z = p.c[2] + u[2] * lu + v[2] * lv;
  // project to the surface along the field gradient
  const g = [0, 0, 0];
  for (let k = 0; k < 30; k++) {
    const d = field(x, y, z);
    gradient(field, x, y, z, g);
    x -= g[0] * d;
    y -= g[1] * d;
    z -= g[2] * d;
    if (Math.abs(d) < 0.00002) break;
  }
  gradient(field, x, y, z, g);
  return { p: [x + g[0] * lift, y + g[1] * lift, z + g[2] * lift], n: [g[0], g[1], g[2]] };
}

function norm(a) {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

// Static tube through points [{p, n}] (n = surface normal used to orient the ring).
export function tubeMesh(pts, rad, sides = 6, { taper = true } = {}) {
  const pos = [], nrm = [], idx = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)].p, b = pts[Math.min(pts.length - 1, i + 1)].p;
    const t = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    const n = pts[i].n || [0, 1, 0];
    let bn = norm([t[1] * n[2] - t[2] * n[1], t[2] * n[0] - t[0] * n[2], t[0] * n[1] - t[1] * n[0]]);
    const nn = [bn[1] * t[2] - bn[2] * t[1], bn[2] * t[0] - bn[0] * t[2], bn[0] * t[1] - bn[1] * t[0]];
    const r = rad * (taper && (i === 0 || i === pts.length - 1) ? 0.45 : 1);
    for (let s = 0; s < sides; s++) {
      const an = (s / sides) * Math.PI * 2;
      const o = [nn[0] * Math.cos(an) + bn[0] * Math.sin(an), nn[1] * Math.cos(an) + bn[1] * Math.sin(an), nn[2] * Math.cos(an) + bn[2] * Math.sin(an)];
      pos.push(pts[i].p[0] + o[0] * r, pts[i].p[1] + o[1] * r, pts[i].p[2] + o[2] * r);
      nrm.push(...o);
    }
  }
  for (let i = 0; i < pts.length - 1; i++) {
    for (let s = 0; s < sides; s++) {
      const a = i * sides + s, b = i * sides + ((s + 1) % sides), c = a + sides, d = b + sides;
      idx.push(a, b, c, b, d, c);
    }
  }
  return { pos, nrm, index: idx };
}
