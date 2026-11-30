// Diagnóstico no navegador: o personagem andando até a porta do carro (quadro a quadro).
// Uso (dentro de tests/): .\n.cmd diag3.mjs -> tests/diag3.txt
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = 5691, DBG = 9421;
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const log = [];
const say = (s) => { log.push(s); fs.writeFileSync(path.join(here, 'diag3.txt'), log.join('\n')); };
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
  '--window-size=960,540', `--remote-debugging-port=${DBG}`, `--user-data-dir=${path.join(process.env.TEMP || here, 'yasmin-edge-diag3')}`, 'about:blank'], { stdio: 'ignore' });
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
await cmd('Runtime.enable');
await cmd('Page.enable');
await cmd('Page.navigate', { url: `http://127.0.0.1:${PORT}/index.html` });
let done = false;
for (let i = 0; i < 400 && !done; i++) { await sleep(1000); done = await js('!!(window.game && window.game.loading && window.game.loading.done)'); }
say(`carregou: ${done}`);
await js(`window.selectCharacter('yasmin')`);
for (let i = 0; i < 120; i++) { await sleep(500); if (await js('window.game.ui.isGameStarted && window.game.player.ready')) break; }
// muito mais rápido: sem sombras, resolução mínima
await js(`(() => { const g = window.game; g.graphics.setMode('leve'); g.renderer.setPixelRatio(0.35); return true; })()`);
await js(`(() => { const g = window.game, vs = g.vehicles;
  const v = vs.spawn('sedan', 91.8, 30, 0, { role: 'parked' }); window.__car = v;
  g.player.placeAt(94.5, g.city.getSurfaceHeight(94.5, 31), 31); return !!v; })()`).then((r) => say('carro: ' + r));
await frames(3);
say('enter: ' + await js(`window.game.vehicles.enter(window.__car)`));
for (let i = 0; i < 40; i++) {
  await frames(1);
  const s = await js(`(() => { const g = window.game, vs = g.vehicles, p = g.player, b = p.body;
    return JSON.stringify({ st: vs.state, ph: vs.seq && vs.seq.phase, t: vs.seq && +vs.seq.t.toFixed(2), walk: vs.walkingToCar, ctl: vs.controlsPlayer,
      pos: [+p.group.position.x.toFixed(2), +p.group.position.z.toFixed(2)], body: [+b.position.x.toFixed(2), +b.position.y.toFixed(2), +b.position.z.toFixed(2)],
      vel: [+b.velocity.x.toFixed(2), +b.velocity.y.toFixed(2), +b.velocity.z.toFixed(2)], inp: [+p.velocity.x.toFixed(2), +p.velocity.z.toFixed(2)], moving: p.isMoving,
      stun: p.animator.isStunned, mask: b.collisionFilterMask, grp: b.collisionFilterGroup, sleep: b.sleepState, doorL: +window.__car.doorL.toFixed(2),
      dt: +g.weapons.timeScale.toFixed(2) }); })()`);
  say(`${i} ${s}`);
  if (s && s.includes('"st":"driving"')) break;
}
ws.close();
try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']); } catch {}
server.closeAllConnections?.();
server.close();
say('fim');
setTimeout(() => process.exit(0), 500);
