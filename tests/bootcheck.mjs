// Abre o jogo num Edge headless com perfil NOVO (sem cache) e registra erros de carregamento.
// Uso (dentro de tests/): .\n.cmd bootcheck.mjs [url] -> tests/bootcheck.txt + tests/bootcheck.png
// Sem url: serve o projeto na porta 5741 (sem cache).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = 5741, DBG = 9471;
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const log = [];
const say = (s) => { log.push(`[${new Date().toISOString().slice(11, 19)}] ${s}`); fs.writeFileSync(path.join(here, 'bootcheck.txt'), log.join('\n')); };
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary', '.png': 'image/png', '.json': 'application/json', '.mp3': 'audio/mpeg' };
let url = process.argv[2];
if (!url) {
  const server = http.createServer((req, res) => {
    const p = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\//, '') || 'index.html');
    if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(p).pipe(res);
  });
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  url = `http://127.0.0.1:${PORT}/index.html`;
}
try { say('servidor 8000: ' + (await fetch('http://127.0.0.1:8000/index.html')).status); } catch (e) { say('servidor 8000: fora do ar (' + e.message + ')'); }
say('abrindo ' + url);
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const prof = path.join(process.env.TEMP || here, 'yasmin-edge-shots13-' + Date.now());
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--no-first-run', '--disable-sync', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
  '--window-size=1280,720', `--remote-debugging-port=${DBG}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 80 && !wsUrl; i++) {
  await sleep(500);
  try {
    const list = await (await fetch(`http://127.0.0.1:${DBG}/json`)).json();
    const pg = list.find((t) => t.type === 'page');
    if (pg) wsUrl = pg.webSocketDebuggerUrl;
  } catch { /* abrindo */ }
}
if (!wsUrl) { say('ERRO: Edge não abriu'); process.exit(1); }
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') say('EXCEÇÃO: ' + JSON.stringify(m.params.exceptionDetails).slice(0, 1500));
  if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning')) say(`console.${m.params.type}: ` + m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 600));
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') say('log: ' + m.params.entry.text.slice(0, 600) + ' ' + (m.params.entry.url || ''));
  if (m.method === 'Network.loadingFailed') say('rede falhou: ' + m.params.errorText + ' ' + (m.params.requestId));
  if (m.method === 'Network.responseReceived' && m.params.response.status >= 400) say('HTTP ' + m.params.response.status + ' ' + m.params.response.url);
});
const cmd = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expr) => { const r = await cmd('Runtime.evaluate', { expression: expr, returnByValue: true, timeout: 60000 }); return r.result?.result?.value; };
await cmd('Runtime.enable'); await cmd('Log.enable'); await cmd('Network.enable'); await cmd('Page.enable');
await cmd('Page.navigate', { url });
let done = false;
for (let i = 0; i < 360 && !done; i++) {
  await sleep(1000);
  done = await js('!!(window.game && window.game.loading && window.game.loading.done)');
  if (i % 20 === 0) say('estado: ' + await js(`JSON.stringify({ game: !!window.game, loading: !!(window.game && window.game.loading), tela: (document.querySelector('#loading-screen, .loading-screen') || {}).style?.display ?? 'n/a' })`));
}
say('carregou: ' + done);
const s = await cmd('Page.captureScreenshot', { format: 'png' });
if (s.result?.data) fs.writeFileSync(path.join(here, 'bootcheck.png'), Buffer.from(s.result.data, 'base64'));
say('FIM');
try { child.kill(); } catch { /* */ }
setTimeout(() => process.exit(0), 500);
