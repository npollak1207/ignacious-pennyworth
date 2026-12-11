// Things that come and go: his brass coat hook with a wooden hanger (and a spare scarf), the keepsakes that
// arrive at milestones, and small seasonal touches with a little life in them (candles that flicker and light
// the sill, fairy lights that twinkle along a pine garland, a lantern that glows).
//
// Keepsakes are placed for the framing: on a tall phone screen there is only a narrow strip of wall either side
// of him, on a wide screen there is a whole wall, so each keepsake has a spot for each.
import { THREE, box, merge, lathe, metreUV, rng } from './util.js';
import { L } from './arch.js';
import { SHELF } from './shelf.js';
import { glowCard } from './decor.js';

const HIT = new THREE.MeshBasicMaterial({ visible: false });

// the box round a group's solid parts in its own space (as if it stood at the origin, unturned)
function localBox(g) {
  const keep = [g.position.clone(), g.rotation.y];
  g.position.set(0, 0, 0);
  g.rotation.y = 0;
  g.updateMatrixWorld(true);
  const out = new THREE.Box3();
  g.traverse((o) => {
    if (!o.isMesh || !o.material || o.material.visible === false) return;
    if (o.material.transparent && o.material.depthWrite === false) return;
    out.union(new THREE.Box3().setFromObject(o));
  });
  g.position.copy(keep[0]);
  g.rotation.y = keep[1];
  g.updateMatrixWorld(true);
  return out.isEmpty() ? new THREE.Box3(new THREE.Vector3(-0.05, 0, -0.05), new THREE.Vector3(0.05, 0.1, 0.05)) : out;
}
const SILL_Y = L.Y0;
const SILL_Z = L.WZ - 0.06;

// where keepsakes step aside to when a piece of furniture she chose stands in a spot ('a' right, 'b' left)
// Where a keepsake steps aside to when furniture stands in its way: [spots that must all be taken, where it
// goes], the first that fits wins.
const SHIFT = {
  tall: {
    'one-month': [['bd', [-0.47, 0, -1.0, 0.3]], ['b', [-0.5, 0, -1.27, 0.3]]],
    'hundred-days': [['ac', [0.47, 0, -0.98, 2.2]], ['a', [0.55, 0, -1.22, 2.2]]],
  },
  wide: {
    'one-month': [['c', [1.42, 0, -0.95, -0.6]]],
    'hundred-days': [['bd', [-0.8, 0, -0.88, 0.4]], ['b', [-0.97, 0, -1.2, 0.4]], ['d', [-0.74, 0, -1.18, 0.4]]],
    'fifty-memories': [['b', [-0.36, 0, -0.5, 0.3]]],
  },
};

// spots for the tall (phone) and wide (desktop) framings: [x, y, z, rotY]
const SPOTS = {
  hook: { tall: [0.29, 0.47, L.WZ, 0], wide: [0.78, 0.47, L.WZ, 0] },
  'one-week': { tall: [0.2, 0.84, L.WZ + 0.012, 0], wide: [1.02, 0.52, L.WZ + 0.012, 0] },
  'one-year': { tall: [0.17, 0.82, L.WZ + 0.014, 0], wide: [1.04, 0.5, L.WZ + 0.014, 0] },
  'one-month': { tall: [-0.36, 0, -1.24, 0.3], wide: [1.24, 0, -1.12, -0.4] },
  'hundred-days': { tall: [0.44, 0, -1.2, 2.2], wide: [-0.8, 0, -1.16, 0.4] },
  'fifty-memories': { tall: [-0.27, 0, -0.62, 0.35], wide: [-0.55, 0, -0.62, 0.3] },
};

export class Props {
  constructor(room) {
    this.room = room;
    this.M = room.M;
    this.group = new THREE.Group();
    this.group.name = 'props';
    this.season = null;
    this.keep = new Set();
    this.built = {};
    this.seasonal = {};
    this.mode = '';
    this.busy = { a: false, b: false };
    this.flames = [];
    this.twinkles = [];
    this.wig = new Map();
    this.seasonalList = [];
    this._dt = 0;
    this._wigStep = (s, g) => {
      const dt = this._dt;
      s.v += (-s.a * 120 - s.v * 6) * dt;
      s.a += s.v * dt;
      g.rotation.z = s.base + s.a;
      if (Math.abs(s.a) < 1e-4 && Math.abs(s.v) < 1e-3) {
        g.rotation.z = s.base;
        this.wig.delete(g);
      }
    };
    this.buildHook();
  }

  // --------------------------------------------------------------------------------------------- the hook
  buildHook() {
    const M = this.M;
    const g = new THREE.Group();
    g.name = 'wardrobe-hook';
    const rose = new THREE.CylinderGeometry(0.0105, 0.0125, 0.004, 24);
    rose.rotateX(Math.PI / 2);
    rose.scale(0.82, 1.15, 1);
    rose.translate(0, 0.004, 0.002);
    const tube = (pts, r) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), 16, r, 8, false);
    const upper = tube(
      [
        [0, 0.008, 0.003],
        [0, 0.0, 0.016],
        [0, 0.002, 0.028],
        [0, 0.015, 0.034],
        [0, 0.026, 0.031],
      ],
      0.0026,
    );
    const ball1 = new THREE.SphereGeometry(0.0042, 12, 8);
    ball1.translate(0, 0.027, 0.03);
    const lower = tube(
      [
        [0, 0.001, 0.003],
        [0, -0.011, 0.012],
        [0, -0.01, 0.022],
        [0, -0.002, 0.024],
      ],
      0.0023,
    );
    const ball2 = new THREE.SphereGeometry(0.0035, 12, 8);
    ball2.translate(0, -0.001, 0.0235);
    const screws = merge([0.011, -0.003].map((y) => {
      const s = new THREE.SphereGeometry(0.0018, 8, 6);
      s.scale(1, 1, 0.5);
      s.translate(0, y, 0.0042);
      return s;
    }));
    const hook = new THREE.Mesh(merge([rose, upper, ball1, lower, ball2, screws]), M.brass);
    hook.castShadow = true;
    hook.userData.smallCaster = true;
    g.add(hook);

    // a wooden hanger on a brass wire, with his spare scarf folded over the bar
    const hanger = new THREE.Group();
    hanger.position.set(0, 0.0, 0.0172);
    // it rests against the dado rail and leans out over it (hanging flat, the scarf passed through the rail)
    hanger.rotation.x = -0.2;
    const wire = tube(
      [
        [0, -0.0035, -0.0045],
        [0, 0.0035, -0.0005],
        [0, 0.0025, 0.005],
        [0, -0.006, 0.0062],
        [0, -0.016, 0.003],
        [0, -0.024, 0.0],
      ],
      0.0011,
    );
    const bar = tube(
      [
        [-0.068, -0.05, 0],
        [-0.035, -0.033, 0],
        [0, -0.0265, 0],
        [0.035, -0.033, 0],
        [0.068, -0.05, 0],
      ],
      0.0045,
    );
    bar.scale(1, 1, 1.7);
    const caps = merge([-1, 1].map((s) => {
      const e = new THREE.SphereGeometry(0.0046, 10, 8);
      e.scale(1, 1, 1.7);
      e.translate(s * 0.068, -0.05, 0);
      return e;
    }));
    const wm = new THREE.Mesh(wire, M.brass);
    const bm = new THREE.Mesh(merge([bar, caps]), M.oakDark);
    bm.castShadow = true;
    bm.userData.smallCaster = true;
    hanger.add(wm, bm);
    // the scarf: a knitted band folded over the bar, the front end longer
    const scarf = this.scarf();
    scarf.position.set(-0.012, -0.028, 0);
    hanger.add(scarf);
    g.add(hanger);
    const hit = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.2, 0.06), HIT);
    hit.position.set(0, -0.06, 0.02);
    g.add(hit);
    g.userData.pick = { type: 'wardrobe' };
    this.group.add(g);
    this.hook = { group: g, hanger, swing: 0, swingV: 0 };
  }

  scarf() {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 256;
    const x = c.getContext('2d');
    // ribbed knit in forest green with an oatmeal stripe near each end
    for (let y = 0; y < 256; y++) {
      const stripe = (y > 18 && y < 30) || (y > 226 && y < 238);
      x.fillStyle = stripe ? '#cfc2a6' : '#3f5a47';
      x.fillRect(0, y, 64, 1);
    }
    for (let i = 0; i < 64; i += 4) {
      x.fillStyle = 'rgba(0,0,0,.12)';
      x.fillRect(i, 0, 1, 256);
      x.fillStyle = 'rgba(255,255,255,.06)';
      x.fillRect(i + 2, 0, 1, 256);
    }
    for (let y = 0; y < 256; y += 3) {
      x.fillStyle = 'rgba(0,0,0,.05)';
      x.fillRect(0, y, 64, 1);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, side: THREE.DoubleSide });
    const W = 0.027;
    const geo = new THREE.PlaneGeometry(W, 1, 6, 48);
    const p = geo.attributes.position;
    const front = 0.13;
    const back = 0.09;
    for (let i = 0; i < p.count; i++) {
      const v = p.getY(i) + 0.5; // 0..1 along the scarf
      const s = v * (front + back + 0.016);
      let y;
      let z;
      if (s < front) {
        y = -(front - s);
        z = 0.0065;
      } else if (s < front + 0.016) {
        const a = ((s - front) / 0.016) * Math.PI;
        y = Math.sin(a) * 0.006;
        z = Math.cos(a) * 0.0065;
      } else {
        y = -(s - front - 0.016);
        z = -0.0065;
      }
      // soft folds in the hanging ends
      const hang = Math.max(0, -y);
      z += Math.sin(hang * 60 + p.getX(i) * 40) * 0.0012 * Math.min(1, hang * 20);
      // a gentle twist down the hanging end
      const tw = Math.min(1, hang * 9) * 0.5 * (z > 0 ? 1 : -0.6);
      const x0 = p.getX(i);
      p.setXYZ(i, x0 * Math.cos(tw) + Math.sin(hang * 25) * 0.002, y, z + x0 * Math.sin(tw));
    }
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.userData.smallCaster = true;
    // a little fringe at each end
    const fr = [];
    for (const [yEnd, zEnd] of [[-front, 0.0065], [-back, -0.0065]]) {
      for (let k = 0; k < 7; k++) {
        const f = new THREE.CylinderGeometry(0.0006, 0.0005, 0.012, 3, 1, true);
        f.translate((k / 6 - 0.5) * W * 0.85, yEnd - 0.006, zEnd);
        fr.push(f);
      }
    }
    const fringe = new THREE.Mesh(merge(fr), this.M.twine);
    m.add(fringe);
    return m;
  }

  // ------------------------------------------------------------------------------------------- keepsakes
  setKeepsakes(ids) {
    const want = new Set(ids);
    if (want.has('one-year')) want.delete('one-week');
    for (const id of Object.keys(SPOTS)) {
      const on = want.has(id);
      if (on && !this.built[id]) this.built[id] = this.buildKeepsake(id);
      if (this.built[id]) this.built[id].visible = on;
    }
    this.keep = want;
    this.place(true);
  }

  buildKeepsake(id) {
    const M = this.M;
    let g;
    if (id === 'one-week') g = this.photoFrame();
    else if (id === 'one-year') g = this.portrait();
    else if (id === 'one-month') g = this.floorLamp();
    else if (id === 'hundred-days') g = this.fiddleLeaf();
    else g = this.books();
    g.userData.pick = { type: 'keepsake', id };
    this.group.add(g);
    void M;
    return g;
  }

  photoFrame() {
    const g = new THREE.Group();
    g.name = 'photo';
    const W = 0.085;
    const H = 0.105;
    const fm = new THREE.Mesh(frameGeo(W, H, 0.011, 0.008, 0.0025), this.M.oakDark);
    fm.castShadow = true;
    // a cream mount and the picture
    const mount = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.018, H - 0.018), this.M.pages);
    mount.position.z = 0.003;
    const pic = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.034, H - 0.036), new THREE.MeshStandardMaterial({ map: paintPhoto(), roughness: 0.35 }));
    pic.position.set(0, 0.002, 0.0034);
    g.add(fm, mount, pic);
    return g;
  }

  portrait() {
    const g = new THREE.Group();
    g.name = 'portrait';
    const W = 0.16;
    const H = 0.195;
    // a gilded frame: a deep swept outer moulding, a sight-edge bead, a linen slip
    const outer = new THREE.Mesh(merge([frameGeo(W, H, 0.024, 0.012, 0.006), frameGeo(W - 0.03, H - 0.03, 0.006, 0.016, 0.002)]), this.M.gilt);
    outer.castShadow = true;
    const slip = new THREE.Mesh(frameGeo(W - 0.042, H - 0.042, 0.007, 0.006, 0.001), this.M.linenCap);
    const canvas = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.054, H - 0.054), new THREE.MeshStandardMaterial({ map: paintPortrait(), roughness: 0.5, normalMap: this.room.tex.linen.normalMap, normalScale: new THREE.Vector2(0.12, 0.12) }));
    canvas.position.z = 0.004;
    g.add(outer, slip, canvas);
    return g;
  }

  floorLamp() {
    const M = this.M;
    const g = new THREE.Group();
    g.name = 'floor-lamp';
    const base = lathe(
      [
        [0, 0],
        [0.07, 0],
        [0.072, 0.004],
        [0.062, 0.012],
        [0.02, 0.018],
        [0.008, 0.024],
        [0, 0.024],
      ],
      32,
    );
    const stem = new THREE.CylinderGeometry(0.0045, 0.0045, 0.6, 10);
    stem.translate(0, 0.32, 0);
    const knuckle = new THREE.SphereGeometry(0.008, 12, 8);
    knuckle.translate(0, 0.42, 0);
    const harp = new THREE.TorusGeometry(0.032, 0.0018, 6, 24, Math.PI);
    harp.translate(0, 0.62, 0);
    const finial = new THREE.SphereGeometry(0.006, 10, 8);
    finial.translate(0, 0.656, 0);
    const brass = new THREE.Mesh(merge([base, stem, knuckle, harp, finial]), M.brass);
    brass.castShadow = true;
    g.add(brass);
    // the shade: linen, a gentle drum
    const shadeGeo = lathe(
      [
        [0.095, 0.55],
        [0.092, 0.565],
        [0.072, 0.69],
        [0.07, 0.7],
      ],
      36,
    );
    metreUV(shadeGeo, 12);
    const shade = new THREE.Mesh(shadeGeo, M.shade);
    shade.castShadow = true;
    g.add(shade);
    const glow = glowCard(0xffc27a, 0.55, 0);
    glow.position.set(0, 0.62, 0.02);
    g.add(glow);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 8), M.bulb);
    bulb.position.y = 0.6;
    g.add(bulb);
    g.userData.glow = glow;
    g.userData.shadeY = 0.62;
    return g;
  }

  fiddleLeaf() {
    const M = this.M;
    const g = new THREE.Group();
    g.name = 'fiddle-leaf';
    const pot = lathe(
      [
        [0, 0],
        [0.06, 0],
        [0.068, 0.01],
        [0.074, 0.1],
        [0.078, 0.11],
        [0.078, 0.118],
        [0.071, 0.118],
        [0.069, 0.11],
        [0, 0.11],
      ],
      36,
    );
    metreUV(pot, 4);
    const pm = new THREE.Mesh(pot, M.stoneware);
    pm.castShadow = true;
    pm.receiveShadow = true;
    g.add(pm);
    const soil = new THREE.CylinderGeometry(0.07, 0.07, 0.003, 24);
    soil.translate(0, 0.108, 0);
    g.add(new THREE.Mesh(soil, M.soil));
    const R = rng(91);
    const stemPts = [
      [0, 0.1, 0],
      [0.006, 0.25, 0.004],
      [-0.004, 0.42, -0.003],
      [0.003, 0.58, 0.002],
    ];
    const stemCurve = new THREE.CatmullRomCurve3(stemPts.map((p) => new THREE.Vector3(...p)));
    const stem = new THREE.Mesh(new THREE.TubeGeometry(stemCurve, 20, 0.007, 6, false), M.bark);
    stem.castShadow = true;
    g.add(stem);
    // broad, glossy violin-shaped leaves, held up and facing out, crowded toward the top of the stem
    const leafGeo = fiddleLeafGeo();
    const N = 30;
    const leaves = new THREE.InstancedMesh(leafGeo, M.fig, N);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const c = new THREE.Color();
    const c2 = new THREE.Color(0x5b8048);
    for (let i = 0; i < N; i++) {
      const t = 0.32 + Math.pow(i / (N - 1), 0.8) * 0.68;
      stemCurve.getPoint(t, p);
      const az = i * 2.4 + R() * 0.5;
      const up = 0.55 + (1 - t) * 0.25 + R() * 0.35;
      const roll = 1.05 + (R() - 0.5) * 0.6;
      e.set(roll, -az, up, 'YZX');
      q.setFromEuler(e);
      const sc = 0.75 + t * 0.4 + R() * 0.15;
      s.set(sc, sc, sc);
      m4.compose(p, q, s);
      leaves.setMatrixAt(i, m4);
      c.setHex(0x2f4a2b).lerp(c2, R() * 0.45 + t * 0.25);
      leaves.setColorAt(i, c);
    }
    leaves.castShadow = true;
    leaves.receiveShadow = true;
    g.add(leaves);
    g.userData.leaves = leaves;
    return g;
  }

  books() {
    const M = this.M;
    const g = new THREE.Group();
    g.name = 'books';
    const R = rng(17);
    const cloth = [0x4c6a55, 0x9a5a50, 0xa2ad94, 0x6f7f8c, 0xe0d2b6];
    const covers = [];
    const pages = [];
    const bands = [];
    const col = new THREE.Color();
    let y = 0;
    const dims = [
      [0.2, 0.032, 0.15],
      [0.18, 0.026, 0.13],
      [0.17, 0.03, 0.12],
      [0.15, 0.022, 0.11],
      [0.13, 0.028, 0.095],
    ];
    const m4 = new THREE.Matrix4();
    dims.forEach(([w, h, d], i) => {
      const ry = Math.PI / 2 + (R() - 0.5) * 0.35;
      m4.makeRotationY(ry).setPosition((R() - 0.5) * 0.012, y, (R() - 0.5) * 0.01);
      const cv = box(w, h, d, 0, h / 2, 0, { round: 0.003, seg: 2, uv: 12 });
      const c = cv.index ? cv.toNonIndexed() : cv;
      col.setHex(cloth[i % cloth.length]).convertSRGBToLinear();
      const cs = new Float32Array(c.attributes.position.count * 3);
      for (let k = 0; k < cs.length; k += 3) cs.set([col.r, col.g, col.b], k);
      c.setAttribute('color', new THREE.BufferAttribute(cs, 3));
      covers.push(c.applyMatrix4(m4));
      pages.push(box(w - 0.006, h - 0.005, d - 0.004, 0.003, h / 2, 0).applyMatrix4(m4));
      bands.push(box(0.0015, h * 0.6, 0.0012, -w / 2 - 0.0004, h / 2, -d * 0.25).applyMatrix4(m4), box(0.0015, h * 0.6, 0.0012, -w / 2 - 0.0004, h / 2, d * 0.25).applyMatrix4(m4));
      y += h;
    });
    const cm = new THREE.Mesh(mergeWithColor(covers), M.cloth);
    cm.castShadow = true;
    cm.receiveShadow = true;
    const pm = new THREE.Mesh(merge(pages), M.pages);
    pm.receiveShadow = true;
    // a ribbon marker trailing from the second book rides along with the gilt bands
    const rib = box(0.006, 0.05, 0.0008, 0, 0, 0);
    rib.rotateX(0.2);
    rib.rotateY(0.3);
    rib.rotateZ(0.2);
    rib.translate(0.05, 0.035, 0.068);
    g.add(cm, pm, new THREE.Mesh(merge(bands), M.gilt), new THREE.Mesh(rib, M.ribbon));
    return g;
  }

  // keepsakes and the lamp move to the right spots for the framing
  place(force) {
    const st = this.room.stage;
    const aspect = st ? st.camera.aspect : 0.5;
    const mode = aspect < 0.85 ? 'tall' : 'wide';
    if (mode === this.mode && !force) return;
    this.mode = mode;
    for (const [id, spot] of Object.entries(SPOTS)) {
      const g = id === 'hook' ? this.hook.group : this.built[id];
      if (!g) continue;
      const sh = (SHIFT[mode][id] || []).find(([need]) => [...need].every((k) => this.busy[k]));
      const [x, y, z, ry] = sh ? sh[1] : spot[mode];
      g.position.set(x, y, z);
      g.rotation.y = ry;
    }
    // the season's things sit on the sill where a phone can see them
    for (const g of Object.values(this.seasonal)) g.userData.place?.(mode, this.busy);
    // where each one would like to be (clearFloor starts from here every time, so nothing drifts)
    for (const g of this.group.children) g.userData.home = [g.position.x, g.position.y, g.position.z, g.rotation.y];
    // furniture stands clear of whatever is on the wall now, and things on the floor clear of the furniture
    if (this.room.decor) this.room.decor.unsettled = true;
  }

  // Things standing on the floor (keepsakes, the autumn pumpkins) keep out of the furniture's way: each takes
  // the first place that touches nothing (blocks: world boxes of the furniture and of things on the wall):
  // its own spot, then its step-aside spots, then the nearest clear floor, sideways before forwards, never
  // in front of him.
  clearFloor(blocks) {
    const mode = this.mode || 'tall';
    const placed = [];
    const hits = (x, z, r, y0, y1) => {
      for (const b of blocks) {
        if (b.max.y <= y0 || b.min.y >= y1) continue;
        const dx = Math.max(b.min.x - x, 0, x - b.max.x);
        const dz = Math.max(b.min.z - z, 0, z - b.max.z);
        if (dx * dx + dz * dz < (r + 0.015) * (r + 0.015)) return true;
      }
      for (const o of placed) if (Math.hypot(o.x - x, o.z - z) < o.r + r + 0.02) return true;
      return false;
    };
    for (const [key, g] of [...Object.entries(this.built), ...Object.entries(this.seasonal)]) {
      const home = g?.userData.home;
      if (!g?.visible || !home) continue;
      const lb = g.userData.localBox || (g.userData.localBox = localBox(g));
      if (home[1] + lb.min.y > 0.02) continue; // on the wall, the sill or the shelf
      // (round enough to hold it whichever way it is turned)
      const r = Math.max(Math.hypot(lb.min.x, lb.min.z), Math.hypot(lb.min.x, lb.max.z), Math.hypot(lb.max.x, lb.min.z), Math.hypot(lb.max.x, lb.max.z), 0.03);
      const y0 = home[1] + lb.min.y;
      const y1 = home[1] + lb.max.y;
      const tries = [home, ...(SHIFT[mode][key] || []).map(([, at]) => at)];
      const HW = L.HW - r - 0.05;
      const near = [];
      for (const dz of [0, 0.1, 0.2, 0.32, 0.45]) {
        for (let dx = -0.9; dx <= 0.9001; dx += 0.06) {
          const x = home[0] + dx;
          const z = Math.max(L.WZ + r + 0.03, home[2] + dz);
          if (Math.abs(x) > HW || z > -0.3 || Math.hypot(x, z) < r + 0.32) continue;
          near.push([Math.abs(dx) + dz * 1.6, x, z]);
        }
      }
      near.sort((a, b) => a[0] - b[0]);
      for (const [, x, z] of near) tries.push([x, home[1], z, home[3]]);
      const at = tries.find(([x, , z]) => !hits(x, z, r, y0, y1)) || home;
      g.position.set(at[0], at[1], at[2]);
      g.rotation.y = at[3];
      placed.push({ x: at[0], z: at[2], r });
    }
  }

  // furniture she chose stands in spot a (right of him) and/or b (left): keepsakes there step aside
  setBusy(busy) {
    const next = { a: !!busy.a, b: !!busy.b, c: !!busy.c, d: !!busy.d };
    if (Object.keys(next).every((k) => next[k] === !!this.busy[k])) return;
    this.busy = next;
    this.place(true);
  }

  // keepsakes standing on the floor (he walks round them)
  floorThings(out = []) {
    out.length = 0;
    for (const [id, g] of Object.entries(this.built)) if (g?.visible && SPOTS[id] && g.position.y < 0.05) out.push(g);
    return out;
  }

  // --------------------------------------------------------------------------------------------- seasons
  setSeason(season) {
    this.season = season;
    const want = {
      holidays: ['garland', 'candle'],
      winter: ['candle', 'sprig'],
      valentines: ['rose'],
      spring: ['tulips'],
      summer: ['daisies'],
      autumn: ['pumpkins'],
      harvest: ['pumpkins', 'candle'],
      halloween: ['lantern', 'pumpkins'],
    }[season] || [];
    for (const k of want) if (!this.seasonal[k]) this.seasonal[k] = this.buildSeasonal(k);
    for (const [k, g] of Object.entries(this.seasonal)) g.visible = want.includes(k);
    this.place(true);
  }

  buildSeasonal(k) {
    const g = { garland: () => this.garland(), candle: () => this.candle(), sprig: () => this.sprig(), rose: () => this.rose(), tulips: () => this.tulips(), daisies: () => this.daisies(), pumpkins: () => this.pumpkins(), lantern: () => this.lantern() }[k]();
    g.name = `season-${k}`;
    this.group.add(g);
    this.seasonalList.push(g);
    return g;
  }

  // a pillar candle on a brass dish, its flame alive
  candle() {
    const M = this.M;
    const g = new THREE.Group();
    const dish = lathe(
      [
        [0, 0],
        [0.034, 0],
        [0.037, 0.006],
        [0.034, 0.007],
        [0.03, 0.003],
        [0, 0.003],
      ],
      28,
    );
    const dm = new THREE.Mesh(dish, M.brass);
    dm.castShadow = true;
    const wax = lathe(
      [
        [0, 0.003],
        [0.022, 0.003],
        [0.0225, 0.07],
        [0.021, 0.074],
        [0.016, 0.071],
        [0.0, 0.0695],
      ],
      28,
    );
    const wm = new THREE.Mesh(wax, M.wax);
    wm.castShadow = true;
    const wick = new THREE.Mesh(new THREE.CylinderGeometry(0.0007, 0.0007, 0.007, 5), M.iron);
    wick.position.y = 0.073;
    const flame = this.flame(0.0072, 0.022);
    flame.position.y = 0.0765;
    g.add(dm, wm, wick, flame);
    g.userData.place = (mode) => g.position.set(mode === 'tall' ? -0.34 : -0.4, SILL_Y, SILL_Z + 0.02);
    this.flames.push({ group: g, flame, light: 'candle', wax: M.wax, phase: 0 });
    return g;
  }

  flame(r, h) {
    const geo = lathe(
      [
        [0, 0],
        [r * 0.7, h * 0.12],
        [r, h * 0.3],
        [r * 0.85, h * 0.5],
        [r * 0.45, h * 0.78],
        [0, h],
      ],
      14,
    );
    const g = new THREE.Group();
    const core = new THREE.Mesh(geo, this.M.flame);
    const glow = glowCard(0xffb15c, h * 6, 0.85);
    glow.position.y = h * 0.45;
    g.add(core, glow);
    g.userData.core = core;
    g.userData.glow = glow;
    return g;
  }

  // pine: little sprigs (a twig with two rows of needles) scattered along a curve, all in one instanced draw
  sprigs(curve, n, spread, seed = 3, scale = 1) {
    const inst = new THREE.InstancedMesh(sprigGeo(), this.M.pine, n);
    const R = rng(seed);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const d = new THREE.Vector3();
    const t = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const sc = new THREE.Vector3();
    const col = new THREE.Color();
    const c2 = new THREE.Color(0x56714a);
    for (let i = 0; i < n; i++) {
      const u = (i + R()) / n;
      curve.getPoint(u, p);
      curve.getTangent(u, t);
      // point outward and along the run, mostly toward the room and down a little
      d.set(R() - 0.5, R() - 0.6, R() * 0.9 + 0.1).addScaledVector(t, (R() - 0.5) * 1.6).normalize();
      q.setFromUnitVectors(up, d);
      p.addScaledVector(d, R() * spread * 0.25);
      const s = scale * (0.75 + R() * 0.5);
      sc.set(s, s, s);
      m4.compose(p, q, sc);
      inst.setMatrixAt(i, m4);
      inst.setColorAt(i, col.setHex(0x2a4230).lerp(c2, R() * 0.55));
    }
    inst.receiveShadow = true;
    return inst;
  }

  sprig() {
    const M = this.M;
    const g = new THREE.Group();
    const vase = new THREE.Mesh(lathe([[0, 0], [0.016, 0], [0.018, 0.04], [0.012, 0.07], [0.013, 0.078], [0, 0.078]], 20), M.glass);
    vase.renderOrder = 3;
    g.add(vase);
    const a = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0.05, 0), new THREE.Vector3(0.01, 0.1, 0.004), new THREE.Vector3(0.024, 0.16, 0)]);
    const b = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0.05, 0), new THREE.Vector3(-0.012, 0.09, 0), new THREE.Vector3(-0.028, 0.13, -0.004)]);
    g.add(this.sprigs(a, 9, 0.01, 5, 0.8), this.sprigs(b, 7, 0.01, 6, 0.75));
    g.add(new THREE.Mesh(merge([new THREE.TubeGeometry(a, 8, 0.0012, 4), new THREE.TubeGeometry(b, 8, 0.0012, 4)]), M.stemDry));
    g.userData.place = (mode) => g.position.set(mode === 'tall' ? -0.39 : -0.5, SILL_Y, SILL_Z + 0.01);
    return g;
  }

  // pine garland draped along the shelf edge with warm fairy lights
  garland() {
    const M = this.M;
    const g = new THREE.Group();
    const S = SHELF;
    const z = L.WZ + S.d + 0.014;
    const y = S.y - S.t * 0.5;
    const pts = [];
    const swags = 3;
    const x0 = S.x0 + 0.02;
    const x1 = S.x1 - 0.02;
    // short tails at each end, swags along the edge
    pts.push(new THREE.Vector3(x0 - 0.006, y - 0.075, z - 0.006), new THREE.Vector3(x0, y - 0.03, z));
    for (let i = 0; i <= swags * 8; i++) {
      const t = i / (swags * 8);
      const x = x0 + (x1 - x0) * t;
      const sag = Math.pow(Math.abs(Math.sin(t * swags * Math.PI)), 1.3) * 0.042;
      pts.push(new THREE.Vector3(x, y - sag + 0.008, z + sag * 0.25));
    }
    pts.push(new THREE.Vector3(x1, y - 0.035, z), new THREE.Vector3(x1 + 0.006, y - 0.08, z - 0.006));
    const curve = new THREE.CatmullRomCurve3(pts);
    const body = new THREE.Mesh(new THREE.TubeGeometry(curve, 90, 0.008, 5, false), M.pineBody);
    body.castShadow = true;
    body.userData.smallCaster = true;
    g.add(body);
    g.add(this.sprigs(curve, 360, 0.03, 9, 1.05));
    // little pine cones and a few dried orange slices
    const cone = new THREE.SphereGeometry(0.0085, 8, 6);
    cone.scale(0.72, 1.25, 0.72);
    const cones = [];
    for (const t of [0.1, 0.36, 0.64, 0.9]) {
      const c = cone.clone();
      const p = curve.getPoint(t);
      c.rotateZ(0.3);
      c.translate(p.x, p.y - 0.012, p.z + 0.01);
      cones.push(c);
    }
    g.add(new THREE.Mesh(merge(cones), M.cone));
    // fairy lights on a fine wire
    const N = 30;
    const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.0028, 8, 6), M.fairy, N);
    const phase = new Float32Array(N);
    const R = rng(12);
    const m4 = new THREE.Matrix4();
    for (let i = 0; i < N; i++) {
      const p = curve.getPoint(0.05 + (i / (N - 1)) * 0.9);
      p.z += 0.012 + R() * 0.006;
      p.y += (R() - 0.5) * 0.01;
      p.x += (R() - 0.5) * 0.006;
      m4.makeTranslation(p.x, p.y, p.z);
      bulbs.setMatrixAt(i, m4);
      phase[i] = R() * 6.28;
    }
    bulbs.geometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phase, 1));
    g.add(bulbs);
    const halo = glowCard(0xffb060, 1, 0.0);
    halo.scale.set(S.x1 - S.x0 + 0.1, 0.2, 1);
    halo.position.set((S.x0 + S.x1) / 2, y - 0.02, L.WZ + 0.004);
    g.add(halo);
    this.twinkles.push({ group: g, halo });
    g.userData.place = () => {};
    return g;
  }

  rose() {
    const M = this.M;
    const g = new THREE.Group();
    const vase = new THREE.Mesh(
      lathe(
        [
          [0, 0],
          [0.017, 0],
          [0.021, 0.02],
          [0.017, 0.05],
          [0.007, 0.085],
          [0.0075, 0.1],
          [0.0095, 0.104],
          [0, 0.104],
        ],
        24,
      ),
      M.glass,
    );
    vase.renderOrder = 3;
    const water = new THREE.Mesh(lathe([[0, 0.002], [0.016, 0.002], [0.019, 0.02], [0.015, 0.045], [0, 0.045]], 18), M.water);
    water.renderOrder = 2;
    const stemC = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0.01, 0), new THREE.Vector3(0.002, 0.1, 0), new THREE.Vector3(-0.004, 0.17, 0.003), new THREE.Vector3(0.0, 0.205, 0.004)]);
    const stem = new THREE.Mesh(new THREE.TubeGeometry(stemC, 12, 0.0018, 5, false), M.stem);
    g.add(water, stem, vase);
    // the bloom: cupped petals in a spiral
    const petal = new THREE.SphereGeometry(0.014, 10, 8, 0, Math.PI * 0.9, 0, Math.PI * 0.55);
    const petals = [];
    for (let i = 0; i < 11; i++) {
      const pg = petal.clone();
      const r = 0.45 + i * 0.055;
      pg.scale(r, 0.9 + i * 0.03, r);
      pg.rotateY(i * 2.39);
      pg.rotateX((i - 5) * 0.03);
      pg.translate(0, 0.205 - i * 0.0008, 0.004);
      petals.push(pg);
    }
    const bloom = new THREE.Mesh(merge(petals), M.rose);
    bloom.castShadow = true;
    const leaf = new THREE.SphereGeometry(0.009, 8, 6);
    leaf.scale(1, 0.25, 0.5);
    const l1 = leaf.clone();
    l1.rotateZ(0.5);
    l1.translate(0.01, 0.15, 0.002);
    const l2 = leaf.clone();
    l2.rotateZ(-0.6);
    l2.translate(-0.01, 0.125, 0.0);
    g.add(bloom, new THREE.Mesh(merge([l1, l2]), M.leaf));
    g.userData.place = (mode) => g.position.set(mode === 'tall' ? -0.36 : -0.42, SILL_Y, SILL_Z + 0.015);
    g.userData.sway = bloom;
    return g;
  }

  jug(color) {
    const M = this.M;
    const geo = lathe(
      [
        [0, 0],
        [0.022, 0],
        [0.026, 0.01],
        [0.028, 0.04],
        [0.022, 0.065],
        [0.019, 0.075],
        [0.022, 0.082],
        [0.02, 0.083],
        [0.016, 0.076],
        [0, 0.07],
      ],
      28,
    );
    const m = new THREE.Mesh(geo, color === 'sage' ? M.glazeSage : M.stoneware);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  tulips() {
    const M = this.M;
    const g = new THREE.Group();
    g.add(this.jug('cream'));
    const heads = [];
    const stems = [];
    const leaves = [];
    const tips = [
      [-0.03, 0.19, 0.004, 0],
      [0.004, 0.215, -0.004, 1],
      [0.034, 0.18, 0.006, 0],
    ];
    for (const [x, y, z, k] of tips) {
      const c = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0.06, 0), new THREE.Vector3(x * 0.4, y * 0.6, z * 0.5), new THREE.Vector3(x, y - 0.02, z)]);
      stems.push(new THREE.TubeGeometry(c, 10, 0.0022, 5, false));
      const h = tulipHead();
      h.translate(x, y - 0.022, z);
      (k ? heads : heads).push([h, k]);
      const lf = new THREE.SphereGeometry(0.012, 8, 6);
      lf.scale(0.35, 3.5, 0.15);
      lf.rotateZ(x * 6);
      lf.translate(x * 0.5, 0.1, z + 0.004);
      leaves.push(lf);
    }
    g.add(new THREE.Mesh(merge(stems), M.stem), new THREE.Mesh(merge(leaves), M.leaf));
    g.add(new THREE.Mesh(merge(heads.filter((h) => !h[1]).map((h) => h[0])), M.tulipBlush));
    g.add(new THREE.Mesh(merge(heads.filter((h) => h[1]).map((h) => h[0])), M.tulipCream));
    g.userData.place = (mode) => g.position.set(mode === 'tall' ? -0.37 : -0.45, SILL_Y, SILL_Z + 0.01);
    return g;
  }

  daisies() {
    const M = this.M;
    const g = new THREE.Group();
    g.add(this.jug('sage'));
    const R = rng(4);
    const stems = [];
    const centers = [];
    const petals = [];
    for (let i = 0; i < 6; i++) {
      const a = i * 1.05 + R() * 0.4;
      const r = 0.012 + R() * 0.03;
      const top = new THREE.Vector3(Math.cos(a) * r, 0.14 + R() * 0.06, Math.sin(a) * r * 0.6 + 0.006);
      const c = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0.06, 0), new THREE.Vector3(top.x * 0.5, top.y * 0.7, top.z * 0.5), top]);
      stems.push(new THREE.TubeGeometry(c, 8, 0.0014, 4, false));
      const ce = new THREE.SphereGeometry(0.0042, 8, 6);
      ce.scale(1, 0.6, 1);
      ce.rotateX(1.2);
      ce.translate(top.x, top.y, top.z + 0.001);
      centers.push(ce);
      for (let k = 0; k < 14; k++) {
        const p = new THREE.PlaneGeometry(0.0034, 0.012);
        p.translate(0, 0.0095, 0);
        p.rotateZ((k / 14) * Math.PI * 2);
        p.rotateX(-0.35);
        p.translate(top.x, top.y, top.z);
        petals.push(p);
      }
    }
    g.add(new THREE.Mesh(merge(stems), M.stem), new THREE.Mesh(merge(centers), M.daisyHeart), new THREE.Mesh(merge(petals), M.petal));
    g.userData.place = (mode) => g.position.set(mode === 'tall' ? -0.37 : -0.45, SILL_Y, SILL_Z + 0.01);
    return g;
  }

  pumpkin(r, h, ribs, mat, stemMat) {
    const pts = [];
    for (let i = 0; i <= 12; i++) {
      const a = (i / 12) * Math.PI;
      pts.push([Math.sin(a) * r, (1 - Math.cos(a)) * h * 0.5]);
    }
    const geo = new THREE.LatheGeometry(
      pts.map(([x, y]) => new THREE.Vector2(x, y)),
      48,
    );
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const a = Math.atan2(p.getZ(i), p.getX(i));
      const k = 1 - 0.07 * Math.pow(Math.abs(Math.cos((a * ribs) / 2)), 3);
      p.setX(i, p.getX(i) * k);
      p.setZ(i, p.getZ(i) * k);
      // a dimple at the top where the stem sits
      const rr = Math.hypot(p.getX(i), p.getZ(i));
      if (p.getY(i) > h * 0.7) p.setY(i, p.getY(i) - Math.max(0, 0.25 - rr / r) * h * 0.35);
    }
    geo.computeVertexNormals();
    const g = new THREE.Group();
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    const stem = new THREE.CylinderGeometry(r * 0.08, r * 0.12, h * 0.25, 6);
    stem.rotateZ(0.25);
    stem.translate(0.004, h * 0.98, 0);
    g.add(m, new THREE.Mesh(stem, stemMat));
    g.userData.body = m;
    return g;
  }

  pumpkins() {
    const M = this.M;
    const g = new THREE.Group();
    const a = this.pumpkin(0.07, 0.085, 10, M.pumpkin, M.stemDry);
    a.position.set(0, 0, 0);
    const b = this.pumpkin(0.048, 0.055, 8, M.pumpkinWhite, M.stemDry);
    b.position.set(0.085, 0, 0.03);
    const c = this.pumpkin(0.03, 0.05, 6, M.gourd, M.stemDry);
    c.position.set(-0.06, 0, 0.05);
    c.rotation.z = 0.2;
    g.add(a, b, c);
    g.userData.place = (mode, busy) => {
      if (busy?.b) g.position.set(mode === 'tall' ? -0.47 : -0.86, 0, mode === 'tall' ? -1.1 : -0.92);
      else g.position.set(mode === 'tall' ? -0.31 : -0.62, 0, mode === 'tall' ? -1.2 : -1.12);
    };
    return g;
  }

  lantern() {
    const M = this.M;
    const g = new THREE.Group();
    const p = this.pumpkin(0.045, 0.06, 10, M.lanternPumpkin, M.stemDry);
    p.rotation.y = Math.PI; // the carved face is drawn at the back of the texture
    g.add(p);
    const glow = glowCard(0xffa448, 0.22, 0.0);
    glow.position.set(0, 0.03, 0.05);
    g.add(glow);
    g.userData.place = (mode) => g.position.set(mode === 'tall' ? -0.35 : -0.42, SILL_Y, SILL_Z + 0.025);
    this.flames.push({ group: g, flame: null, glow, light: 'candle', lantern: M.lanternPumpkin, phase: 1.3 });
    return g;
  }

  // ------------------------------------------------------------------------------------------- per frame
  retarget(state) {
    this.state = state;
  }

  update(dt, t) {
    this.place(false);
    const room = this.room;
    const lights = room.lights;
    const night = room.P ? room.nightAmount() : 0;
    // the hook's hanger settles after a poke, and breathes a little in the draft
    const h = this.hook;
    h.swingV += (-h.swing * 30 - h.swingV * 1.6) * dt;
    h.swing += h.swingV * dt;
    h.hanger.rotation.z = h.swing + Math.sin(t * 0.8) * 0.006;
    this._dt = dt;
    if (this.wig.size) this.wig.forEach(this._wigStep);
    // candles and lanterns: one flicker drives the flame, its glow and the warm light on the sill
    let candleI = 0;
    let candlePos = null;
    for (const f of this.flames) {
      if (!f.group.visible) continue;
      const ph = f.phase;
      const fl = 0.82 + 0.1 * Math.sin(t * 9.3 + ph) + 0.06 * Math.sin(t * 23.1 + ph * 2) + 0.05 * Math.sin(t * 3.1 + ph);
      if (f.flame) {
        f.flame.scale.set(1 - (fl - 0.85) * 0.6, 0.85 + (fl - 0.8) * 1.4, 1);
        f.flame.rotation.z = Math.sin(t * 2.3 + ph) * 0.05;
        f.flame.userData.glow.material.opacity = 0.55 + 0.4 * fl;
        f.wax.emissiveIntensity = 0.08 + 0.06 * fl;
      }
      if (f.lantern) {
        f.lantern.emissiveIntensity = 1.6 * fl;
        f.glow.material.opacity = 0.35 * fl;
      }
      candleI = Math.max(candleI, fl * (f.lantern ? 0.5 : 0.36));
      candlePos = f.group;
    }
    lights.candle.intensity = candleI * (0.45 + 0.55 * night);
    if (candlePos) lights.candle.position.set(candlePos.position.x, candlePos.position.y + 0.09, candlePos.position.z + 0.04);
    // fairy lights
    let fairyI = 0;
    for (const tw of this.twinkles) {
      if (!tw.group.visible) continue;
      fairyI = 0.5 + 0.5 * night;
      tw.halo.material.opacity = 0.05 + 0.12 * night;
    }
    this.M.fairy.userData.uT.value = t;
    this.M.fairy.userData.uOn.value = 0.6 + 0.6 * night;
    lights.fairy.intensity = fairyI * (0.18 + 0.02 * Math.sin(t * 1.7));
    // the floor lamp glows from dusk, and at bedtime
    const lamp = this.built['one-month'];
    if (lamp?.visible) {
      const on = room.lampAmount();
      this.M.shade.emissiveIntensity = on * 0.75;
      this.M.bulb.color.setRGB(0.3 + on * 4, 0.25 + on * 3, 0.18 + on * 1.8);
      lamp.userData.glow.material.opacity = on * 0.4;
      lights.lampGlow.intensity = on * 0.32;
      lamp.getWorldPosition(lights.lampGlow.position);
      lights.lampGlow.position.y += lamp.userData.shadeY;
    } else lights.lampGlow.intensity = 0;
    // leaves stir
    if (this.M.fig.userData.uT) this.M.fig.userData.uT.value = t;
    for (const g of this.seasonalList) if (g.visible && g.userData.sway) g.userData.sway.rotation.z = Math.sin(t * 0.9) * 0.02;
  }

  poke(pick) {
    if (!pick) return false;
    if (pick.type === 'wardrobe') {
      this.hook.swingV += 2.4;
      return true;
    }
    if (pick.type === 'keepsake' && this.built[pick.id]) {
      const g = this.built[pick.id];
      this.wig.set(g, { a: 0, v: 0.9, base: 0 });
      return true;
    }
    return false;
  }

  setQuality(q) {
    const hi = q === 'high';
    this.group.traverse((o) => {
      if (o.isMesh && o.userData.smallCaster) o.castShadow = hi;
    });
  }

  dispose() {}
}

// ------------------------------------------------------------------------------------------- helpers
// merge non-indexed geometries that carry a colour attribute
function mergeWithColor(list) {
  let n = 0;
  for (const g of list) n += g.attributes.position.count;
  const c = new Float32Array(n * 3);
  let o = 0;
  for (const g of list) {
    c.set(g.attributes.color.array, o);
    o += g.attributes.color.array.length;
  }
  const geo = merge(list); // (drops the colour attributes from the parts)
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}

// a pine sprig: a short twig along +Y with two rows of needles and a tuft at the tip (about 5 cm)
let _sprig = null;
function sprigGeo() {
  if (_sprig) return _sprig;
  const parts = [];
  const twig = new THREE.CylinderGeometry(0.0007, 0.0012, 0.05, 3, 1, true);
  twig.translate(0, 0.025, 0);
  parts.push(twig.toNonIndexed());
  // each needle is a thin two-triangle blade, turned a little so it catches light from more than one side
  const needle = new THREE.PlaneGeometry(0.0015, 0.013);
  needle.translate(0, 0.0065, 0);
  const nn = needle.toNonIndexed();
  const R = rng(31);
  for (let i = 0; i < 28; i++) {
    const y = 0.004 + (i / 28) * 0.046;
    const side = i % 2 ? 1 : -1;
    const n = nn.clone();
    const len = 0.75 + 0.35 * Math.sin((i / 28) * Math.PI) + R() * 0.15;
    n.scale(1, len, 1);
    n.rotateY(R() * Math.PI);
    n.rotateZ(side * (0.95 + R() * 0.25));
    n.rotateX(-0.25 - R() * 0.3);
    n.translate(0, y, 0);
    parts.push(n);
  }
  for (let i = 0; i < 7; i++) {
    const n = nn.clone();
    n.rotateY(R() * Math.PI);
    n.rotateZ((R() - 0.5) * 0.9);
    n.rotateX((R() - 0.5) * 0.9);
    n.translate(0, 0.048, 0);
    parts.push(n);
  }
  _sprig = merge(parts);
  return _sprig;
}

// a picture frame: a rectangle with a rectangular hole, extruded with a rounded bevel (mitred corners for free).
// face at z = depth, back on z = 0.
function frameGeo(W, H, rail, depth, bev) {
  const s = new THREE.Shape();
  s.moveTo(-W / 2 + bev, -H / 2 + bev);
  s.lineTo(W / 2 - bev, -H / 2 + bev);
  s.lineTo(W / 2 - bev, H / 2 - bev);
  s.lineTo(-W / 2 + bev, H / 2 - bev);
  s.closePath();
  const h = new THREE.Path();
  const iw = W / 2 - rail + bev;
  const ih = H / 2 - rail + bev;
  h.moveTo(-iw, -ih);
  h.lineTo(-iw, ih);
  h.lineTo(iw, ih);
  h.lineTo(iw, -ih);
  h.closePath();
  s.holes.push(h);
  const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.0005, depth - 2 * bev), bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: 3, curveSegments: 1 });
  g.translate(0, 0, bev);
  metreUV(g, 6);
  return g;
}

function fiddleLeafGeo() {
  // a broad leaf, wider near the tip, with a folded midrib; base at the origin, pointing along +X
  const Lg = 0.12;
  const pts = [];
  const n = 10;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const w = (Math.sin(Math.PI * Math.pow(t, 0.7)) * 0.75 + t * 0.25 * Math.sin(Math.PI * t)) * 0.042 * (t < 0.95 ? 1 : (1 - t) * 20);
    pts.push([t * Lg, w]);
  }
  const pos = [];
  for (let i = 0; i < n; i++) {
    const [x0, w0] = pts[i];
    const [x1, w1] = pts[i + 1];
    const droop0 = -x0 * x0 * 2.2;
    const droop1 = -x1 * x1 * 2.2;
    pos.push(x0, droop0 + 0.003, 0, x1, droop1 + 0.003, 0, x1, droop1, w1);
    pos.push(x0, droop0 + 0.003, 0, x1, droop1, w1, x0, droop0, w0);
    pos.push(x0, droop0 + 0.003, 0, x0, droop0, -w0, x1, droop1, -w1);
    pos.push(x0, droop0 + 0.003, 0, x1, droop1, -w1, x1, droop1 + 0.003, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function tulipHead() {
  const pts = [
    [0, 0],
    [0.006, 0.002],
    [0.0105, 0.01],
    [0.0115, 0.02],
    [0.0095, 0.028],
    [0.0075, 0.031],
  ];
  const g = new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), 18);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getZ(i), p.getX(i));
    const y = p.getY(i);
    const k = 1 + 0.08 * Math.cos(a * 3) * (y / 0.031);
    p.setX(i, p.getX(i) * k);
    p.setZ(i, p.getZ(i) * k);
    if (y > 0.027) p.setY(i, y + 0.003 * Math.max(0, Math.cos(a * 3)));
  }
  g.computeVertexNormals();
  return g;
}

function paintPhoto() {
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 120;
  const x = c.getContext('2d');
  x.fillStyle = '#efe6d3';
  x.fillRect(0, 0, 96, 120);
  const sky = x.createLinearGradient(0, 10, 0, 80);
  sky.addColorStop(0, '#c9d6d8');
  sky.addColorStop(1, '#efe3c8');
  x.fillStyle = sky;
  x.fillRect(10, 10, 76, 90);
  x.fillStyle = '#f6edd2';
  x.beginPath();
  x.arc(62, 34, 7, 0, Math.PI * 2);
  x.fill();
  x.fillStyle = '#8fa18c';
  x.beginPath();
  x.moveTo(10, 72);
  x.bezierCurveTo(30, 58, 44, 60, 58, 70);
  x.bezierCurveTo(68, 62, 78, 60, 86, 66);
  x.lineTo(86, 100);
  x.lineTo(10, 100);
  x.fill();
  x.fillStyle = '#6f8470';
  x.beginPath();
  x.moveTo(10, 84);
  x.bezierCurveTo(36, 76, 60, 80, 86, 82);
  x.lineTo(86, 100);
  x.lineTo(10, 100);
  x.fill();
  // two small figures on the hill: a person and a bear
  x.fillStyle = '#4d3b2e';
  x.beginPath();
  x.arc(42, 70, 2.6, 0, Math.PI * 2);
  x.fill();
  x.fillRect(40.4, 72, 3.2, 8);
  x.fillStyle = '#8a5d36';
  x.beginPath();
  x.arc(50, 75, 2.4, 0, Math.PI * 2);
  x.arc(48.3, 73.2, 0.9, 0, Math.PI * 2);
  x.arc(51.7, 73.2, 0.9, 0, Math.PI * 2);
  x.fill();
  x.fillRect(48.3, 76.5, 3.4, 4);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function paintPortrait() {
  const W = 192;
  const H = 240;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d');
  const bg = x.createRadialGradient(W * 0.45, H * 0.38, 10, W * 0.5, H * 0.5, H * 0.7);
  bg.addColorStop(0, '#4e5f4b');
  bg.addColorStop(1, '#1f2a22');
  x.fillStyle = bg;
  x.fillRect(0, 0, W, H);
  const R = rng(8);
  const dab = (cx, cy, r, col, n = 40, a = 0.35) => {
    for (let i = 0; i < n; i++) {
      const ang = R() * Math.PI * 2;
      const d = Math.sqrt(R()) * r;
      x.fillStyle = col;
      x.globalAlpha = a * (0.5 + R() * 0.5);
      x.beginPath();
      x.ellipse(cx + Math.cos(ang) * d, cy + Math.sin(ang) * d, 3 + R() * 5, 2 + R() * 3, R() * 3, 0, Math.PI * 2);
      x.fill();
    }
    x.globalAlpha = 1;
  };
  // body, scarf, head, ears, muzzle, eyes
  x.fillStyle = '#7a4f2c';
  x.beginPath();
  x.ellipse(W * 0.5, H * 0.86, W * 0.36, H * 0.26, 0, 0, Math.PI * 2);
  x.fill();
  dab(W * 0.5, H * 0.84, 60, '#8e6036', 90);
  x.fillStyle = '#3c5a45';
  x.beginPath();
  x.ellipse(W * 0.5, H * 0.66, W * 0.27, H * 0.06, 0, 0, Math.PI * 2);
  x.fill();
  dab(W * 0.5, H * 0.66, 40, '#4f6f57', 40);
  for (const s of [-1, 1]) {
    x.fillStyle = '#7d522e';
    x.beginPath();
    x.arc(W * (0.5 + s * 0.2), H * 0.27, W * 0.085, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = '#b08a62';
    x.beginPath();
    x.arc(W * (0.5 + s * 0.2), H * 0.275, W * 0.045, 0, Math.PI * 2);
    x.fill();
  }
  x.fillStyle = '#8a5b33';
  x.beginPath();
  x.ellipse(W * 0.5, H * 0.44, W * 0.25, H * 0.19, 0, 0, Math.PI * 2);
  x.fill();
  dab(W * 0.48, H * 0.4, 40, '#a0703f', 70);
  dab(W * 0.56, H * 0.5, 30, '#6a4426', 40, 0.25);
  x.fillStyle = '#d2b48c';
  x.beginPath();
  x.ellipse(W * 0.5, H * 0.5, W * 0.1, H * 0.07, 0, 0, Math.PI * 2);
  x.fill();
  x.fillStyle = '#2a1d16';
  x.beginPath();
  x.ellipse(W * 0.5, H * 0.475, W * 0.03, H * 0.02, 0, 0, Math.PI * 2);
  x.fill();
  for (const s of [-1, 1]) {
    x.beginPath();
    x.arc(W * (0.5 + s * 0.09), H * 0.4, W * 0.018, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = 'rgba(255,240,220,.8)';
    x.beginPath();
    x.arc(W * (0.5 + s * 0.09) - 1.5, H * 0.4 - 1.5, 1.2, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = '#2a1d16';
  }
  // varnish and a warm light from the upper left
  const v = x.createLinearGradient(0, 0, W, H);
  v.addColorStop(0, 'rgba(255,220,160,.12)');
  v.addColorStop(1, 'rgba(0,0,0,.22)');
  x.fillStyle = v;
  x.fillRect(0, 0, W, H);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

