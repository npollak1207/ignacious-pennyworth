// The starter games (starter-skills/): their rules and his play, loaded straight from each ui.html's
// <script id="rules"> in a bare VM; how starters are installed (server/starters.js); the trivia question
// filter (server/trivia.js); and the spoken-line ration for apps (server/skill-speech.js).
import { isolate, load, REPO } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const env = isolate('games', { config: { herName: 'Sam', budget: { dailyUsd: 0, perBuildUsd: 0.05 }, keepAwake: false, starters: false } });
after(() => env.cleanup());
// Everything is loaded before the first test is declared (a top-level await between tests would let the
// runner finish, and clean up, before the later tests exist).
const skills = await load('server/skills.js');
const grants = await load('server/grants.js');
const { installStarters, readStarter } = await load('server/starters.js');
const trivia = await load('server/trivia.js');
const speech = await load('server/skill-speech.js');

const STARTERS = path.join(REPO, 'starter-skills');
function rules(game, name) {
  const html = fs.readFileSync(path.join(STARTERS, game, 'ui.html'), 'utf8');
  const code = /<script id="rules">([\s\S]*?)<\/script>/.exec(html)[1];
  const box = {};
  vm.runInNewContext(`${code}\n;this.out = ${name};`, box, { timeout: 2000 });
  // Results are copied out of the VM's realm so deepEqual compares plain values.
  const plain = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
  return Object.fromEntries(Object.entries(box.out).map(([k, v]) => [k, typeof v === 'function' ? (...a) => plain(v(...a)) : plain(v)]));
}
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- Draughts ----
const D = rules('checkers', 'Draughts');
const board = (pieces) => {
  const b = new Array(64).fill(null);
  for (const [sq, p] of Object.entries(pieces)) b[+sq] = p;
  return b;
};

test('draughts: the opening position and its legal moves', () => {
  const b = D.initial();
  assert.equal(D.count(b, 'w'), 12);
  assert.equal(D.count(b, 'b'), 12);
  assert.ok(b.every((p, sq) => !p || ((sq >> 3) + (sq & 7)) % 2 === 1), 'pieces only on dark squares');
  assert.equal(D.movesFor(b, 'w').length, 7);
  assert.equal(D.movesFor(b, 'b').length, 7);
  assert.equal(D.winner(b, 'w'), null);
});

test('draughts: captures are compulsory, multi-jumps continue, and reaching the far row crowns', () => {
  // Her man on 42 (row 5) with his men on 33 and 17: she must take both in one move.
  const b = board({ 42: 'w', 33: 'b', 17: 'b', 46: 'w', 0: 'b' });
  const moves = D.movesFor(b, 'w');
  assert.ok(moves.length >= 1 && moves.every((m) => m.captures.length > 0), 'only captures are offered when one exists');
  const double = moves.find((m) => m.captures.length === 2);
  assert.deepEqual(double.path, [42, 24, 10]);
  const after = D.apply(b, double);
  assert.equal(after[33], null);
  assert.equal(after[17], null);
  assert.equal(after[10], 'w');
  // A man reaching row 0 becomes a king.
  const crown = D.movesFor(board({ 10: 'w', 63: 'b' }), 'w').find((m) => m.path.at(-1) < 8);
  assert.equal(crown.crown, true);
  assert.equal(D.apply(board({ 10: 'w', 63: 'b' }), crown)[crown.path.at(-1)], 'W');
  // Kings move backwards too; men do not.
  assert.equal(D.movesFor(board({ 36: 'W' }), 'w').length, 4);
  assert.equal(D.movesFor(board({ 36: 'w' }), 'w').length, 2);
});

test('draughts: the side with no legal move loses', () => {
  assert.equal(D.winner(board({ 10: 'w' }), 'b'), 'w', 'no pieces left');
  // His only man (row 6) is blocked: both squares ahead are taken and he cannot jump off the board.
  assert.equal(D.winner(board({ 49: 'b', 56: 'w', 58: 'w' }), 'b'), 'w');
  assert.equal(D.winner(board({ 49: 'b', 56: 'w', 58: 'w' }), 'w'), null);
});

test('draughts: his play takes a free piece, and every level answers quickly', () => {
  // He (b) can capture her man; any sensible level takes it.
  const b = board({ 19: 'b', 26: 'w', 60: 'w', 1: 'b' });
  for (const level of ['gentle', 'fair', 'fierce']) {
    const t = Date.now();
    const m = D.bestMove(b, 'b', { level, rnd: seeded(7) });
    assert.ok(m.captures.includes(26), `${level} captures`);
    assert.ok(Date.now() - t < 2000, `${level} took ${Date.now() - t} ms`);
  }
  // From the opening, fierce answers inside its node budget.
  const t = Date.now();
  const m = D.bestMove(D.initial(), 'b', { level: 'fierce', rnd: seeded(1) });
  assert.ok(D.movesFor(D.initial(), 'b').some((x) => x.path.join() === m.path.join()), 'a legal move');
  assert.ok(Date.now() - t < 3000, `fierce opening took ${Date.now() - t} ms`);
});

test('draughts: fierce beats gentle', () => {
  let b = D.initial();
  let pl = 'b';
  const rnd = seeded(3);
  for (let ply = 0; ply < 200; ply++) {
    if (D.winner(b, pl)) break;
    const m = D.bestMove(b, pl, { level: pl === 'b' ? 'fierce' : 'gentle', rnd });
    b = D.apply(b, m);
    pl = D.other(pl);
  }
  assert.ok(D.winner(b, pl) === 'b' || D.count(b, 'b') > D.count(b, 'w'), `fierce should be ahead: ${D.count(b, 'b')} vs ${D.count(b, 'w')}`);
});

// ---- Crazy Eights ----
const E = rules('crazy-eights', 'Eights');

test('crazy eights: a fair deal and the matching rules', () => {
  const st = E.deal(seeded(5), 7);
  assert.equal(st.hands.w.length, 7);
  assert.equal(st.hands.b.length, 7);
  assert.equal(st.stock.length + st.pile.length, 52 - 14);
  assert.equal(new Set([...st.hands.w, ...st.hands.b, ...st.stock, ...st.pile]).size, 52, 'every card once');
  assert.equal(E.canPlay('7H', '7S', 'S'), true, 'same rank');
  assert.equal(E.canPlay('2S', '7S', 'S'), true, 'same suit');
  assert.equal(E.canPlay('2H', '7S', 'S'), false);
  assert.equal(E.canPlay('8H', '7S', 'S'), true, 'eights are wild');
  assert.equal(E.canPlay('2D', '8S', 'D'), true, 'after an eight, the called suit counts');
  assert.equal(E.points(['8C', 'KH', 'AS', '5D']), 50 + 10 + 1 + 5);
});

test('crazy eights: his play is legal, saves eights, and calls the suit he holds most of', () => {
  assert.equal(E.aiPlay(['2H', '3D'], '9S', 'S', 5, 'fair', seeded(1)), null, 'nothing playable: he draws');
  const m = E.aiPlay(['8C', '4S', 'KH'], '9S', 'S', 5, 'fair', seeded(1));
  assert.equal(m.card, '4S', 'a plain card before an eight');
  const wild = E.aiPlay(['8C', 'KH', '2H', '5H'], '9S', 'S', 5, 'fair', seeded(1));
  assert.deepEqual(wild, { card: '8C', suit: 'H' });
  for (let i = 0; i < 50; i++) {
    const st = E.deal(seeded(i), 7);
    const top = st.pile.at(-1);
    const p = E.aiPlay(st.hands.b, top, st.suit, 7, i % 2 ? 'gentle' : 'fair', seeded(i));
    if (p) assert.ok(E.canPlay(p.card, top, st.suit) && st.hands.b.includes(p.card), `deal ${i}`);
  }
  const st = { stock: [], pile: ['2H', '3H', '4H', '5H'] };
  E.refill(st, seeded(2));
  assert.deepEqual(JSON.parse(JSON.stringify(st.pile)), ['5H'], 'the top card stays');
  assert.deepEqual(JSON.parse(JSON.stringify(st.stock)).sort(), ['2H', '3H', '4H']);
});

// ---- Word Duel ----
const W = rules('word-duel', 'Words');

test('word duel: the dictionary and the marks', () => {
  for (const w of ['about', 'apple', 'cards', 'books', 'APPLE']) assert.equal(W.isWord(w), true, w);
  for (const w of ['xqzxq', 'abc', 'appless', '12345', '']) assert.equal(W.isWord(w), false, w);
  assert.ok(W.ANSWERS.length > 300 && W.ANSWERS.every((w) => W.isWord(w)), 'every answer is a word');
  assert.deepEqual(W.score('crane', 'crane'), ['hit', 'hit', 'hit', 'hit', 'hit']);
  assert.deepEqual(W.score('eerie', 'there'), ['near', 'miss', 'near', 'miss', 'hit'], 'repeated letters are marked only as often as they occur');
  assert.deepEqual(W.score('geese', 'those'), ['miss', 'miss', 'miss', 'hit', 'hit']);
  assert.deepEqual(W.score('lilac', 'cloud'), ['near', 'miss', 'miss', 'miss', 'near']);
  assert.deepEqual(W.letterStates([{ word: 'lilac', marks: W.score('lilac', 'cloud') }, { word: 'cloud', marks: W.score('cloud', 'cloud') }]).l, 'hit');
});

test('word duel: his guesses fit everything on the board, and sharp finds the word', () => {
  const answer = 'amber';
  const rows = [];
  const rnd = seeded(11);
  for (let turn = 0; turn < 6; turn++) {
    const g = W.guess(rows, 'sharp', rnd);
    assert.ok(W.consistent(g, rows), `${g} fits the board`);
    assert.ok(!rows.some((r) => r.word === g), 'never repeats a guess');
    rows.push({ word: g, marks: W.score(g, answer) });
    if (g === answer) break;
  }
  assert.equal(rows.at(-1).word, answer, `found in ${rows.length}: ${rows.map((r) => r.word).join(' ')}`);
  let solved = 0;
  for (let i = 0; i < 20; i++) {
    const ans = W.ANSWERS[(i * 37) % W.ANSWERS.length];
    const rs = [];
    for (let t = 0; t < 6 && rs.at(-1)?.word !== ans; t++) {
      const g = W.guess(rs, 'sharp', seeded(i));
      rs.push({ word: g, marks: W.score(g, ans) });
    }
    if (rs.at(-1).word === ans) solved++;
  }
  assert.ok(solved >= 18, `sharp solved ${solved}/20 alone in six tries`);
  assert.ok(W.isWord(W.guess([], 'gentle', seeded(2))));
});

// ---- Our Trivia (page rules) ----
const T = rules('our-trivia', 'Trivia');

test('our trivia: bad questions are dropped; his memory is right about as often as asked', () => {
  const good = { q: 'Where did we go in May?', choices: ['Lake', 'City', 'Coast'], answer: 2 };
  assert.deepEqual(T.clean([good, { q: 'x', choices: ['a'], answer: 0 }, { q: 'Dup?', choices: ['a', 'a'], answer: 0 }, { q: 'Bad?', choices: ['a', 'b'], answer: 5 }, null]), [good]);
  assert.deepEqual(T.clean('nonsense'), []);
  const rnd = seeded(9);
  let right = 0;
  for (let i = 0; i < 2000; i++) if (T.hisPick(good, rnd, 0.7) === 2) right++;
  assert.ok(right > 1300 && right < 1500, `${right}/2000`);
  assert.equal(T.verdict(5, 5, 5), 'perfect');
  assert.equal(T.verdict(3, 2, 5), 'you');
  assert.equal(T.verdict(2, 3, 5), 'him');
  assert.equal(T.verdict(2, 2, 5), 'tie');
});

// ---- Starter install ----

test('every starter game is well formed: manifest, tests, room keepsake, no emoji, no network', () => {
  const ids = fs.readdirSync(STARTERS).filter((d) => fs.existsSync(path.join(STARTERS, d, 'manifest.json')));
  assert.deepEqual(ids.sort(), ['checkers', 'crazy-eights', 'our-trivia', 'word-duel']);
  for (const id of ids) {
    const st = readStarter(path.join(STARTERS, id));
    assert.ok(st.manifest.name && st.manifest.description && st.manifest.icon, id);
    assert.ok(st.manifest.tests.length >= 3, `${id} has UI tests`);
    assert.ok(st.room && st.room.includes('<svg'), `${id} has a room keepsake`);
    const ui = st.files['ui.html'];
    assert.ok(!/\p{Extended_Pictographic}/u.test(ui), `${id} has no emoji`);
    assert.ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket/.test(ui), `${id} makes no network calls`);
    assert.ok(ui.includes('bear.nickname') && ui.includes('bear.user'), `${id} takes names from the SDK, never hard-coded`);
    // Aloud lines are rationed: each game caps a visit at a few spoken lines (the server rations them too).
    const cap = /talk\.aloud < (\d)/.exec(ui);
    assert.ok(cap && +cap[1] <= 4, `${id} caps its spoken lines`);
  }
});

test('starters install once as live skills made by him, and are not reinstalled after she deletes one', () => {
  const none = installStarters({ dir: STARTERS });
  assert.deepEqual(none.installed, [], '"starters": false turns them off');
  const r = installStarters({ dir: STARTERS, force: true });
  assert.deepEqual(r.installed.sort(), ['checkers', 'crazy-eights', 'our-trivia', 'word-duel']);
  for (const id of r.installed) {
    const s = skills.getSkill(id);
    assert.equal(s.live, 1, id);
    assert.equal(s.madeBy, 'bear');
    assert.equal(s.starter, true);
    assert.equal(s.versions[0].origin, 'starter');
    assert.equal(s.versions[0].status, 'approved');
    assert.ok(skills.readFiles(id, 1)['ui.html'].length > 1000);
  }
  assert.equal(grants.allowed('our-trivia', 'permission', 'memories'), true, 'the trivia game may read gentle memories');
  const room = env.readJSON('room.json');
  assert.ok(room.objects.checkers.svg.startsWith('<g'), 'the keepsake is in the room');
  assert.ok(!/<script|on\w+=/i.test(JSON.stringify(room)), 'keepsakes are sanitised');

  const again = installStarters({ dir: STARTERS, force: true });
  assert.deepEqual(again.installed, []);
  assert.equal(skills.getSkill('checkers').versions.length, 1, 'nothing is duplicated');

  skills.removeSkill('word-duel');
  assert.deepEqual(installStarters({ dir: STARTERS, force: true }).installed, [], 'a removed starter stays removed');
  assert.equal(skills.getSkill('word-duel').live, null);
  fs.rmSync(env.file('skills', 'word-duel'), { recursive: true, force: true });
  assert.deepEqual(installStarters({ dir: STARTERS, force: true }).installed, [], 'even when its folder is gone');
  assert.equal(skills.getSkill('word-duel'), null);
});

test('a newer starter upgrades an untouched game, but never one she has changed', () => {
  const tmp = fs.mkdtempSync(path.join(env.root, 'starters-'));
  for (const id of ['checkers', 'crazy-eights']) {
    fs.cpSync(path.join(STARTERS, id), path.join(tmp, id), { recursive: true });
    const m = JSON.parse(fs.readFileSync(path.join(tmp, id, 'manifest.json'), 'utf8'));
    m.starterVersion = (m.starterVersion || 1) + 1;
    fs.writeFileSync(path.join(tmp, id, 'manifest.json'), JSON.stringify(m));
  }
  // She asked for a change to crazy eights: it is hers now.
  const n = skills.startVersion('crazy-eights', 'b-x', 'bigger cards');
  skills.finishVersion('crazy-eights', n, { ok: true, summary: 'bigger' });
  skills.approve('crazy-eights', n);
  const r = installStarters({ dir: tmp, force: true });
  assert.deepEqual(r.upgraded, ['checkers']);
  assert.equal(skills.getSkill('checkers').live, 2);
  assert.match(fs.readFileSync(path.join(skills.versionDir('checkers', 2), 'tools.js'), 'utf8'), /tools\.summary = function/, 'its summary ability comes along');
  assert.equal(skills.getSkill('crazy-eights').live, n);
  assert.equal(skills.getSkill('crazy-eights').versions.length, 2);
});

// ---- Trivia material and questions ----

test('trivia: nothing touchy gets through, and malformed questions are dropped', () => {
  for (const t of ['She was ill last week', 'her ex called', 'money is tight', 'They had an argument', 'the funeral was sad', 'her doctor said']) assert.equal(trivia.gentle(t), false, t);
  for (const t of ['She loves the lake in May', 'Her favourite colour is green', 'Exploring the old bookshop', 'a forest-green scarf']) assert.equal(trivia.gentle(t), true, t);
  const qs = trivia.validateQuiz(
    JSON.stringify({
      questions: [
        { q: 'Where did we picnic in May?', choices: ['The lake', 'The park', 'The coast'], answer: 0, note: 'The lake, of course.' },
        { q: 'Where did we picnic in May?', choices: ['A', 'B'], answer: 1 },
        { q: 'What did the doctor say?', choices: ['Rest', 'Run'], answer: 0 },
        { q: 'Which tea does she like?', choices: ['Earl Grey', 'earl grey'], answer: 0 },
        { q: 'Short?', choices: ['a', 'b'], answer: 0 },
        { q: 'Which flower did she plant first?', choices: ['Tulips', 'Roses', 'Daisies', 'Lilies', 'Irises'], answer: 0 },
        { q: 'What is the cat called?', choices: ['Biscuit', 'Toast'], answer: 'Toast' },
        { q: 'Favourite season?', choices: ['Autumn', 'Spring'], answer: 7 },
      ],
    }),
    { count: 6 },
  );
  assert.deepEqual(qs.map((q) => q.q), ['Where did we picnic in May?', 'What is the cat called?']);
  assert.equal(qs[1].answer, 1, 'an answer given as the choice text is turned into its index');
});

test('trivia: with too little to go on, the round is gentle questions about him (no model call)', async () => {
  const r = await trivia.makeQuiz({ count: 5 });
  assert.equal(r.source, 'starter');
  assert.equal(r.few, true);
  assert.equal(r.questions.length, 5);
  for (const q of r.questions) assert.ok(q.answer >= 0 && q.answer < q.choices.length);
});

// ---- Spoken lines for apps ----

test('app speech: repeated lines come from the cache, and each app has a daily ration', async () => {
  let calls = 0;
  const speakFn = async (text) => {
    calls++;
    return { mime: 'audio/wav', data: Buffer.from(`audio:${text}`).toString('base64') };
  };
  const a = await speech.skillSay('checkers', 'Well played.', { speakFn });
  assert.equal(a.mime, 'audio/wav');
  const b = await speech.skillSay('crazy-eights', '  Well   played. ', { speakFn });
  assert.equal(b.cached, true, 'the same line (any app) is played from the cache');
  assert.equal(calls, 1);
  for (let i = 0; i < 20; i++) await speech.skillSay('checkers', `Line number ${i}`, { speakFn });
  assert.equal(speech.speechToday().skills.checkers, speech.PER_SKILL_PER_DAY);
  const over = await speech.skillSay('checkers', 'One more new line', { speakFn });
  assert.equal(over.silent, true);
  assert.match(over.reason, /spoken enough/);
  assert.equal((await speech.skillSay('checkers', 'Line number 3', { speakFn })).cached, true, 'cached lines still play after the ration');
  assert.equal((await speech.skillSay('checkers', '', { speakFn })).silent, true);
  const failed = await speech.skillSay('word-duel', 'Hello there', { speakFn: async () => { throw new Error('quota exhausted'); } });
  assert.deepEqual(failed, { silent: true, reason: 'quota exhausted' });
  assert.notEqual(speech.cacheKey('Hi', { voice: 'A', accent: 'en-GB' }), speech.cacheKey('Hi', { voice: 'A', accent: 'en-US' }), 'keyed by accent');
});
