// He learns her taste from how she reacts to what he makes: which skills she keeps or turns down (and why),
// the changes she asks for, how long she spends in each app, the outfits she picks, and the ideas she says
// yes or no to. Every so often the fast model distills those events into a few short notes ("Prefers calm,
// untimed games"), which then guide the workshop, his drawings, his weekly ideas and his persona.
// Stored in data/taste.json: { events (last 200), notes, dismissed }.
import { dataPath, readJSON, writeJSON, id as newId, clip, log, noEmoji } from './util.js';
import { config } from './config.js';
import { parts } from './clock.js';
import { quickText, spendToday } from './gemini.js';

const FILE = dataPath('taste.json');
const MAX_EVENTS = 200;
const MAX_NOTES = 12;
const MIN_GAP_MS = 6 * 3600_000; // at most ~4 distillations a day
const TYPES = new Set(['kept', 'not-kept', 'change', 'usage', 'outfit-worn', 'outfit-asked', 'idea-accepted', 'idea-declined']);

let timer = null;
let soon = null;
let distilling = false;

const load = () => {
  const t = readJSON(FILE, {});
  return { events: Array.isArray(t.events) ? t.events : [], notes: Array.isArray(t.notes) ? t.notes : [], dismissed: Array.isArray(t.dismissed) ? t.dismissed : [], lastDistill: t.lastDistill || null, lastEventAt: t.lastEventAt || null };
};
const save = (t) => writeJSON(FILE, t);

export function initTaste() {
  clearInterval(timer);
  timer = setInterval(() => maybeDistill().catch((e) => log('taste failed', e.message)), 30 * 60_000);
  timer.unref?.();
}

// type: one of TYPES. d: small details ({ skill, name, description, kind, request, reason, text, ms, outfit, idea }).
export function recordTaste(type, d = {}) {
  if (!TYPES.has(type)) return;
  const t = load();
  const at = new Date().toISOString();
  const ev = { type, at };
  for (const [k, n] of [['skill', 60], ['name', 60], ['description', 200], ['kind', 10], ['request', 300], ['reason', 300], ['text', 300], ['outfit', 60], ['idea', 300]]) {
    if (d[k] != null && String(d[k]).trim()) ev[k] = clip(String(d[k]).replace(/\s+/g, ' ').trim(), n);
  }
  if (type === 'usage') {
    const ms = Math.max(0, Math.min(6 * 3600_000, Math.round(+d.ms || 0)));
    if (ms < 3000) return; // a peek, not a use
    // One running total per app per day, so a favourite doesn't crowd everything else out of the log.
    const day = parts(new Date(), config().timezone).date;
    const last = t.events.findLast((e) => e.type === 'usage' && e.skill === ev.skill && e.day === day);
    if (last) {
      last.ms += ms;
      last.opens = (last.opens || 1) + 1;
      last.at = at;
    } else t.events.push({ ...ev, ms, opens: 1, day });
  } else t.events.push(ev);
  t.events = t.events.slice(-MAX_EVENTS);
  t.lastEventAt = at;
  save(t);
  clearTimeout(soon);
  soon = setTimeout(() => maybeDistill().catch((e) => log('taste failed', e.message)), 2 * 60_000);
  soon.unref?.();
}

// Same, with the details taken from a skill (and the version she reacted to).
export function recordSkillTaste(type, s, n, extra = {}) {
  if (!s) return;
  const v = s.versions?.find((x) => x.n === +n);
  recordTaste(type, { skill: s.id, name: s.name, description: s.description, kind: s.kind, request: v?.request, ...extra });
}

export function tasteNotes() {
  return load().notes.map(({ id, text, at, n }) => ({ id, text, at, n }));
}

export function addTasteNote(text) {
  text = clip(noEmoji(String(text || '').replace(/\s+/g, ' ').trim()), 140);
  if (text.length < 3) return { ok: false, status: 400, error: 'Write the note first.' };
  const t = load();
  if (t.notes.length >= MAX_NOTES) {
    // Make room by letting go of the least-supported learned note.
    const learned = t.notes.filter((x) => x.source !== 'creator').sort((a, b) => a.n - b.n || a.at.localeCompare(b.at));
    if (!learned.length) return { ok: false, status: 400, error: `There are already ${MAX_NOTES} notes. Delete one first.` };
    t.notes = t.notes.filter((x) => x.id !== learned[0].id);
  }
  const note = { id: newId('k'), text, at: new Date().toISOString(), n: 1, source: 'creator' };
  t.notes.push(note);
  save(t);
  return { ok: true, note: { id: note.id, text: note.text, at: note.at, n: note.n } };
}

export function deleteTasteNote(noteId) {
  const t = load();
  const gone = t.notes.find((x) => x.id === noteId);
  if (!gone) return { ok: false, status: 404, error: 'No such note.' };
  t.notes = t.notes.filter((x) => x.id !== noteId);
  // Remembered so the next distillation doesn't bring it straight back.
  if (gone.source !== 'creator') t.dismissed = [...t.dismissed, gone.text].slice(-30);
  save(t);
  return { ok: true };
}

// A short block for other prompts, or '' when nothing is known yet.
export function tasteBrief(heading = 'What she likes, learned from how she reacts to what you make') {
  const notes = load().notes;
  if (!notes.length) return '';
  return `${heading}:\n${notes.map((n) => `- ${n.text}`).join('\n')}`;
}

// One line for his persona.
export function tasteLine() {
  const notes = load().notes.slice(0, 6);
  return notes.length ? `What you've learned about her taste in the things you make for her: ${notes.map((n) => n.text.replace(/\.$/, '')).join('; ')}.` : '';
}

function describe(e) {
  const when = e.at.slice(0, 10);
  const what = [e.name && `"${e.name}"`, e.kind && `(${e.kind})`, e.description && `: ${e.description}`].filter(Boolean).join(' ');
  switch (e.type) {
    case 'kept':
      return `${when} KEPT ${what}${e.request ? ` | she had asked: ${e.request}` : ''}`;
    case 'not-kept':
      return `${when} DID NOT KEEP ${what}${e.reason ? ` | her reason: ${e.reason}` : ''}${e.request ? ` | request: ${e.request}` : ''}`;
    case 'change':
      return `${when} ASKED TO CHANGE ${what} | change: ${e.text || e.request || ''}`;
    case 'usage':
      return `${e.day || when} USED ${what} for ${Math.round(e.ms / 60000) || '<1'} min over ${e.opens || 1} visit(s)`;
    case 'outfit-worn':
      return `${when} PUT HIM IN the outfit "${e.outfit || e.name}"`;
    case 'outfit-asked':
      return `${when} ASKED HIM TO MAKE an outfit: ${e.idea || e.text}`;
    case 'idea-accepted':
      return `${when} SAID YES to his idea: ${e.idea || e.text}`;
    case 'idea-declined':
      return `${when} SAID NO to his idea: ${e.idea || e.text}`;
    default:
      return `${when} ${e.type} ${what}`;
  }
}

function parseNotes(raw) {
  try {
    const j = JSON.parse(String(raw || '').replace(/^```(?:json)?\s*|\s*```$/g, '').trim());
    return Array.isArray(j) ? j : Array.isArray(j?.notes) ? j.notes : null;
  } catch {
    return null;
  }
}

// Distills the events into notes, at most every few hours and only when something new happened.
export async function maybeDistill({ force = false } = {}) {
  if (distilling) return null;
  const t = load();
  if (!t.events.length) return null;
  if (!force) {
    if (t.lastDistill && t.lastEventAt && t.lastEventAt <= t.lastDistill) return null;
    if (t.lastDistill && Date.now() - Date.parse(t.lastDistill) < MIN_GAP_MS) return null;
    const s = spendToday();
    if (s.sleepy || s.left < 0.1) return null;
  }
  distilling = true;
  try {
    const c = config();
    const creator = t.notes.filter((n) => n.source === 'creator');
    const learned = t.notes.filter((n) => n.source !== 'creator');
    const room = Math.max(0, MAX_NOTES - creator.length);
    if (!room) return null;
    const raw = await quickText({
      kind: 'taste',
      json: true,
      maxOutputTokens: 3000,
      prompt: `You help ${c.bearName}, a teddy-bear companion who builds small apps, draws outfits for himself and suggests ideas for ${c.herName}, learn her taste from how she reacts.
What happened (oldest first):
${t.events.map(describe).join('\n')}

Notes you already have (keep, merge, reword or drop them; keep the id of a note you keep or reword):
${learned.map((n) => `- [${n.id}] (seen ${n.n}x) ${n.text}`).join('\n') || '- none'}
Notes her family wrote by hand (always true; don't repeat them):
${creator.map((n) => `- ${n.text}`).join('\n') || '- none'}
Notes she or her family deleted (never bring these back):
${t.dismissed.map((x) => `- ${x}`).join('\n') || '- none'}

Write at most ${room} short notes about her taste that would help him make things she loves: look and feel (colours, mood, style), kinds of apps and games, pace (calm or timed), what she uses a lot, what she turns down and why. Each note is one plain sentence under 12 words, like "Prefers calm, untimed games" or "Likes muted sage and cream colours". Only write what the events actually support; a single event is weak evidence, so phrase those gently ("May like..."). No emoji. n is how many events support the note.
Answer with JSON only: {"notes": [{"id": "existing id or empty", "text": "...", "n": 2}]}`,
    });
    const list = parseNotes(raw);
    if (!list) {
      log('taste: could not read the notes');
      return null;
    }
    const now = new Date().toISOString();
    const byId = new Map(learned.map((n) => [n.id, n]));
    const seen = new Set(creator.map((n) => n.text.toLowerCase()));
    const fresh = [];
    for (const x of list) {
      const text = clip(noEmoji(String(x?.text || '').replace(/\s+/g, ' ').trim()), 120);
      if (text.length < 6 || seen.has(text.toLowerCase())) continue;
      seen.add(text.toLowerCase());
      const old = byId.get(String(x?.id || ''));
      const n = Math.max(1, Math.min(200, Math.round(+x?.n || 1)));
      fresh.push({ id: old?.id || newId('k'), text, at: old && old.text === text ? old.at : now, n, source: 'learned' });
      if (fresh.length >= room) break;
    }
    const after = load(); // events may have arrived meanwhile; only the notes change here
    after.notes = [...after.notes.filter((n) => n.source === 'creator'), ...fresh].slice(0, MAX_NOTES);
    after.lastDistill = now;
    save(after);
    log('taste notes', fresh.length);
    return after.notes;
  } finally {
    distilling = false;
  }
}
