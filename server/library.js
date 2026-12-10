// His own growing toolbox: reusable components (a streak calendar, a star rating, a list editor, a timer, a
// chart card, a result sheet...) kept in data/library/<name>/, each with a small API, its own tests and a
// version. The spec sees the catalog and picks components; the writer is shown only their APIs and calls
// them through bear.lib.*. At build time the chosen components are frozen into the version (lib.json) and the
// frame inlines them (the skill runs in a locked iframe, so nothing is loaded from anywhere), which means a
// later improvement to a component never changes an app she already has until it is rebuilt and retested.
// New components come from apps she keeps: the fast model looks for one reusable piece, writes its API and
// tests, and it joins the library only if its tests pass in Chrome. An improvement bumps the version and must
// still pass the old tests. The repo ships seeds in starter-skills/library/.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, dataPath, readJSON, writeJSON, clip, log, today } from './util.js';
import { config } from './config.js';
import { versionDir, readFiles, manifestOf, getSkill } from './skills.js';
import { generate, models, parseJSONLoose } from './workshop-ai.js';
import { composeFrame } from './frame.js';

const DIR = dataPath('library');
export const SEED_DIR = path.join(ROOT, 'starter-skills', 'library');
const STATE = dataPath('library-state.json');
const NAME = /^[a-z][a-z0-9-]{2,30}$/;

export const camel = (name) => String(name).replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());

// ---------- the catalog ----------
export function getComponent(name) {
  if (!NAME.test(String(name))) return null;
  return readJSON(path.join(DIR, name, 'component.json'), null);
}

export function listComponents() {
  if (!fs.existsSync(DIR)) return [];
  return fs
    .readdirSync(DIR)
    .map((n) => getComponent(n))
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
}

// One line per component, for the spec (which picks).
export function catalogText() {
  return listComponents()
    .map((c) => `- ${c.name} (v${c.version}): ${c.description}`)
    .join('\n');
}

// The full API of the chosen components, for the writer.
export function apiText(names) {
  const out = [];
  for (const n of names || []) {
    const c = getComponent(n);
    if (c) out.push(`### ${c.name} v${c.version}: ${c.title || c.name}\n${c.description}\n${c.api}`);
  }
  return out.join('\n\n');
}

// Checks a component before it is stored: a name, an API, code that registers bear.lib.<camelName>, nothing
// the frame forbids, and at least one test.
export function validateComponent(c) {
  const errors = [];
  if (!c || typeof c !== 'object') return ['not an object'];
  if (!NAME.test(String(c.name || ''))) errors.push('name must be kebab-case, 3-31 characters');
  if (!c.description || String(c.description).length < 10) errors.push('needs a one-sentence description');
  if (!c.api || String(c.api).length < 20) errors.push('needs an API description');
  const js = String(c.js || '');
  if (!js || js.length > 24000) errors.push('js must be 1-24000 characters');
  if (String(c.css || '').length > 10000) errors.push('css must be at most 10000 characters');
  if (c.name && !new RegExp(`bear\\.lib\\.${camel(c.name)}\\s*=`).test(js)) errors.push(`js must assign bear.lib.${camel(c.name || 'x')}`);
  if (/\b(fetch\s*\(|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB|document\.cookie|eval\s*\(|new Function)/.test(js)) errors.push('js uses something the frame forbids');
  if (/<\/script|<\/style/i.test(js + (c.css || ''))) errors.push('code must not close its own tag');
  if (!Array.isArray(c.tests) || !c.tests.length) errors.push('needs at least one test');
  for (const t of c.tests || []) if (!t || typeof t.html !== 'string' || !Array.isArray(t.steps)) errors.push('each test needs html and steps');
  return errors;
}

function clean(c, { version, source }) {
  return {
    name: c.name,
    version,
    title: clip(String(c.title || c.name), 40),
    description: clip(String(c.description), 240),
    api: clip(String(c.api), 1600),
    tags: (Array.isArray(c.tags) ? c.tags : []).map((t) => clip(String(t), 20)).slice(0, 6),
    css: String(c.css || ''),
    js: String(c.js),
    tests: c.tests.slice(0, 6).map((t) => ({ name: clip(String(t.name || 'test'), 80), html: String(t.html), steps: t.steps.slice(0, 20) })),
    source: clip(String(source || c.source || 'seed'), 80),
  };
}

// The page a component test runs on: the kit, the bridge in test mode and the component.
export function testPageHtml(c, t) {
  return composeFrame(`<!doctype html><html><head><title>${c.name}</title></head><body class="bk"><main class="bk-page">${t.html}</main></body></html>`, { test: true, lib: [{ name: c.name, version: c.version || 1, css: c.css, js: c.js }] });
}

// Runs a component's tests in Chrome. `runner` is harness.testComponentPage (passed in, so tests can stub it).
export async function testComponent(c, { runner, tests } = {}) {
  if (!runner) runner = (await import('./harness.js')).testComponentPage;
  return runner({ html: (t) => testPageHtml(c, t), tests: tests || c.tests });
}

// Stores a component (new, or a new version of an existing one). Returns the stored component.
export function saveComponent(c, { source } = {}) {
  const errors = validateComponent(c);
  if (errors.length) throw new Error(`Component not saved: ${errors.join('; ')}`);
  const cur = getComponent(c.name);
  const version = cur ? cur.version + 1 : 1;
  const now = new Date().toISOString();
  const out = { ...clean(c, { version, source }), usedBy: cur?.usedBy || [], createdAt: cur?.createdAt || now, updatedAt: now };
  const dir = path.join(DIR, c.name);
  fs.mkdirSync(dir, { recursive: true });
  if (cur) writeJSON(path.join(dir, `v${cur.version}.json`), cur);
  writeJSON(path.join(dir, 'component.json'), out);
  return out;
}

// ---------- seeds ----------
// Installs the components the repo ships (starter-skills/library/*.json) that are missing, or that are newer
// than the installed seed of the same name (a component he improved himself is left alone).
export function installSeeds({ dir = SEED_DIR } = {}) {
  const out = { installed: [], upgraded: [], skipped: [] };
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    let c;
    try {
      c = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    } catch (e) {
      log('library seed unreadable', f, e.message);
      continue;
    }
    const errs = validateComponent(c);
    if (errs.length) {
      log('library seed invalid', f, errs.join('; '));
      continue;
    }
    const cur = getComponent(c.name);
    const seedV = +c.seedVersion || 1;
    if (!cur) {
      const saved = saveComponent(c, { source: c.source || 'seed' });
      writeJSON(path.join(DIR, c.name, 'component.json'), { ...saved, seedVersion: seedV });
      out.installed.push(c.name);
    } else if (/^seed/.test(cur.source || '') && seedV > (cur.seedVersion || 1)) {
      const saved = saveComponent(c, { source: c.source || 'seed' });
      writeJSON(path.join(DIR, c.name, 'component.json'), { ...saved, seedVersion: seedV });
      out.upgraded.push(c.name);
    } else out.skipped.push(c.name);
  }
  return out;
}

// ---------- linking into a version ----------
// Freezes the named components into a version (lib.json) and notes which skill uses them. Unknown names are
// returned so the builder can say so.
export function linkLibrary(sid, n, names) {
  const want = [...new Set((names || []).filter((x) => typeof x === 'string'))].slice(0, 8);
  const comps = [];
  const unknown = [];
  for (const name of want) {
    const c = getComponent(name);
    if (!c) unknown.push(name);
    else comps.push(c);
  }
  const file = path.join(versionDir(sid, n), 'lib.json');
  if (!comps.length) {
    fs.rmSync(file, { force: true });
    return { linked: [], unknown };
  }
  writeJSON(file, { components: comps.map((c) => ({ name: c.name, version: c.version, css: c.css, js: c.js })), linkedAt: new Date().toISOString() });
  for (const c of comps) {
    if (!(c.usedBy || []).includes(sid)) {
      c.usedBy = [...(c.usedBy || []), sid].slice(-50);
      writeJSON(path.join(DIR, c.name, 'component.json'), c);
    }
  }
  return { linked: comps.map((c) => `${c.name}@${c.version}`), unknown };
}

// ---------- learning new components from apps she keeps ----------
function extractPrompt({ ui, name, catalog }) {
  return `You keep a small library of reusable UI components for little phone apps that run in a locked iframe (no network, no browser storage; the house UI kit uses bk-* classes and CSS variables like --bk-paper, --bk-ink, --bk-brass, --bk-forest, --bk-line). Components are plain JavaScript that register a function on bear.lib, e.g.
  bear.lib.starRating = function (el, opts) { ... return { get, set }; };
and CSS whose classes start with "bl-<component-name>-".
# The library now
${catalog || '(empty)'}
# An app she liked: "${name}"
${clip(ui, 26000)}

Is there ONE self-contained piece in this app that many other apps would reuse (a streak calendar, a star rating, a list editor, a timer, a chart card, a result sheet, a stepper, a tag picker...) and that the library does not have yet? Or does the app show a clear improvement to an existing component (a bug fix, accessibility, a useful option)? Most apps have nothing new: then answer {"action": "none"}.
Otherwise answer with JSON only:
{"action": "new" or "improve", "name": "kebab-case (existing name when improving)", "title": "Two Words", "description": "one sentence: what it is and when to use it", "tags": ["..."],
 "api": "how to call it: bear.lib.camelName(el, { options... }) -> returned object; every option and callback, one line each",
 "css": "the component's CSS (classes bl-name-*), using the kit's CSS variables",
 "js": "the component code; it must assign bear.lib.camelName; no fetch, no localStorage, no eval; it may use bear.ui, bear.date, bear.sound",
 "tests": [{"name": "...", "html": "<div id=\\"x\\"></div><script>const c = bear.lib.camelName(document.getElementById('x'), {...});</script>", "steps": [{"tap": "css selector"}, {"expectText": "..."}, {"check": "JS expression that must become true"}]}]}
Tests use the same steps as app tests: tap, type ([selector, text]), press, wait, expectText, expectVisible, expectHidden, check. Write 1-3 deterministic tests that exercise the API.`;
}

function extractState() {
  const d = readJSON(STATE, {});
  const day = today(config().timezone);
  return d.day === day ? d : { day, extractions: 0, usd: 0 };
}

// Looks at one version of a skill for a reusable piece. `ai` and `runner` can be replaced in tests.
// Returns { action: 'none'|'new'|'improve'|'failed', component?, tests?, usd, reason? }.
export async function extractComponent({ sid, n, force = false }, { ai = generate, runner } = {}) {
  const st = extractState();
  if (!force && st.extractions >= 2) return { action: 'none', reason: 'already learned enough today', usd: 0 };
  const files = readFiles(sid, n);
  const ui = files['ui.html'];
  if (!ui || ui.length < 1500) return { action: 'none', reason: 'no screen worth studying', usd: 0 };
  const m = manifestOf(sid, n) || {};
  const r = await ai({ model: models().fast, prompt: extractPrompt({ ui, name: m.name || sid, catalog: catalogText() }), thinking: 'LOW', maxOutputTokens: 12000, json: true, kind: 'library' });
  st.extractions++;
  st.usd = +(st.usd + (r.usd || 0)).toFixed(4);
  writeJSON(STATE, st);
  const j = parseJSONLoose(r.text) || {};
  if (!['new', 'improve'].includes(j.action)) return { action: 'none', usd: r.usd || 0 };
  const cur = getComponent(j.name);
  if (j.action === 'new' && cur) j.action = 'improve';
  if (j.action === 'improve' && !cur) j.action = 'new';
  const errors = validateComponent(j);
  if (errors.length) return { action: 'failed', reason: errors.join('; '), usd: r.usd || 0 };
  const cand = { ...j, version: (cur?.version || 0) + 1 };
  // An improvement must pass its own tests and the tests of the version it replaces.
  const res = await testComponent(cand, { runner, tests: [...j.tests, ...(cur?.tests || [])] });
  if (!res.pass) return { action: 'failed', reason: `its tests did not pass: ${res.tests.filter((t) => !t.ok).map((t) => `${t.name}: ${t.detail}`).join(' | ')}`, tests: res.tests, usd: r.usd || 0 };
  const saved = saveComponent(j.action === 'improve' ? { ...j, tests: [...j.tests, ...(cur?.tests || [])].slice(0, 6) } : j, { source: `skill:${sid}@v${n}` });
  log('library', j.action, `${saved.name} v${saved.version}`, `from ${sid} v${n}`);
  return { action: j.action, component: saved, tests: res.tests, usd: r.usd || 0 };
}

// After she keeps a version a build made, the library may learn from it (in the background, at most twice a day).
export function initLibrary({ onApproved } = {}) {
  try {
    const r = installSeeds();
    if (r.installed.length || r.upgraded.length) log('library seeds', JSON.stringify(r));
  } catch (e) {
    log('library seeds failed', e.message);
  }
  onApproved?.((s, v) => {
    if (config().library === false || ['tweak', 'starter'].includes(v.origin) || !['app', 'both'].includes(s.kind)) return;
    setTimeout(() => extractComponent({ sid: s.id, n: v.n }).catch((e) => log('library extraction failed', e.message)), 4000);
  });
}

export function usedBy(name) {
  return (getComponent(name)?.usedBy || []).filter((sid) => getSkill(sid));
}
