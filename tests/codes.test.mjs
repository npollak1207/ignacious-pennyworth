// Codes (server/codes.js) and everyone's own bear (server/bears.js), through the tunnel without Cloudflare's
// sign-in: each code opens its own bear (the original, someone's own, or the public demo); a bear answers nobody
// but the original's process; a new code signs out the old one; wrong codes are counted per place; the demo keeps
// what is switched off switched off. The real server runs in a child process, and so do the bears it starts.
import './helpers/no-network.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startServer, freePort, request, rawUpgrade, PASSPHRASE, signWith } from './helpers/server.mjs';
import { REPO } from './helpers/env.mjs';

const people = fs.mkdtempSync(path.join(os.tmpdir(), 'brumm-test-people-'));
const NICK = 'K7QM-2XWP-9RTA';
let srv;
let tport;
before(async () => {
  tport = await freePort();
  srv = await startServer({
    seed: { config: { bearName: 'Test Bear', herName: 'Sam', creatorName: 'Nick', timezone: 'Europe/Berlin' } },
    env: { BEAR_PUBLIC_HOST: 'bear.example.com', BEAR_TUNNEL_PORT: String(tport), BEAR_PEOPLE_DIR: people },
    timeoutMs: 20000,
  });
});
after(async () => {
  await srv?.stop();
  fs.rmSync(people, { recursive: true, force: true });
});

// Through the tunnel, from somewhere on the internet.
const via = (p, { ip = '198.51.100.7', cookie, ...o } = {}) => request(tport, p, { ...o, headers: { 'cf-ray': 'r', 'cf-connecting-ip': ip, ...(cookie ? { cookie } : {}), ...(o.headers || {}) }, timeoutMs: 15000 });
const signIn = (code, ip) => via('/api/login', { ip, method: 'POST', body: { passphrase: code } });
const cookieOf = (r) => (r.headers['set-cookie'] || [])[0]?.split(';')[0];
function code(...args) {
  return execFileSync(process.execPath, ['scripts/code.mjs', ...args], { cwd: REPO, env: { ...process.env, BEAR_DATA_DIR: srv.data, BEAR_PEOPLE_DIR: people } }).toString();
}
const codeOf = (out) => /code: ([A-Z0-9-]+)/.exec(out)[1];
async function until(fn, ms = 30000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 300));
  }
  return last;
}
const passCookie = () => `brumm=${encodeURIComponent(signWith(srv.secret, `ok:${PASSPHRASE}`))}`;

let sam; // her code and cookie
let nick;
let demo;

test('before any code: a short passphrase keeps the address shut; this computer still opens with it', async () => {
  assert.equal((await via('/')).status, 403);
  assert.equal((await srv.request('/api/state', { headers: { cookie: passCookie() } })).status, 200);
});

test('codes: each person gets one, and the address opens to the place for it', async () => {
  sam = { code: codeOf(code('Sam', '--original', '--she')) };
  assert.match(sam.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const n = code('Nick', '--he', '--use', NICK);
  assert.match(n, /Nick's own bear, with his own chats/);
  nick = { code: NICK };
  demo = { code: codeOf(code('Demo', '--demo')) };
  assert.match(code('list'), /Sam {2}\(the original bear; she\)[\s\S]*Nick {2}\(a bear of their own; he\)[\s\S]*Demo {2}\(the public demo; they\)/);
  // (the codes themselves are not kept anywhere)
  const file = fs.readFileSync(path.join(srv.data, 'codes.json'), 'utf8');
  for (const c of [sam.code, NICK, demo.code]) assert.ok(!file.includes(c) && !file.includes(c.replace(/-/g, '')));
  assert.equal(fs.statSync(path.join(srv.data, 'codes.json')).mode & 0o077, 0);
  // a bad code is refused by the command
  assert.throws(() => code('Bob', '--use', 'SHORT'));
  const page = await via('/');
  assert.equal(page.status, 200);
  assert.match(page.text, /id="lockPass"/);
  assert.equal((await via('/api/state')).status, 401);
  // the passphrase opens nothing now, not even on this computer
  assert.equal((await signIn(PASSPHRASE)).status, 401);
  assert.equal((await srv.request('/api/state', { headers: { cookie: passCookie() } })).status, 401);
});

test("her code opens the original; his opens his own bear, which knows him as Nick; nobody else's", async () => {
  const s = await signIn(sam.code.toLowerCase());
  assert.equal(s.status, 200);
  assert.match(s.headers['set-cookie'][0], /HttpOnly/);
  assert.match(s.headers['set-cookie'][0], /; Secure/);
  sam.cookie = cookieOf(s);
  assert.equal((await via('/api/state', { cookie: sam.cookie })).json.herName, 'Sam');
  const n = await signIn(' k7qm 2xwp 9rta ');
  assert.equal(n.status, 200);
  nick.cookie = cookieOf(n);
  const st = await until(async () => {
    const x = await via('/api/state', { cookie: nick.cookie });
    return x.status === 200 && x;
  });
  assert.ok(st, 'his bear woke up');
  assert.equal(st.json.herName, 'Nick');
  assert.equal(st.json.creatorName, 'Nick');
  assert.equal(st.json.demo, undefined);
  // his own folder: who he is, and the original's practical settings (nothing personal)
  const id = fs.readdirSync(people).find((d) => !d.startsWith('.'));
  const cfg = JSON.parse(fs.readFileSync(path.join(people, id, 'data', 'config.json'), 'utf8'));
  assert.equal(cfg.pronoun, 'he');
  assert.equal(cfg.timezone, 'Europe/Berlin');
  assert.equal(fs.statSync(path.join(people, id)).mode & 0o077, 0);
  // his page is the app, from his bear; his voice chat goes to his bear
  assert.match((await via('/', { cookie: nick.cookie })).text, /id="app"/);
  assert.match((await rawUpgrade(tport, '/live', { cookie: nick.cookie })).statusLine, /101/);
  // only the original works on his code (what he puts in reaches everyone's bear when they restart with him)
  const self = await via('/api/self', { cookie: nick.cookie });
  assert.equal(self.json.enabled, false);
  // his bear's own port: nothing without the original's secret
  const port = +/own bear is awake on port (\d+)/.exec(srv.output())[1];
  assert.equal((await request(port, '/api/state')).status, 401);
  assert.equal((await request(port, '/api/state', { headers: { 'x-bear-router': 'guess' } })).status, 401);
  assert.equal((await request(port, '/api/state', { headers: { cookie: nick.cookie } })).status, 401);
  // a changed or made-up cookie opens nothing
  const [, pid, gen, sig] = nick.cookie.slice('brumm='.length).split('.');
  for (const bad of [`p.${pid}.${+gen + 1}.${sig}`, `p.${pid}.${gen}.${'A'.repeat(sig.length)}`, `p.nobody.${gen}.${sig}`])
    assert.equal((await via('/api/state', { cookie: `brumm=${bad}` })).status, 401, bad);
  // a frame token naming his bear goes to his bear (which checks it), one naming nobody goes nowhere
  assert.equal((await via(`/frame/x/1?t=${pid}~nope`)).status, 403);
  assert.equal((await via('/frame/x/1?t=zzzz~nope')).status, 403);
});

test('the demo says it is the demo and keeps what is switched off switched off', async () => {
  const d = await signIn(demo.code);
  assert.equal(d.status, 200);
  demo.cookie = cookieOf(d);
  const st = await until(async () => {
    const x = await via('/api/state', { cookie: demo.cookie });
    return x.status === 200 && x;
  });
  assert.ok(st, 'the demo woke up');
  assert.equal(st.json.demo, true);
  for (const [m, p] of [['POST', '/api/config'], ['GET', '/api/google'], ['POST', '/api/backup'], ['POST', '/api/self/start'], ['POST', '/api/location/settings'], ['POST', '/api/memory']]) {
    const r = await via(p, { cookie: demo.cookie, method: m, body: m === 'POST' ? {} : undefined });
    assert.equal(r.status, 403, `${m} ${p}`);
  }
});

test('a new code signs out the old one; wrong codes are counted per place; a removed code opens nothing', async () => {
  const fresh = codeOf(code('Nick'));
  assert.notEqual(fresh, NICK);
  assert.equal((await via('/api/state', { cookie: nick.cookie })).status, 401, 'his old devices are signed out');
  assert.equal((await signIn(NICK, '203.0.113.9')).status, 401, 'the old code is gone');
  assert.equal((await signIn(fresh, '203.0.113.9')).status, 200);
  for (let i = 0; i < 10; i++) await signIn(`ZZZZ-ZZZZ-ZZ${i}${i}`, '203.0.113.50');
  assert.equal((await signIn(sam.code, '203.0.113.50')).status, 429, 'that place waits');
  assert.equal((await signIn(sam.code, '203.0.113.51')).status, 200, 'nowhere else does');
  assert.match(code('remove', 'Demo'), /no longer works/);
  assert.equal((await via('/api/state', { cookie: demo.cookie })).status, 401);
  assert.equal((await signIn(demo.code, '203.0.113.52')).status, 401);
});

test("if the original's process dies without a goodbye, everyone's bear stops too", async () => {
  const ports = [...srv.output().matchAll(/own bear is awake on port (\d+)/g)].map((m) => +m[1]);
  const answers = (port) => request(port, '/manifest.webmanifest', { timeoutMs: 1000 }).then(() => true, () => false);
  const alive = [];
  for (const p of ports) if (await answers(p)) alive.push(p);
  assert.ok(alive.length >= 1);
  srv.child.kill('SIGKILL');
  const gone = await until(async () => {
    for (const p of alive) if (await answers(p)) return false;
    return true;
  }, 15000);
  assert.ok(gone, 'their bears stopped');
});
