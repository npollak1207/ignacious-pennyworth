// A connected picture of her life: the people in it, places, routines, goals and projects, important dates,
// what is on her mind, and what she is looking forward to. Distilled by the fast model from conversations
// (after each one), and nightly from memories, the diary, her calendar and her taste, into data/lifemap.json.
// Kept small and tidy: items are merged by name, each section is bounded, things that have passed fade out.
// She can correct it in the journal ("What he knows"): an item she edited is hers and the model never
// overwrites it, and an item she removed is never brought back.
import { config } from './config.js';
import { dataPath, readJSON, writeJSON, id as newId, clip, log, noEmoji } from './util.js';
import { quickText, spendToday } from './gemini.js';
import { similarity } from './lessons.js';
import { parts } from './clock.js';

const FILE = dataPath('lifemap.json');
const DAY = 86400_000;

export const SECTIONS = {
  people: { max: 40, label: 'People' },
  places: { max: 20, label: 'Places' },
  routines: { max: 15, label: 'Routines' },
  goals: { max: 15, label: 'Goals and projects' },
  dates: { max: 30, label: 'Important dates' },
  concerns: { max: 8, label: 'On her mind' },
  forward: { max: 12, label: 'Looking forward to' },
};
const NAMES = Object.keys(SECTIONS);
const DATE = /^(\d{4}-\d{2}-\d{2}|--\d{2}-\d{2})$/;

export function emptyMap() {
  const m = { updatedAt: null, cursor: null, removed: [] };
  for (const s of NAMES) m[s] = [];
  return m;
}

export function lifemap() {
  const raw = readJSON(FILE, null);
  const m = emptyMap();
  if (!raw || typeof raw !== 'object') return m;
  for (const s of NAMES) m[s] = Array.isArray(raw[s]) ? raw[s].filter((x) => x && typeof x.name === 'string') : [];
  m.updatedAt = raw.updatedAt || null;
  m.cursor = raw.cursor || null;
  m.removed = Array.isArray(raw.removed) ? raw.removed.slice(-80) : [];
  return m;
}

function save(m) {
  m.updatedAt = new Date().toISOString();
  writeJSON(FILE, m);
}

const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\b(my|her|the|a|an)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// Same person, place or thing? People and places by name (one name inside the other counts: "Emma" and
// "Emma Rivera"); everything else by name or by the words of name and note together.
export function sameItem(section, a, b) {
  const x = norm(a.name);
  const y = norm(b.name);
  if (!x || !y) return false;
  if (x === y) return true;
  if (section === 'people' || section === 'places') {
    const [short, long] = x.length <= y.length ? [x, y] : [y, x];
    return short.length >= 3 && ` ${long} `.includes(` ${short} `);
  }
  if (a.date && b.date && a.date === b.date && similarity(a.name, b.name) >= 0.34) return true;
  return similarity(a.name, b.name) >= 0.6 || similarity(`${a.name} ${a.note || ''}`, `${b.name} ${b.note || ''}`) >= 0.6;
}

function cleanFields(section, raw) {
  const o = {};
  const name = clip(noEmoji(String(raw?.name || '').replace(/\s+/g, ' ').trim()), 80);
  if (name.length < 2) return null;
  o.name = name;
  if (raw.note != null) o.note = clip(noEmoji(String(raw.note).replace(/\s+/g, ' ').trim()), 200);
  if (section === 'people' && raw.relation != null) o.relation = clip(noEmoji(String(raw.relation).trim()), 40);
  if (raw.date != null) {
    const d = String(raw.date).trim();
    if (DATE.test(d)) o.date = d;
    else if (!d) o.date = '';
  }
  return o;
}

// Applies a patch from the model: { upsert: [{ section, id?, name, note?, relation?, date? }], remove: [{ section, id }] }.
// Pure apart from new ids: returns { map, added, updated, removed }.
export function mergeLifemap(map, patch, { now = Date.now(), by = 'bear' } = {}) {
  const m = structuredClone(map);
  const at = new Date(now).toISOString();
  const out = { added: 0, updated: 0, removed: 0 };
  for (const raw of Array.isArray(patch?.upsert) ? patch.upsert.slice(0, 60) : []) {
    const section = String(raw?.section || '');
    if (!SECTIONS[section]) continue;
    const f = cleanFields(section, raw);
    if (!f) continue;
    const list = m[section];
    // The model names the item it means by id (ids are random, so a match is deliberate); otherwise by name.
    const hit = (raw.id && list.find((x) => x.id === raw.id)) || list.find((x) => sameItem(section, x, f));
    if (hit) {
      if (hit.by === 'her' && by !== 'her') {
        hit.lastMentioned = at; // she corrected it: only note that it came up again
        continue;
      }
      let changed = false;
      for (const k of ['name', 'note', 'relation', 'date']) {
        if (f[k] && f[k] !== hit[k]) {
          // A fuller name for the same person ("Emma Rivera") is kept; a shorter one ("Emma", "my Emma") never replaces it.
          if (k === 'name' && norm(f.name).length <= norm(hit.name).length) continue;
          hit[k] = f[k];
          changed = true;
        }
      }
      hit.lastMentioned = at;
      if (changed) {
        hit.updatedAt = at;
        if (by === 'her') hit.by = 'her';
        out.updated++;
      }
      continue;
    }
    // Something she took out stays out.
    if (by !== 'her' && m.removed.some((r) => r.section === section && sameItem(section, r, f))) continue;
    list.push({ id: newId('l'), ...f, by, createdAt: at, updatedAt: at, lastMentioned: at });
    out.added++;
  }
  for (const r of Array.isArray(patch?.remove) ? patch.remove.slice(0, 30) : []) {
    const section = String(r?.section || '');
    if (!SECTIONS[section]) continue;
    const i = m[section].findIndex((x) => x.id === r.id && x.by !== 'her');
    if (i >= 0) {
      m[section].splice(i, 1);
      out.removed++;
    }
  }
  tidy(m, { now });
  return { map: m, ...out };
}

// Past things fade (a trip that happened, a one-off date long gone, a worry not mentioned for weeks), and
// every section stays within its size: her own items first, then the most recently mentioned.
export function tidy(m, { now = Date.now() } = {}) {
  const tz = config().timezone;
  const todayStr = parts(new Date(now), tz).date;
  const daysSince = (iso) => (now - Date.parse(iso || 0)) / DAY;
  const before = (d, days) => d && /^\d{4}/.test(d) && Date.parse(`${d}T12:00:00Z`) < Date.parse(`${todayStr}T12:00:00Z`) - days * DAY;
  m.forward = m.forward.filter((x) => x.by === 'her' || !before(x.date, 2));
  m.dates = m.dates.filter((x) => x.by === 'her' || !before(x.date, 7));
  m.goals = m.goals.filter((x) => x.by === 'her' || !before(x.date, 14));
  m.concerns = m.concerns.filter((x) => x.by === 'her' || daysSince(x.lastMentioned || x.createdAt) < 45);
  for (const s of NAMES) {
    const max = SECTIONS[s].max;
    if (m[s].length <= max) continue;
    m[s] = m[s]
      .map((x, i) => ({ x, i }))
      .sort((a, b) => (b.x.by === 'her') - (a.x.by === 'her') || String(b.x.lastMentioned || '').localeCompare(String(a.x.lastMentioned || '')) || a.i - b.i)
      .slice(0, max)
      .sort((a, b) => a.i - b.i)
      .map(({ x }) => x);
  }
  return m;
}

// ---------- her corrections (the journal) ----------
export function addItem(section, fields, { now = Date.now() } = {}) {
  if (!SECTIONS[section]) return { ok: false, status: 400, error: 'No such section.' };
  const f = cleanFields(section, fields || {});
  if (!f) return { ok: false, status: 400, error: 'Write a name first.' };
  const m = lifemap();
  // Adding something back she removed earlier is her choice.
  m.removed = m.removed.filter((r) => !(r.section === section && sameItem(section, r, f)));
  const r = mergeLifemap(m, { upsert: [{ section, ...f }] }, { now, by: 'her' });
  save(r.map);
  return { ok: true, map: publicMap(r.map) };
}

export function editItem(section, itemId, fields, { now = Date.now() } = {}) {
  if (!SECTIONS[section]) return { ok: false, status: 400, error: 'No such section.' };
  const m = lifemap();
  const it = m[section].find((x) => x.id === itemId);
  if (!it) return { ok: false, status: 404, error: 'No such item.' };
  const f = cleanFields(section, { ...it, ...fields });
  if (!f) return { ok: false, status: 400, error: 'Write a name first.' };
  Object.assign(it, f, { by: 'her', updatedAt: new Date(now).toISOString() });
  save(m);
  return { ok: true, map: publicMap(m) };
}

export function removeItem(section, itemId) {
  if (!SECTIONS[section]) return { ok: false, status: 400, error: 'No such section.' };
  const m = lifemap();
  const it = m[section].find((x) => x.id === itemId);
  if (!it) return { ok: false, status: 404, error: 'No such item.' };
  m[section] = m[section].filter((x) => x.id !== itemId);
  m.removed = [...m.removed, { section, name: it.name, note: it.note || '', at: new Date().toISOString() }].slice(-80);
  save(m);
  return { ok: true, map: publicMap(m) };
}

export function publicMap(m = lifemap()) {
  return { updatedAt: m.updatedAt, sections: NAMES.map((s) => ({ id: s, label: SECTIONS[s].label, items: m[s].map(({ id, name, note, relation, date, by, lastMentioned }) => ({ id, name, note, relation, date, by, lastMentioned })) })) };
}

// ---------- reading it ----------
const fmtDate = (d, tz) => {
  if (!d) return '';
  if (d.startsWith('--')) return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(`2000${d.slice(1)}T12:00:00Z`));
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${d}T12:00:00Z`));
};

// Days from today to a date ("--MM-DD" repeats every year). null for no date.
export function daysUntil(d, { now = Date.now(), tz = config().timezone } = {}) {
  if (!d || !DATE.test(d)) return null;
  const today = parts(new Date(now), tz).date;
  const t0 = Date.parse(`${today}T12:00:00Z`);
  if (!d.startsWith('--')) return Math.round((Date.parse(`${d}T12:00:00Z`) - t0) / DAY);
  const y = +today.slice(0, 4);
  let t = Date.parse(`${y}${d.slice(1)}T12:00:00Z`);
  if (t < t0) t = Date.parse(`${y + 1}${d.slice(1)}T12:00:00Z`);
  return Math.round((t - t0) / DAY);
}

const inDays = (n) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : n < 0 ? `${-n} days ago` : `in ${n} days`);

function line(section, x, tz, now) {
  const n = daysUntil(x.date, { now, tz });
  const when = x.date ? ` (${fmtDate(x.date, tz)}${n != null ? `, ${inDays(n)}` : ''})` : '';
  const rel = x.relation ? `, ${x.relation}` : '';
  return `${x.name}${rel}${when}${x.note ? `: ${x.note}` : ''}`;
}

// The whole map as compact lines (for the deep thinker, the nightly reflection, the model updating it).
export function lifemapBrief({ now = Date.now(), withIds = false, max = 120 } = {}) {
  const m = lifemap();
  const tz = config().timezone;
  const out = [];
  for (const s of NAMES) {
    if (!m[s].length) continue;
    out.push(`${SECTIONS[s].label}:`);
    for (const x of m[s]) out.push(`- ${withIds ? `[${x.id}] ` : ''}${line(s, x, tz, now)}${x.by === 'her' && withIds ? ' (she wrote this)' : ''}`);
  }
  return out.slice(0, max).join('\n');
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

// What matters right now, for the start of a conversation: dates and plans coming up soon, what is on her
// mind, goals in progress, routines for today, and the people she just mentioned (or mentions in `text`).
export function highlights({ text = '', now = Date.now(), max = 9 } = {}) {
  const m = lifemap();
  const tz = config().timezone;
  const p = parts(new Date(now), tz);
  const out = [];
  const soon = [...m.dates, ...m.forward]
    .map((x) => ({ x, n: daysUntil(x.date, { now, tz }) }))
    .filter(({ n }) => n != null && n >= 0 && n <= 14)
    .sort((a, b) => a.n - b.n);
  for (const { x } of soon.slice(0, 4)) out.push(`Coming up: ${line('dates', x, tz, now)}`);
  for (const x of m.concerns.slice(-3)) out.push(`On her mind: ${line('concerns', x, tz, now)}`);
  const later = m.forward.filter((x) => !soon.some((s) => s.x === x)).slice(0, 2);
  for (const x of later) out.push(`Looking forward to: ${line('forward', x, tz, now)}`);
  for (const x of m.goals.slice(-3)) out.push(`Goal: ${line('goals', x, tz, now)}`);
  const wd = WEEKDAYS[p.dow];
  const weekend = p.dow === 0 || p.dow === 6;
  for (const x of m.routines) {
    const t = `${x.name} ${x.note || ''}`.toLowerCase();
    if (t.includes(wd) || t.includes(wd.slice(0, 3) + ' ') || /\b(daily|every day|each day|every morning|every evening|nightly)\b/.test(t) || (weekend ? /\bweekends?\b/.test(t) : /\bweekdays?\b/.test(t))) out.push(`Routine today: ${line('routines', x, tz, now)}`);
  }
  // The people she just named (the nightly update touches everyone, so "recently mentioned" says little).
  const words = ` ${norm(text)} `;
  for (const x of m.people) {
    const first = norm(x.name).split(' ')[0];
    if (first.length >= 3 && words.includes(` ${first} `)) out.push(`Person: ${line('people', x, tz, now)}`);
  }
  return [...new Set(out)].slice(0, max).map((l) => clip(l, 220));
}

// ---------- updating it with the fast model ----------
let chain = Promise.resolve();
const serial = (fn) => {
  const p = chain.then(fn, fn);
  chain = p.catch(() => {});
  return p;
};

// Swappable in tests: asks the model for a patch.
export const distiller = {
  async patch({ prompt }) {
    const raw = await quickText({ kind: 'lifemap', json: true, maxOutputTokens: 6000, prompt });
    return JSON.parse(String(raw || '{}').replace(/^```(?:json)?\s*|\s*```$/g, '').trim());
  },
};

// After a conversation (the new turns since the last look) or nightly (also memories, diary, calendar, taste).
export async function updateLifemap({ nightly = false, now = Date.now(), material = null } = {}) {
  return serial(async () => {
    const { history, coreFacts, diary } = await import('./memory.js');
    const c = config();
    const m = lifemap();
    const h = history();
    const fresh = h.filter((t) => !m.cursor || t.at > m.cursor);
    const hers = fresh.filter((t) => t.role === 'user').map((t) => t.text).join(' ');
    const cursor = h.at(-1)?.at || m.cursor;
    if (!material && !nightly && hers.replace(/\s+/g, '').length < 30) return { skipped: true };
    if (spendToday().sleepy) return { skipped: true };
    const tz = c.timezone;
    const nowText = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(now));
    const parts_ = [];
    if (fresh.length) parts_.push(`New conversation:\n${fresh.slice(-60).map((t) => `${t.role === 'user' ? c.herName : 'Bear'} (${t.at.slice(0, 10)}): ${clip(t.text, 400)}`).join('\n')}`);
    if (nightly) {
      parts_.push(`What he remembers about her:\n${coreFacts(70).map((f) => `- ${f.text}`).join('\n') || '- nothing yet'}`);
      const d = diary().slice(-3);
      if (d.length) parts_.push(`His recent diary:\n${d.map((x) => `- ${x.at.slice(0, 10)}: ${clip(x.text, 300)}`).join('\n')}`);
      try {
        const { calendarEvents } = await import('./calendar.js');
        const ev = calendarEvents().filter((e) => Date.parse(e.end) >= now).slice(0, 40);
        if (ev.length) parts_.push(`Her calendar (next three weeks):\n${ev.map((e) => `- ${e.allDay ? e.date : parts(new Date(e.start), tz).date}: ${clip(e.title, 80)}`).join('\n')}`);
      } catch {}
      try {
        const { tasteBrief } = await import('./taste.js');
        const t = tasteBrief('Her taste in the things he makes');
        if (t) parts_.push(t);
      } catch {}
    }
    if (material) parts_.push(material);
    if (!parts_.length) return { skipped: true };
    const removed = m.removed.slice(-20).map((r) => `- (${r.section}) ${r.name}`).join('\n');
    const prompt = `You keep ${c.bearName}'s map of ${c.herName}'s life: a small, tidy, structured picture he uses to be a thoughtful friend. Today is ${nowText} (${tz}).
Sections: people (name, relation to her, a short note), places (that matter to her: home, work, her favourite cafe), routines (regular things: "Runs Tuesday and Thursday mornings"), goals (goals and projects she is working on, with a date if there is a deadline), dates (important dates: birthdays as --MM-DD, anniversaries, appointments as YYYY-MM-DD), concerns (what is on her mind or worrying her now), forward (things she is looking forward to, with a date if known).

The map now (ids in brackets):
${lifemapBrief({ now, withIds: true }) || '(empty)'}
${removed ? `\nShe removed these on purpose; never add them back:\n${removed}\n` : ''}
${parts_.join('\n\n')}

Update the map from this. Add what is new and lasting, improve items (same id) when something changed or became clearer, and remove items that are over or no longer true (a worry that was resolved, a plan that happened or was cancelled). Keep notes short (under 20 words), facts only, third person, no emoji; a person's note does not repeat their relation. Use dates as YYYY-MM-DD (or --MM-DD for yearly) and work them out from today's date. Only include what the material supports; small talk adds nothing. Change nothing marked "(she wrote this)".
Answer with JSON only: {"upsert": [{"section": "...", "id": "existing id or empty", "name": "...", "relation": "people only", "note": "...", "date": "..."}], "remove": [{"section": "...", "id": "..."}]}`;
    let patch;
    try {
      patch = await distiller.patch({ prompt });
    } catch (e) {
      log('life map update failed', clip(e.message, 120));
      return { error: e.message };
    }
    const cur = lifemap(); // she may have edited it meanwhile
    const r = mergeLifemap(cur, patch, { now });
    r.map.cursor = cursor;
    save(r.map);
    if (r.added || r.updated || r.removed) log('life map', `+${r.added} ~${r.updated} -${r.removed}`);
    return { added: r.added, updated: r.updated, removed: r.removed };
  });
}
