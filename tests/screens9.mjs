// Fase 4 no navegador: praia, roda-gigante, casa (fachada, sala com TV, quarto, cozinha, garagem,
// piscina), interior de morador, garagem de vizinho, parceiro(a) seguindo e de carona, celular e helicóptero.
// Uso (dentro de tests/): .\n.cmd screens9.mjs -> tests/shots9/*.png + log.txt
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = 5701, DBG = 9431;
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const shots = path.join(here, 'shots9');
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
  '--window-size=1280,720', `--remote-debugging-port=${DBG}`, `--user-data-dir=${path.join(process.env.TEMP || here, 'yasmin-edge-shots9')}`, 'about:blank'], { stdio: 'ignore' });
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
  if (msg.method === 'Runtime.consoleAPICalled' && (msg.params.type === 'error' || msg.params.type === 'warning')) say(`console.${msg.params.type}: ` + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 400));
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
// câmera posicionada à mão (render na hora; a luz interna é pedida antes)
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
await js(`window.selectCharacter('yasmin')`);
for (let i = 0; i < 120; i++) { await sleep(500); if (await js('window.game.ui.isGameStarted && window.game.player.ready')) break; }
await js(`(() => { const g = window.game; g.dayNight.time = 11; document.querySelectorAll('.lil-gui').forEach((e) => { e.style.display = 'none'; }); return true; })()`);
say('estado: ' + await js(`JSON.stringify({ praia: window.game.beach.stats, coqueiros: window.game.beach.palmCount, casa: window.game.house.stats, interiores: window.game.interiors.stats,
  garagens: window.game.garages.list.length, heli: !!window.game.heli, meuCarro: window.game.ownCar.v && window.game.ownCar.v.label, parceiro: window.game.companion.state })`));

// ---------------------------------------------------------------- praia
await camShot('01-praia-dia', `g.camera.position.set(-170, 9, 344); g.camera.lookAt(-205, 1, 376)`);
await camShot('02-calcadao-quiosque', `g.camera.position.set(-196, 3.2, 360); g.camera.lookAt(-206, 2, 370)`);
await js(`(() => { window.game.dayNight.time = 20.8; return true; })()`);
await frames(4);
await camShot('03-pier-roda-noite', `g.camera.position.set(-118, 8, 412); g.camera.lookAt(-150, 15, 452)`);
await js(`(() => { window.game.dayNight.time = 11; return true; })()`);
// roda-gigante: embarca e sobe
await js(`(() => { const g = window.game, W = g.beach.constructor && 0; const B = { x: -150, z: 452 - 2.2, y: 2.2 }; g.player.placeAt(B.x, B.y, B.z); return true; })()`);
await frames(3);
say('roda: ' + await js(`(() => { const g = window.game; const c = g.beach.interactions(g.player.group.position); return c ? c[0].label : 'sem ação'; })()`));
await js(`(() => { const g = window.game; g.beach.wheelAngle += 0; return g.beach.startRide(); })()`);
// avança a roda um quarto de volta (sem esperar 20 s de jogo a 1 FPS)
await js(`(() => { const b = window.game.beach; b.wheelAngle += Math.PI * 0.55; return true; })()`);
await frames(6);
say('na roda: ' + await js(`JSON.stringify({ controla: window.game.beach.controlsPlayer, y: +window.game.player.group.position.y.toFixed(1) })`));
await shot('04-na-roda-gigante');
await js(`(() => { const b = window.game.beach; if (b.ride) b._endRide(); return true; })()`);

// ---------------------------------------------------------------- casa do jogador
const H = 'g.house';
await camShot('05-casa-fachada', `const a = ${H}.toWorld(4, 21), t = ${H}.toWorld(0, 2); g.camera.position.set(a.x, 3.6, a.z); g.camera.lookAt(t.x, 1.6, t.z)`);
// jogador na sala, TV ligada
await js(`(() => { const g = window.game, h = g.house; const p = h.toWorld(3.3, 1.6); g.player.placeAt(p.x, h.FY, p.z); g.player.group.rotation.y = h.yawToWorld(Math.PI / 2); h.toggleTV(true); return true; })()`);
await frames(8);
say('dentro: ' + await js(`JSON.stringify({ comodo: window.game.house.roomAt(window.game.player.group.position.x, window.game.player.group.position.z), tv: window.game.house.tv.on, luzes: window.game.lightRig.lights.map((l) => +l.intensity.toFixed(1)) })`));
await camShot('06-sala-tv-sofa', `const h = ${H}; h._requestLights(h.toLocal(g.player.group.position.x, g.player.group.position.z), 0); g.lightRig.apply(); const a = h.toWorld(0.2, 1.0), t = h.toWorld(5.5, 3.6); g.camera.position.set(a.x, h.FY + 1.75, a.z); g.camera.lookAt(t.x, h.FY + 1.0, t.z)`);
await camShot('07-sala-quadros-estante', `const h = ${H}; const a = h.toWorld(5.8, 4.8), t = h.toWorld(-0.9, 1.6); g.camera.position.set(a.x, h.FY + 1.7, a.z); g.camera.lookAt(t.x, h.FY + 1.2, t.z)`);
await camShot('08-cozinha-jantar', `const h = ${H}; const p = h.toWorld(2.6, -1.0); g.player.placeAt(p.x, h.FY, p.z); h._requestLights(h.toLocal(p.x, p.z), 0); g.lightRig.apply(); const a = h.toWorld(5.6, -0.6), t = h.toWorld(1.5, -5.2); g.camera.position.set(a.x, h.FY + 1.8, a.z); g.camera.lookAt(t.x, h.FY + 0.9, t.z)`);
await camShot('09-quarto-cama', `const h = ${H}; const p = h.toWorld(-6.0, 3.4); g.player.placeAt(p.x, h.FY, p.z); h._requestLights(h.toLocal(p.x, p.z), 0); g.lightRig.apply(); const a = h.toWorld(-4.6, 5.3), t = h.toWorld(-10.3, 2.8); g.camera.position.set(a.x, h.FY + 1.85, a.z); g.camera.lookAt(t.x, h.FY + 0.9, t.z)`);
await camShot('10-banheiro', `const h = ${H}; const p = h.toWorld(-8.8, -2.2); g.player.placeAt(p.x, h.FY, p.z); h._requestLights(h.toLocal(p.x, p.z), 0); g.lightRig.apply(); const a = h.toWorld(-7.6, -0.8), t = h.toWorld(-10.0, -5.2); g.camera.position.set(a.x, h.FY + 1.8, a.z); g.camera.lookAt(t.x, h.FY + 0.9, t.z)`);
// sentar no sofá (pose por IK) — foto pela orbital
await js(`(() => { const g = window.game, h = g.house; const p = h.toWorld(3.3, 3.4); g.player.placeAt(p.x, h.FY, p.z); return h.sitSofa(); })()`);
await frames(6);
await camShot('11-sentada-no-sofa', `const h = ${H}; h._requestLights(h.toLocal(g.player.group.position.x, g.player.group.position.z), 0); g.lightRig.apply(); const a = h.toWorld(4.9, 1.2), t = h.toWorld(2.4, 3.5); g.camera.position.set(a.x, h.FY + 1.5, a.z); g.camera.lookAt(t.x, h.FY + 0.7, t.z)`);
say('sofá: ' + await js(`JSON.stringify({ pose: window.game.house.pose && window.game.house.pose.kind, canal: window.game.house.tv.ch, dica: document.getElementById('act-hint').textContent })`));
await js(`window.game.house.standUp()`);
// garagem: abre o portão (o carro do jogador está lá dentro)
await js(`window.game.house.toggleGarage(true), true`);
await waitFor(`window.game.house.gdoor.t >= 1`, 60);
await camShot('12-garagem-aberta-carro', `const h = ${H}; const a = h.toWorld(9.8, 16.5), t = h.toWorld(9.8, 3.0); g.camera.position.set(a.x, 2.6, a.z); g.camera.lookAt(t.x, 1.0, t.z)`);
await camShot('13-quintal-piscina', `const h = ${H}; const a = h.toWorld(8.5, -18), t = h.toWorld(-3, -12); g.camera.position.set(a.x, 3.8, a.z); g.camera.lookAt(t.x, 0.4, t.z)`);
await js(`(() => { window.game.dayNight.time = 21.5; return true; })()`);
await frames(4);
await camShot('14-casa-noite', `const h = ${H}; h._requestLights(h.toLocal(h.toWorld(0, 20).x, h.toWorld(0, 20).z), 1); g.lightRig.apply(); const a = h.toWorld(-6, 22), t = h.toWorld(0, 2); g.camera.position.set(a.x, 3.4, a.z); g.camera.lookAt(t.x, 1.6, t.z)`);
await js(`(() => { window.game.dayNight.time = 11; return true; })()`);

// ---------------------------------------------------------------- casas dos moradores
const door = await js(`(() => { const g = window.game, it = g.interiors; const Hh = it.houses.find((q) => Math.hypot(q.h.cx + 105, q.h.cz - 276.9) < 2) || it.houses[20]; const P = it._doorPose(Hh, {}); window.__H = Hh;
  g.player.placeAt(P.x + P.fx * 0.9, g.city.getSurfaceHeight(P.x, P.z), P.z + P.fz * 0.9); g.player.group.rotation.y = P.yaw + Math.PI; return JSON.stringify({ id: Hh.id, x: +P.x.toFixed(1), z: +P.z.toFixed(1) }); })()`);
say('porta de morador: ' + door);
await frames(4);
say('ação na porta: ' + await js(`(() => { const g = window.game; const c = g.interiors.interactions(g.player.group.position); return c ? c[0].label : 'nada'; })()`));
await js(`(() => { const g = window.game; return g.interiors.enter(window.__H); })()`);
await sleep(300);
await camShot('15-porta-abrindo', `const it = g.interiors, P = it._doorAnim ? it._doorAnim.pose : null; if (P) { g.camera.position.set(P.x + P.fx * 5 + P.fz * 2.5, P.y + 2.2, P.z + P.fz * 5 - P.fx * 2.5); g.camera.lookAt(P.x, P.y + 1.1, P.z); }`);
await sleep(1600);
await frames(6);
say('dentro do morador: ' + await js(`JSON.stringify({ dentro: !!window.game.interiors.inside, fala: window.game.interiors.lastLine, radar: window.game.minimap.getTarget() === window.game.interiors.anchor, foco: !!window.game.vehicles.focusOverride })`));
await shot('16-interior-morador');
await camShot('17-interior-sala', `const I = { x: 0, z: -2600 }; g.interiors.update(0); g.lightRig.apply(); g.camera.position.set(I.x + 3.6, 2.1, I.z + 2.8); g.camera.lookAt(I.x - 2.2, 0.9, I.z - 0.6)`);
await js(`window.game.interiors.exit()`);
await sleep(1500);
await frames(4);
say('saiu: ' + await js(`JSON.stringify({ dentro: !!window.game.interiors.inside, pos: [+window.game.player.group.position.x.toFixed(1), +window.game.player.group.position.z.toFixed(1)] })`));
// garagem de vizinho
const gar = await js(`(() => { const g = window.game, gs = g.garages; const pp = g.player.group.position;
  const list = gs.list.slice().sort((a, b) => Math.hypot(a.h.cx - pp.x, a.h.cz - pp.z) - Math.hypot(b.h.cx - pp.x, b.h.cz - pp.z));
  const G = list[0]; window.__G = G; gs.open(G, { by: 'player' }); return G.id; })()`);
say('garagem do vizinho: ' + gar);
await waitFor(`window.__G.t >= 1`, 60);
await camShot('18-garagem-vizinho-aberta', `const G = window.__G, P = G.pose; g.camera.position.set(P.x + P.fx * 9 + P.fz * 2, P.y + 2.4, P.z + P.fz * 9 - P.fx * 2); g.camera.lookAt(P.x, P.y + 1.2, P.z)`);

// ---------------------------------------------------------------- parceiro(a)
const ok = await waitFor(`window.game.companion.ready`, 200);
say('parceiro carregou: ' + ok + ' · ' + await js(`window.game.companion.name + ' / ' + window.game.companion.state`));
await js(`(() => { const g = window.game, c = g.companion; const p = g.house.toWorld(-1.95, 12); g.player.placeAt(p.x, g.city.getSurfaceHeight(p.x, p.z), p.z); g.player.group.rotation.y = 0; c.follow(); c._teleport(p.x - 2, p.z - 1.5, 0); return true; })()`);
await js(`window.game.input.keys.w = true, true`);
await frames(25);
await js(`window.game.input.keys.w = false, true`);
await frames(4);
say('seguindo: ' + await js(`JSON.stringify({ estado: window.game.companion.state, dist: +window.game.companion.group.position.distanceTo(window.game.player.group.position).toFixed(1) })`));
await shot('19-parceiro-seguindo');
// carona: entra num carro, o parceiro vai pela porta do carona
await js(`(() => { const g = window.game, vs = g.vehicles, pp = g.player.group.position;
  const v = vs.spawn('sedan', pp.x + 4, pp.z + 2, 0, { role: 'parked' }); window.__car = v; return v && vs.enter(v); })()`);
await waitFor(`window.game.vehicles.state === 'driving' && window.game.companion.state === 'car'`, 150);
say('carona: ' + await js(`JSON.stringify({ jogador: window.game.vehicles.state, parceiro: window.game.companion.state, corridas: window.game.companion.stats.carRides })`));
await camShot('20-carona', `const v = window.__car; const m = v.matrix.elements; const lx = -2.8, lz = 0.6; g.camera.position.set(m[0] * lx + m[8] * lz + m[12], v.y + 1.4, m[2] * lx + m[10] * lz + m[14]); g.camera.lookAt(v.x, v.y + 0.9, v.z)`);
await js(`window.game.vehicles.handleUse({})`);
await waitFor(`window.game.vehicles.state === 'foot' && window.game.companion.state === 'follow'`, 120);
say('desceram: ' + await js(`window.game.vehicles.state + ' / ' + window.game.companion.state`));

// ---------------------------------------------------------------- celular
await js(`window.game.phone.toggle(true), true`);
await frames(4);
await shot('21-celular-inicio');
await js(`(() => { const ph = window.game.phone; ph.cur.sel = 0; ph.select(); return ph.cur.app; })()`);
await frames(2);
await shot('22-celular-contatos');
await js(`(() => { const ph = window.game.phone; ph.back(); ph.cur.sel = 1; ph.select(); return ph.cur.app; })()`);
await frames(2);
await shot('23-celular-mensagens');
await js(`(() => { const ph = window.game.phone; ph.back(); ph.cur.sel = 5; ph.select(); return ph.cur.app; })()`);
await frames(2);
await shot('24-celular-agenda');
await js(`window.game.phone.toggle(false), true`);

// ---------------------------------------------------------------- helicóptero
await js(`(() => { const g = window.game, v = g.heli; g.player.placeAt(v.x + 2.2, g.city.getSurfaceHeight(v.x + 2.2, v.z + 1), v.z + 1); return true; })()`);
await camShot('25-heliponto', `const v = g.heli; g.camera.position.set(v.x + 9, v.y + 4, v.z - 9); g.camera.lookAt(v.x, v.y + 1.2, v.z)`);
say('entrar no heli: ' + await js(`window.game.vehicles.enter(window.game.heli)`));
await waitFor(`window.game.vehicles.state === 'driving'`, 150);
await js(`window.game.input.keys.w = true, true`);
await waitFor(`window.game.heli.y > 18`, 200);
await js(`(() => { const g = window.game; g.input.keys.w = false; g.input.keys.shift = true; return true; })()`);
await frames(15);
await js(`window.game.input.keys.shift = false, true`);
say('voando: ' + await js(`JSON.stringify({ y: +window.game.heli.y.toFixed(1), vel: +(Math.hypot(window.game.heli.vx, window.game.heli.vz) * 3.6).toFixed(0), rotor: +window.game.heli.rotorSpeed.toFixed(2), hud: document.querySelector('#veh-hud span').textContent, parceiro: window.game.companion.state })`));
await shot('26-helicoptero-voando');
say('final: ' + await js(`JSON.stringify({ fps: window.game.renderer.info.render.calls, tri: window.game.renderer.info.render.triangles })`));
ws.close();
try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']); } catch {}
server.closeAllConnections?.();
server.close();
say('fim');
setTimeout(() => process.exit(0), 500);
