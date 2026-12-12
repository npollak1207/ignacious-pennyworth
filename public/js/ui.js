// Small shared helpers for the app's screens.
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// What to say when the server gives no words of its own.
function plainError(status) {
  if (status === 401) return 'Please let yourself in again.';
  if (status === 413) return 'That’s too big to send.';
  if (status === 429) return 'Too much at once. Try again in a moment.';
  if (status >= 500) return 'Something went wrong on his side. Try again in a moment.';
  return 'That didn’t work. Try again?';
}

export async function api(path, body, method) {
  let res;
  try {
    res = await fetch(path, {
      method: method || (body !== undefined ? 'POST' : 'GET'),
      headers: body !== undefined ? { 'content-type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw Object.assign(new Error('He can’t be reached right now. Is the computer he lives on awake?'), { status: 0, offline: true });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || plainError(res.status)), { status: res.status, data });
  return data;
}

// Reads a POST that answers with Server-Sent Events.
export async function streamPost(path, body, onEvent, { signal } = {}) {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let ev = 'message';
      let data = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event: ')) ev = line.slice(7);
        else if (line.startsWith('data: ')) data += line.slice(6);
      }
      if (data) onEvent(ev, JSON.parse(data));
    }
  }
}

let toastTimer;
// Settings > Behind the scenes: what is not set up on the Mac yet. Those parts are hidden from her (she can do
// nothing about them); this one line tells whoever looks after him what is missing.
const macMissing = new Map();
export function macTodo(key, text) {
  if (text) macMissing.set(key, text);
  else macMissing.delete(key);
  const el = document.getElementById('macTodo');
  if (!el) return;
  el.classList.toggle('hidden', !macMissing.size);
  el.textContent = macMissing.size ? `Not set up on the Mac yet (the README says how): ${[...macMissing.values()].join('; ')}.` : '';
}

export function toast(text, ms = 2600) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// A message on the lock screen itself (a toast would sit behind it).
export function lockSays(text) {
  const h = $('#lockHint');
  h.textContent = text;
  h.classList.remove('hidden');
}

export function openSheet(id) {
  const el = document.getElementById(id);
  // (counted, so he knows whether she uses the screens he builds: server/usage.js; just the screen's id)
  if (el.dataset.open !== '1') fetch('/api/use', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sheet: id }), keepalive: true }).catch(() => {});
  el.hidden = false;
  el.dataset.open = '1';
  return el;
}
export function closeSheet(id) {
  const el = document.getElementById(id);
  el.hidden = true;
  delete el.dataset.open;
}
export function isOpen(id) {
  return !document.getElementById(id).hidden;
}

// Click on the dim backdrop or an [data-close] button closes a sheet.
export function wireSheets() {
  for (const sheet of $$('.sheet')) {
    // Each sheet is a dialog named by its heading, for screen readers.
    const h = sheet.querySelector('.sheet-head h2');
    if (h) {
      h.id ||= `${sheet.id}Title`;
      h.tabIndex = -1;
      sheet.setAttribute('aria-labelledby', h.id);
    }
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.addEventListener('click', (e) => {
      if (e.target === sheet || e.target.closest('[data-close]')) {
        sheet.hidden = true;
        sheet.dispatchEvent(new Event('closed'));
      }
    });
  }
  wireLayers();
}

// Back and Escape close whatever is on top: a sheet, an open app or a picture. Without this, the back gesture on
// her phone would leave the app altogether. While anything is open there is one extra history entry, so back
// lands here and closes the top layer (and the entry comes back if more is still open); when the last layer is
// closed by a button, the entry is taken back out. One entry, checked after each change has settled, never more:
// so back can never step out of the page. Focus moves into a layer when it opens and back where it was when it
// closes, and what is behind it is set inert, so the keyboard and screen readers stay in the layer.
const layers = []; // { el, close, from }
let unwinding = 0;
let syncing = false;
const ours = () => !!history.state?.brummLayer;
function syncHistory() {
  if (syncing) return;
  syncing = true;
  setTimeout(() => {
    syncing = false;
    if (unwinding) return; // a back is on its way; its popstate syncs again
    if (layers.length && !ours()) history.pushState({ brummLayer: true }, '');
    else if (!layers.length && ours()) {
      unwinding++;
      history.back();
    }
  }, 0);
}
function layerOpened(el, close) {
  if (layers.some((l) => l.el === el)) return;
  layers.push({ el, close, from: document.activeElement });
  const into = el.querySelector('.sheet-head h2, [data-autofocus]') || el.querySelector('button, [href], input, textarea, select');
  setTimeout(() => !el.hidden && el.isConnected && !el.contains(document.activeElement) && into?.focus({ preventScroll: true }), 60);
  setInert();
  syncHistory();
}
function layerClosed(el) {
  const i = layers.findIndex((l) => l.el === el);
  if (i < 0) return;
  const [l] = layers.splice(i, 1);
  setInert();
  syncHistory();
  if (l.from?.isConnected && l.from.offsetParent !== null) l.from.focus({ preventScroll: true });
}
function setInert() {
  const top = layers.at(-1)?.el;
  const app = $('#app');
  // The chat (data-keeps-app) sits beside him rather than over him: he and the room stay usable while it is open.
  if (app) app.inert = layers.some((l) => !('keepsApp' in l.el.dataset)) || !$('#lock')?.hidden;
  for (const l of layers) l.el.inert = l.el !== top;
}
function wireLayers() {
  const watch = (el, close) =>
    new MutationObserver(() => (el.hidden ? layerClosed(el) : layerOpened(el, close))).observe(el, { attributes: true, attributeFilter: ['hidden'] });
  for (const sheet of $$('.sheet')) watch(sheet, () => sheet.querySelector('[data-close]')?.click());
  const runner = $('#runner');
  if (runner) watch(runner, () => $('#runnerClose').click());
  // The picture viewer is added to the page and removed again.
  new MutationObserver((muts) => {
    for (const m of muts) {
      for (const n of m.addedNodes) if (n.classList?.contains('media-viewer')) layerOpened(n, () => n.remove());
      for (const n of m.removedNodes) if (n.classList?.contains('media-viewer')) layerClosed(n);
    }
  }).observe(document.body, { childList: true });
  addEventListener('popstate', () => {
    if (unwinding) {
      unwinding--;
      return syncHistory();
    }
    const top = layers.at(-1);
    if (top) top.close(); // its closing syncs (and re-arms back if more is open)
    else syncHistory();
  });
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
    const top = layers.at(-1);
    if (!top) return;
    e.preventDefault();
    top.close();
  });
}

export function ago(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Runs a request once at a time: a second tap while the first is still going does nothing (so a double tap can
// never start two builds), and the buttons that start it are disabled meanwhile.
const running = new Set();
export async function onlyOnce(key, fn, buttons = []) {
  if (running.has(key)) return;
  running.add(key);
  for (const b of buttons) b && (b.disabled = true);
  try {
    return await fn();
  } finally {
    running.delete(key);
    for (const b of buttons) b && (b.disabled = false);
  }
}

// "Ignacious Pennyworth III" -> "Ignacious": the everyday name for buttons and sentences.
export const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || 'Bear';
