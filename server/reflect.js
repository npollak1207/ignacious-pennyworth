// He looks back, after each conversation and every night.
// - After a conversation (voice ends, or a typed chat goes quiet): his life map takes in what was new, and a
//   cheap review of his replies feeds his "how I talk with her" notebook, marks the things he meant to do as
//   done, logs what she asked for that he couldn't do, and notes which offered ideas she said yes or no to.
// - Nightly (03:00 in her timezone, if the computer is awake before 08:00): the life map is refreshed from
//   everything, once a week recurring needs are looked for, and he writes a short reflection with intentions
//   for the new day: something to ask, something to mention, something kind to do, and maybe an idea to offer
//   (only when the week's one proactive offer is still free). Intentions feed the morning hello and the day's
//   conversations, and are used up or expire. Stored in data/intentions.json.
import { config } from './config.js';
import { dataPath, readJSON, writeJSON, id as newId, clip, log, noEmoji } from './util.js';
import { parts, zonedToDate } from './clock.js';
import { spendToday } from './gemini.js';
import { routine, setChannel } from './moments.js';
import { onConversationEnd } from './loops.js';
import { updateLifemap, lifemapBrief } from './lifemap.js';
import { reviewConversation, talkbookLines } from './talkbook.js';
import { logGap, spotPatterns, gapsBrief, needsBrief, answersFromReview } from './gaps.js';
import { canOffer, recordOffer, ideaKey, declinedIdeas, wasDeclined, offers } from './offers.js';
import { diary, history, writeDiaryEntry } from './memory.js';

const FILE = dataPath('intentions.json');
const KINDS = ['ask', 'mention', 'kind', 'offer'];
// How many days an intention lasts: a question can wait a day; a mention or a kindness is for today.
const LASTS = { ask: 2, mention: 1, kind: 1, offer: 3 };

const load = () => {
  const d = readJSON(FILE, {});
  return { day: d.day || null, reflection: d.reflection || '', items: Array.isArray(d.items) ? d.items : [], madeAt: d.madeAt || null };
};
const save = (d) => writeJSON(FILE, { ...d, items: d.items.slice(-24) });

const addDays = (dateStr, n) => {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export function activeIntentions({ now = Date.now() } = {}) {
  return load().items.filter((x) => !x.used && Date.parse(x.expires) > now && Date.parse(x.from || 0) <= now);
}

export function intentionsState() {
  const d = load();
  return { day: d.day, reflection: d.reflection, items: d.items.slice(-12) };
}

// For the conversation's "right now": what he meant to do today.
export function intentionsLine({ now = Date.now() } = {}) {
  const list = activeIntentions({ now });
  if (!list.length) return '';
  const word = { ask: 'Ask', mention: 'Mention', kind: 'Kindness', offer: 'Offer (only if the moment is right and she seems open to it)' };
  return `What you meant to do today, from last night's reflection (weave in at most one at a time, only when it fits naturally, never as a list):\n${list.map((x) => `- ${word[x.kind] || 'Do'}: ${x.text}`).join('\n')}`;
}

// Marks intentions done (by id). An offer that was made counts as the week's proactive offer.
export function markUsed(ids, { now = Date.now() } = {}) {
  const d = load();
  let n = 0;
  for (const x of d.items) {
    if (!ids.includes(x.id) || x.used) continue;
    x.used = true;
    x.usedAt = new Date(now).toISOString();
    n++;
    if (x.kind === 'offer') recordOffer({ kind: 'reflection', key: x.key || ideaKey(x.text), text: x.text, now, force: true });
  }
  if (n) save(d);
  return n;
}

// Keeps the model's intentions that are well formed, safe and not already said no to. Pure.
export function cleanIntentions(raw, { day, tz, now = Date.now(), offerAllowed = true } = {}) {
  const out = [];
  let offered = false;
  for (const x of Array.isArray(raw) ? raw : []) {
    const kind = KINDS.includes(x?.kind) ? x.kind : null;
    const text = clip(noEmoji(String(x?.text || '').replace(/\s+/g, ' ').trim()), 220);
    if (!kind || text.length < 8) continue;
    if (kind === 'offer') {
      if (!offerAllowed || offered || wasDeclined(text) || (x.about && wasDeclined(String(x.about)))) continue;
      offered = true;
    }
    if (out.some((o) => o.text.toLowerCase() === text.toLowerCase())) continue;
    const from = zonedToDate(`${day}T05:00`, tz);
    const expires = zonedToDate(`${addDays(day, LASTS[kind])}T04:00`, tz);
    out.push({ id: newId('i'), kind, text, ...(x.about ? { about: clip(String(x.about), 80) } : {}), ...(kind === 'offer' ? { key: ideaKey(x.about || text) } : {}), day, from: from.toISOString(), expires: expires.toISOString(), used: false, at: new Date(now).toISOString() });
    if (out.length >= 4) break;
  }
  return out;
}

// Swappable in tests: the reflection itself.
export const reflector = {
  async ask({ prompt }) {
    const { quickText } = await import('./gemini.js');
    const raw = await quickText({ kind: 'reflect', json: true, maxOutputTokens: 4000, prompt });
    return JSON.parse(String(raw || '{}').replace(/^```(?:json)?\s*|\s*```$/g, '').trim());
  },
};

export async function reflectNightly({ now = Date.now() } = {}) {
  const c = config();
  const tz = c.timezone;
  const today = parts(new Date(now), tz).date; // the new day (it runs after midnight)
  const yesterday = addDays(today, -1);
  await updateLifemap({ nightly: true, now }).catch((e) => log('nightly life map failed', clip(e.message, 120)));
  if (parts(new Date(now), tz).dow === 6 || !readJSON(dataPath('gaps.json'), {}).lastPatternsAt) await spotPatterns({ now }).catch(() => null);
  const { history, diary } = await import('./memory.js');
  const isDay = (iso, d) => iso && parts(new Date(iso), tz).date === d;
  const talk = history()
    .filter((t) => isDay(t.at, yesterday) || isDay(t.at, today))
    .map((t) => `${t.role === 'user' ? c.herName : 'You'}: ${clip(t.text, 300)}`);
  let used = 0;
  const kept = [];
  for (let i = talk.length - 1; i >= 0 && used < 5000; i--) {
    kept.unshift(talk[i]);
    used += talk[i].length;
  }
  const notes = diary().filter((d) => isDay(d.at, yesterday)).map((d) => `- ${clip(d.text, 300)}`);
  let cal = '';
  try {
    const { calendarTool } = await import('./calendar.js');
    const r = calendarTool({ day: today, range: 'week' }, now);
    if (r.ok) cal = r.days.slice(0, 3).map((d) => `- ${d.day}: ${d.events.map((e) => `${e.title} (${e.when})`).join('; ') || 'nothing'}`).join('\n');
  } catch {}
  const leftover = load().items.filter((x) => !x.used && x.kind === 'ask' && Date.parse(x.expires) > now).map((x) => `- ${x.text}`);
  const offerAllowed = canOffer({ now }) && config().proactive?.ideas !== false;
  const { listSkills } = await import('./skills.js');
  const skills = listSkills().filter((s) => s.live).map((s) => `- ${s.name}: ${clip(s.description, 100)}`).join('\n');
  const prompt = `You are ${c.bearName}, a warm teddy-bear companion who lives on ${c.herName}'s phone. It is the middle of the night; ${c.herName} is asleep. Look back on ${yesterday} and plan a little for today (${today}).
Yesterday's conversations:
${kept.join('\n') || '(you did not talk yesterday)'}
Your diary:
${notes.join('\n') || '- (nothing)'}
Your map of her life:
${clip(lifemapBrief({ now }) || '(empty)', 3500)}
Her calendar for the next days:
${cal || '- (not connected)'}
${leftover.length ? `Questions you meant to ask and haven't yet:\n${leftover.join('\n')}\n` : ''}Your notes on how to talk with her:
${talkbookLines().join('\n') || '- (none yet)'}
Your skills:
${skills || '- none'}
${offerAllowed ? `Things you couldn't do for her lately:\n${gapsBrief() || '- none'}\nNeeds that keep coming up:\n${needsBrief() || '- none'}\nIdeas she said no to (never offer these):\n${declinedIdeas().map((x) => `- ${x}`).join('\n') || '- none'}` : ''}

Write a short private reflection (two or three sentences, first person), then at most 3 intentions for today, each one short sentence in your own voice:
- "ask": something to ask her about (how something went, something she is waiting on), only if it is still open;
- "mention": something to remember to mention (a date coming up, something from her calendar, a thing she'd want to know);
- "kind": something kind to do (a word of encouragement before something hard, remembering a small thing she likes).
${offerAllowed ? '- "offer": ONLY if a need or gap clearly calls for it, one small thing you could build for her (or an ability for yourself), with "about" naming it in a few words.\n' : ''}Only real, specific intentions grounded in the material; fewer is fine; no emoji. Don't repeat what is already planned on her calendar reminders.
Answer with JSON only: {"reflection": "...", "intentions": [{"kind": "ask" | "mention" | "kind"${offerAllowed ? ' | "offer"' : ''}, "text": "...", "about": "..."}]}`;
  let r;
  try {
    r = await reflector.ask({ prompt });
  } catch (e) {
    log('nightly reflection failed', clip(e.message, 120));
    return null;
  }
  const items = cleanIntentions(r?.intentions, { day: today, tz, now, offerAllowed });
  const d = load();
  // Questions still open from yesterday stay; everything else from before is replaced.
  d.items = [...d.items.filter((x) => !x.used && x.kind === 'ask' && Date.parse(x.expires) > now), ...items];
  d.day = today;
  d.reflection = clip(noEmoji(String(r?.reflection || '').trim()), 600);
  d.madeAt = new Date(now).toISOString();
  save(d);
  log('nightly reflection', `${items.length} intentions`);
  return { reflection: d.reflection, items };
}

// ---------- after each conversation ----------
let running = null;
export async function afterConversation({ now = Date.now() } = {}) {
  if (running) return running;
  running = (async () => {
    if (spendToday().sleepy) return null;
    const c = config();
    await updateLifemap({ now }).catch((e) => log('life map update failed', clip(e.message, 120)));
    const { history } = await import('./memory.js');
    const { talkbookState } = await import('./talkbook.js');
    const since = talkbookState().lastReviewAt;
    const turns = history()
      .filter((t) => !since || t.at > since)
      .slice(-40);
    if (turns.filter((t) => t.role !== 'user').length < 2) return null;
    const { listSkills } = await import('./skills.js');
    const skills = listSkills()
      .filter((s) => s.live)
      .map((s) => `- ${s.name}: ${clip(s.description, 90)}`)
      .join('\n');
    const recentOffers = offers()
      .filter((o) => !o.answer && now - Date.parse(o.at) < 7 * 86400_000)
      .map((o) => `"${clip(o.text, 120)}"`)
      .join('; ');
    const review = await reviewConversation({ turns, herName: c.herName, bearName: c.bearName.split(/\s+/)[0], intentions: activeIntentions({ now }).map((x) => ({ id: x.id, text: x.text })), knows: lifemapBrief({ now }), skills, offered: recentOffers, now });
    if (!review) return null;
    const ids = Array.isArray(review.used) ? review.used.map(String) : [];
    if (ids.length) markUsed(ids, { now });
    for (const u of (Array.isArray(review.unserved) ? review.unserved : []).slice(0, 3)) logGap({ kind: 'unserved', text: String(u), now });
    answersFromReview({ declined: Array.isArray(review.declined) ? review.declined.map(String) : [], accepted: Array.isArray(review.accepted) ? review.accepted.map(String) : [], now });
    return review;
  })().finally(() => {
    running = null;
  });
  return running;
}

onConversationEnd((o) => afterConversation(o));

// Typed chats go in his diary too (a call writes its own entry when it ends: live.js), so his diary, the morning
// hello, bedtime and the nightly reflection know about them: what was typed since his last entry, once there is
// a real conversation in it, at most one entry every two hours.
export async function typedDiary({ now = Date.now() } = {}) {
  const d = diary();
  const lastAt = d.length ? Date.parse(d.at(-1).at) || 0 : 0;
  if (now - lastAt < 2 * 3600_000 || spendToday().sleepy) return null;
  const turns = history().filter((t) => t.via === 'text' && Date.parse(t.at) > lastAt);
  if (turns.length < 6 || turns.filter((t) => t.role === 'user').length < 3) return null;
  return writeDiaryEntry(turns.slice(-40));
}
onConversationEnd((o) => typedDiary(o));
setChannel('intentionsToday', () => intentionsLine());

routine('nightly-reflect', {
  at: '03:00',
  windowMin: 300,
  enabled: () => config().proactive?.reflect !== false && !spendToday().sleepy,
  run: async () => {
    await reflectNightly();
  },
});
