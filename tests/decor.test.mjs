// server/decor.js (how his room is decorated, what is unlocked, the decorate_room tool), the /api/decor routes
// and `decor` event on a real server, and that every catalog id has a look in the 3D room.
import { isolate, load } from './helpers/env.mjs';
import { startServer, PASSPHRASE } from './helpers/server.mjs';
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';

const env = isolate('decor');
after(() => env.cleanup());
const D = await load('server/decor.js');
const { MILESTONES } = await load('server/milestones.js');
const { LOOKS } = await import('../public/js/world/room/looks.js');

const reach = (...ids) => fs.writeFileSync(env.file('milestones.json'), JSON.stringify({ initialized: true, reached: Object.fromEntries(ids.map((id) => [id, '2026-01-01T00:00:00.000Z'])) }));
const events = [];
D.initDecor({ broadcast: (name, data) => events.push([name, data]) });

test('the catalog: unique ids, real milestones, plain labels, a sensible number of choices', () => {
  for (const [kind, list] of Object.entries(D.CATALOG)) {
    const ids = list.map((x) => x.id);
    assert.equal(new Set(ids).size, ids.length, `${kind} ids are unique`);
    assert.ok(list.length >= 3 && list.length <= 16, `${kind} has 3-16 options`);
    for (const x of list) {
      assert.match(x.id, /^[a-z][a-z-]*$/);
      assert.ok(x.label && x.say, `${kind}/${x.id} has a label and words for him`);
      assert.doesNotMatch(x.label + x.say, /\p{Extended_Pictographic}/u, 'no emoji');
      if (x.unlock) assert.ok(MILESTONES.includes(x.unlock), `${kind}/${x.id} unlocks at a real milestone (${x.unlock})`);
    }
    assert.ok(list.some((x) => !x.unlock), `${kind} has something open from the start`);
  }
  for (const k of ['wall', 'floor', 'rug', 'curtains']) assert.ok(D.CATALOG[k].some((x) => x.id === D.DEFAULT_DECOR[k]), `the default ${k} exists`);
  for (const id of Object.keys(D.UNLOCKS)) assert.ok(MILESTONES.includes(id));
});

test('every catalog id has a look in the 3D room (public/js/world/room/looks.js)', () => {
  for (const [kind, list] of Object.entries(D.CATALOG)) {
    for (const x of list) assert.ok(LOOKS[kind]?.[x.id], `${kind}/${x.id} has a 3D look`);
    for (const id of Object.keys(LOOKS[kind] || {})) assert.ok(list.some((x) => x.id === id), `${kind}/${id} in looks.js is in the catalog`);
  }
});

test('with nothing saved he has the room he always had', () => {
  assert.deepEqual(D.decor(), { wall: 'sage', floor: 'oak', rug: 'braided', curtains: 'linen', pieces: [] });
  const st = D.decorState();
  assert.equal(st.maxPieces, 4);
  const willow = st.catalog.wall.find((x) => x.id === 'willow');
  assert.deepEqual(willow, { id: 'willow', label: 'Willow leaf paper', locked: true, unlock: { id: 'one-month', label: 'One month together' } });
  assert.deepEqual(st.catalog.wall.find((x) => x.id === 'duck-egg'), { id: 'duck-egg', label: 'Duck-egg blue', locked: false });
});

test('validateDecor: only the keys given change; unknown ids and bad shapes are refused', () => {
  const cur = { ...D.DEFAULT_DECOR, pieces: [] };
  const ok = D.validateDecor({ wall: 'duck-egg' }, cur, new Set());
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.decor, { wall: 'duck-egg', floor: 'oak', rug: 'braided', curtains: 'linen', pieces: [] });
  assert.equal(D.validateDecor({ wall: 'neon' }, cur).status, 400);
  assert.equal(D.validateDecor({ curtains: 'lace' }, cur).error, 'There is no curtain called "lace".');
  assert.equal(D.validateDecor(null, cur).status, 400);
  assert.equal(D.validateDecor([], cur).status, 400);
  assert.equal(D.validateDecor({ pieces: 'fern' }, cur).status, 400);
  assert.equal(D.validateDecor({ pieces: ['fern', 'cat-bed', 'side-table', 'bed', 'desk'] }, cur).status, 400, 'room for four');
  assert.equal(D.validateDecor({ pieces: ['fern', 'cat-bed', 'side-table', 'bed'] }, cur).ok, true, 'four fit');
  assert.deepEqual(D.validateDecor({ pieces: ['fern', 'fern'] }, cur).decor.pieces, ['fern'], 'duplicates collapse');
  assert.deepEqual(D.validateDecor({ pieces: [] }, { ...cur, pieces: ['fern'] }).decor.pieces, [], 'an empty list clears them');
  assert.deepEqual(D.validateDecor({ wall: null, floor: undefined }, cur).decor, cur, 'null and undefined mean "leave it"');
});

test('validateDecor: locked things are refused with what unlocks them, but what she already has stays', () => {
  const cur = { ...D.DEFAULT_DECOR, pieces: [] };
  const r = D.validateDecor({ floor: 'parquet' }, cur, new Set());
  assert.deepEqual(r, { ok: false, status: 403, error: 'Herringbone parquet arrives with a hundred days together.', unlock: 'hundred-days' });
  assert.equal(D.validateDecor({ pieces: ['armchair'] }, cur, new Set()).status, 403);
  assert.equal(D.validateDecor({ pieces: ['armchair'] }, cur, new Set(['one-week'])).ok, true);
  // chosen while unlocked: keeping it is fine even if the milestone record is gone
  const has = { ...cur, floor: 'parquet', pieces: ['armchair'] };
  assert.equal(D.validateDecor({ floor: 'parquet', pieces: ['armchair', 'fern'] }, has, new Set()).ok, true);
});

test('setDecor saves to data/decor.json, broadcasts once per real change, and unlocks follow milestones', () => {
  events.length = 0;
  reach('first-chat', 'one-week');
  const r = D.setDecor({ wall: 'oxblood', pieces: ['armchair', 'fern'] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.changed, ['wall', 'pieces']);
  const saved = env.readJSON('decor.json');
  assert.equal(saved.wall, 'oxblood');
  assert.deepEqual(saved.pieces, ['armchair', 'fern']);
  assert.equal(saved.by, 'her');
  assert.deepEqual(events, [['decor', { wall: 'oxblood', floor: 'oak', rug: 'braided', curtains: 'linen', pieces: ['armchair', 'fern'] }]]);
  // the same again: nothing to tell anyone
  assert.deepEqual(D.setDecor({ wall: 'oxblood' }).changed, []);
  assert.equal(events.length, 1);
  // a locked one is refused and nothing is written
  assert.equal(D.setDecor({ wall: 'study' }).status, 403);
  assert.equal(env.readJSON('decor.json').wall, 'oxblood');
  reach('first-chat', 'one-week', 'one-year');
  assert.equal(D.decorState().catalog.wall.find((x) => x.id === 'study').locked, false);
  assert.equal(D.setDecor({ wall: 'study' }).ok, true);
});

test('a hand-edited or stale decor.json is cleaned up when read', () => {
  fs.writeFileSync(env.file('decor.json'), JSON.stringify({ wall: 'chartreuse', floor: 'parquet', pieces: ['fern', 'fern', 'piano', 'globe', 'cat-bed', 'bed', 'desk'] }));
  assert.deepEqual(D.decor(), { wall: 'sage', floor: 'parquet', rug: 'braided', curtains: 'linen', pieces: ['fern', 'globe', 'cat-bed', 'bed'] });
  fs.writeFileSync(env.file('decor.json'), '{ not json');
  assert.deepEqual(D.decor().wall, 'sage');
});

test('his persona line says how the room looks', () => {
  const line = D.decorLine({ wall: 'duck-egg', floor: 'painted', rug: 'none', curtains: 'ticking', pieces: ['globe', 'cat-bed'] });
  assert.match(line, /duck-egg blue walls/);
  assert.match(line, /painted floorboards/);
  assert.match(line, /bare boards with no rug/);
  assert.match(line, /blue ticking-stripe curtains/);
  assert.match(line, /with a globe on a stand and a cat bed/);
  assert.match(line, /decorate_room/);
  assert.doesNotMatch(D.decorLine({ ...D.DEFAULT_DECOR, pieces: [] }), /, with /);
});

test('the decorate_room tool: enums match the catalog; he gets a plain answer either way', () => {
  const p = D.DECOR_TOOL.parametersJsonSchema.properties;
  assert.equal(D.DECOR_TOOL.name, 'decorate_room');
  assert.deepEqual(p.wall.enum, D.CATALOG.wall.map((x) => x.id));
  assert.deepEqual(p.pieces.items.enum, D.CATALOG.pieces.map((x) => x.id));
  reach('first-chat');
  fs.rmSync(env.file('decor.json'), { force: true });
  const good = D.decorTool({ wall: 'duck-egg' });
  assert.equal(good.ok, true);
  assert.deepEqual(good.changed, ['wall']);
  assert.match(good.room, /duck-egg/);
  assert.equal(env.readJSON('decor.json').by, 'him');
  const locked = D.decorTool({ pieces: ['globe'] });
  assert.deepEqual(locked, { ok: false, error: 'The globe arrives with five skills learned.' });
});

// ------------------------------------------------------------------------------------------------ the real server
let srv;
let cookie;
before(async () => {
  srv = await startServer({ seed: { config: { bearName: 'Test Bear' } } });
  const r = await srv.request('/api/login', { method: 'POST', body: { passphrase: PASSPHRASE } });
  cookie = r.headers['set-cookie'][0].split(';')[0];
});
after(async () => {
  await srv?.stop();
});
const authed = (p, opts = {}) => srv.request(p, { ...opts, headers: { cookie, ...(opts.headers || {}) } });

// Opens /api/events and resolves with the first `decor` event's data.
function nextDecorEvent() {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: srv.port, path: '/api/events', headers: { cookie } }, (res) => {
      let buf = '';
      res.on('data', (c) => {
        buf += c;
        const m = buf.match(/event: decor\ndata: (.*)\n\n/);
        if (m) {
          req.destroy();
          resolve(JSON.parse(m[1]));
        }
      });
    });
    req.on('error', (e) => (e.code === 'ECONNRESET' ? null : reject(e)));
    setTimeout(() => (req.destroy(), reject(new Error('no decor event'))), 5000).unref();
  });
}

test('/api/decor needs a login', async () => {
  assert.equal((await srv.request('/api/decor')).status, 401);
  assert.equal((await srv.request('/api/decor', { method: 'POST', body: { wall: 'study' } })).status, 401);
});

test('GET /api/decor: the current room and the catalog with locks', async () => {
  const r = await authed('/api/decor');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.current, { wall: 'sage', floor: 'oak', rug: 'braided', curtains: 'linen', pieces: [] });
  assert.equal(r.json.catalog.wall.find((x) => x.id === 'study').locked, true);
  assert.equal(r.json.catalog.wall.find((x) => x.id === 'study').unlock.label, 'A year together');
});

test('POST /api/decor saves, answers with the room, and the app hears a decor event', async () => {
  const heard = nextDecorEvent();
  await new Promise((r) => setTimeout(r, 300)); // the event stream is open before the change
  const r = await authed('/api/decor', { method: 'POST', body: { wall: 'duck-egg', rug: 'striped', pieces: ['fern'] } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.current, { wall: 'duck-egg', floor: 'oak', rug: 'striped', curtains: 'linen', pieces: ['fern'] });
  assert.deepEqual(await heard, r.json.current);
  assert.deepEqual((await authed('/api/decor')).json.current, r.json.current, 'it was kept');
  const kept = JSON.parse(fs.readFileSync(`${srv.data}/decor.json`, 'utf8'));
  assert.equal(kept.rug, 'striped');
});

test('POST /api/decor refuses locked, unknown and malformed changes', async () => {
  const locked = await authed('/api/decor', { method: 'POST', body: { wall: 'study' } });
  assert.equal(locked.status, 403);
  assert.deepEqual(locked.json, { error: 'Dark green study arrives with a year together.', unlock: 'one-year' });
  assert.equal((await authed('/api/decor', { method: 'POST', body: { floor: 'lava' } })).status, 400);
  assert.equal((await authed('/api/decor', { method: 'POST', body: '{nope', headers: { 'content-type': 'application/json' } })).status, 400);
  assert.equal((await authed('/api/decor', { method: 'POST', body: { pieces: ['fern', 'cat-bed', 'side-table', 'bed', 'desk'] } })).status, 400);
  assert.equal((await authed('/api/decor')).json.current.wall, 'duck-egg', 'nothing changed');
});
