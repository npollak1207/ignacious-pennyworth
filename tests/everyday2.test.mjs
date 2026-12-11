// The second round of everyday help, with no network: lists he keeps for her (lists.js), Edit and Try again
// (memory.js), recordings and videos she shares (docs.js), YouTube links (watch.js), songs and short videos
// (studio.js), her Google account (google.js, calendar.js) and reply suggestions (suggest.js).
import { isolate, load, settle, QUIET_CONFIG } from './helpers/env.mjs';
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const env = isolate('everyday2', { config: { ...QUIET_CONFIG, budget: { dailyUsd: 5, perBuildUsd: 0.05 } } });
// (his routines tick on intervals; held still here so the test ends)
mock.timers.enable({ apis: ['setInterval'] });
after(() => {
  mock.timers.reset();
  env.cleanup();
});

const moments = await load('server/moments.js');
const lists = await load('server/lists.js');
const memory = await load('server/memory.js');
const docs = await load('server/docs.js');
const media = await load('server/media.js');
const watch = await load('server/watch.js');
const studio = await load('server/studio.js');
const google = await load('server/google.js');
const calendar = await load('server/calendar.js');
const suggest = await load('server/suggest.js');
const chats = await load('server/chats.js');

const events = [];
const notes = [];
moments.initMoments({ apps: () => 1, live: () => 0, broadcast: (event, data) => events.push({ event, data }), note: (t) => notes.push(t) });
const reply = (text) => ({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 } });

// ---------- lists ----------
test('update_list makes a list on first use, matches it loosely after, and ticks items by near words', () => {
  const fxs = [];
  const fx = (e) => fxs.push(e);
  let r = lists.runListTool('update_list', { list: 'my shopping list', add: ['2 litres of milk', 'Eggs', 'eggs'] }, fx);
  assert.equal(r.ok, true);
  assert.deepEqual(r.added, ['2 litres of milk', 'Eggs']);
  assert.equal(lists.allLists().length, 1);
  assert.equal(lists.allLists()[0].name, 'Shopping');
  assert.equal(lists.findList('shopping')?.name, 'Shopping');
  assert.equal(lists.findList('the shopping lists')?.name, 'Shopping');
  const card = fxs.find((e) => e.type === 'media');
  assert.equal(card.item.kind, 'list');
  assert.ok(card.item.card.listId);

  r = lists.runListTool('update_list', { list: 'Shopping', tick: ['the milk', 'bread'] }, fx);
  assert.deepEqual(r.ticked, ['2 litres of milk']);
  assert.deepEqual(r.notFound, ['bread']);
  assert.match(lists.listsLine(), /Shopping \(1 left\)/);
  // a list she does not have, with nothing to add, is not made
  assert.equal(lists.runListTool('update_list', { list: 'Packing', tick: ['socks'] }, fx).ok, false);
  assert.equal(lists.allLists().length, 1);
});

test('her screen changes a list: add, tick, remove, clear the ticked, rename; each change is broadcast', () => {
  const l = lists.findList('shopping');
  events.length = 0;
  let pub = lists.changeList(l.id, { add: 'Apples' });
  assert.ok(pub.items.some((i) => i.text === 'Apples'));
  const apples = pub.items.find((i) => i.text === 'Apples');
  pub = lists.changeList(l.id, { item: apples.id, done: true });
  assert.equal(pub.items.find((i) => i.id === apples.id).done, true);
  pub = lists.changeList(l.id, { clearDone: true });
  assert.ok(!pub.items.some((i) => i.done));
  const eggs = pub.items.find((i) => i.text === 'Eggs');
  pub = lists.changeList(l.id, { item: eggs.id, remove: true });
  assert.ok(!pub.items.some((i) => i.text === 'Eggs'));
  pub = lists.changeList(l.id, { rename: 'groceries' });
  assert.equal(pub.name, 'Groceries');
  assert.ok(events.filter((e) => e.event === 'lists').length >= 5);
  assert.equal(lists.changeList('nope', { add: 'x' }), null);
});

test('show_list shows the card once in a while (not again right after) and delete_list removes it', () => {
  const fxs = [];
  const l = lists.findList('groceries');
  lists.runListTool('show_list', { list: 'groceries' }, (e) => fxs.push(e), { recent: () => true });
  assert.equal(fxs.filter((e) => e.type === 'media').length, 0);
  lists.runListTool('show_list', { list: 'groceries' }, (e) => fxs.push(e), { recent: () => false });
  assert.equal(fxs.filter((e) => e.type === 'media').length, 1);
  events.length = 0;
  assert.equal(lists.runListTool('update_list', { list: 'groceries', delete_list: true }).ok, true);
  assert.equal(lists.getList(l.id), null);
  assert.deepEqual(events.at(-1), { event: 'lists', data: { list: { id: l.id, deleted: true } } });
});

// ---------- Edit and Try again ----------
test('takeLastTyped takes her last typed message and what followed; a spoken one is never taken', () => {
  memory.addTurn('user', 'What should I cook tonight? [shared a picture]', { via: 'text', typed: 'What should I cook tonight?', media: ['m1'] });
  memory.addTurn('bear', 'How about a risotto?', { via: 'text' });
  const was = memory.takeLastTyped();
  assert.equal(was.role, 'user');
  assert.equal(memory.herWords(was), 'What should I cook tonight?');
  assert.deepEqual(was.media, ['m1']);
  assert.ok(!memory.recentTurns(4).some((t) => /risotto/.test(t.text)));
  assert.equal(memory.herWords({ text: 'Look [shared a recording: memo.m4a] at this' }), 'Look at this');
  memory.addTurn('user', 'hello there', { via: 'live' });
  memory.addTurn('bear', 'Hello!', { via: 'live' });
  assert.equal(memory.takeLastTyped(), null);
});

// ---------- recordings and videos ----------
const pad = (s, n = 64) => Buffer.concat([Buffer.from(s, 'latin1'), Buffer.alloc(n)]);
test('avKind knows recordings and videos by their first bytes, and not pictures', () => {
  assert.equal(docs.avKind(pad('RIFF\0\0\0\0WAVEfmt ')).ext, 'wav');
  assert.equal(docs.avKind(pad('ID3\x04\0\0\0\0\0\0')).ext, 'mp3');
  assert.equal(docs.avKind(pad('OggS\0\x02')).kind, 'audio');
  assert.equal(docs.avKind(pad('fLaC\0\0\0\x22')).ext, 'flac');
  const m4a = docs.avKind(pad('\0\0\0\x20ftypM4A \0\0\0\0'));
  assert.deepEqual([m4a.kind, m4a.ext], ['audio', 'm4a']);
  const mp4 = docs.avKind(pad('\0\0\0\x20ftypisom\0\0\0\0'));
  assert.equal(mp4.kind, 'video');
  assert.equal(docs.avKind(pad('\0\0\0\x18ftypqt  \0\0\0\0')).ext, 'mov');
  assert.equal(docs.avKind(pad('\x1a\x45\xdf\xa3\0\0')).kind, 'video');
  assert.equal(docs.avKind(pad('\0\0\0\x18ftypheic\0\0\0\0')), null);
  assert.equal(docs.avKind(pad('\x89PNG\r\n\x1a\n')), null);
  assert.equal(docs.avKind(Buffer.from('short')), null);
});

test('a recording she shares is saved and listened to once (the notes are kept with it)', async () => {
  let calls = 0;
  const was = docs.docHooks.generate;
  docs.docHooks.generate = async (req) => {
    calls++;
    const part = req.contents[0].parts[0];
    assert.equal(part.inlineData.mimeType, 'audio/mp4');
    return reply('Transcript: remember to buy milk.\nNotes: a reminder about milk.');
  };
  try {
    const d = docs.saveHerFile('memo.m4a', pad('\0\0\0\x20ftypM4A \0\0\0\0', 400));
    assert.equal(d.kind, 'audio');
    const text = await docs.listen(d.id);
    assert.match(text, /buy milk/);
    assert.match(await docs.listen(d.id), /buy milk/);
    await settle();
    assert.equal(calls, 1);
    const parts = docs.docParts({ ...d, text });
    assert.match(parts[0].text, /Recording she shared, "memo.m4a"/);
    assert.match(docs.docParts({ ...d, text: '' })[0].text, /could not listen/);
  } finally {
    docs.docHooks.generate = was;
  }
});

// ---------- YouTube ----------
test('youtubeId reads every kind of YouTube link and nothing else', () => {
  for (const u of ['https://www.youtube.com/watch?v=jNQXAC9IVRw', 'https://youtu.be/jNQXAC9IVRw?t=3', 'https://m.youtube.com/watch?v=jNQXAC9IVRw&list=x', 'https://www.youtube.com/shorts/jNQXAC9IVRw', 'https://music.youtube.com/watch?v=jNQXAC9IVRw', 'https://www.youtube.com/embed/jNQXAC9IVRw']) {
    assert.equal(watch.youtubeId(u), 'jNQXAC9IVRw', u);
  }
  assert.equal(watch.youtubeId('https://vimeo.com/12345'), null);
  assert.equal(watch.youtubeId('https://evil.example/watch?v=jNQXAC9IVRw'), null);
  assert.deepEqual(watch.youtubeLinks('look https://youtu.be/jNQXAC9IVRw and https://example.com').length, 1);
});

test('watch_video watches once, keeps its notes, and puts the video on her screen', async () => {
  const seen = [];
  const was = { ...watch.watchHooks };
  watch.watchHooks.fetch = async (url) => {
    seen.push(String(url));
    if (/oembed/.test(url)) return new Response(JSON.stringify({ title: 'Me at the zoo', author_name: 'jawed' }), { status: 200 });
    return new Response(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), { status: 200, headers: { 'content-type': 'image/jpeg' } });
  };
  let gens = 0;
  watch.watchHooks.generate = async (req) => {
    gens++;
    assert.equal(req.contents[0].parts[0].fileData.fileUri, 'https://www.youtube.com/watch?v=jNQXAC9IVRw');
    assert.equal(req.config.mediaResolution, 'MEDIA_RESOLUTION_LOW');
    return reply('A man stands in front of the elephants and says they have long trunks.');
  };
  try {
    const fxs = [];
    const r = await watch.watchVideo({ url: 'https://youtu.be/jNQXAC9IVRw' }, (e) => fxs.push(e));
    assert.equal(r.ok, true);
    assert.match(r.notes, /elephants/);
    const card = fxs.find((e) => e.type === 'media');
    assert.equal(card.item.kind, 'youtube');
    assert.equal(card.item.card.title, 'Me at the zoo');
    assert.ok(seen.length && seen.every((u) => /^https:\/\/(www\.youtube\.com\/oembed\?|i\.ytimg\.com\/)/.test(u)), seen.join(' '));
    const again = await watch.watchVideo({ url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw' }, () => {});
    assert.match(again.note, /watched it before/);
    assert.equal(gens, 1);
    assert.equal((await watch.watchVideo({ url: 'https://example.com/v.mp4' })).ok, false);
  } finally {
    Object.assign(watch.watchHooks, was);
  }
});

// ---------- songs and videos ----------
const doneOnce = () => new Promise((res) => (studio.studioHooks.done = (item, e) => res({ item, e })));
test('make_song starts in the background, then the song is saved, on her screen and in a note', async () => {
  const was = studio.studioHooks.create;
  const asked = [];
  studio.studioHooks.create = async (req) => {
    asked.push(req);
    return { output_audio: { data: Buffer.from('ID3fake-song').toString('base64'), mime_type: 'audio/mpeg' }, output_text: '[Verse]\nLittle bear by the window' };
  };
  try {
    events.length = 0;
    const done = doneOnce();
    const r = studio.runStudioTool('make_song', { title: 'Window Bear', music: 'gentle acoustic lullaby, soft female voice', lyrics: 'Little bear by the window', length: 'short' });
    assert.equal(r.ok, true);
    assert.equal(r.started, true);
    const { item } = await done;
    await settle();
    assert.equal(asked[0].model, 'lyria-3-clip-preview');
    assert.match(asked[0].input, /Lyrics:\nLittle bear/);
    assert.equal(item.kind, 'song');
    assert.equal(item.card.title, 'Window Bear');
    assert.equal(item.files[0].name, 'song.mp3');
    assert.ok(events.some((e) => e.event === 'media' && e.data.item.kind === 'song'));
    // no description of the music: refused before anything is asked
    assert.equal(studio.runStudioTool('make_song', { title: 'x' }).ok, false);
  } finally {
    studio.studioHooks.create = was;
    studio.studioHooks.done = null;
  }
});

test('make_video asks for a short clip in her shape and saves it; the daily cap holds', async () => {
  const was = studio.studioHooks.create;
  const asked = [];
  studio.studioHooks.create = async (req) => {
    asked.push(req);
    return { output_video: { data: Buffer.from('fake-mp4').toString('base64'), mime_type: 'video/mp4' } };
  };
  try {
    const done = doneOnce();
    const r = studio.runStudioTool('make_video', { prompt: 'a teddy bear waving from a cosy window, snow outside', seconds: 40, shape: 'wide' });
    assert.equal(r.ok, true);
    const { item } = await done;
    assert.equal(asked[0].response_format.type, 'video');
    assert.equal(asked[0].response_format.aspect_ratio, '16:9');
    assert.equal(asked[0].response_format.duration, '10s'); // at most 10 seconds
    assert.equal(item.kind, 'video');
    assert.equal(item.card.shape, 'wide');
    const second = doneOnce();
    studio.runStudioTool('make_video', { prompt: 'snow falling on a little town at night' });
    await second;
    const third = studio.runStudioTool('make_video', { prompt: 'one more' });
    assert.equal(third.ok, false);
    assert.match(third.error, /daily limit/);
  } finally {
    studio.studioHooks.create = was;
    studio.studioHooks.done = null;
  }
});

// ---------- her Google account ----------
test('mailText prefers the plain words of an email, else its HTML as text', () => {
  const b = (s) => Buffer.from(s).toString('base64url');
  assert.equal(google.mailText({ mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/html', body: { data: b('<p>Hi</p>') } }, { mimeType: 'text/plain', body: { data: b('Hi there\r\nSee you') } }] }), 'Hi there\nSee you');
  assert.equal(google.mailText({ mimeType: 'text/html', body: { data: b('<style>x{}</style><p>Dinner at 7&amp;8</p><div>Love, M</div>') } }), 'Dinner at 7&8\nLove, M');
  assert.equal(google.mailText({}), '');
});

test('Google: no tools until connected; an old access is refreshed; a revoked one asks her to sign in again', async () => {
  assert.equal(google.googleDeclarations().length, 0);
  process.env.GOOGLE_OAUTH_CLIENT_ID = 'test-client';
  process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'test-secret';
  fs.writeFileSync(env.file('google.json'), JSON.stringify({ refresh_token: 'r1', access_token: 'old', expires: 0, scope: 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.events', email: 'sam@example.com' }));
  assert.equal(google.gmailReady(), true);
  assert.equal(google.gcalReady(), true);
  assert.ok(google.googleDeclarations().some((d) => d.name === 'check_email'));
  const was = google.googleHooks.fetch;
  const urls = [];
  google.googleHooks.fetch = async (url, opts = {}) => {
    urls.push(String(url));
    if (String(url).startsWith('https://oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 'new', expires_in: 3600 }), { status: 200 });
    assert.equal(opts.headers.authorization, 'Bearer new');
    if (/messages\?/.test(url)) return new Response(JSON.stringify({ messages: [{ id: 'abc123def' }] }), { status: 200 });
    return new Response(JSON.stringify({ id: 'abc123def', snippet: 'See you at 7 &amp; bring cake', labelIds: ['UNREAD'], payload: { headers: [{ name: 'From', value: 'Mia <mia@example.com>' }, { name: 'Subject', value: 'Dinner' }] } }), { status: 200 });
  };
  try {
    const found = await google.searchMail({ query: 'from:mia' });
    assert.equal(found[0].subject, 'Dinner');
    assert.equal(found[0].snippet, 'See you at 7 & bring cake');
    assert.equal(found[0].unread, true);
    assert.equal(env.readJSON('google.json').access_token, 'new');
    // access taken back at Google
    fs.writeFileSync(env.file('google.json'), JSON.stringify({ ...env.readJSON('google.json'), expires: 0 }));
    google.googleHooks.fetch = async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
    await assert.rejects(google.searchMail({}), /connecting again/);
    assert.equal(google.googleStatus().broken, true);
    await google.disconnectGoogle();
    assert.equal(google.googleConnected(), false);
  } finally {
    google.googleHooks.fetch = was;
    delete process.env.GOOGLE_OAUTH_CLIENT_ID;
    delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  }
});

test("googleToEvents turns Google's events into the calendar's own, all-day and timed", () => {
  const ev = calendar.googleToEvents(
    [
      { id: 'a', summary: 'Dentist', location: 'Main St', start: { dateTime: '2026-12-11T15:00:00-06:00' }, end: { dateTime: '2026-12-11T16:00:00-06:00' } },
      { id: 'b', summary: 'Trip', start: { date: '2026-12-20' }, end: { date: '2026-12-23' }, recurringEventId: 'r' },
      { id: 'c', status: 'cancelled', start: { date: '2026-12-21' } },
      { id: 'd', start: { dateTime: 'nonsense' } },
    ],
    'America/Chicago',
  );
  assert.equal(ev.length, 2);
  assert.deepEqual([ev[0].title, ev[0].location, ev[0].allDay, ev[0].start], ['Dentist', 'Main St', false, '2026-12-11T21:00:00.000Z']);
  assert.deepEqual([ev[1].allDay, ev[1].date, ev[1].endDate, ev[1].recurring], [true, '2026-12-20', '2026-12-23', true]);
});

// ---------- reply suggestions ----------
test('suggestReplies gives at most three short chips, only after his answer', async () => {
  const was = suggest.suggestHooks.generate;
  suggest.suggestHooks.generate = async () => reply(JSON.stringify(['Make it vegetarian', '"Add it to my shopping list"', 'What wine goes with it?', 'One more', 'This one is far too long to fit on a little chip at all']));
  try {
    memory.addTurn('user', 'A quick dinner idea?', { via: 'text' });
    memory.addTurn('bear', 'A mushroom risotto: 30 minutes, one pan.', { via: 'text' });
    const chips = await suggest.suggestReplies();
    assert.deepEqual(chips, ['Make it vegetarian', 'Add it to my shopping list', 'What wine goes with it?']);
    memory.addTurn('user', 'thanks', { via: 'text' });
    assert.deepEqual(await suggest.suggestReplies(), []);
    suggest.suggestHooks.generate = async () => {
      throw new Error('offline');
    };
    memory.addTurn('bear', 'Any time!', { via: 'text' });
    assert.deepEqual(await suggest.suggestReplies(), []);
  } finally {
    suggest.suggestHooks.generate = was;
  }
});

test('a list, a song and a YouTube video keep their cards in what the screen is sent', () => {
  for (const kind of ['list', 'song', 'video', 'youtube']) {
    const it = media.saveMedia({ kind, title: kind, card: { x: 1 }, line: `[a ${kind}]` }, []);
    assert.deepEqual(media.publicItem(it).card, { x: 1 }, kind);
  }
});

// ---------- long messages ----------
test('a long typed message is kept whole; spoken lines stay short', () => {
  const code = Array.from({ length: 3000 }, (_, i) => `const line${i} = ${i};`).join('\n');
  memory.addTurn('user', code, { via: 'text', newTurn: true });
  assert.equal(memory.recentTurns(1)[0].text.length, code.length);
  memory.addTurn('bear', 'That is a lot of constants!', { via: 'text' });
  memory.addTurn('user', 'x'.repeat(9000), { via: 'live', newTurn: true });
  assert.equal(memory.recentTurns(1)[0].text.length, 4000);
  assert.ok(memory.MAX_TYPED >= 100_000);
});

test('looksLikeCode knows pasted code from a letter', async () => {
  const { looksLikeCode } = await import('../public/js/speech-text.js');
  assert.equal(looksLikeCode('def add(a, b):\n    return a + b\n\nprint(add(2, 3))'), true);
  assert.equal(looksLikeCode('<ul>\n  <li>One</li>\n</ul>'), true);
  assert.equal(looksLikeCode('Dear Sam,\n\nThank you for your letter. See you Friday.\n\nBest,\nMia'), false);
  assert.equal(looksLikeCode('one line;'), false);
});

// ---------- chats ----------
test('a new chat starts empty for his replies; the last one is kept, named, and still in his context', async () => {
  memory.addTurn('user', 'Can you help me plan a picnic on Saturday?', { via: 'text', newTurn: true });
  memory.addTurn('bear', 'Yes! Sandwiches, lemonade and the park by the river.', { via: 'text' });
  const before = chats.currentTurns(50).length;
  assert.ok(before >= 2);
  const was = chats.chatHooks.generate;
  let named;
  const done = new Promise((r) => (named = r));
  chats.chatHooks.generate = async () => {
    setTimeout(named, 5);
    return reply(JSON.stringify({ title: 'Saturday picnic plans', summary: 'She planned a picnic for Saturday; he suggested sandwiches and the river park.' }));
  };
  try {
    events.length = 0;
    await new Promise((r) => setTimeout(r, 5)); // (the new chat begins after the lines above)
    const r = chats.newChat();
    assert.equal(r.ok, true);
    assert.ok(r.closed.id);
    assert.equal(chats.currentTurns(50).length, 0);
    await done;
    await settle();
    const l = chats.listChats();
    assert.equal(l.current.turns, 0);
    assert.equal(l.chats[0].title, 'Saturday picnic plans');
    assert.match(chats.pastChatsLine(), /Saturday picnic plans.*river park/);
    assert.ok(events.some((e) => e.event === 'chats'));
    // the earlier chat can still be read, by its range
    const range = chats.chatRange(l.chats[0].id);
    const page = memory.historyPage({ from: range.from, to: range.to });
    assert.ok(page.turns.some((t) => /picnic/.test(t.text)));
    assert.equal(memory.historyPage({ from: chats.chatSince() }).turns.length, 0);
    // search still looks through every chat
    assert.ok(memory.historyPage({ q: 'picnic', from: chats.chatSince() }).turns.length > 0);
    assert.equal(chats.chatRange('nope'), null);
    // Try again never reaches back into an earlier chat
    assert.equal(memory.takeLastTyped({ since: chats.chatSince() }), null);
    // a new chat when nothing was said keeps no empty chat
    const n = chats.listChats().chats.length;
    assert.equal(chats.newChat().closed, null);
    assert.equal(chats.listChats().chats.length, n);
  } finally {
    chats.chatHooks.generate = was;
  }
});
