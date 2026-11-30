// Rodada 14.2 — mede o tempo de CPU por sistema no jogo de verdade (Edge headless).
// O "render" aqui é por software (SwiftShader) e NÃO representa a GPU; os outros sistemas
// (JavaScript) sim: são o custo real de CPU por quadro.
// Uso (dentro de tests/): .\n.cmd perfcheck.mjs [gpu] -> tests/perfcheck.txt
//   gpu: tenta usar a placa de vídeo (sem SwiftShader; útil num PC com GPU).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = 5763, DBG = 9493;
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const useGPU = process.argv[2] === 'gpu';
const log = [];
const say = (s) => { log.push(`[${new Date().toISOString().slice(11, 19)}] ${s}`); fs.writeFileSync(path.join(here, 'perfcheck.txt'), log.join('\n') + '\n'); };
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary', '.png': 'image/png', '.json': 'application/json', '.mp3': 'audio/mpeg' };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\//, '') || 'index.html');
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const prof = path.join(process.env.TEMP || here, 'yasmin-edge-perf-' + Date.now());
const gpuArgs = useGPU ? ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--no-first-run', '--disable-sync', ...gpuArgs,
  '--window-size=1280,720', `--remote-debugging-port=${DBG}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const quit = (code) => { try { child.kill(); } catch { /* */ } setTimeout(() => process.exit(code), 500); };
setTimeout(() => { say('TEMPO ESGOTADO'); quit(2); }, 12 * 60 * 1000);
let wsUrl = null;
for (let i = 0; i < 80 && !wsUrl; i++) {
  await sleep(500);
  try { const list = await (await fetch(`http://127.0.0.1:${DBG}/json`)).json(); const pg = list.find((t) => t.type === 'page'); if (pg) wsUrl = pg.webSocketDebuggerUrl; } catch { /* */ }
}
if (!wsUrl) { say('ERRO: Edge não abriu'); quit(1); }
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') say('EXCEÇÃO: ' + JSON.stringify(m.params.exceptionDetails).slice(0, 1200));
});
const cmd = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expr) => { const r = await cmd('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, timeout: 60000 }); return r.result?.result?.value; };
await cmd('Runtime.enable'); await cmd('Page.enable');
await cmd('Page.navigate', { url: `http://127.0.0.1:${PORT}/index.html` });
let done = false;
for (let i = 0; i < 300 && !done; i++) { await sleep(1000); done = await js('!!(window.game && window.game.loading && window.game.loading.done)'); }
say('carregou: ' + done);
if (!done) quit(1);
say('GPU: ' + await js('window.game.graphics.gpuName'));
await js(`window.selectCharacter('gustavo')`);
for (let i = 0; i < 160; i++) { await sleep(500); if (await js('window.game.ui.isGameStarted && window.game.player.ready')) break; }
say('jogo começou');
for (const mode of ['ultra', 'leve']) {
  await js(`window.game.graphics.setMode('${mode}'), true`);
  await sleep(15000);
  for (let k = 0; k < 3; k++) {
    await sleep(4000);
    say(`[${mode}] ` + await js(`(() => { const g = window.game, P = g.prof, i = g.renderer.info;
      return 'quadro CPU ' + P.frameMs.toFixed(1) + ' ms · ' + i.render.calls + ' draw calls · ' + (i.render.triangles / 1e6).toFixed(2) + ' M tri · ' + i.programs.length + ' shaders | '
        + P.top(14).map((r) => r.label + ' ' + r.ms.toFixed(1)).join(' · '); })()`));
  }
}
say('FIM');
quit(0);
