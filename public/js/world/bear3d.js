// Ignacious Pennyworth III in 3D: a jointed mohair teddy, about 40 cm seated, modelled, furred, textured
// and animated entirely in code. Same public API as the drawn bear in ../bear.js (see CONTRACT.md).
//
//   body       bear/body.js      sculpted parts merged into one skinned mesh, skeleton, felt pads
//   fur        bear/fur.js       instanced shell fur with combing, inertia, root shadowing and rim light
//   face       bear/face.js      glass eyes, satin-stitched nose, embroidered mouth on the jaw
//   motion     bear/motion.js    moods, pose channels (springs), choreography of actions and modes
//   props      bear/props.js     knitted scarf with draped tails, spectacles, pen, notebook, mallet, nightcap
//   outfits    bear/outfits.js   3D garments described by outfit-catalog.js
//   particles  bear/particles.js hearts, sparkles, notes, z's, thought dots, confetti
//   acting     bear/acting.js    gestures cued by his words, mouth shapes from his voice, touch reactions
//   pastimes   bear/pastimes.js  what he does on his own: reading, tea, the window, a doze, humming, knitting
//
// Every frame: targets (rest + mood + mode + idle life + actions + voice) -> damped springs -> bones ->
// secondary motion (ears, fur inertia, scarf tails, cap) -> mouth geometry -> particles.
import * as THREE from '../../vendor/three/three.module.js';
import { buildBody, PAD, DIM } from './bear/body.js';
import { furUniforms, furMaterial, shellGeometry, MAX_LAG } from './bear/fur.js';
import { furStrands, felt, contactShadow } from './bear/textures.js';
import { buildEyes, buildNose, Mouth, buildPads } from './bear/face.js';
import { MOODS, ACTION_LEN, CHANNELS, REST, CHOREO, modePose } from './bear/motion.js';
import { Scarf, FloppyCap, Posed, makeSpectacles, makePen, makeNotebook, makeMallet, inkPath } from './bear/props.js';
import { Particles } from './bear/particles.js';
import { Spring, clamp, smooth, lerp, rnd, noise1, bell, DEG } from './bear/util.js';
import { Wardrobe } from './bear/outfits.js';
import { GESTURES, ARM_GESTURES, SpeechActor, ListenActor, feelFace, Visemes, TouchPlay } from './bear/acting.js';
import { Pastimes, PASTIMES } from './bear/pastimes.js';
import { Walker } from './bear/walk.js';

export { MOODS, ACTION_LEN };

// The festive outfit used on the lab page (?outfit=demo): "Fireside Holly & Velvet".
export const DEMO_OUTFIT = {
  name: 'Fireside Holly & Velvet',
  pieces: [
    { type: 'stocking-cap', color: '#9e2a2b', color2: '#f1e7d6', pattern: 'velvet', accent: 'holly' },
    { type: 'scarf', color: '#2f5b45', color2: '#e6d8bd', pattern: 'rib', accent: 'bell' },
    { type: 'waistcoat', color: '#8e2430', color2: '#c9a25e', pattern: 'velvet', accent: 'buttons' },
  ],
};

const SHELLS = { high: 12, medium: 6, low: 0 };
const TAN30 = Math.tan(Math.PI / 6);
export { PASTIMES };

export class Bear3D {
  constructor({ stage = null, still = false, quality = null } = {}) {
    const t0 = performance.now();
    this.kind = 'bear';
    this.stage = stage;
    this.still = !!still;
    this.group = new THREE.Group();
    this.group.name = 'bear';

    // --- body, skeleton, fur
    const body = (this.body = buildBody());
    const sk = body.skel;
    this.bones = sk.bones;
    this.group.add(sk.bones.base);
    this.group.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton(sk.list);
    const bind = new THREE.Matrix4();
    this.fu = furUniforms(furStrands());
    this.furBase = new THREE.SkinnedMesh(body.hi, furMaterial(this.fu, { shell: false }));
    this.furBase.name = 'fur-base';
    this.furBase.castShadow = true;
    this.furBase.receiveShadow = true;
    this.furShell = new THREE.SkinnedMesh(shellGeometry(body.lo, SHELLS.high), furMaterial(this.fu, { shell: true }));
    this.furShell.name = 'fur-shells';
    this.furShell.receiveShadow = true;
    this.furShell.renderOrder = 1;
    this.eyes = buildEyes(sk);
    this.mouth = new Mouth(body.fields.muzzle, sk);
    this.pads = buildPads(sk, body.fields, PAD, felt());
    for (const m of [this.furBase, this.furShell, this.eyes, this.mouth.thread, this.mouth.inner, this.pads]) {
      m.frustumCulled = false;
      this.group.add(m);
      m.bind(this.skeleton, bind);
    }
    this.nose = buildNose(body.fields.muzzle, sk.bones.head, sk.world.head);

    // the middle of his face, for aiming his gaze from screen points
    this.face = new THREE.Object3D();
    this.face.name = 'face';
    this.face.position.set(0, 0.335 - sk.world.head[1], 0.09 - sk.world.head[2]);
    sk.bones.head.add(this.face);

    // soft contact shadow on the floor
    this.contact = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.4), new THREE.MeshBasicMaterial({ map: contactShadow(), transparent: true, opacity: 0.5, depthWrite: false, color: 0x24160c }));
    this.contact.rotation.x = -Math.PI / 2;
    this.contact.position.set(0, 0.0012, 0.035);
    this.contact.renderOrder = -1;
    this.contact.name = 'contact-shadow';
    this.group.add(this.contact);

    // --- props
    this.posed = new Posed(this);
    this.scarf = new Scarf(this, {});
    this.specs = makeSpectacles(DIM.eye, sk.world.head);
    sk.bones.head.add(this.specs);
    this.pen = makePen();
    this.book = makeNotebook();
    this.mallet = makeMallet();
    // the book and pen are placed in bear space each frame (book faces his eyes, nib on the page);
    // the mallet is gripped in the right paw and swings with it
    this.penHolder = new THREE.Group();
    this.penHolder.add(this.pen);
    this.bookHolder = new THREE.Group();
    this.bookHolder.add(this.book);
    this.group.add(this.penHolder, this.bookHolder);
    this.malletHolder = new THREE.Group();
    this.malletHolder.add(this.mallet);
    sk.bones.pwR.add(this.malletHolder);
    {
      const n = new THREE.Vector3(-0.49, -0.34, 0.8).normalize();
      const g = new THREE.Vector3(DIM.paw[0] - DIM.wrist[0], DIM.paw[1] - DIM.wrist[1], DIM.paw[2] - DIM.wrist[2]).addScaledVector(n, 0.012);
      this.malletHolder.position.copy(g);
      this.malletHolder.rotation.set(Math.PI / 2 - 0.25, 0, 0.35);
      this.mallet.position.y = -0.012;
    }
    // grip points on each paw (bind space): the paw centre pushed toward the palm pad
    const grip = (s) => {
      const n = new THREE.Vector3(-s * 0.49, -0.34, 0.8).normalize();
      return new THREE.Vector3(s * DIM.paw[0], DIM.paw[1], DIM.paw[2]).addScaledVector(n, 0.014);
    };
    this.gripL = grip(-1);
    this.gripR = grip(1);
    this.bookQ = new THREE.Quaternion();
    this.penQ = new THREE.Quaternion();
    this.nightcap = new FloppyCap(this, { color: '#53657c', band: '#e9e0cd', pattern: 'flannel', pompom: '#ece3d0', furPompom: (c) => this.makePompom(c), length: 0.2, flop: 1 });
    this.group.add(this.nightcap.group);
    this.wardrobe = new Wardrobe(this);

    this.particles = new Particles();
    this.group.add(this.particles.mesh);

    // pickable proxies (invisible, never drawn, a few dozen triangles each): where a tap or a stroke lands.
    // Parts are named by his own left and right (his left paw is on the screen's right).
    const pm = new THREE.MeshBasicMaterial({ visible: false });
    const W = sk.world;
    const proxy = (part, bone, r, at, scale) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), pm);
      m.position.set(at[0] - W[bone][0], at[1] - W[bone][1], at[2] - W[bone][2]);
      if (scale) m.scale.set(scale[0], scale[1], scale[2]);
      m.userData.pick = { type: 'bear', part };
      m.name = `pick-${part}`;
      sk.bones[bone].add(m);
      return m;
    };
    this.pickProxies = [
      proxy('nose', 'head', 0.02, [0, DIM.nose[1], DIM.nose[2] + 0.004]),
      proxy('head', 'head', 0.105, [0, 0.338, 0.01], [0.92, 0.9, 1]),
      proxy('ear-r', 'earL', 0.036, [-0.08, 0.405, 0.02]),
      proxy('ear-l', 'earR', 0.036, [0.08, 0.405, 0.02]),
      proxy('tummy', 'belly', 0.07, [0, 0.12, 0.07], [1.05, 1, 0.75]),
      proxy('paw-r', 'pwL', 0.034, [-DIM.paw[0], DIM.paw[1], DIM.paw[2]]),
      proxy('paw-l', 'pwR', 0.034, [DIM.paw[0], DIM.paw[1], DIM.paw[2]]),
      proxy('foot-r', 'ftL', 0.042, [-DIM.foot[0], DIM.foot[1], DIM.foot[2]]),
      proxy('foot-l', 'ftR', 0.042, [DIM.foot[0], DIM.foot[1], DIM.foot[2]]),
      proxy('body', 'chest', 0.1, [0, 0.19, 0.01], [1.15, 1.1, 1]),
    ];

    // acting, touch and pastimes
    this.speechActor = new SpeechActor();
    this.listenActor = new ListenActor();
    this.feelSide = 1;
    this.vis = new Visemes();
    this.touchPlay = new TouchPlay();
    this.pastimes = new Pastimes(this);
    // he gets up and goes to his furniture now and then (bear/walk.js)
    this.walker = new Walker(this);
    this.lastInteract = 0;

    // --- animation state
    this.ch = {};
    this.chList = [];
    for (const [k, [v, kk, z]] of Object.entries(CHANNELS)) {
      const s = new Spring(v, kk, z);
      this.ch[k] = s;
      this.chList.push([k, s]);
    }
    this.T = { ...REST, gx: 0, gy: 0 };
    this.eyeX = new Spring(0, 1500, 0.95);
    this.eyeY = new Spring(0, 1500, 0.95);
    this.time = 0;
    this.mood = 'neutral';
    this.baseMood = 'neutral';
    this.energy = 0.85; // how lively he is at this hour of her day (energy.js): idle moments, breathing, pastimes
    this.moodUntil = Infinity;
    this.mode = 'idle';
    this.bedtime = false;
    this.actions = [];
    this.voiceLevel = 0;
    this.voiceBright = 0.5;
    this.voiceAt = -10;
    this.levelS = 0;
    this.brightS = 0.5;
    this.talkMix = 0;
    this.visFading = false;
    this.herVoiceLevel = 0;
    this.herVoiceAt = -10;
    this.herMic = 0;
    this.listenNod = null;
    this.nextListenNod = 2.5;
    this.lookFace = null; // [x, y] from lookAt(): tan(angle) / tan(30 deg), +x her right, +y down
    this.lookFaceT = -10;
    this.lookPtr = null; // [x, y] from lookAtPoint(): a pointer or a finger, wins over the face for 2 s
    this.lookPtrT = -10;
    this.glance = [0, 0];
    this.glanceCam = true;
    this.cam0 = [0, 0]; // yaw, pitch (rad) from his face to the camera, i.e. straight out of the screen
    this.cam = [0, 0]; // the same in gaze units
    this.fix = [0, 0]; // where the eyes are fixating (rad), see update()
    this.headAim = [0, 0];
    this.gazeShare = 0.8;
    this.crossS = 0;
    this.mouthArgs = { smile: 0, wide: 1, open: 0, tongue: 0, round: 0 };
    this.nextGlance = 1.5;
    this.micro = [0, 0];
    this.nextMicro = 0.5;
    this.blinkAt = -10;
    this.blinkDouble = false;
    this.nextBlink = 1.2;
    this.nextTwitch = 4;
    this.twitch = null;
    this.nextIdle = 9;
    this.shift = [0, 0, 0];
    this.nextShift = 5;
    this.breathPh = 0;
    this.zT = 0;
    this.dotT = 0;
    this.S = { spinning: false, clapHit: false, lastHit: 0, looking: false, lookOn: false, cam: this.cam, cross: 0, breathRate: 0, noBlink: false, onImpact: (k) => this.impact(k) };
    this.prevHead = new THREE.Vector3();
    this.lag = sk.list.map(() => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), init: false }));
    this.probes = this.makeProbes();
    this.tmpV = new THREE.Vector3();
    this.tmpV2 = new THREE.Vector3();
    this.tmpQ = new THREE.Quaternion();
    this.tmpE = new THREE.Euler();
    this.prevRootVy = 0;
    this.furOn = true;
    this.quality = 'high';
    this.setQuality(quality || stage?.quality || 'high');
    // settle into the pose without the first frame snapping
    this.update(1 / 60, 0, stage);
    this.buildMs = performance.now() - t0;
  }

  attach(stage) {
    this.stage = stage;
  }

  // ------------------------------------------------------------------------------------------------- API
  headAnchor() {
    return this.face;
  }

  setMood(mood, holdMs = 7000) {
    if (!MOODS[mood]) return;
    this.mood = mood;
    this.moodUntil = holdMs ? this.time + holdMs / 1000 : Infinity;
    if (mood === 'love') this.burst('heart', 3);
    if (mood === 'excited') this.burst('sparkle', 4);
    if (mood === 'surprised') {
      this.play('bounce');
      this.ch.earL.kick(-3);
      this.ch.earR.kick(-3);
    }
  }

  setBaseMood(mood) {
    if (MOODS[mood]) this.baseMood = mood;
  }

  // 0 (fast asleep) .. 1.1 (bright): slower and yawnier late at night, livelier in the late morning.
  setEnergy(e) {
    if (!Number.isFinite(+e)) return;
    this.energy = Math.min(1.1, Math.max(0.15, +e));
    this.pastimes.energy = this.energy;
  }

  setMode(mode) {
    if (mode === this.mode || !['idle', 'listening', 'thinking', 'building', 'sleepy'].includes(mode)) return;
    this.mode = mode;
    if (mode !== 'idle') this.interrupt();
    if (mode === 'listening') {
      this.ch.earL.kick(-2);
      this.ch.earR.kick(-2);
    }
  }

  act(name) {
    if (!ACTION_LEN[name]) return;
    this.interrupt();
    this.play(name);
    this.busyUntil = Math.max(this.busyUntil || 0, this.time + ACTION_LEN[name] + 0.4);
  }

  // The stage draws smoother frames while this is true: he is talking, or doing something she asked for.
  busy() {
    return this.time < (this.busyUntil || 0) || this.walker.busy();
  }

  // An action without counting as an interaction (his own idle moments).
  play(name) {
    this.actions = this.actions.filter((a) => a.name !== name);
    this.actions.push({ name, start: this.time, len: ACTION_LEN[name] });
    this.S.lastHit = 0;
    if (name === 'celebrate') this.burst('confetti', 26);
    if (name === 'hug') this.later(0.6, () => this.burst('heart', 5));
    if (name === 'heart') this.later(0.9, () => this.burst('heart', 4));
    if (name === 'clap') this.later(0.5, () => this.burst('sparkle', 5));
    if (name === 'dance') this.burst('note', 4);
    if (name === 'giggle') this.burst('sparkle', 3);
    if (name === 'think') this.burst('dot', 3);
  }

  later(sec, fn) {
    (this.timers ||= []).push({ at: this.time + sec, fn });
  }

  voice(level, bright = 0.5) {
    this.voiceLevel = clamp(level || 0, 0, 1);
    this.voiceBright = clamp(bright ?? 0.5, 0, 1);
    if (level > 0.04) {
      this.voiceAt = this.time;
      this.busyUntil = Math.max(this.busyUntil || 0, this.time + 0.6);
      this.interrupt();
    }
  }

  // Loudness of his voice in three bands (0..1 each, every frame while he speaks): low ~80-500 Hz,
  // mid ~500-2000 Hz, high ~2-6 kHz. Shapes the mouth (ah / ee / oo / closed) on top of voice().
  voiceBands(low, mid, high) {
    this.vis.set(low, mid, high, this.time);
    if (low + mid + high > 0.06) {
      this.voiceAt = this.time;
      this.visFading = true;
    }
  }

  // Streaming transcript of what he is saying; cues gestures timed to the words. cps: a whole piece at once, as
  // his voice starts saying it (typed chat): its gestures are spread at that pace.
  speech(text, { cps = 0 } = {}) {
    if (this.still || typeof text !== 'string') return;
    this.interrupt();
    this.speechActor.feed(text, this.time, cps);
  }

  // Streaming transcript of what SHE is saying (voice chat), or her typed message as he reads it: small
  // listening replies and a face that follows the feeling of it. names: the words of his name (Settings).
  herWords(text, names) {
    if (this.still || typeof text !== 'string') return;
    if (names) this.listenActor.setNames(names);
    if (Math.abs(this.listenActor.feeling(this.time)) < 0.05) this.feelSide = Math.random() < 0.5 ? -1 : 1;
    this.listenActor.feed(text, this.time);
  }

  // Her microphone level (0..1), every frame of a voice chat: attentive listening pose and occasional slow nods.
  herVoice(level) {
    const lv = clamp(+level || 0, 0, 1);
    this.herVoiceLevel = lv;
    if (lv > 0.025) this.herVoiceAt = this.time;
    if (!this.still) this.listenActor.level(lv, this.time);
  }

  // She started talking while he was speaking: he stops and gives her the floor, smoothly fading mouth weights.
  yieldTurn() {
    this.speechActor.clear();
    this.voiceLevel = 0;
    this.voiceAt = -10;
    this.vis.set(0, 0, 0, this.time);
    this.busyUntil = Math.max(this.busyUntil || 0, this.time + 0.5);
    if (!this.still) this.gesture('yieldT', { len: 1.0, arms: false });
  }

  // She has just sent a message: eyes back up to her, ears up, waiting for what comes next.
  expect() {
    this.lookPtrT = -10;
    if (!this.still) this.gesture('perk', { len: 1.1, arms: false });
  }

  // She is typing to him: he puts down what he was doing and watches the words appear (a screen point).
  typing(clientX, clientY) {
    this.lookAtPoint(clientX, clientY);
    if (this.time - (this.typedAt ?? -10) > 1) this.interrupt();
    this.typedAt = this.time;
  }

  // What he is doing on his own, or was until a moment ago: { kind, ago } (seconds), or null. The conversation
  // gets it, so he can say what she saw him doing ("I was just finishing my tea").
  doing() {
    const p = this.pastimes;
    const w = this.walker;
    if (p.name) return { kind: p.name, ago: 0 };
    if (w.doing) return { kind: w.doing, ago: 0 };
    // what he stopped doing most recently (a pastime, or a visit to his furniture)
    const pEnd = p.lastName && p.lastEndAt != null && p.lastRan > 4 ? p.lastEndAt : -Infinity;
    const wEnd = w.lastDoing && w.lastRan > 4 ? w.lastEnd : -Infinity;
    if (wEnd > pEnd && this.time - wEnd < 90) return { kind: w.lastDoing, ago: Math.round(this.time - wEnd) };
    if (pEnd > -Infinity && this.time - pEnd < 90) return { kind: p.lastName, ago: Math.round(this.time - pEnd) };
    return null;
  }

  // What he has finished doing since the last ask (a pastime, or a visit to his furniture), each once: the app
  // tells the server, so his own life moves on with what she saw (server/hisday.js). [{ kind, secs }]
  takeDone() {
    const out = [];
    const p = this.pastimes;
    const w = this.walker;
    this.told ||= new Set();
    const add = (kind, end, secs) => {
      const key = `${kind}@${Math.round(end * 10)}`;
      if (!kind || end == null || !(secs > 4) || this.told.has(key)) return;
      this.told.add(key);
      out.push({ kind, secs: Math.round(secs) });
    };
    add(p.lastName, p.lastEndAt, p.lastRan);
    add(w.lastDoing, w.lastEnd, w.lastRan);
    if (this.told.size > 200) this.told = new Set([...this.told].slice(-50));
    return out;
  }

  // Touch from touch.js. kind: tap | stroke | tickle | hold | release; part: head, nose, ear-l, ear-r, tummy,
  // paw-l, paw-r, foot-l, foot-r, body. info.dir: -1..1 where across his head a stroke is. Returns true if he
  // has a reaction of his own for it (then the app skips its generic poke).
  touch(kind, part, info = {}) {
    if (this.still) return false;
    const side = /-l$/.test(part) ? 1 : /-r$/.test(part) ? -1 : 0; // his left is +x
    const t = this.time;
    this.interrupt();
    this.touchAt = t;
    const tp = this.touchPlay;
    if (kind === 'stroke' && (part === 'head' || part.startsWith('ear'))) {
      tp.strokeMove(info.dir ?? side * 0.5, t);
      return true;
    }
    if (kind === 'tickle' || (kind === 'tap' && part === 'tummy')) {
      tp.tickleHit(kind === 'tickle' ? 0.45 : 0.3);
      return true;
    }
    if (kind === 'hold' && part.startsWith('paw')) {
      tp.holdStart(side);
      return true;
    }
    if (kind === 'release') {
      const held = tp.holdSide !== 0;
      tp.holdEnd();
      return held;
    }
    if (kind !== 'tap') return false;
    if (part === 'nose') {
      this.gesture('boop', { len: 1.6, side: Math.random() < 0.5 ? -1 : 1, arms: !this.armsBusy() });
      this.ch.earL.kick(-4);
      this.ch.earR.kick(-4);
      this.later(0.55, () => this.burst('sparkle', 3));
      return true;
    }
    if (part === 'head') return this.gesture('pat', { len: 1.1 }), true;
    if (part.startsWith('ear')) {
      (side < 0 ? this.ch.earL : this.ch.earR).kick(-6);
      (side < 0 ? this.ch.earFL : this.ch.earFR).kick(4);
      this.gesture('earflick', { len: 0.9, side });
      return true;
    }
    if (part.startsWith('foot')) return this.gesture('footkick', { len: 1.1, side }), true;
    if (part.startsWith('paw')) return this.gesture('pawtap', { len: 1.4, side }), true;
    return false;
  }

  // Start one of his own pastimes now (read, tea, window, doze, hum, knit, polish), or null to end it.
  pastime(name, seconds) {
    if (!name) return this.pastimes.stop(this.time, true);
    this.lastInteract = -1e9;
    return this.pastimes.start(name, this.time, seconds);
  }

  get pastimeNow() {
    return this.pastimes.name;
  }

  // On stage (the opening-night show, public/js/opening.js): at home on his rug, no pastimes, walks or idle
  // gestures of his own; the show directs him.
  setOnStage(on) {
    this.onStage = !!on;
    if (!on) return;
    this.walker.snapHome();
    this.pastimes.stop(this.time, true);
  }

  // Something happened (her voice, a touch, a new mode): whatever he was doing on his own ends gracefully.
  interrupt() {
    this.lastInteract = this.time;
    if (this.pastimes.name === 'doze') this.gesture('startle', { len: 0.9 });
    this.pastimes.stop(this.time, true);
  }

  // A gesture layered like an action (see bear/acting.js GESTURES).
  gesture(name, o = {}) {
    const fn = GESTURES[name];
    if (!fn) return;
    if (name === 'count') {
      const a = this.actions.find((x) => x.name === 'count');
      if (a) {
        const e = this.time - a.start;
        if (e - a.taps[a.taps.length - 1] > 0.45) a.taps.push(e);
        a.len = Math.max(a.len, e + 1.7);
        return;
      }
      if (o.extend) return;
    }
    for (let i = this.actions.length - 1; i >= 0; i--) if (this.actions[i].name === name) this.actions.splice(i, 1);
    this.actions.push({ name, fn, start: this.time, len: o.len || 1.5, side: o.side || (Math.random() < 0.5 ? -1 : 1), arms: o.arms ?? true, taps: [0], n: o.n || 1 });
  }

  // Is either arm already doing something (an action, a held hand, a pastime, a busy mode)?
  armsBusy() {
    if (this.mode === 'building' || this.mode === 'thinking' || this.mode === 'sleepy') return true;
    if (this.touchPlay.hold > 0.05 || this.touchPlay.tickle > 0.2 || this.pastimes.active) return true;
    for (const a of this.actions) if (!a.fn || ARM_GESTURES.has(a.name)) return true;
    return false;
  }

  get talking() {
    return this.time - this.voiceAt < 0.26;
  }

  // Eye contact. x, y = tan(angle) / tan(30 deg) of the direction from his face (on the screen) to her eyes:
  // +x her right, +y down, so +-1 is about 30 deg off straight out of the screen. Called ~13 times a second by
  // face tracking; each call holds for 4 s. lookAt(null): she is gone. Eyes go exactly there (atan), the head
  // follows about 40 %, smoothed; small changes glide, big ones are a quick saccade.
  lookAt(x, y) {
    if (x == null) {
      this.lookFace = null;
      return;
    }
    const f = (this.lookFace ||= [0, 0]);
    f[0] = clamp(+x || 0, -2, 2);
    f[1] = clamp(+y || 0, -2, 2);
    this.lookFaceT = this.time;
  }

  // Screen point (client pixels): a pointer or a finger. Wins over face tracking for 2 s.
  lookAtPoint(clientX, clientY) {
    const st = this.stage;
    if (!st?.project) return;
    const p = st.project(this.face.getWorldPosition(this.tmpV));
    const r = st.frameSpec?.rect || { width: innerWidth * 0.8, height: innerHeight * 0.45 };
    const q = (this.lookPtr ||= [0, 0]);
    q[0] = clamp((clientX - p.x) / (r.width * 0.9), -1, 1);
    q[1] = clamp((clientY - p.y) / (r.height * 0.7), -1, 1);
    this.lookPtrT = this.time;
  }

  // Where his face is on the page (client pixels), for aiming eye contact from a camera.
  faceScreenPoint() {
    const st = this.stage;
    if (!st?.project) return null;
    const p = st.project(this.face.getWorldPosition(this.tmpV));
    return { x: p.x, y: p.y };
  }

  // Direction from his face to the camera (straight out of the screen), in his own space.
  camAim() {
    const c = this.stage?.camera;
    if (!c) return;
    const v = this.group.worldToLocal(this.tmpV2.copy(c.position));
    v.y -= 0.335;
    v.z -= 0.09;
    this.cam0[0] = Math.atan2(v.x, v.z);
    this.cam0[1] = Math.atan2(-v.y, Math.hypot(v.x, v.z));
    this.cam[0] = this.cam0[0] / 0.72;
    this.cam[1] = this.cam0[1] / 0.42;
  }

  setBedtime(on) {
    this.bedtime = !!on;
    if (on) this.interrupt();
  }

  setOutfit(outfit) {
    this.wardrobe.set(outfit);
  }

  setFur(on) {
    this.furOn = !!on;
    this.applyFur();
  }

  setQuality(q) {
    if (!SHELLS.hasOwnProperty(q)) return;
    this.quality = q;
    this.applyFur();
    const small = q !== 'low';
    for (const o of [this.pen, this.book, this.mallet, this.specs, this.scarf?.bell, this.pads]) o?.traverse?.((m) => m.isMesh && (m.castShadow = small));
    this.wardrobe?.setQuality?.(q);
    this.pastimes?.setQuality(q);
  }

  applyFur() {
    const n = this.furOn ? SHELLS[this.quality] : 0;
    this.furShell.visible = n > 0;
    if (n > 0) {
      this.furShell.geometry.instanceCount = n;
      this.fu.uShells.value = n;
    }
    // without the pile, the base layer shows the full fibre colour (velvety plush, no specular shine)
    this.fu.uBare.value = n > 0 ? 0 : 1;
    this.furBase.material.roughness = n > 0 ? 0.78 : 0.95;
    this.furBase.material.specularIntensity = n > 0 ? 0.35 : 0.12;
    for (const p of this.pompoms || []) {
      p.shell.visible = n > 0;
      if (n > 0) p.shell.geometry.instanceCount = Math.max(4, Math.round(n * 0.7));
    }
  }

  burst(kind, n = 5) {
    this.particles.burst(kind, n);
  }

  impact(kind) {
    if (kind === 'hammer') {
      const p = this.bones.pwR.getWorldPosition(this.tmpV);
      this.group.worldToLocal(p);
      this.particles.burst('spark', 6, [p.x, p.y + 0.02, p.z + 0.03]);
      this.blinkAt = this.time;
    }
    if (kind === 'clap') this.blinkAt = this.time;
  }

  dispose() {
    this.wardrobe.dispose();
    this.pastimes.dispose();
    this.scarf.dispose();
    this.nightcap.dispose();
    this.particles.dispose();
    this.group.removeFromParent();
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) for (const m of [].concat(o.material)) {
        for (const k of ['map', 'normalMap']) m[k]?.dispose?.();
        m.dispose();
      }
    });
    this.fu.uStrands.value.dispose();
    this.skeleton.dispose();
  }

  // A fuzzy pompom: a small sphere with its own fur shells (sharing the body's fur shader).
  makePompom(color, radius = 0.0125, len = 0.0075) {
    const g = new THREE.SphereGeometry(radius, 16, 11);
    const n = g.attributes.position.count;
    const fa = new Float32Array(n * 4), fc = new Float32Array(n * 3), ft = new Float32Array(n * 3);
    const c = new THREE.Color(color);
    const nr = g.attributes.normal.array;
    for (let i = 0; i < n; i++) {
      fa.set([len, 2.4 * (0.0075 / len) ** 0.5, 0, 0.8], i * 4);
      fc.set([(Math.sin(i * 12.9) * 0.4), -0.3 * Math.max(0, nr[i * 3 + 1]), Math.cos(i * 7.3) * 0.4], i * 3);
      ft.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('furA', new THREE.BufferAttribute(fa, 4));
    g.setAttribute('furC', new THREE.BufferAttribute(fc, 3));
    g.setAttribute('furT', new THREE.BufferAttribute(ft, 3));
    const base = new THREE.Mesh(g, this.pomBaseMat ||= furMaterial(this.fu, { shell: false }));
    const shell = new THREE.Mesh(shellGeometry(g, 10), this.pomShellMat ||= furMaterial(this.fu, { shell: true }));
    shell.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius + len * 2);
    base.castShadow = true;
    shell.renderOrder = 1;
    const group = new THREE.Group();
    group.add(base, shell);
    const pom = { group, shell, dispose: () => (g.dispose(), shell.geometry.dispose(), (this.pompoms = this.pompoms.filter((x) => x !== pom))) };
    (this.pompoms ||= []).push(pom);
    this.applyFur?.();
    return pom;
  }

  // Probe points per bone (bind space) whose motion drives the fur's inertia.
  makeProbes() {
    const W = this.body.skel.world;
    const probe = {
      head: [0, 0.34, 0.03], earL: [-DIM.ear[0], DIM.ear[1] + 0.02, DIM.ear[2]], earR: [DIM.ear[0], DIM.ear[1] + 0.02, DIM.ear[2]],
      shL: [-DIM.elbow[0], DIM.elbow[1], DIM.elbow[2]], shR: DIM.elbow, elL: [-DIM.wrist[0], DIM.wrist[1], DIM.wrist[2]], elR: DIM.wrist,
      pwL: [-DIM.paw[0], DIM.paw[1], DIM.paw[2]], pwR: DIM.paw, spine: [0, 0.1, 0.02], chest: [0, 0.2, 0.02], belly: [0, 0.11, 0.07],
      legL: [-0.07, 0.05, 0.07], legR: [0.07, 0.05, 0.07], ftL: [-DIM.foot[0], DIM.foot[1], DIM.foot[2]], ftR: DIM.foot,
    };
    return this.body.skel.list.map((b) => {
      const p = probe[b.name] || probe.head;
      const w = W[b.name];
      // a bone-local offset (bind pose has no rotation)
      const src = probe[b.name] ? b : this.bones.head;
      const ws = W[src.name];
      return { bone: src, off: new THREE.Vector3(p[0] - ws[0], p[1] - ws[1], p[2] - ws[2]), own: !!probe[b.name], w };
    });
  }

  // ------------------------------------------------------------------------------------------------- frame
  // Hopping between her screens: he narrows into a thin column of light and is gone ('out'), or the same
  // backwards ('in'). The app draws the light itself.
  beam(dir = 'out', len = 0.75) {
    this.beaming = { dir, start: this.time, len };
    this.group.visible = true;
    this.busyUntil = Math.max(this.busyUntil || 0, this.time + len + 0.5);
  }

  update(dt, now, stage) {
    if (stage && !this.stage) this.stage = stage;
    dt = clamp(dt || 1 / 60, 1 / 240, 1 / 20);
    this.time += dt;
    const t = this.time;
    const T = this.T;
    const S = this.S;
    const still = this.still;

    if (this.beaming) {
      const b = this.beaming;
      const k = clamp((t - b.start) / b.len, 0, 1);
      const e = k * k * (3 - 2 * k);
      const a = b.dir === 'out' ? e : 1 - e; // 0: all of him, 1: a thin line of light
      this.group.scale.set(1 - 0.97 * a, 1 + 0.12 * a, 1 - 0.97 * a);
      if (k >= 1) {
        this.group.scale.set(1, 1, 1);
        this.group.visible = b.dir !== 'out';
        this.beaming = null;
      }
    }

    // timers
    if (this.timers?.length) {
      for (let i = this.timers.length - 1; i >= 0; i--) {
        if (t >= this.timers[i].at) {
          const fn = this.timers[i].fn;
          this.timers.splice(i, 1);
          fn();
        }
      }
    }

    // --- mood resolution
    if (t > this.moodUntil) {
      this.mood = this.baseMood;
      this.moodUntil = Infinity;
    }
    let mood = MOODS[this.mood] || MOODS.neutral;
    if (this.mode === 'sleepy') mood = MOODS.sleepy;
    else if (this.mode === 'building' && this.mood === 'neutral') mood = MOODS.focused;
    else if (this.mode === 'thinking' && this.mood === 'neutral') mood = MOODS.thinking;
    else if (this.bedtime && (this.mood === 'neutral' || this.mood === 'happy')) mood = MOODS.drowsy;

    // --- targets: rest + mood
    for (const k in REST) T[k] = REST[k];
    T.smile = mood.smile ?? 0.35;
    T.lidTL = T.lidTR = mood.lidT || 0;
    T.lidB = mood.lidB || 0;
    T.browY = mood.browY || 0;
    T.browTilt = mood.browTilt || 0;
    T.browAsym = mood.browAsym || 0;
    T.open = mood.open || 0;
    T.wide = mood.wide || 1;
    T.tongue = mood.tongue || 0;
    T.blush = mood.blush || 0.15;
    T.eye = mood.eye || 1;
    T.headRoll = -(mood.tilt || 0) * DEG;
    T.headPitch = (mood.nod || 0) * DEG * 0.8;
    const ears = (mood.ears || 0) * DEG;
    T.earL = ears * 1.3;
    T.earR = ears * 1.3;
    if (mood.wink) T.lidTR = 1;
    if (this.bedtime || this.mode === 'sleepy') T.cap = 1;

    // --- where to look: her face (lookAt), a pointer (lookAtPoint, wins for 2 s), else moods and glances
    this.camAim();
    const faceOn = !!this.lookFace && t - this.lookFaceT < 4;
    const lk = this.lookPtr && t - this.lookPtrT < (faceOn ? 2 : 4) ? 2 : faceOn ? 1 : 0;
    const looking = lk > 0;
    S.looking = looking;
    S.lookOn = looking;
    this.gazeShare = lk === 1 ? 0.4 : 0.8;
    if (lk === 1) {
      T.gx = (this.cam0[0] + Math.atan(this.lookFace[0] * TAN30)) / 0.72;
      T.gy = (this.cam0[1] + Math.atan(this.lookFace[1] * TAN30)) / 0.42;
    } else if (lk === 2) {
      T.gx = this.lookPtr[0];
      T.gy = this.lookPtr[1];
    } else if (mood.gaze) {
      T.gx = mood.gaze[0];
      T.gy = mood.gaze[1];
    } else {
      if (t > this.nextGlance && !still) {
        const r = Math.random();
        this.glanceCam = r < 0.45;
        this.glance = r < 0.6 ? [rnd(-0.35, 0.35), rnd(0.3, 0.6)] : [rnd(-0.8, 0.8), rnd(-0.45, 0.4)];
        this.nextGlance = t + rnd(1.3, 3.8);
      }
      T.gx = this.glanceCam ? this.cam[0] : this.glance[0];
      T.gy = this.glanceCam ? this.cam[1] + 0.05 : this.glance[1];
    }
    const micHot = !still && t - this.herVoiceAt < 0.45 && !this.talking && this.mode !== 'sleepy';
    const wasMic = this.herMic > 0.05;
    const micTarget = micHot ? clamp(this.herVoiceLevel * 2.2, 0.25, 1) : 0;
    this.herMic += (micTarget - this.herMic) * (1 - Math.exp(-dt / (micHot ? 0.09 : 0.32)));
    if (!wasMic && this.herMic > 0.05 && !still) {
      this.ch.earL.kick(-1.5);
      this.ch.earR.kick(-1.5);
    }
    const listening = !still && !this.talking && this.mode !== 'sleepy' && (this.mode === 'listening' || this.herMic > 0.02);
    if (micHot && t > this.nextListenNod && !this.actions.some((a) => a.name === 'mm')) {
      this.listenNod = { start: t, len: rnd(0.95, 1.35), amp: rnd(0.045, 0.075) };
      this.nextListenNod = t + rnd(3.2, 5.8);
    }
    S.listenNod = 0;
    if (this.listenNod) {
      const np = (t - this.listenNod.start) / this.listenNod.len;
      if (np >= 1 || this.talking || this.mode === 'sleepy') this.listenNod = null;
      else S.listenNod = this.listenNod.amp * Math.sin(Math.PI * smooth(np));
    }
    S.herMic = this.herMic;
    S.listening = listening;
    if (listening && !looking) {
      T.gx = this.cam[0];
      T.gy = this.cam[1] + 0.05;
    }

    // --- mode poses
    modePose(this.mode, t, T, S);
    if (this.mode === 'thinking' && !mood.gaze && !looking) {
      T.gx = 0.6;
      T.gy = -0.7;
    }
    // --- the feeling of what she just said, on his face (fades over ~10 s)
    const felt = this.listenActor.feeling(t);
    if (!still && Math.abs(felt) > 0.02) feelFace(T, felt, this.feelSide);
    if (this.mode === 'thinking' && Math.floor(t / 2.5) !== this.dotT) {
      this.dotT = Math.floor(t / 2.5);
      this.burst('dot', 3);
    }
    if (this.mode === 'sleepy' && Math.floor(t / 1.6) !== this.zT) {
      this.zT = Math.floor(t / 1.6);
      this.burst('z', 1);
    }

    // --- idle life: weight shifts, drift, small moments (smaller and slower when he is sleepy)
    const en = this.energy;
    const calm = (this.mode === 'sleepy' ? 0.5 : 1) * (0.72 + 0.28 * Math.min(1, en));
    if (t > this.nextShift) {
      this.shift = [rnd(-0.035, 0.035), rnd(-0.04, 0.04), rnd(-0.0025, 0.0025)];
      this.nextShift = t + rnd(6, 13);
    }
    T.spineRoll += this.shift[0] * calm + noise1(t * 0.23, 1) * 0.018;
    T.spineYaw += this.shift[1] * calm + noise1(t * 0.17, 2) * 0.03;
    T.rootX += this.shift[2] * calm;
    T.headRoll += noise1(t * 0.31, 3) * 0.035 * calm;
    T.headPitch += noise1(t * 0.27, 4) * 0.025 * calm;
    T.lRaise += noise1(t * 0.2, 5) * 0.03;
    T.rRaise += noise1(t * 0.2, 6) * 0.03;
    const busyTouch = this.touchPlay.active;
    if (this.pastimes.active || this.walker.active || busyTouch) this.nextIdle = Math.max(this.nextIdle, t + rnd(6, 12));
    if (!still && !this.onStage && this.mode === 'idle' && !this.talking && t > this.nextIdle && !this.actions.length) {
      this.nextIdle = t + rnd(9, 20) / (0.55 + 0.45 * Math.min(1, en));
      // sleepy: mostly yawns and slow nods; bright: peeks, giggles and the odd wave
      const pool = en < 0.5 ? ['yawn', 'nod', 'yawn', 'peek', 'shrug'] : en > 0.92 ? ['peek', 'giggle', 'nod', 'giggle', 'shrug', 'wave'] : null;
      // (in between: the first four mostly, a wave or a yawn now and then)
      const day = ['nod', 'peek', 'giggle', 'shrug', 'wave', 'yawn'];
      this.play(pool ? pool[Math.floor(Math.random() * pool.length)] : day[Math.floor(Math.random() * (Math.random() < 0.15 ? 6 : 4))]);
    }

    // --- his own pastimes (only when idle, quiet and left alone for a while)
    S.breathRate = 0;
    S.noBlink = false;
    S.cross = 0;
    let acting = false;
    for (const a of this.actions) if (!a.fn) acting = true;
    const free = !still && !this.onStage && this.mode === 'idle' && !this.bedtime && !this.talking && !busyTouch;
    const quiet = free && t - this.lastInteract > 20 && !acting;
    if (this.pastimes.cur?.name === 'window') this.windowDir();
    const walking = this.walker.active;
    this.pastimes.update(dt, t, T, S, !walking && (quiet || (this.pastimes.active && free)));
    if (this.pastimes.burst) this.burst(this.pastimes.burst, 1);
    // getting up and going to his furniture (never in the middle of a pastime; anything she does sends him home)
    this.walker.update(dt, t, T, S, quiet && !this.pastimes.active && this.stage?.roomVisible !== false, quiet);
    if (this.walker.burst) this.burst(this.walker.burst, 1);

    // --- touch: leaning into a stroke, squirming when tickled, holding her hand
    const tb = this.touchPlay.apply(dt, t, T, S, this.cam);
    if (tb) this.burst(tb, tb === 'heart' ? 3 : 2);

    // --- words: gestures cued by what he is saying
    this.speechActor.update(t, this.startGesture ||= (n, o) => this.gesture(n, o), this.armsBusyFn ||= () => this.armsBusy(), this.talking);
    // --- her words and voice: listening replies (only while he listens)
    this.listenActor.update(t, this.startGesture, this.mode === 'listening' && !this.talking && !still);

    if (this.debugPose) Object.assign(T, this.debugPose); // lab-only pose override for tuning
    // --- actions
    for (let i = this.actions.length - 1; i >= 0; i--) if (t - this.actions[i].start >= this.actions[i].len) this.actions.splice(i, 1);
    S.spinning = false;
    for (const a of this.actions) {
      const e = t - a.start;
      (a.fn || CHOREO[a.name])?.(e / a.len, e, T, S, a);
    }
    if (!S.spinning && Math.abs(this.ch.rootYaw.x) > Math.PI) {
      const k = Math.round(this.ch.rootYaw.x / (Math.PI * 2)) * Math.PI * 2;
      this.ch.rootYaw.x -= k;
    }

    // --- voice: jaw from loudness, mouth width from brightness; smoothed and crossfaded on barge-in
    const talking = this.talking;
    const lv = talking ? clamp(this.voiceLevel * 1.5, 0, 1) : 0;
    const att = lv > this.levelS ? 1 - Math.exp(-dt / 0.035) : 1 - Math.exp(-dt / 0.09);
    this.levelS += (lv - this.levelS) * att;
    this.brightS += ((talking ? this.voiceBright : 0.5) - this.brightS) * (1 - Math.exp(-dt / 0.12));
    this.talkMix += ((talking ? 1 : 0) - this.talkMix) * (1 - Math.exp(-dt / (talking ? 0.035 : 0.085)));
    if (talking || this.talkMix > 0.005 || this.levelS > 0.005) {
      const mix = this.talkMix;
      const floor = clamp(this.levelS * 6, 0, 1);
      if (this.vis.fresh(t) || this.visFading) {
        // mouth shapes from the voice's spectrum: ah (open), ee (wide, a little smile), oo (round), closed
        const v = this.vis;
        v.step(dt, this.levelS);
        T.open = Math.max(T.open, (0.03 * floor + v.open * 0.85) * mix);
        T.wide = lerp(T.wide, v.wide, mix * smooth(Math.max(this.levelS * 4, mix * 0.6)));
        T.round = Math.max(T.round, v.round * mix);
        T.smile += v.smile * mix;
      } else {
        T.open = Math.max(T.open, (0.05 * floor + this.levelS * 0.72) * mix);
        T.wide = lerp(T.wide, 0.82 + this.brightS * 0.5, mix * smooth(Math.max(this.levelS * 4, mix * 0.6)));
      }
      T.headPitch += (this.levelS * 0.05 - 0.01 * floor) * mix;
      T.headRoll += Math.sin(t * 2.1) * 0.025 * mix;
      T.browY += this.levelS * 0.3 * mix;
    } else {
      this.visFading = false;
    }

    // --- eyes: open wider for surprise
    if (T.eye > 1) {
      const k = (T.eye - 1) * 2.2;
      T.lidTL -= k;
      T.lidTR -= k;
    }
    // breathing: a slow, slightly asymmetric cycle (faster when excited, deep and slow asleep)
    const rate = S.breathRate || (this.mode === 'sleepy' ? 0.17 : this.mood === 'excited' ? 0.42 : this.bedtime ? 0.2 : 0.22 + 0.055 * Math.min(1, this.energy));
    this.breathPh += dt * rate * Math.PI * 2;
    const br = Math.pow(0.5 - 0.5 * Math.cos(this.breathPh), 1.3);
    const deep = this.mode === 'sleepy' ? 1.6 : 1;
    T.chestY += br * 0.0013 * deep;
    T.spinePitch += -br * 0.012 * deep;
    T.headPitch += -br * 0.012 * deep;
    T.lRaise += br * 0.012;
    T.rRaise += br * 0.012;

    // --- gaze: the eyes hold a fixation point that jumps (a saccade) for big changes and glides (pursuit) for
    // small ones, so a 13 Hz stream from face tracking or a pointer never jitters. The head follows a smoothed
    // share (about 40 % for eye contact, more for glances), the torso a little of that.
    const fx = this.fix;
    const gdx = T.gx * 0.72 - fx[0], gdy = T.gy * 0.42 - fx[1];
    if (gdx * gdx + gdy * gdy > 0.0036) {
      fx[0] += gdx;
      fx[1] += gdy;
    } else {
      const kf = 1 - Math.exp(-dt / 0.2);
      fx[0] += gdx * kf;
      fx[1] += gdy * kf;
    }
    if (t > this.nextMicro) {
      this.micro[0] = still ? 0 : rnd(-0.015, 0.015);
      this.micro[1] = still ? 0 : rnd(-0.012, 0.012);
      this.nextMicro = t + rnd(0.4, 1.3);
    }
    const ax = fx[0] + this.micro[0], ay = fx[1] + this.micro[1];
    const ha = this.headAim;
    const kh = 1 - Math.exp(-dt / 0.22);
    ha[0] += (fx[0] * this.gazeShare - ha[0]) * kh;
    ha[1] += (fx[1] * this.gazeShare - ha[1]) * kh;
    T.headYaw += ha[0] * 0.775;
    T.headPitch += ha[1] * 0.625;
    T.spineYaw += ha[0] * 0.225;

    // --- springs
    for (const [k, s] of this.chList) {
      s.t = T[k];
      s.step(dt);
    }
    const C = this.ch;

    // eyes compensate for where the head is right now (vestibulo-ocular reflex)
    const headYawNow = C.headYaw.x + C.spineYaw.x;
    const headPitchNow = C.headPitch.x + C.spinePitch.x * 0.5;
    const ex = clamp(ax - headYawNow, -0.6, 0.6), ey = clamp(ay - headPitchNow, -0.42, 0.45);
    if (Math.abs(ex - this.eyeX.t) > 0.25 && !still && Math.random() < 0.5 && t - this.blinkAt > 0.6) this.blinkAt = t; // blink with a big saccade
    this.eyeX.t = ex;
    this.eyeY.t = ey;
    this.eyeX.step(dt);
    this.eyeY.step(dt);

    // --- blinks (close fast, open slower; sometimes twice)
    if (!still && !S.noBlink && t > this.nextBlink) {
      this.blinkAt = t;
      this.blinkDouble = Math.random() < 0.15;
      this.nextBlink = t + rnd(2.4, 5.8) * (this.mode === 'sleepy' ? 1.6 : 1);
    }
    const bt = t - this.blinkAt;
    const slow = this.mode === 'sleepy' || this.bedtime ? 1.6 : 1;
    let blink = blinkCurve(bt / slow);
    if (this.blinkDouble && bt > 0.24 * slow) blink = Math.max(blink, blinkCurve((bt - 0.24 * slow) / slow));

    // --- ear twitches
    if (!still && t > this.nextTwitch) {
      this.twitch = { side: Math.random() < 0.5 ? 'L' : 'R', at: t };
      this.nextTwitch = t + rnd(5, 12);
    }
    if (this.twitch && t - this.twitch.at < 0.05) (this.twitch.side === 'L' ? C.earL : C.earR).kick(-4);

    this.crossS += (S.cross - this.crossS) * (1 - Math.exp(-dt / 0.08));
    this.pose(dt, blink);
    this.secondary(dt);
  }

  // Where the window is, from his face (bear space), for gazing out of it. The room's window when the room is
  // showing, otherwise a guess over his right shoulder.
  windowDir() {
    const st = this.stage;
    const room = st?.items?.find?.((i) => i.kind === 'room');
    const a = st?.roomVisible !== false && room?.windowAnchor?.();
    const w = this.pastimes.win;
    if (a?.getWorldPosition) {
      this.group.worldToLocal(a.getWorldPosition(w));
      w.y -= 0.335;
      w.z -= 0.09;
    } else w.set(-1, 0.3, 0.35);
  }

  // Channels -> bones.
  pose(dt, blink) {
    const C = this.ch;
    const B = this.bones;
    const e = this.tmpE;
    // root: bounce, sway, spin, squash about the seat
    B.root.position.set(C.rootX.x, Math.max(-0.006, C.rootY.x), C.rootZ.x);
    B.root.rotation.set(C.rootPitch.x, C.rootYaw.x, C.rootRoll.x, 'YXZ');
    const sq = clamp(C.squash.x, 0.8, 1.2);
    const sx = 1 / Math.sqrt(sq);
    B.root.scale.set(sx, sq, sx);
    // spine and chest share the lean
    B.spine.rotation.set(C.spinePitch.x * 0.45, C.spineYaw.x * 0.45, C.spineRoll.x * 0.45, 'YXZ');
    B.chest.rotation.set(C.spinePitch.x * 0.55, C.spineYaw.x * 0.55, C.spineRoll.x * 0.55, 'YXZ');
    B.chest.position.y = 0.178 - 0.095 + C.chestY.x;
    const breath = C.chestY.x / 0.0013;
    B.belly.scale.setScalar(1 + clamp(breath, -1, 2.5) * 0.018);
    // head
    B.head.rotation.set(C.headPitch.x, C.headYaw.x, C.headRoll.x, 'YXZ');
    // jaw: the mouth opening is the jaw dropping
    const open = clamp(C.open.x, 0, 1);
    B.jaw.rotation.x = open * 0.2;
    // eyes
    const es = clamp(lerp(1, C.eye.x, 0.35), 0.94, 1.08);
    for (const [eb, s] of [[B.eyeL, -1], [B.eyeR, 1]]) {
      eb.rotation.set(this.eyeY.x, this.eyeX.x - s * (0.015 + this.crossS * 0.3), 0, 'YXZ');
      eb.scale.setScalar(es);
    }
    // lids: closure 0..1 plus the blink; upper lids ride with the gaze
    const gl = clamp(this.eyeY.x * 0.55, -0.15, 0.3);
    const lt = (v) => clamp(Math.max(v, blink) + gl * (1 - blink), -0.35, 1);
    const up = (c) => -0.86 + c * 1.81; // 0 open, 1 the upper lid meets the lower one
    B.lidUL.rotation.x = up(lt(C.lidTL.x));
    B.lidUR.rotation.x = up(lt(C.lidTR.x));
    const lb = clamp(C.lidB.x + blink * 0.15 - Math.min(0, this.eyeY.x) * 0.2, 0, 1);
    B.lidLL.rotation.x = B.lidLR.rotation.x = 0.62 - lb * 1.02;
    // brows: raise, worry tilt, asymmetry; they dip a touch in a blink
    const by = C.browY.x * 0.0032 - blink * 0.0006;
    const tilt = C.browTilt.x * 0.22;
    const asym = C.browAsym.x * 0.0022;
    B.browL.position.y = DIM.browY - this.body.skel.world.head[1] + by + asym;
    B.browR.position.y = DIM.browY - this.body.skel.world.head[1] + by - asym;
    B.browL.rotation.z = -tilt;
    B.browR.rotation.z = tilt;
    // ears: droop/flap about the forward axis, fold about the side axis
    // hats and earmuffs can press the ears down/back or tuck them away
    const we = this.wardrobe.ear;
    B.earL.rotation.set(-(C.earFL.x + we.fold), 0, C.earL.x + we.droop, 'XYZ');
    B.earR.rotation.set(-(C.earFR.x + we.fold), 0, -(C.earR.x + we.droop), 'XYZ');
    B.earL.scale.setScalar(we.scale);
    B.earR.scale.setScalar(we.scale);
    // arms
    this.armPose(B.shL, B.elL, B.pwL, -1, 'l');
    this.armPose(B.shR, B.elR, B.pwR, 1, 'r');
    B.shL.position.y = DIM.shoulder[1] - 0.178 + C.shrug.x;
    B.shR.position.y = DIM.shoulder[1] - 0.178 + C.shrug.x;
    // legs
    B.legL.rotation.set(-C.lLift.x, -C.lSplay.x, 0);
    B.legR.rotation.set(-C.rLift.x, C.rSplay.x, 0);
    this.legY0 ??= B.legL.position.y;
    B.legL.position.y = this.legY0 + C.lHike.x;
    B.legR.position.y = this.legY0 + C.rHike.x;
    B.ftL.rotation.x = -C.lFoot.x;
    B.ftR.rotation.x = -C.rFoot.x;
    // blush lives in the fur shader
    this.blush = clamp(C.blush.x, 0, 1);
  }

  armPose(sh, el, pw, s, p) {
    const C = this.ch;
    sh.rotation.set(-C[p + 'Fwd'].x, -s * C[p + 'Twist'].x, s * C[p + 'Raise'].x, 'XZY');
    el.rotation.set(-C[p + 'Elb'].x, 0, s * C[p + 'ElbS'].x, 'XZY');
    pw.rotation.set(-C[p + 'WrP'].x, 0, s * C[p + 'WrR'].x, 'XZY');
  }

  // Ears, fur inertia, scarf, cap, props, mouth, particles.
  secondary(dt) {
    const C = this.ch;
    const t = this.time;
    this.group.updateMatrixWorld(true);
    this.posed.begin();
    // ears react to the head's angular velocity and to bounces
    C.earL.kick(C.headRoll.v * -1.6 + C.headYaw.v * 0.5);
    C.earR.kick(C.headRoll.v * 1.6 + C.headYaw.v * 0.5);
    const ay = (C.rootY.v - this.prevRootVy) / dt;
    this.prevRootVy = C.rootY.v;
    C.earFL.kick(clamp(ay, -60, 60) * 0.004 + C.headPitch.v * 0.9);
    C.earFR.kick(clamp(ay, -60, 60) * 0.004 + C.headPitch.v * 0.9);

    // fur inertia: each bone's probe point is chased by a soft spring; the lag bends the strands
    const inv = this.posed.inv;
    const L = this.fu.uLag.value;
    const list = this.body.skel.list;
    for (let i = 0; i < list.length; i++) {
      const pr = this.probes[i];
      const lg = this.lag[i];
      const p = this.tmpV.copy(pr.off).applyMatrix4(pr.bone.matrixWorld).applyMatrix4(inv);
      if (!lg.init) {
        lg.p.copy(p);
        lg.init = true;
      }
      // spring step (k 260, z 0.45)
      const k = 260, z = 0.45, c = 2 * z * Math.sqrt(k);
      lg.v.x += (k * (p.x - lg.p.x) - c * lg.v.x) * dt;
      lg.v.y += (k * (p.y - lg.p.y) - c * lg.v.y) * dt;
      lg.v.z += (k * (p.z - lg.p.z) - c * lg.v.z) * dt;
      lg.p.addScaledVector(lg.v, dt);
      const d = L[i].copy(lg.p).sub(p).multiplyScalar(1.4);
      const m = d.length();
      if (m > 0.004) d.multiplyScalar(0.004 / m);
    }
    // the blush rides on the shader's fur tint (see fur.js uBlush if present)
    if (this.fu.uBlush) this.fu.uBlush.value = this.blush;

    // props
    const sc = this.scarf;
    const neckWorn = this.wardrobe.neck;
    sc.setVisible(!neckWorn);
    if (!neckWorn) sc.update(dt, this.posed);
    const capOn = clamp(C.cap.x, 0, 1.2);
    this.nightcap.update(dt, this.posed, smooth(capOn));
    const sp = clamp(C.spec.x, 0, 1.3);
    this.specs.visible = sp > 0.02;
    if (this.specs.visible) {
      // pushed up on the forehead when off; slides down onto the muzzle
      const inner = this.specs.userData.inner;
      const u = smooth(sp);
      this.specs.position.set(0, (1 - u) * 0.045, (1 - u) * -0.012);
      this.specs.rotation.x = -(1 - u) * 0.5;
      this.specs.scale.setScalar(0.6 + 0.4 * Math.min(1, sp));
      inner.visible = true;
    }
    showScaled(this.penHolder, C.pen.x);
    showScaled(this.bookHolder, C.book.x);
    showScaled(this.malletHolder, C.mallet.x);
    if (this.bookHolder.visible || this.penHolder.visible) this.placeBookAndPen(dt);
    this.pastimes.place(this.posed);
    this.wardrobe.update(dt, this.posed, capOn);

    // mouth geometry
    const ma = this.mouthArgs;
    ma.smile = C.smile.x;
    ma.wide = C.wide.x;
    ma.open = clamp(C.open.x, 0, 1);
    ma.tongue = C.tongue.x;
    ma.round = clamp(C.round.x, 0, 1);
    this.mouth.update(ma);
    const mu = this.fu.uMouth.value;
    mu.x = ma.open;
    mu.y = 0.0118 * clamp(C.wide.x, 0.6, 1.4) * (1 - 0.28 * ma.round) + 0.0025;

    // contact shadow follows the bounce
    const lift = Math.max(0, C.rootY.x);
    const k2 = 1 - clamp(lift / 0.06, 0, 0.6);
    this.contact.scale.setScalar(0.85 + 0.15 * k2);
    this.contact.material.opacity = 0.5 * k2 * this.walker.floorShadow();
    this.contact.position.x = C.rootX.x;

    this.particles.update(dt, this.stage?.camera, this.group);
  }
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion(), _m4 = new THREE.Matrix4();

Bear3D.prototype.placeBookAndPen = function (dt = 0) {
  const P = this.posed;
  // book: resting in the left paw, its face tilted up toward his eyes, leaning with his chest
  const pl = _a.copy(this.gripL).applyMatrix4(P.get('pwL'));
  const eyes = _b.set(0, 0.34, 0.06).applyMatrix4(P.get('head'));
  const bk = this.bookHolder;
  bk.position.copy(pl).add(_c.set(0.026, 0.004, 0.004));
  const face = _c.copy(eyes).sub(bk.position).normalize().add(_b.set(0, 0.35, 0.75)).normalize();
  this.bookQ.setFromUnitVectors(_up, face);
  // keep the spine edge on his left: twist about the face normal toward his chest's yaw
  _q.setFromAxisAngle(face, -0.25 + this.ch.spineYaw.x * 0.5);
  bk.quaternion.copy(_q).multiply(this.bookQ);
  bk.updateMatrix();
  // pen: always in the right paw. While he writes, the nib follows the line he is writing and lays down ink;
  // when his paw lifts (reading it back, pen to his chin) the pen goes with it, pointing at the page.
  const ink = this.book.userData.ink;
  const writing = this.mode === 'building' && this.ch.pen.x > 0.9;
  // his place in the text only moves on while his paw is down at the page (not while he reads it back)
  if (writing && (!this.penState || this.penState.len < 0.06)) this.inkT = (this.inkT || 0) + dt;
  const w = inkPath(this.inkT || 0);
  this.S.inkAlong = writing ? w.along : null; // the writing arm follows the line across the page (motion.js)
  if (ink && writing && w.page !== this.inkPage) {
    if (this.inkPage !== undefined) ink.clear();
    this.inkPage = w.page;
  }
  // the nib's target on (or just above) the page, in the bear's space
  const lift = w.down ? 0 : 0.0035;
  const target = _b.set(w.x, (ink?.surface || 0.0062) + lift, w.z).applyMatrix4(bk.matrix);
  const pr = _a.copy(this.gripR).applyMatrix4(P.get('pwR'));
  const reach = 0.05;
  const toPage = _c.copy(target).sub(pr);
  const len = toPage.length();
  const nib = _d.copy(pr).addScaledVector(toPage, Math.min(1, reach / Math.max(len, 1e-6)));
  const axis = _c.copy(pr).sub(nib).normalize();
  axis.x += 0.35;
  axis.z -= 0.15;
  axis.normalize();
  this.penQ.setFromUnitVectors(_up, axis);
  const pn = this.penHolder;
  pn.quaternion.copy(this.penQ);
  // the nib tip is 0.0426 below the pen's centre
  pn.position.copy(nib).addScaledVector(axis, 0.0426);
  if (!ink) return;
  const touching = writing && w.down && len <= reach + 0.003;
  this.penState = { len, down: w.down, touching, x: w.x, z: w.z };
  if (touching) ink.to(w.x, w.z);
  else ink.lift();
  ink.flush();
};

// blink closure over time (seconds): close in 70 ms, hold, open over 130 ms
function blinkCurve(x) {
  if (x < 0 || x > 0.24) return 0;
  if (x < 0.07) return smooth(x / 0.07);
  if (x < 0.1) return 1;
  return 1 - smooth((x - 0.1) / 0.14);
}

function showScaled(h, v) {
  const u = clamp(v, 0, 1.2);
  h.visible = u > 0.02;
  if (h.visible) h.scale.setScalar(Math.max(0.001, Math.min(1.1, u)));
}

// Attach a prop to a paw bone with an adjustable grip (inner transform), converting from bear space.
function holder(bone, obj, boneWorld) {
  const h = new THREE.Group();
  h.add(obj);
  bone.add(h);
  h.userData.boneWorld = boneWorld;
  return h;
}
