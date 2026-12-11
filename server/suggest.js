// Reply suggestions: after his typed answer, two or three short things she might tap to say next ("Make it
// vegetarian", "Add them to my shopping list"), like the chips under an AI chat's answer. The quick model picks
// them from the last few lines (a fraction of a cent); none when nothing useful fits (just chatting).
import { ai, record, textOf, spendToday } from './gemini.js';
import { config } from './config.js';
import { currentTurns as recentTurns } from './chats.js';
import { clip, log } from './util.js';

export const suggestHooks = { generate: (req) => ai.models.generateContent(req) };

export async function suggestReplies() {
  const c = config();
  if (c.chatSuggestions === false || spendToday().sleepy) return [];
  const turns = recentTurns(8).filter((t) => typeof t.media !== 'string');
  const last = turns.at(-1);
  if (!last || last.role === 'user') return [];
  const lines = turns.slice(-6).map((t) => `${t.role === 'user' ? 'Her' : 'Him'}: ${clip(t.text, t === last ? 2500 : 500)}`);
  const prompt = `This is a chat between her and ${c.bearName || 'her teddy bear'}, the AI teddy bear she talks to (he can look things up, keep her lists, write messages and documents, draw, make songs, set timers).

${lines.join('\n')}

Suggest up to 3 short things she might tap to say next, in her own voice (first person), each at most 6 words: useful follow-ups to his last answer (go deeper, change it, do something with it: "Make it vegetarian", "Add them to my shopping list", "What about on a budget?"). Not things he already covered, not thanks or greetings, nothing about feelings. If his last message is just chatting or there is nothing useful to follow up, return an empty list.
Answer with a JSON array of strings only.`;
  const model = c.models.fast;
  try {
    const resp = await suggestHooks.generate({
      model,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: { responseMimeType: 'application/json', responseSchema: { type: 'ARRAY', items: { type: 'STRING' } }, maxOutputTokens: 200, thinkingConfig: { thinkingLevel: 'LOW' } },
    });
    record('suggest', model, resp.usageMetadata);
    // (now and then the model puts a sentence before the list: take the list itself)
    const raw = textOf(resp) || '[]';
    let arr;
    try {
      arr = JSON.parse(raw);
    } catch {
      const m = /\[[\s\S]*\]/.exec(raw);
      arr = m ? JSON.parse(m[0]) : [];
    }
    return (Array.isArray(arr) ? arr : [])
      .map((x) => clip(String(x || '').replace(/\s+/g, ' ').replace(/^["'“]|["'”]$/g, '').trim(), 48))
      .filter((x) => x && x.split(' ').length <= 8)
      .slice(0, 3);
  } catch (e) {
    log('reply suggestions failed', clip(e.message, 120));
    return [];
  }
}
