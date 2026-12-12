// The Linux sandbox (server/linuxbox.js, bubblewrap), for when he lives on a Linux server: a program inside sees
// only what it is given, has no network but its own, reaches out here only through a bridge to one port (the
// gatekeeper), is reached only through a bridge to its own port, and is gone, with everything it started, when it
// is stopped. Runs only on Linux with bubblewrap (elsewhere it is skipped).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { linuxBox, boxArgs, BWRAP, hostBridges, insideBridgeCmd, bridgeScript, treeKb } from '../server/linuxbox.js';

const skip = !linuxBox();
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'brumm-test-box-')));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
const serve = (text) =>
  new Promise((resolve) => {
    const s = http.createServer((q, r) => r.end(text)).listen(0, '127.0.0.1', () => resolve(s));
  });
// Runs a node script in a sandbox; resolves its output.
function boxed(script, { ro = [], rw = [], bridge = null, dir = root, keep = false } = {}) {
  const file = path.join(dir, `s-${Math.random().toString(36).slice(2)}.mjs`);
  fs.writeFileSync(file, script);
  const nodeHome = path.resolve(path.dirname(fs.realpathSync(process.execPath)), '..');
  const guard = `${bridge ? insideBridgeCmd(path.join(dir, '.bridge'), bridge) : ''}exec "$@"`;
  const child = spawn(BWRAP, [...boxArgs({ ro: [nodeHome, file, ...(bridge ? [bridgeScript()] : []), ...ro], rw: [dir, ...rw], cwd: dir }), '/bin/sh', '-c', guard, 'run', process.execPath, file], {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: '/usr/bin:/bin', HOME: dir },
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const done = new Promise((resolve) => child.on('close', () => resolve(out.trim())));
  return keep ? { child, done, out: () => out } : done;
}

test('a program sees nothing of this computer but the system and what it is given, and has no network', { skip }, async () => {
  const secret = path.join(os.homedir(), `.bear-box-secret-${process.pid}`);
  fs.writeFileSync(secret, 'private');
  const live = await serve('the live bear');
  try {
    const out = await boxed(`
import fs from 'node:fs';
const r = [];
try { fs.readFileSync(${JSON.stringify(secret)}); r.push('read-home'); } catch { r.push('no-home'); }
try { fs.readdirSync('/home'); r.push('sees-home'); } catch { r.push('no-home-dir'); }
try { fs.writeFileSync('/usr/bear-x', 'x'); r.push('wrote-system'); } catch { r.push('no-system-write'); }
try { fs.writeFileSync('./mine.txt', 'x'); r.push('own-folder'); } catch { r.push('no-own-folder'); }
try { await fetch('https://example.com', { signal: AbortSignal.timeout(3000) }); r.push('internet'); } catch { r.push('no-internet'); }
try { await fetch('http://127.0.0.1:${live.address().port}/', { signal: AbortSignal.timeout(2000) }); r.push('reached-live'); } catch { r.push('no-live'); }
console.log(r.join(' '));`);
    assert.equal(out, 'no-home no-home-dir no-system-write own-folder no-internet no-live');
    assert.equal(fs.readFileSync(path.join(root, 'mine.txt'), 'utf8'), 'x');
  } finally {
    live.close();
    fs.rmSync(secret, { force: true });
  }
});

test('bridges join exactly one port each way: out to the gatekeeper, in to the copy', { skip }, async () => {
  const gate = await serve('gate says hi');
  const other = await serve('another port out here');
  const inner = await freePort();
  const dir = fs.mkdtempSync(path.join(root, 'b-'));
  const bridge = { toHost: [gate.address().port], fromHost: [inner] };
  const bridges = await hostBridges(path.join(dir, '.bridge'), bridge);
  const run = boxed(
    `
import http from 'node:http';
const r = [];
r.push(await fetch('http://127.0.0.1:${gate.address().port}/').then((x) => x.text(), () => 'no-gate'));
r.push(await fetch('http://127.0.0.1:${other.address().port}/', { signal: AbortSignal.timeout(2000) }).then(() => 'reached-other', () => 'no-other'));
console.log(r.join(' | '));
http.createServer((q, s) => s.end('the copy inside')).listen(${inner}, '127.0.0.1');
setTimeout(() => process.exit(0), 6000);`,
    { bridge, dir, keep: true },
  );
  try {
    let got = '';
    for (let i = 0; i < 50 && !got; i++) {
      got = await fetch(`http://127.0.0.1:${inner}/`).then((x) => x.text(), () => '');
      if (!got) await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(got, 'the copy inside');
    run.child.kill('SIGKILL');
    const out = await run.done;
    assert.match(out, /^gate says hi \| no-other/);
  } finally {
    bridges.close();
    gate.close();
    other.close();
  }
});

test('stopping the sandbox stops everything it started', { skip }, async () => {
  const run = boxed(`import { spawn } from 'node:child_process';
for (let i = 0; i < 3; i++) spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
console.log('started');
setInterval(() => {}, 1000);`, { keep: true });
  for (let i = 0; i < 50 && !run.out().includes('started'); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(treeKb(run.child.pid) > 0, 'its memory is counted');
  const before = execFileSync('/bin/ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' });
  assert.ok(before.length > 0);
  process.kill(-run.child.pid, 'SIGKILL');
  await run.done;
  await new Promise((r) => setTimeout(r, 500));
  const left = execFileSync('/bin/ps', ['-A', '-o', 'args='], { encoding: 'utf8' })
    .split('\n')
    .filter((l) => l.includes('setInterval(() => {}, 1000)'));
  assert.deepEqual(left, []);
});
