// "On this day": now and then, in the evening, he brings back a moment from a month, six months or a year ago:
// something she told him that day, a picture she shared, a milestone of theirs. Never anything sad or painful,
// at most once every three days, never the same day twice. She can ask too ("what were we doing a year ago?":
// the on_this_day tool gives him what happened that day). A switch in Settings turns the notes off.
// data/onthisday.json: { on, lastAt, sent: [day keys] }.
import { dataPath, readJSON, writeJSON, clip, log, noEmoji } from './util.js';
import { history, diary, metHer } from './memory.js';
import { reachedMilestones } from './milestones.js';
import { getMedia } from './media.js';
import { deliver, routine } from './moments.js';
import { quickText, BudgetError } from './gemini.js';
import { config } from './config.js';

const FILE = () => dataPath('onthisday.json');
const DAY = 86400_000;
const load = () => ({ on: true, lastAt: null, sent: [], ...readJSON(FILE(), {}) });

export const onThisDayHooks = {
  now: () => Date.now(),
  deliver: (n) => deliver(n),
  write: (prompt, system) => quickText({ prompt, system, json: true, maxOutputTokens: 300, kind: 'onthisday' }),
};

const tz = () => config().timezone;
const dayOf = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: tz() || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));

// The same date a month, six months and a year back (the 31st falls back to the month's last day).
export function pastDays(now = onThisDayHooks.now()) {
  const [y, m, d] = dayOf(now).split('-').map(Number);
  const back = (months, label) => {
    const t = new Date(Date.UTC(y, m - 1 - months, 1));
    const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    t.setUTCDate(Math.min(d, last));
    return { label, key: t.toISOString().slice(0, 10) };
  };
  return [back(12, 'a year ago today'), back(6, 'six months ago today'), back(1, 'a month ago today')];
}

const MILESTONE_WORDS = { 'first-chat': 'the very first time you talked', 'one-week': 'one week together', 'one-month': 'one month together', 'hundred-days': 'a hundred days together', 'one-year': 'a whole year together', 'first-skill': 'the first thing he made for you' };

// What happened that day: her own lines, the pictures she shared, milestones, his diary.
export function dayMaterial(key) {
  const turns = history().filter((t) => t.at && dayOf(Date.parse(t.at)) === key);
  const hers = turns.filter((t) => t.role === 'user');
  const pictures = [];
  for (const t of hers)
    for (const id of Array.isArray(t.media) ? t.media : []) {
      const it = getMedia(id);
      const f = it?.kind === 'photo' && it.files?.find((x) => /^image\//.test(x.mime));
      if (f) pictures.push({ id, url: `/api/media/${id}/${encodeURIComponent(f.name)}` });
    }
  const milestones = reachedMilestones()
    .filter((m) => dayOf(Date.parse(m.at)) === key)
    .map((m) => MILESTONE_WORDS[m.id] || m.id.replace(/-/g, ' '));
  const notes = diary()
    .filter((e) => e.at && dayOf(Date.parse(e.at)) === key)
    .map((e) => clip(e.text, 400));
  return {
    day: key,
    her: hers.map((t) => clip(String(t.text || '').replace(/\s+/g, ' '), 300)).filter(Boolean).slice(0, 30),
    his: turns
      .filter((t) => t.role !== 'user')
      .map((t) => clip(String(t.text || '').replace(/\s+/g, ' '), 200))
      .slice(0, 12),
    pictures: pictures.slice(0, 6),
    milestones,
    diary: notes.slice(0, 3),
    empty: !hers.length && !milestones.length && !notes.length,
  };
}

const SYSTEM = `You are a warm, gently British teddy-bear companion. You are bringing back a happy little memory from the past with the person you live with, as a short note on her phone. From what happened that day, pick ONE light, happy or funny moment (something she made, did, enjoyed, learned, laughed about, or a milestone of yours). Never anything sad, painful, embarrassing, about health, money worries, arguments, people she lost, or anything she might not want brought up; if there is nothing like that, skip. Answer JSON only: {"skip": true} or {"text": "...", "picture": true|false}. The text: one or two sentences, starting with when ("A year ago today, ..."), in your own warm voice, speaking to her as "you", ending with a light question or nudge if natural. No emoji. picture: true only if the moment is about the picture she shared.`;

// One note, if there is a nice moment to bring back today. null otherwise.
export async function onThisDay({ force = false } = {}) {
  const s = load();
  const now = onThisDayHooks.now();
  if (!force) {
    if (!s.on) return null;
    if (s.lastAt && now - Date.parse(s.lastAt) < 3 * DAY - 3600_000) return null;
  }
  for (const { label, key } of pastDays(now)) {
    if (s.sent.includes(key)) continue;
    const m = dayMaterial(key);
    if (m.empty) continue;
    let out = null;
    try {
      const raw = await onThisDayHooks.write(
        `It is ${label.replace(' today', '')}: ${key}.\nWhat she said to you that day:\n${m.her.map((x) => `- ${x}`).join('\n') || '(nothing)'}\nWhat you said:\n${m.his.map((x) => `- ${x}`).join('\n') || '(nothing)'}\n${m.pictures.length ? `She shared ${m.pictures.length} picture(s) with you that day.\n` : ''}${m.milestones.length ? `Milestones that day: ${m.milestones.join(', ')}.\n` : ''}${m.diary.length ? `Your diary that day:\n${m.diary.join('\n')}\n` : ''}Start the note with "${label[0].toUpperCase()}${label.slice(1)}".`,
        SYSTEM,
      );
      out = JSON.parse(String(raw || '{}').replace(/^```(?:json)?|```$/g, ''));
    } catch (e) {
      if (e instanceof BudgetError || e?.name === 'BudgetError') return null;
      log('on this day:', clip(e.message, 120));
      return null;
    }
    // Asked once per day, liked or not: a day it skipped is not offered again.
    s.sent = [...s.sent, key].slice(-60);
    if (out?.skip || !out?.text) {
      writeJSON(FILE(), s);
      continue;
    }
    s.lastAt = new Date(now).toISOString();
    writeJSON(FILE(), s);
    const pic = out.picture && m.pictures[0];
    return onThisDayHooks.deliver({
      kind: 'memory',
      text: clip(noEmoji(String(out.text)), 400),
      action: { type: 'ask', label: 'Tell me more', text: `Tell me more about ${label.replace(' today', '')}.`, ...(pic ? { picture: pic.url } : {}) },
    });
  }
  return null;
}

export function onThisDaySettings({ on } = {}) {
  const s = load();
  if (typeof on === 'boolean') s.on = on;
  writeJSON(FILE(), s);
  return { on: s.on };
}
export const onThisDayStatus = () => ({ on: load().on });

export const ONTHISDAY_TOOLS = new Set(['on_this_day']);
export function onThisDayDeclarations() {
  return [
    {
      name: 'on_this_day',
      description: 'What happened on a day in the past with her: what she told you, what you said, pictures she shared, milestones, your diary. For "what were we doing a year ago?", "tell me more" about a memory you brought back, or "do you remember last month...". Talk about it warmly; skip anything painful.',
      parametersJsonSchema: {
        type: 'object',
        properties: { days_ago: { type: 'number', description: 'e.g. 30, 182, 365' }, date: { type: 'string', description: 'YYYY-MM-DD instead of days_ago' } },
      },
    },
  ];
}
export function runOnThisDayTool(name, args = {}) {
  const key = /^\d{4}-\d{2}-\d{2}$/.test(String(args.date || '')) ? args.date : dayOf(onThisDayHooks.now() - Math.max(1, Math.min(3650, Math.round(+args.days_ago || 365))) * DAY);
  const m = dayMaterial(key);
  if (m.empty) return { ok: true, day: key, nothing: true, note: 'You had no conversation that day (or did not know her yet). Say so simply.' };
  const { empty, ...rest } = m;
  return { ok: true, ...rest, pictures: rest.pictures.length };
}

export function initOnThisDay() {
  routine('on-this-day', { at: '18:30', windowMin: 180, enabled: () => load().on && metHer(), run: () => onThisDay() });
}
