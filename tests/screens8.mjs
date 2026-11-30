// Veículos no navegador: trânsito, entrar (porta abre, senta), dirigir, motorista, noite, roubo.
// Uso (dentro de tests/): .\n.cmd screens8.mjs -> tests/shots8/*.png + log.txt
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = 5684, DBG = 9414;
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const shots = path.join(here, 'shots8');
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
await new Promise((r, j) => { server.once('error', (e) => { say('ERRO servidor: ' + e.message); j(e); }); server.listen(PORT, '127.0.0.1', r); });
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
  '--window-size=1280,720', `--remote-debugging-port=${DBG}`, `--user-data-dir=${path.join(process.env.TEMP || here, 'yasmin-edge-shots8b')}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 60 && !wsUrl; i++) {
  await sleep(500);
  try { const list = await (await fetch(`http://127.0.0.1:${DBG}/json`)).json(); const pg = list.find((t) => t.type === 'page'); if (pg) wsUrl = pg.webSocketDebuggerUrl; } catch { /* */ }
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
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') say('console.error: ' + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 600));
});
const cmd = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expr) => {
  const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, timeout: 600000 });
  if (r.result && r.result.exceptionDetails) say('ERRO JS: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 700));
  return r.result?.result?.value;
};
const frames = (n) => js(`new Promise((r) => { let k = 0; const f = () => (++k >= ${n} ? r(true) : requestAnimationFrame(f)); requestAnimationFrame(f); })`);
const shot = async (name) => {
  const s = await cmd('Page.captureScreenshot', { format: 'png' });
  if (s.result?.data) { fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(s.result.data, 'base64')); say(`ok ${name}`); } else say(`falhou ${name}`);
};
// câmera posicionada à mão (render na hora, sem a câmera orbital mexer)
const camShot = async (name, setup) => {
  const url = await js(`(() => { const g = window.game; ${setup}; g.renderer.render(g.scene, g.camera); return g.renderer.domElement.toDataURL('image/png'); })()`);
  if (url) { fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(url.split(',')[1], 'base64')); say(`ok ${name}`); } else say(`falhou ${name}`);
};
const vstate = () => js(`(() => { const v = window.game.vehicles; const a = v.vehicles.filter((o) => o.active);
  return JSON.stringify({ ativos: a.length, transito: a.filter((o) => o.role === 'traffic').length, estacionados: a.filter((o) => o.role === 'parked').length,
    estado: v.state, fase: v.seq && v.seq.phase, malhas: v.renderer.drawCalls, stats: v.stats, obst: v.obstacles.items.length }); })()`);

await cmd('Runtime.enable');
await cmd('Page.enable');
await cmd('Page.navigate', { url: `http://127.0.0.1:${PORT}/index.html` });
say('navegando');
let done = false;
for (let i = 0; i < 400 && !done; i++) { await sleep(1000); done = await js('!!(window.game && window.game.loading && window.game.loading.done)'); }
say(`carregou: ${done}`);
await js(`window.selectCharacter('yasmin')`);
for (let i = 0; i < 120; i++) { await sleep(500); if (await js('window.game.ui.isGameStarted && window.game.player.ready')) break; }
await js(`(() => { const g = window.game; g.dayNight.time = 12; document.querySelectorAll('.lil-gui').forEach((e) => { e.style.display = 'none'; }); return true; })()`);
// jogador na calçada da rua x = 88 (entre z = 0 e 88): trânsito passando
await js(`(() => { const g = window.game; g.player.placeAt(95.5, g.city.getSurfaceHeight(95.5, 44), 44); g.orbitCamera.yaw = Math.PI / 2 + 0.5; g.orbitCamera.pitch = 0.22; g.orbitCamera.distance = 9; return true; })()`);
await frames(25);
say('veículos: ' + await vstate());
await shot('01-transito-rua');

// carro mais perto: estaciona ao lado do jogador (parado) e entra
await js(`(() => { const g = window.game, vs = g.vehicles;
  let v = vs.vehicles.find((o) => o.active && o.role === 'parked' && o.T.kind === 'car');
  if (!v) v = vs.spawn('sedan', 92, 30, 0, { role: 'parked' });
  vs.despawn && 0;
  v.x = 91.8; v.z = 30; v.yaw = 0; v.speed = 0; v.vLat = 0; v.angVel = 0; v._grounded = false;
  window.__car = v;
  g.player.placeAt(94.5, g.city.getSurfaceHeight(94.5, 31), 31);
  return v.type + ' ' + v.label; })()`).then((t) => say('carro para entrar: ' + t));
await frames(4);
say('entrar: ' + await js(`window.game.vehicles.enter(window.__car)`));
for (let i = 0; i < 80; i++) { await frames(1); const ph = await js(`window.game.vehicles.seq && window.game.vehicles.seq.phase`); if (ph === 'open' || ph === 'in') break; }
await frames(2);
say('porta: ' + await js(`(() => { const g = window.game, vs = g.vehicles, v = window.__car, E = vs.renderer.types[v.type];
  const p = g.renderer.properties.get(E.paint.material).currentProgram;
  const attrs = p ? Object.keys(p.getAttributes()) : null;
  return JSON.stringify({ atual: vs.current === v, fase: vs.seq && vs.seq.phase, doorL: +v.doorL.toFixed(2), iDoor: [E.paint.geometry.attributes.iDoor.getX(v.slot), E.paint.geometry.attributes.iDoor.getY(v.slot)],
    atributos: attrs, jogador: [+g.player.group.position.x.toFixed(2), +g.player.group.position.z.toFixed(2)], carro: [+v.x.toFixed(2), +v.z.toFixed(2), +v.yaw.toFixed(2)] }); })()`));
await camShot('02-porta-aberta', `const v = window.__car; g.camera.position.set(v.x + 4.6, v.y + 1.7, v.z - 3.2); g.camera.lookAt(v.x + 0.6, v.y + 0.9, v.z + 0.1)`);
for (let i = 0; i < 80; i++) { await frames(1); if (await js(`window.game.vehicles.seq && window.game.vehicles.seq.phase === 'in' && window.game.vehicles.seq.t > 0.3`)) break; }
await camShot('03-entrando', `const v = window.__car; g.camera.position.set(v.x + 4.2, v.y + 1.6, v.z - 1.5); g.camera.lookAt(v.x + 0.4, v.y + 0.9, v.z)`);
for (let i = 0; i < 80; i++) { await frames(1); if (await js(`window.game.vehicles.state === 'driving'`)) break; }
say('depois de entrar: ' + await vstate());
await camShot('04-sentado-pela-janela', `const v = window.__car; g.camera.position.set(v.x + 2.6, v.y + 1.35, v.z + 0.3); g.camera.lookAt(v.x + 0.3, v.y + 0.95, v.z - 0.1)`);
// dirige alguns metros (W)
await js(`window.game.input.keys.w = true, true`);
await frames(30);
await js(`window.game.input.keys.w = false, true`);
await frames(6);
say('dirigindo: ' + await js(`JSON.stringify({ vel: +(window.__car.speed * 3.6).toFixed(1), x: +window.__car.x.toFixed(1), z: +window.__car.z.toFixed(1), hud: getComputedStyle(document.getElementById('veh-hud')).display, camDist: window.game.orbitCamera.distance })`));
await shot('05-dirigindo-camera');
// sai do carro
say('sair: ' + await js(`window.game.vehicles.handleUse({})`));
for (let i = 0; i < 120; i++) { await frames(1); if (await js(`window.game.vehicles.state === 'foot'`)) break; }
say('a pé de novo: ' + await vstate());
await frames(4);
await shot('06-desceu');

// roubo: carro do trânsito com motorista
const jack = await js(`(() => { const g = window.game, vs = g.vehicles;
  const pp = g.player.group.position;
  const list = vs.vehicles.filter((o) => o.active && o.role === 'traffic' && o.T.kind === 'car' && o.driver && o.driver.app);
  list.sort((a, b) => Math.hypot(a.x - pp.x, a.z - pp.z) - Math.hypot(b.x - pp.x, b.z - pp.z));
  const v = list[0]; if (!v) return 'sem carro';
  v.hold = true; v.speed = 0;
  window.__jack = v;
  return v.label + ' em ' + v.x.toFixed(0) + ',' + v.z.toFixed(0); })()`);
say('roubo: ' + jack);
await js(`(() => { const g = window.game, vs = g.vehicles, v = window.__jack; if (!v) return false;
  const m = v.matrix.elements; // ponto ao lado da porta (local x = 2.0, z = -0.2)
  const lx = 2.0, lz = -0.2; const x = m[0] * lx + m[8] * lz + m[12], z = m[2] * lx + m[10] * lz + m[14];
  g.player.placeAt(x, g.city.getSurfaceHeight(x, z), z); return vs.enter(v); })()`).then((r) => say('roubar: ' + r));
for (let i = 0; i < 90; i++) { await frames(1); if (await js(`!!(window.game.vehicles.seq && window.game.vehicles.seq.jacked)`)) break; }
await frames(3);
await camShot('07-roubo-motorista-fora', `const v = window.__jack; const m = v.matrix.elements; const lx = 5.5, lz = -3.5;
  g.camera.position.set(m[0] * lx + m[8] * lz + m[12], v.y + 2.2, m[2] * lx + m[10] * lz + m[14]); g.camera.lookAt(v.x, v.y + 0.8, v.z)`);
for (let i = 0; i < 90; i++) { await frames(1); if (await js(`window.game.vehicles.state === 'driving'`)) break; }
say('depois do roubo: ' + await vstate());

// noite: faróis e lanternas do trânsito
await js(`(() => { const g = window.game; g.vehicles.forceExit(); g.dayNight.time = 21.5; g.player.placeAt(95.5, g.city.getSurfaceHeight(95.5, 60), 60);
  g.orbitCamera.yaw = Math.PI / 2 + 0.4; g.orbitCamera.pitch = 0.2; g.orbitCamera.distance = 10; return true; })()`);
await frames(20);
await shot('08-noite-farois');
say('final: ' + await vstate());
ws.close();
try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']); } catch {}
server.closeAllConnections?.();
server.close();
say('fim');
setTimeout(() => process.exit(0), 500);
