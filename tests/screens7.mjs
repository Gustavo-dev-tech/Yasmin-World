// Escolha de personagem: os dois retratos renderizados dos modelos 3D + cache. Saída: tests/shots7/
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const shots = path.join(here, 'shots7');
fs.mkdirSync(shots, { recursive: true });
const log = [];
const say = (s) => { log.push(s); fs.writeFileSync(path.join(shots, 'log.txt'), log.join('\n')); };
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary', '.png': 'image/png', '.json': 'application/json', '.mp3': 'audio/mpeg' };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\//, '') || 'index.html');
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
  const st = fs.statSync(p);
  res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream', 'Content-Length': st.size, 'Last-Modified': st.mtime.toUTCString() });
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(p).pipe(res);
});
say('iniciando');
await new Promise((r, j) => { server.once('error', (e) => { say('ERRO servidor: ' + e.message); j(e); }); server.listen(5672, '127.0.0.1', r); });
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
  '--window-size=1280,720', '--remote-debugging-port=9402', `--user-data-dir=${path.join(process.env.TEMP || here, 'yasmin-edge-shots7c')}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 60 && !wsUrl; i++) {
  await sleep(500);
  try { const list = await (await fetch('http://127.0.0.1:9402/json')).json(); const pg = list.find((t) => t.type === 'page'); if (pg) wsUrl = pg.webSocketDebuggerUrl; } catch { /* */ }
}
if (!wsUrl) { say('ERRO: Edge não abriu'); process.exit(1); }
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === 'Runtime.exceptionThrown') say('EXCEÇÃO: ' + JSON.stringify(msg.params.exceptionDetails).slice(0, 1200));
  if (msg.method === 'Runtime.consoleAPICalled' && (msg.params.type === 'error' || (msg.params.type === 'warning' && JSON.stringify(msg.params.args).includes('CharacterSelect')))) {
    say(`console.${msg.params.type}: ` + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 800));
  }
});
const cmd = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expr) => {
  const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, timeout: 600000 });
  if (r.result && r.result.exceptionDetails) say('ERRO JS: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 600));
  return r.result?.result?.value;
};
const shot = async (name) => {
  const s = await cmd('Page.captureScreenshot', { format: 'png' });
  if (s.result?.data) { fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(s.result.data, 'base64')); say(`ok ${name}`); } else say(`falhou ${name}`);
};
const state = () => js(`(() => { const q = (id) => { const i = document.querySelector('img[data-char=' + id + ']'); return i ? (i.dataset.rendered || '-') : 'x'; };
  const keys = []; for (let k = 0; k < localStorage.length; k++) { const n = localStorage.key(k); if (n.startsWith('nd_portrait')) keys.push(n.split(':').slice(0, 2).join(':')); }
  return JSON.stringify({ yasmin: q('yasmin'), gustavo: q('gustavo'), prontos: window.game && window.game.charSelect ? [...window.game.charSelect._done] : [], cache: keys }); })()`);

await cmd('Runtime.enable');
await cmd('Page.enable');
await cmd('Page.navigate', { url: 'http://127.0.0.1:5672/index.html' });
say('navegando');
let done = false;
for (let i = 0; i < 400 && !done; i++) { await sleep(1000); done = await js('!!(window.game && window.game.loading && window.game.loading.done)'); }
say(`carregou: ${done}`);
await js(`document.getElementById('btn-start').click(), true`);
let ok = false;
for (let i = 0; i < 240 && !ok; i++) { await sleep(1000); ok = await js(`window.game.charSelect._done.size >= 2`); }
say('retratos: ' + await state());
await sleep(1500);
await shot('01-escolha-dois-retratos-3d');
// recarrega: com o cache, os retratos aparecem antes de o jogo terminar de carregar
await cmd('Page.reload', { ignoreCache: false });
// espera o main.js montar a tela (bem antes de os modelos terminarem de carregar)
for (let i = 0; i < 180; i++) { await sleep(1000); if (await js(`!!(window.game && window.game.charSelect)`)) break; }
say('modelo do jogador pronto ao checar? ' + await js(`!!(window.game && window.game.player && window.game.player.ready)`));
say('depois de recarregar (antes do jogo carregar): ' + await state());
ws.close();
try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']); } catch {}
server.closeAllConnections?.();
server.close();
say('fim');
setTimeout(() => process.exit(0), 500);
