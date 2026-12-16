// Trying again (server/selfwork.js): when work on himself does not work out, whatever the reason, he tries again
// later. Here: what she asks for while he is busy waits its turn; work cut off by a restart is tried again soon
// (a restart is not counted as a try); a plan's step cut off by a restart goes again, and the plan does not stop;
// with today's money used up, the next try waits. No real work starts here (selfwork.test.mjs runs real work).
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const env = isolate('selfagain', { config: { ...QUIET_CONFIG, budget: { dailyUsd: 5, perBuildUsd: 0.05 } } });
const sw = await load('server/selfwork.js');
const { updateConfig, config } = await load('server/config.js');
after(() => env.cleanup());

const jobsFile = path.join(env.data, 'self', 'jobs.json');
const near = (a, b, ms = 60_000) => Math.abs(a - b) < ms;
function jobs(list) {
  fs.mkdirSync(path.dirname(jobsFile), { recursive: true });
  fs.writeFileSync(jobsFile, JSON.stringify(list));
  sw._test.reset();
}
const read = () => JSON.parse(fs.readFileSync(jobsFile, 'utf8'));

test('the waits grow: half an hour, 6 hours, a day, 3 days, a week', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(sw.againWait), [1800_000, 6 * 3600_000, 86400_000, 3 * 86400_000, 7 * 86400_000, 7 * 86400_000]);
  assert.equal(sw.TRIES, 6);
  assert.equal(sw.againNote(0, 'x'), '');
  assert.match(sw.againNote(2, 'The test kept timing out.'), /tried this 2 times before .* What went wrong last time: The test kept timing out\./);
});

test('what she asks for while he is busy waits its turn, and goes first when he is free', () => {
  jobs([{ id: 'wbusy', goal: 'Something else', origin: 'idea', status: 'working', started: Date.now(), feed: [] }]);
  const r = sw.startOrLater({ goal: 'Make your hello warmer' });
  assert.equal(r.ok, true);
  assert.equal(r.later, true);
  assert.equal(r.why, 'busy');
  const e = sw.againList().find((x) => x.goal === 'Make your hello warmer');
  assert.ok(e);
  assert.equal(e.origin, 'her');
  assert.equal(e.tries, 0);
  assert.ok(e.at <= Date.now());
  assert.equal(sw.tryAgainTick(), null, 'not while he is busy');
  // (asking again does not queue it twice)
  sw.startOrLater({ goal: 'Make your hello warmer' });
  assert.equal(sw.againList().filter((x) => x.goal === 'Make your hello warmer').length, 1);
});

test('work cut off by a restart is tried again soon, without counting it as a try; a plan step goes again and the plan goes on', () => {
  fs.rmSync(path.join(env.data, 'self', 'again.json'), { force: true });
  const now = Date.now();
  jobs([
    { id: 'wplan', goal: 'Greet her, in steps', origin: 'her', status: 'plan', started: now - 9e5, feed: [], plan: { state: 'going', steps: [{ title: 'one', state: 'applied', job: 'ws0', tries: 1 }, { title: 'two', state: 'working', job: 'ws1', tries: 1 }] } },
    { id: 'ws1', goal: 'step two', origin: 'her', status: 'working', planOf: 'wplan', step: 1, started: now - 6e5, feed: [], branch: 'self/ws1', wt: path.join(env.data, 'nope1') },
    { id: 'wher', goal: 'Say goodnight more softly', what: 'a softer goodnight', origin: 'her', status: 'working', tryN: 2, baseGoal: 'Say goodnight more softly', capUsd: 3, started: now - 3e5, feed: [], branch: 'self/wher', wt: path.join(env.data, 'nope2') },
  ]);
  sw._test.restarted();
  const list = read();
  const her = list.find((j) => j.id === 'wher');
  assert.equal(her.status, 'stopped');
  const e = sw.againList().find((x) => x.goal === 'Say goodnight more softly');
  assert.ok(e, 'queued again');
  assert.equal(e.tries, 1, 'the restart did not count as a try');
  assert.equal(e.restarts, 1);
  assert.equal(e.what, 'a softer goodnight');
  assert.ok(near(e.at, now + 5 * 60_000));
  const plan = list.find((j) => j.id === 'wplan');
  assert.equal(plan.plan.state, 'going');
  assert.equal(plan.plan.next, 1);
  assert.equal(plan.plan.steps[1].state, 'again');
  assert.equal(plan.plan.steps[1].tries, 0);
  assert.ok(near(plan.plan.retryAt, now + 5 * 60_000));
  assert.equal(sw.resumePlans(), null, 'not before its time');
});

test("with today's money for it used up, the next try waits a few hours", () => {
  updateConfig({ budget: { dailyUsd: 5, perBuildUsd: 0.05, selfDailyUsd: 0 } });
  try {
    jobs([]);
    const before = sw.againList().find((x) => x.goal === 'Say goodnight more softly');
    fs.writeFileSync(path.join(env.data, 'self', 'again.json'), JSON.stringify([{ ...before, at: Date.now() - 1000 }]));
    assert.equal(sw.tryAgainTick(), null);
    const after = sw.againList()[0];
    assert.ok(near(after.at, Date.now() + 3 * 3600_000), 'a few hours later');
    // (switched off in config.json: nothing is tried)
    config().selfWork = false;
    fs.writeFileSync(path.join(env.data, 'self', 'again.json'), JSON.stringify([{ ...after, at: Date.now() - 1000 }]));
    assert.equal(sw.tryAgainTick(), null);
    assert.ok(sw.againList()[0].at < Date.now(), 'left as it was');
  } finally {
    delete config().selfWork;
    updateConfig({ budget: { dailyUsd: 5, perBuildUsd: 0.05, selfDailyUsd: 2 } });
  }
});

test("what stopped him reads as plain words for her, never Google's raw error", () => {
  const raw = (code, message) => new Error(JSON.stringify({ error: { code, message, status: 'X' } }));
  assert.equal(sw.plainError(raw(402, 'Your prepayment credits are depleted.')), 'My allowance with Google for thinking had run out.');
  assert.equal(sw.plainError(raw(429, 'Resource has been exhausted (e.g. check quota).')), 'Google asked me to slow down for a while.');
  assert.equal(sw.plainError(raw(503, 'The model is overloaded.')), "Google's side was not answering.");
  assert.equal(sw.plainError(new TypeError('fetch failed')), "Google's side was not answering.");
  assert.equal(sw.plainError(new Error('x is not a function')), 'Something went wrong on my side.');
  for (const e of [raw(402, 'a'), raw(500, 'b'), new Error('{"error":{"code":400}}')]) assert.doesNotMatch(sw.plainError(e), /[{}"]/);
});
