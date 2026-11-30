// Estado atual do screens10 (jogador/veículo/parceiro), sem esperar quadro.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(here, 'ping10.txt');
const expr = `JSON.stringify({ frame: window.game.renderer.info.render.frame, jogador: window.game.vehicles.state, fase: window.game.vehicles.seq && window.game.vehicles.seq.phase,
  t: window.game.vehicles.seq && +window.game.vehicles.seq.t.toFixed(2), rota: window.game.vehicles.seq && window.game.vehicles.seq.route && window.game.vehicles.seq.route.length,
  parceiro: window.game.companion.state, pos: [+window.game.player.group.position.x.toFixed(2), +window.game.player.group.position.z.toFixed(2)],
  comp: [+window.game.companion.group.position.x.toFixed(2), +window.game.companion.group.position.z.toFixed(2)] })`;
try {
  const list = await (await fetch('http://127.0.0.1:9441/json')).json();
  const pg = list.find((t) => t.type === 'page' && /127\.0\.0\.1/.test(t.url));
  const ws = new WebSocket(pg.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  const r = await new Promise((resolve) => { ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id === 1) resolve(m); }); ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true } })); });
  fs.writeFileSync(file, JSON.stringify(r.result && r.result.result ? r.result.result.value : r.result) + '\n');
  ws.close();
} catch (e) { fs.writeFileSync(file, 'ERRO ' + e.message + '\n'); }
process.exit(0);
