import { textSender, webhookSender } from "./alerts.ts";
import { seed } from "./seed.ts";
import { createApp } from "./server.ts";
import { Monitor } from "./store.ts";

const port = Number(process.env.PORT ?? 4000);
const demo = process.env.DEMO === "1";
const base = process.env.PUBLIC_URL ?? `http://localhost:${port}`;
const sendAlert = webhookSender(process.env.ALERT_WEBHOOK, base, console.error, process.env.ALERT_SECRET);
let fake: number | null = null;
const mon = new Monitor(demo ? ":memory:" : process.env.DB_PATH ?? "monitor.db", (a) => { if (fake === null) sendAlert(a); else return; },
  () => fake ?? Date.now(), process.env.SALT);

if (demo) {
  const { key } = mon.createProject("Loja de exemplo", base, "demo-loja");
  seed(mon, key, Date.now(), (t) => { fake = t; });
  fake = null;
}
for (const item of (process.env.PROJETOS ?? "").split(";").map((s) => s.trim()).filter(Boolean)) {
  const [name, origin, key] = item.split("|").map((s) => s.trim());
  if (name && key && !mon.projectByKey(key)) mon.createProject(name, origin || undefined, key);
}
if (!process.env.ADMIN_TOKEN) console.warn("Atenção: sem ADMIN_TOKEN, o painel fica aberto para quem acessar o endereço.");
const days = Number(process.env.RETENTION_DAYS ?? 90);
if (days > 0) {
  mon.prune(days);
  setInterval(() => mon.prune(days), 24 * 3_600_000).unref();
}
createApp(mon, { adminToken: process.env.ADMIN_TOKEN, demo, perMinute: Number(process.env.PER_MINUTE) || undefined, trustProxy: process.env.TRUST_PROXY === "1", onLock: textSender(process.env.ALERT_WEBHOOK, process.env.ALERT_SECRET) }).listen(port, () => {
  console.log(`Painel: ${base}` + (demo ? `  ·  Página de teste: ${base}/demo` : ""));
});
