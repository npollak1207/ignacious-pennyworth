// How code, pictures and graphics he shows look in the chat (the conversation card and the whole
// conversation). Code gets light syntax colouring, a copy button and, when he ran it, what it printed;
// a picture opens full size when tapped; an SVG graphic is shown as an image (nothing in it can run); an HTML
// graphic runs in a locked frame with no network, cookies or storage.
import { esc, api } from './ui.js';
import { CARDS, renderCard } from './cards.js';

const KEYWORDS = new Set(
  (
    'and as assert async await break case catch class const continue def default del do elif else enum except export extends false final finally fn for from func function go if impl import in interface is lambda let loop match mod module mut new nil none not null or package pass private protected pub public raise return self static struct super switch this throw throws true try type typedef union unless until use val var void where while with yield ' +
    'int float double char bool boolean string str long short unsigned signed auto print println printf puts echo begin end then fi done local select from where insert update delete create table into values order by group having join on limit'
  ).split(' '),
);

// A small highlighter that reads well for most languages: comments, strings, numbers, keywords, calls.
export function highlight(code, language = '') {
  const hashComments = /^(python|py|ruby|rb|perl|pl|bash|sh|shell|zsh|r|julia|tcl|awk|yaml|toml|php)$/i.test(language);
  const sqlComments = /^(sql|sqlite|lua|haskell|hs)$/i.test(language);
  const re = new RegExp(
    [
      '(\\/\\*[\\s\\S]*?\\*\\/)', // block comment
      hashComments ? '(#[^\\n]*)' : sqlComments ? '(--[^\\n]*)' : '(\\/\\/[^\\n]*)', // line comment
      '("""[\\s\\S]*?"""|\'\'\'[\\s\\S]*?\'\'\'|`(?:\\\\[\\s\\S]|[^`\\\\])*`|"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\')', // strings
      '\\b(0x[0-9a-fA-F]+|\\d[\\d_]*(?:\\.\\d+)?(?:e[+-]?\\d+)?)\\b', // numbers
      '\\b([A-Za-z_][\\w]*)\\b(?=\\s*\\()?', // words
    ].join('|'),
    'g',
  );
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(code))) {
    out += esc(code.slice(last, m.index));
    last = re.lastIndex;
    if (m[1] || m[2]) out += `<span class="hl-c">${esc(m[0])}</span>`;
    else if (m[3]) out += `<span class="hl-s">${esc(m[0])}</span>`;
    else if (m[4]) out += `<span class="hl-n">${esc(m[0])}</span>`;
    else if (m[5]) {
      const w = m[5];
      const call = /^\s*\(/.test(code.slice(last));
      out += KEYWORDS.has(w) || KEYWORDS.has(w.toLowerCase()) ? `<span class="hl-k">${esc(w)}</span>` : call ? `<span class="hl-f">${esc(w)}</span>` : esc(w);
    } else out += esc(m[0]);
    if (m[0] === '') re.lastIndex++;
  }
  return out + esc(code.slice(last));
}

const copyText = async (text, btn) => {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  const was = btn.textContent;
  btn.textContent = 'Copied';
  setTimeout(() => (btn.textContent = was), 1400);
};

// Full-size view of a picture (tap anywhere to close).
export function openViewer(url, alt) {
  viewer(url, alt);
}
// Copies a picture to the clipboard as PNG (the one picture type every app can paste). The PNG is made while
// the copy is already under way, so the tap still counts as her action.
export const canCopyPictures = () => !!(navigator.clipboard?.write && window.ClipboardItem);
export async function copyPicture(url) {
  const png = (async () => {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || 1024;
    c.height = img.naturalHeight || 1024;
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('no picture'))), 'image/png'));
  })();
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}
function viewer(url, alt) {
  const v = document.createElement('div');
  v.className = 'media-viewer';
  v.innerHTML = `<img alt="${esc(alt)}" src="${esc(url)}"><div class="mv-bar">${canCopyPictures() ? '<button class="mv-btn mv-copy" type="button">Copy</button>' : ''}<a class="mv-btn" href="${esc(url)}" download>Save</a><button class="mv-btn" type="button">Close</button></div>`;
  const close = () => v.remove();
  v.addEventListener('click', (e) => {
    const copy = e.target.closest('.mv-copy');
    if (copy) {
      copy.textContent = 'Copying…';
      copyPicture(url).then(
        () => (copy.textContent = 'Copied'),
        () => (copy.textContent = 'Could not copy'),
      );
      return;
    }
    if (!e.target.closest('a')) close();
  });
  // Escape and the back gesture close it too (ui.js, layers).
  v.setAttribute('role', 'dialog');
  v.setAttribute('aria-modal', 'true');
  v.setAttribute('aria-label', alt || 'A picture');
  document.body.append(v);
}

// A live graphic only runs while it is on screen: scrolled away (or its card hidden) the frame is emptied, so an
// animation in an old message never keeps the phone busy.
const onScreen =
  'IntersectionObserver' in window
    ? new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            const f = e.target;
            clearTimeout(f._off);
            if (e.isIntersecting) {
              if (f.getAttribute('src') !== f.dataset.src) f.src = f.dataset.src;
            } else f._off = setTimeout(() => f.setAttribute('src', 'about:blank'), 800);
          }
        },
        { rootMargin: '80px' },
      )
    : null;

// A locked frame for an HTML graphic, with a button to see it bigger.
function frame(item) {
  const box = document.createElement('div');
  box.className = 'media-frame';
  box.innerHTML = `<iframe title="${esc(item.title || 'Graphic')}" sandbox="allow-scripts" referrerpolicy="no-referrer" data-src="${esc(item.frame)}" src="${onScreen ? 'about:blank' : esc(item.frame)}"></iframe><button class="media-big" type="button">See it bigger</button>`;
  if (onScreen) onScreen.observe(box.querySelector('iframe'));
  box.querySelector('.media-big').onclick = () => {
    const v = document.createElement('div');
    v.className = 'media-viewer frame';
    v.innerHTML = `<iframe title="${esc(item.title || 'Graphic')}" sandbox="allow-scripts" referrerpolicy="no-referrer" src="${esc(item.frame)}"></iframe><div class="mv-bar"><button class="mv-btn" type="button">Close</button></div>`;
    v.querySelector('.mv-btn').onclick = () => v.remove();
    v.setAttribute('role', 'dialog');
    v.setAttribute('aria-modal', 'true');
    v.setAttribute('aria-label', item.title || 'Graphic');
    document.body.append(v);
  };
  return box;
}

function pictureEl(url, alt, cls = 'media-pic') {
  const img = document.createElement('img');
  img.className = cls;
  img.alt = alt || 'A picture';
  img.loading = 'lazy';
  img.decoding = 'async';
  img.src = url;
  img.addEventListener('click', (e) => {
    e.stopPropagation();
    viewer(url, alt);
  });
  return img;
}

const webUrl = (u) => {
  try {
    const x = new URL(String(u || ''));
    return ['http:', 'https:'].includes(x.protocol) ? x.href : '';
  } catch {
    return '';
  }
};

// The element for one item. `compact` (the card over the room) shows long code folded.
export function renderMedia(item, { compact = false } = {}) {
  const el = document.createElement('div');
  el.className = `media media-${item.kind}`;
  el.dataset.media = item.id;
  el.addEventListener('click', (e) => e.stopPropagation());
  if (item.kind === 'code') {
    const lines = String(item.code || '').split('\n').length;
    // A program whose point is a chart or picture: the result leads and the code folds away.
    const made = (item.files || []).some((f) => /^image\//.test(f.mime));
    const fold = lines > 14 && (compact || made);
    const status = !item.ran ? '' : item.ok ? `<span class="mc-ok">ran</span>` : item.stopped ? `<span class="mc-bad">${esc(item.stopped)}</span>` : item.phase === 'build' ? '<span class="mc-bad">did not compile</span>' : `<span class="mc-bad">error${item.exitCode ? ` (exit ${item.exitCode})` : ''}</span>`;
    el.innerHTML = `
      <div class="mc-head"><span class="mc-lang">${esc(langName(item.language))}</span>${item.title ? `<span class="mc-title">${esc(item.title)}</span>` : ''}${status}<button class="mc-copy" type="button">Copy</button></div>
      <pre class="mc-code${fold ? ' folded' : ''}${fold && made ? ' short' : ''}"><code>${highlight(String(item.code || ''), item.language)}</code></pre>
      ${fold ? `<button class="mc-more" type="button">Show all ${lines} lines</button>` : ''}
      ${item.ran ? `<div class="mc-out-label">${item.phase === 'build' && !item.ok ? 'Compiler' : 'Output'}</div><pre class="mc-out">${esc(item.stdout || '') || (item.stderr ? '' : '<span class="mc-none">(nothing printed)</span>')}${item.stderr ? `<span class="mc-err">${esc(item.stderr)}</span>` : ''}</pre>` : ''}`;
    el.querySelector('.mc-copy').onclick = (e) => copyText(String(item.code || ''), e.currentTarget);
    const more = el.querySelector('.mc-more');
    if (more)
      more.onclick = () => {
        el.querySelector('.mc-code').classList.remove('folded');
        more.remove();
      };
    // What the program made: pictures and SVG charts inline, an HTML page in a locked frame, other files as links.
    for (const f of item.files || []) {
      if (/^image\//.test(f.mime)) el.append(pictureEl(f.url, f.name, 'media-pic small'));
      else el.insertAdjacentHTML('beforeend', `<a class="mc-file" href="${esc(f.url)}" download="${esc(f.name)}">${esc(f.name)}</a>`);
    }
  } else if (item.kind === 'picture' || item.kind === 'photo') {
    const f = item.files?.[0];
    if (f) el.append(pictureEl(f.url, item.kind === 'photo' ? 'A picture you shared' : item.prompt || item.title));
  } else if (item.kind === 'link' && webUrl(item.url)) {
    // A page he found for her: tapping the card opens it in a new tab.
    el.innerHTML = `<a class="ml-card" href="${esc(webUrl(item.url))}" target="_blank" rel="noopener noreferrer"><span class="ml-site">${esc(item.site || '')}</span><span class="ml-title">${esc(item.title || item.url)}</span>${item.description ? `<span class="ml-desc">${esc(item.description)}</span>` : ''}${item.note ? `<span class="ml-note">${esc(item.note)}</span>` : ''}<span class="ml-open">Open</span></a>`;
  } else if (item.kind === 'links') {
    // Where a searched answer came from, and Google's search suggestions (a locked frame: links open in a new tab).
    const chips = (item.sources || []).filter((s) => webUrl(s.url)).map((s) => `<a class="ms-src" href="${esc(webUrl(s.url))}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>`).join('');
    const sug = item.files?.find((f) => f.name === 'suggestions.html');
    // A voice answer has no list of sites, only what was searched (Google's strip below opens the results).
    el.innerHTML = chips ? `<div class="ms-row"><span class="ms-head">Sources</span>${chips}</div>` : `<div class="ms-row"><span class="ms-head">Searched</span>${sug ? '' : `<span class="ms-q">${esc((item.queries || []).join(' · '))}</span>`}</div>`;
    if (sug) el.insertAdjacentHTML('beforeend', `<iframe class="ms-suggest" title="Google search suggestions" src="${esc(sug.url)}" sandbox="allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer" loading="lazy"></iframe>`);
  } else if (CARDS[item.kind]) {
    renderCard(el, item, { compact });
  } else if (item.kind === 'graphic') {
    if (item.title) el.insertAdjacentHTML('beforeend', `<div class="mg-title">${esc(item.title)}</div>`);
    const svg = item.files?.find((f) => f.mime === 'image/svg+xml');
    if (svg) el.append(pictureEl(svg.url, item.title, 'media-svg'));
    else if (item.frame) el.append(frame(item));
  }
  return el;
}

const NAMES = { python: 'Python', javascript: 'JavaScript', typescript: 'TypeScript', ruby: 'Ruby', perl: 'Perl', php: 'PHP', bash: 'Bash', zsh: 'zsh', c: 'C', cpp: 'C++', objc: 'Objective-C', swift: 'Swift', java: 'Java', go: 'Go', rust: 'Rust', kotlin: 'Kotlin', lua: 'Lua', r: 'R', julia: 'Julia', haskell: 'Haskell', sql: 'SQL', tcl: 'Tcl', awk: 'awk', html: 'HTML', css: 'CSS', json: 'JSON' };
const langName = (l) => NAMES[String(l || '').toLowerCase()] || String(l || 'Code');

// Items come with the conversation as ids; each is fetched once.
const cache = new Map();
export function loadMedia(id) {
  if (!cache.has(id)) cache.set(id, api(`/api/media/${encodeURIComponent(id)}`).catch(() => null));
  return cache.get(id);
}
export function remember(item) {
  if (item?.id) cache.set(item.id, Promise.resolve(item));
}

// A placeholder that fills itself in.
export function mediaSlot(id, opts) {
  const slot = document.createElement('div');
  slot.className = 'media media-loading';
  loadMedia(id).then((item) => {
    if (item) slot.replaceWith(renderMedia(item, opts));
    else slot.textContent = '(no longer available)';
  });
  return slot;
}
