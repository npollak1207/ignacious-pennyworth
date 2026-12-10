// Particles around the bear in one instanced draw call: felt hearts, sparkles, music notes, sleepy z's,
// thought dots, tumbling confetti and hammer sparks. Sprites face the camera; confetti tumbles in 3D.
import * as THREE from '../../../vendor/three/three.module.js';
import { particleAtlas } from './textures.js';
import { rnd, clamp } from './util.js';

const MAX = 160;
const CELL = { heart: 0, sparkle: 1, note: 2, z: 3, dot: 4, confetti: 5, star: 6, glow: 7, spark: 1 };
const CONFETTI = ['#c9a25e', '#9b4e4a', '#5f8a6c', '#55708f', '#efe5cf', '#b8798a'].map((c) => new THREE.Color(c));

export class Particles {
  constructor() {
    const geo = new THREE.PlaneGeometry(1, 1);
    this.uvA = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.alA = new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aUV', this.uvA);
    geo.setAttribute('aAlpha', this.alA);
    const mat = new THREE.MeshBasicMaterial({ map: particleAtlas(), transparent: true, depthWrite: false, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aUV;\nattribute float aAlpha;\nvarying float vAlpha;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = uv * aUV.zw + aUV.xy;\nvAlpha = aAlpha;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vAlpha;')
        .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= vAlpha;');
    };
    mat.customProgramCacheKey = () => 'bear-particles';
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.mesh.name = 'particles';
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    this.list = [];
    this.pool = Array.from({ length: MAX }, () => ({}));
    this.m = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.qc = new THREE.Quaternion();
    this.e = new THREE.Euler();
    this.s = new THREE.Vector3();
    this.p = new THREE.Vector3();
    this.c = new THREE.Color();
  }

  // origin: optional [x, y, z] in bear space for sparks
  burst(kind, n = 5, origin = null) {
    for (let i = 0; i < n; i++) {
      if (this.list.length >= MAX) this.list.shift();
      const p = this.pool.find((o) => !o.alive) || {};
      p.alive = true;
      p.kind = kind;
      p.age = -i * (kind === 'confetti' ? 0.012 : kind === 'spark' ? 0 : 0.09);
      p.life = rnd(1.6, 2.5);
      p.g = 0;
      p.drag = 0;
      p.spin = 0;
      p.rot = rnd(-0.4, 0.4);
      p.tw = false;
      p.wob = 0;
      p.pulse = false;
      p.tumble = false;
      p.size = 0.03;
      p.color = null;
      const sx = rnd(-1, 1);
      if (kind === 'heart') Object.assign(p, { x: rnd(-0.1, 0.1), y: rnd(0.3, 0.4), z: rnd(0.04, 0.09), vx: rnd(-0.02, 0.02), vy: rnd(0.06, 0.09), vz: 0.01, size: rnd(0.022, 0.032), spin: rnd(-0.5, 0.5), wob: 0.6 });
      else if (kind === 'sparkle') Object.assign(p, { x: sx * 0.2, y: rnd(0.06, 0.46), z: rnd(-0.02, 0.1), vx: 0, vy: rnd(0.005, 0.02), vz: 0, size: rnd(0.02, 0.04), tw: true, life: rnd(1.2, 1.9) });
      else if (kind === 'spark') Object.assign(p, { x: origin?.[0] ?? 0.1, y: origin?.[1] ?? 0.1, z: origin?.[2] ?? 0.1, vx: rnd(-0.35, 0.35), vy: rnd(0.2, 0.55), vz: rnd(-0.1, 0.3), g: 1.6, size: rnd(0.008, 0.016), life: rnd(0.35, 0.6), tw: true });
      else if (kind === 'note') Object.assign(p, { x: sx * 0.18, y: rnd(0.22, 0.4), z: rnd(0.02, 0.08), vx: rnd(-0.01, 0.01), vy: rnd(0.05, 0.08), vz: 0, size: rnd(0.026, 0.034), wob: 1, spin: rnd(-0.4, 0.4) });
      else if (kind === 'z') Object.assign(p, { x: 0.07, y: 0.44, z: 0.04, vx: rnd(0.018, 0.03), vy: rnd(0.028, 0.04), vz: 0, size: rnd(0.025, 0.04), rot: -0.2, wob: 0.8, life: 2.6 });
      else if (kind === 'dot') Object.assign(p, { x: 0.1 + i * 0.028, y: 0.44 + i * 0.03, z: 0.05, vx: 0, vy: 0, vz: 0, size: 0.012 + i * 0.006, pulse: true, life: 1.4 });
      else if (kind === 'confetti') {
        Object.assign(p, { x: rnd(-0.03, 0.03), y: 0.4, z: rnd(0.02, 0.06), vx: rnd(-0.5, 0.5), vy: rnd(0.5, 0.95), vz: rnd(-0.15, 0.35), g: 1.5, drag: 1.6, size: rnd(0.012, 0.018), tumble: true, life: 2.2 });
        p.rx = rnd(0, 6);
        p.ry = rnd(0, 6);
        p.vrx = rnd(-14, 14);
        p.vry = rnd(-14, 14);
        p.color = CONFETTI[(Math.random() * CONFETTI.length) | 0];
      } else continue;
      p.cell = CELL[kind];
      this.list.push(p);
    }
  }

  update(dt, camera, group) {
    // camera orientation in bear space, for billboards
    group.getWorldQuaternion(this.qc).invert();
    if (camera) this.qc.multiply(camera.quaternion);
    let n = 0;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.age += dt;
      if (p.age > p.life) {
        p.alive = false;
        this.list.splice(i, 1);
      }
    }
    for (const p of this.list) {
      if (p.age < 0) continue;
      p.vy -= p.g * dt;
      if (p.drag) {
        const k = Math.exp(-p.drag * dt);
        p.vx *= k;
        p.vz *= k;
        p.vy = Math.max(p.vy, -0.25);
      }
      p.x += p.vx * dt + (p.wob ? Math.sin(p.age * 3.2 + p.rot * 5) * 0.012 * p.wob * dt : 0);
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const k = p.age / p.life;
      let a = k < 0.12 ? k / 0.12 : 1 - Math.max(0, (k - 0.65) / 0.35);
      if (p.tw) a *= 0.55 + 0.45 * Math.sin(p.age * 14 + p.x * 40);
      let s = p.size * (k < 0.12 ? 0.6 + 0.4 * (k / 0.12) : 1);
      if (p.pulse) s *= 0.85 + 0.15 * Math.sin(p.age * 8);
      if (p.tumble) {
        p.rx += p.vrx * dt;
        p.ry += p.vry * dt;
        this.e.set(p.rx, p.ry, 0);
        this.q.setFromEuler(this.e);
        this.s.set(s, s * 0.55, s);
      } else {
        this.q.copy(this.qc);
        this.e.set(0, 0, p.rot + p.spin * p.age);
        this.q.multiply(QZ.setFromEuler(this.e));
        this.s.set(s, s, s);
      }
      this.p.set(p.x, p.y, p.z);
      this.m.compose(this.p, this.q, this.s);
      this.mesh.setMatrixAt(n, this.m);
      const col = p.color || WHITE;
      this.mesh.setColorAt(n, col);
      const cx = p.cell % 4, cy = Math.floor(p.cell / 4);
      this.uvA.setXYZW(n, cx * 0.25, (1 - cy) * 0.5, 0.25, 0.5);
      this.alA.setX(n, clamp(a, 0, 1));
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.uvA.needsUpdate = true;
    this.alA.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.map.dispose();
    this.mesh.material.dispose();
  }
}
const WHITE = new THREE.Color(1, 1, 1);
const QZ = new THREE.Quaternion();
