// Her tasks: work he does for her at a time, once or again and again, and reports back on ("every morning at 7,
// the weather and my day", "every Friday, find something fun to do this weekend"). A task can also be a watch:
// he checks every day and only tells her when something comes true ("when these boots drop under $80"), then
// stops watching.
// A reminder (schedule_moment) only says something at a time; a task does the work then (errand.js: search,
// her calendar, her email when connected) and the result lands in the conversation as a card, with a
// notification. Kept in data/tasks.json. Never more than RUNS_PER_DAY runs a day, never past the daily budget.
import { config } from './config.js';
import { assertBudget, spendToday } from './gemini.js';
import { parts, zonedToDate, addLocalDays, human } from './clock.js';
import { runErrand } from './errand.js';
import { saveMedia, publicItem, historyText } from './media.js';
import { addMediaTurn } from './memory.js';
import { channels, deliver } from './moments.js';
import { landSources } from './web.js';
import { dataPath, readJSON, writeJSON, clip, log, today } from './util.js';

const FILE = () => dataPath('tasks.json');
export const REPEATS = ['once', 'daily', 'weekdays', 'weekly', 'monthly'];
const MAX_ACTIVE = 25;
const RUNS_PER_DAY = 15;
const LATE = 3 * 3600_000; // a repeating task missed by more than this (the computer slept) waits for next time
export const taskHooks = { run: (o) => runErrand(o), now: () => Date.now(), done: null };

const load = () => readJSON(FILE(), { tasks: [], runs: {} });
const save = (st) => writeJSON(FILE(), st);
const newId = () => `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const pad = (n) => String(n).padStart(2, '0');
const tz = () => config().timezone;

// The next time a task runs after `after` (ms), from its wall time and repeat.
export function nextRun(t, after = taskHooks.now()) {
  const zone = tz();
  const [hh, mm] = String(t.wall || '09:00').split(':').map(Number);
  const wall = { hh, mm };
  let at = new Date(t.next || t.first);
  if (t.repeat === 'once') return null;
  for (let i = 0; i < 800 && at.getTime() <= after; i++) {
    if (t.repeat === 'monthly') {
      const p = parts(at, zone);
      const y = p.m === 12 ? p.y + 1 : p.y;
      const mo = p.m === 12 ? 1 : p.m + 1;
      const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      at = zonedToDate(`${y}-${pad(mo)}-${pad(Math.min(t.dom || p.d, last))}T${pad(hh)}:${pad(mm)}`, zone);
    } else at = addLocalDays(at, t.repeat === 'weekly' ? 7 : 1, zone, wall);
    if (t.repeat === 'weekdays') while ([0, 6].includes(parts(at, zone).dow)) at = addLocalDays(at, 1, zone, wall);
  }
  return at.toISOString();
}

const describe = (t) => {
  const zone = tz();
  const when = t.next ? human(new Date(t.next), zone) : 'not planned';
  const rep = { once: 'once', daily: `every day at ${t.wall}`, weekdays: `weekdays at ${t.wall}`, weekly: `every ${new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'long' }).format(new Date(t.first))} at ${t.wall}`, monthly: `monthly on the ${t.dom}${['th', 'st', 'nd', 'rd'][t.dom % 10 > 3 || [11, 12, 13].includes(t.dom) ? 0 : t.dom % 10]} at ${t.wall}` }[t.repeat];
  return { id: t.id, title: t.title, what: t.what, watch: t.watch || '', repeat: t.repeat, schedule: rep, next: t.next, nextHuman: when, status: t.status, lastRun: t.lastRun || null, lastSummary: t.lastSummary || '', runs: t.runs || 0, project: t.project || null };
};

export function listTasks({ all = false } = {}) {
  return load()
    .tasks.filter((t) => all || t.status !== 'deleted')
    .map(describe);
}
export const activeTasks = () => listTasks().filter((t) => t.status === 'active');

export function addTask({ title, what, when, repeat = 'once', watch = '', project = null } = {}) {
  title = clip(String(title || '').trim(), 80);
  what = clip(String(what || '').trim(), 1500);
  watch = clip(String(watch || '').trim(), 400);
  if (!what) return { ok: false, error: 'What should the task do? Ask her.' };
  if (!REPEATS.includes(repeat)) repeat = 'once';
  // A watch with no repeat is checked every day until it comes true.
  if (watch && repeat === 'once') repeat = 'daily';
  const at = zonedToDate(String(when || '').trim(), tz());
  if (!at || Number.isNaN(at.getTime())) return { ok: false, error: 'Give the first time as YYYY-MM-DDTHH:MM in her local time.' };
  const st = load();
  if (st.tasks.filter((t) => t.status === 'active').length >= MAX_ACTIVE) return { ok: false, error: `She already has ${MAX_ACTIVE} tasks; ask which one to stop first.` };
  const p = parts(at, tz());
  const t = { id: newId(), title: title || clip(what, 60), what, watch, repeat, wall: `${pad(p.hh)}:${pad(p.mm)}`, dom: p.d, first: at.toISOString(), next: at.toISOString(), status: 'active', createdAt: new Date(taskHooks.now()).toISOString(), runs: 0, ...(project ? { project } : {}) };
  // A first time already past (a minute ago, or "every day at 7" said at 9): the next one after now.
  if (at.getTime() < taskHooks.now() - 60_000) {
    if (repeat === 'once') return { ok: false, error: 'That time has already passed.' };
    t.next = nextRun(t);
  }
  // weekdays only: a Saturday or Sunday start moves to Monday
  if (repeat === 'weekdays' && [0, 6].includes(parts(new Date(t.next), tz()).dow)) t.next = nextRun(t, Date.parse(t.next));
  st.tasks.push(t);
  save(st);
  log('task added', t.repeat, t.watch ? 'watch' : '', clip(t.title, 60));
  return { ok: true, task: describe(t) };
}

export function changeTask({ id, action, when, what, title } = {}) {
  const st = load();
  const t = st.tasks.find((x) => x.id === id && x.status !== 'deleted');
  if (!t) return { ok: false, error: 'No task with that id (list_tasks shows them).' };
  if (action === 'pause') t.status = 'paused';
  else if (action === 'resume') {
    t.status = 'active';
    if (Date.parse(t.next) < taskHooks.now()) t.next = t.repeat === 'once' ? new Date(taskHooks.now() + 60_000).toISOString() : nextRun(t);
  } else if (action === 'delete') t.status = 'deleted';
  else if (action === 'run_now') {
    if (running.has(t.id)) return { ok: false, error: 'It is running right now.' };
    runTask(t.id, { manual: true });
    return { ok: true, started: true, note: 'Started; the result will come as a card in a minute or so.' };
  } else if (action === 'change') {
    if (what) t.what = clip(String(what).trim(), 1500);
    if (title) t.title = clip(String(title).trim(), 80);
    if (when) {
      const at = zonedToDate(String(when).trim(), tz());
      if (!at || Number.isNaN(at.getTime())) return { ok: false, error: 'Give the time as YYYY-MM-DDTHH:MM.' };
      const p = parts(at, tz());
      Object.assign(t, { wall: `${pad(p.hh)}:${pad(p.mm)}`, dom: p.d, first: at.toISOString(), next: at.toISOString() });
      if (at.getTime() < taskHooks.now() && t.repeat !== 'once') t.next = nextRun(t);
    }
  } else return { ok: false, error: 'action is pause, resume, delete, run_now or change' };
  save(st);
  return { ok: true, task: describe(t) };
}

const running = new Set();
function runsToday(st) {
  return st.runs?.[today(tz())] || 0;
}

// Runs one task now and delivers what it found. Returns the result (or null when it could not run).
export async function runTask(id, { manual = false } = {}) {
  let st = load();
  const t = st.tasks.find((x) => x.id === id);
  if (!t || running.has(id)) return null;
  if (runsToday(st) >= RUNS_PER_DAY && !manual) {
    log('task skipped: daily run limit', t.id);
    return null;
  }
  try {
    assertBudget(0.05);
  } catch {
    log('task skipped: budget', t.id);
    return null;
  }
  running.add(id);
  st.runs = { [today(tz())]: runsToday(st) + 1 };
  save(st);
  let r = null;
  try {
    r = await taskHooks.run({ goal: t.what, watch: t.watch, title: t.title, kind: 'task' });
  } catch (e) {
    log('task failed', t.id, clip(e.message, 160));
  } finally {
    running.delete(id);
  }
  st = load();
  const cur = st.tasks.find((x) => x.id === id);
  if (!cur) return r;
  cur.lastRun = new Date(taskHooks.now()).toISOString();
  cur.runs = (cur.runs || 0) + 1;
  if (!r) {
    cur.lastSummary = 'It did not work this time.';
    save(st);
    if (manual) await deliver({ kind: 'note', text: `I tried to do "${clip(cur.title, 60)}" just now, but it didn't work. I'll try again next time.` });
    return null;
  }
  cur.lastSummary = clip(r.summary, 300);
  // A watch that is still not true: noted quietly, she hears nothing.
  if (cur.watch && !r.met && !manual) {
    save(st);
    log('task watch: not yet', cur.id);
    taskHooks.done?.(cur, r, null);
    return r;
  }
  if (cur.watch && r.met) {
    cur.status = 'done';
    cur.metAt = cur.lastRun;
  }
  save(st);
  const card = { kicker: cur.watch ? (r.met ? 'Watch: it happened' : 'Watch: not yet') : 'Task', title: r.title, summary: r.summary, markdown: `# ${r.title}\n\n${r.markdown.replace(/^#\s+.+\n?/, '')}`, sources: r.sources, taskId: cur.id, question: cur.what };
  const item = saveMedia({ kind: 'report', title: r.title, card, line: `[A task he did for her ("${cur.title}"): ${r.title}]\nResult: ${r.summary}\n${clip(r.markdown, 2000)}` }, [{ name: 'result.md', mime: 'text/markdown', buf: Buffer.from(`${card.markdown}\n`) }]);
  await landSources({ ...item, sources: item.card.sources }).catch(() => {});
  const text = historyText(item);
  addMediaTurn(item.id, text, { via: 'text' });
  channels().broadcast('media', { item: publicItem(item), text });
  await deliver({
    kind: 'task',
    text: clip(cur.watch && r.met ? `Good news about ${clip(cur.title, 60)}: ${r.summary}` : `${clip(cur.title, 60)}: ${r.summary}`, 300),
    action: { type: 'open_media', id: item.id },
    voiceNote: `This is from her task "${cur.title}". The full result is on her screen. Tell her the gist briefly.`,
  });
  taskHooks.done?.(cur, r, item);
  return r;
}

// Every minute: tasks that are due run (one at a time).
let timer = null;
let ticking = false;
export async function tickTasks() {
  if (ticking) return;
  ticking = true;
  try {
    const now = taskHooks.now();
    const st = load();
    const due = st.tasks.filter((t) => t.status === 'active' && t.next && Date.parse(t.next) <= now && !running.has(t.id));
    for (const t of due) {
      const late = now - Date.parse(t.next) > LATE;
      // plan the next run first, so a failing task never runs again and again
      if (t.repeat === 'once') t.status = 'done';
      else t.next = nextRun(t, now);
      save(st);
      if (late && t.repeat !== 'once') continue;
      if (spendToday().sleepy) continue;
      await runTask(t.id);
    }
  } catch (e) {
    log('tasks tick failed', clip(e.message, 160));
  } finally {
    ticking = false;
  }
}
export function initTasks() {
  clearInterval(timer);
  timer = setInterval(tickTasks, 60_000);
  setTimeout(tickTasks, 20_000);
}

// For his persona: what she has asked him to do regularly.
export function tasksLine() {
  const list = activeTasks().slice(0, 8);
  if (!list.length) return '';
  return `Her tasks (things you do for her on a schedule; change them with change_task):\n${list.map((t) => `- [${t.id}] ${t.title}: ${t.watch ? `watching for "${clip(t.watch, 80)}", ` : ''}${t.schedule}, next ${t.nextHuman}`).join('\n')}`;
}

// ---------- his tools ----------
export const TASK_TOOLS = new Set(['add_task', 'list_tasks', 'change_task']);
export function taskDeclarations() {
  return [
    {
      name: 'add_task',
      description:
        'Give yourself a job to do for her at a time, once or on repeat, that needs real work then: searching, checking her calendar or email, comparing prices ("every morning at 7 tell me the weather and my day", "every Friday find something fun to do this weekend", "next Monday check whether the museum is open"). With watch, you check every day and only tell her when it comes true ("tell me when these boots drop under $80"). The result comes to her as a card with a notification. For just saying something at a time (a reminder), use schedule_moment instead.',
      parametersJsonSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'A short name, e.g. "Morning weather and plans"' },
          what: { type: 'string', description: 'Exactly what to do each time, with every detail she gave (place, budget, what to compare, which shop or link)' },
          when: { type: 'string', description: 'The first time, YYYY-MM-DDTHH:MM in her local time' },
          repeat: { type: 'string', enum: REPEATS, description: 'once (default), daily, weekdays, weekly (same weekday as the first time) or monthly (same date)' },
          watch: { type: 'string', description: 'Only for a watch: the condition to look out for, e.g. "the Blundstone 585 boots cost less than $80 at REI"' },
        },
        required: ['what', 'when'],
      },
    },
    {
      name: 'list_tasks',
      description: 'Her tasks: what each does, when it runs next and what it found last time.',
      parametersJsonSchema: { type: 'object', properties: {} },
    },
    {
      name: 'change_task',
      description: 'Pause, resume, delete or run a task now, or change what it does or when (action change with what, title or when).',
      parametersJsonSchema: {
        type: 'object',
        properties: { id: { type: 'string' }, action: { type: 'string', enum: ['pause', 'resume', 'delete', 'run_now', 'change'] }, what: { type: 'string' }, title: { type: 'string' }, when: { type: 'string' } },
        required: ['id', 'action'],
      },
    },
  ];
}
export function runTaskTool(name, args = {}) {
  if (name === 'add_task') {
    const r = addTask(args);
    if (!r.ok) return r;
    return { ok: true, task: r.task, note: `Set. Tell her in a few words what you will do and when (${r.task.schedule}, first ${r.task.nextHuman}). She can see and change her tasks in the Tasks panel.` };
  }
  if (name === 'list_tasks') return { ok: true, tasks: listTasks(), note: 'Say them briefly.' };
  if (name === 'change_task') return changeTask(args);
  return { ok: false, error: 'unknown' };
}

export const _test = { running, load, save };
