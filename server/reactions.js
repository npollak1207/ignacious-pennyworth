// How she reacts to how he talks: under any reply of his in the chat she can say she loved it, or that it was not
// quite right (and, if she likes, why: too long, not like him, wrong, missed the point). Every so often the fast
// model turns them into a few short notes on how she likes him to talk ("Short and playful when she is just
// chatting"), which go into his persona straight away; the reactions themselves go into his checkups and his ideas
// for himself, so what he builds into himself follows them too.
// Stored in data/reactions.json: { items (last 300), notes, lastDistill }.
import { dataPath, readJSON, writeJSON, clip, log, sendJSON, readBody, noEmoji } from './util.js';
import { config } from './config.js';
import { history } from './memory.js';
import { quickText, spendToday } from './gemini.js';

const FILE = () => dataPath('reactions.json');
const MAX = 300;
const WHY = { long: 'too long', short: 'too short', unlike: 'not like him', wrong: 'wrong', missed: 'missed the point', tone: 'the wrong tone' };
export const KINDS = ['love', 'off'];
let data = null;
const load = () => (data ||= readJSON(FILE(), { items: [], notes: [] }));
const save = () => writeJSON(FILE(), load());

export const reactionsHooks = { quickText, spendLeft: () => spendToday().left, now: () => Date.now() };

// Her reaction to his reply at `at` (its time in the history). The same reaction again takes it back.
// (A reply that came in while the chat was open has the app's own time: it is found by its words instead.)
const words = (t) => String(t || '').replace(/[*_`#>\[\]()]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
export function react({ at, kind, why, text } = {}) {
  if (!KINDS.includes(kind)) return { ok: false, error: 'love or off' };
  const h = history();
  // (two lines can share a time, a reply and a picture he showed with it: the words choose)
  const same = h.map((e, i) => (e.at === at && e.role !== 'user' ? i : -1)).filter((i) => i >= 0);
  const w0 = words(text).slice(0, 80);
  let k = same.length > 1 && w0.length >= 8 ? (same.find((i) => words(h[i].text).startsWith(w0)) ?? same[0]) : (same[0] ?? -1);
  if (k < 0 && text) {
    const w = words(text).slice(0, 80);
    for (let i = h.length - 1; i >= Math.max(0, h.length - 80) && k < 0; i--) if (h[i].role !== 'user' && w.length >= 8 && words(h[i].text).startsWith(w)) k = i;
  }
  if (k < 0) return { ok: false, error: 'That reply is not in the chat any more.' };
  at = h[k].at;
  const d = load();
  const had = d.items.findIndex((x) => x.at === at);
  if (had >= 0 && d.items[had].kind === kind && !why) {
    d.items.splice(had, 1);
    save();
    return { ok: true, at, kind: null };
  }
  let her = '';
  for (let i = k - 1; i >= 0 && i >= k - 4; i--)
    if (h[i].role === 'user') {
      her = h[i].text;
      break;
    }
  const item = {
    at,
    kind,
    ...(why && WHY[why] ? { why } : {}),
    reply: clip(String(h[k].text || '').replace(/\s+/g, ' '), 600),
    her: clip(String(her).replace(/\s+/g, ' '), 300),
    when: reactionsHooks.now(),
  };
  if (had >= 0) d.items.splice(had, 1, item);
  else d.items.push(item);
  d.items = d.items.slice(-MAX);
  d.lastAt = item.when;
  save();
  setTimeout(() => distill().catch((e) => log('learning how she likes me to talk failed', clip(e.message, 120))), 5_000).unref?.();
  return { ok: true, at, kind, why: item.why || null };
}

// Which replies she reacted to (by their time), for the chat.
export const reactionsByAt = () => Object.fromEntries(load().items.map((x) => [x.at, { kind: x.kind, why: x.why || null }]));

// A few short notes on how she likes him to talk, from her reactions (at most every 2 hours, after new ones).
let distilling = false;
export async function distill({ force = false } = {}) {
  const d = load();
  if (distilling || d.items.length < 3) return null;
  if (!force && d.lastDistill && (d.lastAt || 0) <= d.lastDistill) return null;
  if (!force && d.lastDistill && reactionsHooks.now() - d.lastDistill < 2 * 3600_000) return null;
  if (reactionsHooks.spendLeft() < 0.1) return null;
  distilling = true;
  try {
    const c = config();
    const list = d.items
      .slice(-60)
      .map((x) => `- ${x.kind === 'love' ? 'LOVED' : `NOT QUITE${x.why ? ` (${WHY[x.why]})` : ''}`}: she said «${x.her || '…'}», he answered «${clip(x.reply, 300)}»`)
      .join('\n');
    const raw = await reactionsHooks.quickText({
      kind: 'reactions',
      json: true,
      maxOutputTokens: 1500,
      prompt: `${c.bearName || 'A teddy-bear companion'} talks with ${c.herName || 'her'} every day. Under his replies she can say she loved one, or that it was not quite right (sometimes why). Her reactions (oldest first):\n${list}\n\nWrite at most 6 short notes on how she likes him to talk, that would make his next replies better: length, tone, humour, how he answers different kinds of message, what to avoid. Each one plain sentence under 14 words, like "Keep it to two sentences when she is just chatting". Only what the reactions support; one reaction is weak evidence, so phrase those gently ("May prefer..."). No emoji. Answer with JSON only: {"notes": ["..."]}`,
    });
    let out = null;
    try {
      out = JSON.parse(String(raw || '').replace(/^```(?:json)?\s*|\s*```$/g, ''));
    } catch {}
    const notes = (Array.isArray(out?.notes) ? out.notes : [])
      .map((n) => clip(noEmoji(String(n || '')).replace(/\s+/g, ' ').trim(), 160))
      .filter((n) => n.length > 8)
      .slice(0, 6);
    d.lastDistill = reactionsHooks.now();
    if (notes.length) d.notes = notes;
    save();
    return notes;
  } finally {
    distilling = false;
  }
}

// One line for his persona.
export function reactionsLine() {
  const n = load().notes || [];
  return n.length ? `How she likes you to talk (learned from her reactions to your replies): ${n.map((x) => x.replace(/\.$/, '')).join('; ')}.` : '';
}

// For his checkups and his ideas: how many she loved or found not quite right lately, and the latest examples.
export function reactionsBrief({ days = 30, now = Date.now() } = {}) {
  const recent = load().items.filter((x) => x.when > now - days * 86400_000);
  if (!recent.length) return '';
  const love = recent.filter((x) => x.kind === 'love');
  const off = recent.filter((x) => x.kind === 'off');
  const why = {};
  for (const x of off) if (x.why) why[WHY[x.why]] = (why[WHY[x.why]] || 0) + 1;
  const ex = (x) => `  «${clip(x.her || '…', 120)}» → «${clip(x.reply, 200)}»`;
  return [
    `In the last ${days} days she loved ${love.length} of your replies and found ${off.length} not quite right${Object.keys(why).length ? ` (${Object.entries(why).map(([k, v]) => `${k} ${v}`).join(', ')})` : ''}.`,
    ...(off.length ? ['Latest not quite right:', ...off.slice(-4).map(ex)] : []),
    ...(love.length ? ['Latest loved:', ...love.slice(-3).map(ex)] : []),
    ...((load().notes || []).length ? [`What you learned from them: ${load().notes.join(' ')}`] : []),
  ].join('\n');
}

// Routes (behind her login).
export async function reactionsRoutes(req, res, url, { isAuthed }) {
  if (url.pathname !== '/api/reactions') return false;
  if (!isAuthed(req)) return sendJSON(res, 401, { error: 'not logged in' }), true;
  if (req.method === 'GET') return sendJSON(res, 200, { reactions: reactionsByAt() }), true;
  if (req.method !== 'POST') return sendJSON(res, 405, { error: 'GET or POST' }), true;
  const b = await readBody(req, 4096).catch(() => ({}));
  const r = react({ at: String(b?.at || ''), kind: b?.kind, why: b?.why, text: typeof b?.text === 'string' ? b.text.slice(0, 300) : '' });
  return sendJSON(res, r.ok ? 200 : 400, r), true;
}

export const _test = { reset: () => (data = null), load };
