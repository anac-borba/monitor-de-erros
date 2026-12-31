/** Mede quantos erros por segundo o servidor aguenta e confere se nenhum se perdeu.
 *  Uso: npm run carga -- [segundos] [conexões] */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { Agent, request } from "node:http";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";

const segundos = Number(process.argv[2] ?? 10), conexoes = Number(process.argv[3] ?? 50), porta = 4777;
const pasta = mkdtempSync(join(tmpdir(), "carga-")), base = { host: "127.0.0.1", port: porta };
const servidor = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--import", "tsx", "src/index.ts"], {
  env: { ...process.env, PORT: String(porta), DB_PATH: join(pasta, "monitor.db"), ADMIN_TOKEN: "carga", PROJETOS: "Carga|https://exemplo.com|chave-de-carga", PER_MINUTE: "100000000" }, stdio: ["ignore", "ignore", "inherit"],
});
const agente = new Agent({ keepAlive: true, maxSockets: conexoes });
const pedir = (method, path, corpo, headers = {}) => new Promise((ok, falhou) => {
  const r = request({ ...base, method, path, agent: agente, headers: { ...headers, ...(corpo ? { "Content-Type": "text/plain", "Content-Length": Buffer.byteLength(corpo) } : {}) } }, (res) => {
    let s = ""; res.setEncoding("utf8").on("data", (c) => (s += c)).on("end", () => ok({ status: res.statusCode, corpo: s }));
  });
  r.on("error", falhou).end(corpo);
});
const quadros = Array.from({ length: 12 }, (_, i) => `    at funcao${i} (https://exemplo.com/assets/app-4f2c.js:${i + 10}:${i * 7 + 3})`).join("\n");
const evento = (i) => JSON.stringify({ type: "TypeError", message: `Cannot read properties of undefined (reading 'campo${i % 40}')`, release: "1.4.0", user: `pessoa-${i % 5000}`,
  stack: `TypeError: x\n    at tela${i % 40} (https://exemplo.com/assets/app-4f2c.js:${i % 40 + 1}:9)\n${quadros}`, url: `https://exemplo.com/pedido/${i}`,
  breadcrumbs: Array.from({ length: 10 }, (_, k) => ({ ts: Date.now(), kind: "clique", text: `button “Comprar ${k}”` })) });

try {
  for (let i = 0; ; i++) { try { await pedir("GET", "/healthz"); break; } catch (e) { if (i > 60) throw e; await new Promise((r) => setTimeout(r, 100)); } }
  const tempos = [], outros = {};
  let i = 0, aceitos = 0;
  const comeco = performance.now(), fim = comeco + segundos * 1000;
  await Promise.all(Array.from({ length: conexoes }, async () => {
    while (performance.now() < fim) {
      const t = performance.now(), { status } = await pedir("POST", "/api/chave-de-carga/events", evento(i++));
      tempos.push(performance.now() - t);
      if (status === 202) aceitos++; else outros[status] = (outros[status] ?? 0) + 1;
    }
  }));
  const duracao = (performance.now() - comeco) / 1000;
  const projetos = JSON.parse((await pedir("GET", "/api/projects", null, { "X-Admin-Token": "carga" })).corpo), projeto = projetos.find((p) => p.key === "chave-de-carga");
  const t = performance.now(), lista = JSON.parse((await pedir("GET", `/api/projects/${projeto.id}/issues?status=unresolved`, null, { "X-Admin-Token": "carga" })).corpo), painel = performance.now() - t;
  const contados = lista.reduce((s, p) => s + p.count, 0);
  tempos.sort((a, b) => a - b);
  const p = (q) => `${tempos[Math.min(tempos.length - 1, Math.floor(q * tempos.length))].toFixed(1)} ms`;
  console.log(`| Medida | Valor |\n|---|---|\n| Máquina | ${cpus()[0].model.trim()}, ${cpus().length} núcleos |\n| Conexões ao mesmo tempo | ${conexoes} |\n| Erros recebidos | ${aceitos.toLocaleString("pt-BR")} em ${duracao.toFixed(0)} s |\n| Por segundo | ${Math.round(aceitos / duracao).toLocaleString("pt-BR")} |\n| Metade respondeu em até | ${p(0.5)} |\n| 99% em até | ${p(0.99)} |\n| Abrir a lista do painel depois | ${painel.toFixed(0)} ms |\n| Contados no painel | ${contados.toLocaleString("pt-BR")} |`);
  if (Object.keys(outros).length) console.log("\nOutras respostas:", outros);
  if (contados !== aceitos) { console.error(`\nPerdeu ${aceitos - contados} erros.`); process.exitCode = 1; }
} finally {
  servidor.kill(); agente.destroy(); rmSync(pasta, { recursive: true, force: true });
}
