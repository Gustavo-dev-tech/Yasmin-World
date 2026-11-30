// Uso: node tools/methods.mjs <arquivo>  -> lista métodos de classe (2 espaços de indentação) em tests/grep.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = [];
for (const f of process.argv.slice(2)) {
  fs.readFileSync(path.join(root, f), 'utf8').split(/\r?\n/).forEach((l, i) => {
    if (/^ {2}(async )?[_a-zA-Z][\w]*\(.*\) \{$/.test(l) || /^(export )?(class|function|const) /.test(l)) out.push(`${f} L${i + 1}: ${l.trim().slice(0, 120)}`);
  });
}
fs.writeFileSync(path.join(root, 'tests', 'grep.txt'), out.join('\n'), 'utf8');
