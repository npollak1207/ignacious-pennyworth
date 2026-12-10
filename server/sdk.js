// The skill SDK and UI kit. Every skill frame gets:
//   - design tokens and a small component kit (CSS classes prefixed bk-), so every app starts out looking
//     like part of the bear's world: linen and paper, espresso ink, brass, forest green, serif headings;
//   - helpers on window.bear: sound, ui (icons, toast, confirm, ask, confetti), chart, date, random, db.
// SDK_DOC is the same thing explained for the workshop model.
import { ICONS } from '../public/js/icons.js';

export const KIT_CSS = `:root{--bk-linen:#efe8dd;--bk-paper:#fbf8f3;--bk-paper-2:#f4eee5;--bk-ink:#241d18;--bk-ink-2:#5b5047;--bk-ink-3:#6f655b;--bk-brass-ink:#7d5c2c;--bk-line:rgba(36,29,24,.1);--bk-line-2:rgba(36,29,24,.18);--bk-brass:#9f7a43;--bk-brass-2:#c3a16a;--bk-brass-soft:#f1e6d3;--bk-forest:#3d5c4a;--bk-forest-soft:#e2eae3;--bk-oxblood:#8c3d38;--bk-oxblood-soft:#f3e3df;--bk-serif:"Iowan Old Style","Palatino Linotype",Palatino,"Book Antiqua",Georgia,"Noto Serif",serif;--bk-sans:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;--bk-mono:ui-monospace,"SF Mono",Menlo,"Roboto Mono",monospace;--bk-radius:14px;--bk-shadow-1:0 1px 2px rgba(36,29,24,.05),0 6px 18px rgba(36,29,24,.06);--bk-shadow-2:0 2px 8px rgba(36,29,24,.07),0 22px 50px rgba(36,29,24,.14);--bk-ease:cubic-bezier(.2,.8,.2,1);--bk-safe-t:env(safe-area-inset-top,0px);--bk-safe-b:env(safe-area-inset-bottom,0px)}
.bk,.bk *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body.bk{margin:0;min-height:100vh;background:var(--bk-linen);color:var(--bk-ink);font:16px/1.5 var(--bk-sans);-webkit-font-smoothing:antialiased;overflow-x:hidden}
:where(.bk) :where(h1,h2,h3),.bk .bk-serif{font-family:var(--bk-serif);font-weight:600;letter-spacing:-.01em;line-height:1.15;margin:0}
:where(.bk) h1{font-size:30px}:where(.bk) h2{font-size:22px}:where(.bk) h3{font-size:18px}
:where(.bk) p{margin:0}
:where(.bk) :where(button,input,select,textarea){font:inherit;color:inherit}
:where(.bk) button{cursor:pointer;border:0;background:none;padding:0}
.bk svg.bk-i{width:20px;height:20px;flex:none;display:inline-block;vertical-align:middle}
.bk :focus-visible{outline:2px solid var(--bk-brass-2);outline-offset:2px}
.bk-page{max-width:560px;margin:0 auto;padding:calc(18px + var(--bk-safe-t)) 18px calc(32px + var(--bk-safe-b));display:flex;flex-direction:column;gap:16px}
.bk-header{padding-right:64px;min-height:56px;display:flex;flex-direction:column;justify-content:center;gap:4px}
.bk-eyebrow{font:600 12.5px/1 var(--bk-sans);letter-spacing:.12em;text-transform:uppercase;color:var(--bk-brass-ink)}
.bk-title{font:600 30px/1.1 var(--bk-serif);letter-spacing:-.02em;margin:0}
.bk-sub,.bk-muted{color:var(--bk-ink-2)}.bk-small{font-size:14px}.bk-faint{color:var(--bk-ink-3)}
.bk-card{background:var(--bk-paper);border:1px solid var(--bk-line);border-radius:18px;padding:16px;box-shadow:var(--bk-shadow-1)}
.bk-card.flat{box-shadow:none}.bk-card.tint{background:var(--bk-paper-2)}
.bk-row{display:flex;align-items:center;gap:12px;min-height:56px}
.bk-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
.bk-list>li{display:flex;align-items:center;gap:12px;min-height:60px;padding:8px 2px;border-bottom:1px solid var(--bk-line)}
.bk-list>li:last-child{border-bottom:0}
.bk-grow{flex:1;min-width:0}.bk-ellipsis{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bk-stack{display:flex;flex-direction:column;gap:12px}.bk-inline{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.bk-grid-2{display:grid;grid-template-columns:1fr 1fr;gap:12px}.bk-grid-3{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.bk-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:46px;padding:0 18px;border-radius:12px;border:1px solid var(--bk-line-2);background:var(--bk-paper);color:var(--bk-ink);font:600 15px/1 var(--bk-sans);letter-spacing:.01em;transition:transform .12s,background .2s,box-shadow .2s;user-select:none}
.bk-btn:active{transform:scale(.98)}.bk-btn[disabled]{opacity:.45;pointer-events:none}
.bk-btn.primary{background:var(--bk-ink);border-color:var(--bk-ink);color:var(--bk-paper)}
.bk-btn.brass{background:var(--bk-brass);border-color:var(--bk-brass);color:#fff}
.bk-btn.forest{background:var(--bk-forest);border-color:var(--bk-forest);color:#fff}
.bk-btn.quiet{border-color:transparent;background:transparent}
.bk-btn.danger{color:var(--bk-oxblood);border-color:rgba(140,61,56,.35)}
.bk-btn.block{width:100%}.bk-btn.small{min-height:38px;padding:0 12px;font-size:14px}
.bk-icon-btn{width:44px;height:44px;border-radius:50%;display:inline-grid;place-items:center;border:1px solid var(--bk-line-2);background:var(--bk-paper);color:var(--bk-ink);flex:none}
.bk-icon-btn.quiet{border-color:transparent;background:transparent}
.bk-check{width:44px;height:44px;border-radius:50%;display:inline-grid;place-items:center;border:1.5px solid var(--bk-line-2);background:var(--bk-paper);color:transparent;flex:none;transition:all .2s var(--bk-ease)}
.bk-check[aria-pressed=true],.bk-check.on{background:var(--bk-forest);border-color:var(--bk-forest);color:#fff}
.bk-field{display:flex;flex-direction:column;gap:6px;font:600 13px var(--bk-sans);color:var(--bk-ink-2)}
.bk-input,.bk-select,.bk-textarea{width:100%;min-height:46px;padding:10px 14px;border-radius:12px;border:1px solid var(--bk-line-2);background:var(--bk-paper);font:16px/1.4 var(--bk-sans);color:var(--bk-ink);outline:none;transition:border-color .2s,box-shadow .2s}
.bk-textarea{min-height:96px;resize:vertical}
.bk-input:focus,.bk-select:focus,.bk-textarea:focus{border-color:var(--bk-brass);box-shadow:0 0 0 3px rgba(159,122,67,.15)}
.bk-chip{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:0 12px;border-radius:999px;background:var(--bk-paper-2);border:1px solid var(--bk-line);font:600 13px var(--bk-sans);color:var(--bk-ink-2)}
.bk-chip.on{background:var(--bk-ink);color:var(--bk-paper);border-color:var(--bk-ink)}
.bk-tabs{display:flex;gap:4px;padding:4px;border-radius:14px;background:var(--bk-paper-2);border:1px solid var(--bk-line)}
.bk-tabs>button{flex:1;min-height:40px;border-radius:10px;font:600 14px var(--bk-sans);color:var(--bk-ink-2)}
.bk-tabs>button[aria-selected=true],.bk-tabs>button.on{background:var(--bk-paper);color:var(--bk-ink);box-shadow:var(--bk-shadow-1)}
.bk-toggle{position:relative;width:50px;height:30px;flex:none;appearance:none;-webkit-appearance:none;border-radius:999px;background:var(--bk-line-2);transition:background .2s;cursor:pointer;margin:0}
.bk-toggle::after{content:"";position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.2);transition:transform .2s var(--bk-ease)}
.bk-toggle:checked{background:var(--bk-forest)}.bk-toggle:checked::after{transform:translateX(20px)}
.bk-stat{display:flex;flex-direction:column;gap:2px}.bk-stat b{font:600 28px/1 var(--bk-serif)}.bk-stat span{font-size:13px;color:var(--bk-ink-2)}
.bk-empty{text-align:center;padding:36px 18px;display:flex;flex-direction:column;align-items:center;gap:8px;color:var(--bk-ink-2)}
.bk-empty svg.bk-i{width:40px;height:40px;color:var(--bk-brass)}.bk-empty h3{color:var(--bk-ink)}
.bk-divider{height:1px;background:var(--bk-line);border:0;margin:4px 0}
.bk-progress{height:8px;border-radius:999px;background:var(--bk-paper-2);overflow:hidden}.bk-progress>i{display:block;height:100%;background:var(--bk-forest);border-radius:inherit;transition:width .4s var(--bk-ease)}
.bk-badge{display:inline-grid;place-items:center;min-width:22px;height:22px;padding:0 6px;border-radius:999px;background:var(--bk-brass-ink);color:#fff;font:700 12px var(--bk-sans)}
.bk-scrim{position:fixed;inset:0;z-index:1000;background:rgba(28,22,18,.34);display:flex;align-items:flex-end;justify-content:center;animation:bk-fade .2s}
.bk-sheet{width:min(100%,520px);background:var(--bk-paper);border-radius:22px 22px 0 0;padding:20px 18px calc(22px + var(--bk-safe-b));box-shadow:var(--bk-shadow-2);display:flex;flex-direction:column;gap:14px;animation:bk-up .3s var(--bk-ease)}
.bk-sheet .bk-actions{display:flex;gap:10px;justify-content:flex-end}.bk-sheet .bk-actions .bk-btn{flex:1}
.bk-toast{position:fixed;left:50%;bottom:calc(24px + var(--bk-safe-b));transform:translateX(-50%);z-index:1001;background:var(--bk-ink);color:var(--bk-paper);padding:12px 18px;border-radius:14px;font:500 15px var(--bk-sans);box-shadow:var(--bk-shadow-2);max-width:calc(100vw - 40px);animation:bk-toast .25s var(--bk-ease)}
.bk-chart{width:100%;display:block}.bk-chart text{font:11px var(--bk-sans);fill:var(--bk-ink-3)}
.bk-fade-in{animation:bk-fade .35s var(--bk-ease)}.bk-pop{animation:bk-pop .35s var(--bk-ease)}
.bk-confetti{position:fixed;inset:0;pointer-events:none;z-index:1002}
@keyframes bk-fade{from{opacity:0}to{opacity:1}}@keyframes bk-up{from{transform:translateY(16px);opacity:0}to{transform:none;opacity:1}}
@keyframes bk-pop{0%{transform:scale(.92);opacity:.4}60%{transform:scale(1.03)}100%{transform:none;opacity:1}}
@keyframes bk-toast{from{transform:translate(-50%,14px);opacity:0}to{transform:translate(-50%,0);opacity:1}}
@media (prefers-reduced-motion:reduce){.bk *{animation-duration:.01ms!important;transition-duration:.01ms!important}}
@media (min-width:700px){.bk-page{padding-top:calc(28px + var(--bk-safe-t))}}`;

// Line icons for skills (the app's own set): bear.ui.icon('check').
const KIT_ICONS = Object.fromEntries(
  Object.entries(ICONS).filter(([k]) =>
    ['plus', 'minus', 'check', 'close', 'trash', 'pencil', 'star', 'heart', 'calendar', 'clock', 'timer', 'book', 'list', 'leaf', 'cup', 'gift', 'trophy', 'chart', 'camera', 'image', 'bell', 'flame', 'sparkle', 'chevron-right', 'chevron-down', 'arrow-left', 'refresh', 'undo', 'play', 'pause', 'search', 'sun', 'moon', 'cloud', 'music', 'pin', 'home', 'smile', 'paw', 'dice', 'puzzle', 'bulb', 'chat', 'speaker', 'eye', 'lock', 'alert', 'check-circle', 'x-circle', 'mail', 'globe', 'palette', 'dumbbell', 'plane', 'bag', 'gamepad', 'sliders'].includes(k),
  ),
);
KIT_ICONS.search = '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>';
KIT_ICONS.more = '<circle cx="6" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="18" cy="12" r="1.2" fill="currentColor" stroke="none"/>';
KIT_ICONS.flag = '<path d="M5.5 21V4M5.5 4.5h11l-2.5 4 2.5 4h-11"/>';
KIT_ICONS.shuffle = '<path d="M4 7h3.5c2 0 3 1 4.5 3.5S15 17 17 17h3M4 17h3.5c1.3 0 2.2-.5 3-1.3M14 8.3c.8-.8 1.7-1.3 3-1.3h3M17.5 4.5L20 7l-2.5 2.5M17.5 14.5L20 17l-2.5 2.5"/>';
KIT_ICONS.crown = '<path d="M4 17.5h16M5 17.5L3.8 8.5l4.7 3.5L12 6l3.5 6 4.7-3.5-1.2 9"/>';

// Runs inside the frame, after the bridge made `rpc`, `storage` and TEST. Returns the helpers.
// It must not touch `document` until a helper is called (the bridge also runs in tests without a DOM).
export const KIT_JS = String.raw`function __bearKit(rpc, storage, TEST, ICONS) {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  // ---------- random (seeded on the test bench so tests are repeatable) ----------
  let seed = 20241209;
  const mulberry = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const rnd = () => (TEST ? mulberry() : Math.random());
  const random = Object.assign(() => rnd(), {
    int: (a, b) => Math.floor(rnd() * (b - a + 1)) + a,
    pick: (arr) => arr[Math.floor(rnd() * arr.length)],
    shuffle: (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; },
    seed: (n) => { seed = n | 0; },
  });
  // ---------- dates as local YYYY-MM-DD keys ----------
  const pad = (n) => String(n).padStart(2, '0');
  const key = (d) => { d = d instanceof Date ? d : d == null ? new Date() : new Date(d); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const parse = (k) => { const [y, m, d] = String(k).split('-').map(Number); return new Date(y, m - 1, d, 12); };
  const add = (k, n) => { const d = parse(k); d.setDate(d.getDate() + n); return key(d); };
  const diff = (a, b) => Math.round((parse(b) - parse(a)) / 86400000);
  const date = Object.freeze({
    today: () => key(new Date()), key, parse, add, diff,
    week: (k, startMonday = true) => { const d = parse(k || key()); const dow = (d.getDay() + (startMonday ? 6 : 0)) % 7; const first = add(key(d), -dow); return Array.from({ length: 7 }, (_, i) => add(first, i)); },
    label: (k, style) => parse(k).toLocaleDateString(undefined, style === 'short' ? { weekday: 'short' } : style === 'day' ? { day: 'numeric', month: 'short' } : { weekday: 'long', day: 'numeric', month: 'long' }),
    // Days in a row ending today (or yesterday, if today is not done yet).
    streak: (keys, today) => { const s = new Set(keys || []); let d = today || key(); if (!s.has(d)) d = add(d, -1); let n = 0; while (s.has(d)) { n++; d = add(d, -1); } return n; },
    relative: (k) => { const n = diff(key(), k); return n === 0 ? 'today' : n === -1 ? 'yesterday' : n === 1 ? 'tomorrow' : n < 0 ? (-n) + ' days ago' : 'in ' + n + ' days'; },
  });
  // ---------- db: small collections on top of storage ----------
  let chain = Promise.resolve();
  const serial = (fn) => (chain = chain.then(fn, fn));
  const uid = () => Date.now().toString(36) + Math.floor(rnd() * 1e6).toString(36);
  const db = (name) => {
    const k = 'db:' + String(name);
    const all = () => storage.get(k, []).then((v) => (Array.isArray(v) ? v : []));
    const write = (fn) => serial(async () => { const list = await all(); const out = fn(list); await storage.set(k, list); return out; });
    return Object.freeze({
      all,
      get: (id) => all().then((l) => l.find((x) => x.id === id) || null),
      add: (obj) => write((l) => { const item = Object.assign({ id: uid(), createdAt: new Date().toISOString() }, obj); l.push(item); return item; }),
      put: (obj) => write((l) => { const i = l.findIndex((x) => x.id === obj.id); const item = Object.assign({}, i >= 0 ? l[i] : { id: obj.id || uid(), createdAt: new Date().toISOString() }, obj); if (i >= 0) l[i] = item; else l.push(item); return item; }),
      update: (id, patch) => write((l) => { const i = l.findIndex((x) => x.id === id); if (i < 0) return null; l[i] = Object.assign({}, l[i], typeof patch === 'function' ? patch(l[i]) : patch, { updatedAt: new Date().toISOString() }); return l[i]; }),
      remove: (id) => write((l) => { const i = l.findIndex((x) => x.id === id); if (i >= 0) l.splice(i, 1); return i >= 0; }),
      clear: () => serial(() => storage.set(k, [])),
    });
  };
  // ---------- sound: soft synthesized cues (no files) ----------
  let ac = null; let muted = false;
  const tone = (f, t0, dur, type, vol, slide) => {
    const o = ac.createOscillator(); const g = ac.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(f, ac.currentTime + t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, ac.currentTime + t0 + dur);
    g.gain.setValueAtTime(0.0001, ac.currentTime + t0); g.gain.exponentialRampToValueAtTime(vol || 0.12, ac.currentTime + t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + t0 + dur);
    o.connect(g).connect(ac.destination); o.start(ac.currentTime + t0); o.stop(ac.currentTime + t0 + dur + 0.05);
  };
  const noise = (t0, dur, vol, hp) => {
    const len = Math.floor(ac.sampleRate * dur); const buf = ac.createBuffer(1, len, ac.sampleRate); const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const s = ac.createBufferSource(); s.buffer = buf; const f = ac.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp || 1200;
    const g = ac.createGain(); g.gain.value = vol || 0.08; s.connect(f).connect(g).connect(ac.destination); s.start(ac.currentTime + t0);
  };
  const SOUNDS = {
    tap: () => tone(660, 0, 0.06, 'triangle', 0.05),
    pop: () => tone(520, 0, 0.09, 'sine', 0.09, 880),
    place: () => { tone(220, 0, 0.08, 'triangle', 0.1); noise(0, 0.05, 0.04, 2000); },
    capture: () => { tone(330, 0, 0.1, 'triangle', 0.1, 180); noise(0, 0.08, 0.05, 1500); },
    flip: () => noise(0, 0.07, 0.07, 2500),
    deal: () => { noise(0, 0.05, 0.06, 3000); noise(0.07, 0.05, 0.05, 3000); },
    tick: () => tone(1200, 0, 0.03, 'square', 0.025),
    success: () => { tone(523, 0, 0.12, 'sine', 0.1); tone(784, 0.09, 0.2, 'sine', 0.1); },
    fail: () => { tone(300, 0, 0.14, 'triangle', 0.09, 220); tone(220, 0.12, 0.2, 'triangle', 0.08, 180); },
    chime: () => { tone(880, 0, 0.5, 'sine', 0.07); tone(1320, 0.05, 0.45, 'sine', 0.04); },
    win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.1, 0.32, 'sine', 0.09)),
    lose: () => [392, 330, 262].forEach((f, i) => tone(f, i * 0.14, 0.3, 'triangle', 0.08)),
    whoosh: () => noise(0, 0.25, 0.05, 600),
  };
  const sound = Object.freeze({
    names: Object.keys(SOUNDS),
    play: (name) => { if (TEST || muted) return; try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); (SOUNDS[name] || SOUNDS.tap)(); } catch (e) {} },
    mute: (on) => { muted = on !== false; return muted; },
    get muted() { return muted; },
  });
  // ---------- ui ----------
  const icon = (name, size) => '<svg class="bk-i" viewBox="0 0 24 24" width="' + (size || 20) + '" height="' + (size || 20) + '" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || ICONS.sparkle || '') + '</svg>';
  const el = (tag, props, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v; else if (k === 'html') n.innerHTML = v; else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v); else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v); else n.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c)));
    return n;
  };
  const toast = (text, ms) => { const t = el('div', { class: 'bk-toast', role: 'status', text }); document.body.append(t); setTimeout(() => t.remove(), ms || 2200); };
  const sheet = (build) => new Promise((resolve) => {
    const scrim = el('div', { class: 'bk-scrim bk' }); const box = el('div', { class: 'bk-sheet', role: 'dialog', 'aria-modal': 'true' });
    const done = (v) => { scrim.remove(); resolve(v); };
    scrim.addEventListener('click', (e) => { if (e.target === scrim) done(null); });
    build(box, done); scrim.append(box); document.body.append(scrim);
    const f = box.querySelector('input,textarea,button.primary'); if (f) setTimeout(() => f.focus(), 50);
  });
  const confirm = (text, o) => { o = o || {}; return sheet((box, done) => {
    box.append(el('h3', { text: o.title || text }), o.title ? el('p', { class: 'bk-muted', text }) : '', el('div', { class: 'bk-actions' },
      el('button', { class: 'bk-btn', type: 'button', onclick: () => done(false), text: o.cancel || 'Cancel' }),
      el('button', { class: 'bk-btn ' + (o.danger ? 'danger' : 'primary'), type: 'button', onclick: () => done(true), text: o.ok || 'OK' })));
  }).then((v) => v === true); };
  const ask = (label, o) => { o = o || {}; return sheet((box, done) => {
    const inp = el(o.multiline ? 'textarea' : 'input', { class: o.multiline ? 'bk-textarea' : 'bk-input', placeholder: o.placeholder || '', 'aria-label': label });
    inp.value = o.value || '';
    const form = el('form', { class: 'bk-stack', onsubmit: (e) => { e.preventDefault(); done(inp.value.trim() || null); } },
      el('h3', { text: label }), inp, el('div', { class: 'bk-actions' }, el('button', { class: 'bk-btn', type: 'button', onclick: () => done(null), text: 'Cancel' }), el('button', { class: 'bk-btn primary', type: 'submit', text: o.ok || 'Done' })));
    box.append(form);
  }); };
  const confetti = (opts) => {
    if (TEST) return;
    const c = el('canvas', { class: 'bk-confetti' }); document.body.append(c);
    const ctx = c.getContext('2d'); const W = (c.width = innerWidth * 2), H = (c.height = innerHeight * 2);
    const cols = ['#9f7a43', '#c3a16a', '#3d5c4a', '#8c3d38', '#e9dcc6'];
    const P = Array.from({ length: (opts && opts.count) || 70 }, () => ({ x: W / 2 + (Math.random() - 0.5) * W * 0.3, y: H * 0.45, vx: (Math.random() - 0.5) * 22, vy: -Math.random() * 30 - 10, r: Math.random() * 6 + 4, a: Math.random() * 6, c: cols[Math.floor(Math.random() * cols.length)] }));
    let f = 0; const tick = () => { ctx.clearRect(0, 0, W, H); for (const p of P) { p.vy += 1.1; p.x += p.vx; p.y += p.vy; p.a += 0.15; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.fillStyle = p.c; ctx.fillRect(-p.r, -p.r / 2, p.r * 2, p.r); ctx.restore(); } if (++f < 110) requestAnimationFrame(tick); else c.remove(); };
    requestAnimationFrame(tick);
  };
  const ui = Object.freeze({ icon, el, esc, toast, confirm, ask, sheet, confetti });
  // ---------- charts (SVG, in the kit's colours) ----------
  const host = (target) => (typeof target === 'string' ? document.querySelector(target) : target);
  const norm = (data) => (data || []).map((d, i) => (typeof d === 'number' ? { label: String(i + 1), value: d } : { label: String(d.label == null ? '' : d.label), value: +d.value || 0 }));
  const chart = Object.freeze({
    bar: (target, data, o) => { o = o || {}; const d = norm(data); const W = 320, H = o.height || 160, pad = 22; const max = Math.max(1, ...d.map((x) => x.value)); const bw = (W - 8) / Math.max(1, d.length);
      const bars = d.map((x, i) => { const h = ((H - pad - 8) * x.value) / max; return '<rect x="' + (4 + i * bw + bw * 0.18) + '" y="' + (H - pad - h) + '" width="' + bw * 0.64 + '" height="' + Math.max(0, h) + '" rx="4" fill="' + (o.color || 'var(--bk-brass)') + '"/><text x="' + (4 + i * bw + bw / 2) + '" y="' + (H - 6) + '" text-anchor="middle">' + esc(x.label) + '</text>'; }).join('');
      host(target).innerHTML = '<svg class="bk-chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(o.label || 'Bar chart') + '">' + bars + '</svg>'; },
    line: (target, data, o) => { o = o || {}; const d = norm(data); const W = 320, H = o.height || 150, pad = 20; const vals = d.map((x) => x.value); const max = Math.max(...vals, 1), min = Math.min(...vals, 0); const sx = (i) => 8 + (i * (W - 16)) / Math.max(1, d.length - 1); const sy = (v) => H - pad - ((H - pad - 10) * (v - min)) / Math.max(1e-9, max - min);
      const pts = d.map((x, i) => sx(i).toFixed(1) + ',' + sy(x.value).toFixed(1)).join(' ');
      const area = d.length ? 'M' + sx(0) + ',' + (H - pad) + ' L' + pts.split(' ').join(' L') + ' L' + sx(d.length - 1) + ',' + (H - pad) + ' Z' : '';
      host(target).innerHTML = '<svg class="bk-chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(o.label || 'Line chart') + '"><path d="' + area + '" fill="' + (o.color || 'var(--bk-forest)') + '" opacity=".1"/><polyline points="' + pts + '" fill="none" stroke="' + (o.color || 'var(--bk-forest)') + '" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>' + d.map((x, i) => (d.length < 15 ? '<circle cx="' + sx(i) + '" cy="' + sy(x.value) + '" r="3" fill="var(--bk-paper)" stroke="' + (o.color || 'var(--bk-forest)') + '" stroke-width="1.8"/>' : '') + (o.labels !== false && (d.length < 9 || i % Math.ceil(d.length / 7) === 0) ? '<text x="' + sx(i) + '" y="' + (H - 4) + '" text-anchor="middle">' + esc(x.label) + '</text>' : '')).join('') + '</svg>'; },
    ring: (target, fraction, o) => { o = o || {}; const f = Math.max(0, Math.min(1, +fraction || 0)); const r = 42, C = 2 * Math.PI * r;
      host(target).innerHTML = '<svg class="bk-chart" viewBox="0 0 100 100" style="width:' + (o.size || 120) + 'px" role="img" aria-label="' + esc(o.label || Math.round(f * 100) + '%') + '"><circle cx="50" cy="50" r="' + r + '" fill="none" stroke="var(--bk-paper-2)" stroke-width="9"/><circle cx="50" cy="50" r="' + r + '" fill="none" stroke="' + (o.color || 'var(--bk-forest)') + '" stroke-width="9" stroke-linecap="round" stroke-dasharray="' + C * f + ' ' + C + '" transform="rotate(-90 50 50)"/><text x="50" y="56" text-anchor="middle" style="font:600 20px var(--bk-serif);fill:var(--bk-ink)">' + esc(o.text != null ? o.text : Math.round(f * 100) + '%') + '</text></svg>'; },
    heatmap: (target, values, o) => { o = o || {}; const weeks = o.weeks || 12; const end = date.week(date.today())[6]; const start = date.add(end, -(weeks * 7 - 1)); const max = Math.max(1, ...Object.values(values || {}).map(Number));
      let cells = ''; for (let i = 0; i < weeks * 7; i++) { const k = date.add(start, i); const v = +(values || {})[k] || 0; const x = Math.floor(i / 7) * 14, y = (i % 7) * 14; cells += '<rect x="' + x + '" y="' + y + '" width="11" height="11" rx="2.5" fill="' + (v ? (o.color || 'var(--bk-forest)') : 'var(--bk-paper-2)') + '" opacity="' + (v ? 0.35 + 0.65 * (v / max) : 1) + '"><title>' + k + ': ' + v + '</title></rect>'; }
      host(target).innerHTML = '<svg class="bk-chart" viewBox="0 0 ' + weeks * 14 + ' 98" role="img" aria-label="' + esc(o.label || 'Activity by day') + '">' + cells + '</svg>'; },
  });
  return { random, date, db, sound, ui, chart };
}`;

export const KIT_ICON_JSON = JSON.stringify(KIT_ICONS);

// The SDK as the workshop model reads it.
export function sdkDoc({ bearFirst = 'Ignacious' } = {}) {
  return `## window.bear (the only way out of the frame; every call is async unless marked sync)
Storage and data (saved on the server, shared with tools.js as ctx.storage):
  await bear.storage.get(key, fallback) / set(key, value) / remove(key) / all() / update(key, fn, fallback)
  const books = bear.db('books')   // a collection kept in storage key "db:books"
  await books.add({ title }) -> item with id and createdAt; books.all(); books.get(id); books.update(id, patch); books.put(item); books.remove(id); books.clear()
The bear himself:
  bear.say(text, { mood, aloud })   ${bearFirst} pops up with one short line in his speech bubble (under 20 words, his gently British voice, British spelling). Silent text by default.
                                    aloud:true speaks it out loud: ONLY for a key moment (a win, a loss, a big milestone), at most 3 or 4 per visit; spoken lines are rationed per app per day and the rest stay silent text. Never call say from a timer or a loop; vary the lines.
  bear.react(name)                  a mood (happy excited love curious thinking shy sad surprised sleepy proud silly focused) or an action (wave hug nod shake bounce dance spin giggle shrug clap celebrate peek think)
  bear.celebrate()                  confetti in the room and a proud bear
AI on her behalf (costs money, within a budget: only on a clear tap, never in loops or timers):
  await bear.ai.ask(prompt, { system, json })   -> text, or a parsed object when json:true
  await bear.ai.see(imageDataUrl, prompt, { json }) -> what the model sees in a picture
Her phone:
  await bear.photo({ camera: true, max: 1024 })   -> { dataUrl, width, height } or null (she picks or takes a picture)
  bear.haptic(ms or pattern)
  await bear.notify(text)                  ${bearFirst} tells her now (notice or push); at most a few a day
  await bear.schedule.add(when, text, { repeat })  when = her local "YYYY-MM-DDTHH:MM"; repeat none|daily|weekly|yearly -> { id }
  await bear.schedule.list() / bear.schedule.cancel(id)
  await bear.remember(text)                asks her first, then ${bearFirst} keeps it in his long-term memory -> { remembered: true|false }
  await bear.memories.quiz({ count })      gentle quiz questions from what he remembers (needs "permissions": ["memories"])
  await bear.skills.call(skillId, tool, input)  another skill's ability (declare it in "uses") -> { ok, result }
  await bear.tool(name, input)             this skill's own ability -> { ok, result }
Helpers (sync, in the frame):
  bear.sound.play('tap'|'pop'|'place'|'capture'|'flip'|'deal'|'tick'|'success'|'fail'|'chime'|'win'|'lose'|'whoosh'), bear.sound.mute(true)
  bear.ui.icon(name, size) -> SVG markup for a line icon: plus minus check close trash pencil star heart calendar clock timer book list leaf cup gift trophy chart camera image bell flame sparkle chevron-right chevron-down arrow-left refresh undo play pause search sun moon cloud music pin home smile paw dice puzzle bulb chat speaker eye lock alert check-circle x-circle mail globe palette flag shuffle crown more
  bear.ui.toast(text); await bear.ui.confirm(text, { ok, cancel, danger }) -> bool; await bear.ui.ask(label, { placeholder, value, multiline }) -> string|null; bear.ui.confetti(); bear.ui.el(tag, props, ...children); bear.ui.esc(text)
  bear.chart.bar(el, [{label, value}]); bear.chart.line(el, data); bear.chart.ring(el, 0..1, { text }); bear.chart.heatmap(el, { 'YYYY-MM-DD': n }, { weeks })
  bear.date.today() -> local 'YYYY-MM-DD'; key(date); parse(key); add(key, n); diff(a, b); week(key) -> 7 keys Mon..Sun; label(key, 'short'|'day'); relative(key); streak(keys, today)
  bear.random() (seeded on the test bench, so tests are repeatable), bear.random.int(a, b), pick(arr), shuffle(arr)
  bear.image(name) -> data: URL of a picture painted for this skill; bear.user.name; bear.name / bear.nickname (never hard-code his name); bear.test (true on the test bench)
  bear.on('storage', (all) => ...) fires when ${bearFirst} changed saved data while the app is open; re-render from it
  bear.lib.<name>(...)              tested components from his library, when the build prompt lists them (their API is given there); use them, never re-implement them
  bear.close()
## UI kit (already loaded: use it, then add your own CSS for what is special about this app)
Put class="bk" on <body> for the base look (linen background, espresso ink, system sans text, serif headings). Mark each screen or view with data-screen="name" (e.g. <section data-screen="stats">) so ${bearFirst} can learn which screens she uses.
Layout: .bk-page (centred column with safe-area padding), .bk-header (keeps the top-right 64px free for the host's buttons) with .bk-eyebrow, .bk-title, .bk-sub; .bk-card (paper, hairline, soft shadow; .flat, .tint), .bk-stack, .bk-inline, .bk-row, .bk-grid-2, .bk-grid-3, .bk-list > li (60px rows with hairlines), .bk-grow, .bk-divider
Controls: .bk-btn (.primary .brass .forest .quiet .danger .block .small), .bk-icon-btn (44px round), .bk-check (44px round tick; aria-pressed="true" fills it forest green), .bk-input .bk-select .bk-textarea in a <label class="bk-field">, .bk-chip (.on), .bk-tabs > button[aria-selected=true], input.bk-toggle[type=checkbox]
Show: .bk-stat (<b>12</b><span>day streak</span>), .bk-empty (icon, h3, p), .bk-progress > i[style=width:60%], .bk-badge, .bk-muted, .bk-faint, .bk-small, .bk-serif, .bk-fade-in, .bk-pop
Tokens: --bk-linen #efe8dd, --bk-paper #fbf8f3, --bk-paper-2, --bk-ink #241d18, --bk-ink-2, --bk-ink-3, --bk-line, --bk-line-2, --bk-brass #9f7a43 (fills and lines), --bk-brass-ink #7d5c2c (brass-coloured text), --bk-brass-2, --bk-brass-soft, --bk-forest #3d5c4a, --bk-forest-soft, --bk-oxblood #8c3d38, --bk-serif, --bk-sans, --bk-mono, --bk-radius, --bk-shadow-1, --bk-shadow-2, --bk-ease, --bk-safe-t, --bk-safe-b
Example:
<body class="bk"><main class="bk-page">
  <header class="bk-header"><span class="bk-eyebrow">Today</span><h1 class="bk-title">Small rituals</h1></header>
  <section class="bk-card"><ul class="bk-list" id="list"></ul></section>
  <button class="bk-btn primary block" id="add">Add a habit</button>
</main><script>
  const habits = bear.db('habits');
  async function render() { const all = await habits.all(); list.innerHTML = all.length ? all.map(h => '<li>' + bear.ui.esc(h.name) + '</li>').join('') : '<li class="bk-muted">Nothing yet</li>'; }
  add.onclick = async () => { const name = await bear.ui.ask('What would you like to do each day?'); if (name) { await habits.add({ name }); bear.sound.play('pop'); render(); } };
  render();
</script></body>`;
}
