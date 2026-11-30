// Rodada 8 no navegador: parceiro(a) ao lado, delegacias, viaturas (giroflex), estrelas, preso,
// saída da cadeia, celular na mão, queda livre do helicóptero, assalto e atendente morto, placa da casa.
// Uso (dentro de tests/): .\n.cmd screens11.mjs -> tests/shots11/*.png + log.txt
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = 5721, DBG = 9451;
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const shots = path.join(here, 'shots11');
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
  '--window-size=1280,720', `--remote-debugging-port=${DBG}`, `--user-data-dir=${path.join(process.env.TEMP || here, 'yasmin-edge-shots11')}`, 'about:blank'], { stdio: 'ignore' });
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
  if (msg.method === 'Runtime.consoleAPICalled' && (msg.params.type === 'error' || msg.params.type === 'warning')) say(`console.${msg.params.type}: ` + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 400));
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
// câmera posicionada à mão (render na hora)
const camShot = async (name, setup) => {
  const url = await js(`(() => { const g = window.game; ${setup}; g.renderer.render(g.scene, g.camera); return g.renderer.domElement.toDataURL('image/png'); })()`);
  if (url) { fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(url.split(',')[1], 'base64')); say(`ok ${name}`); } else say(`falhou ${name}`);
};
const waitFor = async (expr, maxFrames = 120) => { for (let i = 0; i < maxFrames; i++) { if (await js(expr)) return true; await frames(1); } return false; };

await cmd('Runtime.enable');
await cmd('Page.enable');
await js(`localStorage.clear(), true`);
await cmd('Page.navigate', { url: `http://127.0.0.1:${PORT}/index.html` });
say('navegando');
let done = false;
for (let i = 0; i < 400 && !done; i++) { await sleep(1000); done = await js('!!(window.game && window.game.loading && window.game.loading.done)'); }
say(`carregou: ${done}`);
await js(`window.selectCharacter('gustavo')`);
for (let i = 0; i < 160; i++) { await sleep(500); if (await js('window.game.ui.isGameStarted && window.game.player.ready')) break; }
await js(`(() => { const g = window.game; g.dayNight.time = 11; document.querySelectorAll('.lil-gui').forEach((e) => { e.style.display = 'none'; }); return true; })()`);
say('estado: ' + await js(`JSON.stringify({ estacoes: window.game.police.stations.map((s) => s.name), viaturas: window.game.vehicles.vehicles.filter((v) => v.active && v.type === 'policia').length,
  velocidade: [window.game.player.baseSpeed, window.game.player.runSpeed], parceiro: window.game.companion.state })`));

// ---------------------------------------------------------------- 1. parceiro(a) ao lado
const okC = await waitFor(`window.game.companion.ready && window.game.companion.state === 'follow'`, 200);
say('parceira: ' + okC + ' ' + await js(`JSON.stringify({ nome: window.game.companion.name, estado: window.game.companion.state, dist: +window.game.companion.group.position.distanceTo(window.game.player.group.position).toFixed(1) })`));
await frames(3);
await shot('01-parceira-ao-lado-no-inicio');

// ---------------------------------------------------------------- 2. delegacias e viaturas
await camShot('02-delegacia-central', `const st = g.police.stations[0]; const a = st.toWorld(-9, 30), t = st.toWorld(0, 0); g.camera.position.set(a.x, 6.5, a.z); g.camera.lookAt(t.x, 3.5, t.z)`);
await camShot('03-viaturas-estacionadas', `const st = g.police.stations[0]; const a = st.toWorld(12.5, 17.5), t = st.toWorld(8, 11.4); g.camera.position.set(a.x, 2.6, a.z); g.camera.lookAt(t.x, 0.8, t.z)`);
await js(`(() => { const g = window.game; for (const r of g.police._parked) r.v.siren = true; g.dayNight.time = 20.5; return true; })()`);
await frames(4);
await camShot('04-giroflex-noite', `const st = g.police.stations[0]; const a = st.toWorld(13, 16.5), t = st.toWorld(8, 11.4); g.camera.position.set(a.x, 2.2, a.z); g.camera.lookAt(t.x, 1.0, t.z)`);
await js(`(() => { const g = window.game; g.vehicles.renderer.time += 0.2; return true; })()`);
await camShot('05-giroflex-alterna', `const st = g.police.stations[0]; const a = st.toWorld(13, 16.5), t = st.toWorld(8, 11.4); g.vehicles.update(0.0001, {}); g.camera.position.set(a.x, 2.2, a.z); g.camera.lookAt(t.x, 1.0, t.z)`);
await camShot('06-delegacia-norte', `const st = g.police.stations[1]; const a = st.toWorld(10, 32), t = st.toWorld(0, 0); g.camera.position.set(a.x, 7, a.z); g.camera.lookAt(t.x, 3.5, t.z)`);
await js(`(() => { const g = window.game; for (const r of g.police._parked) r.v.siren = false; g.dayNight.time = 11; return true; })()`);

// ---------------------------------------------------------------- 3. estrelas, perseguição, preso
await js(`(() => { const g = window.game; g.player.placeAt(3.5, g.city.getSurfaceHeight(3.5, 190), 190); g.player.group.rotation.y = Math.PI; g.orbitCamera.yaw = 0; return true; })()`);
await frames(3);
await js(`window.game.police.report(2, 'testou a polícia', window.game.player.group.position), true`);
await frames(3);
say('procurado: ' + await js(`JSON.stringify({ nivel: window.game.police.level, hud: document.getElementById('wanted').className, estrelas: document.querySelectorAll('#wanted i.lit').length })`));
await shot('07-estrelas-procurado');
const okU = await waitFor(`window.game.police.units.length > 0 && window.game.police.units.some((u) => Math.hypot(u.v.x - 3.5, u.v.z - 190) < 70)`, 160);
say('viatura chegando: ' + okU + ' ' + await js(`JSON.stringify(window.game.police.units.map((u) => ({ estado: u.state, d: +Math.hypot(u.v.x - 3.5, u.v.z - 190).toFixed(0), sirene: u.v.siren })))`));
await camShot('08-viatura-perseguindo', `const u = g.police.units[0]; if (u) { const v = u.v; const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw); g.camera.position.set(v.x + fx * 9 + fz * 3, v.y + 2.4, v.z + fz * 9 - fx * 3); g.camera.lookAt(v.x, v.y + 0.9, v.z); }`);
await js(`window.game.police.bust(), true`);
await frames(3);
await shot('09-preso');
await waitFor(`!window.game.police.busted`, 300);
await frames(4);
say('saiu da cadeia: ' + await js(`JSON.stringify({ nivel: window.game.police.level, pos: [+window.game.player.group.position.x.toFixed(1), +window.game.player.group.position.z.toFixed(1)], dinheiro: window.game.SaveGame ? localStorage.getItem('game_money') : null, aviso: document.getElementById('game-toast') && document.getElementById('game-toast').textContent })`));
await shot('10-saiu-da-cadeia');

// ---------------------------------------------------------------- 4. celular na mão
await js(`(() => { const g = window.game; g.player.placeAt(20, g.city.getSurfaceHeight(20, 60), 60); g.player.group.rotation.y = 0; g.phone.toggle(true); return true; })()`);
await waitFor(`window.game.phoneProp.group.visible`, 60);
await frames(3);
say('celular na mão: ' + await js(`JSON.stringify({ visivel: window.game.phoneProp.group.visible, desenhos: window.game.phoneProp.stats.draws, w: +window.game.phoneProp.w.toFixed(2) })`));
await camShot('11-celular-na-mao', `const p = g.player.group.position; g.camera.position.set(p.x + 0.9, p.y + 1.55, p.z + 1.25); g.camera.lookAt(p.x - 0.08, p.y + 1.32, p.z + 0.25)`);
await shot('12-celular-tela-e-canto');
await js(`(() => { const ph = window.game.phone; ph.cur.sel = 5; ph.select(); return ph.cur.app; })()`);
await frames(3);
await camShot('13-celular-agenda-na-mao', `const p = g.player.group.position; g.camera.position.set(p.x + 0.55, p.y + 1.5, p.z + 0.75); g.camera.lookAt(p.x - 0.1, p.y + 1.3, p.z + 0.28)`);
await js(`window.game.phone.toggle(false), true`);

// ---------------------------------------------------------------- 5. queda livre (salto do helicóptero)
await js(`(() => { const g = window.game, b = g.player.body; g.player.placeAt(60, 60, 60); b.velocity.set(4, 0, 0); g.player.forceFreefall = true; return true; })()`);
await waitFor(`window.game.player.inFreefall && window.game.player.fall.sky > 0.9`, 80);
say('caindo: ' + await js(`JSON.stringify({ caindo: window.game.player.inFreefall, vy: +window.game.player.body.velocity.y.toFixed(1), y: +window.game.player.group.position.y.toFixed(1), pose: +window.game.player.fall.sky.toFixed(2) })`));
await camShot('14-queda-livre-paraquedista', `const p = g.player.group.position; g.camera.position.set(p.x + 3.2, p.y + 2.2, p.z + 2.6); g.camera.lookAt(p.x, p.y + 0.9, p.z)`);
await waitFor(`!window.game.player.inFreefall`, 200);
say('pousou: ' + await js(`JSON.stringify({ pouso: window.game.player.fall.lastLanding, vida: window.game.playerHealth.health.hp, morto: window.game.playerHealth.dead })`));
await frames(3);
await shot('15-pousou');
await waitFor(`!window.game.playerHealth.dead`, 200);

// ---------------------------------------------------------------- 6. lojas
await js(`(() => { const g = window.game, d = g.loja.def; g.player.placeAt(d.x + 5, g.loja.base, d.z + 1.2); g.player.group.rotation.y = 0; g.weapons.give('pistola', { silent: true }); g.weapons.equip('pistola'); return true; })()`);
await frames(3);
// mira na atendente (o mouse não existe no headless: aponta pela câmera)
const aimed = await js(`(() => { const g = window.game, sc = g.shopCrime, e = sc.list[0]; const c = sc.clerkWorld(e); const p = g.player.group.position;
  const from = new g.player.group.position.constructor(p.x, p.y + 1.6, p.z); const dir = new g.player.group.position.constructor(c.x, c.y + 1.2, c.z).sub(from).normalize();
  for (let i = 0; i < 160; i++) sc.update(1 / 30, { playerPos: p, armed: true, aiming: true, aimDir: dir, aimFrom: from });
  return JSON.stringify({ rendida: e.handsUp > 0.9, assaltada: e.robbed, fechada: g.loja.blocked, estrelas: g.police.level, dinheiro: localStorage.getItem('game_money') }); })()`);
say('assalto: ' + aimed);
await camShot('16-assalto-maos-ao-alto', `const sc = g.shopCrime, c = sc.clerkWorld(sc.list[0]); g.camera.position.set(c.x - 1.6, c.y + 2.1, c.z - 3.6); g.camera.lookAt(c.x, c.y + 1.3, c.z)`);
const kill = await js(`(() => { const g = window.game, sc = g.shopCrime, e = sc.list[1]; const c = sc.clerkWorld(e);
  const V = g.player.group.position.constructor; const hit = g.damage.raycast(new V(c.x, c.y + 1.25, c.z - 4), new V(0, 0, 1), 10);
  for (let k = 0; k < 6 && e.alive; k++) g.damage.apply(hit, 40, { weapon: 'pistola' });
  for (let i = 0; i < 40; i++) sc.update(1 / 30, { playerPos: c });
  return JSON.stringify({ acertou: hit && hit.what, morto: !e.alive, fechada: g.arsenal.blocked, sangue: e.pool.visible, estrelas: g.police.level }); })()`);
say('atendente: ' + kill);
await camShot('17-atendente-morto-sangue', `const sc = g.shopCrime, c = sc.clerkWorld(sc.list[1]); g.camera.position.set(c.x - 2.2, c.y + 2.6, c.z - 2.0); g.camera.lookAt(c.x + 0.7, c.y + 0.1, c.z)`);
await js(`(() => { const g = window.game; g.police.clear(true, true); g.weapons.drawn = false; return true; })()`);

// ---------------------------------------------------------------- 7. Casa de Gustavo e Yasmin
await camShot('18-placa-casa-gustavo-yasmin', `const h = g.house; const a = h.toWorld(-5.0, 19.5), t = h.toWorld(-5.6, 15.6); g.camera.position.set(a.x, 1.9, a.z); g.camera.lookAt(t.x, 1.35, t.z)`);
say('final: ' + await js(`JSON.stringify({ calls: window.game.renderer.info.render.calls, tri: window.game.renderer.info.render.triangles })`));
ws.close();
try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']); } catch {}
server.closeAllConnections?.();
server.close();
say('fim');
setTimeout(() => process.exit(0), 500);
