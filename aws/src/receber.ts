import { randomUUID } from "node:crypto";
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { prepareEvent } from "../../src/evento.ts";
import { RateLimiter } from "../../src/ratelimit.ts";
import { lerVelocidade } from "../../src/velocidade.ts";
import { idDe, projetoPorChave, type Mensagem, type Visita } from "./dados.ts";
import { corpoDe, responder, type Pedido } from "./http.ts";
import { segredos } from "./segredos.ts";

const MAX_CORPO = 64 * 1024;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "POST" };
const sqs = new SQSClient({});
const porChave = new RateLimiter(120);
const porIp = new RateLimiter(240);

export async function handler(pedido: Pedido) {
  const { method, sourceIp } = pedido.requestContext.http;
  if (method === "OPTIONS") return responder(204, undefined, CORS);
  const chave = pedido.rawPath.match(/^\/api\/([A-Za-z0-9_-]{6,64})\/events$/)?.[1];
  if (!chave) return responder(404, { error: "projeto não encontrado" }, CORS);
  if (!porIp.take(sourceIp)) return responder(429, { error: "muitos eventos" }, { ...CORS, "Retry-After": "60" });
  const projeto = await projetoPorChave(chave);
  if (!projeto) return responder(404, { error: "projeto não encontrado" }, CORS);
  if (!porChave.take(chave)) return responder(429, { error: "muitos eventos" }, { ...CORS, "Retry-After": "60" });
  const texto = corpoDe(pedido);
  if (Buffer.byteLength(texto) > MAX_CORPO) return responder(413, { error: "evento grande demais" }, CORS);
  let corpo: any;
  try { corpo = JSON.parse(texto); } catch { return responder(400, { error: "JSON inválido" }, CORS); }
  const enviar = (mensagem: Mensagem | Visita, grupo: string) => sqs.send(new SendMessageCommand({ QueueUrl: process.env.FILA!, MessageBody: JSON.stringify(mensagem), MessageGroupId: grupo, MessageDeduplicationId: mensagem.id }));
  if (corpo?.kind === "velocidade") {
    const velocidade = lerVelocidade(corpo);
    if (!velocidade) return responder(400, { error: "nenhuma medida válida" }, CORS);
    await enviar({ id: randomUUID(), projeto: { id: projeto.id }, ts: Date.now(), velocidade }, `V${projeto.id}`);
    return responder(202, { ok: true }, CORS);
  }
  if (typeof corpo?.message !== "string") return responder(400, { error: "falta a mensagem" }, CORS);

  const salt = (await segredos("sal")).get("sal");
  if (!salt) throw new Error("falta o parâmetro /monitor-de-erros/sal");
  const ev = prepareEvent(corpo, { now: Date.now(), salt, origin: projeto.origin, userAgent: pedido.headers["user-agent"] });
  const id = randomUUID(), issueId = idDe(`${projeto.id}|${ev.fp}`);
  const mensagem: Mensagem = { id, projeto: { id: projeto.id, name: projeto.name, origin: projeto.origin }, issueId, ev };
  await enviar(mensagem, String(issueId));
  return responder(202, { id: issueId }, CORS);
}
