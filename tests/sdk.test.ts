import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const codigo = readFileSync(new URL("../sdk/monitor.js", import.meta.url), "utf8");

function pagina(opcoes: object) {
  const enviados: string[] = [], ouvintes: Record<string, (e: any) => void> = {}, guardado = new Map<string, string>();
  const ouvir = (nome: string, f: (e: any) => void) => { ouvintes[nome] = f; };
  const window: any = {
    addEventListener: ouvir, document: { addEventListener: ouvir }, history: { pushState() {} }, console: { error() {} },
    location: { href: "https://site.com/app/?nome=Maria#c=segredo", origin: "https://site.com", pathname: "/app/" },
    localStorage: { getItem: (k: string) => guardado.get(k) ?? null, setItem: (k: string, v: string) => guardado.set(k, v) },
    navigator: { sendBeacon: (_: string, b: { partes: string[] }) => enviados.push(b.partes[0]!) }, Blob: class { constructor(public partes: string[]) {} }, Error, Math, Date, JSON,
  };
  window.window = window;
  vm.runInNewContext(codigo, window);
  window.Monitor.init({ endpoint: "https://m/api/chave1/events", ...opcoes });
  return { ouvintes, enviados, guardado, Monitor: window.Monitor, ultimo: () => JSON.parse(enviados.at(-1)!) };
}

test("modo privado: nada do que a pessoa digitou ou abriu sai do navegador", () => {
  const p = pagina({ private: true });
  assert.equal(p.ouvintes.click, undefined);
  for (const texto of [`Unexpected token 'M', "Maria tomou o remédio" is not valid JSON`, `"{"nome":"Maria","dose":1}" is not valid JSON`, "falhou em https://site.com/?q=Maria", "veja `Maria`", "falhou 'a Maria' e 'b'", "falhou\nMaria"]) {
    const e = new Error(texto);
    p.ouvintes.error!({ error: e });
    assert.doesNotMatch(p.enviados.at(-1)!, /Maria|segredo/, texto);
  }
  p.ouvintes.unhandledrejection!({ reason: { nome: "Maria" } });
  p.ouvintes.unhandledrejection!({ reason: "Maria" });
  p.Monitor.capture("Maria");
  assert.doesNotMatch(p.enviados.join(), /Maria|segredo/);
  assert.equal(p.guardado.size, 0);
  assert.deepEqual(Object.keys(p.ultimo()).sort(), ["message", "stack", "type", "url"]);
  assert.equal(p.ultimo().url, "https://site.com/app/");
});

test("modo privado: o que serve para achar o erro continua indo", () => {
  const p = pagina({ private: true });
  const e = new TypeError("Cannot read properties of undefined (reading 'planos')");
  e.stack = `TypeError: ${e.message}\n    at salvar (https://site.com/app.js:10:5)\n    at https://site.com/app.js:20:7`;
  p.ouvintes.error!({ error: e });
  assert.equal(p.ultimo().type, "TypeError");
  assert.equal(p.ultimo().message, e.message);
  assert.equal(p.ultimo().stack.split("\n").length, 2);
  e.stack = "salvar@https://site.com/app.js:10:5\n@https://site.com/app.js:20:7";
  e.message = "outro";
  p.ouvintes.error!({ error: e });
  assert.equal(p.ultimo().stack.split("\n").length, 2);
});

test("aviso do navegador que não é erro da página fica de fora", () => {
  const p = pagina({});
  p.ouvintes.error!({ message: "ResizeObserver loop completed with undelivered notifications.", filename: "https://site.com/", lineno: 0, colno: 0 });
  assert.equal(p.enviados.length, 0);
});

test("modo normal: o clique num campo não leva o que foi digitado", () => {
  const p = pagina({});
  const campo = { tagName: "INPUT", id: "senha", type: "password", value: "minha-senha", getAttribute: () => null, closest() { return campo; } };
  const botao = { tagName: "INPUT", id: "ok", type: "submit", value: "Enviar", getAttribute: () => null, closest() { return botao; } };
  p.ouvintes.click!({ target: campo });
  p.ouvintes.click!({ target: botao });
  p.ouvintes.error!({ error: new Error("x") });
  assert.doesNotMatch(p.enviados[0]!, /minha-senha/);
  assert.match(p.enviados[0]!, /input#ok “Enviar”/);
  assert.ok(p.ultimo().user);
});

test("modo normal: o endereço vai sem o que vem depois do #", () => {
  const p = pagina({});
  p.ouvintes.error!({ error: new Error("a") });
  assert.equal(p.ultimo().url, "https://site.com/app/?nome=Maria");
  p.ouvintes.error!({ message: "b", filename: "x.js", lineno: 1, colno: 1 });
  assert.equal(p.ultimo().url, "https://site.com/app/?nome=Maria");
});
