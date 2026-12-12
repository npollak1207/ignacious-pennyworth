// Builds the page served inside a skill's frame: the skill's own ui.html plus the `window.bear` bridge
// (the SDK), its pictures, and the UI kit. The route that serves it adds a strict Content-Security-Policy
// with `sandbox allow-scripts`, so the skill runs in an opaque origin with no network, cookies or storage.
import fs from 'node:fs';
import path from 'node:path';
import { versionDir, listAssets } from './skills.js';
import { config } from './config.js';
import { KIT_CSS, KIT_JS, KIT_ICON_JSON } from './sdk.js';

export const FRAME_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'media-src data: blob:',
  'font-src data:',
  "connect-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  'sandbox allow-scripts allow-pointer-lock',
].join('; ');

// The same, plus one library the app may load: three.js (for 3D), from this server's own /vendor/three/ folder
// and nowhere else. origin is where the frame was served from (http(s)://host:port); anything odd gets the
// plain policy.
export const THREE_PATH = '/vendor/three/';
export function frameCsp(origin) {
  if (!/^https?:\/\/([a-z0-9.-]+|\[[0-9a-f:.]+\])(:\d{1,5})?$/i.test(String(origin || ''))) return FRAME_CSP;
  return FRAME_CSP.replace("script-src 'unsafe-inline'", `script-src 'unsafe-inline' ${origin}${THREE_PATH}`);
}
// Where a request was served from, for frameCsp (behind the Tailscale proxy, its https name).
export function originOf(req) {
  const proto = req.socket?.encrypted || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  return `${proto}://${req.headers.host || ''}`;
}
// An app that uses 3D gets an import map, so `import * as THREE from 'three'` works.
const IMPORT_MAP = `<script type="importmap">{"imports":{"three":"${THREE_PATH}three.module.js","three/addons/":"${THREE_PATH}addons/"}}</script>`;
// The import map, for a page that imports three.js ('' otherwise). Graphics in the chat use it too (media.js).
export const threeImportMap = (html) => (/from\s*['"]three(\/addons\/[\w./-]+)?['"]|import\(\s*['"]three/.test(String(html || '')) ? IMPORT_MAP : '');

// Pretend answers on the test bench, so tests never cost money or wait for her.
const TEST_QUIZ = [
  { q: 'Which drink does he make on rainy afternoons?', choices: ['Tea', 'Lemonade', 'Cocoa', 'Coffee'], answer: 0, note: 'Tea, of course.' },
  { q: 'What colour is his scarf?', choices: ['Red', 'Forest green', 'Navy', 'Mustard'], answer: 1, note: 'Forest green, hand-knitted.' },
  { q: 'What does he wear when he builds things?', choices: ['A hat', 'Gloves', 'Brass spectacles', 'An apron'], answer: 2, note: 'Little brass spectacles.' },
  { q: 'Where does he keep the things he learns?', choices: ['A box', 'His shelf', 'A drawer', 'A bag'], answer: 1, note: 'On his shelf.' },
  { q: 'What is his favourite treat?', choices: ['Honey', 'Toast', 'Jam', 'Biscuits'], answer: 0, note: 'Honey, every time.' },
];

// This runs inside the skill. Keep it small and dependency-free.
// Frame pacing, shared by skill frames and the graphics he shows in the chat.
export const PACER = String.raw`  // Frame pacing for whatever the app animates: requestAnimationFrame callbacks run at most 60 times a second
  // (a 120 Hz screen would otherwise double the work for no visible gain), and none run while the app is
  // hidden. Counts frames for the test bench's idle check (window.__bearFrames).
  (() => {
    if (typeof window.requestAnimationFrame !== 'function') return;
    const raf = window.requestAnimationFrame.bind(window);
    const cbs = new Map();
    let nextId = 1, scheduled = false, last = -1e9;
    window.__bearFrames = 0;
    const pump = (t) => {
      if (t - last < 1000 / 60 - 2 || document.hidden) return void raf(pump);
      last = t;
      scheduled = false;
      window.__bearFrames++;
      const list = [...cbs];
      cbs.clear();
      for (const [, cb] of list) {
        try {
          cb(t);
        } catch (e) {
          setTimeout(() => {
            throw e;
          });
        }
      }
    };
    window.requestAnimationFrame = (cb) => {
      const id = nextId++;
      cbs.set(id, cb);
      if (!scheduled) {
        scheduled = true;
        raf(pump);
      }
      return id;
    };
    window.cancelAnimationFrame = (id) => void cbs.delete(id);
  })();`;

const BRIDGE = String.raw`(() => {
  const INIT = __INIT__;
  const TEST = INIT.test === true;
  __PACER__
  const pending = new Map();
  let seq = 0;
  const calls = [];
  const handlers = {};
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  // On the test bench a run may start with saved data (a test's "storage", or the data-safety check).
  const mem = TEST && window.__bearSeed && typeof window.__bearSeed === 'object' ? clone(window.__bearSeed) : {};
  const LIB = {};
  const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mN89+5dPQAJIgOy8JcCcQAAAABJRU5ErkJggg==';
  let sched = 0;
  function testImpl(method, args) {
    calls.push({ method, args });
    switch (method) {
      case 'storage.get': return mem[args[0]] === undefined ? (args[1] === undefined ? null : args[1]) : clone(mem[args[0]]);
      case 'storage.set': mem[args[0]] = clone(args[1]); return true;
      case 'storage.remove': delete mem[args[0]]; return true;
      case 'storage.all': return clone(mem);
      case 'ask': return 'This is a pretend answer, used only while testing.';
      case 'ai': return args[0] && args[0].json ? { test: true, text: 'A pretend answer, used only while testing.' } : 'A pretend answer, used only while testing.';
      case 'tool': return { ok: true, result: { test: true } };
      case 'skills.call': return { ok: true, result: { test: true } };
      case 'photo': return { dataUrl: PIXEL, width: 1, height: 1 };
      case 'remember': return { remembered: true };
      case 'schedule.add': return { id: 'test' + (++sched) };
      case 'schedule.list': return [];
      case 'memories.quiz': return { questions: clone(INIT.testQuiz).slice(0, (args[0] && args[0].count) || 5), source: 'test' };
      default: return true;
    }
  }
  const SLOW = { ask: 90000, ai: 90000, photo: 300000, remember: 300000, 'memories.quiz': 90000, 'skills.call': 30000 };
  let onSave = null;
  function rpc(method, args) {
    if (onSave && (method === 'storage.set' || method === 'storage.remove')) onSave();
    if (TEST) return Promise.resolve(testImpl(method, args));
    return new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      parent.postMessage({ __bear: 1, id, method, args }, '*');
      setTimeout(() => {
        if (pending.has(id)) { pending.delete(id); reject(new Error('The bear did not answer: ' + method)); }
      }, SLOW[method] || 20000);
    });
  }
  addEventListener('message', (e) => {
    if (e.source !== parent) return;
    const d = e.data;
    if (!d || !d.__bear) return;
    if (d.id && pending.has(d.id)) {
      const p = pending.get(d.id);
      pending.delete(d.id);
      d.error ? p.reject(new Error(d.error)) : p.resolve(d.result);
    }
    if (d.event) {
      // Saved data changed from outside (she asked the bear out loud). Apps that listen re-render themselves;
      // apps that don't are simply reloaded so they never show stale data.
      if (d.event === 'storage' && !(handlers.storage || []).length) return location.reload();
      (handlers[d.event] || []).forEach((fn) => { try { fn(d.data); } catch (err) { console.error(err); } });
    }
  });
  const storage = Object.freeze({
    get: (k, d) => rpc('storage.get', [String(k), d]),
    set: (k, v) => rpc('storage.set', [String(k), v]),
    remove: (k) => rpc('storage.remove', [String(k)]),
    all: () => rpc('storage.all', []),
    update: async (k, fn, d) => { const v = await rpc('storage.get', [String(k), d]); const next = await fn(v); await rpc('storage.set', [String(k), next]); return next; },
  });
  const kit = (__KIT__)(rpc, storage, TEST, __ICONS__);
  const sayOpts = (o) => (typeof o === 'string' ? { mood: o } : o && typeof o === 'object' ? o : {});
  const bear = Object.freeze({
    name: INIT.bearName,
    nickname: INIT.nickname,
    user: INIT.user,
    theme: INIT.theme,
    assets: INIT.assets,
    test: TEST,
    storage,
    db: kit.db,
    ready: () => rpc('ready', []),
    say: (text, o) => { o = sayOpts(o); return rpc('say', [String(text).slice(0, 400), o.mood || null, { aloud: !!o.aloud && !o.quiet }]); },
    react: (x) => rpc('react', [typeof x === 'string' ? x : x || {}]),
    mood: (m) => rpc('mood', [String(m)]),
    act: (a) => rpc('act', [String(a)]),
    ask: (prompt, opts) => rpc('ask', [String(prompt).slice(0, 6000), opts || {}]),
    ai: Object.freeze({
      ask: (prompt, o) => rpc('ai', [{ prompt: String(prompt).slice(0, 8000), system: o && o.system ? String(o.system).slice(0, 2000) : undefined, json: !!(o && o.json) }]),
      see: (image, prompt, o) => rpc('ai', [{ image: String(image || ''), prompt: String(prompt || 'Describe this picture.').slice(0, 4000), json: !!(o && o.json) }]),
    }),
    tool: (name, input) => rpc('tool', [String(name), input || {}]),
    skills: Object.freeze({ call: (skill, tool, input) => rpc('skills.call', [String(skill), String(tool), input || {}]) }),
    notify: (text) => rpc('notify', [String(text).slice(0, 300)]),
    schedule: Object.freeze({
      add: (when, text, o) => rpc('schedule.add', [String(when), String(text).slice(0, 300), { repeat: (o && o.repeat) || null }]),
      list: () => rpc('schedule.list', []),
      cancel: (id) => rpc('schedule.cancel', [String(id)]),
    }),
    photo: (o) => rpc('photo', [o || {}]),
    remember: (text) => rpc('remember', [String(text).slice(0, 300)]),
    memories: Object.freeze({ quiz: (o) => rpc('memories.quiz', [o || {}]) }),
    haptic: (pattern) => rpc('haptic', [pattern || 20]),
    celebrate: () => rpc('celebrate', []),
    close: () => rpc('close', []),
    image: (name) => INIT.assets[name] || INIT.assets[name + '.webp'] || INIT.assets[name + '.png'] || null,
    lib: LIB,
    on: (event, fn) => { (handlers[event] ||= []).push(fn); },
    sound: kit.sound,
    ui: kit.ui,
    chart: kit.chart,
    date: kit.date,
    random: kit.random,
  });
  Object.defineProperty(window, 'bear', { value: bear, writable: false, configurable: false });
  if (TEST) window.__bearTest = { calls, mem };
  // Forms: the frame is sandboxed without allow-forms, so the browser refuses to submit a form and never even
  // fires "submit". Taps on submit buttons and Enter in a field are turned into a plain submit event here, so
  // ordinary onsubmit handlers (with preventDefault) work as they would on any page. Nothing is ever sent.
  const submitFor = (form, submitter) => {
    if (!form.noValidate && !(submitter && submitter.formNoValidate) && form.checkValidity && !form.checkValidity()) { form.reportValidity(); return; }
    let ev;
    try { ev = new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: submitter || null }); } catch (_) { ev = new Event('submit', { bubbles: true, cancelable: true }); }
    form.dispatchEvent(ev);
  };
  addEventListener('click', (e) => {
    if (e.defaultPrevented || !e.target || !e.target.closest) return;
    const b = e.target.closest('button, input[type=submit], input[type=image]');
    if (!b || !b.form || b.disabled) return;
    const type = (b.getAttribute('type') || (b.tagName === 'BUTTON' ? 'submit' : '')).toLowerCase();
    if (type !== 'submit' && type !== 'image') return;
    e.preventDefault();
    submitFor(b.form, b);
  });
  addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.key !== 'Enter' || e.isComposing) return;
    const t = e.target;
    if (!t || t.tagName !== 'INPUT' || !t.form || /^(button|submit|reset|checkbox|radio|file|image|color|range)$/i.test(t.type)) return;
    e.preventDefault();
    const def = t.form.querySelector('button:not([type]), button[type=submit], input[type=submit]');
    if (def) { if (!def.disabled) def.click(); return; } // like a browser: Enter "clicks" the form's default button
    submitFor(t.form, null);
  });
  let sigError = () => {};
  const report = (msg, extra) => { sigError(); if (!TEST) parent.postMessage({ __bear: 1, method: 'error', args: [String(msg), extra || null] }, '*'); };
  addEventListener('error', (e) => report(e.message || e, { line: e.lineno, col: e.colno, stack: e.error && e.error.stack ? String(e.error.stack).slice(0, 600) : undefined }));
  addEventListener('unhandledrejection', (e) => report((e.reason && e.reason.message) || e.reason, { stack: e.reason && e.reason.stack ? String(e.reason.stack).slice(0, 600) : undefined }));
  // Anonymous interaction signals, so he can learn how she actually uses the app: which screens and controls,
  // taps on things that do nothing, quick repeated taps, flows she starts and leaves, errors. Controls are
  // described only by their tag, id and class (digits blurred), never by their text; nothing she types and
  // nothing of her data is read. Off on the test bench.
  if (!TEST && typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') (() => {
    const S = { v: 1, taps: {}, dead: {}, repeat: {}, inert: {}, screens: {}, flows: {}, errors: 0 };
    let muts = 0, saves = 0, dirty = false, last = { key: '', at: 0, muts: -1 }, flushT = 0;
    const active = new Set();
    const blur = (s, n) => String(s || '').toLowerCase().replace(/[0-9a-f]{8,}|\d+/g, '#').replace(/[^a-z#_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, n || 24);
    const desc = (el) => {
      if (!el || !el.tagName) return '';
      const tag = el.tagName.toLowerCase();
      const id = el.id ? '#' + blur(el.id) : '';
      const dt = el.getAttribute('data-test') || el.getAttribute('data-action') || el.getAttribute('data-screen');
      const cls = !id && !dt && typeof el.className === 'string' && el.className.trim() ? '.' + blur(el.className.trim().split(/\s+/)[0]) : '';
      return (tag + id + (dt ? '[' + blur(dt) + ']' : '') + cls).slice(0, 48);
    };
    const CTL = 'button,a[href],input,select,textarea,label,summary,[role=button],[role=tab],[role=checkbox],[role=switch],[role=link],[role=menuitem],[role=option],[onclick],[tabindex]:not([tabindex="-1"]),[data-action]';
    const control = (el) => {
      const c = el.closest && el.closest(CTL);
      if (c) return c;
      for (let e = el, i = 0; e && e !== document.body && i < 4; e = e.parentElement, i++) if (getComputedStyle(e).cursor === 'pointer') return e;
      return null;
    };
    const bump = (o, k) => { if (!k || (!(k in o) && Object.keys(o).length >= 60)) return; o[k] = (o[k] || 0) + 1; dirty = true; schedule(); };
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
    const screen = () => {
      const named = [...document.querySelectorAll('[data-screen]')].filter(vis);
      if (named.length) return blur(named[named.length - 1].getAttribute('data-screen'), 30);
      const tab = document.querySelector('[role=tab][aria-selected=true], .bk-tabs > [aria-selected=true], .bk-tabs > .on');
      if (tab) return 'tab:' + (blur(tab.id || tab.getAttribute('data-tab') || tab.getAttribute('aria-controls'), 24) || String([...tab.parentElement.children].indexOf(tab) + 1));
      const dlg = [...document.querySelectorAll('[role=dialog], .bk-sheet')].filter(vis);
      if (dlg.length) return 'dialog:' + desc(dlg[dlg.length - 1]);
      return 'main';
    };
    const seeScreen = () => { const s = screen(); if (!S.screens[s]) { S.screens[s] = 1; dirty = true; schedule(); } };
    function flush() { if (!dirty) return; dirty = false; parent.postMessage({ __bear: 1, method: 'signals', args: [S] }, '*'); }
    function schedule() { clearTimeout(flushT); flushT = setTimeout(flush, 1500); }
    new MutationObserver(() => { muts++; }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
    addEventListener('pointerup', (e) => {
      const t = e.target;
      if (!t || !t.closest) return;
      const c = control(t);
      const now = Date.now();
      if (c) {
        const key = desc(c);
        bump(S.taps, key);
        if (key === last.key && now - last.at < 1200 && muts === last.muts) bump(S.repeat, key);
        last = { key, at: now, muts };
        const m0 = muts, saves0 = saves;
        if (!/^(input|select|textarea|label)/.test(key)) setTimeout(() => { if (muts === m0 && saves === saves0) bump(S.inert, key); }, 450);
      } else {
        const r = t.getBoundingClientRect();
        if (/^(HTML|BODY|MAIN)$/.test(t.tagName) || r.width * r.height > innerWidth * innerHeight * 0.2) return;
        const m0 = muts;
        setTimeout(() => { if (muts === m0) bump(S.dead, desc(t)); }, 450);
      }
      setTimeout(seeScreen, 350);
    }, true);
    const fieldInput = (e) => {
      const t = e.target;
      if (!t || !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || /^(checkbox|radio|range|button|submit)$/i.test(t.type || '')) return;
      const box = t.closest('form, [role=dialog], .bk-sheet, [data-screen], section[id]') || t;
      const key = desc(box);
      if (active.has(key)) return;
      if (!S.flows[key] && Object.keys(S.flows).length >= 30) return;
      active.add(key);
      const f = (S.flows[key] ||= { s: 0, c: 0 });
      f.s++;
      dirty = true;
      schedule();
    };
    addEventListener('input', fieldInput, true);
    addEventListener('change', fieldInput, true);
    onSave = () => { saves++; for (const k of active) if (S.flows[k]) S.flows[k].c++; if (active.size) { active.clear(); dirty = true; schedule(); } };
    sigError = () => { S.errors++; dirty = true; schedule(); };
    addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
    addEventListener('pagehide', flush);
    addEventListener('DOMContentLoaded', () => setTimeout(seeScreen, 300));
  })();
})();`;

const THEME_CSS = `:root{--bear-fur:#c68a4e;--bear-fur-dark:#8f5a2b;--bear-cream:#f6e3c4;--bear-honey:#f2b544;--bear-rose:#e46f7e;--bear-sage:#8db8a0;--bear-ink:#3a2418;--bear-bg:#fff7ec;--bear-font:ui-rounded,"SF Pro Rounded","Nunito","Segoe UI Rounded",system-ui,sans-serif}`;

// The page for one version. `html` overrides ui.html (the workshop's live preview of a file being written).
export function buildFrameHtml(sid, n, { test = false, html: override } = {}) {
  const dir = versionDir(sid, n);
  const file = path.join(dir, 'ui.html');
  if (override == null && !fs.existsSync(file)) return null;
  const html = override != null ? String(override) : fs.readFileSync(file, 'utf8');
  const assets = {};
  for (const a of listAssets(sid, n)) {
    const ext = a.split('.').pop().toLowerCase();
    const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
    assets[a] = `data:${mime};base64,${fs.readFileSync(path.join(dir, 'assets', a)).toString('base64')}`;
  }
  return composeFrame(html, { test, assets, lib: frozenLibrary(sid, n) });
}

// The library components frozen into a version when it was built (library.js writes lib.json).
export function frozenLibrary(sid, n) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(versionDir(sid, n), 'lib.json'), 'utf8'));
    return Array.isArray(j.components) ? j.components.filter((c) => c && typeof c.name === 'string') : [];
  } catch {
    return [];
  }
}

const noClose = (s) => String(s || '').replace(/<\/(script|style)/gi, '<\\/$1');

// Skill HTML + the bridge, the kit and any library components, injected at the top of <head>. Components run
// right after the bridge (each in its own try, so one broken piece cannot take the app down) and before the
// skill's own scripts, so `bear.lib.*` is ready when the app starts.
export function composeFrame(html, { test = false, assets = {}, lib = [] } = {}) {
  const cfg = config();
  const init = {
    test,
    bearName: cfg.bearName,
    nickname: cfg.bearName.trim().split(/\s+/)[0],
    user: { name: cfg.herName },
    theme: { fur: '#c68a4e', cream: '#f6e3c4', honey: '#f2b544', rose: '#e46f7e', sage: '#8db8a0', ink: '#3a2418', linen: '#efe8dd', paper: '#fbf8f3', espresso: '#241d18', brass: '#9f7a43', forest: '#3d5c4a' },
    assets,
    ...(test ? { testQuiz: TEST_QUIZ } : {}),
  };
  const script = BRIDGE.replace('__PACER__', () => PACER)
    .replace('__KIT__', () => KIT_JS)
    .replace('__ICONS__', () => KIT_ICON_JSON)
    .replace('__INIT__', () => JSON.stringify(init).replace(/</g, '\\u003c'));
  const libCss = lib.map((c) => c.css || '').join('\n');
  const libJs = lib.map((c) => `try {\n${c.js || ''}\n} catch (e) { console.error('library component ${String(c.name).replace(/[^a-z0-9-]/g, '')}: ' + e.message); }`).join('\n');
  const inject =
    `<meta charset="utf-8">` +
    threeImportMap(html) +
    (/<meta[^>]+name=["']?viewport/i.test(html) ? '' : `<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">`) +
    `<style>${THEME_CSS}\n${KIT_CSS}${libCss ? `\n${noClose(libCss)}` : ''}</style>` +
    `<script>${script.replace(/<\/script/gi, '<\\/script')}</script>` +
    (libJs ? `<script data-bear-lib="${lib.map((c) => `${String(c.name).replace(/[^a-z0-9-]/g, '')}@${+c.version || 1}`).join(' ')}">${noClose(libJs)}</script>` : '');
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => m + inject);
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (m) => `${m}<head>${inject}</head>`);
  return `<!doctype html><html><head>${inject}</head><body>${html}</body></html>`;
}

// Kit styles alone, for pages that are not skills (design sketches).
export const KIT_STYLE = `${THEME_CSS}\n${KIT_CSS}`;
