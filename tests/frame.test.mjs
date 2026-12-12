// server/frame.js: the page served inside a skill's locked frame (skill HTML + the window.bear bridge).
import { isolate, load } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';

const env = isolate('frame', { config: { bearName: 'Ignacious Pennyworth III', herName: 'Sam', budget: { dailyUsd: 0 } } });
after(() => env.cleanup());
const skills = await load('server/skills.js');
const { buildFrameHtml, FRAME_CSP, frameCsp, composeFrame } = await load('server/frame.js');
const { updateConfig } = await load('server/config.js');

async function makeSkill(name, uiHtml) {
  const s = skills.createSkill({ name });
  const n = skills.startVersion(s.id, 'bt', 'test');
  if (uiHtml !== undefined) await skills.writeVersionFile(s.id, n, 'ui.html', uiHtml);
  return [s.id, n];
}

// Runs the injected <script> in a bare context that stands in for the frame's window.
function runBridge(html) {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 1, 'exactly one injected script (the skill had none)');
  const posted = [];
  const sandbox = { addEventListener() {}, parent: { postMessage: (m) => posted.push(m) }, location: { reload() {} }, setTimeout, console };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(scripts[0], sandbox);
  return { win: sandbox, posted };
}

test('the frame CSP blocks network, frames, forms and workers, and sandboxes scripts', () => {
  const d = Object.fromEntries(FRAME_CSP.split(';').map((x) => x.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(' ')]));
  assert.equal(d['default-src'], "'none'");
  assert.equal(d['connect-src'], "'none'");
  assert.equal(d['frame-src'], "'none'");
  assert.equal(d['worker-src'], "'none'");
  assert.equal(d['form-action'], "'none'");
  assert.equal(d['base-uri'], "'none'");
  assert.equal(d['img-src'], 'data: blob:', 'no remote images (a common exfiltration channel)');
  assert.match(d.sandbox, /^allow-scripts\b/);
  assert.doesNotMatch(d.sandbox, /allow-same-origin|allow-top-navigation|allow-popups|allow-forms/);
  assert.doesNotMatch(FRAME_CSP, /https?:|\*/, 'no remote sources at all');
});

test('3D: an app may load three.js from the server’s own library folder, and nothing else', () => {
  const csp = frameCsp('https://bear.example.ts.net');
  const d = Object.fromEntries(csp.split(';').map((x) => x.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(' ')]));
  assert.equal(d['script-src'], "'unsafe-inline' https://bear.example.ts.net/vendor/three/");
  assert.equal(d['connect-src'], "'none'", 'still no network');
  assert.equal(csp.replace(' https://bear.example.ts.net/vendor/three/', ''), FRAME_CSP, 'only that one source is added');
  assert.match(frameCsp('http://127.0.0.1:8787'), /script-src 'unsafe-inline' http:\/\/127\.0\.0\.1:8787\/vendor\/three\/;/);
  // A made-up Host header cannot smuggle in more sources.
  for (const bad of ['https://a.com/ *', "https://a.com 'unsafe-eval'", 'javascript:1', '', 'https://a.com;script-src *']) assert.equal(frameCsp(bad), FRAME_CSP, bad);
  const three = composeFrame('<html><head></head><body><script type="module">import * as THREE from \'three\';</script></body></html>');
  assert.match(three, /<script type="importmap">\{"imports":\{"three":"\/vendor\/three\/three\.module\.js","three\/addons\/":"\/vendor\/three\/addons\/"\}\}<\/script>/);
  assert.ok(three.indexOf('importmap') < three.indexOf('type="module"'), 'the import map comes before any module');
  assert.doesNotMatch(composeFrame('<html><head></head><body><p>three little pigs</p></body></html>'), /importmap/, 'only for apps that use it');
});

test('test mode: the bridge exposes bear.nickname, bear.user and an in-memory storage', async () => {
  const [sid, n] = await makeSkill('Bridge test', '<!doctype html><html><head><title>t</title></head><body><p>hi</p></body></html>');
  const html = buildFrameHtml(sid, n, { test: true });
  assert.match(html, /^<!doctype html><html><head><meta charset="utf-8"><meta name="viewport"/);
  assert.match(html, /<title>t<\/title><\/head><body><p>hi<\/p>/, 'the skill page follows the injected head content');
  const { win, posted } = runBridge(html);
  assert.equal(win.bear.nickname, 'Ignacious');
  assert.equal(win.bear.name, 'Ignacious Pennyworth III');
  assert.equal(win.bear.user.name, 'Sam');
  assert.equal(win.bear.test, true);
  assert.equal(Object.isFrozen(win.bear), true);
  assert.equal(await win.bear.storage.get('score', 0), 0);
  await win.bear.storage.set('score', 7);
  assert.equal(await win.bear.storage.get('score'), 7);
  assert.equal(await win.bear.ask('hello?'), 'This is a pretend answer, used only while testing.');
  assert.equal(posted.length, 0, 'test mode never talks to the parent');
  assert.deepEqual(
    Array.from(win.__bearTest.calls, (c) => c.method), // copied out of the vm realm
    ['storage.get', 'storage.set', 'storage.get', 'ask'],
  );
  assert.equal(buildFrameHtml(sid, n, { test: false }).includes('"test":false'), true);
});

test('pages without <head> or <html> are wrapped; assets become data: URLs; missing ui.html gives null', async () => {
  const [sid, n] = await makeSkill('Fragment', '<button>Go</button>');
  fs.writeFileSync(path.join(skills.versionDir(sid, n), 'assets', 'honey.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  fs.writeFileSync(path.join(skills.versionDir(sid, n), 'assets', 'notes.txt'), 'not a picture');
  const html = buildFrameHtml(sid, n);
  assert.match(html, /^<!doctype html><html><head>.*<\/head><body><button>Go<\/button><\/body><\/html>$/s);
  const { win } = runBridge(html);
  assert.deepEqual(Object.keys(win.bear.assets), ['honey.png']);
  assert.equal(win.bear.image('honey'), 'data:image/png;base64,iVBORw==');

  const [sid2, n2] = await makeSkill('No UI');
  assert.equal(buildFrameHtml(sid2, n2), null);
});

test('a hostile bear name cannot break out of the bridge script', async () => {
  updateConfig({ bearName: '</script><script>alert(1)</script> Bear' });
  const [sid, n] = await makeSkill('Escape', '<p>x</p>');
  const html = buildFrameHtml(sid, n, { test: true });
  assert.ok(!html.includes('</script><script>alert(1)'), 'the name is escaped inside the script');
  const { win } = runBridge(html);
  assert.equal(win.bear.nickname, '</script><script>alert(1)</script>');
});
