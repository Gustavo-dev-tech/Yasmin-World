// Sonda da Fase 4: monta a cidade + praia em Node e confere números. Saída: tests/probe_phase4.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = [];
const log = (...a) => { out.push(a.join(' ')); fs.writeFileSync(path.join(here, 'probe_phase4.txt'), out.join('\n') + '\n'); };
const mode = process.argv[2] || 'beach';
try {
  const { CityGenerator } = await import('../src/world/CityGenerator.js');
  const { RoadSystem } = await import('../src/world/RoadSystem.js');
  const { PhysicsWorld } = await import('../src/physics/Physics.js');
  const scene = new THREE.Scene();
  const physics = new PhysicsWorld();
  const city = new CityGenerator({ scene, physicsWorld: physics.world, physicsMaterial: physics.defaultMaterial, worldSize: 900, baseHeight: 0, debugGUI: false });
  const roads = new RoadSystem({ city, scene, roadOffset: 0.05, debugGUI: false, getTerrainHeight: (x, z) => city.getRoadHeight(x, z) });
  roads.addRoundabout(0, 0, 40, 16);
  roads.addRoute([[48, 0], [230, 0], [352, 0]], 'via-dupla', 14);
  roads.addRoute([[-48, 0], [-170, 0], [-352, 0]], 'via-dupla', 14);
  roads.addRoute([[0, -48], [0, -130], [0, -176]], 'via-dupla', 14);
  roads.addRoute([[0, 48], [0, 200], [0, 352]], 'via-dupla', 14);
  city.populate(roads);
  log('bodies depois da cidade:', physics.world.bodies.length);
  log('surface(0,-2600)=', city.getSurfaceHeight(0, -2600).toFixed(2), 'terrain=', city.getTerrainHeight(0, -2600).toFixed(2));
  log('shore/2=', (city.getShorelineSize() / 2).toFixed(2), 'H(-150,361)=', city.getTerrainHeight(-150, 361).toFixed(2), 'H(-150,380)=', city.getTerrainHeight(-150, 380).toFixed(2), 'H(-150,394)=', city.getTerrainHeight(-150, 394).toFixed(2));
  if (mode === 'beach') {
    const { Beach } = await import('../src/world/Beach.js');
    let t0 = performance.now();
    const beach = new Beach({ scene, physics, city, onMoney: () => true });
    log('Beach construída em', (performance.now() - t0).toFixed(0), 'ms · peças', beach.stats.pieces, '· malhas', beach.stats.meshes, '· coqueiros', beach.palmCount, '· corpos', beach.bodies.length, '· banhistas', beach.people.length);
    t0 = performance.now();
    for (let i = 0; i < 200; i++) beach.update(1 / 60, { night: i > 100 ? 1 : 0, active: false });
    log('update médio', ((performance.now() - t0) / 200).toFixed(3), 'ms');
    log('interações no embarque:', JSON.stringify((beach.interactions({ x: -150, y: 2.2, z: 449.8 }) || []).map((c) => c.label)));
    const tgt = beach.asDamageTarget();
    const p = beach.people.find((q) => q.kind === 'stand');
    const hit = tgt.raycast(new THREE.Vector3(p.x, p.y + 1.25, p.z - 10), new THREE.Vector3(0, 0, 1), 50);
    log('raycast banhista:', hit ? `${hit.part} d=${hit.dist.toFixed(2)}` : 'nada');
    const y = new THREE.Box3();
    let n = 0;
    beach.group.traverse((o) => { if (o.isMesh) { n++; y.expandByObject(o); } });
    log('malhas no grupo:', n, 'bbox', y.min.toArray().map((v) => v.toFixed(0)).join(','), '→', y.max.toArray().map((v) => v.toFixed(0)).join(','));
  }
  if (mode === 'playerhouse') {
    const { PlayerHouse, toWorld, HOUSE } = await import('../src/world/PlayerHouse.js');
    const before = physics.world.bodies.length;
    let t0 = performance.now();
    const house = new PlayerHouse({ scene, physics, city });
    log('casa construída em', (performance.now() - t0).toFixed(0), 'ms · peças', house.stats.pieces, '· malhas', house.stats.meshes, '· corpos', physics.world.bodies.length - before, '· caixas da câmera', house.camBoxes.length, '· portas', house.doors.length);
    log('casas escondidas:', house.hiddenHouses.join(', '), '· reservadas:', city._houseRecords.filter((h) => h.reserved).length);
    log('FY', house.FY.toFixed(2), 'GY', house.GY.toFixed(2));
    const at = (lx, lz, y = house.FY) => { const p = toWorld(lx, lz); return { x: p.x, y, z: p.z }; };
    for (const [nome, lx, lz] of [['sofá', 3.3, 3.2], ['TV', 5.6, 3.5], ['cama', -8.4, 3.0], ['geladeira', 5.9, -4.6], ['guarda-roupa', -6, 1.2], ['chuveiro', -9.5, -4.3], ['garagem fora', 9.8, 8.6]]) {
      const c = house.interactions(at(lx, lz, nome === 'garagem fora' ? house.base : house.FY)) || [];
      log(`  ${nome}: ${c.map((q) => `${q.label} (${q.dist.toFixed(2)})`).join(' | ') || '-'}`);
    }
    // portas automáticas: jogador chega na porta da frente
    const pp = new THREE.Vector3(); const pf = toWorld(-1.95, 7.2); pp.set(pf.x, house.base, pf.z);
    for (let i = 0; i < 30; i++) house.update(1 / 30, { playerPos: pp, night: 0 });
    const front = house.doors.find((d) => d.key === 'frente');
    log('porta da frente com o jogador perto: t=', front.t.toFixed(2), 'corpo y=', front.body ? front.body.position.y.toFixed(0) : '-');
    pp.set(pf.x + 30, 0, pf.z);
    for (let i = 0; i < 120; i++) house.update(1 / 30, { playerPos: pp, night: 0 });
    log('depois de se afastar: t=', front.t.toFixed(2), 'corpo y=', front.body ? front.body.position.y.toFixed(2) : '-');
    // portão: carro chegando
    let changed = 0; house.onObstaclesChanged = () => changed++;
    const gv = toWorld(9.8, 14);
    for (let i = 0; i < 90; i++) house.update(1 / 30, { playerPos: new THREE.Vector3(gv.x, 0, gv.z), vehicle: { x: gv.x, z: gv.z }, night: 1 });
    log('portão com carro chegando: t=', house.gdoor.t.toFixed(2), 'aberto=', house.gdoor.open, 'obstáculos mudaram', changed, 'x');
    // câmera dentro da sala olhando para a parede da frente
    const tgt = new THREE.Vector3(); const ps = toWorld(3, 3); tgt.set(ps.x, house.FY + 1.2, ps.z);
    const dir = new THREE.Vector3(1, 0.3, 0).normalize();
    log('câmera na sala (dir +x mundo = frente): cap=', house.capCamera(tgt, dir, 8).toFixed(2), ' · para cima:', house.capCamera(tgt, new THREE.Vector3(0, 1, 0), 8).toFixed(2));
    log('cômodo no sofá:', house.roomAt(toWorld(2.5, 3.5).x, toWorld(2.5, 3.5).z), '· na garagem:', house.roomAt(toWorld(9.8, 3).x, toWorld(9.8, 3).z), '· na rua:', house.roomAt(HOUSE.x + 20, HOUSE.z));
    const nav = house.navWorld();
    log('nav:', Object.keys(nav.nodes).length, 'nós ·', Object.values(nav.adj).reduce((s, a) => s + a.length, 0) / 2, 'arestas · garagem', JSON.stringify(house.garageSpot()));
    t0 = performance.now();
    for (let i = 0; i < 300; i++) house.update(1 / 60, { playerPos: new THREE.Vector3(ps.x, house.FY, ps.z), night: 0.5 });
    log('update médio dentro de casa:', ((performance.now() - t0) / 300).toFixed(3), 'ms');
  }
  if (mode === 'house') {
    const hs = (city._houseRecords || []).filter((h) => h.cx > -140 && h.cx < -85 && h.cz > 270 && h.cz < 330);
    for (const h of hs) log(`casa ${h.id} c=(${h.cx.toFixed(1)},${h.cz.toFixed(1)}) ry=${h.ry.toFixed(2)} w=${h.w.toFixed(1)} d=${h.d.toFixed(1)} garagem=${h.hasGarage} side=${h.side} andares=${h.floors} porta=${h.doorRec ? `${h.doorRec.world.x.toFixed(1)},${h.doorRec.world.z.toFixed(1)}` : '-'}`);
    log('total casas:', city._houseRecords.length, 'com garagem:', city._houseRecords.filter((h) => h.hasGarage).length);
    log('slab em (-112,300):', city.getSurfaceHeight(-112.5, 300.4).toFixed(3), 'terrain', city.getTerrainHeight(-112.5, 300.4).toFixed(3));
    const trees = city.treeSpots.filter((p) => p.x > -135 && p.x < -90 && p.z > 283 && p.z < 318);
    log('árvores no lote:', trees.length, trees.map((p) => `${p.x.toFixed(1)},${p.z.toFixed(1)}`).join(' '));
  }
  log('FIM');
} catch (e) { log('ERRO', e.stack); }
