// Anywhere, in any browser: a Cloudflare Tunnel from this Mac to a web address (BEAR_PUBLIC_HOST in .env), with
// Cloudflare Access in front, so only the people allowed in (her, and whoever looks after him) can even reach the
// page; then his passphrase, as on every other way in. `npm run tunnel` sets it up (scripts/tunnel.mjs).
//
// cloudflared relays the address to its own port here (BEAR_TUNNEL_PORT, default 8789, on 127.0.0.1 only, so
// nothing but cloudflared on this Mac reaches it). Everything that arrives on that port:
// - is never "this computer" (it comes from another device, through Cloudflare);
// - must carry Cloudflare Access's signed sign-in (the Cf-Access-Jwt-Assertion header), checked here with
//   Cloudflare's published keys, for this application (BEAR_ACCESS_AUD) of this team (BEAR_ACCESS_TEAM), and, if
//   BEAR_ACCESS_EMAILS is set, for one of those addresses. Anything else is turned away, so a mistake in the
//   Cloudflare settings can never open him to the internet. Without BEAR_ACCESS_TEAM and BEAR_ACCESS_AUD nothing
//   gets in this way at all.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { log } from './util.js';

export const TUNNEL_PORT = +process.env.BEAR_TUNNEL_PORT || 8789;
const env = () => ({
  host: String(process.env.BEAR_PUBLIC_HOST || '').trim().toLowerCase(),
  team: String(process.env.BEAR_ACCESS_TEAM || '')
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '')
    .toLowerCase(),
  aud: String(process.env.BEAR_ACCESS_AUD || '').trim(),
  emails: String(process.env.BEAR_ACCESS_EMAILS || '')
    .split(/[\s,]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
});
export const publicHost = () => env().host || null;
// Is the way in through the tunnel ready on this side? (an address, and Access to check against)
export const tunnelConfigured = () => {
  const e = env();
  return !!(e.host && e.team && e.aud);
};
// Is Cloudflare's sign-in (Access) in front of him? Without it, his own accounts are the way in (accounts.js).
export const accessOn = () => {
  const e = env();
  return !!(e.team && e.aud);
};

// A request that came in through the tunnel (to its own port), however it looks otherwise.
export function isTunnel(req) {
  return req?.socket?.localPort === TUNNEL_PORT;
}

// ---------- Cloudflare's keys ----------
// Fetched from https://<team>/cdn-cgi/access/certs, kept for an hour, fetched again for a key it does not know.
// (BEAR_ACCESS_CERTS_FILE: read them from a file instead: tests, and no network.)
let keys = new Map();
let keysAt = 0;
let fetching = null;
export const tunnelHooks = {
  async fetchCerts(team) {
    if (process.env.BEAR_ACCESS_CERTS_FILE) return JSON.parse(fs.readFileSync(process.env.BEAR_ACCESS_CERTS_FILE, 'utf8'));
    const r = await fetch(`https://${team}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`certs ${r.status}`);
    return r.json();
  },
  now: () => Date.now(),
};
export function refreshKeys() {
  const { team } = env();
  if (!team) return Promise.resolve(false);
  fetching ??= tunnelHooks
    .fetchCerts(team)
    .then((j) => {
      const m = new Map();
      for (const k of j?.keys || []) {
        try {
          if (k.kid && k.kty === 'RSA') m.set(k.kid, crypto.createPublicKey({ key: k, format: 'jwk' }));
        } catch {}
      }
      if (m.size) {
        keys = m;
        keysAt = tunnelHooks.now();
      }
      return m.size > 0;
    })
    .catch((e) => {
      log('tunnel: could not get the Cloudflare Access keys:', e.message);
      return false;
    })
    .finally(() => (fetching = null));
  return fetching;
}

const b64 = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const cookieOf = (req, name) => {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return '';
};

// Is this request signed in through Cloudflare Access, for this application? Synchronous (the keys are kept), so
// it can sit inside every login check, the voice chat's included. Returns { ok, email, why }.
export function accessCheck(req) {
  const e = env();
  if (!e.team || !e.aud) return { ok: false, why: 'Access is not set up on this side' };
  const token = String(req.headers['cf-access-jwt-assertion'] || cookieOf(req, 'CF_Authorization') || '');
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, why: 'no Access sign-in' };
  let head;
  let body;
  try {
    head = JSON.parse(b64(parts[0]).toString('utf8'));
    body = JSON.parse(b64(parts[1]).toString('utf8'));
  } catch {
    return { ok: false, why: 'unreadable sign-in' };
  }
  if (head.alg !== 'RS256') return { ok: false, why: 'unexpected signature kind' };
  const key = keys.get(head.kid);
  if (!key) {
    // (a key it has not seen: Cloudflare rotates them; fetch again, and the next request gets in)
    if (tunnelHooks.now() - keysAt > 60_000) refreshKeys();
    return { ok: false, why: 'unknown key' };
  }
  const good = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, b64(parts[2]));
  if (!good) return { ok: false, why: 'bad signature' };
  const now = tunnelHooks.now() / 1000;
  if (!(body.exp > now)) return { ok: false, why: 'expired' };
  if (body.nbf && body.nbf > now + 60) return { ok: false, why: 'not yet valid' };
  if (body.iss !== `https://${e.team}`) return { ok: false, why: 'another team' };
  const aud = [body.aud].flat();
  if (!aud.includes(e.aud)) return { ok: false, why: 'another application' };
  const email = String(body.email || '').toLowerCase();
  if (e.emails.length && !e.emails.includes(email)) return { ok: false, why: 'not one of the allowed addresses' };
  return { ok: true, email };
}

// ---------- is it running? ----------
let state = { running: false };
export function tunnelState() {
  return { configured: tunnelConfigured() || (!!publicHost() && !accessOn()), signIn: accessOn() ? 'cloudflare' : 'accounts', host: publicHost(), running: state.running };
}
function checkRunning() {
  execFile('/usr/bin/pgrep', ['-f', 'cloudflared.*tunnel.*run'], { timeout: 5000 }, (err, out) => {
    const running = !err && !!String(out).trim();
    if (running !== state.running) log(running ? `tunnel: on, at https://${publicHost()}` : 'tunnel: cloudflared is not running');
    state = { running };
  });
}
export function startTunnelWatch() {
  if (!publicHost()) return;
  refreshKeys();
  checkRunning();
  setInterval(checkRunning, 60_000).unref?.();
  setInterval(() => refreshKeys(), 3600_000).unref?.();
}

export const _test = { reset: () => ((keys = new Map()), (keysAt = 0)) };
