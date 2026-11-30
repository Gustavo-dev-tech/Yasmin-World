// Sonda (sem GPU): monta a cidade real, roda o trânsito ~60 s simulados e mede tudo.
// Uso (dentro de tests/): .\n.cmd probe_vehicles.mjs  -> tests/probe_vehicles.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import * as CANNON from 'cannon-es';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = [];
const log = (...a) => { out.push(a.join(' ')); fs.writeFileSync(path.join(here, 'probe_vehicles.txt'), out.join('\n') + '\n'); };
process.on('uncaughtException', (e) => { log('ERRO', e.stack || e); process.exit(1); });

try {
  const { CityGenerator } = await import('../src/world/CityGenerator.js');
  const { RoadSystem } = await import('../src/world/RoadSystem.js');
  const { VehicleSystem } = await import('../src/world/vehicles/VehicleSystem.js');
  const { isInStreet } = await import('../src/world/CityLayout.js');
  const scene = new THREE.Scene();
  const world = new CANNON.World();
  const city = new CityGenerator({ scene, physicsWorld: world, worldSize: 900, baseHeight: 0, debugGUI: false });
  const roads = new RoadSystem({ city, scene, roadOffset: 0.05, debugGUI: false, getTerrainHeight: (x, z) => city.getRoadHeight(x, z) });
  roads.addRoundabout(0, 0, 40, 16);
  roads.addRoute([[48, 0], [230, 0], [352, 0]], 'via-dupla', 14);
  roads.addRoute([[-48, 0], [-170, 0], [-352, 0]], 'via-dupla', 14);
  roads.addRoute([[0, -48], [0, -130], [0, -176]], 'via-dupla', 14);
  roads.addRoute([[0, 48], [0, 200], [0, 352]], 'via-dupla', 14);
  city.populate(roads);
  log('cidade ok; corpos na física:', world.bodies.length);

  const player = { group: new THREE.Group(), ready: true, setInput() {}, height: 1.75 };
  player.group.position.set(0, 0, 60);
  const t0 = Date.now();
  const vs = new VehicleSystem({ scene, physics: { world }, city, player });
  log('VehicleSystem em', Date.now() - t0, 'ms; veículos no pool:', vs.vehicles.length, '; malhas instanciadas:', vs.renderer.drawCalls);
  for (const [id, E] of Object.entries(vs.renderer.types)) {
    const tri = (m) => (m ? (m.geometry.attributes.position.count / 3) | 0 : 0);
    log(`  ${id}: pintura ${tri(E.paint)} tri · vidro ${tri(E.glass)} · acab. ${tri(E.trim)} · roda ${tri(E.wheel)} x${E.nWheels} · capacidade ${E.cap}`);
  }
  const G = vs.graph;
  const kinds = {};
  for (const l of G.lanes) kinds[l.kind] = (kinds[l.kind] || 0) + 1;
  log('faixas:', JSON.stringify(kinds), '; cruzamentos:', G.nodes.size, '; vagas:', G.parking.length, '; garagens:', vs._driveways().length);
  const dead = G.lanes.filter((l) => !l.next.length);
  log('faixas sem saída:', dead.length, dead.slice(0, 5).map((l) => `${l.kind}:${l.from}->${l.to}`).join(' '));
  const offStreet = G.roadLanes.filter((l) => !isInStreet(l.pts[0][0], l.pts[0][1]) || !isInStreet(l.pts[1][0], l.pts[1][1]));
  log('faixas com ponta fora da rua:', offStreet.length, offStreet.slice(0, 4).map((l) => JSON.stringify(l.pts.map((p) => p.map((v) => +v.toFixed(1))))).join(' '));
  log('obstáculos fixos:', vs.rebuildObstacles());

  // ---- simulação
  vs.setDensity(22, 12);
  const dt = 1 / 30;
  let maxMs = 0, sumMs = 0, frames = 0, offRoad = 0, samples = 0, inside = 0;
  const pass = new Set();
  for (let f = 0; f < 30 * 60; f++) {
    const a = performance.now();
    vs.update(dt, { hour: 12, playing: true });
    const ms = performance.now() - a;
    maxMs = Math.max(maxMs, ms); sumMs += ms; frames++;
    if (f % 30 === 0) {
      for (const v of vs.vehicles) {
        if (!v.active || v.role !== 'traffic') continue;
        samples++;
        if (!isInStreet(v.x, v.z, 1.5) && Math.hypot(v.x, v.z) > 50) offRoad++;
        if (v.ai && v.ai.lane.kind === 'conn' && v.ai.lane.node) pass.add(`${v.id}@${v.ai.lane.node}`);
        // dentro de prédio?
        vs.obstacles.query(v.x - 0.5, v.z - 0.5, v.x + 0.5, v.z + 0.5, (it) => {
          if (it.kind !== 'box') return;
          const dx = v.x - it.x, dz = v.z - it.z;
          const lx = dx * it.c - dz * it.s, lz = dx * it.s + dz * it.c;
          if (Math.abs(lx) < it.hx - 0.4 && Math.abs(lz) < it.hz - 0.4 && it.y1 > v.y + 0.5) inside++;
        });
      }
    }
    if (f === 30 * 20) log('t=20s ativos:', vs.active.length, JSON.stringify(vs.stats));
  }
  const tr = vs.vehicles.filter((v) => v.active && v.role === 'traffic');
  const avg = tr.reduce((s, v) => s + Math.abs(v.speed), 0) / Math.max(1, tr.length);
  log('t=60s ativos:', vs.active.length, '(trânsito', tr.length, ', estacionados', vs.vehicles.filter((v) => v.active && v.role === 'parked').length, ')');
  log('velocidade média do trânsito:', (avg * 3.6).toFixed(1), 'km/h ; parados agora:', tr.filter((v) => Math.abs(v.speed) < 0.3).length);
  log('passagens por cruzamentos (carro@nó):', pass.size, '; amostras fora da rua:', offRoad, '/', samples, '; dentro de prédios:', inside);
  log('stats:', JSON.stringify(vs.stats));
  log('ms por update: média', (sumMs / frames).toFixed(2), 'máx', maxMs.toFixed(1));
  const lost = tr.filter((v) => v.ai && v.ai.lost).length;
  const waiting = tr.filter((v) => v.ai && v.ai.waitT > 5).length;
  log('perdidos:', lost, '; esperando > 5 s:', waiting);
  log('FIM');
} catch (e) {
  log('ERRO', e.stack || e);
}
