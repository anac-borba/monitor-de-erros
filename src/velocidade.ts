/** Medidas de velocidade guardadas em faixas: dá para tirar o percentil sem guardar a visita de ninguém. */
export const MEDIDAS = { lcp: 60_000, inp: 60_000, ttfb: 60_000, cls: 10 } as const;
export type Medida = keyof typeof MEDIDAS;
export type Velocidade = Partial<Record<Medida, number>>;
export const LIMITES: Record<Medida, [bom: number, ruim: number]> = { lcp: [2500, 4000], inp: [200, 500], ttfb: [800, 1800], cls: [0.1, 0.25] };

const PASSO = 8;
const PISO: Record<Medida, number> = { lcp: 16, inp: 8, ttfb: 8, cls: 0.001 };

export function lerVelocidade(corpo: any): Velocidade | null {
  const v: Velocidade = {};
  for (const m of Object.keys(MEDIDAS) as Medida[]) {
    const n = corpo?.[m];
    if (typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= MEDIDAS[m]) v[m] = n;
  }
  return Object.keys(v).length ? v : null;
}

export const faixa = (m: Medida, valor: number) => (valor <= PISO[m] ? 0 : Math.ceil(PASSO * Math.log2(valor / PISO[m]) - 1e-9));
export const topo = (m: Medida, f: number) => PISO[m] * 2 ** (f / PASSO);

/** Três em cada quatro visitas foram iguais ou melhores do que este valor. O erro da faixa é de no máximo 9%. */
export function percentil(m: Medida, faixas: Map<number, number>, p = 0.75): { valor: number; visitas: number } | null {
  const visitas = [...faixas.values()].reduce((a, b) => a + b, 0);
  if (!visitas) return null;
  let falta = Math.ceil(p * visitas);
  for (const [f, n] of [...faixas].sort((a, b) => a[0] - b[0])) if ((falta -= n) <= 0) return { valor: topo(m, f), visitas };
  return null;
}
