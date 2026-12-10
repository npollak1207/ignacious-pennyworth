// The "summary" ability: apps that save meaningful data are asked for one (spec), writers are told how to make
// it, the bench checks it gives one short line (also with nothing saved), and the starter games carry one.
import { isolate, load } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const env = isolate('summary');
after(() => env.cleanup());
const { parseSpec, savesMeaningfulData, SUMMARY_ABILITY } = await load('server/spec.js');
const { checkSummary } = await load('server/harness.js');
const { runToolWithDoors } = await load('server/sandbox.js');
const { systemPrompt } = await load('server/builder.js');
const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

test('a spec for an app that keeps records gets a summary ability; settings-only apps and pure abilities do not', () => {
  const spec = (o) => parseSpec(JSON.stringify({ feasible: true, name: 'Thing', pitch: 'x', screens: ['main'], acceptance: ['works'], ...o }), {});
  assert.deepEqual(spec({ kind: 'app', data: 'bear.db("books"): items { title, author, shelf }' }).abilities.map((a) => a.name), ['summary']);
  assert.deepEqual(spec({ kind: 'app', data: 'storage key "tea": the last tea chosen' }).abilities, []);
  assert.deepEqual(spec({ kind: 'ability', data: 'storage key "log": a list of entries' }).abilities.map((a) => a.name), []);
  const own = spec({ kind: 'both', data: 'a list of walks', abilities: [{ name: 'summary', does: 'walks this week' }, { name: 'add_walk', does: 'adds one' }] });
  assert.deepEqual(own.abilities.map((a) => a.name), ['summary', 'add_walk'], 'the model\'s own summary is kept, not doubled');
  assert.equal(savesMeaningfulData('streaks per habit'), true);
  assert.equal(savesMeaningfulData('the chosen theme'), false);
  assert.match(SUMMARY_ABILITY.does, /no network/);
  assert.match(systemPrompt(), /tools\.summary = function/);
});

test('the bench checks a summary with nothing saved and with its test data: one short line, never the internet', async () => {
  const manifest = { tools: [{ name: 'summary', description: 'x' }], toolTests: [{ tool: 'summary', input: {}, storage: { 'db:books': [{ id: 'a', title: 'Middlemarch' }] }, expect: '1' }] };
  const good = `tools.summary = function (input, ctx) { var b = ctx.storage['db:books'] || []; return { text: b.length + ' books' }; };`;
  const r1 = await Promise.all(checkSummary(good, manifest));
  assert.deepEqual(r1.map((x) => [x.ok, x.detail]), [[true, '0 books'], [true, '1 books']]);
  const crashes = `tools.summary = function (input, ctx) { return { text: ctx.storage['db:books'].length + ' books' }; };`;
  const r2 = await Promise.all(checkSummary(crashes, manifest));
  assert.equal(r2[0].ok, false);
  assert.match(r2[0].detail, /with nothing saved/);
  const long = `tools.summary = function () { return { text: new Array(60).join('very ') }; };`;
  assert.match((await Promise.all(checkSummary(long, manifest)))[0].detail, /one line under 160/);
  const reaches = `tools.summary = function (input, ctx) { var r = ctx.fetch('https://example.org/x'); return { text: r.ok ? 'online' : 'offline' }; };`;
  assert.equal((await Promise.all(checkSummary(reaches, manifest)))[0].detail, 'offline', 'the internet is never reached');
});

test('the starter games that keep records carry a summary ability whose tests pass', async () => {
  for (const id of ['checkers', 'word-duel', 'our-trivia']) {
    const dir = path.join(REPO, 'starter-skills', id);
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    const code = fs.readFileSync(path.join(dir, 'tools.js'), 'utf8');
    assert.equal(m.kind, 'app', `${id} stays an app (its summary is not a voice tool)`);
    assert.ok(m.starterVersion >= 2, `${id} is a newer starter so untouched copies upgrade`);
    assert.deepEqual(m.tools.map((t) => t.name), ['summary']);
    for (const tt of m.toolTests) {
      const r = await runToolWithDoors(code, tt.tool, tt.input, { storage: tt.storage }, { resolve: async () => ({ ok: false }) });
      assert.ok(r.ok && JSON.stringify(r.result).toLowerCase().includes(tt.expect.toLowerCase()), `${id}: ${JSON.stringify(r.result)}`);
    }
    for (const c of await Promise.all(checkSummary(code, m))) assert.ok(c.ok, `${id}: ${c.detail}`);
  }
});
