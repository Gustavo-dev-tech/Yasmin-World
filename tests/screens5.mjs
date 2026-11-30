// Refazer capturas (rodada 6): retrato, AURA, PARE de perto e mira no ombro com tiro (esperando quadros reais).
// Uso: node screens5.mjs -> tests/shots5/*.png + log.txt
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const shots = path.join(here, 'shots5');
fs.mkdirSync(shots, { recursive: true });
const log = [];
const say = (s) => { log.push(s); fs.writeFileSync(path.join(shots, 'log.txt'), log.join('\n')); };
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary', '.png': 'image/png', '.json': 'application/json', '.mp3': 'audio/mpeg' };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\//, '') || 'index.html');
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream', 'Content-Length': fs.statSync(p).size });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(5641, '127.0.0.1', r));
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
  '--window-size=1280,720', '--remote-debugging-port=9371', `--user-data-dir=${path.join(process.env.TEMP || here, 'yasmin-edge-shots5')}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 60 && !wsUrl; i++) {
  await sleep(500);
  try { const list = await (await fetch('http://127.0.0.1:9371/json')).json(); const pg = list.find((t) => t.type === 'page'); if (pg) wsUrl = pg.webSocketDebuggerUrl; } catch { /* */ }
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
const canvasShot = async (name, setup) => {
  const url = await js(`(() => { const g = window.game; ${setup}; g.renderer.render(g.scene, g.camera); return g.renderer.domElement.toDataURL('image/png'); })()`);
  if (url) { fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(url.split(',')[1], 'base64')); say(`ok ${name}`); } else say(`falhou ${name}`);
};

await cmd('Runtime.enable');
await cmd('Page.enable');
await cmd('Page.navigate', { url: 'http://127.0.0.1:5641/index.html' });
let done = false;
for (let i = 0; i < 400 && !done; i++) { await sleep(1000); done = await js('!!(window.game && window.game.loading && window.game.loading.done)'); }
say(`carregou: ${done}`);
await js(`document.getElementById('btn-start').click(), true`);
await frames(2);
await js(`window.game.charSelect.tryPortraits(), true`);
await frames(2);
await shot('01-escolha-personagem');
await js(`window.selectCharacter('yasmin')`);
await frames(2);
await js(`window.game.dayNight.time = 12`);

// AURA por dentro (câmera manual, render imediato)
await canvasShot('02-aura-interior', `g.roads.setEditMode(true); const s = g.loja.def; g.camera.position.set(s.x - 6.5, 2.1, s.z - 5.8); g.camera.lookAt(s.x + 3, 1.2, s.z + 3); g.camera.updateMatrixWorld()`);
await canvasShot('03-aura-interior-b', `const s = g.loja.def; g.camera.position.set(s.x + 7.5, 2.2, s.z - 5.5); g.camera.lookAt(s.x - 4, 1.0, s.z + 2.5); g.camera.updateMatrixWorld()`);
// PARE de perto
await canvasShot('04-placa-pare', `const p = g.city.stopSignSpots().find((q) => q.x > 90 && q.x < 100 && q.z > 95 && q.z < 102) || g.city.stopSignSpots()[0];
  const y = g.city.getSurfaceHeight(p.x, p.z) + 0.2 + 2.3; const nx = Math.sin(p.ry), nz = Math.cos(p.ry);
  g.camera.position.set(p.x + nx * 2.6 + nz * 0.6, y + 0.15, p.z + nz * 2.6 - nx * 0.6); g.camera.lookAt(p.x, y, p.z); g.camera.updateMatrixWorld()`);
await js(`window.game.roads.setEditMode(false), true`);
await frames(2);

// mira no ombro + tiros com traçante
await js(`(() => { const g = window.game, b = g.player.body;
  b.position.set(60, 1.2, 20); b.velocity.set(0, 0, 0);
  g.weapons.give('fuzil', { silent: true }); g.weapons.equip('fuzil');
  g.orbitCamera.yaw = Math.PI; g.orbitCamera.pitch = 0.06; g.weapons._aimHeld = true; return true; })()`);
await frames(6);
say('câmera: ' + await js(`JSON.stringify({ ombro: +window.game.orbitCamera.shoulder.toFixed(2), mira: +window.game.orbitCamera.aim.toFixed(2), fov: +window.game.camera.fov.toFixed(1) })`));
await js(`(() => { const g = window.game, c = g.camera, d = new THREE.Vector3();
  return true; })()`).catch(() => {});
await js(`(() => { const g = window.game, c = g.camera; const d = c.getWorldDirection(c.position.clone()).normalize();
  const n = g.npcs.npcs.find((p) => !p.inactive && p.state !== 'dead'); window.__npc = n;
  const t = c.position.clone().addScaledVector(d, 14); n.x = t.x; n.z = t.z; n.y = g.city.getSurfaceHeight(n.x, n.z);
  n.state = 'idle'; n.stateT = 99; n.yaw = Math.PI; return true; })()`);
await frames(2);
await js(`(() => { const g = window.game; const c = g.camera, n = window.__npc;
  c.lookAt(n.x, n.y + 1.25 * n.app.height, n.z); g.orbitCamera.pitch = Math.asin(Math.max(-0.9, Math.min(0.9, (c.position.y - (n.y + 1.2)) / c.position.distanceTo(new THREE.Vector3(n.x, n.y + 1.2, n.z)))));
  return true; })()`).catch(() => {});
await frames(3);
await js(`(() => { const g = window.game; for (let i = 0; i < 3; i++) { g.weapons.cooldown = 0; g.weapons.fire(); }
  g.weapons._tracers.forEach((t) => { if (t.t < 1) { t.dur = 40; t.t = 0.55; } }); return true; })()`);
say('npc: ' + await js(`JSON.stringify({ vida: window.__npc.health.hp, estado: window.__npc.state, acertos: window.game.weapons.stats.hits, tiros: window.game.weapons.stats.shots })`));
await frames(2);
await shot('05-mira-ombro-tiro');
ws.close();
try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']); } catch {}
server.closeAllConnections?.();
server.close();
say('fim');
setTimeout(() => process.exit(0), 500);
