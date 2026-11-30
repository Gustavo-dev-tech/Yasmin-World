// Capturas do jogo real (Edge headless + WebGL por software): dia, noite, loja, NPCs, armas, GPS.
// Uso: node screens2.mjs -> tests/shots2/*.png + tests/shots2/log.txt
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const shots = path.join(here, 'shots2');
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
await new Promise((r) => server.listen(5597, '127.0.0.1', r));
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
  '--window-size=1280,720', '--remote-debugging-port=9334', `--user-data-dir=${path.join(process.env.TEMP || here, 'yasmin-edge-shots2')}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 60 && !wsUrl; i++) {
  await sleep(500);
  try { const list = await (await fetch('http://127.0.0.1:9334/json')).json(); const pg = list.find((t) => t.type === 'page'); if (pg) wsUrl = pg.webSocketDebuggerUrl; } catch { /* subindo */ }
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
  if (msg.method === 'Runtime.consoleAPICalled' && (msg.params.type === 'error' || msg.params.type === 'warning')) {
    say(`console.${msg.params.type}: ` + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 2500));
  }
});
const cmd = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expr) => {
  const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result && r.result.exceptionDetails) say('ERRO JS: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 800));
  return r.result?.result?.value;
};
const shot = async (name) => {
  await sleep(3500);
  const s = await cmd('Page.captureScreenshot', { format: 'png' });
  if (s.result?.data) { fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(s.result.data, 'base64')); say(`ok ${name}`); } else say(`falhou ${name}`);
};
await cmd('Runtime.enable');
await cmd('Page.enable');
await cmd('Page.navigate', { url: 'http://127.0.0.1:5597/index.html' });
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { await sleep(1000); ready = await js('!!(window.game && window.game.city && window.game.city._populated)'); }
say(`jogo pronto: ${ready}`);
await sleep(9000);
await js(`window.selectCharacter && window.selectCharacter('yasmin')`);
await sleep(4000);
say('estado: ' + await js(`JSON.stringify({ arvoresCidade: window.game.forestManager._city ? window.game.forestManager._city.trees.length : 0, npcs: window.game.npcs.npcs.length, postes: window.game.city._lamps.length, armas: window.game.weapons.pickups.length })`));

const cam = (x, z, dist, pitch, yaw, y = 0) => js(`(() => { const g = window.game, rig = g.roads._cameraRig;
  g.roads.editorFocus.set(${x}, ${y}, ${z}); rig.distance = ${dist}; rig.pitch = ${pitch}; rig.yaw = ${yaw};
  if (rig.target) rig.target.set(${x}, ${y}, ${z}); return true; })()`);
const editor = (on) => js(`(() => { const g = window.game; g.roads.setEditMode(${on});
  if (g.roads._markers) g.roads._markers.visible = false; if (g.roads._hintEl) g.roads._hintEl.style.display = 'none';
  document.querySelectorAll('.lil-gui').forEach((e) => { e.style.display = 'none'; }); return true; })()`);

// --- dia
await js(`window.game.dayNight.time = 11`);
await editor(true);
await cam(0, 0, 260, 0.62, 0.75); await shot('01-centro-predios-dia');
await cam(130, 60, 55, 0.18, 2.4); await shot('02-predios-rua-dia');
await cam(220, -225, 32, 0.22, 2.6); await shot('03-casas-portas-telhados');
await cam(-264, -60, 70, 0.35, -0.2); await shot('04-arvores-animadas-lago');
await cam(113.5, 4, 24, 0.12, 3.14); await shot('05-loja-fachada');
await cam(113.5, 22, 7.5, 0.25, 3.3, 1.2); await shot('06-loja-interior');
// --- noite
await js(`window.game.dayNight.time = 22`);
await cam(150, 2, 45, 0.25, 1.9); await shot('07-postes-noite-avenida');
await cam(220, -176, 40, 0.3, 2.2); await shot('08-postes-noite-bairro');
await cam(0, 0, 280, 0.55, 0.8); await shot('09-cidade-noite');
// --- jogo: NPCs, arma, radar com GPS
await js(`window.game.dayNight.time = 15`);
await editor(false);
await js(`(() => { const g = window.game; const p = g.npcs.npcs[0]; const b = g.weapons.player.body;
  b.position.set(p.x + 3, 3, p.z + 3); b.velocity.set(0, 0, 0);
  g.weapons.give('pistola'); g.weapons.drawn = true; g.minimap.setWaypoint(g.loja.doorPos.x, g.loja.doorPos.z, 'Loja de Roupas');
  const rig = g.roads._cameraRig; rig.distance = 6; rig.pitch = 0.25; return true; })()`);
await shot('10-jogo-npc-arma-radar-gps');
await js(`window.game.minimap.toggleBigMap(true)`);
await shot('11-mapa-gps');
await js(`window.game.minimap.toggleBigMap(false)`);
const fpsTxt = await js(`document.getElementById('fps-counter') && document.getElementById('fps-counter').textContent`);
say('fps (swiftshader, CPU): ' + fpsTxt);
say('renderer: ' + await js(`(() => { const i = window.game.renderer.info; return JSON.stringify({ calls: i.render.calls, tris: i.render.triangles, programs: i.programs.length }); })()`));
ws.close();
try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']); } catch {}
server.closeAllConnections?.();
server.close();
say('fim');
setTimeout(() => process.exit(0), 500);
