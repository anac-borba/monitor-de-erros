import { createHash } from "node:crypto";
import { cleanFile, type Frame } from "./stack.ts";

export function normalizeMessage(msg: string): string {
  return msg
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>")
    .replace(/\b[0-9a-f]{16,}\b/gi, "<hex>")
    .replace(/(["'`]).*?\1/g, "<texto>")
    .replace(/\d+/g, "<n>")
    .slice(0, 200);
}

export function fingerprint(type: string, message: string, frames: Frame[]): string {
  const own = frames.filter((f) => f.inApp).slice(0, 3);
  const basis = own.length
    ? [type, ...own.map((f) => cleanFile(f.file) + ":" + f.fn)]
    : [type, normalizeMessage(message)];
  return createHash("sha1").update(basis.join("|")).digest("hex").slice(0, 16);
}

export function culprit(frames: Frame[]): string {
  const f = frames.find((x) => x.inApp) || frames[0];
  return f ? `${f.fn} em ${cleanFile(f.file)}` : "";
}
