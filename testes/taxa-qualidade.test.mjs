import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DESFECHOS_SEGUNDA_PASSAGEM,
  LIMITES_PARAMETROS_TAXA_QUALIDADE,
  agregarMetricasQualidadeVisual,
  avaliarGuardaMarcoTaxa,
  avaliarLimitesQualidadeVisual,
  avaliarQualidadeVisualPares,
  avaliarValidadeCurva,
  conferirAlinhamentoReferenciaComposicao,
  criarReferenciaComposicaoFinal,
  decidirSegundaPassagemTaxaQualidade,
  decidirSegundaPassagemDoRelatorio,
  estatisticaCalibracaoJanelas,
  identidadeAmbienteCodificacao,
  impressaoIdentidadeAmbienteCodificacao,
  marcosGuardaTaxa,
  mesmaIdentidadeAmbienteCodificacao,
  metricasQualidadeQuadroRgba,
  planoQuadrosReferenciaComposicao,
  preverTaxaEntregueCurva,
  quantilNormal,
  quantilTStudent,
  taxaSolicitadaParaEntregaCurva,
  validarParametrosQualidadeVisual,
} from '../taxa-qualidade.js';

const perto = (medido, esperado, tolerancia, rotulo = 'valor') =>
  assert.ok(Math.abs(medido - esperado) <= tolerancia,
    `${rotulo}: medido=${medido} esperado=${esperado} ±${tolerancia}`);

const ambienteBase = {
  presetId: 'full-hd', pacoteId: 'pauta-1', hashMontagem: 'abc123',
  codec: 'avc1.640034', width: 1080, height: 1920, framerate: 30,
  bitrate: 29000000, bitrateMode: 'constant',
  hardwareAcceleration: 'prefer-hardware', latencyMode: 'quality',
  avc: { format: 'avc' },
  colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709',
    fullRange: false },
  intervaloQuadroChaveQuadros: 60,
};

test('identidade do ambiente normaliza nomes e exclui a taxa solicitada', () => {
  const identidade = identidadeAmbienteCodificacao(ambienteBase);
  assert.equal(identidade.largura, 1080);
  assert.equal(identidade.modoTaxa, 'constant');
  assert.equal(identidade.espacoCor.faixaCompleta, false);
  assert.equal('bitrate' in identidade, false);
  // Mesma identidade com outra solicitação: a taxa é a variável da
  // curva, não parte do ambiente que a invalida.
  assert.equal(mesmaIdentidadeAmbienteCodificacao(ambienteBase,
    { ...ambienteBase, bitrate: 48000000 }), true);
  assert.equal(
    impressaoIdentidadeAmbienteCodificacao(ambienteBase).length, 16);
  assert.notEqual(
    impressaoIdentidadeAmbienteCodificacao(ambienteBase),
    impressaoIdentidadeAmbienteCodificacao(
      { ...ambienteBase, width: 2160, height: 3840 }));
});

test('curva invalida por ambiente divergente, ausência e expiração', () => {
  const curva = { identidadeAmbiente: ambienteBase, criadaEmMs: 1000,
    validadeMs: 5000 };
  assert.equal(avaliarValidadeCurva(curva, ambienteBase,
    { agoraMs: 2000 }).valida, true);
  const divergente = avaliarValidadeCurva(curva,
    { ...ambienteBase, hardwareAcceleration: 'no-preference' });
  assert.equal(divergente.valida, false);
  assert.deepEqual(divergente.camposDivergentes, ['aceleracaoHardware']);
  assert.ok(divergente.motivos.includes('ambiente-divergente'));
  const semCampo = { ...ambienteBase };
  delete semCampo.codec;
  assert.ok(avaliarValidadeCurva(curva, semCampo)
    .camposDivergentes.includes('codec'));
  assert.deepEqual(avaliarValidadeCurva({}, ambienteBase).motivos,
    ['identidade-ambiente-ausente']);
  assert.ok(avaliarValidadeCurva(curva, ambienteBase, { agoraMs: 7000 })
    .motivos.includes('curva-expirada'));
  const outroConteudo = avaliarValidadeCurva(curva,
    { ...ambienteBase, hashMontagem: 'outra' });
  assert.deepEqual(outroConteudo.camposDivergentes, ['hashMontagem']);
});

test('quantis normal e t conferem com valores conhecidos', () => {
  perto(quantilNormal(0.975), 1.959964, 1e-5, 'z 97,5%');
  perto(quantilNormal(0.5), 0, 1e-9, 'z mediano');
  perto(quantilTStudent(0.975, 7), 2.364624, 1e-5, 't7 97,5%');
  perto(quantilTStudent(0.975, 1), 12.706205, 1e-5, 't1 97,5%');
  assert.ok(quantilTStudent(0.975, 30) > quantilNormal(0.975));
  assert.throws(() => quantilNormal(1), RangeError);
});

function janelasSinteticas({ expoente = 0.55, niveis = null } = {}) {
  const fatores = niveis ||
    [0.94, 0.98, 1.0, 1.03, 0.97, 1.05, 0.99, 1.01];
  return fatores.map((fator, i) => ({
    id: `janela-${i}`, inicio: i * 300, quadros: 24,
    representaQuadros: 300, cenaId: `cena-${i % 3}`,
    medicoes: [16000000, 48000000].map((solicitada) => ({
      taxaSolicitadaBps: solicitada,
      taxaEntregueMbps: 2.4 * fator *
        Math.pow(solicitada / 1000000, expoente),
    })),
  }));
}

test('estatística das janelas ajusta a curva e separa os intervalos', () => {
  const estatistica = estatisticaCalibracaoJanelas(janelasSinteticas(),
    { ambiente: ambienteBase });
  perto(estatistica.curva.expoente, 0.55, 1e-9, 'expoente');
  perto(estatistica.curva.coeficienteMbps, 2.4, 0.05, 'coeficiente');
  assert.equal(estatistica.janelasAceitas.length, 8);
  assert.deepEqual(estatistica.janelasRejeitadas, []);
  assert.equal(estatistica.curva.identidadeAmbiente.codec, 'avc1.640034');
  assert.ok(estatistica.dispersao.desvioNivelLog > 0.02);
  const confianca = preverTaxaEntregueCurva(estatistica, 30000000,
    { tipoIntervalo: 'confianca-media' });
  const agregado = preverTaxaEntregueCurva(estatistica, 30000000,
    { tipoIntervalo: 'previsao-agregado' });
  const janela = preverTaxaEntregueCurva(estatistica, 30000000,
    { tipoIntervalo: 'previsao-janela' });
  perto(confianca.taxaEntregueMbps,
    2.4 * Math.pow(30, 0.55), 0.35, 'previsão pontual');
  // Confiança da média é o intervalo estreito; previsão de uma
  // janela nova é o largo; o agregado fica entre os dois.
  assert.ok(confianca.intervalo.fator < agregado.intervalo.fator);
  assert.ok(agregado.intervalo.fator < janela.intervalo.fator);
  for (const previsao of [confianca, agregado, janela]) {
    assert.ok(previsao.intervalo.limiteInferiorMbps <
      previsao.taxaEntregueMbps);
    assert.ok(previsao.intervalo.limiteSuperiorMbps >
      previsao.taxaEntregueMbps);
    assert.equal(previsao.intervalo.nivelConfianca, 0.95);
  }
  const inversa = taxaSolicitadaParaEntregaCurva(estatistica, 11, {
    taxaSolicitadaMinimaBps: 12000000,
    taxaSolicitadaMaximaBps: 80000000 });
  perto(inversa.previsao.taxaEntregueMbps, 11, 0.01, 'inversa da curva');
  assert.equal(inversa.limitada, null);
});

test('janela discrepante sai nomeada e janela única não inventa dispersão', () => {
  const janelas = janelasSinteticas({
    niveis: [1, 1.01, 0.99, 1.02, 0.98, 1, 1.01, 2.2] });
  const estatistica = estatisticaCalibracaoJanelas(janelas);
  assert.equal(estatistica.janelasAceitas.length, 7);
  assert.equal(estatistica.janelasRejeitadas.length, 1);
  assert.equal(estatistica.janelasRejeitadas[0].motivo,
    'janela-discrepante');
  assert.equal(estatistica.janelasRejeitadas[0].id, 'janela-7');
  const unica = estatisticaCalibracaoJanelas(janelasSinteticas().slice(0, 1));
  assert.equal(unica.dispersao.varianciaNivelLog, null);
  const previsao = preverTaxaEntregueCurva(unica, 30000000);
  assert.ok(previsao.taxaEntregueMbps > 0);
  assert.equal(previsao.intervalo, null);
  assert.equal(previsao.incertezaDeclarada, false);
  assert.throws(() => estatisticaCalibracaoJanelas([]), TypeError);
  assert.throws(() => estatisticaCalibracaoJanelas(janelasSinteticas(),
    { nivelConfianca: 0.2 }), /nivelConfianca/);
});

test('bytes das janelas viram entrega com correção do quadro-chave', () => {
  const bytesDe = (mbps, quadros) =>
    Math.round(mbps * 1000000 / 8 * (quadros / 30));
  const janelas = Array.from({ length: 4 }, (_, i) => ({
    id: i, quadros: 24, representaQuadros: 250,
    bytes: [bytesDe(6, 24), bytesDe(10, 24)],
    bytesChave: [bytesDe(1, 24), bytesDe(1.5, 24)],
  }));
  const estatistica = estatisticaCalibracaoJanelas(janelas,
    { taxasSolicitadasBps: [16000000, 48000000] });
  const medicao = estatistica.janelasAceitas[0].medicoes;
  // Equivalente: total menos 60% do quadro-chave (janela de 24
  // quadros no ritmo de um chave a cada 60).
  perto(medicao[0].taxaEntregueMbps, 5.4, 0.02, 'entrega corrigida');
  perto(medicao[1].taxaEntregueMbps, 9.1, 0.02, 'entrega corrigida alta');
});

test('marcos da guarda são determinísticos e dentro da peça', () => {
  const marcos = marcosGuardaTaxa(3000);
  assert.deepEqual(marcos.map((m) => m.quadro),
    [300, 750, 1500, 2250, 2700, 3000]);
  assert.throws(() => marcosGuardaTaxa(3000, [0, 0.5]), RangeError);
});

const guardaBase = {
  totalQuadros: 3000, quadrosPorSegundo: 30,
  faixa: { pisoMbps: 10, tetoMbps: 12, alvoMbps: 11 },
  taxaEntregueMinimaRestanteMbps: 4,
  taxaEntregueMaximaRestanteMbps: 16,
};
const bytesAte = (mbps, quadros) =>
  Math.round(mbps * 1000000 / 8 * (quadros / 30));

test('guarda do marco distingue seguro, risco e impossibilidades', () => {
  const seguro = avaliarGuardaMarcoTaxa({ ...guardaBase,
    quadrosFeitos: 1500, bytesFeitos: bytesAte(11, 1500) });
  assert.equal(seguro.estado, 'seguro');
  perto(seguro.necessariaRestanteMbps.paraAlvo, 11, 0.01, 'necessária');
  assert.ok(seguro.limitesBytesAcumulados.minimo < seguro.bytesFeitos);
  assert.ok(seguro.limitesBytesAcumulados.maximo > seguro.bytesFeitos);
  // Acumulado baixo demais: nem a entrega máxima do restante
  // alcança o piso.
  const impossivelPiso = avaliarGuardaMarcoTaxa({ ...guardaBase,
    quadrosFeitos: 2700, bytesFeitos: bytesAte(5, 2700) });
  assert.equal(impossivelPiso.estado, 'impossivel-piso');
  assert.ok(impossivelPiso.folgaBytes.piso < 0);
  // Acumulado alto demais: nem a entrega mínima segura o teto.
  const impossivelTeto = avaliarGuardaMarcoTaxa({ ...guardaBase,
    quadrosFeitos: 2700, bytesFeitos: bytesAte(13, 2700) });
  assert.equal(impossivelTeto.estado, 'impossivel-teto');
  assert.ok(impossivelTeto.folgaBytes.teto < 0);
  // Folga positiva abaixo da margem declarada é risco nomeado.
  const risco = avaliarGuardaMarcoTaxa({ ...guardaBase,
    quadrosFeitos: 2700, bytesFeitos: bytesAte(9.65, 2700),
    taxaEntregueMaximaRestanteMbps: 14 });
  assert.equal(risco.estado, 'risco-piso');
  const fim = avaliarGuardaMarcoTaxa({ ...guardaBase,
    quadrosFeitos: 3000, bytesFeitos: bytesAte(11.4, 3000) });
  assert.equal(fim.estado, 'dentro-da-faixa');
  const fimFora = avaliarGuardaMarcoTaxa({ ...guardaBase,
    quadrosFeitos: 3000, bytesFeitos: bytesAte(12.4, 3000) });
  assert.equal(fimFora.estado, 'acima-do-teto');
});

test('guarda deriva o restante alcançável da curva e dos limites', () => {
  const guarda = avaliarGuardaMarcoTaxa({
    totalQuadros: 3000, quadrosFeitos: 1500,
    bytesFeitos: bytesAte(11, 1500),
    faixa: { pisoMbps: 10, tetoMbps: 12, alvoMbps: 11 },
    curva: { coeficienteMbps: 2.4, expoente: 0.55 },
    limitesSolicitacaoBps: { minima: 12000000, maxima: 80000000 },
  });
  perto(guarda.entregaRestanteAlcancavelMbps.minima,
    2.4 * Math.pow(12, 0.55), 0.01, 'mínima da curva');
  perto(guarda.entregaRestanteAlcancavelMbps.maxima,
    2.4 * Math.pow(80, 0.55), 0.01, 'máxima da curva');
});

const decisaoBase = {
  faixa: { pisoMbps: 10, tetoMbps: 12, alvoMbps: 11 },
  limitesSolicitacaoBps: { minima: 12000000, maxima: 80000000 },
  duracaoSegundos: 100, quadrosPorSegundo: 30,
  curva: { coeficienteMbps: 2.4, expoente: 0.55, sigmaLogPrevisao: 0.03 },
  espaco: { bytesLivres: 500_000_000 },
};

test('segunda passagem mantém a peça na faixa com qualidade aprovada', () => {
  const decisao = decidirSegundaPassagemTaxaQualidade({ ...decisaoBase,
    primeiraPassagem: { taxaEntregueMbps: 11.2,
      taxaSolicitadaBps: 30000000 },
    qualidade: { aprovada: true } });
  assert.equal(decisao.desfecho, 'manter-primeira-passagem');
  assert.equal(decisao.repetir, false);
  assert.ok(DESFECHOS_SEGUNDA_PASSAGEM.includes(decisao.desfecho));
});

test('abaixo do piso sobe a solicitação pela curva ancorada na primeira', () => {
  const decisao = decidirSegundaPassagemTaxaQualidade({ ...decisaoBase,
    primeiraPassagem: { taxaEntregueMbps: 9,
      taxaSolicitadaBps: 30000000 } });
  assert.equal(decisao.desfecho, 'segunda-passagem');
  assert.equal(decisao.repetir, true);
  // 30 × (11/9)^(1/0,55) ≈ 43,3 Mbps solicitados.
  perto(decisao.taxaSolicitadaNovaBps / 1000000, 43.3, 0.6,
    'nova solicitação');
  perto(decisao.previsao.taxaEntregueMbps, 11, 0.05, 'previsão');
  assert.ok(decisao.previsao.limiteInferiorMbps >= 10);
  assert.ok(decisao.previsao.limiteSuperiorMbps <= 12);
  assert.ok(decisao.previsao.probabilidadeDentroFaixa > 0.99);
  assert.equal(decisao.espaco.suficiente, true);
});

test('acima do teto desce a solicitação protegendo o limite superior', () => {
  const decisao = decidirSegundaPassagemTaxaQualidade({ ...decisaoBase,
    primeiraPassagem: { taxaEntregueMbps: 13,
      taxaSolicitadaBps: 30000000 } });
  assert.equal(decisao.desfecho, 'segunda-passagem');
  assert.ok(decisao.taxaSolicitadaNovaBps < 30000000);
  perto(decisao.previsao.taxaEntregueMbps, 11, 0.05, 'previsão');
  assert.ok(decisao.previsao.limiteSuperiorMbps <= 12);
});

test('intervalo largo demais repete com risco nomeado e ponto na faixa', () => {
  const decisao = decidirSegundaPassagemTaxaQualidade({ ...decisaoBase,
    curva: { coeficienteMbps: 2.4, expoente: 0.55, sigmaLogPrevisao: 0.12 },
    primeiraPassagem: { taxaEntregueMbps: 9,
      taxaSolicitadaBps: 30000000 } });
  assert.equal(decisao.desfecho, 'segunda-passagem-com-risco');
  assert.equal(decisao.repetir, true);
  assert.ok(decisao.previsao.taxaEntregueMbps >= 10);
  assert.ok(decisao.previsao.taxaEntregueMbps <= 12);
  // Prioridade do teto: o alvo pontual encosta no piso, o lado que
  // protege o teto do intervalo.
  perto(decisao.calculos.alvoPontualMbps, 10, 0.01, 'alvo com risco');
  assert.ok(decisao.previsao.probabilidadeDentroFaixa < 0.8);
});

test('saturação e impossibilidade são desfechos distintos', () => {
  // Curva plana: pedir o máximo quase não move a entrega.
  const saturada = decidirSegundaPassagemTaxaQualidade({ ...decisaoBase,
    curva: { coeficienteMbps: 6, expoente: 0.08, sigmaLogPrevisao: 0.02 },
    primeiraPassagem: { taxaEntregueMbps: 8,
      taxaSolicitadaBps: 30000000 } });
  assert.equal(saturada.desfecho, 'saturacao');
  assert.equal(saturada.repetir, false);
  assert.equal(saturada.saturacao.saturada, true);
  // Curva que responde, mas o limite de solicitação prende.
  const impossivelPiso = decidirSegundaPassagemTaxaQualidade({
    ...decisaoBase,
    limitesSolicitacaoBps: { minima: 12000000, maxima: 36000000 },
    primeiraPassagem: { taxaEntregueMbps: 9,
      taxaSolicitadaBps: 30000000 } });
  assert.equal(impossivelPiso.desfecho, 'impossivel-piso');
  assert.equal(impossivelPiso.saturacao.saturada, false);
  const impossivelTeto = decidirSegundaPassagemTaxaQualidade({
    ...decisaoBase,
    limitesSolicitacaoBps: { minima: 28000000, maxima: 80000000 },
    primeiraPassagem: { taxaEntregueMbps: 13,
      taxaSolicitadaBps: 30000000 } });
  assert.equal(impossivelTeto.desfecho, 'impossivel-teto');
});

test('espaço, curva invalidada e limite de passagens prendem a repetição', () => {
  const semEspaco = decidirSegundaPassagemTaxaQualidade({ ...decisaoBase,
    espaco: { bytesLivres: 10_000_000 },
    primeiraPassagem: { taxaEntregueMbps: 9,
      taxaSolicitadaBps: 30000000, bytesArquivo: 160_000_000 } });
  assert.equal(semEspaco.desfecho, 'sem-espaco');
  assert.equal(semEspaco.repetir, false);
  assert.ok(semEspaco.espaco.faltaBytes > 0);
  // Apagar a primeira antes, declarado, libera o espaço dela.
  const comEspaco = decidirSegundaPassagemTaxaQualidade({ ...decisaoBase,
    espaco: { bytesLivres: 10_000_000, manterPrimeiraAteConcluir: false },
    primeiraPassagem: { taxaEntregueMbps: 9,
      taxaSolicitadaBps: 30000000, bytesArquivo: 160_000_000 } });
  assert.equal(comEspaco.repetir, true);
  const invalidada = decidirSegundaPassagemTaxaQualidade({ ...decisaoBase,
    curva: { coeficienteMbps: 2.4, expoente: 0.55,
      identidadeAmbiente: ambienteBase },
    ambienteAtual: { ...ambienteBase, width: 2160, height: 3840 },
    primeiraPassagem: { taxaEntregueMbps: 9,
      taxaSolicitadaBps: 30000000 } });
  assert.equal(invalidada.desfecho, 'curva-invalidada');
  assert.equal(invalidada.acao, 'recalibrar');
  assert.ok(invalidada.camposDivergentes.includes('largura'));
  const limite = decidirSegundaPassagemTaxaQualidade({ ...decisaoBase,
    passagensFeitas: 2,
    primeiraPassagem: { taxaEntregueMbps: 9,
      taxaSolicitadaBps: 30000000 } });
  assert.equal(limite.desfecho, 'limite-passagens');
});

test('qualidade reprovada na faixa usa a margem até o teto seguro', () => {
  const comMargem = decidirSegundaPassagemTaxaQualidade({ ...decisaoBase,
    primeiraPassagem: { taxaEntregueMbps: 10.4,
      taxaSolicitadaBps: 26000000 },
    qualidade: { aprovada: false } });
  assert.equal(comMargem.repetir, true);
  assert.ok(comMargem.taxaSolicitadaNovaBps > 26000000);
  assert.ok(comMargem.previsao.limiteSuperiorMbps <= 12.001);
  const semMargem = decidirSegundaPassagemTaxaQualidade({ ...decisaoBase,
    primeiraPassagem: { taxaEntregueMbps: 11.9,
      taxaSolicitadaBps: 40000000 },
    qualidade: { aprovada: false } });
  assert.equal(semMargem.desfecho, 'qualidade-sem-margem-taxa');
  assert.equal(semMargem.repetir, false);
  const impossivelQualidade = decidirSegundaPassagemTaxaQualidade({
    ...decisaoBase, taxaMinimaQualidadeMbps: 13,
    primeiraPassagem: { taxaEntregueMbps: 11,
      taxaSolicitadaBps: 30000000 },
    qualidade: { aprovada: false } });
  assert.equal(impossivelQualidade.desfecho, 'impossivel-qualidade');
});

function quadroRgba(largura, altura, preencher) {
  const dados = new Uint8ClampedArray(largura * altura * 4);
  for (let y = 0; y < altura; y++) {
    for (let x = 0; x < largura; x++) {
      const [r, g, b, a] = preencher(x, y);
      const pos = (y * largura + x) * 4;
      dados[pos] = r; dados[pos + 1] = g;
      dados[pos + 2] = b; dados[pos + 3] = a;
    }
  }
  return { dados, largura, altura };
}
const referenciaPadrao = () => quadroRgba(32, 32, (x, y) => [
  (x * 8) % 256, (y * 8) % 256, ((x + y) * 4) % 256, 255]);

test('PSNR e SSIM de quadros idênticos e de erro conhecido', () => {
  const referencia = referenciaPadrao();
  const identica = metricasQualidadeQuadroRgba(referencia, referencia);
  assert.equal(identica.identico, true);
  assert.equal(identica.psnrDb, Infinity);
  perto(identica.ssim, 1, 1e-12, 'SSIM idêntico');
  const deslocada = quadroRgba(32, 32, (x, y) => [
    ((x * 8) % 256) + 10, (y * 8) % 256, ((x + y) * 4) % 256, 255]);
  // Só o canal vermelho erra 10 (com corte em 255 na borda):
  // MSE reunido perto de 100/3 e PSNR perto de 33 dB.
  const metricas = metricasQualidadeQuadroRgba(referencia, deslocada);
  assert.ok(metricas.mse > 25 && metricas.mse <= 100 / 3);
  assert.ok(metricas.psnrDb > 32.5 && metricas.psnrDb < 33.5);
  assert.ok(metricas.ssim < 1 && metricas.ssim > 0.9);
  assert.equal(metricas.erroMaximo, 10);
  perto(metricas.porCanal.g.mse, 0, 1e-12, 'canal sem erro');
  const borrada = quadroRgba(32, 32, () => [128, 128, 128, 255]);
  const metricasBorrada = metricasQualidadeQuadroRgba(referencia, borrada);
  assert.ok(metricasBorrada.ssim < metricas.ssim);
  assert.ok(metricasBorrada.psnrDb < metricas.psnrDb);
});

test('alfa fora dos canais, desalinhamento e limites de parâmetros', () => {
  const referencia = referenciaPadrao();
  const alfaDiferente = quadroRgba(32, 32, (x, y) => [
    (x * 8) % 256, (y * 8) % 256, ((x + y) * 4) % 256, 128]);
  const semAlfa = metricasQualidadeQuadroRgba(referencia, alfaDiferente);
  assert.equal(semAlfa.identico, true);
  assert.equal(semAlfa.alfa.minimoCandidato, 128);
  const comAlfa = metricasQualidadeQuadroRgba(referencia, alfaDiferente,
    { canais: ['r', 'g', 'b', 'a'] });
  assert.ok(comAlfa.mse > 0);
  assert.throws(() => metricasQualidadeQuadroRgba(referencia,
    alfaDiferente, { exigirAlfaOpaco: true }), /alfa não opaco/);
  assert.throws(() => metricasQualidadeQuadroRgba(referencia,
    quadroRgba(16, 32, () => [0, 0, 0, 255])), /desalinhados/);
  assert.throws(() => validarParametrosQualidadeVisual(
    { passoAmostragem: 0 }), /passoAmostragemQualidade/);
  assert.throws(() => validarParametrosQualidadeVisual(
    { tamanhoBlocoSsim: 3 }), /tamanhoBlocoSsim/);
  assert.throws(() => validarParametrosQualidadeVisual(
    { canais: ['r', 'r'] }), /canais/);
  assert.ok(LIMITES_PARAMETROS_TAXA_QUALIDADE.maximoPixelsQuadro.maximo >=
    2160 * 3840);
  const amostrada = metricasQualidadeQuadroRgba(referencia, referencia,
    { passoAmostragem: 2 });
  assert.equal(amostrada.pixelsAmostrados, 256);
});

test('agregação reúne o MSE, separa cenas e nomeia a cauda fraca', () => {
  const referencia = referenciaPadrao();
  const boa = referencia;
  const ruim = quadroRgba(32, 32, () => [0, 0, 0, 255]);
  const resultado = avaliarQualidadeVisualPares([
    { id: 'a', cenaId: 'abertura', quadro: 0, peso: 90,
      referencia, candidato: boa },
    { id: 'b', cenaId: 'fecho', quadro: 900, peso: 10,
      referencia, candidato: ruim },
  ]);
  assert.equal(resultado.cenas.length, 2);
  assert.equal(resultado.piorCena.cenaId, 'fecho');
  // PSNR da peça pelo MSE reunido ponderado, não pela média dos
  // PSNR dos quadros.
  const mseEsperado = resultado.quadros[1].mse * 0.1;
  perto(resultado.peca.mse, mseEsperado, 1e-9, 'MSE reunido');
  perto(resultado.peca.psnrDb,
    10 * Math.log10(255 * 255 / mseEsperado), 1e-9, 'PSNR reunido');
  assert.ok(resultado.peca.ssimPercentil5 <= resultado.peca.ssim);
  assert.equal(resultado.peca.ssimMinimoQuadro,
    resultado.quadros[1].ssim);
  const agregado = agregarMetricasQualidadeVisual(resultado.quadros);
  perto(agregado.peca.mse, resultado.peca.mse, 1e-12, 'agregação direta');
});

test('limites absolutos e relativos aprovam e reprovam nomeados', () => {
  const referencia = referenciaPadrao();
  const candidata = quadroRgba(32, 32, (x, y) => [
    ((x * 8) % 256) + 4, (y * 8) % 256, ((x + y) * 4) % 256, 255]);
  const medicao = avaliarQualidadeVisualPares([
    { cenaId: 'unica', quadro: 0, referencia, candidato: candidata }]);
  const melhor = quadroRgba(32, 32, (x, y) => [
    ((x * 8) % 256) + 2, (y * 8) % 256, ((x + y) * 4) % 256, 255]);
  const perfeita = avaliarQualidadeVisualPares([
    { cenaId: 'unica', quadro: 0, referencia, candidato: melhor }]);
  const aprovada = avaliarLimitesQualidadeVisual(medicao, {
    psnrMinimoDb: 30, ssimMinimo: 0.9, ssimMinimoCena: 0.9,
    perdaMaximaPsnrDb: 20, perdaMaximaSsim: 0.1,
  }, perfeita);
  assert.equal(aprovada.aprovado, true);
  assert.equal(aprovada.absoluta.aprovada, true);
  assert.equal(aprovada.relativa.aprovada, true);
  assert.ok(aprovada.relativa.deltaPsnrDb < 0);
  const reprovada = avaliarLimitesQualidadeVisual(medicao, {
    psnrMinimoDb: 45, razaoMseMaxima: 1.1 }, perfeita);
  assert.equal(reprovada.aprovado, false);
  assert.ok(reprovada.falhas.includes('psnr-peca-db'));
  assert.ok(reprovada.falhas.includes('razao-mse'));
  const semLimites = avaliarLimitesQualidadeVisual(medicao, {});
  assert.equal(semLimites.aprovado, null);
  assert.equal(semLimites.semLimitesDeclarados, true);
});

test('referência da composição final declara plano por cena e alinhamento', () => {
  const cenas = [
    { id: 'abertura', inicioQuadro: 0, fimQuadro: 900 },
    { id: 'meio', inicioQuadro: 900, fimQuadro: 1800 },
    { id: 'vinheta', inicioQuadro: 1800, fimQuadro: 1950 },
  ];
  const plano = planoQuadrosReferenciaComposicao({
    cenas, maximoQuadros: 12, quadrosPorSegundo: 30 });
  assert.ok(plano.length <= 12);
  for (const cena of cenas) {
    assert.ok(plano.some((item) => item.cenaId === cena.id),
      `cena ${cena.id} no plano`);
  }
  assert.ok(plano.every((item, i) =>
    i === 0 || item.quadro > plano[i - 1].quadro));
  const referencia = criarReferenciaComposicaoFinal({
    pacoteId: 'pauta-1', hashMontagem: 'abc123', presetId: 'full-hd',
    largura: 1080, altura: 1920, quadrosPorSegundo: 30,
    espacoCor: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709',
      fullRange: false },
    cenas, maximoQuadros: 12,
  });
  assert.equal(referencia.origem, 'composicao-final-pre-codificacao');
  assert.equal(referencia.alfa, 'opaco');
  assert.equal(referencia.impressaoReferencia.length, 16);
  assert.ok(Object.isFrozen(referencia));
  const candidatos = referencia.quadros.map((item) => ({
    quadro: item.quadro, cenaId: item.cenaId,
    largura: 1080, altura: 1920, instanteSegundos: item.instanteSegundos,
  }));
  assert.equal(conferirAlinhamentoReferenciaComposicao(
    referencia, candidatos).aprovado, true);
  const divergentes = candidatos.slice(1).map((item) => ({ ...item }));
  divergentes[0] = { ...divergentes[0], largura: 720, altura: 1280 };
  const conferencia = conferirAlinhamentoReferenciaComposicao(
    referencia, divergentes);
  assert.equal(conferencia.aprovado, false);
  assert.ok(conferencia.divergencias.some(
    (d) => d.motivo === 'quadro-ausente'));
  assert.ok(conferencia.divergencias.some(
    (d) => d.motivo === 'dimensoes-divergentes'));
  assert.throws(() => criarReferenciaComposicaoFinal({
    largura: 1080, altura: 1920,
    quadros: [{ quadro: 10 }, { quadro: 10 }] }), /repetido/);
  assert.throws(() => planoQuadrosReferenciaComposicao({
    cenas: [{ id: 'a', inicioQuadro: 0, fimQuadro: 100 },
      { id: 'b', inicioQuadro: 50, fimQuadro: 150 }] }), /sobrepostas/);
});

test('APIs puras não alteram as entradas', () => {
  const janelas = janelasSinteticas();
  const copiaJanelas = JSON.stringify(janelas);
  estatisticaCalibracaoJanelas(janelas);
  assert.equal(JSON.stringify(janelas), copiaJanelas);
  const entrada = { ...decisaoBase,
    primeiraPassagem: { taxaEntregueMbps: 9,
      taxaSolicitadaBps: 30000000 } };
  const copiaEntrada = JSON.stringify(entrada);
  decidirSegundaPassagemTaxaQualidade(entrada);
  assert.equal(JSON.stringify(entrada), copiaEntrada);
});

test('relatório real 4K a 30,27 Mbps decide segunda passagem com solicitação maior', () => {
  const relatorio = {
    preset: { faixaTaxaVideoMbps: [35, 45], taxaVideoAlvoMbps: 40 },
    especificacoes: { duracaoSegundos: 50.867,
      video: { taxaMbps: 30.27 } },
    arquivo: { bytes: 193864783 },
    renderizacao: { quadros: 1526, taxaVideo: {
      taxaSolicitadaBps: 105000000, taxaSolicitadaFinalBps: 105000000,
      ajustes: [],
      calibracao: { expoenteResposta: 0.5, medicoes: [
        { taxaSolicitadaBps: 58000000, taxaEntregueMbps: 22.5 },
        { taxaSolicitadaBps: 175000000, taxaEntregueMbps: 39.1 } ] },
    } },
  };
  const decisao = decidirSegundaPassagemDoRelatorio(relatorio, {
    faixaMbps: [35, 45], alvoMbps: 40,
    limitesSolicitacaoBps: { minima: 43636364, maxima: 290909091 },
    bytesArquivo: 193864783,
    espaco: { bytesLivres: 3000000000 },
  });
  assert.equal(decisao.repetir, true, JSON.stringify(decisao));
  assert.ok(['segunda-passagem', 'segunda-passagem-com-risco']
    .includes(decisao.desfecho));
  assert.ok(decisao.taxaSolicitadaNovaBps > 105000000,
    `nova solicitação ${decisao.taxaSolicitadaNovaBps}`);
  assert.ok(decisao.previsao.taxaEntregueMbps >= 35);
  assert.ok(decisao.previsao.taxaEntregueMbps <= 45);
});

test('relatório incompleto vira falha de integração nomeada, sem silêncio', () => {
  const decisao = decidirSegundaPassagemDoRelatorio({}, {
    faixaMbps: [35, 45], alvoMbps: 40,
    limitesSolicitacaoBps: { minima: 43636364, maxima: 290909091 },
  });
  assert.equal(decisao.repetir, false);
  assert.equal(decisao.desfecho, 'falha-integracao');
  assert.ok(decisao.erro.mensagem.length > 0);
});
