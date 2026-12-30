// The furniture she can give his room (a small armchair, a side table with a lamp, a gramophone, a globe, a low
// bookcase, a fern on a stand, a cat bed, a little bed, a floor cushion, a rocking chair, an olive tree, a writing
// desk, a toy chest, a painting easel) and the rugs (a striped wool flatweave, a Persian, a sheepskin; the
// braided one is part of the room). All sized for a bear about 45 cm tall, modelled in code, origin on the floor
// at the middle of the footprint, front toward +z. Each piece is a few merged meshes (one per material), so a
// piece costs three or four draw calls, and every material is one the room already has a program for, so a
// new piece never compiles a shader.
import { THREE, box, lathe, merge, rng, RoundedBoxGeometry, metreUV } from './util.js';

const PI = Math.PI;

// Only the main silhouette of each piece casts a shadow (small parts would cost two draw calls each for
// a shadow nobody could see).
function part(geo, mat, { cast = true } = {}) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = true;
  return m;
}

// a gently curved strut from a to b (for chair legs, tripod feet)
function strut(a, b, r0, r1, bend = 0) {
  const ax = new THREE.Vector3(...a);
  const bx = new THREE.Vector3(...b);
  const mid = ax.clone().lerp(bx, 0.5);
  mid.x += bend * Math.sign(mid.x || 1);
  mid.z += bend * Math.sign(mid.z || 1);
  const curve = new THREE.QuadraticBezierCurve3(ax, mid, bx);
  const g = new THREE.TubeGeometry(curve, 6, (r0 + r1) / 2, 7, false);
  // taper
  const p = g.attributes.position;
  const pts = curve.getSpacedPoints(6);
  for (let i = 0; i < p.count; i++) {
    const seg = Math.floor(i / 8);
    const t = seg / 6;
    const c = pts[Math.min(6, seg)];
    const k = (r0 + (r1 - r0) * t) / ((r0 + r1) / 2);
    p.setXYZ(i, c.x + (p.getX(i) - c.x) * k, c.y + (p.getY(i) - c.y) * k, c.z + (p.getZ(i) - c.z) * k);
  }
  g.computeVertexNormals();
  metreUV(g, 1);
  return g;
}

// fabric uvs: the linen weave repeats every 8 cm
function fabricUV(g) {
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 12.5, uv.getY(i) * 12.5);
  return g;
}

const rbox = (w, h, d, x, y, z, r = 0.006) => {
  const g = new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4));
  metreUV(g, 1);
  g.translate(x, y, z);
  return g;
};

// ------------------------------------------------------------------------------------------------ textures
let globeTex = null;
function globeTexture() {
  if (globeTex) return globeTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const x = c.getContext('2d');
  // an old school globe: varnished parchment sea, tinted continents, faint graticule
  x.fillStyle = '#c9b98d';
  x.fillRect(0, 0, 512, 256);
  const R = rng(42);
  const blob = (cx, cy, rx, ry, n, col) => {
    x.fillStyle = col;
    x.beginPath();
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * PI * 2;
      const k = 0.7 + R() * 0.45;
      const px = cx + Math.cos(a) * rx * k;
      const py = cy + Math.sin(a) * ry * k;
      if (i === 0) x.moveTo(px, py);
      else x.lineTo(px, py);
    }
    x.closePath();
    x.fill();
  };
  const lands = [
    // [cx, cy, rx, ry, colour]: rough continents in an equirectangular frame
    [120, 70, 55, 38, '#b5874e'], [140, 115, 22, 28, '#b5874e'], [160, 170, 28, 50, '#a8794a'],
    [265, 75, 40, 26, '#9f8a52'], [275, 140, 34, 52, '#b36f4a'], [355, 70, 80, 36, '#9c8e5a'],
    [390, 120, 28, 18, '#9c8e5a'], [430, 185, 30, 20, '#b5874e'], [250, 238, 140, 10, '#ddd5c4'],
  ];
  for (const [cx, cy, rx, ry, col] of lands) for (let k = 0; k < 3; k++) blob(cx + (R() - 0.5) * rx * 0.5, cy + (R() - 0.5) * ry * 0.4, rx * (0.55 + R() * 0.35), ry * (0.55 + R() * 0.35), 14, col);
  x.strokeStyle = 'rgba(70,52,30,.35)';
  x.lineWidth = 1;
  for (let i = 1; i < 12; i++) {
    x.beginPath();
    x.moveTo((i * 512) / 12, 0);
    x.lineTo((i * 512) / 12, 256);
    x.stroke();
  }
  for (let j = 1; j < 6; j++) {
    x.beginPath();
    x.moveTo(0, (j * 256) / 6);
    x.lineTo(512, (j * 256) / 6);
    x.stroke();
  }
  // varnish: darker toward the poles
  const g = x.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, 'rgba(90,60,25,.35)');
  g.addColorStop(0.3, 'rgba(90,60,25,0)');
  g.addColorStop(0.7, 'rgba(90,60,25,0)');
  g.addColorStop(1, 'rgba(90,60,25,.35)');
  x.fillStyle = g;
  x.fillRect(0, 0, 512, 256);
  globeTex = new THREE.CanvasTexture(c);
  globeTex.colorSpace = THREE.SRGBColorSpace;
  globeTex.anisotropy = 4;
  return globeTex;
}

let spineTex = null;
function spinesTexture() {
  if (spineTex) return spineTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const x = c.getContext('2d');
  const R = rng(9);
  const cols = ['#6b2a26', '#2f4a3a', '#2c3b55', '#8a6a3a', '#5a3b2a', '#7a6f5a', '#3b2a2a', '#9a8a6a', '#4a5a3a'];
  let px = 0;
  while (px < 512) {
    const w = 10 + Math.floor(R() * 16);
    x.fillStyle = cols[Math.floor(R() * cols.length)];
    x.fillRect(px, 0, w, 128);
    // gilt bands and a label
    x.fillStyle = 'rgba(214,176,96,.85)';
    x.fillRect(px + 1, 14, w - 2, 2);
    x.fillRect(px + 1, 112, w - 2, 2);
    if (R() < 0.6) {
      x.fillStyle = 'rgba(226,214,186,.8)';
      x.fillRect(px + 2, 40 + R() * 10, w - 4, 16);
    }
    x.fillStyle = 'rgba(0,0,0,.25)';
    x.fillRect(px + w - 1, 0, 1, 128);
    px += w;
  }
  spineTex = new THREE.CanvasTexture(c);
  spineTex.colorSpace = THREE.SRGBColorSpace;
  return spineTex;
}

// ------------------------------------------------------------------------------------------------- pieces
const BUILD = {
  // a tripod pedestal table with a little brass lamp (its shade glows at dusk) and room for a cup of tea
  'side-table'(K) {
    const g = new THREE.Group();
    const top = 0.3;
    const wood = [
      lathe([[0, top - 0.014], [0.098, top - 0.014], [0.1, top - 0.01], [0.1, top - 0.004], [0.097, top], [0, top]], 40),
      lathe([[0.022, 0.06], [0.016, 0.1], [0.024, 0.13], [0.014, 0.17], [0.012, 0.25], [0.02, 0.27], [0.026, top - 0.014], [0, top - 0.014]], 16),
    ];
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * PI * 2 + 0.5;
      wood.push(strut([0, 0.08, 0], [Math.cos(a) * 0.09, 0.004, Math.sin(a) * 0.09], 0.011, 0.007, 0.012));
    }
    g.add(part(merge(wood), K.dark));
    const brass = merge([
      lathe([[0, top], [0.03, top], [0.03, top + 0.006], [0.012, top + 0.012], [0.008, top + 0.02], [0.012, top + 0.03], [0.006, top + 0.034], [0.004, top + 0.1], [0, top + 0.1]], 20),
    ]);
    g.add(part(brass, K.brass, { cast: false }));
    // a pleated drum shade
    const n = 48;
    const shade = new THREE.CylinderGeometry(0.042, 0.06, 0.07, n, 1, true);
    const sp = shade.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      const a = Math.atan2(sp.getZ(i), sp.getX(i));
      const k = 1 + 0.035 * Math.cos(a * 24);
      sp.setX(i, sp.getX(i) * k);
      sp.setZ(i, sp.getZ(i) * k);
    }
    shade.computeVertexNormals();
    shade.translate(0, top + 0.09, 0);
    const sh = part(shade, K.shade, { cast: false });
    g.add(sh);
    const glow = K.glow(0xffb36a, 0.42);
    glow.position.set(0, top + 0.09, 0.03);
    g.add(glow);
    g.userData.lampGlow = glow;
    g.userData.shadeY = top + 0.09;
    g.userData.tea = new THREE.Vector3(0.045, top, 0.04);
    return g;
  },

  // a Boston fern in a terracotta pot on a little three-legged stand
  fern(K) {
    const g = new THREE.Group();
    const standH = 0.16;
    const legs = [lathe([[0, standH - 0.012], [0.08, standH - 0.012], [0.082, standH - 0.006], [0.08, standH], [0, standH]], 28)];
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * PI * 2 + 0.3;
      legs.push(strut([Math.cos(a) * 0.05, standH - 0.01, Math.sin(a) * 0.05], [Math.cos(a) * 0.075, 0, Math.sin(a) * 0.075], 0.008, 0.006, 0.004));
    }
    g.add(part(merge(legs), K.dark));
    const pot = lathe([[0, standH], [0.05, standH], [0.055, standH + 0.006], [0.068, standH + 0.08], [0.074, standH + 0.083], [0.075, standH + 0.095], [0.066, standH + 0.095], [0.062, standH + 0.085], [0, standH + 0.085]], 28);
    g.add(part(pot, K.clay, { cast: false }));
    // fronds: a curved spine with leaflets either side, arching out and down
    const R = rng(5);
    const fr = [];
    const N = 16;
    const base = standH + 0.085;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * PI * 2 + R() * 0.3;
      const len = 0.17 + R() * 0.08;
      const up = 0.5 + R() * 0.45;
      const segs = 9;
      const pos = [];
      const uv = [];
      for (let s = 0; s < segs; s++) {
        const t0 = s / segs;
        const t1 = (s + 1) / segs;
        const at = (t) => {
          const r = t * len;
          const y = Math.sin(t * PI * 0.9) * len * up * 0.55 - t * t * len * 0.35;
          return [Math.cos(a) * r, base + y, Math.sin(a) * r];
        };
        const p0 = at(t0);
        const p1 = at(t1);
        const w0 = 0.028 * Math.sin(PI * Math.min(1, t0 * 1.1 + 0.05));
        const w1 = 0.028 * Math.sin(PI * Math.min(1, t1 * 1.1 + 0.05));
        const sx = -Math.sin(a);
        const sz = Math.cos(a);
        // the blade, a little V along the spine so it catches light
        const q = (p, w, side) => [p[0] + sx * w * side, p[1] - w * 0.25, p[2] + sz * w * side];
        for (const side of [-1, 1]) {
          const a0 = q(p0, w0, side);
          const a1 = q(p1, w1, side);
          pos.push(...p0, ...a0, ...p1, ...a0, ...a1, ...p1);
          uv.push(t0, 0, t0, side, t1, 0, t0, side, t1, side, t1, 0);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.computeVertexNormals();
      fr.push(geo);
    }
    const fronds = part(merge(fr), K.fern);
    fronds.userData.base = base;
    g.add(fronds);
    return g;
  },

  // a round wicker basket with a cushion and a ball of wool
  'cat-bed'(K) {
    const g = new THREE.Group();
    const wick = lathe([[0, 0.004], [0.12, 0.004], [0.13, 0.02], [0.138, 0.07], [0.148, 0.09], [0.14, 0.098], [0.125, 0.09], [0.12, 0.03], [0, 0.03]], 40);
    wick.scale(1, 1, 0.82);
    g.add(part(wick, K.straw));
    const cush = lathe([[0, 0.03], [0.1, 0.032], [0.115, 0.045], [0.11, 0.06], [0.08, 0.066], [0, 0.064]], 32);
    cush.scale(1, 1, 0.8);
    g.add(part(fabricUV(cush), K.fabric(0x9b4f3a), { cast: false }));
    const ball = new THREE.SphereGeometry(0.03, 16, 12);
    ball.translate(0.12, 0.03, 0.11);
    g.add(part(fabricUV(ball), K.fabric(0x5d7a8a), { cast: false }));
    return g;
  },

  // a small button-backed armchair in rust velvet, with a cream cushion and turned legs
  armchair(K) {
    const g = new THREE.Group();
    const up = [];
    const W = 0.3;
    const D = 0.26;
    up.push(rbox(W - 0.02, 0.07, D - 0.03, 0, 0.13, 0.01, 0.02)); // seat
    up.push(rbox(W - 0.03, 0.04, D - 0.06, 0, 0.18, 0.025, 0.018)); // seat cushion
    up.push(rbox(W - 0.02, 0.24, 0.05, 0, 0.27, -D / 2 + 0.03, 0.022)); // back
    up.push(rbox(0.045, 0.12, D - 0.02, -W / 2 + 0.02, 0.2, 0.005, 0.02)); // arms
    up.push(rbox(0.045, 0.12, D - 0.02, W / 2 - 0.02, 0.2, 0.005, 0.02));
    // rolled arm fronts and a curved top rail
    const roll = new THREE.CylinderGeometry(0.03, 0.03, D - 0.02, 14);
    roll.rotateX(PI / 2);
    const r1 = roll.clone();
    r1.translate(-W / 2 + 0.02, 0.26, 0.005);
    const r2 = roll.clone();
    r2.translate(W / 2 - 0.02, 0.26, 0.005);
    up.push(r1, r2);
    const rail = new THREE.CylinderGeometry(0.03, 0.03, W - 0.02, 16);
    rail.rotateZ(PI / 2);
    rail.translate(0, 0.39, -D / 2 + 0.03);
    up.push(rail);
    g.add(part(fabricUV(merge(up)), K.fabric(0x8c4434)));
    const legs = [];
    for (const [x, z] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
      const l = lathe([[0, 0], [0.012, 0], [0.016, 0.03], [0.013, 0.06], [0.018, 0.09], [0, 0.095]], 12);
      l.translate(x * (W / 2 - 0.03), 0, z * (D / 2 - 0.03));
      legs.push(l);
    }
    g.add(part(merge(legs), K.dark, { cast: false }));
    const pil = rbox(0.13, 0.11, 0.04, 0.03, 0.25, -D / 2 + 0.08, 0.03);
    pil.rotateZ(0.12);
    g.add(part(fabricUV(pil), K.fabric(0xe7dcc6), { cast: false }));
    return g;
  },

  // a table gramophone: an oak case, a black record, a brass horn and tone arm
  gramophone(K) {
    const g = new THREE.Group();
    const caseG = merge([rbox(0.19, 0.1, 0.17, 0, 0.05, 0.01, 0.006), rbox(0.2, 0.012, 0.18, 0, 0.104, 0.01, 0.004)]);
    g.add(part(caseG, K.wood));
    const rec = lathe([[0, 0.11], [0.075, 0.11], [0.078, 0.113], [0.074, 0.116], [0.012, 0.116], [0.01, 0.12], [0, 0.12]], 36);
    rec.translate(0.0, 0, 0.02);
    const record = part(rec, K.black, { cast: false });
    g.add(record);
    g.userData.record = record;
    // the horn: a flared shell (outside and inside surfaces) rising from the back and opening forward
    const prof = [];
    const L = 26;
    for (let i = 0; i <= L; i++) {
      const t = i / L;
      prof.push([0.008 + 0.1 * Math.pow(t, 3.2), t * 0.22]);
    }
    for (let i = L; i >= 0; i--) {
      const t = i / L;
      prof.push([0.006 + 0.1 * Math.pow(t, 3.2) - 0.0025, t * 0.22 + 0.001]);
    }
    // the small end sits at the back of the case, the bell opens up and forward over the record
    const horn = lathe(prof, 28);
    horn.rotateX(PI * 0.3);
    horn.translate(0.055, 0.15, -0.075);
    const neck = strut([0.06, 0.11, -0.06], [0.056, 0.155, -0.074], 0.006, 0.008, 0.004);
    const arm = strut([0.06, 0.125, -0.04], [0.03, 0.121, 0.03], 0.003, 0.0025, 0);
    const crank = merge([box(0.006, 0.006, 0.05, -0.098, 0.06, 0.03), box(0.006, 0.04, 0.006, -0.1, 0.04, 0.055)]);
    g.add(part(merge([horn, neck, arm, crank]), K.brass));
    return g;
  },

  // a library globe on a tripod stand with a brass meridian
  globe(K) {
    const g = new THREE.Group();
    const cy = 0.24;
    const legs = [lathe([[0.012, 0.08], [0.016, 0.1], [0.012, 0.13], [0.014, cy - 0.09], [0, cy - 0.085]], 12)];
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * PI * 2 + 1;
      legs.push(strut([0, 0.09, 0], [Math.cos(a) * 0.085, 0.003, Math.sin(a) * 0.085], 0.009, 0.006, 0.014));
    }
    g.add(part(merge(legs), K.dark));
    const ring = new THREE.TorusGeometry(0.094, 0.004, 6, 48, PI * 1.15);
    ring.rotateZ(-PI * 0.075 - PI / 2 + 0.41);
    ring.translate(0, cy, 0);
    const pin = new THREE.CylinderGeometry(0.004, 0.004, 0.2, 6);
    pin.rotateZ(0.41);
    pin.translate(0, cy, 0);
    g.add(part(merge([ring, pin]), K.brass, { cast: false }));
    const ball = new THREE.SphereGeometry(0.085, 40, 24);
    const sphere = part(ball, K.globe);
    const tilt = new THREE.Group();
    tilt.position.set(0, cy, 0);
    tilt.rotation.z = 0.41;
    tilt.add(sphere);
    g.add(tilt);
    g.userData.spin = sphere;
    return g;
  },

  // a low open bookcase, full of old cloth-bound books
  bookcase(K) {
    const g = new THREE.Group();
    const W = 0.34;
    const H = 0.36;
    const D = 0.13;
    const t = 0.014;
    const c = [
      box(t, H, D, -W / 2 + t / 2, H / 2, 0),
      box(t, H, D, W / 2 - t / 2, H / 2, 0),
      rbox(W + 0.012, t + 0.004, D + 0.01, 0, H - t / 2, 0.003, 0.004),
      box(W - 2 * t, t, D, 0, 0.035, 0),
      box(W - 2 * t, t, D - 0.01, 0, 0.035 + (H - 0.035) / 2, 0),
      box(W, 0.03, 0.01, 0, 0.015, D / 2 - 0.006), // plinth
      box(W - 2 * t, H - 0.02, 0.006, 0, H / 2, -D / 2 + 0.003), // back
    ];
    g.add(part(merge(c), K.wood));
    const R = rng(3);
    const books = [];
    const shelfY = [0.035 + t / 2, 0.035 + (H - 0.035) / 2 + t / 2];
    const rowH = (H - 0.035) / 2 - t - 0.004;
    for (const y0 of shelfY) {
      let x = -W / 2 + t + 0.004;
      const x1 = W / 2 - t - 0.004;
      let lean = 0;
      while (x < x1 - 0.012) {
        const w = Math.min(x1 - x, 0.012 + R() * 0.014);
        const h = rowH * (0.72 + R() * 0.26);
        const d = D * (0.7 + R() * 0.2);
        if (R() < 0.08 && x > -W / 2 + 0.06) {
          lean = 0.2;
        }
        const b = box(w - 0.001, h, d, 0, h / 2, 0);
        // spines read from the canvas: u across the row, v up the book
        const uv = b.attributes.uv;
        const p = b.attributes.position;
        const u0 = R();
        for (let i = 0; i < p.count; i++) uv.setXY(i, u0 + (p.getX(i) + w / 2) / 0.5, (p.getY(i) / h) * 0.9 + 0.05);
        if (lean) {
          b.translate(w / 2, 0, 0);
          b.rotateZ(-lean);
          b.translate(-w / 2, 0, 0);
          lean = 0;
        }
        b.translate(x + w / 2, y0, -D / 2 + d / 2 + 0.008);
        books.push(b);
        x += w;
      }
    }
    g.add(part(merge(books), K.spines, { cast: false }));
    return g;
  },
};

// ------------------------------------------------------------------------------------------ newer pieces
Object.assign(BUILD, {
  // a little bed: oak head- and footboards with turned posts, a mattress, a folded-back quilt and a pillow
  bed(K) {
    const g = new THREE.Group();
    const W = 0.36;
    const D = 0.62;
    const wood = [rbox(W, 0.28, 0.024, 0, 0.14, -D / 2 + 0.012, 0.008), rbox(W, 0.16, 0.024, 0, 0.08, D / 2 - 0.012, 0.008), box(0.02, 0.05, D - 0.05, -W / 2 + 0.012, 0.075, 0), box(0.02, 0.05, D - 0.05, W / 2 - 0.012, 0.075, 0)];
    for (const [x, z, h] of [[-1, -1, 0.31], [1, -1, 0.31], [-1, 1, 0.18], [1, 1, 0.18]]) {
      const post = lathe([[0, 0], [0.014, 0], [0.014, h - 0.02], [0.02, h - 0.008], [0.012, h + 0.012], [0, h + 0.017]], 12);
      post.translate(x * (W / 2 - 0.004), 0, z * (D / 2 - 0.012));
      wood.push(post);
    }
    g.add(part(merge(wood), K.wood));
    g.add(part(fabricUV(rbox(W - 0.03, 0.046, D - 0.06, 0, 0.098, 0, 0.018)), K.fabric(0xefe6d6), { cast: false }));
    const q0 = D / 2 - 0.03 - D * 0.6;
    g.add(part(fabricUV(rbox(W - 0.012, 0.018, D * 0.6, 0, 0.128, q0 + D * 0.3, 0.009)), K.fabric(0x7d9a83)));
    g.add(part(fabricUV(rbox(W - 0.008, 0.022, 0.05, 0, 0.132, q0 + 0.024, 0.01)), K.fabric(0xe9dcc6), { cast: false }));
    g.add(part(fabricUV(rbox(0.2, 0.045, 0.1, 0, 0.14, -D / 2 + 0.085, 0.02)), K.fabric(0xf4ecdf), { cast: false }));
    return g;
  },

  // a big round floor cushion with piping and a button
  'floor-cushion'(K) {
    const g = new THREE.Group();
    const c = lathe([[0, 0.004], [0.11, 0.004], [0.135, 0.015], [0.145, 0.04], [0.135, 0.065], [0.11, 0.076], [0, 0.079]], 40);
    g.add(part(fabricUV(c), K.fabric(0xb4613f)));
    const btn = new THREE.SphereGeometry(0.012, 12, 8);
    btn.scale(1, 0.5, 1);
    btn.translate(0, 0.079, 0);
    const pipe = new THREE.TorusGeometry(0.145, 0.004, 6, 56);
    pipe.rotateX(PI / 2);
    pipe.translate(0, 0.04, 0);
    g.add(part(merge([fabricUV(btn), fabricUV(pipe)]), K.fabric(0xe8d3a8), { cast: false }));
    return g;
  },

  // a wooden rocking chair with spindles, arms and a blue seat pad
  'rocking-chair'(K) {
    const g = new THREE.Group();
    const W = 0.28;
    const D = 0.22;
    const w = [rbox(W, 0.018, D, 0, 0.16, 0.01, 0.006), rbox(W + 0.02, 0.034, 0.02, 0, 0.445, -D / 2 - 0.03, 0.008)];
    for (const sx of [-1, 1]) w.push(strut([sx * (W / 2 - 0.012), 0.16, -D / 2 + 0.02], [sx * (W / 2 - 0.005), 0.45, -D / 2 - 0.03], 0.009, 0.008));
    for (let i = -2; i <= 2; i++) w.push(strut([i * 0.04, 0.17, -D / 2 + 0.02], [i * 0.042, 0.43, -D / 2 - 0.028], 0.0045, 0.004));
    for (const [x, z] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) w.push(strut([x * (W / 2 - 0.015), 0.155, z * (D / 2 - 0.02)], [x * (W / 2 - 0.01), 0.022, z * (D / 2 - 0.01)], 0.008, 0.007));
    for (const sx of [-1, 1]) {
      const pts = [];
      for (let i = 0; i <= 8; i++) {
        const u = (i / 8) * 2 - 1;
        pts.push(new THREE.Vector3(sx * (W / 2 - 0.01), 0.012 + 0.03 * u * u, u * 0.18));
      }
      const t = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.008, 6, false);
      metreUV(t, 1);
      w.push(t);
      w.push(strut([sx * (W / 2 + 0.004), 0.28, -D / 2 + 0.015], [sx * (W / 2 + 0.012), 0.275, D / 2 - 0.005], 0.009, 0.009));
      w.push(strut([sx * (W / 2 - 0.004), 0.165, D / 2 - 0.02], [sx * (W / 2 + 0.012), 0.275, D / 2 - 0.005], 0.007, 0.007));
    }
    g.add(part(merge(w), K.wood));
    g.add(part(fabricUV(rbox(W - 0.025, 0.022, D - 0.03, 0, 0.18, 0.012, 0.01)), K.fabric(0x5f7a8a), { cast: false }));
    return g;
  },

  // a little olive tree in a terracotta pot (the leaves stir in the draught, like the fern)
  'olive-tree'(K) {
    const g = new THREE.Group();
    g.add(part(lathe([[0, 0.002], [0.07, 0.002], [0.075, 0.01], [0.09, 0.13], [0.1, 0.135], [0.1, 0.15], [0.088, 0.152], [0.085, 0.14], [0, 0.14]], 32), K.clay));
    const soil = new THREE.CircleGeometry(0.086, 24);
    soil.rotateX(-PI / 2);
    soil.translate(0, 0.142, 0);
    metreUV(soil, 1);
    const trunk = [soil, strut([0, 0.14, 0], [0.02, 0.38, 0.01], 0.014, 0.008, 0.02), strut([0.012, 0.3, 0.006], [-0.06, 0.5, -0.01], 0.007, 0.004, 0.015), strut([0.02, 0.36, 0.01], [0.07, 0.55, 0.02], 0.006, 0.004, 0.01), strut([0.02, 0.38, 0.01], [0.0, 0.62, -0.01], 0.006, 0.003, 0.01)];
    g.add(part(merge(trunk), K.dark, { cast: false }));
    const R = rng(11);
    const leaves = [];
    for (const [cx, cy, cz, r] of [[0.02, 0.5, 0, 0.085], [-0.06, 0.53, -0.02, 0.07], [0.07, 0.57, 0.02, 0.075], [0, 0.63, -0.01, 0.07], [-0.02, 0.44, 0.03, 0.06]]) {
      for (let i = 0; i < 46; i++) {
        const l = new THREE.PlaneGeometry(0.009, 0.034);
        l.rotateZ((R() - 0.5) * 2.4);
        l.rotateX((R() - 0.5) * 1.6);
        l.rotateY(R() * PI * 2);
        const a = R() * PI * 2;
        const b = Math.acos(2 * R() - 1);
        const d = r * Math.cbrt(R());
        l.translate(cx + d * Math.sin(b) * Math.cos(a), cy + d * Math.cos(b) * 0.8, cz + d * Math.sin(b) * Math.sin(a));
        leaves.push(l);
      }
    }
    g.add(part(merge(leaves), K.fern));
    return g;
  },

  // a small writing desk with a drawer, an inkwell and a book, and a round stool in front
  desk(K) {
    const g = new THREE.Group();
    const W = 0.32;
    const Dd = 0.17;
    const H = 0.25;
    const zd = -0.1;
    const w = [rbox(W, 0.018, Dd, 0, H - 0.009, zd, 0.005), box(W - 0.04, 0.05, Dd - 0.02, 0, H - 0.045, zd)];
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const l = lathe([[0, 0], [0.008, 0], [0.011, 0.2], [0.014, 0.215], [0, 0.222]], 10);
      l.translate(x * (W / 2 - 0.02), 0, zd + z * (Dd / 2 - 0.02));
      w.push(l);
    }
    const st = [lathe([[0, 0.118], [0.065, 0.118], [0.07, 0.125], [0.068, 0.135], [0, 0.137]], 24)];
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * PI * 2 + 0.3;
      st.push(strut([Math.cos(a) * 0.04, 0.12, Math.sin(a) * 0.04], [Math.cos(a) * 0.065, 0, Math.sin(a) * 0.065], 0.007, 0.006));
    }
    const stool = merge(st);
    stool.translate(0, 0, 0.12);
    w.push(stool);
    g.add(part(merge(w), K.wood));
    g.add(part(box(0.14, 0.032, 0.004, 0, H - 0.045, zd + Dd / 2 - 0.008), K.dark, { cast: false }));
    const knob = new THREE.SphereGeometry(0.006, 10, 8);
    knob.translate(0, H - 0.045, zd + Dd / 2 - 0.002);
    g.add(part(knob, K.brass, { cast: false }));
    const ink = lathe([[0, 0], [0.014, 0], [0.014, 0.015], [0.006, 0.02], [0.006, 0.026], [0, 0.026]], 12);
    ink.translate(0.1, H, zd);
    g.add(part(ink, K.black, { cast: false }));
    const book = box(0.09, 0.02, 0.064, 0, 0, 0);
    book.rotateY(0.25);
    book.translate(-0.07, H + 0.01, zd + 0.01);
    g.add(part(book, K.spines, { cast: false }));
    return g;
  },

  // a painted toy chest with a brass hasp
  'toy-chest'(K) {
    const g = new THREE.Group();
    const W = 0.28;
    const H = 0.13;
    const D = 0.16;
    g.add(part(fabricUV(merge([rbox(W, H, D, 0, H / 2 + 0.014, 0, 0.008), rbox(W + 0.01, 0.03, D + 0.01, 0, H + 0.03, 0, 0.012)])), K.fabric(0x8fa9bd)));
    const feet = [];
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) feet.push(box(0.024, 0.016, 0.024, x * (W / 2 - 0.016), 0.008, z * (D / 2 - 0.016)));
    g.add(part(merge(feet), K.dark, { cast: false }));
    g.add(part(merge([box(0.026, 0.04, 0.006, 0, H + 0.008, D / 2 + 0.005), box(W + 0.012, 0.012, 0.004, 0, H * 0.45, D / 2 + 0.003)]), K.brass, { cast: false }));
    return g;
  },

  // a little painting easel: an A-frame, a ledge and a canvas with a few soft daubs on it
  easel(K) {
    const g = new THREE.Group();
    const w = [
      strut([-0.075, 0.005, 0.04], [-0.012, 0.52, -0.01], 0.008, 0.006),
      strut([0.075, 0.005, 0.04], [0.012, 0.52, -0.01], 0.008, 0.006),
      strut([0, 0.005, -0.12], [0, 0.48, -0.02], 0.007, 0.006),
      rbox(0.2, 0.012, 0.035, 0, 0.2, 0.026, 0.004),
      box(0.15, 0.012, 0.012, 0, 0.47, 0.002),
    ];
    g.add(part(merge(w), K.wood));
    const canvas = rbox(0.21, 0.26, 0.016, 0, 0.335, 0.028, 0.003);
    canvas.rotateX(-0.06);
    g.add(part(canvas, K.fabric(0xf6f0e4)));
    // daubs: a sun, a hill and a little tree, as flat discs just proud of the canvas
    const daub = (hex, x, y, r, sx = 1) => {
      const d = new THREE.CircleGeometry(r, 18);
      d.scale(sx, 1, 1);
      d.translate(x, y, 0.0375);
      d.rotateX(-0.06);
      g.add(part(d, K.fabric(hex), { cast: false }));
    };
    daub(0xe0a24a, 0.05, 0.42, 0.022);
    daub(0x86a074, -0.01, 0.27, 0.07, 1.5);
    daub(0x5e7d5a, -0.05, 0.33, 0.022);
    daub(0x9dbbd0, 0.0, 0.38, 0.05, 1.8);
    return g;
  },
});

// What he does at each piece when he gets up and goes to it (bear/walk.js): sit on it, lie in it, or stand in
// front of it and look (or dance, or spin the globe). `at` is where his seat goes, in the piece's own space
// (front toward +z); `face` is which way he faces there (0 = out of the piece, PI = toward it).
const USE = {
  armchair: { kind: 'sit', at: [0, 0.2, 0.012], face: 0 },
  'rocking-chair': { kind: 'sit', at: [0, 0.19, 0.012], face: 0 },
  'cat-bed': { kind: 'sit', at: [0, 0.04, 0], face: 0 },
  'floor-cushion': { kind: 'sit', at: [0, 0.079, 0], face: 0 },
  bed: { kind: 'lie', at: [0, 0.125, 0.105], face: 0 },
  desk: { kind: 'sit', at: [0, 0.137, 0.12], face: PI },
  gramophone: { kind: 'dance', stand: 0.32 },
  globe: { kind: 'spin', stand: 0.3 },
  easel: { kind: 'paint', stand: 0.24 },
  bookcase: { kind: 'browse', stand: 0.24 },
  fern: { kind: 'water', stand: 0.26 },
  'olive-tree': { kind: 'water', stand: 0.27 },
  'toy-chest': { kind: 'play', stand: 0.25 },
  window: { kind: 'window' },
};

export const PIECE_IDS = Object.keys(BUILD);

export function pieceTexture(kind) {
  return kind === 'globe' ? globeTexture() : spinesTexture();
}

// K: the materials (see Decorator.kit). Returns a group with userData.pick set.
export function buildPiece(id, K, look = {}) {
  const g = BUILD[id](K);
  g.name = `piece-${id}`;
  g.userData.pick = { type: 'furnishing', id };
  // where he goes to use it: the table above, or else he stands in front of it and has a look
  const u = USE[id] || { kind: 'look' };
  const w2 = (look.w || 0.25) / 2;
  const d2 = (look.d || 0.25) / 2;
  const stand = (u.stand ?? d2 + 0.17) + 0.04;
  const at = new THREE.Vector3(...(u.at || [0, 0, stand]));
  const face = u.face ?? (u.at ? 0 : PI);
  // where he walks to before he gets on (the bed from either side, a chair from the front, the desk's stool
  // from behind it), all on the floor
  let approach;
  if (u.kind === 'lie') approach = [[w2 + 0.13, at.z], [-(w2 + 0.13), at.z]];
  else if (u.at && face === PI) approach = [[at.x, at.z + 0.17]];
  else if (u.at) approach = [[at.x, d2 + 0.13]];
  // things he stands by: off to one side at an angle (so she can see both him and it), whichever side is nearer
  else approach = [-1, 1].map((sx) => [sx * Math.sin(0.75) * stand, Math.cos(0.75) * stand]);
  g.userData.use = { id, kind: u.kind, at, face, approach: approach.map(([x, z]) => new THREE.Vector3(x, 0, z)), r: Math.max(w2, d2) * 0.9 };
  return g;
}

// ---------------------------------------------------------------------------------------------------- rugs
// A flat rug with rounded corners and a soft edge, UVs 0..1 over the top, and knotted fringe at the short ends.
function flatRug(w, d, h, fringe, seed) {
  const s = new THREE.Shape();
  const r = 0.012;
  s.moveTo(-w / 2 + r, -d / 2);
  s.lineTo(w / 2 - r, -d / 2);
  s.quadraticCurveTo(w / 2, -d / 2, w / 2, -d / 2 + r);
  s.lineTo(w / 2, d / 2 - r);
  s.quadraticCurveTo(w / 2, d / 2, w / 2 - r, d / 2);
  s.lineTo(-w / 2 + r, d / 2);
  s.quadraticCurveTo(-w / 2, d / 2, -w / 2, d / 2 - r);
  s.lineTo(-w / 2, -d / 2 + r);
  s.quadraticCurveTo(-w / 2, -d / 2, -w / 2 + r, -d / 2);
  const g = new THREE.ExtrudeGeometry(s, { depth: h * 0.6, bevelEnabled: true, bevelThickness: h * 0.4, bevelSize: h * 0.5, bevelSegments: 2, curveSegments: 3 });
  // shape xy -> floor xz, extrusion -> up
  g.rotateX(-PI / 2);
  g.translate(0, h * 0.4, 0);
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / w + 0.5, 0.5 - p.getZ(i) / d);
  // flatten anything that dipped below the floor
  for (let i = 0; i < p.count; i++) if (p.getY(i) < 0.0004) p.setY(i, 0.0004);
  const parts = [g];
  if (fringe) {
    const R = rng(seed);
    const pos = [];
    const uvs = [];
    const n = Math.round(d / 0.016);
    for (const end of [-1, 1]) {
      for (let i = 0; i < n; i++) {
        const z = -d / 2 + 0.01 + ((d - 0.02) * (i + 0.5)) / n;
        const len = 0.028 + R() * 0.012;
        const ang = (R() - 0.5) * 0.5;
        const x0 = end * (w / 2 - 0.002);
        const x1 = x0 + end * len * Math.cos(ang);
        const z1 = z + len * Math.sin(ang);
        const hw = 0.0025;
        // two tassel strands per knot
        for (const o of [-hw, hw]) {
          const y = 0.0012;
          pos.push(x0, y + 0.001, z + o - 0.0012, x1, y, z1 + o * 1.6 - 0.0012, x1, y, z1 + o * 1.6 + 0.0012, x0, y + 0.001, z + o - 0.0012, x1, y, z1 + o * 1.6 + 0.0012, x0, y + 0.001, z + o + 0.0012);
          const u = end < 0 ? 0.004 : 0.996;
          for (let k = 0; k < 6; k++) uvs.push(u, 0.5 + (z / d) * 0.9);
        }
      }
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    fg.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    fg.computeVertexNormals();
    // strands face up whichever way they were wound
    const nn = fg.attributes.normal;
    for (let i = 0; i < nn.count; i++) nn.setXYZ(i, 0, 1, 0);
    parts.push(fg);
  }
  return merge(parts);
}

// A sheepskin: a soft irregular outline with the legs of the pelt, lumpy wool, thin at the edge.
function pelt(w, d) {
  const R = rng(11);
  const rings = 14;
  const segs = 96;
  const lump = [];
  for (let i = 0; i < 6; i++) lump.push([R() * PI * 2, R() * 0.6, 0.3 + R() * 0.5]);
  const radius = (a) => {
    let k = 1;
    // four legs and the neck
    for (const [c, amp] of [[0.55, 0.16], [PI - 0.55, 0.16], [PI + 0.6, 0.14], [-0.6, 0.14], [PI / 2, 0.08]]) {
      const da = Math.atan2(Math.sin(a - c), Math.cos(a - c));
      k += amp * Math.exp(-(da * da) / 0.02);
    }
    // tufts
    k += 0.014 * Math.sin(a * 37 + 1.3) + 0.012 * Math.sin(a * 23 + 0.4) + 0.006 * Math.sin(a * 61);
    return k;
  };
  const pos = [];
  const uv = [];
  const vtx = (ri, si) => {
    const t = ri / rings;
    const a = (si / segs) * PI * 2;
    const k = radius(a);
    const x = Math.cos(a) * (w / 2) * t * k * 0.86;
    const z = Math.sin(a) * (d / 2) * t * k * 0.86;
    let h = 0.024 * Math.pow(1 - Math.pow(t, 3), 0.6);
    for (const [c, s, r] of lump) h += 0.004 * s * Math.cos(c + a * 3 + t * r * 9);
    h = Math.max(0.0015, h * (t > 0.96 ? 0.4 : 1));
    return [x, h, z];
  };
  for (let ri = 0; ri < rings; ri++) {
    for (let si = 0; si < segs; si++) {
      const q = [vtx(ri, si), vtx(ri + 1, si), vtx(ri + 1, si + 1), vtx(ri, si + 1)];
      const tri = (a, b, c) => {
        for (const v of [a, b, c]) {
          pos.push(...v);
          uv.push(v[0] / 0.45, v[2] / 0.45);
        }
      };
      tri(q[0], q[2], q[1]);
      tri(q[0], q[3], q[2]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

// look: LOOKS.rug[id]. mat: the rug's material. Returns a group placed under him.
// A round flat-woven rug: the same build as the oblong one, its picture laid across it edge to edge.
function roundRug(r, h) {
  const s = new THREE.Shape();
  s.absarc(0, 0, r, 0, PI * 2, false);
  const g = new THREE.ExtrudeGeometry(s, { depth: h * 0.6, bevelEnabled: true, bevelThickness: h * 0.4, bevelSize: h * 0.5, bevelSegments: 2, curveSegments: 48 });
  g.rotateX(-PI / 2);
  g.translate(0, h * 0.4, 0);
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / (2 * r) + 0.5, 0.5 - p.getZ(i) / (2 * r));
  for (let i = 0; i < p.count; i++) if (p.getY(i) < 0.0004) p.setY(i, 0.0004);
  return g;
}

// One of his own rugs (looks.js lookFrom): round or oblong, plain wool or his picture woven in.
export function buildCustomRug(id, look, mat) {
  const geo = look.shape === 'round' ? roundRug(look.r || look.w / 2, 0.006) : flatRug(look.w, look.d, 0.006, true, id.length);
  const m = new THREE.Mesh(geo, mat);
  m.receiveShadow = true;
  m.name = `rug-${id}`;
  const g = new THREE.Group();
  g.add(m);
  g.position.set(0, 0, look.shape === 'round' ? -0.04 : -0.06);
  return g;
}

export function buildRug(id, look, mat) {
  let geo;
  if (look.shape === 'pelt') geo = pelt(look.w, look.d);
  else geo = flatRug(look.w, look.d, id === 'persian' ? 0.008 : 0.005, true, id.length);
  const m = new THREE.Mesh(geo, mat);
  m.receiveShadow = true;
  m.name = `rug-${id}`;
  const g = new THREE.Group();
  g.add(m);
  // squared up to the room, nudged back a little so more of it shows in front of him
  if (look.shape === 'rect') g.position.set(0, 0, -0.06);
  else g.rotation.y = 0.35;
  return g;
}
