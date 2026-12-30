// The bear's room: a sash window with the real time of day and weather in it, an oak floor, a brass coat hook
// for his wardrobe, a floating shelf that fills up as he learns (each skill sits there as an object he drew
// himself in server/designer.js), small seasonal touches on the windowsill, and keepsakes that arrive as
// the two of them reach milestones.
import { $, esc, api, openSheet, closeSheet, toast, onlyOnce } from './ui.js';
import { sanitizeSvg } from './svgsafe.js';
import { icon, guessIcon } from './icons.js';
import { DecorUI } from './decor-ui.js';
import { LOOKS, addLooks } from './world/room/looks.js';
import { startOpening, openProgramme } from './opening.js';

const SHADOW = '<ellipse cx="60" cy="112" rx="30" ry="4.5" fill="#3b2614" opacity=".14"/>';
const DECOR = {
  plant: `${SHADOW}
    <path d="M60 78 C58 60 55 44 50 30 M60 78 C62 58 68 44 78 34 M60 78 C56 64 46 56 36 52" fill="none" stroke="#5f6f55" stroke-width="1.6" stroke-linecap="round"/>
    <g fill="#7d927a"><ellipse cx="49" cy="28" rx="4" ry="10" transform="rotate(-18 49 28)"/><ellipse cx="80" cy="32" rx="4" ry="10" transform="rotate(32 80 32)"/><ellipse cx="34" cy="50" rx="4" ry="10" transform="rotate(-62 34 50)"/></g>
    <g fill="#93a68e"><ellipse cx="55" cy="46" rx="3.6" ry="9" transform="rotate(-32 55 46)"/><ellipse cx="68" cy="48" rx="3.6" ry="9" transform="rotate(38 68 48)"/><ellipse cx="45" cy="60" rx="3.4" ry="8.5" transform="rotate(-70 45 60)"/><ellipse cx="73" cy="62" rx="3.4" ry="8.5" transform="rotate(64 73 62)"/></g>
    <g fill="#68805f"><ellipse cx="52" cy="38" rx="3.2" ry="8" transform="rotate(14 52 38)"/><ellipse cx="72" cy="42" rx="3.2" ry="8" transform="rotate(-12 72 42)"/></g>
    <path d="M43 80 H77 L73 108 C72.6 111 47.4 111 47 108 Z" fill="#b8805f"/>
    <path d="M43 80 H77 L76 86 H44 Z" fill="#9f6a4c" opacity=".55"/>
    <rect x="40.5" y="75" width="39" height="7" rx="1.5" fill="#c79173"/>
    <path d="M49 90 C48.4 96 48.8 101 50 106" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".22" fill="none"/>`,
  honey: `${SHADOW}
    <path d="M36 52 C36 47 84 47 84 52 L86 100 C86 108 80 112 60 112 C40 112 34 108 34 100 Z" fill="#e9e2d6" opacity=".55"/>
    <path d="M37 62 L83 62 L85 100 C85 107 79.5 110.5 60 110.5 C40.5 110.5 35 107 35 100 Z" fill="#c38b3a"/>
    <path d="M37 62 L83 62 L83.4 70 C70 73 50 73 36.6 70 Z" fill="#d7a256" opacity=".8"/>
    <path d="M36 52 C36 47 84 47 84 52 L86 100 C86 108 80 112 60 112 C40 112 34 108 34 100 Z" fill="none" stroke="#b9ab96" stroke-width="1.4" opacity=".8"/>
    <path d="M40 58 C39 72 39.5 88 41.5 100" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".45" fill="none"/>
    <path d="M30 46 C38 34 82 34 90 46 L88 52 C76 47 44 47 32 52 Z" fill="#e6dccb"/>
    <path d="M32 52 C44 47 76 47 88 52" fill="none" stroke="#8a6a45" stroke-width="1.6"/>
    <path d="M80 50 C84 54 86 60 84 64" fill="none" stroke="#8a6a45" stroke-width="1.4" stroke-linecap="round"/>
    <rect x="46" y="78" width="28" height="18" rx="1.5" fill="#e3d3b4"/>
    <path d="M51 84 H69 M53 89 H67" stroke="#8a7457" stroke-width="1.2" stroke-linecap="round"/>`,
  crate: `${SHADOW}
    <rect x="27" y="60" width="66" height="50" rx="2" fill="#c7a47b"/>
    <path d="M27 77 H93 M27 94 H93" stroke="#a8845b" stroke-width="2"/>
    <path d="M34 64 L86 106" stroke="#b38f66" stroke-width="5" stroke-linecap="round" opacity=".7"/>
    <path d="M24 60 C40 52 80 52 96 60 L94 66 C80 60 40 60 26 66 Z" fill="#e7dcc8"/>
    <rect x="27" y="60" width="66" height="50" rx="2" fill="none" stroke="#9c7850" stroke-width="1.6"/>`,
  frame: `${SHADOW}
    <rect x="31" y="38" width="58" height="72" rx="2" fill="#b89767"/>
    <rect x="31" y="38" width="58" height="72" rx="2" fill="none" stroke="#8d6f45" stroke-width="1.4"/>
    <rect x="37" y="44" width="46" height="60" rx="1" fill="#f5efe4"/>
    <rect x="37" y="44" width="46" height="60" rx="1" fill="none" stroke="#000" stroke-opacity=".08" stroke-width="1"/>`,
};

// Little things on the windowsill for the season (viewBox 0 0 60 60, standing on y=60).
const SILL = {
  candle: `<rect x="23" y="54" width="14" height="5" rx="1.5" fill="#a98349"/><rect x="25.5" y="34" width="9" height="21" rx="1" fill="#efe6d4"/><path d="M30 33 C27.5 29 29 25 30 22 C31 25 32.5 29 30 33 Z" fill="#e6b35c"/><circle class="flame-glow" cx="30" cy="28" r="9" fill="#ffd28a" opacity=".22"/>`,
  pine: `<path d="M23 60 L25 45 H35 L37 60 Z" fill="#cdbfa8"/><path d="M30 46 L27 22 M30 46 L35 26 M30 46 L22 32" stroke="#4a6550" stroke-width="1.4" fill="none"/><g fill="#3f5e49"><ellipse cx="27" cy="25" rx="2" ry="6"/><ellipse cx="35" cy="28" rx="2" ry="6" transform="rotate(20 35 28)"/><ellipse cx="23" cy="33" rx="2" ry="6" transform="rotate(-30 23 33)"/></g><circle cx="33" cy="35" r="2" fill="#9c3f3a"/>`,
  rose: `<path d="M25 60 C24 52 26 46 28 44 H32 C34 46 36 52 35 60 Z" fill="#dfe3df" opacity=".9"/><path d="M30 44 C30 36 31 28 30 20" stroke="#4f6a52" stroke-width="1.3" fill="none"/><ellipse cx="33" cy="32" rx="3" ry="1.6" fill="#5f7a60" transform="rotate(-30 33 32)"/><path d="M26.5 19 C26 14 29 11 30 11 C31.5 11 34.5 14 33.5 19 C32 21.5 28 21.5 26.5 19 Z" fill="#8e3a3a"/><path d="M28 16 C29 14 31 14 32 16" stroke="#6e2a2a" stroke-width="1" fill="none"/>`,
  tulips: `<path d="M22 60 C21 52 24 46 26 45 H34 C36 46 39 52 38 60 Z" fill="#d8cdb9"/><path d="M27 45 C26 36 24 30 22 24 M30 45 V20 M33 45 C34 36 36 30 39 25" stroke="#5f7a60" stroke-width="1.3" fill="none"/><g fill="#d4a19a"><path d="M19 25 C19 19 22 17 22 17 C22 17 25 19 25 25 C24 27 20 27 19 25 Z"/><path d="M36 26 C36 20 39 18 39 18 C39 18 42 20 42 26 C41 28 37 28 36 26 Z"/></g><path d="M27 21 C27 15 30 13 30 13 C30 13 33 15 33 21 C32 23 28 23 27 21 Z" fill="#e7d7c3"/>`,
  daisies: `<path d="M24 60 C23 54 25 48 27 47 H33 C35 48 37 54 36 60 Z" fill="#c9d3d6"/><path d="M28 47 C26 38 24 32 21 27 M30 47 V22 M32 47 C34 40 36 34 39 29" stroke="#5f7a60" stroke-width="1.2" fill="none"/><g fill="#f4efe4"><circle cx="21" cy="26" r="4"/><circle cx="30" cy="21" r="4.5"/><circle cx="39" cy="28" r="4"/></g><g fill="#d7a94e"><circle cx="21" cy="26" r="1.5"/><circle cx="30" cy="21" r="1.7"/><circle cx="39" cy="28" r="1.5"/></g>`,
  pumpkins: `<ellipse cx="22" cy="51" rx="13" ry="9.5" fill="#c4834a"/><path d="M15 51 C15 44 18 42 18 42 M22 42 V60 M29 51 C29 44 26 42 26 42" stroke="#a96a35" stroke-width="1.1" fill="none" opacity=".7"/><path d="M22 42 C22 38 24 36 25 36" stroke="#5f5a3c" stroke-width="2" fill="none" stroke-linecap="round"/><ellipse cx="41" cy="54" rx="9" ry="6.5" fill="#e5d9c2"/><path d="M41 47.5 V60.5 M36 54 C36 50 38 48 38 48 M46 54 C46 50 44 48 44 48" stroke="#c9b997" stroke-width="1" fill="none"/><path d="M41 48 C41 45 42.5 44 43.5 44" stroke="#5f5a3c" stroke-width="1.6" fill="none" stroke-linecap="round"/>`,
  lantern: `<ellipse cx="30" cy="49" rx="15" ry="11" fill="#c4834a"/><path d="M22 49 C22 41 25 39 25 39 M30 38 V60 M38 49 C38 41 35 39 35 39" stroke="#a96a35" stroke-width="1.1" fill="none" opacity=".6"/><path d="M30 38 C30 34 32 32 33 32" stroke="#5f5a3c" stroke-width="2" fill="none" stroke-linecap="round"/><path d="M23.5 45 L27 43 L28 46 Z M36.5 45 L33 43 L32 46 Z M24 51 C27 55 33 55 36 51 C33 53 27 53 24 51 Z" fill="#f1c776"/><circle class="flame-glow" cx="30" cy="49" r="14" fill="#ffc874" opacity=".16"/>`,
};
const SEASON_SILL = {
  holidays: ['pine', 'candle'],
  winter: ['candle'],
  valentines: ['rose'],
  spring: ['tulips'],
  summer: ['daisies'],
  autumn: ['pumpkins'],
  harvest: ['pumpkins', 'candle'],
  halloween: ['lantern'],
};

// Keepsakes that arrive at milestones.
const KEEPSAKE = {
  'one-week': { cls: 'ks-frame', title: 'One week together', svg: `<svg viewBox="0 0 40 50"><rect x="1" y="1" width="38" height="48" rx="1" fill="#b89767" stroke="#8d6f45" stroke-width="1"/><rect x="5" y="5" width="30" height="40" fill="#f3ede2"/><rect x="8" y="9" width="24" height="31" fill="#dfe6e3"/><circle cx="25" cy="16" r="3" fill="#efe3c4"/><path d="M8 32 C13 26 17 27 21 31 C24 28 28 27 32 30 V40 H8 Z" fill="#9fb09a"/><path d="M8 36 C14 33 22 34 32 35 V40 H8 Z" fill="#7f927b"/></svg>` },
  'one-year': { cls: 'ks-portrait', title: 'A year together', svg: `<svg viewBox="0 0 40 50"><rect x="1" y="1" width="38" height="48" rx="2" fill="#c3a16a" stroke="#8d6f45" stroke-width="1.2"/><rect x="4" y="4" width="32" height="42" rx="1" fill="none" stroke="#e5cf9f" stroke-width=".8"/><ellipse cx="20" cy="25" rx="12" ry="16" fill="#2f3a35"/><g fill="#a8743f"><circle cx="14" cy="17" r="3.4"/><circle cx="26" cy="17" r="3.4"/><ellipse cx="20" cy="23" rx="7" ry="6.4"/><path d="M11 40 C11 31 15 29 20 29 C25 29 29 31 29 40 Z"/></g><ellipse cx="20" cy="25" rx="3" ry="2.2" fill="#d9bf96"/><path d="M14 31 C17 33 23 33 26 31 L25 34 C22 35.5 18 35.5 15 34 Z" fill="#3f5e49"/></svg>` },
  'one-month': { cls: 'ks-lamp', title: 'A month together', svg: `<svg viewBox="0 0 40 120" preserveAspectRatio="xMidYMax meet"><defs><radialGradient id="ks-lamp-glow"><stop offset="0" stop-color="#ffd9a0" stop-opacity=".55"/><stop offset="1" stop-color="#ffd9a0" stop-opacity="0"/></radialGradient></defs><circle class="glow" cx="20" cy="30" r="40" fill="url(#ks-lamp-glow)"/><path d="M8 34 L12 12 H28 L32 34 Z" fill="#ece2cf"/><path d="M8 34 L12 12 H28 L32 34 Z" fill="none" stroke="#cdbd9f" stroke-width="1"/><path d="M20 34 V112" stroke="#a17c45" stroke-width="1.8"/><ellipse cx="20" cy="114" rx="9" ry="3" fill="#8d6a3b"/></svg>` },
  'hundred-days': { cls: 'ks-tree', title: 'One hundred days', svg: `<svg viewBox="0 0 60 140" preserveAspectRatio="xMidYMax meet"><path d="M30 112 C30 90 28 70 31 40" stroke="#6b5440" stroke-width="2.2" fill="none"/><g fill="#5f7559"><ellipse cx="22" cy="44" rx="9" ry="13" transform="rotate(-25 22 44)"/><ellipse cx="40" cy="36" rx="9" ry="13" transform="rotate(28 40 36)"/><ellipse cx="30" cy="22" rx="9" ry="13"/><ellipse cx="20" cy="68" rx="8" ry="12" transform="rotate(-40 20 68)"/><ellipse cx="41" cy="62" rx="8" ry="12" transform="rotate(38 41 62)"/></g><g fill="#728a6b"><ellipse cx="34" cy="50" rx="7" ry="11" transform="rotate(20 34 50)"/><ellipse cx="25" cy="32" rx="7" ry="10" transform="rotate(-12 25 32)"/><ellipse cx="38" cy="80" rx="6" ry="9" transform="rotate(30 38 80)"/></g><path d="M16 110 H44 L41 136 H19 Z" fill="#d9d0c1"/><path d="M16 110 H44 L43.4 115 H16.6 Z" fill="#c4b9a7"/></svg>` },
  'fifty-memories': { cls: 'ks-books', title: 'Fifty memories', svg: `<svg viewBox="0 0 60 36" preserveAspectRatio="xMidYMax meet"><rect x="4" y="26" width="52" height="9" rx="1" fill="#3f5e49"/><rect x="8" y="17" width="44" height="9" rx="1" fill="#8c3d38"/><rect x="6" y="8" width="46" height="9" rx="1" fill="#5f6f86"/><path d="M10 30.5 H52 M12 21.5 H48 M10 12.5 H48" stroke="#e3cf9f" stroke-width=".7" opacity=".7"/></svg>` },
};

const WX_LABEL = { clear: 'Clear', partly: 'Partly cloudy', cloudy: 'Overcast', fog: 'Fog', drizzle: 'Drizzle', rain: 'Rain', snow: 'Snow', storm: 'Thunderstorm' };

const svg = (inner) => `<svg viewBox="0 0 120 120" aria-hidden="true">${inner}</svg>`;

export class Room {
  constructor(app) {
    this.app = app;
    this.objects = {};
    this.season = null;
    this.milestones = [];
    this.el = $('#roomShelf');
    this.three = app.world?.room || null;
    this.el.classList.remove('hidden');
    let t;
    addEventListener('resize', () => {
      clearTimeout(t);
      t = setTimeout(() => this.render(), 150);
    });
    $('#btnWardrobe').onclick = () => this.showWardrobe();
    // the flat room's opening-night frame: a tap opens the programme, a long press plays the show again
    let hold;
    $('#keepsakes').addEventListener('pointerdown', (e) => {
      if (!e.target.closest('[data-opening]')) return;
      hold = setTimeout(() => ((hold = null), this.replayOpening()), 600);
    });
    $('#keepsakes').addEventListener('pointerup', (e) => {
      if (!hold || !e.target.closest('[data-opening]')) return;
      clearTimeout(hold);
      hold = null;
      this.openProgramme();
    });
    $('#keepsakes').addEventListener('pointercancel', () => clearTimeout(hold));
    $('#outfitForm').onsubmit = (e) => {
      e.preventDefault();
      this.designOutfit();
    };
    // decorating his room: from the wardrobe, or from Settings
    this.decorUI = new DecorUI(app, this);
    const decorate = (from) => () => {
      closeSheet(from);
      this.decorUI.open();
    };
    if ($('#btnDecorate')) $('#btnDecorate').onclick = decorate('sheetWardrobe');
    if ($('#btnDecorSettings')) $('#btnDecorSettings').onclick = decorate('sheetSettings');
  }

  // How she has decorated his room: the 3D room, and the wall colour of the flat one. Takes the saved choice
  // (also from the `decor` event) or a preview while the sheet is open.
  setDecor(d) {
    const cur = d?.current || d;
    if (!cur || typeof cur !== 'object') return;
    // his own designs come with the room that uses them
    addLooks(d.looks);
    addLooks(cur.looks);
    this.three?.setDecor?.(cur);
    const look = LOOKS.wall[cur.wall];
    const wall = document.querySelector('.wall');
    if (wall && look) wall.style.setProperty('--wall-tint', look.plaster == null ? 'transparent' : look.swatch[0]);
  }

  async loadDecor() {
    try {
      this.setDecor(await api('/api/decor'));
    } catch {}
  }

  async load() {
    try {
      const r = await api('/api/room');
      this.objects = r.objects || {};
      this.season = r.season || null;
      this.milestones = r.milestones || [];
      // (while the show is on it puts the frame there itself)
      if (!this.app.opening?.active) this.openingFrame = r.openingFrame || null;
      this.three?.setOpeningFrame?.(this.openingFrame, { hidden: !!this.app.opening?.active });
    } catch {}
    this.render();
    this.renderSeason();
    this.renderKeepsakes();
    this.loadDecor();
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

  // ---------- the window ----------
  setWeather(w) {
    this.weather = w || null;
    const win = $('#window');
    if (!win) return;
    for (const c of [...win.classList]) if (c.startsWith('w-')) win.classList.remove(c);
    const forced = new URLSearchParams(location.search).get('wx'); // ?wx=snow etc., for screenshots
    const kind = forced || w?.kind;
    if (kind) win.classList.add(`w-${kind}`);
    const cold = (w && (w.units === 'C' ? w.temp <= 0 : w.temp <= 32)) || ['winter', 'holidays'].includes(this.season);
    win.classList.toggle('cold', !!cold);
    const label = w && !forced ? `${Math.round(w.temp)}° · ${WX_LABEL[w.kind] || ''}` : forced ? WX_LABEL[forced] || '' : '';
    $('#wxLabel').textContent = label;
    $('#wxLabel3d').textContent = label;
    this.three?.setWeather?.(kind || null, { temp: w?.temp ?? (cold ? 28 : 50), units: w?.units || 'F', cold: !!cold });
  }

  renderSeason() {
    for (const c of [...this.el.classList]) if (c.startsWith('season-')) this.el.classList.remove(c);
    const season = new URLSearchParams(location.search).get('season') || this.season;
    if (season) this.el.classList.add(`season-${season}`);
    this.three?.setSeason?.(season || null);
    $('#sillItems').innerHTML = (SEASON_SILL[season] || []).map((k) => `<svg viewBox="0 0 60 60" aria-hidden="true">${SILL[k]}</svg>`).join('');
    this.setWeather(this.weather);
  }

  renderKeepsakes() {
    const forced = new URLSearchParams(location.search).get('keepsakes'); // ?keepsakes=all for screenshots
    const have = new Set(forced === 'all' ? Object.keys(KEEPSAKE) : this.milestones.map((m) => m.id));
    if (have.has('one-year')) have.delete('one-week');
    this.three?.setKeepsakes?.([...have].filter((id) => KEEPSAKE[id]));
    $('#keepsakes').innerHTML = [...have]
      .filter((id) => KEEPSAKE[id])
      .map((id) => {
        const k = KEEPSAKE[id];
        const at = this.milestones.find((m) => m.id === id)?.at;
        const when = at ? ` (${new Date(at).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })})` : '';
        return `<span class="ks ${k.cls}" title="${esc(k.title + when)}" role="img" aria-label="${esc(k.title)}">${k.svg}</span>`;
      })
      .join('') + this.photoKeepsake();
  }

  // The opening night's last photo in a small brass frame on his shelf (server/opening.js), or null to take it
  // away. hidden: it has its place but waits for the show to land the photo there (showOpeningFrame).
  setOpeningFrame(f, { hidden = false } = {}) {
    this.openingFrame = f || null;
    this.openingHidden = !!(f && hidden);
    this.three?.setOpeningFrame?.(this.openingFrame, { hidden });
    this.renderKeepsakes();
  }

  showOpeningFrame() {
    this.openingHidden = false;
    this.three?.showOpeningFrame?.();
    this.renderKeepsakes();
  }

  // (the flat room has it on the wall with the other keepsakes)
  photoKeepsake() {
    const f = this.openingFrame;
    if (!f || this.three) return '';
    return `<span class="ks ks-photo${this.openingHidden ? ' ks-wait' : ''}" data-opening title="Opening night" role="img" aria-label="Opening night"><i class="ks-stub"></i><img src="${esc(f.url)}" alt=""></span>`;
  }

  // the programme from opening night (opening.js)
  openProgramme() {
    this.app.bear.setMood('love', 3000);
    openProgramme(this.app, { replay: () => this.replayOpening() });
  }

  replayOpening() {
    if (this.app.opening?.active || !this.openingFrame) return;
    this.app.bear.setMood('excited', 2500);
    setTimeout(() => startOpening(this.app, { replay: true }), 500);
  }

  // ---------- the shelf ----------
  // Oldest first, so the shelf fills left to right as he learns.
  list() {
    return this.app.skills.visible().sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  }

  render() {
    const items = this.list();
    const width = this.el.clientWidth || innerWidth * 0.92;
    const per = Math.max(3, Math.floor(width / 66));
    const rows = items.length > per - 2 && innerHeight > 820 ? 2 : 1;
    const cap = per * rows - 2; // a plant and a honey jar bookend the shelf
    const shown = items.slice(0, Math.max(0, items.length > cap ? cap - 1 : cap));
    const extra = items.length - shown.length;
    const cells = [{ decor: 'plant' }, ...shown.map((s) => ({ s })), extra > 0 ? { more: extra } : { decor: 'honey' }];
    const rowsHtml = [];
    for (let r = 0; r < rows; r++) rowsHtml.push(cells.slice(r * per, (r + 1) * per));
    this.el.innerHTML = rowsHtml
      .map((row) => `<div class="shelf-row">${row.map((c) => this.cell(c)).join('')}</div><div class="plank"></div>`)
      .join('');
    for (const b of this.el.querySelectorAll('.obj[data-id]')) this.wire(b);
    const more = this.el.querySelector('.obj.more');
    if (more) more.onclick = () => this.app.skills.showShelf();
    for (const d of this.el.querySelectorAll('.obj.decor')) d.onclick = () => this.poke(d);
    this.render3d(items);
  }

  // The same shelf in the 3D room: oldest first, as many as fit, the rest in a crate.
  render3d(items = this.list()) {
    if (!this.three?.setShelf) return;
    const cap = innerWidth > innerHeight ? 9 : 7;
    const shown = items.length > cap ? items.slice(0, cap - 1) : items;
    this.three.setShelf(
      shown.map((s) => {
        const ready = s.live || s.pending;
        const drawn = ready && this.objects[s.id]?.svg ? sanitizeSvg(this.objects[s.id].svg, { prefix: `r3-${s.id}-` }).svg : null;
        return { id: s.id, name: s.name, state: s.pending ? 'new' : ready ? 'live' : 'building', icon: s.icon || guessIcon(`${s.name} ${s.description || ''}`), svg: drawn || null };
      }),
      items.length - shown.length,
    );
  }

  // A tap (or long press) on something in the 3D room.
  onPick(hit, { long = false } = {}) {
    if (!long) this.three?.poke?.(hit); // the thing itself wiggles (or the globe spins, the record turns)
    const p = this.app.world?.stage.project(hit.point);
    if (p) this.app.bear.lookAtPoint(p.x, p.y);
    if (hit.type === 'skill') {
      if (long) return this.app.skills.showInfo(hit.id);
      this.app.bear.act('nod');
      setTimeout(() => this.app.skills.tapCard(hit.id), 260);
    } else if (hit.type === 'more') this.app.skills.showShelf();
    else if (hit.type === 'wardrobe') this.showWardrobe();
    else if (hit.type === 'decor' && hit.id === 'clock') {
      this.app.bear.act('nod');
      toast(`It’s ${new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}.`);
    } else if (hit.type === 'decor') this.app.bear.act(Math.random() < 0.5 ? 'giggle' : 'nod');
    else if (hit.type === 'furnishing') {
      this.app.bear.act(Math.random() < 0.5 ? 'giggle' : 'nod');
      if (long) this.decorUI.open('pieces');
    }
    else if (hit.type === 'keepsake' && hit.id === 'opening') {
      if (long) return this.replayOpening();
      this.openProgramme();
    } else if (hit.type === 'keepsake') {
      const k = KEEPSAKE[hit.id];
      const at = this.milestones.find((m) => m.id === hit.id)?.at;
      if (k) toast(at ? `${k.title}, ${new Date(at).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}` : k.title);
      this.app.bear.setMood('love', 3000);
    }
  }

  cell(c) {
    if (c.decor) return `<button class="obj decor" type="button" aria-label="${c.decor === 'plant' ? 'A small olive tree' : 'A jar of honey'}">${svg(DECOR[c.decor])}</button>`;
    if (c.more) return `<button class="obj more" type="button" aria-label="${c.more} more skills">${svg(DECOR.crate)}<span class="obj-ico">+${c.more}</span></button>`;
    const s = c.s;
    const ready = s.live || s.pending;
    const drawn = ready && this.objects[s.id]?.svg ? sanitizeSvg(this.objects[s.id].svg, { prefix: `r-${s.id}-` }).svg : '';
    const art = drawn ? svg(drawn) : ready ? `${svg(DECOR.frame)}<span class="obj-ico">${icon(s.icon || guessIcon(`${s.name} ${s.description}`))}</span>` : svg(DECOR.crate);
    const cls = ['obj', s.pending ? 'new' : '', !ready ? 'building' : ''].join(' ');
    const tag = s.pending ? '<span class="obj-tag">New</span>' : !ready ? `<span class="obj-tag hat">${icon('pencil')}</span>` : '';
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
    plain.onerror = () => {
      const ph = document.createElement('span');
      ph.className = 'o-none';
      ph.innerHTML = icon('hanger');
      plain.replaceWith(ph);
    };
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
    return onlyOnce('outfit', () => this.designNow(idea), [$('#outfitForm button.primary, #sheetWardrobe form .primary')]);
  }

  async designNow(idea) {
    try {
      await api('/api/wardrobe/design', { idea });
      $('#outfitIdea').value = '';
      closeSheet('sheetWardrobe');
      this.app.bear.setMood('focused', 6000);
      this.app.bear.act('think');
      this.app.setStatus(`${this.app.nick} is designing it (about a minute)`, 8000);
    } catch (e) {
      toast(e.message);
    }
  }
}
