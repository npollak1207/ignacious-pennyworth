// Quick tweaks and their undo (server/quick.js on top of the version states in server/skills.js), the
// workshop tools brain.js offers in conversation (server/workshop-tools.js), the daily rations for what
// apps may ask of him (server/skill-api.js) and the doctor's repair threshold (server/doctor.js).
import { isolate, load } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const env = isolate('tweaks');
after(() => env.cleanup());
const skills = await load('server/skills.js');
const quick = await load('server/quick.js');
const builder = await load('server/builder.js');
const { workshopDeclarations, workshopTool, WORKSHOP_TOOLS } = await load('server/workshop-tools.js');
const grants = await load('server/grants.js');
const { ration } = await load('server/skill-api.js');
const { repairThreshold } = await load('server/doctor.js');

const events = [];
builder.onBuildEvent((ev) => events.push(ev));

async function version(sid, { origin, from, ui, approve = false } = {}) {
  const n = skills.startVersion(sid, `b${Math.random()}`, origin || 'build', { from, origin });
  if (!from) await skills.writeVersionFile(sid, n, 'manifest.json', JSON.stringify({ name: 'Tea Timer', kind: 'app', description: 'Times tea.' }));
  await skills.writeVersionFile(sid, n, 'ui.html', ui || `<h1>v${n}</h1>`);
  skills.finishVersion(sid, n, { ok: true, summary: `v${n}` });
  if (approve) skills.approve(sid, n);
  return n;
}
const statusOf = (sid) => Object.fromEntries(skills.getSkill(sid).versions.map((v) => [v.n, v.status]));

test('undo after a tweak she has not kept: the tweak is rejected and the live version stays', async () => {
  const sid = skills.createSkill({ name: 'Tea Timer', request: 'a tea timer' }).id;
  await version(sid, { approve: true });
  const t = await version(sid, { origin: 'tweak', from: 1, ui: '<h1>bigger</h1>' });
  assert.equal(skills.getSkill(sid).versions[1].origin, 'tweak');
  assert.equal(skills.getSkill(sid).versions[1].from, 1);
  assert.match(skills.readFiles(sid, t)['manifest.json'], /Tea Timer/, 'a tweak starts from the files of the version it changes');
  const r = quick.undoTweak({ skillId: sid });
  assert.equal(r.ok, true);
  assert.equal(r.back, 1);
  assert.deepEqual(statusOf(sid), { 1: 'approved', 2: 'rejected' });
  assert.equal(events.at(-1).type, 'tweak_undone');
  assert.match(events.at(-1).frame, new RegExp(`/frame/${sid}/1\\?t=`));
  assert.equal(quick.undoTweak({ skillId: sid }).ok, false, 'nothing left to undo');
});

test('a tweak on top of a waiting version supersedes it, and undo brings that version back', async () => {
  const sid = skills.createSkill({ name: 'Plant Log', request: 'plants' }).id;
  await version(sid, { approve: true });
  const waiting = await version(sid, { from: 1 });
  assert.equal(skills.getSkill(sid).pending, waiting);
  const t = await version(sid, { origin: 'tweak', from: waiting });
  skills.supersede(sid, waiting);
  assert.deepEqual(statusOf(sid), { 1: 'approved', 2: 'superseded', 3: 'review' });
  assert.equal(skills.getSkill(sid).pending, t);
  const r = quick.undoTweak({ skillId: sid });
  assert.equal(r.back, waiting);
  assert.deepEqual(statusOf(sid), { 1: 'approved', 2: 'review', 3: 'rejected' });
  assert.equal(skills.getSkill(sid).pending, waiting, 'the version she was looking at is waiting for her again');
  assert.equal(skills.restoreVersion(sid, 1).versions[0].status, 'approved', 'only superseded versions can be restored');
});

test('undo after she kept a tweak puts the version it came from back live', async () => {
  const sid = skills.createSkill({ name: 'Mood Dots', request: 'moods' }).id;
  await version(sid, { approve: true });
  await version(sid, { origin: 'tweak', from: 1, approve: true });
  assert.equal(skills.getSkill(sid).live, 2);
  const r = quick.undoTweak({ skillId: sid });
  assert.equal(r.ok, true);
  assert.equal(skills.getSkill(sid).live, 1);
  assert.equal(statusOf(sid)[2], 'rejected');
});

test('"undo that" with no app named uses the app open on her screen', async () => {
  const sid = skills.createSkill({ name: 'Open One', request: 'x' }).id;
  await version(sid, { approve: true });
  await version(sid, { origin: 'tweak', from: 1 });
  assert.equal(quick.undoTweak({}).ok, false);
  quick.setOpenApp(sid, 1);
  assert.equal(quick.getOpenApp().skill, sid);
  assert.equal(quick.undoTweak({}).ok, true);
});

test('workshop tools: declared for the conversation, and silent about calls that are not theirs', async () => {
  const names = workshopDeclarations().map((d) => d.name);
  assert.deepEqual(names, ['tweak_skill', 'undo_tweak', 'prepare_build', 'choose_sketch', 'improve_ideas', 'allow_skill_access']);
  for (const d of workshopDeclarations()) assert.equal(d.parametersJsonSchema.type, 'object');
  assert.deepEqual([...WORKSHOP_TOOLS], names);
  assert.equal(await workshopTool('remember', {}), undefined, 'other tools fall through to brain.js');
  quick.setOpenApp(null);
  assert.match((await workshopTool('tweak_skill', { change: 'bigger' })).error, /No app is open/);

  const sid = skills.createSkill({ name: 'Weather Card', request: 'weather', kind: 'ability' }).id;
  const n = skills.startVersion(sid, 'bw', 'weather');
  await skills.writeVersionFile(sid, n, 'manifest.json', JSON.stringify({ name: 'Weather Card', kind: 'ability', domains: ['api.weather.gov'] }));
  skills.finishVersion(sid, n, { ok: true, summary: 'w' });
  skills.approve(sid, n);
  const r = await workshopTool('allow_skill_access', { skill_id: sid });
  assert.deepEqual(r, { ok: true, allowed: ['look things up on api.weather.gov'] });
  assert.equal(grants.allowed(sid, 'domain', 'api.weather.gov'), true);
  assert.match((await workshopTool('allow_skill_access', { skill_id: sid })).note, /already has everything/);
  assert.equal((await workshopTool('allow_skill_access', { skill_id: 'nope' })).ok, false);
});

test('rations: each app gets a few of each thing a day, then a polite no', () => {
  for (let i = 0; i < 3; i++) assert.equal(ration('a', 'notify', { limit: 3 }), true);
  assert.equal(ration('a', 'notify', { limit: 3 }), false);
  assert.equal(ration('b', 'notify', { limit: 3 }), true, 'per app');
  assert.equal(ration('a', 'ai', { limit: 40, usd: 0.01 }), true);
  assert.equal(env.readJSON('skill-rations.json').skills.a.aiUsd, 0.01);
});

test('the doctor repairs sooner for an app she uses a lot', () => {
  assert.equal(repairThreshold({ uses: 50 }), 2);
  assert.equal(repairThreshold({ uses: 6 }), 3);
  assert.equal(repairThreshold({}), 4);
});
