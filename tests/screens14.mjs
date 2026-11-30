// Rodada 10 no navegador: botão do celular, sofá, cama, roda-gigante, garupa (moto e dragão),
// parceiro(a) atirando, aviso da polícia e dragão fora da casa.
// Uso (dentro de tests/): .\n.cmd screens14.mjs -> tests/shots14/*.png + log.txt
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = 5761, DBG = 9491;
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const shots = path.join(here, 'shots14');
fs.mkdirSync(shots, { recursive: true });
const log = [];
const say = (s) => { log.push(`[${new Date().toISOString().slice(11, 19)}] ${s}`); fs.writeFileSync(path.join(shots, 'log.txt'), log.join('\n')); };
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary', '.png': 'image/png', '.json': 'application/json', '.mp3': 'audio/mpeg', '.fbx': 'application/octet-stream' };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\//, '') || 'index.html');
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(p).pipe(res);
});
say('iniciando');
await new Promise((r, j) => { server.once('error', (e) => { say('ERRO servidor: ' + e.message); j(e); }); server.listen(PORT, '127.0.0.1', r); });
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--no-first-run', '--disable-sync', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
  '--window-size=1280,720', `--remote-debugging-port=${DBG}`, `--user-data-dir=${path.join(process.env.TEMP || here, 'yasmin-edge-shots14')}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 80 && !wsUrl; i++) {
  await sleep(500);
  try {
    const list = await (await fetch(`http://127.0.0.1:${DBG}/json`)).json();
    const pg = list.find((t) => t.type === 'page' && /about:blank|127\.0\.0\.1/.test(t.url)) || list.find((t) => t.type === 'page');
    if (pg) wsUrl = pg.webSocketDebuggerUrl;
  } catch { /* abrindo */ }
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
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') say('console.error: ' + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 400));
});
const cmd = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expr) => {
  const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, timeout: 600000 });
  if (r.result && r.result.exceptionDetails) say('ERRO JS: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 900));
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
// avança a lógica do(a) parceiro(a) sem desenhar (o headless desenha ~1 quadro a cada 5 s)
const compStep = (sec, until = 'false') => js(`(() => { const g = window.game, c = g.companion; let t = 0;
  for (let i = 0; i < ${Math.round(sec * 30)}; i++) {
    c.update(1 / 30, { playerPos: g.player.group.position, playerYaw: g.player.group.rotation.y, camera: g.camera, mounted: g.moto.isMounted || g.dragon.isMounted, moto: g.moto, dragon: g.dragon, canShoot: true });
    t += 1 / 30; if (${until}) break;
  }
  return JSON.stringify({ t: +t.toFixed(1), estado: c.state, garupa: c.mountKind, vida: Math.round(c.health.hp), tiros: c.combat.shots, acertos: c.combat.hits, arma: c.gun.visible, pos: c.group.position.toArray().map((v) => +v.toFixed(2)) }); })()`);

await cmd('Runtime.enable');
await cmd('Page.enable');
await cmd('Page.navigate', { url: `http://127.0.0.1:${PORT}/index.html` });
say('navegando');
let done = false;
for (let i = 0; i < 400 && !done; i++) { await sleep(1000); done = await js('!!(window.game && window.game.loading && window.game.loading.done)'); }
say(`carregou: ${done}`);
await js(`window.selectCharacter('gustavo')`);
for (let i = 0; i < 160; i++) { await sleep(500); if (await js('window.game.ui.isGameStarted && window.game.player.ready')) break; }
await js(`(() => { const g = window.game; g.dayNight.time = 11; document.querySelectorAll('.lil-gui').forEach((e) => { e.style.display = 'none'; }); return true; })()`);
say('dinheiro: ' + await js(`String(localStorage.getItem('game_money'))`));
await js(`new Promise((r) => { const t0 = performance.now(); const f = () => (window.game.companion.ready || performance.now() - t0 > 60000 ? r(true) : setTimeout(f, 300)); f(); })`);
say('parceira: ' + await compStep(0.1));

// ---------------------------------------------------------------- 1. botão do celular
const btn = await js(`(() => { const b = document.getElementById('phone-badge'); if (!b) return 'sem botão'; const r = b.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); b.click(); return JSON.stringify({ texto: b.textContent, noTopo: top === b || b.contains(top), aberto: window.game.phone.isOpen }); })()`);
say('botão do celular: ' + btn);
await frames(2);
await shot('01-celular-aberto-pelo-botao');
await js(`window.game.phone.toggle(false), true`);

// ---------------------------------------------------------------- 2. sofá e cama
await js(`(() => { const g = window.game, h = g.house; const s = h.spotWorld('sofa1'); g.player.placeAt(s.stand.x, h.FY, s.stand.z); return h.sitSofa(); })()`);
await frames(3);
await camShot('02-sofa', `const h = g.house, s = h.spotWorld('sofa1'); const p = g.player.group.position; g.camera.position.set(p.x + Math.sin(s.yaw) * 2.6 + Math.cos(s.yaw) * 1.2, h.FY + 1.5, p.z + Math.cos(s.yaw) * 2.6 - Math.sin(s.yaw) * 1.2); g.camera.lookAt(p.x, h.FY + 0.7, p.z)`);
await camShot('03-sofa-de-lado', `const h = g.house, s = h.spotWorld('sofa1'); const p = g.player.group.position; g.camera.position.set(p.x + Math.cos(s.yaw) * 2.4, h.FY + 0.9, p.z - Math.sin(s.yaw) * 2.4); g.camera.lookAt(p.x, h.FY + 0.6, p.z)`);
await js(`window.game.house.standUp(), true`);
await js(`(() => { const g = window.game, h = g.house; h._startPose('bed', { feet: [-8.95, 3.6], yaw: Math.PI / 2, stand: [-8.4, 4.55], node: 'cama' }); return true; })()`);
await frames(3);
await camShot('04-cama-de-lado', `const h = g.house; const p = g.player.group.position; g.camera.position.set(p.x + 0.4, h.FY + 1.0, p.z + 2.6); g.camera.lookAt(p.x - 0.8, h.FY + 0.65, p.z)`);
await js(`window.game.house.standUp(), true`);

// ---------------------------------------------------------------- 3. roda-gigante
await js(`(() => { const g = window.game, B = g.beach; g.player.placeAt(-170, 3, 380); return B.startRide(); })()`);
await frames(3);
await js(`(() => { const B = window.game.beach; for (let i = 0; i < 60; i++) B.update(1 / 30, { camera: window.game.camera, night: 0, active: true }); return true; })()`);
await frames(2);
await camShot('05-roda-gigante-cabine', `const B = g.beach, v = new g.player.group.position.constructor(); B._cabinPos(B.ride.cabin, v); g.camera.position.set(v.x + 2.6, v.y - 1.3, v.z - 3.2); g.camera.lookAt(v.x, v.y - 1.7, v.z)`);
await camShot('06-roda-gigante-frente', `const B = g.beach, v = new g.player.group.position.constructor(); B._cabinPos(B.ride.cabin, v); g.camera.position.set(v.x, v.y - 1.2, v.z - 3.4); g.camera.lookAt(v.x, v.y - 1.75, v.z)`);
await js(`window.game.beach._endRide(), true`);

// ---------------------------------------------------------------- 4. garupa da moto Twister
const motoInfo = await js(`(() => { const g = window.game, m = g.moto; if (!m.isLoaded) return 'moto não carregou'; const mp = m.group.position; g.player.placeAt(mp.x + 1.2, mp.y, mp.z); m.toggleMount(g.player, g.dogs); const c = g.companion; c.state = 'follow'; c._teleport(mp.x + 3, mp.z + 2, 0, null); return JSON.stringify({ montado: m.isMounted, moto: [mp.x, mp.z] }); })()`);
say('moto: ' + motoInfo);
say('garupa: ' + await compStep(6, `c.state === 'mount' && c._seatT > 0.6`));
await frames(3);
await camShot('07-garupa-moto-lado', `const m = g.moto.group; const yaw = m.rotation.y; g.camera.position.set(m.position.x + Math.cos(yaw) * 3.4, m.position.y + 1.5, m.position.z - Math.sin(yaw) * 3.4); g.camera.lookAt(m.position.x, m.position.y + 1.0, m.position.z)`);
await camShot('08-garupa-moto-tras', `const m = g.moto.group; const yaw = m.rotation.y; g.camera.position.set(m.position.x - Math.sin(yaw) * 3.6 + Math.cos(yaw) * 1.5, m.position.y + 1.9, m.position.z - Math.cos(yaw) * 3.6 - Math.sin(yaw) * 1.5); g.camera.lookAt(m.position.x, m.position.y + 1.0, m.position.z)`);
await js(`(() => { const g = window.game; g.moto.toggleMount(g.player, g.dogs); return true; })()`);
say('desceu da moto: ' + await compStep(0.2));

// ---------------------------------------------------------------- 5. garupa do dragão
const dr = await js(`(() => { const g = window.game, d = g.dragon; if (!d.isLoaded) return 'dragão não carregou'; const p = g.player.group.position; d.group.position.set(p.x + 6, 0.5, p.z); d.toggleMount(g.player, g.dogs); return JSON.stringify({ montado: d.isMounted }); })()`);
say('dragão: ' + dr);
await js(`(() => { const g = window.game; for (let i = 0; i < 40; i++) g.dragon.update(1 / 30, g.player, g.input, g.orbitCamera.yaw, g.dogs); return true; })()`);
say('garupa dragão: ' + await compStep(6, `c.state === 'mount' && c._seatT > 0.6`));
await frames(3);
await camShot('09-garupa-dragao', `const p = g.player.group.position; g.camera.position.set(p.x + 6, p.y + 2.5, p.z + 6); g.camera.lookAt(p.x, p.y + 0.8, p.z)`);
await js(`(() => { const g = window.game; g.dragon.toggleMount(g.player, g.dogs); return true; })()`);
say('desceu do dragão: ' + await compStep(0.2));

// ---------------------------------------------------------------- 6. parceira na briga
await js(`(() => { const g = window.game; g.player.placeAt(66, g.city.getSurfaceHeight(66, -1), -1); g.player.group.rotation.y = Math.PI / 2; const c = g.companion; c.state = 'follow'; c._clearPose(); c._teleport(68, 0.8, Math.PI / 2, null); window.__foe = g.enemies.spawn('sindicato', 84, -1, -Math.PI / 2, { hostile: true }); window.__foe.state = 'combat'; return !!window.__foe; })()`);
say('briga: ' + await compStep(1.2, `c.gun.visible && c.combat.shots > 0`));
await frames(2);
await camShot('10-parceira-atirando', `const c = g.companion.group.position; g.camera.position.set(c.x - 2.5, c.y + 1.9, c.z + 3.2); g.camera.lookAt(c.x + 4, c.y + 1.3, c.z)`);
say('inimigo: ' + await js(`JSON.stringify({ vida: Math.round(window.__foe.health.hp), estado: window.__foe.state })`));
await js(`(() => { const g = window.game; g.enemies.release(window.__foe); return true; })()`);

// ---------------------------------------------------------------- 7. aviso da polícia (viatura parada atrás do jogador)
const pol = await js(`(() => { const g = window.game, P = g.player.group.position; const v = g.vehicles.spawn('policia', P.x - 6, P.z, Math.PI / 2, { role: 'traffic', driver: { shirt: 0x1e3a6e } }); g.vehicles.onHonkAtPlayer(v); window.__cop = v; return JSON.stringify({ giroflex: v.siren, nivel: g.police.level, avisos: g.police.tol.strikes, toast: (document.getElementById('game-toast') || {}).textContent }); })()`);
say('aviso da polícia: ' + pol);
await frames(2);
await shot('11-aviso-policia');
await js(`(() => { const g = window.game; g.vehicles.onHonkAtPlayer(window.__cop); g.vehicles.onHonkAtPlayer(window.__cop); return true; })()`);
say('depois de 3 avisos: ' + await js(`JSON.stringify({ nivel: window.game.police.level, toast: (document.getElementById('game-toast') || {}).textContent })`));
await js(`(() => { const g = window.game; g.police.clear(true, true); window.__cop.keep = false; g.vehicles.despawn(window.__cop); return true; })()`);

// ---------------------------------------------------------------- 8. dragão fora da casa
const casa = await js(`(() => { const g = window.game, h = g.house; const s = h.spotWorld('sofa1'); g.player.placeAt(s.stand.x, h.FY, s.stand.z); const d = g.dragon.group.position; d.set(s.stand.x + 1, 0.5, s.stand.z); const antes = h.inLot(d.x, d.z); for (let i = 0; i < 5; i++) window.__keep && 0; return JSON.stringify({ antes }); })()`);
await frames(3);
say('dragão na casa: ' + casa + ' depois: ' + await js(`JSON.stringify({ noLote: window.game.house.inLot(window.game.dragon.group.position.x, window.game.dragon.group.position.z), pos: window.game.dragon.group.position.toArray().map((v) => +v.toFixed(1)) })`));
await camShot('12-dragao-fora-da-casa', `const h = g.house, d = g.dragon.group.position; g.camera.position.set(d.x + 20, 18, d.z + 20); g.camera.lookAt(d.x, 2, d.z)`);

say('final: ' + await js(`JSON.stringify({ calls: window.game.renderer.info.render.calls, dinheiro: localStorage.getItem('game_money') })`));
ws.close();
try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']); } catch {}
server.closeAllConnections?.();
server.close();
say('fim');
setTimeout(() => process.exit(0), 500);
