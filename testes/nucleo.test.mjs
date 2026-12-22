import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MontadorMp4, Sha256, analisarCabecalhoWav, analisarEntradasCentrais,
  analisarMoovCompleto, caminhoSeguro, conferirArquivoGerado,
  configuracoesAudioCandidatas, configuracoesVideoCandidatas, hashPacote,
  movimentoCamada, opacidadeCamada, quadrosDeclarados, retanguloCover,
  TEXTOS_PACOTE, sha256Texto, validarLinhaDoTempo, validarManifesto,
} from '../nucleo.js';

test('SHA-256 incremental confere com o valor conhecido', () => {
  assert.equal(sha256Texto('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const resumo = new Sha256();
  const dados = new TextEncoder().encode('a'.repeat(100000));
  for (let i = 0; i < dados.length; i += 777) resumo.atualizar(dados.subarray(i, i + 777));
  assert.equal(resumo.hex(), sha256Texto('a'.repeat(100000)));
});

test('caminhos do pacote são internos e seguros', () => {
  assert.equal(caminhoSeguro('midia/segmento-001.mp4'), true);
  assert.equal(caminhoSeguro('../fora.zip'), false);
  assert.equal(caminhoSeguro('/absoluto'), false);
  assert.equal(caminhoSeguro('midia//segmento.mp4'), false);
});

test('hash do pacote ordena caminhos por código', () => {
  const arquivos = [
    { caminho: 'midia/vinheta.mp4', sha256: 'b'.repeat(64) },
    { caminho: 'LEIA-ME.txt', sha256: 'a'.repeat(64) },
  ];
  assert.equal(hashPacote(arquivos), sha256Texto(
    `LEIA-ME.txt:${'a'.repeat(64)}\nmidia/vinheta.mp4:${'b'.repeat(64)}`));
});

test('estado da camada interpola movimento e opacidade', () => {
  const camada = {
    inicio_quadro: 0, fim_quadro: 100,
    opacidade: [{ inicio_quadro: 0, fim_quadro: 100, valor_inicio: 0, valor_fim: 0.3 }],
    movimento: { escala_inicio: 1, escala_fim: 1.07,
      deslocamento_x_inicio: -28, deslocamento_x_fim: 28,
      deslocamento_y_inicio: 0, deslocamento_y_fim: 0, curva: 'sine-in-out' },
  };
  assert.equal(opacidadeCamada(camada, 0), 0);
  assert.ok(Math.abs(opacidadeCamada(camada, 50) - 0.15) < 1e-12);
  assert.ok(Math.abs(movimentoCamada(camada, 50).escala - 1.035) < 1e-12);
  assert.deepEqual(retanguloCover(720, 934, { x: 0, y: 0, largura: 1080, altura: 1401 }),
    { x: 0, y: 0, largura: 1080, altura: 1401 });
});

test('validação nomeia defeito de manifesto e de cobertura', () => {
  assert.ok(validarManifesto({}).length > 0);
  const linha = {
    versao_formato: '1.0', quadros_por_segundo: 30, largura: 1080, altura: 1920,
    instante_quadro: 'inicio', duracao_quadros: 60, fim_narracao_quadro: 60,
    fundo: '#06132b',
    audio: { arquivo: 'audio/audio-master.wav', amostras: 96000, amostragem_hz: 48000, canais: 2 },
    camadas: [{ id: 'segmento-001', tipo: 'segmento-video', arquivo: 'midia/segmento-001.mp4',
      inicio_quadro: 10, fim_quadro: 60, fonte_quadro_inicial: 0,
      destino: { x: 0, y: 0, largura: 1080, altura: 1401 }, ordem: 1 }],
  };
  const defeitos = validarLinhaDoTempo(linha);
  assert.ok(defeitos.some((d) => d.item === 'cobertura da área superior'));
  assert.deepEqual(quadrosDeclarados(linha).map((q) => q.quadro), [0, 30, 59]);
});

test('diretório central do ZIP é lido sem o arquivo inteiro', () => {
  const nome = new TextEncoder().encode('manifesto.json');
  const bytes = new Uint8Array(46 + nome.length);
  const vista = new DataView(bytes.buffer);
  vista.setUint32(0, 0x02014b50, true);
  vista.setUint16(10, 8, true);
  vista.setUint32(20, 10, true);
  vista.setUint32(24, 20, true);
  vista.setUint16(28, nome.length, true);
  vista.setUint32(42, 123, true);
  bytes.set(nome, 46);
  const [entrada] = analisarEntradasCentrais(bytes, 1);
  assert.equal(entrada.caminho, 'manifesto.json');
  assert.equal(entrada.metodo, 8);
  assert.equal(entrada.deslocLocal, 123);
});

test('cabeçalho WAV declara canais, amostragem e amostras', () => {
  const bytes = new Uint8Array(44);
  const vista = new DataView(bytes.buffer);
  const texto = (pos, valor) => bytes.set(new TextEncoder().encode(valor), pos);
  texto(0, 'RIFF'); texto(8, 'WAVE'); texto(12, 'fmt '); texto(36, 'data');
  vista.setUint32(16, 16, true);
  vista.setUint16(20, 1, true);
  vista.setUint16(22, 2, true);
  vista.setUint32(24, 48000, true);
  vista.setUint16(34, 16, true);
  vista.setUint32(40, 192000, true);
  const wav = analisarCabecalhoWav(bytes);
  assert.equal(wav.canais, 2);
  assert.equal(wav.amostras, 48000);
});

async function montarMp4Sintetico({ quadros = 90, ordemApresentacao = null } = {}) {
  const partes = [];
  let tamanho = 0;
  const montador = new MontadorMp4(async (posicao, bytes) => {
    partes.push([posicao, bytes]);
    tamanho = Math.max(tamanho, posicao + bytes.length);
  });
  await montador.iniciar();
  montador.video.avcC = new Uint8Array([1, 0x64, 0, 0x34, 0xff, 0xe1, 0, 0, 1, 0, 0]);
  montador.audio.primingAmostras = 1024;
  const ordem = ordemApresentacao || Array.from({ length: quadros }, (_, i) => i);
  for (const quadro of ordem) {
    montador.adicionarVideo(new Uint8Array(50000), quadro, quadro % 60 === 0);
  }
  const amostrasAac = Math.ceil(quadros * 1600 / 1024) + 1;
  for (let i = 0; i < amostrasAac; i++) {
    montador.adicionarAudio(new Uint8Array(341), 1024);
  }
  const montagem = await montador.finalizar(quadros);
  const arquivoBytes = new Uint8Array(tamanho);
  for (const [posicao, bytes] of partes) arquivoBytes.set(bytes, posicao);
  return { bytes: arquivoBytes, montagem };
}

test('montador em fluxo gera MP4 lido de volta com as especificações', async () => {
  const { bytes, montagem } = await montarMp4Sintetico();
  assert.equal(montagem.bytesArquivo, bytes.length);
  const analise = analisarMoovCompleto(bytes.subarray(bytes.length - montagem.bytesMoov));
  assert.equal(analise.video.formato, 'avc1');
  assert.equal(analise.video.largura, 1080);
  assert.equal(analise.video.altura, 1920);
  assert.equal(analise.video.totalAmostras, 90);
  assert.deepEqual(analise.video.quadrosApresentacao,
    Array.from({ length: 90 }, (_, i) => i));
  assert.equal(analise.audio.formato, 'mp4a');
  assert.equal(analise.audio.canais, 2);
  assert.equal(analise.audio.amostragemHz, 48000);
  assert.equal(analise.audio.edicao.mediaTime, 1024);
  const conferencia = await conferirArquivoGerado(
    new Blob([bytes], { type: 'video/mp4' }), { duracaoQuadros: 90 });
  assert.deepEqual(conferencia.defeitos, []);
  assert.ok(conferencia.especificacoes.video.taxaMbps > 11.9);
  assert.ok(conferencia.especificacoes.audio.taxaKbps > 110);
});

test('ordem de decodificação com quadros B preserva a apresentação', async () => {
  const ordem = [0, 3, 1, 2, 6, 4, 5, 9, 7, 8];
  const { bytes, montagem } = await montarMp4Sintetico(
    { quadros: 10, ordemApresentacao: ordem });
  const analise = analisarMoovCompleto(bytes.subarray(bytes.length - montagem.bytesMoov));
  assert.deepEqual(analise.video.quadrosApresentacao, ordem);
});

test('configurações candidatas declaram a calibragem vigente', () => {
  const video = configuracoesVideoCandidatas()[0];
  assert.equal(video.width, 1080);
  assert.equal(video.height, 1920);
  assert.equal(video.bitrate, 11000000);
  assert.equal(video.framerate, 30);
  assert.equal(video.avc.format, 'avc');
  assert.equal(video.colorSpace.fullRange, false);
  const audio = configuracoesAudioCandidatas()[0];
  assert.deepEqual(audio, { codec: 'mp4a.40.2', sampleRate: 48000,
    numberOfChannels: 2, bitrate: 128000, bitrateMode: 'constant' });
});

import { calibrarConfiguracaoAudio, escolherTentativaCalibracaoAudio,
  proximaTaxaAudioSolicitada, selecionarTrechosCalibracaoAudio } from '../nucleo.js';

test('calibração corrige a taxa solicitada na proporção do medido', () => {
  // O caso do aparelho: 128 kbps solicitados entregaram 79,0 kbps.
  assert.equal(proximaTaxaAudioSolicitada(128000, 79.0), 207000);
  assert.equal(proximaTaxaAudioSolicitada(128000, 180), 91000);
  assert.equal(proximaTaxaAudioSolicitada(320000, 79.0), 320000);
  const escolhida = escolherTentativaCalibracaoAudio([
    { taxaMedidaKbps: 79.0 }, { taxaMedidaKbps: 131.5 }, { taxaMedidaKbps: 160 }]);
  assert.equal(escolhida.taxaMedidaKbps, 131.5);
  const trechos = selecionarTrechosCalibracaoAudio(48000 * 100);
  assert.equal(trechos.length, 4);
  assert.ok(trechos.every((t) => t.quantidade === 96000));
  assert.deepEqual(selecionarTrechosCalibracaoAudio(48000),
    [{ inicioAmostras: 0, quantidade: 48000 }]);
});

test('calibração mede trechos reais e entra na faixa vigente', async () => {
  // Codificador simulado com o comportamento do Safari no caso
  // medido: entrega cerca de 62% da taxa solicitada.
  class CodificadorSimulado {
    constructor({ output }) { this.output = output; this.encodeQueueSize = 0; }
    configure(config) { this.config = config; }
    encode(dados) { this.amostras = (this.amostras || 0) + dados.numberOfFrames; }
    async flush() {
      const bytes = Math.round(this.config.bitrate * 0.617 *
        (this.amostras / 48000) / 8);
      this.output({ byteLength: bytes });
    }
    close() {}
  }
  const trecho = new Uint8Array(48000 * 4); // 1 s de s16 dual-mono
  const resultado = await calibrarConfiguracaoAudio({
    configInicial: configuracoesAudioCandidatas()[0],
    trechos: [trecho, trecho],
    ClasseAudioEncoder: CodificadorSimulado,
    criarAudioData: (opcoes) => ({ ...opcoes, close() {} }),
    sondarConfig: async (taxa) => configuracoesAudioCandidatas(taxa)[0],
  });
  assert.equal(resultado.tentativas.length, 2);
  assert.ok(resultado.tentativas[0].taxaMedidaKbps < 110);
  assert.equal(resultado.tentativas[1].taxaSolicitadaBps, 207000);
  assert.equal(resultado.tentativas[1].bitrateMode, 'constant');
  assert.equal(resultado.dentroDaFaixa, true);
  assert.ok(resultado.taxaMedidaKbps >= 110 && resultado.taxaMedidaKbps <= 145);
  assert.equal(resultado.config.bitrate, 207000);
  assert.equal(resultado.config.bitrateMode, 'constant');
});

import { ArquivoMemoria, DiretorioMemoria, comNovasTentativas,
  erroTransitorioArmazenamento, sondarArmazenamento } from '../nucleo.js';

test('rota em memória escreve posicionado, trunca e aborta sem commitar', async () => {
  const raiz = new DiretorioMemoria('');
  const pasta = await raiz.getDirectoryHandle('saida', { create: true });
  const handle = await pasta.getFileHandle('video.mp4', { create: true });
  const escrita = await handle.createWritable();
  await escrita.write({ type: 'write', position: 4, data: new Uint8Array([9, 9]) });
  await escrita.write({ type: 'write', position: 0, data: new Uint8Array([1, 2, 3, 4]) });
  await escrita.write({ type: 'write', position: 4, data: new Uint8Array([8]) });
  await escrita.close();
  assert.deepEqual([...new Uint8Array(await (await handle.getFile()).arrayBuffer())],
    [1, 2, 3, 4, 8, 9]);
  const abortada = await handle.createWritable();
  await abortada.write(new Uint8Array([0]));
  await abortada.abort();
  assert.equal((await handle.getFile()).size, 6);
  await raiz.removeEntry('saida', { recursive: true });
  await assert.rejects(() => raiz.getDirectoryHandle('saida'),
    (e) => e.name === 'NotFoundError');
  const solto = new ArquivoMemoria('x.bin');
  const w = await solto.createWritable();
  await w.write(new Uint8Array([1, 2, 3]));
  await w.truncate(2);
  await w.close();
  assert.equal((await solto.getFile()).size, 2);
});

test('erro transitório do armazenamento ganha nova tentativa', async () => {
  let tentativas = 0;
  const valor = await comNovasTentativas(async () => {
    tentativas++;
    if (tentativas < 3) {
      const erro = new Error('The operation failed for an unknown transient reason (e.g. out of memory).');
      erro.name = 'UnknownError';
      throw erro;
    }
    return 'ok';
  });
  assert.equal(valor, 'ok');
  assert.equal(tentativas, 3);
  assert.equal(erroTransitorioArmazenamento({ name: 'UnknownError' }), true);
  assert.equal(erroTransitorioArmazenamento({ name: 'NotFoundError' }), false);
  let semRetry = 0;
  await assert.rejects(() => comNovasTentativas(async () => {
    semRetry++;
    const erro = new Error('ausente'); erro.name = 'NotFoundError'; throw erro;
  }));
  assert.equal(semRetry, 1);
});

test('sondagem de armazenamento aprova na rota disponível', async () => {
  const r = await sondarArmazenamento();
  assert.equal(r.ok, true);
  assert.equal(r.bytes, 1024 * 1024);
  assert.ok(['armazenamento-privado', 'memoria'].includes(r.modo));
});

import { renderizarPacote } from '../nucleo.js';

test('defeito na conferência final preserva e devolve o arquivo', async () => {
  let instanciasAudio = 0;
  class VideoEncoderSimulado {
    static async isConfigSupported(config) { return { supported: true, config }; }
    constructor({ output }) { this.output = output; this.encodeQueueSize = 0; }
    configure() {}
    encode(quadro, { keyFrame }) {
      const dados = new Uint8Array(50000);
      this.output({ byteLength: dados.length, timestamp: quadro.timestamp,
        type: keyFrame ? 'key' : 'delta', copyTo: (destino) => destino.set(dados) },
      { decoderConfig: { description: new Uint8Array(
        [1, 0x64, 0, 0x34, 0xff, 0xe1, 0, 0, 1, 0, 0]) } });
    }
    async flush() {}
    close() {}
  }
  class AudioEncoderSimulado {
    static async isConfigSupported(config) { return { supported: true, config }; }
    constructor({ output }) {
      this.output = output; this.encodeQueueSize = 0;
      this.instancia = ++instanciasAudio; this.amostras = 0;
    }
    configure(config) { this.config = config; }
    encode(dados) { this.amostras += dados.numberOfFrames; }
    async flush() {
      // Calibração (2ª instância) na faixa; renderização (1ª, criada antes) entrega
      // taxa baixa, como no aparelho, para a conferência reprovar.
      const bytes = this.instancia === 2
        ? Math.round(this.amostras / 48000 * 16000) : 1000;
      const dados = new Uint8Array(bytes);
      this.output({ byteLength: bytes, timestamp: 0, duration: 1000000,
        copyTo: (destino) => destino.set(dados) },
      { decoderConfig: { description: new Uint8Array([0x11, 0x90]) } });
    }
    close() {}
  }
  const anteriores = {};
  for (const nome of ['VideoEncoder', 'AudioEncoder', 'AudioData',
    'VideoFrame', 'OffscreenCanvas']) anteriores[nome] = globalThis[nome];
  globalThis.VideoEncoder = VideoEncoderSimulado;
  globalThis.AudioEncoder = AudioEncoderSimulado;
  globalThis.AudioData = class { constructor(opcoes) { Object.assign(this, opcoes); } close() {} };
  globalThis.VideoFrame = class { constructor(_canvas, opcoes) { Object.assign(this, opcoes); } close() {} };
  globalThis.OffscreenCanvas = class {
    constructor(largura, altura) { this.width = largura; this.height = altura; }
    getContext() { return {}; }
  };
  try {
    const wav = new Uint8Array(44 + 48000 * 4);
    const vista = new DataView(wav.buffer);
    const texto = (pos, valor) => wav.set(new TextEncoder().encode(valor), pos);
    texto(0, 'RIFF'); texto(8, 'WAVE'); texto(12, 'fmt '); texto(36, 'data');
    vista.setUint32(16, 16, true); vista.setUint16(20, 1, true);
    vista.setUint16(22, 2, true); vista.setUint32(24, 48000, true);
    vista.setUint16(34, 16, true); vista.setUint32(40, 48000 * 4, true);
    const pacote = {
      manifesto: { pacote_id: 'teste', hash_pacote: 'a'.repeat(64),
        producao: { portal: 'municipios-bahia', manchete: 'Teste',
          slug: 'teste-preservado', hash_montagem: 'b'.repeat(64) } },
      linha: { duracao_quadros: 30, audio: { arquivo: 'audio/audio-master.wav' } },
      arquivo: async () => new Blob([wav]),
    };
    const resultado = await renderizarPacote(pacote, { desenhar: async () => {} });
    assert.ok(resultado.arquivo.size > 1000000);
    assert.equal(resultado.nomeArquivo, 'video-teste-preservado.mp4');
    assert.equal(resultado.relatorio.conferenciaAprovada, false);
    assert.ok(resultado.defeitos.some((d) => d.item === 'Taxa de áudio'));
    assert.ok(resultado.relatorio.conferencias.some(
      (c) => c.id === 'taxa-audio' && !c.ok));
    assert.equal(resultado.relatorio.renderizacao.configuracaoAudio.bitrateMode,
      'constant');
    assert.equal(resultado.relatorio.renderizacao.calibracaoAudio.dentroDaFaixa, true);
    assert.equal(resultado.relatorio.renderizacao.configuracaoVideo.bitrateMode,
      'constant');
    assert.equal(resultado.relatorio.renderizacao.calibracaoVideo.dentroDaFaixa, true);
    assert.deepEqual(resultado.relatorio.renderizacao.calibracaoVideo.faixaVigenteMbps,
      [10, 12]);
    assert.deepEqual(resultado.relatorio.renderizacao.calibracaoVideo.margemCalibracaoMbps,
      [10.5, 11.5]);
    assert.equal(resultado.relatorio.renderizacao.passadasTaxaVideo, undefined);
    assert.equal(resultado.relatorio.renderizacao.calibracaoVideo.janelas.quadrosAmostrados, 30);
    assert.ok(resultado.relatorio.conferencias.some(
      (c) => c.id === 'taxa-video' && c.ok));
  } finally {
    for (const [nome, valor] of Object.entries(anteriores)) {
      if (valor === undefined) delete globalThis[nome];
      else globalThis[nome] = valor;
    }
  }
});

import { calibrarConfiguracaoVideo, escolherTentativaCalibracaoVideo,
  proximaTaxaVideoSolicitada, selecionarQuadrosCalibracaoVideo } from '../nucleo.js';

test('calibração de vídeo corrige a taxa solicitada na proporção do medido', () => {
  // O caso do aparelho instalado: 12 Mbps solicitados entregaram
  // 5,42 Mbps em 29 s, a 104,5 quadros/s, arquivo de 67,2 MB. A
  // correção mira 11 Mbps, meio da faixa vigente de 10 a 12 Mbps.
  assert.equal(proximaTaxaVideoSolicitada(12000000, 5.42), 24400000);
  assert.equal(proximaTaxaVideoSolicitada(12000000, 20), 6600000);
  assert.equal(proximaTaxaVideoSolicitada(46000000, 16.61), 30500000);
  assert.equal(proximaTaxaVideoSolicitada(50000000, 5.42), 50000000);
  const escolhida = escolherTentativaCalibracaoVideo([
    { taxaMedidaMbps: 5.42 }, { taxaMedidaMbps: 11.8 }, { taxaMedidaMbps: 12.4 }]);
  assert.equal(escolhida.taxaMedidaMbps, 11.8);
  // Fora da faixa, ficar abaixo de 10 pesa menos que passar de 12.
  const abaixo = escolherTentativaCalibracaoVideo([
    { taxaMedidaMbps: 9.8 }, { taxaMedidaMbps: 12.2 }]);
  assert.equal(abaixo.taxaMedidaMbps, 9.8);
  const quadros = selecionarQuadrosCalibracaoVideo(3083);
  assert.equal(quadros.length, 480);
  assert.equal(quadros[0], 0);
  assert.equal(quadros[quadros.length - 1], 3082);
  assert.ok(quadros.every((q, i) => i === 0 || q > quadros[i - 1]));
  assert.deepEqual(selecionarQuadrosCalibracaoVideo(30),
    Array.from({ length: 30 }, (_, i) => i));
  const candidatas = configuracoesVideoCandidatas();
  assert.equal(candidatas[0].bitrateMode, 'constant');
  assert.equal(candidatas[0].bitrate, 11000000);
  assert.ok(candidatas.findIndex((c) => c.bitrateMode === 'variable') >= 10);
});

test('calibração de vídeo mede quadros reais e entra na faixa vigente', async () => {
  // Codificador simulado com o comportamento do Safari no caso
  // medido: entrega cerca de 45% da taxa solicitada.
  class CodificadorSimulado {
    constructor({ output }) { this.output = output; this.encodeQueueSize = 0; }
    configure(config) { this.config = config; }
    encode() { this.quadros = (this.quadros || 0) + 1; }
    async flush() {
      const bytes = Math.round(this.config.bitrate * (5.42 / 12) *
        (this.quadros / 30) / 8);
      this.output({ byteLength: bytes });
    }
    close() {}
  }
  let desenhados = 0;
  const resultado = await calibrarConfiguracaoVideo({
    configInicial: configuracoesVideoCandidatas()[0],
    quadros: selecionarQuadrosCalibracaoVideo(3083),
    desenharQuadro: async () => { desenhados++; },
    canvas: {},
    ClasseVideoEncoder: CodificadorSimulado,
    criarVideoFrame: (_canvas, opcoes) => ({ ...opcoes, close() {} }),
    sondarConfig: async (taxa) => configuracoesVideoCandidatas(taxa)[0],
  });
  assert.equal(desenhados, 960);
  assert.equal(resultado.tentativas.length, 2);
  assert.equal(resultado.tentativas[0].taxaSolicitadaBps, 44000000);
  assert.ok(Math.abs(resultado.tentativas[0].taxaMedidaMbps - 19.87) < 0.01);
  assert.equal(resultado.tentativas[1].taxaSolicitadaBps, 24400000);
  assert.equal(resultado.tentativas[1].bitrateMode, 'constant');
  assert.equal(resultado.dentroDaFaixa, true);
  assert.equal(resultado.dentroDaMargem, true);
  assert.ok(resultado.taxaMedidaMbps >= 10.5 && resultado.taxaMedidaMbps <= 11.5);
  assert.equal(resultado.config.bitrate, 24400000);
  assert.equal(resultado.config.bitrateMode, 'constant');
});

test('calibração pelas janelas antecede uma única renderização da peça', async () => {
  // Codificador simulado entregando cerca de 45% da taxa solicitada,
  // como medido no aparelho: a calibração codifica só as oito janelas
  // de sessenta quadros, corrige a solicitação e a peça inteira é
  // desenhada e codificada uma única vez, já calibrada.
  const quadrosPorCodificador = [];
  class VideoEncoderSimulado {
    static async isConfigSupported(config) { return { supported: true, config }; }
    constructor({ output }) {
      this.output = output; this.encodeQueueSize = 0; this.quadros = [];
      quadrosPorCodificador.push(this.quadros);
    }
    configure(config) { this.config = config; }
    encode(quadro, { keyFrame }) {
      this.quadros.push({ timestamp: quadro.timestamp, keyFrame });
    }
    async flush() {
      const bytes = Math.round(this.config.bitrate * (5.42 / 12) / 30 / 8);
      for (const quadro of this.quadros) {
        const dados = new Uint8Array(bytes);
        this.output({ byteLength: bytes, timestamp: quadro.timestamp,
          type: quadro.keyFrame ? 'key' : 'delta',
          copyTo: (destino) => destino.set(dados) },
        { decoderConfig: { description: new Uint8Array(
          [1, 0x64, 0, 0x34, 0xff, 0xe1, 0, 0, 1, 0, 0]) } });
      }
    }
    close() {}
  }
  class AudioEncoderSimulado {
    static async isConfigSupported(config) { return { supported: true, config }; }
    constructor({ output }) {
      this.output = output; this.encodeQueueSize = 0; this.amostras = 0;
    }
    configure(config) { this.config = config; }
    encode(dados) { this.amostras += dados.numberOfFrames; }
    async flush() {
      const bytes = Math.round(this.amostras / 48000 * 16000);
      const dados = new Uint8Array(bytes);
      this.output({ byteLength: bytes, timestamp: 0, duration: this.amostras / 48000 * 1000000,
        copyTo: (destino) => destino.set(dados) },
      { decoderConfig: { description: new Uint8Array([0x11, 0x90]) } });
    }
    close() {}
  }
  const anteriores = {};
  for (const nome of ['VideoEncoder', 'AudioEncoder', 'AudioData',
    'VideoFrame', 'OffscreenCanvas']) anteriores[nome] = globalThis[nome];
  globalThis.VideoEncoder = VideoEncoderSimulado;
  globalThis.AudioEncoder = AudioEncoderSimulado;
  globalThis.AudioData = class { constructor(opcoes) { Object.assign(this, opcoes); } close() {} };
  globalThis.VideoFrame = class { constructor(_canvas, opcoes) { Object.assign(this, opcoes); } close() {} };
  globalThis.OffscreenCanvas = class {
    constructor(largura, altura) { this.width = largura; this.height = altura; }
    getContext() { return {}; }
  };
  try {
    const totalQuadros = 1800;
    const amostras = totalQuadros * 1600;
    const wav = new Uint8Array(44 + amostras * 4);
    const vista = new DataView(wav.buffer);
    const texto = (pos, valor) => wav.set(new TextEncoder().encode(valor), pos);
    texto(0, 'RIFF'); texto(8, 'WAVE'); texto(12, 'fmt '); texto(36, 'data');
    vista.setUint32(16, 16, true); vista.setUint16(20, 1, true);
    vista.setUint16(22, 2, true); vista.setUint32(24, 48000, true);
    vista.setUint16(34, 16, true); vista.setUint32(40, amostras * 4, true);
    const pacote = {
      manifesto: { pacote_id: 'teste-unica', hash_pacote: 'a'.repeat(64),
        producao: { portal: 'municipios-bahia', manchete: 'Teste',
          slug: 'teste-renderizacao-unica', hash_montagem: 'b'.repeat(64) } },
      linha: { duracao_quadros: totalQuadros, audio: { arquivo: 'audio/audio-master.wav' } },
      arquivo: async () => new Blob([wav]),
    };
    const progressos = [];
    const resultado = await renderizarPacote(pacote, { desenhar: async () => {} },
      { aoProgresso: (p) => progressos.push(p) });
    // Um único codificador com os 1.800 quadros da peça inteira e
    // dois codificadores de calibração com as 480 amostras das janelas.
    assert.deepEqual(quadrosPorCodificador.map((q) => q.length),
      [totalQuadros, 480, 480]);
    assert.ok(progressos.every((p) => !('passada' in p)));
    assert.equal(resultado.relatorio.renderizacao.passadasTaxaVideo, undefined);
    const calibracao = resultado.relatorio.renderizacao.calibracaoVideo;
    assert.deepEqual(calibracao.janelas, { quantidade: 8, quadrosPorJanela: 60,
      quadrosAmostrados: 480, duracaoAmostradaSegundos: 16 });
    assert.equal(calibracao.tentativas.length, 2);
    assert.equal(calibracao.tentativas[0].taxaSolicitadaBps, 44000000);
    assert.equal(calibracao.tentativas[1].taxaSolicitadaBps, 24400000);
    assert.equal(calibracao.dentroDaMargem, true);
    assert.deepEqual(calibracao.faixaVigenteMbps, [10, 12]);
    assert.equal(resultado.nomeArquivo, 'video-teste-renderizacao-unica.mp4');
    assert.ok(resultado.relatorio.especificacoes.video.taxaMbps >= 10 &&
      resultado.relatorio.especificacoes.video.taxaMbps <= 12);
    assert.equal(resultado.relatorio.conferenciaAprovada, true);
  } finally {
    for (const [nome, valor] of Object.entries(anteriores)) {
      if (valor === undefined) delete globalThis[nome];
      else globalThis[nome] = valor;
    }
  }
});

test('textos da postagem têm caminhos declarados no pacote', () => {
  assert.deepEqual(TEXTOS_PACOTE, { materia: 'textos/materia.txt',
    legenda: 'textos/legenda.txt' });
  const defeitos = validarManifesto({ textos: { materia: TEXTOS_PACOTE.materia } });
  assert.ok(defeitos.some((d) => d.item === 'textos.legenda' &&
    d.vigente === 'textos/legenda.txt'));
});

import { montarRegistroHistorico, aplicarLeituraHistorico,
  aplicarRenderizacaoHistorico, filtrarHistorico, mesclarHistorico,
  historicoParaZip, lerHistoricoZip, crc32, listarZip } from '../nucleo.js';

const manifestoHistorico = {
  pacote_id: 'pauta-teste-20261222-abc123',
  gerado_em: '2026-12-22T01:00:00.000Z',
  hash_pacote: 'a'.repeat(64),
  duracao_segundos: 102.77, duracao_quadros: 3083,
  producao: { slug: 'pauta-teste', portal: 'Municípios Bahia',
    manchete: 'Manchete da pauta de teste', hash_montagem: 'b'.repeat(64),
    formato_visual: 'tela-dividida', encerramento: 'vinheta' },
};
const textosHistorico = { materia: 'Matéria completa da pauta.',
  legenda: 'Legenda da postagem #teste' };

test('histórico guarda título, matéria e legenda com data e dados da pauta', () => {
  const registro = montarRegistroHistorico({ manifesto: manifestoHistorico,
    textos: textosHistorico, arquivoPacote: 'renderizar-pauta-teste.zip',
    agora: new Date('2026-12-22T04:30:00.000Z') });
  assert.equal(registro.titulo, 'Manchete da pauta de teste');
  assert.equal(registro.materia, textosHistorico.materia);
  assert.equal(registro.legenda, textosHistorico.legenda);
  assert.equal(registro.lidoEm, '2026-12-22T04:30:00.000Z');
  assert.equal(registro.pauta.portal, 'Municípios Bahia');
  assert.equal(registro.pauta.duracaoQuadros, 3083);
  assert.equal(registro.renderizacoes, 0);
  const relido = aplicarLeituraHistorico(registro,
    montarRegistroHistorico({ manifesto: manifestoHistorico,
      textos: textosHistorico, agora: new Date('2026-12-22T05:00:00.000Z') }));
  assert.equal(relido.leituras, 2);
  assert.equal(relido.criadoEm, registro.criadoEm);
});

test('histórico registra data, horário e especificações da renderização', () => {
  const registro = montarRegistroHistorico({ manifesto: manifestoHistorico,
    textos: textosHistorico, agora: new Date('2026-12-22T04:30:00.000Z') });
  const relatorio = { versao: '0.6.0', conferenciaAprovada: true, defeitos: [],
    arquivo: { nome: 'video-pauta-teste.mp4', bytes: 150_000_000 },
    renderizacao: { tempoMs: 26413, quadrosPorSegundo: 116.72 },
    especificacoes: { duracaoSegundos: 102.77,
      video: { largura: 1080, altura: 1920, quadros: 3083, taxaMbps: 11.43 },
      audio: { canais: 2, amostragemHz: 48000, taxaKbps: 128 } } };
  const pronto = aplicarRenderizacaoHistorico(registro, relatorio,
    { size: 150_000_000 }, new Date('2026-12-22T04:31:00.000Z'));
  assert.equal(pronto.renderizacoes, 1);
  assert.equal(pronto.ultimaRenderizacao.em, '2026-12-22T04:31:00.000Z');
  assert.equal(pronto.ultimaRenderizacao.estado, 'concluida');
  assert.equal(pronto.ultimaRenderizacao.video.taxaMbps, 11.43);
  assert.equal(pronto.ultimaRenderizacao.audio.taxaKbps, 128);
  assert.equal(pronto.ultimaRenderizacao.arquivoVideo, 'video-pauta-teste.mp4');
});

test('histórico busca sem acento e mescla importação sem duplicar', () => {
  const registro = montarRegistroHistorico({ manifesto: manifestoHistorico,
    textos: textosHistorico, agora: new Date('2026-12-22T04:30:00.000Z') });
  assert.equal(filtrarHistorico([registro], 'manchete').length, 1);
  assert.equal(filtrarHistorico([registro], 'materia completa').length, 1);
  assert.equal(filtrarHistorico([registro], 'inexistente').length, 0);
  const importado = { ...registro, leituras: 3, renderizacoes: 2,
    atualizadoEm: '2026-12-22T06:00:00.000Z' };
  const mesclado = mesclarHistorico([registro], [importado]);
  assert.equal(mesclado.length, 1);
  assert.equal(mesclado[0].leituras, 3);
  assert.equal(mesclado[0].renderizacoes, 2);
});

test('exportação do histórico é ZIP leve legível e importável de volta', async () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const registro = montarRegistroHistorico({ manifesto: manifestoHistorico,
    textos: textosHistorico, agora: new Date('2026-12-22T04:30:00.000Z') });
  const zip = historicoParaZip([registro], new Date('2026-12-22T07:00:00.000Z'));
  const arquivo = new Blob([zip], { type: 'application/zip' });
  const entradas = (await listarZip(arquivo)).map((e) => e.caminho);
  assert.ok(entradas.includes('historico.json'));
  assert.ok(entradas.some((c) => c.endsWith('/titulo.txt')));
  assert.ok(entradas.some((c) => c.endsWith('/materia.txt')));
  assert.ok(entradas.some((c) => c.endsWith('/legenda.txt')));
  const restaurados = await lerHistoricoZip(arquivo);
  assert.equal(restaurados.length, 1);
  assert.equal(restaurados[0].titulo, registro.titulo);
  assert.equal(restaurados[0].materia, registro.materia);
  assert.equal(restaurados[0].legenda, registro.legenda);
});

import { FonteVideo } from '../nucleo.js';

test('montador coalesce amostras em blocos de escrita com contrafluxo', async () => {
  const escritas = [];
  const montador = new MontadorMp4(async (posicao, bytes) => {
    escritas.push([posicao, bytes.length]);
  });
  await montador.iniciar();
  montador.video.avcC = new Uint8Array([1, 0x64, 0, 0x34, 0xff, 0xe1, 0, 0, 1, 0, 0]);
  for (let quadro = 0; quadro < 300; quadro++) {
    montador.adicionarVideo(new Uint8Array(46000), quadro, quadro % 60 === 0);
    montador.adicionarAudio(new Uint8Array(341), 1024);
  }
  await montador.aguardarLimite(1024 * 1024, null);
  assert.ok(montador.bytesPendentes + montador.blocoBytes <= 1024 * 1024);
  const montagem = await montador.finalizar(300);
  // 600 amostras viram poucos blocos de escrita, não 600 operações.
  assert.ok(montagem.escritas < 40, `escritas=${montagem.escritas}`);
  assert.equal(escritas.length, montagem.escritas);
  assert.ok(montagem.bytesPendentesMaximo > 0);
});

test('fonte de vídeo antecipa quadros, lê em janela e salta pelo custo', async () => {
  const total = 300;
  const amostras = Array.from({ length: total }, (_, i) => ({
    indiceDecodificacao: i, quadro: i, deslocamento: i * 100,
    tamanho: 100, chave: i % 60 === 0 }));
  const info = { codec: 'avc1.640034', largura: 720, altura: 934,
    avcC: new Uint8Array([1, 0x64, 0, 0x34]), amostras, totalQuadros: total };
  const conteudo = new Uint8Array(total * 100);
  let leituras = 0;
  const arquivo = { size: conteudo.length,
    slice: (inicio, fim) => { leituras++; return new Blob([conteudo.subarray(inicio, fim)]); } };
  let alimentadas = 0;
  let fechados = 0;
  class DecodificadorFalso {
    constructor({ output }) { this.output = output; this.decodeQueueSize = 0; }
    static async isConfigSupported(config) { return { supported: true, config }; }
    configure() {}
    decode(chunk) {
      alimentadas++;
      const quadro = Math.round(chunk.timestamp * 30 / 1000000);
      queueMicrotask(() => this.output({
        timestamp: chunk.timestamp, displayWidth: 720, displayHeight: 934,
        close: () => { fechados++; } }));
    }
    async flush() {}
    close() {}
  }
  class TrechoFalso {
    constructor({ type, timestamp, data }) {
      this.type = type; this.timestamp = timestamp; this.data = data;
    }
  }
  const decodificadorAnterior = globalThis.VideoDecoder;
  const trechoAnterior = globalThis.EncodedVideoChunk;
  globalThis.VideoDecoder = DecodificadorFalso;
  globalThis.EncodedVideoChunk = TrechoFalso;
  try {
    const fonte = new FonteVideo(arquivo, info);
    await fonte.conferirSuporte();
    for (let quadro = 0; quadro < 30; quadro++) {
      const imagem = await fonte.quadro(quadro);
      assert.equal(Math.round(imagem.timestamp * 30 / 1000000), quadro);
    }
    // Janela de leitura: dezenas de amostras servidas por poucas leituras.
    assert.ok(leituras <= 3, `leituras=${leituras}`);
    const antesDoSalto = alimentadas;
    const imagem = await fonte.quadro(290);
    assert.equal(Math.round(imagem.timestamp * 30 / 1000000), 290);
    // Salto longo reinicia no quadro-chave: alimenta só a vizinhança
    // do alvo, não as centenas de amostras intermediárias.
    assert.ok(alimentadas - antesDoSalto < 60,
      `alimentadas no salto=${alimentadas - antesDoSalto}`);
    fonte.fechar();
    assert.ok(fechados > 0);
  } finally {
    globalThis.VideoDecoder = decodificadorAnterior;
    globalThis.EncodedVideoChunk = trechoAnterior;
  }
});
