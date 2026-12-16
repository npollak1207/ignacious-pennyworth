// Opening night (server/opening.js): with no data/opening/ nothing changes; with it, the show, its photos, his
// lines and the music are only ever served behind the login, by exact name; the photo goes into its frame once;
// the show can wait for a date, and by itself it waits for his voice; his lines are recorded once and again only
// when one changes.
import './helpers/no-network.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startServer, PASSPHRASE, signWith } from './helpers/server.mjs';
import { REPO } from './helpers/env.mjs';

const SLOTS = ['01_hero', '02_adventure_a', '03_adventure_b', '04_candid_a', '05_candid_b', '06_milestone', '07_cozy', '08_finale_anchor'];
let srv;
let cookie;
before(async () => {
  srv = await startServer({ seed: { config: { bearName: 'Test Bear', herName: 'Sam', creatorName: 'Nick', timezone: 'Europe/Berlin' } } });
  cookie = `brumm=${encodeURIComponent(signWith(srv.secret, `ok:${PASSPHRASE}`))}`;
});
after(async () => srv?.stop());

const get = (p, o = {}) => srv.request(p, { ...o, headers: { ...(o.auth === false ? {} : { cookie }), ...(o.headers || {}) } });
const json = (r) => JSON.parse(r.text);

// a tiny WAV (16-bit mono, 24 kHz) of `seconds` silence
function wav(seconds) {
  const n = Math.round(24000 * seconds);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(24000, 24);
  b.writeUInt32LE(48000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * 2, 40);
  return b;
}

function seedOpening(data) {
  const dir = path.join(data, 'opening');
  fs.mkdirSync(path.join(dir, 'memories'), { recursive: true });
  for (const id of SLOTS) fs.writeFileSync(path.join(dir, 'memories', `${id}.webp`), Buffer.from(`RIFF....WEBPVP8 ${id}`));
  fs.writeFileSync(
    path.join(dir, 'memories.json'),
    JSON.stringify({
      photos: SLOTS.map((id, i) => ({ id, file: `${id}.webp`, aspect: i % 2 ? 1.33 : 0.75, focalPoint: { x: 0.5, y: 0.4 }, captionInternal: `private note ${i}`, warmTint: '#e8c49a' })),
      scriptHooks: { sharedMemoryLineA: 'from the top of that hill to your paper hats', sharedMemoryLineB: 'lanterns by the river.' },
    }),
  );
  fs.writeFileSync(path.join(dir, 'score.wav'), wav(0.5));
  fs.writeFileSync(path.join(data, 'opening-secret-elsewhere.txt'), 'not for the show');
}

test('with no opening folder there is no show and nothing changes', async () => {
  const st = json(await get('/api/state'));
  assert.equal(st.opening, undefined);
  assert.equal((await get('/api/opening/show')).status, 404);
  assert.equal((await get('/api/opening/memories/01_hero.webp')).status, 404);
  assert.equal(json(await get('/api/room')).openingFrame, null);
});

test('the show and everything in it is only served behind the login, by exact name', async () => {
  seedOpening(srv.data);
  for (const p of ['/api/opening/show', '/api/opening/memories/01_hero.webp', '/api/opening/score.wav', '/api/opening/voice/hello.wav']) {
    assert.equal((await get(p, { auth: false })).status, 401, p);
  }
  const st = json(await get('/api/state'));
  // (his lines are not recorded yet, so it does not play by itself)
  assert.deepEqual(st.opening, { ready: true, due: false, framed: false });
  const show = json(await get('/api/opening/show'));
  assert.equal(show.photos.length, 8);
  assert.equal(show.her, 'Sam');
  assert.ok(show.photos.every((p) => p.url.startsWith(`/api/opening/memories/${p.id}.webp?v=`) && p.focal && p.tint && p.aspect));
  // the notes about each photo stay on the server
  assert.ok(!JSON.stringify(show).includes('private note'));
  assert.match(show.score, /^\/api\/opening\/score\.wav\?v=/);
  const L = Object.fromEntries(show.lines.map((l) => [l.id, l]));
  assert.equal(L.hello.text, 'Good evening, Sam.');
  assert.equal(L.memA.text, "I've heard all about you two, you know. From the top of that hill to your paper hats.");
  assert.equal(L.memB.text, 'Lanterns by the river. He keeps every one of them close.');
  assert.ok(show.lines.every((l) => l.url === null), 'nothing recorded yet');

  const pic = await get('/api/opening/memories/01_hero.webp?v=1');
  assert.equal(pic.status, 200);
  assert.equal(pic.headers['content-type'], 'image/webp');
  assert.match(pic.headers['cache-control'], /^private/);
  assert.equal((await get('/api/opening/score.wav')).headers['content-type'], 'audio/wav');
  // nothing else in the folder, or above it
  for (const p of ['/api/opening/memories.json', '/api/opening/state.json', '/api/opening/memories/../memories.json', '/api/opening/memories/%2e%2e%2fmemories.json', '/api/opening/memories/09_extra.webp', '/api/opening/voice/nobody.wav', '/api/opening/voice/hello.wav', '/api/opening/..%2fopening-secret-elsewhere.txt', '/api/opening/score.m4a']) {
    assert.equal((await get(p)).status, 404, p);
  }
});

test('the last photo goes into its frame on his shelf, once, and stays', async () => {
  const r = json(await get('/api/opening/framed', { method: 'POST', body: {} }));
  assert.equal(r.ok, true);
  assert.match(r.frame.url, /^\/api\/opening\/memories\/08_finale_anchor\.webp\?v=/);
  const at = JSON.parse(fs.readFileSync(path.join(srv.data, 'opening', 'state.json'), 'utf8')).framedAt;
  await get('/api/opening/framed', { method: 'POST', body: {} });
  assert.equal(JSON.parse(fs.readFileSync(path.join(srv.data, 'opening', 'state.json'), 'utf8')).framedAt, at, 'framed once');
  assert.equal(json(await get('/api/room')).openingFrame.url, r.frame.url);
  assert.equal(json(await get('/api/state')).opening.framed, true);
});

const script = (...args) => execFileSync(process.execPath, ['scripts/opening.mjs', ...args], { cwd: REPO, env: { ...process.env, BEAR_DATA_DIR: srv.data } }).toString();

test('it can wait for a day, go without his voice, be switched off, and the frame taken down', async () => {
  script('arm', '--from', '2999-01-01', '--without-voice');
  assert.equal(json(await get('/api/state')).opening.due, false);
  script('arm', '--without-voice');
  assert.equal(json(await get('/api/state')).opening.due, true);
  assert.match(script('arm'), /as soon as his lines are recorded/);
  assert.equal(json(await get('/api/state')).opening.due, false);
  script('arm', '--without-voice');
  script('disarm');
  assert.equal(json(await get('/api/state')).opening.due, false);
  script('unframe');
  assert.equal(json(await get('/api/room')).openingFrame, null);
  script('arm');
  assert.match(script('status'), /photos: 8 of 8[\s\S]*his lines recorded: 0 of 9[\s\S]*plays by itself: yes, once his lines are recorded/);
});

test('his lines are recorded once, kept, and recorded again only when one changes', () => {
  // a stand-in for his voice: each line comes back as a short WAV, and every call is counted
  const run = (extra = '') =>
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const m = await import(${JSON.stringify(path.join(REPO, 'server', 'opening.js'))});
         let calls = 0, said = [];
         const wav = (s) => { const n = Math.round(24000 * s), b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(24000, 24); b.writeUInt32LE(48000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); return b; };
         ${extra}
         const r = await m.bakeVoice({ speak: async (text, o) => (calls++, said.push([text, o.tone, !!o.scene, !!o.delivery]), { mime: 'audio/wav', data: wav(0.25 + text.length / 100).toString('base64') }) });
         console.log(JSON.stringify({ calls, said, done: r.done, show: m.openingShow().lines.map((l) => [l.id, !!l.url, l.seconds]) }));`,
      ],
      { cwd: REPO, env: { ...process.env, BEAR_DATA_DIR: srv.data } },
    ).toString();
  const first = JSON.parse(run());
  assert.equal(first.calls, 11, 'his nine lines, then good morning and good afternoon');
  assert.deepEqual(first.said.slice(9).map(([t]) => t), ['Good morning, Sam.', 'Good afternoon, Sam.']);
  assert.equal(first.show.length, 9);
  assert.ok(first.said.every(([, tone, scene, delivery]) => tone && scene && delivery), 'each line has its tone and the stage direction');
  assert.ok(first.show.every(([, url, secs]) => url && secs > 0.25));
  assert.equal(JSON.parse(run()).calls, 0, 'kept');
  // a changed line (here through script.json) is the only one recorded again
  fs.writeFileSync(path.join(srv.data, 'opening', 'script.json'), JSON.stringify({ lines: [{ id: 'hello', text: 'Good evening, {her}. You came!' }] }));
  const again = JSON.parse(run());
  assert.equal(again.calls, 1);
  assert.equal(again.said[0][0], 'Good evening, Sam. You came!');
});

test('a recorded line is served as a WAV, the show points at it, and now it plays by itself', async () => {
  assert.equal(json(await get('/api/state')).opening.due, true);
  const show = json(await get('/api/opening/show'));
  const hello = show.lines.find((l) => l.id === 'hello');
  assert.match(hello.url, /^\/api\/opening\/voice\/hello\.wav\?v=[0-9a-f]{16}$/);
  assert.ok(hello.seconds > 0.25);
  const r = await get(hello.url);
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'audio/wav');
  assert.equal(r.text.slice(0, 4), 'RIFF');
  // good morning and good afternoon: served the same way, for the show to choose from by her clock
  assert.deepEqual(show.greetings.map((g) => [g.id, g.when, g.text]), [['helloAm', 'am', 'Good morning, Sam.'], ['helloPm', 'pm', 'Good afternoon, Sam.']]);
  const am = await get(show.greetings[0].url);
  assert.equal(am.status, 200);
  assert.equal(am.text.slice(0, 4), 'RIFF');
  assert.equal((await get(show.greetings[0].url, { auth: false })).status, 401);
  // and never waited for: without one, the show still plays by itself, and offers only what there is
  const f = path.join(srv.data, 'opening', 'voice', 'helloAm.wav');
  const keep = fs.readFileSync(f);
  fs.rmSync(f);
  assert.equal(json(await get('/api/state')).opening.due, true);
  assert.deepEqual(json(await get('/api/opening/show')).greetings.map((g) => g.id), ['helloPm']);
  fs.writeFileSync(f, keep);
});

test('labels, a few seconds of film and their song: in the show only when there, and only behind the login', async () => {
  const dir = path.join(srv.data, 'opening');
  const mem = JSON.parse(fs.readFileSync(path.join(dir, 'memories.json'), 'utf8'));
  let show = json(await get('/api/opening/show'));
  assert.equal(show.film, null);
  assert.equal(show.song, null);
  assert.ok(show.photos.every((p) => p.label === ''));
  mem.photos[1].label = 'The hill · <b>May</b>, 2026';
  mem.film = { file: 'film.mp4', after: '06_milestone', aspect: 0.75, label: 'Dancing' };
  mem.song = { from: 12.5 };
  fs.writeFileSync(path.join(dir, 'memories.json'), JSON.stringify(mem));
  // (named in memories.json, but not there yet)
  assert.equal(json(await get('/api/opening/show')).film, null);
  fs.writeFileSync(path.join(dir, 'memories', 'film.mp4'), Buffer.from('....ftypisom film'));
  fs.writeFileSync(path.join(dir, 'song.m4a'), Buffer.from('....ftypM4A song'));
  show = json(await get('/api/opening/show'));
  assert.equal(show.photos[1].label, 'The hill · bMay/b, 2026', 'plain text only');
  assert.deepEqual({ ...show.film, url: undefined }, { aspect: 0.75, after: '06_milestone', label: 'Dancing', url: undefined });
  assert.match(show.film.url, /^\/api\/opening\/memories\/film\.mp4\?v=/);
  assert.match(show.song.url, /^\/api\/opening\/song\.m4a\?v=/);
  assert.equal(show.song.from, 12.5);
  const film = await get('/api/opening/memories/film.mp4');
  assert.equal(film.status, 200);
  assert.equal(film.headers['content-type'], 'video/mp4');
  assert.equal((await get('/api/opening/song.m4a')).headers['content-type'], 'audio/mp4');
  for (const p of ['/api/opening/memories/film.mp4', '/api/opening/song.m4a']) assert.equal((await get(p, { auth: false })).status, 401, p);
  for (const p of ['/api/opening/film.mp4', '/api/opening/song.mp3', '/api/opening/memories/film.mov']) assert.equal((await get(p)).status, 404, p);
});

test('the curtain call card, the programme credit and the song times: plain words, numbers only', async () => {
  const dir = path.join(srv.data, 'opening');
  const mem = JSON.parse(fs.readFileSync(path.join(dir, 'memories.json'), 'utf8'));
  let show = json(await get('/api/opening/show'));
  assert.equal(show.card, '');
  assert.equal(show.maker, '');
  assert.ok('framedAt' in show);
  mem.card = '  Made   for you,\nwith love  ';
  mem.maker = 'Someone '.repeat(20);
  mem.song = { land: 146, end: 181, from: 'soon' };
  fs.writeFileSync(path.join(dir, 'memories.json'), JSON.stringify(mem));
  show = json(await get('/api/opening/show'));
  assert.equal(show.card, 'Made for you, with love');
  assert.ok(show.maker.length <= 40);
  if (show.song) {
    assert.equal(show.song.land, 146);
    assert.equal(show.song.end, 181);
    assert.equal(show.song.from, 0, 'a time that is not a number is not used');
  }
  mem.card = { not: 'words' };
  fs.writeFileSync(path.join(dir, 'memories.json'), JSON.stringify(mem));
  assert.equal(json(await get('/api/opening/show')).card, '');
});

test('a message in the maker\'s own voice: only when the file is there, only behind the login', async () => {
  const dir = path.join(srv.data, 'opening');
  assert.equal(json(await get('/api/opening/show')).message, null);
  assert.equal((await get('/api/opening/message.m4a')).status, 404);
  fs.writeFileSync(path.join(dir, 'message.m4a'), Buffer.from('....ftypM4A message'));
  const mem = JSON.parse(fs.readFileSync(path.join(dir, 'memories.json'), 'utf8'));
  mem.message = { text: '  Hello   there  ' };
  fs.writeFileSync(path.join(dir, 'memories.json'), JSON.stringify(mem));
  const show = json(await get('/api/opening/show'));
  assert.match(show.message.url, /^\/api\/opening\/message\.m4a\?v=/);
  assert.equal(show.message.text, 'Hello there');
  const r = await get('/api/opening/message.m4a');
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'audio/mp4');
  assert.equal((await get('/api/opening/message.m4a', { auth: false })).status, 401);
  assert.equal((await get('/api/opening/message.mp3')).status, 404);
  fs.rmSync(path.join(dir, 'message.m4a'));
});
