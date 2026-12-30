// Geração do manifesto de distribuição a partir da lista explícita
// declarada no núcleo: versão, compilação, caminho, tamanho e
// SHA-256 de cada arquivo do conjunto publicado. Roda no caminho
// de publicação, antes de publicar, para versão nova e manifesto
// novo saírem juntos.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSAO_APLICATIVO, COMPILACAO_ID, ARQUIVOS_DISTRIBUICAO }
  from '../nucleo.js';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const arquivos = ARQUIVOS_DISTRIBUICAO.map((caminho) => {
  if (caminho === 'MANIFESTO.json') {
    return { caminho, bytes: null, sha256: null,
      declaracao: 'documento que declara o conjunto' };
  }
  const bytes = readFileSync(join(raiz, caminho));
  return { caminho, bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex') };
});
const manifesto = {
  aplicativo: 'Renderizador Editorial',
  versao: VERSAO_APLICATIVO,
  compilacao: COMPILACAO_ID,
  gerado_em: new Date().toISOString(),
  total_arquivos: arquivos.length,
  total_bytes: arquivos.reduce((soma, a) => soma + (a.bytes || 0), 0),
  arquivos,
};
writeFileSync(join(raiz, 'MANIFESTO.json'),
  JSON.stringify(manifesto, null, 2) + '\n');
console.log(`MANIFESTO.json ${manifesto.versao} ` +
  `${manifesto.compilacao} ${arquivos.length} arquivos`);
