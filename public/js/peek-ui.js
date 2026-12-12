// He shows up inside the screens, not only in his room. A picture of him as he is right now (his outfit
// included), taken from the 3D room without the room, is used two ways:
//   - when a panel covers him (Settings, the journal, his workshop) and he says something or starts doing
//     something, he peeks up over the top edge of the panel with what he said in a small bubble;
//   - his notifications show him (the service worker keeps the picture), not just the app icon.
import { $, esc } from './ui.js';

const H = 220; // the picture's height in pixels

export function setupPeek(app) {
  let look = null;
  let lookAt = 0;

  // His picture, without the room: drawn once with the room hidden, cut out around him, the room put back before
  // the screen ever shows the frame without it.
  function snap() {
    const w = app.world;
    if (!w?.stage || w.stage.paused || w.bear3d?.walker?.active || w.bear3d?.beaming || document.hidden) return look;
    if (document.body.classList.contains('app-open')) return look;
    const st = w.stage;
    const canvas = st.canvas;
    const box = $('#bearBox').getBoundingClientRect();
    const cr = canvas.getBoundingClientRect();
    if (!box.width || !cr.width) return look;
    const k = canvas.width / cr.width;
    const pad = box.height * 0.16;
    const sx = Math.max(0, (box.left - cr.left - box.width * 0.12) * k);
    const sy = Math.max(0, (box.top - cr.top - pad) * k);
    const sw = Math.min(canvas.width - sx, box.width * 1.24 * k);
    const sh = Math.min(canvas.height - sy, (box.height + pad * 1.2) * k);
    const out = document.createElement('canvas');
    out.height = H;
    out.width = Math.round((H * sw) / sh);
    const was = st.roomVisible;
    try {
      st.setRoomVisible(false);
      st.renderer.render(st.scene, st.camera);
      out.getContext('2d').drawImage(canvas, sx, sy, sw, sh, 0, 0, out.width, out.height);
    } catch {
      return look;
    } finally {
      st.setRoomVisible(was);
      st.render();
    }
    look = out.toDataURL('image/png');
    lookAt = Date.now();
    // (for notifications: the service worker keeps it)
    navigator.serviceWorker?.controller?.postMessage({ type: 'look', png: look });
    return look;
  }
  setTimeout(snap, 5000);
  setInterval(() => Date.now() - lookAt > 20 * 60_000 && snap(), 60_000);

  // ---------- peeking over a panel ----------
  let peekEl = null;
  let hideT = null;
  const panel = () =>
    [...document.querySelectorAll('.sheet[data-open]')]
      .filter((s) => !s.hidden && !s.classList.contains('chat-sheet'))
      .at(-1);
  function say(text, { quiet = false } = {}) {
    const sheet = panel();
    const t = String(text || '').trim();
    if (!sheet || !t) return false;
    const card = sheet.querySelector('.sheet-card');
    if (!card) return false;
    const pic = look || snap();
    if (!pic) return false;
    if (!peekEl || peekEl.parentElement !== sheet) {
      peekEl?.remove();
      peekEl = document.createElement('div');
      peekEl.className = 'peek';
      peekEl.innerHTML = `<img alt="" src="${pic}"><p class="peek-say"></p>`;
      sheet.append(peekEl);
    }
    const r = card.getBoundingClientRect();
    peekEl.style.left = `${Math.round(r.right - 150)}px`;
    peekEl.style.top = `${Math.round(r.top)}px`;
    peekEl.querySelector('.peek-say').innerHTML = esc(t.length > 140 ? `${t.slice(0, 138)}…` : t);
    peekEl.classList.toggle('quiet', quiet);
    requestAnimationFrame(() => peekEl?.classList.add('up'));
    clearTimeout(hideT);
    hideT = setTimeout(down, quiet ? 2600 : Math.min(9000, 3500 + t.length * 45));
    return true;
  }
  function down() {
    const el = peekEl;
    if (!el) return;
    el.classList.remove('up');
    setTimeout(() => el === peekEl && (el.remove(), (peekEl = null)), 500);
  }

  // What he says while a panel covers him comes up over it.
  const caption = app.caption;
  app.caption = (who, text, o = {}) => {
    caption(who, text, o);
    if (who !== 'bear') return;
    const words = o.append ? $('#bearLine').textContent : text;
    if (o.append && !peekEl) return;
    say(words);
  };

  return { say, snap, get look() { return look; } };
}
