import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { cofreSqlite } from "../src/cofre.ts";
import { base32, codigo, Portaria } from "../src/pessoas.ts";
import { createApp } from "../src/server.ts";
import { Monitor } from "../src/store.ts";

const TOKEN = "token-do-painel-bem-longo", SENHA = "uma senha comprida";
const mon = new Monitor(), app = createApp(mon, { adminToken: TOKEN });
let base = "";
before(async () => { app.listen(0, "127.0.0.1"); await once(app, "listening"); base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`; mon.createProject("Loja"); });
after(() => { app.close(); });

const pedir = async (metodo: string, caminho: string, token?: string, corpo?: unknown) => {
  const r = await fetch(base + caminho, { method: metodo, headers: token ? { "X-Admin-Token": token } : {}, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  return { status: r.status, corpo: await r.json() as any };
};
const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const de32 = (t: string) => Buffer.from([...t].map((c) => ALFABETO.indexOf(c).toString(2).padStart(5, "0")).join("").match(/.{8}/g)!.map((b) => parseInt(b, 2)));
const agora = (segredo: string, salto = 0) => codigo(de32(segredo), Math.floor(Date.now() / 30_000) + salto);

test("o código bate com os exemplos da RFC 6238", () => {
  const segredo = Buffer.from("12345678901234567890");
  for (const [t, esperado] of [[59, "94287082"], [1111111109, "07081804"], [1234567890, "89005924"], [20000000000, "65353130"]] as const)
    assert.equal(codigo(segredo, Math.floor(t / 30), 8), esperado);
  assert.equal(base32(Buffer.from("foobar")), "MZXW6YTBOI");
  assert.deepEqual(de32(base32(segredo)), segredo);
});

test("criar a primeira conta fecha a leitura para quem só tem o token", async () => {
  assert.equal((await pedir("GET", "/api/projects", TOKEN)).status, 200);
  assert.equal((await pedir("POST", "/api/pessoas", TOKEN, { nome: "Ana", papel: "admin", senha: "curta" })).status, 400);
  assert.equal((await pedir("POST", "/api/pessoas", undefined, { nome: "Ana", papel: "admin", senha: SENHA })).status, 401);
  const ana = await pedir("POST", "/api/pessoas", TOKEN, { nome: "Ana", papel: "admin", senha: SENHA });
  assert.equal(ana.status, 201);
  assert.match(ana.corpo.endereco, /^otpauth:\/\/totp\//);
  assert.equal((await pedir("GET", "/api/projects", TOKEN)).status, 401);
  const lista = await pedir("GET", "/api/pessoas", TOKEN);
  assert.deepEqual(Object.keys(lista.corpo[0]).sort(), ["criada_em", "nome", "papel"]);

  const numeros = agora(ana.corpo.segredo);
  for (const errado of [{ nome: "Ana", senha: "outra senha comprida", codigo: numeros }, { nome: "Ana", senha: SENHA, codigo: "000000" }, { nome: "Bia", senha: SENHA, codigo: numeros }, { nome: 5 }, {}]) {
    const r = await pedir("POST", "/api/entrar", undefined, errado);
    assert.deepEqual([r.status, r.corpo.error], [401, "nome, senha ou código errado"]);
  }
  const entrou = await pedir("POST", "/api/entrar", undefined, { nome: " ana ", senha: SENHA, codigo: `${numeros.slice(0, 3)} ${numeros.slice(3)}` });
  assert.equal(entrou.status, 200);
  assert.equal((await pedir("POST", "/api/entrar", undefined, { nome: "Ana", senha: SENHA, codigo: numeros })).status, 401, "o mesmo código não serve duas vezes");
  const sessao = entrou.corpo.token;
  assert.deepEqual((await pedir("GET", "/api/eu", sessao)).corpo, { nome: "Ana", mudar: true });
  assert.equal((await pedir("GET", "/api/projects", sessao)).status, 200);
  assert.equal((await pedir("POST", "/api/pessoas", sessao, { nome: "X", senha: SENHA })).status, 403, "uma conta não cria outra");
  assert.equal((await pedir("GET", "/api/projects", sessao.slice(0, -2) + "AA")).status, 401);
  const [, conteudo, assinatura] = sessao.split("."), mudado = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(conteudo, "base64url").toString()), ate: 9e15 })).toString("base64url");
  assert.equal((await pedir("GET", "/api/projects", `s1.${mudado}.${assinatura}`)).status, 401);
});

test("quem só lê não muda nada, e quem saiu perde a sessão na hora", async () => {
  const bia = (await pedir("POST", "/api/pessoas", TOKEN, { nome: "Bia", senha: SENHA })).corpo;
  const { token } = (await pedir("POST", "/api/entrar", undefined, { nome: "Bia", senha: SENHA, codigo: agora(bia.segredo) })).corpo;
  assert.equal((await pedir("GET", "/api/projects", token)).status, 200);
  assert.equal((await pedir("POST", "/api/projects", token, { name: "Outro" })).status, 403);
  assert.equal((await pedir("DELETE", "/api/pessoas/Bia", token)).status, 403);
  assert.equal((await pedir("DELETE", "/api/pessoas/%E0%A4%A", TOKEN)).status, 400);
  assert.equal((await pedir("DELETE", "/api/pessoas/Bia", TOKEN)).status, 200);
  assert.equal((await pedir("DELETE", "/api/pessoas/Bia", TOKEN)).status, 404);
  assert.equal((await pedir("GET", "/api/projects", token)).status, 401);
});

test("a sessão vence, e o banco sozinho não entrega senha nem segundo fator", async () => {
  let relogio = Date.now();
  const outro = new Monitor(), p = new Portaria(cofreSqlite(outro.db), TOKEN, () => relogio), { segredo } = await p.criar({ nome: "Ana", senha: SENHA });
  const { token } = (await p.entrar({ nome: "Ana", senha: SENHA, codigo: codigo(de32(segredo), Math.floor(relogio / 30_000)) }))!;
  assert.ok(await p.quem(token));
  relogio += 13 * 3_600_000;
  assert.equal(await p.quem(token), null);
  assert.doesNotMatch(JSON.stringify(outro.db.prepare("SELECT * FROM pessoas").all()), new RegExp(`${segredo}|${SENHA}`));
});
