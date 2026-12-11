// The everyday helpers' bits of screen:
// - a tray of small pills under the header: kitchen timers counting down, what is playing (rain, a lullaby...),
//   interpreter mode, and screen sharing, each with its own stop button
// - his phone call: a full-screen incoming call with a ringtone; Answer starts a voice chat about why he rang
// - screen sharing on a computer: in a voice chat he watches (a frame a second); otherwise one picture of it
// - the app icon's shortcuts (Talk, Type, Show him something): a tap on the big button starts them, since the
//   microphone and sound need a tap first
import { createSounds } from './sounds.js';
import { api, toast, $ } from './ui.js';
import { ICONS } from './icons.js';

const SOUND_NAMES = { rain: 'Rain', fire: 'Crackling fire', waves: 'Ocean waves', wind: 'Wind', night: 'Summer night', noise: 'Soft noise', lullaby: 'Music-box lullabies' };
const icon = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ''}</svg>`;
const clock = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
};

export function setupExtras(app, { startVoice, startCamera, addPicture }) {
  const tray = $('#tray');
  const sounds = (app.sounds = createSounds());

  // ---------- the tray ----------
  const pills = new Map(); // key -> element
  function pill(key, { icon: ic, text, stop, label, cls = '' }) {
    let el = pills.get(key);
    if (!el) {
      el = document.createElement('div');
      el.className = `tray-pill ${cls}`;
      el.innerHTML = `<span class="tp-ico">${icon(ic)}</span><span class="tp-text"></span><button type="button" class="tp-x">${icon('close')}</button>`;
      tray.append(el);
      pills.set(key, el);
    }
    el.querySelector('.tp-text').textContent = text;
    const x = el.querySelector('.tp-x');
    x.setAttribute('aria-label', label);
    x.title = label;
    x.onclick = stop;
    tray.classList.remove('hidden');
    return el;
  }
  function unpill(key) {
    pills.get(key)?.remove();
    pills.delete(key);
    tray.classList.toggle('hidden', !pills.size);
  }

  // ---------- kitchen timers ----------
  let timers = [];
  let tickId = null;
  const drawTimers = () => {
    const now = Date.now();
    const keep = new Set();
    for (const t of timers) {
      const key = `timer:${t.id}`;
      keep.add(key);
      const name = t.label ? t.label.charAt(0).toUpperCase() + t.label.slice(1) : 'Timer';
      pill(key, { icon: 'timer', text: `${name} ${clock(Date.parse(t.ends) - now)}`, label: `Stop the ${t.label || ''} timer`.replace(/\s+/g, ' '), cls: 'tp-timer', stop: () => api('/api/timers/cancel', { id: t.id }).catch(() => toast('Could not stop the timer')) });
    }
    for (const k of [...pills.keys()]) if (k.startsWith('timer:') && !keep.has(k)) unpill(k);
  };
  app.setTimers = (list) => {
    timers = Array.isArray(list) ? list : [];
    drawTimers();
    clearInterval(tickId);
    if (timers.length) tickId = setInterval(drawTimers, 500);
  };
  app.timerDone = (t) => {
    sounds.chime();
    navigator.vibrate?.([300, 150, 300, 150, 300]);
    const name = t.label ? `${t.label.charAt(0).toUpperCase()}${t.label.slice(1)} timer` : 'Timer';
    toast(`${name}: time's up`);
    app.bear.act?.('wave');
  };

  // ---------- sounds ----------
  sounds.onChange((name) => {
    if (name) pill('sound', { icon: name === 'lullaby' ? 'music' : 'speaker', text: SOUND_NAMES[name] || name, label: 'Stop the sound', stop: () => sounds.stop() });
    else unpill('sound');
  });
  app.playSound = (e) => {
    if (e.stop) return sounds.stop();
    if (!sounds.play(e.sound, e.minutes || 0)) toast('That sound is not here');
  };

  // ---------- interpreter mode ----------
  app.setTranslator = (e) => {
    if (!e.on) return unpill('translator');
    pill('translator', {
      icon: 'globe',
      text: `Interpreting: English and ${e.language}`,
      label: 'Stop interpreting',
      cls: 'tp-translate',
      stop: () => {
        unpill('translator');
        if (app.ws?.readyState === 1) app.note('App note: she tapped Stop on interpreter mode. Call translator with stop, then be yourself again and talk to her normally (in English).');
        else app.send('Stop translating now, please.');
      },
    });
  };

  // ---------- his call ----------
  let call = null;
  app.incomingCall = (item) => {
    if (call || app.session.on) {
      // Already talking: he just says it (the server does that when a voice chat is on).
      return;
    }
    const scr = $('#callScreen');
    $('#callWhy').textContent = '';
    scr.classList.remove('hidden');
    scr.setAttribute('aria-hidden', 'false');
    const stopRing = (() => {
      try {
        return sounds.ring();
      } catch {
        return () => {};
      }
    })();
    const buzz = setInterval(() => navigator.vibrate?.([500, 300, 500]), 2500);
    navigator.vibrate?.([500, 300, 500]);
    const end = () => {
      stopRing();
      clearInterval(buzz);
      clearTimeout(missed);
      navigator.vibrate?.(0);
      scr.classList.add('hidden');
      scr.setAttribute('aria-hidden', 'true');
      call = null;
    };
    const missed = setTimeout(() => {
      end();
      toast(`Missed call from ${app.nick}`);
    }, 45000);
    call = { id: item.id, end };
    $('#callAnswer').onclick = () => {
      end();
      startVoice({ call: item.id || '1' });
    };
    $('#callDecline').onclick = () => {
      end();
      // Said no on purpose: it does not come back later as a missed call.
      if (item.id) api('/api/inbox/seen', { ids: [item.id] }).catch(() => {});
      toast(`${app.nick} will try another time`);
    };
    $('#callAnswer').focus();
  };

  // ---------- screen sharing (a computer) ----------
  const canShare = !!navigator.mediaDevices?.getDisplayMedia && !matchMedia('(pointer: coarse)').matches;
  const btn = $('#btnScreen');
  if (canShare) btn.classList.remove('hidden');
  let screen = null;
  const stopScreen = () => {
    if (!screen) return;
    clearInterval(screen.timer);
    for (const t of screen.stream.getTracks()) t.stop();
    screen = null;
    btn.classList.remove('on');
    unpill('screen');
    if (app.ws?.readyState === 1) app.note('App note: she stopped sharing her screen.', { quiet: true });
  };
  app.stopScreen = stopScreen;
  const frame = (video, max, q) => {
    if (!video.videoWidth) return null;
    const s = Math.min(1, max / Math.max(video.videoWidth, video.videoHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(video.videoWidth * s);
    c.height = Math.round(video.videoHeight * s);
    c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', q).split(',')[1];
  };
  btn.onclick = async () => {
    if (screen) return stopScreen();
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 2 }, audio: false });
    } catch {
      return;
    }
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = stream;
    await video.play().catch(() => {});
    await new Promise((r) => setTimeout(r, 400));
    stream.getVideoTracks()[0].addEventListener('ended', stopScreen);
    // Not in a voice chat: one picture of the screen goes with her next message.
    if (!(app.session.on && app.ws?.readyState === 1)) {
      const data = frame(video, 1600, 0.85);
      for (const t of stream.getTracks()) t.stop();
      if (data) addPicture({ data, mime: 'image/jpeg' });
      return;
    }
    app.stopCamera?.();
    screen = { stream, timer: null };
    btn.classList.add('on');
    pill('screen', { icon: 'screen', text: 'Sharing your screen', label: 'Stop sharing your screen', cls: 'tp-screen', stop: stopScreen });
    app.note("App note: she is sharing her computer screen with you now, so you can see what she is looking at (a picture a second). Don't describe it unless she asks or it is clearly meant for you.", { quiet: true });
    screen.timer = setInterval(() => {
      if (!app.session.on || app.ws?.readyState !== 1) return stopScreen();
      if (!app.session.ready) return;
      const data = frame(video, 1024, 0.6);
      if (data) app.ws.send(JSON.stringify({ type: 'video', data }));
    }, 1000);
  };

  // ---------- shortcuts from the app icon, and calls from a notification ----------
  const prompt = (text, go) => {
    const p = $('#startPrompt');
    $('#startText').textContent = text;
    p.classList.remove('hidden');
    $('#startGo').onclick = () => {
      p.classList.add('hidden');
      go();
    };
    $('#startNo').onclick = () => p.classList.add('hidden');
    $('#startGo').focus();
  };
  app.handleLaunch = (q) => {
    if (q.get('call')) app.incomingCall({ id: q.get('call') });
    else if (q.get('talk')) prompt(`Talk to ${app.nick}`, () => startVoice());
    else if (q.get('camera')) prompt(`Show ${app.nick} something`, () => (startVoice(), setTimeout(startCamera, 600)));
    else if (q.get('doc')) app.attachDoc(q.get('doc'));
    else if (q.get('type')) {
      $('#typeBar').classList.remove('hidden');
      setTimeout(() => $('#typeInput').focus(), 100);
    } else return;
    history.replaceState(history.state, '', location.pathname);
  };
  // A notification tapped while the app was already open (the service worker passes it on).
  navigator.serviceWorker?.addEventListener('message', (e) => {
    if (e.data?.type === 'call' && e.data.id) app.incomingCall({ id: e.data.id });
  });
}
