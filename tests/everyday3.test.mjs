// Everyday help, round 3: birthdays (life map and Google Contacts), pictures from Google Photos, receipts and
// spending, her to-do list kept in step with Google Tasks, and language practice. Google and the models are
// faked; no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';

const env = isolate('everyday3', { config: { ...QUIET_CONFIG, timezone: 'America/Chicago' } });
// Her Google account, connected with every permission (fake tokens).
process.env.GOOGLE_OAUTH_CLIENT_ID = 'test-client';
process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'test-secret';
const ALL_SCOPES = 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/tasks https://www.googleapis.com/auth/contacts.readonly https://www.googleapis.com/auth/photospicker.mediaitems.readonly';
const token = (scope) => fs.writeFileSync(env.file('google.json'), JSON.stringify({ refresh_token: 'r', access_token: 'a', expires: Date.now() + 3600_000, scope, email: 'sam@example.com' }));
token(ALL_SCOPES);

const google = await load('server/google.js');
const birthdays = await load('server/birthdays.js');
const photos = await load('server/photos.js');
const spending = await load('server/spending.js');
const lists = await load('server/lists.js');
const gtasks = await load('server/gtasks.js');
const modes = await load('server/modes.js');
const study = await load('server/study.js');
const practice = await load('server/practice.js');
const memory = await load('server/memory.js');
const gemini = await load('server/gemini.js');
const brain = await load('server/brain.js');

const at = (iso) => Date.parse(iso);

test('her Google account: the new permissions show, and an older sign-in asks to connect once more', () => {
  const st = google.googleStatus();
  assert.equal(st.tasks && st.contacts && st.photos, true);
  assert.equal(st.more, false);
  token('openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file');
  const old = google.googleStatus();
  assert.equal(old.more, true);
  assert.equal(old.tasks, false);
  assert.ok(!brain.tools('text')[0].functionDeclarations.some((d) => d.name === 'link_google_tasks'), 'no Google Tasks tool without the permission');
  token(ALL_SCOPES);
  const names = brain.tools('text')[0].functionDeclarations.map((d) => d.name);
  for (const n of ['save_place', 'remind_at_place', 'place_reminders', 'birthdays', 'add_spending', 'spending', 'link_google_tasks']) assert.ok(names.includes(n), n);
  assert.equal(new Set(names).size, names.length, 'no tool twice');
});

// ---------- birthdays ----------
test('birthdays from his map of her life: a week before (gift ideas) and on the day (a message), once each', async () => {
  fs.writeFileSync(
    env.file('lifemap.json'),
    JSON.stringify({
      people: [{ id: 'p1', name: 'Mum', relation: 'mother', date: '--03-15' }],
      dates: [
        { id: 'd1', name: "Jake's birthday", date: '--03-10' },
        { id: 'd2', name: 'Our anniversary', date: '--04-01' },
        { id: 'd3', name: 'Driving test', date: '2026-03-09' },
      ],
    }),
  );
  const days = birthdays.peopleDays();
  assert.deepEqual(days.map((d) => `${d.who}|${d.what}`).sort(), ['Jake|birthday', 'Mum|birthday', 'Our|anniversary'].sort(), 'a one-off date is not a birthday');
  const sent = [];
  birthdays.birthdayHooks.deliver = async (n) => void sent.push(n);
  birthdays.birthdayHooks.now = () => at('2026-03-08T15:00:00Z'); // 09:00 in Chicago
  await birthdays.birthdayTick();
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /^Mum's birthday is a week from today \(Sunday, Mar 15\)\. Want some gift ideas/);
  assert.deepEqual(sent[0].action, { type: 'ask', label: 'Gift ideas', text: 'Some gift ideas for Mum?' });
  await birthdays.birthdayTick();
  assert.equal(sent.length, 1, 'once');
  birthdays.birthdayHooks.now = () => at('2026-03-10T15:00:00Z');
  await birthdays.birthdayTick();
  assert.equal(sent.at(-1).text, "It's Jake's birthday today. Want me to help you write them a message?");
  assert.equal(sent.at(-1).action.text, 'Help me write a birthday message to Jake');
  const card = birthdays.birthdayCard();
  assert.equal(card.kind, 'people');
  assert.deepEqual(card.items.map((i) => i.text), ["Jake's birthday", "Mum's birthday"]);
  assert.equal(card.items[0].sub, 'today');
  birthdays.birthdaySettings({ remind: false });
  birthdays.birthdayHooks.now = () => at('2026-03-25T15:00:00Z');
  assert.deepEqual(await birthdays.birthdayTick(), [], 'off: nothing');
  birthdays.birthdaySettings({ remind: true });
  await birthdays.birthdayTick();
  assert.equal(sent.at(-1).text, 'Our anniversary is a week from today (Wednesday, Apr 1). Want some gift ideas, or a reminder to send a card?');
});

test('Google Contacts: only names and birthdays come in; reminders for the starred and the close, unless every one is on', async () => {
  const asked = [];
  birthdays.birthdayHooks.gapi = async (url) => {
    asked.push(url);
    if (!url.includes('pageToken'))
      return {
        connections: [
          { names: [{ displayName: 'Ana Lopez' }], birthdays: [{ date: { month: 3, day: 27 } }], memberships: [{ contactGroupMembership: { contactGroupResourceName: 'contactGroups/starred' } }], emailAddresses: [{ value: 'ana@example.com' }] },
          { names: [{ displayName: 'Bob from work' }], birthdays: [{ date: { year: 1990, month: 3, day: 26 } }] },
          { names: [{ displayName: 'No Birthday' }] },
          { names: [{ displayName: 'Mum Smith' }], birthdays: [{ date: { month: 3, day: 15 } }] },
        ],
        nextPageToken: 'p2',
      };
    return { connections: [{ names: [{ displayName: 'Cleo' }], birthdays: [{ date: { month: 12, day: 1 } }] }] };
  };
  const r = await birthdays.importContacts();
  assert.deepEqual([r.ok, r.count, r.starred], [true, 4, 1]);
  assert.match(asked[0], /personFields=names,birthdays,memberships/);
  const kept = env.readJSON('birthdays.json').contacts;
  assert.deepEqual(kept.find((c) => c.name === 'Ana Lopez'), { name: 'Ana Lopez', date: '--03-27', starred: true }, 'nothing else about her contacts is kept');
  const days = birthdays.peopleDays();
  assert.equal(days.filter((d) => /^Mum/.test(d.who)).length, 1, 'the life map and her contacts agree on Mum: once');
  birthdays.birthdayHooks.now = () => at('2026-03-25T15:00:00Z');
  const coming = birthdays.comingDays({ within: 5 }).map((d) => d.who);
  assert.deepEqual(coming, ['Ana Lopez'], 'Bob is not close to her, so no reminder');
  assert.equal(birthdays.birthdayLine(), 'Birthdays coming up (from her contacts): Ana Lopez in 2 days.');
  birthdays.birthdaySettings({ everyone: true });
  assert.deepEqual(birthdays.comingDays({ within: 5 }).map((d) => d.who), ['Bob from work', 'Ana Lopez']);
  birthdays.birthdaySettings({ everyone: false });
  const look = birthdays.runBirthdayTool('birthdays', { name: 'ana' });
  assert.equal(look.found[0].on, 'March 27');
  assert.equal(look.found[0].in_days, 2);
  assert.ok(birthdays.runBirthdayTool('birthdays', {}).coming.some((d) => d.who === 'Bob from work' && d.reminders === false));
  birthdays.birthdaySettings({ forget: true });
  assert.equal(birthdays.birthdayStatus().contacts, 0);
});

// ---------- Google Photos ----------
test('Google Photos: a picker session she picks in; photos come back, videos are left out, and the session goes', async () => {
  const calls = [];
  let picked = false;
  photos.photoHooks.gapi = async (url, o = {}) => {
    calls.push(`${o.method || 'GET'} ${url.replace('https://photospicker.googleapis.com/v1', '')}`);
    if (o.method === 'POST') return { id: 'sess-123456', pickerUri: 'https://photos.google.com/picker/abc', pollingConfig: { pollInterval: '3.5s', timeoutIn: '600s' } };
    if (o.method === 'DELETE') return {};
    if (url.includes('/mediaItems')) return { mediaItems: [{ id: 'm1', type: 'PHOTO', mediaFile: { baseUrl: 'https://lh3.googleusercontent.com/abc', mimeType: 'image/heic' } }, { id: 'm2', type: 'VIDEO', mediaFile: { baseUrl: 'https://lh3.googleusercontent.com/v', mimeType: 'video/mp4' } }, { id: 'm3', type: 'PHOTO', mediaFile: { baseUrl: 'https://evil.example.com/x' } }] };
    return { id: 'sess-123456', mediaItemsSet: picked };
  };
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
  const got = [];
  photos.photoHooks.gfetch = async (url) => {
    got.push(url);
    return new Response(jpeg, { status: 200 });
  };
  const s = await photos.startPick();
  assert.equal(s.ok, true);
  assert.equal(s.url, 'https://photos.google.com/picker/abc/autoclose');
  assert.equal(s.every, 3.5);
  assert.deepEqual(calls[0], 'POST /sessions');
  assert.deepEqual(await photos.pickResult('sess-123456'), { ok: true, waiting: true });
  assert.equal((await photos.pickResult('someone-elses')).status, 404, 'only sessions started here');
  picked = true;
  const r = await photos.pickResult('sess-123456');
  assert.equal(r.pictures.length, 1);
  assert.equal(r.pictures[0].mime, 'image/jpeg');
  assert.equal(r.videos, 1);
  assert.deepEqual(got, ['https://lh3.googleusercontent.com/abc=w2048-h2048'], 'only Google’s own picture addresses, at a sensible size');
  assert.ok(calls.includes('DELETE /sessions/sess-123456'));
  assert.equal((await photos.pickResult('sess-123456')).status, 404, 'gone once used');
  token(ALL_SCOPES.replace(' https://www.googleapis.com/auth/photospicker.mediaitems.readonly', ''));
  assert.match((await photos.startPick()).error, /Connect Google/);
  token(ALL_SCOPES);
});

// ---------- spending ----------
test('receipts: kept once each, with the picture she shared; totals by kind with a chart; a Google Sheet on request', async () => {
  spending.spendingHooks.now = () => at('2026-03-20T18:00:00Z');
  memory.addTurn('user', '[shared a picture]', { via: 'text', newTurn: true, media: ['m-receipt'] });
  const a = spending.addSpending({ merchant: 'Hy-Vee', total: '42.17', currency: '$', date: '2026-03-19', category: 'groceries', from_picture: true });
  assert.ok(a.ok);
  assert.equal(a.kept, 'Hy-Vee, $42.17, 2026-03-19, groceries');
  assert.equal(spending._test.load().items[0].pic, 'm-receipt');
  assert.ok(spending.addSpending({ merchant: 'hy-vee', total: 42.17, currency: 'USD', date: '2026-03-19', category: 'groceries' }).already, 'the same receipt twice is kept once');
  spending.addSpending({ merchant: 'Shell', total: 38, category: 'transport' }); // today, in her usual currency
  spending.addSpending({ merchant: 'Café Diem', total: 6.5, date: '2026-03-02', category: 'eating out' });
  spending.addSpending({ merchant: 'Old', total: 99, date: '2026-02-27', category: 'shopping' });
  assert.equal(spending.addSpending({ merchant: 'x', total: 'free' }).ok, false);
  assert.equal(spending._test.load().items.find((i) => i.merchant === 'Shell').date, '2026-03-20');
  const s = spending.spendingSummary({ period: 'this month' });
  assert.equal(s.count, 3);
  assert.equal(s.totals[0].said, '$86.67');
  assert.deepEqual(s.totals[0].by_kind.map((k) => k.kind), ['groceries', 'transport', 'eating out']);
  assert.equal(spending.spendingSummary({ period: 'last month' }).totals[0].said, '$99.00');
  assert.equal(spending.spendingSummary({ period: 'this week' }).count, 2);
  const shown = [];
  const made = [];
  spending.spendingHooks.sheet = async (o) => (made.push(o), { name: o.title, link: 'https://docs.google.com/spreadsheets/d/x' });
  const r = await spending.runSpendingTool('spending', { period: 'this month', to_google_sheet: true }, (e) => shown.push(e));
  assert.equal(r.totals[0].total, '$86.67');
  assert.deepEqual(shown.map((e) => e.item.kind), ['graphic', 'gfile']);
  assert.deepEqual(made[0].rows[0], ['Date', 'Where', 'Kind', 'Total', 'Currency', 'Note']);
  assert.equal(made[0].rows.length, 4);
  const gone = await spending.runSpendingTool('add_spending', { remove_id: 'last' });
  assert.match(gone.removed, /^Old/);
  assert.equal((await spending.runSpendingTool('spending', { period: 'last month' })).count, 0);
});

// ---------- Google Tasks ----------
test('her to-do list and Google Tasks stay in step both ways; this side wins when both changed', async () => {
  // A small Google Tasks of its own.
  let n = 0;
  const g = { lists: [{ id: 'gl1', title: 'My Tasks' }], tasks: [{ id: 'g-stamps', title: 'Buy stamps', status: 'needsAction' }, { id: 'g-flights', title: 'Book flights', status: 'needsAction' }] };
  const log = [];
  gtasks.gtasksHooks.gapi = async (url, o = {}) => {
    const m = o.method || 'GET';
    const u = url.replace('https://tasks.googleapis.com/tasks/v1', '');
    if (m !== 'GET') log.push(`${m} ${u}`);
    if (u.startsWith('/users/@me/lists')) return { items: g.lists };
    const id = decodeURIComponent(u.split('/tasks/')[1] || '');
    if (m === 'GET') return { items: g.tasks };
    if (m === 'POST') {
      const t = { id: `g-new${++n}`, title: o.body.title, status: o.body.status };
      g.tasks.push(t);
      return t;
    }
    if (m === 'PATCH') {
      Object.assign(g.tasks.find((t) => t.id === id), { title: o.body.title, status: o.body.status });
      return {};
    }
    if (m === 'DELETE') {
      g.tasks = g.tasks.filter((t) => t.id !== id);
      return {};
    }
  };
  lists.runListTool('update_list', { list: 'To-do', add: ['Call the dentist', 'Buy stamps'] });
  const r = await gtasks.linkTasks({ list: 'to-do' });
  assert.ok(r.ok);
  assert.equal(r.google, 'My Tasks');
  const todo = () => lists.findList('To-do');
  assert.deepEqual(todo().items.map((i) => i.text).sort(), ['Book flights', 'Buy stamps', 'Call the dentist']);
  assert.deepEqual(g.tasks.map((t) => t.title).sort(), ['Book flights', 'Buy stamps', 'Call the dentist'], 'the same words on both sides are one thing, not two');
  assert.deepEqual(log, ['POST /lists/gl1/tasks']);
  // Ticked here: done in Google Tasks too.
  lists.runListTool('update_list', { list: 'To-do', tick: ['stamps'] });
  await gtasks.syncTasks();
  assert.equal(g.tasks.find((t) => t.id === 'g-stamps').status, 'completed');
  // Done and deleted over there: the same here.
  g.tasks.find((t) => t.id === 'g-flights').status = 'completed';
  g.tasks = g.tasks.filter((t) => t.title !== 'Call the dentist');
  g.tasks.push({ id: 'g-milk', title: 'Milk', status: 'needsAction' });
  await gtasks.syncTasks();
  assert.equal(todo().items.find((i) => i.text === 'Book flights').done, true);
  assert.ok(!todo().items.some((i) => i.text === 'Call the dentist'));
  assert.ok(todo().items.some((i) => i.text === 'Milk' && !i.done));
  // Taken off here: deleted there.
  lists.runListTool('update_list', { list: 'To-do', remove: ['Milk'] });
  await gtasks.syncTasks();
  assert.ok(!g.tasks.some((t) => t.id === 'g-milk'));
  // Both sides renamed the same thing: this side wins.
  lists.runListTool('update_list', { list: 'To-do', untick: ['stamps'] });
  g.tasks.find((t) => t.id === 'g-stamps').title = 'Buy 10 stamps';
  await gtasks.syncTasks();
  assert.deepEqual(g.tasks.find((t) => t.id === 'g-stamps'), { id: 'g-stamps', title: 'Buy stamps', status: 'needsAction' });
  // Nothing changed: nothing sent.
  const before = log.length;
  await gtasks.syncTasks();
  assert.equal(log.length, before);
  assert.equal(gtasks.tasksLinkStatus().linked, true);
  gtasks.unlinkTasks();
  assert.equal(gtasks.tasksLinkStatus().linked, false);
});

// ---------- language practice ----------
test('language practice: his voice says the words like a native speaker, and new words become quiz cards after', async () => {
  assert.equal(modes.practising(), '');
  // (she started practising ten minutes ago)
  modes.modeHooks.now = () => Date.now() - 10 * 60_000;
  modes.runModeTool('set_mode', { mode: 'language', topic: 'Spanish, beginner' });
  modes.modeHooks.now = () => Date.now();
  assert.equal(modes.practising(), 'Spanish');
  assert.match(modes.modeLine(), /Language practice/);
  assert.match(gemini.speechPrompt('Hola, ¿qué tal?', { accent: 'en-GB', bearName: 'Bear' }), /say Spanish the way a native speaker of it does/);
  const now = Date.now();
  practice.practiceHooks.history = () => [
    { role: 'user', text: 'Hola! Yo soy cansado', at: new Date(now - 4 * 60_000).toISOString() },
    { role: 'bear', text: '¡Hola! Se dice "estoy cansada". ¿Por qué estás cansada?', at: new Date(now - 3 * 60_000).toISOString() },
    { role: 'user', text: 'Trabajo mucho hoy', at: new Date(now - 2 * 60_000).toISOString() },
  ];
  let prompt = '';
  practice.practiceHooks.write = async (o) => ((prompt = o.prompt), JSON.stringify({ language: 'Spanish', cards: [{ q: 'I am tired (a woman)', a: 'estoy cansada' }, { q: 'a lot', a: 'mucho' }, { q: '', a: 'x' }], remember: 'For how you feel right now it is "estoy", not "soy": estoy cansada.' }));
  const notes = [];
  practice.practiceHooks.deliver = async (n) => void notes.push(n);
  const r = await practice.afterPractice({ now });
  assert.equal(r.made, 2);
  assert.match(prompt, /Her: Hola! Yo soy cansado/);
  assert.ok(study.decks().some((d) => d.deck === 'Spanish words' && d.cards === 2));
  assert.match(notes[0].text, /^From our Spanish practice: 2 new words and phrases in your quiz cards\. For how you feel/);
  assert.equal(await practice.afterPractice({ now: now + 1000 }), null, 'the same conversation is gone through once');
  assert.equal(study.addCards({ deck: 'Spanish words', cards: [{ q: 'a lot', a: 'mucho' }] }).made, 0, 'no card twice');
  modes.setMode({ mode: 'normal' });
  assert.equal(await practice.afterPractice({ now: now + 60_000 }), null, 'only after practice');
  assert.doesNotMatch(gemini.speechPrompt('Hello', { accent: 'en-GB' }), /native speaker/);
});
