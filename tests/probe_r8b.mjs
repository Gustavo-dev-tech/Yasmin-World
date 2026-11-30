// Sonda da Rodada 8 (perseguição da polícia): grava tests/probe_r8b.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as CANNON from 'cannon-es';
import * as THREE from 'three';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = [];
const log = (...a) => { out.push(a.join(' ')); fs.writeFileSync(path.join(here, 'probe_r8b.txt'), out.join('\n')); };
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
try {
  const { CityGenerator } = await import('../src/world/CityGenerator.js');
  const { RoadSystem } = await import('../src/world/RoadSystem.js');
  const { VehicleSystem } = await import('../src/world/vehicles/VehicleSystem.js');
  const { Enemies } = await import('../src/world/Enemies.js');
  const { DamageSystem } = await import('../src/core/Combat.js');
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
  const body = new CANNON.Body({ mass: 70 }); body.addShape(new CANNON.Sphere(0.45)); body.position.set(3.5, 0.9, 190); physicsWorld.addBody(body);
  const player = { group: new THREE.Group(), body, ready: true, height: 1.75, model: null, animator: null, setInput() {}, placeAt(x, y, z) { this.group.position.set(x, y, z); body.position.set(x, y + 0.9, z); }, triggerFall() {} };
  player.group.position.set(3.5, 0, 190);
  const vs = new VehicleSystem({ scene: new THREE.Scene(), physics: { world: physicsWorld }, city, player });
  vs.setDensity(0, 0);
  const damage = new DamageSystem();
  const en = new Enemies({ scene: new THREE.Scene(), physics: { world: physicsWorld }, player, damage, vehicles: vs });
  let r = 11; const rand = () => (r = (r * 9301 + 49297) % 233280) / 233280;
  const police = new Police({ scene: new THREE.Scene(), city, vehicles: vs, enemies: en, npcs: { npcs: [], playerKills: 0 }, weapons: { stats: { shots: 0 }, scaleAmmo() {} }, player, rand });
  police.parkCars();
  const P = player.group.position;
  const ctx = () => ({ playerPos: P, inVehicle: false, vehicle: null, mounted: false, vehSpeed: 0, armed: false, aiming: false, dead: false, realDt: 1 / 30 });
  police.report(1, 'sonda', P);
  for (let i = 0; i < 30 * 70 && !police.busted; i++) {
    vs.update(1 / 30, {});
    en.update(1 / 30, { playerPos: P });
    police.update(1 / 30, ctx());
    if (i % 30 === 0) {
      const s = police.units.map((u) => {
        const v = u.v;
        return `[${u.state} pos ${v.x.toFixed(0)},${v.z.toFixed(0)} d ${Math.hypot(v.x - P.x, v.z - P.z).toFixed(0)} sp ${v.speed.toFixed(1)} thr ${v.ctrl.throttle.toFixed(2)} brk ${v.ctrl.brake.toFixed(2)} ai ${!!v.ai}${v.ai ? ` lane ${v.ai.lane.id} s ${v.ai.s.toFixed(0)} lost ${!!v.ai.lost} crash ${v.ai.crashT.toFixed(1)} blk ${v.ai.blockedT.toFixed(1)} tgt ${v.ai.target ? v.ai.target.x.toFixed(0) + ',' + v.ai.target.z.toFixed(0) : '-'}` : ''} script ${v.script ? (v.script.done ? 'done' : 'on') : '-'} drv ${!!v.driver} active ${v.active} stuck ${u.stuckT.toFixed(1)}]`;
      }).join(' ');
      log(`t ${(i / 30).toFixed(0)} lvl ${police.level} seen ${police.seen} officers ${police.officers.length} arrestT ${police.arrestT.toFixed(2)} ${s}`);
    }
  }
  log('busted', !!police.busted, 'stats', JSON.stringify(police.stats));
} catch (e) { log('ERRO', e.stack); }
log('FIM');
