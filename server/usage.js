// Does she use what he built? A count, per day, of what she uses: his tools (each time he uses one for her), the
// app's requests to his server (by path, with ids taken out), and the screens (sheets) she opens in the app. Counts
// only: never what she typed, said or saw.
//
// When a change of his goes in, selfwork.js asks what it added that can be counted (whatToWatch: new tools, new
// routes, new screens, from its diff), and two weeks later how often she used them (usesOf). Something she never
// used is reworked or offered to be taken out; something that cannot be counted (how he moves or talks) is not
// judged this way.
import { dataPath, readJSON, writeJSON, sendJSON, readBody } from './util.js';
import { config } from './config.js';
import { parts } from './clock.js';

const FILE = () => dataPath('usage-counts.json');
const KEEP_DAYS = 60;
let data = null;
let dirty = false;
const load = () => (data ||= readJSON(FILE(), { days: {} }));
const day = (now = Date.now()) => parts(new Date(now), config().timezone).date;
function bump(kind, key, now = Date.now()) {
  key = String(key || '').slice(0, 120);
  if (!key) return;
  const d = load();
  const k = day(now);
  const t = (d.days[k] ||= { tools: {}, routes: {}, sheets: {} });
  t[kind][key] = (t[kind][key] || 0) + 1;
  dirty = true;
}
export function flush() {
  if (!dirty || !data) return;
  const keys = Object.keys(data.days).sort();
  while (keys.length > KEEP_DAYS) delete data.days[keys.shift()];
  writeJSON(FILE(), data);
  dirty = false;
}

export const countTool = (name, now) => bump('tools', name, now);
export const countSheet = (id, now) => /^[A-Za-z][\w-]{1,60}$/.test(String(id || '')) && bump('sheets', id, now);
// A path with its ids taken out: /api/self/wabc123/picture/2 -> /api/self/:id/picture/:id
export const routeKey = (p) =>
  String(p || '')
    .split('?')[0]
    .split('/')
    .map((s) => (/\d/.test(s) || s.length > 24 ? ':id' : s))
    .join('/');
export function countRoute(method, p, now) {
  if (!String(p).startsWith('/api/') || p === '/api/use') return;
  bump('routes', `${method} ${routeKey(p)}`, now);
}

// What a change added that can be counted, from its diff (git diff -U0): tools wired into brain.js (case 'name':),
// routes in the server ('/api/...' or ^\/api\/...), and screens in the app (id="sheetX" or openSheet('sheetX')).
export function whatToWatch(diff) {
  const tools = new Set();
  const routes = new Set();
  const sheets = new Set();
  let file = '';
  for (const line of String(diff || '').split('\n')) {
    const f = /^\+\+\+ b\/(.+)$/.exec(line);
    if (f) {
      file = f[1];
      continue;
    }
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    if (file === 'server/brain.js') for (const m of line.matchAll(/case '([a-z][a-z0-9_]{2,40})':/g)) tools.add(m[1]);
    if (file.startsWith('server/')) {
      for (const m of line.matchAll(/'(\/api\/[a-z0-9_/-]+)'/g)) routes.add(m[1].replace(/\/$/, ''));
      for (const m of line.matchAll(/\^\\\/api((?:\\\/[a-z0-9_-]+)+)/g)) routes.add(`/api${m[1].replace(/\\\//g, '/')}`);
    }
    if (file === 'public/index.html') for (const m of line.matchAll(/id="(sheet[A-Za-z0-9]+)"/g)) sheets.add(m[1]);
    if (file.startsWith('public/js/')) for (const m of line.matchAll(/openSheet\('(sheet[A-Za-z0-9]+)'\)/g)) sheets.add(m[1]);
  }
  return { tools: [...tools].slice(0, 12), routes: [...routes].slice(0, 12), sheets: [...sheets].slice(0, 12) };
}
export const watchable = (w) => !!(w && (w.tools?.length || w.routes?.length || w.sheets?.length));

// How often she used what was watched, since a time: { tools, routes, sheets, total, days (days with any use) }.
export function usesOf(w, since = 0, now = Date.now()) {
  const out = { tools: 0, routes: 0, sheets: 0, total: 0, days: 0 };
  if (!watchable(w)) return out;
  const from = day(since);
  const to = day(now);
  for (const [k, t] of Object.entries(load().days)) {
    if (k < from || k > to) continue;
    let any = 0;
    for (const name of w.tools || []) {
      const n = t.tools[name] || 0;
      out.tools += n;
      any += n;
    }
    for (const [key, n] of Object.entries(t.routes)) {
      const path = key.split(' ')[1] || '';
      if (!(w.routes || []).some((r) => path === r || path.startsWith(`${r}/`))) continue;
      out.routes += n;
      any += n;
    }
    for (const id of w.sheets || []) {
      const n = t.sheets[id] || 0;
      out.sheets += n;
      any += n;
    }
    if (any) out.days++;
  }
  out.total = out.tools + out.routes + out.sheets;
  return out;
}

// The app tells the server which screen she opened (behind her login).
export async function usageRoutes(req, res, url, { isAuthed }) {
  if (url.pathname !== '/api/use') return false;
  if (req.method !== 'POST') return sendJSON(res, 405, { error: 'POST only' }), true;
  if (!isAuthed(req)) return sendJSON(res, 401, { error: 'not logged in' }), true;
  const b = await readBody(req, 1024).catch(() => ({}));
  if (b?.sheet) countSheet(b.sheet);
  return sendJSON(res, 200, { ok: true }), true;
}

let timer = null;
export function initUsage() {
  clearInterval(timer);
  timer = setInterval(flush, 60_000);
  timer.unref?.();
  process.once('beforeExit', flush);
}

export const _test = { reset: () => ((data = null), (dirty = false)), load };
