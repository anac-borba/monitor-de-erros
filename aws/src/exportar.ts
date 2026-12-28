import { idDe, listarPorSituacao, type Situacao } from "./dados.ts";
import { PROJETOS } from "./projetos.ts";

const SITUACOES: Record<Situacao, string> = { unresolved: "aberto", resolved: "resolvido", ignored: "ignorado" };
const data = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : null);

/** O tipo vem do site, então só passa o que tem cara de nome de erro. O resto vira "Outro". */
const tipoLimpo = (t: string) => (/^[A-Z][A-Za-z]{0,30}(Error|Exception)$|^Error$/.test(t) ? t : "Outro");

/** O que o Armazém de Dados pode ler: contagens e datas. A mensagem, o endereço e o código do erro não saem daqui. */
export async function handler() {
  const lido_em = data(Date.now()), erros: object[] = [], projetos: object[] = [];
  for (const [nome, chave, repositorio] of PROJETOS) {
    let total = 0;
    for (const situacao of Object.keys(SITUACOES) as Situacao[]) {
      for (const e of await listarPorSituacao(idDe(chave), situacao)) {
        total++;
        erros.push({ erro: e.id.toString(36), site: chave, tipo: tipoLimpo(e.type), situacao: SITUACOES[situacao], vezes: e.count, pessoas: e.users,
          primeira_vez_em: data(e.first_seen), ultima_vez_em: data(e.last_seen), resolvido_em: data(e.resolved_at), voltou_em: data(e.regressed_at) });
      }
    }
    projetos.push({ site: chave, nome, repositorio, erros: total });
  }
  return { lido_em, projetos, erros };
}
