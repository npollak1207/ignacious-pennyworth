// Puts the 3D world behind the app: the stage, the room and the bear, kept in step with the page layout.
// The app talks to the bear through the same API as the flat SVG bear (BearFacade below), so everything
// that already moves him (voice, moods, actions, gaze, outfits) works unchanged.
import { Stage, THREE } from './stage.js';
import { Bear3D } from './bear3d.js';
import { Room3D } from './room3d.js';
import { attachTouch } from './touch.js';
import { AO } from './room/shade.js';

export async function createWorld({ canvas, box, quality = 'auto' }) {
  const stage = new Stage(canvas, { quality });
  const room = stage.add(new Room3D({ stage }));
  const bear3d = stage.add(new Bear3D({ stage }));

  // #bearBox is laid out by the CSS (middle of the phone, the corner while an app is open, sliding in between);
  // the camera follows it every frame so the 3D bear is always exactly where the box is.
  let lastRect = '';
  stage.add({
    update() {
      const r = box.getBoundingClientRect();
      const key = `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`;
      if (key === lastRect || !r.width) return;
      lastRect = key;
      stage.frame({ rect: r });
      stage.wake(1000);
    },
  });

  // When he gets up and walks about his room (bear/walk.js) the camera follows him, pulling back a little the
  // further he goes, the soft shadow under him goes with him and the warm key light keeps him lit.
  const HOME = new THREE.Vector3(0, 0.23, 0);
  const KEY_AT = new THREE.Vector3(-0.4, 1.2, 1.4);
  const fc = HOME.clone();
  const want = new THREE.Vector3();
  let fh = 0.5;
  stage.add({
    update(dt) {
      const w = bear3d.walker;
      const k = 1 - Math.exp(-(dt || 1 / 60) / 0.55);
      let h = w.active ? w.focus(want) : (want.copy(HOME), 0.5);
      // only part of the way toward him (a computer screen has room to show more of the room: it mostly pulls
      // back instead), so the room doesn't swing about
      if (w.active) {
        const wide = stage.camera.aspect >= 0.85;
        const fx = wide ? 0.45 : 0.8;
        const dx = want.x - HOME.x;
        want.x = HOME.x + dx * fx;
        want.z = HOME.z + (want.z - HOME.z) * (wide ? 0.7 : 0.9);
        if (wide) h += Math.abs(dx) * 0.35;
      }
      fc.lerp(want, k);
      fh += (h - fh) * k;
      const settled = !w.active && fc.distanceToSquared(HOME) < 1e-8 && Math.abs(fh - 0.5) < 1e-4;
      if (settled) {
        if (stage.frameSpec.center.distanceToSquared(HOME) > 0 || stage.frameSpec.height !== 0.5) stage.frame({ center: HOME, height: 0.5 });
      } else stage.frame({ center: fc, height: fh });
      const g = bear3d.group;
      AO.uBear.value.set(g.position.x, g.position.z, w.floorShadow(), g.position.y);
      const key = room.lights?.key;
      if (key) {
        key.position.copy(KEY_AT).add(g.position);
        key.target.position.set(g.position.x, g.position.y + 0.24, g.position.z);
      }
    },
  });

  // While one of his apps is open the room disappears and only the bear is drawn, above the app.
  // When the bear is tucked away as well (no conversation), nothing of the world is on screen: stop drawing
  // once he has slid out of view.
  let pauseT;
  const sync = () => {
    const open = document.body.classList.contains('app-open');
    // (he is back on his rug at once: the corner bear is always the one sitting at home)
    if (open) bear3d.walker.snapHome();
    stage.setRoomVisible(!open);
    clearTimeout(pauseT);
    if (open && !document.body.classList.contains('bear-up')) pauseT = setTimeout(() => (stage.paused = true), 900);
    else stage.paused = false;
    stage.wake(1500);
  };
  new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  sync();

  // Labels that sit on 3D things (e.g. the temperature by the window) follow them on screen.
  const pins = new Map();
  const v = new THREE.Vector3();
  stage.add({
    update() {
      for (const [el, anchor] of pins) {
        const o = typeof anchor === 'function' ? anchor() : anchor;
        if (!o || !stage.roomVisible) {
          if (el.style.visibility !== 'hidden') el.style.visibility = 'hidden';
          continue;
        }
        const p = stage.project(o.getWorldPosition(v));
        const vis = p.behind ? 'hidden' : '';
        const tf = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`;
        // only touch the page when something changed (style writes every frame keep the compositor busy)
        if (el.style.visibility !== vis) el.style.visibility = vis;
        if (el.style.transform !== tf) el.style.transform = tf;
      }
    },
  });

  stage.start();
  const bear = new BearFacade(bear3d, stage, box);
  // stroking, booping, tickling and holding his paw (touch.consumed() tells the app's click it was handled)
  const touch = attachTouch({ stage, bear: bear3d, box });
  return { stage, room, bear, bear3d, touch, pin: (el, anchor) => pins.set(el, anchor) };
}

// The flat bear's API on top of the 3D bear.
export class BearFacade {
  constructor(bear, stage, box) {
    this.b = bear;
    this.stage = stage;
    this.box = box;
    this.v = new THREE.Vector3();
  }
  setMood(mood, holdMs) {
    this.b.setMood(mood, holdMs);
  }
  setBaseMood(mood) {
    this.b.setBaseMood?.(mood);
  }
  setMode(mode) {
    this.b.setMode(mode);
  }
  act(name) {
    this.b.act(name);
  }
  voice(level, bright) {
    this.b.voice(level, bright);
  }
  lookAt(x, y) {
    this.b.lookAt(x, y);
  }
  setBedtime(on) {
    this.b.setBedtime?.(on);
  }
  setFur(on) {
    this.b.setFur?.(on);
  }
  setOnStage(on) {
    this.b.setOnStage?.(on);
  }
  burst(kind, n) {
    this.b.burst?.(kind, n);
  }
  // his voice in three bands (mouth shapes) and the streaming transcript of what he says (gestures)
  voiceBands(low, mid, high) {
    this.b.voiceBands?.(low, mid, high);
  }
  speech(text) {
    this.b.speech?.(text);
  }
  touch(kind, part, info) {
    return !!this.b.touch?.(kind, part, info);
  }
  // listening to her (her words and voice), giving her the floor, watching her type, what he was doing
  herWords(text, names) {
    this.b.herWords?.(text, names);
  }
  herVoice(level) {
    this.b.herVoice?.(level);
  }
  yieldTurn() {
    this.b.yieldTurn?.();
  }
  expect() {
    this.b.expect?.();
  }
  typing(clientX, clientY) {
    if (this.b.typing) this.b.typing(clientX, clientY);
    else this.lookAtPoint(clientX, clientY);
  }
  doing() {
    return this.b.doing?.() || null;
  }
  // where his face is on the page (client px), for aiming eye contact
  faceScreenPoint() {
    return this.b.faceScreenPoint?.() || null;
  }
  get talking() {
    return !!this.b.talking;
  }
  // Leaving for (or arriving from) another of her screens: he narrows into light, or grows out of it.
  beam(dir) {
    this.b.beam?.(dir);
    this.stage.wake(1500);
  }
  // Outfits from the server carry `pieces` (3D garments). Older ones only have SVG slots: he wears his scarf.
  setOutfit(outfit) {
    this.b.setOutfit(outfit?.pieces?.length ? { pieces: outfit.pieces } : null);
  }
  // A screen point -> where his eyes should go, measured from his face on screen.
  lookAtPoint(clientX, clientY) {
    if (this.b.lookAtPoint) return this.b.lookAtPoint(clientX, clientY); // a pointer look: wins over face tracking for 2 s
    const head = this.b.headAnchor?.();
    const r = this.box.getBoundingClientRect();
    if (!head || !r.width) return;
    const p = this.stage.project(head.getWorldPosition(this.v));
    this.b.lookAt((clientX - p.x) / (r.width * 0.9), (clientY - p.y) / (r.height * 0.7));
  }
  setWindow() {}
  destroy() {}
}

// Calls go to several bears at once (the 3D one and the flat one floating in picture-in-picture).
export function mirrorBears(...bears) {
  return new Proxy(bears[0], {
    get(target, prop) {
      const val = target[prop];
      if (typeof val !== 'function') return val;
      return (...args) => {
        let out;
        bears.forEach((b, i) => {
          const r = typeof b[prop] === 'function' ? b[prop](...args) : undefined;
          if (i === 0) out = r;
        });
        return out;
      };
    },
  });
}
