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
    assert.ok(resultado.defeitos.some((d) => d.item === 'Taxa de áudio'));
    assert.ok(resultado.relatorio.conferencias.some(
      (c) => c.id === 'taxa-audio' && !c.ok));
    assert.equal(resultado.relatorio.renderizacao.configuracaoAudio.bitrateMode,
      'constant');
    assert.equal(instanciasAudio, 1);
    assert.equal(resultado.relatorio.renderizacao.configuracaoVideo.bitrateMode,
      'constant');
    // A pré-renderização leve rodou antes, em 360 × 640, e a
    // solicitação da renderização completa nasceu dela.
    assert.equal(resultado.relatorio.renderizacao.taxaVideo.calibracao.largura,
      360);
    assert.equal(resultado.relatorio.renderizacao.configuracaoVideo.taxaSolicitadaBps,
      17000000);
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

import { taxaVideoSolicitadaCalibrada,
  taxaVideoSolicitadaAjustada, projecaoFechamentoTaxaVideo,
  janelasCalibracaoTaxaVideo,
  taxaSolicitadaDaCalibracao, lerFatorCalibracao,
  guardarFatorCalibracao } from '../nucleo.js';

test('pré-renderização leve amostra a peça inteira e traduz a fração', () => {
  const janelas = janelasCalibracaoTaxaVideo(2705);
  assert.equal(janelas.length, 8);
  assert.equal(janelas.reduce((t, j) => t + j.quadros, 0), 288);
  // Janelas centradas em fatias iguais: nenhuma colada na abertura
  // nem na vinheta, pesando na amostra mais do que na peça.
  assert.ok(janelas[0].inicio > 0);
  assert.ok(janelas[7].inicio + janelas[7].quadros < 2705);
  assert.ok(janelas.every((j, i) => i === 0 ||
    j.inicio > janelas[i - 1].inicio));
  // Medição real no aparelho: a amostra leve entregou fração de
  // 0,4205 da solicitação de referência e a resolução cheia só
  // 0,219 da efetiva — razão de 0,52. Com o fator nascido dessa
  // medição, a mesma amostra pede a solicitação que fecha a peça
  // perto de 10,6 Mbps — abaixo do centro, porque o teto
  // de 12 é duro e o erro do fator já fechou uma peça em
  // 12,006 —, e não os 23,3 Mbps que entregaram 9,72.
  const solicitadaBaixa = Math.round(36000000 / 9);
  const bytesCeu = Math.round(solicitadaBaixa * 0.4205 / 30 / 8) * 288;
  const ceu = taxaSolicitadaDaCalibracao({ bytesCalibracao: bytesCeu,
    quadrosCalibracao: 288, taxaSolicitadaCalibracaoBps: solicitadaBaixa });
  assert.ok(ceu.taxaSolicitadaBps >= 44000000 &&
    ceu.taxaSolicitadaBps <= 47000000, `ceu=${ceu.taxaSolicitadaBps}`);
  assert.ok(Math.abs(ceu.taxaSolicitadaBps / 1000000 * 0.219 - 10.6) < 0.7);
  // Medição real da 0.6.12 que fechou em 12,006 Mbps sem ajuste:
  // amostra leve com fração de 0,6507 e fator contaminado de
  // 0,6491 estimou 0,4224 e pediu 25,6 Mbps, mas a resolução
  // cheia entregou fração de 0,469. Mirando 10,6, a mesma
  // medição pede 25,1 Mbps e, repetindo a fração cheia,
  // fecha perto de 11,77 — dentro da faixa, sem passar do teto.
  const bytesChuva = Math.round(solicitadaBaixa * 0.6507 / 30 / 8) * 288;
  const chuva = taxaSolicitadaDaCalibracao({ bytesCalibracao: bytesChuva,
    quadrosCalibracao: 288, taxaSolicitadaCalibracaoBps: solicitadaBaixa,
    fatorCorrecao: 0.6491 });
  assert.ok(chuva.taxaSolicitadaBps >= 24800000 &&
    chuva.taxaSolicitadaBps <= 25400000,
    `chuva=${chuva.taxaSolicitadaBps}`);
  assert.ok(chuva.taxaSolicitadaBps / 1000000 * 0.469 <= 12 &&
    chuva.taxaSolicitadaBps / 1000000 * 0.469 >= 11.5,
    `fecho=${chuva.taxaSolicitadaBps / 1000000 * 0.469}`);
  // Peça movimentada entrega fração grande na amostra: a
  // solicitação cai para a casa dos 23 Mbps.
  const bytesMovimento = Math.round(solicitadaBaixa * 0.85 / 30 / 8) * 288;
  const movimento = taxaSolicitadaDaCalibracao({
    bytesCalibracao: bytesMovimento, quadrosCalibracao: 288,
    taxaSolicitadaCalibracaoBps: solicitadaBaixa });
  assert.ok(movimento.taxaSolicitadaBps >= 22000000 &&
    movimento.taxaSolicitadaBps <= 25000000,
    `movimento=${movimento.taxaSolicitadaBps}`);
  assert.equal(taxaSolicitadaDaCalibracao({ bytesCalibracao: 0,
    quadrosCalibracao: 288, taxaSolicitadaCalibracaoBps: solicitadaBaixa }),
    null);
});

test('fator de tradução aprende a razão observada, sem piso antigo', () => {
  const anterior = globalThis.localStorage;
  const guardado = new Map([
    ['renderizador-editorial:fator-calibracao-taxa',
      JSON.stringify({ fator: 0.95 })]]);
  globalThis.localStorage = {
    getItem: (chave) => guardado.get(chave) ?? null,
    setItem: (chave, valor) => guardado.set(chave, valor),
  };
  try {
    // O fator guardado pela tradução anterior não vale: nasce o
    // medido na peça real, 0,55.
    assert.equal(lerFatorCalibracao(), 0.55);
    // Razão observada de 0,52 entra no aprendizado sem piso de 0,8
    // impedindo chegar nela.
    guardarFatorCalibracao(0.4205, 0.219);
    const aprendido = lerFatorCalibracao();
    assert.ok(aprendido > 0.50 && aprendido < 0.55,
      `aprendido=${aprendido}`);
    // Renderização com ajuste da trava não ensina o fator: a
    // solicitação mudou no caminho e a fração contra a efetiva
    // ponderada contamina a tradução — foi assim que o fator
    // caiu para 0,6491 e a peça seguinte fechou em 12,006 Mbps
    // com razão verdadeira de 0,7208. Com três ajustes, o fator
    // guardado não se move; sem ajuste, aprende a razão.
    guardarFatorCalibracao(0.6507, 0.412, 3);
    assert.equal(lerFatorCalibracao(), aprendido);
    guardarFatorCalibracao(0.6507, 0.469, 0);
    assert.ok(lerFatorCalibracao() > aprendido,
      `semAjuste=${lerFatorCalibracao()}`);
  } finally {
    if (anterior === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = anterior;
  }
});

test('solicitação inicial nasce das medições reais, aprendizado com passo curto', () => {
  // Sem medição guardada, vale a calibrada das medições reais do
  // aparelho: 30,9 Mbps solicitados entregaram 11,43 Mbps e 31,1
  // entregaram 11,19 Mbps na peça inteira.
  assert.equal(taxaVideoSolicitadaCalibrada(), 29000000);
  assert.equal(taxaVideoSolicitadaCalibrada(null), 29000000);
  assert.equal(taxaVideoSolicitadaCalibrada(
    { taxaSolicitadaBps: 30900000, taxaMedidaMbps: 11.432 }), 29700000);
  // O aprendizado entre peças só desloca a inicial com passo de
  // 10% e faixa sã de 26 a 34 Mbps: a fração entregue depende do
  // conteúdo, e a peça anterior não decide esta. Peça movimentada
  // que entregou 11,59 com 24,7 solicitados não derruba a inicial
  // da seguinte para o piso antigo de 24.
  assert.equal(taxaVideoSolicitadaCalibrada(
    { taxaSolicitadaBps: 24700000, taxaMedidaMbps: 11.589 }), 26000000);
  assert.equal(taxaVideoSolicitadaCalibrada(
    { taxaSolicitadaBps: 29000000, taxaMedidaMbps: 12.4 }), 26100000);
  assert.equal(taxaVideoSolicitadaCalibrada(
    { taxaSolicitadaBps: 29000000, taxaMedidaMbps: 8 }), 31900000);
  assert.equal(taxaVideoSolicitadaCalibrada(
    { taxaSolicitadaBps: 46000000, taxaMedidaMbps: 16.61 }), 34000000);
});

test('ajuste durante a renderização corrige pela fração entregue no conteúdo', () => {
  // Céu quase parado: 24 Mbps solicitados entregaram 5,80 Mbps na
  // peça inteira (24%). No primeiro trecho de 160 quadros dessa
  // peça, a solicitação seguinte sobe com passo curto de 25%,
  // sem dobrar de uma vez e oscilar nos trechos seguintes.
  const bytesTrechoCeu = Math.round(5.80 * 1000000 / 8 * (160 / 30));
  const ajustadaCeu = taxaVideoSolicitadaAjustada({
    quadrosFeitos: 160, totalQuadros: 2705,
    bytesVideoFeitos: bytesTrechoCeu, quadrosTrecho: 160,
    bytesTrecho: bytesTrechoCeu, taxaSolicitadaTrechoBps: 24000000 });
  assert.ok(ajustadaCeu >= 29000000 && ajustadaCeu <= 31000000,
    `ajustadaCeu=${ajustadaCeu}`);
  // Peça movimentada entregando fração grande: a solicitação
  // seguinte cai, para o restante não passar do teto de 12.
  const bytesTrechoMovimento = Math.round(15.95 * 1000000 / 8 * (160 / 30));
  const ajustadaMovimento = taxaVideoSolicitadaAjustada({
    quadrosFeitos: 160, totalQuadros: 2705,
    bytesVideoFeitos: bytesTrechoMovimento, quadrosTrecho: 160,
    bytesTrecho: bytesTrechoMovimento,
    taxaSolicitadaTrechoBps: 29000000 });
  assert.ok(ajustadaMovimento >= 17000000 &&
    ajustadaMovimento <= 22000000,
    `ajustadaMovimento=${ajustadaMovimento}`);
});

test('trava não persegue o centro nem passa do teto no trecho final', () => {
  // Medição real que fechou em 12,06 Mbps: calibragem certa com
  // 23,4 Mbps solicitados e trecho entregue a 10,31 Mbps até o
  // quadro 2.080 de 3.060; a trava antiga, mirando 11 Mbps com
  // passo de 60% e pesando a previsão leve do restante, subiu
  // para 29,5 e depois 37,8 Mbps, e o trecho final entregou
  // fração maior que a prevista, passando do teto. Com alvo de
  // correção de 10,7, passo de subida de 25% e a entrega cheia
  // pesando mais que a previsão leve, as mesmas medições pedem
  // bem menos.
  const bytesAte2080 = Math.round(10.305 * 1000000 / 8 * (2080 / 30));
  const primeira = taxaVideoSolicitadaAjustada({
    quadrosFeitos: 2080, totalQuadros: 3060,
    bytesVideoFeitos: bytesAte2080, quadrosTrecho: 2080,
    bytesTrecho: bytesAte2080, taxaSolicitadaTrechoBps: 23400000,
    taxaSolicitadaMediaBps: 23400000,
    fracaoEstimadaCalibracao: 0.4699,
    fracaoEsperadaRestante: 9.576 / 23.4 });
  assert.ok(primeira >= 25000000 && primeira <= 27000000,
    `primeira=${primeira}`);
  const bytesTrecho2 = Math.round(11.338 * 1000000 / 8 * (320 / 30));
  const segunda = taxaVideoSolicitadaAjustada({
    quadrosFeitos: 2400, totalQuadros: 3060,
    bytesVideoFeitos: bytesAte2080 + bytesTrecho2,
    quadrosTrecho: 320, bytesTrecho: bytesTrecho2,
    taxaSolicitadaTrechoBps: 29500000,
    taxaSolicitadaMediaBps: Math.round(
      (2080 * 23400000 + 320 * 29500000) / 2400),
    fracaoEstimadaCalibracao: 0.4699,
    fracaoEsperadaRestante: 8.720 / 29.5 });
  assert.ok(segunda >= 29000000 && segunda <= 32000000,
    `segunda=${segunda}`);
});

test('projeção mistura janelas leves com a entrega acumulada', () => {
  // Medição real aprovada em 11,18 Mbps: a projeção só pelas
  // janelas leves marcou 9,61, 9,90 e 9,79 Mbps nos quadros
  // 2.240, 2.400 e 2.720 — a última janela caiu num trecho fácil
  // antes da vinheta — e disparou três subidas até 42,6 Mbps
  // solicitados, com o trecho final entregando 19,0 Mbps. Sem
  // trava a peça fecharia perto de 9,79; só a primeira subida já
  // levaria a cerca de 10,38. Misturando a fração já entregue em
  // resolução cheia, a primeira projeção segue abaixo do piso e
  // corrige, e as seguintes fecham dentro da faixa, sem subida.
  const bytesDe = (mbps, quadros) =>
    Math.round(mbps * 1000000 / 8 * (quadros / 30));
  const primeira = projecaoFechamentoTaxaVideo({
    quadrosFeitos: 2240, totalQuadros: 3060,
    bytesFeitos: bytesDe(10.118, 2240),
    taxaEsperadaJanelasMbps: 8.23,
    taxaSolicitadaBps: 23600000, taxaSolicitadaMediaBps: 23600000 });
  assert.ok(primeira.projecaoMbps < 10.05,
    `primeira=${primeira.projecaoMbps}`);
  const segunda = projecaoFechamentoTaxaVideo({
    quadrosFeitos: 2400, totalQuadros: 3060,
    bytesFeitos: bytesDe(10.118, 2240) + bytesDe(11.017, 160),
    taxaEsperadaJanelasMbps: 8.88,
    taxaSolicitadaBps: 29500000,
    taxaSolicitadaMediaBps: Math.round(
      (2240 * 23600000 + 160 * 29500000) / 2400) });
  assert.ok(segunda.projecaoMbps > 10.05 &&
    segunda.projecaoMbps < 11.75, `segunda=${segunda.projecaoMbps}`);
  const terceira = projecaoFechamentoTaxaVideo({
    quadrosFeitos: 2720, totalQuadros: 3060,
    bytesFeitos: bytesDe(10.118, 2240) + bytesDe(11.017, 160) +
      bytesDe(10.376, 320),
    taxaEsperadaJanelasMbps: 6.48,
    taxaSolicitadaBps: 34100000,
    taxaSolicitadaMediaBps: Math.round(
      (2240 * 23600000 + 160 * 29500000 + 320 * 34100000) / 2720) });
  assert.ok(terceira.projecaoMbps > 10.05 &&
    terceira.projecaoMbps < 11.75, `terceira=${terceira.projecaoMbps}`);
  assert.equal(projecaoFechamentoTaxaVideo({
    quadrosFeitos: 3060, totalQuadros: 3060, bytesFeitos: 1 }), null);
});

test('calibragem leve antes, renderização completa uma única vez', async () => {
  // Codificador simulado como medido no aparelho: a amostra leve
  // entrega fração de 0,4205 e a resolução cheia só 0,219 da
  // solicitação. A pré-renderização leve em 360 × 640
  // amostra janelas reais e calibra a solicitação; depois a peça
  // inteira é desenhada e codificada uma única vez, em resolução
  // máxima, e o progresso da calibragem precede o da renderização.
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
      const fracao = this.config.width === 360 ? 0.4205 : 0.219;
      const bytes = Math.round(this.config.bitrate * fracao / 30 / 8);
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
    // Amostra leve de 288 quadros em 360 × 640; os 1.800 quadros da
    // peça inteira uma única vez, em 1080 × 1920.
    const calibragem = quadrosPorCodificador
      .filter((q) => q.config && q.config.width === 360);
    const completos = quadrosPorCodificador
      .filter((q) => q.config && q.config.width === 1080);
    assert.equal(calibragem.reduce((t, q) => t + q.totalQuadros, 0), 288);
    assert.equal(completos.reduce((t, q) => t + q.totalQuadros, 0),
      totalQuadros);
    assert.ok(progressos.every((p) => !('passada' in p)));
    assert.equal(resultado.relatorio.renderizacao.taxaVideo.calibracao.largura,
      360);
    assert.equal(resultado.relatorio.renderizacao.taxaVideo.calibracao
      .quadrosAmostra, 288);
    assert.ok(resultado.relatorio.renderizacao.desempenho.calibracaoMs >= 0);
    assert.equal(resultado.relatorio.renderizacao.configuracaoVideo.taxaSolicitadaBps,
      45800000);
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

test('peça fácil de comprimir fecha na faixa pela calibragem leve', async () => {
  // Codificador simulado como a peça real do relatório: amostra
  // leve entregando 0,4205 da solicitação de referência e
  // resolução cheia entregando 0,219 — a tradução pelo fator
  // medido faz a solicitação já nascer alta, fechando a peça
  // entre 10 e 12 com cada quadro codificado uma única vez em
  // resolução máxima, com a trava só entrando se a projeção encostar no piso.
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
        // Conteúdo heterogêneo como na peça real: primeira metade
        // fácil de comprimir, segunda movimentada; a amostra leve
        // enxerga a mesma mudança nas janelas.
        const fracao = this.config.width === 360
          ? (quadro.quadroPeca < 900 ? 0.25 : 0.59)
          : (quadro.quadroPeca < 900 ? 0.12 : 0.32);
        const bytes = Math.round(this.config.bitrate * fracao / 30 / 8);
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
      { medicaoTaxaVideo: null });
    // Amostra leve à parte; cada quadro da peça uma única vez em
    // resolução máxima.
    assert.equal(codificadores
      .filter((c) => c.config && c.config.width === 360)
      .reduce((t, c) => t + c.totalQuadros, 0), 288);
    assert.equal(codificadores
      .filter((c) => c.config && c.config.width === 1080)
      .reduce((t, c) => t + c.totalQuadros, 0), totalQuadros);
    // Mirando 10,6 com margem para o teto, a projeção no trecho
    // final pode encostar no piso e a trava sobe uma vez, nomeada
    // no relatório, fechando a peça na faixa sem segunda
    // renderização.
    assert.ok(resultado.relatorio.renderizacao.taxaVideo.ajustes.length <= 1,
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
    assert.equal(await lerEstadoRetomada(), null);
  } finally {
    for (const [nome, valor] of Object.entries(anteriores)) {
      if (valor === undefined) delete globalThis[nome];
      else globalThis[nome] = valor;
    }
  }
});
