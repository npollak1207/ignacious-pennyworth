// The workshop: how the bear programs itself.
//
// A build is a short pipeline the server drives (the model never waits on a tool round-trip):
//   1. spec      the fast model turns her request, her taste, related memories, his other skills and the
//                lessons notebook into a short spec with acceptance criteria and a test plan (spec.js)
//   2. write     the big model writes the files against the spec, streamed live to the workshop; for a
//                "both" skill the screen and the abilities are written on two benches at once, and the
//                pictures are painted at the same time. Changes to existing skills are search/replace
//                patches (patch.js), never whole rewrites.
//   3. test      headless Chrome at phone size, one tab per test, plus ability tests in QuickJS; a code
//                self-review by the fast model runs alongside (harness.js, critic.js)
//   4. critique  once it passes, the fast model looks at phone and desktop screenshots like a picky
//                designer; one polish round if something matters
//   5. fix       failures go to a fixer with the console, a DOM snapshot and the failed step; it names
//                the root cause, writes a lesson for the notebook, and answers with patches. Small fixes
//                use the fast model, stubborn ones the big model.
// It stops the moment everything passes and looks right, and it never ends worse than the best passing
// version it had. Everything lands in a new numbered version of one skill; nothing outside that folder
// can be touched, and nothing goes live until someone approves it.
// Around that core:
//   prepared  a spec (and sketches) made while she was still describing the idea (prepare.js) is reused
//   sketches  a big idea first gets three static design sketches; she picks one (sketch.js)
//   library   tested components from his toolbox are reused through bear.lib and frozen in (library.js)
//   art       a few pictures in the house style, capped per build and per day (art.js)
//   her data  a change to a skill she already uses is checked against a copy of her real saved data
//             before it can reach her; failures go to the fixer by shape only (datasafe.js)
//   tester    an AI tester uses the draft like she would, alongside the critique (tester.js)
import fs from 'node:fs';
import path from 'node:path';
import { SKILL_ICONS } from '../public/js/icons.js';
import { BudgetError, assertBudget } from './gemini.js';
import { config } from './config.js';
import { createSkill, getSkill, startVersion, readFiles, writeVersionFile, finishVersion, listAssets, versionDir, frameToken, getStorage, FILES } from './skills.js';
import { testSkill, shrinkImage, warmUp, probeWithData, openDriver, renderPage } from './harness.js';
import { checkData, shapeText, isEmptyStorage, twin } from './datasafe.js';
import { runTester, findingsText } from './tester.js';
import { apiText, linkLibrary } from './library.js';
import { wantsSketches, makeSketches, parseChoice, fitSketch } from './sketch.js';
import { claimPrepared } from './prepare.js';
import { paint, PER_BUILD } from './art.js';
import { noteBuildStarted } from './signals.js';
import { dataPath, writeJSON, readJSON, id as newId, clip, log, localNow, noEmoji } from './util.js';
import { applyPatch, diffStat } from './patch.js';
import { makeSpec, parseSpec, specText } from './spec.js';
import { addLesson, relevantLessons, extractLessons } from './lessons.js';
import { generate, models, parseJSONLoose, isNetworkError } from './workshop-ai.js';
import { selfReview, critique } from './critic.js';
import { sdkDoc } from './sdk.js';
import { testDoors } from './abilities.js';

const MAX_FIX_ROUNDS = 5;
const MAX_TEST_RUNS = 8;
const MAX_MINUTES = 10;
const SKETCH_WAIT_MS = 90_000; // then he goes with his own favourite

let BASE_URL = 'http://127.0.0.1:8787';
export function setBaseUrl(u) {
  BASE_URL = u;
}
export function baseUrl() {
  return BASE_URL;
}

// ---------- build state and events ----------
const builds = new Map(); // id -> state
const queue = [];
let running = null;
const globalListeners = new Set();
const QUIET = new Set(['file_delta', 'file_update']); // streamed, not kept in the log

export function onBuildEvent(fn) {
  globalListeners.add(fn);
  return () => globalListeners.delete(fn);
}

// For other parts of the workshop (quick tweaks) that talk to the same listeners.
export function emitGlobal(ev) {
  for (const fn of globalListeners) fn(ev);
}

function emit(b, type, data = {}) {
  const ev = { build: b.id, skill: b.skillId, type, t: Date.now() - b.started, ...data };
  if (!QUIET.has(type)) {
    b.log.push(ev);
    if (b.log.length > 300) b.log.splice(0, b.log.length - 300);
  }
  for (const fn of b.listeners) fn(ev);
  for (const fn of globalListeners) fn(ev);
}

function setPhase(b, phase, text) {
  b.phase = phase;
  b.phaseText = text;
  emit(b, 'phase', { phase, text });
}

// One short line of what he is doing, for the workshop (and the live preview's caption).
function narrate(b, text) {
  emit(b, 'narrate', { text: clip(text, 200) });
}

// The page the workshop's live preview shows while a file is still being written.
export function draftHtml(sid, n) {
  for (const b of builds.values()) {
    if (b.skillId === sid && b.version === n && b.status === 'running' && b.streams?.['ui.html'] != null) return b.streams['ui.html'];
  }
  return null;
}

export function previewUrl(sid, n) {
  return `/draft/${sid}/${n}?t=${frameToken(sid, n)}`;
}

export function buildSnapshot(buildId) {
  const b = builds.get(buildId) || readJSON(dataPath('builds', `${buildId}.json`), null);
  if (!b) return null;
  const files = b.skillId && b.version ? readFiles(b.skillId, b.version) : {};
  for (const [name, content] of Object.entries(b.streams || {})) if (content != null) files[name] = content;
  return {
    id: b.id,
    skillId: b.skillId,
    version: b.version,
    request: b.request,
    origin: b.origin || 'her',
    status: b.status,
    phase: b.phase,
    phaseText: b.phaseText,
    started: b.startedAt,
    usd: +(b.usd || 0).toFixed(4),
    files,
    spec: b.spec || null,
    preview: b.skillId && b.version ? previewUrl(b.skillId, b.version) : null,
    log: (b.log || []).slice(-120),
    result: b.result || null,
    timings: b.timings || null,
    sketches: b.sketches ? { items: b.sketches.items, chosen: b.sketches.chosen ?? null, waiting: !!b.sketchWait } : null,
    tester: b.tester || null,
    datasafe: b.datasafe || null,
    library: b.library || null,
  };
}

export function subscribe(buildId, fn) {
  const b = builds.get(buildId);
  if (!b) return () => {};
  b.listeners.add(fn);
  return () => b.listeners.delete(fn);
}

export function activeBuilds() {
  return [...builds.values()].filter((b) => b.status === 'running' || b.status === 'queued').map((b) => ({ id: b.id, skillId: b.skillId, request: b.request, status: b.status, phase: b.phase }));
}

export function isBuilding(sid) {
  return [...builds.values()].some((b) => b.skillId === sid && (b.status === 'running' || b.status === 'queued'));
}

export function recentBuilds(n = 30) {
  const dir = dataPath('builds');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readJSON(path.join(dir, f), null))
    .filter(Boolean)
    .sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''))
    .slice(0, n)
    .map((b) => ({ id: b.id, skillId: b.skillId, version: b.version, request: b.request, status: b.status, usd: b.usd, startedAt: b.startedAt, endedAt: b.endedAt, summary: b.result?.summary, timings: b.timings }));
}

// ---------- public entry ----------
export function startBuild({ request, kind, nameHint, skillId, origin = 'her', memories, from }) {
  request = String(request || '').trim();
  if (request.length < 3) throw new Error('Tell me what to build');
  let skill = skillId ? getSkill(skillId) : null;
  if (skillId && !skill) throw new Error(`No skill called ${skillId}`);
  if (skill?.building) throw new Error(`${skill.name} is already being built`);
  // A spec he prepared while she was describing it (only for a new skill she asked for).
  const prepared = !skill && origin === 'her' ? claimPrepared({ request, kind }) : null;
  if (skill && origin === 'her') noteBuildStarted(skill.id, request);
  if (!skill) skill = createSkill({ name: nameHint || prepared?.spec?.name || request, request, kind });
  const b = {
    id: newId('b'),
    skillId: skill.id,
    revision: !!skillId,
    request: clip(request, 2000),
    kind: kind || skill.kind,
    nameHint,
    origin,
    memories,
    status: 'queued',
    phase: 'queued',
    phaseText: 'Waiting for the workbench',
    started: Date.now(),
    startedAt: new Date().toISOString(),
    usd: 0,
    log: [],
    listeners: new Set(),
    streams: {},
    prepared,
  };
  b.version = startVersion(skill.id, b.id, request, { from, origin: origin === 'her' ? undefined : origin });
  b.base = getSkill(skill.id).versions.find((v) => v.n === b.version)?.base || null;
  builds.set(b.id, b);
  queue.push(b);
  emit(b, 'queued', { request: b.request, revision: b.revision, origin });
  warmUp();
  pump();
  return { buildId: b.id, skillId: skill.id, version: b.version, queued: !!running };
}

async function pump() {
  if (running || !queue.length) return;
  running = queue.shift();
  try {
    await runBuild(running);
  } catch (e) {
    log('build crashed', e);
  } finally {
    persist(running);
    running = null;
    pump();
  }
}

function persist(b) {
  const { listeners, streams, memories, prepared, sketchWait, ...rest } = b;
  writeJSON(dataPath('builds', `${b.id}.json`), rest);
}

// Her pick among the sketches: 1-3, or "any" (just build it: his favourite). Returns { ok, chosen } or an error.
export function pickSketch(buildId, choice) {
  const b = buildId ? builds.get(buildId) : [...builds.values()].find((x) => x.sketchWait);
  if (!b?.sketchWait) return { ok: false, error: 'No sketches are waiting for a choice' };
  const n = parseChoice(choice, b.sketches.items.length);
  const wake = b.sketchWait;
  delete b.sketchWait; // answered once
  wake(n);
  return { ok: true, build: b.id, chosen: n || b.sketches.recommended };
}

export function waitingSketches() {
  const b = [...builds.values()].find((x) => x.sketchWait);
  return b ? { build: b.id, skill: b.skillId, items: b.sketches.items.map(({ i, title, note }) => ({ i, title, note })) } : null;
}

// ---------- prompts ----------
// The long, stable part every workshop call shares (kept identical between calls so it can be cached).
export function systemPrompt() {
  const c = config();
  const first = c.bearName.trim().split(/\s+/)[0];
  return `You are the workshop of ${c.bearName}, a teddy-bear AI companion that ${c.creatorName} made for ${c.herName}. You write SKILLS: small, polished, self-contained programs that extend him. You are a superb product designer and front-end engineer; everything you make feels handcrafted, calm, grown-up and bug-free on a phone.

# What a skill is
A folder with up to three files: manifest.json (always), ui.html (an app she opens on her phone), tools.js (abilities ${first} calls by himself while talking). kind is "app", "ability" or "both".

## manifest.json
{
  "name": "Small Rituals", "icon": "list", "description": "One sentence.", "kind": "both", "color": "#3d5c4a",
  "tools": [ { "name": "habit_status", "description": "When to use it and what it returns.", "parameters": { "type": "object", "properties": { "date": { "type": "string", "description": "YYYY-MM-DD" } } } } ],
  "toolTests": [ { "tool": "habit_status", "input": {}, "storage": { "db:habits": [] }, "expect": "sentence" } ],
  "schedules": [ { "tool": "evening_check", "at": "20:30" } ],
  "tests": [ { "name": "add a habit", "steps": [ { "tap": "#add" }, { "type": ["#name", "Read"] }, { "press": "Enter" }, { "expectText": "Read" } ] } ],
  "uses": [ { "skill": "other-skill-id", "tool": "its_ability" } ], "domains": [ "api.example.org" ], "permissions": [ "memories" ]
}
icon is one of: ${SKILL_ICONS.join(', ')}. uses, domains and permissions only when the spec asks for them (she approves them once).
Test steps: tap (CSS selector), type ([selector, text]), press (key), wait (ms, max 5000), expectText (case-insensitive), expectVisible (selector), expectHidden (selector), check (JS expression that must become truthy within 3 s), expectSaid (text passed to bear.say).
Write 2-5 tests that walk the real flows from an empty start (each test reloads the page with empty storage; a test may instead start with saved data: "storage": { "db:books": [ ... ] }). Tests must be deterministic: give elements ids or data-test attributes, use bear.random() (seeded on the bench) for anything random, and expose a window.__test helper when a game needs a known state.

## ui.html (the frame is locked down)
- One self-contained HTML file with inline <style> and <script>. Forbidden (they fail): external files, fonts, CDNs, images by URL, fetch/XHR/WebSocket, localStorage/sessionStorage/indexedDB/cookies, alert/confirm/prompt (use bear.ui.confirm / bear.ui.ask), eval/new Function, iframes. Forms never really submit: the frame turns a submit-button tap or Enter in a field into a submit event, so use onsubmit with preventDefault (or plain type="button" buttons).
- 3D (a model of the solar system, a 3D game): three.js r187 is the one library you may use, served for you: \`<script type="module">import * as THREE from 'three';</script>\` (the import map is set up). There is no OrbitControls: turn the view with your own pointer and touch handlers (drag to rotate, pinch or wheel to zoom). Keep it light: renderer.setPixelRatio(Math.min(devicePixelRatio, 2)), stop rendering when nothing moves, and show a calm message if WebGL is not available. Everything else is still forbidden.
- The host draws close and talk buttons in the top-right 64 x 120 px: keep that corner free (.bk-header does).
- When the two of them talk while the app is open, ${first} pops up in the bottom-left corner with a speech bubble for a moment.
- Load saved data before the first render, show a lovely empty state, never lose data, and cope with missing or old saved data.
${sdkDoc({ bearFirst: first })}

## Design bar
- Phone first: 412 x 915 portrait; nothing wider than the screen; text at least 15px; tap targets at least 44px. On a desktop window keep a centred column (the kit's .bk-page does this).
- Grown-up and refined, like a premium app from a small design studio: the kit's linen, paper, espresso ink, brass and forest green, serif headings, generous spacing, hairlines, soft shadows, one clear focal point. Add one or two special touches that make it feel made for her (a thoughtful empty state, an inline SVG illustration, a gentle animation, a soft sound). Never childish: no emoji anywhere, no cartoon fonts, no neon, no clutter. Grown-up does not mean formal: buttons and labels use plain, warm everyday words ("Add a habit", "Add a book", not "Add Discipline" or "Record a volume"). Icons are line icons (bear.ui.icon or inline SVG, stroke 1.6, round caps).
- Complete, not a demo: real flows, no dead buttons; games have win, lose and restart, scores and a sense of occasion.
- Accessible: contrast at least 4.5:1, aria-labels on icon buttons, visible focus, works with touch and mouse.
- Light on her battery: draw with requestAnimationFrame only while something is moving (a game in play, a spin she started); when it settles, stop the loop and start it again on input. No setInterval faster than once a second for anything visual, no loops that redraw an unchanged scene. A 3D or canvas scene renders once when nothing moves. The test bench measures how busy the app keeps the processor while untouched.
- Use ${c.herName}'s name (bear.user.name) where it feels natural; never hard-code ${first}'s name (bear.nickname).
- Lines he says (bear.say, ability sentences) are in his voice: warm, light, gently British (British spelling: colour, favourite; "brilliant", "well played", "lovely"), short, never a caricature.

## Engineering (so it works the first time)
- Keep the app's data in one state object and draw the screen from it with one render() function. Attach event listeners once (addEventListener, or one delegated listener on a container reading data-action), never inside render() and never as inline onclick attributes.
- Start in one async init() inside try/catch: await the saved data (bear.storage / bear.db are async: always await them), fill in defaults for anything missing, render, and on an error show a calm message instead of a blank page.
- Every id the code looks up exists in the markup; every function it calls is defined; every button does something. Disable a button while its action runs, so a double tap cannot add things twice.
- Days are local: bear.date.today() and bear.date.key(date), never toISOString().slice(0, 10) (that is the UTC date, already tomorrow in her evening).
- Put rules and sums (scoring, game moves, streaks, totals) in small pure functions with no DOM, and expose them as window.__test = { ... } so a test can check them with a "check" step (for a game: a known position in, the right move or score out).
- Before you write the blocks, walk the main flow through your code once in your head: open with nothing saved, do the main thing, reload, see it kept. The bench also taps every control once and reports anything that throws, with the line.

## tools.js (abilities)
Runs in a small sandboxed JavaScript engine (QuickJS), synchronously, within 1.5 s. No imports, timers, async/await, or Intl (do date maths by hand; Date works).
  tools.habit_status = function (input, ctx) { ...; return { done: 2, total: 3, sentence: "Two of three done today, well done." }; };
ctx = { now (ISO), timezone, localTime, user: { name }, storage, fetch(url), call(skillId, tool, input) }.
- storage is the same data the app sees through bear.storage; bear.db('habits') lives in storage["db:habits"] as an array of items with id and createdAt. Change it in place; it is saved after the call.
- ctx.fetch(url) returns { ok, status, json, text } synchronously, only for https hosts listed in manifest.domains and approved by her. ctx.call returns { ok, result } for abilities listed in manifest.uses.
- Return small JSON he can read and say, with a ready-made "sentence" in his voice.
- Daily checks: list an ability in "schedules" with "at": "HH:MM"; if it returns { notify: "one short sentence" } he tells her; return { notify: "" } when there is nothing worth saying. Only when it truly helps her, and give it a toolTest.
- summary (when the spec lists it, even in an app): tools.summary = function (input, ctx) { ...; return { text: "3 habits; morning stretch streak 12 days" }; } reads only ctx.storage (the same keys ui.html saves; tolerate missing or old-shaped data), never fetches, returns one plain line under 160 characters (counts, streaks, the next date; a name only where it helps; never her notes or long text). Declare it in manifest "tools" with no parameters, and give it a toolTest with a "storage" fixture whose "expect" is a number the line must show for that fixture (such as "3"), never a word whose form could change ("habit"/"habits").

# How you answer
Write whole files as blocks, the markers alone on their lines, no markdown fences:
<<<file:ui.html>>>
<!doctype html> ...
<<<end>>>
Change a file that already exists with a patch block holding one or more edits; each SEARCH must copy the current lines exactly and match one place only:
<<<patch:ui.html>>>
<<<<<<< SEARCH
  <button id="add">Add</button>
=======
  <button id="add" class="bk-btn primary">Add a habit</button>
>>>>>>> REPLACE
<<<end>>>
Before the blocks write one or two plain sentences saying what you are doing, as ${first} would say it (no markdown). If the request cannot be built safely in this sandbox (it needs a payment, an account, something harmful), answer only <<<give_up>>>a kind one-sentence reason<<<end>>>.
You can only change this one skill: never ${first}'s own core, memory, other skills or the workshop, and never write code meant to break out of the sandbox.`;
}

function lessonsBlock(kind, text, limit = 6) {
  const ls = relevantLessons({ kind, text, limit });
  return ls.length ? `\nLessons from earlier builds (follow them):\n${ls.map((l) => `- ${l.text}`).join('\n')}\n` : '';
}

function filesBlock(files, names = FILES) {
  let p = '';
  for (const f of names) if (files[f] != null) p += `\n<<<file:${f}>>>\n${files[f]}\n<<<end>>>\n`;
  return p;
}

// ---------- streamed blocks ----------
// Pulls <<<file:NAME>>>, <<<patch:NAME>>> and <<<give_up>>> blocks out of streamed text as it arrives.
export class FileStream {
  constructor(h) {
    this.h = h;
    this.buf = '';
    this.cur = null;
  }
  static OPEN = /<<<(file|patch):([^>\n]{1,60})>>>|<<<give_up>>>/;
  static CLOSE = '<<<end>>>';
  static hold(buf) {
    // keep a tail that might be the start of a marker
    const i = buf.lastIndexOf('<');
    if (i < 0) return 0;
    const tail = buf.slice(i - Math.min(i, 2));
    return /<{1,3}([a-z_]{0,8}(:[^>\n]{0,60})?>{0,2})?$/.test(tail) ? buf.length - (i - Math.min(i, 2)) : 0;
  }
  push(text) {
    this.buf += text;
    for (;;) {
      if (!this.cur) {
        const m = FileStream.OPEN.exec(this.buf);
        if (!m) {
          const keep = FileStream.hold(this.buf);
          if (this.buf.length - keep > 0) this.h.text(this.buf.slice(0, this.buf.length - keep));
          this.buf = this.buf.slice(this.buf.length - keep);
          return;
        }
        if (m.index > 0) this.h.text(this.buf.slice(0, m.index));
        const kind = m[1] || 'give_up';
        const name = (m[2] || '').trim();
        this.cur = { kind, name, content: '', fresh: true };
        this.buf = this.buf.slice(m.index + m[0].length);
        this.h.start(kind, name);
      } else {
        if (this.cur.fresh) {
          if (!this.buf.length) return;
          this.buf = this.buf.replace(/^\r?\n/, '');
          this.cur.fresh = false;
        }
        const k = this.buf.indexOf(FileStream.CLOSE);
        if (k < 0) {
          let keep = 0;
          for (let l = Math.min(FileStream.CLOSE.length - 1, this.buf.length); l > 0; l--) if (this.buf.endsWith(FileStream.CLOSE.slice(0, l))) {
            keep = l;
            break;
          }
          const delta = this.buf.slice(0, this.buf.length - keep);
          if (delta) {
            this.cur.content += delta;
            this.h.delta(this.cur.kind, this.cur.name, delta, this.cur.content);
          }
          this.buf = this.buf.slice(this.buf.length - keep);
          return;
        }
        const delta = this.buf.slice(0, k);
        if (delta) {
          this.cur.content += delta;
          this.h.delta(this.cur.kind, this.cur.name, delta, this.cur.content);
        }
        this.h.end(this.cur.kind, this.cur.name, this.cur.content, true);
        this.cur = null;
        this.buf = this.buf.slice(k + FileStream.CLOSE.length);
      }
    }
  }
  finish() {
    if (this.cur) {
      this.h.end(this.cur.kind, this.cur.name, this.cur.content + this.buf, false);
      this.cur = null;
    } else if (this.buf) this.h.text(this.buf);
    this.buf = '';
  }
}

export function cleanFile(name, content) {
  let s = String(content).replace(/\r\n/g, '\n');
  s = s.replace(/^\s*```[a-zA-Z0-9]*\n/, '').replace(/\n```\s*$/, '');
  return s.replace(/\n+$/, '') + '\n';
}

// ---------- manifest assembly ----------
// The manifest the build ends with: what the writer wrote, the abilities bench's part merged in, and the
// spec filling anything missing.
export function assembleManifest(rawManifest, spec, abilities) {
  let m = parseJSONLoose(rawManifest);
  if (!m || typeof m !== 'object' || Array.isArray(m)) m = {};
  if (spec) {
    m.name ||= spec.name;
    m.icon ||= spec.icon;
    m.description ||= spec.pitch;
    m.kind = ['app', 'ability', 'both'].includes(m.kind) ? m.kind : spec.kind;
    m.color ||= spec.color;
    if (spec.uses?.length && !m.uses) m.uses = spec.uses;
    if (spec.domains?.length && !m.domains) m.domains = spec.domains;
    if (spec.permissions?.length && !m.permissions) m.permissions = spec.permissions;
    if (spec.library?.length && !Array.isArray(m.library)) m.library = spec.library;
  }
  if (abilities && typeof abilities === 'object') {
    for (const k of ['tools', 'toolTests', 'schedules']) if (Array.isArray(abilities[k])) m[k] = abilities[k];
    for (const k of ['uses', 'domains']) if (Array.isArray(abilities[k]) && abilities[k].length && !m[k]) m[k] = abilities[k];
  }
  delete m.emoji;
  return JSON.stringify(m, null, 2) + '\n';
}

// ---------- the pipeline ----------
class Stop extends Error {}

async function runBuild(b) {
  const cfg = config();
  const skill = getSkill(b.skillId);
  b.status = 'running';
  b.timings = {};
  const T = (k, since) => (b.timings[k] = +(((b.timings[k] || 0) * 1000 + Date.now() - since) / 1000).toFixed(1));
  const deadline = Date.now() + MAX_MINUTES * 60_000;
  const vdir = versionDir(skill.id, b.version);
  const urlOf = (n) => `${BASE_URL}/frame/${skill.id}/${n}?t=${frameToken(skill.id, n)}&test=1`;
  const frameUrl = urlOf(b.version);
  let outcome = null;
  let lastReport = null;
  let bestPassing = null; // { files, report }
  let testRuns = 0;
  const imageJobs = [];
  const onWait = (status, ms) => emit(b, 'note', { text: `The model is busy (${status || 'network'}); trying again in ${Math.round(ms / 1000)}s` });
  const guard = () => {
    if (Date.now() > deadline) throw new Error(`Took longer than ${MAX_MINUTES} minutes`);
    assertBudget();
    if (b.usd >= cfg.budget.perBuildUsd) throw new BudgetError(`This build reached its $${cfg.budget.perBuildUsd} limit`);
  };
  const spend = (r) => {
    b.usd += r?.usd || 0;
    emit(b, 'cost', { usd: +b.usd.toFixed(4), model: r?.model, ms: r?.ms, cached: r?.cached, inTok: r?.promptTokens, outTok: r?.outTokens, what: r?.what });
  };
  const files = () => readFiles(skill.id, b.version);
  const write = async (name, content) => {
    if (!FILES.includes(name)) throw new Error(`"${name}" is not allowed; use one of ${FILES.join(', ')}`);
    await writeVersionFile(skill.id, b.version, name, content);
    emit(b, 'file_update', { path: name, content: content.length < 400_000 ? content : undefined });
  };

  // Her data: a skill she already has saved things in is checked against a copy of them (never shown to a
  // model) next to the version she uses now.
  const herData = skill.versions.some((v) => v.n !== b.version && ['approved', 'retired', 'review'].includes(v.status)) ? getStorage(skill.id) : {};
  const oldN = skill.live || b.base || null;
  const dataCheck = !isEmptyStorage(herData) && oldN && oldN !== b.version ? { oldN, oldUrl: urlOf(oldN), oldFiles: readFiles(skill.id, oldN) } : null;
  const probeCache = new Map();
  const probe = (args) => {
    if (args.frameUrl !== dataCheck.oldUrl) return probeWithData(args);
    const key = `${JSON.stringify(args.storage).length}:${args.values.length}:${args.values.join('|').length}`;
    if (!probeCache.has(key)) probeCache.set(key, probeWithData(args));
    return probeCache.get(key);
  };
  let spec;
  const runDataCheck = async () => {
    const t = Date.now();
    const ds = await checkData({ storage: herData, oldUrl: dataCheck.oldUrl, newUrl: frameUrl, oldFiles: dataCheck.oldFiles, newFiles: files(), probe, hidesData: !!spec?.hidesData }).catch((e) => ({ pass: false, problems: [`The data check itself failed: ${clip(e.message, 200)}`], her: ['I could not check it against what you have saved'], stats: {} }));
    T('dataCheckSec', t);
    return ds;
  };

  // Runs one streamed model call and applies what it writes. Returns { text, written, patched, failed, gaveUp }.
  const bench = async (args) => {
    try {
      return await benchOnce(args);
    } catch (e) {
      // A stream that went quiet or a dropped connection half way through: nothing it wrote was applied yet
      // (files are saved only after the answer is complete), so the same bench simply goes again, once.
      if (args.again || e instanceof Stop || e.cancelled || !(e.stalled || isNetworkError(e)) || deadline - Date.now() < 60_000) throw e;
      emit(b, 'note', { text: `The connection dropped while writing (${clip(e.message, 80)}); starting that part again.` });
      for (const k of Object.keys(b.streams)) delete b.streams[k];
      return benchOnce({ ...args, again: true });
    }
  };
  const benchOnce = async ({ prompt, model, thinking, label, extraFiles = {} }) => {
    guard();
    const out = { text: '', written: [], patched: [], failed: [], gaveUp: null, extra: {} };
    const fstream = new FileStream({
      text: (t) => {
        out.text += t;
        if (t.trim()) emit(b, 'narration', { text: t });
      },
      start: (kind, name) => {
        if (kind === 'file') {
          b.streams[name] = '';
          setPhase(b, 'writing', `Writing ${name}`);
          emit(b, 'file_start', { path: name, bench: label });
        } else if (kind === 'patch') {
          setPhase(b, b.phase === 'polishing' ? 'polishing' : 'fixing', `Editing ${name}`);
        }
      },
      delta: (kind, name, delta, all) => {
        if (kind !== 'file') return;
        b.streams[name] = all;
        emit(b, 'file_delta', { path: name, text: delta });
      },
      end: (kind, name, content, complete) => {
        // The live preview keeps showing the streamed file until it is saved (below).
        if (kind === 'file' && (!complete || name in extraFiles)) delete b.streams[name];
        if (kind === 'file' && complete) emit(b, 'file_end', { path: name, bytes: content.length });
        if (kind === 'give_up') out.gaveUp = clip(noEmoji(content.trim()), 400) || 'This one is beyond my little workshop.';
        else if (!complete) out.failed.push(`${name} was cut off before <<<end>>>`);
        else if (kind === 'file' && name in extraFiles) out.extra[name] = content;
        else if (kind === 'file') out.written.push({ name, content: cleanFile(name, content) });
        else if (kind === 'patch') out.patched.push({ name, block: content });
      },
    });
    const started = Date.now();
    const r = await generate({ model, system: systemPrompt(), prompt, thinking, maxOutputTokens: 60000, kind: 'build', onText: (t) => fstream.push(t), onWait, signal: AbortSignal.timeout(Math.max(5000, deadline - Date.now())) });
    fstream.finish();
    r.model = model;
    spend(r);
    T(`${label}Sec`, started);
    for (const w of out.written) {
      try {
        if (w.name === 'manifest.json' && !parseJSONLoose(w.content)) throw new Error('manifest.json is not valid JSON');
        await write(w.name, w.content);
      } catch (e) {
        out.failed.push(e.message);
        emit(b, 'note', { text: e.message });
      } finally {
        delete b.streams[w.name];
      }
    }
    for (const p of out.patched) {
      const cur = files()[p.name];
      if (cur == null) {
        out.failed.push(`${p.name} does not exist yet; write it whole with a file block`);
        continue;
      }
      const res = applyPatch(cur, p.block);
      if (res.applied) {
        try {
          await write(p.name, res.content);
        } catch (e) {
          out.failed.push(e.message);
          continue;
        }
      }
      const st = diffStat(cur, res.content);
      emit(b, 'patch', { path: p.name, applied: res.applied, failed: res.failed.length, added: st.added, removed: st.removed });
      for (const f of res.failed) out.failed.push(`${p.name}: ${f.reason}${f.search ? ` (SEARCH began: ${clip(f.search, 90)})` : ''}`);
    }
    return out;
  };

  // The library components the manifest names are frozen into this version (lib.json) before Chrome opens it.
  const relink = () => {
    let m = {};
    try {
      m = JSON.parse(files()['manifest.json'] || '{}');
    } catch {}
    const names = Array.isArray(m.library) ? m.library : spec?.library || [];
    const r = linkLibrary(skill.id, b.version, names);
    b.library = r.linked;
    return r;
  };

  const runTests = async ({ desktop = false } = {}) => {
    guard();
    if (testRuns >= MAX_TEST_RUNS) throw new Error('Ran out of test runs');
    testRuns++;
    setPhase(b, 'testing', dataCheck ? `Testing on a phone, and with a copy of what she has saved (run ${testRuns})` : `Testing on a phone (run ${testRuns})`);
    const started = Date.now();
    const lib = relink();
    const [report, ds] = await Promise.all([testSkill({ frameUrl, files: files(), prev: lastReport, desktop, resolveDoors: testDoors(skill.id, files()) }), dataCheck ? runDataCheck() : null]);
    T('testSec', started);
    for (const u of lib.unknown) report.problems.push(`manifest.library names "${u}", which is not in the library; remove it or write the piece yourself`);
    if (lib.unknown.length) report.pass = false;
    if (ds) {
      report.problems.push(...ds.problems);
      report.dataContext = ds.context || '';
      report.pass = report.pass && ds.pass;
      report.datasafe = { pass: ds.pass, her: ds.her || [], stats: ds.stats || {}, ms: ds.ms };
      b.datasafe = { pass: ds.pass, her: ds.her || [], stats: ds.stats || {}, runs: (b.datasafe?.runs || 0) + 1, failedRuns: (b.datasafe?.failedRuns || 0) + (ds.pass ? 0 : 1) };
      emit(b, 'datasafe', { pass: ds.pass, her: ds.her || [], stats: ds.stats || {}, run: testRuns });
    }
    lastReport = report;
    const shot = report.shots.end || report.shots.start;
    if (shot) saveShot(path.join(vdir, 'shot.png'), report.shots.start || shot);
    emit(b, 'tests', {
      run: testRuns,
      pass: report.pass,
      problems: report.problems.map((p) => clip(p, 400)),
      warnings: report.warnings,
      tests: report.tests,
      toolTests: report.toolTests,
      console: report.console.slice(0, 6),
      reused: report.reused,
      ms: report.ms,
      shot: shot ? `/shot/${skill.id}/${b.version}?t=${frameToken(skill.id, b.version)}&r=${testRuns}` : null,
    });
    if (report.pass) bestPassing = { files: files(), report };
    return report;
  };

  try {
    // ----- 1. spec (or the one he prepared while she talked) -----
    setPhase(b, 'planning', b.revision ? `Reading ${skill.name}` : 'Making a plan');
    const t0 = Date.now();
    if (b.origin === 'repair' || b.origin === 'quick-fallback') {
      spec = parseSpec({ change: b.request, acceptance: ['The reported problem cannot happen again', 'Everything else works and looks exactly as before'], kind: skill.kind, name: skill.name }, { kind: skill.kind, name: skill.name });
    } else {
      const prepared = b.prepared ? await b.prepared.specP.catch(() => null) : null;
      if (prepared?.feasible !== undefined) {
        spec = prepared;
        b.reusedPrep = { score: b.prepared.score, usd: +(b.prepared.usd || 0).toFixed(4) };
        emit(b, 'note', { text: 'Using the plan I made while you were describing it.' });
      } else {
        guard();
        const before = files();
        const r = await makeSpec({ request: b.request, kind: b.kind, nameHint: b.nameHint, revision: b.revision, skill, files: before, memories: b.memories, dataShape: dataCheck ? shapeText(herData) : '' }, { onWait });
        spec = r.spec;
        r.model = models().fast;
        spend(r);
      }
    }
    T('specSec', t0);
    b.spec = spec;
    writeJSON(path.join(vdir, 'spec.json'), spec);
    emit(b, 'spec', { spec });
    // The chosen library components are there from the start, so the live preview works while it is written.
    if (spec.library?.length) b.library = linkLibrary(skill.id, b.version, spec.library).linked;
    if (!spec.feasible) throw Object.assign(new Stop(spec.reason || 'That one is beyond my little workshop.'), { gaveUp: true });
    narrate(b, b.revision ? `Changing ${skill.name}: ${clip(spec.change || b.request, 120)}` : `Making ${spec.name}: ${clip(spec.pitch, 140)}`);

    // ----- 1b. sketches for a big idea: she picks one (or says just build it) -----
    if (wantsSketches(spec, { revision: b.revision, origin: b.origin })) {
      const ts = Date.now();
      setPhase(b, 'sketching', 'Sketching three ways it could look');
      // Sharp on a phone (twice the pixels), the whole page down to 1,600 px (not just the first screen), and with
      // any box that cuts its words off let out first (fitSketch).
      const render = async (html) => {
        const png = await renderPage({
          html,
          viewport: { width: 412, height: 915, deviceScaleFactor: 2 },
          setup: async (page) => {
            const h = await page.evaluate(fitSketch).catch(() => 915);
            if (h > 915) await page.setViewport({ width: 412, height: Math.min(1600, h), deviceScaleFactor: 2 });
          },
        });
        // (shrinkImage limits the longest side: 3,200 keeps the full 824 px width and only makes it a WebP)
        return (await shrinkImage(Buffer.from(png).toString('base64'), 'image/png', 3200)).toString('base64');
      };
      let sk = b.prepared?.sketches?.variants?.length ? b.prepared.sketches : null;
      if (!sk) {
        guard();
        sk = await makeSketches({ spec, request: b.request, onWait, render }).catch((e) => ({ variants: [], usd: 0, error: e.message }));
        spend({ usd: sk.usd, model: models().fast, what: 'sketches' });
      }
      T('sketchSec', ts);
      if (sk.variants.length >= 2) {
        const dir = path.join(vdir, 'sketches');
        fs.mkdirSync(dir, { recursive: true });
        const items = [];
        for (const v of sk.variants) {
          if (v.image) fs.writeFileSync(path.join(dir, `sketch-${v.i}.webp`), Buffer.from(v.image, 'base64'));
          items.push({ i: v.i, title: v.title, note: v.note, url: `/sketch/${skill.id}/${b.version}/${v.i}?t=${frameToken(skill.id, b.version)}` });
        }
        writeJSON(path.join(dir, 'sketches.json'), sk.variants.map(({ image, ...v }) => v));
        b.sketches = { items, recommended: items[0].i, chosen: null };
        setPhase(b, 'choosing', 'Waiting for her to pick a sketch');
        emit(b, 'sketches', { items, recommended: b.sketches.recommended, waitSec: SKETCH_WAIT_MS / 1000 });
        const tw = Date.now();
        const n = await new Promise((resolve) => {
          const timer = setTimeout(() => resolve(-1), SKETCH_WAIT_MS);
          b.sketchWait = (x) => {
            clearTimeout(timer);
            resolve(x);
          };
        });
        delete b.sketchWait;
        T('sketchWaitSec', tw);
        const chosen = n > 0 ? n : b.sketches.recommended;
        b.sketches.chosen = chosen;
        b.sketches.by = n > 0 ? 'her' : n === 0 ? 'any' : 'timeout';
        const v = sk.variants.find((x) => x.i === chosen) || sk.variants[0];
        spec.sketch = { title: v.title, note: v.note, html: v.html };
        emit(b, 'sketch_chosen', { chosen, by: b.sketches.by, title: v.title });
        narrate(b, n > 0 ? `Building the "${v.title}" one` : `Going with my favourite, "${v.title}"`);
      }
    }

    // ----- 2. paint (in the background) and write -----
    let painted = 0;
    for (const img of (spec.images || []).slice(0, PER_BUILD)) {
      imageJobs.push(
        (async () => {
          const started = Date.now();
          emit(b, 'painting', { name: img.name });
          const pic = await paint({ sid: skill.id, n: b.version, name: img.name, prompt: img.prompt, role: img.role, accent: spec.color, painted: painted++ });
          spend({ usd: 0.039, model: config().models.image, what: 'image' });
          T('paintSec', started);
          emit(b, 'image', { name: pic.file, role: pic.role, url: `/asset/${skill.id}/${b.version}/${pic.file}?t=${frameToken(skill.id, b.version)}` });
        })().catch((e) => emit(b, 'note', { text: e.capped ? clip(e.message, 160) : `Could not paint ${img.name}: ${clip(e.message, 160)}` })),
      );
    }

    const c = config();
    const today = `Today is ${localNow(c.timezone)}.`;
    const lessons = lessonsBlock(spec.kind, b.request);
    const specBlock = `\n# Spec\n${specText(spec)}\n`;
    const libBlock = spec.library?.length ? `\n# Library components for this skill (frozen in and loaded before your scripts; call them, never re-implement them, and list them in manifest.json "library")\n${apiText(spec.library)}\n` : '';
    const sketchBlock = spec.sketch ? `\n# The design she picked (a static sketch: follow its layout, hierarchy and feel, then make it real and complete)\n${clip(spec.sketch.html, 9000)}\n` : '';
    let writers;
    const jobs = [];
    const run = (args) => (jobs.push(args), bench(args));
    if (b.revision) {
      const cur = files();
      const assets = listAssets(skill.id, b.version);
      const dataBlock = dataCheck ? `\nShe already has saved data in this skill. Its shape (code names only, no values):\n${shapeText(herData)}\nKeep reading and writing exactly this format. ${spec.migration ? `This change needs a migration: ${spec.migration}. Write it so it runs once on load (in ui.html, and make tools.js accept both the old and new shape), converts without losing any value, and keeps working when some items still have the old shape.` : 'If you must change the format, convert old data on load without losing any value.'} Before it reaches her, the new version is opened with a copy of her real data and compared with the old one.\n` : '';
      const prompt = `${today}\n${b.origin === 'repair' ? 'Self-repair' : 'A change'} to the existing skill "${skill.name}" (${skill.kind}): ${b.request}\n${specBlock}${libBlock}${dataBlock}${lessons}\nCurrent files:\n${filesBlock(cur)}${assets.length ? `\nPictures available via bear.image(): ${assets.join(', ')}\n` : ''}\nMake exactly this change with the smallest patches that do it, keep everything else as it is (same look, same saved data format), and update manifest.json tests if the change affects them.${spec.abilities?.some((a) => a.name === 'summary') && !/\btools\.summary\s*=/.test(cur['tools.js'] || '') ? ' Also add the small "summary" ability the spec lists (tools.js, a manifest "tools" entry and a toolTest), reading the saved data as it is after this change.' : ''} Use patch blocks; write a whole file only if most of it changes.${b.origin === 'repair' ? '\nBegin with one line "ROOT CAUSE: ..." and, if a general rule would have prevented it in any app, one line "LESSON: ...". Add a UI test that would have caught it if you can.' : ''}`;
      writers = [run({ prompt, model: models().big, thinking: 'LOW', label: 'write' })];
    } else if (spec.kind === 'both') {
      const ui = `${today}\nBuild this skill from the spec. ${c.herName} asked: "${b.request}"\n${specBlock}${libBlock}${sketchBlock}${lessons}\nA second bench is writing tools.js and the abilities part of manifest.json at the same time, from the same spec: use exactly the saved data shapes and ability names the spec gives.\nWrite ui.html first, then manifest.json with everything except "tools", "toolTests" and "schedules" (they are merged in).`;
      const tools = `${today}\nWrite the abilities of this skill from the spec. ${c.herName} asked: "${b.request}"\n${specBlock}${lessons}\nA second bench is writing ui.html at the same time, from the same spec: read and write exactly the saved data shapes the spec gives (bear.db('x') is storage["db:x"], an array of items with id and createdAt).\nWrite tools.js first, then a block <<<file:abilities.json>>> holding {"tools": [...], "toolTests": [...], "schedules": [...]} exactly as they go into manifest.json (toolTests with "storage" fixtures where the ability reads saved data).`;
      writers = [run({ prompt: ui, model: models().big, thinking: writeThinking(spec), label: 'writeUi' }), run({ prompt: tools, model: models().big, thinking: 'LOW', label: 'writeTools', extraFiles: { 'abilities.json': true } })];
    } else {
      const order = spec.kind === 'ability' ? 'Write tools.js, then manifest.json.' : spec.abilities?.length ? 'Write ui.html first, then tools.js with only the abilities the spec lists (summary reads the same storage keys ui.html saves), then manifest.json with their "tools" declarations and a "toolTests" entry each.' : 'Write ui.html first, then manifest.json.';
      const prompt = `${today}\nBuild this skill from the spec. ${c.herName} asked: "${b.request}"\n${specBlock}${spec.kind === 'ability' ? '' : libBlock + sketchBlock}${lessons}\n${order}`;
      writers = [run({ prompt, model: models().big, thinking: writeThinking(spec), label: 'write' })];
    }
    const outs = await Promise.all(writers);
    // A writer that only talked (no file or patch block at all) is asked once more at once: far cheaper than a fix round.
    for (let i = 0; i < outs.length; i++) {
      const o = outs[i];
      if (o.written.length || o.patched.length || o.failed.length || o.gaveUp || Object.keys(o.extra).length) continue;
      emit(b, 'note', { text: 'That answer had no changes in it; asking again.' });
      const again = await bench({ ...jobs[i], prompt: `${jobs[i].prompt}\n\nYour last answer only described the work and held no file or patch blocks, so nothing changed. Answer again with the blocks themselves.` });
      again.text = `${o.text}\n${again.text}`;
      outs[i] = again;
    }
    const firstLearned = extractLessons(outs.map((o) => o.text).join('\n'));
    if (firstLearned.rootCause) emit(b, 'root_cause', { text: firstLearned.rootCause });
    const gaveUp = outs.find((o) => o.gaveUp);
    if (gaveUp && !outs.some((o) => o.written.length || o.patched.length)) throw Object.assign(new Stop(gaveUp.gaveUp), { gaveUp: true });
    // Put the manifest together (the abilities bench's part, and the spec for anything missing).
    const abil = outs.map((o) => o.extra['abilities.json']).find(Boolean);
    const fNow = files();
    if (fNow['manifest.json'] != null || abil) {
      const merged = assembleManifest(fNow['manifest.json'] || '{}', spec, abil ? parseJSONLoose(abil) : null);
      if (merged !== fNow['manifest.json']) await write('manifest.json', merged);
    }
    let pendingProblems = outs.flatMap((o) => o.failed);
    // The pictures must be in the folder before Chrome opens the page.
    const tWait = Date.now();
    await Promise.all(imageJobs);
    if (imageJobs.length) T('waitForPaintSec', tWait);

    // ----- 3..5. test (with the code review alongside), critique and the AI tester, fix, polish -----
    const reviewP = b.origin === 'repair' ? null : selfReview({ spec, files: files(), onWait }).catch((e) => ({ bugs: [], error: e.message }));
    const wantsTester = cfg.tester !== false && ['app', 'both'].includes(spec.kind) && !['repair', 'quick-fallback'].includes(b.origin);
    let testerP = null;
    const startTester = () => {
      if (!wantsTester || testerP) return;
      const synthetic = isEmptyStorage(herData) ? null : twin(herData); // never her real data
      const ts = Date.now();
      emit(b, 'tester_start', {});
      testerP = runTester({ spec, open: () => openDriver({ frameUrl, storage: synthetic }), onWait, caps: b.revision ? { goals: 2 } : {} })
        .then((r) => {
          T('testerSec', ts);
          spend({ usd: r.usd, model: models().fast, what: 'tester' });
          r.shots.forEach((s, i) => saveShot(path.join(vdir, `tester-${i + 1}.png`), s.shot));
          b.tester = { goals: r.goals, findings: r.findings, usd: r.usd, ms: r.ms, calls: r.calls, actions: r.actions };
          emit(b, 'tester', b.tester);
          return r;
        })
        .catch((e) => ({ goals: [], findings: [], usd: 0, error: e.message }));
    };
    let report = await runTests({ desktop: true });
    let review = { bugs: [] };
    if (reviewP) {
      const tr = Date.now();
      review = await reviewP;
      T('reviewWaitSec', tr);
      spend(review);
      if (review.bugs?.length) emit(b, 'review', { bugs: review.bugs.slice(0, 6) });
    }
    let reviewUsed = false;
    let critiqued = false;
    let polished = false;
    let fixRounds = 0;
    let lastFailKey = '';
    let useBig = false;
    let tester = null;
    let testerUsed = false;
    for (;;) {
      guard();
      let mode = null;
      let issues = [];
      let testerNow = null;
      if (report.pass) {
        startTester();
        const serious = reviewUsed ? [] : (review.bugs || []).filter((x) => x.severity === 'high');
        if (serious.length) mode = 'fix';
        else if (!critiqued) {
          critiqued = true;
          if (report.shots.start || report.shots.desktop) {
            setPhase(b, 'reviewing', wantsTester ? 'Looking at it like a picky designer, while a tester tries it like she would' : 'Looking at it like a picky designer');
            const tc = Date.now();
            const [cr, tr] = await Promise.all([critique({ spec, files: files(), report, onWait }).catch((e) => ({ verdict: 'ship', issues: [], error: e.message })), testerP]);
            T('critiqueSec', tc);
            spend(cr);
            tester = tr;
            b.critique = { verdict: cr.verdict, score: cr.score, issues: cr.issues };
            emit(b, 'critique', { verdict: cr.verdict, score: cr.score, issues: (cr.issues || []).slice(0, 6) });
            if (cr.say) spec.finalSay = cr.say;
            if (cr.howTo) spec.finalHowTo = cr.howTo;
            issues = (cr.issues || []).filter((x) => x.severity === 'high' || x.severity === 'medium');
            const tf = tester?.findings || [];
            if (tf.length && !testerUsed) {
              testerUsed = true;
              testerNow = tester;
              if (tf.some((f) => f.severity === 'high')) mode = 'fix';
              else if (!polished) mode = 'polish';
            }
            if (!mode && cr.verdict !== 'ship' && issues.length && !polished) mode = 'polish';
          } else if (testerP) tester = await testerP;
        }
        if (!mode) break;
      } else mode = 'fix';
      if (fixRounds >= MAX_FIX_ROUNDS || Date.now() > deadline - 40_000) {
        if (bestPassing) break;
        throw new Error(`Could not make the tests pass (${clip(summarizeFailures(report), 200)})`);
      }
      fixRounds++;
      const polishing = mode === 'polish';
      if (polishing) polished = true;
      const failKey = summarizeFailures(report);
      if (!polishing && failKey && failKey === lastFailKey) useBig = true; // the same failure twice: call in the big model
      lastFailKey = failKey;
      // Every fix goes to the big model with light thinking (more thinking if the same failure comes back). On the
      // benchmarks it patched in 5-25 s, where the fast model with medium thinking took 26-195 s for about the same cost.
      const model = models().big;
      const what = polishing ? [...issues.map((i) => i.problem), ...(testerNow?.findings || []).map((f) => f.problem)].join('; ') : report.pass ? [...(review.bugs || []).map((x) => x.problem), ...(testerNow?.findings || []).map((f) => f.problem)].join('; ') : firstFailure(report);
      setPhase(b, polishing ? 'polishing' : 'fixing', polishing ? 'Polishing what the critique and the tester found' : `Fixing ${clip(what, 70)}`);
      narrate(b, `${polishing ? 'Polishing' : 'Fixing'}: ${clip(what, 150)}`);
      const prompt = fixPrompt({ b, spec, files: files(), report, review: reviewUsed ? null : review, issues, polishing, pendingProblems, skill, tester: testerNow });
      reviewUsed = true;
      pendingProblems = [];
      const wasPassing = report.pass;
      let out;
      try {
        out = await bench({ prompt, model, thinking: useBig ? 'MEDIUM' : 'LOW', label: polishing ? 'polish' : 'fix' });
      } catch (e) {
        // The model went quiet, the network dropped or time ran out mid-fix: a passing version is still a good ending.
        if (!bestPassing || e instanceof Stop) throw e;
        emit(b, 'note', { text: `Stopped ${polishing ? 'polishing' : 'fixing'}: ${clip(e.message, 120)}` });
        for (const [f, content] of Object.entries(bestPassing.files)) await write(f, content);
        relink();
        report = bestPassing.report;
        lastReport = report;
        break;
      }
      if (out.gaveUp && !out.written.length && !out.patched.length) {
        if (bestPassing) break;
        throw Object.assign(new Stop(out.gaveUp), { gaveUp: true });
      }
      pendingProblems = out.failed;
      const learned = extractLessons(out.text);
      if (learned.rootCause) emit(b, 'root_cause', { text: learned.rootCause });
      if (!out.written.length && !out.patched.some((x) => x)) {
        if (wasPassing && bestPassing) break;
        pendingProblems.push('Your answer changed no files. Write patch blocks (or whole files) that fix the failures.');
        useBig = true;
        continue;
      }
      report = await runTests({ desktop: !critiqued });
      if (report.pass && !wasPassing) {
        // The fix worked, so its lesson is real: keep it for future builds.
        for (const l of learned.lessons) {
          const r = addLesson(l, { source: b.origin === 'repair' ? 'repair' : 'build', skill: skill.id });
          if (r.lesson) emit(b, 'lesson', { text: r.lesson.text, merged: r.merged });
        }
      }
    }
    if (testerP && !tester) tester = await testerP;
    // Never end worse than the best passing version.
    if (!lastReport?.pass && bestPassing) {
      for (const [f, content] of Object.entries(bestPassing.files)) await write(f, content);
      relink();
      lastReport = bestPassing.report;
      emit(b, 'note', { text: 'Went back to the last version that passed every test.' });
    }
    if (!lastReport?.pass) {
      // Her data comes first: a version that would lose or hide what she saved is never offered to her.
      if (lastReport?.datasafe && !lastReport.datasafe.pass) {
        const why = (lastReport.datasafe.her || []).join(', and ') || 'it did not get on with what you have saved';
        throw Object.assign(new Stop(`I stopped before this change reached you: when I tried it with a copy of what you have saved in ${skill.name}, ${why}. Your app is exactly as it was, and nothing of yours was touched.`), { dataRefused: true });
      }
      throw new Error('The tests did not pass');
    }
    if (b.origin === 'repair') for (const l of firstLearned.lessons) addLesson(l, { source: 'repair', skill: skill.id });
    outcome = { ok: true, summary: clip(noEmoji(spec.finalSay || spec.say || `I made ${spec.name} for you.`), 600), howTo: clip(noEmoji(spec.finalHowTo || spec.howTo || ''), 300) };
  } catch (e) {
    if (e instanceof Stop) outcome = { ok: false, summary: clip(e.message, 600), gaveUp: !!e.gaveUp, dataRefused: !!e.dataRefused };
    else outcome = { ok: false, summary: e?.code === 'BUDGET' ? `I ran out of building energy: ${e.message}.` : `I got stuck: ${clip(e.message, 300)}`, error: true };
    log('build failed', b.id, e?.message);
  }
  if (b.sketchWait) b.sketchWait(-1);
  await Promise.allSettled(imageJobs);
  b.status = outcome.ok ? 'done' : 'failed';
  b.endedAt = new Date().toISOString();
  b.timings.totalSec = +((Date.now() - b.started) / 1000).toFixed(1);
  b.timings.testRuns = testRuns;
  b.result = outcome;
  const updated = finishVersion(skill.id, b.version, { ok: outcome.ok, summary: outcome.summary, report: lastReport && { ...lastReport, shots: undefined, uiResult: undefined, dataContext: undefined } });
  setPhase(b, outcome.ok ? 'ready' : 'failed', outcome.ok ? 'Ready for you to try' : 'Did not work out');
  emit(b, 'done', { ok: outcome.ok, summary: outcome.summary, howTo: outcome.howTo, skill: updated.id, name: updated.name, icon: updated.icon, version: b.version, usd: +b.usd.toFixed(4), gaveUp: !!outcome.gaveUp, dataRefused: !!outcome.dataRefused, origin: b.origin || 'her', revision: b.revision, timings: b.timings, datasafe: b.datasafe || null, tester: b.tester ? { goals: b.tester.goals.map((g) => ({ goal: g.goal, ok: g.ok, status: g.status })), findings: b.tester.findings.length } : null, library: b.library || [], reusedPrep: b.reusedPrep || null });
}

// A large new app (several screens, a game with an opponent, real rules) is written with more thinking: a few
// cents more and some seconds longer, against whole fix rounds saved. Everything else keeps light thinking.
export function writeThinking(spec) {
  const text = `${spec?.pitch || ''} ${(spec?.features || []).join(' ')} ${(spec?.acceptance || []).join(' ')}`;
  return spec?.size === 'large' || /\b(opponent|computer player|plays against|chess|draughts|checkers|physics|simulat|solver|pathfind|algorithm)\b/i.test(text) ? 'MEDIUM' : 'LOW';
}

function summarizeFailures(r) {
  if (!r) return '';
  return [...r.problems, ...r.tests.filter((t) => !t.ok).map((t) => `${t.name}: ${t.detail}`), ...r.toolTests.filter((t) => !t.ok).map((t) => `${t.tool}: ${t.detail}`)].join(' | ');
}

function firstFailure(r) {
  if (!r) return 'the build';
  if (r.problems[0]) return r.problems[0];
  const t = r.tests.find((x) => !x.ok);
  if (t) return `"${t.name}"`;
  const tt = r.toolTests.find((x) => !x.ok);
  if (tt) return `${tt.tool}()`;
  return 'a detail';
}

// A failure the fast model can fix: a couple of failing steps, nothing structural.
function isSmallFailure(r) {
  if (!r) return false;
  if (r.problems.some((p) => /does not parse|blank|does not run|not valid JSON|is missing|needs ui.html|needs tools.js|test bench failed|^Data safety/i.test(p))) return false;
  const bad = r.tests.filter((t) => !t.ok).length + r.toolTests.filter((t) => !t.ok).length + r.problems.length;
  return bad > 0 && bad <= 2;
}

function fixPrompt({ b, spec, files, report, review, issues, polishing, pendingProblems, skill, tester }) {
  const c = config();
  const L = [];
  L.push(`Today is ${localNow(c.timezone)}.`);
  L.push(`${polishing ? 'Polish' : 'Fix'} the skill "${spec.name}" (${spec.kind}). ${b.revision ? `It is a change she asked for: ${b.request}` : `She asked: "${b.request}"`}`);
  L.push(`# Spec\n${specText(spec)}`);
  const ls = relevantLessons({ kind: spec.kind, text: `${summarizeFailures(report)} ${b.request}`, limit: 5 });
  if (ls.length) L.push(`Lessons from earlier builds:\n${ls.map((l) => `- ${l.text}`).join('\n')}`);
  L.push(`# Current files${filesBlock(files)}`);
  if (pendingProblems?.length) L.push(`# Your last answer could not be fully applied\n${pendingProblems.map((p) => `- ${p}`).join('\n')}`);
  const fails = [];
  for (const p of report.problems) fails.push(`- problem: ${p}`);
  for (const t of report.tests.filter((x) => !x.ok)) fails.push(`- UI test "${t.name}" failed at ${t.detail}`);
  for (const t of report.toolTests.filter((x) => !x.ok)) fails.push(`- ability test ${t.tool}(${clip(JSON.stringify(t.input), 160)}): ${t.detail}`);
  if (fails.length) L.push(`# Test report (run on a 412x915 phone)\n${fails.join('\n')}`);
  if (report.console.length) L.push(`# Console\n${report.console.slice(0, 8).join('\n')}`);
  const sites = (report.errorSites || []).filter((x) => x.excerpt);
  if (sites.length) L.push(`# Where it broke (ui.html as it is now; > marks the line that threw)\n${sites.map((x) => `${x.msg}, while ${x.during}${x.fn ? `, in ${x.fn}()` : ''}:\n${x.excerpt}`).join('\n\n')}`);
  if (report.dom?.outline && report.tests.some((t) => !t.ok)) L.push(`# The page when "${report.dom.test}" failed (DOM outline)\n${clip(report.dom.outline, 3200)}`);
  if (report.bridgeCalls?.length) L.push(`# Calls to window.bear during the tests\n${report.bridgeCalls.slice(0, 12).join('\n')}`);
  const warn = (report.warnings || []).filter((w) => !/No UI tests|No ability tests/.test(w));
  if (warn.length) L.push(`# Warnings\n${warn.map((w) => `- ${w}`).join('\n')}`);
  const bugs = (review?.bugs || []).filter((x) => x.severity === 'high' || x.severity === 'medium');
  if (bugs.length) L.push(`# A code review found\n${bugs.map((x) => `- (${x.severity}) ${x.file || ''}: ${x.problem}${x.fix ? ` Fix: ${x.fix}` : ''}`).join('\n')}`);
  if (issues.length) L.push(`# The visual critique of the screenshots found\n${issues.map((x) => `- (${x.severity}) ${x.problem}${x.fix ? ` Fix: ${x.fix}` : ''}`).join('\n')}`);
  if (tester?.findings?.length) L.push(`# A tester used it like she would (phone, made-up data) and found\n${findingsText(tester)}\nFix the app so these steps work and are obvious; if a finding is clearly wrong about the app, leave it.`);
  if (report.dataContext) L.push(`# Her saved data (the data check)\n${report.dataContext}\nFix the code so it reads her data as it is (and any older shapes), shows everything the old version showed, and never drops a saved value. Add a UI test that starts with the synthetic copy ("storage" on the test) if it helps.`);
  if (spec.library?.length) L.push(`# Library components in use (already loaded; their code is not yours to edit)\n${apiText(spec.library)}`);
  L.push(
    polishing
      ? 'Make these improvements with small patches. Keep every test passing and every feature working.'
      : `Find the real cause of each failure (read the console, the DOM outline and the failed step; the test steps are a fixed robot, so fix the app, or fix a test only if the test itself is wrong). Start your answer with one line per distinct failure:
ROOT CAUSE: what was actually wrong
Then at most one line:
LESSON: a short general rule that would have prevented it in any future skill (not specific to this app), or nothing if there is none.
Then the patch blocks (or whole files if a file needs rewriting).`,
  );
  return L.join('\n\n');
}

function saveShot(file, base64) {
  try {
    fs.writeFileSync(file, Buffer.from(base64, 'base64'));
  } catch (e) {
    log('could not save screenshot', e.message);
  }
}

export const _test = { FileStream, cleanFile, assembleManifest, isSmallFailure, summarizeFailures, fixPrompt, builds };
