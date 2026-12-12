// When the Mac he lives on is off (or out of reach). The phone keeps a small copy of her lists, what is coming
// up and the last of their chat (server/pocket.js), refreshed while the app is open. If he can't be reached,
// the app opens a quiet "he's asleep" page with them instead of a dead screen: she can tick things off, add to
// a list, make a reminder and leave him a message. All of that waits on the phone and goes to him when he is
// back (the messages as one chat message, so he answers). A reminder due while the app is open on the phone
// still shows as a notification here. The copy is deleted when she is locked out (the lock screen).
import { $, esc, api, toast } from './ui.js';
import { icon } from './icons.js';

const POCKET = 'ig-pocket';
const OUTBOX = 'ig-outbox';
const SHOWN = 'ig-pocket-shown';

const read = (k, d) => {
  try {
    return JSON.parse(localStorage.getItem(k) || 'null') ?? d;
  } catch {
    return d;
  }
};
const write = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {}
};

export const outbox = () => read(OUTBOX, []);
function queue(op) {
  const q = outbox();
  q.push({ ...op, made: new Date().toISOString() });
  write(OUTBOX, q.slice(-200));
}
export function forgetPocket() {
  localStorage.removeItem(POCKET);
  localStorage.removeItem(OUTBOX);
}

// ---------- keeping the copy ----------
let keepTimer = null;
export async function savePocket() {
  try {
    const p = await api('/api/pocket');
    write(POCKET, p);
    return p;
  } catch {
    return null;
  }
}
export function keepPocket() {
  savePocket();
  clearInterval(keepTimer);
  keepTimer = setInterval(() => document.visibilityState === 'visible' && savePocket(), 5 * 60_000);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && savePocket());
}

// What she did while he was asleep, sent now that he is back.
export async function catchUp(app) {
  const q = outbox();
  if (!q.length) return;
  const msgs = q.filter((o) => o.op === 'message');
  const rest = q.filter((o) => o.op !== 'message');
  if (rest.length) {
    try {
      const r = await api('/api/pocket/catch-up', { ops: rest });
      const n = r.lists + r.reminders + r.late;
      if (n) toast(`${n} thing${n > 1 ? 's' : ''} from while he was asleep went through`);
    } catch {
      return; // still can't reach him: try again next time
    }
  }
  write(OUTBOX, msgs);
  if (!msgs.length || app.sleepy) return;
  write(OUTBOX, []);
  const when = (iso) => new Date(iso).toLocaleTimeString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const text = msgs.length === 1 ? `(Left for you while you were asleep, ${when(msgs[0].made)}) ${msgs[0].text}` : `(Left for you while you were asleep)\n${msgs.map((m) => `${when(m.made)}: ${m.text}`).join('\n')}`;
  setTimeout(() => app.send?.(text), 1500);
}

// ---------- reminders on the phone while he can't send them ----------
const timers = new Map();
function armReminders(p) {
  const shown = new Set(read(SHOWN, []));
  const now = Date.now();
  const all = [...(p?.coming || []).map((c) => ({ key: c.id, text: c.text, at: Date.parse(c.at) })), ...outbox()
    .filter((o) => o.op === 'remind')
    .map((o) => ({ key: `q${o.made}`, text: o.text, at: Date.parse(o.at) }))];
  for (const r of all) {
    if (shown.has(r.key) || timers.has(r.key) || !(r.at > now) || r.at - now > 12 * 3600_000) continue;
    timers.set(
      r.key,
      setTimeout(async () => {
        write(SHOWN, [...read(SHOWN, []), r.key].slice(-100));
        try {
          const reg = await navigator.serviceWorker?.getRegistration();
          if (reg && Notification.permission === 'granted') return reg.showNotification(p?.bearName || 'Reminder', { body: r.text, tag: r.key });
        } catch {}
        toast(r.text, 12000);
      }, r.at - now),
    );
  }
}

// ---------- the "he's asleep" page ----------
const fmt = (iso) => new Date(iso).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });

export function showAway(app, { overlay = false } = {}) {
  const p = read(POCKET, null);
  let el = $('#away');
  if (!el) {
    el = document.createElement('section');
    el.id = 'away';
    el.className = 'away';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'He is asleep');
    document.body.append(el);
  }
  el.classList.toggle('over', overlay);
  const name = (p?.bearName || 'Ignacious').split(/\s+/)[0];
  const q = outbox();
  const doneHere = new Map(q.filter((o) => o.op === 'done').map((o) => [`${o.list}/${o.item}`, o.done]));
  const listHtml = (l) => {
    const items = l.items.map((i) => ({ ...i, done: doneHere.has(`${l.id}/${i.id}`) ? doneHere.get(`${l.id}/${i.id}`) : i.done }));
    const added = q.filter((o) => o.op === 'add' && o.list === l.id).map((o) => ({ id: '', text: o.text, done: false, waiting: true }));
    const all = [...items.filter((i) => !i.done), ...added, ...items.filter((i) => i.done)];
    return `<details class="aw-list" ${l.items.some((i) => !i.done) || added.length ? 'open' : ''}><summary>${esc(l.name)} <small>${all.filter((i) => !i.done).length} left</small></summary>
      <ul>${all.map((i) => `<li><label class="${i.done ? 'done' : ''}"><input type="checkbox" ${i.done ? 'checked' : ''} ${i.waiting ? 'disabled' : `data-list="${esc(l.id)}" data-item="${esc(i.id)}"`}><span>${esc(i.text)}${i.waiting ? ' <em>(waiting)</em>' : ''}</span></label></li>`).join('')}</ul>
      <form class="aw-add" data-list="${esc(l.id)}"><input placeholder="Add to ${esc(l.name)}" aria-label="Add to ${esc(l.name)}" maxlength="200"><button type="submit" class="ghost" aria-label="Add">${icon('plus')}</button></form></details>`;
  };
  const coming = [
    ...(p?.coming || []).map((c) => ({ text: c.text, at: c.at })),
    ...q.filter((o) => o.op === 'remind').map((o) => ({ text: o.text, at: o.at, waiting: true })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const msgs = q.filter((o) => o.op === 'message');
  el.innerHTML = `
    <div class="aw-inner">
      <header class="aw-head">
        <span class="aw-moon" aria-hidden="true">${icon('moonzz')}</span>
        <div><h2>${esc(name)} is asleep</h2><p class="fine">The Mac he lives on is off or out of reach. Here’s what you had${p ? ` (as of ${esc(fmt(p.at))})` : ''}; anything you add goes to him when he’s back.</p></div>
      </header>
      ${overlay ? `<button type="button" class="ghost aw-close" id="awClose" aria-label="Close">${icon('close')}</button>` : ''}
      ${q.length ? `<p class="aw-wait">${icon('clock')}${q.length} thing${q.length > 1 ? 's' : ''} waiting to go to him</p>` : ''}
      <h3>Your lists</h3>
      ${p?.lists?.length ? p.lists.map(listHtml).join('') : '<p class="fine">No lists were saved on this phone yet.</p>'}
      <h3>Coming up</h3>
      ${coming.length ? `<ul class="aw-coming">${coming.map((c) => `<li><b>${esc(fmt(c.at))}</b> ${esc(c.text)}${c.waiting ? ' <em>(waiting)</em>' : ''}</li>`).join('')}</ul>` : '<p class="fine">Nothing coming up.</p>'}
      <form class="aw-remind" id="awRemind"><input id="awRemText" placeholder="Remind me to…" aria-label="Reminder" maxlength="200"><input id="awRemAt" type="datetime-local" aria-label="When"><button type="submit" class="ghost">${icon('bell')}Remind me</button></form>
      <h3>Your last chat</h3>
      <div class="aw-chat">${(p?.chat || []).slice(-10).map((t) => `<p class="${t.role}">${esc(t.text.length > 400 ? `${t.text.slice(0, 400)}…` : t.text)}</p>`).join('') || '<p class="fine">Nothing saved yet.</p>'}
      ${msgs.map((m) => `<p class="her waiting">${esc(m.text)} <em>(waiting)</em></p>`).join('')}</div>
      <form class="aw-msg" id="awMsg"><textarea id="awMsgText" rows="2" placeholder="Leave him a message" aria-label="Leave him a message" maxlength="4000"></textarea><button type="submit" class="primary">${icon('send')}Leave it</button></form>
      <p class="aw-retry fine">${overlay ? 'Checking for him every half a minute.' : `Checking for him every half a minute. <button type="button" class="linkish" id="awRetry">Try now</button>`}</p>
    </div>`;

  const redraw = () => showAway(app, { overlay });
  for (const c of el.querySelectorAll('input[type=checkbox][data-list]'))
    c.onchange = () => {
      queue({ op: 'done', list: c.dataset.list, item: c.dataset.item, done: c.checked });
      redraw();
    };
  for (const f of el.querySelectorAll('.aw-add'))
    f.onsubmit = (e) => {
      e.preventDefault();
      const t = f.querySelector('input').value.trim();
      if (!t) return;
      queue({ op: 'add', list: f.dataset.list, text: t });
      redraw();
    };
  const at = $('#awRemAt');
  const soon = new Date(Date.now() + 3600_000);
  soon.setMinutes(0, 0, 0);
  at.value = new Date(soon.getTime() - soon.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  $('#awRemind').onsubmit = (e) => {
    e.preventDefault();
    const t = $('#awRemText').value.trim();
    const when = Date.parse(at.value);
    if (!t || !Number.isFinite(when)) return toast('What, and when?');
    queue({ op: 'remind', text: t, at: new Date(when).toISOString() });
    armReminders(p);
    redraw();
  };
  $('#awMsg').onsubmit = (e) => {
    e.preventDefault();
    const t = $('#awMsgText').value.trim();
    if (!t) return;
    queue({ op: 'message', text: t });
    toast('He’ll read it when he’s back');
    redraw();
  };
  $('#awRetry') && ($('#awRetry').onclick = () => location.reload());
  $('#awClose') && ($('#awClose').onclick = () => el.remove());
  armReminders(p);

  // Back? Then the app starts normally (and sends what was waiting).
  if (!overlay && !el.dataset.watching) {
    el.dataset.watching = '1';
    const check = async () => {
      try {
        const r = await fetch('/api/state', { cache: 'no-store' });
        if (r.ok || r.status === 401) return location.reload();
      } catch {}
      setTimeout(check, 30_000);
    };
    setTimeout(check, 30_000);
  }
}

// While the app is open and he drops away (the Mac went to sleep): a small bar that opens the page above.
export function watchConnection(app, events) {
  let timer = null;
  let bar = null;
  const hide = () => {
    clearTimeout(timer);
    timer = null;
    bar?.remove();
    bar = null;
  };
  events.addEventListener('error', () => {
    if (timer || bar) return;
    timer = setTimeout(() => {
      timer = null;
      if (events.readyState === EventSource.OPEN) return;
      bar = document.createElement('button');
      bar.type = 'button';
      bar.className = 'away-bar';
      bar.innerHTML = `${icon('moonzz')}<span>He can’t be reached. Your lists are still here</span>`;
      bar.onclick = () => showAway(app, { overlay: true });
      document.body.append(bar);
    }, 45_000);
  });
  events.addEventListener('open', () => {
    const was = !!bar;
    hide();
    $('#away.over')?.remove();
    if (was) {
      savePocket();
      catchUp(app);
    }
  });
}
