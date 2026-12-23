// Substitui node:crypto no navegador: só o que o monitor usa (SHA-256/SHA-1 e bytes aleatórios).
import { sha256 } from '@noble/hashes/sha2.js';
import { sha1 } from '@noble/hashes/legacy.js';

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function createHash(alg: string) {
  const partes: string[] = [];
  const h = {
    update(s: string) { partes.push(s); return h; },
    digest(fmt: 'hex') {
      const dados = new TextEncoder().encode(partes.join(''));
      const r = alg === 'sha1' ? sha1(dados) : sha256(dados);
      return fmt === 'hex' ? hex(r) : r;
    },
  };
  return h;
}

export function randomBytes(n: number) {
  const b = crypto.getRandomValues(new Uint8Array(n));
  return { toString: (fmt: string) => (fmt === 'base64url' ? b64url(b) : hex(b)) };
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
