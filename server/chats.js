// Chats: she can start a new chat whenever she likes, and look back at the earlier ones. The conversation is still
// one history (memory/history.json); a chat is a stretch of it. "New chat" closes the stretch so far (named and
// summed up by the fast model, in the background) and the next one starts empty: his replies see only the current
// chat's lines. He still remembers the earlier ones: his memories, the summaries of her last few chats (in his
// context), and recall, which searches everything the two of them ever said.
// Kept in data/memory/chats.json: { since: when the current chat began (null: since the very start), chats: [...] }.
import { dataPath, readJSON, writeJSON, clip, id as newId, log } from './util.js';
import { history, recentTurns } from './memory.js';
import { config } from './config.js';
import { ai, record, textOf, spendToday } from './gemini.js';
import { channels } from './moments.js';

const FILE = dataPath('memory', 'chats.json');
const MAX_CHATS = 400;
const load = () => readJSON(FILE, { since: null, chats: [] });
const save = (st) => writeJSON(FILE, st);

// Swappable in tests: the fast model's naming of a chat.
// project(): the project open now (projects.js), so a chat closed in it belongs to it.
export const chatHooks = { generate: (req) => ai.models.generateContent(req), project: () => null };

// When the current chat began (ISO), or null when there has never been a new chat.
export const chatSince = () => load().since;
const inCurrent = (t, since = chatSince()) => !since || t.at >= since;

// The last n lines of the current chat (what his replies see).
export function currentTurns(n = 24) {
  const since = chatSince();
  return recentTurns(n).filter((t) => inCurrent(t, since));
}

// The time range of a chat: 'current', or a past chat's id. null when there is no such chat.
export function chatRange(which = 'current') {
  const st = load();
  if (!which || which === 'current') return { from: st.since, to: null, current: true };
  const c = st.chats.find((x) => x.id === which);
  return c ? { from: c.start, to: c.end, current: false, title: c.title } : null;
}

// Her chats for the list, newest first: the current one, then the earlier ones with their titles and summaries.
export function listChats() {
  const st = load();
  const h = history();
  const cur = h.filter((t) => inCurrent(t, st.since));
  const firstHers = cur.find((t) => t.role === 'user');
  return {
    current: { id: 'current', start: st.since || cur[0]?.at || null, turns: cur.length, last: cur.at(-1)?.at || null, preview: firstHers ? clip(firstHers.typed || firstHers.text, 90) : '', project: chatHooks.project?.() || null },
    chats: st.chats
      .slice()
      .reverse()
      .map(({ id, title, summary, start, end, turns, project }) => ({ id, title, summary, start, end, turns, project: project || null })),
  };
}

// Starts a new chat. The chat so far (if she said anything in it) becomes an earlier chat, named in the background.
export function newChat() {
  const st = load();
  const h = history();
  const cur = h.filter((t) => inCurrent(t, st.since));
  const now = new Date().toISOString();
  let closed = null;
  if (cur.some((t) => t.role === 'user')) {
    const firstHers = cur.find((t) => t.role === 'user');
    const project = chatHooks.project?.() || null;
    closed = { id: newId('c'), start: st.since || cur[0].at, end: now, turns: cur.length, title: clip((firstHers.typed || firstHers.text).replace(/\s+/g, ' '), 48), summary: '', named: false, ...(project ? { project } : {}) };
    st.chats.push(closed);
    while (st.chats.length > MAX_CHATS) st.chats.shift();
  }
  st.since = now;
  save(st);
  log('new chat', closed ? `(closed ${closed.turns} lines)` : '(the last one was empty)');
  if (closed) nameChat(closed.id).catch((e) => log('naming a chat failed', clip(e.message, 120)));
  channels().broadcast('chats', { since: now });
  return { ok: true, since: now, closed: closed && { id: closed.id, title: closed.title } };
}

// A short title and a summary of a closed chat, from what was said in it.
export async function nameChat(id) {
  const c = load().chats.find((x) => x.id === id);
  if (!c || c.named || spendToday().sleepy) return c;
  const cfg = config();
  const turns = history().filter((t) => t.at >= c.start && t.at < c.end);
  if (!turns.length) return c;
  const lines = turns.slice(-80).map((t) => (t.role !== 'user' && typeof t.media === 'string' ? `(He showed her: ${clip(t.text, 120)})` : `${t.role === 'user' ? 'Her' : 'Him'}: ${clip(t.typed || t.text, 300)}`));
  const model = cfg.models.fast;
  const resp = await chatHooks.generate({
    model,
    contents: [{ role: 'user', parts: [{ text: `A chat between her and ${cfg.bearName || 'her teddy bear'} (an AI teddy bear):\n\n${lines.join('\n')}\n\nGive it a short title (2 to 6 words, like a chat app would: "Dinner ideas for Friday", "Help with a cover letter"), and a summary of 1 to 3 short sentences of what was talked about and anything decided or promised, written about "she" and "he". Answer as JSON.` }] }],
    config: {
      responseMimeType: 'application/json',
      responseSchema: { type: 'OBJECT', properties: { title: { type: 'STRING' }, summary: { type: 'STRING' } }, required: ['title', 'summary'] },
      maxOutputTokens: 400,
      thinkingConfig: { thinkingLevel: 'LOW' },
    },
  });
  record('chats', model, resp.usageMetadata);
  const j = JSON.parse(textOf(resp) || '{}');
  const st = load();
  const x = st.chats.find((y) => y.id === id);
  if (!x) return null;
  if (j.title) x.title = clip(String(j.title).replace(/^["'“]|["'”.]$/g, '').trim(), 60);
  if (j.summary) x.summary = clip(String(j.summary).trim(), 400);
  x.named = true;
  save(st);
  channels().broadcast('chats', { named: id });
  return x;
}

// For his context: the last few chats she had with him (so a new chat still knows what they talked about lately).
export function pastChatsLine(n = 5) {
  const chats = load().chats.slice(-n).reverse();
  if (!chats.length) return '';
  const day = (iso) => new Date(iso).toLocaleDateString('en-US', { timeZone: config().timezone, weekday: 'short', month: 'short', day: 'numeric' });
  return `Her earlier chats with you (newest first; this is a new chat, but you remember them; recall finds what was said in any of them):\n${chats.map((c) => `- ${day(c.end)}, "${c.title}"${c.summary ? `: ${c.summary}` : ''}`).join('\n')}`;
}

// Names any closed chat the model has not named yet (e.g. it failed while offline). Called now and then.
export async function nameWaitingChats() {
  for (const c of load().chats.filter((x) => !x.named).slice(-3)) await nameChat(c.id).catch(() => {});
}

export const _reset = () => save({ since: null, chats: [] });
