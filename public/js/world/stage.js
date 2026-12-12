// The 3D stage: one WebGL canvas behind the interface that renders the room and the bear together.
// It owns the renderer, camera, image-based lighting, post-processing, the frame loop, quality tiers and
// picking. The bear (bear3d.js) and the room (room3d.js) are "items": { group, update(dt, now), setQuality? }.
//
// World units are metres. The floor is y = 0 and the bear sits at the origin facing +Z (toward the camera).
import * as THREE from '../../vendor/three/three.module.js';
import { RoomEnvironment } from '../../vendor/three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from '../../vendor/three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from '../../vendor/three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../../vendor/three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../../vendor/three/addons/postprocessing/OutputPass.js';

export { THREE };

export function webglOK() {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch {
    return false;
  }
}

// Quality tiers. The full-screen bloom pass is off in every tier: it cost about 15 ms of GPU time a frame (two
// thirds of the whole frame on an M4 Pro at 1512x900@2) for a faint halo the room's own glow cards already
// draw. maxMP caps the drawing buffer (megapixels) so a large retina window does not render 5+ MP a frame.
// high: up to 2x, soft shadows, full fur.  medium: up to 1.5x, fewer fur shells.  low: 1x, no shadows.
export const QUALITY = {
  high: { dpr: 2, maxMP: 3.2, bloom: false, shadows: true, shadowSize: 2048 },
  medium: { dpr: 1.5, maxMP: 2.0, bloom: false, shadows: true, shadowSize: 1024 },
  low: { dpr: 1, maxMP: 1.2, bloom: false, shadows: false, shadowSize: 512 },
};

// Frames per second. He breathes and the room drifts slowly, so when nothing is happening 30 frames a second
// look the same as 120 (a ProMotion screen's rate) at a quarter of the work; while he talks, moves, or she
// touches or scrolls, frames go back up for smoothness. Less when the window is in the background or the
// computer is on battery.
const FPS = {
  plugged: { active: 60, calm: 30, away: 20 },
  battery: { active: 40, calm: 24, away: 12 },
};

export class Stage {
  constructor(canvas, { quality = 'auto', fovV = 34 } = {}) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoftShadowMap is gone in r187; lights soften with shadow.radius
    this.renderer.setClearColor(0x000000, 0);

    this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(fovV, 1, 0.02, 60);
    // Looking slightly down at the bear, from a little above his eye line: the toy's-eye view of the room.
    this.viewDir = new THREE.Vector3(0, -0.16, -1).normalize();
    this._look = new THREE.Vector3();

    // A soft studio rig for when there is no room around him (lab pages, wardrobe pictures, the corner bear).
    this.studio = new THREE.Group();
    this.studio.name = 'studio';
    const hemi = new THREE.HemisphereLight(0xfff1e0, 0x5a4636, 0.9);
    const key = new THREE.DirectionalLight(0xffe2c0, 2.4);
    key.position.set(-1.2, 2.2, 1.8);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = key.shadow.camera.bottom = -0.6;
    key.shadow.camera.right = key.shadow.camera.top = 0.6;
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 6;
    key.shadow.radius = 6;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.01;
    const rim = new THREE.DirectionalLight(0xcfe0ff, 1.6);
    rim.position.set(1.4, 1.6, -1.6);
    const fill = new THREE.DirectionalLight(0xffd6b0, 0.5);
    fill.position.set(1.6, 0.6, 1.2);
    this.studio.add(hemi, key, key.target, rim, fill);
    this.scene.add(this.studio);

    this.items = [];
    this.roomVisible = true;
    this.frameSpec = { rect: null, center: new THREE.Vector3(0, 0.23, 0), height: 0.5 };
    this.raycaster = new THREE.Raycaster();
    this.clock = { last: performance.now(), t0: performance.now() };
    this.fpsWin = [];
    this.wakeUntil = 0;
    this.lastDraw = 0;
    this.onBattery = false;
    this.paused = false;
    navigator.getBattery?.()
      .then((bat) => {
        const upd = () => (this.onBattery = !bat.charging);
        upd();
        bat.addEventListener('chargingchange', upd);
      })
      .catch(() => {});
    // anything she does on the page makes the next couple of seconds smooth
    const poke = () => this.wake(2500);
    for (const ev of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchstart']) addEventListener(ev, poke, { passive: true });
    this.auto = quality === 'auto';
    this.setQuality(this.auto ? (matchMedia('(pointer: coarse)').matches ? 'medium' : 'high') : quality, true);
    this.running = false;
    this.loop = this.loop.bind(this);
    this.onResize = () => this.resize();
    addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', () => (document.hidden ? this.stop() : this.start()));
    this.resize();
  }

  setQuality(q, initial = false) {
    if (!QUALITY[q] || (q === this.quality && !initial)) return;
    this.quality = q;
    const Q = QUALITY[q];
    this.renderer.shadowMap.enabled = Q.shadows;
    this.buildComposer();
    for (const it of this.items) it.setQuality?.(q);
    this.scene.traverse((o) => {
      if (o.material) o.material.needsUpdate = true;
    });
    this.resize();
  }

  buildComposer() {
    this.composer?.dispose?.();
    this.composer = null;
    if (!QUALITY[this.quality].bloom) return;
    const size = this.renderer.getSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(Math.max(1, size.x / 2), Math.max(1, size.y / 2)), 0.22, 0.4, 1.6);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }

  // item: { group: THREE.Object3D, update(dt, nowMs, stage), setQuality?(q), attach?(stage), kind?: 'room'|'bear' }
  add(item) {
    this.items.push(item);
    if (item.group) this.scene.add(item.group);
    item.attach?.(this);
    item.setQuality?.(this.quality);
    if (item.kind === 'room') this.setRoomVisible(this.roomVisible);
    return item;
  }

  remove(item) {
    this.items = this.items.filter((x) => x !== item);
    if (item.group) this.scene.remove(item.group);
  }

  // With the room showing, its own lights take over from the studio rig.
  setRoomVisible(on) {
    this.roomVisible = on;
    const room = this.items.find((i) => i.kind === 'room');
    if (room?.group) room.group.visible = on;
    this.studio.visible = !on || !room;
  }

  // Place the bear on screen: `rect` is a client-pixel box (e.g. #bearBox's bounding rect) that his body
  // (center/height in world units) should fill. The camera keeps its angle; distance sets the size and a
  // view offset slides him into place, so the room around him stays in true perspective.
  frame({ rect, center, height } = {}) {
    if (rect) this.frameSpec.rect = rect;
    if (center) this.frameSpec.center.copy(center);
    if (height) this.frameSpec.height = height;
    this.applyFrame();
  }

  applyFrame() {
    const W = this.size?.x || innerWidth;
    const H = this.size?.y || innerHeight;
    const r = this.frameSpec.rect || { left: W * 0.1, top: H * 0.3, width: W * 0.8, height: H * 0.45 };
    const cam = this.camera;
    cam.aspect = W / H;
    const fov0 = (this.baseFov ??= cam.fov);
    const t0 = Math.tan(THREE.MathUtils.degToRad(fov0 / 2));
    const k = Math.max(0.05, r.height / H);
    const D = this.frameSpec.height / (2 * t0 * k);
    cam.position.copy(this.frameSpec.center).addScaledVector(this.viewDir, -D);
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    let ox = W / 2 - cx;
    let oy = H / 2 - cy;
    // A close look at something (see focusOn): the camera stays where it is and turns and zooms like a lens,
    // so nothing in the room can come between, and the bear stays where he sits.
    const f = this.focusSpec;
    const a = f ? Math.min(1, Math.max(0, f.amount)) : 0;
    if (a > 0.0005) {
      // (and it rises a little, to look at it from just above, over anything hanging in front of it)
      if (f.rise) cam.position.y += Math.max(0, f.point.y + f.rise - cam.position.y) * a;
      cam.lookAt(this._look.copy(this.frameSpec.center).lerp(f.point, a));
      const tF = f.size / (2 * Math.max(0.05, cam.position.distanceTo(f.point)));
      cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(t0 ** (1 - a) * tF ** a));
      ox *= 1 - a;
      oy *= 1 - a;
    } else {
      cam.lookAt(this.frameSpec.center);
      cam.fov = fov0;
    }
    cam.setViewOffset(W, H, ox, oy, W, H);
    cam.updateProjectionMatrix();
  }

  // Look closely at a point in the room: `size` (world units) of it fills the screen's height at amount 1;
  // amount 0..1 eases between the usual view and that; `rise` lifts the camera to that far above the point
  // (if it is lower). focusOn(null) goes back to the usual view.
  focusOn(spec) {
    this.focusSpec = spec && spec.amount > 0 ? { point: spec.point.clone(), size: spec.size || 0.3, amount: spec.amount, rise: spec.rise || 0 } : null;
    this.applyFrame();
    this.wake(400);
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const W = Math.max(1, Math.round(r.width || innerWidth));
    const H = Math.max(1, Math.round(r.height || innerHeight));
    this.size = new THREE.Vector2(W, H);
    const Q = QUALITY[this.quality];
    const budget = Math.sqrt((Q.maxMP * 1e6) / (W * H));
    const ratio = Math.max(0.75, Math.min(devicePixelRatio || 1, Q.dpr, budget));
    if (Math.abs(this.renderer.getPixelRatio() - ratio) > 0.01) this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(W, H, false);
    this.composer?.setSize(W, H);
    this.bloom?.resolution.set(W / 2, H / 2);
    this.applyFrame();
  }

  // World point -> client pixels.
  project(v) {
    const p = v.clone().project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height, behind: p.z > 1 };
  }

  // Client pixels -> the nearest object carrying userData.pick (walks up the parents). Returns its pick data.
  // Only pickable things are ray-tested (never the fur, which would be slow), nearest hit wins.
  pick(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const roots = [];
    this.scene.traverseVisible((o) => {
      if (o.userData?.pick) roots.push(o);
    });
    const hits = this.raycaster.intersectObjects(roots, true);
    for (const h of hits) {
      if (!isVisible(h.object)) continue;
      let o = h.object;
      while (o && !o.userData?.pick) o = o.parent;
      if (o) return { ...o.userData.pick, object: o, point: h.point };
    }
    return null;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.clock.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  // Smooth frames for the next `ms` (a touch, a word, an action).
  wake(ms = 2500) {
    this.wakeUntil = Math.max(this.wakeUntil, performance.now() + ms);
  }

  // The frame rate to draw at right now (see FPS).
  targetFps(now) {
    const F = this.onBattery ? FPS.battery : FPS.plugged;
    const busy = now < this.wakeUntil || this.items.some((it) => it.busy?.());
    if (!document.hasFocus()) return busy ? F.calm : F.away;
    return busy ? F.active : F.calm;
  }

  loop(now) {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.loop);
    // the screen's refresh interval (8.3 ms on a 120 Hz screen, 16.7 at 60 Hz), from the shortest recent gaps
    const raw = now - (this.lastRaf || now);
    this.lastRaf = now;
    if (raw > 4 && raw < 100) this.vsync = this.vsync ? Math.min(raw, this.vsync * 1.002) : raw;
    // nothing of the world is on screen (an app covers it and he is tucked away): no drawing at all
    if (this.paused) return;
    const fps = this.targetFps(now);
    const gap = now - this.lastDraw;
    // a little slack so a 60 Hz screen at 30 fps draws every other frame rather than drifting
    if (gap < 1000 / fps - 3) return;
    this.lastDraw = now;
    this.fps = fps;
    this.step(now);
  }

  // One frame: advance every item, then draw. Also callable directly (e.g. for still screenshots).
  step(now = performance.now()) {
    const dt = Math.min(1 / 20, Math.max(0.001, (now - this.clock.last) / 1000));
    this.clock.last = now;
    for (const it of this.items) it.update?.(dt, now, this);
    this.render();
    // (things that copy the finished frame: his floating window on a phone, his picture for notifications)
    if (this.afterDraw?.size) for (const fn of this.afterDraw) fn(this.canvas);
    this.adapt(now - (this._prev || now), this.fps || 60);
    this._prev = now;
  }

  render() {
    if (this.composer && this.roomVisible) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  // Steps down a quality tier when drawn frames keep arriving a whole screen refresh or more after they were
  // due, for a couple of seconds (never steps back up by itself). "Due" is the asked-for rate rounded up to
  // whole refreshes: 24 fps on a 60 Hz screen is every third refresh, which is not lateness.
  adapt(ms, fps) {
    if (!this.auto || !ms || ms > 250) return;
    const v = this.vsync || 1000 / 60;
    const due = Math.max(1, Math.ceil((1000 / fps - 3) / v)) * v;
    this.fpsWin.push(ms - due);
    if (this.fpsWin.length < 90) return;
    const late = this.fpsWin.reduce((a, b) => a + b, 0) / this.fpsWin.length;
    this.fpsWin = [];
    if (late > Math.max(6, v * 0.75) && this.quality === 'high') this.setQuality('medium');
    else if (late > Math.max(8, v) && this.quality === 'medium') this.setQuality('low');
  }

  dispose() {
    this.stop();
    removeEventListener('resize', this.onResize);
    for (const it of this.items) it.dispose?.();
    this.composer?.dispose?.();
    this.renderer.dispose();
  }
}

function isVisible(o) {
  for (let x = o; x; x = x.parent) if (!x.visible) return false;
  return true;
}
