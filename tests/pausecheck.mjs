// Pausa a página (porta CDP dada) e grava a pilha de chamadas: descobre onde ela travou. -> tests/pausecheck.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const out = [];
const save = (s) => { out.push(s); fs.writeFileSync(path.join(here, 'pausecheck.txt'), out.join('\n')); };
const port = Number(process.argv[2] || 9471);
try {
  const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const pg = list.find((t) => t.type === 'page');
  save('alvo: ' + pg.url);
  const ws = new WebSocket(pg.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Debugger.paused') {
      save('PAUSADO: ' + m.params.reason);
      for (const f of m.params.callFrames.slice(0, 14)) save(`  ${f.functionName || '(anon)'} ${f.url.split('/').slice(-2).join('/')}:${f.location.lineNumber + 1}:${f.location.columnNumber}`);
      ws.send(JSON.stringify({ id: 999, method: 'Debugger.resume' }));
      setTimeout(() => process.exit(0), 500);
    }
  });
  const cmd = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  cmd('Debugger.enable');
  await new Promise((r) => setTimeout(r, 1500));
  cmd('Debugger.pause');
  setTimeout(() => { save('sem pausa em 20 s'); process.exit(0); }, 20000);
} catch (e) { save('ERRO ' + e.message); process.exit(0); }
