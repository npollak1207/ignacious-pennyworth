// server/sandbox.js: skill abilities (tools.js) run in QuickJS with no network, files, timers or imports.
import './helpers/no-network.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runTool, listDefinedTools } from '../server/sandbox.js';

const ctx = () => ({ now: '2026-01-01T15:00:00.000Z', timezone: 'America/Chicago', user: { name: 'Sam' }, storage: { n: 1 } });

test('runs a tool and returns its JSON result', async () => {
  assert.deepEqual(await runTool('tools.add = (i) => i.a + i.b;', 'add', { a: 2, b: 3 }, ctx()), { ok: true, result: 5, storage: { n: 1 } });
  const r = await runTool('tools.hello = (i, ctx) => ({ say: "Hi " + ctx.user.name, input: i });', 'hello', { s: '</script>"\' ' }, ctx());
  assert.deepEqual(r.result, { say: 'Hi Sam', input: { s: '</script>"\' ' } });
  assert.deepEqual((await runTool('tools.x = () => undefined;', 'x', {}, ctx())).result, null);
});

test('storage changes come back to be saved; the caller object is not touched', async () => {
  const c = ctx();
  const r = await runTool('tools.inc = (i, ctx) => { ctx.storage.n += 1; ctx.storage.list = [1, 2]; return { n: ctx.storage.n }; };', 'inc', {}, c);
  assert.equal(r.ok, true);
  assert.deepEqual(r.result, { n: 2 });
  assert.deepEqual(r.storage, { n: 2, list: [1, 2] });
  assert.deepEqual(c.storage, { n: 1 }, 'the sandbox works on a copy');
});

test('an infinite loop is interrupted at the deadline', async () => {
  const t = Date.now();
  const r = await runTool('tools.spin = () => { while (true) {} };', 'spin', {}, ctx(), { timeoutMs: 250 });
  assert.deepEqual(r, { ok: false, error: 'Timed out after 250 ms' });
  assert.ok(Date.now() - t < 3000, `took ${Date.now() - t} ms`);
});

test('no network, timers, modules or host objects inside the sandbox', async () => {
  const r = await runTool(
    'tools.g = () => [typeof fetch, typeof XMLHttpRequest, typeof WebSocket, typeof setTimeout, typeof setInterval, typeof require, typeof process, typeof globalThis.std, typeof globalThis.os];',
    'g',
    {},
    ctx(),
  );
  assert.equal(r.ok, true);
  assert.deepEqual(r.result, Array(9).fill('undefined'));
  const imp = await runTool("import fs from 'node:fs'; tools.x = () => 1;", 'x', {}, ctx());
  assert.equal(imp.ok, false);
  assert.match(imp.error, /SyntaxError/);
  // A dynamic import only produces a promise the tool can never wait for, so nothing is loaded.
  const dyn = await runTool("tools.x = () => { const p = import('node:fs'); return typeof p.then; };", 'x', {}, ctx());
  assert.deepEqual(dyn.result, 'function');
});

test('errors come back as { ok: false } with a message', async () => {
  assert.deepEqual(await runTool("tools.x = () => { throw new Error('boom'); };", 'x', {}, ctx()), { ok: false, error: 'Error: boom' });
  assert.deepEqual(await runTool('tools.x = () => 1;', 'missing', {}, ctx()), { ok: false, error: 'Error: No tool named missing' });
  // the tool name is passed as data, never spliced into code
  assert.deepEqual(await runTool('tools.x = () => 1;', '"]; throw 1; //', {}, ctx()), { ok: false, error: 'Error: No tool named "]; throw 1; //' });
  assert.match((await runTool('this is not javascript(', 'x', {}, ctx())).error, /SyntaxError/);
  assert.deepEqual(await runTool("tools.x = () => 'x'.repeat(250000);", 'x', {}, ctx()), { ok: false, error: 'Result too large' });
  // QuickJS collects garbage hard at the limit (over a second on a busy Mac), so this case gets time to reach it.
  const oom = await runTool('tools.x = () => { const a = []; while (true) a.push(new Array(10000).fill(1)); };', 'x', {}, ctx(), { memoryMb: 8, timeoutMs: 8000 });
  assert.equal(oom.ok, false);
  // (on a slow server's single CPU the time limit can come first: stopped either way)
  assert.match(oom.error, /out of memory|Timed out/);
});

test('listDefinedTools lists functions without running them', async () => {
  assert.deepEqual(await listDefinedTools('tools.a = () => 1; tools.b = 2; tools.c = function () {};'), { ok: true, names: ['a', 'c'] });
  const spin = await listDefinedTools('while (true) {}');
  assert.equal(spin.ok, false);
});

// Kept last: after this abort the QuickJS runtime is left undisposed.
test(
  'runaway recursion comes back as { ok: false } instead of throwing',
  async () => {
    let r;
    try {
      r = await runTool('tools.x = () => { function f(n) { return f(n + 1) + 1; } return f(0); };', 'x', {}, ctx());
    } catch (e) {
      assert.fail(`runTool threw instead of returning an error: ${String(e.message).slice(0, 120)}`);
    }
    assert.equal(r.ok, false);
  },
);
