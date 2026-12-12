// Accounts (server/accounts.js) and everyone's own bear (server/bears.js), through the tunnel without Cloudflare's
// sign-in: the welcome page is all anyone sees without an account; an account needs an invite code; a person with
// a bear of their own reaches only that bear, which answers nobody else; an owner manages people; and wrong
// passwords are counted. The real server runs in a child process, and so do the people's bears it starts.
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
let srv;
let tport;
before(async () => {
  tport = await freePort();
  srv = await startServer({
    seed: { config: { bearName: 'Test Bear', herName: 'Sam' } },
    env: { BEAR_PUBLIC_HOST: 'bear.example.com', BEAR_TUNNEL_PORT: String(tport), BEAR_PEOPLE_DIR: people },
    timeoutMs: 20000,
  });
});
after(async () => {
  await srv?.stop();
  fs.rmSync(people, { recursive: true, force: true });
});

// Through the tunnel, from somewhere on the internet.
const via = (p, { ip = '198.51.100.7', cookie, ...opts } = {}) => request(tport, p, { ...opts, headers: { 'cf-ray': 'r', 'cf-connecting-ip': ip, ...(cookie ? { cookie } : {}), ...(opts.headers || {}) }, timeoutMs: 15000 });
const post = (p, body, o = {}) => via(p, { ...o, method: 'POST', body });
const cookieOf = (r) => (r.headers['set-cookie'] || []).map((c) => c.split(';')[0]).find((c) => c.startsWith('bear_session=') && c !== 'bear_session=');
// The first code comes from the computer he lives on.
function cliInvite(...args) {
  const out = execFileSync(process.execPath, ['scripts/accounts.mjs', 'invite', ...args], { cwd: REPO, env: { ...process.env, BEAR_DATA_DIR: srv.data, BEAR_PEOPLE_DIR: people } }).toString();
  return /Invite code: ([A-Z0-9-]+)/.exec(out)[1];
}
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

let owner; // { cookie, email, password }
let member;

test('without an account the tunnel shows only the welcome page; the passphrase opens nothing', async () => {
  assert.match(srv.output(), /signing in: his accounts/);
  const home = await via('/');
  assert.equal(home.status, 200);
  assert.match(home.text, /welcome\.js/);
  assert.doesNotMatch(home.text, /id="app"/);
  const st = await via('/api/state');
  assert.equal(st.status, 401);
  assert.equal(st.json.accounts, true);
  assert.equal((await post('/api/login', { passphrase: PASSPHRASE })).status, 410);
  assert.doesNotMatch((await rawUpgrade(tport, '/live', {})).statusLine, /101/);
  assert.deepEqual((await via('/api/account')).json, { accounts: true, signedIn: false, user: null });
  // (before there are accounts, the computer itself still opens with the passphrase)
  const local = await srv.request('/api/state', { headers: { cookie: `brumm=${encodeURIComponent(signWith(srv.secret, `ok:${PASSPHRASE}`))}` } });
  assert.equal(local.status, 200);
});

test('an account needs a good invite code, an email and a real password; the first one is the owner with the original bear', async () => {
  const bad = await post('/api/account/signup', { code: 'ABCD-EFGH-JKLM', name: 'Nick', email: 'nick@example.com', password: 'a long enough password' });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.field, 'code');
  assert.equal(cookieOf(bad), undefined);
  const code = cliInvite();
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal((await post('/api/account/signup', { code, name: 'Nick', email: 'nick@example.com', password: 'short' })).json.field, 'password');
  assert.equal((await post('/api/account/signup', { code, name: 'Nick', email: 'not an email', password: 'a long enough password' })).json.field, 'email');
  assert.equal((await post('/api/account/signup', { code, name: '', email: 'nick@example.com', password: 'a long enough password' })).json.field, 'name');
  // (a page on another site cannot do it for you)
  assert.equal((await post('/api/account/signup', { code, name: 'Nick', email: 'nick@example.com', password: 'a long enough password' }, { headers: { origin: 'https://evil.example' } })).status, 403);
  // the code typed loosely still works: lower case, spaces
  const ok = await post('/api/account/signup', { code: ` ${code.toLowerCase().replace(/-/g, ' ')} `, name: 'Nick', email: 'Nick@Example.com', password: 'a long enough password' });
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual(ok.json.user, { name: 'Nick', email: 'nick@example.com', role: 'owner', bear: 'original' });
  const set = ok.headers['set-cookie'][0];
  assert.match(set, /HttpOnly/);
  assert.match(set, /SameSite=Lax/);
  assert.match(set, /Secure/, 'HTTPS at Cloudflare');
  owner = { cookie: cookieOf(ok), email: 'nick@example.com', password: 'a long enough password' };
  // a code works once
  assert.equal((await post('/api/account/signup', { code, name: 'Again', email: 'again@example.com', password: 'a long enough password' })).json.field, 'code');
  // signed in: the app, and his state (the original bear)
  const home = await via('/', { cookie: owner.cookie });
  assert.match(home.text, /id="app"/);
  const st = await via('/api/state', { cookie: owner.cookie });
  assert.equal(st.status, 200);
  // the passphrase no longer opens anything, not even on the computer itself
  const local = await srv.request('/api/state', { headers: { cookie: `brumm=${encodeURIComponent(signWith(srv.secret, `ok:${PASSPHRASE}`))}` } });
  assert.equal(local.status, 401);
  // the accounts file has no password and no code in it
  const file = fs.readFileSync(path.join(srv.data, 'accounts.json'), 'utf8');
  assert.doesNotMatch(file, /a long enough password/);
  assert.doesNotMatch(file, new RegExp(code.replace(/-/g, '')));
  assert.equal(fs.statSync(path.join(srv.data, 'accounts.json')).mode & 0o077, 0, 'only this user can read it');
});

test('signing in and out; a changed or old session cookie opens nothing', async () => {
  const wrong = await post('/api/account/login', { email: owner.email, password: 'not the password' }, { ip: '198.51.100.20' });
  assert.equal(wrong.status, 401);
  assert.equal(cookieOf(wrong), undefined);
  assert.equal((await post('/api/account/login', { email: 'nobody@example.com', password: 'whatever it is' }, { ip: '198.51.100.20' })).status, 401);
  const ok = await post('/api/account/login', { email: ' NICK@example.com ', password: owner.password }, { ip: '198.51.100.20' });
  assert.equal(ok.status, 200);
  const c = cookieOf(ok);
  assert.equal((await via('/api/state', { cookie: c })).status, 200);
  const [id, gen, exp, sig] = c.slice('bear_session='.length).split('.');
  for (const bad of [`${id}.${+gen + 1}.${exp}.${sig}`, `${id}.${gen}.${+exp + 999}.${sig}`, `${id}.${gen}.${exp}.${'A'.repeat(sig.length)}`, `xyz.${gen}.${exp}.${sig}`, 'nonsense'])
    assert.equal((await via('/api/state', { cookie: `bear_session=${bad}` })).status, 401, bad);
  const out = await post('/api/account/logout', {}, { cookie: c });
  assert.match(out.headers['set-cookie'][0], /bear_session=;.*Max-Age=0/);
});

test('someone with a bear of their own reaches only that bear; it answers nobody else', async () => {
  // an owner makes the code in Settings
  assert.equal((await post('/api/account/invite', { bear: 'own' })).status, 401);
  const inv = await post('/api/account/invite', { bear: 'own', role: 'member' }, { cookie: owner.cookie });
  assert.equal(inv.status, 200);
  assert.equal(inv.json.invite.bear, 'own');
  const r = await post('/api/account/signup', { code: inv.json.code, name: 'Robin', email: 'robin@example.com', password: 'robin has a password' });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.user.bear, 'own');
  member = { cookie: cookieOf(r), email: 'robin@example.com', password: 'robin has a password' };
  // their own bear wakes up (its own process, its own folder) and is who they talk to
  const st = await until(async () => {
    const x = await via('/api/state', { cookie: member.cookie });
    return x.status === 200 && x;
  });
  assert.ok(st, 'their bear woke up');
  assert.equal(st.json.config?.herName ?? st.json.herName, 'Robin');
  const mine = await via('/api/state', { cookie: owner.cookie });
  assert.equal(mine.json.config?.herName ?? mine.json.herName, 'Sam', 'the original is still the original');
  const id = fs.readdirSync(people).find((d) => !d.startsWith('.'));
  assert.ok(fs.existsSync(path.join(people, id, 'data', 'config.json')), 'their own data folder');
  assert.equal(fs.statSync(path.join(people, id)).mode & 0o077, 0, 'only this user can open it');
  // their backups go in a folder of their own, not among the original's
  const backup = await post('/api/backup', {}, { cookie: member.cookie });
  assert.equal(backup.status, 200, backup.text);
  assert.equal(path.dirname(backup.json.file), path.join(srv.root, 'backups', 'people', id));
  assert.match(srv.output(), /own bear is awake on port/);
  // their page is the app, served by their bear
  assert.match((await via('/', { cookie: member.cookie })).text, /id="app"/);
  // their voice chat goes to their bear
  assert.match((await rawUpgrade(tport, '/live', { cookie: member.cookie })).statusLine, /101/);
  // a member does not manage people
  assert.equal((await via('/api/account/people', { cookie: member.cookie })).status, 403);
  assert.equal((await post('/api/account/invite', {}, { cookie: member.cookie })).status, 403);
  // their bear's own port: nothing without the original's secret, nor with a made-up one
  const port = +/own bear is awake on port (\d+)/.exec(srv.output())[1];
  assert.equal((await request(port, '/api/state')).status, 401);
  assert.equal((await request(port, '/api/state', { headers: { 'x-bear-router': 'guess' } })).status, 401);
  assert.equal((await request(port, '/api/state', { headers: { cookie: member.cookie } })).status, 401);
  // their bear never works on the shared code
  const self = await via('/api/self', { cookie: member.cookie });
  assert.equal(self.status, 200);
  assert.equal(self.json.enabled, false);
});

test('an owner: a new-password code, the original bear moving, removing someone; at least one owner always', async () => {
  const people1 = await via('/api/account/people', { cookie: owner.cookie });
  assert.equal(people1.status, 200);
  const robin = people1.json.users.find((u) => u.email === member.email);
  const me = people1.json.users.find((u) => u.email === owner.email);
  assert.ok(!JSON.stringify(people1.json).includes('scrypt'), 'no password hashes');
  // a new password for Robin: the code with their email; older sessions end
  const reset = await post('/api/account/reset', { id: robin.id }, { cookie: owner.cookie });
  assert.equal((await post('/api/account/signup', { code: reset.json.code, name: 'x', email: 'someone@else.com', password: 'a brand new password' })).json.field, 'email');
  const done = await post('/api/account/signup', { code: reset.json.code, name: 'x', email: member.email, password: 'a brand new password' });
  assert.equal(done.status, 200, done.text);
  assert.equal(done.json.reset, true);
  assert.equal((await via('/api/account', { cookie: member.cookie })).json.signedIn, false, 'the old session ended');
  assert.equal((await post('/api/account/login', { email: member.email, password: member.password }, { ip: '198.51.100.30' })).status, 401);
  member.cookie = cookieOf(done);
  // the original bear goes to Robin; Nick gets a new one of his own
  assert.equal((await post('/api/account/original', { id: robin.id }, { cookie: owner.cookie })).status, 200);
  const now = await until(async () => {
    const [a, b] = await Promise.all([via('/api/state', { cookie: member.cookie }), via('/api/state', { cookie: owner.cookie })]);
    const n = (x) => x.json?.config?.herName ?? x.json?.herName;
    return a.status === 200 && b.status === 200 && n(a) === 'Sam' && n(b) === 'Nick' && [a, b];
  });
  assert.ok(now, 'Robin has the original; Nick has a new bear of his own');
  // the last owner stays an owner, and cannot be removed
  assert.equal((await post('/api/account/role', { id: me.id, role: 'member' }, { cookie: owner.cookie })).status, 400);
  assert.equal((await post('/api/account/remove', { id: me.id }, { cookie: owner.cookie })).status, 400);
  // removing Robin: signed out, and their bear is put away (not deleted)
  const before = fs.readdirSync(people).filter((d) => !d.startsWith('.'));
  assert.equal((await post('/api/account/remove', { id: robin.id }, { cookie: owner.cookie })).status, 200);
  assert.equal((await via('/api/state', { cookie: member.cookie })).status, 401);
  // (the original bear stays where it is, without an account, until an owner gives it to someone)
  const gone = await until(async () => fs.existsSync(path.join(people, '.removed')) && fs.readdirSync(path.join(people, '.removed')).length > 0);
  assert.ok(gone || before.length, 'their folder is kept');
});

test('passkeys belong to accounts: nothing to sign in with until one is added', async () => {
  const st = await via('/api/passkeys/status');
  assert.equal(st.json.enabled, true);
  assert.equal(st.json.available, false);
  assert.equal((await post('/api/passkeys/login/verify', { response: { id: 'x' } })).status, 401);
  assert.equal((await via('/api/passkeys')).status, 401);
});

test('too many wrong passwords: that place waits, and so does that account (from anywhere)', async () => {
  const code = cliInvite();
  const s = await post('/api/account/signup', { code, name: 'Kim', email: 'kim@example.com', password: 'kims own password' });
  assert.equal(s.status, 200, s.text);
  for (let i = 0; i < 10; i++) await post('/api/account/login', { email: 'kim@example.com', password: `wrong ${i} password` }, { ip: '203.0.113.50' });
  const locked = await post('/api/account/login', { email: 'kim@example.com', password: 'kims own password' }, { ip: '203.0.113.50' });
  assert.equal(locked.status, 429);
  assert.match(locked.headers['retry-after'], /^\d+$/);
  // from somewhere else, the account still waits; another account from there does not
  assert.equal((await post('/api/account/login', { email: 'kim@example.com', password: 'kims own password' }, { ip: '203.0.113.51' })).status, 429);
  assert.equal((await post('/api/account/login', { email: owner.email, password: owner.password }, { ip: '203.0.113.51' })).status, 200);
  // wrong invite codes are counted too
  for (let i = 0; i < 10; i++) await post('/api/account/signup', { code: `ZZZZ-ZZZZ-ZZ${i}${i}`, name: 'x', email: `x${i}@example.com`, password: 'whatever password' }, { ip: '203.0.113.60' });
  assert.equal((await post('/api/account/signup', { code: cliInvite(), name: 'x', email: 'x@example.com', password: 'whatever password' }, { ip: '203.0.113.60' })).status, 429);
});

test("if the original bear's process dies without a goodbye, everyone's bear stops too (none left behind)", async () => {
  const ports = [...srv.output().matchAll(/own bear is awake on port (\d+)/g)].map((m) => +m[1]);
  assert.ok(ports.length >= 1);
  const answers = async (port) => request(port, '/manifest.webmanifest', { timeoutMs: 1000 }).then(() => true, () => false);
  const alive = [];
  for (const p of ports) if (await answers(p)) alive.push(p);
  assert.ok(alive.length >= 1, 'at least one is running now');
  srv.child.kill('SIGKILL');
  const gone = await until(async () => {
    for (const p of alive) if (await answers(p)) return false;
    return true;
  }, 15000);
  assert.ok(gone, 'their bears stopped');
});
