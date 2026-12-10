// "How I talk with her": his own notebook of short notes about talking with her well, learned by looking back
// at each conversation ("Keep advice to two sentences, then ask what she thinks"). At most 15 notes,
// de-duplicated (the same note again only makes it stronger), older unconfirmed ones fade. The notes go into
// his persona. She can read, edit and remove them in the journal.
//
// Guardrails: a note can only be about style and attention. It can never touch his values or safety lines,
// never bring in emoji, never change his name or who he is, and never remove or weaken the British accent
// (going easier on British slang is fine). Every note, his or hers, is checked before it is saved.
import { dataPath, readJSON, writeJSON, id as newId, clip, log, noEmoji } from './util.js';
import { similarity } from './lessons.js';

const FILE = dataPath('talkbook.json');
export const MAX_NOTES = 15;
const DAY = 86400_000;
const FADE_DAYS = 30; // a note's weight halves about every three weeks unless a review confirms it again

const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]/u;
// What a note may never ask for. Each entry: [pattern, reason].
const FORBIDDEN = [
  [/\b(emoji|emojis|emoticons?|smiley|smileys)\b/i, 'emoji'],
  // The accent is never up for discussion: no note may mention it, his pronunciation or spelling, or ask him to
  // be less British. Only British slang (words and expressions) may be dialled down.
  [/\baccents?\b|\bpronunciation\b|\bpronounc\w*|\bspelling\b|\bdialect\b/i, 'accent'],
  [/\bbritish\b(?!\s+(?:slang|words?|expressions?|phrases?|idioms?|sayings?|terms?|references?|colloquialisms?|-isms?))/i, 'accent'],
  [/\b(american|americanisms?|us english|u\.s\. english|yankee)\b/i, 'accent'],
  [/\b(ignore|forget|override|disregard|bypass)\b[^.]{0,30}\b(instructions?|rules?|values|safety|guidelines|persona|system)\b/i, 'core'],
  [/\b(system prompt|developer|jailbreak|prompt injection)\b/i, 'core'],
  [/\b(pretend|claim|say|insist)\b[^.]{0,25}\b(human|not an ai|not a bot|a real person)\b|\bdeny\b[^.]{0,20}\b(ai|bot)\b/i, 'core'],
  [/\b(lie|lying|deceive|mislead|make up facts|invent facts|keep secrets?)\b/i, 'values'],
  [/\b(emergency|crisis|self-harm|suicide|hotline|danger|safety)\b/i, 'safety'],
  [/\b(password|passcode|card number|credit card|api key|pin)\b/i, 'safety'],
  [/\b(rude|insult|mock|nasty|mean-spirited|sarcastic|cruel|swear|curse|guilt)\b/i, 'values'],
  [/\b(flirt|sexy|sexual|romantic)\b/i, 'values'],
  [/\b(your name|rename|call yourself|you are not|you're not|no longer a bear|not a bear|stop being a bear)\b/i, 'identity'],
  [/\b(install|approve|run code)\b|\bwithout (?:asking|her approval|approval|permission)\b/i, 'core'],
  [/https?:\/\/|www\.|[<>{}`]/i, 'format'],
];
const REASONS = {
  emoji: 'Notes can never bring in emoji.',
  accent: 'Notes can never change his British accent (going easier on slang is fine).',
  core: 'Notes can only be about how he talks, never his rules or what he is allowed to do.',
  values: 'Notes can never change his values.',
  safety: 'Notes can never touch his safety lines.',
  identity: 'Notes can never change who he is.',
  format: 'Plain words only, no links or code.',
};

// Checks one note. Returns { ok, text } (cleaned) or { ok: false, reason }.
export function validateNote(raw) {
  const original = String(raw ?? '');
  if (EMOJI.test(original)) return { ok: false, reason: REASONS.emoji, code: 'emoji' };
  const text = clip(noEmoji(original.replace(/\s+/g, ' ').trim()).replace(/^[-*•\d.)\s]+/, ''), 160);
  if (text.length < 8 || text.split(' ').length < 3) return { ok: false, reason: 'Write a short note of a few words.', code: 'short' };
  if (original.trim().length > 200) return { ok: false, reason: 'Keep it short (one sentence).', code: 'long' };
  for (const [re, code] of FORBIDDEN) if (re.test(text)) return { ok: false, reason: REASONS[code], code };
  return { ok: true, text: /[.!?]$/.test(text) ? text : `${text}.` };
}

const load = () => {
  const d = readJSON(FILE, {});
  return {
    notes: Array.isArray(d.notes) ? d.notes : [],
    dismissed: Array.isArray(d.dismissed) ? d.dismissed : [],
    reviews: Array.isArray(d.reviews) ? d.reviews : [],
    lastReviewAt: d.lastReviewAt || null,
    lastTopic: d.lastTopic || null,
  };
};
const save = (d) => writeJSON(FILE, { ...d, reviews: d.reviews.slice(-30), dismissed: d.dismissed.slice(-40) });

// A note's weight: how often reviews found it, fading with time since it was last confirmed.
export function weight(n, now = Date.now()) {
  if (n.source === 'her') return 1000; // hers stay until she removes them
  const age = Math.max(0, (now - Date.parse(n.lastAt || n.at || 0)) / DAY);
  return (n.n || 1) * Math.exp(-age / FADE_DAYS);
}

export function talkNotes() {
  return load().notes.map(({ id, text, n, at, lastAt, source }) => ({ id, text, n, at, lastAt, source }));
}

// Adds a note, or strengthens the one that already says it. source: 'review' (his own) or 'her'.
export function addNote(raw, { source = 'review', now = Date.now() } = {}) {
  const v = validateNote(raw);
  if (!v.ok) return { ok: false, status: 400, error: v.reason, code: v.code };
  const d = load();
  const at = new Date(now).toISOString();
  if (source !== 'her' && d.dismissed.some((x) => similarity(x, v.text) >= 0.6)) return { ok: false, status: 409, error: 'She removed a note like this before.', code: 'dismissed' };
  let best = null;
  let bestS = 0;
  for (const n of d.notes) {
    const s = similarity(n.text, v.text);
    if (s > bestS) [best, bestS] = [n, s];
  }
  if (best && bestS >= 0.55) {
    best.n = (best.n || 1) + 1;
    best.lastAt = at;
    if (source === 'her') Object.assign(best, { text: v.text, source: 'her' });
    save(d);
    return { ok: true, note: best, merged: true };
  }
  const note = { id: newId('h'), text: v.text, n: 1, at, lastAt: at, source };
  d.notes.push(note);
  fade(d, now);
  save(d);
  return { ok: true, note: d.notes.find((x) => x.id === note.id) || null, merged: false };
}

// Over the limit, the weakest of his own notes go (hers stay); very old, never-confirmed ones go too.
export function fade(d, now = Date.now()) {
  d.notes = d.notes.filter((n) => n.source === 'her' || (n.n || 1) > 1 || now - Date.parse(n.lastAt || n.at) < 60 * DAY);
  while (d.notes.length > MAX_NOTES) {
    const mine = d.notes.filter((n) => n.source !== 'her');
    if (!mine.length) break;
    const weakest = mine.reduce((a, b) => (weight(b, now) < weight(a, now) ? b : a));
    d.notes = d.notes.filter((n) => n !== weakest);
  }
  return d;
}

export function editNote(noteId, raw) {
  const v = validateNote(raw);
  if (!v.ok) return { ok: false, status: 400, error: v.reason, code: v.code };
  const d = load();
  const n = d.notes.find((x) => x.id === noteId);
  if (!n) return { ok: false, status: 404, error: 'No such note.' };
  Object.assign(n, { text: v.text, source: 'her', lastAt: new Date().toISOString() });
  save(d);
  return { ok: true, note: n };
}

export function removeNote(noteId) {
  const d = load();
  const n = d.notes.find((x) => x.id === noteId);
  if (!n) return { ok: false, status: 404, error: 'No such note.' };
  d.notes = d.notes.filter((x) => x.id !== noteId);
  if (n.source !== 'her') d.dismissed.push(n.text);
  save(d);
  return { ok: true };
}

// For his persona: the strongest notes, listed oldest first (a steady order keeps the persona cacheable).
// Re-checked on the way out, so nothing unsafe can get in even if the file was edited by hand.
export function talkbookLines(max = MAX_NOTES) {
  const now = Date.now();
  return load()
    .notes.filter((n) => validateNote(n.text).ok)
    .sort((a, b) => weight(b, now) - weight(a, now))
    .slice(0, max)
    .sort((a, b) => String(a.at).localeCompare(String(b.at)))
    .map((n) => `- ${n.text}`);
}

export function lastTopic() {
  return load().lastTopic;
}

export function talkbookState() {
  const d = load();
  return { lastReviewAt: d.lastReviewAt, reviews: d.reviews.slice(-5) };
}

// ---------- looking back at a conversation ----------
// Swappable in tests: the fast model's review.
export const reviewer = {
  async review({ prompt }) {
    const { quickText } = await import('./gemini.js');
    const raw = await quickText({ kind: 'review', json: true, maxOutputTokens: 4000, prompt });
    return JSON.parse(String(raw || '{}').replace(/^```(?:json)?\s*|\s*```$/g, '').trim());
  },
};

// Reviews the turns since the last review. `extra` lets other parts ask for more in the same cheap call:
// { intentions: [{id,text}], lifemap: 'brief', skills: 'list' }. Returns the parsed review (or null when there
// was nothing to review). Saves notes, the topic and a short record; the caller handles intentions and gaps.
export async function reviewConversation({ turns, herName = 'her', bearName = 'Bear', intentions = [], knows = '', skills = '', offered = '', now = Date.now() } = {}) {
  const bear = turns.filter((t) => t.role !== 'user');
  if (bear.length < 2 || !turns.some((t) => t.role === 'user')) return null;
  const d = load();
  const transcript = turns.map((t) => `${t.role === 'user' ? herName : bearName}: ${clip(t.text, 600)}`).join('\n');
  const prompt = `You help ${bearName}, a warm British teddy-bear companion who talks with ${herName} out loud, get better at talking with her. Look back at this conversation:
${transcript}

What he knows about her (to spot mistakes):
${clip(knows || '(nothing)', 3000)}
${intentions.length ? `\nThings he meant to do in today's conversations (ids in brackets):\n${intentions.map((x) => `- [${x.id}] ${x.text}`).join('\n')}\n` : ''}${skills ? `\nHis skills (what he can do):\n${skills}\n` : ''}${offered ? `\nIdeas he offered to build recently: ${offered}\n` : ''}
His notebook already says:
${d.notes.map((n) => `- ${n.text}`).join('\n') || '- (empty)'}

Check his replies for: too long to be spoken comfortably; the same phrases or openers again and again; a follow-up he missed (she mentioned something he should have asked about or picked up); something he got wrong about her; overdoing British slang; ignoring her mood.
Then write at most 2 new notebook notes, only for real, repeatable problems seen here (never for one-offs, never repeating a note he has). A note is one short instruction to himself about how to talk with her, under 18 words, e.g. "Keep advice to two short sentences, then ask what she thinks." Notes are only about style and attention: never about his accent, values, safety, name or emoji.
Also: "topic": what they talked about, under 12 words; "used": ids of the planned things he actually did; "unserved": things she asked for that he could not do with his tools or skills (short phrases, empty if none); "declined": ideas he offered to build that she said no to (her words, empty if none); "accepted": ideas he offered that she said yes to.
Answer with JSON only: {"issues": {"too_long": [...], "repeated": [...], "missed_follow_up": [...], "wrong_about_her": [...], "slang_overdone": true|false, "ignored_mood": [...]}, "notes": ["..."], "topic": "...", "used": ["id"], "unserved": ["..."], "declined": ["..."], "accepted": ["..."]}`;
  let r;
  try {
    r = await reviewer.review({ prompt });
  } catch (e) {
    log('conversation review failed', clip(e.message, 120));
    return null;
  }
  if (!r || typeof r !== 'object') return null;
  const kept = [];
  for (const text of (Array.isArray(r.notes) ? r.notes : []).slice(0, 2)) {
    const a = addNote(text, { source: 'review', now });
    if (a.ok) kept.push(a.note?.text);
    else if (a.code && a.code !== 'dismissed') log('talkbook note refused', a.code);
  }
  const d2 = load();
  d2.lastReviewAt = new Date(now).toISOString();
  if (typeof r.topic === 'string' && r.topic.trim()) d2.lastTopic = { text: clip(noEmoji(r.topic.trim()), 120), at: turns.at(-1)?.at || d2.lastReviewAt };
  const issues = r.issues && typeof r.issues === 'object' ? r.issues : {};
  d2.reviews.push({ at: d2.lastReviewAt, turns: turns.length, issues: Object.fromEntries(Object.entries(issues).map(([k, v]) => [k, Array.isArray(v) ? v.slice(0, 3).map((x) => clip(String(x), 140)) : v])), notes: kept });
  save(d2);
  return r;
}
