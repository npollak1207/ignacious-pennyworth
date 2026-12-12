// Speaking up in the moment, while she has the app open and is not in the middle of anything: something real is
// about to happen, or just did, and he notices the way a friend in the room would. One short line next to him on
// her screen (the app plays a soft sound; nothing is said out loud).
//   - one of her events starts in a few minutes
//   - her phone's battery is low (and not charging)
//   - it is very late and she is still up
//   - she has been in the app a long while
//   - the weather just turned (rain, snow, a storm)
// Each thing only once (per event, per day, per turn of the weather), at most one line every 20 minutes and a
// handful a day. The app asks every couple of minutes while it is open and she is idle.
import { config } from './config.js';
import { quickText, spendToday } from './gemini.js';
import { situationLines } from './situation.js';
import { calendarEvents } from './calendar.js';
import { weatherKindNow } from './weather.js';
import { parts } from './clock.js';
import { dataPath, readJSON, writeJSON, clip, log, noEmoji } from './util.js';

const FILE = () => dataPath('aware.json');
const GAP = 20 * 60_000;
const PER_DAY = 6;
const FACES = new Set(['happy', 'love', 'excited', 'curious', 'shy', 'proud', 'sleepy', 'drowsy', 'surprised', 'silly', 'worried']);
const TURNS = new Set(['rain', 'snow', 'storm', 'thunder', 'drizzle', 'sleet']);

export const awareHooks = { write: (o) => quickText(o), weather: () => weatherKindNow(), events: () => calendarEvents() };

// What is worth a word right now, if anything: { key, fact } (the fact is for him, in plain words).
export function trigger({ battery = null, sessionMs = 0 } = {}, st, now = Date.now()) {
  const c = config();
  const p = parts(new Date(now), c.timezone);
  const used = (k) => !!st.used?.[k];
  // an event about to start
  for (const e of awareHooks.events() || []) {
    if (e.allDay) continue;
    const t = Date.parse(e.start);
    const mins = (t - now) / 60000;
    if (mins < 2 || mins > 15) continue;
    const key = `ev:${e.id || ''}:${e.start}:${clip(e.title || '', 40)}`;
    if (used(key)) continue;
    return { key, fact: `Her calendar: "${clip(e.title || 'something', 80)}" starts in ${Math.round(mins)} minutes${e.location ? ` (at ${clip(e.location, 60)})` : ''}.` };
  }
  // her phone's battery
  if (battery && Number.isFinite(+battery.level) && !battery.charging) {
    const pct = Math.round(+battery.level * 100);
    if (pct <= 5 && !used(`bat5:${p.date}`)) return { key: `bat5:${p.date}`, fact: `Her phone's battery is at ${pct}% and not charging. It may switch off soon.` };
    if (pct <= 15 && !used(`bat:${p.date}`)) return { key: `bat:${p.date}`, fact: `Her phone's battery is down to ${pct}% and not charging.` };
  }
  // very late
  const hour = p.hh + p.mm / 60;
  if (hour >= 0.5 && hour < 4.5 && !used(`late:${p.date}`)) return { key: `late:${p.date}`, fact: `It is ${p.hh}:${String(p.mm).padStart(2, '0')} at night and she is still up, here with you.` };
  // a long while in the app
  if (sessionMs >= 50 * 60_000) {
    const key = `long:${p.date}:${Math.floor(p.hh / 3)}`;
    if (!used(key)) return { key, fact: `She has had the app open for about ${Math.round(sessionMs / 60_000)} minutes straight.` };
  }
  // the weather turned
  const kind = awareHooks.weather();
  if (kind && st.wx && kind !== st.wx && TURNS.has(kind)) {
    const key = `wx:${kind}:${p.date}:${p.hh}`;
    if (!used(key)) return { key, fact: `The weather outside just turned: it is now ${kind} (it was ${st.wx}).` };
  }
  return null;
}

export async function aware({ battery = null, sessionMs = 0, now = Date.now() } = {}) {
  const c = config();
  const st = readJSON(FILE(), { at: 0, day: '', count: 0, used: {}, wx: '' });
  const day = parts(new Date(now), c.timezone).date;
  if (st.day !== day) Object.assign(st, { day, count: 0 });
  // (forget what was used more than two days ago)
  for (const [k, at] of Object.entries(st.used || {})) if (now - at > 2 * 86400_000) delete st.used[k];
  const t = now - (st.at || 0) >= GAP && st.count < PER_DAY && !spendToday().sleepy ? trigger({ battery, sessionMs }, st, now) : null;
  st.wx = awareHooks.weather() || st.wx;
  if (!t) {
    writeJSON(FILE(), st);
    return { text: '' };
  }
  st.used = { ...(st.used || {}), [t.key]: now };
  let r = null;
  try {
    const raw = await awareHooks.write({
      kind: 'aware',
      json: true,
      maxOutputTokens: 300,
      system: `You are ${c.bearName}, a warm, gently playful teddy bear who lives in ${c.herName}'s phone and loves her dearly. You notice things, the way a friend in the room does.`,
      prompt: `${situationLines({ now, hello: false }).join('\n')}

Just now: ${t.fact}
${c.herName} has the app open but isn't talking to you. Say ONE short thing about it, at most 16 words, the way a caring friend in the room would mention it in passing (helpful, never nagging or bossy; light). No emoji, no stage directions.
Also pick the look on your face: one of ${[...FACES].join(', ')}.
Answer with JSON only: {"text": "...", "face": "..."}`,
    });
    r = JSON.parse(String(raw || '').replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch (e) {
    log('noticing: could not write it', clip(e.message, 120));
  }
  const text = clip(noEmoji(String(r?.text || '')).replace(/\[\[[^\]]*\]\]/g, '').replace(/\s+/g, ' ').trim(), 200);
  if (text) Object.assign(st, { at: now, count: st.count + 1 });
  writeJSON(FILE(), st);
  return text ? { text, face: FACES.has(r?.face) ? r.face : 'curious', about: t.key.split(':')[0] } : { text: '' };
}
