// Cards for his everyday helpers (server/handy.js, docs.js, research.js): a message for her to send, an event
// for her calendar, places with directions, a research report, a document he made, and a document she shared.
// Every action is hers to take: the buttons open her own apps with things filled in.
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const web = (u) => {
  try {
    const x = new URL(u);
    return ['http:', 'https:'].includes(x.protocol) ? x.href : '';
  } catch {
    return '';
  }
};
async function copy(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    const was = btn.textContent;
    btn.textContent = 'Copied';
    setTimeout(() => (btn.textContent = was), 1400);
  } catch {}
}
const phone = () => matchMedia('(pointer: coarse)').matches;
import { texToMathML, mathSpans } from './math.js';
// Set by the app from /api/state: maps is on when the computer has a map key.
export const cardOptions = { maps: false };

// ---------- a little Markdown (reports; the same small part the server's documents use) ----------
function inline(s, cite) {
  // Maths first ($x^2$, \(...\)): set aside as MathML so nothing below touches it.
  const maths = [];
  s = mathSpans(s, (tex, display) => (maths.push(texToMathML(tex, display)), `\u0000${maths.length - 1}\u0000`));
  let h = esc(s);
  h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (m, t, u) => `<a href="${esc(web(u.replace(/&amp;/g, '&')))}" target="_blank" rel="noopener noreferrer">${t}</a>`);
  h = h.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*(?!\s)(.+?)\*/g, '$1<em>$2</em>').replace(/`([^`]+)`/g, '<code>$1</code>');
  if (cite) h = h.replace(/\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\]/g, (m, ns) => `<sup class="cite">${ns.split(/\s*,\s*/).map((n) => (cite(+n) ? `<a href="${esc(cite(+n))}" target="_blank" rel="noopener noreferrer">${n}</a>` : n)).join(',')}</sup>`);
  return maths.length ? h.replace(/\u0000(\d+)\u0000/g, (m, i) => maths[+i] ?? '') : h;
}
const mathBlock = (tex) => `<div class="md-math">${texToMathML(tex.trim(), true)}</div>`;
export function mdHtml(md, cite) {
  const out = [];
  let list = null;
  let table = null;
  const close = () => {
    if (list) out.push(`</${list}>`);
    if (table) out.push(`<table>${table.map((r, i) => `<tr>${r.map((c) => `<${i ? 'td' : 'th'}>${inline(c, cite)}</${i ? 'td' : 'th'}>`).join('')}</tr>`).join('')}</table>`);
    list = table = null;
  };
  let code = null; // lines of a ``` block
  let math = null; // lines of a $$ ... $$ (or \[ ... \]) block: { end, lines }
  for (const l of String(md || '').split('\n')) {
    let m;
    if (math) {
      if (math.end.test(l)) {
        math.lines.push(l.replace(math.end, ''));
        out.push(mathBlock(math.lines.join('\n')));
        math = null;
      } else math.lines.push(l);
      continue;
    }
    if (!code && (m = /^\s*(?:\$\$([^$]+)\$\$|\\\[(.+)\\\])\s*$/.exec(l))) {
      close();
      out.push(mathBlock(m[1] ?? m[2]));
      continue;
    }
    if (!code && (m = /^\s*(\$\$|\\\[)(.*)$/.exec(l)) && !/\$\$.*\$\$|\\\].*$/.test(m[2])) {
      close();
      math = { end: m[1] === '$$' ? /\$\$\s*$/ : /\\\]\s*$/, lines: [m[2]] };
      continue;
    }
    if (/^\s*```/.test(l)) {
      if (code) {
        out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
        code = null;
      } else {
        close();
        code = [];
      }
      continue;
    }
    if (code) {
      code.push(l);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(l)) {
      const cells = l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
      if (list) close();
      (table ||= []).push(cells);
      continue;
    }
    if ((m = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(l))) {
      const kind = /\d/.test(m[1]) ? 'ol' : 'ul';
      if (list !== kind) {
        close();
        out.push(`<${kind}>`);
        list = kind;
      }
      out.push(`<li>${inline(m[2], cite)}</li>`);
      continue;
    }
    close();
    if (!l.trim()) continue;
    if ((m = /^(#{1,4})\s+(.*)$/.exec(l))) out.push(`<h${Math.min(5, m[1].length + 2)}>${inline(m[2], cite)}</h${Math.min(5, m[1].length + 2)}>`);
    else if ((m = /^>\s?(.*)$/.exec(l))) out.push(`<blockquote>${inline(m[1], cite)}</blockquote>`);
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) out.push('<hr>');
    else out.push(`<p>${inline(l, cite)}</p>`);
  }
  close();
  if (code) out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`); // still being written
  if (math && math.lines.join('').trim()) out.push(mathBlock(math.lines.join('\n'))); // still being written
  return out.join('');
}

// ---------- the cards ----------
function messageCard(el, item) {
  const c = item.card || {};
  el.innerHTML = `
    <div class="cd-head"><span class="cd-kicker">${c.to ? `Message to ${esc(c.to)}` : 'Message to send'}</span><button class="cd-mini" data-edit type="button">Edit</button></div>
    ${c.subject ? `<div class="cd-sub">${esc(c.subject)}</div>` : ''}
    <div class="cd-msg" spellcheck="true">${esc(c.text)}</div>
    <div class="cd-actions"></div>
    <div class="cd-hint">Opens your app with it filled in; you choose who and tap send.</div>`;
  const box = el.querySelector('.cd-msg');
  const text = () => box.innerText.trim();
  el.querySelector('[data-edit]').onclick = (e) => {
    const on = box.contentEditable !== 'true';
    box.contentEditable = on ? 'true' : 'false';
    e.currentTarget.textContent = on ? 'Done' : 'Edit';
    if (on) box.focus();
  };
  const open = (url) => () => (location.href = url());
  const acts = [
    ['text', 'Messages', open(() => `sms:?&body=${encodeURIComponent(text())}`)],
    ['whatsapp', 'WhatsApp', () => window.open(`https://wa.me/?text=${encodeURIComponent(text())}`, '_blank', 'noopener')],
    ['email', 'Email', open(() => `mailto:?subject=${encodeURIComponent(c.subject || '')}&body=${encodeURIComponent(text())}`)],
  ];
  // The way he was asked to send it goes first.
  acts.sort((a, b) => (b[0] === c.via) - (a[0] === c.via));
  const row = el.querySelector('.cd-actions');
  for (const [k, label, fn] of acts) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `cd-btn${k === c.via || (c.via === 'any' && k === 'text') ? ' primary' : ''}`;
    b.textContent = label;
    b.onclick = fn;
    row.append(b);
  }
  if (navigator.share) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cd-btn';
    b.textContent = 'Share';
    b.onclick = () => navigator.share({ text: text() }).catch(() => {});
    row.append(b);
  }
  const cp = document.createElement('button');
  cp.type = 'button';
  cp.className = 'cd-btn';
  cp.textContent = 'Copy';
  cp.onclick = () => copy(text(), cp);
  row.append(cp);
}

function eventCard(el, item) {
  const c = item.card || {};
  const ics = item.files?.find((f) => f.name.endsWith('.ics'));
  // He put it straight into her Google Calendar: say so, with Open and Undo (Undo takes it out again).
  if (c.added?.id && !c.added.undone) {
    el.innerHTML = `
    <div class="cd-head"><span class="cd-kicker ce-added"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>In your Google Calendar</span></div>
    <div class="ce-title">${esc(c.title)}</div>
    <div class="ce-when">${esc(c.when)}</div>
    ${c.place ? `<div class="ce-place">${esc(c.place)}</div>` : ''}
    ${c.notes ? `<div class="ce-notes">${esc(c.notes)}</div>` : ''}
    <div class="cd-actions">
      ${web(c.added.link) ? `<a class="cd-btn" href="${esc(web(c.added.link))}" target="_blank" rel="noopener noreferrer">Open</a>` : ''}
      <button type="button" class="cd-btn ce-undo">Undo</button>
    </div>`;
    el.querySelector('.ce-undo').onclick = async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      b.textContent = 'Taking it out…';
      try {
        const r = await fetch('/api/google/calendar/undo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: item.id }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'That did not work');
        item.card = d.card || { ...c, added: { ...c.added, undone: true } };
        eventCard(el, item);
      } catch (err) {
        b.disabled = false;
        b.textContent = 'Undo';
        b.title = err.message;
      }
    };
    return;
  }
  el.innerHTML = `
    <div class="cd-head"><span class="cd-kicker">For your calendar</span></div>
    <div class="ce-title">${esc(c.title)}</div>
    <div class="ce-when">${esc(c.when)}</div>
    ${c.place ? `<div class="ce-place">${esc(c.place)}</div>` : ''}
    ${c.notes ? `<div class="ce-notes">${esc(c.notes)}</div>` : ''}
    <div class="cd-actions">
      ${web(c.google) ? `<a class="cd-btn primary" href="${esc(web(c.google))}" target="_blank" rel="noopener noreferrer">Add to Google Calendar</a>` : ''}
      ${ics ? `<a class="cd-btn" href="${esc(ics.url)}" download="${esc(c.title || 'event')}.ics">Other calendar</a>` : ''}
    </div>`;
}

// A map of them (map.html, Google's map in its own frame) above the list, with the same numbers on its pins as on
// the list. It loads only when the card scrolls into view. Tapping a pin marks the place in the list; tapping a
// place's name shows it on the map.
function placesCard(el, item) {
  const c = item.card || {};
  const stars = (r) => (r ? `<span class="cp-rating">${r.toFixed(1)}<span class="cp-star" aria-hidden="true">★</span></span>` : '');
  const mapped = cardOptions.maps && item.id && (c.places || []).some((p) => Number.isFinite(p.lat));
  el.innerHTML = `
    <div class="cd-head"><span class="cd-kicker">${esc(c.query)}</span></div>
    ${mapped ? `<div class="cp-map" data-map="${esc(item.id)}"><iframe src="/map.html#${encodeURIComponent(item.id)}" loading="lazy" title="Map of the places" referrerpolicy="origin"></iframe></div>` : ''}
    <ol class="cp-list${mapped ? ' numbered' : ''}">${(c.places || [])
      .map(
        (p, n) => `<li class="cp-place" data-n="${n}">
          <div class="cp-name">${mapped ? `<button type="button" class="cp-num" aria-label="Show ${esc(p.name)} on the map">${n + 1}</button>` : ''}<span>${esc(p.name)}</span></div>
          <div class="cp-meta">${[p.type && esc(p.type), p.rating && `${stars(p.rating)}${p.ratings ? ` <span class="cp-n">(${p.ratings.toLocaleString()})</span>` : ''}`, p.price && esc(p.price)].filter(Boolean).join(' · ')}</div>
          ${p.open != null || p.today ? `<div class="cp-hours"><span class="${p.open ? 'cp-open' : 'cp-closed'}">${p.open === true ? 'Open now' : p.open === false ? 'Closed now' : ''}</span>${p.today ? ` ${esc(p.today)}` : ''}</div>` : ''}
          <div class="cp-addr">${esc(p.address)}</div>
          <div class="cd-actions">
            <a class="cd-btn primary" href="${esc(web(p.directions))}" target="_blank" rel="noopener noreferrer">Directions</a>
            ${p.phone ? `<a class="cd-btn" href="tel:${esc(p.phone.replace(/[^\d+]/g, ''))}">Call</a>` : ''}
            ${web(p.website) ? `<a class="cd-btn" href="${esc(web(p.website))}" target="_blank" rel="noopener noreferrer">Website</a>` : ''}
            ${web(p.maps) ? `<a class="cd-btn" href="${esc(web(p.maps))}" target="_blank" rel="noopener noreferrer">Map</a>` : ''}
          </div>
        </li>`,
      )
      .join('')}</ol>`;
}

function reportCard(el, item, { compact }) {
  const c = item.card || {};
  const src = (c.sources || []).filter((s) => web(s.url));
  const cite = (n) => web(c.sources?.[n - 1]?.url);
  const body = String(c.markdown || '').replace(/^#\s+.+\n?/, '');
  // a web errand: what he saw (the last pages), and the page to finish it on
  const shots = (item.files || []).filter((f) => /^shot-\d+\.jpg$/.test(f.name)).slice(-2);
  const link = web(c.link?.url);
  const md = item.files?.find((f) => f.name.endsWith('.md'));
  el.innerHTML = `
    <div class="cd-head"><span class="cd-kicker">${esc(c.kicker || 'Research report')}</span></div>
    <div class="cr-title">${esc(c.title)}</div>
    ${c.summary ? `<p class="cr-sum">${esc(c.summary)}</p>` : ''}
    ${shots.length ? `<div class="cr-shots">${shots.map((f) => `<a href="${esc(f.url)}" target="_blank" rel="noopener"><img src="${esc(f.url)}" alt="What he saw on the page" loading="lazy"></a>`).join('')}</div>` : ''}
    <div class="cr-body${compact ? ' folded' : ''}">${mdHtml(body, cite)}
      ${src.length ? `<h5>Sources</h5><ol class="cr-src">${src.map((s) => `<li><a href="${esc(web(s.url))}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a></li>`).join('')}</ol>` : ''}
    </div>
    <div class="cd-actions">
      ${link ? `<a class="cd-btn primary" href="${esc(link)}" target="_blank" rel="noopener noreferrer">${esc(c.link.label || 'Open the page')}</a>` : ''}
      ${compact ? `<button class="cd-btn${link ? '' : ' primary'}" data-more type="button">${c.kicker ? 'Read it all' : 'Read the report'}</button>` : ''}
      <button class="cd-btn" data-copy type="button">Copy</button>
      ${md ? `<a class="cd-btn" href="${esc(md.url)}" download="${esc((c.title || 'report').replace(/[\\/:*?"<>|]/g, ''))}.md">Download</a>` : ''}
    </div>`;
  const more = el.querySelector('[data-more]');
  if (more)
    more.onclick = () => {
      const b = el.querySelector('.cr-body');
      const folded = b.classList.toggle('folded');
      more.textContent = folded ? (c.kicker ? 'Read it all' : 'Read the report') : 'Show less';
    };
  el.querySelector('[data-copy]').onclick = (e) => copy(`${c.markdown}\n\nSources:\n${src.map((s, i) => `${i + 1}. ${s.title} ${s.url}`).join('\n')}`, e.currentTarget);
}

const FORMAT = { pdf: 'PDF', docx: 'Word', text: 'Text' };
function documentCard(el, item) {
  const c = item.card || {};
  const f = item.files?.[0];
  el.innerHTML = `
    <div class="cdoc">
      <div class="cdoc-icon cdoc-${esc(c.format)}" aria-hidden="true"><span>${esc(FORMAT[c.format] || 'Doc')}</span></div>
      <div class="cdoc-info"><div class="cdoc-title">${esc(c.title)}</div><div class="cdoc-meta">${esc(FORMAT[c.format] || '')} document · ${Number(c.words || 0).toLocaleString()} words</div></div>
    </div>
    ${c.preview ? `<div class="cdoc-preview">${esc(c.preview)}</div>` : ''}
    <div class="cd-actions">
      ${f ? `<a class="cd-btn primary" href="${esc(f.url)}" target="_blank" rel="noopener">Open</a><a class="cd-btn" href="${esc(f.url)}" download="${esc(f.name)}">Download</a>` : ''}
    </div>`;
  if (f && navigator.share && navigator.canShare) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cd-btn';
    b.textContent = 'Share';
    b.onclick = async () => {
      try {
        const blob = await (await fetch(f.url)).blob();
        const file = new File([blob], f.name, { type: f.mime });
        if (navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: c.title });
        else await navigator.share({ title: c.title, url: new URL(f.url, location.href).href });
      } catch {}
    };
    el.querySelector('.cd-actions').append(b);
  }
}

function herDocCard(el, item) {
  const f = item.files?.[0];
  // a recording or a video she shared plays right here
  if ((item.docKind === 'audio' || item.docKind === 'video') && f) {
    const vid = item.docKind === 'video';
    el.innerHTML = `<div class="cdoc her cdoc-av${vid ? ' is-video' : ''}">
      ${vid ? `<video controls playsinline preload="metadata" src="${esc(f.url)}#t=0.1"></video>` : ''}
      <div class="cdoc-av-row">${vid ? '' : `<div class="cdoc-icon cdoc-audio" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></div>`}
      <div class="cdoc-info"><div class="cdoc-title">${esc(item.name || item.title)}</div><div class="cdoc-meta">${vid ? 'Your video' : 'Your recording'}</div></div></div>
      ${vid ? '' : `<audio controls preload="metadata" src="${esc(f.url)}"></audio>`}</div>`;
    return;
  }
  const kind = item.docKind === 'pdf' ? 'pdf' : item.docKind === 'docx' ? 'docx' : item.docKind === 'data' ? 'data' : 'text';
  el.innerHTML = `<a class="cdoc her" ${f ? `href="${esc(f.url)}" target="_blank" rel="noopener"` : ''}>
      <div class="cdoc-icon cdoc-${kind}" aria-hidden="true"><span>${kind === 'data' ? 'Sheet' : FORMAT[kind]}</span></div>
      <div class="cdoc-info"><div class="cdoc-title">${esc(item.name || item.title)}</div><div class="cdoc-meta">You shared this</div></div></a>`;
}

// ---------- an email he wrote into her Gmail drafts (google.js): she checks it and sends it there ----------
function draftCard(el, item) {
  const c = item.card || {};
  const link = /^https:\/\/mail\.google\.com\//.test(c.link || '') ? c.link : 'https://mail.google.com/mail/u/0/#drafts';
  el.innerHTML = `
    <div class="cd-head"><span class="cd-kicker">${c.reply ? 'Reply' : 'Email'} draft · in your Gmail, not sent</span></div>
    <div class="cd-sub"><span class="cd-lbl">To</span> ${esc(c.to)}</div>
    <div class="cd-sub"><span class="cd-lbl">Subject</span> ${esc(c.subject)}</div>
    <div class="cd-msg">${esc(c.text)}</div>
    <div class="cd-actions">
      <a class="cd-btn primary" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Open in Gmail</a>
      <button class="cd-btn" data-copy type="button">Copy</button>
    </div>`;
  el.querySelector('[data-copy]').onclick = (e) => copy(c.text || '', e.currentTarget);
}

// ---------- her Google Drive (drive.js): files he found, or a Doc or Sheet he made ----------
const driveLink = (u) => (/^https:\/\/(docs|drive|sheets)\.google\.com\//.test(u || '') ? u : '');
const GKIND = { 'Google Doc': 'doc', 'Google Sheet': 'sheet', 'Google Slides': 'slides', PDF: 'pdf', Word: 'docx' };
function gfileCard(el, item) {
  const c = item.card || {};
  const link = driveLink(c.link);
  el.innerHTML = `
    <div class="cdoc">
      <div class="cdoc-icon cdoc-g${c.type === 'sheet' ? 'sheet' : 'doc'}" aria-hidden="true"><span>${c.type === 'sheet' ? 'Sheet' : 'Doc'}</span></div>
      <div class="cdoc-info"><div class="cdoc-title">${esc(c.title)}</div><div class="cdoc-meta">New Google ${c.type === 'sheet' ? 'Sheet' : 'Doc'} in your Drive</div></div>
    </div>
    <div class="cd-actions">${link ? `<a class="cd-btn primary" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Open</a>` : ''}</div>`;
}
function gfilesCard(el, item) {
  const c = item.card || {};
  const files = (c.files || []).slice(0, 12);
  el.innerHTML = `
    <div class="cd-head"><span class="cd-kicker">Your Google Drive${c.query ? ` · “${esc(c.query)}”` : ''}</span></div>
    <ul class="gf-list">${files
      .map((f) => {
        const link = driveLink(f.link);
        const k = GKIND[f.type] || 'file';
        const when = f.modified ? new Date(f.modified).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
        return `<li>${link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">` : '<span>'}<i class="gf-k gf-${k}" aria-hidden="true"></i><span class="gf-name">${esc(f.name)}</span><small>${esc(f.type)}${when ? ` · ${esc(when)}` : ''}</small>${link ? '</a>' : '</span>'}</li>`;
      })
      .join('')}</ul>`;
}

// The map frames talk back: a pin she tapped marks that place in the card's list; a map that could not load goes.
// (Only in a page: the tests load this file in Node for mdHtml.)
if (typeof document !== 'undefined') wireMaps();
function wireMaps() {
  addEventListener('message', (e) => {
    if (e.origin !== location.origin || typeof e.data?.type !== 'string' || !e.data.type.startsWith('brumm-map-')) return;
    for (const box of document.querySelectorAll(`.cp-map[data-map="${CSS.escape(String(e.data.id || ''))}"]`)) {
      if (box.querySelector('iframe')?.contentWindow !== e.source) continue;
      const card = box.closest('.card-item') || box.parentElement;
      if (e.data.type === 'brumm-map-failed') {
        box.remove();
        card.querySelector('.cp-list')?.classList.remove('numbered');
        for (const b of card.querySelectorAll('.cp-num')) b.remove();
      } else if (e.data.type === 'brumm-map-pick') {
        for (const li of card.querySelectorAll('.cp-place')) li.classList.toggle('picked', +li.dataset.n === +e.data.n);
      }
    }
  });
  document.addEventListener('click', (e) => {
    const num = e.target.closest?.('.cp-num, .cp-list.numbered .cp-name');
    if (!num) return;
    const li = num.closest('.cp-place');
    const card = li.closest('.card-item') || li.parentElement.parentElement;
    const frame = card.querySelector('.cp-map iframe');
    if (!frame?.contentWindow) return;
    for (const x of card.querySelectorAll('.cp-place')) x.classList.toggle('picked', x === li);
    frame.contentWindow.postMessage({ type: 'brumm-map-focus', n: +li.dataset.n }, location.origin);
  });
}

export const CARDS = { message: messageCard, event: eventCard, places: placesCard, report: reportCard, document: documentCard, doc: herDocCard, draft: draftCard, gfile: gfileCard, gfiles: gfilesCard };
export function renderCard(el, item, opts = {}) {
  const fn = CARDS[item.kind];
  if (!fn) return false;
  el.classList.add('card-item');
  fn(el, item, opts);
  return true;
}
export const isPhone = phone;
