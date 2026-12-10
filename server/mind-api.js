// The journal's "What he knows" view: his map of her life (she can add, correct and remove things), his notes
// on how to talk with her (she can edit or remove them, or add her own), and what he means to do today.
//   GET    /api/mind                          everything for the view
//   POST   /api/mind/lifemap                  { section, name, note?, relation?, date? }
//   PATCH  /api/mind/lifemap/:section/:id     { name?, note?, relation?, date? }
//   DELETE /api/mind/lifemap/:section/:id
//   POST   /api/mind/talkbook                 { text }
//   PATCH  /api/mind/talkbook/:id             { text }
//   DELETE /api/mind/talkbook/:id
import { sendJSON, readBody } from './util.js';
import { publicMap, addItem, editItem, removeItem, SECTIONS } from './lifemap.js';
import { talkNotes, addNote, editNote, removeNote, MAX_NOTES } from './talkbook.js';
import { intentionsState } from './reflect.js';
import { thinkToday } from './think.js';

const fields = (b) => ({ name: b?.name, note: b?.note, relation: b?.relation, date: b?.date });

function view() {
  const it = intentionsState();
  const t = thinkToday();
  return {
    lifemap: publicMap(),
    talkbook: { notes: talkNotes(), max: MAX_NOTES },
    today: { day: it.day, items: it.items.filter((x) => !x.used && Date.parse(x.expires) > Date.now()).map(({ id, kind, text }) => ({ id, kind, text })) },
    thinking: { today: t.n, perDay: t.perDay },
  };
}

const reply = (res, r) => (r.ok ? sendJSON(res, 200, view()) : sendJSON(res, r.status || 400, { error: r.error }));

// Returns true when it handled the request.
export async function mindApi(req, res, p, m) {
  let mm;
  if (p === '/api/mind' && m === 'GET') return sendJSON(res, 200, view()), true;
  if (p === '/api/mind/lifemap' && m === 'POST') {
    const b = (await readBody(req)) || {};
    return reply(res, addItem(String(b.section || ''), fields(b))), true;
  }
  if ((mm = p.match(/^\/api\/mind\/lifemap\/([a-z]+)\/(l[a-z0-9]+)$/))) {
    if (!SECTIONS[mm[1]]) return sendJSON(res, 400, { error: 'No such section.' }), true;
    if (m === 'PATCH') return reply(res, editItem(mm[1], mm[2], fields((await readBody(req)) || {}))), true;
    if (m === 'DELETE') return reply(res, removeItem(mm[1], mm[2])), true;
  }
  if (p === '/api/mind/talkbook' && m === 'POST') {
    const b = (await readBody(req)) || {};
    return reply(res, addNote(b.text, { source: 'her' })), true;
  }
  if ((mm = p.match(/^\/api\/mind\/talkbook\/(h[a-z0-9]+)$/))) {
    if (m === 'PATCH') return reply(res, editNote(mm[1], ((await readBody(req)) || {}).text)), true;
    if (m === 'DELETE') return reply(res, removeNote(mm[1])), true;
  }
  return false;
}
