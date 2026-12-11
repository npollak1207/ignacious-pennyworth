// Open loops: things she mentions that she is waiting on ("my interview is Thursday", "the dentist is at
// three"). After a conversation, the fast model lists them from what she said, and each becomes a "how did it
// go?" moment at a sensible time, unless one like it already exists (from her calendar, from a reminder she
// asked for, or from an earlier chat). At most two of these follow-ups a day, counting the calendar's.
// Also here: the nightly memory tidy (duplicates merged, old minor memories folded into summaries).
import { config } from './config.js';
import { ai, record, assertBudget, textOf, spendToday } from './gemini.js';
import { history, tidyMemories } from './memory.js';
import { scheduleMoment, upcomingMoments, routine } from './moments.js';
import { parts, zonedToDate } from './clock.js';
import { autoFollowUpsOn } from './calendar.js';
import { dataPath, readJSON, writeJSON, log, clip } from './util.js';

const FILE = dataPath('loops.json');
const PER_DAY = 2;
const DAY = 86400_000;

let typedTimer = null;

// What happens when a conversation ends (voice hangs up, or a typed chat goes quiet): open loops are looked
// for here, and other parts (the life map, his self-review: see reflect.js) add their own work with
// onConversationEnd. `disabled` is for evals, which end conversations themselves.
const endHooks = new Set();
export const conversationEnd = { delayMs: 3 * 60_000, disabled: false };
export function onConversationEnd(fn) {
  endHooks.add(fn);
  return () => endHooks.delete(fn);
}
export async function conversationEnded({ now = Date.now(), force = false } = {}) {
  if (conversationEnd.disabled && !force) return;
  await extractOpenLoops({ now }).catch((e) => log('open loops failed', clip(e.message, 120)));
  for (const fn of endHooks) {
    try {
      await fn({ now });
    } catch (e) {
      log('after-conversation step failed', clip(e.message, 120));
    }
  }
}

// Typed chats have no clear end, so a conversation counts as over a few minutes after the last message.
export function noteTypedTurn(delayMs = conversationEnd.delayMs) {
  clearTimeout(typedTimer);
  if (conversationEnd.disabled) return;
  typedTimer = setTimeout(() => conversationEnded().catch((e) => log('conversation end failed', clip(e.message, 120))), delayMs);
  typedTimer.unref?.();
}

const STOP = new Set('about after again been from going have here into just like more next that their them then there they this today tomorrow what when will with your how did went the and for are was'.split(' '));
const sig = (s) => new Set(String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3 && !STOP.has(w)));
const overlaps = (a, b) => [...sig(a)].some((w) => sig(b).has(w));

// Swappable in tests.
export const finder = {
  async find({ transcript, nowText, tz }) {
    assertBudget();
    const c = config();
    const model = c.models.fast;
    const prompt = `It is ${nowText} for ${c.herName} (time zone ${tz}). Here is part of a conversation between ${c.herName} and her teddy bear, ${c.bearName.split(/\s+/)[0]}:
${transcript}

List the things ${c.herName} is waiting on or about to do that a caring friend would ask about afterwards: an interview, a doctor, dentist or hospital visit, an exam or test, a date, a trip, a performance or presentation, a hard conversation, an important meeting or deadline. Only include something if you can work out its day from the conversation and it is still ahead (or later today). Skip chores, vague wishes, things already finished and talked about, and anything the bear already promised to check on.
Also, at most one: if she said she feels unwell, exhausted, very stressed, low or worried (not a passing grumble), a gentle check-in on how she is: "about" like "how she's feeling (a cold)", "when" today's date, "followUp" the next day between 10:00 and 18:00, and a soft "question" ("How are you feeling today? Any better?").
For each one give:
- "about": a few words (e.g. "job interview at Lumen Health")
- "when": when it happens, her local time, "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM"
- "followUp": when to ask how it went, her local time "YYYY-MM-DDTHH:MM": about an hour or two after it ends, or around 18:30 that day if the time is unknown; always between 08:00 and 21:00
- "question": what he will say then, one warm short sentence, no emoji (e.g. "How did the interview go? I've been thinking about you.")
Reply with JSON only: {"loops": [...]} (an empty list is fine).`;
    const resp = await ai.models.generateContent({
      model,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: { maxOutputTokens: 1000, responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: 'LOW' } },
    });
    record('loops', model, resp.usageMetadata);
    const j = JSON.parse(textOf(resp) || '{}');
    return Array.isArray(j.loops) ? j.loops : [];
  },
};

// Looks at what was said since the last look. Returns the moments it planned.
export async function extractOpenLoops({ now = Date.now() } = {}) {
  const st = readJSON(FILE, { lastAt: null, loops: [] });
  const h = history();
  const fresh = h.filter((t) => !st.lastAt || t.at > st.lastAt);
  const lastAt = h.at(-1)?.at || st.lastAt;
  const hers = fresh.filter((t) => t.role === 'user').map((t) => t.text).join(' ');
  if (hers.replace(/\s+/g, '').length < 20 || spendToday().sleepy) {
    writeJSON(FILE, { ...st, lastAt });
    return [];
  }
  const c = config();
  const tz = c.timezone;
  // A little of what came before, so "it" and "that" make sense.
  const before = h.filter((t) => st.lastAt && t.at <= st.lastAt).slice(-4);
  const transcript = [...before, ...fresh].slice(-40).map((t) => `${t.role === 'user' ? c.herName : 'Bear'}: ${clip(t.text, 500)}`).join('\n');
  const nowText = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(now));
  const found = await finder.find({ transcript, nowText, tz });
  const planned = [];
  for (const raw of found.slice(0, 5)) {
    const about = clip(String(raw?.about || '').trim(), 120);
    const question = clip(String(raw?.question || '').trim(), 300);
    const at = zonedToDate(String(raw?.followUp || ''), tz);
    if (!about || !question || !at || !/T\d{1,2}:\d{2}/.test(String(raw.followUp))) continue;
    if (+at < now + 5 * 60_000 || +at > now + 45 * DAY) continue;
    const hh = parts(at, tz).hh;
    if (hh < 8 || hh >= 22) continue;
    // Already planned: by an earlier chat, the calendar, or a reminder.
    if (st.loops.some((l) => overlaps(l.about, about) && Math.abs(Date.parse(l.at) - at) < 2 * DAY)) continue;
    // (A calendar heads-up is not a follow-up; anything else nearby about the same thing is.)
    if (upcomingMoments().some((m) => m.by !== 'calendar' && Math.abs(Date.parse(m.at) - at) < DAY && (overlaps(m.text, about) || overlaps(m.text, question)))) continue;
    const day = parts(at, tz).date;
    if (autoFollowUpsOn(day, tz) >= PER_DAY) continue;
    const pad = (n) => String(n).padStart(2, '0');
    const p = parts(at, tz);
    const r = scheduleMoment({ when: `${p.date}T${pad(p.hh)}:${pad(p.mm)}`, text: question, kind: 'checkin', by: 'follow-up' });
    if (!r.ok) continue;
    st.loops.push({ about, when: clip(String(raw.when || ''), 20), at: at.toISOString(), momentId: r.id, createdAt: new Date(now).toISOString() });
    planned.push({ id: r.id, about, at: at.toISOString() });
    log('open loop', clip(about, 60));
  }
  writeJSON(FILE, { lastAt, loops: st.loops.slice(-100) });
  return planned;
}

// The nightly tidy of his memory (free unless there are many old minor memories to fold).
routine('memory-tidy', {
  at: '04:00',
  windowMin: 240,
  enabled: () => !spendToday().sleepy,
  run: async () => {
    await tidyMemories();
  },
});
