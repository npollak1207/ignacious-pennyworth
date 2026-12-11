// How code, pictures and graphics he shows look in the chat (the conversation card and the whole
// conversation). Code gets light syntax colouring, a copy button and, when he ran it, what it printed;
// a picture opens full size when tapped; an SVG graphic is shown as an image (nothing in it can run); an HTML
// graphic runs in a locked frame with no network, cookies or storage.
import { esc, api, toast } from './ui.js';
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
  } else if (item.kind === 'list') {
    listCard(el, item);
  } else if (item.kind === 'song') {
    songCard(el, item);
  } else if (item.kind === 'video') {
    videoCard(el, item);
  } else if (item.kind === 'youtube') {
    youtubeCard(el, item);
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

// ---------- a list he keeps for her (lists.js): a checklist she can tick, add to and clear ----------
// Every card of a list shows it as it is now: they are found by list id when it changes (listChanged).
const listCards = new Map(); // list id -> Set of card elements
function listCard(el, item) {
  const listId = item.card?.listId;
  el.classList.add('card-item', 'list-card');
  el.dataset.list = listId || '';
  if (!listId) return;
  (listCards.get(listId) || listCards.set(listId, new Set()).get(listId)).add(el);
  el.innerHTML = '<div class="lc-head"><span class="lc-title">…</span></div>';
  api(`/api/lists/${encodeURIComponent(listId)}`)
    .then((l) => drawList(el, l))
    .catch(() => drawList(el, null));
}
function drawList(el, l) {
  if (!l || l.deleted) {
    el.innerHTML = '<div class="lc-head"><span class="lc-title">A list</span></div><p class="lc-gone">This list was deleted.</p>';
    return;
  }
  const left = l.items.filter((i) => !i.done);
  const done = l.items.filter((i) => i.done);
  const row = (i) => `<li class="lc-item${i.done ? ' done' : ''}" data-item="${esc(i.id)}"><button type="button" class="lc-check" role="checkbox" aria-checked="${i.done}" aria-label="${esc(i.text)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button><span class="lc-text">${esc(i.text)}</span><button type="button" class="lc-del" aria-label="Remove ${esc(i.text)}">×</button></li>`;
  el.innerHTML = `
    <div class="lc-head"><span class="lc-title">${esc(l.name)}</span><span class="lc-count">${left.length ? `${left.length} to go` : l.items.length ? 'All done' : 'Empty'}</span><button type="button" class="cd-mini lc-copy">Copy</button></div>
    <ul class="lc-items">${left.map(row).join('')}</ul>
    ${done.length ? `<details class="lc-done"${done.length <= 3 ? ' open' : ''}><summary>${done.length} ticked</summary><ul class="lc-items">${done.map(row).join('')}</ul><button type="button" class="cd-mini lc-clear">Clear ticked</button></details>` : ''}
    <form class="lc-add"><input type="text" maxlength="120" placeholder="Add to ${esc(l.name.toLowerCase())}…" aria-label="Add to ${esc(l.name)}"><button type="submit" aria-label="Add">+</button></form>`;
  const post = (body) =>
    api(`/api/lists/${encodeURIComponent(l.id)}`, body)
      .then(listChanged)
      .catch((e) => toast(e.message || 'That did not work'));
  for (const li of el.querySelectorAll('.lc-item')) {
    const it = l.items.find((x) => x.id === li.dataset.item);
    li.querySelector('.lc-check').onclick = () => {
      li.classList.toggle('done', !it.done);
      post({ item: it.id, done: !it.done });
    };
    li.querySelector('.lc-del').onclick = () => post({ item: it.id, remove: true });
  }
  el.querySelector('.lc-clear')?.addEventListener('click', () => post({ clearDone: true }));
  el.querySelector('.lc-copy').onclick = (e) => copyText(`${l.name}:\n${left.map((i) => `- ${i.text}`).join('\n') || '(nothing left)'}`, e.currentTarget);
  el.querySelector('.lc-add').onsubmit = (e) => {
    e.preventDefault();
    const input = e.currentTarget.querySelector('input');
    const v = input.value.trim();
    if (!v) return;
    input.value = '';
    post({ add: v }).then(() => el.querySelector('.lc-add input')?.focus());
  };
}
export function listChanged(l) {
  if (!l?.id) return;
  for (const el of listCards.get(l.id) || []) {
    if (!el.isConnected) listCards.get(l.id).delete(el);
    else drawList(el, l);
  }
}

// ---------- a song or a video he made (studio.js), a YouTube video he watched (watch.js) ----------
function songCard(el, item) {
  const c = item.card || {};
  const f = item.files?.[0];
  el.classList.add('card-item', 'song-card');
  el.innerHTML = `
    <div class="sc-head"><span class="sc-art" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9 18V5l11-2v13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="6" cy="18" r="3" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="17" cy="16" r="3" fill="none" stroke="currentColor" stroke-width="1.7"/></svg></span>
      <div class="sc-info"><span class="cd-kicker">A song for you</span><span class="sc-title">${esc(c.title || item.title)}</span>${c.music ? `<span class="sc-style">${esc(c.music)}</span>` : ''}</div></div>
    ${f ? `<audio controls preload="metadata" src="${esc(f.url)}"></audio>` : ''}
    ${c.lyrics ? `<details class="sc-lyrics"><summary>Lyrics</summary><pre>${esc(c.lyrics)}</pre></details>` : ''}
    ${f ? `<div class="cd-actions"><a class="cd-btn" href="${esc(f.url)}" download="${esc((c.title || 'song').replace(/[^\w ]+/g, ''))}.${f.name.split('.').pop()}">Save</a></div>` : ''}`;
}
function videoCard(el, item) {
  const c = item.card || {};
  const f = item.files?.[0];
  el.classList.add('card-item', 'video-card', c.shape === 'wide' ? 'wide' : 'tall');
  el.innerHTML = `
    ${f ? `<video controls playsinline preload="metadata" src="${esc(f.url)}#t=0.1"></video>` : ''}
    <div class="vc-foot"><span class="vc-title">${esc(c.title || item.title)}</span>${f ? `<a class="cd-mini" href="${esc(f.url)}" download="${esc((c.title || 'video').replace(/[^\w ]+/g, '').slice(0, 40) || 'video')}.mp4">Save</a>` : ''}</div>`;
}
function youtubeCard(el, item) {
  const c = item.card || {};
  const thumb = item.files?.find((f) => f.name === 'thumb.jpg');
  const url = webUrl(c.url);
  el.classList.add('card-item', 'yt-card');
  el.innerHTML = `<a class="yt-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">
      <span class="yt-thumb">${thumb ? `<img src="${esc(thumb.url)}" alt="">` : ''}<span class="yt-play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg></span></span>
      <span class="yt-info"><span class="yt-title">${esc(c.title || 'A YouTube video')}</span>${c.channel ? `<span class="yt-channel">${esc(c.channel)}</span>` : ''}<span class="yt-open">Watch on YouTube</span></span></a>`;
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
