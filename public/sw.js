'use strict';
// Service worker minimal : met en cache uniquement les fichiers statiques de l'interface (jamais /api/*).
// Stratégie réseau d'abord : l'appli reste à jour, le cache ne sert que si le serveur local est injoignable.
const CACHE = 'data-foot-static-v4';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'pages-b.js', 'icon.svg', 'manifest.webmanifest'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== self.location.origin || u.pathname.startsWith('/api/')) return; // le navigateur gère seul
  const known = FILES.some(f => new URL(f, self.location).pathname === u.pathname);
  if (!known) return;
  e.respondWith(fetch(r).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy)); }
    return res;
  }).catch(() => caches.match(r, { ignoreSearch: true })));
});
