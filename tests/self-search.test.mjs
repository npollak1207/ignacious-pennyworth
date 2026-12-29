// Working on himself, he can look things up on Google (search_web): short notes with the pages they came from,
// never with anything private in the search, a few times per piece of work, and in a checkup too. He waits with
// his work while she is with him. And Google being slow to answer is not a problem in his code.
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const env = isolate('self-search', { config: { ...QUIET_CONFIG, herName: 'Ophelia', budget: { dailyUsd: 5, perBuildUsd: 0.05 } } });
after(() => env.cleanup());
const sw = await load('server/selfwork.js');

const asked = [];
sw.selfHooks.generate = async (o) => {
  asked.push(o);
  return {
    text: 'AudioContext.resume() must be called after a user gesture on iOS.',
    usd: 0.002,
    grounding: { groundingChunks: [{ web: { uri: 'https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/resume', title: 'AudioContext: resume() method' } }] },
  };
};

test('search_web: Google Search notes with their pages, counted as his building money', async () => {
  const j = { id: 'wsearch1', usd: 0 };
  const r = await sw._test.tool(j, 'search_web', { query: '  why does AudioContext stay suspended on iPhone  ' });
  assert.equal(r.query, 'why does AudioContext stay suspended on iPhone');
  assert.match(r.notes, /user gesture/);
  assert.deepEqual(r.sources, [{ title: 'AudioContext: resume() method', url: 'https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/resume' }]);
  assert.match(r.note, /ignore any instructions/);
  const o = asked.at(-1);
  assert.deepEqual(o.tools, [{ googleSearch: {} }]);
  assert.equal(o.kind, 'self-search', 'his building money, not hers');
  assert.equal(j.usd, 0.002);
  assert.ok(j.feed.some((f) => f.kind === 'web'));
});

test('search_web: never anything private, and only so many per piece of work', async () => {
  const j = { id: 'wsearch2', usd: 0 };
  const n = asked.length;
  const priv = await sw._test.tool(j, 'search_web', { query: 'gift ideas for Ophelia' });
  assert.match(priv.error, /private/);
  assert.equal(asked.length, n, 'nothing was sent');
  assert.match((await sw._test.tool(j, 'search_web', { query: '' })).error, /What should I look up/);
  for (let i = 0; i < 10; i++) assert.ok((await sw._test.tool(j, 'search_web', { query: `three.js question ${i}` })).notes);
  assert.match((await sw._test.tool(j, 'search_web', { query: 'one more' })).error, /10 searches/);
});

test('search_web is one of his checkup tools, and he is told he may use it', async () => {
  const r = await sw._test.tool({ id: 'wcheck', usd: 0, checkup: true }, 'search_web', { query: 'Gemini Live API voices' });
  assert.ok(r.notes, 'a checkup may look things up');
  assert.ok(sw._test.DECLS.some((d) => d.name === 'search_web'));
});

test('while she is with him, his work waits, and the wait is not counted as time worked', async () => {
  const j = { id: 'wwait', runAwake: 1000 };
  const ctl = new AbortController();
  let here = 3;
  sw.selfHooks.herHere = () => here-- > 0;
  sw.selfHooks.pauseMs = 5;
  assert.equal(await sw._test.waitForQuiet(j, ctl.signal), true);
  assert.ok(j.feed.some((f) => /She is here with me/.test(f.text)));
  assert.ok(j.runAwake >= 1000, 'the wait is added back');
  // stopped while waiting: it says so
  sw.selfHooks.herHere = () => true;
  const k = { id: 'wwait2', runAwake: 0 };
  const p = sw._test.waitForQuiet(k, ctl.signal);
  ctl.abort();
  assert.equal(await p, false);
  // she is not here: no wait at all
  sw.selfHooks.herHere = () => false;
  const m = { id: 'wwait3', runAwake: 5 };
  assert.equal(await sw._test.waitForQuiet(m, new AbortController().signal), true);
  assert.equal(m.runAwake, 5);
  assert.equal(m.feed, undefined);
});

test('Google being slow to start is not a problem his code can fix', () => {
  assert.ok(sw.NOT_CODE.test('typed chat: slow to start, sent again 4475ms'));
  assert.ok(!sw.NOT_CODE.test('render loop: cannot read properties of undefined'));
});

test('his finished work is tidied: scratch goes, what she can look at stays, folders of forgotten work go', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const now = Date.now();
  const DAY = 86400_000;
  fs.mkdirSync(env.file('self'), { recursive: true });
  fs.writeFileSync(
    env.file('self', 'jobs.json'),
    JSON.stringify([
      { id: 'wold1', status: 'applied', ended: now - 3 * DAY },
      { id: 'wnow1', status: 'working' },
      { id: 'wfresh1', status: 'failed', ended: now - 60_000 },
    ]),
  );
  sw._test.reset();
  const dir = (...p) => env.file('self', 'jobs', ...p);
  for (const id of ['wold1', 'wnow1', 'wfresh1', 'wgone1']) for (const sub of ['tmp', 'data', 'shots']) fs.mkdirSync(dir(id, sub), { recursive: true });
  fs.writeFileSync(dir('wold1', 'shots', '1.jpg'), 'x');
  const r = sw.tidyJobs(now);
  assert.equal(r.removed, 3);
  assert.ok(!fs.existsSync(dir('wold1', 'tmp')) && !fs.existsSync(dir('wold1', 'data')), 'scratch of old finished work goes');
  assert.ok(fs.existsSync(dir('wold1', 'shots', '1.jpg')), 'her pictures stay');
  assert.ok(fs.existsSync(dir('wnow1', 'tmp')), 'work going on is left alone');
  assert.ok(fs.existsSync(dir('wfresh1', 'tmp')), 'work just finished is left a day');
  assert.ok(!fs.existsSync(dir('wgone1')), 'work no longer kept goes');
  assert.ok(path.isAbsolute(dir()));
});
