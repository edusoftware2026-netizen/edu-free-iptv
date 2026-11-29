/* Service Worker mínimo para habilitar instalación PWA en Chrome/Edge (Windows).
   No cachea streams ni peticiones a paneles IPTV. */
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', () => {
  // Pass-through: deja que el navegador/proxy maneje todas las peticiones en vivo.
});
