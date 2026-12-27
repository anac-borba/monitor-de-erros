import { assinar } from "./assinatura.ts";
import type { Alert } from "./store.ts";

const LABEL = { new: "Erro novo", regression: "Voltou depois de resolvido", spike: "Pico de ocorrências" } as const;

export function alertText(a: Alert, baseUrl = ""): string {
  const extra = a.kind === "spike" ? ` (${a.count} em 5 min)` : "";
  return `**${LABEL[a.kind]}${extra}** em ${a.project}\n${a.title.slice(0, 200)}\n${a.culprit}${a.release ? ` · versão ${a.release}` : ""}` +
    (baseUrl ? `\n${baseUrl}/#problema-${a.issueId}` : "");
}

/** Envia um texto ao webhook e conta o que aconteceu. Com segredo, o corpo vai assinado. */
export function textSender(url: string | undefined, secret?: string, log = console.error) {
  return async (text: string): Promise<string> => {
    if (!url) return "falta o endereço do webhook";
    const body = JSON.stringify({ content: text, text, allowed_mentions: { parse: [] } });
    return fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...(secret ? assinar(body, secret) : {}) }, body, signal: AbortSignal.timeout(5000) })
      .then((r) => {
        if (r.ok) return "enviado";
        log("O webhook recusou o alerta:", r.status);
        return `o webhook recusou, código ${r.status}`;
      }, (e) => { log("Falha ao enviar alerta:", e.message); return "o webhook não respondeu"; });
  };
}

export function webhookSender(url: string | undefined, baseUrl = "", log = console.error, secret?: string) {
  const send = textSender(url, secret, log);
  return async (a: Alert): Promise<void> => { await send(alertText(a, baseUrl)); };
}
