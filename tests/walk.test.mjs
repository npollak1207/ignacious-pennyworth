// He gets up, walks to his furniture, uses it and walks home (public/js/world/bear/walk.js), driven without
// a browser: a fake bear and room, stepped at 30 frames a second.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../public/vendor/three/three.module.js';
import { Walker } from '../public/js/world/bear/walk.js';

const T0 = () => new Proxy({}, { get: (o, k) => (k in o ? o[k] : 0) });

function world(spots, floor = []) {
  const room = {
    kind: 'room',
    stage: { roomVisible: true },
    decor: { useSpots: (out) => spots, pieces: Object.fromEntries(spots.filter((s) => s.piece).map((s) => [s.id, s.piece])) },
    props: { floorThings: () => floor },
  };
  const bear = { group: new THREE.Group(), time: 0, stage: { items: [room] } };
  return { bear, room, w: new Walker(bear) };
}

function piece(x, z, ry = 0, r = 0.16) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = ry;
  group.visible = true;
  group.userData.use = { r };
  return { group, slot: 'a', spin: 0 };
}

// steps until fn() is true (or the time runs out); returns the seconds it took
function run(ctx, { canStart = true, mayStay = true, until, max = 60 } = {}) {
  const dt = 1 / 30;
  for (let i = 0; i < max * 30; i++) {
    ctx.bear.time += dt;
    ctx.w.update(dt, ctx.bear.time, T0(), {}, canStart, typeof mayStay === 'function' ? mayStay() : mayStay);
    if (until?.()) return (i + 1) * dt;
  }
  return Infinity;
}

const chair = () => {
  const p = piece(0.31, -1.2, -0.3);
  return { id: 'armchair', kind: 'sit', at: new THREE.Vector3(0.31, 0.2, -1.18), approach: [new THREE.Vector3(0.23, 0, -0.93)], face: -0.3, piece: p };
};

test('he walks to the armchair, climbs in, sits a while, gets down and walks back to his spot', () => {
  const s = chair();
  const ctx = world([s]);
  ctx.w.choose = () => s;
  ctx.w.next = 0;
  assert.ok(run(ctx, { until: () => ctx.w.phase === 'walk' }) < 2, 'gets up first, then walks');
  assert.ok(ctx.w.stand > 0.95, 'standing when he sets off');
  assert.ok(run(ctx, { until: () => ctx.w.phase === 'mount' }) < 15, 'reaches the chair');
  assert.ok(ctx.w.pos.distanceTo(s.approach[0]) < 0.02, 'from the front of it');
  assert.ok(Math.abs(Math.atan2(Math.sin(ctx.w.yaw - s.face), Math.cos(ctx.w.yaw - s.face))) < 0.05, 'turned round to sit');
  run(ctx, { until: () => ctx.w.phase === 'stay' });
  assert.ok(Math.abs(ctx.bear.group.position.y - 0.2) < 0.01, 'up on the seat');
  assert.ok(ctx.bear.group.position.distanceTo(new THREE.Vector3(0.31, 0.2, -1.18)) < 0.02);
  assert.equal(ctx.w.doing, 'visit-armchair');
  assert.equal(ctx.w.busy(), false, 'sitting still in a chair draws at the calm rate');
  assert.equal(ctx.w.floorShadow(), 0, 'no floor shadow under him up on the chair');
  // she says something: down and home
  run(ctx, { mayStay: false, until: () => ctx.w.phase === 'home' });
  assert.equal(ctx.w.phase, 'home');
  assert.ok(ctx.bear.group.position.length() < 1e-6, 'back on his spot');
  assert.equal(ctx.bear.group.rotation.y, 0, 'facing her');
  assert.equal(ctx.w.stand, 0, 'sitting again');
  assert.equal(ctx.w.lastDoing, 'visit-armchair', 'remembers where he was');
  assert.ok(ctx.w.next > ctx.bear.time + 30, 'and stays put for a while');
});

test('a stay runs its course and he comes home on his own', () => {
  const s = chair();
  const ctx = world([s]);
  ctx.w.choose = () => s;
  ctx.w.next = 0;
  run(ctx, { until: () => ctx.w.phase === 'stay' });
  ctx.w.len = 2;
  const took = run(ctx, { until: () => ctx.w.phase === 'home', max: 30 });
  assert.ok(took < 20, `home again (${took.toFixed(1)} s)`);
});

test('interrupted half-way there he turns straight back', () => {
  const s = chair();
  const ctx = world([s]);
  ctx.w.choose = () => s;
  ctx.w.next = 0;
  run(ctx, { until: () => ctx.w.phase === 'walk' && ctx.w.pos.z < -0.4 });
  run(ctx, { mayStay: false, until: () => ctx.w.phase === 'home' });
  assert.ok(ctx.bear.group.position.length() < 1e-6);
  assert.equal(ctx.w.lastDoing, null, 'he never got there');
});

test('he walks round a keepsake in the way instead of through it', () => {
  const lamp = new THREE.Group();
  lamp.position.set(0.12, 0, -0.5);
  const s = chair();
  const ctx = world([s], [lamp]);
  ctx.w.choose = () => s;
  ctx.w.next = 0;
  let closest = Infinity;
  run(ctx, {
    until: () => {
      closest = Math.min(closest, Math.hypot(ctx.w.pos.x - 0.12, ctx.w.pos.z + 0.5));
      return ctx.w.phase === 'mount';
    },
  });
  assert.ok(closest > 0.2, `kept clear of it (${closest.toFixed(2)} m)`);
});

test('the bed: he lies back in it, eyes closing, and sits up before getting down', () => {
  const p = piece(0.72, -1.0, 0, 0.28);
  const s = { id: 'bed', kind: 'lie', at: new THREE.Vector3(0.72, 0.125, -0.9), approach: [new THREE.Vector3(1.03, 0, -0.9), new THREE.Vector3(0.41, 0, -0.9)], face: 0, piece: p };
  const ctx = world([s]);
  ctx.w.choose = () => s;
  ctx.w.next = 0;
  run(ctx, { until: () => ctx.w.phase === 'walk' });
  assert.ok(ctx.w.ap.x < 0.5, 'gets in from the side nearer the middle of the room');
  run(ctx, { until: () => ctx.w.phase === 'stay' });
  assert.ok(ctx.w.lie > 0.99, 'lying down');
  assert.equal(ctx.w.doing, 'visit-bed');
  const phases = new Set();
  run(ctx, { mayStay: false, until: () => (phases.add(ctx.w.phase), ctx.w.phase === 'home') });
  assert.ok(phases.has('unlie') && phases.has('dismount'), 'sits up, then gets down');
});

test('an app opening over the room puts him straight back on his rug', () => {
  const s = chair();
  const ctx = world([s]);
  ctx.w.choose = () => s;
  ctx.w.next = 0;
  run(ctx, { until: () => ctx.w.phase === 'stay' });
  s.piece.group.rotation.x = 0.05;
  ctx.w.snapHome();
  assert.equal(ctx.w.phase, 'home');
  assert.ok(ctx.bear.group.position.length() < 1e-6);
  assert.equal(s.piece.group.rotation.x, 0, 'the rocking stops too');
});

test('nothing to visit and nothing calm: he stays sitting', () => {
  const ctx = world([]);
  ctx.w.next = 0;
  run(ctx, { canStart: false, max: 5 });
  assert.equal(ctx.w.phase, 'home');
});
