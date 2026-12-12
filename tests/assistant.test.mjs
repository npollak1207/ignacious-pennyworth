// His assistant side: tasks (work at a time, and watches), the errand runner they use, the morning briefing,
// his modes, quiz cards on a spaced schedule, projects, and the canvas they write in together. Every model call
// and network call is faked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';

const env = isolate('assistant', { config: { ...QUIET_CONFIG, timezone: 'America/Chicago', budget: { dailyUsd: 5, perBuildUsd: 0.05 } } });
const tasks = await load('server/tasks.js');
const errand = await load('server/errand.js');
const briefing = await load('server/briefing.js');
const modes = await load('server/modes.js');
const study = await load('server/study.js');
const projects = await load('server/projects.js');
const chats = await load('server/chats.js');
const memory = await load('server/memory.js');
const canvas = await load('server/canvas.js');
const media = await load('server/media.js');
const moments = await load('server/moments.js');
const brain = await load('server/brain.js');
const { _reset } = chats;

const HOUR = 3600_000;
const at = (iso) => Date.parse(iso);

// ---------- tasks ----------
test('a task is planned from her local time and repeats daily, on weekdays, weekly and monthly', () => {
  tasks.taskHooks.now = () => at('2026-03-06T15:00:00Z'); // Friday 09:00 in Chicago (before the clocks change)
  const daily = tasks.addTask({ title: 'Weather', what: 'the weather and my day', when: '2026-03-07T07:00', repeat: 'daily' });
  assert.ok(daily.ok);
  assert.equal(daily.task.next, '2026-03-07T13:00:00.000Z'); // 07:00 CST
  const t = tasks._test.load().tasks.find((x) => x.id === daily.task.id);
  // Across the clocks going forward (8 March): still 07:00 on her clock (now CDT, 12:00 UTC)
  assert.equal(tasks.nextRun(t, at('2026-03-08T11:00:00Z')), '2026-03-08T12:00:00.000Z');
  assert.equal(tasks.nextRun(t, at('2026-03-08T12:30:00Z')), '2026-03-09T12:00:00.000Z');

  const wd = tasks.addTask({ what: 'check the trains', when: '2026-03-07T08:00', repeat: 'weekdays' }); // a Saturday start
  assert.equal(new Date(wd.task.next).toISOString(), '2026-03-09T13:00:00.000Z', 'a Saturday start moves to Monday (08:00 CDT)');
  const wt = tasks._test.load().tasks.find((x) => x.id === wd.task.id);
  assert.equal(tasks.nextRun(wt, at('2026-03-13T14:00:00Z')), '2026-03-16T13:00:00.000Z', 'Friday is followed by Monday');

  const mo = tasks.addTask({ what: 'pay the rent reminder with the balance', when: '2026-01-31T09:00', repeat: 'monthly' });
  const mt = tasks._test.load().tasks.find((x) => x.id === mo.task.id);
  assert.match(mo.task.schedule, /monthly on the 31st at 09:00/);
  assert.equal(new Date(mt.next).toISOString().slice(0, 10), '2026-03-31', 'a start in the past moves on to the next 31st');
  assert.equal(new Date(tasks.nextRun(mt, at('2026-04-01T00:00:00Z'))).toISOString().slice(0, 10), '2026-04-30', 'April has no 31st: the last day');

  assert.equal(tasks.addTask({ what: 'x', when: 'tomorrow' }).ok, false);
  assert.equal(tasks.addTask({ what: 'x', when: '2026-03-01T09:00' }).ok, false, 'a one-off in the past is refused');
  assert.equal(tasks.addTask({ what: '', when: '2026-03-09T09:00' }).ok, false);
  const w = tasks.addTask({ what: 'check REI for the boots', watch: 'they cost less than $80', when: '2026-03-07T10:00' });
  assert.equal(w.task.repeat, 'daily', 'a watch is checked every day');
  for (const x of tasks.listTasks()) tasks.changeTask({ id: x.id, action: 'delete' });
  assert.equal(tasks.activeTasks().length, 0);
});

test('a due task does the work, lands as a card with a notification, and plans its next run', async () => {
  tasks.taskHooks.now = () => at('2026-03-10T13:00:30Z');
  const seen = [];
  tasks.taskHooks.run = async (o) => {
    seen.push(o);
    return { met: null, summary: 'Sunny and 18 degrees; you have lunch with Priya at 1.', title: 'Your Tuesday', markdown: '# Your Tuesday\n\nSunny [1].', sources: [{ title: 'Weather', url: 'https://weather.example/today' }], usd: 0.01 };
  };
  const r = tasks.addTask({ title: 'Morning', what: 'the weather and my day', when: '2026-03-10T08:00', repeat: 'daily' });
  await tasks.tickTasks();
  assert.equal(seen.length, 1);
  assert.equal(seen[0].goal, 'the weather and my day');
  const card = media.recentMedia?.(5)?.find((m) => m.kind === 'report') || memory.history().map((t) => media.getMedia(t.media)).find((m) => m?.kind === 'report');
  assert.ok(card, 'the result is in the conversation');
  assert.equal(card.card.kicker, 'Task');
  assert.equal(card.card.taskId, r.task.id);
  const note = moments.inbox().at(-1);
  assert.equal(note.kind, 'task');
  assert.match(note.text, /Morning: Sunny/);
  assert.deepEqual(note.action, { type: 'open_media', id: card.id });
  const after = tasks.listTasks().find((t) => t.id === r.task.id);
  assert.equal(after.next, '2026-03-11T13:00:00.000Z');
  assert.equal(after.runs, 1);
  assert.match(after.lastSummary, /Sunny/);
  // not again in the same minute
  await tasks.tickTasks();
  assert.equal(seen.length, 1);
  tasks.changeTask({ id: r.task.id, action: 'delete' });
});

test('a watch stays quiet until it comes true, then tells her once and stops', async () => {
  let met = false;
  tasks.taskHooks.run = async () => ({ met, summary: met ? 'They are $74 at REI today.' : 'Still $95.', title: 'Boots', markdown: 'x', sources: [], usd: 0 });
  tasks.taskHooks.now = () => at('2026-03-10T15:00:30Z');
  const w = tasks.addTask({ title: 'Boots under $80', what: 'check the boots at REI', watch: 'under $80', when: '2026-03-10T10:00' });
  const before = moments.inbox().length;
  await tasks.tickTasks();
  assert.equal(moments.inbox().length, before, 'not yet: nothing said');
  assert.equal(tasks.listTasks().find((t) => t.id === w.task.id).status, 'active');
  met = true;
  tasks.taskHooks.now = () => at('2026-03-11T15:00:30Z');
  await tasks.tickTasks();
  const t = tasks.listTasks().find((x) => x.id === w.task.id);
  assert.equal(t.status, 'done');
  assert.match(moments.inbox().at(-1).text, /Good news about Boots under \$80: They are \$74/);
});

test('a repeating task missed while the computer slept waits for next time; a one-off still runs', async () => {
  let runs = 0;
  tasks.taskHooks.run = async () => (runs++, { met: null, summary: 'ok', title: 't', markdown: 'x', sources: [], usd: 0 });
  tasks.taskHooks.now = () => at('2026-03-12T13:00:00Z');
  const daily = tasks.addTask({ what: 'daily thing', when: '2026-03-12T08:00', repeat: 'daily' });
  const once = tasks.addTask({ what: 'one thing', when: '2026-03-12T08:05' });
  tasks.taskHooks.now = () => at('2026-03-12T19:00:00Z'); // six hours later
  await tasks.tickTasks();
  assert.equal(runs, 1, 'only the one-off ran');
  assert.equal(tasks.listTasks().find((t) => t.id === daily.task.id).next, '2026-03-13T13:00:00.000Z');
  assert.equal(tasks.listTasks().find((t) => t.id === once.task.id).status, 'done');
  tasks.changeTask({ id: daily.task.id, action: 'delete' });
});

test('her tasks are in his persona, and the task tools work', () => {
  tasks.taskHooks.now = () => at('2026-03-12T13:00:00Z');
  const r = tasks.runTaskTool('add_task', { title: 'Weekend ideas', what: 'find something fun this weekend', when: '2026-03-13T09:00', repeat: 'weekly' });
  assert.ok(r.ok);
  assert.match(r.note, /every Friday at 09:00/);
  assert.match(tasks.tasksLine(), /Weekend ideas: every Friday at 09:00/);
  assert.equal(tasks.runTaskTool('change_task', { id: r.task.id, action: 'pause' }).task.status, 'paused');
  assert.equal(tasks.runTaskTool('change_task', { id: 'nope', action: 'pause' }).ok, false);
  assert.ok(brain.tools('text')[0].functionDeclarations.some((d) => d.name === 'add_task'));
  tasks.changeTask({ id: r.task.id, action: 'delete' });
});

// ---------- the errand runner ----------
test('the errand runner uses tools, then reads the result in its fixed shape', async () => {
  let calls = 0;
  errand.errandHooks.generate = async (req) => {
    calls++;
    if (calls === 1) {
      assert.ok(req.config.tools[0].functionDeclarations.some((d) => d.name === 'calendar'));
      assert.ok(!req.config.tools[0].functionDeclarations.some((d) => d.name === 'check_email'), 'no email tools without Gmail');
      return { candidates: [{ content: { parts: [{ functionCall: { name: 'calendar', args: { day: 'today' } } }] } }], usageMetadata: {} };
    }
    assert.ok(req.contents.at(-1).parts[0].functionResponse, 'the tool answer goes back');
    return { candidates: [{ content: { parts: [{ text: 'MET: yes\nSUMMARY: The museum is open until 5.\nTITLE: Museum hours\n\n# Museum hours\n\nOpen 10 to 5 [1].' }] } }], usageMetadata: {} };
  };
  const r = await errand.runErrand({ goal: 'is the museum open', watch: 'open today' });
  assert.equal(r.met, true);
  assert.equal(r.title, 'Museum hours');
  assert.equal(r.summary, 'The museum is open until 5.');
  assert.match(r.markdown, /Open 10 to 5/);
  assert.equal(errand.parseResult('Just words here.', {}).summary, 'Just words here.');
  assert.equal(errand.parseResult('MET: no\nSUMMARY: Not yet.', { watch: true }).met, false);
});

// ---------- the briefing ----------
test('the morning briefing gathers her day, a forecast, news and follow-ups into cards', async () => {
  // (reminders are only planned in the future, so this one runs on the real clock)
  const now = Date.now();
  briefing.briefingHooks.now = () => now;
  const soon = new Date(now + 5 * 60_000);
  const local = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(soon).map((p) => [p.type, p.value]));
  const sameDay = new Date(now).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }) === soon.toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  briefing.briefingHooks.generate = async (req) => {
    assert.ok(req.config.tools[0].googleSearch);
    return {
      candidates: [{ content: { parts: [{ text: 'GREETING: Morning, Sam, the kettle is on.\nFORECAST: Mild and bright, 64 high; no rain.\nNEWS: Kew orchids return | The orchid festival opens on Saturday.\nNEWS: bad line without a bar\nASK: How did the dentist go?' }] } }],
      usageMetadata: {},
    };
  };
  assert.ok(moments.scheduleMoment({ when: `${local.year}-${local.month}-${local.day}T${local.hour}:${local.minute}`, text: 'Call Mum' }).ok);
  const b = await briefing.makeBriefing();
  assert.equal(b.greeting, 'Morning, Sam, the kettle is on.');
  const kinds = b.cards.map((c) => c.kind);
  assert.deepEqual(kinds, ['weather', 'day', 'news', 'ask']);
  if (sameDay) assert.match(b.cards[1].items[0].text, /Call Mum/);
  assert.equal(b.cards[2].items.length, 1, 'a news line without a headline and story is dropped');
  assert.equal(briefing.briefingToday().seen, false);
  assert.match(briefing.briefingNote(), /briefing is ready/);
  briefing.markBriefingSeen();
  assert.equal(briefing.briefingToday().seen, true);
  const fx = [];
  const r = await briefing.runBriefingTool('morning_briefing', {}, (e) => fx.push(e));
  assert.ok(r.ok);
  assert.deepEqual(fx, [{ type: 'briefing' }]);
});

// ---------- modes ----------
test('a mode changes his persona for a while and ends after three quiet hours', () => {
  modes.modeHooks.now = () => at('2026-03-12T12:00:00Z');
  const fx = [];
  assert.equal(modes.runModeTool('set_mode', { mode: 'roast' }, (e) => fx.push(e)).ok, true);
  assert.deepEqual(fx[0], { type: 'mode', mode: 'roast', name: 'Roast me' });
  assert.match(modes.modeLine(), /Never about her body/);
  assert.match(brain.personaParts('text', {}).dynamic, /Mode right now: Roast me/);
  modes.modeHooks.now = () => at('2026-03-12T14:30:00Z');
  modes.touchMode();
  modes.modeHooks.now = () => at('2026-03-12T17:00:00Z');
  assert.equal(modes.currentMode()?.mode, 'roast', 'kept going by her messages');
  modes.modeHooks.now = () => at('2026-03-12T21:00:00Z');
  assert.equal(modes.currentMode(), null, 'three quiet hours end it');
  assert.equal(modes.setMode({ mode: 'pirate' }).ok, false);
  modes.setMode({ mode: 'debate', topic: 'cats are better than dogs' });
  assert.match(modes.modeLine(), /Topic: cats are better than dogs/);
  modes.setMode({ mode: 'normal' });
  assert.equal(modes.currentMode(), null);
});

// ---------- quiz cards ----------
test('quiz cards come back sooner when missed and later when known', async () => {
  let t = at('2026-03-12T12:00:00Z');
  study.studyHooks.now = () => t;
  study.studyHooks.write = async ({ prompt }) => {
    assert.match(prompt, /Spanish food/);
    return JSON.stringify({ cards: [{ q: 'apple?', a: 'manzana' }, { q: 'bread?', a: 'pan' }, { q: '', a: 'skip me' }] });
  };
  const r = await study.runStudyTool('make_quiz', { topic: 'Spanish food', count: 3 });
  assert.equal(r.made, 2);
  assert.equal(study.dueCount(), 2);
  const q = await study.runStudyTool('quiz', { deck: 'spanish food' });
  const first = q.cards[0];
  assert.ok(first.question && first.answer);
  study.markAnswer({ id: first.id, right: true });
  assert.equal(study.dueCount(), 1);
  const second = study.nextCards({})[0];
  study.markAnswer({ id: second.id, right: false });
  t += 11 * 60_000;
  assert.equal(study.dueCount(), 1, 'a missed card is back in ten minutes');
  t += 86400_000;
  assert.equal(study.dueCount(), 2, 'a known card is back the next day');
  const d = study.decks()[0];
  assert.equal(d.deck, 'Spanish food');
  assert.equal(study.deleteDeck('Spanish food').removed, 2);
});

// ---------- projects ----------
test('a project gathers its chats, files and notes, and is in his context while open', () => {
  _reset();
  const made = projects.createProject({ name: 'Our wedding', instructions: 'Budget $12,000; we like outdoorsy things.' });
  assert.ok(made.ok);
  assert.equal(projects.createProject({ name: 'our wedding' }).ok, false, 'no two with one name');
  projects.openProject(made.project.id);
  memory.addTurn('user', 'Can you help me pick a venue?', { via: 'text' });
  memory.addTurn('bear', 'Of course!', { via: 'text' });
  projects.addToProject('file', 'm_missing');
  const n = projects.runProjectTool('project_note', { text: 'The date is 12 September.' });
  assert.ok(n.ok);
  const line = projects.projectLine();
  assert.match(line, /Project open right now: Our wedding/);
  assert.match(line, /Budget \$12,000/);
  assert.match(line, /1\. The date is 12 September/);
  assert.match(brain.personaParts('text', {}).dynamic, /Project open right now/);
  // leaving closes the chat into the project
  const fx = [];
  projects.runProjectTool('switch_project', { name: 'none' }, (e) => fx.push(e));
  assert.equal(projects.activeProjectId(), null);
  const listed = chats.listChats().chats[0];
  assert.equal(listed.project, made.project.id);
  assert.equal(projects.getProject(made.project.id).chats.length, 1);
  assert.deepEqual(fx, [{ type: 'projects' }]);
  // switching by name, and making one when asked
  assert.equal(projects.runProjectTool('switch_project', { name: 'Garden' }).ok, false);
  const g = projects.runProjectTool('switch_project', { name: 'Garden', create: true, instructions: 'veg only' });
  assert.ok(g.ok);
  assert.equal(projects.activeProject().name, 'Garden');
  assert.equal(projects.runProjectTool('project_note', { action: 'remove', n: 4 }).ok, false);
  projects.openProject(null);
  assert.ok(projects.deleteProject(projects.listProjects().projects.find((p) => p.name === 'Garden').id).ok);
});

// ---------- the canvas ----------
test('the canvas changes only the part she selected, keeps versions, and undoes', async () => {
  const c = canvas.createCanvas({ title: 'Toast', text: 'Thank you all for coming.\nThe food was lovely.\nGoodnight!' });
  const s = c.text.indexOf('The food');
  const e = s + 'The food was lovely.'.length;
  canvas.canvasHooks.write = async ({ prompt }) => {
    assert.match(prompt, /Rewrite ONLY this part/);
    assert.match(prompt, /The food was lovely\./);
    return '```\nThe food was out of this world.\n```';
  };
  const r = await canvas.reviseCanvas(c.id, { instruction: 'warmer', start: s, end: e });
  assert.ok(r.ok);
  assert.equal(r.canvas.text, 'Thank you all for coming.\nThe food was out of this world.\nGoodnight!');
  assert.deepEqual(r.changed, { start: s, end: s + 'The food was out of this world.'.length });
  // her own typing, in quick saves, is one version
  canvas.canvasHooks.now = () => at('2026-03-12T12:00:00Z');
  canvas.saveCanvasText(c.id, `${r.canvas.text}\nP.S.`);
  canvas.canvasHooks.now = () => at('2026-03-12T12:00:30Z');
  canvas.saveCanvasText(c.id, `${r.canvas.text}\nP.S. Cake.`);
  assert.equal(canvas.getCanvas(c.id).versions.length, 2);
  assert.equal(canvas.undoCanvas(c.id).text, r.canvas.text);
  assert.equal(canvas.undoCanvas(c.id).text, c.text);
  // what she has selected on her screen goes with "make this bit funnier" in the chat
  canvas.noteFocus(c.id, { start: 0, end: 9 });
  assert.match(canvas.canvasLine(), /She has selected this part: "Thank you"/);
  canvas.canvasHooks.write = async () => 'Cheers';
  const fx = [];
  const t = await canvas.runCanvasTool('edit_canvas', { id: c.id, instruction: 'funnier' }, (x) => fx.push(x), { sel: canvas.selectionFor });
  assert.ok(t.ok);
  assert.equal(canvas.getCanvas(c.id).text.startsWith('Cheers all for coming.'), true);
  assert.equal(fx[0].type, 'canvas');
  canvas.noteFocus(c.id, { open: false });
  assert.equal(canvas.canvasLine(), '');
  const o = await canvas.runCanvasTool('open_canvas', { title: 'Letter', text: 'Dear Gran,' }, (x) => fx.push(x), { project: () => null });
  assert.ok(o.ok);
  assert.equal(fx.at(-1).canvas.title, 'Letter');
  assert.equal((await canvas.runCanvasTool('open_canvas', { title: 'Empty' })).ok, false);
  assert.ok(canvas.deleteCanvas(o.id));
});

test('every new tool is offered to him, with a step line', async () => {
  const names = new Set(brain.tools('text')[0].functionDeclarations.map((d) => d.name));
  for (const n of ['add_task', 'list_tasks', 'change_task', 'morning_briefing', 'analyse_data', 'open_canvas', 'edit_canvas', 'switch_project', 'set_mode', 'make_quiz', 'quiz', 'mark_answer']) assert.ok(names.has(n), n);
  assert.ok(!names.has('project_note'), 'notes only while a project is open');
  assert.ok(!names.has('search_drive'), 'Drive only when connected');
  const { stepText } = await load('server/steps.js');
  assert.match(stepText('add_task', { title: 'Weather' }), /Setting up your task: Weather/);
  assert.match(stepText('do_on_web', { goal: 'compare hoovers' }), /Opening my browser/);
  assert.equal(stepText('mark_answer', {}), '');
  env.cleanup;
});
