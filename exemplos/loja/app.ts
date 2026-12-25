import { atualizarResumo, type Item } from "./carrinho.ts";

const carrinho: Item[] = [{ nome: "Caneca", quantidade: 2 }];

export function aoClicar(): string {
  return atualizarResumo(carrinho);
}

(globalThis as unknown as { loja: { aoClicar: typeof aoClicar } }).loja = { aoClicar };
