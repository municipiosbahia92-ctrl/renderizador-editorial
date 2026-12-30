// Cada versão do aplicativo é guardada e servida inteira, de uma vez:
// página, estilo e scripts da mesma versão, com endereços versionados.
// A atualização baixa a versão nova completa para a cópia dela e só
// assume quando o editor confirma fora de uma renderização; até lá, a
// versão em uso segue inteira, sem mistura de arquivos entre versões.
const CACHE = 'renderizador-editorial-v0.12.4';
const ASSETS = ['./index.html', './styles.css?v=0.12.4',
  './app.js?v=0.12.4', './nucleo.js?v=0.12.4', './preservacao.js?v=0.12.4', './historico-eventos.js?v=0.12.4', './conferencia-codec.js?v=0.12.4', './taxa-qualidade.js?v=0.12.4',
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
  // Download em fluxo do vídeo preservado grande: o arquivo sai do
  // armazenamento privado em fluxo para o gerenciador de downloads
  // do aparelho, sem passar inteiro pela memória da página — a
  // folha de compartilhamento com centenas de megabytes derruba a
  // página antes de salvar.
  if (url.pathname.endsWith('/baixar-preservado')) {
    event.respondWith((async () => {
      const produtoId = url.searchParams.get('produto') || '';
      const nome = (url.searchParams.get('nome') || 'video.mp4')
        .replace(/[^\w. -]+/g, '_');
      if (!/^[\w-]+$/.test(produtoId)) {
        return new Response('produto inválido', { status: 400 });
      }
      try {
        const raiz = await navigator.storage.getDirectory();
        const pasta = await (await raiz.getDirectoryHandle('produtos'))
          .getDirectoryHandle(produtoId);
        const arquivo = await (await pasta.getFileHandle('video.mp4'))
          .getFile();
        return new Response(arquivo.stream(), {
          headers: {
            'Content-Type': 'video/mp4',
            'Content-Length': String(arquivo.size),
            'Content-Disposition':
              `attachment; filename="${nome}"`,
          },
        });
      } catch (_) {
        return new Response('vídeo preservado não encontrado',
          { status: 404 });
      }
    })());
    return;
  }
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
