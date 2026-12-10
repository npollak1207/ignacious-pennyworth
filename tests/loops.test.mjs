// Open loops: things she mentions she is waiting on become "how did it go?" moments, unless one like it
// is already planned, at waking hours only, at most two a day (counting the calendar's). The fast model
// that finds them is stubbed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { isolate, load } from './helpers/env.mjs';

const env = isolate('loops', {
  config: {
    herName: 'Sam',
    timezone: 'America/Chicago',
    budget: { dailyUsd: 1, perBuildUsd: 0.05 },
    proactive: { morning: false, checkins: false, ideas: false, outfits: false, bedtime: false, morningAt: '08:30' },
    keepAwake: false,
  },
});
after(() => env.cleanup());

const loops = await load('server/loops.js');
const memory = await load('server/memory.js');
const moments = await load('server/moments.js');
const { zonedToDate } = await load('server/clock.js');

const TZ = 'America/Chicago';
const dayIn = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + n * 86400_000));
let calls = [];
let answer = [];
loops.finder.find = async (args) => {
  calls.push(args);
  return answer;
};
const followUps = () => moments.upcomingMoments().filter((m) => m.by === 'follow-up');

test('a short hello is not worth a look', async () => {
  memory.addTurn('user', 'hi!', { via: 'text', newTurn: true });
  memory.addTurn('bear', 'Hello, Sam!', { via: 'text', newTurn: true });
  assert.deepEqual(await loops.extractOpenLoops(), []);
  assert.equal(calls.length, 0);
});

test('what she is waiting on becomes a follow-up at the time given; bad times are skipped', async () => {
  const d2 = dayIn(2);
  memory.addTurn('user', `My driving test is on ${d2} at two, I am so nervous about it.`, { via: 'voice', newTurn: true });
  memory.addTurn('bear', 'You will do brilliantly.', { via: 'voice', newTurn: true });
  answer = [
    { about: 'driving test', when: `${d2}T14:00`, followUp: `${d2}T16:00`, question: 'How did the driving test go?' },
    { about: 'something past', when: dayIn(-1), followUp: `${dayIn(-1)}T16:00`, question: 'How was it?' },
    { about: 'far away', when: dayIn(60), followUp: `${dayIn(60)}T16:00`, question: 'How was it?' },
    { about: 'late night', when: d2, followUp: `${d2}T23:30`, question: 'How was it?' },
    { about: 'no time', when: d2, followUp: d2, question: 'How was it?' },
    { about: 'no question', when: d2, followUp: `${d2}T18:00`, question: '' },
  ];
  const planned = await loops.extractOpenLoops();
  assert.equal(calls.length, 1);
  assert.match(calls[0].transcript, /Sam: My driving test/);
  assert.match(calls[0].transcript, /Bear: You will do brilliantly/);
  assert.match(calls[0].transcript, /^Sam: hi!/, 'a little of what came before, for context');
  assert.equal(planned.length, 1);
  const fu = followUps();
  assert.equal(fu.length, 1);
  assert.equal(fu[0].text, 'How did the driving test go?');
  assert.equal(fu[0].kind, 'checkin');
  assert.equal(Date.parse(fu[0].at), +zonedToDate(`${d2}T16:00`, TZ));
});

test('nothing new since the last look: the model is not asked again', async () => {
  calls = [];
  assert.deepEqual(await loops.extractOpenLoops(), []);
  assert.equal(calls.length, 0);
});

test('already planned (by an earlier chat or a reminder) is not planned twice; a calendar heads-up does not count', async () => {
  const d3 = dayIn(3);
  moments.scheduleMoment({ when: `${d3}T09:30`, text: 'Just a heads-up: Dentist starts in 30 minutes, at 10:00 AM.', kind: 'reminder', by: 'calendar' });
  moments.scheduleMoment({ when: `${d3}T18:00`, text: 'Ask Sam how the cello lesson went', kind: 'reminder', by: 'bear' });
  memory.addTurn('user', 'Also the dentist on Thursday, and my first cello lesson, and the driving test again.', { via: 'text', newTurn: true });
  answer = [
    { about: 'dentist appointment', when: `${d3}T10:00`, followUp: `${d3}T12:00`, question: 'How was the dentist?' },
    { about: 'first cello lesson', when: d3, followUp: `${d3}T18:30`, question: 'How was your first cello lesson?' },
    { about: 'driving test', when: dayIn(2), followUp: `${dayIn(2)}T17:00`, question: 'Did the driving test go well?' },
  ];
  calls = [];
  const planned = await loops.extractOpenLoops();
  assert.match(calls[0].transcript, /driving test is on/, 'a little of what came before is included');
  assert.deepEqual(planned.map((p) => p.about), ['dentist appointment']);
});

test('at most two follow-ups a day, counting the calendar’s', async () => {
  const d5 = dayIn(5);
  moments.scheduleMoment({ when: `${d5}T12:00`, text: 'How did the interview go?', kind: 'checkin', by: 'calendar-followup' });
  memory.addTurn('user', 'On that day I have a haircut, a job fair and a vet visit for the cat.', { via: 'text', newTurn: true });
  answer = [
    { about: 'haircut', when: d5, followUp: `${d5}T15:00`, question: 'How did the haircut turn out?' },
    { about: 'job fair', when: d5, followUp: `${d5}T17:00`, question: 'How was the job fair?' },
    { about: 'vet visit', when: d5, followUp: `${d5}T19:00`, question: 'How did the vet visit go?' },
  ];
  const planned = await loops.extractOpenLoops();
  assert.deepEqual(planned.map((p) => p.about), ['haircut']);
  assert.equal(env.readJSON('loops.json').loops.length, 3);
});
