// server/skills.js: versioned skills, the approval state machine, storage, frame tokens and abilities.
import { isolate, load } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const env = isolate('skills');
after(() => env.cleanup());
const skills = await load('server/skills.js');

const changes = [];
skills.onSkillsChanged((s) => changes.push(`${s.id}:${s.status}`));
const versionOf = (sid, n) => skills.getSkill(sid).versions.find((v) => v.n === n);
const manifest = (extra = {}) => JSON.stringify({ name: 'Honey Drops', kind: 'app', description: 'Catch the honey drops.', icon: 'gamepad', ...extra });

let sid;

test('createSkill picks a unique slug id and starts in "building"', () => {
  const s = skills.createSkill({ name: 'Honey Drops!', request: 'make me a game where I catch honey drops' });
  sid = s.id;
  assert.equal(s.id, 'honey-drops');
  assert.equal(s.status, 'building');
  assert.equal(s.live, null);
  assert.deepEqual(s.versions, []);
  assert.equal(s.kind, 'app');
  assert.equal(skills.createSkill({ name: 'Honey Drops' }).id, 'honey-drops-2');
  assert.equal(skills.createSkill({ name: '!!!', request: '' }).id, 'skill', 'falls back to a safe slug');
  assert.ok(changes.includes('honey-drops:building'), 'listeners hear about changes');
  assert.equal(skills.getSkill('../../etc'), null, 'ids are checked before touching the disk');
  assert.equal(skills.getSkill('nope'), null);
});

test('startVersion makes v1; writeVersionFile only accepts skill files within their size limits', async () => {
  const n = skills.startVersion(sid, 'b1', 'first build');
  assert.equal(n, 1);
  const s = skills.getSkill(sid);
  assert.equal(s.building, 1);
  assert.equal(versionOf(sid, 1).status, 'building');
  assert.ok(fs.existsSync(path.join(skills.versionDir(sid, 1), 'assets')));
  await skills.writeVersionFile(sid, 1, 'manifest.json', manifest());
  await skills.writeVersionFile(sid, 1, 'ui.html', '<h1>v1</h1>');
  await skills.writeVersionFile(sid, 1, 'tools.js', 'tools.hi = () => "hi";');
  await assert.rejects(skills.writeVersionFile(sid, 1, '../../config.json', '{}'), /can be written/);
  await assert.rejects(skills.writeVersionFile(sid, 1, 'secret', 'x'), /can be written/);
  await assert.rejects(skills.writeVersionFile(sid, 1, 'tools.js', 'x'.repeat(60_001)), /limit/);
  assert.deepEqual(Object.keys(skills.readFiles(sid, 1)).sort(), ['manifest.json', 'tools.js', 'ui.html']);
});

test('finishVersion(ok) waits for review and takes name/kind from the manifest', () => {
  const s = skills.finishVersion(sid, 1, { ok: true, summary: 'A game', report: { checks: 3 } });
  assert.equal(s.status, 'review');
  assert.equal(s.pending, 1);
  assert.equal(s.building, undefined);
  assert.equal(s.name, 'Honey Drops');
  assert.equal(s.description, 'Catch the honey drops.');
  assert.equal(versionOf(sid, 1).status, 'review');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(skills.versionDir(sid, 1), 'report.json'), 'utf8')), { checks: 3 });
  const pub = skills.publicSkill(skills.getSkill(sid));
  assert.equal(pub.frames[1], `/frame/${sid}/1?t=${skills.frameToken(sid, 1)}`);
  assert.deepEqual(skills.catalog().find((c) => c.id === sid).pending, 1);
});

test('approve makes it live', () => {
  const s = skills.approve(sid, 1);
  assert.equal(s.live, 1);
  assert.equal(s.status, 'live');
  assert.equal(s.pending, undefined);
  assert.equal(versionOf(sid, 1).status, 'approved');
  assert.ok(versionOf(sid, 1).approvedAt);
});

test('startVersion copies the live files; a failed build leaves the live version alone', async () => {
  const n2 = skills.startVersion(sid, 'b2', 'make it blue');
  assert.equal(n2, 2);
  assert.equal(skills.getSkill(sid).status, 'live', 'still live while a new version builds');
  assert.equal(skills.readFiles(sid, 2)['ui.html'], '<h1>v1</h1>');
  await skills.writeVersionFile(sid, 2, 'ui.html', '<h1>broken</h1>');
  const s = skills.finishVersion(sid, 2, { ok: false, summary: 'did not work' });
  assert.equal(versionOf(sid, 2).status, 'failed');
  assert.equal(s.status, 'live');
  assert.equal(s.live, 1);
  assert.equal(s.pending, undefined);
  assert.throws(() => skills.approve(sid, 2), /cannot be approved/);

  const n3 = skills.startVersion(sid, 'b3', 'try again');
  assert.equal(n3, 3);
  assert.equal(skills.readFiles(sid, 3)['ui.html'], '<h1>v1</h1>', 'copies from live, not from the failed v2');
});

test('approving a newer version retires the old one; rollback restores it', async () => {
  await skills.writeVersionFile(sid, 3, 'ui.html', '<h1>v3</h1>');
  skills.finishVersion(sid, 3, { ok: true, summary: 'v3' });
  assert.equal(skills.getSkill(sid).pending, 3);
  skills.approve(sid, 3);
  assert.equal(skills.getSkill(sid).live, 3);
  assert.equal(versionOf(sid, 1).status, 'retired');
  assert.equal(versionOf(sid, 3).status, 'approved');

  const back = skills.rollback(sid, 1);
  assert.equal(back.live, 1);
  assert.equal(versionOf(sid, 1).status, 'approved');
  assert.equal(versionOf(sid, 3).status, 'retired');
  assert.throws(() => skills.approve(sid, 99), /cannot be approved/);
  assert.throws(() => skills.approve('no-such-skill', 1), /cannot be approved/);
});

test('reject: a pending version is dropped; a never-live skill is retired', () => {
  const n = skills.startVersion(sid, 'b4', 'more');
  skills.finishVersion(sid, n, { ok: true, summary: 'v4' });
  let s = skills.reject(sid, n);
  assert.equal(versionOf(sid, n).status, 'rejected');
  assert.equal(s.pending, undefined);
  assert.equal(s.status, 'live', 'the live version is untouched');
  assert.equal(s.live, 1);

  const other = skills.createSkill({ name: 'Never kept' });
  skills.startVersion(other.id, 'b5', 'x');
  skills.finishVersion(other.id, 1, { ok: true, summary: 'x' });
  s = skills.reject(other.id, 1);
  assert.equal(s.status, 'retired');
  assert.throws(() => skills.reject(other.id, 7), /No such version/);
});

test('removeSkill takes it offline but keeps its versions', () => {
  const s = skills.createSkill({ name: 'Short lived' });
  assert.equal(skills.removeSkill(s.id), true);
  assert.equal(skills.getSkill(s.id).status, 'retired');
  assert.equal(skills.removeSkill('nope'), false);
});

test('per-skill storage round-trips and is capped', () => {
  assert.deepEqual(skills.getStorage(sid), {});
  skills.setStorage(sid, { high: 12, names: ['Sam'] });
  assert.deepEqual(skills.getStorage(sid), { high: 12, names: ['Sam'] });
  assert.throws(() => skills.setStorage(sid, { big: 'x'.repeat(400_001) }), /too much data/);
  assert.deepEqual(skills.getStorage(sid), { high: 12, names: ['Sam'] }, 'a rejected write changes nothing');
});

test('frame tokens are bound to skill and version', () => {
  const t = skills.frameToken(sid, 1);
  assert.match(t, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(skills.checkFrameToken(sid, 1, t), true);
  assert.equal(skills.checkFrameToken(sid, 2, t), false);
  assert.equal(skills.checkFrameToken('honey-drops-2', 1, t), false);
  assert.ok(!skills.checkFrameToken(sid, 1, ''));
  assert.ok(!skills.checkFrameToken(sid, 1, null));
  assert.equal(skills.checkFrameToken(sid, 1, t.slice(0, -1) + (t.endsWith('A') ? 'B' : 'A')), false);
});

test('abilities: live ability skills become tools; calling one runs the sandbox and saves storage', async () => {
  const a = skills.createSkill({ name: 'Plant log', kind: 'ability' });
  const n = skills.startVersion(a.id, 'b6', 'track watering');
  await skills.writeVersionFile(
    a.id,
    n,
    'manifest.json',
    JSON.stringify({ name: 'Plant log', kind: 'ability', tools: [{ name: 'water', description: 'Log a watering', parameters: { type: 'object', properties: { plant: { type: 'string' } } } }, { name: 'bad name!' }] }),
  );
  await skills.writeVersionFile(a.id, n, 'tools.js', 'tools.water = (i, ctx) => { ctx.storage.log = (ctx.storage.log || []).concat(i.plant); return { say: "Watered the " + i.plant, times: ctx.storage.log.length }; };');
  assert.equal(skills.abilityDeclarations().filter((d) => d._skill === a.id).length, 0, 'nothing until it is approved');
  skills.finishVersion(a.id, n, { ok: true, summary: 'ok' });
  skills.approve(a.id, n);

  const decls = skills.abilityDeclarations().filter((d) => d._skill === a.id);
  assert.deepEqual(
    decls.map((d) => d.name),
    ['skill_plant_log__water'],
  );
  assert.match(decls[0].description, /^\[Plant log\] Log a watering/);
  const r = await skills.callAbility('skill_plant_log__water', { plant: 'basil' });
  assert.deepEqual(r, { ok: true, result: { say: 'Watered the basil', times: 1 }, _skill: a.id });
  await skills.callAbility('skill_plant_log__water', { plant: 'fern' });
  assert.deepEqual(skills.getStorage(a.id), { log: ['basil', 'fern'] });
  assert.equal(skills.getSkill(a.id).uses, 2);
  assert.equal(await skills.callAbility('skill_nope__water', {}), null);
});

test('listSkills puts the most recently updated first', () => {
  const ids = skills.listSkills().map((s) => s.updatedAt);
  assert.deepEqual(ids, [...ids].sort().reverse());
});
