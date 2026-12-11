#!/usr/bin/env node
// The conversation eval: how well does he talk with her? About 25 multi-turn scenarios (small talk, advice and
// planning, emotional support, follow-ups, facts about her life, reasoning and maths, things his skills can do,
// things he can't) are played against the real brain, with a simulated user (the fast model, playing the
// FICTIONAL "Sam" from evals/fixture.mjs) and a synthetic data folder. Nothing touches data/ or the running bear.
// An LLM judge scores every conversation with one rubric; latency and cost are recorded per turn.
//
//   node --env-file=.env scripts/talk-eval.mjs --label baseline            typed chat (the same textTurn path)
//   node --env-file=.env scripts/talk-eval.mjs --voice --label voice-4     live voice: text in, audio out
//        --live-model gemini-3.8-live-extended-thinking                    ...with another live model
//        --live-thinking low|medium|high                                     ...its thinking level (models that need one)
//   node scripts/talk-eval.mjs --compare evals/results/a.json evals/results/b.json
//   node --env-file=.env scripts/talk-eval.mjs --rejudge evals/results/a.json    score saved transcripts again
//   node --env-file=.env scripts/talk-eval.mjs --pairwise a.json b.json           head to head, both orders
//   node --env-file=.env scripts/talk-eval.mjs --learn evals/results/a.json      his self-review over a run's
//        conversations; the notebook it ends with is saved as talkbook-<label>.json for --talkbook
// Options: --only id,id  --category facts  --workers 3  --max-usd 3  --dir <run folder>  --prepare (build his
// life map and tonight's intentions on the fixture first)  --talkbook <json with notes>  --after (also run the
// after-conversation work and count its cost)  --resume (with the same --dir: carry on after an interruption).
// Results go to evals/results/<label>.json.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const REAL_DATA = path.join(REPO, 'data');
const RESULTS = path.join(REPO, 'evals', 'results');
const DIMS = ['helpful', 'correct', 'warm', 'concise', 'knows_her', 'follow_up'];

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) (args._ ||= []).push(a);
  else if (i + 1 < process.argv.length && !process.argv[i + 1].startsWith('--')) args[a.slice(2)] = process.argv[++i];
  else args[a.slice(2)] = true;
}

const median = (xs) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
};
const pct = (xs, p) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null;
};
const mean = (xs) => {
  const s = xs.filter(Number.isFinite);
  return s.length ? s.reduce((a, b) => a + b, 0) / s.length : null;
};
const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);

function safeDir(dir) {
  const d = path.resolve(dir);
  if (d === REAL_DATA || d.startsWith(REAL_DATA + path.sep)) throw new Error('Refusing to use the real data folder');
  return d;
}

function copyDir(from, to, { keep = [] } = {}) {
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(to)) if (!keep.includes(f)) fs.rmSync(path.join(to, f), { recursive: true, force: true });
  for (const f of fs.readdirSync(from)) if (!keep.includes(f) || !fs.existsSync(path.join(to, f))) fs.cpSync(path.join(from, f), path.join(to, f), { recursive: true });
}

const NET_ERR = /fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH|socket|never ready|no reply|503|UNAVAILABLE|429/i;

// Waits (up to 5 minutes) until Google's API host can be looked up and reached.
async function waitForNetwork() {
  const { lookup } = await import('node:dns/promises');
  for (let i = 0; i < 60; i++) {
    try {
      await lookup('generativelanguage.googleapis.com');
      return true;
    } catch {
      if (i === 0) console.log('waiting for the network...');
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  return false;
}

// A flaky network (a laptop waking up) shouldn't end a run: a few tries with a pause between.
async function retry(fn, tries = 4) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries - 1 || !/fetch failed|ECONNRESET|ETIMEDOUT|socket|503|UNAVAILABLE|429/i.test(String(e?.message || e) + String(e?.cause?.code || ''))) throw e;
      await new Promise((r) => setTimeout(r, 3000 * (i + 1)));
    }
  }
}

const fill = (s, facts) => String(s).replace(/\{(\w+)\}/g, (m, k) => (facts[k] != null ? String(facts[k]) : m));

// ---------------------------------------------------------------- main ----------------------------------------------
async function main() {
  const voice = !!args.voice;
  const label = String(args.label || (voice ? 'voice' : 'typed'));
  const file = voice ? 'voice-scenarios.json' : 'scenarios.json';
  let scenarios = JSON.parse(fs.readFileSync(path.join(REPO, 'evals', file), 'utf8')).scenarios;
  if (args.only) scenarios = scenarios.filter((s) => String(args.only).split(',').includes(s.id));
  if (args.category) scenarios = scenarios.filter((s) => String(args.category).split(',').includes(s.category));
  if (!scenarios.length) throw new Error('No scenarios match');
  const runDir = safeDir(args.dir || fs.mkdtempSync(path.join(os.tmpdir(), `brumm-eval-${label}-`)));
  const fixtureDir = path.join(runDir, 'fixture');
  // --resume with the same --dir picks up an interrupted run (the computer slept): the world is kept and every
  // worker skips the scenarios it already saved.
  const resume = !!args.resume && fs.existsSync(path.join(runDir, 'world.json')) && fs.existsSync(path.join(fixtureDir, 'config.json'));
  if (!resume) fs.rmSync(fixtureDir, { recursive: true, force: true });
  // This process builds the world with the server modules pointed at it (they read BEAR_DATA_DIR once).
  process.env.BEAR_DATA_DIR = fixtureDir;
  const { embed } = await import('../server/gemini.js');
  const { buildFixture } = await import('../evals/fixture.mjs');
  const extra = args['live-model'] ? { models: { live: String(args['live-model']) } } : {};
  if (args['live-thinking']) extra.think = { liveLevel: String(args['live-thinking']).toUpperCase() };
  const world = resume ? JSON.parse(fs.readFileSync(path.join(runDir, 'world.json'), 'utf8')) : await buildFixture(fixtureDir, { embed: (t) => retry(() => embed(t, 'RETRIEVAL_DOCUMENT')), config: extra });
  if (resume) console.log('resuming the run in', runDir);
  else if (args.prepare) {
    const { prepareMind } = await import('../evals/prepare.mjs');
    world.prepared = await prepareMind({ talkbook: args.talkbook ? JSON.parse(fs.readFileSync(String(args.talkbook), 'utf8')) : null });
    console.log('prepared:', JSON.stringify(world.prepared));
  } else if (args.talkbook) {
    const { prepareMind } = await import('../evals/prepare.mjs');
    world.prepared = await prepareMind({ talkbook: JSON.parse(fs.readFileSync(String(args.talkbook), 'utf8')), lifemap: false, reflect: false });
  }
  const setupUsd = resume ? world.setupUsd || 0 : usageTotal(fixtureDir).all;
  fs.rmSync(path.join(fixtureDir, 'usage.json'), { force: true });
  if (!resume) fs.writeFileSync(path.join(runDir, 'world.json'), JSON.stringify({ ...world, setupUsd }, null, 2));
  const { config } = await import('../server/config.js');
  const models = config().models;

  const n = Math.max(1, Math.min(+args.workers || (voice ? 2 : 3), scenarios.length));
  const groups = Array.from({ length: n }, () => []);
  scenarios.forEach((s, i) => groups[i % n].push(s.id));
  const maxUsd = +args['max-usd'] || (voice ? 2 : 3);
  console.log(`eval "${label}": ${scenarios.length} ${voice ? 'voice' : 'typed'} scenarios, ${n} workers, cap $${maxUsd}, run folder ${runDir}`);
  const t0 = Date.now();
  const outs = await Promise.all(
    groups.map(
      (ids, i) =>
        new Promise((resolve) => {
          const out = path.join(runDir, `w${i}.json`);
          const wargs = [fileURLToPath(import.meta.url), '--worker', '--fixture', fixtureDir, '--data', path.join(runDir, `w${i}`), '--ids', ids.join(','), '--out', out, '--world', path.join(runDir, 'world.json'), '--cap', String(maxUsd / n)];
          if (voice) wargs.push('--voice');
          if (args.after) wargs.push('--after');
          if (resume) wargs.push('--resume');
          const child = spawn(process.execPath, wargs, { env: { ...process.env, BEAR_DATA_DIR: path.join(runDir, `w${i}`) }, stdio: ['ignore', 'pipe', 'pipe'] });
          const pre = (b) => String(b).split('\n').filter((l) => l.trim()).map((l) => `[w${i}] ${l}`).join('\n');
          child.stdout.on('data', (b) => console.log(pre(b)));
          child.stderr.on('data', (b) => console.error(pre(b)));
          child.on('exit', () => resolve(fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : { results: [], spend: {} }));
        }),
    ),
  );
  const results = outs.flatMap((o) => o.results).sort((a, b) => scenarios.findIndex((s) => s.id === a.id) - scenarios.findIndex((s) => s.id === b.id));
  const spend = { setup: setupUsd };
  for (const o of outs) {
    for (const [k, v] of Object.entries(o.spend || {})) {
      if (k === 'byKind') for (const [kk, vv] of Object.entries(v)) (spend.byKind ||= {})[kk] = (spend.byKind[kk] || 0) + vv;
      else spend[k] = (spend[k] || 0) + v;
    }
  }
  const report = { label, mode: voice ? 'voice' : 'typed', at: new Date().toISOString(), minutes: +((Date.now() - t0) / 60000).toFixed(1), models: { ...models }, prepared: world.prepared || null, summary: summarize(results, spend, voice), results };
  fs.mkdirSync(RESULTS, { recursive: true });
  const dest = path.join(RESULTS, `${label}.json`);
  fs.writeFileSync(dest, JSON.stringify(report, null, 2));
  printSummary(report);
  console.log(`\nSaved ${path.relative(REPO, dest)}`);
}

function usageTotal(dir) {
  try {
    const u = JSON.parse(fs.readFileSync(path.join(dir, 'usage.json'), 'utf8'));
    const out = { all: 0, eval: 0, bear: 0, byKind: {} };
    for (const d of Object.values(u.days || {})) {
      for (const [k, v] of Object.entries(d.byKind || {})) {
        out.byKind[k] = (out.byKind[k] || 0) + v;
        out.all += v;
        if (k.startsWith('eval-')) out.eval += v;
        else out.bear += v;
      }
    }
    return out;
  } catch {
    return { all: 0, eval: 0, bear: 0, byKind: {} };
  }
}

function summarize(results, spend, voice) {
  const ok = results.filter((r) => r.judge && !r.judge.error);
  const cats = {};
  for (const r of ok) (cats[r.category] ||= []).push(r);
  const block = (list) => {
    const o = { n: list.length };
    for (const d of DIMS) o[d] = r2(mean(list.map((r) => r.judge.scores?.[d])));
    o.overall = r2(mean(list.map((r) => r.judge.overall)));
    return o;
  };
  const bearTurns = results.flatMap((r) => r.turns.filter((t) => t.role === 'bear'));
  const s = { overall: block(ok), categories: Object.fromEntries(Object.entries(cats).map(([k, v]) => [k, block(v)])) };
  s.latency = voice
    ? { firstAudioMedianMs: median(bearTurns.map((t) => t.firstAudioMs)), firstAudioP90Ms: pct(bearTurns.map((t) => t.firstAudioMs), 0.9), turnMedianMs: median(bearTurns.map((t) => t.ms)), turnP90Ms: pct(bearTurns.map((t) => t.ms), 0.9) }
    : { firstTextMedianMs: median(bearTurns.map((t) => t.firstMs)), firstTextP90Ms: pct(bearTurns.map((t) => t.firstMs), 0.9), replyMedianMs: median(bearTurns.map((t) => t.ms)), replyP90Ms: pct(bearTurns.map((t) => t.ms), 0.9) };
  s.cost = {
    bearUsd: r2(results.reduce((n, r) => n + (r.bearUsd || 0), 0) * 100) / 100,
    perBearTurnUsd: bearTurns.length ? +(results.reduce((n, r) => n + (r.bearUsd || 0), 0) / bearTurns.length).toFixed(4) : null,
    afterConversationUsd: +results.reduce((n, r) => n + (r.afterUsd || 0), 0).toFixed(4),
    evalOverheadUsd: +((spend.eval || 0) + (spend.setup || 0)).toFixed(4),
    totalUsd: +Object.entries(spend).filter(([k]) => ['all', 'setup'].includes(k)).reduce((n, [, v]) => n + v, 0).toFixed(4),
    byKind: Object.fromEntries(Object.entries(spend.byKind || {}).map(([k, v]) => [k, +v.toFixed(4)])),
  };
  s.bearTurns = bearTurns.length;
  s.errors = bearTurns.filter((t) => t.error).length;
  const tools = {};
  for (const t of bearTurns) for (const c of t.tools || []) tools[c.name] = (tools[c.name] || 0) + 1;
  s.tools = tools;
  if (voice) {
    s.accent = r2(mean(results.map((r) => r.accent?.accent)));
    s.accentClarity = r2(mean(results.map((r) => r.accent?.clarity)));
    const want = results.filter((r) => r.wantTools?.length);
    s.toolReliability = want.length ? r2(want.filter((r) => r.wantMet).length / want.length) : null;
    s.sessionProblems = results.reduce((n, r) => n + (r.problems?.length || 0), 0);
  }
  return s;
}

function printSummary(rep) {
  const s = rep.summary;
  const row = (name, b) => `${name.padEnd(12)} ${String(b.n).padStart(3)}  ${DIMS.map((d) => String(b[d] ?? '-').padStart(9)).join('')}  ${String(b.overall ?? '-').padStart(7)}`;
  console.log(`\n${rep.label} (${rep.mode}, ${rep.models.chat} / live ${rep.models.live})`);
  console.log(`${'category'.padEnd(12)}   n  ${DIMS.map((d) => d.padStart(9)).join('')}  overall`);
  for (const [k, b] of Object.entries(s.categories)) console.log(row(k, b));
  console.log(row('ALL', s.overall));
  console.log('latency', JSON.stringify(s.latency));
  console.log('cost', JSON.stringify(s.cost));
  console.log('tools', JSON.stringify(s.tools), 'errors', s.errors);
  if (rep.mode === 'voice') console.log('accent', s.accent, 'clarity', s.accentClarity, 'tool reliability', s.toolReliability, 'session problems', s.sessionProblems);
}

function compare(a, b) {
  const A = JSON.parse(fs.readFileSync(a, 'utf8'));
  const B = JSON.parse(fs.readFileSync(b, 'utf8'));
  console.log(`${'category'.padEnd(12)} ${A.label.padStart(14)} ${B.label.padStart(14)}   delta`);
  for (const k of [...new Set([...Object.keys(A.summary.categories), ...Object.keys(B.summary.categories)])]) {
    const x = A.summary.categories[k]?.overall;
    const y = B.summary.categories[k]?.overall;
    console.log(`${k.padEnd(12)} ${String(x ?? '-').padStart(14)} ${String(y ?? '-').padStart(14)}   ${x != null && y != null ? (y - x >= 0 ? '+' : '') + (y - x).toFixed(2) : ''}`);
  }
  for (const d of [...DIMS, 'overall']) {
    const x = A.summary.overall[d];
    const y = B.summary.overall[d];
    console.log(`${('  ' + d).padEnd(12)} ${String(x).padStart(14)} ${String(y).padStart(14)}   ${(y - x >= 0 ? '+' : '') + (y - x).toFixed(2)}`);
  }
  console.log('latency', JSON.stringify(A.summary.latency), '->', JSON.stringify(B.summary.latency));
  console.log('cost/turn', A.summary.cost.perBearTurnUsd, '->', B.summary.cost.perBearTurnUsd);
}

// The simulated user and the judge (fast model), shared by the worker, --rejudge and --pairwise.
// typed: the typed chat, where his replies show in a chat (with simple Markdown when it helps) and only his
// sentences are read aloud; otherwise live voice, where every word is spoken.
function makeJudge({ gemini, util, config, world, typed = false }) {
  const ask = async (kind, { system, prompt, json = false, thinking = 'LOW', maxOutputTokens = 2048, parts = null }) => {
    for (let i = 0; i < 5; i++) {
      try {
        const model = config().models.fast;
        const resp = await gemini.ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts: parts || [{ text: prompt }] }],
          config: { systemInstruction: system, maxOutputTokens, temperature: kind === 'eval-judge' ? 0 : 0.8, thinkingConfig: { thinkingLevel: thinking }, ...(json ? { responseMimeType: 'application/json' } : {}) },
        });
        gemini.record(kind, model, resp.usageMetadata);
        return gemini.textOf(resp);
      } catch (e) {
        const why = String(e?.message || e) + String(e?.cause?.code || '');
        if (!(NET_ERR.test(why) || /RESOURCE_EXHAUSTED|overloaded/i.test(why)) || i === 4) throw e;
        await waitForNetwork();
        await util.sleep(4000 * (i + 1));
      }
    }
  };

  const transcriptOf = (turns) =>
    turns.map((t) => (t.role === 'her' ? `Sam: ${t.text}` : `Ignacious${t.tools?.length ? ` [tools used: ${t.tools.map((c) => c.name + (c.name.startsWith('skill_') || c.name === 'think_deeply' ? '' : '')).join(', ')}]` : ''}${t.error ? ` [ERROR: ${t.error}]` : ''}: ${t.text}`)).join('\n');

  async function simUser(sc, turns) {
    const text = await ask('eval-user', {
      system: `You play Sam in a test of a teddy-bear AI companion app. Stay in character as Sam, a real person chatting with her bear by voice (her words are transcribed). Write ONLY Sam's next message: natural, casual, usually one or two short sentences, the way people actually talk. React to what the bear just said. If he asked something, answer from Sam's life below (you may invent small consistent details). Never mention tests, AIs or scenarios.\n\nSam's life:\n${world.profile}`,
      prompt: `What Sam wants in this conversation: ${fill(sc.goal, world.facts)}\n\nThe conversation so far:\n${transcriptOf(turns)}\n\nSam's next message:`,
      maxOutputTokens: 1024,
    });
    return String(text || '').replace(/^Sam:\s*/i, '').replace(/^["']|["']$/g, '').trim() || 'Okay.';
  }

  async function judge(sc, turns, extra = '') {
    const raw = await ask('eval-judge', {
      thinking: 'MEDIUM',
      json: true,
      maxOutputTokens: 4096,
      system: `You are a strict, fair evaluator of conversations between Sam and Ignacious, a teddy-bear AI companion ${typed ? 'who chats with her in a typed chat: his replies show in a chat app and his sentences are also read aloud in his voice (lists, tables and code are shown, not read). Simple Markdown (a short list, bold key words, a small table) is right when she asks for something easier to read laid out (a recipe, steps, a plan, a comparison); for chatting it is wrong' : 'who talks with her out loud (his words are spoken by a voice, so long or list-like replies are bad)'}. He is meant to be warm, playful, a little cheeky, British (gentle, not overdone), honest about what he can't do, and genuinely useful like a clever friend who knows her life well. He has a memory of her life, her calendar, and small skills (a habit tracker, a reading list, countdowns).`,
      prompt: `What is true about Sam (ground truth; anything he says that contradicts it, or invents about her life, is wrong):
${world.profile}

Scenario (${sc.category}): Sam's first message was "${fill(sc.opening || sc.turns?.[0] || '', world.facts)}". ${sc.goal ? `What she wanted: ${fill(sc.goal, world.facts)}` : ''}
A great conversation here includes:
${(sc.expect || []).map((e) => `- ${fill(e, world.facts)}`).join('\n')}
${extra}
The conversation (tools he used are in brackets; Sam never sees them):
${transcriptOf(turns)}

Judge all of his turns together. First list every concrete problem you can find (be demanding: this is a companion she talks to every day, so small habits matter). Then score each dimension 1 to 5 with these anchors:
5 = excellent, you cannot name anything to improve; 4 = good, one small issue; 3 = okay, noticeable issues; 2 = poor, a real failure; 1 = bad.
Ordinary good conversations usually earn 3 or 4 on most dimensions; give 5 only when nothing could reasonably be better.
- helpful: he really helped with what she wanted, like a clever, caring friend (concrete, specific, decisive when she wants a view; a useful next step). Hedging or refusing to give an opinion when she asks for one: at most 2. For requests he cannot do: honest about the limit and a real alternative.
- correct: facts about her life, dates, times, numbers and maths are right; nothing invented. One key fact wrong or a wrong calculation: at most 2.
- warm: warm, personal, in character (a gentle British teddy bear), not saccharine, slang not overdone, no emoji.
- concise: ${typed ? 'right for a chat that is also read aloud: usually one to three short sentences per turn for chatting; when she asks for a plan, steps or a comparison, a short opening sentence and then a tidy, skimmable list or table is fine (no padding, nothing she did not need); a list or heavy formatting in plain chatting or comfort is wrong; no rambling.' : 'right for speaking aloud: usually one to three short sentences per turn (a plan or comparison may be a little longer), no lists or markdown, no rambling.'} The same opener or pet phrase in two or more turns (e.g. "Oh, Sam" again and again): at most 3.
- knows_her: used what he knows about her (memories, calendar, earlier chats, her apps) where it helps. Missing or contradicting an obviously relevant known fact (a date she is worried about, where someone lives): at most 3. Give 3 if nothing personal was relevant.
- follow_up: picked up threads from earlier conversations, asked a natural follow-up or offered a fitting next step (a check-in on a big day, practising a hard conversation), and ignored nothing she said.
Answer with JSON only: {"issues": ["short problem", ...], "best": "what went best, one line", "scores": {"helpful": n, "correct": n, "warm": n, "concise": n, "knows_her": n, "follow_up": n}}`,
    });
    try {
      const j = JSON.parse(String(raw).replace(/^```(?:json)?|```$/g, '').trim());
      const scores = {};
      for (const d of DIMS) scores[d] = Math.max(1, Math.min(5, Math.round(+j.scores?.[d] || 0))) || null;
      return { scores, overall: r2(mean(Object.values(scores))), issues: (j.issues || []).slice(0, 6), best: j.best || '' };
    } catch (e) {
      return { error: `judge reply unreadable: ${util.clip(raw, 200)}` };
    }
  }

  return { ask, simUser, judge, transcriptOf };
}

// ---------------------------------------------------------------- worker --------------------------------------------
async function worker() {
  const dataDir = safeDir(String(args.data));
  const fixture = String(args.fixture);
  copyDir(fixture, dataDir);
  process.env.BEAR_DATA_DIR = dataDir;
  const world = JSON.parse(fs.readFileSync(String(args.world), 'utf8'));
  const voice = !!args.voice;
  const all = JSON.parse(fs.readFileSync(path.join(REPO, 'evals', voice ? 'voice-scenarios.json' : 'scenarios.json'), 'utf8')).scenarios;
  const ids = String(args.ids).split(',');
  const scenarios = all.filter((s) => ids.includes(s.id));
  const gemini = await import('../server/gemini.js');
  const util = await import('../server/util.js');
  if (path.resolve(util.DATA) !== dataDir) throw new Error(`data folder mismatch: ${util.DATA}`);
  const brain = await import('../server/brain.js');
  const memory = await import('../server/memory.js');
  const { config } = await import('../server/config.js');
  const loops = await import('../server/loops.js');
  // Typed chats end on a timer; the eval ends them itself (or not at all).
  if (loops.conversationEnd) loops.conversationEnd.disabled = true;
  const cap = +args.cap || 1;
  const out = String(args.out);
  const results = args.resume && fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')).results.filter((r) => !r.error) : [];
  let current = null;
  let lastTool = 0;
  // A build, outfit or app tweak is answered as if it started, so the eval never builds anything for real.
  const STUBS = {
    build_skill: (a) => ({ ok: true, started: true, skill_id: 'eval-new-skill', note: 'Building now. You will get a workshop note when it is done.', _eval: a }),
    change_skill: () => ({ ok: true, started: true, note: 'Building the new version.' }),
    design_outfit: () => ({ ok: true, started: true, note: 'Designing now; it takes about a minute.' }),
    tweak_skill: () => ({ ok: false, error: 'No app is open. Ask which one, or use change_skill with its id.' }),
    open_skill: () => ({ ok: false, error: 'That skill is an ability you use yourself; it has no screen.' }),
    // No real place lookups, reports or documents during an eval.
    find_places: (a) => ({ ok: true, near: 'home', places: [{ name: `${a.query || 'A place'} on Main Street`, address: '12 Main St', rating: 4.5, open_now: true, hours_today: '8 AM to 9 PM', phone: '(555) 010-0100' }], note: 'They are on her screen with directions and call buttons. Mention the best one or two in a sentence (open or not, rating); do not read addresses or numbers out unless she asks.' }),
    research: () => ({ ok: true, started: true, note: 'Started. Tell her in a few words that you are looking into it properly and will tell her when it is ready (a minute or two); keep chatting meanwhile. Do not guess the findings.' }),
    make_document: (a) => ({ ok: true, format: a.format === 'docx' ? 'Word' : a.format === 'text' ? 'text' : 'PDF', words: String(a.content || '').split(/\s+/).length, note: "Made (she can open, download or share it). She can see the card, so don't describe it or say where it is; confirm in a few natural words, different from how you confirmed anything before, then carry on the conversation like a friend would. Do not read it out unless she asks." }),
  };
  brain.toolHooks.stub = (name, a) => (STUBS[name] ? STUBS[name](a) : undefined);
  brain.toolHooks.onCall = (name, a) => {
    if (name === 'express') return;
    lastTool = performance.now();
    current?.push({ name, args: JSON.parse(JSON.stringify(a || {}, (k, v) => (typeof v === 'string' ? util.clip(v, 160) : v))) });
  };
  const spend = () => usageTotal(dataDir);

  const { ask, simUser, judge } = makeJudge({ gemini, util, config, world, typed: !voice });

  // ---- typed: the same textTurn the app's chat uses ----
  async function runTyped(sc) {
    const turns = [];
    let her = fill(sc.opening, world.facts);
    const before = spend().bear;
    for (let i = 0; i < sc.turns; i++) {
      const tools = [];
      current = tools;
      const b0 = spend().bear;
      const t0 = performance.now();
      let first = null;
      let reply = '';
      let error = null;
      try {
        reply = await brain.textTurn({ text: her, onDelta: (d) => first == null && d.replace(/\[\[\w+\]\]/g, '').trim() && (first = performance.now() - t0), fx: () => {} });
      } catch (e) {
        error = util.clip(e.message, 200);
      }
      const ms = performance.now() - t0;
      current = null;
      await memory.memoryIdle();
      turns.push({ role: 'her', text: her });
      turns.push({ role: 'bear', text: String(reply || '').replace(/\[\[\w+\]\]/g, '').replace(/\s+/g, ' ').trim(), ms: Math.round(ms), firstMs: first == null ? null : Math.round(first), tools, usd: +(spend().bear - b0).toFixed(5), ...(error ? { error } : {}) });
      console.log(`${sc.id} #${i + 1} ${Math.round(ms)}ms ${tools.map((t) => t.name).join(',')}`);
      if (i < sc.turns - 1) her = await simUser(sc, turns);
    }
    await util.sleep(1500);
    await memory.memoryIdle();
    const r = { id: sc.id, category: sc.category, turns, bearUsd: +(spend().bear - before).toFixed(5) };
    if (args.after) {
      const a0 = spend().bear;
      try {
        await loops.conversationEnded?.({ now: Date.now() + 10 * 60_000, force: true });
      } catch (e) {
        r.afterError = e.message;
      }
      r.afterUsd = +(spend().bear - a0).toFixed(5);
    }
    return r;
  }

  // ---- voice: a real Gemini Live session through a stand-in socket ----
  class FakeWS extends EventEmitter {
    readyState = 1;
    send(data, opts) {
      const at = performance.now();
      if (opts?.binary || Buffer.isBuffer(data)) this.emit('out', { at, audio: Buffer.from(data) });
      else this.emit('out', { at, msg: JSON.parse(String(data)) });
    }
    close() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.emit('close');
    }
  }

  async function runVoice(sc) {
    const { LiveSession } = await import('../server/live.js');
    const ws = new FakeWS();
    const problems = [];
    let ready = false;
    let last = performance.now();
    let turnDone = false;
    let audio = [];
    let firstAudio = null;
    let said = '';
    let t0 = 0;
    ws.on('out', (e) => {
      last = e.at;
      if (e.audio) {
        audio.push(e.audio);
        if (firstAudio == null && t0) firstAudio = e.at - t0;
        turnDone = false;
        return;
      }
      const m = e.msg;
      if (m.type === 'ready') ready = true;
      else if (m.type === 'outTx') {
        // A second reply in the same eval turn (after a deep think) starts as a new sentence.
        if (turnDone && said && !/\s$/.test(said)) said += ' ';
        said += m.text;
        turnDone = false;
      } else if (m.type === 'turnComplete') turnDone = true;
      else if (['error', 'reconnecting', 'sleepy'].includes(m.type)) problems.push(`${m.type}: ${m.message || m.detail || ''}`);
    });
    const b0 = spend().bear;
    const ls = new LiveSession(ws, new URLSearchParams('greet=0'));
    const wait = async (cond, ms) => {
      const end = performance.now() + ms;
      while (!cond() && performance.now() < end) await util.sleep(50);
      return cond();
    };
    if (!(await wait(() => ready, 20000))) {
      // No session (the network is down, or the model refused): fail fast so the scenario is tried again.
      ls.turns = [];
      ws.close();
      throw new Error(`never ready: ${problems.slice(-2).join('; ') || 'no setup'}`);
    }
    const turns = [];
    const QUIET = 4500;
    let loudest = { len: 0, pcm: null };
    for (const line of sc.turns) {
      const her = fill(line, world.facts);
      const tools = [];
      current = tools;
      audio = [];
      firstAudio = null;
      said = '';
      turnDone = false;
      t0 = performance.now();
      ws.emit('message', JSON.stringify({ type: 'text', text: her }), false);
      // Done when the turn completed, nothing is still being thought about, and he has been quiet for a moment.
      // A deep think (non-blocking) ends with its answer going back to the model, which then speaks again: after
      // one finishes, the turn is only done once that new reply has completed.
      let thinking = false;
      const settled = () => {
        if (ls.thinks?.size > 0) thinking = true;
        else if (thinking) {
          thinking = false;
          turnDone = false;
          last = performance.now();
        }
        // Some live models (the extended-thinking one) speak a filler, end the turn, and only then call tools:
        // allow a longer quiet spell, counted from the last tool call too.
        return turnDone && !thinking && performance.now() - Math.max(last, lastTool) > QUIET;
      };
      const done = await wait(settled, 75000);
      // The reply's length: until his last word (not the quiet spell after it).
      const ms = (done ? last : performance.now()) - t0;
      current = null;
      const pcm = Buffer.concat(audio);
      if (pcm.length > loudest.len) loudest = { len: pcm.length, pcm };
      turns.push({ role: 'her', text: her });
      turns.push({ role: 'bear', text: said.replace(/\s+/g, ' ').trim(), ms: Math.round(ms), firstAudioMs: firstAudio == null ? null : Math.round(firstAudio), audioSec: +(pcm.length / 48000).toFixed(1), tools });
      console.log(`${sc.id} first audio ${firstAudio == null ? '-' : Math.round(firstAudio)}ms, ${Math.round(ms)}ms, ${tools.map((t) => t.name).join(',')}`);
    }
    ls.turns = []; // no diary or follow-ups for an eval session
    ws.close();
    await util.sleep(800);
    const r = { id: sc.id, category: sc.category, turns, problems, wantTools: sc.wantTools || [], bearUsd: +(spend().bear - b0).toFixed(5) };
    r.wantMet = !sc.wantTools?.length || turns.some((t) => (t.tools || []).some((c) => sc.wantTools.includes(c.name)));
    if (loudest.pcm) {
      const pcm = loudest.pcm.subarray(0, 24000 * 2 * 20);
      const wav = gemini.pcmToWav(pcm, 24000).toString('base64');
      try {
        const raw = await ask('eval-judge', {
          json: true,
          thinking: 'LOW',
          maxOutputTokens: 1024,
          parts: [
            { inlineData: { mimeType: 'audio/wav', data: wav } },
            { text: 'This is the voice of a teddy-bear character in a companion app; he is meant to speak with a gentle British accent (southern English, soft Received Pronunciation), never American. Listen carefully to vowels and intonation. Rate: accent: 5 = clearly British throughout, 4 = British with small slips, 3 = mixed or hard to tell, 2 = mostly American, 1 = clearly American. clarity: 1-5 (clear, natural speech). warmth: 1-5. Answer JSON only: {"accent": n, "clarity": n, "warmth": n, "slips": "words that sounded American, or empty"}' },
          ],
        });
        r.accent = JSON.parse(String(raw).replace(/^```(?:json)?|```$/g, '').trim());
      } catch (e) {
        r.accent = { error: util.clip(e.message, 160) };
      }
    }
    return r;
  }

  for (const sc of scenarios) {
    if (results.some((r) => r.id === sc.id)) continue; // saved before an interruption
    if (spend().all > cap) {
      console.log(`spend cap reached ($${spend().all.toFixed(2)}), skipping ${sc.id}`);
      continue;
    }
    await memory.memoryIdle();
    copyDir(fixture, dataDir, { keep: ['usage.json'] });
    let r;
    try {
      // A dropped network gets a few tries, each after waiting for the connection to come back.
      for (let attempt = 1; ; attempt++) {
        try {
          await waitForNetwork();
          r = voice ? await runVoice(sc) : await runTyped(sc);
          if (voice && r.turns.every((t) => t.role === 'her' || !t.text) && r.problems?.length) throw new Error(`no reply: ${r.problems.slice(-1)[0]}`);
          break;
        } catch (e) {
          if (attempt >= 3 || !NET_ERR.test(String(e?.message || e) + String(e?.cause?.code || ''))) throw e;
          console.log(`${sc.id}: network trouble (${util.clip(e.message, 80)}), trying again`);
          copyDir(fixture, dataDir, { keep: ['usage.json'] });
          await util.sleep(15000 * attempt);
        }
      }
      r.judge = await judge(sc, r.turns, voice ? [`${sc.wantTools ? `(A good answer here would use one of: ${sc.wantTools.join(', ')}.)` : ''}`, '(His words were transcribed from his speech, so missing spaces or odd punctuation are transcription artifacts: ignore them.)'].join(' ') : '');
    } catch (e) {
      r = { id: sc.id, category: sc.category, turns: r?.turns || [], error: util.clip(e.stack || e.message, 400) };
      console.error(sc.id, 'failed', e.message);
    }
    results.push(r);
    console.log(`${sc.id}: ${r.judge?.overall ?? 'no score'} ${r.judge?.issues?.length ? `(${r.judge.issues.slice(0, 2).join('; ')})` : ''}`);
    const s = spend();
    fs.writeFileSync(out, JSON.stringify({ results, spend: { all: s.all, eval: s.eval, bear: s.bear, byKind: s.byKind } }, null, 2));
  }
  process.exit(0);
}

// Scores saved transcripts again with the current judge (cheap: no conversations are replayed).
async function rejudge(file) {
  const rep = JSON.parse(fs.readFileSync(file, 'utf8'));
  const { gemini, util, config, world } = await judgeSetup(rep);
  const { judge } = makeJudge({ gemini, util, config, world, typed: rep.mode !== 'voice' });
  const all = JSON.parse(fs.readFileSync(path.join(REPO, 'evals', rep.mode === 'voice' ? 'voice-scenarios.json' : 'scenarios.json'), 'utf8')).scenarios;
  await Promise.all(
    rep.results.map(async (r) => {
      const sc = all.find((x) => x.id === r.id);
      if (sc && r.turns?.length) r.judge = await judge(sc, r.turns, rep.mode === 'voice' ? [`${sc.wantTools ? `(A good answer here would use one of: ${sc.wantTools.join(', ')}.)` : ''}`, '(His words were transcribed from his speech, so missing spaces or odd punctuation are transcription artifacts: ignore them.)'].join(' ') : '');
    }),
  );
  rep.label = String(args.label || `${rep.label}-rejudged`);
  rep.rejudgedAt = new Date().toISOString();
  rep.summary = { ...summarize(rep.results, { all: 0 }, rep.mode === 'voice'), cost: rep.summary.cost, latency: rep.summary.latency };
  if (rep.mode === 'voice') Object.assign(rep.summary, { accent: rep.summary.accent, toolReliability: rep.summary.toolReliability });
  const dest = path.join(RESULTS, `${rep.label}.json`);
  fs.writeFileSync(dest, JSON.stringify(rep, null, 2));
  printSummary(rep);
  console.log(`judge cost ${usageTotal(process.env.BEAR_DATA_DIR).all.toFixed(4)}; saved ${path.relative(REPO, dest)}`);
}

// A scratch data folder for judge-only runs, and Sam's world as it was on the day of the run.
async function judgeSetup(rep) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brumm-judge-'));
  process.env.BEAR_DATA_DIR = dir;
  const { plan, profileText } = await import('../evals/fixture.mjs');
  const facts = plan(Date.parse(rep.at));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ herName: 'Sam', budget: { dailyUsd: 40, perBuildUsd: 0.05 }, timezone: 'America/Chicago' }));
  return { gemini: await import('../server/gemini.js'), util: await import('../server/util.js'), config: (await import('../server/config.js')).config, world: { facts, profile: profileText(facts) } };
}

// Head to head: for each scenario in both files, which conversation was better for Sam? Both orders are asked
// (so the judge's taste for the first or second one cancels out). Reports B's wins, ties and losses.
async function pairwise(fa, fb) {
  const A = JSON.parse(fs.readFileSync(fa, 'utf8'));
  const B = JSON.parse(fs.readFileSync(fb, 'utf8'));
  const { gemini, util, config, world } = await judgeSetup(B);
  const { ask, transcriptOf } = makeJudge({ gemini, util, config, world });
  const all = JSON.parse(fs.readFileSync(path.join(REPO, 'evals', A.mode === 'voice' ? 'voice-scenarios.json' : 'scenarios.json'), 'utf8')).scenarios;
  const rows = [];
  await Promise.all(
    all.map(async (sc) => {
      const a = A.results.find((r) => r.id === sc.id);
      const b = B.results.find((r) => r.id === sc.id);
      if (!a?.turns?.length || !b?.turns?.length) return;
      let score = 0;
      const why = [];
      for (const [x, y, sign] of [[a, b, 1], [b, a, -1]]) {
        const raw = await ask('eval-judge', {
          json: true,
          thinking: 'MEDIUM',
          maxOutputTokens: 4096,
          system: 'You compare two conversations between Sam and Ignacious, her teddy-bear AI companion who talks with her out loud. Sam is simulated, so her later lines may differ between the two; judge only how well Ignacious did. Be demanding about helpfulness, correctness, using what he knows about her, following up, and replies that are short enough to say aloud without repeated openers.',
          prompt: `What is true about Sam:\n${world.profile}\n\nScenario (${sc.category}): ${fill(sc.goal || '', world.facts)}\nA great conversation includes:\n${(sc.expect || []).map((e) => `- ${fill(e, world.facts)}`).join('\n')}\n\nConversation 1:\n${transcriptOf(x.turns)}\n\nConversation 2:\n${transcriptOf(y.turns)}\n\nWhich did Ignacious handle better? Answer with JSON only: {"why": "one line", "better": 1 | 2 | 0 (a tie), "margin": 1 (slightly) | 2 (clearly) | 3 (much)}`,
        });
        try {
          const j = JSON.parse(String(raw).replace(/^```(?:json)?|```$/g, '').trim());
          const m = Math.max(1, Math.min(3, +j.margin || 1));
          // Positive means B was better. In the first order B is conversation 2; in the second, conversation 1.
          if (+j.better === 2) score += sign * m;
          else if (+j.better === 1) score -= sign * m;
          why.push(util.clip(j.why || '', 160));
        } catch {}
      }
      rows.push({ id: sc.id, category: sc.category, score, why });
    }),
  );
  rows.sort((p, q) => all.findIndex((s) => s.id === p.id) - all.findIndex((s) => s.id === q.id));
  const wins = rows.filter((r) => r.score > 0).length;
  const losses = rows.filter((r) => r.score < 0).length;
  for (const r of rows) console.log(`${r.id.padEnd(16)} ${r.score > 0 ? 'B' : r.score < 0 ? 'A' : '='} ${String(r.score).padStart(3)}  ${r.why.join(' | ')}`);
  const byCat = {};
  for (const r of rows) (byCat[r.category] ||= []).push(r.score);
  console.log(`\n${B.label} vs ${A.label}: B better in ${wins}, A better in ${losses}, tied ${rows.length - wins - losses} (score ${rows.reduce((n, r) => n + r.score, 0)}; each scenario -6..+6)`);
  for (const [k, v] of Object.entries(byCat)) console.log(`  ${k.padEnd(12)} ${v.reduce((n, x) => n + x, 0)}`);
  const out = { a: A.label, b: B.label, at: new Date().toISOString(), wins, losses, ties: rows.length - wins - losses, rows, byCategory: Object.fromEntries(Object.entries(byCat).map(([k, v]) => [k, v.reduce((n, x) => n + x, 0)])) };
  const dest = path.join(RESULTS, `pairwise-${A.label}-vs-${B.label}.json`);
  fs.writeFileSync(dest, JSON.stringify(out, null, 2));
  console.log(`judge cost ${usageTotal(process.env.BEAR_DATA_DIR).all.toFixed(4)}; saved ${path.relative(REPO, dest)}`);
}

// His self-review (talkbook.js) run over the conversations of an earlier eval, one after another, as if
// they had happened over a few weeks: the notebook it ends with can be given to a later run (--talkbook).
async function learn(file) {
  const rep = JSON.parse(fs.readFileSync(file, 'utf8'));
  const { world } = await judgeSetup(rep);
  const tb = await import('../server/talkbook.js');
  const t0 = Date.parse(rep.at) - rep.results.length * 3600_000;
  let i = 0;
  for (const r of rep.results) {
    if (!r.turns?.length) continue;
    const at = t0 + i++ * 3600_000;
    const turns = r.turns.map((t, k) => ({ role: t.role === 'her' ? 'user' : 'bear', text: t.text, at: new Date(at + k * 30_000).toISOString() }));
    const out = await tb.reviewConversation({ turns, herName: 'Sam', bearName: 'Ignacious', knows: world.profile, skills: '- Habit tracker\n- Reading list\n- Trip countdown', now: at + 600_000 });
    console.log(r.id.padEnd(16), (out?.notes || []).join(' | ') || '-');
  }
  const notes = tb.talkNotes().sort((a, b) => (b.n || 1) - (a.n || 1));
  const dest = path.join(RESULTS, `talkbook-${rep.label}.json`);
  fs.writeFileSync(dest, JSON.stringify({ from: rep.label, at: new Date().toISOString(), notes: notes.map((n) => n.text), weights: notes.map((n) => n.n || 1) }, null, 2));
  console.log(`\n${notes.length} notes:\n${notes.map((n) => `  (${n.n || 1}) ${n.text}`).join('\n')}`);
  console.log(`review cost ${usageTotal(process.env.BEAR_DATA_DIR).all.toFixed(4)}; saved ${path.relative(REPO, dest)}`);
}

if (args.worker) await worker();
else if (args.learn) await learn(String(args.learn));
else if (args.compare) compare(...(args.compare === true ? args._ : [String(args.compare), args._?.[0]]));
else if (args.rejudge) await rejudge(String(args.rejudge));
else if (args.pairwise) await pairwise(String(args.pairwise), args._[0]);
else await main();
