// server/workshop-ai.js: a model call that goes quiet is cut off and retried, a half-streamed answer is never
// retried (its text already went out), and a cancelled call stops at once. The Gemini client is faked here.
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const env = isolate('workshop-ai', { config: { ...QUIET_CONFIG, budget: { dailyUsd: 5, perBuildUsd: 1 } } });
after(() => env.cleanup());
const { ai } = await load('server/gemini.js');
const wai = await load('server/workshop-ai.js');
wai.STALL.firstMs = 80;
wai.STALL.idleMs = 80;

// Waits until aborted (a hung connection).
const hang = (signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' }))));
const answer = (text) => ({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } });

// A stream that yields the given chunks (or hangs first when asked to).
const streamOf = (config, chunks, hangFirst) =>
  (async function* () {
    if (hangFirst) await hang(config.abortSignal);
    for (const c of chunks) yield c;
  })();

test('a call that never answers is cut off and tried again (a whole-answer call is streamed underneath)', async () => {
  let n = 0;
  ai.models.generateContentStream = async ({ config }) => streamOf(config, [answer('{"ok":'), answer('true}')], ++n === 1);
  const waits = [];
  const r = await wai.generate({ prompt: 'x', onWait: (s, ms) => waits.push(ms) });
  assert.equal(r.text, '{"ok":true}');
  assert.equal(n, 2);
  assert.equal(waits.length, 1);
});

test('a stream that stops half way is not retried (its text already went out)', async () => {
  let n = 0;
  ai.models.generateContentStream = async ({ config }) => {
    n++;
    return (async function* () {
      yield answer('<<<file:ui.html>>>\n<p>');
      await hang(config.abortSignal);
    })();
  };
  const got = [];
  const e = await wai.generate({ prompt: 'x', onText: (t) => got.push(t) }).catch((x) => x);
  assert.equal(e.stalled, true);
  assert.equal(e.partial, true);
  assert.equal(n, 1, 'not retried');
  assert.deepEqual(got, ['<<<file:ui.html>>>\n<p>'], 'nothing was sent twice');
});

test('a steady stream is never cut off, however long it takes in all', async () => {
  ai.models.generateContentStream = async () =>
    (async function* () {
      for (let i = 0; i < 4; i++) {
        await new Promise((r) => setTimeout(r, 50));
        yield answer(`part ${i} `);
      }
    })();
  const r = await wai.generate({ prompt: 'x', onText: () => {} });
  assert.equal(r.text, 'part 0 part 1 part 2 part 3 ');
});

test('a cancelled call stops at once and is not retried', async () => {
  let n = 0;
  ai.models.generateContentStream = async ({ config }) => (n++, streamOf(config, [], true));
  wai.STALL.firstMs = 60_000;
  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), 30);
  const t0 = Date.now();
  const e = await wai.generate({ prompt: 'x', signal: ctl.signal }).catch((x) => x);
  assert.equal(e.cancelled, true);
  assert.equal(n, 1);
  assert.ok(Date.now() - t0 < 2000);
});

test('a long think keeps the stream alive: thought summaries are asked for, reset the watchdog and stay out of the text', async () => {
  wai.STALL.firstMs = 80;
  wai.STALL.idleMs = 80;
  let asked;
  ai.models.generateContentStream = async ({ config }) => {
    asked = config.thinkingConfig;
    return (async function* () {
      for (let i = 0; i < 4; i++) {
        await new Promise((r) => setTimeout(r, 50));
        yield { candidates: [{ content: { parts: [{ text: `thinking ${i}`, thought: true }] } }] };
      }
      yield answer('the answer');
    })();
  };
  const r = await wai.generate({ model: 'gemini-3.8-flash', prompt: 'x', thinking: 'LOW', onText: () => {} });
  assert.equal(r.text, 'the answer');
  assert.equal(asked?.includeThoughts, true);
  assert.ok(r.parts.every((p) => !p.thought), 'thoughts are not handed back unless asked for');
});

test('a whole-answer call that breaks half way is retried (nothing had gone out yet)', async () => {
  wai.STALL.firstMs = 80;
  wai.STALL.idleMs = 80;
  let n = 0;
  ai.models.generateContentStream = async ({ config }) => {
    n++;
    return (async function* () {
      yield answer('{"half":');
      if (n === 1) await hang(config.abortSignal);
      yield answer('1}');
    })();
  };
  const r = await wai.generate({ prompt: 'x', json: true });
  assert.equal(r.text, '{"half":1}');
  assert.equal(n, 2);
  assert.equal(wai.isNetworkError({ message: 'fetch failed' }), true);
  assert.equal(wai.isNetworkError({ message: 'invalid argument', status: 400 }), false);
});
