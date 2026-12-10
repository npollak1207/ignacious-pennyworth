// The suite's own safety net: remote hosts are unreachable from test processes, and the bear's paid helpers
// stop at the budget check before they would even try. If the guard ever stops working, this file fails first.
import { isolate, load } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { request as namedHttpsRequest } from 'node:https';

const env = isolate('guard');
after(() => env.cleanup());

test('remote hosts are blocked before any DNS lookup or connection', async () => {
  await assert.rejects(fetch('https://generativelanguage.googleapis.com/v1beta/models'), /network access blocked/);
  assert.throws(() => https.request({ host: 'fcm.googleapis.com', path: '/' }), /network access blocked/);
  assert.throws(() => namedHttpsRequest('https://example.com/'), /network access blocked/, 'named imports are guarded too');
  assert.throws(() => http.get('http://example.com/'), /network access blocked/);
  assert.throws(() => net.connect(443, 'example.com'), /network access blocked/);
  if (typeof WebSocket === 'function') assert.throws(() => new WebSocket('wss://example.com/live'), /network access blocked/);
});

test('loopback still works (integration tests need it)', async () => {
  const server = http.createServer((req, res) => res.end('ok'));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/`);
    assert.equal(await res.text(), 'ok');
  } finally {
    server.close();
  }
});

test('with the test settings ($0 budget) paid helpers refuse before reaching the network', async () => {
  const gemini = await load('server/gemini.js');
  assert.equal(gemini.spendToday().sleepy, true);
  await assert.rejects(gemini.quickText({ prompt: 'hi' }), (e) => e.code === 'BUDGET');
  await assert.rejects(gemini.speak('hi'), (e) => e.code === 'BUDGET');
  await assert.rejects(gemini.makeImage('a bear'), (e) => e.code === 'BUDGET');
  // embed() has no budget check, so this is the guard's job. Re-check the guard first, in this same test,
  // so a broken guard can never let the SDK call out.
  await assert.rejects(fetch('https://generativelanguage.googleapis.com/'), /network access blocked/);
  await assert.rejects(gemini.embed('hello'), /network access blocked/);
  assert.deepEqual(gemini.usageHistory(), {}, 'nothing was recorded as spent');
});
