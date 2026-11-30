// Diagnóstico: a página do screens9 está viva? (avalia uma expressão curta com tempo limite)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const out = (s) => fs.appendFileSync(path.join(here, 'ping9.txt'), s + '\n');
fs.writeFileSync(path.join(here, 'ping9.txt'), '');
const DBG = Number(process.argv[2] || 9431);
try {
  const list = await (await fetch(`http://127.0.0.1:${DBG}/json`)).json();
  out('alvos: ' + list.map((t) => `${t.type}:${t.url}`).join(' | '));
  const pg = list.find((t) => t.type === 'page' && /127\.0\.0\.1/.test(t.url)) || list.find((t) => t.type === 'page');
  const ws = new WebSocket(pg.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const cmd = (method, params = {}) => new Promise((r) => { const i = ++id; const h = (ev) => { const m = JSON.parse(ev.data); if (m.id === i) { ws.removeEventListener('message', h); r(m); } }; ws.addEventListener('message', h); ws.send(JSON.stringify({ id: i, method, params })); });
  const t0 = Date.now();
  const r = await Promise.race([
    cmd('Runtime.evaluate', { expression: process.argv[3] || `JSON.stringify({ t: performance.now(), started: window.game.ui.isGameStarted, calls: window.game.renderer.info.render.calls, frame: window.game.renderer.info.render.frame })`, returnByValue: true }),
    new Promise((r) => setTimeout(() => r({ timeout: true }), 15000)),
  ]);
  out(`resposta em ${Date.now() - t0} ms: ` + JSON.stringify(r.timeout ? 'TEMPO ESGOTADO (página travada?)' : r.result).slice(0, 1500));
  ws.close();
} catch (e) { out('ERRO ' + e.message); }
process.exit(0);
