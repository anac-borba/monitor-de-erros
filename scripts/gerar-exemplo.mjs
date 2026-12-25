import { build } from 'esbuild';
import { writeFileSync } from 'node:fs';
import vm from 'node:vm';

const arquivo = 'https://loja.exemplo/assets/app.4f2a91c3.js';
const { outputFiles } = await build({ entryPoints: ['exemplos/loja/app.ts'], bundle: true, minify: true, format: 'iife', sourcemap: 'external', outfile: 'app.js', write: false });
const mapa = outputFiles.find((f) => f.path.endsWith('.map')).text, codigo = outputFiles.find((f) => f.path.endsWith('.js')).text;
const mundo = vm.createContext({});
vm.runInContext(codigo, mundo, { filename: arquivo });
let stack = '';
try { mundo.loja.aoClicar(); } catch (e) { stack = e.stack.split('\n').filter((l) => !l.includes(' at ') || l.includes(arquivo)).join('\n'); }
const exemplo = { release: '1.4.0', file: '/assets/app.4f2a91c3.js', stack, map: JSON.parse(mapa) };
writeFileSync('src/exemplo.json', JSON.stringify(exemplo, null, 1) + '\n');
console.log(stack);
