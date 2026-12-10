// Small life in the room when nobody is talking: a robin that now and then visits the window ledge on a fair
// day, a breeze that stirs the curtains and the leaves, the lamp warming up when it comes on at dusk, steam
// from a cup of tea (his own, or one on the side table at tea time), and the season drifting past the glass
// (falling leaves in autumn, blossom in spring, a butterfly in summer). All of it rare and quiet.
//
// The robin and the drifters are cut-out paintings between the glass and the sky (one shared texture, two
// draw calls while they are out). Nothing here allocates per frame.
import { THREE, rng, clamp } from './util.js';
import { L } from './arch.js';
import { GUST } from './decor.js';
import { Fader } from './fade.js';

const TAU = Math.PI * 2;
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// ------------------------------------------------------------------------------------- the painted cut-outs
// An atlas of 4 x 2 frames, 128 px each: robin standing, pecking, looking round, flying; an autumn leaf,
// a blossom petal, a butterfly open and closed.
function paintAtlas() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const x = c.getContext('2d');
  const robin = (ox, pose) => {
    x.save();
    x.translate(ox + 64, 64);
    const ell = (cx, cy, rx, ry, rot, fill) => {
      x.fillStyle = fill;
      x.beginPath();
      x.ellipse(cx, cy, rx, ry, rot, 0, TAU);
      x.fill();
    };
    if (pose !== 'fly') {
      // legs
      x.strokeStyle = '#6b4a35';
      x.lineWidth = 2;
      x.beginPath();
      x.moveTo(-4, 26);
      x.lineTo(-6, 46);
      x.moveTo(6, 26);
      x.lineTo(6, 46);
      x.moveTo(-10, 46);
      x.lineTo(0, 46);
      x.moveTo(2, 46);
      x.lineTo(12, 46);
      x.stroke();
    }
    // tail
    x.fillStyle = '#6e5b3f';
    x.beginPath();
    x.moveTo(22, 10);
    x.lineTo(48, pose === 'fly' ? 4 : 26);
    x.lineTo(44, pose === 'fly' ? 14 : 34);
    x.lineTo(16, 22);
    x.closePath();
    x.fill();
    // body: olive-brown back, pale belly, the red breast
    ell(2, 8, 30, 24, 0.15, '#7a6646');
    ell(0, 16, 24, 17, 0.1, '#e9e0cf');
    const headX = pose === 'peck' ? -26 : -18;
    const headY = pose === 'peck' ? 6 : -16;
    ell(-10, 4, 20, 20, 0.2, '#d4622f');
    if (pose === 'fly') {
      x.fillStyle = '#5e4c33';
      x.beginPath();
      x.moveTo(-4, -2);
      x.quadraticCurveTo(10, -46, 38, -40);
      x.quadraticCurveTo(24, -14, 14, 4);
      x.closePath();
      x.fill();
    } else ell(12, 4, 18, 12, 0.35, '#6a5639');
    // head
    ell(headX, headY, 15, 14, 0, '#7a6646');
    ell(headX - 3, headY + 4, 11, 10, 0, '#d4622f');
    // eye and beak
    const look = pose === 'look' ? 4 : 0;
    ell(headX - 5 + look, headY - 3, 2.6, 2.6, 0, '#120d0a');
    x.fillStyle = '#2c2119';
    x.beginPath();
    if (pose === 'look') {
      x.moveTo(headX - 6, headY + 1);
      x.lineTo(headX - 13, headY + 3);
      x.lineTo(headX - 6, headY + 4);
    } else {
      x.moveTo(headX - 12, headY - 1);
      x.lineTo(headX - 22, headY + 1);
      x.lineTo(headX - 12, headY + 3);
    }
    x.fill();
    x.restore();
  };
  robin(0, 'stand');
  robin(128, 'peck');
  robin(256, 'look');
  robin(384, 'fly');
  // an oak leaf in autumn
  x.save();
  x.translate(64, 192);
  x.rotate(-0.5);
  x.fillStyle = '#c0682a';
  x.beginPath();
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    const a = t * TAU;
    const r = 30 * (0.55 + 0.45 * Math.abs(Math.sin(a * 3.5))) * (0.6 + 0.4 * Math.sin(t * Math.PI));
    const px = Math.cos(a) * r * 0.55;
    const py = Math.sin(a) * r;
    if (i === 0) x.moveTo(px, py);
    else x.lineTo(px, py);
  }
  x.fill();
  x.strokeStyle = '#7a3e18';
  x.lineWidth = 1.5;
  x.beginPath();
  x.moveTo(0, -30);
  x.lineTo(0, 38);
  x.stroke();
  x.restore();
  // a blossom petal
  x.save();
  x.translate(192, 192);
  x.fillStyle = '#f4c9cf';
  x.beginPath();
  x.moveTo(0, 26);
  x.bezierCurveTo(-26, 6, -18, -26, -4, -22);
  x.lineTo(0, -14);
  x.lineTo(4, -22);
  x.bezierCurveTo(18, -26, 26, 6, 0, 26);
  x.fill();
  x.fillStyle = 'rgba(214,120,140,.5)';
  x.beginPath();
  x.ellipse(0, 14, 5, 9, 0, 0, TAU);
  x.fill();
  x.restore();
  // a cabbage white, open and closed
  const fly = (ox, open) => {
    x.save();
    x.translate(ox + 64, 192);
    x.fillStyle = '#f3efe2';
    const w = open ? 1 : 0.35;
    for (const s of [-1, 1]) {
      x.beginPath();
      x.ellipse(s * 16 * w, -8, 18 * w, 15, s * 0.4, 0, TAU);
      x.fill();
      x.beginPath();
      x.ellipse(s * 12 * w, 12, 12 * w, 10, -s * 0.3, 0, TAU);
      x.fill();
    }
    x.fillStyle = '#3a3a3a';
    x.beginPath();
    x.ellipse(0, 0, 3, 16, 0, 0, TAU);
    x.fill();
    if (open)
      for (const s of [-1, 1]) {
        x.beginPath();
        x.arc(s * 22, -14, 3.5, 0, TAU);
        x.fill();
      }
    x.restore();
  };
  fly(256, true);
  fly(384, false);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.repeat.set(0.25, 0.5);
  return t;
}

const FRAME = { stand: [0, 0], peck: [1, 0], look: [2, 0], fly: [3, 0], leaf: [0, 1], petal: [1, 1], open: [2, 1], closed: [3, 1] };

function cutout(tex, size) {
  const m = new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide, toneMapped: true });
  const geo = new THREE.PlaneGeometry(size, size);
  geo.translate(0, size / 2, 0);
  const o = new THREE.Mesh(geo, m);
  o.visible = false;
  o.frustumCulled = false;
  o.raycast = () => {};
  return o;
}

function setFrame(o, name) {
  const [i, j] = FRAME[name];
  o.material.map.offset.set(i * 0.25, (1 - j) * 0.5);
}

// ------------------------------------------------------------------------------------------------ steam
const STEAM_V = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;
const STEAM_F = /* glsl */ `
uniform float uT;
uniform float uAmt;
uniform vec3 uCol;
varying vec2 vUv;
float h1(float n){ return fract(sin(n) * 43758.5453); }
float n1(float x){ float i = floor(x), f = fract(x); f = f * f * (3. - 2. * f); return mix(h1(i), h1(i + 1.), f); }
void main(){
  float y = vUv.y;
  float a = 0.;
  for (int k = 0; k < 3; k++) {
    float fk = float(k);
    float t = uT * (.55 + .12 * fk) + fk * 3.1;
    // each wisp wanders more the higher it rises
    float cx = .5 + (n1(y * 3. - t + fk * 7.) - .5) * .7 * y + sin(y * 9. - t * 2. + fk) * .06 * y;
    float w = .035 + .1 * y;
    float d = abs(vUv.x - cx) / w;
    float puff = n1(y * 6. - t * 1.6 + fk * 5.);
    a += smoothstep(1., 0., d) * (.4 + .6 * puff);
  }
  a *= smoothstep(0., .12, y) * (1. - smoothstep(.45, 1., y)) * uAmt * .22;
  gl_FragColor = vec4(uCol, clamp(a, 0., 1.));
  #include <colorspace_fragment>
}`;

// ------------------------------------------------------------------------------------------------ the cup
function teaCup() {
  const g = new THREE.Group();
  g.name = 'teacup';
  const v = (pts) => pts.map(([x, y]) => new THREE.Vector2(x, y));
  const porcelain = new THREE.MeshStandardMaterial({ color: 0xf3efe6, roughness: 0.25 });
  const tea = new THREE.MeshStandardMaterial({ color: 0x4a2410, roughness: 0.08 });
  const cup = new THREE.LatheGeometry(v([[0, 0.006], [0.017, 0.006], [0.019, 0.009], [0.025, 0.02], [0.03, 0.035], [0.031, 0.04], [0.029, 0.04], [0.027, 0.034], [0.022, 0.02], [0.016, 0.01], [0, 0.01]]), 28);
  const saucer = new THREE.LatheGeometry(v([[0, 0], [0.026, 0], [0.03, 0.002], [0.048, 0.007], [0.052, 0.011], [0.05, 0.012], [0.04, 0.008], [0.026, 0.005], [0, 0.005]]), 32);
  const handle = new THREE.TorusGeometry(0.009, 0.0024, 6, 14, Math.PI * 1.3);
  handle.rotateZ(-Math.PI * 0.62);
  handle.translate(0.032, 0.025, 0);
  const merged = mergeSimple([cup, saucer, handle]);
  const m = new THREE.Mesh(merged, porcelain);
  const surf = new THREE.Mesh(new THREE.CircleGeometry(0.027, 24), tea);
  surf.rotation.x = -Math.PI / 2;
  surf.position.y = 0.033;
  g.add(m, surf);
  g.userData.mats = [porcelain, tea];
  return g;
}

function mergeSimple(list) {
  const geos = list.map((g) => {
    const x = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(x.attributes)) if (!['position', 'normal', 'uv'].includes(k)) x.deleteAttribute(k);
    return x;
  });
  let n = 0;
  for (const g of geos) n += g.attributes.position.count;
  const out = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv']) {
    const size = k === 'uv' ? 2 : 3;
    const arr = new Float32Array(n * size);
    let o = 0;
    for (const g of geos) {
      arr.set(g.attributes[k].array, o);
      o += g.attributes[k].array.length;
    }
    out.setAttribute(k, new THREE.BufferAttribute(arr, size));
  }
  return out;
}

// -------------------------------------------------------------------------------------------------- Life
export class Life {
  constructor(room) {
    this.room = room;
    this.group = new THREE.Group();
    this.group.name = 'life';
    this.r = rng(321);
    this.t = 0;
    this.v = new THREE.Vector3();
    this.v2 = new THREE.Vector3();
    // the breeze
    this.gust = 0;
    this.gustT = 18 + this.r() * 30;
    this.gustClock = -1;
    this.gustAmp = 0;
    // the lamp
    this.lampWas = -1; // unknown until the first frame (a page opened at night finds the lamp already warm)
    this.warmClock = 99;
    this.lampWarm = 1;
    this.lampMul = 1;
    this.lampCol = new THREE.Color(0xffb066);
    this.amber = new THREE.Color(0xff7b2e);
    this.lampNormal = new THREE.Color(0xffb066);
    // the robin and the drifters (built the first time they are needed)
    this.atlas = null;
    this.robin = null;
    this.driftMesh = null;
    this.robinT = 40 + this.r() * 80;
    this.visit = null;
    this.drift = null;
    this.driftT = 12 + this.r() * 25;
    // tea
    this.teaMode = 'auto';
    this.held = null;
    this.heldLift = 0.02;
    this.cup = null;
    this.steam = null;
    this.steamAmt = 0;
    this.bear = undefined;
    // the cut-outs are painted now and their shader compiled in the background, so a first visit never stalls
    this.ensureAtlas();
    this.robin = cutout(this.atlas.clone(), 0.11);
    this.driftMesh = cutout(this.atlas.clone(), 0.055);
    this.group.add(this.robin, this.driftMesh);
    const st = room.stage;
    if (st?.renderer?.compileAsync) {
      this.robin.visible = true;
      try {
        st.renderer.compileAsync(this.robin, st.camera, st.scene).catch(() => {});
      } catch {}
      this.robin.visible = false;
    }
  }

  // ------------------------------------------------------------------------------------------- tea API
  // 'auto' (a cup on the side table in the morning, the afternoon and at bedtime), true, or false.
  setTea(mode) {
    this.teaMode = mode === true || mode === false ? mode : 'auto';
  }

  // Steam rising from something he holds (his own cup), `lift` metres above its origin. null to stop.
  steamFrom(obj, lift = 0.02) {
    this.held = obj || null;
    this.heldLift = lift;
  }

  teaTime() {
    if (this.teaMode !== 'auto') return this.teaMode;
    if (this.room.state.bedtime) return true;
    if (this.clockAt === undefined || this.t - this.clockAt > 30) {
      const d = new Date();
      this.minutes = d.getHours() * 60 + d.getMinutes();
      this.clockAt = this.t;
    }
    const m = this.minutes;
    return (m >= 450 && m < 570) || (m >= 900 && m < 1020);
  }

  buildSteam() {
    const mat = new THREE.ShaderMaterial({
      vertexShader: STEAM_V,
      fragmentShader: STEAM_F,
      uniforms: { uT: { value: 0 }, uAmt: { value: 0 }, uCol: { value: new THREE.Color(1, 1, 1) } },
      transparent: true,
      depthWrite: false,
    });
    const geo = new THREE.PlaneGeometry(0.07, 0.16);
    geo.translate(0, 0.08, 0);
    const m = new THREE.Mesh(geo, mat);
    m.renderOrder = 5;
    m.visible = false;
    m.frustumCulled = false;
    m.raycast = () => {};
    this.group.add(m);
    this.steam = m;
    // compile it off the main thread before it is first needed
    const st = this.room.stage;
    st?.renderer?.compileAsync?.(m, st.camera, st.scene)?.catch?.(() => {});
  }

  // ------------------------------------------------------------------------------------------- per frame
  update(dt, t) {
    this.t = t;
    const room = this.room;
    const s = room.state;
    const day = room.P ? 1 - room.nightAmount() : 1;
    const fair = s.weather === 'clear' || s.weather === 'partly';
    this.breeze(dt, s);
    this.lamp(dt);
    this.robinLife(dt, t, s.sky === 'day' || s.sky === 'dawn' ? day : 0, fair && !s.bedtime);
    this.drifters(dt, t, s);
    this.tea(dt, t);
  }

  breeze(dt, s) {
    const wet = s.weather === 'rain' || s.weather === 'storm' || s.weather === 'drizzle';
    this.gustT -= dt;
    if (this.gustT <= 0) {
      this.gustClock = 0;
      this.gustAmp = (wet ? 0.7 : 0.45) + this.r() * 0.4;
      this.gustLen = 3.5 + this.r() * 3;
      this.gustT = wet ? 10 + this.r() * 18 : 40 + this.r() * 70;
      this.room.props?.hook && (this.room.props.hook.swingV += 0.5 * this.gustAmp);
    }
    let g = 0;
    if (this.gustClock >= 0) {
      this.gustClock += dt;
      const c = this.gustClock;
      g = smooth(0, 0.9, c) * (1 - smooth(this.gustLen * 0.45, this.gustLen, c));
      g *= 0.8 + 0.2 * Math.sin(c * 7.3) * Math.sin(c * 2.1);
      if (c > this.gustLen) this.gustClock = -1;
    }
    this.gust = g * this.gustAmp;
    GUST.value = this.gust;
    const lu = this.room.M.linen.userData.uGust;
    if (lu) lu.value = this.gust;
  }

  // when the lamp comes on it starts dim and amber and warms up over a few seconds
  lamp(dt) {
    const target = this.room.lampTarget();
    if (target > 0.1 && this.lampWas >= 0 && this.lampWas <= 0.1) this.warmClock = 0;
    this.lampWas = target;
    this.warmClock += dt;
    const w = this.warmClock;
    this.lampWarm = smooth(0, 7, w);
    // a filament catching: two quick dips in the first moments
    let flick = 1;
    if (w < 0.7) flick = 0.55 + 0.45 * Math.abs(Math.sin(w * 15)) * (w > 0.12 ? 1 : 0.3);
    this.lampMul = (0.5 + 0.5 * this.lampWarm) * flick;
    this.lampCol.copy(this.amber).lerp(this.lampNormal, this.lampWarm);
  }

  ensureAtlas() {
    if (!this.atlas) this.atlas = paintAtlas();
    return this.atlas;
  }

  robinLife(dt, t, daylight, fair) {
    const v = this.visit;
    if (!v) {
      this.robinT -= dt;
      if (this.robinT > 0) return;
      this.robinT = 90 + this.r() * 210;
      if (daylight < 0.5 || !fair || this.room.stage?.roomVisible === false) return;
      const tall = (this.room.stage?.camera.aspect ?? 0.5) < 0.85;
      const hasCandle = this.room.props?.seasonalList?.some((g) => g.visible);
      const x0 = tall ? (hasCandle ? -0.4 : -0.37) : -0.62;
      this.visit = { c: 0, len: 12 + this.r() * 14, x: x0 - 0.25, home: x0, hop: 0, next: 1.2, pose: 'fly', dir: 1, leave: false };
      this.robin.visible = true;
      setFrame(this.robin, 'fly');
      return;
    }
    const o = this.robin;
    v.c += dt;
    const y0 = L.Y0 + 0.075;
    const z = L.GLASS + 0.001;
    if (v.c < 0.8) {
      // flying in
      const k = smooth(0, 0.8, v.c);
      o.position.set(v.home - 0.25 * (1 - k), y0 + 0.12 * (1 - k) * (1 - k), z);
      o.scale.set(-1, 1, 1);
      if (v.c > 0.7) setFrame(o, 'stand');
    } else if (v.c < v.len) {
      v.next -= dt;
      if (v.next <= 0) {
        const r = this.r();
        if (r < 0.35) {
          v.pose = 'peck';
          v.next = 0.35 + this.r() * 0.3;
        } else if (r < 0.6) {
          v.pose = 'look';
          v.next = 0.8 + this.r() * 1.2;
        } else if (r < 0.8) {
          v.hop = 0.001;
          v.dir = this.r() < 0.5 ? -1 : 1;
          v.pose = 'stand';
          v.next = 0.9 + this.r();
        } else {
          v.pose = 'stand';
          v.next = 0.6 + this.r() * 1.4;
        }
        setFrame(o, v.pose);
      }
      if (v.hop > 0) {
        v.hop += dt;
        const k = Math.min(1, v.hop / 0.22);
        o.position.x += v.dir * 0.035 * dt / 0.22;
        o.position.y = y0 + Math.sin(k * Math.PI) * 0.018;
        o.scale.x = -v.dir;
        if (k >= 1) v.hop = 0;
      } else o.position.y = y0;
      o.position.x = clamp(o.position.x, v.home - 0.05, v.home + 0.05);
    } else {
      // off it goes, up and away to the left
      if (!v.leave) {
        v.leave = true;
        v.lc = 0;
        setFrame(o, 'fly');
        o.scale.x = 1;
      }
      v.lc += dt;
      o.position.x -= dt * 0.35;
      o.position.y += dt * 0.22;
      if (v.lc > 1) {
        o.visible = false;
        this.visit = null;
      }
    }
    // painted light: as bright as the sky behind it, a little warm
    this.tint(o.material.color, 0.9);
  }

  tint(c, k) {
    this.room.horizon(c);
    const l = Math.max(0.0001, c.r * 0.3 + c.g * 0.59 + c.b * 0.11);
    const b = clamp(l * 1.1, 0.12, 1) * k;
    c.setRGB(b * 1.02, b, b * 0.96);
  }

  drifters(dt, t, s) {
    const d = this.drift;
    if (!d) {
      this.driftT -= dt;
      if (this.driftT > 0) return;
      this.driftT = 25 + this.r() * 50;
      const season = s.season;
      const autumn = season === 'autumn' || season === 'harvest' || season === 'halloween';
      const spring = season === 'spring' || season === 'valentines';
      const summer = season === 'summer';
      if (!(autumn || spring || summer) || s.sky === 'night' || s.bedtime || this.room.stage?.roomVisible === false) return;
      if (summer && (s.weather !== 'clear' && s.weather !== 'partly')) return;
      const tall = (this.room.stage?.camera.aspect ?? 0.5) < 0.85;
      // inside the part of the glass that is on screen (a phone sees only a strip of it)
      const xr = tall ? [-0.41, -0.34] : [-0.9, -0.36];
      const kind = autumn ? 'leaf' : spring ? 'petal' : 'fly';
      this.drift = { kind, c: 0, len: kind === 'fly' ? 7 : 5 + this.r() * 2, x0: xr[1], x1: xr[0], y0: 0.78 + this.r() * 0.12, ph: this.r() * 6 }; // the top of the glass that is on screen
      this.driftMesh.visible = true;
      setFrame(this.driftMesh, kind === 'fly' ? 'open' : kind);
      return;
    }
    const o = this.driftMesh;
    d.c += dt;
    const k = d.c / d.len;
    const x = d.x0 + (d.x1 - d.x0) * k + Math.sin(d.c * 1.7 + d.ph) * 0.02;
    let y;
    if (d.kind === 'fly') {
      y = d.y0 - 0.25 * k + Math.sin(d.c * 3.1 + d.ph) * 0.05;
      setFrame(o, Math.sin(t * 40) > 0 ? 'open' : 'closed');
      o.rotation.z = Math.sin(d.c * 2) * 0.2;
      o.scale.x = 1;
    } else {
      y = d.y0 - (d.y0 - L.Y0 + 0.1) * k;
      o.rotation.z = d.c * 2.2 + d.ph;
      o.scale.x = Math.cos(d.c * 3.3 + d.ph);
    }
    o.position.set(x, y, L.GLASS + 0.0015);
    this.tint(o.material.color, 1);
    if (k >= 1) {
      o.visible = false;
      this.drift = null;
    }
  }

  tea(dt, t) {
    const room = this.room;
    // his own cup, if he is having tea (the bear says so through pastimeNow; nothing else is needed)
    if (this.bear === undefined) this.bear = room.stage?.items?.find((i) => i.kind === 'bear') || null;
    let src = this.held;
    let lift = this.heldLift;
    if (!src && this.bear?.pastimeNow === 'tea') {
      const cup = this.bear.pastimes?.props?.tea?.group?.children?.[0];
      if (cup?.visible !== false) {
        src = cup;
        lift = 0.021 * (cup?.scale?.x || 1);
      }
    }
    // a cup on the side table at tea time
    const spot = room.decor?.teaSpot(this.v2);
    const want = !!spot && this.teaTime();
    if (want && !this.cup) {
      this.cup = teaCup();
      this.cup.visible = false;
      this.group.add(this.cup);
      this.cupFader = new Fader(this.cup, { stage: room.stage, dur: 0.9 });
    }
    if (this.cup) {
      if (spot) this.cup.position.copy(spot);
      this.cupFader.show(want);
      this.cupFader.update(dt);
    }
    if (!src && this.cup?.visible && this.cupFader.shown) {
      src = this.cup;
      lift = 0.036;
    }
    const target = src ? 1 : 0;
    if (target && !this.steam) this.buildSteam();
    if (!this.steam) return;
    this.steamAmt += (target - this.steamAmt) * (1 - Math.exp(-dt * (target ? 0.6 : 2.5)));
    const st = this.steam;
    st.visible = this.steamAmt > 0.01;
    if (!st.visible) return;
    if (src) {
      src.getWorldPosition(this.v);
      st.position.set(this.v.x, this.v.y + lift, this.v.z);
    }
    // turn to face the camera (round the vertical only)
    const cam = room.stage?.camera;
    if (cam) st.rotation.y = Math.atan2(cam.position.x - st.position.x, cam.position.z - st.position.z);
    const u = st.material.uniforms;
    u.uT.value = t;
    u.uAmt.value = this.steamAmt * (1 + this.gust * 0.5);
    // steam shows against the room as a pale haze: brighter in a lit room
    const lit = 0.35 + 0.5 * (1 - room.nightAmount()) + 0.3 * room.lampAmount();
    u.uCol.value.setRGB(lit, lit * 0.98, lit * 0.95);
  }

  dispose() {
    this.atlas?.dispose();
    this.robin?.material.map.dispose();
    this.robin?.material.dispose();
    this.driftMesh?.material.map.dispose();
    this.driftMesh?.material.dispose();
    this.steam?.material.dispose();
    if (this.cup) {
      this.cupFader.dispose();
      for (const m of this.cup.userData.mats) m.dispose();
    }
  }
}
