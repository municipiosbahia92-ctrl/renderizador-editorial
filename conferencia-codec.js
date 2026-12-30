'use strict';

// Conferência de codec do Renderizador Editorial.
//
// Módulo autônomo, sem biblioteca externa, que reúne em um único lugar:
//   1. a tabela-contrato dos presets de saída (Full HD e 4K) e do áudio;
//   2. a tabela de parâmetros versionada, que referencia os objetos do
//      contrato em vez de duplicar valores;
//   3. os valores normativos dos níveis H.264 usados (4.0, 4.1 e 5.1);
//   4. o algoritmo determinístico de duração de trilha a partir das
//      amostras (PTS/DTS/duração), da lista de edição (elst) nas três
//      situações — sem elst, recorte inicial e espera inicial — e dos
//      fragmentos, com continuidade, PTS repetido e cadência;
//   5. a taxa média R = 8B/T e a taxa máxima em janela deslizante de 1 s;
//   6. um parser básico de SPS H.264 com Exp-Golomb;
//   7. a sincronização áudio/vídeo a partir das trilhas, do elst e do
//      priming do AAC;
//   8. loudness integrado e true peak a partir de PCM float dual mono,
//      por método declarado de aproximação simplificada do BS.1770;
//   9. a validação estrutural do MP4 a partir de uma análise de caixas
//      e referências fornecida pelo chamador.
//
// Todas as reprovações nomeiam item, valor medido e valor vigente, na
// mesma forma dos defeitos do núcleo do renderizador.

function congelarProfundo(valor) {
  if (valor && typeof valor === 'object' && !Object.isFrozen(valor)) {
    for (const filho of Object.values(valor)) congelarProfundo(filho);
    Object.freeze(valor);
  }
  return valor;
}

const numero = (v) => typeof v === 'number' && Number.isFinite(v);
const inteiro = (v) => Number.isInteger(v);

export function defeitoCodec(item, medido, vigente,
    rota = 'gerar o arquivo de novo pela rota vigente') {
  return { item, medido, vigente, rota };
}

// ---------------------------------------------------------------------
// 1. Tabela-contrato
// ---------------------------------------------------------------------

export const VERSAO_CONTRATO_CODEC = '1.0.0';

// Contrato único da saída. Full HD aceita High 4.0 ou 4.1, com
// preferência declarada pelo 4.0, taxa de vídeo entre 10 e 12 Mbps com
// alvo de 11; 4K aceita High 5.1, entre 35 e 45 Mbps com alvo de 40.
// O comum às duas qualidades: H.264 High, 4:2:0, 8 bits, BT.709 de
// faixa limitada; áudio AAC-LC dual mono a 48 kHz, alvo de 128 kbps
// com aceite entre 110 e 145 kbps, loudness integrado de -14 LUFS com
// tolerância de 0,5 LU e true peak de no máximo -1 dBTP.
export const CONTRATO_CODEC = congelarProfundo({
  versao: VERSAO_CONTRATO_CODEC,
  presets: {
    'full-hd': {
      id: 'full-hd', nome: 'Full HD',
      dimensoes: { largura: 1080, altura: 1920, quadrosPorSegundo: 30 },
      video: {
        niveisAceitos: ['4.0', '4.1'], nivelPreferido: '4.0',
        taxaMbps: { minima: 10, maxima: 12, alvo: 11 },
      },
    },
    '4k': {
      id: '4k', nome: '4K',
      dimensoes: { largura: 2160, altura: 3840, quadrosPorSegundo: 30 },
      video: {
        niveisAceitos: ['5.1'], nivelPreferido: '5.1',
        taxaMbps: { minima: 35, maxima: 45, alvo: 40 },
      },
    },
  },
  comum: {
    video: {
      codec: 'h264', perfil: 'High', perfilIdc: 100,
      formato: {
        chroma: '4:2:0', chromaFormatIdc: 1, bitsPorAmostra: 8,
        cor: {
          primarias: 'bt709', primariasCodigo: 1,
          transferencia: 'bt709', transferenciaCodigo: 1,
          matriz: 'bt709', matrizCodigo: 1,
          faixa: 'limitada', faixaCompleta: false,
        },
      },
    },
    audio: {
      formato: {
        codec: 'aac-lc', objectType: 2, canais: 2, dualMono: true,
        amostragemHz: 48000,
        taxaKbps: { alvo: 128, minimaAceita: 110, maximaAceita: 145 },
      },
      loudness: {
        integradoLufsAlvo: -14, toleranciaLu: 0.5,
        truePeakMaximoDbtp: -1,
      },
    },
    sincronizacao: {
      // Um quadro a 30 fps: desvio de início ou de fim dentro disso é
      // sincronizado.
      toleranciaMs: 1000 / 30,
    },
    estruturaMp4: {
      caixasTopoObrigatorias: ['ftyp', 'moov', 'mdat'],
      primeiraCaixa: 'ftyp',
      trilhasEsperadas: ['video', 'audio'],
    },
  },
});

// ---------------------------------------------------------------------
// 2. Valores normativos dos níveis H.264 (Tabela A-1) e fatores de
//    perfil (Tabela A-2) para os níveis do contrato.
//    MaxBR em kbit/s e MaxCPB em kbit, nos valores-base da tabela;
//    o perfil High multiplica ambos por 1,25 no fluxo VCL e por 1,5
//    no fluxo NAL.
// ---------------------------------------------------------------------

export const NIVEIS_H264_NORMATIVOS = congelarProfundo({
  '4.0': {
    nivel: '4.0', levelIdc: 40,
    maxMBPS: 245760, maxFS: 8192, maxDpbMbs: 32768,
    maxBrKbps: 20000, maxCpbKbit: 25000,
    maxVmvR: 512, minCR: 4, maxMvsPer2Mb: 16,
  },
  '4.1': {
    nivel: '4.1', levelIdc: 41,
    maxMBPS: 245760, maxFS: 8192, maxDpbMbs: 32768,
    maxBrKbps: 50000, maxCpbKbit: 62500,
    maxVmvR: 512, minCR: 2, maxMvsPer2Mb: 16,
  },
  '5.1': {
    nivel: '5.1', levelIdc: 51,
    maxMBPS: 983040, maxFS: 36864, maxDpbMbs: 184320,
    maxBrKbps: 240000, maxCpbKbit: 240000,
    maxVmvR: 512, minCR: 2, maxMvsPer2Mb: 16,
  },
});

// Fatores cpb_br da Tabela A-2 por profile_idc: 100 é o High do
// contrato; 66/77/88 (Baseline/Main/Extended) ficam declarados para
// a conferência nomear o limite certo quando um arquivo vier fora do
// perfil.
export const FATORES_CPB_BR_H264 = congelarProfundo({
  66: { vcl: 1, nal: 1.2 },
  77: { vcl: 1, nal: 1.2 },
  88: { vcl: 1, nal: 1.2 },
  100: { vcl: 1.25, nal: 1.5 },
});

export function limitesNivelH264(nivel, perfilIdc = 100) {
  const base = NIVEIS_H264_NORMATIVOS[String(nivel)];
  if (!base) return null;
  const fatores = FATORES_CPB_BR_H264[perfilIdc] || { vcl: 1, nal: 1.2 };
  return {
    ...base,
    fatoresCpbBr: fatores,
    maxBrVclKbps: base.maxBrKbps * fatores.vcl,
    maxBrNalKbps: base.maxBrKbps * fatores.nal,
    maxCpbVclKbit: base.maxCpbKbit * fatores.vcl,
    maxCpbNalKbit: base.maxCpbKbit * fatores.nal,
  };
}

export function macroblocosQuadro(largura, altura) {
  if (!numero(largura) || !numero(altura) || largura <= 0 || altura <= 0) {
    return null;
  }
  return Math.ceil(largura / 16) * Math.ceil(altura / 16);
}

export function macroblocosPorSegundo(largura, altura, quadrosPorSegundo) {
  const quadro = macroblocosQuadro(largura, altura);
  if (quadro == null || !numero(quadrosPorSegundo)) return null;
  return quadro * quadrosPorSegundo;
}

// Maior número de quadros de referência que o DPB do nível comporta
// na geometria dada, com o teto de 16 da norma.
export function maximoQuadrosReferencia(nivel, largura, altura) {
  const limites = limitesNivelH264(nivel);
  const quadro = macroblocosQuadro(largura, altura);
  if (!limites || quadro == null) return null;
  return Math.min(16, Math.floor(limites.maxDpbMbs / quadro));
}

// Confere geometria, cadência, taxa e referências contra os limites
// normativos do nível declarado. Devolve a lista de defeitos (vazia
// quando dentro do nível).
export function validarNivelH264(entrada = {}) {
  const defeitos = [];
  const limites = limitesNivelH264(entrada.nivel, entrada.perfilIdc ?? 100);
  if (!limites) {
    return [defeitoCodec('nível H.264', entrada.nivel,
      Object.keys(NIVEIS_H264_NORMATIVOS).join(', '))];
  }
  const { largura, altura } = entrada;
  const fps = entrada.quadrosPorSegundo;
  const quadro = macroblocosQuadro(largura, altura);
  if (quadro == null) {
    defeitos.push(defeitoCodec('dimensões para o nível',
      `${largura} × ${altura}`, 'largura e altura positivas'));
  } else {
    if (quadro > limites.maxFS) {
      defeitos.push(defeitoCodec(
        `MaxFS do nível ${limites.nivel}`, quadro,
        `no máximo ${limites.maxFS} macroblocos por quadro`));
    }
    if (numero(fps)) {
      const mbps = quadro * fps;
      if (mbps > limites.maxMBPS) {
        defeitos.push(defeitoCodec(
          `MaxMBPS do nível ${limites.nivel}`, mbps,
          `no máximo ${limites.maxMBPS} macroblocos por segundo`));
      }
    }
    if (inteiro(entrada.quadrosReferencia)) {
      const maximo = maximoQuadrosReferencia(limites.nivel, largura, altura);
      if (entrada.quadrosReferencia > maximo) {
        defeitos.push(defeitoCodec(
          `quadros de referência no nível ${limites.nivel}`,
          entrada.quadrosReferencia,
          `no máximo ${maximo} pelo MaxDpbMbs de ${limites.maxDpbMbs}`));
      }
    }
  }
  if (numero(entrada.taxaMbps)) {
    const taxaKbps = entrada.taxaMbps * 1000;
    if (taxaKbps > limites.maxBrNalKbps) {
      defeitos.push(defeitoCodec(
        `MaxBR do nível ${limites.nivel}`, `${entrada.taxaMbps} Mbps`,
        `no máximo ${limites.maxBrNalKbps / 1000} Mbps no fluxo NAL ` +
        `(${limites.maxBrVclKbps / 1000} Mbps no VCL)`));
    }
  }
  return defeitos;
}

// ---------------------------------------------------------------------
// 3. Tabela de parâmetros versionada, referenciando o contrato.
//    Cada parâmetro guarda o caminho dentro do contrato e a referência
//    ao próprio objeto do contrato: nenhum valor é copiado, e a
//    consistência é conferida por identidade de referência.
// ---------------------------------------------------------------------

export const VERSAO_TABELA_PARAMETROS_CODEC = '1.0.0';

function resolverCaminho(raiz, caminho) {
  let atual = raiz;
  for (const segmento of caminho) {
    if (atual == null || typeof atual !== 'object') return undefined;
    atual = atual[segmento];
  }
  return atual;
}

const CAMINHOS_PARAMETROS = [
  ['preset.full-hd.dimensoes', ['presets', 'full-hd', 'dimensoes'],
    'pixels e fps', 'Geometria e cadência do Full HD'],
  ['preset.full-hd.video', ['presets', 'full-hd', 'video'],
    'nível e Mbps', 'Níveis aceitos, preferido e faixa de taxa do Full HD'],
  ['preset.full-hd.taxa-video',
    ['presets', 'full-hd', 'video', 'taxaMbps'],
    'Mbps', 'Faixa e alvo da taxa de vídeo do Full HD'],
  ['preset.4k.dimensoes', ['presets', '4k', 'dimensoes'],
    'pixels e fps', 'Geometria e cadência do 4K'],
  ['preset.4k.video', ['presets', '4k', 'video'],
    'nível e Mbps', 'Níveis aceitos, preferido e faixa de taxa do 4K'],
  ['preset.4k.taxa-video', ['presets', '4k', 'video', 'taxaMbps'],
    'Mbps', 'Faixa e alvo da taxa de vídeo do 4K'],
  ['comum.video', ['comum', 'video'],
    'codec e perfil', 'Codec e perfil comuns às duas qualidades'],
  ['comum.video.formato', ['comum', 'video', 'formato'],
    'chroma, bits e cor', 'Chroma, profundidade e cor comuns'],
  ['comum.video.cor', ['comum', 'video', 'formato', 'cor'],
    'BT.709 limitado', 'Espaço de cor comum'],
  ['comum.audio.formato', ['comum', 'audio', 'formato'],
    'codec, canais, Hz e kbps', 'Formato e taxa do áudio comum'],
  ['comum.audio.taxa', ['comum', 'audio', 'formato', 'taxaKbps'],
    'kbps', 'Alvo e faixa de aceite da taxa de áudio'],
  ['comum.audio.loudness', ['comum', 'audio', 'loudness'],
    'LUFS e dBTP', 'Loudness integrado e true peak do áudio'],
  ['comum.sincronizacao', ['comum', 'sincronizacao'],
    'ms', 'Tolerância de sincronização áudio/vídeo'],
  ['comum.estrutura-mp4', ['comum', 'estruturaMp4'],
    'caixas', 'Estrutura MP4 esperada'],
];

export function montarTabelaParametrosCodec(contrato = CONTRATO_CODEC) {
  return congelarProfundo({
    versao: VERSAO_TABELA_PARAMETROS_CODEC,
    versaoContrato: contrato && contrato.versao,
    parametros: CAMINHOS_PARAMETROS.map(([id, caminho, unidade, descricao]) => ({
      id, caminho: [...caminho], unidade, descricao,
      referencia: resolverCaminho(contrato, caminho),
    })),
  });
}

export const TABELA_PARAMETROS_CODEC = montarTabelaParametrosCodec();

// Consistência entre contrato, tabela de parâmetros e tabela
// normativa de níveis: versões casadas, toda referência idêntica ao
// objeto do contrato no caminho declarado (valor duplicado reprova),
// alvo dentro da faixa, nível preferido entre os aceitos, geometria e
// taxa máxima de cada preset dentro de todos os níveis aceitos, e o
// comum exatamente como o contrato declara (High, 4:2:0, 8 bits,
// BT.709 limitado; AAC-LC dual mono 48 kHz).
export function validarConsistenciaTabelas(
    contrato = CONTRATO_CODEC, tabela = TABELA_PARAMETROS_CODEC,
    niveis = NIVEIS_H264_NORMATIVOS) {
  const defeitos = [];
  if (!contrato || typeof contrato !== 'object') {
    return [defeitoCodec('contrato de codec', typeof contrato, 'objeto')];
  }
  if (!tabela || typeof tabela !== 'object' ||
      !Array.isArray(tabela.parametros)) {
    return [defeitoCodec('tabela de parâmetros', typeof tabela,
      'objeto com parametros')];
  }
  if (!contrato.versao) {
    defeitos.push(defeitoCodec('versão do contrato', contrato.versao,
      'preenchida'));
  }
  if (!tabela.versao) {
    defeitos.push(defeitoCodec('versão da tabela de parâmetros',
      tabela.versao, 'preenchida'));
  }
  if (tabela.versaoContrato !== contrato.versao) {
    defeitos.push(defeitoCodec('versão do contrato na tabela',
      tabela.versaoContrato, contrato.versao));
  }
  const ids = new Set();
  for (const parametro of tabela.parametros) {
    if (ids.has(parametro.id)) {
      defeitos.push(defeitoCodec('parâmetro duplicado na tabela',
        parametro.id, 'cada id uma vez'));
    }
    ids.add(parametro.id);
    const resolvido = resolverCaminho(contrato, parametro.caminho || []);
    if (resolvido === undefined) {
      defeitos.push(defeitoCodec(`caminho do parâmetro ${parametro.id}`,
        (parametro.caminho || []).join('.'), 'existente no contrato'));
    } else if (parametro.referencia !== resolvido) {
      defeitos.push(defeitoCodec(`referência do parâmetro ${parametro.id}`,
        'valor copiado', 'a própria referência do objeto do contrato'));
    }
  }
  for (const [id] of CAMINHOS_PARAMETROS) {
    if (!ids.has(id)) {
      defeitos.push(defeitoCodec('parâmetro ausente na tabela', id,
        'presente'));
    }
  }

  for (const preset of Object.values(contrato.presets || {})) {
    const taxa = preset.video && preset.video.taxaMbps;
    if (!taxa || !(taxa.minima <= taxa.alvo && taxa.alvo <= taxa.maxima)) {
      defeitos.push(defeitoCodec(`alvo de taxa do preset ${preset.id}`,
        taxa && taxa.alvo,
        taxa ? `entre ${taxa.minima} e ${taxa.maxima} Mbps` : 'faixa declarada'));
    }
    const aceitos = (preset.video && preset.video.niveisAceitos) || [];
    if (!aceitos.includes(preset.video && preset.video.nivelPreferido)) {
      defeitos.push(defeitoCodec(`nível preferido do preset ${preset.id}`,
        preset.video && preset.video.nivelPreferido,
        `um dos aceitos: ${aceitos.join(', ')}`));
    }
    for (const nivel of aceitos) {
      if (!niveis[nivel]) {
        defeitos.push(defeitoCodec(`nível aceito do preset ${preset.id}`,
          nivel, 'presente na tabela normativa'));
        continue;
      }
      defeitos.push(...validarNivelH264({
        nivel, perfilIdc: contrato.comum.video.perfilIdc,
        largura: preset.dimensoes.largura,
        altura: preset.dimensoes.altura,
        quadrosPorSegundo: preset.dimensoes.quadrosPorSegundo,
        taxaMbps: taxa && taxa.maxima,
      }).map((d) => ({ ...d, item: `${d.item} (preset ${preset.id})` })));
    }
  }

  const video = (contrato.comum && contrato.comum.video) || {};
  const formatoVideo = video.formato || {};
  const cor = formatoVideo.cor || {};
  if (video.perfil !== 'High' || video.perfilIdc !== 100) {
    defeitos.push(defeitoCodec('perfil comum', `${video.perfil}/${video.perfilIdc}`,
      'High/100'));
  }
  if (formatoVideo.chroma !== '4:2:0' || formatoVideo.chromaFormatIdc !== 1 ||
      formatoVideo.bitsPorAmostra !== 8) {
    defeitos.push(defeitoCodec('formato de vídeo comum',
      `${formatoVideo.chroma}/${formatoVideo.bitsPorAmostra} bits`,
      '4:2:0/8 bits'));
  }
  if (cor.primariasCodigo !== 1 || cor.transferenciaCodigo !== 1 ||
      cor.matrizCodigo !== 1 || cor.faixa !== 'limitada' ||
      cor.faixaCompleta !== false) {
    defeitos.push(defeitoCodec('cor comum',
      `${cor.primarias}/${cor.transferencia}/${cor.matriz}/${cor.faixa}`,
      'bt709/bt709/bt709/limitada'));
  }
  const audio = (contrato.comum && contrato.comum.audio) || {};
  const formatoAudio = audio.formato || {};
  const taxaAudio = formatoAudio.taxaKbps || {};
  if (formatoAudio.codec !== 'aac-lc' || formatoAudio.objectType !== 2 ||
      formatoAudio.canais !== 2 || formatoAudio.dualMono !== true ||
      formatoAudio.amostragemHz !== 48000) {
    defeitos.push(defeitoCodec('formato de áudio comum',
      `${formatoAudio.codec}/${formatoAudio.canais} canais/` +
      `${formatoAudio.amostragemHz} Hz`,
      'aac-lc/2 canais dual mono/48000 Hz'));
  }
  if (!(taxaAudio.minimaAceita <= taxaAudio.alvo &&
        taxaAudio.alvo <= taxaAudio.maximaAceita)) {
    defeitos.push(defeitoCodec('alvo de taxa de áudio', taxaAudio.alvo,
      `entre ${taxaAudio.minimaAceita} e ${taxaAudio.maximaAceita} kbps`));
  }
  const loudness = audio.loudness || {};
  if (!numero(loudness.integradoLufsAlvo) ||
      !(loudness.toleranciaLu > 0) ||
      !(loudness.truePeakMaximoDbtp < 0)) {
    defeitos.push(defeitoCodec('loudness do contrato', loudness,
      'alvo em LUFS, tolerância positiva e true peak negativo'));
  }
  return defeitos;
}

// ---------------------------------------------------------------------
// 4. Duração determinística de trilha, taxa média e janela de 1 s.
//
// Entrada (análise fornecida pelo chamador):
//   {
//     timescale,                 // unidades por segundo da mídia
//     movieTimescale,            // idem para o elst (padrão: timescale)
//     amostras: [{ bytes, pts, dts, duracao }],   // ordem de decodificação
//     // ou, em arquivo fragmentado:
//     fragmentos: [{ baseDecodeTime, amostras: [...] }],
//     edts: { segmentos: [{ segmentDuration, mediaTime, rate }] },
//     // aliases aceitos: elst/edicao, duracaoSegmento/tempoMidia/taxa,
//     // tamanho por bytes, deslocamentoApresentacao somado ao DTS.
//   }
//
// Regras determinísticas:
//   - amostra sem duração herda a diferença para o DTS seguinte; a
//     última herda a duração modal das demais;
//   - sem elst, a apresentação vai do menor PTS ao maior PTS+duração
//     (quadros B deslocam o início, sem inflar a duração);
//   - com elst, a apresentação começa em zero e cada segmento entra
//     na ordem: mediaTime -1 é espera (dwell) e conta na duração;
//     segmento de mídia é intersectado com a extensão de apresentação
//     das amostras, de modo que recorte de priming (mediaTime maior
//     que o primeiro PTS) e cauda além das amostras não inventam tempo;
//   - DTS fora da continuidade (dts != dts anterior + duração
//     anterior), inclusive na fronteira entre fragmentos, PTS
//     repetido e base de fragmento divergente são defeitos nomeados;
//   - a cadência é a duração modal das amostras; desvios são
//     relatados, sem reprovar por si (taxa variável é legítima);
//   - a taxa média é R = 8B/T, com B a soma dos bytes das amostras e
//     T a duração de apresentação acima.
// ---------------------------------------------------------------------

function normalizarAmostras(trilha) {
  const defeitos = [];
  const fontes = Array.isArray(trilha.fragmentos)
    ? trilha.fragmentos.map((fragmento, indice) => ({
        fragmento: indice,
        base: fragmento.baseDecodeTime ?? fragmento.tfdt ??
          fragmento.tempoDecodificacaoBase ?? null,
        lista: fragmento.amostras || [],
      }))
    : [{ fragmento: null, base: null, lista: trilha.amostras || [] }];
  const amostras = [];
  for (const fonte of fontes) {
    let cursor = fonte.base;
    fonte.lista.forEach((bruta, posicao) => {
      const anterior = amostras[amostras.length - 1];
      let dts = bruta.dts ?? bruta.decodeTime ?? null;
      if (dts == null) {
        dts = cursor ?? (anterior
          ? anterior.dts + (anterior.duracao ?? 0) : 0);
      }
      if (posicao === 0 && fonte.base != null &&
          (bruta.dts ?? bruta.decodeTime) != null && dts !== fonte.base) {
        defeitos.push(defeitoCodec(
          `base de decodificação do fragmento ${fonte.fragmento}`,
          dts, fonte.base));
      }
      const duracao = bruta.duracao ?? bruta.duration ?? null;
      let pts = bruta.pts ?? bruta.presentationTime ?? null;
      if (pts == null) {
        const deslocamento = bruta.deslocamentoApresentacao ??
          bruta.compositionOffset ?? 0;
        pts = dts + deslocamento;
      }
      const bytes = bruta.bytes ?? bruta.tamanho ?? bruta.size ?? null;
      if (!numero(bytes) || bytes < 0) {
        defeitos.push(defeitoCodec(
          `tamanho da amostra ${amostras.length}`, bytes,
          'inteiro maior ou igual a zero'));
      }
      amostras.push({
        indice: amostras.length, fragmento: fonte.fragmento,
        bytes: numero(bytes) && bytes > 0 ? bytes : 0,
        pts, dts, duracao,
      });
      cursor = duracao != null ? dts + duracao : null;
    });
  }
  // Durações ausentes: primeiro a diferença para o DTS seguinte;
  // quem sobrar (em geral a última) herda a duração modal das demais,
  // declaradas ou já derivadas.
  amostras.forEach((amostra, i) => {
    if (amostra.duracao == null) {
      const seguinte = amostras[i + 1];
      if (seguinte && seguinte.dts > amostra.dts) {
        amostra.duracao = seguinte.dts - amostra.dts;
      }
    }
  });
  const modal = duracaoModal(
    amostras.map((a) => a.duracao).filter((d) => d > 0));
  amostras.forEach((amostra, i) => {
    if (amostra.duracao == null) {
      if (modal != null) {
        amostra.duracao = modal;
      } else {
        amostra.duracao = 0;
        defeitos.push(defeitoCodec(
          `duração da amostra ${i}`, null,
          'declarada ou derivável do DTS seguinte'));
      }
    }
  });
  return { amostras, defeitos };
}

function duracaoModal(duracoes) {
  if (!duracoes.length) return null;
  const contagem = new Map();
  for (const duracao of duracoes) {
    contagem.set(duracao, (contagem.get(duracao) || 0) + 1);
  }
  let melhor = null;
  for (const [duracao, vezes] of contagem) {
    if (melhor == null || vezes > contagem.get(melhor) ||
        (vezes === contagem.get(melhor) && duracao < melhor)) {
      melhor = duracao;
    }
  }
  return melhor;
}

function normalizarSegmentosEdicao(trilha) {
  const fonte = trilha.edts ?? trilha.elst ?? trilha.edicao ?? null;
  if (!fonte) return [];
  const lista = Array.isArray(fonte) ? fonte : (fonte.segmentos || []);
  return lista.map((segmento) => ({
    duracaoSegmento: segmento.segmentDuration ??
      segmento.duracaoSegmento ?? segmento.duracao ?? null,
    mediaTime: segmento.mediaTime ?? segmento.tempoMidia ??
      segmento.media_time ?? null,
    taxa: (segmento.rate ?? segmento.taxa ?? 1) +
      ((segmento.rateFraction ?? segmento.taxaFracao ?? 0) / 65536),
  }));
}

export function calcularDuracaoTrilha(trilha = {}) {
  const timescale = trilha.timescale ?? trilha.escalaTempo ?? null;
  const movieTimescale = trilha.movieTimescale ??
    trilha.escalaTempoFilme ?? timescale;
  const { amostras, defeitos } = normalizarAmostras(trilha);
  const base = {
    timescale, movieTimescale,
    totalAmostras: amostras.length,
    bytesTotal: amostras.reduce((soma, a) => soma + a.bytes, 0),
    defeitos,
  };
  if (!numero(timescale) || timescale <= 0 || !amostras.length) {
    if (!numero(timescale) || timescale <= 0) {
      defeitos.push(defeitoCodec('timescale da trilha', timescale,
        'inteiro maior que zero'));
    }
    if (!amostras.length) {
      defeitos.push(defeitoCodec('amostras da trilha', 0,
        'pelo menos uma amostra'));
    }
    return { ...base, valido: false, duracaoSegundos: null,
      inicioSegundos: null, fimSegundos: null, taxaBps: null,
      taxaMbps: null, taxaKbps: null, situacaoElst: null,
      extensaoMidia: null, cadencia: null, edicao: null };
  }

  // Continuidade de DTS na ordem de decodificação, com a fronteira de
  // fragmento nomeada à parte.
  for (let i = 1; i < amostras.length; i++) {
    const anterior = amostras[i - 1];
    const atual = amostras[i];
    const esperado = anterior.dts + anterior.duracao;
    if (atual.dts !== esperado) {
      const fronteira = atual.fragmento != null &&
        atual.fragmento !== anterior.fragmento;
      defeitos.push(defeitoCodec(
        fronteira
          ? `continuidade entre fragmentos ${anterior.fragmento} e ${atual.fragmento}`
          : `continuidade de DTS na amostra ${i}`,
        `DTS ${atual.dts} (diferença de ${atual.dts - esperado})`,
        `DTS ${esperado}, logo após a amostra anterior`));
    }
  }
  // PTS repetido: duas amostras apresentadas no mesmo instante.
  const porPts = new Map();
  for (const amostra of amostras) {
    porPts.set(amostra.pts, (porPts.get(amostra.pts) || 0) + 1);
  }
  for (const [pts, vezes] of [...porPts].sort((a, b) => a[0] - b[0])) {
    if (vezes > 1) {
      defeitos.push(defeitoCodec('PTS repetido',
        `PTS ${pts} em ${vezes} amostras`,
        'um PTS por amostra'));
    }
  }

  const ptsMinimo = Math.min(...amostras.map((a) => a.pts));
  const ptsMaximoFim = Math.max(...amostras.map((a) => a.pts + a.duracao));
  const extensaoMidia = {
    inicioSegundos: ptsMinimo / timescale,
    fimSegundos: ptsMaximoFim / timescale,
    duracaoSegundos: (ptsMaximoFim - ptsMinimo) / timescale,
    ptsMinimo, ptsMaximoFim,
  };

  // Cadência pela duração modal; desvios relatados.
  const modal = duracaoModal(amostras.map((a) => a.duracao).filter((d) => d > 0));
  const ordenadasPts = [...amostras].sort((a, b) => a.pts - b.pts);
  let lacunasPts = 0;
  for (let i = 1; i < ordenadasPts.length; i++) {
    if (modal != null &&
        ordenadasPts[i].pts - ordenadasPts[i - 1].pts !== modal) {
      lacunasPts++;
    }
  }
  const cadencia = {
    duracaoModalUnidades: modal,
    hz: modal ? timescale / modal : null,
    amostrasForaDaCadencia: modal == null ? amostras.length
      : amostras.filter((a) => a.duracao !== modal).length,
    intervalosPtsForaDaCadencia: lacunasPts,
  };

  const segmentos = normalizarSegmentosEdicao(trilha);
  let situacaoElst;
  let inicioSegundos;
  let fimSegundos;
  if (!segmentos.length) {
    situacaoElst = 'sem-elst';
    inicioSegundos = extensaoMidia.inicioSegundos;
    fimSegundos = extensaoMidia.fimSegundos;
  } else {
    inicioSegundos = 0;
    let cursor = 0;
    segmentos.forEach((segmento, indice) => {
      const duracaoSegmentoSegundos =
        numero(segmento.duracaoSegmento) && numero(movieTimescale) &&
        movieTimescale > 0
          ? segmento.duracaoSegmento / movieTimescale : null;
      if (duracaoSegmentoSegundos == null || duracaoSegmentoSegundos < 0 ||
          segmento.mediaTime == null || !(segmento.taxa > 0)) {
        defeitos.push(defeitoCodec(`segmento de edição ${indice}`,
          segmento, 'duração, mediaTime e taxa positivos'));
        return;
      }
      if (segmento.mediaTime === -1) {
        cursor += duracaoSegmentoSegundos;
        return;
      }
      const mediaInicio = segmento.mediaTime;
      const mediaFim = mediaInicio +
        duracaoSegmentoSegundos * timescale * segmento.taxa;
      const intersecaoInicio = Math.max(mediaInicio, ptsMinimo);
      const intersecaoFim = Math.min(mediaFim, ptsMaximoFim);
      const apresentado = Math.max(0, intersecaoFim - intersecaoInicio);
      if (apresentado < (mediaFim - mediaInicio) - 1e-9) {
        defeitos.push(defeitoCodec(
          `segmento de edição ${indice} além das amostras`,
          `mídia de ${mediaInicio} a ${mediaFim}`,
          `dentro da extensão de ${ptsMinimo} a ${ptsMaximoFim}`));
      }
      cursor += apresentado / timescale / segmento.taxa;
    });
    fimSegundos = cursor;
    const primeiro = segmentos[0];
    if (primeiro.mediaTime === -1) {
      situacaoElst = 'espera-inicial';
    } else if (segmentos.length === 1 && primeiro.mediaTime > ptsMinimo) {
      situacaoElst = 'recorte-inicial';
    } else if (segmentos.length === 1) {
      situacaoElst = 'segmento-unico';
    } else {
      situacaoElst = 'multiplos-segmentos';
    }
  }

  const duracaoSegundos = fimSegundos - inicioSegundos;
  const taxaBps = duracaoSegundos > 0
    ? 8 * base.bytesTotal / duracaoSegundos : null;
  if (!(duracaoSegundos > 0)) {
    defeitos.push(defeitoCodec('duração de apresentação da trilha',
      duracaoSegundos, 'maior que zero'));
  }
  return {
    ...base,
    valido: defeitos.length === 0,
    situacaoElst,
    inicioSegundos, fimSegundos, duracaoSegundos,
    taxaBps,
    taxaMbps: taxaBps == null ? null : taxaBps / 1000000,
    taxaKbps: taxaBps == null ? null : taxaBps / 1000,
    extensaoMidia, cadencia,
    edicao: segmentos.length ? {
      segmentos,
      primeiroMediaTime: segmentos[0].mediaTime,
    } : null,
    amostrasNormalizadas: amostras,
  };
}

// Taxa máxima em janela deslizante (padrão 1 s), ancorada no instante
// de cada amostra, janela meio-aberta [t, t+janela). A base é o DTS
// (chegada para decodificação); 'pts' mede pela apresentação.
export function taxaMaximaJanela(trilhaOuAmostras, opcoes = {}) {
  const janelaSegundos = opcoes.janelaSegundos ?? 1;
  const baseTempo = opcoes.baseTempo ?? 'dts';
  let amostras;
  let timescale;
  if (Array.isArray(trilhaOuAmostras)) {
    timescale = opcoes.timescale;
    amostras = normalizarAmostras({ amostras: trilhaOuAmostras }).amostras;
  } else {
    timescale = trilhaOuAmostras.timescale ?? trilhaOuAmostras.escalaTempo ??
      opcoes.timescale;
    amostras = trilhaOuAmostras.amostrasNormalizadas ||
      normalizarAmostras(trilhaOuAmostras).amostras;
  }
  if (!numero(timescale) || timescale <= 0 || !amostras.length ||
      !(janelaSegundos > 0)) {
    return { taxaBps: null, taxaMbps: null, bytesJanela: 0,
      inicioSegundos: null, janelaSegundos, amostrasJanela: 0, baseTempo };
  }
  const ordenadas = [...amostras].sort((a, b) => a[baseTempo] - b[baseTempo]);
  const largura = janelaSegundos * timescale;
  let fim = 0;
  let bytesJanela = 0;
  let melhor = { bytes: -1, inicio: null, amostras: 0 };
  for (let inicio = 0; inicio < ordenadas.length; inicio++) {
    const limite = ordenadas[inicio][baseTempo] + largura;
    while (fim < ordenadas.length && ordenadas[fim][baseTempo] < limite) {
      bytesJanela += ordenadas[fim].bytes;
      fim++;
    }
    if (bytesJanela > melhor.bytes) {
      melhor = { bytes: bytesJanela, inicio: ordenadas[inicio][baseTempo],
        amostras: fim - inicio };
    }
    bytesJanela -= ordenadas[inicio].bytes;
    if (fim < inicio + 1) fim = inicio + 1;
  }
  const taxaBps = 8 * melhor.bytes / janelaSegundos;
  return {
    taxaBps, taxaMbps: taxaBps / 1000000, taxaKbps: taxaBps / 1000,
    bytesJanela: melhor.bytes,
    inicioSegundos: melhor.inicio / timescale,
    janelaSegundos, amostrasJanela: melhor.amostras, baseTempo,
  };
}

export function taxaMaximaJanela1s(trilhaOuAmostras, opcoes = {}) {
  return taxaMaximaJanela(trilhaOuAmostras,
    { ...opcoes, janelaSegundos: 1 });
}

// ---------------------------------------------------------------------
// 5. Parser básico de SPS H.264 com Exp-Golomb.
//    Aceita o NAL completo (com o byte de cabeçalho 0x67) ou só o
//    RBSP, remove a prevenção de emulação e lê perfil, nível, chroma,
//    profundidade de bits, quadros de referência, dimensões codificadas
//    e de exibição (com recorte), e a presença e os valores do VUI
//    (cor, timing e HRD NAL/VCL) quando presentes. SPS truncado lança
//    RangeError nomeando o campo.
// ---------------------------------------------------------------------

export class LeitorBits {
  constructor(bytes) {
    this.bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    this.posicao = 0;
  }
  restantes() { return this.bytes.length * 8 - this.posicao; }
  bit(campo = 'bit') {
    if (this.posicao >= this.bytes.length * 8) {
      throw new RangeError(`SPS truncado ao ler ${campo}`);
    }
    const byte = this.bytes[this.posicao >> 3];
    const valor = (byte >> (7 - (this.posicao & 7))) & 1;
    this.posicao++;
    return valor;
  }
  bits(quantidade, campo = 'campo') {
    let valor = 0;
    for (let i = 0; i < quantidade; i++) {
      valor = valor * 2 + this.bit(campo);
    }
    return valor;
  }
  ue(campo = 'ue(v)') {
    let zeros = 0;
    while (this.bit(campo) === 0) {
      zeros++;
      if (zeros > 31) throw new RangeError(`Exp-Golomb inválido em ${campo}`);
    }
    return zeros === 0 ? 0 : (2 ** zeros - 1) + this.bits(zeros, campo);
  }
  se(campo = 'se(v)') {
    const codigo = this.ue(campo);
    return codigo % 2 === 1 ? (codigo + 1) / 2 : -(codigo / 2);
  }
}

export function removerPrevencaoEmulacao(bytes) {
  const entrada = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const saida = [];
  let zeros = 0;
  for (const byte of entrada) {
    if (zeros >= 2 && byte === 0x03) {
      zeros = 0;
      continue;
    }
    saida.push(byte);
    zeros = byte === 0 ? zeros + 1 : 0;
  }
  return new Uint8Array(saida);
}

const PERFIS_H264 = {
  66: 'Baseline', 77: 'Main', 88: 'Extended', 100: 'High',
  110: 'High 10', 122: 'High 4:2:2', 244: 'High 4:4:4 Predictive',
};
const CHROMAS_H264 = {
  0: 'monocromático', 1: '4:2:0', 2: '4:2:2', 3: '4:4:4',
};

function pularListaEscala(leitor, tamanho) {
  let ultimaEscala = 8;
  let proximaEscala = 8;
  for (let j = 0; j < tamanho; j++) {
    if (proximaEscala !== 0) {
      const delta = leitor.se('delta_scale');
      proximaEscala = (ultimaEscala + delta + 256) % 256;
    }
    ultimaEscala = proximaEscala === 0 ? ultimaEscala : proximaEscala;
  }
}

function analisarHrd(leitor) {
  const cpbCntMinus1 = leitor.ue('cpb_cnt_minus1');
  const hrd = {
    cpbCnt: cpbCntMinus1 + 1,
    bitRateScale: leitor.bits(4, 'bit_rate_scale'),
    cpbSizeScale: leitor.bits(4, 'cpb_size_scale'),
    entradas: [],
  };
  for (let i = 0; i <= cpbCntMinus1; i++) {
    hrd.entradas.push({
      bitRateValueMinus1: leitor.ue('bit_rate_value_minus1'),
      cpbSizeValueMinus1: leitor.ue('cpb_size_value_minus1'),
      cbr: leitor.bit('cbr_flag') === 1,
    });
  }
  hrd.initialCpbRemovalDelayLengthMinus1 =
    leitor.bits(5, 'initial_cpb_removal_delay_length_minus1');
  hrd.cpbRemovalDelayLengthMinus1 =
    leitor.bits(5, 'cpb_removal_delay_length_minus1');
  hrd.dpbOutputDelayLengthMinus1 =
    leitor.bits(5, 'dpb_output_delay_length_minus1');
  hrd.timeOffsetLength = leitor.bits(5, 'time_offset_length');
  return hrd;
}

function analisarVui(leitor) {
  const vui = { presente: true };
  vui.aspectRatioPresente = leitor.bit('aspect_ratio_info_present_flag') === 1;
  if (vui.aspectRatioPresente) {
    vui.aspectRatioIdc = leitor.bits(8, 'aspect_ratio_idc');
    if (vui.aspectRatioIdc === 255) {
      vui.sarLargura = leitor.bits(16, 'sar_width');
      vui.sarAltura = leitor.bits(16, 'sar_height');
    }
  }
  vui.overscanPresente = leitor.bit('overscan_info_present_flag') === 1;
  if (vui.overscanPresente) {
    vui.overscanApropriado = leitor.bit('overscan_appropriate_flag') === 1;
  }
  vui.sinalVideoPresente = leitor.bit('video_signal_type_present_flag') === 1;
  vui.cor = null;
  if (vui.sinalVideoPresente) {
    vui.formatoVideo = leitor.bits(3, 'video_format');
    vui.faixaCompleta = leitor.bit('video_full_range_flag') === 1;
    vui.descricaoCorPresente =
      leitor.bit('colour_description_present_flag') === 1;
    if (vui.descricaoCorPresente) {
      vui.cor = {
        primariasCodigo: leitor.bits(8, 'colour_primaries'),
        transferenciaCodigo: leitor.bits(8, 'transfer_characteristics'),
        matrizCodigo: leitor.bits(8, 'matrix_coefficients'),
        faixaCompleta: vui.faixaCompleta,
        faixa: vui.faixaCompleta ? 'completa' : 'limitada',
      };
    }
  }
  vui.chromaLocPresente = leitor.bit('chroma_loc_info_present_flag') === 1;
  if (vui.chromaLocPresente) {
    vui.chromaSampleLocTypeTopField =
      leitor.ue('chroma_sample_loc_type_top_field');
    vui.chromaSampleLocTypeBottomField =
      leitor.ue('chroma_sample_loc_type_bottom_field');
  }
  vui.timingPresente = leitor.bit('timing_info_present_flag') === 1;
  vui.timing = null;
  if (vui.timingPresente) {
    const numUnitsInTick = leitor.bits(32, 'num_units_in_tick');
    const timeScale = leitor.bits(32, 'time_scale');
    vui.timing = {
      numUnitsInTick, timeScale,
      fixedFrameRate: leitor.bit('fixed_frame_rate_flag') === 1,
      quadrosPorSegundo: numUnitsInTick > 0
        ? timeScale / (2 * numUnitsInTick) : null,
    };
  }
  vui.hrdNalPresente = leitor.bit('nal_hrd_parameters_present_flag') === 1;
  vui.hrdNal = vui.hrdNalPresente ? analisarHrd(leitor) : null;
  vui.hrdVclPresente = leitor.bit('vcl_hrd_parameters_present_flag') === 1;
  vui.hrdVcl = vui.hrdVclPresente ? analisarHrd(leitor) : null;
  if (vui.hrdNalPresente || vui.hrdVclPresente) {
    vui.lowDelayHrd = leitor.bit('low_delay_hrd_flag') === 1;
  }
  vui.picStructPresente = leitor.bit('pic_struct_present_flag') === 1;
  vui.restricaoBitstreamPresente =
    leitor.bit('bitstream_restriction_flag') === 1;
  vui.restricaoBitstream = null;
  if (vui.restricaoBitstreamPresente) {
    vui.restricaoBitstream = {
      motionVectorsOverPicBoundaries:
        leitor.bit('motion_vectors_over_pic_boundaries_flag') === 1,
      maxBytesPerPicDenom: leitor.ue('max_bytes_per_pic_denom'),
      maxBitsPerMbDenom: leitor.ue('max_bits_per_mb_denom'),
      log2MaxMvLengthHorizontal: leitor.ue('log2_max_mv_length_horizontal'),
      log2MaxMvLengthVertical: leitor.ue('log2_max_mv_length_vertical'),
      maxNumReorderFrames: leitor.ue('max_num_reorder_frames'),
      maxDecFrameBuffering: leitor.ue('max_dec_frame_buffering'),
    };
  }
  return vui;
}

export function analisarSps(bytesEntrada, opcoes = {}) {
  let bytes = bytesEntrada instanceof Uint8Array
    ? bytesEntrada : new Uint8Array(bytesEntrada || []);
  if (!bytes.length) throw new RangeError('SPS vazio');
  // NAL completo: forbidden_zero_bit 0 e nal_unit_type 7 no primeiro
  // byte. RBSP começa pelo profile_idc, que não colide com isso nos
  // perfis do contrato; a opção força um dos dois lados.
  const comCabecalho = opcoes.cabecalhoNal ??
    ((bytes[0] & 0x80) === 0 && (bytes[0] & 0x1f) === 7);
  if (comCabecalho) bytes = bytes.subarray(1);
  const leitor = new LeitorBits(removerPrevencaoEmulacao(bytes));

  const perfilIdc = leitor.bits(8, 'profile_idc');
  const restricoes = leitor.bits(8, 'constraint_set_flags');
  const nivelIdc = leitor.bits(8, 'level_idc');
  const spsId = leitor.ue('seq_parameter_set_id');

  let chromaFormatIdc = 1;
  let separateColourPlane = false;
  let bitDepthLuma = 8;
  let bitDepthChroma = 8;
  if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135]
      .includes(perfilIdc)) {
    chromaFormatIdc = leitor.ue('chroma_format_idc');
    if (chromaFormatIdc === 3) {
      separateColourPlane = leitor.bit('separate_colour_plane_flag') === 1;
    }
    bitDepthLuma = leitor.ue('bit_depth_luma_minus8') + 8;
    bitDepthChroma = leitor.ue('bit_depth_chroma_minus8') + 8;
    leitor.bit('qpprime_y_zero_transform_bypass_flag');
    if (leitor.bit('seq_scaling_matrix_present_flag') === 1) {
      const listas = chromaFormatIdc !== 3 ? 8 : 12;
      for (let i = 0; i < listas; i++) {
        if (leitor.bit('seq_scaling_list_present_flag') === 1) {
          pularListaEscala(leitor, i < 6 ? 16 : 64);
        }
      }
    }
  }

  const log2MaxFrameNumMinus4 = leitor.ue('log2_max_frame_num_minus4');
  const picOrderCntType = leitor.ue('pic_order_cnt_type');
  if (picOrderCntType === 0) {
    leitor.ue('log2_max_pic_order_cnt_lsb_minus4');
  } else if (picOrderCntType === 1) {
    leitor.bit('delta_pic_order_always_zero_flag');
    leitor.se('offset_for_non_ref_pic');
    leitor.se('offset_for_top_to_bottom_field');
    const ciclo = leitor.ue('num_ref_frames_in_pic_order_cnt_cycle');
    for (let i = 0; i < ciclo; i++) leitor.se('offset_for_ref_frame');
  }
  const quadrosReferenciaMax = leitor.ue('max_num_ref_frames');
  leitor.bit('gaps_in_frame_num_value_allowed_flag');
  const larguraMbs = leitor.ue('pic_width_in_mbs_minus1') + 1;
  const alturaMapUnits = leitor.ue('pic_height_in_map_units_minus1') + 1;
  const frameMbsOnly = leitor.bit('frame_mbs_only_flag') === 1;
  if (!frameMbsOnly) leitor.bit('mb_adaptive_frame_field_flag');
  leitor.bit('direct_8x8_inference_flag');
  let recorte = null;
  if (leitor.bit('frame_cropping_flag') === 1) {
    recorte = {
      esquerda: leitor.ue('frame_crop_left_offset'),
      direita: leitor.ue('frame_crop_right_offset'),
      cima: leitor.ue('frame_crop_top_offset'),
      baixo: leitor.ue('frame_crop_bottom_offset'),
    };
  }
  const vuiPresente = leitor.bit('vui_parameters_present_flag') === 1;
  const vui = vuiPresente ? analisarVui(leitor) : null;

  const larguraCodificada = larguraMbs * 16;
  const alturaCodificada = (2 - (frameMbsOnly ? 1 : 0)) * alturaMapUnits * 16;
  // Unidades de recorte conforme o chroma (Tabela 6-1 da norma).
  const subLarguraC = chromaFormatIdc === 1 || chromaFormatIdc === 2 ? 2 : 1;
  const subAlturaC = chromaFormatIdc === 1 ? 2 : 1;
  const monocromatico = chromaFormatIdc === 0 || separateColourPlane;
  const unidadeRecorteX = monocromatico ? 1 : subLarguraC;
  const unidadeRecorteY = (monocromatico ? 1 : subAlturaC) *
    (2 - (frameMbsOnly ? 1 : 0));
  const largura = larguraCodificada - (recorte
    ? (recorte.esquerda + recorte.direita) * unidadeRecorteX : 0);
  const altura = alturaCodificada - (recorte
    ? (recorte.cima + recorte.baixo) * unidadeRecorteY : 0);

  return {
    perfilIdc,
    perfil: PERFIS_H264[perfilIdc] || `perfil ${perfilIdc}`,
    restricoes,
    nivelIdc,
    nivel: (nivelIdc / 10).toFixed(1),
    spsId,
    chromaFormatIdc,
    chroma: CHROMAS_H264[chromaFormatIdc] || `chroma ${chromaFormatIdc}`,
    separateColourPlane,
    bitDepthLuma, bitDepthChroma,
    bitsPorAmostra: bitDepthLuma,
    log2MaxFrameNumMinus4, picOrderCntType,
    quadrosReferenciaMax,
    larguraMbs, alturaMapUnits, frameMbsOnly,
    larguraCodificada, alturaCodificada,
    recorte, largura, altura,
    vuiPresente, vui,
    cor: vui ? vui.cor : null,
    hrd: {
      nalPresente: !!(vui && vui.hrdNalPresente),
      vclPresente: !!(vui && vui.hrdVclPresente),
      nal: vui ? vui.hrdNal : null,
      vcl: vui ? vui.hrdVcl : null,
    },
    quadrosPorSegundoVui: vui && vui.timing
      ? vui.timing.quadrosPorSegundo : null,
  };
}

// ---------------------------------------------------------------------
// 6. Sincronização áudio/vídeo a partir das trilhas, do elst e do
//    priming. Trilha pode vir bruta (análise de amostras) ou já como
//    resultado de calcularDuracaoTrilha. O priming do AAC só desloca o
//    início do conteúdo quando o elst ainda não o recortou: com
//    mediaTime maior ou igual ao priming, o recorte já aconteceu e
//    contar de novo deslocaria o áudio duas vezes. Idem para o
//    preenchimento final (padding) quando declarado.
// ---------------------------------------------------------------------

function resultadoTrilha(trilha) {
  if (!trilha) return null;
  return numero(trilha.duracaoSegundos) && numero(trilha.inicioSegundos)
    ? trilha : calcularDuracaoTrilha(trilha);
}

export function sincronizacaoAudioVideo(entrada = {}) {
  const video = resultadoTrilha(entrada.video);
  const audio = resultadoTrilha(entrada.audio);
  const toleranciaMs = entrada.toleranciaMs ??
    CONTRATO_CODEC.comum.sincronizacao.toleranciaMs;
  if (!video || !audio || video.duracaoSegundos == null ||
      audio.duracaoSegundos == null) {
    return {
      sincronizado: false, toleranciaMs,
      desvioInicioMs: null, desvioFimMs: null,
      defeitos: [defeitoCodec('sincronização áudio/vídeo',
        'trilha sem duração calculável', 'vídeo e áudio com duração')],
    };
  }
  const primingAmostras = entrada.primingAmostras ?? 0;
  const preenchimentoFinal = entrada.amostrasPreenchimentoFinal ?? 0;
  const timescaleAudio = audio.timescale ||
    CONTRATO_CODEC.comum.audio.formato.amostragemHz;
  const elstRecortouPriming = !!(audio.edicao &&
    numero(audio.edicao.primeiroMediaTime) &&
    audio.edicao.primeiroMediaTime >= primingAmostras &&
    primingAmostras > 0);
  const inicioConteudoAudio = audio.inicioSegundos +
    (!elstRecortouPriming && primingAmostras > 0
      ? primingAmostras / timescaleAudio : 0);
  const fimConteudoAudio = audio.fimSegundos -
    (!audio.edicao && preenchimentoFinal > 0
      ? preenchimentoFinal / timescaleAudio : 0);
  const desvioInicioMs = (inicioConteudoAudio - video.inicioSegundos) * 1000;
  const desvioFimMs = (fimConteudoAudio - video.fimSegundos) * 1000;
  const sincronizado = Math.abs(desvioInicioMs) <= toleranciaMs &&
    Math.abs(desvioFimMs) <= toleranciaMs;
  const defeitos = [];
  if (!sincronizado) {
    defeitos.push(defeitoCodec('sincronização áudio/vídeo',
      `início ${desvioInicioMs.toFixed(2)} ms, fim ${desvioFimMs.toFixed(2)} ms`,
      `desvios dentro de ${toleranciaMs.toFixed(2)} ms`));
  }
  return {
    sincronizado, toleranciaMs,
    desvioInicioMs, desvioFimMs,
    diferencaDuracaoMs: ((fimConteudoAudio - inicioConteudoAudio) -
      video.duracaoSegundos) * 1000,
    inicioVideoSegundos: video.inicioSegundos,
    fimVideoSegundos: video.fimSegundos,
    inicioAudioSegundos: inicioConteudoAudio,
    fimAudioSegundos: fimConteudoAudio,
    duracaoVideoSegundos: video.duracaoSegundos,
    duracaoAudioSegundos: fimConteudoAudio - inicioConteudoAudio,
    primingAmostras,
    primingJaRecortadoPeloElst: elstRecortouPriming,
    situacaoElstAudio: audio.situacaoElst,
    situacaoElstVideo: video.situacaoElst,
    defeitos,
  };
}

// ---------------------------------------------------------------------
// 7. Loudness integrado e true peak de PCM float dual mono.
//
// Método declarado — aproximação simplificada do BS.1770, não uma
// implementação certificada:
//   - ponderação K pelos dois biquads do BS.1770 (prateleira de
//     pré-filtro e passa-alta RLB) com os coeficientes de 48 kHz,
//     a amostragem do contrato; outra amostragem é recusada em vez
//     de medida com coeficientes errados;
//   - pesos de canal 1,0 para esquerdo e direito: no dual mono os
//     dois canais idênticos somam, como manda a soma de canais do
//     BS.1770 para estéreo;
//   - blocos de 400 ms com 75% de sobreposição, gate absoluto de
//     -70 LUFS e gate relativo de -10 LU abaixo do nível sem gate
//     relativo; sinal mais curto que um bloco é medido inteiro;
//   - constante -0,691 do BS.1770 sobre a soma das médias quadráticas
//     ponderadas;
//   - true peak por sobreamostragem de 4× com interpolação sinc
//     janelada (raio de 8 amostras), avaliado nos intervalos que
//     podem superar o pico de amostra;
//   - silêncio devolve loudness e true peak nulos, nomeados.
// ---------------------------------------------------------------------

export const METODO_LOUDNESS = 'BS.1770 simplificado: ponderação K ' +
  '(coeficientes de 48 kHz), blocos de 400 ms com 75% de sobreposição, ' +
  'gates absoluto de -70 LUFS e relativo de -10 LU, soma dos dois ' +
  'canais do dual mono; true peak por sobreamostragem de 4× com sinc ' +
  'janelado. Aproximação declarada, sem certificação BS.1770.';

const BIQUADS_K_48K = [
  { b: [1.53512485958697, -2.69169618940638, 1.19839281085285],
    a: [1, -1.69065929318241, 0.73248077421585] },
  { b: [1, -2, 1], a: [1, -1.99004745483398, 0.99007225036621] },
];

function filtrarBiquad(amostras, { b, a }) {
  const saida = new Float64Array(amostras.length);
  let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
  for (let i = 0; i < amostras.length; i++) {
    const x = amostras[i];
    const y = b[0] * x + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2;
    saida[i] = y;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
  }
  return saida;
}

function canaisDePcm(entrada, canais) {
  if (entrada && !ArrayBuffer.isView(entrada) && !Array.isArray(entrada) &&
      (entrada.esquerdo || entrada.direito || entrada.canais)) {
    const lista = entrada.canais || [entrada.esquerdo, entrada.direito];
    return lista.map((canal) => Float64Array.from(canal || []));
  }
  if (Array.isArray(entrada) && entrada.length &&
      (Array.isArray(entrada[0]) || ArrayBuffer.isView(entrada[0]))) {
    return entrada.map((canal) => Float64Array.from(canal));
  }
  const intercalado = Float64Array.from(entrada || []);
  const porCanal = Math.floor(intercalado.length / canais);
  const lista = Array.from({ length: canais },
    () => new Float64Array(porCanal));
  for (let i = 0; i < porCanal; i++) {
    for (let c = 0; c < canais; c++) lista[c][i] = intercalado[i * canais + c];
  }
  return lista;
}

function truePeakCanal(amostras) {
  let picoAmostra = 0;
  for (const valor of amostras) {
    const modulo = Math.abs(valor);
    if (modulo > picoAmostra) picoAmostra = modulo;
  }
  if (picoAmostra === 0) return { picoAmostra: 0, truePeak: 0 };
  // Núcleos sinc janelados das fases 1/4, 1/2 e 3/4, raio 8.
  const raio = 8;
  const nucleos = [0.25, 0.5, 0.75].map((fase) => {
    const coeficientes = [];
    let soma = 0;
    for (let k = -raio + 1; k <= raio; k++) {
      const d = fase - k;
      const sinc = Math.abs(d) < 1e-12 ? 1
        : Math.sin(Math.PI * d) / (Math.PI * d);
      const janela = 0.5 + 0.5 * Math.cos(Math.PI * d / raio);
      const coeficiente = sinc * janela;
      coeficientes.push({ k, coeficiente });
      soma += coeficiente;
    }
    for (const item of coeficientes) item.coeficiente /= soma;
    return coeficientes;
  });
  const normaMaxima = Math.max(...nucleos.map((nucleo) =>
    nucleo.reduce((soma, item) => soma + Math.abs(item.coeficiente), 0)));
  // Só intervalos cujas pontas podem, pelo limite da norma do núcleo,
  // gerar valor acima do pico de amostra já conhecido.
  const limiar = picoAmostra / normaMaxima;
  let truePeak = picoAmostra;
  for (let i = 0; i + 1 < amostras.length; i++) {
    if (Math.max(Math.abs(amostras[i]), Math.abs(amostras[i + 1])) <= limiar) {
      continue;
    }
    for (const nucleo of nucleos) {
      let valor = 0;
      for (const { k, coeficiente } of nucleo) {
        const indice = i + k;
        if (indice >= 0 && indice < amostras.length) {
          valor += coeficiente * amostras[indice];
        }
      }
      const modulo = Math.abs(valor);
      if (modulo > truePeak) truePeak = modulo;
    }
  }
  return { picoAmostra, truePeak };
}

export function medirLoudnessTruePeak(entrada, opcoes = {}) {
  const amostragemHz = opcoes.amostragemHz ??
    CONTRATO_CODEC.comum.audio.formato.amostragemHz;
  if (amostragemHz !== 48000) {
    throw new RangeError(
      `loudness pelo método declarado usa coeficientes K de 48000 Hz; ` +
      `recebido ${amostragemHz} Hz`);
  }
  const canaisPedidos = opcoes.canais ?? 2;
  const canais = canaisDePcm(entrada, canaisPedidos);
  const amostrasPorCanal = canais.length
    ? Math.min(...canais.map((canal) => canal.length)) : 0;
  const toleranciaDualMono = opcoes.toleranciaDualMono ?? 1e-4;
  let diferencaMaximaCanais = 0;
  if (canais.length >= 2) {
    for (let i = 0; i < amostrasPorCanal; i++) {
      const diferenca = Math.abs(canais[0][i] - canais[1][i]);
      if (diferenca > diferencaMaximaCanais) diferencaMaximaCanais = diferenca;
    }
  }
  const dualMono = canais.length === 2 &&
    diferencaMaximaCanais <= toleranciaDualMono;

  const ponderados = canais.map((canal) =>
    BIQUADS_K_48K.reduce((atual, biquad) => filtrarBiquad(atual, biquad),
      canal.subarray(0, amostrasPorCanal)));
  const bloco = Math.round(0.4 * amostragemHz);
  const passo = Math.round(0.1 * amostragemHz);
  const energiasBloco = [];
  if (amostrasPorCanal > 0) {
    const inicios = [];
    if (amostrasPorCanal <= bloco) inicios.push(0);
    else {
      for (let inicio = 0; inicio + bloco <= amostrasPorCanal;
          inicio += passo) inicios.push(inicio);
    }
    for (const inicio of inicios) {
      const fim = Math.min(inicio + bloco, amostrasPorCanal);
      let z = 0;
      for (const canal of ponderados) {
        let soma = 0;
        for (let i = inicio; i < fim; i++) soma += canal[i] * canal[i];
        z += soma / (fim - inicio);
      }
      energiasBloco.push(z);
    }
  }
  const loudnessDe = (energias) => {
    if (!energias.length) return null;
    const media = energias.reduce((soma, z) => soma + z, 0) / energias.length;
    return media > 0 ? -0.691 + 10 * Math.log10(media) : null;
  };
  const aposGateAbsoluto = energiasBloco.filter((z) =>
    z > 0 && -0.691 + 10 * Math.log10(z) > -70);
  let loudnessIntegradoLufs = loudnessDe(aposGateAbsoluto);
  let blocosAposGate = aposGateAbsoluto.length;
  if (loudnessIntegradoLufs != null) {
    const limiarRelativo = loudnessIntegradoLufs - 10;
    const aposGateRelativo = aposGateAbsoluto.filter((z) =>
      -0.691 + 10 * Math.log10(z) > limiarRelativo);
    if (aposGateRelativo.length) {
      loudnessIntegradoLufs = loudnessDe(aposGateRelativo);
      blocosAposGate = aposGateRelativo.length;
    }
  }

  let picoAmostra = 0;
  let truePeak = 0;
  for (const canal of canais) {
    const medido = truePeakCanal(canal.subarray(0, amostrasPorCanal));
    picoAmostra = Math.max(picoAmostra, medido.picoAmostra);
    truePeak = Math.max(truePeak, medido.truePeak);
  }
  const paraDb = (linear) => linear > 0 ? 20 * Math.log10(linear) : null;
  const truePeakDbtp = paraDb(truePeak);
  const contrato = CONTRATO_CODEC.comum.audio.loudness;
  return {
    metodo: METODO_LOUDNESS,
    amostragemHz,
    canais: canais.length,
    amostrasPorCanal,
    duracaoSegundos: amostrasPorCanal / amostragemHz,
    dualMono, diferencaMaximaCanais,
    loudnessIntegradoLufs,
    truePeakDbtp,
    picoAmostraDbfs: paraDb(picoAmostra),
    blocosAnalisados: energiasBloco.length,
    blocosAposGate,
    conforme: {
      loudness: loudnessIntegradoLufs != null &&
        Math.abs(loudnessIntegradoLufs - contrato.integradoLufsAlvo) <=
          contrato.toleranciaLu,
      truePeak: truePeakDbtp != null &&
        truePeakDbtp <= contrato.truePeakMaximoDbtp,
      dualMono,
    },
  };
}

// ---------------------------------------------------------------------
// 8. Validação estrutural do MP4 a partir da análise fornecida:
//   {
//     tamanhoArquivoBytes,
//     caixas: [{ tipo, inicio, tamanho, cabecalhoBytes?, filhos? }],
//     trilhas: [{ tipo: 'video'|'audio', amostras: [{inicio, bytes}],
//                 trechos: [{inicio, tamanho}],
//                 deslocamentosTrechos: [n],   // stco/co64 lidos
//                 quantidadeAmostrasDeclarada, // stsz
//                 totalAmostrasStts }],
//     referencias: [{ de, para, inicio, tamanho }],
//   }
// Confere caixas de topo (ftyp primeiro, moov e mdat presentes, sem
// sobreposição e dentro do arquivo), filhos dentro do pai, hierarquia
// obrigatória por trilha (mvhd/tkhd/mdhd/hdlr/stbl com stsd, stts,
// stsc, stsz e stco ou co64; avc1/avcC no vídeo, mp4a/esds no áudio),
// amostras e trechos apontando para dentro da carga do mdat, sem
// sobreposição entre amostras, contagens declaradas casando com as
// amostras, deslocamentos de trecho casando com inícios reais e
// referências genéricas resolvendo para caixas existentes.
// ---------------------------------------------------------------------

function achatarCaixas(caixas, prefixo = '', pai = null, saida = []) {
  const contagem = new Map();
  for (const caixa of caixas || []) {
    const tipo = caixa.tipo ?? caixa.type ?? null;
    const indice = contagem.get(tipo) || 0;
    contagem.set(tipo, indice + 1);
    const inicio = caixa.inicio ?? caixa.offset ?? null;
    const tamanho = caixa.tamanho ?? caixa.size ?? null;
    const cabecalhoBytes = caixa.cabecalhoBytes ?? caixa.headerSize ??
      (caixa.tamanho64 != null || caixa.largesize != null ? 16 : 8);
    const registro = {
      caixa, tipo, inicio, tamanho, cabecalhoBytes,
      fim: numero(inicio) && numero(tamanho) ? inicio + tamanho : null,
      caminho: `${prefixo}${tipo}[${indice}]`,
      caminhoSimples: `${prefixo}${tipo}`,
      pai,
      filhos: [],
    };
    saida.push(registro);
    if (pai) pai.filhos.push(registro);
    achatarCaixas(caixa.filhos || caixa.children || [],
      `${registro.caminho}/`, registro, saida);
  }
  return saida;
}

function descendentes(registro) {
  const saida = [];
  const pilha = [...registro.filhos];
  while (pilha.length) {
    const atual = pilha.shift();
    saida.push(atual);
    pilha.unshift(...atual.filhos);
  }
  return saida;
}

export function validarEstruturaMp4(analise = {}) {
  const defeitos = [];
  const tamanhoArquivo = analise.tamanhoArquivoBytes ??
    analise.tamanhoArquivo ?? null;
  const topo = achatarCaixas(analise.caixas || [])
    .filter((registro) => registro.pai === null);
  const todas = achatarCaixas(analise.caixas || []);
  if (!topo.length) {
    return [defeitoCodec('caixas do MP4', 0,
      'ftyp, moov e mdat presentes')];
  }
  const estrutura = CONTRATO_CODEC.comum.estruturaMp4;
  if (topo[0].tipo !== estrutura.primeiraCaixa) {
    defeitos.push(defeitoCodec('primeira caixa do MP4', topo[0].tipo,
      estrutura.primeiraCaixa));
  }
  for (const tipo of estrutura.caixasTopoObrigatorias) {
    if (!topo.some((registro) => registro.tipo === tipo)) {
      defeitos.push(defeitoCodec(`caixa ${tipo} do MP4`, 'ausente',
        'presente no topo do arquivo'));
    }
  }
  for (const registro of todas) {
    if (!numero(registro.inicio) || !numero(registro.tamanho) ||
        registro.tamanho < registro.cabecalhoBytes) {
      defeitos.push(defeitoCodec(`caixa ${registro.caminho}`,
        `início ${registro.inicio}, tamanho ${registro.tamanho}`,
        `tamanho de pelo menos o cabeçalho de ${registro.cabecalhoBytes} bytes`));
      continue;
    }
    if (numero(tamanhoArquivo) && registro.fim > tamanhoArquivo) {
      defeitos.push(defeitoCodec(`caixa ${registro.caminho}`,
        `termina em ${registro.fim}`,
        `dentro do arquivo de ${tamanhoArquivo} bytes`));
    }
    if (registro.pai && numero(registro.pai.inicio) &&
        numero(registro.pai.fim) &&
        (registro.inicio < registro.pai.inicio + registro.pai.cabecalhoBytes ||
         registro.fim > registro.pai.fim)) {
      defeitos.push(defeitoCodec(`caixa ${registro.caminho}`,
        `${registro.inicio} a ${registro.fim}`,
        `dentro de ${registro.pai.caminho}`));
    }
  }
  const topoOrdenado = [...topo].sort((a, b) => a.inicio - b.inicio);
  for (let i = 1; i < topoOrdenado.length; i++) {
    if (numero(topoOrdenado[i - 1].fim) &&
        topoOrdenado[i].inicio < topoOrdenado[i - 1].fim) {
      defeitos.push(defeitoCodec('sobreposição de caixas de topo',
        `${topoOrdenado[i - 1].tipo} e ${topoOrdenado[i].tipo}`,
        'caixas de topo sem sobreposição'));
    }
  }

  const moov = topo.find((registro) => registro.tipo === 'moov');
  const cargasMdat = topo.filter((registro) => registro.tipo === 'mdat')
    .map((registro) => ({
      inicio: registro.inicio + registro.cabecalhoBytes,
      fim: registro.fim,
    }));
  const dentroDoMdat = (inicio, tamanho) => cargasMdat.some((carga) =>
    numero(inicio) && numero(tamanho) &&
    inicio >= carga.inicio && inicio + tamanho <= carga.fim);

  const traks = moov
    ? moov.filhos.filter((registro) => registro.tipo === 'trak') : [];
  if (moov && !moov.filhos.some((registro) => registro.tipo === 'mvhd')) {
    defeitos.push(defeitoCodec('caixa mvhd', 'ausente', 'presente no moov'));
  }
  const trilhas = analise.trilhas || [];
  if (trilhas.length && traks.length !== trilhas.length) {
    defeitos.push(defeitoCodec('trilhas no moov', traks.length,
      `${trilhas.length}, uma por trilha analisada`));
  }
  const tiposTrilha = trilhas.map((trilha) =>
    trilha.tipo === 'vide' ? 'video'
      : trilha.tipo === 'soun' ? 'audio' : trilha.tipo);
  for (const esperada of estrutura.trilhasEsperadas) {
    if (trilhas.length && !tiposTrilha.includes(esperada)) {
      defeitos.push(defeitoCodec(`trilha de ${esperada}`, 'ausente',
        'presente'));
    }
  }

  trilhas.forEach((trilha, indice) => {
    const tipo = tiposTrilha[indice];
    const trak = traks[indice];
    if (trak) {
      const dentro = descendentes(trak);
      const tiposDentro = new Set(dentro.map((registro) => registro.tipo));
      const obrigatorias = ['tkhd', 'mdia', 'mdhd', 'hdlr', 'minf',
        'stbl', 'stsd', 'stts', 'stsc', 'stsz'];
      for (const tipoCaixa of obrigatorias) {
        if (!tiposDentro.has(tipoCaixa)) {
          defeitos.push(defeitoCodec(
            `caixa ${tipoCaixa} da trilha ${indice}`, 'ausente',
            'presente na hierarquia da trilha'));
        }
      }
      if (!tiposDentro.has('stco') && !tiposDentro.has('co64')) {
        defeitos.push(defeitoCodec(
          `deslocamentos de trecho da trilha ${indice}`, 'ausentes',
          'stco ou co64 presente'));
      }
      const entradaEsperada = tipo === 'video' ? ['avc1', 'avcC']
        : tipo === 'audio' ? ['mp4a', 'esds'] : [];
      for (const tipoCaixa of entradaEsperada) {
        if (!tiposDentro.has(tipoCaixa)) {
          defeitos.push(defeitoCodec(
            `caixa ${tipoCaixa} da trilha ${indice}`, 'ausente',
            `presente na trilha de ${tipo}`));
        }
      }
    }

    const amostras = trilha.amostras || [];
    const intervalos = [];
    amostras.forEach((amostra, posicao) => {
      const inicio = amostra.inicio ?? amostra.deslocamento ??
        amostra.offset ?? null;
      const tamanho = amostra.bytes ?? amostra.tamanho ??
        amostra.size ?? null;
      if (!dentroDoMdat(inicio, tamanho)) {
        defeitos.push(defeitoCodec(
          `amostra ${posicao} da trilha ${indice}`,
          `início ${inicio}, tamanho ${tamanho}`,
          'dentro da carga de um mdat'));
      } else {
        intervalos.push({ inicio, fim: inicio + tamanho, posicao });
      }
    });
    intervalos.sort((a, b) => a.inicio - b.inicio);
    for (let i = 1; i < intervalos.length; i++) {
      if (intervalos[i].inicio < intervalos[i - 1].fim) {
        defeitos.push(defeitoCodec(
          `sobreposição de amostras da trilha ${indice}`,
          `amostras ${intervalos[i - 1].posicao} e ${intervalos[i].posicao}`,
          'amostras sem sobreposição no mdat'));
      }
    }
    const trechos = trilha.trechos || trilha.chunks || [];
    trechos.forEach((trecho, posicao) => {
      const inicio = trecho.inicio ?? trecho.deslocamento ??
        trecho.offset ?? null;
      const tamanho = trecho.tamanho ?? trecho.bytes ??
        trecho.size ?? null;
      if (!dentroDoMdat(inicio, tamanho)) {
        defeitos.push(defeitoCodec(
          `trecho ${posicao} da trilha ${indice}`,
          `início ${inicio}, tamanho ${tamanho}`,
          'dentro da carga de um mdat'));
      }
    });
    const iniciosReais = new Set([
      ...trechos.map((trecho) => trecho.inicio ?? trecho.deslocamento ??
        trecho.offset),
      ...amostras.map((amostra) => amostra.inicio ??
        amostra.deslocamento ?? amostra.offset),
    ]);
    const deslocamentos = trilha.deslocamentosTrechos ??
      trilha.stco ?? trilha.co64 ?? [];
    deslocamentos.forEach((deslocamento, posicao) => {
      if (!dentroDoMdat(deslocamento, 1)) {
        defeitos.push(defeitoCodec(
          `deslocamento de trecho ${posicao} da trilha ${indice}`,
          deslocamento, 'dentro da carga de um mdat'));
      } else if (iniciosReais.size && !iniciosReais.has(deslocamento)) {
        defeitos.push(defeitoCodec(
          `deslocamento de trecho ${posicao} da trilha ${indice}`,
          deslocamento, 'início de um trecho ou amostra da trilha'));
      }
    });
    const declarada = trilha.quantidadeAmostrasDeclarada ??
      trilha.stszQuantidade ?? null;
    if (declarada != null && amostras.length &&
        declarada !== amostras.length) {
      defeitos.push(defeitoCodec(
        `quantidade de amostras da trilha ${indice}`,
        `${amostras.length} analisadas`,
        `${declarada} declaradas no stsz`));
    }
    const totalStts = trilha.totalAmostrasStts ?? null;
    if (totalStts != null && amostras.length &&
        totalStts !== amostras.length) {
      defeitos.push(defeitoCodec(
        `total de amostras do stts da trilha ${indice}`,
        totalStts, `${amostras.length} amostras analisadas`));
    }
  });

  const caminhos = new Set();
  for (const registro of todas) {
    caminhos.add(registro.caminho);
    caminhos.add(registro.caminhoSimples);
  }
  for (const referencia of analise.referencias || []) {
    if (referencia.de && !caminhos.has(referencia.de)) {
      defeitos.push(defeitoCodec('origem de referência entre caixas',
        referencia.de, 'caminho de caixa existente'));
    }
    const destino = todas.find((registro) =>
      registro.caminho === referencia.para ||
      registro.caminhoSimples === referencia.para ||
      registro.tipo === referencia.para);
    if (!destino) {
      defeitos.push(defeitoCodec('destino de referência entre caixas',
        referencia.para, 'caixa existente'));
    } else if (numero(referencia.inicio) && numero(referencia.tamanho) &&
        (referencia.inicio < destino.inicio ||
         referencia.inicio + referencia.tamanho > destino.fim)) {
      defeitos.push(defeitoCodec('referência entre caixas',
        `${referencia.de || '?'} aponta ${referencia.inicio} ` +
        `+ ${referencia.tamanho}`,
        `dentro de ${destino.caminho}`));
    }
  }
  return defeitos;
}

// ---------------------------------------------------------------------
// 9. Conferência agregada contra o contrato. Cada seção fornecida é
//    conferida campo a campo; campo ausente dentro de seção fornecida
//    é defeito nomeado de não medido. O nível preferido é preferência:
//    nível aceito aprova, e o atendimento da preferência é relatado.
// ---------------------------------------------------------------------

export function conferirContratoCodec(entrada = {}) {
  const verificacoes = [];
  const verificar = (id, ok, medido, esperado) => {
    verificacoes.push({ id, ok: !!ok, medido, esperado });
  };
  const presetId = entrada.preset ?? 'full-hd';
  const preset = CONTRATO_CODEC.presets[presetId];
  if (!preset) {
    verificar('preset', false, presetId,
      Object.keys(CONTRATO_CODEC.presets).join(' ou '));
    return { aprovado: false, preset: presetId, verificacoes,
      defeitos: verificacoes.filter((v) => !v.ok)
        .map((v) => defeitoCodec(v.id, v.medido, v.esperado)) };
  }
  verificar('preset', true, presetId, preset.nome);
  const comumVideo = CONTRATO_CODEC.comum.video;
  const comumAudio = CONTRATO_CODEC.comum.audio;

  let nivelPreferidoAtendido = null;
  if (entrada.video) {
    const video = { ...entrada.video };
    if (video.bytesSps && !video.sps) video.sps = analisarSps(video.bytesSps);
    if (video.sps) {
      video.perfilIdc ??= video.sps.perfilIdc;
      video.nivel ??= video.sps.nivel;
      video.largura ??= video.sps.largura;
      video.altura ??= video.sps.altura;
      video.chromaFormatIdc ??= video.sps.chromaFormatIdc;
      video.bitsPorAmostra ??= video.sps.bitsPorAmostra;
      video.quadrosReferencia ??= video.sps.quadrosReferenciaMax;
      video.cor ??= video.sps.cor;
    }
    verificar('video.dimensoes',
      video.largura === preset.dimensoes.largura &&
        video.altura === preset.dimensoes.altura,
      `${video.largura} × ${video.altura}`,
      `${preset.dimensoes.largura} × ${preset.dimensoes.altura}`);
    if (video.quadrosPorSegundo != null) {
      verificar('video.quadros-por-segundo',
        video.quadrosPorSegundo === preset.dimensoes.quadrosPorSegundo,
        video.quadrosPorSegundo, preset.dimensoes.quadrosPorSegundo);
    }
    verificar('video.perfil', video.perfilIdc === comumVideo.perfilIdc,
      video.perfilIdc, `${comumVideo.perfil} (${comumVideo.perfilIdc})`);
    verificar('video.nivel',
      preset.video.niveisAceitos.includes(String(video.nivel)),
      video.nivel, preset.video.niveisAceitos.join(' ou '));
    nivelPreferidoAtendido =
      String(video.nivel) === preset.video.nivelPreferido;
    const taxa = preset.video.taxaMbps;
    verificar('video.taxa',
      numero(video.taxaMbps) &&
        video.taxaMbps >= taxa.minima && video.taxaMbps <= taxa.maxima,
      video.taxaMbps == null ? 'não medido' : `${video.taxaMbps} Mbps`,
      `${taxa.minima} a ${taxa.maxima} Mbps, alvo ${taxa.alvo}`);
    const defeitosNivel = validarNivelH264({
      nivel: video.nivel, perfilIdc: video.perfilIdc,
      largura: video.largura, altura: video.altura,
      quadrosPorSegundo: video.quadrosPorSegundo ??
        preset.dimensoes.quadrosPorSegundo,
      taxaMbps: video.taxaMbps,
      quadrosReferencia: video.quadrosReferencia,
    });
    verificar('video.limites-do-nivel', defeitosNivel.length === 0,
      defeitosNivel.map((d) => d.item).join('; ') || 'dentro do nível',
      'MaxFS, MaxMBPS, MaxBR e DPB do nível declarado');
    verificar('video.chroma',
      video.chromaFormatIdc === comumVideo.formato.chromaFormatIdc,
      video.chromaFormatIdc, comumVideo.formato.chroma);
    verificar('video.bits',
      video.bitsPorAmostra === comumVideo.formato.bitsPorAmostra,
      video.bitsPorAmostra, comumVideo.formato.bitsPorAmostra);
    const cor = video.cor || {};
    const corContrato = comumVideo.formato.cor;
    verificar('video.cor',
      cor.primariasCodigo === corContrato.primariasCodigo &&
        cor.transferenciaCodigo === corContrato.transferenciaCodigo &&
        cor.matrizCodigo === corContrato.matrizCodigo &&
        (cor.faixaCompleta === false || cor.faixa === 'limitada'),
      video.cor ? `${cor.primariasCodigo}/${cor.transferenciaCodigo}/` +
        `${cor.matrizCodigo}/${cor.faixa || (cor.faixaCompleta ? 'completa' : 'limitada')}`
        : 'não medido',
      'BT.709 primárias/transferência/matriz, faixa limitada');
  }

  if (entrada.audio) {
    const audio = entrada.audio;
    const formato = comumAudio.formato;
    verificar('audio.codec',
      audio.codec === formato.codec || audio.objectType === formato.objectType,
      audio.codec ?? audio.objectType ?? 'não medido', 'AAC-LC (objectType 2)');
    verificar('audio.canais-dual-mono',
      audio.canais === formato.canais && audio.dualMono === true,
      `${audio.canais} canais, dualMono ${audio.dualMono}`,
      '2 canais dual mono');
    verificar('audio.amostragem', audio.amostragemHz === formato.amostragemHz,
      audio.amostragemHz, formato.amostragemHz);
    const taxa = formato.taxaKbps;
    verificar('audio.taxa',
      numero(audio.taxaKbps) &&
        audio.taxaKbps >= taxa.minimaAceita &&
        audio.taxaKbps <= taxa.maximaAceita,
      audio.taxaKbps == null ? 'não medido' : `${audio.taxaKbps} kbps`,
      `${taxa.minimaAceita} a ${taxa.maximaAceita} kbps, alvo ${taxa.alvo}`);
    const loudness = comumAudio.loudness;
    verificar('audio.loudness',
      numero(audio.loudnessLufs) &&
        Math.abs(audio.loudnessLufs - loudness.integradoLufsAlvo) <=
          loudness.toleranciaLu,
      audio.loudnessLufs == null ? 'não medido' : `${audio.loudnessLufs} LUFS`,
      `${loudness.integradoLufsAlvo} ± ${loudness.toleranciaLu} LUFS`);
    verificar('audio.true-peak',
      numero(audio.truePeakDbtp) &&
        audio.truePeakDbtp <= loudness.truePeakMaximoDbtp,
      audio.truePeakDbtp == null ? 'não medido' : `${audio.truePeakDbtp} dBTP`,
      `no máximo ${loudness.truePeakMaximoDbtp} dBTP`);
  }

  if (entrada.sincronizacao) {
    const sincronizacao = entrada.sincronizacao;
    verificar('sincronizacao',
      sincronizacao.sincronizado === true ||
        (numero(sincronizacao.desvioInicioMs) &&
         numero(sincronizacao.desvioFimMs) &&
         Math.abs(sincronizacao.desvioInicioMs) <=
           CONTRATO_CODEC.comum.sincronizacao.toleranciaMs &&
         Math.abs(sincronizacao.desvioFimMs) <=
           CONTRATO_CODEC.comum.sincronizacao.toleranciaMs),
      `início ${sincronizacao.desvioInicioMs} ms, ` +
      `fim ${sincronizacao.desvioFimMs} ms`,
      `desvios dentro de ` +
      `${CONTRATO_CODEC.comum.sincronizacao.toleranciaMs.toFixed(2)} ms`);
  }

  let defeitosEstrutura = [];
  if (entrada.estrutura) {
    defeitosEstrutura = validarEstruturaMp4(entrada.estrutura);
    verificar('estrutura-mp4', defeitosEstrutura.length === 0,
      defeitosEstrutura.map((d) => d.item).join('; ') || 'íntegra',
      'caixas e referências íntegras');
  }

  const defeitos = [
    ...verificacoes.filter((v) => !v.ok)
      .map((v) => defeitoCodec(v.id, v.medido, v.esperado)),
    ...defeitosEstrutura,
  ];
  return {
    aprovado: defeitos.length === 0,
    preset: presetId,
    nivelPreferidoAtendido,
    verificacoes,
    defeitos,
  };
}
