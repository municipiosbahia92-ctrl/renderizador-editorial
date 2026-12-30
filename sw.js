// Cada versão do aplicativo é guardada e servida inteira, de uma vez:
// página, estilo e scripts da mesma versão, com endereços versionados.
// A atualização baixa a versão nova completa para a cópia dela e só
// assume quando o editor confirma fora de uma renderização; até lá, a
// versão em uso segue inteira, sem mistura de arquivos entre versões.
const CACHE = 'renderizador-editorial-v0.12.1';
const ASSETS = ['./index.html', './styles.css?v=0.12.1',
  './app.js?v=0.12.1', './nucleo.js?v=0.12.1', './preservacao.js?v=0.12.1', './historico-eventos.js?v=0.12.1', './conferencia-codec.js?v=0.12.1', './taxa-qualidade.js?v=0.12.1',
  './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png'];
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(
    ASSETS.map((asset) => new Request(asset, { cache: 'reload' })))));
});
self.addEventListener('activate', (event) => {
  // A ativação apaga somente caches antigos do próprio aplicativo,
  // com o prefixo dele, preservando caches de outros projetos na
  // mesma origem.
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys
      .filter((k) => k.startsWith('renderizador-editorial-') && k !== CACHE)
      .map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
let promessaCache = null;
function cacheAberto() {
  if (!promessaCache) promessaCache = caches.open(CACHE);
  return promessaCache;
}
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  const caminho = './' + url.pathname.slice(new URL(self.registration.scope).pathname.length)
    + url.search;
  const navegacao = event.request.mode === 'navigate';
  const ehArquivoDoAplicativo = ASSETS.includes(caminho) || navegacao;
  if (!ehArquivoDoAplicativo) return;
  event.respondWith(cacheAberto().then(async (cache) => {
    const guardado = await cache.match(navegacao ? './index.html' : event.request,
      { ignoreSearch: navegacao });
    if (guardado) return guardado;
    const resposta = await fetch(event.request);
    if (resposta.ok) event.waitUntil(cache.put(event.request, resposta.clone()));
    return resposta;
  }));
});

// A versão nova só assume quando o editor confirma fora de uma
// renderização; até lá, a cópia em uso segue inteira.
self.addEventListener('message', (event) => {
  if (event.data && event.data.tipo === 'ativar-versao-nova') self.skipWaiting();
});
