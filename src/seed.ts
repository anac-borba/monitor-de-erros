// Dados de exemplo para a demonstração: uma "loja" com erros reais de front-end ao longo de 24 horas.
import type { Monitor } from "./store.ts";

const UA = {
  chrome: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  safari: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  firefox: "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
};

const ERRORS = [
  { type: "TypeError", message: "Cannot read properties of undefined (reading 'preco')", weight: 40,
    stack: "TypeError: Cannot read properties of undefined (reading 'preco')\n    at somaCarrinho (https://loja.exemplo/assets/app.4f2a91c3.js:1:2841)\n    at atualizarResumo (https://loja.exemplo/assets/app.4f2a91c3.js:1:3310)\n    at HTMLButtonElement.<anonymous> (https://loja.exemplo/assets/app.4f2a91c3.js:1:990)" },
  { type: "Error", message: "Falha ao finalizar pedido: servidor respondeu 500", weight: 14,
    stack: "Error: Falha ao finalizar pedido: servidor respondeu 500\n    at finalizarPedido (https://loja.exemplo/assets/checkout.9c1d22ab.js:1:512)\n    at async enviar (https://loja.exemplo/assets/checkout.9c1d22ab.js:1:1204)" },
  { type: "SyntaxError", message: "JSON.parse: unexpected character at line 1 column 1 of the JSON data", weight: 8,
    stack: "lerFrete@https://loja.exemplo/assets/frete.77aa1b3e.js:1:220\ncalcularFrete@https://loja.exemplo/assets/frete.77aa1b3e.js:1:598" },
  { type: "UnhandledRejection", message: "Tempo esgotado ao buscar cupom", weight: 5,
    stack: "aplicarCupom@https://loja.exemplo/assets/app.4f2a91c3.js:1:4410\npromiseReactionJob@[native code]" },
];

export function seed(mon: Monitor, key: string, now: number, setNow: (t: number) => void) {
  const rnd = (() => { let s = 42; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
  const crumbs = [{ kind: "navegação", text: "/carrinho" }, { kind: "clique", text: "button#finalizar “Finalizar compra”" }];
  // Em ordem cronológica, para "primeira vez" e "última vez" saírem certos.
  const times = Array.from({ length: 260 }, () => now - Math.floor(rnd() * 24 * 3_600_000)).sort((x, y) => x - y);
  for (const t of times) {
    const r = rnd() * 67; let acc = 0;
    const e = ERRORS.find((x) => (acc += x.weight) >= r) ?? ERRORS[0]!;
    const ua = rnd() < 0.5 ? UA.chrome : rnd() < 0.6 ? UA.safari : UA.firefox;
    setNow(t);
    mon.ingest(key, { ...e, url: "https://loja.exemplo/carrinho", release: t < now - 6 * 3_600_000 ? "1.3.0" : "1.4.0",
      user: "cliente-" + Math.floor(rnd() * 90), breadcrumbs: crumbs.map((c, k) => ({ ...c, ts: t - 4000 + k * 1500 })) }, ua);
  }
  setNow(now);
}
