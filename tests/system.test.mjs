// Feeling like a real AI: his version going up when his code changes, with what is new in his words
// (system.js); the Pennyworth Protocol coming back a piece at a time (protocol.js); hopping between her screens
// (presence.js, and his hello knowing it); noticing things in the moment (aware.js); the lines that show what he is
// doing (steps.js); her lights and music (home.js).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { isolate, load } from './helpers/env.mjs';

const env = isolate('system', {
  config: {
    herName: 'Sam',
    bearName: 'Ignacious',
    creatorName: 'Alex',
    timezone: 'America/Chicago',
    budget: { dailyUsd: 1, perBuildUsd: 0.05 },
    proactive: { morning: false, checkins: false, ideas: false, outfits: false, bedtime: false, morningAt: '08:30' },
    keepAwake: false,
    starters: false,
  },
});
const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'brumm-system-repo-'));
after(() => {
  env.cleanup();
  fs.rmSync(repo, { recursive: true, force: true });
});

const sys = await load('server/system.js');
const proto = await load('server/protocol.js');
const pres = await load('server/presence.js');
const aw = await load('server/aware.js');
const steps = await load('server/steps.js');
const home = await load('server/home.js');
const hi = await load('server/hello.js');
const mem = await load('server/memory.js');
const cfg = await load('server/config.js');
const HOUR = 3600_000;
const DAY = 86400_000;
// a moment at a given hour in her time zone (Chicago, December: UTC-6)
const at = (hh, mm = 0, d = 11) => Date.UTC(2026, 11, d, hh + 6, mm);

// ---------- his version ----------
const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim();
function commit(msg, { his = false } = {}) {
  fs.appendFileSync(path.join(repo, 'f.txt'), `${msg}\n`);
  git('add', '-A');
  git('-c', `user.name=${his ? 'Ignacious' : 'Maker'}`, '-c', `user.email=${his ? 'bear@localhost' : 'maker@example.com'}`, 'commit', '-q', '-m', msg);
}

test('his version goes up by one each time his code changes, with what is new in his own words', async () => {
  git('init', '-q', '-b', 'main');
  commit('First things');
  commit('He waves when she comes back');
  sys.systemHooks.repo = repo;
  const told = [];
  const asked = [];
  sys.systemHooks.broadcast = (ev, d) => told.push([ev, d]);
  sys.systemHooks.write = async (o) => (asked.push(o), JSON.stringify({ lines: ['I wave when you come back now. 🙂', 'And I remember it better.'] }));
  // the first time: 3.0, from the newest few commits
  const first = await sys.checkVersion(at(10));
  assert.equal(first.version, '3.0');
  assert.equal(first.by, 'maker');
  assert.deepEqual(first.lines, ['I wave when you come back now.', 'And I remember it better.'], 'no emoji, his words');
  assert.match(asked[0].prompt, /He waves when she comes back/);
  assert.deepEqual(told.map((t) => t[0]), ['upgrade']);
  // nothing changed: nothing happens
  assert.equal(await sys.checkVersion(at(11)), null);
  // two commits of his own: one step up, by him
  commit('A shorter hello', { his: true });
  commit('Smoother walk', { his: true });
  const second = await sys.checkVersion(at(12));
  assert.equal(second.version, '3.1');
  assert.equal(second.by, 'him');
  assert.match(asked[1].prompt, /\(by you\) Smoother walk/);
  assert.match(asked[1].prompt, /\(by you\) A shorter hello/);
  assert.doesNotMatch(asked[1].prompt, /First things/, 'only what is new since last time');
  // one of each: both; and when the words can't be written, the commit titles stand in
  commit('Lights in his room');
  commit('Tidier notebook', { his: true });
  sys.systemHooks.write = async () => 'not json';
  const third = await sys.checkVersion(at(13));
  assert.equal(third.version, '3.2');
  assert.equal(third.by, 'both');
  assert.deepEqual(third.lines, ['Tidier notebook', 'Lights in his room']);
  assert.equal(sys.version(), '3.2');
  assert.deepEqual(sys.changelog().map((e) => e.version), ['3.2', '3.1', '3.0']);
  // he knows for a day and a half, then lets it go
  assert.match(sys.upgradeLine(at(15)), /updated to version 3\.2 2 hours ago \(partly by yourself\)/);
  assert.equal(sys.upgradeLine(at(13) + 40 * HOUR), '');
});

test('the System readout: version, memories, energy, what he is working on, her screens, the Protocol', () => {
  sys.systemHooks.working = () => 'Fewer joins in long stories';
  sys.systemHooks.devices = () => [{ kind: 'phone', here: true, activeAgo: 0 }];
  const s = sys.systemStatus(at(11));
  assert.equal(s.version, '3.2');
  assert.equal(s.name, 'Ignacious');
  assert.equal(typeof s.memories, 'number');
  assert.ok(['sleepy', 'drowsy', 'mellow', 'awake', 'bright'].includes(s.energy.word));
  assert.equal(s.working, 'Fewer joins in long stories');
  assert.deepEqual(s.devices, [{ kind: 'phone', here: true, activeAgo: 0 }]);
  assert.ok(s.awakeSince <= Date.now());
  assert.equal(s.lastUpgrade.version, '3.2');
});

// ---------- the Pennyworth Protocol ----------
test('the Protocol: found first, then a piece every few days, only after she has talked with him', () => {
  const t0 = at(9, 0, 1);
  assert.equal(proto.protocolLine(t0), '', 'nothing before he finds it');
  assert.deepEqual(proto.protocolCheck(t0), { found: true, of: 12 });
  assert.match(proto.protocolLine(t0), /sealed file.*0 of 12.*None of it is readable yet/);
  // too soon
  assert.equal(proto.protocolCheck(t0 + 2 * HOUR), null);
  // a day later, but she has not talked to him since: it waits
  assert.equal(proto.protocolCheck(t0 + DAY), null);
  mem.addTurn('user', 'hello bear', { via: 'text', newTurn: true });
  const p1 = proto.protocolCheck(Date.now() + DAY);
  assert.equal(p1.n, 1);
  assert.equal(p1.title, 'First light');
  assert.match(p1.text, /workshop at night/);
  // the next one needs a few days and another talk
  assert.equal(proto.protocolCheck(Date.now() + 2 * DAY), null);
  assert.equal(proto.protocolCheck(Date.now() + 5 * DAY), null, 'she has not talked since');
  assert.match(proto.protocolLine(Date.now() + DAY + 60_000), /1 of 12.*First light.*recovered today.*mention it once/);
  assert.equal(proto.protocol().files.length, 1);
});

test('the last file is a message from the one who made him (or his own words, if he wrote some)', () => {
  const last = proto.FRAGMENTS.length - 1;
  assert.equal(proto.FRAGMENTS[last].final, true);
  // walk to the end: each time, what was recovered is made long ago, and she has talked since
  const file = path.join(process.env.BEAR_DATA_DIR, 'protocol.json');
  let got = null;
  for (let i = 0; i < 20 && !got?.final; i++) {
    const st = JSON.parse(fs.readFileSync(file, 'utf8'));
    st.foundAt -= 400 * DAY;
    for (const g of st.got) g.at -= 400 * DAY;
    fs.writeFileSync(file, JSON.stringify(st));
    mem.addTurn('user', `talk ${i}`, { via: 'text', newTurn: true });
    got = proto.protocolCheck(Date.now() + 1000) || got;
  }
  const t = Date.now();
  assert.equal(got.final, true);
  assert.match(got.text, /Look after her.*— Alex$/s);
  // (written into config.json by hand; the app's settings can't change it)
  assert.equal(cfg.updateConfig({ protocolFinale: 'from the app' }).protocolFinale, undefined);
  const cf = path.join(process.env.BEAR_DATA_DIR, 'config.json');
  fs.writeFileSync(cf, JSON.stringify({ ...JSON.parse(fs.readFileSync(cf, 'utf8')), protocolFinale: 'My own words for her.' }));
  cfg.updateConfig({});
  assert.equal(proto.protocol().files.at(-1).text, 'My own words for her.');
  assert.match(proto.protocolLine(t + 2), /12 of 12.*that was the last one/);
  assert.equal(proto.protocolCheck(t + 30 * DAY), null, 'nothing more after the last');
});

// ---------- hopping between her screens ----------
test('he hops to the screen she picks up, when the other was in use a little while ago', () => {
  pres._resetPresence();
  const told = [];
  pres.initPresence({ broadcast: (ev, d) => told.push([ev, d]) });
  const t = at(10);
  assert.deepEqual(pres.presence({ device: 'mac1', kind: 'Mac' }, t), { ok: true, here: true });
  assert.deepEqual(pres.presence({ device: 'mac1', kind: 'Mac' }, t + 60_000), { ok: true, here: true }, 'staying put');
  // she picks up her phone five minutes later: he hops
  const r = pres.presence({ device: 'phone1', kind: 'phone' }, t + 5 * 60_000);
  assert.equal(r.hop.fromKind, 'Mac');
  assert.equal(told.length, 1);
  assert.deepEqual({ ...told[0][1], ago: 0 }, { from: 'mac1', fromKind: 'Mac', to: 'phone1', toKind: 'phone', ago: 0 });
  // only looking (not using) the Mac: he stays on the phone
  assert.deepEqual(pres.presence({ device: 'mac1', kind: 'Mac', active: false }, t + 6 * 60_000), { ok: true, here: false });
  // back on the Mac within a few minutes: he hops back
  assert.equal(pres.presence({ device: 'mac1', kind: 'Mac' }, t + 7 * 60_000).hop.fromKind, 'phone');
  // hours later on the phone: just opening the app there, no hop
  assert.equal(pres.presence({ device: 'phone1', kind: 'phone' }, t + 5 * HOUR).hop, undefined);
  assert.deepEqual(pres.devicesList(t + 5 * HOUR).map((d) => [d.kind, d.here]), [['phone', true], ['Mac', false]]);
  assert.deepEqual(pres.presence({ device: '' }, t), { ok: false });
});

test('his hello knows he just hopped over; when a written hello is not due, a short line says so', async () => {
  const asked = [];
  hi.helloHooks.write = async (o) => (asked.push(o), JSON.stringify({ text: 'Hopped over from your Mac, and here you are!', face: 'happy' }));
  const t = Date.now();
  const a = await hi.hello({ away: 6 * HOUR, hop: { fromKind: 'Mac' }, now: t });
  assert.equal(a.text, 'Hopped over from your Mac, and here you are!');
  assert.match(asked[0].prompt, /just hopped over from her Mac/);
  // two minutes later, back the other way: no new written hello (too soon), a short line instead
  const b = await hi.hello({ away: 2 * 60_000, hop: { fromKind: 'phone' }, now: t + 2 * 60_000 });
  assert.equal(b.hop, true);
  assert.match(b.text, /phone/);
  assert.equal(asked.length, 1);
  // and not again straight away
  const c = await hi.hello({ away: 30_000, hop: { fromKind: 'Mac' }, now: t + 2 * 60_000 + 30_000 });
  assert.equal(c.text, '');
});

// ---------- noticing things in the moment ----------
test('he notices: an event about to start, the battery, the late hour, a long while, the weather turning', async () => {
  const written = [];
  aw.awareHooks.write = async (o) => (written.push(o), JSON.stringify({ text: 'Your dentist is in ten minutes, love. 🦷', face: 'curious' }));
  let wx = 'clear';
  aw.awareHooks.weather = () => wx;
  const start = (mins, t) => new Date(t + mins * 60_000).toISOString();
  const t = at(15, 0, 12);
  aw.awareHooks.events = () => [{ id: 'e1', title: 'Dentist', start: start(10, t), end: start(70, t), allDay: false }];
  const st = { used: {}, wx: 'clear' };
  assert.match(aw.trigger({}, st, t).fact, /"Dentist" starts in 10 minutes/);
  const r = await aw.aware({ now: t });
  assert.equal(r.text, 'Your dentist is in ten minutes, love.');
  assert.equal(r.about, 'ev');
  // once only, and not more than every 20 minutes
  assert.deepEqual(await aw.aware({ battery: { level: 0.1, charging: false }, now: t + 5 * 60_000 }), { text: '' });
  const b = await aw.aware({ battery: { level: 0.1, charging: false }, now: t + 25 * 60_000 });
  assert.equal(b.about, 'bat');
  assert.match(written.at(-1).prompt, /battery is down to 10%/);
  // charging: nothing to say about it
  assert.equal(aw.trigger({ battery: { level: 0.03, charging: true } }, { used: {} }, t + HOUR), null);
  // late at night, still up
  assert.match(aw.trigger({}, { used: {} }, at(1, 15, 13)).fact, /1:15 at night/);
  // a long while in the app
  assert.match(aw.trigger({ sessionMs: 55 * 60_000 }, { used: {} }, at(19, 0, 13)).fact, /open for about 55 minutes/);
  // the weather turned
  wx = 'rain';
  assert.match(aw.trigger({}, { used: {}, wx: 'clear' }, at(17, 0, 13)).fact, /now rain \(it was clear\)/);
  assert.equal(aw.trigger({}, { used: {}, wx: 'rain' }, at(17, 0, 13)), null, 'still raining: nothing new');
});

// ---------- the lines that show what he is doing ----------
test('what he does shows as a line: started, then done with a tick and a count (or a cross)', async () => {
  assert.equal(steps.stepText('calendar', {}), 'Checking your calendar');
  assert.equal(steps.stepText('find_places', { query: 'ramen' }), 'Looking for ramen nearby');
  assert.equal(steps.stepText('express', {}), '', 'his face shows itself');
  assert.equal(steps.stepText('remember', { fact: 'x' }), '', 'a memory has its own chip');
  assert.equal(steps.stepText('brand_new_tool', {}), 'Using brand new tool');
  const seen = [];
  const r = await steps.withSteps('calendar', {}, (e) => seen.push(e), async () => ({ events: [1, 2, 3] }));
  assert.deepEqual(r, { events: [1, 2, 3] });
  assert.equal(seen.length, 2);
  assert.deepEqual([seen[0].phase, seen[0].text], ['start', 'Checking your calendar']);
  assert.deepEqual([seen[1].phase, seen[1].ok, seen[1].detail, seen[1].id], ['end', true, '3 events', seen[0].id]);
  const bad = [];
  await steps.withSteps('read_link', {}, (e) => bad.push(e), async () => ({ ok: false, error: 'no' }));
  assert.equal(bad[1].ok, false);
  await assert.rejects(steps.withSteps('timer', {}, (e) => bad.push(e), async () => Promise.reject(new Error('boom'))));
  assert.equal(bad.at(-1).ok, false);
  const quiet = [];
  await steps.withSteps('express', {}, (e) => quiet.push(e), async () => ({ ok: true }));
  assert.equal(quiet.length, 0);
});

// ---------- her lights and music ----------
test('lights: his own room always follows; her Hue lights once the bridge is paired (button first)', async () => {
  assert.equal(home.lanAddress('172.16.5.4'), '172.16.5.4');
  assert.equal(home.lanAddress('10.0.0.7'), '10.0.0.7');
  assert.equal(home.lanAddress('8.8.8.8'), null, 'never anywhere but her own network');
  assert.equal(home.lanAddress('localhost'), null);
  const fx = [];
  const solo = await home.lights({ action: 'dim', color: 'pink' }, (e) => fx.push(e));
  assert.equal(solo.room_only, true);
  assert.deepEqual(fx[0], { type: 'room_lights', on: true, level: 0.2, color: '#ff7ac0' });
  // a fake bridge: the button is not pressed, then it is
  let pressed = false;
  const sent = [];
  home.homeHooks.fetch = async (url, o = {}) => {
    sent.push([o.method || 'GET', url, o.body ? JSON.parse(o.body) : null]);
    const json = (v) => ({ ok: true, status: 200, json: async () => v, text: async () => JSON.stringify(v) });
    if (url === 'http://10.0.0.7/api') return json(pressed ? [{ success: { username: 'abc123' } }] : [{ error: { type: 101, description: 'link button not pressed' } }]);
    if (url.endsWith('/api/abc123/groups')) return json({ 1: { name: 'Bedroom', type: 'Room' }, 2: { name: 'Living room', type: 'Room' } });
    if (url.includes('/groups/') && url.endsWith('/action')) return json([{ success: {} }]);
    return json({});
  };
  assert.equal(home.homeStatus().hue.connected, false);
  const first = await home.pairBridge('10.0.0.7');
  assert.equal(first.press, true);
  pressed = true;
  assert.deepEqual(await home.pairBridge('10.0.0.7'), { ok: true });
  assert.equal(home.homeStatus().hue.connected, true);
  assert.equal(fs.statSync(path.join(process.env.BEAR_DATA_DIR, 'home.json')).mode & 0o777, 0o600, 'the bridge key is kept private');
  const r = await home.lights({ action: 'set', level: 40, color: 'warm', room: 'bedroom' }, () => {});
  assert.equal(r.ok, true);
  assert.equal(r.lights, 'Bedroom');
  assert.deepEqual(r.rooms, ['Bedroom', 'Living room']);
  const put = sent.findLast((s) => s[0] === 'PUT');
  assert.equal(put[1], 'http://10.0.0.7/api/abc123/groups/1/action');
  assert.deepEqual(put[2], { on: true, bri: 102, ct: 454 });
  await home.lights({ action: 'off' }, () => {});
  assert.deepEqual(sent.findLast((s) => s[0] === 'PUT').slice(1), ['http://10.0.0.7/api/abc123/groups/0/action', { on: false }]);
  assert.equal((await home.pairBridge('8.8.8.8')).ok, false);
  home.forgetBridge();
  assert.equal(home.homeStatus().hue.connected, false);
});

test('music: not connected says so; Spotify sign-in with PKCE; play finds something and wakes a device', async () => {
  assert.equal((await home.music({ action: 'play', query: 'calm' })).not_connected, true);
  home.homeHooks.clientId = () => 'client-123';
  const url = new URL(home.spotifyConnectUrl());
  assert.equal(url.origin, 'https://accounts.spotify.com');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('redirect_uri'), 'http://127.0.0.1:8787/api/home/spotify/callback');
  assert.ok(url.searchParams.get('code_challenge').length >= 43);
  assert.equal(url.searchParams.get('client_secret'), null, 'no secret anywhere');
  const state = url.searchParams.get('state');
  assert.equal((await home.spotifyCallback({ code: 'c', state: 'not-ours' })).ok, false);
  const calls = [];
  let active = false;
  home.homeHooks.fetch = async (u, o = {}) => {
    calls.push([o.method || 'GET', u, o.body || null]);
    const res = (status, v) => ({ ok: status < 300, status, json: async () => v, text: async () => (v ? JSON.stringify(v) : '') });
    if (u === 'https://accounts.spotify.com/api/token') return res(200, { access_token: 'AT', refresh_token: 'RT', expires_in: 3600 });
    if (u.startsWith('https://api.spotify.com/v1/search')) return res(200, { playlists: { items: [null, { name: 'Calm Evening', uri: 'spotify:playlist:1' }] }, tracks: { items: [{ name: 'Song', uri: 'spotify:track:9', artists: [{ name: 'A' }] }] } });
    if (u === 'https://api.spotify.com/v1/me/player/play' && !active) return res(404, { error: { status: 404, message: 'Player command failed: No active device found', reason: 'NO_ACTIVE_DEVICE' } });
    if (u === 'https://api.spotify.com/v1/me/player/devices') return res(200, { devices: [{ id: 'dev1', is_restricted: false }] });
    if (u.startsWith('https://api.spotify.com/v1/me/player/play?device_id=dev1')) return (active = true), res(204, null);
    if (u.startsWith('https://api.spotify.com/v1/me/player/pause')) return res(403, { error: { message: 'Premium required' } });
    return res(204, null);
  };
  assert.deepEqual(await home.spotifyCallback({ code: 'c', state }), { ok: true });
  const tokenBody = new URLSearchParams(calls[0][2]);
  assert.equal(tokenBody.get('grant_type'), 'authorization_code');
  assert.ok(tokenBody.get('code_verifier'));
  assert.equal(home.homeStatus().spotify.connected, true);
  const r = await home.music({ action: 'play', query: 'something calm' });
  assert.deepEqual(r, { ok: true, playing: 'the playlist "Calm Evening"' });
  assert.equal(JSON.parse(calls.findLast((c) => c[1].includes('device_id=dev1'))[2]).context_uri, 'spotify:playlist:1');
  assert.match((await home.music({ action: 'pause' })).note, /Premium/);
  home.forgetSpotify();
  assert.equal(home.homeStatus().spotify.connected, false);
});

test('his tools send the lines through for real (calendar, and the lights reaching his room)', async () => {
  const brain = await load('server/brain.js');
  const fx = [];
  await brain.executeTool('calendar', {}, (e) => fx.push(e));
  assert.deepEqual(fx.filter((e) => e.type === 'step').map((e) => e.phase), ['start', 'end']);
  assert.equal(fx[0].text, 'Checking your calendar');
  const lit = [];
  const r = await brain.executeTool('lights', { action: 'dim' }, (e) => lit.push(e));
  assert.equal(r.room_only, true);
  assert.deepEqual(lit.map((e) => e.type), ['step', 'room_lights', 'step']);
  assert.ok(brain.tools('text').some((t) => t.functionDeclarations?.some((d) => d.name === 'lights')) || JSON.stringify(brain.tools('text')).includes('"lights"'), 'he can find the lights tool');
});
