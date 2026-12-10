// The workshop: how the bear programs itself.
//
// A build is a loop with the builder model:
//   plan -> write files -> run_tests (headless Chrome + QuickJS + screenshots it looks at) -> fix -> ... -> finish
// Files are streamed as plain text between <<<file:NAME>>> and <<<end>>> markers, so the app can show the
// code appearing live. Everything a build writes lands in a new numbered version of one skill; nothing
// outside that folder can be touched, and nothing goes live until someone approves it.
import { SKILL_ICONS } from '../public/js/icons.js';
import fs from 'node:fs';
import path from 'node:path';
import { ai, record, assertBudget, makeImage, BudgetError } from './gemini.js';
import { config } from './config.js';
import {
  createSkill,
  getSkill,
  startVersion,
  readFiles,
  writeVersionFile,
  finishVersion,
  saveAsset,
  listAssets,
  versionDir,
  frameToken,
  catalog,
  FILES,
} from './skills.js';
import { testSkill, shrinkImage } from './harness.js';
import { tasteNotes } from './taste.js';
import { dataPath, writeJSON, readJSON, id as newId, clip, log, sleep, localNow } from './util.js';

const MAX_ROUNDS = 16;
const MAX_TEST_RUNS = 9;
const MAX_IMAGES = 4;
const MAX_MINUTES = 14;

let BASE_URL = 'http://127.0.0.1:8787';
export function setBaseUrl(u) {
  BASE_URL = u;
}

// ---------- build state and events ----------
const builds = new Map(); // id -> state
const queue = [];
let running = null;
const globalListeners = new Set();

export function onBuildEvent(fn) {
  globalListeners.add(fn);
  return () => globalListeners.delete(fn);
}

function emit(b, type, data = {}) {
  const ev = { build: b.id, skill: b.skillId, type, t: Date.now() - b.started, ...data };
  if (type !== 'file_delta') {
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

export function buildSnapshot(buildId) {
  const b = builds.get(buildId) || readJSON(dataPath('builds', `${buildId}.json`), null);
  if (!b) return null;
  const files = b.skillId && b.version ? readFiles(b.skillId, b.version) : {};
  if (b.streaming) files[b.streaming.name] = b.streaming.content;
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
    log: (b.log || []).slice(-120),
    result: b.result || null,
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
    .map((b) => ({ id: b.id, skillId: b.skillId, version: b.version, request: b.request, status: b.status, usd: b.usd, startedAt: b.startedAt, endedAt: b.endedAt, summary: b.result?.summary }));
}

// ---------- public entry ----------
export function startBuild({ request, kind, nameHint, skillId, origin = 'her' }) {
  request = String(request || '').trim();
  if (request.length < 3) throw new Error('Tell me what to build');
  let skill = skillId ? getSkill(skillId) : null;
  if (skillId && !skill) throw new Error(`No skill called ${skillId}`);
  if (!skill) skill = createSkill({ name: nameHint || request, request, kind });
  if (skill.building) throw new Error(`${skill.name} is already being built`);
  const b = {
    id: newId('b'),
    skillId: skill.id,
    revision: !!skillId,
    request: clip(request, 2000),
    kind: kind || skill.kind,
    nameHint,
    origin,
    status: 'queued',
    phase: 'queued',
    phaseText: 'Waiting for the workbench',
    started: Date.now(),
    startedAt: new Date().toISOString(),
    usd: 0,
    log: [],
    listeners: new Set(),
  };
  b.version = startVersion(skill.id, b.id, request);
  builds.set(b.id, b);
  queue.push(b);
  emit(b, 'queued', { request: b.request, revision: b.revision, origin });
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
  const { listeners, streaming, contents, ...rest } = b;
  writeJSON(dataPath('builds', `${b.id}.json`), rest);
}

// ---------- the agent ----------
const TOOLS = [
  {
    name: 'run_tests',
    description:
      'Save nothing new; run the current files on the test bench. Opens ui.html in headless Chrome at 412x915 (a Pixel phone), runs manifest.tests, checks for errors/blank/overflow, runs manifest.toolTests in the sandbox, and returns the results plus screenshots of the page right after load and after the last test. Look closely at the screenshots.',
    parametersJsonSchema: { type: 'object', properties: {} },
  },
  {
    name: 'edit_file',
    description: 'Replace one exact snippet in a file. `find` must appear exactly once. Best for small fixes; for big changes rewrite the whole file with a file block.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', enum: FILES },
        find: { type: 'string', description: 'Exact text currently in the file (include enough context to be unique)' },
        replace: { type: 'string' },
      },
      required: ['path', 'find', 'replace'],
    },
  },
  {
    name: 'read_file',
    description: 'Read the current contents of one file.',
    parametersJsonSchema: { type: 'object', properties: { path: { type: 'string', enum: FILES } }, required: ['path'] },
  },
  {
    name: 'make_image',
    description:
      'Paint one picture for the skill (a character, background, sticker, card art...). It is saved as a small WebP that ui.html gets with bear.image(name), as a data: URL. Use sparingly (max 4 per build); CSS/SVG is better for simple shapes.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'short-kebab-name, e.g. "honey-jar"' },
        prompt: { type: 'string', description: 'What to paint, including style (e.g. "refined watercolor illustration of a honey jar, muted palette, soft shading, plain background")' },
        size: { type: 'integer', description: 'Longest side in px, 128-768 (default 512)' },
      },
      required: ['name', 'prompt'],
    },
  },
  {
    name: 'finish',
    description: 'Call only after the latest run_tests passed AND the screenshots look polished. Hands the skill over for approval.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'One or two friendly sentences, spoken by the bear, about what you made (or changed).' },
        how_to_use: { type: 'string', description: 'One short sentence on how to use it.' },
      },
      required: ['summary'],
    },
  },
  {
    name: 'give_up',
    description: 'Stop because the request cannot be built safely or at all inside the sandbox (for example it needs the internet, a real payment, or something harmful). Explain kindly.',
    parametersJsonSchema: { type: 'object', properties: { reason: { type: 'string' } }, required: ['reason'] },
  },
];

// What he has learned about her taste from how she reacted to earlier builds (empty until he knows some).
function tasteSection() {
  const notes = tasteNotes();
  if (!notes.length) return '';
  return `
## What she likes, learned from how she reacts to what you build
${notes.map((n) => `- ${n.text}`).join('\n')}
Let these guide your choices wherever they fit; what she asks for in this request always comes first.
`;
}

function systemPrompt() {
  const c = config();
  return `You are the workshop of ${c.bearName}, a cuddly teddy-bear AI companion that ${c.creatorName} made for ${c.herName}. You extend ${c.bearName} by writing new SKILLS: small, polished, self-contained programs. You are an excellent product designer and front-end engineer. Everything you make should feel handcrafted, delightful and bug-free on a phone.

# What a skill is
A skill is a folder with up to three files:
- manifest.json (always)
- ui.html: an "app" she opens on her phone (games, trackers, journals, quizzes, timers, art toys, love notes...)
- tools.js: an "ability" ${c.bearName} can call by itself while talking (calculators, countdowns, list keepers, generators, lookups over saved data...)
kind is "app", "ability" or "both".

## manifest.json
{
  "name": "Star Catcher",            // short, elegant, Title Case
  "icon": "star",                    // one of: ${SKILL_ICONS.join(', ')}
  "description": "Catch falling stars before they hit the ground.",
  "kind": "app",
  "color": "#f2b544",
  "tools": [                          // abilities only
    { "name": "days_until", "description": "Days until a date. Use when she asks how long until something.",
      "parameters": { "type": "object", "properties": { "date": { "type": "string", "description": "YYYY-MM-DD" } }, "required": ["date"] } }
  ],
  "toolTests": [ { "tool": "days_until", "input": { "date": "2030-01-01" }, "expect": "days" } ],
  "schedules": [ { "tool": "daily_check", "at": "09:00" } ],   // optional, abilities only (see below)
  "tests": [                          // apps: each test reloads the page fresh, then runs steps in order
    { "name": "start and score", "steps": [
      { "tap": "#start" }, { "wait": 400 }, { "expectVisible": "#game" },
      { "check": "document.querySelectorAll('.star').length > 0" }, { "expectText": "score" } ] }
  ]
}
Step types: tap (CSS selector), type ([selector, text]), press (key name), wait (ms, max 5000), expectText (case-insensitive text somewhere on the page), expectVisible (selector), expectHidden (selector), check (a JS expression that must become truthy within 3 s), expectSaid (text the app passed to bear.say).
Write 2-5 tests that walk through the real flows. Tests must be deterministic (do not depend on luck or exact timing); add hooks such as ids, data attributes or a window.__test helper if needed.

## ui.html rules (the frame is locked down)
- One self-contained HTML file: inline <style> and <script>. No external files, fonts, CDNs, images by URL, fetch/XHR/WebSocket, localStorage/sessionStorage/indexedDB/cookies (they throw), alert/confirm/prompt, eval/new Function, iframes, or forms that submit.
- Persist with the async bridge: await bear.storage.get(key, default) / bear.storage.set(key, value) / bear.storage.remove(key) / bear.storage.all(). Values are JSON.
- The bridge (window.bear) also has:
  bear.say(text, mood?)   ${c.bearName} says a short line out loud (keep it under 20 words; don't spam it)
  bear.mood(name) / bear.act(name)   moods: happy excited love curious thinking shy sad surprised sleepy proud silly; actions: wave hug nod shake bounce dance spin giggle shrug clap celebrate
  bear.celebrate()   confetti + happy bear
  bear.haptic(ms or pattern)   phone vibration
  bear.ask(prompt, {system?})   returns text written by an AI model. It costs money: call it only on a clear user action, never in loops or timers
  bear.tool(name, input)   calls one of this skill's own abilities (tools.js) and returns { ok, result }
  bear.image(name)   data: URL of a picture you painted with make_image (or null)
  bear.user.name, bear.name (his full name), bear.nickname (first name, for buttons and sentences): never hard-code the bear's name in text, it can change
  bear.theme (fur, cream, honey, rose, sage, ink hex colors), bear.test (true on the test bench)
  bear.close()   closes the app
  bear.on('storage', (all) => ...)   fires with all saved data when ${c.bearName} changes it while the app is open (she asked out loud, e.g. "add Mom's birthday"): re-render from it
- CSS variables are provided: --bear-fur --bear-fur-dark --bear-cream --bear-honey --bear-rose --bear-sage --bear-ink --bear-bg --bear-font.
- Sound: synthesize it with the Web Audio API (start the AudioContext on the first tap). No audio files.
- The host draws its own close and talk buttons in the top-right corner: keep the top-right 64 px wide x 120 px tall area free of controls.

## Design bar
- Phone first: 412x915 CSS px, portrait, with env(safe-area-inset-*) padding. Nothing may overflow horizontally. Text at least 15px; tap targets at least 44px.
- Refined and grown-up, like a premium app from a good design studio, never childish: a calm warm-neutral palette (oat, linen, walnut, sage, slate, one accent such as brass #a9854a), a clear type hierarchy (a serif such as ui-serif/Georgia for headings, system-ui for text), generous spacing, hairline borders, soft restrained shadows, a clear focal point. Smooth 60fps animation (transform/opacity, requestAnimationFrame) and small, tasteful touches of delight (a gentle ease, a soft sound).
- No emoji anywhere in the interface. For symbols draw simple inline SVG line icons (24x24 viewBox, stroke="currentColor", stroke-width 1.6, round caps). Use ${c.herName}'s name where it feels natural.
- Complete, not a demo: real game loops with win/lose and restart, empty states, saved progress or high scores when it makes sense, and no dead buttons.
- Accessible: good contrast, aria-labels on icon buttons, works with touch and mouse.
${tasteSection()}
## tools.js rules (abilities)
Runs in a tiny sandboxed JavaScript engine (QuickJS), synchronously, with a 1.5 s limit. No imports, network, timers, async, or Intl (do date math by hand; Date itself works).
Define handlers on the provided object:
  tools.days_until = function (input, ctx) { ...; return { days: 12, sentence: "12 days to go!" }; };
ctx = { now (ISO string), timezone, localTime, user: { name }, storage } where storage is a plain object you may change; it is saved after the call and shared with ui.html's bear.storage. Return small JSON that ${c.bearName} can read and say out loud (include a ready-made sentence).
Daily checks (optional): list an ability in "schedules" with a local time ("at": "HH:MM") and ${c.bearName} runs it once a day on his own. If it returns { notify: "one short sentence in your own voice" }, he tells her (out loud if she's talking to him, otherwise as a notification); return { notify: "" } or nothing when there is nothing worth saying. Use this only when it truly helps her (a countdown reaching a week away, a streak about to break, a reminder she set in the app), never every day for the sake of it, and give the ability a toolTest too.

# How you work
1. In one or two sentences, say what you will make and how it will feel.
2. Write every file as a block, exactly like this (the markers on their own lines, nothing else on those lines, no markdown fences):
<<<file:manifest.json>>>
{ ... }
<<<end>>>
<<<file:ui.html>>>
<!doctype html> ...
<<<end>>>
A block always holds the complete file. For small fixes later, use edit_file instead.
3. Call run_tests. Read every problem, failed step and console error, and study the screenshots like a picky designer: anything cut off, overlapping, unreadable, misaligned, too plain, or too small? Fix it and test again.
4. When the tests pass and it looks lovely, call finish with a short summary in ${c.bearName}'s voice.
You have at most ${MAX_TEST_RUNS} test runs. Keep narration outside of file blocks short. You can only change this one skill: you cannot see or change ${c.bearName}'s own core, memory, other skills, or this workshop, and you never write code meant to break out of the sandbox.`;
}

function taskPrompt(b, skill, current) {
  const c = config();
  const others = catalog()
    .filter((s) => s.id !== skill.id)
    .map((s) => `${s.name} (${s.kind}): ${s.description}`)
    .join('\n');
  let p = `Today is ${localNow(c.timezone)}.\n`;
  if (b.revision) {
    p += `\nChange request for the existing skill "${skill.name}" (${skill.kind}): ${b.request}\n\nMake exactly this change and keep everything else working. Current files:\n`;
    for (const f of FILES) if (current[f]) p += `\n<<<file:${f}>>>\n${current[f]}\n<<<end>>>\n`;
    const assets = listAssets(skill.id, b.version);
    if (assets.length) p += `\nPictures already available via bear.image(): ${assets.join(', ')}\n`;
  } else {
    p += `\n${c.herName} asked ${c.bearName} for this: "${b.request}"\n`;
    if (b.kind) p += `Suggested kind: ${b.kind}. (Pick "both" when an app would also benefit from abilities ${c.bearName} can use in conversation, and vice versa.)\n`;
    if (b.nameHint) p += `Name idea: ${b.nameHint}\n`;
    if (others) p += `\nSkills that already exist (don't duplicate them):\n${others}\n`;
  }
  return p;
}

// Pulls <<<file:NAME>>> ... <<<end>>> blocks out of streamed text as it arrives.
class FileStream {
  constructor(h) {
    this.h = h;
    this.buf = '';
    this.cur = null;
  }
  static OPEN = '<<<file:';
  static CLOSE = '<<<end>>>';
  static hold(buf, marker) {
    for (let l = Math.min(marker.length - 1, buf.length); l > 0; l--) if (buf.endsWith(marker.slice(0, l))) return l;
    return 0;
  }
  push(text) {
    this.buf += text;
    for (;;) {
      if (!this.cur) {
        const i = this.buf.indexOf(FileStream.OPEN);
        if (i < 0) {
          const keep = FileStream.hold(this.buf, FileStream.OPEN);
          if (this.buf.length - keep > 0) this.h.text(this.buf.slice(0, this.buf.length - keep));
          this.buf = this.buf.slice(this.buf.length - keep);
          return;
        }
        const j = this.buf.indexOf('>>>', i);
        if (j < 0) {
          if (i > 0) this.h.text(this.buf.slice(0, i));
          this.buf = this.buf.slice(i);
          return;
        }
        if (i > 0) this.h.text(this.buf.slice(0, i));
        const name = this.buf.slice(i + FileStream.OPEN.length, j).trim();
        this.cur = { name, content: '', fresh: true };
        this.buf = this.buf.slice(j + 3);
        this.h.start(name);
      } else {
        if (this.cur.fresh) {
          if (!this.buf.length) return;
          this.buf = this.buf.replace(/^\r?\n/, '');
          this.cur.fresh = false;
        }
        const k = this.buf.indexOf(FileStream.CLOSE);
        if (k < 0) {
          const keep = FileStream.hold(this.buf, FileStream.CLOSE);
          const delta = this.buf.slice(0, this.buf.length - keep);
          if (delta) {
            this.cur.content += delta;
            this.h.delta(this.cur.name, delta, this.cur.content);
          }
          this.buf = this.buf.slice(this.buf.length - keep);
          return;
        }
        const delta = this.buf.slice(0, k);
        if (delta) {
          this.cur.content += delta;
          this.h.delta(this.cur.name, delta, this.cur.content);
        }
        this.h.end(this.cur.name, this.cur.content, true);
        this.cur = null;
        this.buf = this.buf.slice(k + FileStream.CLOSE.length);
      }
    }
  }
  finish() {
    if (this.cur) {
      this.h.end(this.cur.name, this.cur.content + this.buf, false);
      this.cur = null;
    } else if (this.buf) this.h.text(this.buf);
    this.buf = '';
  }
}

function cleanFile(name, content) {
  let s = content.replace(/\r\n/g, '\n');
  s = s.replace(/^\s*```[a-zA-Z0-9]*\n/, '').replace(/\n```\s*$/, '');
  return s.replace(/\n$/, '') + '\n';
}

async function withRetry(fn, b) {
  let wait = 2000;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const status = e?.status;
      if (attempt >= 4 || !(status === 429 || status >= 500 || /fetch failed|ECONNRESET|socket/i.test(e?.message))) throw e;
      emit(b, 'note', { text: `The model is busy (${status || 'network'}); trying again in ${wait / 1000}s` });
      await sleep(wait);
      wait *= 2;
    }
  }
}

async function runBuild(b) {
  const cfg = config();
  const model = cfg.models.builder;
  const skill = getSkill(b.skillId);
  b.status = 'running';
  setPhase(b, 'planning', b.revision ? `Reading ${skill.name}` : 'Thinking it through');
  const current = readFiles(skill.id, b.version);
  const contents = [{ role: 'user', parts: [{ text: taskPrompt(b, skill, current) }] }];
  const deadline = Date.now() + MAX_MINUTES * 60_000;
  let testRuns = 0;
  let images = 0;
  let lastReport = null;
  let dirtySinceTest = true;
  let nudges = 0;
  let outcome = null;

  const writeFile = async (name, content) => {
    if (!FILES.includes(name)) throw new Error(`"${name}" is not allowed; use one of ${FILES.join(', ')}`);
    await writeVersionFile(skill.id, b.version, name, content);
    dirtySinceTest = true;
  };

  try {
    for (let round = 1; round <= MAX_ROUNDS && !outcome; round++) {
      if (Date.now() > deadline) throw new Error(`Took longer than ${MAX_MINUTES} minutes`);
      assertBudget();
      if (b.usd >= cfg.budget.perBuildUsd) throw new BudgetError(`This build reached its $${cfg.budget.perBuildUsd} limit`);

      // Only the newest screenshots stay in the conversation; older ones become a note.
      for (const c of contents) {
        if (c.role !== 'user') continue;
        for (const p of c.parts) if (p.functionResponse?.parts && c !== contents.at(-1)) {
          delete p.functionResponse.parts;
          p.functionResponse.response = { ...p.functionResponse.response, screenshots: 'removed (older run)' };
        }
      }

      const written = [];
      const fstream = new FileStream({
        text: (t) => {
          b.narration = (b.narration || '') + t;
          emit(b, 'narration', { text: t });
        },
        start: (name) => {
          b.streaming = { name, content: '' };
          setPhase(b, 'writing', `Writing ${name}`);
          emit(b, 'file_start', { path: name });
        },
        delta: (name, delta, all) => {
          if (b.streaming) b.streaming.content = all;
          emit(b, 'file_delta', { path: name, text: delta });
        },
        end: (name, content, complete) => {
          b.streaming = null;
          written.push({ name, content: cleanFile(name, content), complete });
        },
      });

      const parts = [];
      let usage = null;
      const stream = await withRetry(
        () =>
          ai.models.generateContentStream({
            model,
            contents,
            config: {
              systemInstruction: systemPrompt(),
              tools: [{ functionDeclarations: TOOLS }],
              thinkingConfig: { thinkingLevel: 'HIGH', includeThoughts: true },
              maxOutputTokens: 65536,
            },
          }),
        b,
      );
      for await (const chunk of stream) {
        if (chunk.usageMetadata) usage = chunk.usageMetadata;
        for (const p of chunk.candidates?.[0]?.content?.parts || []) {
          parts.push(p);
          if (p.thought && p.text) emit(b, 'thought', { text: clip(p.text, 1200) });
          else if (typeof p.text === 'string' && p.text) fstream.push(p.text);
          if (p.functionCall) emit(b, 'tool', { name: p.functionCall.name, args: summarizeArgs(p.functionCall) });
        }
      }
      fstream.finish();
      const usd = record('build', model, usage);
      b.usd += usd;
      emit(b, 'cost', { usd: +b.usd.toFixed(4) });
      contents.push({ role: 'model', parts: parts.length ? parts : [{ text: '' }] });

      const fileErrors = [];
      for (const w of written) {
        try {
          if (!w.complete) throw new Error(`${w.name} was cut off before <<<end>>>`);
          await writeFile(w.name, w.content);
          emit(b, 'file_end', { path: w.name, bytes: w.content.length });
        } catch (e) {
          fileErrors.push(e.message);
          emit(b, 'note', { text: e.message });
        }
      }

      const calls = parts.filter((p) => p.functionCall).map((p) => p.functionCall);
      if (!calls.length) {
        if (++nudges > 3) throw new Error('The builder stopped without finishing');
        const hint = fileErrors.length
          ? `Some files were not saved: ${fileErrors.join('; ')}. Write them again (complete), then call run_tests.`
          : written.length
            ? 'Files saved. Now call run_tests.'
            : 'Continue: write the files as blocks, then call run_tests.';
        contents.push({ role: 'user', parts: [{ text: hint }] });
        continue;
      }

      const responses = [];
      for (const call of calls) {
        const args = call.args || {};
        let response;
        let extraParts;
        try {
          switch (call.name) {
            case 'run_tests': {
              if (testRuns >= MAX_TEST_RUNS) {
                response = { error: 'No test runs left. Call finish if the last run passed, otherwise give_up.' };
                break;
              }
              testRuns++;
              setPhase(b, 'testing', `Testing on a phone (run ${testRuns})`);
              const files = readFiles(skill.id, b.version);
              const frameUrl = `${BASE_URL}/frame/${skill.id}/${b.version}?t=${frameToken(skill.id, b.version)}&test=1`;
              const report = await testSkill({ frameUrl, files });
              lastReport = report;
              dirtySinceTest = false;
              const shot = report.shots.end || report.shots.start;
              if (shot) fs_write(path.join(versionDir(skill.id, b.version), 'shot.png'), Buffer.from(shot, 'base64'));
              emit(b, 'tests', {
                run: testRuns,
                pass: report.pass,
                problems: report.problems,
                warnings: report.warnings,
                tests: report.tests,
                toolTests: report.toolTests,
                console: report.console.slice(0, 6),
                shot: shot ? `/shot/${skill.id}/${b.version}?t=${frameToken(skill.id, b.version)}&r=${testRuns}` : null,
              });
              setPhase(b, 'reviewing', report.pass ? 'Checking how it looks' : 'Fixing what broke');
              const { shots, ...rest } = report;
              response = { ...rest, runsLeft: MAX_TEST_RUNS - testRuns };
              extraParts = [];
              if (shots.start) extraParts.push({ inlineData: { mimeType: 'image/png', data: shots.start } });
              if (shots.end && shots.end !== shots.start) extraParts.push({ inlineData: { mimeType: 'image/png', data: shots.end } });
              break;
            }
            case 'edit_file': {
              const files = readFiles(skill.id, b.version);
              const cur = files[args.path];
              if (cur == null) throw new Error(`${args.path} does not exist yet; write it as a block`);
              const count = cur.split(args.find).length - 1;
              if (!args.find || count === 0) throw new Error('`find` text was not found in the file (it must match exactly, including spaces)');
              if (count > 1) throw new Error(`\`find\` appears ${count} times; include more context so it is unique`);
              const next = cur.replace(args.find, () => args.replace ?? '');
              await writeFile(args.path, next);
              emit(b, 'edit', { path: args.path, find: clip(args.find, 400), replace: clip(args.replace, 400) });
              response = { ok: true, bytes: next.length };
              break;
            }
            case 'read_file': {
              const files = readFiles(skill.id, b.version);
              response = files[args.path] != null ? { content: files[args.path].slice(0, 120000) } : { error: 'No such file yet' };
              break;
            }
            case 'make_image': {
              if (images >= MAX_IMAGES) {
                response = { error: `Only ${MAX_IMAGES} pictures per build` };
                break;
              }
              images++;
              setPhase(b, 'painting', `Painting ${clip(args.name, 30)}`);
              const img = await makeImage(String(args.prompt).slice(0, 1500));
              const size = Math.max(128, Math.min(768, +args.size || 512));
              const webp = await shrinkImage(img.data, img.mime, size);
              const file = await saveAsset(skill.id, b.version, args.name, webp, 'webp');
              dirtySinceTest = true;
              emit(b, 'image', { name: file, url: `/asset/${skill.id}/${b.version}/${file}?t=${frameToken(skill.id, b.version)}` });
              response = { ok: true, file, use: `bear.image('${file.replace(/\.webp$/, '')}')`, bytes: webp.length };
              break;
            }
            case 'finish': {
              if (!lastReport) response = { error: 'Run run_tests first.' };
              else if (dirtySinceTest) response = { error: 'Files changed since the last test run. Run run_tests again first.' };
              else if (!lastReport.pass) response = { error: 'The last test run did not pass. Fix it first (or give_up).' };
              else {
                outcome = { ok: true, summary: clip(args.summary, 600), howTo: clip(args.how_to_use, 300) };
                response = { ok: true };
              }
              break;
            }
            case 'give_up': {
              outcome = { ok: false, summary: clip(args.reason, 600), gaveUp: true };
              response = { ok: true };
              break;
            }
            default:
              response = { error: `Unknown tool ${call.name}` };
          }
        } catch (e) {
          response = { error: clip(e.message, 600) };
          emit(b, 'note', { text: `${call.name}: ${clip(e.message, 300)}` });
        }
        const fr = { id: call.id, name: call.name, response };
        if (extraParts?.length) fr.parts = extraParts;
        responses.push({ functionResponse: fr });
      }
      contents.push({ role: 'user', parts: responses });
    }
    if (!outcome) throw new Error('Ran out of rounds before finishing');
  } catch (e) {
    outcome = { ok: false, summary: e?.code === 'BUDGET' ? `I ran out of building energy: ${e.message}.` : `I got stuck: ${clip(e.message, 300)}`, error: true };
    log('build failed', b.id, e?.message);
  }

  b.status = outcome.ok ? 'done' : 'failed';
  b.endedAt = new Date().toISOString();
  b.result = outcome;
  const updated = finishVersion(skill.id, b.version, { ok: outcome.ok, summary: outcome.summary, report: lastReport && { ...lastReport, shots: undefined } });
  setPhase(b, outcome.ok ? 'ready' : 'failed', outcome.ok ? 'Ready for you to try' : 'Did not work out');
  emit(b, 'done', { ok: outcome.ok, summary: outcome.summary, howTo: outcome.howTo, skill: updated.id, name: updated.name, icon: updated.icon, version: b.version, usd: +b.usd.toFixed(4), gaveUp: !!outcome.gaveUp, origin: b.origin || 'her', revision: b.revision });
}

function fs_write(file, buf) {
  try {
    fs.writeFileSync(file, buf);
  } catch (e) {
    log('could not save screenshot', e.message);
  }
}

function summarizeArgs(fc) {
  const a = fc.args || {};
  if (fc.name === 'edit_file') return { path: a.path };
  if (fc.name === 'make_image') return { name: a.name, prompt: clip(a.prompt, 140) };
  if (fc.name === 'finish') return { summary: clip(a.summary, 200) };
  if (fc.name === 'give_up') return { reason: clip(a.reason, 200) };
  return {};
}

export const _test = { FileStream, cleanFile };
