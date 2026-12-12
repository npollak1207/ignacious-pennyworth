// Keeps the app shell available so it opens instantly; everything live (voice, chat, skills) needs the server.
// Also shows the bear's notifications (good mornings, reminders) when the app is closed.
const CACHE = 'brumm-shell-v34';
const SHELL = ['/', '/css/app.css', '/js/app.js', '/js/bear.js', '/js/svgsafe.js', '/js/audio.js', '/js/ui.js', '/js/skills-ui.js', '/js/workshop.js', '/js/self-ui.js', '/js/panels.js', '/js/pip.js', '/js/room.js', '/js/notices.js', '/js/mic-worklet.js', '/js/icons.js', '/js/wake.js', '/js/wake-worklet.js', '/js/calendar-ui.js', '/js/passkeys-ui.js', '/js/share-ui.js', '/js/voice-warm.js', '/js/talk-ui.js', '/js/media-ui.js', '/js/turns.js', '/js/cards.js', '/js/sounds.js', '/js/extras.js', '/js/speech-text.js', '/js/math.js', '/js/energy.js', '/js/hello-ui.js', '/js/system-ui.js', '/js/presence-ui.js', '/js/peek-ui.js', '/js/home-ui.js', '/js/phone-ui.js', '/js/where-ui.js', '/js/setup-ui.js', '/js/cooking-ui.js', '/js/pocket.js', '/js/speech-pieces.js', '/js/senses/senses.js', '/js/senses/face.js', '/js/senses/face-logic.js', '/js/senses/wake-embed.js', '/js/world/room/looks.js', '/js/decor-ui.js', '/js/knows-ui.js', '/js/assist-ui.js', '/manifest.webmanifest', '/icons/icon-192.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
// The on-device models (about 35 MB, only fetched once she turns on the wake word or eye contact) are kept in a
// cache of their own and served from it first. Bump this when scripts/vendor-senses.mjs changes a version.
const SENSES_CACHE = 'brumm-senses-mp1.3.0-ort1.31.1-oww0.5.1';
// three.js (about 3 MB, versioned in its folder) is served from its own cache first too. Bump with the version.
const THREE_CACHE = 'brumm-three-r187';
// His picture as he looks right now (outfit and all), sent by the app (peek-ui.js), for his notifications.
const LOOK_CACHE = 'brumm-look';
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== SENSES_CACHE && k !== THREE_CACHE && k !== LOOK_CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('message', (e) => {
  const d = e.data;
  if (d?.type !== 'look' || typeof d.png !== 'string' || !d.png.startsWith('data:image/png;base64,') || d.png.length > 600_000) return;
  e.waitUntil(caches.open(LOOK_CACHE).then((c) => c.put('/look', new Response(d.png, { headers: { 'content-type': 'text/plain' } }))));
});
const lookNow = () =>
  caches
    .open(LOOK_CACHE)
    .then((c) => c.match('/look'))
    .then((r) => (r ? r.text() : null))
    .catch(() => null);
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  const vendored = e.request.method === 'GET' && url.origin === location.origin && /^\/vendor\/(mediapipe|onnx[^/]*|three)\//.test(url.pathname);
  if (vendored) {
    e.respondWith(
      caches.open(url.pathname.startsWith('/vendor/three/') ? THREE_CACHE : SENSES_CACHE).then((c) =>
        c.match(e.request).then((hit) => hit || fetch(e.request).then((res) => (res.ok && c.put(e.request, res.clone()), res))),
      ),
    );
    return;
  }
  // Not GET (e.g. the share sheet's POST to /share): straight to the server, untouched.
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (/^\/(api|live|frame|shot|asset)\b/.test(url.pathname)) return;
  // Network first, so new versions show up right away; the cache is the fallback when offline.
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('/'))),
  );
});

self.addEventListener('push', (e) => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch {
    d = { body: e.data?.text() };
  }
  e.waitUntil(
    Promise.all([self.clients.matchAll({ type: 'window', includeUncontrolled: true }), lookNow()]).then(([wins, look]) => {
      // If the app is on screen, the card in the app is enough (the event stream brings it too).
      if (wins.some((w) => w.visibilityState === 'visible')) return;
      return self.registration.showNotification(d.title || 'Your bear', {
        body: d.body || '',
        tag: d.tag,
        icon: look || '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        data: { url: d.url || '/', call: !!d.call },
        // His call rings (vibrates) and stays until she answers or says not now.
        ...(d.call ? { requireInteraction: true, renotify: true, vibrate: [600, 300, 600, 300, 600, 300, 600], actions: [{ action: 'answer', title: 'Answer' }, { action: 'decline', title: 'Not now' }] } : {}),
      });
    }),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  if (e.action === 'decline') return;
  const url = new URL(e.notification.data?.url || '/', self.location.origin);
  const call = e.notification.data?.call ? url.searchParams.get('call') : null;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      const w = wins.find((x) => new URL(x.url).origin === self.location.origin);
      if (!w) return self.clients.openWindow(url.href);
      // The app is open in the background: it shows his call (Answer needs a tap there, for the microphone).
      if (call) w.postMessage({ type: 'call', id: call });
      return w.focus();
    }),
  );
});
