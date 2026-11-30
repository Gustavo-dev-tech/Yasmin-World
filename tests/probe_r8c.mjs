// Sonda da Rodada 8: viaturas partindo de vários pontos chegam até o jogador? grava tests/probe_r8c.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as CANNON from 'cannon-es';
import * as THREE from 'three';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = [];
const log = (...a) => { out.push(a.join(' ')); fs.writeFileSync(path.join(here, 'probe_r8c.txt'), out.join('\n')); };
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
try {
  const { CityGenerator } = await import('../src/world/CityGenerator.js');
  const { RoadSystem } = await import('../src/world/RoadSystem.js');
  const { VehicleSystem } = await import('../src/world/vehicles/VehicleSystem.js');
  const { Police } = await import('../src/world/Police.js');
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
  P.set(3.5, 0, 190);
  const vs = new VehicleSystem({ scene: new THREE.Scene(), physics: { world: physicsWorld }, city, player });
  vs.setDensity(0, 0);
  const police = new Police({ scene: new THREE.Scene(), city, vehicles: vs, enemies: null, npcs: null, weapons: null, player });
  const starts = [[67, 263], [-73, 176], [120, 120], [-120, 250], [90, 190], [-88, 100], [176, 200], [10, 300]];
  let arrived = 0;
  for (const [sx, sz] of starts) {
    police.clear(true, true);
    const near = vs.graph.nearestLane(sx, sz, null, 12);
    if (!near) { log(`sem faixa perto de ${sx},${sz}`); continue; }
    const p = vs.graph.pointAt(near.lane, near.s, {});
    const v = vs.spawn('policia', p.x, p.z, Math.atan2(p.dx, p.dz), { role: 'police', keep: true, driver: { shirt: 0x1e3a6e }, siren: true });
    vs.ai.place(v, near.lane, near.s, 10);
    v.ai.target = { x: P.x, z: P.z }; v.ai.emergency = true;
    police.level = 2; police.knownT = 99;
    const u = { v, gid: 1, app: {}, state: 'chase', t: 0, stuckT: 0, stopT: 0, crew: 0, tick: 0 };
    police.units.push(u);
    let best = Infinity, t = 0, reached = -1;
    for (let i = 0; i < 30 * 60; i++) {
      vs.update(1 / 30, {});
      police.update(1 / 30, { playerPos: P, inVehicle: false, vehicle: null, mounted: false, vehSpeed: 0, armed: false, aiming: false, dead: false, realDt: 1 / 30 });
      const d = Math.hypot(v.x - P.x, v.z - P.z);
      best = Math.min(best, d);
      t = i / 30;
      if (d < 12 && reached < 0) { reached = t; break; }
      if (!v.active) break;
    }
    if (reached >= 0) arrived++;
    log(`de ${sx},${sz} (${Math.hypot(sx - P.x, sz - P.z).toFixed(0)} m): ${reached >= 0 ? `chegou em ${reached.toFixed(1)} s` : `NÃO chegou (mais perto ${best.toFixed(0)} m, estado ${u.state}, ativo ${v.active})`}`);
    if (v.active) vs.despawn(v);
  }
  log(`chegaram ${arrived}/${starts.length}`);
} catch (e) { log('ERRO', e.stack); }
log('FIM');
