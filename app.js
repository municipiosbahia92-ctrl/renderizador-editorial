'use strict';
const VERSAO = '0.1.0';
const relatorio = {
  aplicativo: 'Renderizador Editorial', versao: VERSAO,
  geradoEm: null, aparelho: {}, itens: [], testeCurto: null,
};
let melhorVideo = null;
let videoProva = null;

const $ = (id) => document.getElementById(id);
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
    `<li><b class="${x.ok ? 'ok' : 'bad'}">${x.ok ? '✓' : '✗'} ${x.titulo}</b><span>${x.detalhe}</span></li>`).join('');
  $('detalhes').textContent = JSON.stringify(relatorio, null, 2);
}
async function sondarVideo() {
  if (!('VideoEncoder' in window)) { registrar('video-encoder', 'Codificação de vídeo H.264', false, 'VideoEncoder não está disponível neste navegador.'); return; }
  const codecs = ['avc1.640034', 'avc1.640033', 'avc1.640032', 'avc1.4d4034', 'avc1.420034'];
  const tentativas = [];
  for (const codec of codecs) {
    for (const bitrateMode of ['constant', 'variable']) {
      for (const hardwareAcceleration of ['prefer-hardware', 'no-preference']) {
        const config = { codec, width: 1080, height: 1920, bitrate: 12_000_000, framerate: 30, bitrateMode, hardwareAcceleration, latencyMode: 'quality', avc: { format: 'avc' } };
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
  registrar('video-encoder', 'Codificação de vídeo H.264 1080×1920, 30 fps, 12 Mbps', !!melhorVideo,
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
  const config = { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 };
  try {
    const r = await AudioEncoder.isConfigSupported(config);
    registrar('audio-encoder', 'Codificação de áudio AAC dual-mono, 48 kHz, 128 kbps', !!r.supported,
      r.supported ? 'Configuração aceita: AAC, 2 canais, 48 kHz, 128 kbps.' : 'Configuração AAC da peça não aceita.');
  } catch (e) { registrar('audio-encoder', 'Codificação de áudio AAC dual-mono', false, String(e)); }
}
async function sondarArmazenamento() {
  try {
    if (!navigator.storage || !navigator.storage.getDirectory) throw new Error('Armazenamento privado do navegador indisponível.');
    const raiz = await navigator.storage.getDirectory();
    const nome = 'sondagem-renderizador.bin';
    const handle = await raiz.getFileHandle(nome, { create: true });
    const escrita = await handle.createWritable();
    const bloco = new Uint8Array(1024 * 1024).fill(7);
    for (let i = 0; i < 8; i++) await escrita.write(bloco);
    await escrita.close();
    const arquivo = await handle.getFile();
    const ok = arquivo.size === 8 * 1024 * 1024;
    await raiz.removeEntry(nome);
    let espaco = '';
    if (navigator.storage.estimate) {
      const e = await navigator.storage.estimate();
      relatorio.aparelho.armazenamento = e;
      if (e.quota) espaco = ` Cota estimada do navegador: ${(e.quota / 1073741824).toFixed(1)} GB.`;
    }
    registrar('opfs', 'Escrita em fluxo no armazenamento do navegador', ok,
      ok ? `8 MB gravados, lidos de volta e apagados.${espaco}` : `Tamanho lido divergente: ${arquivo.size} bytes.`);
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
    audioEncoder.configure({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 });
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

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then(async () => {
    const pronto = await navigator.serviceWorker.ready;
    $('offline').textContent = pronto.active
      ? 'Estado offline: pronto para abrir sem internet depois deste carregamento.'
      : 'Estado offline: guardando o aplicativo neste aparelho…';
  }).catch((e) => { $('offline').textContent = 'Estado offline: não foi possível guardar o aplicativo (' + e + ').'; });
} else {
  $('offline').textContent = 'Estado offline: trabalhador de serviço indisponível neste navegador.';
}
desenhar();
