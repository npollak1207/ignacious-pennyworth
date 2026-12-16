// Codes: who comes in, and whose bear each code opens. Everyone has a code (XXXX-XXXX-XXXX, 60 random bits, made
// with `npm run code`; or words of their own, --use "..."). Upper or lower case, spaces, dashes and accents never
// matter when it is typed. One person's bear is this process itself, "the original": the bear who works on his own
// code, so what he improves reaches everyone. Everyone else has a bear of their own (bears.js), with their own
// chats, memories and settings. The public demo's code is always the word "demo", so anyone can try him; each
// sign-in with it starts a fresh demo and signs out whoever was in before (bears.js, index.js). Codes are kept only
// as keyed fingerprints, in data/codes.json (chmod 600). Once there are codes, the passphrase opens nothing.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { dataPath, readJSON, writeJSON, sign, safeEqual, parseCookies } from './util.js';

export const COOKIE = 'brumm';
const FILE = () => dataPath('codes.json');
const ABC = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // no 0/O or 1/I; 256 is a multiple of 32, so all equally likely
const ROLES = new Set(['original', 'own', 'demo']);
const PRONOUNS = new Set(['she', 'he', 'they']);

let cache = null;
let cacheAt = 0;
function load() {
  let m = 0;
  try {
    m = fs.statSync(FILE()).mtimeMs;
  } catch {}
  if (!cache || m !== cacheAt) {
    const s = readJSON(FILE(), {});
    cache = { people: Array.isArray(s.people) ? s.people : [] };
    cacheAt = m;
  }
  return cache;
}
function save(s) {
  writeJSON(FILE(), s);
  fs.chmodSync(FILE(), 0o600);
  cache = null;
}

export const normCode = (c) =>
  String(c ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
const fingerprint = (code) => sign(`code:${normCode(code)}`);
export function newCode() {
  let raw = '';
  for (const b of crypto.randomBytes(12)) raw += ABC[b % 32];
  return raw.match(/.{4}/g).join('-');
}
// The public demo's code, always (anyone may know it: it opens a fresh demo and nothing else).
export const DEMO_CODE = 'DEMO';
// A code good enough to be typed on the open internet: 12 or more letters and digits. (The ones made here use only
// ABC, so none can be misread; words someone chooses may use every letter.)
export const goodCode = (c) => normCode(c).length >= 12;

const view = ({ hash, ...p }) => p;
export const codesOn = () => load().people.length > 0;
export const people = () => load().people.map(view);
export function personById(id) {
  const p = load().people.find((x) => x.id === id);
  return p ? view(p) : null;
}
// Whose code is this? (every fingerprint is compared, so the time taken says nothing about which)
export function personByCode(code) {
  const n = normCode(code);
  if (n.length < 12 && n !== DEMO_CODE) return null;
  const f = fingerprint(code);
  let hit = null;
  for (const p of load().people) if (safeEqual(p.hash, f)) hit = p;
  return hit ? view(hit) : null;
}

// A person's code: made new (or the one given), for the person with that name (made if new). A new code signs
// out every device that used the old one.
export function setCode(name, { code = null, role = null, pronoun = null } = {}) {
  const nm = String(name ?? '').trim().slice(0, 40);
  if (!nm) throw new Error('Give the person a name.');
  if (role && !ROLES.has(role)) throw new Error(`role is one of: ${[...ROLES].join(', ')}`);
  if (pronoun && !PRONOUNS.has(pronoun)) throw new Error(`pronoun is one of: ${[...PRONOUNS].join(', ')}`);
  const s = structuredClone(load());
  const had = s.people.find((x) => x.name.toLowerCase() === nm.toLowerCase());
  const demo = role ? role === 'demo' : had?.role === 'demo';
  const c = demo ? DEMO_CODE : code ? String(code).trim().toUpperCase() : newCode();
  if (!demo && !goodCode(c)) throw new Error('A code needs 12 or more letters or digits (case, spaces, dashes and accents do not count).');
  if (s.people.some((p) => p.name.toLowerCase() !== nm.toLowerCase() && safeEqual(p.hash, fingerprint(c)))) throw new Error('Someone else already has that code.');
  let p = s.people.find((x) => x.name.toLowerCase() === nm.toLowerCase());
  if (!p) {
    p = { id: crypto.randomBytes(5).toString('hex'), name: nm, role: 'own', pronoun: 'she', gen: 0, made: Date.now() };
    // (the first person who is not the demo has the original bear, unless someone is given it)
    if (!s.people.some((x) => x.role === 'original') && role !== 'demo') p.role = 'original';
    s.people.push(p);
  }
  if (role === 'original') for (const x of s.people) if (x !== p && x.role === 'original') x.role = 'own';
  if (role) p.role = role;
  if (pronoun) p.pronoun = pronoun;
  if (p.role === 'demo') p.pronoun = 'they';
  p.hash = fingerprint(c);
  p.gen = (p.gen || 0) + 1;
  save(s);
  return { person: view(p), code: c };
}
// Everyone signed in with this person's code is signed out; the code itself stays the same.
export function signOutAll(id) {
  const s = structuredClone(load());
  const p = s.people.find((x) => x.id === id);
  if (!p) return null;
  p.gen = (p.gen || 0) + 1;
  save(s);
  return view(p);
}
export function removePerson(name) {
  const s = structuredClone(load());
  const p = s.people.find((x) => x.name.toLowerCase() === String(name ?? '').trim().toLowerCase());
  if (!p) return null;
  s.people = s.people.filter((x) => x !== p);
  save(s);
  return view(p);
}

// Signed in with a code: a cookie naming the person and which of their codes it was (a new code ends it).
export function cookieFor(person, secure) {
  const v = `p.${person.id}.${person.gen}.${sign(`person:${person.id}:${person.gen}`)}`;
  return `${COOKIE}=${encodeURIComponent(v)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? '; Secure' : ''}`;
}
export function personOf(req) {
  const v = parseCookies(req.headers.cookie)[COOKIE];
  if (!v || !v.startsWith('p.')) return null;
  const [, id, gen, sig] = v.split('.');
  if (!id || !gen || !sig || !safeEqual(sig, sign(`person:${id}:${gen}`))) return null;
  const p = personById(id);
  return p && String(p.gen) === gen ? p : null;
}

export const _test = { reset: () => (cache = null) };
