import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MontadorMp4, Sha256, analisarCabecalhoWav, analisarEntradasCentrais,
  analisarMoovCompleto, caminhoSeguro, conferirArquivoGerado,
  configuracoesAudioCandidatas, configuracoesVideoCandidatas, hashPacote,
  movimentoCamada, opacidadeCamada, quadrosDeclarados, retanguloCover,
  sha256Texto, validarLinhaDoTempo, validarManifesto,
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

test('configurações candidatas declaram a calibragem vigente', () => {
  const video = configuracoesVideoCandidatas()[0];
  assert.equal(video.width, 1080);
  assert.equal(video.height, 1920);
  assert.equal(video.bitrate, 12000000);
  assert.equal(video.framerate, 30);
  assert.equal(video.avc.format, 'avc');
  assert.equal(video.colorSpace.fullRange, false);
  const audio = configuracoesAudioCandidatas()[0];
  assert.deepEqual(audio, { codec: 'mp4a.40.2', sampleRate: 48000,
    numberOfChannels: 2, bitrate: 128000 });
});

import { ArquivoMemoria, DiretorioMemoria, comNovasTentativas,
  erroTransitorioArmazenamento, sondarArmazenamento } from '../nucleo.js';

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

test('sondagem de armazenamento aprova na rota disponível', async () => {
  const r = await sondarArmazenamento();
  assert.equal(r.ok, true);
  assert.equal(r.bytes, 1024 * 1024);
  assert.ok(['armazenamento-privado', 'memoria'].includes(r.modo));
});
