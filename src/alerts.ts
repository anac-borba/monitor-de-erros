import type { Alert } from "./store.ts";

const LABEL = { new: "Erro novo", regression: "Voltou depois de resolvido", spike: "Pico de ocorrências" } as const;

export function alertText(a: Alert, baseUrl = ""): string {
  const extra = a.kind === "spike" ? ` (${a.count} em 5 min)` : "";
  return `**${LABEL[a.kind]}${extra}** em ${a.project}\n${a.title.slice(0, 200)}\n${a.culprit}${a.release ? ` · versão ${a.release}` : ""}` +
    (baseUrl ? `\n${baseUrl}/#problema-${a.issueId}` : "");
}

// Envia para um webhook (Discord, Slack ou qualquer serviço que aceite JSON). Falhas não derrubam a ingestão.
export function webhookSender(url: string | undefined, baseUrl = "", log = console.error) {
  return (a: Alert) => {
    if (!url) return;
    const text = alertText(a, baseUrl);
    fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: text, text }),
      signal: AbortSignal.timeout(5000) }).catch((e) => log("Falha ao enviar alerta:", e.message));
  };
}
