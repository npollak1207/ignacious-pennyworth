// Pop-out: on desktop Chrome, the bear can float in its own always-on-top window
// (Document Picture-in-Picture) while she works in other apps. The conversation keeps running here.
import { $ } from './ui.js';

export function setupPip(app) {
  if (!('documentPictureInPicture' in window)) return null;
  const btn = $('#btnPip');
  btn.classList.remove('hidden');
  let win = null;
  let cap = null;

  const api = {
    caption(text) {
      if (cap) cap.textContent = (text || '').slice(-140);
    },
  };

  btn.onclick = async () => {
    if (win) return win.close();
    try {
      win = await documentPictureInPicture.requestWindow({ width: 260, height: 320 });
    } catch {
      return;
    }
    for (const link of document.querySelectorAll('link[rel=stylesheet]')) {
      const l = win.document.createElement('link');
      l.rel = 'stylesheet';
      l.href = link.href;
      win.document.head.appendChild(l);
    }
    win.document.body.className = 'pip';
    win.document.body.style.background = getComputedStyle($('#app')).backgroundImage;
    const box = $('#bearBox');
    const home = box.parentElement;
    const next = box.nextSibling;
    win.document.body.appendChild(box);
    cap = win.document.createElement('div');
    cap.className = 'pip-caption';
    win.document.body.appendChild(cap);
    app.bear.setWindow(win);
    win.addEventListener('pointermove', (e) => app.bear.lookAtPoint(e.clientX, e.clientY));
    $('#stage').classList.add('popped');
    win.addEventListener('pagehide', () => {
      home.insertBefore(box, next);
      app.bear.setWindow(window);
      $('#stage').classList.remove('popped');
      win = null;
      cap = null;
    });
  };
  return api;
}
