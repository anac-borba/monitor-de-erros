import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { textSender } from "../../src/alerts.ts";
import { segredos } from "./segredos.ts";
import { FLUXOS, SITES } from "./vigiados.ts";

const Key = { pk: "VIGIA", sk: "ESTADO" }, TableName = process.env.TABELA!;
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const LIMITE = 1800;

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

export async function handler({ pausa = 10_000, teste = false }: { pausa?: number; teste?: boolean } = {}) {
  const agora = Date.now(), lista = alvos(pausa);
  const antes: Record<string, number> = (await db.send(new GetCommand({ TableName, Key, ConsistentRead: true }))).Item?.falhas ?? {};
  const vistos = await Promise.all(lista.map((a) => a.ver()));
  const falhas: Record<string, number> = {}, linhas: string[] = [];
  lista.forEach((a, i) => {
    const desde = antes[a.id], ok = vistos[i];
    if (ok === false || (ok === null && desde)) falhas[a.id] = desde ?? agora;
    if (ok === false && !desde) linhas.push(`**${a.titulo}:** ${a.texto}\n<${a.link}>`);
    if (ok === true && desde) linhas.push(`**Voltou ao normal:** ${a.texto}, depois de ${duracao(agora - desde)}`);
  });
  if (teste) linhas.push(`**Vigia ligado:** ${lista.length} itens conferidos, ${Object.keys(falhas).length} com problema`);
  await db.send(new PutCommand({ TableName, Item: { ...Key, falhas, visto_em: agora } }));
  let aviso = "nada a avisar";
  if (linhas.length) {
    const valores = await segredos("webhook", "segredo-avisos"), enviar = textSender(valores.get("webhook"), valores.get("segredo-avisos"));
    for (const m of mensagens(linhas)) aviso = await enviar(m);
  }
  const resumo = { conferidos: lista.length, semResposta: vistos.filter((v) => v === null).length, falhando: Object.keys(falhas), aviso };
  console.log(resumo);
  return resumo;
}
