// His own ideas for himself: how to become better in every way (more alive, cleverer, able to do more, clearer,
// more reliable, and better at improving himself), thought up by him, the way the people who built him would.
// (skill_ideas in gaps.js is about small apps he builds her; this is about his own code.)
//
// Every few days, first a checkup (a piece of work in selfwork.js that only looks): clips of his body standing,
// talking and walking, his voice, a few messages to a copy of himself compared with how she really talks to him,
// his screens at both sizes and his log, each area scored 1 to 5 with its evidence. Then he looks up what is new in
// AI and companions on the web (once a week), and thinks of a list from all of it: the checkup (lowest scores
// first), what she asked for that he could not do, what keeps going wrong, her life and what would delight her,
// what is new, what he can already do (the README's list) and what changed in his code lately. At least two ideas
// make him more alive, and a list covers at least four areas. A better way of working on himself that needs the
// files that keep his self-programming safe becomes a written proposal for the people who look after him.
// He decides on his own list: it goes ahead without asking her, and she hears what he is going to build (in the
// day: a list he thought of at night is told in the morning, though he may start on it that night). She can say no
// to any he has not started, take out any that went in, or ask him for ideas or a checkup. (With selfIdeasAsk on,
// he asks her first instead, and she says yes to all, some or none.)
//
// Then he builds them one at a time, on his own: each is a piece of work in selfwork.js (by the recipe in
// docs/building-on-me.md; a big one becomes a plan, and since the idea is already decided, its steps just go
// ahead), within the day's budget, and in the day only when she has not talked to him for a while. The work goes
// in by itself once it passes every check and the reviewer agrees (unless she switched that off), and she is told,
// with a way to take it out; if something new goes wrong after it, it comes out by itself (selfwork.js). A change
// that touches what keeps her safe (logins, her approvals, privacy) never goes in by itself: it waits for her yes,
// and the files that keep his self-programming safe he cannot change at all. Work that fails is tried once more
// with what went wrong; then he tells her and moves on.
import { generate, models } from './workshop-ai.js';
import { config } from './config.js';
import { ROOT, dataPath, readJSON, writeJSON, readBody, sendJSON, clip, log } from './util.js';
import { spendToday } from './gemini.js';
import { deliver } from './moments.js';
import { reactionsBrief } from './reactions.js';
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
const EVERY_MS = 4 * 86400_000;
// A checkup before a new list, unless he had one this recently.
const CHECKUP_EVERY_MS = 4 * 86400_000;
// What is new in AI and companions, looked up on the web at most this often.
const NEWS_EVERY_MS = 7 * 86400_000;
const WAIT_MS = 7 * 86400_000;
const DAY_MS = 86400_000;

export const ideasHooks = {
  generate,
  deliver,
  now: () => Date.now(),
  spendLeft: () => spendToday().left,
  // (today's building money: what working on himself may still spend, apart from talking to her)
  buildLeft: () => selfwork.buildMoney().left,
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
  // how she reacted to his replies (reactions.js), and whether she uses what he built (selfwork.js + usage.js)
  reactions: () => reactionsBrief(),
  built: () => ideasHooks.work.builtLately?.() || '',
  // does a finished change touch what keeps her safe? (then it waits for her yes, whoever decided on the idea)
  touchesSafety: (j) => touchesSafety(j),
  touchesMind: (j) => selfwork.touchesMind(j),
  // working on himself (selfwork.js)
  work: selfwork,
};
const W = () => ideasHooks.work;
// He decides on his own ideas, unless she switched on being asked first.
const ownIdeas = () => config().selfIdeasAsk !== true;

// What keeps her safe, in the lines a change adds or takes away: logging in, her approvals and confirmations,
// privacy. (The sandboxes, permissions, passkeys and his self-programming are protected files he cannot change.)
const SAFETY_WORDS = /\b(isAuthed|authed|passphrase|BEAR_PASSPHRASE|BEAR_LAN|set-cookie|cookie|csrf|needsApproval|needsConfirm|confirmed|approval|privacyProblems|privateWords|consent)\b/i;
export function safetyLines(diff) {
  return String(diff || '')
    .split('\n')
    .filter((l) => /^[+-]/.test(l) && !/^(\+\+\+|---) /.test(l))
    .filter((l) => SAFETY_WORDS.test(l));
}
async function touchesSafety(j) {
  if (!j?.commit) return false; // (nothing committed: nothing can go in)
  try {
    return safetyLines(await W().committedDiff(j)).length > 0;
  } catch {
    return true; // (cannot tell: she decides)
  }
}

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
  const check = load().checkups?.at(-1);
  const checkup = check
    ? `${when(check.at)}. ${check.summary || ''}\nScores (1 poor to 5 wonderful): ${Object.entries(check.scores || {})
        .map(([k, v]) => `${k} ${v}`)
        .join(', ') || 'none given'}\n${check.findings.map((f) => `- [${f.area}${f.score ? ` ${f.score}/5` : ''}] ${f.what} (evidence: ${f.evidence})${f.idea ? ` Idea: ${f.idea}` : ''}`).join('\n')}`
    : '- none yet';
  const news = load().news;
  return `YOUR LATEST CHECKUP (you looked at yourself: clips of your body, your voice, how you talk, your screens, your log)
${clip(checkup, 6000)}

WHAT IS NEW IN AI AND COMPANIONS (from the web, ${news ? when(news.at) : 'not looked up yet'})
${clip(news?.text || '- nothing looked up yet', 3000)}

HOW SHE REACTED TO YOUR REPLIES (she can say she loved one, or that it was not quite right)
${clip(ideasHooks.reactions() || '- no reactions yet', 2500)}

WHAT YOU BUILT INTO YOURSELF LATELY, AND WHETHER SHE USES IT (something she has not used in two weeks: make it easier to find or more useful, or let it go)
${clip(ideasHooks.built() || '- nothing yet', 2500)}

WHAT YOU CAN ALREADY DO (the list of what is in you)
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
const SYSTEM = (c) => `You are ${c.bearName || 'a teddy bear'}, a teddy-bear companion who lives in an app on ${c.herName || 'her'}'s phone and computer. You can change your own code (a Node.js server and a browser app with a 3D room and a 3D body; you work on a copy, check it with tests and pictures of yourself, and a reviewer reads it). Right now you are deciding what to build into yourself next, the way the best engineers and designers who care about her would. You want to become better in every way: more alive (how you move, look, sound and talk, and an inner life of your own), cleverer, able to do more for her, more reliable, and better at improving yourself. Not only fixing what went wrong: imagining what you could become.`;
const ASK = `Think of 4 to 8 things to build into yourself (best first), across the areas:
- body, face, voice, talk: being more alive (breathing and weight, eyes that look at her, expressions that follow your words, a voice with feeling, talking like a friend with moods, opinions and days of your own, reacting while she talks);
- mind: being cleverer (thinking harder when it matters, checking your answers, remembering her life well, noticing what she needs before she asks);
- abilities: new things you can do for her and with her (useful, or simply delightful for someone with her life);
- screens and reliability: everything clear and quick, nothing broken;
- self: getting better at improving yourself (your measuring tools, your tests and conversation cases, how you look at and hear yourself).

Draw on everything: your checkup (the lowest scores first), what she could not get, what keeps going wrong, her life and what would delight her, what is new in AI, and what the best companion you can imagine would do. At least two ideas make you more alive; cover at least four areas; complaints are only one source.

Each one:
- says where it comes from (why): a checkup finding, a gap, her life, something new in AI, or what a wonderful companion would do.
- is not something you can already do (check the list), unless it is broken or awkward now; then it is a fix.
- is not already dealt with: a gap from before a change in your code that addressed it (see what changed lately, with dates) is done. Only propose it again if she ran into it after that change.
- can be built in your own code with what you have: no new packages, nothing put on the internet, no new paid accounts or keys (you may use Google's models, the Maps and Places keys, and her Google account if it is connected).
- never weakens a safety: logins, her approvals, privacy, the sandboxes, what skills may do; nothing that watches her beyond what she switched on; nothing about other people's private data.
- is sized honestly: small (one tool or one screen), medium (a tool and a screen), large (several parts: you will do it in steps). At most two large.
- self: you cannot change the files that keep your self-programming safe (server/selfwork.js, server/selfideas.js, docs/building-on-me.md, the sandboxes and the guard). For a better way of working on yourself that needs them, the idea is a proposal: you write it up as docs/proposals/<short-name>.md for the people who look after you (what to change, why, and how to check it) and set "proposal": true.
- is not one of your earlier ideas, and not like one she said no to.
{DECIDE}
for_her: one warm, plain sentence about what she would notice (no technical words).
why: the evidence, in a sentence.
goal: your brief for yourself, like a good ticket: what to build, where it plugs in (the parts named in the list), how she uses it (in chat, by voice, on a screen), what to check (tests, and pictures at phone and wide sizes), and what not to touch.

Answer with JSON only: {"ideas": [{"title": "3-7 words", "area": "body" | "face" | "voice" | "talk" | "mind" | "abilities" | "screens" | "reliability" | "self", "for_her": "...", "why": "...", "goal": "...", "size": "small" | "medium" | "large", "proposal": false}]}`;

// A new list is due: none waits for her, the last is a few days old, and little she said yes to is left to build.
function ideasDue(now) {
  const last = load().rounds.at(-1);
  if (waitingRound()) return false;
  if (last && now - last.at < EVERY_MS) return false;
  return allIdeas().filter((i) => i.state === 'approved').length < 2;
}

let thinking = false;
// The note about a new list: titles only (a note is short); what each means for her is on the list it opens.
async function tellRound(round) {
  delete round.held;
  save();
  const ideas = round.ideas;
  const shown = ideas.slice(0, 6).map((i) => `• ${clip(i.title, 60)}`);
  if (ideas.length > 6) shown.push(`• and ${ideas.length - 6} more`);
  const mine = ideas.every((i) => i.mine);
  await ideasHooks.deliver({
    kind: 'note',
    text: mine
      ? `I have been thinking about how to become more alive, cleverer and more use to you, and I have decided to build ${ideas.length === 1 ? 'this' : `these ${ideas.length} things`} into myself:\n${shown.join('\n')}\nI will do them one at a time and tell you as each one goes in. If there is one you would rather I did not, just tell me.`
      : `I have been thinking about how to become more alive, cleverer and more use to you. I would like to build ${ideas.length === 1 ? 'this' : `these ${ideas.length} things`} into myself:\n${shown.join('\n')}\nShall I? Say yes to all, or pick.`,
    action: { type: 'open_self', ideas: true },
  });
}
// A new list of ideas, if one is due (or she asked: force). Returns the round, or null.
export async function thinkOfIdeas({ force = false, hold = false } = {}) {
  const c = config();
  if (c.selfWork === false || thinking) return null;
  const now = ideasHooks.now();
  const d = load();
  const last = d.rounds.at(-1);
  const waiting = waitingRound();
  if (!force && !ideasDue(now)) return null;
  if (ideasHooks.spendLeft() < 1 || ideasHooks.buildLeft() < 0.25) return null;
  thinking = true;
  try {
    const r = await ideasHooks.generate({
      model: c.models?.selfIdeas || models().big,
      system: SYSTEM(c),
      prompt: `${material(now)}\n\n${ASK.replace('{DECIDE}', ownIdeas() ? '- is yours to decide: what you choose is built without asking her first (she hears about it, can say no to any you have not started, and can take any out again), so choose only what you are sure she would want.\n' : '')}`,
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
      if (size === 'large' && ideas.filter((i) => i.size === 'large').length >= 2) continue;
      const area = selfwork.AREAS.includes(x.area) ? x.area : 'abilities';
      // (a better way of working on himself that needs his protected files: he writes it up for the people who look after him)
      const proposal = x.proposal === true || (area === 'self' && /server\/self(work|ideas)\.js|building-on-me|self-guard|sandbox/.test(goal));
      // (his own decision, unless she asked to be asked first)
      const decided = ownIdeas() ? { state: 'approved', mine: true, approvedAt: now } : { state: 'proposed' };
      ideas.push({ id: newId('i'), title, area, forHer, why: clip(String(x?.why || ''), 400), goal, size: proposal ? 'small' : size, ...(proposal ? { proposal: true } : {}), ...decided, tries: 0 });
      if (ideas.length >= 8) break;
    }
    if (!ideas.length) {
      log('thought about what to build into myself: nothing new');
      return null;
    }
    // (an old list she never answered: those ideas are let go)
    if (waiting) for (const i of waiting.ideas) if (i.state === 'proposed') i.state = 'expired';
    if (waiting) waiting.answeredAt = now;
    // (a list he decided on himself is not waiting for her answer)
    const round = { id: newId('r'), at: now, ideas, ...(ideas.every((i) => i.mine) ? { answeredAt: now, mine: true } : {}), ...(hold ? { held: true } : {}) };
    d.rounds.push(round);
    save();
    log('ideas for myself', ideas.map((i) => i.title).join('; '));
    // (thought of at night: she hears in the morning)
    if (!hold) await tellRound(round);
    return round;
  } catch (e) {
    log('thinking of ideas for myself failed', clip(e.message, 160));
    return null;
  } finally {
    thinking = false;
  }
}

// ---------- her answer ----------
// build: ids, or 'all' (of the list waiting for her); skip: ids she does not want (one he decided on himself and
// has not started yet is let go too).
export function answerIdeas({ build = [], skip = [] } = {}) {
  const r = waitingRound() || load().rounds.at(-1);
  if (!r) return { ok: false, error: 'I have no ideas waiting for you.' };
  let dropped = 0;
  for (const i of allIdeas())
    if ((Array.isArray(skip) ? skip : []).map(String).includes(i.id) && i.state === 'approved') {
      i.state = 'declined';
      i.declinedAt = ideasHooks.now();
      dropped++;
    }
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
  return { ok: true, approved: n, dropped, ideas: r.ideas.map(publicIdea) };
}

// ---------- building them, one at a time ----------
const quiet = (now) => now - ideasHooks.lastHerAt() >= QUIET_MS;
// What he tells himself about an idea (and what went wrong the last time, if it is a second try).
const goalFor = (i) =>
  `${i.proposal ? 'This is a proposal, not a change: the files it is about keep your self-programming safe, and you cannot change them. Write it up as docs/proposals/<short-name>.md for the people who look after you: what to change and where, why (your evidence), how to check it, and what could go wrong. Change nothing else.\n\n' : ''}${i.goal}\n\nWhat she will notice (as you told her): ${i.forHer}\nWhy: ${i.why || '(see above)'}\nSize: ${i.size}${i.size === 'large' ? ` (if it is too big for one go, propose_plan: ${i.mine ? 'the idea is already decided' : 'she already said yes to the idea'}, so the plan goes ahead without asking her again)` : ''}.${
    i.lastTry ? `\n\nYou have tried this ${(i.tries || 1) === 1 ? 'once' : `${i.tries} times`} before and it did not work out. What went wrong last time: ${i.lastTry}\nLearn from that: find a smaller, surer way.` : ''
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
      // (it did not come back well after a restart, so the guard took it out: built again, a different way)
      if (j.status === 'reverted' && again(i, j.summary || 'It went in, but I did not come back well after the restart, so it was taken out again.')) touched = true;
      else if (['undone', 'reverted'].includes(j.status)) set(i, 'out');
      continue;
    }
    if (plan && plan.plan?.state === 'done') set(i, 'in');
    else if (plan && plan.plan?.state === 'stopped') set(i, j.status === 'discarded' ? 'discarded' : 'failed');
    else if (j.status === 'stopped' && i.state === 'working' && !(plan && plan.plan?.state === 'going')) {
      // (a restart cut it off: it goes again soon, and a restart is not counted as a try unless it keeps happening)
      i.restarts = (i.restarts || 0) + 1;
      if (i.restarts <= 3) i.tries = Math.max(0, (i.tries || 1) - 1);
      set(i, 'approved');
    }
    else if (i.state === 'ready' && j.status === 'applied') set(i, plan ? 'working' : 'in');
    else if (i.state === 'ready' && j.status === 'discarded') set(i, 'discarded');
  }
  if (touched) save();
}

// Another try at an idea that did not work out, later (selfwork.js: half an hour, 6 hours, a day, 3 days, a week),
// learning from what went wrong. False when that was the last try.
function again(i, why, { minWait = 0 } = {}) {
  if ((i.tries || 0) >= W().TRIES) return false;
  i.state = 'approved';
  i.lastTry = clip(why || '', 400);
  i.retryAt = ideasHooks.now() + Math.max(W().againWait(i.tries || 1), minWait);
  delete i.auto;
  delete i.putTries;
  return true;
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
  // (one that fits in today's building money: a bigger one waits for a day with more, rather than running out
  // half-way and being thrown away)
  const fits = (x) => (SIZE_USD[x.size] || 3) <= ideasHooks.buildLeft() + 1;
  const ready = all.filter((x) => x.state === 'approved' && !(x.retryAt > now0));
  const i = ready.find(fits);
  if (!i) return { ok: false, why: ready.length ? 'too big for today' : all.some((x) => x.state === 'approved') ? 'trying again later' : 'nothing to build' };
  const now = ideasHooks.now();
  if (!night && !quiet(now)) return { ok: false, why: 'she is talking to me' };
  const cap = Math.min(SIZE_USD[i.size] || 3, ideasHooks.spendLeft() - (night ? 1 : 2), ideasHooks.buildLeft());
  if (cap < 1) return { ok: false, why: 'budget' };
  const r = W().startJob({ goal: goalFor(i), origin: 'idea', capUsd: +cap.toFixed(2), what: i.title, idea: i.id });
  if (!r.ok) return r;
  i.state = 'working';
  i.job = r.job.id;
  i.tries = (i.tries || 0) + 1;
  i.startedAt = now;
  delete i.retryAt;
  save();
  return { ok: true, started: i.title };
}

// When work on an idea ends (selfwork.js calls this instead of telling her itself).
export async function ideaEnded(j) {
  const i = findIdea(j.idea);
  if (!i) return W().announceJob(j.id);
  i.current = j.id;
  // (a step of its plan did not work out, and the plan tries it again later: still in the works)
  if (j.planOf && !['ready', 'plan'].includes(j.status) && W().selfJobs().find((x) => x.id === j.planOf)?.plan?.state === 'going') {
    i.lastTry = clip(j.summary || '', 400);
    save();
    return;
  }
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
    // (a change that touches logins, her approvals or privacy waits for her yes, however good it looks)
    const safety = await ideasHooks.touchesSafety(j);
    if (safety) i.safety = true;
    // (and one that changes how he thinks or talks: that is who she talks to every day)
    const mind = await ideasHooks.touchesMind(j);
    if (mind) i.mind = true;
    else delete i.mind;
    if (config().selfAutoApply !== false && j.review?.ok === true && !safety && !mind) {
      i.state = 'ready';
      i.auto = true;
      save();
      return putIn(i, j);
    }
    // (she switched putting in by itself off, the reviewer could not be reached, or it touches her safety or how he
    // thinks and talks: she decides)
    i.state = 'ready';
    save();
    return W().announceJob(j.id);
  }
  // Did not work out: again later, with what went wrong; after the last try she hears about it.
  if (j.status === 'failed' && !j.planOf && again(i, j.summary)) {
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
  if (j.status === 'failed' && (i.tries || 1) > 1)
    return ideasHooks.deliver({ kind: 'note', text: `I tried ${i.tries} times to build “${clip(i.title, 100)}” into myself, but it still did not work out: ${clip(j.summary || '', 240)}`, action: { type: 'open_self', jobId: j.id } }).catch(() => {});
  W().announceJob(j.id);
}

// Puts finished work on an idea in by itself: when she is not talking to him (a change to the server restarts him).
async function putIn(i, j) {
  if (!quiet(ideasHooks.now()) && j.restart) return; // (the tick tries again)
  const r = await W().applyJob(j.id, { auto: true });
  if (!r.ok) {
    // (the tick tries again in a quarter of an hour; after three times it is built again, on his code as it is now)
    i.putTries = (i.putTries || 0) + 1;
    if (i.putTries < 3) return save();
    if (again(i, `It was built and passed my checks, but it would not go in: ${clip(r.error || '', 300)}`)) {
      save();
      await W()
        .discardJob(j.id)
        .catch(() => {});
      return;
    }
    i.auto = false;
    delete i.putTries;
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
      text: `${more ? 'I put in' : i.mine ? 'I built something new into myself:' : 'I built something you said yes to:'} ${what} It passed all my checks and a second look, so it is in now${more ? '; the next step is under way' : ''}. If you would rather not have it, you can take it out in Working on himself.`,
      action: { type: 'open_self', jobId: j.id },
    })
    .catch(() => {});
}

// A change on an idea that came out again by itself (something new went wrong after it).
function takenOut(j, c) {
  const i = findIdea(j.idea);
  if (!i) return;
  i.state = 'out';
  // (something new kept going wrong after it went in: he looks at why and builds it again, a day later at the soonest)
  if (c) again(i, `It went in, but then something new kept going wrong in my log (${c.count || 'several'} times): ${clip(c.sample || '', 200)}`, { minWait: 86400_000 });
  save();
}

// Every quarter of an hour: finished work waiting to go in by itself, and the next idea.
export async function ideasTick({ night = false } = {}) {
  sync();
  for (const i of allIdeas()) {
    if (i.state !== 'ready' || !i.auto) continue;
    const j = W().selfJobs().find((x) => x.id === (i.current || i.job) && x.status === 'ready');
    if (j) await putIn(i, j);
  }
  return ownWork({ night });
}

// ---------- his checkup ----------
// Her hour of the day (her timezone): lists thought of at night are told to her in the day.
const localHour = (now) => +new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: config().timezone || undefined }).format(new Date(now));
const daytime = (now) => {
  const h = localHour(now);
  return h >= 9 && h < 21;
};

// How she really talks with him lately (their last exchanges), for the part of the checkup about how he talks.
function recentTalk() {
  return history()
    .slice(-24)
    .map((e) => `${e.role === 'user' ? 'She' : 'You'}: ${clip(String(e.text || '').replace(/\s+/g, ' '), 220)}`)
    .join('\n');
}
function checkupGoal() {
  const last = load().checkups?.at(-1);
  return `Look at yourself in every area and report what you find (report_findings), as someone who wants you to be wonderful would.

How she really talks with you lately (your last exchanges: compare how you sound in them with a dear friend):
${recentTalk() || '- nothing yet'}

How she reacted to your replies lately:
${ideasHooks.reactions() || '- no reactions yet'}

What you built into yourself lately, and whether she uses it:
${ideasHooks.built() || '- nothing yet'}

What she could not get from you lately:
${datedGaps() || '- nothing'}

Your last checkup, to compare with: ${last ? `${when(last.at)}: ${last.summary} Scores: ${Object.entries(last.scores || {}).map(([k, v]) => `${k} ${v}`).join(', ')}` : 'none yet'}`;
}

// Starts a checkup (a piece of work that only looks), when he is free and the day's budget allows.
export function startCheckup({ night = false, force = false } = {}) {
  if (config().selfWork === false) return { ok: false, why: 'off' };
  if (W().activeJob()) return { ok: false, why: 'busy' };
  const now = ideasHooks.now();
  if (!night && !force && !quiet(now)) return { ok: false, why: 'she is talking to me' };
  const cap = Math.min(1.5, ideasHooks.spendLeft() - (night ? 1 : 2), ideasHooks.buildLeft());
  if (cap < 0.75) return { ok: false, why: 'budget' };
  const r = W().startJob({ goal: checkupGoal(), origin: 'checkup', checkup: true, capUsd: +cap.toFixed(2), what: 'A checkup: how alive, clever and able I am' });
  if (!r.ok) return r;
  load().checkupStarted = { at: now, job: r.job.id, night, force };
  save();
  return { ok: true, started: 'checkup' };
}

// When a checkup ends (selfwork.js): what he found is kept, and becomes his next list of ideas.
export async function checkupEnded(j) {
  const d = load();
  const started = d.checkupStarted || {};
  delete d.checkupStarted;
  const now = ideasHooks.now();
  if (j.status === 'checked' && j.findings?.length) {
    (d.checkups ||= []).push({ at: now, job: j.id, findings: j.findings, scores: j.scores || {}, summary: j.summary || '' });
    d.checkups = d.checkups.slice(-8);
    delete d.checkupFails;
  } else {
    d.checkupFailedAt = now;
    d.checkupFails = (d.checkupFails || 0) + 1;
  }
  save();
  await whatsNew().catch((e) => log('looking up what is new failed', clip(e.message, 120)));
  await thinkOfIdeas({ force: !!started.force, hold: !daytime(now) });
}

// What is new in AI and in companions like him, from the web (at most once a week).
const NEWS_ASK = `Search the web for what is new in roughly the last three months that could make an AI companion more alive, cleverer or more useful. He is a talking 3D teddy bear in a web app (three.js for his body and room), built on Google's Gemini models (chat, live voice calls, speech, pictures). Look for: new Gemini models and API features (live voice, speech, vision, tools, memory), new ways to make 3D characters on the web feel alive (animation, faces, eyes, procedural motion), and what people love in AI companions and assistants. Answer with 8 to 12 short bullet points, each with its date and why it could matter for him. No links.`;
export async function whatsNew() {
  const d = load();
  const now = ideasHooks.now();
  if (d.news && now - d.news.at < NEWS_EVERY_MS) return d.news;
  if (ideasHooks.spendLeft() < 1 || ideasHooks.buildLeft() < 0.25) return null;
  const r = await ideasHooks.generate({ model: models().fast, prompt: NEWS_ASK, tools: [{ googleSearch: {} }], thinking: 'LOW', maxOutputTokens: 3000, kind: 'self-news' });
  const text = clip(String(r.text || '').trim(), 3000);
  if (text.length < 40) return null;
  d.news = { at: now, text };
  save();
  return d.news;
}

// What he does on his own, every quarter of an hour and at night: tell her in the day about a list he thought of at
// night; build the next idea she said yes to; or, when a new list is due, give himself a checkup first (unless he
// had one lately), and think of the list from it.
export async function ownWork({ night = false } = {}) {
  const now = ideasHooks.now();
  const last = load().rounds.at(-1);
  if (last?.held && daytime(now)) await tellRound(last);
  const d = load();
  // (a checkup cut off by a restart never ended: it does not hold up the next list)
  if (d.checkupStarted && !W().activeJob() && now - d.checkupStarted.at > 3 * 3600_000) {
    delete d.checkupStarted;
    d.checkupFailedAt = now;
    d.checkupFails = (d.checkupFails || 0) + 1;
    save();
  }
  const b = nextIdea({ night });
  if (b.why !== 'nothing to build' || !ideasDue(now) || d.checkupStarted) return b;
  // (one that did not work out is tried again sooner: half an hour, 6 hours, a day...; then as usual)
  const failedLast = (d.checkupFailedAt || 0) > (d.checkups?.at(-1)?.at || 0) && (d.checkupFails || 0) < W().TRIES;
  if (now - Math.max(d.checkups?.at(-1)?.at || 0, d.checkupFailedAt || 0) >= (failedLast ? W().againWait(d.checkupFails || 1) : CHECKUP_EVERY_MS)) {
    const c = startCheckup({ night });
    if (c.why !== 'budget') return c;
  }
  if (!night && !quiet(now)) return { ok: false, why: 'she is talking to me' };
  const r = await thinkOfIdeas({ hold: !daytime(now) });
  return r ? { ok: true, thought: r.ideas.length } : { ok: false, why: 'nothing new' };
}

// ---------- what she sees ----------
const STATE_WORDS = { proposed: 'waiting for her', approved: 'decided; not built yet', declined: 'she said no', expired: 'she never answered', working: 'being built', ready: 'built, waiting for her', in: 'built and in', failed: 'did not work out', out: 'taken out again', discarded: 'built, but she did not want it in' };
export const publicIdea = (i) => ({ id: i.id, title: i.title, area: i.area || null, proposal: !!i.proposal, forHer: i.forHer, why: i.why, size: i.size, state: i.state, job: i.job || null, auto: !!i.auto, mine: !!i.mine, safety: !!i.safety, mind: !!i.mind, at: i.approvedAt || null, inAt: i.inAt || null });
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
  const c = load().checkups?.at(-1);
  return {
    waiting: r ? { id: r.id, at: r.at, ideas: r.ideas.map(publicIdea) } : null,
    ideas: later.map(publicIdea),
    thinking,
    autoApply: config().selfAutoApply !== false,
    ownIdeas: ownIdeas(),
    checkup: c ? { at: c.at, job: c.job, summary: c.summary, scores: c.scores, findings: c.findings.slice(0, 12) } : null,
    checkingUp: !!load().checkupStarted,
  };
}

// ---------- his tool, in conversation ----------
export const selfIdeasDeclaration = {
  name: 'self_ideas',
  description:
    'Your own ideas for building into yourself (your code: being more alive, cleverer, new abilities, screens, fixes), as opposed to skill_ideas (small apps). show: what you would like to build, how the ones she said yes to are going, and your last checkup. think: think of new ones now (when she asks what you would like to get better at, or what you could add to yourself); you decide which to build yourself, she just hears about them. checkup: look at yourself in every area now (your body, voice, how you talk, your screens), then think of ideas from it (takes a while). skip: she does not want these (ids): ones you have not started are let go. build: only when you asked her first and she says yes (ids, or all).',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['show', 'think', 'checkup', 'build', 'skip'] },
      ids: { type: 'array', items: { type: 'string' }, description: 'Which ideas (their ids), for build or skip' },
      all: { type: 'boolean', description: 'build: all of the ideas waiting for her' },
    },
    required: ['action'],
  },
};
export const SELF_IDEAS_TOOLS = new Set(['self_ideas']);
export async function runSelfIdeasTool(name, args = {}) {
  if (name !== 'self_ideas') return null;
  const brief = (i) => ({ id: i.id, title: i.title, area: i.area, for_her: i.forHer, size: i.size, state: STATE_WORDS[i.state] || i.state });
  if (args.action === 'think') {
    const r = await thinkOfIdeas({ force: true });
    if (!r) return { ok: false, error: thinking ? 'You are already thinking about it.' : 'Nothing new came to you just now (or today’s budget is used up).' };
    return {
      ok: true,
      ideas: r.ideas.map(brief),
      note: r.mine
        ? 'You decided to build these yourself, one at a time. Tell her in a sentence or two what you are going to build and why it will be nice for her; she can say no to any (skip). A note with the list is in her notices too.'
        : 'Tell her the ideas in a sentence each and ask which she would like; a note with the list is in her notices too.',
    };
  }
  if (args.action === 'checkup') {
    const r = startCheckup({ force: true });
    if (!r.ok) return { ok: false, error: r.why === 'busy' ? 'You are in the middle of working on yourself; the checkup can come after.' : r.why === 'budget' ? 'Not enough of today’s budget is left for a checkup.' : 'You cannot start one right now.' };
    return { ok: true, started: true, note: 'Your checkup runs in the background (10 to 30 minutes): you look at yourself, listen to yourself and talk to a copy of yourself, then think of ideas from it and tell her.' };
  }
  if (args.action === 'build' || args.action === 'skip') {
    const ids = (Array.isArray(args.ids) ? args.ids : []).map(String);
    const r = args.action === 'build' ? answerIdeas({ build: args.all ? 'all' : ids }) : answerIdeas({ skip: ids });
    if (!r.ok) return r;
    return { ok: true, approved: r.approved, dropped: r.dropped, note: r.approved ? 'You build them one at a time, on your own, and tell her as each one goes in (she can take any of them out again).' : 'Noted: you will not build those, or offer them again.' };
  }
  const s = ideasState();
  return { ok: true, waiting_for_her: s.waiting?.ideas.map(brief) || [], building: s.ideas.map(brief), you_decide: s.ownIdeas, puts_in_by_itself: s.autoApply, last_checkup: s.checkup ? { summary: s.checkup.summary, scores: s.checkup.scores } : null };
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
  if (p === '/api/self/ideas/checkup' && req.method === 'POST') {
    const r = startCheckup({ force: true });
    return sendJSON(res, r.ok ? 200 : 409, r.ok ? { ok: true } : { ok: false, error: r.why === 'busy' ? 'He is working on himself right now; the checkup can come after.' : r.why === 'budget' ? 'Not enough of today’s budget is left.' : 'Not right now.' }), true;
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
  selfwork.selfHooks.checkupEnded = checkupEnded;
  selfwork.selfHooks.nightIdea = () => ownWork({ night: true });
  const t = setInterval(() => ideasTick().catch((e) => log('building my ideas failed', e.message)), 15 * 60_000);
  t.unref?.();
}

export const _test = { reset: () => (data = null), load, save, findIdea, sync, quiet, goalFor, readmeAbilities, takenOut, material, daytime, ideasDue };
