// Her calendar. With her Google account connected (google.js) it is read from Google Calendar directly (and
// add_to_calendar can put events in it); otherwise she pastes the calendar's secret iCal address in Settings (Google Calendar:
// Settings > her calendar > Integrate calendar > "Secret address in iCal format"); no sign-in, no OAuth.
// It is fetched every 15 minutes and parsed properly (time zones, all-day events, repeating events with
// their exceptions and cancellations). Only events from 2 days ago to 3 weeks ahead are kept.
//
// The address is a secret: it lives in data/config.json, is never logged, and the app only ever sees a
// masked version. The events themselves stay in data/calendar.json on this computer.
//
// He uses it for: one line about today in his persona, a calendar tool ("what's on Thursday?"), the morning
// hello, a heads-up before events (a scheduled moment, default 30 minutes before), and a thoughtful
// "how did it go?" after events that look meaningful (an interview, a doctor visit, a date, an exam; never
// routine meetings), judged from the title by the fast model, at most two a day.
import ICAL from 'ical.js';
import { config, setCalendar } from './config.js';
import { dataPath, readJSON, writeJSON, log, clip } from './util.js';
import { parts, zonedToDate } from './clock.js';
import { ai, record, assertBudget, textOf, spendToday } from './gemini.js';
import { scheduleMoment, cancelMoment, upcomingMoments, setChannel } from './moments.js';
import { validTimezone } from './config.js';
import { gcalReady, listCalendarEvents } from './google.js';

const FILE = dataPath('calendar.json');
const EVERY_MS = 15 * 60_000;
const PAST_DAYS = 2;
const AHEAD_DAYS = 21;
const MAX_BYTES = 15 * 1024 * 1024;
const DAY = 86400_000;
const HEADS_UP_CHOICES = [5, 10, 15, 20, 30, 45, 60, 90, 120];
const FOLLOW_UPS_PER_DAY = 2;

let st = null;
let timer = null;
let fetching = null;
let broadcast = () => {};

function load() {
  if (!st) st = readJSON(FILE, { events: [], fetchedAt: null, error: null, plans: { headsUps: {}, followUps: {} }, judged: {} });
  st.plans ||= { headsUps: {}, followUps: {} };
  st.plans.headsUps ||= {};
  st.plans.followUps ||= {};
  st.judged ||= {};
  return st;
}
function save() {
  writeJSON(FILE, st);
}

const cal = () => config().calendar || {};
// A calendar to read: her iCal address, or her Google account.
const hasCal = (c = cal()) => !!c.url || gcalReady();

// ---------- the address ----------
// webcal:// links become https://. Plain http is only accepted for this computer (for testing a local file).
export function normalizeUrl(raw) {
  let s = String(raw ?? '').trim();
  if (!s || s.length > 2000) return null;
  s = s.replace(/^webcals?:\/\//i, 'https://');
  let u;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.username || u.password) return null;
  if (u.protocol === 'https:') return u.href;
  if (u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) return u.href;
  return null;
}

// "calendar.google.com/••••/basic.ics": enough to recognise it, nothing that would let anyone read it.
export function maskUrl(raw) {
  try {
    const u = new URL(raw);
    const last = u.pathname.split('/').filter(Boolean).pop() || '';
    return `${u.host}/••••${last ? `/${clip(last.replace(/^private-[^/]*$/i, '••••'), 24)}` : ''}`;
  } catch {
    return '••••';
  }
}

// ---------- parsing ----------
const pad = (n) => String(n).padStart(2, '0');
const wallOf = (t) => `${t.year}-${pad(t.month)}-${pad(t.day)}T${pad(t.hour)}:${pad(t.minute)}`;
const dateOf = (t) => `${t.year}-${pad(t.month)}-${pad(t.day)}`;

// An ICAL.Time (with the TZID its property carried) -> a JS Date. IANA zones go through the computer's own
// time-zone database (so daylight-saving rules are always current); other zones use the file's VTIMEZONE;
// times without a zone ("floating") are in her time zone.
function toDate(t, tzid, herTz) {
  if (!t) return null;
  if (t.zone?.tzid === 'UTC' || t.zone === ICAL.Timezone.utcTimezone) {
    return new Date(Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second));
  }
  const zone = t.zone && t.zone.tzid && t.zone.tzid !== 'floating' ? t.zone.tzid : tzid;
  if (zone && validTimezone(zone)) return zonedToDate(wallOf(t), zone);
  if (t.zone && t.zone.tzid && t.zone.tzid !== 'floating') return t.toJSDate();
  return zonedToDate(wallOf(t), herTz);
}

function tzidOf(comp, name) {
  const p = comp?.getFirstProperty(name);
  const v = p?.getParameter('tzid');
  return typeof v === 'string' ? v.replace(/^\/+/, '') : null;
}

function cleanText(s, n) {
  return clip(String(s ?? '').replace(/\s+/g, ' ').trim(), n);
}

// Parses iCal text into the occurrences between `from` and `to` (Dates), sorted by start.
// Each: { key, title, location, allDay, start (ISO), end (ISO), date ('YYYY-MM-DD', all-day only),
// endDate (exclusive, all-day only), recurring }.
// Google Calendar's events in the same shape parseIcs gives (cancelled ones left out).
export const calendarHooks = { googleRead: (range) => listCalendarEvents(range) };
const googleRead = (range) => calendarHooks.googleRead(range);
export function googleToEvents(items = [], tz = tzNow()) {
  const herTz = validTimezone(tz) ? tz : 'UTC';
  const out = [];
  for (const e of items) {
    if (!e || e.status === 'cancelled' || !e.start) continue;
    const allDay = !!e.start.date;
    let start;
    let end;
    let date;
    let endDate;
    if (allDay) {
      date = e.start.date;
      endDate = e.end?.date && e.end.date > date ? e.end.date : addDays(date, 1);
      start = zonedToDate(`${date}T00:00`, herTz);
      end = zonedToDate(`${endDate}T00:00`, herTz);
    } else {
      start = new Date(e.start.dateTime);
      end = e.end?.dateTime ? new Date(e.end.dateTime) : start;
    }
    if (Number.isNaN(+start)) continue;
    if (Number.isNaN(+end) || +end < +start) end = start;
    const location = cleanText(e.location, 120);
    out.push({ key: String(e.id || ''), title: cleanText(e.summary, 140) || '(no title)', ...(location ? { location } : {}), allDay, start: start.toISOString(), end: end.toISOString(), ...(allDay ? { date, endDate } : {}), recurring: !!e.recurringEventId });
  }
  return out;
}

export function parseIcs(text, { from, to, tz }) {
  const herTz = validTimezone(tz) ? tz : 'UTC';
  const fromMs = +from;
  const toMs = +to;
  let root;
  try {
    root = new ICAL.Component(ICAL.parse(String(text)));
  } catch (e) {
    throw new Error('That is not an iCal calendar');
  }
  if (root.name !== 'vcalendar') throw new Error('That is not an iCal calendar');
  for (const vtz of root.getAllSubcomponents('vtimezone')) {
    try {
      const tzid = vtz.getFirstPropertyValue('tzid');
      if (tzid && !ICAL.TimezoneService.has(tzid)) ICAL.TimezoneService.register(vtz);
    } catch {}
  }
  const byUid = new Map();
  for (const ve of root.getAllSubcomponents('vevent')) {
    const uid = String(ve.getFirstPropertyValue('uid') || `nouid-${byUid.size}`);
    const g = byUid.get(uid) || { master: null, exceptions: [] };
    if (ve.hasProperty('recurrence-id')) g.exceptions.push(ve);
    else if (!g.master) g.master = ve;
    byUid.set(uid, g);
  }
  const out = [];
  const add = (uid, item, startT, endT, recurrenceId) => {
    if (!startT) return;
    const status = String(item.getFirstPropertyValue('status') || '').toUpperCase();
    if (status === 'CANCELLED') return;
    const allDay = !!startT.isDate;
    const title = cleanText(item.getFirstPropertyValue('summary'), 140) || '(no title)';
    const location = cleanText(item.getFirstPropertyValue('location'), 120);
    let start;
    let end;
    let date;
    let endDate;
    if (allDay) {
      date = dateOf(startT);
      endDate = endT && endT.isDate && dateOf(endT) > date ? dateOf(endT) : addDays(date, 1);
      start = zonedToDate(`${date}T00:00`, herTz);
      end = zonedToDate(`${endDate}T00:00`, herTz);
    } else {
      start = toDate(startT, tzidOf(item, 'dtstart'), herTz);
      end = endT ? toDate(endT, tzidOf(item, 'dtend') || tzidOf(item, 'dtstart'), herTz) : start;
    }
    if (!start || Number.isNaN(+start)) return;
    if (!end || Number.isNaN(+end) || +end < +start) end = start;
    // Inside the window: anything that overlaps it.
    if (+start > toMs || Math.max(+end, +start + 1) < fromMs) return;
    out.push({
      key: recurrenceId ? `${uid}|${recurrenceId}` : uid,
      title,
      ...(location ? { location } : {}),
      allDay,
      start: start.toISOString(),
      end: end.toISOString(),
      ...(allDay ? { date, endDate } : {}),
      recurring: !!recurrenceId,
    });
  };
  for (const [uid, g] of byUid) {
    if (!g.master) {
      // A changed instance whose series isn't in the file: show it as it is.
      for (const ex of g.exceptions) {
        try {
          const e = new ICAL.Event(ex);
          add(uid, ex, e.startDate, e.endDate, e.recurrenceId?.toString());
        } catch {}
      }
      continue;
    }
    let ev;
    try {
      ev = new ICAL.Event(g.master, { strictExceptions: false });
      for (const ex of g.exceptions) ev.relateException(ex);
    } catch {
      continue;
    }
    if (String(g.master.getFirstPropertyValue('status') || '').toUpperCase() === 'CANCELLED') continue;
    if (!ev.isRecurring()) {
      add(uid, g.master, ev.startDate, ev.endDate, null);
      continue;
    }
    // Repeating: walk the series (EXDATEs are skipped by the iterator; changed or cancelled instances come
    // from their own VEVENT). Stops past the window; a hard cap guards against runaway rules.
    let it;
    try {
      it = ev.iterator();
    } catch {
      continue;
    }
    // Occurrences long before the window are skipped cheaply (an occurrence's floating time is within a
    // day of its real time), unless it was changed by an exception.
    const changed = new Set(g.exceptions.map((x) => x.getFirstPropertyValue('recurrence-id')?.toString()).filter(Boolean));
    const spanMs = Math.max(0, (ev.duration?.toSeconds?.() || 0) * 1000);
    for (let i = 0, t; i < 50_000 && (t = it.next()); i++) {
      const rough = t.toUnixTime() * 1000;
      if (rough > toMs + 2 * DAY) break;
      if (rough + spanMs + 2 * DAY < fromMs && !changed.has(t.toString())) continue;
      let d;
      try {
        d = ev.getOccurrenceDetails(t);
      } catch {
        continue;
      }
      add(uid, d.item?.component || g.master, d.startDate, d.endDate, d.recurrenceId?.toString() || t.toString());
    }
  }
  out.sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
  return out;
}

// ---------- fetching ----------
export function initCalendar({ broadcast: b } = {}) {
  broadcast = b || broadcast;
  load();
  // Gives the morning hello and other proactive lines today's plans (moments.js asks through this channel).
  setChannel('calendarToday', () => (cal().morning === false ? '' : calendarLine()));
  clearInterval(timer);
  timer = setInterval(() => refreshCalendar().catch(() => {}), EVERY_MS);
  timer.unref?.();
  setTimeout(() => refreshCalendar().catch(() => {}), 4000).unref?.();
}

async function readCapped(res) {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BYTES) {
      reader.cancel().catch(() => {});
      throw Object.assign(new Error('The calendar is too big'), { quiet: true });
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// Fetches and parses now. Returns the status. Never throws; never logs the address.
export async function refreshCalendar({ now = Date.now() } = {}) {
  load();
  const url = cal().url;
  const google = !url && gcalReady();
  if (!url && !google) {
    if (st.events.length || st.error || st.fetchedAt) {
      st.events = [];
      st.error = null;
      st.fetchedAt = null;
      st.hash = null;
    }
    plan({ now });
    save();
    return calendarStatus();
  }
  if (fetching) return fetching;
  fetching = (async () => {
    try {
      const tz = config().timezone;
      let events;
      if (google) {
        events = googleToEvents(await googleRead({ from: new Date(now - PAST_DAYS * DAY), to: new Date(now + AHEAD_DAYS * DAY) }).catch((e) => {
          throw Object.assign(new Error(e.notConnected ? 'Her Google account needs connecting again.' : 'Google Calendar could not be reached.'), { quiet: true });
        }), tz);
      } else {
        const res = await fetch(url, { signal: AbortSignal.timeout(20_000), redirect: 'follow', headers: { accept: 'text/calendar, text/plain;q=0.8, */*;q=0.5' } });
        if (!res.ok) throw Object.assign(new Error(res.status === 404 || res.status === 403 || res.status === 401 ? `The calendar address was refused (HTTP ${res.status}). It may have been reset.` : `The calendar service answered HTTP ${res.status}.`), { quiet: true });
        const text = await readCapped(res);
        if (!/BEGIN:VCALENDAR/i.test(text.slice(0, 4096))) throw Object.assign(new Error('That address does not return an iCal calendar.'), { quiet: true });
        events = parseIcs(text, { from: new Date(now - PAST_DAYS * DAY), to: new Date(now + AHEAD_DAYS * DAY), tz });
      }
      if (cal().url !== url) return calendarStatus(); // changed meanwhile
      const was = st.error;
      st.events = events;
      st.fetchedAt = new Date(now).toISOString();
      st.error = null;
      if (was) log('calendar is back');
      plan({ now });
      save();
      broadcast('calendar', calendarStatus());
      followUps({ now }).catch((e) => log('calendar follow-ups failed', clip(e.message, 120)));
    } catch (e) {
      // e.message never contains the address: network errors are reported generically.
      const msg = e.quiet ? e.message : e.name === 'TimeoutError' ? 'The calendar did not answer in time.' : e.message === 'That is not an iCal calendar' ? 'That address does not return an iCal calendar.' : 'The calendar could not be reached.';
      if (st.error !== msg) log('calendar unavailable:', msg);
      st.error = msg;
      save();
    }
    return calendarStatus();
  })().finally(() => {
    fetching = null;
  });
  return fetching;
}

// Settings: { url } connects ("" disconnects); the switches change how he uses it.
export async function setCalendarSettings(patch = {}) {
  const out = {};
  if ('url' in patch) {
    const raw = String(patch.url ?? '').trim();
    if (!raw) {
      setCalendar({ url: '' });
      load();
      st.events = [];
      st.error = null;
      st.fetchedAt = null;
      plan({});
      save();
      await followUps({}).catch(() => {});
      return { ok: true, status: calendarStatus() };
    }
    const url = normalizeUrl(raw);
    if (!url) return { ok: false, status: 400, error: 'Paste the calendar’s secret address: it starts with https:// and usually ends in .ics.' };
    setCalendar({ url });
    load();
    st.events = [];
    st.error = null;
    st.fetchedAt = null;
    save();
    const s = await Promise.race([refreshCalendar(), new Promise((r) => setTimeout(() => r(null), 12_000))]);
    out.checked = !!s;
  }
  const keep = {};
  for (const k of ['headsUps', 'followUps', 'morning']) if (typeof patch[k] === 'boolean') keep[k] = patch[k];
  if (HEADS_UP_CHOICES.includes(+patch.headsUpMin)) keep.headsUpMin = +patch.headsUpMin;
  if (Object.keys(keep).length) {
    setCalendar(keep);
    plan({});
    save();
    if (keep.followUps === false) await followUps({}).catch(() => {});
  }
  return { ok: true, ...out, status: calendarStatus() };
}

export function calendarStatus() {
  load();
  const c = cal();
  const now = Date.now();
  return {
    connected: !!c.url || gcalReady(),
    google: !c.url && gcalReady(),
    address: c.url ? maskUrl(c.url) : null,
    fetchedAt: st.fetchedAt,
    error: c.url || gcalReady() ? st.error : null,
    upcoming: st.events.filter((e) => Date.parse(e.end) >= now).length,
    today: c.url || gcalReady() ? eventsOn(localDate(now)).map(brief) : [],
    headsUps: c.headsUps !== false,
    headsUpMin: HEADS_UP_CHOICES.includes(+c.headsUpMin) ? +c.headsUpMin : 30,
    followUps: c.followUps !== false,
    morning: c.morning !== false,
    choices: HEADS_UP_CHOICES,
  };
}

// ---------- reading it ----------
const tzNow = () => config().timezone;
const localDate = (ms, tz = tzNow()) => parts(new Date(ms), tz).date;

function timeOf(iso, tz = tzNow()) {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
}
function dayOf(dateStr) {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${dateStr}T12:00:00Z`));
}
function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Events that touch a local day (all-day events count on every day they cover).
export function eventsOn(dateStr, list = load().events, tz = tzNow()) {
  const dayStart = zonedToDate(`${dateStr}T00:00`, tz);
  const dayEnd = zonedToDate(`${addDays(dateStr, 1)}T00:00`, tz);
  return list.filter((e) => (e.allDay ? e.date <= dateStr && dateStr < e.endDate : Date.parse(e.start) < +dayEnd && Math.max(Date.parse(e.end), Date.parse(e.start) + 1) > +dayStart));
}

// Timed events that start between two moments (ms), soonest first (for time-to-leave, location.js).
export function upcomingEvents(from, to) {
  return load()
    .events.filter((e) => !e.allDay && Date.parse(e.start) >= from && Date.parse(e.start) < to)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

function brief(e) {
  const tz = tzNow();
  return {
    title: e.title,
    ...(e.location ? { location: e.location } : {}),
    when: e.allDay ? (e.endDate > addDays(e.date, 1) ? `${dayOf(e.date)} to ${dayOf(addDays(e.endDate, -1))} (all day)` : `${dayOf(e.date)} (all day)`) : `${dayOf(localDate(Date.parse(e.start), tz))}, ${timeOf(e.start, tz)} to ${timeOf(e.end, tz)}`,
  };
}

// One short line for his persona: today, and what's next if today is clear.
export function calendarLine(now = Date.now()) {
  const c = cal();
  load();
  if (!hasCal(c) || !st.fetchedAt) return '';
  const today = localDate(now);
  const ev = eventsOn(today).filter((e) => e.allDay || Date.parse(e.end) > now - 3 * 3600_000);
  const fmt = (e) => (e.allDay ? `${e.title} (all day)` : `${timeOf(e.start)} ${e.title}`);
  if (ev.length) {
    const shown = ev.slice(0, 5).map((e) => clip(fmt(e), 70)).join('; ');
    return `Her calendar today: ${shown}${ev.length > 5 ? `; and ${ev.length - 5} more` : ''}. Use the calendar tool for other days; mention plans only when it helps.`;
  }
  const next = st.events.find((e) => Date.parse(e.start) > now);
  return `Her calendar is clear today${next ? `; next up: ${clip(next.title, 60)} on ${dayOf(next.allDay ? next.date : localDate(Date.parse(next.start)))}` : ''}.`;
}

// The calendar tool. day: "today", "tomorrow" or YYYY-MM-DD; range: "day" or "week"; search: words in titles.
export function calendarTool({ day, range, search } = {}, now = Date.now()) {
  const c = cal();
  if (!hasCal(c)) return { ok: false, error: 'Her calendar is not connected. She can add it in Settings.' };
  load();
  if (!st.fetchedAt) return { ok: false, error: st.error || 'The calendar has not been read yet; try again in a minute.' };
  const today = localDate(now);
  if (search && String(search).trim()) {
    const words = String(search).toLowerCase().split(/\s+/).filter((w) => w.length > 1);
    const hits = st.events.filter((e) => words.every((w) => `${e.title} ${e.location || ''}`.toLowerCase().includes(w)));
    const future = hits.filter((e) => Date.parse(e.end) >= now);
    const list = (future.length ? future : hits.slice(-3)).slice(0, 8).map(brief);
    return { ok: true, today, matches: list, note: list.length ? undefined : `Nothing called "${clip(search, 40)}" between two days ago and three weeks from now.` };
  }
  let start = today;
  const d = String(day || 'today').trim().toLowerCase();
  if (d === 'tomorrow') start = addDays(today, 1);
  else if (d === 'yesterday') start = addDays(today, -1);
  else if (/^\d{4}-\d{2}-\d{2}$/.test(d)) start = d;
  const days = range === 'week' ? 7 : 1;
  const out = [];
  for (let i = 0; i < days; i++) {
    const ds = addDays(start, i);
    out.push({ day: dayOf(ds), events: eventsOn(ds).map(brief) });
  }
  return { ok: true, today, days: out, note: 'Times are her local time. The calendar covers two days ago to three weeks ahead.' };
}

// ---------- heads-ups and follow-ups (scheduled moments) ----------
// "How did it go?" moments (from the calendar or from her conversations) already planned or said on a local day.
export function autoFollowUpsOn(day, tz = tzNow()) {
  return readJSON(dataPath('moments.json'), []).filter((m) => (m.by === 'calendar-followup' || m.by === 'follow-up') && m.status !== 'cancelled' && localDate(Date.parse(m.at), tz) === day).length;
}

const localWall = (ms, tz = tzNow()) => {
  const p = parts(new Date(ms), tz);
  return `${p.date}T${pad(p.hh)}:${pad(p.mm)}`;
};

// Keeps one heads-up moment per timed event in the next 36 hours, moved or cancelled with the event.
export function plan({ now = Date.now() } = {}) {
  load();
  const c = cal();
  const lead = (HEADS_UP_CHOICES.includes(+c.headsUpMin) ? +c.headsUpMin : 30) * 60_000;
  const on = hasCal(c) && c.headsUps !== false;
  const want = new Map();
  if (on) {
    for (const e of st.events) {
      if (e.allDay) continue;
      const at = Date.parse(e.start) - lead;
      if (at <= now + 60_000 || at > now + 36 * 3600_000) continue;
      want.set(e.key, { e, at });
    }
  }
  const hu = st.plans.headsUps;
  const waiting = new Set(upcomingMoments().map((m) => m.id));
  for (const [key, p] of Object.entries(hu)) {
    const w = want.get(key);
    const live = !!p.momentId && waiting.has(p.momentId);
    if (w && Date.parse(p.at) === w.at && p.title === w.e.title) {
      // Still right. If she cancelled this heads-up herself, it is not made again.
      if (!live) p.dismissed = true;
      continue;
    }
    // The event moved, was renamed or removed, or heads-ups are off: the old moment goes.
    if (live) cancelMoment(p.momentId);
    delete hu[key];
  }
  for (const [key, { e, at }] of want) {
    if (hu[key]) continue;
    const mins = Math.round(lead / 60_000);
    const text = `Just a heads-up: ${e.title} starts in ${mins >= 60 && mins % 60 === 0 ? `${mins / 60} hour${mins > 60 ? 's' : ''}` : `${mins} minutes`}, at ${timeOf(e.start)}${e.location ? ` (${clip(e.location, 60)})` : ''}.`;
    const r = scheduleMoment({ when: localWall(at), text, kind: 'reminder', by: 'calendar' });
    hu[key] = { momentId: r.ok ? r.id : null, at: new Date(at).toISOString(), title: e.title, start: e.start };
  }
}

// Swappable in tests: decides which event titles deserve a "how did it go?".
export const judge = {
  async titles(items) {
    assertBudget();
    const c = config();
    const model = c.models.fast;
    const prompt = `${c.herName} has these things in her calendar:\n${items.map((e, i) => `${i + 1}. ${e.title}${e.allDay ? ' (all day)' : ''}`).join('\n')}

For each one, decide whether a caring friend would later ask her how it went. Yes for meaningful personal things: a job interview, a doctor, dentist or hospital visit, a test or exam, a date, a presentation or performance, a big appointment, a trip, a hard conversation, a celebration. No for routine or work-process things (standups, syncs, 1:1s, focus time, recurring classes, lunch, commutes, gym), reminders, holidays, other people's birthdays, and anything unclear.
For a yes, write the question he will ask afterwards, warm and short (one sentence, no emoji), e.g. "How did the interview go? I've been thinking about you."
Reply with JSON only: {"items": [{"n": 1, "ask": true, "question": "..."}, ...]}`;
    const resp = await ai.models.generateContent({
      model,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: { maxOutputTokens: 800, responseMimeType: 'application/json', thinkingConfig: { thinkingBudget: 0 } },
    });
    record('calendar', model, resp.usageMetadata);
    const j = JSON.parse(textOf(resp) || '{}');
    return (Array.isArray(j.items) ? j.items : []).map((x) => ({ n: +x.n, ask: x.ask === true, question: typeof x.question === 'string' ? x.question : '' }));
  },
};

const titleKey = (t) => String(t).toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 140);
const sigWords = (s) => new Set(String(s).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3 && !['with', 'about', 'from', 'your', 'that', 'this', 'have', 'been', 'what', 'going', 'went', 'thinking'].includes(w)));

// When to ask: about an hour after it ends, within waking hours (not before 08:00; after 21:00 it waits
// for the next morning).
export function followUpTime(endMs, tz = tzNow()) {
  let at = endMs + 75 * 60_000;
  const p = parts(new Date(at), tz);
  if (p.hh < 8) at = +zonedToDate(`${p.date}T08:00`, tz);
  else if (p.hh >= 21) at = +zonedToDate(`${addDays(p.date, 1)}T09:30`, tz);
  return at;
}

// Plans "how did it go?" moments for meaningful one-off events ending soon. At most two a day, never one
// that already exists (from her conversations, or planned by hand).
export async function followUps({ now = Date.now() } = {}) {
  load();
  const c = cal();
  const fu = st.plans.followUps;
  // A planned "how did it go?" goes when its event is removed or moved (it is planned again if it moved),
  // or when follow-ups are switched off.
  const byKey = new Map(st.events.map((e) => [e.key, e]));
  const pending = new Set(upcomingMoments().map((m) => m.id));
  let pruned = false;
  for (const [k, v] of Object.entries(fu)) {
    if (!v.momentId || !pending.has(v.momentId)) continue;
    const e = byKey.get(k);
    if (!hasCal(c) || c.followUps === false || !e || e.end !== v.end) {
      cancelMoment(v.momentId);
      delete fu[k];
      pruned = true;
    }
  }
  if (pruned) save();
  if (!hasCal(c) || c.followUps === false || spendToday().sleepy) return { planned: 0 };
  const soon = st.events.filter((e) => !e.recurring && !fu[e.key] && Date.parse(e.end) > now - 6 * 3600_000 && Date.parse(e.end) < now + 36 * 3600_000);
  const unknown = [...new Map(soon.filter((e) => !st.judged[titleKey(e.title)]).map((e) => [titleKey(e.title), e])).values()].slice(0, 20);
  if (unknown.length) {
    const verdicts = await judge.titles(unknown);
    unknown.forEach((e, i) => {
      const v = verdicts.find((x) => x.n === i + 1);
      st.judged[titleKey(e.title)] = { ask: !!v?.ask && !!v.question.trim(), question: clip(v?.question?.trim() || '', 300), at: new Date(now).toISOString() };
    });
    // Keep the memo of judged titles small.
    const keys = Object.keys(st.judged);
    if (keys.length > 400) for (const k of keys.slice(0, keys.length - 400)) delete st.judged[k];
  }
  let planned = 0;
  const upcoming = upcomingMoments();
  for (const e of soon) {
    const j = st.judged[titleKey(e.title)];
    if (!j?.ask) {
      fu[e.key] = { skip: true, end: e.end };
      continue;
    }
    const end = e.allDay ? +zonedToDate(`${e.date}T17:15`, tzNow()) : Date.parse(e.end);
    const at = followUpTime(end);
    if (at < now + 60_000) {
      fu[e.key] = { skip: true, end: e.end, late: true };
      continue;
    }
    const day = localDate(at);
    const sameDay = autoFollowUpsOn(day);
    if (sameDay >= FOLLOW_UPS_PER_DAY) continue; // try again next refresh, in case one is cancelled
    // Already planned (she mentioned it in a chat, or asked for a reminder)? Then leave it.
    const words = sigWords(e.title);
    const dupe = upcoming.find((m) => m.by !== 'calendar' && Math.abs(Date.parse(m.at) - at) < 18 * 3600_000 && [...sigWords(m.text)].some((w) => words.has(w)));
    if (dupe) {
      fu[e.key] = { skip: true, end: e.end, existing: dupe.id };
      continue;
    }
    const r = scheduleMoment({ when: localWall(at), text: j.question, kind: 'checkin', by: 'calendar-followup' });
    fu[e.key] = { momentId: r.ok ? r.id : null, end: e.end, day };
    if (r.ok) planned++;
  }
  for (const [k, v] of Object.entries(fu)) if (Date.parse(v.end) < now - 3 * DAY) delete fu[k];
  save();
  return { planned };
}

export function calendarEvents() {
  return load().events;
}
