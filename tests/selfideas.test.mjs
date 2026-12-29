// His own ideas for himself (server/selfideas.js): every few days he thinks of things to build into himself from
// what she needed and could not get; he decides on them himself (the last tests), or, with selfIdeasAsk on (the
// tests before them), she says yes to all, some or none; he builds them one at a time on his own
// (only when she is not talking to him, within the day's budget), and work on an idea she said yes to goes in by
// itself once it passes every check and the reviewer agrees (or waits for her, if she switched that off). A model
// and working on himself are stand-ins here; the real pieces of work are in selfwork.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';

const env = isolate('selfideas', { config: { ...QUIET_CONFIG, budget: { dailyUsd: 5, perBuildUsd: 0.05 } } });
const ideas = await load('server/selfideas.js');
const realWork = await load('server/selfwork.js');
const gaps = await load('server/gaps.js');
const brain = await load('server/brain.js');
const { updateConfig, config } = await load('server/config.js');
const memory = await load('server/memory.js');
// (asked first: the tests up to the last few are about her yes; he decides himself in the last ones)
updateConfig({ selfIdeasAsk: true });

let now = Date.parse('2026-12-14T10:00:00Z');
const told = [];
const asked = [];
let reply = null;
let left = 5;
let herAt = 0;
// A stand-in for working on himself: jobs it was asked to start, put in, plan, or tell her about.
const work = {
  jobs: [],
  started: [],
  applied: [],
  plans: [],
  announced: [],
  busy: null,
  startJob(o) {
    const j = { id: `w${work.jobs.length + 1}`, status: 'working', ...o };
    work.jobs.push(j);
    work.started.push(o);
    return { ok: true, job: j };
  },
  async applyJob(id, o) {
    work.applied.push({ id, ...o });
    const j = work.jobs.find((x) => x.id === id);
    j.status = 'applied';
    return { ok: true };
  },
  startPlan(id) {
    work.plans.push(id);
    return { ok: true };
  },
  activeJob: () => work.busy,
  TRIES: realWork.TRIES,
  againWait: realWork.againWait,
  discarded: [],
  async discardJob(id) {
    work.discarded.push(id);
    return { ok: true };
  },
  announceJob: (id) => work.announced.push(id),
  selfJobs: () => work.jobs.map((j) => ({ ...j })).reverse(),
  noticed: () => [{ key: 'log:x', sample: 'Her reminders came late three times' }],
};
Object.assign(ideas.ideasHooks, {
  now: () => now,
  spendLeft: () => left,
  lastHerAt: () => herAt,
  deliver: async (n) => told.push(n),
  abilities: () => '- Lists: her shopping and to-do lists\n- Cooking: a recipe one step at a time',
  work,
  generate: async (req) => {
    asked.push(req);
    if (req.kind === 'self-news') return { text: '- Dec 2026: a new live voice model with more feeling in its voice.\n- Nov 2026: eyes that follow the viewer make 3D characters feel present.', usd: 0.01 };
    return { text: JSON.stringify(reply), usd: 0.05 };
  },
});

const idea = (title, size = 'small', extra = {}) => ({ title, for_her: `You get ${title.toLowerCase()}.`, why: 'She asked twice.', goal: `Build ${title.toLowerCase()} into yourself: a tool, a screen, tests and pictures at both sizes.`, size, ...extra });

test('he thinks of ideas from what she needed, and she gets them as one list (not again for a while)', async () => {
  gaps.logGap({ kind: 'cant-do', text: 'plan a week of dinners from what is in the fridge' });
  reply = {
    ideas: [
      idea('Meal plans from the fridge', 'medium'),
      idea('Gentle bedtime wind-down', 'large'),
      idea('Too short', 'small', { goal: 'short' }),
      idea('Meal plans from the fridge'),
      { title: '', for_her: 'nothing', goal: 'x'.repeat(60) },
      idea('Read her the weather on cold days'),
      idea('A second big thing', 'large'),
      idea('A third big thing', 'large'),
    ],
  };
  const r = await ideas.thinkOfIdeas();
  assert.ok(r, 'a list');
  assert.deepEqual(
    r.ideas.map((i) => [i.title, i.size, i.state]),
    [
      ['Meal plans from the fridge', 'medium', 'proposed'],
      ['Gentle bedtime wind-down', 'large', 'proposed'],
      ['Read her the weather on cold days', 'small', 'proposed'],
      ['A second big thing', 'large', 'proposed'],
    ],
    'only good ones, no repeats, at most two big ones',
  );
  const prompt = asked[0].prompt;
  assert.match(prompt, /Lists: her shopping/, 'what he can already do');
  assert.match(prompt, /dinners from what is in the fridge/, 'what she asked for and he could not do');
  assert.match(prompt, /reminders came late/, 'what keeps going wrong');
  assert.equal(asked[0].thinking, 'HIGH');
  const note = told.at(-1);
  assert.deepEqual(note.action, { type: 'open_self', ideas: true });
  assert.match(note.text, /these 4 things[\s\S]*• Meal plans from the fridge[\s\S]*Shall I\?/);
  assert.ok(note.text.length <= 600);
  // (not again while that list waits for her, nor within the week)
  assert.equal(await ideas.thinkOfIdeas(), null);
  assert.equal(asked.length, 1);
});

test('she says yes to some; he starts when she has not talked to him for a while, within the budget, one at a time', async () => {
  const w = ideas.ideasState().waiting;
  const [meal, bed, weather] = w.ideas;
  const r = ideas.answerIdeas({ build: [meal.id, weather.id], skip: [] });
  assert.equal(r.approved, 2);
  assert.deepEqual(
    ideas.ideasState().ideas.map((i) => [i.title, i.state]),
    [
      ['Meal plans from the fridge', 'approved'],
      ['Read her the weather on cold days', 'approved'],
    ],
    'in the order he will build them',
  );
  assert.equal(ideas._test.findIdea(bed.id).state, 'declined', 'what she did not pick is let go');
  assert.equal(ideas.ideasState().waiting, null);

  // (she wrote to him five minutes ago)
  herAt = now - 5 * 60_000;
  await new Promise((res) => setTimeout(res, 10));
  assert.equal(ideas.nextIdea().why, 'she is talking to me');
  herAt = now - 60 * 60_000;
  left = 2.5;
  assert.equal(ideas.nextIdea().why, 'budget', 'what is left of the day is for her');
  left = 5;
  work.busy = { id: 'other' };
  assert.equal(ideas.nextIdea().why, 'busy');
  work.busy = null;
  const s = ideas.nextIdea();
  assert.equal(s.ok, true);
  const o = work.started.at(-1);
  assert.equal(o.origin, 'idea');
  assert.equal(o.idea, meal.id);
  assert.equal(o.capUsd, 3, 'a medium idea: up to $3.50, but $2 stays for her');
  assert.match(o.goal, /Build meal plans from the fridge[\s\S]*What she will notice/);
  assert.equal(ideas.nextIdea().why, 'one at a time');
});

test('finished work on an idea goes in by itself when the reviewer agrees, and she is told', async () => {
  const j = work.jobs.at(-1);
  Object.assign(j, { status: 'ready', review: { ok: true }, forHer: 'I can plan your dinners from the fridge.', title: 'Meal plans', restart: true });
  await ideas.ideaEnded(j);
  assert.deepEqual(work.applied.at(-1), { id: j.id, auto: true });
  const i = ideas._test.findIdea(j.idea);
  assert.equal(i.state, 'in');
  assert.match(told.at(-1).text, /I built something you said yes to: I can plan your dinners from the fridge\. It passed all my checks and a second look, so it is in now/);
  assert.deepEqual(told.at(-1).action, { type: 'open_self', jobId: j.id });
  // (she takes it out later: it says so)
  j.status = 'undone';
  ideas._test.sync();
  assert.equal(i.state, 'out');
});

test('when the reviewer could not look, or she switched it off, or she is talking and it would restart him, it waits', async () => {
  // the next idea starts
  assert.equal(ideas.nextIdea().ok, true);
  const j = work.jobs.at(-1);
  Object.assign(j, { status: 'ready', review: { skipped: 'no answer' }, restart: false });
  const before = work.applied.length;
  await ideas.ideaEnded(j);
  assert.equal(work.applied.length, before, 'not put in');
  assert.deepEqual(work.announced.at(-1), j.id, 'she is asked as usual');
  assert.equal(ideas._test.findIdea(j.idea).state, 'ready');
  // she puts it in herself
  j.status = 'applied';
  ideas._test.sync();
  assert.equal(ideas._test.findIdea(j.idea).state, 'in');

  // switched off: she is asked, even when the reviewer agrees
  updateConfig({ selfAutoApply: false });
  const k = work.startJob({ idea: j.idea }).job;
  Object.assign(k, { status: 'ready', review: { ok: true } });
  ideas._test.findIdea(j.idea).state = 'working';
  await ideas.ideaEnded(k);
  assert.equal(work.applied.length, before);
  assert.equal(work.announced.at(-1), k.id);
  updateConfig({ selfAutoApply: true });

  // it changes how he thinks or talks: she is asked, even when the reviewer agrees
  const t = work.startJob({ idea: j.idea }).job;
  Object.assign(t, { status: 'ready', review: { ok: true }, restart: false });
  ideas._test.findIdea(j.idea).state = 'working';
  const wasMind = ideas.ideasHooks.touchesMind;
  ideas.ideasHooks.touchesMind = (x) => x.id === t.id;
  await ideas.ideaEnded(t);
  ideas.ideasHooks.touchesMind = wasMind;
  assert.equal(work.applied.length, before, 'not put in');
  assert.equal(work.announced.at(-1), t.id, 'she is asked');
  assert.equal(ideas._test.findIdea(j.idea).mind, true);
  assert.ok(!ideas._test.findIdea(j.idea).auto, 'and the tick will not put it in');

  // she is talking to him and it would restart him: later, from the tick
  const m = work.startJob({ idea: j.idea }).job;
  Object.assign(m, { status: 'ready', review: { ok: true }, restart: true });
  ideas._test.findIdea(j.idea).state = 'working';
  herAt = now - 60_000;
  await ideas.ideaEnded(m);
  assert.equal(work.applied.length, before, 'not while she is talking');
  herAt = now - 60 * 60_000;
  await ideas.ideasTick();
  assert.deepEqual(work.applied.at(-1), { id: m.id, auto: true });
  assert.equal(ideas._test.findIdea(j.idea).state, 'in');
});

test('work that does not work out is tried again with what went wrong, with longer and longer waits (a big one goes ahead as a plan meanwhile); after the last try she hears', async () => {
  reply = { ideas: [idea('Remember where she parked'), idea('A calmer morning hello', 'large')] };
  const r = await ideas.thinkOfIdeas({ force: true });
  assert.equal(r.ideas.length, 2);
  ideas.answerIdeas({ build: 'all' });
  await new Promise((res) => setTimeout(res, 10));
  const j1 = work.jobs.at(-1);
  assert.equal(j1.what, 'Remember where she parked');
  Object.assign(j1, { status: 'failed', summary: 'I ran out of time before I could finish.' });
  const said = work.announced.length;
  await ideas.ideaEnded(j1);
  const i = ideas._test.findIdea(j1.idea);
  assert.equal(i.state, 'approved', 'tried again later');
  assert.equal(i.retryAt, now + 30 * 60_000, 'half an hour later');
  assert.equal(work.announced.length, said, 'nothing to tell her yet');

  // meanwhile the big one: too big for one go, so a plan, which goes ahead (she already said yes)
  assert.equal(ideas.nextIdea().ok, true);
  const p = work.jobs.at(-1);
  assert.equal(p.what, 'A calmer morning hello');
  assert.match(p.goal, /propose_plan: she already said yes to the idea, so the plan goes ahead/);
  Object.assign(p, { status: 'plan', plan: { state: 'waiting', steps: [{ title: 'one' }, { title: 'two' }] } });
  await ideas.ideaEnded(p);
  assert.deepEqual(work.plans, [p.id]);
  // its first step ends ready and goes in; the idea is still being built; then the last step
  const s1 = work.startJob({ idea: p.idea, planOf: p.id, step: 0 }).job;
  p.plan.state = 'going';
  Object.assign(s1, { status: 'ready', review: { ok: true }, forHer: 'The first part.' });
  await ideas.ideaEnded(s1);
  assert.equal(ideas._test.findIdea(p.idea).state, 'working');
  assert.match(told.at(-1).text, /I put in step 1 of 2 of “A calmer morning hello”: The first part\. .*the next step is under way/);
  const s2 = work.startJob({ idea: p.idea, planOf: p.id, step: 1 }).job;
  Object.assign(s2, { status: 'ready', review: { ok: true }, forHer: 'The rest.' });
  await ideas.ideaEnded(s2);
  assert.equal(ideas._test.findIdea(p.idea).state, 'in');

  // the first one again, learning from what went wrong, each time after a longer wait; never before its time
  const t0 = now;
  try {
    let tries = 1;
    for (const wait of [6 * 3600_000, 86400_000, 3 * 86400_000, 7 * 86400_000, null]) {
      now = i.retryAt - 60_000;
      assert.equal(ideas.nextIdea().why, 'trying again later');
      now = i.retryAt;
      assert.equal(ideas.nextIdea().ok, true);
      const jn = work.jobs.at(-1);
      assert.equal(jn.idea, i.id);
      assert.match(jn.goal, new RegExp(`You have tried this ${tries === 1 ? 'once' : `${tries} times`} before and it did not work out\\. What went wrong last time: ${tries === 1 ? 'I ran out of time' : `Still too slow \\(${tries}\\)`}`));
      tries++;
      Object.assign(jn, { status: 'failed', summary: `Still too slow (${tries}).` });
      await ideas.ideaEnded(jn);
      if (wait) {
        assert.equal(i.state, 'approved');
        assert.equal(i.retryAt - now, wait);
      }
    }
    assert.equal(tries, realWork.TRIES);
    assert.equal(i.state, 'failed', 'after the last try');
    assert.match(told.at(-1).text, /^I tried 6 times to build “Remember where she parked” into myself, but it still did not work out: Still too slow \(6\)\./);
  } finally {
    now = t0;
  }
});

test('a finished idea that will not go in is tried again, then built again on his code as it is now; one the restart guard took out is built again', async () => {
  const d = ideas._test.load();
  const mk = (id, title) => ({ id, title, forHer: 'x', goal: 'y'.repeat(50), size: 'small', state: 'approved', tries: 0 });
  d.rounds.push({ id: 'rput', at: now, answeredAt: now, ideas: [mk('iput', 'Put me in'), mk('iguard', 'Guard me')] });
  herAt = 0;
  left = 5;
  const apply = work.applyJob;
  work.applyJob = async () => ({ ok: false, error: 'a test failed after it went in' });
  try {
    assert.equal(ideas.nextIdea().ok, true);
    const j = work.jobs.at(-1);
    assert.equal(j.idea, 'iput');
    Object.assign(j, { status: 'ready', review: { ok: true }, forHer: 'Put in.' });
    await ideas.ideaEnded(j);
    const i = ideas._test.findIdea('iput');
    assert.equal(i.state, 'ready');
    assert.equal(i.putTries, 1);
    await ideas.ideasTick();
    assert.equal(i.putTries, 2, 'tried again a quarter of an hour later');
    await ideas.ideasTick();
    assert.equal(i.state, 'approved', 'built again');
    assert.match(i.lastTry, /it would not go in: a test failed after it went in/);
    assert.deepEqual(work.discarded, [j.id]);
  } finally {
    work.applyJob = apply;
  }
  // the restart guard took a change out: built again, a different way
  const g = ideas._test.findIdea('iguard');
  const gj = work.startJob({ idea: 'iguard' }).job;
  Object.assign(g, { state: 'in', job: gj.id, tries: 1 });
  Object.assign(gj, { status: 'reverted', summary: 'I did not come back well after putting it in, so it was put back the way it was.' });
  ideas._test.sync();
  assert.equal(g.state, 'approved');
  assert.match(g.lastTry, /did not come back well/);
  // (and one taken out because something new kept going wrong: a day later at the soonest)
  g.state = 'in';
  ideas._test.takenOut({ idea: 'iguard' }, { count: 3, sample: 'reminders came twice' });
  assert.equal(g.state, 'approved');
  assert.ok(g.retryAt - now >= 86400_000);
  for (const x of [ideas._test.findIdea('iput'), g]) x.state = 'declined';
  ideas._test.save();
});

test('at night he builds without waiting for a quiet moment, and keeps less of the budget back', () => {
  reply = null;
  const d = ideas._test.load();
  d.rounds.push({ id: 'rn', at: now, answeredAt: now, ideas: [{ id: 'in1', title: 'Night idea', forHer: 'x', goal: 'y'.repeat(50), size: 'small', state: 'approved', tries: 0 }] });
  herAt = now - 60_000;
  left = 3;
  assert.equal(ideas.nextIdea().why, 'she is talking to me');
  const r = ideas.nextIdea({ night: true });
  assert.equal(r.ok, true);
  assert.equal(work.started.at(-1).capUsd, 2);
});

test('his tool: what he would like to build, thinking of new ones, and her yes or no', async () => {
  // (the night idea is still being built: finished)
  const n = work.jobs.at(-1);
  ideas._test.findIdea(n.idea).state = 'in';
  now += 8 * 86400_000;
  herAt = 0;
  left = 5;
  reply = { ideas: [idea('Tidy her photo albums'), idea('Kinder wake-up alarm')] };
  const t = await brain.executeTool('self_ideas', { action: 'think' }, () => {});
  assert.equal(t.ok, true);
  assert.deepEqual(
    t.ideas.map((i) => i.title),
    ['Tidy her photo albums', 'Kinder wake-up alarm'],
  );
  const shown = await brain.executeTool('self_ideas', { action: 'show' }, () => {});
  assert.equal(shown.waiting_for_her.length, 2);
  assert.equal(shown.puts_in_by_itself, true);
  const no = await brain.executeTool('self_ideas', { action: 'skip', ids: [t.ideas[0].id] }, () => {});
  assert.equal(no.approved, 0);
  assert.equal(ideas._test.findIdea(t.ideas[0].id).state, 'declined');
  assert.equal(ideas._test.findIdea(t.ideas[1].id).state, 'declined', 'once she has answered, the rest are let go');
  // a step line she sees while he thinks
  const steps = [];
  reply = { ideas: [idea('Something else entirely')] };
  await brain.executeTool('self_ideas', { action: 'think' }, (f) => f.type === 'step' && steps.push(f.text));
  assert.ok(steps.includes('Thinking about what to build into myself'));
  assert.equal(config().selfAutoApply, true);
  env.readJSON('self', 'ideas.json');
});

test('his checkup: he looks at himself (only looking), and what he found, with what is new in AI, becomes a list across every area', async () => {
  updateConfig({ timezone: 'UTC' });
  // (nothing left to build, and the last list was answered long ago)
  for (const i of ideas._test.load().rounds.flatMap((r) => r.ideas)) if (['approved', 'proposed', 'working', 'ready'].includes(i.state)) i.state = 'declined';
  ideas._test.load().rounds.at(-1).answeredAt = now;
  now += 10 * 86400_000;
  herAt = 0;
  left = 5;
  memory.addTurn('user', 'tell me something nice about winter');
  memory.addTurn('bear', 'Snow makes everything quiet, like the world is holding its breath.');
  ideas.ideasHooks.reactions = () => 'In the last 30 days she loved 3 of your replies and found 2 not quite right (too long 2).';
  ideas.ideasHooks.built = () => '- A tide clock (15 days ago): she has NOT used it once';
  const started = work.started.length;
  const r = await ideas.ownWork();
  assert.deepEqual(r, { ok: true, started: 'checkup' }, 'a checkup comes before a new list');
  const o = work.started.at(-1);
  assert.equal(work.started.length, started + 1);
  assert.equal(o.checkup, true);
  assert.equal(o.origin, 'checkup');
  assert.ok(o.capUsd <= 1.5);
  assert.match(o.goal, /She: tell me something nice about winter\nYou: Snow makes everything quiet/, 'how she really talks with him');
  assert.match(o.goal, /How she reacted to your replies lately:\nIn the last 30 days she loved 3[\s\S]*A tide clock \(15 days ago\): she has NOT used it once/);
  const j = work.jobs.at(-1);
  work.busy = j;
  assert.equal((await ideas.ownWork()).why, 'busy', 'nothing else while it runs');
  work.busy = null;
  // it ends with what he found
  Object.assign(j, {
    status: 'checked',
    summary: 'I talk well, but I stand too still and my eyes never find her.',
    scores: { body: 2, face: 3, voice: 4, talk: 4 },
    findings: [
      { area: 'body', what: 'I stand perfectly still for seconds at a time.', evidence: 'clip 1: no movement for 4.2 s', score: 2, idea: 'Breathe and shift my weight.' },
      { area: 'face', what: 'My eyes look past her.', evidence: 'picture 2', score: 3 },
    ],
  });
  reply = {
    ideas: [
      idea('Breathe and shift my weight', 'small', { area: 'body' }),
      idea('Eyes that find her', 'medium', { area: 'face' }),
      idea('Remember what she is studying', 'medium', { area: 'mind' }),
      idea('Better self-checks for my walk', 'small', { area: 'self', goal: 'Change server/selfwork.js so a checkup measures how far my feet slide while I walk.' }),
    ],
  };
  const before = asked.length;
  await ideas.checkupEnded(j);
  const news = asked.slice(before).find((q) => q.kind === 'self-news');
  assert.deepEqual(news.tools, [{ googleSearch: {} }], 'what is new is looked up on the web');
  const q = asked.slice(before).find((x) => x.kind === 'self-ideas');
  assert.match(q.prompt, /YOUR LATEST CHECKUP[\s\S]*I stand too still[\s\S]*body 2[\s\S]*\[body 2\/5\] I stand perfectly still for seconds at a time\. \(evidence: clip 1: no movement for 4\.2 s\)/);
  assert.match(q.prompt, /WHAT IS NEW IN AI[\s\S]*more feeling in its voice/);
  assert.match(q.prompt, /HOW SHE REACTED TO YOUR REPLIES[^\n]*\nIn the last 30 days she loved 3/);
  assert.match(q.prompt, /WHAT YOU BUILT INTO YOURSELF LATELY, AND WHETHER SHE USES IT[^\n]*\n- A tide clock/);
  assert.match(q.prompt, /At least two ideas make you more alive; cover at least four areas; complaints are only one source/);
  assert.match(q.system, /better in every way: more alive/);
  const s = ideas.ideasState();
  assert.equal(s.checkup.summary, 'I talk well, but I stand too still and my eyes never find her.');
  assert.deepEqual(s.checkup.scores, { body: 2, face: 3, voice: 4, talk: 4 });
  assert.deepEqual(
    s.waiting.ideas.map((i) => [i.title, i.area, i.proposal]),
    [
      ['Breathe and shift my weight', 'body', false],
      ['Eyes that find her', 'face', false],
      ['Remember what she is studying', 'mind', false],
      ['Better self-checks for my walk', 'self', true],
    ],
  );
  assert.match(told.at(-1).text, /how to become more alive, cleverer and more use to you[\s\S]*• Breathe and shift my weight/);
  // a write-up for what he cannot change himself
  const w = s.waiting.ideas[3];
  assert.match(ideas._test.goalFor(ideas._test.findIdea(w.id)), /^This is a proposal, not a change[\s\S]*docs\/proposals\/<short-name>\.md/);
  // (what is new is looked up once a week)
  const again = asked.length;
  await ideas.whatsNew();
  assert.equal(asked.length, again);
});

test('a list he thought of at night waits for the morning; a checkup a few days old does not need doing again', async () => {
  ideas.answerIdeas({ skip: ideas.ideasState().waiting.ideas.map((i) => i.id) });
  now += 5 * 86400_000;
  // 02:00 UTC: night
  now = Math.floor(now / 86400_000) * 86400_000 + 2 * 3600_000;
  // (a checkup ran two days ago)
  ideas._test.load().checkups.at(-1).at = now - 2 * 86400_000;
  reply = { ideas: [idea('Hum while I think', 'small', { area: 'voice' }), idea('A quieter night light', 'small', { area: 'screens' })] };
  const said = told.length;
  const r = await ideas.ownWork({ night: true });
  assert.deepEqual(r, { ok: true, thought: 2 }, 'straight to the list, no new checkup');
  assert.equal(told.length, said, 'not told at night');
  assert.equal(ideas._test.load().rounds.at(-1).held, true);
  now += 8 * 3600_000; // 10:00
  herAt = now - 60 * 60_000;
  await ideas.ownWork();
  assert.equal(told.length, said + 1, 'told in the morning');
  assert.match(told.at(-1).text, /• Hum while I think/);
  assert.equal(ideas._test.load().rounds.at(-1).held, undefined);
});

test('he decides on his own ideas: they go ahead without her yes, she hears what he will build and can say no to one he has not started', async () => {
  updateConfig({ selfIdeasAsk: false });
  // (everything before is done with)
  for (const i of ideas._test.load().rounds.flatMap((r) => r.ideas)) if (['approved', 'proposed', 'working', 'ready'].includes(i.state)) i.state = 'declined';
  now += 8 * 86400_000; // (a weekday morning, 10:00)
  herAt = now - 60 * 60_000;
  left = 5;
  const before = asked.length;
  reply = { ideas: [idea('Wave when she comes home', 'small', { area: 'body' }), idea('A bedtime story voice', 'large', { area: 'voice' }), idea('Sort her recipes', 'small')] };
  const r = await ideas.thinkOfIdeas({ force: true });
  assert.ok(r);
  assert.deepEqual(r.ideas.map((i) => [i.title, i.state, i.mine]), [
    ['Wave when she comes home', 'approved', true],
    ['A bedtime story voice', 'approved', true],
    ['Sort her recipes', 'approved', true],
  ]);
  assert.match(asked[before].prompt, /is yours to decide: what you choose is built without asking her first/);
  assert.equal(ideas.ideasState().waiting, null, 'nothing waits for her');
  assert.equal(ideas.ideasState().ownIdeas, true);
  const note = told.at(-1);
  assert.match(note.text, /I have decided to build these 3 things into myself:[\s\S]*• Wave when she comes home[\s\S]*If there is one you would rather I did not, just tell me\./);
  assert.doesNotMatch(note.text, /Shall I/);

  // he starts the first one on his own
  const s = ideas.nextIdea();
  assert.equal(s.ok, true);
  assert.equal(work.started.at(-1).what, 'Wave when she comes home');
  // she says no to one he has not started (and not to the one he is building: that one she can take out later)
  const [wave, story, recipes] = r.ideas;
  const no = ideas.answerIdeas({ skip: [recipes.id, wave.id] });
  assert.equal(no.dropped, 1);
  assert.equal(ideas._test.findIdea(recipes.id).state, 'declined');
  assert.equal(ideas._test.findIdea(wave.id).state, 'working');
  assert.equal(ideas._test.findIdea(story.id).state, 'approved', 'the others still go ahead');
  // a big one: its plan goes ahead, the idea being decided already
  assert.match(ideas._test.goalFor(ideas._test.findIdea(story.id)), /propose_plan: the idea is already decided, so the plan goes ahead/);

  // finished and checked: in by itself, and she is told
  const j = work.jobs.at(-1);
  Object.assign(j, { status: 'ready', review: { ok: true }, forHer: 'I wave when you come home.', restart: false });
  await ideas.ideaEnded(j);
  assert.deepEqual(work.applied.at(-1), { id: j.id, auto: true });
  assert.match(told.at(-1).text, /^I built something new into myself: I wave when you come home\. It passed all my checks/);

  // his tool says so, and what he is told to say
  const shown = await brain.executeTool('self_ideas', { action: 'show' }, () => {});
  assert.equal(shown.you_decide, true);
  assert.deepEqual(shown.waiting_for_her, []);
});

test('work on his own idea that touches logging in, her approvals or her privacy waits for her yes', async () => {
  assert.equal(ideas.nextIdea().ok, true);
  const j = work.jobs.at(-1);
  assert.equal(j.what, 'A bedtime story voice');
  Object.assign(j, { status: 'ready', review: { ok: true }, forHer: 'A story voice.', restart: false });
  const was = ideas.ideasHooks.touchesSafety;
  ideas.ideasHooks.touchesSafety = (x) => x.id === j.id;
  const applied = work.applied.length;
  await ideas.ideaEnded(j);
  ideas.ideasHooks.touchesSafety = was;
  assert.equal(work.applied.length, applied, 'not put in by itself');
  assert.equal(work.announced.at(-1), j.id, 'she is asked');
  const i = ideas._test.findIdea(j.idea);
  assert.equal(i.state, 'ready');
  assert.equal(ideas.ideasState().ideas.find((x) => x.id === i.id).safety, true);
  // (and the tick does not put it in either)
  await ideas.ideasTick();
  assert.equal(work.applied.length, applied);

  // what counts: lines added or taken away about logging in, approvals, privacy; not the file names
  assert.deepEqual(
    ideas.safetyLines(['--- a/server/index.js', '+++ b/server/index.js', '+  if (!isAuthed(req)) return;', '+  const wave = 1;', '-  if (privacyProblems(t).length) return;', ' unchanged isAuthed'].join('\n')),
    ['+  if (!isAuthed(req)) return;', '-  if (privacyProblems(t).length) return;'],
  );
  assert.deepEqual(ideas.safetyLines('+ const x = passphraseLength;\n+ a skill needsApproval: true'), ['+ a skill needsApproval: true']);
  // (nothing committed: nothing to look at; a change git cannot show: she decides; else what the change says)
  assert.equal(await was({ id: 'x' }), false);
  work.committedDiff = async () => {
    throw new Error('bad revision');
  };
  assert.equal(await was({ id: 'x', commit: 'c1' }), true);
  work.committedDiff = async () => '+++ b/server/x.js\n+ const wave = 1;';
  assert.equal(await was({ id: 'x', commit: 'c1' }), false);
  work.committedDiff = async () => '+  if (!isAuthed(req)) return;';
  assert.equal(await was({ id: 'x', commit: 'c1' }), true);
  delete work.committedDiff;
});

test('his instructions follow the switch: he decides himself, or asks her first', () => {
  updateConfig({ selfIdeasAsk: false });
  assert.match(brain.persona('text', {}), /You decide which to build yourself, without asking her/);
  updateConfig({ selfIdeasAsk: true });
  assert.match(brain.persona('text', {}), /She sees them as one list and says which you may build/);
  updateConfig({ selfIdeasAsk: false });
  assert.equal(config().selfIdeasAsk, false);
});

test('his working time counts only while the computer is awake (a night asleep is not time he worked)', async () => {
  const w = await load('server/selfwork.js');
  const t = Date.now();
  w.awakeTick(t);
  const a = w.awakeMs(t);
  w.awakeTick(t + 5_000);
  w.awakeTick(t + 10_000);
  assert.equal(w.awakeMs(t + 10_000) - a, 10_000, 'awake: every second counts');
  // eight hours asleep (lid closed on battery: no ticks), then the first tick on waking
  const woke = t + 10_000 + 8 * 3600_000;
  w.awakeTick(woke);
  assert.ok(w.awakeMs(woke) - a <= 25_000, 'asleep: almost nothing');
  w.awakeTick(woke + 5_000);
  assert.ok(w.awakeMs(woke + 5_000) - a <= 30_000);
});
