// Offline cache. Bump VERSION on every deploy so iPads pick up the new files.
const VERSION = 'v10';
const FILES = ['./', 'index.html', 'app.js', 'omr.js', 'xlsx.mini.min.js', 'manifest.json', 'icon.png'];

self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))) /* skip HTTP cache, else a stale file gets pinned */.then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => e.respondWith(caches.match(e.request).then(r => r || fetch(e.request))));
