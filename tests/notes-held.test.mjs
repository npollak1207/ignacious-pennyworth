// He does not let his own notes pile up: after two days without her, no good-morning note (the weekly check-in
// invites her back instead), and while three of his notes from the last two weeks are unread, the notes he thinks
// of himself wait. Her reminders always come.
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const env = isolate('notes-held', { config: { ...QUIET_CONFIG, budget: { dailyUsd: 5, perBuildUsd: 0.05 }, proactive: { ...QUIET_CONFIG.proactive, morning: true } } });
after(() => env.cleanup());
const moments = await load('server/moments.js');
const DAY = 86400_000;
fs.mkdirSync(env.file('memory'), { recursive: true });
const said = (ago) => fs.writeFileSync(env.file('memory', 'history.json'), JSON.stringify([{ role: 'user', text: 'hi', at: new Date(Date.now() - ago).toISOString() }]));
const box = (items) => fs.writeFileSync(env.file('inbox.json'), JSON.stringify(items));

test('no good-morning note after two days without her; it comes back when she opens him', () => {
  said(3 * DAY);
  assert.equal(moments.routineOn('morning-hello'), false, 'three days away');
  moments.sawHer();
  assert.ok(Date.now() - moments.lastVisitAt() < 60_000);
  assert.equal(moments.routineOn('morning-hello'), true, 'she opened him');
  said(60_000);
  assert.equal(moments.routineOn('morning-hello'), true, 'a chat counts too');
});

test('while three of his notes are unread, the notes he thinks of himself wait; her reminders do not', async () => {
  const at = new Date().toISOString();
  box([1, 2, 3].map((n) => ({ id: `n${n}`, kind: 'morning', text: 'Good morning', at, seen: false })));
  assert.equal(moments.holdingNotes(), true);
  assert.equal(await moments.deliver({ kind: 'morning', text: 'Good morning again' }), 'held');
  assert.equal(await moments.deliver({ kind: 'checkin', text: 'Come say hi' }), 'held');
  assert.equal(moments.inbox().length, 3, 'nothing added');
  assert.notEqual(await moments.deliver({ kind: 'reminder', text: 'Call the dentist' }), 'held');
  assert.equal(moments.inbox().at(-1).text, 'Call the dentist');

  // she reads them: his notes come again
  moments.markSeen('all');
  assert.equal(moments.holdingNotes(), false);
  assert.notEqual(await moments.deliver({ kind: 'morning', text: 'Good morning' }), 'held');

  // unread ones older than two weeks do not hold anything
  const old = new Date(Date.now() - 20 * DAY).toISOString();
  box([1, 2, 3, 4].map((n) => ({ id: `o${n}`, kind: 'morning', text: 'Old', at: old, seen: false })));
  assert.equal(moments.holdingNotes(), false);
});
