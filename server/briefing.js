// Her morning briefing: a few cards made before she wakes, waiting when she opens the app (and mentioned in his
// good-morning message): the weather today, her day (calendar, reminders, tasks), emails waiting for a reply
// (when her Gmail is connected), a little news about the things she cares about, a follow-up or two from
// yesterday, and quiz cards due. One search-backed call to the fast model, plus her own data.
// Kept in data/briefing.json (today's only). Settings: proactive.briefing (on unless switched off).
import { ai, record, textOf, assertBudget, spendToday } from './gemini.js';
import { config } from './config.js';
import { routine, upcomingMoments, setChannel } from './moments.js';
import { coreMemories, recentTurns } from './memory.js';
import { lifemapBrief } from './lifemap.js';
import { weather } from './weather.js';
import { calendarEvents, eventsOn } from './calendar.js';
import { gmailReady, emailsToAnswer } from './google.js';
import { activeTasks } from './tasks.js';
import { dueCount } from './study.js';
import { birthdayCard } from './birthdays.js';
import { sourcesFrom, searched } from './web.js';
import { minutesOf, human } from './clock.js';
import { dataPath, readJSON, writeJSON, clip, log, today, noEmoji } from './util.js';

const FILE = () => dataPath('briefing.json');
export const briefingHooks = { generate: (req) => ai.models.generateContent(req), mail: () => emailsToAnswer({ days: 3 }), now: () => Date.now() };
const pro = () => config().proactive || {};
export const briefingOn = () => pro().briefing !== false;

export function briefingToday() {
  const b = readJSON(FILE(), null);
  return b && b.date === today(config().timezone) ? b : null;
}
export function markBriefingSeen() {
  const b = briefingToday();
  if (b && !b.seen) writeJSON(FILE(), { ...b, seen: true });
}

const timeOf = (iso, tz) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

// The written part: a greeting, today's forecast, a little news, follow-ups. Lines in a fixed shape (a search
// cannot be combined with a JSON answer).
async function written({ place, interests, lately }) {
  const c = config();
  const date = new Intl.DateTimeFormat('en-GB', { timeZone: c.timezone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(briefingHooks.now()));
  const model = c.models.fast;
  const resp = await briefingHooks.generate({
    model,
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: `You are ${c.bearName}, ${c.herName}'s teddy-bear assistant, making her morning briefing for ${date}${place ? ` in ${place}` : ''}. Use Google Search for today's real forecast and news.
What you know about her (for picking news she would care about):\n${interests || '- (not much yet)'}
${lately ? `What you talked about lately (for follow-ups):\n${lately}\n` : ''}
Reply with lines in exactly this shape and nothing else:
GREETING: one warm, short line to start her day (no weather or news in it)
FORECAST: ${place ? `today's forecast for ${place}: what to expect, high and low, rain chance; one practical tip if useful (an umbrella, a coat)` : 'leave empty (no place known)'}
NEWS: a short headline | one or two plain sentences on a real story from the last day or two about something she cares about (2 to 4 NEWS lines; skip anything grim unless it truly matters to her)
ASK: a caring follow-up question about something she mentioned lately (0 to 2 ASK lines; only real things she said)
No emoji. British spelling.`,
          },
        ],
      },
    ],
    config: { tools: [{ googleSearch: {} }], maxOutputTokens: 3000, thinkingConfig: { thinkingLevel: 'LOW' } },
  });
  record('briefing', model, resp.usageMetadata);
  const gm = resp.candidates?.[0]?.groundingMetadata;
  const lines = noEmoji(textOf(resp)).split('\n');
  const get = (k) => lines.filter((l) => new RegExp(`^\\s*${k}:`, 'i').test(l)).map((l) => l.replace(new RegExp(`^\\s*${k}:\\s*`, 'i'), '').trim()).filter(Boolean);
  return {
    greeting: clip(get('GREETING')[0] || '', 200),
    forecast: clip(get('FORECAST')[0] || '', 400),
    news: get('NEWS')
      .slice(0, 4)
      .map((l) => {
        const [title, ...rest] = l.split('|');
        return { title: clip(title.trim(), 100), text: clip(rest.join('|').trim(), 400) };
      })
      .filter((n) => n.title && n.text),
    asks: get('ASK').slice(0, 2).map((x) => clip(x, 200)),
    sources: searched(gm) ? sourcesFrom(gm).sources.slice(0, 8) : [],
  };
}

export async function makeBriefing() {
  assertBudget(0.05);
  const c = config();
  const tz = c.timezone;
  const now = briefingHooks.now();
  const day = new Date(now).toLocaleDateString('en-CA', { timeZone: tz });
  const w = weather();
  const interests = [
    ...coreMemories(25).map((l) => l.replace(/^- \([^)]*\) /, '- ')),
    lifemapBrief() ? clip(lifemapBrief(), 800) : '',
  ]
    .filter(Boolean)
    .join('\n');
  const lately = recentTurns(30)
    .filter((t) => now - Date.parse(t.at) < 48 * 3600_000 && t.role === 'user')
    .map((t) => `- ${clip(t.typed || t.text, 160)}`)
    .join('\n');
  const [wr, mail] = await Promise.all([written({ place: c.location?.name || w?.place || '', interests, lately: clip(lately, 2500) }), gmailReady() ? briefingHooks.mail().catch(() => null) : Promise.resolve(null)]);
  const cards = [];
  if (wr.forecast || w) cards.push({ kind: 'weather', title: 'Weather', items: [{ text: wr.forecast || `${w.kind}, ${w.temp}°${w.units} right now` }], ...(w ? { now: `${w.temp}°${w.units}, ${w.kind}` } : {}) });
  const events = eventsOn(day, calendarEvents() || [], tz);
  const moments = upcomingMoments().filter((m) => new Date(m.at).toLocaleDateString('en-CA', { timeZone: tz }) === day);
  const tasks = activeTasks().filter((t) => t.next && new Date(t.next).toLocaleDateString('en-CA', { timeZone: tz }) === day);
  const plan = [
    ...events.map((e) => ({ at: e.allDay ? '' : e.start, text: e.title, sub: e.allDay ? 'all day' : timeOf(e.start, tz) + (e.location ? ` · ${clip(e.location, 60)}` : '') })),
    ...moments.map((m) => ({ at: m.at, text: m.text, sub: `${timeOf(m.at, tz)} · reminder` })),
    ...tasks.map((t) => ({ at: t.next, text: t.title, sub: `${timeOf(t.next, tz)} · I'll do this for you` })),
  ].sort((a, b) => (a.at || '').localeCompare(b.at || ''));
  cards.push({ kind: 'day', title: 'Your day', items: plan.length ? plan.slice(0, 8).map(({ text, sub }) => ({ text: clip(text, 120), sub })) : [{ text: 'Nothing planned. A free day!' }] });
  if (mail?.length) cards.push({ kind: 'email', title: `${mail.length} email${mail.length > 1 ? 's' : ''} to answer`, items: mail.slice(0, 4).map((m) => ({ text: clip(m.from.replace(/\s*<[^>]+>/, ''), 60), sub: m.why || m.subject, urgent: m.urgent })) });
  if (wr.news.length) cards.push({ kind: 'news', title: 'For you today', items: wr.news, sources: wr.sources });
  if (wr.asks.length) cards.push({ kind: 'ask', title: 'I was wondering', items: wr.asks.map((text) => ({ text })) });
  const days = birthdayCard(now);
  if (days) cards.push(days);
  const due = dueCount();
  if (due) cards.push({ kind: 'study', title: 'Quiz cards', items: [{ text: `${due} card${due > 1 ? 's' : ''} ready to practise`, sub: 'Say "quiz me" any time' }] });
  const b = { date: day, at: new Date(now).toISOString(), greeting: wr.greeting || `Good morning, ${c.herName}.`, cards, seen: false };
  writeJSON(FILE(), b);
  log('briefing made', cards.map((x) => x.kind).join(','));
  return b;
}

// A few words for his good-morning message.
export function briefingNote() {
  const b = briefingToday();
  if (!b) return '';
  const parts = b.cards.map((x) => ({ weather: 'the weather', day: 'her day', email: x.title, news: 'a little news for her', ask: '', study: 'quiz cards' })[x.kind]).filter(Boolean);
  return `Her morning briefing is ready on her screen (${parts.join(', ')}). Mention it in a few words; don't read it out.`;
}

// Made an hour or so before his good morning.
routine('briefing', {
  at: () => {
    const m = minutesOf(pro().morningAt || '08:30') - 75;
    const mm = Math.max(0, m);
    return `${String(Math.floor(mm / 60)).padStart(2, '0')}:${String(mm % 60).padStart(2, '0')}`;
  },
  windowMin: 150,
  enabled: () => briefingOn() && !spendToday().sleepy,
  run: async () => {
    if (briefingToday()) return;
    await makeBriefing().catch((e) => log('briefing failed', clip(e.message, 160)));
  },
});
setChannel('briefingNote', briefingNote);

// ---------- his tool ----------
export const BRIEFING_TOOLS = new Set(['morning_briefing']);
export function briefingDeclarations() {
  return [
    {
      name: 'morning_briefing',
      description: "Show her today's briefing (weather, her day, emails to answer, news for her, follow-ups) on her screen, or make a fresh one (fresh: true; takes about half a minute).",
      parametersJsonSchema: { type: 'object', properties: { fresh: { type: 'boolean' } } },
    },
  ];
}
export async function runBriefingTool(name, args = {}, fx = () => {}) {
  let b = briefingToday();
  if (!b || args.fresh) {
    try {
      b = await makeBriefing();
    } catch (e) {
      log('briefing failed', clip(e.message, 160));
      return { ok: false, error: 'The briefing could not be made just now. Tell her briefly.' };
    }
  }
  fx({ type: 'briefing' });
  return { ok: true, greeting: b.greeting, cards: b.cards.map((x) => ({ kind: x.kind, title: x.title, items: x.items.map((i) => i.text + (i.sub ? ` (${i.sub})` : '')) })), note: 'It is open on her screen. Say a line about it; do not read it all out unless she asks.' };
}

export const _test = { written, human };
