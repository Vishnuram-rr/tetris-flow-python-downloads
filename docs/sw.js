/* App shell only. No cloud requests, analytics, or player data in this cache. */
const CACHE = 'tetris-flow-shell-v10';
const SHELL = ['./', './index.html', './styles.css', './mobile.css', './themes.css', './startup.js', './app.js', './engine.js',
  './input.js', './bindings.js', './audio.js', './storage.js', './progress.js',
  './mobile.js', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png'];
self.addEventListener('install', event => {
  // Atomic precache: failed downloads leave the previous complete version available.
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key =>
    key.startsWith('tetris-flow-shell-') && key !== CACHE).map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  // Serve one complete version consistently, even when connectivity disappears mid-game.
  event.respondWith(caches.open(CACHE).then(async cache => {
    const cached = await cache.match(event.request, { ignoreSearch: true });
    if (cached) return cached;
    try { return await fetch(event.request); }
    catch {
      if (event.request.mode === 'navigate') return await cache.match('./index.html');
      return Response.error();
    }
  }));
});
