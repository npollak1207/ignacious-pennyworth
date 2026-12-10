// Keeps the app shell available so it opens instantly; everything live (voice, chat, skills) needs the server.
// Also shows the bear's notifications (good mornings, reminders) when the app is closed.
const CACHE = 'brumm-shell-v3';
const SHELL = ['/', '/css/app.css', '/js/app.js', '/js/bear.js', '/js/svgsafe.js', '/js/audio.js', '/js/ui.js', '/js/skills-ui.js', '/js/workshop.js', '/js/panels.js', '/js/pip.js', '/js/room.js', '/js/notices.js', '/js/mic-worklet.js', '/js/icons.js', '/js/wake.js', '/js/wake-worklet.js', '/manifest.webmanifest', '/icons/icon-192.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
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
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      // If the app is on screen, the card in the app is enough (the event stream brings it too).
      if (wins.some((w) => w.visibilityState === 'visible')) return;
      return self.registration.showNotification(d.title || 'Your bear', {
        body: d.body || '',
        tag: d.tag,
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        data: { url: d.url || '/' },
      });
    }),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/', self.location.origin).href;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      const w = wins.find((x) => new URL(x.url).origin === self.location.origin);
      return w ? w.focus() : self.clients.openWindow(url);
    }),
  );
});
