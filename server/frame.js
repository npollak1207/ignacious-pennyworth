// Builds the page served inside a skill's frame: the skill's own ui.html plus the `window.bear` bridge,
// its pictures, and a theme. The route that serves it adds a strict Content-Security-Policy with
// `sandbox allow-scripts`, so the skill runs in an opaque origin with no network, cookies or storage.
import fs from 'node:fs';
import path from 'node:path';
import { versionDir, listAssets } from './skills.js';
import { config } from './config.js';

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

// This runs inside the skill. Keep it small and dependency-free.
const BRIDGE = String.raw`(() => {
  const INIT = __INIT__;
  const TEST = INIT.test === true;
  const pending = new Map();
  let seq = 0;
  const calls = [];
  const mem = {};
  const handlers = {};
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  function testImpl(method, args) {
    calls.push({ method, args });
    switch (method) {
      case 'storage.get': return mem[args[0]] === undefined ? (args[1] === undefined ? null : args[1]) : clone(mem[args[0]]);
      case 'storage.set': mem[args[0]] = clone(args[1]); return true;
      case 'storage.remove': delete mem[args[0]]; return true;
      case 'storage.all': return clone(mem);
      case 'ask': return 'This is a pretend answer, used only while testing.';
      case 'tool': return { ok: true, result: { test: true } };
      default: return true;
    }
  }
  function rpc(method, args) {
    if (TEST) return Promise.resolve(testImpl(method, args));
    return new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      parent.postMessage({ __bear: 1, id, method, args }, '*');
      setTimeout(() => {
        if (pending.has(id)) { pending.delete(id); reject(new Error('The bear did not answer: ' + method)); }
      }, method === 'ask' ? 90000 : 20000);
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
  });
  const bear = Object.freeze({
    name: INIT.bearName,
    nickname: INIT.nickname,
    user: INIT.user,
    theme: INIT.theme,
    assets: INIT.assets,
    test: TEST,
    storage,
    ready: () => rpc('ready', []),
    say: (text, mood) => rpc('say', [String(text).slice(0, 400), mood || null]),
    mood: (m) => rpc('mood', [String(m)]),
    act: (a) => rpc('act', [String(a)]),
    ask: (prompt, opts) => rpc('ask', [String(prompt).slice(0, 6000), opts || {}]),
    tool: (name, input) => rpc('tool', [String(name), input || {}]),
    haptic: (pattern) => rpc('haptic', [pattern || 20]),
    celebrate: () => rpc('celebrate', []),
    close: () => rpc('close', []),
    image: (name) => INIT.assets[name] || INIT.assets[name + '.webp'] || INIT.assets[name + '.png'] || null,
    on: (event, fn) => { (handlers[event] ||= []).push(fn); },
  });
  Object.defineProperty(window, 'bear', { value: bear, writable: false, configurable: false });
  if (TEST) window.__bearTest = { calls, mem };
  addEventListener('error', (e) => { if (!TEST) parent.postMessage({ __bear: 1, method: 'error', args: [String(e.message || e)] }, '*'); });
  addEventListener('unhandledrejection', (e) => { if (!TEST) parent.postMessage({ __bear: 1, method: 'error', args: [String((e.reason && e.reason.message) || e.reason)] }, '*'); });
})();`;

const THEME_CSS = `:root{--bear-fur:#c68a4e;--bear-fur-dark:#8f5a2b;--bear-cream:#f6e3c4;--bear-honey:#f2b544;--bear-rose:#e46f7e;--bear-sage:#8db8a0;--bear-ink:#3a2418;--bear-bg:#fff7ec;--bear-font:ui-rounded,"SF Pro Rounded","Nunito","Segoe UI Rounded",system-ui,sans-serif}`;

export function buildFrameHtml(sid, n, { test = false } = {}) {
  const dir = versionDir(sid, n);
  const file = path.join(dir, 'ui.html');
  if (!fs.existsSync(file)) return null;
  let html = fs.readFileSync(file, 'utf8');
  const cfg = config();
  const assets = {};
  for (const a of listAssets(sid, n)) {
    const ext = a.split('.').pop().toLowerCase();
    const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
    assets[a] = `data:${mime};base64,${fs.readFileSync(path.join(dir, 'assets', a)).toString('base64')}`;
  }
  const init = {
    test,
    bearName: cfg.bearName,
    nickname: cfg.bearName.trim().split(/\s+/)[0],
    user: { name: cfg.herName },
    theme: { fur: '#c68a4e', cream: '#f6e3c4', honey: '#f2b544', rose: '#e46f7e', sage: '#8db8a0', ink: '#3a2418' },
    assets,
  };
  const inject =
    `<meta charset="utf-8">` +
    (/<meta[^>]+name=["']?viewport/i.test(html) ? '' : `<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">`) +
    `<style>${THEME_CSS}</style>` +
    `<script>${BRIDGE.replace('__INIT__', JSON.stringify(init).replace(/</g, '\\u003c'))}</script>`;
  if (/<head[^>]*>/i.test(html)) html = html.replace(/<head[^>]*>/i, (m) => m + inject);
  else if (/<html[^>]*>/i.test(html)) html = html.replace(/<html[^>]*>/i, (m) => `${m}<head>${inject}</head>`);
  else html = `<!doctype html><html><head>${inject}</head><body>${html}</body></html>`;
  return html;
}
