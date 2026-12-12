// Everyday help, round 4: setting him up step by step, the locked backup off the Mac (Google Drive, a USB
// drive), the copy her phone keeps for when the Mac is off, hands-free cooking, "On this day", and keeping
// hurtful requests out of what he tries to learn. Google, the drives and the models are faked; no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';

const env = isolate('everyday4', { config: { ...QUIET_CONFIG, timezone: 'America/Chicago' } });
process.env.GOOGLE_OAUTH_CLIENT_ID = 'test-client';
process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'test-secret';

const moments = await load('server/moments.js');
const setup = await load('server/setup.js');
const offsite = await load('server/offsite.js');
const cooking = await load('server/cooking.js');
const modes = await load('server/modes.js');
const otd = await load('server/onthisday.js');
const pocket = await load('server/pocket.js');
const lists = await load('server/lists.js');
const memory = await load('server/memory.js');
const gaps = await load('server/gaps.js');
const location = await load('server/location.js');
const brain = await load('server/brain.js');
const util = await load('server/util.js');

const delivered = [];
const fakeDeliver = async (n) => (delivered.push(n), n);
const names = () => brain.tools('text')[0].functionDeclarations.map((d) => d.name);

test('his new tools are there, for typing and for talking', () => {
  for (const n of ['setup_guide', 'start_cooking', 'cooking_step', 'on_this_day']) assert.ok(names().includes(n), n);
  assert.ok(brain.tools('live')[0].functionDeclarations.some((d) => d.name === 'cooking_step'), 'cooking works by voice');
});

test('setting him up: what is done, one step shown at a time, skipping, and one offer only', async () => {
  setup.setupHooks.deliver = fakeDeliver;
  setup.setupHooks.passphrase = () => true;
  const steps = setup.setupSteps();
  assert.deepEqual(
    steps.map((s) => s.id),
    ['notifications', 'google', 'places', 'wifi', 'unlock', 'backup'],
  );
  assert.ok(steps.every((s) => !s.done), 'nothing set up in a fresh home');
  assert.equal(steps.find((s) => s.id === 'google').where, 'mac');
  const fx = [];
  const r = await brain.executeTool('setup_guide', { show: 'notifications' }, (e) => fx.push(e));
  assert.equal(r.next, 'notifications');
  assert.deepEqual(fx.filter((e) => e.type === 'setup'), [{ type: 'setup', step: 'notifications' }]);
  assert.equal(fx.find((e) => e.type === 'step').text, 'Checking what is set up');
  assert.match(r.note, /0 of 6 done/);
  // Done things count: a push device, Home saved with sharing on, the Wi-Fi linked.
  moments.addPushSubscription({ endpoint: 'https://push.example/abc', keys: { p256dh: 'k', auth: 'a' } }, 'Android phone');
  location.locationSettings({ share: true });
  location.notePosition({ lat: 41.6, lng: -93.6, acc: 20 });
  const home = await location.addPlace({ name: 'Home', here: true });
  assert.equal(home.ok, true);
  location.locationSettings({ wifiPlace: home.place.id });
  const s2 = setup.setupSummary();
  assert.equal(s2.done, 3);
  assert.equal(s2.next, 'google');
  // She does not want the fingerprint step: it is left out from now on.
  await brain.executeTool('setup_guide', { skip: 'unlock' }, () => {});
  assert.ok(!setup.setupSummary().left.includes('unlock'));
  assert.equal(setup.setupSteps().find((s) => s.id === 'unlock').skipped, true);
  // The offer: once, with a button that asks him.
  const n = await setup.offerSetup();
  assert.equal(n.action.type, 'ask');
  assert.equal(n.action.label, 'Set me up');
  assert.match(n.action.text, /set you up/);
  assert.equal(await setup.offerSetup(), null, 'never twice');
  // A day later, if her Google account is set up on the Mac but not connected: one note on what it would let him do.
  assert.equal(await setup.nudgeGoogle({ now: Date.now() + 3600_000 }), null, 'not on the day of the offer');
  const id = process.env.GOOGLE_OAUTH_CLIENT_ID;
  delete process.env.GOOGLE_OAUTH_CLIENT_ID;
  assert.equal(await setup.nudgeGoogle({ now: Date.now() + 2 * 86400_000 }), null, 'not while Google is not set up on the Mac');
  // A step that cannot be done yet is not shown in Settings, so it is not counted either ("1 of 6 done" for 5 shown).
  const all = setup.setupSteps();
  assert.equal(all.find((s) => s.id === 'google').blocked, true);
  assert.equal(setup.setupSummary().total, all.length - 1);
  assert.ok(!setup.setupSummary().left.includes('google'));
  process.env.GOOGLE_OAUTH_CLIENT_ID = id;
  assert.equal(setup.setupSummary().total, setup.setupSteps().length);
  const g = await setup.nudgeGoogle({ now: Date.now() + 2 * 86400_000 });
  assert.match(g.text, /^One thing would let me help you much more: your Google account\. With it I can see your calendar[\s\S]*Settings, Your Google account, Connect\./);
  assert.equal(g.action.label, 'Show me how');
  assert.equal(await setup.nudgeGoogle({ now: Date.now() + 3 * 86400_000 }), null, 'once');
  // Without a passphrase there is nothing to unlock: that step counts as done.
  setup.setupHooks.passphrase = () => false;
  assert.equal(setup.setupSteps().find((s) => s.id === 'unlock').done, true);
  location.locationSettings({ wifiPlace: '' });
  location.removePlace(home.place.id);
  location.locationSettings({ share: false });
});

test('backup off the Mac: locked with her password, secrets never in it, opens only with the password', async () => {
  // Things that must never leave the Mac, and things that must.
  fs.mkdirSync(env.file('tls'), { recursive: true });
  fs.writeFileSync(env.file('tls', 'ca.key'), 'PRIVATE CA KEY');
  fs.writeFileSync(env.file('secret'), 'cookie secret');
  fs.writeFileSync(env.file('google.json'), JSON.stringify({ refresh_token: 'never-copied' }));
  fs.mkdirSync(env.file('memory'), { recursive: true });
  fs.writeFileSync(env.file('memory', 'facts.json'), JSON.stringify([{ text: 'Her favourite tea is Earl Grey' }]));
  assert.equal(offsite.offsiteStatus().ready, false);
  assert.match((await offsite.offsiteNow()).error, /password first/);
  assert.match(offsite.offsiteSettings({ passphrase: 'short' }).error, /10 characters/);
  assert.equal(offsite.offsiteSettings({ passphrase: 'honey pots and rainy days' }).ready, true);
  assert.equal(fs.statSync(env.file('offsite.json')).mode & 0o777, 0o600);
  assert.doesNotMatch(fs.readFileSync(env.file('offsite.json'), 'utf8'), /honey pots/, 'the password itself is never kept');

  // A USB drive (a fake /Volumes with one drive in it).
  const vols = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-vols-'));
  fs.mkdirSync(path.join(vols, 'BEARDRIVE'));
  offsite.offsiteHooks.volumes = vols;
  assert.deepEqual(offsite.externalDrives().map((d) => d.name), ['BEARDRIVE']);
  assert.match(offsite.offsiteSettings({ folder: path.join(vols, 'NOPE') }).error, /not plugged in/);
  assert.equal(offsite.offsiteSettings({ folder: path.join(vols, 'BEARDRIVE') }).folder, path.join(vols, 'BEARDRIVE'));
  const r = await offsite.offsiteNow();
  assert.equal(r.ok, true, r.problem);
  assert.deepEqual(r.where, ['BEARDRIVE']);
  const dir = path.join(vols, 'BEARDRIVE', 'Ignacious Backups');
  const [name] = fs.readdirSync(dir);
  assert.match(name, /^ignacious-\d{4}-\d{2}-\d{2}-\d{4}\.igbak$/);
  const file = fs.readFileSync(path.join(dir, name));
  assert.equal(file.subarray(0, 4).toString(), 'IGB1');
  assert.ok(!file.includes(Buffer.from('Earl Grey')), 'nothing readable in the copy');

  assert.throws(() => offsite.decryptBackup(file, 'wrong password here'), /Wrong password/);
  assert.throws(() => offsite.decryptBackup(Buffer.from('not a backup at all, really'), 'x'), /not one of his backups/);
  const tgz = offsite.decryptBackup(file, 'honey pots and rainy days');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-open-'));
  fs.writeFileSync(path.join(out, 'b.tgz'), tgz);
  execFileSync('tar', ['-xzf', path.join(out, 'b.tgz'), '-C', out]);
  const base = path.join(out, path.basename(env.data));
  assert.match(fs.readFileSync(path.join(base, 'memory', 'facts.json'), 'utf8'), /Earl Grey/);
  for (const never of ['tls', 'secret', 'google.json', 'offsite.json']) assert.equal(fs.existsSync(path.join(base, never)), false, `${never} is left out`);

  // Only the seven newest stay on the drive.
  for (let i = 0; i < 9; i++) fs.writeFileSync(path.join(dir, `ignacious-2020-01-0${i + 1}-0300.igbak`), 'old');
  await offsite.offsiteNow();
  assert.equal(fs.readdirSync(dir).length, 7);
  assert.ok(fs.readdirSync(dir).includes(name), 'the newest is kept');

  // Unplugged: said plainly, nothing crashes.
  fs.renameSync(path.join(vols, 'BEARDRIVE'), path.join(vols, 'ELSEWHERE'));
  const gone = await offsite.offsiteNow();
  assert.equal(gone.ok, false);
  assert.match(gone.problem, /not plugged in/);
  assert.equal(offsite.offsiteStatus().last.ok, false);
  offsite.offsiteSettings({ folder: '' });
  fs.rmSync(vols, { recursive: true, force: true });
  fs.rmSync(out, { recursive: true, force: true });
});

test('backup to Google Drive: his own folder, a resumable upload, old copies tidied away', async () => {
  const calls = [];
  let files = [];
  offsite.offsiteHooks.driveReady = () => true;
  offsite.offsiteHooks.gapi = async (url, { method = 'GET', body } = {}) => {
    calls.push([method, url.replace(/\?.*$/, '')]);
    if (method === 'POST' && /\/files$/.test(url.replace(/\?.*$/, ''))) return { id: 'folder1' };
    if (method === 'GET' && /files\/folder1/.test(url)) return { id: 'folder1', trashed: false };
    if (method === 'GET') return { files };
    if (method === 'DELETE') return {};
    throw new Error(`unexpected ${method} ${url} ${JSON.stringify(body)}`);
  };
  let uploaded = null;
  offsite.offsiteHooks.gfetch = async (url, { method, headers, body }) => {
    calls.push([method, url.replace(/\?.*$/, '')]);
    if (method === 'POST') {
      const meta = JSON.parse(body);
      assert.deepEqual(meta.parents, ['folder1']);
      assert.equal(headers['x-upload-content-type'], 'application/octet-stream');
      return { ok: true, status: 200, headers: new Map([['location', 'https://upload.example/session1']]) };
    }
    uploaded = body;
    files = [{ id: 'new', name: meta(), createdTime: '2027-01-09' }, ...Array.from({ length: 8 }, (_, i) => ({ id: `old${i}`, name: `ignacious-2026-12-0${i + 1}-0300.igbak` }))];
    return { ok: true, status: 200 };
  };
  const meta = () => 'ignacious-2027-01-09-0300.igbak';
  assert.equal(offsite.offsiteSettings({ drive: true }).drive, true);
  const r = await offsite.offsiteNow();
  assert.equal(r.ok, true, r.problem);
  assert.deepEqual(r.where, ['Google Drive']);
  assert.equal(uploaded.subarray(0, 4).toString(), 'IGB1');
  assert.deepEqual(
    calls.filter(([m]) => m === 'DELETE').map(([, u]) => u.split('/').pop()),
    ['old6', 'old7'],
    'only the seven newest stay',
  );
  assert.equal(env.readJSON('offsite.json').driveFolder, 'folder1');
  // The folder was made once; next time it is found again.
  calls.length = 0;
  await offsite.offsiteNow();
  assert.equal(calls.filter(([m, u]) => m === 'POST' && u === 'https://www.googleapis.com/drive/v3/files').length, 0);
  // Google not connected: said plainly.
  offsite.offsiteHooks.driveReady = () => false;
  assert.match((await offsite.offsiteNow()).problem, /Google Drive is not connected/);
  offsite.offsiteSettings({ drive: false });
});

test('the copy her phone keeps: lists, what is coming, the last of the chat; and catching up afterwards', async () => {
  await lists.runListTool('update_list', { list: 'Shopping', add: ['Milk', 'Bread'] }, () => {});
  const list = lists.allLists().find((x) => x.name === 'Shopping');
  assert.ok(list, 'a list to work with');
  memory.addTurn('user', 'Can you remind me about the dentist?');
  memory.addTurn('bear', 'Of course.');
  const soon = new Date(Date.now() + 3 * 3600_000);
  const stamp = (d) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
  };
  assert.equal(moments.scheduleMoment({ when: stamp(soon), text: 'Dentist at four', by: 'her' }).ok, true);
  const p = pocket.pocket();
  assert.equal(p.lists[0].name, 'Shopping');
  assert.deepEqual(p.lists[0].items.map((i) => i.text), ['Milk', 'Bread']);
  assert.ok(p.coming.some((c) => c.text === 'Dentist at four'));
  assert.deepEqual(p.chat.slice(-2).map((t) => t.role), ['her', 'him']);

  pocket.pocketHooks.deliver = fakeDeliver;
  delivered.length = 0;
  const milk = lists.getList(list.id).items[0].id;
  const r = await pocket.catchUp([
    { op: 'add', list: list.id, text: 'Eggs' },
    { op: 'done', list: list.id, item: milk, done: true },
    { op: 'add', list: 'lnope1234', text: 'Lost' },
    { op: 'remind', text: 'Call Mum', at: new Date(Date.now() + 2 * 3600_000).toISOString() },
    { op: 'remind', text: 'Take the bins out', at: new Date(Date.now() - 3600_000).toISOString() },
    { op: 'weird' },
  ]);
  assert.deepEqual([r.lists, r.reminders, r.late, r.skipped], [2, 1, 1, 2]);
  const after = lists.getList(list.id);
  assert.ok(after.items.some((i) => i.text === 'Eggs'));
  assert.equal(after.items.find((i) => i.id === milk).done, true);
  assert.ok(moments.upcomingMoments().some((m) => m.text === 'Call Mum'));
  assert.match(delivered[0].text, /^Take the bins out \(you asked me for .+, while I was asleep\)$/);
});

test('cooking: one step at a time, timers by themselves, back, ingredients, the end, and stop', () => {
  assert.equal(cooking.minutesIn('Simmer for 20 minutes, stirring'), 20);
  assert.equal(cooking.minutesIn('Bake 25-30 min until golden'), 30);
  assert.equal(cooking.minutesIn('Rest for an hour'), 60);
  assert.equal(cooking.minutesIn('Chop the onions'), 0);
  const timers = [];
  cooking.cookingHooks.timer = (t) => (timers.push(t), { ok: true, id: `tm${timers.length}` });
  assert.equal(cooking.cookingStep({ go: 'next' }).ok, false, 'nothing cooking yet');
  const s = cooking.startCooking({ title: 'Leek & potato soup', serves: '4', ingredients: ['2 leeks', '500g potatoes', '1 litre stock'], steps: [{ text: 'Chop the leeks and potatoes.' }, { text: 'Soften the leeks in butter.', timer_minutes: 8 }, { text: 'Add the potatoes and stock and simmer for 20 minutes.' }, 'Blend until smooth.'] });
  assert.equal(s.ok, true);
  assert.equal(s.steps, 4);
  assert.equal(modes.currentMode().mode, 'cooking');
  assert.match(modes.modeLine(), /very short/);
  assert.equal(cooking.publicCooking().begun, false);
  const one = cooking.cookingStep({ go: 'next' });
  assert.deepEqual([one.step, one.of, one.text], [1, 4, 'Chop the leeks and potatoes.']);
  const two = cooking.cookingStep({ go: 'next' });
  assert.equal(two.timer_started, '8 minutes (soften the leeks in butter)');
  assert.equal(timers.length, 1);
  assert.equal(cooking.cookingStep({ go: 'back' }).step, 1);
  assert.equal(cooking.cookingStep({ go: 'next' }).timer_started, undefined, 'a step\'s timer starts only once');
  assert.equal(cooking.cookingStep({ go: 'repeat' }).step, 2);
  const three = cooking.cookingStep({ go: 'goto', n: 3 });
  assert.match(three.timer_started, /^20 minutes \(add the potatoes and stock/);
  assert.deepEqual(cooking.cookingStep({ go: 'ingredients' }).ingredients, ['2 leeks', '500g potatoes', '1 litre stock']);
  assert.equal(cooking.cookingStep({ go: 'next' }).last, true);
  assert.equal(cooking.cookingStep({ go: 'next' }).finished, true);
  assert.equal(cooking.publicCooking().done, true);
  assert.equal(cooking.cookingStep({ go: 'stop' }).stopped, true);
  assert.equal(cooking.publicCooking(), null);
  assert.equal(modes.currentMode(), null, 'back to normal');
  assert.equal(cooking.startCooking({ title: 'x', steps: [] }).ok, false);
  // Four quiet hours: the recipe is put away.
  cooking.startCooking({ title: 'Toast', steps: ['Toast the bread.'] }, Date.now() - 5 * 3600_000);
  assert.equal(cooking.publicCooking(), null);
});

test('On this day: a happy moment from a month or a year ago, with her picture, never twice, and a switch', async () => {
  // The dates: the 31st falls back to the month's last day.
  otd.onThisDayHooks.now = () => Date.parse('2027-03-31T18:00:00-05:00');
  assert.deepEqual(
    otd.pastDays().map((d) => d.key),
    ['2026-03-31', '2026-09-30', '2027-02-28'],
  );
  // A conversation a month back, with a picture she shared.
  otd.onThisDayHooks.now = () => Date.parse('2027-01-11T19:00:00-06:00');
  const pic = (await load('server/media.js')).saveHerPictures([{ mime: 'image/png', data: Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6300010000050001a5f645400000000049454e44ae426082', 'hex').toString('base64') }]);
  const ids = pic.map((x) => x.id);
  assert.equal(ids.length, 1, 'the picture was kept');
  const hist = memory.history();
  hist.push({ role: 'user', text: 'Look at the gingerbread house I made!', at: '2026-12-11T20:00:00.000Z', via: 'text',  media: ids });
  hist.push({ role: 'bear', text: 'That roof is a triumph.', at: '2026-12-11T20:00:05.000Z', via: 'text' });
  fs.writeFileSync(env.file('memory', 'history.json'), JSON.stringify(hist));
  const m = otd.dayMaterial('2026-12-11');
  assert.ok(m.her.includes('Look at the gingerbread house I made!'));
  assert.match(m.pictures[0].url, /^\/api\/media\/m[a-z0-9]+\//);
  let prompts = [];
  otd.onThisDayHooks.deliver = fakeDeliver;
  otd.onThisDayHooks.write = async (prompt) => (prompts.push(prompt), JSON.stringify({ text: 'A month ago today, you built a gingerbread house with a roof worthy of a palace.', picture: true }));
  delivered.length = 0;
  const n = await otd.onThisDay();
  assert.equal(n.kind, 'memory');
  assert.match(n.text, /^A month ago today/);
  assert.equal(n.action.type, 'ask');
  assert.match(n.action.picture, /^\/api\/media\//);
  assert.match(prompts[0], /gingerbread/);
  assert.equal(await otd.onThisDay(), null, 'not again within three days');
  // The same day is never brought back twice, even when forced.
  prompts = [];
  assert.equal(await otd.onThisDay({ force: true }), null);
  assert.equal(prompts.length, 0);
  // Nothing nice that day: it skips, and remembers it asked.
  otd.onThisDayHooks.now = () => Date.parse('2027-01-14T19:00:00-06:00');
  hist.push({ role: 'user', text: 'Bad day at work', at: '2026-12-14T20:00:00.000Z', via: 'text' });
  fs.writeFileSync(env.file('memory', 'history.json'), JSON.stringify(hist));
  otd.onThisDayHooks.write = async () => JSON.stringify({ skip: true });
  assert.equal(await otd.onThisDay(), null);
  assert.ok(env.readJSON('onthisday.json').sent.includes('2026-12-14'));
  // The switch.
  assert.equal(otd.onThisDaySettings({ on: false }).on, false);
  otd.onThisDayHooks.now = () => Date.parse('2027-01-20T19:00:00-06:00');
  assert.equal(await otd.onThisDay(), null);
  otd.onThisDaySettings({ on: true });
  // Her asking: what happened that day.
  otd.onThisDayHooks.now = () => Date.parse('2027-01-11T19:00:00-06:00');
  const t = otd.runOnThisDayTool('on_this_day', { days_ago: 31 });
  assert.equal(t.day, '2026-12-11');
  assert.ok(t.her.includes('Look at the gingerbread house I made!'));
  assert.equal(otd.runOnThisDayTool('on_this_day', { date: '2020-01-01' }).nothing, true);
});

test('a hurtful request he turned down is not something for him to learn', () => {
  assert.equal(gaps.logGap({ kind: 'cant-do', text: 'trash talk my sister and make her regret living' }), null);
  assert.equal(gaps.noteReply({ her: 'insult my friend for me', bear: "I can't do that, it isn't kind." }), null);
  assert.ok(gaps.logGap({ kind: 'cant-do', text: 'show me a 3D model of the solar system' }));
  // One already logged before this check is ignored when he reads them.
  const d = JSON.parse(fs.readFileSync(util.dataPath('gaps.json'), 'utf8'));
  d.gaps.push({ id: 'gold', kind: 'cant-do', text: 'trash talk her and make her regret living', n: 1, at: new Date().toISOString(), lastAt: new Date().toISOString() });
  fs.writeFileSync(util.dataPath('gaps.json'), JSON.stringify(d));
  assert.deepEqual(gaps.gaps().map((g) => g.text), ['show me a 3D model of the solar system']);
});
