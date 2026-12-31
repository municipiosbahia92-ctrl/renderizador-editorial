'use strict';

// Núcleo do Renderizador Editorial: leitura do pacote em fluxo,
// validação completa, decodificação dos segmentos e desenho quadro a
// quadro em Canvas na geometria oficial. Sem biblioteca externa: ZIP,
// SHA-256, demux MP4 e a linha do tempo são lidos aqui, e o aparelho
// fornece DecompressionStream, OPFS, Canvas e WebCodecs.

export const VERSAO_APLICATIVO = '0.11.12';
export const FORMATO_PACOTE = 'pacote-render-celular';
export const VERSAO_FORMATO = '1.3';
// Lista fechada das versões do formato do pacote que esta versão do
// aplicativo lê, no manifesto e na linha do tempo. Versão minor nova
// só entra na lista de um aplicativo que já lê os campos dela; fora
// da lista, a abertura reprova com defeito nomeado e rota de
// atualização do aplicativo. A versão mínima do aplicativo declarada
// no pacote segue conferida como segunda trava.
export const VERSOES_FORMATO_COMPATIVEIS = Object.freeze(['1.1', '1.2', '1.3']);
// Limite declarado do pacote: ZIP comum, sem ZIP64, com teto de
// 4 GB por arquivo e 65.535 entradas, muito acima do tamanho
// corrente das produções. O relatório de abertura declara o limite
// e a recusa de ZIP64 nomeia a rota de gerar o pacote no formato
// vigente.
export const LIMITE_ZIP_PACOTE = Object.freeze({
  tipo: 'ZIP comum, sem ZIP64',
  bytesMaximosPorArquivo: 0xffffffff,
  entradasMaximas: 65535,
  declaracao: 'ZIP comum, sem ZIP64, até 4 GB por arquivo e 65.535 entradas',
});
// Prefixo dos caches da cópia local do aplicativo: a limpeza da
// cópia e a ativação de versão nova alcançam somente caches com
// este prefixo, preservando os de outros projetos na mesma origem.
export const PREFIXO_CACHE_APLICATIVO = 'renderizador-editorial-';
export function ehCacheDoAplicativo(nome) {
  return typeof nome === 'string' &&
    nome.startsWith(PREFIXO_CACHE_APLICATIVO);
}
export function cachesAntigosDoAplicativo(nomes, cacheVigente) {
  return (nomes || []).filter((nome) =>
    ehCacheDoAplicativo(nome) && nome !== cacheVigente);
}
// O escopo do trabalhador de serviço do aplicativo é o diretório da
// página; a limpeza desregistra somente o registro desse escopo.
export function ehEscopoDoAplicativo(escopo, enderecoPagina) {
  try {
    const pagina = new URL(enderecoPagina);
    const diretorio = pagina.pathname.endsWith('/')
      ? pagina.pathname
      : pagina.pathname.slice(0, pagina.pathname.lastIndexOf('/') + 1);
    return new URL(escopo).href === new URL(diretorio, pagina.origin).href;
  } catch (_) { return false; }
}
// Endereço temporário de arquivo: a revogação é agendada para depois
// do uso concluído — no download reserva, depois de o navegador
// concluir a entrega; nos endereços de exibição, depois de saírem
// da tela. O intervalo seguro mantém o arquivo acessível durante a
// entrega assíncrona do navegador.
export const ATRASO_REVOGACAO_URL_TEMPORARIA_MS = 60000;
export function revogarUrlTemporariaDepois(url, opcoes = {}) {
  if (!url) return null;
  const agendar = opcoes.agendar ||
    ((funcao, atraso) => setTimeout(funcao, atraso));
  const revogar = opcoes.revogar ||
    ((endereco) => URL.revokeObjectURL(endereco));
  const atraso = Number.isFinite(opcoes.atrasoMs)
    ? opcoes.atrasoMs : ATRASO_REVOGACAO_URL_TEMPORARIA_MS;
  return agendar(() => revogar(url), atraso);
}
// Declaração do modo de armazenamento em memória para a tela, na
// mesma informação que o relatório registra: com a área privada
// indisponível, o trabalho vive na memória da sessão, fechar o
// aplicativo encerra o estado guardado e exportar o histórico
// guarda a cópia nos Arquivos. Com a área privada disponível, não
// há declaração e a retomada ao reabrir segue como sempre.
export function declaracaoModoMemoria(info) {
  if (!info || info.modo !== 'memoria') return null;
  return 'Armazenamento em memória nesta sessão: fechar o ' +
    'aplicativo encerra o progresso guardado. Exporte o histórico ' +
    'para guardar a cópia nos Arquivos.';
}
export const QUADROS_POR_SEGUNDO = 30;
// Geometria oficial da montagem aprovada: a linha do tempo é declarada
// em 1080 × 1920 e cada preset desenha essa geometria na escala dele.
export const LARGURA = 1080;
export const ALTURA = 1920;

// Tabela única dos presets de saída, fonte dos valores lidos pelo
// seletor, pela calibragem, pelo codificador, pelo controle de
// orçamento, pela composição, pela conferência e pelo relatório. O
// editor escolhe na tela da pauta; o padrão é Full HD e a última
// escolha fica lembrada no aparelho. Full HD mantém a configuração
// provada no aparelho; 4K pede somente perfil e nível que comportam
// 2160 × 3840 a 30 fps, com faixa de aceite de densidade de bits por
// pixel equivalente à do Full HD.
export const PRESETS_SAIDA = {
  'full-hd': {
    id: 'full-hd', nome: 'Full HD', largura: 1080, altura: 1920,
    escala: 1, quadrosPorSegundo: QUADROS_POR_SEGUNDO,
    taxaVideoMinimaMbps: 10, taxaVideoMaximaMbps: 12,
    taxaVideoAlvoMbps: 11, taxaSolicitadaPadraoBps: 29000000,
    calibracaoTaxasSolicitadasBps: [16000000, 48000000],
    // Contrato verdadeiro do Full HD: 1080 × 1920 a 30 fps cabe no
    // H.264 High nível 4.1 (8.160 macroblocos por quadro, 244.800
    // por segundo, teto de 62,5 Mbps no perfil High), que é o nível
    // que o codificador do aparelho entrega e o de maior
    // compatibilidade: o arquivo roda em qualquer dispositivo. O
    // pedido nasce no nível do contrato e sobe só como reserva.
    codecsVideo: ['avc1.640029', 'avc1.64002a', 'avc1.640032',
      'avc1.640033', 'avc1.640034'],
    nivelMinimoCodec: 4.1,
    contratoNivelCodec: 'H.264 High nível 4.1 ou acima ' +
      '(contrato Full HD: 1080×1920 a 30 fps cabe no nível 4.1, ' +
      'compatibilidade máxima)',
  },
  '4k': {
    id: '4k', nome: '4K', largura: 2160, altura: 3840,
    escala: 2, quadrosPorSegundo: QUADROS_POR_SEGUNDO,
    taxaVideoMinimaMbps: 35, taxaVideoMaximaMbps: 45,
    taxaVideoAlvoMbps: 40, taxaSolicitadaPadraoBps: 105000000,
    calibracaoTaxasSolicitadasBps: [58000000, 175000000],
    codecsVideo: ['avc1.640034', 'avc1.640033', 'avc1.4d0034'],
    nivelMinimoCodec: 5.1,
    contratoNivelCodec: 'H.264 High ou Main, nível 5.1 ou acima ' +
      '(contrato 4K: 2160×3840 a 30 fps pede o nível 5.1)',
  },
};
export const PRESET_PADRAO = 'full-hd';

// Resolve um preset pelo id, pelo objeto da tabela ou pela ausência
// dele, que vale o padrão. Id desconhecido é recusa nomeada: a
// qualidade escolhida é a que sai, sem troca silenciosa. Os alvos de
// calibragem e de correção e os limiares do controle nascem da faixa
// do preset, proporcionais ao alvo dele: no Full HD são os valores
// provados no aparelho, no 4K os mesmos relativos à faixa dele.
export function presetSaida(preset = null) {
  const id = preset == null ? PRESET_PADRAO
    : typeof preset === 'string' ? preset
    : preset.id || PRESET_PADRAO;
  const base = PRESETS_SAIDA[id];
  if (!base) {
    throw new ErroPacote([defeito('qualidade de saída', id,
      Object.values(PRESETS_SAIDA).map((p) => p.nome).join(' ou '),
      'escolher Full HD ou 4K na tela da pauta')]);
  }
  const alvo = base.taxaVideoAlvoMbps;
  const alvoCalibracao = alvo * 10.8 / 11;
  const alvoCorrecao = alvo * 10.9 / 11;
  return { ...base,
    taxaVideoAlvoBps: Math.round(alvo * 1000000),
    taxaVideoAlvoCalibracaoMbps: alvoCalibracao,
    taxaVideoAlvoCorrecaoMbps: alvoCorrecao,
    limiarSeveroBaixoMbps: alvoCorrecao * 9.65 / 10.9,
    limiarSeveroAltoMbps: alvoCorrecao * 11.85 / 10.9,
    faixaMortaBaixaMbps: alvoCorrecao * 10.12 / 10.9,
    faixaMortaAltaMbps: alvoCorrecao * 11.5 / 10.9,
    limiarReversaoBaixoMbps: alvoCorrecao * 10 / 10.9,
    limiarReversaoAltoMbps: alvoCorrecao * 11.65 / 10.9,
    limiarFechoBaixoMbps: alvoCorrecao * 9.85 / 10.9,
    solicitacaoMinimaMbps: alvo * 12 / 11,
    solicitacaoMaximaMbps: alvo * 80 / 11,
    solicitacaoVinhetaMinimaMbps: alvo * 8 / 11,
    necessariaMinimaMbps: alvo * 4 / 11,
    necessariaMaximaMbps: alvo * 16 / 11,
  };
}

// Bytes estimados do vídeo entregue num preset, pelo alvo dele com o
// áudio: é a estimativa da conferência de espaço no aparelho, que
// nomeia a falta antes de a renderização começar.
export function estimarBytesSaida(duracaoSegundos, preset = null) {
  const escolhido = presetSaida(preset);
  if (!Number.isFinite(duracaoSegundos) || duracaoSegundos <= 0) return 0;
  return Math.ceil(duracaoSegundos *
    (escolhido.taxaVideoAlvoMbps * 1000000 / 8 + 128000 / 8));
}

const SAIDA = {
  video_codec: 'h264', largura: LARGURA, altura: ALTURA,
  quadros_por_segundo: QUADROS_POR_SEGUNDO, taxa_video_mbps_alvo: 12,
  espaco_cor: 'bt709-limitado', audio_codec: 'aac', audio_canais: 2,
  audio_dual_mono: true, audio_amostragem_hz: 48000, audio_taxa_kbps: 128,
};
const TIPOS_CAMADA = ['segmento-video', 'fotografia', 'foto-inferior',
  'degrade', 'camada-grafica', 'marca-dagua', 'vinheta'];
const TIPOS_COM_ARQUIVO = TIPOS_CAMADA.filter((t) => t !== 'degrade');
const TIPOS_AREA_SUPERIOR = ['segmento-video', 'fotografia'];
export const TEXTOS_PACOTE = { materia: 'textos/materia.txt',
  legenda: 'textos/legenda.txt' };
// Os dois cartazes de postagem vivem dentro do pacote, sempre Feed e
// Stories, qualquer que seja o nível da pauta, nos PNG finais
// aprovados, byte a byte. O nível é dado registrado da pauta e não
// recorta o conjunto de peças: vídeo, os dois cartazes, matéria e
// legenda vão sempre dentro do pacote único.
export const CARTAZES_PACOTE = { feed: 'cartazes/cartaz-feed.png',
  stories: 'cartazes/cartaz-stories.png' };
export const DIMENSOES_CARTAZES_PACOTE = { feed: [1080, 1350],
  stories: [1080, 1920] };
const ARQUIVOS_OBRIGATORIOS = ['linha-do-tempo.json', 'LEIA-ME.txt',
  TEXTOS_PACOTE.materia, TEXTOS_PACOTE.legenda,
  'midia/foto-inferior.jpg', 'graficos/titulo-e-selo.png',
  'graficos/marca-dagua.png', 'graficos/miniatura-abertura.jpg',
  'graficos/miniatura-meio.jpg', 'graficos/miniatura-fecho.jpg',
  'audio/audio-master.wav'];
const ROTA_PACOTE = 'baixar o pacote de novo ou pedir um pacote novo ao sistema';
const ROTA_SERVIDOR = 'renderizar no servidor pela rota vigente';

export function defeito(item, medido, vigente, rota = ROTA_PACOTE) {
  return { item, medido, vigente, rota };
}
export class ErroPacote extends Error {
  constructor(defeitos) {
    super(defeitos.map((d) => `${d.item}: medido ${JSON.stringify(d.medido)}, vigente ${JSON.stringify(d.vigente)}`).join('; '));
    this.defeitos = defeitos;
  }
}
// Defeito único: o mesmo fato reprovado aparece uma única vez no
// relatório e no histórico, mesmo quando a conferência geral e o
// item de setor nomeiam o mesmo fato com títulos diferentes. A
// chave canônica junta os títulos equivalentes e também fatos com
// medido e vigente idênticos; fica a nomeação de setor, a mais
// específica, quando as duas existem.
const TITULOS_EQUIVALENTES_DEFEITO = {
  'perfil e nível do codec': 'vídeo — codec, perfil e nível',
  'vídeo h.264': 'vídeo — formato e dimensões',
  'taxa de vídeo': 'vídeo — taxa entregue',
  'taxa de áudio': 'áudio — taxa entregue',
  'áudio aac': 'áudio — formato, canais e amostragem',
  'idioma do áudio': 'áudio — idioma',
  'cor': 'vídeo — cor e pixel',
  'rotação': 'vídeo — rotação e quadro da trilha',
  'estrutura': 'estrutura — caixas de topo',
  'duração': 'duração do filme',
  'taxa declarada no arquivo': 'taxa declarada',
  'áudio em amostras reais': 'áudio — amostras reais medidas',
  'canais idênticos': 'áudio — canais idênticos',
};
export function chaveDefeito(defeitoNomeado) {
  const item = String((defeitoNomeado && defeitoNomeado.item) || '')
    .toLowerCase().trim();
  return TITULOS_EQUIVALENTES_DEFEITO[item] || item;
}
export function deduplicarDefeitos(defeitos) {
  const porChave = new Map();
  for (const d of defeitos || []) {
    if (!d) continue;
    const chave = chaveDefeito(d) + '|' +
      JSON.stringify(d.medido ?? null) + '|' +
      JSON.stringify(d.vigente ?? null);
    const chaveFato = chaveDefeito(d);
    const existente = porChave.get(chaveFato) || porChave.get(chave);
    if (!existente) { porChave.set(chaveFato, d); porChave.set(chave, d); continue; }
    // Nomeação de setor (com prefixo) vence a geral do mesmo fato.
    if (String(d.item).includes(' — ') &&
        !String(existente.item).includes(' — ')) {
      for (const [k, v] of porChave) if (v === existente) porChave.set(k, d);
    }
  }
  return [...new Set(porChave.values())];
}
const inteiro = (v) => Number.isInteger(v);
const numero = (v) => typeof v === 'number' && Number.isFinite(v);
export function caminhoSeguro(caminho) {
  return typeof caminho === 'string' && caminho.length > 0 &&
    !caminho.startsWith('/') && !caminho.startsWith('\\') &&
    !caminho.includes('\\') && !caminho.split('/').includes('..') &&
    !caminho.split('/').includes('');
}
function compararVersao(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}
// O pacote carrega os dois cartazes do formato 1.2 em diante; o
// formato 1.1 já entregue segue abrindo sem eles.
export function formatoComCartazes(manifesto) {
  const versao = manifesto && manifesto.versao_formato;
  return VERSOES_FORMATO_COMPATIVEIS.includes(versao) &&
    compararVersao(versao, '1.2') >= 0;
}
// Do formato 1.3 em diante o material do pacote nasce em resolução
// maior — segmentos, foto inferior, título e selo, marca d'água e
// fotografias no dobro — e o mesmo pacote renderiza nas duas
// qualidades. Pacotes 1.1 e 1.2 seguem abrindo e renderizando nas
// duas, com a ampliação declarada no relatório.
export function formatoComMaterialMaior(manifesto) {
  const versao = manifesto && manifesto.versao_formato;
  return VERSOES_FORMATO_COMPATIVEIS.includes(versao) &&
    compararVersao(versao, '1.3') >= 0;
}
// Defeito nomeado da versão do formato fora da lista fechada, com a
// rota de atualização do aplicativo; null quando a versão é lida.
export function defeitoVersaoFormato(item, versao) {
  if (VERSOES_FORMATO_COMPATIVEIS.includes(versao)) return null;
  return defeito(item, versao,
    `uma das versões compatíveis: ${VERSOES_FORMATO_COMPATIVEIS.join(', ')}`,
    'atualizar o aplicativo com internet e abrir o pacote de novo');
}

// Metadados descritivos da pauta, verdadeiros e específicos de cada
// vídeo: o pacote declara no manifesto o máximo que a produção sabe
// da peça — autor, título, descrições, hashtags, editoria, categoria,
// coleção, URL, identificador, local do fato nomeado, perfis e
// créditos, formato, capas, legenda com tempos e capítulos — e o
// aplicativo grava os declarados dentro do MP4. Pacote sem a
// declaração usa a manchete que já carrega, a descrição nascida da
// abertura da matéria e o autor do portal da peça, com a origem de
// cada campo e cada ausência nomeadas para o relatório. Nenhum dado
// de aparelho, câmera, GPS ou data inventada entra: campo sem fonte
// verdadeira fica ausente.
export function metadadosDescritivosPacote(pacoteOuManifesto, textos = null) {
  const manifesto = pacoteOuManifesto && pacoteOuManifesto.manifesto
    ? pacoteOuManifesto.manifesto : pacoteOuManifesto || {};
  const textosPacote = textos ||
    (pacoteOuManifesto && pacoteOuManifesto.textos) || {};
  const producao = manifesto.producao || {};
  const declarado = (manifesto.metadados && typeof manifesto.metadados === 'object'
      ? manifesto.metadados : null) ||
    (manifesto.descritivos && typeof manifesto.descritivos === 'object'
      ? manifesto.descritivos : null) ||
    (producao.metadados && typeof producao.metadados === 'object'
      ? producao.metadados : {});
  const texto = (valor) => typeof valor === 'string' && valor.trim()
    ? valor.trim() : null;
  const autorDeclarado = texto(declarado.autor);
  const autor = autorDeclarado ||
    (producao.portal === 'municipios-bahia' || !producao.portal
      ? 'Municípios Bahia' : String(producao.portal));
  const tituloDeclarado = texto(declarado.titulo);
  const titulo = tituloDeclarado || texto(producao.manchete) || '';
  let descricao = texto(declarado.descricao) ||
    texto(declarado.descricao_curta) || texto(declarado.resumo);
  const descricaoDeclarada = !!descricao;
  if (!descricao && typeof textosPacote.materia === 'string') {
    const linhas = textosPacote.materia.split(/\n+/)
      .map((linha) => linha.trim()).filter(Boolean)
      .filter((linha) => linha !== titulo);
    descricao = linhas.slice(0, 2).join(' ').replace(/\s+/g, ' ').trim();
    if (descricao.length > 300) {
      const corte = descricao.slice(0, 300);
      const fimFrase = Math.max(corte.lastIndexOf('. '),
        corte.lastIndexOf(' '));
      descricao = corte.slice(0, fimFrase > 120 ? fimFrase + 1 : 300).trim();
    }
  }
  const palavrasChave = Array.isArray(declarado.palavras_chave)
    ? declarado.palavras_chave.filter((p) => texto(p)).map((p) => p.trim())
    : [];
  const legendaDeclarada = declarado.legenda_embbutida &&
    typeof declarado.legenda_embbutida === 'object' &&
    Array.isArray(declarado.legenda_embbutida.frases)
    ? { idioma: texto(declarado.legenda_embbutida.idioma) || 'pt-BR',
        frases: declarado.legenda_embbutida.frases
          .filter((f) => f && numero(f.inicio) && numero(f.fim) &&
            f.fim > f.inicio && texto(f.texto))
          .map((f) => ({ inicio: f.inicio, fim: f.fim,
            texto: f.texto.trim() })) }
    : null;
  const capitulos = Array.isArray(declarado.capitulos)
    ? declarado.capitulos
        .filter((c) => c && numero(c.inicio) && numero(c.fim) &&
          c.fim > c.inicio && texto(c.nome))
        .map((c) => ({ inicio: c.inicio, fim: c.fim,
          nome: c.nome.trim() }))
    : [];
  const capasDeclaradas = Array.isArray(declarado.capas)
    ? declarado.capas.filter((c) => caminhoSeguro(c)) : [];
  const resultado = {
    autor, titulo, descricao: descricao || titulo,
    tituloOrdenacao: texto(declarado.titulo_ordenacao) || titulo,
    autorColecao: texto(declarado.autor_colecao) || autor,
    autorOrdenacao: texto(declarado.autor_ordenacao) || autor,
    colecao: texto(declarado.colecao) || autor,
    editoria: texto(declarado.editoria),
    categoria: texto(declarado.categoria) || 'jornalismo',
    palavrasChave,
    descricaoLonga: texto(declarado.descricao_longa),
    idioma: texto(declarado.idioma) || 'pt-BR',
    genero: texto(declarado.genero) || 'jornalismo',
    copyright: texto(declarado.copyright) || autor,
    url: texto(declarado.url),
    identificador: texto(declarado.identificador),
    localDoFato: texto(declarado.local_do_fato),
    perfisECreditos: texto(declarado.perfis_e_creditos),
    formato: texto(declarado.formato),
    capasDeclaradas,
    legendaEmbutida: legendaDeclarada && legendaDeclarada.frases.length
      ? legendaDeclarada : null,
    capitulos,
    origem: {
      autor: autorDeclarado ? 'declarado-no-pacote' : 'portal-da-peca',
      titulo: tituloDeclarado ? 'declarado-no-pacote' : 'manchete-do-pacote',
      descricao: descricaoDeclarada ? 'declarada-no-pacote'
        : 'abertura-da-materia-do-pacote',
    },
  };
  // Ausências nomeadas: campo sem fonte verdadeira no pacote não é
  // inventado na gravação e o relatório declara cada um.
  resultado.ausentes = [
    ['editoria', resultado.editoria],
    ['palavras-chave', palavrasChave.length ? palavrasChave : null],
    ['descrição longa', resultado.descricaoLonga],
    ['URL do portal', resultado.url],
    ['identificador', resultado.identificador],
    ['local do fato', resultado.localDoFato],
    ['perfis e créditos', resultado.perfisECreditos],
    ['formato da peça', resultado.formato],
    ['capas', capasDeclaradas.length ? capasDeclaradas : null],
    ['legenda embutida', resultado.legendaEmbutida],
    ['capítulos', capitulos.length ? capitulos : null],
  ].filter(([, valor]) => !valor).map(([nome]) => nome);
  return resultado;
}

// Origem do material de cada renderização, declarada no relatório:
// pacote em resolução maior alimenta as duas qualidades; pacote em
// 1080 renderizado em 4K amplia a composição, e o relatório diz.
export function origemMaterialPacote(manifesto, preset = null) {
  const escolhido = presetSaida(preset);
  if (formatoComMaterialMaior(manifesto)) {
    return 'material do pacote em resolução maior';
  }
  return escolhido.id === '4k'
    ? 'material do pacote em 1080, ampliação na renderização'
    : 'material do pacote em 1080';
}
// Dimensões lidas do cabeçalho do PNG (assinatura e IHDR), sem
// decodificar a imagem: é a conferência de presença e tamanho
// oficial de cada cartaz na abertura do pacote.
export function dimensoesPng(bytes) {
  if (!bytes || bytes.length < 33) return null;
  const assinatura = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!assinatura.every((b, i) => bytes[i] === b)) return null;
  if (new TextDecoder('latin1').decode(bytes.subarray(12, 16)) !== 'IHDR') {
    return null;
  }
  const vista = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { largura: vista.getUint32(16), altura: vista.getUint32(20) };
}

// Armazenamento de trabalho robusto. O Safari pode devolver
// UnknownError transitório ao abrir ou escrever no armazenamento
// privado (OPFS), sobretudo reaproveitando arquivo de uma escrita
// anterior interrompida. Cada abertura e escrita tenta de novo com
// espera crescente; persistindo a falha, o trabalho segue numa rota
// alternativa em memória com a mesma interface de pastas e arquivos,
// nomeada no relatório. Pacote e vídeo usam a mesma raiz na sessão.
const esperarMs = (ms) => new Promise((r) => setTimeout(r, ms));
const ERROS_TRANSITORIOS_ARMAZENAMENTO = new Set(['UnknownError',
  'AbortError', 'InvalidStateError', 'NoModificationAllowedError',
  'NotReadableError']);
export function erroTransitorioArmazenamento(erro) {
  return !!erro && (ERROS_TRANSITORIOS_ARMAZENAMENTO.has(erro.name) ||
    /unknown transient|out of memory/i.test(String(erro.message || erro)));
}
export async function comNovasTentativas(operacao, tentativas = 4) {
  let ultimo = null;
  for (let i = 0; i < tentativas; i++) {
    try { return await operacao(i); } catch (erro) {
      ultimo = erro;
      if (!erroTransitorioArmazenamento(erro) || i === tentativas - 1) throw erro;
      await esperarMs([150, 450, 1200][i] || 1200);
    }
  }
  throw ultimo;
}
// Relógio ativo: o tempo com o aplicativo em segundo plano não
// conta para as vigias de parada. No iPhone, sair do aplicativo
// suspende o JavaScript; ao voltar, o relógio de parede saltou, mas
// nenhum trabalho estava parado por defeito — estava suspenso pelo
// sistema. As vigias medem só o tempo em primeiro plano, então a
// renderização continua de onde parou ao voltar, em vez de morrer
// nomeando uma parada que foi a suspensão do aparelho.
let ocultoDesde = null;
let tempoOcultoAcumulado = 0;
export function registrarMudancaVisibilidade(oculto, agora = Date.now()) {
  if (oculto && ocultoDesde === null) ocultoDesde = agora;
  if (!oculto && ocultoDesde !== null) {
    tempoOcultoAcumulado += Math.max(0, agora - ocultoDesde);
    ocultoDesde = null;
  }
}
export function agoraAtivo(agora = Date.now()) {
  return agora - tempoOcultoAcumulado -
    (ocultoDesde !== null ? Math.max(0, agora - ocultoDesde) : 0);
}
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('visibilitychange', () => {
    registrarMudancaVisibilidade(document.visibilityState === 'hidden');
  });
}
function erroNomeado(nome, mensagem) {
  const erro = new Error(mensagem); erro.name = nome; return erro;
}
async function bytesDeDados(dados) {
  if (dados instanceof Uint8Array) return new Uint8Array(dados);
  if (ArrayBuffer.isView(dados)) {
    return new Uint8Array(dados.buffer, dados.byteOffset, dados.byteLength).slice();
  }
  if (dados instanceof ArrayBuffer) return new Uint8Array(dados.slice(0));
  if (typeof Blob !== 'undefined' && dados instanceof Blob) {
    return new Uint8Array(await dados.arrayBuffer());
  }
  return new TextEncoder().encode(String(dados));
}
export class ArquivoMemoria {
  constructor(nome) {
    this.kind = 'file'; this.name = nome; this.partes = []; this.tamanho = 0;
  }
  async createWritable(opcoes = {}) {
    const arquivo = this;
    let partes = opcoes.keepExistingData ? arquivo.partes.slice() : [];
    let tamanho = opcoes.keepExistingData ? arquivo.tamanho : 0;
    let posicao = 0; let encerrada = false;
    return {
      async write(dados) {
        if (encerrada) throw erroNomeado('InvalidStateError', 'escrita encerrada');
        let pos = posicao; let conteudo = dados;
        if (dados && typeof dados === 'object' && dados.type) {
          if (dados.type === 'seek') { posicao = dados.position; return; }
          if (dados.type === 'truncate') {
            tamanho = dados.size;
            partes = partes.filter((p) => p.pos < tamanho);
            return;
          }
          if (dados.type === 'write') {
            if (dados.position != null) pos = dados.position;
            conteudo = dados.data;
          }
        }
        const bytes = await bytesDeDados(conteudo);
        partes.push({ pos, bytes });
        tamanho = Math.max(tamanho, pos + bytes.length);
        posicao = pos + bytes.length;
      },
      async seek(pos) { posicao = pos; },
      async truncate(novoTamanho) {
        tamanho = novoTamanho;
        partes = partes.filter((p) => p.pos < tamanho);
      },
      async close() {
        if (encerrada) return;
        encerrada = true;
        arquivo.partes = partes; arquivo.tamanho = tamanho;
      },
      async abort() { encerrada = true; partes = []; },
    };
  }
  async getFile() {
    const junto = new Uint8Array(this.tamanho);
    for (const parte of this.partes) {
      const fim = Math.min(parte.pos + parte.bytes.length, this.tamanho);
      if (fim > parte.pos) junto.set(parte.bytes.subarray(0, fim - parte.pos), parte.pos);
    }
    if (typeof File !== 'undefined') return new File([junto], this.name);
    const blob = new Blob([junto]); blob.name = this.name; return blob;
  }
}
export class DiretorioMemoria {
  constructor(nome) {
    this.kind = 'directory'; this.name = nome; this.entradas = new Map();
  }
  async getDirectoryHandle(nome, opcoes = {}) {
    let entrada = this.entradas.get(nome);
    if (!entrada) {
      if (!opcoes.create) throw erroNomeado('NotFoundError', `pasta ausente: ${nome}`);
      entrada = new DiretorioMemoria(nome); this.entradas.set(nome, entrada);
    }
    if (entrada.kind !== 'directory') {
      throw erroNomeado('TypeMismatchError', `${nome} é arquivo`);
    }
    return entrada;
  }
  async getFileHandle(nome, opcoes = {}) {
    let entrada = this.entradas.get(nome);
    if (!entrada) {
      if (!opcoes.create) throw erroNomeado('NotFoundError', `arquivo ausente: ${nome}`);
      entrada = new ArquivoMemoria(nome); this.entradas.set(nome, entrada);
    }
    if (entrada.kind !== 'file') {
      throw erroNomeado('TypeMismatchError', `${nome} é pasta`);
    }
    return entrada;
  }
  async removeEntry(nome, opcoes = {}) {
    const entrada = this.entradas.get(nome);
    if (!entrada) throw erroNomeado('NotFoundError', `ausente: ${nome}`);
    if (entrada.kind === 'directory' && entrada.entradas.size && !opcoes.recursive) {
      throw erroNomeado('InvalidModificationError', `pasta não vazia: ${nome}`);
    }
    this.entradas.delete(nome);
  }
}
let raizArmazenamento = null;
let modoArmazenamentoAtual = null;
let erroArmazenamentoPrivado = null;
export function infoArmazenamento() {
  return { modo: modoArmazenamentoAtual,
    erroArmazenamentoPrivado: erroArmazenamentoPrivado
      ? String(erroArmazenamentoPrivado) : null };
}
async function escreverArquivoProva(raiz, nome, bytesTotal) {
  try { await raiz.removeEntry(nome); } catch (_) { /* nome novo */ }
  const handle = await raiz.getFileHandle(nome, { create: true });
  const escrita = await handle.createWritable();
  try {
    const bloco = new Uint8Array(256 * 1024).fill(7);
    for (let gravados = 0; gravados < bytesTotal; gravados += bloco.length) {
      await escrita.write(bloco.subarray(0, Math.min(bloco.length, bytesTotal - gravados)));
    }
    await escrita.close();
  } catch (erro) {
    try { await escrita.abort(); } catch (_) { /* já encerrada */ }
    throw erro;
  }
  const arquivo = await handle.getFile();
  if (arquivo.size !== bytesTotal) {
    throw new Error(`prova de escrita leu ${arquivo.size} de ${bytesTotal} bytes`);
  }
  return arquivo.size;
}
async function provarRaiz(raiz, bytesTotal = 1024 * 1024) {
  const nome = `sondagem-renderizador-${Date.now()}-` +
    `${Math.floor(Math.random() * 1e9)}.bin`;
  try {
    return await comNovasTentativas(() => escreverArquivoProva(raiz, nome, bytesTotal));
  } finally {
    try { await raiz.removeEntry(nome); } catch (_) { /* prova já removida */ }
  }
}
export async function obterRaizArmazenamento() {
  if (raizArmazenamento) return raizArmazenamento;
  if (typeof navigator !== 'undefined' && navigator.storage &&
      navigator.storage.getDirectory) {
    try {
      try {
        if (navigator.storage.persist) await navigator.storage.persist();
      } catch (_) { /* persistência é reforço, não requisito */ }
      const raiz = await comNovasTentativas(() => navigator.storage.getDirectory());
      await provarRaiz(raiz);
      raizArmazenamento = raiz;
      modoArmazenamentoAtual = 'armazenamento-privado';
      return raiz;
    } catch (erro) {
      erroArmazenamentoPrivado = erro;
    }
  } else {
    erroArmazenamentoPrivado = new Error('armazenamento privado indisponível');
  }
  raizArmazenamento = new DiretorioMemoria('');
  modoArmazenamentoAtual = 'memoria';
  return raizArmazenamento;
}
// SHA-256 incremental: o hash de cada arquivo é medido enquanto ele
// atravessa a leitura em fluxo, sem guardar o arquivo inteiro na memória.
const K_SHA256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
export class Sha256 {
  reiniciar() {
    const novo = new Sha256();
    this.estado = novo.estado; this.resto = novo.resto;
    this.total = 0; this.w = novo.w;
  }
  constructor() {
    this.estado = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    this.resto = new Uint8Array(0);
    this.total = 0;
    this.w = new Uint32Array(64);
  }
  _bloco(bloco, desloc) {
    const w = this.w;
    for (let i = 0; i < 16; i++) {
      const j = desloc + i * 4;
      w[i] = (bloco[j] << 24) | (bloco[j + 1] << 16) | (bloco[j + 2] << 8) | bloco[j + 3];
    }
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15]; const y = w[i - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = this.estado;
    for (let i = 0; i < 64; i++) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^
        ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + s1 + ch + K_SHA256[i] + w[i]) | 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^
        ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    const estado = this.estado;
    estado[0] = (estado[0] + a) | 0; estado[1] = (estado[1] + b) | 0;
    estado[2] = (estado[2] + c) | 0; estado[3] = (estado[3] + d) | 0;
    estado[4] = (estado[4] + e) | 0; estado[5] = (estado[5] + f) | 0;
    estado[6] = (estado[6] + g) | 0; estado[7] = (estado[7] + h) | 0;
  }
  atualizar(dados) {
    const bytes = dados instanceof Uint8Array ? dados : new Uint8Array(dados);
    this.total += bytes.length;
    let pos = 0;
    // O resto guardado tem menos de 64 bytes: completa só esse bloco
    // e processa o corpo direto nos bytes recebidos, sem copiar o
    // trecho inteiro a cada atualização durante a extração do pacote.
    if (this.resto.length) {
      const falta = 64 - this.resto.length;
      if (bytes.length < falta) {
        const resto = new Uint8Array(this.resto.length + bytes.length);
        resto.set(this.resto); resto.set(bytes, this.resto.length);
        this.resto = resto;
        return this;
      }
      const bloco = new Uint8Array(64);
      bloco.set(this.resto);
      bloco.set(bytes.subarray(0, falta), this.resto.length);
      this._bloco(bloco, 0);
      pos = falta;
      this.resto = new Uint8Array(0);
    }
    const cheios = bytes.length - ((bytes.length - pos) % 64);
    for (let i = pos; i < cheios; i += 64) this._bloco(bytes, i);
    this.resto = bytes.slice(cheios);
    return this;
  }
  hex() {
    const copia = new Sha256();
    copia.estado.set(this.estado); copia.resto = this.resto; copia.total = this.total;
    const bits = copia.total * 8;
    const resto = copia.resto.length;
    const preenchimento = resto < 56 ? 56 - resto : 120 - resto;
    const fim = new Uint8Array(preenchimento + 8);
    fim[0] = 0x80;
    const vista = new DataView(fim.buffer);
    vista.setUint32(preenchimento, Math.floor(bits / 4294967296));
    vista.setUint32(preenchimento + 4, bits >>> 0);
    copia.atualizar(fim);
    return Array.from(copia.estado, (x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
  }
}
export function sha256Texto(texto) {
  return new Sha256().atualizar(new TextEncoder().encode(texto)).hex();
}

// Etapa 6A, distribuição do SHA-256: a conferência de integridade
// da extração roda em trabalhador dedicado, com blocos coalescidos
// de 512 KB transferidos e janela de quatro blocos em voo por
// arquivo. Os blocos originais alimentam a escrita como sempre e
// nunca são transferidos; só a cópia coalescida muda de dono. Falha
// do trabalhador desativa a rota na sessão e a extração do arquivo
// recomeça com o SHA no fio principal, declarada no relatório —
// nunca extração sem conferência.
export const IDENTIFICACAO_ETAPA6A_SHA_TRABALHADOR =
  'otimizacao-desempenho-etapa6a-sha-trabalhador';
const SHA_TRABALHADOR_BLOCO_BYTES = 512 * 1024;
const SHA_TRABALHADOR_JANELA = 4;
let trabalhadorSha = null;
let trabalhadorShaDesativado = null;
let proximoIdResumoSha = 1;
export function estadoTrabalhadorSha() {
  return { identificacao: IDENTIFICACAO_ETAPA6A_SHA_TRABALHADOR,
    usado: Boolean(trabalhadorSha) && !trabalhadorShaDesativado,
    reservaMotivo: trabalhadorShaDesativado };
}
function obterTrabalhadorSha() {
  if (trabalhadorShaDesativado) return null;
  if (trabalhadorSha) return trabalhadorSha;
  if (typeof Worker === 'undefined') {
    trabalhadorShaDesativado = 'trabalhador indisponível neste ambiente';
    return null;
  }
  try {
    trabalhadorSha = new Worker(new URL(
      `./trabalhador-sha.js?v=${VERSAO_APLICATIVO}`, import.meta.url));
    return trabalhadorSha;
  } catch (erro) {
    trabalhadorShaDesativado =
      `criação do trabalhador recusada: ${String((erro && erro.message) || erro)}`;
    return null;
  }
}
// Trabalhador do SHA encerrado na liberação de memória para o
// salvamento: a próxima extração cria outro, sem custo para a peça
// concluída, e nenhum trabalhador fica segurando memória na tela
// final.
export function encerrarTrabalhadorSha() {
  if (!trabalhadorSha) return false;
  try { trabalhadorSha.terminate(); } catch (_) { /* já encerrado */ }
  trabalhadorSha = null;
  return true;
}
export class ResumoShaTrabalhador {
  constructor(trabalhador) {
    this.trabalhador = trabalhador;
    this.id = proximoIdResumoSha++;
    this.acumulado = new Uint8Array(SHA_TRABALHADOR_BLOCO_BYTES);
    this.usado = 0;
    this.emVoo = 0;
    this.aguardandoAck = [];
    this.erro = null;
    this.hexPromessa = null;
    this.hexResolver = null;
    this.aoMensagem = (evento) => {
      const dados = evento.data || {};
      if (dados.id !== this.id) return;
      if (dados.tipo === 'ack') {
        this.emVoo--;
        const aguardando = this.aguardandoAck.shift();
        if (aguardando) aguardando();
      } else if (dados.tipo === 'hex') {
        if (this.hexResolver) this.hexResolver(dados.hex);
      } else if (dados.tipo === 'erro') {
        this.falhar(new Error(dados.mensagem || 'erro no trabalhador'));
      }
    };
    this.aoErro = (evento) => this.falhar(new Error(
      String((evento && evento.message) || 'erro no trabalhador')));
    trabalhador.addEventListener('message', this.aoMensagem);
    trabalhador.addEventListener('error', this.aoErro);
    trabalhador.postMessage({ tipo: 'inicio', id: this.id });
  }
  falhar(erro) {
    if (this.erro) return;
    this.erro = erro;
    trabalhadorShaDesativado =
      `trabalhador do SHA falhou: ${String((erro && erro.message) || erro)}`;
    for (const aguardando of this.aguardandoAck.splice(0)) aguardando();
    if (this.hexResolver) this.hexResolver(null);
  }
  async enviarAcumulado() {
    if (!this.usado) return;
    while (this.emVoo >= SHA_TRABALHADOR_JANELA && !this.erro) {
      await new Promise((resolve) => this.aguardandoAck.push(resolve));
    }
    if (this.erro) throw this.erro;
    const bloco = this.acumulado.slice(0, this.usado).buffer;
    this.usado = 0;
    this.emVoo++;
    this.trabalhador.postMessage(
      { tipo: 'bloco', id: this.id, dados: bloco }, [bloco]);
  }
  async atualizar(dados) {
    if (this.erro) throw this.erro;
    const bytes = dados instanceof Uint8Array ? dados : new Uint8Array(dados);
    let pos = 0;
    while (pos < bytes.length) {
      const cabe = Math.min(SHA_TRABALHADOR_BLOCO_BYTES - this.usado,
        bytes.length - pos);
      this.acumulado.set(bytes.subarray(pos, pos + cabe), this.usado);
      this.usado += cabe;
      pos += cabe;
      if (this.usado === SHA_TRABALHADOR_BLOCO_BYTES) {
        await this.enviarAcumulado();
      }
    }
  }
  async hex() {
    if (this.erro) throw this.erro;
    await this.enviarAcumulado();
    while (this.emVoo > 0 && !this.erro) {
      await new Promise((resolve) => this.aguardandoAck.push(resolve));
    }
    if (this.erro) throw this.erro;
    const promessa = new Promise((resolve) => {
      this.hexResolver = resolve;
    });
    this.trabalhador.postMessage({ tipo: 'fim', id: this.id });
    const hex = await promessa;
    this.encerrar();
    if (!hex || this.erro) throw this.erro ||
      new Error('trabalhador do SHA não devolveu o hex');
    return hex;
  }
  encerrar() {
    this.trabalhador.removeEventListener('message', this.aoMensagem);
    this.trabalhador.removeEventListener('error', this.aoErro);
  }
}

export function hashPacote(arquivos) {
  const linhas = [...arquivos].sort((a, b) => (a.caminho < b.caminho ? -1 : a.caminho > b.caminho ? 1 : 0))
    .map((a) => `${a.caminho}:${a.sha256}`);
  return sha256Texto(linhas.join('\n'));
}

// Validação do manifesto e da linha do tempo, na mesma forma do esquema
// conferível do sistema: cada reprovação nomeia item, valor medido,
// valor vigente e rota.
export function validarManifesto(manifesto) {
  const defeitos = [];
  if (!manifesto || typeof manifesto !== 'object' || Array.isArray(manifesto)) {
    return [defeito('manifesto', typeof manifesto, 'objeto JSON')];
  }
  if (manifesto.formato !== FORMATO_PACOTE) {
    defeitos.push(defeito('formato do manifesto', manifesto.formato, FORMATO_PACOTE));
  }
  const defeitoVersao = defeitoVersaoFormato(
    'versão do formato do pacote', manifesto.versao_formato);
  if (defeitoVersao) defeitos.push(defeitoVersao);
  // Do formato 1.2 em diante o pacote carrega os dois cartazes e o
  // nível registrado da pauta. Pacote do formato 1.1 já entregue abre
  // como sempre, sem campo de cartazes e sem a seção deles na tela.
  const comCartazes = formatoComCartazes(manifesto);
  if (!/^\d+\.\d+\.\d+$/.test(String(manifesto.versao_minima_aplicativo || ''))) {
    defeitos.push(defeito('versão mínima do aplicativo', manifesto.versao_minima_aplicativo, 'padrão X.Y.Z'));
  } else if (compararVersao(VERSAO_APLICATIVO, manifesto.versao_minima_aplicativo) < 0) {
    defeitos.push(defeito('versão do aplicativo', VERSAO_APLICATIVO,
      `pelo menos ${manifesto.versao_minima_aplicativo}`, 'atualizar o aplicativo com internet e abrir o pacote de novo'));
  }
  for (const campo of ['pacote_id', 'gerado_em']) {
    if (!manifesto[campo]) defeitos.push(defeito(`campo ${campo} do manifesto`, manifesto[campo], 'preenchido'));
  }
  const producao = manifesto.producao || {};
  for (const campo of ['slug', 'portal', 'manchete', 'hash_montagem']) {
    if (!producao[campo]) defeitos.push(defeito(`produção.${campo}`, producao[campo], 'preenchido'));
  }
  if (!['tela-dividida', 'roteiro-misto'].includes(producao.formato_visual)) {
    defeitos.push(defeito('produção.formato_visual', producao.formato_visual, 'tela-dividida ou roteiro-misto'));
  }
  if (!['vinheta', 'falado'].includes(producao.encerramento)) {
    defeitos.push(defeito('produção.encerramento', producao.encerramento, 'vinheta ou falado'));
  }
  const textos = manifesto.textos || {};
  for (const [campo, vigente] of Object.entries(TEXTOS_PACOTE)) {
    if (textos[campo] !== vigente) {
      defeitos.push(defeito(`textos.${campo}`, textos[campo], vigente));
    }
  }
  if (comCartazes) {
    // O nível entra como dado registrado da pauta: presente e legível,
    // sem recortar o conjunto de peças do pacote.
    const nivel = producao.nivel;
    if (!(typeof nivel === 'string' && nivel.trim()) && !numero(nivel)) {
      defeitos.push(defeito('produção.nivel', nivel, 'preenchido'));
    }
    const cartazes = (manifesto.cartazes &&
      typeof manifesto.cartazes === 'object' &&
      !Array.isArray(manifesto.cartazes)) ? manifesto.cartazes : {};
    for (const [campo, vigente] of Object.entries(CARTAZES_PACOTE)) {
      if (cartazes[campo] !== vigente) {
        defeitos.push(defeito(`cartazes.${campo}`, cartazes[campo], vigente));
      }
    }
    for (const campo of Object.keys(cartazes)) {
      if (!Object.hasOwn(CARTAZES_PACOTE, campo)) {
        defeitos.push(defeito(`cartazes.${campo}`, cartazes[campo],
          'somente feed e stories'));
      }
    }
  }
  const saida = manifesto.saida || {};
  if (formatoComMaterialMaior(manifesto)) {
    // No formato 1.3 a saída declara os presets que o pacote suporta
    // e o comum às duas qualidades; resolução e faixa de cada preset
    // vivem na tabela do aplicativo, lida na renderização.
    const comum = { video_codec: 'h264',
      quadros_por_segundo: QUADROS_POR_SEGUNDO,
      espaco_cor: 'bt709-limitado', audio_codec: 'aac', audio_canais: 2,
      audio_dual_mono: true, audio_amostragem_hz: 48000,
      audio_taxa_kbps: 128 };
    for (const [campo, vigente] of Object.entries(comum)) {
      if (saida[campo] !== vigente) {
        defeitos.push(defeito(`saída.${campo}`, saida[campo], vigente));
      }
    }
    const presetsDeclarados = saida.presets || manifesto.presets;
    if (presetsDeclarados != null &&
        (!Array.isArray(presetsDeclarados) || !presetsDeclarados.length ||
          presetsDeclarados.some((id) => !PRESETS_SAIDA[id]))) {
      defeitos.push(defeito('presets declarados do pacote',
        presetsDeclarados, Object.keys(PRESETS_SAIDA).join(' e ')));
    }
  } else {
    for (const [campo, vigente] of Object.entries(SAIDA)) {
      if (saida[campo] !== vigente) defeitos.push(defeito(`saída.${campo}`, saida[campo], vigente));
    }
  }
  const metadadosDeclarados = manifesto.metadados || manifesto.descritivos;
  if (metadadosDeclarados != null) {
    if (typeof metadadosDeclarados !== 'object' ||
        Array.isArray(metadadosDeclarados)) {
      defeitos.push(defeito('metadados do manifesto',
        typeof metadadosDeclarados, 'objeto com autor, título e descrição'));
    } else {
      for (const campo of ['autor', 'titulo', 'descricao',
        'titulo_ordenacao', 'autor_colecao', 'autor_ordenacao',
        'colecao', 'editoria', 'categoria', 'descricao_longa',
        'idioma', 'genero', 'copyright', 'url', 'identificador',
        'local_do_fato', 'perfis_e_creditos', 'formato']) {
        const valor = metadadosDeclarados[campo];
        if (valor != null && !(typeof valor === 'string' && valor.trim())) {
          defeitos.push(defeito(`metadados.${campo}`, valor,
            'texto preenchido'));
        }
      }
      const palavras = metadadosDeclarados.palavras_chave;
      if (palavras != null &&
          (!Array.isArray(palavras) || palavras.length !== 5 ||
            palavras.some((p) => typeof p !== 'string' ||
              !/^#[a-z0-9]+$/.test(p)) ||
            new Set(palavras).size !== palavras.length)) {
        defeitos.push(defeito('metadados.palavras_chave', palavras,
          'cinco hashtags minúsculas sem acento, sem repetição'));
      }
      const duracaoSegundos = numero(manifesto.duracao_segundos)
        ? manifesto.duracao_segundos
        : (inteiro(manifesto.duracao_quadros)
          ? manifesto.duracao_quadros / QUADROS_POR_SEGUNDO : null);
      const legenda = metadadosDeclarados.legenda_embbutida;
      if (legenda != null) {
        const frases = legenda && Array.isArray(legenda.frases)
          ? legenda.frases : null;
        let anterior = 0;
        const valida = frases && frases.length && frases.every((f) => {
          const ok = f && numero(f.inicio) && numero(f.fim) &&
            f.inicio >= anterior && f.fim > f.inicio &&
            (duracaoSegundos == null || f.fim <= duracaoSegundos + 0.001) &&
            typeof f.texto === 'string' && f.texto.trim();
          if (ok) anterior = f.fim;
          return ok;
        });
        if (!valida) {
          defeitos.push(defeito('metadados.legenda_embbutida', legenda,
            'frases com início, fim e texto, ordenadas dentro da duração'));
        }
      }
      const capitulos = metadadosDeclarados.capitulos;
      if (capitulos != null) {
        let cursor = 0;
        const validos = Array.isArray(capitulos) && capitulos.length &&
          capitulos.every((c) => {
            const ok = c && numero(c.inicio) && numero(c.fim) &&
              Math.abs(c.inicio - cursor) <= 0.001 && c.fim > c.inicio &&
              (duracaoSegundos == null ||
                c.fim <= duracaoSegundos + 0.001) &&
              typeof c.nome === 'string' && c.nome.trim();
            if (ok) cursor = c.fim;
            return ok;
          });
        if (!validos) {
          defeitos.push(defeito('metadados.capitulos', capitulos,
            'momentos contíguos desde zero, dentro da duração'));
        }
      }
      const capas = metadadosDeclarados.capas;
      if (capas != null &&
          (!Array.isArray(capas) ||
            capas.some((c) => !Object.values(CARTAZES_PACOTE).includes(c)) ||
            new Set(capas).size !== capas.length)) {
        defeitos.push(defeito('metadados.capas', capas,
          'caminhos dos cartazes declarados, sem repetição'));
      }
    }
  }
  const duracao = manifesto.duracao_quadros;
  if (!inteiro(duracao) || duracao <= 0) {
    defeitos.push(defeito('duração em quadros', duracao, 'inteiro maior que zero'));
  } else if (Math.abs((manifesto.duracao_segundos || 0) - duracao / QUADROS_POR_SEGUNDO) > 0.001) {
    defeitos.push(defeito('duração em segundos', manifesto.duracao_segundos, duracao / QUADROS_POR_SEGUNDO));
  }
  const arquivos = manifesto.arquivos;
  if (!Array.isArray(arquivos) || !arquivos.length) {
    defeitos.push(defeito('inventário de arquivos', arquivos, 'lista preenchida'));
    return defeitos;
  }
  const caminhos = [];
  for (const arquivo of arquivos) {
    const caminho = (arquivo && arquivo.caminho) || '';
    caminhos.push(caminho);
    if (!caminhoSeguro(caminho)) defeitos.push(defeito('caminho no inventário', caminho, 'caminho interno seguro'));
    if (!inteiro(arquivo.bytes) || arquivo.bytes < 0) {
      defeitos.push(defeito(`tamanho de ${caminho}`, arquivo.bytes, 'inteiro maior ou igual a zero'));
    }
    if (!/^[0-9a-f]{64}$/.test(String(arquivo.sha256 || ''))) {
      defeitos.push(defeito(`sha256 de ${caminho}`, arquivo.sha256, '64 dígitos hexadecimais'));
    }
  }
  const duplicados = [...new Set(caminhos.filter((c, i) => caminhos.indexOf(c) !== i))].sort();
  if (duplicados.length) defeitos.push(defeito('arquivos duplicados no inventário', duplicados, 'cada caminho uma vez'));
  const obrigatorios = comCartazes
    ? [...ARQUIVOS_OBRIGATORIOS, ...Object.values(CARTAZES_PACOTE)]
    : ARQUIVOS_OBRIGATORIOS;
  for (const obrigatorio of obrigatorios) {
    if (!caminhos.includes(obrigatorio)) {
      defeitos.push(defeito('arquivo obrigatório do pacote', `ausente: ${obrigatorio}`, 'presente'));
    }
  }
  if (producao.encerramento === 'vinheta' && !caminhos.includes('midia/vinheta.mp4')) {
    defeitos.push(defeito('vinheta do encerramento', 'ausente: midia/vinheta.mp4', 'presente'));
  }
  if (!duplicados.length && manifesto.hash_pacote !== hashPacote(arquivos)) {
    defeitos.push(defeito('hash do pacote', manifesto.hash_pacote, hashPacote(arquivos)));
  }
  return defeitos;
}

function validarCamada(camada, duracao, inventario) {
  const defeitos = [];
  const nome = camada.id || '(sem id)';
  const tipo = camada.tipo;
  if (!TIPOS_CAMADA.includes(tipo)) {
    defeitos.push(defeito(`tipo da camada ${nome}`, tipo, TIPOS_CAMADA.join(' ou '), ROTA_SERVIDOR));
  }
  let { inicio_quadro: inicio, fim_quadro: fim } = camada;
  if (!(inteiro(inicio) && inteiro(fim) && 0 <= inicio && inicio < fim && fim <= duracao)) {
    defeitos.push(defeito(`permanência da camada ${nome}`, `${inicio} a ${fim}`, `dentro de 0 a ${duracao}, fim exclusivo`));
    inicio = 0; fim = duracao;
  }
  if (TIPOS_COM_ARQUIVO.includes(tipo)) {
    const arquivo = camada.arquivo || '';
    if (!caminhoSeguro(arquivo)) {
      defeitos.push(defeito(`arquivo da camada ${nome}`, arquivo, 'caminho interno seguro'));
    } else if (inventario.size && !inventario.has(arquivo)) {
      defeitos.push(defeito(`arquivo da camada ${nome}`, arquivo, 'presente no inventário do manifesto'));
    }
  }
  if ((tipo === 'segmento-video' || tipo === 'vinheta') &&
      !(inteiro(camada.fonte_quadro_inicial) && camada.fonte_quadro_inicial >= 0)) {
    defeitos.push(defeito(`janela da fonte da camada ${nome}`, camada.fonte_quadro_inicial,
      'quadro inicial inteiro maior ou igual a zero'));
  }
  const destino = camada.destino || {};
  const { x, y, largura, altura } = destino;
  if (![x, y, largura, altura].every(numero) || x < 0 || y < 0 ||
      largura <= 0 || altura <= 0 || x + largura > LARGURA || y + altura > ALTURA) {
    defeitos.push(defeito(`destino da camada ${nome}`, destino, `retângulo dentro de ${LARGURA} × ${ALTURA}`));
  }
  const movimento = camada.movimento;
  if (movimento != null) {
    const campos = ['escala_inicio', 'escala_fim', 'deslocamento_x_inicio',
      'deslocamento_x_fim', 'deslocamento_y_inicio', 'deslocamento_y_fim'];
    if (!campos.every((c) => numero(movimento[c])) ||
        movimento.escala_inicio <= 0 || movimento.escala_fim <= 0 ||
        !['linear', 'sine-in-out'].includes(movimento.curva)) {
      defeitos.push(defeito(`movimento da camada ${nome}`, movimento,
        'escala maior que zero, deslocamentos numéricos, curva linear ou sine-in-out'));
    }
  }
  if (camada.opacidade != null) {
    if (!Array.isArray(camada.opacidade) || !camada.opacidade.length) {
      defeitos.push(defeito(`opacidade da camada ${nome}`, camada.opacidade, 'trechos cobrindo a permanência'));
    } else {
      let cursor = inicio;
      for (const trecho of camada.opacidade) {
        const valores = [trecho.valor_inicio, trecho.valor_fim];
        if (!(inteiro(trecho.inicio_quadro) && inteiro(trecho.fim_quadro) &&
            trecho.inicio_quadro === cursor && trecho.inicio_quadro < trecho.fim_quadro &&
            trecho.fim_quadro <= fim && valores.every((v) => numero(v) && 0 <= v && v <= 1))) {
          defeitos.push(defeito(`opacidade da camada ${nome}`, trecho,
            `trechos contínuos de ${inicio} a ${fim}, valores entre 0 e 1`));
          break;
        }
        cursor = trecho.fim_quadro;
      }
      if (cursor !== fim && !defeitos.some((d) => d.item === `opacidade da camada ${nome}`)) {
        defeitos.push(defeito(`opacidade da camada ${nome}`, `trechos até o quadro ${cursor}`,
          `trechos contínuos de ${inicio} a ${fim}`));
      }
    }
  }
  if (tipo === 'degrade') {
    const cores = camada.cores || [];
    if (!['vertical', 'horizontal'].includes(camada.direcao)) {
      defeitos.push(defeito(`direção do degradê ${nome}`, camada.direcao, 'vertical ou horizontal'));
    }
    if (cores.length < 2 || cores.some((c) => !numero(c.posicao) || c.posicao < 0 || c.posicao > 1 ||
        !/^#[0-9a-fA-F]{6}$/.test(String(c.cor || '')) ||
        (c.alfa != null && (!numero(c.alfa) || c.alfa < 0 || c.alfa > 1)))) {
      defeitos.push(defeito(`cores do degradê ${nome}`, cores,
        'duas ou mais paradas com posição e alfa entre 0 e 1 e cor hexadecimal'));
    }
  }
  return defeitos;
}

export function validarLinhaDoTempo(linha, manifesto = null) {
  const defeitos = [];
  if (!linha || typeof linha !== 'object' || Array.isArray(linha)) {
    return [defeito('linha do tempo', typeof linha, 'objeto JSON')];
  }
  const defeitoVersaoLinha = defeitoVersaoFormato(
    'versão do formato da linha do tempo', linha.versao_formato);
  if (defeitoVersaoLinha) defeitos.push(defeitoVersaoLinha);
  for (const [campo, vigente] of [['quadros_por_segundo', QUADROS_POR_SEGUNDO],
      ['largura', LARGURA], ['altura', ALTURA], ['instante_quadro', 'inicio']]) {
    if (linha[campo] !== vigente) defeitos.push(defeito(`linha do tempo.${campo}`, linha[campo], vigente));
  }
  if (linha.fundo != null && !/^#[0-9a-fA-F]{6}$/.test(String(linha.fundo))) {
    defeitos.push(defeito('fundo da linha do tempo', linha.fundo, 'cor hexadecimal'));
  }
  const duracao = linha.duracao_quadros;
  if (!inteiro(duracao) || duracao <= 0) {
    defeitos.push(defeito('duração da linha do tempo', duracao, 'inteiro maior que zero'));
    return defeitos;
  }
  if (manifesto && manifesto.duracao_quadros !== duracao) {
    defeitos.push(defeito('duração entre manifesto e linha do tempo', duracao, manifesto.duracao_quadros));
  }
  let fimNarracao = linha.fim_narracao_quadro;
  if (!inteiro(fimNarracao) || fimNarracao <= 0 || fimNarracao > duracao) {
    defeitos.push(defeito('fim do segmento narrativo', fimNarracao, `entre 1 e ${duracao}`));
    fimNarracao = duracao;
  }
  const audio = linha.audio || {};
  if (audio.arquivo !== 'audio/audio-master.wav') {
    defeitos.push(defeito('arquivo de áudio', audio.arquivo, 'audio/audio-master.wav'));
  }
  const amostras = duracao * (SAIDA.audio_amostragem_hz / QUADROS_POR_SEGUNDO);
  if (audio.amostras !== amostras) {
    defeitos.push(defeito('amostras do áudio master', audio.amostras, amostras));
  }
  if (audio.amostragem_hz !== SAIDA.audio_amostragem_hz || audio.canais !== SAIDA.audio_canais) {
    defeitos.push(defeito('formato do áudio master',
      `${audio.canais} canais a ${audio.amostragem_hz} Hz`,
      `${SAIDA.audio_canais} canais a ${SAIDA.audio_amostragem_hz} Hz`));
  }
  const camadas = linha.camadas;
  if (!Array.isArray(camadas) || !camadas.length) {
    defeitos.push(defeito('camadas da linha do tempo', camadas, 'lista preenchida'));
    return defeitos;
  }
  const ids = camadas.map((c) => c.id);
  if (new Set(ids).size !== ids.length || ids.some((i) => !i)) {
    defeitos.push(defeito('identificação das camadas', ids, 'id único e preenchido por camada'));
  }
  const ordens = camadas.map((c) => c.ordem);
  if (ordens.some((o, i) => !inteiro(o) || (i > 0 && o <= ordens[i - 1]))) {
    defeitos.push(defeito('ordem de empilhamento das camadas', ordens, 'crescente e sem repetição'));
  }
  const inventario = new Set(((manifesto || {}).arquivos || []).map((a) => a.caminho));
  for (const camada of camadas) defeitos.push(...validarCamada(camada, duracao, inventario));
  const segmentos = camadas.filter((c) => TIPOS_AREA_SUPERIOR.includes(c.tipo))
    .sort((a, b) => a.inicio_quadro - b.inicio_quadro);
  let cursor = 0;
  for (const segmento of segmentos) {
    if (segmento.inicio_quadro !== cursor) {
      defeitos.push(defeito('cobertura da área superior',
        `quadro ${cursor} sem segmento ou sobreposto`,
        `segmentos contínuos de 0 a ${fimNarracao}`));
      cursor = null;
      break;
    }
    cursor = segmento.fim_quadro;
  }
  if (cursor !== null && cursor !== fimNarracao) {
    defeitos.push(defeito('cobertura da área superior', `segmentos até o quadro ${cursor}`,
      `segmentos contínuos de 0 a ${fimNarracao}`));
  }
  return defeitos;
}

// Estado determinístico de uma camada num quadro. O instante do quadro é
// o início do seu intervalo: progresso zero no primeiro quadro da
// permanência e aproximando-se de um no último.
export function progressoCamada(camada, quadro) {
  const duracao = camada.fim_quadro - camada.inicio_quadro;
  return Math.min(1, Math.max(0, (quadro - camada.inicio_quadro) / duracao));
}
export function aplicarCurva(curva, progresso) {
  return curva === 'sine-in-out' ? 0.5 - Math.cos(Math.PI * progresso) / 2 : progresso;
}
export function opacidadeCamada(camada, quadro) {
  if (!camada.opacidade) return 1;
  const trecho = camada.opacidade.find((t) => quadro >= t.inicio_quadro && quadro < t.fim_quadro) ||
    camada.opacidade[camada.opacidade.length - 1];
  if (!trecho) return 1;
  const progresso = (quadro - trecho.inicio_quadro) / (trecho.fim_quadro - trecho.inicio_quadro);
  // Os fades da composição nascem em sine.inOut; os trechos declaram os
  // valores das pontas e o desenho interpola com a mesma curva.
  const eased = aplicarCurva('sine-in-out', Math.min(1, Math.max(0, progresso)));
  return trecho.valor_inicio + (trecho.valor_fim - trecho.valor_inicio) * eased;
}
export function movimentoCamada(camada, quadro) {
  if (!camada.movimento) return { escala: 1, deslocamentoX: 0, deslocamentoY: 0 };
  const m = camada.movimento;
  const p = aplicarCurva(m.curva, progressoCamada(camada, quadro));
  const interpolar = (a, b) => a + (b - a) * p;
  return {
    escala: interpolar(m.escala_inicio, m.escala_fim),
    deslocamentoX: interpolar(m.deslocamento_x_inicio, m.deslocamento_x_fim),
    deslocamentoY: interpolar(m.deslocamento_y_inicio, m.deslocamento_y_fim),
  };
}
export function retanguloCover(origemLargura, origemAltura, destino, movimento = { escala: 1, deslocamentoX: 0, deslocamentoY: 0 }) {
  const base = Math.max(destino.largura / origemLargura, destino.altura / origemAltura);
  const largura = origemLargura * base * movimento.escala;
  const altura = origemAltura * base * movimento.escala;
  const centroX = destino.x + destino.largura / 2 + movimento.deslocamentoX;
  const centroY = destino.y + destino.altura / 2 + movimento.deslocamentoY;
  return { x: centroX - largura / 2, y: centroY - altura / 2, largura, altura };
}

// Leitura do ZIP pelo diretório central, com acesso direto a cada
// arquivo: o pacote nunca é carregado inteiro na memória. ZIP64 é
// recusado com defeito nomeado, declarando o limite vigente do
// pacote e a rota de gerar o pacote no formato vigente.
function defeitoZip64() {
  return new ErroPacote([defeito('estrutura do ZIP', 'ZIP64',
    LIMITE_ZIP_PACOTE.declaracao,
    'gerar o pacote no formato vigente, em ZIP comum, e adicionar de novo')]);
}
export function analisarDiretorioCentral(bytes, tamanhoArquivo) {
  const vista = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i--) {
    if (vista.getUint32(i, true) === 0x06054b50 &&
        i + 22 + vista.getUint16(i + 20, true) === bytes.length) { eocd = i; break; }
  }
  if (eocd < 0) throw new ErroPacote([defeito('estrutura do ZIP', 'fim do diretório central ausente', 'ZIP legível')]);
  const total = vista.getUint16(eocd + 10, true);
  const tamanhoCentral = vista.getUint32(eocd + 12, true);
  const inicioCentral = vista.getUint32(eocd + 16, true);
  if (total === 0xffff || tamanhoCentral === 0xffffffff || inicioCentral === 0xffffffff) {
    throw defeitoZip64();
  }
  const inicioBytes = tamanhoArquivo - bytes.length;
  const central = inicioCentral - inicioBytes;
  if (central < 0 || central + tamanhoCentral > eocd) {
    return { total, tamanhoCentral, inicioCentral, entradas: null };
  }
  return { total, tamanhoCentral, inicioCentral, entradas: analisarEntradasCentrais(bytes.subarray(central, central + tamanhoCentral), total) };
}
export function analisarEntradasCentrais(bytes, totalEsperado = null) {
  const vista = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entradas = [];
  let pos = 0;
  const decodificador = new TextDecoder('utf-8');
  while (pos + 46 <= bytes.length) {
    if (vista.getUint32(pos, true) !== 0x02014b50) break;
    const flags = vista.getUint16(pos + 8, true);
    const metodo = vista.getUint16(pos + 10, true);
    const comprimido = vista.getUint32(pos + 20, true);
    const tamanho = vista.getUint32(pos + 24, true);
    const nomeBytes = vista.getUint16(pos + 28, true);
    const extraBytes = vista.getUint16(pos + 30, true);
    const comentarioBytes = vista.getUint16(pos + 32, true);
    const deslocLocal = vista.getUint32(pos + 42, true);
    if (comprimido === 0xffffffff || tamanho === 0xffffffff ||
        deslocLocal === 0xffffffff) {
      throw defeitoZip64();
    }
    const nome = decodificador.decode(bytes.subarray(pos + 46, pos + 46 + nomeBytes));
    entradas.push({ caminho: nome, flags, metodo, comprimido, tamanho, deslocLocal,
      diretorio: nome.endsWith('/') });
    pos += 46 + nomeBytes + extraBytes + comentarioBytes;
  }
  if (totalEsperado != null && entradas.length !== totalEsperado) {
    throw new ErroPacote([defeito('diretório central do ZIP', `${entradas.length} entradas lidas`,
      `${totalEsperado} entradas declaradas`)]);
  }
  return entradas;
}
async function lerFatia(arquivo, inicio, fim) {
  return new Uint8Array(await arquivo.slice(inicio, fim).arrayBuffer());
}
export async function listarZip(arquivo) {
  if (!arquivo || arquivo.size < 22) {
    throw new ErroPacote([defeito('arquivo do pacote', arquivo ? `${arquivo.size} bytes` : 'ausente', 'ZIP legível')]);
  }
  const cauda = Math.min(arquivo.size, 65557 + 22);
  const bytes = await lerFatia(arquivo, arquivo.size - cauda, arquivo.size);
  const central = analisarDiretorioCentral(bytes, arquivo.size);
  if (central.entradas) return central.entradas;
  const bytesCentral = await lerFatia(arquivo, central.inicioCentral,
    central.inicioCentral + central.tamanhoCentral);
  return analisarEntradasCentrais(bytesCentral, central.total);
}
async function inicioDadosEntrada(arquivo, entrada) {
  const cabecalho = await lerFatia(arquivo, entrada.deslocLocal, entrada.deslocLocal + 30);
  if (cabecalho.length < 30 || new DataView(cabecalho.buffer).getUint32(0, true) !== 0x04034b50) {
    throw new ErroPacote([defeito(`cabeçalho local de ${entrada.caminho}`, 'assinatura ausente', 'entrada ZIP legível')]);
  }
  const vista = new DataView(cabecalho.buffer, cabecalho.byteOffset, cabecalho.byteLength);
  const nomeBytes = vista.getUint16(26, true);
  const extraBytes = vista.getUint16(28, true);
  return entrada.deslocLocal + 30 + nomeBytes + extraBytes;
}
function fluxoDaFatia(arquivo, inicio, fim) {
  let pos = inicio;
  return new ReadableStream({
    async pull(controlador) {
      if (pos >= fim) { controlador.close(); return; }
      const proximo = Math.min(fim, pos + 1024 * 1024);
      controlador.enqueue(await lerFatia(arquivo, pos, proximo));
      pos = proximo;
    },
  });
}
async function fluxoEntrada(arquivo, entrada) {
  if (entrada.flags & 0x1) {
    throw new ErroPacote([defeito(`arquivo ${entrada.caminho}`, 'criptografado', 'arquivo legível do pacote')]);
  }
  const inicio = await inicioDadosEntrada(arquivo, entrada);
  const fluxo = fluxoDaFatia(arquivo, inicio, inicio + entrada.comprimido);
  if (entrada.metodo === 0) return fluxo;
  if (entrada.metodo === 8) {
    if (typeof DecompressionStream === 'undefined') {
      throw new ErroPacote([defeito('descompressão do pacote', 'DecompressionStream indisponível',
        'navegador com DecompressionStream', 'abrir o aplicativo no Safari atualizado ou renderizar no servidor')]);
    }
    return fluxo.pipeThrough(new DecompressionStream('deflate-raw'));
  }
  throw new ErroPacote([defeito(`compressão de ${entrada.caminho}`, `método ${entrada.metodo}`,
    'método 0 ou 8 do ZIP')]);
}
export async function lerEntradaBytes(arquivo, entrada, limite = 8 * 1024 * 1024) {
  if (entrada.tamanho > limite) {
    throw new ErroPacote([defeito(`tamanho de ${entrada.caminho}`, entrada.tamanho, `até ${limite} bytes`)]);
  }
  const leitor = (await fluxoEntrada(arquivo, entrada)).getReader();
  const partes = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.length;
    if (total > limite) throw new ErroPacote([defeito(`tamanho de ${entrada.caminho}`, total, `até ${limite} bytes`)]);
    partes.push(value);
  }
  const junto = new Uint8Array(total);
  let pos = 0;
  for (const parte of partes) { junto.set(parte, pos); pos += parte.length; }
  return junto;
}
async function lerJsonEntrada(arquivo, entrada) {
  const bytes = await lerEntradaBytes(arquivo, entrada);
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch (erro) {
    throw new ErroPacote([defeito(`leitura de ${entrada.caminho}`, String(erro.message || erro), 'JSON legível em UTF-8')]);
  }
}

async function diretorioArmazenamento(caminho, criar = false) {
  let dir = await obterRaizArmazenamento();
  for (const parte of caminho.split('/').filter(Boolean)) {
    const atual = dir;
    dir = await comNovasTentativas(
      () => atual.getDirectoryHandle(parte, { create: criar }));
  }
  return dir;
}
async function limparPastaPacote() {
  const raiz = await obterRaizArmazenamento();
  try {
    await comNovasTentativas(
      () => raiz.removeEntry('pacote-atual', { recursive: true }));
  } catch (e) {
    if (e && e.name !== 'NotFoundError') throw e;
  }
  return comNovasTentativas(
    () => raiz.getDirectoryHandle('pacote-atual', { create: true }));
}
async function handleArquivoArmazenamento(raizPacote, caminho, criar = false) {
  const partes = caminho.split('/');
  let dir = raizPacote;
  for (const parte of partes.slice(0, -1)) {
    const atual = dir;
    dir = await comNovasTentativas(
      () => atual.getDirectoryHandle(parte, { create: criar }));
  }
  return comNovasTentativas(
    () => dir.getFileHandle(partes[partes.length - 1], { create: criar }));
}

// Os dois cartazes declarados, lidos do armazenamento do pacote com
// presença e dimensões oficiais conferidas. O arquivo de cada um fica
// como está no pacote, byte a byte, para ver e salvar sem
// recodificação. Pacote do formato 1.1 não carrega cartazes e devolve
// o conjunto vazio, sem seção na tela.
export async function lerCartazesPacote(pacote) {
  if (!formatoComCartazes(pacote && pacote.manifesto)) return {};
  const inventario = new Map(((pacote.manifesto.arquivos) || [])
    .map((a) => [a.caminho, a]));
  const cartazes = {};
  for (const [campo, caminho] of Object.entries(CARTAZES_PACOTE)) {
    let arquivo = null;
    try { arquivo = await pacote.arquivo(caminho); } catch (_) { arquivo = null; }
    if (!arquivo) {
      throw new ErroPacote([defeito(`cartaz ${campo}`, `ausente: ${caminho}`,
        'presente')]);
    }
    const cabecalho = new Uint8Array(
      await arquivo.slice(0, 33).arrayBuffer());
    const dimensoes = dimensoesPng(cabecalho);
    const [largura, altura] = DIMENSOES_CARTAZES_PACOTE[campo];
    if (!dimensoes || dimensoes.largura !== largura ||
        dimensoes.altura !== altura) {
      throw new ErroPacote([defeito(`dimensões do cartaz ${campo}`,
        dimensoes ? `${dimensoes.largura} × ${dimensoes.altura}` : 'PNG ilegível',
        `${largura} × ${altura}`)]);
    }
    const registro = inventario.get(caminho) || {};
    cartazes[campo] = { caminho, arquivo, largura, altura,
      bytes: arquivo.size, sha256: registro.sha256 || null };
  }
  return cartazes;
}

// Abre, valida e extrai o pacote em fluxo para o OPFS, conferindo
// inventário, tamanhos e SHA-256 de cada arquivo durante a leitura.
export async function abrirPacote(arquivoZip, aoProgresso = () => {}) {
  const relatorio = { arquivo: arquivoZip.name, bytesZip: arquivoZip.size, conferencias: [] };
  const registrar = (id, titulo, detalhe) => {
    relatorio.conferencias.push({ id, titulo, ok: true, detalhe });
    aoProgresso({ etapa: 'conferencia', id, titulo, detalhe });
  };
  const entradas = (await listarZip(arquivoZip)).filter((e) => !e.diretorio);
  const porCaminho = new Map();
  const defeitosEstrutura = [];
  for (const entrada of entradas) {
    if (!caminhoSeguro(entrada.caminho)) {
      defeitosEstrutura.push(defeito('caminho no pacote', entrada.caminho, 'caminho interno seguro'));
    }
    if (porCaminho.has(entrada.caminho)) {
      defeitosEstrutura.push(defeito('arquivo duplicado no pacote', entrada.caminho, 'cada caminho uma vez'));
    }
    porCaminho.set(entrada.caminho, entrada);
  }
  for (const nome of ['manifesto.json', 'linha-do-tempo.json']) {
    if (!porCaminho.has(nome)) defeitosEstrutura.push(defeito('arquivo do pacote', `ausente: ${nome}`, 'presente'));
  }
  if (defeitosEstrutura.length) throw new ErroPacote(defeitosEstrutura);
  registrar('estrutura', 'Estrutura', `${entradas.length} arquivos.`);

  const manifesto = await lerJsonEntrada(arquivoZip, porCaminho.get('manifesto.json'));
  const linha = await lerJsonEntrada(arquivoZip, porCaminho.get('linha-do-tempo.json'));
  const defeitos = [...validarManifesto(manifesto), ...validarLinhaDoTempo(linha, manifesto)];
  const inventario = new Map((manifesto.arquivos || []).map((a) => [a.caminho, a]));
  for (const nome of porCaminho.keys()) {
    if (nome !== 'manifesto.json' && !inventario.has(nome)) {
      defeitos.push(defeito('arquivo fora do inventário', nome, 'somente arquivos inventariados'));
    }
  }
  for (const nome of inventario.keys()) {
    if (!porCaminho.has(nome)) defeitos.push(defeito('arquivo do inventário', `ausente: ${nome}`, 'presente'));
  }
  if (defeitos.length) throw new ErroPacote(defeitos);
  registrar('manifesto', 'Manifesto',
    `${manifesto.producao.portal} · ${manifesto.duracao_quadros} quadros`);

  const bytesDescompactados = [...inventario.values()].reduce((s, a) => s + a.bytes, 0) +
    porCaminho.get('manifesto.json').tamanho;
  // A abertura estima pela qualidade menor, para o pacote abrir e o
  // seletor aparecer; a conferência de espaço de cada renderização
  // estima pelo preset escolhido e nomeia a falta antes de começar.
  const bytesSaidaEstimados = estimarBytesSaida(
    manifesto.duracao_segundos, PRESET_PADRAO);
  relatorio.bytesDescompactados = bytesDescompactados;
  relatorio.bytesSaidaEstimados = bytesSaidaEstimados;
  relatorio.bytesSaidaEstimadosPorPreset = Object.fromEntries(
    Object.keys(PRESETS_SAIDA).map((id) => [id,
      estimarBytesSaida(manifesto.duracao_segundos, id)]));
  relatorio.formatoPacote = manifesto.versao_formato;
  relatorio.versoesFormatoCompativeis = [...VERSOES_FORMATO_COMPATIVEIS];
  relatorio.limiteZipPacote = { ...LIMITE_ZIP_PACOTE };
  registrar('formato', 'Formato',
    `Pacote ${manifesto.versao_formato} · compatíveis ` +
    `${VERSOES_FORMATO_COMPATIVEIS.join(', ')} · ` +
    `${LIMITE_ZIP_PACOTE.declaracao}.`);
  relatorio.origemMaterial = origemMaterialPacote(manifesto, PRESET_PADRAO);
  await obterRaizArmazenamento();
  relatorio.armazenamentoModo = infoArmazenamento();
  if (relatorio.armazenamentoModo.modo === 'armazenamento-privado' &&
      navigator.storage && navigator.storage.estimate) {
    const estimativa = await navigator.storage.estimate();
    relatorio.armazenamento = estimativa;
    if (estimativa.quota) {
      const livre = estimativa.quota - (estimativa.usage || 0);
      const necessario = bytesDescompactados + bytesSaidaEstimados * 2;
      if (livre < necessario) {
        throw new ErroPacote([defeito('espaço no aparelho', `${Math.round(livre / 1048576)} MB livres estimados`,
          `${Math.ceil(necessario / 1048576)} MB para pacote, partes guardadas, vídeo e margem`,
          'liberar espaço no aparelho e adicionar o pacote de novo')]);
      }
      registrar('espaco', 'Espaço',
        `${Math.round(livre / 1048576)} MB livres · ${Math.ceil(necessario / 1048576)} MB necessários`);
    }
  }

  const raizPacote = await limparPastaPacote();
  const inicioExtracao = performance.now();
  let lidos = 0;
  let ultimoProgressoExtracao = 0;
  const avisarExtracao = (caminho, forcar = false) => {
    const agora = performance.now();
    if (!forcar && agora - ultimoProgressoExtracao < 100) return;
    ultimoProgressoExtracao = agora;
    aoProgresso({ etapa: 'extracao', arquivo: caminho,
      bytesLidos: lidos, bytesTotal: bytesDescompactados,
      fracao: bytesDescompactados ? Math.min(1, lidos / bytesDescompactados) : 1 });
  };
  // Três arquivos por vez: a descompressão e a escrita de um arquivo
  // aproveitam a espera dos outros, sem multiplicar a memória — cada
  // fluxo trabalha com trechos de até 1 MB. Tamanhos e SHA-256 de
  // cada arquivo seguem conferidos durante a própria leitura.
  let proximaEntrada = 0;
  let erroExtracao = null;
  const extrairUma = async (entrada) => {
    const registro = inventario.get(entrada.caminho);
    const esperadoBytes = entrada.caminho === 'manifesto.json' ? entrada.tamanho : registro.bytes;
    if (entrada.tamanho !== esperadoBytes) {
      throw new ErroPacote([defeito(`tamanho de ${entrada.caminho}`, entrada.tamanho, esperadoBytes)]);
    }
    const handle = await handleArquivoArmazenamento(raizPacote, entrada.caminho, true);
    let resumo = null;
    let hexResumo = null;
    let bytes = 0;
    let contribuicao = 0;
    const extrair = async () => {
      const trabalhador = obterTrabalhadorSha();
      resumo = trabalhador ? new ResumoShaTrabalhador(trabalhador)
        : new Sha256();
      hexResumo = null;
      lidos -= contribuicao;
      bytes = 0;
      contribuicao = 0;
      const escrita = await comNovasTentativas(() => handle.createWritable());
      try {
        const leitor = (await fluxoEntrada(arquivoZip, entrada)).getReader();
        for (;;) {
          const { done, value } = await leitor.read();
          if (done) break;
          await resumo.atualizar(value);
          bytes += value.length;
          if (bytes > esperadoBytes) {
            throw new ErroPacote([defeito(`tamanho de ${entrada.caminho}`, bytes, esperadoBytes)]);
          }
          await escrita.write(value);
          contribuicao += value.length;
          lidos += value.length;
          avisarExtracao(entrada.caminho);
        }
        await escrita.close();
        hexResumo = resumo instanceof ResumoShaTrabalhador
          ? await resumo.hex() : resumo.hex();
      } catch (erro) {
        if (resumo instanceof ResumoShaTrabalhador) resumo.encerrar();
        try { await escrita.abort(); } catch (_) { /* escrita já encerrada */ }
        throw erro;
      }
    };
    try {
      await comNovasTentativas(extrair, 3);
    } catch (erro) {
      // Rota de reserva nomeada: trabalhador falhou, a rota fica
      // desativada na sessão e o arquivo recomeça com o SHA no fio
      // principal, com a mesma conferência.
      if (!trabalhadorShaDesativado ||
          !(resumo instanceof ResumoShaTrabalhador)) throw erro;
      await comNovasTentativas(extrair, 3);
    }
    if (bytes !== esperadoBytes) {
      throw new ErroPacote([defeito(`tamanho de ${entrada.caminho}`, bytes, esperadoBytes)]);
    }
    if (registro && hexResumo !== registro.sha256) {
      throw new ErroPacote([defeito(`sha256 de ${entrada.caminho}`, hexResumo, registro.sha256)]);
    }
  };
  const trabalhadorExtracao = async () => {
    while (!erroExtracao && proximaEntrada < entradas.length) {
      const entrada = entradas[proximaEntrada++];
      try { await extrairUma(entrada); }
      catch (erro) { erroExtracao = erroExtracao || erro; }
    }
  };
  await Promise.all([trabalhadorExtracao(), trabalhadorExtracao(),
    trabalhadorExtracao()]);
  if (erroExtracao) throw erroExtracao;
  avisarExtracao(entradas.length ? entradas[entradas.length - 1].caminho : '', true);
  relatorio.temposMs = { extracaoEConferencia: Math.round(performance.now() - inicioExtracao) };
  relatorio.sha256Trabalhador = estadoTrabalhadorSha();
  registrar('integridade', 'Integridade',
    `${entradas.length} arquivos · SHA-256 conferido`);

  const pacote = { manifesto, linha, relatorio, raiz: raizPacote, textos: {},
    cartazes: {},
    async arquivo(caminho) {
      const handle = await handleArquivoArmazenamento(raizPacote, caminho, false);
      return handle.getFile();
    } };
  for (const [campo, caminho] of Object.entries(TEXTOS_PACOTE)) {
    const texto = await (await pacote.arquivo(caminho)).text();
    if (!texto.trim()) {
      throw new ErroPacote([defeito(`texto da ${campo}`, 'vazio', 'texto preenchido')]);
    }
    pacote.textos[campo] = texto;
  }
  registrar('textos', 'Matéria e legenda', 'Textos completos.');
  pacote.cartazes = await lerCartazesPacote(pacote);
  if (Object.keys(pacote.cartazes).length) {
    registrar('cartazes', 'Cartazes',
      'Feed 1080 × 1350 · Stories 1080 × 1920.');
  }
  await validarMidiaPacote(pacote, registrar);
  return pacote;
}

// Demux MP4 dos segmentos normalizados: lê a tabela de amostras do
// moov e entrega cada amostra pelo seu deslocamento no arquivo, sem
// carregar o segmento inteiro na memória.
function caixasMp4(bytes, inicio = 0, fim = bytes.length) {
  const vista = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const caixas = [];
  let pos = inicio;
  while (pos + 8 <= fim) {
    let tamanho = vista.getUint32(pos);
    const tipo = new TextDecoder('latin1').decode(bytes.subarray(pos + 4, pos + 8));
    let cabecalho = 8;
    if (tamanho === 1) {
      tamanho = Number(vista.getBigUint64(pos + 8));
      cabecalho = 16;
    } else if (tamanho === 0) tamanho = fim - pos;
    if (tamanho < cabecalho || pos + tamanho > fim) break;
    caixas.push({ tipo, inicio: pos, tamanho, dados: pos + cabecalho, fim: pos + tamanho });
    pos += tamanho;
  }
  return caixas;
}
function acharCaixa(bytes, caixa, tipo) {
  return caixasMp4(bytes, caixa.dados, caixa.fim).find((c) => c.tipo === tipo) || null;
}
function caminhoCaixas(bytes, caixa, tipos) {
  let atual = caixa;
  for (const tipo of tipos) {
    atual = acharCaixa(bytes, atual, tipo);
    if (!atual) return null;
  }
  return atual;
}
export function analisarMoovMp4(bytes) {
  const vista = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const moov = caixasMp4(bytes).find((c) => c.tipo === 'moov') ||
    { tipo: 'moov', inicio: 0, tamanho: bytes.length, dados: 0, fim: bytes.length };
  const trilhas = caixasMp4(bytes, moov.dados, moov.fim).filter((c) => c.tipo === 'trak');
  for (const trak of trilhas) {
    const hdlr = caminhoCaixas(bytes, trak, ['mdia', 'hdlr']);
    if (!hdlr) continue;
    const manipulador = new TextDecoder('latin1').decode(bytes.subarray(hdlr.dados + 8, hdlr.dados + 12));
    if (manipulador !== 'vide') continue;
    const mdhd = caminhoCaixas(bytes, trak, ['mdia', 'mdhd']);
    const versaoMdhd = vista.getUint8(mdhd.dados);
    const timescale = vista.getUint32(mdhd.dados + (versaoMdhd === 1 ? 20 : 12));
    const stbl = caminhoCaixas(bytes, trak, ['mdia', 'minf', 'stbl']);
    if (!stbl) continue;
    const stsd = acharCaixa(bytes, stbl, 'stsd');
    const entradaInicio = stsd.dados + 8;
    const formato = new TextDecoder('latin1').decode(bytes.subarray(entradaInicio + 4, entradaInicio + 8));
    const largura = vista.getUint16(entradaInicio + 32);
    const altura = vista.getUint16(entradaInicio + 34);
    let avcC = null;
    const tamanhoEntrada = vista.getUint32(entradaInicio);
    for (const filha of caixasMp4(bytes, entradaInicio + 86, entradaInicio + tamanhoEntrada)) {
      if (filha.tipo === 'avcC') avcC = bytes.slice(filha.dados, filha.fim);
    }
    const lerTabela = (tipo, campos) => {
      const caixa = acharCaixa(bytes, stbl, tipo);
      if (!caixa) return [];
      const total = vista.getUint32(caixa.dados + 4);
      const linhas = [];
      let pos = caixa.dados + 8;
      for (let i = 0; i < total; i++) {
        const linha = [];
        for (let c = 0; c < campos; c++) { linha.push(vista.getUint32(pos)); pos += 4; }
        linhas.push(linha);
      }
      return linhas;
    };
    const stts = lerTabela('stts', 2);
    const stsc = lerTabela('stsc', 3);
    const stss = lerTabela('stss', 1).map((l) => l[0] - 1);
    const caixaCtts = acharCaixa(bytes, stbl, 'ctts');
    const versaoCtts = caixaCtts ? vista.getUint8(caixaCtts.dados) : 0;
    const ctts = [];
    if (caixaCtts) {
      const total = vista.getUint32(caixaCtts.dados + 4);
      let pos = caixaCtts.dados + 8;
      for (let i = 0; i < total; i++) {
        const quantidade = vista.getUint32(pos);
        const desloc = versaoCtts === 1 ? vista.getInt32(pos + 4) : vista.getUint32(pos + 4);
        ctts.push([quantidade, desloc]);
        pos += 8;
      }
    }
    const caixaStsz = acharCaixa(bytes, stbl, 'stsz');
    const tamanhoFixo = vista.getUint32(caixaStsz.dados + 4);
    const totalAmostras = vista.getUint32(caixaStsz.dados + 8);
    const tamanhos = [];
    for (let i = 0; i < totalAmostras; i++) {
      tamanhos.push(tamanhoFixo || vista.getUint32(caixaStsz.dados + 12 + i * 4));
    }
    const caixaOffsets = acharCaixa(bytes, stbl, 'stco') || acharCaixa(bytes, stbl, 'co64');
    const offsets64 = caixaOffsets.tipo === 'co64';
    const totalChunks = vista.getUint32(caixaOffsets.dados + 4);
    const chunkOffsets = [];
    for (let i = 0; i < totalChunks; i++) {
      chunkOffsets.push(offsets64
        ? Number(vista.getBigUint64(caixaOffsets.dados + 8 + i * 8))
        : vista.getUint32(caixaOffsets.dados + 8 + i * 4));
    }
    const amostrasPorChunk = [];
    for (let chunk = 1; chunk <= totalChunks; chunk++) {
      let amostras = 0;
      for (const [primeiro, porChunk] of stsc) if (primeiro <= chunk) amostras = porChunk;
      amostrasPorChunk.push(amostras);
    }
    const deslocamentos = [];
    let indice = 0;
    for (let chunk = 0; chunk < totalChunks && indice < totalAmostras; chunk++) {
      let pos = chunkOffsets[chunk];
      for (let i = 0; i < amostrasPorChunk[chunk] && indice < totalAmostras; i++, indice++) {
        deslocamentos.push(pos);
        pos += tamanhos[indice];
      }
    }
    const temposDecodificacao = [];
    let tempo = 0;
    for (const [quantidade, delta] of stts) {
      for (let i = 0; i < quantidade; i++) { temposDecodificacao.push(tempo); tempo += delta; }
    }
    const deslocamentosApresentacao = new Array(totalAmostras).fill(0);
    let cursor = 0;
    for (const [quantidade, desloc] of ctts) {
      for (let i = 0; i < quantidade && cursor < totalAmostras; i++, cursor++) {
        deslocamentosApresentacao[cursor] = desloc;
      }
    }
    const apresentacoes = temposDecodificacao.map((t, i) => t + deslocamentosApresentacao[i]);
    const minima = Math.min(...apresentacoes);
    const quadros = apresentacoes.map((t) => Math.round((t - minima) * QUADROS_POR_SEGUNDO / timescale));
    const amostras = tamanhos.map((tamanho, i) => ({
      indiceDecodificacao: i, quadro: quadros[i], deslocamento: deslocamentos[i],
      tamanho, chave: stss.length ? stss.includes(i) : true,
    }));
    const codec = avcC && avcC.length >= 4
      ? `avc1.${[avcC[1], avcC[2], avcC[3]].map((b) => b.toString(16).padStart(2, '0')).join('')}`
      : formato;
    return { formato, codec, largura, altura, timescale, avcC, amostras,
      totalQuadros: totalAmostras,
      quadrosPorSegundo: timescale && temposDecodificacao.length > 1
        ? timescale / (temposDecodificacao[1] - temposDecodificacao[0] || 1) : null };
  }
  throw new ErroPacote([defeito('trilha de vídeo do MP4', 'ausente', 'trilha vide com amostras H.264')]);
}
export async function analisarMp4Arquivo(arquivo) {
  let pos = 0;
  let moov = null;
  while (pos + 8 <= arquivo.size) {
    const cabecalho = await lerFatia(arquivo, pos, Math.min(arquivo.size, pos + 16));
    const vista = new DataView(cabecalho.buffer, cabecalho.byteOffset, cabecalho.byteLength);
    let tamanho = vista.getUint32(0);
    const tipo = new TextDecoder('latin1').decode(cabecalho.subarray(4, 8));
    if (tamanho === 1) tamanho = Number(vista.getBigUint64(8));
    else if (tamanho === 0) tamanho = arquivo.size - pos;
    if (tamanho < 8 || pos + tamanho > arquivo.size) break;
    if (tipo === 'moov') { moov = await lerFatia(arquivo, pos, pos + tamanho); break; }
    pos += tamanho;
  }
  if (!moov) throw new ErroPacote([defeito('estrutura do MP4', 'moov ausente', 'MP4 com moov e tabela de amostras')]);
  return analisarMoovMp4(moov);
}

export function analisarCabecalhoWav(bytes) {
  const texto = (inicio, fim) => new TextDecoder('latin1').decode(bytes.subarray(inicio, fim));
  if (bytes.length < 44 || texto(0, 4) !== 'RIFF' || texto(8, 12) !== 'WAVE') {
    throw new ErroPacote([defeito('áudio master', 'cabeçalho WAV ausente', 'WAV PCM dual-mono a 48 kHz')]);
  }
  const vista = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 12;
  let formato = null;
  let dadosBytes = null;
  let inicioDados = null;
  while (pos + 8 <= bytes.length) {
    const tipo = texto(pos, pos + 4);
    const tamanho = vista.getUint32(pos + 4, true);
    if (tipo === 'fmt ') {
      formato = { audioFormat: vista.getUint16(pos + 8, true),
        canais: vista.getUint16(pos + 10, true),
        amostragemHz: vista.getUint32(pos + 12, true),
        bits: vista.getUint16(pos + 22, true) };
    }
    if (tipo === 'data') { dadosBytes = tamanho; inicioDados = pos + 8; break; }
    pos += 8 + tamanho + (tamanho % 2);
  }
  if (!formato || dadosBytes == null) {
    throw new ErroPacote([defeito('áudio master', 'fmt ou data ausente', 'WAV PCM dual-mono a 48 kHz')]);
  }
  const bytesPorAmostra = formato.canais * (formato.bits / 8);
  return { ...formato, dadosBytes, inicioDados, amostras: Math.floor(dadosBytes / bytesPorAmostra) };
}

// Executa tarefas independentes com teto de concorrência, na ordem
// de chegada dos resultados para quem chama conferir depois.
async function emParalelo(itens, limite, tarefa) {
  let proximo = 0;
  const trabalhador = async () => {
    while (proximo < itens.length) {
      const item = itens[proximo++];
      await tarefa(item);
    }
  };
  await Promise.all(Array.from(
    { length: Math.min(limite, itens.length) }, trabalhador));
}

async function validarMidiaPacote(pacote, registrar) {
  const inicioValidacao = performance.now();
  const { manifesto, linha } = pacote;
  const defeitos = [];
  const videos = new Map();
  const arquivosVideo = [...new Set(linha.camadas
    .filter((c) => c.tipo === 'segmento-video' || c.tipo === 'vinheta')
    .map((c) => c.arquivo))];
  const errosVideo = new Map();
  await emParalelo(arquivosVideo, 8, async (caminho) => {
    try {
      videos.set(caminho, await analisarMp4Arquivo(await pacote.arquivo(caminho)));
    } catch (erro) {
      if (erro instanceof ErroPacote) errosVideo.set(caminho, erro);
      else throw erro;
    }
  });
  for (const camada of linha.camadas) {
    if (camada.tipo !== 'segmento-video' && camada.tipo !== 'vinheta') continue;
    if (errosVideo.has(camada.arquivo)) {
      defeitos.push(...errosVideo.get(camada.arquivo).defeitos
        .map((d) => ({ ...d, item: `${d.item} em ${camada.arquivo}` })));
      continue;
    }
    const info = videos.get(camada.arquivo);
    // Material em resolução maior no formato 1.3: segmentos no dobro
    // da janela oficial e vinheta como a fonte dela é, declarada com
    // as dimensões reais. Nos formatos anteriores, as dimensões de
    // sempre, conferidas exatas.
    const materialMaior = formatoComMaterialMaior(manifesto);
    const declarado = manifesto.materiais &&
      !Array.isArray(manifesto.materiais)
      ? manifesto.materiais[camada.arquivo] : null;
    const esperado = declarado &&
        Number.isInteger(declarado.largura) &&
        Number.isInteger(declarado.altura)
      ? [declarado.largura, declarado.altura]
      : camada.tipo === 'vinheta'
        ? (materialMaior ? null : [1080, 1920])
        : (materialMaior ? [1440, 1868] : [720, 934]);
    if (info.formato !== 'avc1' || !info.avcC) {
      defeitos.push(defeito(`codec de ${camada.arquivo}`, info.formato, 'H.264 avc1 com avcC'));
    }
    if (esperado && (info.largura !== esperado[0] || info.altura !== esperado[1])) {
      defeitos.push(defeito(`dimensões de ${camada.arquivo}`, `${info.largura} × ${info.altura}`,
        `${esperado[0]} × ${esperado[1]}`));
    }
    if (!esperado && (!(info.largura > 0) || !(info.altura > 0))) {
      defeitos.push(defeito(`dimensões de ${camada.arquivo}`,
        `${info.largura} × ${info.altura}`, 'dimensões reais da fonte'));
    }
    if (Math.abs((info.quadrosPorSegundo || 0) - QUADROS_POR_SEGUNDO) > 0.01) {
      defeitos.push(defeito(`taxa de quadros de ${camada.arquivo}`, info.quadrosPorSegundo, QUADROS_POR_SEGUNDO));
    }
    const necessarios = camada.fonte_quadro_inicial + (camada.fim_quadro - camada.inicio_quadro);
    if (info.totalQuadros < necessarios) {
      defeitos.push(defeito(`quadros de ${camada.arquivo}`, info.totalQuadros, `pelo menos ${necessarios}`));
    }
    const quadros = new Set(info.amostras.map((a) => a.quadro));
    if (quadros.size !== info.totalQuadros || Math.min(...quadros) !== 0 ||
        Math.max(...quadros) !== info.totalQuadros - 1) {
      defeitos.push(defeito(`instantes de apresentação de ${camada.arquivo}`,
        `${quadros.size} instantes distintos`, `quadros 0 a ${info.totalQuadros - 1}, um por amostra`));
    }
  }
  pacote.videos = videos;
  if (!defeitos.length) {
    registrar('segmentos', 'Segmentos', `${videos.size} arquivos H.264.`);
  }

  if (typeof createImageBitmap !== 'undefined') {
    const imagens = new Map();
    // Fotografias e miniaturas são conferidas e liberadas: decodificar
    // todas e guardar os bitmaps pela sessão inteira pesaria na
    // memória do aparelho. O desenhador decodifica a fotografia da
    // janela em uso e libera ao sair dela. Ficam guardadas só as
    // imagens fixas da composição: foto inferior, título e marca.
    const escalaMaterial = formatoComMaterialMaior(manifesto) ? 2 : 1;
    const tarefasImagem = [{ caminho: 'midia/foto-inferior.jpg',
      esperado: [1080 * escalaMaterial, 519 * escalaMaterial],
      guardar: true }];
    const vistos = new Set(['midia/foto-inferior.jpg']);
    for (const camada of linha.camadas) {
      if (!['fotografia', 'camada-grafica', 'marca-dagua'].includes(camada.tipo) ||
          vistos.has(camada.arquivo)) continue;
      vistos.add(camada.arquivo);
      tarefasImagem.push({ caminho: camada.arquivo,
        esperado: camada.tipo === 'fotografia' ? null
          : [camada.destino.largura * escalaMaterial,
              camada.destino.altura * escalaMaterial],
        guardar: camada.tipo !== 'fotografia' });
    }
    for (const nome of ['abertura', 'meio', 'fecho']) {
      tarefasImagem.push({ caminho: `graficos/miniatura-${nome}.jpg`,
        esperado: [360, 640], guardar: false });
    }
    await emParalelo(tarefasImagem, 4, async ({ caminho, esperado, guardar }) => {
      const bitmap = await createImageBitmap(await pacote.arquivo(caminho));
      if (esperado && (bitmap.width !== esperado[0] || bitmap.height !== esperado[1])) {
        defeitos.push(defeito(`dimensões de ${caminho}`, `${bitmap.width} × ${bitmap.height}`,
          `${esperado[0]} × ${esperado[1]}`));
      }
      if (guardar) imagens.set(caminho, bitmap);
      else bitmap.close();
    });
    pacote.imagens = imagens;
    if (!defeitos.length) {
      registrar('imagens', 'Imagens', 'Dimensões declaradas.');
    }
  }

  const audioArquivo = await pacote.arquivo(linha.audio.arquivo);
  const cabecalho = await lerFatia(audioArquivo, 0, Math.min(audioArquivo.size, 1024 * 1024));
  try {
    const wav = analisarCabecalhoWav(cabecalho);
    pacote.audioInfo = wav;
    if (wav.audioFormat !== 1 || wav.canais !== 2 || wav.amostragemHz !== 48000 || wav.bits !== 16) {
      defeitos.push(defeito('formato do áudio master',
        `PCM ${wav.audioFormat}, ${wav.canais} canais, ${wav.amostragemHz} Hz, ${wav.bits} bits`,
        'PCM 16 bits, 2 canais, 48000 Hz'));
    }
    if (wav.amostras !== linha.audio.amostras) {
      defeitos.push(defeito('amostras do áudio master', wav.amostras, linha.audio.amostras));
    }
    if (!defeitos.length) {
      registrar('audio', 'Áudio', `Dual-mono · 48 kHz · ${wav.amostras.toLocaleString('pt-BR')} amostras`);
    }
  } catch (erro) {
    if (erro instanceof ErroPacote) defeitos.push(...erro.defeitos);
    else throw erro;
  }
  if (defeitos.length) throw new ErroPacote(defeitos);
  if (manifesto.producao.encerramento === 'vinheta' && !videos.has('midia/vinheta.mp4')) {
    throw new ErroPacote([defeito('vinheta do encerramento', 'não conferida', 'presente e conferida')]);
  }
  pacote.relatorio.temposMs = { ...(pacote.relatorio.temposMs || {}),
    validacaoMidia: Math.round(performance.now() - inicioValidacao) };
}

// Decodificação quadro a quadro de um segmento: alimenta as amostras em
// ordem de decodificação e entrega o VideoFrame do instante de
// apresentação pedido, com poucos quadros em voo. Avanço sequencial
// reaproveita o decodificador; retorno no tempo reinicia no quadro-chave.
export class FonteVideo {
  constructor(arquivo, info) {
    this.arquivo = arquivo;
    this.info = info;
    this.decodificador = null;
    this.proximaAmostra = 0;
    this.saidas = new Map();
    this.avisosSaida = [];
    this.erro = null;
    this.quadroGuardado = null;
    this.indiceGuardado = -1;
    this.ultimoPedido = -1;
    // Índices resolvidos uma vez: quadro de apresentação para a
    // amostra em ordem de decodificação, e a lista de quadros-chave
    // para o retorno no tempo sem varrer as amostras a cada salto.
    this.indiceDecodificacaoPorQuadro = new Map(
      info.amostras.map((a) => [a.quadro, a.indiceDecodificacao]));
    this.chaves = info.amostras.filter((a) => a.chave)
      .sort((a, b) => a.quadro - b.quadro);
    if (!this.chaves.length && info.amostras.length) {
      this.chaves = [info.amostras[0]];
    }
    // Janela de leitura do arquivo: as amostras de um segmento são
    // contíguas no mdat, então uma leitura de até 1 MB serve dezenas
    // de amostras, em vez de uma leitura por amostra no armazenamento.
    this.janela = null;
  }
  configuracao() {
    return this.configuracaoEscolhida || { codec: this.info.codec,
      codedWidth: this.info.largura, codedHeight: this.info.altura,
      description: this.info.avcC, hardwareAcceleration: 'prefer-hardware' };
  }
  async conferirSuporte() {
    if (typeof VideoDecoder === 'undefined') {
      throw new ErroPacote([defeito('decodificação de vídeo', 'VideoDecoder indisponível',
        'WebCodecs no navegador', 'abrir o aplicativo no Safari atualizado ou renderizar no servidor')]);
    }
    // Hardware primeiro; aparelho ou navegador sem essa rota declara a
    // configuração sem preferência, com a mesma descrição avcC.
    for (const hardwareAcceleration of ['prefer-hardware', 'no-preference']) {
      const candidata = { codec: this.info.codec, codedWidth: this.info.largura,
        codedHeight: this.info.altura, description: this.info.avcC, hardwareAcceleration };
      const resultado = await VideoDecoder.isConfigSupported(candidata);
      if (resultado.supported) {
        this.configuracaoEscolhida = candidata;
        return candidata;
      }
    }
    throw new ErroPacote([defeito('decodificação de vídeo',
      `${this.info.codec} ${this.info.largura} × ${this.info.altura}`,
      'configuração H.264 aceita pelo aparelho', ROTA_SERVIDOR)]);
  }
  _abrir() {
    this.fecharDecodificador();
    if (this.quadroGuardado) this.quadroGuardado.close();
    this.quadroGuardado = null;
    this.indiceGuardado = -1;
    this.erro = null;
    this.decodificador = new VideoDecoder({
      output: (quadro) => {
        const indice = Math.round(quadro.timestamp * QUADROS_POR_SEGUNDO / 1000000);
        if (this.saidas.has(indice)) this.saidas.get(indice).close();
        this.saidas.set(indice, quadro);
        // Quem espera o quadro acorda na chegada dele, sem sondagem
        // por temporizador quantizando a decodificação quadro a quadro.
        const avisos = this.avisosSaida;
        this.avisosSaida = [];
        for (const avisar of avisos) avisar();
      },
      error: (erro) => {
        this.erro = erro;
        const avisos = this.avisosSaida;
        this.avisosSaida = [];
        for (const avisar of avisos) avisar();
      },
    });
    this.decodificador.configure(this.configuracao());
  }
  fecharDecodificador() {
    if (this.decodificador) {
      try { this.decodificador.close(); } catch (_) { /* já fechado */ }
      this.decodificador = null;
    }
    for (const quadro of this.saidas.values()) quadro.close();
    this.saidas.clear();
  }
  fechar() {
    this.fecharDecodificador();
    if (this.quadroGuardado) this.quadroGuardado.close();
    this.quadroGuardado = null;
    this.indiceGuardado = -1;
    this.janela = null;
    this.ultimoPedido = -1;
  }
  _chavePara(indice) {
    let escolhida = this.chaves[0];
    for (const chave of this.chaves) {
      if (chave.quadro > indice) break;
      escolhida = chave;
    }
    return escolhida;
  }
  async _dadosAmostra(amostra) {
    const inicio = amostra.deslocamento;
    const fim = inicio + amostra.tamanho;
    const janela = this.janela;
    if (!janela || inicio < janela.inicio || fim > janela.fim) {
      const leituraFim = Math.min(this.arquivo.size,
        Math.max(fim, inicio + 1024 * 1024));
      const bytes = await lerFatia(this.arquivo, inicio, leituraFim);
      this.janela = { inicio, fim: inicio + bytes.length, bytes };
    }
    const atual = this.janela;
    return atual.bytes.subarray(inicio - atual.inicio, fim - atual.inicio);
  }
  async quadro(indice) {
    if (!inteiro(indice) || indice < 0 || indice >= this.info.totalQuadros) {
      throw new ErroPacote([defeito('quadro da fonte', indice, `entre 0 e ${this.info.totalQuadros - 1}`)]);
    }
    if (indice === this.indiceGuardado && this.quadroGuardado) return this.quadroGuardado;
    const alvoDecodificacao = this.indiceDecodificacaoPorQuadro.get(indice);
    // Rota pelo custo: avançar alimentando as amostras intermediárias
    // só vale perto do pedido. Salto longo para frente — janela de
    // prévia declarada — reinicia no quadro-chave anterior
    // ao alvo em vez de decodificar e descartar o caminho inteiro.
    let reiniciar = !this.decodificador || indice < this.ultimoPedido;
    if (!reiniciar && alvoDecodificacao != null &&
        alvoDecodificacao - this.proximaAmostra > 24) {
      const chave = this._chavePara(indice);
      if (alvoDecodificacao - this.proximaAmostra >
          alvoDecodificacao - chave.indiceDecodificacao + 24) {
        reiniciar = true;
      }
    }
    if (reiniciar) {
      const chave = this._chavePara(indice);
      this._abrir();
      this.proximaAmostra = chave.indiceDecodificacao;
    }
    this.ultimoPedido = indice;
    const limite = agoraAtivo() + 30000;
    // Alimentação à frente do pedido, com teto curto: o
    // decodificador de hardware trabalha enquanto o desenho e a
    // codificação do quadro anterior acontecem, em vez de a peça
    // inteira andar no ritmo de alimentar uma amostra, esperar o
    // temporizador e só então pedir a seguinte. Quem espera acorda
    // no aviso da saída, sem sondagem quantizando o caminho; o
    // teto nunca fica abaixo da amostra do quadro pedido e, no
    // fim do segmento, todas as amostras são alimentadas para o
    // flush entregar os quadros finais reordenados pelos quadros B.
    let tetoAlimentacao = alvoDecodificacao == null
      ? this.info.amostras.length
      : Math.min(this.info.amostras.length, alvoDecodificacao + 9);
    while (!this.saidas.has(indice)) {
      if (this.erro) throw this.erro;
      if (agoraAtivo() > limite) {
        throw new ErroPacote([defeito('decodificação do segmento', `quadro ${indice} não entregue em 30 s`,
          'quadro decodificado pelo aparelho', ROTA_SERVIDOR)]);
      }
      let alimentou = false;
      while (this.proximaAmostra < tetoAlimentacao &&
          this.decodificador.decodeQueueSize < 8) {
        const amostra = this.info.amostras[this.proximaAmostra++];
        const dados = await this._dadosAmostra(amostra);
        if (this.saidas.has(indice) && this.proximaAmostra > tetoAlimentacao) break;
        this.decodificador.decode(new EncodedVideoChunk({
          type: amostra.chave ? 'key' : 'delta',
          timestamp: Math.round(amostra.quadro * 1000000 / QUADROS_POR_SEGUNDO),
          duration: Math.round(1000000 / QUADROS_POR_SEGUNDO),
          data: dados,
        }));
        alimentou = true;
      }
      if (this.saidas.has(indice)) break;
      if (this.proximaAmostra >= this.info.amostras.length) {
        // Flush com prazo: decodificador que não entrega nem no
        // flush vira defeito nomeado, nunca espera sem fim.
        await Promise.race([this.decodificador.flush(),
          esperarMs(15000).then(() => {
            if (!this.saidas.has(indice)) {
              throw new ErroPacote([defeito('decodificação do segmento',
                `quadro ${indice} não entregue no flush em 15 s`,
                'quadro decodificado pelo aparelho', ROTA_SERVIDOR)]);
            }
          })]);
        if (this.erro) throw this.erro;
        if (!this.saidas.has(indice)) {
          throw new ErroPacote([defeito('decodificação do segmento', `quadro ${indice} ausente na saída`,
            'quadro decodificado pelo aparelho', ROTA_SERVIDOR)]);
        }
        break;
      }
      if (!alimentou && this.decodificador.decodeQueueSize === 0 &&
          tetoAlimentacao < this.info.amostras.length) {
        // A saída não veio com o que já foi alimentado — reordenação
        // mais funda que a margem: o teto avança e a alimentação
        // continua, sem esperar o prazo da vigia.
        tetoAlimentacao = Math.min(this.info.amostras.length,
          tetoAlimentacao + 8);
        continue;
      }
      for (const [saidaIndice, quadroSaida] of this.saidas) {
        if (saidaIndice < indice) { quadroSaida.close(); this.saidas.delete(saidaIndice); }
      }
      if (this.saidas.has(indice)) break;
      await new Promise((resolver) => {
        const prazo = setTimeout(resolver, 250);
        this.avisosSaida.push(() => { clearTimeout(prazo); resolver(); });
      });
    }
    for (const [saidaIndice, quadroSaida] of this.saidas) {
      if (saidaIndice < indice) { quadroSaida.close(); this.saidas.delete(saidaIndice); }
    }
    const quadro = this.saidas.get(indice);
    this.saidas.delete(indice);
    if (this.quadroGuardado) this.quadroGuardado.close();
    this.quadroGuardado = quadro;
    this.indiceGuardado = indice;
    return quadro;
  }
}

function corComAlfa(cor, alfa = 1) {
  const r = parseInt(cor.slice(1, 3), 16);
  const g = parseInt(cor.slice(3, 5), 16);
  const b = parseInt(cor.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alfa})`;
}

// Desenhador da composição: cada quadro nasce das camadas da linha do
// tempo, na ordem de empilhamento, na geometria oficial de
// 1080 × 1920 desenhada na escala do preset — Full HD 1:1, 4K no
// dobro, com as mesmas posições, movimentos, opacidades e cortes.
function escalaDoPreset(presetOuEscala) {
  if (presetOuEscala == null) return 1;
  if (typeof presetOuEscala === 'number') return presetOuEscala;
  return presetSaida(presetOuEscala).escala;
}
export class Renderizador {
  constructor(pacote) {
    this.pacote = pacote;
    this.fontes = new Map();
    this.imagens = pacote.imagens || new Map();
    // Ordem de empilhamento e gradientes são os mesmos em todos os
    // quadros: resolvidos uma vez, não a cada quadro desenhado.
    this.camadasOrdenadas = [...pacote.linha.camadas]
      .sort((a, b) => a.ordem - b.ordem);
    this.gradientes = new Map();
    this.suportesConferidos = new Map();
    // Camadas estáticas pré-escaladas uma única vez no tamanho do
    // destino — foto inferior, degradês, título e selo, marca
    // d'água e fotografia sem movimento: a cada quadro entra uma
    // cópia 1:1, em vez de reamostrar as mesmas imagens com
    // suavização alta milhares de vezes. Os pixels são os mesmos:
    // a escala acontece uma vez, com a mesma suavização, e a cópia
    // alinhada ao pixel não reamostra nada.
    this.cacheEstatico = new Map();
    this.ativasCache = null;
  }
  async _conferirSuporte(fonte) {
    // Segmentos da mesma peça dividem codec e dimensões: a sondagem
    // de suporte roda uma vez por configuração distinta, e a
    // configuração aceita vale para as fontes iguais seguintes.
    const chave = `${fonte.info.codec}|${fonte.info.largura}x${fonte.info.altura}`;
    if (this.suportesConferidos.has(chave)) {
      fonte.configuracaoEscolhida = {
        ...this.suportesConferidos.get(chave), description: fonte.info.avcC };
      return;
    }
    const config = await fonte.conferirSuporte();
    this.suportesConferidos.set(chave, config);
  }
  async _fonteVideo(camada) {
    let fonte = this.fontes.get(camada.arquivo);
    if (!fonte) {
      const arquivo = await this.pacote.arquivo(camada.arquivo);
      const info = this.pacote.videos.get(camada.arquivo) ||
        await analisarMp4Arquivo(arquivo);
      fonte = new FonteVideo(arquivo, info);
      await this._conferirSuporte(fonte);
      this.fontes.set(camada.arquivo, fonte);
    }
    return fonte;
  }
  async preparar() {
    // Só as imagens fixas da composição nascem aqui. Fontes de vídeo
    // e fotografias nascem na janela em que aparecem: preparar
    // dezenas de decodificadores e bitmaps antes da pauta aparecer
    // custava tempo e memória sem uso imediato. O suporte de
    // decodificação é conferido por configuração distinta, usando
    // uma fonte representativa de cada codec e dimensões.
    const representativas = new Map();
    for (const camada of this.pacote.linha.camadas) {
      if (camada.tipo === 'segmento-video' || camada.tipo === 'vinheta') {
        const info = this.pacote.videos.get(camada.arquivo);
        if (info) {
          const chave = `${info.codec}|${info.largura}x${info.altura}`;
          if (!representativas.has(chave)) representativas.set(chave, camada);
        }
      }
    }
    await Promise.all([...representativas.values()]
      .map((camada) => this._fonteVideo(camada)));
    const fixas = this.pacote.linha.camadas.filter((camada) =>
      ['foto-inferior', 'camada-grafica', 'marca-dagua'].includes(camada.tipo) &&
      !this.imagens.has(camada.arquivo));
    await emParalelo(fixas, 4, async (camada) => {
      if (!this.imagens.has(camada.arquivo)) {
        this.imagens.set(camada.arquivo,
          await createImageBitmap(await this.pacote.arquivo(camada.arquivo)));
      }
    });
    return this;
  }
  fechar() {
    for (const fonte of this.fontes.values()) fonte.fechar();
    this.fontes.clear();
    for (const bitmap of this.imagens.values()) {
      if (bitmap && bitmap.close) bitmap.close();
    }
    this.imagens.clear();
    this.cacheEstatico.clear();
    this.ativasCache = null;
  }
  _estatica(camada, escala, desenharUmaVez) {
    // A camada estática nasce no tamanho do destino do preset, uma
    // única vez por escala: em 4K, foto inferior, degradês, título e
    // selo, marca d'água e fotografia sem movimento são desenhados
    // no dobro, e cada quadro copia 1:1 no destino dobrado.
    const chave = `${camada.id}@${escala}`;
    let cache = this.cacheEstatico.get(chave);
    if (cache !== undefined) return cache;
    cache = null;
    try {
      const destino = camada.destino;
      const largura = Math.round(destino.largura * escala);
      const altura = Math.round(destino.altura * escala);
      const canvas = typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(largura, altura)
        : document.createElement('canvas');
      canvas.width = largura;
      canvas.height = altura;
      const ctxEstatico = canvas.getContext('2d');
      ctxEstatico.imageSmoothingEnabled = true;
      ctxEstatico.imageSmoothingQuality = 'high';
      if (escala !== 1) ctxEstatico.scale(escala, escala);
      desenharUmaVez(ctxEstatico);
      cache = canvas;
    } catch (_) { cache = null; }
    this.cacheEstatico.set(chave, cache);
    return cache;
  }
  // Caminho direto da vinheta em quadro cheio: quando a
  // composição do quadro é só a vinheta opaca cobrindo cada pixel
  // no tamanho exato da entrega, sem movimento, o quadro
  // decodificado vai ao codificador como está, sem desenhar no
  // canvas e fotografar o canvas de volta — no relatório da
  // 0.7.3 os 150 quadros da vinheta levaram 3,875 s (38,7
  // quadros/s, contra mediana de 113,5 por trecho), com 1,123 s
  // de desenho e decodificação, 17% de todo o desenho da peça.
  // Os pixels são os da fonte, sem ida e volta pelo RGB do
  // canvas; a configuração do codificador declara BT.709
  // limitado, como na rota do canvas. Devolve null quando a
  // composição pede o canvas — mais de uma camada, opacidade,
  // movimento, recorte ou tamanho diferente do quadro — e quem
  // chama desenha como sempre. O quadro devolvido continua
  // guardado na fonte: quem chama não fecha, só embrulha num
  // VideoFrame novo com o instante da peça.
  async quadroDireto(quadro, preset = null) {
    const detalhe = await this.quadroDiretoDetalhado(quadro, preset);
    return detalhe.quadroFonte;
  }
  // Mesmo caminho direto, nomeando o motivo quando ele não vale:
  // nas três amostras da 0.7.4 a vinheta andou a 61 quadros/s em
  // duas peças e a 170 na terceira, e o relatório não dizia se o
  // caminho direto tinha sido usado nem por que teria voltado ao
  // canvas. O motivo entra no relatório por cena, para a próxima
  // amostra diagnosticar sem adivinhar.
  async quadroDiretoDetalhado(quadro, preset = null) {
    const escolhido = presetSaida(preset);
    const { linha } = this.pacote;
    if (!inteiro(quadro) || quadro < 0 || quadro >= linha.duracao_quadros) {
      return { quadroFonte: null, motivo: 'quadro-fora-da-peca' };
    }
    const ativas = this.camadasOrdenadas
      .filter((c) => quadro >= c.inicio_quadro && quadro < c.fim_quadro &&
        opacidadeCamada(c, quadro) > 0);
    if (!ativas.length) {
      return { quadroFonte: null, motivo: 'sem-camada-ativa' };
    }
    if (ativas.length !== 1) {
      return { quadroFonte: null, motivo: 'outras-camadas-ativas',
        camadasAtivas: ativas.map((c) => ({ id: c.id || null,
          tipo: c.tipo })) };
    }
    const camada = ativas[0];
    const destino = camada.destino;
    if (camada.tipo !== 'vinheta') {
      return { quadroFonte: null, motivo: 'camada-nao-vinheta' };
    }
    if (!destino || destino.x !== 0 || destino.y !== 0 ||
        destino.largura !== LARGURA || destino.altura !== ALTURA) {
      return { quadroFonte: null,
        motivo: 'destino-diferente-do-quadro-cheio' };
    }
    if (opacidadeCamada(camada, quadro) < 1) {
      return { quadroFonte: null, motivo: 'opacidade-menor-que-1' };
    }
    const movimento = movimentoCamada(camada, quadro);
    if (movimento.escala !== 1 || movimento.deslocamentoX !== 0 ||
        movimento.deslocamentoY !== 0) {
      return { quadroFonte: null, motivo: 'movimento-na-vinheta' };
    }
    const fonteVideo = await this._fonteVideo(camada);
    const quadroFonte = camada.fonte_quadro_inicial +
      (quadro - camada.inicio_quadro);
    const fonte = await fonteVideo.quadro(quadroFonte);
    const largura = fonte.displayWidth || fonte.codedWidth;
    const altura = fonte.displayHeight || fonte.codedHeight;
    // O caminho direto vale quando a fonte da vinheta tem exatamente
    // as dimensões do preset; vinheta em 1080 × 1920 renderizada em
    // 4K passa pelo desenho ampliado, com o motivo registrado.
    if (largura !== escolhido.largura || altura !== escolhido.altura ||
        fonte.codedWidth !== escolhido.largura ||
        fonte.codedHeight !== escolhido.altura ||
        (fonte.rotation && fonte.rotation !== 0)) {
      return { quadroFonte: null,
        motivo: 'fonte-diferente-do-quadro-cheio',
        preset: escolhido.nome,
        esperado: { largura: escolhido.largura,
          altura: escolhido.altura },
        fonte: { largura, altura, codedWidth: fonte.codedWidth || null,
          codedHeight: fonte.codedHeight || null,
          rotation: fonte.rotation || 0 } };
    }
    return { quadroFonte: fonte, motivo: 'direto' };
  }
  async desenhar(ctx, quadro, presetOuEscala = null) {
    const escala = escalaDoPreset(presetOuEscala);
    const { linha } = this.pacote;
    if (!inteiro(quadro) || quadro < 0 || quadro >= linha.duracao_quadros) {
      throw new ErroPacote([defeito('quadro da peça', quadro, `entre 0 e ${linha.duracao_quadros - 1}`)]);
    }
    // O conjunto de camadas ativas só muda nas fronteiras da linha
    // do tempo: resolvido uma vez por trecho, não filtrado da lista
    // inteira a cada quadro.
    let ativas = this.ativasCache;
    if (!ativas || quadro < ativas.de || quadro >= ativas.ate) {
      const camadasAtivas = this.camadasOrdenadas
        .filter((c) => quadro >= c.inicio_quadro && quadro < c.fim_quadro);
      let ate = linha.duracao_quadros;
      for (const c of this.camadasOrdenadas) {
        if (c.fim_quadro > quadro) ate = Math.min(ate, c.fim_quadro);
        if (c.inicio_quadro > quadro) ate = Math.min(ate, c.inicio_quadro);
      }
      ativas = { de: quadro, ate: Math.max(quadro + 1, ate),
        camadas: camadasAtivas };
      this.ativasCache = ativas;
    }
    const camadas = ativas.camadas;
    ctx.save();
    if (escala !== 1) ctx.scale(escala, escala);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    // O fundo só é pintado quando as camadas opacas ativas não cobrem
    // o quadro inteiro: vídeo na área superior e foto fixa na
    // inferior, ou a vinheta em tela cheia, já cobrem cada pixel.
    let coberturaAte = 0;
    const faixas = camadas
      .filter((c) => c.destino && c.destino.x <= 0 &&
        c.destino.largura >= LARGURA && opacidadeCamada(c, quadro) >= 1 &&
        ['segmento-video', 'vinheta', 'fotografia', 'foto-inferior'].includes(c.tipo))
      .map((c) => [c.destino.y, c.destino.y + c.destino.altura])
      .sort((a, b) => a[0] - b[0]);
    for (const [inicioFaixa, fimFaixa] of faixas) {
      if (inicioFaixa > coberturaAte) break;
      coberturaAte = Math.max(coberturaAte, fimFaixa);
    }
    if (coberturaAte < ALTURA) {
      ctx.fillStyle = linha.fundo || '#06132b';
      ctx.fillRect(0, 0, LARGURA, ALTURA);
    }
    const desenhadas = [];
    for (const camada of camadas) {
      const opacidade = opacidadeCamada(camada, quadro);
      if (opacidade <= 0) continue;
      const destino = camada.destino;
      if (camada.tipo === 'degrade') {
        const estatica = this._estatica(camada, escala, (ctxEstatico) => {
          const gradiente = camada.direcao === 'horizontal'
            ? ctxEstatico.createLinearGradient(0, 0, destino.largura, 0)
            : ctxEstatico.createLinearGradient(0, 0, 0, destino.altura);
          for (const parada of camada.cores) {
            gradiente.addColorStop(parada.posicao, corComAlfa(parada.cor, parada.alfa == null ? 1 : parada.alfa));
          }
          ctxEstatico.fillStyle = gradiente;
          ctxEstatico.fillRect(0, 0, destino.largura, destino.altura);
        });
        if (estatica) {
          ctx.globalAlpha = opacidade;
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(estatica, destino.x, destino.y,
            destino.largura, destino.altura);
          ctx.imageSmoothingEnabled = true;
          ctx.globalAlpha = 1;
        } else {
          let gradiente = this.gradientes.get(camada.id);
          if (!gradiente) {
            gradiente = camada.direcao === 'horizontal'
              ? ctx.createLinearGradient(destino.x, destino.y, destino.x + destino.largura, destino.y)
              : ctx.createLinearGradient(destino.x, destino.y, destino.x, destino.y + destino.altura);
            for (const parada of camada.cores) {
              gradiente.addColorStop(parada.posicao, corComAlfa(parada.cor, parada.alfa == null ? 1 : parada.alfa));
            }
            this.gradientes.set(camada.id, gradiente);
          }
          ctx.save();
          ctx.globalAlpha = opacidade;
          ctx.fillStyle = gradiente;
          ctx.fillRect(destino.x, destino.y, destino.largura, destino.altura);
          ctx.restore();
        }
        desenhadas.push({ id: camada.id, tipo: camada.tipo, opacidade });
      } else {
        let fonte;
        let origemLargura;
        let origemAltura;
        let quadroFonte = null;
        if (camada.tipo === 'segmento-video' || camada.tipo === 'vinheta') {
          const fonteVideo = await this._fonteVideo(camada);
          quadroFonte = camada.fonte_quadro_inicial + (quadro - camada.inicio_quadro);
          fonte = await fonteVideo.quadro(quadroFonte);
          origemLargura = fonte.displayWidth || fonte.codedWidth;
          origemAltura = fonte.displayHeight || fonte.codedHeight;
        } else {
          fonte = this.imagens.get(camada.arquivo);
          if (!fonte) {
            fonte = await createImageBitmap(
              await this.pacote.arquivo(camada.arquivo));
            this.imagens.set(camada.arquivo, fonte);
          }
          origemLargura = fonte.width;
          origemAltura = fonte.height;
        }
        const movimento = movimentoCamada(camada, quadro);
        const retangulo = retanguloCover(origemLargura, origemAltura, destino, movimento);
        const exato = retangulo.x === destino.x && retangulo.y === destino.y &&
          retangulo.largura === destino.largura &&
          retangulo.altura === destino.altura;
        const estatica = ['foto-inferior', 'camada-grafica', 'marca-dagua',
            'fotografia'].includes(camada.tipo) &&
            movimento.escala === 1 && movimento.deslocamentoX === 0 &&
            movimento.deslocamentoY === 0
          ? this._estatica(camada, escala, (ctxEstatico) => {
              ctxEstatico.drawImage(fonte, retangulo.x - destino.x,
                retangulo.y - destino.y, retangulo.largura,
                retangulo.altura);
            })
          : null;
        if (estatica) {
          ctx.globalAlpha = opacidade;
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(estatica, destino.x, destino.y,
            destino.largura, destino.altura);
          ctx.imageSmoothingEnabled = true;
          ctx.globalAlpha = 1;
        } else if (opacidade >= 1 && exato) {
          // Sem recorte nem alfa para aplicar: o desenho direto
          // produz os mesmos pixels sem salvar e restaurar o estado.
          ctx.drawImage(fonte, retangulo.x, retangulo.y,
            retangulo.largura, retangulo.altura);
        } else {
          ctx.save();
          ctx.globalAlpha = opacidade;
          if (!exato) {
            ctx.beginPath();
            ctx.rect(destino.x, destino.y, destino.largura, destino.altura);
            ctx.clip();
          }
          ctx.drawImage(fonte, retangulo.x, retangulo.y,
            retangulo.largura, retangulo.altura);
          ctx.restore();
        }
        desenhadas.push({ id: camada.id, tipo: camada.tipo, opacidade,
          quadroFonte, movimento, retangulo });
      }
    }
    ctx.restore();
    return { quadro, camadas: desenhadas };
  }
}

// Quadros declarados da prévia: abertura, troca de segmento, marca
// estável do outro lado, meio, último quadro da narração e vinheta.
export function quadrosDeclarados(linha) {
  const segmentos = linha.camadas.filter((c) => TIPOS_AREA_SUPERIOR.includes(c.tipo))
    .sort((a, b) => a.inicio_quadro - b.inicio_quadro);
  const candidatos = [
    { rotulo: 'Abertura', quadro: 0 },
    { rotulo: 'Troca de segmento', quadro: segmentos.length > 1 ? segmentos[1].inicio_quadro : 0 },
    { rotulo: 'Marca do outro lado', quadro: Math.min(300, linha.fim_narracao_quadro - 1) },
    { rotulo: 'Meio da narração', quadro: Math.floor(linha.fim_narracao_quadro / 2) },
    { rotulo: 'Fim da narração', quadro: linha.fim_narracao_quadro - 1 },
  ];
  if (linha.duracao_quadros > linha.fim_narracao_quadro) {
    candidatos.push({ rotulo: 'Vinheta', quadro: Math.floor((linha.fim_narracao_quadro + linha.duracao_quadros - 1) / 2) });
  }
  const vistos = new Set();
  return candidatos.filter((c) => {
    if (c.quadro < 0 || c.quadro >= linha.duracao_quadros || vistos.has(c.quadro)) return false;
    vistos.add(c.quadro);
    return true;
  }).sort((a, b) => a.quadro - b.quadro);
}

// ------------------------------------------------------------------
// Codificação, montagem do MP4 em fluxo e conferência do arquivo
// gerado. O vídeo é codificado em H.264 e o áudio em AAC dual-mono
// pelo WebCodecs do aparelho; as amostras codificadas são gravadas
// no armazenamento privado do navegador à medida que saem dos
// codificadores, com poucos quadros em voo, e o índice do MP4
// (moov) é escrito no fim a partir da tabela de amostras medida.
// ------------------------------------------------------------------

export class ErroCancelamento extends Error {
  constructor() { super('Renderização cancelada pelo editor.'); this.cancelado = true; }
}

// Faixa vigente da taxa de vídeo entregue, por preset da tabela
// única: Full HD entre 10 e 12 Mbps, sem passar de 12, porque acima
// disso as plataformas comprimem de novo e degradam a qualidade, e
// 4K entre 35 e 45 Mbps, a mesma densidade de bits por pixel. O
// codificador do aparelho não entrega a
// taxa solicitada: entrega uma fração dela que depende do conteúdo
// E da própria solicitação — a resposta satura, dobrar o pedido não
// dobra a entrega. As medições reais provaram que nenhuma regra
// fixa atravessa conteúdos diferentes: a razão entre a fração em
// baixa resolução e a fração em resolução cheia mediu 0,41–0,52
// numa peça de céu quase parado e 0,68–0,72 numa peça movimentada,
// então traduzir a amostra leve por um fator — fixo ou aprendido
// da peça anterior — acerta um conteúdo e erra o seguinte. A regra
// universal, que vale para qualquer arquivo, mede ESTE conteúdo,
// na resolução em que ele vai ser entregue, em duas solicitações
// que cercam a faixa do preset: a pré-renderização de calibragem
// desenha janelas reais da peça na resolução do preset uma única
// vez e codifica os mesmos quadros nas duas taxas pedidas dele —
// Full HD 16 e 48 Mbps, 4K 58 e 175 Mbps. Dos dois
// pontos sai a curva de resposta do codificador para este
// conteúdo — entrega = a × pedido^b, com b medido, não suposto —
// e dela a solicitação que entrega o alvo. Sem tradução entre
// resoluções, sem fator guardado, sem herança da peça anterior:
// cada arquivo se calibra pelo que ele mesmo entrega, na resolução
// e nas solicitações do preset escolhido. Durante a
// renderização completa, uma única vez, o controle de orçamento
// confere os bytes reais já entregues contra o orçamento total da
// peça e corrige a solicitação do restante pela mesma curva
// medida, cedo e com passo proporcional ao déficit — é a garantia
// universal de fechar na faixa mesmo quando o conteúdo muda de
// caráter no meio da peça.
const QUADROS_POR_AJUSTE_TAXA_VIDEO = 120;
const CALIBRACAO_JANELAS = 8;
// Vinte e quatro quadros por janela bastam para medir a curva
// deste conteúdo nas oito fatias da peça; amostra maior só
// repetia o mesmo conteúdo custando desenho e codificação em
// resolução cheia antes de a peça começar, e o controle de
// orçamento pelo byte real corrige o resíduo durante a peça.
const CALIBRACAO_QUADROS_POR_JANELA = 24;
// Etapa 5, calibragem adaptativa: a amostra começa com dezesseis
// quadros por janela de conteúdo e a janela da vinheta cheia,
// mantendo as oito fatias, a abertura ancorada e a proporção da
// vinheta. Ela só para cedo quando precisão e representatividade
// passam juntas nos critérios declarados; qualquer dúvida codifica
// os quadros restantes de cada janela e volta à amostra completa.
const CALIBRACAO_QUADROS_INICIAIS = 16;
// As duas solicitações da amostra de cada preset vivem na tabela
// única, cercando a faixa dele por baixo e por cima: o ponto baixo
// ancora a curva onde a entrega ainda responde forte ao pedido; o
// alto mede a saturação deste conteúdo.
// Expoente de resposta quando a amostra não mede: meio, o meio da
// saturação observada no aparelho (entrega crescendo com a raiz do
// pedido). Só vale se a calibragem falhar.
const EXPOENTE_RESPOSTA_PADRAO = 0.55;
const TAXA_AUDIO_BPS = 128000;
const TAXA_AUDIO_MINIMA_KBPS = 110;
const TAXA_AUDIO_MAXIMA_KBPS = 145;
const AMOSTRAGEM_AUDIO = 48000;
const AMOSTRAS_POR_QUADRO = AMOSTRAGEM_AUDIO / QUADROS_POR_SEGUNDO; // 1600

export function configuracoesVideoCandidatas(taxaSolicitadaBps = null,
    presetOuLargura = null, altura = null) {
  // Candidatas do preset escolhido, na ordem da tabela: Full HD
  // mantém as configurações provadas no aparelho; 4K pede High
  // Profile nível 5.2, depois 5.1, com Main Profile nível 5.2 de
  // reserva, somente perfil e nível que comportam o quadro. Taxa
  // constante declarada primeiro em todos os perfis e rotas de
  // aceleração: a variável só entra se nenhuma constante for aceita.
  // A taxa solicitada nasce da curva de resposta deste conteúdo,
  // medida na pré-renderização de calibragem na resolução do preset.
  const preset = typeof presetOuLargura === 'number'
    ? presetSaida(presetOuLargura > LARGURA ? '4k' : 'full-hd')
    : presetSaida(presetOuLargura);
  const largura = typeof presetOuLargura === 'number'
    ? presetOuLargura : preset.largura;
  const alturaQuadro = altura || preset.altura;
  const taxa = taxaSolicitadaBps || preset.taxaSolicitadaPadraoBps;
  const candidatas = [];
  for (const bitrateMode of ['constant', 'variable']) {
    for (const codec of preset.codecsVideo) {
      for (const hardwareAcceleration of ['prefer-hardware', 'no-preference']) {
        candidatas.push({ codec, width: largura, height: alturaQuadro,
          bitrate: taxa, framerate: preset.quadrosPorSegundo,
          bitrateMode, hardwareAcceleration, latencyMode: 'quality',
          avc: { format: 'avc' },
          colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false } });
      }
    }
  }
  return candidatas;
}

// Controle de orçamento durante a renderização, a garantia
// universal, amortecido: nos três relatórios reais da 0.7.1 —
// chuva, clarão e Bruno Reis, todos aprovados entre 10,59 e
// 11,68 Mbps a 94–99 quadros/s — o controle fez 7, 9 e 14
// ajustes por peça, subindo e descendo atrás do trecho recente:
// a montagem troca de cena a cada poucos segundos e o trecho de
// 120 quadros entrega 7 Mbps numa cena e 15 na seguinte, então
// projetar o restante inteiro pelo trecho recente (peso de 65%)
// fazia a projeção oscilar entre 8 e 14 Mbps e o controle
// perseguir a oscilação, com troca de codificador e quadro-chave
// a cada perseguição. Agora quem projeta o restante é o
// acumulado real da peça corrigido para a solicitação vigente,
// somado à distribuição da calibragem — as oito janelas medidas
// dizem onde o conteúdo que ainda vem é fácil ou movimentado —
// ancorada no acumulado: o viés entre o que a calibragem previa
// para o trecho já feito e o que o aparelho entregou corrige a
// previsão do restante, com confiança crescente conforme a peça
// anda. O trecho recente entra com peso pequeno, só como sinal
// de mudança de caráter. Histerese e espera entre ajustes
// seguram a oscilação: projeção dentro da faixa não mexe em
// nada, ajuste novo espera o anterior assentar, reversão de
// direção pede evidência mais forte, e o passo encolhe depois
// dos primeiros controles. Correção forte e cedo continua
// existindo para o desvio acumulado grande — projeção bem fora
// da faixa corrige já, em qualquer ponto, com passo largo —
// porque é ela que garante fechar na faixa do preset sem passar
// do teto dele mesmo quando a calibragem erra o nível do conteúdo.
export function distribuicaoCalibracaoTaxaVideo(calibracao,
    quadrosFeitos, totalQuadros, taxaSolicitadaBps) {
  const janelas = calibracao && calibracao.janelasDetalhe;
  const medicoes = calibracao && calibracao.medicoes;
  if (!Array.isArray(janelas) || !janelas.length ||
      !Array.isArray(medicoes) || medicoes.length < 2 ||
      ![quadrosFeitos, totalQuadros, taxaSolicitadaBps]
        .every(Number.isFinite) ||
      totalQuadros <= 0 || taxaSolicitadaBps <= 0) {
    return null;
  }
  const pontos = medicoes
    .map((m) => ({ solicitadaMbps: m.taxaSolicitadaBps / 1000000,
      entregueMbps: m.taxaEntregueMbps }))
    .filter((m) => m.solicitadaMbps > 0 && m.entregueMbps > 0)
    .sort((a, b) => a.solicitadaMbps - b.solicitadaMbps);
  if (pontos.length < 2) return null;
  const baixo = pontos[0];
  const alto = pontos[pontos.length - 1];
  const expoenteGlobal = Number.isFinite(calibracao.expoenteResposta) &&
      calibracao.expoenteResposta > 0
    ? Math.min(1, Math.max(0.25, calibracao.expoenteResposta))
    : Math.min(1, Math.max(0.25,
        Math.log(alto.entregueMbps / baixo.entregueMbps) /
        Math.log(alto.solicitadaMbps / baixo.solicitadaMbps)));
  const solicitadaMbps = taxaSolicitadaBps / 1000000;
  // Entrega que a curva global deste conteúdo prevê na solicitação
  // vigente: é o nível em torno do qual a distribuição das
  // janelas varia.
  const globalMbps = baixo.entregueMbps *
    Math.pow(solicitadaMbps / baixo.solicitadaMbps, expoenteGlobal);
  const previstas = [];
  for (const janela of janelas) {
    const bytes = janela && janela.bytes;
    const quadros = janela && janela.quadros;
    if (!Array.isArray(bytes) || bytes.length < 2 ||
        !Number.isFinite(quadros) || quadros <= 0 ||
        !(bytes[0] > 0) || !(bytes[bytes.length - 1] > 0)) {
      return null;
    }
    // Bytes equivalentes no ritmo de quadro-chave da peça, janela
    // a janela: na amostra cada janela abre com quadro-chave, e
    // sem a correção a janela de foto detalhada parece muito mais
    // movimentada do que o trecho que ela representa.
    const equivalentes = bytes.map((total, i) =>
      entregaJanelaCalibracao(total,
        janela.bytesChave && janela.bytesChave[i], quadros,
        janela.nChaves || 1));
    const entregueBaixo = equivalentes[0] * 8 /
      (quadros / QUADROS_POR_SEGUNDO) / 1000000;
    const entregueAlto = equivalentes[equivalentes.length - 1] * 8 /
      (quadros / QUADROS_POR_SEGUNDO) / 1000000;
    const expoenteJanela = entregueAlto > entregueBaixo
      ? Math.min(1.15, Math.max(0.25,
          Math.log(entregueAlto / entregueBaixo) /
          Math.log(alto.solicitadaMbps / baixo.solicitadaMbps)))
      : expoenteGlobal;
    const prevista = entregueBaixo *
      Math.pow(solicitadaMbps / baixo.solicitadaMbps, expoenteJanela);
    // A janela de 24 quadros representa uma fatia de centenas de
    // quadros: a variação dela entra encolhida em direção à curva
    // global, para a amostra não mandar no restante inteiro. A
    // janela da vinheta representa o segmento exato dela, então
    // encolhe menos: nas amostras da 0.7.4 a vinheta entregou
    // 20,3 e 49,6 Mbps sob a solicitação subida no fecho, e a
    // projeção precisa enxergar esse peso real no restante.
    const encolhimento = janela.tipo === 'vinheta' ? 0.85 : 0.7;
    const representaInicio = Number.isFinite(janela.representaInicio)
      ? janela.representaInicio : null;
    const representaFim = Number.isFinite(janela.representaFim)
      ? janela.representaFim : null;
    previstas.push({ valor: globalMbps +
        (prevista - globalMbps) * encolhimento,
      tipo: janela.tipo || 'conteudo', representaInicio, representaFim });
  }
  // Cada janela pesa o trecho que representa: as de conteúdo, as
  // fatias da narração; a da vinheta, os 150 quadros dela sobre o
  // total — nem mais, nem menos. Calibragem guardada de versão
  // anterior, sem o trecho representado, volta às fatias iguais.
  previstas.forEach((prevista, i) => {
    if (!(prevista.representaFim > prevista.representaInicio)) {
      prevista.representaInicio = i * totalQuadros / previstas.length;
      prevista.representaFim = (i + 1) * totalQuadros / previstas.length;
    }
  });
  // Normaliza para a média ponderada das fatias ser a curva
  // global: o que a distribuição diz é a forma do conteúdo ao
  // longo da peça, o nível quem diz é a curva medida.
  const pesoTotal = previstas.reduce((t, p) =>
    t + (p.representaFim - p.representaInicio), 0);
  const media = pesoTotal > 0
    ? previstas.reduce((t, p) => t + p.valor *
        (p.representaFim - p.representaInicio), 0) / pesoTotal
    : 0;
  if (!(media > 0)) return null;
  const normalizadas = previstas.map((p) => ({ ...p,
    valor: p.valor * globalMbps / media }));
  // Vinheta com solicitação limitada pelo alvo entrega perto do
  // alvo, não o que entregaria sob a solicitação do conteúdo:
  // a projeção conta o fecho já limitado, para o controle
  // corrigir o conteúdo antes, em vez de subcorrigir contando
  // com a explosão que o limite vai cortar — e fechar abaixo
  // do piso quando ela não vem.
  if (calibracao.vinheta &&
      Number.isFinite(calibracao.vinheta.taxaSolicitadaLimiteBps)) {
    const alvoCalibracao = presetSaida(calibracao.preset)
      .taxaVideoAlvoCalibracaoMbps;
    for (const prevista of normalizadas) {
      if (prevista.tipo === 'vinheta') prevista.valor = alvoCalibracao;
    }
  }
  const mediaTrecho = (inicio, fim) => {
    let soma = 0;
    let peso = 0;
    for (const prevista of normalizadas) {
      const sobreposicao = Math.max(0,
        Math.min(fim, prevista.representaFim) -
        Math.max(inicio, prevista.representaInicio));
      soma += prevista.valor * sobreposicao;
      peso += sobreposicao;
    }
    return peso > 0 ? soma / peso : null;
  };
  return {
    decorridaMbps: mediaTrecho(0, quadrosFeitos),
    restanteMbps: mediaTrecho(quadrosFeitos, totalQuadros),
    globalMbps,
  };
}

// Projeção de fechamento do arquivo inteiro, critério do controle
// de orçamento: bytes já entregues mais o restante na taxa
// esperada amortecida — distribuição da calibragem ancorada no
// acumulado real, acumulado corrigido para a solicitação vigente
// e trecho recente com peso pequeno. Sem calibragem guardada
// (retomada antiga), o acumulado manda com o trecho de sinal.
export function projecaoFechamentoTaxaVideo(estado) {
  const quadrosFeitos = estado && estado.quadrosFeitos;
  const totalQuadros = estado && estado.totalQuadros;
  const bytesFeitos = estado && estado.bytesFeitos;
  if (![quadrosFeitos, totalQuadros, bytesFeitos].every(Number.isFinite) ||
      quadrosFeitos <= 0 || totalQuadros <= quadrosFeitos ||
      bytesFeitos <= 0) {
    return null;
  }
  const expoente = Number.isFinite(estado.expoenteResposta) &&
      estado.expoenteResposta > 0
    ? Math.min(1, Math.max(0.25, estado.expoenteResposta))
    : EXPOENTE_RESPOSTA_PADRAO;
  const acumuladaMbps = bytesFeitos * 8 /
    (quadrosFeitos / QUADROS_POR_SEGUNDO) / 1000000;
  const solicitadaMbps = estado.taxaSolicitadaBps / 1000000;
  const mediaMbps = estado.taxaSolicitadaMediaBps / 1000000;
  const acumuladaNaVigenteMbps = Number.isFinite(solicitadaMbps) &&
      solicitadaMbps > 0 && Number.isFinite(mediaMbps) && mediaMbps > 0
    ? acumuladaMbps * Math.pow(solicitadaMbps / mediaMbps, expoente)
    : acumuladaMbps;
  const trechoMbps = estado.taxaEntregueTrechoMbps;
  const trechoValido = Number.isFinite(trechoMbps) && trechoMbps > 0;
  const distribuicao = distribuicaoCalibracaoTaxaVideo(
    estado.calibracao, quadrosFeitos, totalQuadros,
    estado.taxaSolicitadaBps);
  let taxaEsperadaRestanteMbps;
  let taxaCalibracaoRestanteMbps = null;
  if (distribuicao && distribuicao.restanteMbps > 0) {
    // Âncora no acumulado real: se o aparelho entregou acima do
    // que a calibragem previa para o trecho já feito, o restante
    // previsto sobe junto — com confiança crescente, porque nos
    // primeiros quadros o viés é da cena de abertura, não da peça.
    const viesBruto = distribuicao.decorridaMbps > 0
      ? acumuladaNaVigenteMbps / distribuicao.decorridaMbps : 1;
    const confianca = Math.min(1, quadrosFeitos / 960);
    const vies = 1 + (Math.min(1.5, Math.max(0.65, viesBruto)) - 1) *
      confianca;
    taxaCalibracaoRestanteMbps = distribuicao.restanteMbps * vies;
    const progresso = quadrosFeitos / totalQuadros;
    // A distribuição ancorada manda no restante: é ela que
    // enxerga a mudança de caráter que ainda vem — metade fácil
    // seguida de metade movimentada projeta pelo que vem, não
    // pelo que passou. Acumulado e trecho só ancoram o nível.
    const pesoTrecho = trechoValido ? (progresso < 0.7 ? 0.04 : 0.06) : 0;
    const pesoCalibracao = progresso < 0.7 ? 0.90 : 0.75;
    const pesoAcumulada = 1 - pesoCalibracao - pesoTrecho;
    taxaEsperadaRestanteMbps =
      taxaCalibracaoRestanteMbps * pesoCalibracao +
      acumuladaNaVigenteMbps * pesoAcumulada +
      (trechoValido ? trechoMbps * pesoTrecho : 0);
  } else {
    taxaEsperadaRestanteMbps = trechoValido
      ? acumuladaNaVigenteMbps * 0.75 + trechoMbps * 0.25
      : acumuladaNaVigenteMbps;
  }
  const restantes = totalQuadros - quadrosFeitos;
  const projecaoMbps = (quadrosFeitos * acumuladaMbps +
    restantes * taxaEsperadaRestanteMbps) / totalQuadros;
  return { projecaoMbps, taxaEsperadaRestanteMbps,
    taxaAcumuladaNaVigenteMbps: acumuladaNaVigenteMbps,
    taxaCalibracaoRestanteMbps };
}

// Decisão do controle em cada conferência: histerese em volta da
// faixa, espera para o ajuste anterior assentar, reversão de
// direção só com evidência mais forte e teto de ajustes por peça.
// Desvio acumulado grande fura todas as esperas: projeção bem
// fora da faixa corrige já, porque esperar custaria o fechamento.
export function decisaoAjusteTaxaVideo(estado) {
  const projecaoMbps = estado && estado.projecaoMbps;
  if (!Number.isFinite(projecaoMbps)) {
    return { ajustar: false, severo: false, direcao: 0,
      motivo: 'sem-projecao' };
  }
  // Limiares proporcionais à faixa do preset, lidos da tabela única.
  const preset = presetSaida(estado && estado.preset);
  const severo = projecaoMbps < preset.limiarSeveroBaixoMbps ||
    projecaoMbps > preset.limiarSeveroAltoMbps;
  const direcao = projecaoMbps < preset.taxaVideoAlvoCorrecaoMbps ? 1 : -1;
  if (projecaoMbps >= preset.faixaMortaBaixaMbps &&
      projecaoMbps <= preset.faixaMortaAltaMbps) {
    return { ajustar: false, severo: false, direcao: 0,
      motivo: 'projecao-na-faixa' };
  }
  if (severo) {
    return { ajustar: true, severo: true, direcao,
      motivo: 'desvio-acumulado-grande' };
  }
  const ajustesFeitos = estado.ajustesFeitos || 0;
  if (ajustesFeitos >= 10) {
    return { ajustar: false, severo: false, direcao: 0,
      motivo: 'teto-de-ajustes' };
  }
  const desdeUltimo = Number.isFinite(estado.quadrosDesdeUltimoAjuste)
    ? estado.quadrosDesdeUltimoAjuste : Infinity;
  if (ajustesFeitos > 0 && desdeUltimo < 240) {
    return { ajustar: false, severo: false, direcao: 0,
      motivo: 'aguardando-assentar' };
  }
  if (estado.direcaoUltimoAjuste &&
      direcao !== estado.direcaoUltimoAjuste && desdeUltimo < 480 &&
      !(projecaoMbps < preset.limiarReversaoBaixoMbps ||
        projecaoMbps > preset.limiarReversaoAltoMbps)) {
    return { ajustar: false, severo: false, direcao: 0,
      motivo: 'reversao-sem-evidencia' };
  }
  const restantes = estado.totalQuadros - estado.quadrosFeitos;
  // No fecho, subir pelo piso já não muda o arquivo e só força
  // quadro-chave; baixar pelo teto continua valendo, porque
  // passar de 12 não tem desfazer.
  if (Number.isFinite(restantes) && restantes <= 240 &&
      projecaoMbps < preset.taxaVideoAlvoCorrecaoMbps &&
      !(projecaoMbps < preset.limiarFechoBaixoMbps)) {
    return { ajustar: false, severo: false, direcao: 0,
      motivo: 'fecho-da-peca' };
  }
  return { ajustar: true, severo: false, direcao,
    motivo: 'projecao-fora-da-faixa' };
}

// Nova solicitação a partir do orçamento: a taxa que o restante
// precisa entregar para fechar no alvo, comparada com a taxa
// esperada amortecida do restante, corrigida pela curva de
// resposta deste conteúdo com ganho parcial — corrigir tudo de
// uma vez, sobre uma previsão, foi o que fez o controle oscilar;
// o controle seguinte confere o byte real e corrige o resíduo.
// Desvio grande cedo mantém o passo largo; depois dos primeiros
// controles o passo encolhe, e perto do fecho volta a crescer,
// porque restam poucas conferências para desfazer o erro.
export function taxaVideoSolicitadaAjustada(estado) {
  const atual = estado && estado.taxaSolicitadaTrechoBps;
  const quadrosTrecho = estado && estado.quadrosTrecho;
  const bytesTrecho = estado && estado.bytesTrecho;
  const quadrosFeitos = estado && estado.quadrosFeitos;
  const totalQuadros = estado && estado.totalQuadros;
  const bytesFeitos = estado && estado.bytesVideoFeitos;
  if (![atual, quadrosTrecho, bytesTrecho, quadrosFeitos,
        totalQuadros, bytesFeitos].every(Number.isFinite) ||
      atual <= 0 || quadrosTrecho <= 0 || bytesTrecho <= 0 ||
      totalQuadros <= quadrosFeitos) {
    return atual;
  }
  const expoente = Number.isFinite(estado.expoenteResposta) &&
      estado.expoenteResposta > 0
    ? Math.min(1, Math.max(0.25, estado.expoenteResposta))
    : EXPOENTE_RESPOSTA_PADRAO;
  const entregueTrechoMbps =
    bytesTrecho * 8 / (quadrosTrecho / QUADROS_POR_SEGUNDO) / 1000000;
  const mediaSolicitada = estado.taxaSolicitadaMediaBps;
  const acumuladaMbps = bytesFeitos * 8 /
    (quadrosFeitos / QUADROS_POR_SEGUNDO) / 1000000;
  const acumuladaNaVigenteMbps = Number.isFinite(mediaSolicitada) &&
      mediaSolicitada > 0
    ? acumuladaMbps * Math.pow(atual / mediaSolicitada, expoente)
    : entregueTrechoMbps;
  const entregueAgoraMbps = Number.isFinite(
        estado.taxaEsperadaRestanteMbps) &&
      estado.taxaEsperadaRestanteMbps > 0
    ? estado.taxaEsperadaRestanteMbps
    : acumuladaNaVigenteMbps * 0.75 + entregueTrechoMbps * 0.25;
  const preset = presetSaida(estado.preset);
  const restantes = totalQuadros - quadrosFeitos;
  const orcamentoBytes = preset.taxaVideoAlvoCorrecaoMbps * 1000000 / 8 *
    (totalQuadros / QUADROS_POR_SEGUNDO) - bytesFeitos;
  const necessariaMbps = Math.min(preset.necessariaMaximaMbps,
    Math.max(preset.necessariaMinimaMbps,
      orcamentoBytes * 8 / (restantes / QUADROS_POR_SEGUNDO) / 1000000));
  if (!(entregueAgoraMbps > 0) ||
      Math.abs(necessariaMbps / entregueAgoraMbps - 1) < 0.06) {
    return atual;
  }
  const razao = necessariaMbps / entregueAgoraMbps;
  const projecaoMbps = estado.projecaoMbps;
  const severo = (Number.isFinite(projecaoMbps) &&
      (projecaoMbps < preset.limiarSeveroBaixoMbps ||
        projecaoMbps > preset.limiarSeveroAltoMbps)) ||
    razao > 1.45 || razao < 0.68;
  const ajustesFeitos = estado.ajustesFeitos || 0;
  const progresso = quadrosFeitos / totalQuadros;
  // Subida tardia contida: com menos de um quarto da peça
  // restante, subir forte já não distribui qualidade, só empurra
  // a solicitação para o trecho final — nas amostras da 0.7.4 o
  // controle subiu até 43,6 e 77,8 Mbps pedidos no fecho e a
  // vinheta, quadro cheio movimentado, entregou 20,3 e 49,6
  // Mbps, resgatando uma peça do piso e colando a outra no
  // teto. Só a projeção muito abaixo do piso — já contando a
  // vinheta medida na distribuição — mantém passo largo tardio.
  // Baixar pelo teto segue largo até o fecho, porque passar de
  // 12 não tem desfazer.
  const subidaTardia = razao > 1 && progresso >= 0.75;
  const projecaoMuitoAbaixoDoPiso = Number.isFinite(projecaoMbps) &&
    projecaoMbps < preset.limiarSeveroBaixoMbps;
  let ganho = severo ? 0.9
    : quadrosFeitos <= 240 ? 0.65
    : progresso >= 0.75 ? 0.75
    : 0.5;
  if (subidaTardia && !projecaoMuitoAbaixoDoPiso) {
    ganho = Math.min(ganho, 0.35);
  }
  if (!severo && ajustesFeitos >= 3) ganho *= 0.8;
  let tetoSubida;
  let tetoDescida;
  if (subidaTardia && !projecaoMuitoAbaixoDoPiso) {
    tetoSubida = 1.12; tetoDescida = 0.72;
  } else if (severo) {
    tetoSubida = 1.65; tetoDescida = 0.60;
  } else if (quadrosFeitos <= 240) {
    tetoSubida = 1.5; tetoDescida = 0.62;
  } else if (progresso >= 0.75) {
    tetoSubida = 1.35; tetoDescida = 0.72;
  } else if (ajustesFeitos < 2) {
    tetoSubida = 1.28; tetoDescida = 0.78;
  } else if (ajustesFeitos < 4) {
    tetoSubida = 1.2; tetoDescida = 0.83;
  } else {
    tetoSubida = 1.14; tetoDescida = 0.88;
  }
  const fatorPedido = Math.min(tetoSubida, Math.max(tetoDescida,
    Math.pow(razao, ganho / expoente)));
  const ajustadaMbps = Math.min(preset.solicitacaoMaximaMbps,
    Math.max(preset.solicitacaoMinimaMbps,
      atual / 1000000 * fatorPedido));
  return Math.round(ajustadaMbps * 10) * 100000;
}

// Faixa da vinheta de encerramento na linha do tempo, quando ela
// fecha a peça: é o trecho que a calibragem precisa medir e cuja
// solicitação fica limitada pelo alvo. Sem camada de vinheta
// fechando a peça — fecho falado, peça truncada antes dela —
// não há faixa e o comportamento é o de sempre.
export function faixaVinhetaDaLinha(linha, totalQuadros) {
  const camadas = linha && Array.isArray(linha.camadas)
    ? linha.camadas : [];
  const vinhetas = camadas
    .filter((camada) => camada.tipo === 'vinheta' &&
      inteiro(camada.inicio_quadro) && inteiro(camada.fim_quadro) &&
      camada.inicio_quadro < camada.fim_quadro)
    .sort((a, b) => b.inicio_quadro - a.inicio_quadro);
  if (!vinhetas.length || !Number.isFinite(totalQuadros) ||
      totalQuadros <= 0) {
    return null;
  }
  const camada = vinhetas[0];
  const inicioQuadro = Math.max(0, camada.inicio_quadro);
  const fimQuadro = Math.min(totalQuadros, camada.fim_quadro);
  if (inicioQuadro >= fimQuadro || fimQuadro < totalQuadros - 1) {
    return null;
  }
  return { inicioQuadro, fimQuadro, quadros: fimQuadro - inicioQuadro,
    id: camada.id || null, arquivo: camada.arquivo || null };
}

// Janelas da pré-renderização de calibragem: a primeira janela é
// ancorada no início da peça, para a curva enxergar a abertura —
// no relatório da 0.7.3 a primeira janela começava no quadro 286
// e a cena de abertura, a mais complexa da peça, nunca era
// medida: a calibragem pediu 45,8 Mbps, os primeiros 840 quadros
// entregaram 14,95 Mbps acumulados e o restante 10,10, com a
// qualidade desigual entre abertura e fecho. Havendo vinheta
// fechando a peça, uma das oito janelas cai dentro dela e
// representa exatamente os quadros dela: nas três amostras da
// 0.7.4 nenhuma janela caía na vinheta, a curva e a distribuição
// não enxergavam o trecho que mais entrega bytes por segundo, o
// controle subia a solicitação no fecho atrás do déficit
// acumulado e a vinheta entregava 20,3 e 49,6 Mbps — uma peça
// resgatada do piso por ela, outra colada no teto a 11,986. As
// demais janelas seguem centradas em fatias iguais da narração,
// cada uma declarando o trecho que representa, para a amostra
// enxergar o conteúdo todo na proporção em que ele aparece: a
// vinheta pesa na curva e na distribuição o que pesa na peça,
// 150 quadros sobre o total. Peça curta amostra o que existe,
// sem repetir quadro.
export function janelasCalibracaoTaxaVideo(totalQuadros, vinheta = null) {
  if (!Number.isFinite(totalQuadros) || totalQuadros <= 0) return [];
  const porJanela = Math.min(CALIBRACAO_QUADROS_POR_JANELA, totalQuadros);
  const vinhetaValida = vinheta &&
    Number.isFinite(vinheta.inicioQuadro) &&
    Number.isFinite(vinheta.fimQuadro) &&
    vinheta.fimQuadro - vinheta.inicioQuadro >= 12 &&
    vinheta.inicioQuadro >= (CALIBRACAO_JANELAS - 1) * porJanela &&
    vinheta.fimQuadro >= totalQuadros - 1 &&
    vinheta.inicioQuadro < totalQuadros;
  if (vinhetaValida) {
    const fimConteudo = Math.min(totalQuadros, vinheta.inicioQuadro);
    const janelasConteudo = CALIBRACAO_JANELAS - 1;
    const janelas = [];
    for (let i = 0; i < janelasConteudo; i++) {
      const inicio = i === 0 ? 0
        : Math.min(fimConteudo - porJanela, Math.max(0,
            Math.round((i + 0.5) * fimConteudo / janelasConteudo -
              porJanela / 2)));
      janelas.push({ inicio, quadros: porJanela, tipo: 'conteudo',
        representaInicio: Math.round(i * fimConteudo / janelasConteudo),
        representaFim: Math.round(
          (i + 1) * fimConteudo / janelasConteudo) });
    }
    const quadrosVinheta = Math.min(porJanela,
      vinheta.fimQuadro - vinheta.inicioQuadro);
    janelas.push({
      inicio: vinheta.inicioQuadro + Math.floor(
        (vinheta.fimQuadro - vinheta.inicioQuadro - quadrosVinheta) / 2),
      quadros: quadrosVinheta, tipo: 'vinheta',
      representaInicio: vinheta.inicioQuadro,
      representaFim: Math.min(totalQuadros, vinheta.fimQuadro) });
    return janelas;
  }
  const janelas = Math.min(CALIBRACAO_JANELAS,
    Math.max(1, Math.floor(totalQuadros / porJanela)));
  const inicios = [];
  for (let i = 0; i < janelas; i++) {
    const inicio = i === 0 ? 0
      : Math.min(totalQuadros - porJanela, Math.max(0,
          Math.round((i + 0.5) * totalQuadros / janelas -
            porJanela / 2)));
    if (!inicios.includes(inicio)) inicios.push(inicio);
  }
  return inicios.map((inicio, i) => ({ inicio, quadros: porJanela,
    tipo: 'conteudo',
    representaInicio: Math.round(i * totalQuadros / inicios.length),
    representaFim: Math.round((i + 1) * totalQuadros / inicios.length) }));
}


// Entrega equivalente de uma janela no ritmo de quadro-chave da
// peça, generalizada para qualquer número de quadros e de chaves:
// a chave média conta uma vez a cada sessenta quadros e o quadro
// comum médio conta o restante. Para vinte e quatro quadros e uma
// chave, é algebricamente a correção vigente; para dezesseis
// quadros, ou para a janela estendida com duas chaves, mantém o
// mesmo alvo de estimativa sem viés de janela curta.
export function entregaJanelaCalibracao(bytes, bytesChave, quadros,
    nChaves = 1) {
  if (![bytes, quadros].every(Number.isFinite) || bytes <= 0 ||
      quadros <= 0) return 0;
  const chaves = Number.isFinite(nChaves) && nChaves > 0
    ? Math.min(nChaves, quadros) : 1;
  const chave = Number.isFinite(bytesChave) && bytesChave > 0 &&
      bytesChave < bytes ? bytesChave : 0;
  if (!chave || quadros <= chaves) return bytes;
  const chaveMedia = chave / chaves;
  const comumMedio = (bytes - chave) / (quadros - chaves);
  return (chaveMedia / 60 + comumMedio * 23 / 24) * quadros;
}

function estatisticaCalibracao(valores) {
  const limpos = valores.filter(Number.isFinite);
  if (!limpos.length) return { media: 0, desvio: 0, cv: Infinity,
    minimo: 0, maximo: 0 };
  const media = limpos.reduce((t, v) => t + v, 0) / limpos.length;
  const desvio = Math.sqrt(limpos.reduce((t, v) =>
    t + (v - media) ** 2, 0) / limpos.length);
  return { media, desvio, cv: media > 0 ? desvio / media : Infinity,
    minimo: Math.min(...limpos), maximo: Math.max(...limpos) };
}

// Decisão pura da parada antecipada: todos os critérios precisam
// passar; cada falha entra nomeada em motivos e a calibragem
// estende até a amostra completa. Estabilidade matemática sozinha
// não basta: estrutura, representatividade temporal, heterogeneidade
// entre janelas, volatilidade dentro da janela e fração de chave
// também governam.
export function decidirParadaCalibracaoAdaptativa(janelasDetalhe,
    taxasSolicitadasBps, preset = null) {
  const escolhido = presetSaida(preset);
  const motivos = [];
  const janelas = Array.isArray(janelasDetalhe) ? janelasDetalhe : [];
  const conteudo = janelas.filter((j) => j.tipo !== 'vinheta');
  const vinheta = janelas.find((j) => j.tipo === 'vinheta') || null;
  if (janelas.length !== CALIBRACAO_JANELAS || !conteudo.length ||
      conteudo[0].inicio !== 0) motivos.push('estrutura-incompleta');
  if (conteudo.some((j) => j.quadros !== CALIBRACAO_QUADROS_INICIAIS) ||
      (vinheta && vinheta.quadros !== CALIBRACAO_QUADROS_POR_JANELA)) {
    motivos.push('amostra-inicial-divergente');
  }
  const taxas = Array.isArray(taxasSolicitadasBps)
    ? taxasSolicitadasBps : escolhido.calibracaoTaxasSolicitadasBps;
  const razaoPedidos = taxas[taxas.length - 1] / taxas[0];
  const entrega = (j, i) => entregaJanelaCalibracao(j.bytes[i],
    j.bytesChave && j.bytesChave[i], j.quadros, j.nChaves || 1) * 8 /
    (j.quadros / QUADROS_POR_SEGUNDO) / 1000000;
  const expoenteDe = (lista) => {
    let baixo = 0; let alto = 0; let peso = 0;
    for (const j of lista) {
      const representa = Math.max(0,
        (j.representaFim || 0) - (j.representaInicio || 0)) || j.quadros;
      baixo += entrega(j, 0) * representa;
      alto += entrega(j, j.bytes.length - 1) * representa;
      peso += representa;
    }
    if (!(baixo > 0) || !(alto > 0) || !(razaoPedidos > 1)) return NaN;
    return Math.log((alto / peso) / (baixo / peso)) /
      Math.log(razaoPedidos);
  };
  const solicitacaoDe = (lista) => {
    let baixo = 0; let peso = 0;
    for (const j of lista) {
      const representa = Math.max(0,
        (j.representaFim || 0) - (j.representaInicio || 0)) || j.quadros;
      baixo += entrega(j, 0) * representa; peso += representa;
    }
    const expoente = expoenteDe(lista);
    if (!(baixo > 0) || !(peso > 0) || !(expoente > 0)) return NaN;
    return taxas[0] / 1000000 * Math.pow(
      escolhido.taxaVideoAlvoCalibracaoMbps / (baixo / peso),
      1 / Math.min(1, Math.max(0.25, expoente)));
  };
  const expoenteBruto = expoenteDe(janelas);
  if (!(expoenteBruto >= 0.72 && expoenteBruto <= 1.05)) {
    motivos.push('expoente-fora-da-faixa');
  }
  const solicitacao = solicitacaoDe(janelas);
  if (!(solicitacao >= escolhido.solicitacaoMinimaMbps * 1.05 &&
      solicitacao <= escolhido.solicitacaoMaximaMbps * 0.95)) {
    motivos.push('solicitacao-na-margem');
  }
  const entregasBaixas = conteudo.map((j) => entrega(j, 0));
  const heterogeneidade = estatisticaCalibracao(entregasBaixas);
  if (!(heterogeneidade.cv <= 0.30) ||
      !(heterogeneidade.maximo / heterogeneidade.minimo <= 2.2)) {
    motivos.push('conteudo-heterogeneo');
  }
  const expoentesJanela = conteudo.map((j) => expoenteDe([j]));
  const dispersaoExpoente = estatisticaCalibracao(expoentesJanela);
  if (!(dispersaoExpoente.desvio <= 0.12) ||
      !(dispersaoExpoente.maximo - dispersaoExpoente.minimo <= 0.45) ||
      expoentesJanela.some((e) => !(e >= 0.20 && e <= 1.15))) {
    motivos.push('expoente-instavel-entre-janelas');
  }
  const pares = conteudo.filter((_, i) => i % 2 === 0);
  const impares = conteudo.filter((_, i) => i % 2 === 1);
  const metade = Math.ceil(conteudo.length / 2);
  const diferenca = (a, b) => {
    const sa = solicitacaoDe(a); const sb = solicitacaoDe(b);
    return sa > 0 && sb > 0 ? Math.abs(sa - sb) / ((sa + sb) / 2) : Infinity;
  };
  const diferencaParImpar = diferenca(pares, impares);
  const diferencaMetades = diferenca(conteudo.slice(0, metade),
    conteudo.slice(metade));
  if (!(diferencaParImpar <= 0.08)) motivos.push('subconjuntos-divergentes');
  if (!(diferencaMetades <= 0.10)) motivos.push('metades-divergentes');
  const quadrosP = conteudo.flatMap((j) =>
    Array.isArray(j.bytesQuadrosComuns) ? j.bytesQuadrosComuns : []);
  const volatilidade = estatisticaCalibracao(quadrosP);
  if (quadrosP.length < conteudo.length * 8 ||
      !(volatilidade.cv <= 0.22)) {
    motivos.push('volatilidade-dentro-da-janela');
  }
  let primeiros = []; let ultimos = [];
  for (const j of conteudo) {
    const lista = Array.isArray(j.bytesQuadrosComuns)
      ? j.bytesQuadrosComuns : [];
    primeiros.push(...lista.slice(0, 3));
    ultimos.push(...lista.slice(-4));
  }
  const mediaPrimeiros = estatisticaCalibracao(primeiros).media;
  const mediaUltimos = estatisticaCalibracao(ultimos).media;
  const tendencia = mediaPrimeiros > 0
    ? mediaUltimos / mediaPrimeiros : Infinity;
  if (!(tendencia >= 0.94 && tendencia <= 1.06)) {
    motivos.push('tendencia-dentro-da-janela');
  }
  let fracaoChaveMaxima = 0;
  for (const j of janelas) {
    for (let i = 0; i < j.bytes.length; i++) {
      const fracao = j.bytes[i] > 0
        ? (j.bytesChave[i] || 0) / j.bytes[i] : 1;
      fracaoChaveMaxima = Math.max(fracaoChaveMaxima, fracao);
      if (fracao > 0.65) motivos.push('quadro-chave-dominante');
    }
  }
  if (vinheta) {
    const expoenteVinheta = expoenteDe([vinheta]);
    if (!(expoenteVinheta >= 0.72 && expoenteVinheta <= 1.05)) {
      motivos.push('vinheta-fora-da-faixa');
    }
  }
  const motivosUnicos = [...new Set(motivos)];
  return { pararCedo: motivosUnicos.length === 0,
    motivos: motivosUnicos,
    criterios: {
      expoenteBruto: Number.isFinite(expoenteBruto)
        ? Number(expoenteBruto.toFixed(4)) : null,
      solicitacaoMbps: Number.isFinite(solicitacao)
        ? Number(solicitacao.toFixed(3)) : null,
      cvConteudo: Number(heterogeneidade.cv.toFixed(4)),
      desvioExpoenteJanelas: Number(dispersaoExpoente.desvio.toFixed(4)),
      diferencaParImpar: Number(diferencaParImpar.toFixed(4)),
      diferencaMetades: Number(diferencaMetades.toFixed(4)),
      cvQuadrosComuns: Number(volatilidade.cv.toFixed(4)),
      tendenciaQuadrosComuns: Number(tendencia.toFixed(4)),
      fracaoChaveMaxima: Number(fracaoChaveMaxima.toFixed(4)),
    } };
}

// Solicitação da vinheta limitada pelo alvo: dos dois pontos
// medidos dentro dela sai a curva dela, e dela a solicitação que
// entrega perto do alvo da calibragem — independente do déficit
// ou do excedente acumulado, que o controle corrige antes, com
// a projeção já contando quanto a vinheta vai entregar. É o que
// impede o fecho de explodir sob solicitação subida no trecho
// final nem de depender da vinheta para resgatar o piso. O piso
// da solicitação aqui é menor que o do conteúdo: vinheta que
// entrega muito sob pedido baixo precisa pedir pouco para
// entregar o alvo, e limitar é justamente o trabalho dela.
export function taxaSolicitadaVinhetaDaCalibracao(janelaDetalhe,
    taxasSolicitadasBps = null, preset = null) {
  const escolhido = presetSaida(preset);
  if (!taxasSolicitadasBps) {
    taxasSolicitadasBps = escolhido.calibracaoTaxasSolicitadasBps;
  }
  const bytes = janelaDetalhe && janelaDetalhe.bytes;
  const quadros = janelaDetalhe && janelaDetalhe.quadros;
  if (!Array.isArray(bytes) || bytes.length < 2 ||
      !Number.isFinite(quadros) || quadros <= 0 ||
      !Array.isArray(taxasSolicitadasBps) ||
      taxasSolicitadasBps.length < 2) {
    return null;
  }
  const pontos = bytes.map((total, i) => {
    const chave = janelaDetalhe.bytesChave &&
      janelaDetalhe.bytesChave[i];
    const equivalentes = entregaJanelaCalibracao(total, chave,
      quadros, janelaDetalhe.nChaves || 1);
    return { solicitadaMbps: taxasSolicitadasBps[i] / 1000000,
      entregueMbps: equivalentes * 8 /
        (quadros / QUADROS_POR_SEGUNDO) / 1000000 };
  }).filter((ponto) => ponto.solicitadaMbps > 0 &&
    ponto.entregueMbps > 0)
    .sort((a, b) => a.solicitadaMbps - b.solicitadaMbps);
  if (pontos.length < 2) return null;
  const [baixo, alto] = [pontos[0], pontos[pontos.length - 1]];
  if (alto.solicitadaMbps <= baixo.solicitadaMbps) return null;
  const expoente = Math.min(1, Math.max(0.25,
    Math.log(alto.entregueMbps / baixo.entregueMbps) /
    Math.log(alto.solicitadaMbps / baixo.solicitadaMbps)));
  const solicitadaMbps = Math.min(escolhido.solicitacaoMaximaMbps,
    Math.max(escolhido.solicitacaoVinhetaMinimaMbps,
      baixo.solicitadaMbps *
      Math.pow(escolhido.taxaVideoAlvoCalibracaoMbps /
        baixo.entregueMbps, 1 / expoente)));
  return {
    taxaSolicitadaLimiteBps: Math.round(solicitadaMbps * 10) * 100000,
    expoenteResposta: Number(expoente.toFixed(4)),
    medicoes: pontos.map((ponto) => ({
      taxaSolicitadaBps: Math.round(ponto.solicitadaMbps * 1000000),
      taxaEntregueMbps: Number(ponto.entregueMbps.toFixed(3)) })),
  };
}

// Curva de resposta deste conteúdo, dos dois pontos medidos na
// pré-renderização em resolução cheia: entrega = a × pedido^b.
// O expoente b mede a saturação — b perto de 1, a entrega acompanha
// o pedido; b perto de 0,3, o conteúdo já entregou quase tudo que
// tem e pedir mais rende pouco. A solicitação que entrega o alvo
// sai da curva invertida, entre 12 e 80 Mbps. Os bytes de
// quadro-chave da amostra são corrigidos para o ritmo da peça —
// na amostra cada janela abre com quadro-chave (1 em 36), na peça
// o quadro-chave vem a cada 60 —, para a amostra não superestimar
// a entrega de conteúdo fácil, onde o quadro-chave pesa mais.
export function taxaSolicitadaDaCalibracao(medicao) {
  const medicoes = medicao && medicao.medicoes;
  if (!Array.isArray(medicoes) || medicoes.length < 2) return null;
  const pontos = [];
  for (const m of medicoes) {
    const bytes = m && m.bytesCalibracao;
    const quadros = m && m.quadrosCalibracao;
    const solicitada = m && m.taxaSolicitadaCalibracaoBps;
    if (![bytes, quadros, solicitada].every(Number.isFinite) ||
        bytes <= 0 || quadros <= 0 || solicitada <= 0) return null;
    const bytesChave = Number.isFinite(m.bytesQuadroChave) &&
        m.bytesQuadroChave > 0 && m.bytesQuadroChave < bytes
      ? m.bytesQuadroChave : 0;
    const janelas = Number.isFinite(m.janelas) && m.janelas > 0
      ? m.janelas : 1;
    // Bytes equivalentes no ritmo de quadro-chave da peça: o
    // quadro-chave da amostra conta 24/60 do que contaria se cada
    // janela fosse um trecho contínuo da peça.
    const porJanela = quadros / janelas;
    const bytesEquivalentes = bytesChave > 0 && porJanela > 1
      ? (bytes - bytesChave) +
        bytesChave * Math.min(1, porJanela / 60)
      : bytes;
    const entregueMbps = bytesEquivalentes * 8 /
      (quadros / QUADROS_POR_SEGUNDO) / 1000000;
    pontos.push({ solicitadaMbps: solicitada / 1000000, entregueMbps });
  }
  pontos.sort((a, b) => a.solicitadaMbps - b.solicitadaMbps);
  const [baixo, alto] = [pontos[0], pontos[pontos.length - 1]];
  if (!(baixo.entregueMbps > 0) || !(alto.entregueMbps > 0) ||
      alto.solicitadaMbps <= baixo.solicitadaMbps) return null;
  const expoente = Math.min(1, Math.max(0.25,
    Math.log(alto.entregueMbps / baixo.entregueMbps) /
    Math.log(alto.solicitadaMbps / baixo.solicitadaMbps)));
  const preset = presetSaida(medicao.preset);
  const solicitadaMbps = Math.min(preset.solicitacaoMaximaMbps,
    Math.max(preset.solicitacaoMinimaMbps,
      baixo.solicitadaMbps *
      Math.pow(preset.taxaVideoAlvoCalibracaoMbps / baixo.entregueMbps,
        1 / expoente)));
  return {
    preset: preset.id,
    taxaSolicitadaBps: Math.round(solicitadaMbps * 10) * 100000,
    expoenteResposta: Number(expoente.toFixed(4)),
    medicoes: pontos.map((p) => ({
      taxaSolicitadaBps: Math.round(p.solicitadaMbps * 1000000),
      taxaEntregueMbps: Number(p.entregueMbps.toFixed(3)) })),
  };
}

// Pré-renderização de calibragem: desenha as janelas reais da peça
// na resolução do preset escolhido — a resolução da entrega, sem
// tradução entre resoluções — uma única vez, e codifica os mesmos
// quadros nas duas solicitações do preset que cercam a faixa dele,
// contando os bytes entregues em
// cada uma, com os de quadro-chave separados. Nada é gravado: o
// resultado é a curva de resposta deste conteúdo, da qual nasce a
// solicitação da renderização completa. O progresso avança quadro
// a quadro da amostra, para a tela mostrar a calibragem
// acontecendo, sem o vídeo aparecer.
async function calibrarTaxaVideoPreRenderizacao(opcoes) {
  const { renderizador, totalQuadros, sinal, aoProgressoCalibracao } = opcoes;
  const inicioCalibracaoInstrumentacao = performance.now();
  const temposCalibracao = { sondagensMs: 0, desenhoMs: 0,
    codificacaoMs: 0, esperaFilaMs: 0, fechoMs: 0, quadrosAmostra: 0,
    codificacoes: 0, filaMaxima: 0, filaSomaAmostras: 0,
    filaAmostras: 0 };
  const concluirInstrumentacaoCalibracao = () => {
    if (!opcoes.aoInstrumentacaoCalibracao) return;
    const paredeMs = performance.now() - inicioCalibracaoInstrumentacao;
    const soma = temposCalibracao.sondagensMs + temposCalibracao.desenhoMs +
      temposCalibracao.codificacaoMs + temposCalibracao.esperaFilaMs +
      temposCalibracao.fechoMs;
    try {
      opcoes.aoInstrumentacaoCalibracao({
        paredeMs: Math.round(paredeMs),
        sondagensMs: Math.round(temposCalibracao.sondagensMs),
        desenhoMs: Math.round(temposCalibracao.desenhoMs),
        codificacaoMs: Math.round(temposCalibracao.codificacaoMs),
        esperaFilaMs: Math.round(temposCalibracao.esperaFilaMs),
        fechoMs: Math.round(temposCalibracao.fechoMs),
        outroMs: Math.max(0, Math.round(paredeMs - soma)),
        quadrosAmostra: temposCalibracao.quadrosAmostra,
        codificacoes: temposCalibracao.codificacoes,
        filaMaxima: temposCalibracao.filaMaxima,
        filaMedia: temposCalibracao.filaAmostras
          ? Number((temposCalibracao.filaSomaAmostras /
            temposCalibracao.filaAmostras).toFixed(2)) : null,
        filaAmostras: temposCalibracao.filaAmostras,
      });
    } catch (_) { /* instrumentação nunca interrompe a calibragem */ }
  };
  const preset = presetSaida(opcoes.preset);
  const vinheta = faixaVinhetaDaLinha(
    renderizador && renderizador.pacote && renderizador.pacote.linha,
    totalQuadros);
  const janelas = janelasCalibracaoTaxaVideo(totalQuadros, vinheta);
  const totalCompleto = janelas.reduce((t, j) => t + j.quadros, 0);
  // Adaptativo somente com as oito janelas completas: peça curta
  // usa a amostra de sempre, sem economia que pague o risco.
  const adaptativaAplicavel = janelas.length === CALIBRACAO_JANELAS &&
    janelas.every((j) => j.quadros === CALIBRACAO_QUADROS_POR_JANELA);
  const quadrosIniciais = janelas.map((j) => adaptativaAplicavel &&
      j.tipo !== 'vinheta' ? CALIBRACAO_QUADROS_INICIAIS : j.quadros);
  const totalInicial = quadrosIniciais.reduce((t, q) => t + q, 0);
  let totalAmostra = totalInicial;
  const adaptativa = { identificacao:
      IDENTIFICACAO_ETAPA5_CALIBRAGEM_ADAPTATIVA,
    aplicavel: adaptativaAplicavel, quadrosInicial: totalInicial,
    quadrosFinal: totalInicial, parouCedo: false, estendeu: false,
    motivos: adaptativaAplicavel ? [] : ['amostra-completa-sem-adaptativo'],
    criterios: null, decisaoMs: 0, esperaDecisaoMs: 0 };
  const segmentos = []; // {janela, inicio, quadros} na ordem do fluxo
  const nChavesPorJanela = janelas.map(() => 0);
  if (!totalAmostra) { concluirInstrumentacaoCalibracao(); return null; }
  const inicioSondagensCalibracao = performance.now();
  const sondagens = await Promise.all(
    preset.calibracaoTaxasSolicitadasBps.map((taxa) => sondarConfiguracao(
      typeof VideoEncoder !== 'undefined' ? VideoEncoder : undefined,
      configuracoesVideoCandidatas(taxa, preset),
      `calibragem da taxa de vídeo em ${preset.nome}`,
      `H.264 ${preset.largura} × ${preset.altura} para medir a ` +
        'resposta deste conteúdo à taxa solicitada',
      preset.id === '4k' ? 'renderizar em Full HD' : ROTA_SERVIDOR,
      opcoes.aoSondagem)));
  temposCalibracao.sondagensMs =
    performance.now() - inicioSondagensCalibracao;
  let erroCalibracao = null;
  const medidores = sondagens.map((config) => {
    const medidor = { config, bytes: 0, bytesChave: 0, quadros: 0,
      bytesPorJanela: janelas.map(() => 0),
      bytesChavePorJanela: janelas.map(() => 0),
      bytesQuadrosComunsPorJanela: janelas.map(() => []),
      codificador: null };
    medidor.codificador = new VideoEncoder({
      output: (chunk) => {
        medidor.bytes += chunk.byteLength;
        medidor.quadros++;
        if (chunk.type === 'key') medidor.bytesChave += chunk.byteLength;
        const indiceAmostra = Math.round(
          chunk.timestamp * QUADROS_POR_SEGUNDO / 1000000);
        let acumulado = 0;
        for (const segmento of segmentos) {
          acumulado += segmento.quadros;
          if (indiceAmostra < acumulado) {
            const j = segmento.janela;
            medidor.bytesPorJanela[j] += chunk.byteLength;
            if (chunk.type === 'key') {
              medidor.bytesChavePorJanela[j] += chunk.byteLength;
            } else if (medidor === medidores[0]) {
              medidor.bytesQuadrosComunsPorJanela[j]
                .push(chunk.byteLength);
            }
            break;
          }
        }
      },
      error: (erro) => { erroCalibracao = erroCalibracao || erro; },
    });
    return medidor;
  });
  const canvas = typeof OffscreenCanvas !== 'undefined'
    ? new OffscreenCanvas(preset.largura, preset.altura)
    : document.createElement('canvas');
  canvas.width = preset.largura; canvas.height = preset.altura;
  const ctx = canvas.getContext('2d');
  let feitos = 0;
  try {
    for (const medidor of medidores) {
      medidor.codificador.configure(medidor.config);
    }
    const alimentarSegmento = async (indiceJanela, inicio, quadros) => {
      const janela = janelas[indiceJanela];
      segmentos.push({ janela: indiceJanela, quadros });
      nChavesPorJanela[indiceJanela]++;
      for (let i = 0; i < quadros; i++) {
        if (sinal && sinal.cancelado) throw new ErroCancelamento();
        if (erroCalibracao) throw erroCalibracao;
        if (ctx && ctx.setTransform) ctx.setTransform(1, 0, 0, 1, 0, 0);
        const inicioDesenhoCalibracao = performance.now();
        const direto = renderizador.quadroDireto
          ? await renderizador.quadroDireto(inicio + i, preset)
          : null;
        if (!direto) {
          await renderizador.desenhar(ctx, inicio + i, preset);
        }
        temposCalibracao.desenhoMs +=
          performance.now() - inicioDesenhoCalibracao;
        const inicioCodificacaoCalibracao = performance.now();
        const quadroVideo = direto
          ? new VideoFrame(direto, {
              timestamp: Math.round(feitos * 1000000 / QUADROS_POR_SEGUNDO),
              duration: Math.round(1000000 / QUADROS_POR_SEGUNDO),
            })
          : new VideoFrame(canvas, {
              timestamp: Math.round(feitos * 1000000 / QUADROS_POR_SEGUNDO),
              duration: Math.round(1000000 / QUADROS_POR_SEGUNDO),
              alpha: 'discard',
            });
        try {
          for (const medidor of medidores) {
            // Cada segmento abre com quadro-chave: o quadro
            // anterior no fluxo é de outra janela, e sem chave o
            // resíduo seria de outra cena.
            medidor.codificador.encode(quadroVideo, { keyFrame: i === 0 });
            temposCalibracao.codificacoes++;
            const fila = medidor.codificador.encodeQueueSize || 0;
            temposCalibracao.filaMaxima =
              Math.max(temposCalibracao.filaMaxima, fila);
            temposCalibracao.filaSomaAmostras += fila;
            temposCalibracao.filaAmostras++;
          }
        } finally {
          quadroVideo.close();
        }
        temposCalibracao.codificacaoMs +=
          performance.now() - inicioCodificacaoCalibracao;
        feitos++;
        temposCalibracao.quadrosAmostra = feitos;
        if (aoProgressoCalibracao) {
          aoProgressoCalibracao(feitos, totalAmostra);
        }
        for (const medidor of medidores) {
          const inicioEsperaCalibracao = performance.now();
          await aguardarFila(medidor.codificador, 6, sinal);
          temposCalibracao.esperaFilaMs +=
            performance.now() - inicioEsperaCalibracao;
        }
      }
    };
    for (let j = 0; j < janelas.length; j++) {
      await alimentarSegmento(j, janelas[j].inicio, quadrosIniciais[j]);
    }
    if (adaptativaAplicavel) {
      // Drena as saídas antes de decidir, com teto declarado: se
      // não drenarem, estende sem decidir — dúvida sempre estende.
      const inicioDecisao = performance.now();
      const limiteDreno = inicioDecisao + 2000;
      while (medidores.some((m) => m.quadros < feitos) &&
          performance.now() < limiteDreno && !erroCalibracao) {
        if (sinal && sinal.cancelado) throw new ErroCancelamento();
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
      adaptativa.esperaDecisaoMs =
        Math.round(performance.now() - inicioDecisao);
      let decisao = null;
      if (medidores.every((m) => m.quadros >= feitos) &&
          !erroCalibracao) {
        const detalheInicial = janelas.map((janela, j) => ({
          inicio: janela.inicio, quadros: quadrosIniciais[j],
          tipo: janela.tipo || 'conteudo',
          representaInicio: janela.representaInicio,
          representaFim: janela.representaFim, nChaves: 1,
          bytes: medidores.map((m) => m.bytesPorJanela[j]),
          bytesChave: medidores.map((m) => m.bytesChavePorJanela[j]),
          bytesQuadrosComuns:
            medidores[0].bytesQuadrosComunsPorJanela[j] }));
        decisao = decidirParadaCalibracaoAdaptativa(detalheInicial,
          medidores.map((m) => m.config.bitrate), preset);
      }
      adaptativa.decisaoMs =
        Math.round(performance.now() - inicioDecisao);
      if (decisao && decisao.pararCedo) {
        adaptativa.parouCedo = true;
        adaptativa.criterios = decisao.criterios;
      } else {
        adaptativa.estendeu = true;
        adaptativa.motivos = decisao ? decisao.motivos
          : ['saidas-nao-drenaram-no-teto'];
        adaptativa.criterios = decisao ? decisao.criterios : null;
        totalAmostra = totalCompleto;
        for (let j = 0; j < janelas.length; j++) {
          const restantes = janelas[j].quadros - quadrosIniciais[j];
          if (restantes > 0) {
            await alimentarSegmento(j,
              janelas[j].inicio + quadrosIniciais[j], restantes);
          }
        }
      }
      adaptativa.quadrosFinal = feitos;
    }
    const inicioFechoCalibracao = performance.now();
    for (const medidor of medidores) await medidor.codificador.flush();
    temposCalibracao.fechoMs +=
      performance.now() - inicioFechoCalibracao;
    if (erroCalibracao) throw erroCalibracao;
  } finally {
    const inicioFechoCalibracao = performance.now();
    for (const medidor of medidores) {
      try { medidor.codificador.close(); } catch (_) { /* já fechado */ }
    }
    // O cache de gradientes é preservado ao fim da calibragem:
    // os degradês preparados na amostra servem à renderização
    // completa, sem reconstrução.
    temposCalibracao.fechoMs +=
      performance.now() - inicioFechoCalibracao;
    concluirInstrumentacaoCalibracao();
  }
  const quadrosFinais = janelas.map((janela, j) =>
    adaptativa.parouCedo ? quadrosIniciais[j] : janela.quadros);
  const janelasDetalhe = janelas.map((janela, j) => ({
    inicio: janela.inicio, quadros: quadrosFinais[j],
    tipo: janela.tipo || 'conteudo',
    representaInicio: janela.representaInicio,
    representaFim: janela.representaFim,
    nChaves: nChavesPorJanela[j] || 1,
    bytes: medidores.map((m) => m.bytesPorJanela[j]),
    bytesChave: medidores.map((m) => m.bytesChavePorJanela[j]) }));
  // Curva ponderada pelo trecho que cada janela representa, com
  // os bytes de quadro-chave corrigidos janela a janela para o
  // ritmo da peça: a janela da vinheta pesa na curva os 150
  // quadros dela sobre o total, nem o oitavo da amostra nem
  // zero, como pesava quando nenhuma janela caía dentro dela.
  const quadrosRepresentados = janelas.reduce((t, janela) => t +
    Math.max(0, janela.representaFim - janela.representaInicio), 0);
  const bytesPonderados = (indiceMedidor) => janelasDetalhe.reduce(
    (total, janela) => {
      const bytesJanela = janela.bytes[indiceMedidor];
      const chave = janela.bytesChave[indiceMedidor];
      const equivalentes = entregaJanelaCalibracao(bytesJanela,
        chave, janela.quadros, janela.nChaves || 1);
      const representa = Math.max(0,
        janela.representaFim - janela.representaInicio);
      return total + equivalentes * representa / janela.quadros;
    }, 0);
  const traducao = taxaSolicitadaDaCalibracao({
    preset: preset.id,
    medicoes: medidores.map((medidor, i) => ({
      bytesCalibracao: bytesPonderados(i),
      bytesQuadroChave: 0,
      quadrosCalibracao: quadrosRepresentados || totalAmostra,
      janelas: janelas.length,
      taxaSolicitadaCalibracaoBps: medidor.config.bitrate })) });
  if (!traducao) return null;
  const janelaVinheta = janelasDetalhe.find(
    (janela) => janela.tipo === 'vinheta');
  const limiteVinheta = janelaVinheta
    ? taxaSolicitadaVinhetaDaCalibracao(janelaVinheta,
        medidores.map((m) => m.config.bitrate), preset)
    : null;
  return {
    ...traducao,
    preset: preset.id, presetNome: preset.nome,
    largura: preset.largura, altura: preset.altura,
    faixaTaxaVideoMbps: [preset.taxaVideoMinimaMbps,
      preset.taxaVideoMaximaMbps],
    taxasSolicitadasCalibracaoBps: medidores.map((m) => m.config.bitrate),
    janelas: janelas.length, quadrosAmostra: feitos,
    adaptativa,
    quadrosEntregues: medidores.map((m) => m.quadros),
    janelasDetalhe,
    vinheta: vinheta && limiteVinheta ? {
      inicioQuadro: vinheta.inicioQuadro,
      fimQuadro: vinheta.fimQuadro,
      quadros: vinheta.quadros,
      janelaInicio: janelaVinheta.inicio,
      janelaQuadros: janelaVinheta.quadros,
      taxaSolicitadaLimiteBps: limiteVinheta.taxaSolicitadaLimiteBps,
      expoenteResposta: limiteVinheta.expoenteResposta,
      medicoes: limiteVinheta.medicoes,
    } : null,
  };
}

export function configuracoesAudioCandidatas(taxaSolicitadaBps = TAXA_AUDIO_BPS) {
  // Taxa constante declarada: sem ela, o Safari pode tratar os
  // 128 kbps como alvo variável e entregar bem abaixo no dual-mono,
  // cujos canais idênticos são especialmente fáceis de comprimir.
  // Com ela, as medições reais neste aparelho entregaram 128,0 kbps,
  // então a solicitação é fixa e a renderização começa ao tocar. A
  // segunda candidata mantém a taxa pedida para aparelhos que
  // recusam a declaração do modo.
  return [
    { codec: 'mp4a.40.2', sampleRate: AMOSTRAGEM_AUDIO, numberOfChannels: 2,
      bitrate: taxaSolicitadaBps, bitrateMode: 'constant' },
    { codec: 'mp4a.40.2', sampleRate: AMOSTRAGEM_AUDIO, numberOfChannels: 2,
      bitrate: taxaSolicitadaBps },
  ];
}

// Reutilização de sondagem dentro da sessão, somente por
// assinatura da configuração efetiva exata: tipo de codificador,
// codec, resolução, taxa solicitada, taxa de quadros, modo de
// bitrate e atributos opcionais que alterem a configuração, com
// separação entre vídeo e áudio. Pertencer ao mesmo preset não
// basta: qualquer campo diferente é assinatura diferente e sonda
// de novo, na mesma ordem de candidatas e com a mesma escolha.
const sondagensReutilizaveis = new Map();
export function assinaturaSondagem(Classe, candidatas) {
  const tipo = Classe && Classe.name ? Classe.name : 'desconhecido';
  const estavel = (valor) => {
    if (Array.isArray(valor)) return valor.map(estavel);
    if (valor && typeof valor === 'object') {
      return Object.fromEntries(Object.keys(valor).sort()
        .map((chave) => [chave, estavel(valor[chave])]));
    }
    return valor;
  };
  return JSON.stringify([tipo, estavel(candidatas || [])]);
}
export function limparSondagensReutilizaveis() {
  sondagensReutilizaveis.clear();
}
export async function sondarConfiguracao(Classe, candidatas, item, vigente,
    rota = ROTA_SERVIDOR, observador = null) {
  const inicioSondagem = performance.now();
  const registrarSondagem = (aceita, tentativas, reutilizada) => {
    if (!observador) return;
    try {
      observador({ rotulo: item,
        duracaoMs: Math.round(performance.now() - inicioSondagem),
        candidatasTentadas: tentativas, aceita, reutilizada });
    } catch (_) { /* instrumentação nunca interrompe a sondagem */ }
  };
  if (typeof Classe === 'undefined') {
    throw new ErroPacote([defeito(item, 'WebCodecs indisponível', vigente,
      'abrir o aplicativo no Safari atualizado ou renderizar no servidor')]);
  }
  const assinatura = assinaturaSondagem(Classe, candidatas);
  const guardada = sondagensReutilizaveis.get(assinatura);
  if (guardada) {
    registrarSondagem(true, 0, true);
    return { ...guardada };
  }
  let tentativas = 0;
  for (const candidata of candidatas) {
    tentativas++;
    try {
      const resultado = await Classe.isConfigSupported(candidata);
      if (resultado.supported) {
        const escolhida = { ...candidata, ...(resultado.config || {}) };
        sondagensReutilizaveis.set(assinatura, { ...escolhida });
        registrarSondagem(true, tentativas, false);
        return escolhida;
      }
    } catch (_) { /* configuração recusada na sondagem; tenta a seguinte */ }
  }
  // Sem os campos opcionais, para aparelhos que recusam a declaração
  // de cor ou de latência mas codificam a configuração essencial.
  for (const candidata of candidatas) {
    const essencial = { ...candidata };
    delete essencial.colorSpace;
    delete essencial.latencyMode;
    tentativas++;
    try {
      const resultado = await Classe.isConfigSupported(essencial);
      if (resultado.supported) {
        const escolhida = { ...essencial, ...(resultado.config || {}) };
        sondagensReutilizaveis.set(assinatura, { ...escolhida });
        registrarSondagem(true, tentativas, false);
        return escolhida;
      }
    } catch (_) { /* segue para a seguinte */ }
  }
  registrarSondagem(false, tentativas, false);
  throw new ErroPacote([defeito(item,
    'nenhuma configuração aceita pelo aparelho', vigente, rota)]);
}

// Construção das caixas do MP4. Cada caixa nasce como Uint8Array
// completo; o moov inteiro é pequeno (tabela de amostras) e só ele
// vive na memória ao final.
function caixaMp4(tipo, ...partes) {
  const corpo = partes.map((p) => (p instanceof Uint8Array ? p : new Uint8Array(p)));
  const tamanho = 8 + corpo.reduce((s, p) => s + p.length, 0);
  const saida = new Uint8Array(tamanho);
  const vista = new DataView(saida.buffer);
  vista.setUint32(0, tamanho);
  // Tipo de caixa é quatro bytes: os descritivos clássicos carregam
  // o byte © (0xA9), escrito direto, sem codificação multibyte.
  for (let i = 0; i < 4; i++) saida[4 + i] = tipo.charCodeAt(i) & 0xff;
  let pos = 8;
  for (const parte of corpo) { saida.set(parte, pos); pos += parte.length; }
  return saida;
}
function bytesCaixa(tamanho, preencher) {
  const bytes = new Uint8Array(tamanho);
  preencher(new DataView(bytes.buffer), bytes);
  return bytes;
}
const u32s = (...valores) => bytesCaixa(valores.length * 4, (v) => {
  valores.forEach((valor, i) => v.setUint32(i * 4, valor >>> 0));
});
const MATRIZ_IDENTIDADE = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000];
// Uma data só no arquivo inteiro: o instante real da renderização,
// gravado como criação em cada cabeçalho que pede data e no item
// descritivo de data. O vídeo sai pronto e não sofre modificação
// depois, então não há data de modificação separada a declarar.
function instanteMac(criadoEm) {
  const ms = criadoEm instanceof Date ? criadoEm.getTime()
    : Date.parse(criadoEm || '');
  return Math.floor((Number.isFinite(ms) ? ms : Date.now()) / 1000) +
    2082844800;
}
function isoDoInstanteMac(segundosMac) {
  return segundosMac > 2082844800
    ? new Date((segundosMac - 2082844800) * 1000).toISOString() : null;
}
function caixaMvhd(duracaoMs, criadoEm, proximaTrilha = 3) {
  const agora = instanteMac(criadoEm);
  return caixaMp4('mvhd', bytesCaixa(100, (v) => {
    v.setUint32(4, agora); v.setUint32(8, agora);
    v.setUint32(12, 1000); v.setUint32(16, duracaoMs);
    v.setUint32(20, 0x00010000); v.setUint16(24, 0x0100);
    MATRIZ_IDENTIDADE.forEach((m, i) => v.setUint32(36 + i * 4, m));
    v.setUint32(96, proximaTrilha);
  }));
}
function caixaTkhd(id, duracaoMs, largura, altura, volume, criadoEm,
    flags = 7) {
  return caixaMp4('tkhd', bytesCaixa(84, (v) => {
    v.setUint32(0, flags);
    const agora = instanteMac(criadoEm);
    v.setUint32(4, agora); v.setUint32(8, agora);
    v.setUint32(12, id); v.setUint32(20, duracaoMs);
    v.setUint16(36, volume);
    MATRIZ_IDENTIDADE.forEach((m, i) => v.setUint32(40 + i * 4, m));
    v.setUint32(76, Math.round(largura * 65536));
    v.setUint32(80, Math.round(altura * 65536));
  }));
}
function caixaElst(duracaoMs, mediaTime) {
  return caixaMp4('edts', caixaMp4('elst', bytesCaixa(20, (v) => {
    v.setUint32(4, 1); v.setUint32(8, duracaoMs);
    v.setInt32(12, mediaTime); v.setInt16(16, 1);
  })));
}
function caixaMdhd(timescale, duracao, criadoEm) {
  const agora = instanteMac(criadoEm);
  return caixaMp4('mdhd', bytesCaixa(24, (v) => {
    v.setUint32(4, agora); v.setUint32(8, agora);
    v.setUint32(12, timescale); v.setUint32(16, duracao);
    // Idioma da faixa em português: 'por' empacotado, a língua real
    // da narração e da peça.
    v.setUint16(20, 0x41f2);
  }));
}
function caixaHdlr(tipo, nome) {
  const nomeBytes = new TextEncoder().encode(nome + '\0');
  return caixaMp4('hdlr', bytesCaixa(24 + nomeBytes.length, (v, b) => {
    b.set(new TextEncoder().encode(tipo), 8);
    b.set(nomeBytes, 24);
  }));
}
function caixaDinf() {
  return caixaMp4('dinf', caixaMp4('dref', u32s(0, 1),
    caixaMp4('url ', u32s(1))));
}
function tabelaStts(duracoes) {
  const linhas = [];
  for (const duracao of duracoes) {
    const ultima = linhas[linhas.length - 1];
    if (ultima && ultima[1] === duracao) ultima[0]++;
    else linhas.push([1, duracao]);
  }
  return caixaMp4('stts', u32s(0, linhas.length), ...linhas.map((l) => u32s(l[0], l[1])));
}
function tabelaAmostras(amostras) {
  // Uma amostra por chunk: deslocamentos diretos, sem agrupamento.
  return [
    caixaMp4('stsc', u32s(0, 1, 1, 1, 1)),
    caixaMp4('stsz', u32s(0, 0, amostras.length),
      ...amostras.map((a) => u32s(a.tamanho))),
    caixaMp4('co64', u32s(0, amostras.length),
      ...amostras.map((a) => bytesCaixa(8, (v) => v.setBigUint64(0, BigInt(a.deslocamento))))),
  ];
}
// Taxa de bits medida do arquivo, declarada na caixa própria do MP4:
// média e máxima reais das amostras gravadas, iguais ao medido.
function caixaBtrt(taxas) {
  if (!taxas) return new Uint8Array(0);
  return caixaMp4('btrt', u32s(
    Math.ceil((taxas.maximaBps || taxas.mediaBps || 0) / 8),
    Math.round(taxas.maximaBps || 0), Math.round(taxas.mediaBps || 0)));
}
function taxasMedidasAmostras(amostras, duracaoSegundos, amostrasPorSegundo) {
  const bytes = amostras.reduce((t, a) => t + (a.tamanho || 0), 0);
  const mediaBps = duracaoSegundos > 0
    ? bytes * 8 / duracaoSegundos : 0;
  // Máxima de um segundo: a maior janela de amostras somando um
  // segundo da faixa, em bits por segundo.
  let maximaBps = mediaBps;
  let inicio = 0;
  let bytesJanela = 0;
  let tempoJanela = 0;
  const duracaoAmostra = (a) => a.duracaoAmostras
    ? a.duracaoAmostras / amostrasPorSegundo : 1 / QUADROS_POR_SEGUNDO;
  for (let fim = 0; fim < amostras.length; fim++) {
    bytesJanela += amostras[fim].tamanho || 0;
    tempoJanela += duracaoAmostra(amostras[fim]);
    while (tempoJanela > 1 && inicio < fim) {
      bytesJanela -= amostras[inicio].tamanho || 0;
      tempoJanela -= duracaoAmostra(amostras[inicio]);
      inicio++;
    }
    if (tempoJanela > 0) {
      maximaBps = Math.max(maximaBps, bytesJanela * 8 / tempoJanela);
    }
  }
  return { mediaBps: Math.round(mediaBps),
    maximaBps: Math.round(maximaBps), bytes };
}
function entradaAvc1(avcC, preset = null, taxas = null) {
  const escolhido = presetSaida(preset);
  // Cor SDR declarada integralmente, como codificada: primárias,
  // transferência e matriz BT.709, faixa limitada, pixel quadrado.
  const colr = caixaMp4('colr', new TextEncoder().encode('nclx'),
    bytesCaixa(7, (v) => { v.setUint16(0, 1); v.setUint16(2, 1); v.setUint16(4, 1); }));
  const pasp = caixaMp4('pasp', u32s(1, 1));
  return caixaMp4('avc1', bytesCaixa(78, (v) => {
    v.setUint16(6, 1);
    v.setUint16(24, escolhido.largura); v.setUint16(26, escolhido.altura);
    v.setUint32(28, 0x00480000); v.setUint32(32, 0x00480000);
    v.setUint16(40, 1); v.setUint16(74, 0x0018); v.setInt16(76, -1);
  }), caixaMp4('avcC', avcC), colr, pasp, caixaBtrt(taxas));
}
function descritorEsds(taxas = null) {
  // Descrição AAC explícita: perfil LC, 48 kHz, 2 canais. A
  // descrição entregue pelo codificador é registrada no relatório,
  // e o arquivo declara esta, conferível em qualquer reprodutor.
  const asc = new Uint8Array([0x11, 0x90]);
  const decSpecific = new Uint8Array([0x05, asc.length, ...asc]);
  const decoderConfig = new Uint8Array(15);
  decoderConfig[0] = 0x04; decoderConfig[1] = 13;
  decoderConfig[2] = 0x40; decoderConfig[3] = 0x15;
  const vista = new DataView(decoderConfig.buffer);
  vista.setUint32(7, Math.round((taxas && taxas.maximaBps) || TAXA_AUDIO_BPS));
  vista.setUint32(11, Math.round((taxas && taxas.mediaBps) || TAXA_AUDIO_BPS));
  const slConfig = new Uint8Array([0x06, 0x01, 0x02]);
  const es = new Uint8Array(2 + 3 + decoderConfig.length + decSpecific.length + slConfig.length);
  es[0] = 0x03; es[1] = es.length - 2;
  es.set([0, 2, 0], 2);
  es.set(decoderConfig, 5);
  es.set(decSpecific, 5 + decoderConfig.length);
  es.set(slConfig, 5 + decoderConfig.length + decSpecific.length);
  return caixaMp4('esds', u32s(0), es);
}
function entradaMp4a(taxas = null) {
  return caixaMp4('mp4a', bytesCaixa(28, (v) => {
    v.setUint16(6, 1);
    v.setUint16(16, 2); v.setUint16(18, 16);
    v.setUint32(24, AMOSTRAGEM_AUDIO * 65536);
  }), descritorEsds(taxas), caixaBtrt(taxas));
}

// Capas do arquivo: os cartazes declarados no pacote, reduzidos
// para capa JPEG com o maior lado em 960 px, na ordem declarada —
// Cartaz Feed primeiro, Cartaz Stories depois. A redução acontece
// no aparelho, a partir dos bytes exatos do pacote; sem desenho
// disponível, a capa entra como o PNG declarado, sem inventar
// imagem. Devolve as capas preparadas com dimensões e bytes reais.
export async function prepararCapasArquivo(pacote, descritivos) {
  const declaradas = (descritivos && descritivos.capasDeclaradas) || [];
  const porCaminho = new Map(Object.entries(CARTAZES_PACOTE)
    .map(([campo, caminho]) => [caminho, campo]));
  // Capas preparadas em paralelo, na ordem declarada: cada capa é
  // independente e o resultado guarda a posição dela na lista.
  const prepararUma = async (caminho) => {
    const campo = porCaminho.get(caminho);
    const cartaz = campo && pacote && pacote.cartazes
      ? pacote.cartazes[campo] : null;
    if (!cartaz || !cartaz.arquivo) return null;
    let preparada = null;
    try {
      if (typeof createImageBitmap !== 'undefined' &&
          typeof OffscreenCanvas !== 'undefined') {
        const bitmap = await createImageBitmap(cartaz.arquivo);
        const escala = Math.min(1, 960 / Math.max(bitmap.width, bitmap.height));
        const largura = Math.max(1, Math.round(bitmap.width * escala));
        const altura = Math.max(1, Math.round(bitmap.height * escala));
        const canvas = new OffscreenCanvas(largura, altura);
        canvas.getContext('2d').drawImage(bitmap, 0, 0, largura, altura);
        if (bitmap.close) bitmap.close();
        const blob = await canvas.convertToBlob(
          { type: 'image/jpeg', quality: 0.85 });
        preparada = { caminho, campo, tipo: 'image/jpeg',
          largura, altura,
          bytes: new Uint8Array(await blob.arrayBuffer()) };
      }
    } catch (_) { preparada = null; }
    if (!preparada) {
      preparada = { caminho, campo, tipo: 'image/png',
        largura: cartaz.largura, altura: cartaz.altura,
        bytes: new Uint8Array(await cartaz.arquivo.arrayBuffer()) };
    }
    return preparada;
  };
  const preparadas = await Promise.all(declaradas.map(prepararUma));
  return preparadas.filter(Boolean);
}

// Metadados descritivos gravados dentro do MP4, nas duas qualidades
// e também ao renderizar pacote antigo: o máximo verdadeiro que o
// pacote declara — autor do portal como marca interna de autoria,
// título e ordenação, coleção, editoria, categoria, gênero, as cinco
// hashtags, descrições curta e longa, copyright, URL, identificador,
// local do fato nomeado, perfis e créditos, formato, capas, legenda
// com tempos e capítulos — mais o medido na renderização: data única,
// codificador real com a versão, comentário com o preset, tipo filme
// curto e sinal de alta definição. Campo sem fonte fica ausente e
// nomeado em `ausentes`, para o relatório declarar.
export function montarMetadadosArquivo(descritivos, preset = null,
    criadoEm = new Date()) {
  const escolhido = presetSaida(preset);
  const base = descritivos || {};
  const criado = criadoEm instanceof Date ? new Date(criadoEm)
    : new Date(criadoEm);
  // Segundos inteiros: a mesma data nos cabeçalhos e no descritivo.
  if (!Number.isNaN(criado.getTime())) criado.setMilliseconds(0);
  const autor = base.autor || 'Municípios Bahia';
  const capas = Array.isArray(base.capas) ? base.capas
    .filter((c) => c && c.bytes && c.bytes.length) : [];
  const ausentes = [...(base.ausentes || [])];
  if ((base.capasDeclaradas || []).length && !capas.length &&
      !ausentes.includes('capas')) ausentes.push('capas');
  return {
    autor,
    titulo: base.titulo || '',
    tituloOrdenacao: base.tituloOrdenacao || base.titulo || '',
    autorColecao: base.autorColecao || autor,
    autorOrdenacao: base.autorOrdenacao || autor,
    colecao: base.colecao || autor,
    editoria: base.editoria || null,
    categoria: base.categoria || 'jornalismo',
    palavrasChave: Array.isArray(base.palavrasChave)
      ? [...base.palavrasChave] : [],
    descricao: base.descricao || base.titulo || '',
    descricaoLonga: base.descricaoLonga || null,
    idioma: base.idioma || 'pt-BR',
    genero: base.genero || 'jornalismo',
    copyright: base.copyright || autor,
    url: base.url || null,
    identificador: base.identificador || null,
    localDoFato: base.localDoFato || null,
    perfisECreditos: base.perfisECreditos || null,
    formato: base.formato || null,
    capas,
    capasDeclaradasTotal: (base.capasDeclaradas || []).length ||
      capas.length,
    legendaEmbutida: base.legendaEmbutida || null,
    capitulos: Array.isArray(base.capitulos) ? base.capitulos : [],
    tipoMidia: 'filme curto',
    altaDefinicao: true,
    ausentes,
    criadoEm: Number.isNaN(criado.getTime())
      ? new Date().toISOString() : criado.toISOString(),
    codificador: `Renderizador Editorial ${VERSAO_APLICATIVO}`,
    comentario: escolhido.nome,
    preset: escolhido.id, presetNome: escolhido.nome,
    ...(base.origem ? { origem: base.origem } : {}),
  };
}
// O mesmo fato verdadeiro nas três famílias que os leitores
// consultam, sem divergência: itens estilo iTunes em meta/ilst,
// chaves QuickTime em meta com tabela keys e caixas 3GPP direto no
// udta, mais a caixa de capítulos chpl. Campo sem fonte verdadeira
// não nasce em família nenhuma: câmera, GPS, aparelho, data de
// gravação ou compra, classificação e temporada/episódio numerados
// ficam fora mesmo no máximo.
function caixaMetadadosDescritivos(metadados) {
  if (!metadados) return new Uint8Array(0);
  const codificar = (valor) => new TextEncoder().encode(String(valor));
  const dadosTexto = (valor) => caixaMp4('data', u32s(1, 0),
    codificar(valor));
  const item = (tipo, valor) => valor
    ? caixaMp4(tipo, dadosTexto(valor)) : new Uint8Array(0);
  const itemInteiro = (tipo, valor, bytes = 1) => caixaMp4(tipo,
    caixaMp4('data', u32s(21, 0),
      bytesCaixa(bytes, (v) => {
        if (bytes === 1) v.setUint8(0, valor);
        else v.setUint32(0, valor);
      })));
  // Item livre nomeado do sistema: ---- com mean, name e data.
  const itemLivre = (nome, valor) => valor
    ? caixaMp4('----',
        caixaMp4('mean', u32s(0), codificar('com.municipiosbahia')),
        caixaMp4('name', u32s(0), codificar(nome)),
        dadosTexto(valor))
    : new Uint8Array(0);
  const hashtags = (metadados.palavrasChave || []).join(' ');
  const capas = (metadados.capas || []).filter((c) => c && c.bytes);
  const covr = capas.length
    ? caixaMp4('covr', ...capas.map((capa) => caixaMp4('data',
        u32s(capa.tipo === 'image/png' ? 14 : 13, 0), capa.bytes)))
    : new Uint8Array(0);
  const ilst = caixaMp4('ilst',
    item('©nam', metadados.titulo),
    item('sonm', metadados.tituloOrdenacao),
    item('©ART', metadados.autor),
    item('aART', metadados.autorColecao),
    item('soar', metadados.autorOrdenacao),
    item('soaa', metadados.autorOrdenacao),
    item('©alb', metadados.colecao),
    item('tvnn', metadados.autor),
    item('tvsh', metadados.colecao),
    item('©grp', metadados.editoria),
    item('catg', metadados.categoria),
    item('©gen', metadados.genero),
    item('keyw', hashtags),
    item('desc', metadados.descricao),
    item('ldes', metadados.descricaoLonga),
    item('©day', metadados.criadoEm),
    item('©too', metadados.codificador),
    item('cprt', metadados.copyright),
    item('©cmt', metadados.comentario),
    item('tven', metadados.identificador),
    itemInteiro('stik', 9),
    itemInteiro('hdvd', 1),
    covr,
    itemLivre('url', metadados.url),
    itemLivre('identificador', metadados.identificador),
    itemLivre('local-do-fato', metadados.localDoFato),
    itemLivre('perfis-e-creditos', metadados.perfisECreditos),
    itemLivre('formato', metadados.formato));
  const hdlr = caixaMp4('hdlr', bytesCaixa(24, (v, b) => {
    b.set(codificar('mdir'), 8);
    b.set(codificar('appl'), 16);
  }));
  // Chaves QuickTime: tabela keys com os nomes e itens numerados a
  // partir de 1 na mesma ordem, valor idêntico ao da família iTunes.
  const chavesQt = [
    ['com.apple.quicktime.title', metadados.titulo],
    ['com.apple.quicktime.author', metadados.autor],
    ['com.apple.quicktime.artist', metadados.autor],
    ['com.apple.quicktime.album', metadados.colecao],
    ['com.apple.quicktime.genre', metadados.genero],
    ['com.apple.quicktime.description', metadados.descricao],
    ['com.apple.quicktime.comment', metadados.comentario],
    ['com.apple.quicktime.copyright', metadados.copyright],
    ['com.apple.quicktime.keywords', hashtags],
    ['com.apple.quicktime.creationdate', metadados.criadoEm],
    ['com.apple.quicktime.software', metadados.codificador],
    ['com.apple.quicktime.location.name', metadados.localDoFato],
  ].filter(([, valor]) => valor);
  const keys = caixaMp4('keys', u32s(0, chavesQt.length),
    ...chavesQt.map(([nome]) => {
      const nomeBytes = codificar(nome);
      return bytesCaixa(8 + nomeBytes.length, (v, b) => {
        v.setUint32(0, 8 + nomeBytes.length);
        b.set(codificar('mdta'), 4);
        b.set(nomeBytes, 8);
      });
    }));
  const itensQt = chavesQt.map(([, valor], i) => caixaMp4(
    String.fromCharCode(0, 0, 0, i + 1),
    caixaMp4('data', u32s(1, 0), codificar(valor))));
  const meta = caixaMp4('meta', u32s(0), hdlr, keys, ...itensQt, ilst);
  // Caixas 3GPP com idioma português declarado: versão/flags, idioma
  // empacotado 'por' e o texto; kywd uma caixa por hashtag.
  const caixa3gpp = (tipo, valor) => valor
    ? caixaMp4(tipo, bytesCaixa(6, (v) => v.setUint16(4, 0x41f2)),
        codificar(valor))
    : new Uint8Array(0);
  const caixas3gpp = [
    caixa3gpp('titl', metadados.titulo),
    caixa3gpp('dscp', metadados.descricao),
    caixa3gpp('auth', metadados.autor),
    caixa3gpp('perf', metadados.autor),
    caixa3gpp('gnre', metadados.genero),
    caixa3gpp('cprt', metadados.copyright),
    ...(metadados.palavrasChave || []).map((tag) => caixa3gpp('kywd', tag)),
    caixa3gpp('albm', metadados.colecao),
    caixa3gpp('coll', metadados.colecao),
  ];
  // Capítulos também na caixa chpl: versão/flags, reservado, idioma
  // e cada momento com início em unidades de 100 ns e título.
  const capitulos = metadados.capitulos || [];
  const chpl = capitulos.length
    ? caixaMp4('chpl',
        bytesCaixa(8, (v) => {
          v.setUint8(0, 1); v.setUint16(5, 0x41f2);
          v.setUint8(7, capitulos.length);
        }),
        ...capitulos.map((capitulo) => {
          const nome = codificar(capitulo.nome);
          return bytesCaixa(9 + nome.length, (v, b) => {
            v.setBigUint64(0,
              BigInt(Math.round(capitulo.inicio * 10000000)));
            v.setUint8(8, Math.min(255, nome.length));
            b.set(nome.subarray(0, 255), 9);
          });
        }))
    : new Uint8Array(0);
  return caixaMp4('udta', meta, ...caixas3gpp, chpl);
}

// Amostras de texto cronometrado da legenda e dos capítulos: cada
// amostra é o comprimento em dois bytes seguido do texto em UTF-8,
// com amostras vazias cobrindo os intervalos sem fala, para a faixa
// acompanhar a peça inteira nos tempos declarados no pacote. Sem
// tempos declarados nenhuma amostra nasce: sincronia não se inventa.
export function amostrasTextoMetadados(metadados, duracaoSegundos) {
  const duracaoMs = Math.round(duracaoSegundos * 1000);
  const montar = (trechos) => {
    const amostras = [];
    let cursor = 0;
    for (const trecho of trechos) {
      const inicio = Math.max(cursor, Math.round(trecho.inicio * 1000));
      const fim = Math.min(duracaoMs, Math.round(trecho.fim * 1000));
      if (fim <= inicio) continue;
      if (inicio > cursor) {
        amostras.push({ inicioMs: cursor, duracaoMs: inicio - cursor,
          texto: '' });
      }
      amostras.push({ inicioMs: inicio, duracaoMs: fim - inicio,
        texto: trecho.texto });
      cursor = fim;
    }
    if (cursor < duracaoMs) {
      amostras.push({ inicioMs: cursor, duracaoMs: duracaoMs - cursor,
        texto: '' });
    }
    return amostras.map((amostra) => {
      const texto = new TextEncoder().encode(amostra.texto);
      const bytes = new Uint8Array(2 + texto.length);
      new DataView(bytes.buffer).setUint16(0, texto.length);
      bytes.set(texto, 2);
      return { ...amostra, bytes, tamanho: bytes.length };
    });
  };
  const frases = metadados && metadados.legendaEmbutida
    ? metadados.legendaEmbutida.frases || [] : [];
  const capitulos = (metadados && metadados.capitulos) || [];
  return {
    legenda: frases.length ? montar(frases) : [],
    capitulos: capitulos.length
      ? montar(capitulos.map((c) => ({ ...c, texto: c.nome }))) : [],
  };
}
function entradaTx3g() {
  // Descrição tx3g: exibição rolante desligada, justificação
  // central, fundo transparente, texto branco em fonte do sistema,
  // caixa de texto na largura do quadro declarada pelo reprodutor.
  return caixaMp4('tx3g', bytesCaixa(53, (v, b) => {
    v.setUint16(6, 1);
    v.setUint32(8, 0x00000000);
    v.setInt8(12, 1);
    v.setInt8(13, -1);
    v.setUint32(14, 0);
    v.setUint16(30, 1);
    v.setUint8(32, 0);
    v.setUint8(33, 24);
    b.set([255, 255, 255, 255], 34);
    v.setUint16(38, 1);
    v.setUint16(40, 1);
    v.setUint8(42, 10);
    b.set(new TextEncoder().encode('Sans-Serif'), 43);
  }));
}
function caixaNomeTrilha(nome) {
  return caixaMp4('udta', caixaMp4('name',
    new TextEncoder().encode(nome)));
}
function caixaTrakTexto(id, nome, amostras, duracaoMs, criadoEm,
    flags = 7) {
  return caixaMp4('trak',
    caixaTkhd(id, duracaoMs, 0, 0, 0, criadoEm, flags),
    caixaElst(duracaoMs, 0),
    caixaMp4('mdia',
      caixaMdhd(1000, duracaoMs, criadoEm),
      caixaHdlr('text', nome),
      caixaMp4('minf',
        caixaMp4('nmhd', u32s(0)),
        caixaDinf(),
        caixaMp4('stbl',
          caixaMp4('stsd', u32s(0, 1), entradaTx3g()),
          tabelaStts(amostras.map((a) => a.duracaoMs)),
          ...tabelaAmostras(amostras)))),
    caixaNomeTrilha(nome));
}

// Monta o moov a partir das tabelas medidas: amostras de vídeo com
// quadro de apresentação e marca de quadro-chave, amostras de áudio
// com duração em amostras e o deslocamento inicial (priming), os
// metadados técnicos do preset e do fluxo medido e os descritivos da
// pauta. O moov nasce antes dos dados de mídia no arquivo final.
export function construirMoov({ duracaoQuadros, video, audio,
    preset = null, metadados = null, criadoEm = null,
    preenchimentoBytes = 0, deslocamentosTexto = null }) {
  const escolhido = presetSaida(preset);
  const criado = criadoEm || (metadados && metadados.criadoEm) ||
    new Date().toISOString();
  const duracaoMs = Math.round(duracaoQuadros * 1000 / QUADROS_POR_SEGUNDO);
  const escalaVideo = QUADROS_POR_SEGUNDO * 1000;
  const deltaVideo = 1000;
  const deslocamentos = video.amostras.map((a, i) => (a.quadro - i) * deltaVideo);
  const minimo = Math.min(0, ...deslocamentos);
  const ajuste = -minimo;
  const ctts = deslocamentos.some((d) => d + ajuste !== 0)
    ? caixaMp4('ctts', bytesCaixa(8 + video.amostras.length * 8, (v) => {
        v.setUint32(0, 0x01000000);
        v.setUint32(4, video.amostras.length);
        deslocamentos.forEach((d, i) => {
          v.setUint32(8 + i * 8, 1);
          v.setInt32(12 + i * 8, d + ajuste);
        });
      }))
    : new Uint8Array(0);
  const chaves = video.amostras.map((a, i) => (a.chave ? i + 1 : 0)).filter(Boolean);
  const stss = chaves.length && chaves.length < video.amostras.length
    ? caixaMp4('stss', u32s(0, chaves.length), ...chaves.map((c) => u32s(c)))
    : new Uint8Array(0);
  const taxasVideo = taxasMedidasAmostras(video.amostras,
    duracaoQuadros / QUADROS_POR_SEGUNDO, QUADROS_POR_SEGUNDO);
  // Faixas de texto dos metadados: legenda ligável e capítulos, com
  // amostras nos tempos declarados. Os deslocamentos reais nascem
  // quando o montador grava as amostras no fim do mdat; na reserva
  // do moov valem deslocamentos de mesmo tamanho.
  const texto = amostrasTextoMetadados(metadados,
    duracaoQuadros / QUADROS_POR_SEGUNDO);
  const atribuirDeslocamentos = (amostras, deslocamentos) =>
    amostras.map((amostra, i) => ({ ...amostra,
      deslocamento: (deslocamentos && deslocamentos[i]) || 0 }));
  const amostrasLegenda = atribuirDeslocamentos(texto.legenda,
    deslocamentosTexto && deslocamentosTexto.legenda);
  const amostrasCapitulos = atribuirDeslocamentos(texto.capitulos,
    deslocamentosTexto && deslocamentosTexto.capitulos);
  const idLegenda = 3;
  const idCapitulos = 4;
  const referenciaCapitulos = amostrasCapitulos.length
    ? caixaMp4('tref', caixaMp4('chap', u32s(idCapitulos)))
    : new Uint8Array(0);
  const trakVideo = caixaMp4('trak',
    caixaTkhd(1, duracaoMs, escolhido.largura, escolhido.altura, 0, criado),
    referenciaCapitulos,
    caixaElst(duracaoMs, ajuste),
    caixaMp4('mdia',
      caixaMdhd(escalaVideo, duracaoQuadros * deltaVideo, criado),
      caixaHdlr('vide', 'VideoHandler'),
      caixaMp4('minf',
        caixaMp4('vmhd', bytesCaixa(12, (v) => v.setUint32(0, 1))),
        caixaDinf(),
        caixaMp4('stbl',
          caixaMp4('stsd', u32s(0, 1),
            entradaAvc1(video.avcC, escolhido, taxasVideo)),
          tabelaStts(video.amostras.map(() => deltaVideo)),
          ctts, stss, ...tabelaAmostras(video.amostras)))),
    caixaNomeTrilha('Vídeo'));
  const duracaoAudioMedia = audio.amostras.reduce((s, a) => s + a.duracaoAmostras, 0);
  const taxasAudio = taxasMedidasAmostras(audio.amostras,
    duracaoAudioMedia / AMOSTRAGEM_AUDIO, AMOSTRAGEM_AUDIO);
  const trakAudio = caixaMp4('trak',
    caixaTkhd(2, duracaoMs, 0, 0, 0x0100, criado),
    caixaElst(duracaoMs, audio.primingAmostras || 0),
    caixaMp4('mdia',
      caixaMdhd(AMOSTRAGEM_AUDIO, duracaoAudioMedia, criado),
      caixaHdlr('soun', 'SoundHandler'),
      caixaMp4('minf',
        caixaMp4('smhd', bytesCaixa(8, () => {})),
        caixaDinf(),
        caixaMp4('stbl',
          caixaMp4('stsd', u32s(0, 1), entradaMp4a(taxasAudio)),
          tabelaStts(audio.amostras.map((a) => a.duracaoAmostras)),
          ...tabelaAmostras(audio.amostras)))),
    caixaNomeTrilha('Áudio'));
  const trakLegenda = amostrasLegenda.length
    ? caixaTrakTexto(idLegenda, 'Legenda', amostrasLegenda, duracaoMs,
        criado)
    : new Uint8Array(0);
  const trakCapitulos = amostrasCapitulos.length
    ? caixaTrakTexto(idCapitulos, 'Capítulos', amostrasCapitulos,
        duracaoMs, criado, 0)
    : new Uint8Array(0);
  const preenchimento = preenchimentoBytes >= 8
    ? caixaMp4('free', new Uint8Array(preenchimentoBytes - 8))
    : new Uint8Array(0);
  return caixaMp4('moov',
    caixaMvhd(duracaoMs, criado,
      amostrasCapitulos.length ? idCapitulos + 1
        : amostrasLegenda.length ? idLegenda + 1 : 3),
    trakVideo, trakAudio, trakLegenda, trakCapitulos,
    caixaMetadadosDescritivos(metadados), preenchimento);
}

// Espaço do moov reservado antes dos dados de mídia, para o índice
// nascer antes do mdat sem mover o arquivo depois: o tamanho máximo
// das tabelas desta peça — cada quadro com suas linhas, cada amostra
// de áudio prevista, descrição do codificador com folga e os
// metadados descritivos já conhecidos — mais uma margem. O moov real
// fecha dentro da reserva e o restante vira preenchimento interno.
export function tamanhoReservaMoov({ duracaoQuadros, amostrasAudio = 0,
    preset = null, metadados = null, criadoEm = null }) {
  const quadros = Math.max(1, duracaoQuadros || 1);
  const video = { avcC: new Uint8Array(256),
    amostras: Array.from({ length: quadros }, (_, i) => ({
      tamanho: 0, deslocamento: 0, quadro: i + (i === 0 ? 1 : 0),
      chave: i < quadros - 1 })) };
  const audio = { primingAmostras: 0,
    amostras: Array.from({ length: Math.max(1, amostrasAudio) },
      (_, i) => ({ tamanho: 0, deslocamento: 0,
        duracaoAmostras: i % 2 ? 1023 : 1024 })) };
  return construirMoov({ duracaoQuadros: quadros, video, audio, preset,
    metadados, criadoEm }).length + 16 +
    ((metadados && metadados.capas && metadados.capas.length)
      ? 128 * 1024 : 0);
}
export function caixaFtyp() {
  return caixaMp4('ftyp', new TextEncoder().encode('isom'), u32s(512),
    new TextEncoder().encode('isomiso2avc1mp41'));
}

// Leitura completa do MP4 gerado: trilhas de vídeo e áudio com
// formato, dimensões, amostras, durações, taxas e deslocamentos,
// para a conferência do arquivo lido de volta.
export function analisarMoovCompleto(bytes) {
  const vista = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const moov = caixasMp4(bytes).find((c) => c.tipo === 'moov') ||
    { tipo: 'moov', inicio: 0, tamanho: bytes.length, dados: 0, fim: bytes.length };
  const filhasMoov = caixasMp4(bytes, moov.dados, moov.fim);
  const mvhd = filhasMoov.find((c) => c.tipo === 'mvhd');
  const cabecalhoFilme = mvhd ? {
    criadoEm: isoDoInstanteMac(vista.getUint32(mvhd.dados + 4)),
    modificadoEm: isoDoInstanteMac(vista.getUint32(mvhd.dados + 8)),
    timescale: vista.getUint32(mvhd.dados + 12),
    duracao: vista.getUint32(mvhd.dados + 16),
    duracaoSegundos: vista.getUint32(mvhd.dados + 12)
      ? vista.getUint32(mvhd.dados + 16) /
        vista.getUint32(mvhd.dados + 12) : 0,
  } : null;
  // Descritivos lidos de volta das três famílias, item a item, para
  // a conferência comparar cada fato gravado com o declarado.
  const descritivos = {};
  const decodificar = (inicio, fim) =>
    new TextDecoder('utf-8').decode(bytes.subarray(inicio, fim));
  const udta = filhasMoov.find((c) => c.tipo === 'udta');
  const filhasUdta = udta ? caixasMp4(bytes, udta.dados, udta.fim) : [];
  const meta = filhasUdta.find((c) => c.tipo === 'meta') || null;
  const filhasMeta = meta ? caixasMp4(bytes, meta.dados + 4, meta.fim) : [];
  const ilst = filhasMeta.find((c) => c.tipo === 'ilst') || null;
  if (ilst) {
    const nomes = { '©nam': 'titulo', sonm: 'tituloOrdenacao',
      '©ART': 'autor', '©aut': 'autor', aART: 'autorColecao',
      soar: 'autorOrdenacao', soaa: 'autorOrdenacaoAlbum',
      '©alb': 'colecao', tvnn: 'rede', tvsh: 'programa',
      '©grp': 'editoria', catg: 'categoria', '©gen': 'genero',
      keyw: 'palavrasChave', desc: 'descricao', '©des': 'descricao',
      ldes: 'descricaoLonga', '©day': 'criadoEm',
      '©too': 'codificador', cprt: 'copyright', '©cmt': 'comentario',
      tven: 'identificadorEpisodio' };
    const nomesLivres = { url: 'url', identificador: 'identificador',
      'local-do-fato': 'localDoFato',
      'perfis-e-creditos': 'perfisECreditos', formato: 'formato' };
    for (const item of caixasMp4(bytes, ilst.dados, ilst.fim)) {
      const filhas = caixasMp4(bytes, item.dados, item.fim);
      if (item.tipo === 'covr') {
        descritivos.capas = filhas.filter((c) => c.tipo === 'data')
          .map((dados) => ({
            tipo: vista.getUint32(dados.dados) === 14
              ? 'image/png' : 'image/jpeg',
            bytes: dados.fim - dados.dados - 8,
            conteudo: bytes.slice(dados.dados + 8, dados.fim) }));
        continue;
      }
      if (item.tipo === '----') {
        const caixaNome = filhas.find((c) => c.tipo === 'name');
        const dados = filhas.find((c) => c.tipo === 'data');
        if (caixaNome && dados) {
          const nomeLivre = decodificar(caixaNome.dados + 4, caixaNome.fim);
          const campo = nomesLivres[nomeLivre];
          if (campo) {
            descritivos[campo] =
              decodificar(dados.dados + 8, dados.fim);
          }
        }
        continue;
      }
      const dados = filhas.find((c) => c.tipo === 'data');
      if (!dados || dados.fim <= dados.dados + 8) continue;
      if (item.tipo === 'stik' || item.tipo === 'hdvd') {
        descritivos[item.tipo === 'stik' ? 'tipoMidiaCodigo'
          : 'altaDefinicao'] = bytes[dados.dados + 8];
        continue;
      }
      const nome = nomes[item.tipo];
      if (nome && !descritivos[nome]) {
        descritivos[nome] = decodificar(dados.dados + 8, dados.fim);
      }
    }
    if (typeof descritivos.palavrasChave === 'string') {
      descritivos.palavrasChave = descritivos.palavrasChave
        .split(' ').filter(Boolean);
    }
  }
  // Chaves QuickTime lidas da tabela keys e dos itens numerados.
  const caixaKeys = filhasMeta.find((c) => c.tipo === 'keys') || null;
  if (caixaKeys) {
    const nomesChaves = [];
    let pos = caixaKeys.dados + 8;
    const total = vista.getUint32(caixaKeys.dados + 4);
    for (let i = 0; i < total && pos + 8 <= caixaKeys.fim; i++) {
      const tamanho = vista.getUint32(pos);
      nomesChaves.push(decodificar(pos + 8, pos + tamanho));
      pos += tamanho;
    }
    const quicktime = {};
    for (const item of filhasMeta) {
      const indice = bytes[item.inicio + 7];
      if (!bytes[item.inicio + 4] && !bytes[item.inicio + 5] &&
          !bytes[item.inicio + 6] && indice >= 1 &&
          indice <= nomesChaves.length) {
        const dados = caixasMp4(bytes, item.dados, item.fim)
          .find((c) => c.tipo === 'data');
        if (dados) {
          quicktime[nomesChaves[indice - 1].replace(
            'com.apple.quicktime.', '')] =
            decodificar(dados.dados + 8, dados.fim);
        }
      }
    }
    descritivos.quicktime = quicktime;
  }
  // Caixas 3GPP lidas do udta, com as hashtags uma a uma.
  const tresGpp = {};
  const nomes3gpp = { titl: 'titulo', dscp: 'descricao', auth: 'autor',
    perf: 'realizador', gnre: 'genero', cprt: 'copyright',
    albm: 'colecao', coll: 'colecaoNomeada' };
  const idioma3gpp = (caixa) => {
    const codigo = vista.getUint16(caixa.dados + 4);
    return [10, 5, 0].map((d) =>
      String.fromCharCode(((codigo >> d) & 0x1f) + 0x60)).join('');
  };
  for (const caixa of filhasUdta) {
    if (caixa.tipo === 'kywd' || nomes3gpp[caixa.tipo]) {
      tresGpp.idioma = idioma3gpp(caixa);
    }
    if (caixa.tipo === 'kywd') {
      (tresGpp.palavrasChave = tresGpp.palavrasChave || [])
        .push(decodificar(caixa.dados + 6, caixa.fim));
    } else if (nomes3gpp[caixa.tipo]) {
      tresGpp[nomes3gpp[caixa.tipo]] =
        decodificar(caixa.dados + 6, caixa.fim);
    }
  }
  if (Object.keys(tresGpp).length) descritivos.tresGpp = tresGpp;
  // Capítulos da caixa chpl, nos tempos gravados.
  const caixaChpl = filhasUdta.find((c) => c.tipo === 'chpl') || null;
  if (caixaChpl) {
    const total = bytes[caixaChpl.dados + 7];
    const capitulos = [];
    let pos = caixaChpl.dados + 8;
    for (let i = 0; i < total && pos + 9 <= caixaChpl.fim; i++) {
      const inicio = Number(vista.getBigUint64(pos)) / 10000000;
      const tamanhoNome = bytes[pos + 8];
      capitulos.push({ inicio,
        nome: decodificar(pos + 9, pos + 9 + tamanhoNome) });
      pos += 9 + tamanhoNome;
    }
    descritivos.capitulosChpl = capitulos;
    const codigoChpl = vista.getUint16(caixaChpl.dados + 5);
    descritivos.capitulosChplIdioma = [10, 5, 0].map((d) =>
      String.fromCharCode(((codigoChpl >> d) & 0x1f) + 0x60)).join('');
  }
  const trilhas = [];
  for (const trak of caixasMp4(bytes, moov.dados, moov.fim).filter((c) => c.tipo === 'trak')) {
    const hdlr = caminhoCaixas(bytes, trak, ['mdia', 'hdlr']);
    if (!hdlr) continue;
    const manipulador = new TextDecoder('latin1').decode(bytes.subarray(hdlr.dados + 8, hdlr.dados + 12));
    const mdhd = caminhoCaixas(bytes, trak, ['mdia', 'mdhd']);
    const versaoMdhd = vista.getUint8(mdhd.dados);
    const timescale = vista.getUint32(mdhd.dados + (versaoMdhd === 1 ? 20 : 12));
    const duracaoMedia = vista.getUint32(mdhd.dados + (versaoMdhd === 1 ? 24 : 16));
    const idiomaCodigo = vista.getUint16(
      mdhd.dados + (versaoMdhd === 1 ? 32 : 20));
    const idioma = [10, 5, 0].map((desloc) =>
      String.fromCharCode(((idiomaCodigo >> desloc) & 0x1f) + 0x60))
      .join('');
    const tkhd = acharCaixa(bytes, trak, 'tkhd');
    const cabecalhoTrilha = tkhd ? {
      id: vista.getUint32(tkhd.dados + 12),
      flags: vista.getUint32(tkhd.dados) & 0xffffff,
      criadoEm: isoDoInstanteMac(vista.getUint32(tkhd.dados + 4)),
      modificadoEm: isoDoInstanteMac(vista.getUint32(tkhd.dados + 8)),
      duracaoMs: vista.getUint32(tkhd.dados + 20),
      matriz: Array.from({ length: 9 }, (_, i) =>
        vista.getUint32(tkhd.dados + 40 + i * 4)),
      largura: vista.getUint32(tkhd.dados + 76) / 65536,
      altura: vista.getUint32(tkhd.dados + 80) / 65536,
    } : null;
    const stbl = caminhoCaixas(bytes, trak, ['mdia', 'minf', 'stbl']);
    const stsd = acharCaixa(bytes, stbl, 'stsd');
    const entradaInicio = stsd.dados + 8;
    const formato = new TextDecoder('latin1').decode(bytes.subarray(entradaInicio + 4, entradaInicio + 8));
    const lerTabela = (tipo, campos) => {
      const caixa = acharCaixa(bytes, stbl, tipo);
      if (!caixa) return [];
      const total = vista.getUint32(caixa.dados + 4);
      const linhas = [];
      let pos = caixa.dados + 8;
      for (let i = 0; i < total; i++) {
        const linha = [];
        for (let c = 0; c < campos; c++) { linha.push(vista.getUint32(pos)); pos += 4; }
        linhas.push(linha);
      }
      return linhas;
    };
    const stts = lerTabela('stts', 2);
    const duracoes = [];
    for (const [quantidade, delta] of stts) {
      for (let i = 0; i < quantidade; i++) duracoes.push(delta);
    }
    const caixaStsz = acharCaixa(bytes, stbl, 'stsz');
    const tamanhoFixo = vista.getUint32(caixaStsz.dados + 4);
    const totalAmostras = vista.getUint32(caixaStsz.dados + 8);
    const tamanhos = [];
    for (let i = 0; i < totalAmostras; i++) {
      tamanhos.push(tamanhoFixo || vista.getUint32(caixaStsz.dados + 12 + i * 4));
    }
    const caixaOffsets = acharCaixa(bytes, stbl, 'stco') || acharCaixa(bytes, stbl, 'co64');
    const offsets64 = caixaOffsets.tipo === 'co64';
    const totalChunks = vista.getUint32(caixaOffsets.dados + 4);
    const stsc = lerTabela('stsc', 3);
    const deslocamentos = [];
    let indice = 0;
    for (let chunk = 1; chunk <= totalChunks && indice < totalAmostras; chunk++) {
      let porChunk = 0;
      for (const [primeiro, quantidade] of stsc) if (primeiro <= chunk) porChunk = quantidade;
      let pos = offsets64
        ? Number(vista.getBigUint64(caixaOffsets.dados + 8 + (chunk - 1) * 8))
        : vista.getUint32(caixaOffsets.dados + 8 + (chunk - 1) * 4);
      for (let i = 0; i < porChunk && indice < totalAmostras; i++, indice++) {
        deslocamentos.push(pos);
        pos += tamanhos[indice];
      }
    }
    const elst = caminhoCaixas(bytes, trak, ['edts', 'elst']);
    const edicao = elst && vista.getUint32(elst.dados + 4) > 0
      ? { duracaoMs: vista.getUint32(elst.dados + 8), mediaTime: vista.getInt32(elst.dados + 12) }
      : null;
    const caixaNome = caminhoCaixas(bytes, trak, ['udta', 'name']);
    const caixaChap = caminhoCaixas(bytes, trak, ['tref', 'chap']);
    const trilha = { manipulador, formato, timescale, duracaoMedia,
      id: cabecalhoTrilha ? cabecalhoTrilha.id : null,
      nome: caixaNome
        ? new TextDecoder('utf-8').decode(
            bytes.subarray(caixaNome.dados, caixaNome.fim)) : null,
      referenciaCapitulos: caixaChap
        ? Array.from({ length: (caixaChap.fim - caixaChap.dados) / 4 },
            (_, i) => vista.getUint32(caixaChap.dados + i * 4)) : null,
      idioma, cabecalhoTrilha,
      criadoEm: isoDoInstanteMac(
        vista.getUint32(mdhd.dados + (versaoMdhd === 1 ? 4 : 4))),
      modificadoEm: isoDoInstanteMac(
        vista.getUint32(mdhd.dados + (versaoMdhd === 1 ? 12 : 8))),
      totalAmostras, bytesAmostras: tamanhos.reduce((s, t) => s + t, 0),
      tamanhos, deslocamentos, duracoes, edicao,
      duracaoSegundos: timescale ? duracaoMedia / timescale : 0 };
    trilha.taxaBitsPorSegundo = trilha.duracaoSegundos
      ? Math.round(trilha.bytesAmostras * 8 / trilha.duracaoSegundos) : 0;
    if (manipulador === 'vide') {
      trilha.largura = vista.getUint16(entradaInicio + 32);
      trilha.altura = vista.getUint16(entradaInicio + 34);
      const tamanhoEntrada = vista.getUint32(entradaInicio);
      for (const filha of caixasMp4(bytes, entradaInicio + 86, entradaInicio + tamanhoEntrada)) {
        if (filha.tipo === 'avcC') {
          trilha.avcC = bytes.slice(filha.dados, filha.fim);
          if (trilha.avcC.length >= 4) {
            trilha.perfilCodec = trilha.avcC[1];
            trilha.nivelCodec = trilha.avcC[3] / 10;
            trilha.codec = `avc1.${[trilha.avcC[1], trilha.avcC[2],
              trilha.avcC[3]].map((b) =>
              b.toString(16).padStart(2, '0')).join('')}`;
          }
        }
        if (filha.tipo === 'btrt') {
          trilha.taxaDeclarada = {
            bufferBytes: vista.getUint32(filha.dados),
            maximaBps: vista.getUint32(filha.dados + 4),
            mediaBps: vista.getUint32(filha.dados + 8) };
        }
        if (filha.tipo === 'pasp') {
          trilha.pixel = { largura: vista.getUint32(filha.dados),
            altura: vista.getUint32(filha.dados + 4) };
        }
        if (filha.tipo === 'colr') {
          trilha.cor = { tipo: new TextDecoder('latin1').decode(bytes.subarray(filha.dados, filha.dados + 4)),
            primarias: vista.getUint16(filha.dados + 4),
            transferencia: vista.getUint16(filha.dados + 6),
            matriz: vista.getUint16(filha.dados + 8),
            faixaCompleta: (vista.getUint8(filha.dados + 10) & 0x80) !== 0 };
        }
      }
      const caixaCtts = acharCaixa(bytes, stbl, 'ctts');
      const apresentacoes = [];
      let decodificacao = 0;
      const deslocCtts = new Array(totalAmostras).fill(0);
      if (caixaCtts) {
        const versaoCtts = vista.getUint8(caixaCtts.dados);
        const total = vista.getUint32(caixaCtts.dados + 4);
        let pos = caixaCtts.dados + 8;
        let cursor = 0;
        for (let i = 0; i < total; i++) {
          const quantidade = vista.getUint32(pos);
          const desloc = versaoCtts === 1 ? vista.getInt32(pos + 4) : vista.getUint32(pos + 4);
          for (let j = 0; j < quantidade && cursor < totalAmostras; j++, cursor++) {
            deslocCtts[cursor] = desloc;
          }
          pos += 8;
        }
      }
      for (let i = 0; i < totalAmostras; i++) {
        apresentacoes.push(decodificacao + deslocCtts[i] - (edicao ? edicao.mediaTime : 0));
        decodificacao += duracoes[i] || 0;
      }
      trilha.quadrosApresentacao = apresentacoes.map((t) =>
        Math.round(t * QUADROS_POR_SEGUNDO / timescale));
      const stss = lerTabela('stss', 1).map((l) => l[0] - 1);
      trilha.quadrosChave = stss.length ? stss.length : totalAmostras;
    }
    if (manipulador === 'soun') {
      trilha.canais = vista.getUint16(entradaInicio + 24);
      trilha.amostragemHz = vista.getUint32(entradaInicio + 32) / 65536;
      const tamanhoEntrada = vista.getUint32(entradaInicio);
      for (const filha of caixasMp4(bytes, entradaInicio + 36,
          entradaInicio + tamanhoEntrada)) {
        if (filha.tipo === 'btrt') {
          trilha.taxaDeclarada = {
            bufferBytes: vista.getUint32(filha.dados),
            maximaBps: vista.getUint32(filha.dados + 4),
            mediaBps: vista.getUint32(filha.dados + 8) };
        }
        if (filha.tipo === 'esds' && filha.fim - filha.dados >= 24) {
          // Taxas declaradas no descritor AAC, máxima e média.
          trilha.taxaDescritor = {
            maximaBps: vista.getUint32(filha.dados + 16),
            mediaBps: vista.getUint32(filha.dados + 20) };
        }
      }
    }
    trilhas.push(trilha);
  }
  const textos = trilhas.filter((t) => t.manipulador === 'text');
  return { trilhas, cabecalhoFilme, metadadosDescritivos: descritivos,
    video: trilhas.find((t) => t.manipulador === 'vide') || null,
    audio: trilhas.find((t) => t.manipulador === 'soun') || null,
    legenda: textos.find((t) => t.nome === 'Legenda') || null,
    capitulos: textos.find((t) => t.nome === 'Capítulos') || null };
}
export async function analisarMp4CompletoArquivo(arquivo) {
  let pos = 0;
  let moov = null;
  let ftyp = null;
  let caudaIncompleta = null;
  const caixasTopo = [];
  while (pos + 8 <= arquivo.size) {
    const cabecalho = await lerFatia(arquivo, pos, Math.min(arquivo.size, pos + 16));
    const vista = new DataView(cabecalho.buffer, cabecalho.byteOffset, cabecalho.byteLength);
    let tamanho = vista.getUint32(0);
    const tipo = new TextDecoder('latin1').decode(cabecalho.subarray(4, 8));
    if (tamanho === 1) tamanho = Number(vista.getBigUint64(8));
    else if (tamanho === 0) tamanho = arquivo.size - pos;
    if (tamanho < 8 || pos + tamanho > arquivo.size) {
      caudaIncompleta = { tipo, inicio: pos, tamanhoDeclarado: tamanho,
        bytesArquivo: arquivo.size };
      break;
    }
    caixasTopo.push({ tipo, inicio: pos, tamanho });
    if (tipo === 'ftyp') {
      const conteudo = await lerFatia(arquivo, pos + 8, pos + tamanho);
      ftyp = { marcaPrincipal: new TextDecoder('latin1')
          .decode(conteudo.subarray(0, 4)),
        versaoMenor: conteudo.length >= 8
          ? new DataView(conteudo.buffer, conteudo.byteOffset,
              conteudo.byteLength).getUint32(4) : null,
        marcasCompativeis: Array.from(
          { length: Math.max(0, (conteudo.length - 8) / 4) },
          (_, i) => new TextDecoder('latin1')
            .decode(conteudo.subarray(8 + i * 4, 12 + i * 4))) };
    }
    if (tipo === 'moov') moov = await lerFatia(arquivo, pos, pos + tamanho);
    pos += tamanho;
  }
  if (!caudaIncompleta && pos !== arquivo.size) {
    caudaIncompleta = { tipo: null, inicio: pos,
      tamanhoDeclarado: arquivo.size - pos, bytesArquivo: arquivo.size };
  }
  if (!moov) throw new ErroPacote([defeito('estrutura do MP4 gerado', 'moov ausente',
    'MP4 com moov e tabelas de amostras', ROTA_SERVIDOR)]);
  const analise = analisarMoovCompleto(moov);
  // Amostras das faixas de texto lidas do arquivo fechado: legenda e
  // capítulos voltam com tempos e texto para a conferência item a
  // item contra o declarado no pacote.
  // Toda trilha, em qualquer tamanho de arquivo: deslocamento
  // declarado de cada amostra dentro do arquivo e amostra com
  // tamanho positivo. Amostra não alcançada é leitura truncada
  // nomeada na frente dela, nunca aprovação no vazio.
  for (const trilha of analise.trilhas) {
    trilha.deslocamentosForaDoArquivo = [];
    trilha.amostrasVazias = 0;
    for (let i = 0; i < trilha.totalAmostras; i++) {
      const inicio = trilha.deslocamentos[i];
      if (!(trilha.tamanhos[i] > 0)) trilha.amostrasVazias++;
      if (inicio == null || inicio < 0 ||
          inicio + trilha.tamanhos[i] > arquivo.size) {
        trilha.deslocamentosForaDoArquivo.push(
          { indice: i, deslocamento: inicio,
            tamanho: trilha.tamanhos[i], bytesArquivo: arquivo.size });
      }
    }
    if (trilha.manipulador !== 'text') continue;
    trilha.amostrasTexto = [];
    let cursor = 0;
    for (let i = 0; i < trilha.totalAmostras; i++) {
      const inicio = trilha.deslocamentos[i];
      const bytes = await lerFatia(arquivo, inicio,
        inicio + trilha.tamanhos[i]);
      const comprimento = bytes.length >= 2
        ? new DataView(bytes.buffer, bytes.byteOffset,
            bytes.byteLength).getUint16(0) : 0;
      const duracao = (trilha.duracoes[i] || 0) / trilha.timescale;
      trilha.amostrasTexto.push({
        inicio: cursor / trilha.timescale,
        fim: (cursor + (trilha.duracoes[i] || 0)) / trilha.timescale,
        duracao,
        texto: new TextDecoder('utf-8')
          .decode(bytes.subarray(2, 2 + comprimento)) });
      cursor += trilha.duracoes[i] || 0;
    }
  }
  return { ...analise, caixasTopo, ftyp, caudaIncompleta,
    bytesArquivo: arquivo.size };
}

// Montador em fluxo: grava ftyp, reserva o espaço do moov antes dos
// dados de mídia e o cabeçalho do mdat, recebe as amostras
// codificadas na ordem de chegada e fecha com o tamanho do mdat
// corrigido e o moov escrito na reserva, a partir das tabelas
// medidas — índice antes do mdat, sem mover o arquivo depois.
export class MontadorMp4 {
  constructor(escrever, opcoes = {}) {
    this.escrever = escrever; // async (posicao, bytes) => void
    this.preset = presetSaida(opcoes.preset);
    this.metadados = opcoes.metadados || null;
    this.criadoEm = opcoes.criadoEm ||
      (this.metadados && this.metadados.criadoEm) || null;
    this.duracaoQuadros = opcoes.duracaoQuadros || 0;
    this.amostrasAudioPrevistas = opcoes.amostrasAudioPrevistas || 0;
    this.posicao = 0;
    this.inicioMoov = 0;
    this.reservaMoovBytes = 0;
    this.inicioMdat = 0;
    this.video = { amostras: [], avcC: null };
    this.audio = { amostras: [], primingAmostras: 0 };
    this.fila = Promise.resolve();
    this.erro = null;
    // Amostras codificadas chegam em ordem de arquivo e são
    // coalescidas em blocos de escrita: uma amostra AAC tem poucas
    // centenas de bytes e escrever cada uma separadamente no
    // armazenamento privado multiplica as operações do sistema.
    // O bloco fechado é escrito de uma vez, na posição declarada,
    // mantendo a escrita idempotente para nova tentativa.
    this.blocoPartes = [];
    this.blocoBytes = 0;
    this.blocoPosicao = 0;
    this.bytesPendentes = 0;
    this.bytesPendentesMaximo = 0;
    this.escritas = 0;
    this.avisosDrenagem = [];
  }
  async iniciar(opcoes = {}) {
    if (opcoes.preset) this.preset = presetSaida(opcoes.preset);
    if (opcoes.metadados) this.metadados = opcoes.metadados;
    if (opcoes.criadoEm) this.criadoEm = opcoes.criadoEm;
    if (opcoes.duracaoQuadros) this.duracaoQuadros = opcoes.duracaoQuadros;
    if (opcoes.amostrasAudioPrevistas) {
      this.amostrasAudioPrevistas = opcoes.amostrasAudioPrevistas;
    }
    if (!this.criadoEm) {
      this.criadoEm = (this.metadados && this.metadados.criadoEm) ||
        new Date().toISOString();
    }
    if (!this.metadados) {
      this.metadados = montarMetadadosArquivo(null, this.preset,
        this.criadoEm);
    }
    const ftyp = caixaFtyp();
    await this.escrever(0, ftyp);
    this.escritas++;
    this.inicioMoov = ftyp.length;
    this.reservaMoovBytes = tamanhoReservaMoov({
      duracaoQuadros: this.duracaoQuadros,
      amostrasAudio: this.amostrasAudioPrevistas ||
        Math.ceil((this.duracaoQuadros * AMOSTRAS_POR_QUADRO) / 1024) + 4,
      preset: this.preset, metadados: this.metadados,
      criadoEm: this.criadoEm });
    await this.escrever(this.inicioMoov,
      caixaMp4('free', new Uint8Array(this.reservaMoovBytes - 8)));
    this.escritas++;
    this.inicioMdat = this.inicioMoov + this.reservaMoovBytes;
    const cabecalho = new Uint8Array(16);
    const vista = new DataView(cabecalho.buffer);
    vista.setUint32(0, 1);
    cabecalho.set(new TextEncoder().encode('mdat'), 4);
    await this.escrever(this.inicioMdat, cabecalho);
    this.escritas++;
    this.posicao = this.inicioMdat + 16;
    this.blocoPosicao = this.posicao;
  }
  _enfileirarEscrita(posicao, bytes) {
    this.bytesPendentes += bytes.length;
    this.bytesPendentesMaximo = Math.max(
      this.bytesPendentesMaximo, this.bytesPendentes);
    this.fila = this.fila.then(async () => {
      await this.escrever(posicao, bytes);
      this.escritas++;
    }).catch((erro) => { this.erro = this.erro || erro; })
      .finally(() => {
        this.bytesPendentes -= bytes.length;
        const avisos = this.avisosDrenagem;
        this.avisosDrenagem = [];
        for (const resolver of avisos) resolver();
      });
  }
  _fecharBloco() {
    if (!this.blocoBytes) return;
    let bloco;
    if (this.blocoPartes.length === 1) {
      bloco = this.blocoPartes[0];
    } else {
      bloco = new Uint8Array(this.blocoBytes);
      let pos = 0;
      for (const parte of this.blocoPartes) {
        bloco.set(parte, pos);
        pos += parte.length;
      }
    }
    const posicao = this.blocoPosicao;
    this.blocoPartes = [];
    this.blocoBytes = 0;
    this.blocoPosicao = this.posicao;
    this._enfileirarEscrita(posicao, bloco);
  }
  _adicionar(bytes) {
    if (!this.blocoBytes) this.blocoPosicao = this.posicao;
    this.blocoPartes.push(bytes);
    this.blocoBytes += bytes.length;
    this.posicao += bytes.length;
    if (this.blocoBytes >= 512 * 1024) this._fecharBloco();
  }
  adicionarVideo(bytes, quadro, chave) {
    const amostra = { tamanho: bytes.length, deslocamento: this.posicao, quadro, chave };
    this.video.amostras.push(amostra);
    this._adicionar(bytes);
    return amostra;
  }
  adicionarAudio(bytes, duracaoAmostras) {
    const amostra = { tamanho: bytes.length, deslocamento: this.posicao, duracaoAmostras };
    this.audio.amostras.push(amostra);
    this._adicionar(bytes);
    return amostra;
  }
  // Contrafluxo da escrita: quem alimenta aguarda aqui quando os
  // blocos aguardando o armazenamento passam do limite, para a
  // memória não acumular o arquivo em formação se a escrita atrasar.
  async aguardarLimite(limiteBytes, sinal = null) {
    let pendentesAnterior = this.bytesPendentes + this.blocoBytes;
    let ultimoAvanco = agoraAtivo();
    while (this.bytesPendentes + this.blocoBytes > limiteBytes) {
      if (sinal && sinal.cancelado) throw new ErroCancelamento();
      if (this.erro) throw this.erro;
      const pendentes = this.bytesPendentes + this.blocoBytes;
      if (pendentes < pendentesAnterior) {
        pendentesAnterior = pendentes;
        ultimoAvanco = agoraAtivo();
      } else if (agoraAtivo() - ultimoAvanco > 20000) {
        throw new Error('escrita do vídeo parada por 20 s no armazenamento do aparelho');
      }
      this._fecharBloco();
      await new Promise((resolver) => {
        const limite = setTimeout(resolver, 250);
        this.avisosDrenagem.push(() => { clearTimeout(limite); resolver(); });
      });
    }
    if (this.erro) throw this.erro;
  }
  // Fecha o bloco em formação e espera a escrita drenar: é o que
  // torna um ponto de retomada durável antes de guardar o estado.
  async drenar() {
    this._fecharBloco();
    await this.fila;
    if (this.erro) throw this.erro;
  }
  async finalizar(duracaoQuadros) {
    // Amostras de texto da legenda e dos capítulos fecham o mdat,
    // depois do vídeo e do áudio, nos tempos declarados; os
    // deslocamentos reais delas entram nas tabelas do moov.
    const texto = amostrasTextoMetadados(this.metadados,
      duracaoQuadros / QUADROS_POR_SEGUNDO);
    const deslocamentosTexto = { legenda: [], capitulos: [] };
    for (const [campo, amostras] of Object.entries(texto)) {
      for (const amostra of amostras) {
        deslocamentosTexto[campo].push(this.posicao);
        this._adicionar(amostra.bytes);
      }
    }
    this._fecharBloco();
    await this.fila;
    if (this.erro) throw this.erro;
    const tamanhoMdat = this.posicao - this.inicioMdat;
    const cabecalho = new Uint8Array(16);
    const vista = new DataView(cabecalho.buffer);
    vista.setUint32(0, 1);
    cabecalho.set(new TextEncoder().encode('mdat'), 4);
    vista.setBigUint64(8, BigInt(tamanhoMdat));
    await this.escrever(this.inicioMdat, cabecalho);
    this.escritas++;
    const moovSemPreenchimento = construirMoov({ duracaoQuadros,
      video: this.video, audio: this.audio, preset: this.preset,
      metadados: this.metadados, criadoEm: this.criadoEm,
      deslocamentosTexto });
    const preenchimento = this.reservaMoovBytes -
      moovSemPreenchimento.length;
    if (preenchimento < 0) {
      throw new ErroPacote([defeito('índice do MP4 gerado',
        `${moovSemPreenchimento.length} bytes de moov`,
        `reserva de ${this.reservaMoovBytes} bytes antes do mdat`,
        ROTA_SERVIDOR)]);
    }
    const moov = preenchimento >= 8
      ? construirMoov({ duracaoQuadros, video: this.video,
          audio: this.audio, preset: this.preset,
          metadados: this.metadados, criadoEm: this.criadoEm,
          preenchimentoBytes: preenchimento, deslocamentosTexto })
      : moovSemPreenchimento;
    await this.escrever(this.inicioMoov, moov);
    this.escritas++;
    return { bytesArquivo: this.posicao, bytesMoov: moov.length,
      inicioMoov: this.inicioMoov, reservaMoovBytes: this.reservaMoovBytes,
      bytesMdat: tamanhoMdat, escritas: this.escritas,
      bytesPendentesMaximo: this.bytesPendentesMaximo };
  }
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
// Espera a fila do codificador drenar acordando no evento de saída
// da fila quando ele chega, com sondagem curta de reserva: o
// evento sozinho já quantizou a renderização neste aparelho —
// quando ele não chega, cada espera só terminava no prazo longo —
// e a sondagem sozinha acorda o processo centenas de vezes por
// peça. Os dois juntos acordam no primeiro sinal, nunca depois
// da sondagem de 2 ms. Fila parada além do limite vira defeito
// nomeado, sem espera sem fim.
async function aguardarFila(codificador, limite, sinal) {
  let tamanhoAnterior = codificador.encodeQueueSize;
  let ultimoAvanco = agoraAtivo();
  while (codificador.encodeQueueSize > limite) {
    if (sinal && sinal.cancelado) throw new ErroCancelamento();
    if (codificador.encodeQueueSize < tamanhoAnterior) {
      tamanhoAnterior = codificador.encodeQueueSize;
      ultimoAvanco = agoraAtivo();
    } else if (agoraAtivo() - ultimoAvanco > 20000) {
      throw new ErroPacote([defeito('codificação no aparelho',
        `fila parada em ${codificador.encodeQueueSize} por 20 s`,
        'fila do codificador drenando', ROTA_SERVIDOR)]);
    }
    await new Promise((resolver) => {
      const anterior = codificador.ondequeue;
      const aoDrenar = () => {
        clearTimeout(prazo);
        if (codificador.ondequeue === aoDrenar) {
          codificador.ondequeue = anterior || null;
        }
        resolver();
      };
      const prazo = setTimeout(aoDrenar, 2);
      codificador.ondequeue = aoDrenar;
    });
  }
}

// Entrega do arquivo fechado com tamanho conferido: o tamanho do
// arquivo entregue igual aos bytes montados governa conferência e
// salvamento. Tamanho divergente dispara releitura do arquivo
// fechado, com espera curta entre leituras, até o tamanho fechar;
// persistindo a divergência, a remontagem a partir das partes
// preservadas repete a entrega sem recodificar, e a divergência que
// permanece nasce como defeito nomeado de leitura truncada do
// arquivo fechado, com os dois tamanhos declarados.
export async function entregarArquivoFechado(lerArquivo, bytesMontados,
    opcoes = {}) {
  const limiteLeituras = opcoes.limiteLeituras || 6;
  const aguardar = opcoes.esperar || esperar;
  let arquivo = null;
  let leituras = 0;
  let remontagens = 0;
  const lerAteFechar = async () => {
    for (let tentativa = 0; tentativa < limiteLeituras; tentativa++) {
      arquivo = await lerArquivo();
      leituras++;
      if (arquivo && arquivo.size === bytesMontados) return true;
      if (tentativa + 1 < limiteLeituras) {
        if (opcoes.aoRelendo) {
          opcoes.aoRelendo({ leituras,
            tamanhoEntregue: arquivo ? arquivo.size : 0, bytesMontados });
        }
        await aguardar(Math.min(2000, 250 * 2 ** tentativa));
      }
    }
    return !!(arquivo && arquivo.size === bytesMontados);
  };
  let fechou = await lerAteFechar();
  if (!fechou && opcoes.remontar) {
    remontagens++;
    if (opcoes.aoRemontando) {
      opcoes.aoRemontando({ tamanhoEntregue: arquivo ? arquivo.size : 0,
        bytesMontados });
    }
    await opcoes.remontar();
    fechou = await lerAteFechar();
  }
  const tamanhoEntregue = arquivo ? arquivo.size : 0;
  return { arquivo, bytesMontados, tamanhoEntregue, leituras,
    remontagens, tamanhoFechado: fechou,
    defeitoLeituraTruncada: fechou ? null
      : defeito('leitura truncada do arquivo fechado',
          `${tamanhoEntregue} bytes entregues`,
          `${bytesMontados} bytes montados`, ROTA_SERVIDOR) };
}

// Conferência do arquivo gerado, lido de volta: especificações
// medidas contra os valores vigentes, com defeito nomeado e rota,
// e identidade dos dois canais medida decodificando o início do AAC.
export async function conferirArquivoGerado(arquivo, esperado) {
  const analise = await analisarMp4CompletoArquivo(arquivo);
  const { video, audio } = analise;
  const preset = presetSaida(esperado && esperado.preset);
  const metadadosEsperados = esperado && esperado.metadados;
  const conferencias = [];
  const defeitos = [];
  // Garantia ampla, item a item: tudo que o pacote declara e o
  // arquivo deve conter é relido do arquivo e comparado com o
  // declarado — metadados nas três famílias, capas, legenda,
  // capítulos nas duas formas e dados técnicos. Nenhum item
  // declarado sem conferência correspondente, nenhum item conferido
  // só pela declaração, nenhuma aprovação no vazio: divergência,
  // ausência ou leitura não alcançada é defeito nomeado do item.
  const itensConferidos = [];
  const resumirValor = (valor) => {
    if (valor == null) return null;
    if (valor instanceof Uint8Array) return `${valor.length} bytes`;
    const texto = Array.isArray(valor) ? valor.join(' ') : String(valor);
    return texto.length > 300 ? `${texto.slice(0, 300)}…` : texto;
  };
  const item = (id, titulo, declarado, lido, ok) => {
    itensConferidos.push({ id, titulo, ok: !!ok,
      declarado: resumirValor(declarado), lido: resumirValor(lido) });
    if (!ok) {
      defeitos.push(defeito(titulo,
        lido == null ? 'ausente no arquivo' : resumirValor(lido),
        declarado == null ? 'ausente, como declarado'
          : resumirValor(declarado), ROTA_SERVIDOR));
    }
    return !!ok;
  };
  const igual = (a, b) => JSON.stringify(a ?? null) ===
    JSON.stringify(b ?? null);
  // A conferência geral resume o setor na tela; o defeito nomeado
  // nasce uma única vez, no item de setor do inventário que prova o
  // mesmo fato. Só fato sem item correspondente nasce aqui.
  const COBERTOS_POR_ITEM = new Set(['estrutura', 'video',
    'nivel-codec', 'taxa-video', 'cor', 'rotacao', 'audio',
    'taxa-audio', 'idioma-audio', 'duracao', 'taxa-declarada',
    'leitura-truncada-amostras', 'audio-amostras', 'dual-mono']);
  const conferir = (id, titulo, ok, detalhe, medido, vigente) => {
    conferencias.push({ id, titulo, ok, detalhe });
    const coberto = COBERTOS_POR_ITEM.has(id) ||
      (id === 'metadados' && !!metadadosEsperados);
    if (!ok && !coberto) {
      defeitos.push(defeito(titulo, medido, vigente, ROTA_SERVIDOR));
    }
  };
  const estruturaOk =
    analise.caixasTopo.map((c) => c.tipo).join(',') === 'ftyp,moov,mdat' &&
    !analise.caudaIncompleta;
  item('estrutura.caixas', 'Estrutura — caixas de topo',
    'ftyp,moov,mdat',
    analise.caixasTopo.map((c) => c.tipo).join(',') +
      (analise.caudaIncompleta
        ? ` + cauda incompleta em ${analise.caudaIncompleta.inicio}` : ''),
    estruturaOk);
  item('estrutura.ftyp', 'Estrutura — marcas do arquivo',
    'isom, versão menor 512, compatíveis isom iso2 avc1 mp41',
    analise.ftyp ? `${analise.ftyp.marcaPrincipal}, versão menor ` +
      `${analise.ftyp.versaoMenor}, compatíveis ` +
      analise.ftyp.marcasCompativeis.join(' ') : null,
    !!analise.ftyp && analise.ftyp.marcaPrincipal === 'isom' &&
      analise.ftyp.versaoMenor === 512 &&
      igual(analise.ftyp.marcasCompativeis,
        ['isom', 'iso2', 'avc1', 'mp41']));
  if (esperado && esperado.bytesMontados != null) {
    item('estrutura.tamanho', 'Arquivo inteiro — tamanho',
      `${esperado.bytesMontados} bytes montados`,
      `${arquivo.size} bytes no arquivo`,
      arquivo.size === esperado.bytesMontados);
  }
  conferir('estrutura', 'Estrutura', estruturaOk,
    `índice antes dos dados · ${arquivo.size.toLocaleString('pt-BR')} bytes`,
    analise.caixasTopo.map((c) => c.tipo).join(','), 'ftyp,moov,mdat');
  if (!video || !audio) {
    throw new ErroPacote([defeito('trilhas do MP4 gerado',
      `vídeo ${video ? 'presente' : 'ausente'}, áudio ${audio ? 'presente' : 'ausente'}`,
      'trilha de vídeo e trilha de áudio', ROTA_SERVIDOR)]);
  }
  const quadrosOrdenados = [...video.quadrosApresentacao].sort((a, b) => a - b);
  const sequenciaIntegra = quadrosOrdenados.length === esperado.duracaoQuadros &&
    quadrosOrdenados.every((q, i) => q === i);
  const fpsConstantes = video.duracoes.length === esperado.duracaoQuadros &&
    video.duracoes.every((d) => d === video.timescale / QUADROS_POR_SEGUNDO);
  conferir('video', 'Vídeo H.264',
    video.formato === 'avc1' && video.largura === preset.largura &&
      video.altura === preset.altura && sequenciaIntegra && fpsConstantes,
    `${preset.nome} ${video.largura} × ${video.altura} · ` +
      `${video.totalAmostras.toLocaleString('pt-BR')} quadros a ` +
      `${QUADROS_POR_SEGUNDO} fps · apresentação ` +
      `${sequenciaIntegra ? 'íntegra' : 'com falha'}`,
    `${video.formato} ${video.largura}×${video.altura} ` +
      `${video.totalAmostras} quadros`,
    `avc1 ${preset.largura}×${preset.altura} ` +
      `${esperado.duracaoQuadros} quadros a ${QUADROS_POR_SEGUNDO} fps`);
  const perfisAceitos = { 0x64: 'High', 0x4d: 'Main', 0x42: 'Baseline' };
  conferir('nivel-codec', 'Perfil e nível do codec',
    !!perfisAceitos[video.perfilCodec] &&
      video.nivelCodec >= preset.nivelMinimoCodec &&
      (preset.id !== '4k' || video.perfilCodec !== 0x42),
    `${perfisAceitos[video.perfilCodec] || 'perfil desconhecido'} ` +
      `nível ${video.nivelCodec ? video.nivelCodec.toFixed(1) : '—'}`,
    video.codec || 'sem descrição',
    preset.contratoNivelCodec);
  const taxaVideoMbps = video.taxaBitsPorSegundo / 1000000;
  conferir('taxa-video', 'Taxa de vídeo',
    taxaVideoMbps >= preset.taxaVideoMinimaMbps &&
      taxaVideoMbps <= preset.taxaVideoMaximaMbps,
    `${taxaVideoMbps.toFixed(2).replace('.', ',')} Mbps · faixa ` +
      `${preset.taxaVideoMinimaMbps}–${preset.taxaVideoMaximaMbps}`,
    `${taxaVideoMbps.toFixed(2)} Mbps`,
    `entre ${preset.taxaVideoMinimaMbps} e ` +
      `${preset.taxaVideoMaximaMbps} Mbps em ${preset.nome}`);
  conferir('cor', 'Cor',
    !!video.cor && video.cor.primarias === 1 &&
      video.cor.transferencia === 1 && video.cor.matriz === 1 &&
      !video.cor.faixaCompleta && video.pixel &&
      video.pixel.largura === 1 && video.pixel.altura === 1,
    video.cor ? 'BT.709 limitado, pixel quadrado.' : 'Sem declaração.',
    video.cor ? JSON.stringify(video.cor) : 'ausente',
    'BT.709 limitado, pixel quadrado');
  const matrizNeutra = video.cabecalhoTrilha &&
    video.cabecalhoTrilha.matriz.join(',') === MATRIZ_IDENTIDADE.join(',') &&
    video.cabecalhoTrilha.largura === preset.largura &&
    video.cabecalhoTrilha.altura === preset.altura;
  conferir('rotacao', 'Rotação', !!matrizNeutra,
    matrizNeutra ? 'Neutra, quadro vertical como nasce.'
      : 'Matriz ou dimensões da faixa divergentes.',
    video.cabecalhoTrilha
      ? `${video.cabecalhoTrilha.largura}×${video.cabecalhoTrilha.altura}`
      : 'ausente',
    `rotação neutra em ${preset.largura}×${preset.altura}`);
  const taxaAudioKbps = audio.taxaBitsPorSegundo / 1000;
  conferir('audio', 'Áudio AAC',
    audio.formato === 'mp4a' && audio.canais === 2 && audio.amostragemHz === AMOSTRAGEM_AUDIO,
    `${audio.canais} canais · ${audio.amostragemHz} Hz`, 
    `${audio.formato} ${audio.canais} canais ${audio.amostragemHz} Hz`,
    `mp4a 2 canais ${AMOSTRAGEM_AUDIO} Hz`);
  conferir('taxa-audio', 'Taxa de áudio',
    taxaAudioKbps >= TAXA_AUDIO_MINIMA_KBPS && taxaAudioKbps <= TAXA_AUDIO_MAXIMA_KBPS,
    `${taxaAudioKbps.toFixed(1).replace('.', ',')} kbps · alvo 128`,
    `${taxaAudioKbps.toFixed(1)} kbps`, 'entre 110 e 145 kbps');
  const duracaoEsperada = esperado.duracaoQuadros / QUADROS_POR_SEGUNDO;
  conferir('idioma-audio', 'Idioma do áudio', audio.idioma === 'por',
    audio.idioma === 'por' ? 'Português.' : `Declarado ${audio.idioma}.`,
    audio.idioma, 'por');
  conferir('duracao', 'Duração',
    Math.abs((audio.edicao ? audio.edicao.duracaoMs / 1000 : audio.duracaoSegundos) - duracaoEsperada) <= 0.05 &&
      Math.abs(video.duracaoSegundos - duracaoEsperada) <= 0.05 &&
      !!analise.cabecalhoFilme &&
      Math.abs(analise.cabecalhoFilme.duracaoSegundos - duracaoEsperada) <= 0.05,
    `${video.duracaoSegundos.toFixed(2).replace('.', ',')} s`,
    `${video.duracaoSegundos.toFixed(2)} s`, `${duracaoEsperada.toFixed(2)} s`);
  // Taxas declaradas iguais às medidas, vídeo e áudio.
  const taxaDeclaradaConfere = (trilha) => trilha.taxaDeclarada &&
    Math.abs(trilha.taxaDeclarada.mediaBps -
      trilha.taxaBitsPorSegundo) <= 1 &&
    trilha.taxaDeclarada.maximaBps >= trilha.taxaDeclarada.mediaBps;
  conferir('taxa-declarada', 'Taxa declarada no arquivo',
    taxaDeclaradaConfere(video) && taxaDeclaradaConfere(audio),
    `vídeo ${video.taxaDeclarada
      ? (video.taxaDeclarada.mediaBps / 1000000).toFixed(2).replace('.', ',')
      : '—'} Mbps, áudio ${audio.taxaDeclarada
      ? (audio.taxaDeclarada.mediaBps / 1000).toFixed(1).replace('.', ',')
      : '—'} kbps, como medido`,
    JSON.stringify({ video: video.taxaDeclarada || null,
      audio: audio.taxaDeclarada || null }),
    'média e máxima declaradas iguais às medidas');
  // Descritivos lidos de volta: autor, título, descrição, data única
  // de criação e codificador, verdadeiros e coerentes com a pauta.
  const lidos = analise.metadadosDescritivos || {};
  const dataUnica = !!lidos.criadoEm &&
    analise.cabecalhoFilme &&
    analise.cabecalhoFilme.criadoEm === lidos.criadoEm &&
    analise.cabecalhoFilme.modificadoEm === lidos.criadoEm &&
    video.criadoEm === lidos.criadoEm &&
    audio.criadoEm === lidos.criadoEm;
  // Cada fato declarado confere na família iTunes, no espelho
  // QuickTime e nas caixas 3GPP, sem divergência entre elas; capa,
  // legenda e capítulos conferem com o declarado no pacote.
  const esperadoMeta = metadadosEsperados || {};
  const hashtagsEsperadas = esperadoMeta.palavrasChave || [];
  const igualLista = (a, b) => Array.isArray(a) && Array.isArray(b) &&
    a.length === b.length && a.every((v, i) => v === b[i]);
  const qt = lidos.quicktime || {};
  const tres = lidos.tresGpp || {};
  const capasEsperadas = esperadoMeta.capas || [];
  const capasOk = capasEsperadas.length
    ? Array.isArray(lidos.capas) &&
      lidos.capas.length === capasEsperadas.length &&
      lidos.capas.every((capa, i) =>
        capa.tipo === capasEsperadas[i].tipo &&
        capa.bytes === capasEsperadas[i].bytes.length)
    : !lidos.capas;
  const frasesEsperadas = esperadoMeta.legendaEmbutida
    ? esperadoMeta.legendaEmbutida.frases : [];
  const amostrasLegenda = analise.legenda
    ? (analise.legenda.amostrasTexto || []).filter((a) => a.texto) : [];
  const legendaOk = frasesEsperadas.length
    ? !!analise.legenda && analise.legenda.formato === 'tx3g' &&
      analise.legenda.idioma === 'por' &&
      amostrasLegenda.length === frasesEsperadas.length &&
      amostrasLegenda.every((amostra, i) =>
        amostra.texto === frasesEsperadas[i].texto &&
        Math.abs(amostra.inicio - frasesEsperadas[i].inicio) <= 0.001 &&
        Math.abs(amostra.fim - frasesEsperadas[i].fim) <= 0.001)
    : !analise.legenda;
  const capitulosEsperados = esperadoMeta.capitulos || [];
  const amostrasCapitulos = analise.capitulos
    ? (analise.capitulos.amostrasTexto || []).filter((a) => a.texto) : [];
  const capitulosOk = capitulosEsperados.length
    ? !!analise.capitulos && analise.capitulos.formato === 'tx3g' &&
      igualLista(video.referenciaCapitulos, [analise.capitulos.id]) &&
      amostrasCapitulos.length === capitulosEsperados.length &&
      amostrasCapitulos.every((amostra, i) =>
        amostra.texto === capitulosEsperados[i].nome &&
        Math.abs(amostra.inicio - capitulosEsperados[i].inicio) <= 0.001) &&
      Array.isArray(lidos.capitulosChpl) &&
      lidos.capitulosChpl.length === capitulosEsperados.length &&
      lidos.capitulosChpl.every((capitulo, i) =>
        capitulo.nome === capitulosEsperados[i].nome &&
        Math.abs(capitulo.inicio - capitulosEsperados[i].inicio) <= 0.001)
    : !analise.capitulos;
  const descritivosOk = metadadosEsperados
    ? lidos.autor === esperadoMeta.autor &&
      lidos.titulo === esperadoMeta.titulo &&
      lidos.tituloOrdenacao === esperadoMeta.tituloOrdenacao &&
      lidos.autorColecao === esperadoMeta.autorColecao &&
      lidos.colecao === esperadoMeta.colecao &&
      lidos.rede === esperadoMeta.autor &&
      lidos.programa === esperadoMeta.colecao &&
      (esperadoMeta.editoria ? lidos.editoria === esperadoMeta.editoria
        : !lidos.editoria) &&
      lidos.categoria === esperadoMeta.categoria &&
      igualLista(lidos.palavrasChave || [], hashtagsEsperadas) &&
      lidos.descricao === esperadoMeta.descricao &&
      (esperadoMeta.descricaoLonga
        ? lidos.descricaoLonga === esperadoMeta.descricaoLonga
        : !lidos.descricaoLonga) &&
      lidos.criadoEm === esperadoMeta.criadoEm &&
      lidos.codificador === esperadoMeta.codificador &&
      lidos.genero === esperadoMeta.genero &&
      lidos.copyright === esperadoMeta.copyright &&
      lidos.comentario === preset.nome &&
      (esperadoMeta.identificador
        ? lidos.identificador === esperadoMeta.identificador &&
          lidos.identificadorEpisodio === esperadoMeta.identificador
        : !lidos.identificador) &&
      lidos.tipoMidiaCodigo === 9 && lidos.altaDefinicao === 1 &&
      (esperadoMeta.url ? lidos.url === esperadoMeta.url : !lidos.url) &&
      (esperadoMeta.localDoFato
        ? lidos.localDoFato === esperadoMeta.localDoFato : !lidos.localDoFato) &&
      (esperadoMeta.perfisECreditos
        ? lidos.perfisECreditos === esperadoMeta.perfisECreditos
        : !lidos.perfisECreditos) &&
      (esperadoMeta.formato ? lidos.formato === esperadoMeta.formato
        : !lidos.formato) &&
      qt.title === esperadoMeta.titulo && qt.author === esperadoMeta.autor &&
      qt.artist === esperadoMeta.autor && qt.album === esperadoMeta.colecao &&
      qt.genre === esperadoMeta.genero &&
      qt.description === esperadoMeta.descricao &&
      qt.comment === preset.nome && qt.copyright === esperadoMeta.copyright &&
      (qt.keywords || '') === hashtagsEsperadas.join(' ') &&
      qt.creationdate === esperadoMeta.criadoEm &&
      qt.software === esperadoMeta.codificador &&
      (esperadoMeta.localDoFato
        ? qt['location.name'] === esperadoMeta.localDoFato
        : !qt['location.name']) &&
      tres.titulo === esperadoMeta.titulo &&
      tres.descricao === esperadoMeta.descricao &&
      tres.autor === esperadoMeta.autor &&
      tres.realizador === esperadoMeta.autor &&
      tres.genero === esperadoMeta.genero &&
      tres.copyright === esperadoMeta.copyright &&
      igualLista(tres.palavrasChave || [], hashtagsEsperadas) &&
      tres.colecao === esperadoMeta.colecao &&
      capasOk && legendaOk && capitulosOk && dataUnica
    : !!(lidos.autor && lidos.titulo && lidos.descricao &&
        lidos.codificador && dataUnica);
  conferir('metadados', 'Metadados da pauta', descritivosOk,
    descritivosOk
      ? `Autor ${lidos.autor}, título, descrições e ` +
        `${hashtagsEsperadas.length} hashtags da pauta nas três ` +
        `famílias, ${capasEsperadas.length} capas, ` +
        `${frasesEsperadas.length} frases de legenda, ` +
        `${capitulosEsperados.length} capítulos, criação ` +
        `${lidos.criadoEm}, ${lidos.codificador}.`
      : `Lido autor ${lidos.autor || 'ausente'}, título ` +
        `${lidos.titulo || 'ausente'}, hashtags ` +
        `${(lidos.palavrasChave || []).join(' ') || 'ausentes'}, ` +
        `capas ${lidos.capas ? lidos.capas.length : 0}, legenda ` +
        `${analise.legenda ? 'presente' : 'ausente'}, capítulos ` +
        `${analise.capitulos ? 'presente' : 'ausente'}, criação ` +
        `${lidos.criadoEm || 'ausente'}, codificador ` +
        `${lidos.codificador || 'ausente'}.`,
    JSON.stringify({ ...lidos,
      capas: lidos.capas ? lidos.capas.map((capa) => ({
        tipo: capa.tipo, bytes: capa.bytes })) : null,
      legenda: analise.legenda
        ? amostrasLegenda.map((a) => a.texto) : null,
      capitulos: analise.capitulos
        ? amostrasCapitulos.map((a) => a.texto) : null }),
    metadadosEsperados
      ? 'todos os metadados declarados gravados nas três famílias, ' +
        'capa, legenda e capítulos como declarados, data única de ' +
        'criação e codificador real'
      : 'autor, título, descrição, data única e codificador gravados');

  // Inventário completo conferido item a item, declarado × lido.
  // Dados técnicos de cada trilha e do filme.
  const duracaoFilme = analise.cabecalhoFilme
    ? analise.cabecalhoFilme.duracaoSegundos : null;
  item('tecnico.duracao-filme', 'Duração do filme',
    `${duracaoEsperada.toFixed(2)} s`,
    duracaoFilme == null ? null : `${duracaoFilme.toFixed(2)} s`,
    duracaoFilme != null &&
      Math.abs(duracaoFilme - duracaoEsperada) <= 0.05);
  const trilhasEsperadas = [
    { trilha: video, nome: 'Vídeo', manipulador: 'vide', id: 1 },
    { trilha: audio, nome: 'Áudio', manipulador: 'soun', id: 2 },
    ...(frasesEsperadas.length
      ? [{ trilha: analise.legenda, nome: 'Legenda',
          manipulador: 'text', id: 3 }] : []),
    ...(capitulosEsperados.length
      ? [{ trilha: analise.capitulos, nome: 'Capítulos',
          manipulador: 'text', id: 4 }] : []),
  ];
  for (const esperada of trilhasEsperadas) {
    const t = esperada.trilha;
    const base = `trilha.${esperada.nome.toLowerCase()}`;
    item(`${base}.presenca`, `Trilha ${esperada.nome} — presença e nome`,
      `${esperada.manipulador} “${esperada.nome}”, id ${esperada.id}`,
      t ? `${t.manipulador} “${t.nome}”, id ${t.id}` : null,
      !!t && t.manipulador === esperada.manipulador &&
        t.nome === esperada.nome && t.id === esperada.id);
    if (!t) continue;
    item(`${base}.amostras`, `Trilha ${esperada.nome} — amostras`,
      'amostras declaradas, todas com tamanho positivo',
      `${t.totalAmostras} amostras, ${t.amostrasVazias || 0} vazias`,
      t.totalAmostras > 0 && !(t.amostrasVazias > 0));
    item(`${base}.deslocamentos`,
      `Trilha ${esperada.nome} — amostras dentro do arquivo`,
      `todas dentro dos ${arquivo.size} bytes`,
      (t.deslocamentosForaDoArquivo || []).length
        ? `${t.deslocamentosForaDoArquivo.length} fora do arquivo, ` +
          `primeira no deslocamento ` +
          `${t.deslocamentosForaDoArquivo[0].deslocamento}`
        : `todas dentro dos ${arquivo.size} bytes`,
      !(t.deslocamentosForaDoArquivo || []).length);
    item(`${base}.duracao`, `Trilha ${esperada.nome} — duração`,
      `${duracaoEsperada.toFixed(2)} s`,
      `${(t.edicao ? t.edicao.duracaoMs / 1000
        : t.duracaoSegundos).toFixed(2)} s`,
      Math.abs((t.edicao ? t.edicao.duracaoMs / 1000
        : t.duracaoSegundos) - duracaoEsperada) <= 0.05);
    if (metadadosEsperados) {
      item(`${base}.datas`, `Trilha ${esperada.nome} — datas`,
        esperadoMeta.criadoEm,
        `cabeçalho ${t.cabecalhoTrilha
          ? t.cabecalhoTrilha.criadoEm : 'ausente'}, mídia ` +
          `${t.criadoEm}, modificada ${t.modificadoEm}`,
        !!t.cabecalhoTrilha &&
          t.cabecalhoTrilha.criadoEm === esperadoMeta.criadoEm &&
          t.cabecalhoTrilha.modificadoEm === esperadoMeta.criadoEm &&
          t.criadoEm === esperadoMeta.criadoEm &&
          t.modificadoEm === esperadoMeta.criadoEm);
    }
  }
  // Trilha não declarada presente no arquivo também é divergência.
  const nomesDeclarados = new Set(trilhasEsperadas.map((e) => e.nome));
  for (const t of analise.trilhas) {
    if (!nomesDeclarados.has(t.nome)) {
      item(`trilha.extra.${t.id}`, `Trilha não declarada “${t.nome}”`,
        null, `${t.manipulador} “${t.nome}”, id ${t.id}`, false);
    }
  }
  item('tecnico.video-formato', 'Vídeo — formato e dimensões',
    `avc1 ${preset.largura}×${preset.altura}`,
    `${video.formato} ${video.largura}×${video.altura}`,
    video.formato === 'avc1' && video.largura === preset.largura &&
      video.altura === preset.altura);
  item('tecnico.video-quadros', 'Vídeo — quadros e apresentação',
    `${esperado.duracaoQuadros} quadros a ${QUADROS_POR_SEGUNDO} fps, ` +
      'apresentação íntegra',
    `${video.totalAmostras} quadros, apresentação ` +
      `${sequenciaIntegra ? 'íntegra' : 'com falha'}, ` +
      `${video.quadrosChave} quadros-chave`,
    sequenciaIntegra && fpsConstantes && video.quadrosChave > 0);
  item('tecnico.codec', 'Vídeo — codec, perfil e nível',
    preset.contratoNivelCodec,
    `${video.codec || 'sem descrição'}, ` +
      `${perfisAceitos[video.perfilCodec] || 'perfil desconhecido'} ` +
      `nível ${video.nivelCodec || '—'}`,
    !!perfisAceitos[video.perfilCodec] &&
      video.nivelCodec >= preset.nivelMinimoCodec &&
      (preset.id !== '4k' || video.perfilCodec !== 0x42));
  item('tecnico.taxa-video', 'Vídeo — taxa entregue',
    `entre ${preset.taxaVideoMinimaMbps} e ` +
      `${preset.taxaVideoMaximaMbps} Mbps`,
    `${taxaVideoMbps.toFixed(2)} Mbps`,
    taxaVideoMbps >= preset.taxaVideoMinimaMbps &&
      taxaVideoMbps <= preset.taxaVideoMaximaMbps);
  item('tecnico.taxa-video-declarada', 'Vídeo — taxa declarada',
    'média igual à medida, máxima ao menos a média',
    video.taxaDeclarada
      ? `média ${(video.taxaDeclarada.mediaBps / 1000000).toFixed(2)} ` +
        `Mbps, máxima ` +
        `${(video.taxaDeclarada.maximaBps / 1000000).toFixed(2)} Mbps`
      : null,
    taxaDeclaradaConfere(video));
  item('tecnico.cor', 'Vídeo — cor e pixel',
    'BT.709 limitado, pixel quadrado',
    video.cor ? `primárias ${video.cor.primarias}, transferência ` +
      `${video.cor.transferencia}, matriz ${video.cor.matriz}, faixa ` +
      `${video.cor.faixaCompleta ? 'completa' : 'limitada'}, pixel ` +
      `${video.pixel ? `${video.pixel.largura}×${video.pixel.altura}`
        : 'ausente'}` : null,
    !!video.cor && video.cor.primarias === 1 &&
      video.cor.transferencia === 1 && video.cor.matriz === 1 &&
      !video.cor.faixaCompleta && !!video.pixel &&
      video.pixel.largura === 1 && video.pixel.altura === 1);
  item('tecnico.rotacao', 'Vídeo — rotação e quadro da trilha',
    `rotação neutra em ${preset.largura}×${preset.altura}`,
    video.cabecalhoTrilha
      ? `${video.cabecalhoTrilha.largura}×` +
        `${video.cabecalhoTrilha.altura}, matriz ` +
        video.cabecalhoTrilha.matriz.join(',')
      : null,
    !!matrizNeutra);
  item('tecnico.audio-formato', 'Áudio — formato, canais e amostragem',
    `mp4a, 2 canais, ${AMOSTRAGEM_AUDIO} Hz`,
    `${audio.formato}, ${audio.canais} canais, ` +
      `${audio.amostragemHz} Hz`,
    audio.formato === 'mp4a' && audio.canais === 2 &&
      audio.amostragemHz === AMOSTRAGEM_AUDIO);
  item('tecnico.taxa-audio', 'Áudio — taxa entregue',
    'entre 110 e 145 kbps', `${taxaAudioKbps.toFixed(1)} kbps`,
    taxaAudioKbps >= TAXA_AUDIO_MINIMA_KBPS &&
      taxaAudioKbps <= TAXA_AUDIO_MAXIMA_KBPS);
  item('tecnico.taxa-audio-declarada',
    'Áudio — taxa declarada e descritor',
    'média declarada igual à medida, descritor presente',
    audio.taxaDeclarada
      ? `média ${(audio.taxaDeclarada.mediaBps / 1000).toFixed(1)} ` +
        `kbps, descritor ${audio.taxaDescritor
          ? `${(audio.taxaDescritor.mediaBps / 1000).toFixed(1)} kbps`
          : 'ausente'}`
      : null,
    taxaDeclaradaConfere(audio) && !!audio.taxaDescritor &&
      audio.taxaDescritor.mediaBps > 0);
  item('tecnico.idioma-audio', 'Áudio — idioma', 'por', audio.idioma,
    audio.idioma === 'por');
  item('tecnico.priming', 'Áudio — edição e priming',
    'lista de edição presente cobrindo a duração',
    audio.edicao
      ? `duração ${audio.edicao.duracaoMs} ms, priming ` +
        `${audio.edicao.mediaTime} amostras` : null,
    !!audio.edicao &&
      Math.abs(audio.edicao.duracaoMs / 1000 - duracaoEsperada) <= 0.05);
  if (metadadosEsperados) {
    // Cada campo declarado, nas três famílias, item a item; campo
    // sem fonte verdadeira confere ausente em todas.
    const campos = [
      ['titulo', 'Título', esperadoMeta.titulo, lidos.titulo,
        qt.title, tres.titulo],
      ['titulo-ordenacao', 'Título de ordenação',
        esperadoMeta.tituloOrdenacao, lidos.tituloOrdenacao, null, null],
      ['autor', 'Autor', esperadoMeta.autor, lidos.autor, qt.author,
        tres.autor],
      ['autor-colecao', 'Autor da coleção', esperadoMeta.autorColecao,
        lidos.autorColecao, null, null],
      ['autor-ordenacao', 'Autor de ordenação',
        esperadoMeta.autorOrdenacao, lidos.autorOrdenacao, null, null],
      ['autor-ordenacao-album', 'Autor de ordenação do álbum',
        esperadoMeta.autorOrdenacao, lidos.autorOrdenacaoAlbum,
        null, null],
      ['colecao', 'Coleção', esperadoMeta.colecao, lidos.colecao,
        qt.album, tres.colecao],
      ['colecao-nomeada', 'Coleção nomeada (3GPP)', esperadoMeta.colecao,
        tres.colecaoNomeada, null, null],
      ['rede', 'Rede', esperadoMeta.autor, lidos.rede, null, null],
      ['programa', 'Programa', esperadoMeta.colecao, lidos.programa,
        null, null],
      ['artista-qt', 'Artista (QuickTime)', esperadoMeta.autor, null,
        qt.artist, null],
      ['realizador', 'Realizador (3GPP)', esperadoMeta.autor, null,
        null, tres.realizador],
      ['editoria', 'Editoria', esperadoMeta.editoria || null,
        lidos.editoria || null, null, null],
      ['categoria', 'Categoria', esperadoMeta.categoria,
        lidos.categoria, null, null],
      ['genero', 'Gênero', esperadoMeta.genero, lidos.genero, qt.genre,
        tres.genero],
      ['descricao', 'Descrição', esperadoMeta.descricao,
        lidos.descricao, qt.description, tres.descricao],
      ['descricao-longa', 'Descrição longa',
        esperadoMeta.descricaoLonga || null,
        lidos.descricaoLonga || null, null, null],
      ['criado-em', 'Data de criação', esperadoMeta.criadoEm,
        lidos.criadoEm, qt.creationdate, null],
      ['codificador', 'Codificador', esperadoMeta.codificador,
        lidos.codificador, qt.software, null],
      ['copyright', 'Copyright', esperadoMeta.copyright, lidos.copyright,
        qt.copyright, tres.copyright],
      ['comentario', 'Comentário (preset)', preset.nome, lidos.comentario,
        qt.comment, null],
      ['identificador', 'Identificador',
        esperadoMeta.identificador || null,
        lidos.identificador || null, null, null],
      ['identificador-episodio', 'Identificador de episódio',
        esperadoMeta.identificador || null,
        lidos.identificadorEpisodio || null, null, null],
      ['url', 'URL', esperadoMeta.url || null, lidos.url || null,
        null, null],
      ['local-do-fato', 'Local do fato',
        esperadoMeta.localDoFato || null, lidos.localDoFato || null,
        qt['location.name'] || null, null],
      ['perfis-e-creditos', 'Perfis e créditos',
        esperadoMeta.perfisECreditos || null,
        lidos.perfisECreditos || null, null, null],
      ['formato', 'Formato da peça', esperadoMeta.formato || null,
        lidos.formato || null, null, null],
      ['tipo-midia', 'Tipo de mídia (filme curto)', 9,
        lidos.tipoMidiaCodigo ?? null, null, null],
      ['alta-definicao', 'Sinal de alta definição', 1,
        lidos.altaDefinicao ?? null, null, null],
    ];
    for (const [id, titulo, declarado, lidoItunes, lidoQt, lido3gpp]
        of campos) {
      const leituras = [['iTunes', lidoItunes], ['QuickTime', lidoQt],
        ['3GPP', lido3gpp]].filter(([, v]) => v !== null &&
          v !== undefined || declarado == null);
      // Família sem o campo por desenho não entra; campo declarado
      // ausente confere ausente onde a família o gravaria.
      const relevantes = leituras.filter(([familia]) =>
        id === 'colecao-nomeada' ? familia === '3GPP'
        : id === 'artista-qt' ? familia === 'QuickTime'
        : id === 'realizador' ? familia === '3GPP'
        : true);
      for (const [familia, lido] of relevantes) {
        if (lido === null && declarado !== null &&
            ((familia === 'QuickTime' &&
              !['titulo', 'autor', 'colecao', 'genero', 'descricao',
                'criado-em', 'codificador', 'copyright', 'comentario',
                'local-do-fato', 'artista-qt'].includes(id)) ||
             (familia === '3GPP' &&
              !['titulo', 'autor', 'colecao', 'colecao-nomeada',
                'genero', 'descricao', 'copyright', 'realizador']
                .includes(id)))) continue;
        item(`metadado.${id}.${familia.toLowerCase()}`,
          `Metadado — ${titulo} (${familia})`, declarado, lido ?? null,
          igual(declarado ?? null, lido ?? null));
      }
    }
    item('metadado.palavras-chave.itunes',
      'Metadado — palavras-chave (iTunes)', hashtagsEsperadas,
      lidos.palavrasChave || null,
      igual(hashtagsEsperadas, lidos.palavrasChave || []));
    item('metadado.palavras-chave.quicktime',
      'Metadado — palavras-chave (QuickTime)',
      hashtagsEsperadas.join(' ') || null, qt.keywords || null,
      igual(hashtagsEsperadas.join(' ') || null, qt.keywords || null));
    item('metadado.palavras-chave.3gpp',
      'Metadado — palavras-chave (3GPP)', hashtagsEsperadas,
      tres.palavrasChave || null,
      igual(hashtagsEsperadas, tres.palavrasChave || []));
    if (hashtagsEsperadas.length || esperadoMeta.titulo) {
      item('metadado.idioma-3gpp', 'Metadado — idioma das caixas 3GPP',
        'por', tres.idioma || null, tres.idioma === 'por');
    }
    item('metadado.data-unica', 'Metadado — data única em todo o arquivo',
      esperadoMeta.criadoEm,
      analise.cabecalhoFilme
        ? `filme ${analise.cabecalhoFilme.criadoEm}` : null,
      dataUnica);
    // Capas: quantidade, tipo, tamanho e conteúdo byte a byte.
    item('metadado.capas.declaradas', 'Capas — declaradas × preparadas',
      esperadoMeta.capasDeclaradasTotal ?? capasEsperadas.length,
      capasEsperadas.length,
      (esperadoMeta.capasDeclaradasTotal ?? capasEsperadas.length) ===
        capasEsperadas.length);
    item('metadado.capas.quantidade', 'Capas — quantidade',
      capasEsperadas.length, lidos.capas ? lidos.capas.length : 0,
      (lidos.capas ? lidos.capas.length : 0) === capasEsperadas.length);
    capasEsperadas.forEach((capa, i) => {
      const lida = lidos.capas && lidos.capas[i];
      const conteudoIgual = !!lida && !!lida.conteudo &&
        lida.conteudo.length === capa.bytes.length &&
        lida.conteudo.every((b, j) => b === capa.bytes[j]);
      item(`metadado.capa-${i + 1}`,
        `Capa ${i + 1} (${capa.campo || capa.caminho || 'declarada'})`,
        `${capa.tipo}, ${capa.bytes.length} bytes`,
        lida ? `${lida.tipo}, ${lida.bytes} bytes` : null,
        !!lida && lida.tipo === capa.tipo &&
          lida.bytes === capa.bytes.length && conteudoIgual);
    });
    // Legenda: trilha, formato, idioma e cada frase com tempos.
    item('legenda.trilha', 'Legenda — trilha',
      frasesEsperadas.length ? 'tx3g “Legenda”, idioma por' : null,
      analise.legenda
        ? `${analise.legenda.formato} “${analise.legenda.nome}”, ` +
          `idioma ${analise.legenda.idioma}` : null,
      frasesEsperadas.length
        ? !!analise.legenda && analise.legenda.formato === 'tx3g' &&
          analise.legenda.idioma === 'por'
        : !analise.legenda);
    frasesEsperadas.forEach((frase, i) => {
      const lida = amostrasLegenda[i];
      item(`legenda.frase-${i + 1}`, `Legenda — frase ${i + 1}`,
        `${frase.inicio.toFixed(3)}–${frase.fim.toFixed(3)} s: ` +
          frase.texto,
        lida ? `${lida.inicio.toFixed(3)}–${lida.fim.toFixed(3)} s: ` +
          lida.texto : null,
        !!lida && lida.texto === frase.texto &&
          Math.abs(lida.inicio - frase.inicio) <= 0.001 &&
          Math.abs(lida.fim - frase.fim) <= 0.001);
    });
    // Capítulos nas duas formas, referência e idioma.
    item('capitulos.trilha', 'Capítulos — trilha e referência',
      capitulosEsperados.length
        ? 'tx3g “Capítulos”, referenciada pelo vídeo' : null,
      analise.capitulos
        ? `${analise.capitulos.formato} “${analise.capitulos.nome}”, ` +
          `referência ${JSON.stringify(video.referenciaCapitulos)}`
        : null,
      capitulosEsperados.length
        ? !!analise.capitulos &&
          analise.capitulos.formato === 'tx3g' &&
          igualLista(video.referenciaCapitulos, [analise.capitulos.id])
        : !analise.capitulos);
    capitulosEsperados.forEach((capitulo, i) => {
      const lido = amostrasCapitulos[i];
      item(`capitulos.tx3g-${i + 1}`, `Capítulo ${i + 1} (trilha)`,
        `${capitulo.inicio.toFixed(3)}–${capitulo.fim.toFixed(3)} s: ` +
          capitulo.nome,
        lido ? `${lido.inicio.toFixed(3)}–${lido.fim.toFixed(3)} s: ` +
          lido.texto : null,
        !!lido && lido.texto === capitulo.nome &&
          Math.abs(lido.inicio - capitulo.inicio) <= 0.001 &&
          Math.abs(lido.fim - capitulo.fim) <= 0.001);
      const chpl = lidos.capitulosChpl && lidos.capitulosChpl[i];
      item(`capitulos.chpl-${i + 1}`, `Capítulo ${i + 1} (caixa chpl)`,
        `${capitulo.inicio.toFixed(3)} s: ${capitulo.nome}`,
        chpl ? `${chpl.inicio.toFixed(3)} s: ${chpl.nome}` : null,
        !!chpl && chpl.nome === capitulo.nome &&
          Math.abs(chpl.inicio - capitulo.inicio) <= 0.001);
    });
    if (capitulosEsperados.length) {
      item('capitulos.chpl-idioma', 'Capítulos — idioma da caixa chpl',
        'por', lidos.capitulosChplIdioma || null,
        lidos.capitulosChplIdioma === 'por');
    }
  }
  // Deslocamento declarado além do tamanho, em qualquer trilha, é
  // leitura truncada nomeada com a frente — nunca aprovação.
  const deslocamentosFora = analise.trilhas
    .flatMap((trilha) => (trilha.deslocamentosForaDoArquivo || [])
      .map((d) => ({ trilha: trilha.nome, ...d })));
  if (deslocamentosFora.length) {
    conferir('leitura-truncada-amostras',
      'leitura truncada do arquivo fechado', false,
      `Amostras declaradas além dos ` +
        `${arquivo.size.toLocaleString('pt-BR')} bytes do arquivo em: ` +
        [...new Set(deslocamentosFora.map((d) => d.trilha))].join(', ') +
        '.',
      JSON.stringify(deslocamentosFora.slice(0, 5)),
      'todas as amostras declaradas dentro do tamanho do arquivo');
  }
  let identidade = null;
  if (typeof AudioDecoder === 'undefined' &&
      esperado && esperado.amostrasAudioReais) {
    conferir('audio-amostras', 'Áudio em amostras reais', false,
      'Decodificador de áudio indisponível para medir amostras.',
      'medição não realizada',
      'amostras reais com sinal no início, no meio e no fim da trilha');
    conferir('dual-mono', 'Canais idênticos', false,
      'Decodificador de áudio indisponível para medir os canais.',
      'medição não realizada', 'medição dos dois canais');
    item('audio.amostras-reais', 'Áudio — amostras reais medidas',
      'início, meio e fim medidos com sinal', null, false);
    item('audio.canais-identicos', 'Áudio — canais idênticos',
      'diferença RMS até 1% sobre amostras reais', null, false);
  }
  if (typeof AudioDecoder !== 'undefined') {
    identidade = await medirIdentidadeCanais(arquivo, audio).catch((erro) => ({ erro: String(erro.message || erro) }));
    if (identidade && !identidade.erro) {
      // Áudio medido em amostras reais do início, do meio e do fim
      // da trilha: amostras acima de zero com nível de sinal nos
      // três trechos; zero amostras reprova com defeito nomeado.
      const trechos = identidade.trechos || [];
      const trechosSemAmostras = trechos
        .filter((trecho) => !(trecho.amostrasMedidas > 0) ||
          !(trecho.rmsSinal > 0.0001))
        .map((trecho) => trecho.nome);
      conferir('audio-amostras', 'Áudio em amostras reais',
        trechos.length === 3 && trechosSemAmostras.length === 0,
        trechos.map((trecho) =>
          `${trecho.nome}: ${trecho.amostrasMedidas.toLocaleString('pt-BR')} ` +
          `amostras, RMS ${trecho.rmsSinal.toFixed(4).replace('.', ',')}`)
          .join(' · '),
        trechosSemAmostras.length
          ? `sem amostras medidas com sinal em: ${trechosSemAmostras.join(', ')}`
          : `${identidade.amostrasMedidas} amostras medidas`,
        'amostras reais com sinal no início, no meio e no fim da trilha');
      item('audio.amostras-reais', 'Áudio — amostras reais medidas',
        'início, meio e fim medidos com sinal',
        trechos.map((trecho) => `${trecho.nome}: ` +
          `${trecho.amostrasMedidas} amostras, RMS ` +
          `${trecho.rmsSinal.toFixed(4)}`).join(' · '),
        trechos.length === 3 && trechosSemAmostras.length === 0);
      item('audio.canais-identicos', 'Áudio — canais idênticos',
        'diferença RMS até 1% sobre amostras reais',
        identidade.amostrasMedidas > 0
          ? `${(identidade.diferencaRmsRelativa * 100).toFixed(3)}% em ` +
            `${identidade.amostrasMedidas} amostras`
          : '0 amostras medidas',
        identidade.amostrasMedidas > 0 &&
          identidade.diferencaRmsRelativa <= 0.01);
      conferir('dual-mono', 'Canais idênticos',
        identidade.amostrasMedidas > 0 &&
          identidade.diferencaRmsRelativa <= 0.01,
        `Diferença RMS ${(identidade.diferencaRmsRelativa * 100).toFixed(3).replace('.', ',')}% ` +
          `em ${identidade.amostrasMedidas.toLocaleString('pt-BR')} amostras`,
        identidade.amostrasMedidas > 0
          ? `${(identidade.diferencaRmsRelativa * 100).toFixed(3)}%`
          : '0 amostras medidas',
        'até 1% medido sobre amostras reais');
    } else {
      item('audio.amostras-reais', 'Áudio — amostras reais medidas',
        'início, meio e fim medidos com sinal',
        identidade ? identidade.erro : 'indisponível', false);
      item('audio.canais-identicos', 'Áudio — canais idênticos',
        'diferença RMS até 1% sobre amostras reais',
        identidade ? identidade.erro : 'indisponível', false);
      conferir('audio-amostras', 'Áudio em amostras reais', false,
        `Medição não concluída: ${identidade ? identidade.erro : 'indisponível'}.`,
        identidade ? identidade.erro : 'indisponível',
        'amostras reais com sinal no início, no meio e no fim da trilha');
      conferir('dual-mono', 'Canais idênticos', false,
        `Medição não concluída: ${identidade ? identidade.erro : 'indisponível'}.`,
        identidade ? identidade.erro : 'indisponível', 'medição dos dois canais');
    }
  }
  return { analise, conferencias, itensConferidos,
    defeitos: deduplicarDefeitos(defeitos), identidade,
    especificacoes: {
      bytesArquivo: arquivo.size,
      duracaoSegundos: duracaoEsperada,
      preset: { id: preset.id, nome: preset.nome,
        largura: preset.largura, altura: preset.altura,
        faixaTaxaVideoMbps: [preset.taxaVideoMinimaMbps,
          preset.taxaVideoMaximaMbps] },
      metadados: { ...lidos,
        capas: lidos.capas ? lidos.capas.map((capa) => ({
          tipo: capa.tipo, bytes: capa.bytes,
          conteudoConferido: true })) : null,
        idioma: audio.idioma === 'por'
        ? 'pt-BR' : audio.idioma,
        ausentes: (metadadosEsperados && metadadosEsperados.ausentes) || [],
        legendaEmbutida: analise.legenda
          ? (analise.legenda.amostrasTexto || [])
              .filter((a) => a.texto)
              .map((a) => ({ inicio: a.inicio, fim: a.fim,
                texto: a.texto })) : null,
        capitulos: analise.capitulos
          ? (analise.capitulos.amostrasTexto || [])
              .filter((a) => a.texto)
              .map((a) => ({ inicio: a.inicio, fim: a.fim,
                nome: a.texto })) : null },
      video: { formato: video.formato, codec: video.codec || null,
        perfil: perfisAceitos[video.perfilCodec] || null,
        nivel: video.nivelCodec || null,
        largura: video.largura, altura: video.altura,
        quadrosPorSegundo: QUADROS_POR_SEGUNDO,
        quadros: video.totalAmostras, quadrosChave: video.quadrosChave,
        taxaMbps: Number(taxaVideoMbps.toFixed(3)),
        taxaDeclaradaMbps: video.taxaDeclarada
          ? Number((video.taxaDeclarada.mediaBps / 1000000).toFixed(3))
          : null,
        taxaMaximaDeclaradaMbps: video.taxaDeclarada
          ? Number((video.taxaDeclarada.maximaBps / 1000000).toFixed(3))
          : null },
      audio: { formato: audio.formato, canais: audio.canais,
        amostragemHz: audio.amostragemHz, amostrasAac: audio.totalAmostras,
        taxaKbps: Number(taxaAudioKbps.toFixed(2)),
        taxaDeclaradaKbps: audio.taxaDeclarada
          ? Number((audio.taxaDeclarada.mediaBps / 1000).toFixed(2))
          : null,
        idioma: audio.idioma,
        primingAmostras: audio.edicao ? audio.edicao.mediaTime : 0 },
    } };
}
async function medirIdentidadeCanais(arquivo, audio) {
  // Amostras reais decodificadas de três trechos declarados da
  // trilha — início, meio e fim, cerca de 2 s cada — com amostras
  // medidas e nível de sinal por trecho, e a identidade dos canais
  // medida sobre o conjunto. Amostra declarada além do tamanho do
  // arquivo não é alcançada pela leitura e o trecho volta sem
  // amostras medidas, para a conferência reprovar nomeando.
  const porTrecho = 94; // cerca de 2 s de AAC por trecho
  const total = audio.totalAmostras || 0;
  const inicios = total
    ? [0, Math.max(0, Math.floor(total / 2) - Math.floor(porTrecho / 2)),
        Math.max(0, total - porTrecho)]
    : [0, 0, 0];
  const nomes = ['início', 'meio', 'fim'];
  const trechos = [];
  let somaQuadradosSinal = 0;
  let somaQuadradosDiferenca = 0;
  let amostrasMedidas = 0;
  for (let t = 0; t < 3; t++) {
    const inicioAmostra = inicios[t];
    const limite = Math.min(porTrecho, total - inicioAmostra);
    let somaTrecho = 0;
    let amostrasTrecho = 0;
    let erro = null;
    if (limite > 0) {
      const decodificador = new AudioDecoder({
        output: (dados) => {
          try {
            const quadros = dados.numberOfFrames;
            const esquerdo = new Float32Array(quadros);
            const direito = new Float32Array(quadros);
            dados.copyTo(esquerdo, { planeIndex: 0, format: 'f32-planar' });
            dados.copyTo(direito, { planeIndex: 1, format: 'f32-planar' });
            for (let i = 0; i < quadros; i++) {
              somaTrecho += esquerdo[i] * esquerdo[i];
              somaQuadradosSinal += esquerdo[i] * esquerdo[i];
              const diferenca = esquerdo[i] - direito[i];
              somaQuadradosDiferenca += diferenca * diferenca;
            }
            amostrasTrecho += quadros;
            amostrasMedidas += quadros;
          } catch (e) { erro = erro || e; }
          dados.close();
        },
        error: (e) => { erro = erro || e; },
      });
      decodificador.configure({ codec: 'mp4a.40.2',
        sampleRate: AMOSTRAGEM_AUDIO, numberOfChannels: 2,
        description: new Uint8Array([0x11, 0x90]) });
      const inicioBytes = audio.deslocamentos[inicioAmostra];
      const fimBytes = audio.deslocamentos[inicioAmostra + limite - 1] +
        audio.tamanhos[inicioAmostra + limite - 1];
      const trecho = inicioBytes < arquivo.size
        ? await lerFatia(arquivo, inicioBytes,
            Math.min(fimBytes, arquivo.size))
        : new Uint8Array(0);
      try {
        for (let i = 0; i < limite; i++) {
          const indice = inicioAmostra + i;
          const desloc = audio.deslocamentos[indice] - inicioBytes;
          if (desloc < 0 || desloc + audio.tamanhos[indice] > trecho.length) {
            continue;
          }
          decodificador.decode(new EncodedAudioChunk({
            type: 'key',
            timestamp: Math.round(indice * 1024 * 1000000 / AMOSTRAGEM_AUDIO),
            data: trecho.subarray(desloc, desloc + audio.tamanhos[indice]) }));
          if (decodificador.decodeQueueSize > 16) await esperar(2);
        }
        await decodificador.flush();
      } finally {
        decodificador.close();
      }
      if (erro) throw erro;
    }
    trechos.push({ nome: nomes[t], amostrasMedidas: amostrasTrecho,
      rmsSinal: amostrasTrecho
        ? Math.sqrt(somaTrecho / amostrasTrecho) : 0 });
  }
  const rmsSinal = amostrasMedidas
    ? Math.sqrt(somaQuadradosSinal / amostrasMedidas) : 0;
  const rmsDiferenca = amostrasMedidas
    ? Math.sqrt(somaQuadradosDiferenca / amostrasMedidas) : 0;
  return { amostrasMedidas, rmsSinal, rmsDiferenca, trechos,
    diferencaRmsRelativa: rmsSinal > 0 ? rmsDiferenca / rmsSinal : 0 };
}

// ---------------------------------------------------------------------
// Ponto de retomada: a renderização guarda o progresso no aparelho a
// cada 320 quadros, em partes fechadas do arquivo em formação mais o
// estado da montagem. No iPhone, aplicativo em segundo plano tem o
// JavaScript suspenso pelo sistema — nenhum aplicativo web renderiza
// em segundo plano — e pode ser encerrado sob pressão de memória.
// Com o ponto guardado, voltar ao aplicativo retoma do quadro
// guardado: botão Retomar na tela, sem renderizar de novo o que já
// foi codificado. O áudio é codificado no fecho, depois do vídeo,
// para a retomada nunca duplicar priming nem desalinhar o AAC.
// ---------------------------------------------------------------------
export const QUADROS_POR_PONTO_RETOMADA = 320;
const NOME_ESTADO_RETOMADA = 'retomada.json';
async function pastaSaidaArmazenamento(criar = false) {
  const raiz = await obterRaizArmazenamento();
  return comNovasTentativas(
    () => raiz.getDirectoryHandle('saida', { create: criar }));
}
async function gravarEstadoRetomada(estado) {
  const pasta = await pastaSaidaArmazenamento(true);
  const handle = await comNovasTentativas(
    () => pasta.getFileHandle(NOME_ESTADO_RETOMADA, { create: true }));
  const escrita = await comNovasTentativas(() => handle.createWritable());
  try {
    await escrita.write(JSON.stringify(estado));
    await escrita.close();
  } catch (erro) {
    try { await escrita.abort(); } catch (_) { /* já encerrada */ }
    throw erro;
  }
}
export async function lerEstadoRetomada() {
  try {
    const pasta = await pastaSaidaArmazenamento(false);
    const handle = await pasta.getFileHandle(NOME_ESTADO_RETOMADA);
    const estado = JSON.parse(await (await handle.getFile()).text());
    if (!estado || estado.versao !== 1 || !estado.hashPacote ||
        !Number.isInteger(estado.proximoQuadro) ||
        !Number.isInteger(estado.totalQuadros) ||
        !Array.isArray(estado.partes) || !Array.isArray(estado.videoAmostras)) {
      return null;
    }
    return estado;
  } catch (_) { return null; }
}
export async function descartarRetomada() {
  try {
    const pasta = await pastaSaidaArmazenamento(false);
    try { await pasta.removeEntry(NOME_ESTADO_RETOMADA); } catch (_) { /* sem estado */ }
    try {
      await pasta.removeEntry('partes', { recursive: true });
    } catch (_) { /* sem partes */ }
    return true;
  } catch (_) { return false; }
}
// Peça concluída guardada no armazenamento privado: o arquivo
// fechado e o relatório completo ficam na saída com um marcador
// próprio, para a página recarregada por pressão de memória —
// sobretudo no salvamento em 4K, quando o aplicativo trabalha no
// teto do aparelho — recuperar a peça concluída com o relatório e
// o salvamento disponível, sem renderizar de novo. O marcador só
// sai com o salvamento confirmado ou com uma renderização nova; a
// limpeza da abertura preserva a saída enquanto ele existir.
export const NOME_PECA_CONCLUIDA = 'peca-concluida.json';
export const NOME_RESUMO_PECA_CONCLUIDA = 'peca-concluida-resumo.json';
export const NOME_RELATORIO_PECA_CONCLUIDA =
  'peca-concluida-relatorio.json';

// Relatório leve para guardar, exportar e reler: nenhum byte de mídia
// viaja dentro do JSON. Conteúdo binário conferido (capas) entra só
// como tipo, tamanho e conferência declarada — serializar os bytes
// um a um inchava o relatório, o marcador da peça guardada e o
// histórico, e reler esse peso a cada abertura derrubava a página
// em ciclo no salvamento grande. A conferência byte a byte acontece
// no arquivo, antes; o relatório guarda a prova, não a mídia.
export function enxugarRelatorio(valor) {
  if (valor == null || typeof valor !== 'object') return valor;
  if (valor instanceof Uint8Array || valor instanceof ArrayBuffer) {
    return { bytes: valor.byteLength ?? valor.length ?? 0,
      conteudoConferido: true };
  }
  if (Array.isArray(valor)) return valor.map(enxugarRelatorio);
  const saida = {};
  for (const [chave, item] of Object.entries(valor)) {
    if (chave === 'conteudo' &&
        (item instanceof Uint8Array || item instanceof ArrayBuffer ||
         (item && typeof item === 'object' && !Array.isArray(item) &&
          Object.keys(item).length > 64 &&
          Object.keys(item).every((k) => /^\d+$/.test(k))))) {
      saida.conteudoConferido = true;
      continue;
    }
    saida[chave] = enxugarRelatorio(item);
  }
  return saida;
}

async function escreverJsonSaida(nome, valor) {
  const pasta = await pastaSaidaArmazenamento(true);
  const handle = await comNovasTentativas(
    () => pasta.getFileHandle(nome, { create: true }));
  const escrita = await comNovasTentativas(() => handle.createWritable());
  try {
    await escrita.write(JSON.stringify(valor));
    await escrita.close();
  } catch (erro) {
    try { await escrita.abort(); } catch (_) { /* já encerrada */ }
    throw erro;
  }
}
async function lerJsonSaida(nome) {
  try {
    const pasta = await pastaSaidaArmazenamento(false);
    const handle = await pasta.getFileHandle(nome);
    return JSON.parse(await (await handle.getFile()).text());
  } catch (_) { return null; }
}
function resumoPecaValido(resumo) {
  return !!resumo && resumo.versao === 2 && !!resumo.nomeArquivo &&
    Number.isInteger(resumo.tamanhoMontado);
}
function montarResumoPeca({ nomeArquivo, tamanhoMontado, relatorio,
    guardadaEm, migradaDeFormatoAntigo = false }) {
  const pacote = (relatorio && relatorio.pacote) || {};
  const preset = (relatorio && relatorio.preset) || {};
  return { versao: 2, nomeArquivo, tamanhoMontado,
    guardadaEm: guardadaEm || new Date().toISOString(),
    manchete: pacote.manchete || null, slug: pacote.slug || null,
    hashPacote: pacote.hashPacote || null,
    presetNome: preset.nome || null,
    duracaoSegundos: (relatorio && relatorio.especificacoes &&
      relatorio.especificacoes.duracaoSegundos) || null,
    conferenciaAprovada: !!(relatorio && relatorio.conferenciaAprovada),
    tentativasRecuperacao: 0,
    apresentacaoEmCurso: false,
    salvamentoEmCurso: false,
    recuperacaoManual: !!migradaDeFormatoAntigo,
    migradaDeFormatoAntigo: !!migradaDeFormatoAntigo };
}
export async function guardarPecaConcluida({ nomeArquivo,
  tamanhoMontado, relatorio } = {}) {
  const leve = enxugarRelatorio(relatorio);
  await escreverJsonSaida(NOME_RELATORIO_PECA_CONCLUIDA, leve);
  await escreverJsonSaida(NOME_RESUMO_PECA_CONCLUIDA,
    montarResumoPeca({ nomeArquivo, tamanhoMontado, relatorio: leve }));
  // Formato antigo sai: um só caminho vigente de recuperação.
  try {
    const pasta = await pastaSaidaArmazenamento(false);
    await pasta.removeEntry(NOME_PECA_CONCLUIDA);
  } catch (_) { /* sem marcador antigo */ }
  return true;
}
// Migração do marcador antigo (relatório inteiro, com bytes de capa
// serializados): lido uma única vez, enxugado e regravado no formato
// leve. Peça migrada abre em estado manual estável: ela atravessou
// uma queda ou uma atualização sem salvamento confirmado, e a
// abertura seguinte não repete sozinha o caminho pesado.
async function migrarMarcadorAntigoPeca() {
  const marcador = await lerJsonSaida(NOME_PECA_CONCLUIDA);
  if (!marcador || marcador.versao !== 1 || !marcador.nomeArquivo ||
      !Number.isInteger(marcador.tamanhoMontado) ||
      !marcador.relatorio) return null;
  const leve = enxugarRelatorio(marcador.relatorio);
  const resumo = montarResumoPeca({
    nomeArquivo: marcador.nomeArquivo,
    tamanhoMontado: marcador.tamanhoMontado, relatorio: leve,
    guardadaEm: marcador.guardadaEm, migradaDeFormatoAntigo: true });
  try {
    await escreverJsonSaida(NOME_RELATORIO_PECA_CONCLUIDA, leve);
    await escreverJsonSaida(NOME_RESUMO_PECA_CONCLUIDA, resumo);
    const pasta = await pastaSaidaArmazenamento(false);
    await pasta.removeEntry(NOME_PECA_CONCLUIDA);
  } catch (_) { /* resumo em memória segue valendo nesta abertura */ }
  return resumo;
}
// Resumo pequeno da peça guardada: é só ele que a abertura lê para
// decidir o caminho, sem relatório, sem arquivo e sem preview.
export async function lerResumoPecaConcluida() {
  const resumo = await lerJsonSaida(NOME_RESUMO_PECA_CONCLUIDA);
  if (resumoPecaValido(resumo)) return resumo;
  return migrarMarcadorAntigoPeca();
}
async function atualizarResumoPecaConcluida(mudancas) {
  const resumo = await lerResumoPecaConcluida();
  if (!resumo) return null;
  const novo = { ...resumo, ...mudancas };
  try { await escreverJsonSaida(NOME_RESUMO_PECA_CONCLUIDA, novo); }
  catch (_) { /* bandeira em memória; a peça segue guardada */ }
  return novo;
}
// Decisão de abertura da peça guardada, pura e conferível: apresentar
// a tela final sozinha só no caminho limpo, uma vez. Queda durante a
// apresentação ou durante o salvamento, tentativas repetidas sem
// estabilidade ou peça migrada abrem em estado manual estável, com a
// peça preservada e o salvamento pelo toque do editor — nenhum laço
// de recuperação, nenhuma tentativa automática em ciclo.
export function decidirAberturaPecaGuardada(resumo) {
  if (!resumoPecaValido(resumo)) return { caminho: 'nenhuma' };
  if (resumo.salvamentoEmCurso) {
    return { caminho: 'manual',
      motivo: 'a página caiu durante o salvamento anterior' };
  }
  if (resumo.apresentacaoEmCurso) {
    return { caminho: 'manual',
      motivo: 'a página caiu durante a recuperação anterior' };
  }
  if ((resumo.tentativasRecuperacao || 0) >= 2) {
    return { caminho: 'manual',
      motivo: 'a recuperação automática já tentou sem estabilizar' };
  }
  if (resumo.recuperacaoManual) {
    return { caminho: 'manual',
      motivo: 'peça guardada aguardando o toque do editor' };
  }
  return { caminho: 'apresentar' };
}
// Bandeiras gravadas antes da atividade pesada e limpas quando ela
// termina com a página viva: se a página cair no meio, a abertura
// seguinte lê a bandeira e abre manual, em vez de repetir o caminho.
export async function registrarInicioApresentacaoPeca() {
  const resumo = await lerResumoPecaConcluida();
  if (!resumo) return null;
  return atualizarResumoPecaConcluida({
    apresentacaoEmCurso: true,
    tentativasRecuperacao: (resumo.tentativasRecuperacao || 0) + 1 });
}
export async function registrarApresentacaoEstavelPeca() {
  return atualizarResumoPecaConcluida({
    apresentacaoEmCurso: false, tentativasRecuperacao: 0,
    recuperacaoManual: false });
}
export async function registrarInicioSalvamentoPeca() {
  return atualizarResumoPecaConcluida({ salvamentoEmCurso: true });
}
export async function registrarFimSalvamentoPeca() {
  return atualizarResumoPecaConcluida({ salvamentoEmCurso: false,
    apresentacaoEmCurso: false, tentativasRecuperacao: 0,
    recuperacaoManual: true });
}
export async function lerPecaConcluida() {
  const resumo = await lerResumoPecaConcluida();
  if (!resumo) return null;
  const relatorioGuardado =
    await lerJsonSaida(NOME_RELATORIO_PECA_CONCLUIDA);
  const relatorio = relatorioGuardado
    ? enxugarRelatorio(relatorioGuardado) : null;
  let arquivo = null;
  try {
    const pasta = await pastaSaidaArmazenamento(false);
    arquivo = await (await pasta.getFileHandle(
      resumo.nomeArquivo)).getFile();
  } catch (_) { arquivo = null; }
  if (!arquivo || !relatorio) {
    // Resumo sem arquivo ou sem relatório é defeito nomeado, nunca
    // perda silenciosa: o que existe volta e a tela nomeia o que falta.
    return { recuperada: true, recuperacaoFalhou: true,
      arquivo: null, nomeArquivo: resumo.nomeArquivo,
      relatorio: relatorio || { pacote: {
        manchete: resumo.manchete, slug: resumo.slug,
        hashPacote: resumo.hashPacote }, defeitos: [] },
      defeitos: [defeito('recuperação da peça concluída',
        !arquivo ? 'arquivo fechado ausente do armazenamento'
          : 'relatório guardado ausente do armazenamento',
        `${resumo.tamanhoMontado} bytes montados guardados`,
        'renderizar a peça de novo')],
      tamanhoMontado: resumo.tamanhoMontado,
      entregaArquivo: (relatorio && relatorio.entregaArquivo) || null,
      defeitoLeituraTruncada: null, guardadaEm: resumo.guardadaEm,
      resumo };
  }
  const truncada = arquivo.size !== resumo.tamanhoMontado;
  return { recuperada: true, recuperacaoFalhou: false,
    arquivo, nomeArquivo: resumo.nomeArquivo, relatorio,
    defeitos: relatorio.defeitos || [],
    tamanhoMontado: resumo.tamanhoMontado,
    entregaArquivo: relatorio.entregaArquivo || null,
    defeitoLeituraTruncada: truncada
      ? defeito('leitura truncada do arquivo fechado',
          `${arquivo.size} bytes entregues`,
          `${resumo.tamanhoMontado} bytes montados`, ROTA_SERVIDOR)
      : null,
    guardadaEm: resumo.guardadaEm, resumo };
}
export async function descartarPecaConcluida() {
  try {
    const pasta = await pastaSaidaArmazenamento(false);
    for (const nome of [NOME_RESUMO_PECA_CONCLUIDA,
        NOME_RELATORIO_PECA_CONCLUIDA, NOME_PECA_CONCLUIDA]) {
      try { await pasta.removeEntry(nome); } catch (_) { /* ausente */ }
    }
    return true;
  } catch (_) { return false; }
}

// Liberação de memória para a atividade seguinte, o salvamento: a
// renderização trabalha no teto do aparelho, e a tela final fica
// só com o arquivo fechado entregue, o relatório e o estado mínimo
// — quadros, texturas, canvases, decodificadores, bitmaps, caches
// de desenho, mapas do pacote e trabalhadores saem antes do
// preview e da folha de salvamento, em qualquer tamanho e preset,
// sem segunda renderização e sem perder a peça. Devolve os setores
// liberados, para a tela e o registro nomearem o que saiu.
export function liberarRecursosRenderizacao({ renderizador = null,
  pacote = null, canvases = [] } = {}) {
  const liberados = [];
  if (renderizador) {
    try { renderizador.fechar(); } catch (_) { /* já fechado */ }
    liberados.push('decodificadores, bitmaps e caches de desenho');
  }
  if (pacote) {
    for (const mapa of ['videos', 'imagens', 'fontes']) {
      const valor = pacote[mapa];
      if (valor && typeof valor.clear === 'function' && valor.size) {
        valor.clear();
        liberados.push(`mapa ${mapa} do pacote`);
      }
    }
  }
  for (const canvas of canvases) {
    if (!canvas) continue;
    try {
      const ctx = canvas.getContext && canvas.getContext('2d');
      if (ctx && ctx.clearRect) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
      canvas.width = 1;
      canvas.height = 1;
      liberados.push('canvas de prévia');
    } catch (_) { /* canvas já liberado */ }
  }
  if (encerrarTrabalhadorSha()) liberados.push('trabalhador do SHA');
  return liberados;
}

// Arquivo de compartilhamento sem duplicar o conteúdo em memória:
// o arquivo fechado já nomeado e tipado vai como está; nos demais
// casos o File novo referencia as partes do arquivo entregue, sem
// ler nem copiar os bytes — o pico de memória do salvamento é o da
// folha do aparelho, não o de uma cópia nossa.
export function arquivoParaCompartilhar(arquivo, nomeArquivo) {
  if (arquivo && arquivo.name === nomeArquivo &&
      arquivo.type === 'video/mp4') return arquivo;
  return new File([arquivo], nomeArquivo, { type: 'video/mp4' });
}

// Pacote já extraído e conferido numa sessão anterior, relido do
// armazenamento privado: é o que permite retomar ao reabrir o
// aplicativo sem adicionar o ZIP de novo. A integridade foi
// conferida na extração; aqui manifesto, linha do tempo, textos e
// os dois cartazes são relidos e validados na forma, pelo mesmo
// caminho da abertura, para a pauta retomada mostrar as peças sem
// adicionar o ZIP de novo.
export async function abrirPacoteGuardado() {
  try {
    const raiz = await obterRaizArmazenamento();
    const raizPacote = await comNovasTentativas(
      () => raiz.getDirectoryHandle('pacote-atual'));
    const lerJson = async (caminho) => {
      const handle = await handleArquivoArmazenamento(raizPacote, caminho, false);
      return JSON.parse(await (await handle.getFile()).text());
    };
    const manifesto = await lerJson('manifesto.json');
    const linha = await lerJson('linha-do-tempo.json');
    const defeitos = [...validarManifesto(manifesto),
      ...validarLinhaDoTempo(linha, manifesto)];
    if (defeitos.length) return null;
    const pacote = { manifesto, linha, relatorio: { guardado: true },
      raiz: raizPacote, textos: {}, cartazes: {},
      async arquivo(caminho) {
        const handle = await handleArquivoArmazenamento(raizPacote, caminho, false);
        return handle.getFile();
      } };
    for (const [campo, caminho] of Object.entries(TEXTOS_PACOTE)) {
      const texto = await (await pacote.arquivo(caminho)).text();
      if (!texto.trim()) return null;
      pacote.textos[campo] = texto;
    }
    pacote.cartazes = await lerCartazesPacote(pacote);
    return pacote;
  } catch (_) { return null; }
}

// Relatório enriquecido por trecho e por cena: os trechos têm o
// mesmo tamanho do controle de orçamento (120 quadros, 4 segundos),
// para a taxa entregue, as cenas sobrepostas e o tempo de cada fase
// serem lidos junto com os ajustes que aquele trecho provocou. As
// cenas são os segmentos da área superior e a vinheta da linha do
// tempo; sem camadas declaradas, a peça inteira é uma cena só. Os
// bytes vêm das amostras codificadas, pelo quadro de apresentação,
// então a taxa de cada trecho e de cada cena é a entregue de fato,
// não estimativa da fila. Numa retomada, trechos e cenas anteriores
// ao quadro guardado mantêm bytes e taxa das amostras guardadas e
// nomeiam a sessão anterior nos tempos, que não foram medidos nesta.
export const QUADROS_POR_TRECHO_RELATORIO = QUADROS_POR_AJUSTE_TAXA_VIDEO;
const FASES_TRECHO_RELATORIO = ['desenhoEDecodificacaoMs', 'codificacaoMs',
  'esperaFilaVideoMs', 'esperaEscritaMs', 'ajusteTaxaMs', 'retomadaMs'];
function fasesRelatorioZeradas() {
  return Object.fromEntries(FASES_TRECHO_RELATORIO.map((fase) => [fase, 0]));
}
function fasesRelatorioArredondadas(fases, paredeMs) {
  if (!fases) return null;
  const tempos = {};
  let soma = 0;
  for (const fase of FASES_TRECHO_RELATORIO) {
    tempos[fase] = Math.round(fases[fase] || 0);
    soma += tempos[fase];
  }
  // O restante do relógio do trecho é progresso, prévia e o laço em
  // si: nomeado como outro, para as fases somarem o trecho inteiro.
  tempos.outroMs = Math.max(0, Math.round((paredeMs || 0) - soma));
  return tempos;
}

// Instrumentação complementar da etapa 1 da otimização de
// desempenho (identificação própria, versão de origem 0.11.1):
// somente mede e registra no relatório, sem mudar desenho,
// codificação, escrita, conferência nem retomada. O mapa temporal
// guarda as fases macroscópicas com início e término relativos ao
// início da renderização; atividades repetidas por quadro entram
// agregadas por duração, para o relatório não crescer com a peça.
// Tempo de parede é o relógio total; tempo exclusivo é a união dos
// intervalos das fases sequenciais do fluxo principal; tempo
// acumulado soma durações, inclusive simultâneas; espera soma os
// intervalos em que o fluxo aguardou fila ou escrita; o restante
// do relógio é ociosidade ou trabalho não instrumentado, nomeado
// como tal, nunca como medição de núcleo do aparelho.
export const IDENTIFICACAO_INSTRUMENTACAO_ETAPA1 =
  'otimizacao-desempenho-etapa1-instrumentacao';
export const IDENTIFICACAO_ETAPA2_INICIALIZACAO =
  'otimizacao-desempenho-etapa2-inicializacao';
export const IDENTIFICACAO_ETAPA5_CALIBRAGEM_ADAPTATIVA =
  'otimizacao-desempenho-etapa5-calibragem-adaptativa';
// IDENTIFICACAO_ETAPA6A_SHA_TRABALHADOR é declarada junto do
// trabalhador do SHA, na seção da extração.
export function criarInstrumentacaoDesempenho(opcoes = {}) {
  const agora = opcoes.agora || (() => performance.now());
  const origemMs = Number.isFinite(opcoes.origemMs) ? opcoes.origemMs : agora();
  const fases = [];
  const duracoesAgregadas = new Map();
  const registrarIntervalo = (nome, inicioMs, fimMs, tipo = 'exclusiva') => {
    if (!Number.isFinite(inicioMs) || !Number.isFinite(fimMs)) return null;
    const inicioRelativo = Math.max(0, inicioMs - origemMs);
    const fimRelativo = Math.max(inicioRelativo, fimMs - origemMs);
    const fase = { nome, tipo,
      inicioMs: Math.round(inicioRelativo),
      fimMs: Math.round(fimRelativo),
      duracaoMs: Math.round(fimRelativo - inicioRelativo) };
    fases.push(fase);
    return fase;
  };
  const iniciarFase = (nome, tipo = 'exclusiva') => {
    const inicioMs = agora();
    let encerrada = false;
    return () => {
      if (encerrada) return null;
      encerrada = true;
      return registrarIntervalo(nome, inicioMs, agora(), tipo);
    };
  };
  const registrarDuracao = (nome, duracaoMs, tipo = 'atividade') => {
    if (!Number.isFinite(duracaoMs) || duracaoMs < 0) return;
    const atual = duracoesAgregadas.get(nome) ||
      { nome, tipo, duracaoMs: 0, ocorrencias: 0 };
    atual.duracaoMs += duracaoMs;
    atual.ocorrencias++;
    duracoesAgregadas.set(nome, atual);
  };
  const uniaoMs = (intervalos) => {
    const ordenados = intervalos
      .filter((i) => i.fimMs > i.inicioMs)
      .sort((a, b) => a.inicioMs - b.inicioMs || a.fimMs - b.fimMs);
    let total = 0; let inicio = null; let fim = null;
    for (const intervalo of ordenados) {
      if (inicio === null) { inicio = intervalo.inicioMs; fim = intervalo.fimMs; }
      else if (intervalo.inicioMs <= fim) fim = Math.max(fim, intervalo.fimMs);
      else { total += fim - inicio; inicio = intervalo.inicioMs; fim = intervalo.fimMs; }
    }
    if (inicio !== null) total += fim - inicio;
    return total;
  };
  const resumo = (fimMs = agora()) => {
    const tempoParedeMs = Math.max(0, Math.round(fimMs - origemMs));
    const fasesOrdenadas = [...fases].sort((a, b) =>
      a.inicioMs - b.inicioMs || a.fimMs - b.fimMs);
    const exclusivas = fasesOrdenadas.filter((f) => f.tipo === 'exclusiva');
    const tempoExclusivoMs = uniaoMs(exclusivas);
    const agregadas = [...duracoesAgregadas.values()].map((d) => ({
      nome: d.nome, tipo: d.tipo,
      duracaoMs: Math.round(d.duracaoMs), ocorrencias: d.ocorrencias }));
    const somaFasesMs = fasesOrdenadas.reduce((t, f) => t + f.duracaoMs, 0);
    const somaAgregadasMs = agregadas.reduce((t, d) => t + d.duracaoMs, 0);
    const tempoAcumuladoAtividadesMs = somaFasesMs + somaAgregadasMs;
    const tempoAguardandoOperacaoMs =
      fasesOrdenadas.filter((f) => f.tipo === 'espera')
        .reduce((t, f) => t + f.duracaoMs, 0) +
      agregadas.filter((d) => d.tipo === 'espera')
        .reduce((t, d) => t + d.duracaoMs, 0);
    const ociosidadeOuOutroMs = Math.max(0, tempoParedeMs - tempoExclusivoMs);
    return {
      identificacao: IDENTIFICACAO_INSTRUMENTACAO_ETAPA1,
      identificacaoEtapa2: IDENTIFICACAO_ETAPA2_INICIALIZACAO,
      identificacaoEtapa5: IDENTIFICACAO_ETAPA5_CALIBRAGEM_ADAPTATIVA,
      identificacaoEtapa6a: IDENTIFICACAO_ETAPA6A_SHA_TRABALHADOR,
      versaoOrigem: '0.11.1',
      tempoParedeMs,
      tempoExclusivoMs,
      tempoAcumuladoAtividadesMs,
      tempoAguardandoOperacaoMs,
      ociosidadeOuOutroMs,
      sobreposicaoMs: Math.max(0,
        tempoAcumuladoAtividadesMs - uniaoMs(fasesOrdenadas) -
        somaAgregadasMs),
      coberturaExclusivaPercentual: tempoParedeMs > 0
        ? Number((tempoExclusivoMs * 100 / tempoParedeMs).toFixed(2)) : null,
      margemFechamentoMs: ociosidadeOuOutroMs,
      mapaTemporalFases: fasesOrdenadas,
      atividadesAgregadas: agregadas,
      definicoes: {
        tempoParedeMs: 'relógio do início da renderização ao fecho desta medição',
        tempoExclusivoMs: 'união dos intervalos das fases sequenciais do fluxo principal, sem contar sobreposição duas vezes',
        tempoAcumuladoAtividadesMs: 'soma das durações das fases e das atividades agregadas, inclusive simultâneas',
        tempoAguardandoOperacaoMs: 'soma das esperas medidas de fila e de escrita',
        ociosidadeOuOutroMs: 'parede menos fases exclusivas: ociosidade do fluxo principal ou trabalho não instrumentado',
        sobreposicaoMs: 'parte das fases do mapa que correu ao mesmo tempo que outra fase do mapa',
      },
    };
  };
  return { registrarIntervalo, iniciarFase, registrarDuracao, resumo };
}

export function cenasRelatorio(linha, totalQuadros) {
  const camadas = linha && Array.isArray(linha.camadas) ? linha.camadas : [];
  const cenas = camadas
    .filter((camada) => TIPOS_AREA_SUPERIOR.includes(camada.tipo) ||
      camada.tipo === 'vinheta')
    .filter((camada) => inteiro(camada.inicio_quadro) &&
      inteiro(camada.fim_quadro) && camada.inicio_quadro < camada.fim_quadro)
    .sort((a, b) => a.inicio_quadro - b.inicio_quadro)
    .map((camada) => ({ id: camada.id || null, tipo: camada.tipo,
      arquivo: camada.arquivo || null,
      inicioQuadro: Math.max(0, camada.inicio_quadro),
      fimQuadro: Math.min(totalQuadros, camada.fim_quadro) }))
    .filter((cena) => cena.inicioQuadro < cena.fimQuadro);
  if (!cenas.length) {
    return [{ indice: 0, id: 'peca-inteira', tipo: 'peca', arquivo: null,
      inicioQuadro: 0, fimQuadro: totalQuadros }];
  }
  // Qualquer buraco entre cenas vira cena nomeada, para todo quadro
  // da peça pertencer a exatamente uma cena no relatório.
  const completas = [];
  let cursor = 0;
  for (const cena of cenas) {
    if (cena.inicioQuadro > cursor) {
      completas.push({ id: 'trecho-sem-cena-superior', tipo: 'sem-cena',
        arquivo: null, inicioQuadro: cursor, fimQuadro: cena.inicioQuadro });
    }
    if (cena.fimQuadro > cursor) {
      completas.push({ ...cena,
        inicioQuadro: Math.max(cursor, cena.inicioQuadro) });
      cursor = cena.fimQuadro;
    }
  }
  if (cursor < totalQuadros) {
    completas.push({ id: 'trecho-sem-cena-superior', tipo: 'sem-cena',
      arquivo: null, inicioQuadro: cursor, fimQuadro: totalQuadros });
  }
  return completas.map((cena, indice) => ({ indice, ...cena }));
}
export function montarTrechosECenasRelatorio({ linha = null, totalQuadros,
    quadroInicial = 0, amostrasVideo = [], trechosMedidos = [],
    cenasMedidas = [] } = {}) {
  const cenasBase = cenasRelatorio(linha, totalQuadros);
  const bytesPorQuadro = new Map();
  for (const amostra of amostrasVideo) {
    if (!inteiro(amostra.quadro)) continue;
    const atual = bytesPorQuadro.get(amostra.quadro) || { bytes: 0, chaves: 0 };
    atual.bytes += amostra.tamanho || 0;
    if (amostra.chave) atual.chaves++;
    bytesPorQuadro.set(amostra.quadro, atual);
  }
  const somarQuadros = (inicio, fim) => {
    let bytes = 0; let quadrosChave = 0; let quadrosComAmostra = 0;
    for (let quadro = inicio; quadro < fim; quadro++) {
      const amostra = bytesPorQuadro.get(quadro);
      if (!amostra) continue;
      bytes += amostra.bytes; quadrosChave += amostra.chaves;
      quadrosComAmostra++;
    }
    return { bytes, quadrosChave, quadrosComAmostra };
  };
  const taxaMbps = (bytes, quadros) => quadros > 0
    ? Number((bytes * 8 / (quadros / QUADROS_POR_SEGUNDO) / 1000000)
      .toFixed(3)) : null;
  const medidoPorInicio = new Map(trechosMedidos.map((t) => [t.inicioQuadro, t]));
  const trechos = [];
  for (let inicio = 0; inicio < totalQuadros;
      inicio += QUADROS_POR_TRECHO_RELATORIO) {
    const fim = Math.min(totalQuadros, inicio + QUADROS_POR_TRECHO_RELATORIO);
    const medido = medidoPorInicio.get(inicio) || null;
    const soma = somarQuadros(inicio, fim);
    trechos.push({
      indice: trechos.length, inicioQuadro: inicio, fimQuadro: fim,
      inicioSegundos: Number((inicio / QUADROS_POR_SEGUNDO).toFixed(3)),
      fimSegundos: Number((fim / QUADROS_POR_SEGUNDO).toFixed(3)),
      quadros: fim - inicio, bytesVideo: soma.bytes,
      quadrosComAmostra: soma.quadrosComAmostra,
      quadrosChave: soma.quadrosChave,
      taxaEntregueMbps: taxaMbps(soma.bytes, fim - inicio),
      taxaSolicitadaInicioBps: medido
        ? medido.taxaSolicitadaInicioBps : null,
      taxaSolicitadaMediaBps: medido && medido.quadrosRenderizados > 0
        ? Math.round(medido.taxaSolicitadaPonderada /
          medido.quadrosRenderizados) : null,
      taxaSolicitadaFimBps: medido ? medido.taxaSolicitadaFimBps : null,
      cenas: cenasBase
        .filter((cena) => cena.inicioQuadro < fim && cena.fimQuadro > inicio)
        .map((cena) => ({ indice: cena.indice, id: cena.id,
          tipo: cena.tipo, arquivo: cena.arquivo,
          cenaInicioQuadro: cena.inicioQuadro, cenaFimQuadro: cena.fimQuadro,
          quadrosSobrepostos: Math.min(fim, cena.fimQuadro) -
            Math.max(inicio, cena.inicioQuadro) })),
      sessao: medido ? 'nesta-renderizacao'
        : (fim <= quadroInicial ? 'sessao-anterior-retomada' : 'sem-medicao'),
      paredeMs: medido ? Math.round(medido.paredeMs) : null,
      quadrosPorSegundo: medido && medido.paredeMs > 0
        ? Number((medido.quadrosRenderizados / (medido.paredeMs / 1000))
          .toFixed(2)) : null,
      temposMs: medido
        ? fasesRelatorioArredondadas(medido.fases, medido.paredeMs) : null,
    });
  }
  const cenas = cenasBase.map((cena) => {
    const medida = cenasMedidas[cena.indice] || null;
    const soma = somarQuadros(cena.inicioQuadro, cena.fimQuadro);
    const quadros = cena.fimQuadro - cena.inicioQuadro;
    return {
      indice: cena.indice, id: cena.id, tipo: cena.tipo,
      arquivo: cena.arquivo, inicioQuadro: cena.inicioQuadro,
      fimQuadro: cena.fimQuadro,
      inicioSegundos: Number((cena.inicioQuadro / QUADROS_POR_SEGUNDO)
        .toFixed(3)),
      fimSegundos: Number((cena.fimQuadro / QUADROS_POR_SEGUNDO).toFixed(3)),
      quadros, bytesVideo: soma.bytes,
      quadrosComAmostra: soma.quadrosComAmostra,
      quadrosChave: soma.quadrosChave,
      taxaEntregueMbps: taxaMbps(soma.bytes, quadros),
      quadrosRenderizadosNestaSessao: medida
        ? medida.quadrosRenderizados : 0,
      taxaSolicitadaMediaBps: medida && medida.quadrosRenderizados > 0
        ? Math.round(medida.taxaSolicitadaPonderada /
          medida.quadrosRenderizados) : null,
      paredeMs: medida && medida.quadrosRenderizados > 0
        ? Math.round(medida.paredeMs) : null,
      quadrosPorSegundo: medida && medida.paredeMs > 0
        ? Number((medida.quadrosRenderizados / (medida.paredeMs / 1000))
          .toFixed(2)) : null,
      temposMs: medida && medida.quadrosRenderizados > 0
        ? fasesRelatorioArredondadas(medida.fases, medida.paredeMs) : null,
      // Caminho de cada quadro da cena nesta sessão: direto ao
      // codificador ou pelo canvas, com o motivo de cada volta
      // ao canvas — nas amostras da 0.7.4 a vinheta andou a 61
      // quadros/s em duas peças e a 170 na terceira, sem o
      // relatório dizer se o caminho direto tinha valido.
      caminho: medida && medida.quadrosRenderizados > 0 ? {
        diretoQuadros: medida.caminhoDiretoQuadros || 0,
        canvasQuadros: medida.caminhoCanvasQuadros || 0,
        predominante: (medida.caminhoDiretoQuadros || 0) >
            (medida.caminhoCanvasQuadros || 0)
          ? 'direto' : 'canvas',
        motivosCanvas: medida.motivosCanvas || {},
        ...(medida.camadasAtivasComVinheta
          ? { camadasAtivasComVinheta: medida.camadasAtivasComVinheta }
          : {}),
      } : { diretoQuadros: 0, canvasQuadros: 0,
        predominante: 'sem-medicao-nesta-sessao', motivosCanvas: {} },
    };
  });
  return { trechos, cenas };
}

// Aparelho durante a renderização, só com o que o navegador expõe:
// memória do heap e memória do aparelho quando declaradas, pressão
// de CPU/estado térmico quando o navegador oferece observador ou
// propriedade, bateria quando exposta e estimativa de armazenamento
// no fecho. No Safari do iPhone a maior parte disso não é exposta a
// aplicativo web; o relatório nomeia a ausência uma única vez no
// resumo, em naoExpostoPeloNavegador, para a análise saber que o
// dado não existe na plataforma, em vez de parecer medição
// esquecida — no relatório da 0.7.3 as 43 amostras repetindo a
// ausência ocupavam 17 KB dos 154 KB do relatório. Amostra só
// entra no relatório quando o navegador expôs algum dado nela.
// Amostrar é leitura síncrona barata a cada trecho; nada aqui
// entra no caminho de desenho ou codificação.
export function criarMonitorAparelhoRelatorio(ambiente = globalThis) {
  const navegador = (ambiente && ambiente.navigator) || {};
  const desempenhoNav = (ambiente && ambiente.performance) || {};
  const amostras = [];
  let pressaoCpu = null;
  let observadorPressao = null;
  let bateria = null;
  try {
    if (typeof ambiente.PressureObserver === 'function') {
      observadorPressao = new ambiente.PressureObserver((registros) => {
        const ultimo = registros && registros[registros.length - 1];
        if (ultimo) {
          pressaoCpu = { estado: ultimo.state || null,
            fonte: ultimo.source || 'cpu',
            tempoMs: Number.isFinite(ultimo.time)
              ? Math.round(ultimo.time) : null };
        }
      });
      const promessa = observadorPressao.observe('cpu');
      if (promessa && promessa.catch) promessa.catch(() => {});
    }
  } catch (_) { observadorPressao = null; }
  try {
    if (typeof navegador.getBattery === 'function') {
      const promessa = navegador.getBattery();
      if (promessa && promessa.then) {
        promessa.then((valor) => { bateria = valor; }).catch(() => {});
      }
    }
  } catch (_) { /* bateria não exposta */ }
  const estadoTermico = () => {
    if (pressaoCpu) return { exposto: true, via: 'pressao-cpu', ...pressaoCpu };
    const direto = navegador.thermalState || navegador.cpuThermalState ||
      (navegador.thermal && navegador.thermal.state) || null;
    if (direto) return { exposto: true, via: 'propriedade-do-navegador',
      estado: String(direto) };
    if (observadorPressao) {
      return { exposto: true, via: 'pressao-cpu', estado: null,
        aguardandoPrimeiroRegistro: true };
    }
    return { exposto: false, estado: null,
      motivo: 'nao-exposto-pelo-navegador' };
  };
  const memoria = () => {
    const heap = desempenhoNav.memory || null;
    const resultado = {
      memoriaAparelhoGb: Number.isFinite(navegador.deviceMemory)
        ? navegador.deviceMemory : null,
      heapUsadoBytes: heap && Number.isFinite(heap.usedJSHeapSize)
        ? heap.usedJSHeapSize : null,
      heapTotalBytes: heap && Number.isFinite(heap.totalJSHeapSize)
        ? heap.totalJSHeapSize : null,
      heapLimiteBytes: heap && Number.isFinite(heap.jsHeapSizeLimit)
        ? heap.jsHeapSizeLimit : null,
    };
    resultado.exposto = resultado.memoriaAparelhoGb !== null ||
      resultado.heapUsadoBytes !== null;
    if (!resultado.exposto) resultado.motivo = 'nao-exposto-pelo-navegador';
    return resultado;
  };
  const amostrar = (momento, quadro, decorridoMs) => {
    const amostra = { momento, quadro,
      decorridoMs: Math.round(decorridoMs || 0),
      termico: estadoTermico(), memoria: memoria(),
      bateria: bateria ? { nivel: Number.isFinite(bateria.level)
          ? Number(bateria.level.toFixed(3)) : null,
        carregando: typeof bateria.charging === 'boolean'
          ? bateria.charging : null }
        : { exposto: false, motivo: 'nao-exposto-pelo-navegador' } };
    amostras.push(amostra);
    return amostra;
  };
  const resumo = () => {
    const heaps = amostras.map((a) => a.memoria.heapUsadoBytes)
      .filter((valor) => Number.isFinite(valor));
    const estados = [...new Set(amostras.map((a) => a.termico.estado)
      .filter(Boolean))];
    const termicoExposto = amostras.some((a) => a.termico.exposto);
    const memoriaExposta = amostras.some((a) => a.memoria.exposto);
    const bateriaExposta = amostras.some((a) =>
      a.bateria && (a.bateria.nivel != null ||
        a.bateria.carregando != null));
    const armazenamentoExposto = amostras.some((a) => a.armazenamento);
    // Ausência nomeada uma vez, aqui no resumo; as amostras que
    // sobram carregam só o dado que o navegador expôs nelas.
    const naoExpostoPeloNavegador = [
      ...(termicoExposto ? [] : ['termico']),
      ...(memoriaExposta ? [] : ['memoria']),
      ...(bateriaExposta ? [] : ['bateria']),
      ...(armazenamentoExposto ? [] : ['armazenamento']),
    ];
    const amostrasExpostas = [];
    for (const amostra of amostras) {
      const enxuta = { momento: amostra.momento, quadro: amostra.quadro,
        decorridoMs: amostra.decorridoMs };
      if (amostra.termico.exposto) enxuta.termico = amostra.termico;
      if (amostra.memoria.exposto) enxuta.memoria = amostra.memoria;
      if (amostra.bateria && (amostra.bateria.nivel != null ||
          amostra.bateria.carregando != null)) {
        enxuta.bateria = amostra.bateria;
      }
      if (amostra.armazenamento) {
        enxuta.armazenamento = amostra.armazenamento;
      }
      if (Object.keys(enxuta).length > 3) amostrasExpostas.push(enxuta);
    }
    return {
      nucleosLogicos: Number.isFinite(navegador.hardwareConcurrency)
        ? navegador.hardwareConcurrency : null,
      memoriaAparelhoGb: Number.isFinite(navegador.deviceMemory)
        ? navegador.deviceMemory : null,
      termicoExposto,
      estadosTermicosObservados: estados,
      memoriaExposta,
      maiorHeapUsadoBytes: heaps.length ? Math.max(...heaps) : null,
      ...(naoExpostoPeloNavegador.length
        ? { naoExpostoPeloNavegador } : {}),
      amostras: amostrasExpostas,
    };
  };
  const encerrar = () => {
    try { if (observadorPressao) observadorPressao.disconnect(); }
    catch (_) { /* já encerrado */ }
    observadorPressao = null;
    return resumo();
  };
  const finalizar = async (quadro, decorridoMs) => {
    const amostra = amostrar('fim', quadro, decorridoMs);
    // Medidas assíncronas só no fecho, fora do tempo de
    // renderização já registrado, e só quando o navegador expõe.
    try {
      if (typeof desempenhoNav.measureUserAgentSpecificMemory === 'function') {
        const medida = await Promise.race([
          desempenhoNav.measureUserAgentSpecificMemory(),
          esperarMs(1000).then(() => null)]);
        if (medida && Number.isFinite(medida.bytes)) {
          amostra.memoria.memoriaPaginaBytes = medida.bytes;
          amostra.memoria.exposto = true;
          delete amostra.memoria.motivo;
        }
      }
    } catch (_) { /* memória detalhada não exposta */ }
    try {
      if (navegador.storage && navegador.storage.estimate) {
        const estimativa = await Promise.race([
          navegador.storage.estimate(),
          esperarMs(1000).then(() => null)]);
        if (estimativa) {
          amostra.armazenamento = {
            usoBytes: Number.isFinite(estimativa.usage)
              ? estimativa.usage : null,
            cotaBytes: Number.isFinite(estimativa.quota)
              ? estimativa.quota : null };
        }
      }
    } catch (_) { /* estimativa não exposta */ }
    return encerrar();
  };
  return { amostrar, finalizar, encerrar };
}

// Renderização da peça do pacote, começando ao tocar: primeiro a
// pré-renderização de calibragem mede a curva de resposta deste
// conteúdo em resolução cheia, com progresso próprio; depois a
// peça completa é
// renderizada uma única vez, em resolução máxima, já com a
// solicitação calibrada — desenho quadro a quadro, codificação
// H.264 e AAC com contrafluxo, montagem em fluxo no armazenamento
// privado, progresso por quadro, cancelamento pelo sinal e
// Duração do áudio codificado conferida na origem: o codificador
// AAC entrega a duração alimentada arredondada para cima em quadros
// de 1.024 amostras, com o atraso próprio do codificador — nos
// relatórios reais do aparelho o excedente medido fica entre 2.112
// e 2.816 amostras. A conferência aceita esse excedente de fecho e
// reprova nomeado áudio ausente ou curto de verdade.
export function duracaoAudioCodificadaConfere(totalAmostras,
    amostrasCodificadas, duracaoCodificada) {
  if (!amostrasCodificadas || !duracaoCodificada) return false;
  const diferenca = duracaoCodificada - totalAmostras;
  return diferenca >= -1024 && diferenca <= 4096;
}

// conferência do arquivo gerado com relatório. Retomada pula a
// calibragem: a solicitação guardada no ponto já nasceu calibrada.
export async function renderizarPacote(pacote, renderizador, opcoes = {}) {
  const aoProgresso = opcoes.aoProgresso || (() => {});
  const sinal = opcoes.sinal || { cancelado: false };
  const preset = presetSaida(opcoes.preset);
  const totalQuadros = Math.min(pacote.linha.duracao_quadros,
    opcoes.limiteQuadros || pacote.linha.duracao_quadros);
  const totalAmostrasAudio = totalQuadros * AMOSTRAS_POR_QUADRO;
  const retomada = opcoes.retomada || null;
  if (retomada && retomada.preset && retomada.preset !== preset.id) {
    // Ponto de outra qualidade nunca se mistura: nomeado, ele só sai
    // com confirmação do editor, ou a retomada continua na qualidade
    // guardada.
    throw new ErroPacote([defeito('ponto de retomada em outra qualidade',
      `guardado em ${presetSaida(retomada.preset).nome}`,
      `renderização escolhida em ${preset.nome}`,
      `retomar em ${presetSaida(retomada.preset).nome} ou descartar ` +
        'o ponto guardado com confirmação e renderizar em ' +
        preset.nome)]);
  }
  if (retomada && !retomada.reservaMoovBytes) {
    throw new ErroPacote([defeito('ponto de retomada guardado',
      'guardado por versão anterior do aplicativo',
      'ponto guardado pela versão vigente',
      'descartar o ponto guardado com confirmação e renderizar de novo')]);
  }
  if (retomada && (retomada.hashPacote !== pacote.manifesto.hash_pacote ||
      retomada.totalQuadros !== totalQuadros ||
      retomada.proximoQuadro < 0 || retomada.proximoQuadro > totalQuadros)) {
    throw new ErroPacote([defeito('ponto de retomada',
      `quadro ${retomada.proximoQuadro} de ${retomada.totalQuadros}`,
      `mesmo pacote, ${totalQuadros} quadros`,
      'descartar o ponto guardado e renderizar de novo')]);
  }
  const quadroInicial = retomada ? retomada.proximoQuadro : 0;
  const inicio = performance.now();
  const instrumentacao = criarInstrumentacaoDesempenho({ origemMs: inicio });
  const sondagensInstrumentacao = [];
  const aoSondagemInstrumentacao = (sondagem) => {
    sondagensInstrumentacao.push(sondagem);
    instrumentacao.registrarDuracao(
      `sondagem:${sondagem.rotulo}`, sondagem.duracaoMs);
  };
  let temposCalibracaoInstrumentacao = null;
  const filaVideoInstrumentacao = { maxima: 0, somaAmostras: 0,
    amostras: 0, tetoVigente: 8 };
  const montagemInstrumentacao = { operacoesLeitura: 0,
    operacoesEscritaTrechos: 0, bytesLidos: 0, bytesEscritosTrechos: 0,
    partes: 0, trechoBytes: 1024 * 1024 };
  let capasInstrumentacao = { tempoMs: 0, quantidade: 0 };
  const criadoEm = (retomada && retomada.criadoEm) ||
    new Date().toISOString();
  const descritivos = metadadosDescritivosPacote(pacote);
  // Capas preparadas dos cartazes declarados, também na retomada:
  // o ponto guardado não guarda bytes de imagem, e as capas nascem
  // de novo dos cartazes do mesmo pacote.
  const encerrarFaseCapas = instrumentacao.iniciarFase('preparacaoCapas');
  const capasPreparadas = await prepararCapasArquivo(pacote, descritivos);
  const faseCapas = encerrarFaseCapas();
  capasInstrumentacao = { tempoMs: faseCapas ? faseCapas.duracaoMs : 0,
    quantidade: capasPreparadas.length };
  const metadadosArquivo = montarMetadadosArquivo(
    { ...descritivos, capas: capasPreparadas }, preset,
    (retomada && retomada.metadados &&
      retomada.metadados.criadoEm) || criadoEm);
  if (retomada && retomada.metadados) {
    // A data e o preset do ponto guardado governam o arquivo; os
    // demais campos são os declarados no mesmo pacote.
    metadadosArquivo.criadoEm = retomada.metadados.criadoEm;
    metadadosArquivo.comentario = preset.nome;
  }
  const vinhetaFonte = pacote.videos &&
    pacote.videos.get('midia/vinheta.mp4');
  const relatorio = {
    aplicativo: 'Renderizador Editorial', versao: VERSAO_APLICATIVO,
    geradoEm: new Date().toISOString(),
    preset: { id: preset.id, nome: preset.nome,
      largura: preset.largura, altura: preset.altura,
      escala: preset.escala,
      quadrosPorSegundo: preset.quadrosPorSegundo,
      faixaTaxaVideoMbps: [preset.taxaVideoMinimaMbps,
        preset.taxaVideoMaximaMbps],
      taxaVideoAlvoMbps: preset.taxaVideoAlvoMbps },
    metadados: { descritivos: { ...metadadosArquivo,
        capas: metadadosArquivo.capas.map((capa) => ({
          caminho: capa.caminho, campo: capa.campo, tipo: capa.tipo,
          largura: capa.largura, altura: capa.altura,
          bytes: capa.bytes.length })) },
      ausentes: metadadosArquivo.ausentes },
    pacote: { pacoteId: pacote.manifesto.pacote_id,
      portal: pacote.manifesto.producao.portal,
      manchete: pacote.manifesto.producao.manchete,
      slug: pacote.manifesto.producao.slug,
      hashPacote: pacote.manifesto.hash_pacote,
      hashMontagem: pacote.manifesto.producao.hash_montagem,
      formato: pacote.manifesto.versao_formato,
      versoesFormatoCompativeis: [...VERSOES_FORMATO_COMPATIVEIS],
      limiteZipPacote: { ...LIMITE_ZIP_PACOTE },
      origemMaterial: origemMaterialPacote(pacote.manifesto, preset),
      vinhetaFonte: vinhetaFonte
        ? { largura: vinhetaFonte.largura, altura: vinhetaFonte.altura }
        : null,
      duracaoQuadros: pacote.linha.duracao_quadros },
    renderizacao: { quadros: totalQuadros,
      preset: preset.id, presetNome: preset.nome,
      parcial: totalQuadros < pacote.linha.duracao_quadros,
      retomada: retomada
        ? { retomouDoQuadro: quadroInicial, totalQuadros,
            preset: preset.id } : null },
  };
  let montador = null;
  let arquivoFinalizado = false;
  let montagemFinal = null;
  const progresso = (etapa, quadro, fracao, extra = {}) => {
    const decorridoMs = performance.now() - inicio;
    const feitos = Math.max(0, quadro - quadroInicial);
    const velocidade = feitos > 0 ? feitos / (decorridoMs / 1000) : 0;
    aoProgresso({ etapa, quadro, totalQuadros, fracao,
      decorridoMs: Math.round(decorridoMs),
      restanteMs: velocidade > 0 && quadro < totalQuadros
        ? Math.round((totalQuadros - quadro) / velocidade * 1000) : null,
      quadrosPorSegundo: Number(velocidade.toFixed(2)),
      bytesEscritos: montador ? montador.posicao : 0, ...extra });
  };

  // Medidas por fase para o relatório: onde o tempo da renderização
  // foi gasto neste aparelho, sem custo por quadro além de relógio.
  const desempenho = { calibracaoMs: 0, desenhoEDecodificacaoMs: 0,
    codificacaoMs: 0, retomadaMs: 0, ajusteTaxaMs: 0,
    alimentacaoAudioMs: 0, esperaFilaVideoMs: 0, esperaEscritaMs: 0,
    pontosRetomada: 0, montagemArquivoMs: 0 };
  // Medidas por trecho e por cena para o relatório enriquecido e
  // amostras do aparelho a cada trecho, sem custo no caminho quente
  // além de somas por quadro com os relógios já lidos para as fases.
  const monitorAparelho = criarMonitorAparelhoRelatorio();
  monitorAparelho.amostrar('inicio', quadroInicial, 0);
  const cenasBaseRelatorio = cenasRelatorio(pacote.linha, totalQuadros);
  const cenasMedidasRelatorio = cenasBaseRelatorio.map((cena) => ({
    indice: cena.indice, id: cena.id, quadrosRenderizados: 0,
    paredeMs: 0, taxaSolicitadaPonderada: 0,
    caminhoDiretoQuadros: 0, caminhoCanvasQuadros: 0, motivosCanvas: {},
    fases: fasesRelatorioZeradas() }));
  const trechosMedidosRelatorio = [];
  let trechoMedidoAtual = null;
  let indiceCenaRelatorio = Math.max(0, cenasBaseRelatorio.findIndex(
    (cena) => quadroInicial >= cena.inicioQuadro &&
      quadroInicial < cena.fimQuadro));
  // Progresso honesto desde o início: zero enquanto prepara o
  // essencial e, daí em diante, a fração de quadros já renderizados.
  // Retomando, o progresso nasce no quadro guardado.
  progresso('preparando', quadroInicial,
    totalQuadros ? 0.97 * quadroInicial / totalQuadros : 0);
  // Solicitação candidata: a guardada no ponto de retomada, ou a
  // fixa das medições do aparelho — ela só vale se a calibragem
  // falhar, porque quem decide é a curva medida deste conteúdo,
  // sem herança da peça anterior.
  let taxaVideoSolicitada = retomada && retomada.taxaSolicitadaBps
    ? retomada.taxaSolicitadaBps
    : preset.taxaSolicitadaPadraoBps;
  // Codificador sondado antes de qualquer quadro, com a configuração
  // exata do preset escolhido no alvo dele: recusa aparece nomeada,
  // com a rota de renderizar em Full HD, sem troca silenciosa. A
  // conferência de espaço, estimada pelo preset, entra depois da
  // limpeza da saída anterior e antes do primeiro quadro da peça.
  if (!retomada) {
    relatorio.renderizacao.bytesSaidaEstimados = estimarBytesSaida(
      totalQuadros / QUADROS_POR_SEGUNDO, preset);
    const encerrarSondagemInicial =
      instrumentacao.iniciarFase('sondagemInicialVideo');
    try {
      await sondarConfiguracao(
        typeof VideoEncoder !== 'undefined' ? VideoEncoder : undefined,
        configuracoesVideoCandidatas(preset.taxaVideoAlvoBps, preset),
        `codificação de vídeo em ${preset.nome}`,
        `H.264 ${preset.largura} × ${preset.altura}, ` +
          `${preset.quadrosPorSegundo} fps, taxa de vídeo entre ` +
          `${preset.taxaVideoMinimaMbps} e ` +
          `${preset.taxaVideoMaximaMbps} Mbps em taxa constante`,
        preset.id === '4k' ? 'renderizar em Full HD' : ROTA_SERVIDOR,
        aoSondagemInstrumentacao);
    } finally { encerrarSondagemInicial(); }
  }
  // Calibragem pela pré-renderização, antes de qualquer quadro da
  // peça: janelas reais na resolução do preset, em duas taxas,
  // medem a curva de resposta deste conteúdo, e a solicitação da
  // renderização completa nasce dessa curva. Falha na calibragem
  // não trava a peça: vale a candidata, nomeada no relatório, e o
  // controle de orçamento corrige pelo byte entregue.
  let calibracaoTaxaVideo = retomada &&
      retomada.calibracaoTaxaVideo &&
      !retomada.calibracaoTaxaVideo.falha
    ? retomada.calibracaoTaxaVideo : null;
  if (!retomada) {
    const encerrarFaseCalibragem = instrumentacao.iniciarFase('calibragem');
    const inicioCalibracao = performance.now();
    progresso('calibrando', 0, 0,
      { calibracaoFracao: 0, calibracaoFeitos: 0, calibracaoTotal: 0 });
    try {
      calibracaoTaxaVideo = await calibrarTaxaVideoPreRenderizacao({
        renderizador, totalQuadros, sinal, preset,
        aoSondagem: aoSondagemInstrumentacao,
        aoInstrumentacaoCalibracao: (tempos) => {
          temposCalibracaoInstrumentacao = tempos;
        },
        aoProgressoCalibracao: (feitos, totalAmostra) => {
          progresso('calibrando', 0,
            totalAmostra ? feitos / totalAmostra : 0,
            { calibracaoFracao: totalAmostra ? feitos / totalAmostra : 0,
              calibracaoFeitos: feitos, calibracaoTotal: totalAmostra });
        },
      });
      if (calibracaoTaxaVideo) {
        taxaVideoSolicitada = calibracaoTaxaVideo.taxaSolicitadaBps;
      }
    } catch (erro) {
      if (sinal.cancelado || (erro && erro.cancelado)) throw erro;
      calibracaoTaxaVideo = { falha: String((erro && erro.message) || erro) };
    } finally {
      desempenho.calibracaoMs = Math.round(
        performance.now() - inicioCalibracao);
      if (calibracaoTaxaVideo && !calibracaoTaxaVideo.falha) {
        calibracaoTaxaVideo.tempoMs = desempenho.calibracaoMs;
      }
      monitorAparelho.amostrar('apos-calibragem', quadroInicial,
        performance.now() - inicio);
      encerrarFaseCalibragem();
    }
  }
  const expoenteResposta = calibracaoTaxaVideo &&
      !calibracaoTaxaVideo.falha &&
      Number.isFinite(calibracaoTaxaVideo.expoenteResposta)
    ? calibracaoTaxaVideo.expoenteResposta
    : (retomada && Number.isFinite(retomada.expoenteResposta)
      ? retomada.expoenteResposta : EXPOENTE_RESPOSTA_PADRAO);
  const taxaVideoSolicitadaInicial = taxaVideoSolicitada;
  const ajustesTaxaVideo = [];
  const encerrarSondagensRenderizacao =
    instrumentacao.iniciarFase('sondagensRenderizacao');
  let configVideo; let configAudio;
  try {
    [configVideo, configAudio] = await Promise.all([
      sondarConfiguracao(
        typeof VideoEncoder !== 'undefined' ? VideoEncoder : undefined,
        configuracoesVideoCandidatas(taxaVideoSolicitada, preset),
        `codificação de vídeo em ${preset.nome}`,
        `H.264 ${preset.largura} × ${preset.altura}, ` +
          `${preset.quadrosPorSegundo} fps, taxa de vídeo entre ` +
          `${preset.taxaVideoMinimaMbps} e ` +
          `${preset.taxaVideoMaximaMbps} Mbps em taxa constante`,
        preset.id === '4k' ? 'renderizar em Full HD' : ROTA_SERVIDOR,
        aoSondagemInstrumentacao),
      sondarConfiguracao(
        typeof AudioEncoder !== 'undefined' ? AudioEncoder : undefined,
        configuracoesAudioCandidatas(), 'codificação de áudio',
        'AAC dual-mono, 48 kHz, 128 kbps em taxa constante',
        ROTA_SERVIDOR, aoSondagemInstrumentacao),
    ]);
  } finally { encerrarSondagensRenderizacao(); }
  const inicioPreparacaoRenderizacao = performance.now();
  relatorio.renderizacao.configuracaoVideo = {
    preset: preset.id, presetNome: preset.nome,
    largura: configVideo.width || preset.largura,
    altura: configVideo.height || preset.altura,
    codec: configVideo.codec, bitrateMode: configVideo.bitrateMode || null,
    hardwareAcceleration: configVideo.hardwareAcceleration || null,
    taxaAlvoBps: preset.taxaVideoAlvoBps,
    taxaSolicitadaBps: configVideo.bitrate || null };
  relatorio.renderizacao.configuracaoAudio = {
    codec: configAudio.codec, bitrateMode: configAudio.bitrateMode || null,
    taxaAlvoBps: TAXA_AUDIO_BPS,
    taxaSolicitadaBps: configAudio.bitrate || null };
  relatorio.renderizacao.taxaVideo = {
    metodo: retomada
      ? 'solicitação calibrada guardada no ponto de retomada'
      : `pré-renderização em ${preset.largura} × ${preset.altura} ` +
        'medindo a curva de resposta deste conteúdo em duas taxas ' +
        'solicitadas do preset, solicitação da renderização ' +
        'completa nascida dessa curva e controle de orçamento ' +
        'amortecido pelo acumulado real e pela distribuição da ' +
        'calibragem',
    calibracao: calibracaoTaxaVideo,
    vinheta: calibracaoTaxaVideo && !calibracaoTaxaVideo.falha
      ? calibracaoTaxaVideo.vinheta || null : null,
    taxaSolicitadaBps: taxaVideoSolicitadaInicial,
    taxaSolicitadaFinalBps: taxaVideoSolicitadaInicial,
    ajustes: ajustesTaxaVideo,
    preset: preset.id, presetNome: preset.nome,
    alvoMbps: preset.taxaVideoAlvoMbps,
    faixaVigenteMbps: [preset.taxaVideoMinimaMbps,
      preset.taxaVideoMaximaMbps] };

  const nomeArquivo = `video-${pacote.manifesto.producao.slug}.mp4`;
  const nomeInterno = nomeArquivo;
  const raiz = await obterRaizArmazenamento();
  relatorio.renderizacao.armazenamento = infoArmazenamento();
  const pastaSaida = await pastaSaidaArmazenamento(true);
  if (!retomada) {
    // Renderização nova começa limpa: ponto guardado de outra
    // tentativa sai antes do primeiro quadro. A pasta de partes é
    // aberta depois da limpeza, para o identificador valer para a
    // pasta vigente, não para a removida.
    await descartarRetomada();
    await descartarPecaConcluida();
    try { await pastaSaida.removeEntry(nomeInterno); } catch (_) { /* primeira renderização */ }
  }
  const pastaPartes = await comNovasTentativas(
    () => pastaSaida.getDirectoryHandle('partes', { create: true }));
  if (!retomada) {
    const bytesEstimados = relatorio.renderizacao.bytesSaidaEstimados;
    try {
      if (typeof navigator !== 'undefined' && navigator.storage &&
          navigator.storage.estimate) {
        const estimativa = await navigator.storage.estimate();
        if (estimativa && estimativa.quota) {
          const livre = estimativa.quota - (estimativa.usage || 0);
          const necessario = bytesEstimados * 2;
          relatorio.renderizacao.espacoAparelho = {
            livreEstimadoBytes: livre, necessarioBytes: necessario };
          if (livre < necessario) {
            throw new ErroPacote([defeito(
              `espaço no aparelho para ${preset.nome}`,
              `${Math.round(livre / 1048576)} MB livres estimados`,
              `${Math.ceil(necessario / 1048576)} MB para partes ` +
                `guardadas e vídeo em ${preset.nome}`,
              preset.id === '4k'
                ? 'liberar espaço no aparelho ou renderizar em Full HD'
                : 'liberar espaço no aparelho')]);
          }
        }
      }
    } catch (erro) {
      if (erro instanceof ErroPacote) throw erro;
      /* estimativa indisponível: a renderização segue */
    }
  }

  // Partes do arquivo em formação: cada ponto de retomada fecha a
  // parte atual no armazenamento privado e guarda o estado. Parte
  // fechada é durável mesmo se o sistema encerrar o aplicativo;
  // a parte em formação, não — por isso o estado só avança em
  // partes fechadas, e a retomada recomeça do último ponto.
  let partes = retomada ? retomada.partes.map((parte) => ({ ...parte })) : [];
  let parteAtual = null;
  const abrirParte = async (inicioLogico) => {
    const nome = `parte-${String(partes.length).padStart(4, '0')}.bin`;
    try { await pastaPartes.removeEntry(nome); } catch (_) { /* parte nova */ }
    const handleParte = await comNovasTentativas(
      () => pastaPartes.getFileHandle(nome, { create: true }));
    const escritaParte = await comNovasTentativas(
      () => handleParte.createWritable());
    parteAtual = { nome, inicio: inicioLogico, escrita: escritaParte };
  };
  const escreverNaParte = async (posicao, bytes) => {
    if (!parteAtual) throw new Error('parte do arquivo em formação não aberta');
    // Escrita posicionada é idempotente: repetir o mesmo trecho na
    // mesma posição reproduz o arquivo, então erro transitório do
    // armazenamento ganha nova tentativa sem corromper a montagem.
    await comNovasTentativas(() => parteAtual.escrita.write(
      { type: 'write', position: posicao - parteAtual.inicio, data: bytes }));
  };
  montador = new MontadorMp4(escreverNaParte, { preset,
    metadados: metadadosArquivo, criadoEm,
    duracaoQuadros: totalQuadros,
    amostrasAudioPrevistas:
      Math.ceil(totalAmostrasAudio / 1024) + 4 });
  let erroCodificacao = null;
  let descricaoAvcC = retomada && retomada.avcC && retomada.avcC.length
    ? Uint8Array.from(retomada.avcC) : null;
  let descricaoAac = null;
  let primeiroTimestampAudio = null;
  if (retomada) {
    montador.posicao = retomada.posicao;
    montador.inicioMoov = retomada.inicioMoov || 0;
    montador.reservaMoovBytes = retomada.reservaMoovBytes;
    montador.inicioMdat = retomada.inicioMdat;
    montador.blocoPosicao = retomada.posicao;
    montador.video.amostras = retomada.videoAmostras.map(
      (amostra) => ({ ...amostra }));
    // Partes guardadas conferidas antes de codificar qualquer
    // quadro novo: parte ausente ou curta nomeia o defeito e o
    // ponto guardado não é usado.
    for (const parte of partes) {
      let arquivoParte = null;
      try {
        arquivoParte = await (await pastaPartes.getFileHandle(parte.nome)).getFile();
      } catch (_) { /* nomeado abaixo */ }
      if (!arquivoParte || arquivoParte.size !== parte.bytes) {
        throw new ErroPacote([defeito('parte guardada da renderização',
          arquivoParte ? `${parte.nome} com ${arquivoParte.size} bytes`
            : `${parte.nome} ausente`,
          `${parte.nome} com ${parte.bytes} bytes`,
          'descartar o ponto guardado e renderizar de novo')]);
      }
    }
  }
  const criarCodificadorVideo = () => new VideoEncoder({
    output: (chunk, metadata) => {
      try {
        if (!descricaoAvcC && metadata && metadata.decoderConfig &&
            metadata.decoderConfig.description) {
          descricaoAvcC = new Uint8Array(metadata.decoderConfig.description);
        }
        const dados = new Uint8Array(chunk.byteLength);
        chunk.copyTo(dados);
        const quadro = Math.round(chunk.timestamp * QUADROS_POR_SEGUNDO / 1000000);
        montador.adicionarVideo(dados, quadro, chunk.type === 'key');
      } catch (erro) { erroCodificacao = erroCodificacao || erro; }
    },
    error: (erro) => { erroCodificacao = erroCodificacao || erro; },
  });
  let codificadorVideo = criarCodificadorVideo();
  const codificadorAudio = new AudioEncoder({
    output: (chunk, metadata) => {
      try {
        if (!descricaoAac && metadata && metadata.decoderConfig &&
            metadata.decoderConfig.description) {
          descricaoAac = [...new Uint8Array(metadata.decoderConfig.description)];
        }
        if (primeiroTimestampAudio === null) primeiroTimestampAudio = chunk.timestamp;
        const dados = new Uint8Array(chunk.byteLength);
        chunk.copyTo(dados);
        const duracaoAmostras = chunk.duration
          ? Math.max(1, Math.round(chunk.duration * AMOSTRAGEM_AUDIO / 1000000)) : 1024;
        montador.adicionarAudio(dados, duracaoAmostras);
      } catch (erro) { erroCodificacao = erroCodificacao || erro; }
    },
    error: (erro) => { erroCodificacao = erroCodificacao || erro; },
  });

  // Controle de orçamento da taxa, amortecido: a solicitação já
  // nasceu da curva medida deste conteúdo, então a renderização
  // completa anda sem ajuste enquanto o acumulado real e a
  // distribuição da calibragem projetam o fechamento dentro da
  // faixa. Fora dela, com histerese e espera entre ajustes, a
  // solicitação do restante corrige pela curva medida, com
  // codificador novo já configurado e quadro-chave na entrada do
  // trecho; se a configuração nova for recusada, o vigente segue.
  // Cada correção fica nomeada no relatório, com a projeção, a
  // taxa esperada do restante e o motivo do controle.
  let quadroUltimoAjusteTaxa = quadroInicial;
  let bytesUltimoAjusteTaxa = montador.video.amostras
    .reduce((total, amostra) => total + amostra.tamanho, 0);
  // Estado do controle amortecido, guardado no ponto de retomada
  // para a espera entre ajustes e a direção do último valerem
  // também depois de retomar, sem o controle recomeçar nervoso.
  const controleGuardado = retomada && retomada.controleTaxaVideo
    ? retomada.controleTaxaVideo : null;
  const ajustesAnterioresTaxa = controleGuardado &&
      Number.isFinite(controleGuardado.ajustesFeitos)
    ? controleGuardado.ajustesFeitos : 0;
  let quadroUltimoAjusteReal = controleGuardado &&
      Number.isFinite(controleGuardado.quadroUltimoAjuste)
    ? controleGuardado.quadroUltimoAjuste : null;
  let direcaoUltimoAjusteTaxa = controleGuardado &&
      Number.isFinite(controleGuardado.direcaoUltimoAjuste)
    ? controleGuardado.direcaoUltimoAjuste : 0;
  let solicitacaoPonderadaTaxa = controleGuardado &&
      Number.isFinite(controleGuardado.solicitacaoPonderadaTaxa)
    ? controleGuardado.solicitacaoPonderadaTaxa : 0;
  let quadrosPonderadosTaxa = controleGuardado &&
      Number.isFinite(controleGuardado.quadrosPonderadosTaxa)
    ? controleGuardado.quadrosPonderadosTaxa : 0;
  let forcarQuadroChave = false;
  // Vinheta medida na calibragem, com a solicitação limitada pelo
  // alvo dela: vale também na retomada, porque a calibragem
  // guardada no ponto traz a faixa e o limite medidos.
  const vinhetaTaxaVideo = calibracaoTaxaVideo &&
      !calibracaoTaxaVideo.falha && calibracaoTaxaVideo.vinheta &&
      Number.isFinite(calibracaoTaxaVideo.vinheta.inicioQuadro) &&
      Number.isFinite(
        calibracaoTaxaVideo.vinheta.taxaSolicitadaLimiteBps)
    ? calibracaoTaxaVideo.vinheta : null;
  let limiteVinhetaAplicado = false;
  const registrarTrechoTaxaVideo = async (proximoQuadro) => {
    await codificadorVideo.flush();
    if (erroCodificacao) throw erroCodificacao;
    const bytesFeitos = montador.video.amostras
      .reduce((total, amostra) => total + amostra.tamanho, 0);
    const quadrosTrecho = proximoQuadro - quadroUltimoAjusteTaxa;
    const bytesTrecho = bytesFeitos - bytesUltimoAjusteTaxa;
    if (quadrosTrecho <= 0 || bytesTrecho <= 0) return null;
    solicitacaoPonderadaTaxa += taxaVideoSolicitada * quadrosTrecho;
    quadrosPonderadosTaxa += quadrosTrecho;
    quadroUltimoAjusteTaxa = proximoQuadro;
    bytesUltimoAjusteTaxa = bytesFeitos;
    return { bytesFeitos, quadrosTrecho, bytesTrecho };
  };
  const trocarTaxaSolicitada = (novaTaxa, proximoQuadro, trecho,
      detalhes = {}) => {
    const inicioAjuste = detalhes.inicioAjuste || performance.now();
    const taxaSolicitadaAnteriorBps = taxaVideoSolicitada;
    const quadroAjusteAnterior = quadroUltimoAjusteReal;
    let novoCodificador = null;
    try {
      novoCodificador = criarCodificadorVideo();
      novoCodificador.configure({ ...configVideo, bitrate: novaTaxa });
    } catch (_) {
      try { if (novoCodificador) novoCodificador.close(); } catch (_) { /* recusado */ }
      return false;
    }
    const codificadorAnterior = codificadorVideo;
    codificadorVideo = novoCodificador;
    try { codificadorAnterior.close(); } catch (_) { /* já drenado */ }
    direcaoUltimoAjusteTaxa = novaTaxa > taxaVideoSolicitada ? 1 : -1;
    quadroUltimoAjusteReal = proximoQuadro;
    taxaVideoSolicitada = novaTaxa;
    forcarQuadroChave = true;
    ajustesTaxaVideo.push({ quadro: proximoQuadro,
      decorridoMs: Math.round(performance.now() - inicio),
      tempoAjusteMs: Math.round(performance.now() - inicioAjuste),
      quadrosDesdeAjusteAnterior: quadroAjusteAnterior === null
        ? null : proximoQuadro - quadroAjusteAnterior,
      taxaSolicitadaAnteriorBps,
      taxaSolicitadaBps: novaTaxa,
      direcao: novaTaxa > taxaSolicitadaAnteriorBps ? 'subiu' : 'desceu',
      bytesTrecho: trecho.bytesTrecho,
      taxaEntregueTrechoMbps: Number((trecho.bytesTrecho * 8 /
        (trecho.quadrosTrecho / QUADROS_POR_SEGUNDO) / 1000000)
        .toFixed(3)),
      ...(Number.isFinite(detalhes.projecaoMbps)
        ? { projecaoMbps: Number(detalhes.projecaoMbps.toFixed(3)) } : {}),
      ...(Number.isFinite(detalhes.taxaEsperadaRestanteMbps)
        ? { taxaEsperadaRestanteMbps:
            Number(detalhes.taxaEsperadaRestanteMbps.toFixed(3)) } : {}),
      ...(detalhes.motivo ? { motivoControle: detalhes.motivo } : {}) });
    relatorio.renderizacao.taxaVideo.taxaSolicitadaFinalBps = novaTaxa;
    return true;
  };
  const ajustarTaxaVideo = async (proximoQuadro,
      taxaEsperadaRestanteMbps = null, projecaoMbps = null,
      decisao = null) => {
    const inicioAjuste = performance.now();
    const trecho = await registrarTrechoTaxaVideo(proximoQuadro);
    if (!trecho) return;
    const novaTaxa = taxaVideoSolicitadaAjustada({
      quadrosFeitos: proximoQuadro, totalQuadros,
      bytesVideoFeitos: trecho.bytesFeitos,
      quadrosTrecho: trecho.quadrosTrecho,
      bytesTrecho: trecho.bytesTrecho,
      taxaSolicitadaTrechoBps: taxaVideoSolicitada,
      taxaSolicitadaMediaBps: quadrosPonderadosTaxa > 0
        ? solicitacaoPonderadaTaxa / quadrosPonderadosTaxa : null,
      taxaEsperadaRestanteMbps, projecaoMbps, preset,
      ajustesFeitos: ajustesAnterioresTaxa + ajustesTaxaVideo.length,
      expoenteResposta });
    // Mudança pequena demais não troca codificador nem força
    // quadro-chave: o resíduo fica para a conferência seguinte.
    const mudancaMinima = decisao && decisao.severo ? 0.03 : 0.05;
    if (!Number.isFinite(novaTaxa) ||
        Math.abs(novaTaxa - taxaVideoSolicitada) / taxaVideoSolicitada <
          mudancaMinima) {
      return;
    }
    trocarTaxaSolicitada(novaTaxa, proximoQuadro, trecho, {
      inicioAjuste, projecaoMbps, taxaEsperadaRestanteMbps,
      motivo: decisao && decisao.motivo });
  };
  // Entrada da vinheta: a solicitação passa a ser a que a
  // medição dela prevê entregar perto do alvo, independente do
  // déficit ou do excedente acumulado — déficit se corrige
  // antes, com a projeção já contando a vinheta medida, em vez
  // de subir a solicitação no trecho que mais entrega. Retomada
  // já dentro da vinheta com solicitação acima do limite, ponto
  // guardado por versão anterior, limita na retomada.
  const aplicarLimiteVinheta = async (quadro) => {
    if (!vinhetaTaxaVideo || limiteVinhetaAplicado) return;
    const naEntrada = quadro === vinhetaTaxaVideo.inicioQuadro;
    const retomadaDentro = quadro === quadroInicial &&
      quadro > vinhetaTaxaVideo.inicioQuadro &&
      taxaVideoSolicitada >
        vinhetaTaxaVideo.taxaSolicitadaLimiteBps * 1.03;
    if (!naEntrada && !retomadaDentro) return;
    limiteVinhetaAplicado = true;
    const novaTaxa = naEntrada
      ? vinhetaTaxaVideo.taxaSolicitadaLimiteBps
      : Math.min(taxaVideoSolicitada,
          vinhetaTaxaVideo.taxaSolicitadaLimiteBps);
    if (!Number.isFinite(novaTaxa) ||
        Math.abs(novaTaxa - taxaVideoSolicitada) / taxaVideoSolicitada <
          0.03) {
      return;
    }
    const inicioAjuste = performance.now();
    const trecho = await registrarTrechoTaxaVideo(quadro);
    if (!trecho) return;
    trocarTaxaSolicitada(novaTaxa, quadro, trecho, { inicioAjuste,
      taxaEsperadaRestanteMbps: preset.taxaVideoAlvoCalibracaoMbps,
      motivo: 'vinheta-limitada-pelo-alvo' });
  };
  const canvas = typeof OffscreenCanvas !== 'undefined'
    ? new OffscreenCanvas(preset.largura, preset.altura)
    : document.createElement('canvas');
  canvas.width = preset.largura; canvas.height = preset.altura;
  const ctx = canvas.getContext('2d');

  const audioArquivo = await pacote.arquivo(pacote.linha.audio.arquivo);
  const cabecalhoAudio = analisarCabecalhoWav(
    await lerFatia(audioArquivo, 0, Math.min(audioArquivo.size, 1024 * 1024)));

  // Áudio alimentado de uma janela deslizante de dois segundos do
  // WAV: uma leitura serve sessenta quadros de vídeo, em vez de uma
  // leitura de 6,4 KB por quadro. O PCM entregue ao codificador é o
  // mesmo, amostra a amostra. A codificação do áudio acontece no
  // fecho, depois do vídeo: a retomada guarda só vídeo, e o AAC
  // nasce inteiro numa única codificação, sem priming duplicado.
  let amostrasAlimentadas = 0;
  let janelaAudio = null;
  const alimentarAudioAte = async (amostrasAlvo) => {
    const inicioAlimentacao = performance.now();
    try {
      while (amostrasAlimentadas < Math.min(amostrasAlvo, totalAmostrasAudio)) {
        if (sinal.cancelado) throw new ErroCancelamento();
        if (!janelaAudio || amostrasAlimentadas < janelaAudio.inicioAmostras ||
            amostrasAlimentadas >= janelaAudio.fimAmostras) {
          const inicioBytes = cabecalhoAudio.inicioDados + amostrasAlimentadas * 4;
          const bytes = await lerFatia(audioArquivo, inicioBytes,
            Math.min(audioArquivo.size, inicioBytes + AMOSTRAGEM_AUDIO * 2 * 4));
          janelaAudio = { inicioAmostras: amostrasAlimentadas,
            fimAmostras: amostrasAlimentadas + Math.floor(bytes.length / 4), bytes };
        }
        // Blocos de um terço de segundo do mesmo PCM: o AAC
        // codifica as mesmas amostras, com uma chamada a cada
        // dez quadros de vídeo em vez de uma por quadro.
        const quantidade = Math.min(AMOSTRAS_POR_QUADRO * 10,
          totalAmostrasAudio - amostrasAlimentadas,
          janelaAudio.fimAmostras - amostrasAlimentadas);
        const desloc = (amostrasAlimentadas - janelaAudio.inicioAmostras) * 4;
        const dados = new AudioData({
          format: 's16', sampleRate: AMOSTRAGEM_AUDIO, numberOfFrames: quantidade,
          numberOfChannels: 2,
          timestamp: Math.round(amostrasAlimentadas * 1000000 / AMOSTRAGEM_AUDIO),
          data: janelaAudio.bytes.subarray(desloc, desloc + quantidade * 4),
        });
        try { codificadorAudio.encode(dados); }
        finally { dados.close(); }
        amostrasAlimentadas += quantidade;
        await aguardarFila(codificadorAudio, 8, sinal);
      }
    } finally {
      desempenho.alimentacaoAudioMs += performance.now() - inicioAlimentacao;
    }
  };

  // Ponto de retomada durável: drena o codificador para todas as
  // amostras até o quadro guardado chegarem, fecha a parte no
  // armazenamento e guarda o estado da montagem. Daí em diante,
  // sair do aplicativo, o sistema encerrar o processo ou uma
  // falha nomeada retomam deste quadro, não do zero.
  const guardarPontoRetomada = async (proximoQuadro) => {
    const inicioRetomada = performance.now();
    try {
    await codificadorVideo.flush();
    if (erroCodificacao) throw erroCodificacao;
    await montador.drenar();
    const parte = { nome: parteAtual.nome, inicio: parteAtual.inicio,
      bytes: montador.posicao - parteAtual.inicio };
    await parteAtual.escrita.close();
    parteAtual = null;
    partes.push(parte);
    const estado = {
      versao: 1,
      hashPacote: pacote.manifesto.hash_pacote,
      slug: pacote.manifesto.producao.slug,
      manchete: pacote.manifesto.producao.manchete,
      portal: pacote.manifesto.producao.portal,
      totalQuadros, proximoQuadro, preset: preset.id,
      presetNome: preset.nome, criadoEm,
      metadados: { ...metadadosArquivo,
        capas: metadadosArquivo.capas.map((capa) => ({
          caminho: capa.caminho, campo: capa.campo, tipo: capa.tipo,
          largura: capa.largura, altura: capa.altura,
          bytes: capa.bytes.length })) },
      posicao: montador.posicao, inicioMdat: montador.inicioMdat,
      inicioMoov: montador.inicioMoov,
      reservaMoovBytes: montador.reservaMoovBytes,
      videoAmostras: montador.video.amostras,
      avcC: descricaoAvcC ? [...descricaoAvcC] : [],
      taxaSolicitadaBps: taxaVideoSolicitada, expoenteResposta,
      calibracaoTaxaVideo: calibracaoTaxaVideo &&
          !calibracaoTaxaVideo.falha ? calibracaoTaxaVideo : null,
      controleTaxaVideo: {
        ajustesFeitos: ajustesAnterioresTaxa + ajustesTaxaVideo.length,
        quadroUltimoAjuste: quadroUltimoAjusteReal,
        direcaoUltimoAjuste: direcaoUltimoAjusteTaxa,
        solicitacaoPonderadaTaxa, quadrosPonderadosTaxa },
      partes, atualizadoEm: new Date().toISOString(),
    };
    await gravarEstadoRetomada(estado);
    desempenho.pontosRetomada++;
    if (opcoes.aoPontoRetomada) opcoes.aoPontoRetomada(estado);
    if (proximoQuadro < totalQuadros) await abrirParte(montador.posicao);
    return estado;
    } finally {
      desempenho.retomadaMs += performance.now() - inicioRetomada;
    }
  };

  const anexarTrechosECenasRelatorio = () => {
    const { trechos, cenas } = montarTrechosECenasRelatorio({
      linha: pacote.linha, totalQuadros, quadroInicial,
      amostrasVideo: montador.video.amostras,
      trechosMedidos: trechosMedidosRelatorio,
      cenasMedidas: cenasMedidasRelatorio });
    relatorio.renderizacao.trechos = trechos;
    relatorio.renderizacao.cenas = cenas;
  };

  let instrumentacaoAnexada = false;
  const anexarInstrumentacaoEtapa1 = () => {
    if (instrumentacaoAnexada) return;
    instrumentacaoAnexada = true;
    instrumentacao.registrarDuracao('desenhoEDecodificacao',
      desempenho.desenhoEDecodificacaoMs);
    instrumentacao.registrarDuracao('codificacaoChamadas',
      desempenho.codificacaoMs);
    instrumentacao.registrarDuracao('esperaFilaVideo',
      desempenho.esperaFilaVideoMs, 'espera');
    instrumentacao.registrarDuracao('esperaEscrita',
      desempenho.esperaEscritaMs, 'espera');
    instrumentacao.registrarDuracao('ajusteTaxa', desempenho.ajusteTaxaMs);
    instrumentacao.registrarDuracao('retomada', desempenho.retomadaMs);
    instrumentacao.registrarDuracao('alimentacaoAudio',
      desempenho.alimentacaoAudioMs);
    if (temposCalibracaoInstrumentacao) {
      instrumentacao.registrarDuracao('calibragemDesenho',
        temposCalibracaoInstrumentacao.desenhoMs);
      instrumentacao.registrarDuracao('calibragemCodificacaoChamadas',
        temposCalibracaoInstrumentacao.codificacaoMs);
      instrumentacao.registrarDuracao('calibragemEsperaFila',
        temposCalibracaoInstrumentacao.esperaFilaMs, 'espera');
      instrumentacao.registrarDuracao('calibragemFecho',
        temposCalibracaoInstrumentacao.fechoMs);
    }
    const instrumentacaoEtapa1 = {
      ...instrumentacao.resumo(),
      versaoEntrega: VERSAO_APLICATIVO,
      tempoAteMontagemMs: relatorio.renderizacao.tempoMs || null,
      capas: capasInstrumentacao,
      sondagens: sondagensInstrumentacao,
      sondagensTempoAcumuladoMs: sondagensInstrumentacao
        .reduce((t, sondagem) => t + sondagem.duracaoMs, 0),
      calibragem: temposCalibracaoInstrumentacao,
      filaVideo: {
        tetoVigente: filaVideoInstrumentacao.tetoVigente,
        maxima: filaVideoInstrumentacao.maxima,
        media: filaVideoInstrumentacao.amostras
          ? Number((filaVideoInstrumentacao.somaAmostras /
            filaVideoInstrumentacao.amostras).toFixed(2)) : null,
        amostras: filaVideoInstrumentacao.amostras,
        leitura: 'fila logo depois de cada chamada de codificação',
      },
      montagem: montagemInstrumentacao,
    };
    relatorio.renderizacao.instrumentacaoEtapa1 = instrumentacaoEtapa1;
    if (relatorio.renderizacao.desempenho) {
      relatorio.renderizacao.desempenho.instrumentacaoEtapa1 =
        instrumentacaoEtapa1;
    }
  };
  let handleFinal = null;
  let escritaFinal = null;
  instrumentacao.registrarIntervalo('preparacaoRenderizacao',
    inicioPreparacaoRenderizacao, performance.now());
  const encerrarFaseVideo = instrumentacao.iniciarFase('renderizacaoVideo');
  try {
    codificadorVideo.configure(configVideo);
    codificadorAudio.configure(configAudio);
    await abrirParte(montador.posicao);
    if (!retomada) await montador.iniciar();
    for (let quadro = quadroInicial; quadro < totalQuadros; quadro++) {
      if (sinal.cancelado) throw new ErroCancelamento();
      if (erroCodificacao) throw erroCodificacao;
      const inicioLimiteVinheta = performance.now();
      await aplicarLimiteVinheta(quadro);
      const msLimiteVinheta = performance.now() - inicioLimiteVinheta;
      if (msLimiteVinheta > 0.5) {
        desempenho.ajusteTaxaMs += msLimiteVinheta;
      }
      const inicioQuadroParede = performance.now();
      while (indiceCenaRelatorio < cenasBaseRelatorio.length - 1 &&
          quadro >= cenasBaseRelatorio[indiceCenaRelatorio].fimQuadro) {
        indiceCenaRelatorio++;
      }
      if (!trechoMedidoAtual || quadro >= trechoMedidoAtual.fimQuadro) {
        const inicioTrecho = Math.floor(quadro /
          QUADROS_POR_TRECHO_RELATORIO) * QUADROS_POR_TRECHO_RELATORIO;
        trechoMedidoAtual = { inicioQuadro: inicioTrecho,
          fimQuadro: Math.min(totalQuadros,
            inicioTrecho + QUADROS_POR_TRECHO_RELATORIO),
          quadrosRenderizados: 0, paredeMs: 0,
          taxaSolicitadaPonderada: 0, taxaSolicitadaInicioBps: null,
          taxaSolicitadaFimBps: null, fases: fasesRelatorioZeradas() };
        trechosMedidosRelatorio.push(trechoMedidoAtual);
      }
      const cenaMedidaAtual = cenasMedidasRelatorio[indiceCenaRelatorio];
      for (const medido of [trechoMedidoAtual, cenaMedidaAtual]) {
        medido.quadrosRenderizados++;
        medido.taxaSolicitadaPonderada += taxaVideoSolicitada;
      }
      if (trechoMedidoAtual.taxaSolicitadaInicioBps === null) {
        trechoMedidoAtual.taxaSolicitadaInicioBps = taxaVideoSolicitada;
      }
      trechoMedidoAtual.taxaSolicitadaFimBps = taxaVideoSolicitada;
      const registrarFaseRelatorio = (fase, ms) => {
        trechoMedidoAtual.fases[fase] += ms;
        cenaMedidaAtual.fases[fase] += ms;
      };
      const inicioDesenho = performance.now();
      // Prévia e codificação são caminhos independentes, em
      // qualquer peça: a vinheta em quadro cheio vai direta ao
      // codificador em todos os quadros dela, inclusive nos de
      // prévia, e o canvas desenhado nesses quadros serve só para
      // a tela mostrar o quadro vigente. A vinheta inteira anda
      // pelo mesmo caminho de pixel, sem um quadro a cada segundo
      // passar pela ida e volta do RGB do canvas no meio dos
      // quadros diretos; o restante da composição desenha e
      // codifica pelo canvas como sempre.
      const previaDevida = opcoes.aoQuadro &&
        (quadro % 30 === 0 || quadro === totalQuadros - 1);
      const detalheDireto = renderizador.quadroDiretoDetalhado
        ? await renderizador.quadroDiretoDetalhado(quadro, preset)
        : renderizador.quadroDireto
          ? { quadroFonte: await renderizador.quadroDireto(quadro, preset),
              motivo: null }
          : { quadroFonte: null,
              motivo: 'caminho-direto-indisponivel' };
      const direto = detalheDireto.quadroFonte;
      if (direto) {
        cenaMedidaAtual.caminhoDiretoQuadros++;
      } else {
        cenaMedidaAtual.caminhoCanvasQuadros++;
        const motivoCanvas = detalheDireto.motivo ||
          'caminho-direto-indisponivel';
        cenaMedidaAtual.motivosCanvas[motivoCanvas] =
          (cenaMedidaAtual.motivosCanvas[motivoCanvas] || 0) + 1;
        if (detalheDireto.camadasAtivas) {
          cenaMedidaAtual.camadasAtivasComVinheta =
            detalheDireto.camadasAtivas;
        }
      }
      // Desenho no canvas quando a codificação nasce dele ou
      // quando a prévia pede o quadro na tela; com quadro direto
      // e prévia devida, o desenho é só para a tela e quem entra
      // no codificador continua sendo o quadro direto.
      if (!direto || previaDevida) {
        if (ctx && ctx.setTransform) ctx.setTransform(1, 0, 0, 1, 0, 0);
        await renderizador.desenhar(ctx, quadro, preset);
      }
      const msDesenho = performance.now() - inicioDesenho;
      desempenho.desenhoEDecodificacaoMs += msDesenho;
      registrarFaseRelatorio('desenhoEDecodificacaoMs', msDesenho);
      if (previaDevida) opcoes.aoQuadro(canvas, quadro);
      const inicioCodificacao = performance.now();
      const quadroVideo = direto
        ? new VideoFrame(direto, {
            timestamp: Math.round(quadro * 1000000 / QUADROS_POR_SEGUNDO),
            duration: Math.round(1000000 / QUADROS_POR_SEGUNDO),
          })
        : new VideoFrame(canvas, {
            timestamp: Math.round(quadro * 1000000 / QUADROS_POR_SEGUNDO),
            duration: Math.round(1000000 / QUADROS_POR_SEGUNDO),
            // Composição opaca em cada pixel: descartar o alfa poupa
            // o codificador de converter um canal que a entrega não
            // tem, sem mudar um pixel do quadro.
            alpha: 'discard',
          });
      try {
        // Quadro-chave na retomada e em cada ponto guardado: o
        // trecho seguinte decodifica sozinho, sem depender do
        // trecho anterior.
        codificadorVideo.encode(quadroVideo, {
          keyFrame: quadro % 60 === 0 ||
            quadro % QUADROS_POR_PONTO_RETOMADA === 0 ||
            forcarQuadroChave });
        forcarQuadroChave = false;
      } finally {
        quadroVideo.close();
      }
      const msCodificacao = performance.now() - inicioCodificacao;
      const filaVideoAtual = codificadorVideo.encodeQueueSize || 0;
      filaVideoInstrumentacao.maxima =
        Math.max(filaVideoInstrumentacao.maxima, filaVideoAtual);
      filaVideoInstrumentacao.somaAmostras += filaVideoAtual;
      filaVideoInstrumentacao.amostras++;
      desempenho.codificacaoMs += msCodificacao;
      registrarFaseRelatorio('codificacaoMs', msCodificacao);
      const inicioEsperaFila = performance.now();
      // Fila mais profunda: o desenho dos próximos quadros anda
      // enquanto o codificador de hardware trabalha nos
      // anteriores, em vez de o processo inteiro esperar a cada
      // quatro quadros. O contrafluxo continua: fila cheia espera
      // o evento de saída, com a sondagem curta de reserva.
      await aguardarFila(codificadorVideo, 8, sinal);
      const msEsperaFila = performance.now() - inicioEsperaFila;
      desempenho.esperaFilaVideoMs += msEsperaFila;
      registrarFaseRelatorio('esperaFilaVideoMs', msEsperaFila);
      if (montador.bytesPendentes + montador.blocoBytes > 8 * 1024 * 1024) {
        const inicioEsperaEscrita = performance.now();
        await montador.aguardarLimite(8 * 1024 * 1024, sinal);
        const msEsperaEscrita = performance.now() - inicioEsperaEscrita;
        desempenho.esperaEscritaMs += msEsperaEscrita;
        registrarFaseRelatorio('esperaEscritaMs', msEsperaEscrita);
      }
      if (quadro % 5 === 0 || quadro === totalQuadros - 1) {
        progresso('renderizando', quadro + 1,
          0.97 * (quadro + 1) / totalQuadros);
      }
      // Dentro da vinheta quem governa é o limite medido dela:
      // o controle de orçamento não sobe a solicitação no trecho
      // que mais entrega, nem desfaz o limite no fecho.
      if ((quadro + 1) % QUADROS_POR_AJUSTE_TAXA_VIDEO === 0 &&
          totalQuadros - (quadro + 1) >= QUADROS_POR_AJUSTE_TAXA_VIDEO &&
          !(vinhetaTaxaVideo &&
            quadro + 1 >= vinhetaTaxaVideo.inicioQuadro) &&
          ajustesAnterioresTaxa + ajustesTaxaVideo.length < 16) {
        const amostras = montador.video.amostras;
        if (amostras.length >= 30) {
          // Controle de orçamento pelo byte real: projeção do
          // arquivo inteiro com o restante na taxa que este
          // conteúdo está entregando agora. Sem previsão de
          // janela: janela em trecho fácil já atrasou a correção
          // até 66% da peça, e janela em trecho movimentado já
          // disparou subida sem necessidade. Déficit enxergado
          // cedo corrige cedo, com passo proporcional.
          const bytesEntregues = amostras
            .reduce((total, amostra) => total + amostra.tamanho, 0);
          const acumuladaMbps = bytesEntregues * 8 /
            (amostras.length / QUADROS_POR_SEGUNDO) / 1000000;
          // Quadros ainda na fila do codificador entram pela taxa
          // acumulada, para a fila não virar déficit fantasma.
          const quadrosEmFila = Math.max(0, quadro + 1 - amostras.length);
          const bytesFeitos = bytesEntregues +
            acumuladaMbps * 1000000 / 8 *
            (quadrosEmFila / QUADROS_POR_SEGUNDO);
          const quadrosTrechoEntregues =
            amostras.length - quadroUltimoAjusteTaxa;
          const taxaEntregueTrechoMbps = quadrosTrechoEntregues > 0 &&
              bytesEntregues > bytesUltimoAjusteTaxa
            ? (bytesEntregues - bytesUltimoAjusteTaxa) * 8 /
              (quadrosTrechoEntregues / QUADROS_POR_SEGUNDO) / 1000000
            : acumuladaMbps;
          const quadrosDesdeUltimoAjuste =
            quadro + 1 - quadroUltimoAjusteTaxa;
          const mediaSolicitadaTaxa =
            quadrosPonderadosTaxa + quadrosDesdeUltimoAjuste > 0
              ? (solicitacaoPonderadaTaxa +
                  taxaVideoSolicitada * quadrosDesdeUltimoAjuste) /
                (quadrosPonderadosTaxa + quadrosDesdeUltimoAjuste)
              : taxaVideoSolicitada;
          const projecao = projecaoFechamentoTaxaVideo({
            preset, quadrosFeitos: quadro + 1, totalQuadros, bytesFeitos,
            taxaEntregueTrechoMbps,
            taxaSolicitadaBps: taxaVideoSolicitada,
            taxaSolicitadaMediaBps: mediaSolicitadaTaxa,
            calibracao: calibracaoTaxaVideo &&
                !calibracaoTaxaVideo.falha ? calibracaoTaxaVideo : null,
            expoenteResposta });
          const projecaoMbps = projecao ? projecao.projecaoMbps : null;
          // Decisão amortecida: histerese em volta da faixa,
          // espera para o ajuste anterior assentar e reversão só
          // com evidência forte; desvio acumulado grande corrige
          // já, em qualquer ponto da peça.
          const decisao = decisaoAjusteTaxaVideo({
            preset, projecaoMbps, quadrosFeitos: quadro + 1, totalQuadros,
            ajustesFeitos: ajustesAnterioresTaxa +
              ajustesTaxaVideo.length,
            quadrosDesdeUltimoAjuste: quadroUltimoAjusteReal === null
              ? Infinity : quadro + 1 - quadroUltimoAjusteReal,
            direcaoUltimoAjuste: direcaoUltimoAjusteTaxa });
          if (decisao.ajustar) {
            const inicioAjusteTrecho = performance.now();
            await ajustarTaxaVideo(quadro + 1,
              projecao.taxaEsperadaRestanteMbps, projecaoMbps, decisao);
            const msAjuste = performance.now() - inicioAjusteTrecho;
            desempenho.ajusteTaxaMs += msAjuste;
            registrarFaseRelatorio('ajusteTaxaMs', msAjuste);
          }
        }
      }
      if ((quadro + 1) % QUADROS_POR_PONTO_RETOMADA === 0 &&
          quadro + 1 < totalQuadros) {
        const inicioRetomadaTrecho = performance.now();
        await guardarPontoRetomada(quadro + 1);
        registrarFaseRelatorio('retomadaMs',
          performance.now() - inicioRetomadaTrecho);
      }
      const msQuadroParede = performance.now() - inicioQuadroParede;
      trechoMedidoAtual.paredeMs += msQuadroParede;
      cenaMedidaAtual.paredeMs += msQuadroParede;
      if ((quadro + 1) % QUADROS_POR_TRECHO_RELATORIO === 0 ||
          quadro === totalQuadros - 1) {
        monitorAparelho.amostrar('trecho', quadro + 1,
          performance.now() - inicio);
      }
    }
    // Vídeo inteiro codificado e guardado antes do áudio: parar
    // daqui em diante retoma direto no fecho.
    await guardarPontoRetomada(totalQuadros);
    codificadorVideo.close();
    encerrarFaseVideo();
    const encerrarFaseAudio = instrumentacao.iniciarFase('audioEFecho');
    progresso('finalizando', totalQuadros, 0.96);
    await abrirParte(montador.posicao);
    await alimentarAudioAte(totalAmostrasAudio);
    await codificadorAudio.flush();
    codificadorAudio.close();
    if (sinal.cancelado) throw new ErroCancelamento();
    if (erroCodificacao) throw erroCodificacao;
    if (!descricaoAvcC) {
      throw new ErroPacote([defeito('descrição H.264 do codificador', 'ausente',
        'avcC entregue pelo aparelho', ROTA_SERVIDOR)]);
    }
    montador.video.avcC = descricaoAvcC;
    montador.audio.primingAmostras = primeiroTimestampAudio !== null && primeiroTimestampAudio < 0
      ? Math.round(-primeiroTimestampAudio * AMOSTRAGEM_AUDIO / 1000000) : 0;
    const duracaoAudioCodificada = montador.audio.amostras
      .reduce((soma, a) => soma + a.duracaoAmostras, 0);
    if (!duracaoAudioCodificadaConfere(totalAmostrasAudio,
        montador.audio.amostras.length, duracaoAudioCodificada)) {
      throw new ErroPacote([defeito('áudio codificado',
        `${montador.audio.amostras.length} amostras AAC, ` +
          `${duracaoAudioCodificada} amostras de duração`,
        `${totalAmostrasAudio} amostras de duração`, ROTA_SERVIDOR)]);
    }
    if (montador.video.amostras.length !== totalQuadros) {
      throw new ErroPacote([defeito('quadros codificados', montador.video.amostras.length,
        totalQuadros, ROTA_SERVIDOR)]);
    }
    await montador.drenar();
    const parteAudio = { nome: parteAtual.nome, inicio: parteAtual.inicio,
      bytes: montador.posicao - parteAtual.inicio };
    await parteAtual.escrita.close();
    parteAtual = null;
    partes.push(parteAudio);
    encerrarFaseAudio();

    // Montagem do arquivo final a partir das partes fechadas, em
    // fluxo, e fecho do MP4 com tamanho do mdat e moov medidos.
    const encerrarFaseMontagem =
      instrumentacao.iniciarFase('montagemArquivo');
    const inicioMontagemArquivo = performance.now();
    montagemInstrumentacao.partes = partes.length;
    // Montagem do arquivo final a partir das partes preservadas, em
    // fluxo. As escritas do fecho — amostras de texto, cabeçalho do
    // mdat e moov — ficam registradas para a remontagem repetir o
    // mesmo arquivo a partir das partes, sem recodificar vídeo nem
    // áudio, quando a entrega do arquivo fechado não fechar o
    // tamanho montado.
    const escritasFecho = [];
    const montarArquivoFinal = async (remontagem = false) => {
      try { await pastaSaida.removeEntry(nomeInterno); } catch (_) { /* arquivo novo */ }
      handleFinal = await comNovasTentativas(
        () => pastaSaida.getFileHandle(nomeInterno, { create: true }));
      escritaFinal = await comNovasTentativas(() => handleFinal.createWritable());
      let posicaoFinal = 0;
      for (const parte of partes) {
        const arquivoParte = await (await pastaPartes.getFileHandle(parte.nome)).getFile();
        if (arquivoParte.size !== parte.bytes) {
          throw new ErroPacote([defeito('parte preservada da renderização',
            `${parte.nome}: ${arquivoParte.size} bytes entregues`,
            `${parte.bytes} bytes gravados`, ROTA_SERVIDOR)]);
        }
        for (let desloc = 0; desloc < arquivoParte.size; desloc += 1024 * 1024) {
          const trecho = await lerFatia(arquivoParte, desloc,
            Math.min(arquivoParte.size, desloc + 1024 * 1024));
          montagemInstrumentacao.operacoesLeitura++;
          montagemInstrumentacao.bytesLidos += trecho.length;
          await comNovasTentativas(() => escritaFinal.write(
            { type: 'write', position: posicaoFinal, data: trecho }));
          montagemInstrumentacao.operacoesEscritaTrechos++;
          montagemInstrumentacao.bytesEscritosTrechos += trecho.length;
          posicaoFinal += trecho.length;
        }
      }
      if (!remontagem) {
        montador.escrever = async (posicao, bytes) => {
          escritasFecho.push([posicao, bytes.slice()]);
          await comNovasTentativas(() => escritaFinal.write(
            { type: 'write', position: posicao, data: bytes }));
        };
        montagemFinal = await montador.finalizar(totalQuadros);
      } else {
        for (const [posicao, bytes] of escritasFecho) {
          await comNovasTentativas(() => escritaFinal.write(
            { type: 'write', position: posicao, data: bytes }));
        }
      }
      await escritaFinal.close();
      escritaFinal = null;
      arquivoFinalizado = true;
      return montagemFinal;
    };
    const montagem = await montarArquivoFinal(false);
    desempenho.montagemArquivoMs = Math.round(
      performance.now() - inicioMontagemArquivo);
    encerrarFaseMontagem();
    relatorio.renderizacao.tempoMs = Math.round(performance.now() - inicio);
    relatorio.renderizacao.quadrosPorSegundo = Number(
      ((totalQuadros - quadroInicial) /
        (relatorio.renderizacao.tempoMs / 1000)).toFixed(2));
    relatorio.renderizacao.descricaoAacDoCodificador = descricaoAac;
    relatorio.renderizacao.primingAmostras = montador.audio.primingAmostras;
    relatorio.renderizacao.desempenho = {
      calibracaoMs: desempenho.calibracaoMs,
      desenhoEDecodificacaoMs: Math.round(desempenho.desenhoEDecodificacaoMs),
      codificacaoMs: Math.round(desempenho.codificacaoMs),
      retomadaMs: Math.round(desempenho.retomadaMs),
      ajusteTaxaMs: Math.round(desempenho.ajusteTaxaMs),
      alimentacaoAudioMs: Math.round(desempenho.alimentacaoAudioMs),
      esperaFilaVideoMs: Math.round(desempenho.esperaFilaVideoMs),
      esperaEscritaMs: Math.round(desempenho.esperaEscritaMs),
      pontosRetomada: desempenho.pontosRetomada,
      montagemArquivoMs: desempenho.montagemArquivoMs,
      escritasArquivo: montagem.escritas,
      bytesPendentesEscritaMaximo: montagem.bytesPendentesMaximo };
    relatorio.arquivo = { nome: nomeArquivo, bytes: montagem.bytesArquivo };
    anexarTrechosECenasRelatorio();

    progresso('conferindo', totalQuadros, 0.99);
    const encerrarFaseConferencia =
      instrumentacao.iniciarFase('conferenciaArquivo');
    // Entrega do arquivo fechado com tamanho conferido: relendo o
    // arquivo final até o tamanho fechar com os bytes montados e,
    // persistindo a divergência, remontando a partir das partes
    // preservadas sem recodificar. A conferência recebe somente o
    // arquivo inteiro, ou o defeito nomeado de leitura truncada no
    // lugar das reprovações de conteúdo não alcançado.
    const entrega = await entregarArquivoFechado(
      () => handleFinal.getFile(), montagem.bytesArquivo, {
        remontar: () => montarArquivoFinal(true) });
    const arquivo = entrega.arquivo;
    relatorio.entregaArquivo = {
      bytesMontados: entrega.bytesMontados,
      tamanhoEntregue: entrega.tamanhoEntregue,
      bytesParaSalvar: null,
      bytesSalvos: null,
      leituras: entrega.leituras,
      remontagens: entrega.remontagens,
      tamanhoFechado: entrega.tamanhoFechado };
    const conferencia = entrega.defeitoLeituraTruncada
      ? { conferencias: [{ id: 'leitura-truncada',
            titulo: 'leitura truncada do arquivo fechado', ok: false,
            detalhe: `${entrega.tamanhoEntregue.toLocaleString('pt-BR')} ` +
              `bytes entregues, ${entrega.bytesMontados.toLocaleString('pt-BR')} ` +
              'bytes montados. O salvamento permanece bloqueado.' }],
          defeitos: [entrega.defeitoLeituraTruncada],
          identidade: null,
          especificacoes: {
            bytesArquivo: entrega.tamanhoEntregue,
            duracaoSegundos: totalQuadros / QUADROS_POR_SEGUNDO,
            preset: { id: preset.id, nome: preset.nome,
              largura: preset.largura, altura: preset.altura,
              faixaTaxaVideoMbps: [preset.taxaVideoMinimaMbps,
                preset.taxaVideoMaximaMbps] },
            metadados: {},
            video: { formato: 'avc1', codec: null, perfil: null,
              nivel: null, largura: preset.largura,
              altura: preset.altura,
              quadrosPorSegundo: QUADROS_POR_SEGUNDO,
              quadros: totalQuadros, quadrosChave: 0, taxaMbps: 0,
              taxaDeclaradaMbps: null, taxaMaximaDeclaradaMbps: null },
            audio: { formato: 'mp4a', canais: 2,
              amostragemHz: AMOSTRAGEM_AUDIO, amostrasAac: 0,
              taxaKbps: 0, taxaDeclaradaKbps: null, idioma: null,
              primingAmostras: 0 } } }
      : await conferirArquivoGerado(arquivo,
          { duracaoQuadros: totalQuadros, preset,
            bytesMontados: montagem.bytesArquivo, amostrasAudioReais: true,
            metadados: metadadosArquivo });
    encerrarFaseConferencia();
    anexarInstrumentacaoEtapa1();
    relatorio.conferencias = conferencia.conferencias;
    relatorio.itensConferidos = conferencia.itensConferidos || [];
    relatorio.especificacoes = conferencia.especificacoes;
    relatorio.metadados = {
      descritivos: { ...metadadosArquivo,
        capas: metadadosArquivo.capas.map((capa) => ({
          caminho: capa.caminho, campo: capa.campo, tipo: capa.tipo,
          largura: capa.largura, altura: capa.altura,
          bytes: capa.bytes.length })) },
      ausentes: metadadosArquivo.ausentes,
      lidosDoArquivo: conferencia.especificacoes.metadados,
      tecnicos: {
        estrutura: 'ftyp, moov antes do mdat, mdat',
        preset: preset.nome, largura: preset.largura,
        altura: preset.altura,
        quadrosPorSegundo: preset.quadrosPorSegundo,
        faixaTaxaVideoMbps: [preset.taxaVideoMinimaMbps,
          preset.taxaVideoMaximaMbps],
        codec: conferencia.especificacoes.video.codec,
        perfil: conferencia.especificacoes.video.perfil,
        nivel: conferencia.especificacoes.video.nivel,
        cor: 'BT.709 limitado',
        taxaVideoMbps: conferencia.especificacoes.video.taxaMbps,
        taxaVideoDeclaradaMbps:
          conferencia.especificacoes.video.taxaDeclaradaMbps,
        audio: 'AAC dual-mono, 48 kHz, 128 kbps',
        idiomaAudio: conferencia.especificacoes.audio.idioma,
        origemMaterial: relatorio.pacote.origemMaterial,
      },
    };
    relatorio.identidadeCanais = conferencia.identidade;
    // Defeito nomeado na conferência não apaga a peça renderizada:
    // o arquivo volta com o relatório e o aviso, e o editor decide
    // salvar em Fotos ou renderizar de novo pela rota nomeada.
    relatorio.defeitos = conferencia.defeitos;
    relatorio.conferenciaAprovada = conferencia.defeitos.length === 0;
    relatorio.renderizacao.aparelho = await monitorAparelho.finalizar(
      totalQuadros, relatorio.renderizacao.tempoMs);
    // Peça concluída guardada com o relatório antes de qualquer
    // limpeza: recarregada a página por memória no salvamento, a
    // peça volta do armazenamento sem renderizar de novo. Falha ao
    // guardar é nomeada no relatório, nunca silenciosa.
    relatorio.recuperacaoPeca = { guardada: true,
      arquivo: nomeArquivo, bytesMontados: montagem.bytesArquivo };
    try {
      await guardarPecaConcluida({ nomeArquivo,
        tamanhoMontado: montagem.bytesArquivo, relatorio });
    } catch (erro) {
      relatorio.recuperacaoPeca = { guardada: false,
        arquivo: nomeArquivo, bytesMontados: montagem.bytesArquivo,
        motivo: String((erro && erro.message) || erro) };
    }
    // Peça entregue com o tamanho fechado: o ponto guardado cumpriu
    // o papel e sai, com as partes, para não pesar no contêiner do
    // aplicativo. Leitura truncada preserva ponto e partes.
    if (entrega.tamanhoFechado) await descartarRetomada();
    progresso('concluido', totalQuadros, 1);
    return { arquivo, nomeArquivo, relatorio,
      defeitos: conferencia.defeitos,
      tamanhoMontado: montagem.bytesArquivo,
      entregaArquivo: relatorio.entregaArquivo,
      defeitoLeituraTruncada: entrega.defeitoLeituraTruncada };
  } catch (erro) {
    try { codificadorVideo.close(); } catch (_) { /* já fechado */ }
    try { codificadorAudio.close(); } catch (_) { /* já fechado */ }
    monitorAparelho.encerrar();
    if (parteAtual) {
      try { await parteAtual.escrita.abort(); } catch (_) { /* já encerrada */ }
      parteAtual = null;
    }
    if (escritaFinal) {
      try { await escritaFinal.abort(); } catch (_) { /* já encerrada */ }
      escritaFinal = null;
    }
    if (arquivoFinalizado && !sinal.cancelado && erro instanceof ErroPacote) {
      // A conferência final nomeou defeito sem devolver as medidas:
      // o MP4 já fechado é preservado e devolvido com o aviso.
      try {
        const arquivo = await handleFinal.getFile();
        relatorio.defeitos = erro.defeitos;
        relatorio.conferenciaAprovada = false;
        relatorio.conferencias = erro.defeitos.map((d) => ({
          id: 'conferencia', titulo: d.item, ok: false,
          detalhe: `Medido ${JSON.stringify(d.medido)}, vigente ` +
            `${JSON.stringify(d.vigente)}. Rota: ${d.rota}.` }));
        relatorio.especificacoes = relatorio.especificacoes || {
          bytesArquivo: arquivo.size,
          duracaoSegundos: totalQuadros / QUADROS_POR_SEGUNDO,
          video: { formato: 'avc1', largura: preset.largura,
            altura: preset.altura,
            quadros: totalQuadros, quadrosChave: 0, taxaMbps: 0 },
          audio: { formato: 'mp4a', canais: 2, amostragemHz: AMOSTRAGEM_AUDIO,
            amostrasAac: 0, taxaKbps: 0, primingAmostras: 0 } };
        relatorio.arquivo = { nome: nomeArquivo,
          bytes: montagemFinal ? montagemFinal.bytesArquivo : arquivo.size };
        anexarTrechosECenasRelatorio();
        anexarInstrumentacaoEtapa1();
        relatorio.renderizacao.aparelho = monitorAparelho.encerrar();
        const tamanhoMontado = montagemFinal
          ? montagemFinal.bytesArquivo : arquivo.size;
        relatorio.recuperacaoPeca = { guardada: true,
          arquivo: nomeArquivo, bytesMontados: tamanhoMontado };
        try {
          await guardarPecaConcluida({ nomeArquivo,
            tamanhoMontado, relatorio });
        } catch (erroGuardar) {
          relatorio.recuperacaoPeca = { guardada: false,
            arquivo: nomeArquivo, bytesMontados: tamanhoMontado,
            motivo: String((erroGuardar && erroGuardar.message) ||
              erroGuardar) };
        }
        if (arquivo.size === tamanhoMontado) await descartarRetomada();
        progresso('concluido', totalQuadros, 1);
        return { arquivo, nomeArquivo, relatorio, defeitos: erro.defeitos,
          tamanhoMontado,
          defeitoLeituraTruncada: arquivo.size === tamanhoMontado ? null
            : defeito('leitura truncada do arquivo fechado',
                `${arquivo.size} bytes entregues`,
                `${tamanhoMontado} bytes montados`, ROTA_SERVIDOR) };
      } catch (_) { /* sem leitura do arquivo, o erro original segue */ }
    }
    try { await pastaSaida.removeEntry(nomeInterno); } catch (_) { /* arquivo parcial já removido */ }
    if (sinal.cancelado) {
      // Cancelamento confirmado pelo editor apaga o progresso
      // guardado junto com o parcial.
      await descartarRetomada();
    } else {
      // Falha ou interrupção preserva o último ponto guardado: a
      // tela oferece Retomar do quadro guardado.
      const estado = await lerEstadoRetomada().catch(() => null);
      if (estado && estado.hashPacote === pacote.manifesto.hash_pacote) {
        erro.retomada = estado;
      }
    }
    throw erro;
  }
}

// Ao abrir, vídeos de renderizações anteriores guardados na saída
// saem do armazenamento privado: depois de fechar e reabrir, eles não
// têm mais caminho na tela, e centenas de megabytes parados pesam no
// contêiner do aplicativo instalado. Havendo ponto de retomada
// guardado, a saída fica: partes e estado são o caminho do botão
// Retomar. Isto roda só na abertura, antes de qualquer trabalho.
export async function limparSaidasAnteriores() {
  try {
    // Ponto de retomada guardado preserva a saída inteira: é dele
    // que o botão Retomar continua ao reabrir o aplicativo.
    if (await lerEstadoRetomada()) return false;
    // Peça concluída guardada também preserva a saída: é dela que
    // a tela final é recuperada ao reabrir, com o salvamento
    // disponível sem renderizar de novo.
    if (await lerResumoPecaConcluida()) return false;
    const raiz = await obterRaizArmazenamento();
    await comNovasTentativas(
      () => raiz.removeEntry('saida', { recursive: true }), 2);
    return true;
  } catch (_) { return false; }
}

// ---------------------------------------------------------------------
// Histórico de textos: a cada leitura do pacote e renderização, título,
// matéria e legenda ficam guardados no histórico interno leve do
// aparelho, com data, horário e dados da pauta e da renderização. O
// ZIP do pacote, o vídeo renderizado e as imagens dos cartazes não
// entram: o vídeo e os cartazes salvos já ficam na galeria pelo
// editor, e o histórico guarda só a memória editorial e técnica, em
// poucos kilobytes por pauta, declarando os dois cartazes que o
// pacote da pauta carrega, com dimensões e hash; recuperar a imagem
// é reabrir o pacote, que é a fonte das peças. A exportação é um ZIP
// leve, gerado aqui sem biblioteca externa, para guardar nos Arquivos
// pela folha de compartilhamento; a importação lê esse mesmo ZIP e
// restaura os registros, sem duplicar, inclusive os exportados antes
// dos cartazes entrarem no pacote.
// ---------------------------------------------------------------------
export const FORMATO_HISTORICO = 'historico-renderizador-editorial';
export const VERSAO_HISTORICO = '1.1';

function textoOuVazio(v) { return typeof v === 'string' ? v : ''; }
function numeroOuNulo(v) { return numero(v) ? v : null; }

// Declaração leve dos dois cartazes do pacote: caminho, dimensões,
// tamanho e hash de cada um, sem nenhum byte de imagem.
function declararCartazesHistorico(manifesto) {
  if (!formatoComCartazes(manifesto)) return null;
  const inventario = new Map(((manifesto && manifesto.arquivos) || [])
    .map((a) => [a.caminho, a]));
  const declaracao = {};
  for (const [campo, caminho] of Object.entries(CARTAZES_PACOTE)) {
    const registro = inventario.get(caminho) || {};
    const [largura, altura] = DIMENSOES_CARTAZES_PACOTE[campo];
    declaracao[campo] = { caminho, largura, altura,
      bytes: numeroOuNulo(registro.bytes),
      sha256: textoOuVazio(registro.sha256) || null };
  }
  return declaracao;
}

// Tentativa anterior superada: havendo renderização concluída
// posterior à tentativa registrada, a tentativa é anterior superada
// nomeada como tal, e a última tentativa corrente é a renderização
// mais recente — nunca a falha antiga ao lado do sucesso.
export function normalizarRegistroHistorico(registro) {
  if (!registro) return registro;
  const tentativa = registro.ultimaTentativa;
  const renderizacao = registro.ultimaRenderizacao;
  if (tentativa && renderizacao &&
      String(tentativa.em || '') < String(renderizacao.em || '')) {
    return { ...registro, ultimaTentativa: null,
      tentativaAnteriorSuperada: { ...tentativa,
        superadaEm: renderizacao.em } };
  }
  return registro;
}

// Relatório completo guardado com a renderização: a conferência
// aprovada sempre com a evidência anexada — inventário declarado ×
// lido item a item, amostras de áudio medidas e tamanhos montado,
// entregue e salvo. Cópia profunda só de dados, sem bytes de mídia.
function relatorioCompletoHistorico(relatorio, arquivo) {
  if (!relatorio) return null;
  let copia;
  try { copia = enxugarRelatorio(
    JSON.parse(JSON.stringify(relatorio, (chave, valor) =>
      valor instanceof Uint8Array || valor instanceof ArrayBuffer
        ? undefined : valor))); }
  catch (_) { return null; }
  copia.defeitos = deduplicarDefeitos(copia.defeitos || []);
  const entrega = copia.entregaArquivo || {};
  copia.entregaArquivo = {
    bytesMontados: numeroOuNulo(entrega.bytesMontados) ??
      numeroOuNulo(copia.arquivo && copia.arquivo.bytes),
    tamanhoEntregue: numeroOuNulo(entrega.tamanhoEntregue) ??
      numeroOuNulo(arquivo && arquivo.size),
    bytesParaSalvar: numeroOuNulo(entrega.bytesParaSalvar),
    bytesSalvos: numeroOuNulo(entrega.bytesSalvos),
    leituras: numeroOuNulo(entrega.leituras),
    remontagens: numeroOuNulo(entrega.remontagens),
    tamanhoFechado: entrega.tamanhoFechado ?? null,
  };
  return copia;
}

// Registro de uma pauta no histórico, a partir do manifesto conferido e
// dos textos do pacote. A identificação é o hash do pacote: ler ou
// renderizar o mesmo pacote de novo atualiza o mesmo registro.
export function montarRegistroHistorico({ manifesto, textos, arquivoPacote = null,
  agora = new Date() } = {}) {
  const producao = (manifesto && manifesto.producao) || {};
  const quando = agora instanceof Date ? agora.toISOString() : String(agora);
  return {
    id: (manifesto && manifesto.hash_pacote) || producao.hash_montagem ||
      (manifesto && manifesto.pacote_id) || quando,
    titulo: textoOuVazio(producao.manchete),
    materia: textoOuVazio(textos && textos.materia),
    legenda: textoOuVazio(textos && textos.legenda),
    cartazes: declararCartazesHistorico(manifesto),
    pauta: {
      portal: textoOuVazio(producao.portal),
      slug: textoOuVazio(producao.slug),
      nivel: producao.nivel ?? null,
      formatoVisual: textoOuVazio(producao.formato_visual),
      encerramento: textoOuVazio(producao.encerramento),
      pacoteId: textoOuVazio(manifesto && manifesto.pacote_id),
      hashPacote: textoOuVazio(manifesto && manifesto.hash_pacote),
      hashMontagem: textoOuVazio(producao.hash_montagem),
      pacoteGeradoEm: textoOuVazio(manifesto && manifesto.gerado_em),
      arquivoPacote: arquivoPacote || null,
      duracaoSegundos: numeroOuNulo(manifesto && manifesto.duracao_segundos),
      duracaoQuadros: numeroOuNulo(manifesto && manifesto.duracao_quadros),
    },
    lidoEm: quando,
    leituras: 1,
    renderizacoes: 0,
    ultimaRenderizacao: null,
    ultimaTentativa: null,
    tentativaAnteriorSuperada: null,
    criadoEm: quando,
    atualizadoEm: quando,
    exportadoEm: null,
  };
}

// Nova leitura do mesmo pacote: textos e dados da pauta vigentes,
// contagem de leituras e datas preservadas do registro existente.
export function aplicarLeituraHistorico(existente, novo) {
  if (!existente) return novo;
  return {
    ...existente,
    titulo: novo.titulo || existente.titulo,
    materia: novo.materia || existente.materia,
    legenda: novo.legenda || existente.legenda,
    cartazes: novo.cartazes ?? existente.cartazes ?? null,
    pauta: { ...existente.pauta, ...novo.pauta },
    lidoEm: novo.lidoEm,
    leituras: (existente.leituras || 0) + 1,
    atualizadoEm: novo.atualizadoEm,
  };
}

// Renderização concluída (com ou sem defeito nomeado na conferência):
// data, horário, tempo, velocidade e especificações medidas do arquivo.
export function aplicarRenderizacaoHistorico(registro, relatorio, arquivo = null,
  agora = new Date()) {
  if (!registro) return registro;
  const quando = agora instanceof Date ? agora.toISOString() : String(agora);
  const esp = (relatorio && relatorio.especificacoes) || {};
  const video = esp.video || {};
  const audio = esp.audio || {};
  const renderizacao = (relatorio && relatorio.renderizacao) || {};
  const defeitos = deduplicarDefeitos((relatorio && relatorio.defeitos) || []);
  const relatorioCompleto = relatorioCompletoHistorico(relatorio, arquivo);
  const entrega = (relatorioCompleto && relatorioCompleto.entregaArquivo) || {};
  const tentativaAnterior = registro.ultimaTentativa &&
      String(registro.ultimaTentativa.em || '') < quando
    ? { ...registro.ultimaTentativa, superadaEm: quando }
    : (registro.tentativaAnteriorSuperada || null);
  const qualidade = (relatorio && relatorio.preset) ||
    esp.preset || (renderizacao.preset
      ? { id: renderizacao.preset, nome: renderizacao.presetNome }
      : null);
  return {
    ...registro,
    ultimaTentativa: tentativaAnterior &&
        registro.ultimaTentativa &&
        String(registro.ultimaTentativa.em || '') < quando
      ? null : (registro.ultimaTentativa || null),
    tentativaAnteriorSuperada: tentativaAnterior,
    renderizacoes: (registro.renderizacoes || 0) + 1,
    ultimaRenderizacao: {
      estado: defeitos.length ? 'concluida-com-defeito' : 'concluida',
      qualidade: qualidade
        ? { id: textoOuVazio(qualidade.id) || null,
            nome: textoOuVazio(qualidade.nome) || null }
        : null,
      em: quando,
      versaoAplicativo: textoOuVazio(relatorio && relatorio.versao) || VERSAO_APLICATIVO,
      tempoMs: numeroOuNulo(renderizacao.tempoMs),
      quadrosPorSegundo: numeroOuNulo(renderizacao.quadrosPorSegundo),
      arquivoVideo: (arquivo && arquivo.name) ||
        (relatorio && relatorio.arquivo && relatorio.arquivo.nome) || null,
      bytesVideo: numeroOuNulo(arquivo && arquivo.size) ??
        numeroOuNulo(relatorio && relatorio.arquivo && relatorio.arquivo.bytes),
      duracaoSegundos: numeroOuNulo(esp.duracaoSegundos),
      video: {
        largura: numeroOuNulo(video.largura), altura: numeroOuNulo(video.altura),
        quadros: numeroOuNulo(video.quadros), taxaMbps: numeroOuNulo(video.taxaMbps),
      },
      audio: {
        canais: numeroOuNulo(audio.canais), amostragemHz: numeroOuNulo(audio.amostragemHz),
        taxaKbps: numeroOuNulo(audio.taxaKbps),
      },
      conferenciaAprovada: !!(relatorio && relatorio.conferenciaAprovada),
      defeitos: defeitos.map((d) => ({ item: textoOuVazio(d.item),
        medido: d.medido ?? null, vigente: d.vigente ?? null,
        rota: textoOuVazio(d.rota) || null })),
      tamanhos: {
        montado: numeroOuNulo(entrega.bytesMontados),
        entregue: numeroOuNulo(entrega.tamanhoEntregue),
        paraSalvar: numeroOuNulo(entrega.bytesParaSalvar),
        salvo: numeroOuNulo(entrega.bytesSalvos),
      },
      relatorioCompleto,
    },
    atualizadoEm: quando,
  };
}

// Tentativa interrompida (cancelamento ou falha) também fica registrada,
// sem apagar a última renderização concluída.
export function aplicarTentativaHistorico(registro, estado, agora = new Date(),
    preset = null) {
  if (!registro) return registro;
  const quando = agora instanceof Date ? agora.toISOString() : String(agora);
  const qualidade = preset ? presetSaida(preset) : null;
  return { ...registro,
    ultimaTentativa: { estado, em: quando,
      qualidade: qualidade
        ? { id: qualidade.id, nome: qualidade.nome } : null },
    atualizadoEm: quando };
}

// Salvamento entregue pela folha do aparelho: o tamanho salvo entra
// no registro e no relatório completo guardado, com o desfecho
// nomeado como aconteceu, sem presumir além da folha.
export function aplicarSalvamentoHistorico(registro,
    { bytesSalvos = null, bytesParaSalvar = null, desfecho = null,
      agora = new Date() } = {}) {
  if (!registro || !registro.ultimaRenderizacao) return registro;
  const quando = agora instanceof Date ? agora.toISOString() : String(agora);
  const ultima = registro.ultimaRenderizacao;
  const relatorioCompleto = ultima.relatorioCompleto
    ? enxugarRelatorio(JSON.parse(
        JSON.stringify(ultima.relatorioCompleto))) : null;
  if (relatorioCompleto) {
    relatorioCompleto.entregaArquivo = {
      ...(relatorioCompleto.entregaArquivo || {}),
      bytesParaSalvar: numeroOuNulo(bytesParaSalvar) ??
        numeroOuNulo(relatorioCompleto.entregaArquivo &&
          relatorioCompleto.entregaArquivo.bytesParaSalvar),
      bytesSalvos: numeroOuNulo(bytesSalvos),
      desfechoSalvamento: desfecho || null,
      salvoEm: quando,
    };
  }
  return { ...registro,
    ultimaRenderizacao: { ...ultima,
      tamanhos: { ...(ultima.tamanhos || {}),
        paraSalvar: numeroOuNulo(bytesParaSalvar) ??
          numeroOuNulo(ultima.tamanhos && ultima.tamanhos.paraSalvar),
        salvo: numeroOuNulo(bytesSalvos) },
      desfechoSalvamento: desfecho || null,
      salvoEm: quando,
      relatorioCompleto },
    atualizadoEm: quando };
}

function normalizarBusca(texto) {
  return String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}
export function ordenarHistorico(registros) {
  return [...registros].sort((a, b) =>
    String(b.atualizadoEm || '').localeCompare(String(a.atualizadoEm || '')));
}
export function filtrarHistorico(registros, termo = '') {
  const busca = normalizarBusca(termo).trim();
  const ordenados = ordenarHistorico((registros || [])
    .map(normalizarRegistroHistorico));
  if (!busca) return ordenados;
  return ordenados.filter((r) => normalizarBusca([
    r.titulo, r.materia, r.legenda,
    r.pauta && r.pauta.portal, r.pauta && r.pauta.slug,
    r.lidoEm, r.ultimaRenderizacao && r.ultimaRenderizacao.em,
    r.ultimaRenderizacao && r.ultimaRenderizacao.qualidade &&
      r.ultimaRenderizacao.qualidade.nome,
  ].join(' ')).includes(busca));
}

// Mescla registros importados nos existentes: mesmo pacote não duplica;
// vence o registro atualizado mais recentemente, com contagens maiores e
// a renderização mais recente preservadas.
export function mesclarHistorico(existentes, importados) {
  const porId = new Map();
  for (const registro of [...(existentes || []), ...(importados || [])]) {
    if (!registro || !registro.id) continue;
    const atual = porId.get(registro.id);
    if (!atual) { porId.set(registro.id, registro); continue; }
    const maisNovo = String(registro.atualizadoEm || '') >=
      String(atual.atualizadoEm || '') ? registro : atual;
    const maisVelho = maisNovo === registro ? atual : registro;
    porId.set(registro.id, {
      ...maisVelho, ...maisNovo,
      cartazes: maisNovo.cartazes ?? maisVelho.cartazes ?? null,
      criadoEm: [atual.criadoEm, registro.criadoEm].filter(Boolean).sort()[0] ||
        maisNovo.criadoEm,
      leituras: Math.max(atual.leituras || 0, registro.leituras || 0),
      renderizacoes: Math.max(atual.renderizacoes || 0, registro.renderizacoes || 0),
      ultimaRenderizacao: maisNovo.ultimaRenderizacao || maisVelho.ultimaRenderizacao,
      ultimaTentativa: maisNovo.ultimaTentativa ?? maisVelho.ultimaTentativa ?? null,
      tentativaAnteriorSuperada: maisNovo.tentativaAnteriorSuperada ??
        maisVelho.tentativaAnteriorSuperada ?? null,
      exportadoEm: maisNovo.exportadoEm || maisVelho.exportadoEm || null,
    });
  }
  return ordenarHistorico([...porId.values()]
    .map(normalizarRegistroHistorico));
}

// CRC-32 do ZIP, tabela gerada uma vez.
const TABELA_CRC32 = (() => {
  const tabela = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tabela[n] = c >>> 0;
  }
  return tabela;
})();
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const b of bytes) crc = TABELA_CRC32[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// ZIP leve pelo método armazenado (sem compressão): textos são pequenos
// e o arquivo abre em qualquer lugar, inclusive de volta na importação.
export function criarZip(arquivos, agora = new Date()) {
  const codificador = new TextEncoder();
  const data = agora instanceof Date ? agora : new Date(agora);
  const horaDos = ((data.getHours() & 31) << 11) |
    ((data.getMinutes() & 63) << 5) | ((Math.floor(data.getSeconds() / 2)) & 31);
  const dataDos = (((Math.max(1980, data.getFullYear()) - 1980) & 127) << 9) |
    (((data.getMonth() + 1) & 15) << 5) | (data.getDate() & 31);
  const partes = [];
  const centrais = [];
  let deslocamento = 0;
  for (const arquivo of arquivos) {
    const nome = codificador.encode(arquivo.caminho);
    const dados = typeof arquivo.conteudo === 'string'
      ? codificador.encode(arquivo.conteudo) : arquivo.conteudo;
    const crc = crc32(dados);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // nomes em UTF-8
    local.setUint16(8, 0, true); // armazenado
    local.setUint16(10, horaDos, true);
    local.setUint16(12, dataDos, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, dados.length, true);
    local.setUint32(22, dados.length, true);
    local.setUint16(26, nome.length, true);
    partes.push(new Uint8Array(local.buffer), nome, dados);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    central.setUint16(6, 20, true);
    central.setUint16(8, 0x0800, true);
    central.setUint16(10, 0, true);
    central.setUint16(12, horaDos, true);
    central.setUint16(14, dataDos, true);
    central.setUint32(16, crc, true);
    central.setUint32(20, dados.length, true);
    central.setUint32(24, dados.length, true);
    central.setUint16(28, nome.length, true);
    central.setUint32(42, deslocamento, true);
    centrais.push(new Uint8Array(central.buffer), nome);
    deslocamento += 30 + nome.length + dados.length;
  }
  const inicioCentral = deslocamento;
  const tamanhoCentral = centrais.reduce((s, p) => s + p.length, 0);
  const fim = new DataView(new ArrayBuffer(22));
  fim.setUint32(0, 0x06054b50, true);
  fim.setUint16(8, arquivos.length, true);
  fim.setUint16(10, arquivos.length, true);
  fim.setUint32(12, tamanhoCentral, true);
  fim.setUint32(16, inicioCentral, true);
  const todas = [...partes, ...centrais, new Uint8Array(fim.buffer)];
  const junto = new Uint8Array(todas.reduce((s, p) => s + p.length, 0));
  let pos = 0;
  for (const parte of todas) { junto.set(parte, pos); pos += parte.length; }
  return junto;
}

function pastaRegistroHistorico(registro) {
  const base = (registro.pauta && registro.pauta.slug) || 'pauta';
  const limpo = base.replace(/[^a-zA-Z0-9-_]+/g, '-').replace(/^-+|-+$/g, '') || 'pauta';
  return `${limpo}-${String(registro.id).slice(0, 8)}`;
}

// ZIP de exportação: índice completo para restauração e, por pauta,
// título, matéria, legenda e registro em arquivos de texto legíveis
// direto nos Arquivos, sem precisar abrir o aplicativo.
export function historicoParaZip(registros, agora = new Date()) {
  const quando = agora instanceof Date ? agora.toISOString() : String(agora);
  const ordenados = ordenarHistorico(registros || []);
  const arquivos = [{
    caminho: 'historico.json',
    conteudo: JSON.stringify({ formato: FORMATO_HISTORICO,
      versao: VERSAO_HISTORICO, exportadoEm: quando,
      aplicativo: 'Renderizador Editorial', versaoAplicativo: VERSAO_APLICATIVO,
      registros: ordenados }, null, 2),
  }];
  for (const registro of ordenados) {
    const pasta = pastaRegistroHistorico(registro);
    arquivos.push(
      { caminho: `${pasta}/titulo.txt`, conteudo: registro.titulo || '' },
      { caminho: `${pasta}/materia.txt`, conteudo: registro.materia || '' },
      { caminho: `${pasta}/legenda.txt`, conteudo: registro.legenda || '' },
      { caminho: `${pasta}/registro.json`,
        conteudo: JSON.stringify(registro, null, 2) },
    );
    // Prova anexada: o relatório completo da última renderização,
    // com o inventário declarado × lido item a item, as amostras de
    // áudio medidas e os tamanhos montado, entregue e salvo.
    const relatorioCompleto = registro.ultimaRenderizacao &&
      registro.ultimaRenderizacao.relatorioCompleto;
    if (relatorioCompleto) {
      arquivos.push({ caminho: `${pasta}/relatorio-renderizacao.json`,
        conteudo: JSON.stringify(relatorioCompleto, null, 2) });
    }
  }
  return criarZip(arquivos, agora instanceof Date ? agora : new Date(quando));
}

// Importação de restauração: lê o historico.json do ZIP exportado e
// devolve os registros conferidos, prontos para mesclar sem duplicar.
export async function lerHistoricoZip(arquivo) {
  const entradas = (await listarZip(arquivo)).filter((e) => !e.diretorio);
  const indice = entradas.find((e) => e.caminho === 'historico.json');
  if (!indice) {
    throw new ErroPacote([defeito('arquivo de histórico', 'historico.json ausente',
      'ZIP exportado pelo histórico do Renderizador',
      'escolher o ZIP gerado em Exportar histórico')]);
  }
  const bytes = await lerEntradaBytes(arquivo, indice, 64 * 1024 * 1024);
  let dados;
  try {
    dados = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch (erro) {
    throw new ErroPacote([defeito('leitura do histórico', String(erro.message || erro),
      'JSON legível em UTF-8', 'exportar o histórico de novo')]);
  }
  if (!dados || dados.formato !== FORMATO_HISTORICO ||
      !Array.isArray(dados.registros)) {
    throw new ErroPacote([defeito('formato do histórico',
      dados && dados.formato, FORMATO_HISTORICO,
      'escolher o ZIP gerado em Exportar histórico')]);
  }
  return dados.registros.filter((r) => r && r.id &&
    typeof r.titulo === 'string' && typeof r.materia === 'string' &&
    typeof r.legenda === 'string').map(normalizarRegistroHistorico);
}
