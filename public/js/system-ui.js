// His system, on her screen: the side of him that feels like a real AI.
//   - Steps: while he does something (checks the calendar, searches the web, saves a memory) a small line says so
//     by his name, with a tick when it is done (server/steps.js sends them).
//   - Power-on: opening the app after a while plays a short start-up: the room fades in, his systems report in
//     ("memory: 214 things about you", "energy: mellow"), his signature sound, then his hello.
//   - Upgrades: when his version is newer than the one this screen last saw, an "update installed" moment with
//     what is new, in his words (server/system.js).
//   - The Pennyworth Protocol: a recovered piece shows up as a file; some come back damaged (a glitch).
//   - The System panel (his version chip by his name): how long he has been awake, what he remembers, how he
//     feels, what he is working on, her screens, the Protocol files, what's new, and his system sounds.
import { $, api, esc, openSheet, isOpen, ago } from './ui.js';
import { icon } from './icons.js';

const SEEN_V = 'ig-version-seen';
const BOOTED = 'ig-booted-at';
const SOUNDS = 'ig-sys-sounds';
const BOOT_AFTER = 45 * 60_000; // away this long: opening the app is a start-up

const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function setupSystem(app) {
  const hud = $('#sysHud');
  // His lines sit just under his name card, however tall the chips in it make it.
  const who = document.querySelector('.top .who');
  if (who && 'ResizeObserver' in window)
    new ResizeObserver(() => {
      const r = who.getBoundingClientRect();
      if (r.height) hud.style.top = `${Math.round(r.bottom + 8)}px`;
    }).observe(who);
  const soundsOn = () => localStorage.getItem(SOUNDS) !== 'off';
  const sig = (name) => {
    // (before she has touched the page the browser would not play them anyway)
    if (!soundsOn() || document.hidden || navigator.userActivation?.hasBeenActive === false) return;
    // (no ticks into the microphone during a call)
    if (app.session?.on && (name === 'think' || name === 'done')) return;
    try {
      app.sounds?.sig(name);
    } catch {}
  };
  let status = null;

  // ---------- the lines by his name ----------
  const shown = new Map();
  function line(id, html, { cls = '', hold = 0 } = {}) {
    let el = shown.get(id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'hud-line';
      hud.append(el);
      shown.set(id, el);
      // at most four at a time: the oldest goes
      while (shown.size > 4) drop(shown.keys().next().value, 0);
    }
    el.className = `hud-line ${cls}`;
    el.innerHTML = html;
    clearTimeout(el.timer);
    if (hold) el.timer = setTimeout(() => drop(id), hold);
    requestAnimationFrame(() => el.classList.add('in'));
    return el;
  }
  function drop(id, fade = 400) {
    const el = shown.get(id);
    if (!el) return;
    shown.delete(id);
    el.classList.remove('in');
    setTimeout(() => el.remove(), fade);
  }

  function step(e) {
    if (!e?.id || !e.text) return;
    const text = esc(String(e.text).slice(0, 80));
    if (e.phase === 'start') {
      line(e.id, `<i class="hud-spin"></i><span>${text}…</span>`, { cls: 'busy', hold: 60_000 });
      sig('think');
      app.peek?.say(`${e.text}…`, { quiet: true });
      return;
    }
    const ok = e.ok !== false;
    line(e.id, `${icon(ok ? 'check' : 'alert', 'hud-ic')}<span>${text}</span>${e.detail ? `<b class="hud-d">· ${esc(String(e.detail).slice(0, 40))}</b>` : ''}`, { cls: ok ? 'done' : 'fail', hold: ok ? 2600 : 4000 });
    sig(ok ? 'done' : 'fail');
  }

  function memory(text) {
    const t = String(text || '').trim();
    if (!t) return;
    line(`m${Date.now()}`, `${icon('sparkle', 'hud-ic')}<span><em>Saved to memory</em> ${esc(t.length > 90 ? `${t.slice(0, 88)}…` : t)}</span>`, { cls: 'mem', hold: 5200 });
    sig('save');
  }

  // ---------- full-screen moments: start-up and upgrades ----------
  const veil = $('#sysVeil');
  let skip = null;
  veil.addEventListener('click', () => skip?.());
  async function typeLines(rows, { gap = 210 } = {}) {
    const box = veil.querySelector('.veil-lines');
    box.replaceChildren();
    for (const r of rows) {
      const el = document.createElement('div');
      el.className = `veil-row ${r.cls || ''}`;
      el.innerHTML = r.html;
      box.append(el);
      requestAnimationFrame(() => el.classList.add('in'));
      await sleep(reduce() ? 40 : r.gap ?? gap);
    }
  }
  async function moment(kind, rows, { hold = 1100 } = {}) {
    veil.className = `sys-veil ${kind}`;
    veil.hidden = false;
    let done;
    const over = new Promise((r) => (done = r));
    skip = done;
    await Promise.race([typeLines(rows).then(() => sleep(reduce() ? 300 : hold)), over]);
    skip = null;
    veil.classList.add('out');
    await sleep(450);
    veil.hidden = true;
    veil.className = 'sys-veil';
  }
  const kv = (k, v) => ({ html: `<span class="k">${esc(k)}</span><span class="dots"></span><span class="v">${v}</span>` });
  const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

  // her screens, each kind once (the one he is on first)
  const kinds = (devices = []) => {
    const out = new Map();
    for (const d of [...devices].sort((a, b) => b.here - a.here)) if (!out.has(d.kind)) out.set(d.kind, !!d.here);
    return [...out];
  };
  function bootRows(s) {
    const screens = kinds(s.devices).map(([k]) => esc(k)).join(', ');
    const rows = [
      { html: `<span class="name">${esc(s.name || 'Ignacious')}</span><span class="ver">v${esc(s.version)}</span>`, cls: 'head', gap: 380 },
      kv('memory', s.memories ? `${plural(s.memories, 'thing')} about you` : 'ready'),
      kv('heart', 'warm'),
      kv('energy', esc(s.energy?.word || 'awake')),
    ];
    if (screens) rows.push(kv('screens', screens));
    if (s.protocol?.found) rows.push(kv('protocol', s.protocol.got ? `${s.protocol.got} of ${s.protocol.of} recovered` : 'sealed'));
    rows.push({ html: '<span class="ok">all systems warm</span>', cls: 'last', gap: 100 });
    return rows;
  }

  async function boot(s) {
    document.body.classList.add('sys-booting');
    sig('logo');
    app.bear?.setMood?.('sleepy', 1600);
    await moment('boot', bootRows(s), { hold: 650 });
    document.body.classList.remove('sys-booting');
  }

  let upgrading = false;
  // (and not during the opening-night show, or the quiet minutes after it)
  const freeForShow = () =>
    !app.session?.on && !app.replying && !document.hidden && !document.body.classList.contains('bedtime') && !app.opening?.active && !(performance.now() < (app.quietUntil || 0));
  async function upgrade(entry) {
    if (!entry?.version || upgrading) return;
    if (localStorage.getItem(SEEN_V) === entry.version) return;
    if (!freeForShow()) return void setTimeout(() => upgrade(entry), 20_000);
    upgrading = true;
    localStorage.setItem(SEEN_V, entry.version);
    try {
      document.body.classList.add('sys-reboot');
      sig('upgrade');
      setTimeout(() => document.body.classList.remove('sys-reboot'), 900);
      const by = entry.by === 'him' ? 'by me' : entry.by === 'both' ? 'partly by me' : '';
      const rows = [{ html: `<span class="name">Update installed</span><span class="ver">v${esc(entry.version)}</span>`, cls: 'head', gap: 500 }];
      if (by) rows.push({ html: `<span class="by">${by}</span>`, gap: 250 });
      for (const l of entry.lines || []) rows.push({ html: `${icon('sparkle', 'veil-ic')}<span>${esc(l)}</span>`, cls: 'news', gap: 900 });
      await moment('upgrade', rows, { hold: 2600 });
      app.bear?.act?.('celebrate');
      app.bear?.setMood?.('proud', 4000);
      if (status) status.version = entry.version;
      chip();
    } finally {
      upgrading = false;
    }
  }

  // ---------- glitches and recovered files ----------
  function glitch(ms = 480) {
    if (reduce()) return;
    document.body.classList.add('sys-glitch');
    sig('glitch');
    setTimeout(() => document.body.classList.remove('sys-glitch'), ms);
  }
  function file(f) {
    if (!f) return;
    if (f.found && !f.n) {
      line('protocol', `${icon('lock', 'hud-ic')}<span><em>Sealed file found</em> PENNYWORTH PROTOCOL · ${f.of} pieces</span>`, { cls: 'file', hold: 9000 });
      sig('file');
      shown.get('protocol')?.addEventListener('click', () => open('protocol'));
      return;
    }
    if (f.glitch) glitch();
    setTimeout(
      () => {
        line('protocol', `${icon('file', 'hud-ic')}<span><em>Piece recovered</em> ${f.final ? 'The last file' : `File ${String(f.n).padStart(2, '0')}`}: ${esc(f.title)}</span><b class="hud-open">Read</b>`, { cls: 'file', hold: 14_000 });
        sig('file');
        shown.get('protocol')?.addEventListener('click', () => open('protocol'));
      },
      f.glitch ? 600 : 0,
    );
  }

  // ---------- his version chip, and the System panel ----------
  function chip() {
    const c = $('#sysChip');
    if (!status?.version) return;
    c.textContent = `v${status.version}`;
    c.classList.remove('hidden');
  }
  $('#sysChip').onclick = () => open();

  const dur = (ms) => {
    const m = Math.floor(ms / 60_000);
    if (m < 60) return `${Math.max(1, m)} min`;
    const h = Math.floor(m / 60);
    if (h < 48) return `${h} h ${m % 60} min`;
    return `${Math.floor(h / 24)} days`;
  };
  async function open(section) {
    openSheet('sheetSystem');
    const body = $('#systemBody');
    let d;
    try {
      d = await api('/api/system');
    } catch {
      body.innerHTML = '<p class="fine">His system did not answer.</p>';
      return;
    }
    status = d.status;
    chip();
    const s = d.status;
    const since = s.firstMet ? new Date(s.firstMet) : null;
    const days = since ? Math.max(1, Math.round((Date.now() - +since) / 86400_000)) : 0;
    const rows = [
      ['Awake for', dur(Date.now() - s.awakeSince)],
      since ? ['Together', `${days} day${days === 1 ? '' : 's'} (since ${since.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })})`] : null,
      ['Memories', `${s.memories.toLocaleString()} things about you`],
      ['Talk notes', `${s.notes} notes on how to talk with you`],
      ['Energy', esc(s.energy?.word || '')],
      ['Working on', s.working ? esc(s.working) : 'nothing just now'],
      (s.devices || []).length ? ['Screens', kinds(s.devices).map(([k, here]) => `${esc(k)}${here ? ' <b>(here)</b>' : ''}`).join(' · ')] : null,
    ].filter(Boolean);
    const pr = d.protocol || { files: [], of: 12, found: false };
    const nn = (n) => String(n).padStart(2, '0');
    // the newest first; what is still sealed is one row
    const files = [...pr.files]
      .reverse()
      .map((f, i) => `<details class="pfile${f.glitch ? ' damaged' : ''}${f.final ? ' final' : ''}"${i === 0 ? ' open' : ''}><summary>${icon('file')}<span>File ${nn(f.n)} · ${esc(f.title)}</span><time>${ago(new Date(f.at).toISOString())}</time></summary><p>${esc(f.text)}</p></details>`);
    const left = pr.of - pr.files.length;
    if (left) files.push(`<div class="pfile sealed">${icon('lock')}<span>${left === 1 ? `File ${nn(pr.of)}` : `Files ${nn(pr.files.length + 1)}–${nn(pr.of)}`} · sealed</span></div>`);
    const news = (d.changelog || [])
      .map((e) => `<li><div class="cl-head"><b>v${esc(e.version)}</b><span>${new Date(e.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}${e.by === 'him' ? ' · by him' : e.by === 'both' ? ' · partly by him' : ''}</span></div>${(e.lines || []).map((l) => `<p>${esc(l)}</p>`).join('')}</li>`)
      .join('');
    body.innerHTML = `
      <div class="sys-id"><div><b>${esc(s.name)}</b><small>a teddy bear, version ${esc(s.version)}</small></div><span class="sys-orb" aria-hidden="true"></span></div>
      <dl class="sys-grid">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
      <section class="sys-sec" id="sysProtocol">
        <h3>Pennyworth Protocol <span>${pr.found ? `${pr.files.length} of ${pr.of} recovered` : 'not found yet'}</span></h3>
        <div class="pbar"><i style="width:${Math.round((100 * pr.files.length) / pr.of)}%"></i></div>
        ${pr.found ? `<div class="pfiles">${files.join('')}</div>` : '<p class="fine">Nothing here yet.</p>'}
      </section>
      <section class="sys-sec"><h3>What’s new in him</h3>${news ? `<ul class="changelog">${news}</ul>` : '<p class="fine">No updates yet.</p>'}</section>
      <label class="switch"><input type="checkbox" id="sysSounds" ${soundsOn() ? 'checked' : ''}><span class="sw"></span><span class="lbl">His system sounds (start-up, ticks while he works, saving a memory)</span></label>`;
    $('#sysSounds').onchange = (e) => {
      localStorage.setItem(SOUNDS, e.target.checked ? 'on' : 'off');
      if (e.target.checked) app.sounds?.sig('done');
    };
    if (section === 'protocol') requestAnimationFrame(() => $('#sysProtocol')?.scrollIntoView({ block: 'start' }));
  }

  // ---------- opening the app ----------
  let readyFn;
  const ready = new Promise((r) => (readyFn = r));
  setTimeout(() => readyFn(), 6000); // never wait on this for long
  (async () => {
    let r = null;
    try {
      r = await api('/api/system/open', {});
    } catch {}
    if (!r?.status) return readyFn();
    status = r.status;
    chip();
    const last = +localStorage.getItem(BOOTED) || 0;
    localStorage.setItem(BOOTED, String(Date.now()));
    const cold = Date.now() - last > BOOT_AFTER;
    if (cold && !app.sleepy && !app.session?.on && !document.hidden) {
      try {
        await boot(status);
      } catch {}
    }
    readyFn();
    // an update this screen has not seen yet
    const up = status.lastUpgrade;
    const seen = localStorage.getItem(SEEN_V);
    // (a phone or computer that has never seen him has nothing to be updated from: it just notes where he is)
    if (up && seen && up.version !== seen) setTimeout(() => upgrade(up), cold ? 2600 : 900);
    else if (up && !seen) localStorage.setItem(SEEN_V, up.version);
    if (r.fresh) setTimeout(() => file(r.fresh), up && up.version !== seen ? 9000 : 3200);
  })();
  setInterval(() => document.hidden || localStorage.setItem(BOOTED, String(Date.now())), 60_000);
  document.addEventListener('visibilitychange', () => document.hidden && localStorage.setItem(BOOTED, String(Date.now())));

  return { step, memory, upgrade, glitch, file, open, ready, isOpen: () => isOpen('sheetSystem') };
}
