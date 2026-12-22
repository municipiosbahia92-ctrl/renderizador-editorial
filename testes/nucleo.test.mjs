import assert from 'node:assert/strict';
import test from 'node:test';
import {
  Sha256, analisarCabecalhoWav, analisarEntradasCentrais, caminhoSeguro,
  hashPacote, movimentoCamada, opacidadeCamada, quadrosDeclarados,
  retanguloCover, sha256Texto, validarLinhaDoTempo, validarManifesto,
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
