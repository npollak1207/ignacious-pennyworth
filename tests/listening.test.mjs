// Listening like a person: the pose he holds through a conversation's turns, and the small replies he gives
// to her words and her voice while she talks (pure logic; the 3D bear only plays the gestures).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickMode } from '../public/js/turns.js';
import { ListenActor, feelFace } from '../public/js/world/bear/acting.js';

const base = { sleepy: false, playing: false, building: false, voice: false, awaiting: false, awaitingMs: 0, herQuietMs: 1e9, typingMs: 1e9 };
const mode = (o) => pickMode({ ...base, ...o });

test('he keeps listening while she is still talking, even though her words are already transcribed', () => {
  // the old rule went to "thinking" (eyes up, paw to the chin) the moment her first words arrived
  assert.equal(mode({ voice: true, awaiting: true, awaitingMs: 4000, herQuietMs: 100 }), 'listening');
});

test('after she stops he takes it in for a moment, and only then looks thoughtful', () => {
  assert.equal(mode({ voice: true, awaiting: true, awaitingMs: 4000, herQuietMs: 700 }), 'listening');
  assert.equal(mode({ voice: true, awaiting: true, awaitingMs: 4000, herQuietMs: 1500 }), 'thinking');
  // typed chat: no microphone, the moment starts when she sends
  assert.equal(mode({ awaiting: true, awaitingMs: 300 }), 'listening');
  assert.equal(mode({ awaiting: true, awaitingMs: 2000 }), 'thinking');
});

test('his voice, sleep and typing win in the right order', () => {
  assert.equal(mode({ sleepy: true, playing: true }), 'sleepy');
  assert.equal(mode({ playing: true, awaiting: true }), 'idle');
  assert.equal(mode({ typingMs: 400, building: true }), 'listening');
  assert.equal(mode({ building: true }), 'building');
  assert.equal(mode({ voice: true }), 'listening');
  assert.equal(mode({}), 'idle');
});

// His reactions are a little random on purpose (he does not chuckle at every laugh). The runs here use a
// seeded random source, so a run is the same every time and the tests never pass or fail by luck.
let seed = 1;
function seeded(s) {
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

// Runs a listener over time and collects the gestures it starts.
function run(feedAt, { levels = [], until = 8, listening = true } = {}) {
  const real = Math.random;
  Math.random = seeded(seed++);
  try {
    const a = new ListenActor();
    const started = [];
    for (let t = 0; t <= until; t += 1 / 60) {
      for (const [at, text] of feedAt) if (Math.abs(at - t) < 1 / 120) a.feed(text, t);
      const lv = levels.find(([s, e]) => t >= s && t < e) ? 0.2 : 0;
      a.level(lv, t);
      a.update(t, (name, o) => started.push({ name, t, ...o }), listening);
    }
    return { a, started };
  } finally {
    Math.random = real;
  }
}

test('a bad day shows on his face as concern, and fades again', () => {
  const { a } = run([[0.5, 'I had the worst day, my boss was awful to me. ']], { until: 2 });
  assert.ok(a.feeling(2) < -0.5, `concern ${a.feeling(2)}`);
  assert.ok(a.feeling(40) > -0.05, 'it fades');
  const T = { browTilt: 0, browY: 0, smile: 0.35, lidTL: 0, lidTR: 0, earL: 0, earR: 0, headRoll: 0, spinePitch: 0 };
  feelFace(T, a.feeling(2), 1);
  assert.ok(T.browTilt > 0.3 && T.smile < 0.1, 'worried brows, the smile goes');
});

test('"not bad" is not sad, and good news brightens him', () => {
  assert.equal(run([[0.2, "honestly it's not bad at all. "]], { until: 1 }).a.feeling(1), 0);
  assert.ok(run([[0.2, 'I got the promotion, I am so happy! ']], { until: 1 }).a.feeling(1) > 0.5);
});

test('his name makes his ears prick up; laughing makes him laugh along (most times, not like a machine)', () => {
  const times = (text, name) => Array.from({ length: 20 }, () => run([[0.3, text]], { until: 2 }).started.some((g) => g.name === name)).filter(Boolean).length;
  assert.equal(times('Ignacious, are you there? ', 'perk'), 20, 'his name, every time');
  const laughs = times('hahaha that is so silly. ', 'chuckle');
  assert.ok(laughs >= 14 && laughs < 20, `laughs along about 9 times in 10, got ${laughs} in 20`);
});

test('small nods come at her pauses, not constantly, and never with his paws', () => {
  // she talks in phrases: 2 s on, 0.5 s pause, for 20 s
  const levels = [];
  for (let s = 0; s < 20; s += 2.5) levels.push([s, s + 2]);
  let nods = 0;
  for (let k = 0; k < 20; k++) nods += run([], { levels, until: 20 }).started.filter((g) => g.name === 'mm').length;
  const per = nods / 20;
  assert.ok(per >= 1.5 && per <= 6, `about one nod every few seconds, got ${per} in 20 s`);
  const all = run([[0.5, 'Ignacious, hahaha, guess what! ']], { levels, until: 20 }).started;
  assert.ok(all.every((g) => g.arms === false), 'face and head only');
});

test('nothing is cued while he is the one talking', () => {
  const { started } = run([[0.3, 'Ignacious hahaha ']], { levels: [[0, 3]], until: 5, listening: false });
  assert.equal(started.length, 0);
});

test('his eyes stay put at any frame rate (they flew off and vanished at the 20 fps of a background window)', async () => {
  const { Spring } = await import('../public/js/world/bear/util.js');
  for (const dt of [1 / 120, 1 / 60, 1 / 24, 1 / 20, 1 / 12]) {
    const eye = new Spring(0, 1500, 0.95);
    eye.t = 0.4;
    let worst = 0;
    for (let i = 0; i < 600; i++) worst = Math.max(worst, Math.abs(eye.step(dt)));
    assert.ok(Math.abs(eye.x - 0.4) < 1e-3, `dt 1/${Math.round(1 / dt)} settles (x ${eye.x})`);
    assert.ok(worst < 0.5, `dt 1/${Math.round(1 / dt)} does not overshoot wildly (${worst})`);
  }
  // a bad number never sticks
  const s = new Spring(0, 260, 0.95);
  s.t = NaN;
  s.step(1 / 60);
  assert.ok(Number.isFinite(s.x));
  s.t = 0.2;
  for (let i = 0; i < 120; i++) s.step(1 / 60);
  assert.ok(Math.abs(s.x - 0.2) < 1e-3);
});
