// Verifica se o servidor do jogo (http://127.0.0.1:5500) responde. Saída: tests/srv.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let s;
try { s = (await fetch('http://127.0.0.1:5500/index.html')).status; } catch (e) { s = 'erro: ' + e.message; }
fs.writeFileSync(path.join(root, 'tests', 'srv.txt'), `servidor 5500: ${s}\n`);
