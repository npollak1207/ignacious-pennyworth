// A hello when she opens the app, or comes back to it after a while (typed mode: a call has its own hello,
// live.js greeting()). One short line in his voice that fits the moment: the time of day and how he feels at it,
// how long she was away, what was going on (her day, what she is waiting on, what they last talked about), maybe
// one small thing from his own life meanwhile. Her screen shows it next to him (the app moves him to match).
// The next thing she types picks up from it: he knows he already said hello (situation.js helloLine).
import { config } from './config.js';
import { quickText, spendToday } from './gemini.js';
import { situationLines } from './situation.js';
import { history } from './memory.js';
import { dataPath, readJSON, writeJSON, clip, log, noEmoji } from './util.js';

const FILE = () => dataPath('hello.json');
const MIN_GAP = 8 * 60_000; // not more often than this
const FACES = new Set(['happy', 'love', 'excited', 'curious', 'shy', 'proud', 'sleepy', 'drowsy', 'surprised', 'silly']);

// Swappable in tests.
export const helloHooks = { write: (o) => quickText(o) };

function since(now) {
  const last = history().at(-1);
  if (!last) return 'This is the very first time she has opened you.';
  const mins = (now - Date.parse(last.at)) / 60000;
  return mins < 30 ? 'You were talking a little while ago.' : mins < 180 ? `You last talked about ${Math.round(mins / 10) * 10} minutes ago.` : mins < 60 * 36 ? `You last talked ${Math.round(mins / 60)} hours ago.` : `You last talked ${Math.round(mins / 1440)} days ago.`;
}

// He just came over from another of her screens (presence.js): when a written hello is not due, one of these.
const HOPS = [
  (k) => `Hopped over from your ${k}. Right here.`,
  (k) => `Followed you over from your ${k}.`,
  (k) => `And here I am, fresh off your ${k}.`,
  (k) => `Beamed across from your ${k}. Hello again.`,
];
const hopLine = (kind, now) => HOPS[Math.floor(now / 60_000) % HOPS.length](kind === 'Mac' ? 'Mac' : kind || 'other screen');

// away: how long the app was closed or in the background (ms, from the app); doing: his pastime then; senses: a
// few words from the camera (when she switched that on); hop: { fromKind } when he just came over from another
// of her screens.
export async function hello({ away = 0, doing = null, senses = '', hop = null, now = Date.now() } = {}) {
  const st = readJSON(FILE(), { at: 0, text: '', recent: [] });
  const fromKind = hop && typeof hop.fromKind === 'string' ? clip(hop.fromKind, 12) : '';
  if (now - (st.at || 0) < MIN_GAP || spendToday().sleepy) {
    if (fromKind && now - (st.hopAt || 0) > 90_000) {
      writeJSON(FILE(), { ...st, hopAt: now });
      return { text: hopLine(fromKind, now), face: 'happy', hop: true };
    }
    return { text: '', why: now - (st.at || 0) < MIN_GAP ? 'soon' : 'sleepy' };
  }
  const c = config();
  const awayText = !(+away > 0) ? '' : away < 3600_000 ? `She was away from the app for about ${Math.max(1, Math.round(away / 60000))} minutes.` : away < 36 * 3600_000 ? `She was away from the app for about ${Math.round(away / 3600_000)} hours.` : `She was away from the app for ${Math.round(away / 86400_000)} days.`;
  const prompt = `${situationLines({ now, senses, doing, hello: false }).join('\n')}

${since(now)} ${awayText}${fromKind ? `\nYou have just hopped over from her ${fromKind}, where she was with you a few minutes ago, onto this screen: you may say so, playfully.` : ''}
Your last few hellos (say something different): ${(st.recent || []).map((t) => `«${t}»`).join(' ') || '(none yet)'}

${c.herName} has just opened the app and you are there on her screen. Say hello the way a dear friend looks up when someone they love comes in: ONE short sentence, at most 18 words, in your own voice, fitting the time of day and how you feel. You may pick up ONE thing (something from before, her day, what she is waiting on, or one small thing you did while she was away), or simply be glad to see her. No questions that need a long answer; no emoji; no stage directions.
Also pick the look on your face: one of ${[...FACES].join(', ')}.
Answer with JSON only: {"text": "...", "face": "..."}`;
  let r = null;
  // (an answer cut off half-way, so not whole JSON, is asked for once more, with more room)
  for (let tries = 0; !r && tries < 2; tries++) {
    try {
      const raw = await helloHooks.write({
        kind: 'hello',
        json: true,
        maxOutputTokens: tries ? 800 : 300,
        system: `You are ${c.bearName}, a cuddly, warm, gently playful teddy bear who lives in ${c.herName}'s phone and loves her dearly; ${c.creatorName ? `${c.creatorName} made you for her. ` : ''}A little old-fashioned, honest, never gushing.`,
        prompt,
      });
      r = JSON.parse(String(raw || '').replace(/^```(?:json)?\s*|\s*```$/g, ''));
    } catch (e) {
      if (e instanceof SyntaxError && !tries) continue;
      log('hello failed', clip(e.message, 120));
      return { text: '' };
    }
  }
  if (!r) return { text: '' };
  const text = clip(noEmoji(String(r?.text || '')).replace(/\[\[[^\]]*\]\]/g, '').replace(/\s+/g, ' ').trim(), 200);
  if (!text) return { text: '' };
  const face = FACES.has(r?.face) ? r.face : 'happy';
  writeJSON(FILE(), { ...st, at: now, text, recent: [...(st.recent || []), text].slice(-5) });
  return { text, face };
}
