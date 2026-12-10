// server/library.js: his component library (seeds, versions, linking into a build, the frame inlining a frozen
// copy, and learning new components from apps she keeps). Chrome is replaced by a stub runner here; the seed
// components' own tests run in Chrome in the benchmark scripts.
import { isolate, load, REPO } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const env = isolate('library');
after(() => env.cleanup());
const skills = await load('server/skills.js');
const lib = await load('server/library.js');
const { config } = await load('server/config.js');
const { buildFrameHtml, frozenLibrary } = await load('server/frame.js');

const comp = (over = {}) => ({
  name: 'tally-counter',
  title: 'Tally Counter',
  description: 'A big plus and minus counter with a label, for counting glasses of water or laps.',
  api: 'bear.lib.tallyCounter(el, { value = 0, onChange(n) }) -> { get(), set(n) }',
  css: '.bl-tally-counter{display:flex}',
  js: 'bear.lib.tallyCounter = function (el, o) { var n = (o && o.value) || 0; el.textContent = n; return { get: function () { return n; }, set: function (v) { n = v; el.textContent = n; } }; };',
  tests: [{ name: 'shows the value', html: '<div id="c"></div><script>bear.lib.tallyCounter(document.getElementById("c"), { value: 3 })</script>', steps: [{ expectText: '3' }] }],
  ...over,
});
const passAll = async ({ tests }) => ({ pass: true, tests: tests.map((t) => ({ name: t.name, ok: true, detail: '' })) });

test('the seeds in the repo are valid, tested, free of names, and install once', () => {
  const dir = lib.SEED_DIR;
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 5, 'a useful starting toolbox');
  // Seeds stay generic: none of the names the config gives (hers, his, his maker's) appear in them.
  const c0 = config();
  const names = [c0.herName, c0.bearName?.split(' ')[0], c0.creatorName].filter((x) => x && x.length > 2);
  assert.ok(names.length >= 2);
  for (const f of files) {
    const c = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    assert.deepEqual(lib.validateComponent(c), [], f);
    assert.equal(`${c.name}.json`, f);
    assert.ok(c.tests.every((t) => t.steps.length >= 1));
    for (const name of names) assert.ok(!JSON.stringify(c).toLowerCase().includes(name.toLowerCase()), `${f} mentions a configured name`);
  }
  const r = lib.installSeeds();
  assert.equal(r.installed.length, files.length);
  assert.deepEqual(lib.installSeeds().installed, [], 'a second start installs nothing');
  assert.match(lib.catalogText(), /- star-rating \(v1\): /);
  assert.match(lib.apiText(['streak-calendar']), /bear\.lib\.streakCalendar\(el/);
});

test('validation refuses components that would break the frame or skip their tests', () => {
  assert.deepEqual(lib.validateComponent(comp()), []);
  assert.match(lib.validateComponent(comp({ name: 'Bad Name' })).join(), /kebab-case/);
  assert.match(lib.validateComponent(comp({ js: 'window.tally = 1;' })).join(), /must assign bear\.lib\.tallyCounter/);
  assert.match(lib.validateComponent(comp({ js: 'bear.lib.tallyCounter = function () { fetch("https://x") };' })).join(), /forbids/);
  assert.match(lib.validateComponent(comp({ js: 'bear.lib.tallyCounter = 1; localStorage.x = 1' })).join(), /forbids/);
  assert.match(lib.validateComponent(comp({ css: 'a{}</style><script>' })).join(), /close its own tag/);
  assert.match(lib.validateComponent(comp({ tests: [] })).join(), /at least one test/);
});

test('saving bumps the version and keeps the old one; seeds never overwrite what he improved', () => {
  const v1 = lib.saveComponent(comp(), { source: 'test' });
  assert.equal(v1.version, 1);
  const v2 = lib.saveComponent(comp({ description: 'A big plus and minus counter, now with a reset button.' }), { source: 'test' });
  assert.equal(v2.version, 2);
  assert.ok(fs.existsSync(env.file('library', 'tally-counter', 'v1.json')));

  // A seed he has since improved (source no longer "seed") stays his.
  const seedDir = path.join(env.root, 'seeds');
  fs.mkdirSync(seedDir);
  fs.writeFileSync(path.join(seedDir, 'star-rating.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(lib.SEED_DIR, 'star-rating.json'), 'utf8')), seedVersion: 2 }));
  assert.deepEqual(lib.installSeeds({ dir: seedDir }).upgraded, ['star-rating'], 'a newer seed upgrades a seed');
  const mine = lib.getComponent('star-rating');
  lib.saveComponent({ ...mine, description: 'Stars, improved by him from an app she kept.' }, { source: 'skill:x@v2' });
  fs.writeFileSync(path.join(seedDir, 'star-rating.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(lib.SEED_DIR, 'star-rating.json'), 'utf8')), seedVersion: 3 }));
  assert.deepEqual(lib.installSeeds({ dir: seedDir }).skipped, ['star-rating']);
  assert.match(lib.getComponent('star-rating').description, /improved by him/);
});

test('linking freezes the components into the version, and the frame inlines that frozen copy', async () => {
  const s = skills.createSkill({ name: 'Water Log', request: 'x', kind: 'app' });
  const n = skills.startVersion(s.id, 'b1', 'x');
  await skills.writeVersionFile(s.id, n, 'ui.html', '<!doctype html><html><head><title>w</title></head><body><div id="c"></div><script>bear.lib.tallyCounter(document.getElementById("c"))</script></body></html>');
  const r = lib.linkLibrary(s.id, n, ['tally-counter', 'no-such-thing']);
  assert.deepEqual(r.linked, ['tally-counter@2']);
  assert.deepEqual(r.unknown, ['no-such-thing']);
  assert.deepEqual(lib.usedBy('tally-counter'), [s.id]);
  assert.deepEqual(frozenLibrary(s.id, n).map((c) => `${c.name}@${c.version}`), ['tally-counter@2']);
  const html = buildFrameHtml(s.id, n, { test: true });
  assert.match(html, /<script data-bear-lib="tally-counter@2">/);
  assert.ok(html.indexOf('data-bear-lib') < html.indexOf('bear.lib.tallyCounter(document'), 'the library loads before the app’s scripts');
  assert.match(html, /\.bl-tally-counter\{display:flex\}/);

  // A later improvement to the component does not change the app she has until it is rebuilt.
  lib.saveComponent(comp({ js: comp().js.replace('el.textContent = n;', 'el.textContent = "#" + n;') }), { source: 'test' });
  assert.match(buildFrameHtml(s.id, n, { test: true }), /data-bear-lib="tally-counter@2"/);
  // A new version made from this one carries the frozen copy along (tweaks keep working).
  skills.finishVersion(s.id, n, { ok: true, summary: 'ok', report: { pass: true } });
  const n2 = skills.startVersion(s.id, 'b2', 'y', { from: n });
  assert.deepEqual(frozenLibrary(s.id, n2).map((c) => c.version), [2]);
  // Linking nothing removes the library from a version; an app without one gets no library script.
  lib.linkLibrary(s.id, n2, []);
  assert.doesNotMatch(buildFrameHtml(s.id, n2, { test: true }), /data-bear-lib/);
});

async function keptApp(name, ui) {
  const s = skills.createSkill({ name, request: 'x', kind: 'app' });
  const n = skills.startVersion(s.id, 'bk', 'x');
  await skills.writeVersionFile(s.id, n, 'manifest.json', JSON.stringify({ name, kind: 'app', description: 'd', icon: 'star' }));
  await skills.writeVersionFile(s.id, n, 'ui.html', ui);
  return [s.id, n];
}

test('extraction: nothing new, a new component (tests must pass), and an improvement that must pass the old tests too', async () => {
  const big = `<!doctype html><html><body>${'<p>row</p>'.repeat(300)}</body></html>`;
  const [sid, n] = await keptApp('Lap Counter', big);
  const none = await lib.extractComponent({ sid, n, force: true }, { ai: async () => ({ text: '{"action":"none"}', usd: 0.001 }), runner: passAll });
  assert.equal(none.action, 'none');

  const fresh = comp({ name: 'lap-ring', js: 'bear.lib.lapRing = function (el) { el.textContent = "ring"; return {}; };', description: 'A ring that fills as laps are counted, with the count in the middle.' });
  const made = await lib.extractComponent({ sid, n, force: true }, { ai: async ({ prompt }) => (assert.match(prompt, /tally-counter/), { text: JSON.stringify({ action: 'new', ...fresh }), usd: 0.002 }), runner: passAll });
  assert.equal(made.action, 'new');
  assert.equal(lib.getComponent('lap-ring').source, `skill:${sid}@v${n}`);

  // Its tests fail in Chrome: it is not added.
  const failing = async ({ tests }) => ({ pass: false, tests: tests.map((t) => ({ name: t.name, ok: false, detail: 'expected text never appeared' })) });
  const nope = await lib.extractComponent({ sid, n, force: true }, { ai: async () => ({ text: JSON.stringify({ action: 'new', ...comp({ name: 'broken-thing', js: 'bear.lib.brokenThing = 1;' }) }) }), runner: failing });
  assert.equal(nope.action, 'failed');
  assert.equal(lib.getComponent('broken-thing'), null);

  // An improvement runs its own tests and the old version's tests.
  const seen = [];
  const watch = async ({ tests }) => (seen.push(tests.map((t) => t.name)), passAll({ tests }));
  const better = { action: 'improve', ...fresh, description: 'A ring that fills as laps are counted, now with a goal.', tests: [{ name: 'shows the goal', html: '<div id="r"></div>', steps: [{ expectText: 'goal' }] }] };
  const imp = await lib.extractComponent({ sid, n, force: true }, { ai: async () => ({ text: JSON.stringify(better) }), runner: watch });
  assert.equal(imp.action, 'improve');
  assert.deepEqual(seen[0], ['shows the goal', 'shows the value']);
  assert.equal(lib.getComponent('lap-ring').version, 2);
});

test('extraction is rationed to two a day unless asked, and skips apps with too little to learn from', async () => {
  const [sid, n] = await keptApp('Tiny', '<p>hi</p>');
  assert.equal((await lib.extractComponent({ sid, n, force: true }, { ai: async () => assert.fail('no call'), runner: passAll })).reason, 'no screen worth studying');
  const st = env.readJSON('library-state.json');
  assert.ok(st.extractions >= 2);
  const r = await lib.extractComponent({ sid, n }, { ai: async () => assert.fail('no call'), runner: passAll });
  assert.equal(r.reason, 'already learned enough today');
});

test('the spec only keeps library names that exist', async () => {
  const { parseSpec } = await load('server/spec.js');
  const sp = parseSpec(JSON.stringify({ feasible: true, kind: 'app', name: 'Stars', pitch: 'p', acceptance: ['a'], library: ['star-rating', 'made-up-widget', { name: 'screen-tabs' }] }), { kind: 'app', library: lib.listComponents().map((c) => c.name) });
  assert.deepEqual(sp.library, ['star-rating', 'screen-tabs']);
});
