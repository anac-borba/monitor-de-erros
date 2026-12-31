/** Cria ou tira uma pessoa do painel.
 *  Uso: MONITOR=https://seu-monitor TOKEN=token-do-painel node scripts/pessoa.mjs criar "Ana" admin
 *       MONITOR=... TOKEN=... node scripts/pessoa.mjs tirar "Ana" */
import { createInterface } from "node:readline/promises";

const [acao, nome, papel = "leitura"] = process.argv.slice(2), { MONITOR, TOKEN } = process.env;
if (!MONITOR || !TOKEN || !nome || !["criar", "tirar"].includes(acao)) {
  console.error('Uso: MONITOR=https://... TOKEN=... node scripts/pessoa.mjs criar "Ana" [admin|leitura]');
  process.exit(1);
}
const pedir = async (method, caminho, corpo) => {
  const r = await fetch(new URL(caminho, MONITOR), { method, headers: { "X-Admin-Token": TOKEN, "Content-Type": "application/json" }, body: corpo && JSON.stringify(corpo) });
  const resposta = await r.json();
  if (!r.ok) { console.error(resposta.error); process.exit(1); }
  return resposta;
};
if (acao === "tirar") {
  await pedir("DELETE", `/api/pessoas/${encodeURIComponent(nome)}`);
  console.log(`${nome} não entra mais no painel.`);
} else {
  const linha = createInterface({ input: process.stdin, output: process.stdout });
  const senha = process.env.SENHA ?? await linha.question("Senha, com pelo menos 12 caracteres: ");
  linha.close();
  const p = await pedir("POST", "/api/pessoas", { nome, papel, senha });
  console.log(`\nConta criada: ${p.nome}, ${p.papel}\n\nNo app de códigos do celular, escolha digitar a chave:\n  ${p.segredo}\n\nEla não aparece de novo. Endereço para gerar um QR code:\n  ${p.endereco}`);
}
