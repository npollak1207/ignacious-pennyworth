// "Decorate his room": a sheet with the walls, floor, rug, curtains and up to four pieces of furniture. Every
// choice shows at once in the 3D room behind the sheet (the camera pulls back while it is open); "Keep it"
// saves it for good, closing the sheet any other way puts the room back as it was. Things that have not
// arrived yet show which milestone brings them. The looks he designed himself (when she asked him for
// something) come after the ready-made ones, and the room before the last change can be put back.
import { $, esc, api, openSheet, closeSheet, toast } from './ui.js';
import { icon } from './icons.js';
import { LOOKS, addLooks, isPic, picUrl } from './world/room/looks.js';

const TABS = [
  ['wall', 'Walls'],
  ['floor', 'Floor'],
  ['rug', 'Rug'],
  ['curtains', 'Curtains'],
  ['pieces', 'Furniture'],
];

// line drawings for the furniture (24 x 24, the same hand as icons.js)
const PIECE_ICONS = {
  'side-table': '<path d="M6 13h12M12 13v6M8.5 21l3.5-2 3.5 2"/><path d="M9.5 4h5l1.5 4.5h-8z"/><path d="M12 8.5V13"/>',
  fern: '<path d="M8 15h8l-1 6h-6z"/><path d="M12 15c0-4-1-7-4-10M12 15c0-4 2-7 5-9M12 15c-2-2-5-3-8-2.5M12 15c2-2 5-2.5 8-1.5"/>',
  'cat-bed': '<path d="M3 15c0 3 4 5 9 5s9-2 9-5"/><path d="M3 15c0-1.5 4-3 9-3s9 1.5 9 3"/><path d="M6 15.5c1.5 1 4 1.6 6 1.6s4.5-.6 6-1.6"/><circle cx="19" cy="9.5" r="2"/>',
  armchair: '<path d="M6 11V6.5C6 5 7 4 8.5 4h7C17 4 18 5 18 6.5V11"/><path d="M4 11.5a2 2 0 0 1 4 0V14h8v-2.5a2 2 0 0 1 4 0V17H4z"/><path d="M6 17v3M18 17v3"/>',
  gramophone: '<path d="M4 15h11v5H4z"/><path d="M5 15c0-1 2-1.6 4.5-1.6S14 14 14 15"/><path d="M12 13.5l2-4.5"/><path d="M14 9c2-4 5-6 7-6-.5 3-2 6.5-5 8z"/>',
  globe: '<circle cx="12" cy="9.5" r="5.5"/><path d="M7.5 3.5a8 8 0 0 0 9 12.5"/><path d="M12 17.5V20M8.5 21h7"/><path d="M9.5 7.5c1.5.5 2 1.8 1.4 3M14 6.5c-.5 1.5.5 2.5 1.6 2.6"/>',
  bookcase: '<path d="M4 3h16v18H4zM4 12h16"/><path d="M7 5v5.5M9 5.5v5M11 5v5.5M7 14v5.5M9.5 14.5v5M14 14l2 5.5M16 5v5.5"/>',
  bed: '<path d="M3 19V7M21 19v-6"/><path d="M3 13h18"/><path d="M3 16h18"/><path d="M5.5 10.5c0-1 .8-1.6 2-1.6h2c1.2 0 2 .6 2 1.6v2.5h-6z"/><path d="M12 13v-1.5c0-.8.7-1.5 1.5-1.5H21"/>',
  'floor-cushion': '<ellipse cx="12" cy="14" rx="9" ry="4"/><path d="M3 14c0 1.8 4 3.6 9 3.6s9-1.8 9-3.6"/><circle cx="12" cy="13" r=".8"/>',
  'rocking-chair': '<path d="M8 4v9M16 4v9M8 6h8M8 9h8"/><path d="M6 13h12"/><path d="M8 13l-1 5M16 13l1 5"/><path d="M3 17.5c3 2 15 2 18 0"/>',
  'olive-tree': '<path d="M8 16h8l-1 5H9z"/><path d="M12 16V9M12 12l-3-3M12 11l3-2.5"/><circle cx="8.5" cy="7.5" r="2.5"/><circle cx="15.5" cy="7" r="2.5"/><circle cx="12" cy="5" r="2.5"/>',
  desk: '<path d="M3 9h14M5 9v11M15 9v11M5 12h10"/><path d="M9.5 10.5h2"/><circle cx="19.5" cy="15" r="2"/><path d="M18.5 17l-.5 3M20.5 17l.5 3"/>',
  'toy-chest': '<path d="M4 10h16v9H4z"/><path d="M3.5 10c0-3 3.8-4.5 8.5-4.5s8.5 1.5 8.5 4.5"/><path d="M11 12.5h2v2h-2z"/><path d="M4 15h7M13 15h7"/>',
  easel: '<path d="M12 3v2M8 21l3.2-11M16 21l-3.2-11M12 15v6"/><path d="M6.5 5h11v9h-11z"/><path d="M8.5 12l2.5-3 2 2 1.5-1.5 2 2.5"/>',
};

function svg(inner, cls = '') {
  return `<svg class="${cls}" viewBox="0 0 64 44" aria-hidden="true">${inner}</svg>`;
}

// little paintings of each choice for the cards
// one of his painted pictures inside a swatch
const picture = (v, x = 0, y = 0, w = 64, h = 44, clip = '') => `<image href="${esc(picUrl(v))}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice"${clip ? ` clip-path="url(#${clip})"` : ''}/>`;
let clipN = 0;

function swatch(kind, id) {
  const look = LOOKS[kind][id];
  if (!look) return svg('<rect width="64" height="44" fill="#d9d2c4"/>');
  if (kind === 'pieces') return `<svg class="dc-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PIECE_ICONS[id] || ''}</svg>`;
  const [a, b, pat] = look.swatch;
  if (kind === 'wall') {
    let p = '';
    if (pat === 'stripe') for (let x = 4; x < 64; x += 7) p += `<path d="M${x} 0v28" stroke="${b}" stroke-width="1" opacity=".8"/>`;
    if (isPic(pat)) p = picture(pat, 0, 0, 64, 28);
    if (pat === 'willow')
      for (let x = 8; x < 64; x += 16) p += `<path d="M${x} 0c3 7-3 14 0 22" stroke="#7d8566" fill="none" stroke-width="1"/><path d="M${x + 1} 5l5 3M${x - 1} 11l-5 3M${x + 1} 17l5 3" stroke="#8fa07a" stroke-width="2.2" stroke-linecap="round"/>`;
    return svg(`<rect width="64" height="44" fill="${a}"/>${p}<rect y="28" width="64" height="16" fill="${b}"/><path d="M0 28.5h64" stroke="rgba(0,0,0,.18)"/><rect x="6" y="32" width="22" height="8" fill="none" stroke="rgba(0,0,0,.16)"/><rect x="36" y="32" width="22" height="8" fill="none" stroke="rgba(0,0,0,.16)"/>`);
  }
  if (kind === 'floor') {
    let p = '';
    if (isPic(pat)) return svg(picture(pat));
    if (pat === 'herringbone')
      for (let y = -8; y < 52; y += 8) for (let x = 0; x < 64; x += 16) p += `<path d="M${x} ${y}l8 8M${x + 8} ${y + 8}l8-8" stroke="${b}" stroke-width="1.2"/>`;
    else for (let x = 0; x < 64; x += 11) p += `<path d="M${x} 0v44" stroke="${b}" stroke-width="1"/><path d="M${x + 5} ${(x * 7) % 30 + 6}h6" stroke="${b}" stroke-width=".8"/>`;
    return svg(`<rect width="64" height="44" fill="${a}"/>${p}`);
  }
  if (kind === 'rug') {
    const floor = `<rect width="64" height="44" fill="#c8a982"/>`;
    if (isPic(pat) || pat === 'plain' || pat === 'plain-round') {
      const round = look.shape === 'round';
      const shape = round ? `<ellipse cx="32" cy="22" rx="22" ry="15"/>` : `<rect x="6" y="8" width="52" height="28" rx="1"/>`;
      if (!isPic(pat)) return svg(`${floor}${shape.replace('/>', ` fill="${a}" stroke="${b}" stroke-width="2"/>`)}`);
      const c = `dcclip${++clipN}`;
      return svg(`${floor}<defs><clipPath id="${c}">${shape}</clipPath></defs>${picture(pat, round ? 10 : 6, round ? 7 : 8, round ? 44 : 52, round ? 30 : 28, c)}`);
    }
    if (pat === 'none') return svg(`${floor}<ellipse cx="32" cy="22" rx="22" ry="13" fill="none" stroke="rgba(60,40,20,.35)" stroke-dasharray="3 3"/>`);
    if (pat === 'rings') return svg(`${floor}<ellipse cx="32" cy="22" rx="24" ry="15" fill="${a}"/><ellipse cx="32" cy="22" rx="24" ry="15" fill="none" stroke="${b}" stroke-width="2.4"/><ellipse cx="32" cy="22" rx="15" ry="9" fill="none" stroke="${b}" stroke-width="1.6"/><ellipse cx="32" cy="22" rx="7" ry="4" fill="none" stroke="#b97b5c" stroke-width="1.2"/>`);
    if (pat === 'fleece') return svg(`${floor}<path d="M12 12c4-6 14-5 20-4s14-3 18 2 3 10 2 14 1 9-5 10-12-2-18-1-14 3-17-2-4-14 0-19z" fill="${a}"/><path d="M18 18c3 1 5 0 7 2M34 14c2 2 5 1 7 3M24 28c3 0 4 2 7 1" stroke="${b}" fill="none"/>`);
    if (pat === 'bands') {
      let p = '';
      for (const [x, c] of [[14, b], [20, '#33405a'], [30, '#8a9a7c'], [38, '#33405a'], [46, b]]) p += `<rect x="${x}" y="8" width="3" height="28" fill="${c}"/>`;
      return svg(`${floor}<rect x="6" y="8" width="52" height="28" fill="${a}"/>${p}`);
    }
    return svg(`${floor}<rect x="6" y="8" width="52" height="28" fill="${a}"/><rect x="9" y="11" width="46" height="22" fill="none" stroke="${b}" stroke-width="3"/><path d="M32 14l9 8-9 8-9-8z" fill="${b}"/><path d="M32 18l4.5 4-4.5 4-4.5-4z" fill="#c9a55c"/>`);
  }
  // curtains
  let p = '';
  if (isPic(pat)) p = picture(pat);
  if (pat === 'ticking') for (let x = 8; x < 64; x += 8) p += `<path d="M${x} 0v44" stroke="${b}" stroke-width="1.6"/>`;
  if (pat === 'floral') for (const [x, y] of [[12, 10], [36, 8], [24, 26], [50, 24], [14, 38], [44, 40]]) p += `<circle cx="${x}" cy="${y}" r="3.6" fill="${b}"/><circle cx="${x + 4}" cy="${y + 3}" r="2" fill="#8fa07a"/>`;
  let folds = '';
  for (let x = 6; x < 64; x += 10) folds += `<path d="M${x} 0v44" stroke="rgba(0,0,0,.08)" stroke-width="4"/>`;
  return svg(`<rect width="64" height="44" fill="${a}"/>${p}${folds}`);
}

export class DecorUI {
  constructor(app, room) {
    this.app = app;
    this.room = room;
    this.data = null; // { current, catalog, maxPieces } from the server
    this.draft = null;
    this.tab = 'wall';
    this.saving = false;
    this.el = $('#sheetDecor');
    if (!this.el) return;
    this.el.querySelector('#decorKeep').onclick = () => this.save();
    this.el.querySelector('#decorReset').onclick = () => this.reset();
    // closed any way other than "Keep it": the room goes back to how it was
    new MutationObserver(() => {
      if (this.el.hidden) this.closed();
    }).observe(this.el, { attributes: true, attributeFilter: ['hidden'] });
  }

  async open(tab) {
    if (!this.el) return;
    if (tab) this.tab = tab;
    document.body.classList.add('decorating');
    openSheet('sheetDecor');
    const body = this.el.querySelector('#decorBody');
    if (!this.data) body.innerHTML = '<p class="fine">Opening the paint tins…</p>';
    try {
      this.data = await api('/api/decor');
      addLooks(this.data.looks);
    } catch {
      body.innerHTML = '<p class="fine">The paint tins are stuck. Try again in a moment.</p>';
      return;
    }
    this.draft = clone(this.data.current);
    this.render();
  }

  render() {
    const tabs = this.el.querySelector('#decorTabs');
    tabs.innerHTML = TABS.map(([k, label]) => `<button type="button" role="tab" class="dc-tab ${k === this.tab ? 'on' : ''}" aria-selected="${k === this.tab}" data-tab="${k}">${label}</button>`).join('');
    for (const b of tabs.querySelectorAll('.dc-tab'))
      b.onclick = () => {
        this.tab = b.dataset.tab;
        this.render();
      };
    const body = this.el.querySelector('#decorBody');
    const kind = this.tab;
    const items = this.data.catalog[kind] || [];
    const chosen = (id) => (kind === 'pieces' ? this.draft.pieces.includes(id) : this.draft[kind] === id);
    const dirtyNow = JSON.stringify(this.draft) !== JSON.stringify(this.data.current);
    const before = !dirtyNow && this.data.history?.length;
    body.innerHTML =
      (before ? `<p class="fine dc-note">Changed your mind? <button type="button" class="linkish" id="decorUndo">Go back to the room before</button></p>` : '') +
      (kind === 'pieces' ? `<p class="fine dc-note">Up to ${this.data.maxPieces || 4} pieces. He gets up and uses them now and then. Ask him for any of them in another colour.</p>` : '') +
      (kind !== 'pieces' && !this.data.history?.length && !(items || []).some((x) => x.custom) ? `<p class="fine dc-note">Or ask him for anything else, a whole new look included: he designs it himself.</p>` : '') +
      `<div class="dc-grid ${kind === 'pieces' ? 'pieces' : ''}">` +
      items
        .map((it) => {
          const lock = it.locked ? `<span class="dc-lock">${icon('lock')}Arrives with ${esc(lower(it.unlock?.label || 'a milestone'))}</span>` : it.custom ? '<span class="dc-lock">His design</span>' : '';
          return `<button type="button" class="dc-opt ${chosen(it.id) ? 'on' : ''} ${it.locked ? 'locked' : ''}" data-id="${esc(it.id)}" aria-pressed="${chosen(it.id)}" ${it.locked ? 'aria-disabled="true"' : ''}>
            <span class="dc-sw">${swatch(kind, it.id)}${chosen(it.id) ? `<i class="dc-tick">${icon('check')}</i>` : ''}</span>
            <b>${esc(it.label)}</b>${lock}</button>`;
        })
        .join('') +
      '</div>';
    for (const b of body.querySelectorAll('.dc-opt')) b.onclick = () => this.choose(kind, b.dataset.id);
    const undo = body.querySelector('#decorUndo');
    if (undo) undo.onclick = () => this.undo();
    const dirty = JSON.stringify(this.draft) !== JSON.stringify(this.data.current);
    this.el.querySelector('#decorKeep').disabled = !dirty || this.saving;
    this.el.querySelector('#decorReset').disabled = !dirty;
  }

  choose(kind, id) {
    const it = (this.data.catalog[kind] || []).find((x) => x.id === id);
    if (!it) return;
    if (it.locked) {
      toast(`${it.label} arrives with ${lower(it.unlock?.label || 'a milestone')}.`);
      return;
    }
    if (kind === 'pieces') {
      const p = this.draft.pieces;
      const i = p.indexOf(id);
      if (i >= 0) p.splice(i, 1);
      else {
        p.push(id);
        // one more than there is room for takes the place of the one chosen first
        while (p.length > (this.data.maxPieces || 4)) p.shift();
      }
    } else this.draft[kind] = id;
    this.preview(this.draft);
    this.render();
  }

  preview(d) {
    this.room.setDecor?.(d, { preview: true });
  }

  reset() {
    this.draft = clone(this.data.current);
    this.preview(this.draft);
    this.render();
  }

  async save() {
    if (this.saving) return;
    this.saving = true;
    try {
      const r = await api('/api/decor', this.draft);
      this.data.current = clone(r.current);
      this.draft = clone(r.current);
      this.room.setDecor?.(r.current);
      this.app.bear.act?.('nod');
      this.app.bear.setMood?.('love', 3000);
      toast('His room is just how you made it.');
      this.saving = false;
      closeSheet('sheetDecor');
    } catch (e) {
      this.saving = false;
      toast(e.message);
      this.render();
    }
  }

  async undo() {
    if (this.saving) return;
    this.saving = true;
    try {
      const r = await api('/api/decor/undo', {});
      this.data = await api('/api/decor');
      addLooks(this.data.looks);
      this.draft = clone(this.data.current);
      this.room.setDecor?.(r.current);
      toast('His room is back to how it was.');
    } catch (e) {
      toast(e.message);
    }
    this.saving = false;
    this.render();
  }

  closed() {
    document.body.classList.remove('decorating');
    // not kept: back to the room as it was
    if (this.data && this.draft && JSON.stringify(this.draft) !== JSON.stringify(this.data.current)) {
      this.draft = clone(this.data.current);
      this.preview(this.data.current);
    }
  }
}

function clone(d) {
  return { ...d, pieces: [...(d.pieces || [])] };
}

function lower(s) {
  return s ? s.charAt(0).toLowerCase() + s.slice(1) : s;
}
