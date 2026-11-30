// Sonda da Rodada 9: os lotes dos restaurantes (LAYOUT.food) — o que existe neles, praça?, faixa perto da frente.
// grava tests/probe_r9.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as CANNON from 'cannon-es';
import * as THREE from 'three';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = [];
const log = (...a) => { out.push(a.join(' ')); fs.writeFileSync(path.join(here, 'probe_r9.txt'), out.join('\n')); };
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
try {
  const { CityGenerator } = await import('../src/world/CityGenerator.js');
  const { RoadSystem } = await import('../src/world/RoadSystem.js');
  const { VehicleSystem } = await import('../src/world/vehicles/VehicleSystem.js');
  const { LAYOUT } = await import('../src/world/CityLayout.js');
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
  const vs = new VehicleSystem({ scene: new THREE.Scene(), physics: { world: physicsWorld }, city, player });
  vs.setDensity(0, 0);
  log('reservado food?', String(city._isReservedLot({ x0: 46, x1: 80, z0: 96, z1: 131 })));
  log('plazaSpots', city._plazaSpots.length, 'mapRects', city._mapRects.length);
  for (const f of LAYOUT.food) {
    const fx = Math.sin(f.ry), fz = Math.cos(f.ry);
    const inLot = city._mapRects.filter((r) => Math.abs(r.x - f.x) < 17 && Math.abs(r.z - f.z) < 17);
    const plaza = city._plazaSpots.some((p) => Math.abs(p.x - f.x) < 2 && Math.abs(p.z - f.z) < 2);
    const cx = f.x + fx * 19.5, cz = f.z + fz * 19.5;
    const near = vs.graph.nearestLane(cx, cz, null, 14);
    const p = near ? vs.graph.pointAt(near.lane, near.s, {}) : null;
    log(`${f.id} (${f.x},${f.z}) frente(${fx.toFixed(0)},${fz.toFixed(0)}) h=${city.getSurfaceHeight(f.x, f.z).toFixed(2)} praça=${plaza} rects=${inLot.map((r) => r.kind).join(',')}`
      + ` faixa=${near ? `d=${near.d.toFixed(1)} p=(${p.x.toFixed(1)},${p.z.toFixed(1)}) dir=(${p.dx.toFixed(2)},${p.dz.toFixed(2)})` : 'NENHUMA'}`
      + ` hCurb=${city.getSurfaceHeight(cx, cz).toFixed(2)} hFrente=${city.getSurfaceHeight(f.x + fx * 15, f.z + fz * 15).toFixed(2)}`);
  }
  log('FIM');
} catch (e) { log('ERRO', e.stack); }
process.exit(0);
