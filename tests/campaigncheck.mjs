// Rodada 14 — confere a campanha no navegador de verdade (Edge headless, física e modelos reais):
// boot sem erro, chão do pátio do castelo, onde a guarda de Kael e as outras lutas nascem.
// Uso (dentro de tests/): .\n.cmd campaigncheck.mjs -> tests/campaigncheck.txt (+ .png)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = 5762, DBG = 9492;
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const log = [];
const say = (s) => { log.push(`[${new Date().toISOString().slice(11, 19)}] ${s}`); fs.writeFileSync(path.join(here, 'campaigncheck.txt'), log.join('\n') + '\n'); };
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary', '.png': 'image/png', '.json': 'application/json', '.mp3': 'audio/mpeg', '.fbx': 'application/octet-stream' };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\//, '') || 'index.html');
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
const url = `http://127.0.0.1:${PORT}/index.html`;
say('abrindo ' + url);
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const prof = path.join(process.env.TEMP || here, 'yasmin-edge-r14-' + Date.now());
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--no-first-run', '--disable-sync', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
  '--window-size=1280,720', `--remote-debugging-port=${DBG}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const quit = (code) => { try { child.kill(); } catch { /* */ } setTimeout(() => process.exit(code), 500); };
setTimeout(() => { say('TEMPO ESGOTADO'); quit(2); }, 9 * 60 * 1000);
let wsUrl = null;
for (let i = 0; i < 80 && !wsUrl; i++) {
  await sleep(500);
  try {
    const list = await (await fetch(`http://127.0.0.1:${DBG}/json`)).json();
    const pg = list.find((t) => t.type === 'page');
    if (pg) wsUrl = pg.webSocketDebuggerUrl;
  } catch { /* abrindo */ }
}
if (!wsUrl) { say('ERRO: Edge não abriu'); quit(1); }
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') say('EXCEÇÃO: ' + JSON.stringify(m.params.exceptionDetails).slice(0, 1500));
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') say('console.error: ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 600));
});
const cmd = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expr) => {
  const r = await cmd('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, timeout: 60000 });
  if (r.result?.exceptionDetails) return 'ERRO: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 800);
  return r.result?.result?.value;
};
await cmd('Runtime.enable'); await cmd('Page.enable');
await cmd('Page.navigate', { url });
let done = false;
for (let i = 0; i < 300 && !done; i++) {
  await sleep(1000);
  done = await js('!!(window.game && window.game.loading && window.game.loading.done && window.game.castle && window.game.castle.ready)');
}
say('carregou (com castelo): ' + done);
if (!done) quit(1);
await sleep(3000);
say('chão: ' + await js(`(() => { const g = window.game, yard = g.castleYard(), gr = g.enemies.groundAt;
  const c = g.castle.params;
  return JSON.stringify({ yard, patio: gr(c.posX, c.posZ, yard.y).toFixed(2), patioDeBaixo: gr(c.posX, c.posZ, 0).toFixed(2),
    peDaEscada: gr(0, -205).toFixed(2), meioDaEscada: gr(0, -212, 1.5).toFixed(2), fora: gr(100, 100).toFixed(2),
    obstaculos: g.vehicles.obstacles.items.length }); })()`));
// cada luta da campanha: nasce, mede e libera (sem jogar a missão)
const fights = await js(`(async () => {
  const g = window.game, C = g.campaign;
  const mod = await import('./src/story/Campaign.js');
  const out = [];
  for (const [id, M] of Object.entries(mod.CAMPAIGN)) {
    for (const s of M.steps.filter((q) => q.type === 'fight')) {
      C.active = id;
      C._spawn(s);
      const list = g.enemies.list.filter((e) => e.active && e.tag === s.tag);
      // 30 quadros de física dos inimigos (colisão, chão) parados
      for (let k = 0; k < 30; k++) g.enemies._collide();
      const ys = list.map((e) => +e.y.toFixed(2));
      const bad = list.filter((e) => g.campaign.blocked(e.x, e.z, e.y)).length;
      const c = C.fightAt;
      const far = Math.max(0, ...list.map((e) => Math.hypot(e.x - c.x, e.z - c.z)));
      out.push(id + ' ' + s.tag + ': ' + list.length + '/' + C.fightN + ' nasceram, ' + bad + ' em lugar bloqueado, y ' + Math.min(...ys) + '..' + Math.max(...ys) + ', mais longe ' + far.toFixed(1) + ' m do centro (' + c.x.toFixed(0) + ',' + c.z.toFixed(0) + ')');
      g.enemies.clearTag(s.tag);
      C.active = null;
    }
  }
  return out.join('\\n');
})()`);
say('lutas:\n' + fights);
say('estrelas: ' + await js(`(() => { const C = window.game.campaign; return ['1-3','2-1','2-2','2-3','2-4','3-1','3-2','4-1','4-2','4-3','5-1'].map((id) => { const p = C.startPos(id); return id + '(' + p.x.toFixed(0) + ',' + p.z.toFixed(0) + (C.blocked(p.x, p.z) ? ' BLOQUEADO' : '') + ')'; }).join(' '); })()`));
const s = await cmd('Page.captureScreenshot', { format: 'png' });
if (s.result?.data) fs.writeFileSync(path.join(here, 'campaigncheck.png'), Buffer.from(s.result.data, 'base64'));
say('FIM');
quit(0);
