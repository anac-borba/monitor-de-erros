import { webhookSender } from "../../src/alerts.ts";
import { avisoEntregue, registrar, registrarVisita, type Mensagem, type Visita } from "./dados.ts";
import { paraOriginal } from "./origem.ts";
import { segredos } from "./segredos.ts";

interface Lote { Records: Array<{ messageId: string; body: string }> }

export async function handler({ Records }: Lote) {
  const valores = await segredos("webhook", "segredo-avisos");
  const avisar = webhookSender(valores.get("webhook"), process.env.ENDERECO, console.error, valores.get("segredo-avisos"));
  for (const [i, { messageId, body }] of Records.entries()) {
    try {
      const m = JSON.parse(body) as Mensagem | Visita;
      if ("velocidade" in m) { await registrarVisita(m); continue; }
      for (const p of await registrar({ ...m, ev: await paraOriginal(m.ev, m.projeto.origin) })) if (await avisar(p.aviso) === "enviado") await avisoEntregue(p.sk);
    } catch (e: any) {
      console.error("Falha ao processar:", messageId, e.name, e.message);
      return { batchItemFailures: Records.slice(i).map((r) => ({ itemIdentifier: r.messageId })) };
    }
  }
  return { batchItemFailures: [] };
}
