import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { alertText, textSender } from "../../src/alerts.ts";
import { avisoEntregue, avisosPendentes } from "./dados.ts";
import { horaDoResumo, resumoDaSemana, type Semana } from "./resumo.ts";
import { segredos } from "./segredos.ts";
import { FLUXOS, SITES } from "./vigiados.ts";

const Key = { pk: "VIGIA", sk: "ESTADO" }, TableName = process.env.TABELA!;
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const LIMITE = 1800;
const GUARDAR_DIAS = 90;

export interface Dia { n: number; f: Record<string, number> }

interface Alvo { id: string; titulo: string; texto: string; link: string; ver: () => Promise<boolean | null> }

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const abrir = (url: string, prazo: number) => fetch(url, { signal: AbortSignal.timeout(prazo), headers: { "User-Agent": "monitor-de-erros-vigia" }, cache: "no-store" });

/** Um site só conta como fora do ar depois de falhar três vezes seguidas. */
async function noAr(url: string, pausa: number): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    if (i) await esperar(pausa);
    try { if ((await abrir(url, 30_000)).ok) return true; } catch { continue; }
  }
  return false;
}

/** Lê o selo público do GitHub. Sem resposta clara, devolve null e nada muda. */
async function passando(url: string): Promise<boolean | null> {
  try {
    const r = await abrir(url, 10_000), titulo = r.ok ? (await r.text()).match(/<title>[^<]* - ([a-z ]+)<\/title>/)?.[1] : undefined;
    return titulo === "passing" ? true : titulo === "failing" ? false : null;
  } catch { return null; }
}

const alvos = (pausa: number): Alvo[] => [
  ...SITES.map(([nome, url]) => ({ id: `site ${nome}`, titulo: "Site fora do ar", texto: nome, link: url, ver: () => noAr(url, pausa) })),
  ...Object.entries(FLUXOS).flatMap(([repo, fluxos]) => fluxos.map((f) => {
    const link = `https://github.com/anac-borba/${repo}/actions/workflows/${f}.yml`;
    return { id: `fluxo ${repo}/${f}`, titulo: "Falhou no GitHub", texto: `${repo}, ${f}`, link, ver: () => passando(`${link}/badge.svg?branch=main`) };
  })),
];

const duracao = (ms: number) => { const h = Math.max(1, Math.round(ms / 3_600_000)); return h < 48 ? `${h} h` : `${Math.round(h / 24)} dias`; };

function mensagens(linhas: string[]): string[] {
  const partes: string[] = [];
  for (const l of linhas) {
    const ultima = partes.at(-1);
    if (ultima !== undefined && ultima.length + l.length < LIMITE) partes[partes.length - 1] = `${ultima}\n${l}`; else partes.push(l);
  }
  return partes;
}

/** Conta, por dia, quantas conferências houve e em quantas cada site estava fora. */
export function somarDia(dias: Record<string, Dia> = {}, agora: number, fora: string[]): Record<string, Dia> {
  const hoje = new Date(agora).toISOString().slice(0, 10), corte = new Date(agora - (GUARDAR_DIAS - 1) * 86_400_000).toISOString().slice(0, 10);
  const { n, f } = dias[hoje] ?? { n: 0, f: {} };
  return { ...Object.fromEntries(Object.entries(dias).filter(([d]) => d >= corte)), [hoje]: { n: n + 1, f: { ...f, ...Object.fromEntries(fora.map((s) => [s, (f[s] ?? 0) + 1])) } } };
}

/** O que não deu para enviar na hora tem outra chance de hora em hora, por dois dias. */
async function reenviar(enviar: (texto: string) => Promise<string>, agora: number): Promise<number> {
  let n = 0;
  for (const p of await avisosPendentes()) {
    if (agora - p.ts < 5 * 60_000) continue;
    if (await enviar(alertText(p.aviso, process.env.ENDERECO)) !== "enviado") break;
    await avisoEntregue(p.sk);
    n++;
  }
  return n;
}

const tentar = async <T>(oque: string, fazer: () => Promise<T>): Promise<T | undefined> => {
  try { return await fazer(); } catch (e: any) { console.error(`${oque}:`, e.name, e.message); return undefined; }
};

export async function handler({ pausa = 10_000, teste = false, resumo = false, agora = Date.now() }: { pausa?: number; teste?: boolean; resumo?: boolean; agora?: number } = {}) {
  const lista = alvos(pausa);
  const estado = (await db.send(new GetCommand({ TableName, Key, ConsistentRead: true }))).Item, antes: Record<string, number> = estado?.falhas ?? {};
  const vistos = await Promise.all(lista.map((a) => a.ver()));
  const falhas: Record<string, number> = {}, linhas: string[] = [];
  lista.forEach((a, i) => {
    const desde = antes[a.id], ok = vistos[i];
    if (ok === false || (ok === null && desde)) falhas[a.id] = desde ?? agora;
    if (ok === false && !desde) linhas.push(`**${a.titulo}:** ${a.texto}\n<${a.link}>`);
    if (ok === true && desde) linhas.push(`**Voltou ao normal:** ${a.texto}, depois de ${duracao(agora - desde)}`);
  });
  if (teste) linhas.push(`**Vigia ligado:** ${lista.length} itens conferidos, ${Object.keys(falhas).length} com problema`);
  const dias = somarDia(estado?.dias, agora, lista.filter((a) => falhas[a.id] && a.id.startsWith("site ")).map((a) => a.texto));
  let semana = estado?.semana as Semana | undefined;
  if (resumo || horaDoResumo(agora, semana?.em)) {
    const pronto = await tentar("O resumo não saiu", () => resumoDaSemana(agora, semana, dias));
    if (pronto) { linhas.push(pronto.texto); if (!resumo) semana = pronto.semana; }
  }
  await db.send(new PutCommand({ TableName, Item: { ...Key, falhas, visto_em: agora, dias, ...(semana ? { semana } : {}) } }));
  let aviso = "nada a avisar";
  const valores = await segredos("webhook", "segredo-avisos"), enviar = textSender(valores.get("webhook"), valores.get("segredo-avisos"));
  for (const m of mensagens(linhas)) aviso = await enviar(m);
  const reenviados = await tentar("Os avisos pendentes ficaram para depois", () => reenviar(enviar, agora)) ?? 0;
  const resultado = { conferidos: lista.length, semResposta: vistos.filter((v) => v === null).length, falhando: Object.keys(falhas), aviso, reenviados };
  console.log(resultado);
  return resultado;
}
