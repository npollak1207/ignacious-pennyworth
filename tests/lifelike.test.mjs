// Feeling alive between conversations: how lively he is over the day (energy.js, the same for his body and his
// words), his own life going on (hisday.js: a book chapter by chapter, a scarf row by row, the robin, the week's
// fascination), his hello when she opens the app (hello.js, and the line that stops him greeting her twice), and
// typed chats reaching his diary (reflect.js typedDiary).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { isolate, load } from './helpers/env.mjs';

const env = isolate('lifelike', {
  config: {
    herName: 'Sam',
    bearName: 'Ignacious',
    timezone: 'America/Chicago',
    budget: { dailyUsd: 1, perBuildUsd: 0.05 },
    proactive: { morning: false, checkins: false, ideas: false, outfits: false, bedtime: false, morningAt: '08:30' },
    keepAwake: false,
    starters: false,
  },
});
after(() => env.cleanup());

const { energyAt, energyWord } = await import('../public/js/energy.js');
const day = await load('server/hisday.js');
const sit = await load('server/situation.js');
const hi = await load('server/hello.js');
const mem = await load('server/memory.js');
const reflect = await load('server/reflect.js');
const DAY = 86400_000;
// a moment at a given hour in her time zone (Chicago, December: UTC-6)
const at = (hh, mm = 0, d = 11) => Date.UTC(2026, 11, d, hh + 6, mm);

test('his energy has the shape of a day: sleepy at night, brightest late in the morning, a dip after lunch', () => {
  const e = (h) => energyAt(h, { day: '2026-12-11' });
  assert.ok(e(3) < 0.35 && e(23.5) < 0.4, `night ${e(3)} ${e(23.5)}`);
  assert.ok(e(11) > 0.9, `late morning ${e(11)}`);
  assert.ok(e(14.5) < e(11) - 0.2 && e(14.5) < e(17), 'the afternoon dip');
  assert.ok(e(7) < e(9) && e(9) < e(11), 'waking up slowly');
  assert.equal(e(10.3), e(10.3), 'the same moment, the same answer');
  assert.notEqual(energyAt(11, { day: '2026-12-11' }), energyAt(11, { day: '2026-12-12' }), 'each day a little different');
  assert.equal(energyAt(3, { day: '2026-12-11' }), energyAt(3, { day: '2026-12-12' }), 'but asleep is asleep');
  assert.ok(energyAt(11, { weather: 'rain' }) < energyAt(11, { weather: 'clear' }), 'a grey day is cosier');
  assert.deepEqual([0.2, 0.4, 0.6, 0.85, 1].map(energyWord), ['sleepy', 'drowsy', 'mellow', 'awake', 'bright']);
  // his words follow the same curve (only when it is not his everyday self)
  assert.match(sit.energyLine(at(23, 40), 'America/Chicago', ''), /^How you feel right now: (sleepy|drowsy)/);
  assert.equal(sit.energyLine(at(17, 0), 'America/Chicago', ''), '');
});

test('his own life goes on: chapters and rows with time, a finished book, what she saw him do', () => {
  const t0 = at(9);
  const first = day.hisDayFacts(t0);
  assert.equal(first.book.title, 'Treasure Island');
  assert.equal(first.book.chapter, 1);
  // two days later: about three chapters on, the scarf longer
  const later = day.hisDayFacts(t0 + 2 * DAY);
  assert.equal(later.book.chapter, 4);
  assert.equal(later.scarf.rows, first.scarf.rows + 24);
  assert.ok(later.book.favourite, 'a favourite bit, once he is into it');
  // what she saw him do counts too
  assert.ok(day.didPastime('knit', 70, t0 + 2 * DAY).ok);
  assert.equal(day.hisDayFacts(t0 + 2 * DAY).scarf.rows, later.scarf.rows + 10);
  assert.equal(day.didPastime('knit', 2, t0 + 2 * DAY).ok, false, 'a moment is not knitting');
  assert.equal(day.didPastime('juggling', 60, t0 + 2 * DAY).ok, false, 'only what he really does');
  // three weeks on, the book is done and the next has begun
  const weeks = day.hisDayFacts(t0 + 23 * DAY);
  assert.equal(weeks.book.title, 'The Wind in the Willows');
  assert.equal(weeks.finished?.title, 'Treasure Island');
  const line = day.hisDayLine({ now: t0 + 23 * DAY });
  assert.match(line, /^Your own life, which goes on while she is away/);
  assert.match(line, /you are reading The Wind in the Willows by Kenneth Grahame, on chapter \d+ of 12/);
  assert.match(line, /you finished Treasure Island \d+ days? ago|you finished Treasure Island today/);
  assert.match(line, /this week you can't stop thinking about /);
  assert.match(day.doingWords('read', t0 + 23 * DAY), /^reading The Wind in the Willows \(you are on chapter \d+\)$/);
  // and he knows it when they talk
  assert.match(sit.situationLines({ now: t0 + 23 * DAY }).join('\n'), /Your own life, which goes on/);
  assert.match(sit.doingLine({ kind: 'knit', ago: 10 }), /knitting a few more rows of your [a-z ]+ scarf/);
});

test('the robin comes now and then, never twice in ten minutes, and its count starts again each day', () => {
  const t = at(10, 0, 20);
  let n = 0;
  for (let i = 0; i < 40; i++) day.didPastime('window', 30, t + i * 11 * 60_000);
  n = day.hisDayFacts(t + 40 * 11 * 60_000).robin;
  assert.ok(n > 3 && n < 40, String(n));
  assert.equal(day.hisDayFacts(t + DAY).robin, 0, 'a new day');
});

test('his hello: one short line that fits the moment, not too often, and he does not greet her twice', async () => {
  const asked = [];
  hi.helloHooks.write = async (o) => (asked.push(o), JSON.stringify({ text: 'There you are! I just finished another chapter. 🙂', face: 'happy' }));
  const now = Date.now();
  const r = await hi.hello({ away: 3 * 3600_000, now });
  assert.equal(r.text, 'There you are! I just finished another chapter.', 'no emoji');
  assert.equal(r.face, 'happy');
  assert.match(asked[0].prompt, /She was away from the app for about 3 hours\./);
  assert.match(asked[0].prompt, /Your own life, which goes on/);
  assert.doesNotMatch(asked[0].prompt, /you said hello/, 'not told about a hello he has not said yet');
  assert.equal((await hi.hello({ away: 3600_000, now: now + 60_000 })).why, 'soon', 'not again a minute later');
  // what she types next carries on from it
  assert.match(sit.situationLines({ now: now + 2 * 60_000 }).join('\n'), /you said hello \(it showed next to you on her screen\): «There you are!/);
  mem.addTurn('user', 'hi bear', { via: 'text', newTurn: true });
  assert.doesNotMatch(sit.situationLines({ now: Date.now() + 60_000 }).join('\n'), /you said hello/, 'once they are talking, it is just the conversation');
  // the next hello is told what he said last time
  await hi.hello({ away: 3600_000, now: now + 10 * 60_000 });
  assert.match(asked[1].prompt, /Your last few hellos \(say something different\): «There you are!/);
  let tries = 0;
  hi.helloHooks.write = async () => (tries++, 'not json');
  assert.equal((await hi.hello({ now: now + 30 * 60_000 })).text, '', 'a garbled answer says nothing');
  assert.equal(tries, 2, 'after asking once more');
  // cut off half-way the first time: asked once more, with more room
  const room = [];
  hi.helloHooks.write = async (o) => (room.push(o.maxOutputTokens), room.length === 1 ? '{"text": "There yo' : JSON.stringify({ text: 'There you are again.', face: 'happy' }));
  assert.equal((await hi.hello({ now: now + 50 * 60_000 })).text, 'There you are again.');
  assert.deepEqual(room, [300, 800]);
});

test('typed chats reach his diary once there is a real conversation, at most every two hours', async () => {
  const before = mem.diary().length;
  assert.equal(await reflect.typedDiary(), null, 'one message is not a conversation');
  for (let i = 0; i < 4; i++) {
    mem.addTurn('user', `typed message ${i}`, { via: 'text', newTurn: true });
    mem.addTurn('bear', `typed answer ${i}`, { via: 'text', newTurn: true });
  }
  // (the diary is written by a model; here, with no budget, it can only try)
  await reflect.typedDiary().catch((e) => assert.match(e.message, /budget|key|network/i));
  assert.equal(mem.diary().length, before);
});
