// Perfil rápido no navegador do screens9: tempo de render e quanto cada grupo novo da Fase 4 custa.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(here, 'prof9.txt');
fs.writeFileSync(file, '');
const out = (s) => fs.appendFileSync(file, s + '\n');
const DBG = Number(process.argv[2] || 9431);
const expr = `(() => {
  const g = window.game, r = g.renderer;
  const time = (label) => { const t0 = performance.now(); r.render(g.scene, g.camera); const t1 = performance.now(); return { label, ms: +(t1 - t0).toFixed(0), calls: r.info.render.calls, tri: r.info.render.triangles }; };
  const res = [time('tudo')];
  const groups = { praia: g.beach.group, casa: g.house.group, interiores: g.interiors.group, parceiro: g.companion.group };
  for (const [k, o] of Object.entries(groups)) { const v = o.visible; o.visible = false; res.push(time('sem ' + k)); o.visible = v; }
  const sm = r.shadowMap.enabled; r.shadowMap.enabled = false; res.push(time('sem sombras')); r.shadowMap.enabled = sm;
  let lights = 0; g.scene.traverse((o) => { if (o.isLight && o.visible) lights++; });
  let meshes = 0, cast = 0; g.scene.traverse((o) => { if (o.isMesh && o.visible) { meshes++; if (o.castShadow) cast++; } });
  return JSON.stringify({ res, lights, meshes, cast, pos: [g.camera.position.x.toFixed(0), g.camera.position.z.toFixed(0)], size: [r.domElement.width, r.domElement.height], pr: r.getPixelRatio() });
})()`;
try {
  const list = await (await fetch(`http://127.0.0.1:${DBG}/json`)).json();
  const pg = list.find((t) => t.type === 'page' && /127\.0\.0\.1/.test(t.url));
  const ws = new WebSocket(pg.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  const r = await new Promise((resolve) => { ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id === 1) resolve(m); }); ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true } })); });
  out(JSON.stringify(r.result && r.result.result ? r.result.result.value : r.result));
  ws.close();
} catch (e) { out('ERRO ' + e.message); }
process.exit(0);
