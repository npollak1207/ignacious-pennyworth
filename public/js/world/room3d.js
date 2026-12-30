// The bear's room in 3D: a corner of a well-made old room seen from a toy's eye. Limewashed plaster, a sage
// panelled dado, wide oak boards, a tall sash window with the real sky and weather in it, a floating oak shelf
// that fills up as he learns, a brass hook for his wardrobe, seasonal touches and keepsakes.
//
// Everything is modelled and textured in code (see room/*). Light follows the time of day and the weather and
// eases over about two seconds; bedtime dims it all to lamplight. Implements the Room3D API in CONTRACT.md.
import { THREE, ease, easeColor, clamp, rng } from './room/util.js';
import { Baker } from './room/bake.js';
import { L, makeMaterials, buildRoom } from './room/arch.js';
import { RectAreaLightUniformsLib } from '../../vendor/three/addons/lights/RectAreaLightUniformsLib.js';
import { Atmosphere } from './room/atmos.js';
import { Shelf } from './room/shelf.js';
import { Props } from './room/props.js';
import { AO, patchAO } from './room/shade.js';
import { Decorator } from './room/decorate.js';
import { addLooks } from './room/looks.js';
import { Life } from './room/life.js';

// ------------------------------------------------------------------------------------------- light recipes
// Times of day. el/az: where the light comes from (degrees; az < 0 = from the left, through the window).
// vel/vaz: where the sun or moon sits in the window (cheated low so it can be seen from the floor).
const SKIES = {
  dawn: {
    el: 11, az: -21, vel: 2.6, vaz: -8, sunCol: 0xffb48a, sunI: 3.4,
    top: 0x7d91bf, hor: 0xf6c9a8, glow: 0xffb084, cloudLit: 0xffd6bd, cloudShade: 0x8c8aa3, far: 0x8f8eab, near: 0x474a5e,
    winCol: 0xf4d6c4, winI: 3.0, hemiSky: 0xe9d4c6, hemiGround: 0x6f5545, hemiI: 0.22, bounceCol: 0xffc49c, bounceI: 0.3,
    exposure: 1.05, env: 0.2, lamp: 0.0, stars: 0.1, moon: 0, disc: 1, shaft: 1.15, lit: 0.3, horI: 1.6, topI: 1.0,
    key: 9.5, keyCol: 0xffd9b8,
  },
  day: {
    el: 31, az: -19, vel: 36, vaz: -30, sunCol: 0xfff0dc, sunI: 5.6,
    top: 0x3f78c2, hor: 0x9fc0e0, glow: 0xb8ad9c, cloudLit: 0xffffff, cloudShade: 0xb4bcc8, far: 0x93a6b6, near: 0x51654f,
    winCol: 0xe3edf7, winI: 4.2, hemiSky: 0xe6ebf0, hemiGround: 0x7d6351, hemiI: 0.26, bounceCol: 0xffe3c4, bounceI: 0.34,
    exposure: 1.0, env: 0.24, lamp: 0, stars: 0, moon: 0, disc: 0, shaft: 0.95, lit: 0, horI: 1.3, topI: 1.1,
    key: 12, keyCol: 0xffe9d2,
  },
  dusk: {
    el: 9, az: -24, vel: 2.2, vaz: -9, sunCol: 0xff9452, sunI: 2.8,
    top: 0x4b5b8f, hor: 0xf3a271, glow: 0xff9658, cloudLit: 0xffb487, cloudShade: 0x6e6686, far: 0x6d6786, near: 0x36374b,
    winCol: 0xf2bc9c, winI: 2.4, hemiSky: 0xd8bab1, hemiGround: 0x5b4333, hemiI: 0.18, bounceCol: 0xffad78, bounceI: 0.26,
    exposure: 1.08, env: 0.16, lamp: 0.55, stars: 0.18, moon: 0, disc: 1, shaft: 1.25, lit: 0.65, horI: 1.5, topI: 0.8,
    key: 8.5, keyCol: 0xffc99c,
  },
  night: {
    el: 30, az: -18, vel: 6.5, vaz: -7, sunCol: 0xa4b8e8, sunI: 0.42,
    top: 0x050915, hor: 0x121a31, glow: 0x1c2848, cloudLit: 0x3b4566, cloudShade: 0x161c30, far: 0x131a2c, near: 0x090d16,
    winCol: 0x5a70a6, winI: 0.45, hemiSky: 0x5f6a8a, hemiGround: 0x2a1f17, hemiI: 0.06, bounceCol: 0xffa566, bounceI: 0.04,
    exposure: 1.1, env: 0.05, lamp: 1, stars: 1, moon: 1, disc: 0, shaft: 0.32, lit: 1, horI: 0.8, topI: 0.8,
    key: 4.6, keyCol: 0xffb978,
  },
};

const WEATHER = {
  clear: { cloud: 0.1, sun: 1, shaft: 1, grey: 0, dark: 0 },
  partly: { cloud: 0.46, sun: 0.82, shaft: 0.78, grey: 0.12, dark: 0.04 },
  cloudy: { cloud: 0.9, sun: 0.1, shaft: 0.06, grey: 0.78, dark: 0.2 },
  fog: { cloud: 0.72, sun: 0.16, shaft: 0.35, grey: 0.85, dark: 0.12, fog: 1 },
  drizzle: { cloud: 0.92, sun: 0.08, shaft: 0.04, grey: 0.82, dark: 0.28, rain: 0.45, wet: 0.6 },
  rain: { cloud: 0.97, sun: 0.04, shaft: 0, grey: 0.86, dark: 0.42, rain: 1, wet: 1 },
  snow: { cloud: 0.9, sun: 0.14, shaft: 0.08, grey: 0.72, dark: 0.1, snow: 1, cap: 1, cold: 1 },
  storm: { cloud: 1, sun: 0.02, shaft: 0, grey: 0.92, dark: 0.7, rain: 1, wet: 1, storm: 1 },
};

// The numbers that ease. Colours take three slots.
const SCHEMA = [
  ['exposure', 1], ['env', 1], ['bloomS', 1], ['bloomT', 1],
  ['el', 1], ['az', 1], ['vel', 1], ['vaz', 1], ['sunI', 1], ['sunCol', 3],
  ['winI', 1], ['winCol', 3], ['hemiI', 1], ['hemiSky', 3], ['hemiGround', 3], ['bounceI', 1], ['bounceCol', 3],
  ['lamp', 1], ['shaft', 1],
  ['top', 3], ['hor', 3], ['glow', 3], ['disc', 1], ['moon', 1], ['stars', 1],
  ['cloud', 1], ['cloudLit', 3], ['cloudShade', 3], ['rain', 1], ['snow', 1], ['fog', 1], ['fogCol', 3],
  ['frost', 1], ['wet', 1], ['lit', 1], ['cap', 1], ['near', 3], ['far', 3], ['reflect', 3], ['curtain', 1],
  ['day', 1], ['night', 1], ['storm', 1], ['key', 1], ['keyCol', 3],
];
const IDX = {};
let SIZE = 0;
for (const [k, n] of SCHEMA) {
  IDX[k] = SIZE;
  SIZE += n;
}

const _c = new THREE.Color();
const _c2 = new THREE.Color();
const _v = new THREE.Vector3();
const DEG = Math.PI / 180;

export class Room3D {
  static SKIES = SKIES;
  static WEATHER = WEATHER;

  constructor({ stage } = {}) {
    const t0 = performance.now();
    this.kind = 'room';
    this.stage = stage;
    this.group = new THREE.Group();
    this.group.name = 'room';
    this.quality = 'high';
    this.time = 0;
    this.state = { sky: 'day', weather: 'clear', temp: null, units: 'F', season: null, keepsakes: [], bedtime: false };

    RectAreaLightUniformsLib.init();
    const renderer = stage?.renderer;
    const tm = (this.timings = {});
    let tp = t0;
    const lap = (k) => {
      const n = performance.now();
      tm[k] = Math.round((n - tp) * 10) / 10;
      tp = n;
    };
    this.baker = new Baker(renderer);
    this.tex = this.baker.bakeAll();
    lap('bake');
    this.M = makeMaterials(this.tex, renderer);
    this.arch = buildRoom(this.M);
    lap('architecture');
    // her choices of wall, floor and curtains are patched in before the room's own light transport
    this.decor = new Decorator(this);
    for (const k of ['plaster', 'paint', 'paintWin', 'paintLight', 'floor', 'rug', 'linen', 'oak', 'oakDark']) patchAO(this.M[k]);
    this.group.add(this.arch.group);
    this.group.add(this.decor.group);

    this.buildLights();
    this.atmos = new Atmosphere(this);
    this.group.add(this.atmos.group);
    this.shelf = new Shelf(this);
    this.group.add(this.shelf.group);
    lap('shelf');
    this.props = new Props(this);
    this.group.add(this.props.group);
    lap('props');
    this.life = new Life(this);
    this.group.add(this.life.group);

    this._win = new THREE.Object3D();
    this._win.position.set(L.X0, L.Y1, L.WZ);
    this.group.add(this._win);

    this.P = new Float32Array(SIZE);
    this.T = new Float32Array(SIZE);
    this.flash = 0;
    this.flashT = 4 + Math.random() * 5;
    this.flashSeq = [];
    this.rand = rng(77);
    this.retarget();
    this.P.set(this.T);
    this.apply(0);
    this.buildMs = performance.now() - t0;

    this._onRestore = () => this.rebake();
    renderer?.domElement?.addEventListener('webglcontextrestored', this._onRestore);
  }

  // ---------------------------------------------------------------------------------------------- lights
  buildLights() {
    const g = new THREE.Group();
    g.name = 'room-lights';
    const sun = new THREE.DirectionalLight(0xffffff, 0);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -2.1;
    sc.right = sc.top = 2.1;
    sc.near = 0.5;
    sc.far = 16;
    sun.shadow.bias = -0.00025;
    sun.shadow.normalBias = 0.012;
    sun.target.position.set(-0.15, 0.1, -0.35);
    g.add(sun, sun.target);

    const [wx0, wx1, wy0, wy1] = [L.X0, L.X1, L.Y0, L.Y1];
    const win = new THREE.RectAreaLight(0xffffff, 0, wx1 - wx0, wy1 - wy0);
    win.position.set((wx0 + wx1) / 2, (wy0 + wy1) / 2, L.WZ - 0.08);
    win.lookAt((wx0 + wx1) / 2, (wy0 + wy1) / 2, 5);
    g.add(win);

    const hemi = new THREE.HemisphereLight(0xffffff, 0x886655, 0);
    g.add(hemi);
    const bounce = new THREE.DirectionalLight(0xffe0c0, 0);
    bounce.position.set(1.4, 0.5, 2.4);
    bounce.target.position.set(0, 0.35, -0.6);
    g.add(bounce, bounce.target);

    // a warm reading lamp off to the right (or the brass floor lamp, when it has arrived)
    const lamp = new THREE.SpotLight(0xffb066, 0, 0, 0.8, 0.95, 2);
    lamp.position.set(1.0, 1.1, 0.35);
    lamp.target.position.set(-0.1, 0.15, -0.35);
    lamp.castShadow = true;
    lamp.shadow.mapSize.set(1024, 1024);
    lamp.shadow.camera.near = 0.2;
    lamp.shadow.camera.far = 6;
    lamp.shadow.bias = -0.0004;
    lamp.shadow.normalBias = 0.01;
    lamp.shadow.radius = 4;
    g.add(lamp, lamp.target);

    // small warm sources: a candle or lantern on the sill, fairy lights along the shelf
    const candle = new THREE.PointLight(0xff9a48, 0, 2.2, 2);
    candle.position.set(-0.36, 0.48, -1.5);
    const fairy = new THREE.PointLight(0xffb468, 0, 2.6, 2);
    fairy.position.set(0.24, 0.72, -1.2);
    // the brass floor lamp's shade, once it has arrived
    const lampGlow = new THREE.PointLight(0xffb36a, 0, 1.8, 2);
    g.add(candle, fairy, lampGlow);

    // A soft warm key on him from the front left, so he keeps his honey colour in the room's quieter light. It
    // fades out before it reaches the wall behind him (cut-off distance), so it reads as light on the bear and a
    // little warmth on the rug at his feet, not as a spotlight.
    const key = new THREE.SpotLight(0xffe2c4, 0, 2.35, 0.42, 1, 2);
    key.position.set(-0.4, 1.2, 1.4);
    key.target.position.set(0, 0.24, 0);
    g.add(key, key.target);

    this.lights = { group: g, sun, win, hemi, bounce, lamp, candle, fairy, lampGlow, key };
    this.group.add(g);
  }

  // ------------------------------------------------------------------------------------------- public API
  setSky(kind) {
    if (!SKIES[kind]) return;
    this.state.sky = kind;
    this.retarget();
  }

  setWeather(kind, { temp, units } = {}) {
    this.state.weather = WEATHER[kind] ? kind : 'clear';
    this.state.temp = Number.isFinite(temp) ? temp : null;
    this.state.units = units === 'C' ? 'C' : 'F';
    this.retarget();
  }

  setSeason(season) {
    this.state.season = season || null;
    this.props.setSeason(this.state.season);
    this.retarget();
  }

  setKeepsakes(ids) {
    this.state.keepsakes = Array.isArray(ids) ? ids.slice() : [];
    this.props.setKeepsakes(this.state.keepsakes);
    this.retarget();
  }

  // The opening night's last photo in its brass frame on the shelf ({ url, aspect } or null). hidden: it has its
  // place but is not shown yet (the show lands the photo there, then calls showOpeningFrame()).
  setOpeningFrame(p, o) {
    this.shelf.setPhoto(p, o);
  }
  showOpeningFrame() {
    this.shelf.showPhoto();
  }
  // the photo's own surface, for finding it on screen
  openingPhoto() {
    return this.shelf.photo?.photo || null;
  }

  setShelf(items, more = 0) {
    this.shelf.set(Array.isArray(items) ? items : [], more | 0);
    if (this.decor) this.decor.unsettled = true;
  }

  setBedtime(on) {
    this.state.bedtime = !!on;
    this.retarget();
  }

  // "Lights down", "make it pink": his lamps follow what she asked for her own lights (daylight through the
  // window does not). level 0..1 (1 = as they would be), color a CSS colour or null for their own.
  setMoodLight({ on = true, level = 1, color = null } = {}) {
    this.moodTo = on ? Math.max(0.05, Math.min(1.2, +level || 1)) : 0.06;
    this.moodCol = color ? new THREE.Color(color) : null;
  }

  windowAnchor() {
    return this._win;
  }

  // Her decorating: { wall, floor, rug, curtains, pieces: [up to 2] } (ids from server/decor.js). Anything
  // missing or unknown stays as it is. Walls, floor and curtains cross-fade; the rug and furniture dissolve.
  setDecor(d, opts) {
    if (!d || typeof d !== 'object') return;
    const cur = d.current && typeof d.current === 'object' ? d.current : d;
    addLooks(d.looks);
    addLooks(cur.looks);
    this.decor.set(cur, opts);
  }

  get decorNow() {
    return this.decor.state;
  }

  // Tea: 'auto' (a cup on the side table in the morning, the afternoon and at bedtime), true or false.
  setTea(mode) {
    this.life.setTea(mode);
  }

  // Steam from a cup he is holding: obj = the cup (an Object3D), lift = metres above its origin. null stops it.
  // (Without this the room notices his tea pastime by itself.)
  steamFrom(obj, lift) {
    this.life.steamFrom(obj, lift);
  }

  // A little wiggle for whatever was tapped (pick payload from stage.pick).
  poke(pick) {
    this.shelf.poke(pick) || this.props.poke(pick) || this.decor.poke(pick);
  }

  setQuality(q) {
    this.quality = q;
    const hi = q === 'high';
    const lo = q === 'low';
    const { sun, lamp } = this.lights;
    const setMap = (light, size) => {
      if (light.shadow.mapSize.x === size) return;
      light.shadow.mapSize.set(size, size);
      light.shadow.map?.dispose();
      light.shadow.map = null;
    };
    setMap(sun, hi ? 2048 : 1024);
    setMap(lamp, hi ? 1024 : 512);
    this.M.sky.defines.QUALITY = hi ? 2 : lo ? 0 : 1;
    this.M.sky.needsUpdate = true;
    this.atmos.setQuality(q);
    this.shelf.setQuality?.(q);
    this.props.setQuality(q);
    this.qualityHi = hi;
    // small props stop casting shadows below 'high'
    this.group.traverse((o) => {
      if (o.isMesh && o.userData.smallCaster !== undefined) o.castShadow = hi && o.userData.smallCaster;
    });
  }

  attach(stage) {
    this.stage = stage;
  }

  // ------------------------------------------------------------------------------------------- the recipe
  retarget() {
    const s = this.state;
    const S = SKIES[s.sky] || SKIES.day;
    const W = WEATHER[s.weather] || WEATHER.clear;
    const T = this.T;
    const set = (k, v) => (T[IDX[k]] = v);
    const setC = (k, c) => {
      const i = IDX[k];
      T[i] = c.r;
      T[i + 1] = c.g;
      T[i + 2] = c.b;
    };
    const grey = W.grey || 0;
    const dark = W.dark || 0;
    const night = s.sky === 'night' ? 1 : 0;
    const dim = s.sky === 'dusk' ? 0.5 : s.sky === 'dawn' ? 0.2 : 0;
    const bed = s.bedtime ? 1 : 0;

    // overcast: colours slide toward a soft grey of about the same brightness
    const toGrey = (hex, amt, mul = 1) => {
      _c.setHex(hex);
      const l = (_c.r * 0.3 + _c.g * 0.55 + _c.b * 0.15) * mul;
      _c2.setRGB(l * 0.96, l * 0.99, l * 1.05);
      return _c.lerp(_c2, amt).multiplyScalar(1 - dark * 0.55);
    };
    const skyMul = night ? 1 : 1;
    setC('top', toGrey(S.top, grey, 1.05).multiplyScalar(S.topI * skyMul * (1 - 0.35 * grey * (1 - night))));
    setC('hor', toGrey(S.hor, grey * 0.9).multiplyScalar(S.horI * skyMul * (1 - 0.25 * grey * (1 - night))));
    setC('glow', toGrey(S.glow, grey).multiplyScalar(1 - grey * 0.85));
    setC('cloudLit', toGrey(S.cloudLit, grey * 0.6).multiplyScalar((night ? 0.5 : 1.25) * (1 - dark * 0.3)));
    setC('cloudShade', toGrey(S.cloudShade, grey * 0.5).multiplyScalar(night ? 0.7 : 1.15 - dark * 0.45));
    setC('far', toGrey(S.far, grey * 0.5));
    setC('near', toGrey(S.near, grey * 0.3));
    _c.setHex(S.hor).lerp(_c2.setRGB(0.82, 0.84, 0.86), 0.7).multiplyScalar(night ? 0.12 : s.sky === 'dusk' ? 0.9 : 1.5);
    setC('fogCol', _c);
    set('disc', S.disc * (1 - smoothCloud(W.cloud)));
    set('moon', S.moon * (1 - smoothCloud(W.cloud) * 0.85));
    set('stars', S.stars * (1 - W.cloud));
    set('cloud', W.cloud);
    set('rain', W.rain || 0);
    set('snow', W.snow || 0);
    set('fog', W.fog || 0);
    set('wet', W.wet || 0);
    set('cap', W.cap || 0);
    set('storm', W.storm || 0);
    set('lit', S.lit);
    const cold = W.cold || (s.temp !== null && (s.units === 'C' ? s.temp <= 0 : s.temp <= 32)) || ['winter', 'holidays'].includes(s.season) ? 1 : 0;
    set('frost', cold ? (W.snow ? 0.9 : 0.65) : 0);

    // the light that comes in
    set('el', S.el);
    set('az', S.az);
    set('vel', S.vel);
    set('vaz', S.vaz);
    const sunMul = W.sun * (1 - bed * 0.75);
    set('sunI', S.sunI * sunMul);
    setC('sunCol', toGrey(S.sunCol, grey * 0.6));
    set('shaft', S.shaft * W.shaft * (1 - bed * 0.8));
    set('winI', S.winI * (1 - dark * 0.55) * (1 + grey * 0.15) * (1 - bed * 0.7));
    setC('winCol', toGrey(S.winCol, grey * 0.7, 1.05));
    set('hemiI', S.hemiI * (1 - dark * 0.35) * (1 - bed * 0.65));
    setC('hemiSky', toGrey(S.hemiSky, grey * 0.6));
    _c.setHex(S.hemiGround);
    setC('hemiGround', _c);
    set('bounceI', S.bounceI * (0.35 + 0.65 * W.sun) * (1 - bed * 0.8));
    _c.setHex(S.bounceCol);
    setC('bounceCol', _c);

    // the lamp: on at dusk and night, brighter at bedtime, a little on in dark weather
    const lamp = Math.max(S.lamp, bed ? 1.15 : 0, dark > 0.35 && !night ? 0.26 : 0);
    set('lamp', lamp);
    set('curtain', (1 - night) * (1 - grey * 0.55) * (1 - bed * 0.7));
    set('day', 1 - night);
    set('night', Math.max(night, dim * 0.5, bed));
    // at night the glass mirrors the warm room a little
    _c.setRGB(0.05, 0.03, 0.016).multiplyScalar(night * (0.6 + bed * 0.6) + bed * 0.3);
    setC('reflect', _c);

    // the key on him: a little stronger when the day is grey, lamp-warm at bedtime
    set('key', S.key * (1 - dark * 0.6) * (bed ? (night ? 1 : 0.8) : 1));
    _c.setHex(S.keyCol).lerp(_c2.setHex(0xf4ece4), grey * 0.25 * (1 - night));
    if (bed) _c.lerp(_c2.setHex(0xffb06a), 0.6);
    setC('keyCol', _c);

    set('exposure', S.exposure * (1 + dark * 0.1 + grey * 0.1) * (bed ? (night ? 1.04 : 0.92) : 1));
    set('env', S.env * (1 - dark * 0.3 - grey * 0.4) * (1 - bed * 0.6));
    set('bloomS', night || bed ? 0.42 : s.sky === 'dusk' ? 0.32 : 0.2);
    set('bloomT', night || bed ? 0.85 : 1.35);

    this.props.retarget?.(this.state);
  }

  // --------------------------------------------------------------------------------------------- per frame
  update(dt, now, stage) {
    this.time += dt;
    const P = this.P;
    const T = this.T;
    const f = 1 - Math.exp(-dt * 1.9);
    for (let i = 0; i < SIZE; i++) P[i] += (T[i] - P[i]) * f;
    this.lightning(dt);
    this.apply(dt, stage);
    this.atmos.update(dt, this.time);
    this.shelf.update(dt, this.time);
    this.props.update(dt, this.time);
    this.decor.update(dt, this.time);
    this.life.update(dt, this.time);
  }

  lightning(dt) {
    const storm = this.P[IDX.storm];
    if (storm < 0.3) {
      this.flash = 0;
      return;
    }
    this.flashT -= dt;
    if (this.flashT <= 0) {
      // a flicker of two or three pulses
      const r = this.rand;
      this.flashSeq.length = 0;
      let t = 0;
      const n = 2 + Math.floor(r() * 2);
      for (let i = 0; i < n; i++) {
        this.flashSeq.push(t, 0.05 + r() * 0.08, 0.5 + r() * 0.5);
        t += 0.09 + r() * 0.16;
      }
      this.flashClock = 0;
      this.flashT = 5 + r() * 9;
      this.M.sky.uniforms.uBolt.value = -0.13 - r() * 0.2;
      this.boltOn = r() < 0.7;
    }
    if (this.flashSeq.length) {
      this.flashClock += dt;
      let v = 0;
      for (let i = 0; i < this.flashSeq.length; i += 3) {
        const st = this.flashSeq[i];
        const len = this.flashSeq[i + 1];
        const a = this.flashSeq[i + 2];
        const x = (this.flashClock - st) / len;
        if (x >= 0 && x < 3) v = Math.max(v, a * (x < 0.15 ? x / 0.15 : Math.exp(-(x - 0.15) * 2.2)));
      }
      this.flash = v * storm;
      if (this.flashClock > 2) this.flashSeq.length = 0;
    } else this.flash = 0;
  }

  apply(dt = 0, stage = this.stage) {
    const P = this.P;
    const { sun, win, hemi, bounce, lamp } = this.lights;
    const fl = this.flash;

    // sun or moon through the window
    const el = gP(P, 'el') * DEG;
    const az = gP(P, 'az') * DEG;
    _v.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    sun.position.copy(sun.target.position).addScaledVector(_v, 8);
    this.sunDir = this.sunDir || new THREE.Vector3();
    this.sunDir.copy(_v);
    sun.intensity = gP(P, 'sunI');
    cP(P, 'sunCol', sun.color);
    win.intensity = gP(P, 'winI') + fl * 16;
    cP(P, 'winCol', win.color);
    if (fl > 0) win.color.lerp(_c.setRGB(0.85, 0.9, 1), Math.min(1, fl));
    hemi.intensity = gP(P, 'hemiI') + fl * 1.1;
    cP(P, 'hemiSky', hemi.color);
    cP(P, 'hemiGround', hemi.groundColor);
    bounce.intensity = gP(P, 'bounceI');
    cP(P, 'bounceCol', bounce.color);
    lamp.intensity = gP(P, 'lamp') * 3.4 * (this.life ? this.life.lampMul : 1);
    if (this.life) lamp.color.copy(this.life.lampCol);
    this.lights.key.intensity = gP(P, 'key');
    cP(P, 'keyCol', this.lights.key.color);
    // her lights (setMoodLight): the room dims as a whole; a colour switches his lamp on in it, even by day
    this.moodK = 1;
    if (this.moodTo !== undefined) {
      const k = 1 - Math.exp(-dt * 2.5);
      this.moodL = (this.moodL ?? 1) + (this.moodTo - (this.moodL ?? 1)) * k;
      this.moodTint = (this.moodTint ?? 0) + ((this.moodCol ? 1 : 0) - (this.moodTint ?? 0)) * k;
      const m = Math.min(1, this.moodL);
      lamp.intensity = Math.max(lamp.intensity, 2.4 * this.moodTint) * this.moodL;
      hemi.intensity *= 0.3 + 0.7 * m;
      bounce.intensity *= 0.35 + 0.65 * m;
      this.lights.key.intensity *= 0.4 + 0.6 * m;
      if (this.moodCol) {
        lamp.color.lerp(this.moodCol, 0.85);
        hemi.color.lerp(this.moodCol, 0.34 * this.moodTint);
        bounce.color.lerp(this.moodCol, 0.42 * this.moodTint);
        this.lights.key.color.lerp(this.moodCol, 0.18 * this.moodTint);
      }
      this.moodK = 0.55 + 0.45 * m;
    }
    lamp.shadow.autoUpdate = lamp.intensity > 0.05;
    // Faint moonlight does not need a fresh shadow every frame: a third of the frames is plenty, and saves
    // a whole shadow pass on the others (daylight shadows still update every frame).
    sun.shadow.autoUpdate = false;
    this.frameN = (this.frameN + 1) % 3 || 0;
    if (sun.intensity > 0.02 && (sun.intensity > 1.2 || this.frameN === 0)) sun.shadow.needsUpdate = true;

    // warm light bounced up from the sunlit patch on the floor (and from the lamp's pool at night)
    {
      const cx = (L.X0 + L.X1) / 2;
      const cy = (L.Y0 + L.Y1) * 0.42;
      const ly = Math.max(0.12, Math.sin(el));
      const t = cy / ly;
      const px = cx - _v.x * t;
      const pz = Math.min(0.9, L.GLASS - _v.z * t);
      const sw = sun.intensity * 0.05;
      const lw = lamp.intensity * 0.012;
      const w = sw + lw + 1e-4;
      AO.uBounce.value.set((px * sw + lamp.target.position.x * lw) / w, 0.02, (pz * sw + lamp.target.position.z * lw) / w, 0.75 + 0.3 * (sw / w));
      AO.uBounceCol.value.copy(sun.color).multiplyScalar(sw).add(_c2.copy(lamp.color).multiplyScalar(lw));
    }

    // the sky shader
    const u = this.M.sky.uniforms;
    u.uTime.value = this.time;
    cP(P, 'top', u.uTop.value);
    cP(P, 'hor', u.uHor.value);
    cP(P, 'glow', u.uGlow.value);
    cP(P, 'sunCol', u.uSunCol.value);
    const vel = gP(P, 'vel') * DEG;
    const vaz = gP(P, 'vaz') * DEG;
    u.uSunDir.value.set(Math.sin(vaz) * Math.cos(vel), Math.sin(vel), -Math.cos(vaz) * Math.cos(vel));
    u.uMoonDir.value.copy(u.uSunDir.value);
    u.uSunDisc.value = gP(P, 'disc');
    u.uMoon.value = gP(P, 'moon');
    u.uStars.value = gP(P, 'stars');
    u.uCloud.value = gP(P, 'cloud');
    cP(P, 'cloudLit', u.uCloudLit.value);
    cP(P, 'cloudShade', u.uCloudShade.value);
    u.uRain.value = gP(P, 'rain');
    u.uSnow.value = gP(P, 'snow');
    u.uFog.value = gP(P, 'fog');
    cP(P, 'fogCol', u.uFogCol.value);
    u.uFrost.value = gP(P, 'frost');
    u.uWet.value = gP(P, 'wet');
    u.uLit.value = gP(P, 'lit');
    u.uSnowCap.value = gP(P, 'cap');
    cP(P, 'near', u.uNear.value);
    cP(P, 'far', u.uFar.value);
    cP(P, 'reflect', u.uReflect.value);
    u.uFlash.value = fl;

    // the linen glows a little with the light behind it
    this.M.linen.emissiveIntensity = gP(P, 'curtain') * 0.11 + fl * 0.3;
    this.M.linen.userData.uT.value = this.time;

    // exposure, image-based light and bloom belong to the room while it is showing
    if (stage) {
      stage.renderer.toneMappingExposure = gP(P, 'exposure') * this.moodK;
      stage.scene.environmentIntensity = gP(P, 'env') * this.moodK;
      if (stage.bloom) {
        stage.bloom.strength = gP(P, 'bloomS');
        stage.bloom.threshold = gP(P, 'bloomT');
      }
    }
  }

  shaftAmount() {
    return this.P[IDX.shaft];
  }

  nightAmount() {
    return this.P[IDX.night];
  }

  lampAmount() {
    return Math.min(1, this.P[IDX.lamp]);
  }

  // where the lamp is heading (for the warm-up when it comes on)
  lampTarget() {
    return this.T[IDX.lamp];
  }

  // the colour of the sky at the horizon just now (for things painted outside the glass)
  horizon(c) {
    return cP(this.P, 'hor', c);
  }

  get params() {
    const o = {};
    for (const [k, n] of SCHEMA) o[k] = n === 1 ? this.P[IDX[k]] : Array.from(this.P.slice(IDX[k], IDX[k] + n));
    return o;
  }

  rebake() {
    // after a lost GPU context the baked textures are blank: paint them again into the same materials
    const old = this.tex;
    this.baker.dispose();
    this.tex = this.baker.bakeAll();
    const swap = (a, b) => {
      for (const m of Object.values(this.M)) {
        if (!m?.isMaterial) continue;
        for (const k of ['map', 'normalMap', 'roughnessMap', 'emissiveMap']) if (m[k] === a) m[k] = b;
      }
    };
    for (const k of Object.keys(old)) {
      for (const t of ['map', 'normalMap', 'roughnessMap']) {
        if (!old[k][t]) continue;
        swap(old[k][t], this.tex[k][t]);
        this.decor.swapRoomTex(old[k][t], this.tex[k][t]);
      }
    }
    this.decor.rebake();
  }

  dispose() {
    this.stage?.renderer?.domElement?.removeEventListener('webglcontextrestored', this._onRestore);
    this.shelf.dispose?.();
    this.props.dispose?.();
    this.decor.dispose();
    this.life.dispose();
    this.atmos.dispose?.();
    this.baker.dispose();
    const mats = new Set(Object.values(this.M).filter((m) => m?.isMaterial));
    this.group.traverse((o) => {
      if (o.isMesh || o.isPoints) {
        o.geometry?.dispose();
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m) mats.add(m);
      }
    });
    for (const m of mats) {
      for (const k of ['map', 'emissiveMap']) if (m[k]?.isCanvasTexture) m[k].dispose();
      m.dispose();
    }
  }
}

// read eased values (no closures in the frame loop)
function gP(P, k) {
  return P[IDX[k]];
}

function cP(P, k, c) {
  const i = IDX[k];
  return c.setRGB(P[i], P[i + 1], P[i + 2]);
}

function smoothCloud(c) {
  return clamp((c - 0.35) / 0.5, 0, 1);
}
