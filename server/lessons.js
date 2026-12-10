// The workshop's lessons notebook. Every time a test fails and a fix makes it pass, the fixer writes down
// the root cause as one short rule ("Wait for bear.storage.get before rendering the list"). Lessons are
// de-duplicated (the same lesson said another way only raises its count), kept in data/lessons.json, and
// the most relevant ones are handed to future builds, quick tweaks and self-repairs so the same mistake
// is not made twice.
import { dataPath, readJSON, writeJSON, id as newId, clip, noEmoji } from './util.js';

const FILE = dataPath('lessons.json');
const MAX = 80;

const STOP = new Set(
  'a an and the to of in on for with by is are be it its it’s this that these those as at or if when then than so do does did not no use using used make makes made from into only always never before after every each your you their them they he she his her we our can will should must just also more most less very'.split(' '),
);

// Words that carry the meaning of a lesson, lightly stemmed so "taps"/"tapping"/"tapped" meet.
export function tokens(text) {
  return [
    ...new Set(
      String(text || '')
        .toLowerCase()
        .replace(/[`'"’“”]/g, '')
        .split(/[^a-z0-9_.#-]+/)
        .map((w) => w.replace(/^[.#-]+|[.#-]+$/g, ''))
        .filter((w) => w.length > 1 && !STOP.has(w))
        .map((w) => w.replace(/(ing|ed|es|s)$/, (m) => (w.length - m.length >= 4 ? '' : m))),
    ),
  ];
}

// 0..1: how much two lessons say the same thing (Jaccard, or containment for a short one inside a long one).
export function similarity(a, b) {
  const A = new Set(tokens(a));
  const B = new Set(tokens(b));
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  const jaccard = both / (A.size + B.size - both);
  const contain = Math.min(A.size, B.size) >= 4 ? both / Math.min(A.size, B.size) : 0;
  return Math.max(jaccard, contain * 0.85);
}

const SAME = 0.6;

export function guessTags(text) {
  const t = String(text || '').toLowerCase();
  const tags = [];
  if (/tools\.js|abilit|quickjs|sandbox|ctx\.|toolTest|schedule/.test(t)) tags.push('ability');
  if (/ui\.html|css|button|layout|tap|screen|overflow|font|scroll|canvas|dom|render|modal|contrast|color|colour/.test(t)) tags.push('ui');
  if (/test|step|selector|determin|expect/.test(t)) tags.push('tests');
  if (/storage|saved|persist|bear\.db/.test(t)) tags.push('storage');
  if (/manifest/.test(t)) tags.push('manifest');
  if (/date|time|timezone|day|week|streak/.test(t)) tags.push('dates');
  return tags;
}

function load() {
  const d = readJSON(FILE, {});
  return Array.isArray(d.lessons) ? d.lessons : [];
}
function save(list) {
  writeJSON(FILE, { lessons: list });
}

export function lessons() {
  return load();
}

// Adds a lesson, or strengthens the one that already says it. Returns { lesson, merged }.
export function addLesson(text, { tags, source = 'build', skill } = {}) {
  text = clip(noEmoji(String(text || '').replace(/\s+/g, ' ').trim()).replace(/^lesson:\s*/i, ''), 220);
  if (text.length < 12 || tokens(text).length < 3) return { lesson: null, merged: false };
  const list = load();
  const now = new Date().toISOString();
  let best = null;
  let bestScore = 0;
  for (const l of list) {
    const s = similarity(l.text, text);
    if (s > bestScore) {
      bestScore = s;
      best = l;
    }
  }
  if (best && bestScore >= SAME) {
    best.n = (best.n || 1) + 1;
    best.lastAt = now;
    best.tags = [...new Set([...(best.tags || []), ...(tags || guessTags(text))])];
    // A more specific wording of the same lesson replaces a vaguer one.
    if (tokens(text).length > tokens(best.text).length + 2 && text.length <= 220) best.text = text;
    save(list);
    return { lesson: best, merged: true };
  }
  const lesson = { id: newId('l'), text, tags: tags || guessTags(text), n: 1, at: now, lastAt: now, source, ...(skill ? { skill } : {}) };
  list.push(lesson);
  // Full: let go of the weakest (fewest sightings, then oldest).
  while (list.length > MAX) {
    let weakest = 0;
    for (let i = 1; i < list.length; i++) {
      const a = list[i];
      const b = list[weakest];
      if ((a.n || 1) < (b.n || 1) || ((a.n || 1) === (b.n || 1) && (a.lastAt || '') < (b.lastAt || ''))) weakest = i;
    }
    list.splice(weakest, 1);
  }
  save(list);
  return { lesson, merged: false };
}

export function removeLesson(lessonId) {
  const list = load();
  const next = list.filter((l) => l.id !== lessonId);
  if (next.length === list.length) return false;
  save(next);
  return true;
}

// The lessons worth reading before this job: matching kind, words in common with the request, and the
// ones learned most often.
export function relevantLessons({ kind, text = '', limit = 8 } = {}) {
  const list = load();
  if (!list.length) return [];
  const want = new Set(tokens(text));
  const kindTags = kind === 'ability' ? ['ability'] : kind === 'both' ? ['ability', 'ui'] : ['ui'];
  const now = Date.now();
  return list
    .map((l) => {
      let s = Math.log2(1 + (l.n || 1));
      if ((l.tags || []).some((t) => kindTags.includes(t))) s += 1;
      if (kind === 'ability' && (l.tags || []).includes('ui') && !(l.tags || []).includes('ability')) s -= 1.5;
      let overlap = 0;
      for (const w of tokens(l.text)) if (want.has(w)) overlap++;
      s += Math.min(2, overlap * 0.5);
      const ageDays = (now - Date.parse(l.lastAt || l.at || 0)) / 86400_000;
      s -= Math.min(1, ageDays / 120);
      return { l, s };
    })
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map(({ l }) => l);
}

// Pulls "LESSON: ..." and "ROOT CAUSE: ..." lines out of a fixer's answer.
export function extractLessons(text) {
  const out = { lessons: [], rootCause: '' };
  for (const line of String(text || '').split('\n')) {
    const m = /^\s*[-*]?\s*(?:\*\*)?(lesson|root cause)(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.+)$/i.exec(line);
    if (!m) continue;
    const body = m[2].replace(/\*\*/g, '').trim();
    if (/^root/i.test(m[1])) out.rootCause ||= clip(body, 300);
    else if (body.length > 10) out.lessons.push(clip(body, 220));
  }
  return out;
}
