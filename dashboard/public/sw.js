const cacheName = 'jinjin-home-v7';
const shell = ['/', '/styles.css', '/app.js', '/family.js', '/minime.js', '/rooms.js', '/player.js', '/draw.js', '/fonts/fonts.css', '/characters/kongsuni.webp', '/characters/tayo.webp', '/characters/titipo.webp', '/manifest.webmanifest', '/icon.png', '/icon-512.png', '/meadow.webp'];
self.addEventListener('install', event => event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell)).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('jinjin-home-') && key !== cacheName).map(key => caches.delete(key)))).then(() => self.clients.claim())
));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || !shell.includes(url.pathname)) return;
  event.respondWith(fetch(event.request).catch(() => caches.match(url.pathname)));
});
