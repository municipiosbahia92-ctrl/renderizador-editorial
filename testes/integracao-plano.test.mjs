import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PRESETS_SAIDA, VERSAO_APLICATIVO } from '../nucleo.js';
import { CONTRATO_CODEC, TABELA_PARAMETROS_CODEC, validarConsistenciaTabelas } from '../conferencia-codec.js';

test('integração: contrato aprovado governa presets e versão única', () => {
  assert.equal(VERSAO_APLICATIVO, '0.12.0');
  assert.deepEqual(PRESETS_SAIDA['full-hd'].codecsVideo, ['avc1.640028', 'avc1.640029']);
  assert.deepEqual(PRESETS_SAIDA['4k'].codecsVideo, ['avc1.640033']);
  assert.deepEqual(validarConsistenciaTabelas(CONTRATO_CODEC, TABELA_PARAMETROS_CODEC), []);
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /preservarProduto/);
  assert.match(app, /recuperarProdutos/);
  assert.doesNotMatch(app, /limparSaidasAnteriores\(\)\.catch/);
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  for (const m of ['preservacao.js', 'historico-eventos.js', 'conferencia-codec.js', 'taxa-qualidade.js']) {
    assert.match(sw, new RegExp(m.replace('.', '\\.')));
  }
});
