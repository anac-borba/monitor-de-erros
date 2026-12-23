// Substitui node:sqlite no navegador com o sql.js (o SQLite compilado para WebAssembly),
// implementando só a parte da API DatabaseSync que o monitor usa.
import type { Database, SqlValue } from 'sql.js';

let SQL: { Database: new () => Database } | null = null;
export function prepararSqlite(modulo: { Database: new () => Database }) { SQL = modulo; }

type Linha = Record<string, SqlValue>;

export class DatabaseSync {
  private db: Database;
  constructor(_caminho?: string) {
    if (!SQL) throw new Error('chame prepararSqlite antes');
    this.db = new SQL.Database();
  }
  exec(sql: string) {
    // O sql.js roda em memória: o modo WAL não se aplica.
    this.db.exec(sql.replace(/PRAGMA journal_mode=WAL;?/i, ''));
  }
  prepare(sql: string) {
    const db = this.db;
    const comParametros = (params: unknown[]) => {
      const st = db.prepare(sql);
      st.bind(params.map((p) => (p === undefined ? null : p)) as SqlValue[]);
      return st;
    };
    return {
      run(...params: unknown[]) {
        const st = comParametros(params);
        st.step(); st.free();
        const id = db.exec('SELECT last_insert_rowid() AS id')[0]?.values[0]?.[0] ?? 0;
        return { changes: db.getRowsModified(), lastInsertRowid: Number(id) };
      },
      get(...params: unknown[]): Linha | undefined {
        const st = comParametros(params);
        const r = st.step() ? st.getAsObject() : undefined;
        st.free();
        return r;
      },
      all(...params: unknown[]): Linha[] {
        const st = comParametros(params);
        const r: Linha[] = [];
        while (st.step()) r.push(st.getAsObject());
        st.free();
        return r;
      },
    };
  }
}
