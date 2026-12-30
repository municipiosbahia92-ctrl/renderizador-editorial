'use strict';

// Taxa e qualidade da renderização: matemática pura da curva de
// resposta do codificador, das guardas de piso e teto, da decisão
// de segunda passagem e da qualidade visual medida sobre a
// composição final declarada. O módulo recebe todos os valores por
// parâmetro e devolve objetos novos: a codificação, a leitura de
// quadros e o armazenamento vivem fora daqui, e a mesma entrada
// produz sempre a mesma saída.

export const VERSAO_MODELO_TAXA_QUALIDADE = '1.0';

// Limites dos parâmetros aceitos pelas APIs. Cada função confere os
// parâmetros dela contra esta tabela e recusa valor fora do limite
// nomeando o parâmetro, o valor recebido e o intervalo vigente.
export const LIMITES_PARAMETROS_TAXA_QUALIDADE = Object.freeze({
  nivelConfianca: Object.freeze({ minimo: 0.5, maximo: 0.999 }),
  limiarRejeicaoRobusta: Object.freeze({ minimo: 2, maximo: 10 }),
  toleranciaMinimaRejeicaoLog: Object.freeze({ minimo: 0, maximo: 1 }),
  expoenteSaturacao: Object.freeze({ minimo: 0.01, maximo: 0.5 }),
  margemEspacoFracao: Object.freeze({ minimo: 0, maximo: 1 }),
  margemGuardaFracaoOrcamento: Object.freeze({ minimo: 0, maximo: 0.5 }),
  passoAmostragemQualidade: Object.freeze(
    { minimo: 1, maximo: 16, inteiro: true }),
  tamanhoBlocoSsim: Object.freeze({ minimo: 4, maximo: 64, inteiro: true }),
  maximoPixelsQuadro: Object.freeze(
    { minimo: 1, maximo: 67108864, inteiro: true }),
  limitePsnrDb: Object.freeze({ minimo: 30, maximo: 100 }),
  maximoQuadrosReferencia: Object.freeze(
    { minimo: 1, maximo: 1000, inteiro: true }),
  maximoPassagens: Object.freeze({ minimo: 1, maximo: 4, inteiro: true }),
});

export const DESFECHOS_SEGUNDA_PASSAGEM = Object.freeze([
  'manter-primeira-passagem',
  'segunda-passagem',
  'segunda-passagem-com-risco',
  'saturacao',
  'impossivel-piso',
  'impossivel-teto',
  'impossivel-qualidade',
  'qualidade-sem-margem-taxa',
  'sem-espaco',
  'curva-invalidada',
  'limite-passagens',
]);

const numero = (valor) => typeof valor === 'number' && Number.isFinite(valor);
const positivo = (valor) => numero(valor) && valor > 0;
const naoNegativo = (valor) => numero(valor) && valor >= 0;
const limitar = (valor, minimo, maximo) =>
  Math.min(maximo, Math.max(minimo, valor));

function exigirNumero(nome, valor) {
  if (!numero(valor)) {
    throw new TypeError(`${nome} deve ser número finito; recebido ${String(valor)}`);
  }
  return valor;
}
function exigirPositivo(nome, valor) {
  exigirNumero(nome, valor);
  if (valor <= 0) {
    throw new RangeError(`${nome} deve ser maior que zero; recebido ${valor}`);
  }
  return valor;
}
function exigirNaoNegativo(nome, valor) {
  exigirNumero(nome, valor);
  if (valor < 0) {
    throw new RangeError(`${nome} deve ser maior ou igual a zero; recebido ${valor}`);
  }
  return valor;
}
function exigirParametro(nome, valor, limite) {
  exigirNumero(nome, valor);
  if (limite.inteiro && !Number.isInteger(valor)) {
    throw new RangeError(
      `parâmetro fora dos limites: ${nome}=${valor}; vigente inteiro ` +
      `entre ${limite.minimo} e ${limite.maximo}`);
  }
  if (valor < limite.minimo || valor > limite.maximo) {
    throw new RangeError(
      `parâmetro fora dos limites: ${nome}=${valor}; vigente entre ` +
      `${limite.minimo} e ${limite.maximo}`);
  }
  return valor;
}
function parametro(nome, valor, padrao) {
  const limite = LIMITES_PARAMETROS_TAXA_QUALIDADE[nome];
  return exigirParametro(nome, valor == null ? padrao : valor, limite);
}
function textoOuNulo(valor) {
  return typeof valor === 'string' && valor.trim() ? valor.trim() : null;
}
function numeroOuNulo(valor) {
  return numero(valor) ? valor : null;
}
function serializarEstavel(valor) {
  if (valor === null || typeof valor !== 'object') {
    return JSON.stringify(valor === undefined ? null : valor);
  }
  if (Array.isArray(valor)) {
    return `[${valor.map(serializarEstavel).join(',')}]`;
  }
  const chaves = Object.keys(valor).sort();
  return `{${chaves.map((chave) =>
    `${JSON.stringify(chave)}:${serializarEstavel(valor[chave])}`).join(',')}}`;
}
// Impressão curta e determinística da declaração (FNV-1a de 64
// bits): identifica a identidade declarada para comparação, sem
// função de prova criptográfica.
function impressaoTexto(texto) {
  let hash = 0xcbf29ce484222325n;
  const primo = 0x100000001b3n;
  const mascara = (1n << 64n) - 1n;
  for (const byte of new TextEncoder().encode(texto)) {
    hash ^= BigInt(byte);
    hash = (hash * primo) & mascara;
  }
  return hash.toString(16).padStart(16, '0');
}

// ------------------------------------------------------------------
// Identidade do ambiente de codificação e invalidação da curva
// ------------------------------------------------------------------

// Normaliza a declaração do ambiente que produz a curva de
// resposta: configuração do codificador nos nomes do WebCodecs ou
// nos nomes em português, mais a identidade do conteúdo e do
// aparelho quando declaradas. A taxa solicitada fica fora da
// identidade, porque ela é a variável da curva; o modo da taxa, a
// geometria, o codec e a rota de aceleração fazem parte dela.
export function identidadeAmbienteCodificacao(ambiente = {}) {
  if (!ambiente || typeof ambiente !== 'object' || Array.isArray(ambiente)) {
    throw new TypeError('ambiente de codificação deve ser um objeto');
  }
  const cor = ambiente.espacoCor || ambiente.colorSpace || {};
  const avc = ambiente.avc || {};
  const identidade = {
    versaoModelo: textoOuNulo(ambiente.versaoModelo) ||
      VERSAO_MODELO_TAXA_QUALIDADE,
    presetId: textoOuNulo(ambiente.presetId || ambiente.preset),
    pacoteId: textoOuNulo(ambiente.pacoteId),
    hashMontagem: textoOuNulo(ambiente.hashMontagem),
    hashPacote: textoOuNulo(ambiente.hashPacote),
    codec: textoOuNulo(ambiente.codec),
    formatoAvc: textoOuNulo(ambiente.formatoAvc || avc.format),
    largura: numeroOuNulo(ambiente.largura ?? ambiente.width),
    altura: numeroOuNulo(ambiente.altura ?? ambiente.height),
    quadrosPorSegundo: numeroOuNulo(
      ambiente.quadrosPorSegundo ?? ambiente.framerate),
    modoTaxa: textoOuNulo(ambiente.modoTaxa || ambiente.bitrateMode),
    aceleracaoHardware: textoOuNulo(
      ambiente.aceleracaoHardware || ambiente.hardwareAcceleration),
    modoLatencia: textoOuNulo(ambiente.modoLatencia || ambiente.latencyMode),
    intervaloQuadroChaveQuadros: numeroOuNulo(
      ambiente.intervaloQuadroChaveQuadros),
    espacoCor: {
      primarias: textoOuNulo(cor.primarias || cor.primaries),
      transferencia: textoOuNulo(cor.transferencia || cor.transfer),
      matriz: textoOuNulo(cor.matriz || cor.matrix),
      faixaCompleta: typeof (cor.faixaCompleta ?? cor.fullRange) === 'boolean'
        ? (cor.faixaCompleta ?? cor.fullRange) : null,
    },
    alfa: textoOuNulo(ambiente.alfa || ambiente.alpha),
    versaoAplicativo: textoOuNulo(ambiente.versaoAplicativo),
    aparelho: textoOuNulo(ambiente.aparelho),
    sistemaOperacional: textoOuNulo(ambiente.sistemaOperacional),
    navegador: textoOuNulo(ambiente.navegador),
    implementacaoCodificador: textoOuNulo(
      ambiente.implementacaoCodificador),
  };
  for (const campo of ['largura', 'altura', 'quadrosPorSegundo',
      'intervaloQuadroChaveQuadros']) {
    if (identidade[campo] != null) exigirPositivo(campo, identidade[campo]);
  }
  return identidade;
}

export function serializarIdentidadeAmbienteCodificacao(ambiente) {
  const identidade = ambiente && ambiente.espacoCor &&
      Object.hasOwn(ambiente, 'versaoModelo') &&
      Object.hasOwn(ambiente, 'formatoAvc')
    ? ambiente : identidadeAmbienteCodificacao(ambiente);
  return serializarEstavel(identidade);
}

export function impressaoIdentidadeAmbienteCodificacao(ambiente) {
  return impressaoTexto(serializarIdentidadeAmbienteCodificacao(ambiente));
}

function camposDivergentes(esperada, atual, prefixo = '') {
  const divergentes = [];
  for (const chave of Object.keys(esperada)) {
    const caminho = prefixo ? `${prefixo}.${chave}` : chave;
    const a = esperada[chave];
    const b = atual ? atual[chave] : null;
    if (a && typeof a === 'object' && !Array.isArray(a)) {
      divergentes.push(...camposDivergentes(a, b || {}, caminho));
    } else if (!Object.is(a, b ?? null)) {
      divergentes.push(caminho);
    }
  }
  return divergentes;
}

export function mesmaIdentidadeAmbienteCodificacao(a, b) {
  return serializarIdentidadeAmbienteCodificacao(a) ===
    serializarIdentidadeAmbienteCodificacao(b);
}

// Confere se a curva guardada vale para o ambiente atual. Campo
// declarado na curva e ausente ou diferente no ambiente atual
// invalida, porque a igualdade do ambiente deixa de estar provada.
// A validade temporal entra somente com os dois instantes e o
// prazo declarados por parâmetro.
export function avaliarValidadeCurva(curva, ambienteAtual, opcoes = {}) {
  if (!curva || typeof curva !== 'object') {
    return { valida: false, motivos: ['curva-ausente'],
      camposDivergentes: [], identidadeEsperada: null,
      identidadeAtual: ambienteAtual
        ? identidadeAmbienteCodificacao(ambienteAtual) : null,
      impressaoEsperada: null, impressaoAtual: ambienteAtual
        ? impressaoIdentidadeAmbienteCodificacao(ambienteAtual) : null };
  }
  const declarada = curva.identidadeAmbiente || curva.ambiente ||
    (curva.curva && (curva.curva.identidadeAmbiente || curva.curva.ambiente)) ||
    null;
  const atual = ambienteAtual
    ? identidadeAmbienteCodificacao(ambienteAtual) : null;
  const motivos = [];
  let esperada = null;
  let divergentes = [];
  if (!declarada) {
    motivos.push('identidade-ambiente-ausente');
  } else if (!atual) {
    motivos.push('ambiente-atual-ausente');
    esperada = identidadeAmbienteCodificacao(declarada);
  } else {
    esperada = identidadeAmbienteCodificacao(declarada);
    divergentes = camposDivergentes(esperada, atual);
    if (divergentes.includes('versaoModelo')) {
      motivos.push('modelo-incompativel');
    }
    if (divergentes.some((campo) => campo !== 'versaoModelo')) {
      motivos.push('ambiente-divergente');
    }
  }
  const criadaEmMs = opcoes.criadaEmMs ?? curva.criadaEmMs;
  const agoraMs = opcoes.agoraMs;
  const validadeMs = opcoes.validadeMs ?? curva.validadeMs;
  if (numero(criadaEmMs) && numero(agoraMs) && numero(validadeMs)) {
    exigirNaoNegativo('validadeMs', validadeMs);
    if (agoraMs - criadaEmMs > validadeMs) motivos.push('curva-expirada');
    if (agoraMs < criadaEmMs) motivos.push('instante-anterior-a-criacao');
  }
  return {
    valida: motivos.length === 0,
    motivos,
    camposDivergentes: divergentes,
    identidadeEsperada: esperada,
    identidadeAtual: atual,
    impressaoEsperada: esperada
      ? impressaoIdentidadeAmbienteCodificacao(esperada) : null,
    impressaoAtual: atual
      ? impressaoIdentidadeAmbienteCodificacao(atual) : null,
  };
}

// ------------------------------------------------------------------
// Quantis usados pelos intervalos
// ------------------------------------------------------------------

const cacheQuantilNormal = new Map();
const cacheQuantilT = new Map();
export function quantilNormal(probabilidade) {
  exigirNumero('probabilidade', probabilidade);
  if (probabilidade === 0.5) return 0;
  if (cacheQuantilNormal.has(probabilidade)) {
    return cacheQuantilNormal.get(probabilidade);
  }
  if (probabilidade <= 0 || probabilidade >= 1) {
    throw new RangeError('probabilidade deve estar entre 0 e 1, exclusive');
  }
  // Aproximação racional de Acklam para a inversa da normal padrão.
  const a = [-3.969683028665376e+01, 2.209460984245205e+02,
    -2.759285984469534e+02, 1.383577518672690e+02,
    -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02,
    -1.556989798598866e+02, 6.680131188771972e+01,
    -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01,
    -2.400758277161838e+00, -2.549732539343734e+00,
    4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01,
    2.445134137142996e+00, 3.754408661907416e+00];
  const limiteBaixo = 0.02425;
  const limiteAlto = 1 - limiteBaixo;
  let q;
  let r;
  let resultado;
  if (probabilidade < limiteBaixo) {
    q = Math.sqrt(-2 * Math.log(probabilidade));
    resultado = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (probabilidade <= limiteAlto) {
    q = probabilidade - 0.5;
    r = q * q;
    resultado = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  } else {
    q = Math.sqrt(-2 * Math.log(1 - probabilidade));
    resultado = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  // Refinamento de Newton sobre a acumulada: a aproximação racional
  // entra como ponto de partida e o quantil fecha na acumulada.
  for (let i = 0; i < 2; i++) {
    const densidade = Math.exp(-resultado * resultado / 2) /
      Math.sqrt(2 * Math.PI);
    if (!(densidade > 0)) break;
    resultado -= (cdfNormal(resultado) - probabilidade) / densidade;
  }
  if (cacheQuantilNormal.size < 128) {
    cacheQuantilNormal.set(probabilidade, resultado);
  }
  return resultado;
}

function logGama(x) {
  const coeficientes = [76.18009172947146, -86.50532032941677,
    24.01409824083091, -1.231739572450155, 0.001208650973866179,
    -0.000005395239384953];
  let y = x;
  let temporario = x + 5.5;
  temporario -= (x + 0.5) * Math.log(temporario);
  let serie = 1.000000000190015;
  for (const coeficiente of coeficientes) serie += coeficiente / ++y;
  return -temporario + Math.log(2.5066282746310005 * serie / x);
}
function fracaoContinuadaBeta(a, b, x) {
  const maximoIteracoes = 200;
  const epsilon = 3e-14;
  const minimo = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - qab * x / qap;
  if (Math.abs(d) < minimo) d = minimo;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= maximoIteracoes; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < minimo) d = minimo;
    c = 1 + aa / c;
    if (Math.abs(c) < minimo) c = minimo;
    d = 1 / d;
    h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < minimo) d = minimo;
    c = 1 + aa / c;
    if (Math.abs(c) < minimo) c = minimo;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < epsilon) break;
  }
  return h;
}
function betaIncompletaRegularizada(a, b, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const frente = Math.exp(logGama(a + b) - logGama(a) - logGama(b) +
    a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2)
    ? frente * fracaoContinuadaBeta(a, b, x) / a
    : 1 - frente * fracaoContinuadaBeta(b, a, 1 - x) / b;
}
function cdfTStudent(t, grausLiberdade) {
  const x = grausLiberdade / (grausLiberdade + t * t);
  const beta = betaIncompletaRegularizada(grausLiberdade / 2, 0.5, x);
  return t >= 0 ? 1 - beta / 2 : beta / 2;
}
export function quantilTStudent(probabilidade, grausLiberdade) {
  exigirNumero('probabilidade', probabilidade);
  exigirPositivo('grausLiberdade', grausLiberdade);
  if (probabilidade <= 0 || probabilidade >= 1) {
    throw new RangeError('probabilidade deve estar entre 0 e 1, exclusive');
  }
  if (probabilidade === 0.5) return 0;
  if (probabilidade < 0.5) {
    return -quantilTStudent(1 - probabilidade, grausLiberdade);
  }
  const chaveCache = `${probabilidade}|${grausLiberdade}`;
  if (cacheQuantilT.has(chaveCache)) return cacheQuantilT.get(chaveCache);
  let baixo = 0;
  let alto = 1;
  while (cdfTStudent(alto, grausLiberdade) < probabilidade) {
    baixo = alto;
    alto *= 2;
    if (alto > 1e7) break;
  }
  for (let i = 0; i < 60; i++) {
    const meio = (baixo + alto) / 2;
    if (cdfTStudent(meio, grausLiberdade) < probabilidade) baixo = meio;
    else alto = meio;
  }
  const resultado = (baixo + alto) / 2;
  if (cacheQuantilT.size < 128) cacheQuantilT.set(chaveCache, resultado);
  return resultado;
}
function cdfNormal(x) {
  // Aproximação de Abramowitz e Stegun para a função erro.
  const sinal = x < 0 ? -1 : 1;
  const absoluto = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * absoluto);
  const polinomio = t * (0.254829592 + t * (-0.284496736 +
    t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erro = 1 - polinomio * Math.exp(-absoluto * absoluto);
  return 0.5 * (1 + sinal * erro);
}

// ------------------------------------------------------------------
// Estatística da calibragem por janelas
// ------------------------------------------------------------------

function medianaPonderada(itens) {
  const ordenados = [...itens].sort((a, b) => a.valor - b.valor);
  const total = ordenados.reduce((soma, item) => soma + item.peso, 0);
  let acumulado = 0;
  for (const item of ordenados) {
    acumulado += item.peso;
    if (acumulado >= total / 2) return item.valor;
  }
  return ordenados.length ? ordenados[ordenados.length - 1].valor : null;
}
function mediaPonderada(itens) {
  const total = itens.reduce((soma, item) => soma + item.peso, 0);
  return total > 0
    ? itens.reduce((soma, item) => soma + item.valor * item.peso, 0) / total
    : null;
}
function varianciaPonderada(itens, media) {
  if (itens.length < 2 || media == null) return null;
  const somaPesos = itens.reduce((soma, item) => soma + item.peso, 0);
  const somaQuadrados = itens.reduce(
    (soma, item) => soma + item.peso * item.peso, 0);
  const denominador = somaPesos - somaQuadrados / somaPesos;
  if (!(denominador > 0)) return null;
  return itens.reduce((soma, item) =>
    soma + item.peso * (item.valor - media) ** 2, 0) / denominador;
}
function tamanhoEfetivo(itens) {
  const soma = itens.reduce((total, item) => total + item.peso, 0);
  const somaQuadrados = itens.reduce(
    (total, item) => total + item.peso * item.peso, 0);
  return somaQuadrados > 0 ? soma * soma / somaQuadrados : 0;
}

function pontosDaJanela(janela, opcoes) {
  const fps = opcoes.quadrosPorSegundo ?? janela.quadrosPorSegundo ?? 30;
  exigirPositivo('quadrosPorSegundo', fps);
  const quadros = janela.quadros;
  const solicitadas = janela.taxasSolicitadasBps ||
    opcoes.taxasSolicitadasBps || null;
  const brutos = [];
  if (Array.isArray(janela.medicoes)) brutos.push(...janela.medicoes);
  else if (Array.isArray(janela.pontos)) brutos.push(...janela.pontos);
  else if (Array.isArray(janela.bytes) && Array.isArray(solicitadas)) {
    janela.bytes.forEach((bytes, i) => brutos.push({
      bytes,
      bytesQuadroChave: Array.isArray(janela.bytesChave)
        ? janela.bytesChave[i] : null,
      taxaSolicitadaBps: solicitadas[i],
    }));
  } else if (Array.isArray(janela.taxasEntreguesMbps) &&
      Array.isArray(solicitadas)) {
    janela.taxasEntreguesMbps.forEach((taxaEntregueMbps, i) =>
      brutos.push({ taxaEntregueMbps, taxaSolicitadaBps: solicitadas[i] }));
  }
  const intervaloChave = opcoes.intervaloQuadroChaveReferenciaQuadros ?? 60;
  exigirPositivo('intervaloQuadroChaveReferenciaQuadros', intervaloChave);
  const pontos = [];
  for (const bruto of brutos) {
    if (!bruto || typeof bruto !== 'object') continue;
    const solicitadaBps = bruto.taxaSolicitadaBps ??
      bruto.taxaSolicitadaCalibracaoBps ?? bruto.solicitadaBps;
    let entregueMbps = bruto.taxaEntregueMbps ?? bruto.entregueMbps;
    const bytes = bruto.bytes ?? bruto.bytesCalibracao;
    if (!positivo(entregueMbps) && positivo(bytes) && positivo(quadros)) {
      const chave = bruto.bytesQuadroChave ?? bruto.bytesChave;
      // A janela abre com quadro-chave; o equivalente no ritmo da
      // peça conta a fração do quadro-chave que o trecho contínuo
      // representado carregaria.
      const equivalentes = positivo(chave) && chave < bytes
        ? bytes - chave * (1 - Math.min(1, quadros / intervaloChave))
        : bytes;
      entregueMbps = equivalentes * 8 / (quadros / fps) / 1000000;
    }
    if (positivo(solicitadaBps) && positivo(entregueMbps)) {
      pontos.push({
        taxaSolicitadaBps: solicitadaBps,
        taxaSolicitadaMbps: solicitadaBps / 1000000,
        taxaEntregueMbps: entregueMbps,
        logSolicitada: Math.log(solicitadaBps / 1000000),
        logEntregue: Math.log(entregueMbps),
      });
    }
  }
  return pontos;
}

function regressaoLogLog(pontos) {
  if (pontos.length < 2) return null;
  const mediaX = pontos.reduce((s, p) => s + p.logSolicitada, 0) / pontos.length;
  const mediaY = pontos.reduce((s, p) => s + p.logEntregue, 0) / pontos.length;
  const sxx = pontos.reduce((s, p) => s + (p.logSolicitada - mediaX) ** 2, 0);
  if (!(sxx > 0)) return null;
  const sxy = pontos.reduce((s, p) =>
    s + (p.logSolicitada - mediaX) * (p.logEntregue - mediaY), 0);
  const expoente = sxy / sxx;
  const intercepto = mediaY - expoente * mediaX;
  const residuos = pontos.map((p) =>
    p.logEntregue - (intercepto + expoente * p.logSolicitada));
  return { expoente, intercepto, residuos };
}

// Ajusta a curva entrega = coeficiente × pedido^expoente às
// janelas da calibragem, com peso pelo trecho que cada janela
// representa. A dispersão entre janelas alimenta o intervalo de
// confiança da curva média e o intervalo de previsão de uma janela
// ou de um agregado de janelas; janela discrepante pelo critério
// robusto da mediana e do desvio absoluto mediano sai nomeada na
// lista de rejeitadas, com o motivo.
export function estatisticaCalibracaoJanelas(janelas, opcoes = {}) {
  if (!Array.isArray(janelas) || !janelas.length) {
    throw new TypeError('janelas da calibragem devem ser uma lista preenchida');
  }
  const nivelConfianca = parametro(
    'nivelConfianca', opcoes.nivelConfianca, 0.95);
  const limiarRejeicao = parametro(
    'limiarRejeicaoRobusta', opcoes.limiarRejeicaoRobusta, 3.5);
  const toleranciaRejeicao = parametro('toleranciaMinimaRejeicaoLog',
    opcoes.toleranciaMinimaRejeicaoLog, 0.08);
  const rejeitadas = [];
  const candidatas = [];
  janelas.forEach((janela, indice) => {
    const id = (janela && (janela.id ?? janela.cenaId)) ?? indice;
    if (!janela || typeof janela !== 'object') {
      rejeitadas.push({ id, indice, motivo: 'janela-invalida' });
      return;
    }
    const peso = janela.representaQuadros ?? janela.peso ??
      janela.quadros ?? 1;
    if (!positivo(peso)) {
      rejeitadas.push({ id, indice, motivo: 'peso-invalido' });
      return;
    }
    const pontos = pontosDaJanela(janela, opcoes);
    if (!pontos.length) {
      rejeitadas.push({ id, indice, motivo: 'sem-medicao-valida' });
      return;
    }
    const ajuste = regressaoLogLog(pontos);
    if (ajuste && (ajuste.expoente < -0.5 || ajuste.expoente > 2)) {
      rejeitadas.push({ id, indice, motivo: 'resposta-fora-dos-limites',
        expoente: ajuste.expoente });
      return;
    }
    candidatas.push({
      id, indice, cenaId: janela.cenaId ?? null,
      inicio: numeroOuNulo(janela.inicio),
      quadros: numeroOuNulo(janela.quadros),
      peso, pontos, ajuste,
    });
  });
  if (!candidatas.length) {
    throw new RangeError('calibragem sem janela válida para ajustar a curva');
  }
  const solicitadas = candidatas.flatMap((janela) =>
    janela.pontos.map((ponto) => ponto.taxaSolicitadaBps));
  const referenciaBps = positivo(opcoes.taxaSolicitadaReferenciaBps)
    ? opcoes.taxaSolicitadaReferenciaBps
    : Math.exp(solicitadas.reduce((soma, taxa) =>
        soma + Math.log(taxa), 0) / solicitadas.length);
  const logReferencia = Math.log(referenciaBps / 1000000);

  const comExpoente = candidatas.filter((janela) => janela.ajuste);
  let expoenteGlobal;
  if (comExpoente.length) {
    expoenteGlobal = mediaPonderada(comExpoente.map((janela) => ({
      valor: janela.ajuste.expoente, peso: janela.peso })));
  } else {
    const todos = candidatas.flatMap((janela) => janela.pontos);
    const ajusteGlobal = regressaoLogLog(todos);
    if (!ajusteGlobal) {
      throw new RangeError(
        'calibragem precisa de duas solicitações distintas para medir a resposta');
    }
    expoenteGlobal = ajusteGlobal.expoente;
  }
  for (const janela of candidatas) {
    const expoenteJanela = janela.ajuste
      ? janela.ajuste.expoente : expoenteGlobal;
    janela.expoente = expoenteJanela;
    janela.nivelLogReferencia = janela.ajuste
      ? janela.ajuste.intercepto + expoenteJanela * logReferencia
      : mediaPonderada(janela.pontos.map((ponto) => ({
          valor: ponto.logEntregue -
            expoenteGlobal * (ponto.logSolicitada - logReferencia),
          peso: 1 })));
  }

  // Rejeição robusta do nível da janela na solicitação de
  // referência. Com poucas janelas a dispersão é o dado, e nada sai
  // por discrepância; o teto de rejeições preserva a maioria.
  let aceitas = candidatas;
  if (candidatas.length >= 5) {
    const niveis = candidatas.map((janela) => ({
      valor: janela.nivelLogReferencia, peso: janela.peso }));
    const mediana = medianaPonderada(niveis);
    const desvios = candidatas.map((janela) => ({
      valor: Math.abs(janela.nivelLogReferencia - mediana),
      peso: janela.peso }));
    const mad = medianaPonderada(desvios);
    const avaliadas = candidatas.map((janela) => {
      const desvio = Math.abs(janela.nivelLogReferencia - mediana);
      const zRobusto = mad > 0 ? 0.6745 * desvio / mad
        : (desvio > toleranciaRejeicao ? Infinity : 0);
      return { janela, desvio, zRobusto };
    }).filter((item) => item.zRobusto > limiarRejeicao &&
      item.desvio > toleranciaRejeicao)
      .sort((a, b) => b.zRobusto - a.zRobusto);
    const maximoRejeicoes = Math.max(0,
      Math.min(Math.floor((candidatas.length - 1) / 3),
        candidatas.length - 3));
    const rejeitar = new Set(avaliadas.slice(0, maximoRejeicoes)
      .map((item) => item.janela.indice));
    for (const item of avaliadas.slice(0, maximoRejeicoes)) {
      rejeitadas.push({ id: item.janela.id, indice: item.janela.indice,
        motivo: 'janela-discrepante', zRobusto: item.zRobusto,
        desvioLog: item.janela.nivelLogReferencia - mediana });
    }
    aceitas = candidatas.filter((janela) => !rejeitar.has(janela.indice));
  }

  const expoentesAceitos = aceitas.filter((janela) => janela.ajuste)
    .map((janela) => ({ valor: janela.ajuste.expoente, peso: janela.peso }));
  const expoente = expoentesAceitos.length
    ? mediaPonderada(expoentesAceitos) : expoenteGlobal;
  const niveisAceitos = aceitas.map((janela) => ({
    valor: janela.nivelLogReferencia, peso: janela.peso }));
  const nivelLogReferencia = mediaPonderada(niveisAceitos);
  const varianciaNivel = varianciaPonderada(niveisAceitos, nivelLogReferencia);
  const varianciaExpoente = expoentesAceitos.length
    ? varianciaPonderada(expoentesAceitos, expoente) : null;
  let somaResiduos = 0;
  let grausResiduo = 0;
  for (const janela of aceitas) {
    if (!janela.ajuste) continue;
    for (const residuo of janela.ajuste.residuos) {
      somaResiduos += residuo * residuo;
    }
    grausResiduo += Math.max(0, janela.pontos.length - 2);
  }
  const varianciaResiduo = grausResiduo > 0
    ? somaResiduos / grausResiduo : 0;
  const totalPontos = aceitas.reduce(
    (soma, janela) => soma + janela.pontos.length, 0);
  const nEfetivo = tamanhoEfetivo(niveisAceitos);
  const nEfetivoExpoente = expoentesAceitos.length
    ? tamanhoEfetivo(expoentesAceitos) : 0;
  const coeficienteMbps = Math.exp(nivelLogReferencia -
    expoente * logReferencia);
  const curva = {
    modelo: 'potencia',
    versaoModelo: VERSAO_MODELO_TAXA_QUALIDADE,
    coeficienteMbps,
    expoente,
    expoenteResposta: expoente,
    taxaSolicitadaReferenciaBps: referenciaBps,
    taxaEntregueReferenciaMbps: Math.exp(nivelLogReferencia),
    identidadeAmbiente: opcoes.ambiente
      ? identidadeAmbienteCodificacao(opcoes.ambiente) : null,
  };
  return {
    curva,
    nivelConfianca,
    janelasAceitas: aceitas.map((janela) => ({
      id: janela.id, indice: janela.indice, cenaId: janela.cenaId,
      inicio: janela.inicio, quadros: janela.quadros, peso: janela.peso,
      expoente: janela.expoente,
      taxaEntregueReferenciaMbps: Math.exp(janela.nivelLogReferencia),
      medicoes: janela.pontos.map((ponto) => ({
        taxaSolicitadaBps: ponto.taxaSolicitadaBps,
        taxaEntregueMbps: ponto.taxaEntregueMbps })),
    })),
    janelasRejeitadas: rejeitadas,
    dispersao: {
      varianciaNivelLog: varianciaNivel,
      desvioNivelLog: varianciaNivel == null
        ? null : Math.sqrt(varianciaNivel),
      varianciaExpoente,
      desvioExpoente: varianciaExpoente == null
        ? null : Math.sqrt(varianciaExpoente),
      varianciaResiduoLog: varianciaResiduo,
      janelasAceitas: aceitas.length,
      totalPontos,
      nEfetivo,
      nEfetivoExpoente,
      grausLiberdade: aceitas.length >= 2
        ? Math.max(1, Math.round(nEfetivo) - 1) : 0,
    },
    saturacao: {
      expoente,
      limiarExpoente: parametro(
        'expoenteSaturacao', opcoes.expoenteSaturacao, 0.15),
      saturada: expoente <= parametro(
        'expoenteSaturacao', opcoes.expoenteSaturacao, 0.15),
      respostaFraca: expoente <= 0.3,
    },
  };
}

function normalizarCurva(entrada) {
  if (!entrada || typeof entrada !== 'object') {
    throw new TypeError('curva de resposta deve ser um objeto');
  }
  const base = entrada.curva && typeof entrada.curva === 'object'
    ? entrada.curva : entrada;
  const expoente = base.expoente ?? base.expoenteResposta;
  exigirNumero('expoente da curva', expoente);
  let coeficienteMbps = base.coeficienteMbps ?? base.coeficiente;
  if (!positivo(coeficienteMbps)) {
    const referenciaBps = base.taxaSolicitadaReferenciaBps;
    const entregueReferencia = base.taxaEntregueReferenciaMbps;
    if (positivo(referenciaBps) && positivo(entregueReferencia)) {
      coeficienteMbps = entregueReferencia /
        Math.pow(referenciaBps / 1000000, expoente);
    }
  }
  if (!positivo(coeficienteMbps) && Array.isArray(base.medicoes)) {
    const pontos = base.medicoes.map((medicao) => ({
      logSolicitada: Math.log(
        (medicao.taxaSolicitadaBps ?? medicao.taxaSolicitadaCalibracaoBps) /
        1000000),
      logEntregue: Math.log(medicao.taxaEntregueMbps),
    })).filter((ponto) => Number.isFinite(ponto.logSolicitada) &&
      Number.isFinite(ponto.logEntregue));
    const ajuste = regressaoLogLog(pontos);
    if (ajuste) coeficienteMbps = Math.exp(ajuste.intercepto);
  }
  if (!positivo(coeficienteMbps)) {
    throw new RangeError(
      'curva precisa de coeficiente ou de ponto de referência positivo');
  }
  return {
    base,
    estatistica: entrada.dispersao ? entrada : null,
    coeficienteMbps,
    expoente,
    referenciaBps: positivo(base.taxaSolicitadaReferenciaBps)
      ? base.taxaSolicitadaReferenciaBps : null,
    sigmaLogPrevisao: naoNegativo(base.sigmaLogPrevisao)
      ? base.sigmaLogPrevisao : null,
    sigmaLogConfianca: naoNegativo(base.sigmaLogConfianca)
      ? base.sigmaLogConfianca : null,
    fatorIntervaloPrevisao: positivo(base.fatorIntervaloPrevisao)
      ? base.fatorIntervaloPrevisao : null,
  };
}

// Previsão da entrega numa solicitação, com o intervalo pedido:
// confiança da curva média, previsão de uma janela nova ou previsão
// de um agregado de janelas, que é a forma da peça inteira. Sem
// dispersão medida, o intervalo volta nulo e nomeado, e a previsão
// pontual segue disponível.
export function preverTaxaEntregueCurva(curvaOuEstatistica,
    taxaSolicitadaBps, opcoes = {}) {
  exigirPositivo('taxaSolicitadaBps', taxaSolicitadaBps);
  const nivelConfianca = parametro(
    'nivelConfianca', opcoes.nivelConfianca, 0.95);
  const tipo = opcoes.tipoIntervalo || 'previsao-agregado';
  if (!['confianca-media', 'previsao-janela', 'previsao-agregado', 'nenhum']
      .includes(tipo)) {
    throw new RangeError(`tipoIntervalo desconhecido: ${tipo}`);
  }
  const curva = normalizarCurva(curvaOuEstatistica);
  const solicitadaMbps = taxaSolicitadaBps / 1000000;
  const taxaEntregueMbps = curva.coeficienteMbps *
    Math.pow(solicitadaMbps, curva.expoente);
  let variancia = null;
  let grausLiberdade = null;
  const dispersao = curva.estatistica && curva.estatistica.dispersao;
  if (tipo !== 'nenhum' && dispersao &&
      dispersao.varianciaNivelLog != null && dispersao.nEfetivo > 0) {
    const referenciaBps = curva.referenciaBps || taxaSolicitadaBps;
    const distanciaLog = Math.log(taxaSolicitadaBps / referenciaBps);
    const varianciaExpoente = dispersao.varianciaExpoente || 0;
    const nExpoente = dispersao.nEfetivoExpoente > 0
      ? dispersao.nEfetivoExpoente : dispersao.nEfetivo;
    const varianciaMedia = dispersao.varianciaNivelLog / dispersao.nEfetivo +
      varianciaExpoente / nExpoente * distanciaLog ** 2 +
      (dispersao.varianciaResiduoLog || 0) /
        Math.max(1, dispersao.totalPontos || 1);
    if (tipo === 'confianca-media') {
      variancia = varianciaMedia;
    } else if (tipo === 'previsao-janela') {
      variancia = varianciaMedia + dispersao.varianciaNivelLog +
        varianciaExpoente * distanciaLog ** 2 +
        (dispersao.varianciaResiduoLog || 0);
    } else {
      const janelasAgregado = positivo(opcoes.janelasAgregado)
        ? opcoes.janelasAgregado : Math.max(1, dispersao.janelasAceitas || 1);
      variancia = varianciaMedia +
        (dispersao.varianciaNivelLog +
          varianciaExpoente * distanciaLog ** 2) / janelasAgregado;
    }
    grausLiberdade = dispersao.grausLiberdade > 0
      ? dispersao.grausLiberdade : null;
  } else if (tipo !== 'nenhum') {
    const sigma = tipo === 'confianca-media'
      ? curva.sigmaLogConfianca : curva.sigmaLogPrevisao;
    if (sigma != null) variancia = sigma * sigma;
  }
  let intervalo = null;
  if (tipo !== 'nenhum' && variancia != null) {
    const sigmaLog = Math.sqrt(Math.max(0, variancia));
    const multiplicador = grausLiberdade
      ? quantilTStudent((1 + nivelConfianca) / 2, grausLiberdade)
      : quantilNormal((1 + nivelConfianca) / 2);
    const fator = Math.exp(multiplicador * sigmaLog);
    intervalo = {
      tipo, nivelConfianca, sigmaLog, multiplicador, fator,
      limiteInferiorMbps: taxaEntregueMbps / fator,
      limiteSuperiorMbps: taxaEntregueMbps * fator,
      grausLiberdade,
    };
  } else if (tipo !== 'nenhum' && curva.fatorIntervaloPrevisao &&
      tipo !== 'confianca-media') {
    const fator = curva.fatorIntervaloPrevisao;
    const multiplicador = quantilNormal((1 + nivelConfianca) / 2);
    intervalo = {
      tipo, nivelConfianca, sigmaLog: Math.log(fator) / multiplicador,
      multiplicador, fator,
      limiteInferiorMbps: taxaEntregueMbps / fator,
      limiteSuperiorMbps: taxaEntregueMbps * fator,
      grausLiberdade: null,
    };
  }
  return {
    taxaSolicitadaBps,
    taxaEntregueMbps,
    expoente: curva.expoente,
    intervalo,
    incertezaDeclarada: intervalo != null,
  };
}

// Solicitação que a curva prevê entregar o alvo, com os limites da
// solicitação aplicados e nomeados quando eles prendem o valor.
export function taxaSolicitadaParaEntregaCurva(curvaOuEstatistica,
    taxaEntregueAlvoMbps, opcoes = {}) {
  exigirPositivo('taxaEntregueAlvoMbps', taxaEntregueAlvoMbps);
  const curva = normalizarCurva(curvaOuEstatistica);
  const minima = positivo(opcoes.taxaSolicitadaMinimaBps)
    ? opcoes.taxaSolicitadaMinimaBps : null;
  const maxima = positivo(opcoes.taxaSolicitadaMaximaBps)
    ? opcoes.taxaSolicitadaMaximaBps : null;
  if (minima && maxima && minima > maxima) {
    throw new RangeError('solicitação mínima maior que a máxima');
  }
  if (curva.expoente <= 0) {
    return { taxaSolicitadaBps: null, taxaSolicitadaNecessariaBps: null,
      limitada: null, saturada: true, expoente: curva.expoente,
      motivo: 'expoente-nao-positivo' };
  }
  const necessariaMbps = Math.pow(
    taxaEntregueAlvoMbps / curva.coeficienteMbps, 1 / curva.expoente);
  const necessariaBps = necessariaMbps * 1000000;
  let solicitadaBps = necessariaBps;
  let limitada = null;
  if (minima && solicitadaBps < minima) {
    solicitadaBps = minima; limitada = 'minima';
  }
  if (maxima && solicitadaBps > maxima) {
    solicitadaBps = maxima; limitada = 'maxima';
  }
  return {
    taxaSolicitadaBps: Math.round(solicitadaBps),
    taxaSolicitadaNecessariaBps: Number.isFinite(necessariaBps)
      ? Math.round(necessariaBps) : null,
    limitada,
    saturada: curva.expoente <= parametro(
      'expoenteSaturacao', opcoes.expoenteSaturacao, 0.15),
    expoente: curva.expoente,
    previsao: preverTaxaEntregueCurva(curvaOuEstatistica,
      Math.round(solicitadaBps), opcoes),
  };
}

// ------------------------------------------------------------------
// Guardas de piso e teto nos marcos da peça
// ------------------------------------------------------------------

export function marcosGuardaTaxa(totalQuadros, fracoes = null) {
  exigirPositivo('totalQuadros', totalQuadros);
  const lista = Array.isArray(fracoes) && fracoes.length
    ? fracoes : [0.1, 0.25, 0.5, 0.75, 0.9, 1];
  const marcos = [];
  for (const fracao of lista) {
    exigirNumero('fracao do marco', fracao);
    if (fracao <= 0 || fracao > 1) {
      throw new RangeError(`fracao do marco fora de (0, 1]: ${fracao}`);
    }
    const quadro = Math.min(totalQuadros,
      Math.max(1, Math.round(totalQuadros * fracao)));
    if (!marcos.some((marco) => marco.quadro === quadro)) {
      marcos.push({ fracao: quadro / totalQuadros, quadro });
    }
  }
  return marcos.sort((a, b) => a.quadro - b.quadro);
}

function faixaTaxa(entrada) {
  const faixa = entrada.faixa || entrada;
  const pisoMbps = faixa.pisoMbps ?? faixa.taxaMinimaMbps;
  const tetoMbps = faixa.tetoMbps ?? faixa.taxaMaximaMbps;
  exigirPositivo('pisoMbps', pisoMbps);
  exigirPositivo('tetoMbps', tetoMbps);
  if (pisoMbps > tetoMbps) {
    throw new RangeError('pisoMbps maior que tetoMbps');
  }
  const alvoMbps = positivo(faixa.alvoMbps)
    ? faixa.alvoMbps : Math.sqrt(pisoMbps * tetoMbps);
  if (alvoMbps < pisoMbps || alvoMbps > tetoMbps) {
    throw new RangeError('alvoMbps fora da faixa entre piso e teto');
  }
  return { pisoMbps, tetoMbps, alvoMbps };
}
function limitesSolicitacao(entrada) {
  const limites = entrada.limitesSolicitacaoBps || entrada;
  const minima = limites.minima ?? limites.taxaSolicitadaMinimaBps;
  const maxima = limites.maxima ?? limites.taxaSolicitadaMaximaBps;
  exigirPositivo('taxaSolicitadaMinimaBps', minima);
  exigirPositivo('taxaSolicitadaMaximaBps', maxima);
  if (minima > maxima) {
    throw new RangeError('solicitação mínima maior que a máxima');
  }
  return { minima, maxima };
}

// Guarda de um marco: com os bytes já entregues e o intervalo de
// entrega ainda alcançável no restante, diz se o fechamento na
// faixa segue possível, se o piso ou o teto entraram em risco pela
// margem declarada, ou se um dos dois já ficou impossível. Os
// limites de bytes acumulados do marco saem junto, para a conferência
// seguinte comparar direto.
export function avaliarGuardaMarcoTaxa(estado = {}) {
  const quadrosFeitos = exigirNaoNegativo(
    'quadrosFeitos', estado.quadrosFeitos);
  const totalQuadros = exigirPositivo('totalQuadros', estado.totalQuadros);
  if (quadrosFeitos > totalQuadros) {
    throw new RangeError('quadrosFeitos maior que totalQuadros');
  }
  const bytesFeitos = exigirNaoNegativo('bytesFeitos', estado.bytesFeitos);
  const fps = positivo(estado.quadrosPorSegundo)
    ? estado.quadrosPorSegundo : 30;
  const { pisoMbps, tetoMbps, alvoMbps } = faixaTaxa(estado);
  const margemFracao = parametro('margemGuardaFracaoOrcamento',
    estado.margemFracaoOrcamento, 0.02);
  let minimaRestanteMbps = estado.taxaEntregueMinimaRestanteMbps;
  let maximaRestanteMbps = estado.taxaEntregueMaximaRestanteMbps;
  if ((!positivo(minimaRestanteMbps) || !positivo(maximaRestanteMbps)) &&
      estado.curva) {
    const limites = limitesSolicitacao(estado);
    const previsaoMinima = preverTaxaEntregueCurva(
      estado.curva, limites.minima, estado);
    const previsaoMaxima = preverTaxaEntregueCurva(
      estado.curva, limites.maxima, estado);
    minimaRestanteMbps = previsaoMinima.intervalo
      ? previsaoMinima.intervalo.limiteInferiorMbps
      : previsaoMinima.taxaEntregueMbps;
    maximaRestanteMbps = previsaoMaxima.intervalo
      ? previsaoMaxima.intervalo.limiteSuperiorMbps
      : previsaoMaxima.taxaEntregueMbps;
  }
  exigirNaoNegativo(
    'taxaEntregueMinimaRestanteMbps', minimaRestanteMbps);
  exigirPositivo('taxaEntregueMaximaRestanteMbps', maximaRestanteMbps);
  if (minimaRestanteMbps > maximaRestanteMbps) {
    throw new RangeError(
      'entrega mínima do restante maior que a máxima do restante');
  }
  const duracaoTotalSegundos = totalQuadros / fps;
  const restantes = totalQuadros - quadrosFeitos;
  const duracaoRestanteSegundos = restantes / fps;
  const bytesPiso = pisoMbps * 1000000 / 8 * duracaoTotalSegundos;
  const bytesTeto = tetoMbps * 1000000 / 8 * duracaoTotalSegundos;
  const bytesAlvo = alvoMbps * 1000000 / 8 * duracaoTotalSegundos;
  const bytesMinimosRestante = minimaRestanteMbps * 1000000 / 8 *
    duracaoRestanteSegundos;
  const bytesMaximosRestante = maximaRestanteMbps * 1000000 / 8 *
    duracaoRestanteSegundos;
  const projecaoMinimaMbps = (bytesFeitos + bytesMinimosRestante) * 8 /
    duracaoTotalSegundos / 1000000;
  const projecaoMaximaMbps = (bytesFeitos + bytesMaximosRestante) * 8 /
    duracaoTotalSegundos / 1000000;
  const folgaPisoBytes = bytesFeitos + bytesMaximosRestante - bytesPiso;
  const folgaTetoBytes = bytesTeto - (bytesFeitos + bytesMinimosRestante);
  const margemBytes = margemFracao * bytesAlvo;
  const necessariaRestante = (bytesObjetivo) => restantes > 0
    ? (bytesObjetivo - bytesFeitos) * 8 / duracaoRestanteSegundos / 1000000
    : null;
  const taxaAcumuladaMbps = quadrosFeitos > 0
    ? bytesFeitos * 8 / (quadrosFeitos / fps) / 1000000 : null;
  let estadoGuarda;
  const motivos = [];
  if (restantes === 0) {
    const finalMbps = taxaAcumuladaMbps;
    estadoGuarda = finalMbps < pisoMbps ? 'abaixo-do-piso'
      : finalMbps > tetoMbps ? 'acima-do-teto' : 'dentro-da-faixa';
    motivos.push(estadoGuarda);
  } else if (folgaTetoBytes < 0 && folgaPisoBytes < 0) {
    estadoGuarda = 'impossivel-piso-e-teto';
    motivos.push('piso-inalcancavel', 'teto-ultrapassado');
  } else if (folgaTetoBytes < 0) {
    estadoGuarda = 'impossivel-teto';
    motivos.push('teto-ultrapassado-mesmo-na-entrega-minima');
  } else if (folgaPisoBytes < 0) {
    estadoGuarda = 'impossivel-piso';
    motivos.push('piso-inalcancavel-mesmo-na-entrega-maxima');
  } else {
    const riscoPiso = folgaPisoBytes < margemBytes;
    const riscoTeto = folgaTetoBytes < margemBytes;
    if (riscoPiso) motivos.push('folga-do-piso-abaixo-da-margem');
    if (riscoTeto) motivos.push('folga-do-teto-abaixo-da-margem');
    estadoGuarda = riscoPiso && riscoTeto ? 'risco-piso-e-teto'
      : riscoPiso ? 'risco-piso'
      : riscoTeto ? 'risco-teto' : 'seguro';
  }
  return {
    estado: estadoGuarda,
    motivos,
    quadrosFeitos, totalQuadros, quadrosRestantes: restantes,
    fracaoFeita: quadrosFeitos / totalQuadros,
    bytesFeitos,
    taxaAcumuladaMbps,
    faixa: { pisoMbps, tetoMbps, alvoMbps },
    entregaRestanteAlcancavelMbps: {
      minima: minimaRestanteMbps, maxima: maximaRestanteMbps },
    necessariaRestanteMbps: {
      paraPiso: necessariaRestante(bytesPiso),
      paraAlvo: necessariaRestante(bytesAlvo),
      maximaParaTeto: necessariaRestante(bytesTeto),
    },
    projecaoFinalMbps: {
      minima: projecaoMinimaMbps, maxima: projecaoMaximaMbps },
    folgaBytes: { piso: folgaPisoBytes, teto: folgaTetoBytes },
    margemBytes,
    limitesBytesAcumulados: {
      minimo: Math.max(0, bytesPiso - bytesMaximosRestante),
      maximo: bytesTeto - bytesMinimosRestante,
    },
    orcamentoBytes: { piso: bytesPiso, alvo: bytesAlvo, teto: bytesTeto },
  };
}

// ------------------------------------------------------------------
// Decisão matemática da segunda passagem
// ------------------------------------------------------------------

function qualidadeAprovada(qualidade) {
  if (!qualidade || typeof qualidade !== 'object') return null;
  if (typeof qualidade.aprovada === 'boolean') return qualidade.aprovada;
  if (typeof qualidade.aprovado === 'boolean') return qualidade.aprovado;
  const partes = [qualidade.absolutaAprovada, qualidade.relativaAprovada,
    qualidade.absoluta && qualidade.absoluta.aprovada,
    qualidade.relativa && qualidade.relativa.aprovada]
    .filter((valor) => typeof valor === 'boolean');
  return partes.length ? partes.every(Boolean) : null;
}

// Decide a segunda passagem a partir da primeira medida: a curva
// ancorada no ponto real da primeira passagem prevê a solicitação
// nova, o intervalo de previsão é encaixado na faixa com a
// prioridade declarada, e os limites de solicitação, de espaço e
// de qualidade entram como restrições nomeadas. Saturação é a
// curva plana demais para a solicitação mover a entrega até a
// faixa; impossível é o limite de solicitação prendendo uma curva
// que ainda responde.
export function decidirSegundaPassagemTaxaQualidade(entrada = {}) {
  const faixa = faixaTaxa(entrada);
  const limites = limitesSolicitacao(entrada);
  const primeira = entrada.primeiraPassagem || {};
  const fps = positivo(entrada.quadrosPorSegundo)
    ? entrada.quadrosPorSegundo : 30;
  const duracaoSegundos = positivo(entrada.duracaoSegundos)
    ? entrada.duracaoSegundos
    : positivo(entrada.totalQuadros) ? entrada.totalQuadros / fps : null;
  if (!duracaoSegundos) {
    throw new RangeError(
      'decisão precisa de duracaoSegundos ou de totalQuadros');
  }
  let entregueAtualMbps = primeira.taxaEntregueMbps;
  if (!positivo(entregueAtualMbps) && positivo(primeira.bytesVideo)) {
    entregueAtualMbps = primeira.bytesVideo * 8 / duracaoSegundos / 1000000;
  }
  exigirPositivo('primeiraPassagem.taxaEntregueMbps', entregueAtualMbps);
  const solicitadaAtualBps = primeira.taxaSolicitadaBps;
  exigirPositivo('primeiraPassagem.taxaSolicitadaBps', solicitadaAtualBps);
  const passagensFeitas = entrada.passagensFeitas ?? 1;
  if (!Number.isInteger(passagensFeitas) || passagensFeitas < 1) {
    throw new RangeError('passagensFeitas deve ser inteiro maior ou igual a 1');
  }
  const maximoPassagens = parametro(
    'maximoPassagens', entrada.maximoPassagens, 2);
  const nivelConfianca = parametro(
    'nivelConfianca', entrada.nivelConfianca, 0.95);
  const limiarSaturacao = parametro(
    'expoenteSaturacao', entrada.expoenteSaturacao, 0.15);
  const prioridade = entrada.prioridade || 'teto';
  if (!['teto', 'piso', 'centro'].includes(prioridade)) {
    throw new RangeError(`prioridade desconhecida: ${prioridade}`);
  }
  const qualidadeOk = qualidadeAprovada(
    entrada.qualidade || primeira.qualidade);
  const taxaNaFaixa = entregueAtualMbps >= faixa.pisoMbps &&
    entregueAtualMbps <= faixa.tetoMbps;
  const base = {
    faixa, limitesSolicitacaoBps: limites,
    primeiraPassagem: {
      taxaEntregueMbps: entregueAtualMbps,
      taxaSolicitadaBps: solicitadaAtualBps,
      taxaNaFaixa,
      qualidadeAprovada: qualidadeOk,
    },
    passagensFeitas, maximoPassagens, prioridade, nivelConfianca,
  };
  if (taxaNaFaixa && qualidadeOk !== false) {
    return { ...base, acao: 'manter',
      desfecho: 'manter-primeira-passagem', repetir: false,
      motivos: ['taxa-na-faixa', ...(qualidadeOk
        ? ['qualidade-aprovada'] : ['qualidade-sem-reprovacao-declarada'])],
      taxaSolicitadaNovaBps: null, previsao: null };
  }
  if (passagensFeitas >= maximoPassagens) {
    return { ...base, acao: 'nao-repetir', desfecho: 'limite-passagens',
      repetir: false, motivos: ['maximo-de-passagens-atingido'],
      taxaSolicitadaNovaBps: null, previsao: null };
  }
  if (!entrada.curva) {
    throw new TypeError('decisão de segunda passagem precisa da curva');
  }
  const validade = entrada.validadeCurva ||
    (entrada.ambienteAtual
      ? avaliarValidadeCurva(entrada.curva, entrada.ambienteAtual, entrada)
      : null);
  if (validade && validade.valida === false) {
    return { ...base, acao: 'recalibrar', desfecho: 'curva-invalidada',
      repetir: false,
      motivos: validade.motivos || ['curva-invalidada'],
      camposDivergentes: validade.camposDivergentes || [],
      taxaSolicitadaNovaBps: null, previsao: null };
  }
  const curva = normalizarCurva(entrada.curva);
  const expoente = curva.expoente;
  const qualidadeReprovada = qualidadeOk === false;
  const somenteQualidade = taxaNaFaixa && qualidadeReprovada;
  const taxaMinimaQualidadeMbps = positivo(
    entrada.taxaMinimaQualidadeMbps)
    ? entrada.taxaMinimaQualidadeMbps : null;

  const fatorPrevisaoEm = (solicitadaBps) => {
    const previsao = preverTaxaEntregueCurva(entrada.curva, solicitadaBps, {
      nivelConfianca,
      tipoIntervalo: 'previsao-agregado',
      janelasAgregado: entrada.janelasAgregado,
    });
    return previsao.intervalo
      ? { fator: previsao.intervalo.fator,
          sigmaLog: previsao.intervalo.sigmaLog }
      : { fator: 1, sigmaLog: 0 };
  };
  const entreguePrevistaEm = (solicitadaBps) => expoente > 0
    ? entregueAtualMbps *
      Math.pow(solicitadaBps / solicitadaAtualBps, expoente)
    : entregueAtualMbps;
  const solicitacaoParaEntrega = (alvoEntregaMbps) => expoente > 0
    ? solicitadaAtualBps *
      Math.pow(alvoEntregaMbps / entregueAtualMbps, 1 / expoente)
    : null;

  // Alvo pontual da segunda passagem: o alvo declarado encaixado
  // no trecho em que o intervalo inteiro cabe na faixa. Intervalo
  // largo demais para a faixa segue a prioridade declarada.
  let { fator, sigmaLog } = fatorPrevisaoEm(solicitadaAtualBps);
  let alvoPontualMbps = faixa.alvoMbps;
  let solicitadaNovaBps = null;
  for (let iteracao = 0; iteracao < 3; iteracao++) {
    const minimoSeguro = faixa.pisoMbps * fator;
    const maximoSeguro = faixa.tetoMbps / fator;
    let desejado = faixa.alvoMbps;
    if (taxaMinimaQualidadeMbps) {
      desejado = Math.max(desejado, taxaMinimaQualidadeMbps);
    }
    if (somenteQualidade) {
      desejado = Math.max(desejado,
        Math.min(maximoSeguro, faixa.tetoMbps));
    }
    if (minimoSeguro <= maximoSeguro) {
      alvoPontualMbps = limitar(desejado, minimoSeguro, maximoSeguro);
    } else if (prioridade === 'teto') {
      alvoPontualMbps = maximoSeguro;
    } else if (prioridade === 'piso') {
      alvoPontualMbps = minimoSeguro;
    } else {
      alvoPontualMbps = Math.sqrt(minimoSeguro * maximoSeguro);
    }
    if (somenteQualidade && !taxaMinimaQualidadeMbps) {
      alvoPontualMbps = Math.max(alvoPontualMbps,
        Math.min(maximoSeguro, entregueAtualMbps * 1.05));
    }
    // Intervalo largo demais para caber na faixa: a prioridade
    // escolhe o lado protegido e o alvo pontual fica dentro da
    // faixa, com o risco nomeado no desfecho.
    alvoPontualMbps = limitar(alvoPontualMbps,
      Math.max(faixa.pisoMbps, Math.min(faixa.tetoMbps,
        taxaMinimaQualidadeMbps || 0)),
      faixa.tetoMbps);
    const necessaria = solicitacaoParaEntrega(alvoPontualMbps);
    solicitadaNovaBps = necessaria == null ? null
      : limitar(necessaria, limites.minima, limites.maxima);
    if (solicitadaNovaBps == null) break;
    const novoFator = fatorPrevisaoEm(solicitadaNovaBps);
    if (Math.abs(Math.log(novoFator.fator / fator)) < 1e-9) {
      fator = novoFator.fator; sigmaLog = novoFator.sigmaLog;
      break;
    }
    fator = novoFator.fator; sigmaLog = novoFator.sigmaLog;
  }

  const motivos = [];
  if (entregueAtualMbps < faixa.pisoMbps) motivos.push('abaixo-do-piso');
  if (entregueAtualMbps > faixa.tetoMbps) motivos.push('acima-do-teto');
  if (qualidadeReprovada) motivos.push('qualidade-reprovada');

  const previsaoEm = (solicitadaBps) => {
    const pontual = entreguePrevistaEm(solicitadaBps);
    const fatorLocal = fatorPrevisaoEm(solicitadaBps);
    return {
      taxaSolicitadaBps: Math.round(solicitadaBps),
      taxaEntregueMbps: pontual,
      limiteInferiorMbps: pontual / fatorLocal.fator,
      limiteSuperiorMbps: pontual * fatorLocal.fator,
      fatorIntervalo: fatorLocal.fator,
      sigmaLog: fatorLocal.sigmaLog,
      nivelConfianca,
    };
  };
  const previsaoMaxima = previsaoEm(limites.maxima);
  const previsaoMinima = previsaoEm(limites.minima);
  const saturacao = {
    expoente,
    limiarExpoente: limiarSaturacao,
    saturada: expoente <= limiarSaturacao,
    ganhoAteSolicitacaoMaximaFracao:
      previsaoMaxima.taxaEntregueMbps / entregueAtualMbps - 1,
    reducaoAteSolicitacaoMinimaFracao:
      1 - previsaoMinima.taxaEntregueMbps / entregueAtualMbps,
  };
  const calculos = {
    expoente,
    alvoPontualMbps,
    fatorIntervaloPrevisao: fator,
    sigmaLogPrevisao: sigmaLog,
    taxaSolicitadaNecessariaBps: (() => {
      const necessaria = solicitacaoParaEntrega(alvoPontualMbps);
      return necessaria != null && Number.isFinite(necessaria)
        ? Math.round(necessaria) : null;
    })(),
    previsaoNaSolicitacaoMinima: previsaoMinima,
    previsaoNaSolicitacaoMaxima: previsaoMaxima,
  };

  const impossivel = (desfecho, motivo) => ({
    ...base, acao: 'nao-repetir', desfecho, repetir: false,
    motivos: [...motivos, motivo],
    taxaSolicitadaNovaBps: null,
    previsao: solicitadaNovaBps == null
      ? null : previsaoEm(solicitadaNovaBps),
    saturacao, calculos,
  });

  if (taxaMinimaQualidadeMbps &&
      taxaMinimaQualidadeMbps > faixa.tetoMbps) {
    return impossivel('impossivel-qualidade',
      'taxa-minima-da-qualidade-acima-do-teto');
  }
  if (entregueAtualMbps < faixa.pisoMbps ||
      (somenteQualidade && taxaMinimaQualidadeMbps &&
        entregueAtualMbps < taxaMinimaQualidadeMbps)) {
    const pisoEfetivo = Math.max(faixa.pisoMbps,
      taxaMinimaQualidadeMbps || 0);
    if (previsaoMaxima.taxaEntregueMbps < pisoEfetivo) {
      return saturacao.saturada
        ? impossivel('saturacao',
            'curva-plana-sem-alcancar-o-piso-na-solicitacao-maxima')
        : impossivel('impossivel-piso',
            'solicitacao-maxima-sem-alcancar-o-piso');
    }
  }
  if (entregueAtualMbps > faixa.tetoMbps &&
      previsaoMinima.taxaEntregueMbps > faixa.tetoMbps) {
    return saturacao.saturada
      ? impossivel('saturacao',
          'curva-plana-sem-descer-ao-teto-na-solicitacao-minima')
      : impossivel('impossivel-teto',
          'solicitacao-minima-sem-descer-ao-teto');
  }
  if (somenteQualidade && !taxaMinimaQualidadeMbps) {
    const ganhoSolicitacao = solicitadaNovaBps == null ? 0
      : solicitadaNovaBps / solicitadaAtualBps - 1;
    const ganhoEntrega = solicitadaNovaBps == null ? 0
      : entreguePrevistaEm(solicitadaNovaBps) / entregueAtualMbps - 1;
    if (ganhoSolicitacao < 0.02 || ganhoEntrega < 0.01) {
      return { ...base, acao: 'nao-repetir',
        desfecho: 'qualidade-sem-margem-taxa', repetir: false,
        motivos: [...motivos, 'sem-margem-de-taxa-ate-o-teto-seguro'],
        taxaSolicitadaNovaBps: null,
        previsao: solicitadaNovaBps == null
          ? null : previsaoEm(solicitadaNovaBps),
        saturacao, calculos };
    }
  }
  if (solicitadaNovaBps == null) {
    return impossivel('saturacao', 'expoente-nao-positivo');
  }

  const previsao = previsaoEm(solicitadaNovaBps);
  const probabilidadeDentroFaixa = previsao.sigmaLog > 0
    ? cdfNormal((Math.log(faixa.tetoMbps) -
        Math.log(previsao.taxaEntregueMbps)) / previsao.sigmaLog) -
      cdfNormal((Math.log(faixa.pisoMbps) -
        Math.log(previsao.taxaEntregueMbps)) / previsao.sigmaLog)
    : (previsao.taxaEntregueMbps >= faixa.pisoMbps &&
        previsao.taxaEntregueMbps <= faixa.tetoMbps ? 1 : 0);
  previsao.probabilidadeDentroFaixa = limitar(
    probabilidadeDentroFaixa, 0, 1);

  // Espaço: o arquivo da segunda passagem nasce ao lado do
  // primeiro, que fica guardado até a conferência da nova peça;
  // apagar o primeiro antes entra somente declarado.
  const espacoEntrada = entrada.espaco || {};
  let espaco = null;
  if (numero(espacoEntrada.bytesLivres)) {
    const margemFracao = parametro('margemEspacoFracao',
      espacoEntrada.margemFracao, 0.05);
    const bytesAudioContenedor = naoNegativo(
      espacoEntrada.bytesAudioContenedor)
      ? espacoEntrada.bytesAudioContenedor : 0;
    const bytesVideoEstimados = Math.ceil(
      previsao.limiteSuperiorMbps * 1000000 / 8 * duracaoSegundos);
    const bytesNecessarios = Math.ceil(
      (bytesVideoEstimados + bytesAudioContenedor) * (1 + margemFracao));
    const bytesPrimeira = positivo(primeira.bytesArquivo)
      ? primeira.bytesArquivo
      : positivo(primeira.bytesVideo) ? primeira.bytesVideo : 0;
    const manterPrimeira = espacoEntrada.manterPrimeiraAteConcluir !== false;
    const bytesDisponiveis = espacoEntrada.bytesLivres +
      (manterPrimeira ? 0 : bytesPrimeira);
    espaco = {
      bytesLivres: espacoEntrada.bytesLivres,
      bytesDisponiveis,
      bytesVideoEstimados,
      bytesAudioContenedor,
      margemFracao,
      bytesNecessarios,
      manterPrimeiraAteConcluir: manterPrimeira,
      suficiente: bytesDisponiveis >= bytesNecessarios,
      faltaBytes: Math.max(0, bytesNecessarios - bytesDisponiveis),
    };
    if (!espaco.suficiente) {
      return { ...base, acao: 'nao-repetir', desfecho: 'sem-espaco',
        repetir: false, motivos: [...motivos, 'espaco-insuficiente'],
        taxaSolicitadaNovaBps: Math.round(solicitadaNovaBps),
        previsao, saturacao, calculos, espaco };
    }
  }

  const intervaloDentro = previsao.limiteInferiorMbps >= faixa.pisoMbps &&
    previsao.limiteSuperiorMbps <= faixa.tetoMbps;
  const pontualDentro = previsao.taxaEntregueMbps >= faixa.pisoMbps &&
    previsao.taxaEntregueMbps <= faixa.tetoMbps;
  if (!pontualDentro) {
    // A solicitação limitada deixou a previsão pontual fora da
    // faixa sem cair nas impossibilidades acima: o desfecho nomeia
    // o lado que o limite prendeu.
    const desfecho = previsao.taxaEntregueMbps < faixa.pisoMbps
      ? (saturacao.saturada ? 'saturacao' : 'impossivel-piso')
      : (saturacao.saturada ? 'saturacao' : 'impossivel-teto');
    return impossivel(desfecho, 'previsao-pontual-fora-da-faixa-no-limite');
  }
  return {
    ...base,
    acao: 'repetir',
    desfecho: intervaloDentro
      ? 'segunda-passagem' : 'segunda-passagem-com-risco',
    repetir: true,
    motivos: [...motivos, intervaloDentro
      ? 'intervalo-de-previsao-dentro-da-faixa'
      : 'previsao-pontual-dentro-da-faixa-com-intervalo-cruzando-limite'],
    taxaSolicitadaNovaBps: Math.round(solicitadaNovaBps),
    previsao,
    saturacao,
    calculos,
    espaco,
  };
}


// Adaptador relatório -> decisão: traduz o relatório real da
// primeira passagem (taxa entregue medida, solicitação média
// ponderada reconstruída dos ajustes, calibragem com estatística)
// para a entrada da decisão matemática. Erro de integração vira
// desfecho nomeado, nunca silêncio: quem chama registra e mostra.
export function decidirSegundaPassagemDoRelatorio(relatorio, opcoes = {}) {
  try {
    const rel = relatorio || {};
    const taxaVideo = rel.renderizacao?.taxaVideo || {};
    const calibracao = taxaVideo.calibracao &&
      !taxaVideo.calibracao.falha ? taxaVideo.calibracao : null;
    const faixaMbps = opcoes.faixaMbps ||
      rel.preset?.faixaTaxaVideoMbps || taxaVideo.faixaVigenteMbps;
    const alvoMbps = opcoes.alvoMbps ?? rel.preset?.taxaVideoAlvoMbps ??
      taxaVideo.alvoMbps;
    const totalQuadros = rel.renderizacao?.quadros;
    // Solicitação média ponderada: inicial até o primeiro ajuste,
    // cada ajuste até o seguinte, o último até o fecho da peça.
    let solicitadaMediaBps = taxaVideo.taxaSolicitadaMediaBps;
    if (!positivo(solicitadaMediaBps) &&
        positivo(taxaVideo.taxaSolicitadaBps) &&
        positivo(totalQuadros)) {
      let soma = 0; let anteriorQuadro = 0;
      let vigente = taxaVideo.taxaSolicitadaBps;
      for (const ajuste of taxaVideo.ajustes || []) {
        const quadro = Math.min(totalQuadros,
          Math.max(anteriorQuadro, ajuste.quadro || 0));
        soma += vigente * (quadro - anteriorQuadro);
        anteriorQuadro = quadro;
        if (positivo(ajuste.taxaSolicitadaBps)) {
          vigente = ajuste.taxaSolicitadaBps;
        }
      }
      soma += vigente * (totalQuadros - anteriorQuadro);
      solicitadaMediaBps = soma / totalQuadros;
    }
    if (!positivo(solicitadaMediaBps)) {
      solicitadaMediaBps = taxaVideo.taxaSolicitadaBps ||
        rel.renderizacao?.configuracaoVideo?.taxaSolicitadaBps;
    }
    const entregueMbps = rel.especificacoes?.video?.taxaMbps;
    let curva = calibracao?.estatistica || calibracao;
    const motivosExtra = [];
    if (!curva && positivo(entregueMbps) &&
        positivo(solicitadaMediaBps)) {
      // Sem calibragem guardada, a curva nasce ancorada no ponto
      // real da primeira passagem com o expoente padrão declarado.
      const expoente = 0.55;
      curva = { expoente,
        coeficienteMbps: entregueMbps /
          Math.pow(solicitadaMediaBps / 1000000, expoente) };
      motivosExtra.push('curva-ancorada-na-primeira-passagem');
    }
    const decisao = decidirSegundaPassagemTaxaQualidade({
      faixa: { pisoMbps: faixaMbps?.[0], tetoMbps: faixaMbps?.[1],
        alvoMbps },
      limitesSolicitacaoBps: opcoes.limitesSolicitacaoBps,
      duracaoSegundos: rel.especificacoes?.duracaoSegundos,
      totalQuadros,
      curva,
      espaco: opcoes.espaco,
      primeiraPassagem: {
        taxaEntregueMbps: entregueMbps,
        taxaSolicitadaBps: solicitadaMediaBps,
        bytesArquivo: opcoes.bytesArquivo ?? rel.arquivo?.bytes,
      },
    });
    return { ...decisao,
      motivos: [...(decisao.motivos || []), ...motivosExtra],
      taxaSolicitadaMediaPrimeiraBps: Math.round(solicitadaMediaBps) };
  } catch (erro) {
    return { acao: 'nao-repetir', desfecho: 'falha-integracao',
      repetir: false,
      motivos: ['falha-ao-decidir-segunda-passagem'],
      taxaSolicitadaNovaBps: null, previsao: null,
      erro: { nome: erro?.name || 'Error',
        mensagem: String(erro?.message || erro) } };
  }
}

// ------------------------------------------------------------------
// Qualidade visual sobre quadros RGBA alinhados
// ------------------------------------------------------------------

export function validarParametrosQualidadeVisual(opcoes = {}) {
  const passoAmostragem = parametro('passoAmostragemQualidade',
    opcoes.passoAmostragem, 1);
  const tamanhoBlocoSsim = parametro('tamanhoBlocoSsim',
    opcoes.tamanhoBlocoSsim, 8);
  const maximoPixels = parametro('maximoPixelsQuadro',
    opcoes.maximoPixels, 33554432);
  const limitePsnrDb = parametro('limitePsnrDb', opcoes.limitePsnrDb, 60);
  const canais = opcoes.canais || ['r', 'g', 'b'];
  if (!Array.isArray(canais) || !canais.length ||
      canais.some((canal) => !['r', 'g', 'b', 'a'].includes(canal)) ||
      new Set(canais).size !== canais.length) {
    throw new RangeError(
      'canais da qualidade visual devem ser subconjunto sem repetição de r, g, b, a');
  }
  return {
    passoAmostragem, tamanhoBlocoSsim, maximoPixels, limitePsnrDb,
    canais: [...canais],
    incluirAlfa: canais.includes('a'),
    premultiplicarAlfa: opcoes.premultiplicarAlfa === true,
    exigirAlfaOpaco: opcoes.exigirAlfaOpaco === true,
  };
}

function normalizarQuadroRgba(quadro, opcoes, nome) {
  const dados = quadro && (quadro.dados || quadro.data || quadro);
  const largura = quadro && (quadro.largura ?? quadro.width ?? opcoes.largura);
  const altura = quadro && (quadro.altura ?? quadro.height ?? opcoes.altura);
  if (!dados || typeof dados.length !== 'number') {
    throw new TypeError(`${nome} precisa dos dados RGBA`);
  }
  if (!Number.isInteger(largura) || largura <= 0 ||
      !Number.isInteger(altura) || altura <= 0) {
    throw new RangeError(`${nome} precisa de largura e altura inteiras positivas`);
  }
  const passoBytes = quadro.passoBytes ?? quadro.stride ?? largura * 4;
  if (!Number.isInteger(passoBytes) || passoBytes < largura * 4) {
    throw new RangeError(`${nome} com passoBytes menor que a linha RGBA`);
  }
  const minimo = passoBytes * (altura - 1) + largura * 4;
  if (dados.length < minimo) {
    throw new RangeError(
      `${nome} com ${dados.length} bytes para ${largura} × ${altura} RGBA`);
  }
  return { dados, largura, altura, passoBytes };
}

// PSNR e SSIM simplificado entre dois quadros RGBA alinhados, nas
// mesmas dimensões e na mesma posição: PSNR do erro quadrático
// médio dos canais declarados e SSIM por blocos com média,
// variância e covariância populacionais de cada bloco, constantes
// clássicas K1=0,01 e K2=0,03 sobre 255. O alfa entra somente
// declarado nos canais; a composição final opaca é conferida pelo
// alfa medido e, quando exigido, pela recusa de alfa não opaco.
export function metricasQualidadeQuadroRgba(referencia, candidato,
    opcoes = {}) {
  const parametros = validarParametrosQualidadeVisual(opcoes);
  const ref = normalizarQuadroRgba(referencia, opcoes, 'quadro de referência');
  const cand = normalizarQuadroRgba(candidato, opcoes, 'quadro candidato');
  if (ref.largura !== cand.largura || ref.altura !== cand.altura) {
    throw new RangeError(
      `quadros desalinhados: referência ${ref.largura} × ${ref.altura}, ` +
      `candidato ${cand.largura} × ${cand.altura}`);
  }
  const { largura, altura } = ref;
  if (largura * altura > parametros.maximoPixels) {
    throw new RangeError(
      `parâmetro fora dos limites: pixels do quadro=${largura * altura}; ` +
      `vigente até ${parametros.maximoPixels}`);
  }
  const indicesCanal = { r: 0, g: 1, b: 2, a: 3 };
  const canais = parametros.canais.map((nome) => ({
    nome, indice: indicesCanal[nome], somaQuadrados: 0, somaAbsoluta: 0,
    erroMaximo: 0, somaRef: 0, somaCand: 0, somaRef2: 0, somaCand2: 0,
    somaRefCand: 0,
  }));
  const bloco = parametros.tamanhoBlocoSsim;
  const blocosX = Math.ceil(largura / bloco);
  const blocosY = Math.ceil(altura / bloco);
  const totalBlocos = blocosX * blocosY;
  // Seis somas por bloco e canal: n, x, y, x², y², xy.
  const somasBloco = new Float64Array(totalBlocos * canais.length * 6);
  let pixelsAmostrados = 0;
  let alfaMinimoRef = 255;
  let alfaMinimoCand = 255;
  let pixelsAlfaNaoOpaco = 0;
  const passo = parametros.passoAmostragem;
  for (let y = 0; y < altura; y += passo) {
    const linhaRef = y * ref.passoBytes;
    const linhaCand = y * cand.passoBytes;
    const blocoY = Math.floor(y / bloco);
    for (let x = 0; x < largura; x += passo) {
      const posRef = linhaRef + x * 4;
      const posCand = linhaCand + x * 4;
      const alfaRef = ref.dados[posRef + 3];
      const alfaCand = cand.dados[posCand + 3];
      if (alfaRef < alfaMinimoRef) alfaMinimoRef = alfaRef;
      if (alfaCand < alfaMinimoCand) alfaMinimoCand = alfaCand;
      if (alfaRef !== 255 || alfaCand !== 255) pixelsAlfaNaoOpaco++;
      const blocoIndice = blocoY * blocosX + Math.floor(x / bloco);
      canais.forEach((canal, indiceCanal) => {
        let valorRef = ref.dados[posRef + canal.indice];
        let valorCand = cand.dados[posCand + canal.indice];
        if (parametros.premultiplicarAlfa && canal.nome !== 'a') {
          valorRef = valorRef * alfaRef / 255;
          valorCand = valorCand * alfaCand / 255;
        }
        const diferenca = valorRef - valorCand;
        canal.somaQuadrados += diferenca * diferenca;
        canal.somaAbsoluta += Math.abs(diferenca);
        if (Math.abs(diferenca) > canal.erroMaximo) {
          canal.erroMaximo = Math.abs(diferenca);
        }
        canal.somaRef += valorRef;
        canal.somaCand += valorCand;
        canal.somaRef2 += valorRef * valorRef;
        canal.somaCand2 += valorCand * valorCand;
        canal.somaRefCand += valorRef * valorCand;
        const base = (blocoIndice * canais.length + indiceCanal) * 6;
        somasBloco[base] += 1;
        somasBloco[base + 1] += valorRef;
        somasBloco[base + 2] += valorCand;
        somasBloco[base + 3] += valorRef * valorRef;
        somasBloco[base + 4] += valorCand * valorCand;
        somasBloco[base + 5] += valorRef * valorCand;
      });
      pixelsAmostrados++;
    }
  }
  if (parametros.exigirAlfaOpaco && pixelsAlfaNaoOpaco > 0) {
    throw new RangeError(
      `alfa não opaco em ${pixelsAlfaNaoOpaco} pixels amostrados da ` +
      'composição declarada opaca');
  }
  const c1 = (0.01 * 255) ** 2;
  const c2 = (0.03 * 255) ** 2;
  const ssimDeSomas = (n, somaX, somaY, somaX2, somaY2, somaXY) => {
    const mediaX = somaX / n;
    const mediaY = somaY / n;
    const varianciaX = Math.max(0, somaX2 / n - mediaX * mediaX);
    const varianciaY = Math.max(0, somaY2 / n - mediaY * mediaY);
    const covariancia = somaXY / n - mediaX * mediaY;
    const numerador = (2 * mediaX * mediaY + c1) * (2 * covariancia + c2);
    const denominador = (mediaX * mediaX + mediaY * mediaY + c1) *
      (varianciaX + varianciaY + c2);
    return limitar(numerador / denominador, -1, 1);
  };
  const porCanal = {};
  let somaQuadradosTotal = 0;
  let somaAbsolutaTotal = 0;
  let erroMaximo = 0;
  canais.forEach((canal, indiceCanal) => {
    const mse = canal.somaQuadrados / pixelsAmostrados;
    let somaSsimBlocos = 0;
    let pesoBlocos = 0;
    for (let b = 0; b < totalBlocos; b++) {
      const base = (b * canais.length + indiceCanal) * 6;
      const n = somasBloco[base];
      if (!n) continue;
      somaSsimBlocos += n * ssimDeSomas(n, somasBloco[base + 1],
        somasBloco[base + 2], somasBloco[base + 3], somasBloco[base + 4],
        somasBloco[base + 5]);
      pesoBlocos += n;
    }
    porCanal[canal.nome] = {
      mse,
      rmse: Math.sqrt(mse),
      mae: canal.somaAbsoluta / pixelsAmostrados,
      erroMaximo: canal.erroMaximo,
      psnrDb: mse === 0 ? Infinity
        : 10 * Math.log10(255 * 255 / mse),
      ssim: pesoBlocos ? somaSsimBlocos / pesoBlocos : 1,
      ssimGlobal: ssimDeSomas(pixelsAmostrados, canal.somaRef,
        canal.somaCand, canal.somaRef2, canal.somaCand2,
        canal.somaRefCand),
    };
    somaQuadradosTotal += canal.somaQuadrados;
    somaAbsolutaTotal += canal.somaAbsoluta;
    erroMaximo = Math.max(erroMaximo, canal.erroMaximo);
  });
  const amostrasCanal = pixelsAmostrados * canais.length;
  const mse = somaQuadradosTotal / amostrasCanal;
  const ssim = canais.reduce((soma, canal) =>
    soma + porCanal[canal.nome].ssim, 0) / canais.length;
  return {
    largura, altura, pixelsAmostrados,
    canais: parametros.canais,
    mse,
    rmse: Math.sqrt(mse),
    mae: somaAbsolutaTotal / amostrasCanal,
    erroMaximo,
    psnrDb: mse === 0 ? Infinity : 10 * Math.log10(255 * 255 / mse),
    ssim,
    identico: mse === 0,
    porCanal,
    alfa: {
      minimoReferencia: alfaMinimoRef,
      minimoCandidato: alfaMinimoCand,
      pixelsNaoOpacosAmostrados: pixelsAlfaNaoOpaco,
    },
    metodo: {
      psnr: 'erro quadrático médio dos canais declarados',
      ssim: `blocos de ${bloco} × ${bloco}, média ponderada por amostras`,
      passoAmostragem: passo,
      premultiplicarAlfa: parametros.premultiplicarAlfa,
    },
  };
}

function quantilPonderado(itens, fracao) {
  if (!itens.length) return null;
  const ordenados = [...itens].sort((a, b) => a.valor - b.valor);
  const total = ordenados.reduce((soma, item) => soma + item.peso, 0);
  let acumulado = 0;
  for (const item of ordenados) {
    acumulado += item.peso;
    if (acumulado >= fracao * total) return item.valor;
  }
  return ordenados[ordenados.length - 1].valor;
}

function agregarGrupoQualidade(metricas, limitePsnrDb) {
  const pesoDe = (metrica) => {
    const peso = metrica.peso ?? metrica.quadrosRepresentados ?? 1;
    const pixels = metrica.pixelsAmostrados ?? 1;
    if (!positivo(peso) || !positivo(pixels)) {
      throw new RangeError('métrica de qualidade com peso ou pixels inválidos');
    }
    return peso * pixels;
  };
  const pesoTotal = metricas.reduce((soma, m) => soma + pesoDe(m), 0);
  const mse = metricas.reduce((soma, m) => soma + m.mse * pesoDe(m), 0) /
    pesoTotal;
  const ssim = metricas.reduce((soma, m) => soma + m.ssim * pesoDe(m), 0) /
    pesoTotal;
  const mae = metricas.reduce((soma, m) => soma + (m.mae || 0) * pesoDe(m), 0) /
    pesoTotal;
  const psnrs = metricas.map((m) => ({
    valor: Math.min(m.psnrDb, limitePsnrDb), peso: pesoDe(m) }));
  const ssims = metricas.map((m) => ({ valor: m.ssim, peso: pesoDe(m) }));
  return {
    quadros: metricas.length,
    pesoTotal,
    mse, rmse: Math.sqrt(mse), mae,
    psnrDb: mse === 0 ? Infinity : 10 * Math.log10(255 * 255 / mse),
    ssim,
    psnrPercentil5Db: quantilPonderado(psnrs, 0.05),
    psnrPercentil10Db: quantilPonderado(psnrs, 0.10),
    ssimPercentil5: quantilPonderado(ssims, 0.05),
    ssimPercentil10: quantilPonderado(ssims, 0.10),
    psnrMinimoQuadroDb: Math.min(...metricas.map((m) => m.psnrDb)),
    ssimMinimoQuadro: Math.min(...metricas.map((m) => m.ssim)),
    limitePsnrDbPercentis: limitePsnrDb,
  };
}

// Agrega métricas por cena e da peça inteira: o PSNR da peça nasce
// do erro quadrático médio reunido, ponderado por pixels e pelo
// trecho que cada quadro representa, e os percentis nomeiam a
// cauda fraca que a média esconde.
export function agregarMetricasQualidadeVisual(metricas, opcoes = {}) {
  if (!Array.isArray(metricas) || !metricas.length) {
    throw new TypeError('métricas de qualidade devem ser uma lista preenchida');
  }
  const limitePsnrDb = parametro('limitePsnrDb', opcoes.limitePsnrDb, 60);
  for (const metrica of metricas) {
    if (!metrica || !naoNegativo(metrica.mse) || !numero(metrica.ssim)) {
      throw new TypeError('métrica de qualidade precisa de mse e ssim');
    }
  }
  const peca = agregarGrupoQualidade(metricas, limitePsnrDb);
  const porCena = new Map();
  for (const metrica of metricas) {
    const cenaId = metrica.cenaId ?? '(sem-cena)';
    if (!porCena.has(cenaId)) porCena.set(cenaId, []);
    porCena.get(cenaId).push(metrica);
  }
  const cenas = [...porCena.entries()].map(([cenaId, lista]) => ({
    cenaId, ...agregarGrupoQualidade(lista, limitePsnrDb) }));
  const piorCena = [...cenas].sort((a, b) =>
    a.ssim - b.ssim || a.psnrDb - b.psnrDb)[0] || null;
  return { peca, cenas, piorCena };
}

// Mede pares referência × candidato já alinhados quadro a quadro e
// devolve as métricas de cada quadro com a agregação por cena e da
// peça.
export function avaliarQualidadeVisualPares(pares, opcoes = {}) {
  if (!Array.isArray(pares) || !pares.length) {
    throw new TypeError('pares de quadros devem ser uma lista preenchida');
  }
  const quadros = pares.map((par, indice) => {
    if (!par || !par.referencia || !par.candidato) {
      throw new TypeError(`par ${indice} precisa de referência e candidato`);
    }
    return {
      id: par.id ?? indice,
      cenaId: par.cenaId ?? null,
      quadro: numeroOuNulo(par.quadro),
      peso: par.peso ?? par.quadrosRepresentados ?? 1,
      ...metricasQualidadeQuadroRgba(par.referencia, par.candidato, opcoes),
    };
  });
  return { quadros, ...agregarMetricasQualidadeVisual(quadros, opcoes) };
}

function diferencaPsnr(candidato, referencia) {
  if (candidato === Infinity && referencia === Infinity) return 0;
  return candidato - referencia;
}

// Limites absolutos da peça, das cenas e dos quadros, e limites
// relativos contra uma medição de referência declarada: cada
// conferência nomeia medido, limite, margem e aprovação. Sem
// limite declarado, o resultado volta sem aprovação, nomeado.
export function avaliarLimitesQualidadeVisual(agregado, limites = {},
    referenciaRelativa = null) {
  if (!agregado || !agregado.peca) {
    throw new TypeError('agregado de qualidade precisa da peça medida');
  }
  const verificacoes = [];
  const conferirMinimo = (nome, medido, limite) => {
    if (limite == null) return;
    exigirNumero(`limite ${nome}`, limite);
    verificacoes.push({ nome, tipo: 'absoluta', medido, limite,
      margem: medido - limite, aprovada: medido >= limite });
  };
  const conferirMaximo = (nome, medido, limite) => {
    if (limite == null) return;
    exigirNumero(`limite ${nome}`, limite);
    verificacoes.push({ nome, tipo: 'absoluta', medido, limite,
      margem: limite - medido, aprovada: medido <= limite });
  };
  const peca = agregado.peca;
  conferirMinimo('psnr-peca-db', peca.psnrDb, limites.psnrMinimoDb);
  conferirMinimo('ssim-peca', peca.ssim, limites.ssimMinimo);
  conferirMaximo('mae-peca', peca.mae, limites.maeMaximo);
  conferirMaximo('mse-peca', peca.mse, limites.mseMaximo);
  conferirMinimo('psnr-quadro-minimo-db', peca.psnrMinimoQuadroDb,
    limites.psnrMinimoQuadroDb);
  conferirMinimo('ssim-quadro-minimo', peca.ssimMinimoQuadro,
    limites.ssimMinimoQuadro);
  conferirMinimo('ssim-percentil5', peca.ssimPercentil5,
    limites.ssimPercentil5Minimo);
  const cenas = agregado.cenas || [];
  if (limites.psnrMinimoCenaDb != null && cenas.length) {
    conferirMinimo('psnr-cena-minimo-db',
      Math.min(...cenas.map((cena) => cena.psnrDb)),
      limites.psnrMinimoCenaDb);
  }
  if (limites.ssimMinimoCena != null && cenas.length) {
    conferirMinimo('ssim-cena-minimo',
      Math.min(...cenas.map((cena) => cena.ssim)),
      limites.ssimMinimoCena);
  }
  const absolutas = verificacoes.filter((v) => v.tipo === 'absoluta');
  let relativa = null;
  if (referenciaRelativa && referenciaRelativa.peca) {
    const ref = referenciaRelativa.peca;
    const deltaPsnrDb = diferencaPsnr(peca.psnrDb, ref.psnrDb);
    const deltaSsim = peca.ssim - ref.ssim;
    const razaoMse = ref.mse === 0
      ? (peca.mse === 0 ? 1 : Infinity) : peca.mse / ref.mse;
    const verificacoesRelativas = [];
    const conferirRelativaMinimo = (nome, medido, limite) => {
      if (limite == null) return;
      exigirNumero(`limite ${nome}`, limite);
      verificacoesRelativas.push({ nome, tipo: 'relativa', medido, limite,
        margem: medido - limite, aprovada: medido >= limite });
    };
    const conferirRelativaMaximo = (nome, medido, limite) => {
      if (limite == null) return;
      exigirNumero(`limite ${nome}`, limite);
      verificacoesRelativas.push({ nome, tipo: 'relativa', medido, limite,
        margem: limite - medido, aprovada: medido <= limite });
    };
    if (limites.perdaMaximaPsnrDb != null) {
      conferirRelativaMinimo('delta-psnr-db', deltaPsnrDb,
        -Math.abs(limites.perdaMaximaPsnrDb));
    }
    if (limites.perdaMaximaSsim != null) {
      conferirRelativaMinimo('delta-ssim', deltaSsim,
        -Math.abs(limites.perdaMaximaSsim));
    }
    conferirRelativaMaximo('razao-mse', razaoMse, limites.razaoMseMaxima);
    const cenasRef = new Map((referenciaRelativa.cenas || [])
      .map((cena) => [cena.cenaId, cena]));
    const deltasCenaSsim = cenas.filter((cena) => cenasRef.has(cena.cenaId))
      .map((cena) => cena.ssim - cenasRef.get(cena.cenaId).ssim);
    if (limites.perdaMaximaSsimCena != null && deltasCenaSsim.length) {
      conferirRelativaMinimo('delta-ssim-cena-minimo',
        Math.min(...deltasCenaSsim),
        -Math.abs(limites.perdaMaximaSsimCena));
    }
    verificacoes.push(...verificacoesRelativas);
    relativa = {
      deltaPsnrDb, deltaSsim, razaoMse,
      verificacoes: verificacoesRelativas,
      aprovada: verificacoesRelativas.length
        ? verificacoesRelativas.every((v) => v.aprovada) : null,
    };
  }
  const absoluta = {
    verificacoes: absolutas,
    aprovada: absolutas.length
      ? absolutas.every((v) => v.aprovada) : null,
  };
  const falhas = verificacoes.filter((v) => !v.aprovada)
    .map((v) => v.nome);
  return {
    aprovado: verificacoes.length ? falhas.length === 0 : null,
    semLimitesDeclarados: verificacoes.length === 0,
    absoluta, relativa, verificacoes, falhas,
  };
}

// ------------------------------------------------------------------
// Referência declarada da composição final
// ------------------------------------------------------------------

function congelarProfundo(valor) {
  if (valor && typeof valor === 'object') {
    for (const filho of Object.values(valor)) congelarProfundo(filho);
    Object.freeze(valor);
  }
  return valor;
}

// Plano determinístico de quadros da referência: cada cena entra
// com quadros próprios, distribuídos pela duração dela dentro do
// teto declarado, com a margem de borda da cena respeitada quando
// a cena comporta.
export function planoQuadrosReferenciaComposicao(declaracao = {}) {
  const cenasBrutas = declaracao.cenas;
  if (!Array.isArray(cenasBrutas) || !cenasBrutas.length) {
    throw new TypeError('plano da referência precisa das cenas declaradas');
  }
  const fps = positivo(declaracao.quadrosPorSegundo)
    ? declaracao.quadrosPorSegundo : 30;
  const maximoQuadros = parametro('maximoQuadrosReferencia',
    declaracao.maximoQuadros, 60);
  const margem = declaracao.margemQuadrosCena ?? 0;
  if (!Number.isInteger(margem) || margem < 0) {
    throw new RangeError('margemQuadrosCena deve ser inteiro maior ou igual a zero');
  }
  const cenas = cenasBrutas.map((cena, indice) => {
    const inicio = cena.inicioQuadro ?? cena.inicio_quadro;
    const fim = cena.fimQuadro ?? cena.fim_quadro;
    if (!Number.isInteger(inicio) || !Number.isInteger(fim) ||
        inicio < 0 || fim <= inicio) {
      throw new RangeError(
        `cena ${indice} precisa de inicioQuadro e fimQuadro inteiros crescentes`);
    }
    return { cenaId: cena.cenaId ?? cena.id ?? indice, inicio, fim,
      duracao: fim - inicio };
  }).sort((a, b) => a.inicio - b.inicio);
  for (let i = 1; i < cenas.length; i++) {
    if (cenas[i].inicio < cenas[i - 1].fim) {
      throw new RangeError('cenas da referência sobrepostas');
    }
  }
  const duracaoTotal = cenas.reduce((soma, cena) => soma + cena.duracao, 0);
  const alocacoes = cenas.map((cena) => {
    const proporcional = Math.floor(maximoQuadros * cena.duracao / duracaoTotal);
    return Math.max(maximoQuadros >= cenas.length ? 1 : 0,
      Math.min(cena.duracao, proporcional));
  });
  let alocados = alocacoes.reduce((soma, n) => soma + n, 0);
  const ordemAjuste = cenas.map((cena, i) => i)
    .sort((a, b) => cenas[b].duracao - cenas[a].duracao);
  while (alocados > maximoQuadros) {
    const indice = ordemAjuste.find((i) => alocacoes[i] > 1);
    if (indice == null) break;
    alocacoes[indice]--; alocados--;
  }
  while (alocados < maximoQuadros) {
    const indice = ordemAjuste.find((i) =>
      alocacoes[i] < cenas[i].duracao);
    if (indice == null) break;
    alocacoes[indice]++; alocados++;
  }
  const quadros = [];
  cenas.forEach((cena, indiceCena) => {
    const quantidade = alocacoes[indiceCena];
    if (!quantidade) return;
    const margemEfetiva = cena.duracao > margem * 2 + 1 ? margem : 0;
    const inicioUtil = cena.inicio + margemEfetiva;
    const fimUtil = cena.fim - margemEfetiva;
    const escolhidos = new Set();
    for (let i = 0; i < quantidade; i++) {
      const posicao = quantidade === 1
        ? Math.floor((inicioUtil + fimUtil - 1) / 2)
        : Math.round(inicioUtil +
            i * (fimUtil - 1 - inicioUtil) / (quantidade - 1));
      escolhidos.add(Math.min(fimUtil - 1, Math.max(inicioUtil, posicao)));
    }
    for (const quadro of [...escolhidos].sort((a, b) => a - b)) {
      quadros.push({ quadro, cenaId: cena.cenaId,
        instanteSegundos: quadro / fps });
    }
  });
  return quadros.sort((a, b) => a.quadro - b.quadro);
}

// Declaração da referência de qualidade: os quadros da composição
// final antes da codificação, na geometria e no espaço de cor da
// entrega, com a identidade da montagem e o plano de quadros por
// cena. É contra esta referência, quadro a quadro alinhado, que a
// peça codificada é medida.
export function criarReferenciaComposicaoFinal(declaracao = {}) {
  const largura = declaracao.largura;
  const altura = declaracao.altura;
  if (!Number.isInteger(largura) || largura <= 0 ||
      !Number.isInteger(altura) || altura <= 0) {
    throw new RangeError(
      'referência da composição precisa de largura e altura inteiras positivas');
  }
  const fps = positivo(declaracao.quadrosPorSegundo)
    ? declaracao.quadrosPorSegundo : 30;
  const cor = declaracao.espacoCor || {};
  const espacoCor = typeof cor === 'string' ? { nome: cor } : {
    primarias: textoOuNulo(cor.primarias || cor.primaries),
    transferencia: textoOuNulo(cor.transferencia || cor.transfer),
    matriz: textoOuNulo(cor.matriz || cor.matrix),
    faixaCompleta: typeof (cor.faixaCompleta ?? cor.fullRange) === 'boolean'
      ? (cor.faixaCompleta ?? cor.fullRange) : null,
  };
  let quadros = declaracao.quadros;
  if (!Array.isArray(quadros) || !quadros.length) {
    if (Array.isArray(declaracao.cenas) && declaracao.cenas.length) {
      quadros = planoQuadrosReferenciaComposicao(declaracao);
    } else {
      throw new TypeError(
        'referência da composição precisa dos quadros ou das cenas declaradas');
    }
  }
  const maximoQuadros = parametro('maximoQuadrosReferencia',
    declaracao.maximoQuadros, 1000);
  if (quadros.length > maximoQuadros) {
    throw new RangeError(
      `parâmetro fora dos limites: quadros da referência=${quadros.length}; ` +
      `vigente até ${maximoQuadros}`);
  }
  const normalizados = quadros.map((item, indice) => {
    const quadro = typeof item === 'number' ? item : item.quadro;
    if (!Number.isInteger(quadro) || quadro < 0) {
      throw new RangeError(`quadro ${indice} da referência inválido`);
    }
    const instante = typeof item === 'object' &&
        numero(item.instanteSegundos)
      ? item.instanteSegundos : quadro / fps;
    return {
      quadro,
      cenaId: typeof item === 'object' ? (item.cenaId ?? null) : null,
      instanteSegundos: instante,
    };
  }).sort((a, b) => a.quadro - b.quadro);
  for (let i = 1; i < normalizados.length; i++) {
    if (normalizados[i].quadro === normalizados[i - 1].quadro) {
      throw new RangeError(
        `quadro ${normalizados[i].quadro} repetido na referência`);
    }
  }
  const referencia = {
    versaoReferencia: '1.0',
    origem: 'composicao-final-pre-codificacao',
    pacoteId: textoOuNulo(declaracao.pacoteId),
    hashMontagem: textoOuNulo(declaracao.hashMontagem),
    presetId: textoOuNulo(declaracao.presetId || declaracao.preset),
    largura, altura,
    quadrosPorSegundo: fps,
    espacoCor,
    alfa: textoOuNulo(declaracao.alfa) || 'opaco',
    premultiplicacao: textoOuNulo(declaracao.premultiplicacao) ||
      'nao-aplicavel',
    filtroEscala: textoOuNulo(declaracao.filtroEscala),
    metodoCaptura: textoOuNulo(declaracao.metodoCaptura),
    quadros: normalizados,
  };
  referencia.impressaoReferencia = impressaoTexto(
    serializarEstavel(referencia));
  return congelarProfundo(referencia);
}

// Confere o alinhamento dos quadros candidatos com a referência
// declarada: mesmos quadros, mesmas cenas, mesmas dimensões e
// instantes dentro da tolerância declarada.
export function conferirAlinhamentoReferenciaComposicao(referencia,
    quadrosCandidatos, opcoes = {}) {
  if (!referencia || !Array.isArray(referencia.quadros)) {
    throw new TypeError('referência da composição inválida');
  }
  if (!Array.isArray(quadrosCandidatos)) {
    throw new TypeError('quadros candidatos devem ser uma lista');
  }
  const fps = positivo(referencia.quadrosPorSegundo)
    ? referencia.quadrosPorSegundo : 30;
  const toleranciaSegundos = numero(opcoes.toleranciaInstanteSegundos)
    ? opcoes.toleranciaInstanteSegundos : 0.5 / fps;
  exigirNaoNegativo('toleranciaInstanteSegundos', toleranciaSegundos);
  const exigirDimensoes = opcoes.exigirDimensoesDeclaradas !== false;
  const divergencias = [];
  const porQuadro = new Map();
  for (const candidato of quadrosCandidatos) {
    const quadro = candidato && candidato.quadro;
    if (!Number.isInteger(quadro)) {
      divergencias.push({ quadro: quadro ?? null,
        motivo: 'quadro-candidato-invalido' });
      continue;
    }
    if (porQuadro.has(quadro)) {
      divergencias.push({ quadro, motivo: 'quadro-candidato-repetido' });
      continue;
    }
    porQuadro.set(quadro, candidato);
  }
  const esperados = new Set(referencia.quadros.map((item) => item.quadro));
  for (const item of referencia.quadros) {
    const candidato = porQuadro.get(item.quadro);
    if (!candidato) {
      divergencias.push({ quadro: item.quadro, motivo: 'quadro-ausente' });
      continue;
    }
    if (item.cenaId != null && candidato.cenaId !== item.cenaId) {
      divergencias.push({ quadro: item.quadro, motivo: 'cena-divergente',
        esperado: item.cenaId, medido: candidato.cenaId ?? null });
    }
    const largura = candidato.largura ?? candidato.width;
    const altura = candidato.altura ?? candidato.height;
    if (exigirDimensoes && (largura == null || altura == null)) {
      divergencias.push({ quadro: item.quadro,
        motivo: 'dimensoes-nao-declaradas' });
    } else if ((largura != null && largura !== referencia.largura) ||
        (altura != null && altura !== referencia.altura)) {
      divergencias.push({ quadro: item.quadro,
        motivo: 'dimensoes-divergentes',
        esperado: `${referencia.largura} × ${referencia.altura}`,
        medido: `${largura} × ${altura}` });
    }
    if (numero(candidato.instanteSegundos) &&
        Math.abs(candidato.instanteSegundos - item.instanteSegundos) >
          toleranciaSegundos) {
      divergencias.push({ quadro: item.quadro, motivo: 'instante-divergente',
        esperado: item.instanteSegundos,
        medido: candidato.instanteSegundos });
    }
  }
  for (const quadro of porQuadro.keys()) {
    if (!esperados.has(quadro)) {
      divergencias.push({ quadro, motivo: 'quadro-fora-da-referencia' });
    }
  }
  return {
    aprovado: divergencias.length === 0,
    divergencias,
    quadrosEsperados: referencia.quadros.length,
    quadrosCandidatos: quadrosCandidatos.length,
    impressaoReferencia: referencia.impressaoReferencia || null,
  };
}
