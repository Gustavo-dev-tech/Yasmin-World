// Rodada 6 (Edge headless + WebGL por software): personagem, lojas AURA/ARSENAL, PARE, mira no ombro,
// roda de armas P&B, vida, calibração, história. Uso: node screens4.mjs -> tests/shots4/*.png + log.txt
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const shots = path.join(here, 'shots4');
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
await new Promise((r) => server.listen(5621, '127.0.0.1', r));
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
  '--window-size=1280,720', '--remote-debugging-port=9351', `--user-data-dir=${path.join(process.env.TEMP || here, 'yasmin-edge-shots4')}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 60 && !wsUrl; i++) {
  await sleep(500);
  try { const list = await (await fetch('http://127.0.0.1:9351/json')).json(); const pg = list.find((t) => t.type === 'page'); if (pg) wsUrl = pg.webSocketDebuggerUrl; } catch { /* subindo */ }
}
if (!wsUrl) { say('ERRO: Edge não abriu'); process.exit(1); }
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === 'Runtime.exceptionThrown') say('EXCEÇÃO: ' + JSON.stringify(msg.params.exceptionDetails).slice(0, 1500));
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    say('console.error: ' + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 1200));
  }
});
const cmd = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expr) => {
  const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result && r.result.exceptionDetails) say('ERRO JS: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 800));
  return r.result?.result?.value;
};
const shot = async (name, wait = 3500) => {
  await sleep(wait);
  const s = await cmd('Page.captureScreenshot', { format: 'png' });
  if (s.result?.data) { fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(s.result.data, 'base64')); say(`ok ${name}`); } else say(`falhou ${name}`);
};
const key = (k, type = 'keydown') => js(`window.dispatchEvent(new KeyboardEvent('${type}', { key: '${k}', bubbles: true })), true`);

await cmd('Runtime.enable');
await cmd('Page.enable');
await cmd('Page.navigate', { url: 'http://127.0.0.1:5621/index.html' });
let done = false;
for (let i = 0; i < 400 && !done; i++) { await sleep(1000); done = await js('!!(window.game && window.game.loading && window.game.loading.done)'); }
say(`loading terminou: ${done}`);
await sleep(2000);
say('chão no início: ' + await js(`(() => { const g = window.game; const p = g.player.group.position; return JSON.stringify({ y: +p.y.toFixed(2), chao: +g.city.getSurfaceHeight(p.x, p.z).toFixed(2) }); })()`));
await js(`document.getElementById('btn-start').click(), true`);
await sleep(3000);
await js(`window.game.charSelect.tryPortraits(), true`);
await shot('01-escolha-personagem', 3000);
say('retrato yasmin: ' + await js(`(() => { const i = document.querySelector('img[data-char=yasmin]'); return i.dataset.rendered === '1' ? 'renderizado do modelo 3D' : (i.naturalWidth ? 'foto' : 'vazio'); })()`));
await js(`window.selectCharacter('yasmin')`);
await sleep(3000);

const cam = (x, z, dist, pitch, yaw, y = 0) => js(`(() => { const g = window.game, rig = g.roads._cameraRig;
  g.roads.editorFocus.set(${x}, ${y}, ${z}); rig.distance = ${dist}; rig.pitch = ${pitch}; rig.yaw = ${yaw};
  if (rig.target) rig.target.set(${x}, ${y}, ${z}); return true; })()`);
const editor = (on) => js(`(() => { const g = window.game; g.roads.setEditMode(${on});
  if (g.roads._markers) g.roads._markers.visible = false; if (g.roads._hintEl) g.roads._hintEl.style.display = 'none';
  document.querySelectorAll('.lil-gui').forEach((e) => { e.style.display = 'none'; }); return true; })()`);
await js(`window.game.dayNight.time = 12`);
await editor(true);
await cam(113.5, 3, 22, 0.12, Math.PI); await shot('02-aura-fachada');
await cam(113.5, 16.5, 9, 0.28, Math.PI + 0.25, 1.2); await shot('03-aura-interior-a');
await cam(110, 21, 7, 0.22, 0.9, 1.3); await shot('04-aura-interior-b');
await cam(-113.5, 3, 20, 0.12, Math.PI); await shot('05-arsenal-fachada');
await cam(-113.5, 16, 8, 0.25, Math.PI + 0.2, 1.2); await shot('06-arsenal-interior');
await cam(94.25, 98.4, 4.2, 0.06, 0.12, 2.0); await shot('07-placa-pare');
await editor(false);

// ---- jogo: fuzil, mira no ombro, tiro com traçante, NPC ferido com barra
await js(`(() => { const g = window.game, b = g.player.body;
  b.position.set(60, 1.2, 20); b.velocity.set(0, 0, 0);
  g.weapons.give('fuzil', { silent: true }); g.weapons.give('pistola', { silent: true }); g.weapons.give('granada', { silent: true });
  g.weapons.give('taco', { silent: true }); g.weapons.give('sniper', { silent: true }); g.weapons.equip('fuzil');
  g.orbitCamera.yaw = Math.PI; g.orbitCamera.pitch = 0.08;
  const n = g.npcs.npcs.find((p) => !p.inactive); n.x = 60.5; n.z = 32; n.state = 'idle'; n.stateT = 99; window.__npc = n;
  return true; })()`);
await sleep(2500);
await js(`window.game.weapons._aimHeld = true, true`);
await sleep(3000);
say('mira: ' + await js(`(() => { const g = window.game; return JSON.stringify({ shoulder: +g.orbitCamera.shoulder.toFixed(2), aim: +g.orbitCamera.aim.toFixed(2), fov: +g.camera.fov.toFixed(1), poseAim: +g.weapons.pose.aimW.toFixed(2) }); })()`));
await js(`(() => { const g = window.game; for (let i = 0; i < 3; i++) { g.weapons.cooldown = 0; g.weapons.fire(); }
  g.weapons._tracers.forEach((t) => { if (t.t < 1) t.dur = 30; }); return true; })()`);
say('npc após tiros: ' + await js(`JSON.stringify({ hp: window.__npc.health.hp, estado: window.__npc.state, acertos: window.game.weapons.stats.hits })`));
await shot('08-mira-ombro-tiro', 1500);
await js(`window.game.weapons._aimHeld = false, true`);
// ---- roda de armas (câmera lenta P&B)
await js(`window.game.weapons.openWheel(), true`);
await sleep(1500);
await js(`window.dispatchEvent(new MouseEvent('mousemove', { clientX: window.innerWidth / 2 + 150, clientY: window.innerHeight / 2 - 150 })), true`);
say('roda: ' + await js(`JSON.stringify({ aberta: window.game.weapons.wheel.isOpen, timeScale: +window.game.weapons.timeScale.toFixed(2), pb: window.game.renderer.domElement.classList.contains('nd-slowmo') })`));
await shot('09-roda-armas-camera-lenta', 2500);
await js(`window.game.weapons.closeWheel(true), true`);
// ---- vida (anel do radar) + barra de NPC
await js(`(() => { const g = window.game; g.playerHealth.health.damage(95); return true; })()`);
await sleep(800);
await shot('10-vida-anel-radar', 1500);
// ---- calibração (F7)
await js(`window.game.weapons.equip('pistola'), true`);
await key('F7');
await sleep(2500);
await js(`(() => { const g = window.game; g.weapons._cal.state = 'mirando'; g.orbitCamera.yaw = g.player.group.rotation.y + 0.9; g.orbitCamera.distance = 3.2; return true; })()`);
await shot('11-calibrar-arma', 3500);
await key('F7');
await sleep(1000);
// ---- pausa: aba HISTÓRIA
await key('Escape');
await sleep(1200);
await js(`document.querySelector('.nd-tab[data-tab="historia"]').click(), true`);
await shot('12-pausa-historia', 2000);
await key('Escape');
await sleep(800);
say('velocidade (m/s): ' + await js(`(() => { const p = window.game.player; return JSON.stringify({ andar: p.baseSpeed, correr: p.runSpeed }); })()`));
say('fps (swiftshader, CPU): ' + await js(`document.getElementById('fps-counter') && document.getElementById('fps-counter').textContent`));
say('renderer: ' + await js(`(() => { const i = window.game.renderer.info; return JSON.stringify({ calls: i.render.calls, tris: i.render.triangles, programs: i.programs.length }); })()`));
say('lojas: ' + await js(`JSON.stringify({ aura: window.game.loja.stats, arsenal: window.game.arsenal.stats })`));
ws.close();
try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']); } catch {}
server.closeAllConnections?.();
server.close();
say('fim');
setTimeout(() => process.exit(0), 500);
