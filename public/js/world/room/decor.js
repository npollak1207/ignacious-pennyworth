// Small crafted things for the shelf: an olive tree in a terracotta pot, an apothecary jar of honey with a
// linen cap, a slatted crate, a parcel in kraft paper with a pencil under the twine, a little oak frame for
// a card, a brass tag. Each builder returns a Group standing on y = 0, facing +Z, sizes in metres.
import { THREE, box, merge, lathe, metreUV, rng } from './util.js';

// ------------------------------------------------------------------ shared bits
const leafGeo = (() => {
  // a narrow olive leaf with a slight fold down the midrib; base at the origin, pointing along +X
  const L = 0.017;
  const W = 0.0034;
  const pts = [];
  const n = 6;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const w = Math.sin(Math.PI * Math.pow(t, 0.85)) * W * 0.5;
    pts.push([t * L, w]);
  }
  const pos = [];
  for (let i = 0; i < n; i++) {
    const [x0, w0] = pts[i];
    const [x1, w1] = pts[i + 1];
    // two strips either side of the midrib, the rib slightly raised
    pos.push(x0, 0.0004, 0, x1, 0.0004, 0, x1, 0, w1);
    pos.push(x0, 0.0004, 0, x1, 0, w1, x0, 0, w0);
    pos.push(x0, 0.0004, 0, x0, 0, -w0, x1, 0, -w1);
    pos.push(x0, 0.0004, 0, x1, 0, -w1, x1, 0.0004, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const uv = [];
  for (let i = 0; i < pos.length; i += 3) uv.push(pos[i] / L, pos[i + 2] / W + 0.5);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
})();

// a soft sway for instanced leaves (each leaf flutters on its own phase; the tip moves most)
// A breeze through the room (0..1), set by room/life.js: leaves, curtains and the fern all feel it.
export const GUST = { value: 0 };

export function swayLeaves(mat, amp = 0.09, len = 0.017) {
  mat.userData.uT = { value: 0 };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uT = mat.userData.uT;
    sh.uniforms.uGust = GUST;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uT;\nuniform float uGust;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
        float ph = dot(instanceMatrix[3].xyz, vec3(431.7, 297.3, 613.1));
      #else
        float ph = 0.;
      #endif
      float tip = position.x * ${(1 / len).toFixed(3)};
      float a = (sin(uT * 1.3 + ph) * .6 + sin(uT * 2.9 + ph * 1.7) * .4) * ${amp.toFixed(3)} * tip * (1. + 2.2 * uGust);
      transformed.y += a * position.x * 1.4;
      transformed.z += a * position.x * .5;`,
    );
  };
  mat.customProgramCacheKey = () => `leafsway${amp}/${len}`;
  return mat;
}

export function oliveTree(M) {
  const g = new THREE.Group();
  g.name = 'olive';
  // pot
  const pot = lathe(
    [
      [0, 0],
      [0.023, 0],
      [0.026, 0.003],
      [0.029, 0.042],
      [0.0325, 0.043],
      [0.0335, 0.053],
      [0.0315, 0.0545],
      [0.028, 0.052],
      [0.027, 0.047],
      [0.0, 0.047],
    ],
    28,
  );
  metreUV(pot, 3);
  const potM = new THREE.Mesh(pot, M.clay);
  potM.castShadow = true;
  potM.receiveShadow = true;
  g.add(potM);
  const soil = new THREE.CylinderGeometry(0.027, 0.027, 0.002, 20);
  soil.translate(0, 0.048, 0);
  const soilM = new THREE.Mesh(soil, M.soil);
  g.add(soilM);
  // trunk and two limbs
  const R = rng(31);
  const tube = (pts, r0) => {
    const c = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
    const t = new THREE.TubeGeometry(c, 10, r0, 6, false);
    // taper toward the tip
    const p = t.attributes.position;
    const n = t.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      const seg = Math.floor(i / 7) / 10;
      const k = 1 - seg * 0.55;
      const cx = p.getX(i) - n.getX(i) * r0;
      const cy = p.getY(i) - n.getY(i) * r0;
      const cz = p.getZ(i) - n.getZ(i) * r0;
      p.setXYZ(i, cx + n.getX(i) * r0 * k, cy + n.getY(i) * r0 * k, cz + n.getZ(i) * r0 * k);
    }
    return t;
  };
  const trunk = merge([
    tube(
      [
        [0, 0.045, 0],
        [0.003, 0.08, 0.001],
        [-0.002, 0.105, 0],
        [0.001, 0.125, -0.001],
      ],
      0.0036,
    ),
    tube(
      [
        [-0.001, 0.1, 0],
        [-0.012, 0.118, 0.002],
        [-0.024, 0.132, 0.001],
      ],
      0.0019,
    ),
    tube(
      [
        [0.001, 0.11, 0],
        [0.011, 0.124, -0.002],
        [0.021, 0.14, 0.0],
      ],
      0.0017,
    ),
  ]);
  const trunkM = new THREE.Mesh(trunk, M.bark);
  trunkM.castShadow = true;
  g.add(trunkM);
  // leaves in three soft clusters
  const clusters = [
    [-0.026, 0.142, 0.0, 0.024, 46],
    [0.022, 0.151, 0.0, 0.023, 44],
    [-0.002, 0.163, -0.004, 0.022, 40],
  ];
  const N = clusters.reduce((a, c) => a + c[4], 0);
  const leaves = new THREE.InstancedMesh(leafGeo, M.olive, N);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const c = new THREE.Color();
  let k = 0;
  for (const [cx, cy, cz, r, n] of clusters) {
    for (let i = 0; i < n; i++) {
      // a point in a squashed sphere, leaves pointing outward and a little up
      const th = R() * Math.PI * 2;
      const ph = Math.acos(2 * R() - 1);
      const rr = r * Math.cbrt(0.25 + 0.75 * R());
      p.set(cx + Math.sin(ph) * Math.cos(th) * rr * 1.15, cy + Math.cos(ph) * rr * 0.75, cz + Math.sin(ph) * Math.sin(th) * rr);
      const out = Math.atan2(p.z - cz, p.x - cx);
      e.set(R() * 0.8 - 0.4, -out + (R() - 0.5) * 0.9, 0.35 + (R() - 0.5) * 1.1 + (p.y - cy) * 14);
      q.setFromEuler(e);
      const sc = 0.75 + R() * 0.5;
      s.set(sc, sc, sc);
      m4.compose(p, q, s);
      leaves.setMatrixAt(k, m4);
      const silver = R();
      c.setHex(0x66734f).lerp(c.clone().setHex(0x9aa58a), silver * 0.7);
      leaves.setColorAt(k, c);
      k++;
    }
  }
  leaves.instanceMatrix.needsUpdate = true;
  leaves.castShadow = true;
  leaves.receiveShadow = true;
  leaves.userData.sway = true;
  const crown = new THREE.Group();
  crown.add(trunkM, leaves);
  g.add(crown);
  g.userData.crown = crown;
  g.userData.width = 0.07;
  return g;
}

export function honeyJar(M) {
  const g = new THREE.Group();
  g.name = 'honey';
  const glass = lathe(
    [
      [0, 0.0005],
      [0.024, 0.0005],
      [0.0275, 0.004],
      [0.0285, 0.056],
      [0.026, 0.067],
      [0.019, 0.073],
      [0.0175, 0.075],
      [0.0175, 0.08],
      [0.0195, 0.081],
      [0.0195, 0.085],
      [0.0, 0.085],
    ],
    32,
  );
  const honey = lathe(
    [
      [0, 0.003],
      [0.0255, 0.003],
      [0.0265, 0.006],
      [0.027, 0.05],
      [0.0, 0.051],
    ],
    28,
  );
  const hm = new THREE.Mesh(honey, M.honey);
  hm.renderOrder = 1;
  g.add(hm);
  const gm = new THREE.Mesh(glass, M.glass);
  gm.renderOrder = 3;
  g.add(gm);
  // the linen cap, gathered under a twine tie
  const cap = lathe(
    [
      [0.0255, 0.069],
      [0.0245, 0.075],
      [0.022, 0.081],
      [0.0205, 0.086],
      [0.016, 0.0905],
      [0.0, 0.092],
    ],
    36,
  );
  {
    const p = cap.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const a = Math.atan2(p.getZ(i), p.getX(i));
      const y = p.getY(i);
      const hem = Math.max(0, (0.081 - y) / 0.012);
      const wav = 1 + hem * (0.08 * Math.sin(a * 9) + 0.04 * Math.sin(a * 5 + 1));
      p.setXYZ(i, p.getX(i) * wav, y - hem * 0.002 * (1 + Math.sin(a * 9)), p.getZ(i) * wav);
    }
    cap.computeVertexNormals();
    metreUV(cap, 12);
  }
  const capM = new THREE.Mesh(cap, M.linenCap);
  capM.castShadow = true;
  g.add(capM);
  const tie = new THREE.TorusGeometry(0.0198, 0.0011, 6, 36);
  tie.rotateX(Math.PI / 2);
  tie.translate(0, 0.0815, 0);
  const bow = new THREE.TorusGeometry(0.004, 0.0009, 5, 12);
  const b1 = bow.clone();
  b1.rotateY(0.4);
  b1.translate(-0.004, 0.083, 0.02);
  const b2 = bow.clone();
  b2.rotateY(-0.4);
  b2.translate(0.004, 0.083, 0.02);
  const tails = merge([box(0.0012, 0.01, 0.0012, -0.002, 0.077, 0.0205), box(0.0012, 0.012, 0.0012, 0.003, 0.076, 0.0205)]);
  g.add(new THREE.Mesh(merge([tie, b1, b2, tails]), M.twine));
  // a paper label
  const label = new THREE.CylinderGeometry(0.0289, 0.0289, 0.022, 20, 1, true, -0.62, 1.24);
  label.translate(0, 0.031, 0);
  const lm = new THREE.Mesh(label, M.honeyLabel);
  g.add(lm);
  g.userData.width = 0.06;
  return g;
}

export function crate(M, label) {
  const g = new THREE.Group();
  g.name = 'crate';
  const W = 0.066;
  const H = 0.044;
  const D = 0.05;
  const parts = [];
  const sl = 0.004;
  for (const z of [-D / 2 + sl / 2, D / 2 - sl / 2]) {
    parts.push(box(W, 0.012, sl, 0, 0.008, z, { round: 0.0012 }));
    parts.push(box(W, 0.012, sl, 0, 0.026, z, { round: 0.0012 }));
    parts.push(box(W, 0.008, sl, 0, H - 0.004, z, { round: 0.0012 }));
  }
  for (const x of [-W / 2 + 0.003, W / 2 - 0.003]) {
    parts.push(box(0.006, H, D, x, H / 2, 0, { round: 0.0012 }));
  }
  parts.push(box(W - 0.006, 0.003, D - 0.004, 0, 0.0015, 0));
  const m = new THREE.Mesh(merge(parts), M.oak);
  m.castShadow = true;
  m.receiveShadow = true;
  g.add(m);
  // wood wool peeking out of the top
  const wool = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 6), M.straw);
  wool.scale.set(1, 0.25, 0.72);
  wool.position.set(0, H - 0.004, 0);
  g.add(wool);
  if (label) {
    const pl = new THREE.Mesh(new THREE.PlaneGeometry(0.03, 0.017), label);
    pl.position.set(0, 0.02, D / 2 + 0.0004);
    g.add(pl);
  }
  g.userData.width = W;
  return g;
}

export function parcel(M) {
  const g = new THREE.Group();
  g.name = 'parcel';
  const W = 0.062;
  const H = 0.048;
  const D = 0.046;
  const body = new THREE.Mesh(box(W, H, D, 0, H / 2, 0, { round: 0.003, seg: 2, uv: 8 }), M.kraft);
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);
  const t = 0.0013;
  const tw = merge([
    box(W + 0.001, t, t * 1.2, 0, H + 0.0003, 0),
    box(t, t, D + 0.001, 0.008, H + 0.0004, 0),
    box(W + 0.001, H, t, 0, H / 2, D / 2 + 0.0004),
    box(t, H, D + 0.001, 0.008, H / 2, 0),
    box(t, t, D, 0.008, 0.0004, 0),
  ]);
  const bowL = new THREE.TorusGeometry(0.006, 0.0011, 5, 14);
  bowL.scale(1, 0.55, 1);
  const a = bowL.clone();
  a.rotateY(0.5);
  a.translate(0.003, H + 0.004, 0.0);
  const b = bowL.clone();
  b.rotateY(-0.5);
  b.translate(0.013, H + 0.004, 0.0);
  g.add(new THREE.Mesh(merge([tw, a, b]), M.twine));
  // a forest-green pencil tucked under the string
  const pencil = new THREE.Group();
  const shaft = new THREE.CylinderGeometry(0.0032, 0.0032, 0.07, 6);
  const tip = new THREE.ConeGeometry(0.0032, 0.009, 6);
  tip.translate(0, 0.0395, 0);
  const lead = new THREE.ConeGeometry(0.0011, 0.0032, 6);
  lead.translate(0, 0.0427, 0);
  const ferrule = new THREE.CylinderGeometry(0.0034, 0.0034, 0.006, 8);
  ferrule.translate(0, -0.035, 0);
  pencil.add(new THREE.Mesh(shaft, M.pencil), new THREE.Mesh(tip, M.pencilWood), new THREE.Mesh(lead, M.iron), new THREE.Mesh(ferrule, M.brass));
  pencil.rotation.set(0, 0, -1.25);
  pencil.position.set(-0.004, H + 0.0035, 0.006);
  g.add(pencil);
  g.userData.width = W;
  return g;
}

// a small oak frame with a letterpress card, leaning a touch against the wall
export function framedCard(M, cardMat) {
  const g = new THREE.Group();
  g.name = 'card';
  const W = 0.058;
  const H = 0.074;
  const f = 0.007;
  const d = 0.007;
  const frame = merge([
    box(W, f, d, 0, f / 2, 0, { round: 0.0015 }),
    box(W, f, d, 0, H - f / 2, 0, { round: 0.0015 }),
    box(f, H - 2 * f, d, -W / 2 + f / 2, H / 2, 0, { round: 0.0015 }),
    box(f, H - 2 * f, d, W / 2 - f / 2, H / 2, 0, { round: 0.0015 }),
    box(W - f, H - f, 0.0015, 0, H / 2, -0.0025),
  ]);
  const fm = new THREE.Mesh(frame, M.oakDark);
  fm.castShadow = true;
  const card = new THREE.Mesh(new THREE.PlaneGeometry(W - 2 * f + 0.001, H - 2 * f + 0.001), cardMat);
  card.position.set(0, H / 2, -0.0012);
  const lean = new THREE.Group();
  lean.add(fm, card);
  lean.rotation.x = -0.12;
  lean.position.z = -0.004;
  g.add(lean);
  g.userData.width = W;
  g.userData.card = card;
  return g;
}

// A small brass frame standing on the shelf (an easel strut behind it), a cream mount and a photograph: the last
// photo of the opening-night show (server/opening.js), with the stub of her ticket tucked in behind its corner.
// The photo's material gets its picture when it has loaded (userData.photo); until then it is a warm blank.
export function brassPhotoFrame(M, aspect = 0.75) {
  const g = new THREE.Group();
  g.name = 'photo-frame';
  const PH = 0.086;
  const PW = PH * Math.min(1.5, Math.max(0.6, aspect));
  const mat = 0.006;
  const f = 0.0085;
  const d = 0.0095;
  const W = PW + 2 * mat + 2 * f;
  const H = PH + 2 * mat + 2 * f;
  const rails = merge([
    box(W, f, d, 0, f / 2, 0, { round: 0.0028, seg: 3 }),
    box(W, f, d, 0, H - f / 2, 0, { round: 0.0028, seg: 3 }),
    box(f, H - 2 * f + 0.001, d, -W / 2 + f / 2, H / 2, 0, { round: 0.0028, seg: 3 }),
    box(f, H - 2 * f + 0.001, d, W / 2 - f / 2, H / 2, 0, { round: 0.0028, seg: 3 }),
  ]);
  const frame = new THREE.Mesh(rails, M.brass);
  frame.castShadow = true;
  // a thin darker bead just inside the rails
  const bead = new THREE.Mesh(
    merge([
      box(W - 2 * f, 0.0014, 0.0035, 0, f + 0.0007, 0.001),
      box(W - 2 * f, 0.0014, 0.0035, 0, H - f - 0.0007, 0.001),
      box(0.0014, H - 2 * f, 0.0035, -W / 2 + f + 0.0007, H / 2, 0.001),
      box(0.0014, H - 2 * f, 0.0035, W / 2 - f - 0.0007, H / 2, 0.001),
    ]),
    M.brassDark,
  );
  const back = new THREE.Mesh(box(W - f, H - f, 0.0016, 0, H / 2, -0.003), M.oakDark);
  const mount = new THREE.Mesh(new THREE.PlaneGeometry(W - 2 * f + 0.0004, H - 2 * f + 0.0004), M.pages);
  mount.position.set(0, H / 2, -0.0016);
  const photo = new THREE.Mesh(new THREE.PlaneGeometry(PW, PH), new THREE.MeshStandardMaterial({ color: 0xd9c3a0, roughness: 0.86, metalness: 0, envMapIntensity: 0.35 }));
  photo.position.set(0, H / 2, -0.0011);
  photo.name = 'opening-photo';
  // the ticket stub she tore to come in, tucked in behind the top corner
  const stub = new THREE.Mesh(new THREE.PlaneGeometry(0.036, 0.0225), new THREE.MeshStandardMaterial({ map: stubTexture(), alphaTest: 0.5, roughness: 0.92, metalness: 0, side: THREE.DoubleSide }));
  stub.position.set(W / 2 - 0.004, H - 0.005, -0.0046);
  stub.rotation.z = -0.5;
  stub.name = 'ticket-stub';
  const lean = new THREE.Group();
  lean.add(frame, bead, back, mount, photo, stub);
  lean.rotation.x = -0.1;
  lean.position.z = -0.006;
  // the easel strut
  const strut = new THREE.Group();
  const leg = new THREE.Mesh(box(0.008, H * 0.74, 0.003, 0, (H * 0.74) / 2, 0, { round: 0.001 }), M.oakDark);
  strut.add(leg);
  strut.position.set(0, 0, -0.05);
  strut.rotation.x = 0.42;
  g.add(lean, strut);
  g.userData.width = W;
  g.userData.photo = photo;
  return g;
}

// The stub: cream card, a red border, "Admit one", its number, and the perforations it tore along.
let stubTex = null;
function stubTexture() {
  if (stubTex) return stubTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 160;
  const x = c.getContext('2d');
  x.fillStyle = '#f2e4c4';
  x.fillRect(0, 0, 256, 160);
  // a little age
  const r = rng(17);
  for (let i = 0; i < 260; i++) {
    x.fillStyle = `rgba(150, 110, 60, ${(0.02 + r() * 0.05).toFixed(3)})`;
    x.fillRect(r() * 256, r() * 160, 1 + r() * 3, 1 + r() * 3);
  }
  x.strokeStyle = '#9a1f27';
  x.lineWidth = 4;
  x.strokeRect(14, 12, 220, 136);
  x.lineWidth = 1.5;
  x.strokeRect(22, 20, 204, 120);
  x.fillStyle = '#8e1b23';
  x.textAlign = 'center';
  x.font = '600 34px Georgia, "Times New Roman", serif';
  x.fillText('ADMIT ONE', 124, 76);
  x.font = 'italic 22px Georgia, "Times New Roman", serif';
  x.fillText('No. 0001', 124, 112);
  // the torn edge: half-holes along the left where the perforations were
  x.globalCompositeOperation = 'destination-out';
  for (let y = 4; y < 160; y += 14) {
    x.beginPath();
    x.arc(0, y + r() * 2, 5.5, 0, Math.PI * 2);
    x.fill();
  }
  stubTex = new THREE.CanvasTexture(c);
  stubTex.colorSpace = THREE.SRGBColorSpace;
  stubTex.anisotropy = 4;
  return stubTex;
}

export function brassTag(M, tagMat) {
  const g = new THREE.Group();
  g.name = 'tag';
  const thread = new THREE.Mesh(new THREE.CylinderGeometry(0.0004, 0.0004, 0.014, 4), M.twine);
  thread.position.y = -0.007;
  const plate = new THREE.Mesh(box(0.019, 0.011, 0.0012, 0, -0.019, 0, { round: 0.0015, seg: 2 }), M.brass);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.017, 0.009), tagMat);
  face.position.set(0, -0.019, 0.00065);
  const pin = new THREE.Mesh(new THREE.SphereGeometry(0.0018, 8, 6), M.brass);
  g.add(thread, plate, face, pin);
  return g;
}

// soft additive glow card (for 'new' things, flames, lamp shades)
let glowTex = null;
export function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.25, 'rgba(255,255,255,.55)');
  gr.addColorStop(0.6, 'rgba(255,255,255,.12)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr;
  x.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}

export function glowCard(color, size, opacity = 1) {
  const m = new THREE.MeshBasicMaterial({ map: glowTexture(), color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: true });
  const p = new THREE.Mesh(new THREE.PlaneGeometry(size, size), m);
  p.renderOrder = 4;
  return p;
}
