export interface Pedido {
  rawPath: string; rawQueryString?: string; headers: Record<string, string | undefined>; body?: string; isBase64Encoded?: boolean;
  requestContext: { http: { method: string; sourceIp: string } };
}

export const corpoDe = (p: Pedido) => Buffer.from(p.body ?? "", p.isBase64Encoded ? "base64" : "utf8").toString("utf8");

export const responder = (statusCode: number, corpo?: unknown, headers: Record<string, string> = {}) => ({
  statusCode, headers: { "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff", ...headers },
  body: corpo === undefined ? "" : JSON.stringify(corpo),
});
