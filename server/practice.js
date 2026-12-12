// After a language practice conversation (the 'language' mode, modes.js): the words and phrases worth learning
// from it become quiz cards in a deck for that language ("Spanish words"), and she gets a short note with the
// one thing most worth remembering. Kept: when the last one was done (data/practice.json), so a conversation is
// only gone through once.
import { dataPath, readJSON, writeJSON, clip, log } from './util.js';
import { onConversationEnd } from './loops.js';
import { currentMode } from './modes.js';
import { history } from './memory.js';
import { quickText } from './gemini.js';
import { addCards } from './study.js';
import { deliver } from './moments.js';

const FILE = () => dataPath('practice.json');
export const practiceHooks = { write: (o) => quickText(o), deliver: (n) => deliver(n), history: () => history() };

export async function afterPractice({ now = Date.now() } = {}) {
  const m = currentMode(now);
  if (m?.mode !== 'language') return null;
  const st = readJSON(FILE(), {});
  const since = Math.max(Date.parse(st.lastAt || 0) || 0, m.since || 0, now - 3 * 3600_000);
  const turns = practiceHooks
    .history()
    .filter((t) => Date.parse(t.at) > since && (t.role === 'user' || t.role === 'bear') && typeof t.media !== 'string' && String(t.text || '').trim());
  if (turns.filter((t) => t.role === 'user').length < 2) return null;
  writeJSON(FILE(), { lastAt: new Date(now).toISOString() });
  const talk = turns.map((t) => `${t.role === 'user' ? 'Her' : 'Him'}: ${clip(t.text, 500)}`).join('\n');
  const prompt = `This was a language practice conversation between her (a learner) and her teddy-bear tutor. What she is practising: ${m.topic || 'a language'}.
<<<
${clip(talk, 20_000)}
>>>
Pick up to 8 words or short phrases in the language she is practising, from this conversation, that she would do well to learn: ones that were new to her, ones she got wrong or asked about, and useful everyday ones. Skip ones she clearly knows already. Each becomes a quiz card: q is the meaning in English, a is the word or phrase in the language (with the article for nouns where the language has them).
Also: the one thing most worth remembering from it, as one short friendly line in English (a correction of something she said, or a useful phrase, quoting the words in the language).
Return JSON: {"language": "the language's name in English", "cards": [{"q": "...", "a": "..."}], "remember": "..."}
If there is nothing in the language in it, return {"cards": []}.`;
  let j;
  try {
    j = JSON.parse(await practiceHooks.write({ prompt, kind: 'practice', json: true, maxOutputTokens: 1500 }));
  } catch (e) {
    log('practice recap failed', clip(e.message, 120));
    return null;
  }
  const lang = clip(String(j.language || m.topic.split(/[,(;:]/)[0] || '').trim(), 30);
  const cards = (Array.isArray(j.cards) ? j.cards : []).slice(0, 8);
  if (!lang || !cards.length) return null;
  const r = addCards({ deck: `${lang} words`, cards });
  const remember = clip(String(j.remember || '').trim(), 220);
  const text = `${r.made ? `From our ${lang} practice: ${r.made} new ${r.made === 1 ? 'word' : 'words and phrases'} in your quiz cards. ` : ''}${remember}`.trim();
  if (text) await practiceHooks.deliver({ kind: 'note', text }).catch(() => {});
  log('practice recap', lang, r.made);
  return { lang, made: r.made, remember };
}

export function initPractice() {
  onConversationEnd(afterPractice);
}
