// The bear's room: a window that follows the time of day, a floor and rug, a coat hook for his wardrobe,
// and a shelf that fills up as he learns. Each skill sits there as a little object he drew himself
// (server/designer.js); until it's drawn, it shows as a framed picture of its emoji.
import { $, esc, api, openSheet, closeSheet, toast } from './ui.js';
import { sanitizeSvg } from './svgsafe.js';

const SHADOW = '<ellipse cx="60" cy="112" rx="32" ry="5" fill="#7a4a22" opacity=".18"/>';
const DECOR = {
  plant: `${SHADOW}
    <path d="M60 76 C57 56 48 42 33 36 C37 54 45 67 60 76 Z" fill="#7fae8a"/>
    <path d="M60 76 C63 54 73 40 89 33 C85 52 77 66 60 76 Z" fill="#8fc19a"/>
    <path d="M60 76 C55 52 57 32 62 18 C69 36 67 58 60 76 Z" fill="#6c9b78"/>
    <path d="M60 76 C47 68 35 66 24 71 C37 79 50 80 60 76 Z" fill="#94c3a0"/>
    <path d="M60 76 C73 68 86 66 97 72 C85 80 71 80 60 76 Z" fill="#7fae8a"/>
    <path d="M60 74 C58 56 52 46 40 40 M60 74 C63 56 70 46 82 39 M60 74 C59 52 60 36 62 24" stroke="#5f8f6c" stroke-width="1.6" fill="none" opacity=".55" stroke-linecap="round"/>
    <path d="M41 80 L79 80 L74 108 C73 112 47 112 46 108 Z" fill="#d98b62"/>
    <path d="M41 80 L79 80 L77.5 88 L42.5 88 Z" fill="#c4744d" opacity=".55"/>
    <rect x="37" y="73" width="46" height="10" rx="4" fill="#e59a70"/>
    <path d="M46 92 C45 99 46 104 48 108" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".28" fill="none"/>`,
  honey: `${SHADOW}
    <path d="M33 50 C31 44 89 44 87 50 L91 96 C92 108 84 112 60 112 C36 112 28 108 29 96 Z" fill="#f2b544"/>
    <path d="M33 50 C31 44 89 44 87 50 L91 96 C92 108 84 112 60 112 C36 112 28 108 29 96 Z" fill="#e39a1f" opacity=".35" transform="translate(4 0) scale(.93 1)"/>
    <path d="M29 40 C40 28 80 28 91 40 L86 50 C72 45 48 45 34 50 Z" fill="#e98f8f"/>
    <path d="M38 36 L44 46 M52 32 L56 45 M68 32 L66 45 M82 36 L77 46" stroke="#fff" stroke-width="2.4" opacity=".55" stroke-linecap="round"/>
    <path d="M34 49 C48 54 72 54 86 49" stroke="#8a5a2b" stroke-width="2.6" fill="none" stroke-linecap="round"/>
    <rect x="42" y="66" width="36" height="25" rx="7" fill="#fff4dd"/>
    <path d="M60 84 C53 79 50 76 52 72.5 C53.6 70 57 70.5 60 73.5 C63 70.5 66.4 70 68 72.5 C70 76 67 79 60 84 Z" fill="#e7798a"/>
    <path d="M38 60 C36 74 37 88 40 99" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".38" fill="none"/>
    <path d="M47 51 C47 58 51 60 51 54 Z" fill="#e39a1f"/>`,
  crate: `${SHADOW}
    <rect x="25" y="56" width="70" height="56" rx="6" fill="#ddb07a"/>
    <path d="M25 75 H95 M25 94 H95" stroke="#bb8a52" stroke-width="3"/>
    <path d="M31 61 L89 107" stroke="#c99660" stroke-width="6" stroke-linecap="round"/>
    <rect x="25" y="56" width="70" height="56" rx="6" fill="none" stroke="#b07a43" stroke-width="3"/>`,
  frame: `${SHADOW}
    <rect x="28" y="36" width="64" height="74" rx="8" fill="#c99a68"/>
    <rect x="34" y="42" width="52" height="62" rx="5" fill="#fff4e2"/>
    <rect x="34" y="42" width="52" height="62" rx="5" fill="none" stroke="#b07a43" stroke-width="1.6" opacity=".5"/>`,
};

const svg = (inner) => `<svg viewBox="0 0 120 120" aria-hidden="true">${inner}</svg>`;

export class Room {
  constructor(app) {
    this.app = app;
    this.objects = {};
    this.el = $('#roomShelf');
    this.el.classList.remove('hidden');
    let t;
    addEventListener('resize', () => {
      clearTimeout(t);
      t = setTimeout(() => this.render(), 150);
    });
    $('#btnWardrobe').onclick = () => this.showWardrobe();
    $('#outfitForm').onsubmit = (e) => {
      e.preventDefault();
      this.designOutfit();
    };
  }

  async load() {
    try {
      this.objects = (await api('/api/room')).objects || {};
    } catch {}
    this.render();
  }

  setObject(sid, obj) {
    this.objects[sid] = obj;
    this.render();
    const el = this.el.querySelector(`[data-id="${CSS.escape(sid)}"]`);
    if (el) {
      el.classList.add('arrive');
      setTimeout(() => el.classList.remove('arrive'), 1400);
    }
  }

  // Oldest first, so the shelf fills left to right as he learns.
  list() {
    return this.app.skills.visible().sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  }

  render() {
    const items = this.list();
    const width = this.el.clientWidth || innerWidth * 0.92;
    const per = Math.max(3, Math.floor(width / 70));
    const rows = items.length > per - 2 && innerHeight > 820 ? 2 : 1;
    const cap = per * rows - 2; // plant and honey jar bookend the shelf
    const shown = items.slice(0, Math.max(0, items.length > cap ? cap - 1 : cap));
    const extra = items.length - shown.length;
    const cells = [{ decor: 'plant' }, ...shown.map((s) => ({ s })), extra > 0 ? { more: extra } : { decor: 'honey' }];
    const rowsHtml = [];
    for (let r = 0; r < rows; r++) rowsHtml.push(cells.slice(r * per, (r + 1) * per));
    this.el.innerHTML = rowsHtml
      .map((row) => `<div class="shelf-row">${row.map((c) => this.cell(c)).join('')}</div><div class="plank"><i></i><i></i></div>`)
      .join('');
    for (const b of this.el.querySelectorAll('.obj[data-id]')) this.wire(b);
    const more = this.el.querySelector('.obj.more');
    if (more) more.onclick = () => this.app.skills.showShelf();
    for (const d of this.el.querySelectorAll('.obj.decor')) d.onclick = () => this.poke(d);
  }

  cell(c) {
    if (c.decor) return `<button class="obj decor" type="button" aria-label="${c.decor === 'plant' ? 'A little plant' : 'A jar of honey'}">${svg(DECOR[c.decor])}</button>`;
    if (c.more) return `<button class="obj more" type="button" aria-label="${c.more} more skills">${svg(DECOR.crate)}<span class="obj-emoji">+${c.more}</span></button>`;
    const s = c.s;
    const ready = s.live || s.pending;
    const drawn = ready && this.objects[s.id]?.svg ? sanitizeSvg(this.objects[s.id].svg, { prefix: `r-${s.id}-` }).svg : '';
    const art = drawn ? svg(drawn) : `${svg(ready ? DECOR.frame : DECOR.crate)}<span class="obj-emoji ${ready ? '' : 'up'}">${esc(s.emoji || '🧸')}</span>`;
    const cls = ['obj', s.pending ? 'new' : '', !ready ? 'building' : ''].join(' ');
    const tag = s.pending ? '<span class="obj-tag">New!</span>' : !ready ? '<span class="obj-tag hat">⛑️</span>' : '';
    return `<button class="${cls}" type="button" data-id="${esc(s.id)}" aria-label="${esc(s.name)}" title="${esc(s.name)}">${art}${tag}</button>`;
  }

  wire(b) {
    let pressT;
    let long = false;
    b.onpointerdown = () => {
      long = false;
      pressT = setTimeout(() => {
        long = true;
        this.app.skills.showInfo(b.dataset.id);
      }, 550);
    };
    b.onpointerup = b.onpointerleave = () => clearTimeout(pressT);
    b.oncontextmenu = (e) => {
      e.preventDefault();
      this.app.skills.showInfo(b.dataset.id);
    };
    b.onclick = () => {
      if (long) return;
      this.poke(b);
      setTimeout(() => this.app.skills.tapCard(b.dataset.id), 260);
    };
  }

  // A little wiggle, and the bear glances at it.
  poke(el) {
    el.classList.remove('wiggle');
    void el.offsetWidth;
    el.classList.add('wiggle');
    const r = el.getBoundingClientRect();
    this.app.bear.lookAtPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (el.classList.contains('decor')) this.app.bear.act(Math.random() < 0.5 ? 'giggle' : 'nod');
  }

  // ---------- wardrobe ----------
  async showWardrobe() {
    openSheet('sheetWardrobe');
    const grid = $('#wardrobeGrid');
    grid.innerHTML = '<p class="muted">Opening the wardrobe…</p>';
    let w;
    try {
      w = await api('/api/wardrobe');
    } catch {
      grid.innerHTML = '<p class="muted">The wardrobe is stuck. Try again in a moment.</p>';
      return;
    }
    const items = [...w.items].reverse();
    grid.innerHTML =
      `<button class="outfit ${!w.current ? 'on' : ''}" data-id="none"><img src="/api/wardrobe/none.png" alt="" class="o-plain"><b>Just my scarf</b></button>` +
      items.map((x) => `<button class="outfit ${x.id === w.current ? 'on' : ''}" data-id="${esc(x.id)}"><img src="${esc(x.thumb)}" alt="" loading="lazy"><b>${esc(x.name)}</b></button>`).join('');
    const plain = grid.querySelector('.o-plain');
    plain.onerror = () => plain.replaceWith(Object.assign(document.createElement('span'), { className: 'o-none', textContent: '🧸' }));
    for (const b of grid.querySelectorAll('.outfit')) {
      b.onclick = async () => {
        try {
          await api('/api/wardrobe/wear', { id: b.dataset.id });
          for (const x of grid.querySelectorAll('.outfit')) x.classList.toggle('on', x === b);
          this.app.bear.act('spin');
          this.app.bear.setMood('proud', 3000);
        } catch (e) {
          toast(e.message);
        }
      };
    }
  }

  async designOutfit() {
    const idea = $('#outfitIdea').value.trim();
    if (!idea) return $('#outfitIdea').focus();
    try {
      await api('/api/wardrobe/design', { idea });
      $('#outfitIdea').value = '';
      closeSheet('sheetWardrobe');
      this.app.bear.setMood('focused', 6000);
      this.app.bear.act('think');
      this.app.setStatus(`${this.app.nick} is designing it… (about a minute)`, 8000);
    } catch (e) {
      toast(e.message);
    }
  }
}
