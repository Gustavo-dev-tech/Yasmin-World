// Diagnóstico: câmera de ombro. Saída: tests/diag2.txt
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const out = [];
const say = (s) => { out.push(s); fs.writeFileSync(path.join(here, 'diag2.txt'), out.join('\n')); };
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\//, '') || 'index.html');
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(5631, '127.0.0.1', r));
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--window-size=960,540', '--remote-debugging-port=9361', `--user-data-dir=${path.join(process.env.TEMP || here, 'yasmin-edge-diag2')}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 60 && !wsUrl; i++) {
  await sleep(500);
  try { const list = await (await fetch('http://127.0.0.1:9361/json')).json(); const pg = list.find((t) => t.type === 'page'); if (pg) wsUrl = pg.webSocketDebuggerUrl; } catch { /* */ }
}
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
  const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result && r.result.exceptionDetails) say('ERRO JS: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 600));
  return r.result?.result?.value;
};
await cmd('Runtime.enable');
await cmd('Page.navigate', { url: 'http://127.0.0.1:5631/index.html' });
let done = false;
for (let i = 0; i < 400 && !done; i++) { await sleep(1000); done = await js('!!(window.game && window.game.loading && window.game.loading.done)'); }
say('carregou: ' + done);
await js(`window.selectCharacter('yasmin')`);
await sleep(2500);
await js(`(() => { const g = window.game; g.__calls = { orbit: 0, weap: 0, active: 0 };
  const ou = g.orbitCamera.update.bind(g.orbitCamera); g.orbitCamera.update = (...a) => { g.__calls.orbit++; return ou(...a); };
  const wu = g.weapons.update.bind(g.weapons); g.weapons.update = (dt, o) => { g.__calls.weap++; if (o && o.enabled && g.weapons.canAct()) g.__calls.active++; return wu(dt, o); };
  g.weapons.give('fuzil', { silent: true }); g.weapons.equip('fuzil'); g.weapons._aimHeld = true; return true; })()`);
for (let i = 0; i < 8; i++) {
  await sleep(700);
  say(await js(`(() => { const g = window.game, oc = g.orbitCamera, w = g.weapons, ui = g.ui;
    return JSON.stringify({ calls: g.__calls, st: oc.shoulderTarget, sh: +oc.shoulder.toFixed(3), at: oc.aimTarget, aim: +oc.aim.toFixed(3), ed: oc.editorMode,
      fov: +g.camera.fov.toFixed(1), drawn: w.drawn, aiming: w.aiming, canAct: w.canAct(), started: ui.isGameStarted, paused: ui.isPaused,
      editing: g.roads.isEditing, big: g.minimap.bigMapOpen, loja: g.loja.shopActive, ars: g.arsenal.shopActive, dead: g.playerHealth.dead, same: w.orbitCamera === oc }); })()`));
}
ws.close();
try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']); } catch {}
server.close();
say('fim');
setTimeout(() => process.exit(0), 300);
