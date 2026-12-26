import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { afterEach } from "node:test";
import { build } from "esbuild";
import exemplo from "../src/exemplo.json" with { type: "json" };
import { webhookSender } from "../src/alerts.ts";
import { RateLimiter } from "../src/ratelimit.ts";
import { createApp } from "../src/server.ts";
import { decodeVlq, SourceMap } from "../src/sourcemap.ts";
import { Monitor, type Alert } from "../src/store.ts";

const MIN = 60_000, DAY = 24 * 60 * MIN;
const MAPA = JSON.stringify(exemplo.map);

const abertos: (() => void)[] = [];
afterEach(() => abertos.splice(0).forEach((fechar) => fechar()));

async function start(mon = new Monitor()) {
  const srv = createApp(mon, { adminToken: "admin" }).listen(0);
  abertos.push(() => { srv.closeAllConnections(); srv.close(); });
  await once(srv, "listening");
  const port = (srv.address() as { port: number }).port;
  return { mon, port, base: `http://127.0.0.1:${port}`, close: () => { srv.closeAllConnections(); srv.close(); } };
}

const cru = (port: number, linha: string) => new Promise<string>((ok, fail) => {
  const s = connect(port, "127.0.0.1", () => s.write(`${linha}\r\nHost: x\r\nConnection: close\r\n\r\n`));
  let texto = "";
  s.on("data", (d) => (texto += d)).on("end", () => ok(texto)).on("error", fail);
});

test("endereços malformados recebem 404 e não derrubam o servidor", async () => {
  const s = await start();
  for (const alvo of ["//", "///x", "/%", "/%ff%00", "/\\\\", "http://[", "/?%%%", "*"]) assert.match(await cru(s.port, `GET ${alvo} HTTP/1.1`), /^HTTP\/1\.1 [24]0\d/, alvo);
  assert.equal((await fetch(`${s.base}/healthz`)).status, 200);
  s.close();
});

test("a API de projetos explica o que está errado em vez de responder 500", async () => {
  const s = await start();
  const criar = (body: string) => fetch(`${s.base}/api/projects`, { method: "POST", headers: { "x-admin-token": "admin" }, body });
  for (const corpo of ["", "{quebrado", "null", "{}", '{"name":"  "}', '{"name":"A","origin":"javascript:alert(1)"}']) assert.equal((await criar(corpo)).status, 400, corpo);
  assert.equal((await criar('{"name":"A","origin":"https://a.com"}')).status, 201);
  s.close();
});

test("o painel só executa os próprios scripts", async () => {
  const s = await start();
  const politica = (await fetch(s.base)).headers.get("content-security-policy") ?? "";
  assert.match(politica, /script-src 'sha256-[^']+';/);
  assert.match(politica, /frame-ancestors 'none'/);
  assert.doesNotMatch(politica.match(/script-src[^;]*/)![0], /unsafe/);
  s.close();
});

test("VLQ: valores conhecidos, negativos e com continuação", () => {
  assert.deepEqual(decodeVlq("AAAA"), [0, 0, 0, 0]);
  assert.deepEqual(decodeVlq("CDgB"), [1, -1, 16]);
  assert.throws(() => decodeVlq("g"), /cortado/);
  assert.throws(() => decodeVlq("A*"), /corrompido/);
});

test("source map feito pelo esbuild leva cada palavra do arquivo final à mesma palavra do original", async () => {
  const original = Array.from({ length: 40 }, (_, i) => `export function funcao${i}(valor${i}) {\n  return globalThis.marca${i}(valor${i});\n}`).join("\n\n");
  const r = await build({ stdin: { contents: original, sourcefile: "src/muitas.js" }, minify: true, format: "esm", sourcemap: "external", outfile: "x.js", write: false });
  const codigo = r.outputFiles.find((f) => f.path.endsWith(".js"))!.text.split("\n"), mapa = new SourceMap(r.outputFiles.find((f) => f.path.endsWith(".map"))!.text);
  const linhas = original.split("\n");
  for (let i = 0; i < 40; i++) {
    const linha = codigo.findIndex((l) => l.includes(`marca${i}(`)), col = codigo[linha]!.indexOf(`marca${i}(`);
    const o = mapa.find(linha + 1, col + 1)!;
    assert.equal(o.file, "src/muitas.js");
    assert.ok(linhas[o.line - 1]!.slice(o.col - 1).startsWith(`marca${i}(`), `marca${i}`);
  }
});

test("com o source map enviado, o erro minificado mostra arquivo, linha, função e código originais", () => {
  const mon = new Monitor();
  const { id, key } = mon.createProject("Loja", "https://loja.exemplo");
  mon.addSourceMap(id, "1.4.0", exemplo.file, MAPA);
  const { issueId } = mon.ingest(key, { type: "TypeError", message: "x", stack: exemplo.stack, release: "1.4.0" });
  const d = mon.issue(issueId)!, f = d.events[0].frames[0];
  assert.equal(f.fn, "somaCarrinho");
  assert.equal(f.file, "exemplos/loja/carrinho.ts");
  assert.equal(f.line, 6);
  assert.match(f.context.find((l: { n: number }) => l.n === 6).text, /item\.produto!\.preco/);
  assert.equal(d.issue.culprit, "somaCarrinho em exemplos/loja/carrinho.ts");
});

test("sem mapa da versão, o stack continua como veio", () => {
  const mon = new Monitor();
  const { id, key } = mon.createProject("Loja", "https://loja.exemplo");
  mon.addSourceMap(id, "1.4.0", exemplo.file, MAPA);
  const f = mon.issue(mon.ingest(key, { message: "x", stack: exemplo.stack, release: "2.0.0" }).issueId)!.events[0].frames[0];
  assert.match(f.file, /app\.4f2a91c3\.js$/);
});

test("recusa mapa inválido e guarda só as 10 versões mais novas", () => {
  const mon = new Monitor();
  const { id } = mon.createProject("Loja");
  for (const ruim of ["", "{}", '{"version":2,"sources":[],"mappings":""}', '{"version":3,"sources":["a"],"mappings":"A*"}']) assert.throws(() => mon.addSourceMap(id, "1", "a.js", ruim), /source map inválido/);
  assert.throws(() => mon.addSourceMap(id, "", "a.js", MAPA), /informe a versão/);
  assert.throws(() => mon.addSourceMap(99, "1", "a.js", MAPA), /não encontrado/);
  for (let v = 1; v <= 13; v++) mon.addSourceMap(id, `1.${v}`, "a.js", MAPA);
  const versoes = (mon.sourceMaps(id) as Array<{ release: string }>).map((x) => x.release);
  assert.equal(versoes.length, 10);
  assert.equal(versoes[0], "1.13");
});

test("enviar o mapa exige o token e aceita arquivos maiores que um evento", async () => {
  const s = await start();
  const { id } = s.mon.createProject("Loja");
  const grande = JSON.stringify({ ...exemplo.map, extra: "x".repeat(300_000) });
  const enviar = (token: string, corpo: string) => fetch(`${s.base}/api/projects/${id}/sourcemaps?release=1.4.0&file=/a.js`, { method: "POST", headers: { "x-admin-token": token }, body: corpo });
  assert.equal((await enviar("errado", grande)).status, 401);
  assert.equal((await enviar("admin", "{}")).status, 400);
  assert.equal((await enviar("admin", grande)).status, 201);
  s.close();
});

test("reiniciar o servidor não repete o alerta de pico nem conta a mesma pessoa duas vezes", () => {
  const arquivo = join(mkdtempSync(join(tmpdir(), "monitor-")), "m.db");
  const avisos: Alert[] = [];
  let agora = 1_000_000_000;
  const abrir = () => new Monitor(arquivo, (a) => avisos.push(a), () => agora);
  let mon = abrir();
  const { key } = mon.createProject("Loja");
  const erro = () => mon.ingest(key, { message: "caiu", user: "ana" }).issueId;
  for (let i = 0; i < 49; i++) erro();
  mon.db.close(); mon = abrir();
  const issue = erro();
  assert.deepEqual(avisos.map((a) => a.kind), ["new", "spike"]);
  mon.db.close(); mon = abrir();
  erro();
  assert.equal(avisos.length, 2);
  assert.equal(mon.issue(issue)!.issue.users, 1);
  agora += 31 * MIN;
  for (let i = 0; i < 50; i++) erro();
  assert.equal(avisos.length, 3);
  mon.db.close();
});

test("apaga o que ficou parado além do prazo e mantém o resto", () => {
  let agora = 1000 * DAY;
  const mon = new Monitor(":memory:", () => {}, () => agora);
  const { key, id } = mon.createProject("Loja");
  const velho = mon.ingest(key, { message: "antigo", user: "a" }).issueId;
  agora += 100 * DAY;
  const novo = mon.ingest(key, { message: "recente", user: "b" }).issueId;
  assert.equal(mon.prune(90), 1);
  assert.equal(mon.issue(velho), null);
  assert.equal(mon.issues(id).length, 1);
  assert.ok(mon.issue(novo));
  for (const t of ["events", "issue_users"]) assert.equal((mon.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n, 1);
});

test("buscar por % ou _ procura o próprio símbolo", () => {
  const mon = new Monitor();
  const { key, id } = mon.createProject("Loja");
  mon.ingest(key, { message: "desconto de 50% inválido", type: "A" });
  mon.ingest(key, { message: "outro erro", type: "B" });
  assert.equal(mon.issues(id, "unresolved", "%").length, 1);
  assert.equal(mon.issues(id, "unresolved", "_").length, 0);
});

test("uma mensagem de erro com @everyone não marca ninguém no Discord", async () => {
  const original = globalThis.fetch;
  let corpo = "";
  globalThis.fetch = (async (_: unknown, o: RequestInit) => { corpo = String(o.body); return new Response(); }) as typeof fetch;
  try { webhookSender("https://exemplo.com")({ kind: "new", project: "P", issueId: 1, title: "@everyone", culprit: "", release: null }); } finally { globalThis.fetch = original; }
  assert.deepEqual(JSON.parse(corpo).allowed_mentions, { parse: [] });
});

test("encher o limitador de chaves novas não devolve crédito a quem já passou do limite", () => {
  let t = 0;
  const r = new RateLimiter(1, 1, () => t);
  for (let i = 0; i < 9999; i++) r.take("x" + i);
  assert.ok(r.take("insistente"));
  for (let i = 0; i < 500; i++) r.take("y" + i);
  assert.equal(r.take("insistente"), false);
});

test("rastro com item nulo não derruba o envio, e usuário em objeto não vira a mesma pessoa", () => {
  const mon = new Monitor(":memory:"), { key } = mon.createProject("x");
  const enviar = (extra: object) => mon.ingest(key, { message: "Falhou", ...extra } as any).issueId;
  const id = enviar({ breadcrumbs: [null, "solto", { kind: "clique", text: "ok" }], tags: { a: null }, stack: null, user: { id: 1 } });
  enviar({ user: { id: 2 } });
  enviar({ user: { id: 2 } });
  enviar({ user: "" });
  const { issue, events } = mon.issue(id)!;
  assert.equal(issue.count, 4);
  assert.equal(issue.users, 2);
  assert.equal(events.at(-1).breadcrumbs.length, 1);
});
