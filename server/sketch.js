// Sketches before building. For a bigger idea (judged from the spec) he first makes three quick static design
// variants: cheap HTML mockups in the house kit, written in parallel by the fast model and rendered to
// pictures by the harness. She picks one in the workshop sheet (or by voice, "the second one"), or says "just
// build it", and the build follows the chosen sketch. Small ideas skip this, and a setting turns it off.
import { config } from './config.js';
import { clip, noEmoji, log } from './util.js';
import { generate, models } from './workshop-ai.js';
import { specText } from './spec.js';
import { KIT_STYLE } from './frame.js';

export const DIRECTIONS = [
  { key: 'calm', title: 'Calm and airy', brief: 'calm and airy: one clear focal point, generous space, a simple list or a single hero element, quiet hairlines' },
  { key: 'rich', title: 'Rich and visual', brief: 'rich and visual: cards, a summary at the top (a stat, a small chart or a progress ring), clear sections, a little illustration area' },
  { key: 'compact', title: 'Compact and practical', brief: 'compact and practical: everything important on one screen, quick actions within thumb reach, tidy density' },
];

// Big ideas only: the spec says it is worth choosing a look first, it is large, or it has several screens.
// Never for tiny ideas, abilities, revisions or repairs.
export function wantsSketches(spec, { revision = false, origin = 'her', cfg = config() } = {}) {
  if (cfg.sketches === false || revision || !['her', 'prepared'].includes(origin) || !spec) return false;
  if (spec.kind === 'ability' || ['tiny', 'small'].includes(spec.size) && !spec.sketch) return false;
  return spec.sketch === true || spec.size === 'large' || (spec.size === 'medium' && (spec.screens?.length || 0) >= 4);
}

// Mockups are static pictures: no scripts, no event handlers, no outside resources.
export function sanitizeSketch(html) {
  let s = String(html || '');
  s = s.replace(/```[a-z]*\n?|```/gi, '');
  s = s.replace(/<script[\s\S]*?<\/script\s*>/gi, '').replace(/<script[^>]*>/gi, '');
  s = s.replace(/<(iframe|object|embed|link|meta|base|form)[^>]*>([\s\S]*?<\/\1>)?/gi, '');
  s = s.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  s = s.replace(/(href|src|action|xlink:href)\s*=\s*("|')\s*(javascript:|https?:|\/\/)[^"']*\2/gi, '');
  s = s.replace(/url\(\s*['"]?\s*(https?:|\/\/)[^)]*\)/gi, 'none');
  s = s.replace(/@import[^;]+;/gi, '');
  const body = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(s);
  if (body) {
    const styles = [...s.matchAll(/<style[^>]*>[\s\S]*?<\/style>/gi)].map((m) => m[0]).join('');
    s = styles + body[1];
  }
  return s.replace(/<\/?(html|head|body)[^>]*>/gi, '').trim().slice(0, 16000);
}

// Run in the page before the picture is taken: any box whose words do not fit (a fixed size, a single line, a
// clamp) is let out to fit them, and a row too wide for the screen wraps. Returns the page's height.
export function fitSketch() {
  const clips = (cs) => /hidden|clip/.test(cs.overflow + cs.overflowX + cs.overflowY) || cs.textOverflow === 'ellipsis' || cs.whiteSpace === 'nowrap' || cs.webkitLineClamp !== 'none';
  const W = document.documentElement.clientWidth;
  for (let pass = 0; pass < 3; pass++) {
    let changed = 0;
    for (const el of document.querySelectorAll('body *')) {
      if (/^(svg|path|img|input|select|textarea|i|hr|br|style)$/i.test(el.tagName) || el.closest('svg')) continue;
      const cs = getComputedStyle(el);
      const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      const over = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
      if (hasText && over && clips(cs)) {
        Object.assign(el.style, { whiteSpace: 'normal', textOverflow: 'clip', overflow: 'visible', height: 'auto', maxHeight: 'none', webkitLineClamp: 'unset', display: cs.display === '-webkit-box' ? 'block' : el.style.display, overflowWrap: 'break-word' });
        changed++;
      } else if (over && hasText === false && /hidden|clip/.test(cs.overflow) && el.scrollHeight > el.clientHeight + 1 && el.querySelector('*') && [...el.querySelectorAll('*')].some((c) => [...c.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))) {
        // a box with a fixed height cutting off the words inside it
        Object.assign(el.style, { height: 'auto', maxHeight: 'none', overflow: 'visible' });
        changed++;
      }
      // wider than the screen: let it wrap
      const r = el.getBoundingClientRect();
      if (r.right > W + 2 && el.parentElement && el.parentElement !== document.body) {
        const ps = getComputedStyle(el.parentElement);
        if (ps.display.includes('flex') && ps.flexWrap === 'nowrap' && ps.flexDirection.startsWith('row')) (el.parentElement.style.flexWrap = 'wrap'), changed++;
        else if (ps.display.includes('grid')) (el.parentElement.style.gridTemplateColumns = 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))'), changed++;
        else if (r.width > W) (el.style.maxWidth = '100%'), (el.style.minWidth = '0'), changed++;
      }
    }
    if (!changed) break;
  }
  return Math.ceil(document.documentElement.scrollHeight);
}

export function sketchPage(inner) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${KIT_STYLE}</style></head><body class="bk">${inner}</body></html>`;
}

function prompt(spec, request, d) {
  const c = config();
  return `Sketch ONE static screen design for a small phone app ${c.bearName.split(' ')[0]} (a teddy-bear companion) will build for ${c.herName}. This is a quick mockup to choose a direction, not the app: plain HTML and CSS only, no scripts.
She asked: "${clip(request, 600)}"
# Spec
${specText(spec)}
# Direction for this sketch
${d.brief}
# House kit (already loaded; use it)
<body class="bk"> is set. Layout: .bk-page (centred column), .bk-header with .bk-eyebrow, .bk-title, .bk-sub (keeps the top-right 64x120 px free), .bk-card (.flat .tint), .bk-stack, .bk-inline, .bk-row, .bk-grid-2, .bk-list > li. Controls: .bk-btn (.primary .brass .forest .quiet .block .small), .bk-icon-btn, .bk-check (aria-pressed="true"), .bk-input in a label.bk-field, .bk-chip (.on), .bk-tabs > button[aria-selected=true]. Show: .bk-stat (<b>12</b><span>label</span>), .bk-empty, .bk-progress > i, .bk-badge, .bk-muted. Colours: var(--bk-linen), --bk-paper, --bk-ink, --bk-ink-2, --bk-brass, --bk-brass-soft, --bk-forest, --bk-forest-soft, --bk-line; serif headings. Inline SVG line icons are fine (stroke 1.6).
Show the main screen with a few realistic sample entries (plain made-up examples, no real people's names), at 412 px wide. Refined and grown-up, never childish, no emoji, no images by URL.
# Make it look finished
- Nothing is ever cut off: every box grows to fit its words. No fixed height or width on anything that holds text, no white-space: nowrap, no text-overflow: ellipsis, no line clamps, no overflow: hidden around text. Rows of chips or buttons wrap (flex-wrap: wrap).
- At 412 px use one column of cards, or two for short things (stats, tiles); never three columns of words.
- Short labels: one to three words on buttons, chips and tabs; entries a few words each.
- 16 px side margins, 12 to 16 px between cards, text 13 px or larger, one accent colour, aligned left edges, clear hierarchy (one big title, then sections).
- Fill the screen top to bottom like a real app would, with no big empty gaps.
Answer exactly like this:
TITLE: two or three words naming the direction
NOTE: one short sentence on what is special about it
<main class="bk-page">...</main> (you may add one <style> block before it)`;
}

export function parseSketch(text, d) {
  const t = String(text || '');
  const title = clip(noEmoji(/^\s*TITLE:\s*(.+)$/im.exec(t)?.[1]?.trim() || d.title), 40);
  const note = clip(noEmoji(/^\s*NOTE:\s*(.+)$/im.exec(t)?.[1]?.trim() || ''), 160);
  const html = sanitizeSketch(t.replace(/^\s*(TITLE|NOTE):.*$/gim, ''));
  return { title, note, html };
}

// Writes the three sketches in parallel and renders each to a picture. `render(html)` returns PNG bytes as
// base64 (harness.renderPage + shrinkImage in real use). Returns { variants: [{ i, key, title, note, html,
// image }], usd, ms }; a variant that failed is left out.
export async function makeSketches({ spec, request, onWait, render, ai = generate }) {
  const started = Date.now();
  let usd = 0;
  const jobs = DIRECTIONS.map(async (d, i) => {
    const r = await ai({ model: models().fast, prompt: prompt(spec, request, d), thinking: 'MEDIUM', maxOutputTokens: 9000, kind: 'sketch', onWait });
    usd += r.usd || 0;
    const sk = parseSketch(r.text, d);
    if (sk.html.length < 80) throw new Error('empty sketch');
    const image = render ? await render(sketchPage(sk.html)) : null;
    return { i: i + 1, key: d.key, ...sk, image };
  });
  const settled = await Promise.allSettled(jobs);
  const failed = settled.filter((x) => x.status === 'rejected').map((x) => clip(x.reason?.message || String(x.reason), 160));
  if (failed.length) log('sketches failed', failed.join(' | '));
  // Numbered as she sees them (1..n), even if one direction failed.
  const variants = settled.filter((x) => x.status === 'fulfilled').map((x, k) => ({ ...x.value, i: k + 1 }));
  return { variants, usd, ms: Date.now() - started, failed };
}

// What she said, as a sketch number: 1-3, "first/second/third", "any"/"just build it" -> 0 (his pick).
export function parseChoice(choice, n = 3) {
  const s = String(choice ?? '').trim().toLowerCase();
  if (/^[1-9]$/.test(s) && +s <= n) return +s;
  // Ordinals first, so "the second one" is 2, not 1.
  const words = { first: 1, second: 2, third: 3, middle: 2, last: n, left: 1, right: n, one: 1, two: 2, three: 3 };
  for (const [w, v] of Object.entries(words)) if (new RegExp(`\\b${w}\\b`).test(s) && v <= n) return v;
  for (const d of DIRECTIONS) if (s.includes(d.key)) return DIRECTIONS.indexOf(d) + 1 <= n ? DIRECTIONS.indexOf(d) + 1 : 0;
  return 0;
}
