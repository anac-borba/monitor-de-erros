import { PROJETOS } from "./projetos.ts";
import { estadoDoVigia, velocidades } from "./dados.ts";
import type { Dia } from "./vigia.ts";
import { SITES } from "./vigiados.ts";

const DIAS = 90, JANELA = 28, MINIMO = 20, LEMBRAR = 5 * 60_000;
const APELIDOS: Record<string, string> = { "Render Farm (demonstração)": "render-farm-demo", "KV Raft": "kv-raft-demo" };
const chaves = new Map(PROJETOS.map(([nome, chave]) => [nome, chave]));

async function montar(agora: number) {
  const [estado, rapidez] = await Promise.all([estadoDoVigia(), velocidades(JANELA, agora)]);
  const dias: Record<string, Dia> = estado?.dias ?? {}, falhas: Record<string, number> = estado?.falhas ?? {};
  const datas = Array.from({ length: DIAS }, (_, i) => new Date(agora - (DIAS - 1 - i) * 86_400_000).toISOString().slice(0, 10));
  const sites = SITES.map(([nome, endereco]) => {
    const historico = datas.map((d) => (dias[d] ? Math.round((1000 * (dias[d].n - (dias[d].f[nome] ?? 0))) / dias[d].n) / 10 : null));
    const vistos = datas.filter((d) => dias[d]), total = vistos.reduce((s, d) => s + dias[d]!.n, 0), ruins = vistos.reduce((s, d) => s + (dias[d]!.f[nome] ?? 0), 0);
    const medidas = rapidez.find((r) => r.chave === (APELIDOS[nome] ?? chaves.get(nome)))?.medidas ?? {};
    return { nome, endereco, fora_desde: falhas[`site ${nome}`] ?? null, no_ar: total ? Math.floor((10_000 * (total - ruins)) / total) / 100 : null, historico,
      velocidade: Object.fromEntries(Object.entries(medidas).filter(([, m]) => m && m.visitas >= MINIMO).map(([k, m]) => [k, { valor: Number(m!.valor.toPrecision(2)), visitas: m!.visitas }])) };
  });
  return { visto_em: (estado?.visto_em as number | undefined) ?? null, primeiro_dia: datas.find((d) => dias[d]) ?? null, sites };
}

let guardado: { ate: number; valor: ReturnType<typeof montar> } | undefined;
export function situacao(agora = Date.now()) {
  if (!guardado || guardado.ate < agora) {
    const valor = montar(agora);
    guardado = { ate: agora + LEMBRAR, valor };
    valor.catch(() => { guardado = undefined; });
  }
  return guardado.valor;
}
