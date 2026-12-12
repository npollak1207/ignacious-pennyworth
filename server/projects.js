// Projects: folders for the bigger things in her life (a wedding, a move, a course, a book), each with its own
// chats, the files she shared in it, the writing they did together, its tasks, and notes he keeps about it, plus
// her own instructions for how he should help with it. When a project is open, everything new (chats, files,
// canvases, tasks) goes in it, and he sees the project's instructions, notes and files in his context.
// Kept in data/projects.json: { active: id | null, projects: [...] }.
import { newChat, chatHooks, listChats } from './chats.js';
import { getMedia } from './media.js';
import { listCanvases } from './canvas.js';
import { listTasks } from './tasks.js';
import { dataPath, readJSON, writeJSON, clip, log } from './util.js';

const FILE = () => dataPath('projects.json');
const MAX = 40;
const MAX_NOTES = 60;
const load = () => readJSON(FILE(), { active: null, projects: [] });
const save = (st) => writeJSON(FILE(), st);
const newId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
export const projectHooks = { now: () => Date.now() };

export const activeProjectId = () => {
  const st = load();
  return st.projects.some((p) => p.id === st.active) ? st.active : null;
};
export const activeProject = () => {
  const st = load();
  return st.projects.find((p) => p.id === st.active) || null;
};
// A chat she closes while a project is open belongs to it (chats.js asks).
chatHooks.project = activeProjectId;

function full(p) {
  const chats = listChats();
  const st = load();
  return {
    id: p.id,
    name: p.name,
    instructions: p.instructions || '',
    notes: p.notes || [],
    created: p.created,
    active: st.active === p.id,
    chats: chats.chats.filter((c) => c.project === p.id).map(({ id, title, end }) => ({ id, title, end })),
    files: (p.files || [])
      .map((id) => getMedia(id))
      .filter(Boolean)
      .map((it) => ({ id: it.id, name: it.name || it.title, kind: it.docKind || it.kind })),
    canvases: listCanvases().filter((c) => c.project === p.id),
    tasks: listTasks().filter((t) => t.project === p.id && t.status !== 'deleted'),
  };
}
export const listProjects = () => {
  const st = load();
  return { active: activeProjectId(), projects: st.projects.map(full) };
};
export const getProject = (id) => {
  const p = load().projects.find((x) => x.id === id);
  return p ? full(p) : null;
};

export function createProject({ name, instructions = '' } = {}) {
  name = clip(String(name || '').trim(), 60);
  if (!name) return { ok: false, error: 'Give the project a name.' };
  const st = load();
  if (st.projects.length >= MAX) return { ok: false, error: `Up to ${MAX} projects.` };
  if (st.projects.some((p) => p.name.toLowerCase() === name.toLowerCase())) return { ok: false, error: 'There is a project with that name already.' };
  const p = { id: newId(), name, instructions: clip(String(instructions || '').trim(), 2000), notes: [], files: [], created: new Date(projectHooks.now()).toISOString() };
  st.projects.push(p);
  save(st);
  log('project made');
  return { ok: true, project: full(p) };
}
export function updateProject(id, { name, instructions } = {}) {
  const st = load();
  const p = st.projects.find((x) => x.id === id);
  if (!p) return { ok: false, error: 'No such project.' };
  if (name !== undefined) p.name = clip(String(name).trim(), 60) || p.name;
  if (instructions !== undefined) p.instructions = clip(String(instructions).trim(), 2000);
  save(st);
  return { ok: true, project: full(p) };
}
export function deleteProject(id) {
  const st = load();
  const before = st.projects.length;
  st.projects = st.projects.filter((p) => p.id !== id);
  if (st.active === id) st.active = null;
  save(st);
  return { ok: before !== st.projects.length };
}

// Opening a project (or leaving one: id null) starts a new chat, so a chat is all in one project or none.
export function openProject(id) {
  const st = load();
  if (id && !st.projects.some((p) => p.id === id)) return { ok: false, error: 'No such project.' };
  if ((st.active || null) === (id || null)) return { ok: true, active: id || null, same: true };
  newChat(); // closes the chat so far into the project that was open
  const st2 = load();
  st2.active = id || null;
  save(st2);
  return { ok: true, active: id || null };
}

// Files she shares and things they make while a project is open go in it.
export function addToProject(kind, itemId, id = activeProjectId()) {
  if (!id || !itemId) return;
  const st = load();
  const p = st.projects.find((x) => x.id === id);
  if (!p || kind !== 'file') return;
  p.files = [...new Set([...(p.files || []), itemId])].slice(-100);
  save(st);
}

export function projectNote({ action = 'add', text = '', n } = {}) {
  const st = load();
  const p = st.projects.find((x) => x.id === st.active);
  if (!p) return { ok: false, error: 'No project is open.' };
  p.notes ||= [];
  if (action === 'remove') {
    const i = Math.round(+n) - 1;
    if (!(i >= 0 && i < p.notes.length)) return { ok: false, error: 'Which note? (its number)' };
    p.notes.splice(i, 1);
  } else {
    const t = clip(String(text || '').trim(), 400);
    if (!t) return { ok: false, error: 'What should the note say?' };
    p.notes.push(t);
    if (p.notes.length > MAX_NOTES) p.notes.shift();
  }
  save(st);
  return { ok: true, notes: p.notes };
}

// For his persona while a project is open.
export function projectLine() {
  const p = activeProject();
  if (!p) return '';
  const f = full(p);
  const lines = [`# Project open right now: ${p.name}`, 'This chat is part of her project. Keep everything you do in it (files, writing, tasks) about the project unless she changes the subject.'];
  if (p.instructions) lines.push(`Her instructions for this project:\n${p.instructions}`);
  if (f.notes.length) lines.push(`Your notes about it (project_note adds or removes):\n${f.notes.map((n, i) => `${i + 1}. ${n}`).join('\n')}`);
  if (f.files.length) lines.push(`Files in it (ask to see one by its id when needed): ${f.files.map((x) => `${x.name} (${x.id})`).join('; ')}`);
  if (f.canvases.length) lines.push(`Writing in it (open_canvas with the id): ${f.canvases.map((c) => `"${c.title}" (${c.id})`).join('; ')}`);
  if (f.chats.length) lines.push(`Earlier chats in it: ${f.chats.slice(-6).map((c) => `"${c.title}"`).join('; ')} (recall finds what was said)`);
  return lines.join('\n');
}

export const PROJECT_TOOLS = new Set(['project_note', 'switch_project']);
export function projectDeclarations() {
  const st = load();
  const decls = [
    {
      name: 'switch_project',
      description: `Open one of her projects (folders for bigger things, with their own chats, files, writing, tasks and notes), make a new one, or leave the project (name "none"). This starts a fresh chat. Her projects: ${st.projects.map((p) => p.name).join(', ') || 'none yet'}.`,
      parametersJsonSchema: { type: 'object', properties: { name: { type: 'string' }, create: { type: 'boolean', description: 'Make it if there is none by that name' }, instructions: { type: 'string', description: 'For a new project: how she wants you to help with it' } }, required: ['name'] },
    },
  ];
  if (st.active)
    decls.push({
      name: 'project_note',
      description: 'Keep a note in the open project (decisions, dates, budgets, names, what is left to do), or remove one by its number. Notes are what you remember about the project in every chat in it.',
      parametersJsonSchema: { type: 'object', properties: { action: { type: 'string', enum: ['add', 'remove'] }, text: { type: 'string' }, n: { type: 'number' } } },
    });
  return decls;
}
export function runProjectTool(name, args = {}, fx = () => {}) {
  if (name === 'project_note') {
    const r = projectNote(args);
    if (r.ok) fx({ type: 'projects' });
    return r.ok ? { ok: true, notes: r.notes.length, note: 'Kept. No need to mention it unless she asked.' } : r;
  }
  if (name === 'switch_project') {
    const want = String(args.name || '').trim();
    if (!want || /^(none|no project|leave|close)$/i.test(want)) {
      const r = openProject(null);
      fx({ type: 'projects' });
      return { ...r, note: 'Out of the project; a fresh chat started.' };
    }
    const st = load();
    let p = st.projects.find((x) => x.name.toLowerCase() === want.toLowerCase()) || st.projects.find((x) => x.name.toLowerCase().includes(want.toLowerCase()));
    if (!p) {
      if (!args.create) return { ok: false, error: `She has no project called "${clip(want, 40)}". Ask if she wants one made (then call again with create).`, projects: st.projects.map((x) => x.name) };
      const c = createProject({ name: want, instructions: args.instructions });
      if (!c.ok) return c;
      p = c.project;
    }
    const r = openProject(p.id);
    fx({ type: 'projects' });
    return r.ok ? { ok: true, project: p.name, note: `The ${p.name} project is open and a fresh chat started in it.` } : r;
  }
  return { ok: false, error: 'unknown' };
}
