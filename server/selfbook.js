// What he keeps between pieces of work on himself (selfwork.js), so each one starts smarter than the last:
//   the notebook  short things he learned ("the walk is driven by walker.phase in walk.js; set w.choose to send
//                 him somewhere"), written when a piece of work ends, de-duplicated, and the ones that fit the
//                 next goal handed to him at its start
//   the toolkit   measuring tools he can run again instead of writing them afresh: page tools run in his test
//                 copy's page (try_in_browser), node tools in his sandbox (run_node). A few come with him (the
//                 measurements used to fix his walk); he saves his own.
// Both live in data/self (never in the repo): they are his experience, not his code.
import { dataPath, readJSON, writeJSON, clip } from './util.js';
import { tokens, similarity } from './lessons.js';

const NOTES = () => dataPath('self', 'notebook.json');
const TOOLS = () => dataPath('self', 'toolkit.json');
const SAME = 0.6;

// ---------- the notebook ----------
export const notes = () => readJSON(NOTES(), []);
export function addNotes(texts, { job } = {}) {
  const list = notes();
  let added = 0;
  for (const raw of (Array.isArray(texts) ? texts : []).slice(0, 6)) {
    const text = clip(String(raw || '').replace(/\s+/g, ' ').trim(), 300);
    if (text.length < 12) continue;
    const same = list.find((n) => similarity(n.text, text) >= SAME);
    if (same) {
      same.count++;
      same.at = new Date().toISOString();
      if (text.length > same.text.length && text.length < 300) same.text = text;
      continue;
    }
    list.push({ id: `n${Date.now().toString(36)}${added}`, text, count: 1, at: new Date().toISOString(), job });
    added++;
  }
  // At most 150: the least confirmed and oldest go first.
  list.sort((a, b) => b.count - a.count || Date.parse(b.at) - Date.parse(a.at));
  writeJSON(NOTES(), list.slice(0, 150));
  return { added };
}
// What he starts out knowing about his own code: the things that cost time the first time round. Each one goes
// into his notebook once (data/self/notebook-seeds.json remembers which), so one he crosses out stays out.
const SEED_NOTES = [
  ['tests', 'Run the tests with: node --test tests/*.test.mjs (or one file: node --test tests/x.test.mjs). There is no npm test. Never import server/index.js in a test or a script: it starts the real server and listens on port 8787.'],
  ['isolate', 'A test file calls isolate() from tests/helpers/env.mjs before importing any server module, then loads server code with load(): it gets an empty data folder of its own and no network. QUIET_CONFIG there has a $0 budget, so anything that pays for a model refuses unless the test sets a budget.'],
  ['servers', 'A test that starts a small http server must close it with server.closeAllConnections() before server.close(), or keep-alive connections keep the test process running until it times out.'],
  ['minimal', 'The fast model refuses thinking level MINIMAL; use LOW for quick calls (server/workshop-ai.js steps up a level when a model refuses one, but that costs a failed call first).'],
  ['shell', 'public/ is served from disk with no build step, so a change there shows on reload; a change in server/ only takes effect after a restart. When you change files the app shell caches (public/index.html, css, js), bump CACHE in public/sw.js so her phone gets the new ones.'],
  ['timezone', 'Times shown to her use her timezone from config().timezone (the app has it as state.timezone), never the computer or phone default: they can differ.'],
  ['log', 'Your log is logs/bear.log with times in UTC. Problems with the network, Google’s daily limits (429, quota, resting) or her passphrase are not fixable in your code: say so and give up instead of changing code.'],
  ['proof', 'For a fix, write the test that shows the problem first and watch it fail, then fix it: a test that also passes without the fix proves nothing and is sent back.'],
];
const SEEDED = () => dataPath('self', 'notebook-seeds.json');
export function seedNotes() {
  const done = new Set(readJSON(SEEDED(), []));
  const todo = SEED_NOTES.filter(([id]) => !done.has(id));
  if (!todo.length) return { added: 0 };
  const list = notes();
  let added = 0;
  // (one time for all of them, so they keep their order: notes are sorted by when they came)
  const at = new Date().toISOString();
  for (const [id, text] of todo) {
    done.add(id);
    if (list.some((n) => similarity(n.text, text) >= SAME)) continue;
    list.push({ id: `n-seed-${id}`, text, count: 2, at, seed: true });
    added++;
  }
  list.sort((a, b) => b.count - a.count || Date.parse(b.at) - Date.parse(a.at));
  writeJSON(NOTES(), list.slice(0, 150));
  writeJSON(SEEDED(), [...done]);
  return { added };
}
export function removeNote(id) {
  writeJSON(
    NOTES(),
    notes().filter((n) => n.id !== id),
  );
  return { ok: true };
}
// The notes that fit a goal, and the ones confirmed most often (they are about his code in general).
export function relevantNotes(goal, limit = 12) {
  const list = notes();
  if (!list.length) return [];
  const g = new Set(tokens(goal));
  const scored = list.map((n) => {
    const t = tokens(n.text);
    const hit = t.filter((w) => g.has(w)).length;
    return { n, s: hit / Math.sqrt(t.length || 1) + Math.log2(1 + n.count) * 0.15 };
  });
  scored.sort((a, b) => b.s - a.s);
  return scored.slice(0, limit).map((x) => x.n);
}

// ---------- the toolkit ----------
// The ones he starts with: how his walk was measured and checked, and how to see this screen in every state.
const SEEDS = [
  {
    name: 'walk-to',
    kind: 'page',
    description: 'Puts an armchair and a target piece in his room and sends him walking to the target (args.target: globe, armchair, easel, ...). Returns once he is walking; take pictures after it (shots, every_ms) to see his walk.',
    code: `const W = app.world;
const target = args.target || 'globe';
W.room.setDecor({ pieces: ['armchair', target] }, { instant: true });
await new Promise((r) => setTimeout(r, 1000));
const w = W.bear3d.walker;
const spot = W.room.decor.useSpots([]).find((x) => x.id === target);
if (!spot) return { error: 'no such piece: ' + target, pieces: W.room.decor.useSpots([]).map((x) => x.id) };
w.choose = () => spot;
w.next = 0;
W.bear3d.lastInteract = -1e9;
W.bear3d.pastimes.next = 1e9;
const t0 = performance.now();
while (w.phase !== 'walk' && performance.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 50));
return { walking: w.phase === 'walk', to: target };`,
  },
  {
    name: 'feet-on-floor',
    kind: 'page',
    description:
      'Walks him to the globe and follows the lowest point of each foot every frame (the real skinned mesh): how far a planted foot slides along and sideways as a share of the distance he covered (0 is perfect), how high planted feet sit (mm, should be about 0) and how high a swinging foot clears the floor (mm). The numbers used to fix his walk: planted feet within about a millimetre, slide under 15%.',
    code: `const { THREE } = await import('/js/world/stage.js');
const W = app.world;
W.room.setDecor({ pieces: ['armchair', 'globe'] }, { instant: true });
await new Promise((r) => setTimeout(r, 1000));
const w = W.bear3d.walker;
const spot = W.room.decor.useSpots([]).find((x) => x.id === 'globe');
w.choose = () => spot; w.next = 0; W.bear3d.lastInteract = -1e9; W.bear3d.pastimes.next = 1e9;
const m = W.bear3d.furBase;
const bones = m.skeleton.bones;
const pos = m.geometry.attributes.position, si = m.geometry.attributes.skinIndex;
const idx = (n) => bones.findIndex((b) => b.name === n);
const legs = { L: [], R: [] };
for (let i = 0; i < pos.count; i++) {
  const k = si.getX(i);
  if (k === idx('ftL') || k === idx('legL')) legs.L.push(i);
  if (k === idx('ftR') || k === idx('legR')) legs.R.push(i);
}
const rec = [];
const v = new THREE.Vector3();
const t0 = performance.now();
await new Promise((done) => {
  const tick = () => {
    if (w.phase === 'walk') {
      m.updateMatrixWorld(true);
      m.skeleton.update();
      const f = {};
      for (const side of ['L', 'R']) {
        let lo = null;
        for (const i of legs[side]) {
          v.fromBufferAttribute(pos, i); m.applyBoneTransform(i, v); v.applyMatrix4(m.matrixWorld);
          if (!lo || v.y < lo[1]) lo = [v.x, v.y, v.z];
        }
        f['ft' + side] = lo;
      }
      rec.push({ gait: w.gait, cyc: w.cyc, body: [w.pos.x, w.pos.z], ...f });
    }
    if (w.phase === 'stay' || performance.now() - t0 > 25000) return done();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});
const walk = rec.filter((r) => r.gait > 0.8);
const c2 = (k, x) => (k === 'ftL' ? x : (x + 0.5) % 1);
const q = (a, f) => (a.length ? +(a.slice().sort((x, y) => x - y)[Math.floor(f * (a.length - 1))] * 1000).toFixed(1) : null);
const out = { frames: walk.length };
for (const k of ['ftL', 'ftR']) {
  let along = 0, side = 0, bodyOn = 0;
  const downY = [], swingY = [];
  for (let i = 1; i < walk.length; i++) {
    const c = c2(k, walk[i].cyc), cp = c2(k, walk[i - 1].cyc);
    if (c > 0.04 && c < 0.56 && cp > 0.04 && cp < 0.56) {
      const bx = walk[i].body[0] - walk[i - 1].body[0], bz = walk[i].body[1] - walk[i - 1].body[1];
      const bl = Math.hypot(bx, bz) || 1e-9;
      const dx = walk[i][k][0] - walk[i - 1][k][0], dz = walk[i][k][2] - walk[i - 1][k][2];
      along += (dx * bx + dz * bz) / bl; side += Math.abs((dx * -bz + dz * bx) / bl); bodyOn += bl;
      downY.push(walk[i][k][1]);
    }
    if (c > 0.7 && c < 0.86) swingY.push(walk[i][k][1]);
  }
  out[k] = { slideAlong: +(along / (bodyOn || 1)).toFixed(3), slideSide: +(side / (bodyOn || 1)).toFixed(3), plantedHeight_mm: [q(downY, 0), q(downY, 0.5), q(downY, 1)], swingClearance_mm: q(swingY, 0) };
}
return out;`,
  },
  {
    name: 'self-sheet-states',
    kind: 'page',
    description: 'Opens the "Working on himself" sheet filled with made-up work in every state (working on a change she asked for, a change being tried for a day, a plan in steps waiting for her yes, a step of a plan she said yes to, ready with a second look, a change she asked for that did not work out, done at night, put in and watched, a week-later verdict, did not work out, noticed in the log, in chats, on calls and in what she kept asking for, the night switch, the notebook), for looking at it.',
    code: `const sw = app.selfWork;
await sw.open();
const now = Date.now();
sw.jobs = [
  { id: 'wdemo1', goal: 'Walk more smoothly when I turn', status: 'working', started: now - 4e5, usd: 0.31, revisions: [{ note: 'Almost: a little less bounce', at: now - 3e5 }], feed: [{ t: now, kind: 'read', text: 'public/js/world/bear/walk.js' }, { t: now, kind: 'look', text: 'before: walking, side view' }, { t: now, kind: 'call', text: 'a quick hello' }], shots: [] },
  { id: 'wdemo2', goal: 'Say long stories smoothly', title: 'Fewer joins in long stories', status: 'ready', origin: 'night', forHer: 'Long stories now come in fewer, bigger pieces, so there are fewer little gaps.', review: { ok: true, note: 'It does what was asked: long stories are split into fewer pieces, and nothing else changes.' }, checks: ['A 2,341-character story: 4 pieces instead of 6', '411 tests pass', 'Conversation checks (6 made-up messages, judged without knowing which is which): better in 2, the same in 4, worse in 0'], sounds: [{ n: 1, label: 'a test call: how are you?', call: true }], recordings: [1], pictures: [], stat: '2 files changed, 9 insertions(+), 3 deletions(-)', started: now - 3e6, ended: now - 2e6 },
  { id: 'wdemo6', goal: 'Smaller hello', title: 'A shorter hello', status: 'ready', forHer: 'My hello is one short line now.', revisions: [{ note: 'Can it rhyme?', at: now - 9e5 }], revisionFailed: 'A rhyme every time sounded silly, so I left it as it was.', checks: ['411 tests pass'], pictures: [], started: now - 5e6, ended: now - 8e5 },
  { id: 'wdemo7', goal: 'Fewer do-overs', title: 'Answer what she asked', status: 'applied', noticedKey: 'chat:redo:demo', impact: { done: true, verdict: 'helped', text: 'you asked me to try again or changed what you wrote 5 times in the week before, 1 in the week since' }, watch: { until: now - 5e8, done: 'fine' }, started: now - 7e8, ended: now - 6.9e8 },
  { id: 'wdemo8', goal: 'Hear me better on calls', title: 'Clearer start of each answer', status: 'applied', forHer: 'The first word of each answer on a call is no longer clipped.', trial: { from: now - 5e7, until: now + 3.6e7 }, watch: { until: now + 3.6e7 }, started: now - 6e7, ended: now - 5.1e7 },
  { id: 'wdemo9', goal: 'Keep a shopping list we can both add to', what: 'teaching myself: keep a shopping list', origin: 'wish', status: 'plan', plan: { state: 'waiting', why: 'It touches how I remember things, a new screen and my calls, so it is safer in three pieces you can check one by one.', steps: [{ title: 'Keep the list and its tool', what: '…', state: 'waiting' }, { title: 'A list screen', what: '…', state: 'waiting' }, { title: 'Add to it on calls', what: '…', state: 'waiting' }] }, started: now - 9e6, ended: now - 8e6 },
  { id: 'wdemo10', goal: 'Tidy the chat screen', what: 'a tidier chat screen', status: 'plan', plan: { state: 'going', next: 2, steps: [{ title: 'Fewer buttons on each message', what: '…', state: 'applied', job: 'wdemo11' }, { title: 'Group messages by day', what: '…', state: 'ready', job: 'wdemo11' }, { title: 'A quicker search', what: '…', state: 'waiting' }] }, started: now - 4e7, ended: now - 3.9e7 },
  { id: 'wdemo11', goal: 'step 2', title: 'Messages grouped by day', status: 'ready', planOf: 'wdemo10', step: 1, forHer: 'Your chats now have a small date line between days.', checks: ['A check that keeps it fixed (tests/chats.test.mjs): it fails on my code from before (1 of 1 failing) and passes now', '466 tests pass'], pictures: [], started: now - 2e6, ended: now - 1e6 },
  { id: 'wdemo3', goal: 'Blink more', status: 'failed', summary: 'I ran out of budget before I could finish, so I changed nothing.', started: now - 9e7, ended: now - 8.9e7 },
  { id: 'wdemo4', goal: 'Stop cutting out', title: 'Say long replies to the end', status: 'applied', watch: { until: now + 4e7 }, impact: { due: now + 5.5 * 864e5 }, started: now - 2e7, ended: now - 1.9e7 },
  { id: 'wdemo5', goal: 'Smoother turns', title: 'Ease in and out of turns', status: 'applied', watch: { until: now - 1e6, done: 'flagged', flagged: { sample: 'the room failed to load: armchair is not defined', count: 3 } }, started: now - 2e8, ended: now - 1.9e8 },
];
sw.noticed = [
  { key: 'chat:redo:demo', source: 'chats', group: 'redo', count: 4, sample: 'You asked me to try again, or changed what you wrote, 4 times this week', examples: ['what should I cook tonight', 'tell me about otters'] },
  { key: 'chat:heard:demo', source: 'chats', group: 'heard', count: 3, sample: 'On our calls you asked me to say it again, or could not hear me, 3 times this week', examples: ['what?', 'you cut out'] },
  { key: 'wish:gdemo', source: 'wishes', count: 3, sample: 'You asked me for this 3 times this month, and I could not do it', examples: ['can you keep a shopping list for us', 'add milk to our list'] },
  { key: 'demo', source: 'log', count: 3, since: 'code', sample: 'reply suggestions failed Unexpected token H, "Here is th"... is not valid JSON', last: '05:59:40' },
];
sw.notes = [{ id: 'ndemo1', text: 'The walk is driven by walker.phase in public/js/world/bear/walk.js.', count: 2 }];
sw.tools = [{ name: 'walk-to', kind: 'page' }, { name: 'feet-on-floor', kind: 'page' }, { name: 'speech-gaps', kind: 'node', by: 'him' }];
sw.nightly = true;
sw.nightUsd = 1.5;
sw.render();
return 'shown';`,
  },
  {
    name: 'reply-timing',
    kind: 'node',
    description: 'Sends typed messages to the test copy of you (it must be running: call talk_to_myself or try_in_browser first) and prints how long each took to his first words and to the end (ms). args.messages: what to say (default: three ordinary ones). Uses real model calls through the gatekeeper.',
    code: `const base = process.env.TEST_COPY_URL;
if (!base) throw new Error('The test copy is not running yet.');
const msgs = args.messages || ['Hi! How was your day?', 'What should I cook tonight?', 'Tell me a fun fact about otters.'];
for (const text of msgs) {
  const t = Date.now();
  const r = await fetch(base + '/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, voiced: false }) });
  const rd = r.body.getReader();
  let first = 0, buf = '';
  for (;;) {
    const { value, done } = await rd.read();
    if (done) break;
    buf += Buffer.from(value).toString();
    if (!first && /event: delta/.test(buf)) first = Date.now() - t;
  }
  console.log(JSON.stringify({ text, first_words_ms: first, total_ms: Date.now() - t }));
}`,
  },
];

export function toolkit() {
  const mine = readJSON(TOOLS(), []);
  const names = new Set(mine.map((t) => t.name));
  return [...mine, ...SEEDS.filter((s) => !names.has(s.name)).map((s) => ({ ...s, by: 'seed' }))];
}
export const findTool = (name) => toolkit().find((t) => t.name === name);
export function saveTool({ name, kind, description, code }) {
  const n = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  if (!n) return { error: 'Give it a short name (letters, numbers and dashes).' };
  if (!['page', 'node'].includes(kind)) return { error: 'kind is "page" (runs in your page, like try_in_browser) or "node" (like run_node).' };
  if (!String(code || '').trim()) return { error: 'There is no code.' };
  if (String(code).length > 40_000) return { error: 'That is too long for a tool (over 40 KB).' };
  const mine = readJSON(TOOLS(), []).filter((t) => t.name !== n);
  mine.push({ name: n, kind, description: clip(String(description || ''), 500), code: String(code), by: 'him', at: new Date().toISOString() });
  writeJSON(TOOLS(), mine.slice(-60));
  return { ok: true, name: n };
}
export const toolLine = (t) => `- ${t.name} (${t.kind}): ${t.description}`;
