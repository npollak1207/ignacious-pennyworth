// Each person's own bear, and the public demo: the same code as the original, run as its own process with its own
// data folder (people/<id>/data), listening only on this computer. The original bear's process checks codes
// (codes.js) and passes each person's requests through to their own bear with a secret only these processes
// know, so a bear answers nobody else. Their chats, memories and settings stay in their own folder. Only the
// original works on the shared code; when he restarts with a change, everyone's bear restarts with him.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { ROOT, log, writeJSON, sendJSON } from './util.js';
import { config } from './config.js';
import { COOKIE, personById } from './codes.js';
import { BACKUP_DIR } from './backup.js';

export const PEOPLE = process.env.BEAR_PEOPLE_DIR ? path.resolve(process.env.BEAR_PEOPLE_DIR) : path.join(ROOT, 'people');
export const ROUTER_HEADER = 'x-bear-router';
const TOKEN = crypto.randomBytes(24).toString('base64url');
const bears = new Map(); // person id -> { child, port (once awake), ready, stopped, gaveUp, restarts, lastUsed, used }
const resetting = new Set(); // (the demo, while it is wiped)

export const bearDir = (id) => path.join(PEOPLE, id);
export const running = () => [...bears.entries()].filter(([, b]) => !b.stopped && b.port).map(([id, b]) => ({ id, port: b.port, pid: b.child?.pid }));

// A port nobody is using right now, from the system (only for the moment the bear starts: it reports back
// once it really listens there, and if it could not, it stops and the next start gets another).
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

// A new bear knows the name of its person and who made him, and starts with the original's practical settings
// (where and when, his voice, what he may spend); nothing personal. The rest he learns as they talk.
const CARRY = ['bearName', 'creatorName', 'timezone', 'location', 'units', 'voice', 'micMode', 'budget'];
function firstConfig(user) {
  const f = path.join(bearDir(user.id), 'data', 'config.json');
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  fs.chmodSync(bearDir(user.id), 0o700);
  if (fs.existsSync(f)) return;
  const c = config();
  // (not for the public demo: where he lives, or even his time zone, would tell visitors where you live)
  const start = Object.fromEntries(CARRY.filter((k) => c[k] !== undefined && c[k] !== null && !(user.role === 'demo' && (k === 'location' || k === 'timezone'))).map((k) => [k, c[k]]));
  writeJSON(f, { ...start, herName: user.role === 'demo' ? 'friend' : user.name, pronoun: user.pronoun || 'she' });
}

const WAKE_MS = 45_000;
const MAX_RESTARTS = 5; // an hour; then it is left off until the original bear restarts

// Starts their bear if it is not running. Requests go to it only once it has said, over its own channel to
// this process, that it is listening (b.ready), and only while it runs: never to whatever else might be on
// that port.
export function startBear(user) {
  if (!user || user.role === 'original') return null;
  const had = bears.get(user.id);
  if (had && (!had.stopped || had.gaveUp)) return had;
  const b = { child: null, port: 0, stopped: false, gaveUp: false, restarts: had?.restarts || [] };
  bears.set(user.id, b);
  b.ready = (async () => {
    firstConfig(user);
    const port = await freePort();
    if (b.stopped) throw new Error('stopped');
    // (its log in its own folder, with the rest of theirs)
    const out = fs.openSync(path.join(bearDir(user.id), 'bear.log'), 'a', 0o600);
    const env = {
      ...process.env,
      PORT: String(port),
      BEAR_DATA_DIR: path.join(bearDir(user.id), 'data'),
      // (their daily backups beside the original's, in a folder of their own: never mixed up or pruned together)
      BEAR_BACKUP_DIR: path.join(BACKUP_DIR, 'people', user.id),
      BEAR_ROUTER_TOKEN: TOKEN,
      BEAR_INSTANCE: user.id,
      BEAR_DEMO: user.role === 'demo' ? '1' : '',
      // (where Google sends its sign-ins back: this computer through the original's port, or his address)
      BEAR_MAIN_PORT: String(+process.env.PORT || 8787),
      BEAR_OAUTH_HOST: process.env.BEAR_PUBLIC_HOST || '',
      // (only on this computer, never its own way in from outside, and no service of its own to restart)
      BEAR_LAN: '0',
      BEAR_PUBLIC_HOST: '',
      BEAR_PASSPHRASE: '',
      BEAR_ACCESS_TEAM: '',
      BEAR_ACCESS_AUD: '',
      BEAR_SERVICE: '',
      XPC_SERVICE_NAME: '',
      INVOCATION_ID: '',
    };
    // (node's own flags as the original was started with, but not its .env: everything it needs is in env above)
    const flags = process.execArgv.filter((a) => !a.startsWith('--env-file'));
    const child = spawn(process.execPath, [...flags, path.join(ROOT, 'server', 'index.js')], { cwd: ROOT, env, stdio: ['ignore', out, out, 'ipc'] });
    fs.closeSync(out);
    b.child = child;
    child.on('exit', (code, sig) => exited(user, b, code ?? sig));
    log(`bears: ${user.id}'s own bear is waking up`);
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('their bear did not wake up')), WAKE_MS);
      child.on('message', (m) => {
        if (m?.awake !== port) return;
        clearTimeout(t);
        b.port = port;
        log(`bears: ${user.id}'s own bear is awake on port ${port}`);
        resolve();
      });
      child.once('exit', () => (clearTimeout(t), reject(new Error('their bear stopped'))));
    });
  })();
  b.ready.catch(() => {});
  return b;
}

function exited(user, b, why) {
  b.port = 0;
  if (b.stopped) return;
  b.stopped = true;
  const now = Date.now();
  b.restarts = b.restarts.filter((t) => t > now - 3_600_000);
  if (b.restarts.length >= MAX_RESTARTS) {
    b.gaveUp = true;
    return log(`bears: ${user.id}'s bear keeps stopping (${why}); left off until the original bear restarts`);
  }
  b.restarts.push(now);
  log(`bears: ${user.id}'s bear stopped (${why}); starting it again`);
  setTimeout(() => {
    const u = personById(user.id);
    if (u && u.role !== 'original' && bears.get(user.id) === b) startBear(u);
  }, 5000).unref();
}

export function stopBear(id) {
  const b = bears.get(id);
  if (!b) return;
  bears.delete(id);
  if (b.stopped) return;
  b.stopped = true;
  b.port = 0;
  const c = b.child;
  if (!c || c.exitCode !== null || c.signalCode !== null) return;
  c.kill('SIGTERM');
  setTimeout(() => c.exitCode === null && c.signalCode === null && c.kill('SIGKILL'), 8000).unref();
}
export const stopAll = () => [...bears.keys()].forEach(stopBear);

// When the codes change: everyone with a bear of their own has it running; no other bear runs.
export function sync(users) {
  const own = new Map(users.filter((u) => u.role !== 'original').map((u) => [u.id, u]));
  for (const id of bears.keys()) if (!own.has(id)) stopBear(id);
  for (const u of own.values()) startBear(u);
}

// A removed person's bear is kept (people/.removed), not deleted, in case it was a mistake.
export function archive(id) {
  stopBear(id);
  const dir = bearDir(id);
  if (!fs.existsSync(dir)) return null;
  const to = path.join(PEOPLE, '.removed', `${id}-${new Date().toISOString().slice(0, 10)}-${Date.now().toString(36)}`);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  setTimeout(() => {
    try {
      fs.renameSync(dir, to);
    } catch (e) {
      log('bears: could not put the removed bear away:', e.message);
    }
  }, 1500).unref();
  return to;
}

// ---------- passing requests through ----------
const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'proxy-authorization', 'proxy-authenticate']);
function headersFor(req, { ip, secure, here = false, viaAddress = false }, upgrade = false) {
  const h = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (HOP.has(k) || k === ROUTER_HEADER || k.startsWith('x-bear-') || k === 'forwarded' || k.startsWith('x-forwarded-') || k.startsWith('cf-') || k.startsWith('tailscale-')) continue;
    if (k === 'cookie') {
      // (their bear does not need the sign-in cookie)
      const kept = String(v)
        .split(/;\s*/)
        .filter((c) => c && !c.startsWith(`${COOKIE}=`))
        .join('; ');
      if (kept) h.cookie = kept;
      continue;
    }
    h[k] = v;
  }
  if (upgrade) Object.assign(h, { connection: 'Upgrade', upgrade: req.headers.upgrade });
  h['x-forwarded-for'] = String(ip || '');
  h['x-forwarded-proto'] = secure ? 'https' : 'http';
  // (from this computer itself, or through his address: what their bear may do, and where sign-ins come back to)
  h['x-bear-here'] = here ? '1' : '0';
  h['x-bear-via'] = viaAddress ? 'address' : 'other';
  h[ROUTER_HEADER] = TOKEN;
  return h;
}

// Their bear, awake: its port, or null (with why).
async function awake(user, { using = false } = {}) {
  if (resetting.has(user.id)) return { why: 'waking' };
  const b = startBear(user);
  if (!b) return { why: 'no bear' };
  if (b.gaveUp) return { why: 'unwell' };
  try {
    await b.ready;
  } catch {
    return { why: 'waking' };
  }
  if (b.stopped || !b.port) return { why: 'waking' };
  b.lastUsed = Date.now();
  if (using) b.used = true;
  return { port: b.port };
}

// Opening the page while their bear is not awake: a plain page that tries again by itself (no scripts).
function notAwakePage(res, unwell) {
  const text = unwell ? 'Your bear could not wake up. Try again later, or tell the person who invited you.' : 'Your bear is waking up…';
  res.writeHead(503, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
    'x-content-type-options': 'nosniff',
    ...(unwell ? {} : { 'retry-after': '5', refresh: '5' }),
  });
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${text}</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#efe8dd;color:#241d18;font:18px/1.5 Georgia,serif"><p>${text}</p></body>`);
}

export async function proxy(user, req, res, how) {
  const { port, why } = await awake(user, { using: req.method !== 'GET' });
  const page = req.method === 'GET' && /text\/html/.test(req.headers.accept || '');
  if (!port && page) return notAwakePage(res, why === 'unwell');
  if (!port)
    return why === 'unwell'
      ? sendJSON(res, 503, { error: 'Your bear could not wake up. Try again later, or tell the person who invited you.' })
      : sendJSON(res, 503, { error: 'Your bear is waking up. Try again in a moment.' }, { 'retry-after': '5' });
  const up = http.request({ host: '127.0.0.1', port, method: req.method, path: req.url, headers: headersFor(req, how) }, (r) => {
    const headers = {};
    for (const [k, v] of Object.entries(r.headers)) if (!HOP.has(k)) headers[k] = v;
    res.writeHead(r.statusCode || 502, headers);
    r.pipe(res);
  });
  up.on('error', () => {
    if (!res.headersSent) sendJSON(res, 502, { error: 'Your bear did not answer. Try again in a moment.' });
    else res.destroy();
  });
  res.on('close', () => up.destroy());
  req.pipe(up);
}

export async function proxyUpgrade(user, req, socket, head, how) {
  const { port } = await awake(user, { using: true });
  if (!port) return socket.destroy();
  const up = net.connect(port, '127.0.0.1', () => {
    let s = `${req.method} ${req.url} HTTP/1.1\r\n`;
    for (const [k, v] of Object.entries(headersFor(req, how, true))) for (const one of [v].flat()) s += `${k}: ${one}\r\n`;
    up.write(`${s}\r\n`);
    if (head?.length) up.write(head);
    socket.pipe(up).pipe(socket);
  });
  up.on('error', () => socket.destroy());
  socket.on('error', () => up.destroy());
  socket.on('close', () => up.destroy());
}

// In a person's own bear: did this request come through the original bear's process (a signed-in person)?
export function fromRouter(req) {
  const t = process.env.BEAR_ROUTER_TOKEN;
  if (!t) return false;
  const a = req.socket?.remoteAddress || '';
  const loop = a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
  const got = Buffer.from(String(req.headers[ROUTER_HEADER] || ''));
  const want = Buffer.from(t);
  return loop && got.length === want.length && crypto.timingSafeEqual(got, want);
}

// The demo keeps nothing from one visitor to the next: each sign-in with its code wipes it (index.js), and so does
// half an hour of quiet. All goes but what it spent and how much it spoke today, so its daily limits hold; its
// settings too, so it always starts again from the original's practical ones.
const DEMO_KEEP = new Set(['usage.json', 'demo-voice.json']);
const DEMO_QUIET_MS = 30 * 60_000;
export async function resetDemo(user, why = 'the demo was quiet for half an hour') {
  if (resetting.has(user.id)) return;
  resetting.add(user.id);
  try {
    const child = bears.get(user.id)?.child;
    stopBear(user.id);
    if (child && child.exitCode === null && child.signalCode === null)
      await new Promise((r) => {
        child.once('exit', r);
        setTimeout(r, 10_000).unref();
      });
    const data = path.join(bearDir(user.id), 'data');
    if (fs.existsSync(data)) for (const f of fs.readdirSync(data)) if (!DEMO_KEEP.has(f)) fs.rmSync(path.join(data, f), { recursive: true, force: true });
    log(`bears: ${why}: the demo is wiped, and fresh again`);
  } finally {
    resetting.delete(user.id);
  }
}
export function watchDemo(peopleNow, every = 5 * 60_000) {
  const t = setInterval(() => {
    for (const p of peopleNow()) {
      if (p.role !== 'demo') continue;
      const b = bears.get(p.id);
      if (b?.used && Date.now() - (b.lastUsed || 0) > DEMO_QUIET_MS) resetDemo(p).catch((e) => log('bears: wiping the demo did not work:', e.message));
    }
  }, every);
  t.unref();
  return t;
}
