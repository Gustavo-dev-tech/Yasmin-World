// Espia a página do screens13 (porta 9481): grava tests/peek13.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const out = [];
const save = (s) => { out.push(s); fs.writeFileSync(path.join(here, 'peek13.txt'), out.join('\n')); };
try {
  const list = await (await fetch('http://127.0.0.1:9481/json')).json();
  save('alvos: ' + list.map((t) => `${t.type} ${t.url}`).join(' | '));
  const pg = list.find((t) => t.type === 'page' && /127\.0\.0\.1/.test(t.url));
  const ws = new WebSocket(pg.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  const r = await Promise.race([new Promise((res) => {
    ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id === 1) res(m); });
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { returnByValue: true, expression: `JSON.stringify({ t: performance.now() | 0, pos: window.game.player.group.position.toArray().map((v) => +v.toFixed(1)), app: window.game.phone.cur.app, open: window.game.phone.isOpen, ordem: window.game.delivery.order && window.game.delivery.order.state, started: window.game.ui.isGameStarted, paused: window.game.ui.isPaused, vis: document.visibilityState })` } }));
  }), new Promise((res) => setTimeout(() => res('TIMEOUT'), 25000))]);
  save(JSON.stringify(r === 'TIMEOUT' ? r : r.result));
  ws.close();
} catch (e) { save('ERRO ' + e.message); }
setTimeout(() => process.exit(0), 300);
