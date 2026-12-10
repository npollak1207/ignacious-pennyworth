// Long-term memory: facts with embeddings for meaning-based recall, the bear's diary, and the running
// conversation log that carries context from one session to the next.
import { dataPath, readJSON, writeJSON, id, log, clip } from './util.js';
import { embed, cosine, quickText } from './gemini.js';
import { config } from './config.js';

const FACTS = dataPath('memory', 'facts.json');
const DIARY = dataPath('memory', 'diary.json');
const HISTORY = dataPath('memory', 'history.json');

export function facts() {
  return readJSON(FACTS, []);
}

function saveFacts(list) {
  writeJSON(FACTS, list);
}

export async function remember({ fact, category = 'general', pinned = false }) {
  fact = String(fact || '').trim().slice(0, 500);
  if (!fact) throw new Error('Nothing to remember');
  if (/\b(password|passcode|pin code|social security|credit card|api key)\b/i.test(fact)) {
    return { ok: false, note: 'Not saved: I never keep passwords, card numbers, or keys.' };
  }
  const list = facts();
  let vec = null;
  try {
    [vec] = await embed(fact, 'RETRIEVAL_DOCUMENT');
  } catch (e) {
    log('embed failed, saving without vector', e.message);
  }
  // Same memory said a new way? Update it instead of keeping two copies.
  if (vec) {
    const dupe = list.find((f) => f.vec && cosine(f.vec, vec) > 0.93);
    if (dupe) {
      dupe.text = fact;
      dupe.updatedAt = new Date().toISOString();
      dupe.vec = vec;
      saveFacts(list);
      return { ok: true, id: dupe.id, updated: true };
    }
  }
  const item = { id: id('m'), text: fact, category: String(category).slice(0, 30), pinned: !!pinned, createdAt: new Date().toISOString(), vec };
  list.push(item);
  saveFacts(list);
  return { ok: true, id: item.id };
}

export async function recall({ query, limit = 6 }) {
  const list = facts();
  if (!list.length) return { memories: [] };
  let scored;
  try {
    const [q] = await embed(String(query).slice(0, 500), 'RETRIEVAL_QUERY');
    scored = list.map((f) => ({ f, s: f.vec ? cosine(q, f.vec) : 0 }));
  } catch {
    // No embeddings available: fall back to word overlap.
    const words = new Set(String(query).toLowerCase().split(/\W+/).filter((w) => w.length > 2));
    scored = list.map((f) => ({ f, s: f.text.toLowerCase().split(/\W+/).filter((w) => words.has(w)).length / 10 }));
  }
  scored.sort((a, b) => b.s - a.s);
  return {
    memories: scored
      .slice(0, limit)
      .filter((x) => x.s > 0.2)
      .map(({ f, s }) => ({ id: f.id, text: f.text, category: f.category, when: f.createdAt.slice(0, 10), match: +s.toFixed(2) })),
  };
}

export function forget({ fact_id }) {
  const list = facts();
  const i = list.findIndex((f) => f.id === fact_id);
  if (i < 0) return { ok: false, note: 'No memory with that id' };
  const [gone] = list.splice(i, 1);
  saveFacts(list);
  return { ok: true, forgot: gone.text };
}

export function setPinned(factId, pinned) {
  const list = facts();
  const f = list.find((x) => x.id === factId);
  if (f) {
    f.pinned = !!pinned;
    saveFacts(list);
  }
  return !!f;
}

// What goes into every session's instructions: pinned facts first, then the most recent ones.
export function coreMemories(max = 40) {
  const list = facts();
  const pinned = list.filter((f) => f.pinned);
  const rest = list.filter((f) => !f.pinned).sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
  return [...pinned, ...rest].slice(0, max).map((f) => `- (${f.id}) ${f.text}`);
}

export function publicFacts() {
  return facts().map(({ vec, ...f }) => f);
}

// ---------- conversation log ----------
export function history() {
  return readJSON(HISTORY, []);
}

export function addTurn(role, text, extra = {}) {
  text = String(text || '').trim();
  if (!text) return;
  const h = history();
  const last = h[h.length - 1];
  // Live transcripts arrive in fragments; merge into the last line when the same speaker keeps going.
  if (last && last.role === role && Date.now() - Date.parse(last.at) < 20000 && !extra.newTurn) {
    last.text = (last.text + (/^[,.!?']/.test(text) ? '' : ' ') + text).replace(/\s+/g, ' ').slice(-4000);
    last.at = new Date().toISOString();
  } else {
    h.push({ role, text: text.slice(0, 4000), at: new Date().toISOString(), ...(extra.via ? { via: extra.via } : {}) });
  }
  while (h.length > 300) h.shift();
  writeJSON(HISTORY, h);
}

export function recentTurns(n = 24) {
  return history().slice(-n);
}

// ---------- diary ----------
export function diary() {
  return readJSON(DIARY, []);
}

export async function writeDiaryEntry(turns) {
  const cfg = config();
  if (!turns || turns.length < 4) return null;
  const transcript = turns.map((t) => `${t.role === 'user' ? cfg.herName : cfg.bearName}: ${clip(t.text, 400)}`).join('\n');
  const text = await quickText({
    kind: 'diary',
    maxOutputTokens: 400,
    system: `You are ${cfg.bearName}, a cuddly teddy bear AI that ${cfg.creatorName} made for ${cfg.herName}. You keep a private little diary.`,
    prompt: `Here is today's chat:\n${transcript}\n\nWrite a diary entry of 2 to 4 short sentences in first person, warm and a little funny, about what happened and how you feel about it. No heading, no date, no emojis.`,
  });
  if (!text.trim()) return null;
  const d = diary();
  d.push({ at: new Date().toISOString(), text: text.trim() });
  while (d.length > 365) d.shift();
  writeJSON(DIARY, d);
  return text.trim();
}
