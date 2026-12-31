import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Acessos } from "./acessos.ts";
import { cofreSqlite } from "./cofre.ts";
import { impedido, Portaria, Recusa, type Quem } from "./pessoas.ts";
import { panelPolicy } from "./politica.ts";
import { RateLimiter } from "./ratelimit.ts";
import { InputError, type Monitor } from "./store.ts";

const ROOT = new URL("..", import.meta.url);
const file = (p: string) => readFileSync(new URL(p, ROOT));
const MAX_BODY = 64 * 1024;
const MAX_MAP = 20 * 1024 * 1024;

function parseJson(text: string): any {
  let body: unknown;
  try { body = JSON.parse(text); } catch { throw new InputError("JSON inválido"); }
  if (!body || typeof body !== "object") throw new InputError("JSON inválido");
  return body;
}

export interface Options {
  adminToken?: string; perMinute?: number; demo?: boolean;
  /** Só confie no X-Forwarded-For atrás de um proxy seu; senão qualquer um troca de IP a cada envio e fura o limite. */
  trustProxy?: boolean;
  /** Recebe o texto do aviso quando alguém erra o token muitas vezes. */
  onLock?: (text: string) => void;
}

export function createApp(mon: Monitor, opt: Options = {}) {
  const clientIp = (req: IncomingMessage) =>
    (opt.trustProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",")[0]!.trim() : "") || req.socket.remoteAddress || "";
  const byKey = new RateLimiter(opt.perMinute ?? 120);
  const byIp = new RateLimiter((opt.perMinute ?? 120) * 2);
  const acessos = new Acessos(mon.db, opt.onLock);
  const static_ = {
    "/": ["public/index.html", "text/html; charset=utf-8"],
    "/sdk.js": ["sdk/monitor.js", "text/javascript; charset=utf-8"],
    "/demo": ["public/demo.html", "text/html; charset=utf-8"],
  } as Record<string, [string, string]>;

  const send = (res: ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff", ...headers });
    res.end(body === undefined ? "" : JSON.stringify(body));
  };

  const readBody = (req: IncomingMessage, limit = MAX_BODY) => new Promise<string>((ok, fail) => {
    let size = 0; const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => { size += c.length; if (size <= limit) chunks.push(c); else chunks.length = 0; });
    req.on("end", () => size > limit ? fail(new InputError("grande demais", 413)) : ok(Buffer.concat(chunks).toString("utf8")));
    req.on("error", fail);
  });

  const portaria = opt.adminToken ? new Portaria(cofreSqlite(mon.db), opt.adminToken) : null;
  const semToken: Quem = { nome: null, pode: { ler: true, mudar: true, pessoas: false } };

  return createServer(async (req, res) => {
    const [path = "/", query = ""] = (req.url ?? "/").split("?", 2);
    const params = new URLSearchParams(query);
    if (path === "/healthz") return send(res, 200, { ok: true });
    try {
      const ing = path.match(/^\/api\/([A-Za-z0-9_-]{6,64})\/events$/);
      if (ing) {
        const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "POST" };
        if (req.method === "OPTIONS") return send(res, 204, undefined, cors);
        if (req.method !== "POST") return send(res, 405, { error: "use POST" }, cors);
        const key = ing[1]!, ip = clientIp(req);
        if (!mon.projectByKey(key)) return send(res, 404, { error: "projeto não encontrado" }, cors);
        if (!byKey.take(key) || !byIp.take(ip)) return send(res, 429, { error: "muitos eventos" }, { ...cors, "Retry-After": "60" });
        let body: any;
        try { body = JSON.parse(await readBody(req)); } catch (e: any) { return send(res, e.status ?? 400, { error: e.status ? "evento grande demais" : "JSON inválido" }, cors); }
        if (!body || typeof body !== "object" || typeof body.message !== "string") return send(res, 400, { error: "falta a mensagem" }, cors);
        const r = mon.ingest(key, body, req.headers["user-agent"]);
        return send(res, 202, { id: r.issueId }, cors);
      }

      if (req.method === "GET" && static_[path]) {
        const [p, type] = static_[path]!;
        if (path === "/demo" && !opt.demo) return send(res, 404, { error: "não encontrado" });
        const body = file(p);
        const policy: Record<string, string> = path === "/" ? { "Content-Security-Policy": panelPolicy(body.toString("utf8")), "Referrer-Policy": "no-referrer" } : {};
        res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", ...policy });
        return res.end(body);
      }
      if (path === "/demo/api/pedido" && opt.demo) return send(res, 500, { error: "falha simulada no servidor" });

      if (path.startsWith("/api/")) {
        let quem: Quem | null = semToken;
        if (portaria) {
          const ip = clientIp(req), ua = req.headers["user-agent"], espera = acessos.espera(ip);
          if (espera) return send(res, 429, { error: `muitas tentativas; tente de novo em ${Math.ceil(espera / 60)} min` }, { "Retry-After": String(espera) });
          if (path === "/api/entrar" && req.method === "POST") {
            const sessao = await portaria.entrar(parseJson(await readBody(req)));
            if (sessao) return send(res, 200, sessao);
            acessos.recusou(ip, ua);
            return send(res, 401, { error: "nome, senha ou código errado" });
          }
          quem = await portaria.quem(req.headers["x-admin-token"]?.toString());
          if (!quem) { if (req.headers["x-admin-token"]) acessos.recusou(ip, ua); return send(res, 401, { error: "token inválido" }); }
          const motivo = impedido(quem, req.method ?? "GET", path);
          if (motivo) return send(res, quem.pode.ler ? 403 : 401, { error: motivo });
          if (path === "/api/projects" && req.method === "GET") acessos.entrou(ip, ua);
          if (path === "/api/pessoas" && req.method === "GET") return send(res, 200, await portaria.listar());
          if (path === "/api/pessoas" && req.method === "POST") return send(res, 201, await portaria.criar(parseJson(await readBody(req))));
          const uma = path.match(/^\/api\/pessoas\/([^/]+)$/);
          if (uma && req.method === "DELETE") { await portaria.tirar(decodeURIComponent(uma[1]!)); return send(res, 200, { ok: true }); }
        }
        if (req.method === "GET" && path === "/api/eu") return send(res, 200, { nome: quem.nome, mudar: quem.pode.mudar });
        if (req.method === "GET" && path === "/api/acessos") return send(res, 200, acessos.lista());
        if (req.method === "GET" && path === "/api/projects") return send(res, 200, mon.projects());
        if (req.method === "POST" && path === "/api/projects") {
          const b = parseJson(await readBody(req));
          if (typeof b.name !== "string" || !b.name.trim()) throw new InputError("informe o nome do projeto");
          if (b.origin && !/^https?:\/\/[^/\s]+$/.test(String(b.origin))) throw new InputError("o endereço deve ser como https://exemplo.com");
          return send(res, 201, mon.createProject(String(b.name ?? ""), b.origin ? String(b.origin) : undefined));
        }
        const maps = path.match(/^\/api\/projects\/(\d+)\/sourcemaps$/);
        if (req.method === "GET" && maps) return send(res, 200, mon.sourceMaps(Number(maps[1])));
        if (req.method === "POST" && maps) {
          mon.addSourceMap(Number(maps[1]), params.get("release") ?? "", params.get("file") ?? "", await readBody(req, MAX_MAP));
          return send(res, 201, { ok: true });
        }
        const list = path.match(/^\/api\/projects\/(\d+)\/issues$/);
        if (req.method === "GET" && list) return send(res, 200, mon.issues(Number(list[1]), params.get("status") ?? "unresolved", params.get("q") ?? ""));
        const one = path.match(/^\/api\/issues\/(\d+)$/);
        if (req.method === "GET" && one) { const d = mon.issue(Number(one[1])); return d ? send(res, 200, d) : send(res, 404, { error: "não encontrado" }); }
        const st = path.match(/^\/api\/issues\/(\d+)\/(resolve|ignore|reopen)$/);
        if (req.method === "POST" && st) {
          const map = { resolve: "resolved", ignore: "ignored", reopen: "unresolved" } as const;
          return mon.setStatus(Number(st[1]), map[st[2] as keyof typeof map]) ? send(res, 200, { ok: true }) : send(res, 404, { error: "não encontrado" });
        }
      }
      send(res, 404, { error: "não encontrado" });
    } catch (e: any) {
      if (res.headersSent) return res.destroy();
      if (e instanceof InputError || e instanceof Recusa) return send(res, e.status, { error: e.message });
      if (e instanceof URIError) return send(res, 400, { error: "endereço inválido" });
      console.error(e);
      send(res, 500, { error: "erro interno" });
    }
  });
}
