// Rodada 9: restaurantes (fachadas), app Delivery no celular e o motoboy saindo do restaurante
// até o jogador. Uso (dentro de tests/): .\n.cmd screens13.mjs -> tests/shots13/*.png + log.txt
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = 5751, DBG = 9481;
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const shots = path.join(here, 'shots13');
fs.mkdirSync(shots, { recursive: true });
const log = [];
const say = (s) => { log.push(`[${new Date().toISOString().slice(11, 19)}] ${s}`); fs.writeFileSync(path.join(shots, 'log.txt'), log.join('\n')); };
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary', '.png': 'image/png', '.json': 'application/json', '.mp3': 'audio/mpeg' };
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
  '--window-size=1280,720', `--remote-debugging-port=${DBG}`, `--user-data-dir=${path.join(process.env.TEMP || here, 'yasmin-edge-shots13')}`, 'about:blank'], { stdio: 'ignore' });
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
// avança só a lógica (trânsito + delivery) sem desenhar: o headless desenha ~1 quadro a cada 5 s
const step = (sec, until = 'false') => js(`(() => { const g = window.game, P = g.player.group.position; let t = 0;
  for (let i = 0; i < ${Math.round(sec * 30)}; i++) { g.vehicles.update(1 / 30, {}); g.delivery.update(1 / 30, { playerPos: P }); t += 1 / 30; if (${until}) break; }
  const o = g.delivery.order; return JSON.stringify({ t: +t.toFixed(1), estado: o ? o.state : null, d: o && o.dist != null ? +o.dist.toFixed(1) : null, moto: o && o.v ? [+o.v.x.toFixed(1), +o.v.z.toFixed(1), +o.v.speed.toFixed(1)] : null }); })()`);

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
say('restaurantes: ' + await js(`JSON.stringify(window.game.delivery.restaurants.map((r) => [r.id, r.name, +r.door.x.toFixed(1), +r.door.z.toFixed(1)]))`));

// ---------------------------------------------------------------- fachadas
const ids = ['pizza', 'burger', 'sushi', 'acai', 'pastel', 'churrasco'];
for (let i = 0; i < ids.length; i++) {
  await camShot(`0${i + 1}-fachada-${ids[i]}`, `const r = g.delivery.restaurant('${ids[i]}'); const c = r.toWorld(-9, 27), t = r.toWorld(0, 6); g.camera.position.set(c.x, r.base + 5.5, c.z); g.camera.lookAt(t.x, r.base + 3.6, t.z)`);
}

// ---------------------------------------------------------------- app Delivery
await js(`(() => { const g = window.game; g.player.placeAt(-150, g.city.getSurfaceHeight(-150, 94.6), 94.6); g.player.group.rotation.y = Math.PI / 2; return true; })()`);
await frames(3);
await js(`(() => { const ph = window.game.phone; ph.toggle(true); ph.cur.sel = ph._items().findIndex((a) => a.id === 'delivery'); ph.select(); return ph.cur.app; })()`);
await frames(3);
await shot('07-app-delivery-lista');
await js(`(() => { const ph = window.game.phone; ph.cur.sel = ph._items().findIndex((r) => r.id === 'acai'); ph.select(); return ph.cur.app; })()`);
await frames(2);
await shot('08-app-delivery-acai');
await js(`(() => { const ph = window.game.phone; ph.cur.sel = 0; ph.select(); return ph.cur.app; })()`);
await frames(2);
await shot('09-app-pedido-preparando');
say('pedido: ' + await js(`JSON.stringify(window.game.delivery.status())`));
await js(`window.game.phone.toggle(false), true`);

// ---------------------------------------------------------------- motoboy sai do restaurante
say('preparo: ' + await step(12, `g.delivery.order && g.delivery.order.state === 'saindo'`));
say('saindo: ' + await step(1.2));
await camShot('10-motoboy-saindo-do-restaurante', `const v = g.delivery.order.v, r = g.delivery.order.rest; const c = r.toWorld(11, 24); g.camera.position.set(c.x, r.base + 3.2, c.z); g.camera.lookAt(v.x, v.y + 1, v.z)`);
say('rota: ' + await step(4, `g.delivery.order && g.delivery.order.state === 'chegando'`));
await camShot('11-motoboy-a-caminho', `const v = g.delivery.order.v; const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw); g.camera.position.set(v.x - fx * 5 + fz * 2, v.y + 2.6, v.z - fz * 5 - fx * 2); g.camera.lookAt(v.x, v.y + 1.1, v.z)`);
say('chegando: ' + await step(20, `g.delivery.order && g.delivery.order.state === 'esperando'`));
await step(0.5);
await frames(3);
await shot('12-motoboy-chegou-do-lado');
await camShot('13-motoboy-e-jogador', `const v = g.delivery.order.v, p = g.player.group.position; g.camera.position.set((v.x + p.x) / 2 + 4.5, p.y + 2.4, (v.z + p.z) / 2 + 4.5); g.camera.lookAt((v.x + p.x) / 2, p.y + 1, (v.z + p.z) / 2)`);
say('esperando: ' + await js(`JSON.stringify({ st: window.game.delivery.status(), bag: window.game.delivery.bag.visible, d: +Math.hypot(window.game.delivery.order.v.x - window.game.player.group.position.x, window.game.delivery.order.v.z - window.game.player.group.position.z).toFixed(2), interacoes: window.game.delivery.interactions(window.game.player.group.position).map((q) => q.label) })`));
// pega o pedido como o E faria
say('entrega: ' + await js(`(() => { const g = window.game, v = g.delivery.order.v, P = g.player.group.position; const it = g.delivery.interactions({ x: v.x + 1, z: v.z }).find((q) => q.priority === 2); if (it) it.action(); return JSON.stringify({ ok: !!it, pedido: g.delivery.order, ultimo: g.delivery.last, vida: g.playerHealth.health.hp }); })()`));
await frames(3);
await shot('14-pedido-entregue');
say('final: ' + await js(`JSON.stringify({ calls: window.game.renderer.info.render.calls, tris: window.game.renderer.info.render.triangles })`));
ws.close();
try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']); } catch {}
server.closeAllConnections?.();
server.close();
say('fim');
setTimeout(() => process.exit(0), 500);
