// "He can see you": the pure logic between the face model's numbers and the bear. Where his eyes go (the camera
// sits above the screen), when someone counts as there or gone, and that his reactions stay rare and gentle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gazeFor, Presence, Limiter, FaceMind, FACE } from '../public/js/senses/face-logic.js';

// A phone held upright: 412 x 915 CSS px, camera just above the top edge, his face a third of the way down.
const VIEW = { hfov: 72, aspect: 4 / 3, pxPerCm: 63, cam: { x: 206, y: -10 }, bear: { x: 206, y: 300 } };
const face = (o = {}) => ({ x: 0.5, y: 0.5, iod: 0.2, yaw: 0, pitch: 0, smile: 0, blink: 0.1, jaw: 0.05, ...o });

test('gaze: straight in front of the camera means looking up a little from his face, not straight ahead', () => {
  const g = gazeFor(face(), VIEW);
  assert.ok(Math.abs(g.x) < 0.02, `x ${g.x}`);
  assert.ok(g.y < -0.2 && g.y > -1, `y ${g.y}`);
  // the camera is about 5 cm above his face; at ~25 cm that is ~11-12 degrees
  const deg = (Math.atan(-g.y * FACE.fullTan) * 180) / Math.PI;
  assert.ok(deg > 7 && deg < 18, `${deg.toFixed(1)} degrees up`);
});

test('gaze: her right (the picture is not mirrored, so the picture\'s left) is his +x', () => {
  assert.ok(gazeFor(face({ x: 0.3 }), VIEW).x > 0.2);
  assert.ok(gazeFor(face({ x: 0.7 }), VIEW).x < -0.2);
  // lower in the picture = lower in front of the screen = he looks less far up
  assert.ok(gazeFor(face({ y: 0.8 }), VIEW).y > gazeFor(face({ y: 0.5 }), VIEW).y);
});

test('gaze: distance from the size of her face; farther away, the camera offset matters less', () => {
  const near = gazeFor(face({ iod: 0.3 }), VIEW);
  const far = gazeFor(face({ iod: 0.1 }), VIEW);
  assert.ok(near.dist < far.dist, `${near.dist} vs ${far.dist}`);
  assert.ok(far.dist > 30 && far.dist < 60, `far ${far.dist} cm`);
  assert.ok(Math.abs(far.y) < Math.abs(near.y));
  // a turned head looks narrower but is not farther away
  assert.ok(Math.abs(gazeFor(face({ iod: 0.1 * Math.cos(Math.PI / 6), yaw: 30 }), VIEW).dist - far.dist) <= 1);
  // never past the edge of his eyes
  for (const x of [0, 1]) for (const y of [0, 1]) {
    const g = gazeFor(face({ x, y, iod: 0.5 }), VIEW);
    assert.ok(Math.abs(g.x) <= 1 && Math.abs(g.y) <= 1);
  }
});

test('her eyes as a point on the screen: in front of the camera when centred, to her right on the page when she moves right', () => {
  const g = gazeFor(face(), VIEW);
  assert.deepEqual([g.eye.x, g.eye.y], [VIEW.cam.x, VIEW.cam.y]);
  assert.equal(g.eye.cm, g.dist);
  assert.ok(gazeFor(face({ x: 0.3 }), VIEW).eye.x > VIEW.cam.x + 20);
  // a 3D bear aiming at (eye.x, eye.y, eye.cm out of the glass) looks the same way as the flat bear's lookAt
  const m = new FaceMind({ rand: () => 0.5 });
  for (let t = 0; t < 600; t += 80) m.update(face({ x: 0.3 }), t, { view: VIEW, hour: 14 });
  assert.ok(m.viewer && m.viewer.x > VIEW.cam.x && m.viewer.cm > 0);
  for (let t = 600; t < 4000; t += 80) m.update(null, t, { view: VIEW, hour: 14 });
  assert.equal(m.viewer, null, 'forgotten once she is gone');
});

test('presence: needs a few sightings, ignores a missed frame, goes after a pause', () => {
  const p = new Presence();
  let t = 0;
  const step = (seen) => p.update(seen, (t += 77));
  assert.equal(step(true).present, false);
  assert.equal(step(false).present, false);
  assert.equal(step(true).present, false);
  assert.equal(step(true).present, true);
  // a few bad frames
  for (let i = 0; i < 10; i++) assert.equal(step(i % 3 !== 0).present, true);
  for (let i = 0; i < 5; i++) assert.equal(step(false).present, true);
  // gone after ~1.6 s with no face
  let gone = false;
  for (let i = 0; i < 30 && !gone; i++) gone = !step(false).present;
  assert.ok(gone);
});

test('presence: "she came back" only after being away a while, once, and not when the app opens', () => {
  const p = new Presence();
  let t = 0;
  const run = (seen, ms) => {
    const out = [];
    for (const end = t + ms; t < end; ) out.push(p.update(seen, (t += 77)));
    return out;
  };
  assert.ok(!run(true, 2000).some((r) => r.arrived), 'first sight is not a return');
  run(false, 10000);
  assert.ok(!run(true, 2000).some((r) => r.arrived), 'ten seconds away is not a return');
  run(false, FACE.awayMs + 5000);
  const back = run(true, 3000);
  assert.equal(back.filter((r) => r.arrived).length, 1);
  assert.ok(back.find((r) => r.arrived).awayMs >= FACE.awayMs);
});

test('limiter: at most once per period, per kind', () => {
  const l = new Limiter({ smile: 1000, wave: 5000 });
  assert.equal(l.ok('smile', 0), true);
  assert.equal(l.ok('smile', 500), false);
  assert.equal(l.ok('wave', 500), true);
  assert.equal(l.ok('smile', 1000), true);
  assert.equal(l.ok('wave', 4000), false);
});

// Runs the whole mind for ms at ~13 frames a second.
function feed(mind, ms, f, ctx = {}, t0 = 0) {
  const out = { looks: [], actions: [], t: t0 };
  for (let t = t0; t < t0 + ms; t += 77) {
    const r = mind.update(typeof f === 'function' ? f(t) : f, t, { view: VIEW, hour: 15, ...ctx });
    out.looks.push(r.look);
    out.actions.push(...r.actions);
    out.t = t + 77;
  }
  return out;
}
const seq = () => {
  let i = 0;
  return () => ((i = (i * 9301 + 49297) % 233280) / 233280);
};

test('eye contact follows her smoothly, glances away now and then, and yields to her finger', () => {
  const mind = new FaceMind({ rand: seq() });
  const r = feed(mind, 20000, face());
  const looks = r.looks.filter(Boolean);
  assert.ok(looks.length > 200);
  const target = gazeFor(face(), VIEW);
  const at = looks.filter((l) => Math.abs(l.x - target.x) < 0.05 && Math.abs(l.y - target.y) < 0.05).length;
  assert.ok(at / looks.length > 0.7, `on her ${(100 * at / looks.length).toFixed(0)}% of the time`);
  assert.ok(at / looks.length < 0.97, 'never a glance away');
  // she moves: his eyes follow over a few frames, not in one jump
  const moved = feed(mind, 1500, face({ x: 0.3 }), {}, r.t).looks.filter(Boolean);
  assert.ok(moved[0].x < moved.at(-1).x);
  // a finger on the screen: the face does not steer his eyes for a moment
  const touched = mind.update(face(), r.t + 2000, { view: VIEW, pointerAt: r.t + 1500 });
  assert.equal(touched.look, null);
});

test('smiles back when she really smiles, not at a twitch, and not every time', () => {
  const mind = new FaceMind();
  // a twitch
  let r = feed(mind, 300, face({ smile: 0.8 }));
  r = feed(mind, 1000, face(), {}, r.t);
  const twitch = r.actions.filter((a) => a.mood === 'happy');
  assert.equal(twitch.length, 0);
  // a real smile
  r = feed(mind, 1500, face({ smile: 0.8 }), {}, r.t);
  assert.equal(r.actions.filter((a) => a.mood === 'happy').length, 1);
  // smiling again right away: not again
  r = feed(mind, 1000, face(), {}, r.t);
  r = feed(mind, 1500, face({ smile: 0.8 }), {}, r.t);
  assert.equal(r.actions.filter((a) => a.mood === 'happy').length, 0);
  // a smile turned away from the screen does not count
  const away = new FaceMind();
  assert.equal(feed(away, 2000, face({ smile: 0.9, yaw: 50 })).actions.length, 0);
});

test('catches her yawn a moment later; talking does not count; at most every few minutes', () => {
  const mind = new FaceMind();
  // talking: the jaw opens briefly, many times
  let r = feed(mind, 6000, (t) => face({ jaw: Math.floor(t / 300) % 2 ? 0.7 : 0.1 }));
  assert.equal(r.actions.filter((a) => a.act === 'yawn').length, 0);
  // a yawn: wide open for a second and a half
  r = feed(mind, 1500, face({ jaw: 0.8 }), {}, r.t);
  r = feed(mind, 2500, face(), {}, r.t);
  assert.equal(r.actions.filter((a) => a.act === 'yawn').length, 1);
  assert.equal(mind.state.tired, true);
  assert.match(mind.summary(r.t), /tired/);
  // another yawn soon after: no
  r = feed(mind, 1500, face({ jaw: 0.8 }), {}, r.t);
  r = feed(mind, 2500, face(), {}, r.t);
  assert.equal(r.actions.filter((a) => a.act === 'yawn').length, 0);
  // he waits while he is talking himself
  const busy = new FaceMind();
  const b = feed(busy, 4000, face({ jaw: 0.8 }), { talking: true });
  assert.equal(b.actions.filter((a) => a.act === 'yawn').length, 0);
});

test('drowsy with her only late at night, when her eyes keep closing', () => {
  const heavy = (t) => face({ blink: Math.floor(t / 500) % 2 ? 0.8 : 0.3 });
  const day = feed(new FaceMind(), 12000, heavy, { hour: 15 });
  assert.equal(day.actions.filter((a) => a.mood === 'drowsy').length, 0);
  const night = feed(new FaceMind(), 12000, heavy, { hour: 23 });
  assert.equal(night.actions.filter((a) => a.mood === 'drowsy').length, 1);
  const awake = feed(new FaceMind(), 12000, face({ blink: 0.1 }), { hour: 23 });
  assert.equal(awake.actions.filter((a) => a.mood === 'drowsy').length, 0);
});

test('waves when she comes back after a while, and says so in a few words', () => {
  const mind = new FaceMind();
  let r = feed(mind, 3000, face());
  assert.equal(r.actions.filter((a) => a.act === 'wave').length, 0, 'no wave when the app opens');
  assert.match(mind.summary(r.t), /^She is here/);
  r = feed(mind, FACE.awayMs + 5000, null, {}, r.t);
  assert.equal(mind.summary(r.t), 'She has stepped away from the screen.');
  r = feed(mind, 3000, face({ smile: 0.9 }), {}, r.t);
  assert.equal(r.actions.filter((a) => a.act === 'wave').length, 1);
  assert.equal(mind.summary(r.t), 'She just came back and she is smiling.');
  // no measurements or pictures in what the conversation hears
  assert.doesNotMatch(mind.summary(r.t), /\d/);
});
