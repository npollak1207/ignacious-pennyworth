// The web, beyond Google Search: reading a page (a link she sends, or one of the pages his answer came from),
// putting a link on her screen to open, and showing where a searched answer came from.
// - Pages are fetched from public addresses only (share.js: every hop is checked, the home network is refused)
//   and only their readable text is kept: no scripts run, nothing is logged in to.
// - A link he shows has been opened first, so he can never hand her an address that does not exist.
// - Sources come from Google Search's own answer (grounding metadata): the sites it used, and Google's search
//   suggestions, which its terms ask apps to show next to searched answers.
import { fetchPage, parseMeta } from './share.js';
import { saveMedia, updateMedia, publicItem, historyText } from './media.js';
import { clip, log } from './util.js';

const PAGE_CHARS = 14000;
const recent = new Map(); // url -> { at, page }: a page read in the last ten minutes is not fetched again

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', deg: '°', frac12: '½', frac14: '¼', frac34: '¾' };
function entities(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    }
    return ENT[e.toLowerCase()] ?? m;
  });
}
const tidy = (s) => entities(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/[ \t\f\v ]+/g, ' ').trim();

// A recipe in a page's structured data (most recipe sites have one): the exact ingredients and steps.
function recipes(node, out, depth = 0) {
  if (!node || depth > 6 || out.length >= 2) return;
  if (Array.isArray(node)) return node.forEach((n) => recipes(n, out, depth + 1));
  if (typeof node !== 'object') return;
  const type = [].concat(node['@type'] || []).map(String);
  if (type.includes('Recipe')) {
    const steps = [];
    const walk = (s) => {
      if (!s) return;
      if (typeof s === 'string') return steps.push(tidy(s));
      if (Array.isArray(s)) return s.forEach(walk);
      if (s.itemListElement) {
        if (s.name) steps.push(`(${tidy(s.name)})`);
        return walk(s.itemListElement);
      }
      if (s.text) steps.push(tidy(s.text));
    };
    walk(node.recipeInstructions);
    const lines = [`Recipe: ${tidy(node.name)}`];
    if (node.recipeYield) lines.push(`Makes: ${tidy([].concat(node.recipeYield).join(', '))}`);
    const time = [['prepTime', 'Prep'], ['cookTime', 'Cook'], ['totalTime', 'Total']].filter(([k]) => node[k]).map(([k, l]) => `${l} ${String(node[k]).replace(/^P(T)?/, '').toLowerCase()}`);
    if (time.length) lines.push(`Time: ${time.join(', ')}`);
    const ingredients = [].concat(node.recipeIngredient || node.ingredients || []).map(tidy).filter(Boolean);
    if (ingredients.length) lines.push('Ingredients:', ...ingredients.map((x) => `- ${x}`));
    if (steps.length) lines.push('Steps:', ...steps.filter(Boolean).map((x, i) => `${i + 1}. ${x}`));
    out.push(lines.join('\n'));
    return;
  }
  for (const k of ['@graph', 'mainEntity', 'itemListElement']) if (node[k]) recipes(node[k], out, depth + 1);
}

// The readable text of a page: its main part (article or main when there is one), headings marked, lists
// kept, menus, scripts and forms left out; a structured recipe first when the page has one.
export function pageText(html, max = PAGE_CHARS) {
  let h = String(html || '');
  const found = [];
  for (const m of h.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      recipes(JSON.parse(m[1].trim()), found);
    } catch {}
  }
  h = h.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|svg|template|iframe|nav|footer|aside|form|button|select|dialog)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  for (const tag of ['article', 'main']) {
    const a = h.search(new RegExp(`<${tag}\\b`, 'i'));
    const b = h.toLowerCase().lastIndexOf(`</${tag}>`);
    if (a >= 0 && b > a && tidy(h.slice(a, b)).length > 500) {
      h = h.slice(a, b);
      break;
    }
  }
  h = h
    .replace(/<header\b[\s\S]*?<\/header\s*>/gi, (m) => (tidy(m).length > 300 ? m : ' '))
    .replace(/<h([1-6])\b[^>]*>/gi, '\n\n## ')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(br|hr)\b[^>]*>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|blockquote|pre|table|ul|ol|dd|dt|figcaption|header)\s*>/gi, '\n')
    .replace(/<t[dh]\b[^>]*>/gi, ' | ');
  const text = entities(h.replace(/<[^>]*>/g, ' '))
    .split('\n')
    .map((l) => l.replace(/[ \t\f\v ]+/g, ' ').trim())
    .filter((l, i, all) => l && !(l === '-' || l === '##') && !(l.length < 3 && all[i - 1] === l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
  const full = [...found, text].join('\n\n');
  return { text: full.length > max ? `${full.slice(0, max)}\n[...the page goes on]` : full, truncated: full.length > max };
}

const okUrl = (u) => {
  try {
    const x = new URL(String(u || '').trim());
    return ['http:', 'https:'].includes(x.protocol) ? x.href : null;
  } catch {
    return null;
  }
};
const siteOf = (u) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};
const why = (e) => {
  const m = String(e?.message || e || '');
  if (/not public|Unusual port|Only web links/i.test(m)) return 'that address is not a public web page';
  if (/ENOTFOUND|EAI_AGAIN/i.test(m)) return 'no website answers at that address';
  if (/HTTP 404|HTTP 410/.test(m)) return 'the page is not there (404)';
  if (/HTTP (401|403)/.test(m)) return 'the site would not let me in (it blocks visitors that are not a person in a browser, or needs a login)';
  if (/Timed out/i.test(m)) return 'the site took too long to answer';
  return clip(m, 120) || 'it would not open';
};

// Swappable in tests. render: a page opened in his own browser (webagent.js), for pages built by scripts.
export const web = { fetchPage, render: (u) => import('./webagent.js').then((m) => m.renderedText(u)) };

// Opens the page in his browser when a plain request cannot read it. null when that does not work either.
async function rendered(u) {
  try {
    const r = await web.render(u);
    const text = String(r?.text || '').trim();
    if (text.length < 80) return null;
    const max = 40_000;
    return { ok: true, url: r.url || u, site: siteOf(r.url || u), title: clip(r.title || '', 200), text: text.slice(0, max), ...(text.length > max ? { truncated: true } : {}), via: 'browser' };
  } catch (e) {
    log('reading in the browser failed', clip(e.message, 120));
    return null;
  }
}

export async function readLink({ url } = {}) {
  const u = okUrl(url);
  if (!u) return { ok: false, error: 'That is not a web address (it should start with http:// or https://).' };
  const hit = recent.get(u);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.page;
  let r;
  try {
    r = await web.fetchPage(u, { timeoutMs: 10000, maxBytes: 3_000_000 });
  } catch (e) {
    // Turned away (sites that only let browsers in): his own browser may still read it.
    const viaBrowser = /HTTP (401|403|429|503)/.test(String(e?.message || '')) ? await rendered(u) : null;
    if (viaBrowser) return keep(u, viaBrowser);
    return { ok: false, error: `It would not open: ${why(e)}.` };
  }
  if (!r.body) return { ok: false, url: r.url, error: `That is ${r.type ? `a ${r.type.split(';')[0]} file` : 'not a web page'}, not a page I can read.` };
  const meta = parseMeta(r.body);
  const { text, truncated } = pageText(r.body);
  if (text.length < 80) {
    // Built by scripts: open it in his own browser.
    const viaBrowser = await rendered(u);
    if (viaBrowser) return keep(u, { ...viaBrowser, title: viaBrowser.title || meta.title || '' });
    return { ok: false, url: r.url, title: meta.title, error: 'The page has almost no text even in a browser (it may need a login, or it is built for people only); she will need to open it herself.' };
  }
  return keep(u, { ok: true, url: r.url, site: meta.site || siteOf(r.url), title: meta.title || '', text, ...(truncated ? { truncated: true } : {}) });
}
function keep(u, page) {
  recent.set(u, { at: Date.now(), page });
  if (recent.size > 30) recent.delete(recent.keys().next().value);
  return page;
}

// A link card on her screen. The page is opened first: a link that does not open is never shown.
export async function showLink({ url, title, note } = {}) {
  const u = okUrl(url);
  if (!u) return { answer: { ok: false, error: 'That is not a web address.' } };
  let r;
  try {
    r = await web.fetchPage(u, { timeoutMs: 8000 });
  } catch (e) {
    const m = String(e?.message || '');
    // A real page that turns robots away (or wants a login) still opens fine in her browser.
    if (!/HTTP (401|403|429|503)/.test(m)) return { answer: { ok: false, error: `Not shown: ${why(e)}. Only show links you have checked; never make one up.` } };
    r = { url: u, body: '' };
  }
  const meta = r.body ? parseMeta(r.body) : {};
  const item = saveMedia({ kind: 'link', url: r.url, site: meta.site || siteOf(r.url), title: clip(meta.title || title || siteOf(r.url), 200), description: clip(meta.description || '', 300), note: clip(note || '', 200) });
  return { item, answer: { ok: true, shown: item.title, url: item.url } };
}

// Where a searched answer came from. Google's links go through a redirect; where each one lands is looked up
// afterwards (a second or so), so later turns can read them by their real address.
export function sourcesFrom(meta) {
  const seen = new Set();
  const sources = [];
  for (const ch of meta?.groundingChunks || []) {
    const url = okUrl(ch.web?.uri);
    const title = clip(String(ch.web?.title || siteOf(url) || ''), 80);
    if (!url || !title || seen.has(title)) continue;
    seen.add(title);
    sources.push({ title, url });
    if (sources.length >= 6) break;
  }
  return { sources, queries: (meta?.webSearchQueries || []).slice(0, 4).map((q) => clip(String(q), 120)), suggest: String(meta?.searchEntryPoint?.renderedContent || '') };
}

// Several searches in one answer (or one voice turn) add up.
export function mergeGrounding(a, b) {
  if (!a) return b;
  if (!b) return a;
  return { groundingChunks: [...(a.groundingChunks || []), ...(b.groundingChunks || [])], webSearchQueries: [...(a.webSearchQueries || []), ...(b.webSearchQueries || [])], searchEntryPoint: b.searchEntryPoint || a.searchEntryPoint };
}

// Voice answers come with what was searched and Google's suggestions but no list of sites: that is kept too.
export const searched = (gm) => !!(gm?.groundingChunks?.length || gm?.webSearchQueries?.length);

export function saveSources({ sources, queries, suggest }) {
  if (!sources?.length && !queries?.length) return null;
  const files = suggest ? [{ name: 'suggestions.html', mime: 'text/html', buf: Buffer.from(`<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>html,body{margin:0;background:transparent}</style></head><body>${suggest}</body></html>`) }] : [];
  return saveMedia({ kind: 'links', title: 'Sources', sources, queries }, files);
}

export async function landSources(item, { timeoutMs = 3000 } = {}) {
  await Promise.all(
    item.sources.map(async (s) => {
      if (!/grounding-api-redirect/.test(s.url)) return;
      try {
        const r = await web.fetchPage(s.url, { timeoutMs, maxBytes: 1, firstHopOnly: true });
        if (okUrl(r?.url) && !/grounding-api-redirect/.test(r.url)) s.url = okUrl(r.url);
      } catch {}
    }),
  );
  updateMedia(item);
  return item;
}

export const WEB_TOOLS = new Set(['read_link', 'show_link']);

export function webDeclarations() {
  return [
    {
      name: 'read_link',
      description:
        'Open a web page and read its text: a link she sent or pasted, or one of the sources of an answer you found with Google Search (their addresses are in the conversation). Use it before saying anything about what a page says; quote names, numbers and steps from it exactly. Returns the page title and text, or why it would not open.',
      parametersJsonSchema: { type: 'object', properties: { url: { type: 'string', description: 'The full address, starting with http:// or https://' } }, required: ['url'] },
    },
    {
      name: 'show_link',
      description:
        'Put a link on her screen as a card she can tap to open (a recipe, an article, a shop, a booking page, directions). Only an exact address you know is real: one she gave, one from a page you read, or one of your search sources. The page is checked first; a link that does not open is refused, so never make one up.',
      parametersJsonSchema: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          title: { type: 'string', description: 'A short label, used when the page has no title' },
          note: { type: 'string', description: 'Optional: a few words on why it is worth opening' },
        },
        required: ['url'],
      },
    },
  ];
}

export async function runWebTool(name, args, fx) {
  if (name === 'read_link') {
    fx?.({ type: 'express', action: 'think' });
    const r = await readLink(args);
    if (!r.ok) log('read_link:', clip(r.error, 120));
    return r;
  }
  if (name === 'show_link') {
    const r = await showLink(args);
    if (r.item) fx?.({ type: 'media', item: publicItem(r.item), text: historyText(r.item) });
    return r.answer;
  }
  return { ok: false, error: 'unknown' };
}
