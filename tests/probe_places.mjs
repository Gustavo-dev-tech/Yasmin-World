// Sonda: o que existe perto dos locais da história (prédios, praças, ruas). Saída: tests/probe_places.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import * as CANNON from 'cannon-es';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = [];
const log = (...a) => { out.push(a.join(' ')); fs.writeFileSync(path.join(here, 'probe_places.txt'), out.join('\n') + '\n'); };
try {
  const { CityGenerator } = await import('../src/world/CityGenerator.js');
  const { RoadSystem } = await import('../src/world/RoadSystem.js');
  const { PLACES } = await import('../src/story/Story.js');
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
  log('mapRects:', rects.length, 'plazaSpots:', (city._plazaSpots || []).length);
  for (const [k, p] of Object.entries(PLACES)) {
    const b = blockAt(p.x, p.z);
    const near = rects.filter((r) => Math.abs(r.x - p.x) < r.w / 2 + 12 && Math.abs(r.z - p.z) < r.d / 2 + 12)
      .map((r) => `${r.kind}@${r.x.toFixed(0)},${r.z.toFixed(0)} ${r.w.toFixed(0)}x${r.d.toFixed(0)} h${(r.h || 0).toFixed(0)}`);
    const plazas = (city._plazaSpots || []).filter((s) => Math.hypot(s.x - p.x, s.z - p.z) < 40).map((s) => `${s.x.toFixed(0)},${s.z.toFixed(0)}`);
    log(`${k} (${p.x},${p.z}) bloco ${b.bi},${b.bj} ${b.district} rua=${isInStreet(p.x, p.z)} laje=${slabContains(p.x, p.z)} | perto: ${near.join(' ; ') || '-'} | praças: ${plazas.join(' ')}`);
  }
  // lotes livres (praças) do quarteirão da rotatória NE
  log('praças no bloco 0,0:', (city._plazaSpots || []).filter((s) => s.x > 0 && s.x < 88 && s.z > 0 && s.z < 88).map((s) => `${s.x.toFixed(0)},${s.z.toFixed(0)}`).join(' '));
  log('casas no bloco -3,3:', (city._houseRecords || []).filter((h) => h.cx > -264 && h.cx < -176 && h.cz > 264 && h.cz < 352).length);
  log('FIM');
} catch (e) { log('ERRO', e.stack); }
