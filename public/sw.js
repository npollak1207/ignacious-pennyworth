// Keeps the app shell available so it opens instantly; everything live (voice, chat, skills) needs the server.
const CACHE = 'brumm-shell-v1';
const SHELL = ['/', '/css/app.css', '/js/app.js', '/js/bear.js', '/js/audio.js', '/js/ui.js', '/js/skills-ui.js', '/js/workshop.js', '/js/panels.js', '/js/pip.js', '/js/mic-worklet.js', '/manifest.webmanifest', '/icons/icon-192.png'];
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
