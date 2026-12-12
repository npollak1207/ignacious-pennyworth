// One of her lists (her to-do list) kept in step with Google Tasks, both ways: what she adds, ticks or takes off
// here shows in Google Tasks (on her phone, in Gmail and Calendar), and what she does there shows here. Every few
// minutes, and soon after a change here. When both sides changed the same thing, this side wins.
// The link and the last state both sides agreed on are kept in data/gtasks.json.
import { dataPath, readJSON, writeJSON, clip, log } from './util.js';
import { gapi, tasksReady } from './google.js';
import { getList, findList, withList, listHooks, allLists } from './lists.js';

const FILE = () => dataPath('gtasks.json');
const API = 'https://tasks.googleapis.com/tasks/v1';
export const gtasksHooks = { gapi: (u, o) => gapi(u, o) };

const load = () => readJSON(FILE(), { link: null });
const save = (s) => writeJSON(FILE(), s);
const norm = (t) =>
  String(t || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

export async function googleTaskLists() {
  const j = await gtasksHooks.gapi(`${API}/users/@me/lists?maxResults=100`);
  return (j.items || []).map((x) => ({ id: x.id, title: x.title }));
}

export async function linkTasks({ list, googleList } = {}) {
  if (!tasksReady()) return { ok: false, error: 'Connect Google in Settings first (on the computer he lives on), so he may use Google Tasks.' };
  const l = getList(list) || findList(list || 'To-do');
  if (!l) return { ok: false, error: `There is no list called that.${allLists().length ? ` Her lists: ${allLists().map((x) => x.name).join(', ')}.` : ''}` };
  const lists = await googleTaskLists();
  const g = lists.find((x) => x.id === googleList) || lists.find((x) => norm(x.title) === norm(googleList || '')) || lists[0];
  if (!g) return { ok: false, error: 'Her Google Tasks has no list to link to.' };
  save({ link: { listId: l.id, taskList: g.id, title: g.title, since: new Date().toISOString() }, last: {} });
  const r = await syncTasks();
  log('google tasks linked', r.ok ? `${r.added || 0} in, ${r.sent || 0} out` : r.error);
  return { ok: true, list: l.name, google: g.title, ...r };
}
export function unlinkTasks() {
  save({ link: null });
  return { ok: true };
}
export function tasksLinkStatus() {
  const s = load();
  const l = s.link && getList(s.link.listId);
  return { ready: tasksReady(), linked: !!l, list: l?.name || null, google: s.link?.title || null, synced: s.synced || null, error: s.error || null };
}

async function allTasks(taskList) {
  const out = [];
  let token = '';
  for (let page = 0; page < 10; page++) {
    const j = await gtasksHooks.gapi(`${API}/lists/${encodeURIComponent(taskList)}/tasks?showCompleted=true&showHidden=true&maxResults=100${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`);
    out.push(...(j.items || []));
    token = j.nextPageToken;
    if (!token) return out.filter((t) => !t.deleted && !t.parent);
  }
  throw new Error('too many tasks');
}

let running = null;
export function syncTasks() {
  // One at a time: a change while syncing waits for the next one.
  running ||= syncOnce().finally(() => (running = null));
  return running;
}
async function syncOnce() {
  const s = load();
  if (!s.link) return { ok: false, error: 'Not linked.' };
  if (!tasksReady()) return { ok: false, error: 'Google Tasks is not connected.' };
  if (!getList(s.link.listId)) {
    save({ link: null });
    return { ok: false, error: 'The linked list is gone.' };
  }
  const tl = encodeURIComponent(s.link.taskList);
  let remote;
  try {
    remote = await allTasks(s.link.taskList);
  } catch (e) {
    s.error = clip(e.message, 160);
    save(s);
    if (e.status === 404) save({ link: null });
    return { ok: false, error: e.status === 404 ? 'That Google Tasks list is gone.' : 'Google Tasks could not be reached.' };
  }
  const last = s.last || {};
  const byG = new Map(remote.map((t) => [t.id, t]));
  const out = { added: 0, sent: 0, changed: 0, removed: 0 };
  const calls = []; // changes for Google, made after the local list is settled
  withList(s.link.listId, (l, { newItem }) => {
    let changed = false;
    const paired = new Set();
    // First link: the same words on both sides are one thing.
    if (!Object.keys(last).length)
      for (const it of l.items)
        if (!it.gid) {
          const twin = remote.find((t) => !paired.has(t.id) && !l.items.some((i) => i.gid === t.id) && norm(t.title) === norm(it.text));
          if (twin) {
            it.gid = twin.id;
            paired.add(twin.id);
            changed = true;
          }
        }
    for (const it of [...l.items]) {
      if (!it.gid) {
        calls.push({ make: it });
        continue;
      }
      const t = byG.get(it.gid);
      const was = last[it.gid];
      if (!t) {
        // Gone from Google Tasks (deleted there): it goes here too, unless it changed here since.
        if (!was || (norm(was.text) === norm(it.text) && !!was.done === !!it.done)) {
          l.items = l.items.filter((x) => x !== it);
          out.removed++;
          changed = true;
        } else {
          delete it.gid;
          calls.push({ make: it });
        }
        continue;
      }
      const g = { text: clip(String(t.title || '').replace(/\s+/g, ' ').trim(), 120), done: t.status === 'completed' };
      const here = { text: it.text, done: !!it.done };
      const hereMoved = !was || was.text !== here.text || !!was.done !== here.done;
      const thereMoved = !was || was.text !== g.text || !!was.done !== g.done;
      if (here.text === g.text && here.done === g.done) continue;
      if (hereMoved || !thereMoved) calls.push({ update: it, gid: it.gid });
      else {
        if (g.text) it.text = g.text;
        it.done = g.done;
        if (g.done) it.doneAt = t.completed || new Date().toISOString();
        out.changed++;
        changed = true;
      }
    }
    // In Google Tasks and not here: new there (it comes here), or taken off here (it goes there too).
    const linked = new Set(l.items.map((i) => i.gid).filter(Boolean));
    for (const t of remote) {
      if (linked.has(t.id)) continue;
      if (last[t.id]) calls.push({ remove: t.id });
      else if (String(t.title || '').trim() && l.items.length < 200) {
        const it = newItem(t.title, t.status === 'completed');
        it.gid = t.id;
        l.items.push(it);
        out.added++;
        changed = true;
      }
    }
    return changed;
  });
  const made = [];
  const failed = new Set();
  for (const c of calls) {
    try {
      if (c.make) {
        const t = await gtasksHooks.gapi(`${API}/lists/${tl}/tasks`, { method: 'POST', body: { title: c.make.text, status: c.make.done ? 'completed' : 'needsAction' } });
        made.push([c.make.id, t.id]);
        out.sent++;
      } else if (c.update) {
        await gtasksHooks.gapi(`${API}/lists/${tl}/tasks/${encodeURIComponent(c.gid)}`, { method: 'PATCH', body: { title: c.update.text, status: c.update.done ? 'completed' : 'needsAction', ...(c.update.done ? {} : { completed: null }) } });
        out.sent++;
      } else if (c.remove) {
        await gtasksHooks.gapi(`${API}/lists/${tl}/tasks/${encodeURIComponent(c.remove)}`, { method: 'DELETE' }).catch((e) => {
          if (e.status !== 404) throw e;
        });
        out.sent++;
      }
    } catch (e) {
      // (tried again next time: what both sides agreed on stays as it was for it)
      if (c.update) failed.add(c.gid);
      log('google tasks change failed', e.status || '', clip(e.message, 120));
    }
  }
  // The new ones' Google ids, kept on the list.
  if (made.length)
    withList(s.link.listId, (l) => {
      let any = false;
      for (const [id, gid] of made) {
        const it = l.items.find((x) => x.id === id);
        if (it) [it.gid, any] = [gid, true];
      }
      return any;
    });
  // What both sides agree on now.
  const l = getList(s.link.listId);
  const s2 = load();
  if (!s2.link || s2.link.listId !== s.link.listId) return { ok: true, ...out };
  s2.last = Object.fromEntries((l?.items || []).filter((i) => i.gid).map((i) => [i.gid, failed.has(i.gid) && last[i.gid] ? last[i.gid] : { text: i.text, done: !!i.done }]));
  s2.synced = new Date().toISOString();
  delete s2.error;
  save(s2);
  return { ok: true, ...out };
}

// ---------- running ----------
let soon = null;
let timer = null;
export function initGoogleTasks() {
  listHooks.changed = (l) => {
    const s = load();
    if (!s.link || s.link.listId !== l.id || running) return;
    clearTimeout(soon);
    soon = setTimeout(() => syncTasks().catch((e) => log('google tasks sync failed', clip(e.message, 120))), 4000);
    soon.unref?.();
  };
  clearInterval(timer);
  timer = setInterval(() => {
    if (load().link && tasksReady()) syncTasks().catch((e) => log('google tasks sync failed', clip(e.message, 120)));
  }, 5 * 60_000);
  timer.unref?.();
}

// ---------- his tool ----------
export const GTASKS_TOOLS = new Set(['link_google_tasks']);
export function gtasksDeclarations() {
  return [
    {
      name: 'link_google_tasks',
      description: 'Keep one of her lists (usually her to-do list) in step with Google Tasks, both ways, or stop it (off=true). Only when she asks.',
      parametersJsonSchema: { type: 'object', properties: { list: { type: 'string', description: 'Which of her lists' }, google_list: { type: 'string', description: 'Which Google Tasks list (leave out for her main one)' }, off: { type: 'boolean' } } },
    },
  ];
}
export async function runGtasksTool(name, args = {}) {
  if (name !== 'link_google_tasks') return { ok: false, error: 'unknown' };
  if (args.off) return unlinkTasks();
  try {
    const r = await linkTasks({ list: args.list, googleList: args.google_list });
    return r.ok ? { ...r, note: 'Linked: say it in a few words (and how many things came in from Google Tasks, if any).' } : r;
  } catch (e) {
    if (e.notConnected) return { ok: false, error: 'Her Google account is not connected (Settings). Tell her.' };
    return { ok: false, error: 'Google Tasks could not be reached just now.' };
  }
}

export const _test = { load, save };
