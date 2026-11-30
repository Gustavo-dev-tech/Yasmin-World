// Confere a sintaxe de todos os .js de src/ (node --check) e grava tests/syntax.txt
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '..', '..', 'src');
const files = [];
const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p); } };
walk(src);
const out = [];
let bad = 0;
for (const f of files) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) { bad++; out.push(`ERRO ${path.relative(src, f)}\n${(r.stderr || '').slice(0, 1500)}`); }
}
out.unshift(`arquivos: ${files.length} · com erro: ${bad}`);
fs.writeFileSync(path.join(here, '..', 'syntax.txt'), out.join('\n'));
