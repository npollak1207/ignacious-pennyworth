// The journal's "Knows" tab: his map of her life (people, places, routines, goals, dates, what is on her mind,
// what she is looking forward to), what he means to do today, and his notes on how to talk with her. She can
// correct anything (tap the pencil), take things out (the bin, tapped twice), and add her own.
import { $, $$, esc, api, toast } from './ui.js';
import { icon } from './icons.js';

// The map's sections, as she reads them.
const LABELS = { people: 'People', places: 'Places', routines: 'Routines', goals: 'Goals and projects', dates: 'Important dates', concerns: 'On your mind', forward: 'Looking forward to' };
const KIND = { ask: 'To ask you', mention: 'To mention', kind: 'Something kind', offer: 'An idea to offer' };

function when(d) {
  if (!d) return '';
  if (d.startsWith('--')) return new Date(`2000${d.slice(1)}T12:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }) + ', every year';
  return new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function itemRow(sec, x) {
  const meta = [x.relation, when(x.date), x.by === 'her' ? 'you wrote this' : ''].filter(Boolean).map(esc).join(' · ');
  return `<div class="mem knows" data-sec="${esc(sec)}" data-id="${esc(x.id)}"><p><b>${esc(x.name)}</b>${x.note ? ` ${esc(x.note)}` : ''}${meta ? `<small>${meta}</small>` : ''}</p>
    <button class="edit" aria-label="Correct this" title="Correct">${icon('pencil')}</button>
    <button class="del" aria-label="Take this out" title="Take out">${icon('trash')}</button></div>`;
}

function editForm(sec, x) {
  return `<form class="knows-edit" data-sec="${esc(sec)}" data-id="${esc(x?.id || '')}">
    ${x ? '' : `<select name="section" aria-label="Section">${Object.entries(LABELS).map(([k, v]) => `<option value="${k}"${k === sec ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>`}
    <input name="name" maxlength="80" placeholder="Name or title" aria-label="Name" value="${esc(x?.name || '')}" required>
    ${sec === 'people' ? `<input name="relation" maxlength="40" placeholder="Who they are to you (sister, friend…)" aria-label="Relation" value="${esc(x?.relation || '')}">` : ''}
    <input name="note" maxlength="200" placeholder="A short note" aria-label="Note" value="${esc(x?.note || '')}">
    <input name="date" type="date" aria-label="Date" value="${esc(x?.date && !x.date.startsWith('--') ? x.date : '')}">
    <div class="row"><button type="button" class="ghost cancel">Cancel</button><button class="primary">${x ? 'Save' : 'Add'}</button></div></form>`;
}

export async function renderKnows(body, app) {
  body.innerHTML = '<p class="muted">Opening…</p>';
  let v;
  try {
    v = await api('/api/mind');
  } catch {
    body.innerHTML = '<p class="muted">This would not open.</p>';
    return;
  }
  draw(body, app, v);
}

function draw(body, app, v) {
  const name = esc(app.nick);
  const secs = v.lifemap.sections.filter((s) => s.items.length);
  const today = v.today?.items || [];
  const notes = v.talkbook?.notes || [];
  body.innerHTML =
    `<p class="fine" style="margin:0 2px 8px">What ${name} has pieced together about your life, from your chats, his memories and your calendar. Fix anything he got wrong, or take it out.</p>` +
    (today.length ? `<h3 class="j-h">Today he means to</h3>${today.map((x) => `<div class="mem today"><p>${esc(x.text)}<small>${esc(KIND[x.kind] || '')}</small></p></div>`).join('')}` : '') +
    (secs.length ? secs.map((s) => `<h3 class="j-h">${esc(LABELS[s.id] || s.label)}</h3>${s.items.map((x) => itemRow(s.id, x)).join('')}`).join('') : `<p class="muted">Nothing yet. ${name} fills this in as you talk.</p>`) +
    `<button class="ghost knows-new" type="button">${icon('plus')} Add something he should know</button>` +
    `<h3 class="j-h">How he talks with you</h3><p class="fine" style="margin:0 2px 6px">Notes ${name} keeps after looking back on your chats. Change or remove any; they never change who he is.</p>` +
    (notes.length ? notes.map((n) => `<div class="mem note" data-id="${esc(n.id)}"><p>${esc(n.text)}<small>${n.source === 'her' ? 'Your note' : n.n > 1 ? `Noticed ${n.n} times` : 'Noticed once'}</small></p><button class="edit" aria-label="Change this" title="Change">${icon('pencil')}</button><button class="del" aria-label="Remove this" title="Remove">${icon('trash')}</button></div>`).join('') : `<p class="muted">No notes yet.</p>`) +
    `<form class="taste-add" id="talkAdd"><input maxlength="160" placeholder="Add one: “Fewer questions at night”" aria-label="Add a note on how he talks with you"><button class="primary">Add</button></form>`;

  const redraw = (nv) => draw(body, app, nv || v);
  const fail = (e) => toast(e.message || 'That did not work');
  const confirmTwice = (row, msg) => {
    if (row.dataset.confirm === '1') return true;
    row.dataset.confirm = '1';
    toast(msg);
    return false;
  };
  const wireForm = (form, onDone) => {
    form.querySelector('.cancel').onclick = () => redraw();
    form.onsubmit = async (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(form));
      const sec = f.section || form.dataset.sec;
      const fields = { name: f.name, note: f.note ?? '', date: f.date || '', ...(f.relation != null ? { relation: f.relation } : {}) };
      try {
        onDone(form.dataset.id ? await api(`/api/mind/lifemap/${sec}/${form.dataset.id}`, fields, 'PATCH') : await api('/api/mind/lifemap', { section: sec, ...fields }));
      } catch (err) {
        fail(err);
      }
    };
    form.querySelector('input[name="name"]').focus();
  };

  for (const row of $$('.mem.knows', body)) {
    const sec = row.dataset.sec;
    const x = v.lifemap.sections.find((s) => s.id === sec)?.items.find((i) => i.id === row.dataset.id);
    row.querySelector('.edit').onclick = () => {
      row.outerHTML = editForm(sec, x);
      wireForm($(`.knows-edit[data-id="${x.id}"]`, body), redraw);
    };
    row.querySelector('.del').onclick = async () => {
      if (!confirmTwice(row, 'Tap again to take it out')) return;
      try {
        redraw(await api(`/api/mind/lifemap/${sec}/${row.dataset.id}`, undefined, 'DELETE'));
        app.bear.setMood('thinking', 1500);
      } catch (err) {
        fail(err);
      }
    };
  }
  $('.knows-new', body).onclick = (e) => {
    e.currentTarget.outerHTML = editForm('people', null);
    const form = $('.knows-edit[data-id=""]', body);
    // The relation box only makes sense for people.
    form.section.onchange = () => {
      const rel = form.querySelector('input[name="relation"]');
      if (rel) rel.hidden = form.section.value !== 'people';
    };
    wireForm(form, redraw);
  };
  for (const row of $$('.mem.note', body)) {
    const n = notes.find((x) => x.id === row.dataset.id);
    row.querySelector('.edit').onclick = () => {
      row.innerHTML = `<form class="taste-add note-edit"><input maxlength="160" value="${esc(n.text)}" aria-label="Change the note"><button class="primary">Save</button></form>`;
      const form = $('.note-edit', row);
      form.querySelector('input').focus();
      form.onsubmit = async (e) => {
        e.preventDefault();
        try {
          redraw(await api(`/api/mind/talkbook/${n.id}`, { text: form.querySelector('input').value }, 'PATCH'));
        } catch (err) {
          fail(err);
        }
      };
    };
    row.querySelector('.del').onclick = async () => {
      if (!confirmTwice(row, 'Tap again to remove it')) return;
      try {
        redraw(await api(`/api/mind/talkbook/${n.id}`, undefined, 'DELETE'));
      } catch (err) {
        fail(err);
      }
    };
  }
  $('#talkAdd', body).onsubmit = async (e) => {
    e.preventDefault();
    const inp = e.target.querySelector('input');
    if (!inp.value.trim()) return inp.focus();
    try {
      redraw(await api('/api/mind/talkbook', { text: inp.value }));
    } catch (err) {
      fail(err);
    }
  };
}
