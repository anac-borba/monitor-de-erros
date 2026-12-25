import initSqlJs from 'sql.js';
import { prepararSqlite } from './sqlite-navegador.ts';
import { Monitor } from '../src/store.ts';
import { seed } from '../src/seed.ts';

declare global { interface Window { __monitor: Promise<{ mon: Monitor; chave: string }> } }

const realFetch = window.fetch.bind(window);
window.__monitor = (async () => {
  prepararSqlite(await initSqlJs({ locateFile: () => 'sql-wasm.wasm' }) as never);
  let falso: number | null = null;
  const mon = new Monitor(':memory:', () => {}, () => falso ?? Date.now(), 'demo');
  const { key } = mon.createProject('Loja de exemplo', location.origin, 'demo-loja');
  seed(mon, key, Date.now(), (t) => { falso = t; });
  falso = null;
  return { mon, chave: key };
})();

const json = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } });

window.fetch = async (entrada: RequestInfo | URL, opts: RequestInit = {}) => {
  const u = new URL(String(entrada instanceof Request ? entrada.url : entrada), location.href);
  const i = u.pathname.indexOf('/api/');
  if (i < 0) return realFetch(entrada, opts);
  const caminho = u.pathname.slice(i), metodo = (opts.method ?? 'GET').toUpperCase();
  const { mon } = await window.__monitor;
  let m: RegExpMatchArray | null;
  if (metodo === 'GET' && caminho === '/api/projects') return json(200, mon.projects());
  if (metodo === 'GET' && caminho === '/api/acessos') {
    const agora = Date.now(), h = 3_600_000;
    return json(200, [
      { tipo: 'entrou', rede: '177.12.x.x', navegador: 'Safari 26 · macOS', ultimo: agora, vezes: 3 },
      { tipo: 'bloqueado', rede: '45.83.x.x', navegador: 'Outro · Linux', ultimo: agora - 7 * h, vezes: 1 },
      { tipo: 'recusado', rede: '45.83.x.x', navegador: 'Outro · Linux', ultimo: agora - 7 * h, vezes: 10 },
    ]);
  }
  if (metodo === 'POST' && caminho === '/api/projects') {
    const { name, origin } = JSON.parse(String(opts.body));
    return String(name).trim() ? json(201, mon.createProject(name, origin || undefined)) : json(400, { error: 'informe o nome do projeto' });
  }
  if (metodo === 'GET' && (m = caminho.match(/^\/api\/projects\/(\d+)\/issues$/)))
    return json(200, mon.issues(Number(m[1]), u.searchParams.get('status') ?? 'unresolved', u.searchParams.get('q') ?? ''));
  if (metodo === 'GET' && (m = caminho.match(/^\/api\/issues\/(\d+)$/))) { const d = mon.issue(Number(m[1])); return d ? json(200, d) : json(404, { error: 'não encontrado' }); }
  if (metodo === 'POST' && (m = caminho.match(/^\/api\/issues\/(\d+)\/(resolve|ignore|reopen)$/))) {
    const mapa = { resolve: 'resolved', ignore: 'ignored', reopen: 'unresolved' } as const;
    return mon.setStatus(Number(m[1]), mapa[m[2] as keyof typeof mapa]) ? json(200, { ok: true }) : json(404, { error: 'não encontrado' });
  }
  return json(404, { error: 'não encontrado' });
};

(window as any).__ingerir = async (corpo: string, ua: string) => {
  const { mon, chave } = await window.__monitor;
  const e = JSON.parse(corpo);
  if (!e || typeof e.message !== 'string') return;
  mon.ingest(chave, e, ua);
  (window as any).__aoReceber?.();
};
