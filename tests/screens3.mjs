// Rodada 5 (Edge headless + WebGL por software): loading, menu, grÃ¡ficos, PARE, pausa com mapa/GPS, radar na moto.
// Uso: node screens3.mjs -> tests/shots3/*.png + tests/shots3/log.txt
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const shots = path.join(here, 'shots3');
fs.mkdirSync(shots, { recursive: true });
const log = [];
const say = (s) => { log.push(s); fs.writeFileSync(path.join(shots, 'log.txt'), log.join('\n')); };
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg' };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\//, '') || 'index.html');
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream', 'Content-Length': fs.statSync(p).size });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(5611, '127.0.0.1', r));
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
  '--window-size=1280,720', '--remote-debugging-port=9341', `--user-data-dir=${path.join(process.env.TEMP || here, 'yasmin-edge-shots3bb')}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 60 && !wsUrl; i++) {
  await sleep(500);
  try { const list = await (await fetch('http://127.0.0.1:9341/json')).json(); const pg = list.find((t) => t.type === 'page'); if (pg) wsUrl = pg.webSocketDebuggerUrl; } catch { /* subindo */ }
}
if (!wsUrl) { say('ERRO: Edge nÃ£o abriu'); process.exit(1); }
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === 'Runtime.exceptionThrown') say('EXCEÃ‡ÃƒO: ' + JSON.stringify(msg.params.exceptionDetails).slice(0, 1500));
  if (msg.method === 'Runtime.consoleAPICalled' && (msg.params.type === 'error' || msg.params.type === 'warning')) {
    say(`console.${msg.params.type}: ` + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 1500));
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
const key = (k) => js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', bubbles: true })), true`);

await cmd('Runtime.enable');
await cmd('Page.enable');
await cmd('Page.navigate', { url: 'http://127.0.0.1:5611/index.html' });
await shot('01-loading', 5000);
say('loading: ' + await js(`(() => { const l = window.game && window.game.loading; return l ? JSON.stringify({ pct: Math.round(l.progress()), arquivos: l.loaded + '/' + l.total, mb: (l.bytes().loaded / 1048576).toFixed(1) + '/' + (l.bytes().total / 1048576).toFixed(1) }) : 'sem window.game ainda'; })()`));
await shot('02-loading-meio', 8000);
say('loading: ' + await js(`(() => { const l = window.game && window.game.loading; return l ? JSON.stringify({ pct: Math.round(l.progress()), arquivos: l.loaded + '/' + l.total }) : '-'; })()`));
let done = false;
for (let i = 0; i < 300 && !done; i++) { await sleep(1000); done = await js('!!(window.game && window.game.loading && window.game.loading.done)'); }
say(`loading terminou: ${done}`);
await shot('03-menu-principal', 2500);
say('menu visÃ­vel: ' + await js(`!document.getElementById('main-menu').classList.contains('hidden')`));
say('grÃ¡ficos: ' + await js(`JSON.stringify({ gpu: window.game.graphics.gpuName, recomendado: window.game.graphics.recommended, atual: window.game.graphics.current, modo: window.game.graphics.mode })`));
await js(`document.getElementById('btn-graphics').click(), true`);
await shot('04-menu-graficos', 1500);
await js(`document.getElementById('btn-close-graphics').click(), true`);
await js(`document.getElementById('btn-start').click(), true`);
await shot('05-escolha-personagem', 1500);
await js(`window.selectCharacter('gustavo')`);
await sleep(3000);
say('npcs ativos: ' + await js(`window.game.npcs.active.length + ' de ' + window.game.npcs.npcs.length`));
say('placas PARE: ' + await js(`window.game.city.stopSignCount`));

// --- placa PARE e linha de retenÃ§Ã£o (cruzamento x=88, z=88), de dia
const cam = (x, z, dist, pitch, yaw, y = 0) => js(`(() => { const g = window.game, rig = g.roads._cameraRig;
  g.roads.editorFocus.set(${x}, ${y}, ${z}); rig.distance = ${dist}; rig.pitch = ${pitch}; rig.yaw = ${yaw};
  if (rig.target) rig.target.set(${x}, ${y}, ${z}); return true; })()`);
const editor = (on) => js(`(() => { const g = window.game; g.roads.setEditMode(${on});
  if (g.roads._markers) g.roads._markers.visible = false; if (g.roads._hintEl) g.roads._hintEl.style.display = 'none';
  document.querySelectorAll('.lil-gui').forEach((e) => { e.style.display = 'none'; }); return true; })()`);
await js(`window.game.dayNight.time = 11`);
await editor(true);
await cam(91, 104, 11, 0.12, 0); await shot('06-pare-a');
await cam(91, 104, 11, 0.12, Math.PI); await shot('07-pare-b');
await cam(88, 95, 26, 0.75, 0.4); await shot('08-linha-retencao');
await editor(false);

// --- radar acompanhando a moto
await js(`(() => { const g = window.game, b = g.player.body; b.position.set(5.5, 2, 5.5); b.velocity.set(0, 0, 0); return true; })()`);
await sleep(1500);
await key('e');
await sleep(2500);
say('montou na moto: ' + await js(`window.game.moto.isMounted`));
await js(`(() => { const m = window.game.moto.group; m.position.x += 40; return true; })()`);
await sleep(1500);
say('radar segue: ' + await js(`(() => { const g = window.game, m = g.moto.group.position, p = g.minimap._lastPos; return JSON.stringify({ moto: [m.x.toFixed(1), m.z.toFixed(1)], radar: [p.x.toFixed(1), p.z.toFixed(1)] }); })()`));
await shot('09-radar-moto', 1500);
await key('e');
await sleep(1500);

// --- pausa com mapa e GPS
await key('Escape');
await sleep(1500);
say('pausado: ' + await js(`window.game.ui.isPaused`));
await js(`window.game.minimap.setWaypoint(-264, -40, 'Parque do Lago'), true`);
await shot('10-pausa-mapa-gps', 2500);
say('rota na pausa: ' + await js(`(() => { const r = window.game.minimap.route; return r ? Math.round(r.length) + ' m, ' + r.points.length + ' pontos' : 'nenhuma'; })()`));
await js(`document.querySelector('.nd-tab[data-tab="graficos"]').click(), true`);
await shot('11-pausa-graficos', 1500);
await js(`document.querySelector('.nd-tab[data-tab="mapa"]').click(), true`);
await key('Escape');
await sleep(1000);
say('despausado: ' + !(await js(`window.game.ui.isPaused`)));
say('fps (swiftshader, CPU): ' + await js(`document.getElementById('fps-counter') && document.getElementById('fps-counter').textContent`));
say('renderer: ' + await js(`(() => { const i = window.game.renderer.info; return JSON.stringify({ calls: i.render.calls, tris: i.render.triangles, programs: i.programs.length, pixelRatio: window.game.renderer.getPixelRatio() }); })()`));
ws.close();
try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']); } catch {}
server.closeAllConnections?.();
server.close();
say('fim');
setTimeout(() => process.exit(0), 500);

