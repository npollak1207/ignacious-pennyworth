// The floating oak shelf: an olive tree and a jar of honey for bookends, and between them one keepsake per
// skill he has learned. A skill's drawing (sanitized SVG, viewBox 0 0 120 120, standing on y = 112) becomes a
// hand-painted wooden cut-out: the silhouette is traced from the drawing, extruded with a soft bevel and stood
// in a little oak foot, the drawing painted on its face. Skills without a drawing get a letterpress card in an
// oak frame; skills still being built are a kraft-paper parcel with a pencil; overflow is a crate with a count.
import { THREE, box, merge, clamp } from './util.js';
import { L } from './arch.js';
import { ICONS } from '../../icons.js';
import { AO } from './shade.js';
import { oliveTree, honeyJar, crate, parcel, framedCard, brassTag, glowCard, brassPhotoFrame } from './decor.js';
import { carriageClock, clockMaterials, ClockHands } from './clock.js';

export const SHELF = { x0: -0.15, x1: 0.68, y: 0.62, d: 0.15, t: 0.034 };
const ZI = L.WZ + 0.072; // where things stand (depth)
const GAP = 0.011;

export class Shelf {
  constructor(room) {
    this.room = room;
    const M = room.M;
    this.M = M;
    this.group = new THREE.Group();
    this.group.name = 'shelf';
    const S = SHELF;
    // the board, with a hairline shadow gap to the wall
    const board = new THREE.Mesh(box(S.x1 - S.x0, S.t, S.d, (S.x0 + S.x1) / 2, S.y - S.t / 2, L.WZ + S.d / 2 + 0.002, { round: 0.004, seg: 3 }), M.oak);
    board.castShadow = true;
    board.receiveShadow = true;
    board.name = 'shelf-board';
    this.group.add(board);
    this.board = board;
    AO.uShelf.value.set(S.x0, S.x1, S.y, S.d);

    this.items = new Map(); // id -> entry
    this.order = [];
    this.more = 0;
    this.first = true;
    this.plant = this.wrap(oliveTree(M), { type: 'decor', id: 'plant' }, 0.072);
    this.honey = this.wrap(honeyJar(M), { type: 'decor', id: 'honey' }, 0.058);
    // a carriage clock keeping real time, beside the honey
    clockMaterials(M);
    this.clock = this.wrap(carriageClock(M), { type: 'decor', id: 'clock' }, 0.056);
    this.hands = new ClockHands(M);
    this.crate = null;
    this.crateN = 0;
    this.camLast = new Float64Array(6).fill(NaN);
    this.row = [];
    this.cardCache = new Map();
    this.cutCache = new Map();
    this.tagMat = new THREE.MeshStandardMaterial({ map: tagTexture(), metalness: 0.9, roughness: 0.35 });
    this.v = new THREE.Vector3();
    this.v2 = new THREE.Vector3();
    this.layout(true);
  }

  // an outer group (picked, placed) and an inner pivot (wiggles, drops in)
  wrap(obj, pick, width) {
    const outer = new THREE.Group();
    const pivot = new THREE.Group();
    pivot.add(obj);
    outer.add(pivot);
    outer.userData.pick = pick;
    outer.position.set(0, SHELF.y, ZI);
    this.group.add(outer);
    // a generous invisible hit box so small things are easy to tap
    const hit = new THREE.Mesh(new THREE.BoxGeometry(width, 0.11, 0.06), HIT);
    hit.position.set(0, 0.055, 0);
    outer.add(hit);
    return { outer, pivot, obj, width, pick, tx: 0, wig: 0, wigV: 0, drop: 0, dropV: 0, t0: Math.random() * 10, hit };
  }

  set(items, more) {
    const seen = new Set();
    const order = [];
    for (const it of items) {
      if (!it || !it.id || seen.has(it.id)) continue;
      seen.add(it.id);
      order.push(it.id);
      const key = `${it.state}|${it.svg ? hashStr(it.svg) : 'none'}|${it.icon || ''}`;
      const cur = this.items.get(it.id);
      if (cur && cur.key === key) continue;
      const fresh = !cur && !this.first;
      if (cur) this.remove(cur);
      const e = this.build(it, key);
      if (fresh) {
        e.drop = 0.16;
        e.dropV = 0;
      }
      this.items.set(it.id, e);
    }
    for (const [id, e] of this.items) if (!seen.has(id)) (this.remove(e), this.items.delete(id));
    this.order = order;
    this.more = Math.max(0, more | 0);
    if (this.more > 0) {
      if (!this.crate || this.crateN !== this.more) {
        if (this.crate) this.remove(this.crate);
        this.crate = this.wrap(crate(this.M, this.crateLabel(this.more)), { type: 'more' }, 0.07);
        this.crateN = this.more;
      }
    } else if (this.crate) {
      this.remove(this.crate);
      this.crate = null;
    }
    this.first = false;
    this.layout(false);
  }

  build(it, key) {
    const M = this.M;
    let e;
    if (it.state === 'building') {
      e = this.wrap(parcel(M), { type: 'skill', id: it.id }, 0.066);
      e.kind = 'parcel';
    } else {
      const card = framedCard(M, this.cardMaterial(it.icon));
      e = this.wrap(card, { type: 'skill', id: it.id }, 0.062);
      e.kind = 'card';
      if (it.svg) this.makeCutout(it.svg).then((cut) => {
        if (!cut || this.items.get(it.id) !== e) return;
        e.pivot.remove(e.obj);
        e.obj = cut.group;
        e.pivot.add(cut.group);
        e.width = cut.width;
        e.kind = 'cutout';
        e.hit.scale.x = cut.width / 0.062;
        this.layout(false);
      });
    }
    e.key = key;
    if (it.state === 'new') {
      const glow = glowCard(0xffc77a, 0.16, 0.0);
      glow.position.set(0, 0.05, -0.03);
      e.outer.add(glow);
      e.glow = glow;
      const tag = brassTag(M, this.tagMat);
      tag.position.set(0.012, -0.002, SHELF.d - 0.072 + 0.004);
      tag.rotation.z = 0.08;
      e.outer.add(tag);
      e.tag = tag;
    }
    return e;
  }

  // The opening night's last photo in a small brass frame, in pride of place beside the olive tree (null takes it
  // away). hidden: it takes its place on the shelf (the others move up) but is not shown until showPhoto().
  setPhoto(p, { hidden = false } = {}) {
    if (!p?.url) {
      if (this.photo) {
        this.remove(this.photo);
        this.photo = null;
        this.layout(false);
      }
      return;
    }
    if (this.photo?.url === p.url) {
      if (!hidden) this.photo.outer.visible = true;
      return;
    }
    if (this.photo) this.remove(this.photo);
    const frame = brassPhotoFrame(this.M, p.aspect || 0.75);
    const e = this.wrap(frame, { type: 'keepsake', id: 'opening' }, frame.userData.width);
    e.url = p.url;
    e.kind = 'photo';
    e.photo = frame.userData.photo;
    e.outer.visible = !hidden;
    this.photo = e;
    new THREE.TextureLoader().load(p.url, (tex) => {
      if (this.photo !== e) return tex.dispose();
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      const m = e.photo.material;
      m.map = tex;
      m.color.set(0xffffff);
      m.needsUpdate = true;
      this.room.stage?.wake?.(800);
    });
    this.layout(false);
  }

  showPhoto() {
    if (!this.photo) return;
    this.photo.outer.visible = true;
    this.photo.wig = 0;
    this.photo.wigV = 1.2;
  }

  remove(e) {
    if (e.kind === 'photo') {
      e.photo.material.map?.dispose();
      e.photo.material.dispose();
    }
    e.outer.parent?.remove(e.outer);
    e.outer.traverse((o) => {
      if (o.isMesh && o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
    });
    if (e.glow) e.glow.material.dispose();
  }

  // ------------------------------------------------------------------------------------------------ layout
  // Fits everything into the part of the shelf that is actually on screen (narrow on a phone, all of it on a
  // wide screen), shrinking things a little when the row would not fit.
  visibleSpan() {
    const st = this.room.stage;
    const S = SHELF;
    if (!st) return [S.x0 + 0.03, S.x1 - 0.03];
    const cam = st.camera;
    const zs = ZI;
    const ys = S.y + 0.05;
    const v = this.v.set((S.x0 + S.x1) / 2, ys, zs).project(cam);
    const ndcY = v.y;
    const xs = [];
    for (const nx of [-1, 1]) {
      this.v.set(nx, ndcY, 0.5).unproject(cam);
      const dir = this.v2.copy(this.v).sub(cam.position);
      const t = (zs - cam.position.z) / dir.z;
      xs.push(cam.position.x + dir.x * t);
    }
    return [Math.max(S.x0 + 0.03, xs[0] + 0.02), Math.min(S.x1 - 0.03, xs[1] - 0.02)];
  }

  layout(snap) {
    const row = [this.plant, ...(this.photo ? [this.photo] : []), ...this.order.map((id) => this.items.get(id)).filter(Boolean)];
    if (this.crate) row.push(this.crate);
    row.push(this.clock, this.honey);
    const [a, b] = this.visibleSpan();
    const avail = Math.max(0.2, b - a);
    let total = 0;
    for (const e of row) total += e.width;
    total += GAP * (row.length - 1);
    const s = clamp(avail / total, 0.5, 1);
    // a little breathing room when the shelf is nearly empty
    const gap = GAP * s * (row.length <= 4 ? 1.8 : 1);
    let w = 0;
    for (const e of row) w += e.width * s;
    w += gap * (row.length - 1);
    let x = (a + b) / 2 - w / 2;
    for (const e of row) {
      e.tx = x + (e.width * s) / 2;
      e.scale = s;
      x += e.width * s + gap;
      if (snap || e.outer.userData.placed !== true) {
        e.outer.position.x = e.tx;
        e.outer.userData.placed = true;
      }
      e.outer.scale.setScalar(s);
    }
    this.row = row;
    this.room.shelfSpan = [a, b];
  }

  // ------------------------------------------------------------------------------------------------ frame
  update(dt, t) {
    // re-fit when the framing changes (rotation, resize, a different layout box)
    const st = this.room.stage;
    if (st) {
      const c = st.camera;
      const v = c.view;
      const m = this.camLast;
      const ox = v && v.enabled ? v.offsetX : 0;
      const oy = v && v.enabled ? v.offsetY : 0;
      if (Math.abs(c.position.x - m[0]) > 1e-4 || Math.abs(c.position.y - m[1]) > 1e-4 || Math.abs(c.position.z - m[2]) > 1e-4 || Math.abs(c.aspect - m[3]) > 1e-4 || ox !== m[4] || oy !== m[5]) {
        const firstFit = Number.isNaN(m[0]);
        m[0] = c.position.x;
        m[1] = c.position.y;
        m[2] = c.position.z;
        m[3] = c.aspect;
        m[4] = ox;
        m[5] = oy;
        this.layout(firstFit);
      }
    }
    const k = 1 - Math.exp(-dt * 6);
    const all = this.row;
    for (const e of all) {
      e.outer.position.x += (e.tx - e.outer.position.x) * k;
      // wiggle: a damped spring on the tilt
      if (e.wig !== 0 || e.wigV !== 0) {
        e.wigV += (-e.wig * 140 - e.wigV * 7) * dt;
        e.wig += e.wigV * dt;
        if (Math.abs(e.wig) < 1e-4 && Math.abs(e.wigV) < 1e-3) e.wig = e.wigV = 0;
        e.pivot.rotation.z = e.wig;
      }
      // dropping in (new things land with a small bounce)
      if (e.drop > 0 || e.dropV !== 0) {
        e.dropV -= 9.8 * dt;
        e.drop += e.dropV * dt;
        if (e.drop <= 0) {
          e.drop = 0;
          e.dropV = Math.abs(e.dropV) > 0.25 ? -e.dropV * 0.28 : 0;
          if (e.dropV === 0) e.wig = e.wig || 0.05;
        }
        e.pivot.position.y = e.drop;
      }
      if (e.glow) {
        const p = 0.55 + 0.45 * Math.sin(t * 2.4 + e.t0);
        e.glow.material.opacity = 0.32 + 0.3 * p;
        e.glow.scale.setScalar(0.92 + 0.12 * p);
      }
      if (e.tag) e.tag.rotation.z = 0.08 + Math.sin(t * 1.3 + e.t0) * 0.06;
      if (e.kind === 'parcel') {
        // now and then it rattles, as if he is working on it inside
        const ph = (t + e.t0) % 2.6;
        e.obj.rotation.z = ph < 0.4 ? Math.sin(ph * 40) * 0.035 * (1 - ph / 0.4) : 0;
      }
    }
    const crown = this.plant.obj.userData.crown;
    if (crown) crown.rotation.z = Math.sin(t * 0.7) * 0.012 + Math.sin(t * 1.9) * 0.004;
    if (this.M.olive.userData.uT) this.M.olive.userData.uT.value = t;
    this.hands.update(t);
  }

  poke(pick) {
    if (!pick) return false;
    let e = null;
    if (pick.type === 'decor') e = pick.id === 'plant' ? this.plant : pick.id === 'honey' ? this.honey : pick.id === 'clock' ? this.clock : null;
    else if (pick.type === 'skill') e = this.items.get(pick.id);
    else if (pick.type === 'more') e = this.crate;
    else if (pick.type === 'keepsake' && pick.id === 'opening') e = this.photo;
    if (!e) return false;
    e.wig = 0;
    e.wigV = 1.6;
    return true;
  }

  // ------------------------------------------------------------------------------------------------ cards
  cardMaterial(name) {
    const key = ICONS[name] ? name : 'sparkle';
    if (this.cardCache.has(key)) return this.cardCache.get(key);
    const c = document.createElement('canvas');
    c.width = 112;
    c.height = 144;
    const x = c.getContext('2d');
    paintCard(x, c.width, c.height);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.82, normalMap: this.room.tex.card.normalMap, normalScale: new THREE.Vector2(0.25, 0.25) });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="96" height="96" fill="none" stroke="#3f3127" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">${(ICONS[key] || '').replace(/currentColor/g, '#3f3127')}</svg>`;
    loadSvg(svg).then((img) => {
      if (!img) return;
      x.globalAlpha = 0.92;
      x.drawImage(img, 22, 32, 68, 68);
      // a pressed, letterpress feel: a faint highlight under each stroke
      x.globalCompositeOperation = 'destination-over';
      x.globalAlpha = 0.35;
      x.drawImage(img, 22.6, 32.8, 68, 68);
      x.globalCompositeOperation = 'source-over';
      x.globalAlpha = 1;
      paintCardFrame(x, c.width, c.height);
      tex.needsUpdate = true;
    });
    this.cardCache.set(key, mat);
    return mat;
  }

  crateLabel(n) {
    const c = document.createElement('canvas');
    c.width = 96;
    c.height = 54;
    const x = c.getContext('2d');
    x.fillStyle = '#e9dfca';
    x.fillRect(0, 0, 96, 54);
    x.strokeStyle = 'rgba(60,45,30,.45)';
    x.lineWidth = 2;
    x.strokeRect(4, 4, 88, 46);
    x.fillStyle = '#3a2c22';
    x.font = '600 30px Georgia, "Times New Roman", serif';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(`+${n}`, 48, 29);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 });
  }

  // ------------------------------------------------------------------------------------------------ cut-outs
  makeCutout(svg) {
    const key = hashStr(svg);
    if (this.cutCache.has(key)) return this.cutCache.get(key).then((c) => (c ? cloneCut(c) : null));
    const p = buildCutout(svg, this.M).catch(() => null);
    this.cutCache.set(key, p);
    return p.then((c) => (c ? cloneCut(c) : null));
  }

  setQuality(q) {
    const hi = q === 'high';
    this.group.traverse((o) => {
      if (o.isMesh && o.material !== HIT && !o.material.transparent) o.castShadow = hi;
    });
    this.board.castShadow = q !== 'low';
  }

  dispose() {
    for (const e of this.items.values()) this.remove(e);
    this.tagMat.map?.dispose();
    this.tagMat.dispose();
  }
}

const HIT = new THREE.MeshBasicMaterial({ visible: false });

function cloneCut(c) {
  const g = c.group.clone(true);
  return { group: g, width: c.width };
}

// ---------------------------------------------------------------------------------------------- svg -> wood
async function buildCutout(svg, M) {
  const inner = String(svg).replace(/<\/?svg[^>]*>/gi, '');
  const img = await loadSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="256" height="256">${inner}</svg>`);
  if (!img) return null;
  const N = 128;
  const mc = document.createElement('canvas');
  mc.width = mc.height = N;
  const mx = mc.getContext('2d', { willReadFrequently: true });
  mx.drawImage(img, 0, 0, N, N);
  let data;
  try {
    data = mx.getImageData(0, 0, N, N).data;
  } catch {
    return null;
  }
  let bin = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) bin[i] = data[i * 4 + 3] > 150 ? 1 : 0;
  let shape = null;
  let mask = null;
  for (const r of [2, 4]) {
    const d = fillHoles(dilate(bin, N, r), N);
    const comps = components(d, N);
    if (!comps.length) return null;
    comps.sort((a, b) => b.n - a.n);
    if (comps[0].n < 60) return null;
    const big = comps.filter((c) => c.n > comps[0].n * 0.12);
    if (big.length === 1 || r === 4) {
      mask = new Uint8Array(N * N);
      for (const i of comps[0].px) mask[i] = 1;
      if (big.length > 1) mask = plaque(d, N); // separate pieces: mount the drawing on a little rounded plaque
      shape = maskShape(mask, N);
      break;
    }
  }
  if (!shape) return null;
  // the painted face: primer where the wood is, then the drawing, then a little grain and varnish
  const T = 256;
  const tc = document.createElement('canvas');
  tc.width = tc.height = T;
  const tx = tc.getContext('2d');
  const pc = document.createElement('canvas');
  pc.width = pc.height = N;
  const px = pc.getContext('2d');
  const id = px.createImageData(N, N);
  for (let i = 0; i < N * N; i++) {
    if (!mask[i]) continue;
    id.data[i * 4] = 238;
    id.data[i * 4 + 1] = 228;
    id.data[i * 4 + 2] = 208;
    id.data[i * 4 + 3] = 255;
  }
  px.putImageData(id, 0, 0);
  tx.imageSmoothingEnabled = true;
  tx.drawImage(pc, 0, 0, T, T);
  tx.drawImage(img, 0, 0, T, T);
  tx.globalCompositeOperation = 'multiply';
  tx.globalAlpha = 0.07;
  for (let i = 0; i < 40; i++) {
    tx.strokeStyle = i % 2 ? '#8a6a48' : '#b08d66';
    tx.lineWidth = 1 + (i % 3);
    tx.beginPath();
    const y = (i / 40) * T + Math.sin(i) * 4;
    tx.moveTo(0, y);
    tx.bezierCurveTo(T * 0.3, y + 6 * Math.sin(i * 1.7), T * 0.7, y - 5 * Math.cos(i * 1.3), T, y + 3);
    tx.stroke();
  }
  tx.globalAlpha = 1;
  tx.globalCompositeOperation = 'source-over';
  const tex = new THREE.CanvasTexture(tc);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const face = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.46, metalness: 0 });

  const depth = 0.0062;
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 0.0014, bevelSize: 0.0011, bevelSegments: 2, curveSegments: 2 });
  // painted face UVs follow the drawing (1 unit of the drawing = 1 mm)
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const capEnd = geo.groups[0] ? geo.groups[0].start + geo.groups[0].count : 0;
  for (let i = 0; i < capEnd; i++) {
    const xs = pos.getX(i) * 1000 + 60;
    const ys = 112 - pos.getY(i) * 1000;
    uv.setXY(i, xs / 120, 1 - ys / 120);
  }
  geo.translate(0, 0, -depth / 2);
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const width = clamp(bb.max.x - bb.min.x + 0.008, 0.045, 0.11);
  const g = new THREE.Group();
  g.name = 'cutout';
  // the little oak foot joins the sides' draw (sides are the last group of an extrusion)
  const footW = clamp((bb.max.x - bb.min.x) * 0.55, 0.022, 0.055);
  const lift = 0.0055 - Math.min(0, bb.min.y);
  const foot = box(footW, 0.0055, 0.022, (bb.min.x + bb.max.x) / 2, 0.00275 - lift, 0, { round: 0.0012 });
  const geo2 = appendToLastGroup(geo, foot.index ? foot.toNonIndexed() : foot);
  const m = new THREE.Mesh(geo2, [face, M.oak]);
  m.castShadow = true;
  m.receiveShadow = true;
  m.position.y = lift;
  g.add(m);
  return { group: g, width };
}

// append a non-indexed geometry's triangles to the last material group of another (position, normal, uv)
function appendToLastGroup(a, b) {
  const out = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv']) {
    const A = a.attributes[k];
    const B = b.attributes[k];
    const arr = new Float32Array(A.array.length + B.array.length);
    arr.set(A.array, 0);
    arr.set(B.array, A.array.length);
    out.setAttribute(k, new THREE.BufferAttribute(arr, A.itemSize));
  }
  const n = a.attributes.position.count;
  const add = b.attributes.position.count;
  a.groups.forEach((gr, i) => out.addGroup(gr.start, i === a.groups.length - 1 ? n + add - gr.start : gr.count, gr.materialIndex));
  a.dispose();
  b.dispose();
  return out;
}

function loadSvg(markup) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }));
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

function dilate(bin, N, r) {
  const out = new Uint8Array(N * N);
  const offs = [];
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r + 0.5) offs.push(dx, dy);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      if (!bin[y * N + x]) continue;
      for (let k = 0; k < offs.length; k += 2) {
        const xx = x + offs[k];
        const yy = y + offs[k + 1];
        if (xx >= 0 && yy >= 0 && xx < N && yy < N) out[yy * N + xx] = 1;
      }
    }
  return out;
}

function fillHoles(bin, N) {
  const out = new Uint8Array(N * N).fill(1);
  const q = [];
  const push = (x, y) => {
    const i = y * N + x;
    if (out[i] === 1 && !bin[i]) {
      out[i] = 0;
      q.push(i);
    }
  };
  for (let i = 0; i < N; i++) {
    push(i, 0);
    push(i, N - 1);
    push(0, i);
    push(N - 1, i);
  }
  while (q.length) {
    const i = q.pop();
    const x = i % N;
    const y = (i / N) | 0;
    if (x > 0) push(x - 1, y);
    if (x < N - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y < N - 1) push(x, y + 1);
  }
  return out;
}

function components(bin, N) {
  const seen = new Uint8Array(N * N);
  const out = [];
  for (let s = 0; s < N * N; s++) {
    if (!bin[s] || seen[s]) continue;
    const px = [];
    const q = [s];
    seen[s] = 1;
    while (q.length) {
      const i = q.pop();
      px.push(i);
      const x = i % N;
      const y = (i / N) | 0;
      const nb = [x > 0 ? i - 1 : -1, x < N - 1 ? i + 1 : -1, y > 0 ? i - N : -1, y < N - 1 ? i + N : -1];
      for (const j of nb) if (j >= 0 && bin[j] && !seen[j]) (seen[j] = 1), q.push(j);
    }
    out.push({ n: px.length, px });
  }
  return out;
}

function plaque(bin, N) {
  let x0 = N;
  let y0 = N;
  let x1 = 0;
  let y1 = 0;
  for (let i = 0; i < N * N; i++)
    if (bin[i]) {
      const x = i % N;
      const y = (i / N) | 0;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  const out = new Uint8Array(N * N);
  const r = Math.min(10, (x1 - x0) / 4, (y1 - y0) / 4);
  for (let y = y0 - 2; y <= y1 + 2; y++)
    for (let x = x0 - 2; x <= x1 + 2; x++) {
      if (x < 0 || y < 0 || x >= N || y >= N) continue;
      const dx = Math.max(x0 - 2 + r - x, 0, x - (x1 + 2 - r));
      const dy = Math.max(y0 - 2 + r - y, 0, y - (y1 + 2 - r));
      if (dx * dx + dy * dy <= r * r) out[y * N + x] = 1;
    }
  return out;
}

// marching squares around the outside of the mask -> simplified, slightly rounded outline -> THREE.Shape
function maskShape(bin, N) {
  const at = (x, y) => (x >= 0 && y >= 0 && x < N && y < N ? bin[y * N + x] : 0);
  let sx = -1;
  let sy = -1;
  outer: for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++)
      if (bin[y * N + x]) {
        sx = x;
        sy = y;
        break outer;
      }
  if (sx < 0) return null;
  const pts = [];
  let x = sx;
  let y = sy;
  let px = 0;
  let py = 0;
  let guard = 0;
  do {
    const st = at(x - 1, y - 1) | (at(x, y - 1) << 1) | (at(x - 1, y) << 2) | (at(x, y) << 3);
    let nx = 0;
    let ny = 0;
    switch (st) {
      case 1:
      case 5:
      case 13:
        ny = -1;
        break;
      case 8:
      case 10:
      case 11:
        ny = 1;
        break;
      case 4:
      case 12:
      case 14:
        nx = -1;
        break;
      case 2:
      case 3:
      case 7:
        nx = 1;
        break;
      case 6:
        nx = py === -1 ? -1 : 1;
        break;
      case 9:
        ny = px === 1 ? -1 : 1;
        break;
      default:
        guard = 1e9;
    }
    if (nx !== px || ny !== py) pts.push([x, y]);
    x += nx;
    y += ny;
    px = nx;
    py = ny;
  } while ((x !== sx || y !== sy) && ++guard < 40000);
  if (pts.length < 4) return null;
  // simplify the closed loop in two halves (split at the point farthest from the start)
  let far = 0;
  let fd = -1;
  for (let i = 1; i < pts.length; i++) {
    const d = (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2;
    if (d > fd) {
      fd = d;
      far = i;
    }
  }
  const poly = [...rdp(pts.slice(0, far + 1), 0.85).slice(0, -1), ...rdp([...pts.slice(far), pts[0]], 0.85).slice(0, -1)];
  if (poly.length < 3) return null;
  // one round of corner cutting to soften the pixel steps
  const sm = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sm.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
  }
  const k = 120 / N;
  const shape = new THREE.Shape();
  sm.forEach(([gx, gy], i) => {
    const wx = (gx * k - 60) / 1000;
    const wy = (112 - gy * k) / 1000;
    if (i === 0) shape.moveTo(wx, wy);
    else shape.lineTo(wx, wy);
  });
  shape.closePath();
  return shape;
}

function rdp(pts, eps) {
  if (pts.length < 3) return pts;
  const [ax, ay] = pts[0];
  const [bx, by] = pts[pts.length - 1];
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  let best = -1;
  let idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = len > 1e-6 ? Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / len : Math.hypot(pts[i][0] - ax, pts[i][1] - ay);
    if (d > best) {
      best = d;
      idx = i;
    }
  }
  if (best <= eps) return [pts[0], pts[pts.length - 1]];
  const l = rdp(pts.slice(0, idx + 1), eps);
  const r = rdp(pts.slice(idx), eps);
  return [...l.slice(0, -1), ...r];
}

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36) + s.length;
}

function paintCard(x, w, h) {
  x.fillStyle = '#ece3d0';
  x.fillRect(0, 0, w, h);
  // a soft paper mottle
  for (let i = 0; i < 60; i++) {
    x.fillStyle = `rgba(${150 + (i % 5) * 10},${130 + (i % 3) * 8},100,${0.025})`;
    x.beginPath();
    x.arc((i * 37) % w, (i * 53) % h, 6 + (i % 7) * 3, 0, Math.PI * 2);
    x.fill();
  }
  paintCardFrame(x, w, h);
}

function paintCardFrame(x, w, h) {
  x.strokeStyle = 'rgba(70,52,38,.5)';
  x.lineWidth = 1.4;
  x.strokeRect(9, 9, w - 18, h - 18);
  x.strokeStyle = 'rgba(70,52,38,.25)';
  x.lineWidth = 0.8;
  x.strokeRect(13, 13, w - 26, h - 26);
}

function tagTexture() {
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 52;
  const x = c.getContext('2d');
  x.fillStyle = '#d7b77a';
  x.fillRect(0, 0, 96, 52);
  x.fillStyle = '#5b4220';
  x.font = '700 24px Georgia, "Times New Roman", serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText('NEW', 48, 28);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

