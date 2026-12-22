import assert from "node:assert/strict";
import test from "node:test";
import { fingerprint, normalizeMessage } from "../src/fingerprint.ts";
import { RateLimiter } from "../src/ratelimit.ts";
import { scrub } from "../src/scrub.ts";
import { cleanFile, parseStack } from "../src/stack.ts";
import { parseUA } from "../src/useragent.ts";

const CHROME = `TypeError: Cannot read properties of undefined (reading 'preco')
    at somaCarrinho (https://loja.com/assets/app.4f2a91c3.js:1:2841)
    at async atualizar (https://loja.com/assets/app.4f2a91c3.js:1:3310)
    at https://cdn.jsdelivr.net/npm/lib@1/dist/lib.js:2:10
    at new Carrinho (https://loja.com/assets/app.4f2a91c3.js:1:50)`;
const FIREFOX = `somaCarrinho@https://loja.com/assets/app.4f2a91c3.js:1:2841
atualizar@https://loja.com/assets/app.4f2a91c3.js:1:3310
@https://loja.com/assets/app.4f2a91c3.js:1:12`;

test("lê stack do Chrome, inclusive async, new e linha sem função", () => {
  const f = parseStack(CHROME, "https://loja.com");
  assert.deepEqual(f.map((x) => x.fn), ["somaCarrinho", "atualizar", "(anônima)", "Carrinho"]);
  assert.equal(f[0]!.line, 1); assert.equal(f[0]!.col, 2841);
  assert.equal(f[2]!.inApp, false, "biblioteca de CDN não é código do app");
});

test("lê stack do Firefox e do Safari", () => {
  const f = parseStack(FIREFOX);
  assert.deepEqual(f.map((x) => x.fn), ["somaCarrinho", "atualizar", "(anônima)"]);
  assert.equal(parseStack("global code@https://a.com/x.js:3:4")[0]!.fn, "global code");
});

test("nome de arquivo sem domínio, query e hash do build", () => {
  assert.equal(cleanFile("https://loja.com/assets/app.4f2a91c3.js?v=2"), "assets/app.js");
  assert.equal(cleanFile("https://loja.com/chunk-AB12CD34.js"), "chunk.js");
  assert.equal(cleanFile("https://loja.com/src/main.ts"), "src/main.ts");
});

test("mesmo erro em outra linha ou outro build fica no mesmo grupo", () => {
  const a = fingerprint("TypeError", "x", parseStack(CHROME, "https://loja.com"));
  const otherBuild = CHROME.replaceAll("4f2a91c3", "9b8e7d6f").replace(":1:2841", ":1:2999");
  assert.equal(fingerprint("TypeError", "y", parseStack(otherBuild, "https://loja.com")), a);
  assert.notEqual(fingerprint("TypeError", "x", parseStack(CHROME.replace("somaCarrinho", "calcFrete"), "https://loja.com")), a);
  assert.notEqual(fingerprint("RangeError", "x", parseStack(CHROME, "https://loja.com")), a);
});

test("sem stack, agrupa pela mensagem sem números e ids", () => {
  assert.equal(normalizeMessage("Pedido 1234 falhou para 'ana'"), "Pedido <n> falhou para <texto>");
  assert.equal(fingerprint("Error", "Pedido 12 falhou", []), fingerprint("Error", "Pedido 98765 falhou", []));
});

test("remove dados pessoais antes de gravar", () => {
  const s = scrub("ana@gmail.com, CPF 123.456.789-09, cartão 4111 1111 1111 1111, /api?token=abc123&page=2 Bearer abcdefghijklmnopqrstuvwxyz");
  assert.ok(!/ana@|123\.456|4111|abc123|abcdefghij/.test(s), s);
  assert.match(s, /page=2/);
  assert.match(scrub("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U"), /^\[token\]$/);
});

test("limite de envios por chave", () => {
  let t = 0; const rl = new RateLimiter(60, 3, () => t);
  assert.deepEqual([rl.take("a"), rl.take("a"), rl.take("a"), rl.take("a")], [true, true, true, false]);
  assert.equal(rl.take("b"), true, "outra chave tem o próprio balde");
  t += 1000; assert.equal(rl.take("a"), true, "1 ficha por segundo volta");
});

test("navegador e sistema a partir do user agent", () => {
  assert.deepEqual(parseUA("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"), { browser: "Safari 18", os: "iOS" });
  assert.deepEqual(parseUA("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0"), { browser: "Edge 131", os: "Windows" });
});
