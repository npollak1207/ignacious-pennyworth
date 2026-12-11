// Deep research: for a question that needs more than one search ("compare these three prams", "what should I
// know before adopting a rescue dog"), he goes off and looks properly while they keep talking.
// 1. plans four to six focused searches (fast model)
// 2. runs them side by side with Google Search, keeping what each found and where it came from
// 3. writes a report (the chat model): a short answer first, then sections, citing the sources by number
// It takes a minute or two. The report goes into the conversation and onto her screen, and he tells her it is
// ready (out loud if they are talking, otherwise a notification). Capped per day; never past the daily budget.
import { ai, record, textOf, assertBudget } from './gemini.js';
import { config } from './config.js';
import { saveMedia, publicItem, historyText } from './media.js';
import { sourcesFrom, landSources } from './web.js';
import { addMediaTurn } from './memory.js';
import { channels, deliver } from './moments.js';
import { dataPath, readJSON, writeJSON, clip, log, today, noEmoji } from './util.js';

const FILE = () => dataPath('research.json');
const PER_DAY = 6;
const running = new Set();

function countToday() {
  const d = readJSON(FILE(), {});
  return d[today(config().timezone)] || 0;
}
function bump() {
  const d = readJSON(FILE(), {});
  const k = today(config().timezone);
  writeJSON(FILE(), { [k]: (d[k] || 0) + 1 });
}

// For tests: the model calls can be swapped.
export const researchHooks = { generate: (req) => ai.models.generateContent(req), done: null };

async function plan(question, context) {
  const model = config().models.fast;
  const resp = await researchHooks.generate({
    model,
    contents: [{ role: 'user', parts: [{ text: `Plan the web searches for researching this properly.\nQuestion: ${question}${context ? `\nWhat matters to her: ${context}` : ''}\nToday is ${today(config().timezone)}.\nReturn JSON: {"searches": ["...", ...]} with 4 to 6 focused, different searches that together cover the question (facts, options, prices or numbers, recent news, downsides or safety, what experts or reviewers say).` }] }],
    config: { responseMimeType: 'application/json', maxOutputTokens: 800, thinkingConfig: { thinkingLevel: 'LOW' } },
  });
  record('research', model, resp.usageMetadata);
  let list = [];
  try {
    list = JSON.parse(textOf(resp)).searches;
  } catch {}
  list = (Array.isArray(list) ? list : []).map((q) => clip(String(q).trim(), 200)).filter(Boolean).slice(0, 6);
  return list.length ? list : [question];
}

async function search(q) {
  const model = config().models.fast;
  const resp = await researchHooks.generate({
    model,
    contents: [{ role: 'user', parts: [{ text: `Search the web and report what you find about: ${q}\nBe specific: names, numbers, prices, dates, and where sources disagree. Plain notes, no introduction.` }] }],
    config: { tools: [{ googleSearch: {} }], maxOutputTokens: 2000, thinkingConfig: { thinkingLevel: 'LOW' } },
  });
  record('research', model, resp.usageMetadata);
  const { sources } = sourcesFrom(resp.candidates?.[0]?.groundingMetadata);
  return { q, notes: textOf(resp).trim(), sources };
}

async function write(question, context, found) {
  // Every source gets one number across all the searches.
  const sources = [];
  const num = (s) => {
    let i = sources.findIndex((x) => x.url === s.url || x.title === s.title);
    if (i < 0) i = sources.push(s) - 1;
    return i + 1;
  };
  const notes = found.map((f) => `## Search: ${f.q}\nSources: ${f.sources.map((s) => `[${num(s)}] ${s.title}`).join(', ') || 'none'}\n${clip(f.notes, 5000)}`).join('\n\n');
  const c = config();
  let model = c.models.chat;
  const req = (m) =>
    researchHooks.generate({
      model: m,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Write a research report for ${c.herName} from these notes.\nHer question: ${question}${context ? `\nWhat matters to her: ${context}` : ''}\n\n${notes}\n\nFormat (Markdown):\nSUMMARY: two or three plain sentences that answer her question directly (this line is read aloud, so no brackets or numbers in it)\n# A short title\n**In short:** the answer, in a few sentences\n## Sections that cover what she needs (options compared in a table if there are several; costs; things to watch out for)\n## What I'd do: a clear suggestion, if one fits\nCite sources as [1], [2] after the facts they support. Only use facts from the notes; if the notes disagree or are thin, say so. Warm but clear; British spelling. About 400 to 800 words.`,
            },
          ],
        },
      ],
      config: { maxOutputTokens: 6000, thinkingConfig: { thinkingLevel: 'MEDIUM' } },
    });
  let resp;
  try {
    resp = await req(model);
  } catch (e) {
    if (model === c.models.fast) throw e;
    log('research: writing with the fast model:', clip(e.message, 120));
    model = c.models.fast;
    resp = await req(model);
  }
  record('research', model, resp.usageMetadata);
  const text = noEmoji(textOf(resp).trim());
  const m = /^\s*SUMMARY:\s*(.+?)\n([\s\S]*)$/i.exec(text);
  const summary = clip((m ? m[1] : '').trim(), 600);
  const markdown = (m ? m[2] : text).trim();
  return { summary, markdown, sources };
}

export async function runResearch({ question, context = '' }) {
  const t0 = Date.now();
  const searches = await plan(question, context);
  const found = (await Promise.all(searches.map((q) => search(q).catch((e) => (log('research search failed', clip(e.message, 120)), null))))).filter(Boolean);
  if (!found.length) throw new Error('Every search failed');
  const { summary, markdown, sources } = await write(question, context, found);
  const title = clip(/^#\s+(.+)$/m.exec(markdown)?.[1] || question, 120);
  const card = { question: clip(question, 300), title, summary, markdown, sources: sources.slice(0, 20), searches };
  const item = saveMedia(
    { kind: 'report', title, card, line: `[A research report he wrote for her: "${title}"]\nShort answer: ${summary}\n${clip(markdown, 2600)}` },
    [{ name: 'report.md', mime: 'text/markdown', buf: Buffer.from(`${markdown}\n\n## Sources\n${sources.map((s, i) => `${i + 1}. [${s.title}](${s.url})`).join('\n')}\n`) }],
  );
  // The real addresses behind Google's redirect links (so the report's links last).
  await landSources({ ...item, sources: item.card.sources }).catch(() => {});
  log('research done', `${Math.round((Date.now() - t0) / 1000)}s`, `${searches.length} searches`, `${sources.length} sources`);
  return { item, summary, title };
}

const RESEARCH_DECL = (mode) => ({
  name: 'research',
  description:
    'Look into something properly: several web searches, then a written report with sources that appears on her screen. For bigger questions where one quick search is not enough (comparing products or options, planning a trip, understanding a health or money topic, anything she wants "looked into"). Takes a minute or two and runs in the background while you keep talking; you get a note when it is ready. For a quick fact, just answer (Google Search).',
  ...(mode === 'live' ? { behavior: 'NON_BLOCKING' } : {}),
  parametersJsonSchema: {
    type: 'object',
    properties: {
      question: { type: 'string', description: 'What to find out, in full, with every detail she gave (budget, place, dates, preferences)' },
      context: { type: 'string', description: 'Anything about her that should shape the answer' },
    },
    required: ['question'],
  },
});
export const researchDeclarations = (mode = 'live') => [RESEARCH_DECL(mode)];
export const RESEARCH_TOOLS = new Set(['research']);

// Starts a report and returns at once. `via` is how they are talking (for the conversation record).
export function startResearch({ question = '', context = '' } = {}, { via = 'text' } = {}) {
  question = clip(String(question || '').trim(), 1500);
  if (!question) return { ok: false, error: 'What should you look into? Ask her.' };
  if (running.size >= 2) return { ok: false, error: 'You are already looking into two things; finish those first.' };
  if (countToday() >= PER_DAY) return { ok: false, error: `You have done ${PER_DAY} reports today, which is the daily limit. Answer from a quick search instead.` };
  try {
    assertBudget(0.15);
  } catch {
    return { ok: false, error: 'There is not enough of the daily budget left for a report today.' };
  }
  bump();
  const job = { question };
  running.add(job);
  runResearch({ question, context: clip(String(context || ''), 800) })
    .then(({ item, summary, title }) => {
      const text = historyText(item);
      addMediaTurn(item.id, text, { via });
      channels().broadcast('media', { item: publicItem(item), text });
      researchHooks.done?.(item);
      // The card (and notification) says it briefly; out loud he gives her the gist.
      const first = /^.*?[.!?](?=\s|$)/.exec(summary)?.[0] || summary;
      return deliver({
        kind: 'note',
        text: clip(`I've finished looking into ${clip(title, 90)}. ${first}`, 260),
        action: { type: 'open_media', id: item.id },
        voiceNote: `The full report with sources is on her screen now. Its short answer: ${summary} Give her the gist in two or three sentences and offer to go through any part of it.`,
      });
    })
    .catch((e) => {
      log('research failed', clip(e.message, 200));
      researchHooks.done?.(null, e);
      return deliver({ kind: 'note', text: `I tried to look into "${clip(question, 80)}" properly, but my searches didn't work just now. Shall I try again in a bit?` });
    })
    .finally(() => running.delete(job));
  return { ok: true, started: true, note: 'Started. Tell her in a few words that you are looking into it properly and will tell her when it is ready (a minute or two); keep chatting meanwhile. Do not guess the findings.' };
}
