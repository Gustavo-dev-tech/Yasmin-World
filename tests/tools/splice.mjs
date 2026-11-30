// Uso: node tools/splice.mjs <arquivo> <regexInicio> <regexFim> <arquivoComNovoTexto>
// Substitui as linhas [inicio, fim) pelo conteúdo do arquivo. Grava relatório em tests/splice.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const [file, startRe, endRe, newFile] = process.argv.slice(2);
const full = path.join(root, file);
const lines = fs.readFileSync(full, 'utf8').split('\n');
// marcadores LITERAIS: a linha (sem espaços à esquerda) começa com o texto dado
const s = lines.findIndex((l) => l.trimStart().startsWith(startRe));
const e = s < 0 ? -1 : lines.findIndex((l, i) => i > s && l.trimStart().startsWith(endRe));
let report;
if (s < 0 || e < 0) {
  report = `ERRO: inicio=${s} fim=${e}`;
} else {
  const repl = fs.readFileSync(path.join(root, newFile), 'utf8').replace(/\n$/, '').split('\n');
  lines.splice(s, e - s, ...repl);
  fs.writeFileSync(full, lines.join('\n'), 'utf8');
  report = `OK: substituídas linhas ${s + 1}..${e} por ${repl.length} linhas`;
}
fs.writeFileSync(path.join(root, 'tests', 'splice.txt'), report, 'utf8');
