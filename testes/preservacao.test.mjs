import assert from 'node:assert/strict';
import test from 'node:test';
import { DiretorioMemoria } from '../nucleo.js';
import {
  CHAVE_ANCORA_METADADOS, ErroPreservacao, adquirirPosse,
  adicionarAoCatalogo, canonicalizar, classificarRecuperacao,
  contaEspacoPorEscopo, criarAncora, criarCatalogo,
  criarManifestoFinalizacao, criarMaquinaPassagem,
  criarMaquinaSalvamento, criarRegistroDiario, descartarDoCatalogo,
  escolherDoCatalogo, impressaoCatalogo, impressaoRegistro,
  listarCatalogo, listarProdutosPreservados, novaGeracaoPosse,
  preservarProduto, recuperarProdutos, transitarPassagem,
  transitarSalvamento, validarAncoraECadeia, validarCatalogo,
  validarDiario, validarManifestoFinalizacao, validarPosse,
} from '../preservacao.js';

const AGORA = '2026-12-30T01:00:00.000Z';
const DEPOIS = '2026-12-30T02:00:00.000Z';
const bytes = (texto) => new TextEncoder().encode(texto);

function metadadosMemoria() {
  const mapa = new Map();
  return { mapa,
    get: (chave) => (mapa.has(chave) ? mapa.get(chave) : null),
    set: (chave, valor) => { mapa.set(chave, valor); } };
}

async function lerTexto(raiz, partes) {
  let pasta = raiz;
  for (const parte of partes.slice(0, -1)) {
    pasta = await pasta.getDirectoryHandle(parte);
  }
  const handle = await pasta.getFileHandle(partes[partes.length - 1]);
  return (await handle.getFile()).text();
}

async function gravarTexto(raiz, partes, texto) {
  let pasta = raiz;
  for (const parte of partes.slice(0, -1)) {
    pasta = await pasta.getDirectoryHandle(parte, { create: true });
  }
  const handle = await pasta.getFileHandle(partes[partes.length - 1],
    { create: true });
  const escrita = await handle.createWritable();
  await escrita.write(texto);
  await escrita.close();
}

async function preservarExemplo(raiz, metadados, extras = {}) {
  return preservarProduto({ raiz, metadados, agora: AGORA,
    arquivo: bytes('conteudo-do-video-exemplo'),
    relatorio: { conferenciaAprovada: true, defeitos: [] },
    identidades: { slug: 'pauta-exemplo', pacote_id: 'pacote-1',
      manchete: 'Manchete exemplo', portal: 'municipios-bahia' },
    ...extras });
}

test('canonicalizar ordena chaves, normaliza NFC e reprova fora do JSON', () => {
  assert.equal(canonicalizar({ b: 1, a: [true, null, -0] }),
    '{"a":[true,null,0],"b":1}');
  assert.equal(canonicalizar({ 'e\u0301': 'a\u0301' }),
    canonicalizar({ 'é': 'á' }));
  assert.throws(() => canonicalizar({ a: undefined }),
    (erro) => erro.codigo === 'valor-nao-canonico');
  assert.throws(() => canonicalizar({ a: Number.NaN }),
    (erro) => erro.codigo === 'valor-nao-canonico');
  const ciclo = {}; ciclo.eu = ciclo;
  assert.throws(() => canonicalizar(ciclo),
    (erro) => erro.codigo === 'valor-nao-canonico');
  assert.throws(() => canonicalizar({ a: () => {} }),
    (erro) => erro.codigo === 'valor-nao-canonico');
});

test('impressão do registro ignora o próprio campo e muda com o dado', () => {
  const registro = { sequencia: 1, dados: { b: 2, a: 1 } };
  const impressao = impressaoRegistro(registro);
  assert.match(impressao, /^[0-9a-f]{64}$/);
  assert.equal(impressaoRegistro({ ...registro, impressao }), impressao);
  assert.equal(impressaoRegistro({ dados: { a: 1, b: 2 }, sequencia: 1 }),
    impressao);
  assert.notEqual(impressaoRegistro({ ...registro, sequencia: 2 }),
    impressao);
});

test('diário encadeia registros e a validação denuncia adulteração', () => {
  const primeiro = criarRegistroDiario({ tipo: 'produto-preservado',
    produtoId: 'pauta-1', agora: AGORA, dados: { bytes: 10 } });
  const segundo = criarRegistroDiario({ diario: [primeiro],
    tipo: 'manifesto-atualizado', produtoId: 'pauta-1', agora: DEPOIS,
    dados: { bytes: 10 } });
  assert.equal(primeiro.sequencia, 1);
  assert.equal(primeiro.anterior, null);
  assert.equal(segundo.sequencia, 2);
  assert.equal(segundo.anterior, primeiro.impressao);
  const validacao = validarDiario([primeiro, segundo]);
  assert.equal(validacao.valido, true);
  assert.equal(validacao.cabeca, segundo.impressao);
  const adulterado = [{ ...primeiro, dados: { bytes: 99 } }, segundo];
  assert.equal(validarDiario(adulterado).valido, false);
  assert.equal(validarDiario([segundo]).valido, false);
  assert.equal(validarDiario('nada').valido, false);
});

test('manifesto de finalização sela identidades, arquivo e relatório', () => {
  const manifesto = criarManifestoFinalizacao({ produtoId: 'pauta-1',
    identidades: { slug: 'pauta', pacote_id: 'pacote-1' },
    arquivo: { bytes: 123, sha256: 'a'.repeat(64) },
    relatorio: { conferenciaAprovada: true }, agora: AGORA });
  assert.equal(manifesto.identidades.pacoteId, 'pacote-1');
  assert.equal(manifesto.arquivo.nome, 'video.mp4');
  assert.equal(validarManifestoFinalizacao(manifesto).valido, true);
  assert.equal(validarManifestoFinalizacao(manifesto,
    { bytes: 123, sha256: 'a'.repeat(64) }).valido, true);
  assert.equal(validarManifestoFinalizacao(manifesto,
    { bytes: 124 }).valido, false);
  const adulterado = { ...manifesto, relatorio: { conferenciaAprovada: false } };
  assert.equal(validarManifestoFinalizacao(adulterado).valido, false);
  assert.throws(() => criarManifestoFinalizacao({ produtoId: 'pauta-1',
    arquivo: { bytes: -1, sha256: 'xyz' } }),
    (erro) => erro.codigo === 'manifesto-finalizacao-invalido');
});

test('âncora confere a cadeia: íntegra, avançada, truncada, divergente', () => {
  const primeiro = criarRegistroDiario({ tipo: 'produto-preservado',
    produtoId: 'pauta-1', agora: AGORA, dados: {} });
  const segundo = criarRegistroDiario({ diario: [primeiro],
    tipo: 'produto-preservado', produtoId: 'pauta-2', agora: DEPOIS,
    dados: {} });
  const ancora = criarAncora({ diario: [primeiro], agora: AGORA });
  assert.equal(ancora.sequencia, 1);
  assert.equal(ancora.cabeca, primeiro.impressao);
  assert.equal(validarAncoraECadeia(ancora, [primeiro]).estado, 'integra');
  const avancou = validarAncoraECadeia(ancora, [primeiro, segundo]);
  assert.equal(avancou.estado, 'cadeia-avancou');
  assert.equal(avancou.valido, true);
  assert.equal(avancou.requerAtualizarAncora, true);
  const ancoraDois = criarAncora({ diario: [primeiro, segundo],
    agora: DEPOIS });
  assert.equal(validarAncoraECadeia(ancoraDois, [primeiro]).estado,
    'cadeia-truncada');
  const outro = criarRegistroDiario({ tipo: 'produto-preservado',
    produtoId: 'pauta-9', agora: AGORA, dados: {} });
  assert.equal(validarAncoraECadeia(ancora, [outro]).estado,
    'ancora-divergente');
  assert.equal(validarAncoraECadeia(null, [primeiro]).estado, 'sem-ancora');
  assert.equal(validarAncoraECadeia(ancora,
    [{ ...primeiro, tipo: 'outro' }]).estado, 'cadeia-invalida');
});

test('classificação de recuperação separa íntegro, completável e quarentena', () => {
  const integro = { temVideo: true, temManifesto: true,
    manifestoValido: true, videoConfere: true, temMarcador: true,
    marcadorConfere: true, noCatalogo: true, noDiario: true };
  assert.equal(classificarRecuperacao(integro).classe, 'preservado-integro');
  const semMarcador = classificarRecuperacao({ ...integro,
    temMarcador: false });
  assert.equal(semMarcador.classe, 'completavel');
  assert.equal(semMarcador.acao, 'completar-finalizacao');
  const divergente = classificarRecuperacao({ ...integro,
    videoConfere: false });
  assert.equal(divergente.classe, 'divergente-quarentena');
  assert.equal(divergente.quarentena, true);
  assert.equal(classificarRecuperacao({ temTemporario: true }).classe,
    'temporario-sem-finalizacao');
  assert.equal(classificarRecuperacao({ temTemporario: true,
    temManifesto: true, manifestoValido: true,
    temporarioConfere: true }).acao, 'promover-temporario-e-completar');
  assert.equal(classificarRecuperacao({ temVideo: true }).classe,
    'video-sem-manifesto');
  assert.equal(classificarRecuperacao({ legadoSaida: true }).classe,
    'legado-saida');
  assert.equal(classificarRecuperacao({}).classe, 'ausente');
  assert.equal(classificarRecuperacao({ ...integro,
    ancoraEstado: 'ancora-divergente' }).classe, 'cadeia-divergente');
});

test('conta de espaço separa escopos, quarentena, pico e margem', () => {
  const conta = contaEspacoPorEscopo([
    { caminho: 'produtos/pauta-1/video.mp4', bytes: 1000 },
    { caminho: 'produtos/pauta-2/video.mp4', bytes: 500,
      estado: 'quarentena' },
    { caminho: 'produtos/pauta-3/video.mp4.tmp', bytes: 200 },
    { caminho: 'produtos/diario.json', bytes: 50 },
    { caminho: 'produtos/pauta-1/manifesto.json', bytes: 30 },
    { caminho: 'saida/video.mp4', bytes: 700 },
  ], { bytesNovoProduto: 1000, limiteBytes: 5000 });
  assert.equal(conta.totalBytes, 2480);
  assert.equal(conta.porEscopo.produtos.bytes, 1500);
  assert.equal(conta.porEscopo.temporarios.bytes, 200);
  assert.equal(conta.porEscopo.metadados.bytes, 80);
  assert.equal(conta.porEscopo['legado-saida'].bytes, 700);
  assert.equal(conta.quarentenaBytes, 500);
  assert.equal(conta.picoPreservacaoBytes, 2000);
  assert.equal(conta.cabe, true);
  assert.equal(conta.margemBytes, 520);
  const apertada = contaEspacoPorEscopo([{ caminho: 'produtos/a/video.mp4',
    bytes: 900 }], { bytesNovoProduto: 100, rotaCopia: false,
    limiteBytes: 950 });
  assert.equal(apertada.picoPreservacaoBytes, 100);
  assert.equal(apertada.cabe, false);
  assert.equal(apertada.faltamBytes, 50);
});

test('máquinas de salvamento e passagens só aceitam transição declarada', () => {
  assert.equal(transitarSalvamento('ocioso', 'iniciar'), 'preparando');
  assert.throws(() => transitarSalvamento('ocioso', 'promovido'),
    (erro) => erro.codigo === 'transicao-invalida');
  const maquina = criarMaquinaSalvamento('ocioso', { agora: AGORA });
  for (const evento of ['iniciar', 'gravar-temporario',
      'temporario-gravado', 'temporario-conferido', 'promovido',
      'manifesto-gravado', 'diario-registrado', 'catalogo-atualizado',
      'marcador-gravado', 'ancora-gravada']) {
    maquina.transitar(evento);
  }
  assert.equal(maquina.estado, 'preservado');
  assert.equal(maquina.historico.length, 10);
  assert.equal(maquina.pode('descartar'), true);
  const passagem = criarMaquinaPassagem(1, { agora: AGORA });
  passagem.transitar('iniciar');
  passagem.transitar('interromper');
  passagem.transitar('repetir');
  assert.equal(passagem.estado, 'pendente');
  assert.equal(passagem.tentativas, 2);
  passagem.transitar('iniciar');
  passagem.transitar('concluir');
  assert.throws(() => transitarPassagem('concluida', 'iniciar'),
    (erro) => erro.codigo === 'transicao-invalida');
});

test('catálogo puro adiciona, lista, escolhe e descarta só expresso', () => {
  const entrada = { produtoId: 'pauta-1', bytes: 100,
    sha256: 'a'.repeat(64), manifestoImpressao: 'b'.repeat(64),
    identidades: { slug: 'pauta-1' }, preservadoEm: AGORA };
  let catalogo = criarCatalogo();
  catalogo = adicionarAoCatalogo(catalogo, entrada, { em: AGORA });
  const repetido = adicionarAoCatalogo(catalogo, entrada, { em: DEPOIS });
  assert.equal(canonicalizar(repetido), canonicalizar(catalogo));
  assert.equal(validarCatalogo(catalogo).valido, true);
  assert.match(impressaoCatalogo(catalogo), /^[0-9a-f]{64}$/);
  assert.equal(listarCatalogo(catalogo).length, 1);
  assert.equal(escolherDoCatalogo(catalogo, 'pauta-1').bytes, 100);
  assert.equal(escolherDoCatalogo(catalogo, 'pauta-9'), null);
  assert.throws(() => adicionarAoCatalogo(catalogo,
    { ...entrada, manifestoImpressao: 'c'.repeat(64) }),
    (erro) => erro.codigo === 'catalogo-conflito');
  assert.throws(() => descartarDoCatalogo(catalogo, 'pauta-1'),
    (erro) => erro.codigo === 'descarte-sem-gesto-expresso');
  const descartado = descartarDoCatalogo(catalogo, 'pauta-1',
    { expresso: true, agora: DEPOIS });
  assert.equal(listarCatalogo(descartado).length, 0);
  assert.equal(listarCatalogo(descartado,
    { incluirDescartados: true })[0].estado, 'descartado');
  assert.throws(() => escolherDoCatalogo(descartado, 'pauta-1',
    { exigirPreservado: true }),
    (erro) => erro.codigo === 'produto-nao-preservado');
  // O catálogo original segue intacto: as funções são puras.
  assert.equal(listarCatalogo(catalogo).length, 1);
});

test('posse por lease: ocupação, renovação, fencing e liberação', async () => {
  const mapa = new Map();
  const armazenamento = {
    getItem: (chave) => (mapa.has(chave) ? mapa.get(chave) : null),
    setItem: (chave, valor) => { mapa.set(chave, valor); },
    removeItem: (chave) => { mapa.delete(chave); },
  };
  const anuncios = [];
  const canal = { postMessage: (mensagem) => anuncios.push(mensagem),
    addEventListener: () => {} };
  const posse = await adquirirPosse({ armazenamento, canal, locks: null,
    esperaConfirmacaoMs: 0, ttlMs: 60000 });
  assert.equal(posse.mecanismo, 'lease');
  assert.equal(validarPosse(posse).valida, true);
  assert.equal(validarPosse(posse,
    { geracaoEsperada: novaGeracaoPosse() }).valida, false);
  await assert.rejects(adquirirPosse({ armazenamento, locks: null,
    esperaConfirmacaoMs: 0 }),
    (erro) => erro.codigo === 'posse-ocupada');
  assert.equal(await posse.renovar(), true);
  assert.equal((await posse.validar()).valida, true);
  assert.ok(anuncios.some((m) => m.tipo === 'posse-adquirida'));
  assert.equal(await posse.liberar(), true);
  assert.equal(validarPosse(posse).valida, false);
  const outra = await adquirirPosse({ armazenamento, locks: null,
    esperaConfirmacaoMs: 0 });
  assert.notEqual(outra.geracao, posse.geracao);
  await outra.liberar();
});

test('posse por navigator.locks injetável segura e libera', async () => {
  let segurada = false;
  const locks = {
    async request(nome, opcoes, retorno) {
      if (segurada && opcoes.ifAvailable) return retorno(null);
      segurada = true;
      try { return await retorno({ name: nome, mode: opcoes.mode }); }
      finally { segurada = false; }
    },
  };
  const posse = await adquirirPosse({ locks });
  assert.equal(posse.mecanismo, 'web-locks');
  assert.equal(posse.expiraEm, null);
  await assert.rejects(adquirirPosse({ locks }),
    (erro) => erro.codigo === 'posse-ocupada');
  assert.equal(await posse.liberar(), true);
  const outra = await adquirirPosse({ locks });
  await outra.liberar();
});

test('preservar grava produto, manifesto relido, diário, catálogo, marcador e âncora', async () => {
  const raiz = new DiretorioMemoria('');
  const metadados = metadadosMemoria();
  const resultado = await preservarExemplo(raiz, metadados);
  assert.equal(resultado.estado, 'preservado');
  assert.equal(resultado.jaPreservado, false);
  assert.equal(resultado.caminho,
    `produtos/${resultado.produtoId}/video.mp4`);
  assert.equal(await lerTexto(raiz,
    ['produtos', resultado.produtoId, 'video.mp4']),
    'conteudo-do-video-exemplo');
  const manifesto = JSON.parse(await lerTexto(raiz,
    ['produtos', resultado.produtoId, 'manifesto.json']));
  assert.equal(validarManifestoFinalizacao(manifesto).valido, true);
  assert.equal(manifesto.relatorio.conferenciaAprovada, true);
  const diario = JSON.parse(await lerTexto(raiz,
    ['produtos', 'diario.json']));
  assert.equal(validarDiario(diario).valido, true);
  assert.equal(diario.registros.length, 1);
  const catalogo = JSON.parse(await lerTexto(raiz,
    ['produtos', 'catalogo.json']));
  assert.equal(validarCatalogo(catalogo).valido, true);
  assert.equal(escolherDoCatalogo(catalogo,
    resultado.produtoId).estado, 'preservado');
  const marcador = JSON.parse(await lerTexto(raiz,
    ['produtos', resultado.produtoId, 'marcador.json']));
  assert.equal(marcador.manifestoImpressao, manifesto.impressao);
  const ancora = JSON.parse(metadados.mapa.get(CHAVE_ANCORA_METADADOS));
  assert.equal(ancora.cabeca, diario.registros[0].impressao);
  assert.equal(validarAncoraECadeia(ancora, diario,
    { catalogo }).estado, 'integra');
  assert.equal(resultado.maquina.estado, 'preservado');
  assert.equal(resultado.passagem.estado, 'concluida');
  // Temporário promovido não fica para trás.
  const pasta = await raiz.getDirectoryHandle('produtos')
    .then((p) => p.getDirectoryHandle(resultado.produtoId));
  await assert.rejects(pasta.getFileHandle('video.mp4.tmp'),
    (erro) => erro.name === 'NotFoundError');
});

test('preservar de novo é idempotente e relatório novo revisa o manifesto', async () => {
  const raiz = new DiretorioMemoria('');
  const metadados = metadadosMemoria();
  const primeiro = await preservarExemplo(raiz, metadados);
  const segundo = await preservarExemplo(raiz, metadados,
    { agora: DEPOIS });
  assert.equal(segundo.produtoId, primeiro.produtoId);
  assert.equal(segundo.jaPreservado, true);
  assert.equal(segundo.diario.total, 1);
  assert.equal(segundo.diario.acrescentado, false);
  const revisado = await preservarExemplo(raiz, metadados,
    { agora: DEPOIS, relatorio: { conferenciaAprovada: false } });
  assert.equal(revisado.estado, 'preservado');
  assert.equal(revisado.diario.total, 2);
  assert.equal(revisado.diario.acrescentado, true);
  const diario = JSON.parse(await lerTexto(raiz,
    ['produtos', 'diario.json']));
  assert.equal(diario.registros[1].tipo, 'manifesto-atualizado');
  assert.equal(validarDiario(diario).valido, true);
});

test('preservar sem metadados guarda a âncora em arquivo separado', async () => {
  const raiz = new DiretorioMemoria('');
  const resultado = await preservarProduto({ raiz, agora: AGORA,
    arquivo: new Blob([bytes('video-em-blob')], { type: 'video/mp4' }),
    relatorio: {}, identidades: { slug: 'pauta-blob' } });
  assert.equal(resultado.estado, 'preservado');
  assert.equal(resultado.origemAncora, 'arquivo');
  const ancora = JSON.parse(await lerTexto(raiz,
    ['ancora-preservacao.json']));
  assert.equal(ancora.cabeca, resultado.diario.cabeca);
  const lista = await listarProdutosPreservados(raiz);
  assert.equal(lista.total, 1);
  assert.equal(lista.ancora.estado, 'integra');
  assert.equal(lista.produtos[0].estado, 'preservado');
});

test('identificador ocupado por outro conteúdo vai para quarentena sem sobrescrever', async () => {
  const raiz = new DiretorioMemoria('');
  const metadados = metadadosMemoria();
  const primeiro = await preservarExemplo(raiz, metadados,
    { produtoId: 'pauta-fixa' });
  assert.equal(primeiro.estado, 'preservado');
  const divergente = await preservarProduto({ raiz, metadados,
    agora: DEPOIS, produtoId: 'pauta-fixa',
    arquivo: bytes('outro-conteudo-diferente'),
    relatorio: {}, identidades: { slug: 'pauta-exemplo',
      pacote_id: 'pacote-1', manchete: 'Manchete exemplo',
      portal: 'municipios-bahia' } });
  assert.equal(divergente.estado, 'quarentena');
  assert.ok(divergente.motivos.length > 0);
  assert.equal(await lerTexto(raiz,
    ['produtos', 'pauta-fixa', 'video.mp4']),
    'conteudo-do-video-exemplo');
});

test('posse perdida reprova a preservação nomeada', async () => {
  const raiz = new DiretorioMemoria('');
  const posse = await adquirirPosse({ nome: 'teste-posse-perdida',
    armazenamento: null, locks: null });
  await posse.liberar();
  await assert.rejects(preservarExemplo(raiz, metadadosMemoria(),
    { posse }), (erro) => erro.codigo === 'posse-perdida');
});

test('recuperação completa marcador e catálogo, idempotente, sem tocar o legado', async () => {
  const raiz = new DiretorioMemoria('');
  const metadados = metadadosMemoria();
  await gravarTexto(raiz, ['saida', 'video-legado.mp4'], 'legado');
  await gravarTexto(raiz, ['saida', 'retomada.json'], '{}');
  const preservado = await preservarExemplo(raiz, metadados);
  const pastaProdutos = await raiz.getDirectoryHandle('produtos');
  await pastaProdutos.removeEntry('catalogo.json');
  const pasta = await pastaProdutos.getDirectoryHandle(
    preservado.produtoId);
  await pasta.removeEntry('marcador.json');

  const recuperacao = await recuperarProdutos(raiz, metadados);
  assert.equal(recuperacao.produtos[0].estado, 'preservado');
  assert.ok(recuperacao.alteracoes.some((a) =>
    a.acao === 'marcador-completado'));
  assert.ok(recuperacao.alteracoes.some((a) =>
    a.acao === 'catalogo-reconstruido'));
  assert.equal(recuperacao.legadoSaida.presente, true);
  assert.equal(recuperacao.legadoSaida.apagado, false);
  assert.equal(await lerTexto(raiz, ['saida', 'video-legado.mp4']),
    'legado');
  assert.equal(await lerTexto(raiz, ['saida', 'retomada.json']), '{}');

  const repetida = await recuperarProdutos(raiz,
    { metadados, agora: DEPOIS });
  assert.equal(repetida.totalAlteracoes, 0);
  assert.equal(repetida.cadeia.estado, 'integra');
});

test('recuperação promove temporário conferido pelo manifesto', async () => {
  const raiz = new DiretorioMemoria('');
  const metadados = metadadosMemoria();
  const preservado = await preservarExemplo(raiz, metadados);
  const pasta = await raiz.getDirectoryHandle('produtos')
    .then((p) => p.getDirectoryHandle(preservado.produtoId));
  // Simula a interrupção entre gravar o temporário e promover.
  await gravarTexto(raiz, ['produtos', preservado.produtoId,
    'video.mp4.tmp'], 'conteudo-do-video-exemplo');
  await pasta.removeEntry('video.mp4');
  const recuperacao = await recuperarProdutos(raiz, metadados);
  assert.ok(recuperacao.alteracoes.some((a) =>
    a.acao === 'temporario-promovido'));
  assert.equal(recuperacao.produtos[0].estado, 'preservado');
  assert.equal(await lerTexto(raiz,
    ['produtos', preservado.produtoId, 'video.mp4']),
    'conteudo-do-video-exemplo');
});

test('recuperação quarentena divergente e temporário órfão sem apagar arquivo', async () => {
  const raiz = new DiretorioMemoria('');
  const metadados = metadadosMemoria();
  const preservado = await preservarExemplo(raiz, metadados);
  await gravarTexto(raiz, ['produtos', preservado.produtoId,
    'video.mp4'], 'conteudo-adulterado');
  await gravarTexto(raiz, ['produtos', 'orfa-1', 'video.mp4.tmp'],
    'temporario-sem-manifesto');
  const recuperacao = await recuperarProdutos(raiz, metadados);
  const porId = new Map(recuperacao.produtos.map((p) =>
    [p.produtoId, p]));
  assert.equal(porId.get(preservado.produtoId).estado, 'quarentena');
  assert.equal(porId.get('orfa-1').estado, 'quarentena');
  assert.equal(porId.get('orfa-1').classe, 'temporario-sem-finalizacao');
  assert.equal(await lerTexto(raiz,
    ['produtos', preservado.produtoId, 'video.mp4']),
    'conteudo-adulterado');
  assert.equal(await lerTexto(raiz,
    ['produtos', 'orfa-1', 'video.mp4.tmp']),
    'temporario-sem-manifesto');
  const repetida = await recuperarProdutos(raiz,
    { metadados, agora: DEPOIS });
  assert.equal(repetida.totalAlteracoes, 0);
});

test('diário adulterado coloca a cadeia em quarentena e mantém a âncora', async () => {
  const raiz = new DiretorioMemoria('');
  const metadados = metadadosMemoria();
  await preservarExemplo(raiz, metadados);
  const ancoraAntes = metadados.mapa.get(CHAVE_ANCORA_METADADOS);
  const diario = JSON.parse(await lerTexto(raiz,
    ['produtos', 'diario.json']));
  diario.registros[0].dados.bytes = 999999;
  await gravarTexto(raiz, ['produtos', 'diario.json'],
    JSON.stringify(diario));
  const recuperacao = await recuperarProdutos(raiz, metadados);
  assert.equal(recuperacao.diario.valido, false);
  assert.equal(recuperacao.cadeia.quarentena, true);
  assert.equal(metadados.mapa.get(CHAVE_ANCORA_METADADOS), ancoraAntes);
  const lista = await listarProdutosPreservados(raiz, { metadados });
  assert.equal(lista.diario.valido, false);
  assert.equal(lista.total, 1);
});

test('raiz sem enumeração lista pelo catálogo e pelo diário', async () => {
  const memoria = new DiretorioMemoria('');
  const fachada = (pasta) => ({
    kind: pasta.kind, name: pasta.name,
    getDirectoryHandle: async (nome, opcoes) =>
      fachada(await pasta.getDirectoryHandle(nome, opcoes)),
    getFileHandle: (nome, opcoes) => pasta.getFileHandle(nome, opcoes),
    removeEntry: (nome, opcoes) => pasta.removeEntry(nome, opcoes),
  });
  const raiz = fachada(memoria);
  const metadados = metadadosMemoria();
  const preservado = await preservarExemplo(raiz, metadados);
  assert.equal(preservado.estado, 'preservado');
  const lista = await listarProdutosPreservados(raiz, { metadados });
  assert.equal(lista.enumeravel, false);
  assert.equal(lista.total, 1);
  assert.equal(lista.produtos[0].produtoId, preservado.produtoId);
  const recuperacao = await recuperarProdutos(raiz, metadados);
  assert.equal(recuperacao.totalAlteracoes, 0);
});

test('descartado no catálogo não ressuscita na recuperação', async () => {
  const raiz = new DiretorioMemoria('');
  const metadados = metadadosMemoria();
  const preservado = await preservarExemplo(raiz, metadados);
  const catalogo = JSON.parse(await lerTexto(raiz,
    ['produtos', 'catalogo.json']));
  const descartado = descartarDoCatalogo(catalogo, preservado.produtoId,
    { expresso: true, agora: DEPOIS });
  await gravarTexto(raiz, ['produtos', 'catalogo.json'],
    JSON.stringify(descartado, null, 2));
  const recuperacao = await recuperarProdutos(raiz,
    { metadados, agora: DEPOIS });
  assert.equal(recuperacao.produtos[0].estado, 'descartado');
  const lista = await listarProdutosPreservados(raiz, { metadados });
  assert.equal(lista.total, 0);
  const comDescartados = await listarProdutosPreservados(raiz,
    { metadados, incluirDescartados: true });
  assert.equal(comDescartados.total, 1);
  assert.equal(comDescartados.produtos[0].estado, 'descartado');
  assert.ok(ErroPreservacao.prototype instanceof Error);
});

test('arquivo maior que o trecho atravessa gravação, cópia e conferência', async () => {
  const raiz = new DiretorioMemoria('');
  const metadados = metadadosMemoria();
  const grande = new Uint8Array(2 * 1024 * 1024 + 12345);
  for (let i = 0; i < grande.length; i++) grande[i] = i % 251;
  const resultado = await preservarProduto({ raiz, metadados,
    agora: AGORA, arquivo: new Blob([grande], { type: 'video/mp4' }),
    relatorio: {}, identidades: { slug: 'pauta-grande' } });
  assert.equal(resultado.estado, 'preservado');
  assert.equal(resultado.bytes, grande.length);
  assert.equal(resultado.rotaPromocao, 'mover');
  const lista = await listarProdutosPreservados(raiz,
    { metadados, verificarHash: true });
  assert.equal(lista.produtos[0].classe, 'preservado-integro');
  assert.equal(lista.produtos[0].sha256, resultado.sha256);
});

test('enumeração estilo OPFS e promoção por mover', async () => {
  const memoria = new DiretorioMemoria('');
  const fachada = (pasta) => ({
    kind: pasta.kind, name: pasta.name,
    getDirectoryHandle: async (nome, opcoes) =>
      fachada(await pasta.getDirectoryHandle(nome, opcoes)),
    getFileHandle: async (nome, opcoes) => {
      const handle = await pasta.getFileHandle(nome, opcoes);
      return { kind: 'file', name: nome,
        createWritable: () => handle.createWritable(),
        getFile: () => handle.getFile(),
        move: async (novoNome) => {
          const entrada = pasta.entradas.get(nome);
          pasta.entradas.delete(nome);
          entrada.name = novoNome;
          pasta.entradas.set(novoNome, entrada);
        } };
    },
    removeEntry: (nome, opcoes) => pasta.removeEntry(nome, opcoes),
    entries: async function* () {
      for (const [nome, entrada] of pasta.entradas) {
        yield [nome, entrada.kind === 'directory'
          ? fachada(entrada) : entrada];
      }
    },
  });
  const raiz = fachada(memoria);
  const metadados = metadadosMemoria();
  const resultado = await preservarExemplo(raiz, metadados);
  assert.equal(resultado.estado, 'preservado');
  assert.equal(resultado.rotaPromocao, 'mover');
  const lista = await listarProdutosPreservados(raiz, { metadados });
  assert.equal(lista.enumeravel, true);
  assert.equal(lista.total, 1);
  const recuperacao = await recuperarProdutos(raiz, metadados);
  assert.equal(recuperacao.totalAlteracoes, 0);
});

test('catálogo ilegível e diário ausente são reconstruídos na recuperação', async () => {
  const raiz = new DiretorioMemoria('');
  const metadados = metadadosMemoria();
  const preservado = await preservarExemplo(raiz, metadados);
  await gravarTexto(raiz, ['produtos', 'catalogo.json'], '{ilegível');
  const pastaProdutos = await raiz.getDirectoryHandle('produtos');
  await pastaProdutos.removeEntry('diario.json');
  metadados.mapa.delete(CHAVE_ANCORA_METADADOS);
  const recuperacao = await recuperarProdutos(raiz, metadados);
  assert.equal(recuperacao.produtos[0].estado, 'preservado');
  assert.ok(recuperacao.alteracoes.some((a) =>
    a.acao === 'diario-completado'));
  assert.ok(recuperacao.alteracoes.some((a) =>
    a.acao === 'catalogo-reconstruido'));
  assert.ok(recuperacao.alteracoes.some((a) =>
    a.acao === 'ancora-atualizada'));
  const diario = JSON.parse(await lerTexto(raiz,
    ['produtos', 'diario.json']));
  assert.equal(diario.registros[0].dados.recuperado, true);
  assert.equal(diario.registros[0].produtoId, preservado.produtoId);
  const repetida = await recuperarProdutos(raiz,
    { metadados, agora: DEPOIS });
  assert.equal(repetida.totalAlteracoes, 0);
});

test('âncora atrasada sobre prefixo intacto é atualizada na recuperação', async () => {
  const raiz = new DiretorioMemoria('');
  const metadados = metadadosMemoria();
  await preservarExemplo(raiz, metadados);
  const ancoraAntiga = metadados.mapa.get(CHAVE_ANCORA_METADADOS);
  await preservarProduto({ raiz, metadados, agora: DEPOIS,
    arquivo: bytes('segundo-video'), relatorio: {},
    identidades: { slug: 'segunda-pauta' } });
  metadados.mapa.set(CHAVE_ANCORA_METADADOS, ancoraAntiga);
  const recuperacao = await recuperarProdutos(raiz,
    { metadados, agora: DEPOIS });
  assert.equal(recuperacao.cadeia.quarentena, false);
  assert.equal(recuperacao.cadeia.estado, 'integra');
  assert.ok(recuperacao.alteracoes.some((a) =>
    a.acao === 'ancora-atualizada'));
  assert.equal(recuperacao.diario.total, 2);
});

test('fonte já no armazenamento move para o definitivo sem duplicar', async () => {
  const raiz = new DiretorioMemoria('');
  const metadados = metadadosMemoria();
  await gravarTexto(raiz, ['saida', 'video-pauta.mp4'],
    'conteudo-do-video-exemplo');
  const pastaSaida = await raiz.getDirectoryHandle('saida');
  const fonteHandle = await pastaSaida.getFileHandle('video-pauta.mp4');
  const arquivo = await fonteHandle.getFile();
  const produto = await preservarProduto({ raiz, metadados, agora: AGORA,
    arquivo, fonteHandle, moverFonte: true,
    relatorio: { conferenciaAprovada: true, defeitos: [] },
    identidades: { slug: 'pauta-exemplo', pacote_id: 'pacote-1',
      manchete: 'Manchete exemplo', portal: 'municipios-bahia' } });
  assert.equal(produto.estado, 'preservado');
  await assert.rejects(() => pastaSaida.getFileHandle('video-pauta.mp4'));
  const lista = await listarProdutosPreservados(raiz, {});
  assert.equal(lista.total, 1);
  assert.equal(lista.produtos[0].estado, 'preservado');
});
