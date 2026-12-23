// Monta a demonstração estática em _site/: o painel de verdade, a loja de teste e o monitor
// (src/store.ts) compilado para o navegador, com o SQLite em WebAssembly.
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const saida = '_site';
rmSync(saida, { recursive: true, force: true });
mkdirSync(saida);
await build({
  entryPoints: ['demo/navegador.ts'], bundle: true, minify: true, format: 'iife', platform: 'browser', target: 'es2022',
  outfile: `${saida}/navegador.js`,
  alias: { 'node:sqlite': './demo/sqlite-navegador.ts', 'node:crypto': './demo/crypto-navegador.ts' },
});
cpSync('node_modules/sql.js/dist/sql-wasm-browser.wasm', `${saida}/sql-wasm.wasm`);
cpSync('sdk/monitor.js', `${saida}/sdk.js`);
cpSync('demo/loja-navegador.js', `${saida}/loja-navegador.js`);

const BARRA = `<div id="demo"><span><b>Demonstração</b> · o código do servidor que agrupa e limpa os erros roda no seu navegador, com o SQLite em WebAssembly. Os dados das últimas 24 horas são de exemplo.</span>
<button type="button" id="dLoja">Abrir a loja de teste</button><a href="https://github.com/anac-borba/monitor-de-erros">Código no GitHub</a></div>
<aside id="loja" hidden><div><b>Loja de teste</b><button type="button" id="dFechar" aria-label="Fechar">×</button></div><iframe src="loja.html" title="Loja de teste"></iframe></aside>
<style>
#demo{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px;padding:10px 20px;background:#FFF4EC;border-bottom:1px solid #F1D8C6;font-size:13px;color:#6B6E73}
#demo b{color:#D9480F} #demo span{flex:1;min-width:240px} #demo a{color:#D9480F}
#demo button{background:#D9480F;color:#fff;border:0;border-radius:8px;padding:7px 14px;font:inherit;font-weight:600;cursor:pointer}
#loja{position:fixed;right:16px;bottom:16px;width:min(420px,calc(100vw - 32px));height:min(560px,calc(100vh - 120px));background:#fff;border:1px solid #E4E4E0;border-radius:14px;box-shadow:0 20px 60px rgba(0,0,0,.18);display:flex;flex-direction:column;overflow:hidden;z-index:50}
#loja[hidden]{display:none} #loja>div{display:flex;align-items:center;justify-content:space-between;padding:10px 14px;border-bottom:1px solid #EEE;font-size:14px}
#loja button{border:0;background:none;font-size:20px;cursor:pointer;color:#6B6E73} #loja iframe{flex:1;border:0}
</style>
<script>
document.getElementById('dLoja').onclick = () => { document.getElementById('loja').hidden = false; };
document.getElementById('dFechar').onclick = () => { document.getElementById('loja').hidden = true; };
window.__aoReceber = () => window.__recarregar?.();
</script>`;

let painel = readFileSync('public/index.html', 'utf8');
painel = painel.replace('<title>', '<script src="navegador.js"></script>\n<title>');
painel = painel.replace('<body>', '<body>\n' + BARRA);
const gancho = 'setInterval(() => { if (!document.hidden && project) loadIssues()';
if (!painel.includes(gancho)) throw new Error('não achei o ponto para recarregar o painel');
painel = painel.replace(gancho, 'window.__recarregar = () => { if (project) loadIssues().catch(() => {}); };\n' + gancho);
writeFileSync(`${saida}/index.html`, painel);

let loja = readFileSync('public/demo.html', 'utf8');
loja = loja.replace('<script src="/sdk.js"></script>', '<script src="loja-navegador.js"></script>\n<script src="sdk.js"></script>');
loja = loja.replace('Depois, veja no <a href="/">painel</a>.', 'Os erros aparecem no painel ao lado.');
writeFileSync(`${saida}/loja.html`, loja);
console.log('demonstração montada em', saida);
