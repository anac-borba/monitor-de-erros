export interface Origin { file: string; line: number; col: number; name: string | null; context: SourceLine[] }
export interface SourceLine { n: number; text: string }
interface Segment { col: number; source: number; line: number; origCol: number; name: number }

const DIGITS = new Map([..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"].map((c, i) => [c, i]));

export function decodeVlq(text: string): number[] {
  const out: number[] = [];
  let value = 0, shift = 0;
  for (const c of text) {
    const digit = DIGITS.get(c);
    if (digit === undefined || shift > 30) throw new Error("source map inválido: mapeamento corrompido");
    value += (digit & 31) * 2 ** shift;
    if (digit & 32) { shift += 5; continue; }
    out.push(value % 2 ? -Math.floor(value / 2) : value / 2);
    value = shift = 0;
  }
  if (shift) throw new Error("source map inválido: mapeamento cortado");
  return out;
}

const cleanSource = (s: string) => s.replace(/^webpack:\/\/[^/]*\//, "").replace(/^(?:\.{1,2}\/)+/, "").replace(/[?#].*$/, "");

export class SourceMap {
  private lines: Segment[][];
  private sources: string[];
  private names: string[];
  private contents: Array<string[] | null>;

  constructor(text: string) {
    let map: any;
    try { map = JSON.parse(text.replace(/^\)\]\}'[^\n]*\n/, "")); } catch { throw new Error("source map inválido: não é JSON"); }
    if (map?.version !== 3 || typeof map.mappings !== "string" || !Array.isArray(map.sources)) throw new Error("source map inválido: esperado a versão 3");
    const root = map.sourceRoot ? String(map.sourceRoot).replace(/\/?$/, "/") : "";
    this.sources = map.sources.map((s: unknown) => cleanSource(root + String(s ?? "?")));
    this.names = Array.isArray(map.names) ? map.names.map(String) : [];
    this.contents = this.sources.map((_, i) => (typeof map.sourcesContent?.[i] === "string" ? map.sourcesContent[i].split(/\r?\n/) : null));
    let source = 0, line = 0, origCol = 0, name = 0;
    this.lines = map.mappings.split(";").map((group: string) => {
      let col = 0;
      const segments: Segment[] = [];
      for (const part of group.split(",")) {
        if (!part) continue;
        const v = decodeVlq(part);
        col += v[0] ?? 0;
        if (v.length < 4) { segments.push({ col, source: -1, line: 0, origCol: 0, name: -1 }); continue; }
        source += v[1]!; line += v[2]!; origCol += v[3]!;
        if (v.length > 4) name += v[4]!;
        segments.push({ col, source, line, origCol, name: v.length > 4 ? name : -1 });
      }
      return segments.sort((a, b) => a.col - b.col);
    });
  }

  find(line: number, col: number): Origin | null {
    const segments = this.lines[line - 1];
    if (!segments?.length) return null;
    let low = 0, high = segments.length - 1, best = -1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (segments[mid]!.col <= col - 1) { best = mid; low = mid + 1; } else high = mid - 1;
    }
    const s = segments[best];
    if (!s || !this.sources[s.source]) return null;
    const text = this.contents[s.source], context: SourceLine[] = [];
    if (text) for (let n = Math.max(0, s.line - 3); n <= Math.min(text.length - 1, s.line + 3); n++) context.push({ n: n + 1, text: text[n]!.slice(0, 200) });
    return { file: this.sources[s.source]!, line: s.line + 1, col: s.origCol + 1, name: this.names[s.name] ?? null, context };
  }
}
