import { VERSAO_APLICATIVO, ErroPacote, ErroCancelamento, abrirPacote, Renderizador, quadrosDeclarados, renderizarPacote, limparTemporarios, limparSaidasAnteriores, sondarArmazenamento as sondarArmazenamentoNucleo, montarRegistroHistorico, aplicarLeituraHistorico, aplicarRenderizacaoHistorico, aplicarTentativaHistorico, filtrarHistorico, mesclarHistorico, historicoParaZip, lerHistoricoZip } from './nucleo.js?v=0.6.1';

const VERSAO = VERSAO_APLICATIVO;
const relatorio = {
  aplicativo: 'Renderizador Editorial', versao: VERSAO,
  geradoEm: null, aparelho: {}, itens: [], testeCurto: null,
};
let melhorVideo = null;
let videoProva = null;

const $ = (id) => document.getElementById(id);
function comportamentoRolagem() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}
function status(texto) { $('status').textContent = texto; }
function registrar(id, titulo, ok, detalhe) {
  const item = { id, titulo, ok: !!ok, detalhe: String(detalhe) };
  const i = relatorio.itens.findIndex((x) => x.id === id);
  if (i >= 0) relatorio.itens[i] = item; else relatorio.itens.push(item);
  desenhar();
  return item;
}
function desenhar() {
  $('resultados').innerHTML = relatorio.itens.map((x) =>
    `<li><b class="${x.ok ? 'ok' : 'bad'}">${x.ok ? '✓ Aprovado:' : '✗ Reprovado:'} ${x.titulo}</b><span>${x.detalhe}</span></li>`).join('');
  $('detalhes').textContent = JSON.stringify(relatorio, null, 2);
}
async function sondarVideo() {
  if (!('VideoEncoder' in window)) { registrar('video-encoder', 'Codificação de vídeo H.264', false, 'VideoEncoder não está disponível neste navegador.'); return; }
  const codecs = ['avc1.640034', 'avc1.640033', 'avc1.640032', 'avc1.4d4034', 'avc1.420034'];
  const tentativas = [];
  for (const codec of codecs) {
    for (const bitrateMode of ['constant', 'variable']) {
      for (const hardwareAcceleration of ['prefer-hardware', 'no-preference']) {
        const config = { codec, width: 1080, height: 1920, bitrate: 11_000_000, framerate: 30, bitrateMode, hardwareAcceleration, latencyMode: 'quality', avc: { format: 'avc' } };
        try {
          const r = await VideoEncoder.isConfigSupported(config);
          tentativas.push({ codec, bitrateMode, hardwareAcceleration, supported: !!r.supported });
          if (r.supported && !melhorVideo) melhorVideo = r.config || config;
        } catch (e) { tentativas.push({ codec, bitrateMode, hardwareAcceleration, supported: false, erro: String(e) }); }
      }
    }
    if (melhorVideo) break;
  }
  relatorio.aparelho.videoTentativas = tentativas;
  registrar('video-encoder', 'Codificação de vídeo H.264 1080×1920, 30 fps, entre 10 e 12 Mbps', !!melhorVideo,
    melhorVideo ? `Configuração aceita: ${melhorVideo.codec}, taxa ${melhorVideo.bitrateMode || 'padrão'}, aceleração ${melhorVideo.hardwareAcceleration || 'padrão'}.`
      : 'Nenhuma configuração H.264 da peça foi aceita neste navegador.');
  if ('VideoDecoder' in window && melhorVideo) {
    try {
      const r = await VideoDecoder.isConfigSupported({ codec: melhorVideo.codec, codedWidth: 1080, codedHeight: 1920, hardwareAcceleration: 'prefer-hardware' });
      registrar('video-decoder', 'Decodificação de vídeo quadro a quadro', !!r.supported,
        r.supported ? 'O navegador declarou decodificar H.264 1080×1920.' : 'Decodificação H.264 1080×1920 não declarada.');
    } catch (e) { registrar('video-decoder', 'Decodificação de vídeo quadro a quadro', false, String(e)); }
  } else registrar('video-decoder', 'Decodificação de vídeo quadro a quadro', false, 'VideoDecoder indisponível ou sem configuração de vídeo aceita.');
}
async function sondarAudio() {
  if (!('AudioEncoder' in window)) { registrar('audio-encoder', 'Codificação de áudio AAC dual-mono', false, 'AudioEncoder não está disponível neste navegador.'); return; }
  const config = { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 128000, bitrateMode: 'constant' };
  try {
    const r = await AudioEncoder.isConfigSupported(config);
    registrar('audio-encoder', 'Codificação de áudio AAC dual-mono, 48 kHz, 128 kbps', !!r.supported,
      r.supported ? 'Configuração aceita: AAC, 2 canais, 48 kHz, 128 kbps em taxa constante.' : 'Configuração AAC da peça não aceita.');
  } catch (e) { registrar('audio-encoder', 'Codificação de áudio AAC dual-mono', false, String(e)); }
}
async function sondarArmazenamento() {
  try {
    const r = await sondarArmazenamentoNucleo();
    relatorio.aparelho.armazenamentoModo = r.modo;
    if (r.estimativa) relatorio.aparelho.armazenamento = r.estimativa;
    const mb = (r.bytes / 1048576).toFixed(0);
    if (r.modo === 'armazenamento-privado') {
      let espaco = '';
      if (r.estimativa && r.estimativa.quota) {
        espaco = ` Cota estimada do navegador: ${(r.estimativa.quota / 1073741824).toFixed(1)} GB.`;
      }
      registrar('opfs', 'Escrita em fluxo no armazenamento do navegador', true,
        `${mb} MB gravados em blocos, lidos de volta e apagados.${espaco}`);
    } else {
      registrar('opfs', 'Escrita em fluxo no armazenamento do navegador', true,
        `Armazenamento privado indisponível nesta sessão (${r.erroArmazenamentoPrivado || 'sem detalhe'}); ` +
        `rota alternativa em memória ativa e provada com ${mb} MB gravados e lidos de volta. ` +
        'O pacote e o vídeo vivem na memória até salvar em Fotos; mantenha o aplicativo aberto.');
    }
  } catch (e) { registrar('opfs', 'Escrita em fluxo no armazenamento do navegador', false, String(e)); }
}
function sondarCompartilhar() {
  const arquivo = new File([new Uint8Array([0, 0, 0, 24])], 'prova.mp4', { type: 'video/mp4' });
  const ok = !!(navigator.canShare && navigator.canShare({ files: [arquivo] }));
  registrar('compartilhar', 'Salvar vídeo em Fotos pelo compartilhamento', ok,
    ok ? 'O navegador aceita compartilhar arquivo de vídeo; a ação Salvar Vídeo aparece na folha do iOS.' : 'Compartilhamento de arquivo de vídeo não declarado neste navegador.');
}
async function sondar() {
  $('btn-sondar').disabled = true;
  status('Conferindo o aparelho…');
  relatorio.geradoEm = new Date().toISOString();
  relatorio.aparelho = {
    userAgent: navigator.userAgent,
    contextoSeguro: window.isSecureContext,
    instalado: window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true,
    online: navigator.onLine,
    tela: { largura: screen.width, altura: screen.height, escala: window.devicePixelRatio },
    webCodecs: { VideoEncoder: 'VideoEncoder' in window, VideoDecoder: 'VideoDecoder' in window, AudioEncoder: 'AudioEncoder' in window, AudioDecoder: 'AudioDecoder' in window },
    canvas: !!document.createElement('canvas').getContext('2d'),
    wakeLock: 'wakeLock' in navigator,
    serviceWorker: 'serviceWorker' in navigator,
  };
  registrar('contexto', 'Página em contexto seguro (HTTPS)', window.isSecureContext,
    window.isSecureContext ? 'HTTPS ativo, como o WebCodecs exige.' : 'Sem HTTPS o WebCodecs fica indisponível.');
  registrar('instalado', 'Aplicativo instalado na tela de início', relatorio.aparelho.instalado,
    relatorio.aparelho.instalado ? 'Aberto como aplicativo instalado.' : 'Aberto no navegador. Instale pela folha de compartilhamento do Safari e abra de novo pelo ícone.');
  registrar('tela-acesa', 'Manter a tela acesa durante a renderização', relatorio.aparelho.wakeLock,
    relatorio.aparelho.wakeLock ? 'O navegador oferece manter a tela acesa.' : 'Recurso não declarado; a orientação é manter a tela acesa manualmente.');
  await sondarVideo();
  await sondarAudio();
  await sondarArmazenamento();
  sondarCompartilhar();
  $('btn-teste').disabled = !melhorVideo;
  $('btn-relatorio').disabled = false;
  $('btn-sondar').disabled = false;
  status(melhorVideo ? 'Conferência pronta. Agora faça o teste curto de codificação.' : 'Conferência pronta. Veja os itens marcados.');
  desenhar();
}

async function testeCurto() {
  if (!melhorVideo) return;
  $('btn-teste').disabled = true;
  status('Codificando 30 quadros de prova em 1080×1920…');
  const inicio = performance.now();
  const chunks = [];
  let configDecodificador = null;
  const encoder = new VideoEncoder({
    output: (chunk, metadata) => {
      if (metadata && metadata.decoderConfig) configDecodificador = metadata.decoderConfig;
      const dados = new Uint8Array(chunk.byteLength);
      chunk.copyTo(dados);
      chunks.push({ type: chunk.type, timestamp: chunk.timestamp, duration: chunk.duration, dados });
    },
    error: (e) => { throw e; },
  });
  encoder.configure(melhorVideo);
  const canvas = document.createElement('canvas');
  canvas.width = 1080; canvas.height = 1920;
  const ctx = canvas.getContext('2d');
  for (let i = 0; i < 30; i++) {
    const g = ctx.createLinearGradient(0, 0, 0, 1920);
    g.addColorStop(0, '#123a6d'); g.addColorStop(1, '#071426');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 1080, 1920);
    ctx.fillStyle = '#ffb703'; ctx.fillRect(0, 1401, 1080, 8);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 120px -apple-system, sans-serif';
    ctx.fillText(String(i + 1), 80, 300);
    const frame = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / 30), duration: Math.round(1e6 / 30) });
    encoder.encode(frame, { keyFrame: i === 0 });
    frame.close();
    while (encoder.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 5));
  }
  await encoder.flush();
  encoder.close();
  const tempoCodificar = performance.now() - inicio;
  const bytes = chunks.reduce((s, c) => s + c.dados.byteLength, 0);

  let decodificados = 0; let erroDecode = '';
  if (configDecodificador && 'VideoDecoder' in window) {
    try {
      const decoder = new VideoDecoder({
        output: (frame) => { decodificados++; frame.close(); },
        error: (e) => { erroDecode = String(e); },
      });
      decoder.configure(configDecodificador);
      for (const c of chunks) decoder.decode(new EncodedVideoChunk({ type: c.type, timestamp: c.timestamp, duration: c.duration, data: c.dados }));
      await decoder.flush();
      decoder.close();
    } catch (e) { erroDecode = String(e); }
  }

  let audioChunks = 0; let audioBytes = 0; let erroAudio = ''; let descricaoAac = null;
  const inicioAudio = performance.now();
  try {
    const audioEncoder = new AudioEncoder({
      output: (chunk, metadata) => {
        audioChunks++; audioBytes += chunk.byteLength;
        if (metadata && metadata.decoderConfig && metadata.decoderConfig.description) {
          const d = metadata.decoderConfig.description;
          descricaoAac = Array.from(d instanceof ArrayBuffer ? new Uint8Array(d) : new Uint8Array(d.buffer || d));
        }
      },
      error: (e) => { erroAudio = String(e); },
    });
    audioEncoder.configure({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 128000, bitrateMode: 'constant' });
    const amostras = 48000;
    const dados = new Float32Array(amostras * 2);
    for (let i = 0; i < amostras; i++) {
      const v = Math.sin(2 * Math.PI * 440 * i / 48000) * 0.25;
      dados[i] = v; dados[amostras + i] = v; // dual-mono: mesmo sinal nos dois canais
    }
    const audioData = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: amostras, numberOfChannels: 2, timestamp: 0, data: dados });
    audioEncoder.encode(audioData);
    audioData.close();
    await audioEncoder.flush();
    audioEncoder.close();
  } catch (e) { erroAudio = String(e); }
  const tempoAudio = performance.now() - inicioAudio;

  relatorio.testeCurto = {
    quadrosCodificados: chunks.length, bytesVideo: bytes,
    tempoCodificarMs: Math.round(tempoCodificar),
    quadrosPorSegundo: Number((30 / (tempoCodificar / 1000)).toFixed(1)),
    quadrosDecodificados: decodificados, erroDecode,
    descricaoDecodificador: configDecodificador ? { codec: configDecodificador.codec, codedWidth: configDecodificador.codedWidth, codedHeight: configDecodificador.codedHeight, descricaoBytes: configDecodificador.description ? (configDecodificador.description.byteLength || null) : null } : null,
    audio: { blocos: audioChunks, bytes: audioBytes, tempoMs: Math.round(tempoAudio), descricaoAac, erro: erroAudio },
  };
  registrar('teste-video', 'Teste curto: 30 quadros codificados', chunks.length === 30,
    `${chunks.length} quadros em ${(tempoCodificar / 1000).toFixed(2)} s (${relatorio.testeCurto.quadrosPorSegundo} quadros/s), ${(bytes / 1024).toFixed(0)} KB gerados.`);
  registrar('teste-decode', 'Teste curto: quadros decodificados de volta', decodificados === 30,
    erroDecode || `${decodificados} de 30 quadros decodificados.`);
  registrar('teste-audio', 'Teste curto: 1 segundo de AAC dual-mono', audioChunks > 0 && !erroAudio,
    erroAudio || `${audioChunks} blocos, ${(audioBytes / 1024).toFixed(1)} KB, descrição AAC ${descricaoAac ? descricaoAac.join(' ') : 'não entregue'}.`);
  status('Teste curto pronto. Gere o vídeo de prova para conferir o salvamento em Fotos.');
  await gerarVideoProva();
  $('btn-teste').disabled = false;
  desenhar();
}

async function gerarVideoProva() {
  try {
    if (!('MediaRecorder' in window)) throw new Error('MediaRecorder indisponível para o vídeo de prova.');
    const canvas = document.createElement('canvas');
    canvas.width = 540; canvas.height = 960;
    const ctx = canvas.getContext('2d');
    const stream = canvas.captureStream(30);
    const tipos = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
    const mime = tipos.find((t) => MediaRecorder.isTypeSupported(t));
    if (!mime) throw new Error('Nenhum formato de gravação de prova suportado.');
    const partes = [];
    const gravador = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4_000_000 });
    gravador.ondataavailable = (e) => { if (e.data.size) partes.push(e.data); };
    const fim = new Promise((r) => { gravador.onstop = r; });
    gravador.start();
    const t0 = performance.now();
    await new Promise((resolve) => {
      const desenharQuadro = () => {
        const t = (performance.now() - t0) / 1000;
        ctx.fillStyle = '#0b1f3a'; ctx.fillRect(0, 0, 540, 960);
        ctx.fillStyle = '#ffb703'; ctx.fillRect(0, 700, 540, 6);
        ctx.fillStyle = '#fff'; ctx.font = 'bold 54px -apple-system, sans-serif';
        ctx.fillText('Prova', 40, 180);
        ctx.font = '40px -apple-system, sans-serif';
        ctx.fillText(t.toFixed(1) + ' s', 40, 250);
        if (t < 2) requestAnimationFrame(desenharQuadro); else resolve();
      };
      desenharQuadro();
    });
    gravador.stop();
    await fim;
    const ext = mime.includes('mp4') ? 'mp4' : 'webm';
    videoProva = new File(partes, `video-prova-renderizador.${ext}`, { type: mime });
    relatorio.videoProva = { tipo: mime, bytes: videoProva.size };
    $('btn-share-video').disabled = false;
    registrar('video-prova', 'Vídeo de prova gerado para salvar em Fotos', true,
      `${ext.toUpperCase()} de ${(videoProva.size / 1024).toFixed(0)} KB. Toque em Salvar vídeo de prova em Fotos e confirme na folha do iOS.`);
  } catch (e) {
    registrar('video-prova', 'Vídeo de prova gerado para salvar em Fotos', false, String(e));
  }
}

async function compartilharVideo() {
  if (!videoProva) return;
  try {
    if (navigator.canShare && navigator.canShare({ files: [videoProva] })) {
      await navigator.share({ files: [videoProva], title: 'Vídeo de prova do Renderizador Editorial' });
      registrar('salvar-fotos', 'Salvar em Fotos pela folha do iOS', true, 'Folha de compartilhamento aberta com o vídeo de prova. Confirme Salvar Vídeo nela.');
    } else throw new Error('Compartilhamento de arquivo não aceito neste navegador.');
  } catch (e) {
    if (e && e.name === 'AbortError') registrar('salvar-fotos', 'Salvar em Fotos pela folha do iOS', false, 'Compartilhamento cancelado na folha do iOS.');
    else registrar('salvar-fotos', 'Salvar em Fotos pela folha do iOS', false, String(e));
  }
  desenhar();
}

async function compartilharRelatorio() {
  relatorio.geradoEm = new Date().toISOString();
  desenhar();
  const texto = JSON.stringify(relatorio, null, 2);
  const arquivo = new File([texto], 'relatorio-sondagem-renderizador.json', { type: 'application/json' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [arquivo] })) {
      await navigator.share({ files: [arquivo], title: 'Relatório de sondagem do Renderizador Editorial' });
      status('Relatório compartilhado.');
      return;
    }
    throw new Error('sem compartilhamento de arquivo');
  } catch (e) {
    if (e && e.name === 'AbortError') { status('Compartilhamento cancelado.'); return; }
    const url = URL.createObjectURL(arquivo);
    const a = document.createElement('a');
    a.href = url; a.download = arquivo.name; a.click();
    URL.revokeObjectURL(url);
    status('Relatório baixado.');
  }
}

$('btn-sondar').addEventListener('click', sondar);
$('btn-teste').addEventListener('click', () => testeCurto().catch((e) => { status('Teste interrompido: ' + e); $('btn-teste').disabled = false; }));
$('btn-share-video').addEventListener('click', compartilharVideo);
$('btn-relatorio').addEventListener('click', compartilharRelatorio);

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
    statusAtualizacao('Há uma versão nova. Ela será instalada e aplicada automaticamente quando esta renderização terminar. Versão atual: ' + VERSAO + '.');
    $('texto-atualizacao').textContent = 'Há uma versão nova do aplicativo. Ela entra depois que esta renderização terminar.';
    $('cartao-atualizacao').hidden = false;
    return true;
  }
  statusAtualizacao('Versão nova encontrada. Instalando e aplicando a atualização…');
  $('texto-atualizacao').textContent = 'Instalando e aplicando a versão nova…';
  $('cartao-atualizacao').hidden = false;
  trabalhadorEsperando.postMessage({ tipo: 'ativar-versao-nova' });
  return true;
}
function oferecerAtualizacao() {
  if (!trabalhadorEsperando) return;
  if (aplicarAtualizacaoAutomaticamente) { aplicarAtualizacao(); return; }
  statusAtualizacao(renderEmAndamento()
    ? 'Há uma versão nova. Ela entra depois que esta renderização terminar. Versão atual: ' + VERSAO + '.'
    : 'Há uma versão nova do aplicativo. Toque em Buscar atualização para instalar e aplicar. Versão atual: ' + VERSAO + '.');
  $('texto-atualizacao').textContent = renderEmAndamento()
    ? 'Há uma versão nova do aplicativo. Ela entra depois que esta renderização terminar.'
    : 'Há uma versão nova do aplicativo. Atualize antes de começar um trabalho.';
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
    statusAtualizacao('Este navegador não instala atualizações do aplicativo. Abra no Safari atualizado. Versão atual: ' + VERSAO + '.');
    return;
  }
  if (!navigator.onLine) {
    statusAtualizacao('Sem internet agora, não dá para buscar atualização. Conecte-se e toque de novo. Versão atual: ' + VERSAO + '.');
    return;
  }
  buscandoAtualizacao = true;
  aplicarAtualizacaoAutomaticamente = true;
  $('btn-buscar-atualizacao').disabled = true;
  statusAtualizacao('Buscando atualização no servidor… Versão atual: ' + VERSAO + '.');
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
      statusAtualizacao('Versão nova encontrada. Baixando e instalando… Versão atual: ' + VERSAO + '.');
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
      statusAtualizacao('Há uma versão nova (' + versaoServidor + ') no servidor, mas ela ainda não chegou a este aparelho. Toque em Buscar atualização de novo em alguns instantes. Versão atual: ' + VERSAO + '.');
    } else {
      statusAtualizacao('Você já está na versão mais recente: ' + VERSAO + '.');
    }
  } catch (e) {
    aplicarAtualizacaoAutomaticamente = false;
    statusAtualizacao('Não foi possível buscar atualização agora (' + (e.message || e) + '). Confira a internet e toque de novo. Versão atual: ' + VERSAO + '.');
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
      ? 'Pronto para usar sem internet: o aplicativo está guardado neste aparelho.'
      : 'Guardando o aplicativo neste aparelho para abrir sem internet…';
  }).catch((e) => { $('offline').textContent = 'Não foi possível guardar o aplicativo para uso sem internet (' + (e.message || e) + '). Abra uma vez com internet e tente de novo.'; });
} else {
  $('offline').textContent = 'Este navegador não guarda o aplicativo para uso sem internet. Abra no Safari atualizado.';
}
$('btn-buscar-atualizacao').addEventListener('click', buscarAtualizacao);
$('btn-atualizar').addEventListener('click', () => {
  aplicarAtualizacaoAutomaticamente = true;
  if (!aplicarAtualizacao()) buscarAtualizacao();
});
$('btn-atualizar-depois').addEventListener('click', () => { $('cartao-atualizacao').hidden = true; });
desenhar();

// Passo 1 e 2: pacote, conferência e prévia dos quadros declarados.
let pacoteAtual = null;
let renderizadorAtual = null;
let miniaturaUrl = null;
let filaDesenho = Promise.resolve();
const relatorioPrevia = {
  aplicativo: 'Renderizador Editorial', versao: VERSAO, geradoEm: null,
  pacote: null, conferencias: [], quadrosDesenhados: [],
};
function escaparHtml(texto) {
  return String(texto).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
function statusPacote(texto) { $('status-pacote').textContent = texto; }
// Uma etapa por tela, organizada pelo fluxo de trabalho: só o cartão da
// etapa atual fica à vista, com uma ação principal por tela.
function mostrarEtapa(etapa) {
  const cartoes = { 1: 'cartao-passo1', 2: 'cartao-pauta', 3: 'cartao-render', 4: 'cartao-pronto' };
  for (const [numero, id] of Object.entries(cartoes)) $(id).hidden = Number(numero) !== etapa;
}
function desenharConferencias() {
  $('conferencias').innerHTML = relatorioPrevia.conferencias.map((x) =>
    `<li><b class="${x.ok ? 'ok' : 'bad'}">${x.ok ? '✓ Aprovado:' : '✗ Reprovado:'} ${escaparHtml(x.titulo)}</b><span>${escaparHtml(x.detalhe)}</span></li>`).join('');
  $('detalhes-pacote').textContent = JSON.stringify(relatorioPrevia, null, 2);
  $('detalhes-pacote-caixa').hidden = false;
  const caixaConferencias = $('conferencias-pacote-caixa');
  if (caixaConferencias) {
    caixaConferencias.hidden = relatorioPrevia.conferencias.length === 0;
    if (relatorioPrevia.conferencias.some((x) => !x.ok)) caixaConferencias.open = true;
  }
}
function registrarConferencia(id, titulo, detalhe) {
  const item = { id, titulo, ok: true, detalhe };
  const i = relatorioPrevia.conferencias.findIndex((x) => x.id === id);
  if (i >= 0) relatorioPrevia.conferencias[i] = item;
  else relatorioPrevia.conferencias.push(item);
  desenharConferencias();
}
async function desenharQuadro(quadro, rotulo = '') {
  if (!renderizadorAtual || !pacoteAtual) return;
  const total = pacoteAtual.linha.duracao_quadros;
  const alvo = Math.min(total - 1, Math.max(0, Math.round(Number(quadro) || 0)));
  $('quadro-escolhido').value = alvo;
  $('quadro-controle').value = alvo;
  $('status-quadro').textContent = `Desenhando o quadro ${alvo.toLocaleString('pt-BR')} de ${total.toLocaleString('pt-BR')}…`;
  const inicio = performance.now();
  const ctx = $('previa').getContext('2d');
  const resultado = await renderizadorAtual.desenhar(ctx, alvo);
  const tempoMs = Math.round(performance.now() - inicio);
  const registro = { quadro: alvo, rotulo, tempoMs,
    camadas: resultado.camadas.map((c) => c.id) };
  const existente = relatorioPrevia.quadrosDesenhados.findIndex((q) => q.quadro === alvo);
  if (existente >= 0) relatorioPrevia.quadrosDesenhados[existente] = registro;
  else relatorioPrevia.quadrosDesenhados.push(registro);
  relatorioPrevia.quadrosDesenhados.sort((a, b) => a.quadro - b.quadro);
  $('status-quadro').textContent =
    `Quadro ${alvo.toLocaleString('pt-BR')} de ${total.toLocaleString('pt-BR')} desenhado em ${tempoMs} ms` +
    (rotulo ? ` · ${rotulo}.` : '.');
  desenharConferencias();
  return resultado;
}
function enfileirarDesenho(quadro, rotulo = '') {
  filaDesenho = filaDesenho.then(() => desenharQuadro(quadro, rotulo)).catch((erro) => {
    $('status-quadro').textContent = 'Não foi possível desenhar este quadro: ' + (erro.message || erro);
  });
  return filaDesenho;
}
async function carregarPacote(arquivo) {
  if (!arquivo) return;
  if (renderizadorAtual) renderizadorAtual.fechar();
  renderizadorAtual = null;
  pacoteAtual = null;
  relatorioPrevia.geradoEm = new Date().toISOString();
  relatorioPrevia.pacote = null;
  relatorioPrevia.conferencias = [];
  relatorioPrevia.quadrosDesenhados = [];
  mostrarEtapa(1);
  $('progresso-pacote').hidden = false;
  $('progresso-pacote').value = 0;
  statusPacote(`Lendo ${arquivo.name} em fluxo e conferindo o pacote…`);
  desenharConferencias();
  try {
    let ultimoProgresso = 0;
    pacoteAtual = await abrirPacote(arquivo, (progresso) => {
      if (progresso.etapa === 'conferencia') {
        registrarConferencia(progresso.id, progresso.titulo, progresso.detalhe);
      } else if (progresso.etapa === 'extracao') {
        const agora = performance.now();
        if (agora - ultimoProgresso >= 150 || progresso.fracao >= 1) {
          ultimoProgresso = agora;
          $('progresso-pacote').value = progresso.fracao;
          statusPacote(`Extraindo e conferindo ${progresso.arquivo} · ${Math.round(progresso.fracao * 100)}%`);
        }
      }
    });
    relatorioPrevia.pacote = {
      arquivo: arquivo.name, pacoteId: pacoteAtual.manifesto.pacote_id,
      portal: pacoteAtual.manifesto.producao.portal,
      manchete: pacoteAtual.manifesto.producao.manchete,
      duracaoQuadros: pacoteAtual.manifesto.duracao_quadros,
      duracaoSegundos: pacoteAtual.manifesto.duracao_segundos,
      hashPacote: pacoteAtual.manifesto.hash_pacote,
      bytesDescompactados: pacoteAtual.relatorio.bytesDescompactados,
    };
    statusPacote('Pacote aprovado na conferência. Preparando os decodificadores dos segmentos…');
    renderizadorAtual = await new Renderizador(pacoteAtual).preparar();
    registrarConferencia('decodificadores', 'Decodificadores dos segmentos',
      'Configurações H.264 dos segmentos e da vinheta aceitas por este aparelho.');

    if (miniaturaUrl) URL.revokeObjectURL(miniaturaUrl);
    miniaturaUrl = URL.createObjectURL(await pacoteAtual.arquivo('graficos/miniatura-abertura.jpg'));
    $('miniatura-pauta').src = miniaturaUrl;
    $('portal-pauta').textContent = pacoteAtual.manifesto.producao.portal;
    $('manchete-pauta').textContent = pacoteAtual.manifesto.producao.manchete;
    $('resumo-pauta').textContent =
      `${pacoteAtual.manifesto.duracao_segundos.toFixed(2).replace('.', ',')} s · ` +
      `${pacoteAtual.manifesto.duracao_quadros.toLocaleString('pt-BR')} quadros · 1080 × 1920 · 30 fps`;
    const manifesto = pacoteAtual.manifesto;
    const tamanhoEstimadoMb = manifesto.duracao_segundos * (11 + 0.128) / 8;
    $('especificacoes-pauta').innerHTML = [
      ['Duração', `${manifesto.duracao_segundos.toFixed(2).replace('.', ',')} segundos · ${manifesto.duracao_quadros.toLocaleString('pt-BR')} quadros`],
      ['Vídeo', '1080 × 1920 · 30 quadros por segundo · entre 10 e 12 Mbps'],
      ['Áudio', 'AAC dual-mono · 48 kHz · 128 kbps · mesmo som nos dois lados'],
      ['Tamanho estimado do vídeo', `cerca de ${tamanhoEstimadoMb.toFixed(0)} MB`],
      ['Aparelho', 'Pacote conferido e decodificadores aceitos neste aparelho'],
    ].map(([nome, valor]) => `<li><strong>${nome}:</strong> ${escaparHtml(valor)}</li>`).join('');
    const controle = $('quadro-controle');
    controle.max = pacoteAtual.linha.duracao_quadros - 1;
    $('quadro-escolhido').max = pacoteAtual.linha.duracao_quadros - 1;
    const caixaQuadros = $('quadros-declarados');
    caixaQuadros.innerHTML = '';
    for (const declarado of quadrosDeclarados(pacoteAtual.linha)) {
      const botao = document.createElement('button');
      botao.className = 'secondary';
      botao.textContent = `${declarado.rotulo} · quadro ${declarado.quadro.toLocaleString('pt-BR')}`;
      botao.addEventListener('click', () => enfileirarDesenho(declarado.quadro, declarado.rotulo));
      caixaQuadros.appendChild(botao);
    }
    registrarDiagnosticoEntrada('entrega-conferida', { resultado: 'pacote-aprovado' });
    // Título, matéria e legenda entram no histórico já na leitura do
    // pacote; a renderização completa o registro com data, horário e
    // especificações medidas. Falha do histórico nunca trava o fluxo.
    await registrarLeituraHistorico(arquivo).catch(() => {});
    mostrarEtapa(2);
    $('progresso-pacote').value = 1;
    statusPacote('Pacote pronto. Confira a pauta e toque em Começar renderização.');
    // O botão de renderizar aparece logo no cartão da pauta e a tela
    // rola até ele: a prévia dos quadros vem depois, sem esconder a ação.
    $('cartao-pauta').scrollIntoView({ behavior: comportamentoRolagem(), block: 'start' });
    $('btn-renderizar-topo').focus({ preventScroll: true });
    // A prévia do quadro de abertura nasce ao abrir a caixa da
    // prévia, não escondida atrás dela disputando decodificador com
    // a renderização que o editor pode começar em seguida.
  } catch (erro) {
    registrarDiagnosticoEntrada('entrega-conferida', {
      resultado: erro instanceof ErroPacote ? 'pacote-recusado' : 'falha-ao-abrir',
      excecao: erro && erro.name ? erro.name : 'Error' });
    $('progresso-pacote').hidden = true;
    if (erro instanceof ErroPacote) {
      for (const d of erro.defeitos) {
        relatorioPrevia.conferencias.push({ id: d.item, titulo: d.item, ok: false,
          detalhe: `Medido: ${JSON.stringify(d.medido)}. Vigente: ${JSON.stringify(d.vigente)}. Rota: ${d.rota}.` });
      }
      statusPacote('O pacote foi recusado na conferência. Veja o item nomeado abaixo.');
    } else {
      statusPacote('Não foi possível abrir o pacote: ' + (erro.message || erro));
    }
    desenharConferencias();
    $('status-pacote').scrollIntoView({ behavior: comportamentoRolagem(), block: 'center' });
  }
}
async function compartilharRelatorioPrevia() {
  relatorioPrevia.geradoEm = new Date().toISOString();
  desenharConferencias();
  const arquivo = new File([JSON.stringify(relatorioPrevia, null, 2)],
    'relatorio-previa-renderizador.json', { type: 'application/json' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [arquivo] })) {
      await navigator.share({ files: [arquivo], title: 'Relatório da prévia do Renderizador Editorial' });
      return;
    }
    throw new Error('sem compartilhamento de arquivo');
  } catch (erro) {
    if (erro && erro.name === 'AbortError') return;
    const url = URL.createObjectURL(arquivo);
    const a = document.createElement('a');
    a.href = url; a.download = arquivo.name; a.click();
    URL.revokeObjectURL(url);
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
      .map(([k, v]) => `${k}: ${v}`).join(' · ');
    return `<li><b>${escaparHtml(r.evento)}</b>${r.instalado ? 'aplicativo instalado' : 'navegador'}` +
      `${detalhes ? ' · ' + escaparHtml(detalhes) : ''}<br>${escaparHtml(r.em)}</li>`;
  }).join('') : '<li>Nenhuma tentativa registrada ainda neste aparelho.</li>';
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
    statusPacote('Nenhum arquivo escolhido. Nada se perdeu: toque de novo em Escolher o pacote ZIP e selecione o pacote em Recentes ou Downloads.');
    return;
  }
  const arquivo = lista.find((a) => /\.zip$/i.test(a.name)) || lista[0];
  if (!/\.zip$/i.test(arquivo.name)) {
    if (tentativa) memorizarFormaEntrada(tentativa.forma);
    statusPacote(`Arquivo inválido: “${arquivo.name}” não é o pacote ZIP da pauta. Nada foi alterado: toque de novo em Escolher o pacote ZIP e escolha o arquivo .zip recebido.`);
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
        if (alternativa) alternativa.open = true;
        const rota = $('rota-safari');
        if (rota && modoInstalado()) rota.hidden = false;
        statusPacote('A folha de arquivos voltou sem escolha em todas as formas de abertura. Nada se perdeu: use Outra forma de importar o pacote, logo abaixo — pelo link direto do ZIP ou abrindo no Safari. O diagnóstico da entrada, no menu, guarda o registro técnico desta falha.');
      } else {
        statusPacote('A folha de arquivos fechou sem escolha. Nada se perdeu: toque de novo em Escolher o pacote ZIP — o botão tenta outra forma de abrir os arquivos, automaticamente.');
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
    statusPacote('Não foi possível abrir a folha de arquivos agora. Nada se perdeu: toque de novo em Escolher o pacote ZIP — o botão tenta outra forma de abertura — ou use Outra forma de importar o pacote, logo abaixo.');
  }
});
// Rotas alternativas de entrada do pacote, para quando a folha de
// arquivos do iOS abre branca no aplicativo instalado: colar o ZIP
// copiado no Arquivos e arrastar o arquivo para a tela. As duas caem
// na mesma conferência do seletor.
function receberArquivoSolto(arquivo) {
  if (!arquivo) return false;
  if (!/\.zip$/i.test(arquivo.name)) {
    statusPacote(`Arquivo inválido: “${arquivo.name}” não é o pacote ZIP da pauta. Cole ou arraste o arquivo .zip recebido.`);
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
    statusPacote('Link inválido: informe o endereço direto do arquivo ZIP do pacote, começando com https://.');
    campo.focus();
    return;
  }
  if (url.protocol !== 'https:') {
    statusPacote('Link recusado: por segurança, a importação aceita somente endereço https:// direto do pacote ZIP.');
    campo.focus();
    return;
  }
  importandoPorLink = true;
  const botao = $('btn-importar-link');
  botao.disabled = true;
  registrarDiagnosticoEntrada('importacao-por-link', { etapa: 'inicio' });
  try {
    $('progresso-pacote').hidden = false;
    $('progresso-pacote').value = 0;
    statusPacote('Baixando o pacote pelo link neste aparelho…');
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
            $('progresso-pacote').value = recebidos / total;
            statusPacote(`Baixando o pacote pelo link neste aparelho · ${Math.round(recebidos / total * 100)}%`);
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
      $('progresso-pacote').hidden = true;
      statusPacote('O link não entregou um arquivo ZIP: ele pode apontar para uma página, e não para o pacote. Use o link direto do arquivo .zip ou abra o Renderizador no Safari e escolha o pacote por lá.');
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
    $('progresso-pacote').hidden = true;
    statusPacote('Não foi possível baixar o pacote por esse link neste aparelho. O servidor do link pode não autorizar a leitura direta pelo aplicativo. Nada se perdeu: confira o link direto do ZIP ou abra o Renderizador no Safari e escolha o pacote por lá.');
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
  try {
    if (navigator.canShare && navigator.canShare({ files: [arquivo] })) {
      await navigator.share({ files: [arquivo],
        title: 'Diagnóstico da entrada do Renderizador Editorial' });
      return;
    }
    throw new Error('sem compartilhamento de arquivo');
  } catch (erro) {
    if (erro && erro.name === 'AbortError') return;
    const url = URL.createObjectURL(arquivo);
    const a = document.createElement('a');
    a.href = url; a.download = arquivo.name; a.click();
    URL.revokeObjectURL(url);
  }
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
limparSaidasAnteriores().catch(() => {});
if (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true) {
  const rota = $('rota-safari');
  if (rota) rota.hidden = false;
}
$('caixa-previa')?.addEventListener('toggle', (evento) => {
  if (evento.target.open && pacoteAtual && renderizadorAtual &&
      !relatorioPrevia.quadrosDesenhados.length) {
    enfileirarDesenho(0, 'Abertura');
  }
});
$('btn-desenhar').addEventListener('click', () => enfileirarDesenho($('quadro-escolhido').value));
$('quadro-controle').addEventListener('change', (evento) => enfileirarDesenho(evento.target.value));
$('quadro-escolhido').addEventListener('change', (evento) => enfileirarDesenho(evento.target.value));
$('btn-relatorio-pacote').addEventListener('click', compartilharRelatorioPrevia);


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
    registrosHistorico = await operacaoHistorico('readonly', (loja) => loja.getAll()) || [];
  } catch (_) {
    // Sem o banco interno nesta sessão, o histórico vive na memória e
    // a exportação continua valendo como cópia nos Arquivos.
    registrosHistorico = registrosHistorico || [];
  }
  historicoCarregado = true;
  desenharHistorico();
  return registrosHistorico;
}
async function guardarRegistroHistorico(registro) {
  const i = registrosHistorico.findIndex((r) => r.id === registro.id);
  if (i >= 0) registrosHistorico[i] = registro; else registrosHistorico.push(registro);
  try { await operacaoHistorico('readwrite', (loja) => loja.put(registro)); }
  catch (_) { /* fica na memória desta sessão; exportar guarda a cópia */ }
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
  } catch (_) { /* fica na memória desta sessão; exportar guarda a cópia */ }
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
  return guardarRegistroHistorico(aplicarTentativaHistorico(registro, estado));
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
  const termo = ($('busca-historico') && $('busca-historico').value) || '';
  const visiveis = filtrarHistorico(registrosHistorico, termo);
  const pendentes = registrosHistorico.filter((r) => !r.exportadoEm).length;
  const bytes = new Blob([JSON.stringify(registrosHistorico)]).size;
  $('resumo-historico').textContent = registrosHistorico.length
    ? `${registrosHistorico.length} ${registrosHistorico.length === 1 ? 'pauta guardada' : 'pautas guardadas'}` +
      ` · cerca de ${Math.max(1, Math.round(bytes / 1024))} KB de textos neste aparelho` +
      (pendentes ? ` · ${pendentes} ainda sem exportação para os Arquivos.` : ' · tudo exportado para os Arquivos.')
    : 'Nenhuma pauta guardada ainda. Ao ler um pacote e renderizar, título, matéria e legenda entram aqui automaticamente.';
  lista.innerHTML = '';
  if (!visiveis.length) {
    const item = document.createElement('li');
    item.className = 'vazio';
    item.textContent = registrosHistorico.length
      ? 'Nada encontrado para essa busca no histórico.'
      : 'O histórico começa na primeira pauta lida.';
    lista.appendChild(item);
    return;
  }
  for (const registro of visiveis) {
    const item = document.createElement('li');
    const botao = document.createElement('button');
    botao.type = 'button';
    const render = registro.ultimaRenderizacao;
    botao.innerHTML = `<strong>${escaparHtml(registro.titulo || 'Pauta sem título')}</strong>` +
      `<span>${escaparHtml(registro.pauta.portal || '')} · lido em ${escaparHtml(formatarDataHora(registro.lidoEm))}` +
      (render ? ` · renderizado em ${escaparHtml(formatarDataHora(render.em))}` : ' · ainda sem renderização') +
      (registro.exportadoEm ? '' : ' · sem exportação') + '</span>';
    botao.addEventListener('click', () => abrirRegistroHistorico(registro.id));
    item.appendChild(botao);
    lista.appendChild(item);
  }
}
function abrirRegistroHistorico(id) {
  const registro = registrosHistorico.find((r) => r.id === id);
  if (!registro) return;
  registroHistoricoAberto = registro;
  const pauta = registro.pauta || {};
  const render = registro.ultimaRenderizacao;
  const dados = [
    ['Portal', pauta.portal || '—'],
    ['Lido em', formatarDataHora(registro.lidoEm)],
    ['Leituras do pacote', String(registro.leituras || 0)],
    ['Renderizações', String(registro.renderizacoes || 0)],
    ['Última renderização', render ? formatarDataHora(render.em) : 'ainda não renderizado'],
    ['Estado da renderização', render
      ? (render.estado === 'concluida' ? 'concluída e conferida' : 'concluída com defeito nomeado')
      : (registro.ultimaTentativa ? `última tentativa: ${registro.ultimaTentativa.estado} em ${formatarDataHora(registro.ultimaTentativa.em)}` : '—')],
    ['Duração da peça', pauta.duracaoSegundos != null
      ? `${Number(pauta.duracaoSegundos).toFixed(2).replace('.', ',')} s · ${Number(pauta.duracaoQuadros || 0).toLocaleString('pt-BR')} quadros` : '—'],
    ['Vídeo gerado', render && render.arquivoVideo
      ? `${render.arquivoVideo}${render.bytesVideo ? ` · ${(render.bytesVideo / 1048576).toFixed(1).replace('.', ',')} MB` : ''}` : '—'],
    ['Taxa de vídeo', render && render.video && render.video.taxaMbps != null
      ? `${Number(render.video.taxaMbps).toFixed(2).replace('.', ',')} Mbps · ${render.video.largura} × ${render.video.altura}` : '—'],
    ['Áudio', render && render.audio && render.audio.taxaKbps != null
      ? `AAC dual-mono · ${render.audio.amostragemHz} Hz · ${Number(render.audio.taxaKbps).toFixed(1).replace('.', ',')} kbps` : '—'],
    ['Tempo de renderização', render && render.tempoMs != null
      ? `${formatarTempo(render.tempoMs)}${render.quadrosPorSegundo ? ` · ${String(render.quadrosPorSegundo).replace('.', ',')} quadros/s` : ''}` : '—'],
    ['Pacote', pauta.arquivoPacote || pauta.pacoteId || '—'],
    ['Exportado para os Arquivos', registro.exportadoEm
      ? formatarDataHora(registro.exportadoEm) : 'ainda não'],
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
async function exportarHistorico() {
  if (!historicoCarregado) await carregarHistorico();
  if (!registrosHistorico.length) {
    statusHistorico('O histórico está vazio: leia um pacote e renderize para guardar os primeiros textos.');
    return;
  }
  const agora = new Date();
  const nome = `historico-renderizador-editorial-${agora.toISOString().slice(0, 10)}.zip`;
  const arquivo = new File([historicoParaZip(registrosHistorico, agora)], nome,
    { type: 'application/zip' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [arquivo] })) {
      await navigator.share({ files: [arquivo], title: 'Histórico do Renderizador Editorial' });
    } else {
      const url = URL.createObjectURL(arquivo);
      const a = document.createElement('a');
      a.href = url; a.download = nome; a.click();
      URL.revokeObjectURL(url);
    }
  } catch (erro) {
    if (erro && erro.name === 'AbortError') {
      statusHistorico('Exportação cancelada na folha do iPhone. O histórico continua guardado neste aparelho.');
      return;
    }
    statusHistorico('Não foi possível exportar agora: ' + (erro.message || erro));
    return;
  }
  const quando = agora.toISOString();
  await guardarRegistrosHistorico(registrosHistorico
    .filter((registro) => !registro.exportadoEm)
    .map((registro) => ({ ...registro, exportadoEm: quando })));
  statusHistorico('Histórico exportado em ZIP leve. Confira o arquivo na pasta escolhida nos Arquivos.');
}
async function importarHistorico(arquivo) {
  if (!arquivo) return;
  try {
    if (!historicoCarregado) await carregarHistorico();
    const importados = await lerHistoricoZip(arquivo);
    const antes = registrosHistorico.length;
    registrosHistorico = mesclarHistorico(registrosHistorico, importados);
    await guardarRegistrosHistorico(registrosHistorico);
    statusHistorico(`Histórico importado: ${importados.length} ` +
      `${importados.length === 1 ? 'registro lido' : 'registros lidos'}, ` +
      `${registrosHistorico.length - antes} novo(s) neste aparelho, sem duplicar os que já existiam.`);
  } catch (erro) {
    statusHistorico(erro instanceof ErroPacote
      ? 'Arquivo recusado: ' + erro.defeitos.map((d) =>
          `${d.item} — medido ${JSON.stringify(d.medido)}, vigente ${JSON.stringify(d.vigente)}. Rota: ${d.rota}.`).join(' ')
      : 'Não foi possível importar esse arquivo: ' + (erro.message || erro) +
        ' Escolha o ZIP gerado em Exportar histórico.');
  }
}
let temporizadorBuscaHistorico = null;
$('busca-historico')?.addEventListener('input', () => {
  clearTimeout(temporizadorBuscaHistorico);
  temporizadorBuscaHistorico = setTimeout(desenharHistorico, 120);
});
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
  $('titulo-historico').scrollIntoView({ behavior: comportamentoRolagem(), block: 'start' });
});
$('btn-historico-apagar')?.addEventListener('click', async () => {
  if (!registroHistoricoAberto) return;
  if (!confirm('Apagar este registro do histórico? Título, matéria e legenda guardados saem deste aparelho. O vídeo na galeria e o ZIP exportado ficam como estão.')) return;
  const id = registroHistoricoAberto.id;
  registrosHistorico = registrosHistorico.filter((r) => r.id !== id);
  try { await operacaoHistorico('readwrite', (loja) => loja.delete(id)); }
  catch (_) { /* já saiu da lista desta sessão */ }
  registroHistoricoAberto = null;
  $('detalhe-historico').hidden = true;
  desenharHistorico();
  statusHistorico('Registro apagado do histórico neste aparelho.');
});
// O histórico carrega sob demanda, ao abrir o menu ou ao registrar
// uma pauta: abrir o aplicativo não lê o banco nem monta a lista
// escondida na gaveta antes de o editor pedir.

// Passo 3 e 4: renderização completa, progresso, cancelamento,
// conferência do arquivo gerado e salvamento em Fotos.
let sinalRender = null;
let resultadoRender = null;
let urlVideoPronto = null;
function formatarTempo(ms) {
  if (ms == null) return 'estimando…';
  const segundos = Math.round(ms / 1000);
  if (segundos < 60) return `${segundos} s`;
  return `${Math.floor(segundos / 60)} min ${String(segundos % 60).padStart(2, '0')} s`;
}
function statusRender(texto) { $('status-render').textContent = texto; }
async function renderizar(opcoes = {}) {
  if (!pacoteAtual || !renderizadorAtual || sinalRender) return null;
  // Desenho de prévia em andamento termina antes: os dois usam os
  // mesmos decodificadores da composição.
  await filaDesenho.catch(() => {});
  if (!pacoteAtual || !renderizadorAtual || sinalRender) return null;
  sinalRender = { cancelado: false };
  resultadoRender = null;
  document.body.classList.add('renderizando');
  mostrarEtapa(3);
  $('btn-renderizar').hidden = true;
  $('btn-voltar-pauta').hidden = true;
  $('aviso-pronto').hidden = true;
  $('btn-renderizar').disabled = true;
  $('btn-renderizar-topo').disabled = true;
  $('btn-cancelar-render').hidden = false;
  $('progresso-render').hidden = false;
  $('percentual-render').hidden = false;
  $('progresso-render').value = 0;
  $('percentual-render').textContent = '0%';
  $('quadro-render').hidden = false;
  $('medidas-render').hidden = false;
  $('quadro-render').textContent = 'Preparando…';
  let travaTela = null;
  try {
    if (preferencias.telaAcesa && navigator.wakeLock) travaTela = await navigator.wakeLock.request('screen').catch(() => null);
    const etapas = { preparando: 'Preparando codificadores',
      renderizando: 'Desenhando e codificando', finalizando: 'Finalizando áudio e arquivo',
      conferindo: 'Conferindo o arquivo gerado', concluido: 'Concluído' };
    let ultimoStatus = 0;
    resultadoRender = await renderizarPacote(pacoteAtual, renderizadorAtual, {
      sinal: sinalRender,
      limiteQuadros: opcoes.limiteQuadros,
      aoQuadro: (canvas) => {
        // A prévia vive na tela da pauta, recolhida durante a
        // renderização: copiar o quadro inteiro 1080 × 1920 para um
        // canvas escondido só rouba tempo do codificador. A cópia
        // acontece somente com a prévia de fato visível na tela.
        if (!preferencias.previa) return;
        const previa = $('previa');
        if (!previa || previa.offsetParent === null) return;
        previa.getContext('2d').drawImage(canvas, 0, 0);
      },
      aoProgresso: (progresso) => {
        // A tela respira em ritmo de leitura, não de quadro: atualizar
        // barra, percentual e textos a cada poucos quadros força
        // repintura constante e disputa o aparelho com o codificador.
        const agora = performance.now();
        if (agora - ultimoStatus >= 250 || progresso.etapa === 'concluido') {
          $('progresso-render').value = progresso.fracao;
          $('percentual-render').textContent = `${Math.floor(progresso.fracao * 100)}%`;
          ultimoStatus = agora;
          $('quadro-render').textContent =
            `Quadro ${progresso.quadro.toLocaleString('pt-BR')} de ${progresso.totalQuadros.toLocaleString('pt-BR')}`;
          $('medida-etapa').textContent =
            etapas[progresso.etapa] || progresso.etapa;
          $('medida-decorrido').textContent = formatarTempo(progresso.decorridoMs);
          $('medida-restante').textContent = progresso.restanteMs != null
            ? `cerca de ${formatarTempo(progresso.restanteMs)}` : 'estimando…';
          $('medida-velocidade').textContent = progresso.decorridoMs > 0
            ? `${(progresso.quadro / (progresso.decorridoMs / 1000)).toFixed(1).replace('.', ',')} quadros/s` : '—';
          $('medida-tamanho').textContent =
            `${(progresso.bytesEscritos / 1048576).toFixed(1).replace('.', ',')} MB`;
          statusRender(
            `${etapas[progresso.etapa] || progresso.etapa} · quadro ` +
            `${progresso.quadro.toLocaleString('pt-BR')} de ${progresso.totalQuadros.toLocaleString('pt-BR')} · ` +
            `${formatarTempo(progresso.decorridoMs)} decorridos` +
            (progresso.restanteMs != null ? ` · cerca de ${formatarTempo(progresso.restanteMs)} restantes` : '') +
            ` · ${(progresso.bytesEscritos / 1048576).toFixed(1).replace('.', ',')} MB gravados.`);
        }
      },
    });
    const { arquivo, relatorio } = resultadoRender;
    if (urlVideoPronto) URL.revokeObjectURL(urlVideoPronto);
    urlVideoPronto = URL.createObjectURL(arquivo);
    $('video-pronto').src = urlVideoPronto;
    const esp = relatorio.especificacoes;
    $('resumo-pronto').textContent =
      `${relatorio.pacote.manchete} · ${esp.duracaoSegundos.toFixed(2).replace('.', ',')} s · ` +
      `${esp.video.largura} × ${esp.video.altura} · ${esp.video.quadros.toLocaleString('pt-BR')} quadros · ` +
      `${esp.video.taxaMbps.toFixed(2).replace('.', ',')} Mbps · AAC dual-mono ` +
      `${esp.audio.taxaKbps.toFixed(1).replace('.', ',')} kbps · ` +
      `${(arquivo.size / 1048576).toFixed(1).replace('.', ',')} MB · renderizado em ` +
      `${formatarTempo(relatorio.renderizacao.tempoMs)} ` +
      `(${String(relatorio.renderizacao.quadrosPorSegundo).replace('.', ',')} quadros/s).`;
    $('conferencias-pronto').innerHTML = relatorio.conferencias.map((x) =>
      `<li><b class="${x.ok ? 'ok' : 'bad'}">${x.ok ? '✓ Aprovado:' : '✗ Reprovado:'} ${escaparHtml(x.titulo)}</b><span>${escaparHtml(x.detalhe)}</span></li>`).join('');
    const defeitos = relatorio.defeitos || resultadoRender.defeitos || [];
    const caixaPronto = $('conferencias-pronto-caixa');
    if (caixaPronto) caixaPronto.open = defeitos.length > 0;
    if (defeitos.length) {
      $('aviso-pronto').textContent =
        'A conferência final nomeou defeito: ' +
        defeitos.map((d) => `${d.item} — medido ${JSON.stringify(d.medido)}, vigente ${JSON.stringify(d.vigente)}. Rota: ${d.rota}.`).join(' ') +
        ' O vídeo renderizado foi preservado: assista, salve em Fotos abaixo se quiser guardar esta cópia, baixe o relatório e decida renderizar de novo.';
      $('aviso-pronto').hidden = false;
    } else {
      $('aviso-pronto').textContent = '';
      $('aviso-pronto').hidden = true;
    }
    if ($('texto-materia')) $('texto-materia').value = pacoteAtual.textos?.materia || '';
    if ($('texto-legenda')) $('texto-legenda').value = pacoteAtual.textos?.legenda || '';
    if ($('status-copiar-materia')) $('status-copiar-materia').textContent = '';
    if ($('status-copiar-legenda')) $('status-copiar-legenda').textContent = '';
    await registrarRenderizacaoHistorico(relatorio, arquivo).catch(() => {});
    mostrarEtapa(4);
    $('passo4').focus({ preventScroll: true });
    statusRender(defeitos.length
      ? 'Renderização concluída com defeito nomeado na conferência. O vídeo foi preservado abaixo, com Salvar em Fotos e o relatório disponíveis.'
      : 'Renderização concluída e arquivo conferido. Salve o vídeo em Fotos abaixo.');
    $('cartao-pronto').scrollIntoView({ behavior: comportamentoRolagem(), block: 'start' });
    return resultadoRender;
  } catch (erro) {
    $('btn-renderizar').hidden = false;
    $('btn-voltar-pauta').hidden = false;
    if (erro instanceof ErroCancelamento || (erro && erro.cancelado)) {
      registrarTentativaHistorico('cancelada').catch(() => {});
      statusRender('Renderização cancelada. O arquivo parcial foi apagado; o pacote segue pronto para renderizar de novo.');
    } else if (erro instanceof ErroPacote) {
      registrarTentativaHistorico('interrompida-na-conferencia').catch(() => {});
      statusRender('A renderização parou na conferência: ' +
        erro.defeitos.map((d) => `${d.item} — medido ${JSON.stringify(d.medido)}, vigente ${JSON.stringify(d.vigente)}. Rota: ${d.rota}.`).join(' '));
    } else {
      registrarTentativaHistorico('falha').catch(() => {});
      statusRender('Não foi possível renderizar: ' + (erro.message || erro) +
        ' Você pode tentar de novo ou renderizar no servidor pela rota vigente.');
    }
    return null;
  } finally {
    document.body.classList.remove('renderizando');
    if (travaTela) travaTela.release().catch(() => {});
    sinalRender = null;
    oferecerAtualizacao();
    $('btn-renderizar').disabled = false;
    $('btn-renderizar-topo').disabled = false;
    $('btn-cancelar-render').hidden = true;
  }
}
async function salvarEmFotos() {
  if (!resultadoRender) return;
  const { arquivo, nomeArquivo } = resultadoRender;
  const paraCompartilhar = new File([arquivo], nomeArquivo, { type: 'video/mp4' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [paraCompartilhar] })) {
      await navigator.share({ files: [paraCompartilhar], title: resultadoRender.relatorio.pacote.manchete });
      $('status-salvar').textContent = 'Folha de compartilhamento concluída. Confira o vídeo em Fotos; ele continua aqui se precisar salvar de novo.';
      return;
    }
    throw new Error('sem compartilhamento de arquivo');
  } catch (erro) {
    if (erro && erro.name === 'AbortError') {
      $('status-salvar').textContent = 'Salvamento cancelado na folha do iPhone. O vídeo continua aqui: toque em Salvar em Fotos para tentar de novo, sem renderizar outra vez.';
      return;
    }
    const url = URL.createObjectURL(arquivo);
    const a = document.createElement('a');
    a.href = url; a.download = nomeArquivo; a.click();
    $('status-salvar').textContent = 'Download iniciado para o aplicativo Arquivos.';
    URL.revokeObjectURL(url);
  }
}
async function compartilharRelatorioRender() {
  if (!resultadoRender) return;
  const arquivo = new File([JSON.stringify(resultadoRender.relatorio, null, 2)],
    'relatorio-renderizacao.json', { type: 'application/json' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [arquivo] })) {
      await navigator.share({ files: [arquivo], title: 'Relatório da renderização' });
      return;
    }
    throw new Error('sem compartilhamento de arquivo');
  } catch (erro) {
    if (erro && erro.name === 'AbortError') return;
    const url = URL.createObjectURL(arquivo);
    const a = document.createElement('a');
    a.href = url; a.download = arquivo.name; a.click();
    URL.revokeObjectURL(url);
  }
}
$('btn-renderizar').addEventListener('click', () => renderizar());
$('btn-renderizar-topo').addEventListener('click', () => renderizar());
$('btn-cancelar-render').addEventListener('click', () => {
  if (sinalRender && confirm('Cancelar a renderização? O arquivo parcial será apagado.')) {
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
      $(idStatus).textContent = `Não foi possível copiar automaticamente. Toque no texto da ${nome}, selecione tudo e copie.`;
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
$('btn-relatorio-render').addEventListener('click', compartilharRelatorioRender);

// Superfície de conferência automatizada do núcleo, sem efeito na
// interface do editor.
window.__renderizador = {
  versao: VERSAO,
  carregarPacote,
  desenharQuadro: (quadro) => enfileirarDesenho(quadro),
  renderizar,
  resultadoRender: () => resultadoRender && resultadoRender.relatorio,
  historico: () => registrosHistorico,
  carregarHistorico,
  estado: () => ({ pacote: relatorioPrevia.pacote,
    conferencias: relatorioPrevia.conferencias,
    quadrosDesenhados: relatorioPrevia.quadrosDesenhados }),
};


// Interface completa: navegação entre passos, preferências mínimas,
// espaço e limpeza dos temporários.
const preferencias = { previa: true, telaAcesa: true };
try {
  const salvas = JSON.parse(localStorage.getItem('renderizador-preferencias') || '{}');
  if (typeof salvas.previa === 'boolean') preferencias.previa = salvas.previa;
  if (typeof salvas.telaAcesa === 'boolean') preferencias.telaAcesa = salvas.telaAcesa;
} catch (_) { /* preferências padrão */ }
$('config-previa').checked = preferencias.previa;
$('config-tela-acesa').checked = preferencias.telaAcesa;
function guardarPreferencias() {
  try { localStorage.setItem('renderizador-preferencias', JSON.stringify(preferencias)); } catch (_) {}
}
$('config-previa').addEventListener('change', (e) => { preferencias.previa = e.target.checked; guardarPreferencias(); });
$('config-tela-acesa').addEventListener('change', (e) => { preferencias.telaAcesa = e.target.checked; guardarPreferencias(); });
$('versao-app').textContent = VERSAO;
$('versao-configuracoes').textContent = VERSAO;
function irParaPasso(idCartao, idTitulo) {
  $(idCartao).scrollIntoView({ behavior: comportamentoRolagem(), block: 'start' });
  $(idTitulo).focus({ preventScroll: true });
}
$('btn-comecar').addEventListener('click', () => irParaPasso('cartao-passo1', 'passo1'));
$('btn-ajuda-inicio').addEventListener('click', () => irParaPasso('cartao-ajuda', 'titulo-ajuda'));
$('btn-trocar-pacote').addEventListener('click', () => { mostrarEtapa(1); irParaPasso('cartao-passo1', 'passo1'); });
$('btn-outro-pacote').addEventListener('click', () => { mostrarEtapa(1); irParaPasso('cartao-passo1', 'passo1'); });
$('btn-voltar-pauta')?.addEventListener('click', () => { mostrarEtapa(2); irParaPasso('cartao-pauta', 'passo2'); });
$('btn-compartilhar-video').addEventListener('click', salvarEmFotos);
async function atualizarEspacoTemporarios() {
  try {
    if (!navigator.storage || !navigator.storage.estimate) throw new Error('sem estimativa');
    const e = await navigator.storage.estimate();
    const usoMb = ((e.usage || 0) / 1048576).toFixed(1).replace('.', ',');
    const cotaGb = e.quota ? (e.quota / 1073741824).toFixed(1).replace('.', ',') : null;
    $('espaco-temporarios').textContent =
      `Espaço usado pelo aplicativo neste aparelho: cerca de ${usoMb} MB` +
      (cotaGb ? `, de uma cota estimada de ${cotaGb} GB.` : '.');
  } catch (_) {
    $('espaco-temporarios').textContent = 'Espaço dos temporários: estimativa indisponível neste navegador.';
  }
}
atualizarEspacoTemporarios();
$('btn-limpar-temporarios').addEventListener('click', async () => {
  if (sinalRender) {
    $('status-limpeza').textContent = 'A renderização está em andamento. Limpe os temporários quando ela terminar.';
    return;
  }
  if (!confirm('Limpar os arquivos temporários? O pacote extraído e o vídeo guardado no aplicativo serão apagados. O ZIP original e o vídeo salvo em Fotos ficam como estão.')) return;
  try {
    const r = await limparTemporarios();
    if (renderizadorAtual) renderizadorAtual.fechar();
    renderizadorAtual = null; pacoteAtual = null; resultadoRender = null;
    mostrarEtapa(1);
    const liberado = (r.usoAntesBytes != null && r.usoDepoisBytes != null)
      ? Math.max(0, (r.usoAntesBytes - r.usoDepoisBytes) / 1048576) : null;
    $('status-limpeza').textContent = 'Temporários limpos' +
      (liberado != null ? `: cerca de ${liberado.toFixed(1).replace('.', ',')} MB liberados.` : '.') +
      ' Adicione um pacote no passo 1 para renderizar.';
    statusPacote('Pronto para receber o pacote.');
    atualizarEspacoTemporarios();
  } catch (erro) {
    $('status-limpeza').textContent = 'Não foi possível limpar os temporários: ' + (erro.message || erro);
  }
});

// Abertura concluída: a vigia da página recolhe o cartão de recuperação.
window.__renderizadorPronto = true;
if ($('cartao-recuperacao')) $('cartao-recuperacao').hidden = true;

// Trilha de etapas (somente apresentação): reflete o estado real dos
// cartões e leva ao cartão da etapa tocada, sem tocar no fluxo.
(function trilhaDeEtapas() {
  const botoes = [...document.querySelectorAll('.trilha button[data-etapa]')];
  if (!botoes.length) return;
  const cartoes = { 1: 'cartao-passo1', 2: 'cartao-pauta', 3: 'cartao-render', 4: 'cartao-pronto' };
  function etapaAtual() {
    if (!$('cartao-pronto').hidden) return 4;
    if (!$('cartao-render').hidden) return 3;
    if (!$('cartao-pauta').hidden) return 2;
    return 1;
  }
  function etapaAlcancada(etapa) {
    if (etapa === 1) return true;
    if (etapa === 2) return !!pacoteAtual;
    if (etapa === 3) return !!pacoteAtual && (!$('progresso-render').hidden || !!resultadoRender);
    return !!resultadoRender;
  }
  function sincronizar() {
    const atual = etapaAtual();
    for (const botao of botoes) {
      const etapa = Number(botao.dataset.etapa);
      botao.classList.toggle('feita', etapa < atual);
      if (etapa === atual) botao.setAttribute('aria-current', 'step');
      else botao.removeAttribute('aria-current');
      botao.querySelector('.num').textContent = etapa < atual ? '✓' : String(etapa);
    }
  }
  for (const botao of botoes) {
    botao.addEventListener('click', () => {
      const etapa = Number(botao.dataset.etapa);
      if (!etapaAlcancada(etapa) || sinalRender) return;
      mostrarEtapa(etapa);
      $(cartoes[etapa]).scrollIntoView({ behavior: comportamentoRolagem(), block: 'start' });
      sincronizar();
    });
  }
  const observador = new MutationObserver(sincronizar);
  for (const id of ['cartao-passo1', 'cartao-pauta', 'cartao-render', 'cartao-pronto', 'progresso-render']) {
    observador.observe($(id), { attributes: true, attributeFilter: ['hidden'] });
  }
  sincronizar();
})();

// Menu (somente apresentação): ajuda, configurações, diagnóstico, estado
// e atualização recolhidos na gaveta; a tela principal fica só com o
// fluxo diário das quatro etapas, sem tocar no motor.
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
  // "Adicionar pacote" dentro do menu fecha a gaveta e cai no passo 1.
  $('btn-comecar')?.addEventListener('click', () => fecharMenu(false), true);
})();
