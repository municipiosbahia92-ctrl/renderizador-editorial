const CACHE = 'renderizador-editorial-v0.2.1';
const ASSETS = ['./', './index.html', './styles.css', './app.js', './nucleo.js',
  './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png'];
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;
  // Rede primeiro para a versão nova chegar ao aparelho; sem internet,
  // a cópia guardada abre o aplicativo inteiro.
  event.respondWith(fetch(event.request).then((resposta) => {
    const copia = resposta.clone();
    caches.open(CACHE).then((cache) => cache.put(event.request, copia));
    return resposta;
  }).catch(() => caches.match(event.request, { ignoreSearch: true })));
});
