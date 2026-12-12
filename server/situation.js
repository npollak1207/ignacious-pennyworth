// One picture of "right now" at the start of every conversation (voice and typed), refreshed during long ones:
// the time and part of her day, the weather, today's calendar, how she seems (a few plain words from the
// camera, only when she switched that on), what is in his apps (habit streaks, reading list, countdowns...),
// what she is waiting on, the parts of her life map that matter now, what they last talked about, and what he
// meant to do today. It goes in the persona's "right now" part, so the fixed part stays cached.
import { config } from './config.js';
import { clip, readJSON, dataPath } from './util.js';
import { parts } from './clock.js';
import { weatherLine, weatherKindNow } from './weather.js';
import { energyAt, energyWord } from '../public/js/energy.js';
import { hisDayLine, doingWords } from './hisday.js';
import { calendarLine } from './calendar.js';
import { listsLine } from './lists.js';
import { whereLine } from './location.js';
import { birthdayLine } from './birthdays.js';
import { listSkills, manifestOf, getStorage } from './skills.js';
import { runAbility } from './abilities.js';
import { highlights } from './lifemap.js';
import { lastTopic } from './talkbook.js';
import { intentionsLine } from './reflect.js';
import { history } from './memory.js';
import { upgradeLine } from './system.js';
import { protocolLine } from './protocol.js';

const DAY = 86400_000;

export function partOfDay(hh) {
  if (hh < 5) return 'late at night';
  if (hh < 8) return 'early morning';
  if (hh < 12) return 'morning';
  if (hh < 17) return 'afternoon';
  if (hh < 21) return 'evening';
  return 'night';
}

export function timeLine(now = Date.now(), tz = config().timezone) {
  const p = parts(new Date(now), tz);
  const day = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(now));
  const time = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(now));
  return `It is ${partOfDay(p.hh)} for her: ${time} on ${day} (${tz}).`;
}

// How lively he feels at this hour (the same curve his body follows on her screen: energy.js). Only said when
// it is not his everyday self: sleepy or drowsy late at night, bright in the late morning.
export function energyLine(now = Date.now(), tz = config().timezone, weather = weatherKindNow()) {
  const p = parts(new Date(now), tz);
  const word = energyWord(energyAt(p.hh + p.mm / 60, { day: p.date, weather }));
  if (word === 'sleepy' || word === 'drowsy')
    return `How you feel right now: ${word} (it is late, and your body on her screen is yawning and slow). Let it show a little (softer, shorter, a yawn now and then, wanting to cosy up), but stay fully there for her; if she needs you, you are wide awake for her.`;
  if (word === 'bright') return 'How you feel right now: bright and full of beans. Let it show a little (a bit more playful and quick), without overdoing it.';
  return '';
}

// Today's calendar with what is already behind her marked, so at 6 PM he never says "before your 2 PM
// meeting later". The line comes from calendar.js ("Her calendar today: 2:00 PM Title; 4:30 PM Title. Use...").
export function markPastEvents(line, now = Date.now(), tz = config().timezone) {
  if (!/^Her calendar today: /.test(line || '')) return line || '';
  const nowMin = parts(new Date(now), tz).min;
  return line.replace(/(^Her calendar today: |; )(\d{1,2}):(\d{2})(\s?)([AP]M) ([^;]*?)(?=; |\. Use the calendar)/g, (m, lead, h, mi, sp, ap, title) => {
    const start = ((+h % 12) + (ap === 'PM' ? 12 : 0)) * 60 + +mi;
    const tag = start + 60 <= nowMin ? ' (earlier today, already behind her)' : start <= nowMin ? ' (started just now)' : '';
    return `${lead}${h}:${mi}${sp}${ap} ${title}${tag}`;
  });
}

// Words the camera may give ("She is smiling."): a short plain sentence, nothing else.
export function cleanSenses(s) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 160 || /[<>{}[\]`\\]/.test(t)) return '';
  return /^(she|her)\b/i.test(t) ? t : '';
}

// ---------- what he was doing on her screen ----------
// His pastimes (the app sends only the name of one and how many seconds ago he stopped). Anything else is ignored.
const DOING = {
  read: 'reading your little storybook',
  tea: 'having a cup of tea',
  window: 'gazing out of the window',
  doze: 'having a little doze',
  hum: 'humming to yourself',
  knit: 'knitting a few rows of your scarf',
  polish: 'polishing your spectacles',
  // up and about his room (public/js/world/bear/walk.js)
  'visit-armchair': 'curled up in your armchair',
  'visit-rocking-chair': 'rocking in your rocking chair',
  'visit-floor-cushion': 'lounging on your floor cushion',
  'visit-cat-bed': 'sitting in the cat bed',
  'visit-bed': 'having a nap in your little bed',
  'visit-desk': 'sitting at your writing desk',
  'visit-gramophone': 'dancing to a record on the gramophone',
  'visit-globe': 'spinning your globe',
  'visit-easel': 'painting at your easel',
  'visit-bookcase': 'browsing your bookcase',
  'visit-fern': 'smelling the fern',
  'visit-olive-tree': 'smelling the olive tree',
  'visit-toy-chest': 'rummaging in your toy chest',
  'visit-side-table': 'pottering by the side table',
  'visit-window': 'standing at the window looking out',
  'visit-stroll': 'pottering about your room',
};
export function doingLine(d) {
  let what = DOING[d?.kind];
  if (what) {
    try {
      what = doingWords(d.kind) || what;
    } catch {}
  }
  if (!what || !(+d.ago >= 0) || +d.ago > 120) return '';
  return `When she started talking you were ${what}, there on her screen (you stopped for her). It really happened and she may have seen it: mention it only when it fits, or if she asks what you've been up to.`;
}

// ---------- what is in his apps ----------
// A skill may declare a summary ability (manifest "summary": "<tool>", or a tool called "summary") that returns
// one short line; otherwise a cheap summary is made from its saved data: counts, streaks, the next date.
// Only numbers, a few names and dates go into it, never the saved text itself.
const cache = new Map();

const label = (k) => String(k).replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
const DATE = /^\d{4}-\d{2}-\d{2}/;

export function genericSummary(storage, { now = Date.now(), tz = config().timezone } = {}) {
  if (!storage || typeof storage !== 'object' || Array.isArray(storage)) return '';
  const today = parts(new Date(now), tz).date;
  const bits = [];
  const nameOf = (o) => clip(String(o.name || o.title || o.label || o.what || '').trim(), 40);
  for (const [k, v] of Object.entries(storage).slice(0, 12)) {
    if (k.startsWith('_') || bits.length >= 3) continue;
    if (typeof v === 'number' && Number.isFinite(v) && /streak|count|total|goal|done|finished|score|best|level|days|wins/i.test(k)) bits.push(`${label(k)} ${v}`);
    else if (Array.isArray(v) && v.length) {
      const objs = v.filter((x) => x && typeof x === 'object');
      const dated = objs.filter((x) => typeof x.date === 'string' && DATE.test(x.date) && x.date.slice(0, 10) >= today).sort((a, b) => a.date.localeCompare(b.date));
      if (dated.length && nameOf(dated[0])) {
        const n = Math.round((Date.parse(`${dated[0].date.slice(0, 10)}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / DAY);
        bits.push(`next: ${nameOf(dated[0])} ${n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`}`);
        continue;
      }
      const flag = ['done', 'completed', 'checked', 'read', 'finished'].find((f) => objs.some((x) => typeof x[f] === 'boolean'));
      if (flag) bits.push(`${label(k)}: ${objs.filter((x) => x[flag]).length} of ${v.length} ${flag}`);
      else {
        const status = objs.filter((x) => typeof x.status === 'string');
        if (status.length) {
          const by = {};
          for (const x of status) by[x.status] = (by[x.status] || 0) + 1;
          bits.push(`${label(k)}: ${Object.entries(by).map(([s, n]) => `${n} ${label(s)}`).join(', ')}`);
        } else bits.push(`${label(k)}: ${v.length}`);
      }
    } else if (v && typeof v === 'object') {
      // A map of things with streaks ({ habits: { reading: { streak: 4 } } }).
      const streaks = Object.entries(v).filter(([, x]) => x && typeof x === 'object' && Number.isFinite(+x.streak));
      if (streaks.length) bits.push(streaks.slice(0, 4).map(([name, x]) => `${clip(label(name), 24)} streak ${x.streak}`).join(', '));
    }
  }
  return bits.join('; ');
}

async function summaryOf(s, now) {
  const m = manifestOf(s.id, s.live) || {};
  const store = getStorage(s.id);
  const key = `${s.id}:${s.live}:${JSON.stringify(store).length}:${Math.floor(now / (10 * 60_000))}`;
  if (cache.has(key)) return cache.get(key);
  let line = '';
  const tool = typeof m.summary === 'string' ? m.summary : (m.tools || []).some((t) => t?.name === 'summary') ? 'summary' : null;
  if (tool) {
    const r = await Promise.race([runAbility(s.id, tool, {}, { version: s.live, mark: false, save: false }), new Promise((res) => setTimeout(() => res(null), 800))]);
    const v = r?.ok ? r.result : null;
    line = typeof v === 'string' ? v : typeof v?.text === 'string' ? v.text : typeof v?.summary === 'string' ? v.summary : '';
  }
  if (!line) line = genericSummary(store, { now });
  line = clip(String(line).replace(/\s+/g, ' ').trim(), 160);
  cache.set(key, line);
  if (cache.size > 100) cache.delete(cache.keys().next().value);
  return line;
}

export async function appSummaries({ now = Date.now(), max = 5 } = {}) {
  const live = listSkills()
    // Starter games count once she has actually played them (their summaries are her scores).
    .filter((s) => s.live && (!s.starter || s.lastUsedAt))
    .sort((a, b) => String(b.lastUsedAt || '').localeCompare(String(a.lastUsedAt || '')))
    .slice(0, 8);
  const out = [];
  for (const s of live) {
    try {
      const line = await summaryOf(s, now);
      if (line) out.push(`${s.name}: ${line}`);
    } catch {}
    if (out.length >= max) break;
  }
  return out;
}

// Last computed app lines, for the synchronous persona (refreshed in the background at each conversation).
let appLines = [];
let appAt = 0;
export function refreshApps({ now = Date.now() } = {}) {
  return appSummaries({ now })
    .then((l) => {
      appLines = l;
      appAt = Date.now();
      return l;
    })
    .catch(() => appLines);
}

// ---------- what she is waiting on ----------
export function openLoopLines({ now = Date.now() } = {}) {
  const tz = config().timezone;
  const st = readJSON(dataPath('loops.json'), { loops: [] });
  const fmt = (iso) => new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(iso));
  return (st.loops || [])
    .filter((l) => l?.about && Date.parse(l.at) > now - DAY && Date.parse(l.at) < now + 21 * DAY)
    .slice(-4)
    .map((l) => `${clip(l.about, 80)}${l.when ? ` (${/^\d{4}-\d{2}-\d{2}/.test(l.when) ? fmt(`${l.when.slice(0, 10)}T12:00:00Z`) : clip(l.when, 20)})` : ''}; you'll ask how it went ${Date.parse(l.at) < now ? 'about now' : `on ${fmt(l.at)}`}`);
}

// The hello he showed when she opened the app (hello.js), if it was in the last 20 minutes and nothing has been
// said since: what she types next carries on from it.
export function helloLine({ now = Date.now() } = {}) {
  const h = readJSON(dataPath('hello.json'), null);
  if (!h?.text || now - h.at > 20 * 60_000) return '';
  const last = Date.parse(history().at(-1)?.at || '') || 0;
  if (last > h.at) return '';
  return `When she opened the app ${Math.max(1, Math.round((now - h.at) / 60000))} min ago you said hello (it showed next to you on her screen): «${clip(h.text, 200)}». Don't greet her again; carry on from there.`;
}

function lastTalk({ now = Date.now() } = {}) {
  const t = lastTopic();
  if (!t?.text || now - Date.parse(t.at) > 10 * DAY) return '';
  const h = (now - Date.parse(t.at)) / 3600_000;
  const when = h < 1 ? 'less than an hour ago' : h < 20 ? `${Math.round(h)} hours ago` : `${Math.round(h / 24)} day${Math.round(h / 24) === 1 ? '' : 's'} ago`;
  return `Last time you talked (${when}): ${t.text}.`;
}

// The snapshot as lines. text: what she just said (typed chat), to pick the people that matter.
export function situationLines({ now = Date.now(), senses = '', text = '', doing = null, hello = true } = {}) {
  const out = [timeLine(now)];
  const hi = hello ? helloLine({ now }) : '';
  if (hi) out.push(hi);
  const feel = energyLine(now);
  if (feel) out.push(feel);
  const life = hisDayLine({ now });
  if (life) out.push(life);
  const wx = weatherLine();
  if (wx) out.push(wx);
  const day = markPastEvents(calendarLine(now), now);
  if (day) out.push(day);
  const lists = listsLine();
  if (lists) out.push(lists);
  const where = whereLine(now);
  if (where) out.push(where);
  const days = birthdayLine(now);
  if (days) out.push(days);
  const seen = cleanSenses(senses);
  if (seen) out.push(`How she seems right now (from the camera, a hint only; never mention the camera unless she does): ${seen}`);
  const was = doingLine(doing);
  if (was) out.push(was);
  if (appLines.length) out.push(`In your apps: ${appLines.join(' | ')}`);
  if (Date.now() - appAt > 5 * 60_000) refreshApps();
  const loops = openLoopLines({ now });
  if (loops.length) out.push(`She is waiting on: ${loops.join('; ')}.`);
  const hl = highlights({ text, now });
  if (hl.length) out.push(`From your map of her life (what matters now; bring things up only when they fit):\n${hl.map((l) => `- ${l}`).join('\n')}`);
  const talk = lastTalk({ now });
  if (talk) out.push(talk);
  const plans = intentionsLine({ now });
  if (plans) out.push(plans);
  const up = upgradeLine(now);
  if (up) out.push(up);
  const pp = protocolLine(now);
  if (pp) out.push(pp);
  return out;
}
