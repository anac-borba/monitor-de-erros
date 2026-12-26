import { createHash } from "node:crypto";
import { culprit, fingerprint } from "./fingerprint.ts";
import { scrub } from "./scrub.ts";
import { parseStack, type Frame } from "./stack.ts";
import { parseUA } from "./useragent.ts";

export interface IncomingEvent {
  type?: string; message?: string; stack?: string; url?: string; release?: string; user?: string;
  breadcrumbs?: Array<{ ts?: number; kind?: string; text?: string }>; tags?: Record<string, string>;
}

export interface PreparedEvent {
  ts: number; type: string; message: string; release: string | null; frames: Frame[]; fp: string; culprit: string; url: string | null;
  browser: string; os: string; userHash: string | null; breadcrumbs: Array<{ ts: number; kind: string; text: string | undefined }>;
  tags: Record<string, string | undefined>;
}

export const clip = (s: unknown, n: number) => (s == null ? null : String(s).slice(0, n));

/** Quem identifica a pessoa por um objeto ({ id: 1 }) não pode ter todo mundo contado como a mesma. */
const userKey = (u: unknown): string => (u == null || u === "" ? "" : typeof u === "object" ? JSON.stringify(u) : String(u));

export function prepareEvent(e: IncomingEvent, o: { now: number; salt: string; origin?: string | null; userAgent?: string;
  toSource?: (release: string | null, frames: Frame[]) => Frame[] }): PreparedEvent {
  const type = clip(e.type, 80) || "Error";
  const message = scrub(clip(e.message, 1000) || "(sem mensagem)");
  const release = clip(e.release, 60);
  const parsed = parseStack(scrub(clip(e.stack, 20000)), o.origin ?? undefined).map((f) => ({ ...f, file: scrub(f.file) }));
  const frames = o.toSource ? o.toSource(release, parsed) : parsed;
  return {
    ts: o.now, type, message, release, frames, fp: fingerprint(type, message, frames), culprit: culprit(frames),
    url: scrub(clip(e.url, 500)) ?? null, ...parseUA(o.userAgent),
    userHash: userKey(e.user) ? createHash("sha256").update(o.salt + userKey(e.user)).digest("hex").slice(0, 12) : null,
    breadcrumbs: (Array.isArray(e.breadcrumbs) ? e.breadcrumbs : []).filter((b) => b && typeof b === "object").slice(-20)
      .map((b) => ({ ts: Number(b.ts) || o.now, kind: clip(b.kind, 20) || "log", text: scrub(clip(b.text, 300)) })),
    tags: Object.fromEntries(Object.entries(e.tags && typeof e.tags === "object" ? e.tags : {}).slice(0, 20)
      .map(([k, v]) => [clip(k, 40)!, scrub(clip(v, 200))])),
  };
}
