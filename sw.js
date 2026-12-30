// Offline cache for the app shell. Music files never pass through here.
const CACHE = 'sonare-v10';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/library.js', 'js/player.js', 'js/tags.js', 'js/db.js', 'js/icons.js', 'js/demo.js', 'js/demo-worker.js', 'js/lyrics.js', 'js/analysis.js', 'js/analysis-core.js', 'js/analysis-worker.js', 'js/insights.js', 'js/viz.js', 'js/records.js', 'js/backup.js', 'js/chord-edit.js', 'js/practice-log.js', 'js/practice.js', 'js/practice-core.js', 'js/midi.js', 'js/piano.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // network first, cache fallback (so updates show up right away)
  e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
