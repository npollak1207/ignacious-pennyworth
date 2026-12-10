// "He can see you": eye contact and a few small reactions from her face, worked out on this phone only. Off until
// she switches it on in Settings (per device). It runs only while the app is on screen and he is awake: a small
// front-camera picture (320 px wide, about 13 a second) goes to face-worker.js, which sends back a handful of
// numbers. No picture leaves the phone, nothing is stored, and the conversation only ever gets a few plain words
// (app.senses.summary()).
import { $ } from '../ui.js';
import { FaceMind } from './face-logic.js';

const KEY = 'ig-see';
const FPS = 13;
const WIDTH = 320;

export function faceSupported() {
  return !!(navigator.mediaDevices?.getUserMedia && window.isSecureContext && window.Worker && window.createImageBitmap && window.OffscreenCanvas && typeof WebAssembly === 'object');
}

export class FaceSense {
  constructor(app) {
    this.app = app;
    this.enabled = localStorage.getItem(KEY) === '1';
    this.mind = new FaceMind();
    this.running = false;
    this.busy = false;
    this.pointerAt = -Infinity;
    this.looking = false;
    this.stats = { fps: 0, ms: 0, delegate: null, frames: 0 };
    this.err = null;
    document.addEventListener('visibilitychange', () => this.sync());
    const touch = () => (this.pointerAt = performance.now());
    addEventListener('pointerdown', touch, { passive: true });
    addEventListener('pointermove', (e) => e.pointerType === 'mouse' && touch(), { passive: true });
    // the camera-sharing button, sleepiness and screen changes are picked up here
    setInterval(() => this.sync(), 1500);
  }

  setEnabled(on) {
    this.enabled = !!on;
    localStorage.setItem(KEY, on ? '1' : '0');
    if (!on) this.mind = new FaceMind();
    this.sync();
  }

  // Off when hidden, asleep, or while she is showing him something with the back camera.
  get wanted() {
    const a = this.app;
    return this.enabled && faceSupported() && document.visibilityState === 'visible' && !a.sleepy && !(a.cam && a.camFacing === 'environment');
  }

  sync() {
    const want = this.wanted;
    if (want && !this.running) this.start().catch((e) => this.fail(e));
    else if (!want && this.running) this.stop();
    else if (want && this.running && this.ownStream && this.sharedTrack()) this.attach().catch(() => {});
    if (!this.enabled && this.worker) {
      this.worker.postMessage({ type: 'close' });
      this.worker = null;
      this.ready = null;
    }
  }

  fail(e) {
    this.err = e?.name === 'NotAllowedError' ? 'Camera permission is off for this site.' : String(e?.message || e);
    this.stop();
    if (e?.name === 'NotAllowedError') this.setEnabled(false);
    this.onChange?.();
  }

  // The camera-sharing button already has the front camera open: borrow a copy of that picture instead.
  sharedTrack() {
    const a = this.app;
    if (!a.cam?.stream || a.camFacing === 'environment') return null;
    const t = a.cam.stream.getVideoTracks()[0];
    return t?.readyState === 'live' ? t : null;
  }

  async attach() {
    const shared = this.sharedTrack();
    let stream;
    if (shared) {
      const t = shared.clone();
      t.applyConstraints?.({ width: { ideal: WIDTH }, frameRate: { max: 15 } }).catch(() => {});
      stream = new MediaStream([t]);
    } else {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: WIDTH }, height: { ideal: 240 }, frameRate: { ideal: 15, max: 15 } } });
    }
    if (!this.running) return stream.getTracks().forEach((t) => t.stop());
    const old = this.stream;
    this.stream = stream;
    this.ownStream = !shared;
    this.video.srcObject = stream;
    await this.video.play().catch(() => {});
    for (const t of old?.getTracks() || []) t.stop();
    // if this copy ends (e.g. a camera switch), open our own again
    stream.getVideoTracks()[0].onended = () => this.running && this.attach().catch((e) => this.fail(e));
  }

  async start() {
    if (this.running) return;
    this.running = true;
    this.err = null;
    if (!this.worker) {
      this.worker = new Worker('/js/senses/face-worker.js', { type: 'module' });
      this.ready = new Promise((resolve, reject) => {
        this.worker.onmessage = (e) => {
          const m = e.data;
          if (m.type === 'ready') {
            this.stats.delegate = m.delegate;
            resolve();
          } else if (m.type === 'face') this.onFace(m);
          else if (m.type === 'error' && !this.stats.delegate) reject(new Error(m.message));
        };
        this.worker.onerror = (e) => reject(new Error(e.message || 'The face model did not load'));
      });
      this.worker.postMessage({ type: 'init' });
    }
    if (!this.video) {
      // a tiny, invisible <video> feeds the frames (some browsers stop decoding detached ones)
      this.video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, autoplay: true });
      this.video.setAttribute('aria-hidden', 'true');
      this.video.style.cssText = 'position:fixed;left:-4px;top:-4px;width:2px;height:2px;opacity:0;pointer-events:none';
      document.body.append(this.video);
    }
    try {
      await Promise.all([this.ready, this.attach()]);
    } catch (e) {
      this.running = false;
      throw e;
    }
    if (!this.running) return;
    $('#seeHint')?.classList.remove('hidden');
    this.frames = [];
    this.timer = setInterval(() => this.grab(), 1000 / FPS);
    this.onChange?.();
  }

  stop() {
    this.running = false;
    clearInterval(this.timer);
    for (const t of this.stream?.getTracks() || []) t.stop();
    this.stream = null;
    if (this.video) this.video.srcObject = null;
    this.busy = false;
    $('#seeHint')?.classList.add('hidden');
    if (this.looking) {
      this.app.bear?.lookAt(null);
      this.looking = false;
    }
    this.mind.update(null, performance.now(), {}); // she is not seen while the camera is off
    this.onChange?.();
  }

  async grab() {
    const v = this.video;
    if (!this.running || this.busy || !v || v.readyState < 2 || !v.videoWidth) return;
    this.busy = true;
    try {
      const h = Math.round((WIDTH * v.videoHeight) / v.videoWidth);
      const bitmap = await createImageBitmap(v, { resizeWidth: WIDTH, resizeHeight: h, resizeQuality: 'low' });
      this.aspect = v.videoWidth / v.videoHeight;
      this.worker.postMessage({ type: 'frame', bitmap, t: performance.now() }, [bitmap]);
    } catch {
      this.busy = false;
    }
  }

  onFace(m) {
    this.busy = false;
    if (!this.running) return;
    const now = performance.now();
    // frame rate and model time over the last couple of seconds, for Settings
    this.frames.push([now, m.ms]);
    while (this.frames.length && now - this.frames[0][0] > 2000) this.frames.shift();
    this.stats.frames++;
    this.stats.fps = +((this.frames.length - 1) / Math.max(0.5, (now - this.frames[0][0]) / 1000)).toFixed(1);
    this.stats.ms = +(this.frames.reduce((a, f) => a + f[1], 0) / this.frames.length).toFixed(1);
    const a = this.app;
    const out = this.mind.update(m.face, now, {
      view: this.view(),
      hour: new Date().getHours(),
      pointerAt: this.pointerAt,
      talking: !!(a.bear?.talking || a.audio?.playing),
      sleepy: a.sleepy,
    });
    if (out.look) {
      a.bear.lookAt(out.look.x, out.look.y);
      this.looking = true;
    } else if (this.looking) {
      a.bear.lookAt(null);
      this.looking = false;
    }
    for (const act of out.actions) {
      if (act.mood) a.bear.setMood(act.mood, act.holdMs);
      if (act.act) a.bear.act(act.act);
    }
  }

  // Where her eyes are, for a 3D bear that aims at a real point: { x, y } in CSS px is the spot on the screen right in
  // front of them, cm how far out from the screen, at = performance.now() of the reading. null when he can't see her.
  get viewer() {
    const v = this.running && this.mind.viewer;
    return v && performance.now() - v.at < 1000 ? v : null;
  }

  // Where the camera and his face are on the page, in CSS pixels, and roughly how big a centimetre is.
  view() {
    const W = innerWidth;
    const H = innerHeight;
    const phone = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;
    let cam;
    if (phone) {
      const ang = screen.orientation?.angle ?? 0;
      cam = ang === 90 ? { x: -10, y: H / 2 } : ang === 270 ? { x: W + 10, y: H / 2 } : ang === 180 ? { x: W / 2, y: H + 10 } : { x: W / 2, y: -10 };
    } else {
      // a laptop's camera sits at the top middle of the screen, wherever the window is
      const chromeTop = Math.max(0, outerHeight - innerHeight);
      cam = { x: (screen.availLeft || 0) + screen.width / 2 - screenX - (outerWidth - innerWidth) / 2, y: -(screenY - (screen.availTop || 0)) - chromeTop - 20 };
    }
    const r = $('#bearBox')?.getBoundingClientRect();
    // The 3D bear reports where his face really is on screen; the flat one sits about a third of the way down its box.
    const fp = this.app.bear?.faceScreenPoint?.();
    const bear = fp && Number.isFinite(fp.x) ? fp : r?.width ? { x: r.left + r.width / 2, y: r.top + r.height * 0.32 } : { x: W / 2, y: H / 2 };
    return { hfov: phone ? 72 : 62, aspect: this.aspect || 4 / 3, pxPerCm: phone ? 63 : 45, cam, bear };
  }

  summary() {
    return this.running ? this.mind.summary(performance.now()) : '';
  }
}
