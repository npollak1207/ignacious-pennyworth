// Little anniversaries of their friendship (first chat, one week, the first skill he learned...) and the
// season in her timezone. Reached milestones are kept in data/milestones.json with the time they happened.
// The first time this runs, everything already true is marked quietly; after that each new one is
// celebrated once, with a warm line and an event the app can animate.
import { dataPath, readJSON, writeJSON, clip, log } from './util.js';
import { config } from './config.js';
import { parts } from './clock.js';
import { facts, diary, history } from './memory.js';
import * as skills from './skills.js';
import { deliver } from './moments.js';
import { bedtime } from './bedtime.js';

const FILE = dataPath('milestones.json');
const DAY = 86400_000;

export const MILESTONES = ['first-chat', 'one-week', 'one-month', 'hundred-days', 'one-year', 'first-skill', 'five-skills', 'ten-skills', 'first-memory', 'fifty-memories'];

let broadcast = () => {};
let timer = null;
let soon = null;
let checking = false;

const load = () => readJSON(FILE, { initialized: false, firstChatAt: null, reached: {} });

export function reachedMilestones() {
  const r = load().reached || {};
  return MILESTONES.filter((id) => r[id]).map((id) => ({ id, at: r[id] })).sort((a, b) => a.at.localeCompare(b.at));
}

export function initMilestones({ broadcast: b } = {}) {
  broadcast = b || broadcast;
  skills.onSkillsChanged(() => milestonesSoon());
  clearInterval(timer);
  timer = setInterval(() => checkMilestones().catch((e) => log('milestones failed', e.message)), 3600_000);
  timer.unref?.();
  setTimeout(() => checkMilestones().catch((e) => log('milestones failed', e.message)), 4000).unref?.();
}

// After something that might complete one (a chat turn, a memory, a skill going live). Debounced.
export function milestonesSoon() {
  clearTimeout(soon);
  soon = setTimeout(() => checkMilestones().catch((e) => log('milestones failed', e.message)), 5000);
  soon.unref?.();
}

const earliest = (...isos) => isos.filter((x) => x && Number.isFinite(Date.parse(x))).sort()[0] || null;
const plus = (iso, days) => new Date(Date.parse(iso) + days * DAY).toISOString();

// What is true right now, each with the best guess of when it became true.
function status(st) {
  const now = Date.now();
  const out = {};
  // History is trimmed to the last few hundred turns, so the first conversation is remembered on its own.
  const firstTalk = earliest(history().find((t) => t.role === 'user')?.at, diary()[0]?.at);
  if (!st.firstChatAt && firstTalk) st.firstChatAt = earliest(firstTalk, facts().map((f) => f.createdAt).sort()[0]);
  if (st.firstChatAt) {
    out['first-chat'] = st.firstChatAt;
    for (const [id, days] of [['one-week', 7], ['one-month', 30], ['hundred-days', 100], ['one-year', 365]]) {
      if (now - Date.parse(st.firstChatAt) >= days * DAY) out[id] = plus(st.firstChatAt, days);
    }
  }
  // Skills that ever went live, in the order they did (the starter games he came with don't count).
  const learned = skills
    .listSkills()
    .filter((s) => !s.starter)
    .map((s) => earliest(...s.versions.map((v) => v.approvedAt)) || (s.live ? s.updatedAt || s.createdAt : null))
    .filter(Boolean)
    .sort();
  for (const [id, n] of [['first-skill', 1], ['five-skills', 5], ['ten-skills', 10]]) if (learned.length >= n) out[id] = learned[n - 1];
  const mems = facts()
    .map((f) => f.createdAt)
    .filter(Boolean)
    .sort();
  for (const [id, n] of [['first-memory', 1], ['fifty-memories', 50]]) if (mems.length >= n) out[id] = mems[n - 1];
  return out;
}

function lineFor(id) {
  const c = config();
  const her = c.herName;
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  switch (id) {
    case 'first-chat':
      return pick([`Our very first chat, ${her}. I think this is the start of something lovely.`, `Hello for the first time, ${her}. I'm so glad it's you.`]);
    case 'one-week':
      return pick([`It's been one whole week since we first talked, ${her}. Thank you for letting me be part of your days.`, `One week of us today. I've liked every bit of it, ${her}.`]);
    case 'one-month':
      return `A month since our first chat, ${her}. I've learned so much about you, and I'd happily learn more.`;
    case 'hundred-days':
      return `One hundred days since we first said hello, ${her}. That feels like something worth a quiet little celebration.`;
    case 'one-year':
      return `A whole year together today, ${her}. Thank you for every conversation. I'm a very lucky bear.`;
    case 'first-skill':
      return `I just learned my very first skill for you, ${her}. It has a little spot on my shelf now.`;
    case 'five-skills':
      return `That's five things I've learned to do for you, ${her}. My shelf is starting to look properly lived in.`;
    case 'ten-skills':
      return `Ten skills on my shelf now, ${her}, and every one of them started with you.`;
    case 'first-memory':
      return `I just kept my first memory about you, ${her}. I'll look after it carefully.`;
    case 'fifty-memories':
      return `I've kept fifty little memories about you now, ${her}. Every one of them is safe with me.`;
    default:
      return null;
  }
}

export async function checkMilestones() {
  if (checking) return [];
  checking = true;
  try {
    const st = load();
    st.reached ||= {};
    // No celebrations in the middle of a bedtime story; they are picked up at the next check after it.
    if (st.initialized && bedtime().on) return [];
    const now = status(st);
    const fresh = [];
    for (const id of MILESTONES) {
      if (!now[id] || st.reached[id]) continue;
      // The first run only records what was already true; nothing is announced for the past.
      st.reached[id] = st.initialized ? new Date().toISOString() : now[id];
      if (st.initialized) fresh.push(id);
    }
    st.initialized = true;
    writeJSON(FILE, st);
    for (const id of fresh) {
      log('milestone', id);
      broadcast('milestone', { id, at: st.reached[id] });
      const text = lineFor(id);
      if (text) await deliver({ kind: 'milestone', text: clip(text, 300) });
    }
    return fresh;
  } finally {
    checking = false;
  }
}

// The season in her timezone, for the room's decorations.
export function season(date = new Date()) {
  const p = parts(date, config().timezone);
  const md = p.m * 100 + p.d;
  if (md >= 1201 || md <= 101) return 'holidays';
  if (md >= 207 && md <= 214) return 'valentines';
  if (md >= 1015 && md <= 1031) return 'halloween';
  if (p.m === 11) return 'harvest';
  if (md <= 319) return 'winter';
  if (md <= 620) return 'spring';
  if (md <= 921) return 'summer';
  return 'autumn';
}
