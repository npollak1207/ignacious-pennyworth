// What a skill may reach beyond itself: server/grants.js (her approvals), server/netproxy.js (the
// allowlisted fetch proxy), the replay doors in server/sandbox.js, and server/abilities.js (composition:
// one skill using another's ability, only once she has said yes).
import { isolate, load } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const env = isolate('doors');
after(() => env.cleanup());
const grants = await load('server/grants.js');
const proxy = await load('server/netproxy.js');
const { runToolWithDoors } = await load('server/sandbox.js');
const skills = await load('server/skills.js');
const { runAbility, testDoors } = await load('server/abilities.js');

const ctx = () => ({ now: '2026-01-01T15:00:00.000Z', timezone: 'America/Chicago', user: { name: 'Sam' }, storage: {} });

test('grants: nothing is allowed until she says yes, and a yes is remembered', () => {
  const m = { domains: ['https://api.weather.gov/points', 'not a domain', 'API.Weather.gov'], uses: ['reading-log.suggest_next', { skill: 'habits', tool: 'list' }, 'BAD'], permissions: ['memories', 'camera'] };
  assert.deepEqual(grants.requested(m), { domains: ['api.weather.gov'], uses: ['reading-log.suggest_next', 'habits.list'], permissions: ['memories'] });
  const miss = grants.missing('weather', m);
  assert.equal(grants.anyMissing(miss), true);
  assert.equal(grants.allowed('weather', 'domain', 'api.weather.gov'), false);
  grants.grant('weather', m);
  assert.equal(grants.anyMissing(grants.missing('weather', m)), false);
  assert.equal(grants.allowed('weather', 'domain', 'api.weather.gov'), true);
  assert.equal(grants.allowed('weather', 'domain', 'forecast.api.weather.gov'), true, 'subdomains of an allowed domain');
  assert.equal(grants.allowed('weather', 'domain', 'evilapi.weather.gov.example.com'), false);
  assert.equal(grants.allowed('weather', 'domain', 'notweather.gov'), false);
  assert.equal(grants.allowed('weather', 'use', 'habits.list'), true);
  assert.equal(grants.allowed('other', 'use', 'habits.list'), false, 'grants belong to one skill');
  assert.deepEqual(grants.revoke('weather', { domains: ['api.weather.gov'] }).domains, []);
  grants.revoke('weather');
  assert.deepEqual(grants.grantsOf('weather'), { domains: [], uses: [], permissions: [] });
  assert.deepEqual(grants.describeAccess(grants.requested(m), (id) => (id === 'reading-log' ? 'Reading Log' : id)), [
    'read gentle things I remember about you (never private ones)',
    'look things up on api.weather.gov',
    'use Reading Log\'s "suggest next"',
    'use habits\'s "list"',
  ]);
});

test('the proxy refuses anything but plain https to an approved, named, public host', () => {
  const allow = ['api.weather.gov'];
  assert.equal(proxy.checkUrl('https://api.weather.gov/points/1,2', allow).ok, true);
  const refused = {
    'http://api.weather.gov/': /https/,
    'https://user:pw@api.weather.gov/': /passwords/,
    'https://api.weather.gov:8443/': /port/,
    'https://93.184.216.34/': /names, not numbers/,
    'https://[::1]/': /names, not numbers/,
    'https://localhost/': /Local/,
    'https://printer.local/': /Local/,
    'https://bear.tail1234.ts.net/': /Local/,
    'https://example.com/': /not on this skill's approved list/,
    'not a url': /valid URL/,
  };
  for (const [url, why] of Object.entries(refused)) {
    const r = proxy.checkUrl(url, url.includes('localhost') || url.includes('.local') || url.includes('ts.net') ? ['localhost', 'printer.local', 'tail1234.ts.net'] : allow);
    assert.equal(r.ok, false, url);
    assert.match(r.error, why, url);
  }
  assert.equal(proxy.checkUrl('https://example.com/', allow).needs, 'example.com', 'a new domain is reported so she can be asked');
});

test('private and local addresses are refused, even when a public name resolves to one', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.20', '172.20.0.1', '169.254.169.254', '100.101.102.103', '::1', 'fd00::1', 'fe80::1', '::ffff:192.168.0.1', '0.0.0.0', 'garbage']) assert.equal(proxy.isPrivateAddress(ip), true, ip);
  for (const ip of ['93.184.216.34', '8.8.8.8', '2606:4700::1111']) assert.equal(proxy.isPrivateAddress(ip), false, ip);
  const fake = (answers) => (host, opts, cb) => cb(null, answers.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));
  const look = (base) => new Promise((resolve) => proxy.safeLookup(base)('rebind.example', {}, (err, addr) => resolve({ err, addr })));
  assert.equal((await look(fake(['93.184.216.34']))).addr, '93.184.216.34');
  assert.equal((await look(fake(['93.184.216.34', '192.168.1.1']))).err.code, 'EPRIVATE', 'one private answer is enough to refuse');
});

test('proxyFetch never throws, reports unapproved domains, and keeps to an hourly limit', async () => {
  const r = await proxy.proxyFetch('https://example.com/x', { allow: [], skill: 's1' });
  assert.deepEqual(r, { ok: false, error: "example.com is not on this skill's approved list", needsDomain: 'example.com' });
  proxy._test.hits.set('busy', Array(60).fill(Date.now()));
  const busy = await proxy.proxyFetch('https://example.com/x', { allow: ['example.com'], skill: 'busy' });
  assert.match(busy.error, /limit of 60/);
  // A failed connection comes back as an answer, never an exception (here the test network guard refuses it;
  // the private-address refusal itself is checked through safeLookup above).
  const failed = await proxy.proxyFetch('https://example.com/x', { allow: ['example.com'], skill: 's2', lookup: proxy.safeLookup((h, o, cb) => cb(null, [{ address: '127.0.0.1', family: 4 }])) });
  assert.equal(failed.ok, false);
  assert.equal(typeof failed.error, 'string');
});

test('sandbox doors replay: the ability pauses, the server answers, it runs again with the answer', async () => {
  const code = `tools.weather = (i, ctx) => {
    const a = ctx.fetch('https://api.weather.gov/a');
    const b = ctx.call('other', 'twice', { n: a.json.n });
    ctx.storage.seen = (ctx.storage.seen || 0) + 1;
    return { n: a.json.n, doubled: b.result, say: 'It is ' + b.result + ' degrees' };
  };
  tools.loop = (i, ctx) => { let t = 0; for (let k = 0; k < 10; k++) t += ctx.fetch('https://x.example/' + k).json.n; return t; };
  tools.oops = (i, ctx) => { try { ctx.fetch('https://x.example/'); } catch (e) { return 'caught: ' + e.message; } };`;
  const asked = [];
  const resolve = async (kind, args) => {
    asked.push(kind);
    if (kind === 'fetch') return { ok: true, json: { n: 21 } };
    return { ok: true, result: args[2].n * 2 };
  };
  const r = await runToolWithDoors(code, 'weather', {}, ctx(), { resolve });
  assert.equal(r.ok, true);
  assert.deepEqual(r.result, { n: 21, doubled: 42, say: 'It is 42 degrees' });
  assert.deepEqual(r.storage, { seen: 1 }, 'storage comes from the final, complete run only');
  assert.deepEqual(asked, ['fetch', 'call'], 'each outside call is made once');
  assert.equal(r.calls, 2);
  const many = await runToolWithDoors(code, 'loop', {}, ctx(), { resolve: async () => ({ json: { n: 1 } }) });
  assert.equal(many.ok, false);
  assert.match(many.error, /Too many outside calls/);
  const none = await runToolWithDoors(code, 'oops', {}, ctx(), {});
  assert.equal(none.result, 'caught: fetch is not available here', 'with no door, the ability sees an ordinary error');
});

function makeSkill(name, files, { approve = true } = {}) {
  const s = skills.createSkill({ name, request: name, kind: 'ability' });
  const n = skills.startVersion(s.id, `b-${s.id}`, name);
  return Promise.all(Object.entries(files).map(([f, c]) => skills.writeVersionFile(s.id, n, f, c))).then(() => {
    skills.finishVersion(s.id, n, { ok: true, summary: name });
    if (approve) skills.approve(s.id, n);
    return s.id;
  });
}

test('composition: one skill uses another\'s ability only after she allows it, at most two deep', async () => {
  const books = await makeSkill('Book Shelf', {
    'manifest.json': JSON.stringify({ name: 'Book Shelf', kind: 'ability', tools: [{ name: 'favourite', description: 'her favourite book' }] }),
    'tools.js': 'tools.favourite = (i, ctx) => { ctx.storage.asked = (ctx.storage.asked || 0) + 1; return { title: "Persuasion" }; };',
  });
  const picker = await makeSkill('Next Read', {
    'manifest.json': JSON.stringify({ name: 'Next Read', kind: 'ability', uses: [`${books}.favourite`], tools: [{ name: 'suggest', description: 'suggest a book' }] }),
    'tools.js': `tools.suggest = (i, ctx) => { const f = ctx.call(${JSON.stringify(books)}, 'favourite', {}); return { say: 'Since you love ' + f.result.title + ', try Emma.' }; };`,
  });
  let r = await runAbility(picker, 'suggest', {});
  assert.equal(r.ok, false);
  assert.match(r.error, /needs her OK first/);
  assert.deepEqual(r.needsApproval.skill, picker);
  assert.equal(skills.getStorage(books).asked, undefined, 'the other skill did not run');

  grants.grant(picker, skills.manifestOf(picker, 1));
  r = await runAbility(picker, 'suggest', {});
  assert.equal(r.ok, true);
  assert.equal(r.result.say, 'Since you love Persuasion, try Emma.');
  assert.equal(skills.getStorage(books).asked, 1, 'the other skill keeps its own data');

  // The test bench may use declared abilities against a copy: nothing is saved.
  const doors = testDoors(picker, skills.readFiles(picker, 1));
  assert.deepEqual(await doors('call', [books, 'favourite', {}]), { ok: true, result: { title: 'Persuasion' } });
  assert.equal(skills.getStorage(books).asked, 1);
  assert.match((await doors('call', [books, 'secret_tool', {}])).error, /Declare/);
  const fetched = await doors('fetch', ['https://undeclared.example/']);
  assert.equal(fetched.ok, false, 'a draft may only read the domains it declares');

  // A loop of skills calling each other stops at the depth limit instead of running forever.
  const loop = await makeSkill('Echo', { 'manifest.json': '{"name":"Echo","kind":"ability"}', 'tools.js': 'tools.ping = () => "x";' });
  await skills.writeVersionFile(loop, 1, 'manifest.json', JSON.stringify({ name: 'Echo', kind: 'ability', uses: [`${loop}.ping`] }));
  await skills.writeVersionFile(loop, 1, 'tools.js', `tools.ping = (i, ctx) => { const r = ctx.call(${JSON.stringify(loop)}, 'ping', {}); if (!r.ok) throw new Error(r.error); return r.result; };`);
  grants.grant(loop, skills.manifestOf(loop, 1));
  r = await runAbility(loop, 'ping', {});
  assert.equal(r.ok, false);
  assert.match(r.error, /two deep/);
});
