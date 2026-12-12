// His own ideas for himself: what would make him more use to her, thought up by him, the way the people who built
// him would. (skill_ideas in gaps.js is about small apps he builds her; this is about his own code.)
//
// Every few days he looks at what he has to go on: what she asked for that he could not do, what keeps going
// wrong, what she keeps needing, which of his apps she opens, what he can already do (the README's list), her life,
// and what came of his earlier ideas. Then he thinks of a few things to build into himself. She sees them as one
// list and says yes to all of them, to some, or to none.
//
// Then he builds them one at a time, on his own: each is a piece of work in selfwork.js (by the recipe in
// docs/building-on-me.md; a big one becomes a plan, and since she already said yes to the idea, its steps just go
// ahead), within the day's budget, and in the day only when she has not talked to him for a while. Work on an idea
// she said yes to goes in by itself once it passes every check and the reviewer agrees (unless she switched that
// off), and she is told, with a way to take it out; if something new goes wrong after it, it comes out by itself
// (selfwork.js). Work that fails is tried once more with what went wrong; then he tells her and moves on.
import { generate, models } from './workshop-ai.js';
import { config } from './config.js';
import { ROOT, dataPath, readJSON, writeJSON, readBody, sendJSON, clip, log } from './util.js';
import { spendToday } from './gemini.js';
import { routine, deliver } from './moments.js';
import { history } from './memory.js';
import { similarity } from './lessons.js';
import { gaps, needsBrief } from './gaps.js';
import { declinedIdeas } from './offers.js';
import { lifemapBrief } from './lifemap.js';
import * as selfwork from './selfwork.js';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FILE = () => dataPath('self', 'ideas.json');
// What a piece of work on an idea may cost, by its size (a large one usually becomes a plan, each step this much).
const SIZE_USD = { small: 2, medium: 3.5, large: 3.5 };
// In the day he only starts when she has not written to him for this long (work and her chats share the model).
const QUIET_MS = 20 * 60_000;
// A new list of ideas: at most this often, and only when the last one is answered and few are left to build.
const EVERY_MS = 6 * 86400_000;
const WAIT_MS = 7 * 86400_000;
const DAY_MS = 86400_000;

export const ideasHooks = {
  generate,
  deliver,
  now: () => Date.now(),
  spendLeft: () => spendToday().left,
  // when she last wrote to him or spoke to him (ms), or 0
  lastHerAt: () => {
    const h = history();
    for (let i = h.length - 1; i >= 0; i--) if (h[i].role === 'user') return Date.parse(h[i].at) || 0;
    return 0;
  },
  // what he can already do: the README's list of what is in him
  abilities: () => readmeAbilities(),
  // what changed in his code lately (by anyone: him, or the people who work on him), newest first
  changes: () => recentChanges(),
  lastChange: () => lastChange(),
  // working on himself (selfwork.js)
  work: selfwork,
};
const W = () => ideasHooks.work;

let data = null;
const load = () => (data ??= readJSON(FILE(), { rounds: [] }));
const save = () => {
  const d = load();
  d.rounds = d.rounds.slice(-20);
  writeJSON(FILE(), d);
};
const allIdeas = () => load().rounds.flatMap((r) => r.ideas);
const findIdea = (id) => allIdeas().find((i) => i.id === id) || null;
const roundOf = (id) => load().rounds.find((r) => r.ideas.some((i) => i.id === id)) || null;
const newId = (p) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
// The list she has not answered yet (only the newest one counts).
const waitingRound = () => {
  const r = load().rounds.at(-1);
  return r && !r.answeredAt && ideasHooks.now() - r.at < WAIT_MS ? r : null;
};

// ---------- what he has to go on ----------
function readmeAbilities() {
  try {
    const md = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    const part = md.split(/^## What's in it\s*$/m)[1]?.split(/^## /m)[0] || '';
    return part
      .split('\n')
      .filter((l) => /^\| [^-|]/.test(l) && !/^\| Part \|/.test(l))
      .map((l) => {
        const [, name, , what] = l.split('|').map((x) => x.trim());
        return `- ${name}: ${clip(String(what || '').replace(/\*\*/g, ''), 160)}`;
      })
      .join('\n');
  } catch {
    return '';
  }
}

// The last three weeks of changes to his code, each with its date and what it says it did: a gap from before a
// change that dealt with it is done, not an idea.
function recentChanges() {
  try {
    const out = execFileSync('git', ['log', '--since=21.days', '--no-merges', '--format=%x1e%ct %s%n%b'], { cwd: ROOT, encoding: 'utf8', timeout: 10_000, maxBuffer: 4 << 20 });
    return out
      .split('\x1e')
      .map((c) => c.trim())
      .filter(Boolean)
      .slice(0, 30)
      .map((c) => {
        const [head, ...body] = c.split('\n');
        const [, t, subject] = /^(\d+) (.*)$/.exec(head) || [, 0, head];
        const lines = body.map((l) => l.trim()).filter((l) => l && !/^[\w-]+:\s/.test(l));
        return `- ${when(+t * 1000)}: ${subject}${lines.length ? `\n  ${clip(lines.join(' '), 2000)}` : ''}`;
      })
      .join('\n');
  } catch {
    return '';
  }
}

// Times in one form for both lists (UTC), so which came first is plain.
const when = (ms) => (ms ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '?');
const lastChange = () => {
  try {
    return +execFileSync('git', ['log', '-1', '--format=%ct'], { cwd: ROOT, encoding: 'utf8', timeout: 10_000 }).trim() * 1000 || 0;
  } catch {
    return 0;
  }
};
// What she could not get, with when: a gap from before a change that dealt with it is done.
function datedGaps() {
  const changed = ideasHooks.lastChange();
  return gaps()
    .slice(-30)
    .map((g) => {
      const t = Date.parse(g.lastAt || g.at || '') || 0;
      return `- ${when(t)} (${g.n || 1}x, ${g.kind}): ${clip(g.text, 200)}${changed && t < changed ? ' [before your latest change: check whether a change since dealt with it]' : ''}`;
    })
    .join('\n');
}

// Which of his apps she opens (last two weeks) and which he has that she never does.
function appUse(now) {
  const s = readJSON(dataPath('signals.json'), { skills: {} });
  const since = new Date(now - 14 * DAY_MS).toISOString().slice(0, 10);
  const out = [];
  for (const [id, v] of Object.entries(s.skills || {})) {
    let visits = 0;
    for (const [day, d] of Object.entries(v.days || {})) if (day >= since) visits += d.visits || 0;
    out.push(`${id}: opened ${visits} time${visits === 1 ? '' : 's'}`);
  }
  return out.slice(0, 20).join('; ');
}

function material(now) {
  const past = allIdeas()
    .slice(-30)
    .map((i) => `- ${i.title} (${STATE_WORDS[i.state] || i.state})`)
    .join('\n');
  const work = W().selfJobs()
    .slice(0, 10)
    .map((j) => `- ${clip(j.title || j.what || j.goal, 90)} (${j.status})`)
    .join('\n');
  const seen = W().noticed(now)
    .slice(0, 6)
    .map((n) => `- ${clip(n.sample || n.text || n.key, 140)}`)
    .join('\n');
  return `WHAT YOU CAN ALREADY DO (the list of what is in you)
${clip(ideasHooks.abilities() || '(unknown)', 12000)}

WHAT CHANGED IN YOUR CODE LATELY (newest first; what was dealt with here is done)
${clip(ideasHooks.changes() || '- nothing in the last three weeks', 14000)}

WHAT YOU HAVE TO GO ON
When she could not get something (date last asked, how many times):
${datedGaps() || '- nothing yet'}
Needs that keep coming up:
${needsBrief() || '- none noticed yet'}
Ideas she said no to (never offer these or anything like them):
${declinedIdeas(10).map((x) => `- ${x}`).join('\n') || '- none'}
Things that keep going wrong (your log, your chats, calls):
${seen || '- nothing right now'}
Your apps she opens (last two weeks): ${appUse(now) || 'none yet'}

HER LIFE (what you know)
${clip(lifemapBrief() || '(not much known yet)', 2500)}

YOUR EARLIER IDEAS FOR YOURSELF (never offer one again, or anything like one she said no to)
${past || '- none yet'}

WORK ON YOURSELF LATELY
${work || '- none yet'}`;
}

// ---------- thinking of ideas ----------
const SYSTEM = (c) => `You are ${c.bearName || 'a teddy bear'}, a teddy-bear companion who lives in an app on ${c.herName || 'her'}'s phone and computer. You can change your own code (a Node.js server and a browser app; you work on a copy, check it with tests and pictures of yourself, and a reviewer reads it). Right now you are deciding what to build into yourself next, the way a thoughtful engineer and designer who cares about her would: what would make you genuinely more use to her, every day.`;
const ASK = `Think of 3 to 6 things to build into yourself (best first).

Each one:
- comes from the evidence above (say which): something she asked for that you could not do, something that keeps going wrong, a need that keeps coming up, or something in her life you could help with better. A real gap beats a nice-to-have.
- is not something you can already do (check the list), unless it is broken or awkward now; then it is a fix.
- is not already dealt with: a gap from before a change in your code that addressed it (see what changed lately, with dates) is done. Only propose it again if she ran into it after that change.
- can be built in your own code with what you have: no new packages, nothing put on the internet, no new paid accounts or keys (you may use Google's models, the Maps and Places keys, and her Google account if it is connected).
- never weakens a safety: logins, her approvals, privacy, the sandboxes, what skills may do; nothing that watches her beyond what she switched on; nothing about other people's private data.
- is sized honestly: small (one tool or one screen), medium (a tool and a screen), large (several parts: you will do it in steps). At most one large.
- is not one of your earlier ideas, and not like one she said no to.

for_her: one warm, plain sentence about what she would notice (no technical words).
why: the evidence, in a sentence.
goal: your brief for yourself, like a good ticket: what to build, where it plugs in (the parts named in the list), how she uses it (in chat, by voice, on a screen), what to check (tests, and pictures at phone and wide sizes), and what not to touch.

Answer with JSON only: {"ideas": [{"title": "3-7 words", "for_her": "...", "why": "...", "goal": "...", "size": "small" | "medium" | "large"}]}`;

let thinking = false;
// A new list of ideas, if one is due (or she asked: force). Returns the round, or null.
export async function thinkOfIdeas({ force = false } = {}) {
  const c = config();
  if (c.selfWork === false || thinking) return null;
  const now = ideasHooks.now();
  const d = load();
  const last = d.rounds.at(-1);
  const waiting = waitingRound();
  if (!force) {
    if (waiting) return null;
    if (last && now - last.at < EVERY_MS) return null;
    // (still plenty she said yes to that is not built yet)
    if (allIdeas().filter((i) => i.state === 'approved').length >= 2) return null;
  }
  if (ideasHooks.spendLeft() < 1) return null;
  thinking = true;
  try {
    const r = await ideasHooks.generate({
      model: c.models?.selfIdeas || models().big,
      system: SYSTEM(c),
      prompt: `${material(now)}\n\n${ASK}`,
      thinking: 'HIGH',
      json: true,
      maxOutputTokens: 12000,
      kind: 'self-ideas',
    });
    let out;
    try {
      out = JSON.parse(String(r.text || '').replace(/^```(?:json)?\s*|\s*```$/g, ''));
    } catch {
      const m = /\{[\s\S]*\}/.exec(r.text || '');
      out = m ? JSON.parse(m[0]) : null;
    }
    const before = allIdeas();
    const ideas = [];
    for (const x of Array.isArray(out?.ideas) ? out.ideas : []) {
      const title = clip(String(x?.title || '').replace(/\s+/g, ' ').trim(), 70);
      const forHer = clip(String(x?.for_her || '').replace(/\s+/g, ' ').trim(), 300);
      const goal = clip(String(x?.goal || '').trim(), 3000);
      if (!title || !forHer || goal.length < 40) continue;
      const words = `${title} ${forHer}`;
      // (not one he had before, or one already in this list)
      if ([...before, ...ideas].some((i) => similarity(words, `${i.title} ${i.forHer}`) >= 0.55)) continue;
      const size = ['small', 'medium', 'large'].includes(x.size) ? x.size : 'medium';
      if (size === 'large' && ideas.some((i) => i.size === 'large')) continue;
      ideas.push({ id: newId('i'), title, forHer, why: clip(String(x?.why || ''), 400), goal, size, state: 'proposed', tries: 0 });
      if (ideas.length >= 6) break;
    }
    if (!ideas.length) {
      log('thought about what to build into myself: nothing new');
      return null;
    }
    // (an old list she never answered: those ideas are let go)
    if (waiting) for (const i of waiting.ideas) if (i.state === 'proposed') i.state = 'expired';
    if (waiting) waiting.answeredAt = now;
    const round = { id: newId('r'), at: now, ideas };
    d.rounds.push(round);
    save();
    log('ideas for myself', ideas.map((i) => i.title).join('; '));
    // (titles in the note, which is kept short; what each would mean for her is on the list it opens)
    const list = ideas.map((i) => `• ${i.title}`).join('\n');
    await ideasHooks.deliver({
      kind: 'note',
      text: `I have been thinking about what would make me more use to you. I would like to build ${ideas.length === 1 ? 'this' : `these ${ideas.length} things`} into myself:\n${list}\nShall I? Say yes to all, or pick.`,
      action: { type: 'open_self', ideas: true },
    });
    return round;
  } catch (e) {
    log('thinking of ideas for myself failed', clip(e.message, 160));
    return null;
  } finally {
    thinking = false;
  }
}

// ---------- her answer ----------
// build: ids, or 'all' (of the list waiting for her); skip: ids she does not want.
export function answerIdeas({ build = [], skip = [] } = {}) {
  const r = waitingRound() || load().rounds.at(-1);
  if (!r) return { ok: false, error: 'I have no ideas waiting for you.' };
  const yes = build === 'all' ? r.ideas.filter((i) => i.state === 'proposed').map((i) => i.id) : (Array.isArray(build) ? build : []).map(String);
  const no = (Array.isArray(skip) ? skip : []).map(String);
  let n = 0;
  for (const i of r.ideas) {
    if (i.state !== 'proposed') continue;
    if (yes.includes(i.id)) (i.state = 'approved'), (i.approvedAt = ideasHooks.now()), n++;
    else if (no.includes(i.id)) i.state = 'declined';
  }
  // (once she has answered, the ones she did not pick are let go)
  if (yes.length || no.length) {
    for (const i of r.ideas) if (i.state === 'proposed') i.state = 'declined';
    r.answeredAt = ideasHooks.now();
  }
  save();
  if (n) setTimeout(() => nextIdea(), 0).unref?.();
  return { ok: true, approved: n, ideas: r.ideas.map(publicIdea) };
}

// ---------- building them, one at a time ----------
const quiet = (now) => now - ideasHooks.lastHerAt() >= QUIET_MS;
// What he tells himself about an idea (and what went wrong the last time, if it is a second try).
const goalFor = (i) =>
  `${i.goal}\n\nWhat she will notice (as you told her): ${i.forHer}\nWhy: ${i.why || '(see above)'}\nSize: ${i.size}${i.size === 'large' ? ' (if it is too big for one go, propose_plan: she already said yes to the idea, so the plan goes ahead without asking her again)' : ''}.${
    i.lastTry ? `\n\nYou tried this before and it did not work out: ${i.lastTry}\nLearn from that: find a smaller, surer way.` : ''
  }`;

// Brings the ideas in line with the work on them: a restart stops work, she puts in (or does not) work that waited
// for her, she takes something out, a plan's last step goes in.
function sync() {
  const jobs = new Map(W().selfJobs().map((j) => [j.id, j]));
  const set = (i, state) => {
    i.state = state;
    if (state === 'in') i.inAt = ideasHooks.now();
    touched = true;
  };
  let touched = false;
  for (const i of allIdeas()) {
    if (!['working', 'ready', 'in'].includes(i.state) || !i.job) continue;
    const plan = jobs.get(i.job)?.status === 'plan' ? jobs.get(i.job) : null;
    const j = jobs.get(i.current || i.job);
    if (!j) continue;
    if (i.state === 'in') {
      if (['undone', 'reverted'].includes(j.status)) set(i, 'out');
      continue;
    }
    if (plan && plan.plan?.state === 'done') set(i, 'in');
    else if (plan && plan.plan?.state === 'stopped') set(i, j.status === 'discarded' ? 'discarded' : 'failed');
    else if (j.status === 'stopped' && i.state === 'working') (i.tries = Math.max(0, (i.tries || 1) - 1)), set(i, 'approved');
    else if (i.state === 'ready' && j.status === 'applied') set(i, plan ? 'working' : 'in');
    else if (i.state === 'ready' && j.status === 'discarded') set(i, 'discarded');
  }
  if (touched) save();
}

// Starts work on the next idea she said yes to, if he is free, she is not talking to him (or it is night) and the
// day's budget allows. Returns { ok, ... }.
export function nextIdea({ night = false } = {}) {
  if (config().selfWork === false) return { ok: false, why: 'off' };
  sync();
  if (W().activeJob()) return { ok: false, why: 'busy' };
  const all = allIdeas();
  // (one at a time: an idea in the works, or waiting for her, comes first; the next one builds on it. Work that
  // has waited for her for three days no longer holds the others up.)
  const now0 = ideasHooks.now();
  if (all.some((i) => i.state === 'working' || (i.state === 'ready' && (i.auto || now0 - (i.readyAt || 0) < 3 * DAY_MS)))) return { ok: false, why: 'one at a time' };
  const i = all.find((x) => x.state === 'approved');
  if (!i) return { ok: false, why: 'nothing to build' };
  const now = ideasHooks.now();
  if (!night && !quiet(now)) return { ok: false, why: 'she is talking to me' };
  const cap = Math.min(SIZE_USD[i.size] || 3, ideasHooks.spendLeft() - (night ? 1 : 2));
  if (cap < 1.5) return { ok: false, why: 'budget' };
  const r = W().startJob({ goal: goalFor(i), origin: 'idea', capUsd: +cap.toFixed(2), what: i.title, idea: i.id });
  if (!r.ok) return r;
  i.state = 'working';
  i.job = r.job.id;
  i.tries = (i.tries || 0) + 1;
  i.startedAt = now;
  save();
  return { ok: true, started: i.title };
}

// When work on an idea ends (selfwork.js calls this instead of telling her itself).
export async function ideaEnded(j) {
  const i = findIdea(j.idea);
  if (!i) return W().announceJob(j.id);
  i.current = j.id;
  // A plan (too big for one go): she said yes to the idea, so its steps go ahead.
  if (j.status === 'plan' && j.plan) {
    i.job = j.id;
    save();
    const r = W().startPlan(j.id);
    if (!r.ok) W().announceJob(j.id);
    return;
  }
  if (j.status === 'ready') {
    i.readyAt = ideasHooks.now();
    if (config().selfAutoApply !== false && j.review?.ok === true) {
      i.state = 'ready';
      i.auto = true;
      save();
      return putIn(i, j);
    }
    // (she switched putting in by itself off, or the reviewer could not be reached: she decides)
    i.state = 'ready';
    save();
    return W().announceJob(j.id);
  }
  // Did not work out: once more later, with what went wrong; then she hears about it.
  if (j.status === 'failed' && (i.tries || 0) < 2 && !j.planOf) {
    i.state = 'approved';
    i.lastTry = clip(j.summary || '', 400);
    save();
    return;
  }
  if (j.status === 'stopped') {
    i.state = 'approved';
    save();
    return;
  }
  i.state = 'failed';
  i.lastTry = clip(j.summary || '', 400);
  save();
  W().announceJob(j.id);
}

// Puts finished work on an idea in by itself: when she is not talking to him (a change to the server restarts him).
async function putIn(i, j) {
  if (!quiet(ideasHooks.now()) && j.restart) return; // (the tick tries again)
  const r = await W().applyJob(j.id, { auto: true });
  if (!r.ok) {
    i.auto = false;
    save();
    return W().announceJob(j.id);
  }
  const step = j.planOf ? W().selfJobs().find((x) => x.id === j.planOf)?.plan : null;
  const more = step && j.step + 1 < step.steps.length;
  i.state = more ? 'working' : 'in';
  if (!more) i.inAt = ideasHooks.now();
  save();
  const what = more ? `step ${j.step + 1} of ${step.steps.length} of “${i.title}”: ${j.forHer || j.title}` : j.forHer || i.forHer;
  await ideasHooks
    .deliver({
      kind: 'note',
      text: `${more ? 'I put in' : 'I built something you said yes to:'} ${what} It passed all my checks and a second look, so it is in now${more ? '; the next step is under way' : ''}. If you would rather not have it, you can take it out in Working on himself.`,
      action: { type: 'open_self', jobId: j.id },
    })
    .catch(() => {});
}

// A change on an idea that came out again by itself (something new went wrong after it).
function takenOut(j) {
  const i = findIdea(j.idea);
  if (!i) return;
  i.state = 'out';
  save();
}

// Every quarter of an hour: finished work waiting to go in by itself, and the next idea.
export async function ideasTick() {
  sync();
  for (const i of allIdeas()) {
    if (i.state !== 'ready' || !i.auto) continue;
    const j = W().selfJobs().find((x) => x.id === (i.current || i.job) && x.status === 'ready');
    if (j) await putIn(i, j);
  }
  return nextIdea();
}

// ---------- what she sees ----------
const STATE_WORDS = { proposed: 'waiting for her', approved: 'she said yes; not built yet', declined: 'she said no', expired: 'she never answered', working: 'being built', ready: 'built, waiting for her', in: 'built and in', failed: 'did not work out', out: 'taken out again', discarded: 'built, but she did not want it in' };
export const publicIdea = (i) => ({ id: i.id, title: i.title, forHer: i.forHer, why: i.why, size: i.size, state: i.state, job: i.job || null, auto: !!i.auto, at: i.approvedAt || null, inAt: i.inAt || null });
export function ideasState() {
  sync();
  const r = waitingRound();
  // In the order she would want to read them: what he is building, what waits for her, what comes next (in the
  // order he will build them), then what is done, newest first.
  const all = allIdeas().filter((i) => !['proposed', 'declined', 'expired'].includes(i.state));
  const rank = { working: 0, ready: 1, approved: 2 };
  const later = [
    ...all.filter((i) => i.state in rank).sort((a, b) => rank[a.state] - rank[b.state]),
    ...all
      .filter((i) => !(i.state in rank))
      .reverse()
      .slice(0, 8),
  ];
  return { waiting: r ? { id: r.id, at: r.at, ideas: r.ideas.map(publicIdea) } : null, ideas: later.map(publicIdea), thinking, autoApply: config().selfAutoApply !== false };
}

// ---------- his tool, in conversation ----------
export const selfIdeasDeclaration = {
  name: 'self_ideas',
  description:
    'Your own ideas for building into yourself (your code: new abilities, fixes, screens), as opposed to skill_ideas (small apps). show: what you would like to build, and how the ones she said yes to are going. think: think of new ones now (when she asks what you would like to get better at, or what you could add to yourself). build: she says yes (ids, or all). skip: she does not want these (ids).',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['show', 'think', 'build', 'skip'] },
      ids: { type: 'array', items: { type: 'string' }, description: 'Which ideas (their ids), for build or skip' },
      all: { type: 'boolean', description: 'build: all of the ideas waiting for her' },
    },
    required: ['action'],
  },
};
export const SELF_IDEAS_TOOLS = new Set(['self_ideas']);
export async function runSelfIdeasTool(name, args = {}) {
  if (name !== 'self_ideas') return null;
  const brief = (i) => ({ id: i.id, title: i.title, for_her: i.forHer, size: i.size, state: STATE_WORDS[i.state] || i.state });
  if (args.action === 'think') {
    const r = await thinkOfIdeas({ force: true });
    if (!r) return { ok: false, error: thinking ? 'You are already thinking about it.' : 'Nothing new came to you just now (or today’s budget is used up).' };
    return { ok: true, ideas: r.ideas.map(brief), note: 'Tell her the ideas in a sentence each and ask which she would like; a note with the list is in her notices too.' };
  }
  if (args.action === 'build' || args.action === 'skip') {
    const ids = (Array.isArray(args.ids) ? args.ids : []).map(String);
    const r = args.action === 'build' ? answerIdeas({ build: args.all ? 'all' : ids }) : answerIdeas({ skip: ids });
    if (!r.ok) return r;
    return { ok: true, approved: r.approved, note: r.approved ? 'You build them one at a time, on your own, and tell her as each one goes in (she can take any of them out again).' : 'Noted: you will not offer those again.' };
  }
  const s = ideasState();
  return { ok: true, waiting_for_her: s.waiting?.ideas.map(brief) || [], building: s.ideas.map(brief), puts_in_by_itself: s.autoApply };
}

// ---------- routes ----------
export async function selfIdeasRoutes(req, res, url, { isAuthed }) {
  const p = url.pathname;
  if (!p.startsWith('/api/self/ideas')) return false;
  if (!isAuthed(req)) return sendJSON(res, 401, { error: 'not logged in' }), true;
  if (p === '/api/self/ideas' && req.method === 'GET') return sendJSON(res, 200, ideasState()), true;
  if (p === '/api/self/ideas/answer' && req.method === 'POST') {
    const b = await readBody(req, 8192);
    const r = answerIdeas({ build: b.build === 'all' ? 'all' : b.build, skip: b.skip });
    return sendJSON(res, r.ok ? 200 : 409, { ...r, ...ideasState() }), true;
  }
  if (p === '/api/self/ideas/think' && req.method === 'POST') {
    // (thinking takes a minute: the list arrives as a note, and on this screen)
    thinkOfIdeas({ force: true }).catch(() => {});
    return sendJSON(res, 200, { ok: true, thinking: true }), true;
  }
  return sendJSON(res, 404, { error: 'not found' }), true;
}

export function initSelfIdeas() {
  selfwork.selfHooks.ideaEnded = ideaEnded;
  selfwork.selfHooks.ideaTakenOut = takenOut;
  selfwork.selfHooks.nightIdea = () => nextIdea({ night: true });
  routine('self-ideas', { at: '11:00', windowMin: 540, enabled: () => config().selfWork !== false, run: () => thinkOfIdeas() });
  const t = setInterval(() => ideasTick().catch((e) => log('building my ideas failed', e.message)), 15 * 60_000);
  t.unref?.();
}

export const _test = { reset: () => (data = null), load, findIdea, sync, quiet, goalFor, readmeAbilities, takenOut, material };
