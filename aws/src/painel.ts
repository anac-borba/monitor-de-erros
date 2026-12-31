import { textSender } from "../../src/alerts.ts";
import { rede } from "../../src/acessos.ts";
import { impedido, Portaria, Recusa } from "../../src/pessoas.ts";
import { panelPolicy } from "../../src/politica.ts";
import { cofre } from "./cofre.ts";
import { anotarAcesso, anotarFalha, criarProjeto, espera, listarAcessos, listarProblemas, listarProjetos, mudarSituacao, verProblema, type Situacao } from "./dados.ts";
import { corpoDe, responder, type Pedido } from "./http.ts";
import { segredos } from "./segredos.ts";
import { situacao } from "./situacao.ts";

declare const PAINEL_HTML: string;
declare const SDK_JS: string;
declare const SITUACAO_HTML: string;

const SITUACOES: Record<string, Situacao> = { resolve: "resolved", ignore: "ignored", reopen: "unresolved" };
const portarias = new Map<string, Portaria>();
const lerJson = (pedido: Pedido): any => { try { return JSON.parse(corpoDe(pedido)); } catch { return null; } };
const paginas: Record<string, [string, string, Record<string, string>]> = {
  "/": [PAINEL_HTML, "text/html; charset=utf-8", { "Content-Security-Policy": panelPolicy(PAINEL_HTML), "Referrer-Policy": "no-referrer" }],
  "/situacao": [SITUACAO_HTML, "text/html; charset=utf-8", { "Content-Security-Policy": panelPolicy(SITUACAO_HTML), "Referrer-Policy": "no-referrer" }],
  "/sdk.js": [SDK_JS, "text/javascript; charset=utf-8", {}],
};

export async function handler(pedido: Pedido) {
  const { method, sourceIp } = pedido.requestContext.http, caminho = pedido.rawPath, ua = pedido.headers["user-agent"];
  const pagina = method === "GET" && Object.hasOwn(paginas, caminho) ? paginas[caminho] : undefined;
  if (pagina) {
    const [body, tipo, extra] = pagina;
    return { statusCode: 200, headers: { "Content-Type": tipo, "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", ...extra }, body };
  }
  if (method === "GET" && caminho === "/situacao.json") return responder(200, await situacao(), { "Cache-Control": "public, max-age=300" });
  if (!caminho.startsWith("/api/")) return responder(404, { error: "não encontrado" });

  const valores = await segredos("token", "webhook", "segredo-avisos"), token = valores.get("token");
  if (!token) return responder(503, { error: "falta configurar o token do painel" });
  const falta = await espera(sourceIp);
  if (falta) return responder(429, { error: `muitas tentativas; tente de novo em ${Math.ceil(falta / 60)} min` }, { "Retry-After": String(falta) });
  const portaria = portarias.get(token) ?? new Portaria(cofre, token);
  portarias.set(token, portaria);
  const recebido = pedido.headers["x-admin-token"], entrando = method === "POST" && caminho === "/api/entrar";
  const sessao = entrando ? await portaria.entrar(lerJson(pedido)) : null;
  if (sessao) return responder(200, sessao);
  const quem = entrando ? null : await portaria.quem(recebido);
  if (!quem) {
    if (recebido || entrando) {
      await anotarAcesso("recusado", sourceIp, ua);
      if (await anotarFalha(sourceIp)) {
        await anotarAcesso("bloqueado", sourceIp, ua);
        await textSender(valores.get("webhook"), valores.get("segredo-avisos"))(`**Tentativa de entrar no painel** bloqueada por 15 minutos (${rede(sourceIp)})`);
      }
    }
    return responder(401, { error: entrando ? "nome, senha ou código errado" : "token inválido" });
  }
  const motivo = impedido(quem, method, caminho);
  if (motivo) return responder(quem.pode.ler ? 403 : 401, { error: motivo });
  if (method === "GET" && caminho === "/api/eu") return responder(200, { nome: quem.nome, mudar: quem.pode.mudar });
  try {
    if (method === "GET" && caminho === "/api/pessoas") return responder(200, await portaria.listar());
    if (method === "POST" && caminho === "/api/pessoas") return responder(201, await portaria.criar(lerJson(pedido)));
    const uma = caminho.match(/^\/api\/pessoas\/([^/]+)$/);
    if (method === "DELETE" && uma) { await portaria.tirar(decodeURIComponent(uma[1]!)); return responder(200, { ok: true }); }
  } catch (e) {
    if (e instanceof Recusa) return responder(e.status, { error: e.message });
    throw e;
  }

  if (method === "GET" && caminho === "/api/projects") {
    await anotarAcesso("entrou", sourceIp, ua);
    return responder(200, await listarProjetos());
  }
  if (method === "GET" && caminho === "/api/acessos") return responder(200, await listarAcessos());
  if (method === "POST" && caminho === "/api/projects") {
    let b: any;
    try { b = JSON.parse(corpoDe(pedido)); } catch { return responder(400, { error: "JSON inválido" }); }
    if (typeof b?.name !== "string" || !b.name.trim()) return responder(400, { error: "informe o nome do projeto" });
    if (b.origin && !/^https?:\/\/[^/\s]+$/.test(String(b.origin))) return responder(400, { error: "o endereço deve ser como https://exemplo.com" });
    return responder(201, await criarProjeto(b.name.trim(), b.origin ? String(b.origin) : undefined));
  }
  const lista = caminho.match(/^\/api\/projects\/(\d+)\/issues$/);
  if (method === "GET" && lista) {
    const p = new URLSearchParams(pedido.rawQueryString ?? "");
    return responder(200, await listarProblemas(Number(lista[1]), p.get("status") ?? "unresolved", p.get("q") ?? ""));
  }
  const um = caminho.match(/^\/api\/issues\/(\d+)$/);
  if (method === "GET" && um) {
    const problema = await verProblema(Number(um[1]));
    return problema ? responder(200, problema) : responder(404, { error: "não encontrado" });
  }
  const mudar = caminho.match(/^\/api\/issues\/(\d+)\/(resolve|ignore|reopen)$/);
  if (method === "POST" && mudar) return await mudarSituacao(Number(mudar[1]), SITUACOES[mudar[2]!]!) ? responder(200, { ok: true }) : responder(404, { error: "não encontrado" });
  return responder(404, { error: "não encontrado" });
}
