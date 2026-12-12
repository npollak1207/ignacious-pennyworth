// The people in her life and their days: birthdays and anniversaries from his map of her life (lifemap.js) and,
// if she brings them in, from her Google Contacts. A week before, a note offering gift ideas; on the day, a
// note offering to help write them a message. Coming ones also show in her morning briefing and in his context.
// By default only people who matter to her get reminders: the people in her life map and the contacts she
// starred in Google (she can turn on every birthday in her contacts in Settings). Kept in data/birthdays.json.
import { config } from './config.js';
import { dataPath, readJSON, writeJSON, clip, log } from './util.js';
import { lifemap, daysUntil } from './lifemap.js';
import { deliver, routine } from './moments.js';
import { gapi, contactsReady } from './google.js';

const FILE = () => dataPath('birthdays.json');
const PEOPLE = 'https://people.googleapis.com/v1/people/me/connections';
export const birthdayHooks = { now: () => Date.now(), deliver: (n) => deliver(n), gapi: (url, o) => gapi(url, o) };

const blank = () => ({ remind: true, everyone: false, contacts: [], fetched: null, sent: {} });
function load() {
  const s = { ...blank(), ...readJSON(FILE(), {}) };
  if (!Array.isArray(s.contacts)) s.contacts = [];
  if (!s.sent || typeof s.sent !== 'object') s.sent = {};
  return s;
}
const save = (s) => writeJSON(FILE(), s);

const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const YEARLY = /\b(birthday|bday|b-day|anniversary|name day|nameday)\b/i;

// Every day worth remembering about someone: { who, what, date ('--MM-DD' or 'YYYY-MM-DD'), from, matters }.
export function peopleDays() {
  const m = lifemap();
  const s = load();
  const out = [];
  // People in her life map with a date are their birthdays.
  for (const p of m.people) if (p.date) out.push({ who: p.name, what: 'birthday', date: p.date, from: 'map', matters: true, relation: p.relation || '' });
  // Important dates named as a birthday or an anniversary ("Mum's birthday", "Our anniversary").
  for (const d of m.dates) {
    if (!d.date || !YEARLY.test(`${d.name} ${d.note || ''}`)) continue;
    const what = /anniversary/i.test(d.name) ? 'anniversary' : 'birthday';
    const who = d.name.replace(/['’]s?\s*(birthday|bday|b-day|anniversary|name ?day)\b.*$/i, '').replace(/\b(birthday|bday|anniversary)\b/i, '').trim() || d.name;
    out.push({ who, what, date: d.date, from: 'map', matters: true, label: d.name });
  }
  // Her contacts' birthdays (her life map's version wins for the same person).
  const known = new Set(out.map((x) => norm(x.who).split(' ')[0]));
  const mapNames = m.people.map((p) => norm(p.name));
  for (const c of s.contacts) {
    const n = norm(c.name);
    if (known.has(n.split(' ')[0]) && out.some((x) => norm(x.who) === n || n.startsWith(norm(x.who)) || norm(x.who).startsWith(n))) continue;
    const inMap = mapNames.some((p) => p === n || (p.split(' ').length === 1 && n.split(' ')[0] === p));
    out.push({ who: c.name, what: 'birthday', date: c.date, from: 'contacts', matters: inMap || c.starred || s.everyone });
  }
  return out;
}

// The coming ones, soonest first: [{ ...day, days }].
export function comingDays({ within = 30, now = birthdayHooks.now(), all = false } = {}) {
  const tz = config().timezone;
  return peopleDays()
    .filter((d) => all || d.matters)
    .map((d) => ({ ...d, days: daysUntil(d.date.startsWith('--') ? d.date : `--${d.date.slice(5)}`, { now, tz }) }))
    .filter((d) => d.days != null && d.days >= 0 && d.days <= within)
    .sort((a, b) => a.days - b.days);
}

const whenWords = (n) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);
const dayName = (n, now) => new Intl.DateTimeFormat('en-US', { timeZone: config().timezone, weekday: 'long', month: 'short', day: 'numeric' }).format(new Date(now + n * 86400_000));
const theirs = (d) => (d.what === 'anniversary' ? (d.label || `${d.who}'s anniversary`) : `${d.who}'s birthday`);

// For his context: birthdays in the next few days (the life map's own dates show through highlights already).
export function birthdayLine(now = birthdayHooks.now()) {
  const soon = comingDays({ within: 3, now }).filter((d) => d.from === 'contacts');
  return soon.length ? `Birthdays coming up (from her contacts): ${soon.map((d) => `${d.who} ${whenWords(d.days)}`).join('; ')}.` : '';
}

// For the morning briefing: the next fortnight.
export function birthdayCard(now = birthdayHooks.now()) {
  const soon = comingDays({ within: 14, now }).slice(0, 5);
  if (!soon.length) return null;
  return { kind: 'people', title: soon.length === 1 ? 'A day to remember' : 'Days to remember', items: soon.map((d) => ({ text: theirs(d), sub: d.days < 2 ? whenWords(d.days) : `${dayName(d.days, now)}, ${whenWords(d.days)}` })) };
}

// Once a day: a note a week before (gift ideas) and on the day (a message), once each per year.
export async function birthdayTick(now = birthdayHooks.now()) {
  const s = load();
  if (!s.remind) return [];
  const year = new Intl.DateTimeFormat('en-CA', { timeZone: config().timezone, year: 'numeric' }).format(new Date(now));
  const sent = [];
  for (const d of comingDays({ within: 7, now })) {
    const which = d.days === 0 ? 'day' : d.days === 7 ? 'week' : null;
    if (!which) continue;
    const key = `${norm(d.who)}|${d.what}|${which}|${year}`;
    if (s.sent[key]) continue;
    const text =
      which === 'week'
        ? `${theirs(d)} is a week from today (${dayName(7, now)}). Want some gift ideas, or a reminder to send a card?`
        : d.what === 'anniversary'
          ? `It's ${theirs(d)} today. Want help with a message, or a little plan for the day?`
          : `It's ${d.who}'s birthday today. Want me to help you write them a message?`;
    const ask = which === 'week' ? `Some gift ideas for ${d.who}?` : d.what === 'anniversary' ? `Help me with something for ${clip(theirs(d), 60)}` : `Help me write a birthday message to ${d.who}`;
    s.sent[key] = new Date(now).toISOString();
    save(s);
    await birthdayHooks.deliver({ kind: 'reminder', text, action: { type: 'ask', label: which === 'week' ? 'Gift ideas' : 'Write it', text: ask } }).catch(() => {});
    sent.push(text);
  }
  // Old ones go (two years of keys is plenty).
  const keep = Object.entries(s.sent).filter(([k]) => +k.split('|').pop() >= +year - 1);
  if (keep.length !== Object.keys(s.sent).length) {
    s.sent = Object.fromEntries(keep);
    save(s);
  }
  if (sent.length) log('birthday notes', sent.length);
  return sent;
}

// ---------- her Google Contacts ----------
// Only names and birthdays (and whether she starred them); nothing else is kept.
export async function importContacts() {
  if (!contactsReady()) return { ok: false, error: 'Connect Google in Settings first (on the computer he lives on), so he may see the birthdays in your contacts.' };
  const out = [];
  let token = '';
  for (let page = 0; page < 10; page++) {
    const j = await birthdayHooks.gapi(`${PEOPLE}?personFields=names,birthdays,memberships&pageSize=1000${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`);
    for (const p of j.connections || []) {
      const b = (p.birthdays || []).find((x) => x.date?.month && x.date?.day);
      const name = p.names?.[0]?.displayName;
      if (!b || !name) continue;
      const mm = String(b.date.month).padStart(2, '0');
      const dd = String(b.date.day).padStart(2, '0');
      const starred = (p.memberships || []).some((x) => x.contactGroupMembership?.contactGroupResourceName === 'contactGroups/starred');
      out.push({ name: clip(name, 80), date: `--${mm}-${dd}`, ...(starred ? { starred: true } : {}) });
    }
    token = j.nextPageToken;
    if (!token) break;
  }
  const s = load();
  s.contacts = out.slice(0, 1000);
  s.fetched = new Date(birthdayHooks.now()).toISOString();
  s.imported = true;
  save(s);
  log('contact birthdays', out.length);
  return { ok: true, count: out.length, starred: out.filter((c) => c.starred).length };
}

export function birthdaySettings(patch = {}) {
  const s = load();
  for (const k of ['remind', 'everyone']) if (typeof patch[k] === 'boolean') s[k] = patch[k];
  if (patch.forget === true) Object.assign(s, { contacts: [], fetched: null, imported: false });
  save(s);
  return birthdayStatus();
}
export function birthdayStatus() {
  const s = load();
  return { remind: s.remind, everyone: s.everyone, contacts: s.contacts.length, starred: s.contacts.filter((c) => c.starred).length, fetched: s.fetched, canImport: contactsReady(), next: comingDays({ within: 60 }).slice(0, 6).map((d) => ({ who: d.who, what: d.what, days: d.days })) };
}

// ---------- his tool ----------
export const BIRTHDAY_TOOLS = new Set(['birthdays']);
export function birthdayDeclarations() {
  return [
    {
      name: 'birthdays',
      description: "When someone's birthday or anniversary is, or whose are coming up (from your map of her life and her Google Contacts, if she brought them in). To remember a new one, update your map of her life instead.",
      parametersJsonSchema: { type: 'object', properties: { name: { type: 'string', description: 'Whose (leave out for the coming ones)' } } },
    },
  ];
}
export function runBirthdayTool(name, args = {}) {
  if (name !== 'birthdays') return { ok: false, error: 'unknown' };
  const tz = config().timezone;
  const fmt = (d) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric' }).format(new Date(`2000-${d.slice(-5)}T12:00:00Z`));
  const all = peopleDays();
  const q = norm(args.name);
  if (q) {
    const hits = all.filter((d) => norm(d.who).includes(q) || q.includes(norm(d.who)) || norm(d.label).includes(q));
    if (!hits.length) return { ok: true, found: [], note: `You don't know that one${load().contacts.length ? '' : ' (her contacts are not brought in)'}. Ask her, and keep it in your map of her life.` };
    return { ok: true, found: hits.slice(0, 5).map((d) => ({ who: d.who, what: d.what, on: fmt(d.date), in_days: daysUntil(d.date.startsWith("--") ? d.date : `--${d.date.slice(5)}`, { tz, now: birthdayHooks.now() }) })) };
  }
  return { ok: true, coming: comingDays({ within: 45, all: true }).slice(0, 10).map((d) => ({ who: d.who, what: d.what, on: fmt(d.date), in_days: d.days, reminders: d.matters })) };
}

export function initBirthdays() {
  routine('birthdays', { at: '09:00', windowMin: 600, run: () => birthdayTick() });
  // Her contacts, again once a week (only once she brought them in).
  routine('contact-birthdays', {
    at: '04:20',
    everyDays: 7,
    enabled: () => !!load().imported && contactsReady(),
    run: () => importContacts().catch((e) => log('contact birthdays failed', e.status || '', clip(e.message, 120))),
  });
}

export const _test = { load, save, norm };
