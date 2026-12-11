// The everyday helpers: messages to send, calendar events, places, timers, sounds, interpreter mode
// (server/handy.js, timers.js), his phone call (moments.js), and research (research.js), with no network.
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';

// A little budget, so research may start (its model calls are stand-ins here).
const env = isolate('everyday', { config: { ...QUIET_CONFIG, budget: { dailyUsd: 5, perBuildUsd: 0.05 } } });
mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.parse('2026-12-10T18:00:00Z') });
after(() => {
  mock.timers.reset();
  env.cleanup();
});

const moments = await load('server/moments.js');
const handy = await load('server/handy.js');
const timers = await load('server/timers.js');
const research = await load('server/research.js');
const brain = await load('server/brain.js');

let live = 0;
const notes = [];
const events = [];
moments.initMoments({ apps: () => 1, live: () => live, broadcast: (event, data) => events.push({ event, data }), note: (t) => notes.push(t) });
timers.initTimers();

const fxs = [];
const fx = (e) => fxs.push(e);

test('compose_message puts a message card on her screen and never claims it was sent', async () => {
  const r = await handy.runHandyTool('compose_message', { to: 'Emma', text: "I'll pick you up from the airport at 6!", via: 'text' }, fx);
  assert.equal(r.ok, true);
  assert.match(r.note, /she .*taps send/i);
  const m = fxs.at(-1);
  assert.equal(m.type, 'media');
  assert.equal(m.item.kind, 'message');
  assert.equal(m.item.card.to, 'Emma');
  assert.equal(m.item.card.via, 'text');
  assert.match(m.text, /for her to send to Emma/);
  assert.equal((await handy.runHandyTool('compose_message', { to: 'Emma' }, fx)).ok, false);
});

test('add_to_calendar builds a Google Calendar link and an .ics file in her time zone', async () => {
  const r = await handy.runHandyTool('add_to_calendar', { title: "Dinner at Lucia's", start: '2026-12-11T19:00', minutes: 90, place: "Lucia's" }, fx);
  assert.equal(r.ok, true);
  assert.equal(r.when, 'Friday, December 11 at 7:00 PM to 8:30 PM'); // her units are American, so her dates are too
  const item = fxs.at(-1).item;
  assert.equal(item.kind, 'event');
  const u = new URL(item.card.google);
  assert.equal(u.hostname, 'calendar.google.com');
  assert.equal(u.searchParams.get('action'), 'TEMPLATE');
  assert.equal(u.searchParams.get('dates'), '20261211T190000/20261211T203000');
  assert.ok(u.searchParams.get('ctz'));
  assert.equal(item.files[0].name, 'event.ics');
  const allDay = await handy.runHandyTool('add_to_calendar', { title: 'Mum visits', start: '2026-12-20' }, fx);
  assert.match(allDay.when, /all day/);
  assert.equal(new URL(fxs.at(-1).item.card.google).searchParams.get('dates'), '20261220/20261221');
  assert.equal((await handy.runHandyTool('add_to_calendar', { title: 'x', start: 'tomorrow' }, fx)).ok, false);
  assert.equal((await handy.runHandyTool('add_to_calendar', { title: 'x', start: '2026-02-30T10:00' }, fx)).ok, false);
});

test('find_places reads Google Places and gives open-now, hours and a directions link', async () => {
  process.env.GOOGLE_PLACES_KEY = 'test-key';
  let sent;
  const fetchImpl = async (url, opts) => {
    sent = { url, opts };
    return new Response(
      JSON.stringify({
        places: [
          {
            id: 'abc',
            displayName: { text: "Lucia's" },
            formattedAddress: '1 High St',
            rating: 4.6,
            userRatingCount: 812,
            priceLevel: 'PRICE_LEVEL_MODERATE',
            currentOpeningHours: { openNow: true, weekdayDescriptions: ['Monday: 5–10 PM', 'Tuesday: 5–10 PM', 'Wednesday: 5–10 PM', 'Thursday: 5–10 PM', 'Friday: 5–11 PM', 'Saturday: 5–11 PM', 'Sunday: Closed'] },
            nationalPhoneNumber: '(555) 010-2030',
            websiteUri: 'https://lucias.example',
            googleMapsUri: 'https://maps.google.com/?cid=1',
            primaryTypeDisplayName: { text: 'Italian Restaurant' },
            location: { latitude: 41.8790123456, longitude: -87.6301234567 },
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  const r = await handy.findPlaces({ query: 'Italian restaurant', open_now: true }, { fetchImpl });
  assert.equal(sent.opts.headers['X-Goog-Api-Key'], 'test-key');
  assert.equal(JSON.parse(sent.opts.body).openNow, true);
  assert.equal(r.answer.places[0].open_now, true);
  assert.equal(r.answer.places[0].hours_today, '5–10 PM'); // a Thursday where she lives
  const p = r.item.card.places[0];
  assert.match(p.directions, /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=/);
  assert.equal(p.price, 'Moderate');
  assert.deepEqual([p.lat, p.lng], [41.879012, -87.630123], 'where it is, for the map on her card');
  assert.match(sent.opts.headers['X-Goog-FieldMask'], /places\.location/);
  assert.ok(handy.handyDeclarations().some((d) => d.name === 'find_places'));
  delete process.env.GOOGLE_PLACES_KEY;
  assert.ok(!handy.handyDeclarations().some((d) => d.name === 'find_places'), 'no key, no tool');
  assert.equal((await handy.findPlaces({ query: 'x' })).ok, false);
});

test('a timer counts down, chimes on her screen, and he tells her out loud when they are talking', async () => {
  events.length = 0;
  const r = timers.setTimer({ minutes: 10, label: 'Pasta' });
  assert.equal(r.ok, true);
  assert.equal(r.length, '10 minutes');
  assert.equal(events.at(-1).event, 'timers');
  assert.equal(events.at(-1).data[0].label, 'pasta');
  assert.match(timers.listTimers().timers[0].left, /10 minutes/);
  live = 1;
  mock.timers.tick(10 * 60_000);
  assert.ok(events.some((e) => e.event === 'timer_done' && e.data.label === 'pasta'));
  assert.match(notes.at(-1), /pasta timer just finished/);
  assert.equal(timers.listTimers().timers.length, 0);
  live = 0;
});

test('timers can be cancelled by label or id, and limits hold', () => {
  const a = timers.setTimer({ seconds: 90, label: 'eggs' });
  timers.setTimer({ minutes: 5, label: 'tea' });
  assert.equal(timers.cancelTimer({ label: 'eggs' }).ok, true);
  assert.equal(timers.cancelTimer({ id: a.id }).ok, false);
  assert.equal(timers.listTimers().timers.length, 1);
  assert.equal(timers.setTimer({ minutes: 0 }).ok, false);
  assert.equal(timers.setTimer({ minutes: 60 * 25 }).ok, false);
  assert.equal(timers.cancelTimer({}).ok, true, 'the only one running');
  assert.equal(timers.cancelTimer({}).ok, false);
});

test('play_sound and translator tell her screen what to do', async () => {
  fxs.length = 0;
  assert.equal((await handy.runHandyTool('play_sound', { sound: 'rain', minutes: 30 }, fx)).playing, 'rain');
  assert.deepEqual(fxs.at(-1), { type: 'sound', sound: 'rain', minutes: 30 });
  assert.equal((await handy.runHandyTool('play_sound', { sound: 'kazoo' }, fx)).ok, false);
  await handy.runHandyTool('play_sound', { stop: true }, fx);
  assert.equal(fxs.at(-1).stop, true);
  const t = await handy.runHandyTool('translator', { language: 'Spanish' }, fx);
  assert.match(t.note, /English and Spanish/);
  assert.deepEqual(fxs.at(-1), { type: 'translator', on: true, language: 'Spanish' });
  await handy.runHandyTool('translator', { stop: true }, fx);
  assert.equal(fxs.at(-1).on, false);
});

test('a planned call rings her phone, and answering it gives him the reason', async () => {
  events.length = 0;
  const r = await brain.executeTool('schedule_moment', { when: '2026-12-11T09:00', text: 'Good luck with the interview!', call: true });
  assert.equal(r.ok, true, JSON.stringify(r));
  const how = await moments.deliver({ kind: 'call', text: 'Good luck with the interview!' });
  assert.equal(how, 'app');
  const ev = events.find((e) => e.event === 'call');
  assert.ok(ev, 'her open app shows the incoming call');
  assert.equal(moments.callItem(ev.data.id).text, 'Good luck with the interview!');
  assert.ok(moments.unseen().some((x) => x.id === ev.data.id), 'unanswered, it waits as a missed call');
  moments.callItem(ev.data.id, { answered: true });
  assert.ok(!moments.unseen().some((x) => x.id === ev.data.id), 'answered, it is seen');
  assert.equal(moments.callItem('nope'), null);
  // In a voice chat already, he just says it.
  live = 1;
  assert.equal(await moments.deliver({ kind: 'call', text: 'Hello again' }), 'voice');
  live = 0;
});

test('research plans searches, writes a report with numbered sources, and tells her when it is ready', async () => {
  const calls = [];
  research.researchHooks.generate = async (req) => {
    calls.push(req);
    const text = req.config?.responseMimeType
      ? JSON.stringify({ searches: ['best prams 2026', 'pram prices', 'pram safety recalls'] })
      : req.config?.tools
        ? `Notes about ${req.contents[0].parts[0].text.split('about: ')[1]}`
        : 'SUMMARY: The Bugaboo Fox 5 is the best all-rounder, and the Joolz Day+ is the best value.\n# Choosing a pram\n**In short:** go for the Fox 5 [1].\n## Options\n| Pram | Price |\n|---|---|\n| Fox 5 | £1,100 [1] |\n';
    return {
      candidates: [{ content: { parts: [{ text }] }, groundingMetadata: req.config?.tools ? { groundingChunks: [{ web: { uri: 'https://example.com/prams', title: 'Pram guide' } }], webSearchQueries: ['prams'] } : undefined }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 },
    };
  };
  const done = new Promise((ok) => (research.researchHooks.done = ok));
  events.length = 0;
  const r = research.startResearch({ question: 'Which pram should we get? Budget about £1,200.' });
  assert.equal(r.ok, true);
  assert.equal(r.started, true);
  const item = await done;
  await new Promise((ok) => setImmediate(ok));
  assert.equal(item.kind, 'report');
  assert.equal(item.card.title, 'Choosing a pram');
  assert.match(item.card.summary, /Bugaboo Fox 5/);
  assert.equal(item.card.sources.length, 1, 'one source, numbered once across searches');
  assert.equal(calls.filter((c) => c.config?.tools).length, 3);
  assert.ok(events.some((e) => e.event === 'media' && e.data.item.kind === 'report'));
  assert.ok(events.some((e) => e.event === 'moment' && /finished looking into/.test(e.data.text)));
  assert.equal(research.startResearch({}).ok, false);
});

test('every new tool is declared for both typed chat and voice, and research never blocks a voice chat', () => {
  const names = (mode) => brain.tools(mode)[0].functionDeclarations.map((d) => d.name);
  for (const mode of ['text', 'live']) for (const n of ['compose_message', 'add_to_calendar', 'timer', 'play_sound', 'translator', 'make_document', 'research']) assert.ok(names(mode).includes(n), `${n} in ${mode}`);
  assert.equal(brain.tools('live')[0].functionDeclarations.find((d) => d.name === 'research').behavior, 'NON_BLOCKING');
  const persona = brain.personaParts('text').stable;
  assert.match(persona, /compose_message/);
  assert.match(persona, /Never say you sent, booked or saved something/);
});
