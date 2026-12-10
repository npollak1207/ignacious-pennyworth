// His memory: duplicates are updated instead of kept twice, a memory that corrects an older one replaces
// it (the older one is archived), recall ranks by meaning with recency and importance breaking near-ties,
// and the nightly tidy merges duplicates and folds old minor memories into summaries. Embeddings and the
// fast-model checks are stubbed: no network.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isolate, load, settle } from './helpers/env.mjs';

const env = isolate('memory');
after(() => env.cleanup());
const mem = await load('server/memory.js');

// Unit vectors from a few named directions, so the similarities are known.
const DIMS = ['tea', 'job', 'cat', 'sister', 'cosy', 'music', 'x', 'y', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7'];
function vec(spec) {
  const v = DIMS.map((d) => spec[d] || 0);
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
}
const VECS = new Map();
const known = (text, spec) => VECS.set(text, vec(spec));
mem.embedder.embed = async (text) => {
  if (!VECS.has(text)) throw new Error('no vector for this text');
  return [VECS.get(text)];
};
let judged = [];
mem.checker.judge = async (newer, older) => {
  judged.push([newer.text, older.map((f) => f.text)]);
  return older.map((f) => (/barista/.test(f.text) && /designer/.test(newer.text) ? 'replaces' : 'keep'));
};
const idle = async () => {
  await settle(20);
  await mem.memoryIdle();
  await settle(20);
  await mem.memoryIdle();
};
const write = (list) => fs.writeFileSync(env.file('memory', 'facts.json'), JSON.stringify(list));
const daysAgo = (d) => new Date(Date.now() - d * 86400_000).toISOString();

test('secrets are never kept', async () => {
  assert.equal(mem.rememberable('Her bank password is hunter2').ok, false);
  const r = await mem.remember({ fact: 'Her credit card ends in 4242' });
  assert.equal(r.ok, false);
  assert.equal(mem.facts().length, 0);
});

test('the same memory said again is updated, not kept twice', async () => {
  known('Sam loves rooibos tea.', { tea: 1 });
  known('Sam really loves rooibos tea.', { tea: 1, job: 0.1 });
  const a = await mem.remember({ fact: 'Sam loves rooibos tea.', category: 'likes' });
  const b = await mem.remember({ fact: 'Sam really loves rooibos tea.', category: 'likes', importance: 4 });
  await idle();
  assert.equal(b.updated, true);
  assert.equal(b.id, a.id);
  const list = mem.facts();
  assert.equal(list.length, 1);
  assert.equal(list[0].text, 'Sam really loves rooibos tea.');
  assert.equal(mem.importanceOf(list[0]), 4, 'the stronger importance stays');
});

test('a memory that corrects an older one replaces it; related but different memories both stay', async () => {
  write([]);
  judged = [];
  known('Sam works as a barista.', { job: 1 });
  known('Sam started a new job as a UX designer.', { job: 1, x: 0.6 }); // cos 0.86 with the barista one
  known('Sam wants to learn the cello.', { music: 1, job: 0.8 }); // cos 0.62: not related enough to check
  const old = await mem.remember({ fact: 'Sam works as a barista.', category: 'work', importance: 4 });
  await mem.remember({ fact: 'Sam wants to learn the cello.', category: 'plans' });
  const now = await mem.remember({ fact: 'Sam started a new job as a UX designer.', category: 'work' });
  await idle();
  assert.equal(judged.length, 1, 'only the closely related pair is checked');
  assert.deepEqual(judged[0][1], ['Sam works as a barista.']);
  const list = mem.facts();
  assert.deepEqual(list.map((f) => f.text).sort(), ['Sam started a new job as a UX designer.', 'Sam wants to learn the cello.']);
  assert.equal(mem.importanceOf(list.find((f) => f.id === now.id)), 4, 'the new memory inherits how much the old one mattered');
  const arch = mem.archived();
  assert.equal(arch.length, 1);
  assert.equal(arch[0].id, old.id);
  assert.equal(arch[0].reason, 'replaced');
  assert.equal(arch[0].by, now.id);
  assert.equal(arch[0].vec, undefined, 'the archive keeps no vectors');
});

test('recall: meaning decides; a fresher memory wins a near-tie; unrelated ones are left out', async () => {
  known('what tea does she like', { tea: 1, job: 0.1 });
  write([
    { id: 'm1', text: 'Sam drinks chamomile tea every night.', category: 'likes', vec: vec({ tea: 1, job: 0.1 }), createdAt: daysAgo(300) },
    { id: 'm2', text: 'Sam switched to rooibos tea.', category: 'likes', vec: vec({ tea: 1, job: 0.2 }), createdAt: daysAgo(2) },
    { id: 'm3', text: 'Sam has a cat called Biscuit.', category: 'home', vec: vec({ cat: 1, tea: 0.15 }), createdAt: daysAgo(1) },
    { id: 'm4', text: 'Sam’s sister is called Ada.', category: 'people', vec: vec({ sister: 1 }), createdAt: daysAgo(1) },
    { id: 'm5', text: 'Sam is learning the cello.', category: 'plans', vec: vec({ music: 1 }), createdAt: daysAgo(1) },
  ]);
  const r = await mem.recall({ query: 'what tea does she like' });
  assert.deepEqual(r.memories.map((m) => m.id), ['m2', 'm1']);
  // Meaning still decides when the gap is clear: an old, closely matching memory beats a new loose one.
  known('her cat', { cat: 1 });
  const cat = await mem.recall({ query: 'her cat' });
  assert.equal(cat.memories[0].id, 'm3');
  assert.equal(cat.memories.length, 1);
  await idle();
  assert.ok(mem.facts().find((f) => f.id === 'm3').usedAt, 'recalled memories are marked as used');
  // Slipped into a typed turn only when clearly relevant.
  const rel = await mem.relevantMemories('her cat', { exclude: [] });
  assert.deepEqual(rel.map((f) => f.id), ['m3']);
});

test('rank orders by similarity first, then recency, importance and shared words among near-equals', () => {
  const q = vec({ tea: 1 });
  const list = [
    { id: 'a', text: 'tea', vec: vec({ tea: 1, x: 0.02 }), createdAt: daysAgo(400), importance: 2 },
    { id: 'b', text: 'tea', vec: vec({ tea: 1, x: 0.03 }), createdAt: daysAgo(1), importance: 5 },
    { id: 'c', text: 'cat', vec: vec({ cat: 1, tea: 0.4 }), createdAt: daysAgo(0), importance: 5, pinned: true },
  ];
  const { scored } = mem.rank(list, q, 'tea');
  assert.deepEqual(scored.map((x) => x.f.id), ['b', 'a', 'c']);
});

test('core memories: pinned first, then importance and recency', () => {
  write([
    { id: 'p', text: 'Pinned', category: 'general', pinned: true, createdAt: daysAgo(900) },
    { id: 'old-minor', text: 'Old minor', category: 'likes', createdAt: daysAgo(400) },
    { id: 'new-minor', text: 'New minor', category: 'likes', createdAt: daysAgo(1) },
    { id: 'old-major', text: 'Old major', category: 'dates', importance: 5, createdAt: daysAgo(400) },
  ]);
  assert.deepEqual(mem.coreFacts(10).map((f) => f.id), ['p', 'old-major', 'new-minor', 'old-minor']);
  assert.deepEqual(mem.coreFacts(2).map((f) => f.id), ['p', 'old-major']);
  assert.match(mem.coreMemories(1)[0], /^- \(p\) Pinned$/);
});

test('the nightly tidy merges duplicates and folds old minor memories into a summary', async () => {
  const minor = (n, extra = {}) => ({ id: `l${n}`, text: `Sam likes small thing ${n}.`, category: 'likes', vec: vec({ cosy: 1, [`k${n}`]: 1 }), createdAt: daysAgo(200 + n), ...extra });
  write([
    minor(1),
    minor(2),
    minor(3),
    minor(4),
    minor(5, { pinned: true }),
    minor(6, { importance: 4 }),
    minor(7, { usedAt: daysAgo(3) }),
    { id: 'd1', text: 'Sam’s sister Ada lives in Leeds.', category: 'people', vec: vec({ sister: 1 }), createdAt: daysAgo(30) },
    { id: 'd2', text: 'Ada, Sam’s sister, lives in Leeds.', category: 'people', vec: vec({ sister: 1, x: 0.05 }), createdAt: daysAgo(5), importance: 4 },
    { id: 'n', text: 'Sam started pottery.', category: 'plans', vec: vec({ music: 1 }), createdAt: daysAgo(3) },
  ]);
  const seen = [];
  known('Sam loves small cosy things.', { cosy: 1 });
  const out = await mem.tidyMemories({
    minFacts: 5,
    minGroup: 3,
    summarize: async (batch, category) => {
      seen.push([category, batch.map((f) => f.id)]);
      return ['Sam loves small cosy things.'];
    },
  });
  assert.deepEqual(out, { merged: 1, folded: 4, summaries: 1 });
  assert.deepEqual(seen, [['likes', ['l4', 'l3', 'l2', 'l1']]], 'pinned, important and recently used memories are not folded');
  const list = mem.facts();
  const ids = list.map((f) => f.id).sort();
  assert.ok(ids.includes('l5') && ids.includes('l6') && ids.includes('l7') && ids.includes('n'));
  const ada = list.filter((f) => f.category === 'people');
  assert.equal(ada.length, 1);
  assert.equal(ada[0].text, 'Ada, Sam’s sister, lives in Leeds.', 'the newer wording');
  assert.equal(ada[0].createdAt.slice(0, 10), daysAgo(30).slice(0, 10), 'the older start date');
  assert.equal(mem.importanceOf(ada[0]), 4);
  const summary = list.find((f) => f.kind === 'summary');
  assert.equal(summary.text, 'Sam loves small cosy things.');
  assert.deepEqual(summary.summaryOf.sort(), ['l1', 'l2', 'l3', 'l4']);
  const reasons = mem.archived().reduce((m, a) => ({ ...m, [a.reason]: (m[a.reason] || 0) + 1 }), {});
  assert.equal(reasons.duplicate, 1);
  assert.equal(reasons.summarized, 4);
  // Too few memories: nothing is folded.
  const again = await mem.tidyMemories({ minFacts: 100, summarize: async () => assert.fail('not called') });
  assert.equal(again.folded, 0);
});
