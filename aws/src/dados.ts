import { createHash, randomBytes } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand, type QueryCommandInput } from "@aws-sdk/lib-dynamodb";
import { rede, type Tipo } from "../../src/acessos.ts";
import type { PreparedEvent } from "../../src/evento.ts";
import type { Alert } from "../../src/store.ts";
import { parseUA } from "../../src/useragent.ts";
import { faixa, percentil, type Medida, type Velocidade } from "../../src/velocidade.ts";
import { ORIGEM, PROJETOS } from "./projetos.ts";

const HORA = 3_600_000;
const DIA = 24 * HORA;
const GUARDAR_DIAS = 90;
const GUARDAR_EVENTOS = 100;
const PICO = 50;
const JANELA_PICO = 5 * 60_000;
const DESCANSO_PICO = 30 * 60_000;
const MAX_FALHAS = 10;
const BLOQUEIO = 15 * 60_000;

export const TableName = process.env.TABELA!;
export const db = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const validade = (t: number, prazo: number) => Math.floor((t + prazo) / 1000);

export interface Projeto { id: number; name: string; key: string; origin: string | null }
export interface Mensagem { id: string; projeto: { id: number; name: string; origin?: string | null }; issueId: number; ev: PreparedEvent }
export interface Visita { id: string; projeto: { id: number }; ts: number; velocidade: Velocidade }
export type Situacao = "unresolved" | "resolved" | "ignored";

export const idDe = (texto: string) => parseInt(createHash("sha256").update(texto).digest("hex").slice(0, 12), 16);

const configurados = (process.env.PROJETOS ?? "").split(";").map((p) => p.split("|").map((x) => x.trim())).filter(([name, , key]) => name && key);
const fixos: Projeto[] = [...new Map([...configurados, ...PROJETOS.map(([name, key]) => [name, ORIGEM, key])]
  .map(([name, origin, key]) => [key!, { id: idDe(key!), name: name!, key: key!, origin: origin || null }])).values()];

export async function todos(input: Omit<QueryCommandInput, "TableName">, maximo = Infinity): Promise<any[]> {
  const itens: any[] = [];
  let ExclusiveStartKey: QueryCommandInput["ExclusiveStartKey"];
  do {
    const r = await db.send(new QueryCommand({ TableName, ...input, ExclusiveStartKey }));
    itens.push(...(r.Items ?? []));
    ExclusiveStartKey = r.LastEvaluatedKey;
  } while (ExclusiveStartKey && itens.length < maximo);
  return itens.slice(0, maximo);
}

export async function projetoPorChave(key: string): Promise<Projeto | undefined> {
  const fixo = fixos.find((p) => p.key === key);
  if (fixo) return fixo;
  return (await db.send(new GetCommand({ TableName, Key: { pk: "PROJETOS", sk: key } }))).Item as Projeto | undefined;
}

export async function listarProjetos() {
  const criados = await todos({ KeyConditionExpression: "pk = :p", ExpressionAttributeValues: { ":p": "PROJETOS" } });
  return Promise.all([...fixos, ...(criados as Projeto[]).filter((c) => !fixos.some((f) => f.key === c.key))].map(async ({ id, name, key, origin }) => {
    const abertos = await db.send(new QueryCommand({ TableName, IndexName: "por-situacao", Select: "COUNT",
      KeyConditionExpression: "gpk = :g", ExpressionAttributeValues: { ":g": `P#${id}#unresolved` } }));
    return { id, name, key, origin, open: abertos.Count ?? 0 };
  }));
}

export async function criarProjeto(name: string, origin?: string) {
  const key = randomBytes(12).toString("base64url"), id = idDe(key);
  await db.send(new PutCommand({ TableName, Item: { pk: "PROJETOS", sk: key, id, name: name.slice(0, 60), key, origin: origin ?? null },
    ConditionExpression: "attribute_not_exists(pk)" }));
  return { id, key };
}

const chaveMeta = (id: number) => ({ pk: `I#${id}`, sk: "META" });

export interface Pendente { sk: string; aviso: Alert; ts: number }
const PENDENTES = "AVISOS";

const itensDoAviso = (id: string, avisos: Alert[], ts: number): Pendente[] => avisos.map((aviso, i) => ({ sk: `${id}#${i}`, aviso, ts }));

/** Avisos gravados junto com o erro que ainda não chegaram ao Discord. */
export async function avisosPendentes(id?: string): Promise<Pendente[]> {
  return await todos({ KeyConditionExpression: id ? "pk = :p AND begins_with(sk, :i)" : "pk = :p", ConsistentRead: true,
    ExpressionAttributeValues: { ":p": PENDENTES, ...(id ? { ":i": `${id}#` } : {}) } }, 50) as Pendente[];
}

export const avisoEntregue = (sk: string) => db.send(new DeleteCommand({ TableName, Key: { pk: PENDENTES, sk } }));

export async function registrar({ id, projeto, issueId, ev }: Mensagem): Promise<Pendente[]> {
  for (let tentativa = 0; tentativa < 5; tentativa++) {
    const antes = (await db.send(new GetCommand({ TableName, Key: chaveMeta(issueId), ConsistentRead: true }))).Item;
    const chavePessoa = { pk: `I#${issueId}`, sk: `U#${ev.userHash}` };
    const pessoaNova = !!ev.userHash && !(await db.send(new GetCommand({ TableName, Key: chavePessoa, ConsistentRead: true }))).Item;
    const avisos: Alert[] = [];
    const avisar = (kind: Alert["kind"], count?: number) => avisos.push({ kind, project: projeto.name, issueId, title: `${ev.type}: ${ev.message}`,
      culprit: ev.culprit, release: ev.release, count });

    const voltou = antes?.status === "resolved" && (!antes.resolved_in || ev.release !== antes.resolved_in);
    if (!antes) avisar("new");
    if (voltou) avisar("regression");
    const status: Situacao = voltou ? "unresolved" : antes?.status ?? "unresolved";
    const mesmaJanela = antes && ev.ts - antes.janela_inicio < JANELA_PICO;
    const janela_n = mesmaJanela ? antes.janela_n + 1 : 1;
    let spike_at = antes?.spike_at ?? 0;
    if (janela_n >= PICO && ev.ts - spike_at > DESCANSO_PICO) {
      spike_at = ev.ts;
      if (status !== "ignored") avisar("spike", janela_n);
    }

    const count = (antes?.count ?? 0) + 1, last_seen = Math.max(antes?.last_seen ?? 0, ev.ts), versao = (antes?.versao ?? 0) + 1;
    const meta = {
      ...chaveMeta(issueId), id: issueId, project_id: projeto.id, fingerprint: ev.fp, type: ev.type, message: ev.message, culprit: antes?.culprit ?? ev.culprit,
      status, first_seen: antes?.first_seen ?? ev.ts, last_seen, count, users: (antes?.users ?? 0) + (pessoaNova ? 1 : 0),
      first_release: antes ? antes.first_release : ev.release, last_release: ev.release ?? antes?.last_release ?? null,
      resolved_in: voltou ? null : antes?.resolved_in ?? null, resolved_at: antes?.resolved_at ?? null, regressed_at: voltou ? ev.ts : antes?.regressed_at ?? null,
      janela_inicio: mesmaJanela ? antes.janela_inicio : ev.ts, janela_n, spike_at, versao,
      gpk: `P#${projeto.id}#${status}`, gsk: last_seen, expira: validade(last_seen, GUARDAR_DIAS * DIA),
    };
    const pendentes = itensDoAviso(id, avisos, Date.now());
    const hora = Math.floor(ev.ts / HORA), vaga = String(count % GUARDAR_EVENTOS).padStart(3, "0");
    try {
      await db.send(new TransactWriteCommand({ TransactItems: [
        { Put: { TableName, Item: { pk: `M#${id}`, sk: "M", expira: validade(ev.ts, DIA) }, ConditionExpression: "attribute_not_exists(pk)" } },
        { Put: { TableName, Item: meta, ...(antes
          ? { ConditionExpression: "versao = :v", ExpressionAttributeValues: { ":v": antes.versao } }
          : { ConditionExpression: "attribute_not_exists(pk)" }) } },
        { Put: { TableName, Item: { pk: `I#${issueId}`, sk: `E#${vaga}`, ts: ev.ts, release: ev.release, url: ev.url, browser: ev.browser, os: ev.os, message: ev.message,
          frames: ev.frames.slice(0, 30), breadcrumbs: ev.breadcrumbs, tags: ev.tags, expira: validade(ev.ts, GUARDAR_DIAS * DIA) } } },
        { Update: { TableName, Key: { pk: `H#${projeto.id}`, sk: `${hora}#${issueId}` }, UpdateExpression: "ADD n :um SET expira = :e",
          ExpressionAttributeValues: { ":um": 1, ":e": validade(ev.ts, 2 * DIA) } } },
        ...pendentes.map((p) => ({ Put: { TableName, Item: { pk: PENDENTES, ...p, expira: validade(p.ts, 2 * DIA) } } })),
        ...(pessoaNova ? [{ Put: { TableName, Item: { ...chavePessoa, expira: validade(ev.ts, GUARDAR_DIAS * DIA) } } }] : []),
      ] }));
      return pendentes;
    } catch (e: any) {
      if (e.name !== "TransactionCanceledException") throw e;
      if (e.CancellationReasons?.[0]?.Code === "ConditionalCheckFailed") return avisosPendentes(id);
    }
  }
  throw new Error("muita disputa pelo mesmo problema");
}

const limpar = ({ pk, sk, gpk, gsk, expira, versao, janela_inicio, janela_n, ...resto }: any) => resto;

export async function listarProblemas(projectId: number, status: string, q: string, agora = Date.now()) {
  const horaAgora = Math.floor(agora / HORA), termo = q.toLowerCase();
  const [itens, horas] = await Promise.all([
    todos({ IndexName: "por-situacao", KeyConditionExpression: "gpk = :g", ScanIndexForward: false, ExpressionAttributeValues: { ":g": `P#${projectId}#${status}` } }, termo ? 1000 : 200),
    todos({ KeyConditionExpression: "pk = :p AND sk BETWEEN :a AND :b", ExpressionAttributeValues: { ":p": `H#${projectId}`, ":a": `${horaAgora - 23}#`, ":b": `${horaAgora}#~` } }),
  ]);
  const porProblema = new Map<string, number[]>();
  for (const { sk, n } of horas) {
    const [h, id] = sk.split("#");
    if (!porProblema.has(id)) porProblema.set(id, new Array(24).fill(0));
    porProblema.get(id)![23 - (horaAgora - Number(h))] = n;
  }
  return itens.filter((i) => !termo || [i.message, i.type, i.culprit].some((c) => String(c ?? "").toLowerCase().includes(termo))).slice(0, 200)
    .map((i) => ({ ...limpar(i), hours: porProblema.get(String(i.id)) ?? new Array(24).fill(0), isNew: agora - i.first_seen < 2 * HORA,
      regressed: !!i.regressed_at && i.status === "unresolved" }));
}

export const listarPorSituacao = (projectId: number, status: Situacao) =>
  todos({ IndexName: "por-situacao", KeyConditionExpression: "gpk = :g", ExpressionAttributeValues: { ":g": `P#${projectId}#${status}` } });

export async function verProblema(id: number) {
  const issue = (await db.send(new GetCommand({ TableName, Key: chaveMeta(id) }))).Item;
  if (!issue) return null;
  const eventos = (await todos({ KeyConditionExpression: "pk = :p AND begins_with(sk, :e)", ExpressionAttributeValues: { ":p": `I#${id}`, ":e": "E#" } }))
    .map(limpar).sort((a, b) => b.ts - a.ts);
  const contar = (campo: string) => {
    const n = new Map<string, number>();
    for (const e of eventos) n.set(e[campo], (n.get(e[campo]) ?? 0) + 1);
    return [...n].map(([name, total]) => ({ name, n: total })).sort((a, b) => b.n - a.n).slice(0, 6);
  };
  return { issue: limpar(issue), events: eventos.slice(0, 20), browsers: contar("browser"), os: contar("os"), releases: contar("release") };
}

export async function mudarSituacao(id: number, status: Situacao, agora = Date.now()): Promise<boolean> {
  const issue = (await db.send(new GetCommand({ TableName, Key: chaveMeta(id), ConsistentRead: true }))).Item;
  if (!issue) return false;
  const resolvido = status === "resolved";
  await db.send(new UpdateCommand({ TableName, Key: chaveMeta(id), ConditionExpression: "attribute_exists(pk)",
    UpdateExpression: "SET #s = :s, gpk = :g, resolved_in = :r, resolved_at = :t ADD versao :um", ExpressionAttributeNames: { "#s": "status" },
    ExpressionAttributeValues: { ":s": status, ":g": `P#${issue.project_id}#${status}`, ":r": resolvido ? issue.last_release : null, ":t": resolvido ? agora : null, ":um": 1 } }));
  return true;
}

const dia = (t: number) => new Date(t).toISOString().slice(0, 10);

export async function registrarVisita({ id, projeto, ts, velocidade }: Visita): Promise<void> {
  const faixas = Object.entries(velocidade).map(([m, v]) => `${m}_${faixa(m as Medida, v)}`);
  try {
    await db.send(new TransactWriteCommand({ TransactItems: [
      { Put: { TableName, Item: { pk: `M#${id}`, sk: "M", expira: validade(ts, DIA) }, ConditionExpression: "attribute_not_exists(pk)" } },
      { Update: { TableName, Key: { pk: `V#${projeto.id}`, sk: dia(ts) }, UpdateExpression: `ADD ${faixas.map((_, i) => `#f${i} :um`).join(", ")} SET expira = :e`,
        ExpressionAttributeNames: Object.fromEntries(faixas.map((f, i) => [`#f${i}`, f])), ExpressionAttributeValues: { ":um": 1, ":e": validade(ts, GUARDAR_DIAS * DIA) } } },
    ] }));
  } catch (e: any) {
    if (e.name !== "TransactionCanceledException" || e.CancellationReasons?.[0]?.Code !== "ConditionalCheckFailed") throw e;
  }
}

export async function velocidades(dias: number, agora = Date.now(), ate = agora) {
  return Promise.all(fixos.map(async ({ id, key }) => {
    const itens = await todos({ KeyConditionExpression: "pk = :p AND sk BETWEEN :d AND :f", ExpressionAttributeValues: { ":p": `V#${id}`, ":d": dia(agora - dias * DIA), ":f": dia(ate) } });
    const juntas = new Map<Medida, Map<number, number>>();
    for (const item of itens) for (const [campo, n] of Object.entries(item)) {
      const [, m, f] = campo.match(/^(lcp|inp|ttfb|cls)_(\d+)$/) ?? [];
      if (!m) continue;
      const faixas = juntas.get(m as Medida) ?? new Map<number, number>();
      juntas.set(m as Medida, faixas.set(Number(f), (faixas.get(Number(f)) ?? 0) + Number(n)));
    }
    return { chave: key, medidas: Object.fromEntries([...juntas].map(([m, f]) => [m, percentil(m, f)])) as Partial<Record<Medida, { valor: number; visitas: number }>> };
  }));
}

export const estadoDoVigia = async () => (await db.send(new GetCommand({ TableName, Key: { pk: "VIGIA", sk: "ESTADO" } }))).Item;

const chaveFalha = (ip: string) => ({ pk: "FALHAS", sk: createHash("sha256").update(ip).digest("hex").slice(0, 24) });

export async function espera(ip: string, agora = Date.now()): Promise<number> {
  const f = (await db.send(new GetCommand({ TableName, Key: chaveFalha(ip), ConsistentRead: true }))).Item;
  return !f || f.n < MAX_FALHAS ? 0 : Math.max(0, Math.ceil((f.ultima + BLOQUEIO - agora) / 1000));
}

export async function anotarFalha(ip: string, agora = Date.now()): Promise<boolean> {
  const Key = chaveFalha(ip), f = (await db.send(new GetCommand({ TableName, Key, ConsistentRead: true }))).Item;
  const recomecar = !f || agora - f.ultima > BLOQUEIO;
  if (recomecar) await db.send(new PutCommand({ TableName, Item: { ...Key, n: 1, ultima: agora, expira: validade(agora, BLOQUEIO) } }));
  const r = recomecar ? { n: 1 } : (await db.send(new UpdateCommand({ TableName, Key, UpdateExpression: "ADD n :um SET ultima = :t, expira = :e",
    ExpressionAttributeValues: { ":um": 1, ":t": agora, ":e": validade(agora, BLOQUEIO) }, ReturnValues: "ALL_NEW" }))).Attributes!;
  return r.n === MAX_FALHAS;
}

export async function anotarAcesso(tipo: Tipo, ip: string, ua: string | undefined, agora = Date.now()): Promise<void> {
  const { browser, os } = parseUA(ua), navegador = `${browser} · ${os}`;
  await db.send(new UpdateCommand({ TableName, Key: { pk: "ACESSOS", sk: `${Math.floor(agora / HORA)}#${tipo}#${rede(ip)}#${navegador}` },
    UpdateExpression: "ADD vezes :um SET tipo = :tipo, rede = :rede, navegador = :nav, primeiro = if_not_exists(primeiro, :t), ultimo = :t, expira = :e",
    ExpressionAttributeValues: { ":um": 1, ":tipo": tipo, ":rede": rede(ip), ":nav": navegador, ":t": agora, ":e": validade(agora, 30 * DIA) } }));
}

export async function listarAcessos() {
  const itens = await todos({ KeyConditionExpression: "pk = :p", ScanIndexForward: false, ExpressionAttributeValues: { ":p": "ACESSOS" } }, 100);
  return itens.map(limpar).sort((a, b) => b.ultimo - a.ultimo);
}
