// Capturas de tela do jogo real no Edge (headless + WebGL por software) via protocolo de depuração.
// Uso: node screens.mjs   -> grava tests/shots/*.png e tests/shots/log.txt
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const shots = path.join(here, 'shots');
fs.mkdirSync(shots, { recursive: true });
const log = [];
const say = (s) => { log.push(s); fs.writeFileSync(path.join(shots, 'log.txt'), log.join('\n')); };

const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg' };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\//, '') || 'index.html');
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(5598, '127.0.0.1', r));

const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const child = spawn(edge, [
  '--headless=new', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
  '--window-size=1280,720', '--remote-debugging-port=9333',
  `--user-data-dir=${path.join(process.env.TEMP || here, 'yasmin-edge-shots')}`, 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 60 && !wsUrl; i++) {
  await sleep(500);
  try {
    const list = await (await fetch('http://127.0.0.1:9333/json')).json();
    const page = list.find((t) => t.type === 'page');
    if (page) wsUrl = page.webSocketDebuggerUrl;
  } catch { /* ainda subindo */ }
}
if (!wsUrl) { say('ERRO: Edge não abriu a porta de depuração'); process.exit(1); }

const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === 'Runtime.exceptionThrown') say('EXCEÇÃO: ' + JSON.stringify(msg.params.exceptionDetails).slice(0, 800));
  if (msg.method === 'Runtime.consoleAPICalled' && (msg.params.type === 'error' || msg.params.type === 'warning')) {
    say(`console.${msg.params.type}: ` + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 600));
  }
});
const cmd = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async (expr) => (await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;

await cmd('Runtime.enable');
await cmd('Page.enable');
await cmd('Page.navigate', { url: 'http://127.0.0.1:5598/index.html' });

let ready = false;
for (let i = 0; i < 240 && !ready; i++) {
  await sleep(1000);
  ready = await evalJs('!!(window.game && window.game.city && window.game.city._populated && window.game.roads)');
}
say(`jogo pronto: ${ready}`);
await sleep(8000); // modelos GLB terminando de carregar

await evalJs(`(() => {
  document.querySelectorAll('.menu-overlay, #ui-layer, .hud, #debug-panel').forEach((e) => { e.style.display = 'none'; });
  const g = window.game;
  g.roads.setEditMode(true);
  if (g.roads._markers) g.roads._markers.visible = false;
  if (g.roads._hintEl) g.roads._hintEl.style.display = 'none';
  document.querySelectorAll('.lil-gui').forEach((e) => { e.style.display = 'none'; });
  return true;
})()`);

const views = [
  { name: '1-cidade-aerea', x: 0, z: 0, dist: 1150, pitch: 1.25, yaw: 0.0 },
  { name: '2-centro-rotatoria', x: 0, z: 0, dist: 230, pitch: 0.75, yaw: 0.7 },
  { name: '3-bairro-casas', x: 220, z: -220, dist: 70, pitch: 0.42, yaw: 2.2 },
  { name: '4-rio-ponte', x: 88, z: 220, dist: 90, pitch: 0.5, yaw: 0.9 },
  { name: '5-entrada-rotatoria-placa', x: 56, z: -6, dist: 26, pitch: 0.3, yaw: 1.2 },
  { name: '6-cruzamento-grade', x: 88, z: 88, dist: 45, pitch: 0.75, yaw: 0.5 },
  { name: '7-lago', x: -264, z: -88, dist: 160, pitch: 0.6, yaw: -0.6 },
  { name: '8-praia-orla', x: 150, z: 380, dist: 110, pitch: 0.45, yaw: 3.4 },
];
for (const v of views) {
  await evalJs(`(() => {
    const g = window.game, rig = g.roads._cameraRig;
    g.roads.editorFocus.set(${v.x}, 0, ${v.z});
    rig.distance = ${v.dist}; rig.pitch = ${v.pitch}; rig.yaw = ${v.yaw};
    if (rig.target) rig.target.set(${v.x}, 0, ${v.z});
    return true;
  })()`);
  await sleep(4000);
  const shot = await cmd('Page.captureScreenshot', { format: 'png' });
  if (shot.result?.data) {
    fs.writeFileSync(path.join(shots, `${v.name}.png`), Buffer.from(shot.result.data, 'base64'));
    say(`ok ${v.name}`);
  } else say(`falhou ${v.name}: ${JSON.stringify(shot).slice(0, 300)}`);
}

const stats = await evalJs(`(() => {
  const i = window.game.renderer.info;
  return JSON.stringify({ calls: i.render.calls, triangles: i.render.triangles, geometries: i.memory.geometries, textures: i.memory.textures, programs: i.programs ? i.programs.length : null });
})()`);
say('renderer: ' + stats);

ws.close();
try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']); } catch {}
server.closeAllConnections?.();
server.close();
say('fim');
setTimeout(() => process.exit(0), 500);
