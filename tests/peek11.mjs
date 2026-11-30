// Espia a página do screens11 (porta 9451) sem atrapalhar: grava tests/peek11.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const out = [];
const save = (s) => { out.push(s); fs.writeFileSync(path.join(here, 'peek11.txt'), out.join('\n')); };
const port = Number(process.argv[2] || 9451);
try {
  const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  save('alvos: ' + list.map((t) => `${t.type} ${t.url}`).join(' | '));
  const pg = list.find((t) => t.type === 'page' && /127\.0\.0\.1/.test(t.url));
  if (!pg) { save('sem página do jogo'); process.exit(0); }
  const ws = new WebSocket(pg.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  const js = (expr) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true, timeout: 20000 } })); });
  const t0 = Date.now();
  const r = await Promise.race([js(`JSON.stringify({ t: performance.now() | 0, nivel: window.game.police.level, visto: window.game.police.seen, unidades: window.game.police.units.map((u) => ({ e: u.state, x: +u.v.x.toFixed(0), z: +u.v.z.toFixed(0), sp: +u.v.speed.toFixed(1), ai: !!u.v.ai, sc: !!u.v.script })),
    policiais: window.game.police.officers.length, preso: !!window.game.police.busted, jogador: [+window.game.player.group.position.x.toFixed(1), +window.game.player.group.position.z.toFixed(1)], fps: document.querySelector('#fps-counter, .fps') ? document.querySelector('#fps-counter, .fps').textContent : '' })`), new Promise((r) => setTimeout(() => r('TIMEOUT'), 25000))]);
  save(`resposta em ${Date.now() - t0} ms: ` + (r === 'TIMEOUT' ? r : JSON.stringify(r.result && r.result.result && r.result.result.value)));
  ws.close();
} catch (e) { save('ERRO ' + e.message); }
setTimeout(() => process.exit(0), 300);
