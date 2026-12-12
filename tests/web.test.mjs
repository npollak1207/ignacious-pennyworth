// The web beyond search: reading pages, showing checked links, and the sources of searched answers.
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

isolate('web', { config: QUIET_CONFIG });
const webm = await load('server/web.js');
const media = await load('server/media.js');
const share = await load('server/share.js');

const RECIPE = `<html><head><title>Leek &amp; potato soup | Good Food</title><meta property="og:site_name" content="Good Food">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage"},{"@type":"Recipe","name":"Leek &amp; potato soup","recipeYield":"4","totalTime":"PT45M",
"recipeIngredient":["2 leeks","500g potatoes","1 litre stock"],"recipeInstructions":[{"@type":"HowToStep","text":"Soften the leeks in butter."},{"@type":"HowToStep","text":"Add the potatoes and stock; simmer 20 minutes."}]}]}</script>
<script>alert('never runs')</script><style>.x{}</style></head>
<body><nav><a href="/">Home</a> <a href="/x">Menu item</a></nav>
<article><h1>Leek &amp; potato soup</h1><p>${'A cosy soup for cold days. '.repeat(30)}</p><ul><li>Easy</li><li>Freezes well</li></ul></article>
<footer>Cookie settings</footer></body></html>`;

test('a page is read as plain text: the main part, the structured recipe first, no scripts or menus', () => {
  const { text } = webm.pageText(RECIPE);
  assert.match(text, /^Recipe: Leek & potato soup\nMakes: 4\nTime: Total 45m\nIngredients:\n- 2 leeks\n- 500g potatoes\n- 1 litre stock\nSteps:\n1\. Soften the leeks in butter\.\n2\. Add the potatoes/);
  assert.match(text, /## Leek & potato soup/);
  assert.match(text, /- Freezes well/);
  assert.doesNotMatch(text, /alert|never runs|Menu item|Cookie settings|\.x\{\}/);
  const long = webm.pageText(`<p>${'word '.repeat(5000)}</p>`, 1000);
  assert.equal(long.truncated, true);
  assert.match(long.text, /\[\.\.\.the page goes on\]$/);
});

test('read_link reads a page once, and says plainly why one would not open', async () => {
  let fetches = 0;
  webm.web.fetchPage = async (url) => {
    fetches++;
    if (url.includes('missing')) throw new Error('HTTP 404');
    if (url.includes('nowhere')) throw Object.assign(new Error('getaddrinfo ENOTFOUND nowhere.example'), { code: 'ENOTFOUND' });
    if (url.endsWith('.pdf')) return { url, type: 'application/pdf', body: '' };
    return { url: 'https://www.goodfood.example/leek-soup', type: 'text/html', body: RECIPE };
  };
  const r = await webm.readLink({ url: 'https://goodfood.example/r/1' });
  assert.equal(r.ok, true);
  assert.equal(r.url, 'https://www.goodfood.example/leek-soup');
  assert.equal(r.site, 'Good Food');
  assert.match(r.text, /500g potatoes/);
  await webm.readLink({ url: 'https://goodfood.example/r/1' });
  assert.equal(fetches, 1);
  assert.match((await webm.readLink({ url: 'https://goodfood.example/missing' })).error, /not there \(404\)/);
  assert.match((await webm.readLink({ url: 'https://nowhere.example/' })).error, /no website answers/);
  assert.match((await webm.readLink({ url: 'https://x.example/menu.pdf' })).error, /application\/pdf file/);
  assert.match((await webm.readLink({ url: 'file:///etc/passwd' })).error, /not a web address/);
  assert.match((await webm.readLink({ url: 'javascript:alert(1)' })).error, /not a web address/);
});

test('a page built by scripts, or one that turns plain requests away, is read in his own browser instead', async () => {
  webm.web.fetchPage = async (url) => {
    if (url.includes('walled')) throw new Error('HTTP 403');
    return { url, type: 'text/html', body: '<html><head><title>Shared chat</title></head><body><div id="root"></div><script src="/app.js"></script></body></html>' };
  };
  const opened = [];
  webm.web.render = async (u) => {
    opened.push(u);
    if (u.includes('empty')) return { url: u, title: 'Sign in', text: 'Sign in' };
    return { url: u, title: 'A shared chat', text: `Mars transfer orbits. ${'The Hohmann transfer is the cheapest path. '.repeat(10)}` };
  };
  const a = await webm.readLink({ url: 'https://chat.example/share/abc' });
  assert.deepEqual([a.ok, a.via, a.title], [true, 'browser', 'A shared chat']);
  assert.match(a.text, /Hohmann transfer/);
  const b = await webm.readLink({ url: 'https://walled.example/page' });
  assert.equal(b.via, 'browser');
  const c = await webm.readLink({ url: 'https://empty.example/x' });
  assert.equal(c.ok, false);
  assert.match(c.error, /even in a browser/);
  await webm.readLink({ url: 'https://chat.example/share/abc' });
  assert.equal(opened.filter((u) => u.includes('chat.example')).length, 1, 'read once, then remembered for a while');
  webm.web.render = async () => {
    throw new Error('browser not available');
  };
});

test('show_link never shows a link that does not open, but does show a real page that turns robots away', async () => {
  webm.web.fetchPage = async (url) => {
    if (url.includes('made-up')) throw new Error('HTTP 404');
    if (url.includes('shop')) throw new Error('HTTP 403');
    return { url, type: 'text/html', body: RECIPE };
  };
  const bad = await webm.showLink({ url: 'https://goodfood.example/made-up-recipe' });
  assert.equal(bad.answer.ok, false);
  assert.match(bad.answer.error, /never make one up/);
  assert.equal(bad.item, undefined);
  const shop = await webm.showLink({ url: 'https://shop.example/teapot', title: 'The teapot' });
  assert.equal(shop.answer.ok, true);
  assert.equal(shop.item.title, 'The teapot');
  const good = await webm.showLink({ url: 'https://goodfood.example/leek', note: 'the one with thyme' });
  const pub = media.publicItem(media.getMedia(good.item.id));
  assert.deepEqual([pub.kind, pub.url, pub.site, pub.title, pub.note], ['link', 'https://goodfood.example/leek', 'Good Food', 'Leek & potato soup | Good Food', 'the one with thyme']);
  assert.equal(media.historyText(good.item), '[A link he showed her: Leek & potato soup | Good Food <https://goodfood.example/leek>]');
});

test('sources of a searched answer: one chip per site, with the real address once looked up', async () => {
  const redirect = (n) => `https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc${n}`;
  const g = webm.mergeGrounding(
    { groundingChunks: [{ web: { uri: redirect(1), title: 'bbcgoodfood.com' } }, { web: { uri: redirect(2), title: 'bbcgoodfood.com' } }], webSearchQueries: ['leek soup recipe'] },
    { groundingChunks: [{ web: { uri: redirect(3), title: 'seriouseats.com' } }, { web: { uri: 'javascript:alert(1)', title: 'bad' } }], searchEntryPoint: { renderedContent: '<div class="chips">leek soup</div>' } },
  );
  const src = webm.sourcesFrom(g);
  assert.deepEqual(src.sources.map((s) => s.title), ['bbcgoodfood.com', 'seriouseats.com']);
  assert.deepEqual(src.queries, ['leek soup recipe']);
  const item = webm.saveSources(src);
  assert.equal(item.files[0].name, 'suggestions.html');
  assert.equal(webm.saveSources({ sources: [] }), null);
  // A voice answer: what was searched, no list of sites.
  const voice = webm.saveSources(webm.sourcesFrom({ webSearchQueries: ['British Museum opening hours'], searchEntryPoint: { renderedContent: '<b>x</b>' } }));
  assert.equal(media.historyText(voice), '[He searched Google for: British Museum opening hours]');
  assert.equal(webm.searched({ searchEntryPoint: {} }), false);
  webm.web.fetchPage = async (url, opts) => {
    assert.equal(opts.firstHopOnly, true);
    return { url: url.endsWith('1') ? 'https://www.bbcgoodfood.com/recipes/leek-potato-soup' : 'https://www.seriouseats.com/leek-soup' };
  };
  await webm.landSources(item);
  const saved = media.getMedia(item.id);
  assert.deepEqual(saved.sources.map((s) => s.url), ['https://www.bbcgoodfood.com/recipes/leek-potato-soup', 'https://www.seriouseats.com/leek-soup']);
  assert.equal(media.historyText(saved), '[Sources of his answer (searched: leek soup recipe): bbcgoodfood.com <https://www.bbcgoodfood.com/recipes/leek-potato-soup>, seriouseats.com <https://www.seriouseats.com/leek-soup>]');
});

test('the safe fetcher still refuses the home network for every page he reads', async () => {
  webm.web.fetchPage = share.fetchPage;
  for (const url of ['http://127.0.0.1:8787/api/history', 'http://192.168.1.1/', 'http://localhost/', 'http://bear.local/', 'http://[::1]/', 'http://10.0.0.5:8080/']) {
    const r = await webm.readLink({ url });
    assert.equal(r.ok, false, url);
    assert.match(r.error, /not a public web page/, url);
  }
});
