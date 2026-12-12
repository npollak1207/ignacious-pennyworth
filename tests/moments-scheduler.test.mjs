// The scheduler inside server/moments.js (tick, nextAt for repeats, routines, skills' daily checks), driven by
// mocked Date and timers: we set "now", call initMoments(), advance 5 s so its first tick runs, and look at
// what was delivered and what was rescheduled. Nothing waits on real time.
import { isolate, load, settle } from './helpers/env.mjs';
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const env = isolate('scheduler');
const moments = await load('server/moments.js');
const skills = await load('server/skills.js');
const { runTool } = await load('server/sandbox.js');
await runTool('tools.x = () => 1;', 'x', {}, {}); // load the QuickJS engine before time is frozen

const TZ = 'America/Chicago';
const { zonedToDate } = await load('server/clock.js');
const local = (s) => zonedToDate(s, TZ).getTime();

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: local('2026-03-07T08:58') });
after(() => {
  mock.timers.reset();
  env.cleanup();
});

const delivered = [];
const channels = { apps: () => 1, live: () => 0, broadcast: (e, d) => e === 'moment' && delivered.push(d), note: () => {} };

// Sets the clock, starts the scheduler and lets its first tick (5 s later) finish.
async function tickAt(ms, advance = 5000) {
  mock.timers.setTime(ms);
  moments.initMoments(channels);
  mock.timers.tick(advance);
  await settle(30);
}
const stored = (id) => env.readJSON('moments.json').find((m) => m.id === id);

test('due moments: a one-off is delivered once; daily and weekly repeats keep 09:00 across the DST change', async () => {
  const daily = moments.scheduleMoment({ when: '2026-03-07T09:00', text: 'daily hello', repeat: 'daily' });
  const weekly = moments.scheduleMoment({ when: '2026-03-07T09:00', text: 'weekly hello', repeat: 'weekly' });
  const once = moments.scheduleMoment({ when: '2026-03-07T09:00', text: 'just once' });
  const later = moments.scheduleMoment({ when: '2026-03-07T12:00', text: 'not yet' });

  delivered.length = 0;
  await tickAt(local('2026-03-07T09:01'));
  assert.deepEqual(delivered.map((d) => d.text).sort(), ['daily hello', 'just once', 'weekly hello']);
  assert.equal(stored(once.id).status, 'delivered');
  assert.equal(stored(daily.id).status, 'scheduled');
  assert.equal(stored(daily.id).at, '2026-03-08T14:00:00.000Z', 'Sunday 09:00 CDT');
  assert.equal(stored(weekly.id).at, '2026-03-14T14:00:00.000Z', 'next Saturday 09:00 CDT');
  assert.equal(stored(later.id).status, 'scheduled');
  assert.ok(stored(daily.id).lastDelivered);

  // the next morning the daily one comes again, the one-off does not
  delivered.length = 0;
  await tickAt(local('2026-03-08T09:00'));
  assert.deepEqual(delivered.map((d) => d.text).sort(), ['Earlier I meant to tell you: not yet', 'daily hello']);
  assert.equal(stored(daily.id).at, '2026-03-09T14:00:00.000Z');
  moments.cancelMoment(daily.id);
  moments.cancelMoment(weekly.id);
});

test('missed by hours: a repeating moment is skipped and moved to its next time, a one-off still arrives', async () => {
  const daily = moments.scheduleMoment({ when: '2026-06-01T09:00', text: 'stretch', repeat: 'daily' });
  const once = moments.scheduleMoment({ when: '2026-06-01T09:00', text: 'call the vet' });
  delivered.length = 0;
  await tickAt(local('2026-06-03T16:00')); // the computer slept for two and a half days
  assert.deepEqual(delivered.map((d) => d.text), ['Earlier I meant to tell you: call the vet']);
  assert.equal(stored(once.id).status, 'delivered');
  assert.equal(stored(daily.id).at, '2026-06-04T14:00:00.000Z', 'first future 09:00, not one of the missed ones');
  moments.cancelMoment(daily.id);
});

test('yearly repeats move to the same local date and time next year', async () => {
  const y = moments.scheduleMoment({ when: '2026-12-25T09:00', text: 'Merry Christmas', repeat: 'yearly' });
  delivered.length = 0;
  await tickAt(local('2026-12-25T09:02'));
  assert.deepEqual(delivered.map((d) => d.text), ['Merry Christmas']);
  assert.equal(stored(y.id).at, '2027-12-25T15:00:00.000Z');
  moments.cancelMoment(y.id);
});

test('routines run once per local day inside their window, on the listed weekdays only', async () => {
  const runs = [];
  moments.routine('test-routine', { at: '10:00', windowMin: 60, days: [1, 2, 3, 4, 5], run: async (p) => runs.push(p.date) });
  await tickAt(local('2028-01-03T09:59')); // Monday, too early
  await tickAt(local('2028-01-03T10:20')); // runs
  await tickAt(local('2028-01-03T10:40')); // already ran today
  await tickAt(local('2028-01-04T11:30')); // Tuesday, after the window
  await tickAt(local('2028-01-05T10:30')); // Wednesday, runs
  await tickAt(local('2028-01-08T10:30')); // Saturday, not a listed day
  assert.deepEqual(runs, ['2028-01-03', '2028-01-05']);
  assert.equal(env.readJSON('proactive.json').routines['test-routine'], '2028-01-05');
  // the built-in proactive routines stayed off (they are switched off in this data folder's settings)
  assert.equal(env.readJSON('proactive.json').routines['morning-hello'], undefined);
});

test(
  'a Feb 29 birthday comes back on Feb 29 in the next leap year',
  async () => {
    const y = moments.scheduleMoment({ when: '2028-02-29T09:00', text: 'Happy leap birthday', repeat: 'yearly' });
    assert.equal(y.ok, true);
    // deliver it each year until the next leap year
    for (const day of ['2028-02-29', '2029-03-01', '2030-03-01', '2031-03-01']) {
      const next = new Date(stored(y.id).at).getTime();
      if (next > local(`${day}T09:01`)) continue;
      await tickAt(local(`${day}T09:01`));
    }
    const at = stored(y.id).at;
    moments.cancelMoment(y.id);
    assert.equal(at.slice(0, 10), '2032-02-29');
  },
);

// Last, because the skill stays live in this data folder from here on.
test('a routine that may try again: when it fails (or says so), it runs again half an hour later in its window, a few times; then tomorrow as usual', async () => {
  const runs = [];
  let fail = 0;
  moments.routine('test-again', {
    at: '14:00',
    windowMin: 240,
    retry: true,
    run: async (p) => {
      runs.push(`${p.date} ${String(Math.floor(p.min / 60)).padStart(2, '0')}:${String(p.min % 60).padStart(2, '0')}`);
      if (fail-- > 0) {
        if (fail % 2) throw new Error('the model did not answer');
        return { retry: true }; // (busy)
      }
      return { ok: true };
    },
  });
  fail = 2;
  await tickAt(local('2028-02-01T14:05')); // fails (throws)
  await tickAt(local('2028-02-01T14:20')); // too soon
  await tickAt(local('2028-02-01T14:36')); // fails (busy)
  await tickAt(local('2028-02-01T15:10')); // works
  await tickAt(local('2028-02-01T15:50')); // done for today
  assert.deepEqual(runs, ['2028-02-01 14:05', '2028-02-01 14:36', '2028-02-01 15:10']);
  assert.equal(env.readJSON('proactive.json').again?.['test-again'], undefined, 'nothing left to try again');
  // a day where it keeps failing: four more tries at most, and only inside the window
  runs.length = 0;
  fail = 99;
  for (const t of ['14:01', '14:32', '15:03', '15:34', '16:05', '16:36', '17:07', '17:38']) await tickAt(local(`2028-02-02T${t}`));
  assert.deepEqual(runs.map((r) => r.slice(11)), ['14:01', '14:32', '15:03', '15:34', '16:05']);
  fail = 0;
  await tickAt(local('2028-02-03T14:10')); // the next day as usual
  assert.equal(runs.at(-1), '2028-02-03 14:10');
});

test("a skill's daily check runs its ability once a day and a { notify } is delivered", async () => {
  mock.timers.setTime(local('2033-05-02T08:00'));
  const s = skills.createSkill({ name: 'Trip countdown', request: 'count down to the trip', kind: 'ability' });
  const n = skills.startVersion(s.id, 'btest', 'count down');
  await skills.writeVersionFile(
    s.id,
    n,
    'manifest.json',
    JSON.stringify({ name: 'Trip countdown', kind: 'ability', tools: [{ name: 'daily_check' }], schedules: [{ tool: 'daily_check', at: '09:00' }, { tool: 'bad name!', at: '09:00' }] }),
  );
  await skills.writeVersionFile(s.id, n, 'tools.js', "tools.daily_check = (i, ctx) => { ctx.storage.checks = (ctx.storage.checks || 0) + 1; return { notify: 'Only three days until the trip!' }; };");
  skills.finishVersion(s.id, n, { ok: true, summary: 'done' });
  skills.approve(s.id, n);

  const waitFor = async (fn) => {
    for (let i = 0; i < 500 && !fn(); i++) await settle(1);
  };
  delivered.length = 0;
  await tickAt(local('2033-05-02T09:30'), 15000); // the skill check runs 15 s after start
  await waitFor(() => delivered.length > 0);
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].kind, 'skill');
  assert.equal(delivered[0].text, 'Only three days until the trip!');
  assert.deepEqual(delivered[0].action, { type: 'open_skill', skillId: s.id, version: n });
  assert.deepEqual(skills.getStorage(s.id), { checks: 1 });

  await tickAt(local('2033-05-02T10:30'), 15000); // same day: not again
  await settle(50);
  assert.equal(delivered.length, 1);
  assert.equal(fs.existsSync(path.join(env.data, 'skills', s.id, 'storage.json')), true);
});
