import { webhookSender } from "./alerts.ts";
import { seed } from "./seed.ts";
import { createApp } from "./server.ts";
import { Monitor } from "./store.ts";

const port = Number(process.env.PORT ?? 4000);
const demo = process.env.DEMO === "1";
const base = process.env.PUBLIC_URL ?? `http://localhost:${port}`;
const sendAlert = webhookSender(process.env.ALERT_WEBHOOK, base);
let fake: number | null = null;
const mon = new Monitor(demo ? ":memory:" : process.env.DB_PATH ?? "monitor.db", (a) => { if (fake === null) sendAlert(a); else return; },
  () => fake ?? Date.now(), process.env.SALT);

if (demo) {
  const { key } = mon.createProject("Loja de exemplo", base, "demo-loja");
  seed(mon, key, Date.now(), (t) => { fake = t; });
  fake = null;
}
// PROJETOS cria projetos com chave fixa ao iniciar, se ainda não existirem, para que os
// sites monitorados continuem enviando para a mesma chave depois de um banco novo.
// Formato: "Nome|https://origem|chave;Outro|https://outra|outra-chave".
for (const item of (process.env.PROJETOS ?? "").split(";").map((s) => s.trim()).filter(Boolean)) {
  const [name, origin, key] = item.split("|").map((s) => s.trim());
  if (name && key && !mon.projectByKey(key)) mon.createProject(name, origin || undefined, key);
}
if (!process.env.ADMIN_TOKEN) console.warn("Atenção: sem ADMIN_TOKEN, o painel fica aberto para quem acessar o endereço.");
createApp(mon, { adminToken: process.env.ADMIN_TOKEN, demo, trustProxy: process.env.TRUST_PROXY === "1" }).listen(port, () => {
  console.log(`Painel: ${base}` + (demo ? `  ·  Página de teste: ${base}/demo` : ""));
});
