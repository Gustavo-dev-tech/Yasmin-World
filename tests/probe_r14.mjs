// Sonda da Rodada 14: onde caem os pontos da campanha (início, inimigos, racha). Saída: tests/probe_r14.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import * as CANNON from 'cannon-es';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = [];
const log = (...a) => { out.push(a.join(' ')); fs.writeFileSync(path.join(here, 'probe_r14.txt'), out.join('\n') + '\n'); };
try {
  globalThis.document = globalThis.document || { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }), set: () => true }), style: {} }) };
  const { CityGenerator } = await import('../src/world/CityGenerator.js');
  const { RoadSystem } = await import('../src/world/RoadSystem.js');
  const { PLACES } = await import('../src/story/Story.js');
  const { CAMPAIGN } = await import('../src/story/Campaign.js');
  const { VehicleSystem } = await import('../src/world/vehicles/VehicleSystem.js');
  const { isInStreet, slabContains, blockAt } = await import('../src/world/CityLayout.js');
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
  const rects = city._mapRects || [];
  const inBuilding = (x, z) => rects.find((r) => r.kind !== 'parque' && Math.abs(r.x - x) < r.w / 2 && Math.abs(r.z - z) < r.d / 2);
  const player = { group: new THREE.Group(), body: null };
  const vs = new VehicleSystem({ scene: new THREE.Scene(), physics: { world }, city, player });
  vs.setDensity(0, 0);
  const snap = (x, z, maxD = 22) => {
    const n = vs.graph.nearestLane(x, z, null, maxD);
    if (!n) return { x, z, raw: true };
    const p = vs.graph.pointAt(n.lane, n.s, {});
    return { x: p.x, z: p.z };
  };
  const desc = (x, z) => {
    const b = inBuilding(x, z);
    return `rua=${isInStreet(x, z)} laje=${slabContains(x, z)} chão=${city.getSurfaceHeight(x, z).toFixed(1)}${b ? ` DENTRO de ${b.kind}@${b.x.toFixed(0)},${b.z.toFixed(0)}` : ''}`;
  };
  for (const [k, p] of Object.entries(PLACES)) {
    const s = snap(p.x, p.z);
    log(`${k} (${p.x},${p.z}) ${blockAt(p.x, p.z).district} -> ${s.raw ? 'SEM RUA (fica)' : `rua (${s.x.toFixed(1)},${s.z.toFixed(1)}) a ${Math.hypot(s.x - p.x, s.z - p.z).toFixed(1)} m`} | ${desc(s.x, s.z)}`);
  }
  // pontos dos inimigos de cada luta (o mesmo cálculo do Campaign._spawn, ângulos espalhados)
  for (const [id, M] of Object.entries(CAMPAIGN)) {
    for (const st of M.steps.filter((q) => q.type === 'fight')) {
      const p = PLACES[st.place];
      const c = snap(p.x, p.z);
      let bad = 0, raw = 0, n = 0, maxH = -1e9, minH = 1e9;
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2, r = (st.ring || 14) * (0.55 + ((i * 7) % 10) / 22);
        const q = snap(c.x + Math.cos(a) * r, c.z + Math.sin(a) * r, 22);
        n++; if (q.raw) raw++;
        if (inBuilding(q.x, q.z)) bad++;
        const h = city.getSurfaceHeight(q.x, q.z); maxH = Math.max(maxH, h); minH = Math.min(minH, h);
        if (i < 3) log(`   ${id} ${st.tag} amostra (${q.x.toFixed(1)},${q.z.toFixed(1)}) ${desc(q.x, q.z)} dist-centro ${Math.hypot(q.x - c.x, q.z - c.z).toFixed(1)}`);
      }
      log(`${id} ${st.tag}: ${n} pontos, ${bad} dentro de prédio, ${raw} sem rua, chão ${minH.toFixed(1)}..${maxH.toFixed(1)}`);
    }
  }
  // racha: os pontos ficam numa faixa?
  const race = CAMPAIGN['2-3'].steps.find((s) => s.type === 'race');
  for (const pt of [{ x: -260, z: 352 }, ...race.points]) {
    const n = vs.graph.nearestLane(pt.x, pt.z, null, 30);
    log(`racha (${pt.x},${pt.z}) faixa a ${n ? vs.graph.pointAt(n.lane, n.s, {}) && Math.hypot(vs.graph.pointAt(n.lane, n.s, {}).x - pt.x, vs.graph.pointAt(n.lane, n.s, {}).z - pt.z).toFixed(1) : 'NENHUMA'} m | ${desc(pt.x, pt.z)}`);
  }
  let len = 0, prev = { x: -260, z: 352 };
  for (const pt of race.points) { len += Math.hypot(pt.x - prev.x, pt.z - prev.z); prev = pt; }
  log(`racha: ${len.toFixed(0)} m em ${race.time} s = média ${(len / race.time * 3.6).toFixed(0)} km/h; esportivo max ${(vs.types.esportivo.maxSpeed * 3.6).toFixed(0)} km/h`);
  log('FIM');
} catch (e) { log('ERRO', e.stack); }
