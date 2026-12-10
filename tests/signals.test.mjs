// server/signals.js: anonymous interaction signals, their aggregation, and the proposals made from them
// (through the shared offers limiter: at most one proactive offer a week, declined ideas never again).
import { isolate, load } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/env.mjs';

const env = isolate('signals');
after(() => env.cleanup());
const skills = await load('server/skills.js');
const sig = await load('server/signals.js');
const offers = await load('server/offers.js');
const moments = await load('server/moments.js');
const { workshopTool } = await load('server/workshop-tools.js');

const UI = `<!doctype html><html><body class="bk">
<section data-screen="list"><span class="bk-date">Today</span><button id="add-btn">Add</button><form id="new-entry"><input id="title"></form></section>
<section data-screen="stats" hidden><h2>Stats</h2></section>
<section data-screen="settings" hidden></section></body></html>`;

async function liveApp(name) {
  const s = skills.createSkill({ name, request: 'x', kind: 'app' });
  const n = skills.startVersion(s.id, 'bx', 'x');
  await skills.writeVersionFile(s.id, n, 'manifest.json', JSON.stringify({ name, kind: 'app', description: 'A small habit tracker', icon: 'check' }));
  await skills.writeVersionFile(s.id, n, 'ui.html', UI);
  skills.finishVersion(s.id, n, { ok: true, summary: 'ok', report: { pass: true } });
  skills.approve(s.id, n);
  return s.id;
}

test('sanitizeSignals keeps descriptors and counts only: anything that could be text she typed is dropped', () => {
  const out = sig.sanitizeSignals({
    taps: { 'button#add-btn': 3, 'span.bk-date': 2, 'Dear diary, today I felt': 1, 'input#title': 1, 'button#add-btn hello world': 4, 'div.card': 'lots' },
    dead: { 'span.bk-date': 4, 'p.My secret plans': 2 },
    repeat: { 'button#add-btn': 1 },
    screens: { list: 1, 'tab:2': 1, 'dialog:div.bk-sheet': 1, 'A Letter To Mum': 1 },
    flows: { 'form#new-entry': { s: 3, c: 1 }, 'form#new-entry ': { s: 1 }, 'input#title': { s: 'typed words', c: 0 } },
    errors: 2,
    text: 'what she typed',
    values: ['her data'],
  });
  assert.deepEqual(out.taps, { 'button#add-btn': 3, 'span.bk-date': 2, 'input#title': 1 });
  assert.deepEqual(out.dead, { 'span.bk-date': 4 });
  assert.deepEqual(Object.keys(out.screens).sort(), ['dialog:div.bk-sheet', 'list', 'tab:2']);
  assert.deepEqual(out.flows, { 'form#new-entry': { s: 3, c: 1 } });
  assert.equal(out.errors, 2);
  const flat = JSON.stringify(out);
  for (const bad of ['diary', 'secret', 'Mum', 'typed', 'her data', 'hello']) assert.ok(!flat.includes(bad), bad);
});

test("the frame's signal recorder never reads text, values or her data", () => {
  const src = fs.readFileSync(path.join(REPO, 'server', 'frame.js'), 'utf8');
  const a = src.indexOf('// Anonymous interaction signals');
  const b = src.indexOf("addEventListener('DOMContentLoaded', () => setTimeout(seeScreen", a);
  assert.ok(a > 0 && b > a, 'found the recorder');
  const code = src.slice(a, b);
  for (const bad of ['.value', 'textContent', 'innerText', 'innerHTML', 'outerHTML', 'storage.get', 'mem[', '.data']) assert.ok(!code.includes(bad), `the recorder uses ${bad}`);
  assert.match(code, /if \(!TEST/, 'off on the test bench');
});

test('visits add up per day; the summary totals them; junk is ignored', async () => {
  const sid = await liveApp('Daily Habits');
  for (let i = 0; i < 6; i++) {
    sig.recordVisit(sid, { ms: 60_000, version: 1, signals: { taps: { 'button#add-btn': 2, 'span.bk-date': 1 }, dead: { 'span.bk-date': 1 }, screens: { list: 1, ...(i === 0 ? { settings: 1 } : {}) }, flows: { 'form#new-entry': { s: 1, c: i < 2 ? 1 : 0 } }, typed: 'should never be stored' } });
  }
  assert.deepEqual(sig.recordVisit('no-such-skill', { ms: 1 }), { ok: false, error: 'no such skill' });
  const sum = sig.summary(sid);
  assert.equal(sum.visits, 6);
  assert.equal(sum.avgSec, 60);
  assert.equal(sum.taps['button#add-btn'], 12);
  assert.equal(sum.dead['span.bk-date'], 6);
  assert.deepEqual(sum.flows['form#new-entry'], { s: 6, c: 2 });
  assert.ok(!fs.readFileSync(env.file('signals.json'), 'utf8').includes('should never'), 'nothing but counts on disk');
});

test('observations: screens never opened, dead taps and abandoned flows, strongest first', async () => {
  const sid = (skills.listSkills().find((s) => s.name === 'Daily Habits') || {}).id;
  assert.deepEqual(sig.screensInCode(UI).sort(), ['list', 'settings', 'stats']);
  const obs = sig.observations(sig.summary(sid), UI);
  const kinds = obs.map((o) => o.kind);
  assert.ok(kinds.includes('unseen-screen') && obs.find((o) => o.kind === 'unseen-screen').text.includes('"stats"'));
  assert.ok(!obs.some((o) => o.key === 'screen:list'), 'a screen she uses is fine');
  assert.ok(kinds.includes('dead-tap'));
  assert.ok(kinds.includes('abandoned-flow'));
  for (let i = 1; i < obs.length; i++) assert.ok(obs[i - 1].score >= obs[i].score);
  assert.deepEqual(sig.observations({ visits: 2, screens: {}, dead: { 'span.x': 9 }, repeat: {}, inert: {}, flows: {}, errors: 0 }, UI), [], 'two visits are not enough to go on');
});

test('a proposal is made from counts and code only, and goes through the shared offers limiter once a week', async () => {
  const sid = (skills.listSkills().find((s) => s.name === 'Daily Habits') || {}).id;
  const prompts = [];
  const ai = async ({ prompt }) => {
    prompts.push(prompt);
    return { text: JSON.stringify({ say: 'I noticed you tap the date a lot. Shall I make it a proper button that opens the calendar?', request: 'Make the date in the header a button that opens a date picker.' }), usd: 0.001 };
  };
  const first = await sig.maybePropose({ ai });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.skill, sid);
  assert.match(prompts[0], /never opened the "stats" screen|tapped span/);
  const item = moments.inbox().at(-1);
  assert.equal(item.action.type, 'suggest');
  assert.equal(item.action.skillId, sid);
  assert.equal(item.action.offerKey, first.key);
  assert.equal(offers.canOffer(), false, 'the week’s proactive offer is used');

  const second = await sig.maybePropose({ ai });
  assert.deepEqual(second, { ok: false, reason: 'week' });
  assert.equal(prompts.length, 1, 'no model call when the week is used up');

  // She says not now: once the week has passed, that idea is never offered again.
  moments.declineNotice(item.id);
  const d = JSON.parse(fs.readFileSync(env.file('offers.json'), 'utf8'));
  d.offers.at(-1).at = new Date(Date.now() - 8 * 86400_000).toISOString();
  fs.writeFileSync(env.file('offers.json'), JSON.stringify(d));
  // (The same words would count as the same idea, so the stand-in model words this one differently.)
  const third = await sig.maybePropose({ ai: async ({ prompt }) => ({ text: JSON.stringify({ say: 'Would a little summary card at the top help? You seem to give up on the entry form part way.', request: 'Simplify the entry form: one field, save on Enter.' }), usd: 0.001, prompt }) });
  assert.equal(offers.wasDeclined(first.key), true);
  assert.equal(third.ok, true, 'a new week, a different idea');
  assert.notEqual(third.key, first.key, 'a declined idea is not offered again');
});

test('a build started from a proposal counts as her yes', async () => {
  const sid = (skills.listSkills().find((s) => s.name === 'Daily Habits') || {}).id;
  await moments.deliver({ kind: 'idea', text: 'Shall I put Stats on the main screen?', action: { type: 'suggest', request: 'Put the stats on the main screen', skillId: sid, offerKey: `usage:${sid}:screen:stats` } });
  sig.noteBuildStarted(sid, 'Put the stats on the main screen');
  assert.equal(offers.offers().findLast((o) => o.key === `usage:${sid}:screen:stats`).answer, 'yes');
});

test('"how could you improve it?" answers from the counts, outside the weekly limit', async () => {
  const quiet = await liveApp('Fresh App');
  const r = await workshopTool('improve_ideas', { skill_id: quiet });
  assert.equal(r.ok, true);
  assert.match(r.note, /only 0 time/);
  const sid = (skills.listSkills().find((s) => s.name === 'Daily Habits') || {}).id;
  const p = await sig.propose(sid, { asked: true, ai: async () => ({ text: JSON.stringify({ say: 'You never open Stats. Shall I show the numbers at the top instead?', request: 'Show the stats at the top of the list screen.' }) }) });
  assert.match(p.request, /stats at the top/);
  assert.ok(p.observations.length >= 1);
  assert.equal((await workshopTool('improve_ideas', { skill_id: 'nope' })).ok, false);
});
