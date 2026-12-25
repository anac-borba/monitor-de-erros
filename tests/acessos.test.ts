import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { Acessos, BLOQUEIO, MAX_FALHAS, rede } from "../src/acessos.ts";
import { webhookSender } from "../src/alerts.ts";
import { assinar, conferir } from "../src/assinatura.ts";
import { createApp } from "../src/server.ts";
import { Monitor } from "../src/store.ts";

test("guarda só o começo do endereço", () => {
  assert.equal(rede("177.12.34.56"), "177.12.x.x");
  assert.equal(rede("::ffff:177.12.34.56"), "177.12.x.x");
  assert.equal(rede("2804:14c:5b:9::1"), "2804:14c:5b::x");
  assert.equal(rede(""), "desconhecida");
});

test("bloqueia quem erra o token, avisa uma vez e libera depois de 15 minutos", () => {
  let t = 1e12; const avisos: string[] = [];
  const a = new Acessos(new Monitor().db, (x) => avisos.push(x), () => t);
  for (let i = 0; i < MAX_FALHAS - 1; i++) a.recusou("1.2.3.4");
  assert.equal(a.espera("1.2.3.4"), 0);
  a.recusou("1.2.3.4"); a.recusou("1.2.3.4");
  assert.equal(a.espera("1.2.3.4"), 900);
  assert.equal(a.espera("5.6.7.8"), 0, "outro endereço não é afetado");
  assert.equal(avisos.length, 1);
  assert.ok(avisos[0]!.includes("1.2.x.x") && !avisos[0]!.includes("1.2.3.4"));
  t += BLOQUEIO + 1;
  assert.equal(a.espera("1.2.3.4"), 0);
});

test("acessos seguidos do mesmo lugar viram uma linha só", () => {
  let t = 1e12;
  const a = new Acessos(new Monitor().db, undefined, () => t);
  for (let i = 0; i < 5; i++) { a.entrou("1.2.3.4"); t += 60_000; }
  t += 2 * 3_600_000; a.entrou("1.2.3.4");
  assert.deepEqual((a.lista() as Array<{ vezes: number }>).map((x) => x.vezes), [1, 5]);
});

test("pelo servidor: abrir sem token não conta, errar conta, e a lista exige o token", async () => {
  const avisos: string[] = [];
  const srv = createApp(new Monitor(), { adminToken: "certo", onLock: (x) => avisos.push(x) }).listen(0);
  await once(srv, "listening");
  const pede = (caminho: string, token?: string) => fetch(`http://127.0.0.1:${(srv.address() as any).port}${caminho}`, { headers: token ? { "X-Admin-Token": token } : {} });
  for (let i = 0; i < 20; i++) assert.equal((await pede("/api/projects")).status, 401);
  assert.equal((await pede("/api/projects", "certo")).status, 200);
  assert.equal((await pede("/api/acessos")).status, 401);
  assert.deepEqual((await (await pede("/api/acessos", "certo")).json()).map((a: any) => a.tipo), ["entrou"]);
  for (let i = 0; i < MAX_FALHAS; i++) assert.equal((await pede("/api/projects", "errado")).status, 401);
  const r = await pede("/api/projects", "certo");
  assert.equal(r.status, 429, "bloqueado, nem o token certo passa deste endereço");
  assert.ok(Number(r.headers.get("retry-after")) > 800);
  assert.equal(avisos.length, 1);
  srv.closeAllConnections(); srv.close();
});

test("aviso assinado: confere o certo e recusa corpo mexido, segredo errado e reenvio antigo", async () => {
  const original = globalThis.fetch; let pedido: any;
  globalThis.fetch = (async (_: unknown, o: RequestInit) => { pedido = o; return new Response(); }) as typeof fetch;
  const alerta = { kind: "new", project: "P", issueId: 1, title: "Erro", culprit: "", release: null } as const;
  try {
    webhookSender("https://exemplo.com")(alerta);
    assert.equal(pedido.headers["X-Monitor-Signature"], undefined);
    webhookSender("https://exemplo.com", "", console.error, "segredo")(alerta);
  } finally { globalThis.fetch = original; }
  const h = pedido.headers["X-Monitor-Timestamp"], s = pedido.headers["X-Monitor-Signature"];
  assert.equal(conferir(pedido.body, h, s, "segredo"), true);
  assert.equal(conferir(pedido.body + " ", h, s, "segredo"), false);
  assert.equal(conferir(pedido.body, h, s, "outro"), false);
  assert.equal(conferir(pedido.body, undefined, undefined, "segredo"), false);
  const antigo = assinar("x", "segredo", Date.now() - 6 * 60_000);
  assert.equal(conferir("x", antigo["X-Monitor-Timestamp"], antigo["X-Monitor-Signature"], "segredo"), false);
});
