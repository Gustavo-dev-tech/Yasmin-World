// Diagnóstico no Edge real: exceções completas + objetos com morph sem morphTargetInfluences.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const out = path.join(here, 'diag.txt');
const log = [];
const say = (s) => { log.push(s); fs.writeFileSync(out, log.join('\n')); };
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg' };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\//, '') || 'index.html');
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(5596, '127.0.0.1', r));
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
  '--window-size=1280,720', '--remote-debugging-port=9335', `--user-data-dir=${path.join(process.env.TEMP || here, 'yasmin-edge-diag')}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 60 && !wsUrl; i++) {
  await sleep(500);
  try { const list = await (await fetch('http://127.0.0.1:9335/json')).json(); const pg = list.find((t) => t.type === 'page'); if (pg) wsUrl = pg.webSocketDebuggerUrl; } catch { /* */ }
}
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0, nEx = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === 'Runtime.exceptionThrown' && nEx++ < 3) say('EXCEÇÃO: ' + (msg.params.exceptionDetails.exception?.description || '').slice(0, 1200));
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') say('console.error: ' + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 3000));
});
const cmd = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expr) => (await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
await cmd('Runtime.enable');
await cmd('Page.navigate', { url: 'http://127.0.0.1:5596/index.html' });
let ready = false;
for (let i = 0; i < 200 && !ready; i++) { await sleep(1000); ready = await js('!!(window.game && window.game.city && window.game.city._populated)'); }
await sleep(12000);
say('suspeitos: ' + await js(`(() => {
  const bad = [];
  window.game.scene.traverse((o) => {
    const g = o.geometry;
    if (!g || !g.morphAttributes) return;
    const keys = Object.keys(g.morphAttributes);
    if (keys.length && !o.morphTargetInfluences) bad.push((o.type || '') + ':' + (o.name || '?') + ':' + keys.join('/') + ':' + keys.map((k) => g.morphAttributes[k] && g.morphAttributes[k].length).join('/'));
  });
  return JSON.stringify(bad.slice(0, 30));
})()`));
say('exceções totais: ' + nEx);
ws.close();
try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']); } catch {}
server.closeAllConnections?.();
server.close();
say('fim');
setTimeout(() => process.exit(0), 300);
