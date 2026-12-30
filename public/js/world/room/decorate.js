// Redecorating his room: the walls, the floor, the curtains, the rug and up to four pieces of furniture.
// Besides the ready-made looks there are his own (looks.js addLooks): any colours, and pictures he painted for
// a wallpaper, a floor, a rug or a curtain print (loaded from /api/decor/pic/<id> before the room changes, so
// nothing shows half-loaded), and furniture recoloured (the piece is built again in its new colours).
//
// Walls, floor and curtains cross-fade. Their materials carry two looks at once (A and B: colours, a baked
// texture each, a mix uniform), so a change only swaps textures and moves numbers and no shader is ever
// recompiled. The rug and the furniture are whole objects: they dissolve in and out (room/fade.js), using
// materials whose programs the room already has. Surfaces are baked the first time each is chosen and given
// back to the GPU a while after nothing uses them.
import { THREE } from './util.js';
import { LOOKS, DEFAULT_LOOK, isPic, picUrl, recolor } from './looks.js';
import { bakeDecor } from './bakedecor.js';
import { Fader } from './fade.js';
import { patchAO } from './shade.js';
import { L } from './arch.js';

const SLOTS = ['a', 'b', 'c', 'd'];
import { glowCard, GUST } from './decor.js';
import { buildPiece, buildRug, buildCustomRug, PIECE_IDS, pieceTexture } from './pieces.js';

const _c = new THREE.Color();
// the window stool sticks 4.5 cm out of the wall just under the glass (arch.js builds it into one mesh with the
// whole window, so it gets its own box)
const STOOL = new THREE.Box3(new THREE.Vector3(L.X0 - 0.075, L.Y0 - 0.03, L.WZ - 0.2), new THREE.Vector3(L.X1 + 0.075, L.Y0, L.WZ + 0.045));
const CLEAR = 0.012; // the gap left in front of anything on the wall

// world boxes of the solid parts of obj (not glows, not the invisible tap targets)
function solidBoxes(obj, out) {
  obj.updateMatrixWorld(true);
  obj.traverseVisible((o) => {
    if (!o.isMesh || !o.material || o.material.visible === false) return;
    if (o.material.transparent && o.material.depthWrite === false) return;
    out.push(new THREE.Box3().setFromObject(o));
  });
  return out;
}
const smooth = (v) => v * v * (3 - 2 * v);
const lin = (hex) => new THREE.Color(hex); // sRGB hex -> linear

// ---------------------------------------------------------------------------------------------- the shaders
const WALL_GLSL = /* glsl */ `
uniform vec4 uWallA, uWallB;  // paint colour (linear), how much paint covers the limewash
uniform vec4 uPapA, uPapB;    // paper: amount, repeats per metre (x, y)
uniform sampler2D tPapA, tPapB;
uniform float uWallMix;
vec3 wallLook(vec3 base, vec4 paint, vec4 pap, sampler2D tp, vec3 w){
  float lum = dot(base, vec3(.3, .59, .11));
  vec3 c = mix(base, paint.rgb * mix(1., lum / .7, .55), paint.a);
  // paper only on the wall itself (not the reveals or the side walls)
  float onWall = 1. - step(.003, abs(w.z - ${L.WZ.toFixed(3)}));
  vec3 pc = texture2D(tp, w.xy * pap.yz).rgb * mix(1., lum / .7, .25);
  return mix(c, pc, pap.x * onWall);
}`;

const FLOOR_GLSL = /* glsl */ `
uniform sampler2D tFlA, tFnA, tFrA;
uniform float uFlMix;
uniform vec2 uFlMode;   // 0 = boards (the plane's own uvs), 1 = parquet (world xz, turned 45 degrees), 2+m = a picture every m metres
uniform vec2 uFlNs;     // normal strength for A and B
uniform vec4 uFlTA, uFlTB; // tint (linear rgb) and lime wash (a) for A and B
vec3 flTint(vec3 c, vec4 t){
  float lum = dot(c, vec3(.3, .59, .11));
  return mix(c * t.rgb, vec3(.78, .75, .69) * (.62 + 1.1 * lum), t.a);
}
vec2 flUv(float mode, vec2 uv, vec3 w){
  if (mode < .5) return uv;
  // 2 + metres: one of his painted floors, one repeat that many metres across
  if (mode > 1.5) return w.xz / (mode - 2.);
  vec2 p = w.xz / .48;
  return vec2(p.x - p.y, p.x + p.y) * .70710678;
}`;

const CURTAIN_GLSL = /* glsl */ `
uniform vec4 uCurA, uCurB;    // tint (linear), pattern amount
uniform vec4 uCurXA, uCurXB;  // pattern repeats (u, v), glow through, velvet sheen
uniform sampler2D tCurA, tCurB;
uniform float uCurMix;`;

// The two-look machinery for one surface: which slot is showing, and the cross-fade between them.
class Pair {
  constructor(dur) {
    this.mix = 0; // 0 = A, 1 = B
    this.to = 0;
    this.ids = ['', ''];
    this.dur = dur;
  }
  // the slot a new look should go into (the one not showing), or -1 if it is already there
  slotFor(id) {
    const showing = this.to;
    if (this.ids[showing] === id) return -1;
    if (this.ids[1 - showing] === id) {
      this.to = 1 - showing;
      return -2; // already loaded in the other slot: just fade back
    }
    // mid-fade: settle on whichever is nearer and fade from there
    return 1 - showing;
  }
  step(dt) {
    if (this.mix === this.to) return false;
    const s = dt / this.dur;
    this.mix = this.to > this.mix ? Math.min(this.to, this.mix + s) : Math.max(this.to, this.mix - s);
    return true;
  }
  get m() {
    return smooth(this.mix);
  }
}

export class Decorator {
  constructor(room) {
    this.room = room;
    this.M = room.M;
    this.group = new THREE.Group();
    this.group.name = 'decor';
    this.cur = { ...DEFAULT_LOOK, pieces: [] };
    this.baked = {}; // surface kind -> { map, normalMap?, roughnessMap?, owned: [textures], last }
    this.time = 0;
    this.wall = new Pair(1.4);
    this.floor = new Pair(1.6);
    this.curt = new Pair(1.2);
    this.rugs = {};
    this.pieces = {};
    this.rugList = [];
    this.pieceList = [];
    this.leaving = []; // pieces dissolving away after being built again in a new colour
    this.slots = { a: null, b: null, c: null, d: null };
    this.mode = '';
    this.unsettled = false; // a piece moved, or something on the wall did: stand the pieces clear again
    this.installWall();
    this.installFloor();
    this.installCurtains();
    // the braided rug is part of the room
    this.rugs.braided = { group: room.arch.rug, fader: null };
    this.rugList.push(this.rugs.braided);
    // steady colours the joinery eases toward
    this.panelTo = this.M.paint.color.clone();
    this.frameTo = this.M.paintWin.color.clone();
    this.wallLook('sage', 0);
    this.wall.ids[0] = 'sage';
    this.floor.ids[0] = 'oak';
    this.curtLook('linen', 0);
    this.curt.ids[0] = 'linen';
  }

  // ---------------------------------------------------------------------------------------- patches
  installWall() {
    const m = this.M.plaster;
    const U = (this.wallU = {
      uWallA: { value: new THREE.Vector4(1, 1, 1, 0) },
      uWallB: { value: new THREE.Vector4(1, 1, 1, 0) },
      uPapA: { value: new THREE.Vector4(0, 1, 1, 0) },
      uPapB: { value: new THREE.Vector4(0, 1, 1, 0) },
      tPapA: { value: null },
      tPapB: { value: null },
      uWallMix: { value: 0 },
    });
    this.baseRelief = m.normalScale.x;
    patch(m, 'wall', (sh) => {
      Object.assign(sh.uniforms, U);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\n${WALL_GLSL}`).replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec3 wbase = diffuseColor.rgb;
          diffuseColor.rgb = mix(wallLook(wbase, uWallA, uPapA, tPapA, vRoomW), wallLook(wbase, uWallB, uPapB, tPapB, vRoomW), uWallMix);
        }`,
      );
    });
  }

  installFloor() {
    const m = this.M.floor;
    const T = this.room.tex.floor;
    const U = (this.floorU = {
      tFlA: { value: T.map },
      tFnA: { value: T.normalMap },
      tFrA: { value: T.roughnessMap },
      uFlMix: { value: 0 },
      uFlMode: { value: new THREE.Vector2(0, 0) },
      uFlNs: { value: new THREE.Vector2(1, 1) },
      uFlTA: { value: new THREE.Vector4(1, 1, 1, 0) },
      uFlTB: { value: new THREE.Vector4(1, 1, 1, 0) },
    });
    patch(m, 'floor', (sh) => {
      Object.assign(sh.uniforms, U);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\n${FLOOR_GLSL}`)
        .replace(
          '#include <map_fragment>',
          `vec2 flA = flUv(uFlMode.x, vMapUv, vRoomW);
          vec2 flB = flUv(uFlMode.y, vMapUv, vRoomW);
          vec4 flCA = texture2D(tFlA, flA);
          vec4 flCB = texture2D(map, flB);
          flCA.rgb = flTint(flCA.rgb, uFlTA);
          flCB.rgb = flTint(flCB.rgb, uFlTB);
          diffuseColor *= mix(flCA, flCB, uFlMix);`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `float roughnessFactor = roughness * mix(texture2D(tFrA, flA).g, texture2D(roughnessMap, flB).g, uFlMix);`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `{
            vec3 nA = texture2D(tFnA, flA).xyz * 2. - 1.;
            vec3 nB = texture2D(normalMap, flB).xyz * 2. - 1.;
            nA.xy *= normalScale * uFlNs.x;
            nB.xy *= normalScale * uFlNs.y;
            vec3 tP = normalize((viewMatrix * vec4(.70710678, 0., -.70710678, 0.)).xyz);
            vec3 bP = normalize((viewMatrix * vec4(.70710678, 0., .70710678, 0.)).xyz);
            vec3 wA = uFlMode.x < .5 ? tbn * nA : tP * nA.x + bP * nA.y + normal * nA.z;
            vec3 wB = uFlMode.y < .5 ? tbn * nB : tP * nB.x + bP * nB.y + normal * nB.z;
            normal = normalize(mix(normalize(wA), normalize(wB), uFlMix));
          }`,
        );
    });
  }

  installCurtains() {
    const m = this.M.linen;
    const U = (this.curU = {
      uCurA: { value: new THREE.Vector4(1, 1, 1, 0) },
      uCurB: { value: new THREE.Vector4(1, 1, 1, 0) },
      uCurXA: { value: new THREE.Vector4(1, 1, 1, 0) },
      uCurXB: { value: new THREE.Vector4(1, 1, 1, 0) },
      tCurA: { value: null },
      tCurB: { value: null },
      uCurMix: { value: 0 },
    });
    // the material's own colour becomes white: the tint carries it
    this.linenCol = m.color.clone();
    m.color.setRGB(1, 1, 1);
    patch(m, 'curtains', (sh) => {
      Object.assign(sh.uniforms, U);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\n${CURTAIN_GLSL}`)
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          vec3 cuLin = diffuseColor.rgb;
          vec3 cuA = uCurA.rgb * mix(vec3(1.), texture2D(tCurA, vMapUv * uCurXA.xy).rgb, uCurA.a);
          vec3 cuB = uCurB.rgb * mix(vec3(1.), texture2D(tCurB, vMapUv * uCurXB.xy).rgb, uCurB.a);
          vec3 cuCol = mix(cuA, cuB, uCurMix);
          vec4 cuX = mix(uCurXA, uCurXB, uCurMix);
          diffuseColor.rgb = cuLin * cuCol;`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          totalEmissiveRadiance *= cuCol * cuX.z;`,
        )
        .replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
          {
            // velvet: the pile darkens where it faces you and catches the light at the folds
            float cuRim = 1. - abs(dot(normal, normalize(vViewPosition)));
            reflectedLight.directDiffuse *= mix(1., .55 + 1.6 * cuRim * cuRim, cuX.w);
            reflectedLight.indirectDiffuse *= mix(1., .7 + 1.2 * cuRim * cuRim, cuX.w);
          }`,
        );
    });
  }

  // ---------------------------------------------------------------------------------------- surfaces
  // One of his painted pictures, as a texture: repeating (mirrored, so a tile never shows a seam) or, for a rug,
  // stretched edge to edge once. Loaded by wantPics() before the room changes.
  pic(v, clamp = false) {
    const key = `${v}|${clamp ? 'c' : 'r'}`;
    let b = this.baked[key];
    if (!b) {
      const t = new THREE.TextureLoader().load(picUrl(v), (tex) => {
        b.ready = true;
        // (a picture wider than tall repeats as it is, not squeezed square)
        const img = tex.image;
        if (img?.width && img?.height) b.aspect = img.width / img.height;
      }, undefined, () => {
        b.failed = true;
      });
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.MirroredRepeatWrapping;
      t.anisotropy = this.room.baker?.maxAniso || 4;
      b = this.baked[key] = { map: t, owned: [t], pic: true, ready: false, failed: false, aspect: 1 };
    }
    b.last = this.time;
    return b;
  }

  // the flat normal and roughness a painted floor uses (one pixel each, made once)
  get flat() {
    if (this._flat) return this._flat;
    const n = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
    const r = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
    for (const t of [n, r]) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.needsUpdate = true;
    }
    return (this._flat = { normalMap: n, roughnessMap: r });
  }

  // the pictures a room needs: [{ v, clamp }]
  picsFor(want) {
    const out = [];
    const w = LOOKS.wall[want.wall];
    if (isPic(w?.paper)) out.push({ v: w.paper });
    const f = LOOKS.floor[want.floor];
    if (isPic(f?.tex)) out.push({ v: f.tex });
    const c = LOOKS.curtains[want.curtains];
    if (isPic(c?.pattern)) out.push({ v: c.pattern });
    const r = LOOKS.rug[want.rug];
    if (isPic(r?.pic)) out.push({ v: r.pic, clamp: true });
    return out;
  }

  surface(kind) {
    let b = this.baked[kind];
    if (!b) {
      const t = bakeDecor(this.room.baker, kind);
      b = this.baked[kind] = { ...t, owned: [t.map, t.normalMap, t.roughnessMap].filter(Boolean) };
      if (kind === 'painted') b.normalMap = this.room.tex.floor.normalMap; // the same boards, under paint
    }
    b.last = this.time;
    return b;
  }

  wallLook(id, slot) {
    const look = LOOKS.wall[id];
    const U = this.wallU;
    const paint = slot ? U.uWallB.value : U.uWallA.value;
    const pap = slot ? U.uPapB.value : U.uPapA.value;
    if (look.plaster == null) paint.set(1, 1, 1, 0);
    else {
      _c.setHex(look.plaster);
      paint.set(_c.r, _c.g, _c.b, 1);
    }
    const pic = isPic(look.paper) ? this.pic(look.paper) : null;
    if (look.paper && !pic?.failed) {
      const s = pic || this.surface(look.paper);
      const rep = look.custom && look.paperM ? 1 / look.paperM : look.paper === 'willow' ? 1 / 0.27 : 1 / 0.3;
      pap.set(1, rep, rep * (pic?.aspect || 1), 0);
      (slot ? U.tPapB : U.tPapA).value = s.map;
    } else {
      pap.set(0, 1, 1, 0);
      (slot ? U.tPapB : U.tPapA).value = null;
    }
  }

  floorLook(id, slot) {
    const look = LOOKS.floor[id];
    const U = this.floorU;
    const m = this.M.floor;
    const pic = isPic(look.tex) ? this.pic(look.tex) : null;
    const tex = pic?.failed ? 'oak' : look.tex;
    const s = pic && !pic.failed ? { map: pic.map, ...this.flat } : tex === 'oak' ? this.room.tex.floor : this.surface(tex);
    const ns = pic && !pic.failed ? 0 : tex === 'painted' ? 0.55 : tex === 'parquet' ? 0.8 : 1;
    const mode = pic && !pic.failed ? 2 + (look.tileM || 0.6) : tex === 'parquet' ? 1 : 0;
    const tint = slot ? U.uFlTB.value : U.uFlTA.value;
    if (look.tint) {
      _c.setHex(look.tint);
      tint.set(_c.r, _c.g, _c.b, look.wash || 0);
    } else tint.set(1, 1, 1, look.wash || 0);
    if (slot) {
      m.map = s.map;
      m.normalMap = s.normalMap;
      m.roughnessMap = s.roughnessMap;
      U.uFlMode.value.y = mode;
      U.uFlNs.value.y = ns;
    } else {
      U.tFlA.value = s.map;
      U.tFnA.value = s.normalMap;
      U.tFrA.value = s.roughnessMap;
      U.uFlMode.value.x = mode;
      U.uFlNs.value.x = ns;
    }
  }

  curtLook(id, slot) {
    const look = LOOKS.curtains[id];
    const U = this.curU;
    const c = slot ? U.uCurB.value : U.uCurA.value;
    const x = slot ? U.uCurXB.value : U.uCurXA.value;
    const pic = isPic(look.pattern) ? this.pic(look.pattern) : null;
    _c.copy(this.linenCol);
    if (look.tint !== 0xffffff) _c.setHex(look.tint);
    else if (pic && !pic.failed) _c.setRGB(1, 1, 1); // (a print shows its own colours)
    const pat = pic ? (pic.failed ? null : pic) : look.pattern ? this.surface(look.pattern) : null;
    c.set(_c.r, _c.g, _c.b, pat ? 1 : 0);
    (slot ? U.tCurB : U.tCurA).value = pat ? pat.map : null;
    // curtain uvs count 8 cm squares: ticking repeats every 8 cm, the chintz every 24, his own every patternM
    const rep = look.custom && look.patternM ? 0.08 / look.patternM : look.pattern === 'chintz' ? 1 / 3 : 1;
    x.set(rep, rep * (pic && !pic.failed ? pic.aspect || 1 : 1), look.glow, look.sheen);
  }

  // ---------------------------------------------------------------------------------------- the API
  set(d = {}, { instant = false } = {}) {
    const want = {
      wall: LOOKS.wall[d.wall] ? d.wall : this.cur.wall,
      floor: LOOKS.floor[d.floor] ? d.floor : this.cur.floor,
      rug: LOOKS.rug[d.rug] ? d.rug : this.cur.rug,
      curtains: LOOKS.curtains[d.curtains] ? d.curtains : this.cur.curtains,
      pieces: Array.isArray(d.pieces) ? [...new Set(d.pieces.filter((p) => PIECE_IDS.includes(p)))].slice(0, SLOTS.length) : this.cur.pieces,
      // (a whole room without colours has none; a change that does not mention them keeps them)
      colors: d.colors && typeof d.colors === 'object' ? { ...d.colors } : Array.isArray(d.pieces) ? {} : this.cur.colors || {},
    };
    // his pictures load first; the room changes once they are here (or have failed: then without them)
    const ticket = (this.setTicket = (this.setTicket || 0) + 1);
    const waiting = this.picsFor(want)
      .map(({ v, clamp }) => this.pic(v, clamp))
      .filter((b) => !b.ready && !b.failed);
    if (waiting.length) {
      const t0 = performance.now();
      const check = () => {
        if (ticket !== this.setTicket) return; // something newer came along
        if (waiting.every((b) => b.ready || b.failed) || performance.now() - t0 > 20_000) this.change(want, instant);
        else setTimeout(check, 120);
      };
      setTimeout(check, 60);
      return;
    }
    this.change(want, instant);
  }

  change(want, instant) {
    this.swap(this.wall, want.wall, (id, slot) => this.wallLook(id, slot), instant);
    this.swap(this.floor, want.floor, (id, slot) => this.floorLook(id, slot), instant);
    this.swap(this.curt, want.curtains, (id, slot) => this.curtLook(id, slot), instant);
    const wl = LOOKS.wall[want.wall];
    this.panelTo.setHex(wl.panel);
    this.frameTo.setHex(wl.frame);
    this.reliefTo = wl.relief;
    this.roughTo = wl.rough;
    if (instant) {
      this.M.paint.color.copy(this.panelTo);
      this.M.paintWin.color.copy(this.frameTo);
    }
    this.setRug(want.rug, instant);
    this.setPieces(want.pieces, instant, want.colors);
    this.cur = want;
    this.apply(0);
  }

  swap(pair, id, load, instant) {
    const r = pair.slotFor(id);
    if (r === -1) return;
    if (r >= 0) {
      // if the slot we are about to fill is still partly showing, jump to the end of the fade first
      if (Math.abs(pair.mix - pair.to) > 1e-3) pair.mix = pair.to;
      load(id, r);
      pair.ids[r] = id;
      pair.to = r;
    }
    if (instant) pair.mix = pair.to;
  }

  setRug(id, instant) {
    const look = LOOKS.rug[id];
    if (look.custom && !this.rugs[id]) {
      // one of his: plain wool in his colour or his picture woven in, with the flatweave's weave under it
      const pic = isPic(look.pic) ? this.pic(look.pic, true) : null;
      const weave = this.surface('striped');
      const mat = new THREE.MeshStandardMaterial({
        map: pic && !pic.failed ? pic.map : null,
        color: pic && !pic.failed ? 0xffffff : look.color,
        normalMap: weave.normalMap,
        roughness: 0.97,
        envMapIntensity: 0.6,
      });
      patchAO(mat);
      const group = buildCustomRug(id, look, mat);
      group.visible = false;
      this.group.add(group);
      this.rugs[id] = { group, fader: null, mat, kind: id };
      this.rugList.push(this.rugs[id]);
    } else if (look.shape && !this.rugs[id]) {
      const s = this.surface(id === 'sheepskin' ? 'sheepskin' : id);
      const mat = new THREE.MeshStandardMaterial({
        map: s.map,
        normalMap: s.normalMap,
        normalScale: new THREE.Vector2(id === 'sheepskin' ? 1.3 : 1, id === 'sheepskin' ? 1.3 : 1),
        roughness: id === 'sheepskin' ? 1 : 0.96,
        envMapIntensity: 0.6,
      });
      patchAO(mat); // the same program as the braided rug's
      const group = buildRug(id, look, mat);
      group.visible = false;
      this.group.add(group);
      this.rugs[id] = { group, fader: null, mat, kind: id };
      this.rugList.push(this.rugs[id]);
    }
    for (const [rid, r] of Object.entries(this.rugs)) {
      r.fader ||= new Fader(r.group, { stage: this.room.stage, dur: 1 });
      r.fader.show(rid === id, { instant });
    }
  }

  // the materials pieces are made of: all of them share programs the room has already compiled
  get kit() {
    if (this._kit) return this._kit;
    const M = this.M;
    const T = this.room.tex;
    const fabrics = new Map();
    const shade = new THREE.MeshStandardMaterial({ map: T.linen.map, normalMap: T.linen.normalMap, normalScale: new THREE.Vector2(0.4, 0.4), color: 0xe9dcc4, roughness: 0.92, side: THREE.DoubleSide, emissive: 0xff9f4a, emissiveMap: T.linen.map, emissiveIntensity: 0 });
    const fern = new THREE.MeshStandardMaterial({ color: 0x55803f, roughness: 0.55, side: THREE.DoubleSide });
    fern.userData.uT = { value: 0 };
    fern.userData.uGust = GUST;
    fern.onBeforeCompile = (sh) => {
      sh.uniforms.uT = fern.userData.uT;
      sh.uniforms.uGust = fern.userData.uGust;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uT;\nuniform float uGust;').replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float fr = length(position.xz);
        float fa = (sin(uT * 1.2 + position.x * 9.) * .5 + sin(uT * 2.3 + position.z * 11.) * .5) * (1. + 2.5 * uGust);
        transformed.y += fa * .012 * fr * fr * 20.;
        transformed.x += fa * .006 * fr * fr * 20. + uGust * .02 * fr * fr * 20.;`,
      );
    };
    fern.customProgramCacheKey = () => 'room-fern';
    this._kit = {
      wood: M.oak,
      dark: M.oakDark,
      brass: M.brass,
      clay: M.clay,
      straw: M.straw,
      shade,
      fern,
      black: new THREE.MeshStandardMaterial({ color: 0x141211, roughness: 0.28 }),
      globe: new THREE.MeshStandardMaterial({ map: pieceTexture('globe'), roughness: 0.42 }),
      spines: new THREE.MeshStandardMaterial({ map: pieceTexture('spines'), roughness: 0.75 }),
      fabric: (hex) => {
        if (!fabrics.has(hex)) fabrics.set(hex, new THREE.MeshStandardMaterial({ color: hex, roughness: 0.86, map: T.linen.map, normalMap: T.linen.normalMap, normalScale: new THREE.Vector2(0.6, 0.6) }));
        return fabrics.get(hex);
      },
      glow: (color, size) => glowCard(color, size, 0),
    };
    return this._kit;
  }

  // A piece's materials in its own colour, or recoloured: the upholstery takes the new colour (looks.js recolor).
  kitFor(color) {
    if (!color) return this.kit;
    const K = this.kit;
    return { ...K, fabric: (hex) => K.fabric(recolor(hex, color)) };
  }

  setPieces(ids, instant, colors = {}) {
    // pieces already in the room keep their place; new ones take the first free spot (right, left, then the
    // two further out)
    const keep = new Set(ids);
    // a piece in a new colour is built again: the old one dissolves as the new one appears in its place
    for (const id of ids) {
      const p = this.pieces[id];
      const color = colors[id] || null;
      if (!p || (p.color || null) === color) continue;
      p.fader.show(false, { instant });
      this.leaving.push(p);
      delete this.pieces[id];
      this.pieceList = this.pieceList.filter((x) => x !== p);
      for (const s of SLOTS) if (this.slots[s] === id) this.slots[s] = null;
      this.keepSlot ||= {};
      this.keepSlot[id] = p.slot;
    }
    for (const s of SLOTS) if (this.slots[s] && !keep.has(this.slots[s])) this.slots[s] = null;
    for (const id of ids) {
      if (SLOTS.some((s) => this.slots[s] === id)) continue;
      const was = this.keepSlot?.[id];
      if (was) delete this.keepSlot[id];
      const s = was && !this.slots[was] ? was : SLOTS.find((k) => !this.slots[k]);
      if (!s) break;
      this.slots[s] = id;
      if (!this.pieces[id]) {
        const color = colors[id] || null;
        const g = buildPiece(id, this.kitFor(color), LOOKS.pieces[id]);
        g.visible = false;
        this.group.add(g);
        this.pieces[id] = { group: g, fader: null, wig: 0, wigV: 0, spin: 0, color };
        this.pieceList.push(this.pieces[id]);
        this.pieces[id].fader = new Fader(g, { stage: this.room.stage, dur: 1.1 });
      }
      this.pieces[id].slot = s;
      this.placePiece(id);
    }
    for (const [id, p] of Object.entries(this.pieces)) {
      if (!keep.has(id)) p.slot = null;
      p.fader.show(keep.has(id), { instant });
    }
    this.room.props.setBusy?.({ a: !!this.slots.a, b: !!this.slots.b, c: !!this.slots.c, d: !!this.slots.d });
  }

  // where the spots are: a and b either side of him against the wall (closer in on a phone), c and d further
  // out, angled in toward him (on a phone they are just out of the picture until he walks over)
  placePiece(id) {
    const p = this.pieces[id];
    if (!p?.slot) return;
    const look = LOOKS.pieces[id];
    const tall = this.mode !== 'wide';
    const side = p.slot === 'a' || p.slot === 'c' ? 1 : -1;
    const outer = p.slot === 'c' || p.slot === 'd';
    const flat = id === 'bookcase' || id === 'toy-chest';
    if (!outer) {
      const x = side * (tall ? 0.31 : 0.58);
      const ry = flat ? 0 : -side * 0.3;
      const reach = (look.d / 2) * Math.cos(ry) + (look.w / 2) * Math.abs(Math.sin(ry));
      p.group.position.set(x, 0, L.WZ + 0.03 + reach);
      p.group.rotation.y = ry;
    } else {
      // against the wall further along, or (a bed, a desk) end-on to the wall
      const long = look.d > 0.36;
      const x = side * (tall ? 0.72 : 1.08);
      const ry = long ? 0 : flat ? 0 : -side * 0.45;
      const reach = (look.d / 2) * Math.cos(ry) + (look.w / 2) * Math.abs(Math.sin(ry));
      p.group.position.set(x, 0, L.WZ + 0.03 + reach);
      p.group.rotation.y = ry;
    }
    this.unsettled = true;
  }

  // Pieces stand against the wall, but the wall has things on it: the shelf (and the season's garland under
  // it), the curtains, his coat hook, keepsakes in frames, the window stool. Anything a piece would poke
  // into, it stands just in front of instead (an olive tree under the shelf comes forward of it).
  settle() {
    this.unsettled = false;
    const room = this.room;
    const wall = [STOOL];
    if (room.shelf?.group) solidBoxes(room.shelf.group, wall);
    for (const c of room.arch?.curtains || []) if (c.visible) solidBoxes(c, wall);
    // the props on the wall, the sill and the shelf; things standing on the floor (keepsakes, pumpkins) step
    // aside for the spots themselves (props.js)
    for (const g of room.props?.group?.children || []) {
      if (!g.visible) continue;
      const bits = solidBoxes(g, []);
      if (bits.length && Math.min(...bits.map((b) => b.min.y)) > 0.02) wall.push(...bits);
    }
    const mine = [];
    const all = [];
    for (const id of Object.keys(this.pieces)) {
      const p = this.pieces[id];
      if (!p.slot) continue;
      // (a piece fading in turns visible once its shader is ready: measure it already)
      const shown = p.group.visible;
      p.group.visible = true;
      for (let k = 0; k < 4; k++) {
        mine.length = 0;
        solidBoxes(p.group, mine);
        let push = 0;
        for (const a of mine) {
          for (const w of wall) {
            if (a.max.x <= w.min.x || a.min.x >= w.max.x || a.max.y <= w.min.y || a.min.y >= w.max.y) continue;
            if (a.min.z >= w.max.z + CLEAR * 0.5 || a.max.z <= w.min.z) continue;
            push = Math.max(push, w.max.z + CLEAR - a.min.z);
          }
        }
        if (push < 0.001) break;
        p.group.position.z += push;
      }
      solidBoxes(p.group, all);
      p.group.visible = shown;
    }
    // and then the things on the floor keep out of the furniture's way
    room.props?.clearFloor?.([...all, ...wall]);
  }

  // the places he can get up and go to: each piece's spot (see pieces.js) in room space, plus the window
  useSpots(out = []) {
    out.length = 0;
    for (const s of SLOTS) {
      const id = this.slots[s];
      const p = id && this.pieces[id];
      if (!p || !p.group.visible || p.fader.target === 0) continue;
      const u = p.group.userData.use;
      if (!u) continue;
      p.group.updateMatrixWorld(true);
      const mw = p.group.matrixWorld;
      const at = u.at.clone().applyMatrix4(mw);
      const approach = u.approach.map((v) => v.clone().applyMatrix4(mw).setY(0));
      out.push({ id, kind: u.kind, at, approach, face: p.group.rotation.y + u.face, piece: p });
    }
    return out;
  }

  // ---------------------------------------------------------------------------------------- per frame
  update(dt, t) {
    this.time = t;
    const st = this.room.stage;
    const mode = st && st.camera.aspect >= 0.85 ? 'wide' : 'tall';
    if (mode !== this.mode) {
      this.mode = mode;
      for (const id of Object.keys(this.pieces)) this.placePiece(id);
    }
    if (this.unsettled) this.settle();
    let moving = this.wall.step(dt);
    moving = this.floor.step(dt) || moving;
    moving = this.curt.step(dt) || moving;
    this.apply(dt);
    // (plain arrays, kept up to date when things are added, so the frame loop allocates nothing)
    for (const r of this.rugList) r.fader?.update(dt);
    if (this.leaving.length)
      for (const p of [...this.leaving]) {
        p.fader.update(dt);
        if (p.group.visible || p.fader.state !== 'steady') continue;
        p.fader.dispose();
        this.group.remove(p.group);
        p.group.traverse((o) => o.geometry?.dispose());
        this.leaving.splice(this.leaving.indexOf(p), 1);
      }
    const K = this._kit;
    for (const p of this.pieceList) {
      p.fader.update(dt);
      if (!p.group.visible) continue;
      if (p.wig !== 0 || p.wigV !== 0) {
        p.wigV += (-p.wig * 90 - p.wigV * 6) * dt;
        p.wig += p.wigV * dt;
        if (Math.abs(p.wig) < 1e-4 && Math.abs(p.wigV) < 1e-3) p.wig = p.wigV = 0;
        p.group.rotation.z = p.wig * 0.25;
      }
      const u = p.group.userData;
      if (u.spin && p.spin > 0) {
        u.spin.rotation.y += p.spin * dt;
        p.spin = Math.max(0, p.spin - dt * 1.2);
      }
      if (u.record && p.spin > 0) {
        u.record.rotation.y += 3.5 * dt * Math.min(1, p.spin);
        p.spin = Math.max(0, p.spin - dt * 0.12);
      }
    }
    if (K) {
      K.fern.userData.uT.value = t;
      // the table lamp comes on with the room's lamp
      const tl = this.pieces['side-table'];
      if (tl?.group.visible) {
        const on = this.room.lampAmount() * (this.room.life?.lampWarm ?? 1);
        K.shade.emissiveIntensity = on * 0.8;
        tl.group.userData.lampGlow.material.opacity = on * 0.45;
      }
    }
    // baked surfaces nobody has used for a while go back to the GPU
    if (!moving && t - (this.pruneT || 0) > 5) {
      this.pruneT = t;
      this.prune();
    }
    return moving;
  }

  apply(dt) {
    const M = this.M;
    const w = this.wall.m;
    this.wallU.uWallMix.value = w;
    this.floorU.uFlMix.value = this.floor.m;
    this.curU.uCurMix.value = this.curt.m;
    // the plaster's relief and sheen, and the joinery's paint
    const relief = this.reliefTo ?? 1;
    const k = dt > 0 ? 1 - Math.exp(-dt * 2.2) : 1;
    const ns = M.plaster.normalScale;
    const nt = this.baseRelief * relief;
    ns.x = ns.y = ns.x + (nt - ns.x) * k;
    M.plaster.roughness += ((this.roughTo ?? 0.94) - M.plaster.roughness) * k;
    if (dt > 0) {
      M.paint.color.lerp(this.panelTo, k);
      M.paintWin.color.lerp(this.frameTo, k);
    }
    const cl = LOOKS.curtains[this.cur.curtains];
    M.linen.roughness += (cl.rough - M.linen.roughness) * k;
  }

  poke(pick) {
    if (pick?.type !== 'furnishing') return false;
    const p = this.pieces[pick.id];
    if (!p) return false;
    p.wig = 0;
    p.wigV = 1.2;
    if (p.group.userData.spin) p.spin = 4;
    if (p.group.userData.record) p.spin = 1.5;
    return true;
  }

  // where a cup of tea can stand (world space), or null
  teaSpot(v) {
    const p = this.pieces['side-table'];
    if (!p?.fader.shown) return null;
    return p.group.localToWorld(v.copy(p.group.userData.tea));
  }

  prune() {
    const used = new Set();
    const keepTex = (t) => t && used.add(t);
    const U = this.wallU;
    keepTex(U.tPapA.value);
    keepTex(U.tPapB.value);
    for (const k of ['tFlA', 'tFnA', 'tFrA']) keepTex(this.floorU[k].value);
    keepTex(this.M.floor.map);
    keepTex(this.M.floor.normalMap);
    keepTex(this.M.floor.roughnessMap);
    keepTex(this.curU.tCurA.value);
    keepTex(this.curU.tCurB.value);
    for (const r of Object.values(this.rugs)) if (r.mat && (r.group.visible || r.fader?.shown)) (keepTex(r.mat.map), keepTex(r.mat.normalMap));
    for (const [kind, b] of Object.entries(this.baked)) {
      if (this.time - b.last < 20) continue;
      if (b.owned.some((t) => used.has(t))) continue;
      for (const t of b.owned) (b.pic ? t.dispose() : this.room.baker.release(t));
      delete this.baked[kind];
      // a rug whose surface is gone is rebuilt next time
      for (const [rid, r] of Object.entries(this.rugs)) {
        if (!r?.mat || !(r.kind === kind || b.owned.includes(r.mat.map) || b.owned.includes(r.mat.normalMap))) continue;
        r.fader?.dispose();
        this.group.remove(r.group);
        r.group.traverse((o) => o.geometry?.dispose());
        r.mat.dispose();
        delete this.rugs[rid];
        this.rugList = Object.values(this.rugs);
      }
    }
  }

  // after a lost GPU context: bake the surfaces in use again and put them back where they were
  rebake() {
    const old = this.baked;
    this.baked = {};
    const swapTex = (a, b) => {
      for (const u of [this.wallU.tPapA, this.wallU.tPapB, this.floorU.tFlA, this.floorU.tFnA, this.floorU.tFrA, this.curU.tCurA, this.curU.tCurB]) if (u.value === a) u.value = b;
      for (const m of [this.M.floor, ...Object.values(this.rugs).map((r) => r.mat).filter(Boolean)]) for (const k of ['map', 'normalMap', 'roughnessMap']) if (m[k] === a) m[k] = b;
    };
    for (const [kind, b] of Object.entries(old)) {
      if (b.pic) {
        this.baked[kind] = b; // (an image: three.js uploads it again by itself)
        continue;
      }
      const n = this.surface(kind);
      for (const k of ['map', 'normalMap', 'roughnessMap']) if (b[k] && n[k]) swapTex(b[k], n[k]);
    }
  }

  // the oak boards' textures were baked again by the room: point the floor's A slot at the new ones
  swapRoomTex(a, b) {
    for (const u of [this.floorU.tFlA, this.floorU.tFnA, this.floorU.tFrA]) if (u.value === a) u.value = b;
    for (const s of Object.values(this.baked)) for (const k of ['normalMap']) if (s[k] === a) s[k] = b;
  }

  dispose() {
    for (const r of Object.values(this.rugs)) {
      r.fader?.dispose();
      r.mat?.dispose();
    }
    for (const p of [...Object.values(this.pieces), ...this.leaving]) p.fader.dispose();
    for (const b of Object.values(this.baked)) if (b.pic) b.map.dispose();
    this._flat?.normalMap.dispose();
    this._flat?.roughnessMap.dispose();
    if (this._kit) for (const m of [this._kit.shade, this._kit.fern, this._kit.black, this._kit.globe, this._kit.spines]) m.dispose();
  }

  get state() {
    return { ...this.cur, pieces: [...this.cur.pieces], colors: { ...(this.cur.colors || {}) } };
  }

  // every look the sheet can show (for the lab)
  static get looks() {
    return LOOKS;
  }
}

// Chains a patch onto a material's own (and keeps the program cache key honest).
function patch(mat, key, fn) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    fn(sh, r);
  };
  const prevKey = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => `${prevKey()}|${key}`;
  mat.needsUpdate = true;
}
