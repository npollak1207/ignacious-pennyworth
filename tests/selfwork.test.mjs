// server/selfwork.js: working on himself. A scripted model works on a throwaway repo: it reads a file, changes it,
// runs a test, looks at a test copy of itself and finishes; the gate checks the work (privacy, syntax, every
// test, a fresh test copy starting); she is asked; it goes in and comes out again. A second piece of work tries
// to put a private word in and is sent back. The parts that need macOS's sandbox and Chrome are skipped where
// those are missing (and inside the sandbox itself).
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const env = isolate('selfwork', { config: { ...QUIET_CONFIG, privateWords: ['Zanzibar Quill'] } });
const sw = await load('server/selfwork.js');
const { chromePath } = await load('server/harness.js');
after(() => env.cleanup());

// A tiny repo shaped like his: a module, a test of it, and a server that serves a page with an app on it.
const repo = path.join(env.root, 'repo');
const put = (f, s) => (fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }), fs.writeFileSync(path.join(repo, f), s));
put('package.json', '{ "type": "module" }\n');
put('.gitignore', 'node_modules/\n');
put('public/greet.js', "export const greet = () => 'hello';\n");
put('tests/greet.test.mjs', "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { greet } from '../public/greet.js';\ntest('greets', () => assert.match(greet(), /^hello/));\n");
put(
  'server/index.js',
  "import http from 'node:http';\nhttp.createServer((q, r) => { r.writeHead(200, { 'content-type': q.url === '/' ? 'text/html' : 'application/json' }); r.end(q.url === '/' ? '<body><script>window.__brumm = { world: { bear3d: {} } };</script>hi</body>' : '{}'); }).listen(+process.env.PORT, '127.0.0.1');\n",
);
put('logs/bear.log', '');
fs.mkdirSync(path.join(repo, 'node_modules'));
const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim();
g('init', '-q', '-b', 'main');
g('config', 'user.name', 'Test');
g('config', 'user.email', 'test@localhost');
g('add', '-A');
g('commit', '-q', '-m', 'start');
sw._test.setRepo(repo);

const told = [];
sw.selfHooks.deliver = async (n) => told.push(n);
// The scripted model: each turn answers with the next tool calls, and every request it was sent is kept.
function script(turns) {
  const seen = [];
  let k = 0;
  sw.selfHooks.generate = async ({ contents }) => {
    seen.push(structuredClone(contents.at(-1)));
    const calls = turns[k++] || [];
    return { parts: calls.map(([name, args], i) => ({ functionCall: { id: `c${k}-${i}`, name, args } })), usd: 0, text: '', promptTokens: 1000 };
  };
  return seen;
}
async function until(id, ms = 150_000) {
  const t = Date.now();
  for (;;) {
    const j = sw._test.find(id);
    if (j && !['working', 'checking'].includes(j.status) && j.ended) return j;
    if (Date.now() - t > ms) throw new Error(`still ${j?.status}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}
const responses = (turn) => turn.parts.filter((p) => p.functionResponse).map((p) => p.functionResponse.response);
const can = process.platform === 'darwin' && fs.existsSync('/usr/bin/sandbox-exec') && !!chromePath() && !process.env.BEAR_IN_SANDBOX;

test('paths stay inside his copy, and the files that keep him safe cannot be changed', () => {
  const j = { wt: fs.realpathSync(repo) };
  assert.equal(sw._test.inside(j, './public/greet.js').rel, 'public/greet.js');
  assert.equal(sw._test.inside(j, '/public/greet.js').rel, 'public/greet.js');
  assert.throws(() => sw._test.inside(j, '../../etc/passwd'), /not a file|outside/);
  assert.throws(() => sw._test.inside(j, 'node_modules/x/index.js'), /not part of your own code/);
  assert.throws(() => sw._test.inside(j, 'server/selfwork.js', { write: true }), /keep you and her safe/);
  assert.throws(() => sw._test.inside(j, 'data/config.json', { write: true }), /keep you and her safe/);
  assert.throws(() => sw._test.inside(j, '.env', { write: true }), /keep you and her safe/);
  assert.ok(sw.isProtected('scripts/self-guard.mjs') && sw.isProtected('package.json') && !sw.isProtected('public/js/app.js'));
});

test('private words, keys, email addresses and home addresses are caught', () => {
  assert.deepEqual(sw.privacyProblems("const who = 'Sam';"), []);
  assert.ok(sw.privacyProblems('// for Zanzibar Quill').length);
  assert.ok(sw.privacyProblems('mail me at someone@mailbox.org').some((p) => /email/.test(p)));
  assert.deepEqual(sw.privacyProblems("const to = 'sam@example.com', me = 'bear@localhost';"), []);
  assert.ok(sw.privacyProblems("const host = '10.0.0.7';").some((p) => /home network/.test(p)));
});

test('test results are read from the spec reporter', () => {
  const t = sw._test.parseTests('✔ a (1ms)\nℹ tests 3\nℹ pass 2\nℹ fail 1\nℹ skipped 0\n✖ failing tests:\n\ntest at tests/x.test.mjs:3:1\n✖ adds up (2.1ms)\n  AssertionError: 1 !== 2\n');
  assert.equal(t.total, 3);
  assert.equal(t.fail, 1);
  assert.deepEqual(t.failed, ['adds up']);
  assert.match(t.details, /AssertionError/);
});

test('problems in his log since he last started are noticed; quota limits and one-offs are not', () => {
  fs.writeFileSync(
    path.join(repo, 'logs', 'bear.log'),
    ['10:00:00 reply suggestions failed old', '10:00:01 Ignacious is awake at http://127.0.0.1:8787', ...Array.from({ length: 300 }, (_, i) => `10:01:${String(i % 60).padStart(2, '0')} all fine ${i}`), '11:00:00 reply suggestions failed Unexpected token 12', '11:05:00 reply suggestions failed Unexpected token 7', '11:06:00 gemini error 429 quota', '11:06:30 gemini error 429 quota', '11:07:00 one odd failure'].join('\n') + '\n',
  );
  const n = sw.noticed();
  assert.equal(n.length, 1);
  assert.equal(n[0].count, 2);
  assert.match(n[0].sample, /reply suggestions failed/);
  sw.declineNoticed(n[0].key);
  assert.equal(sw.noticed().length, 0);
});

test('a piece of work: look, change, test, look again, finish; she is asked; it goes in and comes out again', { skip: !can && 'needs macOS, its sandbox and Chrome', timeout: 200_000 }, async () => {
  const seen = script([
    [['read_file', { path: 'public/greet.js' }], ['search_code', { text: 'greet' }]],
    [['edit_file', { path: 'public/greet.js', old_text: "'hello'", new_text: "'hello there'" }], ['edit_file', { path: 'package.json', old_text: '{', new_text: '{ ' }]],
    [['run_tests', { files: ['tests/greet.test.mjs'] }], ['run_node', { code: "import { greet } from './public/greet.js'; console.log('says', greet());" }]],
    [['try_in_browser', { js: 'return Object.keys(app.world);', shots: 1, label: 'after' }]],
    [['finish', { title: 'Greet more warmly', for_her: 'I say hello there now.', details: 'public/greet.js: the greeting.', checks: ['the greeting test passes'], show_pictures: [1] }]],
  ]);
  const r = sw.startJob({ goal: 'Greet more warmly' });
  assert.ok(r.ok, r.error);
  const j = await until(r.job.id);
  assert.equal(j.status, 'ready', j.summary);
  // What came back to the model: the file with line numbers, the edit refused on a protected file, the test, the
  // script's output, what the page returned and the picture itself.
  const [read, search] = responses(seen[1]);
  assert.match(read.text, /1 {2}export const greet = \(\) => 'hello';/);
  assert.ok(search.hits.some((h) => h.startsWith('public/greet.js:1:')));
  const [edit, refused] = responses(seen[2]);
  assert.equal(edit.syntax, 'ok');
  assert.match(refused.error, /keep you and her safe/);
  const [tests, probe] = responses(seen[3]);
  assert.equal(tests.pass, 1);
  assert.match(probe.output, /says hello there/);
  const [look] = responses(seen[4]);
  assert.equal(look.value, '["bear3d"]');
  assert.deepEqual(look.pictures, [1]);
  const pic = seen[4].parts.find((p) => p.inlineData?.mimeType === 'image/jpeg');
  assert.ok(pic, 'the picture goes to the model');
  assert.match(pic.inlineData.data, /^\/9j\/[A-Za-z0-9+/]+=*$/, 'as base64 of a JPEG');
  // His commit, on his own branch, with his name; nothing in the live repo yet.
  assert.deepEqual(j.touched, ['public/greet.js']);
  assert.equal(j.restart, false);
  assert.deepEqual(j.pictures, [1]);
  assert.match(g('log', '-1', '--format=%an|%s', j.commit), /\|Greet more warmly$/);
  assert.match(fs.readFileSync(path.join(repo, 'public/greet.js'), 'utf8'), /'hello'/);
  assert.match(told.at(-1).text, /Shall I put it in\?/);
  assert.equal(told.at(-1).action.type, 'open_self');
  assert.ok(!fs.existsSync(path.join(env.data, 'self', 'work', j.id)), 'his copy is cleaned up');
  // She says yes: it goes in (a change to the app only: no restart). Then it is taken out again.
  const a = await sw.applyJob(j.id);
  assert.ok(a.ok, a.error);
  assert.equal(a.restart, false);
  assert.match(fs.readFileSync(path.join(repo, 'public/greet.js'), 'utf8'), /'hello there'/);
  assert.equal(sw._test.find(j.id).status, 'applied');
  const u = await sw.undoJob(j.id);
  assert.ok(u.ok, u.error);
  assert.match(fs.readFileSync(path.join(repo, 'public/greet.js'), 'utf8'), /'hello'/);
  assert.equal(sw._test.find(j.id).status, 'undone');
});

test('the gate sends back work with a private word in it, and work that breaks a test', { skip: !can && 'needs macOS, its sandbox and Chrome', timeout: 200_000 }, async () => {
  const seen = script([
    [['edit_file', { path: 'public/greet.js', old_text: "'hello'", new_text: "'hello, Zanzibar Quill'" }]],
    [['finish', { title: 'Name', for_her: 'x', details: 'x', checks: [] }]],
    [['edit_file', { path: 'public/greet.js', old_text: "'hello, Zanzibar Quill'", new_text: "'hi'" }]],
    [['finish', { title: 'Shorter', for_her: 'x', details: 'x', checks: [] }]],
    [['give_up', { reason: 'It cannot be shorter without breaking the greeting test.' }]],
  ]);
  const r = sw.startJob({ goal: 'Something' });
  const j = await until(r.job.id);
  assert.equal(j.status, 'failed');
  assert.match(responses(seen[2])[0].not_done_yet[0], /something private/);
  assert.match(responses(seen[4])[0].not_done_yet[0], /fail now that passed before: greets/);
  assert.match(j.summary, /cannot be shorter/);
  assert.equal(j.commit, undefined);
  assert.equal(g('branch', '--list', 'self/*'), '', 'work that did not go in leaves no branch behind');
  assert.equal(g('worktree', 'list').split('\n').length, 1, 'and no copy');
});
