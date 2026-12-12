// Passkeys: she unlocks the app with her fingerprint or face (WebAuthn), next to the passphrase, which
// always stays as the fallback. A passkey is added from Settings on each device ("Add a passkey for this
// device"); the lock screen then offers "Unlock with fingerprint". Signing in with a passkey sets the same
// login cookie as the passphrase, and failures count toward the same wrong-passphrase lockout.
//
// A passkey belongs to one address name (the relying-party ID), and the bear is reached by several:
//   https://<mac>.local:8788             on the home Wi-Fi
//   https://<mac>.<tailnet>.ts.net       through Tailscale, from anywhere
//   http://localhost:8787                on the Mac itself
// Each name gets its own passkey (the app shows which ones have one). Numeric addresses (192.168.x.x,
// 127.0.0.1) can never have passkeys, and plain http only works for localhost; the app explains this.
import net from 'node:net';
import crypto from 'node:crypto';
import { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';
import { dataPath, readJSON, writeJSON, readBody, sendJSON, clip, log } from './util.js';
import { config } from './config.js';

const FILE = dataPath('passkeys.json');
const CHALLENGE_MS = 5 * 60_000;
// ES256 (what phones and laptops use), EdDSA, RS256 (Windows Hello).
const ALGORITHMS = [-7, -8, -257];

function store() {
  const s = readJSON(FILE, { userId: null, creds: [] });
  if (!s.userId) {
    s.userId = crypto.randomBytes(16).toString('base64url');
    writeJSON(FILE, s);
  }
  s.creds ||= [];
  return s;
}
function save(s) {
  writeJSON(FILE, s);
}

// ---------- which address is this? ----------
const extraHosts = () =>
  String(process.env.BEAR_PASSKEY_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

// The page's origin, as the browser reports it with these requests.
export function originOf(req) {
  const o = req.headers.origin;
  if (o && o !== 'null') return String(o);
  const host = req.headers['x-forwarded-host'] || req.headers.host || '';
  const proto = req.socket?.encrypted || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  return `${proto}://${host}`;
}

// { ok, rpID, origin } for an address that can have passkeys, or { ok: false, reason, why } explaining why not.
export function relyingParty(origin) {
  let u;
  try {
    u = new URL(origin);
  } catch {
    return { ok: false, reason: 'unknown', why: 'This address could not be read.' };
  }
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (net.isIP(host)) {
    return { ok: false, reason: 'ip', host, why: 'Passkeys need a name, not a number. Open the bear by its name instead (the .local address at home, the .ts.net address through Tailscale, or localhost on the Mac).' };
  }
  if (u.protocol !== 'https:' && host !== 'localhost') return { ok: false, reason: 'insecure', host, why: 'Passkeys need the secure (https) address.' };
  const known = host === 'localhost' || host.endsWith('.local') || host.endsWith('.ts.net') || extraHosts().includes(host);
  if (!known) return { ok: false, reason: 'unknown-host', host, why: 'Passkeys only work on the bear’s own addresses (.local at home, .ts.net through Tailscale, localhost on the Mac).' };
  return { ok: true, rpID: host, origin: u.origin };
}

// ---------- one-time challenges ----------
const challenges = new Map();
function newChallenge(kind, rp) {
  const now = Date.now();
  for (const [k, v] of challenges) if (v.expires < now) challenges.delete(k);
  while (challenges.size > 30) challenges.delete(challenges.keys().next().value);
  // Bytes go into the options; the browser hands them back base64url-encoded, which is the key here.
  const bytes = crypto.randomBytes(32);
  challenges.set(bytes.toString('base64url'), { kind, rpID: rp.rpID, origin: rp.origin, expires: now + CHALLENGE_MS });
  return new Uint8Array(bytes);
}
// Used once: a matching, unexpired challenge of the right kind for this address.
function takeChallenge(kind, rp) {
  return (c) => {
    const v = challenges.get(c);
    challenges.delete(c);
    return !!v && v.kind === kind && v.rpID === rp.rpID && v.origin === rp.origin && v.expires >= Date.now();
  };
}

// (with accounts, ctx.account: only that account's passkeys)
const mine = (ctx) => (c) => !ctx?.account || c.account === ctx.account.id;
export function listPasskeys(rpID, ctx) {
  return store().creds.filter(mine(ctx)).map((c) => ({ id: c.id.slice(0, 12), label: c.label, rpID: c.rpID, createdAt: c.createdAt, lastUsedAt: c.lastUsedAt || null, here: c.rpID === rpID }));
}

// ---------- routes ----------
// ctx: { authed, enabled (a passphrase is set), wait() ms of lockout left, failed() counts a failure,
//        cookie(req, cred) the login cookie header (null: no such account), account (with accounts, accounts.js:
//        the signed-in account, whose passkeys these are) }. Answers every /api/passkeys request.
export async function passkeyApi(req, res, p, m, ctx) {
  const rp = relyingParty(originOf(req));
  const here = rp.ok ? { supported: true, rpID: rp.rpID } : { supported: false, reason: rp.reason, why: rp.why, host: rp.host };

  // Before login: is there a passkey for this address? (No credential ids are given out here.)
  if (p === '/api/passkeys/status' && m === 'GET') {
    const n = rp.ok ? store().creds.filter((c) => c.rpID === rp.rpID && (!('account' in ctx) || c.account)).length : 0;
    return sendJSON(res, 200, { enabled: !!ctx.enabled, ...here, available: ctx.enabled && n > 0 });
  }

  if (p === '/api/passkeys/login/options' && m === 'POST') {
    if (!ctx.enabled) return sendJSON(res, 400, { error: 'No passphrase is set, so there is nothing to unlock.' });
    const wait = ctx.wait();
    if (wait) return sendJSON(res, 429, { error: `Too many wrong tries. Try again in ${Math.ceil(wait / 60000)} min.` }, { 'retry-after': String(Math.ceil(wait / 1000)) });
    if (!rp.ok) return sendJSON(res, 400, { error: rp.why, reason: rp.reason });
    const accounts = 'account' in ctx;
    const creds = store().creds.filter((c) => c.rpID === rp.rpID && (!accounts || c.account));
    if (!creds.length) return sendJSON(res, 404, { error: accounts ? 'There is no passkey for this address yet. Sign in with your password, then add one in Settings.' : 'There is no passkey for this address yet. Use the secret word, then add one in Settings.' });
    const options = await generateAuthenticationOptions({
      rpID: rp.rpID,
      challenge: newChallenge('login', rp),
      // (with accounts, the device offers its own passkeys for this address: nobody is told whose there are)
      allowCredentials: accounts ? [] : creds.map((c) => ({ id: c.id, transports: c.transports })),
      userVerification: 'required',
      timeout: 60_000,
    });
    return sendJSON(res, 200, options);
  }

  if (p === '/api/passkeys/login/verify' && m === 'POST') {
    if (!ctx.enabled) return sendJSON(res, 400, { error: 'No passphrase is set.' });
    const wait = ctx.wait();
    if (wait) return sendJSON(res, 429, { error: `Too many wrong tries. Try again in ${Math.ceil(wait / 60000)} min.` }, { 'retry-after': String(Math.ceil(wait / 1000)) });
    const body = await readBody(req, 64 * 1024);
    const response = body?.response;
    const s = store();
    const cred = rp.ok && typeof response?.id === 'string' ? s.creds.find((c) => c.id === response.id && c.rpID === rp.rpID && (!('account' in ctx) || c.account)) : null;
    let ok = false;
    if (cred) {
      try {
        const v = await verifyAuthenticationResponse({
          response,
          expectedChallenge: takeChallenge('login', rp),
          expectedOrigin: rp.origin,
          expectedRPID: rp.rpID,
          credential: { id: cred.id, publicKey: Buffer.from(cred.publicKey, 'base64url'), counter: cred.counter || 0, transports: cred.transports },
          requireUserVerification: true,
        });
        if (v.verified) {
          ok = true;
          cred.counter = v.authenticationInfo.newCounter;
          cred.lastUsedAt = new Date().toISOString();
          save(s);
        }
      } catch (e) {
        log('passkey sign-in refused:', clip(e.message, 120));
      }
    }
    const cookie = ok ? ctx.cookie(req, cred) : null;
    if (!cookie) {
      ctx.failed();
      return sendJSON(res, 401, { ok: false, error: 'That passkey was not accepted.' });
    }
    return sendJSON(res, 200, { ok: true }, { 'set-cookie': cookie });
  }

  // Everything else needs a login.
  if (!ctx.authed) return sendJSON(res, 401, { error: 'locked', needsPassphrase: !!ctx.enabled });

  if (p === '/api/passkeys' && m === 'GET') return sendJSON(res, 200, { enabled: !!ctx.enabled, here, passkeys: listPasskeys(rp.rpID, ctx) });

  if (p === '/api/passkeys/register/options' && m === 'POST') {
    if (!ctx.enabled) return sendJSON(res, 400, { error: 'Set a passphrase first (npm run phone-setup); without one only this computer can open the bear.' });
    if (!rp.ok) return sendJSON(res, 400, { error: rp.why, reason: rp.reason });
    const s = store();
    const c = config();
    const a = ctx.account;
    const options = await generateRegistrationOptions({
      rpName: c.bearName,
      rpID: rp.rpID,
      userName: a ? a.email : c.herName,
      userDisplayName: a ? a.name : c.herName,
      // (each account its own user handle on the device)
      userID: a ? crypto.createHash('sha256').update(`${s.userId}:${a.id}`).digest().subarray(0, 16) : Buffer.from(s.userId, 'base64url'),
      challenge: newChallenge('register', rp),
      attestationType: 'none',
      excludeCredentials: s.creds.filter((x) => x.rpID === rp.rpID && mine(ctx)(x)).map((x) => ({ id: x.id, transports: x.transports })),
      // (with accounts, the passkey must be one the device can offer by itself: sign-in does not say whose it wants)
      authenticatorSelection: { residentKey: a ? 'required' : 'preferred', userVerification: 'required' },
      supportedAlgorithmIDs: ALGORITHMS,
      timeout: 120_000,
    });
    return sendJSON(res, 200, options);
  }

  if (p === '/api/passkeys/register/verify' && m === 'POST') {
    if (!rp.ok) return sendJSON(res, 400, { error: rp.why });
    const body = await readBody(req, 64 * 1024);
    let v;
    try {
      v = await verifyRegistrationResponse({
        response: body?.response,
        expectedChallenge: takeChallenge('register', rp),
        expectedOrigin: rp.origin,
        expectedRPID: rp.rpID,
        requireUserVerification: true,
        supportedAlgorithmIDs: ALGORITHMS,
      });
    } catch (e) {
      log('passkey not added:', clip(e.message, 120));
      return sendJSON(res, 400, { error: 'That passkey could not be added. Try again.' });
    }
    if (!v.verified) return sendJSON(res, 400, { error: 'That passkey could not be added. Try again.' });
    const info = v.registrationInfo;
    const s = store();
    if (s.creds.some((c) => c.id === info.credential.id)) return sendJSON(res, 200, { ok: true, passkeys: listPasskeys(rp.rpID, ctx) });
    s.creds.push({
      ...(ctx.account ? { account: ctx.account.id } : {}),
      id: info.credential.id,
      publicKey: Buffer.from(info.credential.publicKey).toString('base64url'),
      counter: info.credential.counter || 0,
      transports: Array.isArray(body?.response?.response?.transports) ? body.response.response.transports.slice(0, 6) : info.credential.transports || [],
      rpID: rp.rpID,
      label: clip(String(body?.label || '').trim() || 'A device', 40),
      backedUp: !!info.credentialBackedUp,
      createdAt: new Date().toISOString(),
    });
    s.creds = s.creds.slice(-60);
    save(s);
    log('passkey added for', rp.rpID);
    return sendJSON(res, 200, { ok: true, passkeys: listPasskeys(rp.rpID, ctx) });
  }

  let mm;
  if ((mm = p.match(/^\/api\/passkeys\/([A-Za-z0-9_-]{6,})$/)) && m === 'DELETE') {
    const s = store();
    const before = s.creds.length;
    s.creds = s.creds.filter((c) => !(c.id.slice(0, 12) === mm[1] && mine(ctx)(c)));
    save(s);
    return sendJSON(res, 200, { ok: s.creds.length < before, passkeys: listPasskeys(rp.rpID, ctx) });
  }

  return sendJSON(res, 404, { error: 'not found' });
}
