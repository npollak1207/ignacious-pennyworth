// Anywhere through the Cloudflare tunnel (server/tunnel.js): nothing on the tunnel's port gets in without
// Cloudflare Access's signed sign-in (for this team, this application, an allowed address, not expired), and even
// then it is never "this computer": the passphrase is still needed, and what only the Mac may do stays on the Mac.
// The real server runs in a child process; Cloudflare's keys come from a file (no network).
import './helpers/no-network.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { startServer, freePort, request, rawUpgrade, PASSPHRASE } from './helpers/server.mjs';
import { REPO } from './helpers/env.mjs';

const TEAM = 'example-team.cloudflareaccess.com';
const AUD = 'aud-0123456789abcdef';
const ME = 'me@example.com';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brumm-test-tunnel-'));
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'kid-1';
const certs = path.join(dir, 'certs.json');
fs.writeFileSync(certs, JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' }] }));

const b64u = (b) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
function jwt(claims = {}, { key = privateKey, kid = KID, alg = 'RS256' } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg, kid, typ: 'JWT' }));
  const body = b64u(JSON.stringify({ aud: [AUD], email: ME, exp: now + 3600, iat: now, iss: `https://${TEAM}`, ...claims }));
  const sig = alg === 'none' ? '' : b64u(crypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), key));
  return `${head}.${body}.${sig}`;
}

let srv;
let tport;
before(async () => {
  tport = await freePort();
  srv = await startServer({
    seed: { config: { bearName: 'Test Bear', herName: 'Sam' } },
    env: { BEAR_PUBLIC_HOST: 'bear.example.com', BEAR_TUNNEL_PORT: String(tport), BEAR_ACCESS_TEAM: TEAM, BEAR_ACCESS_AUD: AUD, BEAR_ACCESS_EMAILS: ME, BEAR_ACCESS_CERTS_FILE: certs },
  });
});
after(async () => {
  await srv?.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});
const via = (p, headers = {}, opts = {}) => request(tport, p, { ...opts, headers: { 'cf-ray': 'abc', 'x-forwarded-for': '203.0.113.9', ...headers } });

test('through the tunnel, nothing gets in without a good Cloudflare Access sign-in', async () => {
  assert.match(srv.output(), /Anywhere: https:\/\/bear\.example\.com/);
  assert.equal((await via('/')).status, 403, 'no sign-in');
  for (const [why, token] of [
    ['expired', jwt({ exp: Math.floor(Date.now() / 1000) - 10 })],
    ['another application', jwt({ aud: ['someone-else'] })],
    ['another team', jwt({ iss: 'https://other.cloudflareaccess.com' })],
    ['not an allowed address', jwt({ email: 'stranger@example.com' })],
    ['signed with another key', jwt({}, { key: other.privateKey })],
    ['an unknown key', jwt({}, { kid: 'kid-2' })],
    ['no signature', jwt({}, { alg: 'none' })],
    ['rubbish', 'a.b.c'],
  ])
    assert.equal((await via('/', { 'cf-access-jwt-assertion': token })).status, 403, why);
  // a good one: the page (in the header, or in Cloudflare's cookie)
  const ok = await via('/', { 'cf-access-jwt-assertion': jwt() });
  assert.equal(ok.status, 200);
  assert.match(ok.headers['strict-transport-security'], /max-age/);
  assert.equal((await via('/', { cookie: `CF_Authorization=${jwt()}` })).status, 200);
});

test('signed in with Cloudflare, it is still not this computer: the passphrase is needed, and Mac-only things stay on the Mac', async () => {
  const h = { 'cf-access-jwt-assertion': jwt() };
  assert.equal((await via('/api/state', h)).status, 401, 'no passphrase yet');
  // what only this computer may do
  assert.equal((await via('/api/google', h)).status, 401);
  const login = await via('/api/login', { ...h }, { method: 'POST', body: { passphrase: PASSPHRASE } });
  assert.equal(login.status, 200);
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  assert.match(login.headers['set-cookie'][0], /; Secure/, 'the tunnel is HTTPS at Cloudflare');
  const st = await via('/api/state', { ...h, cookie });
  assert.equal(st.status, 200);
  // (running: whether cloudflared runs on this computer, which this test does not decide)
  assert.deepEqual({ ...st.json.tunnel, running: typeof st.json.tunnel.running }, { configured: true, signIn: 'cloudflare', host: 'bear.example.com', running: 'boolean' });
  const g = await via('/api/google', { ...h, cookie });
  assert.equal(g.status, 200);
  assert.equal(g.json.here, false, 'never this computer');
  // the passphrase cookie alone (Access gone) is not enough
  assert.equal((await via('/api/state', { cookie })).status, 403);
});

test('his voice chat through the tunnel needs the Cloudflare sign-in too', async () => {
  const login = await via('/api/login', { 'cf-access-jwt-assertion': jwt() }, { method: 'POST', body: { passphrase: PASSPHRASE } });
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  const without = await rawUpgrade(tport, '/live', { cookie });
  assert.match(without.statusLine, /401|closed/);
  assert.doesNotMatch(without.statusLine, /101/);
});

test('without the Access settings on this side, the tunnel opens only his welcome page: nothing else without an account', async () => {
  const port = await freePort();
  const s = await startServer({ seed: { config: { bearName: 'Test Bear', herName: 'Sam' } }, env: { BEAR_PUBLIC_HOST: 'bear.example.com', BEAR_TUNNEL_PORT: String(port), BEAR_ACCESS_CERTS_FILE: certs } });
  try {
    const h = { 'cf-access-jwt-assertion': jwt(), 'cf-ray': 'x' };
    const r = await request(port, '/', { headers: h });
    assert.equal(r.status, 200);
    assert.match(r.text, /welcome\.js/, 'the welcome page, not the app');
    assert.equal((await request(port, '/api/state', { headers: h })).status, 401);
    // (the passphrase opens nothing there)
    const login = await request(port, '/api/login', { method: 'POST', headers: h, body: { passphrase: PASSPHRASE } });
    assert.equal(login.status, 410);
    assert.equal(login.headers['set-cookie'], undefined);
  } finally {
    await s.stop();
  }
});

test('with Cloudflare sign-in still on: an invite made on the computer opens sign-up behind it (Cloudflare first, always)', async () => {
  const h = { 'cf-access-jwt-assertion': jwt() };
  // no code yet: accounts are not used here
  assert.equal((await via('/api/account/signup', h, { method: 'POST', body: { code: 'ABCD-EFGH-JKLM', name: 'Nick', email: 'nick@example.com', password: 'a long enough password' } })).status, 404);
  const out = execFileSync(process.execPath, ['scripts/accounts.mjs', 'invite'], { cwd: REPO, env: { ...process.env, BEAR_DATA_DIR: srv.data } }).toString();
  const code = /Invite code: ([A-Z0-9-]+)/.exec(out)[1];
  // without Cloudflare's sign-in, still nothing
  assert.equal((await via('/welcome.html')).status, 403);
  assert.equal((await via('/api/account/signup', {}, { method: 'POST', body: { code, name: 'Nick', email: 'nick@example.com', password: 'a long enough password' } })).status, 403);
  // with it: the welcome page, and the code makes the account
  assert.match((await via('/welcome.html', h)).text, /welcome\.js/);
  assert.match((await via('/', h)).text, /welcome\.js/, 'not signed in: the welcome page');
  const r = await via('/api/account/signup', h, { method: 'POST', body: { code, name: 'Nick', email: 'nick@example.com', password: 'a long enough password' } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.user.bear, 'original');
  const cookie = r.headers['set-cookie'][0].split(';')[0];
  assert.equal((await via('/api/state', { ...h, cookie })).status, 200);
  assert.equal((await via('/api/state', { cookie })).status, 403, 'the account alone does not get past Cloudflare');
  assert.equal((await via('/api/login', h, { method: 'POST', body: { passphrase: PASSPHRASE } })).status, 410, 'the passphrase opens nothing now');
});
