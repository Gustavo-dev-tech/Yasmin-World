// Conferência no navegador: parceiro(a) indo de carona no carro (jogador chega pelo lado do carona).
// Uso (dentro de tests/): .\n.cmd screens10.mjs -> tests/shots10/*.png + log.txt
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = 5711, DBG = 9441;
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const shots = path.join(here, 'shots10');
fs.mkdirSync(shots, { recursive: true });
const log = [];
const say = (s) => { log.push(s); fs.writeFileSync(path.join(shots, 'log.txt'), log.join('\n')); };
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary', '.png': 'image/png', '.json': 'application/json', '.mp3': 'audio/mpeg' };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\//, '') || 'index.html');
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
  const st = fs.statSync(p);
  res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream', 'Content-Length': st.size });
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
  '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-features=msEdgeSyncConsent',
  '--window-size=960,540', `--remote-debugging-port=${DBG}`, `--user-data-dir=${path.join(process.env.TEMP || here, 'yasmin-edge-shots10b')}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 60 && !wsUrl; i++) {
  await sleep(500);
  try { const list = await (await fetch(`http://127.0.0.1:${DBG}/json`)).json(); const pg = list.find((t) => t.type === 'page' && t.url === 'about:blank') || list.find((t) => t.type === 'page'); if (pg) wsUrl = pg.webSocketDebuggerUrl; } catch { /* */ }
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
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') say('console.error: ' + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 400));
});
const cmd = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expr) => {
  const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, timeout: 600000 });
  if (r.result && r.result.exceptionDetails) say('ERRO JS: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 600));
  return r.result?.result?.value;
};
const frames = (n) => js(`new Promise((r) => { let k = 0; const f = () => (++k >= ${n} ? r(true) : requestAnimationFrame(f)); requestAnimationFrame(f); })`);
const shot = async (name) => {
  const s = await cmd('Page.captureScreenshot', { format: 'png' });
  if (s.result?.data) { fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(s.result.data, 'base64')); say(`ok ${name}`); } else say(`falhou ${name}`);
};
const camShot = async (name, setup) => {
  const url = await js(`(() => { const g = window.game; ${setup}; g.renderer.render(g.scene, g.camera); return g.renderer.domElement.toDataURL('image/png'); })()`);
  if (url) { fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(url.split(',')[1], 'base64')); say(`ok ${name}`); } else say(`falhou ${name}`);
};
const waitFor = async (expr, maxFrames = 120) => { for (let i = 0; i < maxFrames; i++) { if (await js(expr)) return true; await frames(1); } return false; };
const st = () => js(`JSON.stringify({ jogador: window.game.vehicles.state, fase: window.game.vehicles.seq && window.game.vehicles.seq.phase, parceiro: window.game.companion.state })`);

await cmd('Runtime.enable');
await cmd('Page.enable');
await cmd('Page.navigate', { url: `http://127.0.0.1:${PORT}/index.html` });
let done = false;
for (let i = 0; i < 400 && !done; i++) { await sleep(1000); done = await js('!!(window.game && window.game.loading && window.game.loading.done)'); }
say(`carregou: ${done}`);
await js(`window.selectCharacter('yasmin')`);
for (let i = 0; i < 120; i++) { await sleep(500); if (await js('window.game.ui.isGameStarted && window.game.player.ready')) break; }
await js(`(() => { const g = window.game; g.dayNight.time = 12; if (g.graphics && g.graphics.setMode) g.graphics.setMode('leve'); document.querySelectorAll('.lil-gui').forEach((e) => { e.style.display = 'none'; }); return true; })()`);
say('parceiro pronto: ' + await waitFor(`window.game.companion.ready`, 300));
// carro estacionado na rua x = 88; jogador e parceiro chegam pelo lado do CARONA (oeste do carro)
await js(`(() => { const g = window.game, vs = g.vehicles, c = g.companion;
  const v = vs.spawn('sedan', 91.8, 30, 0, { role: 'parked' }); window.__car = v;
  g.player.placeAt(89.2, g.city.getSurfaceHeight(89.2, 27), 27); g.player.group.rotation.y = 0;
  c.follow(); c._teleport(88.4, 24.5, 0);
  g.orbitCamera.yaw = -Math.PI / 2 - 0.6; g.orbitCamera.pitch = 0.25; g.orbitCamera.distance = 8; return v.label; })()`).then((t) => say('carro: ' + t));
await frames(4);
say('entrar: ' + await js(`window.game.vehicles.enter(window.__car)`));
const ok = await waitFor(`window.game.vehicles.state === 'driving' && window.game.companion.state === 'car'`, 260);
say(`dirigindo com o parceiro no carona: ${ok} · ` + await st());
await camShot('01-carona-pela-janela', `const v = window.__car; const m = v.matrix.elements; const lx = -2.6, lz = 0.5; g.camera.position.set(m[0] * lx + m[8] * lz + m[12], v.y + 1.35, m[2] * lx + m[10] * lz + m[14]); g.camera.lookAt(v.x, v.y + 0.95, v.z)`);
await js(`window.game.input.keys.w = true, true`);
await frames(20);
await js(`window.game.input.keys.w = false, true`);
await frames(3);
say('andando: ' + await js(`JSON.stringify({ vel: +(window.__car.speed * 3.6).toFixed(0), dist: +window.game.companion.group.position.distanceTo(window.__car.proxy.position).toFixed(2), parceiro: window.game.companion.state })`));
await shot('02-dirigindo-com-parceiro');
await js(`window.game.vehicles.handleUse({})`);
const out = await waitFor(`window.game.vehicles.state === 'foot' && window.game.companion.state === 'follow'`, 200);
say(`desceram juntos: ${out} · ` + await st());
await frames(3);
await shot('03-desceram');
ws.close();
try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']); } catch {}
server.close();
say('fim');
setTimeout(() => process.exit(0), 500);
