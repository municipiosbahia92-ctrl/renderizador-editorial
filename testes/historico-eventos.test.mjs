import assert from 'node:assert/strict';
import test from 'node:test';
import { sha256Texto } from '../nucleo.js';
import {
  ErroHistoricoEventos, TAXONOMIA_ACONTECIMENTOS, TIPOS_ACONTECIMENTO,
  anexarAcontecimento, aplicarImportacao, cabecasHistorico,
  cancelarReserva, canonicalizarJson, consumirReserva, criarAncora,
  criarEstadoHistorico, detectarLacunas, exportarHistoricoEventos,
  expirarReservas, extrairRelatorioBasico, hashCanonico,
  listarAcontecimentos, mesclarHistoricos, migrarRegistrosLegados,
  planejarImportacao, ramificarFluxo, registrarAncora,
  reservarSequencia, resumirHistorico, resumirPautaEventos,
  transicionarReserva, validarAcontecimento, validarAncora,
  validarCheckpointImportacao, validarHistoricoEventos,
  validarPacoteHistorico, validarRelatorioBasico,
} from '../historico-eventos.js';

const instante = (minutos) =>
  new Date(Date.UTC(2026, 11, 30, 0, minutos)).toISOString();

function payloadRegistrada(titulo = 'Manchete') {
  return {
    titulo, materia: 'Matéria completa.', legenda: 'Legenda #teste',
    portal: 'Municípios Bahia', slug: 'pauta-teste', nivel: 'registrado',
    formatoVisual: 'tela-dividida', encerramento: 'vinheta',
    pacoteId: 'pacote-1', hashPacote: 'a'.repeat(64),
    hashMontagem: 'b'.repeat(64), pacoteGeradoEm: instante(0),
    arquivoPacote: 'renderizar-pauta-teste.zip',
    duracaoSegundos: 60, duracaoQuadros: 1800, cartazes: null,
  };
}
const payloadTextos = (titulo) => ({
  titulo, materia: `Matéria de ${titulo}.`, legenda: `Legenda ${titulo}`,
});
const payloadLida = { arquivoPacote: null, leiturasTotal: null };

function anexar(estado, pautaId, tipo, payload, minutos,
    fluxoId = 'principal') {
  return anexarAcontecimento(estado,
    { pautaId, fluxoId, tipo, payload, ocorridoEm: instante(minutos) });
}
function estadoComPauta(instalacaoId = 'instalacao-a') {
  let estado = criarEstadoHistorico({ instalacaoId });
  estado = anexar(estado, 'pauta-1', 'pauta.registrada',
    payloadRegistrada(), 1).estado;
  return estado;
}
function congelar(valor) {
  if (valor && typeof valor === 'object') {
    for (const filho of Object.values(valor)) congelar(filho);
    Object.freeze(valor);
  }
  return valor;
}

test('JSON canônico ordena chaves, recusa fora do JSON e assina com SHA-256', () => {
  assert.equal(canonicalizarJson({ b: 1, a: [true, null, -0] }),
    '{"a":[true,null,0],"b":1}');
  assert.equal(hashCanonico({ b: 1, a: 2 }),
    sha256Texto(canonicalizarJson({ a: 2, b: 1 })));
  assert.throws(() => canonicalizarJson({ a: undefined }),
    ErroHistoricoEventos);
  const ciclo = {}; ciclo.eu = ciclo;
  assert.throws(() => canonicalizarJson(ciclo), ErroHistoricoEventos);
  assert.ok(TIPOS_ACONTECIMENTO.includes('renderizacao.concluida'));
  assert.ok(TIPOS_ACONTECIMENTO.includes('historico.migrado'));
  assert.equal(new Set(TIPOS_ACONTECIMENTO).size,
    TAXONOMIA_ACONTECIMENTOS.length);
});

test('esquema fechado reprova tipo fora da taxonomia e campo a mais', () => {
  const estado = estadoComPauta();
  assert.throws(() => anexar(estado, 'pauta-1', 'pauta.inventada',
    payloadLida, 2), ErroHistoricoEventos);
  assert.throws(() => anexar(estado, 'pauta-1', 'pauta.lida',
    { ...payloadLida, extra: 1 }, 2), ErroHistoricoEventos);
  assert.throws(() => anexar(estado, 'pauta-1', 'pauta.lida',
    { arquivoPacote: null }, 2), ErroHistoricoEventos);
  const evento = estado.eventos[0];
  assert.deepEqual(validarAcontecimento(evento), []);
  const adulterado = { ...evento,
    payload: { ...evento.payload, titulo: 'Outro título' } };
  assert.ok(validarAcontecimento(adulterado)
    .some((d) => d.codigo === 'hash-divergente'));
});

test('sequência é por pauta + fluxo, com envelope encadeado e estado puro', () => {
  let estado = estadoComPauta();
  estado = anexar(estado, 'pauta-2', 'pauta.registrada',
    payloadRegistrada('Outra'), 2).estado;
  const congelado = congelar(structuredClone(estado));
  const { estado: novo, evento } = anexar(congelado, 'pauta-1',
    'pauta.lida', payloadLida, 3);
  assert.equal(congelado.eventos.length, 2);
  assert.equal(novo.eventos.length, 3);
  assert.equal(evento.envelope.flow.sequence, 2);
  assert.equal(evento.envelope.origin.kind, 'local');
  assert.equal(evento.envelope.installation.id, 'instalacao-a');
  assert.equal(evento.envelope.previous.id, estado.eventos[0].id);
  assert.deepEqual(evento.envelope.parent, evento.envelope.previous);
  assert.equal(evento.envelope.ancestor, null);
  assert.equal(evento.envelope.branch, null);
  assert.equal(listarAcontecimentos(novo, { pautaId: 'pauta-2' })[0]
    .envelope.flow.sequence, 1);
  assert.equal(validarHistoricoEventos(novo).valido, true);
  assert.deepEqual(cabecasHistorico(novo).map((c) =>
    `${c.pautaId}/${c.flowId}#${c.sequence}`),
  ['pauta-1/principal#2', 'pauta-2/principal#1']);
});

test('lacuna de sequência é detectada e reprova a validação integral', () => {
  let estado = estadoComPauta();
  estado = anexar(estado, 'pauta-1', 'pauta.lida', payloadLida, 2).estado;
  estado = anexar(estado, 'pauta-1', 'pauta.lida', payloadLida, 3).estado;
  const semMeio = estado.eventos.filter((e) =>
    e.envelope.flow.sequence !== 2);
  assert.deepEqual(detectarLacunas(semMeio), [{
    pautaId: 'pauta-1', fluxoId: 'principal',
    sequenciasAusentes: [2], maiorSequencia: 3,
  }]);
  const relatorio = validarHistoricoEventos(semMeio);
  assert.equal(relatorio.valido, false);
  assert.ok(relatorio.defeitos
    .some((d) => d.codigo === 'lacuna-de-sequencia'));
});

test('ramificação é em nível de fluxo e herda o ancestral', () => {
  let estado = estadoComPauta();
  const primeiro = estado.eventos[0];
  estado = anexar(estado, 'pauta-1', 'pauta.textos-atualizados',
    payloadTextos('Principal'), 2).estado;
  const ramo = ramificarFluxo(estado, {
    pautaId: 'pauta-1', eventoAncestralId: primeiro.id,
    novoFluxoId: 'revisao', ocorridoEm: instante(3),
    motivo: 'título alternativo',
  });
  estado = ramo.estado;
  assert.equal(ramo.evento.tipo, 'fluxo.ramificado');
  assert.equal(ramo.evento.envelope.flow.sequence, 1);
  assert.equal(ramo.evento.envelope.previous, null);
  assert.equal(ramo.evento.envelope.parent.id, primeiro.id);
  assert.equal(ramo.evento.envelope.ancestor.id, primeiro.id);
  assert.equal(ramo.evento.envelope.branch.parentFlowId, 'principal');
  estado = anexar(estado, 'pauta-1', 'pauta.textos-atualizados',
    payloadTextos('Revisão'), 4, 'revisao').estado;
  estado = anexar(estado, 'pauta-1', 'pauta.lida', payloadLida, 5).estado;
  const noRamo = listarAcontecimentos(estado,
    { pautaId: 'pauta-1', fluxoId: 'revisao' });
  assert.deepEqual(noRamo.map((e) => e.envelope.flow.sequence), [1, 2]);
  assert.equal(noRamo[1].envelope.ancestor.id, primeiro.id);
  assert.equal(noRamo[1].envelope.branch.id, 'revisao');
  assert.equal(validarHistoricoEventos(estado).valido, true);
  assert.throws(() => ramificarFluxo(estado, {
    pautaId: 'pauta-1', eventoAncestralId: primeiro.id,
    novoFluxoId: 'revisao', ocorridoEm: instante(6),
  }), ErroHistoricoEventos);
  assert.throws(() => anexar(estado, 'pauta-1', 'pauta.lida',
    payloadLida, 6, 'fluxo-que-nao-existe'), ErroHistoricoEventos);
});

test('âncora assina as cabeças e o registro dela entra no fluxo', () => {
  let estado = estadoComPauta();
  estado = anexar(estado, 'pauta-1', 'pauta.lida', payloadLida, 2).estado;
  const criada = criarAncora(estado,
    { rotulo: 'antes da renderização', criadaEm: instante(3) });
  assert.equal(criada.ancora.cabecas.length, 1);
  assert.equal(criada.ancora.cabecas[0].sequence, 2);
  assert.deepEqual(validarAncora(criada.estado, criada.ancora), []);
  const adulterada = { ...criada.ancora, rotulo: 'outro' };
  assert.ok(validarAncora(criada.estado, adulterada)
    .some((d) => d.codigo === 'hash-ancora-divergente'));
  const registrada = registrarAncora(criada.estado, {
    pautaId: 'pauta-1', ocorridoEm: instante(4), rotulo: 'segunda',
  });
  assert.equal(registrada.evento.tipo, 'ancora.criada');
  assert.equal(registrada.evento.payload.hashAncora,
    registrada.ancora.hash);
  assert.equal(registrada.ancora.cabecas[0].sequence, 2);
  assert.equal(validarHistoricoEventos(registrada.estado).valido, true);
});

test('reserva guarda a sequência, consome em ordem e expira liberando', () => {
  let estado = estadoComPauta();
  const r1 = reservarSequencia(estado, { pautaId: 'pauta-1',
    criadaEm: instante(2), expiraEm: instante(10) });
  estado = r1.estado;
  assert.equal(r1.reserva.sequencia, 2);
  assert.throws(() => anexar(estado, 'pauta-1', 'pauta.lida',
    payloadLida, 3), ErroHistoricoEventos);
  const r2 = reservarSequencia(estado, { pautaId: 'pauta-1',
    criadaEm: instante(3), expiraEm: instante(20) });
  estado = r2.estado;
  assert.equal(r2.reserva.sequencia, 3);
  assert.throws(() => consumirReserva(estado, r2.reserva.id,
    { tipo: 'pauta.lida', payload: payloadLida, ocorridoEm: instante(4) }),
  ErroHistoricoEventos);
  const expirado = expirarReservas(estado, instante(10));
  assert.deepEqual(expirado.expiradas, [r1.reserva.id]);
  estado = expirado.estado;
  const r3 = reservarSequencia(estado, { pautaId: 'pauta-1',
    criadaEm: instante(10), expiraEm: instante(20) });
  assert.equal(r3.reserva.sequencia, 2);
  estado = consumirReserva(r3.estado, r3.reserva.id,
    { tipo: 'pauta.lida', payload: payloadLida,
      ocorridoEm: instante(11) }).estado;
  const consumo = consumirReserva(estado, r2.reserva.id,
    { tipo: 'pauta.textos-atualizados', payload: payloadTextos('Novo'),
      ocorridoEm: instante(12) });
  estado = consumo.estado;
  assert.equal(consumo.reserva.estado, 'consumida');
  assert.equal(consumo.evento.envelope.flow.sequence, 3);
  assert.equal(validarHistoricoEventos(estado).valido, true);
  assert.deepEqual(detectarLacunas(estado), []);
  assert.throws(() => transicionarReserva(estado, r2.reserva.id,
    'cancelada'), ErroHistoricoEventos);
  assert.throws(() => transicionarReserva(estado, r1.reserva.id,
    'consumida'), ErroHistoricoEventos);
});

test('cancelar reserva libera a sequência para anexação direta', () => {
  let estado = estadoComPauta();
  const reserva = reservarSequencia(estado, { pautaId: 'pauta-1',
    criadaEm: instante(2), expiraEm: instante(30) });
  estado = cancelarReserva(reserva.estado, reserva.reserva.id,
    { motivo: 'desistiu' }).estado;
  estado = anexar(estado, 'pauta-1', 'pauta.lida', payloadLida, 3).estado;
  assert.equal(estado.eventos.at(-1).envelope.flow.sequence, 2);
  assert.equal(validarHistoricoEventos(estado).valido, true);
});

test('mesclagem de ramificações distintas é determinística e sem perda', () => {
  const base = estadoComPauta();
  const ancestral = base.eventos[0].id;
  let a = ramificarFluxo(base, { pautaId: 'pauta-1',
    eventoAncestralId: ancestral, novoFluxoId: 'fluxo-a',
    ocorridoEm: instante(2) }).estado;
  a = anexar(a, 'pauta-1', 'pauta.textos-atualizados',
    payloadTextos('A'), 3, 'fluxo-a').estado;
  let b = ramificarFluxo(
    criarEstadoHistorico({ instalacaoId: 'instalacao-b',
      eventos: base.eventos }),
    { pautaId: 'pauta-1', eventoAncestralId: ancestral,
      novoFluxoId: 'fluxo-b', ocorridoEm: instante(2) }).estado;
  b = anexar(b, 'pauta-1', 'pauta.textos-atualizados',
    payloadTextos('B'), 3, 'fluxo-b').estado;
  const ab = mesclarHistoricos(a, b);
  const ba = mesclarHistoricos(b, a);
  assert.deepEqual(ab.estado.eventos, ba.estado.eventos);
  assert.equal(ab.adicionados.length, 2);
  assert.deepEqual(ab.conflitos, []);
  assert.equal(validarHistoricoEventos(ab.estado).valido, true);
  const deNovo = mesclarHistoricos(ab.estado, b);
  assert.deepEqual(deNovo.adicionados, []);
  assert.equal(deNovo.duplicados.length, b.eventos.length);
});

test('mesclagem divergente no mesmo fluxo não sobrescreve e bloqueia filho', () => {
  const base = estadoComPauta();
  let a = anexar(base, 'pauta-1', 'pauta.textos-atualizados',
    payloadTextos('Versão A'), 2).estado;
  let b = anexar(criarEstadoHistorico({ instalacaoId: 'instalacao-b',
    eventos: base.eventos }), 'pauta-1', 'pauta.textos-atualizados',
  payloadTextos('Versão B'), 2).estado;
  b = anexar(b, 'pauta-1', 'pauta.lida', payloadLida, 3).estado;
  const mescla = mesclarHistoricos(a, b);
  assert.deepEqual(mescla.adicionados, []);
  assert.ok(mescla.conflitos
    .some((c) => c.codigo === 'sequencia-divergente'));
  assert.ok(mescla.conflitos
    .some((c) => c.codigo === 'dependencia-ausente-ou-conflitante'));
  const titulos = listarAcontecimentos(mescla.estado, { pautaId: 'pauta-1' })
    .filter((e) => e.tipo === 'pauta.textos-atualizados')
    .map((e) => e.payload.titulo);
  assert.deepEqual(titulos, ['Versão A']);
  assert.equal(validarHistoricoEventos(mescla.estado).valido, true);
  a = mescla.estado;
  assert.equal(a.eventos.length, 2);
});

test('mesclagem com lacuna ou sequência reservada não quebra a cadeia', () => {
  let fonte = estadoComPauta('instalacao-b');
  fonte = anexar(fonte, 'pauta-1', 'pauta.lida', payloadLida, 2).estado;
  fonte = anexar(fonte, 'pauta-1', 'pauta.lida', payloadLida, 3).estado;
  const soTerceiro = [fonte.eventos[2]];
  const local = estadoComPauta();
  const comLacuna = mesclarHistoricos(local, soTerceiro);
  assert.deepEqual(comLacuna.adicionados, []);
  assert.ok(comLacuna.lacunas.length > 0);
  const reservado = reservarSequencia(local, { pautaId: 'pauta-1',
    criadaEm: instante(2), expiraEm: instante(30) });
  const contraReserva = mesclarHistoricos(reservado.estado,
    [fonte.eventos[1]]);
  assert.deepEqual(contraReserva.adicionados, []);
  assert.ok(contraReserva.conflitos
    .some((c) => c.codigo === 'sequencia-reservada'));
});

test('exportação por âncora corta no ponto e o manifesto confere', () => {
  let estado = estadoComPauta();
  estado = anexar(estado, 'pauta-1', 'pauta.lida', payloadLida, 2).estado;
  const ancora = criarAncora(estado, { criadaEm: instante(3) });
  estado = anexar(ancora.estado, 'pauta-1', 'pauta.lida',
    payloadLida, 4).estado;
  const pacote = exportarHistoricoEventos(estado, {
    corte: { ancoraId: ancora.ancora.id }, exportadoEm: instante(5),
  });
  assert.equal(pacote.eventos.length, 2);
  assert.equal(pacote.manifesto.corte.tipo, 'ancora');
  assert.equal(pacote.manifesto.totalEventos, 2);
  assert.equal(pacote.ancoras.length, 1);
  assert.equal(validarPacoteHistorico(pacote).valido, true);
  const adulterado = structuredClone(pacote);
  adulterado.eventos[0].payload.titulo = 'Adulterado';
  assert.equal(validarPacoteHistorico(adulterado).valido, false);
  const manifestoAdulterado = structuredClone(pacote);
  manifestoAdulterado.manifesto.totalEventos = 99;
  assert.ok(validarPacoteHistorico(manifestoAdulterado).defeitos
    .some((d) => d.codigo === 'manifesto-divergente' ||
      d.codigo === 'hash-manifesto-divergente'));
  const mesclaInvalida = mesclarHistoricos(
    criarEstadoHistorico({ instalacaoId: 'instalacao-c' }),
    manifestoAdulterado);
  assert.deepEqual(mesclaInvalida.adicionados, []);
});

test('corte numa ramificação carrega o tronco até o ancestral', () => {
  let estado = estadoComPauta();
  const primeiro = estado.eventos[0];
  estado = anexar(estado, 'pauta-1', 'pauta.lida', payloadLida, 2).estado;
  estado = ramificarFluxo(estado, { pautaId: 'pauta-1',
    eventoAncestralId: primeiro.id, novoFluxoId: 'revisao',
    ocorridoEm: instante(3) }).estado;
  estado = anexar(estado, 'pauta-1', 'pauta.textos-atualizados',
    payloadTextos('Revisão'), 4, 'revisao').estado;
  const cabecaRamo = cabecasHistorico(estado)
    .find((c) => c.flowId === 'revisao');
  const pacote = exportarHistoricoEventos(estado, {
    corte: { cabecas: [cabecaRamo] }, exportadoEm: instante(5),
  });
  assert.deepEqual(pacote.eventos.map((e) =>
    `${e.envelope.flow.id}#${e.envelope.flow.sequence}`),
  ['principal#1', 'revisao#1', 'revisao#2']);
  assert.equal(validarPacoteHistorico(pacote).valido, true);
  const porInstante = exportarHistoricoEventos(estado, {
    corte: { ate: instante(2) }, exportadoEm: instante(5),
  });
  assert.equal(porInstante.eventos.length, 2);
});

function fonteImportacao() {
  let estado = estadoComPauta('instalacao-origem');
  estado = anexar(estado, 'pauta-1', 'pauta.lida', payloadLida, 2).estado;
  estado = anexar(estado, 'pauta-1', 'pauta.textos-atualizados',
    payloadTextos('Final'), 3).estado;
  estado = anexar(estado, 'pauta-2', 'pauta.registrada',
    payloadRegistrada('Segunda'), 4).estado;
  const ancora = criarAncora(estado, { criadaEm: instante(5) });
  return exportarHistoricoEventos(ancora.estado,
    { exportadoEm: instante(6) });
}

test('importação planeja, aplica em etapas e retoma pelo checkpoint', () => {
  const pacote = fonteImportacao();
  let alvo = criarEstadoHistorico({ instalacaoId: 'instalacao-alvo' });
  const plano = planejarImportacao(alvo, pacote);
  assert.equal(plano.valido, true);
  assert.equal(plano.passos.length, 4);
  assert.ok(plano.passos.every((p) => p.acao === 'adicionar'));
  const etapa1 = aplicarImportacao(alvo, pacote, { maxPassos: 2 });
  assert.equal(etapa1.concluido, false);
  assert.equal(etapa1.estado.eventos.length, 2);
  assert.equal(etapa1.estado.ancoras.length, 0);
  assert.equal(validarHistoricoEventos(etapa1.estado).valido, true);
  assert.deepEqual(validarCheckpointImportacao(etapa1.checkpoint, pacote),
    []);
  const etapa2 = aplicarImportacao(etapa1.estado, pacote,
    { checkpoint: etapa1.checkpoint, maxPassos: 1 });
  assert.equal(etapa2.estado.eventos.length, 3);
  const etapa3 = aplicarImportacao(etapa2.estado, pacote,
    { checkpoint: etapa2.checkpoint });
  assert.equal(etapa3.concluido, true);
  assert.equal(etapa3.estado.eventos.length, 4);
  assert.equal(etapa3.estado.ancoras.length, 1);
  assert.equal(etapa3.checkpoint.estado, 'concluido');
  alvo = etapa3.estado;
  const deNovo = aplicarImportacao(alvo, pacote);
  assert.equal(deNovo.concluido, true);
  assert.deepEqual(deNovo.aplicadosNestaEtapa, []);
  assert.equal(deNovo.duplicadosNestaEtapa.length, 4);
});

test('checkpoint adulterado ou de outro pacote é recusa', () => {
  const pacote = fonteImportacao();
  const alvo = criarEstadoHistorico({ instalacaoId: 'instalacao-alvo' });
  const etapa = aplicarImportacao(alvo, pacote, { maxPassos: 1 });
  const adulterado = { ...etapa.checkpoint, proximoPasso: 3 };
  assert.throws(() => aplicarImportacao(etapa.estado, pacote,
    { checkpoint: adulterado }), ErroHistoricoEventos);
  const outro = exportarHistoricoEventos(estadoComPauta('instalacao-x'),
    { exportadoEm: instante(9) });
  assert.throws(() => aplicarImportacao(etapa.estado, outro,
    { checkpoint: etapa.checkpoint }), ErroHistoricoEventos);
  assert.throws(() => aplicarImportacao(alvo, pacote,
    { checkpoint: etapa.checkpoint }), ErroHistoricoEventos);
});

test('importação conflitante bloqueia o plano sem tocar o estado', () => {
  const base = estadoComPauta();
  const local = anexar(base, 'pauta-1', 'pauta.textos-atualizados',
    payloadTextos('Local'), 2).estado;
  let fonte = anexar(criarEstadoHistorico({ instalacaoId: 'instalacao-b',
    eventos: base.eventos }), 'pauta-1', 'pauta.textos-atualizados',
  payloadTextos('Fonte'), 2).estado;
  fonte = anexar(fonte, 'pauta-1', 'pauta.lida', payloadLida, 3).estado;
  const pacote = exportarHistoricoEventos(fonte,
    { exportadoEm: instante(4) });
  const plano = planejarImportacao(local, pacote);
  assert.equal(plano.valido, false);
  assert.ok(plano.conflitos
    .some((c) => c.codigo === 'sequencia-divergente'));
  assert.ok(plano.conflitos
    .some((c) => c.codigo === 'dependencia-conflitante'));
  const aplicado = aplicarImportacao(local, pacote);
  assert.equal(aplicado.concluido, false);
  assert.deepEqual(aplicado.estado.eventos, local.eventos);
  const pacoteQuebrado = structuredClone(pacote);
  pacoteQuebrado.eventos[1].payload.titulo = 'Quebrado';
  assert.equal(planejarImportacao(local, pacoteQuebrado).valido, false);
});

const registroLegado = {
  id: 'a'.repeat(64),
  titulo: 'Manchete legada',
  materia: 'Matéria legada completa.',
  legenda: 'Legenda legada #teste',
  cartazes: {
    feed: { caminho: 'cartazes/cartaz-feed.png', largura: 1080,
      altura: 1350, bytes: 12345, sha256: 'c'.repeat(64) },
    stories: { caminho: 'cartazes/cartaz-stories.png', largura: 1080,
      altura: 1920, bytes: 23456, sha256: 'd'.repeat(64) },
  },
  pauta: {
    portal: 'Municípios Bahia', slug: 'pauta-legada', nivel: 'registrado',
    formatoVisual: 'tela-dividida', encerramento: 'vinheta',
    pacoteId: 'pacote-legado', hashPacote: 'a'.repeat(64),
    hashMontagem: 'b'.repeat(64), pacoteGeradoEm: instante(0),
    arquivoPacote: 'renderizar-pauta-legada.zip',
    duracaoSegundos: 60, duracaoQuadros: 1800,
  },
  lidoEm: instante(2), leituras: 3, renderizacoes: 1,
  ultimaRenderizacao: {
    estado: 'concluida-com-defeito',
    qualidade: { id: 'full-hd', nome: 'Full HD' },
    em: instante(4), versaoAplicativo: '0.11.1', tempoMs: 30000,
    quadrosPorSegundo: 60, arquivoVideo: 'video-pauta-legada.mp4',
    bytesVideo: 90000000, duracaoSegundos: 60,
    video: { largura: 1080, altura: 1920, quadros: 1800, taxaMbps: 11.4 },
    audio: { canais: 2, amostragemHz: 48000, taxaKbps: 128 },
    conferenciaAprovada: false,
    defeitos: [{ item: 'Taxa de áudio', medido: 96, vigente: 128 }],
  },
  ultimaTentativa: { estado: 'cancelada', em: instante(5),
    qualidade: { id: '4k', nome: '4K' } },
  criadoEm: instante(1), atualizadoEm: instante(3), exportadoEm: null,
  campoExtraDoLegado: { preservado: true },
};

test('migração preserva o original e reconstrói os acontecimentos', () => {
  const { estado, relatorio } = migrarRegistrosLegados([registroLegado],
    { instalacaoId: 'instalacao-a', migradoEm: instante(10) });
  assert.equal(relatorio.migrados, 1);
  assert.equal(validarHistoricoEventos(estado).valido, true);
  const eventos = listarAcontecimentos(estado,
    { fluxoId: 'migracao-legado' });
  assert.deepEqual(eventos.map((e) => e.tipo), [
    'historico.migrado', 'pauta.registrada', 'pauta.lida',
    'cartazes.declarados', 'renderizacao.concluida-com-defeito',
    'renderizacao.cancelada',
  ]);
  assert.deepEqual(eventos[0].payload.original, registroLegado);
  assert.equal(eventos[0].envelope.origin.kind, 'migrado');
  assert.equal(eventos[1].payload.titulo, 'Manchete legada');
  assert.equal(eventos[1].payload.cartazes.feed.largura, 1080);
  assert.equal(eventos[4].payload.relatorio.defeitos[0].item,
    'Taxa de áudio');
  const resumo = resumirPautaEventos(estado, registroLegado.id);
  assert.equal(resumo.leituras, 3);
  assert.equal(resumo.renderizacoes, 1);
  assert.equal(resumo.textos.titulo, 'Manchete legada');
  assert.equal(resumirHistorico(estado).totalEventos, 6);
});

test('migração repetida é duplicado e divergente é conflito sem sobrescrita', () => {
  const primeira = migrarRegistrosLegados([registroLegado],
    { instalacaoId: 'instalacao-a', migradoEm: instante(10) });
  const repetida = migrarRegistrosLegados([registroLegado], {
    instalacaoId: 'instalacao-a', migradoEm: instante(20),
    estadoInicial: primeira.estado,
  });
  assert.equal(repetida.relatorio.duplicados, 1);
  assert.equal(repetida.relatorio.eventosAdicionados, 0);
  assert.equal(repetida.estado.eventos.length,
    primeira.estado.eventos.length);
  const divergente = { ...registroLegado, titulo: 'Outro título' };
  const conflito = migrarRegistrosLegados([divergente], {
    instalacaoId: 'instalacao-a', migradoEm: instante(30),
    estadoInicial: primeira.estado,
  });
  assert.ok(conflito.relatorio.conflitos.length > 0);
  assert.equal(conflito.relatorio.eventosAdicionados, 0);
  const original = listarAcontecimentos(conflito.estado,
    { tipo: 'historico.migrado' })[0];
  assert.equal(original.payload.original.titulo, 'Manchete legada');
  const invalido = migrarRegistrosLegados([{ id: 'x' }],
    { instalacaoId: 'instalacao-a', migradoEm: instante(10) });
  assert.equal(invalido.relatorio.ignorados.length, 1);
  assert.equal(invalido.estado.eventos.length, 0);
});

test('relatório básico é fechado e nasce do relatório completo', () => {
  const completo = {
    versao: '0.11.1', conferenciaAprovada: true, defeitos: [],
    arquivo: { nome: 'video.mp4', bytes: 1000, extra: 'fora' },
    preset: { id: 'full-hd', nome: 'Full HD' },
    renderizacao: { tempoMs: 1000, quadrosPorSegundo: 60,
      trechos: [{ quadros: 120 }] },
    especificacoes: {
      duracaoSegundos: 60,
      video: { largura: 1080, altura: 1920, quadros: 1800,
        taxaMbps: 11.4, codec: 'h264' },
      audio: { canais: 2, amostragemHz: 48000, taxaKbps: 128 },
    },
    aparelho: { amostras: [] },
  };
  const basico = extrairRelatorioBasico(completo);
  assert.deepEqual(validarRelatorioBasico(basico), []);
  assert.equal(basico.arquivo.extra, undefined);
  assert.equal(basico.especificacoes.video.codec, undefined);
  const comExtra = { ...basico, aparelho: {} };
  assert.ok(validarRelatorioBasico(comExtra)
    .some((d) => d.codigo === 'campo-fora-do-esquema'));
  const defeitoComRota = { ...basico,
    defeitos: [{ item: 'x', medido: 1, vigente: 2, rota: 'y' }] };
  assert.ok(validarRelatorioBasico(defeitoComRota)
    .some((d) => d.codigo === 'campo-fora-do-esquema'));
});

test('preservação, salvamento e segunda passagem entram no histórico', () => {
  let estado = estadoComPauta();
  const casos = [
    ['produto.preservado', { produtoId: 'prod-1', estado: 'preservado',
      bytesVideo: 798237435, sha256: 'c'.repeat(64), passagem: 1 }],
    ['salvamento.tentativa', { produtoId: 'prod-1', origem: 'catalogo',
      bytesVideo: 798237435, arquivoVideo: 'video.mp4' }],
    ['salvamento.desfecho', { produtoId: 'prod-1', origem: 'catalogo',
      desfecho: 'compartilhado', bytesVideo: 798237435,
      arquivoVideo: 'video.mp4' }],
    ['taxa.segunda-passagem', { estado: 'repetir',
      desfecho: 'segunda-passagem-com-risco', taxaEntregueMbps: 30.27,
      taxaSolicitadaBps: 105000000, taxaSolicitadaNovaBps: 150000000,
      motivos: ['abaixo-do-piso'] }],
    ['produto.preservacao-falhou', { produtoId: null, estado: 'falhou',
      bytesVideo: 10, erro: { nome: 'QuotaExceededError',
        mensagem: 'sem espaço' } }],
  ];
  casos.forEach(([tipo, payload], i) => {
    estado = anexar(estado, 'pauta-1', tipo, payload, 10 + i).estado;
  });
  assert.equal(validarHistoricoEventos(estado).valido, true);
  for (const [tipo] of casos) {
    assert.ok(TIPOS_ACONTECIMENTO.includes(tipo), tipo);
  }
});
