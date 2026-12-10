#!/usr/bin/env node
// Builds the public showcase site for Ignacious Pennyworth III into site/ (wiped and rewritten every run).
//
//   node scripts/export-site.mjs [--her NAME]        (run from the repo root; NAME defaults to "Sam")
//
// What it makes: one static page (site/index.html + assets) with the live SVG bear, a replay of a real build
// (data/builds/bvrdt9eei.json), the app that build produced running in a sandboxed frame, and an explainer.
// It works from any static host and straight from file:// (classic scripts only, no fetch, no CDNs).
//
// Privacy: her real name is replaced everywhere (text, code, build log, the exported app) with NAME, and the
// old name "Brumm" with "Ignacious". Nothing is read from .env, data/secret, data/memory or data/usage.json,
// and the stored test screenshots (which show her name) are never copied: the app is re-rendered in headless
// Chrome instead. The last step scans site/ and fails the export if anything private slipped through.
// No network calls and no paid APIs.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SKILL = 'honey-countdown';
const VERSION = 1;
const BUILD = 'bvrdt9eei';
// Names that must never appear in the public page: her name from data/config.json (read below, never copied)
// plus any extra ones in BEAR_PRIVATE_NAMES (comma-separated).
const PRIVATE_NAMES = (process.env.BEAR_PRIVATE_NAMES || '').split(',').map((s) => s.trim()).filter(Boolean);

// ---------- args ----------
function die(msg) {
  console.error(`export-site: ${msg}`);
  process.exit(1);
}
function parseArgs(argv) {
  const out = { her: 'Sam' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--her') out.her = argv[++i];
    else if (a.startsWith('--her=')) out.her = a.slice(6);
    else if (a === '-h' || a === '--help') {
      console.log('Usage: node scripts/export-site.mjs [--her NAME]');
      process.exit(0);
    } else die(`unknown argument ${a} (usage: node scripts/export-site.mjs [--her NAME])`);
  }
  out.her = String(out.her || '').trim();
  if (!/^[\p{L}][\p{L} .'-]{0,23}$/u.test(out.her)) die("--her must be a short name (letters, spaces, . ' -)");
  return out;
}
const ARGS = parseArgs(process.argv.slice(2));
const HER = ARGS.her;

// ---------- small helpers ----------
const rel = (...p) => path.join(ROOT, ...p);
const read = (p) => fs.readFileSync(rel(p), 'utf8');
const readOpt = (p) => (fs.existsSync(rel(p)) ? read(p) : '');
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
const fmtInt = (n) => Number(n).toLocaleString('en-US');
function write(p, content) {
  const f = path.join(SITE, p);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
  return f;
}

// ---------- facts from the code (never from data/config.json) ----------
const cfgMod = await import(pathToFileURL(rel('server/config.js')).href);
const D = cfgMod.DEFAULTS;
// Her configured name is only used to scrub it; nothing from data/config.json is published.
try {
  const n = String(cfgMod.config().herName || '').trim();
  if (n.length >= 2 && !PRIVATE_NAMES.includes(n)) PRIVATE_NAMES.push(n);
} catch {}
if (PRIVATE_NAMES.some((n) => n.toLowerCase() === HER.toLowerCase())) die('--her must not be her real name');

function scrub(s) {
  let out = String(s);
  for (const n of PRIVATE_NAMES) {
    out = out.replace(new RegExp(`\\b${reEsc(n)}\\b`, 'gi'), (m) => (m === m.toUpperCase() ? HER.toUpperCase() : m === m.toLowerCase() ? HER.toLowerCase() : HER));
  }
  return out.replace(/brumm/gi, (m) => (m === m.toUpperCase() ? 'IGNACIOUS' : m === m.toLowerCase() ? 'ignacious' : 'Ignacious'));
}
const scrubDeep = (v) => JSON.parse(scrub(JSON.stringify(v)));

const num = (src, re) => {
  const m = re.exec(src);
  return m ? +m[1] : null;
};
const builderSrc = readOpt('server/builder.js');
const sandboxSrc = readOpt('server/sandbox.js');
const harnessSrc = readOpt('server/harness.js');
const bearSrc = read('public/js/bear.js');
const FACTS = {
  bearName: D.bearName || 'Ignacious Pennyworth III',
  creator: D.creatorName || 'Nick',
  models: D.models || {},
  budget: D.budget || {},
  maxRounds: num(builderSrc, /const MAX_ROUNDS = (\d+)/),
  maxTestRuns: num(builderSrc, /const MAX_TEST_RUNS = (\d+)/),
  maxImages: num(builderSrc, /const MAX_IMAGES = (\d+)/),
  maxMinutes: num(builderSrc, /const MAX_MINUTES = (\d+)/),
  qjsMs: num(sandboxSrc, /timeoutMs = (\d+)/),
  qjsMb: num(sandboxSrc, /memoryMb = (\d+)/),
  phoneW: num(harnessSrc, /const PHONE = \{ width: (\d+)/),
  phoneH: num(harnessSrc, /const PHONE = \{ width: \d+, height: (\d+)/),
  micHz: num(readOpt('public/js/mic-worklet.js'), /this\.target = (\d+)/),
  playHz: num(readOpt('public/js/audio.js'), /playPCM\(buf, rate = (\d+)\)/),
  embedDims: num(readOpt('server/gemini.js'), /outputDimensionality: (\d+)/),
  moods: (/export const MOODS = \{([\s\S]*?)\n\};/.exec(bearSrc)?.[1].match(/^\s+\w+: \{/gm) || []).length || null,
  actions: (/const ACTION_LEN = \{([^}]*)\}/.exec(bearSrc)?.[1].match(/\w+:/g) || []).length || null,
};
FACTS.bearShort = FACTS.bearName.trim().split(/\s+/)[0];

// ---------- the build record ----------
const raw = JSON.parse(read(`data/builds/${BUILD}.json`));
const dir = `data/skills/${SKILL}/v${VERSION}`;
const manifest = JSON.parse(read(`${dir}/manifest.json`));
const logEv = raw.log || [];
const byType = (t) => logEv.filter((e) => e.type === t);

function tidyThought(text) {
  const t = String(text).trim();
  const m = /^\*\*(.+?)\*\*\s*([\s\S]*)$/.exec(t);
  const fix = (s) => s.replace(/`?part_(\d+)`?/g, (_, n) => `screenshot ${+n + 1}`).replace(/\s+/g, ' ').trim();
  return m ? { title: fix(m[1]), text: fix(m[2]) } : { title: 'Thinking', text: fix(t) };
}

function describeStep(s) {
  const q = (x) => `“${x}”`;
  if (s.tap || s.click) return `tap ${s.tap || s.click}`;
  if (s.type) {
    const [sel, text] = Array.isArray(s.type) ? s.type : [s.type.selector, s.type.text];
    return `type ${q(text)} into ${sel}`;
  }
  if (s.expectVisible) return `see ${s.expectVisible}`;
  if (s.expectHidden) return `${s.expectHidden} closes`;
  if (s.expectText) return `find the text ${q(s.expectText)}`;
  if (s.expectSaid) return `hear the bear say ${q(s.expectSaid)}`;
  if (s.check) return `check ${s.check.replace(/^window\.__test && /, '')}`;
  if (s.press) return `press ${s.press}`;
  if (s.wait) return `wait ${s.wait} ms`;
  return 'step';
}

const phases = byType('phase').map((e) => ({ t: e.t, phase: e.phase, text: e.text }));
const fileStarts = byType('file_start');
const fileEnds = byType('file_end');
const firstFileEnd = fileEnds.length ? Math.min(...fileEnds.map((e) => e.t)) : null;
const files = fileStarts.map((e, i) => {
  const original = read(`${dir}/${e.path}`);
  const end = i + 1 < fileStarts.length ? fileStarts[i + 1].t : firstFileEnd ?? e.t + 5000;
  return {
    path: e.path,
    start: e.t,
    end,
    bytes: Buffer.byteLength(original),
    lines: original.split('\n').length,
    loggedBytes: fileEnds.find((f) => f.path === e.path)?.bytes ?? null,
    text: scrub(original),
  };
});
const imgEv = byType('image')[0];
const imgTool = logEv.find((e) => e.type === 'tool' && e.name === 'make_image');
const paintPhase = phases.find((p) => p.phase === 'painting');
const image = imgEv
  ? {
      t: imgEv.t,
      paintStart: paintPhase ? paintPhase.t : imgEv.t - 8000,
      name: imgEv.name,
      prompt: scrub(imgTool?.args?.prompt || ''),
      src: `assets/painted-${imgEv.name.replace(/[^a-z0-9.-]/gi, '')}`,
    }
  : null;
const testPhases = phases.filter((p) => p.phase === 'testing');
const tests = byType('tests').map((e, i) => ({
  t: e.t,
  tStart: (testPhases[i] || {}).t ?? e.t - 5000,
  run: e.run,
  pass: !!e.pass,
  problems: (e.problems || []).map(scrub),
  warnings: (e.warnings || []).map(scrub),
  console: (e.console || []).map(scrub),
  tests: (e.tests || []).map((x) => ({ name: scrub(x.name), ok: !!x.ok, steps: x.steps, detail: scrub(x.detail || '') })),
  toolTests: (e.toolTests || []).map((x) => {
    let sentence = '';
    try {
      sentence = JSON.parse(x.detail).sentence || '';
    } catch {}
    return { tool: x.tool, input: scrubDeep(x.input || {}), ok: !!x.ok, sentence: scrub(sentence || (x.ok ? 'works' : x.detail || '')) };
  }),
}));
const edits = byType('edit').map((e) => {
  const f = files.find((x) => x.path === e.path);
  const replace = scrub(e.replace || '');
  const probe = replace.replace(/…$/, '').slice(0, 160);
  let line = null;
  let lines = null;
  if (f && probe.length > 20) {
    const at = f.text.indexOf(probe);
    if (at >= 0) {
      line = f.text.slice(0, at).split('\n').length - 1;
      lines = replace.replace(/…$/, '').split('\n').length;
    }
  }
  return { t: e.t, path: e.path, find: scrub(e.find || ''), replace, line, lines };
});
const doneEv = byType('done')[0];
const narrEv = byType('narration').filter((e) => e.text.trim());
const startedMs = Date.parse(raw.startedAt);
const endedMs = Date.parse(raw.endedAt);
const lastT = Math.max(...logEv.map((e) => e.t || 0));
const build = {
  request: scrub(raw.request),
  date: raw.startedAt ? new Date(raw.startedAt).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '',
  duration: Math.max(lastT, endedMs - startedMs || 0),
  phases,
  thoughts: byType('thought').map((e) => ({ t: e.t, ...tidyThought(scrub(e.text)) })),
  narration: narrEv.length ? { t: narrEv[0].t, text: scrub(String(raw.narration || narrEv.map((e) => e.text).join('')).trim()) } : null,
  files,
  filesSavedAt: firstFileEnd,
  image,
  tests,
  steps: (manifest.tests || []).map((t) => ({ name: scrub(t.name), steps: (t.steps || []).map((s) => scrub(describeStep(s))) })),
  edits,
  costs: byType('cost').map((e) => ({ t: e.t, usd: e.usd })),
  done: doneEv
    ? { t: doneEv.t, ok: !!doneEv.ok, summary: scrub(doneEv.summary), howTo: scrub(doneEv.howTo || ''), name: scrub(doneEv.name), emoji: doneEv.emoji, version: doneEv.version, usd: doneEv.usd }
    : null,
};

// ---------- numbers for the page ----------
const N = {
  seconds: Math.round((endedMs - startedMs) / 1000) || Math.round(build.duration / 1000),
  usd: build.done?.usd ?? raw.usd ?? 0,
  lines: files.reduce((n, f) => n + f.lines, 0),
  bytes: files.reduce((n, f) => n + f.bytes, 0),
  writeSeconds: files.length ? Math.round((Math.max(...files.map((f) => f.end)) - Math.min(...files.map((f) => f.start))) / 1000) : 0,
  runs: tests.length,
  checks: tests.reduce((n, r) => n + r.tests.length + r.toolTests.length, 0),
  passed: tests.reduce((n, r) => n + r.tests.filter((x) => x.ok).length + r.toolTests.filter((x) => x.ok).length, 0),
  thoughts: build.thoughts.length,
  edits: edits.length,
  images: byType('image').length,
  files: files.length,
};
const dur = (s) => (s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`);
const durWords = (s) => (s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`);

// ---------- the app, exported with its in-memory test bridge ----------
const frameMod = await import(pathToFileURL(rel('server/frame.js')).href);
const FRAME_CSP_META = String(frameMod.FRAME_CSP || "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'")
  .split(';')
  .map((s) => s.trim())
  .filter((s) => s && !/^sandbox\b/.test(s)) // not allowed in a meta tag; the page's iframe sandbox attribute does this job
  .join('; ');

// Runs inside the exported app, right after the bridge: mirrors every window.bear call to the page around it,
// so the showcase bear can react. It only talks to the parent frame; nothing goes over the network.
function frameMirror() {
  try {
    var T = window.__bearTest;
    if (!T || window.parent === window) return;
    var calls = T.calls;
    var push = calls.push;
    calls.push = function (c) {
      try {
        window.parent.postMessage({ __showcase: 1, method: c.method, args: JSON.parse(JSON.stringify(c.args || [])) }, '*');
      } catch (e) {}
      return push.apply(calls, arguments);
    };
  } catch (e) {}
}
// The "sample dates" variant: seeds the in-memory storage with a few dates relative to the visitor's today.
function frameSeed() {
  try {
    var T = window.__bearTest;
    if (!T) return;
    var day = function (o) {
      var d = new Date();
      d.setDate(d.getDate() + o);
      var p = function (n) { return (n < 10 ? '0' : '') + n; };
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    };
    var now = new Date().toISOString();
    var list = [
      ['Concert Night', 4, '🎶', 'Front row!'],
      ['Beach Weekend', 12, '🏖️', 'Pack the good sunscreen'],
      ['Our Anniversary', 38, '💕', ''],
      ["Mom's Birthday", 61, '🎂', 'Order the lemon cake'],
      ['Picnic in the Park', -9, '🌸', ''],
    ];
    T.mem.events = list.map(function (e, i) {
      return { id: 'ev_sample_' + i, name: e[0], date: day(e[1]), emoji: e[2], note: e[3], createdAt: now };
    });
  } catch (e) {}
}
const fnBody = (fn) => `(${fn.toString()})();`;

function exportFrame({ seed }) {
  let html = frameMod.buildFrameHtml(SKILL, VERSION, { test: true });
  if (!html) throw new Error('buildFrameHtml returned nothing');
  html = scrub(html);
  const head = `<!-- ${esc(manifest.name)} v${VERSION}, written by ${esc(FACTS.bearShort)}. Exported for the showcase with the workshop's in-memory test bridge: no network, nothing saved. -->` +
    `<meta http-equiv="Content-Security-Policy" content="${esc(FRAME_CSP_META)}">`;
  if (!/<meta charset="utf-8">/.test(html)) throw new Error('unexpected frame shape (charset)');
  html = html.replace('<meta charset="utf-8">', (m) => m + head);
  const at = html.indexOf('const INIT = ');
  const close = at >= 0 ? html.indexOf('</script>', at) : -1;
  if (close < 0) throw new Error('unexpected frame shape (bridge)');
  const extra = `<script>${fnBody(frameMirror)}${seed ? fnBody(frameSeed) : ''}</script>`;
  html = html.slice(0, close + 9) + extra + html.slice(close + 9);
  return html;
}

// ---------- the bear, bundled from public/js into one classic script ----------
function bundle(entry) {
  const order = [];
  const seen = new Map();
  function load(file, stack = []) {
    if (seen.has(file)) {
      if (stack.includes(file)) throw new Error(`import cycle: ${[...stack, file].join(' -> ')}`);
      return seen.get(file).id;
    }
    const id = path.relative(rel('public/js'), file).split(path.sep).join('/');
    const rec = { id, code: '' };
    seen.set(file, rec);
    let src = fs.readFileSync(file, 'utf8');
    const head = [];
    src = src.replace(/^[ \t]*import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"][ \t]*;?/gm, (m, what, spec) => {
      if (!spec.startsWith('.')) throw new Error(`${id}: only relative imports can be bundled (${spec})`);
      const depId = load(path.resolve(path.dirname(file), spec), [...stack, file]);
      const ref = `__m[${JSON.stringify(depId)}]`;
      what = what.trim();
      const parts = [];
      const ns = /^\*\s+as\s+([\w$]+)$/.exec(what);
      if (ns) parts.push(`const ${ns[1]} = ${ref};`);
      else {
        const named = /\{([\s\S]*)\}/.exec(what);
        const def = what.replace(/\{[\s\S]*\}/, '').replace(/,/g, '').trim();
        if (def) parts.push(`const ${def} = ${ref}.default;`);
        if (named) {
          const list = named[1].split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
            const [a, b] = s.split(/\s+as\s+/);
            return b ? `${a}: ${b}` : a;
          });
          parts.push(`const { ${list.join(', ')} } = ${ref};`);
        }
      }
      head.push(parts.join(' '));
      return '';
    });
    src = src.replace(/^[ \t]*import\s+['"]([^'"]+)['"][ \t]*;?/gm, (m, spec) => {
      load(path.resolve(path.dirname(file), spec), [...stack, file]);
      return '';
    });
    const names = [];
    src = src.replace(/^export\s+default\s+(class|function\*?|async\s+function\*?)\s+([\w$]+)/gm, (m, kind, name) => {
      names.push(['default', name]);
      return `${kind} ${name}`;
    });
    src = src.replace(/^export\s+default\s+/gm, () => {
      names.push(['default', '__default']);
      return 'const __default = ';
    });
    src = src.replace(/^export\s+(class|function\*?|async\s+function\*?|const|let|var)\s+([\w$]+)/gm, (m, kind, name) => {
      names.push([name, name]);
      return `${kind} ${name}`;
    });
    src = src.replace(/^export\s*\{([^}]*)\}\s*;?/gm, (m, list) => {
      for (const s of list.split(',').map((x) => x.trim()).filter(Boolean)) {
        const [a, b] = s.split(/\s+as\s+/);
        names.push([b || a, a]);
      }
      return '';
    });
    if (/^[ \t]*(import|export)\b/m.test(src)) throw new Error(`${id}: an import/export form the bundler does not understand`);
    const ret = names.map(([pub, local]) => `${JSON.stringify(pub)}: ${local}`).join(', ');
    rec.code = `__m[${JSON.stringify(id)}] = (function () {\n'use strict';\n${head.join('\n')}\n${src}\nreturn { ${ret} };\n})();`;
    order.push(rec);
    return id;
  }
  const entryId = load(entry);
  return (
    `/* The bear's body, bundled at export time from public/js (${order.map((r) => r.id).join(', ')}) by scripts/export-site.mjs. */\n` +
    `(function () {\nvar __m = {};\n${order.map((r) => r.code).join('\n\n')}\nwindow.BearKit = __m[${JSON.stringify(entryId)}];\n})();\n`
  );
}

// ---------- fresh screenshots of the anonymized app (puppeteer-core + Chrome) ----------
async function renderShots() {
  const require = createRequire(rel('package.json'));
  const puppeteer = require('puppeteer-core');
  if (!fs.existsSync(CHROME)) throw new Error(`Chrome not found at ${CHROME}`);
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-first-run', '--no-default-browser-check', '--mute-audio', '--allow-file-access-from-files'],
  });
  const VIEW = { width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
  const url = (f) => pathToFileURL(path.join(SITE, f)).href;
  const shot = (page) => page.screenshot({ type: 'webp', quality: 86 });
  const results = [];
  const out = {};
  const T = 3000;
  async function evalUntil(page, expr) {
    const end = Date.now() + T;
    while (Date.now() < end) {
      try {
        if (await page.evaluate(expr)) return true;
      } catch {}
      await sleep(100);
    }
    return false;
  }
  async function step(page, s) {
    if (s.tap || s.click) {
      const el = await page.waitForSelector(s.tap || s.click, { visible: true, timeout: T }).catch(() => null);
      if (!el) return false;
      await el.click({ delay: 20 });
      await sleep(60);
      return true;
    }
    if (s.type) {
      const [sel, text] = Array.isArray(s.type) ? s.type : [s.type.selector, s.type.text];
      const el = await page.waitForSelector(sel, { visible: true, timeout: T }).catch(() => null);
      if (!el) return false;
      await el.click({ count: 3 }).catch(() => {});
      await el.type(scrub(String(text ?? '')), { delay: 5 });
      return true;
    }
    if (s.press) return page.keyboard.press(s.press).then(() => true);
    if (s.wait) return sleep(Math.min(5000, +s.wait || 0)).then(() => true);
    if (s.expectVisible) return !!(await page.waitForSelector(s.expectVisible, { visible: true, timeout: T }).catch(() => null));
    if (s.expectHidden) return page.waitForSelector(s.expectHidden, { hidden: true, timeout: T }).then(() => true).catch(() => false);
    if (s.expectText) return evalUntil(page, `document.body && document.body.innerText.toLowerCase().includes(${JSON.stringify(scrub(s.expectText).toLowerCase())})`);
    if (s.check) return evalUntil(page, `(() => (${s.check}))()`);
    if (s.expectSaid) return evalUntil(page, `window.__bearTest && window.__bearTest.calls.some(c => c.method === 'say' && String(c.args[0]).toLowerCase().includes(${JSON.stringify(scrub(s.expectSaid).toLowerCase())}))`);
    return false;
  }
  try {
    const ctx = await browser.createBrowserContext();
    const list = manifest.tests || [];
    for (let i = 0; i < list.length; i++) {
      const page = await ctx.newPage();
      await page.setViewport(VIEW);
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(url('app/honey-countdown.html'), { waitUntil: 'load' });
      await sleep(700);
      if (i === 0) out.start = await shot(page);
      let ok = true;
      for (const s of list[i].steps || []) if (!(await step(page, s))) {
        ok = false;
        console.warn(`  step failed in "${list[i].name}": ${JSON.stringify(s)}`);
        break;
      }
      await sleep(250);
      if (i === list.length - 1) out.end = await shot(page);
      results.push({ name: list[i].name, ok: ok && !errors.length, errors });
      await page.close();
    }
    const page = await ctx.newPage();
    await page.setViewport(VIEW);
    await page.goto(url('app/honey-countdown-sample.html'), { waitUntil: 'load' });
    await sleep(900);
    out.sample = await shot(page);
    await ctx.close();
  } finally {
    await browser.close();
  }
  return { shots: out, results };
}

// ---------- page text ----------
const M = FACTS.models;
const money = (n) => `$${Number(n).toFixed(2)}`;
const has = (v) => v !== null && v !== undefined && v !== '';
function capsSentence() {
  const bits = [];
  if (has(FACTS.maxRounds)) bits.push(`${FACTS.maxRounds} rounds`);
  if (has(FACTS.maxTestRuns)) bits.push(`${FACTS.maxTestRuns} test runs`);
  if (has(FACTS.maxImages)) bits.push(`${FACTS.maxImages} pictures`);
  if (has(FACTS.maxMinutes)) bits.push(`${FACTS.maxMinutes} minutes`);
  if (!bits.length) return '';
  const last = bits.pop();
  return ` Each build is also capped at ${bits.length ? `${bits.join(', ')} and ${last}` : last}.`;
}
const phoneSize = has(FACTS.phoneW) ? `${FACTS.phoneW}×${FACTS.phoneH}` : 'phone-size';

function pageHtml({ shotsOk }) {
  const b = build;
  const req = b.request;
  const summary = b.done?.summary || '';
  const tools = (manifest.tools || []).map((t) => ({ name: t.name, description: scrub(t.description) }));
  const toolTests = (tests[tests.length - 1]?.toolTests || []).filter((t) => t.sentence);
  const stack = [
    ['🎙️', 'Gemini Live', M.live, `Real-time speech to speech through a server proxy, so the key never reaches her phone.`],
    ['💬', 'Gemini text model', M.chat === M.builder ? M.chat : `${M.chat} · ${M.builder}`, 'Typed chat, and the builder that writes, tests and fixes skills.'],
    ['⚡', 'Fast model', M.fast, 'Quick jobs: the diary he writes after a chat, and answers for skills that ask.'],
    ['🎨', 'Image model', M.image, 'Paints the pictures a skill needs, then shrinks them to small WebP files.'],
    ['🔊', 'Text-to-speech', M.tts, 'His voice for typed chat and for voice previews in Settings.'],
    ['🧭', 'Embeddings', M.embed, `Meaning-based memory: facts become ${has(FACTS.embedDims) ? `${FACTS.embedDims}-number ` : ''}vectors for recall and de-duplication.`],
    ['📦', 'QuickJS', 'quickjs-emscripten', 'A separate JavaScript engine in WebAssembly that runs the abilities he writes.'],
    ['🧪', 'Puppeteer + Chrome', 'puppeteer-core', `His test bench: headless Chrome at ${phoneSize}, real taps, real screenshots.`],
    ['🖥️', 'Node', 'plain Node, no build step', 'The server, the WebSocket voice proxy (ws), the workshop and the skill registry.'],
    ['🎧', 'Web Audio', 'AudioWorklet', `${has(FACTS.micHz) ? `${FACTS.micHz / 1000} kHz` : ''} mic capture${has(FACTS.playHz) ? `, gapless ${FACTS.playHz / 1000} kHz playback` : ''}, and the levels that move his mouth.`],
    ['🧸', 'SVG', 'hand-built, spring-animated', `${has(FACTS.moods) ? `${FACTS.moods} moods, ` : ''}${has(FACTS.actions) ? `${FACTS.actions} actions, ` : ''}blinks and glances. No images: every part is a shape.`],
  ].filter((s) => s[2]);

  const ui = b.steps;
  const qjs = has(FACTS.qjsMs) ? ` Each call gets ${FACTS.qjsMs >= 1000 ? `${FACTS.qjsMs / 1000} s` : `${FACTS.qjsMs} ms`}${has(FACTS.qjsMb) ? ` and ${FACTS.qjsMb} MB of memory` : ''}.` : '';
  const budget = has(FACTS.budget.dailyUsd)
    ? `${money(FACTS.budget.dailyUsd)} a day and ${money(FACTS.budget.perBuildUsd)} per build by default, editable in Settings.${capsSentence()} When the day's budget runs out he gets sleepy until tomorrow.`
    : capsSentence().trim();

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(FACTS.bearName)}: a teddy bear who programs himself</title>
<meta name="description" content="A teddy-bear AI companion who talks out loud, remembers what matters, and writes, tests and fixes his own new apps. Watch a real build, then try the app he made.">
<meta property="og:title" content="${esc(FACTS.bearName)}">
<meta property="og:description" content="A teddy-bear AI companion who programs his own new skills.">
<meta name="theme-color" content="#fff7ec">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Ctext y='.9em' font-size='88'%3E%F0%9F%A7%B8%3C/text%3E%3C/svg%3E">
<link rel="stylesheet" href="assets/site.css">
</head>
<body>
<a class="skip" href="#build">Skip to the build replay</a>

<header class="nav" id="nav">
  <div class="wrap nav-in">
    <a class="brand" href="#top"><span class="brand-dot">🧸</span>${esc(FACTS.bearName)}</a>
    <nav class="nav-links" aria-label="Sections">
      <a href="#build">Watch him build</a><a href="#try">Try it</a><a href="#how">How it works</a>
    </nav>
  </div>
</header>

<main id="top">
<section class="hero">
  <div class="sky" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
  <div class="wrap hero-in">
    <div class="hero-copy">
      <p class="eyebrow">A teddy-bear AI companion</p>
      <h1>Ignacious<br><span>Pennyworth III</span></h1>
      <p class="tagline">He talks out loud, remembers what matters, and programs his own new skills, then waits for her to tap “Keep it.”</p>
      <div class="play" role="group" aria-label="Play with the bear">
        <button class="chip" data-bear="act:wave">👋 Wave</button>
        <button class="chip" data-bear="act:dance">💃 Dance</button>
        <button class="chip" data-bear="act:celebrate">🎉 Celebrate</button>
        <button class="chip" data-bear="act:hug">🤗 Hug</button>
        <button class="chip" data-bear="mood:love">💕 Love</button>
        <button class="chip" data-bear="mood:silly">😜 Silly</button>
        <button class="chip" data-bear="mood:surprised">😮 Surprise</button>
        <button class="chip" data-bear="mode:sleepy">😴 Sleepy</button>
        <button class="chip" data-bear="mode:building">⛑️ Hard hat</button>
        <button class="chip hidden" data-bear="outfit">🎩 Outfit</button>
      </div>
      <p class="hint">His eyes follow your cursor or finger. Tap him, too.</p>
      <div class="hero-cta">
        <a class="btn primary" href="#build">Watch him build an app</a>
        <a class="btn ghost" href="#try">Try what he built</a>
      </div>
    </div>
    <div class="hero-bear">
      <div class="bubble" id="heroBubble" aria-live="polite"></div>
      <div class="bear-box" id="heroBear" role="img" aria-label="Ignacious, an animated teddy bear"></div>
    </div>
  </div>
</section>

<section class="sec build" id="build">
  <div class="wrap">
    <p class="eyebrow">Watch him build</p>
    <h2>From a wish to a working app in ${esc(durWords(N.seconds))}</h2>
    <p class="lede">This is the real record of one build. She asked for a countdown keeper. He planned it, painted a picture for it, wrote ${N.files} files, tested them on a virtual phone in headless Chrome, studied the screenshots, fixed what he didn't like, and handed it over for her approval.</p>

    <div class="player" id="player" tabindex="-1">
      <div class="pl-bar">
        <button class="pl-play" id="plPlay" aria-label="Play the build replay"><svg viewBox="0 0 24 24" aria-hidden="true"><path class="i-play" d="M8 5.5v13l11-6.5z"/><path class="i-pause" d="M7 5h3.6v14H7zM13.4 5H17v14h-3.6z"/><path class="i-again" d="M12 5a7 7 0 1 1-6.6 4.7l1.9.6A5 5 0 1 0 12 7v3L7.5 6 12 2z"/></svg></button>
        <div class="pl-speed" role="group" aria-label="Replay speed">
          <button data-speed="1">1×</button><button data-speed="2" class="on">2×</button><button data-speed="4">4×</button><button data-speed="8">8×</button>
        </div>
        <div class="pl-track" id="plTrack" role="slider" tabindex="0" aria-label="Build timeline" aria-valuemin="0" aria-valuemax="${Math.round(b.duration / 1000)}" aria-valuenow="0">
          <div class="pl-segs" id="plSegs"></div><div class="pl-ticks" id="plTicks"></div><div class="pl-fill" id="plFill"></div><div class="pl-thumb" id="plThumb"></div>
        </div>
        <div class="pl-meta"><div class="pl-clock"><b id="plTime">0:00</b><span> / ${esc(Math.floor(Math.round(b.duration / 1000) / 60) + ':' + String(Math.round(b.duration / 1000) % 60).padStart(2, '0'))}</span></div>
        <div class="pl-cost" title="Estimated from token counts"><b id="plCost">$0.00</b><span>est. cost</span></div></div>
      </div>
      <div class="pl-req"><span>She asked</span><p>“${esc(req)}”</p></div>
      <div class="pl-body">
        <div class="ws-left">
          <div class="ws-bear-row">
            <div class="ws-bear" id="wsBear" aria-hidden="true"></div>
            <div class="ws-bubble" id="wsBubble" aria-live="polite">Ready when you are.</div>
          </div>
          <ol class="steps" id="wsSteps">
            <li data-ph="planning">Plan</li><li data-ph="painting">Paint</li><li data-ph="writing">Write</li><li data-ph="testing">Test</li><li data-ph="reviewing">Polish</li><li data-ph="ready">Ready</li>
          </ol>
          <div class="feed-head"><span>His thoughts, as they happened</span><span id="feedCount"></span></div>
          <ol class="feed" id="feed" aria-live="off"></ol>
        </div>
        <div class="ws-right">
          <div class="pane" id="pane">
            <div class="pane-tabs" id="paneTabs" role="tablist"></div>
            <div class="pane-body">
              <div class="view v-empty" data-view="empty"><span class="em-ico" aria-hidden="true">⛑️</span><div class="dots"><i></i><i></i><i></i></div><h4 id="emptyTitle">The workbench</h4><p id="emptyText">Waiting for the workbench…</p></div>
              <div class="view v-picture" data-view="picture">
                <figure class="painting" id="painting">
                  <div class="canvas"><div class="wash"></div><img alt="The watercolor he painted for the app: a teddy bear with a honey jar" data-src="${esc(image?.src || '')}"></div>
                  <figcaption><code>make_image</code> → <b>${esc(image?.name || '')}</b><q>${esc(image?.prompt || '')}</q><span class="paint-state" id="paintState"></span></figcaption>
                </figure>
              </div>
              <div class="view v-code" data-view="code"><div class="code" id="code"><div class="lines" id="codeLines"></div></div><div class="code-meta"><span id="codeMetaL"></span><span id="codeMetaR"></span></div></div>
              <div class="view v-bench" data-view="bench">
                <div class="bench-shots">
                  <figure><button class="mini-phone" data-zoom="start"><img alt="The app right after loading" data-src="shots/test-start.webp"></button><figcaption>After loading</figcaption></figure>
                  <figure><button class="mini-phone" data-zoom="end"><img alt="The app after the last test: a celebration for today's date" data-src="shots/test-end.webp"></button><figcaption>After the last test</figcaption></figure>
                </div>
                <div class="bench-results" id="benchResults"></div>
              </div>
              <div class="done-card hidden" id="doneCard" role="status">
                <button class="done-x" id="doneX" aria-label="Close">×</button>
                <img src="shots/sample.webp" alt="Honey Countdown with a few sample dates">
                <div class="done-body">
                  <p class="eyebrow">Ready for her to try</p>
                  <h3>${esc(b.done?.emoji || '🎁')} ${esc(b.done?.name || 'New skill')}</h3>
                  <p class="said">“${esc(summary)}”</p>
                  ${b.done?.howTo ? `<p class="how"><b>How:</b> ${esc(b.done.howTo)}</p>` : ''}
                  <div class="btns"><a class="btn primary" href="#try">Try it yourself</a><button class="btn ghost" id="doneAgain">Watch again</button></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <p class="fine">Replayed from the build log${b.date ? ` (${esc(b.date)})` : ''}: phases, thought summaries, tool calls, test results and costs are as recorded, on the real clock. The log keeps timings and sizes but not the streamed text, so the code is typed from the finished files at the pace it was written${shotsOk ? ', and the test-bench screenshots are fresh renders of the finished app' : ''}. Her name is shown as ${esc(HER)}.</p>

    <div class="stats">
      <div class="stat"><b>${esc(dur(N.seconds))}</b><span>from her request to a finished, tested app</span></div>
      <div class="stat"><b>${esc(money(N.usd))}</b><span>estimated model cost for the whole build</span></div>
      <div class="stat"><b>${esc(fmtInt(N.lines))}</b><span>lines (${esc(kb(N.bytes))}) of HTML, JS and JSON, written in ${N.writeSeconds} s</span></div>
      <div class="stat"><b>${N.passed}/${N.checks}</b><span>UI and ability checks passed across ${N.runs} test run${N.runs === 1 ? '' : 's'}</span></div>
      <div class="stat"><b>${N.thoughts}</b><span>thought summaries along the way</span></div>
      <div class="stat"><b>${N.edits}</b><span>edits after studying his own screenshots</span></div>
    </div>
  </div>
</section>

<section class="sec try" id="try">
  <div class="wrap try-in">
    <div class="try-head">
      <p class="eyebrow">Try what he built</p>
      <h2>${esc(b.done?.name || manifest.name)}, running for real</h2>
      <p class="lede">The exact app from that build, in a sandboxed frame like the one on her phone. Its line to the bear, <code>window.bear</code>, is the workshop's in-memory test bridge, so nothing leaves this page and everything resets when you reload.</p>
      <div class="seg" role="group" aria-label="Start the app with">
        <button data-app="sample" class="on">With sample dates</button><button data-app="empty">Start empty</button>
      </div>
    </div>
    <div class="try-more">
      <div class="mirror">
        <div class="mirror-bear" id="mirrorBear" aria-hidden="true"></div>
        <div class="mirror-side">
          <div class="mirror-bubble" id="mirrorBubble" aria-live="polite">Add a date and I'll react. Pick <b>Today</b> for a surprise.</div>
          <p class="mirror-note">Every call the app makes to <code>window.bear</code> shows up here. On her phone these make the real bear speak, react and celebrate.</p>
          <ol class="bridge-log" id="bridgeLog"></ol>
        </div>
      </div>
      <details class="abilities" open>
        <summary>He also gave himself ${tools.length} abilities he can use mid-conversation</summary>
        <ul>${tools.map((t) => `<li><code>${esc(t.name)}</code><span>${esc(t.description)}</span></li>`).join('')}</ul>
        ${toolTests.length ? `<p class="fine">From his ability tests in the QuickJS sandbox:</p><ul class="tt">${toolTests.map((t) => `<li><code>${esc(t.tool)}()</code><span>${esc(t.sentence)}</span></li>`).join('')}</ul>` : ''}
      </details>
    </div>
    <div class="try-phone">
      <div class="phone" id="phone">
        <div class="phone-screen">
          <div class="status" aria-hidden="true"><span>9:41</span><span class="island"></span><span class="sig"><i></i><i></i><i></i><i></i><b></b></span></div>
          <iframe id="appFrame" title="${esc(manifest.name)}, the app he built" sandbox="allow-scripts" referrerpolicy="no-referrer" loading="eager"></iframe>
          <img class="phone-poster" id="phonePoster" src="shots/sample.webp" alt="">
        </div>
      </div>
      <p class="phone-cap">Sandboxed: no network, no cookies, no storage of its own.</p>
    </div>
  </div>
</section>

<section class="sec how" id="how">
  <div class="wrap">
    <p class="eyebrow">How it works</p>
    <h2>A companion with a workshop inside</h2>
    <p class="lede">Plain Node on the server, a browser app on her phone, and Google Gemini models for voice, chat, building, painting, speech and memory. The interesting part is the loop in the middle.</p>

    <div class="flow">
      <div class="node" style="--c:#e46f7e">
        <span class="ico">🎙️</span><h3>She talks</h3>
        <p>Her mic streams to the server${has(FACTS.micHz) ? ` as ${FACTS.micHz / 1000} kHz audio` : ''}, which relays it to Gemini Live and streams his voice back.</p>
        <div class="node-sub"><span>✋ Barge-in and tap to interrupt</span><span>📷 Camera frames and photos</span><span>⌨️ Typed chat, same brain</span></div>
        <code class="model">${esc(M.live)}</code>
      </div>
      <div class="arrow" aria-hidden="true"></div>
      <div class="node" style="--c:#c88b4f">
        <span class="ico">🧸</span><h3>His brain</h3>
        <p>A persona plus tools: remember, recall, build, change, open, approve… Google Search, and every skill's abilities.</p>
        <div class="node-sub"><span>🧠 Memory: facts with embeddings, a diary</span><span>🧰 Abilities run in QuickJS</span></div>
      </div>
      <div class="arrow" aria-hidden="true"><em>“make me…”</em></div>
      <div class="node node-loop" style="--c:#f2b544">
        <span class="ico">🛠️</span><h3>The workshop</h3>
        <p class="pre">Plan → paint → then loop:</p>
        <svg class="loop" viewBox="0 0 300 230" role="img" aria-label="Write, test in Chrome, look at the screenshots, fix, and test again">
          <defs><marker id="ah" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#e39a1f"/></marker></defs>
          <ellipse cx="150" cy="115" rx="104" ry="80" fill="none" stroke="#f2b544" stroke-width="3" stroke-dasharray="2 9" stroke-linecap="round" opacity=".7"/>
          <path d="M200 40 A104 80 0 0 1 250 90" fill="none" stroke="#e39a1f" stroke-width="3" marker-end="url(#ah)"/>
          <path d="M250 140 A104 80 0 0 1 208 186" fill="none" stroke="#e39a1f" stroke-width="3" marker-end="url(#ah)"/>
          <path d="M92 190 A104 80 0 0 1 50 142" fill="none" stroke="#e39a1f" stroke-width="3" marker-end="url(#ah)"/>
          <path d="M50 90 A104 80 0 0 1 98 42" fill="none" stroke="#e39a1f" stroke-width="3" marker-end="url(#ah)"/>
          <g class="st"><rect x="104" y="18" width="92" height="34" rx="17"/><text x="150" y="40">✍️ Write</text></g>
          <g class="st"><rect x="210" y="98" width="88" height="34" rx="17"/><text x="254" y="120">🧪 Test</text></g>
          <g class="st"><rect x="96" y="178" width="108" height="34" rx="17"/><text x="150" y="200">👀 Look</text></g>
          <g class="st"><rect x="2" y="98" width="88" height="34" rx="17"/><text x="46" y="120">🔧 Fix</text></g>
          <text class="mid" x="150" y="111">until it passes</text><text class="mid" x="150" y="128">and looks right</text>
        </svg>
        <p class="small">Tests run in headless Chrome at ${esc(phoneSize)} with real taps; abilities run in QuickJS. He reads the screenshots himself.</p>
        <code class="model">${esc(M.builder)} · ${esc(M.image)}</code>
      </div>
      <div class="arrow" aria-hidden="true"><em>finish</em></div>
      <div class="node" style="--c:#8db8a0">
        <span class="ico">🔒</span><h3>A sandboxed skill</h3>
        <p>A locked iframe with no network, cookies or storage of its own. It talks to the app only through <code>window.bear</code>.</p>
        <div class="node-sub"><span>📄 manifest.json</span><span>🖼️ ui.html: the screen</span><span>🧰 tools.js: abilities</span></div>
      </div>
      <div class="arrow" aria-hidden="true"></div>
      <div class="node" style="--c:#e46f7e">
        <span class="ico">💛</span><h3>Her approval</h3>
        <p>She tries it, then taps <b>Keep it</b>, asks for changes (back to the workshop) or says no.</p>
        <div class="node-sub"><span>✅ Keep it: goes live</span><span>✏️ Change…: a new version</span><span>↩️ Older versions can be restored</span></div>
      </div>
    </div>

    <div class="cols">
      <div>
        <h3 class="h3">Safety rails</h3>
        <div class="safety">
          <div class="card"><h4>💛 Her approval first</h4><p>New skills and new versions wait in review. Nothing he builds goes live until she taps “Keep it.”</p></div>
          <div class="card"><h4>🔒 Sandboxed screens</h4><p>Skill pages run in an opaque-origin iframe under a strict Content-Security-Policy (<code>connect-src 'none'</code>): no network, cookies or storage of their own.</p></div>
          <div class="card"><h4>📦 QuickJS abilities</h4><p>The abilities he writes run in a separate JavaScript engine compiled to WebAssembly, with no imports, network, files or timers.${esc(qjs)}</p></div>
          <div class="card"><h4>💰 Budget caps</h4><p>${esc(budget)} Costs are estimates from token counts.</p></div>
          <div class="card"><h4>🧱 Protected core</h4><p>A build can only write that one skill's files, never his own code, his memory, other skills or the workshop.</p></div>
          <div class="card"><h4>🧼 Memory hygiene</h4><p>He refuses to store passwords, card numbers or keys, and the API key stays on the server.</p></div>
        </div>
      </div>
      <div>
        <h3 class="h3">The stack</h3>
        <ul class="stack" style="--rows: ${Math.ceil(stack.length / 2)}">
          ${stack.map(([i, name, id, what], k) => `<li${k === Math.ceil(stack.length / 2) - 1 ? ' class="colend"' : ''}><span class="si">${i}</span><div><b>${esc(name)}</b><code>${esc(id)}</code><p>${esc(what)}</p></div></li>`).join('\n          ')}
        </ul>
      </div>
    </div>
  </div>
</section>
</main>

<footer class="foot">
  <div class="wrap foot-in">
    <div class="foot-bear" id="footBear" aria-hidden="true"></div>
    <div>
      <p class="foot-title">${esc(FACTS.bearName)}</p>
      <p class="foot-by">Built by ${esc(FACTS.creator)} for his girlfriend.</p>
      <p class="fine">A static page: no trackers, no fonts or scripts from elsewhere, no network calls. Model names and limits come from the project's code; the replay comes from its build log. Her name appears as ${esc(HER)}.</p>
    </div>
  </div>
</footer>

<div class="zoom hidden" id="zoom" role="dialog" aria-modal="true" aria-label="Screenshot"><img alt=""><button class="zoom-x" aria-label="Close">×</button></div>

<script src="assets/bear.js"></script>
<script src="assets/data.js"></script>
<script src="assets/site.js"></script>
</body>
</html>
`;
}

// ---------- stylesheet ----------
const CSS = String.raw`/* Ignacious Pennyworth III: showcase. Generated by scripts/export-site.mjs. */
:root {
  --ink: #3a2418; --ink-soft: #7a5a44; --ink-faint: #a3846b;
  --cream: #fff7ec; --card: #fffaf3; --paper: #fbf0df;
  --honey: #f2b544; --honey-deep: #e39a1f; --honey-pale: #fff3d6;
  --rose: #e46f7e; --rose-pale: #fde7ea; --sage: #8db8a0; --sage-pale: #e4f3e9; --sage-deep: #3d7656;
  --code: #241812; --code-bar: #1b120d;
  --line: rgba(58, 36, 24, .1);
  --shadow: 0 10px 30px rgba(110, 66, 24, .14), 0 2px 6px rgba(110, 66, 24, .07);
  --shadow-lg: 0 34px 80px rgba(110, 66, 24, .18), 0 8px 24px rgba(110, 66, 24, .09);
  --font: ui-rounded, "SF Pro Rounded", "Nunito", "Segoe UI Rounded", "Segoe UI", system-ui, sans-serif;
  --mono: ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace;
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; scroll-padding-top: 64px; -webkit-text-size-adjust: 100%; }
body { margin: 0; background: var(--cream); color: var(--ink); font-family: var(--font); font-size: 17px; line-height: 1.5; -webkit-font-smoothing: antialiased; overflow-x: hidden; }
button { font: inherit; color: inherit; cursor: pointer; border: 0; background: none; }
a { color: inherit; }
code { font-family: var(--mono); font-size: .88em; background: rgba(58, 36, 24, .07); padding: .08em .38em; border-radius: 6px; }
svg { display: block; }
img { max-width: 100%; }
.hidden { display: none !important; }
.wrap { width: min(1200px, 100% - 48px); margin: 0 auto; }
.skip { position: absolute; left: -999px; top: 8px; z-index: 100; background: var(--ink); color: var(--cream); padding: 8px 14px; border-radius: 10px; }
.skip:focus { left: 8px; }
:focus-visible { outline: 3px solid var(--honey-deep); outline-offset: 2px; border-radius: 8px; }

.eyebrow { margin: 0; font-size: 13px; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; color: var(--honey-deep); }
h1, h2, h3, h4 { text-wrap: balance; }
h2 { font-size: clamp(34px, 4.4vw, 58px); line-height: 1.02; letter-spacing: -.025em; font-weight: 850; margin: 12px 0 16px; }
.lede { font-size: clamp(17px, 1.45vw, 20px); color: var(--ink-soft); max-width: 760px; line-height: 1.55; margin: 0 0 34px; text-wrap: pretty; }
.fine { font-size: 13.5px; color: var(--ink-faint); line-height: 1.5; margin: 14px 0 0; text-wrap: pretty; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 50px; padding: 12px 22px; border-radius: 16px; font-weight: 800; text-decoration: none; transition: transform .15s, box-shadow .2s, background .2s; }
.btn:active { transform: scale(.97); }
.btn.primary { background: linear-gradient(180deg, #f6c35c, var(--honey-deep)); color: #3a2106; box-shadow: 0 8px 20px rgba(227, 154, 31, .35); }
.btn.primary:hover { box-shadow: 0 12px 26px rgba(227, 154, 31, .45); transform: translateY(-1px); }
.btn.ghost { background: rgba(58, 36, 24, .07); }
.btn.ghost:hover { background: rgba(58, 36, 24, .11); }

/* ---------- nav ---------- */
.nav { position: sticky; top: 0; z-index: 50; background: rgba(255, 247, 236, .72); backdrop-filter: saturate(1.4) blur(14px); -webkit-backdrop-filter: saturate(1.4) blur(14px); border-bottom: 1px solid transparent; transition: border-color .3s, background .3s; }
.nav.scrolled { border-color: var(--line); background: rgba(255, 247, 236, .88); }
.nav-in { display: flex; align-items: center; justify-content: space-between; height: 60px; gap: 16px; }
.brand { display: flex; align-items: center; gap: 10px; font-weight: 850; text-decoration: none; letter-spacing: -.01em; white-space: nowrap; }
.brand-dot { width: 32px; height: 32px; border-radius: 11px; display: grid; place-items: center; background: var(--honey-pale); font-size: 18px; }
.nav-links { display: flex; gap: 4px; }
.nav-links a { text-decoration: none; font-weight: 700; font-size: 15px; color: var(--ink-soft); padding: 8px 12px; border-radius: 10px; }
.nav-links a:hover { background: rgba(58, 36, 24, .06); color: var(--ink); }

/* ---------- hero ---------- */
.hero { position: relative; overflow: hidden; background: radial-gradient(120% 80% at 70% 30%, #fff8ea 0%, #fbe7c9 48%, #f2d2a6 100%); margin-top: -60px; padding-top: 60px; }
.sky { position: absolute; inset: 0; pointer-events: none; }
.sky i { position: absolute; border-radius: 50%; background: radial-gradient(circle, rgba(255, 255, 255, .8), rgba(255, 255, 255, 0) 70%); animation: float 18s ease-in-out infinite; opacity: .6; }
.sky i:nth-child(1) { width: 160px; height: 160px; left: 4%; top: 14%; animation-delay: -2s; }
.sky i:nth-child(2) { width: 100px; height: 100px; left: 82%; top: 12%; animation-delay: -6s; }
.sky i:nth-child(3) { width: 70px; height: 70px; left: 58%; top: 70%; animation-delay: -9s; }
.sky i:nth-child(4) { width: 220px; height: 220px; left: -5%; top: 64%; animation-delay: -4s; opacity: .4; }
.sky i:nth-child(5) { width: 44px; height: 44px; left: 34%; top: 9%; animation-delay: -12s; }
.sky i:nth-child(6) { width: 130px; height: 130px; left: 88%; top: 70%; animation-delay: -1s; opacity: .45; }
.sky i:nth-child(7) { width: 26px; height: 26px; left: 22%; top: 48%; animation-delay: -7s; }
.sky i:nth-child(8) { width: 34px; height: 34px; left: 72%; top: 42%; animation-delay: -15s; }
@keyframes float { 0%, 100% { transform: translate(0, 0); } 50% { transform: translate(14px, -18px); } }
.hero-in { position: relative; display: grid; grid-template-columns: 1.08fr .92fr; align-items: center; gap: 40px; min-height: min(calc(100svh - 60px), 860px); padding: 40px 0 56px; }
.hero h1 { margin: 14px 0 18px; font-size: clamp(44px, 5.4vw, 82px); line-height: .94; letter-spacing: -.035em; font-weight: 900; }
.hero h1 span { white-space: nowrap; background: linear-gradient(100deg, #d9861a 10%, #e46f7e 90%); -webkit-background-clip: text; background-clip: text; color: transparent; }
.tagline { font-size: clamp(19px, 1.7vw, 23px); line-height: 1.45; color: var(--ink-soft); max-width: 560px; margin: 0 0 26px; text-wrap: pretty; }
.play { display: flex; flex-wrap: wrap; gap: 8px; max-width: 600px; }
.chip { display: inline-flex; align-items: center; gap: 6px; min-height: 42px; padding: 8px 14px; border-radius: 999px; font-size: 15px; font-weight: 750; background: rgba(255, 250, 243, .82); box-shadow: 0 4px 14px rgba(110, 66, 24, .1); transition: transform .15s, background .2s, box-shadow .2s; }
.chip:hover { transform: translateY(-2px); box-shadow: 0 8px 18px rgba(110, 66, 24, .14); }
.chip:active { transform: scale(.95); }
.chip.on { background: var(--honey); color: #3a2106; }
.hint { font-size: 14px; color: var(--ink-faint); margin: 12px 0 26px; }
.hero-cta { display: flex; flex-wrap: wrap; gap: 10px; }
.hero-bear { position: relative; display: flex; justify-content: center; align-items: flex-end; padding-top: 70px; }
.bear-box { width: min(430px, 100%); aspect-ratio: 420 / 510; cursor: pointer; touch-action: manipulation; }
.bear-box svg, .ws-bear svg, .mirror-bear svg, .foot-bear svg { width: 100%; height: 100%; overflow: visible; }
.bubble { position: absolute; z-index: 2; left: 2%; top: 4px; max-width: 270px; background: var(--card); padding: 12px 16px; border-radius: 20px 20px 20px 6px; box-shadow: var(--shadow); font-weight: 700; font-size: 17px; line-height: 1.35; opacity: 0; transform: translateY(8px) scale(.96); transition: opacity .3s, transform .35s cubic-bezier(.3, 1.4, .5, 1); pointer-events: none; }
.bubble.show { opacity: 1; transform: none; }

/* ---------- sections ---------- */
.sec { padding: clamp(72px, 9vw, 128px) 0; }
.build { background: var(--cream); }
.try { background: linear-gradient(180deg, var(--paper), #f8e7cf); }
.how { background: var(--cream); }

/* ---------- player ---------- */
.player { background: var(--card); border-radius: 30px; box-shadow: var(--shadow-lg); border: 1px solid rgba(58, 36, 24, .06); overflow: hidden; outline: none; }
.pl-bar { display: flex; align-items: center; gap: 14px; padding: 14px 18px; border-bottom: 1px solid var(--line); background: #fffdf8; }
.pl-play { width: 48px; height: 48px; flex: none; border-radius: 50%; display: grid; place-items: center; background: linear-gradient(180deg, #f6c35c, var(--honey-deep)); box-shadow: 0 6px 16px rgba(227, 154, 31, .35); transition: transform .15s; }
.pl-play:active { transform: scale(.92); }
.pl-play svg { width: 22px; height: 22px; fill: #3a2106; }
.pl-play .i-pause, .pl-play .i-again { display: none; }
.pl-play.playing .i-play { display: none; } .pl-play.playing .i-pause { display: block; }
.pl-play.ended .i-play { display: none; } .pl-play.ended .i-again { display: block; }
.pl-speed { display: flex; background: rgba(58, 36, 24, .07); border-radius: 12px; padding: 3px; flex: none; }
.pl-speed button { font-size: 13px; font-weight: 800; padding: 6px 9px; border-radius: 9px; color: var(--ink-soft); }
.pl-speed button.on { background: var(--card); color: var(--ink); box-shadow: 0 2px 6px rgba(110, 66, 24, .12); }
.pl-track { position: relative; flex: 1; height: 34px; cursor: pointer; touch-action: none; min-width: 120px; }
.pl-segs { position: absolute; left: 0; right: 0; top: 13px; height: 8px; border-radius: 4px; overflow: hidden; display: flex; background: rgba(58, 36, 24, .08); }
.pl-segs i { height: 100%; opacity: .32; }
.pl-fill { position: absolute; left: 0; top: 13px; height: 8px; border-radius: 4px; width: 0; background: linear-gradient(90deg, var(--honey), var(--honey-deep)); pointer-events: none; }
.pl-ticks { position: absolute; left: 0; right: 0; top: 7px; height: 20px; pointer-events: none; }
.pl-ticks i { position: absolute; top: 0; width: 2px; height: 5px; border-radius: 1px; background: rgba(58, 36, 24, .25); transform: translateX(-1px); }
.pl-ticks i.big { top: -3px; width: 8px; height: 8px; border-radius: 50%; transform: translateX(-4px); background: var(--sage); box-shadow: 0 0 0 2px var(--card); }
.pl-ticks i.big.rose { background: var(--rose); }
.pl-ticks i.big.honey { background: var(--honey-deep); }
.pl-thumb { position: absolute; top: 7px; width: 20px; height: 20px; margin-left: -10px; border-radius: 50%; background: #fff; box-shadow: 0 2px 8px rgba(110, 66, 24, .35), inset 0 0 0 5px var(--honey-deep); pointer-events: none; }
.pl-meta { display: flex; align-items: center; gap: 14px; flex: none; }
.pl-clock { font-family: var(--mono); font-size: 14px; color: var(--ink-soft); white-space: nowrap; font-variant-numeric: tabular-nums; }
.pl-clock b { color: var(--ink); font-weight: 700; }
.pl-cost { display: flex; flex-direction: column; align-items: flex-end; line-height: 1.1; min-width: 62px; }
.pl-cost b { font-family: var(--mono); font-size: 16px; font-variant-numeric: tabular-nums; }
.pl-cost span { font-size: 11px; color: var(--ink-faint); font-weight: 700; text-transform: uppercase; letter-spacing: .06em; }
.pl-req { display: flex; gap: 14px; align-items: baseline; padding: 14px 22px; border-bottom: 1px solid var(--line); background: var(--honey-pale); }
.pl-req span { flex: none; font-size: 12px; font-weight: 850; letter-spacing: .1em; text-transform: uppercase; color: var(--honey-deep); }
.pl-req p { margin: 0; font-size: 15.5px; line-height: 1.45; font-weight: 600; text-wrap: pretty; }
.pl-body { display: grid; grid-template-columns: 380px 1fr; height: 640px; }
.ws-left { display: flex; flex-direction: column; min-height: 0; padding: 16px 16px 0 18px; border-right: 1px solid var(--line); background: linear-gradient(180deg, #fffaf3, #fff6ea); }
.ws-bear-row { display: flex; align-items: center; gap: 10px; min-height: 140px; }
.ws-bear { width: 104px; flex: none; aspect-ratio: 420 / 510; margin-top: 18px; }
.ws-bubble { position: relative; flex: 1; background: #fff; border-radius: 18px; padding: 10px 13px 0; border-bottom: 10px solid transparent; font-size: 14.5px; font-weight: 650; line-height: 1.38; box-shadow: 0 4px 14px rgba(110, 66, 24, .1); overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 5; max-height: calc(1.38em * 5 + 20px); box-sizing: border-box; }
.ws-bubble::before { content: ""; position: absolute; left: -7px; top: 50%; margin-top: -7px; border: 7px solid transparent; border-left: 0; border-right-color: #fff; }
.ws-bubble.talking { background: #fff8e6; }
.ws-bubble.talking::before { border-right-color: #fff8e6; }
.steps { list-style: none; display: flex; gap: 4px; padding: 0; margin: 12px 0 12px; }
.steps li { flex: 1; text-align: center; font-size: 12px; font-weight: 800; padding: 7px 0; border-radius: 10px; background: rgba(58, 36, 24, .06); color: var(--ink-soft); transition: all .3s; }
.steps li.done { background: var(--sage-pale); color: var(--sage-deep); }
.steps li.now { background: var(--honey); color: #3a2106; transform: translateY(-2px); box-shadow: 0 4px 10px rgba(227, 154, 31, .35); }
.feed-head { display: flex; justify-content: space-between; font-size: 12px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: var(--ink-faint); padding: 4px 2px 8px; }
.feed { list-style: none; margin: 0 -16px 0 -18px; padding: 2px 16px 18px 18px; flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 8px; overscroll-behavior: contain; mask-image: linear-gradient(180deg, #000 88%, transparent); -webkit-mask-image: linear-gradient(180deg, #000 88%, transparent); }
.fi { display: grid; grid-template-columns: 40px 1fr; gap: 8px; font-size: 13.5px; line-height: 1.42; animation: fin .45s cubic-bezier(.2, 1.1, .4, 1); }
@keyframes fin { from { opacity: 0; transform: translateY(-8px); } }
.fi time { font-family: var(--mono); font-size: 11.5px; color: var(--ink-faint); padding-top: 9px; text-align: right; font-variant-numeric: tabular-nums; }
.fi .fb { background: #fff; border-radius: 14px; padding: 8px 11px; box-shadow: 0 2px 8px rgba(110, 66, 24, .07); min-width: 0; }
.fi b { display: block; font-size: 13.5px; }
.fi p b { display: inline; font-size: inherit; color: var(--ink); }
.fi p { margin: 2px 0 0; color: var(--ink-soft); display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.fi.latest .fb { background: var(--honey-pale); box-shadow: 0 4px 14px rgba(227, 154, 31, .18); }
.fi.latest p { -webkit-line-clamp: 8; }
.fi.k-phase .fb { background: transparent; box-shadow: none; padding: 6px 2px; color: var(--ink-soft); font-weight: 800; font-size: 12.5px; letter-spacing: .02em; }
.fi.k-phase .fb::before { content: ""; display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 8px; background: var(--honey); vertical-align: 1px; }
.fi.k-phase.latest .fb { background: transparent; box-shadow: none; color: var(--ink); }
.fi.k-say .fb { background: #fff; border: 1.5px dashed rgba(227, 154, 31, .55); }
.fi.k-tests .fb { background: var(--sage-pale); }
.fi.k-tests.bad .fb { background: var(--rose-pale); }
.fi.k-done .fb { background: linear-gradient(135deg, #fff3d6, #ffe6b0); }
.fi img { width: 56px; height: 56px; border-radius: 12px; object-fit: cover; float: right; margin-left: 8px; }
.fi code { font-size: 11.5px; }
.diff { margin: 6px 0 0; font: 11px/1.45 var(--mono); background: var(--code); color: #f3e3cc; border-radius: 10px; padding: 7px 9px; overflow: hidden; white-space: pre-wrap; word-break: break-all; max-height: 120px; }
.diff .del { color: #f2a6b0; } .diff .add { color: #b9dfa0; }
.ws-right { min-width: 0; padding: 16px; background: #fbf3e6; }
.pane { position: relative; height: 100%; display: flex; flex-direction: column; border-radius: 20px; overflow: hidden; background: var(--code); box-shadow: 0 12px 30px rgba(36, 24, 18, .25); }
.pane-tabs { display: flex; gap: 2px; padding: 8px 8px 0; background: var(--code-bar); overflow-x: auto; scrollbar-width: none; min-height: 41px; }
.pane-tabs::-webkit-scrollbar { display: none; }
.pane-tabs button { font: 600 12.5px var(--mono); color: #c7ae93; padding: 8px 12px; border-radius: 10px 10px 0 0; white-space: nowrap; display: flex; align-items: center; gap: 6px; animation: fin .35s; }
.pane-tabs button:hover { color: #f3e3cc; }
.pane-tabs button.on { background: var(--code); color: #ffd98c; }
.pane-tabs .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--honey); animation: blink 1s infinite; }
.pane-tabs .sep { flex: 1; }
@keyframes blink { 50% { opacity: .25; } }
.pane-body { position: relative; flex: 1; min-height: 0; }
.view { position: absolute; inset: 0; display: none; }
.view.on { display: flex; }
.v-empty { flex-direction: column; align-items: center; justify-content: center; gap: 14px; color: #c7ae93; text-align: center; padding: 30px; }
.v-empty { background: radial-gradient(60% 60% at 50% 45%, #33231a, var(--code)); }
.v-empty .em-ico { font-size: 54px; line-height: 1; filter: drop-shadow(0 8px 18px rgba(0, 0, 0, .35)); }
.v-empty h4 { margin: 0; color: #ffd98c; font-size: 19px; }
.v-empty p { margin: 0; max-width: 380px; font-size: 15px; line-height: 1.5; }
.dots { display: flex; gap: 8px; }
.dots i { width: 10px; height: 10px; border-radius: 50%; background: var(--honey); animation: bounce 1.2s infinite ease-in-out; }
.dots i:nth-child(2) { animation-delay: .15s; } .dots i:nth-child(3) { animation-delay: .3s; }
@keyframes bounce { 0%, 80%, 100% { transform: translateY(0); opacity: .5; } 40% { transform: translateY(-8px); opacity: 1; } }
.v-picture { align-items: center; justify-content: center; padding: 24px; background: radial-gradient(90% 80% at 50% 40%, #fff9ee, #f4e2c6); }
.painting { margin: 0; display: flex; gap: 28px; align-items: center; max-width: 760px; }
.painting .canvas { position: relative; width: min(320px, 44vw); aspect-ratio: 1; flex: none; border-radius: 26px; background: #fffdf7; box-shadow: 0 18px 40px rgba(110, 66, 24, .22), 0 0 0 10px #fff; overflow: hidden; }
.painting .canvas img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; opacity: 0; transform: scale(1.04); filter: blur(10px) saturate(.6); transition: opacity 1.4s, transform 1.6s, filter 1.6s; }
.painting.painted .canvas img { opacity: 1; transform: none; filter: none; }
.wash { position: absolute; inset: -20%; background: radial-gradient(40% 40% at 30% 35%, rgba(242, 181, 68, .55), transparent 70%), radial-gradient(35% 35% at 70% 60%, rgba(228, 111, 126, .4), transparent 70%), radial-gradient(40% 40% at 50% 80%, rgba(141, 184, 160, .45), transparent 70%); animation: wash 3.2s ease-in-out infinite alternate; filter: blur(8px); }
.painting.painted .wash { opacity: 0; transition: opacity 1.2s; }
@keyframes wash { to { transform: rotate(25deg) scale(1.15); } }
.painting figcaption { color: var(--ink); font-size: 15px; line-height: 1.5; }
.painting figcaption code { background: rgba(58, 36, 24, .08); }
.painting q { display: block; margin: 12px 0; font-size: 17px; font-weight: 600; color: var(--ink-soft); font-style: italic; text-wrap: pretty; }
.paint-state { display: inline-block; font-size: 12.5px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: var(--honey-deep); }
.v-code { flex-direction: column; }
.code { flex: 1; min-height: 0; overflow: auto; padding: 12px 0 18px; font: 12.5px/1.55 var(--mono); color: #f3e3cc; scrollbar-color: #5a4334 transparent; }
.lines { counter-reset: ln; }
.ln { position: relative; padding: 0 18px 0 58px; min-height: 1.55em; white-space: pre-wrap; word-break: break-word; counter-increment: ln; }
.ln::before { content: counter(ln); position: absolute; left: 0; width: 42px; text-align: right; color: #6b5444; user-select: none; }
.ln.flash { background: rgba(141, 184, 160, .18); box-shadow: inset 3px 0 0 #8db8a0; }
.cur { display: inline-block; width: 7px; height: 14px; background: #ffd98c; vertical-align: -2px; margin-left: 1px; animation: blink .8s infinite; }
.k-cm { color: #8c7766; font-style: italic; } .k-st { color: #b9dfa0; } .k-nu { color: #f7a76c; } .k-kw { color: #ffcf6e; }
.k-tg { color: #f2a6b0; } .k-at { color: #e9c48f; } .k-fn { color: #9fc8f0; } .k-br { color: #ffd98c; font-weight: 700; }
.k-pr { color: #9fc8f0; } .k-sel { color: #f2a6b0; }
.code-meta { display: flex; justify-content: space-between; gap: 12px; font: 11.5px var(--mono); color: #a58c74; padding: 7px 14px 8px; background: var(--code-bar); white-space: nowrap; overflow: hidden; }
.v-bench { gap: 22px; padding: 20px; background: radial-gradient(90% 80% at 30% 30%, #fffaf0, #f3e3c9); color: var(--ink); overflow: auto; }
.bench-shots { display: flex; gap: 14px; flex: none; }
.bench-shots figure { margin: 0; text-align: center; }
.bench-shots figcaption { font-size: 12.5px; font-weight: 750; color: var(--ink-soft); margin-top: 8px; }
.mini-phone { display: block; position: relative; width: 168px; aspect-ratio: 412 / 915; border-radius: 22px; padding: 5px; background: #2b1d14; box-shadow: 0 14px 30px rgba(58, 36, 24, .28); cursor: zoom-in; overflow: hidden; }
.mini-phone img { display: block; width: 100%; height: 100%; object-fit: cover; border-radius: 17px; background: #fff7ec; transition: opacity .5s, filter .5s; }
.mini-phone.pending img { opacity: .0; }
.mini-phone.pending::after { content: ""; position: absolute; inset: 5px; border-radius: 17px; background: linear-gradient(180deg, transparent 0 42%, rgba(242, 181, 68, .55) 50%, transparent 58%) 0 0 / 100% 300%, #fff7ec; animation: scan 1.3s linear infinite; }
@keyframes scan { from { background-position: 0 100%, 0 0; } to { background-position: 0 -100%, 0 0; } }
.bench-results { flex: 1; min-width: 0; font-size: 14px; }
.run-head { display: flex; align-items: center; gap: 8px; font-weight: 850; font-size: 16px; margin-bottom: 4px; }
.run-sub { font-size: 12.5px; color: var(--ink-soft); margin: 0 0 12px; }
.checks { list-style: none; margin: 0 0 12px; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.checks li { display: flex; gap: 9px; align-items: flex-start; background: rgba(255, 255, 255, .7); border-radius: 12px; padding: 7px 10px; line-height: 1.38; }
.checks li i { flex: none; width: 20px; height: 20px; border-radius: 50%; display: grid; place-items: center; font-style: normal; font-size: 12px; font-weight: 900; background: var(--sage-pale); color: var(--sage-deep); }
.checks li.wait i { background: transparent; border: 2.5px solid rgba(58, 36, 24, .15); border-top-color: var(--honey-deep); animation: spin .8s linear infinite; }
.checks li.bad i { background: var(--rose-pale); color: #b3374a; }
.checks li small { display: block; color: var(--ink-faint); font-size: 12px; }
.checks li code { font-size: 12px; }
.checks .grp { background: none; padding: 6px 0 0; font-size: 11.5px; font-weight: 850; letter-spacing: .08em; text-transform: uppercase; color: var(--ink-faint); }
@keyframes spin { to { transform: rotate(360deg); } }
.looking { display: inline-flex; gap: 6px; align-items: center; font-size: 12.5px; font-weight: 800; color: #3a2106; background: var(--honey); border-radius: 999px; padding: 4px 10px; margin-bottom: 10px; }
.bench-note { font-size: 12px; color: var(--ink-faint); margin: 0; }
.done-card { position: absolute; z-index: 5; left: 50%; bottom: 20px; transform: translateX(-50%); width: min(620px, calc(100% - 32px)); display: flex; gap: 18px; padding: 18px; border-radius: 24px; background: var(--card); color: var(--ink); box-shadow: 0 24px 60px rgba(36, 24, 18, .4), 0 0 0 2000px rgba(36, 24, 18, .32); animation: pop .55s cubic-bezier(.3, 1.4, .5, 1); }
@keyframes pop { from { transform: translateX(-50%) scale(.85); opacity: 0; } }
.done-card > img { width: 118px; flex: none; align-self: flex-start; border-radius: 16px; box-shadow: 0 6px 16px rgba(0, 0, 0, .14); }
.done-card h3 { margin: 4px 0 6px; font-size: 22px; }
.done-card .said { margin: 0 0 8px; font-size: 14.5px; line-height: 1.45; color: var(--ink-soft); }
.done-card .how { margin: 0 0 12px; font-size: 13.5px; line-height: 1.45; color: var(--ink-soft); }
.done-card .btns { display: flex; flex-wrap: wrap; gap: 8px; }
.done-card .btn { min-height: 44px; padding: 10px 16px; font-size: 15px; }
.done-x { position: absolute; top: 8px; right: 10px; width: 34px; height: 34px; border-radius: 50%; font-size: 22px; color: var(--ink-soft); }
.done-x:hover { background: rgba(58, 36, 24, .07); }

/* ---------- stats ---------- */
.stats { display: grid; grid-template-columns: repeat(6, 1fr); gap: 14px; margin-top: 40px; }
.stat { background: var(--card); border-radius: 22px; padding: 20px 18px; box-shadow: 0 4px 16px rgba(110, 66, 24, .08); border: 1px solid rgba(58, 36, 24, .05); }
.stat b { display: block; font-size: clamp(28px, 2.6vw, 38px); line-height: 1; letter-spacing: -.02em; font-weight: 850; margin-bottom: 8px; font-variant-numeric: tabular-nums; }
.stat:nth-child(1) b { color: var(--honey-deep); } .stat:nth-child(2) b { color: var(--sage-deep); } .stat:nth-child(4) b { color: var(--sage-deep); } .stat:nth-child(6) b { color: var(--rose); }
.stat span { font-size: 14px; color: var(--ink-soft); line-height: 1.4; display: block; }

/* ---------- try ---------- */
.try-in { display: grid; grid-template-columns: 1fr 420px; grid-template-areas: "head phone" "more phone"; grid-template-rows: auto 1fr; column-gap: 64px; align-items: start; }
.try-head { grid-area: head; align-self: end; }
.try-more { grid-area: more; }
.try-phone { grid-area: phone; align-self: center; }
.seg { display: inline-flex; background: rgba(58, 36, 24, .08); border-radius: 14px; padding: 4px; margin-bottom: 26px; }
.seg button { padding: 9px 16px; border-radius: 11px; font-weight: 750; font-size: 15px; color: var(--ink-soft); }
.seg button.on { background: var(--card); color: var(--ink); box-shadow: 0 2px 8px rgba(110, 66, 24, .12); }
.mirror { display: flex; gap: 18px; align-items: flex-start; background: rgba(255, 250, 243, .75); border-radius: 26px; padding: 18px 20px 16px 12px; box-shadow: 0 6px 20px rgba(110, 66, 24, .08); }
.mirror-bear { width: 128px; flex: none; aspect-ratio: 420 / 510; margin-top: 14px; }
.mirror-side { flex: 1; min-width: 0; }
.mirror-bubble { position: relative; background: #fff; border-radius: 18px; padding: 11px 14px; font-weight: 700; font-size: 16px; line-height: 1.4; box-shadow: 0 4px 14px rgba(110, 66, 24, .1); transition: background .3s; }
.mirror-bubble::before { content: ""; position: absolute; left: -7px; top: 18px; border: 7px solid transparent; border-left: 0; border-right-color: #fff; }
.mirror-bubble.talking { background: #fff8e6; } .mirror-bubble.talking::before { border-right-color: #fff8e6; }
.mirror-note { font-size: 13.5px; color: var(--ink-soft); margin: 10px 0 8px; line-height: 1.45; }
.bridge-log { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; min-height: 96px; max-height: 150px; overflow: hidden; }
.bridge-log li { font: 12px/1.4 var(--mono); background: var(--code); color: #f3e3cc; border-radius: 9px; padding: 5px 9px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; animation: fin .35s; }
.bridge-log li b { color: #ffd98c; font-weight: 600; }
.bridge-log li.empty { background: rgba(58, 36, 24, .06); color: var(--ink-faint); font-family: var(--font); font-size: 13px; }
.abilities { margin-top: 18px; background: rgba(255, 250, 243, .75); border-radius: 20px; padding: 14px 18px; }
.abilities summary { cursor: pointer; font-weight: 800; font-size: 15.5px; }
.abilities ul { list-style: none; margin: 12px 0 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.abilities li { display: grid; grid-template-columns: 150px 1fr; gap: 10px; font-size: 14px; line-height: 1.45; color: var(--ink-soft); }
.abilities li code { justify-self: start; align-self: start; color: var(--ink); }
.abilities .tt li { grid-template-columns: 150px 1fr; }
.try-phone { display: flex; flex-direction: column; align-items: center; }
.phone { position: relative; width: 384px; padding: 14px; border-radius: 58px; background: linear-gradient(160deg, #3b2a20, #1f1510); box-shadow: 0 40px 80px rgba(58, 36, 24, .35), inset 0 0 0 2px rgba(255, 255, 255, .08); transition: transform .2s; }
.phone.buzz { animation: buzz .32s linear 2; }
@keyframes buzz { 25% { transform: translateX(-3px) rotate(-.6deg); } 75% { transform: translateX(3px) rotate(.6deg); } }
.phone-screen { position: relative; width: 100%; aspect-ratio: 412 / 880; border-radius: 44px; overflow: hidden; background: #fff7ec; }
.phone-screen iframe { position: absolute; left: 0; top: 40px; width: 100%; height: calc(100% - 40px); border: 0; background: #fff7ec; transform-origin: 0 0; }
.phone-poster { position: absolute; left: 0; top: 40px; width: 100%; height: calc(100% - 40px); object-fit: cover; object-position: top; transition: opacity .5s; pointer-events: none; }
.status { position: absolute; z-index: 3; left: 0; right: 0; top: 0; height: 40px; display: flex; align-items: center; justify-content: space-between; padding: 4px 28px 0 34px; background: #fdf3e2; font: 700 14px var(--font); color: var(--ink); }
.sig { display: flex; align-items: flex-end; gap: 2px; height: 12px; }
.sig i { width: 3px; background: var(--ink); border-radius: 1px; }
.sig i:nth-child(1) { height: 4px; } .sig i:nth-child(2) { height: 6px; } .sig i:nth-child(3) { height: 9px; } .sig i:nth-child(4) { height: 12px; }
.sig b { width: 22px; height: 11px; margin-left: 6px; border-radius: 3px; border: 1.5px solid var(--ink); background: linear-gradient(90deg, var(--ink) 70%, transparent 70%) 1px 1px / calc(100% - 2px) calc(100% - 2px) no-repeat; }
.phone-poster.gone { opacity: 0; }
.island { position: absolute; top: 9px; left: 50%; width: 92px; height: 26px; margin-left: -46px; border-radius: 14px; background: #120c09; }
.phone-cap { font-size: 13.5px; color: var(--ink-faint); margin: 18px 0 0; text-align: center; }

/* ---------- how ---------- */
.flow { display: grid; grid-template-columns: 1fr 34px 1.05fr 34px 1.5fr 34px 1fr 34px 1fr; align-items: stretch; gap: 0; margin: 10px 0 64px; }
.node { position: relative; background: var(--card); border-radius: 24px; padding: 20px 18px 18px; box-shadow: 0 6px 22px rgba(110, 66, 24, .09); border-top: 5px solid var(--c, var(--honey)); display: flex; flex-direction: column; }
.node .ico { font-size: 28px; line-height: 1; }
.node h3 { margin: 10px 0 6px; font-size: 19px; letter-spacing: -.01em; }
.node p { margin: 0 0 10px; font-size: 14.5px; line-height: 1.5; color: var(--ink-soft); }
.node p.small { font-size: 13px; }
.node p.pre { margin: 0; font-weight: 750; color: var(--ink); font-size: 14px; }
.node .model { margin-top: auto; align-self: flex-start; font-size: 12px; background: var(--honey-pale); color: #8a5a12; }
.node-sub { display: flex; flex-direction: column; gap: 6px; margin: 4px 0 12px; }
.node-sub:last-child { margin-bottom: 0; }
.node-sub span { font-size: 12.5px; font-weight: 700; background: rgba(58, 36, 24, .05); border-radius: 10px; padding: 6px 9px; }
.loop { width: 100%; max-width: 300px; margin: 4px auto 6px; }
.loop .st rect { fill: #fff3d6; stroke: #f2b544; stroke-width: 1.5; }
.loop text { font: 800 14px var(--font); fill: var(--ink); text-anchor: middle; }
.loop text.mid { font-weight: 700; font-size: 12px; fill: var(--ink-soft); }
.arrow { position: relative; display: flex; align-items: center; justify-content: center; }
.arrow::before { content: ""; position: absolute; left: 4px; right: 8px; top: 50%; height: 2.5px; background: var(--honey); border-radius: 2px; }
.arrow::after { content: ""; position: absolute; right: 3px; top: 50%; margin-top: -6px; border: 6px solid transparent; border-right: 0; border-left: 8px solid var(--honey); }
.arrow em { display: none; position: absolute; font-style: normal; font-size: 11px; font-weight: 800; color: var(--ink-faint); white-space: nowrap; }
.cols { display: grid; grid-template-columns: 1fr; gap: 56px; }
.h3 { font-size: 26px; margin: 0 0 18px; letter-spacing: -.015em; }
.safety { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; }
.card { background: var(--card); border-radius: 22px; padding: 18px 20px; box-shadow: 0 4px 16px rgba(110, 66, 24, .07); }
.card h4 { margin: 0 0 6px; font-size: 17px; }
.card p { margin: 0; font-size: 14.5px; line-height: 1.5; color: var(--ink-soft); }
.stack { list-style: none; margin: 0; display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: repeat(var(--rows), auto); grid-auto-flow: column; column-gap: 44px; background: var(--card); border-radius: 22px; box-shadow: 0 4px 16px rgba(110, 66, 24, .07); padding: 10px 26px; }
.stack li.colend { border-bottom: 0; }
.stack li { display: flex; gap: 14px; padding: 11px 0; border-bottom: 1px solid var(--line); }
.stack li:last-child { border-bottom: 0; }
.si { width: 34px; height: 34px; flex: none; border-radius: 11px; display: grid; place-items: center; background: var(--honey-pale); font-size: 17px; }
.stack b { font-size: 15.5px; margin-right: 8px; }
.stack code { font-size: 11.5px; white-space: nowrap; }
.stack p { margin: 2px 0 0; font-size: 13.5px; color: var(--ink-soft); line-height: 1.45; }

/* ---------- footer ---------- */
.foot { background: linear-gradient(180deg, #f8e7cf, #f2d2a6); padding: 56px 0 64px; }
.foot-in { display: flex; align-items: center; gap: 28px; }
.foot-bear { width: 128px; flex: none; aspect-ratio: 420 / 510; }
.foot-title { margin: 0; font-weight: 900; font-size: 24px; letter-spacing: -.02em; }
.foot-by { margin: 2px 0 0; font-size: 20px; color: var(--ink-soft); font-weight: 650; }
.foot .fine { max-width: 640px; color: #8f6f55; }

/* ---------- zoom ---------- */
.zoom { position: fixed; inset: 0; z-index: 80; background: rgba(36, 22, 12, .72); backdrop-filter: blur(4px); display: grid; place-items: center; padding: 24px; animation: fade .2s; }
@keyframes fade { from { opacity: 0; } }
.zoom img { max-height: calc(100vh - 48px); max-width: 100%; border-radius: 26px; box-shadow: 0 30px 80px rgba(0, 0, 0, .4); background: #fff7ec; }
.zoom-x { position: absolute; top: 16px; right: 18px; width: 46px; height: 46px; border-radius: 50%; background: rgba(255, 250, 243, .92); font-size: 28px; line-height: 1; }

/* ---------- responsive ---------- */
@media (max-width: 1180px) {
  .stats { grid-template-columns: repeat(3, 1fr); }
  .flow { grid-template-columns: 1fr; max-width: 620px; margin-left: auto; margin-right: auto; }
  .arrow { height: 40px; }
  .arrow::before { left: 50%; right: auto; top: 4px; bottom: 9px; width: 2.5px; height: auto; margin-left: -1px; }
  .arrow::after { left: 50%; right: auto; top: auto; bottom: 2px; margin: 0 0 0 -6px; border: 6px solid transparent; border-bottom: 0; border-top: 8px solid var(--honey); }
  .arrow em { display: block; top: 50%; transform: translateY(-50%); left: calc(50% + 14px); }
}
@media (max-width: 1080px) {
  .safety { grid-template-columns: 1fr 1fr; }
  .pl-body { grid-template-columns: 320px 1fr; }
  .try-in { grid-template-columns: 1fr; grid-template-areas: "head" "phone" "more"; row-gap: 36px; }
  .try-head .seg { margin-bottom: 0; }
}
@media (max-width: 860px) {
  .hero-in { grid-template-columns: 1fr; gap: 0; min-height: 0; padding: 12px 0 48px; }
  .hero-bear { order: -1; padding-top: 64px; }
  .bear-box { width: min(300px, 70vw); }
  .bubble { left: 50%; top: 0; transform: translate(-50%, 8px) scale(.96); max-width: min(300px, 86vw); text-align: center; border-radius: 20px; }
  .bubble.show { transform: translate(-50%, 0); }
  .hero h1 { margin-top: 10px; }
  .nav-links { display: none; }
  .pl-bar { flex-wrap: wrap; gap: 10px 12px; padding: 12px 14px; }
  .pl-track { order: 5; flex-basis: 100%; }
  .pl-meta { margin-left: auto; flex-direction: column; align-items: flex-end; gap: 2px; }
  .pl-cost { flex-direction: row; align-items: baseline; gap: 5px; min-width: 0; }
  .pl-cost b { font-size: 14px; }
  .pl-req { flex-direction: column; gap: 4px; padding: 12px 16px; }
  .pl-body { display: flex; flex-direction: column; height: auto; }
  .ws-left { border-right: 0; border-bottom: 1px solid var(--line); padding: 12px 14px 0; }
  .ws-bear-row { min-height: 118px; }
  .ws-bear { width: 86px; }
  .feed { height: 300px; flex: none; margin: 0 -14px; padding: 2px 14px 16px; }
  .ws-right { padding: 12px; }
  .pane { height: 560px; }
  .v-bench { flex-direction: column; align-items: stretch; gap: 16px; padding: 16px; }
  .bench-shots { justify-content: center; }
  .mini-phone { width: min(150px, 38vw); }
  .painting { flex-direction: column; gap: 16px; text-align: center; }
  .painting .canvas { width: min(240px, 60vw); }
  .painting q { font-size: 15px; }
  .done-card { flex-direction: column; gap: 10px; bottom: 12px; padding: 16px; }
  .done-card > img { display: none; }
  .safety { grid-template-columns: 1fr; }
  .stack { grid-template-columns: 1fr; grid-template-rows: none; grid-auto-flow: row; padding: 8px 18px; }
  .stack li.colend { border-bottom: 1px solid var(--line); }
}
@media (max-width: 560px) {
  body { font-size: 16px; }
  .wrap { width: calc(100% - 32px); }
  .stats { grid-template-columns: 1fr 1fr; gap: 10px; }
  .stat { padding: 16px 14px; border-radius: 18px; }
  .stat span { font-size: 13px; }
  .chip { min-height: 40px; padding: 7px 12px; font-size: 14px; }
  .player { border-radius: 22px; margin: 0 -6px; }
  .steps li { font-size: 11px; }
  .code { font-size: 11.5px; }
  .ln { padding: 0 12px 0 44px; }
  .ln::before { width: 32px; }
  .mirror { flex-direction: column; align-items: center; padding: 16px; }
  .mirror-bear { width: 110px; margin-top: 0; }
  .mirror-bubble::before { display: none; }
  .mirror-side { width: 100%; }
  .bridge-log { min-height: 0; }
  .abilities li, .abilities .tt li { grid-template-columns: 1fr; gap: 2px; }
  .phone { width: min(340px, 100%); padding: 11px; border-radius: 50px; }
  .phone-screen { border-radius: 40px; }
  .foot-in { flex-direction: column; text-align: center; }
  .foot .fine { margin-left: auto; margin-right: auto; }
}
@media (prefers-reduced-motion: reduce) {
  html { scroll-behavior: auto; }
  .sky i, .wash, .dots i { animation: none; }
}
`;

// ---------- client code (serialized into assets/site.js; must not use anything from this module) ----------
function client() {
  'use strict';
  var S = window.SHOWCASE;
  var Kit = window.BearKit || {};
  var Bear = Kit.Bear;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
  var clamp = function (x, a, b) { return Math.max(a, Math.min(b, x)); };
  var reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- bears: shared eye-following and pausing when off screen ----------
  var bears = [];
  function addBear(el) {
    if (!Bear || !el) return null;
    var b;
    try { b = new Bear(el, { fur: true }); } catch (e) { console.error(e); return null; }
    var rec = { b: b, el: el, on: true };
    bears.push(rec);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (ents) { ents.forEach(function (e) { setRunning(rec, e.isIntersecting); }); }, { rootMargin: '160px' }).observe(el);
    }
    return b;
  }
  function setRunning(rec, on) {
    var b = rec.b;
    if (rec.on === on || typeof b.loop !== 'function' || !('raf' in b)) return;
    rec.on = on;
    try {
      if (on) { b.running = true; b.last = performance.now(); b.raf = requestAnimationFrame(b.loop); }
      else { b.running = false; cancelAnimationFrame(b.raf); }
    } catch (e) {}
  }
  function look(e) { for (var i = 0; i < bears.length; i++) if (bears[i].on) bears[i].b.lookAtPoint(e.clientX, e.clientY); }
  addEventListener('pointermove', look, { passive: true });
  addEventListener('pointerdown', look, { passive: true });

  // A pretend voice so the mouth moves while a bubble is "spoken".
  function talk(b, ms) {
    if (!b) return;
    var end = performance.now() + ms;
    var id = (b.__talk = (b.__talk || 0) + 1);
    (function step() {
      if (b.__talk !== id) return;
      var now = performance.now();
      if (now > end) { b.voice(0, 0.5); return; }
      var t = now / 1000;
      var syl = Math.max(0, Math.sin(t * 13.7)) * (0.6 + 0.4 * Math.sin(t * 3.3 + 1));
      b.voice(0.12 + syl * 0.62, 0.35 + 0.3 * Math.sin(t * 2.1));
      requestAnimationFrame(step);
    })();
  }
  function speak(b, bubble, html, opts) {
    opts = opts || {};
    if (!bubble) return;
    bubble.innerHTML = html;
    bubble.classList.add('show', 'talking');
    var text = bubble.textContent || '';
    var ms = clamp(text.length * 55, 900, 4800);
    talk(b, ms);
    clearTimeout(bubble.__t1); clearTimeout(bubble.__t2);
    bubble.__t1 = setTimeout(function () { bubble.classList.remove('talking'); }, ms);
    if (opts.hide !== false) bubble.__t2 = setTimeout(function () { bubble.classList.remove('show'); }, ms + 2600);
  }

  // ---------- nav ----------
  var nav = $('#nav');
  var onScroll = function () { nav.classList.toggle('scrolled', scrollY > 8); };
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // ---------- hero ----------
  (function hero() {
    var box = $('#heroBear');
    var bubble = $('#heroBubble');
    var b = addBear(box);
    if (!b) return;
    var LINES = {
      wave: 'Hello there! I’m Ignacious.', dance: '♪ Honey, honey… ♪', celebrate: 'Hooray!', hug: 'Come here, you.',
      love: 'Aww. 💛', silly: 'Hehe!', surprised: 'Oh! You startled me.', sleepy: 'Five more minutes…', building: 'Hard hat on. Let’s make something.',
    };
    var modeTimer;
    function setMode(m, ms) {
      clearTimeout(modeTimer);
      b.setMode(m);
      $$('[data-bear^="mode:"]').forEach(function (c) { c.classList.toggle('on', c.dataset.bear === 'mode:' + m); });
      modeTimer = setTimeout(function () { b.setMode('idle'); $$('[data-bear^="mode:"]').forEach(function (c) { c.classList.remove('on'); }); }, ms);
    }
    var OUTFITS = [
      { label: 'Dapper', head: '<g transform="rotate(-8 0 -182)"><ellipse cx="2" cy="-182" rx="70" ry="14" fill="#2b201c"/><path d="M-40 -184 C-42 -214 -40 -238 -37 -250 C-14 -259 18 -259 41 -250 C44 -238 46 -214 44 -184 Z" fill="#3a2b26"/><path d="M-41 -203 L45 -203 L44 -186 L-40 -186 Z" fill="#e46f7e"/><ellipse cx="2" cy="-251" rx="39" ry="7" fill="#4a3832"/><ellipse cx="-22" cy="-230" rx="7" ry="15" fill="#ffffff" opacity=".12"/></g><circle cx="44" cy="-92" r="27" fill="#ffffff" fill-opacity=".12" stroke="#d9a441" stroke-width="4.5"/><path d="M70 -84 C86 -60 80 -30 94 -4" fill="none" stroke="#d9a441" stroke-width="2.4" stroke-dasharray="1 4" stroke-linecap="round"/>', neck: '<path d="M-4 42 L-52 18 C-60 34 -60 56 -52 70 Z" fill="#e46f7e"/><path d="M4 42 L52 18 C60 34 60 56 52 70 Z" fill="#e46f7e"/><circle cx="-30" cy="36" r="3.2" fill="#ffffff" opacity=".7"/><circle cx="-38" cy="52" r="3.2" fill="#ffffff" opacity=".7"/><circle cx="30" cy="36" r="3.2" fill="#ffffff" opacity=".7"/><circle cx="38" cy="52" r="3.2" fill="#ffffff" opacity=".7"/><rect x="-13" y="29" width="26" height="26" rx="9" fill="#c9566a"/>' },
      { label: 'Party', head: '<g transform="rotate(16 36 -186)"><path d="M-8 -184 L36 -276 L80 -184 Z" fill="#7d8fd6"/><path d="M6 -213 L66 -213 L72 -200 L0 -200 Z" fill="#ffd25e"/><path d="M21 -244 L51 -244 L57 -232 L15 -232 Z" fill="#ffd25e"/><ellipse cx="36" cy="-184" rx="46" ry="7" fill="#5e6fb8"/><circle cx="36" cy="-278" r="12" fill="#e46f7e"/></g>' },
    ];
    var outfitAt = -1;
    var outfitChip = $('[data-bear="outfit"]');
    if (typeof b.setOutfit === 'function' && outfitChip) outfitChip.classList.remove('hidden');
    $$('[data-bear]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var p = btn.dataset.bear.split(':');
        var kind = p[0], name = p[1];
        if (kind === 'act') { b.act(name); speak(b, bubble, esc(LINES[name] || '')); }
        else if (kind === 'mood') { b.setMood(name, 6000); speak(b, bubble, esc(LINES[name] || '')); }
        else if (kind === 'mode') { setMode(name, name === 'sleepy' ? 6000 : 7000); speak(b, bubble, esc(LINES[name] || '')); }
        else if (kind === 'outfit') {
          outfitAt = outfitAt + 1 >= OUTFITS.length ? -1 : outfitAt + 1;
          var o = OUTFITS[outfitAt] || null;
          try { b.setOutfit(o); } catch (e) {}
          b.act('spin');
          btn.classList.toggle('on', !!o);
          btn.textContent = o ? '🎩 Outfit: ' + o.label : '🎩 Outfit';
          speak(b, bubble, esc(o ? (o.label === 'Dapper' ? 'Pennyworth the Third, at your service.' : 'Is it someone’s birthday?') : 'Back to my scarf.'));
        }
      });
    });
    var pokes = ['giggle', 'wave', 'hug', 'bounce', 'giggle', 'shrug'];
    box.addEventListener('click', function () { b.act(pokes[Math.floor(Math.random() * pokes.length)]); });
    setTimeout(function () { b.act('wave'); speak(b, bubble, 'Hi! I’m <b>Ignacious</b>.'); }, 700);
  })();

  // ---------- code highlighting (tokens never cross a line) ----------
  function tokenize(text, file) {
    var out = [];
    function push(c, s) { if (s) out.push([c, s]); }
    function scan(src, re, classes) {
      var last = 0, m;
      re.lastIndex = 0;
      while ((m = re.exec(src))) {
        if (!m[0]) { re.lastIndex++; continue; }
        if (m.index > last) push('', src.slice(last, m.index));
        var i = 1;
        while (i < m.length && m[i] === undefined) i++;
        push(classes[i - 1] || '', m[0]);
        last = re.lastIndex;
      }
      if (last < src.length) push('', src.slice(last));
    }
    var JS = /(\/\*[\s\S]*?\*\/|\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\[\s\S])*`)|\b(\d+(?:\.\d+)?)\b|\b(var|let|const|function|return|if|else|for|while|do|await|async|new|class|switch|case|break|continue|try|catch|finally|throw|typeof|instanceof|this|null|undefined|true|false|default|delete)\b|\b(bear|tools)\b(?=\.)|([A-Za-z_$][\w$]*)(?=\s*\()/g;
    var CSS = /(\/\*[\s\S]*?\*\/)|("[^"\n]*"|'[^'\n]*')|(@[\w-]+)|(--[\w-]+)|([\w-]+)(?=\s*:[^{};]*[;}])|(#[0-9a-fA-F]{3,8}\b|(?:^|(?<=[\s:(,]))-?\d*\.?\d+(?:px|rem|em|%|s|ms|vh|vw|deg|fr|dvh|svh)?)|([.#][A-Za-z][\w-]*|::?[\w-]+)/g;
    var JSON_ = /("(?:[^"\\]|\\.)*")(?=\s*:)|("(?:[^"\\]|\\.)*")|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g;
    var ATTR = /([\w:@.-]+)(?==)|("[^"]*"|'[^']*')/g;
    function markup(src) {
      var re = /(<!--[\s\S]*?-->)|(<!doctype[^>]*>)|(<\/?)([A-Za-z][\w-]*)([^>]*?)(\/?>)/gi, last = 0, m;
      while ((m = re.exec(src))) {
        if (m.index > last) push('', src.slice(last, m.index));
        if (m[1] || m[2]) push('cm', m[0]);
        else { push('', m[3]); push('tg', m[4]); scan(m[5], ATTR, ['at', 'st']); push('', m[6]); }
        last = re.lastIndex;
      }
      if (last < src.length) push('', src.slice(last));
    }
    if (/\.json$/.test(file)) scan(text, JSON_, ['at', 'st', 'nu', 'kw']);
    else if (/\.js$/.test(file)) scan(text, JS, ['cm', 'st', 'nu', 'kw', 'br', 'fn']);
    else if (/\.css$/.test(file)) scan(text, CSS, ['cm', 'st', 'kw', 'at', 'pr', 'nu', 'sel']);
    else {
      var re = /(<style[^>]*>)([\s\S]*?)(<\/style>)|(<script[^>]*>)([\s\S]*?)(<\/script>)/gi, last = 0, m;
      while ((m = re.exec(text))) {
        markup(text.slice(last, m.index));
        if (m[1]) { markup(m[1]); scan(m[2], CSS, ['cm', 'st', 'kw', 'at', 'pr', 'nu', 'sel']); markup(m[3]); }
        else { markup(m[4]); scan(m[5], JS, ['cm', 'st', 'nu', 'kw', 'br', 'fn']); markup(m[6]); }
        last = re.lastIndex;
      }
      markup(text.slice(last));
    }
    var lines = [[]];
    out.forEach(function (tk) {
      var parts = tk[1].split('\n');
      parts.forEach(function (p, j) {
        if (j > 0) lines.push([]);
        if (p) lines[lines.length - 1].push([tk[0], p]);
      });
    });
    return lines;
  }
  function tokHtml(c, s) { return c ? '<span class="k-' + c + '">' + esc(s) + '</span>' : esc(s); }

  // ---------- the build replay ----------
  (function replay() {
    var B = S.build;
    var root = $('#player');
    if (!root || !B) return;
    var D = B.duration;
    var PHASES = ['planning', 'painting', 'writing', 'testing', 'reviewing', 'ready'];
    var PH_COLOR = { planning: '#c9a27c', painting: '#e46f7e', writing: '#f2b544', testing: '#8db8a0', reviewing: '#7d8fd6', ready: '#3d7656' };
    var playBtn = $('#plPlay'), track = $('#plTrack'), fill = $('#plFill'), thumb = $('#plThumb');
    var timeEl = $('#plTime'), costEl = $('#plCost');
    var bubble = $('#wsBubble'), feedEl = $('#feed'), feedCount = $('#feedCount');
    var tabsEl = $('#paneTabs'), codeEl = $('#code'), linesEl = $('#codeLines');
    var metaL = $('#codeMetaL'), metaR = $('#codeMetaR');
    var doneCard = $('#doneCard');
    var wsBear = addBear($('#wsBear'));
    var fmt = function (ms) { var s = Math.round(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
    var kb = function (n) { return (n / 1024).toFixed(1) + ' KB'; };
    var md = function (s) { return esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>'); };

    // timeline track
    var segs = $('#plSegs'), ticks = $('#plTicks');
    B.phases.forEach(function (p, i) {
      var end = i + 1 < B.phases.length ? B.phases[i + 1].t : D;
      var w = Math.max(0, (end - p.t) / D * 100);
      if (w > 0) segs.insertAdjacentHTML('beforeend', '<i style="width:' + w + '%;background:' + (PH_COLOR[p.phase] || '#ccc') + '"></i>');
    });
    var first = B.phases.length ? B.phases[0].t / D * 100 : 0;
    if (first > 0) segs.insertAdjacentHTML('afterbegin', '<i style="width:' + first + '%"></i>');
    B.thoughts.forEach(function (th) { ticks.insertAdjacentHTML('beforeend', '<i style="left:' + (th.t / D * 100) + '%"></i>'); });
    if (B.image) ticks.insertAdjacentHTML('beforeend', '<i class="big rose" title="Painted" style="left:' + (B.image.t / D * 100) + '%"></i>');
    B.tests.forEach(function (r) { ticks.insertAdjacentHTML('beforeend', '<i class="big" title="Test run ' + r.run + '" style="left:' + (r.t / D * 100) + '%"></i>'); });
    if (B.done) ticks.insertAdjacentHTML('beforeend', '<i class="big honey" title="Ready" style="left:' + (B.done.t / D * 100) + '%"></i>');

    // feed items
    var feed = [];
    var ORDER = { image: 0, files: 0, tests: 0, edit: 0, phase: 1, say: 2, thought: 3, done: 4 };
    B.phases.forEach(function (p) { feed.push({ t: p.t, k: 'phase', title: p.text }); });
    B.thoughts.forEach(function (th) { feed.push({ t: th.t, k: 'thought', title: th.title, text: th.text }); });
    if (B.narration) feed.push({ t: B.narration.t, k: 'say', title: S.bearShort + ' says', html: md(B.narration.text) });
    if (B.image) feed.push({ t: B.image.t, k: 'image', title: 'Painted ' + B.image.name, img: B.image.src, text: B.image.prompt ? '“' + B.image.prompt + '”' : '' });
    if (B.filesSavedAt != null) feed.push({ t: B.filesSavedAt, k: 'files', title: 'Saved ' + B.files.length + ' files', text: B.files.map(function (f) { return f.path + ' · ' + kb(f.bytes); }).join('  ·  ') });
    B.tests.forEach(function (r) {
      var ui = r.tests.filter(function (x) { return x.ok; }).length, ab = r.toolTests.filter(function (x) { return x.ok; }).length;
      feed.push({ t: r.t, k: 'tests', bad: !r.pass, title: (r.pass ? '✅ ' : '🔧 ') + 'Test run ' + r.run + ': ' + (r.pass ? 'everything passed' : 'found things to fix'), text: ui + '/' + r.tests.length + ' UI tests · ' + ab + '/' + r.toolTests.length + ' ability tests · ' + (r.console.length ? r.console.length + ' console messages' : 'no console errors') });
    });
    B.edits.forEach(function (e) { feed.push({ t: e.t, k: 'edit', title: 'Edited ' + e.path, edit: e }); });
    if (B.done) feed.push({ t: B.done.t, k: 'done', title: (B.done.emoji || '🎁') + ' ' + B.done.name + ' is ready', text: B.done.summary });
    feed.sort(function (a, b) { return a.t - b.t || ORDER[a.k] - ORDER[b.k]; });
    var thoughtTotal = B.thoughts.length;

    function diffHtml(e) {
      var cut = function (s, n) { var l = s.split('\n'); return l.slice(0, n).join('\n') + (l.length > n ? '\n…' : ''); };
      var strip = function (s) { var l = s.split('\n'); var ind = Math.min.apply(null, l.filter(function (x) { return x.trim(); }).map(function (x) { return x.match(/^\s*/)[0].length; })); return l.map(function (x) { return x.slice(ind || 0); }).join('\n'); };
      return '<pre class="diff"><span class="del">' + esc(cut(strip(e.find), 4)).replace(/^/gm, '- ') + '</span>\n<span class="add">' + esc(cut(strip(e.replace), 5)).replace(/^/gm, '+ ') + '</span></pre>';
    }
    function feedItem(it) {
      var li = document.createElement('li');
      li.className = 'fi k-' + it.k + (it.bad ? ' bad' : '');
      var body = '';
      if (it.k === 'phase') body = esc(it.title);
      else {
        body = (it.img ? '<img src="' + esc(it.img) + '" alt="">' : '') + '<b>' + esc(it.title) + '</b>';
        if (it.html) body += '<p>' + it.html + '</p>';
        else if (it.text) body += '<p>' + md(it.text) + '</p>';
        if (it.edit) body += diffHtml(it.edit);
      }
      li.innerHTML = '<time>' + fmt(it.t) + '</time><div class="fb">' + body + '</div>';
      return li;
    }

    // files
    var files = B.files;
    files.forEach(function (f) { f.len = f.text.length; });
    function prep(f) {
      if (f.P) return f.P;
      var lines = tokenize(f.text, f.path);
      var starts = [], off = 0;
      lines.forEach(function (ln) { starts.push(off); var n = 0; ln.forEach(function (tk) { n += tk[1].length; }); off += n + 1; });
      return (f.P = { lines: lines, starts: starts, html: [] });
    }
    function lineHtml(P, i) {
      if (P.html[i] == null) P.html[i] = P.lines[i].map(function (tk) { return tokHtml(tk[0], tk[1]); }).join('');
      return P.html[i];
    }
    function linesHtml(P, a, b) { var s = ''; for (var i = a; i < b; i++) s += '<div class="ln">' + lineHtml(P, i) + '</div>'; return s; }
    function partialHtml(tokens, k) {
      var s = '';
      for (var i = 0; i < tokens.length && k > 0; i++) {
        var t = tokens[i][1].slice(0, k);
        k -= t.length;
        s += tokHtml(tokens[i][0], t);
      }
      return s;
    }
    function charsAt(f, T) {
      if (T < f.start) return -1;
      if (T >= f.end) return f.len;
      return Math.floor(f.len * (T - f.start) / Math.max(1, f.end - f.start));
    }
    var cv = { file: null, full: -1, partial: null, stick: true, flash: null };
    codeEl.addEventListener('scroll', function () {
      cv.stick = codeEl.scrollHeight - codeEl.scrollTop - codeEl.clientHeight < 48;
    }, { passive: true });
    function renderCode(f, c, typing) {
      var P = prep(f);
      var lo = 0, hi = P.starts.length;
      while (lo < hi) { var mid = (lo + hi) >> 1; if (P.starts[mid] <= c) lo = mid + 1; else hi = mid; }
      var L = Math.max(0, lo - 1);
      var fresh = cv.file !== f.path;
      if (fresh || L < cv.full) {
        linesEl.innerHTML = linesHtml(P, 0, L) + '<div class="ln"></div>';
        cv.partial = linesEl.lastChild;
        cv.full = L;
        cv.flash = null;
        if (fresh) { cv.file = f.path; cv.stick = true; codeEl.scrollTop = typing ? codeEl.scrollHeight : 0; }
      } else if (L > cv.full) {
        cv.partial.insertAdjacentHTML('beforebegin', linesHtml(P, cv.full, L));
        cv.full = L;
      }
      cv.partial.innerHTML = partialHtml(P.lines[L] || [], c - P.starts[L]) + (typing ? '<span class="cur"></span>' : '');
      if (typing && cv.stick) codeEl.scrollTop = codeEl.scrollHeight;
      metaL.textContent = f.path + ' · ' + (L + 1).toLocaleString('en-US') + ' lines' + (typing ? ' · writing…' : '');
    }
    function setFlash(e) {
      var key = e ? e.t : null;
      if (cv.flash === key) return;
      $$('.ln.flash', linesEl).forEach(function (n) { n.classList.remove('flash'); });
      cv.flash = key;
      if (!e || e.line == null) return;
      var rows = linesEl.children;
      for (var i = e.line; i < e.line + (e.lines || 1) && i < rows.length; i++) rows[i].classList.add('flash');
      var r = rows[e.line];
      if (r) codeEl.scrollTop = Math.max(0, r.offsetTop - codeEl.clientHeight * 0.3);
    }

    // bench
    var benchEl = $('#benchResults');
    var shotsBtns = $$('.mini-phone', root);
    var benchKey = '';
    function renderBench(T, phase, activeEdit) {
      var run = null;
      for (var i = 0; i < B.tests.length; i++) if (B.tests[i].tStart <= T) run = B.tests[i];
      if (!run) return;
      var running = T < run.t;
      var looking = !running && phase === 'reviewing' && !activeEdit;
      var key = run.run + ':' + running + ':' + looking;
      shotsBtns.forEach(function (b) {
        var img = b.querySelector('img');
        if (!running && !img.getAttribute('src')) img.src = img.dataset.src;
        b.classList.toggle('pending', running);
      });
      if (key === benchKey) return;
      benchKey = key;
      var h = '';
      if (looking) h += '<div class="looking">👀 Looking at the screenshots</div>';
      h += '<div class="run-head">' + (running ? '🧪 Test run ' + run.run + '…' : (run.pass ? '✅' : '🔧') + ' Test run ' + run.run + (run.pass ? ': everything passed' : ': found things to fix')) + '</div>';
      h += '<p class="run-sub">' + (running ? 'Headless Chrome, phone-sized, real taps' : 'Took ' + ((run.t - run.tStart) / 1000).toFixed(1) + ' s · ' + (run.console.length ? run.console.length + ' console messages' : 'no console errors') + (run.problems.length ? ' · ' + run.problems.length + ' problems' : '')) + '</p>';
      h += '<ul class="checks"><li class="grp">UI tests</li>';
      run.tests.forEach(function (x, i) {
        var steps = (B.steps[i] && B.steps[i].steps) || [];
        h += '<li class="' + (running ? 'wait' : x.ok ? '' : 'bad') + '"><i>' + (running ? '' : x.ok ? '✓' : '✗') + '</i><div>' + esc(x.name) + '<small>' + x.steps + ' steps' + (steps.length ? ': ' + esc(steps.slice(0, 3).join(' → ')) + (steps.length > 3 ? ' → …' : '') : '') + (x.detail ? ' · ' + esc(x.detail) : '') + '</small></div></li>';
      });
      h += '<li class="grp">Abilities, in QuickJS</li>';
      run.toolTests.forEach(function (x) {
        h += '<li class="' + (running ? 'wait' : x.ok ? '' : 'bad') + '"><i>' + (running ? '' : x.ok ? '✓' : '✗') + '</i><div><code>' + esc(x.tool) + '()</code>' + (running ? '' : '<small>' + esc(x.sentence) + '</small>') + '</div></li>';
      });
      h += '</ul><p class="bench-note">Screenshots: what the test bench hands back after loading and after the last test, re-rendered for this page from the finished code. Click to enlarge.</p>';
      benchEl.innerHTML = h;
    }

    // picture
    var painting = $('#painting'), paintState = $('#paintState');
    function renderPicture(T) {
      if (!B.image) return;
      var done = T >= B.image.t;
      var img = painting.querySelector('img');
      if (done && !img.getAttribute('src')) img.src = img.dataset.src;
      painting.classList.toggle('painted', done);
      paintState.textContent = done ? 'Painted in ' + ((B.image.t - B.image.paintStart) / 1000).toFixed(1) + ' s' : 'Painting…';
    }

    // tabs + views
    var manual = null, lastAuto = null, tabsKey = '';
    function autoView(T, phase, writing, activeEdit) {
      if (activeEdit) return activeEdit.path;
      if (writing) return writing.path;
      var firstFile = files.length ? files[0].start : Infinity;
      if (B.tests.length && T >= B.tests[0].tStart) return 'bench';
      if (T >= firstFile) return files.some(function (f) { return f.path === 'ui.html'; }) ? 'ui.html' : files[files.length - 1].path;
      if (B.image && T >= B.image.paintStart) return 'picture';
      return 'empty';
    }
    function renderTabs(avail, view, writing) {
      var key = avail.join('|') + '#' + view + '#' + (writing ? writing.path : '');
      if (key === tabsKey) return;
      tabsKey = key;
      var label = { picture: '🎨 picture', bench: '🧪 test bench' };
      tabsEl.innerHTML = avail.map(function (v) {
        return '<button role="tab" aria-selected="' + (v === view) + '" class="' + (v === view ? 'on' : '') + '" data-v="' + esc(v) + '">' + esc(label[v] || v) + (writing && writing.path === v ? '<span class="dot"></span>' : '') + '</button>';
      }).join('');
      var on = tabsEl.querySelector('button.on');
      if (on && tabsEl.scrollWidth > tabsEl.clientWidth) tabsEl.scrollLeft = Math.max(0, on.offsetLeft - (tabsEl.clientWidth - on.offsetWidth) / 2);
    }
    tabsEl.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-v]');
      if (!btn) return;
      manual = btn.dataset.v;
      if (files.some(function (f) { return f.path === manual; })) cv.file = null;
      render(true);
    });
    function showView(name) {
      $$('.view', root).forEach(function (v) { v.classList.toggle('on', v.dataset.view === name); });
    }

    // engine
    var T = 0, prevT = 0, playing = false, speed = 2, raf = 0, lastNow = 0, started = false, autoPaused = false, shown = 0, doneClosed = false;
    function render(jump) {
      var phase = null;
      for (var i = 0; i < B.phases.length; i++) if (B.phases[i].t <= T) phase = B.phases[i];
      var ph = phase ? phase.phase : null;
      var pi = PHASES.indexOf(ph);
      $$('#wsSteps li').forEach(function (li) {
        var k = PHASES.indexOf(li.dataset.ph);
        li.className = pi < 0 ? '' : k < pi || (ph === 'ready' && k === pi) ? 'done' : k === pi ? 'now' : '';
      });
      // clock, cost, track
      timeEl.textContent = fmt(T);
      var usd = 0;
      B.costs.forEach(function (c) { if (c.t <= T) usd = c.usd; });
      costEl.textContent = '$' + usd.toFixed(2);
      var pct = (T / D * 100) + '%';
      fill.style.width = pct;
      thumb.style.left = pct;
      track.setAttribute('aria-valuenow', Math.round(T / 1000));
      // feed
      var count = 0;
      while (count < feed.length && feed[count].t <= T) count++;
      if (count !== shown) {
        if (count > shown) {
          var frag = document.createDocumentFragment();
          for (var j = count - 1; j >= shown; j--) frag.appendChild(feedItem(feed[j]));
          var old = feedEl.querySelector('.latest');
          if (old) old.classList.remove('latest');
          feedEl.insertBefore(frag, feedEl.firstChild);
          if (!jump) feedEl.scrollTop = 0;
        } else {
          for (var r = 0; r < shown - count; r++) feedEl.removeChild(feedEl.firstChild);
          var o2 = feedEl.querySelector('.latest');
          if (o2) o2.classList.remove('latest');
        }
        shown = count;
        var top = feedEl.querySelector('.fi:not(.k-phase)');
        if (top) top.classList.add('latest');
        var seen = 0;
        for (var q = 0; q < count; q++) if (feed[q].k === 'thought') seen++;
        feedCount.textContent = seen ? seen + ' / ' + thoughtTotal : '';
      }
      // bubble
      var narr = B.narration && T >= B.narration.t && T < B.narration.t + 14000;
      var btext = narr ? md(B.narration.text) : !phase ? 'Ready when you are.' : esc(phase.text) + (ph === 'ready' ? '!' : '…');
      if (bubble.__k !== btext) { bubble.__k = btext; bubble.innerHTML = btext; }
      bubble.classList.toggle('talking', !!narr);
      // bear
      if (wsBear) {
        var building = B.done ? T > 0 && T < B.done.t : T > 0;
        wsBear.setMode(building ? 'building' : 'idle');
        if (!jump) {
          if (B.narration && prevT < B.narration.t && T >= B.narration.t) talk(wsBear, Math.min(5200, 3800 / Math.sqrt(speed)));
          if (B.image && prevT < B.image.t && T >= B.image.t) wsBear.setMood('happy', 2500);
          B.tests.forEach(function (r) { if (prevT < r.t && T >= r.t && r.pass) wsBear.act('nod'); });
          if (B.done && prevT < B.done.t && T >= B.done.t) { wsBear.setMode('idle'); wsBear.act('celebrate'); wsBear.setMood('proud', 6000); talk(wsBear, 1800); }
        }
      }
      // writing state
      var writing = null;
      files.forEach(function (f) { if (T >= f.start && T < f.end) writing = f; });
      var activeEdit = null;
      for (var e = 0; e < B.edits.length; e++) {
        var ed = B.edits[e];
        var until = e + 1 < B.edits.length ? B.edits[e + 1].t : Infinity;
        B.tests.forEach(function (r) { if (r.tStart > ed.t && r.tStart < until) until = r.tStart; });
        if (T >= ed.t && T < until) activeEdit = ed;
      }
      // pane
      var avail = [];
      if (B.image && T >= B.image.paintStart) avail.push('picture');
      files.forEach(function (f) { if (T >= f.start) avail.push(f.path); });
      if (B.tests.length && T >= B.tests[0].tStart) avail.push('bench');
      var auto = autoView(T, ph, writing, activeEdit);
      if (auto !== lastAuto) { manual = null; lastAuto = auto; }
      var view = manual && avail.indexOf(manual) >= 0 ? manual : auto;
      renderTabs(avail, view, writing);
      var f = null;
      files.forEach(function (x) { if (x.path === view) f = x; });
      if (f) {
        showView('code');
        var c = charsAt(f, T);
        renderCode(f, Math.max(0, c), c >= 0 && c < f.len);
        setFlash(activeEdit && activeEdit.path === f.path ? activeEdit : null);
        var total = 0;
        files.forEach(function (x) { var cc = charsAt(x, T); if (cc > 0) total += cc; });
        metaR.textContent = kb(total) + ' written · ~$' + usd.toFixed(2);
      } else if (view === 'picture') { showView('picture'); }
      else if (view === 'bench') { showView('bench'); }
      else {
        showView('empty');
        $('#emptyTitle').textContent = phase ? 'Thinking it through' : 'The workbench';
        $('#emptyText').textContent = phase ? 'He plans before he paints or writes a line. The picture, the files and the test results will appear here as he makes them.' : 'Press play to watch the build. Pictures, code and test results appear here as he makes them.';
      }
      renderPicture(T);
      renderBench(T, ph, activeEdit);
      // done
      var isDone = B.done && T >= B.done.t;
      if (!isDone) doneClosed = false;
      doneCard.classList.toggle('hidden', !isDone || doneClosed);
      prevT = T;
    }
    function tick(now) {
      raf = 0;
      if (playing) {
        var dt = Math.min(120, now - lastNow);
        lastNow = now;
        T = Math.min(D, T + dt * speed);
        if (T >= D) { playing = false; updateBtn(); }
      }
      render(false);
      if (playing) raf = requestAnimationFrame(tick);
    }
    function play() {
      if (T >= D) seek(0);
      playing = true; started = true; autoPaused = false;
      lastNow = performance.now();
      if (!raf) raf = requestAnimationFrame(tick);
      updateBtn();
    }
    function pause() { playing = false; updateBtn(); }
    function seek(t) { T = clamp(t, 0, D); prevT = T; render(true); }
    function updateBtn() {
      playBtn.classList.toggle('playing', playing);
      playBtn.classList.toggle('ended', !playing && T >= D);
      playBtn.setAttribute('aria-label', playing ? 'Pause the replay' : T >= D ? 'Watch again' : 'Play the build replay');
    }
    playBtn.addEventListener('click', function () { playing ? pause() : play(); });
    $$('.pl-speed button', root).forEach(function (btn) {
      btn.addEventListener('click', function () {
        speed = +btn.dataset.speed;
        $$('.pl-speed button', root).forEach(function (x) { x.classList.toggle('on', x === btn); });
      });
    });
    function trackSeek(e) {
      var r = track.getBoundingClientRect();
      seek(clamp((e.clientX - r.left) / r.width, 0, 1) * D);
      updateBtn();
    }
    track.addEventListener('pointerdown', function (e) {
      track.setPointerCapture(e.pointerId);
      trackSeek(e);
      var mv = function (ev) { trackSeek(ev); };
      var up = function () { track.removeEventListener('pointermove', mv); track.removeEventListener('pointerup', up); track.removeEventListener('pointercancel', up); };
      track.addEventListener('pointermove', mv);
      track.addEventListener('pointerup', up);
      track.addEventListener('pointercancel', up);
    });
    track.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight') { seek(T + 5000); e.preventDefault(); }
      if (e.key === 'ArrowLeft') { seek(T - 5000); e.preventDefault(); }
      updateBtn();
    });
    root.addEventListener('keydown', function (e) {
      if (e.key === ' ' && e.target === root) { e.preventDefault(); playing ? pause() : play(); }
    });
    $('#doneAgain').addEventListener('click', function () { seek(0); play(); });
    $('#doneX').addEventListener('click', function () { doneClosed = true; doneCard.classList.add('hidden'); });

    // zoom for screenshots
    var zoom = $('#zoom');
    shotsBtns.forEach(function (b) {
      b.addEventListener('click', function () {
        var img = b.querySelector('img');
        if (!img.getAttribute('src')) return;
        zoom.querySelector('img').src = img.src;
        zoom.querySelector('img').alt = img.alt;
        zoom.classList.remove('hidden');
        zoom.querySelector('.zoom-x').focus();
      });
    });
    var closeZoom = function () { zoom.classList.add('hidden'); };
    zoom.addEventListener('click', function (e) { if (e.target === zoom || e.target.closest('.zoom-x')) closeZoom(); });
    addEventListener('keydown', function (e) { if (e.key === 'Escape') closeZoom(); });

    // Deep link for screenshots and sharing: #build?t=90 (seconds) shows that moment.
    var deep = /[#&?]t=(\d+(?:\.\d+)?)/.exec(location.hash);
    if (deep) { started = true; seek(+deep[1] * 1000); }
    else render(true);
    updateBtn();
    window.__replay = { seek: function (s) { started = true; autoPaused = false; pause(); seek(s * 1000); updateBtn(); }, play: play, pause: pause };

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (ents) {
        ents.forEach(function (e) {
          if (e.isIntersecting) {
            if (!started) play();
            else if (autoPaused) play();
          } else if (playing) { pause(); autoPaused = true; }
        });
      }, { threshold: 0.35 }).observe(root);
    }
  })();

  // ---------- try the app ----------
  (function tryIt() {
    var frame = $('#appFrame');
    if (!frame) return;
    var poster = $('#phonePoster'), phone = $('#phone'), logEl = $('#bridgeLog'), bubble = $('#mirrorBubble');
    var mb = addBear($('#mirrorBear'));
    var which = 'sample';
    function emptyLog() { logEl.innerHTML = '<li class="empty">Bridge calls will appear here.</li>'; }
    function load() {
      emptyLog();
      frame.src = which === 'empty' ? S.app.empty : S.app.sample;
    }
    frame.addEventListener('load', function () { setTimeout(function () { poster.classList.add('gone'); }, 150); });
    // The app was built and tested for a 412px-wide phone: lay it out at that width and scale it to the mockup.
    var screenEl = frame.parentNode;
    function fit() {
      var w = screenEl.clientWidth, h = screenEl.clientHeight - 40;
      if (!w || !h) return;
      var k = Math.min(1, w / 412);
      frame.style.width = (w / k) + 'px';
      frame.style.height = (h / k) + 'px';
      frame.style.transform = k < 1 ? 'scale(' + k + ')' : '';
    }
    fit();
    addEventListener('resize', fit);
    if ('ResizeObserver' in window) new ResizeObserver(fit).observe(screenEl);
    $$('[data-app]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        which = btn.dataset.app;
        $$('[data-app]').forEach(function (x) { x.classList.toggle('on', x === btn); });
        load();
      });
    });
    function arg(v) {
      if (typeof v === 'string') return '"' + (v.length > 46 ? v.slice(0, 44) + '…' : v) + '"';
      if (Array.isArray(v)) {
        if (!v.length) return '[]';
        if (v.length <= 4 && v.every(function (x) { return typeof x === 'number'; })) return '[' + v.join(', ') + ']';
        return '[' + v.length + (v.length === 1 ? ' event' : ' events') + ']';
      }
      if (v && typeof v === 'object') return '{…}';
      return String(v);
    }
    function logCall(method, args) {
      var first = logEl.querySelector('.empty');
      if (first) first.remove();
      var li = document.createElement('li');
      li.innerHTML = '<b>bear.' + esc(method) + '</b>(' + esc(args.map(arg).join(', ')) + ')';
      logEl.insertBefore(li, logEl.firstChild);
      while (logEl.children.length > 6) logEl.removeChild(logEl.lastChild);
    }
    var MOODS_OK = { happy: 1, excited: 1, love: 1, curious: 1, thinking: 1, shy: 1, sad: 1, surprised: 1, sleepy: 1, proud: 1, silly: 1, focused: 1, neutral: 1 };
    addEventListener('message', function (e) {
      if (e.source !== frame.contentWindow) return;
      var d = e.data;
      if (!d || d.__showcase !== 1 || typeof d.method !== 'string') return;
      var args = Array.isArray(d.args) ? d.args : [];
      logCall(d.method, args);
      if (!mb) return;
      if (d.method === 'say') {
        if (args[1] && MOODS_OK[args[1]]) mb.setMood(args[1], 5000);
        speak(mb, bubble, esc(String(args[0] || '')), { hide: false });
      } else if (d.method === 'mood' && MOODS_OK[args[0]]) {
        mb.setMood(args[0], 4000);
        if (args[0] === 'happy') speak(mb, bubble, 'Saved! I’ll keep counting.', { hide: false });
      } else if (d.method === 'act') mb.act(String(args[0] || ''));
      else if (d.method === 'celebrate') mb.act('celebrate');
      else if (d.method === 'haptic') { phone.classList.remove('buzz'); void phone.offsetWidth; phone.classList.add('buzz'); }
    });
    emptyLog();
    var go = function () { setTimeout(load, 250); };
    if (document.readyState === 'complete') go(); else addEventListener('load', go);
  })();

  // ---------- footer bear ----------
  (function foot() {
    var el = $('#footBear');
    var b = addBear(el);
    if (!b || !('IntersectionObserver' in window)) return;
    var waved = false;
    new IntersectionObserver(function (ents) {
      ents.forEach(function (e) { if (e.isIntersecting && !waved) { waved = true; setTimeout(function () { b.act('wave'); b.setMood('love', 5000); }, 300); } });
    }, { threshold: 0.6 }).observe(el);
    el.addEventListener('click', function () { b.act('hug'); });
  })();
}

// ---------- write everything ----------
async function main() {
  const t0 = Date.now();
  if (path.basename(SITE) !== 'site' || path.dirname(SITE) !== ROOT) throw new Error('refusing to wipe an unexpected folder');
  fs.rmSync(SITE, { recursive: true, force: true });
  fs.mkdirSync(SITE, { recursive: true });

  // app frames first, so the screenshots can load them
  write('app/honey-countdown.html', exportFrame({ seed: false }));
  write('app/honey-countdown-sample.html', exportFrame({ seed: true }));
  if (image) write(image.src, fs.readFileSync(rel(`${dir}/assets/${imgEv.name}`)));

  console.log('Rendering fresh screenshots in headless Chrome…');
  const { shots, results } = await renderShots();
  for (const r of results) console.log(`  ${r.ok ? 'pass' : 'FAIL'}  ${r.name}${r.errors.length ? ` (${r.errors[0]})` : ''}`);
  for (const [k, buf] of Object.entries(shots)) write(`shots/${k === 'start' ? 'test-start' : k === 'end' ? 'test-end' : 'sample'}.webp`, buf);
  const shotsOk = !!(shots.start && shots.end);

  write('assets/bear.js', bundle(rel('public/js/bear.js')));
  const data = {
    her: HER,
    bearName: FACTS.bearName,
    bearShort: FACTS.bearShort,
    app: { name: manifest.name, emoji: manifest.emoji, sample: 'app/honey-countdown-sample.html', empty: 'app/honey-countdown.html' },
    build,
  };
  write('assets/data.js', `/* The build record shown on the page (scrubbed). Generated by scripts/export-site.mjs. */\nwindow.SHOWCASE = ${JSON.stringify(data).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')};\n`);
  write('assets/site.js', `/* Ignacious Pennyworth III showcase: page behaviour. Generated by scripts/export-site.mjs. */\n(${client.toString()})();\n`);
  write('assets/site.css', CSS);
  write('index.html', pageHtml({ shotsOk }));

  // ---------- privacy scan ----------
  const bad = [];
  const checks = [
    ...PRIVATE_NAMES.map((n) => [new RegExp(`\\b${reEsc(n)}\\b`, 'i'), 'her real name']),
    [/brumm/i, 'the old name'],
    [/AQ\./, 'an API key prefix'],
    [/GEMINI_API_KEY/, 'the key variable'],
    [/AIza[0-9A-Za-z_-]{20,}/, 'a Google API key'],
    [/\/Users\/|nicholaspollak/, 'a local path'],
    [/[?&]t=[A-Za-z0-9_-]{24,}/, 'a signed app link'],
  ];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const all = walk(SITE);
  for (const f of all) {
    if (!/\.(html|js|css|json|txt|svg|md)$/i.test(f)) continue;
    const text = fs.readFileSync(f, 'utf8');
    for (const [re, what] of checks) if (re.test(text)) bad.push(`${path.relative(ROOT, f)} contains ${what}`);
  }
  if (bad.length) {
    console.error('\nPrivacy scan FAILED:\n  ' + bad.join('\n  '));
    process.exitCode = 1;
    return;
  }
  const size = all.reduce((n, f) => n + fs.statSync(f).size, 0);
  console.log(`\nWrote ${all.length} files (${kb(size)}) to site/ in ${((Date.now() - t0) / 1000).toFixed(1)} s. Privacy scan passed; her name appears as "${HER}".`);
  console.log(`Open ${pathToFileURL(path.join(SITE, 'index.html')).href} or serve site/ with any static server.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
