// server/prepare.js: planning a build in the background while she is still describing it, reusing that plan
// when build_skill starts (if it still matches), discarding it otherwise, and the daily caps on all of it.
import { isolate, load, settle, QUIET_CONFIG } from './helpers/env.mjs';
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const env = isolate('prepare', { config: { ...QUIET_CONFIG, budget: { dailyUsd: 5, perBuildUsd: 1 } } });
after(() => env.cleanup());
const prep = await load('server/prepare.js');
const { updateConfig } = await load('server/config.js');

const spec = (name, extra = {}) => ({ feasible: true, kind: 'app', name, pitch: 'p', acceptance: ['a'], screens: [], size: 'small', ...extra });
const later = () => {
  let resolve;
  const p = new Promise((r) => (resolve = r));
  return { p, resolve };
};
beforeEach(() => {
  prep._reset();
  fs.rmSync(env.file('prepared.json'), { force: true });
});

test('prepare_build returns at once; the spec is made in the background', async () => {
  const gate = later();
  let calls = 0;
  const r = prep.prepareBuild({ request: 'a reading log where she can add books and rate them', kind: 'app' }, { spec: async () => (calls++, await gate.p, { spec: spec('Book Nook'), usd: 0.01 }) });
  assert.equal(r.ok, true);
  assert.equal(r.status, 'planning');
  assert.equal(calls, 1);
  assert.equal(prep.preparedStats().active[0].status, 'planning', 'nothing waited for the model');
  gate.resolve();
  await settle();
  assert.equal(prep.preparedStats().active[0].status, 'ready');
  assert.equal(prep.preparedStats().usd, 0.01);
});

test('a matching build takes the prepared spec (even while it is still being made); other preparations are discarded', async () => {
  const gate = later();
  prep.prepareBuild({ request: 'a reading log where she can add books and rate them' }, { spec: async () => (await gate.p, { spec: spec('Book Nook'), usd: 0.01 }) });
  prep.prepareBuild({ request: 'a gentle tea timer with presets for green and black tea' }, { spec: async () => ({ spec: spec('Steep'), usd: 0.01 }) });
  const got = prep.claimPrepared({ request: 'Make me a reading log app: add books, rate them with stars, and see how many I read this year', kind: 'app' });
  assert.ok(got, 'reused');
  assert.ok(got.score >= prep.REUSE_AT);
  gate.resolve();
  assert.equal((await got.specP).name, 'Book Nook');
  const st = prep.preparedStats();
  assert.equal(st.reused, 1);
  assert.equal(st.discarded, 1);
  assert.deepEqual(st.active, [], 'nothing is left over');
});

test('a build for something else discards the preparation', async () => {
  prep.prepareBuild({ request: 'a small app to log the books I read' }, { spec: async () => ({ spec: spec('Books'), usd: 0.01 }) });
  await settle();
  assert.equal(prep.claimPrepared({ request: 'a small app to log the walks I take' }), null);
  assert.equal(prep.preparedStats().discarded, 1);
  assert.equal(prep.claimPrepared({ request: 'anything' }), null, 'claimed or discarded only once');
});

test('more details about the same idea refresh the plan instead of starting another; an older plan is dropped', async () => {
  const first = later();
  const specs = [];
  const fn = async ({ request }) => {
    specs.push(request);
    if (specs.length === 1) await first.p;
    return { spec: spec(specs.length === 1 ? 'Old' : 'New'), usd: 0.01 };
  };
  const a = prep.prepareBuild({ request: 'a habit tracker with streaks' }, { spec: fn });
  const b = prep.prepareBuild({ request: 'a habit tracker with streaks and a calendar of the month' }, { spec: fn });
  assert.equal(a.id, b.id, 'the same idea');
  assert.equal(prep.prepareBuild({ request: 'a habit tracker with streaks and a calendar of the month' }, { spec: fn }).note, 'Already thinking it through.');
  await settle();
  first.resolve();
  await settle();
  const got = prep.claimPrepared({ request: 'a habit tracker with streaks and a calendar of the month' });
  assert.equal((await got.specP).name, 'New', 'the newer description wins');
  assert.equal(got.spec.name, 'New');
});

test('a big idea is sketched ahead too; a small one is not', async () => {
  let sketched = 0;
  const sketches = async () => (sketched++, { variants: [{ i: 1, title: 'Calm', html: '<main></main>' }], usd: 0.004 });
  prep.prepareBuild({ request: 'a big garden planner with beds, a calendar, harvest notes and a plant library' }, { spec: async () => ({ spec: spec('Garden', { size: 'large' }), usd: 0.01 }), sketches });
  prep.prepareBuild({ request: 'a tiny counter for glasses of water' }, { spec: async () => ({ spec: spec('Water', { size: 'tiny' }), usd: 0.01 }), sketches });
  await settle(30);
  assert.equal(sketched, 1);
  const got = prep.claimPrepared({ request: 'a big garden planner with beds, a calendar, harvest notes and a plant library' });
  assert.equal(got.sketches.variants.length, 1);
  assert.equal(prep.preparedStats().usd, 0.024);
});

test('caps: a few preparations a day, a small daily amount, and none when the day is nearly out of budget', async () => {
  const fn = async () => ({ spec: spec('x'), usd: 0.001 });
  const ideas = ['kite flying diary', 'violin practice metronome', 'fern watering reminders', 'comet sightings map', 'lantern festival planner', 'harbour tide chart', 'quilt pattern sketchbook', 'meadow flower guide'];
  assert.equal(ideas.length, prep.MAX_PER_DAY);
  for (const idea of ideas) assert.equal(prep.prepareBuild({ request: `a ${idea} for her` }, { spec: fn }).ok, true, idea);
  const capped = prep.prepareBuild({ request: 'a pebble collection catalogue' }, { spec: fn });
  assert.equal(capped.ok, false);
  assert.equal(capped.capped, true);

  prep._reset();
  fs.writeFileSync(env.file('prepared.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(env.file('prepared.json'), 'utf8')), count: 0, usd: prep.capUsd() }));
  assert.equal(prep.prepareBuild({ request: 'a stargazing log with constellations' }, { spec: fn }).capped, true, 'the speculative budget is spent');

  fs.rmSync(env.file('prepared.json'));
  const { today } = await load('server/util.js');
  const { config } = await load('server/config.js');
  fs.writeFileSync(env.file('usage.json'), JSON.stringify({ days: { [today(config().timezone)]: { usd: 4.8, calls: 1, byKind: {} } } }));
  const nearly = prep.prepareBuild({ request: 'a stargazing log with constellations' }, { spec: fn });
  fs.rmSync(env.file('usage.json'));
  assert.equal(nearly.ok, false, 'real builds come first when the day is nearly spent');

  assert.equal(prep.prepareBuild({ request: 'hm' }, { spec: fn }).ok, false, 'not enough to go on');
});

test('stale preparations expire, and the switch turns it off', async () => {
  prep.prepareBuild({ request: 'a recipe box for sunday dinners' }, { spec: async () => ({ spec: spec('Recipes'), usd: 0 }) });
  await settle();
  const realNow = Date.now;
  Date.now = () => realNow() + 31 * 60_000;
  try {
    assert.equal(prep.claimPrepared({ request: 'a recipe box for sunday dinners' }), null);
  } finally {
    Date.now = realNow;
  }
  const cfg = JSON.parse(fs.readFileSync(env.file('config.json'), 'utf8'));
  fs.writeFileSync(env.file('config.json'), JSON.stringify({ ...cfg, speculative: false }));
  updateConfig({});
  assert.match(prep.prepareBuild({ request: 'a recipe box for sunday dinners' }).note, /switched off/);
});
