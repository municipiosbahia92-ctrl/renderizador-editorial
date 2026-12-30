// Cada versão do aplicativo é guardada e servida inteira, de uma vez:
// página, estilo e scripts da mesma versão, com endereços versionados.
// A atualização baixa a versão nova completa para a cópia dela e só
// assume quando o editor confirma fora de uma renderização; até lá, a
// versão em uso segue inteira, sem mistura de arquivos entre versões.
const VERSAO = '0.13.3';
const COMPILACAO = '2026.12.30-1';
const CACHE = 'renderizador-editorial-v' + VERSAO + '-' + COMPILACAO;
// Conjunto inteiro da compilação, guardado de uma vez na
// instalação: página, estilo, scripts, biblioteca local do
// codificador, trabalhador, manifesto e versão. A ativação só
// acontece com o conjunto completo guardado; atualização que
// falha no meio preserva o conjunto anterior funcional.
const ASSETS = ['./index.html', './styles.css?v=0.13.3',
  './app.js?v=0.13.3', './nucleo.js?v=0.13.3',
  './manifest.webmanifest', './versao.json', './MANIFESTO.json',
  './icons/icon-192.png', './icons/icon-512.png',
  './x264/worker-autonomo.js',
  './x264/biblioteca/index.js', './x264/biblioteca/classes.js',
  './x264/biblioteca/const.js', './x264/biblioteca/errors.js',
  './x264/biblioteca/utils.js'];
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
      .filter((k) => k.startsWith('renderizador-editorial-v') && k !== CACHE)
      .map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Isolamento de origem cruzada nas respostas do aplicativo: com
// COOP e COEP declarados, a página ganha SharedArrayBuffer e o
// núcleo multithread do codificador usa os núcleos do aparelho.
// A hospedagem estática não declara cabeçalhos; quem declara é o
// trabalhador de serviço, nas respostas que ele já serve.
function comIsolamento(resposta) {
  const cabecalhos = new Headers(resposta.headers);
  cabecalhos.set('Cross-Origin-Opener-Policy', 'same-origin');
  cabecalhos.set('Cross-Origin-Embedder-Policy', 'require-corp');
  cabecalhos.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(resposta.body, { status: resposta.status,
    statusText: resposta.statusText, headers: cabecalhos });
}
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
    if (guardado) return comIsolamento(guardado);
    const resposta = await fetch(event.request);
    if (resposta.ok) event.waitUntil(cache.put(event.request, resposta.clone()));
    return comIsolamento(resposta);
  }));
});

// A versão nova só assume quando o editor confirma fora de uma
// renderização; até lá, a cópia em uso segue inteira.
self.addEventListener('message', (event) => {
  if (event.data && event.data.tipo === 'ativar-versao-nova') self.skipWaiting();
});
