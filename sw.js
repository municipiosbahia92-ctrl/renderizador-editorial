const CACHE = 'renderizador-editorial-v0.4.5';
const ASSETS = ['./', './index.html', './styles.css', './app.js', './nucleo.js',
  './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png'];
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  const caminho = './' + url.pathname.slice(new URL(self.registration.scope).pathname.length);
  const ehArquivoDoAplicativo = ASSETS.includes(caminho) || url.pathname.endsWith('/');
  if (!ehArquivoDoAplicativo) return;
  // Rede primeiro para a versão nova chegar ao aparelho; sem internet,
  // a cópia guardada abre o aplicativo inteiro.
  event.respondWith(fetch(event.request).then((resposta) => {
    const copia = resposta.clone();
    caches.open(CACHE).then((cache) => cache.put(event.request, copia));
    return resposta;
  }).catch(() => caches.match(event.request, { ignoreSearch: true })));
});

// A versão nova só assume quando o editor confirma fora de uma
// renderização; até lá, a cópia em uso segue inteira.
self.addEventListener('message', (event) => {
  if (event.data && event.data.tipo === 'ativar-versao-nova') self.skipWaiting();
});
