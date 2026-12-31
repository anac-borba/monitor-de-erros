import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

export type Papel = "admin" | "leitura";
export interface Pessoa { nome: string; papel: Papel; sal: string; senha: string; segredo: string; versao: string; ultimo: number; criada_em: number }
export interface Cofre {
  ler(chave: string): Promise<Pessoa | undefined>;
  listar(): Promise<Pessoa[]>;
  gravar(chave: string, p: Pessoa): Promise<void>;
  apagar(chave: string): Promise<boolean>;
  /** Marca o código como usado. Devolve false se ele, ou um mais novo, já serviu. */
  usar(chave: string, passo: number): Promise<boolean>;
}
export interface Quem { nome: string | null; pode: { ler: boolean; mudar: boolean; pessoas: boolean } }
export class Recusa extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const SESSAO = 12 * 3_600_000;
const PASSO = 30_000;
const LETRAS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const derivar = promisify(scrypt) as (senha: string, sal: Buffer, n: number, o: object) => Promise<Buffer>;
const embaralhar = (senha: string, sal: Buffer) => derivar(senha.normalize("NFKC"), sal, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 << 20 });
const iguais = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

export const chaveDe = (nome: string) => nome.trim().normalize("NFKC").toLowerCase();

export function base32(dados: Buffer): string {
  let bits = "", saida = "";
  for (const b of dados) bits += b.toString(2).padStart(8, "0");
  for (let i = 0; i < bits.length; i += 5) saida += LETRAS[parseInt(bits.slice(i, i + 5).padEnd(5, "0"), 2)];
  return saida;
}

export function codigo(segredo: Buffer, passo: number, casas = 6): string {
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(passo));
  const h = createHmac("sha1", segredo).update(contador).digest(), i = h.at(-1)! & 15;
  return String((h.readUInt32BE(i) & 0x7fffffff) % 10 ** casas).padStart(casas, "0");
}

/** Contas com senha e segundo fator. O token do painel continua existindo, mas só para criar e tirar pessoas. */
export class Portaria {
  private cofre: Cofre;
  private token: string;
  private agora: () => number;
  constructor(cofre: Cofre, token: string, agora = () => Date.now()) { this.cofre = cofre; this.token = token; this.agora = agora; }

  private chave(para: string): Buffer { return Buffer.from(hkdfSync("sha256", this.token, "monitor-de-erros", para, 32)); }

  private trancar(segredo: Buffer): string {
    const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", this.chave("segundo-fator"), iv);
    return Buffer.concat([iv, c.update(segredo), c.final(), c.getAuthTag()]).toString("base64url");
  }

  private abrir(trancado: string): Buffer | null {
    const b = Buffer.from(trancado, "base64url");
    try {
      const d = createDecipheriv("aes-256-gcm", this.chave("segundo-fator"), b.subarray(0, 12));
      d.setAuthTag(b.subarray(-16));
      return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]);
    } catch { return null; }
  }

  private assinar(conteudo: string): string { return createHmac("sha256", this.chave("sessao")).update(conteudo).digest("base64url"); }

  async quem(recebido: string | undefined): Promise<Quem | null> {
    if (!recebido) return null;
    const marca = (s: string) => createHmac("sha256", "comparar").update(s).digest();
    if (iguais(marca(recebido), marca(this.token))) {
      const vazio = !(await this.cofre.listar()).length;
      return { nome: null, pode: { ler: vazio, mudar: vazio, pessoas: true } };
    }
    const [tipo, conteudo, assinatura] = recebido.split(".");
    if (tipo !== "s1" || !conteudo || !assinatura || !iguais(Buffer.from(this.assinar(conteudo)), Buffer.from(assinatura))) return null;
    const s = JSON.parse(Buffer.from(conteudo, "base64url").toString()) as { c: string; v: string; ate: number };
    if (s.ate < this.agora()) return null;
    const p = await this.cofre.ler(s.c);
    return p && p.versao === s.v ? { nome: p.nome, pode: { ler: true, mudar: p.papel === "admin", pessoas: false } } : null;
  }

  /** A resposta é a mesma para nome, senha ou código errado, e leva o mesmo tempo. */
  async entrar(corpo: any): Promise<{ token: string; ate: number } | null> {
    const c = typeof corpo?.nome === "string" ? chaveDe(corpo.nome).slice(0, 60) : "", senha = typeof corpo?.senha === "string" ? corpo.senha.slice(0, 200) : "";
    const numeros = typeof corpo?.codigo === "string" ? corpo.codigo.replace(/\s/g, "") : "";
    const p = c ? await this.cofre.ler(c) : undefined;
    const certa = iguais(await embaralhar(senha, Buffer.from(p?.sal ?? "00", "hex")), Buffer.from(p?.senha ?? "00", "hex"));
    const segredo = p ? this.abrir(p.segredo) : null, passo = Math.floor(this.agora() / PASSO);
    if (!p || !certa || !segredo || !/^\d{6}$/.test(numeros)) return null;
    const achado = [passo, passo - 1, passo + 1].find((x) => iguais(Buffer.from(codigo(segredo, x)), Buffer.from(numeros)));
    if (achado === undefined || !(await this.cofre.usar(c, achado))) return null;
    const ate = this.agora() + SESSAO, conteudo = Buffer.from(JSON.stringify({ c, v: p.versao, ate })).toString("base64url");
    return { token: `s1.${conteudo}.${this.assinar(conteudo)}`, ate };
  }

  async listar() { return (await this.cofre.listar()).map(({ nome, papel, criada_em }) => ({ nome, papel, criada_em })); }

  async criar(corpo: any): Promise<{ nome: string; papel: Papel; segredo: string; endereco: string }> {
    const nome = typeof corpo?.nome === "string" ? corpo.nome.trim() : "", papel = corpo?.papel ?? "leitura";
    if (!nome || nome.length > 40) throw new Recusa(400, "o nome precisa ter de 1 a 40 letras");
    if (papel !== "admin" && papel !== "leitura") throw new Recusa(400, "o papel é admin ou leitura");
    if (typeof corpo?.senha !== "string" || corpo.senha.length < 12 || corpo.senha.length > 200) throw new Recusa(400, "a senha precisa ter pelo menos 12 caracteres");
    const segredo = randomBytes(20), sal = randomBytes(16), texto = base32(segredo);
    await this.cofre.gravar(chaveDe(nome), { nome, papel, sal: sal.toString("hex"), senha: (await embaralhar(corpo.senha, sal)).toString("hex"),
      segredo: this.trancar(segredo), versao: randomBytes(9).toString("base64url"), ultimo: 0, criada_em: this.agora() });
    return { nome, papel, segredo: texto, endereco: `otpauth://totp/${encodeURIComponent(`Monitor de Erros:${nome}`)}?secret=${texto}&issuer=${encodeURIComponent("Monitor de Erros")}` };
  }

  async tirar(nome: string): Promise<void> {
    if (!(await this.cofre.apagar(chaveDe(nome)))) throw new Recusa(404, "essa pessoa não existe");
  }
}

/** O que cada um pode fazer, pela rota. Devolve o motivo quando não pode. */
export function impedido(quem: Quem, metodo: string, caminho: string): string | null {
  if (/^\/api\/pessoas(\/|$)/.test(caminho)) return quem.pode.pessoas ? null : "só o token do painel cria e tira pessoas";
  if (!quem.pode.ler) return "o painel tem contas: entre com nome, senha e código";
  return metodo === "GET" || quem.pode.mudar ? null : "sua conta só pode ver";
}
