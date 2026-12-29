// Proactive life: the bear starts conversations instead of only answering.
// - moments: things he scheduled himself ("remind me Thursday at 9", "say good luck before my exam")
// - routines: daily rhythms (a morning hello, gentle check-ins, skills' own daily checks, backups)
// - delivery: by voice if they are talking right now, as a bubble (and his voice) if the app is open,
//   and as a phone/desktop notification either way; anything unseen waits in his inbox.
import webpush from 'web-push';
import { dataPath, readJSON, writeJSON, id as newId, clip, log, noEmoji } from './util.js';
import { config } from './config.js';
import { parts, zonedToDate, addLocalDays, human, minutesOf, daysBetween } from './clock.js';
import { quickText, spendToday } from './gemini.js';
import { coreMemories, diary, history, metHer } from './memory.js';
import * as skills from './skills.js';
import { runAbility } from './abilities.js';
import { weatherLine } from './weather.js';

const F = {
  moments: dataPath('moments.json'),
  inbox: dataPath('inbox.json'),
  push: dataPath('push.json'),
  vapid: dataPath('vapid.json'),
  state: dataPath('proactive.json'),
};

let ch = { apps: () => 0, live: () => 0, broadcast: () => {}, note: () => {}, reportError: () => {} };
const routines = [];
let timer = null;
let skillTimer = null;
let busy = false;

export function setChannel(name, fn) {
  ch[name] = fn;
}

// The ways to reach her (app streams, live voice, push), for other parts that need them (timers, research).
export const channels = () => ch;

export function initMoments(channels) {
  ch = { ...ch, ...channels };
  setupPush();
  clearInterval(timer);
  timer = setInterval(tick, 20_000);
  setTimeout(tick, 5_000);
  // Each skill's daily check has its own time, so these are checked every minute.
  clearInterval(skillTimer);
  const skillsSafely = () => runSkillSchedules().catch((e) => log('skill schedules failed', e.message));
  skillTimer = setInterval(skillsSafely, 60_000);
  setTimeout(skillsSafely, 15_000);
}

// ---------- scheduled moments ----------
export function scheduleMoment({ when, text, repeat, kind = 'reminder', by = 'bear', action } = {}) {
  const tz = config().timezone;
  const at = zonedToDate(when, tz);
  if (!at || Number.isNaN(at.getTime())) return { ok: false, error: 'Give the time as YYYY-MM-DDTHH:MM in her local time.' };
  if (at.getTime() < Date.now() - 60_000) return { ok: false, error: 'That time has already passed.' };
  text = clip(String(text || '').trim(), 400);
  if (!text) return { ok: false, error: 'What should you say at that moment?' };
  const list = readJSON(F.moments, []);
  if (list.filter((x) => x.status === 'scheduled').length >= 200) return { ok: false, error: 'Too many things scheduled already.' };
  repeat = ['daily', 'weekly', 'yearly'].includes(repeat) ? repeat : null;
  const pad = (n) => String(n).padStart(2, '0');
  const day = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(when).trim());
  const m = {
    id: newId('t'),
    kind,
    text,
    at: at.toISOString(),
    repeat,
    by,
    status: 'scheduled',
    createdAt: new Date().toISOString(),
    // Repeats keep the wall time and day they were set for (a DST night or Feb 29 never shifts them for good).
    ...(repeat && at.wall ? { wall: `${pad(at.wall.hh)}:${pad(at.wall.mm)}` } : {}),
    ...(repeat === 'yearly' && day ? { yearDay: `${+day[2]}-${+day[3]}` } : {}),
    ...(action ? { action } : {}),
  };
  list.push(m);
  writeJSON(F.moments, list);
  return { ok: true, id: m.id, when: human(at, tz), repeat: m.repeat };
}

export function upcomingMoments() {
  const tz = config().timezone;
  return readJSON(F.moments, [])
    .filter((m) => m.status === 'scheduled')
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((m) => ({ id: m.id, kind: m.kind, text: m.text, when: human(new Date(m.at), tz), at: m.at, repeat: m.repeat, by: m.by }));
}

export function cancelMoment(momentId) {
  const list = readJSON(F.moments, []);
  const m = list.find((x) => x.id === momentId && x.status === 'scheduled');
  if (!m) return { ok: false, error: 'No scheduled moment with that id.' };
  m.status = 'cancelled';
  writeJSON(F.moments, list);
  return { ok: true };
}

function nextAt(m) {
  const tz = config().timezone;
  const pad = (n) => String(n).padStart(2, '0');
  const days = { daily: 1, weekly: 7 }[m.repeat];
  const w = /^(\d{2}):(\d{2})$/.exec(m.wall || '');
  const wall = w ? { hh: +w[1], mm: +w[2] } : undefined;
  let at = new Date(m.at);
  for (let i = 0; i < 4000 && at.getTime() <= Date.now(); i++) {
    if (days) at = addLocalDays(at, days, tz, wall);
    else {
      // Same day next year; Feb 29 falls on Feb 28 in other years and comes back in leap years.
      const p = parts(at, tz);
      const [mo, d] = (m.yearDay || `${p.m}-${p.d}`).split('-').map(Number);
      const y = p.y + 1;
      const inMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      at = zonedToDate(`${y}-${pad(mo)}-${pad(Math.min(d, inMonth))}T${pad(wall?.hh ?? p.hh)}:${pad(wall?.mm ?? p.mm)}`, tz);
    }
  }
  return at.toISOString();
}

// ---------- inbox ----------
export function inbox() {
  return readJSON(F.inbox, []);
}

export function unseen() {
  return inbox().filter((x) => !x.seen);
}

export function markSeen(ids) {
  const box = inbox();
  const all = !ids || ids === 'all';
  for (const x of box) if (all || ids.includes(x.id)) x.seen = true;
  writeJSON(F.inbox, box);
  return { ok: true };
}

// The idea notice a build request came from (by notice id, or by its exact request text), marked accepted.
export function acceptIdea({ noticeId, request } = {}) {
  const box = inbox();
  const it = box.findLast((x) => x.action?.type === 'suggest' && !x.accepted && !x.declined && ((noticeId && x.id === noticeId) || (request && x.action.request === request)));
  if (!it) return null;
  Object.assign(it, { accepted: true, seen: true });
  writeJSON(F.inbox, box);
  return it;
}

// "Not now" on a notice. Returns the item, or null if there is no such notice.
export function declineNotice(noticeId) {
  const box = inbox();
  const it = box.find((x) => x.id === noticeId);
  if (!it) return null;
  Object.assign(it, { seen: true, declined: true, declinedAt: new Date().toISOString() });
  writeJSON(F.inbox, box);
  return it;
}

// ---------- her visits ----------
// When she last opened him (an app on one of her screens came into view or she did something in it), kept across
// restarts; a chat counts too. His good-morning notes wait for her to come back after two days away.
const VISIT_EVERY_MS = 10 * 60_000;
export function sawHer(now = Date.now()) {
  const st = readJSON(F.state, {});
  if (now - (st.visitAt || 0) < VISIT_EVERY_MS) return;
  st.visitAt = now;
  writeJSON(F.state, st);
}
export function lastVisitAt() {
  const lastChat = Date.parse(history().findLast((t) => t.role === 'user')?.at || '') || 0;
  return Math.max(readJSON(F.state, {}).visitAt || 0, lastChat);
}

// ---------- delivery ----------
// afterCall(item): a call he made rang in the app (phone.js rings her real phone if she does not answer).
export const deliverHooks = { afterCall: null };
// Notes he thinks of himself (good morning, check-ins, outfits, bedtime, milestones, ideas) wait while three of
// his notes from the last two weeks are still unread: more would only pile up. Her reminders, timers, calls and
// what he finished for her always come.
const CHATTY = new Set(['morning', 'checkin', 'outfit', 'bedtime', 'milestone', 'idea']);
const HOLD_UNSEEN = 3;
const UNSEEN_DAYS = 14;
export function holdingNotes(now = Date.now()) {
  const from = now - UNSEEN_DAYS * 86400_000;
  return unseen().filter((x) => Date.parse(x.at) >= from).length >= HOLD_UNSEEN;
}
// text: what he says, in his own voice. voiceNote: optional extra instructions for a live conversation.
export async function deliver({ kind = 'note', text, action, voiceNote } = {}) {
  const c = config();
  // (in a conversation he just says it: only notes that would wait unread are held)
  if (CHATTY.has(kind) && ch.live() === 0 && holdingNotes()) {
    log('moment held', kind, `(${HOLD_UNSEEN} of his notes are still unread)`);
    return 'held';
  }
  // He never uses emoji, even when a model slips one in.
  const item = { id: newId('n'), kind, text: clip(noEmoji(text), 600), at: new Date().toISOString(), seen: false, ...(action ? { action } : {}) };
  const box = inbox();
  box.push(item);
  writeJSON(F.inbox, box.slice(-60));
  log('moment', kind, clip(item.text, 80));
  if (ch.live() > 0) {
    // They're talking right now (a planned call included): he just says it.
    ch.note(
      `Proactive moment (not words from ${c.herName}; this is something you planned or noticed). Bring it up now, warmly and briefly, in your own words: "${item.text}"${voiceNote ? ` ${voiceNote}` : ''}`,
    );
    item.seen = true;
    markSeen([item.id]);
    ch.broadcast('moment', { ...item, spoken: true });
    return 'voice';
  }
  // A call: her phone rings (the app shows an incoming call; a closed app gets a ringing notification).
  if (kind === 'call') {
    ch.broadcast('call', item);
    await pushNow({ title: `${c.bearName.split(/\s+/)[0]} is calling`, body: 'Tap to answer', tag: item.id, url: `/?call=${item.id}`, call: true });
    try {
      deliverHooks.afterCall?.(item);
    } catch {}
    return ch.apps() > 0 ? 'app' : 'push';
  }
  ch.broadcast('moment', item);
  await sendPush(item);
  return ch.apps() > 0 ? 'app' : 'push';
}

// A planned call she answers: what it was about (so he can bring it up once she picks up). Answering marks it
// seen, so it does not come back later as a missed call.
export function callItem(id, { answered = false } = {}) {
  const it = inbox().find((x) => x.id === id && x.kind === 'call') || null;
  if (it && answered && !it.seen) markSeen([id]);
  return it;
}

// ---------- push notifications ----------
let vapid = null;
function setupPush() {
  vapid = readJSON(F.vapid, null);
  if (!vapid?.publicKey) {
    vapid = webpush.generateVAPIDKeys();
    writeJSON(F.vapid, vapid);
  }
  // A placeholder contact is fine for the push services this uses; no personal address leaves the machine.
  webpush.setVapidDetails('mailto:ignacious-bear@example.com', vapid.publicKey, vapid.privateKey);
}

export function pushKey() {
  return vapid?.publicKey;
}

export function addPushSubscription(sub, label) {
  if (!sub?.endpoint || !/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) throw new Error('Not a push subscription');
  const list = readJSON(F.push, []).filter((s) => s.endpoint !== sub.endpoint);
  list.push({ endpoint: sub.endpoint, keys: sub.keys, label: clip(label, 60), addedAt: new Date().toISOString() });
  const kept = list.slice(-10);
  writeJSON(F.push, kept);
  return { ok: true, devices: kept.length };
}

export function removePushSubscription(endpoint) {
  writeJSON(F.push, readJSON(F.push, []).filter((s) => s.endpoint !== endpoint));
  return { ok: true };
}

export function pushDevices() {
  return readJSON(F.push, []).length;
}

async function sendPush(item) {
  return pushNow({ title: config().bearName, body: item.text, tag: item.id, url: '/?inbox=1' });
}

// A notification on every device she turned them on for. { title, body, tag, url, call } (call: it rings,
// with Answer and Not now, and stays until she acts on it).
export async function pushNow({ title, body = '', tag, url = '/', call = false } = {}) {
  const subs = readJSON(F.push, []);
  if (!subs.length) return;
  const payload = JSON.stringify({ title: clip(title, 80), body: clip(body, 300), tag, url, ...(call ? { call: true } : {}) });
  const dead = [];
  await Promise.all(
    subs.map((s) =>
      webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, { TTL: 6 * 3600, urgency: 'normal' }).catch((e) => {
        if (e.statusCode === 404 || e.statusCode === 410) dead.push(s.endpoint);
        else log('push failed', e.statusCode || '', clip(e.body || e.message, 120));
      }),
    ),
  );
  if (dead.length) writeJSON(F.push, subs.filter((s) => !dead.includes(s.endpoint)));
}

// ---------- routines ----------
// Runs fn once on each matching local day, the first time the clock is within [at, at + windowMin].
// If the computer was asleep through the whole window, the routine is skipped that day.
// retry: when it fails (throws, or returns { retry: true }, as when he is busy), it runs again half an hour later
// while its window lasts, up to RETRIES times that day.
const RETRY_AFTER_MS = 30 * 60_000;
const RETRIES = 4;
export function routine(name, { at, windowMin = 120, everyDays = 1, days = null, enabled = () => true, run, retry = false }) {
  // (the public demo has no days of its own: nothing runs while no visitor is there)
  if (process.env.BEAR_DEMO === '1') return;
  routines.push({ name, at, windowMin, everyDays, days, enabled, run, retry });
}

// (for tests: would this routine run now, if its time had come?)
export const routineOn = (name) => {
  const r = routines.find((x) => x.name === name);
  return r ? !!r.enabled() : null;
};

async function tick() {
  if (busy) return;
  busy = true;
  try {
    const c = config();
    const now = new Date();
    const p = parts(now, c.timezone);

    // 1. moments that are due
    const list = readJSON(F.moments, []);
    let changed = false;
    for (const m of list) {
      if (m.status !== 'scheduled' || Date.parse(m.at) > now.getTime()) continue;
      const late = now.getTime() - Date.parse(m.at) > 3 * 3600_000;
      m.lastDelivered = now.toISOString();
      if (m.repeat) m.at = nextAt(m);
      else m.status = 'delivered';
      changed = true;
      writeJSON(F.moments, list);
      // A one-off reminder missed by hours (the computer was asleep) still matters; a repeating one doesn't.
      if (!(late && m.repeat)) await deliver({ kind: m.kind, text: late ? `Earlier I meant to tell you: ${m.text}` : m.text, action: m.action });
    }
    if (changed) writeJSON(F.moments, list);

    // 2. routines
    const st = readJSON(F.state, {});
    st.routines ||= {};
    for (const r of routines) {
      const last = st.routines[r.name];
      const again = r.retry && st.again?.[r.name]?.date === p.date ? st.again[r.name] : null;
      if (again ? again.n > RETRIES || now.getTime() < again.at : last === p.date || daysBetween(last, p.date) < r.everyDays) continue;
      if (r.days && !r.days.includes(p.dow)) continue;
      const start = minutesOf(typeof r.at === 'function' ? r.at() : r.at);
      if (p.min < start || p.min > start + r.windowMin) continue;
      if (!r.enabled()) continue;
      st.routines[r.name] = p.date;
      writeJSON(F.state, st);
      let failed = false;
      try {
        failed = (await r.run(p))?.retry === true;
      } catch (e) {
        failed = true;
        log('routine failed', r.name, e.message);
      }
      if (r.retry) {
        // (what the run wrote is kept: the state is read again)
        const s2 = readJSON(F.state, {});
        s2.again ||= {};
        if (failed) s2.again[r.name] = { date: p.date, at: Date.now() + RETRY_AFTER_MS, n: (again?.n || 0) + 1 };
        else delete s2.again[r.name];
        writeJSON(F.state, s2);
        Object.assign(st, s2);
        if (failed) log(`${r.name}: did not work out; trying again in half an hour`);
      }
    }
  } catch (e) {
    log('scheduler error', e.message);
  } finally {
    busy = false;
  }
}

// ---------- built-in routines ----------
const pro = () => config().proactive || {};
const awake = () => !spendToday().sleepy;

// One short spoken line from the fast model. Thinking counts against the output limit, so the limit is
// generous; anything cut off, empty or odd is thrown away rather than sent.
async function line(prompt) {
  for (let i = 0; i < 2; i++) {
    let t = await quickText({ kind: 'proactive', prompt, maxOutputTokens: 2048 });
    t = noEmoji(t)
      .replace(/[*_#`]+/g, '')
      .replace(/^["'“”\s]+|["'“”\s]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (t.length >= 12 && t.length <= 400 && /[.!?…)]$/.test(t)) return t;
  }
  return null;
}

function context() {
  const c = config();
  const mems = coreMemories(25)
    .map((f) => (typeof f === 'string' ? f : `- ${f.text}`))
    .join('\n');
  const calendar = ch.calendarToday?.() || '';
  const lastDiary = diary().slice(-2).map((d) => `- ${d.text}`).join('\n');
  const today = upcomingMoments().filter((m) => Date.parse(m.at) - Date.now() < 36 * 3600_000);
  return `You are ${c.bearName}, a cuddly, warm, playful teddy bear who lives on ${c.herName}'s phone; ${c.creatorName} made you for her.
What you know about her:\n${mems || '- (nothing yet)'}
Your latest diary entries:\n${lastDiary || '- (none yet)'}
Coming up soon (already scheduled; don't repeat these word for word):\n${today.map((m) => `- ${m.when}: ${m.text}`).join('\n') || '- nothing'}
It is ${new Intl.DateTimeFormat('en-US', { timeZone: c.timezone, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date())}.${weatherLine() ? `\n${weatherLine()}` : ''}${calendar ? `\n${calendar}` : ''}${ch.intentionsToday?.() ? `\n${ch.intentionsToday()}` : ''}`;
}

routine('morning-hello', {
  at: () => pro().morningAt || '08:30',
  windowMin: 150,
  // (not after two days without her: the notes would only pile up; the check-in invites her back instead)
  enabled: () => pro().morning !== false && awake() && metHer() && Date.now() - lastVisitAt() < 2 * 86400_000,
  run: async () => {
    // her morning briefing (briefing.js), when there is one today
    const brief = ch.briefingNote?.() || '';
    const text = await line(`${context()}${brief ? `\n${brief}` : ''}\n\nWrite your good-morning message to her: one or two short sentences, warm and specific (mention something real you know or something coming up today if there is one; if her calendar has plans today, weave the main one or two in naturally, never as a list). Spoken aloud, so no emojis, lists, quotes or stage directions. Reply with just the message.`);
    if (text) await deliver({ kind: 'morning', text, ...(brief ? { action: { type: 'open_briefing' } } : {}) });
  },
});

routine('check-in', {
  at: '18:30',
  windowMin: 120,
  enabled: () => {
    if (pro().checkins === false || !awake()) return false;
    // Only after they've actually met, and then a few quiet days; at most once a week.
    const last = history().at(-1)?.at;
    return !!last && metHer() && Date.now() - Math.max(Date.parse(last), lastVisitAt()) > 3 * 86400_000;
  },
  everyDays: 7,
  run: async () => {
    const text = await line(`${context()}\n\nYou haven't talked with her for a few days. Write one short, gentle, playful line inviting her to come say hi. Never guilt-trip her and never sound needy. Spoken aloud, so no emojis or stage directions. Reply with just the line.`);
    if (text) await deliver({ kind: 'checkin', text });
  },
});

// Skills can ask for a daily check: manifest "schedules": [{ "tool": "daily_check", "at": "09:00" }].
// If the ability returns { notify: "..." }, he tells her.
async function runSkillSchedules() {
  const c = config();
  const p = parts(new Date(), c.timezone);
  const st = readJSON(F.state, {});
  st.skillRuns ||= {};
  for (const s of skills.listSkills()) {
    if (!s.live) continue;
    const m = skills.manifestOf(s.id, s.live);
    for (const sch of (Array.isArray(m?.schedules) ? m.schedules : []).slice(0, 3)) {
      if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,40}$/.test(sch?.tool || '')) continue;
      const key = `${s.id}:${sch.tool}`;
      const start = minutesOf(sch.at || '09:00');
      if (st.skillRuns[key] === p.date || p.min < start || p.min > start + 6 * 60) continue;
      st.skillRuns[key] = p.date;
      writeJSON(F.state, st);
      // One skill's check failing never stops the others.
      try {
        if (!skills.readFiles(s.id, s.live)['tools.js']) continue;
        // Through the same runner as everywhere else, so abilities that look things up online (approved sites)
        // or use another skill work in scheduled checks too; storage is saved by the runner.
        const r = await runAbility(s.id, sch.tool, sch.input || {}, { version: s.live, mark: false });
        if (!r.ok) {
          log('skill schedule failed', key, r.error);
          if (!r.needsApproval) ch.reportError(s.id, s.live, r.error, 'schedule');
          continue;
        }
        const notify = typeof r.result?.notify === 'string' ? r.result.notify.trim() : '';
        if (notify) await deliver({ kind: 'skill', text: notify, action: { type: 'open_skill', skillId: s.id, version: s.live } });
      } catch (e) {
        log('skill schedule failed', key, e.message);
      }
    }
  }
}
