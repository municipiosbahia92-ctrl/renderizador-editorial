'use strict';

// Histórico por acontecimentos do Renderizador Editorial.
//
// Módulo puro: nenhuma função lê ou grava armazenamento, rede ou relógio
// implícito além do instante padrão quando o chamador o omite. Cada
// operação devolve um estado novo e não altera o estado recebido.
//
// Um acontecimento tem esquema fechado (chaves exatas em todos os
// níveis), tipo dentro da taxonomia fechada abaixo, sequência própria
// por pauta + fluxo e envelope com origin, installation, flow,
// previous, ancestor, parent e branch. O encadeamento é o SHA-256 do
// JSON canônico do acontecimento sem o próprio hash, calculado com o
// Sha256/sha256Texto do núcleo.
//
// previous é o acontecimento anterior no mesmo fluxo; parent é o pai
// causal imediato (o mesmo previous dentro do fluxo e o ponto de
// ramificação no primeiro acontecimento de um fluxo ramificado);
// ancestor é o ponto de ramificação herdado pelo fluxo inteiro (null
// no fluxo principal e no fluxo de migração). Ramificação é sempre em
// nível de fluxo: divergir cria um fluxo novo, nunca uma segunda
// sequência dentro do mesmo fluxo.

import { Sha256, sha256Texto } from './nucleo.js?v=0.12.4';

export const FORMATO_HISTORICO_EVENTOS =
  'historico-acontecimentos-renderizador-editorial';
export const VERSAO_HISTORICO_EVENTOS = '2.0';
export const VERSAO_ESQUEMA_ACONTECIMENTO = 1;
export const FLUXO_PRINCIPAL = 'principal';
export const FLUXO_MIGRACAO_LEGADO = 'migracao-legado';

export const ORIGENS_ACONTECIMENTO = Object.freeze(
  ['local', 'importado', 'migrado', 'mesclado', 'sistema']);
export const ESTADOS_RESERVA = Object.freeze(
  ['reservada', 'consumida', 'expirada', 'cancelada']);

// Taxonomia fechada: tipo, sentido e campos exatos do payload. Payload
// fora desta lista, com campo a mais ou a menos, reprova na validação.
// A única carga opaca é `original` de historico.migrado: o registro
// legado inteiro, preservado como JSON sem interpretação, conferido
// pelo hashOriginal.
export const TAXONOMIA_ACONTECIMENTOS = Object.freeze([
  { tipo: 'pauta.registrada', descricao: 'Pauta e textos entram no histórico',
    campos: ['titulo', 'materia', 'legenda', 'portal', 'slug', 'nivel',
      'formatoVisual', 'encerramento', 'pacoteId', 'hashPacote',
      'hashMontagem', 'pacoteGeradoEm', 'arquivoPacote',
      'duracaoSegundos', 'duracaoQuadros', 'cartazes'] },
  { tipo: 'pauta.lida', descricao: 'Pacote da pauta lido',
    campos: ['arquivoPacote', 'leiturasTotal'] },
  { tipo: 'pauta.textos-atualizados', descricao: 'Título, matéria ou legenda vigentes mudaram',
    campos: ['titulo', 'materia', 'legenda'] },
  { tipo: 'pauta.ocultada', descricao: 'Pauta ocultada da lista, sem apagar acontecimentos',
    campos: ['motivo'] },
  { tipo: 'pauta.restaurada', descricao: 'Pauta volta à lista',
    campos: ['motivo'] },
  { tipo: 'cartazes.declarados', descricao: 'Declaração leve dos cartazes do pacote',
    campos: ['cartazes'] },
  { tipo: 'qualidade.selecionada', descricao: 'Qualidade de saída escolhida',
    campos: ['qualidade'] },
  { tipo: 'renderizacao.iniciada', descricao: 'Renderização começou',
    campos: ['qualidade', 'versaoAplicativo', 'checkpointId'] },
  { tipo: 'renderizacao.retomada', descricao: 'Renderização retomada de ponto guardado',
    campos: ['qualidade', 'versaoAplicativo', 'checkpointId'] },
  { tipo: 'renderizacao.concluida', descricao: 'Renderização concluída e conferida',
    campos: ['estado', 'qualidade', 'versaoAplicativo', 'arquivoVideo',
      'bytesVideo', 'relatorio'] },
  { tipo: 'renderizacao.concluida-com-defeito', descricao: 'Renderização concluída com defeito nomeado',
    campos: ['estado', 'qualidade', 'versaoAplicativo', 'arquivoVideo',
      'bytesVideo', 'relatorio'] },
  { tipo: 'renderizacao.cancelada', descricao: 'Tentativa cancelada',
    campos: ['estado', 'qualidade', 'erro'] },
  { tipo: 'renderizacao.falhou', descricao: 'Tentativa falhou',
    campos: ['estado', 'qualidade', 'erro'] },
  { tipo: 'fluxo.ramificado', descricao: 'Primeiro acontecimento de um fluxo ramificado',
    campos: ['novoFluxoId', 'motivo'] },
  { tipo: 'ancora.criada', descricao: 'Âncora das cabeças vigentes registrada',
    campos: ['ancoraId', 'rotulo', 'hashAncora', 'cabecas'] },
  { tipo: 'lacuna.detectada', descricao: 'Lacuna de sequência detectada',
    campos: ['fluxoId', 'sequencias', 'motivo'] },
  { tipo: 'lacuna.resolvida', descricao: 'Lacuna de sequência resolvida',
    campos: ['fluxoId', 'sequencias', 'resolucao'] },
  { tipo: 'historico.exportado', descricao: 'Exportação com ponto de corte realizada',
    campos: ['hashManifesto', 'totalEventos', 'totalPautas'] },
  { tipo: 'historico.importado', descricao: 'Importação aplicada',
    campos: ['hashManifesto', 'totalEventos', 'adicionados',
      'duplicados', 'conflitos'] },
  { tipo: 'historico.mesclado', descricao: 'Mesclagem de históricos aplicada',
    campos: ['adicionados', 'duplicados', 'conflitos', 'cabecasOrigem'] },
  { tipo: 'historico.migrado', descricao: 'Registro legado migrado, original preservado',
    campos: ['legadoId', 'hashOriginal', 'original'] },
  { tipo: 'produto.preservado', descricao: 'Produto preservado no catálogo do aparelho',
    campos: ['produtoId', 'estado', 'bytesVideo', 'sha256', 'passagem'] },
  { tipo: 'produto.preservacao-falhou', descricao: 'Preservação do produto não concluída',
    campos: ['produtoId', 'estado', 'bytesVideo', 'erro'] },
  { tipo: 'salvamento.tentativa', descricao: 'Tentativa de salvamento registrada antes da folha',
    campos: ['produtoId', 'origem', 'bytesVideo', 'arquivoVideo'] },
  { tipo: 'salvamento.desfecho', descricao: 'Desfecho da folha de salvamento, distinto da presença em Fotos',
    campos: ['produtoId', 'origem', 'desfecho', 'bytesVideo', 'arquivoVideo'] },
  { tipo: 'taxa.segunda-passagem', descricao: 'Decisão da segunda passagem pela taxa entregue',
    campos: ['estado', 'desfecho', 'taxaEntregueMbps',
      'taxaSolicitadaBps', 'taxaSolicitadaNovaBps', 'motivos'] },
  { tipo: 'checkpoint.criado', descricao: 'Checkpoint retomável criado',
    campos: ['checkpointId', 'hashPacote', 'proximoPasso', 'totalPassos'] },
].map((entrada) => Object.freeze({
  ...entrada, campos: Object.freeze([...entrada.campos]),
})));

export const TIPOS_ACONTECIMENTO = Object.freeze(
  TAXONOMIA_ACONTECIMENTOS.map((entrada) => entrada.tipo));
const CAMPOS_PAYLOAD = new Map(TAXONOMIA_ACONTECIMENTOS.map(
  (entrada) => [entrada.tipo, entrada.campos]));

// Esquema básico fechado do relatório guardado no histórico: só os
// campos abaixo entram; o relatório completo da renderização continua
// sendo o documento da sessão, e extrairRelatorioBasico recorta dele
// esta forma conferível.
export const ESQUEMA_RELATORIO_BASICO = Object.freeze({
  campos: Object.freeze(['versao', 'conferenciaAprovada', 'defeitos',
    'arquivo', 'qualidade', 'tempoMs', 'quadrosPorSegundo',
    'especificacoes']),
  defeito: Object.freeze(['item', 'medido', 'vigente']),
  arquivo: Object.freeze(['nome', 'bytes']),
  qualidade: Object.freeze(['id', 'nome']),
  especificacoes: Object.freeze(['duracaoSegundos', 'video', 'audio']),
  video: Object.freeze(['largura', 'altura', 'quadros', 'taxaMbps']),
  audio: Object.freeze(['canais', 'amostragemHz', 'taxaKbps']),
});

export class ErroHistoricoEventos extends Error {
  constructor(defeitos) {
    super(defeitos.map((d) =>
      `${d.item}: medido ${JSON.stringify(d.medido)}, ` +
      `esperado ${JSON.stringify(d.esperado)}`).join('; '));
    this.name = 'ErroHistoricoEventos';
    this.defeitos = defeitos;
  }
}

function defeito(codigo, item, medido, esperado) {
  return { codigo, item, medido: medido ?? null, esperado };
}
function lancarSeDefeitos(defeitos) {
  if (defeitos.length) throw new ErroHistoricoEventos(defeitos);
}

// ---------------------------------------------------------------------
// JSON canônico e hash
// ---------------------------------------------------------------------

function ehObjetoSimples(valor) {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) {
    return false;
  }
  const prototipo = Object.getPrototypeOf(valor);
  return prototipo === Object.prototype || prototipo === null;
}

// JSON canônico: chaves ordenadas por código, sem espaços, números
// finitos, -0 como 0. Valor fora do JSON (undefined, função, Date,
// BigInt, ciclo, número não finito) é recusa nomeada, nunca descarte
// silencioso — é o que permite preservar o original legado inteiro.
export function canonicalizarJson(valor) {
  const vistos = new Set();
  const escrever = (atual, caminho) => {
    if (atual === null) return 'null';
    if (typeof atual === 'boolean') return atual ? 'true' : 'false';
    if (typeof atual === 'number') {
      if (!Number.isFinite(atual)) {
        throw new ErroHistoricoEventos([defeito('json-invalido', caminho,
          String(atual), 'número finito')]);
      }
      return JSON.stringify(Object.is(atual, -0) ? 0 : atual);
    }
    if (typeof atual === 'string') return JSON.stringify(atual);
    if (Array.isArray(atual)) {
      if (vistos.has(atual)) {
        throw new ErroHistoricoEventos([defeito('json-invalido', caminho,
          'ciclo', 'JSON sem ciclos')]);
      }
      vistos.add(atual);
      const partes = atual.map((item, i) => escrever(item, `${caminho}[${i}]`));
      vistos.delete(atual);
      return `[${partes.join(',')}]`;
    }
    if (ehObjetoSimples(atual)) {
      if (vistos.has(atual)) {
        throw new ErroHistoricoEventos([defeito('json-invalido', caminho,
          'ciclo', 'JSON sem ciclos')]);
      }
      vistos.add(atual);
      const partes = Object.keys(atual).sort().map((chave) =>
        `${JSON.stringify(chave)}:${escrever(atual[chave], `${caminho}.${chave}`)}`);
      vistos.delete(atual);
      return `{${partes.join(',')}}`;
    }
    throw new ErroHistoricoEventos([defeito('json-invalido', caminho,
      typeof atual, 'valor JSON')]);
  };
  return escrever(valor, '$');
}

export function ehValorJson(valor) {
  try { canonicalizarJson(valor); return true; } catch (_) { return false; }
}

function clonarJson(valor) {
  return valor === undefined ? undefined
    : JSON.parse(canonicalizarJson(valor));
}

// Hash canônico incremental pelo Sha256 do núcleo, em blocos, para o
// manifesto de exportação não precisar da cadeia inteira numa string.
export function hashCanonico(valor) {
  const texto = canonicalizarJson(valor);
  const bytes = new TextEncoder().encode(texto);
  const resumo = new Sha256();
  for (let i = 0; i < bytes.length; i += 8192) {
    resumo.atualizar(bytes.subarray(i, i + 8192));
  }
  return resumo.hex();
}

function hashTextoCanonico(texto) {
  return sha256Texto(texto);
}

// ---------------------------------------------------------------------
// Validação estrutural fechada
// ---------------------------------------------------------------------

const PADRAO_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const PADRAO_HASH = /^[0-9a-f]{64}$/;
const PADRAO_INSTANTE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export function idValido(valor) {
  return typeof valor === 'string' && PADRAO_ID.test(valor);
}
export function hashValido(valor) {
  return typeof valor === 'string' && PADRAO_HASH.test(valor);
}
export function instanteValido(valor) {
  return typeof valor === 'string' && PADRAO_INSTANTE.test(valor) &&
    !Number.isNaN(Date.parse(valor)) &&
    new Date(valor).toISOString() === valor;
}

// Aceita Date, milissegundos ou texto ISO e devolve o instante
// canônico em UTC com milissegundos.
export function normalizarInstante(valor, item = 'instante') {
  const data = valor instanceof Date ? valor
    : typeof valor === 'number' ? new Date(valor)
    : typeof valor === 'string' ? new Date(valor)
    : null;
  if (!data || Number.isNaN(data.getTime())) {
    throw new ErroHistoricoEventos([defeito('instante-invalido', item,
      valor ?? null, 'instante ISO válido')]);
  }
  return data.toISOString();
}
function instanteOuPadrao(valor, item) {
  return valor == null ? new Date().toISOString()
    : normalizarInstante(valor, item);
}

function chavesExatas(objeto, campos, item, defeitos) {
  if (!ehObjetoSimples(objeto)) {
    defeitos.push(defeito('esquema', item,
      Array.isArray(objeto) ? 'lista' : typeof objeto, 'objeto'));
    return false;
  }
  for (const campo of campos) {
    if (!Object.hasOwn(objeto, campo)) {
      defeitos.push(defeito('campo-ausente', `${item}.${campo}`,
        null, 'presente'));
    }
  }
  for (const campo of Object.keys(objeto)) {
    if (!campos.includes(campo)) {
      defeitos.push(defeito('campo-fora-do-esquema', `${item}.${campo}`,
        objeto[campo] ?? null, `somente ${campos.join(', ')}`));
    }
  }
  return true;
}
function campoTexto(valor, item, defeitos, { naoVazio = false } = {}) {
  if (typeof valor !== 'string' || (naoVazio && !valor.trim())) {
    defeitos.push(defeito('esquema', item, valor ?? null,
      naoVazio ? 'texto preenchido' : 'texto'));
  }
}
function campoTextoOuNulo(valor, item, defeitos) {
  if (valor !== null && typeof valor !== 'string') {
    defeitos.push(defeito('esquema', item, valor ?? null, 'texto ou null'));
  }
}
function campoNumeroOuNulo(valor, item, defeitos) {
  if (valor !== null &&
      !(typeof valor === 'number' && Number.isFinite(valor))) {
    defeitos.push(defeito('esquema', item, valor ?? null, 'número ou null'));
  }
}
function campoInteiro(valor, item, defeitos, { minimo = null } = {}) {
  if (!Number.isInteger(valor) || (minimo !== null && valor < minimo)) {
    defeitos.push(defeito('esquema', item, valor ?? null,
      minimo === null ? 'inteiro' : `inteiro >= ${minimo}`));
  }
}
function campoInteiroOuNulo(valor, item, defeitos, opcoes = {}) {
  if (valor !== null) campoInteiro(valor, item, defeitos, opcoes);
}
function campoBooleano(valor, item, defeitos) {
  if (typeof valor !== 'boolean') {
    defeitos.push(defeito('esquema', item, valor ?? null, 'booleano'));
  }
}
function campoId(valor, item, defeitos) {
  if (!idValido(valor)) {
    defeitos.push(defeito('esquema', item, valor ?? null,
      'identificador [A-Za-z0-9._:-], até 200 caracteres'));
  }
}
function campoHash(valor, item, defeitos) {
  if (!hashValido(valor)) {
    defeitos.push(defeito('esquema', item, valor ?? null,
      'SHA-256 em 64 hexadecimais minúsculos'));
  }
}
function campoHashOuNulo(valor, item, defeitos) {
  if (valor !== null) campoHash(valor, item, defeitos);
}
function campoInstante(valor, item, defeitos) {
  if (!instanteValido(valor)) {
    defeitos.push(defeito('esquema', item, valor ?? null,
      'instante ISO UTC com milissegundos'));
  }
}
function campoInstanteOuNulo(valor, item, defeitos) {
  if (valor !== null) campoInstante(valor, item, defeitos);
}

function validarQualidade(valor, item, defeitos) {
  if (valor === null) return;
  if (!chavesExatas(valor, ['id', 'nome'], item, defeitos)) return;
  campoTextoOuNulo(valor.id, `${item}.id`, defeitos);
  campoTextoOuNulo(valor.nome, `${item}.nome`, defeitos);
}

function validarCartazes(valor, item, defeitos) {
  if (valor === null) return;
  if (!chavesExatas(valor, ['feed', 'stories'], item, defeitos)) return;
  for (const campo of ['feed', 'stories']) {
    const cartaz = valor[campo];
    if (!chavesExatas(cartaz,
        ['caminho', 'largura', 'altura', 'bytes', 'sha256'],
        `${item}.${campo}`, defeitos)) continue;
    campoTexto(cartaz.caminho, `${item}.${campo}.caminho`, defeitos,
      { naoVazio: true });
    campoInteiro(cartaz.largura, `${item}.${campo}.largura`, defeitos,
      { minimo: 1 });
    campoInteiro(cartaz.altura, `${item}.${campo}.altura`, defeitos,
      { minimo: 1 });
    campoInteiroOuNulo(cartaz.bytes, `${item}.${campo}.bytes`, defeitos,
      { minimo: 0 });
    campoHashOuNulo(cartaz.sha256, `${item}.${campo}.sha256`, defeitos);
  }
}

function validarCabeca(valor, item, defeitos) {
  if (!chavesExatas(valor,
      ['pautaId', 'flowId', 'sequence', 'eventId', 'hash'],
      item, defeitos)) return;
  campoId(valor.pautaId, `${item}.pautaId`, defeitos);
  campoId(valor.flowId, `${item}.flowId`, defeitos);
  campoInteiro(valor.sequence, `${item}.sequence`, defeitos, { minimo: 1 });
  campoId(valor.eventId, `${item}.eventId`, defeitos);
  campoHash(valor.hash, `${item}.hash`, defeitos);
}
function validarCabecas(valor, item, defeitos) {
  if (!Array.isArray(valor)) {
    defeitos.push(defeito('esquema', item, typeof valor, 'lista de cabeças'));
    return;
  }
  const vistos = new Set();
  valor.forEach((cabeca, i) => {
    validarCabeca(cabeca, `${item}[${i}]`, defeitos);
    if (ehObjetoSimples(cabeca)) {
      const chave = `${cabeca.pautaId}\0${cabeca.flowId}`;
      if (vistos.has(chave)) {
        defeitos.push(defeito('cabeca-duplicada', `${item}[${i}]`,
          chave.replace('\0', '/'), 'uma cabeça por pauta + fluxo'));
      }
      vistos.add(chave);
    }
  });
}

function validarDefeitosBasicos(valor, item, defeitos) {
  if (!Array.isArray(valor)) {
    defeitos.push(defeito('esquema', item, typeof valor, 'lista de defeitos'));
    return;
  }
  valor.forEach((entrada, i) => {
    if (!chavesExatas(entrada, ESQUEMA_RELATORIO_BASICO.defeito,
        `${item}[${i}]`, defeitos)) return;
    campoTexto(entrada.item, `${item}[${i}].item`, defeitos,
      { naoVazio: true });
    for (const campo of ['medido', 'vigente']) {
      if (!ehValorJson(entrada[campo])) {
        defeitos.push(defeito('esquema', `${item}[${i}].${campo}`,
          typeof entrada[campo], 'valor JSON'));
      }
    }
  });
}

// Validação básica fechada do relatório: forma exata, tipos e nada
// além disso — não julga se os valores medidos estão certos.
export function validarRelatorioBasico(relatorio, item = 'relatorio') {
  const defeitos = [];
  if (!chavesExatas(relatorio, ESQUEMA_RELATORIO_BASICO.campos,
      item, defeitos)) return defeitos;
  campoTexto(relatorio.versao, `${item}.versao`, defeitos, { naoVazio: true });
  campoBooleano(relatorio.conferenciaAprovada,
    `${item}.conferenciaAprovada`, defeitos);
  validarDefeitosBasicos(relatorio.defeitos, `${item}.defeitos`, defeitos);
  if (relatorio.arquivo !== null &&
      chavesExatas(relatorio.arquivo, ESQUEMA_RELATORIO_BASICO.arquivo,
        `${item}.arquivo`, defeitos)) {
    campoTextoOuNulo(relatorio.arquivo.nome, `${item}.arquivo.nome`, defeitos);
    campoInteiroOuNulo(relatorio.arquivo.bytes, `${item}.arquivo.bytes`,
      defeitos, { minimo: 0 });
  }
  validarQualidade(relatorio.qualidade, `${item}.qualidade`, defeitos);
  campoNumeroOuNulo(relatorio.tempoMs, `${item}.tempoMs`, defeitos);
  campoNumeroOuNulo(relatorio.quadrosPorSegundo,
    `${item}.quadrosPorSegundo`, defeitos);
  const esp = relatorio.especificacoes;
  if (chavesExatas(esp, ESQUEMA_RELATORIO_BASICO.especificacoes,
      `${item}.especificacoes`, defeitos)) {
    campoNumeroOuNulo(esp.duracaoSegundos,
      `${item}.especificacoes.duracaoSegundos`, defeitos);
    if (chavesExatas(esp.video, ESQUEMA_RELATORIO_BASICO.video,
        `${item}.especificacoes.video`, defeitos)) {
      for (const campo of ESQUEMA_RELATORIO_BASICO.video) {
        campoNumeroOuNulo(esp.video[campo],
          `${item}.especificacoes.video.${campo}`, defeitos);
      }
    }
    if (chavesExatas(esp.audio, ESQUEMA_RELATORIO_BASICO.audio,
        `${item}.especificacoes.audio`, defeitos)) {
      for (const campo of ESQUEMA_RELATORIO_BASICO.audio) {
        campoNumeroOuNulo(esp.audio[campo],
          `${item}.especificacoes.audio.${campo}`, defeitos);
      }
    }
  }
  return defeitos;
}

function numeroOuNulo(valor) {
  return typeof valor === 'number' && Number.isFinite(valor) ? valor : null;
}
function inteiroOuNulo(valor) {
  return Number.isInteger(valor) && valor >= 0 ? valor : null;
}
function textoOuNulo(valor) {
  return typeof valor === 'string' && valor ? valor : null;
}
function qualidadeBasica(valor) {
  if (!ehObjetoSimples(valor)) return null;
  const id = textoOuNulo(valor.id);
  const nome = textoOuNulo(valor.nome);
  return id || nome ? { id, nome } : null;
}
function defeitosBasicosDe(lista) {
  if (!Array.isArray(lista)) return [];
  return lista.filter((d) => ehObjetoSimples(d) &&
      typeof d.item === 'string' && d.item)
    .map((d) => ({
      item: d.item,
      medido: ehValorJson(d.medido ?? null) ? clonarJson(d.medido ?? null)
        : String(d.medido),
      vigente: ehValorJson(d.vigente ?? null) ? clonarJson(d.vigente ?? null)
        : String(d.vigente),
    }));
}

// Recorta do relatório completo da renderização a forma básica
// fechada guardada no acontecimento.
export function extrairRelatorioBasico(relatorio) {
  const fonte = ehObjetoSimples(relatorio) ? relatorio : {};
  const renderizacao = ehObjetoSimples(fonte.renderizacao)
    ? fonte.renderizacao : {};
  const esp = ehObjetoSimples(fonte.especificacoes)
    ? fonte.especificacoes : {};
  const video = ehObjetoSimples(esp.video) ? esp.video : {};
  const audio = ehObjetoSimples(esp.audio) ? esp.audio : {};
  const arquivo = ehObjetoSimples(fonte.arquivo) ? fonte.arquivo : null;
  const qualidade = qualidadeBasica(fonte.preset) ||
    qualidadeBasica(esp.preset) ||
    (renderizacao.preset
      ? qualidadeBasica({ id: renderizacao.preset,
          nome: renderizacao.presetNome })
      : null);
  return {
    versao: textoOuNulo(fonte.versao) || 'desconhecida',
    conferenciaAprovada: fonte.conferenciaAprovada === true,
    defeitos: defeitosBasicosDe(fonte.defeitos),
    arquivo: arquivo
      ? { nome: textoOuNulo(arquivo.nome),
          bytes: inteiroOuNulo(arquivo.bytes) }
      : null,
    qualidade,
    tempoMs: numeroOuNulo(renderizacao.tempoMs),
    quadrosPorSegundo: numeroOuNulo(renderizacao.quadrosPorSegundo),
    especificacoes: {
      duracaoSegundos: numeroOuNulo(esp.duracaoSegundos),
      video: {
        largura: numeroOuNulo(video.largura),
        altura: numeroOuNulo(video.altura),
        quadros: numeroOuNulo(video.quadros),
        taxaMbps: numeroOuNulo(video.taxaMbps),
      },
      audio: {
        canais: numeroOuNulo(audio.canais),
        amostragemHz: numeroOuNulo(audio.amostragemHz),
        taxaKbps: numeroOuNulo(audio.taxaKbps),
      },
    },
  };
}

function validarPayload(tipo, payload, item, defeitos) {
  const campos = CAMPOS_PAYLOAD.get(tipo);
  if (!campos) {
    defeitos.push(defeito('tipo-fora-da-taxonomia', item, tipo ?? null,
      TIPOS_ACONTECIMENTO.join(', ')));
    return;
  }
  if (!chavesExatas(payload, campos, item, defeitos)) return;
  const p = payload;
  switch (tipo) {
    case 'pauta.registrada': {
      for (const campo of ['titulo', 'materia', 'legenda', 'portal',
        'slug', 'formatoVisual', 'encerramento', 'pacoteId',
        'hashPacote', 'hashMontagem', 'pacoteGeradoEm']) {
        campoTexto(p[campo], `${item}.${campo}`, defeitos);
      }
      if (!(p.nivel === null || typeof p.nivel === 'string' ||
          (typeof p.nivel === 'number' && Number.isFinite(p.nivel)))) {
        defeitos.push(defeito('esquema', `${item}.nivel`, p.nivel,
          'texto, número ou null'));
      }
      campoTextoOuNulo(p.arquivoPacote, `${item}.arquivoPacote`, defeitos);
      campoNumeroOuNulo(p.duracaoSegundos, `${item}.duracaoSegundos`, defeitos);
      campoInteiroOuNulo(p.duracaoQuadros, `${item}.duracaoQuadros`,
        defeitos, { minimo: 0 });
      validarCartazes(p.cartazes, `${item}.cartazes`, defeitos);
      break;
    }
    case 'pauta.lida':
      campoTextoOuNulo(p.arquivoPacote, `${item}.arquivoPacote`, defeitos);
      campoInteiroOuNulo(p.leiturasTotal, `${item}.leiturasTotal`, defeitos,
        { minimo: 0 });
      break;
    case 'pauta.textos-atualizados':
      for (const campo of campos) {
        campoTexto(p[campo], `${item}.${campo}`, defeitos);
      }
      break;
    case 'pauta.ocultada':
    case 'pauta.restaurada':
      campoTextoOuNulo(p.motivo, `${item}.motivo`, defeitos);
      break;
    case 'cartazes.declarados':
      validarCartazes(p.cartazes, `${item}.cartazes`, defeitos);
      break;
    case 'qualidade.selecionada':
      validarQualidade(p.qualidade, `${item}.qualidade`, defeitos);
      break;
    case 'renderizacao.iniciada':
    case 'renderizacao.retomada':
      validarQualidade(p.qualidade, `${item}.qualidade`, defeitos);
      campoTextoOuNulo(p.versaoAplicativo, `${item}.versaoAplicativo`, defeitos);
      campoTextoOuNulo(p.checkpointId, `${item}.checkpointId`, defeitos);
      break;
    case 'renderizacao.concluida':
    case 'renderizacao.concluida-com-defeito': {
      const estadoEsperado = tipo === 'renderizacao.concluida'
        ? 'concluida' : 'concluida-com-defeito';
      if (p.estado !== estadoEsperado) {
        defeitos.push(defeito('esquema', `${item}.estado`, p.estado,
          estadoEsperado));
      }
      validarQualidade(p.qualidade, `${item}.qualidade`, defeitos);
      campoTextoOuNulo(p.versaoAplicativo, `${item}.versaoAplicativo`, defeitos);
      campoTextoOuNulo(p.arquivoVideo, `${item}.arquivoVideo`, defeitos);
      campoInteiroOuNulo(p.bytesVideo, `${item}.bytesVideo`, defeitos,
        { minimo: 0 });
      if (p.relatorio !== null) {
        defeitos.push(...validarRelatorioBasico(p.relatorio,
          `${item}.relatorio`));
      }
      break;
    }
    case 'renderizacao.cancelada':
    case 'renderizacao.falhou':
      campoTexto(p.estado, `${item}.estado`, defeitos, { naoVazio: true });
      validarQualidade(p.qualidade, `${item}.qualidade`, defeitos);
      if (p.erro !== null &&
          chavesExatas(p.erro, ['nome', 'mensagem'], `${item}.erro`, defeitos)) {
        campoTextoOuNulo(p.erro.nome, `${item}.erro.nome`, defeitos);
        campoTextoOuNulo(p.erro.mensagem, `${item}.erro.mensagem`, defeitos);
      }
      break;
    case 'fluxo.ramificado':
      campoId(p.novoFluxoId, `${item}.novoFluxoId`, defeitos);
      campoTextoOuNulo(p.motivo, `${item}.motivo`, defeitos);
      break;
    case 'ancora.criada':
      campoId(p.ancoraId, `${item}.ancoraId`, defeitos);
      campoTextoOuNulo(p.rotulo, `${item}.rotulo`, defeitos);
      campoHash(p.hashAncora, `${item}.hashAncora`, defeitos);
      validarCabecas(p.cabecas, `${item}.cabecas`, defeitos);
      break;
    case 'lacuna.detectada':
      campoId(p.fluxoId, `${item}.fluxoId`, defeitos);
      validarSequencias(p.sequencias, `${item}.sequencias`, defeitos);
      campoTextoOuNulo(p.motivo, `${item}.motivo`, defeitos);
      break;
    case 'lacuna.resolvida':
      campoId(p.fluxoId, `${item}.fluxoId`, defeitos);
      validarSequencias(p.sequencias, `${item}.sequencias`, defeitos);
      campoTextoOuNulo(p.resolucao, `${item}.resolucao`, defeitos);
      break;
    case 'historico.exportado':
      campoHashOuNulo(p.hashManifesto, `${item}.hashManifesto`, defeitos);
      campoInteiro(p.totalEventos, `${item}.totalEventos`, defeitos,
        { minimo: 0 });
      campoInteiro(p.totalPautas, `${item}.totalPautas`, defeitos,
        { minimo: 0 });
      break;
    case 'historico.importado':
      campoHashOuNulo(p.hashManifesto, `${item}.hashManifesto`, defeitos);
      for (const campo of ['totalEventos', 'adicionados', 'duplicados',
        'conflitos']) {
        campoInteiro(p[campo], `${item}.${campo}`, defeitos, { minimo: 0 });
      }
      break;
    case 'historico.mesclado':
      for (const campo of ['adicionados', 'duplicados', 'conflitos']) {
        campoInteiro(p[campo], `${item}.${campo}`, defeitos, { minimo: 0 });
      }
      validarCabecas(p.cabecasOrigem, `${item}.cabecasOrigem`, defeitos);
      break;
    case 'historico.migrado':
      campoTexto(p.legadoId, `${item}.legadoId`, defeitos, { naoVazio: true });
      campoHash(p.hashOriginal, `${item}.hashOriginal`, defeitos);
      if (!ehObjetoSimples(p.original) || !ehValorJson(p.original)) {
        defeitos.push(defeito('esquema', `${item}.original`,
          typeof p.original, 'objeto JSON do registro legado'));
      } else if (hashCanonico(p.original) !== p.hashOriginal) {
        defeitos.push(defeito('hash-original-divergente',
          `${item}.hashOriginal`, p.hashOriginal,
          hashCanonico(p.original)));
      }
      break;
    case 'produto.preservado':
      campoTextoOuNulo(p.produtoId, `${item}.produtoId`, defeitos);
      campoTexto(p.estado, `${item}.estado`, defeitos, { naoVazio: true });
      campoInteiroOuNulo(p.bytesVideo, `${item}.bytesVideo`, defeitos,
        { minimo: 0 });
      campoHashOuNulo(p.sha256, `${item}.sha256`, defeitos);
      campoInteiroOuNulo(p.passagem, `${item}.passagem`, defeitos,
        { minimo: 1 });
      break;
    case 'produto.preservacao-falhou':
      campoTextoOuNulo(p.produtoId, `${item}.produtoId`, defeitos);
      campoTexto(p.estado, `${item}.estado`, defeitos, { naoVazio: true });
      campoInteiroOuNulo(p.bytesVideo, `${item}.bytesVideo`, defeitos,
        { minimo: 0 });
      if (p.erro !== null &&
          chavesExatas(p.erro, ['nome', 'mensagem'], `${item}.erro`, defeitos)) {
        campoTextoOuNulo(p.erro.nome, `${item}.erro.nome`, defeitos);
        campoTextoOuNulo(p.erro.mensagem, `${item}.erro.mensagem`, defeitos);
      }
      break;
    case 'salvamento.tentativa':
      campoTextoOuNulo(p.produtoId, `${item}.produtoId`, defeitos);
      campoTexto(p.origem, `${item}.origem`, defeitos, { naoVazio: true });
      campoInteiroOuNulo(p.bytesVideo, `${item}.bytesVideo`, defeitos,
        { minimo: 0 });
      campoTextoOuNulo(p.arquivoVideo, `${item}.arquivoVideo`, defeitos);
      break;
    case 'salvamento.desfecho':
      campoTextoOuNulo(p.produtoId, `${item}.produtoId`, defeitos);
      campoTexto(p.origem, `${item}.origem`, defeitos, { naoVazio: true });
      campoTexto(p.desfecho, `${item}.desfecho`, defeitos,
        { naoVazio: true });
      campoInteiroOuNulo(p.bytesVideo, `${item}.bytesVideo`, defeitos,
        { minimo: 0 });
      campoTextoOuNulo(p.arquivoVideo, `${item}.arquivoVideo`, defeitos);
      break;
    case 'taxa.segunda-passagem':
      campoTexto(p.estado, `${item}.estado`, defeitos, { naoVazio: true });
      campoTexto(p.desfecho, `${item}.desfecho`, defeitos,
        { naoVazio: true });
      campoNumeroOuNulo(p.taxaEntregueMbps,
        `${item}.taxaEntregueMbps`, defeitos);
      campoInteiroOuNulo(p.taxaSolicitadaBps,
        `${item}.taxaSolicitadaBps`, defeitos, { minimo: 0 });
      campoInteiroOuNulo(p.taxaSolicitadaNovaBps,
        `${item}.taxaSolicitadaNovaBps`, defeitos, { minimo: 0 });
      if (!Array.isArray(p.motivos) ||
          p.motivos.some((m) => typeof m !== 'string')) {
        defeitos.push(defeito('esquema', `${item}.motivos`, p.motivos,
          'lista de textos'));
      }
      break;
    case 'checkpoint.criado':
      campoId(p.checkpointId, `${item}.checkpointId`, defeitos);
      campoHash(p.hashPacote, `${item}.hashPacote`, defeitos);
      campoInteiro(p.proximoPasso, `${item}.proximoPasso`, defeitos,
        { minimo: 0 });
      campoInteiro(p.totalPassos, `${item}.totalPassos`, defeitos,
        { minimo: 0 });
      break;
    default:
      break;
  }
}
function validarSequencias(valor, item, defeitos) {
  if (!Array.isArray(valor) || !valor.length ||
      valor.some((s) => !Number.isInteger(s) || s < 1) ||
      new Set(valor).size !== valor.length) {
    defeitos.push(defeito('esquema', item, valor ?? null,
      'lista de sequências inteiras >= 1, sem repetição'));
  }
}

function validarReferencia(valor, item, defeitos) {
  if (valor === null) return;
  if (!chavesExatas(valor, ['id', 'hash', 'flowId', 'sequence'],
      item, defeitos)) return;
  campoId(valor.id, `${item}.id`, defeitos);
  campoHash(valor.hash, `${item}.hash`, defeitos);
  campoId(valor.flowId, `${item}.flowId`, defeitos);
  campoInteiro(valor.sequence, `${item}.sequence`, defeitos, { minimo: 1 });
}

const CAMPOS_ACONTECIMENTO = ['versaoEsquema', 'id', 'tipo', 'pautaId',
  'ocorridoEm', 'envelope', 'payload', 'hash'];
const CAMPOS_ENVELOPE = ['origin', 'installation', 'flow', 'previous',
  'ancestor', 'parent', 'branch'];

// Validação estrutural de um acontecimento isolado: esquema fechado,
// taxonomia, envelope e hash. Encadeamento entre acontecimentos é
// validarHistoricoEventos.
export function validarAcontecimento(evento, item = 'acontecimento') {
  const defeitos = [];
  if (!chavesExatas(evento, CAMPOS_ACONTECIMENTO, item, defeitos)) {
    return defeitos;
  }
  if (evento.versaoEsquema !== VERSAO_ESQUEMA_ACONTECIMENTO) {
    defeitos.push(defeito('versao-esquema', `${item}.versaoEsquema`,
      evento.versaoEsquema ?? null, VERSAO_ESQUEMA_ACONTECIMENTO));
  }
  campoId(evento.id, `${item}.id`, defeitos);
  campoId(evento.pautaId, `${item}.pautaId`, defeitos);
  campoInstante(evento.ocorridoEm, `${item}.ocorridoEm`, defeitos);
  const envelope = evento.envelope;
  if (chavesExatas(envelope, CAMPOS_ENVELOPE, `${item}.envelope`, defeitos)) {
    if (chavesExatas(envelope.origin, ['kind', 'detail'],
        `${item}.envelope.origin`, defeitos)) {
      if (!ORIGENS_ACONTECIMENTO.includes(envelope.origin.kind)) {
        defeitos.push(defeito('esquema', `${item}.envelope.origin.kind`,
          envelope.origin.kind ?? null, ORIGENS_ACONTECIMENTO.join(', ')));
      }
      campoTextoOuNulo(envelope.origin.detail,
        `${item}.envelope.origin.detail`, defeitos);
    }
    if (chavesExatas(envelope.installation, ['id'],
        `${item}.envelope.installation`, defeitos)) {
      campoId(envelope.installation.id,
        `${item}.envelope.installation.id`, defeitos);
    }
    if (chavesExatas(envelope.flow, ['id', 'sequence'],
        `${item}.envelope.flow`, defeitos)) {
      campoId(envelope.flow.id, `${item}.envelope.flow.id`, defeitos);
      campoInteiro(envelope.flow.sequence,
        `${item}.envelope.flow.sequence`, defeitos, { minimo: 1 });
    }
    validarReferencia(envelope.previous, `${item}.envelope.previous`, defeitos);
    validarReferencia(envelope.ancestor, `${item}.envelope.ancestor`, defeitos);
    validarReferencia(envelope.parent, `${item}.envelope.parent`, defeitos);
    if (envelope.branch !== null &&
        chavesExatas(envelope.branch,
          ['id', 'parentFlowId', 'ancestorEventId', 'reason'],
          `${item}.envelope.branch`, defeitos)) {
      campoId(envelope.branch.id, `${item}.envelope.branch.id`, defeitos);
      campoId(envelope.branch.parentFlowId,
        `${item}.envelope.branch.parentFlowId`, defeitos);
      campoId(envelope.branch.ancestorEventId,
        `${item}.envelope.branch.ancestorEventId`, defeitos);
      campoTextoOuNulo(envelope.branch.reason,
        `${item}.envelope.branch.reason`, defeitos);
      if (ehObjetoSimples(envelope.flow) &&
          envelope.branch.id !== envelope.flow.id) {
        defeitos.push(defeito('ramificacao', `${item}.envelope.branch.id`,
          envelope.branch.id, envelope.flow.id ?? null));
      }
    }
  }
  validarPayload(evento.tipo, evento.payload, `${item}.payload`, defeitos);
  campoHash(evento.hash, `${item}.hash`, defeitos);
  if (hashValido(evento.hash) && ehValorJson(evento)) {
    const esperado = calcularHashAcontecimento(evento);
    if (esperado !== evento.hash) {
      defeitos.push(defeito('hash-divergente', `${item}.hash`,
        evento.hash, esperado));
    }
  }
  return defeitos;
}

// Hash do acontecimento: SHA-256 do JSON canônico de tudo menos o
// próprio hash.
export function calcularHashAcontecimento(evento) {
  const { hash: _ignorado, ...semHash } = evento;
  return hashCanonico(semHash);
}

export function referenciaAcontecimento(evento) {
  return {
    id: evento.id,
    hash: evento.hash,
    flowId: evento.envelope.flow.id,
    sequence: evento.envelope.flow.sequence,
  };
}
function cabecaDe(evento) {
  return {
    pautaId: evento.pautaId,
    flowId: evento.envelope.flow.id,
    sequence: evento.envelope.flow.sequence,
    eventId: evento.id,
    hash: evento.hash,
  };
}
function mesmaReferencia(a, b) {
  return canonicalizarJson(a ?? null) === canonicalizarJson(b ?? null);
}
function chaveFluxo(pautaId, fluxoId) {
  return `${pautaId}\0${fluxoId}`;
}
function compararTexto(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}
export function ordenarAcontecimentos(eventos) {
  return [...eventos].sort((a, b) =>
    compararTexto(a.pautaId, b.pautaId) ||
    compararTexto(a.envelope.flow.id, b.envelope.flow.id) ||
    a.envelope.flow.sequence - b.envelope.flow.sequence ||
    compararTexto(a.id, b.id));
}
function eventosDe(estadoOuEventos) {
  if (Array.isArray(estadoOuEventos)) return estadoOuEventos;
  if (ehObjetoSimples(estadoOuEventos) &&
      Array.isArray(estadoOuEventos.eventos)) {
    return estadoOuEventos.eventos;
  }
  if (ehObjetoSimples(estadoOuEventos) &&
      Array.isArray(estadoOuEventos.events)) {
    return estadoOuEventos.events;
  }
  return null;
}
function agruparFluxos(eventos) {
  const grupos = new Map();
  for (const evento of eventos) {
    if (!ehObjetoSimples(evento) || !ehObjetoSimples(evento.envelope) ||
        !ehObjetoSimples(evento.envelope.flow)) continue;
    const chave = chaveFluxo(evento.pautaId, evento.envelope.flow.id);
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(evento);
  }
  for (const lista of grupos.values()) {
    lista.sort((a, b) =>
      a.envelope.flow.sequence - b.envelope.flow.sequence ||
      compararTexto(String(a.id), String(b.id)));
  }
  return grupos;
}

// Cabeças vigentes: maior sequência de cada pauta + fluxo.
export function cabecasHistorico(estadoOuEventos) {
  const eventos = eventosDe(estadoOuEventos) || [];
  const cabecas = [];
  for (const lista of agruparFluxos(eventos).values()) {
    cabecas.push(cabecaDe(lista[lista.length - 1]));
  }
  return cabecas.sort((a, b) =>
    compararTexto(a.pautaId, b.pautaId) ||
    compararTexto(a.flowId, b.flowId));
}

export function ultimoAcontecimento(estado, pautaId,
    fluxoId = FLUXO_PRINCIPAL) {
  const eventos = (eventosDe(estado) || []).filter((evento) =>
    evento.pautaId === pautaId && evento.envelope.flow.id === fluxoId);
  if (!eventos.length) return null;
  return eventos.sort((a, b) =>
    a.envelope.flow.sequence - b.envelope.flow.sequence).at(-1);
}

export function listarAcontecimentos(estado,
    { pautaId = null, fluxoId = null, tipo = null } = {}) {
  return ordenarAcontecimentos((eventosDe(estado) || []).filter((evento) =>
    (pautaId === null || evento.pautaId === pautaId) &&
    (fluxoId === null || evento.envelope.flow.id === fluxoId) &&
    (tipo === null || evento.tipo === tipo)));
}

// Lacunas de sequência por pauta + fluxo: sequências ausentes entre 1
// e a maior presente.
export function detectarLacunas(estadoOuEventos) {
  const eventos = eventosDe(estadoOuEventos) || [];
  const lacunas = [];
  for (const lista of agruparFluxos(eventos).values()) {
    const presentes = new Set(lista.map((e) => e.envelope.flow.sequence));
    const maior = Math.max(...presentes);
    const ausentes = [];
    for (let sequencia = 1; sequencia <= maior; sequencia++) {
      if (!presentes.has(sequencia)) ausentes.push(sequencia);
    }
    if (ausentes.length) {
      lacunas.push({
        pautaId: lista[0].pautaId,
        fluxoId: lista[0].envelope.flow.id,
        sequenciasAusentes: ausentes,
        maiorSequencia: maior,
      });
    }
  }
  return lacunas.sort((a, b) =>
    compararTexto(a.pautaId, b.pautaId) ||
    compararTexto(a.fluxoId, b.fluxoId));
}

// ---------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------

const CAMPOS_ESTADO = ['formato', 'versao', 'instalacaoId', 'eventos',
  'reservas', 'ancoras'];
const CAMPOS_RESERVA = ['id', 'pautaId', 'fluxoId', 'sequencia',
  'instalacaoId', 'estado', 'criadaEm', 'expiraEm', 'consumidaEm',
  'consumidaPorEventoId', 'motivo'];
const CAMPOS_ANCORA = ['id', 'rotulo', 'criadaEm', 'cabecas', 'hash'];

export function criarEstadoHistorico({ instalacaoId, eventos = [],
    reservas = [], ancoras = [] } = {}) {
  const estado = {
    formato: FORMATO_HISTORICO_EVENTOS,
    versao: VERSAO_HISTORICO_EVENTOS,
    instalacaoId,
    eventos: clonarJson(eventos),
    reservas: clonarJson(reservas),
    ancoras: clonarJson(ancoras),
  };
  const relatorio = validarHistoricoEventos(estado);
  lancarSeDefeitos(relatorio.defeitos);
  return estado;
}

function clonarEstado(estado) {
  const defeitos = [];
  if (!chavesExatas(estado, CAMPOS_ESTADO, 'estado', defeitos)) {
    throw new ErroHistoricoEventos(defeitos);
  }
  return clonarJson(estado);
}

function validarReserva(reserva, item, defeitos) {
  if (!chavesExatas(reserva, CAMPOS_RESERVA, item, defeitos)) return;
  campoId(reserva.id, `${item}.id`, defeitos);
  campoId(reserva.pautaId, `${item}.pautaId`, defeitos);
  campoId(reserva.fluxoId, `${item}.fluxoId`, defeitos);
  campoInteiro(reserva.sequencia, `${item}.sequencia`, defeitos,
    { minimo: 1 });
  campoId(reserva.instalacaoId, `${item}.instalacaoId`, defeitos);
  if (!ESTADOS_RESERVA.includes(reserva.estado)) {
    defeitos.push(defeito('esquema', `${item}.estado`, reserva.estado,
      ESTADOS_RESERVA.join(', ')));
  }
  campoInstante(reserva.criadaEm, `${item}.criadaEm`, defeitos);
  campoInstante(reserva.expiraEm, `${item}.expiraEm`, defeitos);
  campoInstanteOuNulo(reserva.consumidaEm, `${item}.consumidaEm`, defeitos);
  if (reserva.consumidaPorEventoId !== null) {
    campoId(reserva.consumidaPorEventoId,
      `${item}.consumidaPorEventoId`, defeitos);
  }
  campoTextoOuNulo(reserva.motivo, `${item}.motivo`, defeitos);
  if (instanteValido(reserva.criadaEm) && instanteValido(reserva.expiraEm) &&
      reserva.expiraEm <= reserva.criadaEm) {
    defeitos.push(defeito('reserva', `${item}.expiraEm`, reserva.expiraEm,
      `depois de ${reserva.criadaEm}`));
  }
  const consumida = reserva.estado === 'consumida';
  if (consumida !== (reserva.consumidaPorEventoId !== null) ||
      consumida !== (reserva.consumidaEm !== null)) {
    defeitos.push(defeito('reserva', item, reserva.estado,
      'consumida somente com consumidaEm e consumidaPorEventoId'));
  }
}

export function calcularHashAncora(ancora) {
  return hashCanonico({
    id: ancora.id, rotulo: ancora.rotulo ?? null,
    criadaEm: ancora.criadaEm,
    cabecas: [...(ancora.cabecas || [])].sort((a, b) =>
      compararTexto(a.pautaId, b.pautaId) ||
      compararTexto(a.flowId, b.flowId)),
  });
}
function validarAncoraEstrutura(ancora, item, defeitos) {
  if (!chavesExatas(ancora, CAMPOS_ANCORA, item, defeitos)) return;
  campoId(ancora.id, `${item}.id`, defeitos);
  campoTextoOuNulo(ancora.rotulo, `${item}.rotulo`, defeitos);
  campoInstante(ancora.criadaEm, `${item}.criadaEm`, defeitos);
  validarCabecas(ancora.cabecas, `${item}.cabecas`, defeitos);
  campoHash(ancora.hash, `${item}.hash`, defeitos);
  if (hashValido(ancora.hash) && ehValorJson(ancora) &&
      calcularHashAncora(ancora) !== ancora.hash) {
    defeitos.push(defeito('hash-ancora-divergente', `${item}.hash`,
      ancora.hash, calcularHashAncora(ancora)));
  }
}

// Validação integral: esquema de cada acontecimento, hashes,
// sequência pauta + fluxo sem lacuna nem duplicidade, previous /
// parent / ancestor / branch apontando para acontecimentos reais com
// hash conferido, reservas e âncoras do estado. Devolve relatório,
// nunca lança por conteúdo inválido.
export function validarHistoricoEventos(estadoOuEventos) {
  const defeitos = [];
  const conflitos = [];
  let eventos = null;
  let reservas = [];
  let ancoras = [];
  if (Array.isArray(estadoOuEventos)) {
    eventos = estadoOuEventos;
  } else if (ehObjetoSimples(estadoOuEventos)) {
    if (chavesExatas(estadoOuEventos, CAMPOS_ESTADO, 'estado', defeitos)) {
      if (estadoOuEventos.formato !== FORMATO_HISTORICO_EVENTOS) {
        defeitos.push(defeito('formato', 'estado.formato',
          estadoOuEventos.formato ?? null, FORMATO_HISTORICO_EVENTOS));
      }
      if (estadoOuEventos.versao !== VERSAO_HISTORICO_EVENTOS) {
        defeitos.push(defeito('versao', 'estado.versao',
          estadoOuEventos.versao ?? null, VERSAO_HISTORICO_EVENTOS));
      }
      campoId(estadoOuEventos.instalacaoId, 'estado.instalacaoId', defeitos);
      if (Array.isArray(estadoOuEventos.eventos)) {
        eventos = estadoOuEventos.eventos;
      } else {
        defeitos.push(defeito('esquema', 'estado.eventos',
          typeof estadoOuEventos.eventos, 'lista'));
      }
      if (Array.isArray(estadoOuEventos.reservas)) {
        reservas = estadoOuEventos.reservas;
      } else {
        defeitos.push(defeito('esquema', 'estado.reservas',
          typeof estadoOuEventos.reservas, 'lista'));
      }
      if (Array.isArray(estadoOuEventos.ancoras)) {
        ancoras = estadoOuEventos.ancoras;
      } else {
        defeitos.push(defeito('esquema', 'estado.ancoras',
          typeof estadoOuEventos.ancoras, 'lista'));
      }
    }
  } else {
    defeitos.push(defeito('esquema', 'estado',
      estadoOuEventos === null ? null : typeof estadoOuEventos,
      'estado ou lista de acontecimentos'));
  }
  eventos = eventos || [];

  eventos.forEach((evento, i) => {
    defeitos.push(...validarAcontecimento(evento, `eventos[${i}]`));
  });

  const porId = new Map();
  for (const evento of eventos) {
    if (!ehObjetoSimples(evento) || typeof evento.id !== 'string') continue;
    const anterior = porId.get(evento.id);
    if (anterior && anterior.hash !== evento.hash) {
      conflitos.push({ codigo: 'id-com-conteudo-divergente',
        eventoId: evento.id, hashes: [anterior.hash, evento.hash] });
      defeitos.push(defeito('id-com-conteudo-divergente',
        `acontecimento ${evento.id}`, evento.hash, anterior.hash));
    } else if (anterior) {
      conflitos.push({ codigo: 'id-duplicado', eventoId: evento.id });
      defeitos.push(defeito('id-duplicado', `acontecimento ${evento.id}`,
        'repetido', 'uma vez'));
    } else {
      porId.set(evento.id, evento);
    }
  }

  const grupos = agruparFluxos(eventos.filter((evento) =>
    ehObjetoSimples(evento) && idValido(evento.pautaId) &&
    ehObjetoSimples(evento.envelope) && ehObjetoSimples(evento.envelope.flow) &&
    idValido(evento.envelope.flow.id) &&
    Number.isInteger(evento.envelope.flow.sequence)));
  for (const lista of grupos.values()) {
    const pautaId = lista[0].pautaId;
    const fluxoId = lista[0].envelope.flow.id;
    const porSequencia = new Map();
    for (const evento of lista) {
      const sequencia = evento.envelope.flow.sequence;
      const anterior = porSequencia.get(sequencia);
      if (anterior && anterior.id !== evento.id) {
        conflitos.push({ codigo: 'sequencia-divergente', pautaId, fluxoId,
          sequencia, eventos: [anterior.id, evento.id] });
        defeitos.push(defeito('sequencia-divergente',
          `${pautaId}/${fluxoId}#${sequencia}`, evento.id,
          `somente ${anterior.id}; divergência pede fluxo ramificado`));
      } else {
        porSequencia.set(sequencia, evento);
      }
    }
    const primeiro = porSequencia.get(1);
    if (primeiro) {
      const envelope = primeiro.envelope;
      if (envelope.branch === null) {
        for (const campo of ['previous', 'parent', 'ancestor']) {
          if (envelope[campo] !== null) {
            defeitos.push(defeito('genese', `${primeiro.id}.envelope.${campo}`,
              envelope[campo], null));
          }
        }
        if (primeiro.tipo === 'fluxo.ramificado') {
          defeitos.push(defeito('genese', `${primeiro.id}.tipo`,
            primeiro.tipo, 'fluxo ramificado exige branch'));
        }
        if (fluxoId !== FLUXO_PRINCIPAL &&
            primeiro.tipo !== 'historico.migrado') {
          defeitos.push(defeito('genese', `${pautaId}/${fluxoId}`,
            primeiro.tipo,
            'fluxo não principal nasce ramificado ou migrado'));
        }
      } else {
        if (primeiro.tipo !== 'fluxo.ramificado') {
          defeitos.push(defeito('ramificacao', `${primeiro.id}.tipo`,
            primeiro.tipo, 'fluxo.ramificado'));
        }
        if (envelope.previous !== null) {
          defeitos.push(defeito('ramificacao',
            `${primeiro.id}.envelope.previous`, envelope.previous, null));
        }
        if (!mesmaReferencia(envelope.parent, envelope.ancestor)) {
          defeitos.push(defeito('ramificacao',
            `${primeiro.id}.envelope.parent`, envelope.parent,
            envelope.ancestor));
        }
        if (ehObjetoSimples(primeiro.payload) &&
            primeiro.payload.novoFluxoId !== fluxoId) {
          defeitos.push(defeito('ramificacao',
            `${primeiro.id}.payload.novoFluxoId`,
            primeiro.payload.novoFluxoId ?? null, fluxoId));
        }
      }
    }
    for (const evento of lista) {
      const sequencia = evento.envelope.flow.sequence;
      const envelope = evento.envelope;
      const conferirReferencia = (referencia, campo) => {
        if (referencia === null) return null;
        const alvo = porId.get(referencia.id);
        if (!alvo) {
          defeitos.push(defeito('referencia-ausente',
            `${evento.id}.envelope.${campo}`, referencia.id,
            'acontecimento presente'));
          return null;
        }
        if (alvo.hash !== referencia.hash ||
            alvo.envelope.flow.id !== referencia.flowId ||
            alvo.envelope.flow.sequence !== referencia.sequence) {
          defeitos.push(defeito('referencia-divergente',
            `${evento.id}.envelope.${campo}`, referencia,
            referenciaAcontecimento(alvo)));
        }
        if (alvo.pautaId !== pautaId) {
          defeitos.push(defeito('referencia-outra-pauta',
            `${evento.id}.envelope.${campo}`, alvo.pautaId, pautaId));
        }
        return alvo;
      };
      conferirReferencia(envelope.previous, 'previous');
      conferirReferencia(envelope.parent, 'parent');
      conferirReferencia(envelope.ancestor, 'ancestor');
      if (sequencia > 1) {
        const anterior = porSequencia.get(sequencia - 1);
        if (anterior) {
          const esperado = referenciaAcontecimento(anterior);
          if (!mesmaReferencia(envelope.previous, esperado)) {
            defeitos.push(defeito('encadeamento',
              `${evento.id}.envelope.previous`, envelope.previous, esperado));
          }
          if (!mesmaReferencia(envelope.parent, esperado)) {
            defeitos.push(defeito('encadeamento',
              `${evento.id}.envelope.parent`, envelope.parent, esperado));
          }
        }
        if (primeiro) {
          if (!mesmaReferencia(envelope.ancestor,
              primeiro.envelope.ancestor)) {
            defeitos.push(defeito('encadeamento',
              `${evento.id}.envelope.ancestor`, envelope.ancestor,
              primeiro.envelope.ancestor));
          }
          if (!mesmaReferencia(envelope.branch, primeiro.envelope.branch)) {
            defeitos.push(defeito('encadeamento',
              `${evento.id}.envelope.branch`, envelope.branch,
              primeiro.envelope.branch));
          }
        }
      }
      if (envelope.branch !== null && sequencia === 1) {
        const ancestral = envelope.ancestor &&
          porId.get(envelope.ancestor.id);
        if (ancestral &&
            envelope.branch.parentFlowId !== ancestral.envelope.flow.id) {
          defeitos.push(defeito('ramificacao',
            `${evento.id}.envelope.branch.parentFlowId`,
            envelope.branch.parentFlowId, ancestral.envelope.flow.id));
        }
        if (envelope.branch.ancestorEventId !==
            (envelope.ancestor && envelope.ancestor.id)) {
          defeitos.push(defeito('ramificacao',
            `${evento.id}.envelope.branch.ancestorEventId`,
            envelope.branch.ancestorEventId,
            envelope.ancestor ? envelope.ancestor.id : null));
        }
      }
    }
  }

  const lacunas = detectarLacunas(eventos);
  for (const lacuna of lacunas) {
    defeitos.push(defeito('lacuna-de-sequencia',
      `${lacuna.pautaId}/${lacuna.fluxoId}`,
      lacuna.sequenciasAusentes,
      `sequência contínua de 1 a ${lacuna.maiorSequencia}`));
  }

  const reservasPorId = new Set();
  const reservasAtivas = new Set();
  reservas.forEach((reserva, i) => {
    validarReserva(reserva, `reservas[${i}]`, defeitos);
    if (!ehObjetoSimples(reserva)) return;
    if (reservasPorId.has(reserva.id)) {
      defeitos.push(defeito('reserva-duplicada', `reservas[${i}].id`,
        reserva.id, 'uma vez'));
    }
    reservasPorId.add(reserva.id);
    if (reserva.estado === 'reservada') {
      const chave = `${chaveFluxo(reserva.pautaId, reserva.fluxoId)}` +
        `\0${reserva.sequencia}`;
      if (reservasAtivas.has(chave)) {
        defeitos.push(defeito('reserva-duplicada', `reservas[${i}]`,
          `${reserva.pautaId}/${reserva.fluxoId}#${reserva.sequencia}`,
          'uma reserva ativa por sequência'));
      }
      reservasAtivas.add(chave);
      const ultimo = ultimoAcontecimento(eventos, reserva.pautaId,
        reserva.fluxoId);
      const ocupadaAte = ultimo ? ultimo.envelope.flow.sequence : 0;
      if (Number.isInteger(reserva.sequencia) &&
          reserva.sequencia <= ocupadaAte) {
        defeitos.push(defeito('reserva-sobre-sequencia-ocupada',
          `reservas[${i}].sequencia`, reserva.sequencia,
          `maior que ${ocupadaAte}`));
      }
    }
    if (reserva.estado === 'consumida') {
      const evento = porId.get(reserva.consumidaPorEventoId);
      if (!evento) {
        defeitos.push(defeito('reserva', `reservas[${i}]`,
          reserva.consumidaPorEventoId, 'acontecimento presente'));
      } else if (evento.pautaId !== reserva.pautaId ||
          evento.envelope.flow.id !== reserva.fluxoId ||
          evento.envelope.flow.sequence !== reserva.sequencia) {
        defeitos.push(defeito('reserva', `reservas[${i}]`,
          cabecaDe(evento),
          `${reserva.pautaId}/${reserva.fluxoId}#${reserva.sequencia}`));
      }
    }
  });

  const ancorasPorId = new Set();
  ancoras.forEach((ancora, i) => {
    validarAncoraEstrutura(ancora, `ancoras[${i}]`, defeitos);
    if (!ehObjetoSimples(ancora)) return;
    if (ancorasPorId.has(ancora.id)) {
      defeitos.push(defeito('ancora-duplicada', `ancoras[${i}].id`,
        ancora.id, 'uma vez'));
    }
    ancorasPorId.add(ancora.id);
    if (Array.isArray(ancora.cabecas)) {
      for (const cabeca of ancora.cabecas) {
        const evento = porId.get(cabeca.eventId);
        if (!evento || evento.pautaId !== cabeca.pautaId ||
            evento.envelope.flow.id !== cabeca.flowId ||
            evento.envelope.flow.sequence !== cabeca.sequence ||
            evento.hash !== cabeca.hash) {
          defeitos.push(defeito('ancora-fora-do-historico',
            `ancoras[${i}].cabecas`, cabeca,
            'cabeça presente com hash conferido'));
        }
      }
    }
  });

  return {
    valido: defeitos.length === 0,
    defeitos,
    lacunas,
    conflitos,
    cabecas: cabecasHistorico(eventos),
    totalEventos: eventos.length,
  };
}

// ---------------------------------------------------------------------
// Criação e anexação
// ---------------------------------------------------------------------

function normalizarOrigem(origem) {
  if (origem == null) return { kind: 'local', detail: null };
  if (typeof origem === 'string') return { kind: origem, detail: null };
  return { kind: origem.kind, detail: origem.detail ?? null };
}

// Monta um acontecimento fechado e assinado a partir do envelope
// declarado. Não confere existência das referências; anexar, ramificar
// e migrar montam o envelope a partir do estado.
export function criarAcontecimento({ id = null, tipo, pautaId, ocorridoEm,
    origem = null, instalacaoId, fluxoId = FLUXO_PRINCIPAL, sequencia,
    previous = null, ancestor = null, parent = null, branch = null,
    payload } = {}) {
  const semId = {
    versaoEsquema: VERSAO_ESQUEMA_ACONTECIMENTO,
    tipo,
    pautaId,
    ocorridoEm: instanteOuPadrao(ocorridoEm, 'ocorridoEm'),
    envelope: {
      origin: normalizarOrigem(origem),
      installation: { id: instalacaoId },
      flow: { id: fluxoId, sequence: sequencia },
      previous: clonarJson(previous),
      ancestor: clonarJson(ancestor),
      parent: clonarJson(parent),
      branch: clonarJson(branch),
    },
    payload: clonarJson(payload),
  };
  const evento = {
    versaoEsquema: semId.versaoEsquema,
    id: id || `evt-${hashCanonico(semId).slice(0, 32)}`,
    tipo: semId.tipo,
    pautaId: semId.pautaId,
    ocorridoEm: semId.ocorridoEm,
    envelope: semId.envelope,
    payload: semId.payload,
    hash: null,
  };
  evento.hash = calcularHashAcontecimento(evento);
  lancarSeDefeitos(validarAcontecimento(evento));
  return evento;
}

function reservaAtivaDoFluxo(estado, pautaId, fluxoId) {
  return estado.reservas.filter((reserva) =>
    reserva.estado === 'reservada' && reserva.pautaId === pautaId &&
    reserva.fluxoId === fluxoId);
}

function anexarNoRascunho(estado, { pautaId, fluxoId = FLUXO_PRINCIPAL,
    tipo, payload, ocorridoEm, id = null, origem = null,
    instalacaoId = null, ignorarReservas = false } = {}) {
  const lista = estado.eventos.filter((evento) =>
    evento.pautaId === pautaId && evento.envelope.flow.id === fluxoId)
    .sort((a, b) => a.envelope.flow.sequence - b.envelope.flow.sequence);
  if (!ignorarReservas && reservaAtivaDoFluxo(estado, pautaId, fluxoId).length) {
    throw new ErroHistoricoEventos([defeito('sequencia-reservada',
      `${pautaId}/${fluxoId}`, 'reserva ativa',
      'consumir a reserva ou encerrá-la antes de anexar direto')]);
  }
  let evento;
  if (!lista.length) {
    if (fluxoId !== FLUXO_PRINCIPAL && tipo !== 'historico.migrado') {
      throw new ErroHistoricoEventos([defeito('genese',
        `${pautaId}/${fluxoId}`, tipo,
        'fluxo novo nasce por ramificarFluxo ou migração')]);
    }
    if (tipo === 'fluxo.ramificado') {
      throw new ErroHistoricoEventos([defeito('genese',
        `${pautaId}/${fluxoId}`, tipo, 'ramificarFluxo')]);
    }
    evento = criarAcontecimento({ id, tipo, pautaId, ocorridoEm, origem,
      instalacaoId: instalacaoId || estado.instalacaoId,
      fluxoId, sequencia: 1, payload });
  } else {
    const ultimo = lista[lista.length - 1];
    const primeiro = lista[0];
    const referencia = referenciaAcontecimento(ultimo);
    evento = criarAcontecimento({ id, tipo, pautaId, ocorridoEm, origem,
      instalacaoId: instalacaoId || estado.instalacaoId,
      fluxoId, sequencia: ultimo.envelope.flow.sequence + 1,
      previous: referencia, parent: referencia,
      ancestor: primeiro.envelope.ancestor,
      branch: primeiro.envelope.branch, payload });
  }
  if (estado.eventos.some((existente) => existente.id === evento.id)) {
    throw new ErroHistoricoEventos([defeito('id-duplicado',
      `acontecimento ${evento.id}`, 'já presente',
      'id novo ou instante/payload distinto')]);
  }
  estado.eventos.push(evento);
  return evento;
}

// Anexa o próximo acontecimento da pauta + fluxo, com sequência e
// encadeamento derivados da cabeça vigente.
export function anexarAcontecimento(estado, entrada) {
  const novo = clonarEstado(estado);
  const evento = anexarNoRascunho(novo, entrada);
  return { estado: novo, evento: clonarJson(evento) };
}

// Ramificação em nível de fluxo: o fluxo novo nasce com
// fluxo.ramificado na sequência 1, parent e ancestor no ponto de
// ramificação, e segue independente do fluxo de origem.
export function ramificarFluxo(estado, { pautaId, eventoAncestralId,
    novoFluxoId, ocorridoEm, motivo = null, id = null, origem = null,
    instalacaoId = null } = {}) {
  const novo = clonarEstado(estado);
  const ancestral = novo.eventos.find((evento) =>
    evento.id === eventoAncestralId);
  const defeitos = [];
  if (!ancestral) {
    defeitos.push(defeito('referencia-ausente', 'eventoAncestralId',
      eventoAncestralId ?? null, 'acontecimento presente'));
  } else if (ancestral.pautaId !== pautaId) {
    defeitos.push(defeito('referencia-outra-pauta', 'eventoAncestralId',
      ancestral.pautaId, pautaId));
  }
  if (!idValido(novoFluxoId) || novoFluxoId === FLUXO_PRINCIPAL) {
    defeitos.push(defeito('ramificacao', 'novoFluxoId',
      novoFluxoId ?? null, 'fluxo novo, diferente do principal'));
  }
  if (novo.eventos.some((evento) => evento.pautaId === pautaId &&
      evento.envelope.flow.id === novoFluxoId)) {
    defeitos.push(defeito('ramificacao', 'novoFluxoId', novoFluxoId,
      'fluxo ainda inexistente para a pauta'));
  }
  lancarSeDefeitos(defeitos);
  const referencia = referenciaAcontecimento(ancestral);
  const evento = criarAcontecimento({
    id, tipo: 'fluxo.ramificado', pautaId, ocorridoEm, origem,
    instalacaoId: instalacaoId || novo.instalacaoId,
    fluxoId: novoFluxoId, sequencia: 1,
    previous: null, ancestor: referencia, parent: referencia,
    branch: {
      id: novoFluxoId,
      parentFlowId: ancestral.envelope.flow.id,
      ancestorEventId: ancestral.id,
      reason: motivo ?? null,
    },
    payload: { novoFluxoId, motivo: motivo ?? null },
  });
  if (novo.eventos.some((existente) => existente.id === evento.id)) {
    throw new ErroHistoricoEventos([defeito('id-duplicado',
      `acontecimento ${evento.id}`, 'já presente', 'id novo')]);
  }
  novo.eventos.push(evento);
  return { estado: novo, evento: clonarJson(evento), fluxoId: novoFluxoId };
}

// ---------------------------------------------------------------------
// Âncoras
// ---------------------------------------------------------------------

function conferirCabecasPresentes(eventos, cabecas, item) {
  const defeitos = [];
  validarCabecas(cabecas, item, defeitos);
  const porId = new Map(eventos.map((evento) => [evento.id, evento]));
  for (const cabeca of cabecas || []) {
    const evento = porId.get(cabeca.eventId);
    if (!evento || evento.pautaId !== cabeca.pautaId ||
        evento.envelope.flow.id !== cabeca.flowId ||
        evento.envelope.flow.sequence !== cabeca.sequence ||
        evento.hash !== cabeca.hash) {
      defeitos.push(defeito('cabeca-ausente', item, cabeca,
        'cabeça presente com hash conferido'));
    }
  }
  return defeitos;
}

// Âncora: fotografia assinada das cabeças (todas, ou as declaradas),
// guardada no estado e utilizável como ponto de corte da exportação.
export function criarAncora(estado, { id = null, rotulo = null,
    criadaEm, cabecas = null } = {}) {
  const novo = clonarEstado(estado);
  const cabecasFinais = (cabecas ? clonarJson(cabecas)
    : cabecasHistorico(novo.eventos)).sort((a, b) =>
    compararTexto(a.pautaId, b.pautaId) ||
    compararTexto(a.flowId, b.flowId));
  lancarSeDefeitos(conferirCabecasPresentes(
    novo.eventos, cabecasFinais, 'cabecas'));
  const ancora = {
    id: id || `anc-${hashCanonico({
      rotulo: rotulo ?? null,
      criadaEm: instanteOuPadrao(criadaEm, 'criadaEm'),
      cabecas: cabecasFinais,
    }).slice(0, 32)}`,
    rotulo: rotulo ?? null,
    criadaEm: instanteOuPadrao(criadaEm, 'criadaEm'),
    cabecas: cabecasFinais,
    hash: null,
  };
  ancora.hash = calcularHashAncora(ancora);
  const defeitos = [];
  validarAncoraEstrutura(ancora, 'ancora', defeitos);
  lancarSeDefeitos(defeitos);
  const existente = novo.ancoras.find((a) => a.id === ancora.id);
  if (existente) {
    if (existente.hash !== ancora.hash) {
      throw new ErroHistoricoEventos([defeito('ancora-divergente',
        `ancora ${ancora.id}`, ancora.hash, existente.hash)]);
    }
    return { estado: novo, ancora: clonarJson(existente) };
  }
  novo.ancoras.push(ancora);
  novo.ancoras.sort((a, b) => compararTexto(a.id, b.id));
  return { estado: novo, ancora: clonarJson(ancora) };
}

// Como criarAncora, e ainda registra ancora.criada no fluxo declarado.
// As cabeças da âncora são as de antes desse acontecimento.
export function registrarAncora(estado, { pautaId,
    fluxoId = FLUXO_PRINCIPAL, ocorridoEm, idEvento = null, ...ancoraEntrada } = {}) {
  const criada = criarAncora(estado, {
    ...ancoraEntrada,
    criadaEm: ancoraEntrada.criadaEm ?? ocorridoEm,
  });
  const anexado = anexarAcontecimento(criada.estado, {
    pautaId, fluxoId, tipo: 'ancora.criada',
    ocorridoEm: ocorridoEm ?? criada.ancora.criadaEm,
    id: idEvento,
    payload: {
      ancoraId: criada.ancora.id,
      rotulo: criada.ancora.rotulo,
      hashAncora: criada.ancora.hash,
      cabecas: criada.ancora.cabecas,
    },
  });
  return { estado: anexado.estado, ancora: criada.ancora,
    evento: anexado.evento };
}

export function validarAncora(estado, ancora) {
  const defeitos = [];
  validarAncoraEstrutura(ancora, 'ancora', defeitos);
  if (ehObjetoSimples(ancora) && Array.isArray(ancora.cabecas)) {
    defeitos.push(...conferirCabecasPresentes(
      eventosDe(estado) || [], ancora.cabecas, 'ancora.cabecas'));
  }
  return defeitos;
}

// ---------------------------------------------------------------------
// Reservas de sequência: máquina de estados
// reservada -> consumida | expirada | cancelada (terminais).
// A reserva guarda a próxima sequência livre da pauta + fluxo; anexar
// direto com reserva ativa é recusa, consumir exige ser a sequência
// da fronteira (cabeça + 1), e expirar/cancelar libera a sequência
// para nova reserva — lacuna não nasce da reserva, só de histórico
// incompleto vindo de fora, detectado por detectarLacunas.
// ---------------------------------------------------------------------

export function reservarSequencia(estado, { id = null, pautaId,
    fluxoId = FLUXO_PRINCIPAL, criadaEm, expiraEm, motivo = null } = {}) {
  const novo = clonarEstado(estado);
  const criada = instanteOuPadrao(criadaEm, 'criadaEm');
  const expira = normalizarInstante(expiraEm, 'expiraEm');
  const existeFluxo = novo.eventos.some((evento) =>
    evento.pautaId === pautaId && evento.envelope.flow.id === fluxoId);
  if (!existeFluxo && fluxoId !== FLUXO_PRINCIPAL) {
    throw new ErroHistoricoEventos([defeito('genese',
      `${pautaId}/${fluxoId}`, 'fluxo inexistente',
      'ramificar o fluxo antes de reservar')]);
  }
  const ultimo = ultimoAcontecimento(novo.eventos, pautaId, fluxoId);
  const fronteira = ultimo ? ultimo.envelope.flow.sequence : 0;
  const ativas = new Set(reservaAtivaDoFluxo(novo, pautaId, fluxoId)
    .map((reserva) => reserva.sequencia));
  let sequencia = fronteira + 1;
  while (ativas.has(sequencia)) sequencia++;
  const reserva = {
    id: id || `res-${hashCanonico({
      pautaId, fluxoId, sequencia, criadaEm: criada,
      instalacaoId: novo.instalacaoId,
    }).slice(0, 32)}`,
    pautaId, fluxoId, sequencia,
    instalacaoId: novo.instalacaoId,
    estado: 'reservada',
    criadaEm: criada, expiraEm: expira,
    consumidaEm: null, consumidaPorEventoId: null,
    motivo: motivo ?? null,
  };
  const defeitos = [];
  validarReserva(reserva, 'reserva', defeitos);
  if (novo.reservas.some((r) => r.id === reserva.id)) {
    defeitos.push(defeito('reserva-duplicada', 'reserva.id', reserva.id,
      'id novo'));
  }
  lancarSeDefeitos(defeitos);
  novo.reservas.push(reserva);
  return { estado: novo, reserva: clonarJson(reserva) };
}

const TRANSICOES_RESERVA = Object.freeze({
  reservada: Object.freeze(['consumida', 'expirada', 'cancelada']),
  consumida: Object.freeze([]),
  expirada: Object.freeze([]),
  cancelada: Object.freeze([]),
});

// Transição manual da máquina de estados: só expirar e cancelar.
// Consumir é consumirReserva, que anexa o acontecimento da sequência.
export function transicionarReserva(estado, reservaId, novoEstado,
    { motivo = null } = {}) {
  const novo = clonarEstado(estado);
  const reserva = novo.reservas.find((r) => r.id === reservaId);
  if (!reserva) {
    throw new ErroHistoricoEventos([defeito('reserva-ausente',
      'reservaId', reservaId ?? null, 'reserva presente')]);
  }
  if (novoEstado === 'consumida' ||
      !TRANSICOES_RESERVA[reserva.estado].includes(novoEstado)) {
    throw new ErroHistoricoEventos([defeito('transicao-reserva',
      `reserva ${reservaId}`, `${reserva.estado} -> ${novoEstado}`,
      novoEstado === 'consumida'
        ? 'consumirReserva'
        : TRANSICOES_RESERVA[reserva.estado].join(', ') || 'terminal')]);
  }
  reserva.estado = novoEstado;
  if (motivo !== null) reserva.motivo = motivo;
  return { estado: novo, reserva: clonarJson(reserva) };
}

export function cancelarReserva(estado, reservaId, opcoes = {}) {
  return transicionarReserva(estado, reservaId, 'cancelada', opcoes);
}

// Expira em bloco as reservas ativas vencidas no instante declarado.
export function expirarReservas(estado, agora) {
  const novo = clonarEstado(estado);
  const instante = instanteOuPadrao(agora, 'agora');
  const expiradas = [];
  for (const reserva of novo.reservas) {
    if (reserva.estado === 'reservada' && reserva.expiraEm <= instante) {
      reserva.estado = 'expirada';
      expiradas.push(reserva.id);
    }
  }
  return { estado: novo, expiradas };
}

// Consome a reserva anexando o acontecimento exatamente na sequência
// reservada. Só a reserva da fronteira consome: consumir fora de
// ordem criaria lacuna, então é recusa nomeada.
export function consumirReserva(estado, reservaId, { tipo, payload,
    ocorridoEm, idEvento = null, origem = null } = {}) {
  const novo = clonarEstado(estado);
  const reserva = novo.reservas.find((r) => r.id === reservaId);
  if (!reserva) {
    throw new ErroHistoricoEventos([defeito('reserva-ausente',
      'reservaId', reservaId ?? null, 'reserva presente')]);
  }
  const instante = instanteOuPadrao(ocorridoEm, 'ocorridoEm');
  const defeitos = [];
  if (reserva.estado !== 'reservada') {
    defeitos.push(defeito('transicao-reserva', `reserva ${reservaId}`,
      reserva.estado, 'reservada'));
  }
  if (instante >= reserva.expiraEm) {
    defeitos.push(defeito('reserva-expirada', `reserva ${reservaId}`,
      instante, `antes de ${reserva.expiraEm}`));
  }
  const ultimo = ultimoAcontecimento(novo.eventos, reserva.pautaId,
    reserva.fluxoId);
  const fronteira = ultimo ? ultimo.envelope.flow.sequence : 0;
  if (reserva.sequencia !== fronteira + 1) {
    defeitos.push(defeito('reserva-fora-de-ordem', `reserva ${reservaId}`,
      reserva.sequencia, fronteira + 1));
  }
  lancarSeDefeitos(defeitos);
  const evento = anexarNoRascunho(novo, {
    pautaId: reserva.pautaId, fluxoId: reserva.fluxoId, tipo, payload,
    ocorridoEm: instante, id: idEvento, origem, ignorarReservas: true,
  });
  reserva.estado = 'consumida';
  reserva.consumidaEm = instante;
  reserva.consumidaPorEventoId = evento.id;
  return { estado: novo, reserva: clonarJson(reserva),
    evento: clonarJson(evento) };
}

// ---------------------------------------------------------------------
// Mesclagem determinística, sem sobrescrita
// ---------------------------------------------------------------------

function eventosEAncorasDaEntrada(entrada) {
  if (Array.isArray(entrada)) return { eventos: entrada, ancoras: [],
    reservasIgnoradas: 0, defeitos: [] };
  if (ehObjetoSimples(entrada) && ehObjetoSimples(entrada.manifesto) &&
      Array.isArray(entrada.eventos)) {
    const relatorio = validarPacoteHistorico(entrada);
    return { eventos: entrada.eventos, ancoras: entrada.ancoras || [],
      reservasIgnoradas: 0, defeitos: relatorio.defeitos };
  }
  if (ehObjetoSimples(entrada) && Array.isArray(entrada.eventos)) {
    return { eventos: entrada.eventos,
      ancoras: Array.isArray(entrada.ancoras) ? entrada.ancoras : [],
      reservasIgnoradas: Array.isArray(entrada.reservas)
        ? entrada.reservas.length : 0,
      defeitos: [] };
  }
  return { eventos: [], ancoras: [], reservasIgnoradas: 0,
    defeitos: [defeito('esquema', 'entrada', typeof entrada,
      'estado, pacote de exportação ou lista de acontecimentos')] };
}

// Mescla acontecimentos vindos de fora no estado local. Mesmo id e
// mesmo hash é duplicado; mesmo id com outro conteúdo, mesma pauta +
// fluxo + sequência com outro acontecimento, ou sequência guardada
// por reserva ativa é conflito: o local fica, o divergente não entra
// e o conflito é nomeado. Acontecimento cuja dependência falta ou
// conflita fica bloqueado e aparece nas lacunas/conflitos, nunca
// entra quebrando a cadeia. Reservas de fora não mesclam: são estado
// operacional da instalação de origem.
function geneseConfere(evento) {
  const envelope = evento.envelope;
  if (envelope.flow.sequence !== 1) return true;
  if (envelope.branch === null) {
    return envelope.previous === null && envelope.parent === null &&
      envelope.ancestor === null && evento.tipo !== 'fluxo.ramificado' &&
      (envelope.flow.id === FLUXO_PRINCIPAL ||
        evento.tipo === 'historico.migrado');
  }
  return evento.tipo === 'fluxo.ramificado' &&
    envelope.previous === null &&
    mesmaReferencia(envelope.parent, envelope.ancestor) &&
    envelope.branch.ancestorEventId ===
      (envelope.ancestor && envelope.ancestor.id) &&
    evento.payload.novoFluxoId === envelope.flow.id;
}

export function mesclarHistoricos(estadoLocal, entrada) {
  const novo = clonarEstado(estadoLocal);
  const { eventos: recebidos, ancoras: ancorasRecebidas,
    reservasIgnoradas, defeitos: defeitosEntrada } =
    eventosEAncorasDaEntrada(entrada);
  const defeitos = [...defeitosEntrada];
  // Pacote de exportação com manifesto ou integridade divergente não
  // mescla nada: a importação integral é a rota dele.
  const ehPacote = ehObjetoSimples(entrada) &&
    ehObjetoSimples(entrada.manifesto) && Array.isArray(entrada.eventos);
  if (ehPacote && defeitosEntrada.length) {
    return { estado: novo, adicionados: [], duplicados: [],
      conflitos: [{ codigo: 'pacote-invalido' }],
      lacunas: detectarLacunas(novo.eventos), defeitos,
      ancorasAdicionadas: [], reservasIgnoradas };
  }
  const adicionados = [];
  const duplicados = [];
  const conflitos = [];
  const pendentes = new Map();
  for (const evento of ordenarAcontecimentos(
      recebidos.filter((e) => ehObjetoSimples(e) &&
        ehObjetoSimples(e.envelope) && ehObjetoSimples(e.envelope.flow)))) {
    const estruturais = validarAcontecimento(evento, `acontecimento ${evento.id}`);
    if (estruturais.length) {
      defeitos.push(...estruturais);
      conflitos.push({ codigo: 'acontecimento-invalido',
        eventoId: evento.id ?? null });
      continue;
    }
    if (pendentes.has(evento.id)) {
      const anterior = pendentes.get(evento.id);
      if (anterior.hash === evento.hash) duplicados.push(evento.id);
      else conflitos.push({ codigo: 'id-com-conteudo-divergente',
        eventoId: evento.id, hashes: [anterior.hash, evento.hash] });
      continue;
    }
    pendentes.set(evento.id, clonarJson(evento));
  }
  for (const evento of recebidos) {
    if (!ehObjetoSimples(evento) || !ehObjetoSimples(evento.envelope) ||
        !ehObjetoSimples(evento.envelope.flow)) {
      defeitos.push(defeito('esquema', 'acontecimento recebido',
        typeof evento, 'acontecimento fechado'));
    }
  }

  const porId = () => new Map(novo.eventos.map((e) => [e.id, e]));
  let progrediu = true;
  while (progrediu && pendentes.size) {
    progrediu = false;
    for (const evento of ordenarAcontecimentos([...pendentes.values()])) {
      const existentes = porId();
      const mesmoId = existentes.get(evento.id);
      if (mesmoId) {
        if (mesmoId.hash === evento.hash) duplicados.push(evento.id);
        else conflitos.push({ codigo: 'id-com-conteudo-divergente',
          eventoId: evento.id, hashes: [mesmoId.hash, evento.hash] });
        pendentes.delete(evento.id);
        progrediu = true;
        continue;
      }
      const fluxoId = evento.envelope.flow.id;
      const sequencia = evento.envelope.flow.sequence;
      if (!geneseConfere(evento)) {
        conflitos.push({ codigo: 'genese-invalida', eventoId: evento.id,
          pautaId: evento.pautaId, fluxoId, sequencia });
        pendentes.delete(evento.id);
        progrediu = true;
        continue;
      }
      if (sequencia > 1) {
        const primeiro = novo.eventos.find((e) =>
          e.pautaId === evento.pautaId &&
          e.envelope.flow.id === fluxoId &&
          e.envelope.flow.sequence === 1);
        if (primeiro &&
            (!mesmaReferencia(evento.envelope.ancestor,
              primeiro.envelope.ancestor) ||
             !mesmaReferencia(evento.envelope.branch,
              primeiro.envelope.branch))) {
          conflitos.push({ codigo: 'ramificacao-divergente',
            eventoId: evento.id, pautaId: evento.pautaId, fluxoId,
            sequencia });
          pendentes.delete(evento.id);
          progrediu = true;
          continue;
        }
      }
      const mesmaSequencia = novo.eventos.find((e) =>
        e.pautaId === evento.pautaId &&
        e.envelope.flow.id === fluxoId &&
        e.envelope.flow.sequence === sequencia);
      if (mesmaSequencia) {
        conflitos.push({ codigo: 'sequencia-divergente',
          pautaId: evento.pautaId, fluxoId, sequencia,
          eventos: [mesmaSequencia.id, evento.id] });
        pendentes.delete(evento.id);
        progrediu = true;
        continue;
      }
      if (reservaAtivaDoFluxo(novo, evento.pautaId, fluxoId)
          .some((reserva) => reserva.sequencia === sequencia)) {
        conflitos.push({ codigo: 'sequencia-reservada',
          pautaId: evento.pautaId, fluxoId, sequencia,
          eventos: [evento.id] });
        pendentes.delete(evento.id);
        progrediu = true;
        continue;
      }
      const referencias = [evento.envelope.previous,
        evento.envelope.parent, evento.envelope.ancestor]
        .filter(Boolean);
      const referenciaDivergente = referencias.find((referencia) => {
        const alvo = existentes.get(referencia.id);
        return alvo && (alvo.hash !== referencia.hash ||
          alvo.pautaId !== evento.pautaId);
      });
      if (referenciaDivergente) {
        conflitos.push({ codigo: 'referencia-divergente',
          eventoId: evento.id, referencia: referenciaDivergente.id });
        pendentes.delete(evento.id);
        progrediu = true;
        continue;
      }
      const ultimo = ultimoAcontecimento(novo.eventos, evento.pautaId,
        fluxoId);
      const fronteira = ultimo ? ultimo.envelope.flow.sequence : 0;
      const dependenciasPresentes = referencias.every((referencia) =>
        existentes.has(referencia.id));
      if (sequencia === fronteira + 1 && dependenciasPresentes) {
        // Gênese ramificada exige o ancestral presente; gênese comum
        // não tem referência. Sequência seguinte exige o previous
        // exato da cabeça.
        const previousConfere = sequencia === 1 ||
          (ultimo && mesmaReferencia(evento.envelope.previous,
            referenciaAcontecimento(ultimo)));
        if (previousConfere) {
          novo.eventos.push(clonarJson(evento));
          adicionados.push(evento.id);
          pendentes.delete(evento.id);
          progrediu = true;
        }
      }
    }
  }
  const bloqueados = ordenarAcontecimentos([...pendentes.values()])
    .map((evento) => ({
      codigo: 'dependencia-ausente-ou-conflitante',
      eventoId: evento.id, pautaId: evento.pautaId,
      fluxoId: evento.envelope.flow.id,
      sequencia: evento.envelope.flow.sequence,
    }));
  conflitos.push(...bloqueados);
  novo.eventos = ordenarAcontecimentos(novo.eventos);

  const ancorasAdicionadas = [];
  for (const ancora of ancorasRecebidas) {
    const existente = novo.ancoras.find((a) => a.id === ancora.id);
    if (existente) {
      if (existente.hash !== ancora.hash) {
        conflitos.push({ codigo: 'ancora-divergente',
          ancoraId: ancora.id, hashes: [existente.hash, ancora.hash] });
      }
      continue;
    }
    if (validarAncora(novo, ancora).length === 0) {
      novo.ancoras.push(clonarJson(ancora));
      ancorasAdicionadas.push(ancora.id);
    } else {
      conflitos.push({ codigo: 'ancora-fora-do-historico',
        ancoraId: ancora.id ?? null });
    }
  }
  novo.ancoras.sort((a, b) => compararTexto(a.id, b.id));

  const lacunas = detectarLacunas([
    ...novo.eventos,
    ...[...pendentes.values()],
  ]);
  return {
    estado: novo,
    adicionados: adicionados.sort(compararTexto),
    duplicados: [...new Set(duplicados)].sort(compararTexto),
    conflitos,
    lacunas,
    defeitos,
    ancorasAdicionadas: ancorasAdicionadas.sort(compararTexto),
    reservasIgnoradas,
  };
}

// ---------------------------------------------------------------------
// Exportação com ponto de corte e manifesto de integridade
// ---------------------------------------------------------------------

const CAMPOS_MANIFESTO = ['formato', 'versao', 'exportadoEm',
  'instalacaoId', 'rotulo', 'corte', 'totalEventos', 'totalPautas',
  'totalFluxos', 'totalAncoras', 'reservasAtivasExcluidas', 'hashRaiz',
  'hashManifesto'];
const CAMPOS_CORTE = ['tipo', 'cabecasSolicitadas', 'cabecasIncluidas'];

function hashRaizEventos(eventosOrdenados) {
  const resumo = new Sha256();
  const codificador = new TextEncoder();
  for (const evento of eventosOrdenados) {
    resumo.atualizar(codificador.encode(`${canonicalizarJson(evento)}\n`));
  }
  return resumo.hex();
}
function hashManifestoDe(manifesto, eventosOrdenados, ancoras) {
  const { hashManifesto: _ignorado, ...semHash } = manifesto;
  return hashTextoCanonico(canonicalizarJson({
    manifesto: semHash,
    eventos: eventosOrdenados.map((evento) => evento.hash),
    ancoras: ancoras.map((ancora) => ancora.hash),
  }));
}

// Fecho do corte: cabeças pedidas mais tudo que elas alcançam por
// previous/parent/ancestor. É o que faz o corte num fluxo ramificado
// carregar o tronco até o ponto de ramificação, e nada além dele.
function fechoDoCorte(eventos, cabecasSolicitadas) {
  const porId = new Map(eventos.map((evento) => [evento.id, evento]));
  const incluidos = new Map();
  const fila = [];
  for (const cabeca of cabecasSolicitadas) {
    const evento = porId.get(cabeca.eventId);
    if (!evento || evento.pautaId !== cabeca.pautaId ||
        evento.envelope.flow.id !== cabeca.flowId ||
        evento.envelope.flow.sequence !== cabeca.sequence ||
        evento.hash !== cabeca.hash) {
      throw new ErroHistoricoEventos([defeito('corte-ausente', 'corte',
        cabeca, 'cabeça presente com hash conferido')]);
    }
    fila.push(evento);
  }
  while (fila.length) {
    const evento = fila.pop();
    if (incluidos.has(evento.id)) continue;
    incluidos.set(evento.id, evento);
    for (const referencia of [evento.envelope.previous,
      evento.envelope.parent, evento.envelope.ancestor]) {
      if (!referencia) continue;
      const alvo = porId.get(referencia.id);
      if (!alvo) {
        throw new ErroHistoricoEventos([defeito('referencia-ausente',
          `${evento.id}.envelope`, referencia.id,
          'acontecimento presente')]);
      }
      fila.push(alvo);
    }
  }
  return ordenarAcontecimentos([...incluidos.values()]);
}

// Exporta até o ponto de corte: sem corte, todas as cabeças; com
// {ancoraId}, as cabeças da âncora; com {cabecas}, as declaradas; com
// {ate}, a maior sequência de cada fluxo ocorrida até o instante. O
// manifesto declara contagens, cabeças pedidas e incluídas, reservas
// ativas excluídas, hash raiz dos acontecimentos e o próprio hash.
export function exportarHistoricoEventos(estado,
    { corte = null, exportadoEm, rotulo = null } = {}) {
  const relatorio = validarHistoricoEventos(estado);
  lancarSeDefeitos(relatorio.defeitos);
  let tipoCorte = 'cabecas-vigentes';
  let cabecasSolicitadas = cabecasHistorico(estado.eventos);
  if (corte && corte.ancoraId) {
    tipoCorte = 'ancora';
    const ancora = estado.ancoras.find((a) => a.id === corte.ancoraId);
    if (!ancora) {
      throw new ErroHistoricoEventos([defeito('ancora-ausente',
        'corte.ancoraId', corte.ancoraId, 'âncora presente')]);
    }
    cabecasSolicitadas = clonarJson(ancora.cabecas);
  } else if (corte && Array.isArray(corte.cabecas)) {
    tipoCorte = 'cabecas-declaradas';
    cabecasSolicitadas = clonarJson(corte.cabecas);
    lancarSeDefeitos(conferirCabecasPresentes(
      estado.eventos, cabecasSolicitadas, 'corte.cabecas'));
  } else if (corte && corte.ate) {
    tipoCorte = 'ate-instante';
    const ate = normalizarInstante(corte.ate, 'corte.ate');
    const ateEventos = estado.eventos.filter((evento) =>
      evento.ocorridoEm <= ate);
    cabecasSolicitadas = cabecasHistorico(ateEventos);
    const fecho = fechoDoCorte(estado.eventos, cabecasSolicitadas);
    const fora = fecho.filter((evento) => evento.ocorridoEm > ate);
    if (fora.length) {
      throw new ErroHistoricoEventos([defeito('corte-inconsistente',
        'corte.ate', fora.map((e) => e.id),
        'ancestrais do corte também até o instante')]);
    }
  } else if (corte !== null) {
    throw new ErroHistoricoEventos([defeito('esquema', 'corte', corte,
      'null, {ancoraId}, {cabecas} ou {ate}')]);
  }
  const eventos = fechoDoCorte(estado.eventos, cabecasSolicitadas);
  const idsIncluidos = new Set(eventos.map((evento) => evento.id));
  const ancoras = estado.ancoras
    .filter((ancora) => ancora.cabecas.every((cabeca) =>
      idsIncluidos.has(cabeca.eventId)))
    .map((ancora) => clonarJson(ancora))
    .sort((a, b) => compararTexto(a.id, b.id));
  const manifesto = {
    formato: FORMATO_HISTORICO_EVENTOS,
    versao: VERSAO_HISTORICO_EVENTOS,
    exportadoEm: instanteOuPadrao(exportadoEm, 'exportadoEm'),
    instalacaoId: estado.instalacaoId,
    rotulo: rotulo ?? null,
    corte: {
      tipo: tipoCorte,
      cabecasSolicitadas: [...cabecasSolicitadas].sort((a, b) =>
        compararTexto(a.pautaId, b.pautaId) ||
        compararTexto(a.flowId, b.flowId)),
      cabecasIncluidas: cabecasHistorico(eventos),
    },
    totalEventos: eventos.length,
    totalPautas: new Set(eventos.map((e) => e.pautaId)).size,
    totalFluxos: new Set(eventos.map((e) =>
      chaveFluxo(e.pautaId, e.envelope.flow.id))).size,
    totalAncoras: ancoras.length,
    reservasAtivasExcluidas: estado.reservas
      .filter((reserva) => reserva.estado === 'reservada').length,
    hashRaiz: hashRaizEventos(eventos),
    hashManifesto: null,
  };
  manifesto.hashManifesto = hashManifestoDe(manifesto, eventos, ancoras);
  return { manifesto, eventos: clonarJson(eventos), ancoras };
}

// Validação integral do pacote exportado: esquema fechado, manifesto
// e hashes recomputados, acontecimentos íntegros e encadeados, corte
// conferindo com as cabeças incluídas e âncoras dentro do pacote.
export function validarPacoteHistorico(pacote) {
  const defeitos = [];
  if (!chavesExatas(pacote, ['manifesto', 'eventos', 'ancoras'],
      'pacote', defeitos)) {
    return { valido: false, defeitos, lacunas: [], conflitos: [],
      cabecas: [] };
  }
  const manifesto = pacote.manifesto;
  const eventos = Array.isArray(pacote.eventos) ? pacote.eventos : null;
  const ancoras = Array.isArray(pacote.ancoras) ? pacote.ancoras : null;
  if (!eventos) {
    defeitos.push(defeito('esquema', 'pacote.eventos',
      typeof pacote.eventos, 'lista'));
  }
  if (!ancoras) {
    defeitos.push(defeito('esquema', 'pacote.ancoras',
      typeof pacote.ancoras, 'lista'));
  }
  if (chavesExatas(manifesto, CAMPOS_MANIFESTO, 'manifesto', defeitos)) {
    if (manifesto.formato !== FORMATO_HISTORICO_EVENTOS) {
      defeitos.push(defeito('formato', 'manifesto.formato',
        manifesto.formato ?? null, FORMATO_HISTORICO_EVENTOS));
    }
    if (manifesto.versao !== VERSAO_HISTORICO_EVENTOS) {
      defeitos.push(defeito('versao', 'manifesto.versao',
        manifesto.versao ?? null, VERSAO_HISTORICO_EVENTOS));
    }
    campoInstante(manifesto.exportadoEm, 'manifesto.exportadoEm', defeitos);
    campoId(manifesto.instalacaoId, 'manifesto.instalacaoId', defeitos);
    campoTextoOuNulo(manifesto.rotulo, 'manifesto.rotulo', defeitos);
    for (const campo of ['totalEventos', 'totalPautas', 'totalFluxos',
      'totalAncoras', 'reservasAtivasExcluidas']) {
      campoInteiro(manifesto[campo], `manifesto.${campo}`, defeitos,
        { minimo: 0 });
    }
    campoHash(manifesto.hashRaiz, 'manifesto.hashRaiz', defeitos);
    campoHash(manifesto.hashManifesto, 'manifesto.hashManifesto', defeitos);
    if (chavesExatas(manifesto.corte, CAMPOS_CORTE, 'manifesto.corte',
        defeitos)) {
      if (!['cabecas-vigentes', 'ancora', 'cabecas-declaradas',
          'ate-instante'].includes(manifesto.corte.tipo)) {
        defeitos.push(defeito('esquema', 'manifesto.corte.tipo',
          manifesto.corte.tipo ?? null,
          'cabecas-vigentes, ancora, cabecas-declaradas ou ate-instante'));
      }
      validarCabecas(manifesto.corte.cabecasSolicitadas,
        'manifesto.corte.cabecasSolicitadas', defeitos);
      validarCabecas(manifesto.corte.cabecasIncluidas,
        'manifesto.corte.cabecasIncluidas', defeitos);
    }
  }
  const relatorioEventos = validarHistoricoEventos(eventos || []);
  defeitos.push(...relatorioEventos.defeitos);
  if (eventos && ehObjetoSimples(manifesto)) {
    const ordenados = ordenarAcontecimentos(eventos.filter((evento) =>
      ehObjetoSimples(evento) && ehObjetoSimples(evento.envelope) &&
      ehObjetoSimples(evento.envelope.flow)));
    const contagens = {
      totalEventos: eventos.length,
      totalPautas: new Set(eventos.map((e) => e && e.pautaId)).size,
      totalFluxos: new Set(ordenados.map((e) =>
        chaveFluxo(e.pautaId, e.envelope.flow.id))).size,
      totalAncoras: ancoras ? ancoras.length : null,
    };
    for (const [campo, medido] of Object.entries(contagens)) {
      if (manifesto[campo] !== medido) {
        defeitos.push(defeito('manifesto-divergente', `manifesto.${campo}`,
          manifesto[campo] ?? null, medido));
      }
    }
    if (ordenados.length === eventos.length && ehValorJson(eventos)) {
      const raiz = hashRaizEventos(ordenados);
      if (manifesto.hashRaiz !== raiz) {
        defeitos.push(defeito('hash-raiz-divergente', 'manifesto.hashRaiz',
          manifesto.hashRaiz ?? null, raiz));
      }
      if (ancoras && ehValorJson(ancoras)) {
        const hash = hashManifestoDe(manifesto, ordenados,
          [...ancoras].sort((a, b) => compararTexto(
            String(a && a.id), String(b && b.id))));
        if (manifesto.hashManifesto !== hash) {
          defeitos.push(defeito('hash-manifesto-divergente',
            'manifesto.hashManifesto', manifesto.hashManifesto ?? null, hash));
        }
      }
    }
    if (ehObjetoSimples(manifesto.corte)) {
      const incluidas = cabecasHistorico(eventos);
      if (canonicalizarJson(manifesto.corte.cabecasIncluidas ?? null) !==
          canonicalizarJson(incluidas)) {
        defeitos.push(defeito('corte-divergente',
          'manifesto.corte.cabecasIncluidas',
          manifesto.corte.cabecasIncluidas ?? null, incluidas));
      }
      if (Array.isArray(manifesto.corte.cabecasSolicitadas)) {
        defeitos.push(...conferirCabecasPresentes(eventos,
          manifesto.corte.cabecasSolicitadas,
          'manifesto.corte.cabecasSolicitadas'));
      }
    }
  }
  if (ancoras && eventos) {
    ancoras.forEach((ancora, i) => {
      defeitos.push(...validarAncora({ eventos }, ancora)
        .map((d) => ({ ...d, item: d.item.replace('ancora', `ancoras[${i}]`) })));
    });
  }
  return {
    valido: defeitos.length === 0,
    defeitos,
    lacunas: relatorioEventos.lacunas,
    conflitos: relatorioEventos.conflitos,
    cabecas: relatorioEventos.cabecas,
  };
}

export function hashPacoteHistorico(pacote) {
  return hashCanonico(pacote);
}

// ---------------------------------------------------------------------
// Importação: validação integral, plano e checkpoint retomável puro
// ---------------------------------------------------------------------

function ordenarTopologicamente(eventos) {
  const porId = new Map(eventos.map((evento) => [evento.id, evento]));
  const dependencias = new Map(eventos.map((evento) => [evento.id,
    [evento.envelope.previous, evento.envelope.parent,
      evento.envelope.ancestor]
      .filter((referencia) => referencia && porId.has(referencia.id))
      .map((referencia) => referencia.id)]));
  const prontos = eventos.filter((evento) =>
    dependencias.get(evento.id).length === 0);
  const ordenados = [];
  const feitos = new Set();
  const comparar = (a, b) =>
    compararTexto(a.pautaId, b.pautaId) ||
    compararTexto(a.envelope.flow.id, b.envelope.flow.id) ||
    a.envelope.flow.sequence - b.envelope.flow.sequence ||
    compararTexto(a.id, b.id);
  while (prontos.length) {
    prontos.sort(comparar);
    const evento = prontos.shift();
    if (feitos.has(evento.id)) continue;
    feitos.add(evento.id);
    ordenados.push(evento);
    for (const outro of eventos) {
      if (!feitos.has(outro.id) &&
          dependencias.get(outro.id).every((id) => feitos.has(id)) &&
          !prontos.includes(outro)) {
        prontos.push(outro);
      }
    }
  }
  return ordenados.length === eventos.length ? ordenados : null;
}

const CAMPOS_CHECKPOINT = ['formato', 'versao', 'hashPacote',
  'hashManifesto', 'proximoPasso', 'totalPassos', 'eventosAplicados',
  'eventosDuplicados', 'estado', 'hashCheckpoint'];
export const FORMATO_CHECKPOINT_IMPORTACAO =
  'checkpoint-importacao-historico-eventos';

function montarCheckpoint(pacote, { proximoPasso, totalPassos,
    eventosAplicados, eventosDuplicados, estado }) {
  const checkpoint = {
    formato: FORMATO_CHECKPOINT_IMPORTACAO,
    versao: VERSAO_HISTORICO_EVENTOS,
    hashPacote: hashPacoteHistorico(pacote),
    hashManifesto: pacote.manifesto.hashManifesto,
    proximoPasso,
    totalPassos,
    eventosAplicados: [...eventosAplicados],
    eventosDuplicados: [...eventosDuplicados],
    estado,
    hashCheckpoint: null,
  };
  const { hashCheckpoint: _ignorado, ...semHash } = checkpoint;
  checkpoint.hashCheckpoint = hashCanonico(semHash);
  return checkpoint;
}

export function validarCheckpointImportacao(checkpoint, pacote = null) {
  const defeitos = [];
  if (!chavesExatas(checkpoint, CAMPOS_CHECKPOINT, 'checkpoint', defeitos)) {
    return defeitos;
  }
  if (checkpoint.formato !== FORMATO_CHECKPOINT_IMPORTACAO) {
    defeitos.push(defeito('formato', 'checkpoint.formato',
      checkpoint.formato ?? null, FORMATO_CHECKPOINT_IMPORTACAO));
  }
  if (checkpoint.versao !== VERSAO_HISTORICO_EVENTOS) {
    defeitos.push(defeito('versao', 'checkpoint.versao',
      checkpoint.versao ?? null, VERSAO_HISTORICO_EVENTOS));
  }
  campoHash(checkpoint.hashPacote, 'checkpoint.hashPacote', defeitos);
  campoHash(checkpoint.hashManifesto, 'checkpoint.hashManifesto', defeitos);
  campoHash(checkpoint.hashCheckpoint, 'checkpoint.hashCheckpoint', defeitos);
  campoInteiro(checkpoint.proximoPasso, 'checkpoint.proximoPasso',
    defeitos, { minimo: 0 });
  campoInteiro(checkpoint.totalPassos, 'checkpoint.totalPassos', defeitos,
    { minimo: 0 });
  if (Number.isInteger(checkpoint.proximoPasso) &&
      Number.isInteger(checkpoint.totalPassos) &&
      checkpoint.proximoPasso > checkpoint.totalPassos) {
    defeitos.push(defeito('checkpoint', 'checkpoint.proximoPasso',
      checkpoint.proximoPasso, `até ${checkpoint.totalPassos}`));
  }
  for (const campo of ['eventosAplicados', 'eventosDuplicados']) {
    if (!Array.isArray(checkpoint[campo]) ||
        checkpoint[campo].some((id) => !idValido(id)) ||
        new Set(checkpoint[campo]).size !== checkpoint[campo].length) {
      defeitos.push(defeito('esquema', `checkpoint.${campo}`,
        checkpoint[campo] ?? null, 'lista de ids sem repetição'));
    }
  }
  if (!['em-andamento', 'concluido', 'bloqueado']
      .includes(checkpoint.estado)) {
    defeitos.push(defeito('esquema', 'checkpoint.estado',
      checkpoint.estado ?? null, 'em-andamento, concluido ou bloqueado'));
  }
  if (hashValido(checkpoint.hashCheckpoint) && ehValorJson(checkpoint)) {
    const { hashCheckpoint: _ignorado, ...semHash } = checkpoint;
    if (hashCanonico(semHash) !== checkpoint.hashCheckpoint) {
      defeitos.push(defeito('hash-checkpoint-divergente',
        'checkpoint.hashCheckpoint', checkpoint.hashCheckpoint,
        hashCanonico(semHash)));
    }
  }
  if (pacote) {
    if (checkpoint.hashPacote !== hashPacoteHistorico(pacote)) {
      defeitos.push(defeito('checkpoint-de-outro-pacote',
        'checkpoint.hashPacote', checkpoint.hashPacote,
        hashPacoteHistorico(pacote)));
    }
    if (ehObjetoSimples(pacote.manifesto) &&
        checkpoint.hashManifesto !== pacote.manifesto.hashManifesto) {
      defeitos.push(defeito('checkpoint-de-outro-pacote',
        'checkpoint.hashManifesto', checkpoint.hashManifesto,
        pacote.manifesto.hashManifesto ?? null));
    }
  }
  return defeitos;
}

// Plano de importação sem aplicar nada: valida o pacote integralmente
// e o estado local, classifica cada acontecimento em adicionar ou
// duplicado na ordem topológica determinística e nomeia conflitos
// contra o local (id divergente, sequência divergente, sequência
// reservada, âncora divergente). Com conflito ou pacote inválido, o
// plano nasce bloqueado e aplicarImportacao não toca o estado.
export function planejarImportacao(estado, pacote) {
  const relatorioPacote = validarPacoteHistorico(pacote);
  const relatorioEstado = validarHistoricoEventos(estado);
  const defeitos = [...relatorioEstado.defeitos, ...relatorioPacote.defeitos];
  const conflitos = [];
  const duplicados = [];
  const adicoes = [];
  let passos = [];
  if (!defeitos.length) {
    const ordenados = ordenarTopologicamente(pacote.eventos);
    if (!ordenados) {
      defeitos.push(defeito('ciclo-de-dependencias', 'pacote.eventos',
        pacote.eventos.length, 'dependências acíclicas'));
    } else {
      const porId = new Map(estado.eventos.map((e) => [e.id, e]));
      // Simulação na ordem topológica: só entra no conjunto
      // disponível quem foi aceito, então descendente de conflito
      // também bloqueia, em vez de nascer órfão na aplicação.
      const disponiveis = new Map(porId);
      const ocupadas = new Map(estado.eventos.map((e) => [
        `${chaveFluxo(e.pautaId, e.envelope.flow.id)}\0` +
          `${e.envelope.flow.sequence}`, e]));
      passos = ordenados.map((evento, indice) => {
        const existente = porId.get(evento.id);
        let acao = 'adicionar';
        if (existente && existente.hash === evento.hash) {
          acao = 'duplicado';
          duplicados.push(evento.id);
        } else if (existente) {
          acao = 'conflito';
          conflitos.push({ codigo: 'id-com-conteudo-divergente',
            eventoId: evento.id, hashes: [existente.hash, evento.hash] });
        } else {
          const chaveSequencia =
            `${chaveFluxo(evento.pautaId, evento.envelope.flow.id)}\0` +
            `${evento.envelope.flow.sequence}`;
          const mesmaSequencia = ocupadas.get(chaveSequencia);
          const referencias = [evento.envelope.previous,
            evento.envelope.parent, evento.envelope.ancestor]
            .filter(Boolean);
          const dependenciaFaltante = referencias.find((referencia) => {
            const alvo = disponiveis.get(referencia.id);
            return !alvo || alvo.hash !== referencia.hash ||
              alvo.pautaId !== evento.pautaId;
          });
          if (mesmaSequencia) {
            acao = 'conflito';
            conflitos.push({ codigo: 'sequencia-divergente',
              pautaId: evento.pautaId,
              fluxoId: evento.envelope.flow.id,
              sequencia: evento.envelope.flow.sequence,
              eventos: [mesmaSequencia.id, evento.id] });
          } else if (reservaAtivaDoFluxo(estado, evento.pautaId,
              evento.envelope.flow.id).some((reserva) =>
              reserva.sequencia === evento.envelope.flow.sequence)) {
            acao = 'conflito';
            conflitos.push({ codigo: 'sequencia-reservada',
              pautaId: evento.pautaId,
              fluxoId: evento.envelope.flow.id,
              sequencia: evento.envelope.flow.sequence,
              eventos: [evento.id] });
          } else if (dependenciaFaltante) {
            acao = 'conflito';
            conflitos.push({ codigo: 'dependencia-conflitante',
              eventoId: evento.id,
              referencia: dependenciaFaltante.id });
          } else {
            adicoes.push(evento.id);
            disponiveis.set(evento.id, evento);
            ocupadas.set(chaveSequencia, evento);
          }
        }
        return { indice, eventoId: evento.id, acao,
          pautaId: evento.pautaId, fluxoId: evento.envelope.flow.id,
          sequencia: evento.envelope.flow.sequence };
      });
      for (const ancora of pacote.ancoras) {
        const existente = estado.ancoras.find((a) => a.id === ancora.id);
        if (existente && existente.hash !== ancora.hash) {
          conflitos.push({ codigo: 'ancora-divergente',
            ancoraId: ancora.id, hashes: [existente.hash, ancora.hash] });
        }
      }
    }
  }
  const bloqueado = defeitos.length > 0 || conflitos.length > 0;
  const checkpoint = ehObjetoSimples(pacote) &&
      ehObjetoSimples(pacote.manifesto) &&
      hashValido(pacote.manifesto.hashManifesto) && ehValorJson(pacote)
    ? montarCheckpoint(pacote, {
        proximoPasso: 0, totalPassos: passos.length,
        eventosAplicados: [], eventosDuplicados: [],
        estado: bloqueado ? 'bloqueado' : 'em-andamento',
      })
    : null;
  return {
    valido: !bloqueado,
    estado: bloqueado ? 'bloqueado' : 'pronto',
    defeitos,
    conflitos,
    duplicados: duplicados.sort(compararTexto),
    adicoes: adicoes.sort(compararTexto),
    passos,
    checkpoint,
    hashPacote: ehValorJson(pacote) ? hashPacoteHistorico(pacote) : null,
  };
}

// Aplica o plano em etapas puras: maxPassos limita quantos passos
// esta chamada processa e o checkpoint devolvido retoma exatamente
// de onde parou, conferindo hash do pacote e presença do já aplicado.
// Reimportar sem checkpoint também é idempotente: o já presente vira
// duplicado no plano novo. Âncoras do pacote entram na conclusão.
export function aplicarImportacao(estado, pacote,
    { checkpoint = null, maxPassos = Infinity } = {}) {
  if (checkpoint !== null) {
    lancarSeDefeitos(validarCheckpointImportacao(checkpoint, pacote));
  }
  const plano = planejarImportacao(estado, pacote);
  if (!plano.valido) {
    return { estado: clonarEstado(estado), plano,
      checkpoint: plano.checkpoint, concluido: false,
      aplicadosNestaEtapa: [], duplicadosNestaEtapa: [] };
  }
  let inicio = 0;
  let aplicados = [];
  let duplicadosProcessados = [];
  if (checkpoint !== null) {
    lancarSeDefeitos(validarCheckpointImportacao(checkpoint, pacote));
    if (checkpoint.totalPassos !== plano.passos.length) {
      throw new ErroHistoricoEventos([defeito('checkpoint-divergente',
        'checkpoint.totalPassos', checkpoint.totalPassos,
        plano.passos.length)]);
    }
    inicio = checkpoint.proximoPasso;
    aplicados = [...checkpoint.eventosAplicados];
    duplicadosProcessados = [...checkpoint.eventosDuplicados];
    const presentes = new Set(estado.eventos.map((e) => e.id));
    const faltando = plano.passos.slice(0, inicio)
      .filter((passo) => !presentes.has(passo.eventoId))
      .map((passo) => passo.eventoId);
    if (faltando.length) {
      throw new ErroHistoricoEventos([defeito('checkpoint-sem-aplicado',
        'checkpoint.proximoPasso', faltando,
        'passos anteriores presentes no estado')]);
    }
  }
  if (!(maxPassos === Infinity ||
      (Number.isInteger(maxPassos) && maxPassos >= 0))) {
    throw new ErroHistoricoEventos([defeito('esquema', 'maxPassos',
      maxPassos, 'inteiro >= 0 ou Infinity')]);
  }
  const novo = clonarEstado(estado);
  const porIdPacote = new Map(pacote.eventos.map((e) => [e.id, e]));
  const aplicadosNestaEtapa = [];
  const duplicadosNestaEtapa = [];
  let passo = inicio;
  const limite = Math.min(plano.passos.length, inicio + maxPassos);
  for (; passo < limite; passo++) {
    const atual = plano.passos[passo];
    if (atual.acao === 'duplicado' ||
        novo.eventos.some((e) => e.id === atual.eventoId)) {
      duplicadosNestaEtapa.push(atual.eventoId);
      if (!duplicadosProcessados.includes(atual.eventoId) &&
          !aplicados.includes(atual.eventoId)) {
        duplicadosProcessados.push(atual.eventoId);
      }
      continue;
    }
    novo.eventos.push(clonarJson(porIdPacote.get(atual.eventoId)));
    aplicadosNestaEtapa.push(atual.eventoId);
    aplicados.push(atual.eventoId);
  }
  novo.eventos = ordenarAcontecimentos(novo.eventos);
  const concluido = passo >= plano.passos.length;
  if (concluido) {
    for (const ancora of pacote.ancoras) {
      if (!novo.ancoras.some((a) => a.id === ancora.id)) {
        novo.ancoras.push(clonarJson(ancora));
      }
    }
    novo.ancoras.sort((a, b) => compararTexto(a.id, b.id));
  }
  const novoCheckpoint = montarCheckpoint(pacote, {
    proximoPasso: passo,
    totalPassos: plano.passos.length,
    eventosAplicados: aplicados,
    eventosDuplicados: duplicadosProcessados,
    estado: concluido ? 'concluido' : 'em-andamento',
  });
  const relatorio = validarHistoricoEventos(novo);
  lancarSeDefeitos(relatorio.defeitos);
  return { estado: novo, plano, checkpoint: novoCheckpoint, concluido,
    aplicadosNestaEtapa, duplicadosNestaEtapa };
}

// ---------------------------------------------------------------------
// Migração dos registros legados por pauta
// ---------------------------------------------------------------------

function instanteLegado(valor, padrao, avisos, item) {
  if (typeof valor === 'string' && !Number.isNaN(Date.parse(valor))) {
    return new Date(valor).toISOString();
  }
  if (valor != null) {
    avisos.push(defeito('instante-legado-invalido', item, valor, padrao));
  }
  return padrao;
}
function cartazesLegadosValidos(cartazes) {
  const defeitos = [];
  validarCartazes(cartazes ?? null, 'cartazes', defeitos);
  return defeitos.length === 0;
}

// Migra um registro legado (um por pauta, forma do histórico anterior)
// para acontecimentos no fluxo de migração: historico.migrado guarda
// o original inteiro com hash, e os acontecimentos reconstruídos
// (registrada, lida, cartazes, renderização, tentativa) carregam o
// que o registro declara, sem inventar leituras ou renderizações que
// ele só conta. IDs determinísticos: migrar de novo é duplicado.
export function migrarRegistroLegado(registro,
    { instalacaoId, migradoEm, fluxoId = FLUXO_MIGRACAO_LEGADO } = {}) {
  const avisos = [];
  const defeitos = [];
  if (!ehObjetoSimples(registro) || !ehValorJson(registro)) {
    defeitos.push(defeito('registro-legado-invalido', 'registro',
      typeof registro, 'objeto JSON'));
  } else {
    if (typeof registro.id !== 'string' || !registro.id) {
      defeitos.push(defeito('registro-legado-invalido', 'registro.id',
        registro.id ?? null, 'texto preenchido'));
    }
    for (const campo of ['titulo', 'materia', 'legenda']) {
      if (typeof registro[campo] !== 'string') {
        defeitos.push(defeito('registro-legado-invalido',
          `registro.${campo}`, registro[campo] ?? null, 'texto'));
      }
    }
  }
  lancarSeDefeitos(defeitos);
  const instanteMigracao = instanteOuPadrao(migradoEm, 'migradoEm');
  const pauta = ehObjetoSimples(registro.pauta) ? registro.pauta : {};
  const pautaIdBruto = String(registro.id);
  // pautaId do envelope segue o padrão de identificador; id legado
  // fora dele ganha forma derivada determinística, e o original
  // preservado guarda o id como ele é.
  const pautaId = idValido(pautaIdBruto) ? pautaIdBruto
    : `legado-${hashTextoCanonico(pautaIdBruto).slice(0, 32)}`;
  if (pautaId !== pautaIdBruto) {
    avisos.push(defeito('pauta-id-derivado', 'registro.id', pautaIdBruto,
      pautaId));
  }
  const original = clonarJson(registro);
  const hashOriginal = hashCanonico(original);
  const estado = {
    formato: FORMATO_HISTORICO_EVENTOS,
    versao: VERSAO_HISTORICO_EVENTOS,
    instalacaoId,
    eventos: [], reservas: [], ancoras: [],
  };
  const criadoEm = instanteLegado(registro.criadoEm, instanteMigracao,
    avisos, 'registro.criadoEm');
  const lidoEm = instanteLegado(registro.lidoEm, criadoEm, avisos,
    'registro.lidoEm');
  const atualizadoEm = instanteLegado(registro.atualizadoEm, lidoEm,
    avisos, 'registro.atualizadoEm');
  const origem = { kind: 'migrado', detail: pautaIdBruto };
  const idEvento = (rotulo) =>
    `evt-migracao-${hashCanonico({ hashOriginal, rotulo }).slice(0, 32)}`;
  // Instante do próprio registro, não da migração: migrar o mesmo
  // original de novo gera os mesmos acontecimentos e vira duplicado.
  anexarNoRascunho(estado, {
    pautaId, fluxoId, tipo: 'historico.migrado',
    ocorridoEm: atualizadoEm, id: idEvento('migrado'), origem,
    payload: { legadoId: pautaIdBruto, hashOriginal, original },
  });
  const nivel = (typeof pauta.nivel === 'string' ||
      typeof pauta.nivel === 'number') ? pauta.nivel : null;
  if (pauta.nivel != null && nivel === null) {
    avisos.push(defeito('nivel-legado-descartado', 'registro.pauta.nivel',
      pauta.nivel, 'texto, número ou null no reconstruído; original intacto'));
  }
  const cartazes = cartazesLegadosValidos(registro.cartazes)
    ? clonarJson(registro.cartazes ?? null) : null;
  if (registro.cartazes != null && cartazes === null) {
    avisos.push(defeito('cartazes-legados-invalidos', 'registro.cartazes',
      'forma divergente',
      'somente no original preservado'));
  }
  const candidatos = [];
  candidatos.push({ prioridade: 0, ocorridoEm: criadoEm,
    tipo: 'pauta.registrada', rotulo: 'registrada',
    payload: {
      titulo: registro.titulo, materia: registro.materia,
      legenda: registro.legenda,
      portal: typeof pauta.portal === 'string' ? pauta.portal : '',
      slug: typeof pauta.slug === 'string' ? pauta.slug : '',
      nivel,
      formatoVisual: typeof pauta.formatoVisual === 'string'
        ? pauta.formatoVisual : '',
      encerramento: typeof pauta.encerramento === 'string'
        ? pauta.encerramento : '',
      pacoteId: typeof pauta.pacoteId === 'string' ? pauta.pacoteId : '',
      hashPacote: typeof pauta.hashPacote === 'string'
        ? pauta.hashPacote : '',
      hashMontagem: typeof pauta.hashMontagem === 'string'
        ? pauta.hashMontagem : '',
      pacoteGeradoEm: typeof pauta.pacoteGeradoEm === 'string'
        ? pauta.pacoteGeradoEm : '',
      arquivoPacote: textoOuNulo(pauta.arquivoPacote),
      duracaoSegundos: numeroOuNulo(pauta.duracaoSegundos),
      duracaoQuadros: inteiroOuNulo(pauta.duracaoQuadros),
      cartazes,
    } });
  if (Number.isInteger(registro.leituras) && registro.leituras > 0) {
    candidatos.push({ prioridade: 1, ocorridoEm: lidoEm,
      tipo: 'pauta.lida', rotulo: 'lida',
      payload: { arquivoPacote: textoOuNulo(pauta.arquivoPacote),
        leiturasTotal: registro.leituras } });
  }
  if (cartazes !== null) {
    candidatos.push({ prioridade: 2, ocorridoEm: atualizadoEm,
      tipo: 'cartazes.declarados', rotulo: 'cartazes',
      payload: { cartazes } });
  }
  const ultima = ehObjetoSimples(registro.ultimaRenderizacao)
    ? registro.ultimaRenderizacao : null;
  if (ultima) {
    const comDefeito = ultima.estado === 'concluida-com-defeito' ||
      (Array.isArray(ultima.defeitos) && ultima.defeitos.length > 0);
    const video = ehObjetoSimples(ultima.video) ? ultima.video : {};
    const audio = ehObjetoSimples(ultima.audio) ? ultima.audio : {};
    candidatos.push({ prioridade: 3,
      ocorridoEm: instanteLegado(ultima.em, atualizadoEm, avisos,
        'registro.ultimaRenderizacao.em'),
      tipo: comDefeito ? 'renderizacao.concluida-com-defeito'
        : 'renderizacao.concluida',
      rotulo: 'renderizacao',
      payload: {
        estado: comDefeito ? 'concluida-com-defeito' : 'concluida',
        qualidade: qualidadeBasica(ultima.qualidade),
        versaoAplicativo: textoOuNulo(ultima.versaoAplicativo),
        arquivoVideo: textoOuNulo(ultima.arquivoVideo),
        bytesVideo: inteiroOuNulo(ultima.bytesVideo),
        relatorio: {
          versao: textoOuNulo(ultima.versaoAplicativo) || 'legado',
          conferenciaAprovada: ultima.conferenciaAprovada === true,
          defeitos: defeitosBasicosDe(ultima.defeitos),
          arquivo: {
            nome: textoOuNulo(ultima.arquivoVideo),
            bytes: inteiroOuNulo(ultima.bytesVideo),
          },
          qualidade: qualidadeBasica(ultima.qualidade),
          tempoMs: numeroOuNulo(ultima.tempoMs),
          quadrosPorSegundo: numeroOuNulo(ultima.quadrosPorSegundo),
          especificacoes: {
            duracaoSegundos: numeroOuNulo(ultima.duracaoSegundos),
            video: {
              largura: numeroOuNulo(video.largura),
              altura: numeroOuNulo(video.altura),
              quadros: numeroOuNulo(video.quadros),
              taxaMbps: numeroOuNulo(video.taxaMbps),
            },
            audio: {
              canais: numeroOuNulo(audio.canais),
              amostragemHz: numeroOuNulo(audio.amostragemHz),
              taxaKbps: numeroOuNulo(audio.taxaKbps),
            },
          },
        },
      } });
  }
  const tentativa = ehObjetoSimples(registro.ultimaTentativa)
    ? registro.ultimaTentativa : null;
  if (tentativa && typeof tentativa.estado === 'string') {
    const estadoTentativa = tentativa.estado.toLowerCase();
    const tipo = estadoTentativa.includes('cancel')
      ? 'renderizacao.cancelada'
      : (estadoTentativa.includes('falh') ||
          estadoTentativa.includes('erro'))
        ? 'renderizacao.falhou' : null;
    if (tipo) {
      candidatos.push({ prioridade: 4,
        ocorridoEm: instanteLegado(tentativa.em, atualizadoEm, avisos,
          'registro.ultimaTentativa.em'),
        tipo, rotulo: 'tentativa',
        payload: { estado: tentativa.estado,
          qualidade: qualidadeBasica(tentativa.qualidade), erro: null } });
    } else {
      avisos.push(defeito('tentativa-legada-sem-tipo',
        'registro.ultimaTentativa.estado', tentativa.estado,
        'somente no original preservado'));
    }
  }
  candidatos.sort((a, b) =>
    compararTexto(a.ocorridoEm, b.ocorridoEm) ||
    a.prioridade - b.prioridade);
  for (const candidato of candidatos) {
    anexarNoRascunho(estado, {
      pautaId, fluxoId, tipo: candidato.tipo,
      ocorridoEm: candidato.ocorridoEm, id: idEvento(candidato.rotulo),
      origem, payload: candidato.payload,
    });
  }
  const relatorio = validarHistoricoEventos(estado);
  lancarSeDefeitos(relatorio.defeitos);
  return {
    estado,
    eventos: clonarJson(estado.eventos),
    relatorio: { pautaId, legadoId: pautaIdBruto, hashOriginal,
      migradoEm: instanteMigracao,
      totalEventos: estado.eventos.length, avisos },
  };
}

// Migra a lista legada inteira para um estado, mesclando pauta a
// pauta sem sobrescrita: registro inválido é ignorado e nomeado,
// mesmo id com original divergente é conflito e o primeiro na ordem
// determinística (id, depois hash do original) fica.
export function migrarRegistrosLegados(registros,
    { instalacaoId, migradoEm, estadoInicial = null } = {}) {
  if (!Array.isArray(registros)) {
    throw new ErroHistoricoEventos([defeito('esquema', 'registros',
      typeof registros, 'lista de registros legados')]);
  }
  let estado = estadoInicial ? clonarEstado(estadoInicial)
    : criarEstadoHistorico({ instalacaoId });
  const ordenados = [...registros].sort((a, b) =>
    compararTexto(String(a && a.id), String(b && b.id)) ||
    compararTexto(
      ehValorJson(a) ? hashCanonico(a) : '',
      ehValorJson(b) ? hashCanonico(b) : ''));
  const relatorio = {
    total: registros.length, migrados: 0, duplicados: 0,
    conflitos: [], ignorados: [], defeitos: [], avisos: [],
    eventosAdicionados: 0,
  };
  for (const registro of ordenados) {
    let migrado;
    try {
      migrado = migrarRegistroLegado(registro,
        { instalacaoId: estado.instalacaoId, migradoEm });
    } catch (erro) {
      if (erro instanceof ErroHistoricoEventos) {
        relatorio.ignorados.push(
          ehObjetoSimples(registro) ? registro.id ?? null : null);
        relatorio.defeitos.push(...erro.defeitos);
        continue;
      }
      throw erro;
    }
    relatorio.avisos.push(...migrado.relatorio.avisos);
    const mescla = mesclarHistoricos(estado, migrado.estado);
    estado = mescla.estado;
    relatorio.eventosAdicionados += mescla.adicionados.length;
    relatorio.conflitos.push(...mescla.conflitos);
    relatorio.defeitos.push(...mescla.defeitos);
    if (mescla.adicionados.length) relatorio.migrados++;
    else if (!mescla.conflitos.length) relatorio.duplicados++;
  }
  return { estado, relatorio };
}

// ---------------------------------------------------------------------
// Resumos de leitura
// ---------------------------------------------------------------------

export function resumirHistorico(estado) {
  const eventos = eventosDe(estado) || [];
  const porTipo = {};
  for (const evento of eventos) {
    porTipo[evento.tipo] = (porTipo[evento.tipo] || 0) + 1;
  }
  const reservasPorEstado = {};
  for (const reserva of (estado && estado.reservas) || []) {
    reservasPorEstado[reserva.estado] =
      (reservasPorEstado[reserva.estado] || 0) + 1;
  }
  return {
    totalEventos: eventos.length,
    totalPautas: new Set(eventos.map((e) => e.pautaId)).size,
    totalFluxos: new Set(eventos.map((e) =>
      chaveFluxo(e.pautaId, e.envelope.flow.id))).size,
    porTipo,
    cabecas: cabecasHistorico(eventos),
    lacunas: detectarLacunas(eventos),
    reservasPorEstado,
    totalAncoras: ((estado && estado.ancoras) || []).length,
  };
}

// Resumo corrente de uma pauta a partir dos acontecimentos: textos
// vigentes do último registro/atualização, contagens e última
// renderização declarada, em qualquer fluxo.
export function resumirPautaEventos(estado, pautaId) {
  const eventos = listarAcontecimentos(estado, { pautaId })
    .sort((a, b) => compararTexto(a.ocorridoEm, b.ocorridoEm) ||
      compararTexto(a.id, b.id));
  if (!eventos.length) return null;
  let textos = null;
  let leituras = 0;
  let renderizacoes = 0;
  let ultimaRenderizacao = null;
  let ocultada = false;
  for (const evento of eventos) {
    if (evento.tipo === 'pauta.registrada' ||
        evento.tipo === 'pauta.textos-atualizados') {
      textos = { titulo: evento.payload.titulo,
        materia: evento.payload.materia, legenda: evento.payload.legenda };
    } else if (evento.tipo === 'pauta.lida') {
      leituras = evento.payload.leiturasTotal !== null
        ? Math.max(leituras, evento.payload.leiturasTotal)
        : leituras + 1;
    } else if (evento.tipo === 'renderizacao.concluida' ||
        evento.tipo === 'renderizacao.concluida-com-defeito') {
      renderizacoes++;
      ultimaRenderizacao = { eventoId: evento.id,
        ocorridoEm: evento.ocorridoEm, estado: evento.payload.estado,
        arquivoVideo: evento.payload.arquivoVideo };
    } else if (evento.tipo === 'pauta.ocultada') {
      ocultada = true;
    } else if (evento.tipo === 'pauta.restaurada') {
      ocultada = false;
    }
  }
  return { pautaId, textos, leituras, renderizacoes,
    ultimaRenderizacao, ocultada, totalEventos: eventos.length };
}
