'use strict';

// Preservação do produto renderizado no armazenamento do aparelho:
// vídeo definitivo em produtos/<id>/video.mp4, manifesto de
// finalização relido, diário encadeado por impressão, catálogo,
// marcador e âncora fora da cadeia. A recuperação completa o que
// ficou pela metade, coloca divergência em quarentena lógica sem
// apagar arquivo e mantém intacto o legado da pasta saida.

import { Sha256, sha256Texto } from './nucleo.js?v=0.12.3';

export const FORMATO_PRESERVACAO = 'preservacao-renderizador-editorial';
export const VERSAO_PRESERVACAO = '1.0';
export const FORMATO_DIARIO = 'diario-preservacao-renderizador-editorial';
export const FORMATO_MANIFIESTO_FINALIZACAO =
  'manifesto-finalizacao-renderizador-editorial';
export const FORMATO_ANCORA = 'ancora-preservacao-renderizador-editorial';
export const FORMATO_CATALOGO = 'catalogo-preservacao-renderizador-editorial';
export const FORMATO_MARCADOR = 'marcador-preservacao-renderizador-editorial';

export const PASTA_PRODUTOS = 'produtos';
export const PASTA_LEGADO_SAIDA = 'saida';
export const NOME_VIDEO = 'video.mp4';
export const NOME_VIDEO_TEMPORARIO = 'video.mp4.tmp';
export const NOME_MANIFIESTO = 'manifesto.json';
export const NOME_MARCADOR = 'marcador.json';
export const NOME_DIARIO = 'diario.json';
export const NOME_CATALOGO = 'catalogo.json';
export const NOME_ARQUIVO_ANCORA = 'ancora-preservacao.json';
export const CHAVE_ANCORA_METADADOS = 'ancora-preservacao';
export const NOME_POSSE_PADRAO = 'renderizador-editorial-preservacao';

const TAMANHO_TRECHO = 4 * 1024 * 1024; // menos operações de leitura/escrita pela mesma passagem
const HEX64 = /^[0-9a-f]{64}$/;

export class ErroPreservacao extends Error {
  constructor(codigo, mensagem, detalhes = null) {
    super(mensagem || codigo);
    this.name = 'ErroPreservacao';
    this.codigo = codigo;
    this.detalhes = detalhes;
  }
}

const ehObjeto = (valor) => !!valor && typeof valor === 'object' &&
  !Array.isArray(valor);
const ehObjetoSimples = (valor) => {
  if (!ehObjeto(valor)) return false;
  const prototipo = Object.getPrototypeOf(valor);
  return prototipo === Object.prototype || prototipo === null;
};

function resolverAgora(opcoes = {}) {
  const fonte = opcoes.agora ?? opcoes.em ?? null;
  const valor = typeof fonte === 'function' ? fonte() : fonte;
  if (valor == null) return new Date().toISOString();
  if (valor instanceof Date) return valor.toISOString();
  if (typeof valor === 'number') return new Date(valor).toISOString();
  const data = new Date(valor);
  if (Number.isNaN(data.getTime())) {
    throw new ErroPreservacao('instante-invalido',
      `instante inválido: ${JSON.stringify(valor)}`);
  }
  return data.toISOString();
}

function defeitoPreservacao(item, medido, vigente) {
  return { item, medido, vigente };
}

// Forma canônica de um valor JSON: chaves ordenadas por código,
// texto em NFC, número finito com -0 valendo 0. Valor fora do JSON
// (undefined, função, símbolo, bigint, ciclo, objeto de classe)
// reprova nomeado, para a impressão nunca depender de coerção.
export function canonicalizar(valor) {
  const vistos = new Set();
  const escrever = (atual, caminho) => {
    if (atual === null) return 'null';
    if (typeof atual === 'boolean') return atual ? 'true' : 'false';
    if (typeof atual === 'string') {
      return JSON.stringify(atual.normalize('NFC'));
    }
    if (typeof atual === 'number') {
      if (!Number.isFinite(atual)) {
        throw new ErroPreservacao('valor-nao-canonico',
          `número não finito em ${caminho}`);
      }
      return JSON.stringify(atual === 0 ? 0 : atual);
    }
    if (Array.isArray(atual)) {
      if (vistos.has(atual)) {
        throw new ErroPreservacao('valor-nao-canonico',
          `ciclo em ${caminho}`);
      }
      vistos.add(atual);
      const partes = atual.map((item, indice) =>
        escrever(item, `${caminho}[${indice}]`));
      vistos.delete(atual);
      return `[${partes.join(',')}]`;
    }
    if (ehObjetoSimples(atual)) {
      if (vistos.has(atual)) {
        throw new ErroPreservacao('valor-nao-canonico',
          `ciclo em ${caminho}`);
      }
      vistos.add(atual);
      const chaves = new Map();
      for (const chave of Object.keys(atual)) {
        const normalizada = chave.normalize('NFC');
        if (chaves.has(normalizada)) {
          throw new ErroPreservacao('valor-nao-canonico',
            `chave repetida após NFC em ${caminho}: ${normalizada}`);
        }
        chaves.set(normalizada, chave);
      }
      const partes = [...chaves.keys()].sort().map((normalizada) =>
        `${JSON.stringify(normalizada)}:` +
        escrever(atual[chaves.get(normalizada)],
          `${caminho}.${normalizada}`));
      vistos.delete(atual);
      return `{${partes.join(',')}}`;
    }
    throw new ErroPreservacao('valor-nao-canonico',
      `valor fora do JSON em ${caminho}: ${typeof atual}`);
  };
  return escrever(valor, '$');
}

export function impressaoValor(valor) {
  return sha256Texto(canonicalizar(valor));
}

// Impressão de um registro: SHA-256 da forma canônica sem o campo
// impressao, que é o próprio resultado.
export function impressaoRegistro(registro) {
  if (ehObjetoSimples(registro)) {
    const { impressao, ...semImpressao } = registro;
    return impressaoValor(semImpressao);
  }
  return impressaoValor(registro);
}

export function impressaoBytes(bytes) {
  const resumo = new Sha256();
  const dados = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < dados.length; i += TAMANHO_TRECHO) {
    resumo.atualizar(dados.subarray(i, i + TAMANHO_TRECHO));
  }
  return resumo.hex();
}

function clonarJson(valor) {
  return valor == null ? valor : JSON.parse(canonicalizar(valor));
}

function idProdutoValido(id) {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 &&
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) && id !== '.' && id !== '..' &&
    !id.endsWith('.tmp');
}

function exigirIdProduto(id) {
  if (!idProdutoValido(id)) {
    throw new ErroPreservacao('produto-id-invalido',
      `identificador de produto inválido: ${JSON.stringify(id)}`,
      { produtoId: id });
  }
  return id;
}

// Identidades aceitas em camelCase e snake_case, guardadas na forma
// camelCase conhecida e com os campos extras como vieram.
const IDENTIDADES_CONHECIDAS = {
  pacote_id: 'pacoteId', hash_pacote: 'hashPacote',
  hash_montagem: 'hashMontagem', nome_arquivo: 'nomeArquivo',
};
export function normalizarIdentidades(identidades = {}) {
  if (identidades == null) return {};
  if (!ehObjetoSimples(identidades)) {
    throw new ErroPreservacao('identidades-invalidas',
      'identidades devem ser um objeto simples');
  }
  const resultado = {};
  for (const [chave, valor] of Object.entries(identidades)) {
    if (valor == null || valor === '') continue;
    resultado[IDENTIDADES_CONHECIDAS[chave] || chave] = clonarJson(valor);
  }
  return resultado;
}

function derivarProdutoId(identidades, sha256Arquivo) {
  const base = impressaoValor({ identidades, sha256Arquivo }).slice(0, 24);
  const slug = typeof identidades.slug === 'string'
    ? identidades.slug.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/g, '')
    : '';
  return slug ? `${slug}-${base.slice(0, 16)}` : `produto-${base}`;
}

// ------------------------------------------------------------------
// Diário encadeado: cada registro aponta a impressão do anterior e
// carrega a própria, calculada sobre a forma canônica.
// ------------------------------------------------------------------

export function criarDiario(registros = []) {
  return { formato: FORMATO_DIARIO, versao: VERSAO_PRESERVACAO,
    registros: clonarJson(registros) };
}

export function criarRegistroDiario(opcoes = {}) {
  const diario = Array.isArray(opcoes.diario)
    ? opcoes.diario
    : (opcoes.diario && Array.isArray(opcoes.diario.registros)
      ? opcoes.diario.registros : null);
  const anterior = opcoes.anterior ||
    (diario && diario.length ? diario[diario.length - 1] : null);
  const tipo = opcoes.tipo;
  if (typeof tipo !== 'string' || !tipo.trim()) {
    throw new ErroPreservacao('registro-diario-invalido',
      'tipo do registro do diário é obrigatório');
  }
  const produtoId = opcoes.produtoId ?? null;
  if (produtoId !== null) exigirIdProduto(produtoId);
  const registro = {
    formato: FORMATO_DIARIO,
    versao: VERSAO_PRESERVACAO,
    sequencia: anterior ? anterior.sequencia + 1 : 1,
    tipo,
    produtoId,
    em: resolverAgora(opcoes),
    dados: clonarJson(opcoes.dados || {}),
    anterior: anterior ? anterior.impressao : null,
  };
  registro.impressao = impressaoRegistro(registro);
  return registro;
}

export function validarDiario(diario) {
  const defeitos = [];
  const registros = Array.isArray(diario) ? diario
    : (diario && Array.isArray(diario.registros) ? diario.registros : null);
  if (!registros) {
    return { valido: false, total: 0, cabeca: null,
      defeitos: [defeitoPreservacao('diário', typeof diario,
        'lista de registros ou objeto com registros')] };
  }
  if (!Array.isArray(diario) && diario.formato !== undefined &&
      diario.formato !== FORMATO_DIARIO) {
    defeitos.push(defeitoPreservacao('formato do diário', diario.formato,
      FORMATO_DIARIO));
  }
  registros.forEach((registro, indice) => {
    const rotulo = `registro ${indice + 1} do diário`;
    if (!ehObjetoSimples(registro)) {
      defeitos.push(defeitoPreservacao(rotulo, typeof registro, 'objeto'));
      return;
    }
    if (registro.formato !== FORMATO_DIARIO) {
      defeitos.push(defeitoPreservacao(`${rotulo}.formato`,
        registro.formato, FORMATO_DIARIO));
    }
    if (registro.sequencia !== indice + 1) {
      defeitos.push(defeitoPreservacao(`${rotulo}.sequencia`,
        registro.sequencia, indice + 1));
    }
    const anteriorEsperado = indice === 0
      ? null : registros[indice - 1] && registros[indice - 1].impressao;
    if (registro.anterior !== anteriorEsperado) {
      defeitos.push(defeitoPreservacao(`${rotulo}.anterior`,
        registro.anterior, anteriorEsperado));
    }
    if (typeof registro.tipo !== 'string' || !registro.tipo.trim()) {
      defeitos.push(defeitoPreservacao(`${rotulo}.tipo`, registro.tipo,
        'texto preenchido'));
    }
    if (registro.produtoId !== null &&
        !idProdutoValido(registro.produtoId)) {
      defeitos.push(defeitoPreservacao(`${rotulo}.produtoId`,
        registro.produtoId, 'identificador de produto ou null'));
    }
    if (typeof registro.em !== 'string' ||
        Number.isNaN(new Date(registro.em).getTime())) {
      defeitos.push(defeitoPreservacao(`${rotulo}.em`, registro.em,
        'instante ISO'));
    }
    if (!ehObjetoSimples(registro.dados)) {
      defeitos.push(defeitoPreservacao(`${rotulo}.dados`,
        typeof registro.dados, 'objeto'));
    }
    let impressaoEsperada = null;
    try { impressaoEsperada = impressaoRegistro(registro); } catch (_) {
      defeitos.push(defeitoPreservacao(`${rotulo}.impressao`,
        registro.impressao, 'registro canonizável'));
    }
    if (impressaoEsperada && registro.impressao !== impressaoEsperada) {
      defeitos.push(defeitoPreservacao(`${rotulo}.impressao`,
        registro.impressao, impressaoEsperada));
    }
  });
  const ultimo = registros[registros.length - 1];
  return { valido: defeitos.length === 0, defeitos,
    total: registros.length,
    cabeca: ultimo ? ultimo.impressao : null };
}

// ------------------------------------------------------------------
// Manifesto de finalização: identidades, arquivo conferido e o
// relatório inteiro, selados pela impressão.
// ------------------------------------------------------------------

export function criarManifestoFinalizacao(opcoes = {}) {
  const identidades = normalizarIdentidades(opcoes.identidades || {});
  const arquivo = opcoes.arquivo || {};
  const sha256 = arquivo.sha256 || opcoes.sha256;
  const bytes = arquivo.bytes ?? opcoes.bytes;
  const produtoId = opcoes.produtoId || opcoes.id ||
    derivarProdutoId(identidades, sha256 || '');
  exigirIdProduto(produtoId);
  const relatorio = clonarJson(opcoes.relatorio || {});
  const manifesto = {
    formato: FORMATO_MANIFIESTO_FINALIZACAO,
    versao: VERSAO_PRESERVACAO,
    produtoId,
    identidades,
    arquivo: { nome: arquivo.nome || NOME_VIDEO, bytes, sha256 },
    relatorio,
    relatorioImpressao: impressaoValor(relatorio),
    criadoEm: resolverAgora(opcoes),
  };
  if (opcoes.geracaoPosse) manifesto.geracaoPosse = opcoes.geracaoPosse;
  manifesto.impressao = impressaoRegistro(manifesto);
  const validacao = validarManifestoFinalizacao(manifesto);
  if (!validacao.valido) {
    throw new ErroPreservacao('manifesto-finalizacao-invalido',
      'manifesto de finalização inválido', { defeitos: validacao.defeitos });
  }
  return manifesto;
}

export function validarManifestoFinalizacao(manifesto, esperado = {}) {
  const defeitos = [];
  if (!ehObjetoSimples(manifesto)) {
    return { valido: false,
      defeitos: [defeitoPreservacao('manifesto de finalização',
        typeof manifesto, 'objeto')] };
  }
  if (manifesto.formato !== FORMATO_MANIFIESTO_FINALIZACAO) {
    defeitos.push(defeitoPreservacao('formato do manifesto',
      manifesto.formato, FORMATO_MANIFIESTO_FINALIZACAO));
  }
  if (manifesto.versao !== VERSAO_PRESERVACAO) {
    defeitos.push(defeitoPreservacao('versão do manifesto',
      manifesto.versao, VERSAO_PRESERVACAO));
  }
  if (!idProdutoValido(manifesto.produtoId)) {
    defeitos.push(defeitoPreservacao('produtoId do manifesto',
      manifesto.produtoId, 'identificador de produto'));
  }
  if (!ehObjetoSimples(manifesto.identidades)) {
    defeitos.push(defeitoPreservacao('identidades do manifesto',
      typeof manifesto.identidades, 'objeto'));
  }
  const arquivo = manifesto.arquivo || {};
  if (arquivo.nome !== NOME_VIDEO) {
    defeitos.push(defeitoPreservacao('arquivo.nome', arquivo.nome,
      NOME_VIDEO));
  }
  if (!Number.isInteger(arquivo.bytes) || arquivo.bytes < 0) {
    defeitos.push(defeitoPreservacao('arquivo.bytes', arquivo.bytes,
      'inteiro maior ou igual a zero'));
  }
  if (!HEX64.test(String(arquivo.sha256 || ''))) {
    defeitos.push(defeitoPreservacao('arquivo.sha256', arquivo.sha256,
      '64 dígitos hexadecimais'));
  }
  if (!ehObjetoSimples(manifesto.relatorio)) {
    defeitos.push(defeitoPreservacao('relatório do manifesto',
      typeof manifesto.relatorio, 'objeto'));
  } else {
    let esperada = null;
    try { esperada = impressaoValor(manifesto.relatorio); } catch (_) {
      defeitos.push(defeitoPreservacao('relatorioImpressao',
        manifesto.relatorioImpressao, 'relatório canonizável'));
    }
    if (esperada && manifesto.relatorioImpressao !== esperada) {
      defeitos.push(defeitoPreservacao('relatorioImpressao',
        manifesto.relatorioImpressao, esperada));
    }
  }
  if (typeof manifesto.criadoEm !== 'string' ||
      Number.isNaN(new Date(manifesto.criadoEm).getTime())) {
    defeitos.push(defeitoPreservacao('criadoEm do manifesto',
      manifesto.criadoEm, 'instante ISO'));
  }
  let impressaoEsperada = null;
  try { impressaoEsperada = impressaoRegistro(manifesto); } catch (_) {
    defeitos.push(defeitoPreservacao('impressão do manifesto',
      manifesto.impressao, 'manifesto canonizável'));
  }
  if (impressaoEsperada && manifesto.impressao !== impressaoEsperada) {
    defeitos.push(defeitoPreservacao('impressão do manifesto',
      manifesto.impressao, impressaoEsperada));
  }
  if (esperado.produtoId !== undefined &&
      manifesto.produtoId !== esperado.produtoId) {
    defeitos.push(defeitoPreservacao('produtoId esperado',
      manifesto.produtoId, esperado.produtoId));
  }
  if (esperado.bytes !== undefined && arquivo.bytes !== esperado.bytes) {
    defeitos.push(defeitoPreservacao('bytes esperados', arquivo.bytes,
      esperado.bytes));
  }
  if (esperado.sha256 !== undefined &&
      arquivo.sha256 !== esperado.sha256) {
    defeitos.push(defeitoPreservacao('sha256 esperado', arquivo.sha256,
      esperado.sha256));
  }
  if (esperado.identidades !== undefined) {
    let iguais = false;
    try {
      iguais = canonicalizar(normalizarIdentidades(esperado.identidades)) ===
        canonicalizar(normalizarIdentidades(manifesto.identidades || {}));
    } catch (_) { iguais = false; }
    if (!iguais) {
      defeitos.push(defeitoPreservacao('identidades esperadas',
        manifesto.identidades, esperado.identidades));
    }
  }
  return { valido: defeitos.length === 0, defeitos };
}

// ------------------------------------------------------------------
// Âncora: cabeça e comprimento da cadeia guardados fora dela, no
// mecanismo de metadados injetável ou em arquivo separado. Ela
// denuncia truncamento e troca da cadeia; cadeia que avançou além
// da âncora com o prefixo intacto pede só âncora nova.
// ------------------------------------------------------------------

export function criarAncora(opcoes = {}) {
  let sequencia = opcoes.sequencia ?? opcoes.totalRegistros ?? null;
  let cabeca = opcoes.cabeca ?? null;
  if (opcoes.diario !== undefined) {
    const validacao = validarDiario(opcoes.diario);
    if (!validacao.valido) {
      throw new ErroPreservacao('cadeia-invalida',
        'âncora nasce de cadeia válida', { defeitos: validacao.defeitos });
    }
    sequencia = validacao.total;
    cabeca = validacao.cabeca;
  }
  const catalogoImpressao = opcoes.catalogoImpressao ??
    (opcoes.catalogo ? impressaoCatalogo(opcoes.catalogo) : null);
  const ancora = {
    formato: FORMATO_ANCORA,
    versao: VERSAO_PRESERVACAO,
    sequencia: sequencia ?? 0,
    cabeca: cabeca ?? null,
    catalogoImpressao: catalogoImpressao ?? null,
    em: resolverAgora(opcoes),
  };
  ancora.impressao = impressaoRegistro(ancora);
  const validacao = validarAncora(ancora);
  if (!validacao.valido) {
    throw new ErroPreservacao('ancora-invalida', 'âncora inválida',
      { defeitos: validacao.defeitos });
  }
  return ancora;
}

export function validarAncora(ancora) {
  const defeitos = [];
  if (!ehObjetoSimples(ancora)) {
    return { valido: false,
      defeitos: [defeitoPreservacao('âncora', typeof ancora, 'objeto')] };
  }
  if (ancora.formato !== FORMATO_ANCORA) {
    defeitos.push(defeitoPreservacao('formato da âncora', ancora.formato,
      FORMATO_ANCORA));
  }
  if (ancora.versao !== VERSAO_PRESERVACAO) {
    defeitos.push(defeitoPreservacao('versão da âncora', ancora.versao,
      VERSAO_PRESERVACAO));
  }
  if (!Number.isInteger(ancora.sequencia) || ancora.sequencia < 0) {
    defeitos.push(defeitoPreservacao('sequência da âncora',
      ancora.sequencia, 'inteiro maior ou igual a zero'));
  }
  if (ancora.sequencia === 0 && ancora.cabeca !== null) {
    defeitos.push(defeitoPreservacao('cabeça da âncora', ancora.cabeca,
      null));
  }
  if (ancora.sequencia > 0 && !HEX64.test(String(ancora.cabeca || ''))) {
    defeitos.push(defeitoPreservacao('cabeça da âncora', ancora.cabeca,
      '64 dígitos hexadecimais'));
  }
  if (ancora.catalogoImpressao !== null &&
      ancora.catalogoImpressao !== undefined &&
      !HEX64.test(String(ancora.catalogoImpressao))) {
    defeitos.push(defeitoPreservacao('impressão do catálogo na âncora',
      ancora.catalogoImpressao, '64 dígitos hexadecimais ou null'));
  }
  let esperada = null;
  try { esperada = impressaoRegistro(ancora); } catch (_) {
    defeitos.push(defeitoPreservacao('impressão da âncora',
      ancora.impressao, 'âncora canonizável'));
  }
  if (esperada && ancora.impressao !== esperada) {
    defeitos.push(defeitoPreservacao('impressão da âncora',
      ancora.impressao, esperada));
  }
  return { valido: defeitos.length === 0, defeitos };
}

export function validarAncoraECadeia(ancora, diario, opcoes = {}) {
  const cadeia = validarDiario(diario);
  const base = { totalRegistros: cadeia.total, cabeca: cadeia.cabeca,
    sequenciaAncora: ancora ? ancora.sequencia : null,
    requerAtualizarAncora: false };
  if (!cadeia.valido) {
    return { ...base, valido: false, estado: 'cadeia-invalida',
      defeitos: cadeia.defeitos };
  }
  if (!ancora) {
    return { ...base, valido: false, estado: 'sem-ancora',
      requerAtualizarAncora: true,
      defeitos: [defeitoPreservacao('âncora', null, 'presente')] };
  }
  const validacaoAncora = validarAncora(ancora);
  if (!validacaoAncora.valido) {
    return { ...base, valido: false, estado: 'ancora-invalida',
      defeitos: validacaoAncora.defeitos };
  }
  const registros = Array.isArray(diario) ? diario : diario.registros;
  if (cadeia.total < ancora.sequencia) {
    return { ...base, valido: false, estado: 'cadeia-truncada',
      defeitos: [defeitoPreservacao('registros da cadeia', cadeia.total,
        `pelo menos ${ancora.sequencia}`)] };
  }
  const noPonto = ancora.sequencia === 0
    ? null : registros[ancora.sequencia - 1].impressao;
  if (noPonto !== ancora.cabeca) {
    return { ...base, valido: false, estado: 'ancora-divergente',
      defeitos: [defeitoPreservacao('cabeça no ponto da âncora', noPonto,
        ancora.cabeca)] };
  }
  if (cadeia.total > ancora.sequencia) {
    return { ...base, valido: true, estado: 'cadeia-avancou',
      requerAtualizarAncora: true, defeitos: [] };
  }
  if (opcoes.catalogo && ancora.catalogoImpressao &&
      impressaoCatalogo(opcoes.catalogo) !== ancora.catalogoImpressao) {
    return { ...base, valido: false, estado: 'catalogo-divergente',
      defeitos: [defeitoPreservacao('impressão do catálogo',
        impressaoCatalogo(opcoes.catalogo), ancora.catalogoImpressao)] };
  }
  return { ...base, valido: true, estado: 'integra', defeitos: [] };
}

// ------------------------------------------------------------------
// Classificação de recuperação de um produto, pura: recebe o que a
// inspeção mediu e devolve classe, ação e motivos. Divergência vai
// para quarentena lógica; arquivo nenhum é apagado por classificar.
// ------------------------------------------------------------------

export function classificarRecuperacao(estado = {}) {
  const temVideo = !!estado.temVideo;
  const temTemporario = !!estado.temTemporario;
  const temManifesto = !!estado.temManifesto;
  const manifestoValido = !!estado.manifestoValido;
  const temMarcador = !!estado.temMarcador;
  const noCatalogo = !!estado.noCatalogo;
  const noDiario = !!estado.noDiario;
  const motivos = [];

  if (estado.legadoSaida && !temVideo && !temTemporario && !temManifesto &&
      !noCatalogo && !noDiario) {
    return { classe: 'legado-saida', acao: 'manter-legado',
      quarentena: false, motivos: ['produto somente no legado saida'] };
  }
  if (!temVideo && !temTemporario && !temManifesto && !noCatalogo &&
      !noDiario) {
    return { classe: 'ausente', acao: 'nenhuma', quarentena: false,
      motivos: ['nenhum arquivo do produto'] };
  }

  const divergencias = [];
  if (temManifesto && !manifestoValido) {
    divergencias.push('manifesto de finalização inválido');
  }
  if (temVideo && temManifesto && manifestoValido &&
      estado.videoConfere === false) {
    divergencias.push('vídeo diverge do manifesto');
  }
  if (temMarcador && estado.marcadorConfere === false) {
    divergencias.push('marcador diverge do manifesto');
  }
  if (divergencias.length) {
    return { classe: 'divergente-quarentena', acao: 'quarentena-logica',
      quarentena: true, motivos: divergencias };
  }
  if (estado.ancoraEstado === 'ancora-divergente' ||
      estado.ancoraEstado === 'cadeia-truncada' ||
      estado.ancoraEstado === 'cadeia-invalida' ||
      estado.ancoraEstado === 'ancora-invalida') {
    return { classe: 'cadeia-divergente',
      acao: 'quarentena-logica-cadeia', quarentena: true,
      motivos: [`cadeia em estado ${estado.ancoraEstado}`] };
  }

  if (temVideo && temManifesto && manifestoValido) {
    if (!temMarcador) motivos.push('marcador ausente');
    if (!noCatalogo) motivos.push('fora do catálogo');
    if (!noDiario) motivos.push('fora do diário');
    if (!motivos.length) {
      return { classe: 'preservado-integro', acao: 'nenhuma',
        quarentena: false, motivos: [] };
    }
    return { classe: 'completavel', acao: 'completar-finalizacao',
      quarentena: false, motivos };
  }
  if (!temVideo && temTemporario && temManifesto && manifestoValido &&
      estado.temporarioConfere) {
    return { classe: 'completavel',
      acao: 'promover-temporario-e-completar', quarentena: false,
      motivos: ['vídeo definitivo ausente, temporário confere'] };
  }
  if (temTemporario && !temVideo) {
    return { classe: 'temporario-sem-finalizacao',
      acao: 'quarentena-logica', quarentena: true,
      motivos: ['temporário sem manifesto que o confira'] };
  }
  if (temVideo && !temManifesto) {
    return { classe: 'video-sem-manifesto', acao: 'quarentena-logica',
      quarentena: true, motivos: ['vídeo sem manifesto'] };
  }
  if (temManifesto && !temVideo && !temTemporario) {
    return { classe: 'manifesto-sem-video', acao: 'quarentena-logica',
      quarentena: true, motivos: ['manifesto sem vídeo'] };
  }
  return { classe: 'incompleto', acao: 'quarentena-logica',
    quarentena: true, motivos: ['finalização incompleta'] };
}

// ------------------------------------------------------------------
// Conta de espaço por escopo, pura: produtos, temporários,
// metadados, legado saida e demais arquivos, com o pico de uma
// preservação nova e a margem contra o limite declarado.
// ------------------------------------------------------------------

function escopoDaEntrada(entrada) {
  if (entrada.escopo) return entrada.escopo;
  const caminho = String(entrada.caminho || '');
  if (caminho.endsWith('.tmp')) return 'temporarios';
  if (caminho.startsWith(`${PASTA_LEGADO_SAIDA}/`) ||
      caminho === PASTA_LEGADO_SAIDA) return 'legado-saida';
  if (caminho === `${PASTA_PRODUTOS}/${NOME_DIARIO}` ||
      caminho === `${PASTA_PRODUTOS}/${NOME_CATALOGO}` ||
      caminho === NOME_ARQUIVO_ANCORA ||
      caminho.endsWith(`/${NOME_MANIFIESTO}`) ||
      caminho.endsWith(`/${NOME_MARCADOR}`)) return 'metadados';
  if (caminho.startsWith(`${PASTA_PRODUTOS}/`)) return 'produtos';
  return 'outros';
}

export function contaEspacoPorEscopo(entradas = [], opcoes = {}) {
  const lista = Array.isArray(entradas) ? entradas
    : (entradas && Array.isArray(entradas.entradas)
      ? entradas.entradas : []);
  const porEscopo = {};
  const porEstado = {};
  let totalBytes = 0;
  let quarentenaBytes = 0;
  for (const entrada of lista) {
    const bytes = Number.isFinite(entrada.bytes) ? entrada.bytes : 0;
    const escopo = escopoDaEntrada(entrada);
    porEscopo[escopo] = porEscopo[escopo] || { bytes: 0, arquivos: 0 };
    porEscopo[escopo].bytes += bytes;
    porEscopo[escopo].arquivos += 1;
    const estado = entrada.estado || 'preservado';
    porEstado[estado] = porEstado[estado] || { bytes: 0, arquivos: 0 };
    porEstado[estado].bytes += bytes;
    porEstado[estado].arquivos += 1;
    if (estado === 'quarentena') quarentenaBytes += bytes;
    totalBytes += bytes;
  }
  for (const escopo of ['produtos', 'temporarios', 'metadados',
      'legado-saida', 'outros']) {
    porEscopo[escopo] = porEscopo[escopo] || { bytes: 0, arquivos: 0 };
  }
  const resultado = { totalBytes, arquivos: lista.length, porEscopo,
    porEstado, quarentenaBytes };
  if (Number.isFinite(opcoes.bytesNovoProduto)) {
    // Temporário e definitivo coexistem na rota de cópia; na rota de
    // mover, o pico é o próprio arquivo.
    resultado.picoPreservacaoBytes = opcoes.bytesNovoProduto *
      (opcoes.rotaCopia === false ? 1 : 2);
    resultado.totalComPicoBytes = totalBytes +
      resultado.picoPreservacaoBytes;
  }
  const limite = opcoes.limiteBytes ?? opcoes.disponivelBytes;
  if (Number.isFinite(limite)) {
    const necessario = resultado.totalComPicoBytes ?? totalBytes;
    resultado.limiteBytes = limite;
    resultado.margemBytes = limite - necessario;
    resultado.faltamBytes = Math.max(0, necessario - limite);
    resultado.cabe = necessario <= limite;
  }
  return resultado;
}

// ------------------------------------------------------------------
// Máquinas de estados do salvamento e das passagens.
// ------------------------------------------------------------------

const ATIVOS_SALVAMENTO = ['preparando', 'gravando-temporario',
  'conferindo-temporario', 'promovendo', 'gravando-manifesto',
  'registrando-diario', 'atualizando-catalogo', 'gravando-marcador',
  'ancorando'];
export const ESTADOS_SALVAMENTO = Object.freeze(['ocioso',
  ...ATIVOS_SALVAMENTO, 'preservado', 'falhou', 'quarentena',
  'descartado']);
export const TRANSICOES_SALVAMENTO = Object.freeze({
  ocioso: { iniciar: 'preparando' },
  preparando: { 'gravar-temporario': 'gravando-temporario',
    'video-ja-promovido': 'gravando-manifesto',
    'ja-preservado': 'preservado' },
  'gravando-temporario': { 'temporario-gravado': 'conferindo-temporario' },
  'conferindo-temporario': { 'temporario-conferido': 'promovendo' },
  promovendo: { promovido: 'gravando-manifesto' },
  'gravando-manifesto': { 'manifesto-gravado': 'registrando-diario' },
  'registrando-diario': { 'diario-registrado': 'atualizando-catalogo' },
  'atualizando-catalogo': { 'catalogo-atualizado': 'gravando-marcador' },
  'gravando-marcador': { 'marcador-gravado': 'ancorando' },
  ancorando: { 'ancora-gravada': 'preservado' },
  preservado: { reiniciar: 'ocioso', descartar: 'descartado' },
  falhou: { reiniciar: 'ocioso' },
  quarentena: { reiniciar: 'ocioso', descartar: 'descartado' },
  descartado: { reiniciar: 'ocioso' },
});
for (const estado of ATIVOS_SALVAMENTO) {
  TRANSICOES_SALVAMENTO[estado].falhar = 'falhou';
  TRANSICOES_SALVAMENTO[estado].divergencia = 'quarentena';
}

export function transitarSalvamento(estado, evento) {
  const permitidas = TRANSICOES_SALVAMENTO[estado];
  if (!permitidas || !permitidas[evento]) {
    throw new ErroPreservacao('transicao-invalida',
      `evento ${JSON.stringify(evento)} fora do estado ` +
      JSON.stringify(estado),
      { estado, evento,
        permitidos: permitidas ? Object.keys(permitidas) : [] });
  }
  return permitidas[evento];
}

export function criarMaquinaSalvamento(estadoInicial = 'ocioso',
    opcoes = {}) {
  if (!ESTADOS_SALVAMENTO.includes(estadoInicial)) {
    throw new ErroPreservacao('transicao-invalida',
      `estado inicial desconhecido: ${JSON.stringify(estadoInicial)}`);
  }
  const maquina = {
    estado: estadoInicial,
    historico: [],
    pode(evento) {
      return !!(TRANSICOES_SALVAMENTO[maquina.estado] || {})[evento];
    },
    eventosPermitidos() {
      return Object.keys(TRANSICOES_SALVAMENTO[maquina.estado] || {});
    },
    transitar(evento, em) {
      const de = maquina.estado;
      const para = transitarSalvamento(de, evento);
      maquina.estado = para;
      maquina.historico.push({ de, para, evento,
        em: resolverAgora({ agora: em ?? opcoes.agora }) });
      return para;
    },
  };
  return maquina;
}

export const ESTADOS_PASSAGEM = Object.freeze(['pendente',
  'em-andamento', 'concluida', 'falhou', 'interrompida']);
export const TRANSICOES_PASSAGEM = Object.freeze({
  pendente: { iniciar: 'em-andamento' },
  'em-andamento': { concluir: 'concluida', falhar: 'falhou',
    interromper: 'interrompida' },
  concluida: {},
  falhou: { repetir: 'pendente' },
  interrompida: { repetir: 'pendente' },
});

export function transitarPassagem(estado, evento) {
  const permitidas = TRANSICOES_PASSAGEM[estado];
  if (!permitidas || !permitidas[evento]) {
    throw new ErroPreservacao('transicao-invalida',
      `evento ${JSON.stringify(evento)} fora do estado da passagem ` +
      JSON.stringify(estado),
      { estado, evento,
        permitidos: permitidas ? Object.keys(permitidas) : [] });
  }
  return permitidas[evento];
}

export function criarMaquinaPassagem(numero = 1, opcoes = {}) {
  const passagem = {
    numero,
    tentativas: 1,
    estado: 'pendente',
    historico: [],
    pode(evento) {
      return !!(TRANSICOES_PASSAGEM[passagem.estado] || {})[evento];
    },
    eventosPermitidos() {
      return Object.keys(TRANSICOES_PASSAGEM[passagem.estado] || {});
    },
    transitar(evento, em) {
      const de = passagem.estado;
      const para = transitarPassagem(de, evento);
      if (evento === 'repetir') passagem.tentativas += 1;
      passagem.estado = para;
      passagem.historico.push({ de, para, evento,
        tentativa: passagem.tentativas,
        em: resolverAgora({ agora: em ?? opcoes.agora }) });
      return para;
    },
  };
  return passagem;
}

// ------------------------------------------------------------------
// Catálogo puro: adicionar, listar, escolher e descartar somente
// com gesto expresso. Nenhuma função daqui toca arquivo; descartar
// marca a entrada e a remoção física é decisão separada.
// ------------------------------------------------------------------

const ESTADOS_CATALOGO = ['preservado', 'quarentena', 'descartado',
  'incompleto'];

function normalizarEntradaCatalogo(entrada) {
  if (!ehObjetoSimples(entrada)) {
    throw new ErroPreservacao('entrada-catalogo-invalida',
      'entrada do catálogo deve ser um objeto');
  }
  const produtoId = exigirIdProduto(entrada.produtoId);
  const estado = entrada.estado || 'preservado';
  if (!ESTADOS_CATALOGO.includes(estado)) {
    throw new ErroPreservacao('entrada-catalogo-invalida',
      `estado de catálogo desconhecido: ${JSON.stringify(estado)}`);
  }
  return {
    produtoId,
    estado,
    caminho: entrada.caminho ||
      `${PASTA_PRODUTOS}/${produtoId}/${NOME_VIDEO}`,
    bytes: Number.isInteger(entrada.bytes) ? entrada.bytes : null,
    sha256: entrada.sha256 || null,
    manifestoImpressao: entrada.manifestoImpressao || null,
    identidades: normalizarIdentidades(entrada.identidades || {}),
    preservadoEm: entrada.preservadoEm || null,
    atualizadoEm: entrada.atualizadoEm || entrada.preservadoEm || null,
    motivos: Array.isArray(entrada.motivos)
      ? [...entrada.motivos] : [],
    ...(entrada.descartadoEm
      ? { descartadoEm: entrada.descartadoEm } : {}),
  };
}

export function impressaoCatalogo(catalogo) {
  const entradas = (catalogo && Array.isArray(catalogo.entradas)
    ? catalogo.entradas : [])
    .map((entrada) => normalizarEntradaCatalogo(entrada))
    .sort((a, b) => (a.produtoId < b.produtoId ? -1 : 1));
  return impressaoValor({ formato: FORMATO_CATALOGO,
    versao: VERSAO_PRESERVACAO, entradas });
}

function selarCatalogo(catalogo) {
  catalogo.entradas.sort((a, b) =>
    (a.produtoId < b.produtoId ? -1 : a.produtoId > b.produtoId ? 1 : 0));
  catalogo.impressao = impressaoCatalogo(catalogo);
  return catalogo;
}

export function criarCatalogo(entradas = [], opcoes = {}) {
  const catalogo = { formato: FORMATO_CATALOGO,
    versao: VERSAO_PRESERVACAO,
    atualizadoEm: opcoes.em ? resolverAgora(opcoes) : null,
    entradas: [] };
  let resultado = catalogo;
  for (const entrada of entradas) {
    resultado = adicionarAoCatalogo(resultado, entrada,
      { em: opcoes.em, permitirAtualizacaoManifesto: true });
  }
  return selarCatalogo(resultado);
}

export function validarCatalogo(catalogo) {
  const defeitos = [];
  if (!ehObjetoSimples(catalogo) || !Array.isArray(catalogo.entradas)) {
    return { valido: false,
      defeitos: [defeitoPreservacao('catálogo', typeof catalogo,
        'objeto com entradas')] };
  }
  if (catalogo.formato !== FORMATO_CATALOGO) {
    defeitos.push(defeitoPreservacao('formato do catálogo',
      catalogo.formato, FORMATO_CATALOGO));
  }
  const vistos = new Set();
  for (const entrada of catalogo.entradas) {
    try {
      const normalizada = normalizarEntradaCatalogo(entrada);
      if (vistos.has(normalizada.produtoId)) {
        defeitos.push(defeitoPreservacao('produto repetido no catálogo',
          normalizada.produtoId, 'uma entrada por produto'));
      }
      vistos.add(normalizada.produtoId);
    } catch (erro) {
      defeitos.push(defeitoPreservacao('entrada do catálogo',
        entrada && entrada.produtoId, erro.message));
    }
  }
  if (catalogo.impressao !== undefined && !defeitos.length &&
      catalogo.impressao !== impressaoCatalogo(catalogo)) {
    defeitos.push(defeitoPreservacao('impressão do catálogo',
      catalogo.impressao, impressaoCatalogo(catalogo)));
  }
  return { valido: defeitos.length === 0, defeitos };
}

function entradaSemAtualizacao(entrada) {
  const { atualizadoEm, ...resto } = entrada;
  return resto;
}

export function adicionarAoCatalogo(catalogo, entrada, opcoes = {}) {
  const nova = normalizarEntradaCatalogo(entrada);
  const entradas = (catalogo && Array.isArray(catalogo.entradas)
    ? catalogo.entradas : [])
    .map((atual) => normalizarEntradaCatalogo(clonarJson(atual)));
  const indice = entradas.findIndex((atual) =>
    atual.produtoId === nova.produtoId);
  if (indice >= 0) {
    const existente = entradas[indice];
    const iguais = canonicalizar(entradaSemAtualizacao(existente)) ===
      canonicalizar(entradaSemAtualizacao(nova));
    if (iguais) {
      return selarCatalogo({ formato: FORMATO_CATALOGO,
        versao: VERSAO_PRESERVACAO,
        atualizadoEm: catalogo.atualizadoEm || null, entradas });
    }
    const mesmoVideo = existente.sha256 && nova.sha256 &&
      existente.sha256 === nova.sha256;
    const reativacao = existente.estado === 'descartado' &&
      nova.estado === 'preservado' &&
      existente.manifestoImpressao === nova.manifestoImpressao;
    const atualizacao = opcoes.permitirAtualizacaoManifesto &&
      (mesmoVideo || !existente.sha256 || !nova.sha256 ||
        existente.estado === 'quarentena' || nova.estado === 'quarentena');
    if (!reativacao && !atualizacao) {
      throw new ErroPreservacao('catalogo-conflito',
        `produto ${nova.produtoId} já catalogado com outro conteúdo`,
        { produtoId: nova.produtoId,
          manifestoExistente: existente.manifestoImpressao,
          manifestoNovo: nova.manifestoImpressao });
    }
    nova.preservadoEm = nova.preservadoEm || existente.preservadoEm;
    nova.atualizadoEm = opcoes.em ? resolverAgora(opcoes)
      : (nova.atualizadoEm || existente.atualizadoEm);
    entradas[indice] = nova;
  } else {
    nova.atualizadoEm = nova.atualizadoEm ||
      (opcoes.em ? resolverAgora(opcoes) : null);
    entradas.push(nova);
  }
  return selarCatalogo({ formato: FORMATO_CATALOGO,
    versao: VERSAO_PRESERVACAO,
    atualizadoEm: opcoes.em ? resolverAgora(opcoes)
      : (catalogo && catalogo.atualizadoEm) || null,
    entradas });
}

export function listarCatalogo(catalogo, opcoes = {}) {
  const entradas = (catalogo && Array.isArray(catalogo.entradas)
    ? catalogo.entradas : [])
    .map((entrada) => normalizarEntradaCatalogo(clonarJson(entrada)))
    .filter((entrada) => opcoes.incluirDescartados ||
      entrada.estado !== 'descartado')
    .filter((entrada) => opcoes.incluirQuarentena !== false ||
      entrada.estado !== 'quarentena');
  const ordem = opcoes.ordem || 'recentes';
  entradas.sort((a, b) => {
    if (ordem === 'produtoId') {
      return a.produtoId < b.produtoId ? -1 : 1;
    }
    const tempoA = a.preservadoEm || '';
    const tempoB = b.preservadoEm || '';
    if (tempoA !== tempoB) {
      return ordem === 'antigos'
        ? (tempoA < tempoB ? -1 : 1) : (tempoA > tempoB ? -1 : 1);
    }
    return a.produtoId < b.produtoId ? -1 : 1;
  });
  return entradas;
}

export function escolherDoCatalogo(catalogo, produtoId, opcoes = {}) {
  const entrada = (catalogo && Array.isArray(catalogo.entradas)
    ? catalogo.entradas : [])
    .find((atual) => atual.produtoId === produtoId);
  if (!entrada) return null;
  const normalizada = normalizarEntradaCatalogo(clonarJson(entrada));
  if (opcoes.exigirPreservado && normalizada.estado !== 'preservado') {
    throw new ErroPreservacao('produto-nao-preservado',
      `produto ${produtoId} em estado ${normalizada.estado}`,
      { produtoId, estado: normalizada.estado,
        motivos: normalizada.motivos });
  }
  return normalizada;
}

export function descartarDoCatalogo(catalogo, produtoId, opcoes = {}) {
  if (opcoes.expresso !== true) {
    throw new ErroPreservacao('descarte-sem-gesto-expresso',
      'descartar do catálogo pede gesto expresso',
      { produtoId });
  }
  const entradas = (catalogo && Array.isArray(catalogo.entradas)
    ? catalogo.entradas : [])
    .map((atual) => normalizarEntradaCatalogo(clonarJson(atual)));
  const entrada = entradas.find((atual) => atual.produtoId === produtoId);
  if (!entrada) {
    throw new ErroPreservacao('produto-ausente-catalogo',
      `produto ${produtoId} fora do catálogo`, { produtoId });
  }
  if (entrada.estado === 'descartado') {
    return selarCatalogo({ formato: FORMATO_CATALOGO,
      versao: VERSAO_PRESERVACAO,
      atualizadoEm: catalogo.atualizadoEm || null, entradas });
  }
  const em = resolverAgora(opcoes);
  entrada.estado = 'descartado';
  entrada.descartadoEm = em;
  entrada.atualizadoEm = em;
  return selarCatalogo({ formato: FORMATO_CATALOGO,
    versao: VERSAO_PRESERVACAO, atualizadoEm: em, entradas });
}

// ------------------------------------------------------------------
// Posse de escrita: uma geração por aquisição, conferida antes de
// cada fecho. navigator.locks segura a posse entre abas quando o
// aparelho oferece; o lease em armazenamento injetável (ou no
// localStorage) cobre o restante, com anúncio opcional por
// BroadcastChannel injetável e registro em memória como último
// recurso da mesma sessão.
// ------------------------------------------------------------------

let contadorGeracao = 0;
export function novaGeracaoPosse() {
  contadorGeracao += 1;
  const aleatorio = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e12)
      .toString(36)}`;
  return `g${contadorGeracao.toString(36)}-${aleatorio}`;
}
export const geracaoPosse = novaGeracaoPosse;

export function chavePosse(nome = NOME_POSSE_PADRAO) {
  return `renderizador-preservacao-posse:${nome}`;
}

export function validarPosse(posse, opcoes = {}) {
  const motivos = [];
  if (!posse || typeof posse !== 'object') {
    return { valida: false, motivos: ['posse ausente'], geracao: null,
      mecanismo: null, expiraEm: null };
  }
  if (!posse.geracao) motivos.push('geração ausente');
  if (opcoes.geracaoEsperada &&
      posse.geracao !== opcoes.geracaoEsperada) {
    motivos.push('geração divergente da esperada');
  }
  if (posse.liberada) motivos.push('posse liberada');
  if (posse.conflitoDetectado) motivos.push('conflito de posse detectado');
  const agora = opcoes.agora !== undefined
    ? new Date(opcoes.agora).getTime() : Date.now();
  if (posse.expiraEm && new Date(posse.expiraEm).getTime() <= agora) {
    motivos.push('posse expirada');
  }
  return { valida: motivos.length === 0, motivos,
    geracao: posse.geracao || null,
    mecanismo: posse.mecanismo || null,
    expiraEm: posse.expiraEm || null };
}

const possesMemoria = new Map();
const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function armazenamentoPadrao() {
  try {
    if (typeof localStorage !== 'undefined' && localStorage &&
        localStorage.getItem && localStorage.setItem) return localStorage;
  } catch (_) { /* armazenamento indisponível nesta sessão */ }
  return null;
}

function lerLease(armazenamento, nome) {
  try {
    const bruto = armazenamento.getItem(chavePosse(nome));
    if (!bruto) return null;
    const lease = typeof bruto === 'string' ? JSON.parse(bruto) : bruto;
    return ehObjeto(lease) ? lease : null;
  } catch (_) { return null; }
}

export async function adquirirPosse(opcoes = {}) {
  const nome = opcoes.nome || NOME_POSSE_PADRAO;
  const geracao = opcoes.geracao || novaGeracaoPosse();
  const donoId = opcoes.donoId || `dono-${geracao.slice(0, 24)}`;
  const ttlMs = Number.isFinite(opcoes.ttlMs) && opcoes.ttlMs > 0
    ? opcoes.ttlMs : 30000;
  const adquiridaEm = resolverAgora(opcoes);

  let canal = opcoes.canal || null;
  let canalProprio = false;
  if (!canal && opcoes.usarBroadcastChannel &&
      typeof BroadcastChannel !== 'undefined') {
    try {
      canal = new BroadcastChannel(`renderizador-preservacao:${nome}`);
      canalProprio = true;
    } catch (_) { canal = null; }
  }
  const anunciar = (tipo, expiraEm) => {
    if (!canal || !canal.postMessage) return;
    try {
      canal.postMessage({ tipo, nome, geracao, donoId, expiraEm });
    } catch (_) { /* anúncio é reforço, a posse vive no lease/lock */ }
  };

  const posse = {
    nome, geracao, donoId, mecanismo: null, adquiridaEm,
    expiraEm: null, liberada: false, conflitoDetectado: false,
    ttlMs,
    async validar() { return validarPosse(posse); },
    async renovar() { return false; },
    async liberar() { return false; },
  };
  if (canal && canal.addEventListener) {
    try {
      canal.addEventListener('message', (evento) => {
        const dados = evento && evento.data;
        if (dados && dados.nome === nome && dados.geracao &&
            dados.geracao !== geracao &&
            dados.tipo === 'posse-adquirida' && !posse.liberada) {
          posse.conflitoDetectado = true;
        }
      });
    } catch (_) { /* canal sem escuta segue só anunciando */ }
  }
  let temporizadorRenovacao = null;
  const pararRenovacao = () => {
    if (temporizadorRenovacao) {
      clearInterval(temporizadorRenovacao);
      temporizadorRenovacao = null;
    }
  };
  const iniciarRenovacao = () => {
    if (!opcoes.renovarAutomaticamente) return;
    temporizadorRenovacao = setInterval(() => {
      posse.renovar().catch(() => {});
    }, Math.max(250, Math.floor(ttlMs / 3)));
    if (temporizadorRenovacao.unref) temporizadorRenovacao.unref();
  };
  const fecharCanalProprio = () => {
    if (canalProprio && canal && canal.close) {
      try { canal.close(); } catch (_) { /* já fechado */ }
    }
  };

  // Injeção expressa, inclusive null para desligar o mecanismo,
  // manda sobre o padrão do aparelho.
  const locks = opcoes.locks !== undefined ? opcoes.locks
    : (typeof navigator !== 'undefined' ? navigator.locks : null);
  if (locks && locks.request && opcoes.usarLocks !== false) {
    let liberarTrava;
    const esperaLiberacao = new Promise((resolve) => {
      liberarTrava = resolve;
    });
    let sinalizar;
    const sinal = new Promise((resolve) => { sinalizar = resolve; });
    let sinalizado = false;
    const sinalizarUmaVez = (valor) => {
      if (!sinalizado) { sinalizado = true; sinalizar(valor); }
    };
    const controlador = opcoes.aguardar && opcoes.timeoutMs &&
      typeof AbortController !== 'undefined'
      ? new AbortController() : null;
    const opcoesTrava = { mode: 'exclusive',
      ifAvailable: !opcoes.aguardar };
    if (controlador) opcoesTrava.signal = controlador.signal;
    let pedido;
    try {
      pedido = Promise.resolve(locks.request(nome, opcoesTrava,
        async (trava) => {
          if (!trava) { sinalizarUmaVez(null); return; }
          sinalizarUmaVez(trava);
          await esperaLiberacao;
        }));
    } catch (erro) {
      pedido = Promise.reject(erro);
    }
    pedido.catch((erro) => sinalizarUmaVez({ erro }));
    let resultado;
    if (controlador) {
      resultado = await Promise.race([sinal,
        esperar(opcoes.timeoutMs).then(() => 'tempo-esgotado')]);
      if (resultado === 'tempo-esgotado') {
        controlador.abort();
        fecharCanalProprio();
        throw new ErroPreservacao('posse-ocupada',
          `posse ${nome} ocupada`, { nome });
      }
    } else {
      resultado = await sinal;
    }
    if (resultado && resultado.erro) {
      fecharCanalProprio();
      throw new ErroPreservacao('posse-indisponivel',
        `posse ${nome} indisponível: ${resultado.erro.message ||
          resultado.erro}`, { nome });
    }
    if (!resultado) {
      fecharCanalProprio();
      throw new ErroPreservacao('posse-ocupada',
        `posse ${nome} ocupada`, { nome });
    }
    posse.mecanismo = 'web-locks';
    posse.expiraEm = null;
    posse.renovar = async () => !posse.liberada;
    posse.validar = async () => validarPosse(posse);
    posse.liberar = async () => {
      if (posse.liberada) return false;
      posse.liberada = true;
      pararRenovacao();
      anunciar('posse-liberada', null);
      liberarTrava();
      await pedido.catch(() => {});
      fecharCanalProprio();
      return true;
    };
    anunciar('posse-adquirida', null);
    iniciarRenovacao();
    return posse;
  }

  const armazenamento = opcoes.armazenamento !== undefined
    ? opcoes.armazenamento : armazenamentoPadrao();
  if (armazenamento && armazenamento.getItem && armazenamento.setItem) {
    const agoraMs = Date.now();
    const existente = lerLease(armazenamento, nome);
    if (existente && existente.geracao !== geracao &&
        existente.expiraEm &&
        new Date(existente.expiraEm).getTime() > agoraMs) {
      fecharCanalProprio();
      throw new ErroPreservacao('posse-ocupada',
        `posse ${nome} ocupada`, { nome, donoId: existente.donoId,
          expiraEm: existente.expiraEm });
    }
    const gravarLease = () => {
      const expiraEm = new Date(Date.now() + ttlMs).toISOString();
      armazenamento.setItem(chavePosse(nome), JSON.stringify({
        nome, geracao, donoId, adquiridaEm, expiraEm,
        heartbeatEm: new Date().toISOString(),
      }));
      posse.expiraEm = expiraEm;
      return expiraEm;
    };
    gravarLease();
    const esperaConfirmacao = opcoes.esperaConfirmacaoMs ?? 15;
    if (esperaConfirmacao > 0) await esperar(esperaConfirmacao);
    const conferido = lerLease(armazenamento, nome);
    if (!conferido || conferido.geracao !== geracao) {
      fecharCanalProprio();
      throw new ErroPreservacao('posse-ocupada',
        `posse ${nome} assumida por outra geração`, { nome });
    }
    posse.mecanismo = 'lease';
    posse.validar = async () => {
      const base = validarPosse(posse);
      if (!base.valida) return base;
      const atual = lerLease(armazenamento, nome);
      if (!atual || atual.geracao !== geracao) {
        return { ...base, valida: false,
          motivos: [...base.motivos, 'lease assumido por outra geração'] };
      }
      return base;
    };
    posse.renovar = async () => {
      if (posse.liberada) return false;
      const atual = lerLease(armazenamento, nome);
      if (!atual || atual.geracao !== geracao) {
        posse.conflitoDetectado = true;
        return false;
      }
      anunciar('posse-renovada', gravarLease());
      return true;
    };
    posse.liberar = async () => {
      if (posse.liberada) return false;
      posse.liberada = true;
      pararRenovacao();
      const atual = lerLease(armazenamento, nome);
      if (atual && atual.geracao === geracao &&
          armazenamento.removeItem) {
        try { armazenamento.removeItem(chavePosse(nome)); } catch (_) {}
      }
      anunciar('posse-liberada', null);
      fecharCanalProprio();
      return true;
    };
    anunciar('posse-adquirida', posse.expiraEm);
    iniciarRenovacao();
    return posse;
  }

  const existenteMemoria = possesMemoria.get(nome);
  if (existenteMemoria && existenteMemoria.geracao !== geracao &&
      existenteMemoria.expiraEm > Date.now()) {
    fecharCanalProprio();
    throw new ErroPreservacao('posse-ocupada',
      `posse ${nome} ocupada nesta sessão`, { nome,
        donoId: existenteMemoria.donoId });
  }
  const registrarMemoria = () => {
    const expiraEmMs = Date.now() + ttlMs;
    possesMemoria.set(nome, { geracao, donoId, expiraEm: expiraEmMs });
    posse.expiraEm = new Date(expiraEmMs).toISOString();
    return posse.expiraEm;
  };
  registrarMemoria();
  posse.mecanismo = 'memoria';
  posse.validar = async () => {
    const base = validarPosse(posse);
    if (!base.valida) return base;
    const atual = possesMemoria.get(nome);
    if (!atual || atual.geracao !== geracao) {
      return { ...base, valida: false,
        motivos: [...base.motivos, 'posse assumida por outra geração'] };
    }
    return base;
  };
  posse.renovar = async () => {
    if (posse.liberada) return false;
    const atual = possesMemoria.get(nome);
    if (!atual || atual.geracao !== geracao) {
      posse.conflitoDetectado = true;
      return false;
    }
    anunciar('posse-renovada', registrarMemoria());
    return true;
  };
  posse.liberar = async () => {
    if (posse.liberada) return false;
    posse.liberada = true;
    pararRenovacao();
    const atual = possesMemoria.get(nome);
    if (atual && atual.geracao === geracao) possesMemoria.delete(nome);
    anunciar('posse-liberada', null);
    fecharCanalProprio();
    return true;
  };
  anunciar('posse-adquirida', posse.expiraEm);
  iniciarRenovacao();
  return posse;
}

async function exigirPosseValida(posse, etapa) {
  if (!posse) return;
  let resultado = null;
  if (typeof posse.validar === 'function') {
    resultado = await posse.validar();
  }
  const validacao = typeof resultado === 'boolean'
    ? { valida: resultado, motivos: resultado ? [] : ['posse inválida'] }
    : (resultado && typeof resultado === 'object'
      ? resultado : validarPosse(posse));
  if (!validacao.valida) {
    throw new ErroPreservacao('posse-perdida',
      `posse perdida antes de ${etapa}`,
      { etapa, geracao: posse.geracao, motivos: validacao.motivos });
  }
}

// ------------------------------------------------------------------
// Arquivos na raiz OPFS ou memória compatível: somente
// getDirectoryHandle, getFileHandle, createWritable, getFile e
// removeEntry, com enumeração quando a raiz a oferece e catálogo
// mais diário como fonte dos identificadores quando ela não enumera.
// ------------------------------------------------------------------

function exigirRaiz(raiz) {
  if (!raiz || typeof raiz.getDirectoryHandle !== 'function' ||
      typeof raiz.getFileHandle !== 'function' ||
      typeof raiz.removeEntry !== 'function') {
    throw new ErroPreservacao('raiz-invalida',
      'raiz precisa de getDirectoryHandle, getFileHandle e removeEntry');
  }
  return raiz;
}

const ehAusente = (erro) => !!erro &&
  (erro.name === 'NotFoundError' || erro.code === 'ENOENT');

async function obterPasta(raiz, partes, criar = false) {
  let atual = raiz;
  for (const parte of partes) {
    atual = await atual.getDirectoryHandle(parte, { create: criar });
  }
  return atual;
}

async function pastaSeExistir(raiz, partes) {
  try { return await obterPasta(raiz, partes, false); } catch (erro) {
    if (ehAusente(erro) || erro.name === 'TypeMismatchError') return null;
    throw erro;
  }
}

async function handleArquivoSeExistir(pasta, nome) {
  try { return await pasta.getFileHandle(nome); } catch (erro) {
    if (ehAusente(erro) || erro.name === 'TypeMismatchError') return null;
    throw erro;
  }
}

async function removerSeExistir(pasta, nome, opcoes = {}) {
  try {
    await pasta.removeEntry(nome, opcoes);
    return true;
  } catch (erro) {
    if (ehAusente(erro)) return false;
    throw erro;
  }
}

function normalizarFonte(arquivo) {
  const fonte = arquivo && arquivo.arquivo !== undefined &&
    !(arquivo instanceof Blob) && !ArrayBuffer.isView(arquivo)
    ? arquivo.arquivo : arquivo;
  if (typeof Blob !== 'undefined' && fonte instanceof Blob) {
    return { bytes: fonte.size, tipo: fonte.type || 'video/mp4',
      nome: fonte.name || null,
      async trecho(inicio, fim) {
        return new Uint8Array(
          await fonte.slice(inicio, fim).arrayBuffer());
      } };
  }
  let bytes = null;
  if (fonte instanceof Uint8Array) bytes = fonte;
  else if (ArrayBuffer.isView(fonte)) {
    bytes = new Uint8Array(fonte.buffer, fonte.byteOffset,
      fonte.byteLength);
  } else if (fonte instanceof ArrayBuffer) bytes = new Uint8Array(fonte);
  else if (fonte && fonte.bytes instanceof Uint8Array) bytes = fonte.bytes;
  if (bytes) {
    return { bytes: bytes.length, tipo: 'video/mp4', nome: null,
      async trecho(inicio, fim) { return bytes.subarray(inicio, fim); } };
  }
  throw new ErroPreservacao('arquivo-invalido',
    'arquivo deve ser Blob, File, Uint8Array ou ArrayBuffer');
}

async function impressaoFonte(fonte) {
  const resumo = new Sha256();
  for (let inicio = 0; inicio < fonte.bytes; inicio += TAMANHO_TRECHO) {
    resumo.atualizar(await fonte.trecho(inicio,
      Math.min(fonte.bytes, inicio + TAMANHO_TRECHO)));
  }
  return resumo.hex();
}

async function impressaoArquivoHandle(handle) {
  const arquivo = await handle.getFile();
  const resumo = new Sha256();
  for (let inicio = 0; inicio < arquivo.size; inicio += TAMANHO_TRECHO) {
    const fim = Math.min(arquivo.size, inicio + TAMANHO_TRECHO);
    resumo.atualizar(new Uint8Array(
      await arquivo.slice(inicio, fim).arrayBuffer()));
  }
  return { bytes: arquivo.size, sha256: resumo.hex() };
}

async function gravarFonte(pasta, nome, fonte, opcoes = {}) {
  const handle = await pasta.getFileHandle(nome, { create: true });
  const escrita = await handle.createWritable();
  const resumo = new Sha256();
  let gravados = 0;
  try {
    for (let inicio = 0; inicio < fonte.bytes; inicio += TAMANHO_TRECHO) {
      const fim = Math.min(fonte.bytes, inicio + TAMANHO_TRECHO);
      const trecho = await fonte.trecho(inicio, fim);
      await escrita.write(trecho);
      resumo.atualizar(trecho);
      gravados = fim;
      if (opcoes.aoProgresso) {
        opcoes.aoProgresso({ etapa: opcoes.etapa || 'gravando',
          bytesGravados: gravados, bytesTotal: fonte.bytes });
      }
      if (opcoes.aoTrecho) await opcoes.aoTrecho(gravados);
    }
    await escrita.close();
  } catch (erro) {
    try { await escrita.abort(); } catch (_) { /* escrita encerrada */ }
    throw erro;
  }
  return { handle, bytes: fonte.bytes, sha256: resumo.hex() };
}

async function gravarBytes(pasta, nome, bytes) {
  return gravarFonte(pasta, nome, normalizarFonte(bytes));
}

// Promove temporário a definitivo: mover quando o aparelho oferece,
// copiar em trechos conferindo a impressão quando não oferece. O
// definitivo é relido e conferido nos dois caminhos.
async function promoverArquivo(pasta, nomeTemporario, nomeDefinitivo,
    esperado, opcoes = {}) {
  const handleTemporario = await pasta.getFileHandle(nomeTemporario);
  let rota = 'copia';
  if (typeof handleTemporario.move === 'function' &&
      opcoes.permitirMover !== false) {
    try {
      await handleTemporario.move(nomeDefinitivo);
      rota = 'mover';
    } catch (_) { rota = 'copia'; }
  }
  if (rota === 'copia') {
    const arquivo = await handleTemporario.getFile();
    const gravado = await gravarFonte(pasta, nomeDefinitivo,
      normalizarFonte(arquivo),
      { aoProgresso: opcoes.aoProgresso, etapa: 'promovendo',
        aoTrecho: opcoes.aoTrecho });
    if (esperado && gravado.sha256 !== esperado.sha256) {
      throw new ErroPreservacao('promocao-divergente',
        'cópia do definitivo diverge do temporário',
        { esperado: esperado.sha256, medido: gravado.sha256 });
    }
    await removerSeExistir(pasta, nomeTemporario);
  }
  const handleDefinitivo = await pasta.getFileHandle(nomeDefinitivo);
  const relido = await impressaoArquivoHandle(handleDefinitivo);
  if (esperado && (relido.sha256 !== esperado.sha256 ||
      relido.bytes !== esperado.bytes)) {
    throw new ErroPreservacao('definitivo-divergente',
      'definitivo relido diverge do esperado',
      { esperado, medido: relido });
  }
  return { rota, ...relido };
}

async function lerJson(pasta, nome) {
  const handle = await handleArquivoSeExistir(pasta, nome);
  if (!handle) return { existe: false, valor: null, erro: null };
  try {
    const texto = await (await handle.getFile()).text();
    return { existe: true, valor: JSON.parse(texto), erro: null,
      bytes: texto.length };
  } catch (erro) {
    return { existe: true, valor: null, erro };
  }
}

// JSON gravado em temporário, relido, promovido e relido de novo no
// definitivo: o fecho só vale com a leitura de volta igual.
async function gravarJsonRelido(pasta, nome, valor) {
  const texto = `${JSON.stringify(valor, null, 2)}\n`;
  const temporario = `${nome}.tmp`;
  await gravarBytes(pasta, temporario, new TextEncoder().encode(texto));
  const relidoTemporario = await lerJson(pasta, temporario);
  if (relidoTemporario.erro ||
      canonicalizar(relidoTemporario.valor) !== canonicalizar(valor)) {
    throw new ErroPreservacao('json-temporario-divergente',
      `${temporario} relido diverge do gravado`);
  }
  const bytes = new TextEncoder().encode(texto).length;
  await promoverArquivo(pasta, temporario, nome,
    { bytes, sha256: impressaoBytes(new TextEncoder().encode(texto)) });
  const relido = await lerJson(pasta, nome);
  if (relido.erro || canonicalizar(relido.valor) !== canonicalizar(valor)) {
    throw new ErroPreservacao('json-definitivo-divergente',
      `${nome} relido diverge do gravado`);
  }
  return relido.valor;
}

async function listarEntradas(pasta) {
  if (!pasta) return null;
  const entradas = [];
  const registrar = (nome, kind, handle) => {
    if (typeof nome === 'string' && nome) {
      entradas.push({ nome, kind: kind || (handle && handle.kind) || null,
        handle: handle || null });
    }
  };
  try {
    if (typeof pasta.entries === 'function') {
      for await (const par of pasta.entries()) {
        if (Array.isArray(par)) registrar(par[0], par[1] && par[1].kind,
          par[1]);
      }
      return entradas;
    }
    if (typeof pasta.values === 'function') {
      for await (const handle of pasta.values()) {
        registrar(handle && handle.name, handle && handle.kind, handle);
      }
      return entradas;
    }
    if (typeof pasta.keys === 'function') {
      for await (const nome of pasta.keys()) {
        let kind = null;
        let handle = null;
        try {
          handle = await pasta.getDirectoryHandle(nome);
          kind = 'directory';
        } catch (_) {
          try {
            handle = await pasta.getFileHandle(nome);
            kind = 'file';
          } catch (_) { kind = null; }
        }
        registrar(nome, kind, handle);
      }
      return entradas;
    }
    if (pasta.entradas instanceof Map) {
      for (const [nome, handle] of pasta.entradas) {
        registrar(nome, handle && handle.kind, handle);
      }
      return entradas;
    }
    if (typeof pasta[Symbol.asyncIterator] === 'function') {
      for await (const par of pasta) {
        if (Array.isArray(par)) registrar(par[0], par[1] && par[1].kind,
          par[1]);
        else if (par && par.name) registrar(par.name, par.kind, par);
      }
      return entradas;
    }
  } catch (_) { return null; }
  return null;
}

async function contaLegadoSaida(raiz) {
  const pasta = await pastaSeExistir(raiz, [PASTA_LEGADO_SAIDA]);
  if (!pasta) {
    return { presente: false, bytes: 0, arquivos: 0, apagado: false };
  }
  let bytes = 0;
  let arquivos = 0;
  let enumeravel = true;
  const visitar = async (atual, profundidade) => {
    if (profundidade > 8) return;
    const entradas = await listarEntradas(atual);
    if (!entradas) { enumeravel = false; return; }
    for (const entrada of entradas) {
      if (entrada.kind === 'directory') {
        const sub = entrada.handle ||
          await atual.getDirectoryHandle(entrada.nome).catch(() => null);
        if (sub) await visitar(sub, profundidade + 1);
      } else {
        arquivos += 1;
        const handle = entrada.handle ||
          await handleArquivoSeExistir(atual, entrada.nome);
        if (handle) bytes += (await handle.getFile()).size;
      }
    }
  };
  await visitar(pasta, 0);
  return { presente: true, bytes: enumeravel ? bytes : null,
    arquivos: enumeravel ? arquivos : null, apagado: false };
}

async function lerDiarioGuardado(raiz) {
  const pasta = await pastaSeExistir(raiz, [PASTA_PRODUTOS]);
  if (!pasta) {
    return { existe: false, diario: criarDiario(),
      validacao: validarDiario([]) };
  }
  const lido = await lerJson(pasta, NOME_DIARIO);
  if (!lido.existe) {
    return { existe: false, diario: criarDiario(),
      validacao: validarDiario([]) };
  }
  if (lido.erro) {
    return { existe: true, diario: null, erro: lido.erro,
      validacao: { valido: false, total: 0, cabeca: null,
        defeitos: [defeitoPreservacao('diário guardado',
          String(lido.erro.message || lido.erro), 'JSON legível')] } };
  }
  return { existe: true, diario: lido.valor,
    validacao: validarDiario(lido.valor) };
}

async function lerCatalogoGuardado(raiz) {
  const pasta = await pastaSeExistir(raiz, [PASTA_PRODUTOS]);
  if (!pasta) return { existe: false, catalogo: criarCatalogo(),
    validacao: validarCatalogo(criarCatalogo()) };
  const lido = await lerJson(pasta, NOME_CATALOGO);
  if (!lido.existe) {
    const catalogo = criarCatalogo();
    return { existe: false, catalogo, validacao: validarCatalogo(catalogo) };
  }
  if (lido.erro) {
    return { existe: true, catalogo: null, erro: lido.erro,
      validacao: { valido: false,
        defeitos: [defeitoPreservacao('catálogo guardado',
          String(lido.erro.message || lido.erro), 'JSON legível')] } };
  }
  return { existe: true, catalogo: lido.valor,
    validacao: validarCatalogo(lido.valor) };
}

async function lerAncoraGuardada(raiz, metadados) {
  if (metadados && typeof metadados.get === 'function') {
    try {
      const bruto = await metadados.get(CHAVE_ANCORA_METADADOS);
      if (bruto != null && bruto !== '') {
        const valor = typeof bruto === 'string' ? JSON.parse(bruto)
          : bruto;
        return { ancora: valor, origem: 'metadados', erro: null };
      }
    } catch (erro) {
      return { ancora: null, origem: 'metadados', erro };
    }
  }
  const lido = await lerJson(raiz, NOME_ARQUIVO_ANCORA);
  if (!lido.existe) return { ancora: null, origem: null, erro: null };
  if (lido.erro) return { ancora: null, origem: 'arquivo', erro: lido.erro };
  return { ancora: lido.valor, origem: 'arquivo', erro: null };
}

async function gravarAncoraGuardada(raiz, metadados, ancora) {
  if (metadados && typeof metadados.set === 'function') {
    // Texto canônico: o mesmo valor serve a metadados de texto e de
    // objeto, e a leitura de volta confere a forma inteira.
    await metadados.set(CHAVE_ANCORA_METADADOS, canonicalizar(ancora));
    const relida = await lerAncoraGuardada(raiz, metadados);
    if (!relida.ancora ||
        canonicalizar(relida.ancora) !== canonicalizar(ancora)) {
      throw new ErroPreservacao('ancora-relida-divergente',
        'âncora relida dos metadados diverge da gravada');
    }
    return { ancora: relida.ancora, origem: 'metadados' };
  }
  const relida = await gravarJsonRelido(raiz, NOME_ARQUIVO_ANCORA, ancora);
  return { ancora: relida, origem: 'arquivo' };
}

function registroDiarioDoProduto(diario, produtoId, manifestoImpressao) {
  const registros = diario && Array.isArray(diario.registros)
    ? diario.registros : [];
  return [...registros].reverse().find((registro) =>
    registro.produtoId === produtoId &&
    (!manifestoImpressao ||
      (registro.dados &&
        registro.dados.manifestoImpressao === manifestoImpressao))) || null;
}

async function inspecionarProduto(raiz, produtoId, opcoes = {}) {
  const pasta = await pastaSeExistir(raiz, [PASTA_PRODUTOS, produtoId]);
  const resultado = {
    produtoId, pastaExiste: !!pasta, temVideo: false,
    temTemporario: false, temManifesto: false, manifesto: null,
    manifestoValido: false, manifestoDefeitos: [], videoBytes: null,
    videoSha256: null, videoConfere: null, temporarioBytes: null,
    temporarioSha256: null, temporarioConfere: null, temMarcador: false,
    marcador: null, marcadorConfere: null,
  };
  if (!pasta) return resultado;
  const manifestoLido = await lerJson(pasta, NOME_MANIFIESTO);
  resultado.temManifesto = manifestoLido.existe;
  if (manifestoLido.existe && !manifestoLido.erro) {
    resultado.manifesto = manifestoLido.valor;
    const validacao = validarManifestoFinalizacao(manifestoLido.valor,
      { produtoId });
    resultado.manifestoValido = validacao.valido;
    resultado.manifestoDefeitos = validacao.defeitos;
  } else if (manifestoLido.erro) {
    resultado.manifestoDefeitos = [defeitoPreservacao('manifesto',
      String(manifestoLido.erro.message || manifestoLido.erro),
      'JSON legível')];
  }
  const handleVideo = await handleArquivoSeExistir(pasta, NOME_VIDEO);
  resultado.temVideo = !!handleVideo;
  if (handleVideo) {
    const arquivo = await handleVideo.getFile();
    resultado.videoBytes = arquivo.size;
    if (opcoes.verificarHash) {
      const medido = await impressaoArquivoHandle(handleVideo);
      resultado.videoSha256 = medido.sha256;
    }
    if (resultado.manifestoValido) {
      const esperado = resultado.manifesto.arquivo;
      resultado.videoConfere = resultado.videoBytes === esperado.bytes &&
        (!opcoes.verificarHash ||
          resultado.videoSha256 === esperado.sha256);
    }
  }
  const handleTemporario = await handleArquivoSeExistir(pasta,
    NOME_VIDEO_TEMPORARIO);
  resultado.temTemporario = !!handleTemporario;
  if (handleTemporario) {
    const arquivo = await handleTemporario.getFile();
    resultado.temporarioBytes = arquivo.size;
    if (opcoes.verificarHash || opcoes.hashTemporario) {
      const medido = await impressaoArquivoHandle(handleTemporario);
      resultado.temporarioSha256 = medido.sha256;
    }
    if (resultado.manifestoValido) {
      const esperado = resultado.manifesto.arquivo;
      resultado.temporarioConfere =
        resultado.temporarioBytes === esperado.bytes &&
        (!resultado.temporarioSha256 ||
          resultado.temporarioSha256 === esperado.sha256);
    }
  }
  const marcadorLido = await lerJson(pasta, NOME_MARCADOR);
  resultado.temMarcador = marcadorLido.existe;
  if (marcadorLido.existe && !marcadorLido.erro) {
    resultado.marcador = marcadorLido.valor;
    resultado.marcadorConfere = !!resultado.manifesto &&
      marcadorLido.valor.produtoId === produtoId &&
      marcadorLido.valor.manifestoImpressao ===
        resultado.manifesto.impressao &&
      marcadorLido.valor.impressao ===
        impressaoRegistro(marcadorLido.valor);
  } else if (marcadorLido.existe) {
    resultado.marcadorConfere = false;
  }
  return resultado;
}

async function idsProdutosConhecidos(raiz, diario, catalogo) {
  const ids = new Set();
  const pasta = await pastaSeExistir(raiz, [PASTA_PRODUTOS]);
  let enumeravel = false;
  if (pasta) {
    const entradas = await listarEntradas(pasta);
    if (entradas) {
      enumeravel = true;
      for (const entrada of entradas) {
        if (entrada.kind === 'directory' && idProdutoValido(entrada.nome)) {
          ids.add(entrada.nome);
        }
      }
    }
  }
  if (catalogo && Array.isArray(catalogo.entradas)) {
    for (const entrada of catalogo.entradas) {
      if (idProdutoValido(entrada.produtoId)) ids.add(entrada.produtoId);
    }
  }
  const registros = diario && Array.isArray(diario.registros)
    ? diario.registros : [];
  for (const registro of registros) {
    if (idProdutoValido(registro.produtoId)) ids.add(registro.produtoId);
  }
  return { ids: [...ids].sort(), enumeravel };
}

function entradaCatalogoDeInspecao(inspecao, estado, motivos, opcoes = {}) {
  const manifesto = inspecao.manifesto;
  return normalizarEntradaCatalogo({
    produtoId: inspecao.produtoId,
    estado,
    caminho: `${PASTA_PRODUTOS}/${inspecao.produtoId}/${NOME_VIDEO}`,
    bytes: manifesto && manifesto.arquivo
      ? manifesto.arquivo.bytes : inspecao.videoBytes,
    sha256: manifesto && manifesto.arquivo
      ? manifesto.arquivo.sha256 : inspecao.videoSha256,
    manifestoImpressao: manifesto ? manifesto.impressao : null,
    identidades: manifesto ? manifesto.identidades : {},
    preservadoEm: manifesto ? manifesto.criadoEm : null,
    atualizadoEm: opcoes.atualizadoEm || null,
    motivos: motivos || [],
    ...(opcoes.descartadoEm ? { descartadoEm: opcoes.descartadoEm } : {}),
  });
}

async function comPosse(opcoes, trabalho) {
  if (opcoes.posse === false) return trabalho(null);
  if (opcoes.posse) {
    await exigirPosseValida(opcoes.posse, 'início');
    return trabalho(opcoes.posse);
  }
  const posse = await adquirirPosse(opcoes.posseOpcoes || {});
  try {
    return await trabalho(posse);
  } finally {
    await posse.liberar().catch(() => {});
  }
}

// ------------------------------------------------------------------
// Preservar um produto: temporário conferido, definitivo promovido
// e relido, manifesto auxiliar relido, diário encadeado, catálogo,
// marcador e âncora fora da cadeia. Repetir a mesma preservação
// completa o que falta e não duplica registro nenhum; conteúdo
// divergente no mesmo identificador vai para quarentena lógica sem
// sobrescrever o que já está guardado.
// ------------------------------------------------------------------

export async function preservarProduto(opcoes = {}) {
  const raiz = exigirRaiz(opcoes.raiz);
  const fonte = normalizarFonte(opcoes.arquivo ?? opcoes.bytes ??
    opcoes.video);
  const identidades = normalizarIdentidades(opcoes.identidades || {});
  const relatorio = opcoes.relatorio || {};
  const sha256Arquivo = typeof opcoes.sha256Arquivo === 'string' &&
      /^[0-9a-f]{64}$/.test(opcoes.sha256Arquivo)
    ? opcoes.sha256Arquivo : await impressaoFonte(fonte);
  const produtoId = exigirIdProduto(opcoes.produtoId || opcoes.id ||
    derivarProdutoId(identidades, sha256Arquivo));
  if (!opcoes.produtoId && !opcoes.id &&
      !identidades.pacoteId && !identidades.hashPacote &&
      !identidades.slug && !identidades.manchete) {
    throw new ErroPreservacao('identidades-ausentes',
      'preservar pede identidades da peça ou produtoId expresso');
  }
  const agora = resolverAgora(opcoes);
  const maquina = criarMaquinaSalvamento('ocioso', { agora });
  const passagem = criarMaquinaPassagem(opcoes.passagem || 1, { agora });
  passagem.transitar('iniciar', agora);
  maquina.transitar('iniciar', agora);
  const avisos = [];
  let ultimoRenovar = Date.now();
  const renovarSePreciso = async (posse) => {
    if (posse && posse.renovar && posse.ttlMs &&
        Date.now() - ultimoRenovar > posse.ttlMs / 3) {
      ultimoRenovar = Date.now();
      await posse.renovar();
    }
  };

  try {
    return await comPosse(opcoes, async (posse) => {
      const caminho = `${PASTA_PRODUTOS}/${produtoId}/${NOME_VIDEO}`;
      const resultadoBase = { produtoId, caminho,
        bytes: fonte.bytes, sha256: sha256Arquivo,
        maquina: null, passagem: null, avisos };
      const fecharMaquina = () => {
        resultadoBase.maquina = { estado: maquina.estado,
          historico: maquina.historico };
        resultadoBase.passagem = { numero: passagem.numero,
          tentativas: passagem.tentativas, estado: passagem.estado,
          historico: passagem.historico };
      };

      const pastaProdutos = await obterPasta(raiz, [PASTA_PRODUTOS], true);
      const pasta = await obterPasta(raiz, [PASTA_PRODUTOS, produtoId],
        true);
      const diarioGuardado = await lerDiarioGuardado(raiz);
      const catalogoGuardado = await lerCatalogoGuardado(raiz);
      const ancoraGuardada = await lerAncoraGuardada(raiz,
        opcoes.metadados);
      const inspecao = await inspecionarProduto(raiz, produtoId,
        { verificarHash: true, hashTemporario: true });

      const divergencias = [];
      if (inspecao.temManifesto && !inspecao.manifestoValido) {
        divergencias.push('manifesto existente inválido');
      }
      if (inspecao.manifestoValido) {
        const esperado = validarManifestoFinalizacao(inspecao.manifesto,
          { produtoId, bytes: fonte.bytes, sha256: sha256Arquivo,
            identidades });
        if (!esperado.valido) {
          divergencias.push(
            'manifesto existente diverge das identidades ou do arquivo');
        }
      }
      if (inspecao.temVideo &&
          (inspecao.videoBytes !== fonte.bytes ||
            inspecao.videoSha256 !== sha256Arquivo)) {
        divergencias.push('vídeo definitivo existente diverge do arquivo');
      }
      if (divergencias.length) {
        maquina.transitar('divergencia', agora);
        passagem.transitar('concluir', agora);
        fecharMaquina();
        return { ...resultadoBase, estado: 'quarentena',
          jaPreservado: false, motivos: divergencias,
          manifesto: inspecao.manifesto };
      }

      // Vídeo: temporário gravado e conferido, promovido e relido.
      // Definitivo idêntico já presente dispensa a gravação inteira.
      // Fonte já no armazenamento do aparelho move direto para o
      // definitivo quando o mecanismo oferece, sem duplicar um
      // arquivo de centenas de megabytes; sem move, copia em trechos.
      let rotaPromocao = null;
      if (inspecao.temVideo) {
        maquina.transitar('video-ja-promovido', agora);
      } else if (opcoes.moverFonte && opcoes.fonteHandle &&
          typeof opcoes.fonteHandle.move === 'function' &&
          !inspecao.temTemporario) {
        let moveu = false;
        try {
          await exigirPosseValida(posse, 'mover o definitivo');
          await opcoes.fonteHandle.move(pasta, NOME_VIDEO);
          moveu = true;
        } catch (_) { moveu = false; }
        if (moveu) {
          rotaPromocao = 'mover-fonte';
          const handleDefinitivo = await pasta.getFileHandle(NOME_VIDEO);
          const relido = await impressaoArquivoHandle(handleDefinitivo);
          if (relido.sha256 !== sha256Arquivo ||
              relido.bytes !== fonte.bytes) {
            maquina.transitar('divergencia', agora);
            passagem.transitar('concluir', agora);
            fecharMaquina();
            return { ...resultadoBase, estado: 'quarentena',
              jaPreservado: false, rotaPromocao,
              motivos: ['definitivo movido diverge da fonte'] };
          }
          maquina.transitar('gravar-temporario', agora);
          maquina.transitar('temporario-gravado', agora);
          maquina.transitar('temporario-conferido', agora);
          maquina.transitar('promovido', agora);
        } else {
          maquina.transitar('gravar-temporario', agora);
          const gravado = await gravarFonte(pasta, NOME_VIDEO_TEMPORARIO,
            fonte, { aoProgresso: opcoes.aoProgresso,
              etapa: 'gravando-temporario',
              aoTrecho: () => renovarSePreciso(posse) });
          if (gravado.sha256 !== sha256Arquivo) {
            throw new ErroPreservacao('temporario-divergente',
              'temporário gravado diverge da fonte');
          }
          maquina.transitar('temporario-gravado', agora);
          const handleTemporario = await pasta.getFileHandle(
            NOME_VIDEO_TEMPORARIO);
          const relidoTemporario = await impressaoArquivoHandle(
            handleTemporario);
          if (relidoTemporario.sha256 !== sha256Arquivo ||
              relidoTemporario.bytes !== fonte.bytes) {
            maquina.transitar('divergencia', agora);
            passagem.transitar('concluir', agora);
            fecharMaquina();
            return { ...resultadoBase, estado: 'quarentena',
              jaPreservado: false,
              motivos: ['temporário relido diverge da fonte'] };
          }
          maquina.transitar('temporario-conferido', agora);
          await exigirPosseValida(posse, 'promover o definitivo');
          const promovido = await promoverArquivo(pasta,
            NOME_VIDEO_TEMPORARIO, NOME_VIDEO,
            { bytes: fonte.bytes, sha256: sha256Arquivo },
            { aoProgresso: opcoes.aoProgresso,
              aoTrecho: () => renovarSePreciso(posse) });
          rotaPromocao = promovido.rota;
          maquina.transitar('promovido', agora);
        }
      } else {
        maquina.transitar('gravar-temporario', agora);
        const temporarioConfere = inspecao.temTemporario &&
          inspecao.temporarioBytes === fonte.bytes &&
          inspecao.temporarioSha256 === sha256Arquivo;
        if (!temporarioConfere) {
          await exigirPosseValida(posse, 'gravar o temporário');
          const gravado = await gravarFonte(pasta, NOME_VIDEO_TEMPORARIO,
            fonte, { aoProgresso: opcoes.aoProgresso,
              etapa: 'gravando-temporario',
              aoTrecho: () => renovarSePreciso(posse) });
          if (gravado.sha256 !== sha256Arquivo) {
            throw new ErroPreservacao('temporario-divergente',
              'temporário gravado diverge da fonte');
          }
        }
        maquina.transitar('temporario-gravado', agora);
        const handleTemporario = await pasta.getFileHandle(
          NOME_VIDEO_TEMPORARIO);
        const relidoTemporario = await impressaoArquivoHandle(
          handleTemporario);
        if (relidoTemporario.sha256 !== sha256Arquivo ||
            relidoTemporario.bytes !== fonte.bytes) {
          maquina.transitar('divergencia', agora);
          passagem.transitar('concluir', agora);
          fecharMaquina();
          return { ...resultadoBase, estado: 'quarentena',
            jaPreservado: false,
            motivos: ['temporário relido diverge da fonte'] };
        }
        maquina.transitar('temporario-conferido', agora);
        await exigirPosseValida(posse, 'promover o definitivo');
        const promovido = await promoverArquivo(pasta,
          NOME_VIDEO_TEMPORARIO, NOME_VIDEO,
          { bytes: fonte.bytes, sha256: sha256Arquivo },
          { aoProgresso: opcoes.aoProgresso,
            aoTrecho: () => renovarSePreciso(posse) });
        rotaPromocao = promovido.rota;
        maquina.transitar('promovido', agora);
      }

      // Manifesto auxiliar: mesmo relatório reaproveita o manifesto
      // existente; relatório novo gera revisão nomeada no diário.
      const relatorioImpressao = impressaoValor(clonarJson(relatorio));
      const manifestoExistente = inspecao.manifestoValido
        ? inspecao.manifesto : null;
      const manifestoReaproveitado = !!manifestoExistente &&
        manifestoExistente.relatorioImpressao === relatorioImpressao;
      const manifesto = manifestoReaproveitado ? manifestoExistente
        : criarManifestoFinalizacao({ produtoId, identidades,
            arquivo: { nome: NOME_VIDEO, bytes: fonte.bytes,
              sha256: sha256Arquivo },
            relatorio, agora,
            geracaoPosse: posse ? posse.geracao : null });
      if (!manifestoReaproveitado) {
        await exigirPosseValida(posse, 'gravar o manifesto');
        const relido = await gravarJsonRelido(pasta, NOME_MANIFIESTO,
          manifesto);
        const validacao = validarManifestoFinalizacao(relido,
          { produtoId, bytes: fonte.bytes, sha256: sha256Arquivo });
        if (!validacao.valido ||
            relido.impressao !== manifesto.impressao) {
          throw new ErroPreservacao('manifesto-relido-divergente',
            'manifesto relido diverge do gravado',
            { defeitos: validacao.defeitos });
        }
      }
      maquina.transitar('manifesto-gravado', agora);

      // Diário encadeado: registro novo somente quando esta revisão
      // do manifesto ainda não está na cadeia.
      let diario = diarioGuardado.diario;
      let registroDiario = null;
      let diarioAcrescentado = false;
      if (!diarioGuardado.validacao.valido) {
        maquina.transitar('divergencia', agora);
        passagem.transitar('concluir', agora);
        fecharMaquina();
        return { ...resultadoBase, estado: 'quarentena',
          jaPreservado: false, manifesto, rotaPromocao,
          motivos: ['diário guardado inválido, cadeia em quarentena'],
          defeitos: diarioGuardado.validacao.defeitos };
      }
      registroDiario = registroDiarioDoProduto(diario, produtoId,
        manifesto.impressao);
      if (!registroDiario) {
        await exigirPosseValida(posse, 'registrar no diário');
        registroDiario = criarRegistroDiario({ diario,
          tipo: manifestoExistente && !manifestoReaproveitado
            ? 'manifesto-atualizado' : 'produto-preservado',
          produtoId, agora,
          dados: { manifestoImpressao: manifesto.impressao,
            arquivoSha256: sha256Arquivo, bytes: fonte.bytes, caminho } });
        diario = criarDiario([...diario.registros, registroDiario]);
        const relido = await gravarJsonRelido(pastaProdutos, NOME_DIARIO,
          diario);
        const validacao = validarDiario(relido);
        if (!validacao.valido) {
          throw new ErroPreservacao('diario-relido-divergente',
            'diário relido diverge do gravado',
            { defeitos: validacao.defeitos });
        }
        diario = relido;
        diarioAcrescentado = true;
      }
      maquina.transitar('diario-registrado', agora);

      // Catálogo: entrada desta revisão, reconstruído da inspeção
      // quando o guardado está ilegível.
      let catalogo = catalogoGuardado.catalogo;
      if (!catalogoGuardado.validacao.valido || !catalogo) {
        avisos.push('catálogo guardado ilegível, reconstruído');
        catalogo = await reconstruirCatalogo(raiz, diario,
          catalogoGuardado.catalogo, { agora });
      }
      const entradaAnterior = escolherDoCatalogo(catalogo, produtoId);
      const entradaNova = normalizarEntradaCatalogo({
        produtoId, estado: 'preservado', caminho,
        bytes: fonte.bytes, sha256: sha256Arquivo,
        manifestoImpressao: manifesto.impressao, identidades,
        preservadoEm: manifesto.criadoEm,
        atualizadoEm: entradaAnterior
          ? entradaAnterior.atualizadoEm : agora,
        motivos: [],
      });
      const catalogoNovo = adicionarAoCatalogo(catalogo, entradaNova,
        { em: agora, permitirAtualizacaoManifesto: true });
      const catalogoMudou = canonicalizar(catalogoNovo) !==
        canonicalizar(catalogo);
      if (catalogoMudou) {
        await exigirPosseValida(posse, 'atualizar o catálogo');
        catalogo = await gravarJsonRelido(pastaProdutos, NOME_CATALOGO,
          catalogoNovo);
        const validacao = validarCatalogo(catalogo);
        if (!validacao.valido) {
          throw new ErroPreservacao('catalogo-relido-divergente',
            'catálogo relido diverge do gravado',
            { defeitos: validacao.defeitos });
        }
      } else {
        catalogo = catalogoNovo;
      }
      maquina.transitar('catalogo-atualizado', agora);

      // Marcador de finalização desta revisão.
      const validacaoDiario = validarDiario(diario);
      const marcadorEsperado = {
        formato: FORMATO_MARCADOR, versao: VERSAO_PRESERVACAO,
        produtoId, estado: 'preservado',
        manifestoImpressao: manifesto.impressao,
        diarioSequencia: registroDiario.sequencia,
        diarioCabeca: validacaoDiario.cabeca,
        em: agora,
      };
      marcadorEsperado.impressao = impressaoRegistro(marcadorEsperado);
      // Marcador que confere com esta revisão fica como está: ele
      // registra a cabeça da cadeia no fecho dele.
      let marcador = inspecao.marcadorConfere ? inspecao.marcador : null;
      if (!marcador) {
        await exigirPosseValida(posse, 'gravar o marcador');
        marcador = await gravarJsonRelido(pasta, NOME_MARCADOR,
          marcadorEsperado);
      }
      maquina.transitar('marcador-gravado', agora);

      // Âncora fora da cadeia: divergência da âncora guardada mantém
      // a âncora e coloca o fecho em quarentena lógica.
      const conferenciaAncora = validarAncoraECadeia(
        ancoraGuardada.ancora, diario, { catalogo });
      let ancora = ancoraGuardada.ancora;
      let origemAncora = ancoraGuardada.origem;
      if (conferenciaAncora.estado === 'ancora-divergente' ||
          conferenciaAncora.estado === 'cadeia-truncada' ||
          conferenciaAncora.estado === 'ancora-invalida' ||
          ancoraGuardada.erro) {
        maquina.transitar('divergencia', agora);
        passagem.transitar('concluir', agora);
        fecharMaquina();
        return { ...resultadoBase, estado: 'quarentena',
          jaPreservado: false, manifesto, marcador, rotaPromocao,
          diario: { total: validacaoDiario.total,
            cabeca: validacaoDiario.cabeca,
            sequencia: registroDiario.sequencia,
            acrescentado: diarioAcrescentado },
          catalogoEntrada: escolherDoCatalogo(catalogo, produtoId),
          ancora, origemAncora,
          motivos: [`âncora guardada em estado ` +
            `${ancoraGuardada.erro ? 'ilegível'
              : conferenciaAncora.estado}`] };
      }
      const ancoraNova = criarAncora({ diario, catalogo,
        agora: ancora && ancora.cabeca === validacaoDiario.cabeca &&
            ancora.catalogoImpressao === impressaoCatalogo(catalogo)
          ? ancora.em : agora });
      if (!ancora ||
          canonicalizar(ancora) !== canonicalizar(ancoraNova)) {
        await exigirPosseValida(posse, 'gravar a âncora');
        const gravada = await gravarAncoraGuardada(raiz,
          opcoes.metadados, ancoraNova);
        ancora = gravada.ancora;
        origemAncora = gravada.origem;
      }
      maquina.transitar('ancora-gravada', agora);
      passagem.transitar('concluir', agora);
      fecharMaquina();

      const jaPreservado = inspecao.temVideo && manifestoReaproveitado &&
        !diarioAcrescentado && !catalogoMudou;
      return { ...resultadoBase, estado: 'preservado', jaPreservado,
        manifesto, marcador, rotaPromocao,
        diario: { total: validacaoDiario.total,
          cabeca: validacaoDiario.cabeca,
          sequencia: registroDiario.sequencia,
          acrescentado: diarioAcrescentado },
        catalogoEntrada: escolherDoCatalogo(catalogo, produtoId),
        ancora, origemAncora,
        espaco: contaEspacoPorEscopo(
          listarCatalogo(catalogo, { incluirDescartados: true }),
          { bytesNovoProduto: fonte.bytes,
            rotaCopia: rotaPromocao !== 'mover' }) };
    });
  } catch (erro) {
    if (maquina.pode('falhar')) maquina.transitar('falhar', agora);
    if (passagem.pode('falhar')) passagem.transitar('falhar', agora);
    erro.maquina = { estado: maquina.estado, historico: maquina.historico };
    erro.passagem = { numero: passagem.numero,
      tentativas: passagem.tentativas, estado: passagem.estado,
      historico: passagem.historico };
    throw erro;
  }
}

async function reconstruirCatalogo(raiz, diario, catalogoAnterior,
    opcoes = {}) {
  const { ids } = await idsProdutosConhecidos(raiz, diario,
    catalogoAnterior);
  const entradas = [];
  for (const produtoId of ids) {
    const anterior = catalogoAnterior
      ? escolherDoCatalogo(catalogoAnterior, produtoId) : null;
    const inspecao = await inspecionarProduto(raiz, produtoId,
      { verificarHash: false });
    if (!inspecao.pastaExiste && !anterior) continue;
    const noDiario = !!registroDiarioDoProduto(diario, produtoId,
      inspecao.manifesto ? inspecao.manifesto.impressao : null);
    const classificacao = classificarRecuperacao({
      temVideo: inspecao.temVideo, temTemporario: inspecao.temTemporario,
      temManifesto: inspecao.temManifesto,
      manifestoValido: inspecao.manifestoValido,
      videoConfere: inspecao.videoConfere,
      temMarcador: inspecao.temMarcador,
      marcadorConfere: inspecao.marcadorConfere,
      noCatalogo: !!anterior, noDiario,
    });
    const estado = anterior && anterior.estado === 'descartado'
      ? 'descartado'
      : classificacao.quarentena ? 'quarentena' : 'preservado';
    entradas.push(entradaCatalogoDeInspecao(inspecao, estado,
      classificacao.motivos,
      { atualizadoEm: anterior ? anterior.atualizadoEm
          : (opcoes.agora || null),
        descartadoEm: anterior ? anterior.descartadoEm : null }));
  }
  return criarCatalogo(entradas, { em: opcoes.agora });
}

// ------------------------------------------------------------------
// Listagem e recuperação. Listar somente lê. Recuperar completa
// finalização interrompida, promove temporário conferido pelo
// manifesto, reconstrói catálogo, marca divergência em quarentena
// lógica e mantém o legado saida intacto; repetir a recuperação
// sobre o mesmo estado não altera registro nenhum.
// ------------------------------------------------------------------

export async function listarProdutosPreservados(raiz, opcoes = {}) {
  exigirRaiz(raiz);
  const diarioGuardado = await lerDiarioGuardado(raiz);
  const catalogoGuardado = await lerCatalogoGuardado(raiz);
  const ancoraGuardada = await lerAncoraGuardada(raiz, opcoes.metadados);
  const diario = diarioGuardado.diario || criarDiario();
  const catalogo = catalogoGuardado.catalogo || criarCatalogo();
  const conferenciaAncora = validarAncoraECadeia(ancoraGuardada.ancora,
    diario, { catalogo: catalogoGuardado.validacao.valido
      ? catalogo : null });
  const { ids, enumeravel } = await idsProdutosConhecidos(raiz, diario,
    catalogo);
  const produtos = [];
  for (const produtoId of ids) {
    const entrada = escolherDoCatalogo(catalogo, produtoId);
    const inspecao = await inspecionarProduto(raiz, produtoId,
      { verificarHash: !!opcoes.verificarHash });
    const noDiario = !!registroDiarioDoProduto(diario, produtoId,
      inspecao.manifesto ? inspecao.manifesto.impressao : null);
    const classificacao = classificarRecuperacao({
      temVideo: inspecao.temVideo, temTemporario: inspecao.temTemporario,
      temManifesto: inspecao.temManifesto,
      manifestoValido: inspecao.manifestoValido,
      videoConfere: inspecao.videoConfere,
      temporarioConfere: inspecao.temporarioConfere,
      temMarcador: inspecao.temMarcador,
      marcadorConfere: inspecao.marcadorConfere,
      noCatalogo: !!entrada, noDiario,
    });
    const estado = entrada && entrada.estado === 'descartado'
      ? 'descartado'
      : classificacao.quarentena ? 'quarentena'
      : entrada ? entrada.estado : 'incompleto';
    if (estado === 'descartado' && !opcoes.incluirDescartados) continue;
    produtos.push({
      produtoId, estado, classe: classificacao.classe,
      acao: classificacao.acao, motivos: classificacao.motivos,
      caminho: `${PASTA_PRODUTOS}/${produtoId}/${NOME_VIDEO}`,
      bytes: inspecao.manifesto && inspecao.manifesto.arquivo
        ? inspecao.manifesto.arquivo.bytes : inspecao.videoBytes,
      sha256: inspecao.manifesto && inspecao.manifesto.arquivo
        ? inspecao.manifesto.arquivo.sha256 : inspecao.videoSha256,
      manifestoImpressao: inspecao.manifesto
        ? inspecao.manifesto.impressao : null,
      identidades: inspecao.manifesto
        ? inspecao.manifesto.identidades
        : (entrada ? entrada.identidades : {}),
      preservadoEm: inspecao.manifesto
        ? inspecao.manifesto.criadoEm
        : (entrada ? entrada.preservadoEm : null),
      temVideo: inspecao.temVideo,
      temTemporario: inspecao.temTemporario,
      noCatalogo: !!entrada, noDiario,
    });
  }
  produtos.sort((a, b) => {
    const tempoA = a.preservadoEm || '';
    const tempoB = b.preservadoEm || '';
    if (tempoA !== tempoB) return tempoA > tempoB ? -1 : 1;
    return a.produtoId < b.produtoId ? -1 : 1;
  });
  return {
    produtos, total: produtos.length, enumeravel,
    diario: { existe: diarioGuardado.existe,
      valido: diarioGuardado.validacao.valido,
      total: diarioGuardado.validacao.total,
      cabeca: diarioGuardado.validacao.cabeca,
      defeitos: diarioGuardado.validacao.defeitos },
    catalogo: { existe: catalogoGuardado.existe,
      valido: catalogoGuardado.validacao.valido,
      defeitos: catalogoGuardado.validacao.defeitos },
    ancora: { presente: !!ancoraGuardada.ancora,
      origem: ancoraGuardada.origem, estado: conferenciaAncora.estado,
      valido: conferenciaAncora.valido },
    legadoSaida: await contaLegadoSaida(raiz),
  };
}

export async function recuperarProdutos(raiz, metadadosOuOpcoes = {}) {
  exigirRaiz(raiz);
  const opcoes = metadadosOuOpcoes &&
      (typeof metadadosOuOpcoes.get === 'function' ||
        typeof metadadosOuOpcoes.set === 'function')
    ? { metadados: metadadosOuOpcoes } : (metadadosOuOpcoes || {});
  const agora = resolverAgora(opcoes);
  const verificarHash = opcoes.verificarHash !== false;

  return comPosse(opcoes, async (posse) => {
    const alteracoes = [];
    const pastaProdutos = await obterPasta(raiz, [PASTA_PRODUTOS], true);
    let diarioGuardado = await lerDiarioGuardado(raiz);
    let catalogoGuardado = await lerCatalogoGuardado(raiz);
    const ancoraGuardada = await lerAncoraGuardada(raiz,
      opcoes.metadados);
    let diario = diarioGuardado.diario || criarDiario();
    const cadeiaValida = diarioGuardado.validacao.valido;
    const conferenciaAncora = validarAncoraECadeia(
      ancoraGuardada.ancora, diario);
    const cadeiaEmQuarentena = !cadeiaValida ||
      conferenciaAncora.estado === 'ancora-divergente' ||
      conferenciaAncora.estado === 'cadeia-truncada' ||
      conferenciaAncora.estado === 'ancora-invalida' ||
      !!ancoraGuardada.erro;

    const { ids, enumeravel } = await idsProdutosConhecidos(raiz, diario,
      catalogoGuardado.catalogo);
    const catalogoAnterior = catalogoGuardado.catalogo;
    const entradasNovas = [];
    const produtos = [];

    for (const produtoId of ids) {
      const anterior = catalogoAnterior
        ? escolherDoCatalogo(catalogoAnterior, produtoId) : null;
      let inspecao = await inspecionarProduto(raiz, produtoId,
        { verificarHash, hashTemporario: true });
      const registroExistente = registroDiarioDoProduto(diario, produtoId,
        inspecao.manifesto ? inspecao.manifesto.impressao : null);
      let classificacao = classificarRecuperacao({
        temVideo: inspecao.temVideo,
        temTemporario: inspecao.temTemporario,
        temManifesto: inspecao.temManifesto,
        manifestoValido: inspecao.manifestoValido,
        videoConfere: inspecao.videoConfere,
        temporarioConfere: inspecao.temporarioConfere,
        temMarcador: inspecao.temMarcador,
        marcadorConfere: inspecao.marcadorConfere,
        noCatalogo: !!anterior, noDiario: !!registroExistente,
      });
      const acoesProduto = [];
      const descartado = anterior && anterior.estado === 'descartado';

      if (!descartado &&
          classificacao.acao === 'promover-temporario-e-completar') {
        await exigirPosseValida(posse, 'promover temporário recuperado');
        const pasta = await obterPasta(raiz,
          [PASTA_PRODUTOS, produtoId], false);
        await promoverArquivo(pasta, NOME_VIDEO_TEMPORARIO, NOME_VIDEO,
          { bytes: inspecao.manifesto.arquivo.bytes,
            sha256: inspecao.manifesto.arquivo.sha256 });
        acoesProduto.push('temporario-promovido');
        alteracoes.push({ produtoId, acao: 'temporario-promovido' });
        inspecao = await inspecionarProduto(raiz, produtoId,
          { verificarHash, hashTemporario: true });
        classificacao = classificarRecuperacao({
          temVideo: inspecao.temVideo,
          temTemporario: inspecao.temTemporario,
          temManifesto: inspecao.temManifesto,
          manifestoValido: inspecao.manifestoValido,
          videoConfere: inspecao.videoConfere,
          temporarioConfere: inspecao.temporarioConfere,
          temMarcador: inspecao.temMarcador,
          marcadorConfere: inspecao.marcadorConfere,
          noCatalogo: !!anterior, noDiario: !!registroExistente,
        });
      }

      let registroDiario = registroExistente;
      const completavel = !descartado && !classificacao.quarentena &&
        inspecao.temVideo && inspecao.manifestoValido &&
        inspecao.videoConfere !== false;
      if (completavel && !registroDiario && !cadeiaEmQuarentena) {
        await exigirPosseValida(posse, 'registrar recuperação no diário');
        registroDiario = criarRegistroDiario({ diario,
          tipo: 'produto-preservado', produtoId, agora,
          dados: { manifestoImpressao: inspecao.manifesto.impressao,
            arquivoSha256: inspecao.manifesto.arquivo.sha256,
            bytes: inspecao.manifesto.arquivo.bytes,
            caminho: `${PASTA_PRODUTOS}/${produtoId}/${NOME_VIDEO}`,
            recuperado: true } });
        diario = criarDiario([...diario.registros, registroDiario]);
        diario = await gravarJsonRelido(pastaProdutos, NOME_DIARIO,
          diario);
        acoesProduto.push('diario-completado');
        alteracoes.push({ produtoId, acao: 'diario-completado' });
      }

      if (completavel && registroDiario &&
          (!inspecao.temMarcador || inspecao.marcadorConfere === false)) {
        await exigirPosseValida(posse, 'gravar marcador recuperado');
        const validacaoDiario = validarDiario(diario);
        const marcador = {
          formato: FORMATO_MARCADOR, versao: VERSAO_PRESERVACAO,
          produtoId, estado: 'preservado',
          manifestoImpressao: inspecao.manifesto.impressao,
          diarioSequencia: registroDiario.sequencia,
          diarioCabeca: validacaoDiario.cabeca, em: agora,
        };
        marcador.impressao = impressaoRegistro(marcador);
        const pasta = await obterPasta(raiz,
          [PASTA_PRODUTOS, produtoId], false);
        await gravarJsonRelido(pasta, NOME_MARCADOR, marcador);
        inspecao.temMarcador = true;
        inspecao.marcador = marcador;
        inspecao.marcadorConfere = true;
        acoesProduto.push('marcador-completado');
        alteracoes.push({ produtoId, acao: 'marcador-completado' });
      }

      const estadoFinal = descartado ? 'descartado'
        : classificacao.quarentena ? 'quarentena'
        : completavel ? 'preservado' : 'incompleto';
      const motivos = classificacao.quarentena
        ? classificacao.motivos : [];
      const entrada = entradaCatalogoDeInspecao(inspecao, estadoFinal,
        motivos, { atualizadoEm: anterior ? anterior.atualizadoEm : agora,
          descartadoEm: anterior ? anterior.descartadoEm : null });
      if (anterior &&
          canonicalizar(entradaSemAtualizacao(entrada)) !==
            canonicalizar(entradaSemAtualizacao(anterior))) {
        entrada.atualizadoEm = agora;
      }
      entradasNovas.push(entrada);
      produtos.push({ produtoId, estado: estadoFinal,
        classe: classificacao.classe, acao: classificacao.acao,
        acoes: acoesProduto, motivos,
        caminho: entrada.caminho, bytes: entrada.bytes,
        sha256: entrada.sha256,
        manifestoImpressao: entrada.manifestoImpressao,
        identidades: entrada.identidades,
        preservadoEm: entrada.preservadoEm });
    }

    // Catálogo reconstruído da inspeção, gravado somente quando a
    // forma nova difere da guardada.
    const catalogoNovo = criarCatalogo(entradasNovas, { em: agora });
    if (catalogoAnterior &&
        canonicalizar(entradasNovas) ===
          canonicalizar(listarCatalogo(catalogoAnterior,
            { incluirDescartados: true, ordem: 'produtoId' }))) {
      catalogoNovo.atualizadoEm = catalogoAnterior.atualizadoEm;
      catalogoNovo.impressao = impressaoCatalogo(catalogoNovo);
    }
    let catalogo = catalogoGuardado.catalogo;
    if (!catalogoGuardado.validacao.valido || !catalogo ||
        canonicalizar(catalogoNovo) !== canonicalizar(catalogo)) {
      await exigirPosseValida(posse, 'reconstruir o catálogo');
      catalogo = await gravarJsonRelido(pastaProdutos, NOME_CATALOGO,
        catalogoNovo);
      alteracoes.push({ produtoId: null, acao: 'catalogo-reconstruido' });
    }

    // Âncora nova somente com cadeia íntegra ou avançada sobre o
    // prefixo ancorado; divergência mantém a âncora guardada.
    let ancora = ancoraGuardada.ancora;
    let origemAncora = ancoraGuardada.origem;
    let estadoAncora = conferenciaAncora.estado;
    if (!cadeiaEmQuarentena) {
      const ancoraNova = criarAncora({ diario, catalogo,
        agora: ancora && ancora.cabeca === validarDiario(diario).cabeca &&
            ancora.catalogoImpressao === impressaoCatalogo(catalogo)
          ? ancora.em : agora });
      if (!ancora ||
          canonicalizar(ancora) !== canonicalizar(ancoraNova)) {
        await exigirPosseValida(posse, 'atualizar a âncora');
        const gravada = await gravarAncoraGuardada(raiz,
          opcoes.metadados, ancoraNova);
        ancora = gravada.ancora;
        origemAncora = gravada.origem;
        alteracoes.push({ produtoId: null, acao: 'ancora-atualizada' });
      }
      estadoAncora = validarAncoraECadeia(ancora, diario,
        { catalogo }).estado;
    }

    const validacaoDiarioFinal = validarDiario(diario);
    return {
      produtos, total: produtos.length, enumeravel,
      alteracoes, totalAlteracoes: alteracoes.length,
      diario: { valido: validacaoDiarioFinal.valido,
        total: validacaoDiarioFinal.total,
        cabeca: validacaoDiarioFinal.cabeca,
        defeitos: validacaoDiarioFinal.defeitos },
      cadeia: { estado: estadoAncora,
        quarentena: cadeiaEmQuarentena },
      ancora: { presente: !!ancora, origem: origemAncora,
        estado: estadoAncora, valor: ancora },
      catalogo,
      legadoSaida: await contaLegadoSaida(raiz),
      espaco: contaEspacoPorEscopo(entradasNovas),
    };
  });
}
