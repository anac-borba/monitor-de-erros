// Servidor HTTP: recebe eventos do SDK, serve o painel, o SDK e a página de demonstração.
import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { RateLimiter } from "./ratelimit.ts";
import type { Monitor } from "./store.ts";

const ROOT = new URL("..", import.meta.url);
const file = (p: string) => readFileSync(new URL(p, ROOT));
const MAX_BODY = 64 * 1024;

export interface Options {
  adminToken?: string; perMinute?: number; demo?: boolean;
  /** Só confie no X-Forwarded-For atrás de um proxy seu; senão qualquer um troca de IP a cada envio e fura o limite. */
  trustProxy?: boolean;
}

export function createApp(mon: Monitor, opt: Options = {}) {
  const clientIp = (req: IncomingMessage) =>
    (opt.trustProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",")[0]!.trim() : "") || req.socket.remoteAddress || "";
  const byKey = new RateLimiter(opt.perMinute ?? 120);
  const byIp = new RateLimiter((opt.perMinute ?? 120) * 2);
  const static_ = {
    "/": ["public/index.html", "text/html; charset=utf-8"],
    "/sdk.js": ["sdk/monitor.js", "text/javascript; charset=utf-8"],
    "/demo": ["public/demo.html", "text/html; charset=utf-8"],
  } as Record<string, [string, string]>;

  const send = (res: ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff", ...headers });
    res.end(body === undefined ? "" : JSON.stringify(body));
  };

  const readBody = (req: IncomingMessage) => new Promise<string>((ok, fail) => {
    let size = 0; const chunks: Buffer[] = [];
    // Passou do limite: para de guardar, mas continua lendo para conseguir responder 413 ao cliente.
    req.on("data", (c: Buffer) => { size += c.length; if (size <= MAX_BODY) chunks.push(c); });
    req.on("end", () => size > MAX_BODY ? fail(Object.assign(new Error("grande demais"), { status: 413 })) : ok(Buffer.concat(chunks).toString("utf8")));
    req.on("error", fail);
  });

  const isAdmin = (req: IncomingMessage) => {
    if (!opt.adminToken) return true;
    const got = Buffer.from(String(req.headers["x-admin-token"] ?? "")), want = Buffer.from(opt.adminToken);
    return got.length === want.length && timingSafeEqual(got, want);
  };

  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const path = url.pathname;
    if (path === "/healthz") return send(res, 200, { ok: true });
    try {
      // Ingestão: aberta a qualquer site (CORS), protegida pela chave do projeto e por limite de envios.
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
        res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" });
        return res.end(file(p));
      }
      if (path === "/demo/api/pedido" && opt.demo) return send(res, 500, { error: "falha simulada no servidor" });

      // Painel: exige o token de administração, se houver.
      if (path.startsWith("/api/")) {
        if (!isAdmin(req)) return send(res, 401, { error: "token inválido" });
        if (req.method === "GET" && path === "/api/projects") return send(res, 200, mon.projects());
        if (req.method === "POST" && path === "/api/projects") {
          const b = JSON.parse((await readBody(req)) || "{}");
          return send(res, 201, mon.createProject(String(b.name ?? ""), b.origin ? String(b.origin) : undefined));
        }
        const list = path.match(/^\/api\/projects\/(\d+)\/issues$/);
        if (req.method === "GET" && list) return send(res, 200, mon.issues(Number(list[1]), url.searchParams.get("status") ?? "unresolved", url.searchParams.get("q") ?? ""));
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
      console.error(e);
      send(res, 500, { error: "erro interno" });
    }
  });
}
