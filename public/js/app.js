// The app: wires the bear's body to its voice, the live conversation, typed chat, the camera, and the
// workshop/skills/journal screens.
import { Bear } from './bear.js';
import { Audio } from './audio.js';
import { $, $$, esc, api, streamPost, toast, wireSheets, openSheet, sleep, firstName, lockSays } from './ui.js';
import { Skills } from './skills-ui.js';
import { Workshop } from './workshop.js';
import { Panels } from './panels.js';
import { setupPip } from './pip.js';
import { Room } from './room.js';
import { Notices } from './notices.js';
import { SelfWork } from './self-ui.js';
import { hydrateIcons } from './icons.js';
import { pickMode } from './turns.js';
import { Wake } from './wake.js';
import { createSenses } from './senses/senses.js';
import { setupLock } from './passkeys-ui.js';
import { openShared } from './share-ui.js';
import { setupWarmVoice } from './voice-warm.js';
import { initTalk } from './talk-ui.js';
import { renderMedia, remember as rememberMedia, openViewer, listChanged } from './media-ui.js';
import { cardOptions } from './cards.js';
import { plainText, spokenText } from './speech-text.js';
import { speechPieces } from './speech-pieces.js';
import { energyAt } from './energy.js';
import { setupHello } from './hello-ui.js';
import { openingWanted, startOpening } from './opening.js';
import { setupSystem } from './system-ui.js';
import { setupPresence } from './presence-ui.js';
import { startWhere } from './where-ui.js';
import { setupCooking } from './cooking-ui.js';
import { showSetupStep } from './setup-ui.js';
import { keepPocket, catchUp, showAway, watchConnection, forgetPocket } from './pocket.js';
import { setupPeek } from './peek-ui.js';
import { setupToday, setupCanvas, setupMode, setupErrand } from './assist-ui.js';
import { setupExtras } from './extras.js';

const app = {
  state: null,
  bear: null,
  audio: new Audio(),
  ws: null,
  session: { on: false, ready: false, connecting: false },
  rate: 24000,
  muteUntil: 0,
  discardAudio: false,
  awaiting: false,
  bearTurnOpen: false,
  herTurnOpen: false,
  sleepy: false,
  building: 0,
  photos: [],
  docs: [], // documents she is about to send: { name, id, ready (a promise while it uploads) }
  cam: null,
};
window.__brumm = app;
Object.defineProperty(app, 'nick', { get: () => firstName(app.state?.bearName) });

// Puts the bear's name everywhere it shows: full name in the header (first name big, the rest under it),
// first name in buttons and sentences.
app.applyName = (full) => {
  app.state.bearName = full;
  const [first, ...rest] = full.trim().split(/\s+/);
  $('#bearName').innerHTML = `${esc(first)}${rest.length ? ` <small>${esc(rest.join(' '))}</small>` : ''}`;
  document.title = full;
  $('#typeInput').placeholder = `Say something to ${first}…`;
  $('#bearBox').setAttribute('aria-label', `${full}, the teddy bear`);
  for (const el of $$('[data-bn]')) el.textContent = first;
  for (const el of $$('[data-bn-tpl]')) {
    const t = el.dataset.bnTpl.replace('{n}', first);
    if ('placeholder' in el) el.placeholder = t;
    else el.textContent = t;
  }
  for (const el of $$('[data-bn-aria]')) el.setAttribute('aria-label', el.dataset.bnAria.replace('{n}', first));
  micUi();
};

// ---------- status & captions ----------
let statusLock = 0;
app.setStatus = (text, holdMs = 0) => {
  if (Date.now() < statusLock && !holdMs) return;
  $('#status').textContent = text;
  // the dot beside it: green while listening, amber while busy, grey asleep
  $('#status').dataset.state = /listen|hear/i.test(text) ? 'listen' : /asleep|sleep|offline|can.t be reached/i.test(text) ? 'sleep' : /think|watch|writ|send|work|wak|connect|build|listening…/i.test(text) ? 'busy' : 'idle';
  if (holdMs) statusLock = Date.now() + holdMs;
};
let bubbleTimer;
// The conversation card shows her words and his whole reply. A long reply scrolls inside the card and stays
// pinned to his latest words while he speaks, unless she has scrolled back up to reread something.
let cardPinned = true;
const chatCard = () => $('#chatCard');
chatCard()?.addEventListener(
  'scroll',
  () => {
    const c = chatCard();
    cardPinned = c.scrollHeight - c.scrollTop - c.clientHeight < 28;
    c.classList.toggle('faded', c.scrollTop > 4);
  },
  { passive: true },
);
const cardEmpty = () => !$('#herLine').textContent.trim() && !$('#bearLine').textContent.trim() && !$('#chatMedia').childElementCount && !$('#herPics').childElementCount;
// chat: false when the chat gets the words another way (his typed replies, with their formatting).
app.caption = (who, text, { append = false, chat = true, via } = {}) => {
  const el = who === 'her' ? $('#herLine') : $('#bearLine');
  // A long typed message (pasted code, a long email) shows its start on the card; the chat has all of it.
  const whole = append ? (el.dataset.whole || el.textContent) + text : text;
  if (who === 'her' && !append && whole.length > 280) {
    el.dataset.whole = whole;
    el.textContent = `${whole.slice(0, 260).replace(/\s+/g, ' ').trim()}… (${whole.length.toLocaleString()} characters)`;
  } else {
    delete el.dataset.whole;
    el.textContent = append ? whole.replace(/\s+/g, ' ').trimStart() : text;
  }
  // Her new words start a new exchange: what he showed for the last one leaves the card (it stays in the history).
  if (who === 'her' && !append) {
    $('#chatMedia').replaceChildren();
    $('#herPics').replaceChildren();
  }
  $('#bubble').classList.toggle('empty', cardEmpty());
  if (chat) app.talk?.live(who, el.dataset.whole || el.textContent, { append, via });
  if (who === 'her' && !append) cardPinned = true;
  requestAnimationFrame(() => {
    const c = chatCard();
    if (c && cardPinned) c.scrollTop = c.scrollHeight;
  });
  if (document.body.classList.contains('app-open') && who === 'bear') {
    $('#bubble').classList.add('show');
    clearTimeout(bubbleTimer);
    // long enough to read: about a second per 20 characters, between 6 and 30 seconds
    bubbleTimer = setTimeout(() => $('#bubble').classList.remove('show'), Math.min(30000, Math.max(6000, el.textContent.length * 50)));
  }
  app.pip?.caption(who === 'bear' ? el.textContent : '');
};

// ---------- the bear's effects (from tools, skills, and cue tags) ----------
app.fx = (e) => {
  switch (e.type) {
    case 'express':
      if (e.mood) app.bear.setMood(e.mood);
      if (e.action) app.bear.act(e.action);
      break;
    case 'memory':
      // a small "Saved to memory" line by his name (system-ui.js)
      if (app.system) app.system.memory(e.text);
      else toast(`${app.nick} will remember that`);
      app.bear.act('nod');
      break;
    case 'step':
      // what he is doing right now ("Checking your calendar…"), by his name
      app.system?.step(e);
      break;
    case 'room_lights':
      // her lights changed (or just his): his room's lamps follow
      app.world?.room?.setMoodLight?.(e);
      break;
    case 'build':
      app.workshop.watch(e.buildId, { open: false });
      app.bear.setMood('excited', 4000);
      break;
    case 'open_skill':
      app.skills.open(e.skill, e.version, { fromBear: true });
      break;
    case 'close_skill':
      app.skills.close({ fromBear: true });
      break;
    case 'renamed':
      app.applyName(e.name);
      break;
    case 'media': {
      // Code, a picture or a graphic he is showing: on the card over the room, and in the conversation if open.
      if (!e.item) break;
      rememberMedia(e.item);
      $('#chatMedia').append(renderMedia(e.item, { compact: true }));
      $('#bubble').classList.toggle('empty', cardEmpty());
      cardPinned = true;
      requestAnimationFrame(() => {
        const c = chatCard();
        if (c) c.scrollTop = c.scrollHeight;
      });
      app.talk?.media(e.item);
      if (document.body.classList.contains('app-open')) {
        $('#bubble').classList.add('show');
        clearTimeout(bubbleTimer);
        bubbleTimer = setTimeout(() => $('#bubble').classList.remove('show'), 30000);
      }
      break;
    }
    case 'bedtime':
      app.setBedtime(e);
      break;
    // his assistant side (assist-ui.js): tasks, the briefing, writing together, projects, his mode
    case 'tasks':
      app.today?.refresh('tasks');
      break;
    case 'briefing':
      app.state.briefing = { ...(app.state.briefing || {}), ready: true };
      app.today?.open('brief');
      break;
    case 'canvas':
      app.canvas?.fromBear(e);
      break;
    case 'projects':
      app.today?.refresh('projects');
      break;
    case 'mode':
      app.mode?.show(e.mode ? { mode: e.mode, name: e.name } : null);
      break;
    case 'setup':
      // setup_guide: the step he is talking about, open and lit up in Settings
      showSetupStep(app, e.step);
      break;
    case 'sound':
      app.playSound?.(e);
      break;
    case 'translator':
      app.setTranslator?.(e);
      break;
    case 'status':
      // what he is doing for a moment ("Watching the video…")
      if (e.text) app.setStatus(String(e.text).slice(0, 60));
      break;
    case 'ability':
      app.bear.act('think');
      // She asked out loud to change something in an app that is open right now: refresh it.
      if (e.skill && app.skills.current?.skill.id === e.skill) app.skills.pushStorage();
      break;
  }
};

// ---------- talking out loud outside a live session (skills' bear.say, typed chat) ----------
let sayChain = Promise.resolve();
// His voice for typed replies, one sentence at a time. Each sentence's sound is asked for at once and streamed
// (the first of it plays well under a second after the words appear); sentences play in order, back to back.
// A tap on him stops the whole reply, not just the sentence playing.
let sayGen = 0;
// Pieces waiting their turn: each one's sound is asked for when the piece before it starts playing (a long reply
// never asks for all of it at once: the speech service allows about 10 a minute, and running out cut him off).
let sayAhead = [];
const sayWaiting = new Set(); // pieces asked for or queued that have not started playing yet
app.hush = () => {
  sayGen++;
  sayAhead = [];
  sayWaiting.clear();
  app.audio.stopPlayback();
};
function speechStream(text, how = {}) {
  const q = [];
  let done = false;
  let wake = null;
  const push = (x) => {
    q.push(x);
    wake?.();
  };
  const ctl = new AbortController();
  (async () => {
    try {
      const res = await fetch('/api/tts/stream', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, ...how }), signal: ctl.signal });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const rate = +res.headers.get('x-audio-rate') || 24000;
      const reader = res.body.getReader();
      let carry = null;
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        if (!value?.length) continue;
        let b = value;
        if (carry !== null) {
          b = new Uint8Array(1 + value.length);
          b[0] = carry;
          b.set(value, 1);
          carry = null;
        }
        if (b.length % 2) {
          carry = b[b.length - 1];
          b = b.subarray(0, b.length - 1);
        }
        if (b.length) push({ pcm: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), rate });
      }
    } catch {
      if (!ctl.signal.aborted && !q.length) push({ fallback: true });
    } finally {
      done = true;
      wake?.();
    }
  })();
  return {
    stop: () => ctl.abort(),
    async *[Symbol.asyncIterator]() {
      for (;;) {
        if (q.length) yield q.shift();
        else if (done) return;
        else await new Promise((r) => (wake = r)).finally(() => (wake = null));
      }
    },
  };
}
// how: { voice } another voice than the saved one (the Hear it button in Settings), { tone } one of his moods
// (how it should sound), { her } what she just said (so the delivery fits it).
// hooks.onVoice: called once, when the first of his voice for this line plays (typed replies show their words then).
app.speak = (text, mood, how = {}, hooks = {}) => {
  if (!text) return Promise.resolve();
  if (mood) app.bear.setMood(mood);
  const gen = sayGen;
  let voiced = false;
  const voice = () => {
    if (voiced) return;
    voiced = true;
    hooks.onVoice?.();
  };
  const opts = Object.fromEntries(Object.entries({ tone: mood, ...how }).filter(([, v]) => v));
  let sound = null;
  const start = () => (sound ||= speechStream(text, opts));
  // nothing ahead of it still waiting to play: asked for now; else when the piece before it starts playing (or
  // gives up without a sound), so at most this piece and the next are being made at once
  const me = {};
  if (sayWaiting.size) sayAhead.push(start);
  else start();
  sayWaiting.add(me);
  const playing = () => sayWaiting.delete(me) && sayAhead.shift()?.();
  const hold = () => {
    if (app.session.on) app.muteUntil = Date.now() + app.audio.remaining * 1000 + 400;
  };
  sayChain = sayChain
    .then(async () => {
      if (gen !== sayGen) return sound?.stop();
      sayAhead = sayAhead.filter((f) => f !== start);
      start();
      try {
        await app.audio.ensure();
      } catch {}
      for await (const c of sound) {
        if (gen !== sayGen) return sound.stop();
        if (c.fallback) {
          // Streaming did not work: the whole piece instead.
          const audio = await api('/api/tts', { text, ...opts }).catch(() => null);
          if (audio?.data && gen === sayGen) {
            voice();
            playing();
            await app.audio.playEncoded(audio.data).catch(() => 0);
          }
        } else {
          app.audio.playPCM(c.pcm, c.rate);
          voice();
          playing();
        }
        hold();
      }
      // The next piece is queued to start straight after this one ends; hushing him ends the wait at once.
      const until = Date.now() + app.audio.remaining * 1000 * 0.85;
      while (gen === sayGen && Date.now() < until) await sleep(Math.min(200, until - Date.now()));
    })
    // (one piece going wrong never stops the ones after it, or his voice for the rest of the visit)
    .catch(() => {})
    .finally(playing);
  return sayChain;
};
app.say = (text, mood) => {
  app.caption('bear', text);
  return app.speak(text, mood);
};

// Tell the live conversation what just happened on screen.
// A quiet note only tells him; it does not ask for an answer.
app.note = (text, { quiet = false } = {}) => {
  if (app.ws?.readyState === 1) app.ws.send(JSON.stringify({ type: 'note', text, ...(quiet ? { quiet: true } : {}) }));
};

// ---------- live voice ----------
function micUi() {
  const b = $('#btnMic');
  b.classList.toggle('live', app.session.on && app.session.ready);
  $('#runnerMic').classList.toggle('live', app.session.on);
  $('#runnerMic').setAttribute('aria-label', app.session.on ? 'Stop talking' : `Talk to ${app.nick}`);
  b.classList.toggle('connecting', app.session.connecting);
  b.setAttribute('aria-label', app.session.on ? 'Stop talking' : `Talk to ${app.nick}`);
  $('#btnCam').classList.toggle('on', !!app.cam);
  composerUi();
}

// opts.call: she is answering a call he planned (moments.js), so his hello is about why he rang.
async function startVoice(opts = {}) {
  if (app.session.on || app.sleepy) return;
  app.wake?.pause(true);
  app.session = { on: true, ready: false, connecting: true };
  micUi();
  app.setStatus('Waking up…');
  try {
    await app.audio.ensure();
  } catch {}
  // A session opened ahead of time (voice-warm.js) is taken over if there is one: it is usually ready already.
  const warm = app.takeWarmVoice?.();
  const call = opts.call ? String(opts.call) : '';
  const ws = warm?.ws || new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/live${call ? `?call=${encodeURIComponent(call)}` : ''}`);
  ws.binaryType = 'arraybuffer';
  app.ws = ws;
  ws.onmessage = (e) => (typeof e.data === 'string' ? onLive(JSON.parse(e.data)) : onLiveAudio(e.data));
  ws.onclose = () => endVoice(true);
  ws.onerror = () => toast('Could not connect to the voice service');
  for (const e of warm?.msgs || []) ws.onmessage(e);
  ws.onopen = async () => {
    const seen = app.senses?.summary?.() || '';
    const doing = app.bear.doing?.() || null;
    if (warm) ws.send(JSON.stringify({ type: 'start', senses: seen, doing, ...(call ? { call } : {}) }));
    else if (seen || doing) ws.send(JSON.stringify({ type: 'senses', text: seen, doing }));
    try {
      await app.audio.startMic((pcm) => {
        if (shouldSendMic()) ws.readyState === 1 && ws.send(pcm);
      });
    } catch (e) {
      toast(e?.name === 'NotAllowedError' ? 'I need microphone permission to hear you' : 'The microphone did not start');
      endVoice();
    }
  };
  if (ws.readyState === 1) ws.onopen();
}

function shouldSendMic() {
  if (!app.session.ready) return false;
  if ((app.state.micMode || 'speaker') === 'speaker' && (app.audio.playing || Date.now() < app.muteUntil)) return false;
  return true;
}

function endVoice(fromSocket) {
  if (!app.session.on) return;
  app.session = { on: false, ready: false, connecting: false };
  app.audio.stopMic();
  if (!fromSocket) {
    try {
      app.ws?.close();
    } catch {}
  }
  app.ws = null;
  stopCamera();
  micUi();
  if (!app.sleepy) app.setStatus('Tap to talk');
  app.wake?.pause(false);
}

function onLiveAudio(buf) {
  if (app.discardAudio) return;
  if (!app.bearTurnOpen) {
    app.bearTurnOpen = true;
    app.herTurnOpen = false;
    app.awaiting = false;
  }
  app.audio.playPCM(buf, app.rate);
  app.muteUntil = Date.now() + app.audio.remaining * 1000 + 350;
}

const TOOL_STATUS = {
  remember: 'Writing that down…',
  recall: 'Remembering…',
  forget: 'Forgetting…',
  build_skill: 'Putting on his spectacles…',
  schedule_moment: 'Making a note of it…',
  design_outfit: 'Sketching something to wear…',
  bedtime: 'Dimming the lights…',
  change_skill: 'Back to the workbench…',
  open_skill: 'Opening…',
  workshop_status: 'Checking the workshop…',
  approve_skill: 'Making it official…',
  google_search: 'Looking it up…',
  think_deeply: 'Having a proper think…',
  skill_ideas: 'Dreaming up ideas…',
};

function onLive(m) {
  switch (m.type) {
    case 'ready':
      app.session.ready = true;
      app.session.connecting = false;
      micUi();
      app.setStatus(m.resumed ? 'Listening' : 'Listening…');
      break;
    case 'reconnecting':
      app.session.ready = false;
      app.session.connecting = true;
      micUi();
      app.setStatus('Reconnecting…');
      break;
    case 'audioFormat':
      app.rate = m.rate || 24000;
      break;
    case 'inTx':
      if (!app.herTurnOpen) {
        app.herTurnOpen = true;
        app.caption('her', '');
      }
      app.caption('her', m.text, { append: true });
      app.bear.herWords?.(m.text, nameWords());
      app.awaiting = true;
      break;
    case 'outTx':
      if (!app.bearCaptionOpen) {
        app.bearCaptionOpen = true;
        app.caption('bear', '');
      }
      app.caption('bear', m.text, { append: true });
      moodFromWords(m.text);
      app.bear.speech?.(m.text);
      break;
    case 'interrupted':
      app.bear.yieldTurn?.();
      app.audio.stopPlayback();
      app.discardAudio = false;
      app.bearTurnOpen = false;
      app.bearCaptionOpen = false;
      break;
    case 'turnComplete':
      app.setStatus('Listening');
      app.discardAudio = false;
      app.bearTurnOpen = false;
      app.bearCaptionOpen = false;
      app.awaiting = false;
      app.herTurnOpen = false;
      break;
    case 'tool':
      app.setStatus(TOOL_STATUS[m.name] || 'Using a skill…', 2500);
      break;
    case 'fx':
      if (m.fx) app.fx(m.fx);
      break;
    case 'sleepy':
      goSleepy();
      break;
    case 'error':
      toast(m.message || 'Something went wrong', m.kind === 'credit' ? 6000 : undefined);
      break;
  }
}

// When the bear's words show a feeling but it didn't call express, nudge the face anyway.
function moodFromWords(t) {
  if (/!\s*$/.test(t) && Math.random() < 0.3) app.bear.setMood('happy', 3000);
  if (/\b(aww+|love you|sweet|adorable)\b/i.test(t)) app.bear.setMood('love', 4000);
  if (/\b(hmm+|let me think|wonder)\b/i.test(t)) app.bear.setMood('thinking', 2500);
  if (/\b(sorry|sad|oh no)\b/i.test(t)) app.bear.setMood('sad', 3000);
  if (/\b(wow|whoa|really\?)\b/i.test(t)) app.bear.setMood('surprised', 2000);
  if (/\b(yay|hooray|amazing)\b/i.test(t)) app.bear.act('bounce');
}

function goSleepy() {
  app.sleepy = true;
  endVoice();
  app.bear.setMode('sleepy');
  app.setStatus(`${app.nick} is sleepy: today's budget is used up. Back tomorrow!`, 600000);
}

// The words of his name (from Settings), so he perks up when she says it.
function nameWords() {
  return String(app.state?.bearName || '')
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 2 && !/^(the|iii|ii|iv)$/.test(w));
}

// While she types, he watches the words appear: his eyes follow the end of the line she is writing.
let typeCtx;
function watchTyping() {
  const el = $('#typeInput');
  if (!el.value) return;
  app.typedAt = performance.now();
  const r = el.getBoundingClientRect();
  typeCtx ||= document.createElement('canvas').getContext('2d');
  typeCtx.font = getComputedStyle(el).font;
  const inner = Math.max(40, r.width - 28);
  const line = el.value.split('\n').at(-1);
  const w = typeCtx.measureText(line).width % inner;
  app.bear.typing?.(r.left + 14 + w, r.top + r.height / 2);
}

// ---------- typed chat ----------
// His moods that also say how a line should sound (the server has a phrase for each).
const SPOKEN_TONES = new Set(['happy', 'excited', 'love', 'sad', 'curious', 'thinking', 'shy', 'surprised', 'sleepy', 'drowsy', 'proud', 'silly', 'focused']);
// His typed reply is spoken, so its words appear when his voice starts, not a second before it.
// - The caption over the room is paced like subtitles: about his speaking pace, a little ahead, whole words.
// - The chat shows the whole reply so far at once (it is for reading) and then streams the rest.
// If his voice is slow to start or does not come, the words show anyway after REVEAL_WAIT_MS. With his voice off
// (the chat's speaker button) they show straight away. A tap on him (hush) shows the rest at once.
const REVEAL_CPS = 16;
const REVEAL_WAIT_MS = 1800;
function revealer(onStart, { quiet = false } = {}) {
  let full = ''; // his reply as written (with any Markdown), for the chat
  let plain = ''; // the same as plain words, for the caption
  let upTo = 0; // characters of the caption shown
  let mode = quiet ? 'all' : 'waiting'; // waiting -> pacing (his voice started) -> all
  let t0 = 0;
  let from = 0;
  let timer = null;
  let wait = null;
  let started = false;
  const hushAt = sayGen;
  const draw = () => {
    // Whole words only.
    let end = Math.min(plain.length, Math.floor(upTo));
    if (end < plain.length) {
      const sp = plain.slice(end).search(/\s/);
      end = sp < 0 ? plain.length : end + sp;
    }
    app.caption('bear', plain.slice(0, end).replace(/\s+/g, ' ').trim(), { chat: false });
  };
  const chat = () => full && app.talk?.live('bear', full);
  const begin = () => {
    clearTimeout(wait);
    if (!started) {
      started = true;
      onStart?.();
    }
  };
  const step = () => {
    if (sayGen !== hushAt) return r.all();
    upTo = from + ((performance.now() - t0) / 1000) * REVEAL_CPS;
    draw();
    if (upTo >= plain.length) {
      timer = null;
      return;
    }
    timer = setTimeout(step, 90);
  };
  const r = {
    get waiting() {
      return mode === 'waiting' && !!full;
    },
    set(text) {
      full = text;
      plain = plainText(text);
      if (mode === 'all') {
        begin();
        upTo = plain.length;
        draw();
        return chat();
      }
      if (mode === 'pacing') {
        chat();
        if (!timer) step();
      }
      if (mode === 'waiting' && !wait) wait = setTimeout(() => r.all(), REVEAL_WAIT_MS);
    },
    voice() {
      if (mode !== 'waiting') return;
      begin();
      mode = 'pacing';
      t0 = performance.now();
      from = upTo;
      chat();
      step();
    },
    all() {
      begin();
      mode = 'all';
      clearTimeout(timer);
      timer = null;
      upTo = plain.length;
      draw();
      chat();
    },
  };
  return r;
}

// redo: 'retry' (ask her last typed message again) or 'edit' (ask it again with new words); kept: the ids of the
// pictures and documents it had (the server sends them again).
app.send = async (text, { redo = null, kept = [] } = {}) => {
  text = (text || '').trim();
  const photos = redo ? [] : app.photos.slice();
  const papers = redo ? [] : app.docs.slice();
  if (!text && !photos.length && !papers.length && !kept.length) return;
  if (!redo) clearPhotos();
  app.talk?.clearChips();
  // Documents still uploading are waited for (a second or two).
  if (papers.some((d) => !d.id)) {
    app.setStatus('Sending…');
    await Promise.all(papers.map((d) => d.ready));
  }
  const docIds = papers.filter((d) => d.id).map((d) => d.id);
  const docNames = papers.filter((d) => d.id).map((d) => d.name);
  if (!text && !photos.length && !docIds.length && !kept.length) return;
  const images = photos.map((p) => ({ data: p.data, mime: p.mime }));
  const label = [text || (photos.length ? (photos.length > 1 ? `${photos.length} pictures` : 'A picture') : ''), ...docNames].filter(Boolean).join(' · ');
  if (app.session.ready && app.ws?.readyState === 1 && !redo) {
    // A voice chat takes up to 30,000 characters; a longer paste waits in the box for the typed chat.
    if (text.length > 30_000) {
      $('#typeInput').value = text;
      $('#typeInput').dispatchEvent(new Event('input'));
      return toast('That is too long for a voice chat: end the voice chat, then send it');
    }
    app.talk?.herPics(photos, docNames);
    app.caption('her', label);
    showHerPics(photos);
    app.herTurnOpen = true;
    if (images.length) app.ws.send(JSON.stringify({ type: 'photo', images, text: docIds.length ? '' : text }));
    if (docIds.length) app.ws.send(JSON.stringify({ type: 'doc', ids: docIds, text }));
    else if (!images.length) app.ws.send(JSON.stringify({ type: 'text', text }));
    app.awaiting = true;
    return;
  }
  if (app.sleepy) return toast(`${app.nick} is asleep until tomorrow`);
  app.hello?.sent();
  const doing = app.bear.doing?.() || null;
  app.bear.expect?.();
  app.bear.herWords?.(`${text} `, nameWords());
  app.talk?.herPics(photos, docNames, kept);
  app.caption('her', label, { via: 'text' });
  showHerPics(photos);
  app.caption('bear', '');
  app.talk?.typing(true);
  app.awaiting = true;
  app.setStatus('Thinking…');
  const voiced = app.chatVoice !== false;
  const stop = new AbortController();
  app.replying = { stop };
  composerUi();
  let shown = '';
  let pending = '';
  let sentence = '';
  let toSay = '';
  let tone = '';
  let spokenFed = 0; // how much of what he says aloud has gone into sentence
  // late at night he sounds it, unless he marks a feeling of his own
  if (!tone && app.energy < 0.45) tone = 'drowsy';
  let replied = false;
  // His words show as his voice starts (or after a moment without it); he stops "thinking" then too.
  const words = revealer(() => (app.awaiting = false), { quiet: !voiced });
  let lastPiece = Promise.resolve();
  // He says the whole reply in one go, so it flows like one thought in one voice (sentence by sentence, the
  // voice shifted between sentences). A long one (a story) goes in pieces: a short first one, so he starts soon,
  // then big ones (fewer seams, and each piece is one of the speech service's 100 requests a day).
  // His face and body go with it: a feeling he marked ([[happy]]) shows when his voice gets to it, not while the
  // words are still being written, and his hands and head move with the words as he says them.
  let saidLast = '';
  const held = [];
  const express = (cues) => cues.forEach((cue) => app.fx({ type: 'express', mood: cue, action: cue }));
  const showHeld = () => express(held.splice(0));
  const sayNow = () => {
    if (voiced && toSay.trim() && !stop.signal.aborted) {
      for (const piece of speechPieces(toSay, saidLast ? 1000 : 480)) {
        // (if this piece's voice does not come, its feelings show when it gives up)
        const cues = held.splice(0);
        const feel = () => express(cues.splice(0));
        lastPiece = app.speak(piece, null, { tone, her: text }, {
          onVoice: () => {
            words.voice();
            feel();
            app.bear.speech?.(piece, { cps: REVEAL_CPS - 1 });
          },
        });
        lastPiece.then(feel);
        saidLast = piece;
      }
    }
    toSay = '';
  };
  // Only his sentences are said: a list, table or code he wrote is for reading (speech-text.js). Whole lines
  // only until the end, so what is said never changes once it has been handed over.
  const feedSpeech = (final) => {
    const said = spokenText(final ? shown : shown.slice(0, shown.lastIndexOf('\n') + 1));
    if (said.length > spokenFed) {
      sentence += (spokenFed ? ' ' : '') + said.slice(spokenFed).trimStart();
      spokenFed = said.length;
    }
  };
  // every finished sentence moves on (a whole paragraph can arrive at once), the last unfinished one waits
  const flushSentence = (force) => {
    for (;;) {
      const m = force ? [sentence, sentence] : /^([\s\S]*?[.!?…]["')\]]?)(\s+[\s\S]*)?$/.exec(sentence);
      if (!m || !m[1].trim()) return;
      toSay += (toSay ? ' ' : '') + m[1].trim();
      sentence = force ? '' : (m[2] || '').trimStart();
      if (toSay.length > (saidLast ? 900 : 380)) sayNow();
      if (force || !m[2]) return;
    }
  };
  try {
    await streamPost('/api/chat', { text, images, docs: docIds, senses: app.senses?.summary?.() || '', doing, ...(redo ? { redo } : {}) }, (ev, d) => {
      if (ev === 'delta') {
        pending += d.text;
        // pull out [[cue]] tags; hold back a half-written one
        let out = '';
        let i;
        while ((i = pending.indexOf('[[')) >= 0) {
          out += pending.slice(0, i);
          const j = pending.indexOf(']]', i);
          if (j < 0) {
            pending = pending.slice(i);
            break;
          }
          const cue = pending.slice(i + 2, j).trim().toLowerCase();
          if (SPOKEN_TONES.has(cue)) tone = cue;
          if (voiced) held.push(cue);
          else app.fx({ type: 'express', mood: cue, action: cue });
          pending = pending.slice(j + 2);
        }
        if (pending.indexOf('[[') < 0) {
          const hold = pending.endsWith('[') ? 1 : 0;
          out += pending.slice(0, pending.length - hold);
          pending = pending.slice(pending.length - hold);
        }
        if (out) {
          shown += out;
          words.set(shown);
          if (out.includes('\n')) feedSpeech(false);
          if (/[.!?…]["')\]]?\s/.test(sentence)) flushSentence(false);
        }
      } else if (ev === 'fx') app.fx(d);
      else if (ev === 'error') {
        if (d.kind === 'budget') goSleepy();
        else if (d.kind === 'redo') toast('There is nothing to ask again');
        else if (d.kind === 'credit') toast('He can’t think right now: his Google AI account is out of credit and needs topping up', 6000);
        else toast(d.kind === 'busy' ? 'I\'m a little busy, try again in a moment' : 'Something went wrong');
      } else if (ev === 'done') replied = true;
    }, { signal: stop.signal });
    feedSpeech(true);
    // Nothing to say aloud (it was all a list): a few words of it instead of silence.
    if (!spokenFed && shown.trim() && voiced) sentence = plainText(shown).split('\n')[0].slice(0, 200);
    if (sentence.trim()) flushSentence(true);
    sayNow();
    if (held.length) lastPiece.then(showHeld);
    // When he has finished saying it, all of it is showing (whatever the pace).
    lastPiece.then(() => words.all());
  } catch {
    showHeld();
    words.all();
    if (!stop.signal.aborted) toast('Could not reach the server');
  } finally {
    app.talk?.typing(false);
    // Still about to speak: he keeps his thinking look until his voice (or his words) start.
    if (!words.waiting) app.awaiting = false;
    if (!app.sleepy) app.setStatus(app.session.on ? 'Listening' : 'Tap to talk');
    lastPiece.finally(() => {
      if (app.replying?.stop === stop) app.replying = null;
      composerUi();
      app.talk?.refresh();
    });
    // A few things she might say next, under his answer (only in the chat, and only for a whole answer).
    if (replied && shown.trim() && !stop.signal.aborted && app.talk?.isOpen()) {
      api('/api/chat/suggest', {})
        .then((r) => !app.replying?.stop || app.replying.stop === stop ? app.talk?.chips(r.chips || []) : null)
        .catch(() => {});
    }
  }
};

// A new chat: the card on the main screen starts empty too.
app.clearCard = () => {
  for (const id of ['#herLine', '#bearLine']) {
    $(id).textContent = '';
    delete $(id).dataset.whole;
  }
  $('#chatMedia').replaceChildren();
  $('#herPics').replaceChildren();
  $('#bubble').classList.toggle('empty', cardEmpty());
};

// Try again: his last answer goes, and her last typed message is asked again. Edit: her last typed message goes
// back into the typing box; sending it asks again with the new words.
app.redo = (mode, newText) => {
  if (app.replying) return toast(`Wait for ${app.nick} to finish first`);
  if (app.session.on) return toast('End the voice chat first');
  const was = app.talk?.takeLast();
  if (!was) return toast('There is nothing to ask again');
  app.send(mode === 'edit' ? newText : was.text, { redo: mode, kept: was.media });
};
app.editing = false;
app.editLast = () => {
  const words = app.talk?.lastTyped();
  if (words == null) return;
  if (app.replying) return toast(`Wait for ${app.nick} to finish first`);
  app.editing = true;
  $('#typeInput').value = words;
  $('#typeInput').dispatchEvent(new Event('input'));
  $('#editStrip').classList.remove('hidden');
  $('#typeInput').focus();
  $('#typeInput').setSelectionRange(words.length, words.length);
};
app.cancelEdit = () => {
  if (!app.editing) return;
  app.editing = false;
  $('#editStrip').classList.add('hidden');
  $('#typeInput').value = '';
  $('#typeInput').dispatchEvent(new Event('input'));
};
// The Stop button: no more of this reply, written or said.
app.stopReply = () => {
  app.replying?.stop.abort();
  app.hush();
  app.replying = null;
  app.awaiting = false;
  composerUi();
};
// The typing box's round button: Talk (empty), Send (something to send), Stop (while he answers).
function composerUi() {
  const bar = $('#typeBar');
  if (!bar) return;
  const has = !!$('#typeInput').value.trim() || app.photos.length + app.docs.length > 0;
  bar.classList.toggle('has-text', has);
  bar.classList.toggle('busy', !!app.replying && !has);
  bar.classList.toggle('voice-on', !!app.session.on);
  // a long paste: how much went in (up to 100,000 characters)
  const n = $('#typeInput').value.length;
  let count = $('#typeCount');
  if (!count) {
    count = Object.assign(document.createElement('span'), { id: 'typeCount', className: 'type-count hidden' });
    count.setAttribute('aria-live', 'polite');
    bar.append(count);
  }
  count.classList.toggle('hidden', n < 2000);
  if (n >= 2000) count.textContent = n >= 100_000 ? '100,000 characters: the most he can take at once' : `${n.toLocaleString()} characters`;
}
app.composerUi = composerUi;

// ---------- pictures she sends: from the camera, her photos or files, dropped on the window, or pasted ----------
const MAX_PICS = 6;
function renderChips() {
  const box = $('#photoChips');
  box.replaceChildren(
    ...app.photos.map((p, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'photo-chip';
      b.style.backgroundImage = `url(data:${p.mime};base64,${p.data})`;
      b.setAttribute('aria-label', `Remove picture ${i + 1}`);
      b.innerHTML = '<span aria-hidden="true">×</span>';
      b.onclick = () => {
        app.photos.splice(i, 1);
        renderChips();
      };
      return b;
    }),
    ...app.docs.map((d, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `doc-chip${d.id ? '' : ' loading'}`;
      b.setAttribute('aria-label', `Remove ${d.name}`);
      b.title = d.name;
      b.innerHTML = `<span class="dc-ico" data-icon="file"></span><span class="dc-name"></span><span class="dc-x" aria-hidden="true">×</span>`;
      b.querySelector('.dc-name').textContent = d.name;
      b.onclick = () => {
        app.docs.splice(i, 1);
        renderChips();
      };
      return b;
    }),
  );
  hydrateIcons(box);
  const any = app.photos.length + app.docs.length > 0;
  box.classList.toggle('hidden', !any);
  $('#typeBar').classList.toggle('has-pics', any);
  composerUi();
}
function addPhoto(p) {
  if (app.photos.length >= MAX_PICS) return toast(`Up to ${MAX_PICS} pictures at a time`);
  app.photos.push(p);
  renderChips();
}
function clearPhotos() {
  app.photos = [];
  app.docs = [];
  renderChips();
}

// ---------- documents she shares: PDF, Word (.docx) and text files ----------
const MAX_DOCS = 3;
const DOC_EXT = /\.(pdf|docx|xlsx|txt|md|markdown|csv|tsv|json|html?|rtf|log|ics|vcf|srt|ya?ml|xml)$/i;
const AV_EXT = /\.(m4a|mp3|wav|ogg|oga|opus|aac|flac|aiff?|mp4|m4v|mov|webm|3gp|avi)$/i;
const isAv = (f) => /^(audio|video)\//.test(f.type) || AV_EXT.test(f.name || '');
const isDoc = (f) => f.type === 'application/pdf' || /wordprocessingml|spreadsheetml/.test(f.type) || /^text\//.test(f.type) || DOC_EXT.test(f.name || '') || isAv(f);
const readB64 = (f) =>
  new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1] || '');
    r.onerror = () => no(r.error);
    r.readAsDataURL(f);
  });
// A document shared from another app (already kept by the server): waits in the typing bar for her words.
app.attachDoc = async (id) => {
  try {
    const it = await api(`/api/media/${encodeURIComponent(id)}`);
    if (it.kind !== 'doc') return;
    app.docs.push({ name: it.name || it.title || 'document', id: it.id, ready: Promise.resolve() });
    renderChips();
    app.openChat({ type: true });
  } catch {
    toast('That document could not be opened');
  }
};
// A recording or a video goes as itself (no base64), up to 100 MB; he listens to it as soon as it arrives.
async function uploadRaw(f) {
  const res = await fetch('/api/docs/raw', { method: 'POST', headers: { 'x-file-name': encodeURIComponent(f.name || 'recording'), 'content-type': f.type || 'application/octet-stream' }, body: f });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Upload failed'), { status: res.status });
  return data;
}
function addDoc(f) {
  if (app.docs.length >= MAX_DOCS) return toast(`Up to ${MAX_DOCS} files at a time`);
  const av = isAv(f);
  if (f.size > (av ? 100 : 10) * 1024 * 1024) return toast(`${f.name} is too big (up to ${av ? 100 : 10} MB)`);
  if (/\.doc$/i.test(f.name)) return toast('Old .doc files cannot be read; save it as .docx or PDF first');
  if (/\.xls$/i.test(f.name)) return toast('Old .xls files cannot be read; save it as .xlsx or CSV first');
  const d = { name: f.name || (av ? 'recording' : 'document'), id: null, av };
  d.ready = (av ? uploadRaw(f) : readB64(f).then((data) => api('/api/docs', { docs: [{ name: d.name, data }] })))
    .then((r) => {
      d.id = r.docs[0].id;
      renderChips();
    })
    .catch((e) => {
      app.docs = app.docs.filter((x) => x !== d);
      renderChips();
      toast(e?.message && e.status === 400 ? e.message : `${d.name} could not be read`);
    });
  app.docs.push(d);
  renderChips();
}
// Big photos are scaled to at most 2048 px (enough to read small print) and sent as JPEG; the turn the camera
// took them at is kept.
async function readPicture(file) {
  if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i.test(file.name || '')) return null;
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    toast(/heic|heif/i.test(file.type + file.name) ? 'That is an iPhone HEIC picture this browser cannot open; save it as a JPEG first' : 'That picture could not be opened');
    return null;
  }
  const s = Math.min(1, 2048 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return { data: c.toDataURL('image/jpeg', 0.86).split(',')[1], mime: 'image/jpeg' };
}
// Pictures she picks in Google's own Photos picker (a new tab that closes itself once she is done): the server
// fetches them, and they are added to her message like any picture.
let picking = 0;
async function pickGooglePhotos() {
  const run = ++picking;
  // Opened at once, from her tap (a page opened later would be blocked).
  const win = window.open('', '_blank');
  let r;
  try {
    r = await api('/api/photos/start', {});
  } catch (e) {
    win?.close();
    return toast(e.message);
  }
  if (win) win.location.href = r.url;
  else return toast('Your browser blocked the Google Photos page; allow pop-ups for this app');
  toast('Pick your photos in Google Photos');
  const until = Date.now() + r.within * 1000;
  while (Date.now() < until && run === picking) {
    await new Promise((res) => setTimeout(res, r.every * 1000));
    let got;
    try {
      got = await api(`/api/photos/${encodeURIComponent(r.id)}`);
    } catch (e) {
      if (e.status === 404) return;
      continue;
    }
    if (got.waiting) continue;
    if (!got.pictures?.length) return toast(got.videos ? 'Videos cannot be shared yet; pick photos' : 'Nothing was picked');
    app.openChat({ type: true });
    for (const p of got.pictures) addPhoto(p);
    if (got.videos) toast('Videos were left out (photos only)');
    return $('#typeInput').focus();
  }
  api(`/api/photos/${encodeURIComponent(r.id)}`, undefined, 'DELETE').catch(() => {});
}
async function takeFiles(files) {
  const all = [...(files || [])];
  const list = all.filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i.test(f.name || ''));
  const docs = all.filter((f) => !list.includes(f) && (isDoc(f) || /\.doc$/i.test(f.name || '')));
  if (!list.length && !docs.length) return false;
  app.openChat({ type: true });
  for (const f of docs) addDoc(f);
  for (const f of list.slice(0, MAX_PICS - app.photos.length)) {
    const p = await readPicture(f);
    if (p) addPhoto(p);
  }
  if (list.length > MAX_PICS) toast(`Up to ${MAX_PICS} pictures at a time`);
  $('#typeInput').focus();
  return true;
}
// A picture copied in another app (or from his own chat), read straight from the clipboard.
async function pasteFromClipboard() {
  let items;
  try {
    items = await navigator.clipboard.read();
  } catch {
    return toast('Pasting needs permission: allow it when your phone asks');
  }
  const files = [];
  for (const it of items) {
    const type = it.types.find((t) => /^image\//.test(t));
    if (type) files.push(new File([await it.getType(type)], `pasted.${type.split('/')[1]}`, { type }));
  }
  if (!files.length) return toast('There is no picture on the clipboard to paste');
  await takeFiles(files);
}

// Her pictures as small thumbnails above her words on the card (tap one to see it full size).
function showHerPics(photos) {
  const box = $('#herPics');
  box.replaceChildren(
    ...photos.map((p) => {
      const img = document.createElement('img');
      img.alt = 'A picture you sent';
      img.src = `data:${p.mime};base64,${p.data}`;
      img.onclick = (e) => {
        e.stopPropagation();
        openViewer(img.src, img.alt);
      };
      return img;
    }),
  );
  $('#bubble').classList.toggle('empty', cardEmpty());
}

// ---------- camera ----------
async function startCamera() {
  app.stopScreen?.();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: app.camFacing || 'user', width: { ideal: 960 }, height: { ideal: 960 } } });
    const v = $('#camVideo');
    v.srcObject = stream;
    await v.play();
    $('#camWrap').classList.remove('hidden');
    $('#camWrap').classList.toggle('back', app.camFacing === 'environment');
    app.cam = { stream, timer: null };
    if (app.session.on) {
      app.cam.timer = setInterval(() => {
        if (!app.session.ready || app.ws?.readyState !== 1) return;
        const data = grabFrame(512, 0.6);
        if (data) app.ws.send(JSON.stringify({ type: 'video', data }));
      }, 1000);
      app.note('App note: she turned her camera on, so you can see what she shows you. Don\'t describe the picture unless she asks or something is clearly meant for you.');
    }
    micUi();
  } catch {
    toast('Camera permission is needed');
  }
}
app.stopCamera = () => stopCamera();
function stopCamera() {
  if (!app.cam) return;
  clearInterval(app.cam.timer);
  for (const t of app.cam.stream.getTracks()) t.stop();
  app.cam = null;
  $('#camWrap').classList.add('hidden');
  micUi();
}
function grabFrame(max = 768, q = 0.75) {
  const v = $('#camVideo');
  if (!v.videoWidth) return null;
  const s = Math.min(1, max / Math.max(v.videoWidth, v.videoHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(v.videoWidth * s);
  c.height = Math.round(v.videoHeight * s);
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', q).split(',')[1];
}

// ---------- the bear's moment-to-moment state ----------
function tick() {
  requestAnimationFrame(tick);
  const [lv, br] = app.audio.outputLevels();
  app.bear.voice(lv, br);
  // Rain or a lullaby playing dips while he talks.
  if (app.sounds && !!app.audio.playing !== app.ducked) app.sounds.duck((app.ducked = !!app.audio.playing));
  const vb = app.audio.outputBands?.();
  if (vb) app.bear.voiceBands?.(vb[0], vb[1], vb[2]);
  const now = performance.now();
  const hearing = app.session.ready ? app.audio.micLevel : 0;
  if (hearing > 0.025) app.herVoiceAt = now;
  app.bear.herVoice?.(hearing);
  if (!app.awaiting) app.awaitSince = 0;
  else app.awaitSince ||= now;
  // (during the opening-night show the show says how he is: asleep under his nightcap, then awake)
  app.bear.setMode(
    app.opening?.active && app.opening.mode ? app.opening.mode : pickMode({
      sleepy: app.sleepy,
      playing: app.audio.playing,
      building: app.building,
      voice: app.session.ready,
      awaiting: app.awaiting,
      awaitingMs: app.awaitSince ? now - app.awaitSince : 0,
      herQuietMs: now - (app.herVoiceAt ?? -1e9),
      typingMs: now - (app.typedAt ?? -1e9),
    }),
  );
  // The status line follows what is happening during a voice chat.
  if (app.session.ready && !app.sleepy) {
    const st = app.audio.playing ? 'Tap the bear to interrupt' : app.awaiting ? 'Thinking…' : 'Listening';
    if (st !== app._st) app.setStatus((app._st = st));
  } else app._st = null;
  // In an app, the corner bear pops up while the two of you are talking.
  const up = app.session.on || app.audio.playing || $('#bubble').classList.contains('show');
  if (up !== app._up) document.body.classList.toggle('bear-up', (app._up = up));
  const ringLv = (1 + Math.min(0.35, app.audio.micLevel * 3)).toFixed(2);
  if (ringLv !== app._lv) $('#btnMic .mic-ring').style.setProperty('--lv', (app._lv = ringLv));
}

function timeOfDay() {
  const now = Date.now();
  const h = new Date().getHours();
  const forced = new URLSearchParams(location.search).get('sky'); // ?sky=night etc., for screenshots
  const w = app.state?.weather;
  const rise = Date.parse(w?.sunrise || '');
  const set = Date.parse(w?.sunset || '');
  let cls;
  if (['dawn', 'day', 'dusk', 'night'].includes(forced)) cls = `sky-${forced}`;
  else if (rise && set && new Date(rise).toDateString() === new Date().toDateString()) {
    const M = 45 * 60000;
    cls = now < rise - M || now > set + M ? 'sky-night' : now < rise + M ? 'sky-dawn' : now > set - M ? 'sky-dusk' : 'sky-day';
  } else cls = h < 5 || h >= 21 ? 'sky-night' : h < 8 ? 'sky-dawn' : h >= 18 ? 'sky-dusk' : 'sky-day';
  $('#app').className = cls;
  app.world?.room.setSky?.(cls.slice(4));
  const dark = cls === 'sky-night' || document.body.classList.contains('bedtime');
  document.querySelector('meta[name=theme-color]').content = dark ? '#2a2529' : '#efe8dd';
  // How lively he is now (energy.js): late at night a softer, drowsier face and slower breathing; brightest in
  // the late morning. (?energy=0.3 for screenshots.)
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const e = +(new URLSearchParams(location.search).get('energy') || '') || energyAt(d.getHours() + d.getMinutes() / 60, { day: today, weather: w?.kind || '' });
  app.energy = e;
  app.bear?.setEnergy?.(e);
  if (!document.body.classList.contains('bedtime')) app.bear?.setBaseMood?.(e < 0.45 ? 'drowsy' : 'neutral');
}
app.timeOfDay = timeOfDay;
app.startVoice = () => startVoice();

// Bedtime story: lamplight, nightcap, a softer face. Ends on its own or when she says good morning.
app.setBedtime = (b) => {
  const on = !!b?.on;
  app.state.bedtime = b || { on: false };
  document.body.classList.toggle('bedtime', on);
  app.bear.setBedtime(on);
  app.world?.room.setBedtime?.(on);
  timeOfDay();
  if (on && !app.session.on) app.setStatus('Bedtime story', 4000);
};

// ---------- the bear: 3D world when the device can draw it, the flat bear otherwise ----------
// Settings > Graphics: auto (3D, quality adapts), full, light (3D, lowest quality) or flat.
function webgl2() {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}
async function makeBear() {
  const pref = localStorage.getItem('ig-graphics') || 'auto';
  if (pref !== 'flat' && webgl2() && new URLSearchParams(location.search).get('flat') === null) {
    document.body.classList.add('world3d');
    try {
      const W = await import('./world/world.js');
      app.world = await W.createWorld({ canvas: $('#world'), box: $('#bearBox'), quality: pref === 'full' ? 'high' : pref === 'light' ? 'low' : 'auto' });
      app.world.bear.setFur(localStorage.getItem('brumm-fur') !== '0');
      app.world.pin($('#wxLabel3d'), () => app.world.room.windowAnchor?.());
      return app.world.bear;
    } catch (e) {
      console.error('3D world failed, using the flat bear', e);
      document.body.classList.remove('world3d');
      app.world = null;
    }
  }
  return new Bear($('#bearBox'), { fur: localStorage.getItem('brumm-fur') !== '0' });
}

// ---------- start ----------
async function boot() {
  hydrateIcons();
  wireSheets();
  timeOfDay();
  setInterval(timeOfDay, 60000);

  let st;
  try {
    st = await api('/api/state');
  } catch (e) {
    if (e.status === 401) return showLock();
    // The Mac is off or out of reach: what her phone kept (pocket.js).
    if (e.offline) return showAway(app);
    toast('The bear is not awake (server unreachable)');
    return;
  }
  app.state = st;
  // The public demo (server/codes.js): it says so, and what is switched off there is not offered.
  if (st.demo) {
    document.body.classList.add('demo');
    $('#demoChip').classList.remove('hidden');
    $('#btnSettings').classList.add('hidden');
    if (!sessionStorage.getItem('ig-demo-seen')) {
      sessionStorage.setItem('ig-demo-seen', '1');
      setTimeout(() => toast('This is a demo of Ignacious. Other visitors share it, and it is wiped clean when it has been quiet, so please don’t tell him anything private.', 9000), 1200);
    }
  }
  cardOptions.maps = !!st.maps;
  // Opening night (opening.js): the first time on this device, a little show plays over everything while the
  // rest starts up behind the curtain.
  const opening = openingWanted(st);
  if (opening) startOpening(app, opening);
  app.bear = await makeBear();
  timeOfDay();
  app.skills = new Skills(app);
  app.workshop = new Workshop(app);
  app.notices = new Notices(app);
  app.selfWork = new SelfWork(app);
  app.panels = new Panels(app);
  app.talk = initTalk(app);
  // The chat: from the keyboard button (ready to type), the conversation card, or anything she adds to send.
  app.openChat = (opts) => app.talk.open(opts);
  $('#chatMore').onclick = () => app.openChat();
  $('#chatCard').addEventListener('click', () => {
    if (!document.body.classList.contains('app-open')) app.openChat();
  });
  app.room = new Room(app);
  app.applyName(st.bearName);
  app.skills.render(st.skills);
  app.room.load();
  app.room.setWeather(st.weather);
  timeOfDay();
  if (st.bedtime?.on) app.setBedtime(st.bedtime);
  if (st.outfit) app.bear.setOutfit(st.outfit);
  setupExtras(app, { startVoice, startCamera, addPicture: (p) => (addPhoto(p), app.openChat({ type: true })) });
  app.setTimers(st.timers);
  setTimeout(() => app.notices.load(), 900);
  for (const b of st.builds) app.workshop.watch(b.id, { open: false });
  if (st.spend?.sleepy) goSleepy();
  app.pip = setupPip(app);
  // his system: the lines by his name, start-up, upgrades, the System panel; him peeking over panels; which of
  // her screens he is on
  app.peek = setupPeek(app);
  app.system = setupSystem(app);
  app.presence = setupPresence(app);
  startWhere();
  // his assistant side: Today (briefing, tasks, projects, quizzes), the canvas, his mode, web errands
  app.today = setupToday(app);
  app.canvas = setupCanvas(app);
  app.mode = setupMode(app);
  const errand = setupErrand(app);

  // the recipe card while she cooks
  app.cooking = setupCooking(app);

  const events = new EventSource('/api/events');
  events.addEventListener('cooking', (e) => app.cooking.set(JSON.parse(e.data)));
  // the Mac going to sleep while the app is open: her lists stay in reach; what she did meanwhile goes through after
  watchConnection(app, events);
  keepPocket();
  catchUp(app);
  events.addEventListener('build', (e) => app.workshop.onEvent(JSON.parse(e.data)));
  events.addEventListener('self', (e) => app.selfWork.onEvent(JSON.parse(e.data)));
  events.addEventListener('skill', (e) => {
    app.skills.update(JSON.parse(e.data));
    app.room.render();
  });
  events.addEventListener('moment', (e) => app.notices.add(JSON.parse(e.data)));
  events.addEventListener('outfit', (e) => {
    const o = JSON.parse(e.data);
    app.bear.setOutfit(o || null);
    app.bear.act('spin');
    app.bear.setMood('proud', 4000);
  });
  events.addEventListener('decor', (e) => app.room.setDecor?.(JSON.parse(e.data)));
  // the opening night's photo went into its frame on another device
  events.addEventListener('opening', (e) => {
    if (!app.opening?.active) app.room.setOpeningFrame(JSON.parse(e.data).frame);
  });
  events.addEventListener('room', (e) => {
    const r = JSON.parse(e.data);
    app.room.setObject(r.skill, r.object);
  });
  events.addEventListener('weather', (e) => {
    app.state.weather = JSON.parse(e.data);
    app.room.setWeather(app.state.weather);
    timeOfDay();
  });
  events.addEventListener('bedtime', (e) => app.setBedtime(JSON.parse(e.data)));
  events.addEventListener('timers', (e) => app.setTimers(JSON.parse(e.data)));
  events.addEventListener('timer_done', (e) => app.timerDone(JSON.parse(e.data)));
  events.addEventListener('call', (e) => app.incomingCall(JSON.parse(e.data)));
  // Something he made in the background (a research report): shown like anything else he shows.
  events.addEventListener('media', (e) => app.fx({ type: 'media', ...JSON.parse(e.data) }));
  // A list changed (by him, or ticked on another screen): every card of it shows it as it is now.
  events.addEventListener('lists', (e) => listChanged(JSON.parse(e.data).list));
  // A new chat began (maybe on another screen), or an earlier chat was named.
  events.addEventListener('chats', (e) => app.talk?.chatsChanged(JSON.parse(e.data || '{}')));
  events.addEventListener('milestone', () => app.room.load());
  events.addEventListener('upgrade', (e) => app.system?.upgrade(JSON.parse(e.data)));
  events.addEventListener('hop', (e) => app.onHop?.(JSON.parse(e.data)));
  events.addEventListener('tasks', () => app.today?.refresh('tasks'));
  events.addEventListener('mode', (e) => app.mode?.show(JSON.parse(e.data).mode));
  events.addEventListener('errand', (e) => errand(JSON.parse(e.data)));
  events.addEventListener('spend', (e) => {
    const s = JSON.parse(e.data);
    app.state.spend = s;
    if (s.sleepy && !app.sleepy) goSleepy();
  });

  // controls
  $('#btnMic').onclick = $('#runnerMic').onclick = () => (app.session.on ? endVoice() : startVoice());
  $('#btnType').onclick = () => app.openChat({ type: true });
  $('#typeBar').onsubmit = (e) => {
    e.preventDefault();
    const v = $('#typeInput').value;
    if (app.editing) {
      if (!v.trim()) return;
      app.editing = false;
      $('#editStrip').classList.add('hidden');
      $('#typeInput').value = '';
      fitTyping();
      app.redo('edit', v);
      return composerUi();
    }
    $('#typeInput').value = '';
    fitTyping();
    app.send(v);
    composerUi();
  };
  $('#editCancel').onclick = () => app.cancelEdit();
  $('#typeInput').addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && app.editing) {
      e.stopPropagation();
      app.cancelEdit();
    }
  });
  // The round button: talk out loud (nothing typed yet), or stop him (while he answers).
  $('#typeMic').onclick = () => (app.session.on ? endVoice() : startVoice());
  $('#typeStop').onclick = () => app.stopReply();
  // The typing box grows with what she writes (up to eight lines, then it scrolls), so she can see all of it.
  // Enter sends; Shift+Enter starts a new line.
  const MAX_TYPE = 8 * 22 + 18;
  const fitTyping = () => {
    const t = $('#typeInput');
    t.style.height = 'auto';
    t.style.height = `${Math.min(t.scrollHeight, MAX_TYPE)}px`;
    t.classList.toggle('scrolls', t.scrollHeight > MAX_TYPE);
  };
  $('#typeInput').addEventListener('input', fitTyping);
  $('#typeInput').addEventListener('input', composerUi);
  $('#typeInput').addEventListener('input', watchTyping);
  $('#typeInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      $('#typeBar').requestSubmit();
    }
  });
  // On a phone the picture button also offers the clipboard: Android will not paste a picture into a text box,
  // so a copied picture is read from the clipboard here instead. On a computer, paste (Cmd/Ctrl+V) works anywhere.
  const phoneClipboard = () => matchMedia('(pointer: coarse)').matches && !!navigator.clipboard?.read;
  // With her Google account connected for it, the menu also offers Google Photos (on any device).
  const googlePhotos = () => !!app.state?.google?.photos;
  $('#btnAttach').onclick = (e) => {
    if (!phoneClipboard() && !googlePhotos()) return $('#photoInput').click();
    $('#picPaste').classList.toggle('hidden', !phoneClipboard());
    $('#picGoogle').classList.toggle('hidden', !googlePhotos());
    e.stopPropagation();
    const menu = $('#picMenu');
    menu.classList.toggle('hidden');
    if (!menu.classList.contains('hidden')) setTimeout(() => document.addEventListener('click', () => menu.classList.add('hidden'), { once: true }));
  };
  $('#picChoose').onclick = () => $('#photoInput').click();
  $('#picPaste').onclick = () => pasteFromClipboard();
  $('#picGoogle').onclick = () => pickGooglePhotos();
  $('#photoInput').onchange = async (e) => {
    await takeFiles(e.target.files);
    e.target.value = '';
  };
  // Pasting a picture (a screenshot, an image copied from a page) adds it.
  document.addEventListener('paste', async (e) => {
    const files = [...(e.clipboardData?.items || [])].filter((i) => i.kind === 'file').map((i) => i.getAsFile()).filter(Boolean);
    if (files.length && (await takeFiles(files))) e.preventDefault();
  });
  // Dropping pictures anywhere on the window adds them.
  let dragDepth = 0;
  const dragging = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!dragging(e)) return;
    dragDepth++;
    document.body.classList.add('dropping');
  });
  window.addEventListener('dragleave', () => {
    if (--dragDepth <= 0) document.body.classList.remove('dropping');
  });
  window.addEventListener('dragover', (e) => {
    if (dragging(e)) e.preventDefault();
  });
  window.addEventListener('drop', async (e) => {
    if (!dragging(e)) return;
    e.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('dropping');
    if (!(await takeFiles(e.dataTransfer.files))) toast('Pictures and documents (PDF, Word or text) can be shared here');
  });
  $('#btnCam').onclick = () => (app.cam ? stopCamera() : startCamera());
  $('#camVideo').ondblclick = () => {
    app.camFacing = app.camFacing === 'environment' ? 'user' : 'environment';
    stopCamera();
    startCamera();
  };
  $('#camSnap').onclick = () => {
    const data = grabFrame(1024, 0.8);
    if (!data) return;
    if (app.session.ready && app.ws?.readyState === 1) {
      app.ws.send(JSON.stringify({ type: 'photo', images: [{ data, mime: 'image/jpeg' }], camera: true }));
      app.awaiting = true;
      toast(`Shown to ${app.nick}`);
    } else {
      addPhoto({ data, mime: 'image/jpeg' });
      app.openChat({ type: true });
      stopCamera();
    }
  };
  // Taps on the 3D room itself (shelf objects, the coat hook, keepsakes) when nothing on the page is in the way.
  const isBackground = (e) => app.world && !e.target.closest('button, a, input, textarea, select, label, .notice, .bubble, .type-bar, .build-pill, .cam-preview, .sheet, #bearBox');
  let press = null;
  $('#app').addEventListener('pointerdown', (e) => {
    if (!isBackground(e)) return;
    const hit = app.world.stage.pick(e.clientX, e.clientY);
    if (!hit) return;
    press = { hit, long: false, timer: setTimeout(() => {
      press.long = true;
      app.room.onPick(hit, { long: true });
    }, 550) };
  });
  const endPress = () => press && clearTimeout(press.timer);
  $('#app').addEventListener('pointerup', endPress);
  $('#app').addEventListener('pointercancel', () => (endPress(), (press = null)));
  $('#app').addEventListener('click', (e) => {
    const p = press;
    press = null;
    if (!p || p.long || !isBackground(e)) return;
    app.room.onPick(p.hit, { long: false });
  });
  // A pointer cursor over things that can be tapped (desktop).
  $('#app').addEventListener('pointermove', (e) => {
    if (!app.world || e.pointerType !== 'mouse') return;
    if (performance.now() - (app._hoverT || 0) < 80) return;
    app._hoverT = performance.now();
    $('#app').style.cursor = isBackground(e) && app.world.stage.pick(e.clientX, e.clientY) ? 'pointer' : '';
  });
  $('#bearBox').onclick = () => {
    const touched = app.world?.touch?.consumed(); // a stroke, boop, tickle or held paw got its own reaction
    if (app.audio.playing) {
      // Tap to interrupt: stop the voice (the whole typed reply, too) and let her speak right away.
      app.hush();
      app.discardAudio = true;
      app.muteUntil = 0;
      app.bear.yieldTurn?.();
      app.bear.setMood('surprised', 1200);
      return;
    }
    if (touched) return;
    const pokes = ['giggle', 'wave', 'hug', 'bounce', 'giggle', 'shrug'];
    app.bear.act(pokes[Math.floor(Math.random() * pokes.length)]);
  };
  addEventListener('pointermove', (e) => app.bear.lookAtPoint(e.clientX, e.clientY), { passive: true });
  addEventListener('pointerdown', (e) => app.bear.lookAtPoint(e.clientX, e.clientY), { passive: true });
  $('#btnShelf').onclick = () => app.skills.showShelf();
  $('#btnJournal').onclick = () => app.panels.showJournal();
  $('#btnSettings').onclick = () => app.panels.showSettings();
  $('#buildPill').onclick = () => app.workshop.show();

  requestAnimationFrame(tick);
  // He looks up when she opens the app or comes back to it, and says hello after a while away (hello-ui.js).
  app.hello = setupHello(app);
  // Hands-free: "Hey Ignacious" heard on this device starts a conversation.
  app.wake = new Wake(app, () => {
    if (app.session.on || app.sleepy || app.opening?.active) return;
    app.bear.setMood('curious', 2500);
    app.bear.lookAt(0, 0);
    startVoice();
  });
  app.wake.restore();
  // Eye contact from her face, if she switched it on (Settings); app.senses.summary() is a few words for the chat.
  app.senses = createSenses(app);
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js').catch(() => {});

  // Deep links used by screenshots and by notifications: ?mood=happy&act=wave&open=skill-id
  const q = new URLSearchParams(location.search);
  if (q.get('mood')) app.bear.setMood(q.get('mood'), 0);
  if (q.get('act')) setTimeout(() => app.bear.act(q.get('act')), 300);
  if (q.get('mode')) app.forceMode = q.get('mode');
  // Something she shared from another app (the share sheet posts to /share, which sends her to /?shared=<id>).
  if (q.get('shared')) openShared(app, q.get('shared'));
  // The app icon's shortcuts (?talk=1, ?type=1, ?camera=1) and his calls (?call=<id>).
  app.handleLaunch(q);
  // Back from signing in to Google (/api/google/callback sends her to /?google=connected or failed).
  if (q.get('google')) {
    const ok = q.get('google') === 'connected';
    setTimeout(() => toast(ok ? 'Google connected: he can read your email and calendar now' : 'Google sign-in did not finish; try again in Settings', 4200), 600);
    if (ok) setTimeout(() => app.bear.act('nod'), 900);
    history.replaceState(null, '', location.pathname);
  }
  setupWarmVoice(app);
}

function showLock() {
  hydrateIcons();
  // locked out on this device: the copy kept for when the Mac is off goes too
  forgetPocket();
  $('#lock').hidden = false;
  $('#app').inert = true;
  new Bear($('#lockBear')).setMood('curious', 0);
  setupLock();
  $('#lockForm').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api('/api/login', { passphrase: $('#lockPass').value });
      location.reload();
    } catch (err) {
      lockSays(err.status === 429 ? err.message : err.status ? 'That code isn’t right. Try again?' : 'He can’t be reached right now. Is the computer he lives on awake?');
      $('#lockPass').select();
    }
  };
  // A link with the code after # (like the demo's, on a website): it fills itself in. (What follows # never
  // reaches the server or its logs, and it is taken out of the address straight away.)
  const code = /(?:^#|&)code=([A-Za-z0-9-]{4,20})(?:&|$)/.exec(location.hash)?.[1];
  if (code) {
    history.replaceState(null, '', location.pathname + location.search);
    $('#lockPass').value = code;
    $('#lockForm').requestSubmit();
  }
}

boot();
