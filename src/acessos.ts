import type { DatabaseSync } from "node:sqlite";
import { parseUA } from "./useragent.ts";

const SCHEMA = `CREATE TABLE IF NOT EXISTS acessos (
  id INTEGER PRIMARY KEY, tipo TEXT NOT NULL, rede TEXT NOT NULL, navegador TEXT NOT NULL, primeiro INTEGER NOT NULL, ultimo INTEGER NOT NULL, vezes INTEGER NOT NULL DEFAULT 1
)`;
export const MAX_FALHAS = 10;
export const BLOQUEIO = 15 * 60_000;
const JUNTAR = 3_600_000;
const GUARDAR = 500;

/** Só o começo do endereço: basta para notar um acesso estranho sem guardar o IP de ninguém. */
export function rede(ip: string): string {
  const v4 = ip.match(/^(?:::ffff:)?(\d+)\.(\d+)\.\d+\.\d+$/);
  if (v4) return `${v4[1]}.${v4[2]}.x.x`;
  return ip.includes(":") ? ip.split(":").slice(0, 3).join(":") + "::x" : "desconhecida";
}

export type Tipo = "entrou" | "recusado" | "bloqueado";

/** Registra quem abriu ou tentou abrir o painel, e bloqueia quem erra o token muitas vezes. */
export class Acessos {
  private falhas = new Map<string, { n: number; desde: number }>();

  constructor(private db: DatabaseSync, private avisar: (texto: string) => void = () => {}, private agora = () => Date.now()) { db.exec(SCHEMA); }

  /** Segundos que faltam para este endereço poder tentar de novo. */
  espera(ip: string): number {
    const f = this.falhas.get(ip);
    if (!f || f.n < MAX_FALHAS) return 0;
    return Math.max(0, Math.ceil((f.desde + BLOQUEIO - this.agora()) / 1000));
  }

  recusou(ip: string, ua?: string): void {
    const t = this.agora();
    let f = this.falhas.get(ip);
    if (!f || t - f.desde > BLOQUEIO) f = { n: 0, desde: t };
    f.n++;
    if (f.n === MAX_FALHAS) f.desde = t;
    this.falhas.delete(ip);
    this.falhas.set(ip, f);
    if (this.falhas.size > 5000) this.falhas.delete(this.falhas.keys().next().value!);
    this.anotar("recusado", ip, ua);
    if (f.n !== MAX_FALHAS) return;
    this.anotar("bloqueado", ip, ua);
    const { browser, os } = parseUA(ua);
    this.avisar(`**Tentativa de entrar no painel** bloqueada por 15 minutos depois de ${MAX_FALHAS} tokens errados\n${browser} · ${os} · rede ${rede(ip)}`);
  }

  entrou(ip: string, ua?: string): void { this.falhas.delete(ip); this.anotar("entrou", ip, ua); }

  private anotar(tipo: Tipo, ip: string, ua?: string): void {
    const t = this.agora(), { browser, os } = parseUA(ua), nome = `${browser} · ${os}`;
    const r = this.db.prepare("UPDATE acessos SET ultimo = ?, vezes = vezes + 1 WHERE id = (SELECT id FROM acessos WHERE tipo = ? AND rede = ? AND navegador = ? AND ultimo > ? ORDER BY id DESC LIMIT 1)")
      .run(t, tipo, rede(ip), nome, t - JUNTAR);
    if (r.changes) return;
    this.db.prepare("INSERT INTO acessos (tipo, rede, navegador, primeiro, ultimo) VALUES (?, ?, ?, ?, ?)").run(tipo, rede(ip), nome, t, t);
    this.db.exec(`DELETE FROM acessos WHERE id <= (SELECT MAX(id) FROM acessos) - ${GUARDAR}`);
  }

  lista() { return this.db.prepare("SELECT tipo, rede, navegador, primeiro, ultimo, vezes FROM acessos ORDER BY ultimo DESC, id DESC LIMIT 100").all(); }
}
