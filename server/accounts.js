// Accounts: everyone who may come in has their own email and password (and passkeys), and a bear of their own.
// Nobody can make an account without an invite code from an owner; the very first code comes from the server
// itself (npm run accounts -- invite). Passwords are kept only as scrypt hashes and invite codes only as SHA-256
// hashes. A session is a signed cookie; "sign out everywhere" or a new password makes every older one worthless.
//
// One account has the original bear (the data folder he has always used); every other account has its own
// bear, run as its own process (bears.js), so nobody sees anyone else's chats, memories or settings.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { dataPath, readJSON, writeJSON, sign, safeEqual, parseCookies, readBody, sendJSON, log } from './util.js';

const scrypt = promisify(crypto.scrypt);
const FILE = () => dataPath('accounts.json');
export const SESSION_COOKIE = 'bear_session';
export const SESSION_DAYS = 60;
export const INVITE_DAYS = 7;
// (32 768 × 8 × 128 bytes = 32 MB and about a tenth of a second for each password checked)
const KDF = { N: 32768, r: 8, p: 1, maxmem: 96 * 1024 * 1024 };
const CODE_ABC = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // (no 0/O or 1/I: easy to read out)

// ---------- the file ----------
let cache = null;
let cacheKey = '';
function load() {
  let key = 'none';
  try {
    const st = fs.statSync(FILE());
    key = `${st.mtimeMs}:${st.size}`;
  } catch {}
  if (!cache || key !== cacheKey) {
    cache = readJSON(FILE(), {});
    cache.users ||= [];
    cache.invites ||= [];
    cacheKey = key;
  }
  return cache;
}
function save(s) {
  writeJSON(FILE(), s);
  try {
    fs.chmodSync(FILE(), 0o600);
  } catch {}
  cache = null;
}
// Changes go to a copy, which is saved only if the change finishes.
function edit(fn) {
  const s = structuredClone(load());
  const out = fn(s);
  save(s);
  return out;
}

const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, bear: u.bear, created: u.created, lastLogin: u.lastLogin || null });
export const accountsOn = () => load().users.length > 0;
// (an invite code not used yet: before the first account, making one is choosing accounts as the way in)
export const invitesOpen = () => load().invites.some((i) => !i.usedAt && i.expires > Date.now());
export const users = () => load().users.map(publicUser);
export function userById(id) {
  const u = load().users.find((x) => x.id === id);
  return u ? publicUser(u) : null;
}
const newId = () => {
  let s = '';
  for (const b of crypto.randomBytes(10)) s += 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32];
  return s;
};

// ---------- what may be typed ----------
export const normEmail = (e) => String(e ?? '').trim().toLowerCase();
const EMAIL = /^[^\s@<>()",;:\\]+@[^\s@<>()",;:\\]+\.[^\s@<>()",;:\\.]{2,}$/;
export function checkName(n) {
  n = String(n ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!n) return { error: 'Add your name.' };
  if (n.length > 40) return { error: 'Keep your name under 40 letters.' };
  return { value: n };
}
export function checkEmail(e) {
  e = normEmail(e);
  if (e.length > 254 || !EMAIL.test(e)) return { error: 'That doesn’t look like an email address.' };
  return { value: e };
}
export function checkPassword(p, email = '') {
  p = String(p ?? '');
  if (p.length < 10) return { error: 'Use at least 10 characters for your password.' };
  if (p.length > 200) return { error: 'That password is too long (200 characters at most).' };
  if (/^(.)\1+$/.test(p) || p.toLowerCase() === email || /^(0123456789|1234567890|password\d*|qwertyuiop)$/i.test(p)) return { error: 'Pick a password that’s harder to guess.' };
  return { value: p };
}

// ---------- passwords ----------
let hashing = 0;
const queue = [];
// (at most two at once, so a burst of sign-ins cannot use up the memory)
async function kdf(pw, salt, opts) {
  if (hashing >= 2) await new Promise((r) => queue.push(r));
  hashing++;
  try {
    return await scrypt(String(pw).normalize('NFKC'), salt, 32, opts);
  } finally {
    hashing--;
    queue.shift()?.();
  }
}
export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await kdf(pw, salt, KDF);
  return `scrypt$${KDF.N}$${KDF.r}$${KDF.p}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}
export async function verifyPassword(stored, pw) {
  const [kind, N, r, p, salt, hash] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const key = await kdf(pw, Buffer.from(salt, 'base64url'), { N: +N, r: +r, p: +p, maxmem: KDF.maxmem });
  const want = Buffer.from(hash, 'base64url');
  return key.length === want.length && crypto.timingSafeEqual(key, want);
}
// (an unknown email takes as long to refuse as a wrong password)
let dummy;
const dummyCheck = async (pw) => verifyPassword((dummy ||= await hashPassword(crypto.randomBytes(12).toString('hex'))), pw);

// ---------- too many wrong tries ----------
class Limiter {
  constructor(max, windowMs, lockMs) {
    Object.assign(this, { max, windowMs, lockMs, m: new Map() });
  }
  wait(key) {
    const e = this.m.get(key);
    return e ? Math.max(0, e.until - Date.now()) : 0;
  }
  fail(key) {
    const now = Date.now();
    if (this.m.size > 5000) for (const [k, e] of this.m) if (e.until < now && (e.t.at(-1) || 0) < now - this.windowMs) this.m.delete(k);
    const e = this.m.get(key) || { t: [], until: 0 };
    e.t = e.t.filter((x) => x > now - this.windowMs);
    e.t.push(now);
    if (e.t.length >= this.max) {
      e.until = now + this.lockMs;
      e.t = [];
    }
    this.m.set(key, e);
  }
  clear(key) {
    this.m.delete(key);
  }
}
const MIN = 60_000;
const limits = {
  ip: new Limiter(10, 15 * MIN, 15 * MIN), // wrong passwords from one place
  account: new Limiter(10, 60 * MIN, 30 * MIN), // wrong passwords for one account (passkeys still work)
  all: new Limiter(60, 10 * MIN, 10 * MIN), // wrong passwords from everywhere together
  code: new Limiter(10, 60 * MIN, 60 * MIN), // wrong invite codes from one place
  codeAll: new Limiter(60, 60 * MIN, 60 * MIN),
};
const tooMany = (ms) => ({ ok: false, status: 429, wait: ms, error: `Too many wrong tries. Try again in ${Math.ceil(ms / MIN)} min.` });
// For passkeys: wrong ones count like wrong passwords from that place.
export const loginWait = (ip) => Math.max(limits.ip.wait(ip), limits.all.wait('*'));
export const loginFailed = (ip) => (limits.ip.fail(ip), limits.all.fail('*'));

// ---------- invite codes ----------
export const normCode = (c) =>
  String(c ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
const codeHash = (c) => crypto.createHash('sha256').update(`invite:${normCode(c)}`).digest('base64url');
function newCode() {
  let s = '';
  for (const b of crypto.randomBytes(12)) s += CODE_ABC[b % 32]; // (256 = 8 × 32: every letter equally likely; 60 bits)
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}
function inviteStatus(i) {
  if (i.usedAt) return 'used';
  return i.expires < Date.now() ? 'expired' : 'open';
}
function publicInvite(i, s) {
  const named = (id) => s.users.find((u) => u.id === id)?.name || null;
  return { id: i.id, role: i.role, bear: i.bear, forUser: i.forUser || null, forName: i.forUser ? named(i.forUser) : null, by: i.by === 'server' ? 'the server' : named(i.by), created: i.created, expires: i.expires, usedAt: i.usedAt || null, usedBy: named(i.usedBy), status: inviteStatus(i) };
}
const prune = (s) => (s.invites = s.invites.filter((i) => Math.max(i.usedAt || 0, i.expires) > Date.now() - 30 * 86_400_000));

// role: member|owner; bear: own|original (the original bear, taken from whoever has it); forUser: a new password
// for that account instead of a new account. The code is given back once and never kept.
export function makeInvite({ role = 'member', bear = 'own', forUser = null, by = 'server', days = INVITE_DAYS } = {}) {
  const code = newCode();
  const invite = edit((s) => {
    prune(s);
    if (forUser && !s.users.some((u) => u.id === forUser)) throw Object.assign(new Error('There is no such account.'), { status: 404 });
    const i = { id: crypto.randomBytes(6).toString('hex'), hash: codeHash(code), role: role === 'owner' ? 'owner' : 'member', bear: bear === 'original' ? 'original' : 'own', forUser: forUser || null, by, created: Date.now(), expires: Date.now() + Math.max(1, Math.min(30, +days || INVITE_DAYS)) * 86_400_000 };
    s.invites.push(i);
    return publicInvite(i, s);
  });
  log(`accounts: invite ${invite.id} made (${invite.forUser ? 'new password' : `${invite.role}, ${invite.bear} bear`})`);
  return { code, invite };
}
export function cancelInvite(id) {
  return edit((s) => {
    const n = s.invites.length;
    s.invites = s.invites.filter((i) => !(i.id === id && !i.usedAt));
    return s.invites.length < n;
  });
}

// ---------- signing up (or a new password) with a code ----------
export async function redeem({ code, name, email, password } = {}, ip = '?') {
  const wait = Math.max(limits.code.wait(ip), limits.codeAll.wait('*'));
  if (wait) return tooMany(wait);
  const h = codeHash(code);
  const s0 = load();
  const inv = normCode(code).length === 12 ? s0.invites.find((i) => safeEqual(i.hash, h) && inviteStatus(i) === 'open') : null;
  if (!inv) {
    limits.code.fail(ip);
    limits.codeAll.fail('*');
    return { ok: false, status: 400, field: 'code', error: 'That invite code isn’t right, or it has run out. Ask for a new one.' };
  }
  limits.code.clear(ip);

  if (inv.forUser) {
    const u = s0.users.find((x) => x.id === inv.forUser);
    if (!u) return { ok: false, status: 400, field: 'code', error: 'The account this code was for is gone.' };
    if (normEmail(email) !== u.email) return { ok: false, status: 400, field: 'email', error: 'Use the email address of the account this code is for.' };
    const pw = checkPassword(password, u.email);
    if (pw.error) return { ok: false, status: 400, field: 'password', error: pw.error };
    const hash = await hashPassword(pw.value);
    const done = edit((s) => {
      const i = s.invites.find((x) => x.id === inv.id);
      const x = s.users.find((y) => y.id === u.id);
      if (!i || i.usedAt || !x) return false;
      Object.assign(x, { hash, gen: (x.gen || 1) + 1, lastLogin: Date.now() });
      Object.assign(i, { usedAt: Date.now(), usedBy: x.id });
      return true;
    });
    if (!done) return { ok: false, status: 400, field: 'code', error: 'That invite code has just been used.' };
    limits.account.clear(u.email);
    log(`accounts: new password for ${u.id}`);
    return { ok: true, user: userById(u.id), reset: true };
  }

  const nm = checkName(name);
  if (nm.error) return { ok: false, status: 400, field: 'name', error: nm.error };
  const em = checkEmail(email);
  if (em.error) return { ok: false, status: 400, field: 'email', error: em.error };
  const pw = checkPassword(password, em.value);
  if (pw.error) return { ok: false, status: 400, field: 'password', error: pw.error };
  if (s0.users.some((u) => u.email === em.value)) return { ok: false, status: 409, field: 'email', error: 'There’s already an account with that email. Sign in instead.' };
  const hash = await hashPassword(pw.value);
  let moved = null;
  const user = edit((s) => {
    // (checked again: the same code used twice at once)
    const i = s.invites.find((x) => x.id === inv.id);
    if (!i || i.usedAt || s.users.some((u) => u.email === em.value)) return null;
    const first = s.users.length === 0;
    const u = { id: newId(), name: nm.value, email: em.value, role: first ? 'owner' : i.role, bear: 'own', hash, gen: 1, created: Date.now(), lastLogin: Date.now() };
    if (first || i.bear === 'original') {
      const had = s.users.find((x) => x.bear === 'original');
      if (had) (had.bear = 'own'), (moved = had.id);
      u.bear = 'original';
    }
    s.users.push(u);
    Object.assign(i, { usedAt: Date.now(), usedBy: u.id });
    return publicUser(u);
  });
  if (!user) return { ok: false, status: 409, field: 'code', error: 'That invite code has just been used.' };
  log(`accounts: ${user.id} signed up (${user.role}, ${user.bear} bear)${moved ? `; ${moved} now has a bear of their own` : ''}`);
  return { ok: true, user, moved };
}

// ---------- signing in ----------
export async function login(email, password, ip = '?') {
  const em = normEmail(email);
  const wait = Math.max(limits.ip.wait(ip), limits.account.wait(em), limits.all.wait('*'));
  if (wait) return tooMany(wait);
  const pw = String(password ?? '');
  const u = pw.length <= 200 ? load().users.find((x) => x.email === em) : null;
  const ok = u ? await verifyPassword(u.hash, pw) : (await dummyCheck(pw), false);
  if (!ok) {
    limits.ip.fail(ip);
    limits.account.fail(em);
    limits.all.fail('*');
    return { ok: false, status: 401, error: 'That email and password don’t match.' };
  }
  limits.ip.clear(ip);
  limits.account.clear(em);
  touch(u.id);
  return { ok: true, user: publicUser(u) };
}
export function touch(id) {
  edit((s) => {
    const x = s.users.find((y) => y.id === id);
    if (x) x.lastLogin = Date.now();
  });
}

// ---------- sessions ----------
// <account>.<generation>.<expiry in seconds>.<signature>
export function sessionCookie(user, secure) {
  const u = load().users.find((x) => x.id === user.id);
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86_400;
  const body = `${u.id}.${u.gen || 1}.${exp}`;
  return `${SESSION_COOKIE}=${body}.${sign(`session:${body}`)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86_400}${secure ? '; Secure' : ''}`;
}
export const clearCookie = (secure) => `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
export function accountOf(req) {
  const c = parseCookies(req.headers.cookie || '')[SESSION_COOKIE];
  if (!c) return null;
  const parts = String(c).split('.');
  if (parts.length !== 4) return null;
  const [id, gen, exp, sig] = parts;
  if (!safeEqual(sig, sign(`session:${id}.${gen}.${exp}`)) || !(+exp * 1000 > Date.now())) return null;
  const u = load().users.find((x) => x.id === id);
  if (!u || String(u.gen || 1) !== gen) return null;
  return { ...publicUser(u), sessionExpires: +exp * 1000 };
}

// ---------- an owner's changes ----------
const owners = (s) => s.users.filter((u) => u.role === 'owner');
const fail = (status, error) => Object.assign(new Error(error), { status });
export function peopleView() {
  const s = load();
  return { users: s.users.map(publicUser), invites: s.invites.map((i) => publicInvite(i, s)).sort((a, b) => b.created - a.created) };
}
export function setRole(id, role) {
  return edit((s) => {
    const u = s.users.find((x) => x.id === id);
    if (!u) throw fail(404, 'There is no such account.');
    if (role !== 'owner' && u.role === 'owner' && owners(s).length === 1) throw fail(400, 'There must always be at least one owner.');
    u.role = role === 'owner' ? 'owner' : 'member';
    return publicUser(u);
  });
}
// The original bear goes to this account; whoever had it gets a bear of their own (theirs from before, if they had one).
export function giveOriginal(id) {
  return edit((s) => {
    const u = s.users.find((x) => x.id === id);
    if (!u) throw fail(404, 'There is no such account.');
    if (u.bear === 'original') return { user: publicUser(u), moved: null };
    const had = s.users.find((x) => x.bear === 'original');
    if (had) had.bear = 'own';
    u.bear = 'original';
    return { user: publicUser(u), moved: had?.id || null };
  });
}
export function removeUser(id) {
  return edit((s) => {
    const u = s.users.find((x) => x.id === id);
    if (!u) throw fail(404, 'There is no such account.');
    if (u.role === 'owner' && owners(s).length === 1) throw fail(400, 'This is the only owner. Make someone else an owner first.');
    s.users = s.users.filter((x) => x.id !== id);
    s.invites = s.invites.filter((i) => i.forUser !== id || i.usedAt);
    return publicUser(u);
  });
}
export function signOutEverywhere(id) {
  edit((s) => {
    const u = s.users.find((x) => x.id === id);
    if (u) u.gen = (u.gen || 1) + 1;
  });
}
export async function changePassword(id, current, next, ip = '?') {
  const u = load().users.find((x) => x.id === id);
  if (!u) return { ok: false, status: 404, error: 'There is no such account.' };
  const wait = Math.max(limits.ip.wait(ip), limits.account.wait(u.email));
  if (wait) return tooMany(wait);
  if (!(await verifyPassword(u.hash, current))) {
    limits.ip.fail(ip);
    limits.account.fail(u.email);
    return { ok: false, status: 401, field: 'current', error: 'Your current password isn’t right.' };
  }
  const pw = checkPassword(next, u.email);
  if (pw.error) return { ok: false, status: 400, field: 'next', error: pw.error };
  const hash = await hashPassword(pw.value);
  edit((s) => {
    const x = s.users.find((y) => y.id === id);
    Object.assign(x, { hash, gen: (x.gen || 1) + 1 });
  });
  return { ok: true, user: userById(id) };
}
export function rename(id, name) {
  const nm = checkName(name);
  if (nm.error) return { ok: false, status: 400, error: nm.error };
  return {
    ok: true,
    user: edit((s) => {
      const u = s.users.find((x) => x.id === id);
      if (!u) throw fail(404, 'There is no such account.');
      u.name = nm.value;
      return publicUser(u);
    }),
  };
}

// ---------- routes (/api/account...) ----------
// ctx: { mode(req) accounts are how one signs in here, secure(req), ip(req), changed(what) after a change that
// starts or stops someone's bear }
const sameOrigin = (req) => {
  const o = req.headers.origin;
  if (!o) return true; // (not a browser)
  try {
    return new URL(o).host === String(req.headers.host || '').toLowerCase();
  } catch {
    return false;
  }
};
export async function accountRoutes(req, res, p, m, ctx) {
  if (!p.startsWith('/api/account')) return false;
  const secure = ctx.secure(req);
  const ip = ctx.ip(req);
  const out = (status, body, headers) => (sendJSON(res, status, body, headers), true);
  const me = ctx.mode(req) ? accountOf(req) : null;
  if (m !== 'GET' && !sameOrigin(req)) return out(403, { error: 'Not from this page.' });

  if (p === '/api/account' && m === 'GET') {
    // (a session past its first half is renewed, so someone who uses him keeps being signed in)
    const renew = me && me.sessionExpires - Date.now() < (SESSION_DAYS / 2) * 86_400_000 ? { 'set-cookie': sessionCookie(me, secure) } : {};
    return out(200, { accounts: !!ctx.mode(req), signedIn: !!me, user: me && { name: me.name, email: me.email, role: me.role, bear: me.bear } }, renew);
  }
  if (!ctx.mode(req)) return out(404, { error: 'Accounts are not used here.' });

  let body = {};
  if (m === 'POST') {
    try {
      body = (await readBody(req, 16 * 1024)) || {};
    } catch {
      return out(413, { error: 'Too much.' });
    }
  }
  const signedIn = (r) => {
    const headers = { 'set-cookie': sessionCookie(r.user, secure) };
    return out(200, { ok: true, user: { name: r.user.name, email: r.user.email, role: r.user.role, bear: r.user.bear }, reset: !!r.reset }, headers);
  };

  if (p === '/api/account/login' && m === 'POST') {
    const r = await login(body.email, body.password, ip);
    if (!r.ok) return out(r.status, { ok: false, error: r.error }, r.wait ? { 'retry-after': String(Math.ceil(r.wait / 1000)) } : {});
    return signedIn(r);
  }
  if (p === '/api/account/signup' && m === 'POST') {
    const r = await redeem(body, ip);
    if (!r.ok) return out(r.status, { ok: false, error: r.error, field: r.field }, r.wait ? { 'retry-after': String(Math.ceil(r.wait / 1000)) } : {});
    ctx.changed?.();
    return signedIn(r);
  }
  if (p === '/api/account/logout' && m === 'POST') return out(200, { ok: true }, { 'set-cookie': clearCookie(secure) });

  // Everything else: signed in.
  if (!me) return out(401, { error: 'locked', accounts: true });
  if (p === '/api/account/password' && m === 'POST') {
    const r = await changePassword(me.id, body.current, body.next, ip);
    if (!r.ok) return out(r.status, { ok: false, error: r.error, field: r.field });
    return signedIn(r); // (every other device is signed out; this one stays in)
  }
  if (p === '/api/account/everywhere' && m === 'POST') {
    signOutEverywhere(me.id);
    return out(200, { ok: true }, { 'set-cookie': clearCookie(secure) });
  }
  if (p === '/api/account/name' && m === 'POST') {
    const r = rename(me.id, body.name);
    return out(r.ok ? 200 : r.status, r);
  }

  // An owner's: everyone's accounts and invites.
  if (me.role !== 'owner') return out(403, { error: 'Only an owner can do that.' });
  try {
    if (p === '/api/account/people' && m === 'GET') return out(200, { ...peopleView(), me: me.id });
    if (p === '/api/account/invite' && m === 'POST') {
      const r = makeInvite({ role: body.role, bear: body.bear, by: me.id, days: body.days });
      return out(200, { ok: true, ...r });
    }
    if (p === '/api/account/reset' && m === 'POST') return out(200, { ok: true, ...makeInvite({ forUser: String(body.id || ''), by: me.id, days: 2 }) });
    if (p === '/api/account/invite/cancel' && m === 'POST') return out(200, { ok: cancelInvite(String(body.id || '')) });
    if (p === '/api/account/role' && m === 'POST') return out(200, { ok: true, user: setRole(String(body.id || ''), body.role) });
    if (p === '/api/account/original' && m === 'POST') {
      const r = giveOriginal(String(body.id || ''));
      ctx.changed?.();
      return out(200, { ok: true, ...r });
    }
    if (p === '/api/account/remove' && m === 'POST') {
      if (String(body.id) === me.id && !body.self) return out(400, { error: 'That is you. Ask another owner to remove your account.' });
      const u = removeUser(String(body.id || ''));
      ctx.changed?.({ removed: u });
      return out(200, { ok: true, user: u });
    }
  } catch (e) {
    return out(e.status || 500, { error: e.status ? e.message : 'That did not work.' });
  }
  return out(404, { error: 'not found' });
}

export const _test = {
  reset() {
    cache = null;
    for (const l of Object.values(limits)) l.m.clear();
  },
  limits,
};
