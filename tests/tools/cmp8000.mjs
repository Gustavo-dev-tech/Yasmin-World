// Compara o que o servidor da porta 8000 entrega com os arquivos locais. Saída: tests/cmp8000.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const out = [];
const files = [];
const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p); } };
walk(path.join(root, 'src'));
files.push(path.join(root, 'index.html'), path.join(root, 'style.css'));
let diff = 0;
for (const f of files) {
  const rel = path.relative(root, f).replace(/\\/g, '/');
  try {
    const r = await fetch('http://127.0.0.1:8000/' + rel);
    const h = [...r.headers].map(([k, v]) => `${k}=${v}`).join('; ');
    const body = Buffer.from(await r.arrayBuffer());
    const same = r.status === 200 && body.equals(fs.readFileSync(f));
    if (!same) { diff++; out.push(`DIFERENTE ${rel} status=${r.status} bytes=${body.length}/${fs.statSync(f).size}`); }
    if (rel === 'src/main.js') out.push('cabeçalhos main.js: ' + h);
  } catch (e) { out.push(`ERRO ${rel}: ${e.message}`); diff++; }
}
try { const r = await fetch('http://127.0.0.1:8000/'); out.push('raiz /: ' + r.status + ' ' + (await r.text()).slice(0, 120).replace(/\s+/g, ' ')); } catch (e) { out.push('raiz erro ' + e.message); }
out.unshift(`arquivos: ${files.length} · diferentes: ${diff}`);
fs.writeFileSync(path.join(here, '..', 'cmp8000.txt'), out.join('\n'));
