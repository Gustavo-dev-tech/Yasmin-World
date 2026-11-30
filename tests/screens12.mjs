// Rodada 8 (complemento): tela do celular na mão vista por cima do ombro (jogando com a Yasmin:
// o Gustavo ao lado) e o giroflex iluminando a rua à noite.
// Uso (dentro de tests/): .\n.cmd screens12.mjs -> tests/shots12/*.png + log.txt
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = 5731, DBG = 9461;
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const shots = path.join(here, 'shots12');
fs.mkdirSync(shots, { recursive: true });
const log = [];
const say = (s) => { log.push(`[${new Date().toISOString().slice(11, 19)}] ${s}`); fs.writeFileSync(path.join(shots, 'log.txt'), log.join('\n')); };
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
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--no-first-run', '--disable-sync', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
  '--window-size=1280,720', `--remote-debugging-port=${DBG}`, `--user-data-dir=${path.join(process.env.TEMP || here, 'yasmin-edge-shots12')}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 80 && !wsUrl; i++) {
  await sleep(500);
  try {
    const list = await (await fetch(`http://127.0.0.1:${DBG}/json`)).json();
    const pg = list.find((t) => t.type === 'page' && /about:blank|127\.0\.0\.1/.test(t.url)) || list.find((t) => t.type === 'page');
    if (pg) wsUrl = pg.webSocketDebuggerUrl;
  } catch { /* ainda abrindo */ }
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
ws.addEventListener('close', () => say('websocket fechou'));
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
const camShot = async (name, setup) => {
  const url = await js(`(() => { const g = window.game; ${setup}; g.renderer.render(g.scene, g.camera); return g.renderer.domElement.toDataURL('image/png'); })()`);
  if (url) { fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(url.split(',')[1], 'base64')); say(`ok ${name}`); } else say(`falhou ${name}`);
};
const waitFor = async (expr, maxFrames = 120) => { for (let i = 0; i < maxFrames; i++) { if (await js(expr)) return true; await frames(1); } return false; };

await cmd('Runtime.enable');
await cmd('Page.enable');
await cmd('Page.navigate', { url: `http://127.0.0.1:${PORT}/index.html` });
say('navegando');
let done = false;
for (let i = 0; i < 400 && !done; i++) { await sleep(1000); done = await js('!!(window.game && window.game.loading && window.game.loading.done)'); }
say(`carregou: ${done}`);
await js(`window.selectCharacter('yasmin')`);
for (let i = 0; i < 160; i++) { await sleep(500); if (await js('window.game.ui.isGameStarted && window.game.player.ready')) break; }
await js(`(() => { const g = window.game; g.dayNight.time = 11; document.querySelectorAll('.lil-gui').forEach((e) => { e.style.display = 'none'; }); return true; })()`);
const okC = await waitFor(`window.game.companion.ready && window.game.companion.state === 'follow'`, 200);
say('parceiro: ' + okC + ' ' + await js(`JSON.stringify({ nome: window.game.companion.name, estado: window.game.companion.state, dist: +window.game.companion.group.position.distanceTo(window.game.player.group.position).toFixed(1) })`));
await frames(2);
await shot('01-gustavo-ao-lado-jogando-com-yasmin');

// ---------------------------------------------------------------- celular na mão, visto por cima do ombro
await js(`(() => { const g = window.game; g.player.placeAt(20, g.city.getSurfaceHeight(20, 60), 60); g.player.group.rotation.y = 0; g.phone.toggle(true); return true; })()`);
await waitFor(`window.game.phoneProp.group.visible && window.game.phoneProp.w > 0.95`, 80);
await frames(2);
say('celular: ' + await js(`JSON.stringify({ visivel: window.game.phoneProp.group.visible, w: +window.game.phoneProp.w.toFixed(2), desenhos: window.game.phoneProp.stats.draws, versao: window.game.phone.version })`));
const over = `const p = g.player.group.position, f = g.phoneProp.group.position; g.camera.position.set(p.x - 0.3, p.y + 1.95, p.z - 0.42); g.camera.lookAt(f.x, f.y, f.z)`;
await camShot('02-celular-por-cima-do-ombro-inicio', over);
await js(`(() => { const ph = window.game.phone; ph.cur.sel = 5; ph.select(); return ph.cur.app; })()`);
await frames(3);
await camShot('03-celular-por-cima-do-ombro-agenda', over);
await shot('04-celular-canto-e-mao');
await js(`(() => { const ph = window.game.phone; ph.back(); ph.cur.sel = 1; ph.select(); return ph.cur.app; })()`);
await frames(3);
await camShot('05-celular-por-cima-do-ombro-mensagens', over);
await camShot('06-mao-segurando', `const p = g.player.group.position, f = g.phoneProp.group.position; g.camera.position.set(p.x - 0.75, p.y + 1.45, p.z + 0.55); g.camera.lookAt(f.x, f.y, f.z)`);
await js(`window.game.phone.toggle(false), true`);

// ---------------------------------------------------------------- queda livre (como no salto do helicóptero), sobre a praça aberta
await js(`(() => { const g = window.game, b = g.player.body; g.player.placeAt(20, 70, 60); b.velocity.set(5, 0, 0); g.player.forceFreefall = true; return true; })()`);
await waitFor(`window.game.player.inFreefall && window.game.player.fall.sky > 0.95`, 60);
say('caindo: ' + await js(`JSON.stringify({ caindo: window.game.player.inFreefall, vy: +window.game.player.body.velocity.y.toFixed(1), y: +window.game.player.group.position.y.toFixed(1), pose: +window.game.player.fall.sky.toFixed(2), tilt: +window.game.player.model.rotation.x.toFixed(2) })`));
await camShot('09-paraquedista-lado', `const p = g.player.group.position; g.camera.position.set(p.x + 3.4, p.y + 1.6, p.z + 2.2); g.camera.lookAt(p.x, p.y + 0.9, p.z)`);
await camShot('10-paraquedista-de-cima', `const p = g.player.group.position; g.camera.position.set(p.x - 1.0, p.y + 4.2, p.z + 1.4); g.camera.lookAt(p.x, p.y + 0.8, p.z)`);
await waitFor(`!window.game.player.inFreefall`, 300);
say('pousou: ' + await js(`JSON.stringify({ pouso: window.game.player.fall.lastLanding, vida: window.game.playerHealth.health.hp, morto: window.game.playerHealth.dead, pos: [+window.game.player.group.position.x.toFixed(1), +window.game.player.group.position.y.toFixed(1), +window.game.player.group.position.z.toFixed(1)] })`));
await frames(2);
await shot('11-pousou-de-20-metros');
await waitFor(`!window.game.playerHealth.dead`, 300);

// ---------------------------------------------------------------- giroflex iluminando a rua à noite
await js(`(() => { const g = window.game; g.dayNight.time = 21.5; g.player.placeAt(3.5, g.city.getSurfaceHeight(3.5, 190), 190); g.player.group.rotation.y = Math.PI; return true; })()`);
await js(`window.game.police.report(1, 'testou a polícia à noite', window.game.player.group.position), true`);
const okU = await waitFor(`window.game.police.units.length > 0`, 80);
await js(`(() => { const g = window.game, u = g.police.units[0]; const v = u.v; v.x = -3; v.z = 176; v.yaw = 0; v.speed = 0; v.script = { x: v.x, z: v.z, speed: 0, stopDist: 50, done: true, hold: true }; if (v.ai) g.vehicles.ai.detach(v); u.state = 'deployed'; return true; })()`);
await frames(6);
say('viatura à noite: ' + okU + ' ' + await js(`JSON.stringify({ luzes: window.game.lightRig.lights.map((l) => [+l.intensity.toFixed(1), l.color.getHexString()]), sirene: window.game.police.units[0] && window.game.police.units[0].v.siren })`));
// fase do giroflex escolhida à mão (vermelho aceso / azul aceso) e as 2 luzes do LightRig no lugar
const glowAt = (red) => `const v = g.police.units[0].v, R = g.vehicles.renderer; let t = 100;
  const want = (tt) => (${red} ? R.sirenLevel(v, 0, tt) > 0.9 && R.sirenLevel(v, 1, tt) < 0.2 : R.sirenLevel(v, 1, tt) > 0.9 && R.sirenLevel(v, 0, tt) < 0.2);
  while (!want(t + 0.0001) && t < 103) t += 0.004;
  g.vehicles.time = t; g.vehicles.update(0.0001, {});
  for (let k = 0; k < 8; k++) { g.police._glow({ night: 1, camera: g.camera, playerPos: g.player.group.position }); g.lightRig.apply(); }
  g.camera.position.set(v.x + 6, 2.4, v.z + 7); g.camera.lookAt(v.x, 0.8, v.z)`;
await camShot('07-giroflex-noite-vermelho', glowAt(true));
say('luzes (vermelho): ' + await js(`JSON.stringify(window.game.lightRig.lights.map((l) => [+l.intensity.toFixed(1), l.color.getHexString()]))`));
await camShot('08-giroflex-noite-azul', glowAt(false));
say('luzes (azul): ' + await js(`JSON.stringify(window.game.lightRig.lights.map((l) => [+l.intensity.toFixed(1), l.color.getHexString()]))`));
say('final: ' + await js(`JSON.stringify({ calls: window.game.renderer.info.render.calls, nivel: window.game.police.level })`));
ws.close();
try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']); } catch {}
server.closeAllConnections?.();
server.close();
say('fim');
setTimeout(() => process.exit(0), 500);
