import { VERSAO_APLICATIVO, PRESETS_SAIDA, PRESET_PADRAO, ErroPacote, ErroCancelamento, abrirPacote, Renderizador, quadrosDeclarados, renderizarPacote, limparSaidasAnteriores, montarRegistroHistorico, aplicarLeituraHistorico, aplicarRenderizacaoHistorico, aplicarTentativaHistorico, aplicarSalvamentoHistorico,
  normalizarRegistroHistorico, filtrarHistorico, mesclarHistorico, historicoParaZip, lerHistoricoZip, lerEstadoRetomada, descartarRetomada, abrirPacoteGuardado, infoArmazenamento, declaracaoModoMemoria, revogarUrlTemporariaDepois, lerPecaConcluida, lerResumoPecaConcluida, decidirAberturaPecaGuardada, registrarInicioApresentacaoPeca, registrarApresentacaoEstavelPeca, registrarInicioSalvamentoPeca, registrarFimSalvamentoPeca, descartarPecaConcluida, liberarRecursosRenderizacao, arquivoParaCompartilhar, enxugarRelatorio } from './nucleo.js?v=0.11.12';

const VERSAO = VERSAO_APLICATIVO;
const $ = (id) => document.getElementById(id);
function comportamentoRolagem() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}
// Compartilhar arquivo pela folha do iPhone, com download como rota
// reserva: uma só implementação para vídeo, relatório, histórico e
// diagnóstico.
// Arquivo grande vai direto à folha, sem a sondagem prévia de
// compartilhamento: sondar um vídeo de mais de um gigabyte faz o
// navegador materializar o arquivo antes da folha, e o pico de
// memória do salvamento é o que derruba a página em 4K.
const BYTES_SEM_SONDAGEM_COMPARTILHAR = 256 * 1024 * 1024;
async function compartilharArquivo(arquivo, titulo) {
  try {
    const sondar = arquivo.size <= BYTES_SEM_SONDAGEM_COMPARTILHAR;
    if (navigator.share &&
        (!sondar || !navigator.canShare ||
         navigator.canShare({ files: [arquivo] }))) {
      await navigator.share({ files: [arquivo], title: titulo });
      return 'compartilhado';
    }
    throw new Error('sem compartilhamento de arquivo');
  } catch (erro) {
    if (erro && erro.name === 'AbortError') return 'cancelado';
    return exportarArquivo(arquivo);
  }
}
// Exportação leve: o navegador entrega o arquivo aos Arquivos sem a
// folha de compartilhamento nem a extensão de Fotos no caminho —
// rota manual de salvamento para a peça grande, com o menor pico de
// memória. De lá, o editor salva em Fotos pelo próprio aparelho.
function exportarArquivo(arquivo) {
  const url = URL.createObjectURL(arquivo);
  const link = document.createElement('a');
  link.href = url; link.download = arquivo.name;
  document.body.append(link);
  link.click();
  link.remove();
  // O endereço permanece válido até o navegador concluir a
  // entrega do arquivo; a revogação é agendada para depois dela.
  revogarUrlTemporariaDepois(url);
  return 'baixado';
}

// Modo de armazenamento em memória declarado na tela, nos pontos em
// que a retomada e o histórico são oferecidos, com a mesma
// informação que o relatório registra. Histórico sem banco interno
// também vive na memória da sessão e entra na mesma declaração.
let historicoEmMemoria = false;
function atualizarDeclaracaoModoMemoria() {
  const declaracao = declaracaoModoMemoria(infoArmazenamento()) ||
    (historicoEmMemoria
      ? 'Histórico em memória nesta sessão: fechar o aplicativo ' +
        'encerra o histórico guardado. Exporte o histórico para ' +
        'guardar a cópia nos Arquivos.'
      : null);
  for (const id of ['aviso-memoria-pauta', 'aviso-memoria-retomada',
      'aviso-memoria-historico']) {
    const aviso = $(id);
    if (!aviso) continue;
    aviso.textContent = declaracao || '';
    aviso.hidden = !declaracao;
  }
  return declaracao;
}

// Atualização fora de render: o botão visível busca a versão nova no
// servidor e, havendo uma, instala e aplica automaticamente. Durante uma
// renderização, a versão nova espera e entra quando ela terminar.
let trabalhadorEsperando = null;
let registroTrabalhador = null;
let recarregandoPorAtualizacao = false;
let aplicarAtualizacaoAutomaticamente = false;
let buscandoAtualizacao = false;
function renderEmAndamento() {
  try { return typeof sinalRender !== 'undefined' && !!sinalRender; }
  catch { return false; }
}
function statusAtualizacao(texto) { $('status-atualizacao').textContent = texto; }
function aplicarAtualizacao() {
  if (!trabalhadorEsperando) return false;
  if (renderEmAndamento()) {
    aplicarAtualizacaoAutomaticamente = true;
    statusAtualizacao('Versão nova após a renderização.');
    $('texto-atualizacao').textContent = 'Entra após a renderização.';
    $('cartao-atualizacao').hidden = false;
    return true;
  }
  statusAtualizacao('Atualizando…');
  $('texto-atualizacao').textContent = 'Atualizando…';
  $('cartao-atualizacao').hidden = false;
  trabalhadorEsperando.postMessage({ tipo: 'ativar-versao-nova' });
  return true;
}
function oferecerAtualizacao() {
  if (!trabalhadorEsperando) return;
  if (aplicarAtualizacaoAutomaticamente) { aplicarAtualizacao(); return; }
  statusAtualizacao(renderEmAndamento()
    ? 'Versão nova após a renderização.'
    : 'Versão nova disponível.');
  $('texto-atualizacao').textContent = renderEmAndamento()
    ? 'Entra após a renderização.'
    : 'Atualize antes de começar.';
  $('cartao-atualizacao').hidden = false;
}
function compararVersoes(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}
async function buscarAtualizacao() {
  if (buscandoAtualizacao) return;
  if (!('serviceWorker' in navigator)) {
    statusAtualizacao('Sem atualização neste navegador. Use o Safari.');
    return;
  }
  if (!navigator.onLine) {
    statusAtualizacao('Sem internet. Conecte-se e tente de novo.');
    return;
  }
  buscandoAtualizacao = true;
  aplicarAtualizacaoAutomaticamente = true;
  $('btn-buscar-atualizacao').disabled = true;
  statusAtualizacao('Buscando atualização…');
  try {
    if (!registroTrabalhador) registroTrabalhador = await navigator.serviceWorker.ready;
    if (registroTrabalhador.waiting && navigator.serviceWorker.controller) {
      trabalhadorEsperando = registroTrabalhador.waiting;
      aplicarAtualizacao();
      return;
    }
    let versaoServidor = null;
    try {
      const resposta = await fetch('versao.json?t=' + Date.now(), { cache: 'no-store' });
      if (resposta.ok) versaoServidor = (await resposta.json()).versao || null;
    } catch { /* a conferência pelo trabalhador abaixo segue valendo */ }
    // O aplicativo instalado na tela de início tem armazenamento próprio,
    // separado do navegador, e pode ficar preso numa versão guardada
    // antiga enquanto o navegador já está na nova. Por isso a busca
    // insiste: havendo versão nova no servidor, ela repete a conferência
    // do trabalhador por até um minuto, em vez de desistir na primeira
    // resposta vazia da propagação ou do cache da hospedagem.
    const limite = Date.now() + 60000;
    let ultimaConferencia = 0;
    while (Date.now() < limite) {
      if (registroTrabalhador.waiting && navigator.serviceWorker.controller) {
        trabalhadorEsperando = registroTrabalhador.waiting;
        aplicarAtualizacao();
        return;
      }
      if (Date.now() - ultimaConferencia >= 4000) {
        ultimaConferencia = Date.now();
        await registroTrabalhador.update().catch(() => {});
        continue;
      }
      if (!registroTrabalhador.installing
        && !(versaoServidor && compararVersoes(versaoServidor, VERSAO) > 0)) break;
      statusAtualizacao('Baixando versão nova…');
      await new Promise((r) => setTimeout(r, 400));
    }
    if (registroTrabalhador.waiting && navigator.serviceWorker.controller) {
      trabalhadorEsperando = registroTrabalhador.waiting;
      aplicarAtualizacao();
      return;
    }
    if (trabalhadorEsperando) { aplicarAtualizacao(); return; }
    aplicarAtualizacaoAutomaticamente = false;
    if (versaoServidor && compararVersoes(versaoServidor, VERSAO) > 0) {
      statusAtualizacao('Versão ' + versaoServidor + ' ainda não chegou. Tente de novo em instantes.');
    } else {
      statusAtualizacao('Versão mais recente: ' + VERSAO + '.');
    }
  } catch (e) {
    aplicarAtualizacaoAutomaticamente = false;
    statusAtualizacao('Falha ao buscar (' + (e.message || e) + '). Confira a internet.');
  } finally {
    buscandoAtualizacao = false;
    $('btn-buscar-atualizacao').disabled = false;
  }
}
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (recarregandoPorAtualizacao) return;
    recarregandoPorAtualizacao = true;
    location.reload();
  });
  // updateViaCache 'none': a conferência de atualização sempre busca o
  // trabalhador no servidor, sem passar pelo cache da hospedagem, para o
  // aplicativo instalado não ficar preso na versão guardada antiga.
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(async (registro) => {
    registroTrabalhador = registro;
    registro.addEventListener('updatefound', () => {
      const novo = registro.installing;
      if (!novo) return;
      novo.addEventListener('statechange', () => {
        if (novo.state === 'installed' && navigator.serviceWorker.controller) {
          trabalhadorEsperando = registro.waiting || novo;
          oferecerAtualizacao();
        }
      });
    });
    if (registro.waiting && navigator.serviceWorker.controller) {
      trabalhadorEsperando = registro.waiting; oferecerAtualizacao();
    }
    registro.update().catch(() => {});
    // Ao abrir com internet, havendo versão nova no servidor, ela é
    // buscada, instalada e aplicada automaticamente, fora de
    // renderização, sem depender de o editor lembrar do botão. É o que
    // destrava o aplicativo instalado preso numa versão guardada antiga.
    if (navigator.onLine && !renderEmAndamento()) {
      try {
        const resposta = await fetch('versao.json?t=' + Date.now(), { cache: 'no-store' });
        const versaoServidor = resposta.ok ? (await resposta.json()).versao : null;
        if (versaoServidor && compararVersoes(versaoServidor, VERSAO) > 0) buscarAtualizacao();
      } catch { /* sem internet ou servidor fora do ar: a versão guardada segue */ }
    }
    const pronto = await navigator.serviceWorker.ready;
    $('offline').textContent = pronto.active
      ? 'Pronto offline.'
      : 'Guardando para uso offline…';
  }).catch((e) => { $('offline').textContent = 'Offline indisponível (' + (e.message || e) + '). Abra com internet e tente de novo.'; });
} else {
  $('offline').textContent = 'Sem suporte offline. Use o Safari atualizado.';
}
$('btn-buscar-atualizacao').addEventListener('click', buscarAtualizacao);
$('btn-atualizar').addEventListener('click', () => {
  aplicarAtualizacaoAutomaticamente = true;
  if (!aplicarAtualizacao()) buscarAtualizacao();
});
$('btn-atualizar-depois').addEventListener('click', () => { $('cartao-atualizacao').hidden = true; });

// Passo 1 e 2: pacote, conferência e prévia dos quadros declarados.
let pacoteAtual = null;
let renderizadorAtual = null;
// Qualidade da renderização, escolhida na tela da pauta: padrão
// Full HD, última escolha lembrada neste aparelho para a pauta
// seguinte. Trocar não pede o pacote de novo.
const CHAVE_QUALIDADE = 'renderizador-qualidade';
let qualidadeAtual = PRESET_PADRAO;
try {
  const lembrada = localStorage.getItem(CHAVE_QUALIDADE);
  if (lembrada && PRESETS_SAIDA[lembrada]) qualidadeAtual = lembrada;
} catch { /* sem memória, vale o padrão */ }
function aplicarQualidade(id, lembrar = true) {
  if (!PRESETS_SAIDA[id]) return qualidadeAtual;
  qualidadeAtual = id;
  for (const botao of document.querySelectorAll('.opcao-qualidade')) {
    botao.setAttribute('aria-pressed',
      botao.dataset.preset === id ? 'true' : 'false');
  }
  if (lembrar) {
    try { localStorage.setItem(CHAVE_QUALIDADE, id); } catch { /* segue */ }
  }
  return qualidadeAtual;
}
for (const botao of document.querySelectorAll('.opcao-qualidade')) {
  botao.addEventListener('click', () => aplicarQualidade(botao.dataset.preset));
}
aplicarQualidade(qualidadeAtual, false);
let filaDesenho = Promise.resolve();
let conferenciasPacote = [];
let previaDesenhada = false;
function escaparHtml(texto) {
  return String(texto).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
function statusPacote(texto) { $('status-pacote').textContent = texto; }
// Uma fase por tela: só o cartão da fase atual fica à vista, com o
// que o editor usa nela e uma ação principal. O processo interno não
// aparece; cada coisa surge na fase em que é usada.
function mostrarEtapa(etapa) {
  const cartoes = { 1: 'cartao-passo1', 2: 'cartao-pauta', 3: 'cartao-render', 4: 'cartao-pronto' };
  for (const [numero, id] of Object.entries(cartoes)) $(id).hidden = Number(numero) !== etapa;
}
// Conferências detalhadas vivem internamente, para relatório e
// análise; a tela mostra somente o desfecho em linguagem simples.
function desenharConferencias() {}
function registrarConferencia(id, titulo, detalhe) {
  const item = { id, titulo, ok: true, detalhe };
  const i = conferenciasPacote.findIndex((x) => x.id === id);
  if (i >= 0) conferenciasPacote[i] = item;
  else conferenciasPacote.push(item);
  desenharConferencias();
}
// Cartazes Feed e Stories dentro do pacote: a aba Cartazes fica
// sempre na tela final, ao lado de Vídeo e de Matéria e legenda, no
// momento de salvar e postar. Tocar na miniatura abre em
// tela cheia; o botão de baixar salva pela folha de compartilhamento
// com os bytes exatos do pacote.
const PECAS_CARTAZ = [{ campo: 'feed', nome: 'Feed' },
  { campo: 'stories', nome: 'Stories' }];
let cartazesUrls = {};
let cartazesSalvos = {};
function fecharCartazTelaCheia() {
  const caixa = $('cartaz-tela-cheia');
  if (caixa) caixa.hidden = true;
  const img = $('cartaz-tela-cheia-img');
  if (img) img.removeAttribute('src');
}
// Conferência do vídeo em texto corrido, na aba própria da tela
// final: o que confere na cor predominante do texto, o que não
// confere em vermelho, com o detalhe do que não conferiu. A aba
// aparece quando algo não confere; o relatório guarda tudo.
function mostrarConferencia(relatorio, defeitos) {
  const aba = $('aba-postagem-conferencia');
  const texto = $('texto-conferencia');
  if (!aba || !texto) return;
  let itens = (relatorio && relatorio.conferencias) || [];
  if (!itens.length && defeitos && defeitos.length) {
    itens = defeitos.map((d) => ({ titulo: d.item, ok: false,
      detalhe: `medido ${d.medido}, vigente ${d.vigente}` }));
  }
  texto.textContent = '';
  itens.forEach((item, i) => {
    if (i) texto.append(document.createTextNode(', '));
    const trecho = document.createElement('span');
    trecho.className = item.ok ? 'confere' : 'nao-confere';
    trecho.textContent = item.ok
      ? `${item.titulo} confere`
      : `${item.titulo} não confere` +
        (item.detalhe ? ` (${String(item.detalhe).replace(/\.$/, '')})` : '');
    texto.append(trecho);
  });
  if (itens.length) texto.append(document.createTextNode('.'));
  aba.hidden = !(defeitos && defeitos.length);
}
// O aviso na aba Vídeo diz diretamente o que não conferiu, nomeando
// cada item com o detalhe dele; a aba Conferência guarda o texto
// corrido completo e o relatório, tudo.
function mensagemNaoConferiu(relatorio, defeitos) {
  const detalhes = new Map(((relatorio && relatorio.conferencias) || [])
    .filter((item) => !item.ok)
    .map((item) => [item.titulo, item.detalhe]));
  const nomeados = (defeitos || []).map((defeito) => {
    const detalhe = detalhes.get(defeito.item) ||
      (defeito.medido != null
        ? `medido ${defeito.medido}, vigente ${defeito.vigente}` : '');
    return `${defeito.item} não conferiu` +
      (detalhe ? ` (${String(detalhe).replace(/\.$/, '')})` : '');
  });
  return `${nomeados.join(', ')}. O vídeo está preservado.`;
}
function limparCartazes() {
  const urlsAnteriores = Object.values(cartazesUrls);
  cartazesUrls = {};
  cartazesSalvos = {};
  fecharCartazTelaCheia();
  mostrarConferencia(null, []);
  selecionarAba($('cartao-pronto')?.querySelector('[data-abas]'), 'video');
  for (const id of ['cartazes-salvar-lista']) {
    if ($(id)) $(id).innerHTML = '';
  }
  // Os endereços dos cartazes são revogados depois de saírem da
  // tela, com a revogação agendada para depois do uso concluído.
  for (const url of urlsAnteriores) revogarUrlTemporariaDepois(url);
}
function statusCartaz(campo) {
  const peca = PECAS_CARTAZ.find((x) => x.campo === campo);
  return cartazesSalvos[campo] ? `${peca.nome} salvo.` : '';
}
function desenharCartazes() {
  const cartazes = (pacoteAtual && pacoteAtual.cartazes) || {};
  const presentes = PECAS_CARTAZ.filter((peca) => cartazes[peca.campo]);
  if (!presentes.length) {
    const lista = $('cartazes-salvar-lista');
    if (lista) {
      lista.innerHTML = '';
      const aviso = document.createElement('p');
      aviso.className = 'status-cartaz';
      aviso.textContent = 'Este pacote não traz cartazes.';
      lista.appendChild(aviso);
    }
    return;
  }
  for (const idLista of ['cartazes-salvar-lista']) {
    const lista = $(idLista);
    if (!lista) continue;
    lista.innerHTML = '';
    for (const peca of presentes) {
      const figura = document.createElement('figure');
      figura.className = `cartaz cartaz-${peca.campo}`;
      const miniatura = document.createElement('button');
      miniatura.type = 'button';
      miniatura.className = 'cartaz-miniatura';
      miniatura.setAttribute('aria-label', `Ver cartaz ${peca.nome} em tela cheia`);
      const img = document.createElement('img');
      img.src = cartazesUrls[peca.campo];
      img.alt = `Cartaz ${peca.nome}`;
      miniatura.appendChild(img);
      miniatura.addEventListener('click', () => abrirCartazTelaCheia(peca.campo));
      const nome = document.createElement('figcaption');
      nome.textContent = peca.nome;
      const salvar = document.createElement('button');
      salvar.type = 'button';
      salvar.className = 'secondary discreto btn-icone';
      salvar.setAttribute('aria-label', `Salvar cartaz ${peca.nome}`);
      salvar.title = `Salvar cartaz ${peca.nome}`;
      salvar.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v11M7.5 10.5L12 15l4.5-4.5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg><span>Salvar</span>';
      salvar.addEventListener('click', () => salvarCartaz(peca.campo));
      const status = document.createElement('p');
      status.className = 'status-cartaz';
      status.setAttribute('role', 'status');
      status.setAttribute('aria-live', 'polite');
      status.dataset.statusCartaz = peca.campo;
      status.textContent = statusCartaz(peca.campo);
      figura.append(miniatura, nome, salvar, status);
      lista.appendChild(figura);
    }
  }
}
function atualizarCartazes() {
  limparCartazes();
  const cartazes = (pacoteAtual && pacoteAtual.cartazes) || {};
  for (const peca of PECAS_CARTAZ) {
    if (cartazes[peca.campo]) {
      cartazesUrls[peca.campo] =
        URL.createObjectURL(cartazes[peca.campo].arquivo);
    }
  }
  desenharCartazes();
}
function abrirCartazTelaCheia(campo) {
  const caixa = $('cartaz-tela-cheia');
  const img = $('cartaz-tela-cheia-img');
  if (!caixa || !img || !cartazesUrls[campo]) return;
  const peca = PECAS_CARTAZ.find((x) => x.campo === campo);
  img.src = cartazesUrls[campo];
  img.alt = `Cartaz ${peca.nome}`;
  caixa.hidden = false;
  $('btn-fechar-cartaz')?.focus({ preventScroll: true });
}
async function salvarCartaz(campo) {
  const cartaz = pacoteAtual && pacoteAtual.cartazes &&
    pacoteAtual.cartazes[campo];
  if (!cartaz) return;
  const slug = String(pacoteAtual.manifesto.producao.slug || 'pauta')
    .replace(/[^a-zA-Z0-9-_]+/g, '-').replace(/^-+|-+$/g, '') || 'pauta';
  const arquivo = new File([cartaz.arquivo],
    `cartaz-${campo}-${slug}.png`, { type: 'image/png' });
  const desfecho = await compartilharArquivo(arquivo,
    pacoteAtual.manifesto.producao.manchete);
  // Cancelar a folha não muda estado nenhum e não marca como salvo;
  // o estado curto só aparece com o compartilhamento concluído.
  if (desfecho === 'cancelado') return;
  cartazesSalvos[campo] = true;
  for (const status of document.querySelectorAll(
      `[data-status-cartaz="${campo}"]`)) {
    status.textContent = statusCartaz(campo);
  }
}
$('btn-fechar-cartaz')?.addEventListener('click', fecharCartazTelaCheia);
$('cartaz-tela-cheia')?.addEventListener('click', (evento) => {
  if (evento.target === $('cartaz-tela-cheia') ||
      evento.target === $('cartaz-tela-cheia-img')) {
    fecharCartazTelaCheia();
  }
});
document.addEventListener('keydown', (evento) => {
  if (evento.key === 'Escape') fecharCartazTelaCheia();
});
async function desenharQuadro(quadro, rotulo = '') {
  if (!renderizadorAtual || !pacoteAtual) return;
  const total = pacoteAtual.linha.duracao_quadros;
  const alvo = Math.min(total - 1, Math.max(0, Math.round(Number(quadro) || 0)));
  const inicio = performance.now();
  const ctx = $('previa').getContext('2d');
  const resultado = await renderizadorAtual.desenhar(ctx, alvo);
  previaDesenhada = true;
  void inicio; void rotulo;
  $('status-quadro').textContent = '';
  desenharConferencias();
  return resultado;
}
// Carregamento do pacote em círculo com porcentagem, na mesma
// animação do avanço da renderização: o arco fecha o círculo ao
// chegar em cem por cento.
function mostrarProgressoPacote(fracao) {
  const valor = Math.min(1, Math.max(0, Number(fracao) || 0));
  $('carregamento-pacote').hidden = false;
  $('progresso-pacote').value = valor;
  $('circulo-progresso-arco').style.strokeDashoffset =
    String(201.06 * (1 - valor));
  $('carregamento-percentual').textContent =
    `${Math.round(valor * 100)}%`;
}
function esconderProgressoPacote() {
  $('carregamento-pacote').hidden = true;
}
function enfileirarDesenho(quadro, rotulo = '') {
  filaDesenho = filaDesenho.then(() => desenharQuadro(quadro, rotulo)).catch((erro) => {
    $('status-quadro').textContent = 'Falha ao desenhar: ' + (erro.message || erro);
  });
  return filaDesenho;
}
// Ao adicionar o pacote, a pauta abre com a prévia sempre ativa, com o
// quadro de abertura desenhado no aparelho.
function ativarPrevia() {
  $('painel-previa').hidden = false;
  if (pacoteAtual && renderizadorAtual && !previaDesenhada) {
    enfileirarDesenho(0, 'Abertura');
  }
}
// Ponto de retomada guardado no aparelho: ao reabrir, ao adicionar
// o mesmo pacote ou ao parar com defeito nomeado, a tela oferece
// Retomar do quadro guardado, sem recodificar o que já foi feito.
let estadoRetomadaAtual = null;
function mostrarRetomada(estado) {
  estadoRetomadaAtual = estado;
  const cartao = $('cartao-retomada');
  if (!cartao) return;
  if (!estado) {
    cartao.hidden = true;
    atualizarDeclaracaoModoMemoria();
    return;
  }
  const pct = estado.totalQuadros
    ? Math.floor(100 * estado.proximoQuadro / estado.totalQuadros) : 0;
  const mesmoPacote = pacoteAtual &&
    pacoteAtual.manifesto.hash_pacote === estado.hashPacote;
  const qualidadeGuardada = estado.preset &&
    PRESETS_SAIDA[estado.preset] ? PRESETS_SAIDA[estado.preset].nome
    : null;
  if (qualidadeGuardada) aplicarQualidade(estado.preset);
  $('texto-retomada').textContent = !qualidadeGuardada
    ? `${estado.manchete || 'Pauta'}, parou em ${pct}%, guardado ` +
      'por versão anterior. Descarte o progresso e renderize de novo.'
    : mesmoPacote
      ? `${estado.manchete || 'Pauta'}, ${qualidadeGuardada}, ` +
        `parou em ${pct}%. O progresso está guardado neste aparelho.`
      : `${estado.manchete || 'Pauta'}, ${qualidadeGuardada}, ` +
        `parou em ${pct}%. Adicione o pacote desta pauta para retomar.`;
  $('btn-retomar-render').hidden = !mesmoPacote || !qualidadeGuardada;
  cartao.hidden = false;
  atualizarDeclaracaoModoMemoria();
}
async function verificarRetomadaDoPacote() {
  const estado = await lerEstadoRetomada().catch(() => null);
  mostrarRetomada(estado);
  return estado;
}

async function carregarPacote(arquivo) {
  if (!arquivo) return;
  if (renderizadorAtual) renderizadorAtual.fechar();
  renderizadorAtual = null;
  pacoteAtual = null;
  limparCartazes();
  conferenciasPacote = [];
  previaDesenhada = false;
  mostrarEtapa(1);
  mostrarProgressoPacote(0);
  statusPacote(`Lendo ${arquivo.name}…`);
  desenharConferencias();
  try {
    let ultimoProgresso = 0;
    // Prévia volta ao tamanho da composição: a liberação de
    // memória da peça anterior encolheu os canvases.
    if ($('previa')) { $('previa').width = 1080; $('previa').height = 1920; }
    if ($('previa-render')) {
      $('previa-render').width = 270; $('previa-render').height = 480;
    }
    pacoteAtual = await abrirPacote(arquivo, (progresso) => {
      if (progresso.etapa === 'conferencia') {
        registrarConferencia(progresso.id, progresso.titulo, progresso.detalhe);
      } else if (progresso.etapa === 'extracao') {
        const agora = performance.now();
        if (agora - ultimoProgresso >= 150 || progresso.fracao >= 1) {
          ultimoProgresso = agora;
          mostrarProgressoPacote(progresso.fracao);
          statusPacote(`Conferindo, ${Math.round(progresso.fracao * 100)}%`);
        }
      }
    });
    statusPacote('Preparando…');
    renderizadorAtual = await new Renderizador(pacoteAtual).preparar();
    registrarConferencia('decodificadores', 'Decodificadores',
      'H.264 aceito neste aparelho.');

    atualizarCartazes();
    registrarDiagnosticoEntrada('entrega-conferida', { resultado: 'pacote-aprovado' });
    // Título, matéria e legenda entram no histórico já na leitura do
    // pacote; a renderização completa o registro com data, horário e
    // especificações medidas. Falha do histórico nunca trava o fluxo.
    await registrarLeituraHistorico(arquivo).catch(() => {});
    mostrarEtapa(2);
    ativarPrevia();
    atualizarDeclaracaoModoMemoria();
    await verificarRetomadaDoPacote().catch(() => {});
    mostrarProgressoPacote(1);
    statusPacote('');
    $('cartao-pauta').scrollIntoView({ behavior: comportamentoRolagem(), block: 'start' });
    $('btn-renderizar-topo').focus({ preventScroll: true });
  } catch (erro) {
    registrarDiagnosticoEntrada('entrega-conferida', {
      resultado: erro instanceof ErroPacote ? 'pacote-recusado' : 'falha-ao-abrir',
      excecao: erro && erro.name ? erro.name : 'Error' });
    esconderProgressoPacote();
    if (erro instanceof ErroPacote) {
      for (const d of erro.defeitos) {
        conferenciasPacote.push({ id: d.item, titulo: d.item, ok: false,
          detalhe: `Medido: ${JSON.stringify(d.medido)}. Vigente: ${JSON.stringify(d.vigente)}. Rota: ${d.rota}.` });
      }
      statusPacote('Este pacote não pôde ser usado. Adicione o pacote da pauta de novo.');
    } else {
      statusPacote('Não foi possível abrir: ' + (erro.message || erro));
    }
    desenharConferencias();
    $('status-pacote').scrollIntoView({ behavior: comportamentoRolagem(), block: 'center' });
  }
}
// Mecanismo de entrada do pacote: um único botão com múltiplas
// capacidades. Atrás dele vivem as formas de acionamento do seletor
// nativo do iOS, que no aplicativo instalado podem se comportar de
// jeitos diferentes ao abrir a folha de arquivos:
//   1. campo novo a cada toque, abrindo o Arquivos restrito a ZIP,
//      com seleção múltipla;
//   2. campo novo a cada toque, sem restrição de tipo;
//   3. campo persistente no documento, sem restrição de tipo;
//   4. campo novo a cada toque, com filtro único ".zip".
// Cada toque no botão usa uma forma. Se a folha voltar sem escolha —
// cancelamento, folha branca ou retorno sem cancelamento declarado —
// a vigia de retorno avisa e o toque seguinte no mesmo botão usa a
// forma seguinte, automaticamente. A forma que entregar o pacote fica
// memorizada neste aparelho e passa a ser a primeira nas próximas
// vezes. Todas as formas caem na mesma conferência, com leitura local
// do ZIP, sem envio para servidor.

// Diagnóstico da entrada do pacote: registro técnico das tentativas
// de abrir a folha de arquivos, para isolar a origem da falha no
// iPhone instalado. Guarda somente mecanismo acionado, abertura,
// foco, escolha, entrega, exceções e etapa da falha — sem nomes de
// arquivos, sem endereços e sem conteúdo pessoal. Fica neste aparelho
// e sai somente quando o editor compartilha o diagnóstico.
const CHAVE_DIAGNOSTICO_ENTRADA = 'renderizador-diagnostico-entrada';
function modoInstalado() {
  return window.matchMedia('(display-mode: standalone)').matches ||
    navigator.standalone === true;
}
function lerDiagnosticoEntrada() {
  try {
    const lista = JSON.parse(localStorage.getItem(CHAVE_DIAGNOSTICO_ENTRADA) || '[]');
    return Array.isArray(lista) ? lista : [];
  } catch { return []; }
}
function registrarDiagnosticoEntrada(evento, dados = {}) {
  const registro = { em: new Date().toISOString(), versao: VERSAO,
    instalado: modoInstalado(), evento, ...dados };
  try {
    const lista = lerDiagnosticoEntrada();
    lista.push(registro);
    localStorage.setItem(CHAVE_DIAGNOSTICO_ENTRADA,
      JSON.stringify(lista.slice(-60)));
  } catch { /* diagnóstico nunca interrompe a entrada */ }
  desenharDiagnosticoEntrada();
  return registro;
}
function desenharDiagnosticoEntrada() {
  const caixa = $('diagnostico-entrada');
  if (!caixa) return;
  const lista = lerDiagnosticoEntrada().slice(-12).reverse();
  caixa.innerHTML = lista.length ? lista.map((r) => {
    const detalhes = Object.entries(r)
      .filter(([k]) => !['em', 'versao', 'instalado', 'evento'].includes(k))
      .map(([k, v]) => `${k}: ${v}`).join(', ');
    return `<li><b>${escaparHtml(r.evento)}</b>${r.instalado ? 'aplicativo instalado' : 'navegador'}` +
      `${detalhes ? ', ' + escaparHtml(detalhes) : ''}, ${escaparHtml(r.em)}</li>`;
  }).join('') : '<li>Sem registros.</li>';
}
function faixaTamanho(bytes) {
  if (!Number.isFinite(bytes)) return 'desconhecida';
  if (bytes < 1024 * 1024) return 'menos-de-1-mb';
  if (bytes < 10 * 1024 * 1024) return '1-a-10-mb';
  if (bytes < 100 * 1024 * 1024) return '10-a-100-mb';
  return 'mais-de-100-mb';
}
const FORMAS_ENTRADA = [
  { id: 'arquivos-zip', abrir: (tentativa) =>
      abrirSeletorNovo(tentativa, { accept: '.zip,application/zip', multiple: true }) },
  { id: 'livre-novo', abrir: (tentativa) =>
      abrirSeletorNovo(tentativa, { multiple: false }) },
  { id: 'campo-persistente', abrir: (tentativa) => {
      const campo = $('arquivo-pacote');
      campo.value = '';
      tentativa.campo = campo;
      campo.click();
    } },
  { id: 'zip-unico', abrir: (tentativa) =>
      abrirSeletorNovo(tentativa, { accept: '.zip', multiple: false }) },
];
const CHAVE_FORMA_ENTRADA = 'renderizador-forma-entrada';
let indiceFormaEntrada = (() => {
  try {
    const memorizada = localStorage.getItem(CHAVE_FORMA_ENTRADA);
    const indice = FORMAS_ENTRADA.findIndex((f) => f.id === memorizada);
    return indice >= 0 ? indice : 0;
  } catch { return 0; }
})();
let tentativaEntrada = null;
let carregandoPacote = false;
let falhasSeguidasEntrada = 0;
function avancarFormaEntrada() {
  indiceFormaEntrada = (indiceFormaEntrada + 1) % FORMAS_ENTRADA.length;
}
function memorizarFormaEntrada(forma) {
  indiceFormaEntrada = FORMAS_ENTRADA.indexOf(forma);
  try { localStorage.setItem(CHAVE_FORMA_ENTRADA, forma.id); } catch { /* sem memória, a rotação segue */ }
}
function tratarEscolha(arquivos, tentativa) {
  // Escolha, cancelamento ou arquivo inválido provam que a folha
  // abriu: essa forma fica memorizada como primeira. Só o retorno
  // sem escolha nem cancelamento, pego pela vigia, avança a forma.
  if (tentativa) {
    if (tentativa.resolvida) return;
    tentativa.resolvida = true;
    if (tentativaEntrada === tentativa) tentativaEntrada = null;
  }
  const lista = arquivos ? [...arquivos] : [];
  registrarDiagnosticoEntrada(lista.length ? 'change' : 'cancel-ou-vazio', {
    forma: tentativa ? tentativa.forma.id : 'colar-ou-arrastar',
    quantidade: lista.length,
    zip: lista.some((a) => /\.zip$/i.test(a.name)) ? 'sim' : 'nao',
    faixaTamanho: lista.length ? faixaTamanho(lista[0].size) : 'sem-arquivo' });
  if (!lista.length) {
    if (tentativa) memorizarFormaEntrada(tentativa.forma);
    statusPacote('Nenhum arquivo escolhido.');
    return;
  }
  const arquivo = lista.find((a) => /\.zip$/i.test(a.name)) || lista[0];
  if (!/\.zip$/i.test(arquivo.name)) {
    if (tentativa) memorizarFormaEntrada(tentativa.forma);
    statusPacote(`Arquivo inválido: “${arquivo.name}”. Escolha o .zip da pauta.`);
    return;
  }
  if (tentativa) memorizarFormaEntrada(tentativa.forma);
  registrarDiagnosticoEntrada('entrega', {
    forma: tentativa ? tentativa.forma.id : 'colar-ou-arrastar',
    faixaTamanho: faixaTamanho(arquivo.size) });
  falhasSeguidasEntrada = 0;
  if (carregandoPacote) return;
  carregandoPacote = true;
  Promise.resolve(carregarPacote(arquivo))
    .finally(() => { carregandoPacote = false; });
}
function vigiarRetornoDoSeletor(tentativa) {
  // Se a folha fechar sem escolha e sem cancelamento declarado — o
  // caso da folha branca no aplicativo instalado — a tela avisa e o
  // botão já fica pronto com a forma seguinte, sem travar nem perder
  // estado. A vigia é da tentativa: escolha ou cancelamento a
  // resolvem antes, e retorno tardio de tentativa antiga não avisa.
  const aoVoltar = () => {
    setTimeout(() => {
      if (tentativa.resolvida) return;
      tentativa.resolvida = true;
      if (tentativaEntrada === tentativa) tentativaEntrada = null;
      avancarFormaEntrada();
      falhasSeguidasEntrada += 1;
      registrarDiagnosticoEntrada('retorno-sem-escolha', {
        forma: tentativa.forma.id,
        etapaProvavel: tentativa.aberturaRegistrada
          ? 'folha-abriu-sem-entrega' : 'acionamento-sem-abertura-registrada',
        falhasSeguidas: falhasSeguidasEntrada });
      if (falhasSeguidasEntrada >= FORMAS_ENTRADA.length) {
        const alternativa = $('alternativa-importacao');
        if (alternativa) { alternativa.hidden = false; alternativa.open = true; }
        const rota = $('rota-safari');
        if (rota && modoInstalado()) rota.hidden = false;
        statusPacote('Folha sem escolha. Importe pelo link ou abra no Safari.');
      } else {
        statusPacote('Folha fechada sem escolha. Toque de novo.');
      }
    }, 700);
  };
  window.addEventListener('focus', aoVoltar, { once: true });
  const aoMudarVisibilidade = () => {
    if (document.visibilityState === 'visible') {
      document.removeEventListener('visibilitychange', aoMudarVisibilidade);
      aoVoltar();
    }
  };
  document.addEventListener('visibilitychange', aoMudarVisibilidade);
}
function abrirSeletorNovo(tentativa, { accept = null, multiple = false } = {}) {
  // Campo novo a cada toque evita o estado preso de um campo
  // reutilizado depois de uma folha que abriu branca ou foi cancelada.
  const campo = document.createElement('input');
  campo.type = 'file';
  if (accept) campo.accept = accept;
  if (multiple) campo.multiple = true;
  campo.className = 'seletor-temporario';
  campo.setAttribute('aria-label', 'Escolher arquivo ZIP do pacote');
  const limpar = () => setTimeout(() => campo.remove(), 0);
  campo.addEventListener('change', () => { tratarEscolha(campo.files, tentativa); limpar(); });
  campo.addEventListener('cancel', () => { tratarEscolha(null, tentativa); limpar(); });
  document.body.appendChild(campo);
  tentativa.campo = campo;
  registrarDiagnosticoEntrada('acionamento', { forma: tentativa.forma.id,
    accept: accept || 'sem-filtro', multiple: multiple ? 'sim' : 'nao',
    campo: 'novo-a-cada-toque' });
  try { campo.click(); } catch (erro) {
    registrarDiagnosticoEntrada('excecao', { forma: tentativa.forma.id,
      etapa: 'acionamento', excecao: erro && erro.name ? erro.name : 'Error' });
    throw erro;
  }
}
$('arquivo-pacote').addEventListener('change', (evento) => {
  // A lista de arquivos é viva: limpar o campo antes de copiá-la
  // esvaziaria a escolha entregue pela folha.
  const arquivos = [...evento.target.files];
  evento.target.value = '';
  tratarEscolha(arquivos, tentativaEntrada);
});
$('arquivo-pacote').addEventListener('cancel', () => tratarEscolha(null, tentativaEntrada));
$('btn-escolher-pacote').addEventListener('click', () => {
  // Toque com uma tentativa ainda aberta (folha que não abriu ou não
  // voltou): ela é dada como sem escolha e a forma seguinte entra já
  // neste toque, sem travar o botão.
  if (tentativaEntrada && !tentativaEntrada.resolvida) {
    tentativaEntrada.resolvida = true;
    tentativaEntrada = null;
    avancarFormaEntrada();
  }
  const forma = FORMAS_ENTRADA[indiceFormaEntrada];
  const tentativa = { forma, resolvida: false, campo: null, aberturaRegistrada: false };
  tentativaEntrada = tentativa;
  registrarDiagnosticoEntrada('toque', { forma: forma.id });
  const registrarAbertura = (sinal) => {
    if (tentativa.resolvida || tentativa.aberturaRegistrada) return;
    tentativa.aberturaRegistrada = true;
    registrarDiagnosticoEntrada('abertura-registrada', { forma: forma.id, sinal });
  };
  window.addEventListener('blur', () => registrarAbertura('blur'), { once: true });
  const aoOcultar = () => {
    if (document.visibilityState === 'hidden') {
      document.removeEventListener('visibilitychange', aoOcultar);
      registrarAbertura('visibilidade-oculta');
    }
  };
  document.addEventListener('visibilitychange', aoOcultar);
  vigiarRetornoDoSeletor(tentativa);
  // Acionamento síncrono dentro do toque: é a interação direta do
  // editor que autoriza o iOS a apresentar o seletor nativo.
  try {
    forma.abrir(tentativa);
    if (forma.id === 'campo-persistente') {
      registrarDiagnosticoEntrada('acionamento', { forma: forma.id,
        accept: 'sem-filtro', multiple: 'nao', campo: 'persistente' });
    }
  } catch (erro) {
    tentativa.resolvida = true;
    if (tentativaEntrada === tentativa) tentativaEntrada = null;
    avancarFormaEntrada();
    const alternativa = $('alternativa-importacao');
    if (alternativa) { alternativa.hidden = false; alternativa.open = true; }
    statusPacote('Não foi possível abrir os arquivos. Toque de novo ou importe pelo link.');
  }
});
// Rotas alternativas de entrada do pacote, para quando a folha de
// arquivos do iOS abre branca no aplicativo instalado: colar o ZIP
// copiado no Arquivos e arrastar o arquivo para a tela. As duas caem
// na mesma conferência do seletor.
function receberArquivoSolto(arquivo) {
  if (!arquivo) return false;
  if (!/\.zip$/i.test(arquivo.name)) {
    statusPacote(`Arquivo inválido: “${arquivo.name}”. Use o .zip da pauta.`);
    return true;
  }
  carregarPacote(arquivo);
  return true;
}
document.addEventListener('paste', (evento) => {
  const arquivos = evento.clipboardData && evento.clipboardData.files;
  if (arquivos && arquivos.length && receberArquivoSolto(arquivos[0])) evento.preventDefault();
});
document.addEventListener('dragover', (evento) => evento.preventDefault());
document.addEventListener('drop', (evento) => {
  evento.preventDefault();
  const arquivos = evento.dataTransfer && evento.dataTransfer.files;
  if (arquivos && arquivos.length) receberArquivoSolto(arquivos[0]);
});

// Alternativa de importação funcional, sem depender da folha de
// arquivos, de arrastar ou de colar o arquivo: o editor informa o
// link direto do ZIP, o aplicativo baixa neste aparelho e entrega o
// arquivo à mesma conferência do seletor. O processamento segue
// local; o endereço informado não entra no diagnóstico.
let importandoPorLink = false;
async function importarPacotePorLink() {
  if (importandoPorLink || carregandoPacote) return;
  const campo = $('link-pacote');
  const endereco = (campo.value || '').trim();
  let url;
  try { url = new URL(endereco); } catch {
    statusPacote('Link inválido. Use o endereço https:// do ZIP.');
    campo.focus();
    return;
  }
  if (url.protocol !== 'https:') {
    statusPacote('Por segurança, só link https://.');
    campo.focus();
    return;
  }
  importandoPorLink = true;
  const botao = $('btn-importar-link');
  botao.disabled = true;
  registrarDiagnosticoEntrada('importacao-por-link', { etapa: 'inicio' });
  try {
    mostrarProgressoPacote(0);
    statusPacote('Baixando pacote…');
    const resposta = await fetch(url.href, { credentials: 'omit' });
    if (!resposta.ok) throw new Error('resposta ' + resposta.status);
    const total = Number(resposta.headers.get('content-length')) || 0;
    const limite = 600 * 1024 * 1024;
    if (total > limite) throw new Error('pacote acima do limite de importação');
    const partes = [];
    let recebidos = 0;
    let ultimoProgressoLink = 0;
    if (resposta.body && resposta.body.getReader) {
      const leitor = resposta.body.getReader();
      for (;;) {
        const { done, value } = await leitor.read();
        if (done) break;
        recebidos += value.byteLength;
        if (recebidos > limite) { await leitor.cancel(); throw new Error('pacote acima do limite de importação'); }
        partes.push(value);
        if (total) {
          const agoraProgresso = performance.now();
          if (agoraProgresso - ultimoProgressoLink >= 150 ||
              recebidos >= total) {
            ultimoProgressoLink = agoraProgresso;
            mostrarProgressoPacote(recebidos / total);
            statusPacote(`Baixando pacote · ${Math.round(recebidos / total * 100)}%`);
          }
        }
      }
    } else {
      const buffer = await resposta.arrayBuffer();
      recebidos = buffer.byteLength;
      partes.push(new Uint8Array(buffer));
    }
    const blob = new Blob(partes, { type: 'application/zip' });
    const cabeca = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
    if (cabeca[0] !== 0x50 || cabeca[1] !== 0x4b) {
      registrarDiagnosticoEntrada('importacao-por-link', { etapa: 'conteudo-nao-zip',
        faixaTamanho: faixaTamanho(blob.size) });
      esconderProgressoPacote();
      statusPacote('O link não entregou um ZIP. Use o link direto do arquivo.');
      return;
    }
    registrarDiagnosticoEntrada('importacao-por-link', { etapa: 'entrega',
      faixaTamanho: faixaTamanho(blob.size) });
    falhasSeguidasEntrada = 0;
    carregandoPacote = true;
    try {
      await carregarPacote(new File([blob], 'pacote-importado.zip',
        { type: 'application/zip' }));
    } finally { carregandoPacote = false; }
  } catch (erro) {
    registrarDiagnosticoEntrada('importacao-por-link', { etapa: 'falha',
      excecao: erro && erro.name ? erro.name : 'Error' });
    esconderProgressoPacote();
    statusPacote('Não foi possível baixar. Confira o link ou abra no Safari.');
  } finally {
    importandoPorLink = false;
    botao.disabled = false;
  }
}
$('btn-importar-link').addEventListener('click', importarPacotePorLink);
$('link-pacote').addEventListener('keydown', (evento) => {
  if (evento.key === 'Enter') { evento.preventDefault(); importarPacotePorLink(); }
});
$('link-abrir-safari').addEventListener('click', () =>
  registrarDiagnosticoEntrada('alternativa-safari', { etapa: 'aberta' }));
desenharDiagnosticoEntrada();
$('btn-diagnostico-entrada').addEventListener('click', async () => {
  const relatorio = { aplicativo: 'Renderizador Editorial', versao: VERSAO,
    geradoEm: new Date().toISOString(), instalado: modoInstalado(),
    formaMemorizada: FORMAS_ENTRADA[indiceFormaEntrada].id,
    eventos: lerDiagnosticoEntrada() };
  const arquivo = new File([JSON.stringify(relatorio, null, 2)],
    'diagnostico-entrada-renderizador.json', { type: 'application/json' });
  await compartilharArquivo(arquivo, 'Diagnóstico da entrada do Renderizador Editorial');
});
$('btn-limpar-diagnostico-entrada').addEventListener('click', () => {
  try { localStorage.removeItem(CHAVE_DIAGNOSTICO_ENTRADA); } catch { /* segue */ }
  desenharDiagnosticoEntrada();
});
// No aplicativo instalado, a rota do Safari fica visível e discreta:
// lá a folha de arquivos abre normalmente neste aparelho.
// Vídeos de sessões anteriores saem do armazenamento ao abrir, antes
// de qualquer trabalho: o contêiner instalado não acumula centenas de
// megabytes parados entre uma pauta e outra.
// Tela final recuperada do armazenamento: mesmo caminho da peça
// recém-renderizada — resumo, conferência, textos e cartazes
// quando o pacote guardado confere, memória leve e portão de
// prontidão provando arquivo inteiro antes do salvamento.
// Cartão manual estável da peça guardada: estado nomeado, peça
// preservada no armazenamento e caminhos pelo toque do editor —
// salvar em Fotos, exportar o arquivo, abrir a tela final completa,
// exportar o relatório ou descartar a peça guardada. Nada pesado
// carrega antes do toque.
let resumoPecaGuardada = null;
function apresentarPecaGuardadaManual(resumo, motivo) {
  resumoPecaGuardada = resumo;
  const cartao = $('cartao-peca-guardada');
  if (!cartao) return;
  const tamanhoMb = (resumo.tamanhoMontado / 1048576)
    .toFixed(1).replace('.', ',');
  $('texto-peca-guardada').textContent =
    `Peça concluída guardada neste aparelho: ` +
    `${resumo.manchete || resumo.nomeArquivo}` +
    `${resumo.presetNome ? ', ' + resumo.presetNome : ''}, ` +
    `${tamanhoMb} MB, conferência ` +
    `${resumo.conferenciaAprovada ? 'aprovada' : 'com aviso'}. ` +
    `Abertura manual porque ${motivo}. A peça está preservada, ` +
    `sem renderizar de novo: salve ou exporte pelo toque.`;
  $('status-peca-guardada').textContent = '';
  cartao.hidden = false;
  mostrarEtapa(1);
  cartao.scrollIntoView({ behavior: comportamentoRolagem(),
    block: 'start' });
}
async function carregarPecaGuardadaParaAcao() {
  const peca = await lerPecaConcluida().catch(() => null);
  if (!peca || peca.recuperacaoFalhou) {
    $('status-peca-guardada').textContent =
      'Arquivo fechado ausente do armazenamento. ' +
      'Renderize a peça de novo.';
    return null;
  }
  resultadoRender = peca;
  pacoteAtual = { manifesto: { hash_pacote:
        peca.relatorio.pacote && peca.relatorio.pacote.hashPacote,
        producao: { slug: peca.relatorio.pacote &&
            peca.relatorio.pacote.slug,
          manchete: peca.relatorio.pacote &&
            peca.relatorio.pacote.manchete } },
      textos: {}, cartazes: {}, memoriaLiberada: true };
  return peca;
}
async function apresentarPecaRecuperada(peca) {
  const relatorio = peca.relatorio;
  resultadoRender = peca;
  const pacoteGuardado = await abrirPacoteGuardado().catch(() => null);
  const mesmoPacote = pacoteGuardado &&
    pacoteGuardado.manifesto.hash_pacote ===
      (relatorio.pacote && relatorio.pacote.hashPacote);
  pacoteAtual = mesmoPacote
    ? { manifesto: pacoteGuardado.manifesto,
        textos: pacoteGuardado.textos,
        cartazes: pacoteGuardado.cartazes, memoriaLiberada: true }
    : { manifesto: { hash_pacote:
          relatorio.pacote && relatorio.pacote.hashPacote,
          producao: { slug: relatorio.pacote && relatorio.pacote.slug,
            manchete: relatorio.pacote &&
              relatorio.pacote.manchete } },
        textos: {}, cartazes: {}, memoriaLiberada: true };
  const esp = relatorio.especificacoes || {};
  $('resumo-pronto').textContent =
    `${relatorio.pacote.manchete}, ` +
    `${relatorio.preset ? relatorio.preset.nome + ', ' : ''}` +
    `${formatarTempo((esp.duracaoSegundos || 0) * 1000)}, ` +
    `${(peca.arquivo.size / 1048576).toFixed(1).replace('.', ',')} MB`;
  atualizarCartazes();
  const defeitos = relatorio.defeitos || peca.defeitos || [];
  mostrarConferencia(relatorio, defeitos);
  $('aviso-pronto').textContent =
    'Peça concluída recuperada do armazenamento: a página ' +
    'recarregou e a peça voltou com o relatório, sem renderizar ' +
    'de novo. O salvamento segue disponível.' +
    (defeitos.length ? ' ' + mensagemNaoConferiu(relatorio, defeitos)
      : '');
  $('aviso-pronto').hidden = false;
  if ($('texto-materia')) {
    $('texto-materia').value = pacoteAtual.textos?.materia || '';
  }
  if ($('texto-legenda')) {
    $('texto-legenda').value = pacoteAtual.textos?.legenda || '';
  }
  selecionarAba($('cartao-pronto')?.querySelector('[data-abas]'), 'video');
  const urlVideoAnterior = urlVideoPronto;
  urlVideoPronto = URL.createObjectURL(peca.arquivo);
  const videoPronto = $('video-pronto');
  videoPronto.preload = 'metadata';
  videoPronto.src = urlVideoPronto;
  if (urlVideoAnterior) revogarUrlTemporariaDepois(urlVideoAnterior);
  await prepararArquivoParaSalvar(resultadoRender);
  mostrarEtapa(4);
  statusRender('Peça concluída recuperada.');
  $('cartao-pronto').scrollIntoView(
    { behavior: comportamentoRolagem(), block: 'start' });
}
// Ao abrir: havendo ponto de retomada guardado, o pacote já
// extraído volta do armazenamento e a tela oferece Retomar, sem
// adicionar o ZIP de novo. Sem ponto guardado, as saídas de
// sessões anteriores saem como sempre.
(async () => {
  atualizarDeclaracaoModoMemoria();
  // Peça concluída guardada volta primeiro: página recarregada
  // por memória no salvamento recupera a tela final com o
  // relatório e o salvamento disponível, sem renderizar de novo.
  // A abertura lê só o resumo pequeno da peça guardada e decide o
  // caminho: tela final automática uma vez, no caminho limpo; queda
  // anterior na apresentação ou no salvamento, tentativas repetidas
  // ou peça migrada abrem no cartão manual estável, sem carregar
  // arquivo, relatório, pacote nem preview — nenhum laço de
  // recuperação derruba a página em ciclo.
  const resumoPeca = await lerResumoPecaConcluida().catch(() => null);
  const decisaoPeca = decidirAberturaPecaGuardada(resumoPeca);
  if (decisaoPeca.caminho === 'manual' && !resultadoRender) {
    apresentarPecaGuardadaManual(resumoPeca, decisaoPeca.motivo);
    return;
  }
  if (decisaoPeca.caminho === 'apresentar' && !resultadoRender) {
    await registrarInicioApresentacaoPeca().catch(() => {});
    const peca = await lerPecaConcluida().catch(() => null);
    if (peca && !peca.recuperacaoFalhou) {
      await apresentarPecaRecuperada(peca).catch(() => {});
      if (resultadoRender) {
        await registrarApresentacaoEstavelPeca().catch(() => {});
        return;
      }
    }
    if (peca && peca.recuperacaoFalhou) {
      statusRender('Recuperação da peça concluída: arquivo fechado ' +
        'ausente do armazenamento. Renderize a peça de novo.');
      mostrarEtapa(3);
    }
  }
  const estado = await lerEstadoRetomada().catch(() => null);
  if (!estado) { limparSaidasAnteriores().catch(() => {}); return; }
  const pacoteGuardado = await abrirPacoteGuardado().catch(() => null);
  if (pacoteGuardado && !pacoteAtual &&
      pacoteGuardado.manifesto.hash_pacote === estado.hashPacote) {
    pacoteAtual = pacoteGuardado;
    try {
      renderizadorAtual = await new Renderizador(pacoteAtual).preparar();
      atualizarCartazes();
      mostrarEtapa(2);
      ativarPrevia();
    } catch (_) { /* pacote guardado ilegível: o cartão nomeia a rota */ }
  }
  mostrarRetomada(estado);
})().catch(() => {});
if (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true) {
  const rota = $('rota-safari');
  if (rota) rota.hidden = false;
}
// Opções pouco usadas da pauta nos três pontinhos no topo do vídeo:
// qualidade, com a escolha lembrada neste aparelho, e página inicial.
function fecharOpcoesPauta() {
  const menu = $('menu-opcoes-pauta');
  if (menu) menu.hidden = true;
  $('btn-opcoes-pauta')?.setAttribute('aria-expanded', 'false');
}
$('btn-opcoes-pauta')?.addEventListener('click', (evento) => {
  evento.stopPropagation();
  const menu = $('menu-opcoes-pauta');
  const abrir = menu.hidden;
  menu.hidden = !abrir;
  $('btn-opcoes-pauta').setAttribute('aria-expanded', String(abrir));
});
document.addEventListener('click', (evento) => {
  const menu = $('menu-opcoes-pauta');
  if (menu && !menu.hidden && !menu.contains(evento.target)) fecharOpcoesPauta();
});
document.addEventListener('keydown', (evento) => {
  if (evento.key === 'Escape') fecharOpcoesPauta();
});
for (const botao of document.querySelectorAll('.opcao-qualidade')) {
  botao.addEventListener('click', fecharOpcoesPauta);
}


// Histórico de textos: título, matéria e legenda guardados
// automaticamente neste aparelho a cada leitura do pacote e
// renderização, com data, horário e dados da pauta e da renderização.
// Só textos leves no armazenamento interno (IndexedDB): o ZIP do
// pacote não fica guardado e o vídeo segue na galeria. Limpar os
// temporários não apaga o histórico. A exportação gera um ZIP leve
// para guardar nos Arquivos pela folha de compartilhamento, e a
// importação restaura esse mesmo ZIP sem duplicar registros.
const BANCO_HISTORICO = 'renderizador-editorial-historico';
let registrosHistorico = [];
let registroHistoricoAberto = null;
let historicoCarregado = false;
let historicoSujo = true;
function abrirBancoHistorico() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error('IndexedDB indisponível')); return; }
    const pedido = indexedDB.open(BANCO_HISTORICO, 1);
    pedido.onupgradeneeded = () => {
      pedido.result.createObjectStore('registros', { keyPath: 'id' });
    };
    pedido.onsuccess = () => resolve(pedido.result);
    pedido.onerror = () => reject(pedido.error || new Error('falha ao abrir o histórico'));
  });
}
async function operacaoHistorico(modo, operacao) {
  const banco = await abrirBancoHistorico();
  try {
    return await new Promise((resolve, reject) => {
      const transacao = banco.transaction('registros', modo);
      const pedido = operacao(transacao.objectStore('registros'));
      transacao.oncomplete = () => resolve(pedido ? pedido.result : undefined);
      transacao.onerror = () => reject(transacao.error || new Error('falha no histórico'));
      transacao.onabort = () => reject(transacao.error || new Error('histórico interrompido'));
    });
  } finally { banco.close(); }
}
async function carregarHistorico() {
  try {
    registrosHistorico = (await operacaoHistorico('readonly', (loja) => loja.getAll()) || [])
      .map((registro) => enxugarRelatorio(registro));
    historicoEmMemoria = false;
  } catch (_) {
    // Sem o banco interno nesta sessão, o histórico vive na memória e
    // a exportação continua valendo como cópia nos Arquivos; o modo
    // é declarado na tela do histórico.
    registrosHistorico = registrosHistorico || [];
    historicoEmMemoria = true;
  }
  atualizarDeclaracaoModoMemoria();
  historicoCarregado = true;
  desenharHistorico();
  return registrosHistorico;
}
async function guardarRegistroHistorico(registro) {
  const i = registrosHistorico.findIndex((r) => r.id === registro.id);
  if (i >= 0) registrosHistorico[i] = registro; else registrosHistorico.push(registro);
  try { await operacaoHistorico('readwrite', (loja) => loja.put(registro)); }
  catch (_) {
    historicoEmMemoria = true;
    atualizarDeclaracaoModoMemoria();
  }
  desenharHistorico();
  return registro;
}
// Vários registros numa transação só e um redesenho no fim:
// exportar e importar não abrem o banco nem remontam a lista por
// registro guardado.
async function guardarRegistrosHistorico(registros) {
  for (const registro of registros) {
    const i = registrosHistorico.findIndex((r) => r.id === registro.id);
    if (i >= 0) registrosHistorico[i] = registro;
    else registrosHistorico.push(registro);
  }
  try {
    await operacaoHistorico('readwrite', (loja) => {
      for (const registro of registros) loja.put(registro);
      return null;
    });
  } catch (_) {
    historicoEmMemoria = true;
    atualizarDeclaracaoModoMemoria();
  }
  desenharHistorico();
}
async function registrarLeituraHistorico(arquivo) {
  if (!pacoteAtual) return null;
  if (!historicoCarregado) await carregarHistorico();
  const novo = montarRegistroHistorico({ manifesto: pacoteAtual.manifesto,
    textos: pacoteAtual.textos, arquivoPacote: arquivo ? arquivo.name : null });
  const existente = registrosHistorico.find((r) => r.id === novo.id);
  return guardarRegistroHistorico(aplicarLeituraHistorico(existente, novo));
}
async function registrarRenderizacaoHistorico(relatorio, arquivo) {
  if (!pacoteAtual) return null;
  if (!historicoCarregado) await carregarHistorico();
  const id = pacoteAtual.manifesto.hash_pacote;
  let registro = registrosHistorico.find((r) => r.id === id);
  if (!registro) registro = await registrarLeituraHistorico(null);
  if (!registro) return null;
  return guardarRegistroHistorico(
    aplicarRenderizacaoHistorico(registro, relatorio, arquivo));
}
async function registrarTentativaHistorico(estado) {
  if (!pacoteAtual) return null;
  if (!historicoCarregado) await carregarHistorico();
  const registro = registrosHistorico.find(
    (r) => r.id === pacoteAtual.manifesto.hash_pacote);
  if (!registro) return null;
  return guardarRegistroHistorico(
    aplicarTentativaHistorico(registro, estado, new Date(), qualidadeAtual));
}
async function registrarSalvamentoHistorico(bytesSalvos, desfecho) {
  if (!pacoteAtual) return null;
  if (!historicoCarregado) await carregarHistorico();
  const registro = registrosHistorico.find(
    (r) => r.id === pacoteAtual.manifesto.hash_pacote);
  if (!registro) return null;
  return guardarRegistroHistorico(aplicarSalvamentoHistorico(registro,
    { bytesSalvos, bytesParaSalvar: bytesSalvos, desfecho }));
}
function formatarDataHora(iso) {
  if (!iso) return '—';
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return String(iso);
  return data.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit',
    year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function statusHistorico(texto) {
  const caixa = $('status-historico');
  if (caixa) caixa.textContent = texto;
}
function desenharHistorico() {
  const lista = $('lista-historico');
  if (!lista) return;
  // Lista escondida na gaveta não é remontada: o desenho acontece
  // quando o menu abre, com os registros já guardados.
  const painelMenu = $('menu-painel');
  if (painelMenu && painelMenu.hidden) { historicoSujo = true; return; }
  historicoSujo = false;
  const limparTudo = $('btn-limpar-historico');
  if (limparTudo) limparTudo.disabled = !registrosHistorico.length;
  const termo = ($('busca-historico') && $('busca-historico').value) || '';
  const visiveis = filtrarHistorico(registrosHistorico, termo);
  const pendentes = registrosHistorico.filter((r) => !r.exportadoEm).length;
  $('resumo-historico').textContent = registrosHistorico.length
    ? `${registrosHistorico.length} ${registrosHistorico.length === 1 ? 'pauta' : 'pautas'}` +
      (pendentes ? `, ${pendentes} sem exportar` : '')
    : 'Nenhuma pauta guardada.';
  lista.innerHTML = '';
  if (!visiveis.length) {
    if (registrosHistorico.length) {
      const item = document.createElement('li');
      item.className = 'vazio';
      item.textContent = 'Nada encontrado.';
      lista.appendChild(item);
    }
    return;
  }
  for (const registro of visiveis) {
    const item = document.createElement('li');
    const botao = document.createElement('button');
    botao.type = 'button';
    botao.className = 'historico-abrir';
    const render = registro.ultimaRenderizacao;
    botao.innerHTML = `<strong>${escaparHtml(registro.titulo || 'Pauta sem título')}</strong>` +
      `<span>, ${escaparHtml(registro.pauta.portal || '')}, ${escaparHtml(formatarDataHora(registro.lidoEm))}` +
      (render ? `, ${escaparHtml(formatarDataHora(render.em))}` : '') +
      (render && render.qualidade && render.qualidade.nome
        ? `, ${escaparHtml(render.qualidade.nome)}` : '') +
      (registro.exportadoEm ? '' : ', sem exportar') + '</span>';
    botao.addEventListener('click', () => abrirRegistroHistorico(registro.id));
    const limpar = document.createElement('button');
    limpar.type = 'button';
    limpar.className = 'secondary perigo btn-icone historico-limpar';
    const rotulo = `Limpar ${registro.titulo || 'pauta sem título'} do histórico`;
    limpar.setAttribute('aria-label', rotulo);
    limpar.title = rotulo;
    limpar.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    limpar.addEventListener('click', () => limparRegistroHistorico(registro.id));
    item.appendChild(botao);
    item.appendChild(limpar);
    lista.appendChild(item);
  }
}
function abrirRegistroHistorico(id) {
  const registroBruto = registrosHistorico.find((r) => r.id === id);
  if (!registroBruto) return;
  const registro = normalizarRegistroHistorico(registroBruto);
  registroHistoricoAberto = registro;
  const pauta = registro.pauta || {};
  const render = registro.ultimaRenderizacao;
  const dados = [
    ['Portal', pauta.portal || '—'],
    ['Lido em', formatarDataHora(registro.lidoEm)],
    ['Leituras', String(registro.leituras || 0)],
    ['Renderizações', String(registro.renderizacoes || 0)],
    ['Última renderização', render ? formatarDataHora(render.em) : '—'],
    ['Qualidade', render && render.qualidade && render.qualidade.nome
      ? render.qualidade.nome : '—'],
    ['Estado', render
      ? (render.estado === 'concluida' ? 'concluída' : 'com defeito')
      : (registro.ultimaTentativa ? `${registro.ultimaTentativa.estado}, ${formatarDataHora(registro.ultimaTentativa.em)}` : '—')],
    ['Tentativa anterior superada', registro.tentativaAnteriorSuperada
      ? `${registro.tentativaAnteriorSuperada.estado}, ` +
        formatarDataHora(registro.tentativaAnteriorSuperada.em)
      : '—'],
    ['Tamanhos (montado · entregue · salvo)', render && render.tamanhos
      ? [render.tamanhos.montado, render.tamanhos.entregue,
          render.tamanhos.salvo]
          .map((n) => n == null ? '—' : n.toLocaleString('pt-BR'))
          .join(' · ') + ' bytes'
      : '—'],
    ['Duração', pauta.duracaoSegundos != null
      ? formatarTempo(Number(pauta.duracaoSegundos) * 1000) : '—'],
    ['Exportado', registro.exportadoEm
      ? formatarDataHora(registro.exportadoEm) : 'não'],
  ];
  $('historico-titulo').textContent = registro.titulo || 'Pauta sem título';
  $('historico-dados').innerHTML = dados.map(([nome, valor]) =>
    `<div><dt>${escaparHtml(nome)}</dt><dd>${escaparHtml(valor)}</dd></div>`).join('');
  $('historico-materia').value = registro.materia || '';
  $('historico-legenda').value = registro.legenda || '';
  $('status-historico-materia').textContent = '';
  $('status-historico-legenda').textContent = '';
  $('detalhe-historico').hidden = false;
  $('detalhe-historico').scrollIntoView({ behavior: comportamentoRolagem(), block: 'start' });
}
async function limparRegistroHistorico(id) {
  const registro = registrosHistorico.find((r) => r.id === id);
  if (!registro) return;
  if (!confirm(`Limpar “${registro.titulo || 'pauta sem título'}” do histórico? ` +
    'Os textos saem deste aparelho. Vídeo e ZIP exportado ficam.')) return;
  registrosHistorico = registrosHistorico.filter((r) => r.id !== id);
  try { await operacaoHistorico('readwrite', (loja) => loja.delete(id)); }
  catch (_) { /* já saiu da lista desta sessão */ }
  if (registroHistoricoAberto && registroHistoricoAberto.id === id) {
    registroHistoricoAberto = null;
    $('detalhe-historico').hidden = true;
  }
  desenharHistorico();
  statusHistorico('Registro limpo do histórico.');
}
async function limparHistoricoInteiro() {
  if (!historicoCarregado) await carregarHistorico();
  if (!registrosHistorico.length) {
    statusHistorico('Histórico vazio.');
    return;
  }
  const total = registrosHistorico.length;
  if (!confirm(`Limpar todo o histórico? ${total} ` +
    `${total === 1 ? 'pauta sai' : 'pautas saem'} deste aparelho, ` +
    'com título, matéria e legenda. Vídeo e ZIP exportado ficam.')) return;
  registrosHistorico = [];
  try { await operacaoHistorico('readwrite', (loja) => loja.clear()); }
  catch (_) { /* já saiu da lista desta sessão */ }
  registroHistoricoAberto = null;
  $('detalhe-historico').hidden = true;
  const busca = $('busca-historico');
  if (busca) busca.value = '';
  desenharHistorico();
  statusHistorico('Histórico limpo.');
}
async function exportarHistorico() {
  if (!historicoCarregado) await carregarHistorico();
  if (!registrosHistorico.length) {
    statusHistorico('Histórico vazio.');
    return;
  }
  const agora = new Date();
  const nome = `historico-renderizador-editorial-${agora.toISOString().slice(0, 10)}.zip`;
  const arquivo = new File([historicoParaZip(registrosHistorico, agora)], nome,
    { type: 'application/zip' });
  const desfecho = await compartilharArquivo(arquivo, 'Histórico do Renderizador Editorial');
  if (desfecho === 'cancelado') {
    statusHistorico('Exportação cancelada.');
    return;
  }
  const quando = agora.toISOString();
  await guardarRegistrosHistorico(registrosHistorico
    .filter((registro) => !registro.exportadoEm)
    .map((registro) => ({ ...registro, exportadoEm: quando })));
  statusHistorico('Histórico exportado.');
}
async function importarHistorico(arquivo) {
  if (!arquivo) return;
  try {
    if (!historicoCarregado) await carregarHistorico();
    const importados = await lerHistoricoZip(arquivo);
    const antes = registrosHistorico.length;
    registrosHistorico = mesclarHistorico(registrosHistorico, importados);
    await guardarRegistrosHistorico(registrosHistorico);
    statusHistorico(`Importados: ${importados.length} · novos: ${registrosHistorico.length - antes}.`);
  } catch (erro) {
    statusHistorico(erro instanceof ErroPacote
      ? 'Arquivo recusado: ' + erro.defeitos.map((d) =>
          `${d.item} — medido ${JSON.stringify(d.medido)}, vigente ${JSON.stringify(d.vigente)}. Rota: ${d.rota}.`).join(' ')
      : 'Não foi possível importar: ' + (erro.message || erro) +
        ' Escolha o ZIP exportado.');
  }
}
let temporizadorBuscaHistorico = null;
$('busca-historico')?.addEventListener('input', () => {
  clearTimeout(temporizadorBuscaHistorico);
  temporizadorBuscaHistorico = setTimeout(desenharHistorico, 120);
});
$('btn-limpar-historico')?.addEventListener('click', limparHistoricoInteiro);
$('btn-exportar-historico')?.addEventListener('click', exportarHistorico);
$('btn-importar-historico')?.addEventListener('click', () => {
  const campo = $('arquivo-historico');
  campo.value = '';
  campo.click();
});
$('arquivo-historico')?.addEventListener('change', (evento) => {
  const arquivo = evento.target.files && evento.target.files[0];
  evento.target.value = '';
  importarHistorico(arquivo);
});
$('btn-historico-fechar')?.addEventListener('click', () => {
  $('detalhe-historico').hidden = true;
  registroHistoricoAberto = null;
  $('aba-menu-historico').scrollIntoView({ behavior: comportamentoRolagem(), block: 'start' });
});
$('btn-historico-apagar')?.addEventListener('click', () => {
  if (registroHistoricoAberto) limparRegistroHistorico(registroHistoricoAberto.id);
});
// O histórico carrega sob demanda, ao abrir o menu ou ao registrar
// uma pauta: abrir o aplicativo não lê o banco nem monta a lista
// escondida na gaveta antes de o editor pedir.

// Passo 3 e 4: renderização completa, progresso, cancelamento,
// conferência do arquivo gerado e salvamento em Fotos.
let sinalRender = null;
let travaTelaRender = null;
let resultadoRender = null;
let urlVideoPronto = null;
// Portão de prontidão do salvamento: o vídeo só é entregue para
// salvar quando o arquivo final está fechado, conferido e carregado
// pelo preview no aparelho. Enquanto processa, o botão fica
// desabilitado e o estado aparece nomeado; tocar cedo não abre a
// folha de compartilhamento nem perde a renderização.
let arquivoProntoParaSalvar = false;
let salvamentoEmCurso = false;
function definirProntidaoSalvar(pronto, mensagem) {
  arquivoProntoParaSalvar = pronto;
  const botao = $('btn-salvar-fotos');
  if (botao) {
    botao.disabled = !pronto || salvamentoEmCurso;
    botao.setAttribute('aria-disabled', String(botao.disabled));
  }
  if (mensagem != null && $('status-salvar')) {
    $('status-salvar').textContent = mensagem;
  }
}
// Preview leve da tela final: prontidão é metadado carregado e
// duração conferida, sem segurar o arquivo grande decodificado —
// o decodificador do preview não disputa memória com o
// salvamento, sobretudo em 4K.
function aguardarPreviewPronto(video, limiteMs) {
  if (!video || video.readyState >= 1) return Promise.resolve(true);
  return new Promise((resolve) => {
    let feito = false;
    const terminar = (pronto) => {
      if (feito) return;
      feito = true;
      clearTimeout(temporizador);
      for (const evento of ['loadedmetadata', 'error']) {
        video.removeEventListener(evento, aoEvento);
      }
      resolve(pronto);
    };
    const aoEvento = (evento) => terminar(evento.type !== 'error');
    const temporizador = setTimeout(() => terminar(false), limiteMs);
    for (const evento of ['loadedmetadata', 'error']) {
      video.addEventListener(evento, aoEvento);
    }
    if (video.readyState >= 1) terminar(true);
  });
}
function duracaoPreviewConfere(resultado) {
  const video = $('video-pronto');
  const esperada = resultado.relatorio && resultado.relatorio.especificacoes
    ? resultado.relatorio.especificacoes.duracaoSegundos : null;
  if (!video || !esperada) return true;
  return Number.isFinite(video.duration) &&
    Math.abs(video.duration - esperada) <= 0.5;
}
function respiroMemoria() {
  // Dois quadros de pintura e uma pausa curta: a tela nomeia o
  // estado e o navegador recolhe o que a liberação soltou antes
  // da atividade seguinte, o salvamento.
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(
      () => setTimeout(resolve, 60)));
  });
}
// Memória limpa para o salvamento: encerrada a renderização e o
// processamento final, tudo que não é mais necessário sai —
// decodificadores, bitmaps, caches de desenho, canvases de prévia,
// mapas do pacote e trabalhador — mantendo só o arquivo fechado
// entregue, o relatório, os textos, os cartazes e o estado mínimo
// da tela final. Estado nomeado e progresso verdadeiro, sem
// segunda renderização e sem perder a peça.
async function liberarMemoriaParaSalvar() {
  statusRender('Liberando memória para o salvamento…');
  definirProntidaoSalvar(false,
    'Liberando memória para o salvamento…');
  await respiroMemoria();
  liberarRecursosRenderizacao({ renderizador: renderizadorAtual,
    pacote: pacoteAtual,
    canvases: [$('previa'), $('previa-render')] });
  renderizadorAtual = null;
  if (pacoteAtual) {
    // Estado mínimo da tela final: identificação da pauta para
    // cartazes e histórico do salvamento, textos e cartazes.
    pacoteAtual = {
      manifesto: { hash_pacote: pacoteAtual.manifesto.hash_pacote,
        producao: { slug: pacoteAtual.manifesto.producao.slug,
          manchete: pacoteAtual.manifesto.producao.manchete } },
      textos: pacoteAtual.textos, cartazes: pacoteAtual.cartazes,
      memoriaLiberada: true };
  }
  previaDesenhada = false;
  filaDesenho = Promise.resolve();
  if (!historicoEmMemoria) {
    // Histórico guardado no banco interno volta sob demanda; a
    // lista em memória, com relatórios completos, não fica
    // segurando a tela final.
    registrosHistorico = [];
    historicoCarregado = false;
  }
  await respiroMemoria();
}
async function prepararArquivoParaSalvar(resultado) {
  definirProntidaoSalvar(false,
    'Processando o arquivo final… o salvamento libera quando ' +
    'o vídeo estiver pronto no aparelho.');
  statusRender('Processando o arquivo final…');
  const { arquivo, nomeArquivo } = resultado;
  // Arquivo inteiro provado antes do salvamento: o tamanho do
  // arquivo entregue igual aos bytes montados é a primeira prova
  // do portão. Leitura truncada mantém o botão desabilitado com o
  // defeito nomeado e os dois tamanhos declarados.
  const tamanhoMontado = resultado.tamanhoMontado ||
    (resultado.entregaArquivo && resultado.entregaArquivo.bytesMontados) ||
    arquivo.size;
  if (resultado.defeitoLeituraTruncada || arquivo.size !== tamanhoMontado) {
    definirProntidaoSalvar(false,
      'Leitura truncada do arquivo fechado: ' +
      `${arquivo.size.toLocaleString('pt-BR')} bytes entregues, ` +
      `${tamanhoMontado.toLocaleString('pt-BR')} bytes montados. ` +
      'O salvamento permanece bloqueado; exporte o relatório.');
    statusRender('Leitura truncada do arquivo fechado.');
    return false;
  }
  // O arquivo de compartilhamento nasce uma vez, aqui, e não no
  // toque de salvar: o toque só abre a folha com ele já pronto.
  resultado.arquivoCompartilhar =
    arquivoParaCompartilhar(arquivo, nomeArquivo);
  if (resultado.relatorio && resultado.relatorio.entregaArquivo) {
    resultado.relatorio.entregaArquivo.bytesParaSalvar =
      resultado.arquivoCompartilhar.size;
  }
  if (resultado.arquivoCompartilhar.size !== tamanhoMontado) {
    definirProntidaoSalvar(false,
      'Arquivo de salvamento divergente: ' +
      `${resultado.arquivoCompartilhar.size.toLocaleString('pt-BR')} ` +
      `bytes para salvar, ${tamanhoMontado.toLocaleString('pt-BR')} ` +
      'bytes montados. O salvamento permanece bloqueado; ' +
      'exporte o relatório.');
    statusRender('Arquivo de salvamento divergente.');
    return false;
  }
  // Leitura das pontas do arquivo fechado: prova que ele está
  // legível no armazenamento do aparelho sem carregar o arquivo
  // inteiro de novo na memória.
  const ponta = Math.min(arquivo.size, 256 * 1024);
  const inicioLido = await arquivo.slice(0, ponta).arrayBuffer();
  const fimLido = arquivo.size > ponta
    ? await arquivo.slice(arquivo.size - ponta).arrayBuffer()
    : inicioLido;
  if (inicioLido.byteLength !== ponta || fimLido.byteLength !== ponta) {
    definirProntidaoSalvar(false,
      'Leitura parcial do arquivo final nas pontas. ' +
      'O salvamento permanece bloqueado; exporte o relatório.');
    statusRender('Leitura parcial do arquivo final.');
    return false;
  }
  const previewPronto =
    await aguardarPreviewPronto($('video-pronto'), 60000) &&
    duracaoPreviewConfere(resultado);
  if (resultadoRender !== resultado) return false;
  if (!previewPronto) {
    // Preview lento não prende o editor: o arquivo está fechado e
    // conferido; o botão segue desabilitado e a espera continua em
    // segundo plano até o preview carregar.
    definirProntidaoSalvar(false,
      'Processando o arquivo final… o salvamento libera quando ' +
      'o vídeo estiver pronto no aparelho.');
    aguardarPreviewPronto($('video-pronto'), 600000).then((pronto) => {
      if (pronto && duracaoPreviewConfere(resultado) &&
          resultadoRender === resultado) {
        definirProntidaoSalvar(true, 'Vídeo pronto para salvar.');
      }
    });
    return false;
  }
  definirProntidaoSalvar(true, 'Vídeo pronto para salvar.');
  return true;
}
function formatarTempo(ms) {
  if (ms == null) return 'estimando…';
  const segundos = Math.round(ms / 1000);
  if (segundos < 60) return `${segundos} s`;
  return `${Math.floor(segundos / 60)} min ${String(segundos % 60).padStart(2, '0')} s`;
}
function statusRender(texto) {
  const estado = $('quadro-render');
  estado.hidden = false;
  estado.textContent = texto;
}
// O progresso da renderização aparece em círculo com porcentagem
// sobreposto ao vídeo, bem no meio, no mesmo espírito do
// carregamento do pacote: o arco avança fechando o círculo ao
// chegar em cem por cento. O Cancelar fica embaixo, ainda
// sobrepondo o vídeo, com o nome.
function atualizarProgressoRender(fracao) {
  const limitada = Math.min(1, Math.max(0, Number(fracao) || 0));
  $('progresso-render').value = limitada;
  const arco = $('circulo-render-arco');
  if (arco) arco.style.strokeDashoffset = String(201.06 * (1 - limitada));
  $('percentual-render').textContent = `${Math.floor(limitada * 100)}%`;
}
async function renderizar(opcoes = {}) {
  if (!pacoteAtual || !renderizadorAtual || sinalRender) return null;
  if (opcoes.retomada && opcoes.retomada.preset &&
      opcoes.retomada.preset !== qualidadeAtual) {
    const guardada = PRESETS_SAIDA[opcoes.retomada.preset].nome;
    const escolhida = PRESETS_SAIDA[qualidadeAtual].nome;
    if (!confirm(`O progresso guardado é em ${guardada}. ` +
        `Descartar e renderizar em ${escolhida}?`)) {
      aplicarQualidade(opcoes.retomada.preset);
    } else {
      await descartarRetomada().catch(() => {});
      mostrarRetomada(null);
      opcoes = { ...opcoes, retomada: null };
    }
  }
  // Desenho de prévia em andamento termina antes: os dois usam os
  // mesmos decodificadores da composição.
  await filaDesenho.catch(() => {});
  if (!pacoteAtual || !renderizadorAtual || sinalRender) return null;
  sinalRender = { cancelado: false };
  resultadoRender = null;
  definirProntidaoSalvar(false, 'Processando o arquivo final…');
  document.body.classList.add('renderizando');
  mostrarEtapa(3);
  $('btn-renderizar').hidden = true;
  $('btn-voltar-pauta').hidden = true;
  $('aviso-pronto').hidden = true;
  $('btn-renderizar').disabled = true;
  $('btn-renderizar-topo').disabled = true;
  $('btn-cancelar-render').hidden = false;
  $('caixa-progresso-render').hidden = false;
  $('progresso-render').hidden = false;
  $('percentual-render').hidden = false;
  atualizarProgressoRender(0);
  $('quadro-render').hidden = false;
  if ($('detalhes-render')) { $('detalhes-render').hidden = true; $('detalhes-render').open = false; }
  $('medidas-render').hidden = false;
  $('quadro-render').textContent = 'Preparando…';
  if ($('moldura-previa-render')) { $('moldura-previa-render').hidden = false; $('moldura-previa-render').dataset.previa = 'nao'; }
  try {
    if (navigator.wakeLock) travaTelaRender = await navigator.wakeLock.request('screen').catch(() => null);
    const etapas = { preparando: 'Preparando…',
      calibrando: 'Preparando…',
      renderizando: 'Renderizando…', finalizando: 'Finalizando…',
      conferindo: 'Conferindo…', concluido: 'Concluído' };
    let ultimoStatus = 0;
    if ($('cartao-retomada')) $('cartao-retomada').hidden = true;
    resultadoRender = await renderizarPacote(pacoteAtual, renderizadorAtual, {
      sinal: sinalRender,
      preset: opcoes.preset || qualidadeAtual,
      retomada: opcoes.retomada || null,
      limiteQuadros: opcoes.limiteQuadros,
      aoQuadro: (canvas) => {
        // Prévia só da renderização completa, em resolução máxima:
        // na calibragem o vídeo não aparece, só a animação com a
        // porcentagem. A cópia é para um canvas pequeno, a cada
        // trinta quadros, sem disputar o aparelho com o codificador.
        const moldura = $('moldura-previa-render');
        const previa = $('previa-render');
        if (!moldura || !previa || moldura.hidden ||
            moldura.dataset.previa !== 'sim') return;
        previa.getContext('2d').drawImage(canvas, 0, 0,
          previa.width, previa.height);
      },
      aoProgresso: (progresso) => {
        // A tela respira em ritmo de leitura, não de quadro: atualizar
        // círculo, percentual e textos a cada poucos quadros força
        // repintura constante e disputa o aparelho com o codificador.
        const agora = performance.now();
        const calibrando = progresso.etapa === 'calibrando';
        if (agora - ultimoStatus >= (calibrando ? 100 : 250) ||
            progresso.etapa === 'concluido' ||
            (calibrando && progresso.calibracaoFracao >= 1)) {
          // Na calibragem, círculo e percentual são da amostra de calibragem;
          // ao começar a renderização completa, voltam a zero e
          // contam os quadros da peça em resolução máxima.
          const fracaoTela = calibrando
            ? (progresso.calibracaoFracao ?? progresso.fracao)
            : progresso.fracao;
          atualizarProgressoRender(fracaoTela);
          ultimoStatus = agora;
          // O contorno do vídeo fica na tela desde o preparo: na
          // calibragem a moldura está vazia, sem o vídeo, e o traço
          // circula as bordas dela; na renderização completa, a
          // prévia aparece dentro do mesmo contorno.
          if ($('moldura-previa-render')) {
            $('moldura-previa-render').hidden = false;
            $('moldura-previa-render').dataset.previa =
              calibrando || progresso.etapa === 'preparando' ? 'nao' : 'sim';
          }
          // Um estado só na tela, na linha abaixo do vídeo:
          // preparando, renderizando, finalizando e conferindo
          // aparecem uma vez cada, sem repetição em outro lugar.
          $('quadro-render').textContent =
            etapas[progresso.etapa] || progresso.etapa;
          $('medida-decorrido').textContent = formatarTempo(progresso.decorridoMs);
          $('medida-restante').textContent = calibrando ? 'estimando…'
            : progresso.restanteMs != null
            ? `cerca de ${formatarTempo(progresso.restanteMs)}` : 'estimando…';
          $('medida-tamanho').textContent = calibrando ? '—'
            : `${(progresso.bytesEscritos / 1048576).toFixed(1).replace('.', ',')} MB`;
        }
      },
    });
    const { arquivo, relatorio } = resultadoRender;
    const esp = relatorio.especificacoes;
    $('resumo-pronto').textContent =
      `${relatorio.pacote.manchete}, ` +
      `${relatorio.preset ? relatorio.preset.nome + ', ' : ''}` +
      `${formatarTempo(esp.duracaoSegundos * 1000)}, ` +
      `${(arquivo.size / 1048576).toFixed(1).replace('.', ',')} MB`;
    atualizarCartazes();
    const defeitos = relatorio.defeitos || resultadoRender.defeitos || [];
    mostrarConferencia(relatorio, defeitos);
    if (defeitos.length) {
      $('aviso-pronto').textContent =
        mensagemNaoConferiu(relatorio, defeitos);
      $('aviso-pronto').hidden = false;
    } else {
      $('aviso-pronto').textContent = '';
      $('aviso-pronto').hidden = true;
    }
    if ($('texto-materia')) $('texto-materia').value = pacoteAtual.textos?.materia || '';
    if ($('texto-legenda')) $('texto-legenda').value = pacoteAtual.textos?.legenda || '';
    if ($('status-copiar-materia')) $('status-copiar-materia').textContent = '';
    if ($('status-copiar-legenda')) $('status-copiar-legenda').textContent = '';
    estadoRetomadaAtual = null;
    await registrarRenderizacaoHistorico(relatorio, arquivo).catch(() => {});
    selecionarAba($('cartao-pronto')?.querySelector('[data-abas]'), 'video');
    // Memória limpa antes do preview e do salvamento: a tela final
    // nasce leve, só com a peça fechada, o relatório e o mínimo.
    await liberarMemoriaParaSalvar();
    const urlVideoAnterior = urlVideoPronto;
    urlVideoPronto = URL.createObjectURL(arquivo);
    const videoPronto = $('video-pronto');
    videoPronto.preload = 'metadata';
    videoPronto.src = urlVideoPronto;
    if (urlVideoAnterior) revogarUrlTemporariaDepois(urlVideoAnterior);
    await prepararArquivoParaSalvar(resultadoRender);
    mostrarEtapa(4);
    $('passo4').focus({ preventScroll: true });
    statusRender(defeitos.length ? 'Concluído, com aviso.' : 'Concluído.');
    $('cartao-pronto').scrollIntoView({ behavior: comportamentoRolagem(), block: 'start' });
    return resultadoRender;
  } catch (erro) {
    $('btn-renderizar').hidden = false;
    $('btn-voltar-pauta').hidden = false;
    if ($('detalhes-render')) $('detalhes-render').hidden = false;
    if (erro && erro.retomada) mostrarRetomada(erro.retomada);
    if (erro instanceof ErroCancelamento || (erro && erro.cancelado)) {
      registrarTentativaHistorico('cancelada').catch(() => {});
      estadoRetomadaAtual = null;
      if ($('cartao-retomada')) $('cartao-retomada').hidden = true;
      statusRender('Cancelada. Progresso guardado apagado.');
    } else if (erro instanceof ErroPacote) {
      registrarTentativaHistorico('interrompida-na-conferencia').catch(() => {});
      const defeitosErro = erro.defeitos || [];
      statusRender(defeitosErro.length
        ? defeitosErro.map((d) => `${d.item}: ${d.medido}. ` +
            `Vigente: ${d.vigente}. Rota: ${d.rota}.`).join(' ')
        : 'Parou na conferência. Adicione o pacote de novo; ' +
          'se continuar, o detalhe está no diagnóstico.');
    } else {
      registrarTentativaHistorico('falha').catch(() => {});
      statusRender('Não foi possível renderizar: ' + (erro.message || erro) + ' Tente de novo.');
    }
    return null;
  } finally {
    document.body.classList.remove('renderizando');
    if (travaTelaRender) travaTelaRender.release().catch(() => {});
    travaTelaRender = null;
    sinalRender = null;
    oferecerAtualizacao();
    $('btn-renderizar').disabled = false;
    $('btn-renderizar-topo').disabled = false;
    $('btn-cancelar-render').hidden = true;
  }
}
async function salvarEmFotos() {
  if (!resultadoRender || salvamentoEmCurso) return;
  if (!arquivoProntoParaSalvar) {
    $('status-salvar').textContent =
      'Processando o arquivo final… o salvamento libera quando ' +
      'o vídeo estiver pronto no aparelho.';
    return;
  }
  salvamentoEmCurso = true;
  definirProntidaoSalvar(true, 'Abrindo o salvamento…');
  try {
    const { arquivo, nomeArquivo } = resultadoRender;
    const paraCompartilhar = resultadoRender.arquivoCompartilhar ||
      arquivoParaCompartilhar(arquivo, nomeArquivo);
    const tamanhoMontado = resultadoRender.tamanhoMontado ||
      (resultadoRender.entregaArquivo &&
        resultadoRender.entregaArquivo.bytesMontados) || arquivo.size;
    if (paraCompartilhar.size !== tamanhoMontado ||
        arquivo.size !== tamanhoMontado) {
      $('status-salvar').textContent =
        'Leitura truncada do arquivo fechado: salvamento bloqueado. ' +
        'Exporte o relatório.';
      return;
    }
    // Pico mínimo na folha do aparelho: o preview pausa e solta o
    // decodificador antes de compartilhar; cancelado o
    // salvamento, o preview volta em metadados, sem a peça sair
    // da tela.
    const videoPronto = $('video-pronto');
    try { videoPronto.pause(); } catch (_) { /* já pausado */ }
    videoPronto.removeAttribute('src');
    try { videoPronto.load(); } catch (_) { /* sem fonte */ }
    await respiroMemoria();
    // Bandeira gravada antes da folha: se a página cair no
    // salvamento, a abertura seguinte lê a queda e abre no cartão
    // manual estável, sem repetir o caminho que derrubou.
    await registrarInicioSalvamentoPeca().catch(() => {});
    const desfecho = await compartilharArquivo(paraCompartilhar,
      resultadoRender.relatorio.pacote.manchete);
    await registrarFimSalvamentoPeca().catch(() => {});
    if (desfecho === 'cancelado' && urlVideoPronto) {
      videoPronto.preload = 'metadata';
      videoPronto.src = urlVideoPronto;
    }
    if (desfecho === 'compartilhado' || desfecho === 'baixado') {
      // Tamanho salvo registrado no relatório e no histórico, com o
      // desfecho nomeado como aconteceu na folha do aparelho.
      const entregaRelatorio = resultadoRender.relatorio.entregaArquivo ||
        (resultadoRender.relatorio.entregaArquivo = {});
      entregaRelatorio.bytesParaSalvar = paraCompartilhar.size;
      entregaRelatorio.bytesSalvos = paraCompartilhar.size;
      entregaRelatorio.desfechoSalvamento = desfecho;
      entregaRelatorio.salvoEm = new Date().toISOString();
      await respiroMemoria();
      await registrarSalvamentoHistorico(paraCompartilhar.size,
        desfecho).catch(() => {});
      // Salvamento confirmado encerra a recuperação guardada: a
      // peça já está na galeria e reabrir não a ressuscita.
      await descartarPecaConcluida().catch(() => {});
    }
    $('status-salvar').textContent = desfecho === 'compartilhado'
      ? 'Confira em Fotos.'
      : desfecho === 'cancelado' ? 'Cancelado. O vídeo continua aqui.'
      : 'Download iniciado.';
  } finally {
    salvamentoEmCurso = false;
    definirProntidaoSalvar(true);
  }
}
async function compartilharRelatorioRender() {
  if (!resultadoRender) return;
  const arquivo = new File([JSON.stringify(enxugarRelatorio(resultadoRender.relatorio), null, 2)],
    'relatorio-renderizacao.json', { type: 'application/json' });
  await compartilharArquivo(arquivo, 'Relatório da renderização');
}
$('btn-renderizar').addEventListener('click', () => renderizar());
$('btn-renderizar-topo').addEventListener('click', () => renderizar());
$('btn-retomar-render')?.addEventListener('click', () => {
  if (estadoRetomadaAtual) renderizar({ retomada: estadoRetomadaAtual });
});
$('btn-descartar-retomada')?.addEventListener('click', async () => {
  if (!confirm('Descartar o progresso guardado? A próxima renderização começa do zero.')) return;
  await descartarRetomada().catch(() => {});
  mostrarRetomada(null);
  statusRender('Progresso guardado descartado.');
});
// Segundo plano no iPhone suspende o JavaScript: a renderização
// pausa com o aplicativo e continua ao voltar, com o progresso
// guardado nos pontos de retomada. Ao voltar, a tela acesa é
// pedida de novo e o estado aparece na hora.
document.addEventListener('visibilitychange', async () => {
  if (!sinalRender) return;
  if (document.visibilityState === 'hidden') {
    statusRender('Em segundo plano o iPhone suspende a renderização. ' +
      'O progresso fica guardado; ao voltar, continua de onde parou.');
  } else {
    statusRender('Voltou: renderização continuando de onde parou…');
    if (navigator.wakeLock && !travaTelaRender) {
      travaTelaRender = await navigator.wakeLock.request('screen').catch(() => null);
    }
  }
});
$('btn-cancelar-render').addEventListener('click', () => {
  if (sinalRender && confirm('Cancelar a renderização? O progresso guardado será apagado.')) {
    sinalRender.cancelado = true;
    statusRender('Cancelando…');
  }
});
async function copiarTexto(idTexto, idStatus, nome) {
  const campo = $(idTexto);
  try {
    await navigator.clipboard.writeText(campo.value);
  } catch (_) {
    campo.focus();
    campo.select();
    if (!document.execCommand('copy')) {
      $(idStatus).textContent = 'Cópia automática falhou. Selecione o texto e copie.';
      return;
    }
  }
  $(idStatus).textContent = `${nome[0].toUpperCase() + nome.slice(1)} copiada.`;
}
// Elementos opcionais da tela final: uma página guardada de versão
// anterior, sem os textos da postagem, segue abrindo e renderizando.
$('btn-copiar-materia')?.addEventListener('click', () =>
  copiarTexto('texto-materia', 'status-copiar-materia', 'matéria'));
$('btn-copiar-legenda')?.addEventListener('click', () =>
  copiarTexto('texto-legenda', 'status-copiar-legenda', 'legenda'));
$('btn-historico-copiar-materia')?.addEventListener('click', () =>
  copiarTexto('historico-materia', 'status-historico-materia', 'matéria'));
$('btn-historico-copiar-legenda')?.addEventListener('click', () =>
  copiarTexto('historico-legenda', 'status-historico-legenda', 'legenda'));
$('btn-salvar-fotos').addEventListener('click', salvarEmFotos);
async function exportarVideoPronto() {
  if (!resultadoRender || salvamentoEmCurso) return;
  salvamentoEmCurso = true;
  try {
    const videoPronto = $('video-pronto');
    try { videoPronto.pause(); } catch (_) { /* já pausado */ }
    videoPronto.removeAttribute('src');
    try { videoPronto.load(); } catch (_) { /* sem fonte */ }
    await respiroMemoria();
    await registrarInicioSalvamentoPeca().catch(() => {});
    const paraExportar = resultadoRender.arquivoCompartilhar ||
      arquivoParaCompartilhar(resultadoRender.arquivo,
        resultadoRender.nomeArquivo);
    const desfecho = exportarArquivo(paraExportar);
    await registrarFimSalvamentoPeca().catch(() => {});
    const entregaRelatorio = resultadoRender.relatorio.entregaArquivo ||
      (resultadoRender.relatorio.entregaArquivo = {});
    entregaRelatorio.bytesParaSalvar = paraExportar.size;
    entregaRelatorio.bytesSalvos = paraExportar.size;
    entregaRelatorio.desfechoSalvamento = desfecho;
    entregaRelatorio.salvoEm = new Date().toISOString();
    await respiroMemoria();
    await registrarSalvamentoHistorico(paraExportar.size, desfecho)
      .catch(() => {});
    await descartarPecaConcluida().catch(() => {});
    if ($('cartao-peca-guardada')) $('cartao-peca-guardada').hidden = true;
    $('status-salvar').textContent =
      'Exportado para os Arquivos. De lá, salve em Fotos.';
  } finally {
    salvamentoEmCurso = false;
    definirProntidaoSalvar(true);
  }
}
$('btn-exportar-video')?.addEventListener('click', exportarVideoPronto);
$('btn-peca-guardada-salvar')?.addEventListener('click', async () => {
  const peca = await carregarPecaGuardadaParaAcao();
  if (!peca) return;
  $('status-peca-guardada').textContent = 'Abrindo o salvamento…';
  arquivoProntoParaSalvar =
    peca.arquivo.size === peca.tamanhoMontado;
  await salvarEmFotos();
  if ($('status-salvar').textContent === 'Confira em Fotos.') {
    $('cartao-peca-guardada').hidden = true;
  } else {
    $('status-peca-guardada').textContent =
      $('status-salvar').textContent;
  }
});
$('btn-peca-guardada-exportar')?.addEventListener('click', async () => {
  const peca = await carregarPecaGuardadaParaAcao();
  if (!peca) return;
  $('status-peca-guardada').textContent = 'Exportando o arquivo…';
  await exportarVideoPronto();
  $('status-peca-guardada').textContent =
    'Exportado para os Arquivos. De lá, salve em Fotos.';
});
$('btn-peca-guardada-abrir')?.addEventListener('click', async () => {
  await registrarInicioApresentacaoPeca().catch(() => {});
  const peca = await lerPecaConcluida().catch(() => null);
  if (!peca || peca.recuperacaoFalhou) {
    $('status-peca-guardada').textContent =
      'Arquivo fechado ausente do armazenamento. ' +
      'Renderize a peça de novo.';
    return;
  }
  $('cartao-peca-guardada').hidden = true;
  await apresentarPecaRecuperada(peca).catch(() => {});
  await registrarApresentacaoEstavelPeca().catch(() => {});
});
$('btn-peca-guardada-relatorio')?.addEventListener('click', async () => {
  const peca = await carregarPecaGuardadaParaAcao();
  if (!peca) return;
  await compartilharRelatorioRender();
});
$('btn-peca-guardada-descartar')?.addEventListener('click', async () => {
  if (!confirm('Descartar a peça concluída guardada? ' +
      'O vídeo guardado sai do armazenamento do aplicativo.')) return;
  await descartarPecaConcluida().catch(() => {});
  $('cartao-peca-guardada').hidden = true;
  statusRender('Peça guardada descartada.');
});
$('btn-relatorio-render').addEventListener('click', compartilharRelatorioRender);

// Superfície de conferência automatizada do núcleo, sem efeito na
// interface do editor.
window.__renderizador = {
  versao: VERSAO,
  qualidade: () => qualidadeAtual,
  aplicarQualidade,
  carregarPacote,
  desenharQuadro: (quadro) => enfileirarDesenho(quadro),
  renderizar,
  resultadoRender: () => resultadoRender && resultadoRender.relatorio,
  historico: () => registrosHistorico,
  carregarHistorico,
  estado: () => ({ conferencias: conferenciasPacote }),
};


// Navegação entre etapas.
function irParaPasso(idCartao, idTitulo) {
  $(idCartao).scrollIntoView({ behavior: comportamentoRolagem(), block: 'start' });
  $(idTitulo).focus({ preventScroll: true });
}
$('btn-pagina-inicial')?.addEventListener('click', () => { fecharOpcoesPauta(); mostrarEtapa(1); irParaPasso('cartao-passo1', 'passo1'); });
$('btn-outro-pacote').addEventListener('click', () => { mostrarEtapa(1); irParaPasso('cartao-passo1', 'passo1'); });
$('btn-voltar-pauta')?.addEventListener('click', () => { mostrarEtapa(2); irParaPasso('cartao-pauta', 'passo2'); });
$('btn-voltar-pauta-final')?.addEventListener('click', () => { mostrarEtapa(2); irParaPasso('cartao-pauta', 'passo2'); });

// Abertura concluída: a vigia da página recolhe o cartão de recuperação.
window.__renderizadorPronto = true;
if ($('cartao-recuperacao')) $('cartao-recuperacao').hidden = true;

// Abas (somente apresentação): onde há seções agrupadas — menu, peças
// da postagem, textos do registro e temas de ajuda —, as abas ficam no
// topo do grupo e mostram só o conteúdo da aba escolhida, sem empilhar
// uma seção abaixo da outra e sem tocar no motor.
function selecionarAba(grupo, nome, focar = false) {
  if (!grupo) return;
  const botoes = [...grupo.querySelectorAll(':scope > .abas > .aba')];
  const paineis = [...grupo.querySelectorAll(':scope > [data-painel-aba]')];
  const alvo = botoes.find((b) => b.dataset.aba === nome && !b.hidden)
    || botoes.find((b) => !b.hidden);
  if (!alvo) return;
  for (const botao of botoes) {
    const ativa = botao === alvo;
    botao.setAttribute('aria-selected', ativa ? 'true' : 'false');
    botao.tabIndex = ativa ? 0 : -1;
  }
  for (const painel of paineis) {
    painel.hidden = painel.dataset.painelAba !== alvo.dataset.aba;
  }
  if (focar) alvo.focus({ preventScroll: true });
}
for (const grupo of document.querySelectorAll('[data-abas]')) {
  const botoes = [...grupo.querySelectorAll(':scope > .abas > .aba')];
  for (const botao of botoes) {
    botao.addEventListener('click', () => selecionarAba(grupo, botao.dataset.aba));
    botao.addEventListener('keydown', (e) => {
      const visiveis = botoes.filter((b) => !b.hidden);
      const i = visiveis.indexOf(botao);
      let j = null;
      if (e.key === 'ArrowRight') j = (i + 1) % visiveis.length;
      else if (e.key === 'ArrowLeft') j = (i - 1 + visiveis.length) % visiveis.length;
      else if (e.key === 'Home') j = 0;
      else if (e.key === 'End') j = visiveis.length - 1;
      if (j === null) return;
      e.preventDefault();
      selecionarAba(grupo, visiveis[j].dataset.aba, true);
    });
  }
  const inicial = botoes.find((b) => b.getAttribute('aria-selected') === 'true' && !b.hidden)
    || botoes.find((b) => !b.hidden);
  if (inicial) selecionarAba(grupo, inicial.dataset.aba);
}

// Menu (somente apresentação): histórico, ajuda e diagnóstico em abas
// no topo da gaveta, estado e atualização acima delas; a tela principal
// fica só com o fluxo diário, uma fase por tela, sem tocar no motor.
(function menu() {
  const painel = $('menu-painel'), fundo = $('menu-fundo'), abrir = $('btn-menu');
  if (!painel || !fundo || !abrir) return;
  function abrirMenu() {
    painel.hidden = false; fundo.hidden = false;
    if (!historicoCarregado) carregarHistorico().catch(() => {});
    else if (historicoSujo) desenharHistorico();
    document.body.classList.add('menu-aberto');
    abrir.setAttribute('aria-expanded', 'true');
    $('btn-fechar-menu').focus({ preventScroll: true });
  }
  function fecharMenu(devolverFoco = true) {
    if (painel.hidden) return;
    painel.hidden = true; fundo.hidden = true;
    document.body.classList.remove('menu-aberto');
    abrir.setAttribute('aria-expanded', 'false');
    if (devolverFoco) abrir.focus({ preventScroll: true });
  }
  abrir.addEventListener('click', abrirMenu);
  $('btn-fechar-menu').addEventListener('click', () => fecharMenu());
  fundo.addEventListener('click', () => fecharMenu());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') fecharMenu();
  });
  for (const atalho of painel.querySelectorAll('[data-menu-alvo]')) {
    atalho.addEventListener('click', () => {
      const alvo = $(atalho.dataset.menuAlvo);
      if (alvo) {
        alvo.scrollIntoView({ behavior: comportamentoRolagem(), block: 'start' });
        alvo.setAttribute('tabindex', '-1');
        alvo.focus({ preventScroll: true });
      }
    });
  }
})();
