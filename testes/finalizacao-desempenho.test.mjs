import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Sha256, sha256Texto } from '../nucleo.js';
import { sincronizacaoAudioVideo, conferirContratoCodec }
  from '../conferencia-codec.js';

test('SHA-256 otimizado entrega os mesmos valores, em trechos ou inteiro', () => {
  assert.equal(sha256Texto('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha256Texto(''),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  const dados = new Uint8Array(1024 * 1024 + 37);
  for (let i = 0; i < dados.length; i++) dados[i] = (i * 31) & 0xff;
  const inteiro = new Sha256().atualizar(dados).hex();
  const emTrechos = new Sha256();
  for (let d = 0; d < dados.length; d += 65537) {
    emTrechos.atualizar(dados.subarray(d, Math.min(dados.length, d + 65537)));
  }
  assert.equal(emTrechos.hex(), inteiro);
});

test('sincronização sem duração calculável não aprova', () => {
  const sinc = sincronizacaoAudioVideo({ video: null, audio: null });
  assert.equal(sinc.sincronizado, false);
  assert.equal(sinc.desvioInicioMs, null);
  assert.ok(sinc.defeitos.length > 0);
  const contrato = conferirContratoCodec({ preset: '4k',
    sincronizacao: sinc });
  const item = contrato.verificacoes.find((v) => v.id === 'sincronizacao');
  assert.equal(item.ok, false);
  assert.equal(contrato.aprovado, false);
});

test('finalização: 100% só com vídeo disponibilizado e estados nomeados', () => {
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /const teto = pronto \? 1 : 0\.99/);
  assert.match(app, /atualizarProgressoRender\(1, true\)/);
  assert.match(app, /Preservando o vídeo neste aparelho/);
  assert.match(app, /Conferindo a taxa do vídeo/);
  assert.match(app, /relatorio\.finalizacao = temposFinalizacao/);
  const nucleo = readFileSync(new URL('../nucleo.js', import.meta.url), 'utf8');
  assert.doesNotMatch(nucleo, /progresso\('concluido', totalQuadros, 1\)/);
  assert.match(nucleo, /progresso\('finalizando', totalQuadros, 0\.99\)/);
  assert.match(nucleo, /conferenciaAprovada = conferencia\.defeitos\.length === 0 &&/);
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(css, /finalizando-gira/);
});

test('vídeo grande não entra no reprodutor da página', () => {
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /LIMITE_REPRODUTOR_BYTES = 400 \* 1048576/);
  assert.match(app, /arquivo\.size > LIMITE_REPRODUTOR_BYTES/);
  assert.match(app, /Salve em Fotos e assista na galeria/);
  const indice = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(indice, /id="aviso-reprodutor"/);
});

test('salvamento grande em fluxo, sem folha de compartilhamento', () => {
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /baixarPreservadoEmFluxo/);
  assert.match(app, /baixado-em-fluxo/);
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(sw, /baixar-preservado/);
  assert.match(sw, /arquivo\.stream\(\)/);
  assert.match(sw, /Content-Disposition/);
});
