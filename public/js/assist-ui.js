// His assistant side, on her screen:
//   - Today (the sun button): her morning briefing, her tasks, her projects and her quiz cards.
//   - The canvas: writing they share, beside the chat. She types in it, selects a part and taps "Warmer" or asks
//     for any change (only that part changes), undoes, and saves it as PDF, Word or a Google Doc.
//   - His mode (roast me, debate me...) as a chip by his name: a tap ends it.
//   - A line by his name while he does a web errand in his own browser.
import { $, $$, api, esc, toast, openSheet, closeSheet, isOpen, ago } from './ui.js';
import { icon, hydrateIcons } from './icons.js';

// A time as her clock shows it (the timezone she set, which is the one her tasks run in).
let zone;
const when = (iso) => {
  if (!iso) return '';
  const tz = zone ? { timeZone: zone } : {};
  const dayOf = (d) => d.toLocaleDateString('en-CA', tz);
  const d = new Date(iso);
  const t = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', ...tz });
  if (dayOf(d) === dayOf(new Date())) return `today ${t}`;
  if (dayOf(d) === dayOf(new Date(Date.now() + 86400000))) return `tomorrow ${t}`;
  return `${d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', ...tz })} ${t}`;
};
const BRIEF_ICON = { weather: 'sun', day: 'calendar', email: 'mail', news: 'globe', ask: 'heart', study: 'book', people: 'gift' };
const web = (u) => {
  try {
    const x = new URL(u);
    return ['http:', 'https:'].includes(x.protocol) ? x.href : '';
  } catch {
    return '';
  }
};

// Puts words in her typing box (she sends them), or sends them for her when she tapped a button that says so.
function ask(app, text, { send = false } = {}) {
  closeSheet('sheetToday');
  app.openChat({ type: true });
  if (send) return app.send(text);
  const box = $('#typeInput');
  box.value = text;
  box.dispatchEvent(new Event('input'));
  box.focus();
}

// ---------- Today ----------
export function setupToday(app) {
  const body = $('#todayBody');
  try {
    if (app.state?.timezone) new Intl.DateTimeFormat('en', { timeZone: app.state.timezone });
    zone = app.state?.timezone || undefined;
  } catch {}
  let tab = 'brief';
  const projects = new Map(); // id -> name (for the chat list)
  app.projectName = (id) => projects.get(id) || '';

  const badge = () => {
    const b = app.state?.briefing;
    const show = !!(b?.ready && !b.seen);
    $('#todayBadge').classList.toggle('hidden', !show);
    $('#todayBadge').textContent = show ? '1' : '';
  };

  async function draw() {
    for (const b of $$('#sheetToday .seg button')) b.classList.toggle('on', b.dataset.tab === tab);
    body.innerHTML = '<p class="fine">…</p>';
    try {
      if (tab === 'brief') await drawBrief();
      else if (tab === 'tasks') await drawTasks();
      else if (tab === 'projects') await drawProjects();
      else await drawStudy();
    } catch (e) {
      body.innerHTML = `<p class="fine">${esc(e.message || 'That could not be loaded just now.')}</p>`;
    }
    hydrateIcons(body);
  }

  // ---- the briefing
  async function drawBrief() {
    const { briefing: b, on } = await api('/api/briefing');
    if (!b) {
      body.innerHTML = `<div class="tb-empty"><span data-icon="sun"></span><p>${on ? `${esc(app.nick)} makes your briefing each morning before his hello: the weather, your day, emails waiting for you, a little news and a question or two.` : 'The morning briefing is switched off in Settings.'}</p><button type="button" class="primary" id="briefMake">Make one now</button></div>`;
      $('#briefMake').onclick = make;
      return;
    }
    const cards = b.cards
      .map((c) => {
        const items = c.items
          .map((i) => {
            if (c.kind === 'news') return `<li><b>${esc(i.title)}</b><span>${esc(i.text)}</span></li>`;
            return `<li class="${i.urgent ? 'urgent' : ''}"><span class="tb-t">${esc(i.text)}</span>${i.sub ? `<small>${esc(i.sub)}</small>` : ''}</li>`;
          })
          .join('');
        const src = (c.sources || []).filter((s) => web(s.url)).slice(0, 5);
        const act =
          c.kind === 'email'
            ? '<button type="button" class="ghost" data-ask="Which emails do I need to answer? Help me draft replies.">Help me reply</button>'
            : c.kind === 'study'
              ? '<button type="button" class="ghost" data-send="Quiz me">Quiz me</button>'
              : c.kind === 'ask'
                ? `<button type="button" class="ghost" data-ask="${esc(`About what you asked (${c.items[0]?.text || ''}): `)}">Answer</button>`
                : '';
        return `<section class="tb-card tb-${esc(c.kind)}"><h3>${icon(BRIEF_ICON[c.kind] || 'star')}${esc(c.title)}${c.now ? `<small>${esc(c.now)}</small>` : ''}</h3><ul>${items}</ul>${src.length ? `<p class="tb-src">${src.map((s) => `<a href="${esc(web(s.url))}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>`).join(' · ')}</p>` : ''}${act ? `<div class="tb-act">${act}</div>` : ''}</section>`;
      })
      .join('');
    body.innerHTML = `<p class="tb-greet">${esc(b.greeting)}</p>${cards}<p class="fine tb-foot">Made ${esc(ago(b.at))}. <button type="button" class="linkish" id="briefMake">Make a fresh one</button></p>`;
    $('#briefMake').onclick = make;
    for (const x of $$('[data-ask]', body)) x.onclick = () => ask(app, x.dataset.ask);
    for (const x of $$('[data-send]', body)) x.onclick = () => ask(app, x.dataset.send, { send: true });
    if (!b.seen) {
      api('/api/briefing/seen', {}).catch(() => {});
      if (app.state.briefing) app.state.briefing.seen = true;
      badge();
    }
  }
  async function make() {
    body.innerHTML = `<div class="tb-empty"><span data-icon="sun"></span><p>Making your briefing… about half a minute.</p></div>`;
    hydrateIcons(body);
    try {
      const r = await api('/api/briefing/make', {});
      app.state.briefing = { ready: true, seen: false, at: r.briefing.at };
      if (tab === 'brief' && isOpen('sheetToday')) await drawBrief();
      hydrateIcons(body);
    } catch (e) {
      body.innerHTML = `<p class="fine">${esc(e.message)}</p>`;
    }
  }

  // ---- tasks
  async function drawTasks() {
    const { tasks } = await api('/api/tasks');
    const live = tasks.filter((t) => t.status !== 'done');
    const done = tasks.filter((t) => t.status === 'done').slice(-5);
    const row = (t) => `<li class="tk ${esc(t.status)}" data-id="${esc(t.id)}">
        <div class="tk-top"><b>${esc(t.title)}</b>${t.watch ? '<span class="tk-tag">Watching</span>' : ''}${t.status === 'paused' ? '<span class="tk-tag muted">Paused</span>' : ''}${t.status === 'done' ? '<span class="tk-tag done">Done</span>' : ''}</div>
        <p class="tk-what">${esc(t.what)}</p>
        <p class="tk-when">${icon('clock')}${esc(t.schedule)}${t.status === 'active' && t.next ? ` · next ${esc(when(t.next))}` : ''}</p>
        ${t.lastSummary ? `<p class="tk-last">Last time (${esc(ago(t.lastRun))}): ${esc(t.lastSummary)}</p>` : ''}
        ${t.status !== 'done' ? `<div class="tk-btns"><button type="button" class="ghost" data-act="run_now">Run now</button><button type="button" class="ghost" data-act="${t.status === 'paused' ? 'resume' : 'pause'}">${t.status === 'paused' ? 'Resume' : 'Pause'}</button><button type="button" class="ghost danger" data-act="delete" aria-label="Delete this task">${icon('trash')}</button></div>` : ''}
      </li>`;
    body.innerHTML = `${live.length ? `<ul class="tk-list">${live.map(row).join('')}</ul>` : `<div class="tb-empty"><span data-icon="clock"></span><p>Things ${esc(app.nick)} does for you on a schedule, and tells you about: “every Friday, find something fun to do this weekend”, “each morning, the weather and my day”, “tell me when the boots I like drop under $80”.</p></div>`}
      <div class="tb-act"><button type="button" class="primary" id="taskNew">${icon('plus')}Ask for a task</button></div>
      ${done.length ? `<h4 class="tk-h">Finished</h4><ul class="tk-list">${done.map(row).join('')}</ul>` : ''}`;
    $('#taskNew').onclick = () => ask(app, 'Every ');
    for (const b of $$('.tk-btns button', body)) {
      b.onclick = async () => {
        const id = b.closest('.tk').dataset.id;
        const act = b.dataset.act;
        b.disabled = true;
        try {
          await api(`/api/tasks/${id}`, { action: act });
          if (act === 'run_now') toast(`${app.nick} is on it; the result comes as a card`);
          await drawTasks();
          hydrateIcons(body);
        } catch (e) {
          toast(e.message);
          b.disabled = false;
        }
      };
    }
  }

  // ---- projects
  let openOne = null;
  async function drawProjects() {
    const r = await api('/api/projects');
    remember(r);
    const one = (p) => {
      const counts = [p.chats.length && `${p.chats.length} chat${p.chats.length > 1 ? 's' : ''}`, p.files.length && `${p.files.length} file${p.files.length > 1 ? 's' : ''}`, p.canvases.length && `${p.canvases.length} writing`, p.tasks.length && `${p.tasks.length} task${p.tasks.length > 1 ? 's' : ''}`, p.notes.length && `${p.notes.length} note${p.notes.length > 1 ? 's' : ''}`].filter(Boolean);
      const open = openOne === p.id;
      return `<li class="pj${p.active ? ' active' : ''}${open ? ' open' : ''}" data-id="${esc(p.id)}">
        <button type="button" class="pj-head" aria-expanded="${open}"><b>${esc(p.name)}</b>${p.active ? '<span class="tk-tag">Open now</span>' : ''}<small>${esc(counts.join(' · ') || 'Nothing in it yet')}</small></button>
        ${
          open
            ? `<div class="pj-body">
          <label class="pj-lbl">How ${esc(app.nick)} should help with it<textarea class="pj-ins" rows="3" maxlength="2000" placeholder="e.g. Keep to a budget of $12,000. I like simple, outdoorsy things.">${esc(p.instructions)}</textarea></label>
          ${p.notes.length ? `<h4>His notes</h4><ol class="pj-notes">${p.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ol>` : ''}
          ${p.files.length ? `<h4>Files <small>(tap one to ask about it)</small></h4><ul class="pj-files">${p.files.map((f) => `<li><button type="button" class="linkish" data-media="${esc(f.id)}">${esc(f.name)}</button></li>`).join('')}</ul>` : ''}
          ${p.canvases.length ? `<h4>Writing</h4><ul class="pj-files">${p.canvases.map((c) => `<li><button type="button" class="linkish" data-canvas="${esc(c.id)}">${esc(c.title)}</button> <small>${c.words} words</small></li>`).join('')}</ul>` : ''}
          ${p.chats.length ? `<h4>Chats</h4><ul class="pj-files">${p.chats.slice(-8).reverse().map((c) => `<li>${esc(c.title)} <small>${esc(ago(c.end))}</small></li>`).join('')}</ul>` : ''}
          <div class="tk-btns">${p.active ? '<button type="button" class="ghost" data-act="leave">Leave the project</button>' : '<button type="button" class="primary" data-act="open">Open it</button>'}<button type="button" class="ghost danger" data-act="delete" aria-label="Delete this project">${icon('trash')}</button></div>
        </div>`
            : ''
        }
      </li>`;
    };
    body.innerHTML = `<p class="fine">Projects keep the bigger things together: their own chats, files, writing, tasks and ${esc(app.nick)}’s notes. While one is open, everything new goes in it.</p>
      ${r.projects.length ? `<ul class="pj-list">${r.projects.map(one).join('')}</ul>` : ''}
      <form class="pj-new" id="pjNew" autocomplete="off"><input name="name" maxlength="60" placeholder="New project: a trip, a wedding, a course…" aria-label="New project name"><button type="submit" class="primary">Make it</button></form>`;
    for (const li of $$('.pj', body)) {
      const id = li.dataset.id;
      li.querySelector('.pj-head').onclick = () => {
        openOne = openOne === id ? null : id;
        drawProjects().then(() => hydrateIcons(body));
      };
      const ins = li.querySelector('.pj-ins');
      if (ins) ins.onchange = () => api(`/api/projects/${id}`, { instructions: ins.value }).then(() => toast('Saved')).catch((e) => toast(e.message));
      for (const f of $$('[data-media]', li)) f.onclick = () => (closeSheet('sheetToday'), app.attachDoc(f.dataset.media));
      for (const c of $$('[data-canvas]', li)) c.onclick = () => (closeSheet('sheetToday'), app.canvas.open(c.dataset.canvas));
      for (const b of $$('.tk-btns button', li))
        b.onclick = async () => {
          try {
            const act = b.dataset.act;
            if (act === 'leave') remember(await api('/api/projects/leave', {}));
            else remember(await api(`/api/projects/${id}`, { action: act }));
            if (act === 'open') toast('Project open: a fresh chat started in it');
            if (act === 'leave') toast('Out of the project: a fresh chat started');
            if (act === 'delete') toast('Project deleted (its chats and files stay in your chats)');
            await drawProjects();
            hydrateIcons(body);
          } catch (e) {
            toast(e.message);
          }
        };
    }
    $('#pjNew').onsubmit = async (e) => {
      e.preventDefault();
      const name = e.target.name.value.trim();
      if (!name) return;
      try {
        const r2 = await api('/api/projects', { name, open: true });
        remember(r2);
        openOne = r2.project.id;
        toast(`${name}: open, with a fresh chat`);
        await drawProjects();
        hydrateIcons(body);
      } catch (err) {
        toast(err.message);
      }
    };
  }
  function remember(r) {
    if (!r?.projects) return;
    projects.clear();
    for (const p of r.projects) projects.set(p.id, p.name);
    const cur = r.projects.find((p) => p.active);
    app.state.project = cur ? { id: cur.id, name: cur.name } : null;
    projectChip();
  }
  function projectChip() {
    const p = app.state?.project;
    const chip = $('#chatProject');
    chip.classList.toggle('hidden', !p);
    chip.textContent = p ? p.name : '';
    chip.onclick = () => open('projects');
  }

  // ---- quizzes
  async function drawStudy() {
    const { decks } = await api('/api/study');
    body.innerHTML = decks.length
      ? `<ul class="tk-list">${decks
          .map(
            (d) => `<li class="tk" data-deck="${esc(d.deck)}"><div class="tk-top"><b>${esc(d.deck)}</b>${d.due ? `<span class="tk-tag">${d.due} to practise</span>` : '<span class="tk-tag done">All caught up</span>'}</div>
            <p class="tk-when">${d.cards} cards · ${d.known} known well</p>
            <div class="tk-btns"><button type="button" class="primary" data-act="quiz">Quiz me</button><button type="button" class="ghost danger" data-act="del" aria-label="Delete these cards">${icon('trash')}</button></div></li>`,
          )
          .join('')}</ul><div class="tb-act"><button type="button" class="ghost" id="deckNew">${icon('plus')}Cards for something new</button></div>`
      : `<div class="tb-empty"><span data-icon="book"></span><p>Learning something? Ask ${esc(app.nick)} for quiz cards (“make me cards on Spanish food words”, or from a document you share). Cards you know come back less and less often; ones you miss come back soon.</p><button type="button" class="primary" id="deckNew">Make some cards</button></div>`;
    $('#deckNew').onclick = () => ask(app, 'Make me quiz cards on ');
    for (const li of $$('[data-deck]', body)) {
      const deck = li.dataset.deck;
      li.querySelector('[data-act="quiz"]').onclick = () => ask(app, `Quiz me on ${deck}`, { send: true });
      li.querySelector('[data-act="del"]').onclick = async () => {
        await api('/api/study/delete', { deck }).catch((e) => toast(e.message));
        drawStudy().then(() => hydrateIcons(body));
      };
    }
  }

  function open(which = tab) {
    tab = which;
    openSheet('sheetToday');
    draw();
  }
  for (const b of $$('#sheetToday .seg button')) b.onclick = () => ((tab = b.dataset.tab), draw());
  $('#btnToday').onclick = () => open(app.state?.briefing?.ready && !app.state.briefing.seen ? 'brief' : tab);
  badge();
  projectChip();
  api('/api/projects')
    .then(remember)
    .catch(() => {});

  return {
    open,
    badge,
    refresh(which) {
      if (isOpen('sheetToday') && (!which || which === tab)) draw();
      if (which === 'projects') api('/api/projects').then(remember).catch(() => {});
    },
  };
}

// ---------- the canvas ----------
export function setupCanvas(app) {
  const ta = $('#canvasText');
  const title = $('#canvasTitle');
  const info = $('#canvasInfo');
  const selLine = $('#canvasSel');
  let cur = null; // { id, title, text, versions }
  let saveTimer = null;
  let focusTimer = null;
  let busy = false;
  const words = (s) => (String(s).match(/\S+/g) || []).length;
  const status = (t) => (info.textContent = t || `${words(ta.value)} words${cur?.versions ? ' · Undo keeps every change' : ''}`);
  const sel = () => (ta.selectionEnd > ta.selectionStart ? { start: ta.selectionStart, end: ta.selectionEnd } : null);

  function focusNote(open = true) {
    clearTimeout(focusTimer);
    if (!cur) return;
    const id = cur.id;
    focusTimer = setTimeout(() => api(`/api/canvas/${id}/focus`, { open, ...(open ? sel() || {} : {}) }).catch(() => {}), open ? 350 : 0);
  }
  function showSel() {
    const s = sel();
    selLine.textContent = s ? `Changing only the part you selected (${words(ta.value.slice(s.start, s.end))} words).` : 'Select a part to change just that, or ask for the whole thing.';
    selLine.classList.toggle('on', !!s);
    focusNote();
  }
  function fill(c, { changed = null } = {}) {
    cur = c;
    title.value = c.title || '';
    ta.value = c.text || '';
    status();
    if (changed) {
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(changed.start, changed.end);
      showSel();
      ta.classList.add('flash');
      setTimeout(() => ta.classList.remove('flash'), 900);
    }
  }
  async function open(id, { canvas = null, changed = null } = {}) {
    try {
      const c = canvas || (await api(`/api/canvas/${encodeURIComponent(id)}`));
      if (cur?.id !== c.id) clearTimeout(saveTimer);
      fill(c, { changed });
      if (!isOpen('sheetCanvas')) openSheet('sheetCanvas');
      showSel();
    } catch (e) {
      toast(e.message || 'That writing could not be opened');
    }
  }
  // her typing is saved as she goes
  ta.addEventListener('input', () => {
    if (!cur) return;
    status('Saving…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 900);
  });
  title.addEventListener('change', save);
  async function save() {
    if (!cur) return;
    clearTimeout(saveTimer);
    try {
      const c = await api(`/api/canvas/${cur.id}`, { text: ta.value, title: title.value }, 'PUT');
      cur = { ...cur, ...c, text: ta.value };
      status();
    } catch (e) {
      status(e.message);
    }
  }
  for (const ev of ['select', 'keyup', 'mouseup', 'touchend']) ta.addEventListener(ev, showSel);
  document.addEventListener('selectionchange', () => document.activeElement === ta && showSel());

  async function change(how) {
    if (!cur || busy || !how.trim()) return;
    if (saveTimer) await save();
    const s = sel();
    busy = true;
    $('#sheetCanvas').classList.add('busy');
    status(s ? 'Rewriting the part you selected…' : 'Rewriting…');
    try {
      const r = await api(`/api/canvas/${cur.id}/ask`, { instruction: how, ...(s || {}) });
      fill(r.canvas, { changed: r.changed });
      app.bear?.act?.('nod');
    } catch (e) {
      toast(e.message);
      status();
    } finally {
      busy = false;
      $('#sheetCanvas').classList.remove('busy');
    }
  }
  for (const b of $$('#canvasQuick button')) b.onclick = () => change(b.dataset.how);
  $('#canvasForm').onsubmit = (e) => {
    e.preventDefault();
    const how = $('#canvasHow').value.trim();
    if (!how) return;
    $('#canvasHow').value = '';
    change(how);
  };
  $('#canvasUndo').onclick = async () => {
    if (!cur) return;
    if (saveTimer) await save();
    try {
      fill(await api(`/api/canvas/${cur.id}/undo`, {}));
      toast('Undone');
    } catch (e) {
      toast(e.message);
    }
  };
  const menu = $('#canvasMenu');
  $('#canvasSave').onclick = () => {
    const show = menu.classList.contains('hidden');
    menu.classList.toggle('hidden', !show);
    $('#canvasSave').setAttribute('aria-expanded', String(show));
    $('#canvasGdoc').classList.toggle('hidden', !app.state?.google?.drive);
  };
  for (const b of $$('button', menu))
    b.onclick = async () => {
      menu.classList.add('hidden');
      if (!cur) return;
      if (saveTimer) await save();
      if (b.dataset.fmt === 'copy') {
        try {
          await navigator.clipboard.writeText(ta.value);
          toast('Copied');
        } catch {
          toast('Could not copy');
        }
        return;
      }
      status('Saving it…');
      try {
        const r = await api(`/api/canvas/${cur.id}/export`, { format: b.dataset.fmt });
        if (r.link) {
          toast('It’s in your Google Drive');
          window.open(r.link, '_blank', 'noopener');
        } else toast('Made: it’s in the chat');
      } catch (e) {
        toast(e.message);
      }
      status();
    };
  $('#sheetCanvas').addEventListener('closed', () => {
    save();
    focusNote(false);
    menu.classList.add('hidden');
  });

  return {
    open,
    // he opened or changed it (open_canvas / edit_canvas)
    fromBear(e) {
      if (!e.canvas) return;
      open(e.canvas.id, { canvas: e.canvas, changed: e.changed || null });
    },
    get id() {
      return cur?.id || null;
    },
  };
}

// ---------- his mode ----------
export function setupMode(app) {
  const chip = $('#modeChip');
  function show(m) {
    app.state.mode = m || null;
    chip.classList.toggle('hidden', !m);
    chip.innerHTML = m ? `${esc(m.name)}<span class="mc-x" aria-hidden="true">${icon('close')}</span>` : '';
    chip.setAttribute('aria-label', m ? `${m.name} mode: tap to end it` : '');
  }
  chip.onclick = async () => {
    try {
      const r = await api('/api/mode', { mode: 'normal' });
      show(r.mode);
      toast(`${app.nick} is back to his usual self`);
    } catch (e) {
      toast(e.message);
    }
  };
  show(app.state?.mode);
  return { show };
}

// ---------- his web errand, by his name ----------
export function setupErrand(app) {
  let last = 0;
  return (d) => {
    if (d.done) return app.system?.step?.({ id: 'errand', phase: 'end', ok: true, text: 'Web errand finished' });
    if (Date.now() - last < 1500 || !d.text) return;
    last = Date.now();
    app.system?.step?.({ id: 'errand', phase: 'start', text: `On the web: ${String(d.text).slice(0, 60)}` });
  };
}
