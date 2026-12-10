// "Our trivia": gentle multiple-choice questions about the two of them, made on the server from what he
// remembers and his diary. Only skills she allowed to read memories get them (grants: "memories"), and
// the app only ever sees the finished questions, never the memories themselves.
// Gentle means: nothing about health, money, exes, arguments, loss, bodies or anything she might not want
// to be quizzed on; the filter runs on the material before the model sees it and on every question after.
import { facts, diary } from './memory.js';
import { config } from './config.js';
import { dataPath, readJSON, writeJSON, clip, noEmoji, today } from './util.js';
import { generate, models, parseJSONLoose } from './workshop-ai.js';
import { listSkills } from './skills.js';

const CACHE = dataPath('trivia.json');
const SKIP_CATEGORIES = new Set(['health', 'feelings']);
export const SENSITIVE =
  /\b(ill|illness|sick|disease|diagnos\w*|doctor|hospital|surgery|medic\w*|pills?|therap\w*|anxi\w*|depress\w*|panic|pregnan\w*|miscarr\w*|period|weight|diet|calorie\w*|money|debt|loan|salary|paid|rent|mortgage|bank|broke|ex|exes|ex-\w+|breakup|broke up|divorc\w*|argu\w*|fight|fought|conflict|cheat\w*|jealous\w*|sex\w*|drunk|hangover|died|death|dead|funeral|passed away|grie\w*|cancer|embarrass\w*|ashamed|secret|password|religio\w*|politic\w*|vote|scar|cry|cried|lonely|fired|lost (?:her|his|my) job)\b/i;

export const gentle = (text) => !SENSITIVE.test(String(text || ''));

// What the questions may be made from: memories she would be glad to be asked about, newest first.
export function gatherMaterial({ max = 40 } = {}) {
  const items = [];
  for (const f of facts()) {
    if (f.kind === 'summary' || SKIP_CATEGORIES.has(f.category) || !gentle(f.text)) continue;
    items.push({ text: clip(f.text, 220), at: f.updatedAt || f.createdAt || '' });
  }
  for (const d of diary().slice(-20)) {
    const t = String(d.text || d.entry || '').replace(/\s+/g, ' ');
    for (const sentence of t.split(/(?<=[.!?])\s+/)) if (sentence.length > 25 && gentle(sentence)) items.push({ text: clip(sentence, 220), at: d.date || d.at || '' });
  }
  return items.sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, max).map((x) => x.text);
}

// Cleans the model's questions (pure; tests use it directly).
export function validateQuiz(raw, { count = 6 } = {}) {
  const j = (typeof raw === 'string' ? parseJSONLoose(raw) : raw) || {};
  const list = Array.isArray(j.questions) ? j.questions : Array.isArray(j) ? j : [];
  const seen = new Set();
  const out = [];
  for (const x of list) {
    if (!x || typeof x.q !== 'string') continue;
    const q = clip(noEmoji(x.q).replace(/\s+/g, ' ').trim(), 160);
    const choices = (Array.isArray(x.choices) ? x.choices : []).map((c) => clip(noEmoji(String(c ?? '')).replace(/\s+/g, ' ').trim(), 60)).filter(Boolean);
    const answer = Number.isInteger(+x.answer) ? +x.answer : choices.indexOf(String(x.answer || ''));
    if (q.length < 8 || choices.length < 2 || choices.length > 4) continue;
    if (new Set(choices.map((c) => c.toLowerCase())).size !== choices.length) continue;
    if (!(answer >= 0 && answer < choices.length)) continue;
    const note = clip(noEmoji(String(x.note || '')).trim(), 160);
    if (!gentle(`${q} ${choices.join(' ')} ${note}`)) continue;
    const key = q.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ q, choices, answer, note });
    if (out.length >= count) break;
  }
  return out;
}

// When there is too little to go on yet: gentle questions about him and the things he has made for her.
export function starterQuestions() {
  const c = config();
  const first = c.bearName.trim().split(/\s+/)[0];
  const made = listSkills()
    .filter((s) => s.live && !s.starter)
    .map((s) => s.name);
  const qs = [
    { q: `What does ${first} drink on a rainy afternoon?`, choices: ['Tea', 'Lemonade', 'Cocoa', 'Coffee'], answer: 0, note: 'Tea, naturally. With a biscuit if no one is looking.' },
    { q: `What colour is ${first}'s scarf?`, choices: ['Forest green', 'Navy', 'Mustard', 'Red'], answer: 0, note: 'Forest green, hand-knitted.' },
    { q: `Where does ${first} keep everything he learns to do?`, choices: ['On the shelf in his room', 'Under the bed', 'In a teapot', 'In his pocket'], answer: 0, note: 'Every new skill becomes a little keepsake on the shelf.' },
    { q: `What does ${first} wear when he is building something?`, choices: ['Little brass spectacles', 'A hard hat', 'Wellies', 'A bow tie'], answer: 0, note: 'The spectacles help, or so he claims.' },
    { q: `What is ${first}'s favourite treat?`, choices: ['Honey', 'Marmite', 'Jelly babies', 'Toast'], answer: 0, note: 'Honey, every time.' },
    { q: `How many full names does ${first} have?`, choices: ['Two', 'Three', 'One', 'Four'], answer: 1, note: `${c.bearName}. Very distinguished.` },
  ];
  if (made.length >= 2) {
    const pick = made.slice(0, 1)[0];
    const others = ['A weather station', 'A sock sorter', 'A kite planner'].filter((x) => !made.includes(x)).slice(0, 3);
    qs.unshift({ q: `Which of these has ${first} made for you?`, choices: [pick, ...others], answer: 0, note: `${pick}. He is rather proud of it.` });
  }
  return qs;
}

function shuffleChoices(q, rnd) {
  const idx = q.choices.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return { ...q, choices: idx.map((i) => q.choices[i]), answer: idx.indexOf(q.answer) };
}

function seeded(seed) {
  let a = [...String(seed)].reduce((h, ch) => (Math.imul(h ^ ch.charCodeAt(0), 2654435761) >>> 0), 1779033703);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A round of questions. Made once a day (cached); `fresh` asks for a new set (at most 3 times a day).
export async function makeQuiz({ count = 6, fresh = false } = {}) {
  count = Math.max(3, Math.min(10, +count || 6));
  const c = config();
  const day = today(c.timezone);
  const cache = readJSON(CACHE, {});
  const material = gatherMaterial();
  const rnd = seeded(`${day}:${cache.round || 0}`);
  if (cache.day === day && cache.questions?.length >= count && !fresh) return { questions: cache.questions.slice(0, count).map((q) => shuffleChoices(q, rnd)), source: cache.source, few: material.length < 4 };
  if (material.length < 4) {
    return { questions: starterQuestions().slice(0, count).map((q) => shuffleChoices(q, rnd)), source: 'starter', few: true };
  }
  if (fresh && cache.day === day && (cache.fresh || 0) >= 3) return { questions: cache.questions.slice(0, count).map((q) => shuffleChoices(q, rnd)), source: cache.source, few: false };
  const first = c.bearName.trim().split(/\s+/)[0];
  const prompt = `You write a gentle little trivia round for ${c.herName}, played with ${first}, her teddy-bear companion. The questions are about her own life and the things the two of them have talked about, made ONLY from the notes below. It should feel like a warm game between friends, never a test.
Rules: ${count + 2} questions; each has 3 or 4 short, plausible choices and exactly one right answer that the notes clearly support; nothing embarrassing, sad, private or touchy (no health, money, exes, arguments, bodies or loss), even if a note hints at it; no trick questions; vary the topics; plain words, no emoji. "note" is one short, warm line ${first} says after the answer is shown, in a gently British voice (British spelling).
Notes:
${material.map((t) => `- ${t}`).join('\n')}
Answer with JSON only: {"questions": [{"q": "...", "choices": ["...", "..."], "answer": 0, "note": "..."}]}`;
  const r = await generate({ model: models().fast, prompt, thinking: 'LOW', maxOutputTokens: 3000, json: true, kind: 'trivia' });
  let questions = validateQuiz(r.text, { count: count + 2 });
  if (questions.length < 3) questions = [...questions, ...starterQuestions()].slice(0, count + 2);
  writeJSON(CACHE, { day, questions, source: 'memories', fresh: (cache.day === day ? cache.fresh || 0 : 0) + (fresh ? 1 : 0), round: (cache.round || 0) + 1 });
  return { questions: questions.slice(0, count).map((q) => shuffleChoices(q, rnd)), source: 'memories', few: false };
}
