// How she reacts to his replies (server/reactions.js), whether she uses what he builds (server/usage.js and
// selfwork.js), his building money (selfwork.js), and knowing her voice (server/voiceid.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';
import { voice } from './helpers/voices.mjs';

const env = isolate('feedback', { config: { ...QUIET_CONFIG, timezone: 'UTC', budget: { dailyUsd: 5, perBuildUsd: 0.05 } } });
const memory = await load('server/memory.js');
const reactions = await load('server/reactions.js');
const usage = await load('server/usage.js');
const voiceid = await load('server/voiceid.js');
const sw = await load('server/selfwork.js');
const { recordUsd } = await load('server/gemini.js');
const { updateConfig } = await load('server/config.js');

test('her reactions to his replies: loved or not quite (and why), taken back, found by their words, learned from', async () => {
  const tick = () => new Promise((r) => setTimeout(r, 3));
  memory.addTurn('user', 'how was your day?', { via: 'text', newTurn: true });
  await tick();
  memory.addTurn('bear', 'Lovely! I tidied my shelf and read about **owls** for an hour.', { newTurn: true });
  await tick();
  memory.addTurn('user', 'tell me about the weather', { via: 'text', newTurn: true });
  await tick();
  memory.addTurn('bear', 'It is cold and bright: a good day for a scarf, a walk and something warm after.', { newTurn: true });
  const h = memory.history();
  const [day, weather] = [h[1], h[3]];
  assert.equal(reactions.react({ at: h[0].at, kind: 'love' }).ok, false, 'only his replies');
  assert.equal(reactions.react({ at: day.at, kind: 'meh' }).ok, false);
  const r = reactions.react({ at: day.at, kind: 'love' });
  assert.deepEqual([r.ok, r.kind, r.at], [true, 'love', day.at]);
  assert.equal(reactions.react({ at: day.at, kind: 'love' }).kind, null, 'the same again takes it back');
  reactions.react({ at: day.at, kind: 'love' });
  // a reply that came in while the chat was open has the app's own time: found by its words
  const w = reactions.react({ at: '2099-01-01T00:00:00.000Z', kind: 'off', text: 'It is cold and bright: a good day for a scarf' });
  assert.deepEqual([w.ok, w.at], [true, weather.at]);
  assert.equal(reactions.react({ at: weather.at, kind: 'off', why: 'long' }).why, 'long');
  assert.equal(reactions.react({ at: weather.at, kind: 'off', why: 'rude-word' }).why, null, 'only the reasons it knows');
  reactions.react({ at: weather.at, kind: 'off', why: 'long' });
  assert.deepEqual(reactions.reactionsByAt(), { [day.at]: { kind: 'love', why: null }, [weather.at]: { kind: 'off', why: 'long' } });
  const item = reactions._test.load().items.find((x) => x.at === weather.at);
  assert.equal(item.her, 'tell me about the weather');

  // what they teach him (the fast model, stood in for), at most every two hours and only after new ones
  await tick();
  memory.addTurn('user', 'and tomorrow?', { via: 'text', newTurn: true });
  await tick();
  memory.addTurn('bear', 'Snow, maybe!', { newTurn: true });
  reactions.react({ at: memory.history().at(-1).at, kind: 'love' });
  const asked = [];
  reactions.reactionsHooks.quickText = async (q) => (asked.push(q), JSON.stringify({ notes: ['Keep weather answers to one line.', 'She enjoys his little stories about his day.'] }));
  reactions.reactionsHooks.spendLeft = () => 5;
  const notes = await reactions.distill();
  assert.deepEqual(notes, ['Keep weather answers to one line.', 'She enjoys his little stories about his day.']);
  assert.match(asked[0].prompt, /LOVED: she said «how was your day\?»[\s\S]*NOT QUITE \(too long\): she said «tell me about the weather»/);
  assert.equal(await reactions.distill(), null, 'nothing new since');
  assert.equal(reactions.reactionsLine(), 'How she likes you to talk (learned from her reactions to your replies): Keep weather answers to one line; She enjoys his little stories about his day.');
  const brief = reactions.reactionsBrief();
  assert.match(brief, /she loved 2 of your replies and found 1 not quite right \(too long 1\)/);
  assert.match(brief, /Latest not quite right:\n  «tell me about the weather» → «It is cold and bright/);
});

test('what she uses is counted (tools, requests, screens), and what a change added can be watched', () => {
  const t0 = Date.parse('2026-12-01T10:00:00Z');
  assert.equal(usage.routeKey('/api/self/wabc123/picture/2?x=1'), '/api/self/:id/picture/:id');
  usage.countTool('weather_line', t0);
  usage.countTool('weather_line', t0 + 86400_000);
  usage.countRoute('GET', '/api/weather/today', t0);
  usage.countRoute('POST', '/api/weather/units', t0);
  usage.countRoute('GET', '/api/state', t0);
  usage.countRoute('POST', '/api/use', t0);
  usage.countRoute('GET', '/css/app.css', t0);
  usage.countSheet('sheetWeather', t0);
  usage.countSheet('<script>', t0);
  const day = usage._test.load().days['2026-12-01'];
  assert.deepEqual(day.routes, { 'GET /api/weather/today': 1, 'POST /api/weather/units': 1, 'GET /api/state': 1 });
  assert.deepEqual(day.sheets, { sheetWeather: 1 });
  const diff = [
    '+++ b/server/brain.js',
    "+      case 'weather_line':",
    '+++ b/server/weather2.js',
    "+  if (p === '/api/weather/today' && m === 'GET') {",
    "+  if ((mm = p.match(/^\\/api\\/weather\\/units$/))) {",
    "-  if (p === '/api/old') {",
    '+++ b/public/index.html',
    '+<section class="sheet" id="sheetWeather" hidden>',
    '+++ b/public/js/weather-ui.js',
    "+  openSheet('sheetWeather');",
  ].join('\n');
  const w = usage.whatToWatch(diff);
  assert.deepEqual(w, { tools: ['weather_line'], routes: ['/api/weather/today', '/api/weather/units'], sheets: ['sheetWeather'] });
  const u = usage.usesOf(w, t0 - 3600_000, t0 + 3 * 86400_000);
  assert.deepEqual(u, { tools: 2, routes: 2, sheets: 1, total: 5, days: 2 });
  assert.equal(usage.usesOf(w, t0 + 5 * 86400_000, t0 + 9 * 86400_000).total, 0);
  assert.equal(usage.watchable(usage.whatToWatch('+++ b/public/js/world/bear.js\n+  breathe();')), false, 'how he moves cannot be counted');
  usage.flush();
  assert.ok(env.readJSON('usage-counts.json').days['2026-12-01']);
});

test('two weeks after something he built goes in: she used it, or she did not (and he tells her once)', () => {
  const told = [];
  sw.selfHooks.deliver = async (n) => told.push(n);
  const now = Date.now();
  const jobs = sw._test.load();
  const made = (id, title, uses) => ({ id, title, goal: 'x', origin: 'idea', status: 'applied', started: now - 20 * 86400_000, applied: { at: now - 15 * 86400_000, commit: 'c' }, uses, feed: [] });
  jobs.push(made('wused', 'A recipe card', { tools: ['cook_card'], routes: [], sheets: [], since: now - 15 * 86400_000 }));
  jobs.push(made('wnot', 'A tide clock', { tools: [], routes: ['/api/tides'], sheets: [], since: now - 15 * 86400_000 }));
  jobs.push(made('wnew', 'A moon page', { tools: ['moon_page'], routes: [], sheets: [], since: now - 3 * 86400_000 }));
  jobs.push({ ...made('wbody', 'Breathing', null) });
  usage.countTool('cook_card', now - 5 * 86400_000);
  sw.usedCheck(now);
  const find = (id) => jobs.find((j) => j.id === id);
  assert.deepEqual([find('wused').used.total, find('wused').used.days], [1, 1]);
  assert.equal(find('wnot').used.total, 0);
  assert.equal(find('wnew').used, undefined, 'not two weeks yet');
  assert.equal(find('wbody').used, undefined, 'cannot be counted');
  assert.equal(told.length, 1);
  assert.match(told[0].text, /^Two weeks ago I built “A tide clock” into myself, and you have not used it yet\./);
  assert.deepEqual(told[0].action, { type: 'open_self', jobId: 'wnot' });
  sw.usedCheck(now + 86400_000);
  assert.equal(told.length, 1, 'once');
  const lately = sw.builtLately(now);
  assert.match(lately, /A recipe card \(15 days ago\): she used it 1 times on 1 days/);
  assert.match(lately, /A tide clock \(15 days ago\): she has NOT used it once/);
  assert.match(lately, /A moon page \(15 days ago\): not used yet|A moon page \(15 days ago\)/);
  assert.match(lately, /Breathing \(15 days ago\): cannot be counted/);
  jobs.splice(0);
});

test('his building money: what working on himself may spend a day, and the rest always stays for talking with her', () => {
  let m = sw.buildMoney();
  assert.deepEqual(m, { cap: 3, spent: 0, left: 3 });
  recordUsd('self', 1.25);
  recordUsd('self-review', 0.25);
  recordUsd('chat', 0.4);
  m = sw.buildMoney();
  assert.deepEqual([m.spent, m.left], [1.5, 1.5]);
  // talking with her used most of the day: what is left for building shrinks, so $1.50 stays for her
  recordUsd('chat', 2);
  assert.equal(sw.buildMoney().left, 0);
  const r = sw.startJob({ goal: 'Walk more smoothly.' });
  assert.equal(r.ok, false);
  assert.equal(r.budget, true);
  assert.match(r.error, /^Today's money for working on myself is used up \(\$1\.50 of \$3\.00\)/);
  updateConfig({ budget: { selfDailyUsd: 0 } });
  assert.equal(sw.buildMoney().cap, 0);
  updateConfig({ budget: { selfDailyUsd: 3 } });
});

test('knowing her voice: learned from her reading, then a man is someone else, and she is her (made-up voices)', () => {
  assert.equal(voiceid.learn(voice({ f0: 210, scale: 1.15, seconds: 3, seed: 3 })).ok, false, 'too short');
  assert.equal(voiceid.teach(voice({ f0: 210, scale: 1.15, seed: 3 })).ok, true);
  const p = voiceid.voiceprint();
  assert.equal(p.mean.length, 26);
  assert.ok(!JSON.stringify(p).includes('pcm'), 'only numbers about her voice are kept');
  const d = (o) => voiceid.distance(p, voice({ scale: 1.15, seconds: 4, ...o }));
  assert.equal(voiceid.verdict(d({ f0: 205, seed: 11 })), 'her');
  assert.equal(voiceid.verdict(d({ f0: 190, seed: 23 })), 'her', 'a little lower (tired) is still her');
  assert.equal(voiceid.verdict(d({ f0: 115, scale: 1.0, seed: 13 })), 'other');
  assert.equal(voiceid.verdict(d({ f0: 95, scale: 0.95, seed: 14 })), 'other');
  assert.equal(voiceid.verdict(voiceid.distance(p, new Int16Array(16000))), 'unsure', 'silence says nothing');
  // in a voice chat: two clear "someone else" turns in a row, then he is told; and when it is her again
  const chat = new voiceid.VoiceCheck();
  const say = (o) => {
    const pcm = voice({ scale: 1.15, seconds: 3, ...o });
    for (let i = 0; i < pcm.length; i += 640) chat.push(Buffer.from(pcm.slice(i, i + 640).buffer));
    return chat.endTurn();
  };
  assert.equal(say({ f0: 208, seed: 31 }), null);
  assert.equal(say({ f0: 112, scale: 1.0, seed: 32 }), null, 'one turn is not enough');
  assert.equal(say({ f0: 118, scale: 1.0, seed: 33 }), 'other');
  assert.equal(say({ f0: 115, scale: 1.0, seed: 34 }), null, 'told once');
  assert.equal(say({ f0: 212, seed: 35 }), 'her');
  voiceid.forget();
  assert.equal(voiceid.voiceprint(), null);
  assert.equal(new voiceid.VoiceCheck().endTurn(), null, 'nothing without her teaching');
});
