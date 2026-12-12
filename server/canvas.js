// A writing space they share (like a canvas): a letter, a story, a plan, a speech. He writes it (open_canvas), it
// opens beside the chat, and they both change it: she types in it, selects a part and asks for it "warmer",
// "shorter" or anything else (only that part is rewritten), or asks him in the chat (edit_canvas). Every change
// keeps the version before it, so Undo always works. It can be saved as a PDF, a Word file or a Google Doc.
// Kept in data/canvas/<id>.json.
import fs from 'node:fs';
import path from 'node:path';
import { quickText } from './gemini.js';
import { config } from './config.js';
import { dataPath, readJSON, writeJSON, clip, log } from './util.js';

const DIR = () => dataPath('canvas');
const MAX_TEXT = 60_000;
const MAX_VERSIONS = 40;
export const canvasHooks = { write: (o) => quickText(o), now: () => Date.now() };
const okId = (id) => /^c[a-z0-9]{6,20}$/.test(String(id || ''));
const file = (id) => path.join(DIR(), `${id}.json`);
const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export function getCanvas(id) {
  if (!okId(id)) return null;
  return readJSON(file(id), null);
}
function put(c) {
  fs.mkdirSync(DIR(), { recursive: true });
  writeJSON(file(c.id), c);
  return c;
}
export function listCanvases() {
  let names = [];
  try {
    names = fs.readdirSync(DIR()).filter((n) => n.endsWith('.json'));
  } catch {}
  return names
    .map((n) => readJSON(path.join(DIR(), n), null))
    .filter(Boolean)
    .map((c) => ({ id: c.id, title: c.title, updated: c.updated, words: (c.text.match(/\S+/g) || []).length, project: c.project || null }))
    .sort((a, b) => b.updated.localeCompare(a.updated));
}
export const publicCanvas = (c) => c && { id: c.id, title: c.title, text: c.text, updated: c.updated, versions: c.versions.length, by: c.by || 'bear', project: c.project || null };

// A change: the text before it goes on the version list.
function change(c, text, by, why) {
  const t = String(text ?? '').slice(0, MAX_TEXT);
  if (t === c.text) return c;
  c.versions.push({ text: c.text, at: c.updated, why: c.why || '' });
  if (c.versions.length > MAX_VERSIONS) c.versions.splice(0, c.versions.length - MAX_VERSIONS);
  c.text = t;
  c.by = by;
  c.why = clip(why || '', 80);
  c.updated = new Date(canvasHooks.now()).toISOString();
  return put(c);
}

export function createCanvas({ title = 'Untitled', text = '', project = null } = {}) {
  const now = new Date(canvasHooks.now()).toISOString();
  return put({ id: newId(), title: clip(String(title).trim(), 100) || 'Untitled', text: String(text || '').slice(0, MAX_TEXT), created: now, updated: now, versions: [], by: 'bear', ...(project ? { project } : {}) });
}
// Her own typing (the editor saves as she goes): one version per pause, not per key.
export function saveCanvasText(id, text, title) {
  const c = getCanvas(id);
  if (!c) return null;
  if (title) c.title = clip(String(title).trim(), 100) || c.title;
  if (c.by === 'her' && canvasHooks.now() - Date.parse(c.updated) < 120_000) {
    c.text = String(text ?? '').slice(0, MAX_TEXT);
    c.updated = new Date(canvasHooks.now()).toISOString();
    return put(c);
  }
  return change(c, text, 'her', 'her changes');
}
export function undoCanvas(id) {
  const c = getCanvas(id);
  if (!c?.versions.length) return c;
  const v = c.versions.pop();
  c.text = v.text;
  c.updated = new Date(canvasHooks.now()).toISOString();
  c.by = 'undo';
  return put(c);
}
export function deleteCanvas(id) {
  if (!okId(id)) return false;
  try {
    fs.unlinkSync(file(id));
    return true;
  } catch {
    return false;
  }
}

// Rewrites the whole text, or only the part from start to end, as she asks. The rest stays exactly as it is.
export async function reviseCanvas(id, { instruction, start = null, end = null } = {}) {
  const c = getCanvas(id);
  if (!c) return { ok: false, error: 'No such canvas' };
  const how = clip(String(instruction || '').trim(), 600);
  if (!how) return { ok: false, error: 'How should it change?' };
  const cfg = config();
  const s = Number.isInteger(start) ? Math.max(0, Math.min(start, c.text.length)) : null;
  const e = Number.isInteger(end) ? Math.max(s ?? 0, Math.min(end, c.text.length)) : null;
  const part = s !== null && e !== null && e > s;
  const system = `You are ${cfg.bearName}, helping ${cfg.herName} with something she is writing. Write in her voice unless she says otherwise. Keep her meaning, names and facts; never add things she did not say unless asked. Reply with only the new text: no quotes around it, no comments, no Markdown fences.`;
  const prompt = part
    ? `The whole piece (for context; do not repeat it):\n<<<\n${clip(c.text, 30_000)}\n>>>\n\nRewrite ONLY this part of it:\n<<<\n${c.text.slice(s, e)}\n>>>\nHow: ${how}\nThe new part must fit back where the old one was (same kind of start and end, no extra blank lines).`
    : `Here is the piece "${c.title}":\n<<<\n${c.text}\n>>>\n\nChange it: ${how}\nReply with the whole new piece.`;
  let out;
  try {
    out = await canvasHooks.write({ prompt, system, kind: 'canvas', maxOutputTokens: part ? 4000 : 16000 });
  } catch (err) {
    log('canvas revise failed', clip(err.message, 120));
    return { ok: false, error: 'That did not work just now.' };
  }
  out = String(out || '')
    .replace(/^```\w*\n?|\n?```$/g, '')
    .replace(/^<<<\n?|\n?>>>$/g, '');
  if (!out.trim()) return { ok: false, error: 'That did not work just now.' };
  // keep the selection's own surrounding spaces
  if (part) {
    const old = c.text.slice(s, e);
    const lead = /^\s*/.exec(old)[0];
    const trail = /\s*$/.exec(old)[0];
    out = lead + out.trim() + trail;
  }
  const text = part ? c.text.slice(0, s) + out + c.text.slice(e) : out.trim();
  change(c, text, 'bear', how);
  return { ok: true, canvas: publicCanvas(getCanvas(id)), changed: part ? { start: s, end: s + out.length } : null };
}

// ---------- what is open on her screen ----------
// Her screen tells the server which canvas is open beside the chat and what part of it she has selected, so "make
// this bit warmer" in the chat changes just that part.
let focus = null; // { id, start, end, at }
const FOCUS_MS = 30 * 60_000;
export function noteFocus(id, { open = true, start = null, end = null } = {}) {
  if (!open) {
    if (focus?.id === id) focus = null;
    return;
  }
  if (!getCanvas(id)) return;
  const s = Number.isInteger(start) ? start : null;
  const e = Number.isInteger(end) ? end : null;
  focus = { id, start: s, end: e !== null && s !== null && e > s ? e : null, at: canvasHooks.now() };
}
export function selectionFor(id) {
  if (!focus || focus.id !== id || canvasHooks.now() - focus.at > FOCUS_MS || focus.end === null) return null;
  return { start: focus.start, end: focus.end };
}
export function canvasLine() {
  if (!focus || canvasHooks.now() - focus.at > FOCUS_MS) return '';
  const c = getCanvas(focus.id);
  if (!c) return '';
  const sel = selectionFor(c.id);
  return `Open beside the chat: the canvas "${c.title}" [${c.id}] (${(c.text.match(/\S+/g) || []).length} words; she may have edited it). ${sel ? `She has selected this part: "${clip(c.text.slice(sel.start, sel.end), 300)}"; "this", "that bit" means it, and edit_canvas changes only it.` : 'Changes she asks for in the chat go through edit_canvas.'}`;
}

// ---------- his tools ----------
export const CANVAS_TOOLS = new Set(['open_canvas', 'edit_canvas']);
export function canvasDeclarations() {
  return [
    {
      name: 'open_canvas',
      description:
        "Open a writing space beside the chat for something you write together and keep changing: a letter, a story, an essay, a speech, a plan, a long message. Write the first version in text. She can edit it herself, select a part and ask for changes, and save it as PDF, Word or a Google Doc. Use for anything longer than a paragraph that she will want to work on; for quick answers just reply. With id, opens one you made before.",
      parametersJsonSchema: { type: 'object', properties: { title: { type: 'string' }, text: { type: 'string', description: 'The first version (plain text, Markdown headings and lists are fine)' }, id: { type: 'string' } } },
    },
    {
      name: 'edit_canvas',
      description: 'Change the writing on the canvas as she asks in the chat ("make the second paragraph funnier", "shorter", "add a line about Sunday"). Give the instruction; the part she selected, if any, is the only part changed. Or give the whole new text.',
      parametersJsonSchema: { type: 'object', properties: { id: { type: 'string' }, instruction: { type: 'string' }, text: { type: 'string', description: 'The whole new text, when you rewrite it yourself' } }, required: ['id'] },
    },
  ];
}
// sel(id) gives the part she has selected on her screen right now ({ start, end }), if any.
export async function runCanvasTool(name, args = {}, fx = () => {}, { sel, project } = {}) {
  if (name === 'open_canvas') {
    let c = args.id ? getCanvas(args.id) : null;
    if (args.id && !c) return { ok: false, error: 'No canvas with that id.' };
    if (!c) {
      if (!String(args.text || '').trim()) return { ok: false, error: 'Write the first version in text.' };
      c = createCanvas({ title: args.title, text: args.text, project: project?.() || null });
    }
    fx({ type: 'canvas', canvas: publicCanvas(c) });
    return { ok: true, id: c.id, note: 'It is open beside the chat. Say a line about it (not the whole text); she can change it or ask you to.' };
  }
  if (name === 'edit_canvas') {
    const c = getCanvas(args.id);
    if (!c) return { ok: false, error: 'No canvas with that id.' };
    let r;
    if (args.text && !args.instruction) {
      change(c, args.text, 'bear', 'his rewrite');
      r = { ok: true, canvas: publicCanvas(getCanvas(c.id)) };
    } else {
      const s = sel?.(c.id);
      r = await reviseCanvas(c.id, { instruction: args.instruction, ...(s ? { start: s.start, end: s.end } : {}) });
    }
    if (!r.ok) return r;
    fx({ type: 'canvas', canvas: r.canvas, changed: r.changed || null });
    return { ok: true, note: 'Changed on her screen (Undo brings the old one back). Say what you changed in a few words.' };
  }
  return { ok: false, error: 'unknown' };
}
