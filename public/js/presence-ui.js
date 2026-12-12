// He is on whichever of her screens she is using (server/presence.js). When she picks up a different one, he
// hops: the screen he leaves shows him narrowing into a beam of light and his spot says where he went; the new
// screen shows him beaming in, and his hello knows he came over from the other one. Touching the old screen again
// brings him straight back.
// Also: noticing things in the moment (server/aware.js). Every couple of minutes, while the app is open, he is
// here, and she is not in the middle of anything, the app says how things are (her phone's battery, how long
// she has been in the app) and he may mention something: an event about to start, the battery, the late hour.
import { $, api } from './ui.js';

const DEVICE = 'ig-device';
const ACTIVE_EVERY = 30_000; // tell the server she is still here at most this often
const AWARE_EVERY = 2 * 60_000;

function deviceId() {
  let id = localStorage.getItem(DEVICE);
  if (!id) {
    id = `d${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
    localStorage.setItem(DEVICE, id);
  }
  return id;
}
export function deviceKind() {
  const coarse = matchMedia('(pointer: coarse)').matches;
  const small = Math.min(screen.width, screen.height) < 600;
  if (coarse) return small ? 'phone' : 'tablet';
  return /Mac/i.test(navigator.platform || navigator.userAgent) ? 'Mac' : 'computer';
}

export function setupPresence(app) {
  const id = deviceId();
  const kind = deviceKind();
  let lastPost = 0;
  let pendingHop = null;
  let away = false;
  let shownAt = Date.now();

  // the light he leaves or arrives in, over where he stands
  const beamEl = $('#sysBeam');
  function beam(dir) {
    const r = $('#bearBox').getBoundingClientRect();
    const f = app.bear?.faceScreenPoint?.();
    const cx = f?.x ?? r.left + r.width / 2;
    beamEl.style.left = `${Math.round(cx)}px`;
    beamEl.style.top = `${Math.round(r.top - r.height * 0.15)}px`;
    beamEl.style.height = `${Math.round(r.height * 1.25)}px`;
    beamEl.className = `sys-beam ${dir}`;
    beamEl.hidden = false;
    clearTimeout(beamEl.t);
    beamEl.t = setTimeout(() => (beamEl.hidden = true), 1300);
    if (localStorage.getItem('ig-sys-sounds') !== 'off' && navigator.userActivation?.hasBeenActive !== false) app.sounds?.sig('hop');
    app.bear?.beam?.(dir);
  }

  function leave(toKind) {
    if (away) return;
    away = true;
    app.away = true;
    beam('out');
    const note = $('#awayNote');
    note.textContent = `On your ${toKind || 'other screen'}`;
    setTimeout(() => (note.hidden = false), 700);
  }
  function arriveBack() {
    if (!away) return;
    away = false;
    app.away = false;
    $('#awayNote').hidden = true;
    beam('in');
  }

  async function post(active = true) {
    lastPost = Date.now();
    let r = null;
    try {
      r = await api('/api/presence', { device: id, kind, visible: !document.hidden, active });
    } catch {
      return null;
    }
    if (active && r?.hop) {
      pendingHop = { ...r.hop, at: Date.now() };
      // (after his start-up, if there is one: the beam is to be seen)
      Promise.resolve(app.system?.ready).then(() => (away ? arriveBack() : beam('in')));
    } else if (active && r?.here && away) arriveBack();
    return r;
  }

  // The other screen took him.
  app.onHop = (h) => {
    if (!h || h.to === id) return;
    if (h.from === id && !document.hidden) leave(h.toKind);
    else if (h.from === id) {
      away = true;
      app.away = true;
    }
  };

  const touched = () => {
    if (away) return void post(true);
    if (Date.now() - lastPost > ACTIVE_EVERY) post(true);
  };
  addEventListener('pointerdown', touched, { passive: true, capture: true });
  addEventListener('keydown', touched, { capture: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return void post(false);
    shownAt = Date.now();
    arrived = post(true);
  });
  let arrived = post(true);

  // For his hello: did he just come over from another screen? (once)
  async function arrive() {
    await Promise.race([arrived, new Promise((r) => setTimeout(r, 1500))]);
    const h = pendingHop && Date.now() - pendingHop.at < 10_000 ? pendingHop : null;
    pendingHop = null;
    return h;
  }

  // ---------- noticing things in the moment ----------
  let lastTouch = Date.now();
  addEventListener('pointerdown', () => (lastTouch = Date.now()), { passive: true });
  addEventListener('keydown', () => (lastTouch = Date.now()));
  const free = () => !document.hidden && !away && !app.session?.on && !app.sleepy && !app.replying && !document.body.classList.contains('bedtime') && !$('#typeInput')?.value && Date.now() - lastTouch > 20_000;
  async function battery() {
    try {
      const b = await navigator.getBattery?.();
      return b ? { level: b.level, charging: b.charging } : null;
    } catch {
      return null;
    }
  }
  setInterval(async () => {
    if (!free()) return;
    let r = null;
    try {
      r = await api('/api/aware', { battery: await battery(), sessionMs: Date.now() - shownAt });
    } catch {
      return;
    }
    if (!r?.text || !free()) return;
    app.caption('bear', r.text, { chat: false });
    if (r.face) app.bear?.setMood(r.face, 4500);
    app.bear?.act?.(r.about === 'late' ? 'yawn' : 'peek');
    if (localStorage.getItem('ig-sys-sounds') !== 'off' && navigator.userActivation?.hasBeenActive !== false) app.sounds?.sig('notice');
  }, AWARE_EVERY);

  return { id, kind, arrive, get away() { return away; } };
}
