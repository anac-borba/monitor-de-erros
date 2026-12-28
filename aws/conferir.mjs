import { FLUXOS } from "./src/vigiados.ts";
import { ORIGEM, PROJETOS } from "./src/projetos.ts";

const API = process.argv[2] ?? "https://81a0hhino9.execute-api.us-east-2.amazonaws.com";
const problemas = [];
const conferir = (certo, texto) => { console.log(`${certo ? "ok  " : "ERRO"} ${texto}`); if (!certo) problemas.push(texto); };

conferir((await fetch(`${API}/`)).ok, "painel abre");
conferir((await fetch(`${API}/api/projects`)).status === 401, "painel recusa quem não tem token");
conferir((await fetch(`${API}/api/chave-que-nao-existe/events`, { method: "POST", body: "{}" })).status === 404, "chave desconhecida é recusada");
for (const [nome, chave, repositorio] of PROJETOS) {
  const { status } = await fetch(`${API}/api/${chave}/events`, { method: "POST", headers: { Origin: ORIGEM }, body: "{}" });
  conferir(status === 400, `${nome}: chave aceita (${status})`);
  conferir(repositorio in FLUXOS, `${nome}: repositório conhecido`);
}
if (problemas.length) process.exit(1);
