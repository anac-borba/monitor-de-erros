/** Grava num site uma cópia do SDK já ligada ao monitor, em modo privado e só no endereço publicado.
 *  Uso: node scripts/instalar-sdk.mjs <arquivo de destino> <chave do projeto> [--velocidade] */
import { readFileSync, writeFileSync } from "node:fs";

const [destino, chave, opcao] = process.argv.slice(2);
if (!destino || !/^[A-Za-z0-9_-]{6,64}$/.test(chave ?? "")) {
  console.error("Uso: node scripts/instalar-sdk.mjs <arquivo de destino> <chave do projeto>");
  process.exit(1);
}
const sdk = readFileSync(new URL("../sdk/monitor.js", import.meta.url), "utf8").trimEnd();
writeFileSync(destino, `${sdk}
if (location.hostname === "anac-borba.github.io") {
  Monitor.init({ endpoint: "https://81a0hhino9.execute-api.us-east-2.amazonaws.com/api/${chave}/events", private: true${opcao === "--velocidade" ? ", speed: true" : ""} });
}
`);
