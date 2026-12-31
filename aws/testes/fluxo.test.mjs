import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { CreateTableCommand, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { CreateQueueCommand, DeleteMessageCommand, ReceiveMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { PutParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

const PORTA = 5599;
Object.assign(process.env, { AWS_ENDPOINT_URL: `http://127.0.0.1:${PORTA}`, AWS_REGION: "us-east-1", AWS_ACCESS_KEY_ID: "teste", AWS_SECRET_ACCESS_KEY: "teste",
  TABELA: "monitor-de-erros", PROJETOS: "Loja|https://loja.exemplo|chave-da-loja", ENDERECO: "https://monitor.exemplo" });

const avisos = [];
let discordForaDoAr = false;
const discord = createServer((req, res) => { let s = ""; req.on("data", (c) => (s += c)).on("end", () => { avisos.push({ texto: JSON.parse(s).text, assinatura: req.headers["x-monitor-signature"] }); if (discordForaDoAr) res.statusCode = 500; res.end(); }); });
let moto, sqs, receber, processar, painel, vigia, exportar;

before(async () => {
  moto = spawn("moto_server", ["-H", "127.0.0.1", "-p", String(PORTA)], { stdio: "ignore" });
  for (let i = 0; ; i++) {
    try { await fetch(`http://127.0.0.1:${PORTA}/moto-api/`); break; } catch { if (i > 80) throw new Error("moto não subiu"); await new Promise((r) => setTimeout(r, 250)); }
  }
  await new Promise((r) => discord.listen(0, "127.0.0.1", r));
  await new DynamoDBClient({}).send(new CreateTableCommand({ TableName: "monitor-de-erros", BillingMode: "PAY_PER_REQUEST",
    AttributeDefinitions: [["pk", "S"], ["sk", "S"], ["gpk", "S"], ["gsk", "N"]].map(([AttributeName, AttributeType]) => ({ AttributeName, AttributeType })),
    KeySchema: [{ AttributeName: "pk", KeyType: "HASH" }, { AttributeName: "sk", KeyType: "RANGE" }],
    GlobalSecondaryIndexes: [{ IndexName: "por-situacao", Projection: { ProjectionType: "ALL" }, KeySchema: [{ AttributeName: "gpk", KeyType: "HASH" }, { AttributeName: "gsk", KeyType: "RANGE" }] }] }));
  sqs = new SQSClient({});
  process.env.FILA = (await sqs.send(new CreateQueueCommand({ QueueName: "monitor.fifo", Attributes: { FifoQueue: "true" } }))).QueueUrl;
  const ssm = new SSMClient({});
  for (const [n, v] of Object.entries({ sal: "sal-de-teste", token: "segredo-do-painel", webhook: `http://127.0.0.1:${discord.address().port}`, "segredo-avisos": "assina" }))
    await ssm.send(new PutParameterCommand({ Name: `/monitor-de-erros/${n}`, Value: v, Type: "SecureString" }));
  receber = (await import("../dist/receber/index.mjs")).handler;
  processar = (await import("../dist/processar/index.mjs")).handler;
  painel = (await import("../dist/painel/index.mjs")).handler;
  vigia = (await import("../dist/vigia/index.mjs")).handler;
  exportar = (await import("../dist/exportar/index.mjs")).handler;
});
after(() => { moto.kill(); discord.close(); });

const pedido = (method, url, { corpo, ip = "10.0.0.1", headers = {} } = {}) => {
  const [rawPath, rawQueryString = ""] = url.split("?");
  return { rawPath, rawQueryString, headers, body: corpo && JSON.stringify(corpo), requestContext: { http: { method, sourceIp: ip } } };
};
const enviar = (corpo, opcoes) => receber(pedido("POST", "/api/chave-da-loja/events", { corpo, ...opcoes }));
const admin = async (method, url, corpo) => { const r = await painel(pedido(method, url, { corpo, headers: { "x-admin-token": "segredo-do-painel" } })); return { status: r.statusCode, corpo: JSON.parse(r.body) }; };
async function esvaziar(repetir = false) {
  for (;;) {
    const { Messages = [] } = await sqs.send(new ReceiveMessageCommand({ QueueUrl: process.env.FILA, MaxNumberOfMessages: 10 }));
    if (!Messages.length) return;
    const lote = { Records: Messages.map((m) => ({ messageId: m.MessageId, body: m.Body })) };
    assert.deepEqual(await processar(lote), { batchItemFailures: [] });
    if (repetir) await processar(lote);
    for (const m of Messages) await sqs.send(new DeleteMessageCommand({ QueueUrl: process.env.FILA, ReceiptHandle: m.ReceiptHandle }));
  }
}
const erro = (extra = {}) => ({ type: "TypeError", message: "x de maria@exemplo.com é nulo", stack: "TypeError: x\n    at pagar (https://loja.exemplo/app.js:10:5)", release: "1.0.0", user: "maria", ...extra });
const problemas = async (status = "unresolved") => { const id = (await admin("GET", "/api/projects")).corpo[0].id; return (await admin("GET", `/api/projects/${id}/issues?status=${status}`)).corpo; };

test("recebe, agrupa, conta pessoas, apaga dados pessoais e avisa uma vez", async () => {
  const r = await enviar(erro());
  assert.equal(r.statusCode, 202);
  await enviar(erro({ user: "joão" }));
  await enviar(erro());
  await esvaziar();
  const [p, ...resto] = await problemas();
  assert.equal(resto.length, 0);
  assert.deepEqual([p.id, p.count, p.users, p.hours.at(-1)], [JSON.parse(r.body).id, 3, 2, 3]);
  assert.match(p.message, /\[e-mail\]/);
  assert.equal(avisos.length, 1);
  assert.match(avisos[0].texto, /Erro novo.*Loja/);
  assert.match(avisos[0].texto, new RegExp(`https://monitor.exemplo/#problema-${p.id}`));
  assert.match(avisos[0].assinatura, /^sha256=/);
  const { corpo } = await admin("GET", `/api/issues/${p.id}`);
  assert.equal(corpo.events.length, 3);
  assert.equal(corpo.events[0].frames[0].fn, "pagar");
  assert.doesNotMatch(JSON.stringify(corpo), /maria/);
});

test("mensagem entregue duas vezes conta uma vez só", async () => {
  await enviar(erro({ type: "Repetido" }));
  await esvaziar(true);
  assert.equal((await problemas()).find((p) => p.type === "Repetido").count, 1);
});

test("erro resolvido só volta numa versão diferente", async () => {
  const { id } = (await problemas()).find((p) => p.type === "TypeError");
  assert.equal((await admin("POST", `/api/issues/${id}/resolve`)).status, 200);
  await enviar(erro());
  await esvaziar();
  assert.equal((await problemas("resolved"))[0].id, id);
  avisos.length = 0;
  await enviar(erro({ release: "1.1.0" }));
  await esvaziar();
  assert.equal((await problemas()).find((p) => p.id === id).regressed, true);
  assert.match(avisos[0].texto, /Voltou/);
});

test("guarda os últimos 100 eventos, com a contagem certa, e avisa o pico uma vez", async () => {
  avisos.length = 0;
  for (let i = 0; i < 110; i++) await enviar(erro({ type: "Pico", release: `v${i}`, user: undefined }), { ip: `10.1.0.${i}` });
  await esvaziar();
  const p = (await problemas()).find((x) => x.type === "Pico");
  const { corpo } = await admin("GET", `/api/issues/${p.id}`);
  assert.equal(p.count, 110);
  assert.equal(corpo.events[0].release, "v109");
  assert.equal(corpo.browsers[0].n, 100);
  assert.equal(avisos.filter((a) => /Pico de ocorrências/.test(a.texto)).length, 1);
});

test("falha no meio do lote devolve o resto para a fila, na ordem", async () => {
  const r = await processar({ Records: [{ messageId: "a", body: "{" }, { messageId: "b", body: "{}" }] });
  assert.deepEqual(r.batchItemFailures.map((x) => x.itemIdentifier), ["a", "b"]);
});

test("recusa entrada inválida e responde à verificação do navegador", async () => {
  assert.equal((await receber(pedido("OPTIONS", "/api/chave-da-loja/events"))).statusCode, 204);
  assert.equal((await receber(pedido("POST", "/api/nao-existe/events", { corpo: erro(), ip: "10.2.0.1" }))).statusCode, 404);
  assert.equal((await enviar({ stack: "x" }, { ip: "10.2.0.2" })).statusCode, 400);
});

test("aceita todos os sites da lista, cada um uma vez só, e só do endereço deles", async () => {
  const { PROJETOS } = await import("../src/projetos.ts"), nomes = (await admin("GET", "/api/projects")).corpo;
  assert.equal(new Set(PROJETOS.map(([, chave]) => chave)).size, PROJETOS.length);
  for (const [nome, chave] of PROJETOS) {
    assert.equal(nomes.filter((p) => p.key === chave).length, 1, nome);
    assert.equal((await receber(pedido("POST", `/api/${chave}/events`, { corpo: { stack: "x" }, ip: "10.5.0.1" }))).statusCode, 400, nome);
  }
});

test("a exportação leva contagens e datas, sem mensagem, endereço nem código", async () => {
  const mandar = (corpo) => receber(pedido("POST", "/api/espiral/events", { corpo, ip: "10.6.0.1" }));
  await mandar(erro({ message: "segredo da maria", url: "https://anac-borba.github.io/Espiral/?q=particular" }));
  await mandar(erro({ message: "segredo da maria" }));
  await mandar(erro({ type: "joana@exemplo.com caiu" }));
  await esvaziar();
  const r = await exportar(), daEspiral = r.erros.filter((e) => e.site === "espiral");
  assert.deepEqual(daEspiral.map((e) => [e.tipo, e.vezes, e.situacao]).sort(), [["Outro", 1, "aberto"], ["TypeError", 2, "aberto"]]);
  assert.equal(r.projetos.find((p) => p.site === "espiral").erros, 2);
  assert.equal(r.projetos.find((p) => p.site === "kv-raft-demo").erros, 0);
  assert.doesNotMatch(JSON.stringify(r), /segredo|maria|joana|particular|pagar|app\.js/);
});

test("mostra o código original, com o mapa que o próprio site publica", async () => {
  const { build } = await import("esbuild");
  const original = globalThis.fetch, pedidos = [];
  const fonte = "export function cobrar(pedido) {\n  const total = pedido.itens.length;\n  return total;\n}\nglobalThis.cobrar = cobrar;\n";
  const { outputFiles } = await build({ stdin: { contents: fonte, sourcefile: "src/cobrar.ts", loader: "ts" }, bundle: true, minify: true, sourcemap: true, write: false, outfile: "app.js" });
  const [mapa, codigo] = outputFiles.map((f) => f.text), col = codigo.indexOf(".length") + 2;
  globalThis.fetch = async (url, opcoes) => {
    const u = String(url);
    if (u.startsWith("http://127.0.0.1")) return original(url, opcoes);
    pedidos.push(u);
    if (u === "https://loja.exemplo/app.min.js.map") return new Response(mapa);
    if (u === "https://loja.exemplo/solto.js") return new Response("const a = 1;\nfunction abrir() {\n  falhar();\n}\n");
    return new Response("", { status: 404 });
  };
  const ver = async (type, stack) => {
    await enviar(erro({ type, stack }), { ip: "10.7.0.1" });
    await esvaziar();
    const p = (await problemas()).find((x) => x.type === type);
    return { culprit: p.culprit, frame: (await admin("GET", `/api/issues/${p.id}`)).corpo.events[0].frames[0] };
  };
  try {
    const comprimido = await ver("Comprimido", `TypeError: x\n    at o (https://loja.exemplo/app.min.js?v=2:1:${col})`);
    assert.deepEqual([comprimido.frame.file, comprimido.frame.line], ["src/cobrar.ts", 2]);
    assert.match(comprimido.frame.context.find((l) => l.n === 2).text, /pedido\.itens\.length/);
    assert.match(comprimido.culprit, /src\/cobrar\.ts/);
    const solto = await ver("Solto", "TypeError: x\n    at abrir (https://loja.exemplo/solto.js:3:3)");
    assert.equal(solto.frame.context.find((l) => l.n === 3).text, "  falhar();");
    pedidos.length = 0;
    const deFora = await ver("DeFora", "TypeError: x\n    at y (https://169.254.169.254/latest.js:1:1)\n    at z (https://loja.exemplo.mau.site/app.js:1:1)\n    at w (https://a@loja.exemplo/app.js:1:1)");
    assert.equal(deFora.frame.context, undefined);
    assert.deepEqual(pedidos, []);
  } finally { globalThis.fetch = original; }
});

test("limita os envios por projeto", async () => {
  let r;
  for (let i = 0; i < 130; i++) r = await enviar({ stack: "x" }, { ip: `10.3.0.${i}` });
  assert.equal(r.statusCode, 429);
});

test("painel: página com CSP, projeto novo, token e bloqueio por tentativas", async () => {
  const pagina = await painel(pedido("GET", "/"));
  assert.match(pagina.headers["Content-Security-Policy"], /script-src 'sha256-/);
  assert.match((await painel(pedido("GET", "/sdk.js"))).body, /Monitor/);
  const novo = await admin("POST", "/api/projects", { name: "Blog", origin: "https://blog.exemplo" });
  assert.equal(novo.status, 201);
  assert.equal((await receber(pedido("POST", `/api/${novo.corpo.key}/events`, { corpo: erro(), ip: "10.4.0.1" }))).statusCode, 202);
  assert.equal((await admin("POST", "/api/projects", { name: "x", origin: "javascript:1" })).status, 400);
  assert.equal((await painel(pedido("GET", "/api/projects"))).statusCode, 401);
  const errar = () => painel(pedido("GET", "/api/projects", { ip: "10.9.9.9", headers: { "x-admin-token": "errado" } }));
  for (let i = 0; i < 10; i++) assert.equal((await errar()).statusCode, 401);
  assert.equal((await errar()).statusCode, 429);
  assert.ok(avisos.some((a) => /Tentativa de entrar/.test(a.texto)));
  const acessos = (await admin("GET", "/api/acessos")).corpo;
  assert.ok(acessos.some((a) => a.tipo === "bloqueado" && a.rede === "10.9.x.x"));
  assert.doesNotMatch(JSON.stringify(acessos), /10\.9\.9\.9/);
});

test("velocidade: guarda só faixas por dia e aparece na página de situação com visitas suficientes", async () => {
  const { DynamoDBDocumentClient, QueryCommand } = await import("@aws-sdk/lib-dynamodb");
  const mandar = (corpo, i = 0) => receber(pedido("POST", "/api/espiral/events", { corpo: { kind: "velocidade", ...corpo }, ip: `10.8.0.${i}`, headers: { "user-agent": "Mozilla/5.0" } }));
  assert.equal((await mandar({ lcp: "rápido", inp: -1, cls: 1e9 })).statusCode, 400);
  for (let i = 0; i < 40; i++) assert.equal((await mandar({ lcp: i < 32 ? 1200 : 5000, cls: 0, nome: "maria" }, i)).statusCode, 202);
  await esvaziar(true);
  const { id } = (await admin("GET", "/api/projects")).corpo.find((p) => p.key === "espiral");
  const { Items } = await DynamoDBDocumentClient.from(new DynamoDBClient({})).send(new QueryCommand({ TableName: "monitor-de-erros", KeyConditionExpression: "pk = :p", ExpressionAttributeValues: { ":p": `V#${id}` } }));
  assert.equal(Items.length, 1);
  assert.deepEqual(Object.values(Items[0]).filter((v) => v === 40 || v === 32 || v === 8).sort(), [32, 40, 8]);
  assert.doesNotMatch(JSON.stringify(Items), /maria|Mozilla|10\.8/);
});

test("vigia: avisa quando quebra e quando volta, uma vez cada, e ignora o que não respondeu", async () => {
  const original = globalThis.fetch, fora = new Set(), falhando = new Set(), mudos = new Set();
  let pedidos = 0;
  globalThis.fetch = async (url, opcoes) => {
    const u = String(url);
    if (u.startsWith("http://127.0.0.1")) return original(url, opcoes);
    if (u.includes("/badge.svg")) {
      if ([...mudos].some((m) => u.includes(m))) return new Response("", { status: 503 });
      return new Response(`<svg><title>Testes - ${[...falhando].some((f) => u.includes(f)) ? "failing" : "passing"}</title></svg>`);
    }
    if ([...fora].some((f) => u.endsWith(f))) { pedidos++; return new Response("", { status: 404 }); }
    return new Response("ok");
  };
  const rodar = async () => { avisos.length = 0; const r = await vigia({ pausa: 1 }); return { ...r, textos: avisos.map((a) => a.texto).join("\n") }; };
  try {
    assert.equal((await rodar()).textos, "");
    fora.add("/kv-raft/"); falhando.add("/cora/actions/workflows/ci.yml");
    const quebrou = await rodar();
    assert.match(quebrou.textos, /Site fora do ar:\*\* KV Raft/);
    assert.match(quebrou.textos, /Falhou no GitHub:\*\* cora, ci/);
    assert.equal(pedidos, 3);
    assert.ok(avisos.every((a) => a.assinatura));
    assert.equal((await rodar()).textos, "");
    mudos.add("/cora/actions/workflows/ci.yml");
    assert.deepEqual((await rodar()).falhando.sort(), ["fluxo cora/ci", "site KV Raft"]);
    mudos.clear(); falhando.clear(); fora.clear();
    const voltou = await rodar();
    assert.match(voltou.textos, /Voltou ao normal:\*\* KV Raft/);
    assert.match(voltou.textos, /Voltou ao normal:\*\* cora, ci/);
    assert.deepEqual(voltou.falhando, []);
    avisos.length = 0;
    assert.equal((await vigia({ pausa: 1, teste: true })).aviso, "enviado");
    assert.match(avisos[0].texto, /Vigia ligado:\*\* 88 itens conferidos, 0 com problema/);
  } finally { globalThis.fetch = original; }
});

test("situação: página aberta, sem token, com o histórico e a velocidade", async () => {
  const pagina = await painel(pedido("GET", "/situacao"));
  assert.equal(pagina.statusCode, 200);
  assert.match(pagina.headers["Content-Security-Policy"], /script-src 'sha256-/);
  const r = await painel(pedido("GET", "/situacao.json")), { sites } = JSON.parse(r.body);
  assert.equal(sites.length, 16);
  const kv = sites.find((s) => s.nome === "KV Raft"), espiral = sites.find((s) => s.nome === "Espiral");
  assert.equal(kv.historico.length, 90);
  assert.ok(kv.no_ar > 0 && kv.no_ar < 100 && kv.historico.at(-1) < 100);
  assert.deepEqual([kv.fora_desde, espiral.no_ar], [null, 100]);
  assert.equal(espiral.velocidade.lcp.visitas, 40);
  assert.ok(espiral.velocidade.lcp.valor >= 1200 && espiral.velocidade.lcp.valor < 1320, String(espiral.velocidade.lcp.valor));
  assert.deepEqual(kv.velocidade, {});
  assert.doesNotMatch(r.body, /cora, ci|token|TypeError/);
});

test("aviso que não chegou ao Discord sai na próxima hora, uma vez só", async () => {
  avisos.length = 0; discordForaDoAr = true;
  await enviar(erro({ type: "SemAviso" }), { ip: "10.12.0.1" });
  await esvaziar();
  discordForaDoAr = false; avisos.length = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async (url, opcoes) => String(url).startsWith("http://127.0.0.1") ? original(url, opcoes) : new Response("<title>Testes - passing</title>");
  try {
    assert.equal((await vigia({ pausa: 1 })).reenviados, 0, "espera cinco minutos, para não competir com quem processa");
    const r = await vigia({ pausa: 1, agora: Date.now() + 10 * 60_000 });
    assert.equal(r.reenviados, 1);
    assert.equal(avisos.filter((a) => /SemAviso/.test(a.texto)).length, 1);
    assert.equal((await vigia({ pausa: 1, agora: Date.now() + 20 * 60_000 })).reenviados, 0);
  } finally { globalThis.fetch = original; }
});

test("se a função cair depois de gravar, a segunda tentativa ainda avisa", async () => {
  avisos.length = 0; discordForaDoAr = true;
  await enviar(erro({ type: "Caiu" }), { ip: "10.12.0.2" });
  const { Messages } = await sqs.send(new ReceiveMessageCommand({ QueueUrl: process.env.FILA, MaxNumberOfMessages: 1 }));
  const lote = { Records: Messages.map((m) => ({ messageId: m.MessageId, body: m.Body })) };
  await processar(lote);
  discordForaDoAr = false; avisos.length = 0;
  await processar(lote);
  await processar(lote);
  assert.equal(avisos.length, 1);
  assert.equal((await problemas()).find((p) => p.type === "Caiu").count, 1);
  await sqs.send(new DeleteMessageCommand({ QueueUrl: process.env.FILA, ReceiptHandle: Messages[0].ReceiptHandle }));
});

test("resumo da semana: sai na segunda, uma vez, com o que mudou desde o anterior", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, opcoes) => String(url).startsWith("http://127.0.0.1") ? original(url, opcoes) : new Response("<title>Testes - passing</title>");
  const segunda = new Date(Date.now() + 86_400_000); segunda.setUTCHours(13, 0, 0, 0);
  while (segunda.getUTCDay() !== 1) segunda.setUTCDate(segunda.getUTCDate() + 1);
  const resumos = () => avisos.filter((a) => /Resumo da semana/.test(a.texto)).map((a) => a.texto);
  try {
    avisos.length = 0;
    await vigia({ pausa: 1, agora: segunda - 3 * 3_600_000 });
    assert.equal(resumos().length, 0, "ainda não são 9h em Brasília");
    await vigia({ pausa: 1, agora: +segunda });
    await vigia({ pausa: 1, agora: +segunda + 3_600_000 });
    assert.equal(resumos().length, 1);
    assert.match(resumos()[0], /Novos:.*Loja/);
    assert.match(resumos()[0], /No ar:\*\* KV Raft em \d/);
    assert.doesNotMatch(resumos()[0], /maria|NaN|undefined/);
    avisos.length = 0;
    for (let i = 0; i < 3; i++) await enviar(erro({ type: "Repetido" }), { ip: `10.13.0.${i}` });
    await esvaziar();
    avisos.length = 0;
    await vigia({ pausa: 1, agora: +segunda + 7 * 86_400_000 });
    assert.match(resumos()[0], /\*\*Erros:\*\* 3 ocorrências\. Loja teve 3/);
  } finally { globalThis.fetch = original; }
});

test("painel com contas: o token sozinho deixa de ler", async () => {
  const { codigo } = await import("../../src/pessoas.ts");
  const nova = await admin("POST", "/api/pessoas", { nome: "Ana", papel: "leitura", senha: "uma senha comprida" });
  assert.equal(nova.status, 201);
  assert.equal((await admin("GET", "/api/projects")).status, 401);
  const L = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", segredo = Buffer.from([...nova.corpo.segredo].map((c) => L.indexOf(c).toString(2).padStart(5, "0")).join("").match(/.{8}/g).map((b) => parseInt(b, 2)));
  const corpo = { nome: "ana", senha: "uma senha comprida", codigo: codigo(segredo, Math.floor(Date.now() / 30_000)) };
  const entrar = () => painel(pedido("POST", "/api/entrar", { corpo, ip: "10.14.0.1" }));
  const r = await entrar(), { token } = JSON.parse(r.body);
  assert.equal(r.statusCode, 200);
  assert.equal((await entrar()).statusCode, 401, "código repetido");
  const como = async (metodo, url, c) => (await painel(pedido(metodo, url, { corpo: c, ip: "10.14.0.2", headers: { "x-admin-token": token } }))).statusCode;
  assert.equal(await como("GET", "/api/projects"), 200);
  assert.equal(await como("POST", "/api/projects", { name: "x" }), 403);
  assert.equal((await admin("DELETE", "/api/pessoas/Ana")).status, 200);
  assert.equal(await como("GET", "/api/projects"), 401);
});
