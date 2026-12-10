// Pop-out: on desktop Chrome, the bear can float in its own always-on-top window
// (Document Picture-in-Picture) while she works in other apps. The conversation keeps running here.
import { $ } from './ui.js';
import { Bear } from './bear.js';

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
    if (app.world) return popWorld(win);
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
  // With the 3D world, the floating window gets a light flat bear that mirrors everything the 3D one does
  // (one WebGL scene is enough to keep running).
  async function popWorld(w) {
    const { mirrorBears } = await import('./world/world.js');
    const holder = w.document.createElement('div');
    holder.className = 'bear-box';
    w.document.body.appendChild(holder);
    const flat = new Bear(holder);
    flat.setWindow(w);
    if (app.state?.outfit) flat.setOutfit(app.state.outfit);
    const main = app.bear;
    app.bear = mirrorBears(main, flat);
    cap = w.document.createElement('div');
    cap.className = 'pip-caption';
    w.document.body.appendChild(cap);
    w.addEventListener('pointermove', (e) => flat.lookAtPoint(e.clientX, e.clientY));
    w.addEventListener('pagehide', () => {
      flat.destroy();
      app.bear = main;
      win = null;
      cap = null;
    });
  }

  return api;
}
