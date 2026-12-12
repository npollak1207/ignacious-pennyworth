// Lists he keeps for her: shopping, to-do, packing, gift ideas, anything. She adds to them, ticks things off and
// asks what is on them, out loud or typed; he shows a list as a checklist card she can tick, add to and clear
// herself. A list has one card, and every copy of it in the conversation shows the list as it is now (the
// 'lists' event updates them). Kept in data/lists.json.
import { dataPath, readJSON, writeJSON, clip, id as newId } from './util.js';
import { channels } from './moments.js';
import { saveMedia, getMedia, updateMedia, publicItem } from './media.js';

const FILE = () => dataPath('lists.json');
const MAX_LISTS = 30;
const MAX_ITEMS = 200;

let st = null;
const load = () => (st ||= readJSON(FILE(), { lists: [] }));
const save = () => writeJSON(FILE(), st);
export const _reset = () => (st = null);

const words = (s) => String(s || '').replace(/\s+/g, ' ').trim();
// "my shopping list" and "Shopping" are the same list.
const key = (name) =>
  words(name)
    .toLowerCase()
    .replace(/^(my|the|our|her)\s+/, '')
    .replace(/\s+list$/, '')
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .replace(/s$/, '')
    .trim();
const tidyName = (name) => {
  const n = words(name)
    .replace(/^(my|the|our|her)\s+/i, '')
    .replace(/\s+list$/i, '');
  return clip(n.charAt(0).toUpperCase() + n.slice(1), 40);
};

export function allLists() {
  return load().lists;
}
export function getList(listId) {
  return load().lists.find((l) => l.id === listId) || null;
}
export function findList(name) {
  const k = key(name);
  if (!k) return null;
  const lists = load().lists;
  return lists.find((l) => key(l.name) === k) || lists.find((l) => key(l.name).startsWith(k) || k.startsWith(key(l.name))) || null;
}

// The item she means: the same words, or close ("the milk" for "2 litres of milk").
const norm = (s) =>
  words(s)
    .toLowerCase()
    .replace(/^(the|a|an|some)\s+/, '')
    .replace(/[^\p{L}\p{N} ]/gu, '');
function match(items, said) {
  const n = norm(said);
  if (!n) return null;
  const exact = items.find((i) => norm(i.text) === n);
  if (exact) return exact;
  const near = items.filter((i) => norm(i.text).includes(n) || n.includes(norm(i.text)));
  if (near.length === 1) return near[0];
  const want = new Set(n.split(' ').filter((w) => w.length > 2));
  let best = null;
  let score = 0;
  for (const i of items) {
    const got = norm(i.text)
      .split(' ')
      .filter((w) => want.has(w)).length;
    if (got > score) [best, score] = [i, got];
  }
  return score ? best : null;
}

// What the list looks like to her screen.
export function publicList(l) {
  return l && { id: l.id, name: l.name, items: l.items.map(({ id, text, done }) => ({ id, text, done: !!done })), updated: l.updated };
}
// What it looks like to him: what is left, and what is ticked.
export function listSummary(l) {
  const left = l.items.filter((i) => !i.done).map((i) => i.text);
  const ticked = l.items.filter((i) => i.done).map((i) => i.text);
  return { list: l.name, left, ...(ticked.length ? { ticked } : {}) };
}
// A line for the context he is given: which lists she has.
export function listsLine() {
  const lists = load().lists;
  if (!lists.length) return '';
  return `Her lists: ${lists
    .slice(0, 12)
    .map((l) => `${l.name} (${l.items.filter((i) => !i.done).length} left)`)
    .join(', ')}.`;
}

// (gtasks.js listens, to keep a list in step with Google Tasks)
export const listHooks = { changed: () => {} };
function touch(l) {
  l.updated = new Date().toISOString();
  save();
  channels().broadcast('lists', { list: publicList(l) });
  listHooks.changed(l);
}

// Changes a list from outside (Google Tasks): fn edits it in place and says whether it changed anything.
export function withList(listId, fn) {
  const l = getList(listId);
  if (!l) return null;
  if (fn(l, { newItem: (text, done = false) => ({ id: newId('i'), text: clip(words(text), 120), done, at: new Date().toISOString() }) })) touch(l);
  return l;
}

function create(name) {
  const lists = load().lists;
  if (lists.length >= MAX_LISTS) return null;
  const l = { id: newId('l'), name: tidyName(name) || 'List', items: [], at: new Date().toISOString(), updated: new Date().toISOString() };
  lists.push(l);
  return l;
}

// One change from her screen: add, tick, untick, remove, clear the ticked ones, rename.
export function changeList(listId, { add, item, done, remove, clearDone, rename } = {}) {
  const l = getList(listId);
  if (!l) return null;
  if (add) {
    const text = clip(words(add), 120);
    const had = l.items.find((i) => norm(i.text) === norm(text));
    if (had) had.done = false;
    else if (text && l.items.length < MAX_ITEMS) l.items.push({ id: newId('i'), text, done: false, at: new Date().toISOString() });
  }
  const it = item && l.items.find((i) => i.id === item);
  if (it && remove) l.items = l.items.filter((i) => i !== it);
  else if (it && typeof done === 'boolean') {
    it.done = done;
    it.doneAt = done ? new Date().toISOString() : undefined;
  }
  if (clearDone) l.items = l.items.filter((i) => !i.done);
  if (rename && words(rename)) l.name = tidyName(rename);
  touch(l);
  return publicList(l);
}

// The card for a list (one per list; shown again rather than copied).
function cardFor(l) {
  let it = l.cardId && getMedia(l.cardId);
  if (!it) {
    it = saveMedia({ kind: 'list', title: l.name, card: { listId: l.id }, line: '' }, []);
    l.cardId = it.id;
    save();
  }
  // What he sees of it in later turns: the list as it was when he showed it.
  const s = listSummary(l);
  it.title = l.name;
  it.line = `[Her ${l.name} list, as he showed it: ${s.left.length ? s.left.join(', ') : 'nothing left'}${s.ticked?.length ? `; ticked: ${s.ticked.join(', ')}` : ''}]`;
  updateMedia(it);
  return it;
}

// ---------- his tools ----------
const ARR = (description) => ({ type: 'array', items: { type: 'string' }, description });
export function listDeclarations() {
  return [
    {
      name: 'update_list',
      description:
        'Keep a list for her: shopping, to-do, packing, gift ideas, anything she wants to keep track of. Add things, tick off what she has done or got, untick, remove, clear the ticked ones, rename or delete the list. A list that does not exist yet is made. The list shows on her screen as a checklist she can tick too.',
      parametersJsonSchema: {
        type: 'object',
        properties: {
          list: { type: 'string', description: 'Which list, e.g. "Shopping" or "To-do" (use the name of one she has when it fits)' },
          add: ARR('Things to add, one per entry, short as she would write them ("2 lemons", "Call the dentist")'),
          tick: ARR('Things she has done or got, as she said them'),
          untick: ARR('Ticked things to put back on'),
          remove: ARR('Things to take off the list altogether'),
          clear_ticked: { type: 'boolean', description: 'Take everything ticked off the list' },
          rename: { type: 'string', description: 'A new name for the list' },
          delete_list: { type: 'boolean', description: 'Delete the whole list (only when she clearly asks)' },
        },
        required: ['list'],
      },
    },
    {
      name: 'show_list',
      description: "Show one of her lists on her screen and see what is on it. With no list named: which lists she has.",
      parametersJsonSchema: { type: 'object', properties: { list: { type: 'string' } } },
    },
  ];
}
export const LIST_TOOLS = new Set(['update_list', 'show_list']);

// Shows the card unless the same list's card is already right there in the conversation.
function show(l, fx, recent) {
  const it = cardFor(l);
  if (!recent?.(it.id)) fx({ type: 'media', item: publicItem(it), text: it.line });
}

export function runListTool(name, args = {}, fx = () => {}, { recent } = {}) {
  const all = load().lists;
  if (name === 'show_list') {
    if (!words(args.list)) return all.length ? { ok: true, lists: all.map((l) => l.name) } : { ok: true, lists: [], note: 'She has no lists yet.' };
    const l = findList(args.list);
    if (!l) return { ok: false, error: `She has no list called that.${all.length ? ` Her lists: ${all.map((x) => x.name).join(', ')}.` : ''}` };
    show(l, fx, recent);
    return { ok: true, ...listSummary(l), note: 'It is on her screen. Say what is on it only if she asked; otherwise a few words.' };
  }
  if (name !== 'update_list') return { ok: false, error: 'unknown' };
  const asked = words(args.list);
  if (!asked) return { ok: false, error: 'Which list?' };
  let l = findList(asked);
  if (args.delete_list) {
    if (!l) return { ok: false, error: 'There is no such list.' };
    st.lists = all.filter((x) => x !== l);
    save();
    channels().broadcast('lists', { list: { id: l.id, deleted: true } });
    return { ok: true, deleted: l.name };
  }
  const arr = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? [v] : []).map((x) => clip(words(x), 120)).filter(Boolean);
  const adds = arr(args.add);
  if (!l) {
    if (!adds.length && !args.rename) return { ok: false, error: `She has no list called that.${all.length ? ` Her lists: ${all.map((x) => x.name).join(', ')}.` : ''}` };
    l = create(asked);
    if (!l) return { ok: false, error: 'She has too many lists; delete one first.' };
  }
  const out = { added: [], already: [], ticked: [], unticked: [], removed: [], notFound: [] };
  for (const text of adds) {
    const had = l.items.find((i) => norm(i.text) === norm(text));
    if (had && !had.done) out.already.push(had.text);
    else if (had) {
      had.done = false;
      out.added.push(had.text);
    } else if (l.items.length < MAX_ITEMS) {
      l.items.push({ id: newId('i'), text, done: false, at: new Date().toISOString() });
      out.added.push(text);
    }
  }
  for (const said of arr(args.tick)) {
    const it = match(l.items.filter((i) => !i.done), said) || match(l.items, said);
    if (!it) out.notFound.push(said);
    else {
      it.done = true;
      it.doneAt = new Date().toISOString();
      out.ticked.push(it.text);
    }
  }
  for (const said of arr(args.untick)) {
    const it = match(l.items.filter((i) => i.done), said);
    if (!it) out.notFound.push(said);
    else {
      it.done = false;
      out.unticked.push(it.text);
    }
  }
  for (const said of arr(args.remove)) {
    const it = match(l.items, said);
    if (!it) out.notFound.push(said);
    else {
      l.items = l.items.filter((i) => i !== it);
      out.removed.push(it.text);
    }
  }
  if (args.clear_ticked) {
    const n = l.items.filter((i) => i.done).length;
    l.items = l.items.filter((i) => !i.done);
    if (n) out.cleared = n;
  }
  if (args.rename && words(args.rename)) l.name = tidyName(args.rename);
  touch(l);
  show(l, fx, recent);
  for (const k of Object.keys(out)) if (Array.isArray(out[k]) && !out[k].length) delete out[k];
  return {
    ok: true,
    ...out,
    ...listSummary(l),
    note: `The list is on her screen. Confirm in a few natural words (don't read it all back unless she asked).${out.notFound ? ' Some things were not on the list: say so.' : ''}`,
  };
}
