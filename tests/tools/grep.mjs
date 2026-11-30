// Uso: node tools/grep.mjs "<regex>" arquivo1 arquivo2 ...  (caminhos relativos à raiz do projeto)
// Grava o resultado em tests/grep.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const [pattern, ...files] = process.argv.slice(2);
// "~" vale como "|" (o cmd.exe interpreta "|" como pipe)
const re = new RegExp(pattern.replace(/~/g, '|'));
const out = [];
for (const f of files) {
  const full = path.join(root, f);
  if (!fs.existsSync(full)) { out.push(`${f}: (não existe)`); continue; }
  fs.readFileSync(full, 'utf8').split(/\r?\n/).forEach((line, i) => {
    if (re.test(line)) out.push(`${f} L${i + 1}: ${line.trim().slice(0, 170)}`);
  });
}
fs.writeFileSync(path.join(root, 'tests', 'grep.txt'), out.join('\n') || '(nada)', 'utf8');
