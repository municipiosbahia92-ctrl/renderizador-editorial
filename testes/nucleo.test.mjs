import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MontadorMp4, Sha256, analisarCabecalhoWav, analisarEntradasCentrais,
  analisarMoovCompleto, analisarMp4CompletoArquivo, caminhoSeguro,
  conferirArquivoGerado, entregarArquivoFechado,
  configuracoesAudioCandidatas, configuracoesVideoCandidatas, hashPacote,
  movimentoCamada, opacidadeCamada, quadrosDeclarados, retanguloCover,
  TEXTOS_PACOTE, montarMetadadosArquivo, sha256Texto,
  validarLinhaDoTempo, validarManifesto,
  criarInstrumentacaoDesempenho, IDENTIFICACAO_INSTRUMENTACAO_ETAPA1,
  duracaoAudioCodificadaConfere,
} from '../nucleo.js';

// Ambiente de aparelho simulado: decodificador de áudio presente,
// como no navegador do editor, devolvendo amostras com sinal para
// a conferência medir início, meio e fim de verdade.
globalThis.EncodedAudioChunk = class {
  constructor(opcoes) { Object.assign(this, opcoes); }
};
globalThis.AudioDecoder = class {
  constructor(retornos) { this.retornos = retornos; this.decodeQueueSize = 0; }
  configure() {}
  decode() {}
  async flush() {
    this.retornos.output({ numberOfFrames: 1024,
      copyTo(destino) { destino.fill(0.1); }, close() {} });
  }
  close() {}
};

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
    preset = 'full-hd', bytesPorQuadro = 50000 } = {}) {
  const partes = [];
  let tamanho = 0;
  const criadoEm = '2026-12-23T22:00:00.000Z';
  const metadados = montarMetadadosArquivo(
    { autor: 'Municípios Bahia', titulo: 'Manchete sintética',
      descricao: 'Descrição factual da pauta sintética.',
      legendaEmbutida: { idioma: 'pt-BR', frases: [
        { inicio: 0, fim: 1, texto: 'Frase sintética.' }] },
      capitulos: [{ inicio: 0, fim: quadros / 30, nome: 'Narração' }] },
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
  assert.ok(conferencia.especificacoes.video.taxaMbps > 11.9);
  assert.ok(conferencia.especificacoes.audio.taxaKbps > 110);
});

test('ordem de decodificação com quadros B preserva a apresentação', async () => {
  const ordem = [0, 3, 1, 2, 6, 4, 5, 9, 7, 8];
  const { bytes, montagem } = await montarMp4Sintetico(
    { quadros: 10, ordemApresentacao: ordem });
  const analise = analisarMoovCompleto(bytes.subarray(montagem.inicioMoov, montagem.inicioMoov + montagem.bytesMoov));
  assert.deepEqual(analise.video.quadrosApresentacao, ordem);
});

test('configurações candidatas declaram a solicitação calibrada vigente', () => {
  const video = configuracoesVideoCandidatas()[0];
  assert.equal(video.width, 1080);
  assert.equal(video.height, 1920);
  assert.equal(video.bitrate, 29000000);
  assert.equal(video.framerate, 30);
  assert.equal(video.avc.format, 'avc');
  assert.equal(video.colorSpace.fullRange, false);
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
    assert.ok(resultado.defeitos.some((d) => d.item === 'Áudio — taxa entregue'));
    assert.ok(resultado.relatorio.conferencias.some(
      (c) => c.id === 'taxa-audio' && !c.ok));
    assert.equal(resultado.relatorio.renderizacao.configuracaoAudio.bitrateMode,
      'constant');
    assert.equal(instanciasAudio, 1);
    assert.equal(resultado.relatorio.renderizacao.configuracaoVideo.bitrateMode,
      'constant');
    // A pré-renderização de calibragem rodou antes, em resolução
    // cheia, e a solicitação da renderização completa nasceu da
    // curva medida neste conteúdo.
    assert.equal(resultado.relatorio.renderizacao.taxaVideo.calibracao.largura,
      1080);
    assert.equal(resultado.relatorio.renderizacao.configuracaoVideo.taxaSolicitadaBps,
      12000000);
    assert.deepEqual(resultado.relatorio.renderizacao.taxaVideo.faixaVigenteMbps,
      [10, 12]);
    assert.equal(resultado.relatorio.renderizacao.passadasTaxaVideo, undefined);
    assert.ok(resultado.relatorio.conferencias.some(
      (c) => c.id === 'taxa-video' && c.ok));
  } finally {
    for (const [nome, valor] of Object.entries(anteriores)) {
      if (valor === undefined) delete globalThis[nome];
      else globalThis[nome] = valor;
    }
  }
});

import { taxaVideoSolicitadaAjustada, projecaoFechamentoTaxaVideo,
  decisaoAjusteTaxaVideo, distribuicaoCalibracaoTaxaVideo,
  janelasCalibracaoTaxaVideo,
  taxaSolicitadaDaCalibracao } from '../nucleo.js';

test('curva de resposta medida neste conteúdo calibra qualquer arquivo', () => {
  const janelas = janelasCalibracaoTaxaVideo(2647);
  assert.equal(janelas.length, 8);
  assert.equal(janelas.reduce((t, j) => t + j.quadros, 0), 192);
  // Primeira janela ancorada no início: a curva enxerga a cena de
  // abertura, a mais complexa da peça do relatório da 0.7.3, que
  // a janela centrada começando no quadro 286 nunca media.
  assert.equal(janelas[0].inicio, 0);
  assert.ok(janelas[1].inicio > janelas[0].inicio + janelas[0].quadros);
  assert.ok(janelas[7].inicio + janelas[7].quadros < 2647);
  // Dois pontos medidos em resolução cheia, sem tradução entre
  // resoluções e sem fator de outra peça: a razão baixa/cheia
  // mediu 0,41–0,52 no céu parado e 0,68–0,72 na peça
  // movimentada, então quem decide é a curva deste conteúdo.
  const bytesDe = (mbps) => Math.round(mbps * 1000000 / 8 * (192 / 30));
  const medicao = (d16, d48) => ({ medicoes: [
    { bytesCalibracao: bytesDe(d16), quadrosCalibracao: 192, janelas: 8,
      taxaSolicitadaCalibracaoBps: 16000000 },
    { bytesCalibracao: bytesDe(d48), quadrosCalibracao: 192, janelas: 8,
      taxaSolicitadaCalibracaoBps: 48000000 }] });
  // Céu quase parado: entrega satura, pedir muito rende pouco —
  // a solicitação nasce alta, na casa dos 60 Mbps.
  const ceu = taxaSolicitadaDaCalibracao(medicao(5.2, 9.2));
  assert.ok(ceu.expoenteResposta > 0.45 && ceu.expoenteResposta < 0.6,
    `expoente=${ceu.expoenteResposta}`);
  assert.ok(ceu.taxaSolicitadaBps >= 58000000 &&
    ceu.taxaSolicitadaBps <= 68000000, `ceu=${ceu.taxaSolicitadaBps}`);
  // Peça movimentada, como a da chuva: a mesma regra pede a casa
  // dos 27 Mbps, sem nenhum ajuste por tipo de conteúdo.
  const chuva = taxaSolicitadaDaCalibracao(medicao(8.6, 13.8));
  assert.ok(chuva.taxaSolicitadaBps >= 24000000 &&
    chuva.taxaSolicitadaBps <= 30000000,
    `chuva=${chuva.taxaSolicitadaBps}`);
  // Conteúdo que já entrega acima do alvo no ponto baixo pede
  // pouco, protegendo o teto de 12.
  const movimento = taxaSolicitadaDaCalibracao(medicao(11, 17));
  assert.ok(movimento.taxaSolicitadaBps >= 12000000 &&
    movimento.taxaSolicitadaBps <= 18000000,
    `movimento=${movimento.taxaSolicitadaBps}`);
  assert.equal(taxaSolicitadaDaCalibracao({ medicoes: [] }), null);
  assert.equal(taxaSolicitadaDaCalibracao(null), null);
});

test('controle de orçamento corrige cedo pelo byte real entregue', () => {
  const bytesDe = (mbps, quadros) =>
    Math.round(mbps * 1000000 / 8 * (quadros / 30));
  // Céu parado do relatório real: 30,9 Mbps pedidos entregando
  // 6,18 Mbps. No primeiro controle, aos 120 quadros, a
  // solicitação já sobe forte pela curva medida — não espera
  // 66% da peça nem janela nenhuma prever o restante.
  const subida = taxaVideoSolicitadaAjustada({
    quadrosFeitos: 120, totalQuadros: 2647,
    bytesVideoFeitos: bytesDe(6.178, 120), quadrosTrecho: 120,
    bytesTrecho: bytesDe(6.178, 120),
    taxaSolicitadaTrechoBps: 30900000,
    taxaSolicitadaMediaBps: 30900000, expoenteResposta: 0.52 });
  assert.ok(subida >= 48000000 && subida <= 54000000,
    `subida=${subida}`);
  // Entrega acima do necessário baixa a solicitação, protegendo
  // o teto: 15,95 Mbps entregues com 29 pedidos.
  const descida = taxaVideoSolicitadaAjustada({
    quadrosFeitos: 120, totalQuadros: 2705,
    bytesVideoFeitos: bytesDe(15.95, 120), quadrosTrecho: 120,
    bytesTrecho: bytesDe(15.95, 120),
    taxaSolicitadaTrechoBps: 29000000,
    taxaSolicitadaMediaBps: 29000000, expoenteResposta: 0.45 });
  assert.ok(descida >= 16000000 && descida <= 22000000,
    `descida=${descida}`);
  // Entrega no alvo não mexe na solicitação.
  const quieta = taxaVideoSolicitadaAjustada({
    quadrosFeitos: 1200, totalQuadros: 2705,
    bytesVideoFeitos: bytesDe(10.9, 1200), quadrosTrecho: 120,
    bytesTrecho: bytesDe(10.9, 120),
    taxaSolicitadaTrechoBps: 27000000,
    taxaSolicitadaMediaBps: 27000000, expoenteResposta: 0.45 });
  assert.equal(quieta, 27000000);
});

test('projeção amortecida pelo acumulado, sem perseguir o trecho', () => {
  const bytesDe = (mbps, quadros) =>
    Math.round(mbps * 1000000 / 8 * (quadros / 30));
  // Céu parado entregando 6,18: projeção abaixo do piso já no
  // primeiro controle, disparando a correção cedo e forte.
  const ceu = projecaoFechamentoTaxaVideo({
    quadrosFeitos: 120, totalQuadros: 2647,
    bytesFeitos: bytesDe(6.178, 120),
    taxaEntregueTrechoMbps: 6.178,
    taxaSolicitadaBps: 30900000, taxaSolicitadaMediaBps: 30900000,
    expoenteResposta: 0.52 });
  assert.ok(ceu.projecaoMbps < 10.12, `ceu=${ceu.projecaoMbps}`);
  // Chuva entregando 10,31 até o quadro 2.080: projeção dentro
  // da faixa, sem correção — foi perseguir o centro a partir de
  // projeção dentro da faixa que passou do teto em 12,06.
  const chuva = projecaoFechamentoTaxaVideo({
    quadrosFeitos: 2080, totalQuadros: 3060,
    bytesFeitos: bytesDe(10.305, 2080),
    taxaEntregueTrechoMbps: 10.305,
    taxaSolicitadaBps: 23400000, taxaSolicitadaMediaBps: 23400000,
    expoenteResposta: 0.44 });
  assert.ok(chuva.projecaoMbps >= 10.12 && chuva.projecaoMbps <= 11.58,
    `chuva=${chuva.projecaoMbps}`);
  assert.equal(projecaoFechamentoTaxaVideo({
    quadrosFeitos: 3060, totalQuadros: 3060, bytesFeitos: 1 }), null);
});

test('distribuição da calibragem projeta o restante sem oscilar', () => {
  const bytesDe = (mbps, quadros) =>
    Math.round(mbps * 1000000 / 8 * (quadros / 30));
  // Calibragem como a do relatório da chuva: curva global
  // entregando 5,231 Mbps a 16 pedidos e 14,658 a 48, solicitação
  // nascida em 34,7 Mbps mirando 10,8 entregues.
  const janelaUniforme = (inicio) => ({ inicio, quadros: 24,
    bytes: [bytesDe(5.231, 24), bytesDe(14.658, 24)],
    bytesChave: [bytesDe(1.2, 24), bytesDe(2.4, 24)] });
  const calibracao = { expoenteResposta: 0.9378,
    medicoes: [
      { taxaSolicitadaBps: 16000000, taxaEntregueMbps: 5.231 },
      { taxaSolicitadaBps: 48000000, taxaEntregueMbps: 14.658 }],
    janelasDetalhe: Array.from({ length: 8 },
      (_, i) => janelaUniforme(i * 382)) };
  const distribuicao = distribuicaoCalibracaoTaxaVideo(
    calibracao, 1200, 3060, 34700000);
  assert.ok(Math.abs(distribuicao.restanteMbps - 10.8) < 0.35,
    `restante=${distribuicao.restanteMbps}`);
  // Trecho recente oscilando entre cena fácil e movimentada —
  // 7 e 15 Mbps, como nos relatórios reais — não arrasta a
  // projeção para fora da faixa: quem projeta é o acumulado real
  // e a distribuição da calibragem, o trecho é só sinal.
  const projetar = (trecho) => projecaoFechamentoTaxaVideo({
    quadrosFeitos: 1200, totalQuadros: 3060,
    bytesFeitos: bytesDe(10.9, 1200),
    taxaEntregueTrechoMbps: trecho,
    taxaSolicitadaBps: 34700000, taxaSolicitadaMediaBps: 34700000,
    calibracao, expoenteResposta: 0.9378 });
  const facil = projetar(7);
  const movimentado = projetar(15);
  for (const projecao of [facil, movimentado]) {
    assert.ok(projecao.projecaoMbps >= 10.12 &&
      projecao.projecaoMbps <= 11.58,
      `projecao=${projecao.projecaoMbps}`);
  }
  assert.ok(movimentado.taxaEsperadaRestanteMbps -
    facil.taxaEsperadaRestanteMbps < 1.3,
    `esperadas=${facil.taxaEsperadaRestanteMbps}/` +
    `${movimentado.taxaEsperadaRestanteMbps}`);
  // Fatia movimentada ainda por vir entra na distribuição do
  // restante, sem esperar o byte dela chegar para enxergar.
  const comPico = { ...calibracao,
    janelasDetalhe: calibracao.janelasDetalhe.map((janela, i) => i < 7
      ? janela
      : { ...janela, bytes: [bytesDe(12, 24), bytesDe(30, 24)] }) };
  const distribuicaoPico = distribuicaoCalibracaoTaxaVideo(
    comPico, 1200, 3060, 34700000);
  assert.ok(distribuicaoPico.restanteMbps >
    distribuicaoPico.decorridaMbps + 0.8,
    `pico=${distribuicaoPico.decorridaMbps}/` +
    `${distribuicaoPico.restanteMbps}`);
  assert.equal(distribuicaoCalibracaoTaxaVideo(null, 120, 3060, 1), null);
});

test('histerese, espera e reversão seguram a oscilação do controle', () => {
  const base = { quadrosFeitos: 1200, totalQuadros: 3060,
    ajustesFeitos: 2, quadrosDesdeUltimoAjuste: 600,
    direcaoUltimoAjuste: 1 };
  // Projeção dentro da faixa não mexe em nada.
  assert.equal(decisaoAjusteTaxaVideo(
    { ...base, projecaoMbps: 11.2 }).ajustar, false);
  // Fora da faixa, mas logo depois do ajuste anterior: espera
  // assentar em vez de perseguir o trecho seguinte.
  assert.equal(decisaoAjusteTaxaVideo({ ...base, projecaoMbps: 9.9,
    quadrosDesdeUltimoAjuste: 120 }).ajustar, false);
  // Reversão de direção sem evidência forte espera; com projeção
  // abaixo do piso, corrige.
  assert.equal(decisaoAjusteTaxaVideo({ ...base, projecaoMbps: 11.6,
    quadrosDesdeUltimoAjuste: 360 }).ajustar, false);
  assert.equal(decisaoAjusteTaxaVideo({ ...base, projecaoMbps: 11.8,
    quadrosDesdeUltimoAjuste: 360 }).ajustar, true);
  // Desvio acumulado grande fura espera e reversão, cedo ou tarde.
  const severo = decisaoAjusteTaxaVideo({ ...base, projecaoMbps: 9.4,
    quadrosDesdeUltimoAjuste: 120, direcaoUltimoAjuste: -1 });
  assert.equal(severo.ajustar, true);
  assert.equal(severo.severo, true);
  assert.equal(decisaoAjusteTaxaVideo({ ...base, projecaoMbps: 12.1,
    quadrosDesdeUltimoAjuste: 120 }).severo, true);
  // Teto de ajustes por peça, salvo desvio grande.
  assert.equal(decisaoAjusteTaxaVideo({ ...base, projecaoMbps: 9.9,
    ajustesFeitos: 10 }).ajustar, false);
  assert.equal(decisaoAjusteTaxaVideo({ ...base, projecaoMbps: 9.4,
    ajustesFeitos: 10 }).ajustar, true);
  // Passo encolhe depois dos primeiros controles: mesma razão,
  // ajuste tardio mexe menos que o cedo.
  const bytesDe = (mbps, quadros) =>
    Math.round(mbps * 1000000 / 8 * (quadros / 30));
  const estado = { quadrosFeitos: 1440, totalQuadros: 3060,
    bytesVideoFeitos: bytesDe(10.2, 1440), quadrosTrecho: 240,
    bytesTrecho: bytesDe(9, 240), taxaSolicitadaTrechoBps: 34000000,
    taxaSolicitadaMediaBps: 34000000, taxaEsperadaRestanteMbps: 9,
    projecaoMbps: 9.9, expoenteResposta: 0.8 };
  const cedo = taxaVideoSolicitadaAjustada(
    { ...estado, ajustesFeitos: 0 });
  const tarde = taxaVideoSolicitadaAjustada(
    { ...estado, ajustesFeitos: 5 });
  assert.ok(cedo > tarde && tarde > 34000000,
    `cedo=${cedo} tarde=${tarde}`);
  assert.ok(tarde / 34000000 < 1.15, `tarde=${tarde}`);
});

test('calibragem pela curva deste conteúdo antes, renderização completa uma única vez', async () => {
  // Codificador simulado com a saturação medida no aparelho:
  // entrega = 1,25 × pedido^0,52 Mbps. A pré-renderização desenha
  // janelas reais em resolução cheia uma única vez e codifica os
  // mesmos quadros em duas taxas; da curva medida nasce a
  // solicitação, e a peça inteira é codificada uma única vez, com
  // o progresso da calibragem precedendo o da renderização.
  const quadrosPorCodificador = [];
  class VideoEncoderSimulado {
    static async isConfigSupported(config) { return { supported: true, config }; }
    constructor({ output }) {
      this.output = output; this.encodeQueueSize = 0; this.quadros = [];
      this.totalQuadros = 0; quadrosPorCodificador.push(this);
    }
    configure(config) { this.config = config; }
    encode(quadro, { keyFrame }) {
      this.totalQuadros++; this.quadros.push({ timestamp: quadro.timestamp, keyFrame });
    }
    async flush() {
      const entregueMbps = 1.25 *
        Math.pow(this.config.bitrate / 1000000, 0.52);
      const bytes = Math.round(entregueMbps * 1000000 / 30 / 8);
      // Flush entrega só o pendente, como o codificador do aparelho:
      // pontos de retomada drenam sem duplicar amostra.
      const pendentes = this.quadros.splice(0);
      for (const quadro of pendentes) {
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
    // Amostra enxuta de 192 quadros desenhados uma vez e codificados nas
    // duas taxas da curva; os 1.800 quadros da peça inteira uma
    // única vez, em 1080 × 1920.
    const calibragem = quadrosPorCodificador
      .filter((q) => q.config &&
        [16000000, 48000000].includes(q.config.bitrate));
    const completos = quadrosPorCodificador
      .filter((q) => q.config &&
        ![16000000, 48000000].includes(q.config.bitrate));
    assert.equal(calibragem.length, 2);
    assert.equal(calibragem.reduce((t, q) => t + q.totalQuadros, 0), 384);
    assert.equal(completos.reduce((t, q) => t + q.totalQuadros, 0),
      totalQuadros);
    assert.ok(progressos.every((p) => !('passada' in p)));
    assert.equal(resultado.relatorio.renderizacao.taxaVideo.calibracao.largura,
      1080);
    assert.equal(resultado.relatorio.renderizacao.taxaVideo.calibracao
      .medicoes.length, 2);
    assert.equal(resultado.relatorio.renderizacao.taxaVideo.calibracao
      .quadrosAmostra, 192);
    assert.ok(resultado.relatorio.renderizacao.desempenho.calibracaoMs >= 0);
    assert.ok(resultado.relatorio.renderizacao.desempenho.codificacaoMs >= 0);
    assert.ok(resultado.relatorio.renderizacao.desempenho.retomadaMs >= 0);
    assert.ok(resultado.relatorio.renderizacao.desempenho.ajusteTaxaMs >= 0);
    // Relatório enriquecido: trechos de 120 quadros com taxa
    // entregue, cena correspondente e tempo de cada fase, cenas
    // agregadas e amostras do aparelho nomeando o que o navegador
    // expõe ou não expõe.
    const trechos = resultado.relatorio.renderizacao.trechos;
    assert.equal(trechos.length, Math.ceil(totalQuadros / 120));
    assert.equal(trechos.reduce((s, trecho) => s + trecho.quadros, 0),
      totalQuadros);
    assert.ok(trechos.every((trecho) => trecho.taxaEntregueMbps > 0 &&
      trecho.cenas.length >= 1 && trecho.temposMs &&
      trecho.temposMs.desenhoEDecodificacaoMs >= 0 &&
      trecho.temposMs.codificacaoMs >= 0 &&
      trecho.quadrosPorSegundo > 0));
    assert.equal(resultado.relatorio.renderizacao.cenas.length, 1);
    assert.ok(resultado.relatorio.renderizacao.cenas[0].taxaEntregueMbps >= 10);
    const aparelho = resultado.relatorio.renderizacao.aparelho;
    // Aparelho enxuto: amostra só entra quando o navegador expôs
    // algum dado nela; a ausência é nomeada uma vez no resumo.
    for (const amostra of aparelho.amostras) {
      assert.ok(amostra.termico || amostra.memoria || amostra.bateria ||
        amostra.armazenamento);
    }
    if (!aparelho.termicoExposto) {
      assert.ok(aparelho.naoExpostoPeloNavegador.includes('termico'));
    }
    if (!aparelho.memoriaExposta) {
      assert.ok(aparelho.naoExpostoPeloNavegador.includes('memoria'));
    }
    for (const ajuste of resultado.relatorio.renderizacao.taxaVideo.ajustes) {
      assert.ok(ajuste.decorridoMs >= 0);
      assert.ok(ajuste.tempoAjusteMs >= 0);
      assert.ok(ajuste.taxaSolicitadaAnteriorBps > 0);
    }
    assert.ok(resultado.relatorio.renderizacao.configuracaoVideo
      .taxaSolicitadaBps >= 58000000 &&
      resultado.relatorio.renderizacao.configuracaoVideo
        .taxaSolicitadaBps <= 70000000,
      `solicitada=${resultado.relatorio.renderizacao.configuracaoVideo.taxaSolicitadaBps}`);
    assert.deepEqual(resultado.relatorio.renderizacao.taxaVideo.faixaVigenteMbps,
      [10, 12]);
    // Progresso honesto: preparando, calibragem com porcentagem da
    // amostra até 100% e só depois a renderização completa.
    assert.deepEqual([progressos[0].etapa, progressos[0].fracao],
      ['preparando', 0]);
    const calibrando = progressos.filter((p) => p.etapa === 'calibrando');
    assert.ok(calibrando.length > 0);
    assert.equal(calibrando[calibrando.length - 1].calibracaoFracao, 1);
    assert.ok(progressos.indexOf(calibrando[calibrando.length - 1]) <
      progressos.findIndex((p) => p.etapa === 'renderizando'));
    const renderizando = progressos.filter((p) => p.etapa === 'renderizando');
    assert.ok(renderizando.length > 0);
    assert.equal(renderizando[0].quadro, 1);
    assert.ok(Math.abs(renderizando[0].fracao - 0.97 / totalQuadros) < 1e-9);
    assert.ok(renderizando.every((p, i) => i === 0 ||
      p.fracao > renderizando[i - 1].fracao));
    assert.equal(progressos[progressos.length - 1].fracao, 1);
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

test('conteúdo heterogêneo fecha na faixa pela curva e pelo orçamento', async () => {
  // Codificador simulado com saturação e conteúdo heterogêneo:
  // primeira metade fácil, segunda movimentada. A curva medida na
  // amostra faz a solicitação nascer alta e o controle de
  // orçamento corrige pelo byte real quando o caráter muda,
  // fechando entre 10 e 12 com cada quadro da peça codificado uma
  // única vez em resolução máxima.
  const codificadores = [];
  let quadroAtualPeca = 0;
  class VideoEncoderSimulado {
    static async isConfigSupported(config) { return { supported: true, config }; }
    constructor({ output }) {
      this.output = output; this.encodeQueueSize = 0; this.pendentes = [];
      this.totalQuadros = 0; codificadores.push(this);
    }
    configure(config) { this.config = config; }
    encode(quadro, { keyFrame }) {
      this.totalQuadros++;
      this.pendentes.push({ timestamp: quadro.timestamp, keyFrame,
        quadroPeca: quadroAtualPeca });
    }
    async flush() {
      for (const quadro of this.pendentes.splice(0)) {
        const coeficiente = quadro.quadroPeca < 900 ? 0.85 : 1.65;
        const entregueMbps = coeficiente *
          Math.pow(this.config.bitrate / 1000000, 0.52);
        const bytes = Math.round(entregueMbps * 1000000 / 30 / 8);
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
      manifesto: { pacote_id: 'teste-ceu', hash_pacote: 'a'.repeat(64),
        producao: { portal: 'municipios-bahia', manchete: 'Teste',
          slug: 'teste-ceu-parado', hash_montagem: 'b'.repeat(64) } },
      linha: { duracao_quadros: totalQuadros, audio: { arquivo: 'audio/audio-master.wav' } },
      arquivo: async () => new Blob([wav]),
    };
    const resultado = await renderizarPacote(pacote,
      { desenhar: async (_ctx, quadro) => { quadroAtualPeca = quadro; } },
      {});
    // Amostra nas duas taxas à parte — os dois primeiros
    // codificadores criados —; cada quadro da peça uma única vez
    // em resolução máxima, mesmo se um ajuste do controle pedir
    // exatamente uma das taxas da amostra.
    assert.equal(codificadores.slice(0, 2)
      .reduce((t, c) => t + c.totalQuadros, 0), 384);
    assert.equal(codificadores.slice(2)
      .reduce((t, c) => t + c.totalQuadros, 0), totalQuadros);
    // O controle de orçamento corrige quando o caráter muda,
    // nomeado no relatório, sem segunda renderização.
    assert.ok(resultado.relatorio.renderizacao.taxaVideo.ajustes.length <= 3,
      `ajustes=${JSON.stringify(resultado.relatorio.renderizacao.taxaVideo.ajustes)}`);
    assert.ok(resultado.relatorio.renderizacao.taxaVideo
      .taxaSolicitadaBps > 40000000,
      `solicitada=${resultado.relatorio.renderizacao.taxaVideo.taxaSolicitadaBps}`);
    assert.ok(resultado.relatorio.especificacoes.video.taxaMbps >= 10 &&
      resultado.relatorio.especificacoes.video.taxaMbps <= 12,
      `taxa=${resultado.relatorio.especificacoes.video.taxaMbps}`);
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
  assert.equal(VERSAO_APLICATIVO, '0.11.13');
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

test('fila do codificador drena sem depender do evento de saída', async () => {
  // Aparelho que declara o evento de saída da fila mas não o
  // dispara: a espera pela fila não pode ficar presa ao prazo de
  // reserva de centenas de milissegundos a cada poucos quadros,
  // senão a renderização anda quantizada e perde a velocidade.
  class VideoEncoderSimulado {
    static async isConfigSupported(config) { return { supported: true, config }; }
    constructor({ output }) {
      this.output = output; this.encodeQueueSize = 0; this.ondequeue = null;
    }
    configure(config) { this.config = config; }
    encode(quadro, { keyFrame }) {
      this.encodeQueueSize++;
      const fracao = this.config.width === 360 ? 0.4205 : 0.219;
      const bytes = Math.round(this.config.bitrate * fracao / 30 / 8);
      setTimeout(() => {
        this.encodeQueueSize--;
        const dados = new Uint8Array(bytes);
        this.output({ byteLength: bytes, timestamp: quadro.timestamp,
          type: keyFrame ? 'key' : 'delta',
          copyTo: (destino) => destino.set(dados) },
        { decoderConfig: { description: new Uint8Array(
          [1, 0x64, 0, 0x34, 0xff, 0xe1, 0, 0, 1, 0, 0]) } });
      }, 5);
    }
    async flush() {
      while (this.encodeQueueSize > 0) {
        await new Promise((r) => setTimeout(r, 2));
      }
    }
    close() {}
  }
  class AudioEncoderSimulado {
    static async isConfigSupported(config) { return { supported: true, config }; }
    constructor({ output }) {
      this.output = output; this.encodeQueueSize = 0; this.amostras = 0;
      this.ondequeue = null;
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
      manifesto: { pacote_id: 'teste-fila', hash_pacote: 'a'.repeat(64),
        producao: { portal: 'municipios-bahia', manchete: 'Teste',
          slug: 'teste-fila-codificador', hash_montagem: 'b'.repeat(64) } },
      linha: { duracao_quadros: totalQuadros, audio: { arquivo: 'audio/audio-master.wav' } },
      arquivo: async () => new Blob([wav]),
    };
    const inicio = Date.now();
    const resultado = await renderizarPacote(pacote,
      { desenhar: async () => {} });
    const decorrido = Date.now() - inicio;
    assert.equal(resultado.relatorio.conferenciaAprovada, true);
    assert.ok(decorrido < 2000, `decorrido=${decorrido} ms`);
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
  globalThis.OffscreenCanvas = class {
    constructor(largura, altura) { this.width = largura; this.height = altura; }
    getContext() { return {}; }
  };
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
      } });
    } catch (e) { erro = e; }
    assert.ok(erro);
    assert.equal(erro.retomada.proximoQuadro, QUADROS_POR_PONTO_RETOMADA);
    const estado = await lerEstadoRetomada();
    assert.equal(estado.proximoQuadro, QUADROS_POR_PONTO_RETOMADA);
    assert.equal(estado.videoAmostras.length, QUADROS_POR_PONTO_RETOMADA);
    // Retomada desenha só do ponto guardado em diante e fecha a
    // peça inteira, com o ponto apagado ao entregar.
    const desenhados = [];
    const resultado = await renderizarPacote(pacote,
      { desenhar: async (_ctx, quadro) => { desenhados.push(quadro); } },
      { retomada: estado });
    assert.equal(desenhados[0], QUADROS_POR_PONTO_RETOMADA);
    assert.equal(desenhados.length, totalQuadros - QUADROS_POR_PONTO_RETOMADA);
    assert.equal(resultado.relatorio.renderizacao.retomada.retomouDoQuadro,
      QUADROS_POR_PONTO_RETOMADA);
    assert.equal(resultado.relatorio.especificacoes.video.quadros, totalQuadros);
    // Arquivo fechado entregue com defeito nomeado no relatório: o
    // ponto sai, sem cartão de interrupção sobre peça concluída.
    assert.ok(resultado.relatorio.defeitos.length > 0);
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
  const fases = { desenhoEDecodificacaoMs: 400, codificacaoMs: 100,
    esperaFilaVideoMs: 200, esperaEscritaMs: 10, ajusteTaxaMs: 30,
    retomadaMs: 0 };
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
  assert.equal(trechos[0].temposMs.desenhoEDecodificacaoMs, 400);
  assert.equal(trechos[0].temposMs.ajusteTaxaMs, 30);
  assert.equal(trechos[0].temposMs.outroMs, 260);
  assert.equal(trechos[0].quadrosPorSegundo, 120);
  assert.equal(trechos[1].temposMs, null);
  assert.deepEqual(cenas.map((c) => c.taxaEntregueMbps), [10.8, 15, 3]);
  assert.equal(cenas[0].temposMs.codificacaoMs, 100);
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

import { faixaVinhetaDaLinha, taxaSolicitadaVinhetaDaCalibracao }
  from '../nucleo.js';

test('vinheta medida na calibragem, limitada pelo alvo, subida tardia contida', () => {
  const bytesDe = (mbps, quadros) =>
    Math.round(mbps * 1000000 / 8 * (quadros / 30));
  // Faixa da vinheta fechando a peça, como nas amostras da 0.7.4:
  // chuva com vinheta dos quadros 2.910 a 3.060.
  const linha = { camadas: [
    { id: 'cena', tipo: 'segmento-video', inicio_quadro: 0,
      fim_quadro: 2910 },
    { id: 'vinheta', tipo: 'vinheta', arquivo: 'midia/vinheta.mp4',
      inicio_quadro: 2910, fim_quadro: 3060 },
  ] };
  const vinheta = faixaVinhetaDaLinha(linha, 3060);
  assert.deepEqual([vinheta.inicioQuadro, vinheta.fimQuadro], [2910, 3060]);
  assert.equal(faixaVinhetaDaLinha({ camadas: [] }, 3060), null);
  // Uma janela cai dentro da vinheta e representa exatamente os
  // 150 quadros dela; as de conteúdo representam a narração.
  const janelas = janelasCalibracaoTaxaVideo(3060, vinheta);
  assert.equal(janelas.length, 8);
  assert.equal(janelas[0].inicio, 0);
  const janelaVinheta = janelas[7];
  assert.equal(janelaVinheta.tipo, 'vinheta');
  assert.ok(janelaVinheta.inicio >= 2910 &&
    janelaVinheta.inicio + janelaVinheta.quadros <= 3060);
  assert.deepEqual([janelaVinheta.representaInicio,
    janelaVinheta.representaFim], [2910, 3060]);
  assert.equal(janelas.slice(0, 7).reduce((t, j) =>
    t + j.representaFim - j.representaInicio, 0), 2910);
  assert.ok(janelas[6].inicio + janelas[6].quadros <= 2910);
  // Limite da vinheta pela curva dela: entregando 12 Mbps a 16
  // pedidos e 30 a 48, a solicitação que entrega o alvo fica bem
  // abaixo da subida tardia das amostras, sem depender de déficit.
  const limite = taxaSolicitadaVinhetaDaCalibracao({
    quadros: 24, bytes: [bytesDe(12, 24), bytesDe(30, 24)],
    bytesChave: [bytesDe(2, 24), bytesDe(4, 24)] });
  assert.ok(limite.taxaSolicitadaLimiteBps >= 12000000 &&
    limite.taxaSolicitadaLimiteBps <= 17000000,
    `limite=${limite.taxaSolicitadaLimiteBps}`);
  // Vinheta que entrega muito sob pedido baixo pede pouco.
  const limiteBaixo = taxaSolicitadaVinhetaDaCalibracao({
    quadros: 24, bytes: [bytesDe(20, 24), bytesDe(49.6, 24)],
    bytesChave: [0, 0] });
  assert.equal(limiteBaixo.taxaSolicitadaLimiteBps, 8000000);
  // Distribuição enxerga a vinheta no restante: antes dela, a
  // projeção do restante já conta o fecho movimentado, em vez de
  // perseguir o déficit sem saber o que vem.
  const janelaConteudo = (i) => ({ inicio: i * 400, quadros: 24,
    tipo: 'conteudo', representaInicio: Math.round(i * 2910 / 7),
    representaFim: Math.round((i + 1) * 2910 / 7),
    bytes: [bytesDe(6.9, 24), bytesDe(19.1, 24)],
    bytesChave: [bytesDe(1, 24), bytesDe(2, 24)] });
  const calibracao = { expoenteResposta: 0.93,
    medicoes: [
      { taxaSolicitadaBps: 16000000, taxaEntregueMbps: 7.4 },
      { taxaSolicitadaBps: 48000000, taxaEntregueMbps: 20.4 }],
    janelasDetalhe: [...Array.from({ length: 7 }, (_, i) =>
      janelaConteudo(i)),
    { inicio: 2973, quadros: 24, tipo: 'vinheta',
      representaInicio: 2910, representaFim: 3060,
      bytes: [bytesDe(14, 24), bytesDe(38, 24)],
      bytesChave: [bytesDe(2, 24), bytesDe(5, 24)] }] };
  const distribuicaoSemLimite = distribuicaoCalibracaoTaxaVideo(
    calibracao, 2760, 3060, 25900000);
  assert.ok(distribuicaoSemLimite.restanteMbps >
    distribuicaoSemLimite.decorridaMbps + 1,
    `distribuicao=${distribuicaoSemLimite.decorridaMbps}/` +
    `${distribuicaoSemLimite.restanteMbps}`);
  // Com o limite medido, a projeção conta a vinheta já limitada
  // ao alvo: o restante projetado cai, e o controle corrige o
  // conteúdo antes em vez de contar com a explosão do fecho.
  const distribuicao = distribuicaoCalibracaoTaxaVideo(
    { ...calibracao, vinheta: { inicioQuadro: 2910, fimQuadro: 3060,
        taxaSolicitadaLimiteBps: 21000000 } },
    2760, 3060, 25900000);
  assert.ok(distribuicao.restanteMbps <
    distribuicaoSemLimite.restanteMbps - 1,
    `limitada=${distribuicao.restanteMbps} ` +
    `semLimite=${distribuicaoSemLimite.restanteMbps}`);
  // Subida tardia contida: mesmo déficit, passo pequeno com
  // menos de um quarto restante e projeção perto do piso; só a
  // projeção muito abaixo do piso mantém passo largo.
  const estadoTardio = { quadrosFeitos: 2520, totalQuadros: 3060,
    bytesVideoFeitos: bytesDe(9.2, 2520), quadrosTrecho: 240,
    bytesTrecho: bytesDe(8, 240), taxaSolicitadaTrechoBps: 34000000,
    taxaSolicitadaMediaBps: 34000000, taxaEsperadaRestanteMbps: 8,
    ajustesFeitos: 5, expoenteResposta: 0.8 };
  const contida = taxaVideoSolicitadaAjustada(
    { ...estadoTardio, projecaoMbps: 9.9 });
  assert.ok(contida > 34000000 && contida / 34000000 <= 1.13,
    `contida=${contida}`);
  const larga = taxaVideoSolicitadaAjustada(
    { ...estadoTardio, projecaoMbps: 9.4 });
  assert.ok(larga / 34000000 > 1.2, `larga=${larga}`);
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
        fases: { desenhoEDecodificacaoMs: 300, codificacaoMs: 300,
          esperaFilaVideoMs: 0, esperaEscritaMs: 0, ajusteTaxaMs: 0,
          retomadaMs: 0 } },
      { indice: 1, quadrosRenderizados: 150, paredeMs: 1000,
        taxaSolicitadaPonderada: 20000000 * 150,
        caminhoDiretoQuadros: 150, caminhoCanvasQuadros: 0,
        motivosCanvas: {},
        fases: { desenhoEDecodificacaoMs: 200, codificacaoMs: 100,
          esperaFilaVideoMs: 500, esperaEscritaMs: 0, ajusteTaxaMs: 0,
          retomadaMs: 0 } }] });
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
  globalThis.OffscreenCanvas = class {
    constructor(largura, altura) { this.width = largura; this.height = altura; }
    getContext() { return {}; }
  };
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
    const resultado = await renderizarPacote(pacote, renderizador, {
      aoQuadro: (_canvas, quadro) => { previas.push(quadro); } });
    // Prévia atualizou uma vez por segundo e no último quadro,
    // inclusive dentro da vinheta.
    assert.deepEqual(previas, [0, 30, 60, 89]);
    // Os quadros de prévia da vinheta foram desenhados para a
    // tela, sem que isso mudasse o que foi codificado.
    assert.ok(desenhados.includes(60) && desenhados.includes(89));
    // Codificadores da calibragem são as duas primeiras
    // instâncias; da renderização completa em diante, a vinheta
    // inteira entrou pelo quadro direto e o conteúdo pelo canvas.
    const daPeca = codificados.filter((c) => c.instancia >= 2);
    assert.equal(daPeca.length, 90);
    for (const codificado of daPeca) {
      if (codificado.quadro >= 60) {
        assert.equal(codificado.fonte, quadroFonteVinheta,
          `quadro ${codificado.quadro} da vinheta fora do direto`);
      } else {
        assert.notEqual(codificado.fonte, quadroFonteVinheta);
      }
    }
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
  assert.deepEqual(fullHd.calibracaoTaxasSolicitadasBps,
    [16000000, 48000000]);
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

test('codificador por preset: 4K só perfil e nível que comportam o quadro', () => {
  const candidatas = configuracoesVideoCandidatas(null, '4k');
  assert.equal(candidatas[0].codec, 'avc1.640034');
  assert.equal(candidatas[0].width, 2160);
  assert.equal(candidatas[0].height, 3840);
  assert.equal(candidatas[0].bitrate, 105000000);
  const codecs = [...new Set(candidatas.map((c) => c.codec))];
  assert.deepEqual(codecs, ['avc1.640034', 'avc1.640033', 'avc1.4d0034']);
  assert.ok(candidatas.every((c) => c.colorSpace.fullRange === false &&
    c.framerate === 30));
  const fullHd = configuracoesVideoCandidatas(null, 'full-hd');
  assert.equal(fullHd[0].width, 1080);
  assert.equal(fullHd[0].bitrate, 29000000);
});

test('calibragem e orçamento seguem a faixa do preset', () => {
  const base = { quadrosFeitos: 600, totalQuadros: 1800, ajustesFeitos: 0,
    quadrosDesdeUltimoAjuste: Infinity, direcaoUltimoAjuste: 0 };
  assert.equal(decisaoAjusteTaxaVideo(
    { ...base, preset: '4k', projecaoMbps: 40 }).ajustar, false);
  const severo = decisaoAjusteTaxaVideo(
    { ...base, preset: '4k', projecaoMbps: 34 });
  assert.deepEqual([severo.ajustar, severo.severo, severo.direcao],
    [true, true, 1]);
  assert.equal(decisaoAjusteTaxaVideo(
    { ...base, preset: 'full-hd', projecaoMbps: 11 }).ajustar, false);
  const curva = taxaSolicitadaDaCalibracao({ preset: '4k', medicoes: [
    { bytesCalibracao: 20.3e6 / 8 * 6.4, quadrosCalibracao: 192,
      janelas: 8, taxaSolicitadaCalibracaoBps: 58000000 },
    { bytesCalibracao: 49e6 / 8 * 6.4, quadrosCalibracao: 192,
      janelas: 8, taxaSolicitadaCalibracaoBps: 175000000 },
  ] });
  assert.equal(curva.preset, '4k');
  assert.ok(curva.taxaSolicitadaBps > 58000000 &&
    curva.taxaSolicitadaBps < 175000000,
    `solicitada=${curva.taxaSolicitadaBps}`);
  const limiteVinheta = taxaSolicitadaVinhetaDaCalibracao(
    { quadros: 24, bytes: [60e6 / 8 * 0.8, 90e6 / 8 * 0.8],
      bytesChave: [0, 0] },
    [58000000, 175000000], '4k');
  assert.ok(limiteVinheta.taxaSolicitadaLimiteBps < 58000000);
  const ajustada = taxaVideoSolicitadaAjustada({ preset: '4k',
    quadrosFeitos: 600, totalQuadros: 1800,
    bytesVideoFeitos: 30e6 / 8 * 20, quadrosTrecho: 120,
    bytesTrecho: 30e6 / 8 * 4, taxaSolicitadaTrechoBps: 90000000,
    taxaSolicitadaMediaBps: 90000000, taxaEsperadaRestanteMbps: 30,
    projecaoMbps: 32, ajustesFeitos: 0, expoenteResposta: 0.55 });
  assert.ok(ajustada > 90000000, `ajustada=${ajustada}`);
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
  assert.ok(trocada.defeitos.some((d) => d.item === 'Vídeo — taxa entregue'));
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

test('aparelho que recusa o 4K nomeia a recusa e a rota, sem trocar a qualidade', async () => {
  const anteriores = {};
  for (const nome of ['VideoEncoder', 'AudioEncoder', 'AudioData',
    'VideoFrame', 'OffscreenCanvas']) anteriores[nome] = globalThis[nome];
  let instancias = 0;
  globalThis.VideoEncoder = class {
    static async isConfigSupported(config) {
      return { supported: config.width === 1080, config };
    }
    constructor() { instancias++; }
  };
  globalThis.AudioEncoder = class {
    static async isConfigSupported(config) {
      return { supported: true, config };
    }
    constructor() {}
  };
  try {
    const pacote = {
      manifesto: { pacote_id: 'teste-4k', hash_pacote: 'a'.repeat(64),
        versao_formato: '1.2',
        producao: { portal: 'municipios-bahia', manchete: 'Teste',
          slug: 'teste-4k', hash_montagem: 'b'.repeat(64) } },
      linha: { duracao_quadros: 90,
        audio: { arquivo: 'audio/audio-master.wav' } },
      textos: { materia: 'Teste\nAbertura.', legenda: 'Legenda.' },
      arquivo: async () => new Blob([new Uint8Array(44)]),
    };
    await assert.rejects(
      () => renderizarPacote(pacote, { desenhar: async () => {} },
        { preset: '4k' }),
      (erro) => erro.defeitos &&
        erro.defeitos[0].item === 'codificação de vídeo em 4K' &&
        erro.defeitos[0].rota === 'renderizar em Full HD');
    assert.equal(instancias, 0);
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
  globalThis.OffscreenCanvas = class {
    constructor(largura, altura) { this.width = largura; this.height = altura; }
    getContext() { return { setTransform() {} }; }
  };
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
    const resultado = await renderizarPacote(pacote, {
      desenhar: async (_ctx, _quadro, preset) => {
        desenhados.push(preset && preset.id);
      },
    }, { preset: '4k' });
    assert.ok(configs.length >= 3);
    assert.ok(configs.every((c) => c.width === 2160 && c.height === 3840));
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
  const bytesPorQuadro = preset === '4k' ? 160000 : 50000;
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
  assert.equal(ehCacheDoAplicativo('renderizador-editorial-v0.11.1'), true);
  assert.equal(ehCacheDoAplicativo('outro-projeto-v1'), false);
  assert.deepEqual(cachesAntigosDoAplicativo([
    'renderizador-editorial-v0.11.0', 'renderizador-editorial-v0.11.1',
    'outro-projeto-v1', 'renderizador-editorial'],
    'renderizador-editorial-v0.11.1'),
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
    /k\.startsWith\('renderizador-editorial-'\) && k !== CACHE/);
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
  assert.equal(VERSAO_APLICATIVO, '0.11.13');
  assert.deepEqual(JSON.parse(lerArquivoAplicativo('versao.json')),
    { versao: '0.11.13' });
  for (const nome of ['index.html', 'sw.js', 'app.js']) {
    const conteudo = lerArquivoAplicativo(nome);
    assert.match(conteudo, /0\.11\.13/, nome);
    assert.doesNotMatch(conteudo, /0\.11\.6/, nome);
  }
  assert.match(lerArquivoAplicativo('sw.js'),
    /renderizador-editorial-v0\.11\.13/);
  assert.match(lerArquivoAplicativo('README.md'), /A versão 0\.11\.13/);
});


test('instrumentação da etapa 1 separa parede, exclusivo, acumulado e espera', () => {
  let relogio = 1000;
  const instrumentacao = criarInstrumentacaoDesempenho({
    origemMs: 1000, agora: () => relogio });
  const encerrarCapas = instrumentacao.iniciarFase('preparacaoCapas');
  relogio = 1100; encerrarCapas();
  // Fase simultânea à seguinte: entra no acumulado e na
  // sobreposição, sem inflar o tempo exclusivo.
  instrumentacao.registrarIntervalo('sondagemParalela', 1100, 1300,
    'atividade');
  const encerrarVideo = instrumentacao.iniciarFase('renderizacaoVideo');
  relogio = 1600; encerrarVideo();
  instrumentacao.registrarDuracao('esperaFilaVideo', 200, 'espera');
  instrumentacao.registrarDuracao('desenhoEDecodificacao', 300);
  const resumo = instrumentacao.resumo(1700);
  assert.equal(resumo.identificacao,
    IDENTIFICACAO_INSTRUMENTACAO_ETAPA1);
  assert.equal(resumo.versaoOrigem, '0.11.1');
  assert.equal(VERSAO_APLICATIVO, '0.11.13');
  assert.equal(resumo.tempoParedeMs, 700);
  assert.equal(resumo.tempoExclusivoMs, 600);
  assert.equal(resumo.ociosidadeOuOutroMs, 100);
  assert.equal(resumo.margemFechamentoMs, 100);
  assert.equal(resumo.tempoAguardandoOperacaoMs, 200);
  // 100 + 200 + 500 das fases, mais 200 + 300 agregados.
  assert.equal(resumo.tempoAcumuladoAtividadesMs, 1300);
  assert.equal(resumo.sobreposicaoMs, 200);
  assert.deepEqual(resumo.mapaTemporalFases.map((f) => f.nome),
    ['preparacaoCapas', 'sondagemParalela', 'renderizacaoVideo']);
  assert.equal(resumo.mapaTemporalFases[2].inicioMs, 100);
  assert.equal(resumo.mapaTemporalFases[2].fimMs, 600);
});

import { assinaturaSondagem, limparSondagensReutilizaveis,
  sondarConfiguracao, prepararCapasArquivo,
  IDENTIFICACAO_ETAPA2_INICIALIZACAO } from '../nucleo.js';
test('etapa 2 preserva gradientes e declara identificação própria', () => {
  const nucleo = lerArquivoAplicativo('nucleo.js');
  assert.doesNotMatch(nucleo, /gradientes\.clear\(\)/);
  assert.equal(IDENTIFICACAO_ETAPA2_INICIALIZACAO,
    'otimizacao-desempenho-etapa2-inicializacao');
});

test('sondagem reutiliza somente assinatura exata, vídeo e áudio separados', async () => {
  limparSondagensReutilizaveis();
  let chamadasVideo = 0; let chamadasAudio = 0;
  class VideoEncoder {
    static async isConfigSupported(config) {
      chamadasVideo++;
      return { supported: true, config };
    }
  }
  class AudioEncoder {
    static async isConfigSupported(config) {
      chamadasAudio++;
      return { supported: true, config };
    }
  }
  const candidatas = [{ codec: 'avc1.640032', width: 1080, height: 1920,
    bitrate: 11000000, framerate: 30, bitrateMode: 'constant',
    hardwareAcceleration: 'prefer-hardware' }];
  const primeira = await sondarConfiguracao(VideoEncoder, candidatas,
    'vídeo', 'H.264');
  const reutilizada = await sondarConfiguracao(VideoEncoder,
    candidatas.map((c) => ({ ...c })), 'vídeo', 'H.264');
  assert.deepEqual(reutilizada, primeira);
  assert.equal(chamadasVideo, 1);
  // Taxa diferente é assinatura diferente: sonda de novo.
  await sondarConfiguracao(VideoEncoder,
    candidatas.map((c) => ({ ...c, bitrate: 12000000 })), 'vídeo', 'H.264');
  assert.equal(chamadasVideo, 2);
  // Áudio nunca reutiliza a sondagem de vídeo.
  await sondarConfiguracao(AudioEncoder,
    [{ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2,
      bitrate: 128000, bitrateMode: 'constant' }], 'áudio', 'AAC');
  assert.equal(chamadasAudio, 1);
  assert.notEqual(assinaturaSondagem(VideoEncoder, candidatas),
    assinaturaSondagem(AudioEncoder, candidatas));
  limparSondagensReutilizaveis();
});

test('capas preparadas em paralelo guardam a ordem declarada', async () => {
  const ordem = [];
  const arquivo = (nome, atraso) => ({
    arrayBuffer: async () => {
      ordem.push(`inicio:${nome}`);
      await new Promise((r) => setTimeout(r, atraso));
      ordem.push(`fim:${nome}`);
      return new Uint8Array([nome.length]).buffer;
    },
  });
  const pacote = { cartazes: {
    feed: { arquivo: arquivo('feed', 30), largura: 1080, altura: 1350 },
    stories: { arquivo: arquivo('stories', 5), largura: 1080, altura: 1920 },
  } };
  const capas = await prepararCapasArquivo(pacote,
    { capasDeclaradas: ['cartazes/cartaz-feed.png',
      'cartazes/cartaz-stories.png'] });
  assert.deepEqual(capas.map((c) => c.campo), ['feed', 'stories']);
  // As duas começaram antes de qualquer uma terminar: paralelo.
  assert.deepEqual(ordem.slice(0, 2), ['inicio:feed', 'inicio:stories']);
});

import { entregaJanelaCalibracao, decidirParadaCalibracaoAdaptativa,
  IDENTIFICACAO_ETAPA5_CALIBRAGEM_ADAPTATIVA } from '../nucleo.js';

function janelaAdaptativaTeste(indice, fator = 1, expoente = 0.85) {
  const quadros = 16;
  const bytesDe = (mbps) => Math.round(mbps * 1000000 *
    (quadros / 30) / 8);
  const baixo = bytesDe(8 * fator);
  const alto = bytesDe(8 * fator * Math.pow(3, expoente));
  return { inicio: indice === 0 ? 0 : indice * 200, quadros,
    tipo: 'conteudo', representaInicio: indice * 200,
    representaFim: (indice + 1) * 200, nChaves: 1,
    bytes: [baixo, alto],
    bytesChave: [Math.round(baixo * 0.2), Math.round(alto * 0.2)],
    bytesQuadrosComuns: Array.from({ length: 15 },
      () => Math.round(baixo * 0.8 / 15)) };
}

test('etapa 5 correção de chave generalizada igual à vigente em 24/1', () => {
  assert.equal(entregaJanelaCalibracao(2400, 600, 24, 1),
    2400 - 600 * (1 - 24 / 60));
  assert.ok(entregaJanelaCalibracao(1600, 400, 16, 1) > 0);
  assert.equal(IDENTIFICACAO_ETAPA5_CALIBRAGEM_ADAPTATIVA,
    'otimizacao-desempenho-etapa5-calibragem-adaptativa');
});

test('etapa 5 para cedo só com precisão e representatividade juntas', () => {
  const homogeneas = Array.from({ length: 8 },
    (_, i) => janelaAdaptativaTeste(i));
  const decisao = decidirParadaCalibracaoAdaptativa(homogeneas,
    [16000000, 48000000], 'full-hd');
  assert.equal(decisao.pararCedo, true, JSON.stringify(decisao));
  const heterogeneas = Array.from({ length: 8 },
    (_, i) => janelaAdaptativaTeste(i, i % 2 ? 2.4 : 0.5));
  const recusada = decidirParadaCalibracaoAdaptativa(heterogeneas,
    [16000000, 48000000], 'full-hd');
  assert.equal(recusada.pararCedo, false);
  assert.ok(recusada.motivos.length > 0);
  const expoenteBaixo = Array.from({ length: 8 },
    (_, i) => janelaAdaptativaTeste(i, 1, 0.52));
  const estende = decidirParadaCalibracaoAdaptativa(expoenteBaixo,
    [16000000, 48000000], 'full-hd');
  assert.equal(estende.pararCedo, false);
  assert.ok(estende.motivos.includes('expoente-fora-da-faixa'));
});

import { ResumoShaTrabalhador, estadoTrabalhadorSha,
  IDENTIFICACAO_ETAPA6A_SHA_TRABALHADOR } from '../nucleo.js';

test('etapa 6A trabalhador do SHA confere o mesmo hex coalescido', async () => {
  const ouvintes = { message: new Set(), error: new Set() };
  const resumos = new Map();
  const trabalhadorFalso = {
    addEventListener: (tipo, fn) => ouvintes[tipo].add(fn),
    removeEventListener: (tipo, fn) => ouvintes[tipo].delete(fn),
    postMessage: (dados) => {
      queueMicrotask(() => {
        let resposta = null;
        if (dados.tipo === 'inicio') resumos.set(dados.id, new Sha256());
        else if (dados.tipo === 'bloco') {
          resumos.get(dados.id).atualizar(new Uint8Array(dados.dados));
          resposta = { tipo: 'ack', id: dados.id };
        } else if (dados.tipo === 'fim') {
          resposta = { tipo: 'hex', id: dados.id,
            hex: resumos.get(dados.id).hex() };
        }
        if (resposta) {
          for (const fn of ouvintes.message) fn({ data: resposta });
        }
      });
    },
  };
  const dados = new TextEncoder().encode('a'.repeat(1500000));
  const resumo = new ResumoShaTrabalhador(trabalhadorFalso);
  for (let i = 0; i < dados.length; i += 16384) {
    await resumo.atualizar(dados.subarray(i, i + 16384));
  }
  assert.equal(await resumo.hex(), sha256Texto('a'.repeat(1500000)));
  assert.equal(IDENTIFICACAO_ETAPA6A_SHA_TRABALHADOR,
    'otimizacao-desempenho-etapa6a-sha-trabalhador');
  assert.equal(estadoTrabalhadorSha().identificacao,
    IDENTIFICACAO_ETAPA6A_SHA_TRABALHADOR);
  const arquivo = lerArquivoAplicativo('trabalhador-sha.js');
  assert.match(arquivo, /class Sha256/);
  assert.match(lerArquivoAplicativo('sw.js'), /trabalhador-sha\.js/);
});


test('portão de prontidão: salvar só com arquivo final pronto', async () => {
  const app = lerArquivoAplicativo('app.js');
  const indice = lerArquivoAplicativo('index.html');
  // Botão nasce desabilitado, com o estado nomeado na tela.
  assert.match(indice, /id="btn-salvar"[^>]*disabled/);
  assert.match(indice, /id="status-salvar"[^>]*hidden[^>]*>Processando o arquivo final/);
  // A prontidão é aguardada antes de a tela final abrir.
  const posPreparo = app.indexOf('await prepararArquivoParaSalvar(resultadoRender)');
  const posTelaFinal = app.indexOf('mostrarEtapa(4);', posPreparo);
  assert.ok(posPreparo > 0 && posTelaFinal > posPreparo);
  // Liberação só depois das pontas legíveis e do preview carregado.
  const preparo = app.slice(app.indexOf('async function prepararArquivoParaSalvar'),
    app.indexOf('function formatarTempo'));
  assert.match(preparo, /arquivo\.slice\(0, ponta\)\.arrayBuffer\(\)/);
  assert.match(preparo, /aguardarPreviewPronto/);
  assert.ok(preparo.indexOf("definirProntidaoSalvar(true") >
    preparo.indexOf('aguardarPreviewPronto'));
  // Toque cedo: guarda antes de qualquer salvamento, sem perda.
  const salvar = app.slice(app.indexOf('async function salvarVideo'),
    app.indexOf('async function salvarRelatorioRender'));
  assert.ok(salvar.indexOf('if (!arquivoProntoParaSalvar)') <
    salvar.indexOf('salvarArquivo'));
  assert.match(salvar, /salvamentoEmCurso/);
  // Arquivo de salvamento preparado uma vez, antes do toque.
  assert.match(preparo, /resultado\.arquivoSalvar =/);
  assert.match(salvar, /resultadoRender\.arquivoSalvar/);
  // Arquivo grande simulado: pontas de 1 MB provam leitura sem
  // carregar o arquivo inteiro de novo.
  const grande = new Blob([new Uint8Array(64 * 1024 * 1024)]);
  const ponta = Math.min(grande.size, 1024 * 1024);
  assert.equal((await grande.slice(0, ponta).arrayBuffer()).byteLength, ponta);
  assert.equal((await grande.slice(grande.size - ponta).arrayBuffer()).byteLength, ponta);
});

test('arquivo inteiro: releitura fecha o tamanho acima de 800 MB', async () => {
  const bytesMontados = 825352208;
  const visaoParcial = 271581184; // 259 MiB
  const tamanhos = [visaoParcial, visaoParcial, bytesMontados];
  let relendo = 0;
  const entrega = await entregarArquivoFechado(
    async () => ({ size: tamanhos.shift() }), bytesMontados,
    { esperar: async () => {}, aoRelendo: () => { relendo++; } });
  assert.equal(entrega.tamanhoFechado, true);
  assert.equal(entrega.tamanhoEntregue, bytesMontados);
  assert.equal(entrega.leituras, 3);
  assert.equal(relendo, 2);
  assert.equal(entrega.defeitoLeituraTruncada, null);
});

test('arquivo inteiro: visão parcial persistente remonta e fecha', async () => {
  const bytesMontados = 825352208;
  const visaoParcial = 271581184;
  let remontado = false;
  const entrega = await entregarArquivoFechado(
    async () => ({ size: remontado ? bytesMontados : visaoParcial }),
    bytesMontados,
    { esperar: async () => {}, limiteLeituras: 3,
      remontar: async () => { remontado = true; } });
  assert.equal(entrega.tamanhoFechado, true);
  assert.equal(entrega.remontagens, 1);
  assert.equal(entrega.defeitoLeituraTruncada, null);
});

test('arquivo inteiro: divergência persistente barra com defeito nomeado', async () => {
  const bytesMontados = 825352208;
  const visaoParcial = 271581184;
  const entrega = await entregarArquivoFechado(
    async () => ({ size: visaoParcial }), bytesMontados,
    { esperar: async () => {}, limiteLeituras: 2,
      remontar: async () => {} });
  assert.equal(entrega.tamanhoFechado, false);
  assert.equal(entrega.remontagens, 1);
  assert.equal(entrega.defeitoLeituraTruncada.item,
    'leitura truncada do arquivo fechado');
  assert.match(entrega.defeitoLeituraTruncada.medido, /271581184/);
  assert.match(entrega.defeitoLeituraTruncada.vigente, /825352208/);
  // Portão nomeia o defeito e barra o salvamento.
  const app = lerArquivoAplicativo('app.js');
  const preparo = app.slice(app.indexOf('async function prepararArquivoParaSalvar'),
    app.indexOf('function formatarTempo'));
  assert.match(preparo, /tamanhoMontado/);
  assert.match(preparo, /Leitura truncada do arquivo fechado/);
  assert.ok(preparo.indexOf('Leitura truncada') <
    preparo.indexOf('resultado.arquivoSalvar ='));
  assert.ok(preparo.indexOf("definirProntidaoSalvar(true") >
    preparo.indexOf('aguardarPreviewPronto'));
});

test('áudio conferido em amostras reais de início, meio e fim', async () => {
  const { bytes, metadados } = await montarMp4Sintetico({ quadros: 900 });
  const decoderAnterior = globalThis.AudioDecoder;
  const chunkAnterior = globalThis.EncodedAudioChunk;
  globalThis.EncodedAudioChunk = class {
    constructor(opcoes) { Object.assign(this, opcoes); }
  };
  const instalarDecoder = (comSinal) => {
    globalThis.AudioDecoder = class {
      constructor(retornos) { this.retornos = retornos; this.decodeQueueSize = 0; }
      configure() {}
      decode() {}
      async flush() {
        if (!comSinal) return;
        this.retornos.output({ numberOfFrames: 1024,
          copyTo(destino) { destino.fill(0.1); }, close() {} });
      }
      close() {}
    };
  };
  try {
    instalarDecoder(true);
    const conferencia = await conferirArquivoGerado(
      new Blob([bytes], { type: 'video/mp4' }),
      { duracaoQuadros: 900, preset: 'full-hd', metadados });
    assert.deepEqual(conferencia.defeitos, []);
    const amostras = conferencia.conferencias
      .find((c) => c.id === 'audio-amostras');
    assert.equal(amostras.ok, true);
    assert.equal(conferencia.identidade.trechos.length, 3);
    assert.ok(conferencia.identidade.trechos
      .every((trecho) => trecho.amostrasMedidas > 0 && trecho.rmsSinal > 0));
    instalarDecoder(false);
    const semAmostras = await conferirArquivoGerado(
      new Blob([bytes], { type: 'video/mp4' }),
      { duracaoQuadros: 900, preset: 'full-hd', metadados });
    const reprovada = semAmostras.conferencias
      .find((c) => c.id === 'audio-amostras');
    assert.equal(reprovada.ok, false);
    assert.ok(semAmostras.defeitos
      .some((d) => d.item === 'Áudio — amostras reais medidas'));
    assert.equal(semAmostras.conferencias
      .find((c) => c.id === 'dual-mono').ok, false);
  } finally {
    if (decoderAnterior === undefined) delete globalThis.AudioDecoder;
    else globalThis.AudioDecoder = decoderAnterior;
    if (chunkAnterior === undefined) delete globalThis.EncodedAudioChunk;
    else globalThis.EncodedAudioChunk = chunkAnterior;
  }
});

test('deslocamento de texto além do arquivo é leitura truncada nomeada', async () => {
  const { bytes, montagem } = await montarMp4Sintetico();
  const truncado = bytes.subarray(0, montagem.inicioMoov + montagem.bytesMoov);
  const analise = await analisarMp4CompletoArquivo(
    new Blob([truncado], { type: 'video/mp4' }));
  const fora = analise.trilhas
    .flatMap((trilha) => trilha.deslocamentosForaDoArquivo || []);
  assert.ok(fora.length > 0);
  assert.ok(fora.every((d) => d.deslocamento + d.tamanho > d.bytesArquivo));
});


test('garantia ampla: inventário inteiro declarado × lido, item a item', async () => {
  for (const preset of ['full-hd', '4k']) {
    const { bytes, montagem, metadados } =
      await montarMp4MetadadosCompletos(preset);
    const conferencia = await conferirArquivoGerado(
      new Blob([bytes], { type: 'video/mp4' }),
      { duracaoQuadros: 90, preset, metadados,
        bytesMontados: montagem.bytesArquivo });
    assert.deepEqual(conferencia.defeitos, [], preset);
    const itens = conferencia.itensConferidos;
    assert.ok(itens.length >= 80, `${preset}: ${itens.length} itens`);
    assert.ok(itens.every((i) => i.ok && i.titulo &&
      'declarado' in i && 'lido' in i));
    for (const id of ['estrutura.caixas', 'estrutura.ftyp',
      'estrutura.tamanho', 'trilha.vídeo.deslocamentos',
      'trilha.áudio.deslocamentos', 'trilha.legenda.deslocamentos',
      'trilha.capítulos.deslocamentos', 'tecnico.codec',
      'tecnico.cor', 'tecnico.rotacao', 'tecnico.taxa-video-declarada',
      'tecnico.taxa-audio-declarada', 'tecnico.priming',
      'metadado.titulo.itunes', 'metadado.titulo.quicktime',
      'metadado.titulo.3gpp', 'metadado.editoria.itunes',
      'metadado.descricao-longa.itunes', 'metadado.url.itunes',
      'metadado.local-do-fato.quicktime',
      'metadado.palavras-chave.3gpp', 'metadado.capa-1',
      'metadado.capa-2', 'legenda.frase-1', 'legenda.frase-2',
      'capitulos.tx3g-1', 'capitulos.chpl-2',
      'capitulos.chpl-idioma']) {
      assert.ok(itens.some((i) => i.id === id && i.ok),
        `${preset} sem item ${id}`);
    }
  }
});

test('garantia ampla: divergência ou ausência em qualquer setor reprova nomeando', async () => {
  const { bytes, montagem, metadados } =
    await montarMp4MetadadosCompletos('full-hd');
  const conferirCom = (meta) => conferirArquivoGerado(
    new Blob([bytes], { type: 'video/mp4' }),
    { duracaoQuadros: 90, preset: 'full-hd', metadados: meta,
      bytesMontados: montagem.bytesArquivo });
  const casos = [
    [{ ...metadados, titulo: 'Outro título' }, 'Metadado — Título'],
    [{ ...metadados, editoria: null }, 'Metadado — Editoria'],
    [{ ...metadados, url: null }, 'Metadado — URL'],
    [{ ...metadados, palavrasChave: ['#outra'] },
      'Metadado — palavras-chave'],
    [{ ...metadados, capas: metadados.capas.map((c, i) => i
        ? c : { ...c, bytes: new Uint8Array(c.bytes.length).fill(7) }) },
      'Capa 1'],
    [{ ...metadados, capasDeclaradasTotal: 3 },
      'Capas — declaradas × preparadas'],
    [{ ...metadados, legendaEmbutida: { idioma: 'pt-BR', frases: [
        { inicio: 0.5, fim: 1.5, texto: 'Frase trocada.' },
        ...metadados.legendaEmbutida.frases.slice(1)] } },
      'Legenda — frase 1'],
    [{ ...metadados, capitulos: [
        { inicio: 0, fim: 1.5, nome: 'Abertura trocada' },
        metadados.capitulos[1]] }, 'Capítulo 1'],
    [{ ...metadados, criadoEm: '2026-12-24T20:00:00.000Z' },
      'Metadado — Data de criação'],
  ];
  for (const [meta, trecho] of casos) {
    const conferencia = await conferirCom(meta);
    assert.ok(conferencia.defeitos.some((d) =>
      d.item.includes(trecho)), trecho);
    assert.ok(conferencia.itensConferidos.some((i) =>
      !i.ok && i.titulo.includes(trecho)), trecho);
  }
});

test('garantia ampla: truncamento em qualquer ponto nomeia os setores', async () => {
  const { bytes, montagem, metadados } =
    await montarMp4MetadadosCompletos('full-hd');
  const pontos = [
    montagem.inicioMoov + montagem.bytesMoov,
    Math.floor(bytes.length / 2),
    bytes.length - 10,
  ];
  for (const ponto of pontos) {
    const conferencia = await conferirArquivoGerado(
      new Blob([bytes.subarray(0, ponto)], { type: 'video/mp4' }),
      { duracaoQuadros: 90, preset: 'full-hd', metadados,
        bytesMontados: montagem.bytesArquivo });
    assert.ok(conferencia.defeitos.length > 0, `ponto ${ponto}`);
    assert.ok(conferencia.itensConferidos.some((i) =>
      i.id === 'estrutura.tamanho' && !i.ok));
    assert.ok(conferencia.conferencias.some((c) =>
      c.id === 'leitura-truncada-amostras' && !c.ok) ||
      conferencia.itensConferidos.some((i) => !i.ok &&
        i.id.endsWith('.deslocamentos')));
  }
});

test('garantia ampla: entrega fecha em arquivo pequeno, médio e grande', async () => {
  for (const bytesMontados of [1024, 50 * 1024 * 1024, 825352208]) {
    const parcial = Math.floor(bytesMontados / 3);
    const tamanhos = [parcial, bytesMontados];
    const entrega = await entregarArquivoFechado(
      async () => ({ size: tamanhos.shift() }), bytesMontados,
      { esperar: async () => {} });
    assert.equal(entrega.tamanhoFechado, true);
    const barrada = await entregarArquivoFechado(
      async () => ({ size: parcial }), bytesMontados,
      { esperar: async () => {}, limiteLeituras: 2 });
    assert.equal(barrada.tamanhoFechado, false);
    assert.equal(barrada.defeitoLeituraTruncada.item,
      'leitura truncada do arquivo fechado');
  }
});

test('garantia ampla: áudio sem medição real não aprova no vazio', async () => {
  const { bytes, metadados } = await montarMp4Sintetico();
  const anterior = globalThis.AudioDecoder;
  delete globalThis.AudioDecoder;
  try {
    const conferencia = await conferirArquivoGerado(
      new Blob([bytes], { type: 'video/mp4' }),
      { duracaoQuadros: 90, preset: 'full-hd', metadados,
        amostrasAudioReais: true });
    assert.equal(conferencia.conferencias
      .find((c) => c.id === 'audio-amostras').ok, false);
    assert.equal(conferencia.conferencias
      .find((c) => c.id === 'dual-mono').ok, false);
  } finally {
    if (anterior !== undefined) globalThis.AudioDecoder = anterior;
  }
});

test('garantia ampla: portões de salvamento provam cada setor', () => {
  const app = lerArquivoAplicativo('app.js');
  const nucleo = lerArquivoAplicativo('nucleo.js');
  const preparo = app.slice(app.indexOf('async function prepararArquivoParaSalvar'),
    app.indexOf('function formatarTempo'));
  assert.match(preparo, /arquivoSalvar\.size !== tamanhoMontado/);
  assert.match(preparo, /inicioLido\.byteLength !== ponta/);
  assert.match(preparo, /duracaoPreviewConfere/);
  const salvar = app.slice(app.indexOf('async function salvarVideo'),
    app.indexOf('async function salvarRelatorioRender'));
  assert.match(salvar, /paraSalvar\.size !== tamanhoMontado/);
  assert.match(nucleo, /parte preservada da renderização/);
  assert.match(nucleo, /áudio codificado/);
  assert.match(nucleo, /conferencia\.defeitos\.length === 0/);
  assert.match(nucleo, /itensConferidos/);
});

test('áudio codificado: excedente de fecho do codificador confere, ausência e falta reprovam', () => {
  // Excedentes medidos nos relatórios reais do aparelho.
  for (const [quadros, amostrasAac] of [[4716, 7371], [1526, 2387],
      [1485, 2323], [4774, 7462], [3143, 4913]]) {
    assert.equal(duracaoAudioCodificadaConfere(quadros * 1600,
      amostrasAac, amostrasAac * 1024), true);
  }
  assert.equal(duracaoAudioCodificadaConfere(1526 * 1600, 0, 0), false);
  assert.equal(duracaoAudioCodificadaConfere(1526 * 1600, 1000,
    1000 * 1024), false);
  assert.equal(duracaoAudioCodificadaConfere(1526 * 1600, 3000,
    3000 * 1024), false);
});


import { deduplicarDefeitos, aplicarTentativaHistorico,
  aplicarSalvamentoHistorico, normalizarRegistroHistorico }
  from '../nucleo.js';

test('histórico com prova: relatório completo, tamanhos e tentativa superada', async () => {
  let registro = montarRegistroHistorico({ manifesto: manifestoHistorico,
    textos: textosHistorico, agora: new Date('2026-12-30T23:30:00.000Z') });
  registro = aplicarTentativaHistorico(registro, 'falha',
    new Date('2026-12-30T23:34:05.000Z'), 'full-hd');
  assert.equal(registro.ultimaTentativa.estado, 'falha');
  const relatorio = { versao: '0.11.13', conferenciaAprovada: true,
    defeitos: [],
    arquivo: { nome: 'video.mp4', bytes: 363712682 },
    entregaArquivo: { bytesMontados: 363712682,
      tamanhoEntregue: 363712682, bytesParaSalvar: null,
      bytesSalvos: null, tamanhoFechado: true },
    itensConferidos: [
      { id: 'tecnico.codec', titulo: 'Vídeo — codec, perfil e nível',
        ok: true, declarado: 'H.264 High nível 4.1 ou acima',
        lido: 'avc1.640029, High nível 4.1' },
      { id: 'audio.amostras-reais',
        titulo: 'Áudio — amostras reais medidas', ok: true,
        declarado: 'início, meio e fim medidos com sinal',
        lido: 'início: 96256 amostras, RMS 0.1200' }],
    identidadeCanais: { amostrasMedidas: 96256,
      trechos: [{ nome: 'início', amostrasMedidas: 96256,
        rmsSinal: 0.12 }] },
    renderizacao: { tempoMs: 109700, quadrosPorSegundo: 66 },
    especificacoes: { duracaoSegundos: 241.1,
      video: { largura: 1080, altura: 1920, quadros: 7233,
        taxaMbps: 11.913 },
      audio: { canais: 2, amostragemHz: 48000, taxaKbps: 128 } } };
  registro = aplicarRenderizacaoHistorico(registro, relatorio,
    { size: 363712682 }, new Date('2026-12-30T23:38:28.000Z'));
  // A falha antiga vira tentativa anterior superada nomeada; a última
  // tentativa corrente é a renderização concluída.
  assert.equal(registro.ultimaTentativa, null);
  assert.equal(registro.tentativaAnteriorSuperada.estado, 'falha');
  assert.equal(registro.tentativaAnteriorSuperada.superadaEm,
    '2026-12-30T23:38:28.000Z');
  assert.deepEqual(registro.ultimaRenderizacao.tamanhos,
    { montado: 363712682, entregue: 363712682, paraSalvar: null,
      salvo: null });
  assert.equal(registro.ultimaRenderizacao.relatorioCompleto
    .itensConferidos.length, 2);
  registro = aplicarSalvamentoHistorico(registro,
    { bytesSalvos: 363712682, bytesParaSalvar: 363712682,
      desfecho: 'compartilhado',
      agora: new Date('2026-12-30T23:40:00.000Z') });
  assert.equal(registro.ultimaRenderizacao.tamanhos.salvo, 363712682);
  assert.equal(registro.ultimaRenderizacao.relatorioCompleto
    .entregaArquivo.bytesSalvos, 363712682);
  const zip = historicoParaZip([registro],
    new Date('2026-12-30T23:52:30.000Z'));
  const arquivo = new Blob([zip], { type: 'application/zip' });
  const entradas = (await listarZip(arquivo)).map((e) => e.caminho);
  assert.ok(entradas.some((c) =>
    c.endsWith('/relatorio-renderizacao.json')));
  const restaurados = await lerHistoricoZip(arquivo);
  const prova = restaurados[0].ultimaRenderizacao.relatorioCompleto;
  assert.equal(prova.itensConferidos[0].lido,
    'avc1.640029, High nível 4.1');
  assert.equal(prova.identidadeCanais.trechos[0].amostrasMedidas, 96256);
  assert.equal(prova.entregaArquivo.bytesMontados, 363712682);
  assert.equal(prova.entregaArquivo.tamanhoEntregue, 363712682);
  assert.equal(prova.entregaArquivo.bytesSalvos, 363712682);
  assert.equal(restaurados[0].ultimaTentativa, null);
  assert.equal(restaurados[0].tentativaAnteriorSuperada.estado, 'falha');
  // Registro antigo importado, com falha ao lado do sucesso, normaliza.
  const antigo = normalizarRegistroHistorico({ ...registro,
    ultimaTentativa: { estado: 'falha',
      em: '2026-12-30T23:34:05.000Z', qualidade: null },
    tentativaAnteriorSuperada: null });
  assert.equal(antigo.ultimaTentativa, null);
  assert.equal(antigo.tentativaAnteriorSuperada.estado, 'falha');
});

test('defeito único: mesmo fato nomeado uma vez, setor vence geral', () => {
  const defeitos = deduplicarDefeitos([
    { item: 'Perfil e nível do codec', medido: 'avc1.640029',
      vigente: 'nível do preset', rota: 'x' },
    { item: 'Vídeo — codec, perfil e nível',
      medido: 'avc1.640029, High nível 4.1',
      vigente: 'H.264 High nível 4.1 ou acima', rota: 'x' },
    { item: 'Vídeo — taxa entregue', medido: '9 Mbps',
      vigente: '10–12', rota: 'x' },
    { item: 'Áudio — taxa entregue', medido: '90 kbps',
      vigente: '110–145', rota: 'x' },
    { item: 'Vídeo — taxa entregue', medido: '9 Mbps',
      vigente: '10–12', rota: 'x' },
  ]);
  assert.equal(defeitos.length, 3);
  assert.ok(defeitos.some((d) =>
    d.item === 'Vídeo — codec, perfil e nível'));
  assert.ok(!defeitos.some((d) =>
    d.item === 'Perfil e nível do codec'));
});

test('nível de codec Full HD: contrato verdadeiro 4.1 aprova, abaixo reprova uma vez', async () => {
  const preset = presetSaida('full-hd');
  assert.equal(preset.nivelMinimoCodec, 4.1);
  assert.equal(preset.codecsVideo[0], 'avc1.640029');
  assert.match(preset.contratoNivelCodec, /nível 4\.1/);
  assert.equal(presetSaida('4k').nivelMinimoCodec, 5.1);
  const { bytes, montagem, metadados } =
    await montarMp4MetadadosCompletos('full-hd');
  const comNivel = (nivel) => {
    const copia = new Uint8Array(bytes);
    for (let i = 0; i + 3 < copia.length; i++) {
      if (copia[i] === 1 && copia[i + 1] === 0x64 &&
          copia[i + 2] === 0 && copia[i + 3] === 0x34) {
        copia[i + 3] = nivel;
        return copia;
      }
    }
    throw new Error('avcC não encontrado');
  };
  const aprovado = await conferirArquivoGerado(
    new Blob([comNivel(0x29)], { type: 'video/mp4' }),
    { duracaoQuadros: 90, preset: 'full-hd', metadados,
      bytesMontados: montagem.bytesArquivo });
  assert.deepEqual(aprovado.defeitos, []);
  const itemCodec = aprovado.itensConferidos
    .find((i) => i.id === 'tecnico.codec');
  assert.equal(itemCodec.ok, true);
  assert.match(itemCodec.declarado, /nível 4\.1/);
  assert.match(itemCodec.lido, /avc1\.640029/);
  const reprovado = await conferirArquivoGerado(
    new Blob([comNivel(0x28)], { type: 'video/mp4' }),
    { duracaoQuadros: 90, preset: 'full-hd', metadados,
      bytesMontados: montagem.bytesArquivo });
  const defeitosCodec = reprovado.defeitos
    .filter((d) => d.item.includes('codec'));
  assert.equal(defeitosCodec.length, 1);
  assert.equal(defeitosCodec[0].item,
    'Vídeo — codec, perfil e nível');
});

test('memória do salvamento: liberação solta setores e salvar não copia', async () => {
  const { liberarRecursosRenderizacao, arquivoParaSalvar } =
    await import('../nucleo.js');
  let fechou = false;
  const renderizador = { fechar() { fechou = true; } };
  const pacote = { videos: new Map([['a', {}]]),
    imagens: new Map([['b', {}]]), fontes: new Map() };
  const canvas = { width: 2160, height: 3840,
    getContext: () => ({ clearRect() {} }) };
  const liberados = liberarRecursosRenderizacao(
    { renderizador, pacote, canvases: [canvas, null] });
  assert.equal(fechou, true);
  assert.equal(pacote.videos.size, 0);
  assert.equal(pacote.imagens.size, 0);
  assert.equal(canvas.width, 1);
  assert.equal(canvas.height, 1);
  assert.ok(liberados.length >= 3);
  // Arquivo já nomeado e tipado vai como está, sem cópia; o demais
  // referencia as partes entregues, sem ler os bytes.
  const pronto = new File([new Uint8Array(10)], 'video-x.mp4',
    { type: 'video/mp4' });
  assert.equal(arquivoParaSalvar(pronto, 'video-x.mp4'), pronto);
  const entregue = new Blob([new Uint8Array(10)]);
  const paraSalvar = arquivoParaSalvar(entregue, 'video-x.mp4');
  assert.equal(paraSalvar.name, 'video-x.mp4');
  assert.equal(paraSalvar.type, 'video/mp4');
  assert.equal(paraSalvar.size, 10);
});

test('memória do salvamento: peça concluída recuperada sem renderizar de novo', async () => {
  const { obterRaizArmazenamento, guardarPecaConcluida,
    lerPecaConcluida, descartarPecaConcluida,
    limparSaidasAnteriores } = await import('../nucleo.js');
  const raiz = await obterRaizArmazenamento();
  const saida = await raiz.getDirectoryHandle('saida', { create: true });
  const relatorio = { versao: VERSAO_APLICATIVO, defeitos: [],
    pacote: { manchete: 'Peça de prova', slug: 'peca-de-prova',
      hashPacote: 'hash-prova' },
    entregaArquivo: { bytesMontados: 5, tamanhoEntregue: 5,
      tamanhoFechado: true } };
  const handle = await saida.getFileHandle('video-peca-de-prova.mp4',
    { create: true });
  const escrita = await handle.createWritable();
  await escrita.write(new Uint8Array([1, 2, 3, 4, 5]));
  await escrita.close();
  await guardarPecaConcluida({ nomeArquivo: 'video-peca-de-prova.mp4',
    tamanhoMontado: 5, relatorio });
  const recuperada = await lerPecaConcluida();
  assert.equal(recuperada.recuperada, true);
  assert.equal(recuperada.recuperacaoFalhou, false);
  assert.equal(recuperada.arquivo.size, 5);
  assert.equal(recuperada.tamanhoMontado, 5);
  assert.equal(recuperada.defeitoLeituraTruncada, null);
  assert.equal(recuperada.relatorio.pacote.manchete, 'Peça de prova');
  // A limpeza da abertura preserva a saída com a peça guardada.
  assert.equal(await limparSaidasAnteriores(), false);
  assert.ok(await lerPecaConcluida());
  // Tamanho divergente volta nomeado como leitura truncada.
  await guardarPecaConcluida({ nomeArquivo: 'video-peca-de-prova.mp4',
    tamanhoMontado: 9, relatorio });
  const truncada = await lerPecaConcluida();
  assert.match(truncada.defeitoLeituraTruncada.item,
    /leitura truncada/);
  // Marcador sem arquivo é defeito nomeado, nunca perda silenciosa.
  await guardarPecaConcluida({ nomeArquivo: 'video-ausente.mp4',
    tamanhoMontado: 9, relatorio });
  const ausente = await lerPecaConcluida();
  assert.equal(ausente.recuperacaoFalhou, true);
  assert.match(ausente.defeitos[0].item, /recuperação/);
  await descartarPecaConcluida();
  assert.equal(await lerPecaConcluida(), null);
});

test('recuperação estável: relatório leve, sem bytes de mídia no JSON', async () => {
  const { enxugarRelatorio, aplicarRenderizacaoHistorico } =
    await import('../nucleo.js');
  const capa = new Uint8Array(208732).fill(7);
  const relatorio = { versao: VERSAO_APLICATIVO,
    conferenciaAprovada: true, defeitos: [],
    pacote: { manchete: 'Peça grande', slug: 'peca-grande',
      hashPacote: 'hash-grande' },
    especificacoes: { metadados: { capas: [
      { tipo: 'image/jpeg', bytes: capa.length, conteudo: capa }] } },
    metadados: { lidosDoArquivo: { capas: [
      { tipo: 'image/jpeg', bytes: capa.length,
        conteudo: Object.fromEntries(
          [...capa.slice(0, 200)].map((b, i) => [i, b])) }] } },
    entregaArquivo: { bytesMontados: 1155320508,
      tamanhoEntregue: 1155320508, tamanhoFechado: true } };
  const leve = enxugarRelatorio(relatorio);
  assert.equal(leve.especificacoes.metadados.capas[0].conteudo,
    undefined);
  assert.equal(leve.especificacoes.metadados.capas[0]
    .conteudoConferido, true);
  assert.equal(leve.especificacoes.metadados.capas[0].bytes, 208732);
  assert.equal(leve.metadados.lidosDoArquivo.capas[0].conteudo,
    undefined);
  assert.ok(JSON.stringify(leve).length < 4000);
  const registro = aplicarRenderizacaoHistorico(
    { id: 'hash-grande', ultimaTentativa: null }, relatorio,
    { name: 'video-peca-grande.mp4', size: 1155320508 });
  assert.ok(JSON.stringify(
    registro.ultimaRenderizacao.relatorioCompleto).length < 4000);
});

test('recuperação estável: queda não vira laço, abertura manual nomeada', async () => {
  const { obterRaizArmazenamento, guardarPecaConcluida,
    lerResumoPecaConcluida, decidirAberturaPecaGuardada,
    registrarInicioApresentacaoPeca, registrarApresentacaoEstavelPeca,
    registrarInicioSalvamentoPeca, registrarFimSalvamentoPeca,
    lerPecaConcluida, descartarPecaConcluida,
    NOME_PECA_CONCLUIDA } = await import('../nucleo.js');
  const raiz = await obterRaizArmazenamento();
  const saida = await raiz.getDirectoryHandle('saida', { create: true });
  const relatorio = { versao: VERSAO_APLICATIVO, defeitos: [],
    conferenciaAprovada: true,
    pacote: { manchete: 'Peça estável', slug: 'peca-estavel',
      hashPacote: 'hash-estavel' },
    preset: { nome: '4K' },
    especificacoes: { duracaoSegundos: 229.5, metadados: { capas: [
      { tipo: 'image/jpeg', bytes: 3,
        conteudo: new Uint8Array([1, 2, 3]) }] } },
    entregaArquivo: { bytesMontados: 5, tamanhoEntregue: 5,
      tamanhoFechado: true } };
  const handle = await saida.getFileHandle('video-peca-estavel.mp4',
    { create: true });
  const escrita = await handle.createWritable();
  await escrita.write(new Uint8Array([1, 2, 3, 4, 5]));
  await escrita.close();
  await guardarPecaConcluida({ nomeArquivo: 'video-peca-estavel.mp4',
    tamanhoMontado: 5, relatorio });
  // Abertura lê só o resumo pequeno e decide apresentar uma vez.
  let resumo = await lerResumoPecaConcluida();
  assert.equal(resumo.manchete, 'Peça estável');
  assert.equal(resumo.relatorio, undefined);
  assert.equal(decidirAberturaPecaGuardada(resumo).caminho,
    'apresentar');
  // Queda durante a apresentação: bandeira fica e a abertura
  // seguinte é manual, sem repetir o caminho pesado.
  await registrarInicioApresentacaoPeca();
  resumo = await lerResumoPecaConcluida();
  assert.equal(decidirAberturaPecaGuardada(resumo).caminho, 'manual');
  assert.match(decidirAberturaPecaGuardada(resumo).motivo,
    /recuperação anterior/);
  await registrarApresentacaoEstavelPeca();
  resumo = await lerResumoPecaConcluida();
  assert.equal(decidirAberturaPecaGuardada(resumo).caminho,
    'apresentar');
  // Queda durante o salvamento: abertura seguinte manual, peça
  // preservada e legível pelo toque.
  await registrarInicioSalvamentoPeca();
  resumo = await lerResumoPecaConcluida();
  assert.equal(decidirAberturaPecaGuardada(resumo).caminho, 'manual');
  assert.match(decidirAberturaPecaGuardada(resumo).motivo,
    /salvamento anterior/);
  const peca = await lerPecaConcluida();
  assert.equal(peca.arquivo.size, 5);
  assert.equal(peca.relatorio.especificacoes.metadados.capas[0]
    .conteudo, undefined);
  await registrarFimSalvamentoPeca();
  resumo = await lerResumoPecaConcluida();
  assert.equal(resumo.salvamentoEmCurso, false);
  assert.equal(decidirAberturaPecaGuardada(resumo).caminho, 'manual');
  // Marcador antigo migra uma vez, enxugado, e abre manual.
  await descartarPecaConcluida();
  const antigo = await saida.getFileHandle(NOME_PECA_CONCLUIDA,
    { create: true });
  const escritaAntiga = await antigo.createWritable();
  await escritaAntiga.write(JSON.stringify({ versao: 1,
    nomeArquivo: 'video-peca-estavel.mp4', tamanhoMontado: 5,
    guardadaEm: '2026-12-31T03:25:51.000Z', relatorio }));
  await escritaAntiga.close();
  resumo = await lerResumoPecaConcluida();
  assert.equal(resumo.migradaDeFormatoAntigo, true);
  assert.equal(decidirAberturaPecaGuardada(resumo).caminho, 'manual');
  const migrada = await lerPecaConcluida();
  assert.equal(migrada.arquivo.size, 5);
  assert.equal(migrada.relatorio.pacote.manchete, 'Peça estável');
  await descartarPecaConcluida();
  assert.equal(await lerResumoPecaConcluida(), null);
  assert.equal(decidirAberturaPecaGuardada(null).caminho, 'nenhuma');
});

test('salvamento único: um botão Salvar, um caminho pelo seletor', () => {
  const app = lerArquivoAplicativo('app.js');
  const indice = lerArquivoAplicativo('index.html');
  // Um botão Salvar na tela final e um no cartão manual estável,
  // sem rota separada de Fotos nem opção de exportar o vídeo.
  assert.match(indice, /id="btn-salvar"[^>]*disabled[^>]*>[\s\S]*?<\/svg>Salvar<\/button>/);
  assert.match(indice,
    /id="btn-peca-guardada-salvar"[^>]*>Salvar<\/button>/);
  assert.doesNotMatch(indice, /Salvar em Fotos|Exportar arquivo/);
  // Tela final limpa: sem resumo nem informação adicional junto ao
  // botão; estado nomeado oculto quando pronto, aviso só de defeito.
  assert.doesNotMatch(indice, /resumo-pronto/);
  assert.match(indice, /id="status-salvar"[^>]*hidden/);
  assert.match(indice, /id="aviso-pronto"[^>]*hidden/);
  assert.doesNotMatch(app, /resumo-pronto|Vídeo pronto para salvar/);
  assert.match(app, /estado\.hidden = pronto/);
  assert.doesNotMatch(indice,
    /btn-exportar-video|btn-peca-guardada-exportar/);
  // Um caminho só: seletor do aparelho pelo download do arquivo,
  // sem folha de compartilhamento em nenhum salvamento.
  assert.doesNotMatch(app, /navigator\.share|navigator\.canShare/);
  assert.doesNotMatch(app,
    /compartilharArquivo|exportarArquivo|salvarEmFotos|exportarVideoPronto/);
  const unico = app.slice(app.indexOf('function salvarArquivo'),
    app.indexOf('// Modo de armazenamento'));
  assert.match(unico, /URL\.createObjectURL\(arquivo\)/);
  assert.match(unico, /link\.download = arquivo\.name/);
  assert.match(unico, /revogarUrlTemporariaDepois\(url\)/);
  // Vídeo, cartazes, relatório, histórico e diagnóstico pelo mesmo
  // salvamento.
  for (const uso of ['salvarArquivo(paraSalvar)', 'salvarArquivo(arquivo)']) {
    assert.ok(app.includes(uso), uso);
  }
  assert.equal((app.match(/salvarArquivo\(/g) || []).length, 6);
  // Portão, tamanho salvo e desfecho nomeado no caminho único, e o
  // cartão manual chama o mesmo salvamento da tela final.
  const salvar = app.slice(app.indexOf('async function salvarVideo'),
    app.indexOf('async function salvarRelatorioRender'));
  assert.ok(salvar.indexOf('if (!arquivoProntoParaSalvar)') <
    salvar.indexOf('salvarArquivo(paraSalvar)'));
  assert.match(salvar, /paraSalvar\.size !== tamanhoMontado/);
  assert.match(salvar, /entregaRelatorio\.bytesSalvos = paraSalvar\.size/);
  assert.match(salvar, /entregaRelatorio\.desfechoSalvamento = desfecho/);
  assert.match(salvar, /registrarInicioSalvamentoPeca/);
  assert.match(salvar, /descartarPecaConcluida/);
  assert.match(app, /\$\('btn-salvar'\)\.addEventListener\('click', salvarVideo\)/);
  const cartao = app.slice(
    app.indexOf("$('btn-peca-guardada-salvar')"),
    app.indexOf("$('btn-peca-guardada-abrir')"));
  assert.match(cartao, /await salvarVideo\(\)/);
});
