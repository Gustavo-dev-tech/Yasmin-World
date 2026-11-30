// Lista arquivos do projeto e procura padrões de HUD. Saída: tests/scan.txt
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '../..');
const out = [];
function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (['node_modules', 'src_backup', '.git', 'shots', 'shots2', 'assets'].includes(e.name)) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else out.push(path.relative(root, p) + '  ' + fs.statSync(p).size);
  }
}
walk(root);
// "~" vira "|" (o n.cmd passa pelo cmd.exe, que interpreta "|" como pipe)
const re = new RegExp((process.argv[2] || 'position:\\s*fixed~top:\\s*\\d~money').replace(/~/g, '|'), 'i');
const only = process.argv[3] ? new RegExp(process.argv[3].replace(/~/g, '|'), 'i') : null;
const hits = [];
for (const f of out.map(l => l.split('  ')[0]).filter(f => /\.(m?js|css|html)$/.test(f) && (!only || only.test(f)))) {
  fs.readFileSync(path.join(root, f), 'utf8').split('\n').forEach((l, i) => {
    if (re.test(l)) hits.push(`${f}:${i + 1}: ${l.trim().slice(0, 200)}`);
  });
}
fs.writeFileSync(path.join(root, 'tests/scan.txt'), '==== HITS ====\n' + hits.join('\n') + '\n');
