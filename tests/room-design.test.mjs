// He designs his own room (server/roomdesign.js): his own looks kept in server/decor.js (cleaned, in the room's
// state and the sheet), undo and earlier rooms, his painted pictures (kept, served behind the login, tidied),
// the design run in the background (plan, pictures, one change, then he tells her), and the looks on the phone
// (public/js/world/room/looks.js addLooks, recolor).
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';
import { startServer, PASSPHRASE } from './helpers/server.mjs';
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const env = isolate('roomdesign', { config: { ...QUIET_CONFIG, budget: { dailyUsd: 5, perBuildUsd: 0.05 } } });
after(() => env.cleanup());
const D = await load('server/decor.js');
const R = await load('server/roomdesign.js');
const L = await import('../public/js/world/room/looks.js');

const events = [];
D.initDecor({ broadcast: (name, data) => events.push([name, data]) });
// a week together: the armchair and the rocking chair are here, the globe is not
fs.writeFileSync(env.file('milestones.json'), JSON.stringify({ initialized: true, reached: { 'first-chat': '2026-01-01T00:00:00.000Z', 'one-week': '2026-01-08T00:00:00.000Z' } }));
// a 1 x 1 PNG
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const fresh = () => {
  fs.rmSync(env.file('decor.json'), { force: true });
  fs.rmSync(env.file('decor-pics'), { recursive: true, force: true });
  fs.rmSync(env.file('decor-design.json'), { force: true });
  events.length = 0;
};

test('his own looks are cleaned: colours, sizes and patterns within what the room can show', () => {
  const w = D.cleanLook('wall', { label: 'Cabin', plaster: '#6B4A2B', panel: 'brown', paper: 'pic:../../etc', paperM: 9, relief: -3 });
  assert.equal(w.plaster, '#6b4a2b');
  assert.equal(w.panel, '#7c8770', 'not a colour: his panelling stays sage');
  assert.equal(w.paper, null, 'not one of his pictures');
  assert.equal(w.relief, 0);
  assert.equal(D.cleanLook('wall', { paper: 'willow', paperM: 9 }).paperM, 1.5);
  assert.equal(D.cleanLook('floor', { tex: 'lava' }).tex, 'oak');
  assert.equal(D.cleanLook('floor', { tex: 'pic:pabc12345', tileM: 0 }).tileM, 0.2);
  const rug = D.cleanLook('rug', { shape: 'round', w: 5, d: 0.1, color: '#112233' });
  assert.deepEqual([rug.shape, rug.w, rug.d, rug.color], ['round', 1.6, 1.6, '#112233']);
  assert.equal(D.cleanLook('curtains', { pattern: 'tartan', glow: 4 }).pattern, null);
  assert.equal(D.cleanLook('curtains', { pattern: 'tartan', glow: 4 }).glow, 1);
  assert.equal(D.cleanLook('wall', null), null);
  assert.equal(D.cleanLook('wall', [1]), null);
});

test('a look of his goes in the room, the state and the sheet; furniture takes colours; his words describe it', () => {
  fresh();
  const id = D.addCustom('wall', { label: 'Log cabin', say: 'honey-coloured log walls', plaster: '#8a5a32', panel: '#4a3020' });
  assert.match(id, /^dw-[a-z0-9]{7}$/);
  const r = D.setDecor({ wall: id, pieces: ['armchair', 'fern'], colors: { armchair: '#2C5AA0', fern: '#ff0000' } }, { by: 'him', label: 'The cabin' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.changed, ['wall', 'pieces', 'colors']);
  assert.deepEqual(r.decor.colors, { armchair: '#2c5aa0' }, 'a fern has nothing to recolour');
  assert.equal(r.decor.looks.wall[id].plaster, '#8a5a32');
  assert.equal(events.at(-1)[0], 'decor');
  assert.equal(events.at(-1)[1].looks.wall[id].label, 'Log cabin', 'the app hears the look with the room');
  const st = D.decorState();
  assert.deepEqual(st.catalog.wall.at(-1), { id, label: 'Log cabin', locked: false, custom: true });
  assert.ok(st.looks.wall[id]);
  assert.match(D.decorLine(), /honey-coloured log walls/);
  assert.match(D.decorLine(), /armchair[^,]* \(in a new colour\)/);
  // she can pick it in the sheet like any other
  assert.equal(D.validateDecor({ wall: id }, D.DEFAULT_DECOR, new Set(), { wall: [{ id, ...D.cleanLook('wall', {}) }], floor: [], rug: [], curtains: [] }).ok, true);
  assert.equal(D.setDecor({ wall: 'dw-nothere' }).status, 400);
  assert.equal(D.setDecor({ colors: { armchair: 'blue' } }).status, 400);
  assert.equal(D.setDecor({ colors: { armchair: null } }).decor.colors, undefined, 'null puts its own colour back');
  // a piece that leaves takes its colour with it
  D.setDecor({ colors: { armchair: '#123456' } });
  assert.equal(D.setDecor({ pieces: ['fern'] }).decor.colors, undefined);
});

test('undo puts back the room before (colours exactly); earlier rooms come back by name', () => {
  fresh();
  D.setDecor({ wall: 'duck-egg', pieces: ['armchair'] });
  const cabin = D.addCustom('floor', { tex: 'oak', tint: '#704020', label: 'Cabin floor' });
  D.setDecor({ floor: cabin, colors: { armchair: '#204060' } }, { by: 'him', label: 'The cabin' });
  D.setDecor({ wall: 'oxblood', floor: 'painted', colors: { armchair: null } }, { by: 'him', label: 'Red room' });
  let u = D.undoDecor();
  assert.equal(u.ok, true);
  assert.equal(u.decor.wall, 'duck-egg');
  assert.equal(u.decor.floor, cabin);
  assert.deepEqual(u.decor.colors, { armchair: '#204060' });
  u = D.undoDecor();
  assert.equal(u.decor.floor, 'oak');
  assert.equal(u.decor.colors, undefined, 'a colour the earlier room did not have goes');
  assert.equal(D.undoDecor().decor.wall, 'sage');
  assert.deepEqual(D.undoDecor(), { ok: false, error: 'There is nothing to undo: this is how the room has been.' });
  // the cabin is in the history (its look is kept while it is): back by its name
  fresh();
  const f = D.addCustom('floor', { tex: 'parquet', tint: '#704020' });
  D.setDecor({ floor: f }, { label: 'The cabin' });
  D.setDecor({ floor: 'painted' }, { label: 'Painted' });
  const back = D.restoreDecor('the cabin');
  assert.equal(back.ok, true);
  assert.equal(back.decor.floor, f);
  assert.equal(D.restoreDecor('a castle'), null);
  assert.ok(D.decorHistory().length <= D.MAX_HISTORY);
});

test('his looks and pictures are tidied: the oldest unused go, the ones in the room or its history stay', () => {
  fresh();
  const keep = D.addCustom('rug', { shape: 'rect', color: '#aa0000' });
  D.setDecor({ rug: keep });
  for (let i = 0; i < D.MAX_CUSTOM + 3; i++) D.addCustom('rug', { shape: 'round', color: '#00aa00' });
  D.setDecor({ wall: 'duck-egg' });
  const rugs = env.readJSON('decor.json').custom.rug;
  assert.equal(rugs.length, D.MAX_CUSTOM);
  assert.ok(rugs.some((x) => x.id === keep));
  // pictures
  const used = D.savePicture({ mime: 'image/png', data: PNG });
  const stray = D.savePicture({ mime: 'image/png', data: PNG });
  const young = D.savePicture({ mime: 'image/png', data: PNG });
  assert.match(used, /^p[a-z0-9]{12}$/);
  assert.equal(D.pictureFile(used).mime, 'image/png');
  for (const bad of ['../decor.json', 'p', 'pABC123456', '', null]) assert.equal(D.pictureFile(bad), null, `${bad} is not a picture`);
  assert.throws(() => D.savePicture({ mime: 'text/html', data: 'PGI+' }));
  const old = (Date.now() - 3600_000) / 1000;
  for (const id of [used, stray]) fs.utimesSync(D.pictureFile(id).file, old, old);
  D.setDecor({ wall: D.addCustom('wall', { paper: `pic:${used}` }) });
  assert.ok(D.pictureFile(used), 'in a look: kept');
  assert.equal(D.pictureFile(stray), null, 'in no look and old: gone');
  assert.ok(D.pictureFile(young), 'just painted: kept for now');
});

// ------------------------------------------------------------------------------------------------ the designer
let planned = [];
let painted = [];
let aspects = [];
let told = [];
function stub(plan, { failPic = false } = {}) {
  planned = [];
  painted = [];
  aspects = [];
  told = [];
  R.designHooks.generate = async (o) => (planned.push(o), { text: typeof plan === 'string' ? plan : JSON.stringify(plan) });
  R.designHooks.makeImage = async (p, o) => {
    painted.push(p);
    aspects.push(o?.aspect);
    if (failPic) throw new Error('no picture');
    return { mime: 'image/png', data: PNG };
  };
  R.designHooks.deliver = async (x) => (told.push(x), 'app');
}
const finished = () =>
  new Promise((resolve) => {
    R.designHooks.done = (r, e) => resolve(r || e);
  });

test('a whole new room: one plan, the pictures painted, one change, then he tells her', async () => {
  fresh();
  stub({
    say: 'I made it a little log cabin, with a bee rug.',
    label: 'The log cabin',
    wall: { plaster: '#8a5a32', panel: '#4a3020', paper: 'picture', picture: 'small pine cones on cream', paperM: 0.3, say: 'pine-cone paper' },
    floor: { tex: 'oak', tint: '#704020', wash: 0.1 },
    rug: { shape: 'round', w: 1.1, color: '#d8b070', picture: 'a honeycomb with bees' },
    curtains: 'ticking',
    pieces: ['armchair', 'rocking-chair', 'globe'],
    colors: { armchair: '#6b8e23' },
  });
  const done = finished();
  const r = D.decorTool({ design: 'make it a cosy log cabin with bees' });
  assert.equal(r.ok, true);
  assert.equal(r.started, true);
  assert.match(r.note, /do not describe the result/i);
  assert.match(D.decorTool({ design: 'and again' }).error, /already redoing/, 'one at a time');
  const out = await done;
  assert.equal(out.ok, true);
  assert.equal(planned.length, 1);
  assert.match(planned[0].prompt, /make it a cosy log cabin with bees/);
  assert.match(planned[0].prompt, /LOCKED/, 'he knows what is still locked');
  assert.equal(planned[0].json, true);
  assert.equal(painted.length, 2);
  assert.match(painted[0], /seamless, tileable wallpaper pattern: small pine cones/);
  assert.match(painted[1], /round \(circular\) rug seen from directly above: a honeycomb/, 'a round rug is painted round');
  assert.deepEqual(aspects, ['1:1', '1:1']);
  const d = D.decor();
  assert.match(d.wall, /^dw-/);
  assert.match(d.looks.wall[d.wall].paper, /^pic:p[a-z0-9]+$/);
  assert.ok(D.pictureFile(d.looks.wall[d.wall].paper.slice(4)), 'the picture is kept');
  assert.match(d.looks.rug[d.rug].pic, /^pic:/);
  assert.equal(d.curtains, 'ticking');
  assert.deepEqual(d.pieces, ['armchair', 'rocking-chair']);
  assert.deepEqual(d.colors, { armchair: '#6b8e23' });
  assert.equal(told.length, 1);
  assert.equal(told[0].text, 'I made it a little log cabin, with a bee rug.');
  assert.match(told[0].voiceNote, /changed on her screen/);
  assert.equal(env.readJSON('decor.json').label, 'The log cabin');
  assert.equal(env.readJSON('decor-design.json').n, 2, "today's pictures are counted");
});

test("with no pictures left today he designs in colours; a picture that fails leaves the plain colour", async () => {
  fresh();
  fs.writeFileSync(env.file('decor-design.json'), JSON.stringify({ day: new Intl.DateTimeFormat('en-CA').format(new Date()), n: 12 }));
  stub({ say: 'Done.', wall: { plaster: '#334455', paper: 'picture', picture: 'stars' } });
  let done = finished();
  D.decorTool({ design: 'starry walls' });
  await done;
  assert.equal(painted.length, 0);
  assert.match(planned[0].prompt, /none today/);
  let d = D.decor();
  assert.equal(d.looks.wall[d.wall].paper, null);
  assert.equal(d.looks.wall[d.wall].plaster, '#334455');
  // a picture that does not come out
  fs.rmSync(env.file('decor-design.json'));
  stub({ say: 'Done.', floor: { tex: 'picture', picture: 'black and white tiles', tileM: 0.5 } }, { failPic: true });
  done = finished();
  D.decorTool({ design: 'chequered floor' });
  await done;
  d = D.decor();
  assert.equal(d.looks.floor[d.floor].tex, 'oak');
  assert.match(told[0].voiceNote, /did not come out/);
});

test('a locked piece in his plan leaves the rest of the room to change; a bad plan is an apology', async () => {
  fresh();
  stub({ say: 'Green it is.', wall: 'duck-egg', floor: 'lava', curtains: 'navy-velvet', pieces: ['piano'] });
  let done = finished();
  D.decorTool({ design: 'green walls and a piano' });
  await done;
  assert.equal(D.decor().wall, 'duck-egg');
  assert.equal(D.decor().floor, 'oak', 'no lava floor');
  assert.equal(D.decor().curtains, 'linen', 'navy velvet has not arrived yet');
  assert.equal(told[0].text, 'Green it is.');
  // an oblong rug is painted in its own proportions
  stub({ say: 'A runner.', rug: { shape: 'rect', w: 1.5, d: 1, picture: 'kilim stripes' } });
  done = finished();
  D.decorTool({ design: 'a kilim rug' });
  await done;
  assert.match(painted[0], /An oblong rug/);
  assert.deepEqual(aspects, ['3:2']);
  stub('{ not json');
  done = finished();
  D.decorTool({ design: 'something' });
  await done;
  assert.match(told[0].text, /didn't come together/);
});

test('an earlier room by name, and undo through the tool', async () => {
  fresh();
  D.setDecor({ wall: 'oxblood' }, { label: 'Red room' });
  D.setDecor({ wall: 'duck-egg' }, { label: 'Blue' });
  stub({ say: 'Back to the red room.', restore: 'red room' });
  const done = finished();
  D.decorTool({ design: 'put back the red room' });
  const out = await done;
  assert.equal(out.restored, true);
  assert.equal(D.decor().wall, 'oxblood');
  const u = D.decorTool({ undo: true });
  assert.equal(u.ok, true);
  assert.equal(u.undone, true);
  assert.equal(D.decor().wall, 'duck-egg');
});

test('the tool says so when there is nothing left of the day', () => {
  fresh();
  const usage = { days: { [new Intl.DateTimeFormat('en-CA').format(new Date())]: { usd: 4.95, calls: 1, byKind: {} } } };
  fs.writeFileSync(env.file('usage.json'), JSON.stringify(usage));
  assert.match(D.decorTool({ design: 'anything' }).error, /not enough of the day left/);
  fs.rmSync(env.file('usage.json'));
  assert.equal(D.decorTool({ design: '   ' }).ok, true, 'no words: the ready-made path, nothing changed');
});

// ------------------------------------------------------------------------------------------------ on the phone
test('looks.js: his looks join LOOKS with numbers and swatches; recolor keeps creams and shading', () => {
  L.addLooks({
    wall: { 'dw-abc1234': { label: 'Cabin', plaster: '#6b4a2b', panel: '#3e2a19', paper: 'pic:pabcdef123456', paperM: 0.3 }, 'bad id': { plaster: '#000000' } },
    rug: { 'dr-abc1234': { shape: 'round', w: 1.2, color: '#d8b070' } },
    curtains: { 'dc-abc1234': { tint: null, pattern: 'pic:pabcdef123456' } },
  });
  const w = L.LOOKS.wall['dw-abc1234'];
  assert.equal(w.plaster, 0x6b4a2b);
  assert.equal(w.frame, 0x3e2a19, 'the window joinery follows the panelling');
  assert.deepEqual(w.swatch, ['#6b4a2b', '#3e2a19', 'pic:pabcdef123456']);
  assert.equal(L.LOOKS.wall['bad id'], undefined);
  assert.equal(L.LOOKS.rug['dr-abc1234'].r, 0.6);
  assert.equal(L.LOOKS.rug['dr-abc1234'].swatch[2], 'plain-round');
  assert.equal(L.LOOKS.curtains['dc-abc1234'].tint, 0xffffff);
  assert.equal(L.picUrl('pic:pabcdef123456'), '/api/decor/pic/pabcdef123456');
  assert.equal(L.picUrl('pic:../x'), null);
  assert.equal(L.recolor(0xefe6d6, '#2c5aa0'), 0xefe6d6, 'pale sheets stay');
  const seat = L.recolor(0x8c4434, '#2c5aa0');
  const b = seat & 255;
  const r = seat >> 16;
  assert.ok(b > r * 2, 'the red seat is now blue');
  assert.equal(L.recolor(0x8c4434, 'nope'), 0x8c4434);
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

test('his pictures are served only behind the login, cached for good; undo over HTTP', async () => {
  const dir = path.join(srv.data, 'decor-pics');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'pabc123def456.png'), Buffer.from(PNG, 'base64'));
  assert.equal((await srv.request('/api/decor/pic/pabc123def456')).status, 401);
  const r = await authed('/api/decor/pic/pabc123def456');
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'image/png');
  assert.match(r.headers['cache-control'], /private.*immutable/);
  assert.equal((await authed('/api/decor/pic/pnothere1234')).status, 404);
  assert.equal((await authed('/api/decor/pic/..%2Fdecor.json')).status, 404);
  // undo
  assert.equal((await authed('/api/decor/undo', { method: 'POST', body: {} })).status, 409, 'nothing to undo yet');
  await authed('/api/decor', { method: 'POST', body: { wall: 'duck-egg' } });
  const u = await authed('/api/decor/undo', { method: 'POST', body: {} });
  assert.equal(u.status, 200);
  assert.equal(u.json.current.wall, 'sage');
  const st = (await authed('/api/decor')).json;
  assert.ok(Array.isArray(st.history));
  assert.ok(st.looks && typeof st.looks === 'object');
});
