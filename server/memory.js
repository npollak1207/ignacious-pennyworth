// Long-term memory: facts with embeddings for meaning-based recall, the bear's diary, and the running
// conversation log that carries context from one session to the next.
//
// Each fact has an importance from 1 to 5 (given when he saves it, or guessed from its category). Recall
// ranks by meaning first; among the memories that match about equally well, newer and more important ones
// win, so "she switched to rooibos" beats "her favourite tea is chamomile". On the way in, the same memory
// said a new way updates the old one, and a memory that corrects an older one replaces it (checked by the
// fast model in the background). Now and then, old minor memories are folded into short summaries.
// Nothing is thrown away: replaced and folded memories move to memory/archive.json.
import { dataPath, readJSON, writeJSON, id, log, clip } from './util.js';
import { ai, embed, cosine, quickText, record, assertBudget, textOf } from './gemini.js';
import { config } from './config.js';

const FACTS = dataPath('memory', 'facts.json');
const ARCHIVE = dataPath('memory', 'archive.json');
const DIARY = dataPath('memory', 'diary.json');
const HISTORY = dataPath('memory', 'history.json');

const DAY = 86400_000;
// Swappable in tests (deterministic vectors, no network).
export const embedder = { embed: (text, task) => embed(text, task) };
export const CATEGORIES = ['people', 'dates', 'likes', 'dislikes', 'plans', 'feelings', 'home', 'work', 'health', 'inside-jokes', 'general'];
// How much a memory usually matters when he didn't say (birthdays and health matter more than a passing like).
const CATEGORY_IMPORTANCE = { dates: 4, health: 4, people: 3, plans: 3, work: 3, feelings: 3, home: 2, likes: 2, dislikes: 2, 'inside-jokes': 2, general: 2 };

export function facts() {
  return readJSON(FACTS, []);
}

function saveFacts(list) {
  writeJSON(FACTS, list);
}

export function archived() {
  return readJSON(ARCHIVE, []);
}

function toArchive(items, reason, extra = {}) {
  if (!items.length) return;
  const a = archived();
  const at = new Date().toISOString();
  for (const f of items) a.push({ ...f, archivedAt: at, reason, ...extra });
  writeJSON(ARCHIVE, a.slice(-2000));
}

// Writes to facts.json happen one at a time: several remembers can be in flight at once (voice runs them
// in the background), and each one reads, changes and writes the whole list.
let chain = Promise.resolve();
function serial(fn) {
  const p = chain.then(fn, fn);
  chain = p.catch(() => {});
  return p;
}
// Resolves when every queued memory write has finished (used by tests and before a summary pass).
export function memoryIdle() {
  return chain.then(() => {});
}

const clampImportance = (x) => {
  const n = Math.round(+x);
  return n >= 1 && n <= 5 ? n : null;
};

export function importanceOf(f) {
  return clampImportance(f?.importance) || (f?.pinned ? 5 : CATEGORY_IMPORTANCE[f?.category] || 2);
}

const SECRET = /\b(password|passcode|pin code|social security|credit card|api key)\b/i;

// The quick, synchronous part of remember: is this something he may keep at all?
export function rememberable(fact) {
  const t = String(fact || '').trim();
  if (!t) return { ok: false, note: 'Nothing to remember.' };
  if (SECRET.test(t)) return { ok: false, note: 'Not saved: I never keep passwords, card numbers, or keys.' };
  return { ok: true };
}

export async function remember({ fact, category = 'general', pinned = false, importance } = {}) {
  fact = String(fact || '').trim().slice(0, 500);
  if (!fact) throw new Error('Nothing to remember');
  const check = rememberable(fact);
  if (!check.ok) return check;
  category = CATEGORIES.includes(category) ? category : String(category || 'general').slice(0, 30);
  const imp = clampImportance(importance);
  let vec = null;
  try {
    [vec] = await embedder.embed(fact, 'RETRIEVAL_DOCUMENT');
  } catch (e) {
    log('embed failed, saving without vector', e.message);
  }
  return serial(() => {
    const list = facts();
    const now = new Date().toISOString();
    if (vec) {
      // Same memory said a new way? Update it instead of keeping two copies.
      let best = null;
      let bestS = 0;
      for (const f of list) {
        if (!f.vec) continue;
        const s = cosine(f.vec, vec);
        if (s > bestS) [best, bestS] = [f, s];
      }
      if (best && bestS > 0.93) {
        best.text = fact;
        best.updatedAt = now;
        best.vec = vec;
        if (imp) best.importance = Math.max(imp, importanceOf(best));
        if (pinned) best.pinned = true;
        saveFacts(list);
        return { ok: true, id: best.id, updated: true };
      }
    } else {
      // No embedding: at least never keep the exact same sentence twice.
      const same = list.find((f) => f.text.toLowerCase() === fact.toLowerCase());
      if (same) {
        same.updatedAt = now;
        saveFacts(list);
        return { ok: true, id: same.id, updated: true };
      }
    }
    const item = { id: id('m'), text: fact, category, pinned: !!pinned, importance: imp || importanceOf({ category, pinned }), createdAt: now, vec };
    list.push(item);
    saveFacts(list);
    // Does it correct an older memory ("she moved", "she switched jobs")? The closest one or two in the same
    // area are checked by the fast model in the background; the answer never holds up the conversation.
    const related = vec
      ? list
          .filter((f) => f !== item && f.vec && !f.pinned && f.kind !== 'summary')
          .map((f) => ({ f, s: cosine(f.vec, vec) }))
          .filter((x) => x.s >= 0.8 || (x.s >= 0.72 && x.f.category === category))
          .sort((a, b) => b.s - a.s)
          .slice(0, 2)
      : [];
    if (related.length && checker.enabled) {
      Promise.resolve()
        .then(() => settleRelated(item, related.map((x) => x.f)))
        .catch((e) => log('memory check failed', clip(e.message, 120)));
    }
    return { ok: true, id: item.id };
  });
}

// The fast-model check behind "a memory that corrects an older one replaces it". Swappable in tests.
export const checker = {
  enabled: true,
  async judge(newer, older) {
    assertBudget();
    const model = config().models.fast;
    const prompt = `A teddy bear keeps short memories about ${config().herName}. A new memory was just saved:
NEW: ${newer.text}
Compare it with each older memory and answer for each one:
- "replaces": the new memory updates or corrects it, so the old one is no longer true or is now redundant (a changed favourite, a new job, a moved date, the same fact with more detail).
- "keep": both are worth keeping (different facts, even if related).
${older.map((f, i) => `OLD ${i + 1}: ${f.text}`).join('\n')}
Reply with JSON only: {"answers": ["replaces" | "keep", ...]} in the same order.`;
    const resp = await ai.models.generateContent({
      model,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: { maxOutputTokens: 200, responseMimeType: 'application/json', thinkingConfig: { thinkingBudget: 0 } },
    });
    record('memory', model, resp.usageMetadata);
    const j = JSON.parse(textOf(resp) || '{}');
    return Array.isArray(j.answers) ? j.answers.map((a) => String(a).toLowerCase()) : [];
  },
};

async function settleRelated(item, older) {
  const answers = await checker.judge(item, older);
  const gone = older.filter((_, i) => answers[i] === 'replaces');
  if (!gone.length) return;
  await serial(() => {
    const list = facts();
    const ids = new Set(gone.map((f) => f.id));
    const keep = list.find((f) => f.id === item.id);
    if (!keep) return;
    const removed = list.filter((f) => ids.has(f.id));
    // The new memory inherits how much the old one mattered.
    keep.importance = Math.max(importanceOf(keep), ...removed.map(importanceOf));
    saveFacts(list.filter((f) => !ids.has(f.id)));
    toArchive(removed.map(({ vec, ...f }) => f), 'replaced', { by: item.id });
    log('memory replaced', removed.length);
  });
}

// ---------- recall ----------
const STOP = new Set('a an and are about any as at be but by can could did do does for from had has have her hers his how i if in into is it its just me my now of on or our she so some than that the their them then there these they this to was we were what when where which who whom why will with would you your these days lately'.split(' '));
const words = (s) =>
  String(s || '')
    .toLowerCase()
    .split(/[^a-z0-9']+/)
    .map((w) => w.replace(/'s$/, '').replace(/(?<=\w{3})s$/, ''))
    .filter((w) => w.length > 2 && !STOP.has(w));

const ageDays = (f, now = Date.now()) => Math.max(0, (now - Date.parse(f.updatedAt || f.createdAt || 0)) / DAY) || 0;

// Ranks memories for a query vector (and its words). Meaning decides; recency, importance and shared
// words only reorder memories that match about as well as the best one.
export function rank(list, qvec, query, now = Date.now()) {
  const qw = new Set(words(query));
  const scored = list.map((f) => {
    const sim = qvec && f.vec ? cosine(qvec, f.vec) : 0;
    const fw = words(f.text);
    const kw = qw.size ? fw.filter((w) => qw.has(w)).length / qw.size : 0;
    return { f, sim, kw };
  });
  const sims = scored.map((x) => x.sim).sort((a, b) => a - b);
  const best = sims.at(-1) || 0;
  const median = sims.length ? sims[Math.floor(sims.length / 2)] : 0;
  for (const x of scored) {
    const recency = Math.exp(-ageDays(x.f, now) / 180);
    const imp = (importanceOf(x.f) - 1) / 4;
    const gate = qvec ? Math.max(0, Math.min(1, 1 - (best - x.sim) / 0.06)) : 1;
    x.score = (qvec ? x.sim : x.kw) + gate * (0.03 * recency + 0.01 * imp + 0.02 * x.kw);
  }
  scored.sort((a, b) => b.score - a.score);
  return { scored, best, median };
}

const qcache = new Map();
async function queryVector(query) {
  const key = String(query).slice(0, 500);
  if (qcache.has(key)) return qcache.get(key);
  const [q] = await embedder.embed(key, 'RETRIEVAL_QUERY');
  qcache.set(key, q);
  if (qcache.size > 100) qcache.delete(qcache.keys().next().value);
  return q;
}

// Earlier conversations that mention the query's words: the exchanges (her line and his reply) with the most
// words in common, newest first among equals; the last few turns are left out (they are in front of him).
const CONVO_STOP = new Set('about after again also because been before being could does doing from have here into just know like made make more much only other over really said should some such than that their them then there these they thing think this those very want were what when where which while will with would your'.split(' '));
export function searchConversations(query, { max = 3, skipRecent = 8 } = {}) {
  const words = [...new Set(String(query || '').toLowerCase().match(/[a-z0-9']{4,}/g) || [])].filter((w) => !CONVO_STOP.has(w));
  if (!words.length) return [];
  const h = history().slice(0, -skipRecent);
  const out = [];
  for (let i = 0; i < h.length; i++) {
    const t = h[i];
    const pair = t.role === 'user' ? [t, h[i + 1]?.role === 'bear' ? h[i + 1] : null] : [h[i - 1]?.role === 'user' ? h[i - 1] : null, t];
    const text = `${pair[0]?.text || ''} ${pair[1]?.text || ''}`.toLowerCase();
    const score = words.reduce((n, w) => n + (text.includes(w.replace(/s$/, '')) ? 1 : 0), 0);
    if (score >= Math.min(2, words.length)) out.push({ score, at: t.at, she: pair[0]?.text || '', he: pair[1]?.text || '' });
  }
  const seen = new Set();
  return out
    .sort((a, b) => b.score - a.score || Date.parse(b.at) - Date.parse(a.at))
    .filter((x) => !seen.has(x.she + x.he) && seen.add(x.she + x.he))
    .slice(0, max)
    .map((x) => ({ when: x.at.slice(0, 10), she: x.she.slice(0, 300), he: x.he.slice(0, 400) }));
}

export async function recall({ query, limit = 6 } = {}) {
  const conversations = searchConversations(query);
  const list = facts();
  const nothing = "Nothing found. Say honestly that you don't remember and ask her to remind you; don't guess.";
  if (!list.length) return { memories: [], conversations, ...(conversations?.length ? {} : { note: nothing }) };
  let qvec = null;
  try {
    qvec = await queryVector(query);
  } catch {
    // No embeddings available: rank by shared words alone.
  }
  const { scored, best, median } = rank(list, qvec, query);
  // Only memories that are about as relevant as the best one, and clearly better than a random one.
  const hits = scored.filter((x) => (qvec ? x.sim >= Math.max(best - 0.09, median + 0.04) : x.kw > 0)).slice(0, Math.max(1, Math.min(12, +limit || 6)));
  if (hits.length) touch(hits.map((x) => x.f.id));
  return {
    memories: hits.map(({ f, sim, kw }) => ({ id: f.id, text: f.text, category: f.category, when: (f.updatedAt || f.createdAt).slice(0, 10), match: +(qvec ? sim : kw).toFixed(2) })),
    conversations,
    ...(hits.length || conversations?.length ? {} : { note: nothing }),
  };
}

// Memories worth slipping into a typed turn without being asked: only the clearly relevant ones.
export async function relevantMemories(text, { limit = 4, exclude = [] } = {}) {
  const list = facts().filter((f) => f.vec && !exclude.includes(f.id));
  const q = String(text || '').trim();
  if (list.length < 3 || q.length < 4) return [];
  const qvec = await queryVector(q);
  const { scored, best, median } = rank(list, qvec, q);
  return scored
    .filter((x) => x.sim >= median + 0.085 && x.sim >= best - 0.06)
    .slice(0, limit)
    .map((x) => x.f);
}

// Remembers when a memory was last brought up (kept out of summaries while it is in use).
function touch(ids) {
  serial(() => {
    const list = facts();
    const now = new Date().toISOString();
    let changed = false;
    for (const f of list) {
      if (ids.includes(f.id)) {
        f.usedAt = now;
        changed = true;
      }
    }
    if (changed) saveFacts(list);
  }).catch(() => {});
}

export function forget({ fact_id }) {
  const list = facts();
  const i = list.findIndex((f) => f.id === fact_id);
  if (i < 0) return { ok: false, note: 'No memory with that id. Call recall with words from it to find its id.' };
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

// What goes into a session's instructions: pinned facts first, then the ones that matter most, newer first
// among equals. Returns lines like "- (m123) Sam's cat is Biscuit."
export function coreMemories(max = 40, { exclude = [] } = {}) {
  return coreFacts(max, { exclude }).map((f) => `- (${f.id}) ${f.text}`);
}

export function coreFacts(max = 40, { exclude = [] } = {}) {
  const now = Date.now();
  const list = facts().filter((f) => !exclude.includes(f.id));
  const pinned = list.filter((f) => f.pinned);
  // An important memory stays in however old it is; among minor ones, newer wins.
  const score = (f) => (1.2 * importanceOf(f)) / 5 + 0.5 * Math.exp(-ageDays(f, now) / 90);
  const rest = list.filter((f) => !f.pinned).sort((a, b) => score(b) - score(a));
  return [...pinned, ...rest].slice(0, max);
}

export function publicFacts() {
  return facts().map(({ vec, ...f }) => ({ ...f, importance: importanceOf(f) }));
}

// ---------- tidying: duplicates and summaries ----------
// Merges near-identical memories (free), then folds old, minor, unused memories of one kind into a short
// summary when there are many of them (one fast-model call per group). The originals go to the archive.
export async function tidyMemories({ now = Date.now(), minFacts = 80, minGroup = 8, summarize = summarizeGroup } = {}) {
  await memoryIdle();
  const out = { merged: 0, folded: 0, summaries: 0 };
  await serial(() => {
    const list = facts();
    const gone = new Set();
    const merged = [];
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (gone.has(a.id) || !a.vec) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (gone.has(b.id) || !b.vec || cosine(a.vec, b.vec) <= 0.95) continue;
        // Keep the newer wording, the older start date, and the stronger importance and pin.
        const [older, newer] = Date.parse(a.updatedAt || a.createdAt) <= Date.parse(b.updatedAt || b.createdAt) ? [a, b] : [b, a];
        const keep = a;
        Object.assign(keep, { text: newer.text, vec: newer.vec, createdAt: older.createdAt, updatedAt: newer.updatedAt || newer.createdAt, pinned: !!(a.pinned || b.pinned), importance: Math.max(importanceOf(a), importanceOf(b)) });
        gone.add(b.id);
        merged.push(b);
      }
    }
    if (gone.size) {
      saveFacts(list.filter((f) => !gone.has(f.id)));
      toArchive(merged.map(({ vec, ...f }) => f), 'duplicate');
      out.merged = gone.size;
    }
  });
  const list = facts();
  if (list.length < minFacts) return out;
  const old = list.filter((f) => !f.pinned && f.kind !== 'summary' && importanceOf(f) <= 2 && now - Date.parse(f.createdAt) > 120 * DAY && !(f.usedAt && now - Date.parse(f.usedAt) < 60 * DAY));
  const groups = {};
  for (const f of old) (groups[f.category || 'general'] ||= []).push(f);
  for (const [category, group] of Object.entries(groups)) {
    if (group.length < minGroup) continue;
    const batch = group.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, 30);
    let lines;
    try {
      lines = (await summarize(batch, category)).map((s) => clip(String(s).trim(), 300)).filter(Boolean).slice(0, 3);
    } catch (e) {
      log('memory summary failed', clip(e.message, 120));
      continue;
    }
    if (!lines.length) continue;
    const made = [];
    for (const text of lines) {
      let vec = null;
      try {
        [vec] = await embedder.embed(text, 'RETRIEVAL_DOCUMENT');
      } catch {}
      made.push({ id: id('m'), text, category, pinned: false, importance: 2, kind: 'summary', summaryOf: batch.map((f) => f.id), createdAt: new Date(now).toISOString(), vec });
    }
    await serial(() => {
      const ids = new Set(batch.map((f) => f.id));
      const cur = facts();
      const removed = cur.filter((f) => ids.has(f.id));
      saveFacts([...cur.filter((f) => !ids.has(f.id)), ...made]);
      toArchive(removed.map(({ vec, ...f }) => f), 'summarized', { into: made.map((m) => m.id) });
      out.folded += removed.length;
      out.summaries += made.length;
    });
  }
  if (out.merged || out.folded) log('memories tidied', JSON.stringify(out));
  return out;
}

async function summarizeGroup(batch, category) {
  const c = config();
  const text = await quickText({
    kind: 'memory',
    maxOutputTokens: 600,
    json: true,
    system: `You tidy the long-term memory of ${c.bearName}, a teddy bear AI who keeps short notes about ${c.herName}.`,
    prompt: `These older ${category} memories are minor on their own:\n${batch.map((f) => `- (${f.createdAt.slice(0, 10)}) ${f.text}`).join('\n')}\n\nFold them into one to three short sentences in third person that keep everything still worth knowing (names, preferences, dates that repeat). Drop what no longer matters. Reply with JSON only: {"summary": ["...", "..."]}`,
  });
  const j = JSON.parse(text || '{}');
  return Array.isArray(j.summary) ? j.summary : [];
}

// ---------- conversation log ----------
export function history() {
  return readJSON(HISTORY, []);
}
// Has she ever talked with him? Until she has, he sends nothing on his own (a "good morning" before they have
// even met would be odd): the routines that write to her by themselves wait for it.
export const metHer = () => history().some((t) => t.role === 'user');

// Her typed messages may be long (a page of code, a long email to look over): kept whole, up to this.
export const MAX_TYPED = 100_000;
export function addTurn(role, text, extra = {}) {
  text = String(text || '').trim();
  if (!text) return;
  const cap = role === 'user' && extra.via === 'text' ? MAX_TYPED + 400 : 4000;
  const h = history();
  const last = h[h.length - 1];
  // Live transcripts arrive in fragments; merge into the last line when the same speaker keeps going.
  if (last && last.role === role && !last.media && !extra.media && Date.now() - Date.parse(last.at) < 20000 && !extra.newTurn) {
    last.text = (last.text + (/^[,.!?']/.test(text) ? '' : ' ') + text).replace(/\s+/g, ' ').slice(-4000);
    last.at = new Date().toISOString();
  } else {
    // typed: her own words when the line differs from them (a share, or pictures noted), for Edit and Try again
    const typed = typeof extra.typed === 'string' && extra.typed.trim() !== text ? { typed: extra.typed.trim().slice(0, MAX_TYPED) } : {};
    h.push({ role, text: text.slice(0, cap), at: new Date().toISOString(), ...(extra.via ? { via: extra.via } : {}), ...(extra.media?.length ? { media: extra.media } : {}), ...typed });
  }
  while (h.length > 5000) h.shift();
  writeJSON(HISTORY, h);
}

// Something he showed (code, a picture, a graphic: media.js) becomes its own line: `text` is what he sees of
// it in later turns and what search finds; `media` is the id the screen shows it from.
export function addMediaTurn(id, text, { via } = {}) {
  const h = history();
  h.push({ role: 'bear', text: String(text || '[Something he showed]').slice(0, 4000), media: String(id), at: new Date().toISOString(), ...(via ? { via } : {}) });
  while (h.length > 5000) h.shift();
  writeJSON(HISTORY, h);
}

// Edit and Try again (typed chat): takes her last typed message, and everything after it (his reply and what he
// showed), out of the conversation and returns it, to be asked again. null when the last thing she said was not
// typed (a voice chat), or there is none.
export function takeLastTyped({ since = null } = {}) {
  const h = history();
  let i = h.length - 1;
  while (i >= 0 && h[i].role !== 'user') i--;
  // (never from an earlier chat: since = when the current chat began)
  if (i < 0 || h[i].via !== 'text' || (since && h[i].at < since)) return null;
  const [turn] = h.splice(i);
  writeJSON(HISTORY, h);
  return turn;
}
// Her words of a typed line, without the notes of what she shared ("[shared a picture]").
export const herWords = (t) =>
  String(t?.typed ?? t?.text ?? '')
    .replace(/\s*\[shared (?:a picture|\d+ pictures|a (?:document|recording|video): [^\]]*|\d+ documents[^\]]*)\]\s*/g, ' ')
    .trim();

// A page of the conversation for the conversation view: `limit` turns before `before` (oldest first), or, with
// `q`, the turns that mention it (each with the reply that followed, for context), newest last.
export function historyPage({ before, limit = 60, q, from = null, to = null } = {}) {
  let h = history();
  // one chat (chats.js): the lines between its start and its end (search looks through all of them)
  if (!q && (from || to)) h = h.filter((t) => (!from || t.at >= from) && (!to || t.at < to));
  limit = Math.max(1, Math.min(200, Number(limit) || 60));
  if (q) {
    const needle = String(q).toLowerCase().slice(0, 80);
    const out = [];
    h.forEach((t, i) => {
      if (!t.text.toLowerCase().includes(needle)) return;
      if (out[out.length - 1]?.i !== i) out.push({ ...t, i, hit: true });
      const next = h[i + 1];
      if (next && !next.text.toLowerCase().includes(needle)) out.push({ ...next, i: i + 1 });
    });
    return { turns: out.slice(-limit).map(({ i, ...t }) => t), more: false };
  }
  let end = h.length;
  if (before) {
    const b = Date.parse(before);
    end = h.findIndex((t) => Date.parse(t.at) >= b);
    if (end < 0) end = h.length;
  }
  const start = Math.max(0, end - limit);
  return { turns: h.slice(start, end), more: start > 0 };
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
