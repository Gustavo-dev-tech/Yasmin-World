// Smoke test no navegador real (Edge headless + WebGL por software): sobe um servidor estático,
// abre o jogo, espera o boot e imprime o console (erros de shader/WebGL aparecem aqui).
// Uso: node browser-smoke.mjs [segundos]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const seconds = Number(process.argv[2] || 40);
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg', '.png': 'image/png', '.jpg': 'image/jpeg' };

let requests = 0;
const urls = [];
const server = http.createServer((req, res) => {
  requests++;
  urls.push(req.url);
  const p = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\//, '') || 'index.html');
  const file = fs.existsSync(p) && fs.statSync(p).isDirectory() ? path.join(p, 'index.html') : p;
  if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

await new Promise((r) => server.listen(5599, '127.0.0.1', r));
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const profile = path.join(process.env.TEMP || root, 'yasmin-edge-profile');
const child = spawn(edge, [
  '--headless=new', '--no-sandbox', '--disable-gpu-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist', '--window-size=1280,720', '--enable-logging=stderr', '--v=0',
  `--user-data-dir=${profile}`, 'http://127.0.0.1:5599/index.html',
], { stdio: ['ignore', 'ignore', 'pipe'] });

const lines = [];
child.stderr.on('data', (d) => {
  for (const l of String(d).split(/\r?\n/)) if (l.includes('CONSOLE') || /shader|GL_|WebGL|error/i.test(l)) lines.push(l.trim());
});
await new Promise((r) => setTimeout(r, seconds * 1000));
try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']); } catch {}
server.closeAllConnections?.();
server.close();
const uniq = [...new Set(lines.map((l) => l.replace(/^\[[^\]]*\]\s*/, '')))];
const report = [
  `--- ${uniq.length} mensagens de console/erro (requisições: ${requests}) ---`,
  ...uniq.slice(0, 120).map((l) => l.slice(0, 600)),
  '--- arquivos pedidos ---',
  ...urls,
].join('\n');
fs.writeFileSync(path.join(root, 'tests', 'smoke.log'), report, 'utf8');
console.log(report);
process.exit(0);
