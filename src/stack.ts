import type { SourceLine } from "./sourcemap.ts";

export interface Frame { fn: string; file: string; line: number | null; col: number | null; inApp: boolean; context?: SourceLine[]; built?: string }

const V8 = /^\s*at (?:(?:async )?(?:new )?(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/;
const GECKO = /^\s*(.*?)@(.+?):(\d+):(\d+)\s*$/;
const VENDOR = /node_modules|\/vendor|cdn\.|cdnjs|unpkg\.com|jsdelivr|extension:\/\/|<anonymous>|native code/;

export function parseStack(stack: string | undefined | null, appOrigin?: string): Frame[] {
  if (!stack) return [];
  const frames: Frame[] = [];
  for (const raw of stack.split("\n").slice(0, 60)) {
    const m = V8.exec(raw) || GECKO.exec(raw);
    if (!m) continue;
    const fn = (m[1] || "").replace(/^.*\[as ([^\]]+)\]$/, "$1").replace(/^Object\./, "").trim() || "(anônima)";
    const file = m[2] || "";
    const inApp = !VENDOR.test(file) && (!appOrigin || file.startsWith(appOrigin) || !/^https?:/.test(file));
    frames.push({ fn, file, line: Number(m[3]) || null, col: Number(m[4]) || null, inApp });
  }
  return frames;
}

export function cleanFile(file: string): string {
  let f = file.replace(/^[a-z-]+:\/\/[^/]+\//i, "").replace(/[?#].*$/, "");
  f = f.replace(/[.-][0-9a-f]{6,}(?=\.(?:m?js|ts|jsx|tsx)$)/i, "").replace(/[.-][A-Za-z0-9_]{8}(?=\.(?:m?js)$)/, "");
  return f || file;
}
