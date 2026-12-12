// His phone line (server/phone.js): texts and calls to her number only, within a few a day; a call she misses in
// the app rings her real phone; her texts are answered by text. The phone service is a stand-in here.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';

isolate('phone', { config: { ...QUIET_CONFIG, timezone: 'UTC', bearName: 'Ignacious Pennyworth' } });
const phone = await load('server/phone.js');
const moments = await load('server/moments.js');
const { updateConfig } = await load('server/config.js');

const sent = [];
let inbox = [];
let now = Date.parse('2026-12-14T15:00:00Z');
Object.assign(phone.phoneHooks, {
  now: () => now,
  env: () => ({ TWILIO_ACCOUNT_SID: 'AC_test', TWILIO_AUTH_TOKEN: 'tok_test', TWILIO_FROM: '+15005550006' }),
  fetch: async (url, opts = {}) => {
    sent.push({ url: String(url), method: opts.method || 'GET', auth: opts.headers?.authorization, body: opts.body ? Object.fromEntries(new URLSearchParams(opts.body)) : null });
    if (/Messages\.json\?/.test(url)) return { ok: true, json: async () => ({ messages: inbox }) };
    return { ok: true, json: async () => ({ sid: 'SM1' }) };
  },
});

test('not set up: no keys or no number, and he says so', async () => {
  const env = phone.phoneHooks.env;
  phone.phoneHooks.env = () => ({});
  assert.equal(phone.phoneReady(), false);
  assert.match((await phone.runPhoneTool({ how: 'text', text: 'hi' })).error, /not set up/);
  phone.phoneHooks.env = env;
  assert.equal(phone.phoneReady(), false, 'still needs her number');
  assert.equal(phone.phoneLine(), '');
  updateConfig({ herPhone: '+1 515 555 0123' });
  assert.equal(phone.phoneReady(), true);
  assert.match(phone.phoneLine(), /phone_her/);
  assert.equal(sent.length, 0);
});

test('a text and a call go to her number only, in plain words, a few a day', async () => {
  const t = await phone.runPhoneTool({ how: 'text', text: 'Your list:\n- **milk**\n- [eggs](https://x.test)', to: '+19995550000' });
  assert.deepEqual(t, { ok: true, sent: 'text' });
  const m = sent.at(-1);
  assert.equal(m.url, 'https://api.twilio.com/2010-04-01/Accounts/AC_test/Messages.json');
  assert.equal(m.auth, `Basic ${Buffer.from('AC_test:tok_test').toString('base64')}`);
  assert.deepEqual(m.body, { To: '+15155550123', From: '+15005550006', Body: 'Your list:\n- milk\n- eggs' });
  const c = await phone.runPhoneTool({ how: 'call', text: 'Time to wake up <3 & stretch!' });
  assert.equal(c.ok, true);
  const call = sent.at(-1);
  assert.match(call.url, /\/Calls\.json$/);
  assert.equal(call.body.To, '+15155550123');
  assert.match(call.body.Twiml, /^<Response><Pause length="1"\/><Say voice="Polly\.Brian">Hello, it is Ignacious\. Time to wake up &lt;3 &amp; stretch!<\/Say>/);
  for (let i = 0; i < 2; i++) await phone.callHer('again');
  assert.match((await phone.runPhoneTool({ how: 'call', text: 'once more' })).error, /3 times today already/);
  now += 86400_000;
  assert.equal((await phone.callHer('a new day')).ok, true);
});

test('a call she does not answer in the app rings her real phone a few minutes later (in the day; not if she answered)', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const before = sent.length;
    const item = { id: 'n-call1', kind: 'call', text: 'Good luck with your exam!' };
    const box = moments.inbox();
    box.push({ ...item, at: new Date(now).toISOString(), seen: false });
    phone._test.afterCall(item);
    mock.timers.tick(phone._test.RING_AFTER_MS - 1000);
    assert.equal(sent.length, before);
    // (the inbox is read from its file: kept there)
    const { writeJSON, dataPath } = await load('server/util.js');
    writeJSON(dataPath('inbox.json'), box);
    mock.timers.tick(2000);
    await new Promise((r) => setImmediate(r));
    assert.equal(sent.length, before + 1, 'her phone rang');
    assert.match(sent.at(-1).body.Twiml, /Good luck with your exam!/);
    // answered in time: nothing
    const answered = { id: 'n-call2', kind: 'call', text: 'Hello' };
    writeJSON(dataPath('inbox.json'), [...box, { ...answered, at: new Date(now).toISOString(), seen: true }]);
    phone._test.afterCall(answered);
    mock.timers.tick(phone._test.RING_AFTER_MS + 1000);
    await new Promise((r) => setImmediate(r));
    assert.equal(sent.length, before + 1);
    // switched off: nothing
    updateConfig({ phoneRing: false });
    writeJSON(dataPath('inbox.json'), [...box, { id: 'n-call3', kind: 'call', text: 'Hi', at: new Date(now).toISOString(), seen: false }]);
    phone._test.afterCall({ id: 'n-call3', kind: 'call', text: 'Hi' });
    mock.timers.tick(phone._test.RING_AFTER_MS + 1000);
    await new Promise((r) => setImmediate(r));
    assert.equal(sent.length, before + 1);
    updateConfig({ phoneRing: true });
  } finally {
    mock.timers.reset();
  }
});

test('her texts are answered by text: only hers, each once, and none from before he could answer', async () => {
  const asked = [];
  phone.phoneHooks.reply = async (t) => (asked.push(t), `You said: ${t}`);
  const msg = (sid, from, body, at) => ({ sid, from, to: '+15005550006', body, direction: 'inbound', date_sent: new Date(at).toUTCString() });
  inbox = [msg('SMold', '+15155550123', 'an old one', now - 3600_000)];
  assert.equal(await phone.pollTexts(), 0, 'the first look only notes what is there');
  const q = sent.at(-1);
  assert.match(q.url, /Messages\.json\?To=%2B15005550006&DateSent%3E=\d{4}-\d{2}-\d{2}&PageSize=30$/);
  now += 120_000;
  inbox = [...inbox, msg('SM1', '+15155550123', 'are you there?', now - 30_000), msg('SM2', '+19995550000', 'hello stranger', now - 20_000), { ...msg('SM3', '+15155550123', 'sent by him', now - 10_000), direction: 'outbound-api' }];
  const before = sent.length;
  assert.equal(await phone.pollTexts(), 1);
  assert.deepEqual(asked, ['are you there?']);
  assert.deepEqual(sent.at(-1).body, { To: '+15155550123', From: '+15005550006', Body: 'You said: are you there?' });
  assert.equal(sent.length, before + 2);
  assert.equal(await phone.pollTexts(), 0, 'each once');
  updateConfig({ phoneTexts: false });
  inbox.push(msg('SM4', '+15155550123', 'again', now));
  now += 60_000;
  assert.equal(await phone.pollTexts(), 0, 'switched off');
  updateConfig({ phoneTexts: true });
});
