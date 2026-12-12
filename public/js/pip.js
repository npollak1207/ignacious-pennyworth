// Pop-out: on desktop Chrome, the bear can float in its own always-on-top window
// (Document Picture-in-Picture) while she works in other apps. The conversation keeps running here.
// On a phone (Chrome on Android has no such window), he floats as a small live video instead: his picture from
// the 3D room with what he is saying underneath, over her other apps (video Picture-in-Picture). While he talks
// it moves smoothly; when he is quiet and she is in another app, the phone may only update it now and then.
import { $ } from './ui.js';
import { Bear } from './bear.js';

export function setupPip(app) {
  if (!('documentPictureInPicture' in window)) return videoPip(app);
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

// ---------- a phone: a floating video of him ----------
function videoPip(app) {
  const ok = document.pictureInPictureEnabled && 'requestPictureInPicture' in HTMLVideoElement.prototype && app.world?.stage && 'captureStream' in HTMLCanvasElement.prototype;
  if (!ok) return null;
  const btn = $('#btnPip');
  btn.title = btn.ariaLabel = 'Float him over your other apps';
  btn.classList.remove('hidden');
  const W = 360;
  const Hh = 480;
  const out = document.createElement('canvas');
  out.width = W;
  out.height = Hh;
  const g = out.getContext('2d');
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.className = 'pip-video';
  document.body.append(video);
  let words = '';
  let on = false;
  let pump = null;
  const stage = app.world.stage;

  // one frame: him (cut out around where he sits), on a warm background, his words underneath
  function draw(src) {
    const box = $('#bearBox').getBoundingClientRect();
    const cr = src.getBoundingClientRect();
    const k = src.width / (cr.width || 1);
    const grd = g.createLinearGradient(0, 0, 0, Hh);
    grd.addColorStop(0, '#f6eee2');
    grd.addColorStop(1, '#e9dcc8');
    g.fillStyle = grd;
    g.fillRect(0, 0, W, Hh);
    const pad = box.height * 0.2;
    const sx = Math.max(0, (box.left - cr.left - box.width * 0.2) * k);
    const sy = Math.max(0, (box.top - cr.top - pad) * k);
    const sw = Math.min(src.width - sx, box.width * 1.4 * k);
    const sh = Math.min(src.height - sy, (box.height + pad * 1.4) * k);
    const fit = Math.min(W / sw, (Hh - 110) / sh);
    try {
      g.drawImage(src, sx, sy, sw, sh, (W - sw * fit) / 2, 8, sw * fit, sh * fit);
    } catch {}
    if (words) {
      g.fillStyle = 'rgba(255,255,255,.92)';
      g.beginPath();
      g.roundRect(12, Hh - 104, W - 24, 92, 16);
      g.fill();
      g.fillStyle = '#2b2118';
      g.font = '500 19px Georgia, serif';
      const lines = wrap(g, words.slice(-150), W - 52).slice(-3);
      lines.forEach((l, i) => g.fillText(l, 26, Hh - 74 + i * 26));
    }
  }
  let drawing = false;
  const onFrame = (src) => drawing && draw(src);

  async function start() {
    // frames first (the video has nothing to float until one is drawn), then the float
    stage.afterDraw ||= new Set();
    stage.afterDraw.add(onFrame);
    drawing = true;
    video.srcObject = out.captureStream(24);
    stage.step(performance.now());
    video.play().catch(() => {});
    if (video.readyState < 1) await new Promise((r) => (video.addEventListener('loadedmetadata', r, { once: true }), setTimeout(r, 1500)));
    await video.requestPictureInPicture();
    on = true;
    // In another app the page is hidden and stops drawing by itself: keep him moving from here.
    pump = setInterval(() => document.hidden && on && stage.step(performance.now()), 66);
  }
  function stop() {
    on = false;
    drawing = false;
    clearInterval(pump);
    stage.afterDraw?.delete(onFrame);
    video.srcObject = null;
  }
  video.addEventListener('leavepictureinpicture', stop);
  btn.onclick = async () => {
    if (on) return document.exitPictureInPicture().catch(() => {});
    try {
      await start();
    } catch {
      stop();
    }
  };
  return {
    caption(text) {
      words = (text || '').replace(/\s+/g, ' ').trim();
    },
  };
}
function wrap(g, text, max) {
  const out = [];
  let cur = '';
  for (const w of text.split(' ')) {
    const next = cur ? `${cur} ${w}` : w;
    if (g.measureText(next).width > max && cur) {
      out.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) out.push(cur);
  return out;
}
