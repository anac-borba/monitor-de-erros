import { createHash } from "node:crypto";

export function panelPolicy(html: string): string {
  const start = html.indexOf("<script>") + "<script>".length;
  const hash = createHash("sha256").update(html.slice(start, html.indexOf("</script>", start))).digest("base64");
  return `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`;
}
