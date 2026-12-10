// server/datasafe.js: a new version of a skill she uses is checked against a copy of her real saved data
// before it can reach her. Chrome is replaced by a stub probe here; the checks themselves are deterministic.
import { isolate, load } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const env = isolate('datasafe');
after(() => env.cleanup());
const ds = await load('server/datasafe.js');

// Made-up saved data of the kind a reading log keeps.
const herData = () => ({
  'db:books': [
    { id: 'k1x9', title: 'The Quiet Orchard', author: 'R. Fennimore', pages: 312, rating: 4, createdAt: '2026-10-01T10:00:00.000Z' },
    { id: 'k2y8', title: 'Lanterns at Low Tide', author: 'M. Okafor', pages: 220, rating: 5, notes: 'Loved the ending', createdAt: '2026-10-14T19:30:00.000Z' },
    { id: 'k3z7', title: 'A Small Brass Key', author: 'J. Lindqvist', pages: 180, createdAt: '2026-11-02T08:15:00.000Z' },
  ],
  goal: 12,
  theme: 'linen',
});

test('the shape of her data names fields and kinds, never her values', () => {
  const text = ds.shapeText(herData());
  assert.match(text, /db:books/);
  assert.match(text, /title/);
  assert.match(text, /notes\?/, 'a field only some items have is marked optional');
  for (const secret of ['Quiet Orchard', 'Fennimore', 'Loved the ending', '312', 'linen']) assert.ok(!text.includes(secret), `shape leaks "${secret}"`);
});

test('the synthetic twin has the same shape and none of her values', () => {
  const real = herData();
  const syn = ds.twin(real);
  assert.deepEqual(Object.keys(syn).sort(), Object.keys(real).sort());
  assert.ok(Array.isArray(syn['db:books']) && syn['db:books'].length >= 2);
  assert.deepEqual(Object.keys(syn['db:books'][0]).sort(), Object.keys(real['db:books'][0]).sort());
  const flat = JSON.stringify(syn);
  for (const secret of ['Quiet Orchard', 'Fennimore', 'Okafor', 'Loved the ending', 'Brass Key']) assert.ok(!flat.includes(secret), `twin leaks "${secret}"`);
  assert.equal(ds.shapeText(syn).split('\n')[0].split(':')[0], ds.shapeText(real).split('\n')[0].split(':')[0]);
});

test('lossless: dropping a value is caught; renaming a field or changing a number to text is not a loss', () => {
  const before = herData();
  const dropped = herData();
  delete dropped['db:books'][1].notes;
  const r = ds.lossless(before, dropped);
  assert.equal(r.ok, false);
  assert.ok(r.lost >= 1);
  assert.ok(r.where.some((w) => w.includes('db:books')), r.where.join(','));

  // A migration that renames "pages" to "pageCount", stores ratings as text and nests the list keeps everything.
  const migrated = { 'db:books': { version: 2, items: before['db:books'].map(({ pages, rating, ...b }) => ({ ...b, pageCount: pages, ...(rating ? { rating: String(rating) } : {}) })) }, goal: '12', theme: 'linen' };
  assert.equal(ds.lossless(before, migrated).ok, true, JSON.stringify(ds.lossless(before, migrated)));
});

test('item labels and the render comparison: an item the old version showed and the new one hides is lost', () => {
  const items = ds.itemLabels(herData());
  assert.equal(items.length, 3);
  assert.ok(items[0].labels.includes('The Quiet Orchard'), 'the title is the label');
  const all = items.flatMap((x) => x.labels);
  const oldSeen = { visible: all, present: all };
  const newSeen = { visible: all.filter((x) => x !== 'A Small Brass Key' && x !== 'J. Lindqvist'), present: [] };
  const cmp = ds.compareRender(items, oldSeen, newSeen);
  assert.equal(cmp.ok, false);
  assert.equal(cmp.lost.length, 1);
  assert.equal(ds.compareRender(items, oldSeen, oldSeen).ok, true);
});

test('redact removes her values from error text before the workshop sees it', () => {
  const msg = "TypeError: Cannot read properties of undefined (reading 'split') at render('Lanterns at Low Tide')";
  const out = ds.redact(msg, herData());
  assert.ok(!out.includes('Lanterns at Low Tide'));
  assert.match(out, /Cannot read properties/);
});

// A stub of harness.probeWithData: what each version "shows" with a given storage.
function stubProbe({ oldUrl, newShows, newWrites = null, newErrors = [] }) {
  const calls = [];
  const probe = async ({ frameUrl, storage, values }) => {
    calls.push({ frameUrl, real: JSON.stringify(storage).includes('Quiet Orchard') });
    const isOld = frameUrl === oldUrl;
    const shown = isOld ? values : newShows(values, storage);
    return { errors: isOld ? [] : newErrors, blank: false, visible: shown, present: shown, storage: !isOld && newWrites ? newWrites(storage) : storage, writes: !isOld && newWrites ? 1 : 0 };
  };
  return { probe, calls };
}
const appFiles = (extra = {}) => ({ 'manifest.json': JSON.stringify({ name: 'Reading Log', kind: 'app', ...extra }), 'ui.html': '<main data-screen="list"></main>' });

test('checkData passes when the new version shows everything and keeps every value', async () => {
  const { probe, calls } = stubProbe({ oldUrl: 'old', newShows: (v) => v });
  const r = await ds.checkData({ storage: herData(), oldUrl: 'old', newUrl: 'new', oldFiles: appFiles(), newFiles: appFiles(), probe });
  assert.equal(r.pass, true, r.problems.join('\n'));
  assert.equal(r.stats.items, 3);
  assert.equal(calls.length, 4, 'old and new, each with her data and with the synthetic twin');
  assert.equal(r.context, '', 'no data context is handed on when nothing failed');
});

test('checkData fails a version that no longer shows some of her items, and says why without her values', async () => {
  const { probe } = stubProbe({ oldUrl: 'old', newShows: (v, st) => (JSON.stringify(st).includes('Quiet Orchard') ? v.filter((x) => !/Brass Key|Lindqvist/.test(x)) : v) });
  const real = herData();
  const r = await ds.checkData({ storage: real, oldUrl: 'old', newUrl: 'new', oldFiles: appFiles(), newFiles: appFiles(), probe });
  assert.equal(r.pass, false);
  assert.match(r.problems.join(' '), /1 saved item\(s\) the old version showed/);
  assert.match(r.problems.join(' '), /synthetic copy every item still shows/, 'it tells the fixer the difference is in the shape of her real data');
  assert.ok(r.her.some((x) => /no longer show/.test(x)), 'a plain reason for her');
  const modelSees = r.problems.join('\n') + r.context;
  for (const secret of ['Quiet Orchard', 'Brass Key', 'Lindqvist', 'Okafor', 'Loved the ending']) assert.ok(!modelSees.includes(secret), `the fixer would see "${secret}"`);
  assert.match(r.context, /db:books/, 'the fixer gets the shape and a synthetic copy');
});

test('a version that hides data on purpose (she asked) is not failed for hiding it', async () => {
  const { probe } = stubProbe({ oldUrl: 'old', newShows: (v) => v.slice(0, 2) });
  const r = await ds.checkData({ storage: herData(), oldUrl: 'old', newUrl: 'new', oldFiles: appFiles(), newFiles: appFiles(), probe, hidesData: true });
  assert.equal(r.pass, true, r.problems.join('\n'));
});

test('a migration that drops values on load fails; a lossless one passes', async () => {
  const lossy = stubProbe({ oldUrl: 'old', newShows: (v) => v, newWrites: (st) => ({ 'db:books': st['db:books'].map(({ notes, ...b }) => b), goal: st.goal, theme: st.theme }) });
  const bad = await ds.checkData({ storage: herData(), oldUrl: 'old', newUrl: 'new', oldFiles: appFiles(), newFiles: appFiles(), probe: lossy.probe });
  assert.equal(bad.pass, false);
  assert.match(bad.problems.join(' '), /rewrites her saved data and 1 of \d+ saved values disappear/);
  assert.ok(bad.her.some((x) => /lost some of them/.test(x)));

  const good = stubProbe({ oldUrl: 'old', newShows: (v) => v, newWrites: (st) => ({ 'db:books': { v: 2, items: st['db:books'].map(({ pages, ...b }) => ({ ...b, length: pages })) }, goal: st.goal, theme: st.theme }) });
  const ok = await ds.checkData({ storage: herData(), oldUrl: 'old', newUrl: 'new', oldFiles: appFiles(), newFiles: appFiles(), probe: good.probe });
  assert.equal(ok.pass, true, ok.problems.join('\n'));
  assert.equal(ok.stats.migration.kept, ok.stats.migration.total);
});

test('new errors on load with her data are reported, redacted', async () => {
  const { probe } = stubProbe({ oldUrl: 'old', newShows: (v) => v, newErrors: ["TypeError: x.notes.trim is not a function near 'Loved the ending'"] });
  const r = await ds.checkData({ storage: herData(), oldUrl: 'old', newUrl: 'new', oldFiles: appFiles(), newFiles: appFiles(), probe });
  assert.equal(r.pass, false);
  assert.match(r.problems[0], /errors on load/);
  assert.ok(!r.problems[0].includes('Loved the ending'));
});

test('abilities must still work on her data: a new tools.js that breaks on old items fails the check', async () => {
  const manifest = JSON.stringify({ name: 'Reading Log', kind: 'ability', tools: [{ name: 'books_read', description: 'How many books', parameters: { type: 'object', properties: {} } }], toolTests: [{ tool: 'books_read', input: {} }] });
  const oldTools = `tools.books_read = function (args, ctx) { const b = ctx.storage['db:books'] || []; return { count: b.length, sentence: 'You have read ' + b.length + ' books.' }; };`;
  const goodTools = `tools.books_read = function (args, ctx) { const b = ctx.storage['db:books'] || []; const pages = b.reduce((n, x) => n + (x.pages || 0), 0); return { count: b.length, pages, sentence: b.length + ' books, ' + pages + ' pages.' }; };`;
  const badTools = `tools.books_read = function (args, ctx) { const b = ctx.storage['db:books'] || []; return { count: b.length, sentence: b.map((x) => x.notes.trim()).join(', ') }; };`;
  const files = (t) => ({ 'manifest.json': manifest, 'tools.js': t });
  const fine = await ds.checkAbilities({ oldFiles: files(oldTools), newFiles: files(goodTools), storage: herData() });
  assert.equal(fine.ok, true, JSON.stringify(fine.runs));
  assert.equal(fine.runs[0].oldOk && fine.runs[0].newOk, true);
  const broken = await ds.checkData({ storage: herData(), oldUrl: 'o', newUrl: 'n', oldFiles: files(oldTools), newFiles: files(badTools) });
  assert.equal(broken.pass, false);
  assert.match(broken.problems[0], /ability books_read/);
  assert.ok(broken.her.some((x) => /books read ability would stop working/.test(x)));
});

test('nothing saved yet: the check is skipped and passes', async () => {
  const r = await ds.checkData({ storage: { 'db:books': [] }, oldUrl: 'o', newUrl: 'n', oldFiles: appFiles(), newFiles: appFiles(), probe: async () => assert.fail('no probe without data') });
  assert.equal(r.pass, true);
  assert.ok(r.skipped);
});

test('the fixer prompt gets the data check by shape and the tester findings, never her values', async () => {
  const { _test } = await load('server/builder.js');
  const { parseSpec } = await load('server/spec.js');
  const { probe } = stubProbe({ oldUrl: 'old', newShows: (v, st) => (JSON.stringify(st).includes('Quiet Orchard') ? v.slice(0, 2) : v) });
  const ds2 = await ds.checkData({ storage: herData(), oldUrl: 'old', newUrl: 'new', oldFiles: appFiles(), newFiles: appFiles(), probe });
  const spec = parseSpec(JSON.stringify({ feasible: true, kind: 'app', name: 'Reading Log', change: 'group books by month', acceptance: ['books are grouped by month'] }), { kind: 'app' });
  const report = { pass: false, problems: ds2.problems, dataContext: ds2.context, tests: [], toolTests: [], console: [], warnings: [] };
  const tester = { findings: [{ severity: 'high', problem: 'Trying to "add a book": the Add button does nothing', evidence: 'type "Night Garden" into input#title -> ok | tap button#add -> nothing changed on the screen' }] };
  const prompt = _test.fixPrompt({ b: { revision: true, request: 'group the books by month' }, spec, files: appFiles(), report, review: null, issues: [], polishing: false, pendingProblems: [], skill: { name: 'Reading Log' }, tester });
  assert.match(prompt, /# Her saved data \(the data check\)/);
  assert.match(prompt, /db:books/);
  assert.match(prompt, /# A tester used it like she would/);
  assert.match(prompt, /\(high\) Trying to "add a book"/);
  for (const secret of ['Quiet Orchard', 'Fennimore', 'Lanterns at Low Tide', 'Okafor', 'Brass Key', 'Lindqvist', 'Loved the ending']) assert.ok(!prompt.includes(secret), `the fixer would see "${secret}"`);
});
