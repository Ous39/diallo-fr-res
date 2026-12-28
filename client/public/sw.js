// Makes the installed app open with a clear message when there is no Internet.
// Sales, prices and stock are never stored here: they always come from the server.
const CACHE = "diallo-offline-1", FILES = ["/offline.html", "/app/icon-192.png"];

self.addEventListener("install", event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", event => event.waitUntil(caches.keys()
  .then(names => Promise.all(names.filter(name => name !== CACHE).map(name => caches.delete(name)))).then(() => self.clients.claim())));
self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.mode === "navigate") event.respondWith(fetch(request).catch(() => caches.match("/offline.html")));
  else if (request.method === "GET" && request.url === self.location.origin + FILES[1]) event.respondWith(caches.match(request).then(saved => saved || fetch(request)));
});
