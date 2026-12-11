// Sharing things with him from other apps: the share target (POST /share from the Android share sheet)
// needs the login cookie and refuses other sites; only real pictures are kept; links are previewed only
// from public addresses; and the app can list, open and delete what was shared.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { isolate, load } from './helpers/env.mjs';
import { startServer, PASSPHRASE } from './helpers/server.mjs';

const env = isolate('share');
const share = await load('server/share.js');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('not really the rest of a picture')]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20)]);

test('pictures are recognised by their bytes, not by their name or type', () => {
  assert.equal(share.sniffImage(PNG).mime, 'image/png');
  assert.equal(share.sniffImage(JPG).mime, 'image/jpeg');
  assert.equal(share.sniffImage(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')).mime, 'image/webp');
  assert.equal(share.sniffImage(Buffer.from('GIF89a......')).mime, 'image/gif');
  assert.equal(share.sniffImage(Buffer.from('\0\0\0\x18ftypheic\0\0\0\0')).mime, 'image/heic');
  assert.equal(share.sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null, 'no SVG (it can carry script)');
  assert.equal(share.sniffImage(Buffer.from('<html><script>alert(1)</script>')), null);
});

test('the share sheet’s fields: a link inside the text is found; only web links are kept', () => {
  assert.deepEqual(share.itemFromForm({ title: 'Soup', text: 'Look at this https://example.com/soup?x=1).' }), { title: 'Soup', text: 'Look at this', url: 'https://example.com/soup?x=1' });
  assert.equal(share.itemFromForm({ url: 'javascript:alert(1)' }).url, '');
  assert.equal(share.itemFromForm({ url: 'file:///etc/passwd' }).url, '');
  assert.equal(share.itemFromForm({ text: 'just words' }).url, '');
});

test('link previews never reach the home network or this computer', async () => {
  for (const a of ['127.0.0.1', '10.0.0.5', '192.168.1.20', '172.16.4.1', '169.254.169.254', '100.101.102.103', '::1', 'fd00::1', 'fe80::1', '::ffff:192.168.0.1', '0.0.0.0']) {
    assert.equal(share.isPrivateAddress(a), true, a);
  }
  for (const a of ['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946']) assert.equal(share.isPrivateAddress(a), false, a);
  for (const u of ['http://127.0.0.1/', 'http://192.168.1.1/admin', 'http://localhost/', 'http://printer.local/', 'https://mac.tail1234.ts.net/', 'http://[::1]/', 'https://example.com:22/']) {
    await assert.rejects(share.linkPreview(u), /not public|Unusual port/, u);
  }
});

test('page title and description come from the head, entities decoded', () => {
  const html = `<html><head><title>Fallback &amp; title</title>
    <meta property="og:title" content="Tomato soup &#8211; easy">
    <meta name='description' content='A warm &quot;soup&quot; for cold days'>
    <meta property="og:site_name" content="Recipes"></head><body>…</body></html>`;
  assert.deepEqual(share.parseMeta(html), { title: 'Tomato soup – easy', description: 'A warm "soup" for cold days', site: 'Recipes' });
  assert.deepEqual(share.parseMeta('<title>Only a title</title>'), { title: 'Only a title' });
});

test('what he is told, what goes in the chat history, and what he remembers seeing', () => {
  const it = share.saveShared({ title: 'Sunset', text: 'from the walk', picture: { buf: PNG, mime: 'image/png', ext: 'png' } });
  const p = share.sharePrompt(it);
  assert.match(p, new RegExp(`\\(shared item ${it.id}\\)`));
  assert.match(p, /It is the picture attached/);
  assert.match(p, /remember it, add it to one of your skills, or build a little skill/);
  assert.equal(share.shareLabel(it.id), '[She shared a picture with you: "Sunset", saying "from the walk"]');
  share.setReaction(it.id, 'What a sky! [[happy]]');
  assert.equal(share.sharedItem(it.id).reaction, 'What a sky!');
  assert.match(share.recentShares().at(-1), /a picture \("Sunset"\); you said: What a sky!/);
  assert.equal(share.saveShared({}), null, 'an empty share is nothing');
  assert.equal(share.deleteShared(it.id), true);
  assert.equal(share.sharedItem(it.id), null);
});

// ---------- through the real server ----------
let srv;
let cookie;
before(async () => {
  srv = await startServer();
  const r = await srv.request('/api/login', { method: 'POST', body: { passphrase: PASSPHRASE } });
  cookie = String(r.headers['set-cookie']).split(';')[0];
});
after(async () => {
  await srv?.stop();
  env.cleanup();
});

async function multipart(fields) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (Buffer.isBuffer(v)) fd.append(k, new Blob([v]), `${k}.bin`);
    else fd.append(k, v);
  }
  const r = new Response(fd);
  return { type: r.headers.get('content-type'), body: Buffer.from(await r.arrayBuffer()) };
}
function post(p, { type, body }, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: srv.port, path: p, method: 'POST', headers: { 'content-type': type, 'content-length': body.length, ...headers } }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('POST /share without a login sends her to unlock first, and stores nothing', async () => {
  const r = await post('/share', await multipart({ text: 'hello' }));
  assert.equal(r.status, 303);
  assert.equal(r.location, '/?shared=locked');
  const list = await srv.request('/api/shared', { headers: { cookie } });
  assert.deepEqual(list.json.items, []);
  assert.equal((await srv.request('/api/shared')).status, 401, 'the list needs a login too');
});

test('POST /share from another website is refused', async () => {
  const r = await post('/share', await multipart({ text: 'hello' }), { cookie, 'sec-fetch-site': 'cross-site' });
  assert.equal(r.status, 403);
});

test('a shared picture and words land in the app, and the picture is served safely', async () => {
  const r = await post('/share', await multipart({ title: 'Our cat', text: 'look at her', image: PNG }), { cookie, 'sec-fetch-site': 'none' });
  assert.equal(r.status, 303);
  const id = /^\/\?shared=(s[a-z0-9]+)$/.exec(r.location)?.[1];
  assert.ok(id, r.location);
  const got = await srv.request(`/api/shared/${id}`, { headers: { cookie } });
  assert.equal(got.status, 200);
  assert.equal(got.json.item.kind, 'image');
  assert.equal(got.json.item.image, `/api/shared/${id}/image`);
  assert.equal(got.json.item.file, undefined, 'no file names leave the server');
  assert.match(got.json.prompt, /Her words: look at her/);
  const img = await srv.request(`/api/shared/${id}/image`, { headers: { cookie } });
  assert.equal(img.status, 200);
  assert.equal(img.headers['content-type'], 'image/png');
  assert.equal(img.headers['x-content-type-options'], 'nosniff');
  assert.match(img.headers['content-security-policy'], /sandbox/);
  assert.equal((await srv.request(`/api/shared/${id}/image`)).status, 401);
  const del = await srv.request(`/api/shared/${id}`, { method: 'DELETE', headers: { cookie } });
  assert.equal(del.json.ok, true);
  assert.equal((await srv.request(`/api/shared/${id}`, { headers: { cookie } })).status, 404);
});

test('something that only claims to be a picture is dropped; an empty share goes back to the app', async () => {
  const r = await post('/share', await multipart({ text: 'a note for you', image: Buffer.from('<svg onload="alert(1)"></svg>') }), { cookie });
  const id = /shared=(s[a-z0-9]+)/.exec(r.location)?.[1];
  const got = await srv.request(`/api/shared/${id}`, { headers: { cookie } });
  assert.equal(got.json.item.kind, 'text');
  assert.equal(got.json.item.image, null);
  const empty = await post('/share', await multipart({ title: '' }), { cookie });
  assert.equal(empty.location, '/?shared=empty');
  assert.ok(srv.alive);
});

test('a document shared from another app waits in the typing box; /api/docs keeps documents and turns others away', async () => {
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF');
  const r = await post('/share', await multipart({ title: 'Menu', image: pdf }), { cookie, 'sec-fetch-site': 'none' });
  assert.equal(r.status, 303);
  const id = /^\/\?doc=(m[a-z0-9]+)$/.exec(r.location)?.[1];
  assert.ok(id, r.location);
  const got = await srv.request(`/api/media/${id}`, { headers: { cookie } });
  assert.equal(got.json.kind, 'doc');
  assert.equal(got.json.docKind, 'pdf');
  const up = await srv.request('/api/docs', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ docs: [{ name: 'list.txt', data: Buffer.from('eggs\nmilk').toString('base64') }] }) });
  assert.equal(up.status, 200);
  assert.equal(up.json.docs[0].kind, 'text');
  const bad = await srv.request('/api/docs', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ docs: [{ name: 'a.exe', data: Buffer.from([0x4d, 0x5a, 0, 0, 1]).toString('base64') }] }) });
  assert.equal(bad.status, 400);
  assert.equal((await srv.request('/api/docs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
});
