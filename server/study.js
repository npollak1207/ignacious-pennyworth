// Quiz cards for what she is learning: he makes them (make_quiz: from a topic, or from a document she shared),
// asks them one at a time (quiz), and marks her answers (mark_answer). A card she gets right comes back later and
// later (1, 3, 7, 16, 35 days); one she misses comes back soon. Kept in data/study.json. Due cards are mentioned
// in her morning briefing.
import { quickText } from './gemini.js';
import { dataPath, readJSON, writeJSON, clip, log } from './util.js';

const FILE = () => dataPath('study.json');
const DAY = 86400_000;
const GAPS = [0, 1, 3, 7, 16, 35].map((d) => d * DAY); // by box (1..5); box 0 is new
const MAX_CARDS = 2000;
export const studyHooks = { write: (o) => quickText(o), now: () => Date.now() };

const load = () => readJSON(FILE(), { cards: [] });
const save = (st) => writeJSON(FILE(), st);
const newId = () => `q${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export function dueCount(now = studyHooks.now()) {
  return load().cards.filter((c) => c.due <= now).length;
}
export function decks(now = studyHooks.now()) {
  const by = new Map();
  for (const c of load().cards) {
    const d = by.get(c.deck) || { deck: c.deck, cards: 0, due: 0, known: 0 };
    d.cards++;
    if (c.due <= now) d.due++;
    if (c.box >= 3) d.known++;
    by.set(c.deck, d);
  }
  return [...by.values()].sort((a, b) => b.due - a.due || a.deck.localeCompare(b.deck));
}

export async function makeQuiz({ topic = '', count = 8, source = '', level = '' } = {}) {
  topic = clip(String(topic || '').trim(), 80);
  if (!topic) return { ok: false, error: 'What should the quiz be about?' };
  const n = Math.max(3, Math.min(20, Math.round(+count || 8)));
  const st = load();
  if (st.cards.length + n > MAX_CARDS) return { ok: false, error: 'She has a lot of cards already; delete a deck first.' };
  const have = st.cards.filter((c) => c.deck.toLowerCase() === topic.toLowerCase()).map((c) => `- ${c.q}`);
  const prompt = `Make ${n} quiz cards for learning about: ${topic}${level ? ` (level: ${level})` : ''}.${source ? `\nMake them from this material only:\n<<<\n${clip(source, 30_000)}\n>>>` : ''}${have.length ? `\nShe already has these; make different ones:\n${have.slice(0, 60).join('\n')}` : ''}
Each card: one clear question with one short, definite answer (a word, a number, a phrase or one sentence). Mix easy and harder ones. Facts must be correct; skip anything you are unsure of.
Return JSON: {"cards": [{"q": "...", "a": "..."}]}`;
  let cards = [];
  try {
    cards = JSON.parse(await studyHooks.write({ prompt, kind: 'study', json: true, maxOutputTokens: 4000 })).cards || [];
  } catch (e) {
    log('quiz could not be made', clip(e.message, 120));
    return { ok: false, error: 'The quiz could not be made just now.' };
  }
  const now = studyHooks.now();
  const made = cards
    .filter((c) => c?.q && c?.a)
    .slice(0, n)
    .map((c) => ({ id: newId(), deck: topic, q: clip(String(c.q).trim(), 300), a: clip(String(c.a).trim(), 300), box: 0, due: now, right: 0, wrong: 0, created: new Date(now).toISOString() }));
  st.cards.push(...made);
  save(st);
  return { ok: true, deck: topic, made: made.length };
}

// Cards made elsewhere (new words from language practice: practice.js), into a deck, skipping ones she has.
export function addCards({ deck, cards = [] } = {}) {
  deck = clip(String(deck || '').trim(), 80);
  if (!deck) return { ok: false, error: 'Which deck?' };
  const st = load();
  const have = new Set(st.cards.filter((c) => c.deck.toLowerCase() === deck.toLowerCase()).map((c) => `${c.q}|${c.a}`.toLowerCase()));
  const now = studyHooks.now();
  const made = [];
  for (const c of Array.isArray(cards) ? cards.slice(0, 20) : []) {
    const q = clip(String(c?.q || '').trim(), 300);
    const a = clip(String(c?.a || '').trim(), 300);
    if (!q || !a || have.has(`${q}|${a}`.toLowerCase()) || st.cards.length + made.length >= MAX_CARDS) continue;
    have.add(`${q}|${a}`.toLowerCase());
    made.push({ id: newId(), deck, q, a, box: 0, due: now, right: 0, wrong: 0, created: new Date(now).toISOString() });
  }
  st.cards.push(...made);
  save(st);
  return { ok: true, deck, made: made.length };
}

// The next cards to ask: due ones first (the longest overdue), from one deck or any.
export function nextCards({ deck = '', n = 1 } = {}, now = studyHooks.now()) {
  const want = String(deck || '').toLowerCase();
  const pool = load().cards.filter((c) => !want || c.deck.toLowerCase() === want);
  const due = pool.filter((c) => c.due <= now).sort((a, b) => a.due - b.due);
  return due.slice(0, Math.max(1, Math.min(10, +n || 1)));
}

export function markAnswer({ id, right } = {}, now = studyHooks.now()) {
  const st = load();
  const c = st.cards.find((x) => x.id === id);
  if (!c) return { ok: false, error: 'No card with that id.' };
  if (right) {
    c.box = Math.min(5, c.box + 1);
    c.right++;
    c.due = now + GAPS[c.box];
  } else {
    c.box = 1;
    c.wrong++;
    c.due = now + 10 * 60_000;
  }
  c.last = new Date(now).toISOString();
  save(st);
  return { ok: true, box: c.box, next: new Date(c.due).toISOString() };
}

export function deleteDeck(deck) {
  const st = load();
  const before = st.cards.length;
  st.cards = st.cards.filter((c) => c.deck.toLowerCase() !== String(deck || '').toLowerCase());
  save(st);
  return { ok: true, removed: before - st.cards.length };
}

// ---------- his tools ----------
export const STUDY_TOOLS = new Set(['make_quiz', 'quiz', 'mark_answer']);
export function studyDeclarations() {
  return [
    {
      name: 'make_quiz',
      description: 'Make quiz cards for something she is learning (a language, an exam, a hobby), from a topic or from a document she shared (from_doc: its id). The cards come back on a spaced schedule so she remembers them.',
      parametersJsonSchema: { type: 'object', properties: { topic: { type: 'string', description: 'The deck name, e.g. "Spanish: food words"' }, count: { type: 'number' }, level: { type: 'string' }, from_doc: { type: 'string' } }, required: ['topic'] },
    },
    {
      name: 'quiz',
      description: 'The next quiz card(s) to ask her (due ones first), from one deck or any. Ask one question at a time and wait for her answer; do not show the answer first.',
      parametersJsonSchema: { type: 'object', properties: { deck: { type: 'string' }, n: { type: 'number' } } },
    },
    {
      name: 'mark_answer',
      description: 'After she answers a quiz card: right (be fair: the meaning counts, not the exact words or spelling) or wrong. Then tell her the right answer briefly if she missed it, and ask the next.',
      parametersJsonSchema: { type: 'object', properties: { id: { type: 'string' }, right: { type: 'boolean' } }, required: ['id', 'right'] },
    },
  ];
}
export async function runStudyTool(name, args = {}, { docText } = {}) {
  if (name === 'make_quiz') {
    const source = args.from_doc ? docText?.(args.from_doc) || '' : '';
    if (args.from_doc && !source) return { ok: false, error: 'That document could not be read for a quiz.' };
    const r = await makeQuiz({ ...args, source });
    return r.ok ? { ...r, note: 'Tell her the cards are ready and start: call quiz.' } : r;
  }
  if (name === 'quiz') {
    const cards = nextCards(args);
    if (!cards.length) return { ok: true, cards: [], decks: decks(), note: 'Nothing is due right now. Offer to make new cards, or to go over a deck anyway.' };
    return { ok: true, cards: cards.map((c) => ({ id: c.id, deck: c.deck, question: c.q, answer: c.a })), note: 'Ask the question only (never the answer); wait for her reply, then mark_answer.' };
  }
  if (name === 'mark_answer') return markAnswer(args);
  return { ok: false, error: 'unknown' };
}
