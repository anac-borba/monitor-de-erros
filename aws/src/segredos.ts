import { GetParametersCommand, SSMClient } from "@aws-sdk/client-ssm";

const PREFIXO = "/monitor-de-erros/";
const DURACAO = 5 * 60_000;
const ssm = new SSMClient({});
let guardados: { ate: number; valores: Map<string, string> } | undefined;

export async function segredos(...nomes: string[]): Promise<Map<string, string>> {
  if (guardados && guardados.ate > Date.now()) return guardados.valores;
  const r = await ssm.send(new GetParametersCommand({ Names: nomes.map((n) => PREFIXO + n), WithDecryption: true }));
  const valores = new Map((r.Parameters ?? []).map((p) => [p.Name!.slice(PREFIXO.length), p.Value!]));
  guardados = { ate: Date.now() + DURACAO, valores };
  return valores;
}
