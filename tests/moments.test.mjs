// server/moments.js: scheduling, the inbox, push subscriptions and delivery routing.
// initMoments() starts intervals, so timers are mocked here: they never fire and never keep the process alive.
import { isolate, load } from './helpers/env.mjs';
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';

const env = isolate('moments');
mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
after(() => {
  mock.timers.reset();
  env.cleanup();
});

const moments = await load('server/moments.js');

let liveCount = 0;
let appCount = 0;
const notes = [];
const events = [];
moments.initMoments({
  apps: () => appCount,
  live: () => liveCount,
  broadcast: (event, data) => events.push({ event, data }),
  note: (text) => notes.push(text),
});

test('initMoments creates VAPID keys for push', () => {
  assert.match(moments.pushKey(), /^[A-Za-z0-9_-]{60,}$/);
  assert.ok(env.readJSON('vapid.json').privateKey);
});

test('scheduleMoment validates time and text', () => {
  const ok = moments.scheduleMoment({ when: '2030-07-01T09:00', text: '  Good luck today!  ', action: { type: 'open_skill', skillId: 'x' } });
  assert.equal(ok.ok, true);
  assert.match(ok.id, /^t[a-z0-9]+$/);
  assert.equal(ok.repeat, null);
  const stored = env.readJSON('moments.json').find((m) => m.id === ok.id);
  assert.equal(stored.at, '2030-07-01T14:00:00.000Z', '09:00 Chicago summer time');
  assert.equal(stored.text, 'Good luck today!');
  assert.equal(stored.status, 'scheduled');
  assert.deepEqual(stored.action, { type: 'open_skill', skillId: 'x' });

  assert.match(moments.scheduleMoment({ when: '2020-01-01T09:00', text: 'too late' }).error, /already passed/);
  assert.match(moments.scheduleMoment({ when: 'next tuesday', text: 'hm' }).error, /YYYY-MM-DDTHH:MM/);
  assert.match(moments.scheduleMoment({ when: '2030-07-01T09:00', text: '   ' }).error, /What should you say/);
  assert.match(moments.scheduleMoment({}).error, /YYYY-MM-DDTHH:MM/);
  assert.equal(moments.scheduleMoment({ when: '2030-07-01T09:00', text: 'x', repeat: 'hourly' }).repeat, null, 'unknown repeat is dropped');
  assert.equal(moments.scheduleMoment({ when: '2030-07-01T09:00', text: 'x', repeat: 'weekly' }).repeat, 'weekly');
  const long = moments.scheduleMoment({ when: '2030-07-01T09:00', text: 'y'.repeat(1000) });
  assert.equal(env.readJSON('moments.json').find((m) => m.id === long.id).text.length, 400);
});

test('upcomingMoments is sorted by time and hides cancelled ones; cancelMoment', () => {
  const late = moments.scheduleMoment({ when: '2032-01-01T09:00', text: 'third' });
  const early = moments.scheduleMoment({ when: '2029-01-01T09:00', text: 'first' });
  const gone = moments.scheduleMoment({ when: '2029-06-01T09:00', text: 'cancelled' });
  assert.deepEqual(moments.cancelMoment(gone.id), { ok: true });
  assert.equal(moments.cancelMoment(gone.id).ok, false, 'cannot cancel twice');
  assert.equal(moments.cancelMoment('tnosuchid').ok, false);
  const up = moments.upcomingMoments();
  const ats = up.map((m) => m.at);
  assert.deepEqual(ats, [...ats].sort());
  assert.equal(up[0].id, early.id);
  assert.equal(up.at(-1).id, late.id);
  assert.ok(!up.some((m) => m.id === gone.id));
  assert.equal(typeof up[0].when, 'string');
});

test('at most 200 scheduled moments', () => {
  const have = moments.upcomingMoments().length;
  for (let i = have; i < 200; i++) assert.equal(moments.scheduleMoment({ when: '2031-02-03T10:00', text: `n${i}` }).ok, true);
  assert.match(moments.scheduleMoment({ when: '2031-02-03T10:00', text: 'one too many' }).error, /Too many/);
  moments.cancelMoment(moments.upcomingMoments()[0].id);
  assert.equal(moments.scheduleMoment({ when: '2031-02-03T10:00', text: 'room again' }).ok, true);
});

test('addPushSubscription accepts only https endpoints with keys', () => {
  const keys = { p256dh: 'BOr' + 'a'.repeat(84), auth: 'abcdefghijklmnop' };
  const bad = [
    null,
    {},
    { endpoint: 'http://127.0.0.1:9/push', keys },
    { endpoint: 'javascript:alert(1)', keys },
    { endpoint: 'https://127.0.0.1:9/push' },
    { endpoint: 'https://127.0.0.1:9/push', keys: { p256dh: keys.p256dh } },
    { endpoint: 'https://127.0.0.1:9/push', keys: { auth: keys.auth } },
  ];
  for (const sub of bad) assert.throws(() => moments.addPushSubscription(sub, 'phone'), /Not a push subscription/, JSON.stringify(sub));
  assert.equal(moments.pushDevices(), 0);

  // Loopback endpoints only: nothing in this file ever sends a real push.
  assert.equal(moments.addPushSubscription({ endpoint: 'https://127.0.0.1:9/a', keys }, 'phone').ok, true);
  moments.addPushSubscription({ endpoint: 'https://127.0.0.1:9/a', keys }, 'phone again');
  assert.equal(moments.pushDevices(), 1, 'the same endpoint replaces the old entry');
  for (let i = 0; i < 12; i++) moments.addPushSubscription({ endpoint: `https://127.0.0.1:9/d${i}`, keys }, `d${i}`);
  assert.equal(moments.pushDevices(), 10, 'keeps the 10 newest');
  for (const s of env.readJSON('push.json')) moments.removePushSubscription(s.endpoint);
  assert.equal(moments.pushDevices(), 0);
});

test('deliver while she is talking: he says it, the inbox item is marked seen', async () => {
  liveCount = 1;
  appCount = 1;
  notes.length = events.length = 0;
  const how = await moments.deliver({ kind: 'reminder', text: 'Time to water the basil', voiceNote: '(Keep it short.)' });
  assert.equal(how, 'voice');
  assert.equal(notes.length, 1);
  assert.match(notes[0], /Time to water the basil/);
  assert.match(notes[0], /not words from Sam/);
  assert.match(notes[0], /\(Keep it short\.\)$/);
  assert.equal(events.length, 1);
  assert.equal(events[0].event, 'moment');
  assert.equal(events[0].data.spoken, true);
  const item = moments.inbox().at(-1);
  assert.equal(item.text, 'Time to water the basil');
  assert.equal(item.kind, 'reminder');
  assert.equal(item.seen, true);
  assert.equal(moments.unseen().length, 0);
});

test('deliver when not talking: broadcast + unseen inbox item; "app" or "push" by open apps', async () => {
  liveCount = 0;
  appCount = 1;
  notes.length = events.length = 0;
  assert.equal(await moments.deliver({ kind: 'note', text: 'A card for the open app', action: { type: 'open_skill', skillId: 'honey' } }), 'app');
  assert.equal(notes.length, 0, 'no voice note');
  assert.equal(events.length, 1);
  assert.equal(events[0].data.spoken, undefined);
  assert.deepEqual(events[0].data.action, { type: 'open_skill', skillId: 'honey' });
  appCount = 0;
  assert.equal(await moments.deliver({ text: 'A notification' }), 'push');
  assert.deepEqual(
    moments.unseen().map((x) => x.text),
    ['A card for the open app', 'A notification'],
  );
  assert.equal((await moments.deliver({ text: 'z'.repeat(2000) }), moments.inbox().at(-1).text.length), 600);
});

test('markSeen by id and "all"; the inbox keeps the newest 60', async () => {
  const [first] = moments.unseen();
  moments.markSeen([first.id]);
  assert.ok(!moments.unseen().some((x) => x.id === first.id));
  assert.ok(moments.unseen().length > 0);
  moments.markSeen('all');
  assert.equal(moments.unseen().length, 0);
  for (let i = 0; i < 65; i++) await moments.deliver({ text: `bulk ${i}` });
  const box = moments.inbox();
  assert.equal(box.length, 60);
  assert.equal(box.at(-1).text, 'bulk 64');
});
