// His map of her life: merging the model's patches (same person by name, her own entries win, removed things
// stay out), keeping every section bounded, letting past things fade, her edits in the journal, and what
// comes up as "relevant now". The model that writes patches is stubbed.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isolate, load } from './helpers/env.mjs';

const env = isolate('lifemap', {
  config: {
    herName: 'Sam',
    timezone: 'America/Chicago',
    budget: { dailyUsd: 1, perBuildUsd: 0.05 },
    proactive: { morning: false, checkins: false, ideas: false, outfits: false, bedtime: false, morningAt: '08:30' },
    keepAwake: false,
  },
});
after(() => env.cleanup());

const lm = await load('server/lifemap.js');
const memory = await load('server/memory.js');
const TZ = 'America/Chicago';
const DAY = 86400_000;
const dayIn = (n, now = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now + n * DAY));

beforeEach(() => {
  fs.rmSync(env.file('lifemap.json'), { force: true });
});

test('a patch adds people, places and dates, cleaned and dated', () => {
  const r = lm.mergeLifemap(lm.emptyMap(), {
    upsert: [
      { section: 'people', name: 'Emma', relation: 'sister', note: 'Lives in Denver; loves ice skating.' },
      { section: 'places', name: 'Lakeside Animal Clinic', note: "Biscuit's vet" },
      { section: 'dates', name: "Mum's knee surgery", date: dayIn(28) },
      { section: 'dates', name: 'Bad date', date: 'next Tuesday' },
      { section: 'nonsense', name: 'Ignored' },
      { section: 'people', name: 'x' },
    ],
  });
  assert.equal(r.added, 4);
  assert.equal(r.map.people[0].relation, 'sister');
  assert.equal(r.map.people[0].by, 'bear');
  assert.equal(r.map.dates.find((d) => d.name === 'Bad date').date, undefined, 'dates must be YYYY-MM-DD or --MM-DD');
  assert.ok(r.map.people[0].id.startsWith('l'));
});

test('the same person is merged, by name or by id; a longer name is kept', () => {
  let m = lm.mergeLifemap(lm.emptyMap(), { upsert: [{ section: 'people', name: 'Emma Rivera', relation: 'sister' }] }).map;
  const id = m.people[0].id;
  let r = lm.mergeLifemap(m, { upsert: [{ section: 'people', name: 'Emma', note: 'Visiting soon.' }] });
  assert.equal(r.added, 0);
  assert.equal(r.updated, 1);
  assert.equal(r.map.people.length, 1);
  assert.equal(r.map.people[0].name, 'Emma Rivera');
  assert.equal(r.map.people[0].note, 'Visiting soon.');
  r = lm.mergeLifemap(r.map, { upsert: [{ section: 'people', id, name: 'Em', note: 'Arrives Friday.' }] });
  assert.equal(r.map.people.length, 1);
  assert.equal(r.map.people[0].note, 'Arrives Friday.');
  // "Mum" and "my mum" are the same; "Emma" and "Emmanuel" are not.
  m = lm.mergeLifemap(lm.emptyMap(), { upsert: [{ section: 'people', name: 'Mum' }, { section: 'people', name: 'my mum', note: 'Lives alone.' }, { section: 'people', name: 'Emmanuel' }, { section: 'people', name: 'Emma' }] }).map;
  assert.deepEqual(
    m.people.map((p) => p.name),
    ['Mum', 'Emmanuel', 'Emma'],
  );
});

test("her own entries win: the model can't overwrite or remove them", () => {
  let m = lm.mergeLifemap(lm.emptyMap(), { upsert: [{ section: 'people', name: 'Priya', note: 'Best friend since uni.' }] }, { by: 'her' }).map;
  const id = m.people[0].id;
  const r = lm.mergeLifemap(m, { upsert: [{ section: 'people', name: 'Priya', note: 'A colleague.' }], remove: [{ section: 'people', id }] });
  assert.equal(r.map.people.length, 1);
  assert.equal(r.map.people[0].note, 'Best friend since uni.');
  assert.equal(r.removed, 0);
});

test('the model removes his own items by id', () => {
  const m = lm.mergeLifemap(lm.emptyMap(), { upsert: [{ section: 'concerns', name: 'Job decision', note: 'Torn between two offers.' }] }).map;
  const r = lm.mergeLifemap(m, { remove: [{ section: 'concerns', id: m.concerns[0].id }, { section: 'concerns', id: 'lnope' }] });
  assert.equal(r.removed, 1);
  assert.equal(r.map.concerns.length, 0);
});

test('every section stays within its bound, her items first, then the most recently mentioned', () => {
  let m = lm.emptyMap();
  const t0 = Date.now() - 100 * 60_000;
  m = lm.mergeLifemap(m, { upsert: [{ section: 'people', name: 'Herfriend Zed' }] }, { by: 'her', now: t0 }).map;
  for (let i = 0; i < 50; i++) m = lm.mergeLifemap(m, { upsert: [{ section: 'people', name: `Person${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}` }] }, { now: t0 + (i + 1) * 60_000 }).map;
  assert.equal(m.people.length, lm.SECTIONS.people.max);
  assert.ok(m.people.some((p) => p.name === 'Herfriend Zed'), 'hers stays');
  assert.ok(!m.people.some((p) => p.name === 'PersonAA'), 'the oldest of his go');
  assert.ok(m.people.some((p) => p.name === 'PersonXB'), 'the newest stay');
  // Concerns are small.
  for (let i = 0; i < 20; i++) m = lm.mergeLifemap(m, { upsert: [{ section: 'concerns', name: `Worry number ${i} about thing ${i * 7}` }] }).map;
  assert.ok(m.concerns.length <= lm.SECTIONS.concerns.max);
});

test('past things fade: trips that happened, old dates, worries not mentioned for weeks', () => {
  const now = Date.now();
  const m = lm.emptyMap();
  m.forward.push({ id: 'l1', name: 'Lisbon trip', date: dayIn(-5), by: 'bear' }, { id: 'l2', name: 'Concert', date: dayIn(3), by: 'bear' });
  m.dates.push({ id: 'l3', name: 'Dentist', date: dayIn(-10), by: 'bear' }, { id: 'l4', name: "Priya's birthday", date: '--03-14', by: 'bear' }, { id: 'l5', name: 'Her own old date', date: dayIn(-30), by: 'her' });
  m.concerns.push({ id: 'l6', name: 'Old worry', by: 'bear', lastMentioned: new Date(now - 60 * DAY).toISOString() }, { id: 'l7', name: 'New worry', by: 'bear', lastMentioned: new Date(now).toISOString() });
  lm.tidy(m, { now });
  assert.deepEqual(
    m.forward.map((x) => x.name),
    ['Concert'],
  );
  assert.deepEqual(
    m.dates.map((x) => x.name),
    ["Priya's birthday", 'Her own old date'],
  );
  assert.deepEqual(
    m.concerns.map((x) => x.name),
    ['New worry'],
  );
});

test('her edits in the journal: add, correct, remove (and removed things stay out)', () => {
  let r = lm.addItem('people', { name: 'Jonah', relation: 'friend', note: 'Runs with her.' });
  assert.equal(r.ok, true);
  const jonah = r.map.sections.find((s) => s.id === 'people').items[0];
  assert.equal(jonah.by, 'her');
  r = lm.editItem('people', jonah.id, { note: 'Training for the same race.' });
  assert.equal(r.map.sections.find((s) => s.id === 'people').items[0].note, 'Training for the same race.');
  assert.equal(lm.editItem('people', 'lmissing', { note: 'x' }).status, 404);
  assert.equal(lm.addItem('nope', { name: 'x y' }).status, 400);
  assert.equal(lm.addItem('people', { name: ' ' }).status, 400);
  // His own item, removed by her, is never added back by the model.
  const m = lm.mergeLifemap(lm.lifemap(), { upsert: [{ section: 'places', name: 'Old gym' }] }).map;
  fs.writeFileSync(env.file('lifemap.json'), JSON.stringify(m));
  const gym = lm.lifemap().places[0];
  assert.equal(lm.removeItem('places', gym.id).ok, true);
  const again = lm.mergeLifemap(lm.lifemap(), { upsert: [{ section: 'places', name: 'Old gym', note: 'back' }] });
  assert.equal(again.added, 0);
  // ...but she may add it back herself.
  assert.equal(lm.addItem('places', { name: 'Old gym' }).ok, true);
  assert.equal(lm.lifemap().places.length, 1);
  // The public shape has every section, in order.
  assert.deepEqual(
    lm.publicMap().sections.map((s) => s.id),
    Object.keys(lm.SECTIONS),
  );
});

test('what matters now: dates in the next two weeks, worries, goals, today\'s routines, people she names', () => {
  const now = Date.now();
  const wd = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'long' }).format(new Date(now));
  const m = lm.emptyMap();
  m.dates.push({ id: 'l1', name: 'Vet checkup for Biscuit', date: dayIn(2), by: 'bear' }, { id: 'l2', name: 'Far away thing', date: dayIn(60), by: 'bear' });
  m.concerns.push({ id: 'l3', name: 'Job decision', note: 'Northwind or stay', by: 'bear', lastMentioned: new Date(now).toISOString() });
  m.routines.push({ id: 'l4', name: `Pottery class every ${wd}`, by: 'bear' }, { id: 'l5', name: 'Never-day routine on Someday', by: 'bear' });
  m.people.push({ id: 'l6', name: 'Emma', relation: 'sister', note: 'Lives in Denver.', by: 'bear' }, { id: 'l7', name: 'Dana', relation: 'manager', by: 'bear' });
  fs.writeFileSync(env.file('lifemap.json'), JSON.stringify(m));
  const h = lm.highlights({ text: "What should I cook when Emma comes?", now });
  assert.ok(h.some((l) => l.startsWith('Coming up: Vet checkup for Biscuit') && /in 2 days/.test(l)));
  assert.ok(!h.some((l) => l.includes('Far away')));
  assert.ok(h.some((l) => l.startsWith('On her mind: Job decision')));
  assert.ok(h.some((l) => l.startsWith('Routine today: Pottery')));
  assert.ok(h.some((l) => l.startsWith('Person: Emma, sister')));
  assert.ok(!h.some((l) => l.includes('Dana')), 'only the people she names');
  assert.ok(h.length <= 9);
  assert.equal(lm.daysUntil(dayIn(2)), 2);
  assert.ok(lm.daysUntil('--01-01') >= 0);
});

test('updates from conversations: only when there is something new, through the model, cursor moves on', async () => {
  let prompts = [];
  lm.distiller.patch = async ({ prompt }) => {
    prompts.push(prompt);
    return { upsert: [{ section: 'forward', name: 'Emma visiting', date: dayIn(10), note: 'Ice skating planned.' }] };
  };
  memory.addTurn('user', 'hi', { via: 'text', newTurn: true });
  assert.deepEqual(await lm.updateLifemap(), { skipped: true });
  assert.equal(prompts.length, 0);
  memory.addTurn('user', 'Emma is coming to visit in ten days and we are going ice skating!', { via: 'text', newTurn: true });
  memory.addTurn('bear', 'Oh, lovely!', { via: 'text', newTurn: true });
  const r = await lm.updateLifemap();
  assert.equal(r.added, 1);
  assert.match(prompts[0], /Emma is coming to visit/);
  assert.equal(lm.lifemap().forward[0].name, 'Emma visiting');
  assert.ok(lm.lifemap().cursor);
  // Nothing new since: skipped.
  assert.deepEqual(await lm.updateLifemap(), { skipped: true });
  // Nightly looks at memories too, even with no new chat.
  prompts = [];
  await lm.updateLifemap({ nightly: true });
  assert.match(prompts[0], /What he remembers about her/);
  assert.match(lm.lifemapBrief({ withIds: true }), /\[l[a-z0-9]+\] Emma visiting/);
});
