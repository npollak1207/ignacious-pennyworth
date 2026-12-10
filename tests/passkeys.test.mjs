// Passkeys (WebAuthn): a software authenticator (a P-256 key and a little CBOR) adds a passkey from a
// logged-in page and then unlocks a fresh browser with it. Checked: which addresses can have passkeys,
// one-time challenges, the origin, user verification, and that failures count toward the same lockout
// as wrong passphrases.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isolate, load } from './helpers/env.mjs';
import { startServer, PASSPHRASE } from './helpers/server.mjs';

const env = isolate('passkeys');
const pk = await load('server/passkeys.js');

test('which addresses can have passkeys', () => {
  assert.deepEqual(pk.relyingParty('https://bears-mac.local:8788'), { ok: true, rpID: 'bears-mac.local', origin: 'https://bears-mac.local:8788' });
  assert.equal(pk.relyingParty('https://bears-mac.tail1234.ts.net').rpID, 'bears-mac.tail1234.ts.net');
  assert.equal(pk.relyingParty('http://localhost:8787').rpID, 'localhost');
  assert.equal(pk.relyingParty('http://127.0.0.1:8787').reason, 'ip');
  assert.equal(pk.relyingParty('https://192.168.1.20:8788').reason, 'ip');
  assert.equal(pk.relyingParty('https://[::1]:8788').reason, 'ip');
  assert.equal(pk.relyingParty('http://bears-mac.local:8787').reason, 'insecure');
  assert.equal(pk.relyingParty('https://example.com').reason, 'unknown-host');
  assert.match(pk.relyingParty('http://127.0.0.1:8787').why, /need a name, not a number/);
});

// ---------- a tiny software authenticator ----------
function cbor(v) {
  const head = (major, n) => {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    if (n < 256) return Buffer.from([(major << 5) | 24, n]);
    if (n < 65536) return Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
    const b = Buffer.alloc(5);
    b[0] = (major << 5) | 26;
    b.writeUInt32BE(n, 1);
    return b;
  };
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === 'string') return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error('unsupported');
}
const b64 = (b) => Buffer.from(b).toString('base64url');
const sha = (b) => crypto.createHash('sha256').update(b).digest();

class Authenticator {
  constructor() {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.key = privateKey;
    this.jwk = publicKey.export({ format: 'jwk' });
    this.id = crypto.randomBytes(16);
    this.count = 0;
  }
  authData(rpID, flags, attested) {
    const c = Buffer.alloc(4);
    c.writeUInt32BE(this.count++);
    return Buffer.concat([sha(Buffer.from(rpID)), Buffer.from([flags]), c, attested || Buffer.alloc(0)]);
  }
  create(options, origin, { uv = true } = {}) {
    const cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(this.jwk.x, 'base64url')], [-3, Buffer.from(this.jwk.y, 'base64url')]]));
    const len = Buffer.alloc(2);
    len.writeUInt16BE(this.id.length);
    const attested = Buffer.concat([Buffer.alloc(16), len, this.id, cose]);
    const authData = this.authData(options.rp.id, 0x01 | (uv ? 0x04 : 0) | 0x40, attested);
    const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: options.challenge, origin, crossOrigin: false }));
    const attestationObject = cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
    return { id: b64(this.id), rawId: b64(this.id), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(clientDataJSON), attestationObject: b64(attestationObject), transports: ['internal'] } };
  }
  get(options, origin, { uv = true, tamper = false } = {}) {
    const authData = this.authData(options.rpId, 0x01 | (uv ? 0x04 : 0));
    const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: options.challenge, origin, crossOrigin: false }));
    let signature = crypto.sign('sha256', Buffer.concat([authData, sha(clientDataJSON)]), this.key);
    if (tamper) signature = crypto.sign('sha256', Buffer.from('something else'), this.key);
    return { id: b64(this.id), rawId: b64(this.id), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(clientDataJSON), authenticatorData: b64(authData), signature: b64(signature) } };
  }
}

// ---------- through the real server ----------
let srv;
let cookie;
let origin;
before(async () => {
  srv = await startServer();
  origin = `http://localhost:${srv.port}`;
  const r = await srv.request('/api/login', { method: 'POST', body: { passphrase: PASSPHRASE } });
  cookie = String(r.headers['set-cookie']).split(';')[0];
});
after(async () => {
  await srv?.stop();
  env.cleanup();
});
const call = (p, body, headers = {}) => srv.request(p, { method: body === undefined ? 'GET' : 'POST', body, headers: { origin, ...headers } });
const phone = new Authenticator();

test('before any passkey: the lock screen has nothing to offer, and adding one needs a login', async () => {
  const st = await call('/api/passkeys/status');
  assert.equal(st.status, 200);
  assert.deepEqual([st.json.supported, st.json.available, st.json.rpID], [true, false, 'localhost']);
  assert.equal((await call('/api/passkeys/register/options', {})).status, 401);
  assert.equal((await call('/api/passkeys/login/options', {})).status, 404);
});

test('a numeric address is refused, with the reason', async () => {
  const r = await call('/api/passkeys/register/options', {}, { cookie, origin: `http://127.0.0.1:${srv.port}` });
  assert.equal(r.status, 400);
  assert.equal(r.json.reason, 'ip');
  const st = await call('/api/passkeys/status', undefined, { origin: `http://127.0.0.1:${srv.port}` });
  assert.equal(st.json.supported, false);
});

test('adding a passkey from Settings', async () => {
  const opts = (await call('/api/passkeys/register/options', {}, { cookie })).json;
  assert.equal(opts.rp.id, 'localhost');
  assert.equal(opts.authenticatorSelection.userVerification, 'required');
  // Without the fingerprint (user verification) it is refused.
  const noUv = await call('/api/passkeys/register/verify', { response: phone.create(opts, origin, { uv: false }), label: 'Pixel phone' }, { cookie });
  assert.equal(noUv.status, 400);
  // The challenge was used up by that try.
  const reused = await call('/api/passkeys/register/verify', { response: phone.create(opts, origin), label: 'Pixel phone' }, { cookie });
  assert.equal(reused.status, 400);
  const fresh = (await call('/api/passkeys/register/options', {}, { cookie })).json;
  const ok = await call('/api/passkeys/register/verify', { response: phone.create(fresh, origin), label: 'Pixel phone' }, { cookie });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.passkeys.length, 1);
  assert.deepEqual([ok.json.passkeys[0].label, ok.json.passkeys[0].rpID, ok.json.passkeys[0].here], ['Pixel phone', 'localhost', true]);
  const again = (await call('/api/passkeys/register/options', {}, { cookie })).json;
  assert.equal(again.excludeCredentials.length, 1, 'the same device is not added twice');
  const stored = JSON.parse(fs.readFileSync(path.join(srv.data, 'passkeys.json'), 'utf8'));
  assert.equal(stored.creds.length, 1);
  assert.equal(stored.creds[0].rpID, 'localhost');
  assert.ok(stored.creds[0].publicKey && !('privateKey' in stored.creds[0]));
});

test('unlocking a fresh browser with the passkey sets the login cookie', async () => {
  const st = await call('/api/passkeys/status');
  assert.equal(st.json.available, true);
  const opts = (await call('/api/passkeys/login/options', {})).json;
  assert.equal(opts.userVerification, 'required');
  assert.equal(opts.allowCredentials.length, 1);
  const r = await call('/api/passkeys/login/verify', { response: phone.get(opts, origin) });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const c = String(r.headers['set-cookie']);
  assert.match(c, /HttpOnly/);
  assert.equal((await srv.request('/api/state', { headers: { cookie: c.split(';')[0] } })).status, 200);
  // The same answer can't be used twice.
  assert.equal((await call('/api/passkeys/login/verify', { response: phone.get(opts, origin) })).status, 401);
});

test('a passkey from another site, or a wrong signature, does not unlock', async () => {
  let opts = (await call('/api/passkeys/login/options', {})).json;
  assert.equal((await call('/api/passkeys/login/verify', { response: phone.get(opts, 'https://evil.example') })).status, 401);
  opts = (await call('/api/passkeys/login/options', {})).json;
  assert.equal((await call('/api/passkeys/login/verify', { response: phone.get(opts, origin, { tamper: true }) })).status, 401);
  opts = (await call('/api/passkeys/login/options', {})).json;
  assert.equal((await call('/api/passkeys/login/verify', { response: phone.get(opts, origin, { uv: false }) })).status, 401);
  const stranger = new Authenticator();
  opts = (await call('/api/passkeys/login/options', {})).json;
  assert.equal((await call('/api/passkeys/login/verify', { response: stranger.get(opts, origin) })).status, 401);
});

test('removing a passkey', async () => {
  const list = (await call('/api/passkeys', undefined, { cookie })).json.passkeys;
  const r = await srv.request(`/api/passkeys/${list[0].id}`, { method: 'DELETE', headers: { cookie, origin } });
  assert.equal(r.json.ok, true);
  assert.equal(r.json.passkeys.length, 0);
  assert.equal((await call('/api/passkeys/status')).json.available, false);
});

test('passkey failures count toward the same lockout as wrong passphrases', async () => {
  // Five passkey failures happened above; three wrong passphrases and two more passkey failures make ten.
  for (let i = 0; i < 3; i++) assert.equal((await srv.request('/api/login', { method: 'POST', body: { passphrase: 'nope' } })).status, 401);
  for (let i = 0; i < 2; i++) assert.equal((await call('/api/passkeys/login/verify', { response: { id: 'nothing', response: {} } })).status, 401);
  const locked = await call('/api/passkeys/login/options', {});
  assert.equal(locked.status, 429);
  assert.equal((await call('/api/passkeys/login/verify', { response: {} })).status, 429);
  assert.equal((await srv.request('/api/login', { method: 'POST', body: { passphrase: PASSPHRASE } })).status, 429, 'the passphrase is locked too');
  assert.ok(srv.alive);
});
