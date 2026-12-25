export interface Item { nome: string; quantidade: number; produto?: { preco: number } }

export function somaCarrinho(itens: Item[]): number {
  let total = 0;
  for (const item of itens) {
    total += item.produto!.preco * item.quantidade;
  }
  return total;
}

export function atualizarResumo(itens: Item[]): string {
  const total = somaCarrinho(itens);
  return total.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
