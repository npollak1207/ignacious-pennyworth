// Deep thinking: daily caps in count and dollars, the big model answering in time, the fast model as a backup
// when the big one is rate limited, slow or failing, and her interrupting. The model calls are stubbed.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isolate, load } from './helpers/env.mjs';

const env = isolate('think', {
  config: {
    herName: 'Sam',
    timezone: 'America/Chicago',
    budget: { dailyUsd: 5, perBuildUsd: 0.05 },
    proactive: { morning: false, checkins: false, ideas: false, outfits: false, bedtime: false, morningAt: '08:30' },
    keepAwake: false,
  },
});
after(() => env.cleanup());

const think = await load('server/think.js');
const { config } = await load('server/config.js');
const BIG = config().models.chat;
const FAST = config().models.fast;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Waits like a model call, and stops when aborted (as the real SDK call does).
const wait = (ms, signal) =>
  new Promise((res, rej) => {
    const t = setTimeout(res, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      rej(new Error('aborted'));
    });
  });
const usage = { promptTokenCount: 1000, candidatesTokenCount: 200 };
const answer = (text) => ({ text: JSON.stringify({ answer: text, ask_back: '' }), usage });
let calls = [];
const plan = {};
think.thinker.ask = async (o) => {
  calls.push(o);
  return plan[o.model](o);
};

beforeEach(() => {
  calls = [];
  fs.rmSync(env.file('think.json'), { force: true });
  fs.rmSync(env.file('usage.json'), { force: true });
  config().think = { perDay: 20, usdPerDay: 1, timeoutSec: 5, hedgeSec: 0.05, preferBigSec: 0.3 };
});

test('the big model answers when it is quick enough, with high thinking', async () => {
  plan[BIG] = async () => answer('Take the Northwind job: more money and room to grow.');
  plan[FAST] = async () => answer('fast');
  const r = await think.thinkDeeply({ question: 'Which job should I take?', brief: 'She has two offers.' });
  assert.equal(r.ok, true);
  assert.equal(r.model, BIG);
  assert.equal(r.fellBack, false);
  assert.match(r.answer, /Northwind/);
  assert.equal(calls[0].level, 'HIGH');
  assert.match(calls[0].prompt, /She has two offers/);
  assert.equal(think.thinkToday().n, 1);
});

test('a rate-limited big model hands over to the fast one at once, and rests for a while', async () => {
  plan[BIG] = async () => {
    throw Object.assign(new Error('429 RESOURCE_EXHAUSTED quota exceeded, retryDelay": "30s'), { status: 429 });
  };
  plan[FAST] = async () => answer('Ten per cent a week gets you to about 8 km.');
  const t0 = Date.now();
  const r = await think.thinkDeeply({ question: 'Will I reach 10K?' });
  assert.equal(r.ok, true);
  assert.equal(r.model, FAST);
  assert.equal(r.fellBack, true);
  assert.ok(Date.now() - t0 < 1000);
  assert.ok(think.restUntil(BIG) > Date.now() + 20_000, 'the big model rests after a 429');
  // The next deep thought goes straight to the fast model.
  calls = [];
  const r2 = await think.thinkDeeply({ question: 'And by Christmas?' });
  assert.equal(r2.model, FAST);
  assert.deepEqual(
    calls.map((c) => c.model),
    [FAST],
  );
  assert.equal(think.thinkToday().fast, 2);
});

test('a slow big model: the backup starts after the hedge time and its answer is used after preferBigSec', async () => {
  let bigAborted = false;
  plan[BIG] = async (o) => {
    o.signal.addEventListener('abort', () => (bigAborted = true));
    await wait(4000, o.signal);
    return answer('big, too late');
  };
  plan[FAST] = async () => answer('The fast answer.');
  const t0 = Date.now();
  const r = await think.thinkDeeply({ question: 'Plan my week?' });
  const ms = Date.now() - t0;
  assert.equal(r.answer, 'The fast answer.');
  assert.ok(ms >= 250 && ms < 1500, `took ${ms} ms`);
  assert.equal(calls[1].level, 'MEDIUM');
  await sleep(10);
  assert.equal(bigAborted, true, 'the big model is stopped once an answer is chosen');
});

test('the big answer still wins if it arrives before preferBigSec, even when the backup was quicker', async () => {
  plan[BIG] = async (o) => {
    await wait(200, o.signal);
    return answer('The careful answer.');
  };
  plan[FAST] = async () => answer('The quick answer.');
  const r = await think.thinkDeeply({ question: 'Hmm?' });
  assert.equal(r.answer, 'The careful answer.');
  assert.equal(r.fellBack, false);
});

test('when both fail he gets a note to answer briefly himself', async () => {
  plan[BIG] = async () => {
    throw new Error('503 overloaded');
  };
  plan[FAST] = async () => {
    throw new Error('503 overloaded');
  };
  const r = await think.thinkDeeply({ question: 'Anything?' });
  assert.equal(r.ok, false);
  assert.match(r.note, /best short answer/);
});

test('nothing comes back in time: cut off at timeoutSec', async () => {
  config().think = { perDay: 20, usdPerDay: 1, timeoutSec: 5, hedgeSec: 0.05, preferBigSec: 0.1 };
  plan[BIG] = async (o) => wait(20_000, o.signal);
  plan[FAST] = async (o) => wait(20_000, o.signal);
  const t0 = Date.now();
  const r = await think.thinkDeeply({ question: 'Slow?' });
  assert.equal(r.ok, false);
  assert.ok(Date.now() - t0 < 6000);
});

test('her interrupting cancels the thought', async () => {
  plan[BIG] = async (o) => wait(3000, o.signal);
  plan[FAST] = async (o) => wait(3000, o.signal);
  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), 50);
  const r = await think.thinkDeeply({ question: 'Never mind', signal: ctl.signal });
  assert.deepEqual(r, { ok: false, error: 'cancelled' });
});

test('daily caps: the number of deep thoughts', async () => {
  config().think = { perDay: 2, usdPerDay: 5, timeoutSec: 5, hedgeSec: 1, preferBigSec: 2 };
  plan[BIG] = async () => answer('ok');
  assert.equal((await think.thinkDeeply({ question: 'one' })).ok, true);
  assert.equal((await think.thinkDeeply({ question: 'two' })).ok, true);
  const r = await think.thinkDeeply({ question: 'three' });
  assert.equal(r.ok, false);
  assert.equal(r.capped, true);
  assert.match(r.note, /tomorrow/);
  assert.equal(calls.length, 2, 'no model call once capped');
  assert.equal(think.canThink().why, 'count');
});

test('daily caps: dollars', async () => {
  config().think = { perDay: 50, usdPerDay: 0.001, timeoutSec: 5, hedgeSec: 1, preferBigSec: 2 };
  plan[BIG] = async () => ({ text: JSON.stringify({ answer: 'pricey' }), usage: { promptTokenCount: 100_000, candidatesTokenCount: 10_000 } });
  assert.equal((await think.thinkDeeply({ question: 'one' })).ok, true);
  assert.ok(think.thinkToday().usd > 0.001);
  assert.equal(think.canThink().why, 'dollars');
  assert.equal((await think.thinkDeeply({ question: 'two' })).capped, true);
});

test('limits come from config with sensible defaults', () => {
  config().think = undefined;
  const l = think.thinkLimits();
  assert.equal(l.perDay, think.THINK_DEFAULTS.perDay);
  assert.equal(l.usdPerDay, think.THINK_DEFAULTS.usdPerDay);
  assert.equal(l.timeoutMs, 25_000);
  config().think = { timeoutSec: 999 };
  assert.equal(think.thinkLimits().timeoutMs, 60_000, 'never more than a minute');
});

test('answers are plain spoken text', () => {
  assert.deepEqual(think.parse('{"answer":"Yes, **do it** 😊","ask_back":"When?"}'), { answer: 'Yes, **do it**', ask_back: 'When?' });
  assert.equal(think.parse('Not JSON, *just* words').answer, 'Not JSON, just words');
  assert.equal(think.parse('').answer, '');
});

test('an empty question is refused without a model call', async () => {
  assert.equal((await think.thinkDeeply({ question: '  ' })).ok, false);
  assert.equal(calls.length, 0);
});
