import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createApp } from "../src/server.ts";
import { Monitor } from "../src/store.ts";

async function start(opts = {}) {
  const mon = new Monitor();
  const { key } = mon.createProject("Loja", "https://a.com", "chave-teste");
  const srv = createApp(mon, { adminToken: "admin", perMinute: 5, ...opts }).listen(0);
  await once(srv, "listening");
  const base = `http://127.0.0.1:${(srv.address() as any).port}`;
  return { mon, key, base, close: () => { srv.closeAllConnections(); srv.close(); } };
}

test("recebe evento de qualquer site, com CORS e sem pré-verificação", async () => {
  const s = await start();
  const r = await fetch(`${s.base}/api/${s.key}/events`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ message: "falhou", stack: "" }) });
  assert.equal(r.status, 202);
  assert.equal(r.headers.get("access-control-allow-origin"), "*");
  s.close();
});

test("recusa chave errada, JSON inválido, evento sem mensagem e evento grande demais", async () => {
  const s = await start();
  const post = (key: string, body: string) => fetch(`${s.base}/api/${key}/events`, { method: "POST", body });
  assert.equal((await post("nao-existe", "{}")).status, 404);
  assert.equal((await post(s.key, "{quebrado")).status, 400);
  assert.equal((await post(s.key, JSON.stringify({ stack: "x" }))).status, 400);
  assert.equal((await post(s.key, JSON.stringify({ message: "x".repeat(70_000) }))).status, 413);
  s.close();
});

test("limita envios em excesso", async () => {
  const s = await start();
  const codes = [];
  for (let k = 0; k < 7; k++) codes.push((await fetch(`${s.base}/api/${s.key}/events`, { method: "POST", body: JSON.stringify({ message: "x" + k }) })).status);
  assert.deepEqual(codes.slice(-2), [429, 429]);
  s.close();
});

test("painel exige o token de administração", async () => {
  const s = await start();
  assert.equal((await fetch(`${s.base}/api/projects`)).status, 401);
  const r = await fetch(`${s.base}/api/projects`, { headers: { "X-Admin-Token": "admin" } });
  assert.equal(r.status, 200);
  assert.equal((await r.json())[0].name, "Loja");
  assert.equal((await fetch(`${s.base}/demo`)).status, 404, "página de teste só existe no modo demonstração");
  s.close();
});

test("não deixa furar o limite por IP trocando o X-Forwarded-For", async () => {
  const s = await start();
  const chaves = [s.key, s.mon.createProject("B", "https://b.com", "chave-b").key, s.mon.createProject("C", "https://c.com", "chave-c").key];
  const enviar = (key: string, k: number) => fetch(`${s.base}/api/${key}/events`, {
    method: "POST", headers: { "X-Forwarded-For": `10.0.0.${k}` }, body: JSON.stringify({ message: "x" + k }),
  });
  for (let k = 0; k < 10; k++) assert.equal((await enviar(chaves[k < 5 ? 0 : 1]!, k)).status, 202);
  // Mesmo com outro "IP" no cabeçalho, a conexão é a mesma e o limite de 10 por IP vale.
  assert.equal((await enviar(chaves[2]!, 99)).status, 429);
  s.close();
});

test("responde à verificação de saúde sem token", async () => {
  const s = await start();
  const r = await fetch(`${s.base}/healthz`);
  assert.equal(r.status, 200);
  s.close();
});
