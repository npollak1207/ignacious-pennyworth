// The test bench the bear uses on its own code. It opens a draft skill in headless Chrome at a phone
// size (Pixel 9: 412x915), runs the tests the bear wrote for it, checks the basics (no errors, nothing
// blank, nothing wider than the screen), takes screenshots the bear then looks at, and runs ability
// tests inside the QuickJS sandbox.
//
// Speed: Chrome stays warm between runs (warmUp() starts it when a build begins), every UI test gets its
// own tab and they run side by side, inline scripts are syntax-checked before Chrome is involved, and a
// run only repeats the half (UI or abilities) whose files changed since the last run.
// Debugging: a failed step comes back with a snapshot of the page's DOM and the console, and every run
// measures contrast, tiny text, unnamed buttons and anything in the host's top-right corner.
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import puppeteer from 'puppeteer-core';
import { runTool, runToolWithDoors, listDefinedTools } from './sandbox.js';
import { log, sleep, clip } from './util.js';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

let browserPromise = null;

// (None inside the sandbox where he checks changes to himself: Chrome cannot start there, and his own looks at
// a test copy of himself happen outside it.)
export function chromePath() {
  if (process.env.BEAR_IN_SANDBOX) return null;
  return CHROME_CANDIDATES.find((p) => fs.existsSync(p)) || null;
}

// The test browser closes itself after a quiet spell (it holds a few hundred MB while open); the next test
// starts it again in about a second.
const IDLE_CLOSE_MS = 15 * 60 * 1000;
let idleTimer = null;
function keepAlive() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    log('test browser closed after a quiet spell');
    closeBrowser().catch(() => {});
  }, IDLE_CLOSE_MS);
  idleTimer.unref?.();
}

async function browser() {
  keepAlive();
  if (browserPromise) {
    const b = await browserPromise.catch(() => null);
    if (b?.connected) return b;
  }
  const executablePath = chromePath();
  if (!executablePath) throw new Error('Chrome was not found. Set CHROME_PATH to a Chrome or Chromium binary.');
  browserPromise = puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--no-first-run', '--no-default-browser-check', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-gpu-sandbox'],
  });
  const b = await browserPromise;
  b.on('disconnected', () => (browserPromise = null));
  return b;
}

export async function closeBrowser() {
  const b = await browserPromise?.catch(() => null);
  browserPromise = null;
  await b?.close().catch(() => {});
}
// Starts Chrome ahead of time so the first test run does not wait for it.
export function warmUp() {
  if (!chromePath()) return;
  browser().catch((e) => log('chrome warm-up failed', e.message));
}

process.on('exit', () => {
  browserPromise?.then((b) => b.process()?.kill('SIGKILL')).catch(() => {});
});

const PHONE = { width: 412, height: 915, deviceScaleFactor: 1, isMobile: true, hasTouch: true };

// Main-thread busy share (%) and frames a second over two seconds with no input, from Chrome's own counters.
async function idleCost(page) {
  const cdp = await page.createCDPSession();
  try {
    await cdp.send('Performance.enable');
    const read = async () => {
      const { metrics } = await cdp.send('Performance.getMetrics');
      const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
      return { task: m.TaskDuration || 0, t: m.Timestamp || 0, frames: await page.evaluate(() => window.__bearFrames || 0) };
    };
    await sleep(300);
    const a = await read();
    await sleep(2000);
    const b = await read();
    const secs = Math.max(0.5, b.t - a.t);
    return { busyPct: Math.round(((b.task - a.task) / secs) * 100), fps: Math.round((b.frames - a.frames) / secs) };
  } finally {
    await cdp.detach().catch(() => {});
  }
}
const DESKTOP = { width: 1280, height: 800, deviceScaleFactor: 1 };
const PARALLEL = 4;

// Inline <script> blocks that would not even parse, with the line number in ui.html.
export function scriptSyntaxErrors(ui) {
  const out = [];
  if (!ui) return out;
  const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(ui))) {
    const attrs = m[1] || '';
    if (/\bsrc\s*=/.test(attrs) || /type\s*=\s*["']?(?!text\/javascript|application\/javascript)[\w/+-]+/i.test(attrs)) continue;
    const startLine = ui.slice(0, m.index + m[0].indexOf('>') + 1).split('\n').length;
    try {
      new vm.Script(m[2], { filename: 'ui.html' });
    } catch (e) {
      if (!(e instanceof SyntaxError) && e?.name !== 'SyntaxError') continue;
      const at = /ui\.html:(\d+)/.exec(String(e.stack || ''));
      const line = at ? startLine + +at[1] - 1 : startLine;
      const text = ui.split('\n')[line - 1] || '';
      out.push(`ui.html line ${line}: ${e.message} (near: ${text.trim().slice(0, 120)})`);
    }
  }
  return out;
}

const hash = (...parts) => crypto.createHash('sha1').update(parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p ?? null))).join('\u0000')).digest('hex');

// Runs in the page: an outline of what is on screen, for debugging a failed step.
function domOutline() {
  const out = [];
  let budget = 3200;
  const walk = (el, depth) => {
    if (budget <= 0 || depth > 9) return;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const vis = cs.display !== 'none' && cs.visibility !== 'hidden' && +cs.opacity > 0.05 && r.width > 0 && r.height > 0;
    if (!vis && !el.id) return;
    const id = el.id ? '#' + el.id : '';
    const cls = el.classList && el.classList.length ? '.' + [...el.classList].slice(0, 3).join('.') : '';
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).filter(Boolean).join(' ').slice(0, 50);
    const extra = [vis ? '' : 'hidden', el.disabled ? 'disabled' : '', el.getAttribute && el.getAttribute('aria-pressed') ? 'pressed=' + el.getAttribute('aria-pressed') : '', el.value && typeof el.value === 'string' ? 'value="' + el.value.slice(0, 30) + '"' : ''].filter(Boolean).join(' ');
    const line = '  '.repeat(depth) + el.tagName.toLowerCase() + id + cls + (own ? ' "' + own + '"' : '') + (extra ? ' [' + extra + ']' : '');
    out.push(line);
    budget -= line.length;
    if (!vis) return;
    for (const c of el.children) if (!/^(SCRIPT|STYLE|svg|SVG|PATH|path)$/.test(c.tagName)) walk(c, depth + 1);
  };
  if (document.body) walk(document.body, 0);
  return out.join('\n');
}

// Runs in the page: contrast, tiny text, unnamed buttons, the host's corner, things off the right edge.
function pageAudit() {
  const num = (s) => (String(s).match(/[\d.]+/g) || []).map(Number);
  const lum = (c) => { const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.backgroundImage && cs.backgroundImage !== 'none') return null; const c = num(cs.backgroundColor); if (c.length >= 3 && (c[3] === undefined || c[3] > 0.6)) return c; } return [255, 255, 255]; };
  const visible = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.1; };
  const low = [];
  let tiny = 0;
  for (const e of document.body.querySelectorAll('*')) {
    if (!visible(e) || /^(SCRIPT|STYLE)$/.test(e.tagName)) continue;
    const text = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(' ').trim();
    if (!text) continue;
    const cs = getComputedStyle(e);
    const size = parseFloat(cs.fontSize);
    if (size < 13) tiny++;
    const bg = bgOf(e);
    const fg = num(cs.color);
    if (!bg || fg.length < 3) continue;
    const a = lum(fg), b = lum(bg);
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const big = size >= 24 || (size >= 18.6 && +cs.fontWeight >= 600);
    if (ratio < (big ? 3 : 4.5)) low.push('"' + text.slice(0, 30) + '" ' + ratio.toFixed(1) + ':1');
  }
  const unnamed = [...document.querySelectorAll('button, [role=button], a[href]')].filter((e) => visible(e) && !(e.innerText || '').trim() && !e.getAttribute('aria-label') && !e.getAttribute('title') && !e.getAttribute('aria-labelledby')).length;
  const corner = [...document.querySelectorAll('button, a, input, select, textarea, [role=button], [onclick]')].filter((e) => { if (!visible(e)) return false; const r = e.getBoundingClientRect(); return r.right > innerWidth - 64 && r.top < 120 && r.bottom > 0; }).map((e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : '')).slice(0, 4);
  const offRight = [...document.body.querySelectorAll('*')].filter((e) => visible(e) && e.getBoundingClientRect().right > innerWidth + 2 && getComputedStyle(e).position !== 'fixed').slice(0, 3).map((e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : ''));
  return { lowContrast: low.slice(0, 6), lowContrastCount: low.length, tinyText: tiny, unnamedButtons: unnamed, corner, offRight };
}

// ---------- where an error happened ----------
// The page Chrome runs is ui.html with the bridge and the kit injected at the top of <head>, so a line number in
// a stack trace is a few hundred lines off. This finds the first frame that lands in the app's own code and
// returns its ui.html line, the function and the lines around it, so a fix can go straight to the cause.
export function locateError(stack, served, ui) {
  if (!stack || !served || !ui) return null;
  const S = served.split('\n');
  const U = ui.split('\n');
  const k = S.length - U.length;
  for (const raw of String(stack).split('\n')) {
    const m = /^\s*at (?:(.*?) \()?(\S*?\/frame\/\S*?):(\d+):(\d+)\)?\s*$/.exec(raw);
    if (!m) continue;
    const L = +m[3];
    const text = S[L - 1];
    if (text == null || !text.trim()) continue;
    let line = null;
    if (U[L - k - 1] === text) line = L - k;
    else if (U[L - 1] === text) line = L;
    else {
      let bd = Infinity;
      U.forEach((u, i) => {
        if (u === text && Math.abs(i + 1 - (L - k)) < bd) {
          bd = Math.abs(i + 1 - (L - k));
          line = i + 1;
        }
      });
    }
    if (!line) continue;
    const from = Math.max(1, line - 3);
    const to = Math.min(U.length, line + 2);
    const excerpt = [];
    for (let i = from; i <= to; i++) excerpt.push(`${i === line ? '>' : ' '}${String(i).padStart(5)} | ${U[i - 1].slice(0, 160)}`);
    const fn = (m[1] || '').replace(/^async /, '');
    return { line, fn: /^(HTML\w*Element|Object|Promise|EventTarget)\.|<anonymous>/.test(fn) ? '' : fn, excerpt: excerpt.join('\n') };
  }
  return null;
}

// Up to four distinct errors with their place in ui.html.
function errorSites(errs, served, ui) {
  const out = [];
  const seen = new Set();
  for (const e of errs) {
    const loc = locateError(e.stack, served, ui);
    const key = `${e.msg}|${loc?.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ msg: clip(e.msg, 240), during: e.during, line: loc?.line || null, fn: loc?.fn || '', excerpt: loc?.excerpt || '' });
    if (out.length >= 4) break;
  }
  return out;
}

// A curious first visit: taps every control once in page order (at most 3 of a kind, so a board of 64 squares
// costs 3 taps), notes any tap that throws, and any plain button whose tap changed nothing at all (no page
// change, no field change, no call to the bear, no scroll).
const CRAWL_SEL = 'button, [role=button], [role=tab], [role=switch], a[href^="#"], summary, label, input[type=checkbox], input[type=radio], [onclick], [data-action]';
async function explore(page, { maxTaps = 24, budgetMs = 6000 } = {}) {
  const thrown = [];
  const dead = [];
  let current = 'opening the app';
  page.on('pageerror', (e) => thrown.push({ during: current, msg: e.message, stack: String(e.stack || '') }));
  const done = [];
  const kinds = {};
  const end = Date.now() + budgetMs;
  const print = () =>
    page.evaluate(() => {
      let h = 5381;
      const str = document.body ? document.body.innerHTML : '';
      for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
      const fields = [...document.querySelectorAll('input, select, textarea')].map((e) => `${e.value}|${e.checked}`).join(',');
      return { sig: `${h}|${str.length}|${fields}|${window.__bearTest ? window.__bearTest.calls.length : 0}|${Math.round(scrollY)}`, canvas: !!document.querySelector('canvas') };
    }).catch(() => null);
  for (let n = 0; n < maxTaps && Date.now() < end; n++) {
    const next = await page
      .evaluate(
        (sel, done, kinds) => {
          for (const e of document.querySelectorAll('[data-bear-crawl]')) e.removeAttribute('data-bear-crawl');
          const vis = (e) => {
            const r = e.getBoundingClientRect();
            const cs = getComputedStyle(e);
            return r.width > 2 && r.height > 2 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05 && cs.pointerEvents !== 'none' && !e.disabled && e.getAttribute('aria-disabled') !== 'true' && !e.closest('[inert], [aria-hidden="true"]');
          };
          for (const e of document.querySelectorAll(sel)) {
            if (!vis(e) || e.closest('label') !== null && e.tagName === 'INPUT') continue;
            const text = (e.getAttribute('aria-label') || e.innerText || e.value || e.title || '').trim().replace(/\s+/g, ' ').slice(0, 36);
            const tag = e.tagName.toLowerCase() + (e.id ? `#${e.id}` : '');
            const sig = `${tag}|${text}|${e.getAttribute('data-action') || ''}`;
            if (done.includes(sig)) continue;
            const kind = `${e.tagName}.${(typeof e.className === 'string' && e.className.trim().split(/\s+/)[0]) || ''}`;
            if ((kinds[kind] || 0) >= 3) continue;
            e.setAttribute('data-bear-crawl', '1');
            // Squares on a board or cards in a hand may rightly do nothing when tapped: only a named control (an id or a
            // data-action) outside a big group of look-alikes is judged.
            const peers = e.parentElement ? [...e.parentElement.children].filter((x) => x.className === e.className).length : 1;
            return { sig, kind, label: text ? `"${text}" (${tag})` : tag, button: e.tagName === 'BUTTON' && !e.closest('form') && !!(e.id || e.dataset.action) && peers < 5 };
          }
          return null;
        },
        CRAWL_SEL,
        done,
        kinds,
      )
      .catch(() => null);
    if (!next) break;
    done.push(next.sig);
    kinds[next.kind] = (kinds[next.kind] || 0) + 1;
    const el = await page.$('[data-bear-crawl]');
    if (!el) continue;
    const before = await print();
    const errs = thrown.length;
    current = `tapping ${next.label}`;
    await el.click({ delay: 10 }).catch(() => {});
    await sleep(160);
    const after = await print();
    if (thrown.length === errs && next.button && before && after && !after.canvas && before.sig === after.sig) dead.push(next.label);
    await el.dispose().catch(() => {});
  }
  return { thrown, dead, taps: done.length };
}

// ---------- static checks on the source ----------
export function staticChecks(files) {
  const problems = [];
  const warn = [];
  const ui = files['ui.html'];
  const tools = files['tools.js'];
  let manifest = null;
  try {
    manifest = JSON.parse(files['manifest.json'] || '');
  } catch (e) {
    problems.push(`manifest.json is not valid JSON: ${e.message}`);
  }
  if (manifest) {
    for (const k of ['name', 'description', 'kind']) if (!manifest[k]) problems.push(`manifest.json is missing "${k}"`);
    if (!manifest.icon && !manifest.emoji) problems.push('manifest.json is missing "icon"');
    if (manifest.kind && !['app', 'ability', 'both'].includes(manifest.kind)) problems.push('manifest.kind must be "app", "ability" or "both"');
    const needsUi = ['app', 'both'].includes(manifest.kind);
    const needsTools = ['ability', 'both'].includes(manifest.kind);
    if (needsUi && !ui) problems.push('kind needs ui.html but there is none');
    if (needsTools && !tools) problems.push('kind needs tools.js but there is none');
    if (needsTools && !(manifest.tools || []).length) problems.push('kind needs at least one entry in manifest.tools');
    for (const t of manifest.tools || []) {
      if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,40}$/.test(t.name || '')) problems.push(`tool name "${t.name}" must be letters, digits or _ (max 41)`);
      if (!t.description) problems.push(`tool "${t.name}" needs a description`);
      if (t.parameters && t.parameters.type !== 'object') problems.push(`tool "${t.name}" parameters must be a JSON schema with type "object"`);
    }
    if (needsUi && !(manifest.tests || []).length) warn.push('No UI tests in manifest.tests; add at least one that taps through the main flow.');
    if (needsTools && !(manifest.toolTests || []).length) warn.push('No ability tests in manifest.toolTests.');
  }
  if (ui) {
    if (/<script[^>]+src=["']?https?:/i.test(ui) || /<link[^>]+href=["']?https?:/i.test(ui)) problems.push('ui.html loads files from the internet; frames have no network, so inline everything');
    if (/\b(localStorage|sessionStorage|indexedDB|document\.cookie)\b/.test(ui)) problems.push('ui.html uses browser storage, which throws in the sandbox; use bear.storage instead');
    if (/\b(fetch\s*\(|XMLHttpRequest|WebSocket\s*\(|EventSource\s*\()/.test(ui)) problems.push('ui.html makes network requests, which are blocked; use bear.ask or an ability instead');
    if (/\beval\s*\(|new Function\s*\(/.test(ui)) problems.push('ui.html uses eval/new Function, which the security policy blocks');
    // window.alert/confirm/prompt are blocked in the frame; bear.ui.confirm / bear.ui.ask (method calls) are fine.
    if (/(?<![.\w$])(?:window\.)?(alert|confirm|prompt)\s*\(/.test(ui.replace(/(?:window\.)(alert|confirm|prompt)/g, ' $1'))) problems.push('ui.html uses alert/confirm/prompt; use bear.ui.confirm / bear.ui.ask instead');
  }
  if (tools && /\b(require|import)\s*\(|\bimport\s+[\w{*]/.test(tools)) problems.push('tools.js cannot import anything; it runs alone in a sandbox');
  if (ui) {
    const cc = codeChecks(ui, { library: (manifest?.library || []).length > 0 });
    problems.push(...cc.problems);
    warn.push(...cc.warn);
  }
  if (tools && UTC_DAY.test(tools)) warn.push('tools.js makes a day key with toISOString(), which is the UTC date (tomorrow after 6 pm in her timezone); build YYYY-MM-DD from ctx.localTime or local getFullYear/getMonth/getDate');
  return { problems, warn, manifest };
}

const UTC_DAY = /toISOString\(\)\s*(?:\.slice\(\s*0\s*,\s*10\s*\)|\.substring\(\s*0\s*,\s*10\s*\)|\.substr\(\s*0\s*,\s*10\s*\)|\.split\(\s*['"]T['"]\s*\)\s*\[\s*0\s*\])/;
const NOT_NAMES = new Set(['if', 'return', 'this', 'event', 'window', 'document', 'bear', 'void', 'typeof', 'new', 'await', 'function', 'alert', 'confirm', 'prompt', 'console', 'setTimeout', 'Math', 'JSON']);

// Mistakes that pass a syntax check but break when she taps something: handlers that call functions which are
// not global, elements looked up by an id nothing creates, ids used twice, day keys in UTC.
export function codeChecks(ui, { library = false } = {}) {
  const problems = [];
  const warn = [];
  const scripts = [...ui.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map((m) => ({ module: /type\s*=\s*["']?module/i.test(m[1] || ''), code: m[2] }));
  const classic = scripts.filter((x) => !x.module).map((x) => x.code).join('\n');
  const modules = scripts.filter((x) => x.module).map((x) => x.code).join('\n');
  const defines = (code, name) => new RegExp(`(?:function\\s*\\*?\\s+${name}\\s*\\(|\\b(?:var|let|const)\\s+${name}\\s*=|(?:^|[;\\s])${name}\\s*=\\s*(?:async\\s+)?(?:function|\\(|[\\w$]+\\s*=>))`, 'm').test(code);
  const onWindow = (name) => new RegExp(`(?:window|globalThis|self)\\s*\\.\\s*${name}\\s*=|(?:window|globalThis)\\s*\\[\\s*['"]${name}['"]\\s*\\]\\s*=|Object\\.assign\\(\\s*window`).test(ui);
  // Inline handlers (onclick="start()") only see global functions.
  const seen = new Set();
  for (const m of ui.matchAll(/\son[a-z]+\s*=\s*["'`]\s*(?:return\s+)?([A-Za-z_$][\w$]*)\s*\(/g)) {
    const name = m[1];
    if (seen.has(name) || NOT_NAMES.has(name)) continue;
    seen.add(name);
    if (defines(classic, name) || onWindow(name)) continue;
    if (defines(modules, name)) problems.push(`An inline handler calls ${name}(), but ${name} is defined inside a <script type="module">, so it is not global and the tap throws ReferenceError; attach the listener with addEventListener in the module instead (or set window.${name} = ${name})`);
    else problems.push(`An inline handler calls ${name}(), which is never defined in ui.html`);
  }
  // Elements looked up by a literal id that nothing in the file creates.
  const ids = new Set([...ui.matchAll(/\bid\s*=\s*["'`]?([\w:.-]+)/g), ...ui.matchAll(/\.id\s*=\s*["'`]([\w:.-]+)/g), ...ui.matchAll(/\bid\s*:\s*["'`]([\w:.-]+)/g), ...ui.matchAll(/setAttribute\(\s*["']id["']\s*,\s*["'`]([\w:.-]+)/g)].map((m) => m[1]));
  // Ids built from a prefix (id="row-${i}", el.id = 'row-' + i) cover every lookup that starts with it.
  const prefixes = [...ui.matchAll(/(?:\bid\s*=\s*|\.id\s*=\s*|\bid\s*:\s*|setAttribute\(\s*["']id["']\s*,\s*)["'`]?([\w:.-]*)(?:\$\{|["'`]\s*\+)/g)].map((m) => m[1]);
  const missing = new Set();
  for (const m of ui.matchAll(/getElementById\(\s*["'`]([\w:.-]+)["'`]\s*\)|querySelector(?:All)?\(\s*["'`]#([\w-]+)["'`]\s*\)|\$\(\s*["'`]#([\w-]+)["'`]\s*\)/g)) {
    const id = m[1] || m[2] || m[3];
    if (!ids.has(id) && !prefixes.some((p) => id.startsWith(p))) missing.add(id);
  }
  if (missing.size) {
    const list = [...missing].slice(0, 6).map((x) => `#${x}`).join(', ');
    const msg = `The code looks up ${list}, but nothing in ui.html has ${missing.size > 1 ? 'those ids' : 'that id'}, so the lookup returns null`;
    (library ? warn : problems).push(library ? `${msg} (unless a library component makes it)` : msg);
  }
  // The same id twice in the markup: getElementById finds only the first.
  const markup = ui.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '');
  const counts = {};
  for (const m of markup.matchAll(/<[a-zA-Z][^>]*?\sid\s*=\s*["']?([\w:.-]+)/g)) counts[m[1]] = (counts[m[1]] || 0) + 1;
  const twice = Object.keys(counts).filter((k) => counts[k] > 1);
  if (twice.length) warn.push(`The same id is used more than once in the markup: ${twice.slice(0, 5).map((x) => `#${x}`).join(', ')} (lookups find only the first)`);
  if (UTC_DAY.test(ui)) problems.push('ui.html makes a day key with toISOString(), which is the UTC date: after 6 pm in her timezone it is already tomorrow; use bear.date.today() / bear.date.key(date)');
  return { problems, warn };
}

async function evalUntil(page, expr, timeout) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await page.evaluate(expr);
      if (last) return { ok: true };
    } catch (e) {
      last = e.message;
      if (/SyntaxError/.test(last)) return { ok: false, detail: clip(last, 200) };
    }
    await sleep(100);
  }
  return { ok: false, detail: `still ${JSON.stringify(last)?.slice(0, 120)} after ${timeout} ms` };
}

async function runStep(page, step) {
  const T = 3000;
  if (step.tap || step.click) {
    const sel = step.tap || step.click;
    const el = await page.waitForSelector(sel, { visible: true, timeout: T }).catch(() => null);
    if (!el) return { ok: false, detail: `could not find a visible ${sel}` };
    await el.click({ delay: 20 });
    await sleep(60);
    return { ok: true };
  }
  if (step.type) {
    const [sel, text] = Array.isArray(step.type) ? step.type : [step.type.selector, step.type.text];
    const el = await page.waitForSelector(sel, { visible: true, timeout: T }).catch(() => null);
    if (!el) return { ok: false, detail: `could not find a visible ${sel}` };
    await el.click({ count: 3 }).catch(() => {});
    await el.type(String(text ?? ''), { delay: 5 });
    return { ok: true };
  }
  if (step.press) {
    await page.keyboard.press(step.press);
    return { ok: true };
  }
  if (step.wait) {
    await sleep(Math.min(5000, +step.wait || 0));
    return { ok: true };
  }
  if (step.expectText) {
    const t = String(step.expectText);
    return evalUntil(page, `document.body && document.body.innerText.toLowerCase().includes(${JSON.stringify(t.toLowerCase())})`, T);
  }
  if (step.expectVisible) {
    const el = await page.waitForSelector(step.expectVisible, { visible: true, timeout: T }).catch(() => null);
    return el ? { ok: true } : { ok: false, detail: `${step.expectVisible} never became visible` };
  }
  if (step.expectHidden) {
    const ok = await page.waitForSelector(step.expectHidden, { hidden: true, timeout: T }).then(() => true).catch(() => false);
    return ok ? { ok: true } : { ok: false, detail: `${step.expectHidden} stayed visible` };
  }
  if (step.check) {
    return evalUntil(page, `(() => { return (${step.check}); })()`, T);
  }
  if (step.expectSaid) {
    return evalUntil(page, `window.__bearTest && window.__bearTest.calls.some(c => c.method === 'say' && String(c.args[0]).toLowerCase().includes(${JSON.stringify(String(step.expectSaid).toLowerCase())}))`, T);
  }
  return { ok: false, detail: `unknown step ${JSON.stringify(step).slice(0, 80)}` };
}

// Runs the whole bench. `prev` is the previous report of this build: an unchanged half is not rerun.
// `desktop` adds a 1280x800 screenshot (for the visual critique). `resolveDoors(kind, args)` answers
// ctx.fetch / ctx.call during ability tests.
export async function testSkill({ frameUrl, files, prev = null, desktop = false, resolveDoors = null }) {
  const started = Date.now();
  const report = { pass: false, problems: [], warnings: [], tests: [], toolTests: [], console: [], shots: {}, bridgeCalls: [], ms: 0, reused: [] };
  const { problems, warn, manifest } = staticChecks(files);
  report.problems.push(...problems);
  report.warnings.push(...warn);
  const syntax = scriptSyntaxErrors(files['ui.html']);
  for (const e of syntax) report.problems.push(`A script in ui.html does not parse: ${e}`);
  report.hashes = {
    tools: hash(files['tools.js'], manifest?.tools, manifest?.toolTests),
    ui: hash(files['ui.html'], manifest?.tests, frameUrl && frameUrl.replace(/[?&]t=[^&]+/, '')),
  };

  // Ability tests run in the QuickJS sandbox.
  if (manifest && files['tools.js'] && (['ability', 'both'].includes(manifest.kind) || (manifest.tools || []).length)) {
    if (prev && prev.hashes?.tools === report.hashes.tools && prev.toolTests) {
      report.toolTests = prev.toolTests;
      report.toolProblems = prev.toolProblems || [];
      report.problems.push(...report.toolProblems);
      report.reused.push('abilities');
    } else {
      const before = report.problems.length;
      const defined = await listDefinedTools(files['tools.js']);
      if (!defined.ok) report.problems.push(`tools.js does not run: ${defined.error}`);
      else {
        for (const t of manifest.tools || []) if (!defined.names.includes(t.name)) report.problems.push(`manifest declares tool "${t.name}" but tools.js does not define tools.${t.name}`);
        const runs = (manifest.toolTests || []).slice(0, 12).map(async (tt) => {
          const ctx = { now: new Date().toISOString(), timezone: 'America/Chicago', localTime: new Date().toLocaleString('en-US'), user: { name: 'Tester' }, storage: tt.storage || {} };
          const r = await runToolWithDoors(files['tools.js'], tt.tool, tt.input || {}, ctx, { resolve: resolveDoors });
          let ok = r.ok;
          let detail = r.ok ? clip(JSON.stringify(r.result), 300) : r.error;
          if (ok && tt.expect !== undefined) {
            const want = String(tt.expect).toLowerCase();
            if (!JSON.stringify(r.result).toLowerCase().includes(want)) {
              ok = false;
              detail = `result ${clip(JSON.stringify(r.result), 240)} does not contain ${JSON.stringify(tt.expect)}`;
            }
          }
          return { tool: tt.tool, input: tt.input, ok, detail };
        });
        // The summary line he reads at the start of a conversation: one short plain line, also with nothing saved.
        if ((manifest.tools || []).some((t) => t.name === 'summary') && defined.names.includes('summary')) runs.push(...checkSummary(files['tools.js'], manifest));
        report.toolTests = await Promise.all(runs);
      }
      report.toolProblems = report.problems.slice(before);
    }
  }

  // UI tests in headless Chrome: one tab per test, side by side.
  const wantsUi = manifest && files['ui.html'] && ['app', 'both'].includes(manifest.kind) && frameUrl;
  if (wantsUi && syntax.length) {
    report.tests.push({ name: 'page scripts parse', ok: false, steps: 0, detail: syntax[0] });
  } else if (wantsUi && prev && prev.hashes?.ui === report.hashes.ui && prev.uiResult && !desktop === !prev.uiResult.desktop) {
    Object.assign(report, { tests: prev.uiResult.tests, console: prev.uiResult.console, layout: prev.uiResult.layout, audit: prev.uiResult.audit, dom: prev.uiResult.dom, errorSites: prev.uiResult.errorSites || [], explore: prev.uiResult.explore || null, idle: prev.uiResult.idle || null });
    report.shots = prev.uiResult.shots || {};
    report.problems.push(...(prev.uiResult.problems || []));
    report.warnings.push(...(prev.uiResult.warnings || []));
    report.reused.push('ui');
  } else if (wantsUi) {
    const uiProblems = [];
    const uiWarnings = [];
    const stacks = [];
    // The page exactly as Chrome gets it, to turn stack-trace lines back into ui.html lines.
    const servedP = fetch(frameUrl, { signal: AbortSignal.timeout(5000) })
      .then((r) => (r.ok ? r.text() : null))
      .catch(() => null);
    let ctx;
    try {
      const b = await browser();
      ctx = await b.createBrowserContext();
      const tests = (manifest.tests || []).slice(0, 8);
      const runs = tests.length ? tests : [{ name: 'opens', steps: [] }];
      const results = new Array(runs.length);
      const one = async (i) => {
        const test = runs[i];
        const page = await ctx.newPage();
        await page.setViewport(PHONE);
        const errors = [];
        page.on('console', (m) => {
          const type = m.type();
          if (type === 'error' || type === 'warn' || type === 'warning') errors.push(`${type}: ${clip(m.text(), 300)}`);
        });
        page.on('pageerror', (e) => errors.push(`uncaught: ${clip(e.message, 300)}${e.stack ? ` @ ${clip(String(e.stack).split('\n').slice(1, 3).join(' ').trim(), 160)}` : ''}`));
        const result = { name: clip(test.name || `test ${i + 1}`, 80), ok: true, steps: 0, detail: '' };
        page.on('pageerror', (e) => stacks.push({ during: `test "${result.name}"`, msg: e.message, stack: String(e.stack || '') }));
        try {
          // A test may start with saved data ("storage": {...}), e.g. data shaped like an older version's.
          if (test.storage && typeof test.storage === 'object') await seedStorage(page, test.storage);
          await page.goto(frameUrl, { waitUntil: 'load', timeout: 10000 });
          await sleep(500);
          if (i === 0) {
            const m = await page.evaluate(() => {
              const els = [...document.body.querySelectorAll('*')].filter((e) => {
                const r = e.getBoundingClientRect();
                const s = getComputedStyle(e);
                return r.width > 4 && r.height > 4 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.05;
              });
              const text = (document.body.innerText || '').trim().length;
              const overflow = document.documentElement.scrollWidth - innerWidth;
              const small = [...document.querySelectorAll('button, [role=button], a, input, select')].filter((e) => {
                const r = e.getBoundingClientRect();
                return r.width > 0 && (r.width < 32 || r.height < 32);
              }).length;
              return { visible: els.length, text, overflow, canvas: !!document.querySelector('canvas'), smallTargets: small };
            });
            report.layout = m;
            if (m.visible < 2 && !m.canvas) uiProblems.push('The page looks blank on load');
            if (m.overflow > 4) uiProblems.push(`The page is ${m.overflow}px wider than a 412px phone screen (horizontal scrolling)`);
            if (m.smallTargets) uiWarnings.push(`${m.smallTargets} buttons/inputs are smaller than 32px; make tap targets at least 44px`);
            const audit = await page.evaluate(pageAudit).catch(() => null);
            if (audit) {
              report.audit = audit;
              if (audit.corner.length) uiWarnings.push(`Controls sit under the host's close and talk buttons (top-right 64x120): ${audit.corner.join(', ')}; move them`);
              if (audit.lowContrastCount) uiWarnings.push(`${audit.lowContrastCount} text elements have low contrast, e.g. ${audit.lowContrast.slice(0, 3).join('; ')}`);
              if (audit.tinyText > 2) uiWarnings.push(`${audit.tinyText} text elements are smaller than 13px`);
              if (audit.unnamedButtons) uiWarnings.push(`${audit.unnamedButtons} icon buttons have no aria-label`);
            }
            report.shots.start = await page.screenshot({ type: 'png', encoding: 'base64' });
            // How hard the app works while nobody touches it (an always-running animation or timer warms her
            // computer and drains her phone): main-thread busy time and frames drawn over two quiet seconds.
            const idle = await idleCost(page).catch(() => null);
            if (idle) {
              report.idle = idle;
              const what = `${idle.busyPct}% of the processor and ${idle.fps} frames a second`;
              const fix = 'animate only while something is actually moving (stop the loop when it settles and start it again on input), and avoid timers that run every few milliseconds';
              if (idle.busyPct >= 50) uiProblems.push(`While nobody touches it, the app keeps ${what} busy: ${fix}`);
              else if (idle.busyPct >= 18) uiWarnings.push(`While idle the app still uses ${what}; ${fix}`);
            }
          }
          for (const step of test.steps || []) {
            const r = await runStep(page, step);
            result.steps++;
            if (!r.ok) {
              result.ok = false;
              result.detail = `step ${result.steps} ${clip(JSON.stringify(step), 120)}: ${r.detail}`;
              break;
            }
          }
          await sleep(200);
          if (!result.ok && !report.dom) report.dom = { test: result.name, outline: await page.evaluate(domOutline).catch(() => '') };
          if (!result.ok || i === runs.length - 1) result.shot = await page.screenshot({ type: 'png', encoding: 'base64' });
          const calls = await page.evaluate(() => (window.__bearTest ? window.__bearTest.calls.slice(-20) : [])).catch(() => []);
          report.bridgeCalls.push(...calls.map((c) => `${c.method}(${clip(JSON.stringify(c.args), 100)})`));
        } catch (e) {
          result.ok = false;
          result.detail = clip(e.message, 300);
        }
        const real = errors.filter((e) => !/favicon|DevTools/.test(e));
        if (real.length) {
          result.console = real.slice(0, 10).map((e) => `[${result.name}] ${e}`);
          if (real.some((e) => e.startsWith('uncaught') || e.startsWith('error'))) {
            result.ok = false;
            result.detail ||= `errors in the console: ${clip(real[0], 200)}`;
          }
        }
        results[i] = result;
        await page.close().catch(() => {});
      };
      const queue = runs.map((_, i) => i);
      const workers = Array.from({ length: Math.min(PARALLEL, runs.length) }, async () => {
        while (queue.length) await one(queue.shift());
      });
      const desk = desktop
        ? (async () => {
            const page = await ctx.newPage();
            await page.setViewport(DESKTOP);
            await page.goto(frameUrl, { waitUntil: 'load', timeout: 10000 }).catch(() => {});
            await sleep(600);
            report.shots.desktop = await page.screenshot({ type: 'png', encoding: 'base64' }).catch(() => null);
            await page.close().catch(() => {});
          })()
        : null;
      // Alongside the tests: tap everything once, the way she might on a first visit.
      const crawl = (async () => {
        const page = await ctx.newPage();
        await page.setViewport(PHONE);
        try {
          await page.goto(frameUrl, { waitUntil: 'load', timeout: 10000 });
          await sleep(400);
          return await explore(page);
        } catch {
          return null;
        } finally {
          await page.close().catch(() => {});
        }
      })();
      await Promise.all([...workers, desk]);
      const ex = await crawl;
      const served = await servedP;
      if (ex) {
        report.explore = { taps: ex.taps, threw: ex.thrown.length, dead: ex.dead };
        const seenMsg = new Set();
        for (const t of ex.thrown) {
          if (seenMsg.has(t.msg) || seenMsg.size >= 3) continue;
          seenMsg.add(t.msg);
          const loc = locateError(t.stack, served, files['ui.html']);
          uiProblems.push(`${t.during[0].toUpperCase()}${t.during.slice(1)} threw ${clip(t.msg, 200)}${loc ? ` (ui.html line ${loc.line}${loc.fn ? `, in ${loc.fn}` : ''})` : ''}; no UI test covers it, so fix the code (and add a test for that tap if it is a main flow)`);
          stacks.push(t);
        }
        if (ex.dead.length && ex.dead.length <= 4) uiWarnings.push(`Tapping ${ex.dead.join(', ')} changed nothing on the page and called nothing (dead ${ex.dead.length > 1 ? 'buttons' : 'button'}?); wire ${ex.dead.length > 1 ? 'them' : 'it'} up or remove ${ex.dead.length > 1 ? 'them' : 'it'}`);
      }
      report.errorSites = errorSites(stacks, served, files['ui.html']);
      for (const r of results) {
        if (r.console) report.console.push(...r.console);
        if (r.shot) report.shots.end = r.shot; // last failing (or last) test's end state
        delete r.shot;
        delete r.console;
        report.tests.push(r);
      }
      const firstBad = results.findIndex((r) => !r.ok);
      if (firstBad >= 0) report.failedShotOf = results[firstBad].name;
    } catch (e) {
      uiProblems.push(`The test bench failed: ${clip(e.message, 300)}`);
    } finally {
      await ctx?.close().catch(() => {});
    }
    report.problems.push(...uiProblems);
    report.warnings.push(...uiWarnings);
    report.uiResult = { tests: report.tests, console: report.console, layout: report.layout, audit: report.audit, dom: report.dom, shots: report.shots, problems: uiProblems, warnings: uiWarnings, desktop, errorSites: report.errorSites || [], explore: report.explore || null, idle: report.idle || null };
  }

  report.bridgeCalls = [...new Set(report.bridgeCalls)].slice(0, 20);
  report.pass = report.problems.length === 0 && report.tests.every((t) => t.ok) && report.toolTests.every((t) => t.ok);
  report.ms = Date.now() - started;
  return report;
}

// The test-mode bridge starts its in-memory storage from window.__bearSeed (test frames only).
async function seedStorage(page, storage) {
  await page.evaluateOnNewDocument((s) => {
    window.__bearSeed = s;
  }, storage);
}

function watchErrors(page, errors) {
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`error: ${clip(m.text(), 300)}`);
  });
  page.on('pageerror', (e) => errors.push(`uncaught: ${clip(e.message, 300)}`));
}

// Opens a version with some saved data and reports what happened, for the data-safety check (datasafe.js):
// errors, a blank page, which of `values` are on screen (visible) or anywhere in the page (present, including
// form fields), and the storage as the page left it (a migration). Nothing here leaves this computer.
export async function probeWithData({ frameUrl, storage, values = [], waitMs = 900 }) {
  const b = await browser();
  const ctx = await b.createBrowserContext();
  try {
    const page = await ctx.newPage();
    await page.setViewport(PHONE);
    const errors = [];
    watchErrors(page, errors);
    await seedStorage(page, storage || {});
    await page.goto(frameUrl, { waitUntil: 'load', timeout: 10000 });
    await sleep(waitMs);
    const r = await page.evaluate((values) => {
      const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
      const inner = norm(document.body ? document.body.innerText : '');
      const all = norm(document.body ? document.body.textContent : '') + ' ' + [...document.querySelectorAll('input, textarea, select')].map((e) => norm(e.value)).join(' ');
      const has = (hay, v) => { const n = norm(v); return !!n && (hay.includes(n) || (n.length > 18 && hay.includes(n.slice(0, 14)))); };
      const els = [...document.body.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4 && getComputedStyle(e).visibility !== 'hidden'; }).length;
      const t = window.__bearTest;
      return {
        visible: values.map((v) => has(inner, v)),
        present: values.map((v) => has(all, v)),
        blank: els < 2 && !document.querySelector('canvas'),
        storage: t ? JSON.parse(JSON.stringify(t.mem)) : null,
        writes: t ? t.calls.filter((c) => c.method === 'storage.set' || c.method === 'storage.remove').length : 0,
      };
    }, values);
    return { ...r, errors: errors.filter((e) => !/favicon|DevTools/.test(e)) };
  } finally {
    await ctx.close().catch(() => {});
  }
}

// Runs in the page: what the AI tester sees. Every control gets a number (data-tref) it can act on; headings
// and short texts give context. Returns { outline, controls, sig } (sig changes when the screen changes).
function agentView() {
  for (const e of document.querySelectorAll('[data-tref]')) e.removeAttribute('data-tref');
  const SEL = 'button, a[href], input, select, textarea, summary, label[for], [role=button], [role=tab], [role=checkbox], [role=switch], [role=link], [role=menuitem], [role=option], [onclick], [tabindex]:not([tabindex="-1"]), [data-action]';
  const vis = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05; };
  const lines = [];
  let n = 0;
  let budget = 3800;
  const own = (el) => [...el.childNodes].filter((x) => x.nodeType === 3).map((x) => x.textContent.trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, 70);
  const walk = (el, depth) => {
    if (budget <= 0 || depth > 12) return;
    if (/^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/.test(el.tagName)) return;
    if (!vis(el)) return;
    const tag = el.tagName.toLowerCase();
    const pointer = getComputedStyle(el).cursor === 'pointer' && !(el.parentElement && getComputedStyle(el.parentElement).cursor === 'pointer');
    const isCtl = el.matches(SEL) || (pointer && !/^(svg|path|html|body)$/.test(tag));
    let line = '';
    if (isCtl) {
      n++;
      el.setAttribute('data-tref', String(n));
      const r = el.getBoundingClientRect();
      const label = (el.getAttribute('aria-label') || (el.innerText || '').replace(/\s+/g, ' ').trim() || el.getAttribute('placeholder') || el.getAttribute('title') || '').slice(0, 60);
      const bits = [];
      if (el.type && /^(INPUT|BUTTON)$/.test(el.tagName)) bits.push(`type=${el.type}`);
      if (el.disabled) bits.push('disabled');
      if (el.checked) bits.push('checked');
      for (const a of ['aria-pressed', 'aria-selected', 'aria-checked', 'aria-expanded']) if (el.getAttribute(a)) bits.push(`${a.slice(5)}=${el.getAttribute(a)}`);
      if (/^(INPUT|TEXTAREA)$/.test(el.tagName) && el.value) bits.push(`value="${String(el.value).slice(0, 40)}"`);
      if (el.tagName === 'SELECT') bits.push(`options: ${[...el.options].map((o) => o.text).slice(0, 8).join(' | ')}`);
      if (r.top > innerHeight) bits.push('below');
      line = `[${n}] ${tag}${el.id ? '#' + el.id : ''}${label ? ` "${label}"` : ''}${bits.length ? ` (${bits.join(', ')})` : ''}`;
    } else {
      const t = own(el);
      if (t && (t.length > 1 || /^H\d$/.test(el.tagName))) line = `${tag} "${t}"`;
      else if (el.getAttribute('role') === 'dialog' || el.classList.contains('bk-sheet')) line = `${tag} (dialog)`;
      else if (tag === 'canvas') line = 'canvas (a drawing area)';
    }
    if (line) {
      const s = '  '.repeat(Math.min(depth, 6)) + line;
      lines.push(s);
      budget -= s.length;
    }
    if (isCtl && !/^(LABEL|FORM|DETAILS)$/.test(el.tagName)) return;
    for (const c of el.children) walk(c, line ? depth + 1 : depth);
  };
  if (document.body) walk(document.body, 0);
  const text = document.body ? document.body.innerText : '';
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return { outline: lines.join('\n'), controls: n, sig: `${h}:${document.querySelectorAll('*').length}:${[...document.querySelectorAll('input,textarea')].map((e) => e.value).join('|').length}` };
}

// A phone-sized tab the AI tester drives (tester.js): observe() the screen, act() on it. Synthetic data only.
// A skill's "summary" ability (read by situation.js at the start of a conversation) run with nothing saved and
// with its tests' saved data: it must return one plain line under 160 characters and never reach out.
export function checkSummary(code, manifest) {
  const stores = [{}, ...(manifest.toolTests || []).filter((tt) => tt.tool === 'summary' && tt.storage && typeof tt.storage === 'object' && Object.keys(tt.storage).length).map((tt) => tt.storage).slice(0, 2)];
  return stores.map(async (storage) => {
    const ctx = { now: new Date().toISOString(), timezone: 'America/Chicago', localTime: new Date().toLocaleString('en-US'), user: { name: 'Tester' }, storage: JSON.parse(JSON.stringify(storage)) };
    const r = await runToolWithDoors(code, 'summary', {}, ctx, { resolve: async () => ({ ok: false, error: 'summary must not use the internet or other skills' }) });
    const line = r.ok ? (typeof r.result === 'string' ? r.result : (r.result?.text ?? r.result?.summary)) : null;
    const what = Object.keys(storage).length ? 'with saved data' : 'with nothing saved';
    const bad = !r.ok ? `summary failed ${what}: ${r.error}` : typeof line !== 'string' ? `summary ${what} must return { text: "..." }, got ${clip(JSON.stringify(r.result), 120)}` : line.length > 200 || /\n/.test(line.trim()) ? `summary ${what} must be one line under 160 characters (got ${line.length})` : '';
    return { tool: 'summary', input: {}, ok: !bad, detail: bad || clip(line, 200), check: 'summary' };
  });
}

const PICKER_TYPES = /^(date|time|datetime-local|month|week|color|range)$/;

// Runs in the page: turns what the tester asked for ("March 14", "7:30 pm", "2026-05-02") into the value
// format the field takes, sets it and fires input/change. Returns the value set, or '' if it would not take.
function setPicker(e, want) {
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseDay = (t) => {
    const iso = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
    if (iso) return `${iso[1]}-${pad(iso[2])}-${pad(iso[3])}`;
    const d = new Date(t.replace(/(\d+)(st|nd|rd|th)\b/g, '$1'));
    if (!isNaN(d)) {
      if (!/\d{4}/.test(t)) d.setFullYear(new Date().getFullYear());
      return ymd(d);
    }
    return /tomorrow/i.test(t) ? ymd(new Date(Date.now() + 864e5)) : ymd(new Date());
  };
  const parseTime = (t) => {
    const m = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(t);
    if (!m) return '09:00';
    let h = +m[1] % 24;
    if (m[3] && /pm/i.test(m[3]) && h < 12) h += 12;
    if (m[3] && /am/i.test(m[3]) && h === 12) h = 0;
    return `${pad(h)}:${pad(+(m[2] || 0) % 60)}`;
  };
  const t = String(want || '').trim();
  let v = '';
  if (e.type === 'date') v = parseDay(t);
  else if (e.type === 'time') v = parseTime(t);
  else if (e.type === 'datetime-local') v = `${parseDay(t)}T${/\d{1,2}(:\d{2})?\s*(am|pm)|\d{1,2}:\d{2}/i.test(t) ? parseTime(t.replace(/\d{4}-\d{1,2}-\d{1,2}/, '')) : '09:00'}`;
  else if (e.type === 'month') v = parseDay(t).slice(0, 7);
  else if (e.type === 'week') v = /^\d{4}-W\d{2}$/.test(t) ? t : '';
  else if (e.type === 'color') v = /^#[0-9a-f]{6}$/i.test(t) ? t.toLowerCase() : '';
  else if (e.type === 'range') {
    const n = parseFloat(t);
    if (!isNaN(n)) v = String(Math.min(+(e.max || 100), Math.max(+(e.min || 0), n)));
  }
  if (!v) return '';
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  e.focus();
  setter.call(e, v);
  e.dispatchEvent(new Event('input', { bubbles: true }));
  e.dispatchEvent(new Event('change', { bubbles: true }));
  return e.value || '';
}

export async function openDriver({ frameUrl, storage = null, viewport = PHONE }) {
  const b = await browser();
  const ctx = await b.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport(viewport);
  const errors = [];
  watchErrors(page, errors);
  if (storage) await seedStorage(page, storage);
  await page.goto(frameUrl, { waitUntil: 'load', timeout: 10000 });
  await sleep(450);
  let lastSig = '';
  const calls = () => page.evaluate(() => (window.__bearTest ? window.__bearTest.calls.length : 0)).catch(() => 0);
  return {
    async observe() {
      const v = await page.evaluate(agentView);
      lastSig = v.sig;
      return v;
    },
    async act(a) {
      const before = lastSig || (await page.evaluate(agentView)).sig;
      const c0 = await calls();
      let r = { ok: true, detail: '' };
      try {
        const el = a.ref != null ? await page.$(`[data-tref="${+a.ref}"]`) : null;
        if (a.do === 'tap') {
          if (!el) return { ok: false, detail: `there is no control [${a.ref}] on the screen any more` };
          await el.click({ delay: 20 });
        } else if (a.do === 'type') {
          if (!el) return { ok: false, detail: `there is no field [${a.ref}] on the screen any more` };
          const tag = await el.evaluate((e) => e.tagName);
          if (tag === 'SELECT') {
            const ok = await el.evaluate((e, want) => { const o = [...e.options].find((x) => x.text.toLowerCase().includes(String(want).toLowerCase()) || x.value === want); if (!o) return false; e.value = o.value; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return true; }, String(a.text || ''));
            if (!ok) r = { ok: false, detail: `no option like "${clip(a.text, 40)}"` };
          } else if (await el.evaluate((e, re) => e.tagName === 'INPUT' && new RegExp(re).test(e.type), PICKER_TYPES.source).catch(() => false)) {
            // Date, time, colour and slider fields take a picked value, not keystrokes, just as her phone's picker does.
            const set = await el.evaluate(setPicker, String(a.text ?? ''));
            r = set ? { ok: true, detail: `set to ${set}` } : { ok: false, detail: `could not set "${clip(a.text, 40)}" in that field` };
          } else {
            await el.click({ count: 3 }).catch(() => {});
            await el.type(String(a.text ?? '').slice(0, 160), { delay: 3 });
          }
        } else if (a.do === 'press') {
          await page.keyboard.press(/^(Enter|Escape|Tab|Backspace|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Space)$/.test(a.key) ? a.key : 'Enter');
        } else if (a.do === 'scroll') {
          await page.evaluate((up) => scrollBy(0, (up ? -1 : 1) * innerHeight * 0.7), a.dir === 'up');
        } else if (a.do === 'wait') {
          await sleep(900);
        } else return { ok: false, detail: `unknown action ${clip(JSON.stringify(a), 60)}` };
      } catch (e) {
        return { ok: false, detail: clip(e.message, 160) };
      }
      await sleep(320);
      const after = await page.evaluate(agentView).catch(() => ({ sig: before }));
      lastSig = after.sig;
      r.changed = after.sig !== before || (await calls()) !== c0;
      return r;
    },
    errors: () => errors.splice(0).filter((e) => !/favicon|DevTools/.test(e)),
    shot: () => page.screenshot({ type: 'png', encoding: 'base64' }).catch(() => null),
    close: () => ctx.close().catch(() => {}),
  };
}

// Runs a library component's own tests (library.js): the component on a bare kit page, steps as in UI tests.
export async function testComponentPage({ html, tests }) {
  const b = await browser();
  const ctx = await b.createBrowserContext();
  const out = [];
  try {
    for (const t of (tests || []).slice(0, 6)) {
      const page = await ctx.newPage();
      await page.setViewport(PHONE);
      const errors = [];
      watchErrors(page, errors);
      const r = { name: clip(t.name || 'test', 80), ok: true, detail: '' };
      try {
        await page.setContent(html(t), { waitUntil: 'load', timeout: 10000 });
        await sleep(200);
        let i = 0;
        for (const step of t.steps || []) {
          i++;
          const s = await runStep(page, step);
          if (!s.ok) {
            r.ok = false;
            r.detail = `step ${i} ${clip(JSON.stringify(step), 100)}: ${s.detail}`;
            break;
          }
        }
      } catch (e) {
        r.ok = false;
        r.detail = clip(e.message, 200);
      }
      const real = errors.filter((e) => !/favicon|DevTools/.test(e));
      if (real.length && r.ok) {
        r.ok = false;
        r.detail = `errors in the console: ${clip(real[0], 200)}`;
      }
      out.push(r);
      await page.close().catch(() => {});
    }
  } finally {
    await ctx.close().catch(() => {});
  }
  return { pass: out.length > 0 && out.every((x) => x.ok), tests: out };
}

// Shrinks a generated picture to a small WebP using Chrome's canvas (no image library needed).
export async function shrinkImage(base64, mime, max = 512) {
  const b = await browser();
  const ctx = await b.createBrowserContext();
  try {
    const page = await ctx.newPage();
    const out = await page.evaluate(
      async (src, max) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * s);
        c.height = Math.round(img.naturalHeight * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        return c.toDataURL('image/webp', 0.86);
      },
      `data:${mime};base64,${base64}`,
      max,
    );
    return Buffer.from(out.split(',')[1], 'base64');
  } finally {
    await ctx.close().catch(() => {});
  }
}

// Renders any URL to a PNG (used for app icons and screenshots).
export async function screenshotUrl(url, viewport = PHONE, waitMs = 600) {
  const b = await browser();
  const ctx = await b.createBrowserContext();
  try {
    const page = await ctx.newPage();
    await page.setViewport(viewport);
    await page.goto(url, { waitUntil: 'load', timeout: 15000 });
    await sleep(waitMs);
    return await page.screenshot({ type: 'png', omitBackground: true });
  } catch (e) {
    log('screenshot failed', e.message);
    throw e;
  } finally {
    await ctx.close().catch(() => {});
  }
}

// Renders a page and returns a PNG. `setup(page)` can drive the page first (e.g. dress the bear).
// A PDF of a page (documents he makes, docs.js). Nothing outside the page itself is loaded.
export async function renderPdf(html) {
  const b = await browser();
  const ctx = await b.createBrowserContext();
  try {
    const page = await ctx.newPage();
    await page.setRequestInterception(true);
    page.on('request', (r) => (/^(data:|about:)/.test(r.url()) ? r.continue() : r.abort()));
    await page.setContent(html, { waitUntil: 'load', timeout: 15000 });
    return Buffer.from(await page.pdf({ format: 'A4', printBackground: true, margin: { top: '22mm', bottom: '22mm', left: '20mm', right: '20mm' }, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: '<div style="width:100%;text-align:center;font:9px Georgia,serif;color:#998"><span class="pageNumber"></span></div>' }));
  } finally {
    await ctx.close().catch(() => {});
  }
}

export async function renderPage({ url, html, viewport = { width: 420, height: 510, deviceScaleFactor: 1 }, setup, waitMs = 300, transparent = false }) {
  const b = await browser();
  const ctx = await b.createBrowserContext();
  try {
    const page = await ctx.newPage();
    await page.setViewport(viewport);
    // Design previews never need the network beyond the bear's own server.
    await page.setRequestInterception(true);
    page.on('request', (r) => (/^(data:|about:|http:\/\/127\.0\.0\.1[:/])/.test(r.url()) ? r.continue() : r.abort()));
    if (url) await page.goto(url, { waitUntil: 'load', timeout: 15000 });
    else await page.setContent(html, { waitUntil: 'load', timeout: 15000 });
    if (setup) await setup(page);
    await sleep(waitMs);
    return await page.screenshot({ type: 'png', omitBackground: transparent });
  } finally {
    await ctx.close().catch(() => {});
  }
}
