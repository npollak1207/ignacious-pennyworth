// Bedtime: when she says goodnight or asks for a story, he winds down with her (soft voice, a short story
// made from her real day, then goodnight). The app dims for it. It switches itself off after 45 minutes,
// or at 06:00 her time, whichever comes first.
import { dataPath, readJSON, writeJSON, clip, log } from './util.js';
import { config } from './config.js';
import { parts, zonedToDate, addLocalDays } from './clock.js';
import { history, diary, metHer } from './memory.js';
import { spendToday } from './gemini.js';
import { routine, deliver } from './moments.js';

const FILE = dataPath('bedtime.json');
const MAX_MS = 45 * 60_000;
let broadcast = () => {};
let timer = null;

export function bedtime() {
  const b = readJSON(FILE, { on: false, since: null });
  return { on: !!b.on, since: b.since || null };
}

// When an "on" started at `since` switches itself off.
export function bedtimeEnds(since) {
  const tz = config().timezone;
  const start = new Date(since);
  const p = parts(start, tz);
  let six = zonedToDate(`${p.date}T06:00`, tz);
  if (six.getTime() <= start.getTime()) six = addLocalDays(six, 1, tz);
  return new Date(Math.min(start.getTime() + MAX_MS, six.getTime()));
}

export function setBedtime(on, { quiet = false } = {}) {
  const cur = bedtime();
  on = !!on;
  if (cur.on === on) return cur;
  const next = { on, since: new Date().toISOString() };
  writeJSON(FILE, next);
  if (!quiet) log(on ? 'bedtime' : 'bedtime over');
  broadcast('bedtime', next);
  return next;
}

function check() {
  const b = bedtime();
  if (b.on && b.since && Date.now() >= bedtimeEnds(b.since).getTime()) setBedtime(false);
}

export function initBedtime({ broadcast: b } = {}) {
  broadcast = b || broadcast;
  clearInterval(timer);
  timer = setInterval(check, 60_000);
  timer.unref?.();
  check();
}

// A compact picture of her day so far (today in her timezone): what they talked about and his diary.
export function todaySoFar(maxChars = 2400) {
  const c = config();
  const day = parts(new Date(), c.timezone).date;
  const isToday = (iso) => iso && parts(new Date(iso), c.timezone).date === day;
  const turns = history().filter((t) => isToday(t.at));
  const notes = diary().filter((d) => isToday(d.at));
  const lines = [];
  for (const d of notes) lines.push(`(Your diary) ${clip(d.text, 300)}`);
  // Her own words matter most; keep the newest when it is long.
  const talk = turns.map((t) => `${t.role === 'user' ? c.herName : 'You'}: ${clip(t.text, 220)}`);
  let used = lines.join('\n').length;
  const kept = [];
  for (let i = talk.length - 1; i >= 0 && used + talk[i].length < maxChars; i--) {
    kept.unshift(talk[i]);
    used += talk[i].length + 1;
  }
  lines.push(...kept);
  return lines.length ? lines.join('\n') : `(You haven't talked with ${c.herName} earlier today.)`;
}

// What the bedtime tool hands back to the model, so the story can use her real day.
export function bedtimeBrief() {
  const c = config();
  return {
    today: todaySoFar(),
    how: `Speak slowly and softly from now on. If ${c.herName} hasn't told you yet, first ask what the best part of her day was and wait for her answer. Then tell one short, gentle bedtime story (about 150 to 220 words) woven from real details of her day and things you remember about her: calm imagery, a slow pace, nothing scary or exciting, no cliffhanger, ending in rest. Then wish her goodnight warmly in a sentence or two.`,
  };
}

// The optional evening nudge (off by default).
routine('bedtime-nudge', {
  at: () => config().proactive?.bedtimeAt || '22:30',
  windowMin: 90,
  enabled: () => config().proactive?.bedtime === true && !spendToday().sleepy && !bedtime().on && metHer(),
  run: async () => {
    await deliver({ kind: 'bedtime', text: 'Want a bedtime story tonight?' });
  },
});
