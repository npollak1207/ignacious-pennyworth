// The room itself: wide oak floorboards, limewashed plaster, a panelled dado painted sage with a moulded rail
// and skirting, a tall six-over-six sash window in a deep reveal (sky plane behind the glass), linen curtains
// that breathe, and the round braided rug he sits on.
import { THREE, box, merge, moulding, mouldingUp, metreUV, lathe, mesh, rng } from './util.js';
import { makeSkyMaterial } from './sky.js';
import { swayLeaves } from './decor.js';

// Layout (metres). The bear sits at the origin facing +Z; the back wall is 1.4 m behind him.
export const L = {
  WZ: -1.4, // back wall face
  WT: 0.3, // wall thickness (deep reveal)
  HW: 3.4, // half width of the room
  WALL_H: 3.0,
  SKIRT: 0.12,
  DADO: 0.36,
  X0: -1.0, // window opening
  X1: -0.24,
  Y0: 0.36,
  Y1: 2.1,
  GLASS: -1.66, // sky plane, just behind both sashes
};
L.MEET = L.Y0 + (L.Y1 - L.Y0 - 0.03) / 2;

export function makeMaterials(T, renderer) {
  const S = (o) => new THREE.MeshStandardMaterial(o);
  const M = {};
  M.plaster = S({ map: T.plaster.map, normalMap: T.plaster.normalMap, normalScale: new THREE.Vector2(0.13, 0.13), roughness: 0.94, color: 0xffffff });
  M.paint = S({ color: 0x7c8770, roughness: 0.52, normalMap: T.plaster.normalMap, normalScale: new THREE.Vector2(0.06, 0.06) });
  M.paintLight = S({ color: 0xe4dccb, roughness: 0.5 });
  // the window joinery, painted separately from the panelling when she redecorates (same paint, same program)
  M.paintWin = S({ color: 0x7c8770, roughness: 0.52, normalMap: T.plaster.normalMap, normalScale: new THREE.Vector2(0.06, 0.06) });
  M.floor = S({ map: T.floor.map, normalMap: T.floor.normalMap, normalScale: new THREE.Vector2(0.6, 0.6), roughnessMap: T.floor.roughnessMap, roughness: 1, envMapIntensity: 1.0 });
  M.oak = S({ map: T.oak.map, normalMap: T.oak.normalMap, normalScale: new THREE.Vector2(0.35, 0.35), roughness: 0.48 });
  M.oakDark = S({ map: T.oakDark.map, normalMap: T.oakDark.normalMap, normalScale: new THREE.Vector2(0.3, 0.3), roughness: 0.42 });
  M.rug = S({ map: T.rug.map, normalMap: T.rug.normalMap, normalScale: new THREE.Vector2(1.1, 1.1), roughness: 0.97, envMapIntensity: 0.6 });
  M.linen = S({ color: 0xeee6d8, map: T.linen.map, normalMap: T.linen.normalMap, normalScale: new THREE.Vector2(0.5, 0.5), roughness: 0.9, side: THREE.DoubleSide, emissive: 0xffffff, emissiveIntensity: 0, emissiveMap: T.linen.map });
  M.brass = S({ color: 0xc8a466, metalness: 1, roughness: 0.3, envMapIntensity: 2 });
  M.brassDark = S({ color: 0x9c7a45, metalness: 1, roughness: 0.42 });
  M.iron = S({ color: 0x2b2a28, metalness: 0.6, roughness: 0.5 });
  M.clay = S({ map: T.clay.map, normalMap: T.clay.normalMap, roughness: 0.86 });
  M.kraft = S({ map: T.kraft.map, normalMap: T.kraft.normalMap, normalScale: new THREE.Vector2(0.4, 0.4), roughness: 0.85 });
  M.card = S({ map: T.card.map, normalMap: T.card.normalMap, normalScale: new THREE.Vector2(0.3, 0.3), roughness: 0.8 });
  M.twine = S({ color: 0xc9b48e, roughness: 0.95 });
  M.soil = S({ color: 0x3a2b22, roughness: 1 });
  M.glass = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.22, depthWrite: false, envMapIntensity: 1.6, clearcoat: 0, specularIntensity: 1, side: THREE.FrontSide });
  // window panes: dark so they only add reflections, not a milky film
  M.pane = new THREE.MeshPhysicalMaterial({ color: 0x2a3438, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.14, depthWrite: false, envMapIntensity: 1.6, specularIntensity: 1 });
  M.honey = S({ color: 0xc8811e, roughness: 0.18, emissive: 0x8a4a0c, emissiveIntensity: 0.25, transparent: true, opacity: 0.92 });
  M.wax = S({ color: 0xf1e8d6, roughness: 0.55, emissive: 0xffb060, emissiveIntensity: 0 });
  M.flame = new THREE.MeshBasicMaterial({ color: 0xffc070, toneMapped: true });
  M.flame.color.multiplyScalar(6);
  M.glowSprite = null; // set by the room (shared radial texture)
  M.bark = S({ color: 0x6b5d4f, roughness: 0.9, map: T.oakDark.map });
  M.olive = swayLeaves(S({ color: 0xffffff, roughness: 0.62, side: THREE.DoubleSide }));
  M.linenCap = S({ map: T.linen.map, normalMap: T.linen.normalMap, roughness: 0.92, side: THREE.DoubleSide, color: 0xf3ede2 });
  M.straw = S({ color: 0xcdb487, roughness: 1, map: T.kraft.map });
  M.pencil = S({ color: 0x2f4a3a, roughness: 0.45 });
  M.pencilWood = S({ color: 0xd9b98f, roughness: 0.8 });
  M.honeyLabel = S({ map: honeyLabel(), roughness: 0.85 });
  // keepsakes and seasonal things
  M.gilt = S({ color: 0xd9ad5c, metalness: 1, roughness: 0.34, normalMap: T.plaster.normalMap, normalScale: new THREE.Vector2(0.18, 0.18), envMapIntensity: 2.2 });
  M.shade = S({ map: T.linen.map, normalMap: T.linen.normalMap, normalScale: new THREE.Vector2(0.4, 0.4), color: 0xe9dcc4, roughness: 0.92, side: THREE.DoubleSide, emissive: 0xff9f4a, emissiveMap: T.linen.map, emissiveIntensity: 0 });
  M.bulb = new THREE.MeshBasicMaterial({ color: 0xffd9a0 });
  M.stoneware = S({ color: 0xe6dccb, roughness: 0.42, map: T.clay.map, normalMap: T.clay.normalMap, normalScale: new THREE.Vector2(0.25, 0.25) });
  M.glazeSage = S({ color: 0x8fa088, roughness: 0.28, normalMap: T.clay.normalMap, normalScale: new THREE.Vector2(0.2, 0.2) });
  M.fig = swayLeaves(S({ color: 0xffffff, roughness: 0.38, side: THREE.DoubleSide }), 0.02, 0.12);
  const cloth = (c) => S({ color: c, roughness: 0.82, map: T.linen.map, normalMap: T.linen.normalMap, normalScale: new THREE.Vector2(0.6, 0.6) });
  M.cloth = cloth(0xffffff);
  M.cloth.vertexColors = true;
  M.pages = S({ color: 0xeee4cf, roughness: 0.9 });
  M.ribbon = S({ color: 0x8c3d38, roughness: 0.6 });
  M.pine = S({ color: 0xffffff, roughness: 0.7, side: THREE.DoubleSide });
  M.pineBody = S({ color: 0x1e2c21, roughness: 0.9 });
  M.cone = S({ color: 0x7a5a3d, roughness: 0.85, map: T.oakDark.map });
  M.fairy = twinkle(new THREE.MeshBasicMaterial({ color: 0xffa94d }));
  M.water = new THREE.MeshPhysicalMaterial({ color: 0xdfe8e0, roughness: 0.05, transparent: true, opacity: 0.28, depthWrite: false });
  M.stem = S({ color: 0x4f6b3e, roughness: 0.6 });
  M.leaf = S({ color: 0x3f5f36, roughness: 0.5, side: THREE.DoubleSide });
  M.rose = S({ color: 0x9e2a33, roughness: 0.62, side: THREE.DoubleSide, emissive: 0x3a0a0e, emissiveIntensity: 0.25 });
  M.tulipBlush = S({ color: 0xe9a7a0, roughness: 0.5, side: THREE.DoubleSide, emissive: 0x5a2420, emissiveIntensity: 0.15 });
  M.tulipCream = S({ color: 0xf1e3c4, roughness: 0.5, side: THREE.DoubleSide });
  M.daisyHeart = S({ color: 0xd9a42e, roughness: 0.8 });
  M.petal = S({ color: 0xf5f1e8, roughness: 0.6, side: THREE.DoubleSide, emissive: 0xffffff, emissiveIntensity: 0.04 });
  M.pumpkin = S({ color: 0xc8742f, roughness: 0.55, normalMap: T.clay.normalMap, normalScale: new THREE.Vector2(0.15, 0.15) });
  M.pumpkinWhite = S({ color: 0xe6dcc6, roughness: 0.6, normalMap: T.clay.normalMap, normalScale: new THREE.Vector2(0.15, 0.15) });
  M.gourd = S({ color: 0x7b8c58, roughness: 0.5 });
  M.stemDry = S({ color: 0x7c6a4c, roughness: 0.9 });
  M.lanternPumpkin = S({ color: 0xc06d2b, roughness: 0.55, emissive: 0xffa040, emissiveMap: lanternFace(), emissiveIntensity: 0 });
  M.sky = makeSkyMaterial(2);
  for (const m of Object.values(M)) if (m && m.isMaterial && m.map) m.map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return M;
}

// fairy lights: each bulb twinkles on its own (aPhase), uOn brightens them after dark
function twinkle(mat) {
  mat.userData.uT = { value: 0 };
  mat.userData.uOn = { value: 1 };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uT = mat.userData.uT;
    sh.uniforms.uOn = mat.userData.uOn;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPhase;\nuniform float uT;\nuniform float uOn;\nvarying float vTw;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTw = uOn * (.72 + .28 * sin(uT * (1.1 + fract(aPhase * 3.7) * 1.6) + aPhase) * sin(uT * .37 + aPhase * 2.));');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vTw;')
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( diffuse * (.6 + 2.6 * vTw), opacity );');
  };
  mat.customProgramCacheKey = () => 'fairy-twinkle';
  return mat;
}

// the carved face of the lantern (white = cut through, lit from inside); drawn the right way up
function lanternFace() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = '#000';
  x.fillRect(0, 0, 256, 128);
  const g = x.createRadialGradient(128, 70, 4, 128, 70, 70);
  g.addColorStop(0, 'rgba(255,190,120,.22)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 256, 128);
  x.fillStyle = '#fff';
  // eyes: gentle almond shapes, a kindly face rather than a scary one
  for (const s of [-1, 1]) {
    x.beginPath();
    x.ellipse(128 + s * 15, 54, 7, 5, s * 0.25, 0, Math.PI * 2);
    x.fill();
  }
  // a small smile
  x.beginPath();
  x.moveTo(108, 74);
  x.quadraticCurveTo(128, 92, 148, 74);
  x.quadraticCurveTo(128, 84, 108, 74);
  x.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function honeyLabel() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const x = c.getContext('2d');
  x.fillStyle = '#efe6d2';
  x.fillRect(0, 0, 128, 64);
  x.strokeStyle = 'rgba(80,60,40,.55)';
  x.lineWidth = 1.5;
  x.strokeRect(5, 5, 118, 54);
  x.fillStyle = '#4a3726';
  x.font = 'italic 600 19px Georgia, "Times New Roman", serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText('Honey', 64, 27);
  x.font = '500 8px Georgia, serif';
  x.fillText('WILDFLOWER', 64, 44);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function buildRoom(M) {
  const g = new THREE.Group();
  g.name = 'architecture';
  const { WZ, WT, HW, WALL_H, SKIRT, DADO, X0, X1, Y0, Y1, GLASS, MEET } = L;

  // ---------------------------------------------------------------- floor
  const floorGeo = new THREE.PlaneGeometry(HW * 2, 5.2);
  floorGeo.rotateX(-Math.PI / 2);
  floorGeo.translate(0, 0, WZ + 2.6);
  {
    const p = floorGeo.attributes.position;
    const uv = floorGeo.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + 0.09) / 1.44, p.getZ(i) / 4.8);
  }
  const floor = mesh(floorGeo, M.floor, { receive: true, name: 'floor' });
  g.add(floor);

  // ---------------------------------------------------------------- plaster: around the window, above the dado
  const pl = [];
  const plane = (x0, x1, y0, y1) => {
    const q = new THREE.PlaneGeometry(x1 - x0, y1 - y0);
    q.translate((x0 + x1) / 2, (y0 + y1) / 2, WZ);
    metreUV(q, 1);
    return q;
  };
  pl.push(plane(-HW, X0, DADO, WALL_H), plane(X1, HW, DADO, WALL_H), plane(X0, X1, Y1, WALL_H));
  // reveals (deep, plastered, slightly rounded at the arris)
  const rev = (w, h, d, x, y, z) => box(w, h, d, x, y, z, { uv: 1 });
  const RD = GLASS + 0.06 - WZ; // reveal depth (negative)
  pl.push(rev(0.02, Y1 - Y0, -RD, X0 - 0.01, (Y0 + Y1) / 2, WZ + RD / 2));
  pl.push(rev(0.02, Y1 - Y0, -RD, X1 + 0.01, (Y0 + Y1) / 2, WZ + RD / 2));
  pl.push(rev(X1 - X0 + 0.04, 0.02, -RD, (X0 + X1) / 2, Y1 + 0.01, WZ + RD / 2));
  // side walls (never on screen; they stop the low sun from sneaking round the back wall)
  const side = (x) => {
    const q = new THREE.PlaneGeometry(5.2, WALL_H);
    q.rotateY(x < 0 ? Math.PI / 2 : -Math.PI / 2);
    q.translate(x, WALL_H / 2, WZ + 2.6);
    metreUV(q, 1);
    return q;
  };
  pl.push(side(-HW), side(HW));
  const plaster = mesh(merge(pl), M.plaster, { cast: true, receive: true, name: 'plaster' });
  g.add(plaster);

  // ---------------------------------------------------------------- the painted joinery (one draw call)
  const J = [];
  // skirting with an ogee top, the panelled dado, the dado rail
  const skirtProf = [
    [0.0, 0],
    [0.022, 0],
    [0.022, SKIRT - 0.03],
    [0.018, SKIRT - 0.022],
    [0.019, SKIRT - 0.014],
    [0.012, SKIRT - 0.006],
    [0.008, SKIRT],
    [0.0, SKIRT],
  ];
  const railProf = [
    [0.0, DADO - 0.05],
    [0.012, DADO - 0.05],
    [0.018, DADO - 0.042],
    [0.016, DADO - 0.034],
    [0.026, DADO - 0.026],
    [0.03, DADO - 0.016],
    [0.024, DADO - 0.006],
    [0.012, DADO],
    [0.0, DADO],
  ];
  J.push(moulding(skirtProf, HW * 2, -HW, 0, WZ));
  // the rail stops at the window stool on either side
  J.push(moulding(railProf, X0 - 0.07 - -HW, -HW, 0, WZ));
  J.push(moulding(railProf, HW - (X1 + 0.07), X1 + 0.07, 0, WZ));
  // panelling between skirting and rail: a backing board and applied bolection frames
  J.push(box(HW * 2, DADO - SKIRT, 0.012, 0, (DADO + SKIRT) / 2, WZ + 0.006));
  const panelY0 = SKIRT + 0.035;
  const panelY1 = DADO - 0.085;
  const frame = (x0, x1) => {
    const t = 0.014;
    const d = 0.01;
    const z = WZ + 0.012 + d / 2;
    J.push(box(x1 - x0, t, d, (x0 + x1) / 2, panelY0 + t / 2, z, { round: 0.004 }));
    J.push(box(x1 - x0, t, d, (x0 + x1) / 2, panelY1 - t / 2, z, { round: 0.004 }));
    J.push(box(t, panelY1 - panelY0 - 2 * t, d, x0 + t / 2, (panelY0 + panelY1) / 2, z, { round: 0.004 }));
    J.push(box(t, panelY1 - panelY0 - 2 * t, d, x1 - t / 2, (panelY0 + panelY1) / 2, z, { round: 0.004 }));
  };
  // panels: one under the window, then regular ones out to each side
  frame(X0 + 0.02, X1 - 0.02);
  for (let x = X1 + 0.1; x < HW - 0.3; x += 0.62) frame(x, Math.min(x + 0.54, HW - 0.1));
  for (let x = X0 - 0.1; x > -HW + 0.3; x -= 0.62) frame(Math.max(x - 0.54, -HW + 0.1), x);

  // ---------------------------------------------------------------- the window joinery (one draw call)
  const JW = [];
  // window stool (the inside sill board) with a rounded nosing, and the apron under it
  JW.push(box(X1 - X0 + 0.15, 0.03, -RD + 0.05, (X0 + X1) / 2, Y0 - 0.015, WZ + RD / 2 + 0.02, { round: 0.008, seg: 3 }));
  JW.push(box(X1 - X0 + 0.1, 0.045, 0.016, (X0 + X1) / 2, Y0 - 0.055, WZ + 0.008, { round: 0.004 }));
  // architrave: reeded casings up each side, a head with a little cornice
  const casing = [
    [0.0, 0],
    [0.016, 0],
    [0.02, 0.006],
    [0.02, 0.07],
    [0.024, 0.074],
    [0.024, 0.08],
    [0.0, 0.08],
  ];
  JW.push(mouldingUp(casing, Y1 + 0.02 - Y0, X0 - 0.08, Y0, WZ, 1));
  JW.push(mouldingUp(casing, Y1 + 0.02 - Y0, X1 + 0.08, Y0, WZ, -1));
  JW.push(box(X1 - X0 + 0.2, 0.09, 0.026, (X0 + X1) / 2, Y1 + 0.065, WZ + 0.013, { round: 0.004 }));
  JW.push(box(X1 - X0 + 0.24, 0.02, 0.04, (X0 + X1) / 2, Y1 + 0.12, WZ + 0.02, { round: 0.006 }));

  // sash box: pulley stiles and head lining
  const zb = GLASS + 0.035;
  JW.push(box(0.03, Y1 - Y0, 0.12, X0 + 0.015, (Y0 + Y1) / 2, zb));
  JW.push(box(0.03, Y1 - Y0, 0.12, X1 - 0.015, (Y0 + Y1) / 2, zb));
  JW.push(box(X1 - X0, 0.03, 0.12, (X0 + X1) / 2, Y1 - 0.015, zb));
  // staff beads (inner stops)
  JW.push(box(0.012, Y1 - Y0, 0.016, X0 + 0.036, (Y0 + Y1) / 2, GLASS + 0.085, { round: 0.004 }));
  JW.push(box(0.012, Y1 - Y0, 0.016, X1 - 0.036, (Y0 + Y1) / 2, GLASS + 0.085, { round: 0.004 }));

  // two sashes, each three panes wide and two high
  const sx0 = X0 + 0.03;
  const sx1 = X1 - 0.03;
  const sash = (y0, y1, z, bottomRail, topRail) => {
    const st = 0.042;
    const d = 0.038;
    const r = { round: 0.005 };
    JW.push(box(st, y1 - y0, d, sx0 + st / 2, (y0 + y1) / 2, z, r));
    JW.push(box(st, y1 - y0, d, sx1 - st / 2, (y0 + y1) / 2, z, r));
    JW.push(box(sx1 - sx0 - 2 * st, bottomRail, d, (sx0 + sx1) / 2, y0 + bottomRail / 2, z, r));
    JW.push(box(sx1 - sx0 - 2 * st, topRail, d, (sx0 + sx1) / 2, y1 - topRail / 2, z, r));
    const gx0 = sx0 + st;
    const gx1 = sx1 - st;
    const gy0 = y0 + bottomRail;
    const gy1 = y1 - topRail;
    const bw = 0.017;
    for (let i = 1; i < 3; i++) {
      const x = gx0 + ((gx1 - gx0) * i) / 3;
      JW.push(box(bw, gy1 - gy0, 0.03, x, (gy0 + gy1) / 2, z, { round: 0.006 }));
    }
    JW.push(box(gx1 - gx0, bw, 0.03, (gx0 + gx1) / 2, (gy0 + gy1) / 2, z, { round: 0.006 }));
  };
  sash(Y0 + 0.005, MEET + 0.016, GLASS + 0.045, 0.07, 0.03); // lower (inner) sash
  sash(MEET - 0.016, Y1 - 0.03, GLASS + 0.002, 0.03, 0.045); // upper (outer) sash

  const joinery = mesh(merge(J), M.paint, { cast: true, receive: true, name: 'joinery' });
  g.add(joinery);
  const frames = mesh(merge(JW), M.paintWin, { cast: true, receive: true, name: 'window-joinery' });
  g.add(frames);

  // ---------------------------------------------------------------- brass sash furniture
  const B = [];
  const zl = GLASS + 0.045 + 0.022;
  for (const x of [sx0 + 0.16, sx1 - 0.16]) {
    B.push(box(0.03, 0.012, 0.006, x, Y0 + 0.045, zl, { round: 0.002 }));
    B.push(box(0.012, 0.02, 0.016, x, Y0 + 0.04, zl + 0.008, { round: 0.004 }));
  }
  B.push(box(0.05, 0.012, 0.03, (sx0 + sx1) / 2, MEET + 0.022, GLASS + 0.03, { round: 0.004 }));
  const cyl = new THREE.CylinderGeometry(0.008, 0.008, 0.012, 12);
  cyl.translate((sx0 + sx1) / 2 + 0.012, MEET + 0.034, GLASS + 0.038);
  B.push(cyl);
  g.add(mesh(merge(B), M.brass, { cast: false, name: 'sash-brass' }));

  // ---------------------------------------------------------------- the sky behind the glass
  // (a little larger than the opening, so the hairline gaps round the sashes always have sky behind them)
  const skyGeo = new THREE.PlaneGeometry(X1 - X0 + 0.06, Y1 - Y0 + 0.1);
  skyGeo.translate((X0 + X1) / 2, (Y0 + Y1) / 2 - 0.03, GLASS - 0.004);
  const sky = new THREE.Mesh(skyGeo, M.sky);
  sky.name = 'sky';
  g.add(sky);
  M.sky.uniforms.uOpen.value.set(X0, Y0, X1, Y1);
  M.sky.uniforms.uMeet.value = MEET;

  // glass: a faint sheen on each sash
  const glassGeo = merge([
    box(sx1 - sx0, MEET - Y0, 0.001, (sx0 + sx1) / 2, (Y0 + MEET) / 2, GLASS + 0.045),
    box(sx1 - sx0, Y1 - MEET, 0.001, (sx0 + sx1) / 2, (MEET + Y1) / 2, GLASS + 0.002),
  ]);
  const glass = mesh(glassGeo, M.pane, { name: 'glass' });
  glass.renderOrder = 2;
  g.add(glass);

  // ---------------------------------------------------------------- curtains
  const curtains = [];
  const curtain = (x0, x1, seed, gather) => {
    const R = rng(seed);
    const w = x1 - x0;
    const h = 2.42;
    const geo = new THREE.PlaneGeometry(w, h, 36, 30);
    const p = geo.attributes.position;
    const folds = Math.max(4, Math.round(w / 0.055));
    const phase = R() * 6.28;
    const amp = [];
    for (let i = 0; i <= folds; i++) amp.push(0.75 + R() * 0.5);
    for (let i = 0; i < p.count; i++) {
      const u = Math.min(1, Math.max(0, (p.getX(i) + w / 2) / w));
      const v = Math.min(1, Math.max(0, (p.getY(i) + h / 2) / h));
      // folds bunch irregularly and drift a little off vertical
      const fi = (u + 0.035 * Math.sin(u * 9.0 + phase) + 0.02 * Math.sin(u * 23.0 + phase * 3.0) + (1 - v) * 0.02 * Math.sin(u * 5.0)) * folds;
      const a = amp[Math.min(folds, Math.floor(fi))] * (1 - (fi % 1)) + amp[Math.min(folds, Math.floor(fi) + 1)] * (fi % 1);
      const depth = (0.016 + 0.012 * (1 - v)) * a;
      let z = Math.sin(fi * Math.PI * 2 + phase + v * 0.6) * depth;
      z += Math.sin(fi * Math.PI * 4.3 + phase * 2) * depth * 0.18;
      // the hem flares a touch where it meets the floor
      z += Math.pow(1 - v, 6) * 0.03;
      let x = p.getX(i);
      x += gather * Math.pow(1 - v, 1.5) * (u - 0.5) * -0.02;
      p.setXYZ(i, x, p.getY(i), z);
    }
    geo.computeVertexNormals();
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / 0.08, (uv.getY(i) * h) / 0.08);
    geo.translate((x0 + x1) / 2, h / 2 + 0.003, WZ + 0.075);
    const m = mesh(geo, M.linen, { cast: true, receive: true, name: 'curtain' });
    curtains.push(m);
    g.add(m);
  };
  curtain(X0 - 0.44, X0 - 0.06, 7, 1);
  // and a narrow one drawn back over the right-hand casing, where even a phone can see it
  curtain(X1 + 0.006, X1 + 0.084, 9, -1);
  curtains[1].castShadow = false; // against the wall, out of the sun: its shadow would never show
  // breathe: a slow sway that grows toward the hem
  // and a breeze now and then (uGust, 0..1, from room/life.js) lifts the hem into the room and ripples it
  M.linen.userData.uT = { value: 0 };
  M.linen.userData.uGust = { value: 0 };
  M.linen.onBeforeCompile = (sh) => {
    sh.uniforms.uT = M.linen.userData.uT;
    sh.uniforms.uGust = M.linen.userData.uGust;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uT;\nuniform float uGust;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float hem = pow(clamp(1. - position.y / 2.42, 0., 1.), 1.6);
        transformed.z += (sin(uT * .55 + position.x * 7. + position.y * 1.3) * .006 + sin(uT * .31 + position.x * 3.) * .004) * hem;
        transformed.x += sin(uT * .4 + position.y * 2.) * .003 * hem;
        float gust = uGust * hem;
        transformed.z += gust * (.05 + .018 * sin(uT * 5.1 + position.x * 31. - position.y * 4.));
        transformed.x += gust * .012 * sin(uT * 3.7 + position.y * 6.);
        transformed.y += gust * .01 * hem;`,
      );
  };
  M.linen.customProgramCacheKey = () => 'room-linen';

  // ---------------------------------------------------------------- the rug
  const R = 0.62;
  const rugGeo = lathe(
    [
      [R, 0.0005],
      [R - 0.002, 0.005],
      [R - 0.007, 0.0095],
      [R - 0.016, 0.0126],
      [R - 0.03, 0.0135],
      [0, 0.0135],
    ],
    128,
  );
  {
    const p = rugGeo.attributes.position;
    const uv = rugGeo.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / (2 * R) + 0.5, -p.getZ(i) / (2 * R) + 0.5);
  }
  rugGeo.translate(0, 0, 0.0);
  const rug = mesh(rugGeo, M.rug, { receive: true, name: 'rug' });
  g.add(rug);

  return { group: g, floor, plaster, joinery, frames, sky, glass, curtains, rug };
}
