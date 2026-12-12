// The Linux sandbox (bubblewrap): the same rules as the macOS Seatbelt profiles in coderun.js and selfwork.js, for
// when he lives on a Linux server instead of a Mac. A sandboxed program:
//   - sees only the system (read-only), the folders it is given read-only, and the folders it may write;
//     never the home folder, so not .env, not her chats, memories or photos;
//   - has its own network with nothing in it but its own loopback: no internet, and not this server's own ports
//     (so not his live copy either). Where a test copy of him must reach the gatekeeper, or be reached for a test
//     conversation, a bridge joins one port on each side through a socket in its own folder, and only that port;
//   - runs in its own process space and dies with whatever started it.
// Ubuntu 24.04 lets ordinary programs make sandboxes only when AppArmor allows it: `npm run server-setup` adds a rule
// for bubblewrap alone (docs/server.md).
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const BWRAP = '/usr/bin/bwrap';
export const linuxBox = () => process.platform === 'linux' && fs.existsSync(BWRAP);

// The system, read-only: /usr and /etc, plus /bin, /lib… as the links or folders they are on this system.
function systemArgs() {
  const a = ['--ro-bind', '/usr', '/usr', '--ro-bind', '/etc', '/etc'];
  for (const d of ['/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32']) {
    let st;
    try {
      st = fs.lstatSync(d);
    } catch {
      continue;
    }
    if (st.isSymbolicLink()) a.push('--symlink', fs.readlinkSync(d), d);
    else if (st.isDirectory()) a.push('--ro-bind', d, d);
  }
  for (const d of ['/opt']) if (fs.existsSync(d)) a.push('--ro-bind', d, d);
  return a;
}

// bwrap's arguments for one sandbox: `ro` folders readable, `rw` folders writable (given after, so a writable
// folder inside a read-only one stays writable), starting in `cwd`.
export function boxArgs({ ro = [], rw = [], cwd }) {
  const a = [...systemArgs(), '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--tmpfs', '/var/tmp'];
  const seen = new Set();
  const add = (flag, p) => {
    if (!p || seen.has(`${flag}:${p}`) || !fs.existsSync(p)) return;
    seen.add(`${flag}:${p}`);
    a.push(flag, p, p);
  };
  for (const p of ro) add('--ro-bind', p);
  for (const p of rw) add('--bind', p);
  a.push('--unshare-all', '--die-with-parent', '--new-session');
  if (cwd) a.push('--chdir', cwd);
  return a;
}

// Memory of everything a sandbox runs (bwrap and all it started), in KB: its processes are in a session of their
// own, so they are found by who started whom.
export function treeKb(rootPid) {
  let rows;
  try {
    rows = execFileSync('/bin/ps', ['-A', '-o', 'pid=,ppid=,rss='], { encoding: 'utf8', timeout: 1000 });
  } catch {
    return 0;
  }
  const kids = new Map();
  const rss = new Map();
  for (const r of rows.split('\n')) {
    const [pid, ppid, kb] = r.trim().split(/\s+/).map(Number);
    if (!pid) continue;
    rss.set(pid, kb || 0);
    if (!kids.has(ppid)) kids.set(ppid, []);
    kids.get(ppid).push(pid);
  }
  let kb = 0;
  const todo = [rootPid];
  for (let n = 0; todo.length && n < 100_000; n++) {
    const p = todo.pop();
    kb += rss.get(p) || 0;
    todo.push(...(kids.get(p) || []));
  }
  return kb;
}

// ---------- bridges ----------
// One port on each side of the sandbox's own network, joined through a socket file in `dir` (a folder both sides
// can see). `toHost`: ports inside that lead to the same port out here (the gatekeeper). `fromHost`: ports out here
// that lead to the same port inside (the test copy, for a conversation with it). This half runs out here; the
// other half runs inside (sandbox-bridge.mjs), started before the program.
const RELAY = fileURLToPath(new URL('./sandbox-bridge.mjs', import.meta.url));
export const bridgeScript = () => RELAY;
export const sock = (dir, kind, port) => path.join(dir, `${kind}-${port}.sock`);
function pipe(a, b) {
  a.pipe(b).on('error', () => a.destroy());
  b.pipe(a).on('error', () => b.destroy());
  a.on('error', () => b.destroy());
  b.on('error', () => a.destroy());
  a.on('close', () => b.destroy());
  b.on('close', () => a.destroy());
}
export async function hostBridges(dir, { toHost = [], fromHost = [] } = {}) {
  // (the folder is one the sandbox can write in: if it was swapped for a link elsewhere, the link goes, never what
  // it points at)
  try {
    if (!fs.lstatSync(dir).isDirectory()) fs.rmSync(dir, { force: true });
  } catch {}
  fs.mkdirSync(dir, { recursive: true });
  const servers = [];
  const listen = (srv, where) =>
    new Promise((resolve, reject) => {
      srv.once('error', reject);
      srv.listen(where, () => resolve(srv));
    });
  for (const p of toHost) {
    const f = sock(dir, 'to', p);
    fs.rmSync(f, { force: true });
    servers.push(await listen(net.createServer((c) => pipe(c, net.connect(p, '127.0.0.1'))), f));
  }
  for (const p of fromHost) {
    // (the inside half makes its socket once the sandbox is up; until then a connection here is turned away)
    servers.push(await listen(net.createServer((c) => pipe(c, net.connect(sock(dir, 'from', p)))), { port: p, host: '127.0.0.1' }));
  }
  return { close: () => servers.forEach((s) => s.close()) };
}
// The shell words that start the inside half before the program (`exec "$@"` follows).
export function insideBridgeCmd(dir, { toHost = [], fromHost = [] } = {}) {
  if (!toHost.length && !fromHost.length) return '';
  const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  return `${q(process.execPath)} ${q(RELAY)} ${q(dir)} ${q(toHost.join(','))} ${q(fromHost.join(','))} & `;
}
