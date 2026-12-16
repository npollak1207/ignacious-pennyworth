// Opening night: the little show the first time she opens the app. The photos, his recorded lines and the music
// come from server/opening.js, behind the login, and never live in public/. About two minutes: four acts, each
// starting on one of the music's bar lines (scripts/opening-score.mjs), and a curtain call:
//   the pre-show   a theatre ticket with her name on it; she tears off the stub to come in (that touch is also
//                  what lets the browser play sound)
//   I    0 - 18    the overture: the house lights go down, a spotlight finds the red curtain, the titles, curtain up
//   II  18 - 45    he wakes up on stage (his own room), introduces himself, and asks for the lights
//   III 45 - 81    the magic lantern: their eight photos dissolving one into the next in a beam of light, while he
//                  watches with her from the front row
//   IV  81 - 97    the last photo flies into a small brass frame on his shelf, where it stays; welcome home
//   V   then       the curtain call: the curtain closes to applause and opens again for his bows; she can throw
//                  roses onto the stage; a card from the one who made him (and, if there is one, a message in
//                  their own voice); then the theatre goes and it is his room
// It plays by itself once on each device while the server says it is due, and again from a long press on the
// frame. ?opening plays it and changes nothing; &t=45 starts there; &still holds that moment (for screenshots).
import { $, api } from './ui.js';
import * as SFX from './opening-sfx.js';

// When their song (if there is one) comes in: as the lights go down for the lantern.
const SONG_IN = 43.0;
// How long nothing pops up after the show (notices.js asks).
const QUIET_AFTER = 4 * 60 * 1000;

const CUE = {
  spot: 3.0,
  presents: 4.5,
  title: 6.0,
  starring: 8.5,
  front: 11.0,
  titlesOut: 13.6,
  curtain: 15.75,
  open: 18.6,
  stir: 19.0,
  wake: 20.2,
  beam: 43.6,
  slides: 45.0,
  slide: 4.5,
  lift: 81.0,
  fly: 82.0,
  land: 84.375,
  lightsUp: 82.4,
  outro: 93.4,
  end: 96.75,
};
// when each line would like to start (later if the one before it is still being said)
const LINE_AT = { wake: 21.0, hello: 24.6, intro: 27.6, made: 32.0, lights: 38.2, memA: 63.0, memB: 72.0, frame: 85.6, welcome: 90.0 };
const SEEN = 'ig-opening-seen';
// a long-stemmed rose (thrown onto the stage at the curtain call)
const ROSE = `<svg viewBox="0 0 40 64" aria-hidden="true">
  <path d="M20 25 C19 37 22 49 21 63" stroke="#3f6a2c" stroke-width="2.6" fill="none" stroke-linecap="round"/>
  <path d="M20.5 43 C27 37 33 39 34 41 C29 45 24 46 20.5 43Z" fill="#4f7d35"/>
  <path d="M20 39 C14 34 9 36 8 38 C12 42 17 43 20 39Z" fill="#456f30"/>
  <path d="M9 13 C9 24 15 28 20 28 C25 28 31 24 31 13 C27 17 24 18 20 17 C16 18 13 17 9 13Z" fill="#8e0c20"/>
  <path d="M12 11 C12 4 18 2 20 6 C22 2 28 4 28 11 C25 15 15 15 12 11Z" fill="#c41d34"/>
  <path d="M15 12 C16 8 19 8 20 10 C21 8 24 8 25 12 C22 15 18 15 15 12Z" fill="#e2364d"/>
  <path d="M10 15 C13 23 18 25 20 25 C16 21 13 18 10 15Z" fill="#a8142b"/>
  <path d="M30 15 C27 23 22 25 20 25 C24 21 27 18 30 15Z" fill="#a8142b"/>
  <path d="M13 23 C16 27 24 27 27 23 L24 29 L16 29Z" fill="#3f6a2c"/>
</svg>`;
const DISSOLVE = 1.2;

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, t) => {
  const x = clamp((t - a) / (b - a));
  return x * x * (3 - 2 * x);
};
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// a little smooth wobble for the lantern's flicker
// Where the last phrase of a recorded line starts (after its last pause of a third of a second or more), in
// seconds, or null: "Ignacious Pennyworth the Third. ... At your service." gives where "At your service" starts.
function lastPhrase(buf) {
  if (!buf) return null;
  const d = buf.getChannelData(0);
  const w = Math.round(buf.sampleRate * 0.02);
  const quiet = [];
  for (let i = 0; i + w <= d.length; i += w) {
    let e = 0;
    for (let j = i; j < i + w; j++) e += d[j] * d[j];
    quiet.push(Math.sqrt(e / w) < 0.008);
  }
  // the last run of quiet windows (not the silence at the end) at least 0.34 s long
  let k = quiet.length - 1;
  while (k > 0 && quiet[k]) k--;
  for (let end = k; end > 0; end--) {
    if (!quiet[end]) continue;
    let start = end;
    while (start > 0 && quiet[start - 1]) start--;
    if ((end - start + 1) * 0.02 >= 0.34 && start > 0) return (end + 1) * 0.02;
    end = start;
  }
  return null;
}
const noise = (t, k) => Math.sin(t * 1.7 + k) * 0.5 + Math.sin(t * 3.1 + k * 2.3) * 0.3 + Math.sin(t * 7.9 + k * 0.7) * 0.2;

// the show's (and the programme's) stylesheet, once
function styles() {
  if (document.querySelector('link[data-opening]')) return;
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = '/css/opening.css';
  l.dataset.opening = '1';
  document.head.append(l);
}

// The programme from opening night, kept: a tap on the brass frame in his room opens it. replay: plays the show
// again (from its button).
export async function openProgramme(app, { replay } = {}) {
  if (document.querySelector('.op-prog') || app.opening?.active) return;
  styles();
  let d;
  try {
    d = await api('/api/opening/show');
  } catch {
    return;
  }
  if (!d) return;
  const when = d.framedAt ? new Date(d.framedAt) : new Date();
  const date = when.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const finale = d.photos?.[d.photos.length - 1];
  const w = document.createElement('div');
  w.className = 'op-prog';
  w.setAttribute('role', 'dialog');
  w.setAttribute('aria-modal', 'true');
  w.setAttribute('aria-label', 'The programme from opening night');
  w.innerHTML = `
    <div class="op-pg">
      <p class="op-pg-house">The Pennyworth Theatre</p>
      <p class="op-pg-kind">Programme</p>
      <h2 class="op-pg-title">Opening Night</h2>
      <p class="op-pg-date">${esc(date)}</p>
      ${finale ? `<div class="op-pg-photo"><img src="${esc(finale.url)}" alt=""></div>` : ''}
      <div class="op-pg-cast">
        <p><small>Starring</small><b>Ignacious Pennyworth III</b><i>as himself, in his first performance</i></p>
        <p><small>In the front row</small><b>${esc(d.her || 'You')}</b></p>
        <p><small>Produced</small><b>${d.maker ? `by ${esc(d.maker)}, with love` : 'with love'}</b></p>
      </div>
      <p class="op-pg-rule">The scenes</p>
      <ol class="op-pg-scenes">
        <li><span>I</span>The Overture</li>
        <li><span>II</span>He Wakes</li>
        <li><span>III</span>The Magic Lantern</li>
        <li><span>IV</span>Welcome Home</li>
        <li><span>V</span>The Curtain Call</li>
      </ol>
      <div class="op-pg-acts">
        ${replay ? '<button type="button" class="op-pg-again">Watch it again</button>' : ''}
        <button type="button" class="op-pg-close">Close</button>
      </div>
    </div>`;
  document.body.append(w);
  const shut = () => {
    removeEventListener('keydown', key);
    w.classList.remove('on');
    setTimeout(() => w.remove(), 420);
  };
  const key = (e) => e.key === 'Escape' && shut();
  addEventListener('keydown', key);
  w.addEventListener('click', (e) => e.target === w && shut());
  w.querySelector('.op-pg-close').onclick = shut;
  const again = w.querySelector('.op-pg-again');
  if (again) again.onclick = () => (shut(), replay());
  requestAnimationFrame(() => requestAnimationFrame(() => w.classList.add('on')));
  w.querySelector('.op-pg-close').focus({ preventScroll: true });
}

// Should the show play now? 'preview' (from the address), 'auto' (first time on this device), or null.
export function openingWanted(st) {
  const q = new URLSearchParams(location.search);
  if (q.has('opening') && st.opening?.ready) return { preview: true, seek: q.has('t') ? +q.get('t') || 0 : null, still: q.has('still') };
  if (st.demo || !st.opening?.due) return null;
  try {
    if (localStorage.getItem(SEEN)) return null;
  } catch {}
  return { preview: false };
}

export function startOpening(app, opts = {}) {
  if (app.opening?.active) return app.opening;
  const show = new Show(app, opts);
  app.opening = show;
  show.mount();
  return show;
}

class Show {
  constructor(app, { preview = false, seek = null, still = false, replay = false } = {}) {
    this.app = app;
    this.preview = preview;
    this.replay = replay;
    this.seekTo = seek;
    this.still = still;
    this.active = true;
    this.t = -1;
    this.fired = new Set();
    this.sources = [];
    this.clock = null;
    this.gaze = null;
    this.gazeAt = 0;
    this.lastKey = {};
    // how he is while the show is on (the app's own loop asks): asleep until the curtain is up
    this.mode = 'sleepy';
  }

  // ------------------------------------------------------------------------------------------------ building
  mount() {
    styles();
    const o = document.createElement('div');
    o.id = 'opening';
    o.setAttribute('role', 'dialog');
    o.setAttribute('aria-label', 'Opening night');
    o.innerHTML = `
      <div class="op-dark"></div>
      <div class="op-pool"></div>
      <div class="op-beamw"><div class="op-beam"></div></div>
      <canvas class="op-motes"></canvas>
      <div class="op-slides"></div>
      <div class="op-glow"></div>
      <div class="op-roses"></div>
      <div class="op-cur l"></div><div class="op-cur r"></div>
      <div class="op-cspot"></div>
      <div class="op-val"><i></i></div>
      <div class="op-foot"></div>
      <div class="op-titles" aria-hidden="true">
        <p class="op-t1">The Pennyworth Theatre presents</p>
        <h1 class="op-t2">Opening Night</h1>
        <p class="op-t3"><i>starring</i><br>Ignacious Pennyworth III</p>
        <p class="op-t4"><i>and, in the front row,</i><br><span class="op-her"></span></p>
      </div>
      <p class="op-sur" aria-live="polite"></p>
      <p class="op-card" aria-live="polite"></p>
      <p class="op-rosehint">Tap to throw a rose</p>
      <div class="op-pre">
        <div class="op-ticket" role="button" tabindex="0" aria-label="Your ticket. Tear off the stub to come in.">
          <div class="op-tk-main">
            <p class="op-tk-house">The Pennyworth Theatre</p>
            <p class="op-tk-presents">presents</p>
            <p class="op-tk-title">Opening Night</p>
            <p class="op-tk-star">starring<b>Ignacious Pennyworth III</b><span>in his first performance</span></p>
            <div class="op-tk-seat"><div><small>Row</small>A</div><div><small>Seat</small>1</div><div><small>Date</small><span class="op-tk-date"></span></div></div>
            <p class="op-tk-for">Reserved for <b class="op-her"></b></p>
          </div>
          <div class="op-tk-stub"><b>Admit one</b><small>No. 0001</small></div>
        </div>
        <p class="op-hint">Tear off the stub to come in</p>
      </div>
      <button type="button" class="op-skip">Skip</button>`;
    document.body.append(o);
    this.el = o;
    this.q = (s) => o.querySelector(s);
    document.body.classList.add('opening');
    this.q('.op-tk-date').textContent = new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    this.q('.op-skip').onclick = () => this.skip();
    // at the curtain call a tap anywhere throws him a rose
    o.addEventListener('pointerdown', (e) => {
      const C = this.cc;
      if (!C || !this.begun || this.still || !this.active || e.target.closest('.op-skip, .op-from, .op-ticket')) return;
      if (this.t < C.open + 0.5 || this.t > C.card - 0.2) return;
      this.throwRose(e.clientX, true);
    });
    this.layout();
    this.onResize = () => this.layout();
    addEventListener('resize', this.onResize);
    this.loaded = this.load().catch((e) => {
      console.error('opening night could not load', e);
      this.close(true);
    });
    window.__opening = this;
    if (this.seekTo !== null) {
      this.el.classList.add('op-started');
      if (this.still) this.loaded.then(() => this.whenReady()).then(() => this.runAt(this.seekTo));
      else this.startPrompt();
    } else this.ticket();
  }

  // the photos, the lines, the music (as bytes; decoded before she tears the ticket, so it starts at once)
  async load() {
    const d = await api('/api/opening/show');
    // "Good morning" or "Good afternoon" by the clock on her phone, if he has those recorded ("Good evening"
    // otherwise); it is still his hello, in its place in the show. (?opening&hour=9 tries one in a preview.)
    const q = new URLSearchParams(location.search);
    const h = this.preview && q.has('hour') ? +q.get('hour') : new Date().getHours();
    const when = h >= 4 && h < 12 ? 'am' : h >= 12 && h < 17 ? 'pm' : null;
    const g = when && (d.greetings || []).find((x) => x.when === when && x.url);
    if (g) d.lines = d.lines.map((l) => (l.id === 'hello' ? { ...l, text: g.text, url: g.url, seconds: g.seconds } : l));
    this.data = d;
    for (const e of this.el.querySelectorAll('.op-her')) e.textContent = d.her || 'you';
    // the last card on the curtain: from the one who made him
    this.q('.op-card').textContent = d.card || 'Made for you, with love';
    this.photos = d.photos;
    this.finale = d.photos[d.photos.length - 1];
    this.plan();
    await Promise.all(
      d.photos.map(
        (p) =>
          new Promise((res) => {
            const img = new Image();
            img.decoding = 'async';
            img.onload = img.onerror = () => res();
            img.src = p.url;
            p.img = img;
          }),
      ),
    );
    // the film: ready to play before the curtain goes up (or given up on after a few seconds)
    if (this.film) {
      const v = document.createElement('video');
      Object.assign(v, { muted: true, playsInline: true, preload: 'auto', disablePictureInPicture: true });
      v.setAttribute('muted', '');
      v.setAttribute('playsinline', '');
      v.src = this.film.url;
      this.film.video = v;
      await new Promise((res) => {
        const t = setTimeout(res, 6000);
        v.addEventListener('canplaythrough', () => (clearTimeout(t), res()), { once: true });
        v.addEventListener('error', () => (clearTimeout(t), (this.film.video = null), res()), { once: true });
        v.load();
      });
    }
    this.buildSlides();
    this.timeLines();
    if (this.still) return;
    const AC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const decode = async (url) => {
      if (!url || !AC) return null;
      try {
        const buf = await (await fetch(url)).arrayBuffer();
        return await new AC(2, 1, 48000).decodeAudioData(buf);
      } catch {
        return null;
      }
    };
    const [score, song, message, ...voices] = await Promise.all([decode(d.score), decode(d.song?.url), decode(d.message?.url), ...this.lines.map((l) => decode(l.url))]);
    this.score = score;
    this.song = song;
    this.message = message;
    this.lines.forEach((l, i) => (l.buf = voices[i]));
    this.timeLines();
    // the theatre's own sounds (opening-sfx.js), made here, a little at a time so the ticket stays smooth
    if (AC) {
      try {
        const oc = new AC(2, 1, 48000);
        const C = this.cc;
        const S = {};
        for (const [k, make] of [
          ['murmur', () => SFX.murmur(oc, 4.4)],
          ['motor', () => SFX.motor(oc, 4)],
          ['clunk', () => SFX.clunk(oc)],
          ['whoosh', () => SFX.whoosh(oc)],
          ['applause', () => SFX.applause(oc, C.card + 1.4 - (C.close - 0.3))],
        ]) {
          await new Promise((r) => setTimeout(r, 0));
          S[k] = make();
        }
        this.sfx = S;
      } catch (e) {
        console.error('opening sounds', e);
      }
    }
  }

  // What the lantern shows, in order, and when: the photos with the film (if there is one) after its photo,
  // evenly between the beam coming on and the last photo lifting away.
  plan() {
    const d = this.data;
    const film = d.film ? { ...d.film, id: 'film', film: true, focal: { x: 0.5, y: 0.5 }, tint: '#e2c39d' } : null;
    this.film = film;
    const list = [];
    for (const p of this.photos) {
      list.push(p);
      if (film && p.id === film.after && p !== this.finale) list.push(film);
    }
    this.slideLen = (CUE.lift - CUE.slides) / list.length;
    this.order = list.map((p, i) => ({ p, at: CUE.slides + i * this.slideLen, last: i === list.length - 1 }));
    this.slotAt = (id) => this.order.find((o) => o.p.id === id)?.at ?? null;
  }

  // When each line is said: its own spot, or after the one before (with a breath), never two at once.
  timeLines() {
    const lines = (this.data?.lines || []).map((l) => ({ ...l, buf: this.lines?.find((x) => x.id === l.id)?.buf || null }));
    let end = 0;
    for (const l of lines) {
      const dur = l.buf ? l.buf.duration : l.seconds || clamp(0.07 * l.text.length + 0.9, 1.8, 6.5);
      l.at = Math.max(this.lineWant(l.id) ?? end + 0.3, end + 0.3);
      l.dur = dur;
      l.phrase = lastPhrase(l.buf);
      end = l.at + dur;
    }
    this.lines = lines;
    this._events = null;
    const L = Object.fromEntries(lines.map((l) => [l.id, l]));
    this.L = L;
    // the lights go down as soon as he has asked for them; the ending waits for his last word
    this.dark = clamp((L.lights ? L.lights.at + L.lights.dur : 41) - 0.2, 40.2, 42.6);
    // the curtain call, after his last word: the curtain closes to applause, opens again for his bows (and her
    // roses), a card, and then the whole theatre goes and it is his room
    const wEnd = L.welcome ? L.welcome.at + L.welcome.dur : CUE.outro - 0.4;
    const close = wEnd + 0.8;
    const C = { close, open: close + 3.2, bow: close + 4.3, wave: close + 7.4, bow2: close + 9.6, card: close + 11.6, rise: close + 14.6 };
    let last = C.rise + 4.3;
    // their song: where in it the lantern starts (its `land` moment arrives as the photo lands in the frame),
    // and the curtain call stretches a little (up to 8 s) so the music finishes rather than stops
    const sg = this.data?.song;
    if (sg) {
      this.songAt = Number.isFinite(sg.land) ? Math.max(0, sg.land - (CUE.land - SONG_IN)) : sg.from || 0;
      if (Number.isFinite(sg.end)) {
        const d = clamp(SONG_IN + (sg.end - this.songAt) - last, 0, 8);
        C.bow2 += d * 0.3;
        C.card += d * 0.6;
        C.rise += d;
        last += d;
      }
    }
    // a message from the one who made him: over the last card, and the theatre waits for it to finish
    if (this.message) {
      C.msg = C.card + 1.8;
      const need = C.msg + this.message.duration + 1.8;
      if (need > C.rise) {
        last += need - C.rise;
        C.rise = need;
      }
    }
    this.cc = C;
    this.outro = C.rise + 1.0;
    this.end = last;
  }

  // Where a line would like to start. The two about the photos follow the slides: the first as the second
  // photo comes up, the second over the film (or, without it, over the sixth photo).
  lineWant(id) {
    if (id === 'memA') return (this.slotAt?.('02_adventure_a') ?? 49.5) + 0.6;
    if (id === 'memB') return this.film?.video ? this.slotAt('film') + 2.2 : (this.slotAt?.('06_milestone') ?? 67.5) + 1.0;
    return LINE_AT[id];
  }

  buildSlides() {
    const box = this.q('.op-slides');
    box.innerHTML = '';
    const order = this.order.filter((o) => !o.p.film || this.film?.video);
    if (order.length !== this.order.length) {
      // the film could not load: the photos share its time
      this.film = null;
      this.slideLen = (CUE.lift - CUE.slides) / order.length;
      order.forEach((o, i) => ((o.at = CUE.slides + i * this.slideLen), (o.last = i === order.length - 1)));
      this.order = order;
    }
    this.slides = order.map(({ p, at, last }) => {
      const s = document.createElement('div');
      s.className = `op-slide${p.film ? ' film' : ''}`;
      s.style.setProperty('--tint', p.tint);
      let img;
      if (p.film) {
        img = p.video;
        img.className = 'op-media';
      } else {
        img = document.createElement('img');
        img.alt = '';
        img.src = p.url;
      }
      img.style.transformOrigin = `${(p.focal.x * 100).toFixed(1)}% ${(p.focal.y * 100).toFixed(1)}%`;
      s.append(img);
      if (p.film) s.insertAdjacentHTML('beforeend', '<i class="op-flick"></i><i class="op-grain"></i>');
      let lbl = null;
      if (p.label) {
        lbl = document.createElement('p');
        lbl.className = 'op-lbl';
        lbl.textContent = p.label;
        s.append(lbl);
      }
      box.append(s);
      return { el: s, img, p, at, last, lbl, video: p.film ? p.video : null };
    });
    this.placeSlides();
  }

  // Where things go on this screen: the lantern's picture area, where the bear sits to watch, where the
  // projector's lens is. A tall phone has the pictures above and him below; a wide screen has him on the left.
  layout() {
    const W = innerWidth;
    const H = innerHeight;
    this.W = W;
    this.H = H;
    this.tall = W / H < 0.85;
    this.region = this.tall ? { x: W * 0.06, y: H * 0.115, w: W * 0.88, h: H * 0.5 } : { x: W * 0.34, y: H * 0.11, w: W * 0.6, h: H * 0.72 };
    // the projector is in the booth, off to the right behind her, so the beam passes beside him
    this.lens = this.tall ? { x: W * 1.02, y: H * 0.99 } : { x: W * 0.99, y: H * 1.04 };
    const S = Math.ceil(Math.max(W, H) * 3);
    this.el.style.setProperty('--S', `${S}px`);
    this.S = S;
    // where the bear goes for the lantern (his box, moved and made smaller with a transform)
    const box = $('#bearBox');
    const hadLantern = document.body.classList.contains('op-lantern');
    document.body.classList.remove('op-lantern');
    const r = box.getBoundingClientRect();
    if (hadLantern) document.body.classList.add('op-lantern');
    if (r.width) {
      const want = this.tall ? { x: W * 0.25, y: H * 0.835, h: H * 0.27 } : { x: W * 0.17, y: H * 0.7, h: H * 0.5 };
      const s = clamp(want.h / r.height, 0.3, 1);
      document.body.style.setProperty('--op-tx', `${Math.round(want.x - (r.left + r.width / 2))}px`);
      document.body.style.setProperty('--op-ty', `${Math.round(want.y - (r.top + r.height / 2))}px`);
      document.body.style.setProperty('--op-s', s.toFixed(3));
    }
    if (this.slides) this.placeSlides();
    const c = this.q('.op-motes');
    c.width = Math.round(W);
    c.height = Math.round(H);
    this.lastKey = {};
  }

  aperture(aspect) {
    const R = this.region;
    let w = R.w;
    let h = w / aspect;
    if (h > R.h) {
      h = R.h;
      w = h * aspect;
    }
    return { x: R.x + (R.w - w) / 2, y: R.y + (R.h - h) / 2, w, h };
  }

  placeSlides() {
    for (const s of this.slides) {
      const a = this.aperture(s.p.aspect);
      s.rect = a;
      Object.assign(s.el.style, { left: `${a.x}px`, top: `${a.y}px`, width: `${a.w}px`, height: `${a.h}px` });
    }
  }

  // ------------------------------------------------------------------------------------------------ the ticket
  ticket() {
    const tk = this.q('.op-ticket');
    const stub = this.q('.op-tk-stub');
    let drag = null;
    let gone = false;
    const tear = () => {
      if (gone) return;
      gone = true;
      this.begin();
      navigator.vibrate?.([16, 40, 26]);
      stub.style.transform = '';
      tk.classList.add('torn');
      this.tearSound();
    };
    stub.addEventListener('pointerdown', (e) => {
      if (gone) return;
      stub.setPointerCapture(e.pointerId);
      drag = { y: e.clientY, x: e.clientX, last: 0 };
      tk.classList.add('pulling');
    });
    stub.addEventListener('pointermove', (e) => {
      if (!drag || gone) return;
      const dy = Math.max(0, e.clientY - drag.y);
      const dx = e.clientX - drag.x;
      // the perforations give one by one
      if (dy - drag.last > 11) {
        drag.last = dy;
        navigator.vibrate?.(5);
      }
      stub.style.transform = `translate(${dx * 0.25}px, ${dy * 0.55}px) rotate(${clamp(dx * 0.05 + dy * 0.06, -12, 12)}deg)`;
      if (dy > 78) tear();
    });
    const up = () => {
      if (!drag || gone) return;
      drag = null;
      tk.classList.remove('pulling');
      stub.style.transform = '';
    };
    stub.addEventListener('pointerup', up);
    stub.addEventListener('pointercancel', up);
    // a tap anywhere on the ticket (or Enter) tears it too
    tk.addEventListener('click', () => tear());
    tk.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        tear();
      }
    });
    setTimeout(() => this.el.classList.add('op-hinting'), 2200);
    requestAnimationFrame(() => this.el.classList.add('op-ticket-in'));
  }

  // For ?opening&t=…: a tap to start there (the browser needs one for sound).
  startPrompt() {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'op-from';
    b.textContent = `Start at ${Math.floor(this.seekTo / 60)}:${String(Math.floor(this.seekTo % 60)).padStart(2, '0')}`;
    b.onclick = () => (b.remove(), this.begin(this.seekTo));
    this.el.append(b);
  }

  tearSound() {
    const ctx = this.app.audio?.ctx;
    if (!ctx) return;
    const len = 0.42;
    const buf = ctx.createBuffer(1, Math.round(ctx.sampleRate * len), ctx.sampleRate);
    const d = buf.getChannelData(0);
    let gate = 0;
    for (let i = 0; i < d.length; i++) {
      if (Math.random() < 0.004) gate = 0.4 + Math.random() * 0.6;
      gate *= 0.9993;
      const env = Math.min(1, i / (ctx.sampleRate * 0.02)) * (1 - i / d.length) ** 1.5;
      d[i] = (Math.random() * 2 - 1) * (0.25 + gate) * env;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2600;
    bp.Q.value = 0.7;
    const g = ctx.createGain();
    g.gain.value = 0.35;
    src.connect(bp).connect(g).connect(ctx.destination);
    src.start();
  }

  // ------------------------------------------------------------------------------------------------ playing
  async begin(from = 0) {
    if (this.begun) return;
    this.begun = true;
    this.el.classList.add('op-started');
    // On an iPhone or iPad with the silent switch on, a page's sound is muted unless it says it is something to
    // listen to (as a film is): for the show it says so, and afterwards it goes back to what it was (close()).
    try {
      if (navigator.audioSession && navigator.audioSession.type !== 'playback') {
        this.sessionWas = navigator.audioSession.type;
        navigator.audioSession.type = 'playback';
      }
    } catch {}
    let ctx = null;
    try {
      ctx = await this.app.audio.ensure();
    } catch {}
    // the stub falls away while the last of it loads
    const wait = new Promise((r) => setTimeout(r, from ? 0 : 900));
    const tuning = setTimeout(() => this.el.classList.add('op-tuning'), 2200);
    try {
      // on a slow connection it waits ("The orchestra is tuning…") rather than start without his voice and the
      // music: a show that starts late is better than a silent one; only after a minute and a half does it go on
      await Promise.race([this.loaded, new Promise((_, no) => setTimeout(() => no(new Error('slow')), 90000))]);
    } catch {}
    await wait;
    clearTimeout(tuning);
    this.el.classList.remove('op-tuning');
    if (!this.data) return this.close();
    await this.whenReady();
    let sound = false;
    if (ctx && ctx.state === 'running' && !this.still) {
      try {
        this.playAudio(ctx, from);
        sound = true;
      } catch (e) {
        // (a show without its music is better than no show)
        console.error('opening audio', e);
        for (const s of this.sources) {
          try {
            s.stop();
          } catch {}
        }
        this.sources = [];
      }
    }
    if (!sound) {
      const t0 = performance.now() / 1000 - from;
      this.clock = () => (document.hidden ? this.t : performance.now() / 1000 - t0);
    }
    this.runAt(from);
  }

  // the room and the bear have to be there (the app is still starting up behind the curtain)
  async whenReady() {
    for (let i = 0; i < 200 && !(this.app.bear && this.app.room); i++) await new Promise((r) => setTimeout(r, 50));
    this.bear = this.app.bear;
    this.room = this.app.room;
    // no pastimes or wandering off to his furniture in the middle of his own show
    this.bear?.setOnStage?.(true);
    // on a second showing the frame is already there: it waits for the photo to arrive again
    this.room?.setOpeningFrame?.(this.frameData(), { hidden: true });
    this.bear?.interrupt?.();
  }

  frameData() {
    return this.finale ? { url: this.finale.url, aspect: this.finale.aspect } : null;
  }

  playAudio(ctx, from) {
    const t0 = ctx.currentTime + 0.12 - from;
    this.t0 = t0;
    this.ctx = ctx;
    this.clock = () => ctx.currentTime - t0;
    // the music (the waltz, and from the lantern on their song, if there is one) all goes through one gain,
    // which steps back while he talks
    const g = ctx.createGain();
    g.gain.value = 0.9;
    g.connect(ctx.destination);
    this.scoreGain = g;
    // a fade from show time a to b; one already under way (starting part-way through) picks up where it is
    const fadeAt = (gain, a, b, from2, to2) => {
      const now = ctx.currentTime;
      const ta = t0 + a;
      const tb = t0 + b;
      if (tb <= now) return gain.setValueAtTime(to2, now);
      if (ta < now) {
        gain.setValueAtTime(from2 + (to2 - from2) * ((now - ta) / (tb - ta)), now);
        return gain.linearRampToValueAtTime(to2, tb);
      }
      gain.setValueAtTime(from2, ta);
      gain.linearRampToValueAtTime(to2, tb);
    };
    const songIn = SONG_IN;
    const songOut = this.end;
    if (this.score) {
      const src = ctx.createBufferSource();
      src.buffer = this.score;
      const swap = ctx.createGain();
      src.connect(swap).connect(g);
      // with their song, the waltz gives way to it as the lights go down for the lantern
      if (this.song) {
        swap.gain.value = 1;
        fadeAt(swap.gain, songIn - 1.4, songIn + 1.0, 1, 0);
      }
      src.start(t0 + Math.max(0, from), Math.max(0, from));
      this.sources.push(src);
    }
    if (this.song && from < songOut) {
      const src = ctx.createBufferSource();
      src.buffer = this.song;
      const sg = ctx.createGain();
      sg.gain.value = 0;
      src.connect(sg).connect(g);
      fadeAt(sg.gain, songIn, songIn + 2.2, 0, 1);
      fadeAt(sg.gain, songOut - 3.2, songOut, 1, 0);
      const start = Math.max(from, songIn);
      src.start(t0 + start, Math.max(0, this.songAt + (start - songIn)));
      src.stop(t0 + songOut + 0.2);
      this.sources.push(src);
    }
    {
      // the music steps back while he talks
      for (const l of this.lines) {
        if (!l.buf || l.at < from) continue;
        const a = t0 + l.at;
        g.gain.setTargetAtTime(0.42, a - 0.3, 0.12);
        g.gain.setTargetAtTime(0.9, a + l.dur + 0.15, 0.35);
      }
    }
    for (const l of this.lines) {
      if (!l.buf || l.at < from) continue;
      const src = ctx.createBufferSource();
      src.buffer = l.buf;
      src.connect(this.app.audio.out);
      src.start(t0 + l.at);
      this.sources.push(src);
      this.app.audio.sources?.add(src);
      src.onended = () => this.app.audio.sources?.delete(src);
    }
    // the message, in its own voice (not through his: his mouth does not move to it), the music stepping back
    const C = this.cc || {};
    if (this.message && C.msg !== undefined && from < C.msg + this.message.duration) {
      const src = ctx.createBufferSource();
      src.buffer = this.message;
      const mg = ctx.createGain();
      mg.gain.value = 1;
      src.connect(mg).connect(ctx.destination);
      const start = Math.max(from, C.msg);
      src.start(t0 + start, start - C.msg);
      this.sources.push(src);
      g.gain.setTargetAtTime(0.3, t0 + Math.max(start, C.msg - 0.4), 0.2);
      g.gain.setTargetAtTime(0.9, t0 + C.msg + this.message.duration + 0.2, 0.5);
    }
    this.theatreSounds(ctx, from, fadeAt);
  }

  // The house before the lights go down, the curtain, the projector and the applause: a little of the hall's
  // echo on all of it.
  theatreSounds(ctx, from, fadeAt) {
    const S = this.sfx;
    if (!S) return;
    const t0 = this.t0;
    const C = this.cc;
    const fx = ctx.createGain();
    fx.gain.value = 1;
    fx.connect(ctx.destination);
    try {
      // (a convolver's buffer has to be at the context's own rate, so this one is made now)
      const cv = ctx.createConvolver();
      cv.buffer = SFX.hall(ctx, 1.6);
      const wet = ctx.createGain();
      wet.gain.value = 0.28;
      fx.connect(cv).connect(wet).connect(ctx.destination);
    } catch {}
    this.fx = fx;
    // a sound at show time `at` (if that has passed, from where it would be now)
    const play = (buf, at, { gain = 1, rate = 1, loop = false, until = null } = {}) => {
      if (!buf) return null;
      const stop = until ?? at + buf.duration / rate;
      if (stop <= from) return null;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rate;
      src.loop = loop;
      const g = ctx.createGain();
      g.gain.value = gain;
      src.connect(g).connect(fx);
      const start = Math.max(at, from);
      const off = (start - at) * rate;
      src.start(t0 + start, loop ? off % buf.duration : off);
      if (until !== null) src.stop(t0 + until);
      this.sources.push(src);
      return g;
    };
    // the house murmuring, and hushing as the lights go down
    const m = play(S.murmur, -0.3, { gain: 0.5, until: 3.8 });
    if (m) fadeAt(m.gain, 0.5, 3.6, 0.5, 0);
    // the curtain, each time it moves
    for (const at of [CUE.curtain, C.close, C.open, C.card - 0.3, C.rise]) play(S.whoosh, at, { gain: 0.3, rate: 0.42 });
    // the projector: its motor while the lantern is lit, the carrier dropping each slide into place
    const mo = play(S.motor, CUE.beam - 0.2, { gain: 0, loop: true, until: CUE.lift + 0.8 });
    if (mo) {
      fadeAt(mo.gain, CUE.beam - 0.2, CUE.beam + 0.6, 0, 0.07);
      fadeAt(mo.gain, CUE.lift - 0.4, CUE.lift + 0.7, 0.07, 0);
    }
    play(S.clunk, CUE.beam - 0.3, { gain: 0.2, rate: 1.5 });
    for (const o of this.order || []) play(S.clunk, o.at - 0.12, { gain: 0.3 });
    // the applause: as the curtain closes, swelling for each bow, dying away before the last curtain
    const a = play(S.applause, C.close - 0.3, { gain: 0.55 });
    if (a) {
      for (const b of [C.bow, C.bow2]) {
        fadeAt(a.gain, b - 0.2, b + 0.5, 0.55, 0.75);
        fadeAt(a.gain, b + 1.8, b + 3.0, 0.75, 0.55);
      }
    }
  }

  // One of the theatre's sounds, now (a rose thrown).
  blip(buf, gain = 0.2, rate = 1) {
    const ctx = this.ctx;
    if (!buf || !ctx || !this.fx) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(g).connect(this.fx);
    src.start();
  }

  // A little tap on her phone at the big moments (where the phone can).
  buzz(p) {
    if (this.still) return;
    try {
      navigator.vibrate?.(p);
    } catch {}
  }

  runAt(from) {
    // everything before `from` has happened already: no flurry of gestures, just the state of things then
    for (const [t, id] of this.events()) if (t < from) this.fired.add(id);
    this.settle(from);
    if (this.still) {
      this.t = from;
      this.frame(from);
      // a few frames, so the bear and the room catch up
      let n = 0;
      const again = () => (this.frame(from), ++n < 90 && requestAnimationFrame(again));
      requestAnimationFrame(again);
      return;
    }
    const loop = () => {
      if (!this.active) return;
      this.raf = requestAnimationFrame(loop);
      const t = this.clock();
      this.t = t;
      this.frame(t);
      if (t >= this.end) this.close();
    };
    loop();
  }

  // ------------------------------------------------------------------------------------------------ the bear
  // [time, id, what happens]
  events() {
    if (this._events) return this._events;
    const L = this.L || {};
    const b = () => this.bear;
    const mood = (m, hold = 7000) => () => b()?.setMood(m, hold);
    const at = (id, d = 0) => (L[id] ? L[id].at + d : null);
    const end = (id, d = 0) => (L[id] ? L[id].at + L[id].dur + d : null);
    const C = this.cc || {};
    const bowAt = L.intro?.phrase ? Math.max(0.6, L.intro.phrase - 0.25) : Math.max(1.2, (L.intro?.dur || 4) * 0.42);
    const list = [
      [CUE.curtain + 0.3, 'z-curtain', () => this.buzz([14, 70, 14])],
      [CUE.beam, 'z-beam', () => this.buzz([6, 60, 6, 60, 12])],
      [CUE.stir, 'stir', () => b()?.act('yawn')],
      [CUE.wake, 'wake', () => ((this.mode = 'idle'), b()?.setMode('idle'), b()?.setMood('surprised', 2600), this.look(0, -0.05))],
      [at('wake'), 'l-wake', mood('surprised', 3000)],
      [at('hello'), 'l-hello', () => (b()?.setMood('happy', 4000), b()?.act('wave'))],
      [at('intro', 0.3), 'l-intro', mood('proud', 6000)],
      // "At your service": a bow (as that last phrase of his line starts, where his recording says it does)
      [at('intro', bowAt), 'l-bow', () => b()?.act('bow')],
      [at('intro', bowAt + 2.7), 'l-intro2', () => b()?.burst?.('sparkle', 8)],
      // "made me": a paw on his heart
      [at('made'), 'l-made', mood('love', 0)],
      [at('made', Math.min(1.4, (L.made?.dur || 4) * 0.3)), 'l-heart', () => b()?.act('heart')],
      [at('lights'), 'l-lights', mood('excited', 5000)],
      [end('lights', -0.9), 'l-clap', () => b()?.act('clap')],
      // once the follow spot has gone, he moves to the front row to watch with her
      [(this.dark || 41) + 0.9, 'up', () => ((this.gaze = 'screen'), document.body.classList.add('op-lantern'), b()?.setMood('curious', 3000))],
      [CUE.slides + 1.2, 's1', mood('love', 4000)],
      [Math.max((this.slotAt?.('03_adventure_b') ?? 54) + 1.6, end('memA', 0.15) ?? 0), 's3', () => (b()?.act('giggle'), b()?.setMood('happy', 4000))],
      [at('memA'), 'l-memA', () => ((this.gaze = 'her'), b()?.setMood('love', 0))],
      [end('memA', 0.2), 'l-memA2', () => (this.gaze = 'screen')],
      [(this.slotAt?.('06_milestone') ?? 67.5) + 1.0, 's6', () => b()?.act('nod')],
      [at('memB'), 'l-memB', () => ((this.gaze = 'her'), b()?.setMood('love', 0))],
      [end('memB', 0.2), 'l-memB2', () => (this.gaze = 'screen')],
      [CUE.lift, 'lift', () => ((this.gaze = 'frame'), document.body.classList.remove('op-lantern'), this.room?.setOpeningFrame?.(this.frameData(), { hidden: true }))],
      [CUE.land - 0.25, 'land0', () => this.room?.showOpeningFrame?.()],
      [CUE.land, 'land', () => (this.landed(), this.buzz([30, 60, 50]), b()?.setMood('proud', 4000), b()?.burst?.('sparkle', 10))],
      [at('frame', 1.4), 'l-frame', () => (this.gaze = 'her')],
      [at('welcome'), 'l-welcome', () => ((this.gaze = 'her'), b()?.setMood('love', 0))],
      [at('welcome', 1.3), 'l-hug', () => b()?.act('hug')],
      [at('welcome', 2.6), 'l-hearts', () => b()?.burst?.('heart', 8)],
      // the curtain call: bows, a wave, roses from the stalls, a paw on his heart for her
      [C.close ?? null, 'cc-close', () => ((this.gaze = 'her'), b()?.setMood('happy', 6000))],
      [C.bow ?? null, 'cc-bow', () => (b()?.act('bow'), this.buzz(18))],
      [C.bow != null ? C.bow + 0.7 : null, 'cc-roses', () => this.audienceRoses(3)],
      [C.wave ?? null, 'cc-wave', () => (b()?.act('wave'), b()?.setMood('excited', 3000))],
      [C.bow2 ?? null, 'cc-bow2', () => (b()?.act('bow'), this.buzz(18))],
      [C.bow2 != null ? C.bow2 + 0.5 : null, 'cc-roses2', () => this.audienceRoses(2)],
      [C.bow2 != null ? C.bow2 + 2.8 : null, 'cc-heart', () => (b()?.setMood('love', 5000), b()?.act('heart'))],
      [C.msg ?? null, 'cc-msg', () => this.data?.message?.text && this.say({ text: this.data.message.text, dur: this.message?.duration || 6, buf: null })],
      [this.outro || CUE.outro, 'outro', () => this.outroNow()],
      [(this.end || CUE.end) - 1.2, 'rest', () => ((this.gaze = null), b()?.setMood('happy', 5000), b()?.lookAt?.(null))],
    ].filter((e) => e[0] !== null && e[0] !== undefined);
    // the lines, each on its own clock (the bear's mouth follows the sound by itself)
    for (const l of this.lines || []) list.push([l.at, `say-${l.id}`, () => this.say(l)]);
    if (this.L) this._events = list.sort((a, b2) => a[0] - b2[0]);
    return list;
  }

  // The state of the bear at time t without replaying every gesture (for starting part-way through).
  settle(t) {
    const b = this.bear;
    if (!b) return;
    this.mode = t < CUE.wake ? 'sleepy' : 'idle';
    b.setMode(this.mode);
    if (t >= (this.dark || 41) + 0.9 && t < CUE.lift) {
      this.gaze = 'screen';
      document.body.classList.add('op-lantern');
    }
    if (t >= CUE.lift) this.gaze = t >= CUE.land ? 'her' : 'frame';
    if (t >= CUE.land - 0.25) this.room?.showOpeningFrame?.();
    if (t >= this.outro) this.outroNow();
    const l = (this.lines || []).find((x) => t >= x.at && t < x.at + x.dur);
    if (l) this.say({ ...l, dur: l.at + l.dur - t, buf: null });
  }

  look(x, y) {
    this.bear?.lookAt?.(x, y);
  }

  say(l) {
    const sur = this.q('.op-sur');
    sur.textContent = l.text;
    sur.classList.add('on');
    clearTimeout(this.surT);
    if (!this.still) this.surT = setTimeout(() => sur.classList.remove('on'), Math.max(1200, l.dur * 1000 + 350));
    // while a line plays, the app's own loop moves his mouth with it (audio.js counts it as playing)
    if (l.buf && this.ctx && this.app.audio) this.app.audio.nextTime = Math.max(this.app.audio.nextTime || 0, this.t0 + l.at + l.dur);
  }

  // Once the photo is in its frame it stays there, here and on her other devices.
  landed() {
    this.sparkle();
    if (this.preview) return;
    try {
      localStorage.setItem(SEEN, new Date().toISOString());
    } catch {}
    api('/api/opening/framed', {}).catch(() => {});
  }

  // ------------------------------------------------------------------------------------------------ drawing
  // a style, only when it changed (key: 'property|which')
  set(el, key, value) {
    if (this.lastKey[key] === value) return;
    this.lastKey[key] = value;
    el.style.setProperty(key.split('|')[0], value);
  }

  frame(t) {
    const q = this.q;
    // (read before anything is written this frame)
    const box = $('#bearBox').getBoundingClientRect();
    // what happens now
    for (const [at, id, fn] of this.events()) {
      if (at > t) break;
      if (this.fired.has(id)) continue;
      this.fired.add(id);
      try {
        fn();
      } catch (e) {
        console.error('opening', id, e);
      }
    }
    const st = this.app.world?.stage;
    st?.wake?.(1500);

    // the curtain: closed, then gathered to the sides; it closes again for the curtain call and opens for his
    // bows, closes a last time for the card, and then the whole theatre melts away and it is just his room
    const C = this.cc || {};
    const shut = Math.max(
      1 - ease(smooth(CUE.curtain, CUE.open, t)),
      C.close ? ease(smooth(C.close, C.close + 2.4, t)) * (1 - ease(smooth(C.open, C.open + 2.2, t))) : 0,
      C.card ? ease(smooth(C.card - 0.3, C.card + 2.0, t)) * (1 - ease(smooth(C.rise, C.rise + 2.4, t))) : 0,
    );
    const out = C.rise ? smooth(C.rise + 0.3, C.rise + 3.2, t) : smooth(CUE.lightsUp, CUE.lightsUp + 2.8, t);
    const gather = 1 - 0.86 * (1 - shut);
    this.set(q('.op-cur.l'), 'transform|l', `translateX(${(-out * 30).toFixed(2)}%) scaleX(${gather.toFixed(4)})`);
    this.set(q('.op-cur.r'), 'transform|r', `translateX(${(out * 30).toFixed(2)}%) scaleX(${gather.toFixed(4)})`);
    this.set(q('.op-val'), 'transform|v', `translateY(${(-out * 150).toFixed(1)}%)`);
    // the house lights go down; a spotlight on the curtain for the titles
    const wash = t < 0 ? 1 : 1 - 0.8 * smooth(0, 2.6, t);
    this.set(this.el, '--wash', wash.toFixed(3));
    const spot = smooth(CUE.spot, CUE.spot + 1.0, t) * (1 - smooth(CUE.curtain + 0.4, CUE.open, t));
    this.set(q('.op-cspot'), 'opacity|cs', spot.toFixed(3));
    const foot = t < 0 ? 0.5 : (0.5 + 0.5 * smooth(0, 2, t)) * (1 - 0.6 * smooth(this.dark || 41, (this.dark || 41) + 1.5, t)) * (1 - 0.5 * smooth(CUE.slides, CUE.slides + 2, t)) * (1 + 0.8 * smooth(CUE.lightsUp, CUE.lightsUp + 3, t)) * (1 - out);
    this.set(q('.op-foot'), 'opacity|ft', clamp(foot, 0, 1).toFixed(3));
    // the titles
    const tOn = (id, a) => q(id).classList.toggle('on', t >= a && t < CUE.titlesOut);
    tOn('.op-t1', CUE.presents);
    tOn('.op-t2', CUE.title);
    tOn('.op-t3', CUE.starring);
    tOn('.op-t4', CUE.front);

    // the stage: dark but for a spotlight on him; darker for the lantern; the room lights up at the end
    let fx = box.left + box.width / 2;
    let fy = box.top + box.height * 0.42;
    // (while the camera looks at his shelf, the light is on the frame)
    const la = this.lookA || 0;
    const fr = la > 0 ? this.frameRect() : null;
    if (fr) {
      fx += (fr.x + fr.w / 2 - fx) * la;
      fy += (fr.y + fr.h / 2 - fy) * la;
    }
    // (for the curtain call the stage is a stage again: the edges dark, a wide warm light on him)
    const cc = C.close ? smooth(C.close + 1.0, C.open, t) * (1 - smooth(C.rise, C.rise + 2.6, t)) : 0;
    const darkA = Math.max(t < CUE.lightsUp ? 1 : 1 - smooth(CUE.lightsUp, CUE.lightsUp + 4, t), 0.62 * cc);
    this.set(q('.op-dark'), 'opacity|d', darkA.toFixed(3));
    this.set(q('.op-dark'), 'transform|d', `translate(${Math.round(fx - this.S / 2)}px, ${Math.round(fy - this.S / 2)}px)`);
    const lantern = smooth(this.dark || 41, (this.dark || 41) + 2.2, t) * (1 - cc);
    const hole = Math.max(60, box.width * (0.62 - 0.22 * lantern + 0.12 * cc));
    this.set(q('.op-dark'), '--h1', `${Math.round(hole * 0.5)}px`);
    this.set(q('.op-dark'), '--h2', `${Math.round(hole * 1.25)}px`);
    this.set(q('.op-dark'), '--ha', (0.05 + 0.4 * lantern).toFixed(3));
    // the follow spot's warm pool on him, while he is on his own on stage, and for his bows
    const follow = Math.min(1, smooth(CUE.open - 0.6, CUE.open + 0.8, t) * (1 - smooth(this.dark || 41, (this.dark || 41) + 1.4, t)) + 0.9 * cc);
    this.set(q('.op-pool'), 'opacity|f', follow.toFixed(3));
    if (follow > 0) {
      const d = Math.round(hole * 2.7);
      this.set(q('.op-pool'), 'width|f', `${d}px`);
      this.set(q('.op-pool'), 'height|f', `${d}px`);
      this.set(q('.op-pool'), 'transform|f', `translate(${Math.round(fx - d / 2)}px, ${Math.round(fy - d / 2)}px)`);
    }

    // the magic lantern
    this.lanternFrame(t);
    // the camera's close look at the frame, and its glow
    this.closeLook(t);
    this.glow(t);

    // his eyes: on the pictures with her, on her when he talks to her, on the frame when it arrives
    if (this.gaze && performance.now() - this.gazeAt > 1300) {
      this.gazeAt = performance.now();
      const b = this.bear;
      if (this.gaze === 'her') b?.lookAt?.(0, -0.05);
      else {
        const p = this.gaze === 'frame' ? this.frameRect() : this.current?.rect;
        if (p) b?.lookAtPoint?.(p.x + p.w / 2, p.y + p.h / 2);
      }
    }
    // the curtain call's card, the hint about the roses, and the roses going with the theatre
    if (C.card) {
      q('.op-card').classList.toggle('on', t >= C.card + 1.2 && t < C.rise + 0.4);
      q('.op-rosehint').classList.toggle('on', t >= C.open + 1.4 && t < C.card - 0.6 && !this.herRoses);
      this.set(q('.op-roses'), 'opacity|ro', (1 - out).toFixed(3));
    }
    this.set(q('.op-skip'), 'opacity|sk', t > 1.5 && t < this.outro && !this.still ? '1' : '0');
  }

  // ------------------------------------------------------------------------------------------------ roses
  // A rose thrown from the stalls (at screen x) onto the stage at his feet. hers: she threw it (a tap).
  throwRose(x, hers = false) {
    if (!this.active) return;
    const box = $('#bearBox').getBoundingClientRect();
    const W = innerWidth;
    const H = innerHeight;
    const cx = box.left + box.width / 2;
    const floor = box.top + box.height * 0.97;
    const spread = Math.max(90, box.width * 0.8);
    const lx = clamp(cx + (x - cx) * 0.3 + (Math.random() - 0.5) * spread, 30, W - 30);
    const ly = floor + (Math.random() - 0.35) * Math.min(44, box.height * 0.09);
    const sx = clamp(x + (Math.random() - 0.5) * 80, 0, W);
    const sy = H + 60;
    // a high arc (a quadratic curve through its control point)
    const apex = Math.min(ly, sy) - (0.16 + Math.random() * 0.14) * H;
    const qx = (sx + lx) / 2;
    const qy = 2 * apex - (sy + ly) / 2;
    const scale = clamp((box.height * 0.3) / 64, 0.5, 1.7);
    const side = Math.random() < 0.5 ? -1 : 1;
    const lie = side * (72 + Math.random() * 30);
    const spin = lie + side * 360 * (1 + Math.round(Math.random()));
    const el = document.createElement('i');
    el.className = 'op-rose';
    el.innerHTML = ROSE;
    this.q('.op-roses').append(el);
    const frames = [];
    for (let i = 0; i <= 14; i++) {
      const u = i / 14;
      const px = (1 - u) ** 2 * sx + 2 * u * (1 - u) * qx + u * u * lx;
      const py = (1 - u) ** 2 * sy + 2 * u * (1 - u) * qy + u * u * ly;
      const r = -side * 20 + (spin + side * 20) * u;
      const s = scale * (1.5 - 0.5 * u);
      frames.push({ transform: `translate(${(px - 20).toFixed(1)}px, ${(py - 26).toFixed(1)}px) rotate(${r.toFixed(1)}deg) scale(${s.toFixed(3)})` });
    }
    // a little bounce as it lands
    const end = (dy, r) => `translate(${(lx - 20).toFixed(1)}px, ${(ly - 26 + dy).toFixed(1)}px) rotate(${(lie + r).toFixed(1)}deg) scale(${scale.toFixed(3)})`;
    frames.push({ transform: end(-7, side * 6) }, { transform: end(0, 0) });
    const dur = 950 + Math.random() * 250;
    el.animate(frames, { duration: dur, easing: 'linear', fill: 'forwards' });
    this.blip(this.sfx?.whoosh, hers ? 0.2 : 0.1, 0.85 + Math.random() * 0.35);
    setTimeout(() => this.roseLanded(hers), dur * 0.9);
    // (not too many on the stage)
    const all = this.q('.op-roses').children;
    if (all.length > 30) all[0].remove();
  }

  roseLanded(hers) {
    if (!this.active || !hers) return;
    this.buzz(8);
    const b = this.bear;
    this.herRoses = (this.herRoses || 0) + 1;
    const now = performance.now();
    if (this.herRoses === 1) {
      b?.setMood?.('love', 5000);
      b?.burst?.('heart', 6);
    } else if (now - (this.roseAt || 0) > 1200) b?.burst?.('heart', 2);
    this.roseAt = now;
  }

  // the rest of the audience throwing theirs
  audienceRoses(n) {
    if (this.still) return;
    for (let i = 0; i < n; i++) setTimeout(() => this.throwRose(innerWidth * (0.12 + 0.76 * Math.random())), i * 280 + Math.random() * 160);
  }

  lanternFrame(t) {
    const q = this.q;
    if (!this.slides) return;
    // the beam: it stutters on with the projector, and goes out as the last photo lifts away
    let beam = smooth(CUE.beam, CUE.beam + 0.25, t) * (1 - smooth(CUE.lift, CUE.lift + 0.8, t));
    if (t > CUE.beam && t < CUE.beam + 0.9) beam *= 0.55 + 0.45 * Math.sign(Math.sin(t * 47));
    const flick = 0.93 + 0.07 * noise(t * 6, 1);
    this.set(q('.op-beamw'), 'opacity|b', (0.85 * beam * flick).toFixed(3));
    // which slide is showing (the one fading in counts once it is half there)
    let cur = null;
    for (const s of this.slides) {
      const next = this.slides[this.slides.indexOf(s) + 1];
      const vin = smooth(s.at - 0.2, s.at + DISSOLVE, t);
      const vout = s.last ? 0 : smooth(next.at - 0.2, next.at + DISSOLVE, t);
      let o = vin * (1 - vout);
      if (o > 0.5 || (!cur && o > 0)) cur = s;
      const life = clamp((t - s.at) / ((this.slideLen || 4.5) + DISSOLVE + (s.last ? 4 : 0)));
      const zoom = 1.03 + 0.09 * life;
      let tf = `scale(${zoom.toFixed(4)})`;
      let boxTf = `translate(${(0.6 * noise(t * 5, 3)).toFixed(2)}px, ${(0.6 * noise(t * 5, 7)).toFixed(2)}px)`;
      let radius = '12px';
      if (s.last && t >= CUE.fly) {
        // the last photo lifts out of the beam and flies to its frame
        const target = this.frameRect();
        const k = ease(smooth(CUE.fly, CUE.land, t));
        if (target) {
          const a = s.rect;
          const x = a.x + (target.x - a.x) * k;
          const y = a.y + (target.y - a.y) * k - Math.sin(Math.PI * k) * this.H * 0.06;
          const sx = (a.w + (target.w - a.w) * k) / a.w;
          const sy = (a.h + (target.h - a.h) * k) / a.h;
          boxTf = `translate(${(x - a.x).toFixed(1)}px, ${(y - a.y).toFixed(1)}px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
          tf = `scale(${(zoom + (1 - zoom) * k).toFixed(4)})`;
          radius = `${(12 / Math.max(0.05, sx)).toFixed(1)}px`;
        }
        o = 1 - smooth(CUE.land, CUE.land + 0.45, t);
      }
      this.set(s.el, `opacity|o${s.p.id}`, o.toFixed(3));
      // the handwritten label comes up a moment after its picture
      if (s.lbl) s.lbl.classList.toggle('on', o > 0.5 && t >= s.at + 0.9 && !(s.last && t >= CUE.lift));
      if (s.video) this.reel(s, t, o);
      if (o > 0) {
        this.set(s.el, `transform|t${s.p.id}`, boxTf);
        this.set(s.img, `transform|i${s.p.id}`, tf);
        this.set(s.el, `border-radius|r${s.p.id}`, radius);
        this.set(s.el, `--lit|${s.p.id}`, (s.last && t >= CUE.lift ? 1 : flick).toFixed(3));
      }
    }
    this.current = cur;
    // the beam's shape follows the picture (and moves with it as one dissolves into the next)
    if (beam > 0 && cur) {
      const r = cur.rect;
      const L = this.lens;
      const key = `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.w)},${Math.round(r.h)}`;
      if (key !== this.beamKey) {
        this.beamKey = key;
        const bm = q('.op-beam');
        this.set(bm, 'clip-path|b', `polygon(${L.x - 7}px ${L.y}px, ${r.x}px ${r.y + r.h}px, ${r.x}px ${r.y}px, ${r.x + r.w}px ${r.y}px, ${r.x + r.w}px ${r.y + r.h}px, ${L.x + 7}px ${L.y}px)`);
        // brightest at the lens, thinning out toward the picture, with faint shafts of light through the dust
        const d = Math.round(Math.hypot(r.x + r.w / 2 - L.x, r.y + r.h / 2 - L.y));
        const at = `${Math.round(L.x)}px ${Math.round(L.y)}px`;
        bm.style.background = `repeating-conic-gradient(from 0deg at ${at}, rgba(255, 242, 214, .08) 0deg .7deg, rgba(255, 242, 214, 0) .7deg 2.1deg), radial-gradient(circle at ${at}, rgba(255, 238, 200, .36), rgba(255, 228, 176, .1) ${Math.round(d * 0.45)}px, rgba(255, 226, 172, .035) ${d}px)`;
      }
      this.motes(t, r, beam);
    } else if (this.motesOn) this.motes(t, null, 0);
  }

  // The film: it runs while its slide is up, in step with the show's clock, and holds its last frame.
  reel(s, t, o) {
    const v = s.video;
    const want = clamp(t - (s.at - 0.2), 0, Math.max(0, (v.duration || 4.6) - 0.06));
    if (o <= 0 || this.still) {
      if (!v.paused) v.pause();
      if (this.still && o > 0 && Math.abs(v.currentTime - want) > 0.05) v.currentTime = want;
      return;
    }
    if (Math.abs(v.currentTime - want) > 0.3) v.currentTime = want;
    if (v.paused && want < (v.duration || 4.6) - 0.1) v.play().catch(() => {});
    // the old projector's flicker
    this.set(s.el, '--fl', (0.04 + 0.1 * Math.max(0, noise(t * 14, 11))).toFixed(3));
  }

  // The camera's close look at the frame on his shelf as the photo arrives, then back to him.
  closeLook(t) {
    const st = this.app.world?.stage;
    if (!st?.focusOn) return;
    const back = Math.max(CUE.land + 3.6, (this.L?.welcome?.at ?? CUE.land + 6.4) - 2.6);
    const a = ease(smooth(CUE.lift + 0.6, CUE.land - 0.35, t)) * (1 - ease(smooth(back, back + 2.4, t)));
    this.lookA = a;
    if (a <= 0.0005) {
      if (this.looking) {
        this.looking = false;
        st.focusOn(null);
      }
      return;
    }
    const ph = this.app.world?.room?.openingPhoto?.();
    if (!ph) return;
    this.looking = true;
    this._p ||= new ph.position.constructor();
    ph.getWorldPosition(this._p);
    st.focusOn({ point: this._p, size: this.tall ? 0.3 : 0.36, amount: a, rise: 0.16 });
  }

  // A warm glow around the frame as the photo settles into it.
  glow(t) {
    const g = this.q('.op-glow');
    const k = smooth(CUE.land - 0.25, CUE.land + 0.35, t) * (1 - smooth(CUE.land + 1.2, CUE.land + 3.6, t));
    this.set(g, 'opacity|g', k.toFixed(3));
    if (k <= 0) return;
    const r = this.frameRect();
    if (!r) return;
    const size = Math.max(r.w, r.h) * (2.6 + 0.5 * k);
    this.set(g, 'transform|g', `translate(${Math.round(r.x + r.w / 2 - size / 2)}px, ${Math.round(r.y + r.h / 2 - size / 2)}px)`);
    this.set(g, 'width|g', `${Math.round(size)}px`);
    this.set(g, 'height|g', `${Math.round(size)}px`);
  }

  // Dust in the beam.
  motes(t, r, k) {
    const c = this.q('.op-motes');
    const x = c.getContext('2d');
    x.clearRect(0, 0, c.width, c.height);
    this.motesOn = k > 0;
    if (!r || k <= 0) return;
    const L = this.lens;
    this.dust ||= Array.from({ length: 46 }, (_, i) => ({ u: Math.random(), v: Math.random(), s: 0.6 + Math.random() * 1.6, p: Math.random() * 7, w: 0.004 + Math.random() * 0.012, i }));
    x.globalCompositeOperation = 'lighter';
    for (const d of this.dust) {
      // somewhere along the beam (v: 0 at the lens, 1 at the picture), drifting slowly
      const v = (d.v + t * d.w) % 1;
      const u = (d.u + 0.04 * Math.sin(t * 0.3 + d.p)) % 1;
      const vv = 0.18 + 0.78 * v;
      const px = L.x + (r.x + u * r.w - L.x) * vv;
      const py = L.y + (r.y + r.h * (0.15 + 0.85 * u) - L.y) * vv;
      const a = k * (0.25 + 0.35 * Math.max(0, Math.sin(t * 1.3 + d.p))) * (1 - Math.abs(v - 0.5) * 1.4);
      if (a <= 0.01) continue;
      x.fillStyle = `rgba(255,232,190,${a.toFixed(3)})`;
      x.beginPath();
      x.arc(px, py, d.s, 0, Math.PI * 2);
      x.fill();
    }
  }

  // Where the frame on his shelf is on screen right now (the photo's own surface).
  frameRect() {
    const w = this.app.world;
    const ph = w?.room?.openingPhoto?.();
    if (ph && w.stage) {
      const g = ph.geometry.parameters;
      const xs = [];
      const ys = [];
      for (const [a, b] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        const v = ph.localToWorld(new ph.position.constructor((a * g.width) / 2, (b * g.height) / 2, 0));
        const p = w.stage.project(v);
        xs.push(p.x);
        ys.push(p.y);
      }
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    }
    const img = document.querySelector('#keepsakes .ks-photo img');
    const r = img?.getBoundingClientRect();
    return r?.width ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
  }

  sparkle() {
    const r = this.frameRect();
    if (!r) return;
    for (let i = 0; i < 14; i++) {
      const s = document.createElement('i');
      s.className = 'op-spark';
      const a = (i / 14) * Math.PI * 2 + Math.random() * 0.4;
      const d = 30 + Math.random() * 46;
      s.style.left = `${r.x + r.w / 2}px`;
      s.style.top = `${r.y + r.h / 2}px`;
      s.style.setProperty('--dx', `${Math.cos(a) * d}px`);
      s.style.setProperty('--dy', `${Math.sin(a) * d}px`);
      s.style.animationDelay = `${Math.random() * 0.12}s`;
      this.el.append(s);
      setTimeout(() => s.remove(), 1600);
    }
  }

  // ------------------------------------------------------------------------------------------------ ending
  outroNow() {
    this.el.classList.add('op-outro');
    this.restoreUI();
  }

  restoreUI() {
    if (this.uiBack) return;
    this.uiBack = true;
    document.body.classList.remove('op-lantern');
    document.body.classList.add('op-fadein');
    document.body.classList.remove('opening');
    requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add('op-go')));
    setTimeout(() => document.body.classList.remove('op-fadein', 'op-go'), 1800);
  }

  skip() {
    if (!this.active) return;
    this.room?.setOpeningFrame?.(this.frameData(), { hidden: true });
    this.room?.showOpeningFrame?.();
    if (!this.fired.has('land')) {
      this.fired.add('land');
      this.landed();
    }
    this.mode = null;
    this.bear?.setMood?.('happy', 4000);
    this.close(true);
  }

  close(quick = false) {
    if (!this.active) return;
    this.active = false;
    try {
      if (this.sessionWas !== undefined) navigator.audioSession.type = this.sessionWas;
    } catch {}
    // a few quiet minutes with him afterwards: no notes or offers popping up (notices.js waits)
    if (this.begun) this.app.quietUntil = performance.now() + QUIET_AFTER;
    cancelAnimationFrame(this.raf);
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {}
    }
    if (this.app.audio && this.ctx) this.app.audio.nextTime = this.ctx.currentTime;
    removeEventListener('resize', this.onResize);
    if (this.looking) this.app.world?.stage?.focusOn?.(null);
    this.film?.video?.pause?.();
    this.restoreUI();
    this.el.classList.add('op-closing');
    setTimeout(() => this.el.remove(), quick ? 700 : 400);
    this.bear?.lookAt?.(null);
    this.bear?.setOnStage?.(false);
    if (this.app.opening === this) this.app.opening = null;
    if (window.__opening === this) window.__opening = null;
  }
}
