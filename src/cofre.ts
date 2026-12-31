import type { DatabaseSync } from "node:sqlite";
import type { Cofre, Pessoa } from "./pessoas.ts";

export function cofreSqlite(db: DatabaseSync): Cofre {
  db.exec(`CREATE TABLE IF NOT EXISTS pessoas (chave TEXT PRIMARY KEY, nome TEXT NOT NULL, papel TEXT NOT NULL, sal TEXT NOT NULL, senha TEXT NOT NULL,
    segredo TEXT NOT NULL, versao TEXT NOT NULL, ultimo INTEGER NOT NULL, criada_em INTEGER NOT NULL)`);
  const ler = db.prepare("SELECT * FROM pessoas WHERE chave = ?"), listar = db.prepare("SELECT * FROM pessoas ORDER BY criada_em");
  const gravar = db.prepare("INSERT OR REPLACE INTO pessoas (chave, nome, papel, sal, senha, segredo, versao, ultimo, criada_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const apagar = db.prepare("DELETE FROM pessoas WHERE chave = ?"), usar = db.prepare("UPDATE pessoas SET ultimo = ? WHERE chave = ? AND ultimo < ?");
  return {
    ler: async (c) => ler.get(c) as unknown as Pessoa | undefined,
    listar: async () => listar.all() as unknown as Pessoa[],
    gravar: async (c, p) => { gravar.run(c, p.nome, p.papel, p.sal, p.senha, p.segredo, p.versao, p.ultimo, p.criada_em); },
    apagar: async (c) => apagar.run(c).changes > 0,
    usar: async (c, passo) => usar.run(passo, c, passo).changes > 0,
  };
}
