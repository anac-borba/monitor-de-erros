import assert from "node:assert/strict";
import { test } from "node:test";
import { faixa, lerVelocidade, percentil, topo, type Medida } from "../src/velocidade.ts";

test("o percentil das faixas fica a no máximo 9% acima do verdadeiro", () => {
  let semente = 1;
  const sorteio = () => (semente = (semente * 48271) % 2147483647) / 2147483647;
  for (const m of ["lcp", "inp", "ttfb"] as Medida[]) {
    const valores = Array.from({ length: 999 }, () => 20 + 6000 * sorteio() ** 3), faixas = new Map<number, number>();
    for (const v of valores) faixas.set(faixa(m, v), (faixas.get(faixa(m, v)) ?? 0) + 1);
    const certo = valores.sort((a, b) => a - b)[Math.ceil(0.75 * 999) - 1]!, r = percentil(m, faixas)!;
    assert.ok(r.valor >= certo * 0.999 && r.valor <= certo * 1.091, `${m}: ${r.valor} e ${certo}`);
    assert.equal(r.visitas, 999);
  }
});

test("a faixa sempre cabe no próprio topo", () => {
  for (const v of [0, 16, 17, 32, 1200, 60_000]) assert.ok(topo("lcp", faixa("lcp", v)) >= Math.min(v, 60_000) * 0.999999);
});

test("medida estranha fica de fora", () => {
  assert.deepEqual(lerVelocidade({ lcp: 1000, inp: "9", cls: -1, ttfb: NaN, nome: "maria" }), { lcp: 1000 });
  assert.equal(lerVelocidade({ lcp: 1e9 }), null);
  assert.equal(lerVelocidade(null), null);
});

test("sem visita não há número", () => assert.equal(percentil("lcp", new Map()), null));
