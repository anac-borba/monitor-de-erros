import { listarPorSituacao, listarProjetos, velocidades } from "./dados.ts";
import { PROJETOS } from "./projetos.ts";
import type { Dia } from "./vigia.ts";

const DIA = 86_400_000, SEMANA = 7 * DIA, VISITAS = 20, LENTO = 2500;

export interface Semana { em: number; vezes: Record<string, number> }

/** Às segundas, depois das 9h de Brasília, uma vez. */
export const horaDoResumo = (agora: number, ultima = 0) => new Date(agora).getUTCDay() === 1 && new Date(agora).getUTCHours() >= 12 && agora - ultima > 6 * DIA;

const data = (t: number) => new Date(t).toISOString().slice(5, 10).split("-").reverse().join("/");
const conta = (n: number, um: string, varios: string) => `${n.toLocaleString("pt-BR")} ${n === 1 ? um : varios}`;
const numero = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

export async function resumoDaSemana(agora: number, antes: Semana | undefined, dias: Record<string, Dia> = {}): Promise<{ texto: string; semana: Semana }> {
  const desde = agora - SEMANA, vezes: Record<string, number> = {}, novos: string[] = [], projetos: Array<{ nome: string; n: number }> = [];
  for (const { id, name } of await listarProjetos()) {
    const erros = (await Promise.all((["unresolved", "resolved", "ignored"] as const).map((s) => listarPorSituacao(id, s)))).flat();
    let n = 0;
    for (const e of erros) {
      vezes[e.id] = e.count;
      n += Math.max(0, e.count - (antes?.vezes[e.id] ?? (e.first_seen >= desde ? 0 : e.count)));
      if (e.first_seen >= desde) novos.push(`${name}: ${e.type}`);
    }
    if (n) projetos.push({ nome: name, n });
  }
  const total = projetos.reduce((s, p) => s + p.n, 0), linhas = [`**Resumo da semana**, de ${data(desde)} a ${data(agora)}`];
  linhas.push(total ? `**Erros:** ${conta(total, "ocorrência", "ocorrências")}. ${projetos.sort((a, b) => b.n - a.n).slice(0, 3).map((p) => `${p.nome} teve ${numero(p.n)}`).join(", ")}` : "**Erros:** nenhum");
  if (novos.length) linhas.push(`**Novos:** ${novos.slice(0, 5).join(", ").slice(0, 400)}${novos.length > 5 ? ` e mais ${novos.length - 5}` : ""}`);

  const vistos = Object.entries(dias).filter(([d]) => d >= new Date(desde).toISOString().slice(0, 10)).map(([, d]) => d);
  const conferidas = vistos.reduce((s, d) => s + d.n, 0), fora: Record<string, number> = {};
  for (const d of vistos) for (const [site, n] of Object.entries(d.f)) fora[site] = (fora[site] ?? 0) + n;
  const caidos = Object.entries(fora).map(([site, n]) => `${site} em ${numero(100 * (1 - n / conferidas))}% do tempo`);
  if (conferidas) linhas.push(caidos.length ? `**No ar:** ${caidos.join(", ")}. O resto, sempre` : "**No ar:** todos os sites, a semana toda");

  const [agoraVel, antesVel] = await Promise.all([velocidades(7, agora), velocidades(7, desde, desde - DIA)]);
  const nome = new Map(PROJETOS.map(([n, chave]) => [chave, n])), mudou: string[] = [];
  for (const { chave, medidas } of agoraVel) {
    const novo = medidas.lcp, velho = antesVel.find((v) => v.chave === chave)?.medidas.lcp;
    if (!novo || novo.visitas < VISITAS) continue;
    const segundos = numero(novo.valor / 1000);
    if (velho && velho.visitas >= VISITAS && Math.abs(novo.valor / velho.valor - 1) > 0.25) mudou.push(`${nome.get(chave)} ${novo.valor > velho.valor ? "piorou" : "melhorou"} de ${numero(velho.valor / 1000)} s para ${segundos} s`);
    else if (novo.valor > LENTO) mudou.push(`${nome.get(chave)} abre em ${segundos} s`);
  }
  if (mudou.length) linhas.push(`**Velocidade:** ${mudou.join(", ")}`);
  return { texto: linhas.join("\n"), semana: { em: agora, vezes } };
}
