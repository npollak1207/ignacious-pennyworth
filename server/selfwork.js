// Working on himself: the bear changing his own code (how he walks, moves, sounds, thinks and looks, and his
// screens) the way a careful engineer does. The workshop (builder.js) makes walled-off apps; this changes him.
//
// One piece of work (a "job") runs in the background on a copy of his code: a git worktree on a branch of its
// own in data/self/work, never the code that is running. The big model drives it with tools:
//   look     read and search the code, read his own log, measure with a small script, look at a test copy of
//            himself in Chrome at her phone's size and see the pictures
//   change   exact edits (this text becomes that), new files, undo
//   check    the tests (all, or the ones that matter), measuring and looking again
// When he says he is done, the server checks the work itself before anyone sees it (the gate): nothing protected
// was touched, nothing private is in it, every changed script parses, no test that passed before fails now, and
// a fresh test copy of him starts and his page opens without an error. Anything short of that goes back to him.
// Then she sees what he changed and why, in plain words, with his pictures, and nothing goes in until she says
// yes. Putting it in adds his commit to the live code; a change to the server restarts him, and a small guard
// (scripts/self-guard.mjs) checks that he came back and takes the change out again if he did not. Every change
// he put in can be undone later.
//
// Everything he runs while working (tests, scripts, the test copy of himself) runs in macOS's sandbox: it can read
// only his copy of the code, its packages and the system, write only its own work folder, and reach nothing but
// this computer. The test copy has made-up data and no keys. He cannot change the files that keep all this safe.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import os from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import puppeteer from 'puppeteer-core';
import { generate, models } from './workshop-ai.js';
import { config } from './config.js';
import { ROOT, dataPath, readJSON, writeJSON, readBody, sendJSON, clip, log, sleep } from './util.js';
import { applyEdits } from './patch.js';
import { chromePath } from './harness.js';
import { deliver } from './moments.js';

const execFileP = promisify(execFile);
const SANDBOX = '/usr/bin/sandbox-exec';
const LABEL = 'com.ignacious.bear';
let REPO = ROOT;

// The files that keep him and her safe: the sandboxes, permissions, this file and its guard, and the packages.
const PROTECTED = [
  'server/selfwork.js',
  'scripts/self-guard.mjs',
  'server/coderun.js',
  'server/sandbox.js',
  'server/netproxy.js',
  'server/datasafe.js',
  'server/passkeys.js',
  'server/grants.js',
  'scripts/autostart.mjs',
  'package.json',
  'package-lock.json',
  '.gitignore',
];
export const isProtected = (rel) => PROTECTED.includes(rel) || /^(data|logs|node_modules)(\/|$)/.test(rel) || rel.split('/').some((x) => x.startsWith('.'));

const LIMITS = { turns: 70, minutes: 50, gateTries: 4, readLines: 500, searchHits: 60, shots: 6 };
const budgetUsd = () => +config().budget?.perSelfUsd || 3;

// ---------- jobs ----------
const jobsFile = () => dataPath('self', 'jobs.json');
let jobs = null;
const live = new Map(); // id -> runtime things that are not saved (controller, test server, browser)
const listeners = new Set();
export const selfHooks = { generate, deliver };

function load() {
  if (!jobs) jobs = readJSON(jobsFile(), []);
  return jobs;
}
function save() {
  writeJSON(jobsFile(), load().slice(-40));
}
const find = (id) => load().find((j) => j.id === id);
export function onSelfEvent(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit(ev) {
  for (const fn of listeners) {
    try {
      fn(ev);
    } catch {}
  }
}
// What the app sees of a job (no paths).
export function publicJob(j) {
  if (!j) return null;
  const { wt, dir, feed, ...rest } = j;
  return { ...rest, feed: (feed || []).slice(-60) };
}
function changed(j) {
  save();
  emit({ type: 'job', job: publicJob(j) });
}
function feed(j, kind, text) {
  const item = { t: Date.now(), kind, text: clip(String(text || '').replace(/\s+/g, ' ').trim(), 400) };
  (j.feed ||= []).push(item);
  if (j.feed.length > 300) j.feed.splice(0, j.feed.length - 300);
  emit({ type: 'feed', id: j.id, item });
}
export const selfJobs = () => load().map(publicJob).reverse();
export const activeJob = () => load().find((j) => j.status === 'working' || j.status === 'checking') || null;

// ---------- git ----------
async function git(args, cwd = REPO, env = {}) {
  const { stdout } = await execFileP('git', args, { cwd, maxBuffer: 40 * 1024 * 1024, env: { ...process.env, ...env } });
  return stdout;
}
// His own commits carry his name, so it is always clear which changes he made himself.
function me() {
  const name = config().bearName || 'Ignacious';
  return { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: 'bear@localhost', GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: 'bear@localhost' };
}

// ---------- the sandbox ----------
function profile(j) {
  const q = (p) => JSON.stringify(p);
  const nodeHome = path.resolve(path.dirname(fs.realpathSync(process.execPath)), '..');
  const modules = fs.realpathSync(path.join(REPO, 'node_modules'));
  // (Apple's git is a small launcher that finds the real one through xcode-select: those paths are readable too,
  // so tests can make throwaway repos.)
  const reads = ['/usr', '/bin', '/sbin', '/System', '/Library', '/opt/homebrew', '/usr/local', '/private/etc', '/private/var/db/timezone', '/private/var/db/xcode_select_link', '/private/var/select', '/Applications/Xcode.app', '/dev', nodeHome, modules, j.wt, j.dir].filter((p) => fs.existsSync(p));
  return `(version 1)
(deny default)
(allow process-exec process-fork)
(allow signal (target same-sandbox))
(allow sysctl-read)
(allow file-read-metadata)
(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.system.notification_center") (global-name "com.apple.SystemConfiguration.configd") (global-name "com.apple.system.logger"))
(allow ipc-posix-shm-read-data ipc-posix-shm-read-metadata)
(allow file-read* (literal "/") ${reads.map((p) => `(subpath ${q(p)})`).join(' ')})
(allow file-write* (subpath ${q(path.join(j.dir, 'tmp'))}) (subpath ${q(path.join(j.dir, 'data'))}) (literal "/dev/null") (literal "/dev/zero"))
(allow file-ioctl (subpath "/dev"))
(allow network-bind (local ip "localhost:*"))
(allow network-inbound (local ip "localhost:*"))
(allow network-outbound (remote ip "localhost:*"))
`;
}
function sandboxEnv(j, extra = {}) {
  const tmp = path.join(j.dir, 'tmp');
  return { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: tmp, TMPDIR: `${tmp}/`, LANG: 'en_US.UTF-8', BEAR_IN_SANDBOX: '1', ...extra };
}
// Starts argv in the sandbox in his copy of the code. CPU time and open files are limited there too.
function sandboxSpawn(j, argv, { env = {}, out = 'pipe' } = {}) {
  const sb = path.join(j.dir, 'sandbox.sb');
  fs.writeFileSync(sb, profile(j));
  const guard = 'ulimit -t 900 2>/dev/null; ulimit -n 512 2>/dev/null; exec "$@"';
  return spawn(SANDBOX, ['-f', sb, '/bin/sh', '-c', guard, 'run', ...argv], { cwd: j.wt, env: sandboxEnv(j, env), detached: true, stdio: ['ignore', out, out] });
}
function sandboxRun(j, argv, { timeoutSec = 120, env = {} } = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = sandboxSpawn(j, argv, { env });
    let out = '';
    let killed = '';
    const take = (d) => {
      out += d;
      if (out.length > 400_000) out = out.slice(-300_000);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const kill = (why) => {
      killed ||= why;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {}
    };
    const timer = setTimeout(() => kill('time'), timeoutSec * 1000);
    const stop = () => kill('stopped');
    live.get(j.id)?.ctl.signal.addEventListener('abort', stop, { once: true });
    child.on('close', (code) => {
      clearTimeout(timer);
      live.get(j.id)?.ctl.signal.removeEventListener('abort', stop);
      resolve({ code, out, killed, ms: Date.now() - started });
    });
    child.on('error', (e) => resolve({ code: 1, out: `${out}${e.message}`, killed, ms: Date.now() - started }));
  });
}

// ---------- his copy of the code ----------
async function prepareCopy(j) {
  fs.mkdirSync(path.join(j.dir, 'tmp'), { recursive: true });
  fs.mkdirSync(path.join(j.dir, 'data'), { recursive: true });
  fs.mkdirSync(path.join(j.dir, 'shots'), { recursive: true });
  fs.mkdirSync(path.dirname(j.wt), { recursive: true });
  await git(['worktree', 'prune']).catch(() => {});
  await git(['worktree', 'add', '-q', '-b', j.branch, j.wt, j.base]);
  fs.symlinkSync(fs.realpathSync(path.join(REPO, 'node_modules')), path.join(j.wt, 'node_modules'));
  j.wt = fs.realpathSync(j.wt);
  j.dir = fs.realpathSync(j.dir);
}
async function removeCopy(j) {
  if (!j.wt) return;
  await git(['worktree', 'remove', '--force', j.wt]).catch(() => fs.rmSync(j.wt, { recursive: true, force: true }));
  await git(['worktree', 'prune']).catch(() => {});
}

// A path he names, inside his copy (never outside it, never into .git or the packages).
function inside(j, p, { write = false } = {}) {
  const rel = path.posix.normalize(String(p || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, ''));
  if (!rel || rel === '.' || rel.startsWith('../') || rel === '..') throw new Error(`"${p}" is not a file in your code.`);
  if (/^(node_modules|\.git)(\/|$)/.test(rel)) throw new Error(`${rel} is not part of your own code.`);
  if (write && isProtected(rel)) throw new Error(`${rel} is one of the files that keep you and her safe; you cannot change it.`);
  const abs = path.join(j.wt, rel);
  const real = fs.existsSync(abs) ? fs.realpathSync(abs) : path.join(fs.realpathSync(path.dirname(abs).startsWith(j.wt) && fs.existsSync(path.dirname(abs)) ? path.dirname(abs) : j.wt), path.basename(abs));
  if (!(real + path.sep).startsWith(j.wt + path.sep)) throw new Error(`"${p}" is outside your code.`);
  return { rel, abs };
}
const TEXT = /\.(m?js|cjs|json|html|css|md|txt|svg|sb|csv|yml|yaml)$/i;
async function trackedFiles(j) {
  const out = await git(['ls-files', '--cached', '--others', '--exclude-standard'], j.wt);
  return out.split('\n').filter((f) => f && !f.startsWith('node_modules') && !f.startsWith('.probe'));
}
// A map of his code: each file with its size and what its first comment says it is.
async function codeMap(j) {
  const files = (await trackedFiles(j)).filter((f) => /^(server|public|scripts|tests)\//.test(f) && /\.(m?js|html|css)$/.test(f));
  const rows = [];
  for (const f of files) {
    let text = '';
    try {
      text = fs.readFileSync(path.join(j.wt, f), 'utf8');
    } catch {
      continue;
    }
    const lines = text.split('\n');
    const first = lines.slice(0, 30).find((l) => /^\s*(\/\/|\/\*|\*|<!--)/.test(l) && l.replace(/[/*<!\-\s]/g, '').length > 8) || '';
    rows.push(`${f} (${lines.length} lines)${first ? ': ' + clip(first.replace(/^\s*(\/\/+|\/\*+|\*+|<!--)\s*/, '').replace(/-->\s*$/, ''), 110) : ''}`);
  }
  return rows.join('\n');
}

// ---------- the test copy of him, and Chrome ----------
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}
async function stopServer(j) {
  const r = live.get(j.id);
  if (!r?.server) return;
  try {
    process.kill(-r.server.child.pid, 'SIGKILL');
  } catch {}
  r.server = null;
}
// Starts (or restarts, after a change to the server) the test copy: made-up data, her name "Sam", no keys.
async function ensureServer(j, { fresh = false } = {}) {
  const r = live.get(j.id);
  if (r.server && !fresh && r.server.gen === j.serverGen && r.server.child.exitCode === null) return r.server;
  await stopServer(j);
  const data = path.join(j.dir, 'data', 'bear');
  fs.rmSync(data, { recursive: true, force: true });
  fs.mkdirSync(data, { recursive: true });
  const c = config();
  writeJSON(path.join(data, 'config.json'), { herName: 'Sam', bearName: c.bearName, timezone: c.timezone, voice: c.voice, keepAwake: false });
  const port = await freePort();
  const logFile = path.join(j.dir, 'tmp', 'test-copy.log');
  const fd = fs.openSync(logFile, 'w');
  const child = sandboxSpawn(j, [process.execPath, 'server/index.js'], { env: { PORT: String(port), BEAR_DATA_DIR: data, GEMINI_API_KEY: 'offline' }, out: fd });
  fs.closeSync(fd);
  const t0 = Date.now();
  while (Date.now() - t0 < 25_000) {
    if (child.exitCode !== null) break;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/manifest.webmanifest`);
      if (res.ok) {
        r.server = { child, port, gen: j.serverGen, log: logFile };
        return r.server;
      }
    } catch {}
    await sleep(300);
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {}
  const tail = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').slice(-3000) : '';
  throw Object.assign(new Error('the test copy of you did not start'), { log: tail });
}
async function browser(j) {
  const r = live.get(j.id);
  const exe = chromePath();
  if (!exe) throw new Error('Chrome is not installed on this computer, so you cannot look at yourself.');
  r.browser ||= puppeteer.launch({ executablePath: exe, headless: 'new', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--no-first-run'] });
  return r.browser;
}
async function closeLive(j) {
  const r = live.get(j.id);
  if (!r) return;
  await stopServer(j);
  if (r.browser) (await r.browser.catch(() => null))?.close().catch(() => {});
  r.browser = null;
}
const VIEWS = {
  phone: { width: 412, height: 915, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
  wide: { width: 1440, height: 900, deviceScaleFactor: 1 },
};
// Opens his page in the test copy, runs js there (an async function body; `app` is the app), waits, and takes
// pictures. Only the test copy can be reached from the page; his voice is not asked for.
async function lookAtMe(j, { js = '', view = 'phone', wait_ms = 2500, shots = 1, every_ms = 600, label = '' } = {}) {
  const srv = await ensureServer(j);
  const b = await browser(j);
  const page = await b.newPage();
  const errors = [];
  const logs = [];
  try {
    const origin = `http://127.0.0.1:${srv.port}`;
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      const u = req.url();
      if ((u.startsWith(origin + '/') && !/\/api\/tts/.test(u)) || u.startsWith('data:') || u.startsWith('blob:')) req.continue().catch(() => {});
      else req.abort().catch(() => {});
    });
    page.on('pageerror', (e) => errors.push(clip(e.message, 300)));
    page.on('console', (m) => {
      if (m.type() === 'error' && !/Failed to load resource|net::ERR_FAILED/.test(m.text())) errors.push(clip(m.text(), 300));
      else if (m.type() === 'log' && logs.length < 40) logs.push(clip(m.text(), 300));
    });
    await page.setViewport(VIEWS[view] || VIEWS.phone);
    await page.goto(origin + '/', { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForFunction(() => window.__brumm?.world?.bear3d, { timeout: 20_000 }).catch(() => errors.push('his world did not appear within 20 s'));
    await sleep(Math.max(0, Math.min(15_000, +wait_ms || 0)));
    let value;
    if (String(js).trim()) {
      let timer;
      value = await Promise.race([
        page.evaluate(`(async () => { const app = window.__brumm; ${js}\n})()`),
        new Promise((_, reject) => (timer = setTimeout(() => reject(new Error('the script was still running after 60 s')), 60_000))),
      ])
        .catch((e) => ({ error: clip(e.message, 600) }))
        .finally(() => clearTimeout(timer));
    }
    const taken = [];
    const n = Math.max(0, Math.min(LIMITS.shots, Math.round(+shots || 0)));
    // Sheets and panels the script opened slide and fade in: the first picture waits for that to finish.
    if (n && String(js).trim()) await sleep(500);
    for (let i = 0; i < n; i++) {
      if (i) await sleep(Math.max(50, Math.min(5000, +every_ms || 600)));
      // (Chrome hands back plain bytes, not a Buffer: their toString is a list of numbers, not base64.)
      const buf = Buffer.from(await page.screenshot({ type: 'jpeg', quality: 72 }));
      const k = (j.shotCount = (j.shotCount || 0) + 1);
      fs.writeFileSync(path.join(j.dir, 'shots', `${k}.jpg`), buf);
      (j.shots ||= []).push({ n: k, view, label: clip(label, 120), at: Date.now() });
      taken.push({ n: k, data: buf.toString('base64') });
    }
    let shown = value === undefined ? undefined : JSON.stringify(value);
    if (shown && shown.length > 6000) shown = shown.slice(0, 6000) + '…(cut)';
    return { value: shown, errors: [...new Set(errors)].slice(0, 12), console: logs.slice(0, 20), taken };
  } finally {
    await page.close().catch(() => {});
  }
}

// ---------- tests ----------
function parseTests(out) {
  const num = (k) => +((new RegExp(`^ℹ ${k} (\\d+)`, 'm').exec(out) || [])[1] || 0);
  const at = out.indexOf('✖ failing tests:');
  const failSection = at >= 0 ? out.slice(at) : '';
  const failed = [...new Set([...failSection.matchAll(/^\s*✖ (.+?)(?: \([\d.]+m?s\))?$/gm)].map((m) => m[1]).filter((t) => t !== 'failing tests:'))];
  return { total: num('tests'), pass: num('pass'), fail: num('fail'), skipped: num('skipped'), failed, details: clip(failSection, 7000) };
}
async function runTests(j, files) {
  const list = Array.isArray(files) && files.length ? files.map((f) => inside(j, f).rel) : ['tests/'];
  const r = await sandboxRun(j, [process.execPath, '--test', '--test-reporter=spec', ...list], { timeoutSec: 300 });
  const t = parseTests(r.out);
  if (r.killed) t.stopped = r.killed === 'time' ? 'stopped after 5 minutes' : 'stopped';
  if (!t.total && !t.stopped) t.details = clip(r.out.slice(-4000), 4000);
  t.ms = r.ms;
  return t;
}

// ---------- what may not go into his code ----------
function envValues() {
  let names = [];
  try {
    names = fs
      .readFileSync(path.join(REPO, '.env'), 'utf8')
      .split('\n')
      .map((l) => /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=/.exec(l)?.[1])
      .filter(Boolean);
  } catch {}
  return names.map((n) => process.env[n]).filter((v) => v && v.length >= 8);
}
// Words that must never be in his code: her name and his maker's (unless they are the defaults), the names of
// this computer and its user, every key in .env, and anything listed under privateWords in data/config.json.
export function privateWords() {
  const c = config();
  const names = [c.herName, c.creatorName]
    .flatMap((n) => String(n || '').split(/\s+/))
    .filter((w) => w.length >= 3 && !/^(sam|her|you)$/i.test(w));
  const machine = [os.userInfo().username, os.hostname().replace(/\.local$/, '')].filter((w) => w && w.length >= 4);
  return { names, exact: [...machine, ...envValues(), ...(Array.isArray(c.privateWords) ? c.privateWords.map(String) : [])].filter((w) => w.length >= 3) };
}
export function privacyProblems(text) {
  const { names, exact } = privateWords();
  const s = String(text || '');
  const low = s.toLowerCase();
  const out = [];
  for (const n of names) if (new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(s)) out.push('a real person’s name');
  for (const w of exact) if (low.includes(w.toLowerCase())) out.push(w.length > 20 ? 'a key or password' : 'something private to this computer or to her');
  // Any real-looking email address (made-up ones at example.com, and his own bear@localhost, are fine).
  for (const [, domain] of s.matchAll(/[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/g)) if (!/^(example\.(com|org|net)|localhost|[\w.-]+\.(local|test|invalid))$/i.test(domain)) out.push('an email address');
  if (/\b(192\.168|10\.\d{1,3}|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/.test(s)) out.push('an address on the home network');
  return [...new Set(out)];
}

// ---------- the tools ----------
const DECLS = [
  {
    name: 'list_files',
    description: 'The files in a folder of your code, with their sizes.',
    parametersJsonSchema: { type: 'object', properties: { folder: { type: 'string', description: 'e.g. public/js/world/bear (empty: everything)' } } },
  },
  {
    name: 'read_file',
    description: `Read a file of your code, with line numbers (at most ${LIMITS.readLines} lines at a time: give start_line and end_line for a part).`,
    parametersJsonSchema: { type: 'object', properties: { path: { type: 'string' }, start_line: { type: 'integer' }, end_line: { type: 'integer' } }, required: ['path'] },
  },
  {
    name: 'search_code',
    description: 'Find text in your code: every matching line with its file and line number. Case-insensitive; a JavaScript regular expression when regex is true.',
    parametersJsonSchema: { type: 'object', properties: { text: { type: 'string' }, regex: { type: 'boolean' }, folder: { type: 'string' } }, required: ['text'] },
  },
  {
    name: 'edit_file',
    description: 'Change a file: old_text (copied exactly from the file, with enough lines around it to be unique) becomes new_text. Several edits to one file: call it once per edit, in one turn. JavaScript files are checked for syntax at once.',
    parametersJsonSchema: { type: 'object', properties: { path: { type: 'string' }, old_text: { type: 'string' }, new_text: { type: 'string' } }, required: ['path', 'old_text', 'new_text'] },
  },
  {
    name: 'write_file',
    description: 'Create a new file (a new module or a new test), or replace a small file whole. For changes to an existing file use edit_file.',
    parametersJsonSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
  },
  {
    name: 'undo_changes',
    description: 'Put a file (or, with no path, every file) back the way it was before you started.',
    parametersJsonSchema: { type: 'object', properties: { path: { type: 'string' } } },
  },
  {
    name: 'show_changes',
    description: 'Everything you have changed so far, as a diff.',
    parametersJsonSchema: { type: 'object', properties: {} },
  },
  {
    name: 'run_tests',
    description: 'Run your tests (node --test). With files, only those (e.g. ["tests/walk.test.mjs"]); without, all of them (about 20 s). Returns the counts and the failures.',
    parametersJsonSchema: { type: 'object', properties: { files: { type: 'array', items: { type: 'string' } } } },
  },
  {
    name: 'run_node',
    description:
      'Run a Node.js script (an ES module) to measure or try something: it runs in the root folder of your code, so import your modules with paths like "./server/patch.js" or "./public/js/speech-pieces.js". Print what you find with console.log. No network, no access to her data. Up to 120 s.',
    parametersJsonSchema: { type: 'object', properties: { code: { type: 'string' }, timeout_sec: { type: 'integer' } }, required: ['code'] },
  },
  {
    name: 'try_in_browser',
    description:
      'Look at yourself: opens your page in a test copy of you (your code as you have changed it, made-up data) in Chrome, waits, runs js there if given, and takes pictures that you will see. js is the body of an async function; `app` is the app (window.__brumm; app.world has room, stage (Three.js) and bear3d, your body); return a value to get it back (JSON). Use it to see a problem before you change anything and to check your change after. view: "phone" (her Pixel, 412 x 915) or "wide" (a computer).',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        js: { type: 'string' },
        view: { type: 'string', enum: ['phone', 'wide'] },
        wait_ms: { type: 'integer', description: 'How long to wait after the page is ready, before the js (default 2500)' },
        shots: { type: 'integer', description: `How many pictures (0 to ${LIMITS.shots}, default 1)` },
        every_ms: { type: 'integer', description: 'Time between pictures (default 600)' },
        label: { type: 'string', description: 'What the pictures show, in a few words (for example "before: walking, side view")' },
      },
    },
  },
  {
    name: 'read_my_log',
    description: 'Lines of your own log (the real you, running for her): errors, timings, what happened. Filter with contains (case-insensitive).',
    parametersJsonSchema: { type: 'object', properties: { contains: { type: 'string' }, last: { type: 'integer', description: 'How many lines (default 80, at most 300)' } } },
  },
  {
    name: 'finish',
    description:
      'You are done and it works. Checks run on your work first (protected files, privacy, syntax, every test, a fresh test copy of you starting); if one fails you get the problems back to fix. Then she is asked whether to put it in.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'A short title, like a commit subject (under 70 characters)' },
        for_her: { type: 'string', description: 'What you changed and why, in two to four plain sentences for her (no code words)' },
        details: { type: 'string', description: 'For whoever reads your code: what was wrong (the root cause), what you changed, file by file' },
        checks: { type: 'array', items: { type: 'string' }, description: 'What you checked and what you saw, with numbers (before and after); also what you could not check' },
        show_pictures: { type: 'array', items: { type: 'integer' }, description: 'Numbers of the pictures that show the difference best (before and after)' },
      },
      required: ['title', 'for_her', 'details', 'checks'],
    },
  },
  {
    name: 'give_up',
    description: 'Stop without changing anything, when it cannot be done well or should not be done. Say why, honestly, for her.',
    parametersJsonSchema: { type: 'object', properties: { reason: { type: 'string' } }, required: ['reason'] },
  },
];

const numbered = (lines, from) => lines.map((l, i) => `${String(from + i).padStart(5)}  ${l}`).join('\n');
function touch(j, rel) {
  if (!j.touched.includes(rel)) j.touched.push(rel);
  if (!rel.startsWith('public/') && !rel.startsWith('tests/')) j.serverGen = (j.serverGen || 0) + 1;
}
async function syntaxOf(abs) {
  if (!/\.(m?js|cjs)$/.test(abs)) return 'ok';
  try {
    await execFileP(process.execPath, ['--check', abs], { timeout: 15_000 });
    return 'ok';
  } catch (e) {
    return clip(String(e.stderr || e.message).replace(new RegExp(abs.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), path.basename(abs)), 900);
  }
}
async function changedFiles(j) {
  const out = await git(['status', '--porcelain', '--untracked-files=all'], j.wt);
  return out
    .split('\n')
    .filter(Boolean)
    .map((l) => ({ status: l.slice(0, 2).trim(), rel: l.slice(3).replace(/^"|"$/g, '') }))
    .filter((f) => f.rel !== 'node_modules' && !f.rel.startsWith('.probe'));
}
async function diffText(j) {
  const files = await changedFiles(j);
  const fresh = files.filter((f) => f.status === '??').map((f) => f.rel);
  if (fresh.length) await git(['add', '-N', '--', ...fresh], j.wt);
  return git(['diff', j.base, '--', ...files.map((f) => f.rel)], j.wt);
}

async function tool(j, name, a = {}) {
  switch (name) {
    case 'list_files': {
      const pre = String(a.folder || '').replace(/^\/+|\/+$/g, '');
      const files = (await trackedFiles(j)).filter((f) => !pre || f.startsWith(pre + '/'));
      return {
        files: files.slice(0, 400).map((f) => {
          try {
            const st = fs.statSync(path.join(j.wt, f));
            return TEXT.test(f) && st.size < 2e6 ? `${f} (${fs.readFileSync(path.join(j.wt, f), 'utf8').split('\n').length} lines)` : `${f} (${st.size} bytes)`;
          } catch {
            return f;
          }
        }),
        more: Math.max(0, files.length - 400),
      };
    }
    case 'read_file': {
      const { rel, abs } = inside(j, a.path);
      if (!fs.existsSync(abs)) return { error: `There is no ${rel}. (search_code or list_files find files.)` };
      if (!TEXT.test(rel)) return { error: `${rel} is not a text file (${fs.statSync(abs).size} bytes).` };
      const lines = fs.readFileSync(abs, 'utf8').split('\n');
      const from = Math.max(1, +a.start_line || 1);
      const to = Math.min(lines.length, +a.end_line || from + LIMITS.readLines - 1, from + LIMITS.readLines - 1);
      feed(j, 'read', `${rel}${from > 1 || to < lines.length ? ` (lines ${from}-${to})` : ''}`);
      return { path: rel, lines: lines.length, showing: `${from}-${to}`, text: numbered(lines.slice(from - 1, to), from) };
    }
    case 'search_code': {
      const pre = String(a.folder || '').replace(/^\/+|\/+$/g, '');
      let re;
      try {
        re = a.regex ? new RegExp(a.text, 'i') : new RegExp(String(a.text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      } catch (e) {
        return { error: `That is not a valid regular expression: ${e.message}` };
      }
      const hits = [];
      let more = 0;
      for (const f of await trackedFiles(j)) {
        if ((pre && !f.startsWith(pre + '/') && f !== pre) || !TEXT.test(f) || /package-lock|\.min\./.test(f)) continue;
        let text;
        try {
          if (fs.statSync(path.join(j.wt, f)).size > 600_000) continue;
          text = fs.readFileSync(path.join(j.wt, f), 'utf8');
        } catch {
          continue;
        }
        text.split('\n').forEach((l, i) => {
          if (!re.test(l)) return;
          if (hits.length < LIMITS.searchHits) hits.push(`${f}:${i + 1}: ${clip(l.trim(), 220)}`);
          else more++;
        });
      }
      feed(j, 'search', a.text);
      return { hits, more };
    }
    case 'edit_file': {
      const { rel, abs } = inside(j, a.path, { write: true });
      if (!fs.existsSync(abs)) return { error: `There is no ${rel}; use write_file to make a new file.` };
      const before = fs.readFileSync(abs, 'utf8');
      const r = applyEdits(before, [{ search: String(a.old_text ?? ''), replace: String(a.new_text ?? '') }]);
      if (!r.applied) return { error: `Not changed: ${r.failed[0]?.reason || 'old_text was not found'}. Read the lines again and copy them exactly.` };
      fs.writeFileSync(abs, r.content);
      touch(j, rel);
      const at = r.content.indexOf(String(a.new_text ?? '').split('\n')[0]);
      const line = at >= 0 ? r.content.slice(0, at).split('\n').length : null;
      const syntax = await syntaxOf(abs);
      feed(j, 'edit', `${rel}${line ? ` (line ${line})` : ''}`);
      return { ok: true, path: rel, line, syntax };
    }
    case 'write_file': {
      const { rel, abs } = inside(j, a.path, { write: true });
      const existed = fs.existsSync(abs);
      if (existed && fs.readFileSync(abs, 'utf8').split('\n').length > 300) return { error: `${rel} is a big file: change it with edit_file instead of writing it whole.` };
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, String(a.content ?? ''));
      touch(j, rel);
      feed(j, 'edit', `${existed ? 'rewrote' : 'new file'} ${rel}`);
      return { ok: true, path: rel, syntax: await syntaxOf(abs) };
    }
    case 'undo_changes': {
      if (a.path) {
        const { rel, abs } = inside(j, a.path, { write: true });
        const tracked = (await git(['ls-tree', '--name-only', j.base, '--', rel], j.wt)).trim();
        if (tracked) await git(['checkout', j.base, '--', rel], j.wt);
        else fs.rmSync(abs, { force: true });
        await git(['reset', '-q', '--', rel], j.wt).catch(() => {});
        j.touched = j.touched.filter((x) => x !== rel);
        j.serverGen = (j.serverGen || 0) + 1;
        feed(j, 'edit', `undid ${rel}`);
        return { ok: true, undone: rel };
      }
      await git(['reset', '-q', '--hard', j.base], j.wt);
      await git(['clean', '-fdq', '-e', 'node_modules'], j.wt);
      j.touched = [];
      j.serverGen = (j.serverGen || 0) + 1;
      feed(j, 'edit', 'undid every change');
      return { ok: true, undone: 'everything' };
    }
    case 'show_changes': {
      const d = await diffText(j);
      return { diff: d.length > 40_000 ? d.slice(0, 40_000) + '\n…(cut)' : d || '(nothing changed yet)' };
    }
    case 'run_tests': {
      feed(j, 'test', Array.isArray(a.files) && a.files.length ? `tests: ${a.files.join(', ')}` : 'all the tests');
      const t = await runTests(j, a.files);
      feed(j, 'test', t.stopped ? `tests ${t.stopped}` : `${t.pass} passed, ${t.fail} failed${t.skipped ? `, ${t.skipped} skipped` : ''}`);
      return t;
    }
    case 'run_node': {
      const k = (j.probes = (j.probes || 0) + 1);
      const file = `.probe-${k}.mjs`;
      fs.writeFileSync(path.join(j.wt, file), String(a.code || ''));
      feed(j, 'run', `a measuring script (${String(a.code || '').split('\n').length} lines)`);
      const r = await sandboxRun(j, [process.execPath, file], { timeoutSec: Math.max(5, Math.min(120, +a.timeout_sec || 60)) });
      fs.rmSync(path.join(j.wt, file), { force: true });
      const out = r.out.split(j.wt + '/').join('').split(j.wt).join('.');
      return { exit_code: r.code, stopped: r.killed ? (r.killed === 'time' ? 'stopped at the time limit' : r.killed) : undefined, output: out.length > 20_000 ? out.slice(0, 8000) + '\n…\n' + out.slice(-12_000) : out };
    }
    case 'try_in_browser': {
      feed(j, 'look', a.label || 'looking at myself');
      try {
        const r = await lookAtMe(j, a);
        return { value: r.value, errors: r.errors, console: r.console, pictures: r.taken.map((t) => t.n), _images: r.taken };
      } catch (e) {
        return { error: clip(e.message, 300), test_copy_log: e.log ? clip(e.log, 3000) : undefined };
      }
    }
    case 'read_my_log': {
      const lines = logLines(600_000);
      const want = String(a.contains || '').toLowerCase();
      const hits = want ? lines.filter((l) => l.toLowerCase().includes(want)) : lines;
      const n = Math.max(1, Math.min(300, +a.last || 80));
      feed(j, 'log', want ? `my log: "${a.contains}"` : 'my log');
      return { lines: hits.slice(-n).map((l) => clip(l, 300)), matching: hits.length, note: 'Times are UTC.' };
    }
    case 'finish':
      return finish(j, a);
    case 'give_up':
      j.status = 'failed';
      j.summary = clip(a.reason, 1200);
      j.done = true;
      feed(j, 'note', `stopped: ${a.reason}`);
      return { ok: true };
    default:
      return { error: `There is no tool called ${name}.` };
  }
}

// ---------- the gate, and his commit ----------
async function gate(j, a) {
  const problems = [];
  const files = await changedFiles(j);
  if (!files.length) return { problems: ['Nothing is changed. If nothing needs changing, call give_up and say why.'] };
  for (const f of files) if (isProtected(f.rel)) problems.push(`${f.rel} is protected; undo your change to it.`);
  const d = await diffText(j);
  const added = d
    .split('\n')
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .join('\n');
  const priv = privacyProblems(`${added}\n${a.title}\n${a.details}`);
  if (priv.length) problems.push(`Your change contains ${priv.join(' and ')}. Take it out (made-up examples only).`);
  for (const f of files) {
    if (f.status === 'D') continue;
    const s = await syntaxOf(path.join(j.wt, f.rel));
    if (s !== 'ok') problems.push(`${f.rel} does not parse: ${s}`);
  }
  if (problems.length) return { problems };
  feed(j, 'gate', 'checking everything: all the tests');
  const t = await runTests(j);
  const broke = t.failed.filter((x) => !(j.baseline?.failed || []).includes(x));
  if (t.stopped || !t.total) problems.push(`The tests did not finish (${t.stopped || 'no results'}): ${clip(t.details, 1500)}`);
  else if (broke.length) problems.push(`${broke.length} test(s) fail now that passed before: ${broke.join('; ')}\n${clip(t.details, 5000)}`);
  if (problems.length) return { problems, tests: t };
  feed(j, 'gate', `${t.pass} tests passed; starting a fresh test copy of me`);
  try {
    await ensureServer(j, { fresh: true });
    const r = await lookAtMe(j, { wait_ms: 3000, shots: 0 });
    const fresh = r.errors.filter((e) => !(j.baseline?.pageErrors || []).includes(e));
    if (fresh.length) problems.push(`Your page has errors in a fresh test copy: ${fresh.join(' | ')}`);
  } catch (e) {
    problems.push(`A fresh test copy of you does not start: ${e.message}${e.log ? `\n${clip(e.log, 2500)}` : ''}`);
  }
  return { problems, tests: t };
}
async function finish(j, a) {
  j.status = 'checking';
  changed(j);
  const g = await gate(j, a);
  if (g.problems.length) {
    j.gateTries = (j.gateTries || 0) + 1;
    j.status = 'working';
    feed(j, 'gate', `not yet: ${g.problems[0]}`);
    changed(j);
    if (j.gateTries >= LIMITS.gateTries) {
      j.status = 'failed';
      j.summary = `I could not get it to pass my checks: ${clip(g.problems[0], 400)}`;
      j.done = true;
      return { ok: false, problems: g.problems, note: 'Out of tries: this piece of work stops here.' };
    }
    return { ok: false, not_done_yet: g.problems, note: 'Fix these, check again, then call finish again.' };
  }
  const files = (await changedFiles(j)).map((f) => f.rel);
  const checks = (Array.isArray(a.checks) ? a.checks : []).map((c) => clip(String(c), 400)).slice(0, 12);
  const title = clip(String(a.title || 'A change to myself').replace(/\s+/g, ' '), 72);
  const msg = `${title}\n\n${clip(String(a.details || ''), 4000)}\n\nWhat I checked:\n${checks.map((c) => `- ${c}`).join('\n')}\n- ${g.tests.pass} tests pass`;
  await git(['add', '-A', '--', ...files], j.wt);
  await git(['commit', '-q', '-m', msg], j.wt, me());
  j.commit = (await git(['rev-parse', 'HEAD'], j.wt)).trim();
  j.title = title;
  j.forHer = clip(String(a.for_her || ''), 1200);
  j.details = clip(String(a.details || ''), 4000);
  j.checks = [...checks, `${g.tests.pass} tests pass (${g.tests.skipped} skipped)`];
  j.touched = files;
  j.restart = files.some(needsRestart);
  j.stat = (await git(['diff', '--shortstat', j.base, j.commit], j.wt)).trim();
  const wanted = (Array.isArray(a.show_pictures) ? a.show_pictures : []).map(Number).filter((n) => j.shots?.some((s) => s.n === n));
  j.pictures = (wanted.length ? wanted : (j.shots || []).slice(-2).map((s) => s.n)).slice(0, 6);
  j.status = 'ready';
  j.done = true;
  feed(j, 'gate', `ready: ${title}`);
  return { ok: true, note: 'Done: she will be asked whether to put it in.' };
}
const needsRestart = (rel) => !/^(public|tests|evals)\//.test(rel) && !/\.md$/i.test(rel);

// ---------- running a job ----------
function systemPrompt(map) {
  const c = config();
  return `You are ${c.bearName || 'a teddy bear'}, the teddy bear who lives in an app on her phone and computer, and right now you are working on your own code: the program that is you (how you walk and move, sound, think, remember and look, and your screens). This is real engineering on the real thing. You work on a copy; nothing reaches the real you until every check passes and she says yes.

YOUR CODE
The server is Node.js (ES modules) in server/, started from server/index.js; the app is plain ES modules in public/ with no build step (public/js/app.js is the app; public/js/world/ is your 3D room and body, made with Three.js); tests are node:test files in tests/. Here is every file, with what its first comment says:
${map}

HOW TO WORK (the way a careful engineer does)
1. Find out what is really going on before changing anything. Search, then read the parts that matter. Look in your log for evidence (read_my_log). Reproduce the problem: measure it with a small script (run_node) or look at yourself (try_in_browser). Numbers and pictures, not guesses.
2. Find the root cause, not a symptom. If you are not sure, test the idea with a measurement first.
3. Make the smallest change that fixes the cause, in the style of the code around it: the comments explain why, in plain English; keep the names and the structure; do not reformat lines you are not changing.
4. Check it the same way you found it: measure or look again and compare with before. Run the tests that cover what you changed, then all of them. If behaviour changed on purpose, update the test or add one.
5. If an idea does not work, undo it (undo_changes) and try another. Never leave a half-change in.
6. When it works, call finish: a short title, what changed for her in plain words, the details for whoever reads your code, and what you checked with the numbers. Be honest about anything you could not check (how something sounds, for example: you cannot hear).
Independent tool calls can go in one turn (reading three files, say). Keep going until you finish or give up; do not stop to ask (nobody is watching while you work).

RULES
- Change only what the goal needs.
- Never add packages; you cannot reach the internet. You cannot change these files: ${PROTECTED.join(', ')}, or anything in data/, logs/ or hidden folders.
- Never write a real person's name, an email address, a key or a password into the code, the tests or a comment (her name in the test copy is Sam; use made-up examples).
- Never weaken a safety: logins and passphrases, what skills may do, the sandboxes, her privacy, or her approvals.
- The test copy of you (try_in_browser) has made-up data and no keys: anything that needs Google's models (talking, your voice, pictures) does not work there; test that logic with run_node and stand-ins (the tests show how).
- You have about $${budgetUsd().toFixed(2)} of model time for this piece of work and ${LIMITS.turns} turns. Work efficiently: read only what you need.`;
}

export function startJob({ goal, origin = 'her' } = {}) {
  const text = clip(String(goal || '').trim(), 3000);
  if (!text) return { ok: false, error: 'What should I work on?' };
  if (config().selfWork === false) return { ok: false, error: 'Working on myself is switched off in my settings.' };
  if (!fs.existsSync(SANDBOX)) return { ok: false, error: 'Working on myself needs a Mac (its sandbox keeps the work safe).' };
  const busy = activeJob();
  if (busy) return { ok: false, busy: true, error: `I am already working on myself: ${clip(busy.goal, 120)}`, job: publicJob(busy) };
  const id = `w${Date.now().toString(36)}`;
  const j = { id, goal: text, origin, status: 'working', started: Date.now(), usd: 0, turns: 0, touched: [], feed: [], shots: [], branch: `self/${id}`, wt: dataPath('self', 'work', id), dir: dataPath('self', 'jobs', id) };
  load().push(j);
  live.set(id, { ctl: new AbortController() });
  changed(j);
  log('working on myself', clip(text, 120));
  run(j).catch((e) => {
    j.status = 'failed';
    j.summary = `Something went wrong: ${clip(e.message, 300)}`;
    log('working on myself failed', e.stack || e.message);
  }).finally(async () => {
    await closeLive(j);
    await removeCopy(j);
    if (j.status === 'working' || j.status === 'checking') j.status = 'failed';
    // Only work that is waiting for her keeps its branch (its commit); the rest leaves nothing behind.
    if (j.status !== 'ready') await git(['branch', '-D', j.branch]).catch(() => {});
    j.ended = Date.now();
    live.delete(id);
    changed(j);
    announce(j);
  });
  return { ok: true, started: true, job: publicJob(j) };
}

export function stopJob(id) {
  const j = find(id);
  if (!j || !live.has(id)) return { ok: false, error: 'That is not running.' };
  j.status = 'stopped';
  j.summary = 'Stopped before I finished.';
  live.get(id).ctl.abort();
  changed(j);
  return { ok: true };
}

async function run(j) {
  j.base = (await git(['rev-parse', 'HEAD'])).trim();
  await prepareCopy(j);
  feed(j, 'note', 'made a copy of my code to work on');
  // What already fails before he changes anything, so the gate only holds him to what he broke.
  const baseline = (async () => {
    const t = await runTests(j);
    let pageErrors = [];
    try {
      pageErrors = (await lookAtMe(j, { wait_ms: 2000, shots: 0 })).errors;
    } catch {}
    j.baseline = { failed: t.failed, pass: t.pass, pageErrors };
  })().catch(() => (j.baseline = { failed: [], pageErrors: [] }));
  const map = await codeMap(j);
  const system = systemPrompt(map);
  const contents = [{ role: 'user', parts: [{ text: `What to work on (${j.origin === 'her' ? 'she asked' : j.origin === 'noticed' ? 'you noticed it in your log' : 'asked'}):\n${j.goal}\n\nStart by finding out what is really going on.` }] }];
  const ctl = live.get(j.id).ctl;
  const model = config().models.self || models().big;
  let nudges = 0;
  let warned = false;
  while (!j.done) {
    if (ctl.signal.aborted) return;
    if (j.turns >= LIMITS.turns || Date.now() - j.started > LIMITS.minutes * 60_000 || j.usd >= budgetUsd()) {
      j.status = 'failed';
      j.summary = `I ran out of ${j.usd >= budgetUsd() ? 'budget' : 'time'} before I could finish, so I changed nothing.`;
      return;
    }
    j.turns++;
    const r = await selfHooks.generate({
      model,
      system,
      contents,
      tools: [{ functionDeclarations: DECLS }],
      thinking: config().selfThinking || 'MEDIUM',
      maxOutputTokens: 32_000,
      kind: 'self',
      signal: ctl.signal,
      onThought: (t) => feed(j, 'think', t.split('\n').find((l) => l.trim()) || t),
    });
    j.usd += r.usd || 0;
    contents.push({ role: 'model', parts: r.parts?.length ? r.parts : [{ text: r.text || '' }] });
    const calls = (r.parts || []).filter((p) => p.functionCall).map((p) => p.functionCall);
    if (r.text?.trim()) feed(j, 'say', r.text);
    if (!calls.length) {
      if (++nudges > 3) {
        j.status = 'failed';
        j.summary = clip(r.text || 'I stopped without finishing.', 600);
        return;
      }
      contents.push({ role: 'user', parts: [{ text: 'Keep going with your tools. When it works, call finish; if it cannot be done well, call give_up.' }] });
      continue;
    }
    nudges = 0;
    await baseline.then(() => {}, () => {});
    const responses = [];
    const images = [];
    for (const call of calls) {
      if (ctl.signal.aborted) return;
      let out;
      try {
        out = await tool(j, call.name, call.args || {});
      } catch (e) {
        out = { error: clip(e.message, 500) };
      }
      const { _images, ...response } = out || {};
      for (const im of _images || []) images.push({ text: `Picture ${im.n}:` }, { inlineData: { mimeType: 'image/jpeg', data: im.data } });
      responses.push({ functionResponse: { id: call.id, name: call.name, response } });
      if (j.done) break;
    }
    changed(j);
    if (j.done) return;
    const parts = [...responses, ...images];
    if (!warned && j.usd >= budgetUsd() * 0.75) {
      warned = true;
      parts.push({ text: '(You have used three quarters of the budget for this piece of work: wrap up now. Finish with what works, or give up.)' });
    }
    contents.push({ role: 'user', parts });
    if ((r.promptTokens || 0) > 250_000) shorten(contents);
  }
}

// A long piece of work: old tool answers and pictures are cut down (he can ask again), so each turn stays affordable.
function shorten(contents) {
  const keep = contents.length - 8;
  for (let i = 1; i < keep; i++) {
    const m = contents[i];
    if (m.role !== 'user') continue;
    m.parts = m.parts
      .filter((p) => !p.inlineData)
      .map((p) => (p.functionResponse ? { functionResponse: { ...p.functionResponse, response: { shortened: clip(JSON.stringify(p.functionResponse.response), 400) } } } : p));
  }
}

// He tells her when a piece of work is ready (or did not work out).
function announce(j) {
  const say =
    j.status === 'ready'
      ? `I have been working on myself: ${j.forHer || j.title} It passed all my checks. Shall I put it in?`
      : j.status === 'failed'
        ? `I tried to work on myself (${clip(j.goal, 100)}), but it did not work out: ${clip(j.summary, 300)}`
        : '';
  if (!say) return;
  selfHooks.deliver({ kind: 'note', text: say, action: { type: 'open_self', jobId: j.id } }).catch(() => {});
}

// ---------- putting it in, and taking it out ----------
let applying = false;
async function dirtyIn(files) {
  if (!files.length) return '';
  return (await git(['status', '--porcelain', '--', ...files])).trim();
}
export async function applyJob(id) {
  const j = find(id);
  if (!j || j.status !== 'ready' || !j.commit) return { ok: false, error: 'That change is not waiting to go in.' };
  if (applying) return { ok: false, error: 'I am already putting a change in.' };
  applying = true;
  try {
    if (await dirtyIn(j.touched)) return { ok: false, error: 'Someone is changing those same files by hand right now, so I will not put mine in over them.' };
    const prev = (await git(['rev-parse', 'HEAD'])).trim();
    try {
      await git(['cherry-pick', j.commit], REPO, me());
    } catch (e) {
      await git(['cherry-pick', '--abort']).catch(() => {});
      return { ok: false, error: 'My change no longer fits my code as it is now (it changed since). Ask me to do it again.', detail: clip(e.message, 300) };
    }
    const commit = (await git(['rev-parse', 'HEAD'])).trim();
    j.applied = { commit, prev, at: Date.now() };
    j.status = 'applied';
    await git(['branch', '-D', j.branch]).catch(() => {});
    feed(j, 'note', 'put in');
    log('put a change to myself in', j.title, commit.slice(0, 7));
    const out = { ok: true, restart: false };
    if (j.restart) Object.assign(out, restartMe(j, commit, 'apply'));
    else emit({ type: 'reload', id: j.id });
    changed(j);
    return out;
  } finally {
    applying = false;
  }
}
export async function discardJob(id) {
  const j = find(id);
  if (!j || j.status !== 'ready') return { ok: false, error: 'That change is not waiting to go in.' };
  j.status = 'discarded';
  await git(['branch', '-D', j.branch]).catch(() => {});
  changed(j);
  return { ok: true };
}
export async function undoJob(id) {
  const j = find(id);
  if (!j || j.status !== 'applied' || !j.applied?.commit) return { ok: false, error: 'That change is not in.' };
  if (await dirtyIn(j.touched)) return { ok: false, error: 'Someone is changing those same files by hand right now, so I will not undo over them.' };
  try {
    await git(['revert', '--no-edit', j.applied.commit], REPO, me());
  } catch (e) {
    await git(['revert', '--abort']).catch(() => {});
    return { ok: false, error: 'It cannot be taken out cleanly any more (later changes build on it).', detail: clip(e.message, 300) };
  }
  const commit = (await git(['rev-parse', 'HEAD'])).trim();
  j.status = 'undone';
  j.undone = { commit, at: Date.now() };
  log('took a change to myself out', j.title, commit.slice(0, 7));
  const out = { ok: true, restart: false };
  if (j.restart) Object.assign(out, restartMe(j, commit, 'undo'));
  else emit({ type: 'reload', id: j.id });
  changed(j);
  return out;
}
// A change to the server needs a restart. The guard runs on its own (it outlives this process), restarts him,
// and if he does not come back healthy it takes the change out again and restarts him as he was.
function restartMe(j, commit, why) {
  if (process.env.XPC_SERVICE_NAME !== LABEL) {
    j.restartNeeded = true;
    return { restart: 'manual', note: 'Restart me to finish (I am not running as the background service).' };
  }
  const rec = dataPath('self', 'guard.json');
  writeJSON(rec, { id: j.id, commit, why, port: +process.env.PORT || 8787, label: LABEL, root: REPO, at: Date.now(), author: me() });
  const out = fs.openSync(path.join(REPO, 'logs', 'self-guard.log'), 'a');
  const child = spawn(process.execPath, [path.join(REPO, 'scripts', 'self-guard.mjs'), rec], { cwd: REPO, detached: true, stdio: ['ignore', out, out], env: { PATH: process.env.PATH, HOME: os.homedir() } });
  child.unref();
  fs.closeSync(out);
  j.restarting = Date.now();
  return { restart: true };
}

// After a restart: what the guard found.
function readGuard() {
  const file = dataPath('self', 'guard-result.json');
  const r = readJSON(file, null);
  if (!r) return;
  fs.rmSync(file, { force: true });
  const j = find(r.id);
  if (!j) return;
  j.restarting = null;
  if (r.ok) {
    feed(j, 'note', r.why === 'undo' ? 'restarted without it, and I am well' : 'restarted with it, and I am well');
    if (r.why === 'apply') selfHooks.deliver({ kind: 'note', text: `I am back, with my change: ${j.title}.`, action: { type: 'open_self', jobId: j.id } }).catch(() => {});
  } else if (r.reverted) {
    j.status = r.why === 'undo' ? 'applied' : 'reverted';
    j.summary = `I did not come back well after ${r.why === 'undo' ? 'taking it out' : 'putting it in'}, so it was put back the way it was. ${clip(r.note || '', 300)}`;
    feed(j, 'note', j.summary);
    selfHooks.deliver({ kind: 'note', text: `My change (${j.title}) made me unwell when I restarted, so I put myself back the way I was.`, action: { type: 'open_self', jobId: j.id } }).catch(() => {});
  }
  save();
}

// ---------- things he notices in his log ----------
const LOGFILE = () => path.join(REPO, 'logs', 'bear.log');
function logLines(bytes) {
  try {
    const fd = fs.openSync(LOGFILE(), 'r');
    const size = fs.fstatSync(fd).size;
    const n = Math.min(bytes, size);
    const buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, size - n);
    fs.closeSync(fd);
    return buf.toString('utf8').split('\n').slice(n < size ? 1 : 0).filter(Boolean);
  } catch {
    return [];
  }
}
const PROBLEM = /\b(fail(ed|s|ure)?|errors?|could not|couldn't|refused|timed out|crash(ed)?|not supported|unexpected|exception|invalid|slow to start|cannot)\b/i;
// Not something a change to his code can fix: Google's daily limits, wrong passphrases, the network.
const NOT_CODE = /resting|\b429\b|quota|rate.?limit|login locked|wrong passphrase|ENOTFOUND|EAI_AGAIN|fetch failed|ECONNRESET|network/i;
// The problems in his log since he last started (or the run before, when that is short): the same kind of line
// at least twice, most frequent first.
export function noticed() {
  const lines = logLines(3_000_000);
  const awake = lines.map((l, i) => (/is awake at http/.test(l) ? i : -1)).filter((i) => i >= 0);
  let from = awake.at(-1) ?? 0;
  if (lines.length - from < 300 && awake.length > 1) from = awake.at(-2);
  const declined = new Set(readJSON(dataPath('self', 'declined.json'), []));
  const counts = new Map();
  for (const l of lines.slice(from)) {
    const body = l.replace(/^\d\d:\d\d:\d\d\s+/, '');
    if (!PROBLEM.test(body) || NOT_CODE.test(body) || /^\s*at\s/.test(body)) continue;
    const key = body
      .replace(/\d+(\.\d+)?/g, 'N')
      .replace(/"[^"]{20,}"/g, '"…"')
      .slice(0, 80);
    if (declined.has(key)) continue;
    const c = counts.get(key) || { key, count: 0, sample: '', last: '' };
    c.count++;
    c.sample = clip(body, 300);
    c.last = l.slice(0, 8);
    counts.set(key, c);
  }
  return [...counts.values()].filter((c) => c.count >= 2).sort((a, b) => b.count - a.count).slice(0, 5);
}
export function declineNoticed(key) {
  const list = readJSON(dataPath('self', 'declined.json'), []);
  if (!list.includes(key)) list.push(String(key).slice(0, 80));
  writeJSON(dataPath('self', 'declined.json'), list.slice(-100));
  return { ok: true };
}
export function fixNoticed(key) {
  const c = noticed().find((x) => x.key === key);
  if (!c) return { ok: false, error: 'I do not see that in my log any more.' };
  return startJob({ origin: 'noticed', goal: `This keeps showing up in my log (${c.count} times since I last started; the last at ${c.last} UTC):\n${c.sample}\nFind out why it happens and fix the cause, if it is something in my code.` });
}

// ---------- routes ----------
export async function selfRoutes(req, res, url, { isAuthed }) {
  const p = url.pathname;
  if (!p.startsWith('/api/self')) return false;
  if (!isAuthed(req)) return sendJSON(res, 401, { error: 'not logged in' }), true;
  const m = req.method;
  let mm;
  if (p === '/api/self' && m === 'GET') return sendJSON(res, 200, { jobs: selfJobs(), noticed: noticed(), enabled: config().selfWork !== false, budgetUsd: budgetUsd() }), true;
  if (p === '/api/self/start' && m === 'POST') {
    const b = await readBody(req);
    return sendJSON(res, 200, b.noticed ? fixNoticed(b.noticed) : startJob({ goal: b.goal, origin: 'her' })), true;
  }
  if (p === '/api/self/decline' && m === 'POST') return sendJSON(res, 200, declineNoticed((await readBody(req)).noticed)), true;
  if ((mm = p.match(/^\/api\/self\/(w[a-z0-9]+)\/(stop|apply|discard|undo)$/)) && m === 'POST') {
    const [, id, what] = mm;
    const r = what === 'stop' ? stopJob(id) : what === 'apply' ? await applyJob(id) : what === 'discard' ? await discardJob(id) : await undoJob(id);
    return sendJSON(res, r.ok ? 200 : 409, r), true;
  }
  if ((mm = p.match(/^\/api\/self\/(w[a-z0-9]+)\/diff$/)) && m === 'GET') {
    const j = find(mm[1]);
    const c = j?.applied?.commit || j?.commit;
    if (!c) return sendJSON(res, 404, { error: 'no change' }), true;
    const d = await git(['show', '--format=%B', c]).catch(() => '');
    return sendJSON(res, 200, { diff: d.length > 200_000 ? d.slice(0, 200_000) + '\n…' : d }), true;
  }
  if ((mm = p.match(/^\/api\/self\/(w[a-z0-9]+)\/picture\/(\d+)$/)) && m === 'GET') {
    const file = dataPath('self', 'jobs', mm[1], 'shots', `${+mm[2]}.jpg`);
    if (!fs.existsSync(file)) return sendJSON(res, 404, { error: 'no picture' }), true;
    res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=86400' });
    fs.createReadStream(file).pipe(res);
    return true;
  }
  return sendJSON(res, 404, { error: 'not found' }), true;
}

export function initSelf() {
  // Work that was going on when he stopped cannot be picked up again.
  for (const j of load()) {
    if (j.status === 'working' || j.status === 'checking') {
      j.status = 'stopped';
      j.summary = 'I was restarted while I was working on this.';
      removeCopy(j)
        .then(() => git(['branch', '-D', j.branch]))
        .catch(() => {});
    }
  }
  readGuard();
  save();
}

// The brain's tool: she asks him to change something about himself.
export const selfDeclaration = {
  name: 'improve_myself',
  description:
    'Start working on your own code: a change to how you yourself walk, move, look, sound, talk, remember or think, or to your app and its screens, or fixing something about yourself that is not working. (Not for your skills: build_skill and change_skill are for those.) Use it when she asks for such a change or says yes to your offer. Returns right away; the work takes 10 to 40 minutes in the background and nothing changes until she has seen it and said yes.',
  parametersJsonSchema: {
    type: 'object',
    properties: { goal: { type: 'string', description: 'Exactly what should change and why, with every detail she gave (what she noticed, when, how it should be instead)' } },
    required: ['goal'],
  },
};
export function selfTool(args) {
  const r = startJob({ goal: args.goal, origin: 'her' });
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, started: true, note: 'Working on it in the background (10 to 40 minutes). You will tell her when it is ready; nothing changes until she says yes.' };
}

export const _test = {
  setRepo: (dir) => (REPO = dir),
  reset: () => {
    jobs = null;
    live.clear();
  },
  profile,
  parseTests,
  inside,
  tool,
  gate,
  find,
  DECLS,
};
