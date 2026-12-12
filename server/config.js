// Bear settings. Stored in data/config.json; anything missing falls back to these defaults.
import { dataPath, readJSON, writeJSON } from './util.js';

const FILE = dataPath('config.json');

export const DEFAULTS = {
  bearName: 'Ignacious Pennyworth III',
  herName: 'Sam', // set her real name in Settings (saved in data/config.json, never committed)
  creatorName: 'Nick',
  timezone: 'America/Chicago',
  voice: 'Puck',
  // His accent: the speech language for both voice paths (live and spoken notes) and one line in his persona.
  accent: 'en-GB',
  // Who approves new skills before they go live: "her" (the person using the bear) or "creator".
  approval: 'her',
  // Mic behaviour on speakers: "speaker" mutes the mic while the bear talks (no self-interruptions),
  // "headphones" keeps it open so she can talk over the bear.
  micMode: 'speaker',
  // Things he does on his own. Each can be switched off in settings.
  proactive: { morning: true, morningAt: '08:30', checkins: true, ideas: true, outfits: true, bedtime: false, bedtimeAt: '22:30', reflect: true, briefing: true },
  // Build a fixed version on his own when a skill she uses keeps hitting errors (still needs approval).
  selfRepair: true,
  // The workshop sketches three designs for a bigger app idea before building it, and she picks one.
  sketches: true,
  // Where she lives, for the real weather in his window: { name, lat, lon } or null. Set it in Settings by
  // typing a place (it is looked up once); only the coordinates are sent to the weather service.
  location: null,
  units: 'F', // 'F' or 'C'
  // macOS: keep the computer from sleeping while it is plugged in, so he can talk to her (caffeinate -s).
  keepAwake: true,
  // Her calendar (read-only, server/calendar.js). url is the calendar's secret iCal address: set only through
  // /api/calendar, never logged, never sent to the app. headsUpMin: minutes before timed events.
  calendar: { url: '', headsUps: true, headsUpMin: 30, followUps: true, morning: true },
  // Deep thinking (think_deeply, server/think.js): at most perDay thoughts and usdPerDay dollars a day, each
  // cut off after timeoutSec (the fast model answers if the big one is slow or rate limited). models.think
  // may name a different big model (default: models.chat).
  // think.liveLevel (optional): the thinking level sent to live models that require one (default LOW).
  think: { perDay: 20, usdPerDay: 1, timeoutSec: 25 },
  models: {
    live: 'gemini-4-live',
    chat: 'gemini-4-hydrogen',
    builder: 'gemini-4-hydrogen',
    fast: 'gemini-3.8-flash',
    tts: 'gemini-3.8-flash-tts',
    image: 'gemini-3.1-flash-image',
    embed: 'gemini-embedding-2',
  },
  budget: {
    dailyUsd: 5,
    perBuildUsd: 2.5,
    // What working on himself may spend in a day (checkups, his ideas, fixes), apart from talking to her; and what
    // always stays for talking to her, whatever he spent on himself.
    selfDailyUsd: 3,
    chatReserveUsd: 1.5,
    // Also read when set in data/config.json: imagesPerDay (painted pictures for apps, default 8, about
    // 4 cents each) and speculativeUsd (planning builds ahead while she talks, default $0.25 a day).
  },
  // Rough per-million-token prices used only for the budget guard. Edit these to match your Google
  // billing page; they are estimates, not quotes.
  prices: {
    'gemini-4-live': { in: 3.0, out: 12.0 },
    'gemini-3.8-live-extended-thinking': { in: 3.0, out: 12.0 }, // estimate; tried and not used (see evals/results)
    'gemini-4-hydrogen': { in: 2.5, out: 15.0 },
    'gemini-3.8-flash': { in: 0.5, out: 3.0 },
    'gemini-3.8-flash-tts': { in: 0.5, out: 10.0 },
    'gemini-3.1-flash-image': { in: 0.5, out: 30.0 },
    'gemini-embedding-2': { in: 0.15, out: 0 },
    default: { in: 3.0, out: 15.0 },
  },
};

let cache;

function merge(base, over) {
  if (!over || typeof over !== 'object' || Array.isArray(over)) return over ?? base;
  const out = { ...base };
  for (const k of Object.keys(over)) {
    out[k] = base && typeof base[k] === 'object' && !Array.isArray(base[k]) ? merge(base[k], over[k]) : over[k];
  }
  return out;
}

export function config() {
  if (!cache) {
    cache = merge(DEFAULTS, readJSON(FILE, {}));
    // Someone's own bear (bears.js) runs the same code as the original: only the original works on that code, and
    // what he puts in reaches everyone's bear when they restart with him.
    if (process.env.BEAR_INSTANCE) Object.assign(cache, { selfWork: false, selfNightly: false });
    // The public demo: a small daily budget whatever its settings say.
    if (process.env.BEAR_DEMO === '1') cache.budget = { ...cache.budget, dailyUsd: Math.min(cache.budget.dailyUsd || 1, 1), perBuildUsd: 0.05, selfDailyUsd: 0 };
  }
  return cache;
}

// Only these keys can be changed from the app's settings screen.
const EDITABLE = new Set(['bearName', 'herName', 'creatorName', 'timezone', 'voice', 'approval', 'micMode', 'budget', 'proactive', 'selfRepair', 'selfAutoApply', 'selfIdeasAsk', 'selfNightly', 'sketches', 'units', 'keepAwake', 'herPhone', 'phoneRing', 'phoneTexts']);
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

// An IANA timezone name this computer knows (e.g. "America/Chicago").
export function validTimezone(tz) {
  if (typeof tz !== 'string' || !tz.trim() || tz.length > 60) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz.trim() }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

// A money amount from the settings form: a number, or a non-empty numeric string. An empty field (or "0"
// typed as text) is ignored rather than read as $0; an explicit numeric 0 is allowed.
function amount(x) {
  if (typeof x === 'number') return Number.isFinite(x) ? x : null;
  if (typeof x === 'string' && x.trim() && Number.isFinite(+x) && +x !== 0) return +x;
  return null;
}

export function updateConfig(patch) {
  const stored = readJSON(FILE, {});
  for (const [k, v] of Object.entries(patch || {})) {
    if (!EDITABLE.has(k)) continue;
    if (k === 'budget') {
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      const b = {};
      const daily = amount(v.dailyUsd);
      const perBuild = amount(v.perBuildUsd);
      if (daily !== null) b.dailyUsd = Math.max(0, Math.min(100, daily));
      if (perBuild !== null) b.perBuildUsd = Math.max(0.05, Math.min(20, perBuild));
      const selfDaily = amount(v.selfDailyUsd);
      if (selfDaily !== null) b.selfDailyUsd = Math.max(0, Math.min(50, selfDaily));
      stored.budget = { ...(stored.budget || {}), ...b };
    } else if (k === 'proactive') {
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      const pr = { ...(stored.proactive || {}) };
      for (const f of ['morning', 'checkins', 'ideas', 'outfits', 'bedtime', 'reflect', 'briefing']) if (typeof v[f] === 'boolean') pr[f] = v[f];
      if (HHMM.test(v.morningAt || '')) pr.morningAt = v.morningAt;
      if (HHMM.test(v.bedtimeAt || '')) pr.bedtimeAt = v.bedtimeAt;
      stored.proactive = pr;
    } else if (k === 'selfRepair') {
      stored.selfRepair = !!v;
    } else if (k === 'selfNightly') {
      if (typeof v === 'boolean') stored.selfNightly = v;
    } else if (k === 'selfAutoApply') {
      // (work on one of his ideas goes in by itself once it passes every check: selfideas.js)
      if (typeof v === 'boolean') stored.selfAutoApply = v;
    } else if (k === 'selfIdeasAsk') {
      // (true: he asks her which of his ideas to build; unset or false: he decides himself: selfideas.js)
      if (typeof v === 'boolean') stored.selfIdeasAsk = v;
    } else if (k === 'herPhone') {
      // (her own mobile number, for his phone line: phone.js. Only ever hers; '' takes it away)
      const n = String(v ?? '').replace(/[\s().-]/g, '');
      if (n === '') delete stored.herPhone;
      else if (/^\+[1-9]\d{6,14}$/.test(n)) stored.herPhone = n;
    } else if (k === 'phoneRing' || k === 'phoneTexts') {
      if (typeof v === 'boolean') stored[k] = v;
    } else if (k === 'sketches') {
      if (typeof v === 'boolean') stored.sketches = v;
    } else if (k === 'keepAwake') {
      if (typeof v === 'boolean') stored.keepAwake = v;
    } else if (k === 'units') {
      if (v === 'F' || v === 'C') stored.units = v;
    } else if (k === 'timezone') {
      if (validTimezone(v)) stored.timezone = v.trim();
    } else if (typeof v === 'string' && v.trim()) {
      stored[k] = v.trim().slice(0, 60);
    }
  }
  writeJSON(FILE, stored);
  cache = null;
  return config();
}

// Set by the server after it looked a place up (not editable from the app directly). null clears it.
export function setLocation(loc) {
  const stored = readJSON(FILE, {});
  const ok = loc && Number.isFinite(+loc.lat) && Number.isFinite(+loc.lon) && Math.abs(+loc.lat) <= 90 && Math.abs(+loc.lon) <= 180;
  stored.location = ok ? { name: String(loc.name || '').trim().slice(0, 80), lat: +(+loc.lat).toFixed(4), lon: +(+loc.lon).toFixed(4) } : null;
  writeJSON(FILE, stored);
  cache = null;
  return config().location;
}

// Set by server/calendar.js after it checked the address (not editable through updateConfig).
export function setCalendar(patch = {}) {
  const stored = readJSON(FILE, {});
  const cur = { ...(stored.calendar || {}) };
  if (typeof patch.url === 'string') cur.url = patch.url.slice(0, 2000);
  for (const k of ['headsUps', 'followUps', 'morning']) if (typeof patch[k] === 'boolean') cur[k] = patch[k];
  if (Number.isInteger(patch.headsUpMin) && patch.headsUpMin >= 5 && patch.headsUpMin <= 120) cur.headsUpMin = patch.headsUpMin;
  stored.calendar = cur;
  writeJSON(FILE, stored);
  cache = null;
  return config().calendar;
}

export const VOICES = [
  ['Puck', 'Upbeat'],
  ['Achird', 'Friendly'],
  ['Sulafat', 'Warm'],
  ['Leda', 'Youthful'],
  ['Aoede', 'Breezy'],
  ['Zephyr', 'Bright'],
  ['Kore', 'Firm'],
  ['Fenrir', 'Excitable'],
  ['Umbriel', 'Easy-going'],
  ['Callirrhoe', 'Easy-going'],
  ['Autonoe', 'Bright'],
  ['Laomedeia', 'Upbeat'],
  ['Vindemiatrix', 'Gentle'],
  ['Achernar', 'Soft'],
  ['Algieba', 'Smooth'],
  ['Charon', 'Informative'],
];
