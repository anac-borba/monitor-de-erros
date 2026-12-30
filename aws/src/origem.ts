import { culprit } from "../../src/fingerprint.ts";
import { scrub } from "../../src/scrub.ts";
import { SourceMap, type SourceLine } from "../../src/sourcemap.ts";
import type { PreparedEvent } from "../../src/evento.ts";
import type { Frame } from "../../src/stack.ts";

const MAXIMO = 6 * 1024 * 1024;
const PRAZO = 4000;
const LEMBRAR = 10 * 60_000;
const ARQUIVOS = 3;
const LINHA = 300;

interface Fonte { mapa?: SourceMap; linhas?: string[] }
const lembrados = new Map<string, { ate: number; fonte: Promise<Fonte> }>();

async function baixar(url: string): Promise<string | null> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(PRAZO), redirect: "error", headers: { "User-Agent": "monitor-de-erros" } });
    if (!r.ok || !r.body || Number(r.headers.get("content-length") ?? 0) > MAXIMO) return null;
    const partes: Uint8Array[] = [];
    let total = 0;
    for await (const parte of r.body) {
      total += parte.length;
      if (total > MAXIMO) return null;
      partes.push(parte);
    }
    return Buffer.concat(partes).toString("utf8");
  } catch { return null; }
}

async function buscar(url: string): Promise<Fonte> {
  const mapa = await baixar(`${url}.map`);
  if (mapa) try { return { mapa: new SourceMap(mapa) }; } catch {}
  return { linhas: (await baixar(url))?.split(/\r?\n/) };
}

function fonteDe(url: string, agora: number): Promise<Fonte> {
  const antes = lembrados.get(url);
  if (antes && antes.ate > agora) return antes.fonte;
  if (lembrados.size >= 10) lembrados.delete(lembrados.keys().next().value!);
  const fonte = buscar(url);
  lembrados.set(url, { ate: agora + LEMBRAR, fonte });
  return fonte;
}

/** Só devolve um endereço que está no site do próprio projeto. */
export function noSite(arquivo: string, origem: string | null | undefined): string | null {
  if (!origem?.startsWith("https://")) return null;
  try {
    const u = new URL(arquivo);
    return u.origin === origem && !u.username && !u.password && /\.m?js$/.test(u.pathname) ? u.origin + u.pathname : null;
  } catch { return null; }
}

function emVolta(linhas: string[], linha: number): SourceLine[] | undefined {
  const contexto: SourceLine[] = [];
  for (let n = Math.max(1, linha - 3); n <= Math.min(linhas.length, linha + 3); n++) contexto.push({ n, text: linhas[n - 1]! });
  return linhas[linha - 1] !== undefined && contexto.every((l) => l.text.length <= LINHA) ? contexto : undefined;
}

const limpas = (linhas: SourceLine[]) => linhas.map((l) => ({ n: l.n, text: scrub(l.text) ?? "" }));

/** Troca o ponto no código comprimido pelo ponto no código original, com o mapa que o próprio site publica. */
export async function paraOriginal(ev: PreparedEvent, origem: string | null | undefined, agora = Date.now()): Promise<PreparedEvent> {
  const enderecos = ev.frames.map((f) => (f.line && f.col ? noSite(f.file, origem) : null));
  const escolhidos = [...new Set(enderecos.filter((u) => u !== null))].slice(0, ARQUIVOS);
  if (!escolhidos.length) return ev;
  const fontes = new Map(await Promise.all(escolhidos.map(async (u) => [u, await fonteDe(u, agora)] as const)));
  const pontos = ev.frames.map((f, i) => fontes.get(enderecos[i]!)?.mapa?.find(f.line!, f.col!) ?? null);
  const frames = ev.frames.map((f, i): Frame => {
    const o = pontos[i], linhas = fontes.get(enderecos[i]!)?.linhas;
    if (o) return { fn: pontos[i + 1]?.name ?? f.fn, file: o.file, line: o.line, col: o.col, inApp: f.inApp && !o.file.includes("node_modules/"), context: limpas(o.context), built: `${f.file}:${f.line}:${f.col}` };
    const contexto = linhas && emVolta(linhas, f.line!);
    return contexto ? { ...f, context: limpas(contexto) } : f;
  });
  return { ...ev, frames, culprit: culprit(frames) };
}
