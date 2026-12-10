// server/doctor.js: errors from her side are collected per skill version, noise is ignored, and a self-repair
// build is only considered for a live version. This data folder has a $0 budget, so even the live-skill case
// stops at the budget check and can never start a real build. setTimeout is mocked so the repair check runs
// when we say so.
import { isolate, load } from './helpers/env.mjs';
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';

const env = isolate('doctor');
const skills = await load('server/skills.js');
const { reportError, doctorStatus } = await load('server/doctor.js');
const builder = await load('server/builder.js');
mock.timers.enable({ apis: ['setTimeout'] });
after(() => {
  mock.timers.reset();
  env.cleanup();
});

const record = (sid) => env.readJSON('doctor.json').skills[sid];

const draft = skills.createSkill({ name: 'Draft game' }); // never live
skills.startVersion(draft.id, 'b1', 'x');
skills.finishVersion(draft.id, 1, { ok: true, summary: 'x' });

test('unknown skills, empty messages and browser noise are ignored', () => {
  assert.deepEqual(reportError('no-such-skill', 1, 'TypeError: boom'), { ok: true, ignored: true });
  assert.deepEqual(reportError(draft.id, 1, '   '), { ok: true, ignored: true });
  for (const noise of ['ResizeObserver loop completed with undelivered notifications.', 'Script error.', 'AbortError: The operation was aborted', 'NotAllowedError: play() failed because the user did not interact', 'The play() request was interrupted by a call to pause()']) {
    assert.equal(reportError(draft.id, 1, noise).ignored, true, noise);
  }
  assert.throws(() => env.readJSON('doctor.json'), /ENOENT/, 'nothing was written');
});

test('repeats of the same error are counted per version (whitespace-normalised)', () => {
  assert.deepEqual(reportError(draft.id, 1, 'TypeError: score is undefined'), { ok: true });
  reportError(draft.id, '1', 'TypeError:   score\n is undefined');
  reportError(draft.id, 1, 'TypeError: score is undefined', 'ability');
  reportError(draft.id, 1, 'RangeError: bad index');
  const rec = record(draft.id);
  assert.equal(rec.version, 1);
  assert.equal(rec.errors.length, 2);
  assert.equal(rec.errors[0].msg, 'TypeError: score is undefined');
  assert.equal(rec.errors[0].count, 3);
  assert.equal(rec.errors[0].where, 'app', 'where the error was first seen');
  assert.equal(rec.errors[1].count, 1);
  assert.deepEqual(doctorStatus(), [{ skill: draft.id, version: 1, errors: 2, repairing: null, lastRepairAt: null }]);
});

test('a new version starts a fresh error list; only the newest 12 kinds are kept; messages are clipped', () => {
  reportError(draft.id, 2, 'TypeError: something else');
  let rec = record(draft.id);
  assert.equal(rec.version, 2);
  assert.deepEqual(
    rec.errors.map((e) => [e.msg, e.count]),
    [['TypeError: something else', 1]],
  );
  for (let i = 0; i < 15; i++) reportError(draft.id, 2, `Error number ${i}`);
  rec = record(draft.id);
  assert.equal(rec.errors.length, 12);
  assert.equal(rec.errors.at(-1).msg, 'Error number 14');
  reportError(draft.id, 2, `Error: ${'x'.repeat(1000)}`);
  assert.equal(record(draft.id).errors.at(-1).msg.length, 300);
});

test('the repair check never builds a version that is not live', () => {
  for (let i = 0; i < 5; i++) reportError(draft.id, 1, 'TypeError: keeps failing');
  mock.timers.tick(2000); // runs the delayed repair checks
  assert.equal(builder.activeBuilds().length, 0);
  assert.equal(record(draft.id).repairBuild, undefined);
  assert.equal(record(draft.id).lastRepairAt, undefined);
});

test('a live skill that keeps failing still does not start a build when the budget is used up', () => {
  const live = skills.createSkill({ name: 'Live game' });
  skills.startVersion(live.id, 'b2', 'x');
  skills.finishVersion(live.id, 1, { ok: true, summary: 'x' });
  skills.approve(live.id, 1);
  reportError(live.id, undefined, 'TypeError: a');
  reportError(live.id, null, 'TypeError: a');
  assert.equal(record(live.id).version, 1, 'falls back to the live version');
  assert.equal(record(live.id).errors[0].count, 2);
  mock.timers.tick(2000);
  assert.equal(builder.activeBuilds().length, 0);
  assert.equal(record(live.id).repairBuild, undefined);
  assert.deepEqual(env.readJSON('doctor.json').repairsByDay, {});
});
