// Faster replies without changing them: hedged model calls, and his voice streamed while it is made.
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

isolate('speed', { config: { ...QUIET_CONFIG, budget: { dailyUsd: 1, perBuildUsd: 0.05 } } });
const { hedged } = await load('server/util.js');
const wait = (ms, v, signal, fail) =>
  new Promise((res, rej) => {
    const t = setTimeout(() => (fail ? rej(new Error(v)) : res(v)), ms);
    signal?.addEventListener('abort', () => (clearTimeout(t), rej(new Error('aborted'))));
  });

test('a quick answer is used and nothing is sent twice', async () => {
  let starts = 0;
  const r = await hedged((s) => (starts++, wait(10, 'first', s)), 60);
  assert.deepEqual(r, { value: 'first', extra: 0 });
  await wait(80);
  assert.equal(starts, 1);
});

test('a slow start is sent again, the quicker one wins and the other is cancelled', async () => {
  const aborted = [];
  let n = 0;
  const r = await hedged((s) => {
    const i = n++;
    s.addEventListener('abort', () => aborted.push(i));
    return wait(i === 0 ? 400 : 20, `try ${i}`, s);
  }, 50);
  assert.deepEqual(r, { value: 'try 1', extra: 1 });
  assert.deepEqual(aborted, [0]);
});

test('a slow start that still answers first wins', async () => {
  let n = 0;
  const r = await hedged((s) => wait(n++ === 0 ? 80 : 400, `try ${n}`, s), 50);
  assert.equal(r.value, 'try 1');
});

test('an early failure (a rate limit, a refusal) is passed on at once, without a second try', async () => {
  let starts = 0;
  await assert.rejects(hedged((s) => (starts++, wait(5, '429 too many', s, true)), 50), /429/);
  await wait(70);
  assert.equal(starts, 1);
});

test('after the second start, only both failing is a failure', async () => {
  let n = 0;
  const ok = await hedged((s) => (n++ === 0 ? wait(80, 'first broke', s, true) : wait(150, 'second', s)), 50);
  assert.equal(ok.value, 'second');
  n = 0;
  await assert.rejects(hedged((s) => wait(n++ === 0 ? 80 : 90, `broke ${n}`, s, true), 50), /broke 1/);
});

test('streamed speech comes in whole samples and is kept for next time', async () => {
  const gem = await load('server/gemini.js');
  // Three chunks with odd lengths, as base64 PCM from a stubbed model.
  const chunks = [Buffer.from([1, 2, 3]), Buffer.from([4, 5, 6, 7, 8]), Buffer.from([9, 10])];
  let calls = 0;
  const orig = gem.ai.models.generateContentStream;
  gem.ai.models.generateContentStream = async () => {
    calls++;
    return (async function* () {
      for (const b of chunks) yield { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: b.toString('base64') } }] } }] };
      yield { usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } };
    })();
  };
  try {
    const got = [];
    let rate = 0;
    await gem.speakStream('Hello there.', { onStart: (r) => (rate = r), onChunk: (b) => got.push(Buffer.from(b)) });
    assert.equal(rate, 24000);
    assert.ok(got.every((b) => b.length % 2 === 0));
    assert.deepEqual([...Buffer.concat(got)], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const again = [];
    await gem.speakStream('Hello there.', { onStart: () => {}, onChunk: (b) => again.push(Buffer.from(b)) });
    assert.equal(calls, 1);
    assert.deepEqual([...Buffer.concat(again)], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  } finally {
    gem.ai.models.generateContentStream = orig;
  }
});
