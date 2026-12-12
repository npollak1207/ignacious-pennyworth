// The code runner (programs in many languages, in macOS's sandbox or Linux's bubblewrap), the things he shows in the chat, and the
// test bench's new code checks and error locations.
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A small daily budget so the picture step is allowed (its image model is replaced below; no network here).
const env = isolate('coderun', { config: { ...QUIET_CONFIG, budget: { dailyUsd: 1, perBuildUsd: 0.05 } } });
after(() => env.cleanup());
const { runCode, languages, resolveLanguage, _test: run } = await load('server/coderun.js');
const { codeChecks, locateError } = await load('server/harness.js');
const media = await load('server/media.js');

// (a sandbox this computer has: macOS's own, or bubblewrap on Linux)
const mac = (process.platform === 'darwin' && fs.existsSync('/usr/bin/sandbox-exec')) || (process.platform === 'linux' && fs.existsSync('/usr/bin/bwrap'));
const has = (id) => languages().some((l) => l.id === id);

test('language names resolve to one id', () => {
  assert.equal(resolveLanguage('Python'), 'python');
  assert.equal(resolveLanguage('py'), 'python');
  assert.equal(resolveLanguage('C++'), 'cpp');
  assert.equal(resolveLanguage('node'), 'javascript');
  assert.equal(resolveLanguage('klingon'), null);
});

test('the sandbox profile denies the network and writes outside the job folder', { skip: process.platform !== 'darwin' }, () => {
  const p = run.profile('/private/tmp/job-x', '/private/tmp/cache-x');
  assert.match(p, /\(deny default\)/);
  assert.match(p, /\(deny network\*\)/);
  assert.match(p, /\(allow file-write\* \(subpath "\/private\/tmp\/job-x"\) \(subpath "\/private\/tmp\/cache-x"\)/);
  assert.doesNotMatch(p, new RegExp(`subpath "${os.homedir()}"`));
});

test('a program runs, gets its input and returns the files it made', { skip: !mac || !has('python') }, async () => {
  const r = await runCode({ language: 'python', code: 'import sys\nprint(sys.stdin.read().upper())\nopen("chart.svg", "w").write("<svg/>")', stdin: 'hello' });
  assert.equal(r.ok, true, r.stderr);
  assert.equal(r.stdout.trim(), 'HELLO');
  assert.deepEqual(r.files.map((f) => f.name), ['chart.svg']);
});

test('a program cannot read files outside its folder, use the network or write outside its folder', { skip: !mac || !has('python') }, async () => {
  // A file in this test's data folder stands for her data and the .env (the real home folder is closed the same way).
  const secret = path.join(process.env.BEAR_DATA_DIR, 'secret.txt');
  fs.writeFileSync(secret, 'private');
  const escape = path.join(os.homedir(), `.bear-escape-${process.pid}`);
  try {
    const code = `
import urllib.request
out = []
try:
    open(${JSON.stringify(secret)}).read(); out.append("read")
except Exception: out.append("no-read")
try:
    urllib.request.urlopen("https://example.com", timeout=3); out.append("net")
except Exception: out.append("no-net")
try:
    open(${JSON.stringify(escape)}, "w").write("x"); out.append("wrote")
except Exception: out.append("no-write")
print(" ".join(out))`;
    const r = await runCode({ language: 'python', code });
    assert.equal(r.stdout.trim(), 'no-read no-net no-write');
    assert.equal(fs.existsSync(escape), false);
  } finally {
    fs.rmSync(secret, { force: true });
    fs.rmSync(escape, { force: true });
  }
});

test('an endless loop is stopped at the time limit', { skip: !mac || !has('python') }, async () => {
  const r = await runCode({ language: 'python', code: 'while True: pass', timeoutSec: 2 });
  assert.equal(r.ok, false);
  assert.match(r.stopped, /stopped after 2 seconds/);
  assert.ok(r.ms < 6000);
});

test('a compile error comes back with the compiler output', { skip: !mac || !has('c') }, async () => {
  const r = await runCode({ language: 'c', code: 'int main(){ int x = ; }' });
  assert.equal(r.ok, false);
  assert.equal(r.phase, 'build');
  assert.match(r.stderr, /main\.c:1:\d+: error/);
});

test('a language that is not installed is refused with the list of ones that are', { skip: !mac || !has('python') }, async () => {
  const r = await runCode({ language: 'cobol', code: 'DISPLAY "HI".' });
  assert.equal(r.ok, false);
  assert.match(r.error, /not installed/);
});

test('code checks: inline handlers into module scripts, missing ids, UTC day keys', () => {
  const a = codeChecks('<button onclick="go()">Go</button><script type="module">function go() {}</script>');
  assert.match(a.problems[0], /type="module"/);
  const b = codeChecks('<p id="a"></p><script>document.getElementById("a"); document.getElementById("ghost");</script>');
  assert.deepEqual(b.problems, ['The code looks up #ghost, but nothing in ui.html has that id, so the lookup returns null']);
  const c = codeChecks('<script>list.innerHTML = `<li id="row-${i}">`; document.getElementById("row-3"); const el = document.createElement("i"); el.id = "made"; document.querySelector("#made");</script>');
  assert.deepEqual(c.problems, []);
  const d = codeChecks('<script>const key = new Date().toISOString().slice(0, 10);</script>');
  assert.match(d.problems[0], /UTC/);
  const e = codeChecks('<div id="x"></div><div id="x"></div>');
  assert.match(e.warn[0], /#x/);
});

test('an error in the page is traced back to its line in ui.html', () => {
  const ui = ['<!doctype html>', '<html>', '<head>', '</head>', '<body>', '<script>', 'function clearAll() {', '  const box = state.settings.box;', '}', '</script>', '</body>', '</html>'].join('\n');
  const served = ui.replace('<head>', '<head><script>\n/* the bridge */\n/* the kit */\n</script>');
  const stack = 'TypeError: Cannot read properties of undefined\n    at clearAll (http://127.0.0.1:8787/frame/x/1?t=abc&test=1:11:30)\n    at HTMLButtonElement.<anonymous> (http://127.0.0.1:8787/frame/x/1?t=abc:20:5)';
  const loc = locateError(stack, served, ui);
  assert.equal(loc.line, 8);
  assert.equal(loc.fn, 'clearAll');
  assert.match(loc.excerpt, />\s+8 \|   const box = state\.settings\.box;/);
});

test('shown code, graphics and pictures are kept and described for later turns', async () => {
  const code = media.showCode({ language: 'rust', code: 'fn main() {}', title: 'hello.rs' });
  assert.equal(code.answer.ok, true);
  assert.equal(media.getMedia(code.item.id).language, 'rust');
  assert.match(media.historyText(code.item), /^\[Showed Rust code: hello\.rs\]\nfn main\(\) \{\}/);

  const bad = media.showGraphic({ title: 'x', html: '<script src="https://cdn.example.com/chart.js"></script>' });
  assert.equal(bad.answer.ok, false);
  const svg = media.showGraphic({ title: 'Plan', svg: '<svg viewBox="0 0 10 10"><rect width="5" height="5"/></svg>' });
  const pub = media.publicItem(media.getMedia(svg.item.id));
  assert.equal(pub.files[0].mime, 'image/svg+xml');
  assert.match(fs.readFileSync(media.mediaFile(svg.item.id, 'graphic.svg').file, 'utf8'), /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  const live = media.showGraphic({ title: 'Snow', html: '<canvas></canvas><script>requestAnimationFrame(() => {})</script>' });
  assert.match(media.publicItem(media.getMedia(live.item.id)).frame, /^\/mframe\/m[a-z0-9]+\?t=/);
  assert.match(media.mediaFrameHtml(live.item.id), /Frame pacing/);
  assert.equal(media.checkMediaToken(live.item.id, 'nope'), false);

  const pic = await media.drawPicture({ prompt: 'a bear by a fire' }, { make: async () => ({ mime: 'image/png', data: Buffer.alloc(400, 7).toString('base64') }), shrink: null });
  assert.equal(pic.answer.ok, true);
  assert.equal(media.historyText(pic.item), '[A picture he drew: a bear by a fire]');
  assert.equal(media.getMedia('../../etc'), null);
});

test('pictures she shares are checked, kept, and come back for follow-up questions', async () => {
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(200, 1)]).toString('base64');
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200, 2)]).toString('base64');
  const notPic = Buffer.from('<script>alert(1)</script>'.repeat(10)).toString('base64');
  const kept = media.saveHerPictures([{ data: png }, { data: notPic }, { data: jpg }, { data: '' }]);
  assert.deepEqual(kept.map((k) => k.mime), ['image/png', 'image/jpeg']);
  const item = media.getMedia(kept[0].id);
  assert.equal(item.kind, 'photo');
  assert.equal(media.publicItem(item).from, 'her');
  assert.equal(media.saveHerPictures(Array.from({ length: 9 }, () => ({ data: png }))).length, media.MAX_PICTURES);
  const parts = media.pictureParts(kept.map((k) => k.id));
  assert.equal(parts.length, 2);
  assert.equal(parts[0].inlineData.mimeType, 'image/png');
  assert.equal(parts[0].inlineData.data, png);
  assert.deepEqual(media.pictureParts(['mnothere1234', '../x']), []);

  const { addTurn, history } = await load('server/memory.js');
  addTurn('user', 'what is this? [shared 2 pictures]', { via: 'text', newTurn: true, media: kept.map((k) => k.id) });
  addTurn('user', 'and that one', { via: 'text' });
  const turns = history().slice(-2);
  assert.deepEqual(turns[0].media, kept.map((k) => k.id));
  assert.equal(turns[1].text, 'and that one');
});
