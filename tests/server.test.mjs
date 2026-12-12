// Integration: the real server (node server/index.js) in a child process on a random port, with a temp data
// folder, a fake Gemini key, the network guard preloaded and a $0 budget. Never touches 8786-8788 or data/.
import './helpers/no-network.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, signWith, rawUpgrade, PASSPHRASE } from './helpers/server.mjs';

let srv;
let cookie;
const SKILL = 'demo-app';

before(async () => {
  srv = await startServer({
    seed: {
      config: { bearName: 'Test Bear', herName: 'Sam' },
      skills: [{ id: SKILL, name: 'Demo app', files: { 'ui.html': '<!doctype html><html><head></head><body><p id="hi">Hi</p></body></html>', 'manifest.json': '{"name":"Demo app","kind":"app"}' } }],
    },
  });
});
after(async () => {
  await srv?.stop();
});

const get = (p, headers = {}) => srv.request(p, { headers });
const authed = (p, opts = {}) => srv.request(p, { ...opts, headers: { cookie, ...(opts.headers || {}) } });

test('the app page is served with a strict CSP', async () => {
  const r = await get('/');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /^text\/html/);
  assert.match(r.headers['content-security-policy'], /default-src 'self'/);
  assert.match(r.headers['content-security-policy'], /object-src 'none'/);
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
  // The app itself may ask for the microphone, camera and her position (each only when she turns it on);
  // nothing it embeds may.
  assert.equal(r.headers['permissions-policy'], 'microphone=(self), camera=(self), geolocation=(self)');
  assert.equal((await get('/map.html')).headers['permissions-policy'], 'microphone=(), camera=(), geolocation=()');
  assert.match(r.text, /<title>/);
  const js = await get('/js/svgsafe.js');
  assert.equal(js.status, 200);
  assert.match(js.headers['content-type'], /^text\/javascript/);
});

test('/preview.html (the fitting room) is served', async () => {
  const r = await get('/preview.html');
  assert.equal(r.status, 200);
  assert.match(r.text, /Fitting room/);
});

test('the API is locked without a login', async () => {
  const r = await get('/api/state');
  assert.equal(r.status, 401);
  assert.deepEqual(r.json, { error: 'locked', needsPassphrase: true });
  assert.equal((await get('/api/state', { cookie: 'brumm=forged-value' })).status, 401);
  const cfg = await srv.request('/api/config', { method: 'POST', body: { bearName: 'Hacked' } });
  assert.equal(cfg.status, 401);
});

test('login: a wrong passphrase is refused, the right one sets an HttpOnly cookie', async () => {
  const wrong = await srv.request('/api/login', { method: 'POST', body: { passphrase: 'not-it' } });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers['set-cookie'], undefined);
  assert.equal((await srv.request('/api/login', { method: 'POST', body: {} })).status, 401);

  const ok = await srv.request('/api/login', { method: 'POST', body: { passphrase: PASSPHRASE } });
  assert.equal(ok.status, 200);
  const set = ok.headers['set-cookie']?.[0] || '';
  assert.match(set, /^brumm=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=31536000$/, 'no Secure flag on plain http');
  cookie = set.split(';')[0];
});

test('/api/state with the cookie', async () => {
  const r = await authed('/api/state');
  assert.equal(r.status, 200);
  assert.equal(r.json.bearName, 'Test Bear');
  assert.equal(r.json.herName, 'Sam');
  assert.equal(r.json.lan, null);
  assert.equal(r.json.unseen, 0);
  assert.equal(r.json.spend.sleepy, true, 'the $0 test budget keeps him asleep');
  const s = r.json.skills.find((x) => x.id === SKILL);
  assert.equal(s.live, 1);
  assert.equal(s.frames[1], `/frame/${SKILL}/1?t=${signWith(srv.secret, `frame:${SKILL}:1`)}`);
});

test('inbox, moments, wardrobe and room have the expected shapes', async () => {
  const inbox = await authed('/api/inbox');
  assert.equal(inbox.status, 200);
  assert.deepEqual(inbox.json, { items: [], upcoming: [] });
  const del = await authed('/api/moments/tnosuchmoment', { method: 'DELETE' });
  assert.equal(del.status, 200);
  assert.equal(del.json.ok, false);
  assert.equal((await authed('/api/moments/../config', { method: 'DELETE' })).status, 404);
  assert.deepEqual((await authed('/api/wardrobe')).json, { current: null, items: [] });
  const room = (await authed('/api/room')).json;
  assert.deepEqual(room.objects, {});
  assert.ok(['holidays', 'valentines', 'halloween', 'harvest', 'winter', 'spring', 'summer', 'autumn'].includes(room.season));
  assert.deepEqual(room.milestones, []);
  assert.equal((await authed('/api/wardrobe/none.png')).status, 200);
  assert.equal((await authed('/api/wardrobe/..%2fsecret.png')).status, 404);
  const seen = await authed('/api/inbox/seen', { method: 'POST', body: {} });
  assert.deepEqual(seen.json, { ok: true });
});

test('skill storage round-trips through the API; paid calls are refused by the budget, not sent', async () => {
  const set = await authed(`/api/skills/${SKILL}/storage`, { method: 'POST', body: { op: 'set', key: 'best', value: 42 } });
  assert.deepEqual(set.json, { ok: true });
  const got = await authed(`/api/skills/${SKILL}/storage`, { method: 'POST', body: { op: 'get', key: 'best' } });
  assert.deepEqual(got.json, { value: 42 });
  assert.equal((await authed(`/api/skills/${SKILL}/storage`, { method: 'POST', body: { op: 'drop' } })).status, 400);
  assert.equal((await authed(`/api/skills/${SKILL}/tool`, { method: 'POST', body: { name: 'x' } })).status, 400, 'no tools.js');
  const ask = await authed(`/api/skills/${SKILL}/ask`, { method: 'POST', body: { prompt: 'hello' } });
  assert.equal(ask.status, 429);
  assert.deepEqual(ask.json, { error: 'budget' });
  assert.equal((await authed('/api/skills/nope/storage', { method: 'POST', body: { op: 'all' } })).status, 404);
});

const badSubscription = { subscription: { endpoint: 'http://127.0.0.1:9/x', keys: { p256dh: 'a', auth: 'b' } } };

test('push subscriptions with a non-https endpoint are refused', async () => {
  const r = await authed('/api/push/subscribe', { method: 'POST', body: badSubscription });
  assert.notEqual(r.status, 200);
  assert.equal((await authed('/api/state')).json.pushDevices, 0);
});

test(
  'a bad push subscription is answered 400, not 500',
  async () => {
    const r = await authed('/api/push/subscribe', { method: 'POST', body: badSubscription });
    assert.equal(r.status, 400);
  },
);

test('skill frames need the signed token for that exact skill and version', async () => {
  const token = signWith(srv.secret, `frame:${SKILL}:1`);
  const ok = await get(`/frame/${SKILL}/1?t=${token}&test=1`);
  assert.equal(ok.status, 200);
  const csp = ok.headers['content-security-policy'];
  assert.match(csp, /connect-src 'none'/);
  assert.match(csp, /sandbox allow-scripts/);
  assert.equal(ok.headers['cache-control'], 'no-store');
  assert.match(ok.text, /"nickname":"Test"/);
  assert.match(ok.text, /<p id="hi">Hi<\/p>/);

  assert.equal((await get(`/frame/${SKILL}/1?t=bad-token`)).status, 403);
  assert.equal((await get(`/frame/${SKILL}/1`)).status, 403);
  assert.equal((await get(`/frame/${SKILL}/2?t=${token}`)).status, 403, 'a token is bound to its version');
  assert.equal((await get(`/shot/${SKILL}/1?t=nope`)).status, 403);
  assert.equal((await get(`/asset/${SKILL}/1/x.png?t=nope`)).status, 403);
  assert.equal((await get(`/asset/${SKILL}/1/x.png?t=${token}`)).status, 404);
});

test('the live voice socket refuses an upgrade without a login', async () => {
  const r = await rawUpgrade(srv.port, '/live');
  assert.match(r.statusLine, /^HTTP\/1\.1 401/);
  const wrongCookie = await rawUpgrade(srv.port, '/live', { Cookie: 'brumm=forged' });
  assert.match(wrongCookie.statusLine, /^HTTP\/1\.1 401/);
  const other = await rawUpgrade(srv.port, '/not-live', { Cookie: cookie });
  assert.doesNotMatch(other.statusLine, /^HTTP\/1\.1 101/, 'only /live upgrades');
});

test('path traversal on static files does not leak files outside public/', async () => {
  const attempts = [
    '/../.env',
    '/%2e%2e/.env',
    '/%2e%2e%2f.env',
    '/..%2f.env',
    '/..%5c.env',
    '/js/../../.env',
    '/js/%2e%2e/%2e%2e/.env',
    '/....//.env',
    '/../package.json',
    '/%2e%2e/package.json',
    '/..%2fpackage.json',
    '/../server/util.js',
    '//etc/passwd',
    '/../data/secret',
  ];
  for (const p of attempts) {
    const r = await get(p);
    // Never print the body: if this ever fails it could contain a secret.
    assert.equal(r.status, 404, `${p} -> ${r.status}`);
    assert.ok(!/GEMINI_API_KEY|"name": "brumm"|readFileSync|root:/.test(r.text), `${p} leaked file contents`);
    assert.ok(!r.text.includes(srv.secret), `${p} leaked the signing secret`);
  }
  assert.equal(srv.alive, true, 'the server is still up');
});

test('where she is, birthdays, Google Tasks and Photos: behind the login, and honest when not set up', async () => {
  assert.equal((await get('/api/location')).status, 401);
  const st = await authed('/api/location');
  assert.equal(st.status, 200);
  assert.equal(st.json.share, false);
  // No position is taken until she turns sharing on; then only the last one is kept.
  assert.equal((await authed('/api/location', { method: 'POST', body: { lat: 41.6, lng: -93.6, acc: 20 } })).json.ok, false);
  assert.equal((await authed('/api/location/settings', { method: 'POST', body: { share: true, travel: 'WALK' } })).json.travel, 'WALK');
  assert.equal((await authed('/api/location', { method: 'POST', body: { lat: 41.6, lng: -93.6, acc: 20 } })).json.ok, true);
  assert.equal((await authed('/api/location', { method: 'POST', body: { lat: 'x', lng: 5 } })).json.ok, false);
  const here = await authed('/api/location/places', { method: 'POST', body: { name: 'Home', here: true } });
  assert.equal(here.status, 200);
  assert.equal(here.json.places[0].name, 'Home');
  const addr = await authed('/api/location/places', { method: 'POST', body: { name: 'Work', address: '1 Main St' } });
  assert.equal(addr.status, 400, 'no Places key in tests: said plainly');
  assert.match(addr.json.error, /cannot be looked up/);
  assert.equal((await authed(`/api/location/places/${here.json.places[0].id}`, { method: 'DELETE' })).json.places.length, 0);
  await authed('/api/location/settings', { method: 'POST', body: { share: false } });
  const b = await authed('/api/birthdays');
  assert.equal(b.json.remind, true);
  assert.equal(b.json.canImport, false);
  assert.equal((await authed('/api/birthdays/import', { method: 'POST', body: {} })).status, 400);
  const t = await authed('/api/gtasks');
  assert.deepEqual([t.status, t.json.ready, t.json.linked], [200, false, false]);
  const ph = await authed('/api/photos/start', { method: 'POST', body: {} });
  assert.equal(ph.status, 400);
  assert.match(ph.json.error, /Connect Google/);
  assert.equal((await authed('/api/photos/nope-nope', { method: 'GET' })).status, 404);
});

test('set-up steps, the backup off the Mac, the phone copy, the recipe card, On this day: behind the login', async () => {
  for (const p of ['/api/setup', '/api/offsite', '/api/pocket', '/api/cooking', '/api/onthisday', '/api/self/ideas']) assert.equal((await get(p)).status, 401, p);
  const su = await authed('/api/setup');
  assert.equal(su.status, 200);
  assert.equal(su.json.steps.length, 6);
  assert.equal((await authed('/api/setup/skip', { method: 'POST', body: { id: 'nope' } })).status, 400);
  assert.ok((await authed('/api/setup/skip', { method: 'POST', body: { id: 'backup' } })).json.left.every((x) => x !== 'backup'));
  await authed('/api/setup/skip', { method: 'POST', body: { id: 'backup', skip: false } });
  const off = await authed('/api/offsite');
  assert.deepEqual([off.status, off.json.ready], [200, false]);
  assert.equal((await authed('/api/offsite', { method: 'POST', body: { passphrase: 'short' } })).status, 400);
  const now = await authed('/api/offsite/now', { method: 'POST', body: {} });
  assert.equal(now.status, 400);
  assert.match(now.json.error, /password first/);
  const pk = await authed('/api/pocket');
  assert.equal(pk.status, 200);
  assert.ok(Array.isArray(pk.json.lists) && Array.isArray(pk.json.chat) && Array.isArray(pk.json.coming));
  assert.deepEqual((await authed('/api/pocket/catch-up', { method: 'POST', body: { ops: [{ op: 'weird' }] } })).json.skipped, 1);
  assert.equal((await authed('/api/cooking')).json.cooking, null);
  assert.equal((await authed('/api/cooking', { method: 'POST', body: { go: 'next' } })).status, 400, 'nothing cooking');
  assert.equal((await authed('/api/cooking', { method: 'POST', body: { go: 'rm -rf' } })).status, 400);
  assert.equal((await authed('/api/onthisday')).json.on, true);
  assert.equal((await authed('/api/onthisday', { method: 'POST', body: { on: false } })).json.on, false);
  // his own ideas for himself: none waiting yet; her answer needs a list; putting them in by itself is on, and can be switched off
  const ideas = await authed('/api/self/ideas');
  assert.equal(ideas.status, 200);
  assert.equal(ideas.json.waiting, null);
  assert.deepEqual(ideas.json.ideas, []);
  assert.equal(ideas.json.autoApply, true);
  assert.equal((await authed('/api/self/ideas/answer', { method: 'POST', body: { build: 'all' } })).status, 409);
  assert.equal((await authed('/api/self/settings', { method: 'POST', body: { autoApply: false } })).json.autoApply, false);
  assert.equal((await authed('/api/self/ideas')).json.autoApply, false);
  // three.js for his 3D apps: readable from their sandboxed frames (no origin of their own).
  const three = await get('/vendor/three/three.module.js');
  assert.equal(three.status, 200);
  assert.equal(three.headers['access-control-allow-origin'], '*');
  assert.equal((await get('/js/app.js')).headers['access-control-allow-origin'], undefined, 'only the 3D library');
});

test('her reactions, what she uses, his phone line, her voice and his building money: behind the login', async () => {
  for (const p of ['/api/reactions', '/api/phone', '/api/voiceprint']) assert.equal((await get(p)).status, 401, p);
  assert.equal((await srv.request('/api/use', { method: 'POST', body: { sheet: 'sheetSelf' } })).status, 401);
  // a reaction needs one of his replies
  assert.deepEqual((await authed('/api/reactions')).json, { reactions: {} });
  assert.equal((await authed('/api/reactions', { method: 'POST', body: { at: 'nope', kind: 'love' } })).status, 400);
  assert.equal((await authed('/api/reactions', { method: 'POST', body: { at: 'nope', kind: 'shrug' } })).status, 400);
  assert.equal((await authed('/api/use', { method: 'POST', body: { sheet: 'sheetSelf' } })).json.ok, true);
  // his phone line: not set up (no keys); her number is checked; a test text needs it set up
  const ph = await authed('/api/phone');
  assert.deepEqual([ph.status, ph.json.ready, ph.json.keys, ph.json.herPhone], [200, false, false, '']);
  await authed('/api/config', { method: 'POST', body: { herPhone: 'call me maybe' } });
  assert.equal((await authed('/api/phone')).json.herPhone, '');
  await authed('/api/config', { method: 'POST', body: { herPhone: '+1 (515) 555-0123', phoneRing: false } });
  assert.deepEqual([(await authed('/api/phone')).json.herPhone, (await authed('/api/phone')).json.ring], ['+15155550123', false]);
  assert.equal((await authed('/api/phone/test', { method: 'POST', body: {} })).status, 409);
  // her voice: not known; too short to learn from
  assert.deepEqual((await authed('/api/voiceprint')).json, { known: false, at: null });
  assert.equal((await authed('/api/voiceprint', { method: 'POST', body: { pcm: Buffer.alloc(1000).toString('base64') } })).status, 400);
  // his building money is on his screen, and can be changed
  const self = await authed('/api/self');
  assert.equal(typeof self.json.money.cap, 'number');
  assert.equal((await authed('/api/self/settings', { method: 'POST', body: { dailyUsd: 2 } })).json.money.cap, 2);
});

test('the server stays up and never logged a blocked network call', async () => {
  assert.equal((await get('/')).status, 200);
  assert.equal(srv.alive, true);
  assert.doesNotMatch(srv.output(), /network access blocked/);
  const failures = srv.output().split('\n').filter((l) => /request failed/.test(l) && !/\/api\/push\/subscribe/.test(l));
  assert.deepEqual(failures, [], 'no unexpected request failures');
});

// Its own server, because today this request kills the process.
test(
  'an /asset/ URL without a file name is a 404 and does not crash the server',
  async () => {
    const other = await startServer({ seed: { skills: [{ id: SKILL, files: { 'ui.html': '<p>x</p>' } }] } });
    try {
      const token = signWith(other.secret, `frame:${SKILL}:1`);
      const r = await other.request(`/asset/${SKILL}/1?t=${token}`).catch((e) => ({ status: `error: ${e.message}` }));
      await new Promise((res) => setTimeout(res, 200));
      assert.equal(other.alive, true, 'the server process exited');
      assert.equal(r.status, 404);
    } finally {
      await other.stop();
    }
  },
);

test('the map on a places card runs in its own page: only it may load Google, and its key needs a login', async () => {
  const app = await get('/');
  assert.doesNotMatch(app.headers['content-security-policy'], /googleapis/, 'the app itself never loads Google scripts');
  const map = await get('/map.html');
  assert.equal(map.status, 200);
  assert.match(map.headers['content-security-policy'], /script-src 'self' https:\/\/maps\.googleapis\.com https:\/\/maps\.gstatic\.com/);
  assert.match(map.headers['content-security-policy'], /frame-ancestors 'self'/);
  assert.equal(map.headers['referrer-policy'], 'origin');
  assert.equal((await get('/api/maps/key')).status, 401);
  // no key on this computer: the app is told there is no map, and the card keeps its plain list
  assert.equal((await authed('/api/maps/key')).status, 404);
  assert.equal((await authed('/api/state')).json.maps, false);
});
