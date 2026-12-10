// server/sketch.js and the builder's pick: three static design sketches for a bigger idea, which she picks
// from (by tapping or by voice), or "just build it".
import { isolate, load, settle } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const env = isolate('sketch');
after(() => env.cleanup());
const sk = await load('server/sketch.js');
const builder = await load('server/builder.js');
const { workshopTool } = await load('server/workshop-tools.js');

test('only bigger app ideas are sketched; the setting turns it off', () => {
  const big = { kind: 'app', size: 'large', screens: ['a'] };
  const medium4 = { kind: 'both', size: 'medium', screens: ['a', 'b', 'c', 'd'] };
  assert.equal(sk.wantsSketches(big, { cfg: {} }), true);
  assert.equal(sk.wantsSketches(medium4, { cfg: {} }), true);
  assert.equal(sk.wantsSketches({ kind: 'app', size: 'medium', screens: ['a', 'b'] }, { cfg: {} }), false);
  assert.equal(sk.wantsSketches({ kind: 'app', size: 'small' }, { cfg: {} }), false);
  assert.equal(sk.wantsSketches({ kind: 'ability', size: 'large' }, { cfg: {} }), false);
  assert.equal(sk.wantsSketches(big, { cfg: {}, revision: true }), false, 'not for changes to an app she has');
  assert.equal(sk.wantsSketches(big, { cfg: {}, origin: 'repair' }), false);
  assert.equal(sk.wantsSketches(big, { cfg: {}, origin: 'prepared' }), true);
  assert.equal(sk.wantsSketches(big, { cfg: { sketches: false } }), false);
});

test('sketches are static: scripts, handlers, frames, forms and outside resources are removed', () => {
  const dirty = `<html><head><link rel="stylesheet" href="https://x.test/a.css"><style>@import url(https://x.test/b.css); .a{background:url(https://x.test/c.png)} .b{color:red}</style></head>
<body><main class="bk-page" onclick="steal()"><img src="https://x.test/p.png"><a href="javascript:alert(1)">x</a><script>fetch('https://x.test')</script><iframe src="https://x.test"></iframe><form action="https://x.test"><input></form><p onmouseover='x()'>Hello</p></main></body></html>`;
  const s = sk.sanitizeSketch(dirty);
  for (const bad of ['<script', 'onclick', 'onmouseover', 'javascript:', 'https:', '<iframe', '<form', '@import', '<link']) assert.ok(!s.includes(bad), `still has ${bad}`);
  assert.match(s, /\.b\{color:red\}/);
  assert.match(s, /<p>Hello<\/p>/);
  assert.match(sk.sketchPage('<main></main>'), /<body class="bk"><main><\/main><\/body>/);
});

test('three directions are sketched in parallel and rendered; one that fails is dropped and the rest renumbered', async () => {
  let calls = 0;
  const rendered = [];
  const ai = async ({ prompt }) => {
    calls++;
    if (/compact and practical/.test(prompt)) throw new Error('model busy');
    const t = /calm and airy/.test(prompt) ? 'Quiet Shelf' : 'Reading Room';
    return { text: `TITLE: ${t}\nNOTE: One clear list.\n<main class="bk-page"><header class="bk-header"><h1 class="bk-title">Books</h1></header><ul class="bk-list"><li>The Quiet Orchard</li></ul><script>x()</script></main>`, usd: 0.002 };
  };
  const { parseSpec } = await load('server/spec.js');
  const spec = parseSpec(JSON.stringify({ feasible: true, kind: 'app', name: 'Book Nook', pitch: 'A cosy reading log', acceptance: ['add a book'], screens: ['list', 'stats', 'book', 'settings'], size: 'large' }), { kind: 'app' });
  const r = await sk.makeSketches({ spec, request: 'a reading log', ai, render: async (html) => (rendered.push(html), 'UklGRg==') });
  assert.equal(calls, 3);
  assert.deepEqual(r.variants.map((v) => [v.i, v.title]), [[1, 'Quiet Shelf'], [2, 'Reading Room']]);
  assert.ok(r.variants.every((v) => !v.html.includes('<script')));
  assert.equal(rendered.length, 2);
  assert.ok(Math.abs(r.usd - 0.004) < 1e-9);
});

test('her choice, typed or spoken', () => {
  assert.equal(sk.parseChoice('2'), 2);
  assert.equal(sk.parseChoice(3), 3);
  assert.equal(sk.parseChoice('the first one'), 1);
  assert.equal(sk.parseChoice('I like the middle one'), 2);
  assert.equal(sk.parseChoice('the last one', 2), 2);
  assert.equal(sk.parseChoice('the calm one'), 1);
  assert.equal(sk.parseChoice('compact please'), 3);
  assert.equal(sk.parseChoice('4'), 0);
  assert.equal(sk.parseChoice('just build it'), 0, '0 means his own favourite');
  assert.equal(sk.parseChoice('any'), 0);
});

test('a build waiting on sketches takes her pick from the sheet or from the voice tool', async () => {
  const { builds } = builder._test;
  const resolved = [];
  const fake = (id) => ({ id, skillId: 'garden', sketches: { items: [1, 2, 3].map((i) => ({ i, title: `Sketch ${i}`, note: 'n', url: `/sketch/garden/1/${i}` })), recommended: 1 }, sketchWait: (n) => resolved.push([id, n]) });
  builds.set('bsk1', fake('bsk1'));
  assert.deepEqual(builder.waitingSketches().items.map((x) => x.title), ['Sketch 1', 'Sketch 2', 'Sketch 3']);
  assert.deepEqual(builder.pickSketch('bsk1', 'the second one'), { ok: true, build: 'bsk1', chosen: 2 });
  builds.set('bsk2', fake('bsk2'));
  const r = await workshopTool('choose_sketch', { choice: 'just build it' });
  assert.equal(r.ok, true);
  assert.equal(r.chosen, 1, '"just build it" goes with his favourite');
  assert.deepEqual(resolved, [['bsk1', 2], ['bsk2', 0]]);
  builds.delete('bsk1');
  builds.delete('bsk2');
  assert.equal((await workshopTool('choose_sketch', { choice: '1' })).ok, false, 'nothing waiting');
  await settle();
});

test('the spec can ask for sketches for a medium idea with views inside one screen', () => {
  assert.equal(sk.wantsSketches({ kind: 'app', size: 'medium', screens: ['list', 'detail with four tabs'], sketch: true }, { cfg: {} }), true);
  assert.equal(sk.wantsSketches({ kind: 'app', size: 'medium', screens: ['list', 'detail'], sketch: false }, { cfg: {} }), false);
  assert.equal(sk.wantsSketches({ kind: 'app', size: 'tiny', sketch: false }, { cfg: {} }), false);
});
