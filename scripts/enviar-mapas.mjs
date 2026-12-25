#!/usr/bin/env node
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { parseArgs } from 'node:util';

const { values: o, positionals: [pasta] } = parseArgs({ allowPositionals: true, options: { servidor: { type: 'string' }, projeto: { type: 'string' }, versao: { type: 'string' }, prefixo: { type: 'string', default: '' } } });
const token = process.env.MONITOR_TOKEN ?? '';
if (!pasta || !o.servidor || !o.projeto || !o.versao) {
  console.error('Uso: MONITOR_TOKEN=... node scripts/enviar-mapas.mjs dist --servidor https://SEU-MONITOR --projeto 1 --versao 1.4.0 [--prefixo /assets]');
  process.exit(2);
}
const mapas = readdirSync(pasta, { recursive: true }).map(String).filter((f) => /\.m?js\.map$/.test(f));
if (!mapas.length) { console.error(`Nenhum arquivo .js.map em ${pasta}`); process.exit(1); }
for (const f of mapas) {
  const arquivo = `${o.prefixo.replace(/\/$/, '')}/${relative('.', f).split(sep).join('/').replace(/\.map$/, '')}`;
  const url = new URL(`/api/projects/${encodeURIComponent(o.projeto)}/sourcemaps`, o.servidor);
  url.search = new URLSearchParams({ release: o.versao, file: arquivo }).toString();
  const r = await fetch(url, { method: 'POST', headers: { 'x-admin-token': token }, body: readFileSync(join(pasta, f)) });
  if (!r.ok) { console.error(`${arquivo}: ${r.status} ${(await r.json().catch(() => ({}))).error ?? ''}`); process.exit(1); }
  console.log(`${arquivo} enviado`);
}
