import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CONTRATO_CODEC, FATORES_CPB_BR_H264, METODO_LOUDNESS,
  NIVEIS_H264_NORMATIVOS, TABELA_PARAMETROS_CODEC,
  analisarSps, calcularDuracaoTrilha, conferirContratoCodec,
  limitesNivelH264, macroblocosPorSegundo, maximoQuadrosReferencia,
  medirLoudnessTruePeak, montarTabelaParametrosCodec,
  removerPrevencaoEmulacao, sincronizacaoAudioVideo,
  taxaMaximaJanela1s, validarConsistenciaTabelas, validarEstruturaMp4,
  validarNivelH264,
} from '../conferencia-codec.js';

test('contrato declara presets, áudio e cor vigentes', () => {
  const fullHd = CONTRATO_CODEC.presets['full-hd'];
  assert.deepEqual(fullHd.dimensoes,
    { largura: 1080, altura: 1920, quadrosPorSegundo: 30 });
  assert.deepEqual(fullHd.video.niveisAceitos, ['4.0', '4.1']);
  assert.equal(fullHd.video.nivelPreferido, '4.0');
  assert.deepEqual(fullHd.video.taxaMbps, { minima: 10, maxima: 12, alvo: 11 });
  const quatroK = CONTRATO_CODEC.presets['4k'];
  assert.deepEqual(quatroK.dimensoes,
    { largura: 2160, altura: 3840, quadrosPorSegundo: 30 });
  assert.deepEqual(quatroK.video.niveisAceitos, ['5.1']);
  assert.deepEqual(quatroK.video.taxaMbps, { minima: 35, maxima: 45, alvo: 40 });
  const audio = CONTRATO_CODEC.comum.audio;
  assert.equal(audio.formato.codec, 'aac-lc');
  assert.equal(audio.formato.dualMono, true);
  assert.equal(audio.formato.amostragemHz, 48000);
  assert.deepEqual(audio.formato.taxaKbps,
    { alvo: 128, minimaAceita: 110, maximaAceita: 145 });
  assert.deepEqual(audio.loudness, { integradoLufsAlvo: -14,
    toleranciaLu: 0.5, truePeakMaximoDbtp: -1 });
  const formato = CONTRATO_CODEC.comum.video.formato;
  assert.equal(formato.chroma, '4:2:0');
  assert.equal(formato.bitsPorAmostra, 8);
  assert.equal(formato.cor.primariasCodigo, 1);
  assert.equal(formato.cor.transferenciaCodigo, 1);
  assert.equal(formato.cor.matrizCodigo, 1);
  assert.equal(formato.cor.faixa, 'limitada');
  assert.equal(formato.cor.faixaCompleta, false);
});

test('tabela de parâmetros referencia o contrato sem duplicar valores', () => {
  assert.equal(TABELA_PARAMETROS_CODEC.versaoContrato, CONTRATO_CODEC.versao);
  assert.ok(TABELA_PARAMETROS_CODEC.versao);
  const taxa = TABELA_PARAMETROS_CODEC.parametros
    .find((p) => p.id === 'preset.full-hd.taxa-video');
  // Identidade de referência, não cópia dos mesmos números.
  assert.equal(taxa.referencia,
    CONTRATO_CODEC.presets['full-hd'].video.taxaMbps);
  const loudness = TABELA_PARAMETROS_CODEC.parametros
    .find((p) => p.id === 'comum.audio.loudness');
  assert.equal(loudness.referencia, CONTRATO_CODEC.comum.audio.loudness);
  assert.deepEqual(validarConsistenciaTabelas(), []);

  // Tabela com valor copiado reprova por identidade.
  const copiada = structuredClone(TABELA_PARAMETROS_CODEC);
  const defeitosCopia = validarConsistenciaTabelas(CONTRATO_CODEC, copiada);
  assert.ok(defeitosCopia.some((d) =>
    d.item.startsWith('referência do parâmetro')));
  // Alvo fora da faixa reprova mesmo com referências íntegras.
  const contratoMutado = structuredClone(CONTRATO_CODEC);
  contratoMutado.presets['full-hd'].video.taxaMbps.alvo = 13;
  const defeitosAlvo = validarConsistenciaTabelas(contratoMutado,
    montarTabelaParametrosCodec(contratoMutado));
  assert.ok(defeitosAlvo.some((d) =>
    d.item === 'alvo de taxa do preset full-hd'));
  // Preferido fora dos aceitos reprova.
  const contratoNivel = structuredClone(CONTRATO_CODEC);
  contratoNivel.presets['4k'].video.nivelPreferido = '4.1';
  assert.ok(validarConsistenciaTabelas(contratoNivel,
    montarTabelaParametrosCodec(contratoNivel)).some((d) =>
    d.item === 'nível preferido do preset 4k'));
});

test('valores normativos dos níveis 4.0, 4.1 e 5.1 com fatores High', () => {
  assert.deepEqual(NIVEIS_H264_NORMATIVOS['4.0'], {
    nivel: '4.0', levelIdc: 40, maxMBPS: 245760, maxFS: 8192,
    maxDpbMbs: 32768, maxBrKbps: 20000, maxCpbKbit: 25000,
    maxVmvR: 512, minCR: 4, maxMvsPer2Mb: 16 });
  assert.equal(NIVEIS_H264_NORMATIVOS['4.1'].maxBrKbps, 50000);
  assert.equal(NIVEIS_H264_NORMATIVOS['4.1'].maxCpbKbit, 62500);
  assert.equal(NIVEIS_H264_NORMATIVOS['4.1'].minCR, 2);
  assert.deepEqual(
    (({ maxMBPS, maxFS, maxDpbMbs, maxBrKbps, maxCpbKbit }) =>
      ({ maxMBPS, maxFS, maxDpbMbs, maxBrKbps, maxCpbKbit }))(
      NIVEIS_H264_NORMATIVOS['5.1']),
    { maxMBPS: 983040, maxFS: 36864, maxDpbMbs: 184320,
      maxBrKbps: 240000, maxCpbKbit: 240000 });
  assert.deepEqual(FATORES_CPB_BR_H264[100], { vcl: 1.25, nal: 1.5 });
  const limites40 = limitesNivelH264('4.0', 100);
  assert.equal(limites40.maxBrVclKbps, 25000);
  assert.equal(limites40.maxBrNalKbps, 30000);
  assert.equal(limites40.maxCpbVclKbit, 31250);
  assert.equal(limites40.maxCpbNalKbit, 37500);
  assert.equal(limitesNivelH264('9.9'), null);

  // Geometrias do contrato cabem nos níveis, com folga estreita.
  assert.equal(macroblocosPorSegundo(1080, 1920, 30), 244800);
  assert.equal(macroblocosPorSegundo(2160, 3840, 30), 972000);
  assert.deepEqual(validarNivelH264({ nivel: '4.0', largura: 1080,
    altura: 1920, quadrosPorSegundo: 30, taxaMbps: 12,
    quadrosReferencia: 4 }), []);
  assert.deepEqual(validarNivelH264({ nivel: '5.1', largura: 2160,
    altura: 3840, quadrosPorSegundo: 30, taxaMbps: 45,
    quadrosReferencia: 5 }), []);
  assert.equal(maximoQuadrosReferencia('4.0', 1080, 1920), 4);
  assert.equal(maximoQuadrosReferencia('5.1', 2160, 3840), 5);
  assert.ok(validarNivelH264({ nivel: '4.0', largura: 1080, altura: 1920,
    quadrosPorSegundo: 30, quadrosReferencia: 5 })
    .some((d) => d.item.includes('quadros de referência')));
  assert.ok(validarNivelH264({ nivel: '4.0', largura: 1080, altura: 1920,
    quadrosPorSegundo: 60 })
    .some((d) => d.item.includes('MaxMBPS')));
  assert.ok(validarNivelH264({ nivel: '4.0', largura: 2160, altura: 3840,
    quadrosPorSegundo: 30 }).some((d) => d.item.includes('MaxFS')));
  assert.ok(validarNivelH264({ nivel: '4.0', largura: 1080, altura: 1920,
    quadrosPorSegundo: 30, taxaMbps: 31 })
    .some((d) => d.item.includes('MaxBR')));
});

test('duração sem elst nasce do PTS, com quadros B e taxa R = 8B/T', () => {
  // Ordem de decodificação com B: PTS deslocado de 2 quadros.
  const pts = [4000, 2000, 3000, 7000, 5000, 6000];
  const amostras = pts.map((valor, i) => ({
    bytes: 45000, pts: valor, dts: i * 1000, duracao: 1000 }));
  const resultado = calcularDuracaoTrilha({ timescale: 30000, amostras });
  assert.equal(resultado.situacaoElst, 'sem-elst');
  assert.ok(Math.abs(resultado.inicioSegundos - 2000 / 30000) < 1e-12);
  assert.ok(Math.abs(resultado.duracaoSegundos - 0.2) < 1e-12);
  assert.equal(resultado.bytesTotal, 270000);
  assert.ok(Math.abs(resultado.taxaMbps - 10.8) < 1e-9);
  assert.equal(resultado.cadencia.hz, 30);
  assert.equal(resultado.cadencia.amostrasForaDaCadencia, 0);
  assert.deepEqual(resultado.defeitos, []);
});

test('elst de recorte inicial desconta o priming do áudio', () => {
  const amostras = Array.from({ length: 10 }, (_, i) => ({
    bytes: 341, pts: i * 1024, dts: i * 1024, duracao: 1024 }));
  const resultado = calcularDuracaoTrilha({
    timescale: 48000, movieTimescale: 48000, amostras,
    edts: { segmentos: [{ segmentDuration: 9216, mediaTime: 1024, rate: 1 }] },
  });
  assert.equal(resultado.situacaoElst, 'recorte-inicial');
  assert.equal(resultado.inicioSegundos, 0);
  assert.ok(Math.abs(resultado.duracaoSegundos - 9216 / 48000) < 1e-12);
  assert.ok(Math.abs(resultado.taxaKbps -
    8 * 3410 / (9216 / 48000) / 1000) < 1e-9);
  assert.deepEqual(resultado.defeitos, []);
});

test('elst de espera inicial conta o dwell na duração', () => {
  const amostras = Array.from({ length: 6 }, (_, i) => ({
    bytes: 45000, pts: i * 1000, dts: i * 1000, duracao: 1000 }));
  const resultado = calcularDuracaoTrilha({
    timescale: 30000, movieTimescale: 30000, amostras,
    elst: [{ segmentDuration: 15000, mediaTime: -1 },
      { segmentDuration: 6000, mediaTime: 0 }],
  });
  assert.equal(resultado.situacaoElst, 'espera-inicial');
  assert.ok(Math.abs(resultado.duracaoSegundos - 0.7) < 1e-12);
  assert.deepEqual(resultado.defeitos, []);
  // Segmento além das amostras é nomeado e não inventa tempo.
  const alem = calcularDuracaoTrilha({
    timescale: 30000, movieTimescale: 30000, amostras,
    elst: [{ segmentDuration: 9000, mediaTime: 0 }],
  });
  assert.ok(Math.abs(alem.duracaoSegundos - 0.2) < 1e-12);
  assert.ok(alem.defeitos.some((d) =>
    d.item.includes('além das amostras')));
});

test('fragmentos, PTS repetido e cadência irregular são nomeados', () => {
  const fragmentado = calcularDuracaoTrilha({
    timescale: 30000,
    fragmentos: [
      { baseDecodeTime: 0, amostras: [
        { bytes: 100, pts: 0, dts: 0, duracao: 1000 },
        { bytes: 100, pts: 1000, dts: 1000, duracao: 1000 }] },
      // Base 3000 onde a continuidade pedia 2000: lacuna de 1 quadro.
      { baseDecodeTime: 3000, amostras: [
        { bytes: 100, pts: 3000, dts: 3000, duracao: 1000 }] },
    ],
  });
  assert.ok(fragmentado.defeitos.some((d) =>
    d.item === 'continuidade entre fragmentos 0 e 1'));

  const repetido = calcularDuracaoTrilha({
    timescale: 30000,
    amostras: [
      { bytes: 100, pts: 0, dts: 0, duracao: 1000 },
      { bytes: 100, pts: 0, dts: 1000, duracao: 1000 },
      { bytes: 100, pts: 2000, dts: 2000, duracao: 1000 }],
  });
  assert.ok(repetido.defeitos.some((d) => d.item === 'PTS repetido'));

  const irregular = calcularDuracaoTrilha({
    timescale: 30000,
    amostras: [1000, 1000, 2000, 1000].map((duracao, i, lista) => ({
      bytes: 100, duracao,
      pts: lista.slice(0, i).reduce((soma, d) => soma + d, 0),
      dts: lista.slice(0, i).reduce((soma, d) => soma + d, 0),
    })),
  });
  assert.equal(irregular.cadencia.duracaoModalUnidades, 1000);
  assert.equal(irregular.cadencia.hz, 30);
  assert.equal(irregular.cadencia.amostrasForaDaCadencia, 1);
  assert.deepEqual(irregular.defeitos, []);

  // Duração ausente deriva do DTS seguinte; a última, da modal.
  const derivada = calcularDuracaoTrilha({
    timescale: 30000,
    amostras: [0, 1000, 2000].map((dts) => ({ bytes: 100, pts: dts, dts })),
  });
  assert.ok(Math.abs(derivada.duracaoSegundos - 0.1) < 1e-12);
});

test('taxa máxima em janela deslizante de 1 segundo', () => {
  const amostras = Array.from({ length: 60 }, (_, i) => ({
    bytes: i < 30 ? 50000 : 10000, pts: i, dts: i, duracao: 1 }));
  const janela = taxaMaximaJanela1s({ timescale: 30, amostras });
  assert.equal(janela.bytesJanela, 30 * 50000);
  assert.equal(janela.taxaMbps, 12);
  assert.equal(janela.inicioSegundos, 0);
  assert.equal(janela.amostrasJanela, 30);
  // Pela apresentação, com PTS deslocado, a mesma janela se desloca.
  const deslocadas = amostras.map((a) => ({ ...a, pts: a.pts + 15 }));
  const janelaPts = taxaMaximaJanela1s(
    { timescale: 30, amostras: deslocadas }, { baseTempo: 'pts' });
  assert.equal(janelaPts.taxaMbps, 12);
  assert.equal(janelaPts.inicioSegundos, 0.5);
});

// Escritor de bits para montar SPS de referência.
class EscritorBits {
  constructor() { this.bits = []; }
  u(valor, quantidade) {
    for (let i = quantidade - 1; i >= 0; i--) {
      this.bits.push((valor >> i) & 1);
    }
    return this;
  }
  ue(valor) {
    const codigo = valor + 1;
    const zeros = Math.floor(Math.log2(codigo));
    for (let i = 0; i < zeros; i++) this.bits.push(0);
    return this.u(codigo, zeros + 1);
  }
  se(valor) { return this.ue(valor <= 0 ? -2 * valor : 2 * valor - 1); }
  bytes() {
    const bits = [...this.bits, 1];
    while (bits.length % 8) bits.push(0);
    const saida = new Uint8Array(bits.length / 8);
    bits.forEach((bit, i) => { saida[i >> 3] |= bit << (7 - (i & 7)); });
    return saida;
  }
}

function montarSps({ perfil = 100, nivel = 40, larguraMbs = 68,
    alturaMapUnits = 120, recorteDireita = 4, referencias = 4,
    comVui = true } = {}) {
  const w = new EscritorBits();
  w.u(perfil, 8).u(0, 8).u(nivel, 8).ue(0);
  if (perfil === 100) {
    w.ue(1) // chroma_format_idc 4:2:0
      .ue(0).ue(0) // bit_depth luma/chroma 8
      .u(0, 1) // qpprime
      .u(0, 1); // sem matriz de escala
  }
  w.ue(0) // log2_max_frame_num_minus4
    .ue(0).ue(0) // pic_order_cnt_type 0 e log2 correspondente
    .ue(referencias)
    .u(0, 1) // gaps
    .ue(larguraMbs - 1).ue(alturaMapUnits - 1)
    .u(1, 1) // frame_mbs_only
    .u(1, 1); // direct_8x8_inference
  if (recorteDireita) {
    w.u(1, 1).ue(0).ue(recorteDireita).ue(0).ue(0);
  } else {
    w.u(0, 1);
  }
  if (!comVui) {
    w.u(0, 1);
    return w.bytes();
  }
  w.u(1, 1) // VUI presente
    .u(0, 1) // sem aspect ratio
    .u(0, 1) // sem overscan
    .u(1, 1).u(5, 3).u(0, 1) // sinal de vídeo, faixa limitada
    .u(1, 1).u(1, 8).u(1, 8).u(1, 8) // BT.709/BT.709/BT.709
    .u(0, 1) // sem chroma loc
    .u(1, 1).u(1, 32).u(60, 32).u(1, 1) // timing: 60/(2*1) = 30 fps
    .u(0, 1) // sem HRD NAL
    .u(1, 1) // HRD VCL presente
    .ue(0).u(0, 4).u(0, 4).ue(24999).ue(31249).u(0, 1)
    .u(23, 5).u(23, 5).u(23, 5).u(0, 5)
    .u(0, 1) // low_delay_hrd
    .u(0, 1) // sem pic_struct
    .u(1, 1).u(1, 1).ue(0).ue(0).ue(10).ue(10).ue(2).ue(referencias);
  return w.bytes();
}

test('parser SPS lê perfil, nível, chroma, recorte, VUI e HRD', () => {
  const rbsp = montarSps();
  const sps = analisarSps(rbsp);
  assert.equal(sps.perfilIdc, 100);
  assert.equal(sps.perfil, 'High');
  assert.equal(sps.nivel, '4.0');
  assert.equal(sps.chroma, '4:2:0');
  assert.equal(sps.bitDepthLuma, 8);
  assert.equal(sps.quadrosReferenciaMax, 4);
  assert.equal(sps.larguraCodificada, 1088);
  assert.equal(sps.largura, 1080);
  assert.equal(sps.altura, 1920);
  assert.deepEqual(sps.recorte,
    { esquerda: 0, direita: 4, cima: 0, baixo: 0 });
  assert.equal(sps.vuiPresente, true);
  assert.deepEqual(sps.cor, { primariasCodigo: 1, transferenciaCodigo: 1,
    matrizCodigo: 1, faixaCompleta: false, faixa: 'limitada' });
  assert.equal(sps.quadrosPorSegundoVui, 30);
  assert.equal(sps.hrd.nalPresente, false);
  assert.equal(sps.hrd.vclPresente, true);
  assert.equal(sps.hrd.vcl.entradas[0].bitRateValueMinus1, 24999);
  assert.equal(sps.vui.restricaoBitstream.maxDecFrameBuffering, 4);
  // NAL completo, com cabeçalho, lê igual.
  const nal = new Uint8Array(rbsp.length + 1);
  nal[0] = 0x67;
  nal.set(rbsp, 1);
  assert.equal(analisarSps(nal).largura, 1080);
  // Prevenção de emulação é removida antes da leitura.
  assert.deepEqual([...removerPrevencaoEmulacao(
    new Uint8Array([0, 0, 3, 1, 0, 0, 3, 0]))], [0, 0, 1, 0, 0, 0]);
  // Truncado nomeia o campo.
  assert.throws(() => analisarSps(rbsp.subarray(0, 4)), /SPS truncado/);
});

test('parser SPS sem VUI usa padrões de chroma e bits', () => {
  const sps = analisarSps(montarSps({ perfil: 77, nivel: 41,
    larguraMbs: 80, alturaMapUnits: 45, recorteDireita: 0,
    referencias: 2, comVui: false }));
  assert.equal(sps.perfil, 'Main');
  assert.equal(sps.nivel, '4.1');
  assert.equal(sps.chroma, '4:2:0');
  assert.equal(sps.bitsPorAmostra, 8);
  assert.equal(sps.largura, 1280);
  assert.equal(sps.altura, 720);
  assert.equal(sps.vuiPresente, false);
  assert.equal(sps.cor, null);
  assert.equal(sps.hrd.vclPresente, false);
});

test('sincronização AV com priming recortado ou não pelo elst', () => {
  const video = { duracaoSegundos: 3, inicioSegundos: 0, fimSegundos: 3,
    timescale: 30, situacaoElst: 'sem-elst', edicao: null };
  // Elst já recortou o priming: não descontar duas vezes.
  const audioRecortado = { duracaoSegundos: 3, inicioSegundos: 0,
    fimSegundos: 3, timescale: 48000, situacaoElst: 'recorte-inicial',
    edicao: { primeiroMediaTime: 1024 } };
  const sincronizado = sincronizacaoAudioVideo(
    { video, audio: audioRecortado, primingAmostras: 1024 });
  assert.equal(sincronizado.primingJaRecortadoPeloElst, true);
  assert.equal(sincronizado.desvioInicioMs, 0);
  assert.equal(sincronizado.sincronizado, true);
  // Sem elst, o conteúdo começa depois do priming: 1024/48000 s.
  const audioCru = { duracaoSegundos: 3 + 1024 / 48000, inicioSegundos: 0,
    fimSegundos: 3 + 1024 / 48000, timescale: 48000,
    situacaoElst: 'sem-elst', edicao: null };
  const comPriming = sincronizacaoAudioVideo(
    { video, audio: audioCru, primingAmostras: 1024 });
  assert.ok(Math.abs(comPriming.desvioInicioMs - 1024 / 48) < 1e-9);
  assert.equal(comPriming.sincronizado, true);
  // Áudio 100 ms atrasado reprova nomeado.
  const atrasado = sincronizacaoAudioVideo({ video,
    audio: { ...audioRecortado, inicioSegundos: 0.1, fimSegundos: 3.1 },
    primingAmostras: 1024 });
  assert.equal(atrasado.sincronizado, false);
  assert.ok(atrasado.defeitos.some((d) =>
    d.item === 'sincronização áudio/vídeo'));
});

function senoDualMono(amplitude, segundos = 1, frequencia = 1000) {
  const amostras = Math.round(segundos * 48000);
  const pcm = new Float32Array(amostras * 2);
  for (let i = 0; i < amostras; i++) {
    const valor = amplitude *
      Math.sin(2 * Math.PI * frequencia * i / 48000 + 0.3);
    pcm[2 * i] = valor;
    pcm[2 * i + 1] = valor;
  }
  return pcm;
}

test('loudness e true peak de PCM float dual mono pelo método declarado', () => {
  assert.match(METODO_LOUDNESS, /BS\.1770 simplificado/);
  // Referência: seno de 1 kHz, amplitude 0,2, dual mono.
  const medicao = medirLoudnessTruePeak(senoDualMono(0.2));
  assert.equal(medicao.dualMono, true);
  assert.equal(medicao.diferencaMaximaCanais, 0);
  assert.ok(Math.abs(medicao.loudnessIntegradoLufs - -13.97) < 0.05,
    `loudness=${medicao.loudnessIntegradoLufs}`);
  assert.ok(Math.abs(medicao.truePeakDbtp - -13.98) < 0.05,
    `truePeak=${medicao.truePeakDbtp}`);
  assert.deepEqual(medicao.conforme,
    { loudness: true, truePeak: true, dualMono: true });
  // Amplitude 0,1 cai 6,02 LU: fora da faixa de -14 ± 0,5.
  const baixo = medirLoudnessTruePeak(senoDualMono(0.1));
  assert.ok(Math.abs(baixo.loudnessIntegradoLufs - -19.99) < 0.05);
  assert.equal(baixo.conforme.loudness, false);
  assert.equal(baixo.conforme.truePeak, true);
  // Canais diferentes não são dual mono.
  const estereo = senoDualMono(0.2);
  for (let i = 0; i < estereo.length; i += 2) estereo[i + 1] *= 0.5;
  assert.equal(medirLoudnessTruePeak(estereo).dualMono, false);
  // Silêncio: valores nulos nomeados, sem -Infinity vazando.
  const silencio = medirLoudnessTruePeak(new Float32Array(96000));
  assert.equal(silencio.loudnessIntegradoLufs, null);
  assert.equal(silencio.truePeakDbtp, null);
  assert.equal(silencio.conforme.loudness, false);
  // Outra amostragem é recusada pelo método de 48 kHz.
  assert.throws(() => medirLoudnessTruePeak(senoDualMono(0.2),
    { amostragemHz: 44100 }), /48000/);
});

function caixa(tipo, filhos = [], cargaBytes = 0) {
  return { tipo, filhos,
    tamanho: 8 + cargaBytes +
      filhos.reduce((soma, filho) => soma + filho.tamanho, 0) };
}
function posicionar(registro, inicio) {
  registro.inicio = inicio;
  let cursor = inicio + 8;
  for (const filho of registro.filhos) {
    posicionar(filho, cursor);
    cursor += filho.tamanho;
  }
  return registro;
}
function analiseMp4Valida() {
  const trakVideo = caixa('trak', [
    caixa('tkhd', [], 84),
    caixa('mdia', [
      caixa('mdhd', [], 24), caixa('hdlr', [], 24),
      caixa('minf', [caixa('stbl', [
        caixa('stsd', [caixa('avc1', [caixa('avcC', [], 20)], 78)]),
        caixa('stts', [], 16), caixa('stsc', [], 16),
        caixa('stsz', [], 20), caixa('stco', [], 16),
      ])]),
    ]),
    caixa('edts', [caixa('elst', [], 16)]),
  ]);
  const trakAudio = caixa('trak', [
    caixa('tkhd', [], 84),
    caixa('mdia', [
      caixa('mdhd', [], 24), caixa('hdlr', [], 24),
      caixa('minf', [caixa('stbl', [
        caixa('stsd', [caixa('mp4a', [caixa('esds', [], 30)], 28)]),
        caixa('stts', [], 16), caixa('stsc', [], 16),
        caixa('stsz', [], 20), caixa('co64', [], 20),
      ])]),
    ]),
  ]);
  const caixas = [
    posicionar(caixa('ftyp', [], 16), 0),
    posicionar(caixa('mdat', [], 3682), 24),
    posicionar(caixa('moov', [caixa('mvhd', [], 100),
      trakVideo, trakAudio]), 24 + 8 + 3682),
  ];
  return {
    tamanhoArquivoBytes: caixas[2].inicio + caixas[2].tamanho,
    caixas,
    trilhas: [
      { tipo: 'video',
        amostras: [32, 1032, 2032].map((inicio) => ({ inicio, bytes: 1000 })),
        trechos: [{ inicio: 32, tamanho: 3000 }],
        deslocamentosTrechos: [32],
        quantidadeAmostrasDeclarada: 3, totalAmostrasStts: 3 },
      { tipo: 'audio',
        amostras: [3032, 3373].map((inicio) => ({ inicio, bytes: 341 })),
        deslocamentosTrechos: [3032],
        quantidadeAmostrasDeclarada: 2, totalAmostrasStts: 2 },
    ],
    referencias: [{ de: 'moov[0]/trak[0]/mdia[0]/minf[0]/stbl[0]/stco[0]',
      para: 'mdat', inicio: 32, tamanho: 3000 }],
  };
}

test('estrutura MP4 íntegra passa e referências quebradas reprovam', () => {
  assert.deepEqual(validarEstruturaMp4(analiseMp4Valida()), []);

  const foraDoMdat = analiseMp4Valida();
  foraDoMdat.trilhas[0].amostras[2] = { inicio: 999999, bytes: 1000 };
  assert.ok(validarEstruturaMp4(foraDoMdat).some((d) =>
    d.item === 'amostra 2 da trilha 0'));

  const semAvcC = analiseMp4Valida();
  const stsd = semAvcC.caixas[2].filhos[1].filhos[1].filhos[2]
    .filhos[0].filhos[0];
  stsd.filhos[0].filhos = [];
  assert.ok(validarEstruturaMp4(semAvcC).some((d) =>
    d.item === 'caixa avcC da trilha 0'));

  const deslocamentoErrado = analiseMp4Valida();
  deslocamentoErrado.trilhas[0].deslocamentosTrechos = [40];
  assert.ok(validarEstruturaMp4(deslocamentoErrado).some((d) =>
    d.item.includes('deslocamento de trecho 0')));

  const referenciaQuebrada = analiseMp4Valida();
  referenciaQuebrada.referencias = [{ de: 'moov[0]/trak[9]',
    para: 'inexistente', inicio: 0, tamanho: 8 }];
  const defeitos = validarEstruturaMp4(referenciaQuebrada);
  assert.ok(defeitos.some((d) => d.item === 'origem de referência entre caixas'));
  assert.ok(defeitos.some((d) => d.item === 'destino de referência entre caixas'));

  const contagemErrada = analiseMp4Valida();
  contagemErrada.trilhas[1].quantidadeAmostrasDeclarada = 3;
  assert.ok(validarEstruturaMp4(contagemErrada).some((d) =>
    d.item === 'quantidade de amostras da trilha 1'));
});

test('conferência agregada aprova o contrato e nomeia desvios', () => {
  const sps = analisarSps(montarSps());
  const aprovada = conferirContratoCodec({
    preset: 'full-hd',
    video: { sps, taxaMbps: 11, quadrosPorSegundo: 30 },
    audio: { codec: 'aac-lc', canais: 2, dualMono: true,
      amostragemHz: 48000, taxaKbps: 128,
      loudnessLufs: -14.1, truePeakDbtp: -1.2 },
    sincronizacao: { desvioInicioMs: 4, desvioFimMs: -6 },
    estrutura: analiseMp4Valida(),
  });
  assert.equal(aprovada.aprovado, true);
  assert.equal(aprovada.nivelPreferidoAtendido, true);
  assert.deepEqual(aprovada.defeitos, []);

  // 4.1 é aceito no Full HD, sem atender à preferência pelo 4.0.
  const nivel41 = conferirContratoCodec({
    preset: 'full-hd',
    video: { sps: analisarSps(montarSps({ nivel: 41 })), taxaMbps: 10.5 },
  });
  assert.equal(nivel41.aprovado, true);
  assert.equal(nivel41.nivelPreferidoAtendido, false);

  // 4K High 5.1 na faixa de 35 a 45.
  const quatroK = conferirContratoCodec({
    preset: '4k',
    video: { perfilIdc: 100, nivel: '5.1', largura: 2160, altura: 3840,
      taxaMbps: 40, chromaFormatIdc: 1, bitsPorAmostra: 8,
      quadrosReferencia: 5,
      cor: { primariasCodigo: 1, transferenciaCodigo: 1, matrizCodigo: 1,
        faixa: 'limitada' } },
  });
  assert.equal(quatroK.aprovado, true);

  const reprovada = conferirContratoCodec({
    preset: 'full-hd',
    video: { sps, taxaMbps: 13 },
    audio: { codec: 'aac-lc', canais: 2, dualMono: true,
      amostragemHz: 48000, taxaKbps: 96,
      loudnessLufs: -16, truePeakDbtp: -0.5 },
  });
  assert.equal(reprovada.aprovado, false);
  for (const id of ['video.taxa', 'audio.taxa', 'audio.loudness',
      'audio.true-peak']) {
    assert.ok(reprovada.defeitos.some((d) => d.item === id), id);
  }
});
