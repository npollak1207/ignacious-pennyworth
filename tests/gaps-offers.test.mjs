// Making things she didn't ask for: what he couldn't do is logged (failed tools, "I can't do that", requests no
// skill serves), recurring needs are spotted weekly, ideas come when she asks, at most one proactive offer a
// week across everything, and an idea she said no to is never offered again. Plus the nightly reflection's
// intentions and the after-conversation work. Every model call is stubbed.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isolate, load } from './helpers/env.mjs';

const env = isolate('gaps', {
  config: {
    herName: 'Sam',
    timezone: 'America/Chicago',
    budget: { dailyUsd: 1, perBuildUsd: 0.05 },
    proactive: { morning: false, checkins: false, ideas: true, outfits: false, bedtime: false, morningAt: '08:30' },
    keepAwake: false,
    starters: false,
  },
});
after(() => env.cleanup());

const gaps = await load('server/gaps.js');
const offers = await load('server/offers.js');
const reflect = await load('server/reflect.js');
const memory = await load('server/memory.js');
const talkbook = await load('server/talkbook.js');
const lifemap = await load('server/lifemap.js');
const loops = await load('server/loops.js');
const brain = await load('server/brain.js');
const DAY = 86400_000;

beforeEach(() => {
  for (const f of ['gaps.json', 'offers.json', 'intentions.json']) fs.rmSync(env.file(f), { force: true });
});

test('"I can\'t" in his reply is a gap; "I can\'t wait" is not', () => {
  assert.equal(gaps.cantDo("I'm afraid I can't book tables, but I can remind you to call."), true);
  assert.equal(gaps.cantDo("I don't have a way to send texts."), true);
  assert.equal(gaps.cantDo("Oh, I can't wait to hear about it!"), false);
  assert.equal(gaps.cantDo("I can't believe it, that's brilliant!"), false);
  assert.equal(gaps.cantDo('Lovely, all done.'), false);
  assert.equal(gaps.noteReply({ her: 'Can you text Emma for me?', bear: "I can't send texts myself, sadly." }).kind, 'cant-do');
  assert.equal(gaps.noteReply({ her: 'Guess what!', bear: "I can't wait!" }), null);
});

test('failed tools are gaps, but not budget limits, missing ids or her saying no', () => {
  assert.equal(gaps.noteToolResult('skill_recipes__find', {}, { ok: false, error: 'TypeError: x is undefined' }).kind, 'tool-failure');
  assert.equal(gaps.noteToolResult('build_skill', {}, { ok: false, error: "Today's budget is spent" }), null);
  assert.equal(gaps.noteToolResult('cancel_moment', {}, { ok: false, error: 'No scheduled moment with that id' }), null);
  assert.equal(gaps.noteToolResult('remember', {}, { ok: true }), null);
  assert.equal(gaps.noteToolResult('express', {}, { ok: false, error: 'x' }), null);
});

test('the same gap counts up instead of piling up; the list stays bounded', () => {
  gaps.logGap({ kind: 'cant-do', text: 'Book a table at the Thai place' });
  gaps.logGap({ kind: 'cant-do', text: 'book a table at the thai place for Friday' });
  assert.equal(gaps.gaps().length, 1);
  assert.equal(gaps.gaps()[0].n, 2);
  for (let i = 0; i < 80; i++) gaps.logGap({ kind: 'unserved', text: `distinct request number ${i} about topic ${i * 13}` });
  assert.ok(gaps.gaps().length <= 60);
  assert.match(gaps.gapsBrief(), /\(cant-do, 2x\) Book a table/);
});

test('at most one proactive offer a week, across everything', () => {
  const now = Date.now();
  assert.equal(offers.canOffer({ now }), true);
  assert.equal(offers.recordOffer({ kind: 'weekly-idea', key: 'idea:recipe-box', text: 'Want a recipe box?', now }).ok, true);
  assert.equal(offers.canOffer({ now: now + DAY }), false);
  const second = offers.recordOffer({ kind: 'usage', key: 'improve:stats', text: 'Shall I tidy the stats screen?', now: now + DAY });
  assert.deepEqual(second, { ok: false, reason: 'week' });
  // Ideas she asked for don't use up the week.
  assert.equal(offers.recordOffer({ kind: 'asked', key: 'idea:plant-diary', text: 'A plant diary?', proactive: false, now: now + DAY }).ok, true);
  assert.equal(offers.canOffer({ now: now + 7 * DAY + 1000 }), true);
});

test('a declined idea is never offered again, even in other words', () => {
  offers.recordOffer({ kind: 'weekly-idea', key: 'idea:sunday-recipe-box', text: 'I could make you a Sunday recipe box for planning meals.' });
  offers.recordAnswer('idea:sunday-recipe-box', false);
  assert.equal(offers.wasDeclined('idea:sunday-recipe-box'), true);
  assert.equal(offers.wasDeclined('a Sunday recipe box for planning meals'), true);
  assert.equal(offers.wasDeclined('a plant watering diary'), false);
  const r = offers.recordOffer({ kind: 'reflection', key: 'idea:sunday-recipe-box', text: 'Recipe box?', now: Date.now() + 8 * DAY });
  assert.deepEqual(r, { ok: false, reason: 'declined' });
  assert.deepEqual(offers.declinedIdeas(), ['I could make you a Sunday recipe box for planning meals.']);
  // A yes is remembered too.
  offers.recordOffer({ kind: 'asked', key: 'idea:plant-diary', text: 'A plant diary?', proactive: false });
  offers.recordAnswer('idea:plant-diary', true);
  assert.equal(offers.offers().find((o) => o.key === 'idea:plant-diary').answer, 'yes');
});

test('"what could you build me?": ideas from gaps and needs, never a declined one; yes and no are remembered', async () => {
  offers.recordAnswer('idea:mood-diary', false, { text: 'A mood diary' });
  gaps.logGap({ kind: 'cant-do', text: 'Can you remind me what I cooked last week?' });
  let prompt = '';
  gaps.ideator.ask = async (o) => {
    prompt = o.prompt;
    return {
      ideas: [
        { title: 'Mood diary', say: 'I could keep a little mood diary for you.', request: 'A mood diary app.', kind: 'app' },
        { title: 'Recipe memory', say: 'I could remember what you cook each week.', request: 'An ability that keeps her weekly recipes and answers what she cooked.', kind: 'ability', for: 'me' },
        { title: 'Tea timer', say: 'Shall I make a tea timer?', request: 'A cosy tea timer app.', kind: 'app' },
      ],
    };
  };
  const ideas = await gaps.ideasFor({ n: 3 });
  assert.match(prompt, /remind me what I cooked/);
  assert.match(prompt, /A mood diary/, 'declined ideas are named so they are avoided');
  assert.deepEqual(
    ideas.map((x) => x.title),
    ['Recipe memory', 'Tea timer'],
  );
  assert.equal(ideas[0].for, 'me');
  assert.equal(offers.canOffer(), true, 'asked-for ideas do not use up the week');
  // She says no to one (by id), yes to the other (by building it).
  gaps.declineIdea({ id: ideas[1].id });
  assert.equal(offers.wasDeclined(ideas[1].key), true);
  assert.equal(gaps.acceptedByRequest('An ability that keeps her weekly recipes and answers what she cooked.').key, ideas[0].key);
  assert.equal(offers.offers().findLast((o) => o.key === ideas[0].key).answer, 'yes');
  // Through his tools: skill_ideas with declined.
  const r = await brain.executeTool('skill_ideas', { declined: 'the tea timer' });
  assert.equal(r.ok, true);
});

test('recurring needs: weekly, only things seen at least twice', async () => {
  const now = Date.now();
  for (let i = 0; i < 4; i++) memory.addTurn('user', `What should I cook this Sunday? I never know (${i})`, { via: 'text', newTurn: true });
  for (let i = 0; i < 3; i++) memory.addTurn('user', `random chat ${i}`, { via: 'text', newTurn: true });
  gaps.spotter.ask = async () => ({ needs: [{ text: 'Needs a dinner idea most Sundays', evidence: 'four Sundays', times: 4 }, { text: 'Once-off thing', times: 1 }] });
  const found = await gaps.spotPatterns({ now });
  assert.deepEqual(
    found.map((n) => n.text),
    ['Needs a dinner idea most Sundays'],
  );
  assert.equal(await gaps.spotPatterns({ now: now + DAY }), null, 'once a week');
  assert.match(gaps.ideaMaterial(), /dinner idea most Sundays/);
});

test('nightly intentions: short, safe, at most one offer and only when the week allows', () => {
  const raw = [
    { kind: 'ask', text: 'Ask how the talk with Dana went.' },
    { kind: 'mention', text: "Mention Emma's visit is in ten days 🎉" },
    { kind: 'kind', text: 'Wish her luck before the vet.' },
    { kind: 'offer', text: 'Offer a recipe box for Sundays.', about: 'recipe box' },
    { kind: 'offer', text: 'Offer a second thing.', about: 'second thing' },
    { kind: 'nonsense', text: 'Should be dropped.' },
    { kind: 'ask', text: 'hi' },
  ];
  const day = '2026-12-10';
  const items = reflect.cleanIntentions(raw, { day, tz: 'America/Chicago', offerAllowed: true });
  assert.deepEqual(
    items.map((x) => x.kind),
    ['ask', 'mention', 'kind', 'offer'],
  );
  assert.ok(!items[1].text.includes('🎉'));
  assert.equal(items[0].from, '2026-12-10T11:00:00.000Z', 'from 5 am her time');
  assert.equal(items[0].expires, '2026-12-12T10:00:00.000Z', 'a question lasts two days');
  assert.equal(items[1].expires, '2026-12-11T10:00:00.000Z', 'a mention is for today');
  assert.ok(!reflect.cleanIntentions(raw, { day, tz: 'America/Chicago', offerAllowed: false }).some((x) => x.kind === 'offer'));
  offers.recordAnswer('idea:recipe-box', false, { text: 'recipe box' });
  assert.ok(!reflect.cleanIntentions(raw, { day, tz: 'America/Chicago', offerAllowed: true }).some((x) => x.about === 'recipe box'));
});

test('the nightly reflection writes intentions that feed the day, and an offer made counts as the week\'s', async () => {
  lifemap.distiller.patch = async () => ({ upsert: [] });
  gaps.spotter.ask = async () => ({ needs: [] });
  let prompt = '';
  reflect.reflector.ask = async (o) => {
    prompt = o.prompt;
    return { reflection: 'A full day; she seemed tired but proud.', intentions: [{ kind: 'ask', text: 'Ask how her run felt.' }, { kind: 'offer', text: 'Offer a little run log.', about: 'run log' }] };
  };
  const r = await reflect.reflectNightly();
  assert.match(prompt, /Write a short private reflection/);
  assert.match(prompt, /"offer"/, 'an offer may be planned while the week is free');
  assert.equal(r.items.length, 2);
  // (today's intentions start at 5 am her time: look just after, so the test passes at any hour)
  assert.match(reflect.intentionsLine({ now: Date.parse(r.items[0].from) + 60_000 }), /Ask: Ask how her run felt\./);
  const offer = r.items.find((x) => x.kind === 'offer');
  reflect.markUsed([offer.id]);
  assert.equal(offers.canOffer(), false);
  assert.ok(!reflect.activeIntentions().some((x) => x.id === offer.id));
  // With the week used up, the next reflection may not plan an offer.
  await reflect.reflectNightly();
  assert.doesNotMatch(prompt, /"offer"/);
});

test('after a conversation: life map, review, intentions used, unserved requests logged, answers to offers', async () => {
  fs.writeFileSync(env.file('intentions.json'), JSON.stringify({ day: 'x', items: [{ id: 'iabc', kind: 'ask', text: 'Ask about pottery.', from: new Date(Date.now() - 3600_000).toISOString(), expires: new Date(Date.now() + DAY).toISOString(), used: false }] }));
  offers.recordOffer({ kind: 'weekly-idea', key: 'idea:tea-timer', text: 'Shall I make you a tea timer?' });
  let mapCalls = 0;
  lifemap.distiller.patch = async () => {
    mapCalls++;
    return { upsert: [{ section: 'routines', name: 'Pottery on Thursdays' }] };
  };
  talkbook.reviewer.review = async () => ({ notes: ['Keep pottery chat light and curious.'], topic: 'pottery and tea', used: ['iabc'], unserved: ['book a pottery class online'], declined: ['the tea timer'], accepted: [] });
  loops.finder.find = async () => [];
  memory.addTurn('user', 'Pottery was lovely today, I made a wonky mug and I adored it.', { via: 'voice', newTurn: true });
  memory.addTurn('bear', 'A wonky mug has character!', { via: 'voice', newTurn: true });
  memory.addTurn('user', 'Can you book me into the next class online?', { via: 'voice', newTurn: true });
  memory.addTurn('bear', "I can't book things online, but I can remind you to.", { via: 'voice', newTurn: true });
  await loops.conversationEnded();
  assert.equal(mapCalls, 1);
  assert.ok(lifemap.lifemap().routines.some((x) => x.name === 'Pottery on Thursdays'));
  assert.ok(talkbook.talkNotes().some((n) => n.text.startsWith('Keep pottery chat')));
  assert.equal(reflect.activeIntentions().length, 0, 'the question was asked');
  assert.ok(gaps.gaps().some((g) => g.kind === 'unserved' && /pottery class/.test(g.text)));
  assert.equal(offers.wasDeclined('idea:tea-timer'), true);
  assert.equal(talkbook.lastTopic().text, 'pottery and tea');
});

test('typed chats end on a timer, which evals can switch off', () => {
  loops.conversationEnd.disabled = true;
  loops.noteTypedTurn(10);
  loops.conversationEnd.disabled = false;
  assert.equal(typeof loops.onConversationEnd(() => {}), 'function');
});
