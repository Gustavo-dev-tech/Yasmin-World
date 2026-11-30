// Sonda da Rodada 9: pedido de delivery de cada restaurante até o jogador (posições variadas).
// grava tests/probe_r9b.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as CANNON from 'cannon-es';
import * as THREE from 'three';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = [];
const log = (...a) => { out.push(a.join(' ')); fs.writeFileSync(path.join(here, 'probe_r9b.txt'), out.join('\n')); };
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
try {
  const { CityGenerator } = await import('../src/world/CityGenerator.js');
  const { RoadSystem } = await import('../src/world/RoadSystem.js');
  const { VehicleSystem } = await import('../src/world/vehicles/VehicleSystem.js');
  const { FoodDelivery } = await import('../src/world/FoodDelivery.js');
  const { Storage } = await import('../src/utils/Storage.js');
  const scene = new THREE.Scene();
  const physicsWorld = new CANNON.World();
  const city = new CityGenerator({ scene, physicsWorld, worldSize: 900, baseHeight: 0, debugGUI: false });
  const roads = new RoadSystem({ city, scene, roadOffset: 0.05, debugGUI: false, getTerrainHeight: (x, z) => city.getRoadHeight(x, z) });
  roads.addRoundabout(0, 0, 40, 16);
  roads.addRoute([[48, 0], [230, 0], [352, 0]], 'via-dupla', 14);
  roads.addRoute([[-48, 0], [-170, 0], [-352, 0]], 'via-dupla', 14);
  roads.addRoute([[0, -48], [0, -130], [0, -176]], 'via-dupla', 14);
  roads.addRoute([[0, 48], [0, 200], [0, 352]], 'via-dupla', 14);
  city.populate(roads);
  const player = { group: new THREE.Group(), body: null, ready: true, height: 1.75, model: null, animator: null, setInput() {}, placeAt(x, y, z) { this.group.position.set(x, y, z); }, triggerFall() {} };
  const P = player.group.position;
  const vs = new VehicleSystem({ scene: new THREE.Scene(), physics: { world: physicsWorld }, city, player });
  vs.setDensity(0, 0);
  const fd = new FoodDelivery({ scene: new THREE.Scene(), city, vehicles: vs, player });
  let healed = 0;
  fd.heal = (n) => { healed += n; };
  fd.toast = (t) => log('   toast:', t);
  Storage.addMoney(5000);
  const cases = [['pizza', 3.5, 190], ['burger', 140, 30], ['sushi', -40, 60], ['acai', -150, 100], ['pastel', 30, -60], ['churrasco', 200, -120]];
  for (const [id, px, pz] of cases) {
    P.set(px, 0, pz);
    healed = 0;
    const r = fd.placeOrder(id);
    log(`== ${id} -> (${px},${pz}) ok=${r.ok}`);
    let last = '', t = 0, minD = 1e9;
    for (let i = 0; i < 30 * 240 && fd.order; i++) {
      t += 1 / 30;
      vs.update(1 / 30, {});
      fd.update(1 / 30, { playerPos: P });
      const o = fd.order;
      if (!o) break;
      if (o.state !== last) { last = o.state; log(`  t=${t.toFixed(1)} ${o.state} v=${o.v ? `${o.v.type} (${o.v.x.toFixed(0)},${o.v.z.toFixed(0)}) ai=${!!o.v.ai} sc=${!!o.v.script}` : '-'}`); }
      if (o.dist != null) minD = Math.min(minD, o.dist);
      if (o.state === 'esperando') {
        const it = fd.interactions(P);
        const near = hyp(o.v.x, o.v.z, P.x, P.z);
        log(`  chegou em ${t.toFixed(1)} s · dist=${near.toFixed(2)} · interações=${it.map((q) => q.label).join(' | ')}`);
        // anda até a moto e pega
        P.set(o.v.x + 1, 0, o.v.z);
        const it2 = fd.interactions(P).find((q) => q.priority === 2);
        if (it2) it2.action();
        log(`  entregue=${!fd.order} cura=${healed} reposições=${fd.stats.repositions}`);
        break;
      }
      if (i % 300 === 299) log(`   ... t=${t.toFixed(0)} ${o.state} d=${(o.dist ?? -1).toFixed(0)} v=(${o.v ? `${o.v.x.toFixed(0)},${o.v.z.toFixed(0)} sp=${o.v.speed.toFixed(1)}` : ''})`);
    }
    if (fd.order) { log(`  NÃO CHEGOU: ${fd.order.state} minD=${minD.toFixed(1)}`); fd.order = null; }
    // deixa a moto ir embora
    for (let i = 0; i < 30 * 3; i++) { vs.update(1 / 30, {}); fd.update(1 / 30, { playerPos: P }); }
  }
  log('stats', JSON.stringify(fd.stats), 'dinheiro', Storage.getMoney());
  log('FIM');
} catch (e) { log('ERRO', e.stack); }
function hyp(a, b, c, d) { return Math.hypot(a - c, b - d); }
process.exit(0);
