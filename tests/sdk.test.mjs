// The skill SDK on window.bear (server/frame.js + server/sdk.js): rationed speech, the memory quiz, the
// seeded random helpers, the date keys and the small database, run in a bare VM like the frame tests.
import { isolate, load } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const env = isolate('sdk', { config: { bearName: 'Ignacious Pennyworth III', herName: 'Sam', budget: { dailyUsd: 0 }, starters: false } });
after(() => env.cleanup());
const skills = await load('server/skills.js');
const { buildFrameHtml } = await load('server/frame.js');
const { sdkDoc, KIT_CSS } = await load('server/sdk.js');

async function bridge({ test: isTest = true } = {}) {
  const s = skills.createSkill({ name: `Kit ${Math.random()}` });
  const n = skills.startVersion(s.id, 'bt', 'test');
  await skills.writeVersionFile(s.id, n, 'ui.html', '<!doctype html><html><head><title>t</title></head><body class="bk"></body></html>');
  const html = buildFrameHtml(s.id, n, { test: isTest });
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const posted = [];
  const box = { addEventListener() {}, parent: { postMessage: (m) => posted.push(JSON.parse(JSON.stringify(m))) }, location: { reload() {} }, setTimeout: isTest ? setTimeout : () => 0, clearTimeout, console };
  box.window = box;
  vm.createContext(box);
  for (const code of scripts) vm.runInContext(code, box);
  return { bear: box.bear, posted, calls: () => JSON.parse(JSON.stringify(box.__bearTest?.calls || [])), html };
}

test('bear.say is silent by default; aloud must be asked for, and quiet wins', async () => {
  const { bear, posted } = await bridge({ test: false });
  // (No parent answers here, and the time-out is switched off, so these promises simply wait.)
  bear.say('Your move.');
  bear.say('Well played!', { aloud: true, mood: 'happy' });
  bear.say('Hmm.', 'thinking');
  bear.say('Shh.', { aloud: true, quiet: true });
  const says = posted.filter((m) => m.method === 'say').map((m) => m.args);
  assert.deepEqual(says, [
    ['Your move.', null, { aloud: false }],
    ['Well played!', 'happy', { aloud: true }],
    ['Hmm.', 'thinking', { aloud: false }],
    ['Shh.', null, { aloud: false }],
  ]);
});

test('test mode: the memory quiz, tools and photos answer with pretend data and never reach the parent', async () => {
  const { bear, posted, calls } = await bridge();
  const quiz = await bear.memories.quiz({ count: 3 });
  assert.equal(quiz.source, 'test');
  assert.equal(quiz.questions.length, 3);
  for (const q of quiz.questions) assert.ok(q.choices.length >= 2 && q.answer >= 0 && q.answer < q.choices.length);
  assert.deepEqual(JSON.parse(JSON.stringify(await bear.skills.call('other', 'x', {}))), { ok: true, result: { test: true } });
  assert.match((await bear.photo()).dataUrl, /^data:image\/png;base64,/);
  assert.equal(posted.length, 0);
  assert.deepEqual(calls().map((c) => c.method), ['memories.quiz', 'skills.call', 'photo']);
});

test('bear.random is seeded on the test bench, so the same test sees the same game', async () => {
  const a = await bridge();
  const b = await bridge();
  const seq = (bear) => [bear.random(), bear.random.pick([1, 2, 3, 4, 5]), JSON.stringify(bear.random.shuffle([1, 2, 3, 4, 5, 6]))];
  assert.deepEqual(seq(a.bear), seq(b.bear));
  const r = a.bear.random();
  assert.ok(r >= 0 && r < 1);
});

test('bear.date keys are local YYYY-MM-DD, with streaks and weeks', async () => {
  const { bear } = await bridge();
  const d = bear.date;
  assert.equal(d.add('2026-02-27', 3), '2026-03-02');
  assert.equal(d.diff('2026-01-01', '2026-03-01'), 59);
  assert.equal(d.streak(['2026-05-01', '2026-05-02', '2026-05-03'], '2026-05-03'), 3);
  assert.equal(d.streak(['2026-05-01', '2026-05-02'], '2026-05-03'), 2, 'today not done yet still counts yesterday\'s run');
  assert.equal(d.streak(['2026-05-01'], '2026-05-03'), 0);
  const week = d.week('2026-12-09');
  assert.equal(week.length, 7);
  assert.equal(week[0], '2026-12-07', 'weeks start on Monday');
  assert.match(d.today(), /^\d{4}-\d{2}-\d{2}$/);
});

test('bear.db keeps small collections in storage, safely in order', async () => {
  const { bear } = await bridge();
  const books = bear.db('books');
  const [a, b] = await Promise.all([books.add({ title: 'Emma' }), books.add({ title: 'Persuasion' })]);
  assert.notEqual(a.id, b.id);
  assert.equal((await books.all()).length, 2, 'parallel adds are not lost');
  await books.update(a.id, { rating: 5 });
  assert.equal((await books.get(a.id)).rating, 5);
  assert.equal(await books.remove(b.id), true);
  assert.deepEqual(JSON.parse(JSON.stringify(await books.all())).map((x) => x.title), ['Emma']);
  assert.deepEqual(JSON.parse(JSON.stringify(await bear.storage.get('db:books'))).map((x) => x.title), ['Emma']);
});

test('the builder\'s SDK notes describe the kit, the rationed voice and the house style', () => {
  const doc = sdkDoc();
  for (const want of ['bear.say', 'aloud', 'bear.db', 'bear.ui', 'bear.memories.quiz', 'bear.skills.call', 'bk-btn', '#241d18']) assert.ok(doc.includes(want), want);
  assert.match(KIT_CSS, /Iowan Old Style/, 'serif headings');
  assert.ok(!/\p{Extended_Pictographic}/u.test(doc), 'no emoji in the notes');
  assert.match(KIT_CSS, /--bk-ink:#241d18/);
});
