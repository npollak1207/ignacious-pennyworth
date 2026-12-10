// server/patch.js: search/replace patches, and how the workshop and quick tweaks pull blocks out of a
// model's answer (builder.js FileStream for streamed text, quick.js parseBlocks/applyBlocks for a whole one).
import { isolate, load } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const env = isolate('patch');
after(() => env.cleanup());
const { parseEdits, applyEdits, applyPatch, diffStat } = await load('server/patch.js');
const { _test: B } = await load('server/builder.js');
const { parseBlocks, applyBlocks } = await load('server/quick.js');

const edit = (search, replace) => `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE`;
const FILE = ['<main>', '  <h1>Habits</h1>', '  <button id="add">Add</button>', '  <ul id="list"></ul>', '</main>', ''].join('\n');

test('parseEdits reads several edits and flags badly formed ones', () => {
  const edits = parseEdits(`chatter\n${edit('a', 'b')}\n${edit('c\nd', '')}\n<<<<<<< SEARCH\nx\n=======\ny`);
  assert.equal(edits.length, 3);
  assert.deepEqual(edits[0], { search: 'a', replace: 'b' });
  assert.deepEqual(edits[1], { search: 'c\nd', replace: '' });
  assert.equal(edits[2].broken, 'missing >>>>>>> REPLACE');
  assert.equal(parseEdits('<<<<<<< SEARCH\nonly').at(0).broken, 'missing =======');
});

test('an exact, unique SEARCH is replaced; the rest of the file is untouched', () => {
  const r = applyPatch(FILE, edit('  <button id="add">Add</button>', '  <button id="add" class="bk-btn primary">Add a habit</button>'));
  assert.equal(r.applied, 1);
  assert.deepEqual(r.failed, []);
  assert.match(r.content, /class="bk-btn primary">Add a habit/);
  assert.equal(r.content.split('\n').length, FILE.split('\n').length);
  assert.deepEqual(diffStat(FILE, r.content), { added: 1, removed: 1 });
});

test('indentation written from memory still lands, re-indented to the file', () => {
  const r = applyPatch(FILE, edit('<h1>Habits</h1>\n<button id="add">Add</button>', '<h1>Small rituals</h1>\n<button id="add">Add</button>'));
  assert.equal(r.applied, 1);
  assert.match(r.content, /\n  <h1>Small rituals<\/h1>\n  <button id="add">/);
});

test('ambiguous, missing and empty SEARCHes fail with a reason and change nothing', () => {
  const twice = 'x = 1;\nx = 1;\n';
  let r = applyPatch(twice, edit('x = 1;', 'x = 2;'));
  assert.equal(r.applied, 0);
  assert.match(r.failed[0].reason, /matches 2 places/);
  assert.equal(r.content, twice);
  r = applyPatch(FILE, edit('<footer>', '<footer class="x">'));
  assert.match(r.failed[0].reason, /not found/);
  r = applyPatch(FILE, edit('', 'everything'));
  assert.match(r.failed[0].reason, /empty/);
  r = applyPatch('', edit('', 'new file'));
  assert.equal(r.content, 'new file', 'an empty SEARCH on an empty file writes it');
  assert.match(applyPatch(FILE, 'no edits here').failed[0].reason, /no SEARCH\/REPLACE/);
});

test('edits apply in order and a failed one does not stop the others', () => {
  const r = applyEdits(FILE, [
    { search: '<h1>Habits</h1>', replace: '<h1>Rituals</h1>' },
    { search: 'nowhere', replace: 'x' },
    { search: '<ul id="list"></ul>', replace: '<ol id="list"></ol>' },
  ]);
  assert.equal(r.applied, 2);
  assert.equal(r.failed.length, 1);
  assert.match(r.content, /Rituals[\s\S]*<ol id="list">/);
  assert.ok(applyEdits(FILE, [{ search: '$&', replace: 'x' }]).failed.length, 'special replacement patterns are not interpreted');
  assert.equal(applyEdits('a $ b', [{ search: '$', replace: '$&$&' }]).content, 'a $&$& b');
});

test('FileStream pulls file, patch and give_up blocks out of text arriving in odd-sized chunks', () => {
  const answer = `I will make it now.\n<<<file:ui.html>>>\n<!doctype html><p>hi</p>\n<<<end>>>\nAnd a fix:\n<<<patch:manifest.json>>>\n${edit('"a"', '"b"')}\n<<<end>>>\n<<<give_up>>>never mind<<<end>>>`;
  for (const size of [1, 3, 7, 50, answer.length]) {
    const got = { text: '', starts: [], ends: [], deltas: '' };
    const fs = new B.FileStream({
      text: (t) => (got.text += t),
      start: (k, n) => got.starts.push(`${k}:${n}`),
      delta: (k, n, d) => (got.deltas += d),
      end: (k, n, c, complete) => got.ends.push([k, n, c, complete]),
    });
    for (let i = 0; i < answer.length; i += size) fs.push(answer.slice(i, i + size));
    fs.finish();
    assert.deepEqual(got.starts, ['file:ui.html', 'patch:manifest.json', 'give_up:'], `chunk ${size}`);
    assert.equal(got.ends[0][2], '<!doctype html><p>hi</p>\n');
    assert.equal(got.ends[0][3], true);
    assert.match(got.ends[1][2], /SEARCH\n"a"\n=======\n"b"/);
    assert.equal(got.ends[2][2], 'never mind');
    assert.match(got.text, /I will make it now\.[\s\S]*And a fix:/);
    assert.ok(!got.text.includes('<<<'), `no marker leaks into the narration (chunk ${size})`);
  }
  // A file cut off before its end marker is reported as incomplete.
  const ends = [];
  const fs = new B.FileStream({ text() {}, start() {}, delta() {}, end: (k, n, c, complete) => ends.push(complete) });
  fs.push('<<<file:ui.html>>>\n<p>half');
  fs.finish();
  assert.deepEqual(ends, [false]);
});

test('quick tweaks: blocks are parsed from a whole answer and applied, failures listed', () => {
  const files = { 'ui.html': FILE, 'manifest.json': '{"name":"x"}\n' };
  const answer = `I made the button say more.\n<<<patch:ui.html>>>\n${edit('<button id="add">Add</button>', '<button id="add">Add a habit</button>')}\n<<<end>>>\n<<<patch:tools.js>>>\n${edit('a', 'b')}\n<<<end>>>`;
  const blocks = parseBlocks(answer);
  assert.equal(blocks.say, 'I made the button say more.');
  assert.equal(blocks.patches.length, 2);
  const r = applyBlocks(files, blocks);
  assert.deepEqual(r.changed, ['ui.html']);
  assert.deepEqual(r.failed, ['tools.js does not exist']);
  assert.match(r.files['ui.html'], /Add a habit/);
  assert.equal(files['ui.html'], FILE, 'the input files are not changed');
  assert.equal(parseBlocks('<<<too_big>>>needs a new screen<<<end>>>').tooBig, 'needs a new screen');
});

test('the manifest is assembled from the writer, the abilities bench and the spec', () => {
  const m = JSON.parse(
    B.assembleManifest('{"name":"Reading Log","kind":"both","tests":[{"name":"t","steps":[]}],"emoji":"x"}', { name: 'Spec name', icon: 'book', pitch: 'Books.', kind: 'both', color: '#3d5c4a', uses: [], domains: [], permissions: [] }, { tools: [{ name: 'suggest_next' }], toolTests: [{ tool: 'suggest_next', input: {} }] }),
  );
  assert.equal(m.name, 'Reading Log', 'the writer wins over the spec');
  assert.equal(m.icon, 'book', 'the spec fills gaps');
  assert.equal(m.description, 'Books.');
  assert.deepEqual(m.tools, [{ name: 'suggest_next' }]);
  assert.equal(m.toolTests.length, 1);
  assert.equal(m.tests.length, 1);
  assert.equal(m.emoji, undefined);
  assert.equal(JSON.parse(B.assembleManifest('not json', { name: 'N', kind: 'app' }, null)).name, 'N');
});

test('small failures go to the fast model; structural ones to the big one', () => {
  const rep = (o) => ({ problems: [], tests: [], toolTests: [], ...o });
  assert.equal(B.isSmallFailure(rep({ tests: [{ name: 'a', ok: false }] })), true);
  assert.equal(B.isSmallFailure(rep({ tests: [{ ok: false }, { ok: false }, { ok: false }] })), false);
  assert.equal(B.isSmallFailure(rep({ problems: ['A script in ui.html does not parse: x'] })), false);
  assert.equal(B.isSmallFailure(rep({})), false);
});
