import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MontadorMp4, Sha256, analisarCabecalhoWav, analisarEntradasCentrais,
  analisarMoovCompleto, caminhoSeguro, conferirArquivoGerado,
  configuracoesAudioCandidatas, hashPacote,
  movimentoCamada, opacidadeCamada, quadrosDeclarados, retanguloCover,
  TEXTOS_PACOTE, montarMetadadosArquivo, sha256Texto,
  validarLinhaDoTempo, validarManifesto,
} from '../nucleo.js';

// Codificador de segmento simulado no mesmo contrato do x264:
// recebe os quadros brutos do segmento e entrega amostras com os
// bytes do orçamento do contrato, descrição H.264 e progresso
// das duas passagens. O desvio declarado simula entrega fora da
// tolerância para a recusa segura nomeada.
function codificadorSegmentoSimulado({ desvio = 0, registro = null } = {}) {
  return async ({ preset, partesYuv, totalQuadros,
      taxaSolicitadaBps, aoProgresso }) => {
    if (registro) registro.push({ preset: preset.id, totalQuadros,
      taxaSolicitadaBps,
      bytesBrutos: partesYuv.reduce((total, parte) =>
        total + parte.length, 0),
      partes: partesYuv.map((parte) => parte.length) });
    if (aoProgresso) { aoProgresso(1, 1); aoProgresso(2, 1); }
    const bytesPorQuadro = Math.round(
      preset.contratoBps * (1 + desvio) / 30 / 8);
    return {
      amostras: Array.from({ length: totalQuadros }, (_, indice) => ({
        dados: new Uint8Array(bytesPorQuadro),
        chave: indice === 0 })),
      avcC: new Uint8Array(
        [1, 0x64, 0, 0x34, 0xff, 0xe1, 0, 0, 1, 0, 0]),
    };
  };
}
function canvasSimulado() {
  return class {
    constructor(largura, altura) {
      this.width = largura; this.height = altura;
    }
    getContext() {
      return { setTransform() {}, drawImage() {},
        getImageData: (_x, _y, largura, altura) => ({
          data: new Uint8ClampedArray(largura * altura * 4) }) };
    }
  };
}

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

async function montarMp4Sintetico({ quadros = 90, ordemApresentacao = null,
    preset = 'full-hd', bytesPorQuadro = 45833 } = {}) {
  const partes = [];
  let tamanho = 0;
  const criadoEm = '2026-12-23T22:00:00.000Z';
  const metadados = montarMetadadosArquivo(
    { autor: 'Municípios Bahia', titulo: 'Manchete sintética',
      descricao: 'Descrição factual da pauta sintética.' },
    preset, criadoEm);
  const montador = new MontadorMp4(async (posicao, bytes) => {
    partes.push([posicao, bytes]);
    tamanho = Math.max(tamanho, posicao + bytes.length);
  }, { preset, metadados, criadoEm, duracaoQuadros: quadros });
  await montador.iniciar();
  montador.video.avcC = new Uint8Array([1, 0x64, 0, 0x34, 0xff, 0xe1, 0, 0, 1, 0, 0]);
  montador.audio.primingAmostras = 1024;
  const ordem = ordemApresentacao || Array.from({ length: quadros }, (_, i) => i);
  for (const quadro of ordem) {
    montador.adicionarVideo(new Uint8Array(bytesPorQuadro), quadro,
      quadro % 60 === 0);
  }
  const amostrasAac = Math.ceil(quadros * 1600 / 1024) + 1;
  for (let i = 0; i < amostrasAac; i++) {
    montador.adicionarAudio(new Uint8Array(341), 1024);
  }
  const montagem = await montador.finalizar(quadros);
  const arquivoBytes = new Uint8Array(tamanho);
  for (const [posicao, bytes] of partes) arquivoBytes.set(bytes, posicao);
  return { bytes: arquivoBytes, montagem, metadados };
}

test('montador em fluxo gera MP4 lido de volta com as especificações', async () => {
  const { bytes, montagem, metadados } = await montarMp4Sintetico();
  assert.equal(montagem.bytesArquivo, bytes.length);
  const analise = analisarMoovCompleto(bytes.subarray(montagem.inicioMoov, montagem.inicioMoov + montagem.bytesMoov));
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
    new Blob([bytes], { type: 'video/mp4' }),
    { duracaoQuadros: 90, preset: 'full-hd', metadados });
  assert.deepEqual(conferencia.defeitos, []);
  assert.ok(Math.abs(conferencia.especificacoes.video.taxaMbps - 11) < 0.1);
  assert.ok(conferencia.especificacoes.audio.taxaKbps > 110);
});

test('ordem de decodificação com quadros B preserva a apresentação', async () => {
  const ordem = [0, 3, 1, 2, 6, 4, 5, 9, 7, 8];
  const { bytes, montagem } = await montarMp4Sintetico(
    { quadros: 10, ordemApresentacao: ordem });
  const analise = analisarMoovCompleto(bytes.subarray(montagem.inicioMoov, montagem.inicioMoov + montagem.bytesMoov));
  assert.deepEqual(analise.video.quadrosApresentacao, ordem);
});

test('configuração de áudio declara AAC dual-mono em taxa constante', () => {
  const audio = configuracoesAudioCandidatas()[0];
  assert.deepEqual(audio, { codec: 'mp4a.40.2', sampleRate: 48000,
    numberOfChannels: 2, bitrate: 128000, bitrateMode: 'constant' });
});

import { ArquivoMemoria, DiretorioMemoria, comNovasTentativas,
  erroTransitorioArmazenamento } from '../nucleo.js';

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
      instanciasAudio++; this.amostras = 0;
    }
    configure(config) { this.config = config; }
    encode(dados) { this.amostras += dados.numberOfFrames; }
    async flush() {
      // Taxa baixa entregue, como no aparelho, para a conferência reprovar.
      const bytes = 1000;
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
  globalThis.OffscreenCanvas = canvasSimulado();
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
    const resultado = await renderizarPacote(pacote, { desenhar: async () => {} },
      { codificarSegmento: codificadorSegmentoSimulado() });
    assert.ok(resultado.arquivo.size > 1000000);
    assert.equal(resultado.nomeArquivo, 'video-teste-preservado.mp4');
    assert.equal(resultado.relatorio.conferenciaAprovada, false);
    assert.ok(resultado.defeitos.some((d) => d.item === 'Taxa de áudio'));
    assert.ok(resultado.relatorio.conferencias.some(
      (c) => c.id === 'taxa-audio' && !c.ok));
    assert.equal(resultado.relatorio.renderizacao.configuracaoAudio.bitrateMode,
      'constant');
    assert.equal(instanciasAudio, 1);
    // As três taxas separadas: contrato, orçamento solicitado
    // compensado e entregue medida da trilha.
    const taxaVideo = resultado.relatorio.renderizacao.taxaVideo;
    assert.equal(taxaVideo.contratoBps, 11000000);
    assert.equal(taxaVideo.taxaSolicitadaBps,
      Math.round(11000000 / 0.984));
    assert.ok(Math.abs(taxaVideo.entregueMbps - 11) < 0.1);
    assert.equal(taxaVideo.liberacao.dentro, true);
    assert.deepEqual(taxaVideo.faixaVigenteMbps, [10, 12]);
    assert.ok(resultado.relatorio.conferencias.some(
      (c) => c.id === 'taxa-video' && c.ok));
  } finally {
    for (const [nome, valor] of Object.entries(anteriores)) {
      if (valor === undefined) delete globalThis[nome];
      else globalThis[nome] = valor;
    }
  }
});

import { orcamentoVideo, liberacaoTaxaVideo, argumentosPassagemX264,
  converterRgbaParaYuv420, analisarFluxoH264 } from '../nucleo.js';

test('orçamento exato por preset e duração, com compensação declarada', () => {
  const fullHd = orcamentoVideo('full-hd', 1800);
  assert.equal(fullHd.contratoBps, 11000000);
  assert.equal(fullHd.bytesContrato, 82500000);
  assert.equal(fullHd.taxaSolicitadaBps,
    Math.round(11000000 / 0.984));
  assert.equal(fullHd.bytesSolicitados,
    Math.round(fullHd.taxaSolicitadaBps * 60 / 8));
  const quatroK = orcamentoVideo('4k', 1800);
  assert.equal(quatroK.contratoBps, 40000000);
  assert.equal(quatroK.bytesContrato, 300000000);
  assert.equal(quatroK.taxaSolicitadaBps,
    Math.round(40000000 / 0.983));
  assert.equal(orcamentoVideo('full-hd', 30).bytesContrato, 1375000);
});

test('liberação dentro de ±5% do contrato e da faixa, recusa fora', () => {
  assert.equal(liberacaoTaxaVideo('full-hd', 11000000).dentro, true);
  assert.equal(liberacaoTaxaVideo('full-hd', 10450000).dentro, true);
  assert.equal(liberacaoTaxaVideo('full-hd', 11550000).dentro, true);
  const abaixo = liberacaoTaxaVideo('full-hd', 10400000);
  assert.equal(abaixo.dentro, false);
  assert.equal(abaixo.dentroFaixa, true);
  assert.ok(abaixo.desvioPercentual < -5);
  assert.equal(liberacaoTaxaVideo('full-hd', 11600000).dentro, false);
  assert.equal(liberacaoTaxaVideo('4k', 38000000).dentro, true);
  assert.equal(liberacaoTaxaVideo('4k', 37900000).dentro, false);
  assert.equal(liberacaoTaxaVideo('4k', 42000000).dentro, true);
});

test('argumentos do x264 declaram duas passagens e preenchimento válido', () => {
  const orcamento = orcamentoVideo('full-hd', 1800);
  const primeira = argumentosPassagemX264({ preset: 'full-hd',
    taxaSolicitadaBps: orcamento.taxaSolicitadaBps, passagem: 1,
    quadrosSegmento: 60 });
  const segunda = argumentosPassagemX264({ preset: 'full-hd',
    taxaSolicitadaBps: orcamento.taxaSolicitadaBps, passagem: 2,
    quadrosSegmento: 60 });
  for (const args of [primeira, segunda]) {
    assert.ok(args.includes('libx264'));
    assert.ok(args.includes('veryfast'));
    assert.ok(args.includes('high'));
    assert.ok(args.includes('5.0'));
    const taxa = String(orcamento.taxaSolicitadaBps);
    for (const chave of ['-b:v', '-minrate', '-maxrate', '-bufsize']) {
      assert.equal(args[args.indexOf(chave) + 1], taxa);
    }
    assert.match(args[args.indexOf('-x264-params') + 1],
      /nal-hrd=cbr:filler=1/);
    assert.match(args[args.indexOf('-x264-params') + 1],
      /colormatrix=bt709/);
  }
  assert.deepEqual(primeira.slice(-3), ['null', '/dev/null'].length
    ? primeira.slice(-3) : []);
  assert.ok(primeira.includes('/dev/null'));
  assert.ok(segunda.includes('saida.h264'));
  const quatroK = argumentosPassagemX264({ preset: '4k',
    taxaSolicitadaBps: 40691700, passagem: 2, quadrosSegmento: 30 });
  assert.ok(quatroK.includes('2160x3840'));
  assert.ok(quatroK.includes('5.1'));
  const montada = argumentosPassagemX264({ preset: 'full-hd',
    taxaSolicitadaBps: orcamento.taxaSolicitadaBps, passagem: 1,
    quadrosSegmento: 60, entrada: '/entrada-yuv/entrada.yuv' });
  assert.equal(montada[montada.indexOf('-i') + 1],
    '/entrada-yuv/entrada.yuv');
  assert.equal(primeira[primeira.indexOf('-threads') + 1], '1');
  const comThreads = argumentosPassagemX264({ preset: 'full-hd',
    taxaSolicitadaBps: orcamento.taxaSolicitadaBps, passagem: 2,
    quadrosSegmento: 60, threads: 5 });
  assert.equal(comThreads[comThreads.indexOf('-threads') + 1], '5');
});

test('quadro composto converte para YUV 4:2:0 BT.709 limitado', () => {
  const rgba = new Uint8ClampedArray([
    255, 255, 255, 255, 255, 255, 255, 255,
    255, 255, 255, 255, 255, 255, 255, 255]);
  const yuv = converterRgbaParaYuv420(rgba, 2, 2);
  assert.equal(yuv.length, 6);
  assert.deepEqual([...yuv], [235, 235, 235, 235, 128, 128]);
  const preto = converterRgbaParaYuv420(new Uint8ClampedArray(16), 2, 2);
  assert.deepEqual([...preto], [16, 16, 16, 16, 128, 128]);
});

test('fluxo H.264 vira amostras com avcC e quadro-chave nomeado', () => {
  const nal = (tipo, ...corpo) =>
    new Uint8Array([0, 0, 0, 1, tipo, ...corpo]);
  const fluxo = new Uint8Array([
    ...nal(9, 0x10), ...nal(7, 0x64, 0, 0x32, 0xaa),
    ...nal(8, 0xbb), ...nal(5, 1, 2, 3), ...nal(12, 0xff, 0xff),
    ...nal(9, 0x10), ...nal(1, 4, 5),
  ]);
  const { amostras, avcC } = analisarFluxoH264(fluxo);
  assert.equal(amostras.length, 2);
  assert.equal(amostras[0].chave, true);
  assert.equal(amostras[1].chave, false);
  assert.equal(avcC[0], 1);
  assert.deepEqual([...avcC.subarray(1, 4)], [0x64, 0, 0x32]);
  // Comprimento prefixado: fatia IDR de 4 bytes e preenchimento
  // de 3 bytes dentro da mesma amostra.
  assert.equal(amostras[0].dados.length, 4 + 4 + 4 + 3);
});

test('amostras com quadros B declaram a ordem de apresentação pelo POC', () => {
  // Escritor de bits para montar SPS e fatias com POC conhecido:
  // amostras em ordem de decodificação com POC 0, 8, 4, 2, 6
  // apresentam nos quadros 0, 4, 2, 1, 3 do segmento.
  const escritor = () => {
    const bits = [];
    const api = {
      u: (valor, quantidade) => {
        for (let i = quantidade - 1; i >= 0; i--) {
          bits.push((valor >> i) & 1);
        }
        return api;
      },
      ue: (valor) => {
        const codigo = valor + 1;
        const zeros = Math.floor(Math.log2(codigo));
        for (let i = 0; i < zeros; i++) bits.push(0);
        return api.u(codigo, zeros + 1);
      },
      bytes: () => {
        const saida = new Uint8Array(Math.ceil((bits.length + 1) / 8));
        bits.forEach((bit, i) => {
          if (bit) saida[i >> 3] |= 1 << (7 - (i & 7));
        });
        saida[bits.length >> 3] |= 1 << (7 - (bits.length & 7));
        return saida;
      },
    };
    return api;
  };
  const nal = (tipo, corpo) =>
    new Uint8Array([0, 0, 0, 1, tipo, ...corpo]);
  const sps = escritor().u(100, 8).u(0, 8).u(0x32, 8).ue(0)
    .ue(1).ue(0).ue(0).u(0, 1).u(0, 1)
    .ue(0).ue(0).ue(2).ue(1).u(0, 1)
    .ue(67).ue(119).u(1, 1).u(1, 1).u(0, 1).u(0, 1).bytes();
  const fatia = (tipo, poc, idr) => {
    const e = escritor().ue(0).ue(0).ue(0).u(0, 4);
    if (idr) e.ue(0);
    return nal(tipo, e.u(poc, 6).bytes());
  };
  const fluxo = new Uint8Array([
    ...nal(9, [0x10]), ...nal(7, sps), ...nal(8, [0xbb]),
    ...fatia(5, 0, true),
    ...nal(9, [0x10]), ...fatia(1, 8, false),
    ...nal(9, [0x10]), ...fatia(1, 4, false),
    ...nal(9, [0x10]), ...fatia(1, 2, false),
    ...nal(9, [0x10]), ...fatia(1, 6, false),
  ]);
  const { amostras } = analisarFluxoH264(fluxo);
  assert.equal(amostras.length, 5);
  assert.deepEqual(amostras.map((a) => a.ordemApresentacao),
    [0, 4, 2, 1, 3]);
});


test('renderização pelo orçamento fecha no contrato, uma composição por quadro', async () => {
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
  for (const nome of ['AudioEncoder', 'AudioData', 'OffscreenCanvas']) {
    anteriores[nome] = globalThis[nome];
  }
  globalThis.AudioEncoder = AudioEncoderSimulado;
  globalThis.AudioData = class { constructor(opcoes) { Object.assign(this, opcoes); } close() {} };
  globalThis.OffscreenCanvas = canvasSimulado();
  try {
    const totalQuadros = 360;
    const amostras = totalQuadros * 1600;
    const wav = new Uint8Array(44 + amostras * 4);
    const vista = new DataView(wav.buffer);
    const texto = (pos, valor) => wav.set(new TextEncoder().encode(valor), pos);
    texto(0, 'RIFF'); texto(8, 'WAVE'); texto(12, 'fmt '); texto(36, 'data');
    vista.setUint32(16, 16, true); vista.setUint16(20, 1, true);
    vista.setUint16(22, 2, true); vista.setUint32(24, 48000, true);
    vista.setUint16(34, 16, true); vista.setUint32(40, amostras * 4, true);
    const pacote = {
      manifesto: { pacote_id: 'teste-orcamento', hash_pacote: 'a'.repeat(64),
        producao: { portal: 'municipios-bahia', manchete: 'Teste',
          slug: 'teste-orcamento', hash_montagem: 'b'.repeat(64) } },
      linha: { duracao_quadros: totalQuadros, audio: { arquivo: 'audio/audio-master.wav' } },
      arquivo: async () => new Blob([wav]),
    };
    const registro = [];
    const progressos = [];
    let desenhados = 0;
    const resultado = await renderizarPacote(pacote,
      { desenhar: async () => { desenhados++; } },
      { codificarSegmento: codificadorSegmentoSimulado({ registro }),
        aoProgresso: (p) => progressos.push(p) });
    // Cada quadro composto uma única vez; segmentos de 60 quadros
    // brutos entregues ao codificador com a taxa solicitada
    // compensada declarada.
    assert.equal(desenhados, totalQuadros);
    assert.equal(registro.length, totalQuadros / 60);
    assert.ok(registro.every((r) => r.totalQuadros === 60 &&
      r.taxaSolicitadaBps === Math.round(11000000 / 0.984) &&
      r.bytesBrutos === 1080 * 1920 * 3 / 2 * 60 &&
      r.partes.length === 2 &&
      r.partes.every((bytes) => bytes === 1080 * 1920 * 3 / 2 * 30)));
    const taxaVideo = resultado.relatorio.renderizacao.taxaVideo;
    assert.equal(taxaVideo.contratoBps, 11000000);
    assert.equal(taxaVideo.bytesContrato, 16500000);
    assert.ok(Math.abs(taxaVideo.entregueMbps - 11) < 0.1);
    assert.equal(taxaVideo.liberacao.dentro, true);
    assert.equal(resultado.relatorio.conferenciaAprovada, true);
    // Progresso nomeado por etapa, sem cem por cento antes da
    // conferência aprovada.
    const etapas = progressos.map((p) => p.etapa);
    for (const etapa of ['preparando', 'compondo', 'primeira-passagem',
        'segunda-passagem', 'finalizando', 'conferindo', 'concluido']) {
      assert.ok(etapas.includes(etapa), etapa);
    }
    assert.ok(progressos.slice(0, -1).every((p) => p.fracao < 1));
    assert.equal(progressos[progressos.length - 1].fracao, 1);
    // Relatório por trecho com taxa entregue e fases do orçamento.
    const trechos = resultado.relatorio.renderizacao.trechos;
    assert.equal(trechos.length, Math.ceil(totalQuadros / 120));
    assert.ok(trechos.every((trecho) => trecho.taxaEntregueMbps > 10 &&
      trecho.temposMs && trecho.temposMs.composicaoMs >= 0 &&
      trecho.temposMs.primeiraPassagemMs >= 0 &&
      trecho.temposMs.segundaPassagemMs >= 0));
    assert.ok(resultado.relatorio.renderizacao.temposEtapaMs
      .primeiraPassagemMs >= 0);
    // Fora da tolerância: recusa segura nomeada com medido,
    // contrato e rota, sem re-renderização automática.
    const registroFora = [];
    const fora = await renderizarPacote(pacote,
      { desenhar: async () => {} },
      { codificarSegmento: codificadorSegmentoSimulado(
          { desvio: -0.2, registro: registroFora }) });
    assert.equal(registroFora.length, totalQuadros / 60);
    assert.equal(fora.relatorio.conferenciaAprovada, false);
    assert.ok(fora.defeitos.some((d) =>
      /taxa de vídeo/i.test(d.item) && /contrato de 11 Mbps/.test(
        String(d.vigente))));
    assert.equal(fora.relatorio.renderizacao.taxaVideo.liberacao.dentro,
      false);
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

import { CARTAZES_PACOTE, DIMENSOES_CARTAZES_PACOTE, VERSAO_APLICATIVO,
  VERSAO_FORMATO, criarZip, dimensoesPng, formatoComCartazes,
  lerCartazesPacote } from '../nucleo.js';

function manifestoCompleto({ versaoFormato = '1.2', nivel = 'registrado',
    cartazes = { ...CARTAZES_PACOTE }, comCartazesNoInventario = true } = {}) {
  const caminhos = ['linha-do-tempo.json', 'LEIA-ME.txt',
    TEXTOS_PACOTE.materia, TEXTOS_PACOTE.legenda,
    'midia/foto-inferior.jpg', 'graficos/titulo-e-selo.png',
    'graficos/marca-dagua.png', 'graficos/miniatura-abertura.jpg',
    'graficos/miniatura-meio.jpg', 'graficos/miniatura-fecho.jpg',
    'audio/audio-master.wav',
    ...(comCartazesNoInventario ? Object.values(CARTAZES_PACOTE) : [])];
  const arquivos = caminhos.map((caminho) => ({ caminho, bytes: 10,
    sha256: caminho === CARTAZES_PACOTE.feed ? 'c'.repeat(64)
      : caminho === CARTAZES_PACOTE.stories ? 'd'.repeat(64)
      : 'a'.repeat(64) }));
  const manifesto = {
    formato: 'pacote-render-celular', versao_formato: versaoFormato,
    versao_minima_aplicativo: '0.8.0', pacote_id: 'pauta-teste-abc123',
    gerado_em: '2026-12-22T01:00:00.000Z',
    producao: { slug: 'pauta-teste', portal: 'Municípios Bahia',
      manchete: 'Manchete da pauta de teste', hash_montagem: 'b'.repeat(64),
      formato_visual: 'tela-dividida', encerramento: 'falado', nivel },
    textos: { ...TEXTOS_PACOTE }, cartazes,
    saida: { video_codec: 'h264', largura: 1080, altura: 1920,
      quadros_por_segundo: 30, taxa_video_mbps_alvo: 12,
      espaco_cor: 'bt709-limitado', audio_codec: 'aac', audio_canais: 2,
      audio_dual_mono: true, audio_amostragem_hz: 48000,
      audio_taxa_kbps: 128 },
    duracao_quadros: 60, duracao_segundos: 2, arquivos,
  };
  manifesto.hash_pacote = hashPacote(arquivos);
  return manifesto;
}
function cabecalhoPng(largura, altura) {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  bytes.set(new TextEncoder().encode('IHDR'), 12);
  const vista = new DataView(bytes.buffer);
  vista.setUint32(16, largura); vista.setUint32(20, altura);
  return bytes;
}

test('cartazes do pacote têm caminhos e dimensões declarados', () => {
  assert.equal(VERSAO_APLICATIVO, '0.13.3');
  assert.equal(VERSAO_FORMATO, '1.3');
  assert.deepEqual(CARTAZES_PACOTE, { feed: 'cartazes/cartaz-feed.png',
    stories: 'cartazes/cartaz-stories.png' });
  assert.deepEqual(DIMENSOES_CARTAZES_PACOTE,
    { feed: [1080, 1350], stories: [1080, 1920] });
  assert.deepEqual(dimensoesPng(cabecalhoPng(1080, 1350)),
    { largura: 1080, altura: 1350 });
  assert.equal(dimensoesPng(new Uint8Array(33)), null);
});

test('manifesto 1.2 completo vale em qualquer nível, com os dois cartazes', () => {
  for (const nivel of ['registrado', 'outro-nivel', 2]) {
    assert.deepEqual(validarManifesto(manifestoCompleto({ nivel })), []);
  }
  const semNivel = manifestoCompleto();
  delete semNivel.producao.nivel;
  assert.ok(validarManifesto(semNivel).some((d) =>
    d.item === 'produção.nivel' && d.vigente === 'preenchido'));
});

test('manifesto com cartaz faltando, divergente ou a mais reprova nomeado', () => {
  const faltando = manifestoCompleto({
    cartazes: { feed: CARTAZES_PACOTE.feed } });
  assert.ok(validarManifesto(faltando).some((d) =>
    d.item === 'cartazes.stories' &&
    d.vigente === 'cartazes/cartaz-stories.png'));
  const divergente = manifestoCompleto({ cartazes: {
    feed: 'cartazes/feed.png', stories: CARTAZES_PACOTE.stories } });
  assert.ok(validarManifesto(divergente).some((d) =>
    d.item === 'cartazes.feed' && d.medido === 'cartazes/feed.png' &&
    d.vigente === 'cartazes/cartaz-feed.png'));
  const aMais = manifestoCompleto({ cartazes: {
    ...CARTAZES_PACOTE, extra: 'cartazes/cartaz-extra.png' } });
  assert.ok(validarManifesto(aMais).some((d) =>
    d.item === 'cartazes.extra' && d.vigente === 'somente feed e stories'));
  const foraDoInventario = manifestoCompleto(
    { comCartazesNoInventario: false });
  assert.ok(validarManifesto(foraDoInventario).some((d) =>
    d.item === 'arquivo obrigatório do pacote' &&
    d.medido === 'ausente: cartazes/cartaz-feed.png'));
  assert.ok(validarManifesto(foraDoInventario).some((d) =>
    d.item === 'arquivo obrigatório do pacote' &&
    d.medido === 'ausente: cartazes/cartaz-stories.png'));
});

test('pacote 1.1 abre sem campo de cartazes e sem seção de cartazes', async () => {
  const manifesto = manifestoCompleto({ versaoFormato: '1.1',
    comCartazesNoInventario: false });
  delete manifesto.cartazes;
  delete manifesto.producao.nivel;
  manifesto.versao_minima_aplicativo = '0.7.6';
  assert.deepEqual(validarManifesto(manifesto), []);
  assert.equal(formatoComCartazes(manifesto), false);
  const cartazes = await lerCartazesPacote({ manifesto,
    arquivo: async () => { throw new Error('não deve ler cartaz'); } });
  assert.deepEqual(cartazes, {});
});

test('leitura dos cartazes confere presença e dimensões oficiais', async () => {
  const manifesto = manifestoCompleto();
  const arquivos = {
    [CARTAZES_PACOTE.feed]: new Blob([cabecalhoPng(1080, 1350)],
      { type: 'image/png' }),
    [CARTAZES_PACOTE.stories]: new Blob([cabecalhoPng(1080, 1920)],
      { type: 'image/png' }),
  };
  const cartazes = await lerCartazesPacote({ manifesto,
    arquivo: async (caminho) => arquivos[caminho] });
  assert.equal(cartazes.feed.caminho, 'cartazes/cartaz-feed.png');
  assert.equal(cartazes.feed.largura, 1080);
  assert.equal(cartazes.feed.altura, 1350);
  assert.equal(cartazes.feed.sha256, 'c'.repeat(64));
  assert.equal(cartazes.stories.caminho, 'cartazes/cartaz-stories.png');
  assert.equal(cartazes.stories.largura, 1080);
  assert.equal(cartazes.stories.altura, 1920);
  assert.equal(cartazes.stories.sha256, 'd'.repeat(64));
  const divergente = { ...arquivos,
    [CARTAZES_PACOTE.feed]: new Blob([cabecalhoPng(1080, 1080)]) };
  await assert.rejects(lerCartazesPacote({ manifesto,
    arquivo: async (caminho) => divergente[caminho] }),
    (erro) => erro.defeitos.some((d) =>
      d.item === 'dimensões do cartaz feed' &&
      d.medido === '1080 × 1080' && d.vigente === '1080 × 1350'));
  await assert.rejects(lerCartazesPacote({ manifesto,
    arquivo: async () => { throw new Error('ausente'); } }),
    (erro) => erro.defeitos.some((d) => d.item === 'cartaz feed' &&
      d.medido === 'ausente: cartazes/cartaz-feed.png'));
});

test('histórico declara os dois cartazes do pacote sem guardar imagem', async () => {
  const registro = montarRegistroHistorico({
    manifesto: manifestoCompleto(), textos: textosHistorico,
    arquivoPacote: 'renderizar-pauta-teste.zip',
    agora: new Date('2026-12-22T04:30:00.000Z') });
  assert.deepEqual(registro.cartazes, {
    feed: { caminho: 'cartazes/cartaz-feed.png', largura: 1080,
      altura: 1350, bytes: 10, sha256: 'c'.repeat(64) },
    stories: { caminho: 'cartazes/cartaz-stories.png', largura: 1080,
      altura: 1920, bytes: 10, sha256: 'd'.repeat(64) },
  });
  assert.ok(!JSON.stringify(registro).includes('data:image'));
  const zip = historicoParaZip([registro],
    new Date('2026-12-22T07:00:00.000Z'));
  const arquivo = new Blob([zip], { type: 'application/zip' });
  const entradas = (await listarZip(arquivo)).map((e) => e.caminho);
  assert.ok(!entradas.some((c) => c.endsWith('.png')));
  const restaurados = await lerHistoricoZip(arquivo);
  assert.deepEqual(restaurados[0].cartazes, registro.cartazes);
  const relido = aplicarLeituraHistorico(registro,
    montarRegistroHistorico({ manifesto: manifestoCompleto(),
      textos: textosHistorico,
      agora: new Date('2026-12-22T05:00:00.000Z') }));
  assert.deepEqual(relido.cartazes, registro.cartazes);
});

test('importação de histórico exportado antes dos cartazes segue valendo', async () => {
  const antigo = montarRegistroHistorico({ manifesto: manifestoHistorico,
    textos: textosHistorico, agora: new Date('2026-12-22T04:30:00.000Z') });
  delete antigo.cartazes;
  const zipAntigo = criarZip([{ caminho: 'historico.json',
    conteudo: JSON.stringify({ formato: 'historico-renderizador-editorial',
      versao: '1.0', exportadoEm: '2026-12-22T07:00:00.000Z',
      aplicativo: 'Renderizador Editorial', versaoAplicativo: '0.7.6',
      registros: [antigo] }) }], new Date('2026-12-22T07:00:00.000Z'));
  const importados = await lerHistoricoZip(
    new Blob([zipAntigo], { type: 'application/zip' }));
  assert.equal(importados.length, 1);
  assert.equal(importados[0].titulo, antigo.titulo);
  assert.equal(mesclarHistorico([], importados).length, 1);
  // Registro antigo mais novo não apaga a declaração dos cartazes.
  const novo = montarRegistroHistorico({ manifesto: manifestoCompleto(),
    textos: textosHistorico, agora: new Date('2026-12-22T04:30:00.000Z') });
  const antigoMesmoId = { ...novo, atualizadoEm: '2026-12-22T06:00:00.000Z' };
  delete antigoMesmoId.cartazes;
  const mesclado = mesclarHistorico([novo], [antigoMesmoId]);
  assert.equal(mesclado.length, 1);
  assert.deepEqual(mesclado[0].cartazes, novo.cartazes);
});

import { FonteVideo } from '../nucleo.js';

test('montador coalesce amostras em blocos de escrita com contrafluxo', async () => {
  const escritas = [];
  const montador = new MontadorMp4(async (posicao, bytes) => {
    escritas.push([posicao, bytes.length]);
  });
  await montador.iniciar({ duracaoQuadros: 300,
    amostrasAudioPrevistas: 300 });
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

test('fonte de vídeo lê em janela e salta pelo custo', async () => {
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

test('fim de segmento com quadros B reordenados entrega os quadros finais', async () => {
  // Ordem de decodificação real de um segmento de 68 quadros: o
  // último quadro de apresentação (67) é decodificado antes dos
  // quadros 65 e 66. A alimentação serial vai até a última amostra
  // e o flush entrega os quadros finais reordenados, sem vencer o
  // prazo sem entregar.
  const ordemDecodificacao = [0, 4, 2, 1, 3, 8, 6, 5, 7, 12, 10, 9, 11,
    16, 14, 13, 15, 20, 18, 17, 19, 24, 22, 21, 23, 28, 26, 25, 27,
    32, 30, 29, 31, 36, 34, 33, 35, 40, 38, 37, 39, 44, 42, 41, 43,
    48, 46, 45, 47, 52, 50, 49, 51, 56, 54, 53, 55, 60, 58, 57, 59,
    64, 62, 61, 63, 67, 65, 66];
  const total = ordemDecodificacao.length;
  const amostras = ordemDecodificacao.map((quadro, i) => ({
    indiceDecodificacao: i, quadro, deslocamento: i * 100,
    tamanho: 100, chave: quadro === 0 }));
  const info = { codec: 'avc1.640034', largura: 720, altura: 934,
    avcC: new Uint8Array([1, 0x64, 0, 0x34]), amostras, totalQuadros: total };
  const conteudo = new Uint8Array(total * 100);
  const arquivo = { size: conteudo.length,
    slice: (inicio, fim) => new Blob([conteudo.subarray(inicio, fim)]) };
  class DecodificadorFalso {
    constructor({ output }) { this.output = output; this.decodeQueueSize = 0; }
    static async isConfigSupported(config) { return { supported: true, config }; }
    configure() {}
    decode(chunk) {
      queueMicrotask(() => this.output({
        timestamp: chunk.timestamp, displayWidth: 720, displayHeight: 934,
        close: () => {} }));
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
    for (let quadro = 0; quadro < total; quadro++) {
      const imagem = await fonte.quadro(quadro);
      assert.equal(Math.round(imagem.timestamp * 30 / 1000000), quadro);
    }
    fonte.fechar();
  } finally {
    globalThis.VideoDecoder = decodificadorAnterior;
    globalThis.EncodedVideoChunk = trechoAnterior;
  }
});

test('progresso por etapa avança sem espera quantizada', async () => {
  class AudioEncoderSimulado {
    static async isConfigSupported(config) { return { supported: true, config }; }
    constructor({ output }) {
      this.output = output; this.encodeQueueSize = 0; this.amostras = 0;
    }
    configure() {}
    encode(dados) { this.amostras += dados.numberOfFrames; }
    async flush() {
      const bytes = Math.round(this.amostras / 48000 * 16000);
      const dados = new Uint8Array(bytes);
      this.output({ byteLength: bytes, timestamp: 0,
        duration: this.amostras / 48000 * 1000000,
        copyTo: (destino) => destino.set(dados) },
      { decoderConfig: { description: new Uint8Array([0x11, 0x90]) } });
    }
    close() {}
  }
  const anteriores = {};
  for (const nome of ['AudioEncoder', 'AudioData', 'OffscreenCanvas']) {
    anteriores[nome] = globalThis[nome];
  }
  globalThis.AudioEncoder = AudioEncoderSimulado;
  globalThis.AudioData = class { constructor(opcoes) { Object.assign(this, opcoes); } close() {} };
  globalThis.OffscreenCanvas = canvasSimulado();
  try {
    const totalQuadros = 120;
    const amostras = totalQuadros * 1600;
    const wav = new Uint8Array(44 + amostras * 4);
    const vista = new DataView(wav.buffer);
    const texto = (pos, valor) => wav.set(new TextEncoder().encode(valor), pos);
    texto(0, 'RIFF'); texto(8, 'WAVE'); texto(12, 'fmt '); texto(36, 'data');
    vista.setUint32(16, 16, true); vista.setUint16(20, 1, true);
    vista.setUint16(22, 2, true); vista.setUint32(24, 48000, true);
    vista.setUint16(34, 16, true); vista.setUint32(40, amostras * 4, true);
    const pacote = {
      manifesto: { pacote_id: 'teste-etapas', hash_pacote: 'a'.repeat(64),
        producao: { portal: 'municipios-bahia', manchete: 'Teste',
          slug: 'teste-etapas', hash_montagem: 'b'.repeat(64) } },
      linha: { duracao_quadros: totalQuadros, audio: { arquivo: 'audio/audio-master.wav' } },
      arquivo: async () => new Blob([wav]),
    };
    const progressos = [];
    const resultado = await renderizarPacote(pacote,
      { desenhar: async () => {} },
      { codificarSegmento: codificadorSegmentoSimulado(),
        aoProgresso: (p) => progressos.push(p) });
    assert.equal(resultado.relatorio.conferenciaAprovada, true);
    assert.ok(progressos.every((p, i) => i === 0 ||
      p.fracao >= progressos[i - 1].fracao));
  } finally {
    for (const [nome, valor] of Object.entries(anteriores)) {
      if (valor === undefined) delete globalThis[nome];
      else globalThis[nome] = valor;
    }
  }
});

import { agoraAtivo, registrarMudancaVisibilidade, lerEstadoRetomada,
  QUADROS_POR_PONTO_RETOMADA } from '../nucleo.js';

test('tempo em segundo plano não conta para a vigia de parada', () => {
  const base = agoraAtivo(100000);
  registrarMudancaVisibilidade(true, 100000);
  // Um minuto suspenso pelo sistema: o relógio ativo não anda.
  assert.equal(agoraAtivo(160000), base);
  registrarMudancaVisibilidade(false, 160000);
  assert.equal(agoraAtivo(161000), base + 1000);
});

test('interrupção retoma do ponto guardado, sem recodificar o feito', async () => {
  class VideoEncoderSimulado {
    static async isConfigSupported(config) { return { supported: true, config }; }
    constructor({ output }) {
      this.output = output; this.encodeQueueSize = 0; this.pendentes = [];
    }
    configure() {}
    encode(quadro, { keyFrame }) {
      this.pendentes.push({ timestamp: quadro.timestamp, keyFrame });
    }
    async flush() {
      for (const quadro of this.pendentes.splice(0)) {
        const dados = new Uint8Array(20000);
        this.output({ byteLength: dados.length, timestamp: quadro.timestamp,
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
    configure() {}
    encode(dados) { this.amostras += dados.numberOfFrames; }
    async flush() {
      const bytes = Math.round(this.amostras / 48000 * 16000);
      const dados = new Uint8Array(bytes);
      this.output({ byteLength: bytes, timestamp: 0,
        duration: this.amostras / 48000 * 1000000,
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
  globalThis.OffscreenCanvas = canvasSimulado();
  try {
    const totalQuadros = 700;
    const amostras = totalQuadros * 1600;
    const wav = new Uint8Array(44 + amostras * 4);
    const vista = new DataView(wav.buffer);
    const texto = (pos, valor) => wav.set(new TextEncoder().encode(valor), pos);
    texto(0, 'RIFF'); texto(8, 'WAVE'); texto(12, 'fmt '); texto(36, 'data');
    vista.setUint32(16, 16, true); vista.setUint16(20, 1, true);
    vista.setUint16(22, 2, true); vista.setUint32(24, 48000, true);
    vista.setUint16(34, 16, true); vista.setUint32(40, amostras * 4, true);
    const pacote = {
      manifesto: { pacote_id: 'teste-retomada', hash_pacote: 'c'.repeat(64),
        producao: { portal: 'municipios-bahia', manchete: 'Teste retomada',
          slug: 'teste-retomada', hash_montagem: 'd'.repeat(64) } },
      linha: { duracao_quadros: totalQuadros,
        audio: { arquivo: 'audio/audio-master.wav' } },
      arquivo: async () => new Blob([wav]),
    };
    // Primeira tentativa interrompida depois do primeiro ponto.
    let erro = null;
    try {
      await renderizarPacote(pacote, { desenhar: async (_ctx, quadro) => {
        if (quadro === 400) throw new Error('interrupção simulada');
      } }, { codificarSegmento: codificadorSegmentoSimulado() });
    } catch (e) { erro = e; }
    assert.ok(erro);
    // Ponto guardado por segmento fechado: a interrupção no
    // quadro 400 retoma do segmento fechado em 360, com a etapa
    // e o orçamento declarados no estado.
    assert.equal(erro.retomada.proximoQuadro, 360);
    const estado = await lerEstadoRetomada();
    assert.equal(estado.versao, 2);
    assert.equal(estado.etapa, 'segmentos-codificados');
    assert.equal(estado.orcamento.contratoBps, 11000000);
    assert.equal(estado.proximoQuadro, 360);
    assert.equal(estado.videoAmostras.length, 360);
    // Retomada desenha só do ponto guardado em diante e fecha a
    // peça inteira, com o ponto apagado ao entregar.
    const desenhados = [];
    const resultado = await renderizarPacote(pacote,
      { desenhar: async (_ctx, quadro) => { desenhados.push(quadro); } },
      { retomada: estado,
        codificarSegmento: codificadorSegmentoSimulado() });
    assert.equal(desenhados[0], 360);
    assert.equal(desenhados.length, totalQuadros - 360);
    assert.equal(resultado.relatorio.renderizacao.retomada.retomouDoQuadro,
      360);
    assert.equal(resultado.relatorio.especificacoes.video.quadros, totalQuadros);
    assert.equal(await lerEstadoRetomada(), null);
  } finally {
    for (const [nome, valor] of Object.entries(anteriores)) {
      if (valor === undefined) delete globalThis[nome];
      else globalThis[nome] = valor;
    }
  }
});

import { Renderizador } from '../nucleo.js';

test('camadas estáticas são pré-escaladas uma vez e copiadas 1:1', async () => {
  // Foto inferior, degradê e título não mudam entre quadros:
  // reamostrar as três imagens com suavização alta a cada quadro
  // custava desenho sem mudar pixel nenhum. A escala acontece
  // uma vez, no tamanho do destino, e cada quadro copia 1:1.
  const desenhosEstaticos = [];
  class CanvasFalso {
    constructor(largura, altura) {
      this.width = largura; this.height = altura;
      this.ctx = {
        imageSmoothingEnabled: true, imageSmoothingQuality: 'high',
        globalAlpha: 1, fillStyle: null,
        save() {}, restore() {}, beginPath() {}, rect() {}, clip() {},
        fillRect() {},
        createLinearGradient: () => ({ addColorStop() {} }),
        drawImage: (fonte, ...args) => desenhosEstaticos.push([fonte, ...args]),
      };
    }
    getContext() { return this.ctx; }
  }
  const anterior = globalThis.OffscreenCanvas;
  globalThis.OffscreenCanvas = CanvasFalso;
  try {
    const foto = { width: 2160, height: 1038 };
    const titulo = { width: 1772, height: 836 };
    const pacote = {
      linha: { duracao_quadros: 90, fundo: '#06132b', camadas: [
        { id: 'foto', tipo: 'foto-inferior', ordem: 1, arquivo: 'foto.jpg',
          inicio_quadro: 0, fim_quadro: 90,
          destino: { x: 0, y: 1401, largura: 1080, altura: 519 } },
        { id: 'degrade', tipo: 'degrade', ordem: 2, direcao: 'vertical',
          inicio_quadro: 0, fim_quadro: 90,
          destino: { x: 0, y: 0, largura: 1080, altura: 500 },
          cores: [{ posicao: 0, cor: '#06132b', alfa: 0.8 },
            { posicao: 1, cor: '#06132b', alfa: 0 }] },
        { id: 'titulo', tipo: 'camada-grafica', ordem: 3,
          arquivo: 'titulo.png', inicio_quadro: 0, fim_quadro: 90,
          destino: { x: 72, y: 989, largura: 886, altura: 418 } },
      ] },
      imagens: new Map([['foto.jpg', foto], ['titulo.png', titulo]]),
      videos: new Map(),
      arquivo: async () => { throw new Error('sem leitura'); },
    };
    const renderizador = new Renderizador(pacote);
    const copias = [];
    const ctx = {
      imageSmoothingEnabled: true, imageSmoothingQuality: 'high',
      globalAlpha: 1, globalCompositeOperation: 'source-over',
      fillStyle: null,
      save() {}, restore() {}, beginPath() {}, rect() {}, clip() {},
      fillRect() {},
      createLinearGradient: () => ({ addColorStop() {} }),
      drawImage: (fonte, ...args) => copias.push([fonte, ...args]),
    };
    for (let quadro = 0; quadro < 30; quadro++) {
      await renderizador.desenhar(ctx, quadro);
    }
    // As imagens originais foram desenhadas uma única vez, na
    // pré-escala; os trinta quadros copiaram os caches 1:1.
    assert.equal(desenhosEstaticos.filter(([f]) => f === foto).length, 1);
    assert.equal(desenhosEstaticos.filter(([f]) => f === titulo).length, 1);
    assert.equal(copias.length, 90);
    assert.ok(copias.every(([f]) => f instanceof CanvasFalso));
    assert.equal(renderizador.cacheEstatico.size, 3);
  } finally {
    if (anterior === undefined) delete globalThis.OffscreenCanvas;
    else globalThis.OffscreenCanvas = anterior;
  }
});

test('vinheta em quadro cheio vai direta, sem cópia de canvas', async () => {
  // No relatório da 0.7.3 a vinheta foi o trecho mais lento da
  // peça desenhando no canvas e fotografando o canvas de volta.
  // Composição só dela, opaca e no tamanho exato: o quadro
  // decodificado vai direto ao codificador. Com outra camada por
  // cima, ou fora da vinheta, o caminho é o canvas de sempre.
  const quadroFonte = { displayWidth: 1080, displayHeight: 1920,
    codedWidth: 1080, codedHeight: 1920, rotation: 0 };
  const pedidos = [];
  const pacote = {
    linha: { duracao_quadros: 240, fundo: '#06132b', camadas: [
      { id: 'cena', tipo: 'segmento-video', ordem: 1,
        arquivo: 'midia/segmento-001.mp4', fonte_quadro_inicial: 0,
        inicio_quadro: 0, fim_quadro: 90,
        destino: { x: 0, y: 0, largura: 1080, altura: 1401 } },
      { id: 'vinheta', tipo: 'vinheta', ordem: 1,
        arquivo: 'midia/vinheta.mp4', fonte_quadro_inicial: 0,
        inicio_quadro: 90, fim_quadro: 240,
        destino: { x: 0, y: 0, largura: 1080, altura: 1920 } },
    ] },
    imagens: new Map(), videos: new Map(),
    arquivo: async () => { throw new Error('sem leitura'); },
  };
  const renderizador = new Renderizador(pacote);
  renderizador.fontes.set('midia/vinheta.mp4', {
    quadro: async (indice) => { pedidos.push(indice); return quadroFonte; },
  });
  assert.equal(await renderizador.quadroDireto(89), null);
  assert.equal(await renderizador.quadroDireto(90), quadroFonte);
  assert.equal(await renderizador.quadroDireto(239), quadroFonte);
  assert.deepEqual(pedidos, [0, 149]);
  // Marca por cima da vinheta devolve a composição ao canvas.
  pacote.linha.camadas.push({ id: 'marca', tipo: 'marca-dagua', ordem: 2,
    arquivo: 'marca.png', inicio_quadro: 90, fim_quadro: 240,
    destino: { x: 900, y: 60, largura: 100, altura: 101 } });
  const comMarca = new Renderizador(pacote);
  comMarca.fontes.set('midia/vinheta.mp4', {
    quadro: async () => quadroFonte });
  assert.equal(await comMarca.quadroDireto(120), null);
});

test('fonte de vídeo encerrada é liberada no avanço da peça', () => {
  const pacote = {
    linha: { duracao_quadros: 240, fundo: '#06132b', camadas: [
      { id: 'cena-a', tipo: 'segmento-video', ordem: 1,
        arquivo: 'midia/a.mp4', inicio_quadro: 0, fim_quadro: 90,
        destino: { x: 0, y: 0, largura: 1080, altura: 1401 } },
      { id: 'cena-b', tipo: 'segmento-video', ordem: 1,
        arquivo: 'midia/b.mp4', inicio_quadro: 90, fim_quadro: 240,
        destino: { x: 0, y: 0, largura: 1080, altura: 1401 } },
    ] },
    imagens: new Map(), videos: new Map(),
    arquivo: async () => { throw new Error('sem leitura'); },
  };
  const renderizador = new Renderizador(pacote);
  const fechadas = [];
  renderizador.fontes.set('midia/a.mp4',
    { fechar: () => fechadas.push('a') });
  renderizador.fontes.set('midia/b.mp4',
    { fechar: () => fechadas.push('b') });
  renderizador.liberarFontesAte(89);
  assert.deepEqual(fechadas, []);
  renderizador.liberarFontesAte(90);
  assert.deepEqual(fechadas, ['a']);
  assert.equal(renderizador.fontes.has('midia/a.mp4'), false);
  assert.equal(renderizador.fontes.has('midia/b.mp4'), true);
});

import { montarTrechosECenasRelatorio, criarMonitorAparelhoRelatorio }
  from '../nucleo.js';

test('relatório por trecho e por cena mede taxa, cena e fases', () => {
  const linha = { camadas: [
    { id: 'cena-a', tipo: 'segmento-video', arquivo: 'midia/a.mp4',
      inicio_quadro: 0, fim_quadro: 180 },
    { id: 'cena-b', tipo: 'fotografia', arquivo: 'midia/b.jpg',
      inicio_quadro: 180, fim_quadro: 300 },
    { id: 'vinheta', tipo: 'vinheta', arquivo: 'midia/vinheta.mp4',
      inicio_quadro: 300, fim_quadro: 360 },
  ] };
  const amostrasVideo = Array.from({ length: 360 }, (_, quadro) => ({
    quadro, chave: quadro % 60 === 0,
    tamanho: quadro < 180 ? 45000 : quadro < 300 ? 62500 : 12500 }));
  const fases = { composicaoMs: 400, primeiraPassagemMs: 100,
    segundaPassagemMs: 200, esperaEscritaMs: 10, retomadaMs: 30 };
  const { trechos, cenas } = montarTrechosECenasRelatorio({
    linha, totalQuadros: 360, amostrasVideo,
    trechosMedidos: [{ inicioQuadro: 0, fimQuadro: 120,
      quadrosRenderizados: 120, paredeMs: 1000,
      taxaSolicitadaPonderada: 30000000 * 120,
      taxaSolicitadaInicioBps: 30000000, taxaSolicitadaFimBps: 30000000,
      fases }],
    cenasMedidas: [{ indice: 0, quadrosRenderizados: 180, paredeMs: 1500,
      taxaSolicitadaPonderada: 30000000 * 180, fases }] });
  assert.equal(trechos.length, 3);
  assert.equal(trechos[0].taxaEntregueMbps, 10.8);
  // Trecho do meio atravessa a troca de cena: metade fácil, metade
  // movimentada, com as duas cenas nomeadas e os quadros de cada uma.
  assert.deepEqual(trechos[1].cenas.map((c) => [c.id, c.quadrosSobrepostos]),
    [['cena-a', 60], ['cena-b', 60]]);
  assert.equal(trechos[1].taxaEntregueMbps, 12.9);
  assert.deepEqual(trechos[2].cenas.map((c) => c.id), ['cena-b', 'vinheta']);
  assert.equal(trechos[0].temposMs.composicaoMs, 400);
  assert.equal(trechos[0].temposMs.retomadaMs, 30);
  assert.equal(trechos[0].temposMs.outroMs, 260);
  assert.equal(trechos[0].quadrosPorSegundo, 120);
  assert.equal(trechos[1].temposMs, null);
  assert.deepEqual(cenas.map((c) => c.taxaEntregueMbps), [10.8, 15, 3]);
  assert.equal(cenas[0].temposMs.primeiraPassagemMs, 100);
  assert.equal(cenas[1].arquivo, 'midia/b.jpg');
});

test('monitor do aparelho registra térmico e memória quando expostos', async () => {
  let callbackPressao = null;
  class PressureObserverFalso {
    constructor(callback) { callbackPressao = callback; }
    async observe() {
      callbackPressao([{ state: 'serious', source: 'cpu', time: 1234 }]);
    }
    disconnect() {}
  }
  const ambiente = {
    PressureObserver: PressureObserverFalso,
    navigator: { hardwareConcurrency: 8, deviceMemory: 8,
      getBattery: async () => ({ level: 0.5, charging: true }),
      storage: { estimate: async () => ({ usage: 1000, quota: 2000 }) } },
    performance: { memory: { usedJSHeapSize: 111, totalJSHeapSize: 222,
        jsHeapSizeLimit: 333 },
      measureUserAgentSpecificMemory: async () => ({ bytes: 444 }) },
  };
  const monitor = criarMonitorAparelhoRelatorio(ambiente);
  monitor.amostrar('inicio', 0, 0);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const resumo = await monitor.finalizar(120, 1000);
  assert.equal(resumo.termicoExposto, true);
  assert.deepEqual(resumo.estadosTermicosObservados, ['serious']);
  assert.equal(resumo.memoriaExposta, true);
  assert.equal(resumo.maiorHeapUsadoBytes, 111);
  assert.equal(resumo.nucleosLogicos, 8);
  const fim = resumo.amostras[resumo.amostras.length - 1];
  assert.equal(fim.momento, 'fim');
  assert.equal(fim.memoria.memoriaPaginaBytes, 444);
  assert.equal(fim.armazenamento.cotaBytes, 2000);
  assert.equal(fim.bateria.nivel, 0.5);
  // Sem nenhuma API exposta, a ausência é nomeada uma única vez
  // no resumo e nenhuma amostra vazia entra no relatório — no
  // aparelho real eram 43 amostras repetindo a ausência.
  const vazio = criarMonitorAparelhoRelatorio({ navigator: {}, performance: {} });
  vazio.amostrar('inicio', 0, 0);
  vazio.amostrar('trecho', 120, 1000);
  const resumoVazio = await vazio.finalizar(240, 2000);
  assert.equal(resumoVazio.termicoExposto, false);
  assert.equal(resumoVazio.memoriaExposta, false);
  assert.deepEqual(resumoVazio.naoExpostoPeloNavegador,
    ['termico', 'memoria', 'bateria', 'armazenamento']);
  assert.deepEqual(resumoVazio.amostras, []);
});

test('relatório nomeia o caminho direto por cena, com o motivo do canvas', async () => {
  const quadroFonte = { displayWidth: 1080, displayHeight: 1920,
    codedWidth: 1080, codedHeight: 1920, rotation: 0 };
  const pacote = {
    linha: { duracao_quadros: 240, fundo: '#06132b', camadas: [
      { id: 'vinheta', tipo: 'vinheta', ordem: 1,
        arquivo: 'midia/vinheta.mp4', fonte_quadro_inicial: 0,
        inicio_quadro: 90, fim_quadro: 240,
        destino: { x: 0, y: 0, largura: 1080, altura: 1920 } },
    ] },
    imagens: new Map(), videos: new Map(),
    arquivo: async () => { throw new Error('sem leitura'); },
  };
  const { Renderizador } = await import('../nucleo.js');
  const renderizador = new Renderizador(pacote);
  renderizador.fontes.set('midia/vinheta.mp4', {
    quadro: async () => quadroFonte });
  const direto = await renderizador.quadroDiretoDetalhado(120);
  assert.equal(direto.motivo, 'direto');
  assert.equal(direto.quadroFonte, quadroFonte);
  pacote.linha.camadas.push({ id: 'marca', tipo: 'marca-dagua', ordem: 2,
    arquivo: 'marca.png', inicio_quadro: 90, fim_quadro: 240,
    destino: { x: 900, y: 60, largura: 100, altura: 101 } });
  const comMarca = new Renderizador(pacote);
  comMarca.fontes.set('midia/vinheta.mp4', {
    quadro: async () => quadroFonte });
  const detalhe = await comMarca.quadroDiretoDetalhado(120);
  assert.equal(detalhe.quadroFonte, null);
  assert.equal(detalhe.motivo, 'outras-camadas-ativas');
  assert.deepEqual(detalhe.camadasAtivas.map((c) => c.tipo),
    ['vinheta', 'marca-dagua']);
  const { cenas } = montarTrechosECenasRelatorio({
    linha: pacote.linha, totalQuadros: 240,
    amostrasVideo: Array.from({ length: 240 }, (_, quadro) => ({
      quadro, chave: quadro % 60 === 0, tamanho: 45000 })),
    cenasMedidas: [{ indice: 0, quadrosRenderizados: 90, paredeMs: 900,
        taxaSolicitadaPonderada: 30000000 * 90,
        caminhoDiretoQuadros: 0, caminhoCanvasQuadros: 90,
        motivosCanvas: { 'camada-nao-vinheta': 90 },
        fases: { composicaoMs: 300, primeiraPassagemMs: 300,
          segundaPassagemMs: 0, esperaEscritaMs: 0, retomadaMs: 0 } },
      { indice: 1, quadrosRenderizados: 150, paredeMs: 1000,
        taxaSolicitadaPonderada: 20000000 * 150,
        caminhoDiretoQuadros: 150, caminhoCanvasQuadros: 0,
        motivosCanvas: {},
        fases: { composicaoMs: 300, primeiraPassagemMs: 300,
          segundaPassagemMs: 0, esperaEscritaMs: 0, retomadaMs: 0 } }] });
  const vinhetaCena = cenas.find((cena) => cena.tipo === 'vinheta');
  assert.equal(vinhetaCena.caminho.predominante, 'direto');
  assert.equal(vinhetaCena.caminho.diretoQuadros, 150);
  assert.equal(vinhetaCena.caminho.canvasQuadros, 0);
  assert.deepEqual(vinhetaCena.caminho.motivosCanvas, {});
});

test('prévia na tela não desvia a vinheta do caminho direto', async () => {
  // Prévia e codificação independentes em qualquer peça: com a
  // prévia ligada, os quadros de prévia da vinheta desenham no
  // canvas só para a tela e quem entra no codificador é o quadro
  // direto, como nos demais quadros dela — a vinheta inteira pelo
  // mesmo caminho de pixel, sem quadro avulso pelo RGB do canvas.
  const quadroFonteVinheta = { displayWidth: 1080, displayHeight: 1920,
    codedWidth: 1080, codedHeight: 1920, rotation: 0 };
  const codificados = [];
  let instanciasVideo = 0;
  class VideoEncoderSimulado {
    static async isConfigSupported(config) { return { supported: true, config }; }
    constructor({ output }) {
      this.output = output; this.encodeQueueSize = 0;
      this.instancia = instanciasVideo++;
    }
    configure() {}
    encode(quadro, { keyFrame }) {
      codificados.push({ instancia: this.instancia,
        quadro: Math.round(quadro.timestamp * 30 / 1000000),
        fonte: quadro.fonte });
      const dados = new Uint8Array(45000);
      this.output({ byteLength: dados.length, timestamp: quadro.timestamp,
        type: keyFrame ? 'key' : 'delta',
        copyTo: (destino) => destino.set(dados) },
      { decoderConfig: { description: new Uint8Array(
        [1, 0x64, 0, 0x34, 0xff, 0xe1, 0, 0, 1, 0, 0]) } });
    }
    async flush() {}
    close() {}
  }
  class AudioEncoderSimulado {
    static async isConfigSupported(config) { return { supported: true, config }; }
    constructor({ output }) { this.output = output; this.encodeQueueSize = 0; }
    configure() {}
    encode() {}
    async flush() {
      const dados = new Uint8Array(48000);
      this.output({ byteLength: dados.length, timestamp: 0,
        duration: 3000000, copyTo: (destino) => destino.set(dados) },
      { decoderConfig: { description: new Uint8Array([0x11, 0x90]) } });
    }
    close() {}
  }
  const anteriores = {};
  for (const nome of ['VideoEncoder', 'AudioEncoder', 'AudioData',
    'VideoFrame', 'OffscreenCanvas']) anteriores[nome] = globalThis[nome];
  globalThis.VideoEncoder = VideoEncoderSimulado;
  globalThis.AudioEncoder = AudioEncoderSimulado;
  globalThis.AudioData = class {
    constructor(opcoes) { Object.assign(this, opcoes); } close() {} };
  globalThis.VideoFrame = class {
    constructor(fonte, opcoes) { this.fonte = fonte; Object.assign(this, opcoes); }
    close() {} };
  globalThis.OffscreenCanvas = canvasSimulado();
  try {
    const amostras = 48000 * 3;
    const wav = new Uint8Array(44 + amostras * 4);
    const vista = new DataView(wav.buffer);
    const texto = (pos, valor) => wav.set(new TextEncoder().encode(valor), pos);
    texto(0, 'RIFF'); texto(8, 'WAVE'); texto(12, 'fmt '); texto(36, 'data');
    vista.setUint32(16, 16, true); vista.setUint16(20, 1, true);
    vista.setUint16(22, 2, true); vista.setUint32(24, 48000, true);
    vista.setUint16(34, 16, true); vista.setUint32(40, amostras * 4, true);
    const pacote = {
      manifesto: { pacote_id: 'teste', hash_pacote: 'a'.repeat(64),
        producao: { portal: 'municipios-bahia', manchete: 'Teste',
          slug: 'teste-previa-vinheta', hash_montagem: 'b'.repeat(64) } },
      linha: { duracao_quadros: 90, fim_narracao_quadro: 60,
        audio: { arquivo: 'audio/audio-master.wav' },
        camadas: [
          { id: 'cena', tipo: 'segmento-video', ordem: 1,
            arquivo: 'midia/segmento-001.mp4', fonte_quadro_inicial: 0,
            inicio_quadro: 0, fim_quadro: 60,
            destino: { x: 0, y: 0, largura: 1080, altura: 1401 } },
          { id: 'vinheta', tipo: 'vinheta', ordem: 1,
            arquivo: 'midia/vinheta.mp4', fonte_quadro_inicial: 0,
            inicio_quadro: 60, fim_quadro: 90,
            destino: { x: 0, y: 0, largura: 1080, altura: 1920 } },
        ] },
      arquivo: async () => new Blob([wav]),
    };
    const desenhados = [];
    const previas = [];
    const renderizador = {
      desenhar: async (_ctx, quadro) => { desenhados.push(quadro); },
      quadroDireto: async (quadro) =>
        quadro >= 60 ? quadroFonteVinheta : null,
      quadroDiretoDetalhado: async (quadro) => quadro >= 60
        ? { quadroFonte: quadroFonteVinheta, motivo: 'direto' }
        : { quadroFonte: null, motivo: 'camada-nao-vinheta' },
    };
    const registroSegmentos = [];
    const resultado = await renderizarPacote(pacote, renderizador, {
      codificarSegmento: codificadorSegmentoSimulado(
        { registro: registroSegmentos }),
      aoQuadro: (_canvas, quadro) => { previas.push(quadro); } });
    // Prévia atualizou uma vez por segundo e no último quadro,
    // inclusive dentro da vinheta.
    assert.deepEqual(previas, [0, 30, 60, 89]);
    // A vinheta andou pelo caminho direto também nos quadros de
    // prévia: desenhar compôs só os quadros da cena, e a prévia
    // atualizou dentro da vinheta pelo quadro composto.
    assert.ok(desenhados.every((quadro) => quadro < 60));
    // Segmentos entregues ao codificador com os quadros brutos da
    // composição; a vinheta andou pelo caminho direto nos 30
    // quadros dela, prévia incluída.
    assert.equal(registroSegmentos.reduce(
      (t, r) => t + r.totalQuadros, 0), 90);
    const vinhetaCena = resultado.relatorio.renderizacao.cenas
      .find((cena) => cena.tipo === 'vinheta');
    assert.equal(vinhetaCena.caminho.diretoQuadros, 30);
    assert.equal(vinhetaCena.caminho.canvasQuadros, 0);
    assert.deepEqual(vinhetaCena.caminho.motivosCanvas, {});
    assert.deepEqual(
      resultado.relatorio.renderizacao.taxaVideo.faixaVigenteMbps,
      [10, 12]);
  } finally {
    for (const [nome, valor] of Object.entries(anteriores)) {
      if (valor === undefined) delete globalThis[nome];
      else globalThis[nome] = valor;
    }
  }
});

import { PRESETS_SAIDA, PRESET_PADRAO, presetSaida, estimarBytesSaida,
  metadadosDescritivosPacote, origemMaterialPacote,
  formatoComMaterialMaior } from '../nucleo.js';

test('tabela única de presets declara Full HD e 4K', () => {
  assert.equal(PRESET_PADRAO, 'full-hd');
  assert.deepEqual(Object.keys(PRESETS_SAIDA), ['full-hd', '4k']);
  const fullHd = presetSaida();
  assert.equal(fullHd.nome, 'Full HD');
  assert.deepEqual([fullHd.largura, fullHd.altura], [1080, 1920]);
  assert.deepEqual([fullHd.taxaVideoMinimaMbps,
    fullHd.taxaVideoMaximaMbps, fullHd.taxaVideoAlvoMbps], [10, 12, 11]);
  assert.equal(fullHd.contratoBps, 11000000);
  assert.equal(fullHd.taxaSolicitadaBps, Math.round(11000000 / 0.984));
  assert.equal(fullHd.nivelX264, '5.0');
  const quatroK = presetSaida('4k');
  assert.equal(quatroK.nome, '4K');
  assert.deepEqual([quatroK.largura, quatroK.altura, quatroK.escala],
    [2160, 3840, 2]);
  assert.deepEqual([quatroK.taxaVideoMinimaMbps,
    quatroK.taxaVideoMaximaMbps, quatroK.taxaVideoAlvoMbps], [35, 45, 40]);
  assert.equal(quatroK.quadrosPorSegundo, 30);
  assert.ok(estimarBytesSaida(60, '4k') > 295000000 &&
    estimarBytesSaida(60, '4k') < 310000000);
  assert.ok(estimarBytesSaida(60, 'full-hd') < 90 * 1048576);
  assert.throws(() => presetSaida('8k'),
    (erro) => erro.defeitos[0].item === 'qualidade de saída');
});

test('codificador por preset: contrato, nível e segmento declarados', () => {
  const quatroK = presetSaida('4k');
  assert.equal(quatroK.contratoBps, 40000000);
  assert.equal(quatroK.taxaSolicitadaBps, Math.round(40000000 / 0.983));
  assert.equal(quatroK.nivelX264, '5.1');
  assert.equal(quatroK.quadrosPorSegmento, 30);
  assert.equal(quatroK.quadrosPorParte, 5);
  const fullHd = presetSaida('full-hd');
  assert.equal(fullHd.quadrosPorSegmento, 60);
  assert.equal(fullHd.quadrosPorParte, 30);
  assert.equal(fullHd.toleranciaFracao, 0.05);
});

test('metadados descritivos nascem do pacote, com autor do portal', () => {
  const declarado = metadadosDescritivosPacote({ manifesto: {
    producao: { portal: 'municipios-bahia', manchete: 'Manchete' },
    metadados: { autor: 'Municípios Bahia', titulo: 'Título declarado',
      descricao: 'Descrição declarada.' } } });
  assert.equal(declarado.autor, 'Municípios Bahia');
  assert.equal(declarado.titulo, 'Título declarado');
  assert.equal(declarado.origem.descricao, 'declarada-no-pacote');
  const antigo = metadadosDescritivosPacote({
    manifesto: { versao_formato: '1.2',
      producao: { portal: 'municipios-bahia', manchete: 'Manchete antiga' } },
    textos: { materia: 'Manchete antiga\nSubtítulo do fato.\n' +
      'Abertura da matéria com o essencial.' } });
  assert.equal(antigo.autor, 'Municípios Bahia');
  assert.equal(antigo.titulo, 'Manchete antiga');
  assert.match(antigo.descricao, /Subtítulo do fato/);
  assert.equal(origemMaterialPacote(
    { versao_formato: '1.2' }, '4k'),
    'material do pacote em 1080, ampliação na renderização');
  assert.equal(origemMaterialPacote(
    { versao_formato: '1.3' }, '4k'),
    'material do pacote em resolução maior');
  assert.equal(formatoComMaterialMaior({ versao_formato: '1.3' }), true);
  assert.equal(formatoComMaterialMaior({ versao_formato: '1.2' }), false);
});

test('manifesto 1.3 declara presets e metadados e vale', () => {
  const manifesto = manifestoCompleto();
  manifesto.versao_formato = '1.3';
  manifesto.versao_minima_aplicativo = VERSAO_APLICATIVO;
  manifesto.saida = { video_codec: 'h264', presets: ['full-hd', '4k'],
    quadros_por_segundo: 30, espaco_cor: 'bt709-limitado',
    audio_codec: 'aac', audio_canais: 2, audio_dual_mono: true,
    audio_amostragem_hz: 48000, audio_taxa_kbps: 128 };
  manifesto.metadados = { autor: 'Municípios Bahia',
    titulo: 'Manchete da pauta de teste',
    descricao: 'Descrição factual.' };
  assert.deepEqual(validarManifesto(manifesto), []);
  manifesto.saida.presets = ['8k'];
  assert.ok(validarManifesto(manifesto).some((d) =>
    d.item === 'presets declarados do pacote'));
});

test('MP4 em 4K fecha na faixa, com metadados verdadeiros lidos de volta', async () => {
  const { bytes, montagem, metadados } = await montarMp4Sintetico(
    { preset: '4k', bytesPorQuadro: 160000 });
  const analise = analisarMoovCompleto(bytes.subarray(
    montagem.inicioMoov, montagem.inicioMoov + montagem.bytesMoov));
  assert.equal(analise.video.largura, 2160);
  assert.equal(analise.video.altura, 3840);
  assert.equal(analise.video.nivelCodec, 5.2);
  assert.equal(analise.metadadosDescritivos.autor, 'Municípios Bahia');
  assert.equal(analise.metadadosDescritivos.titulo, 'Manchete sintética');
  assert.equal(analise.metadadosDescritivos.comentario, '4K');
  assert.equal(analise.metadadosDescritivos.criadoEm,
    '2026-12-23T22:00:00.000Z');
  assert.equal(analise.cabecalhoFilme.criadoEm,
    analise.metadadosDescritivos.criadoEm);
  assert.equal(analise.cabecalhoFilme.modificadoEm,
    analise.metadadosDescritivos.criadoEm);
  assert.equal(analise.audio.idioma, 'por');
  const conferencia = await conferirArquivoGerado(
    new Blob([bytes], { type: 'video/mp4' }),
    { duracaoQuadros: 90, preset: '4k', metadados });
  assert.deepEqual(conferencia.defeitos, []);
  assert.equal(conferencia.especificacoes.preset.nome, '4K');
  assert.ok(conferencia.especificacoes.video.taxaMbps >= 35 &&
    conferencia.especificacoes.video.taxaMbps <= 45);
  assert.equal(conferencia.especificacoes.metadados.autor,
    'Municípios Bahia');
  // A mesma peça conferida como Full HD reprova nomeando a faixa.
  const trocada = await conferirArquivoGerado(
    new Blob([bytes], { type: 'video/mp4' }),
    { duracaoQuadros: 90, preset: 'full-hd', metadados });
  assert.ok(trocada.defeitos.some((d) => d.item === 'Taxa de vídeo'));
});

test('composição em 4K desenha no dobro, estáticas no tamanho do destino', async () => {
  const escalas = [];
  const canvases = [];
  class CanvasFalso {
    constructor(largura, altura) {
      this.width = largura; this.height = altura;
      canvases.push([largura, altura]);
      this.ctx = { imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high', globalAlpha: 1, fillStyle: null,
        save() {}, restore() {}, beginPath() {}, rect() {}, clip() {},
        fillRect() {}, scale: (x, y) => escalas.push([x, y]),
        createLinearGradient: () => ({ addColorStop() {} }),
        drawImage() {} };
    }
    getContext() { return this.ctx; }
  }
  const anterior = globalThis.OffscreenCanvas;
  globalThis.OffscreenCanvas = CanvasFalso;
  try {
    const pacote = {
      linha: { duracao_quadros: 30, fundo: '#06132b', camadas: [
        { id: 'foto', tipo: 'foto-inferior', ordem: 1, arquivo: 'foto.jpg',
          inicio_quadro: 0, fim_quadro: 30,
          destino: { x: 0, y: 1401, largura: 1080, altura: 519 } },
      ] },
      imagens: new Map([['foto.jpg', { width: 2160, height: 1038 }]]),
      videos: new Map(),
      arquivo: async () => { throw new Error('sem leitura'); },
    };
    const renderizador = new Renderizador(pacote);
    const copias = [];
    const ctx = { imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high', globalAlpha: 1,
      globalCompositeOperation: 'source-over', fillStyle: null,
      save() {}, restore() {}, beginPath() {}, rect() {}, clip() {},
      fillRect() {}, scale: (x, y) => escalas.push([x, y]),
      createLinearGradient: () => ({ addColorStop() {} }),
      drawImage: (fonte, ...args) => copias.push([fonte, ...args]) };
    await renderizador.desenhar(ctx, 0, '4k');
    assert.deepEqual(canvases, [[2160, 1038]]);
    assert.ok(escalas.some(([x, y]) => x === 2 && y === 2));
    assert.deepEqual(copias[0].slice(1), [0, 1401, 1080, 519]);
    await renderizador.desenhar(ctx, 0, 'full-hd');
    assert.deepEqual(canvases[1], [1080, 519]);
  } finally {
    if (anterior === undefined) delete globalThis.OffscreenCanvas;
    else globalThis.OffscreenCanvas = anterior;
  }
});

test('vinheta direta só no tamanho exato do preset', async () => {
  const pacote = {
    linha: { duracao_quadros: 240, fundo: '#06132b', camadas: [
      { id: 'vinheta', tipo: 'vinheta', ordem: 1,
        arquivo: 'midia/vinheta.mp4', fonte_quadro_inicial: 0,
        inicio_quadro: 0, fim_quadro: 240,
        destino: { x: 0, y: 0, largura: 1080, altura: 1920 } },
    ] },
    imagens: new Map(), videos: new Map(),
    arquivo: async () => { throw new Error('sem leitura'); },
  };
  const renderizador = new Renderizador(pacote);
  const fonte1080 = { displayWidth: 1080, displayHeight: 1920,
    codedWidth: 1080, codedHeight: 1920, rotation: 0 };
  renderizador.fontes.set('midia/vinheta.mp4',
    { quadro: async () => fonte1080 });
  assert.equal(await renderizador.quadroDireto(10, 'full-hd'), fonte1080);
  const detalhe = await renderizador.quadroDiretoDetalhado(10, '4k');
  assert.equal(detalhe.quadroFonte, null);
  assert.equal(detalhe.motivo, 'fonte-diferente-do-quadro-cheio');
  assert.deepEqual(detalhe.esperado, { largura: 2160, altura: 3840 });
  const fonte4k = { displayWidth: 2160, displayHeight: 3840,
    codedWidth: 2160, codedHeight: 3840, rotation: 0 };
  renderizador.fontes.set('midia/vinheta.mp4',
    { quadro: async () => fonte4k });
  assert.equal(await renderizador.quadroDireto(10, '4k'), fonte4k);
});

test('codificador que recusa o 4K nomeia a recusa e a rota, sem trocar a qualidade', async () => {
  const anteriores = {};
  for (const nome of ['AudioEncoder', 'AudioData', 'OffscreenCanvas']) {
    anteriores[nome] = globalThis[nome];
  }
  globalThis.AudioEncoder = class {
    static async isConfigSupported(config) {
      return { supported: true, config };
    }
    constructor() {}
    configure() {}
    encode() {}
    async flush() {}
    close() {}
  };
  globalThis.AudioData = class {
    constructor(opcoes) { Object.assign(this, opcoes); } close() {} };
  globalThis.OffscreenCanvas = canvasSimulado();
  try {
    const amostras = 90 * 1600;
    const wav = new Uint8Array(44 + amostras * 4);
    const vista = new DataView(wav.buffer);
    const texto = (pos, valor) => wav.set(new TextEncoder().encode(valor), pos);
    texto(0, 'RIFF'); texto(8, 'WAVE'); texto(12, 'fmt '); texto(36, 'data');
    vista.setUint32(16, 16, true); vista.setUint16(20, 1, true);
    vista.setUint16(22, 2, true); vista.setUint32(24, 48000, true);
    vista.setUint16(34, 16, true); vista.setUint32(40, amostras * 4, true);
    const pacote = {
      manifesto: { pacote_id: 'teste-4k', hash_pacote: 'a'.repeat(64),
        versao_formato: '1.2',
        producao: { portal: 'municipios-bahia', manchete: 'Teste',
          slug: 'teste-4k', hash_montagem: 'b'.repeat(64) } },
      linha: { duracao_quadros: 90,
        audio: { arquivo: 'audio/audio-master.wav' } },
      textos: { materia: 'Teste\nAbertura.', legenda: 'Legenda.' },
      arquivo: async () => new Blob([wav]),
    };
    const recusa = async () => {
      const erro = new Error('recusa nomeada');
      erro.defeitos = [{ item: 'passagem 1 do x264 em 4K',
        medido: 'codificador respondeu 1',
        vigente: 'passagem concluída com o orçamento solicitado',
        rota: 'renderizar em Full HD' }];
      throw erro;
    };
    await assert.rejects(
      () => renderizarPacote(pacote, { desenhar: async () => {} },
        { preset: '4k', codificarSegmento: recusa }),
      (erro) => erro.defeitos &&
        erro.defeitos[0].item === 'passagem 1 do x264 em 4K' &&
        erro.defeitos[0].rota === 'renderizar em Full HD');
    await assert.rejects(
      () => renderizarPacote(pacote, { desenhar: async () => {} },
        { preset: '4k', retomada: { preset: 'full-hd',
            reservaMoovBytes: 1000, hashPacote: 'a'.repeat(64),
            totalQuadros: 90, proximoQuadro: 30 } }),
      (erro) => erro.defeitos &&
        erro.defeitos[0].item === 'ponto de retomada em outra qualidade');
  } finally {
    for (const [nome, valor] of Object.entries(anteriores)) {
      if (valor === undefined) delete globalThis[nome];
      else globalThis[nome] = valor;
    }
  }
});

test('renderização em 4K fecha na faixa e o histórico guarda a qualidade', async () => {
  const anteriores = {};
  for (const nome of ['VideoEncoder', 'AudioEncoder', 'AudioData',
    'VideoFrame', 'OffscreenCanvas']) anteriores[nome] = globalThis[nome];
  const configs = [];
  globalThis.VideoEncoder = class {
    static async isConfigSupported(config) {
      return { supported: true, config };
    }
    constructor({ output }) {
      this.output = output; this.encodeQueueSize = 0;
    }
    configure(config) { this.config = config; configs.push(config); }
    encode(quadro, { keyFrame }) {
      const bytes = Math.round(this.config.bitrate * 0.35 / 30 / 8);
      const dados = new Uint8Array(bytes);
      this.output({ byteLength: bytes, timestamp: quadro.timestamp,
        type: keyFrame ? 'key' : 'delta',
        copyTo: (destino) => destino.set(dados) },
      { decoderConfig: { description: new Uint8Array(
          [1, 0x64, 0, 0x34, 0xff, 0xe1, 0, 0, 1, 0, 0]) } });
    }
    async flush() {}
    close() {}
  };
  globalThis.AudioEncoder = class {
    static async isConfigSupported(config) {
      return { supported: true, config };
    }
    constructor({ output }) {
      this.output = output; this.encodeQueueSize = 0; this.amostras = 0;
    }
    configure(config) { this.config = config; }
    encode(dados) { this.amostras += dados.numberOfFrames; }
    async flush() {
      const bytes = Math.round(this.amostras / 48000 * 16000);
      const dados = new Uint8Array(bytes);
      this.output({ byteLength: bytes, timestamp: 0,
        duration: this.amostras / 48000 * 1000000,
        copyTo: (destino) => destino.set(dados) },
      { decoderConfig: { description: new Uint8Array([0x11, 0x90]) } });
    }
    close() {}
  };
  globalThis.AudioData = class {
    constructor(opcoes) { Object.assign(this, opcoes); } close() {}
  };
  globalThis.VideoFrame = class {
    constructor(_canvas, opcoes) { Object.assign(this, opcoes); } close() {}
  };
  globalThis.OffscreenCanvas = canvasSimulado();
  try {
    const totalQuadros = 180;
    const amostras = totalQuadros * 1600;
    const wav = new Uint8Array(44 + amostras * 4);
    const vista = new DataView(wav.buffer);
    const texto = (pos, valor) => wav.set(new TextEncoder().encode(valor), pos);
    texto(0, 'RIFF'); texto(8, 'WAVE'); texto(12, 'fmt '); texto(36, 'data');
    vista.setUint32(16, 16, true); vista.setUint16(20, 1, true);
    vista.setUint16(22, 2, true); vista.setUint32(24, 48000, true);
    vista.setUint16(34, 16, true); vista.setUint32(40, amostras * 4, true);
    const pacote = {
      manifesto: { pacote_id: 'teste-4k-render',
        hash_pacote: 'c'.repeat(64), versao_formato: '1.2',
        producao: { portal: 'municipios-bahia',
          manchete: 'Manchete em 4K', slug: 'teste-4k-render',
          hash_montagem: 'd'.repeat(64) } },
      linha: { duracao_quadros: totalQuadros,
        audio: { arquivo: 'audio/audio-master.wav' } },
      textos: { materia: 'Manchete em 4K\nSubtítulo do fato.\nAbertura.',
        legenda: 'Legenda.' },
      arquivo: async () => new Blob([wav]),
    };
    const desenhados = [];
    const registroSegmentos = [];
    const resultado = await renderizarPacote(pacote, {
      desenhar: async (_ctx, _quadro, preset) => {
        desenhados.push(preset && preset.id);
      },
    }, { preset: '4k',
      codificarSegmento: codificadorSegmentoSimulado(
        { registro: registroSegmentos }) });
    assert.equal(registroSegmentos.length, totalQuadros / 30);
    assert.ok(registroSegmentos.every((r) => r.preset === '4k' &&
      r.taxaSolicitadaBps === Math.round(40000000 / 0.983)));
    assert.equal(resultado.relatorio.renderizacao.taxaVideo.contratoBps,
      40000000);
    assert.ok(Math.abs(
      resultado.relatorio.renderizacao.taxaVideo.entregueMbps - 40) < 0.5);
    assert.ok(desenhados.length && desenhados.every((id) => id === '4k'));
    assert.equal(resultado.relatorio.preset.nome, '4K');
    assert.equal(resultado.relatorio.pacote.origemMaterial,
      'material do pacote em 1080, ampliação na renderização');
    assert.equal(resultado.relatorio.conferenciaAprovada, true,
      JSON.stringify(resultado.relatorio.defeitos));
    assert.equal(resultado.relatorio.especificacoes.video.largura, 2160);
    assert.ok(resultado.relatorio.especificacoes.video.taxaMbps >= 35 &&
      resultado.relatorio.especificacoes.video.taxaMbps <= 45);
    assert.equal(resultado.relatorio.metadados.lidosDoArquivo.autor,
      'Municípios Bahia');
    const registro = aplicarRenderizacaoHistorico(
      montarRegistroHistorico({ manifesto: {
          hash_pacote: 'c'.repeat(64),
          producao: { manchete: 'Manchete em 4K',
            portal: 'municipios-bahia', slug: 'teste-4k-render' } },
        textos: pacote.textos }),
      resultado.relatorio, resultado.arquivo);
    assert.deepEqual(registro.ultimaRenderizacao.qualidade,
      { id: '4k', nome: '4K' });
  } finally {
    for (const [nome, valor] of Object.entries(anteriores)) {
      if (valor === undefined) delete globalThis[nome];
      else globalThis[nome] = valor;
    }
  }
});

import { amostrasTextoMetadados, metadadosDescritivosPacote as descritivosPacoteMeta } from '../nucleo.js';

test('metadados completos do pacote são lidos e ausências nomeadas', () => {
  const completo = descritivosPacoteMeta({ manifesto: {
    producao: { portal: 'municipios-bahia', manchete: 'Manchete' },
    metadados: { autor: 'Municípios Bahia', titulo: 'Manchete',
      titulo_ordenacao: 'Manchete', autor_colecao: 'Municípios Bahia',
      autor_ordenacao: 'Municípios Bahia', colecao: 'Municípios Bahia',
      editoria: 'Política', categoria: 'Redes sociais',
      palavras_chave: ['#municipiosbahia', '#natal', '#politica',
        '#redessociais', '#polarizacao'],
      descricao: 'Resumo.\n#municipiosbahia #natal #politica ' +
        '#redessociais #polarizacao',
      descricao_longa: 'Matéria inteira.\n@municipiosba\n' +
        '#municipiosbahia #natal #politica #redessociais #polarizacao',
      idioma: 'pt-BR', genero: 'jornalismo',
      copyright: 'Municípios Bahia',
      url: 'https://www.instagram.com/municipiosba',
      identificador: 'pauta · 2026-12-24',
      perfis_e_creditos: '@municipiosba', formato: 'microvídeo',
      capas: ['cartazes/cartaz-feed.png', 'cartazes/cartaz-stories.png'],
      legenda_embbutida: { idioma: 'pt-BR', frases: [
        { inicio: 0.5, fim: 1.5, texto: 'Frase falada.' }] },
      capitulos: [{ inicio: 0, fim: 3, nome: 'Abertura' }] } } });
  assert.deepEqual(completo.palavrasChave,
    ['#municipiosbahia', '#natal', '#politica', '#redessociais',
      '#polarizacao']);
  assert.deepEqual(completo.ausentes, ['local do fato']);
  const antigo = descritivosPacoteMeta({ manifesto: {
    producao: { portal: 'municipios-bahia', manchete: 'Antiga' } },
    textos: { materia: 'Antiga\nSubtítulo.\nAbertura.' } });
  assert.ok(antigo.ausentes.includes('palavras-chave'));
  assert.ok(antigo.ausentes.includes('capas'));
  assert.ok(antigo.ausentes.includes('legenda embutida'));
});

test('validação nomeia hashtags, legenda, capítulos e capas inválidos', () => {
  const manifesto = manifestoCompleto();
  manifesto.metadados = { autor: 'Municípios Bahia', titulo: 'Título',
    descricao: 'Descrição.',
    palavras_chave: ['#Um', '#dois'],
    legenda_embbutida: { idioma: 'pt-BR', frases: [
      { inicio: 2, fim: 1, texto: 'Invertida.' }] },
    capitulos: [{ inicio: 1, fim: 2, nome: 'Tarde' }],
    capas: ['cartazes/outro.png'] };
  const defeitos = validarManifesto(manifesto);
  for (const item of ['metadados.palavras_chave',
    'metadados.legenda_embbutida', 'metadados.capitulos',
    'metadados.capas']) {
    assert.ok(defeitos.some((d) => d.item === item), item);
  }
});

test('amostras de texto cobrem a peça com vazios nos intervalos', () => {
  const texto = amostrasTextoMetadados({
    legendaEmbutida: { frases: [
      { inicio: 1, fim: 2, texto: 'Fala.' }] },
    capitulos: [{ inicio: 0, fim: 1.5, nome: 'Abertura' },
      { inicio: 1.5, fim: 3, nome: 'Fecho' }] }, 3);
  assert.deepEqual(texto.legenda.map((a) => a.texto), ['', 'Fala.', '']);
  assert.deepEqual(texto.capitulos.map((a) => a.texto),
    ['Abertura', 'Fecho']);
  assert.equal(texto.legenda.reduce((s, a) => s + a.duracaoMs, 0), 3000);
});

async function montarMp4MetadadosCompletos(preset) {
  const partes = [];
  let tamanho = 0;
  const criadoEm = '2026-12-24T19:00:00.000Z';
  const capaFeed = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
  const capaStories = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 4, 5, 0xff, 0xd9]);
  const metadados = montarMetadadosArquivo({
    autor: 'Municípios Bahia', titulo: 'Manchete sintética',
    tituloOrdenacao: 'Manchete sintética',
    autorColecao: 'Municípios Bahia', autorOrdenacao: 'Municípios Bahia',
    colecao: 'Municípios Bahia', editoria: 'Política',
    categoria: 'Redes sociais',
    palavrasChave: ['#municipiosbahia', '#natal', '#politica',
      '#redessociais', '#polarizacao'],
    descricao: 'Resumo factual.\n#municipiosbahia #natal #politica ' +
      '#redessociais #polarizacao',
    descricaoLonga: 'Matéria inteira da pauta sintética.\n@municipiosba\n' +
      '#municipiosbahia #natal #politica #redessociais #polarizacao',
    idioma: 'pt-BR', genero: 'jornalismo', copyright: 'Municípios Bahia',
    url: 'https://www.instagram.com/municipiosba',
    identificador: 'pauta-sintetica · 2026-12-24',
    localDoFato: 'Camaçari, BA', perfisECreditos: '@municipiosba',
    formato: 'microvídeo', ausentes: [],
    capas: [
      { caminho: 'cartazes/cartaz-feed.png', campo: 'feed',
        tipo: 'image/jpeg', largura: 768, altura: 960, bytes: capaFeed },
      { caminho: 'cartazes/cartaz-stories.png', campo: 'stories',
        tipo: 'image/jpeg', largura: 540, altura: 960,
        bytes: capaStories }],
    legendaEmbutida: { idioma: 'pt-BR', frases: [
      { inicio: 0.5, fim: 1.5, texto: 'Primeira frase falada.' },
      { inicio: 1.5, fim: 2.5, texto: 'Segunda frase falada.' }] },
    capitulos: [{ inicio: 0, fim: 1.5, nome: 'Abertura' },
      { inicio: 1.5, fim: 3, nome: 'Fecho' }],
  }, preset, criadoEm);
  const montador = new MontadorMp4(async (posicao, bytes) => {
    partes.push([posicao, bytes]);
    tamanho = Math.max(tamanho, posicao + bytes.length);
  }, { preset, metadados, criadoEm, duracaoQuadros: 90 });
  await montador.iniciar();
  montador.video.avcC = new Uint8Array([1, 0x64, 0, 0x34, 0xff, 0xe1, 0, 0, 1, 0, 0]);
  montador.audio.primingAmostras = 1024;
  const bytesPorQuadro = preset === '4k' ? 160000 : 45833;
  for (let quadro = 0; quadro < 90; quadro++) {
    montador.adicionarVideo(new Uint8Array(bytesPorQuadro), quadro,
      quadro % 60 === 0);
  }
  for (let i = 0; i < Math.ceil(90 * 1600 / 1024) + 1; i++) {
    montador.adicionarAudio(new Uint8Array(341), 1024);
  }
  const montagem = await montador.finalizar(90);
  const bytes = new Uint8Array(tamanho);
  for (const [posicao, parte] of partes) bytes.set(parte, posicao);
  return { bytes, montagem, metadados };
}

test('MP4 carrega metadados completos nas três famílias, capa, legenda e capítulos', async () => {
  for (const preset of ['full-hd', '4k']) {
    const { bytes, montagem, metadados } =
      await montarMp4MetadadosCompletos(preset);
    const conferencia = await conferirArquivoGerado(
      new Blob([bytes], { type: 'video/mp4' }),
      { duracaoQuadros: 90, preset, metadados });
    assert.deepEqual(conferencia.defeitos, [], preset);
    const lidos = conferencia.especificacoes.metadados;
    assert.deepEqual(lidos.palavrasChave,
      ['#municipiosbahia', '#natal', '#politica', '#redessociais',
        '#polarizacao']);
    assert.equal(lidos.editoria, 'Política');
    assert.equal(lidos.categoria, 'Redes sociais');
    assert.equal(lidos.url, 'https://www.instagram.com/municipiosba');
    assert.equal(lidos.localDoFato, 'Camaçari, BA');
    assert.equal(lidos.capas.length, 2);
    assert.equal(lidos.quicktime.keywords,
      '#municipiosbahia #natal #politica #redessociais #polarizacao');
    assert.equal(lidos.quicktime['location.name'], 'Camaçari, BA');
    assert.deepEqual(lidos.tresGpp.palavrasChave, lidos.palavrasChave);
    assert.deepEqual(lidos.legendaEmbutida.map((f) => f.texto),
      ['Primeira frase falada.', 'Segunda frase falada.']);
    assert.deepEqual(lidos.capitulos.map((c) => c.nome),
      ['Abertura', 'Fecho']);
    assert.deepEqual(lidos.capitulosChpl.map((c) => c.nome),
      ['Abertura', 'Fecho']);
    assert.deepEqual(lidos.ausentes, []);
    const analise = conferencia.analise;
    assert.equal(analise.legenda.formato, 'tx3g');
    assert.equal(analise.legenda.idioma, 'por');
    assert.deepEqual(analise.video.referenciaCapitulos,
      [analise.capitulos.id]);
    assert.deepEqual(analise.trilhas.map((t) => t.nome),
      ['Vídeo', 'Áudio', 'Legenda', 'Capítulos']);
  }
});

import { readFileSync } from 'node:fs';
import {
  VERSOES_FORMATO_COMPATIVEIS, LIMITE_ZIP_PACOTE,
  PREFIXO_CACHE_APLICATIVO, ehCacheDoAplicativo,
  cachesAntigosDoAplicativo, ehEscopoDoAplicativo,
  ATRASO_REVOGACAO_URL_TEMPORARIA_MS, revogarUrlTemporariaDepois,
  declaracaoModoMemoria, defeitoVersaoFormato, analisarDiretorioCentral,
} from '../nucleo.js';

const lerArquivoAplicativo = (nome) =>
  readFileSync(new URL(`../${nome}`, import.meta.url), 'utf8');

test('lista fechada de versões do pacote: 1.1, 1.2 e 1.3 abrem, fora da lista reprova com rota', () => {
  assert.deepEqual([...VERSOES_FORMATO_COMPATIVEIS], ['1.1', '1.2', '1.3']);
  for (const versao of VERSOES_FORMATO_COMPATIVEIS) {
    assert.equal(defeitoVersaoFormato('versão do formato do pacote', versao),
      null, versao);
  }
  const manifesto13 = manifestoCompleto({ versaoFormato: '1.3' });
  assert.deepEqual(validarManifesto(manifesto13), []);
  for (const versao of ['1.0', '1.4', '2.0', undefined]) {
    const manifesto = manifestoCompleto();
    manifesto.versao_formato = versao;
    const defeito = validarManifesto(manifesto).find((d) =>
      d.item === 'versão do formato do pacote');
    assert.ok(defeito, String(versao));
    assert.equal(defeito.medido, versao);
    assert.match(defeito.vigente, /1\.1, 1\.2, 1\.3/);
    assert.match(defeito.rota, /atualizar o aplicativo/);
  }
  const linha = (versao) => ({
    versao_formato: versao, quadros_por_segundo: 30, largura: 1080,
    altura: 1920, instante_quadro: 'inicio', duracao_quadros: 60,
    fim_narracao_quadro: 60, fundo: '#06132b',
    audio: { arquivo: 'audio/audio-master.wav', amostras: 96000,
      amostragem_hz: 48000, canais: 2 },
    camadas: [{ id: 'segmento-001', tipo: 'segmento-video',
      arquivo: 'midia/segmento-001.mp4', inicio_quadro: 0,
      fim_quadro: 60, fonte_quadro_inicial: 0,
      destino: { x: 0, y: 0, largura: 1080, altura: 1401 }, ordem: 1 }],
  });
  assert.ok(!validarLinhaDoTempo(linha('1.3')).some((d) =>
    d.item === 'versão do formato da linha do tempo'));
  const defeitoLinha = validarLinhaDoTempo(linha('1.4')).find((d) =>
    d.item === 'versão do formato da linha do tempo');
  assert.ok(defeitoLinha);
  assert.equal(defeitoLinha.medido, '1.4');
  assert.match(defeitoLinha.rota, /atualizar o aplicativo/);
});

test('ZIP64 é recusado com o limite declarado e a rota do formato vigente', () => {
  assert.equal(LIMITE_ZIP_PACOTE.entradasMaximas, 65535);
  assert.equal(LIMITE_ZIP_PACOTE.bytesMaximosPorArquivo, 0xffffffff);
  assert.match(LIMITE_ZIP_PACOTE.declaracao, /4 GB por arquivo/);
  assert.match(LIMITE_ZIP_PACOTE.declaracao, /65\.535 entradas/);
  const eocd = new Uint8Array(22);
  const vistaEocd = new DataView(eocd.buffer);
  vistaEocd.setUint32(0, 0x06054b50, true);
  vistaEocd.setUint16(10, 0xffff, true);
  assert.throws(() => analisarDiretorioCentral(eocd, eocd.length),
    (erro) => erro.defeitos[0].medido === 'ZIP64' &&
      /65\.535 entradas/.test(erro.defeitos[0].vigente) &&
      /ZIP comum/.test(erro.defeitos[0].rota));
  const nome = new TextEncoder().encode('manifesto.json');
  const central = new Uint8Array(46 + nome.length);
  const vista = new DataView(central.buffer);
  vista.setUint32(0, 0x02014b50, true);
  vista.setUint32(24, 0xffffffff, true);
  vista.setUint16(28, nome.length, true);
  central.set(nome, 46);
  assert.throws(() => analisarEntradasCentrais(central, 1),
    (erro) => erro.defeitos[0].medido === 'ZIP64');
  const nucleo = lerArquivoAplicativo('nucleo.js');
  assert.match(nucleo, /relatorio\.limiteZipPacote/);
  assert.match(nucleo, /relatorio\.versoesFormatoCompativeis/);
});

test('limpeza de cópia restrita ao escopo e ao prefixo do aplicativo', () => {
  assert.equal(PREFIXO_CACHE_APLICATIVO, 'renderizador-editorial-');
  assert.equal(ehCacheDoAplicativo('renderizador-editorial-v0.11.8'), true);
  assert.equal(ehCacheDoAplicativo('outro-projeto-v1'), false);
  assert.deepEqual(cachesAntigosDoAplicativo([
    'renderizador-editorial-v0.11.0', 'renderizador-editorial-v0.11.8',
    'outro-projeto-v1', 'renderizador-editorial'],
    'renderizador-editorial-v0.11.8'),
    ['renderizador-editorial-v0.11.0']);
  const pagina = 'https://exemplo.github.io/renderizador-editorial/index.html';
  assert.equal(ehEscopoDoAplicativo(
    'https://exemplo.github.io/renderizador-editorial/', pagina), true);
  assert.equal(ehEscopoDoAplicativo(
    'https://exemplo.github.io/outro-projeto/', pagina), false);
  assert.equal(ehEscopoDoAplicativo(
    'https://exemplo.github.io/', pagina), false);
  const indice = lerArquivoAplicativo('index.html');
  assert.match(indice, /r\.scope === escopoAplicativo/);
  assert.match(indice, /c\.startsWith\('renderizador-editorial-'\)/);
  const trabalhador = lerArquivoAplicativo('sw.js');
  assert.match(trabalhador,
    /k\.startsWith\('renderizador-editorial-v'\) && k !== CACHE/);
});

test('endereço temporário só é revogado depois do uso concluído', () => {
  let agendado = null;
  const revogados = [];
  revogarUrlTemporariaDepois('blob:arquivo', {
    agendar: (funcao, atraso) => { agendado = { funcao, atraso }; },
    revogar: (url) => revogados.push(url),
  });
  assert.equal(agendado.atraso, ATRASO_REVOGACAO_URL_TEMPORARIA_MS);
  assert.ok(agendado.atraso >= 30000);
  assert.deepEqual(revogados, []);
  agendado.funcao();
  assert.deepEqual(revogados, ['blob:arquivo']);
  assert.equal(revogarUrlTemporariaDepois(null), null);
  const aplicativo = lerArquivoAplicativo('app.js');
  assert.match(aplicativo, /revogarUrlTemporariaDepois\(url\)/);
  assert.match(aplicativo, /revogarUrlTemporariaDepois\(urlVideoAnterior\)/);
  assert.doesNotMatch(aplicativo, /URL\.revokeObjectURL/);
});

test('modo memória é declarado para a tela e some com a área privada', () => {
  const declaracao = declaracaoModoMemoria({ modo: 'memoria' });
  assert.match(declaracao, /memória nesta sessão/);
  assert.match(declaracao, /fechar o aplicativo encerra/);
  assert.match(declaracao, /Exporte o histórico/);
  assert.match(declaracao, /Arquivos/);
  assert.equal(declaracaoModoMemoria(
    { modo: 'armazenamento-privado' }), null);
  assert.equal(declaracaoModoMemoria(null), null);
  const indice = lerArquivoAplicativo('index.html');
  for (const id of ['aviso-memoria-pauta', 'aviso-memoria-retomada',
      'aviso-memoria-historico']) {
    assert.match(indice, new RegExp(`id="${id}"`));
  }
  const aplicativo = lerArquivoAplicativo('app.js');
  assert.match(aplicativo, /atualizarDeclaracaoModoMemoria\(\)/);
  assert.match(aplicativo, /historicoEmMemoria = true/);
});

test('versão do aplicativo alinhada em núcleo, página, trabalhador e versao.json', () => {
  assert.equal(VERSAO_APLICATIVO, '0.13.3');
  assert.deepEqual(JSON.parse(lerArquivoAplicativo('versao.json')),
    { versao: '0.13.3', compilacao: '2026.12.30-1' });
  for (const nome of ['index.html', 'sw.js', 'app.js']) {
    const conteudo = lerArquivoAplicativo(nome);
    assert.match(conteudo, /0\.13\.3/, nome);
    assert.match(conteudo, /2026\.12\.30-1/, nome);
  }
  assert.match(lerArquivoAplicativo('sw.js'),
    /renderizador-editorial-v' \+ VERSAO \+ '-' \+ COMPILACAO/);
  assert.match(lerArquivoAplicativo('x264/worker-autonomo.js'),
    /2026\.12\.30-1/);
  assert.match(lerArquivoAplicativo('README.md'), /A versão 0\.13\.3/);
});

import { descreverErro, embrulharErro, modoCodificadorX264,
  trabalhadoresCodificadorX264, SEGMENTOS_POR_INSTANCIA_X264,
  aplicarTentativaHistorico } from '../nucleo.js';

test('erro primitivo do trabalhador é embrulhado com diagnóstico e contexto', () => {
  const contexto = { etapa: 'codificando-segmento', segmento: 21,
    quadro: 1260, preset: 'full-hd' };
  const embrulho = embrulharErro(
    'RuntimeError: memory access out of bounds', contexto);
  assert.ok(embrulho instanceof Error);
  assert.equal(embrulho.name, 'RuntimeError');
  assert.equal(embrulho.message,
    'RuntimeError: memory access out of bounds');
  assert.equal(embrulho.diagnostico.tipo, 'string');
  assert.deepEqual(embrulho.diagnostico.contexto, contexto);
  assert.ok(embrulho.diagnostico.pilha);
  // Segunda passagem pelo embrulho preserva o diagnóstico original.
  assert.equal(embrulharErro(embrulho, { etapa: 'outra' }), embrulho);
  assert.equal(embrulho.diagnostico.contexto.etapa,
    'codificando-segmento');
  const congelado = Object.freeze(new Error('congelado'));
  const deCongelado = embrulharErro(congelado, contexto);
  assert.equal(deCongelado.message, 'congelado');
  assert.equal(deCongelado.diagnostico.contexto.segmento, 21);
  assert.equal(descreverErro(null).tipo, 'null');
});

test('modo do codificador dimensiona threads e trabalhadores pelo aparelho', () => {
  const isolado = { crossOriginIsolated: true,
    SharedArrayBuffer: class {}, navigator: { hardwareConcurrency: 6 } };
  assert.deepEqual(modoCodificadorX264(isolado),
    { nucleos: 6, isolado: true, modo: 'multithread', threads: 5 });
  assert.equal(trabalhadoresCodificadorX264('full-hd', isolado), 1);
  const semIsolamento = { crossOriginIsolated: false,
    navigator: { hardwareConcurrency: 6 } };
  assert.equal(modoCodificadorX264(semIsolamento).modo,
    'trabalhadores-paralelos');
  assert.equal(trabalhadoresCodificadorX264('full-hd', semIsolamento), 4);
  assert.equal(trabalhadoresCodificadorX264('4k', semIsolamento), 2);
  const fraco = { navigator: { hardwareConcurrency: 2 } };
  assert.equal(trabalhadoresCodificadorX264('full-hd', fraco), 1);
  assert.equal(SEGMENTOS_POR_INSTANCIA_X264, 4);
});

test('tentativa no histórico guarda o diagnóstico da parada', () => {
  const registro = { id: 'x', atualizadoEm: 'antes' };
  const diagnostico = { nome: 'RuntimeError', mensagem: 'trap',
    tipo: 'string', pilha: null,
    contexto: { etapa: 'codificando-segmento', segmento: 21,
      quadro: 1260 } };
  const atualizado = aplicarTentativaHistorico(registro, 'falha',
    new Date('2026-12-30T19:47:00.000Z'), 'full-hd', diagnostico);
  assert.equal(atualizado.ultimaTentativa.estado, 'falha');
  assert.deepEqual(atualizado.ultimaTentativa.diagnostico, diagnostico);
});

test('linha de montagem codifica em paralelo e confirma na ordem', async () => {
  const anteriores = {};
  for (const nome of ['AudioEncoder', 'AudioData', 'OffscreenCanvas']) {
    anteriores[nome] = globalThis[nome];
  }
  globalThis.AudioEncoder = class {
    static async isConfigSupported(config) {
      return { supported: true, config };
    }
    constructor({ output }) {
      this.output = output; this.encodeQueueSize = 0; this.amostras = 0;
    }
    configure() {}
    encode(dados) { this.amostras += dados.numberOfFrames; }
    async flush() {
      const bytes = Math.round(this.amostras / 48000 * 16000);
      const dados = new Uint8Array(bytes);
      this.output({ byteLength: bytes, timestamp: 0,
        duration: this.amostras / 48000 * 1000000,
        copyTo: (destino) => destino.set(dados) },
      { decoderConfig: { description: new Uint8Array([0x11, 0x90]) } });
    }
    close() {}
  };
  globalThis.AudioData = class {
    constructor(opcoes) { Object.assign(this, opcoes); } close() {}
  };
  globalThis.OffscreenCanvas = canvasSimulado();
  try {
    const totalQuadros = 600;
    const amostras = totalQuadros * 1600;
    const wav = new Uint8Array(44 + amostras * 4);
    const vista = new DataView(wav.buffer);
    const texto = (pos, valor) => wav.set(
      new TextEncoder().encode(valor), pos);
    texto(0, 'RIFF'); texto(8, 'WAVE'); texto(12, 'fmt ');
    texto(36, 'data');
    vista.setUint32(16, 16, true); vista.setUint16(20, 1, true);
    vista.setUint16(22, 2, true); vista.setUint32(24, 48000, true);
    vista.setUint16(34, 16, true);
    vista.setUint32(40, amostras * 4, true);
    const pacote = {
      manifesto: { pacote_id: 'teste-paralelo',
        hash_pacote: 'e'.repeat(64),
        producao: { portal: 'municipios-bahia', manchete: 'Teste',
          slug: 'teste-paralelo', hash_montagem: 'f'.repeat(64) } },
      linha: { duracao_quadros: totalQuadros,
        audio: { arquivo: 'audio/audio-master.wav' } },
      arquivo: async () => new Blob([wav]),
    };
    let simultaneos = 0;
    let maximoSimultaneos = 0;
    let chamadas = 0;
    const codificadorLento = async ({ preset, totalQuadros: quadros,
        aoProgresso }) => {
      chamadas++;
      simultaneos++;
      maximoSimultaneos = Math.max(maximoSimultaneos, simultaneos);
      await new Promise((resolver) => setTimeout(resolver, 30));
      simultaneos--;
      if (aoProgresso) { aoProgresso(1, 1); aoProgresso(2, 1); }
      const bytesPorQuadro = Math.round(preset.contratoBps / 30 / 8);
      return {
        amostras: Array.from({ length: quadros }, (_, indice) => ({
          dados: new Uint8Array(bytesPorQuadro),
          chave: indice === 0 })),
        avcC: new Uint8Array([1, 0x64, 0, 0x34, 0xff, 0xe1, 0, 0, 1, 0, 0]),
        caminhoEntrada: 'arquivo-montado',
        modoCodificador: 'trabalhadores-paralelos',
        threadsCodificador: 1,
      };
    };
    const pontos = [];
    const resultado = await renderizarPacote(pacote,
      { desenhar: async () => {} },
      { codificarSegmento: codificadorLento,
        paralelismoSegmentos: 3,
        aoPontoRetomada: (estado) => pontos.push(estado.proximoQuadro) });
    assert.equal(chamadas, 10);
    assert.ok(maximoSimultaneos >= 2,
      `simultâneos: ${maximoSimultaneos}`);
    assert.deepEqual(pontos,
      [60, 120, 180, 240, 300, 360, 420, 480, 540, 600]);
    assert.equal(resultado.relatorio.especificacoes.video.quadros,
      totalQuadros);
    assert.equal(resultado.relatorio.renderizacao.configuracaoVideo
      .trabalhadoresCodificador, 3);
    assert.equal(resultado.relatorio.renderizacao.configuracaoVideo
      .modoCodificador, 'trabalhadores-paralelos');
    // Parada do codificador com erro primitivo: diagnóstico com
    // segmento e quadro, e ponto guardado no segmento anterior.
    let chamadasFalha = 0;
    const codificadorQuePara = async (opcoes) => {
      chamadasFalha++;
      if (chamadasFalha === 3) {
        throw 'RuntimeError: memory access out of bounds';
      }
      return codificadorSegmentoSimulado()(opcoes);
    };
    let erro = null;
    try {
      await renderizarPacote(pacote, { desenhar: async () => {} },
        { codificarSegmento: codificadorQuePara });
    } catch (e) { erro = e; }
    assert.ok(erro instanceof Error);
    assert.equal(erro.name, 'RuntimeError');
    assert.equal(erro.diagnostico.tipo, 'string');
    assert.equal(erro.diagnostico.contexto.etapa,
      'codificando-segmento');
    assert.equal(erro.diagnostico.contexto.segmento, 2);
    assert.equal(erro.diagnostico.contexto.quadro, 120);
    assert.equal(erro.retomada.proximoQuadro, 120);
    assert.equal(erro.relatorio.renderizacao.diagnosticoFalha
      .contexto.segmento, 2);
  } finally {
    for (const [nome, valor] of Object.entries(anteriores)) {
      if (valor === undefined) delete globalThis[nome];
      else globalThis[nome] = valor;
    }
  }
});

import { COMPILACAO_ID, ARQUIVOS_DISTRIBUICAO,
  divergenciasManifestoDistribuicao, divergenciasCoerenciaConjunto,
  baixarPacotePorLink, LIMITE_IMPORTACAO_LINK_BYTES,
  reconhecerImportacaoLinkIncompleta } from '../nucleo.js';
import { createHash } from 'node:crypto';

test('manifesto de distribuição íntegro e divergência simulada recusada em cada conferência', () => {
  const manifesto = JSON.parse(lerArquivoAplicativo('MANIFESTO.json'));
  assert.equal(manifesto.versao, VERSAO_APLICATIVO);
  assert.equal(manifesto.compilacao, COMPILACAO_ID);
  const arquivos = new Map();
  for (const caminho of ARQUIVOS_DISTRIBUICAO) {
    const bytes = readFileSync(new URL(`../${caminho}`, import.meta.url));
    arquivos.set(caminho, { bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  assert.deepEqual(
    divergenciasManifestoDistribuicao(manifesto, arquivos), []);
  const clonar = () => JSON.parse(JSON.stringify(manifesto));
  let m = clonar(); m.versao = '0.0.0';
  assert.ok(divergenciasManifestoDistribuicao(m, arquivos)
    .some((d) => d.includes('versão')));
  m = clonar(); m.compilacao = 'outra';
  assert.ok(divergenciasManifestoDistribuicao(m, arquivos)
    .some((d) => d.includes('compilação')));
  m = clonar(); m.arquivos = m.arquivos.slice(1);
  assert.ok(divergenciasManifestoDistribuicao(m, arquivos).length);
  m = clonar(); m.arquivos[0].sha256 = '0'.repeat(64);
  assert.ok(divergenciasManifestoDistribuicao(m, arquivos)
    .some((d) => d.includes('SHA-256')));
  m = clonar(); m.arquivos[0].bytes += 1;
  assert.ok(divergenciasManifestoDistribuicao(m, arquivos)
    .some((d) => d.includes('tamanho')));
  m = clonar();
  m.arquivos.push({ caminho: 'extra.js', bytes: 1, sha256: '0' });
  assert.ok(divergenciasManifestoDistribuicao(m, arquivos)
    .some((d) => d.includes('inesperado')));
});

test('biblioteca do codificador é local, núcleo com integridade e prontidões separadas', () => {
  const nucleo = lerArquivoAplicativo('nucleo.js');
  assert.match(nucleo, /\.\/x264\/biblioteca\/index\.js/);
  assert.doesNotMatch(nucleo, /@ffmpeg\/ffmpeg@/);
  assert.match(nucleo, /integridade: \{[\s\S]*?'[0-9a-f]{64}'/);
  assert.match(nucleo, /estadoProntidaoOffline/);
  for (const campo of ['aplicativoGuardado', 'bibliotecaLocal',
      'nucleoMultithreadGuardado', 'nucleoSimplesGuardado',
      'modoCodificacao', 'threads',
      'renderizacaoOfflinePreparada']) {
    assert.match(nucleo, new RegExp(campo), campo);
  }
  const app = lerArquivoAplicativo('app.js');
  assert.match(app, /estadoProntidaoOffline\(\)/);
  assert.doesNotMatch(app, /'Pronto offline\.'/);
  const sw = lerArquivoAplicativo('sw.js');
  assert.match(sw, /x264\/biblioteca\/index\.js/);
  assert.match(sw, /MANIFESTO\.json/);
  assert.match(sw, /versao\.json/);
});

test('ciclo de vida: temporizador cancelado e limpeza centralizada do seletor', () => {
  const nucleo = lerArquivoAplicativo('nucleo.js');
  assert.match(nucleo, /clearTimeout\(temporizadorPartida\)/);
  assert.match(nucleo, /partidaEncerrada/);
  const app = lerArquivoAplicativo('app.js');
  assert.match(app, /registrarLimpezaTentativa/);
  assert.match(app, /encerrarTentativa\(tentativa\)/);
  assert.match(app, /registrarLimpezaTentativa\(tentativa,/);
  assert.match(app, /removeEventListener\('focus'/);
  assert.match(app, /removeEventListener\('visibilitychange'/);
});

test('link em fluxo: teto declarado, fechamento, promoção e limpeza', async () => {
  assert.equal(LIMITE_IMPORTACAO_LINK_BYTES, 600 * 1024 * 1024);
  const indice = lerArquivoAplicativo('index.html');
  assert.match(indice, /600 MB/);
  assert.match(indice, /btn-cancelar-link/);
  // armazenamento em memória simulado sobre a rota real
  const anterior = globalThis.navigator;
  const arquivos = new Map();
  const pasta = {
    async getFileHandle(nome, opcoes) {
      if (!arquivos.has(nome)) {
        if (!opcoes || !opcoes.create) {
          const erro = new Error('não existe');
          erro.name = 'NotFoundError'; throw erro;
        }
        arquivos.set(nome, new Uint8Array(0));
      }
      return {
        async createWritable() {
          const partes = [];
          return {
            async write(parte) { partes.push(new Uint8Array(parte)); },
            async close() {
              const total = partes.reduce((s, p) => s + p.length, 0);
              const junto = new Uint8Array(total);
              let pos = 0;
              for (const p of partes) { junto.set(p, pos); pos += p.length; }
              arquivos.set(nome, junto);
            },
            async abort() {},
          };
        },
        async getFile() {
          const bytes = arquivos.get(nome);
          return new File([bytes], nome);
        },
      };
    },
    async removeEntry(nome) { arquivos.delete(nome); },
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { storage: { getDirectory: async () => pasta,
      estimate: async () => ({ quota: 10 * 1024 ** 3, usage: 0 }) } },
  });
  const anteriorFetch = globalThis.fetch;
  const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);
  globalThis.fetch = async () => new Response(
    new ReadableStream({ start(c) { c.enqueue(zip); c.close(); } }),
    { status: 200, headers: { 'content-length': String(zip.length) } });
  try {
    const resultado = await baixarPacotePorLink(
      'https://exemplo.invalid/pacote.zip',
      { raiz: pasta, fetchImpl: globalThis.fetch });
    assert.equal(resultado.estadoFinal, 'promovido-apos-fechamento');
    assert.equal(resultado.arquivo.size, zip.length);
    assert.ok(arquivos.has('importacao-link-incompleto.zip'));
    await resultado.concluir();
    assert.ok(!arquivos.has('importacao-link-incompleto.zip'));
    // cancelamento limpa o incompleto
    const controlador = new AbortController();
    globalThis.fetch = async (url, opcoes) => {
      controlador.abort();
      throw Object.assign(new Error('cancelado'),
        { name: 'AbortError' });
    };
    await assert.rejects(baixarPacotePorLink(
      'https://exemplo.invalid/pacote.zip',
      { sinal: controlador.signal, raiz: pasta,
        fetchImpl: globalThis.fetch }));
    assert.ok(!arquivos.has('importacao-link-incompleto.zip'));
    // incompleto de abertura anterior reconhecido e descartado
    arquivos.set('importacao-link-incompleto.zip', zip);
    const reconhecida = await reconhecerImportacaoLinkIncompleta(pasta);
    assert.equal(reconhecida.reconhecida, true);
    assert.ok(!arquivos.has('importacao-link-incompleto.zip'));
  } finally {
    globalThis.fetch = anteriorFetch;
    if (anterior === undefined) delete globalThis.navigator;
    else Object.defineProperty(globalThis, 'navigator',
      { configurable: true, value: anterior });
  }
});

test('documentação de entrada inventaria todas as rotas existentes', () => {
  const documento = lerArquivoAplicativo('INVESTIGACAO-ENTRADA.md');
  for (const rota of ['Botão do seletor', 'Link direto do ZIP',
      'Abrir no Safari', 'Colar', 'Arrastar', '600 MB']) {
    assert.match(documento, new RegExp(rota), rota);
  }
  const app = lerArquivoAplicativo('app.js');
  assert.match(app, /paste/);
  assert.match(app, /drop/);
});

test('coerência do conjunto: divergência de compilação recusada nomeando a parte', () => {
  assert.deepEqual(divergenciasCoerenciaConjunto({
    pagina: COMPILACAO_ID, nucleo: COMPILACAO_ID,
    trabalhadorServico: COMPILACAO_ID,
    trabalhadorCodificador: COMPILACAO_ID,
    biblioteca: COMPILACAO_ID, manifesto: COMPILACAO_ID,
    cache: COMPILACAO_ID }), []);
  const divergencias = divergenciasCoerenciaConjunto({
    pagina: 'antiga', nucleo: COMPILACAO_ID,
    manifesto: COMPILACAO_ID });
  assert.equal(divergencias.length, 1);
  assert.match(divergencias[0], /pagina/);
  const app = lerArquivoAplicativo('app.js');
  assert.match(app, /divergenciasCoerenciaConjunto/);
});
