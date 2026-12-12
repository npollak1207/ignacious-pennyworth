// For when the Mac is off. Her phone keeps a small copy of her lists, what is coming up and the last of their
// chat (GET /api/pocket), so the app still opens with them when he can't be reached. Anything she does in the
// meantime waits on the phone and comes here when he is back (POST /api/pocket/catch-up): list changes,
// reminders (one already past arrives at once, saying when she asked) and her messages (the app sends those
// as one chat message, so he answers them).
import { allLists, publicList, changeList, getList } from './lists.js';
import { upcomingMoments, scheduleMoment, deliver } from './moments.js';
import { history } from './memory.js';
import { clip } from './util.js';
import { config } from './config.js';

const MAX_OPS = 200;

export function pocket() {
  const lists = allLists()
    .map(publicList)
    .slice(0, 12)
    .map((l) => ({ id: l.id, name: l.name, items: (l.items || []).slice(0, 150).map((i) => ({ id: i.id, text: i.text, done: !!i.done })) }));
  const coming = upcomingMoments()
    .filter((m) => m.kind === 'reminder' || m.by === 'her')
    .slice(0, 20)
    .map((m) => ({ id: m.id, text: m.text, at: m.at }));
  const chat = history()
    .slice(-24)
    .map((t) => ({ role: t.role === 'user' ? 'her' : 'him', text: clip(String(t.text || ''), 1200), at: t.at }))
    .filter((t) => t.text);
  return { at: new Date().toISOString(), bearName: config().bearName, lists, coming, chat };
}

// Local time as YYYY-MM-DDTHH:MM, for scheduleMoment.
const localStamp = (ms, tz) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz || undefined, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};
const timeWords = (ms, tz) => new Intl.DateTimeFormat('en-GB', { timeZone: tz || undefined, weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(ms));

export const pocketHooks = { now: () => Date.now(), deliver: (n) => deliver(n) };

// ops: [{ op: 'add', list, text } | { op: 'done', list, item, done } | { op: 'remind', text, at (ISO), made (ISO) }]
export async function catchUp(ops = []) {
  const tz = config().timezone;
  const out = { lists: 0, reminders: 0, late: 0, skipped: 0 };
  for (const o of (Array.isArray(ops) ? ops : []).slice(0, MAX_OPS)) {
    try {
      if (o?.op === 'add' && typeof o.text === 'string' && o.text.trim()) {
        if (!getList(String(o.list || ''))) {
          out.skipped++;
          continue;
        }
        changeList(String(o.list), { add: clip(o.text.trim(), 300) });
        out.lists++;
      } else if (o?.op === 'done' && getList(String(o.list || ''))) {
        changeList(String(o.list), { item: String(o.item || ''), done: !!o.done });
        out.lists++;
      } else if (o?.op === 'remind' && typeof o.text === 'string' && o.text.trim()) {
        const at = Date.parse(o.at);
        if (!Number.isFinite(at)) {
          out.skipped++;
          continue;
        }
        const text = clip(o.text.trim(), 300);
        if (at > pocketHooks.now() + 60_000) {
          const r = scheduleMoment({ when: localStamp(at, tz), text, kind: 'reminder', by: 'her' });
          if (r.ok) out.reminders++;
          else out.skipped++;
        } else {
          // Its time came while he was asleep: now, saying when it was for.
          await pocketHooks.deliver({ kind: 'reminder', text: `${text} (you asked me for ${timeWords(at, tz)}, while I was asleep)` });
          out.late++;
        }
      } else out.skipped++;
    } catch {
      out.skipped++;
    }
  }
  return { ok: true, ...out };
}
