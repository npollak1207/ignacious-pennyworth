// What the bear makes of her face: pure logic, no DOM, so it can be tested in Node. In go a few numbers per camera
// frame (from face-worker.js) and the screen geometry; out come where his eyes should look and the small things he
// does in reply (smile back, wave when she comes back, catch her yawn, get drowsy with her late at night).
// Everything is gentle and rate-limited: he notices, he doesn't stare or perform.

export const FACE = {
  ipdCm: 6.3, // average distance between pupils
  fullTan: Math.tan((30 * Math.PI) / 180), // a gaze 30° off his nose is a full lookAt(±1)
  // presence: a face must be seen in most recent frames to count, and missing for a while to be gone
  seenToPresent: 3, // of the last 4 frames
  missingMs: 1600,
  awayMs: 60000, // gone this long, then back = "she came back"
  // eye contact: smoothed, with a small dead zone, and a short glance away now and then, like people do
  smooth: 0.35,
  deadZone: 0.03,
  holdMs: [5000, 9000],
  glanceMs: [600, 1200],
  pointerHoldMs: 2000, // her finger on the screen wins over her face
  // expressions (MediaPipe blendshape scores 0..1)
  smileOn: 0.5,
  smileMs: 500,
  yawnJaw: 0.55,
  yawnMs: 1000,
  yawnDelayMs: 1200, // contagious yawns come a moment later
  drowsyBlink: 0.55,
  drowsyWindowMs: 8000,
  drowsyShare: 0.45,
  nightFrom: 22,
  nightTo: 5,
  // at most this often
  every: { smile: 25000, wave: 600000, yawn: 240000, drowsy: 300000 },
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Where he should look, from where her eyes are in the camera picture.
// face: { x, y } centre between her eyes in the frame (0..1, as the camera sees it, not mirrored),
//       iod: distance between her pupils as a share of the frame width, yaw: degrees (for the distance estimate)
// view: { hfov (deg), aspect (frame w/h), pxPerCm, cam: { x, y }, bear: { x, y } } in CSS pixels of the page
// The front camera sits above the screen, so "straight at the camera" is not "straight at his face": the
// vector from his face (on the screen) to her eyes (in front of the camera) is what reads as eye contact.
export function gazeFor(face, view) {
  const tx = Math.tan(((view.hfov || 70) * Math.PI) / 360);
  const ty = tx / (view.aspect || 4 / 3);
  const yawCos = Math.max(0.5, Math.cos(((face.yaw || 0) * Math.PI) / 180));
  const iod = Math.max(0.01, (face.iod || 0.1) / yawCos);
  const dist = FACE.ipdCm / (iod * 2 * tx); // cm from the camera
  // the picture is not mirrored: her right (the screen's right as she sees it) is the picture's left
  const ex = dist * (0.5 - face.x) * 2 * tx;
  const ey = dist * (face.y - 0.5) * 2 * ty;
  const k = view.pxPerCm || 50;
  const dx = view.cam.x / k + ex - view.bear.x / k;
  const dy = view.cam.y / k + ey - view.bear.y / k;
  return {
    x: clamp(dx / dist / FACE.fullTan, -1, 1),
    y: clamp(dy / dist / FACE.fullTan, -1, 1),
    dist: Math.round(dist),
    // her eyes as a point on the page: the spot on the screen right in front of them (CSS px) and how far out (cm)
    eye: { x: Math.round(view.cam.x + ex * k), y: Math.round(view.cam.y + ey * k), cm: Math.round(dist) },
  };
}

// Is someone there? Needs a few sightings to appear and a pause to disappear, so a blink or a bad frame does nothing.
export class Presence {
  constructor(o = FACE) {
    this.o = o;
    this.recent = [];
    this.present = false;
    this.lastSeen = -Infinity;
    this.goneAt = -Infinity; // when she was last marked gone
    this.started = null;
  }

  // -> { present, arrived (true once, when she shows up after being away a while), awayMs }
  update(seen, now) {
    this.started ??= now;
    this.recent.push(!!seen);
    if (this.recent.length > 4) this.recent.shift();
    if (seen) this.lastSeen = now;
    let arrived = false;
    let awayMs = 0;
    if (!this.present && this.recent.filter(Boolean).length >= this.o.seenToPresent) {
      this.present = true;
      awayMs = Number.isFinite(this.goneAt) ? now - this.goneAt : now - this.started;
      // only a real return: she was gone a while, and it's not just the app opening
      arrived = Number.isFinite(this.goneAt) && awayMs >= this.o.awayMs;
    } else if (this.present && now - this.lastSeen > this.o.missingMs) {
      this.present = false;
      this.goneAt = this.lastSeen;
    }
    return { present: this.present, arrived, awayMs };
  }
}

// "At most once every N ms" per kind.
export class Limiter {
  constructor(every = FACE.every) {
    this.every = every;
    this.last = {};
  }
  ok(kind, now) {
    if (now - (this.last[kind] ?? -Infinity) < (this.every[kind] ?? 0)) return false;
    this.last[kind] = now;
    return true;
  }
}

// Holds a condition for a while before it counts (a smile, not a twitch).
class Held {
  constructor(ms) {
    this.ms = ms;
    this.since = null;
    this.fired = false;
  }
  // -> true once each time the condition has held for ms
  update(on, now) {
    if (!on) {
      this.since = null;
      this.fired = false;
      return false;
    }
    this.since ??= now;
    if (!this.fired && now - this.since >= this.ms) {
      this.fired = true;
      return true;
    }
    return false;
  }
}

// The whole reaction: feed it every frame's result (null when no face), get back what to do.
export class FaceMind {
  constructor(o = {}) {
    this.o = { ...FACE, ...o, every: { ...FACE.every, ...(o.every || {}) } };
    this.rand = o.rand || Math.random;
    this.presence = new Presence(this.o);
    this.limit = new Limiter(this.o.every);
    this.smile = new Held(this.o.smileMs);
    this.yawn = new Held(this.o.yawnMs);
    this.gaze = null;
    this.glanceUntil = 0;
    this.nextGlance = 0;
    this.glanceAt = null;
    this.blinks = []; // [t, closed]
    this.pending = []; // delayed actions: [at, action]
    this.state = { present: false, smiling: false, tired: false, arrivedAt: -Infinity, yawnAt: -Infinity, drowsyAt: -Infinity, dist: null, looking: false };
    this.viewer = null; // { x, y (CSS px on the screen in front of her eyes), cm (from the screen), at } while she is there
  }

  // face: worker result or null; ctx: { view, hour, pointerAt, talking, sleepy }
  // -> { look: { x, y } | null (null = let his eyes wander), actions: [{ mood, holdMs } | { act }] }
  update(face, now, ctx = {}) {
    const o = this.o;
    const actions = [];
    const p = this.presence.update(!!face, now);
    const st = this.state;
    st.present = p.present;
    if (p.arrived && !ctx.sleepy && this.limit.ok('wave', now)) {
      st.arrivedAt = now;
      actions.push({ act: 'wave' }, { mood: 'happy', holdMs: 2500 });
    }
    // delayed actions (the contagious yawn) still happen if she is there
    this.pending = this.pending.filter(([at, a]) => {
      if (now < at) return true;
      if (st.present && !ctx.talking) actions.push(a);
      return false;
    });
    if (!face || !p.present) {
      if (!p.present) {
        this.gaze = null;
        this.viewer = null;
        st.smiling = false;
        st.looking = false;
        this.smile.update(false, now);
        this.yawn.update(false, now);
      }
      return { look: p.present ? this.gaze : null, actions };
    }

    // --- eye contact ---
    let look = null;
    if (ctx.view && !(now - (ctx.pointerAt ?? -Infinity) < o.pointerHoldMs)) {
      const g = gazeFor(face, ctx.view);
      st.dist = g.dist;
      // smoothed like the gaze, for a 3D bear that aims at a real point (see face.js `viewer`)
      const v = this.viewer;
      this.viewer = v
        ? { x: Math.round(v.x + (g.eye.x - v.x) * o.smooth), y: Math.round(v.y + (g.eye.y - v.y) * o.smooth), cm: Math.round(v.cm + (g.eye.cm - v.cm) * o.smooth), at: now }
        : { ...g.eye, at: now };
      if (!this.gaze) this.gaze = { x: g.x, y: g.y };
      else if (Math.hypot(g.x - this.gaze.x, g.y - this.gaze.y) > o.deadZone) {
        this.gaze.x += (g.x - this.gaze.x) * o.smooth;
        this.gaze.y += (g.y - this.gaze.y) * o.smooth;
      }
      // a short glance away every few seconds
      if (!this.nextGlance) this.nextGlance = now + this.between(o.holdMs);
      if (now >= this.nextGlance && now >= this.glanceUntil) {
        this.glanceUntil = now + this.between(o.glanceMs);
        this.nextGlance = this.glanceUntil + this.between(o.holdMs);
        const side = this.rand() < 0.5 ? -1 : 1;
        this.glanceAt = { x: clamp(this.gaze.x + side * (0.35 + this.rand() * 0.25), -1, 1), y: clamp(this.gaze.y + 0.15 + this.rand() * 0.15, -1, 1) };
      }
      look = now < this.glanceUntil ? this.glanceAt : { x: +this.gaze.x.toFixed(3), y: +this.gaze.y.toFixed(3) };
    }
    // is she looking at the screen at all (head not turned far away)?
    st.looking = Math.abs(face.yaw || 0) < 25 && Math.abs(face.pitch || 0) < 25;

    // --- smile back ---
    st.smiling = (face.smile || 0) >= o.smileOn;
    if (this.smile.update(st.smiling && st.looking, now) && !ctx.sleepy && this.limit.ok('smile', now)) actions.push({ mood: 'happy', holdMs: 3500 });

    // --- a contagious yawn ---
    if (this.yawn.update((face.jaw || 0) >= o.yawnJaw, now)) {
      st.yawnAt = now;
      if (!ctx.sleepy && this.limit.ok('yawn', now)) this.pending.push([now + o.yawnDelayMs, { act: 'yawn' }]);
    }

    // --- drowsy with her, late at night ---
    this.blinks.push([now, (face.blink || 0) >= o.drowsyBlink]);
    while (this.blinks.length && now - this.blinks[0][0] > o.drowsyWindowMs) this.blinks.shift();
    const span = this.blinks.length > 1 ? now - this.blinks[0][0] : 0;
    const share = this.blinks.filter((b) => b[1]).length / Math.max(1, this.blinks.length);
    const night = ctx.hour != null && (ctx.hour >= o.nightFrom || ctx.hour < o.nightTo);
    if (night && span >= o.drowsyWindowMs * 0.8 && share >= o.drowsyShare && share < 0.97) {
      if (this.limit.ok('drowsy', now)) {
        st.drowsyAt = now;
        actions.push({ mood: 'drowsy', holdMs: 8000 });
      }
    }
    st.tired = now - st.yawnAt < 120000 || now - st.drowsyAt < 120000;
    return { look, actions };
  }

  between([a, b]) {
    return a + (b - a) * this.rand();
  }

  // A few plain words for the conversation; never pictures, never measurements.
  summary(now) {
    const s = this.state;
    if (!s.present) return Number.isFinite(this.presence.goneAt) ? 'She has stepped away from the screen.' : '';
    const bits = [];
    if (now - s.arrivedAt < 20000) bits.push('she just came back');
    if (s.smiling) bits.push('she is smiling');
    if (s.tired) bits.push('she looks tired');
    if (!bits.length) return s.looking ? 'She is here, looking at you.' : 'She is here.';
    const t = bits.join(' and ');
    return `${t[0].toUpperCase()}${t.slice(1)}.`;
  }
}
