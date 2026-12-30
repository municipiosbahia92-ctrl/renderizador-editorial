// Trabalhador dedicado do SHA-256 da extração (etapa 6A): mesma
// implementação incremental do núcleo, gerada da mesma seção, sem
// segunda implementação mantida à mão. Recebe blocos coalescidos
// transferidos pelo fio principal, confirma cada bloco e devolve o
// hex no fim; a escrita dos arquivos nunca passa por aqui.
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
class Sha256 {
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

const resumos = new Map();
self.onmessage = (evento) => {
  const dados = evento.data || {};
  try {
    if (dados.tipo === 'inicio') {
      resumos.set(dados.id, new Sha256());
    } else if (dados.tipo === 'bloco') {
      const resumo = resumos.get(dados.id);
      if (!resumo) throw new Error('resumo não iniciado');
      resumo.atualizar(new Uint8Array(dados.dados));
      self.postMessage({ tipo: 'ack', id: dados.id });
    } else if (dados.tipo === 'fim') {
      const resumo = resumos.get(dados.id);
      if (!resumo) throw new Error('resumo não iniciado');
      const hex = resumo.hex();
      resumos.delete(dados.id);
      self.postMessage({ tipo: 'hex', id: dados.id, hex });
    }
  } catch (erro) {
    self.postMessage({ tipo: 'erro', id: dados.id,
      mensagem: String((erro && erro.message) || erro) });
  }
};
