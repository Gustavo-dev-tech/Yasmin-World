// Testes de lógica (sem GPU) dos módulos reais em ../src. Rodar: npm test (dentro de tests/)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const { CityGenerator } = await import('../src/world/CityGenerator.js');
const { RoadSystem } = await import('../src/world/RoadSystem.js');
const { ForestManager } = await import('../src/world/ForestManager.js');
const { WaterSystem } = await import('../src/world/WaterSystem.js');
const { Motorcycle } = await import('../src/world/Motorcycle.js');
const {
  LAYOUT, waterDepression, isInStreet, slabContains, districtOf, blockBounds, junctionFlareHalf, ringBlockOutline,
} = await import('../src/world/CityLayout.js');
const { houseDoorLocalX, houseBayWidth, HOUSE_BAY } = await import('../src/world/CityFacades.js');
const { NPCSystem, buildSidewalkGraph } = await import('../src/world/NPCSystem.js');
const WeaponsMod = await import('../src/world/WeaponSystem.js');
const { WeaponSystem, WEAPON_SPAWNS } = WeaponsMod;
const { RoadGraph } = await import('../src/world/RoadGraph.js');
const { Shop, SHOP_COUNTER_ZONE } = await import('../src/world/Shop.js');
const { Minimap } = await import('../src/ui/Minimap.js');
const { FPSCounter } = await import('../src/ui/FPSCounter.js');
const { HumanoidCrowd, poseFor } = await import('../src/world/Humanoid.js');

// alguns testes simulam um <canvas> mínimo; os módulos de UI precisam do "sem DOM" puro
const noDom = () => { delete globalThis.document; delete globalThis.window; };
const memStorage = () => {
  const m = new Map();
  globalThis.localStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

// ---- Regra de Ouro do WebGL: nenhuma chamada destrutiva durante a edição ----
const forbidden = [];
for (const [proto, name] of [
  [THREE.BufferGeometry.prototype, 'BufferGeometry.dispose'],
  [THREE.Material.prototype, 'Material.dispose'],
  [THREE.Texture.prototype, 'Texture.dispose'],
  [THREE.Object3D.prototype, 'Object3D.remove'],
]) {
  const key = name.split('.')[1];
  const orig = proto[key];
  proto[key] = function (...a) { forbidden.push(name); return orig.apply(this, a); };
}

function makeCity(worldSize = 900) {
  const scene = new THREE.Scene();
  const physicsWorld = new CANNON.World();
  const city = new CityGenerator({ scene, physicsWorld, worldSize, baseHeight: 0, debugGUI: false });
  const roads = new RoadSystem({
    city, scene, roadOffset: 0.05, debugGUI: false, getTerrainHeight: (x, z) => city.getRoadHeight(x, z),
  });
  // mesma malha do src/main.js
  roads.addRoundabout(0, 0, 40, 16);
  roads.addRoute([[48, 0], [230, 0], [352, 0]], 'via-dupla', 14);
  roads.addRoute([[-48, 0], [-170, 0], [-352, 0]], 'via-dupla', 14);
  roads.addRoute([[0, -48], [0, -130], [0, -176]], 'via-dupla', 14);
  roads.addRoute([[0, 48], [0, 200], [0, 352]], 'via-dupla', 14);
  city.populate(roads);
  return { scene, physicsWorld, city, roads };
}

const until = async (fn, ms = 3000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
};

// ===========================================================================
// P0.2 Terreno uniforme
// ===========================================================================
for (const ws of [900, 3000, 6000]) {
  test(`terreno uniforme com worldSize=${ws}`, () => {
    const { city } = makeCity(ws);
    const half = ws / 2;
    for (const [x, z] of [[half, 0], [-half, 0], [0, half], [0, -half], [half, half], [-half, half]]) {
      assert.ok(Math.abs(city.getTerrainHeight(x, z) - -4) < 1e-6, `borda (${x},${z})`);
    }
    // cidade plana: fora do lago/rio e antes da praia, o solo é exatamente a base
    const cs = city.getCoastStart();
    let min = Infinity, max = -Infinity;
    for (let i = 0; i <= 60; i++) for (let j = 0; j <= 60; j++) {
      const x = -cs + (2 * cs * i) / 60, z = -cs + (2 * cs * j) / 60;
      if (waterDepression(x, z) > 0) continue;
      const y = city.getTerrainHeight(x, z);
      min = Math.min(min, y); max = Math.max(max, y);
    }
    assert.ok(min >= -1e-9 && max <= 1e-9, `interior plano (min=${min}, max=${max})`);
  });
}

test('oceano decorativo é só um anel no horizonte (nada sob a ilha)', () => {
  const { city } = makeCity(900);
  const pos = city.oceanMesh.geometry.attributes.position;
  let inner = Infinity;
  for (let i = 0; i < pos.count; i++) inner = Math.min(inner, Math.max(Math.abs(pos.getX(i)), Math.abs(pos.getZ(i))));
  assert.ok(inner >= 900 * 0.68 - 1e-6, `buraco do anel começa em ${inner} m (ilha vai até 450 m)`);
  // o oceano do WaterSystem começa na linha d'água da praia (terreno ~ nível do mar ali)
  const shoreHalf = city.getShorelineSize() / 2;
  const yShore = city.getTerrainHeight(shoreHalf, 0);
  assert.ok(yShore < LAYOUT.waterLevel && yShore > LAYOUT.waterLevel - 0.4, `linha d'água em ${shoreHalf} m (y=${yShore.toFixed(2)})`);
  assert.ok(city.getTerrainHeight(shoreHalf - 3, 0) > LAYOUT.waterLevel, 'antes da linha d’água está seco');
  assert.ok(Math.abs(city.worldSizeFromShoreline(city.getShorelineSize()) - 900) < 1e-6);
});

test('redimensionar o solo em runtime expande uniformemente e move o píer', () => {
  const { city } = makeCity(900);
  const pier0 = city._pierParts.map((p) => p.z);
  const wh0 = city._warehouseRecs.map((w) => w.rec.pz);
  city.setParameters({ worldSize: 3000 });
  city.update(0); // modo edição passa delta 0 e ainda precisa aplicar a GUI
  assert.equal(city.groundMesh.scale.x, 3000 / 900);
  assert.equal(city._groundUniforms.uWorldHalf.value, 1500);
  assert.equal(city._floorBody.shapes[0].halfExtents.x, 3000);

  const pos = city.groundMesh.geometry.attributes.position;
  const s = city.groundMesh.scale.x;
  let maxEdge = -Infinity, minEdge = Infinity;
  for (let i = 0; i < pos.count; i++) {
    const ed = Math.max(Math.abs(pos.getX(i) * s), Math.abs(pos.getZ(i) * s));
    const y = pos.getY(i);
    if (ed > 1500 - 1e-3) { maxEdge = Math.max(maxEdge, y); minEdge = Math.min(minEdge, y); }
  }
  assert.ok(Math.abs(maxEdge + 4) < 1e-6 && Math.abs(minEdge + 4) < 1e-6, 'malha: borda dos 4 lados em -4');
  assert.deepEqual(city._warehouseRecs.map((w) => w.rec.pz), wh0, 'armazéns ficam nas docas');
  assert.ok(pier0.every((z, i) => city._pierParts[i].z > z), 'píer acompanhou a costa');
  for (const p of city._pierParts) assert.ok(p.x === LAYOUT.S && p.z >= city.getCoastStart() - 10);
  assert.equal(city.riverMesh.scale.x, city.getShorelineSize(), 'rio vai de uma linha d’água à outra (não invade o mar)');

  // heightfield é reconstruído quando o slider para
  city._hfDirtyAt = -1e9;
  city.update(0);
  const hf = city._terrainHF;
  assert.ok(Math.abs(hf.elementSize - 3000 / 450) < 1e-9);
  assert.equal(forbidden.length, 0, 'sem dispose/remove: ' + forbidden.join(','));
});

test('city.update(0) não avança o tempo; update(dt>0) avança', () => {
  const { city } = makeCity(900);
  const t = city._time;
  city.update(0);
  assert.equal(city._time, t);
  city.update(0.1);
  assert.ok(city._time > t);
});

// ===========================================================================
// P1.1 Sync físico localizado == sync global
// ===========================================================================
function snapshotBodies(city) {
  return city._proxyBodyPairs.map((p) => [p.body.position.x, p.body.position.y, p.body.position.z,
    p.body.shapes[0].halfExtents.x, p.body.shapes[0].halfExtents.y, p.body.shapes[0].halfExtents.z]);
}

test('sync localizado de proxies/física é equivalente ao sync global', () => {
  const { city } = makeCity(900);
  const hasBody = (e) => e.members.some((r) => city._collidableInstancedMeshes.has(r.mesh)) || e.objects.some((o) => city._pairByMesh?.has(o.obj) || city._proxyBodyPairs.some((p) => p.mesh === o.obj));
  const targets = city.editables.filter(hasBody).slice(0, 12);
  assert.ok(targets.length >= 5, `editáveis com corpo físico: ${targets.length}`);
  targets.forEach((g, i) => {
    g.setTransform({ x: g.x + 7 + i, z: g.z - 5, rotDeg: 30, scale: 1.2 + i * 0.05 });
    if (i % 4 === 0) g.setHidden(true);
  });
  const local = snapshotBodies(city);
  city._syncInstancedProxies();
  city._syncPhysics();
  const global = snapshotBodies(city);
  assert.deepEqual(local.map((r) => r.map((v) => +v.toFixed(5))), global.map((r) => r.map((v) => +v.toFixed(5))));
  assert.ok(local.some((r) => r[1] === -9999), 'ocultos vão para Y=-9999');
});

// ===========================================================================
// P1.3 Escala de altura opcional (scaleY) + clone/split/undo sem dispose
// ===========================================================================
test('scaleY altera só a altura, exporta e reaplica em outra sessão', () => {
  const a = makeCity(900).city;
  const g = a.editables.find((e) => e.kind.startsWith('predio') && e.members.length);
  const r = g.members[0];
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s0 = new THREE.Vector3(), s1 = new THREE.Vector3();
  r.mesh.getMatrixAt(r.i, m); m.decompose(p, q, s0);
  g.setTransform({ scaleY: 2 });
  r.mesh.getMatrixAt(r.i, m); m.decompose(p, q, s1);
  assert.ok(Math.abs(s1.y / s0.y - 2) < 1e-6);
  assert.ok(Math.abs(s1.x / s0.x - 1) < 1e-6 && Math.abs(s1.z / s0.z - 1) < 1e-6);
  const o = g.toOverride();
  assert.equal(o.scaleY, 2);

  const b = makeCity(900).city;
  assert.equal(b.applyOverrides([o]), 1);
  const g2 = b._editableById.get(g.id);
  assert.equal(g2.scaleY, 2);
  g2.reset();
  assert.equal(g2.scaleY, 1);
});

test('clonar, separar e desfazer split sem dispose/remove', () => {
  const { city } = makeCity(900);
  const before = forbidden.length;
  const g = city.editables.find((e) => e.kind.startsWith('predio') && e.members.length > 1);
  assert.ok(g, 'prédio composto existe');
  const n0 = city.editables.length;
  const res = city.splitEditable(g);
  assert.ok(res.parts.length > 1 && city.editables.length > n0);
  res.undo();
  assert.equal(city.editables.length, n0);
  const c = city.cloneEditable(g, g.x + 20, g.z + 20);
  assert.ok(c && c.members.length > 0);
  assert.equal(forbidden.length, before, 'zero dispose/remove: ' + forbidden.slice(before).join(','));
});

// ===========================================================================
// ForestManager: GLB sintético com 3 árvores + log de 19 overrides do main.js
// ===========================================================================
function syntheticTreesGLB() {
  const positions = [], uvs = [], index = [];
  const centers = [[-6, 0, 0], [6, 0, 0], [0, 0, 9]];
  centers.forEach(([cx, , cz], t) => {
    const base = positions.length / 3;
    // um "tronco" + "copa" por árvore (2 triângulos)
    positions.push(cx - 0.4, 0, cz, cx + 0.4, 0, cz, cx, 5, cz, cx - 2, 3, cz, cx + 2, 3, cz, cx, 7, cz);
    uvs.push(0, 0, 1, 0, 0.5, 1, 0, 0, 1, 0, 0.5, 1);
    index.push(base, base + 1, base + 2, base + 3, base + 4, base + 5);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  const trunk = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ name: 'leaves' }));
  const scene = new THREE.Group();
  scene.add(trunk);
  return { scene, animations: [], vertexCount: positions.length / 3 };
}

function mainJsTreeOverrides() {
  const src = fs.readFileSync(path.join(here, '..', 'src', 'main.js'), 'utf8');
  const m = src.match(/^forestManager\.applyOverrides\(\[\n([\s\S]*?)\n\]\);/m);
  assert.ok(m, 'bloco forestManager.applyOverrides([...]) ativo no main.js');
  return new Function(`return [${m[1]}];`)();
}

async function makeForest() {
  const glb = syntheticTreesGLB();
  const orig = GLTFLoader.prototype.loadAsync;
  GLTFLoader.prototype.loadAsync = async () => glb;
  const physics = { addStaticCylinder: () => new CANNON.Body({ mass: 0 }) };
  const obstacleMeshes = [];
  const fm = new ForestManager({ scene: new THREE.Scene(), physics, obstacleMeshes, city: { getTerrainHeight: () => 0 } });
  await until(() => fm.ready);
  GLTFLoader.prototype.loadAsync = orig;
  return { fm, obstacleMeshes, glb };
}

test('main.js contém os 19 overrides aprovados das árvores', () => {
  const list = mainJsTreeOverrides();
  assert.equal(list.length, 19);
  assert.deepEqual(list[0], { id: 'arvore@18.0,-18.0', x: 15.7, z: -11.9, hidden: true });
  assert.equal(list.filter((o) => o.op === 'split').length, 4);
});

test('ForestManager: 8 trios, overrides do log, 12 sub-árvores e trava anti-split', async () => {
  const warns = [];
  const origWarn = console.warn;
  console.warn = (...a) => warns.push(a.join(' '));
  try {
    const { fm, obstacleMeshes, glb } = await makeForest();
    assert.equal(fm.editables.length, 8);
    const list = mainJsTreeOverrides();
    fm.applyOverrides(list);
    assert.equal(warns.filter((w) => w.includes('sem correspond')).length, 0, 'nenhum ID faltando: ' + warns.join('|'));
    assert.equal(fm.editables.length, 8 + 12);

    for (const o of list.filter((x) => x.id && x.id.includes('#sub'))) {
      const t = fm._editableById.get(o.id);
      assert.ok(t, o.id);
      assert.equal(t.x, o.x); assert.equal(t.z, o.z);
      assert.equal(t.hidden, false);
    }
    for (const id of ['arvore@18.0,-18.0', 'arvore@-18.0,-18.0', 'arvore@-22.0,-34.0', 'arvore@-18.0,-50.0']) {
      assert.equal(fm._editableById.get(id).hidden, true, id);
    }
    assert.equal(fm._editableById.get('arvore@18.0,-18.0').x, 15.7);

    // reaplicar o bloco não duplica nada
    const n = fm.editables.length;
    fm.applyOverrides(list);
    assert.equal(fm.editables.length, n, 'sem split duplicado');
    const again = fm.splitEditable(fm._editableById.get('arvore@18.0,-18.0'));
    assert.equal(again.parts.length, 3);
    assert.equal(fm.editables.length, n);

    // compactação: cada sub-malha tem 1/3 dos vértices do GLB original
    for (const t of fm._subTreeTemplates) {
      let verts = 0;
      t.template.traverse((c) => { if (c.isMesh) verts += c.geometry.attributes.position.count; });
      assert.equal(verts, glb.vertexCount / 3);
    }
    // sombras: folhas não projetam; proxies leves em obstacleMeshes
    fm._fullModel.traverse((c) => { if (c.isMesh) assert.equal(c.castShadow, false); });
    assert.equal(obstacleMeshes.length, fm.editables.length);
    assert.ok(obstacleMeshes.every((m) => m.geometry.attributes.position.count < 100));
  } finally {
    console.warn = origWarn;
  }
});

test('ForestManager: undo do split remove as sub-árvores e permite split de novo', async () => {
  const { fm } = await makeForest();
  const mother = fm._editableById.get('arvore@-18.0,-18.0');
  const res = fm.splitEditable(mother);
  assert.equal(res.parts.length, 3);
  res.undo();
  assert.equal(fm._editableById.has(`${mother.id}#sub1`), false);
  assert.equal(mother.hidden, false);
  assert.equal(fm.splitEditable(mother).parts.length, 3);
});

// ===========================================================================
// RoadSystem: shader leve e cache de marcadores
// ===========================================================================
test('RoadSystem/CityGenerator: cityFbm com 2 oitavas e renormalizado', () => {
  for (const f of ['CityGenerator.js', 'RoadSystem.js']) {
    const src = fs.readFileSync(path.join(here, '..', 'src', 'world', f), 'utf8');
    const body = src.match(/float cityFbm[\s\S]*?\n  \}/)[0];
    assert.match(body, /i < 2/, f);
    assert.match(body, /1\.3333/, f);
  }
});

test('RoadSystem._updateMarkers só reescreve quando algo muda', () => {
  const { roads } = makeCity(900);
  const geo = new THREE.SphereGeometry(1, 4, 4);
  const mk = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial(), 512);
  mk.setColorAt(0, new THREE.Color());
  roads._markers = mk;
  roads._camera = new THREE.PerspectiveCamera();
  roads._camera.position.set(0, 100, 100);
  let writes = 0;
  const orig = mk.setMatrixAt.bind(mk);
  mk.setMatrixAt = (...a) => { writes++; return orig(...a); };

  roads._updateMarkers();
  const first = writes;
  assert.ok(first > 0 && mk.count === first, 'primeira passada escreve todos');
  roads._updateMarkers(); roads._updateMarkers();
  assert.equal(writes, first, 'sem mudanças: nenhuma reescrita');

  roads._camera.position.set(0, 300, 100);
  roads._updateMarkers();
  assert.equal(writes, first * 2, 'câmera mudou: reescreve');

  roads.editor.routes[0].waypoints[1][0] += 5;
  roads._updateMarkers();
  assert.equal(writes, first * 3, 'waypoint mudou: reescreve');

  roads._markersDirty = true;
  roads._updateMarkers();
  assert.equal(writes, first * 4, 'flag suja: reescreve');
});

test('RoadSystem: ruas bloqueiam prédios (ordem de boot) e undo/redo funcionam', () => {
  const { roads, city } = makeCity(900);
  assert.ok(roads.isPointOnRoad(100, 0));
  assert.ok(!roads.isPointOnRoad(100, 60));
  let v = 0;
  roads.pushUndo('teste', () => { v = 0; }, () => { v = 1; });
  roads.undo();
  roads.redo();
  assert.equal(v, 1);
  assert.ok(city.editables.length > 20);
});

// ===========================================================================
// WaterSystem: modo de qualidade
// ===========================================================================
test('WaterSystem: uniform de qualidade e shader com caminho Performance', () => {
  // Canvas mínimo: o WaterSystem desenha a textura de areia num <canvas> 2D.
  globalThis.document = {
    createElement: () => ({
      width: 0, height: 0,
      getContext: () => ({ fillRect() {}, set fillStyle(v) {} }),
    }),
  };
  const scene = new THREE.Scene();
  const water = new WaterSystem({ scene, landSize: 900, oceanSize: 1260 });
  assert.equal(water.uniforms.uQuality.value, 1);
  assert.equal(water.params.quality, 'Alta');
  const fs_ = water.material.fragmentShader;
  assert.match(fs_, /uniform float uQuality;/);
  assert.match(fs_, /if \(uQuality > 0\.5\)\s*\{\s*causticPattern = worley/);
  assert.match(fs_, /int nOct = uQuality > 0\.5 \? 2 : 1;/);
  const before = forbidden.length;
  water.setWorldSize(3000, 4200, { silent: true });
  assert.equal(forbidden.length, before, 'setWorldSize sem dispose');
});

// ===========================================================================
// P1.2 Guardas contra 0x0
// ===========================================================================
test('main.js e Mirror.js protegem contra tamanho 0', () => {
  const main = fs.readFileSync(path.join(here, '..', 'src', 'main.js'), 'utf8');
  assert.match(main, /document\.hidden \|\| window\.innerWidth <= 0 \|\| window\.innerHeight <= 0/);
  assert.match(main, /renderer\.setSize\(Math\.max\(1, window\.innerWidth\)/);
  assert.match(main, /if \(window\.innerWidth <= 0 \|\| window\.innerHeight <= 0\) return;/);
  const mirror = fs.readFileSync(path.join(here, '..', 'src', 'world', 'Mirror.js'), 'utf8');
  assert.match(mirror, /Math\.max\(1, Math\.floor\(window\.innerWidth/);
});

test('ordem de boot do main.js: rotatórias, rotas, populate', () => {
  const main = fs.readFileSync(path.join(here, '..', 'src', 'main.js'), 'utf8');
  const i = (s) => main.indexOf(s);
  assert.ok(i('roads.addRoundabout') < i('roads.addRoute'));
  assert.ok(i('roads.addRoute') < i('city.populate(roads)'));
  assert.ok(i('orbitCamera, //') > 0 || /attachEditor\(\{[\s\S]*orbitCamera/.test(main));
});

// ===========================================================================
// Junção realista com a rotatória (boca alargada, recorte no anel, bocas no anel)
// ===========================================================================
test('junção: via radial, boca alargada com meio-fio em arco e ponta dentro do anel', () => {
  const { roads } = makeCity(900);
  assert.equal(roads.junction.angle, 0);
  const ring = roads.routes.find((r) => r.kind === 'roundabout');
  const Ro = ring.radius + ring.width / 2; // 48
  const leste = roads.editor.routes[0].route; // [[48,0],[230,0],[400,0]] começa na rotatória
  assert.ok(leste.rowCount <= 400);

  // ponta inicial: todos os vértices da 1ª linha dentro do anel (asfalto recortado ali)
  for (let j = 0; j < 5; j++) {
    const x = leste.xz[j * 2], z = leste.xz[j * 2 + 1];
    assert.ok(Math.hypot(x, z) < Ro, `vértice ${j} da ponta dentro do anel`);
  }
  // radial: a via sai do anel no eixo +X
  assert.ok(Math.abs(leste.xzCenter[1]) < 1e-3 && Math.abs(leste.xzCenter[3]) < 1e-3);

  // largura: alargada na boca, volta a 14 m depois da curva do meio-fio, sem degraus
  const w0 = leste.rowWidths[0];
  assert.ok(w0 > 25 && w0 < 34, `boca alargada (${w0.toFixed(2)} m)`);
  let prev = Infinity, backTo14 = -1;
  for (let i = 0; i < leste.rowCount; i++) {
    const w = leste.rowWidths[i];
    assert.ok(w <= prev + 1e-6, 'largura não cresce ao se afastar do anel');
    assert.ok(prev === Infinity || prev - w < 5, 'sem degraus bruscos no meio-fio (linhas a cada 0,75 m)');
    prev = w;
    if (backTo14 < 0 && Math.abs(w - 14) < 1e-6) backTo14 = i;
  }
  const sBack = Math.hypot(leste.xzCenter[backTo14 * 2], leste.xzCenter[backTo14 * 2 + 1]);
  assert.ok(sBack > 55 && sBack < 62, `meio-fio volta ao alinhamento em s=${sBack.toFixed(1)} m`);

  // meio-fio tangente ao anel: no ponto de tangência a borda encosta no círculo externo
  const R = 12, hc = 7 + R, sc = Math.sqrt((Ro + R) ** 2 - hc ** 2), st = (sc * Ro) / (Ro + R);
  for (let i = 0; i < leste.rowCount; i++) {
    const s = Math.hypot(leste.xzCenter[i * 2], leste.xzCenter[i * 2 + 1]);
    if (s > st + 0.5 && s < sc - 0.5) {
      const expected = hc - Math.sqrt(R * R - (s - sc) ** 2);
      assert.ok(Math.abs(leste.rowWidths[i] / 2 - expected) < 1e-3, `borda em arco em s=${s.toFixed(2)}`);
    }
  }

  // faixas usam a largura base (14 m), não a largura alargada
  const base = leste.mesh.geometry.attributes.aRoadBase.array;
  assert.ok(Math.abs(base[0] - 14) < 1e-6);
  assert.ok(leste.mesh.geometry.attributes.aRoadWidth.array[0] > 25);

  // uniforms do anel ligado
  assert.deepEqual(leste.uniforms.uJoinRingS.value.toArray(), [0, 0, Ro]);
  assert.equal(leste.uniforms.uJoinRingE.value.z, 0);
});

test('junção: o anel recebe uma boca por via ligada (linha de bordo interrompida)', () => {
  const { roads } = makeCity(900);
  const ring = roads.routes.find((r) => r.kind === 'roundabout');
  const mouths = ring.uniforms.uMouths.value.filter((m) => m.w > 0.5);
  assert.equal(mouths.length, 4);
  for (const m of mouths) {
    assert.ok(Math.abs(Math.hypot(m.x, m.y) - 48) < 1e-6, 'boca no raio externo');
    assert.ok(m.z > 12 && m.z < 18, `meia-largura da boca ${m.z.toFixed(2)}`);
  }
  assert.ok(mouths.some((m) => m.x > 47 && Math.abs(m.y) < 1e-6));       // leste
  assert.ok(mouths.some((m) => m.x < -47 && Math.abs(m.y) < 1e-6));      // oeste
  assert.ok(mouths.some((m) => m.y < -47 && Math.abs(m.x) < 1e-6));      // norte
  assert.ok(mouths.some((m) => m.y > 47 && Math.abs(m.x) < 1e-6));       // sul

  // esconder uma via libera a boca; mostrar de novo recoloca
  const er = roads.editor.routes[0];
  roads._hideEditorRoute(er.route);
  assert.equal(ring.uniforms.uMouths.value.filter((m) => m.w > 0.5).length, 3);
  roads._rebuildEditorRoute(er);
  assert.equal(ring.uniforms.uMouths.value.filter((m) => m.w > 0.5).length, 4);

  // via que não encosta em rotatória não tem recorte nem boca
  roads.addRoute([[200, 200], [300, 260]], 'via-dupla', 10);
  const solta = roads.editor.routes[roads.editor.routes.length - 1].route;
  assert.equal(solta.uniforms.uJoinRingS.value.z, 0);
  assert.equal(solta.uniforms.uJoinRingE.value.z, 0);
  assert.ok(solta.rowWidths.slice(0, solta.rowCount).every((w) => Math.abs(w - 10) < 1e-6));
});

test('junção: shader recorta o anel e desenha dê a preferência e ilha divisória', () => {
  const src = fs.readFileSync(path.join(here, '..', 'src', 'world', 'RoadSystem.js'), 'utf8');
  assert.match(src, /if \(rdG < -0\.04\) discard;/);
  assert.match(src, /rdGiveWay/);
  assert.match(src, /rdIslOutline/);
  assert.match(src, /uniform vec4 uMouths\[\$\{MAX_RING_MOUTHS\}\]/);
  assert.match(src, /road_system_v4_grid/);
});

// ===========================================================================
// Cidade em grade (estilo GTA), casas, água, física, moto e placas
// ===========================================================================
test('grade: ruas a cada 88 m, avenidas nos eixos, parques sem ruas internas', () => {
  assert.ok(isInStreet(88, 123) && isInStreet(-176, 300) && isInStreet(40, 264));   // ruas de bairro
  assert.ok(isInStreet(150, 0) && isInStreet(0, 300));                                // avenidas
  assert.ok(!isInStreet(44, 44 + 88) && !isInStreet(130, 130));                       // meio de quarteirão
  assert.ok(!isInStreet(0, -264), 'sem avenida dentro do terreno do castelo');
  assert.ok(!isInStreet(-264, -60), 'sem rua dentro do parque do lago');
  assert.ok(isInStreet(-88, -264), 'rua que contorna o castelo existe');
  assert.equal(districtOf(0, -4), 'castelo');
  assert.equal(districtOf(-3, -2), 'lago');
  assert.equal(districtOf(1, 2), 'rio');
  assert.equal(districtOf(0, 0), 'centro');
  assert.equal(districtOf(3, 3), 'residencial');
});

test('quarteirão da rotatória: calçada acompanha o anel e o meio-fio das bocas', () => {
  const Ro = LAYOUT.ring.r + LAYOUT.ring.w / 2;
  for (const [x, z] of ringBlockOutline()) {
    const s = Math.hypot(x, z);
    assert.ok(s >= Ro - 1e-6, `contorno fora do anel (${x.toFixed(1)}, ${z.toFixed(1)})`);
    // nunca invade a boca alargada das avenidas
    const fE = junctionFlareHalf(s, 7, Ro, LAYOUT.ring.fillet, LAYOUT.ring.overlap);
    assert.ok(z >= fE - 0.05 && x >= fE - 0.05, `contorno fora da boca (${x.toFixed(1)}, ${z.toFixed(1)})`);
  }
  // (50, 8) está na boca alargada (meia-largura 8,7 m ali); (50, 10) já é calçada
  assert.ok(!slabContains(10, 10) && !slabContains(50, 8) && slabContains(50, 10) && slabContains(70, 70));
});

test('centro: prédios alinhados às ruas (sem rotação) e fora das ruas', () => {
  const { city } = makeCity(900);
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  let n = 0;
  for (const mesh of [city.buildingConcreteMesh, city.buildingGlassMesh]) {
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m); m.decompose(p, q, s);
      assert.ok(Math.abs(q.y) < 1e-6 && Math.abs(q.x) < 1e-6, 'sem rotação');
      for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const cx = p.x + dx * s.x / 2 * 0.98, cz = p.z + dz * s.z / 2 * 0.98;
        assert.ok(!isInStreet(cx, cz) && !city.roadSystem.isPointOnRoad(cx, cz), `canto fora da rua (${cx.toFixed(1)}, ${cz.toFixed(1)})`);
      }
      assert.ok(districtOf(Math.floor(p.x / 88), Math.floor(p.z / 88)) === 'centro');
      n++;
    }
  }
  assert.ok(n >= 40, `prédios no centro: ${n}`);
});

test('bairros: casas alinhadas, viradas para a rua, algumas com garagem', () => {
  const { city } = makeCity(900);
  const houses = city.editables.filter((e) => e.kind === 'casa');
  const withGarage = houses.filter((e) => e.label === 'Casa com garagem');
  assert.ok(houses.length >= 300, `casas: ${houses.length}`);
  assert.ok(withGarage.length > houses.length * 0.25 && withGarage.length < houses.length * 0.65, `com garagem: ${withGarage.length}`);
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  const e = new THREE.Euler();
  for (let i = 0; i < city.houseWallMesh.count; i++) {
    city.houseWallMesh.getMatrixAt(i, m); m.decompose(p, q, s);
    e.setFromQuaternion(q);
    const k = e.y / (Math.PI / 2);
    assert.ok(Math.abs(k - Math.round(k)) < 1e-6, 'rotação múltipla de 90°');
    assert.equal(districtOf(Math.floor(p.x / 88), Math.floor(p.z / 88)), 'residencial');
    assert.ok(slabContains(p.x, p.z), 'casa em cima do lote');
    assert.ok(Math.abs(p.y - (LAYOUT.slabH + s.y / 2)) < 1e-6, 'apoiada no lote');
  }
  // garagens com casa e portão
  assert.equal(city.garageMesh.count, withGarage.length);
});

test('física: o piso (heightfield) tem a mesma altura do visual em todo lugar', () => {
  const { city, physicsWorld } = makeCity(900);
  physicsWorld.gravity.set(0, -9.82, 0);
  // solta uma esfera (r = 0,4) em pontos variados e confere onde ela para
  // pontos em ruas, calçadas, parque, lago, rio, ponte e praia (fora de prédios)
  const pts = [[0, 20], [88, 130], [-264, -88], [-264, -60], [30, 220], [88, 220], [5, 400], [300, 300], [44, 44], [130, 5]];
  for (const [x, z] of pts) {
    const b = new CANNON.Body({ mass: 1, shape: new CANNON.Sphere(0.4) });
    b.position.set(x, 8, z);
    physicsWorld.addBody(b);
    for (let k = 0; k < 240; k++) physicsWorld.step(1 / 60);
    const expected = city.getSurfaceHeight(x, z) + 0.4;
    assert.ok(Math.abs(b.position.y - expected) < 0.2, `(${x}, ${z}): física ${b.position.y.toFixed(2)} vs visual ${expected.toFixed(2)}`);
    physicsWorld.removeBody(b);
  }
  assert.ok(physicsWorld.bodies.includes(city._terrainBody));
  // pontes: tabuleiro na altura da rua, rio embaixo
  assert.equal(city.getSurfaceHeight(88, 220), 0);
  assert.ok(city.getTerrainHeight(88, 220) < -2, 'rio passa sob a ponte');
  assert.equal(city.getRoadHeight(0, 220), 0, 'avenida sul passa plana na ponte');
});

test('lago e rio: água só nas depressões, com superfícies próprias', () => {
  const { city } = makeCity(900);
  assert.ok(city.getTerrainHeight(LAYOUT.lake.x, LAYOUT.lake.z) <= -2.9);
  assert.ok(city.getTerrainHeight(150, LAYOUT.river.z) <= -2.5);
  assert.equal(city.getTerrainHeight(150, 150), 0);
  assert.ok(Math.abs(city.lakeMesh.position.y - LAYOUT.waterLevel) < 1e-9);
  assert.ok(city.riverMesh.scale.z > 2 * LAYOUT.river.halfW);
  assert.equal(city._bridges.length, 9, 'uma ponte por rua norte-sul');
});

test('moto nasce e anda apoiada no chão (dá para montar)', () => {
  // canvas 2D falso: a moto desenha a textura do farol num <canvas>
  const anyCall = new Proxy({}, { get: () => () => ({ addColorStop() {} }), set: () => true });
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => anyCall }) };
  const scene = new THREE.Scene();
  const ground = (x, z) => (x > 10 ? 0.2 : 0);
  const moto = new Motorcycle({ scene, physics: null, player: null, spawnPosition: new THREE.Vector3(6, 5, 6), getGroundHeight: ground });
  assert.equal(moto.group.position.y, 0, 'nasce no chão mesmo com y=5 no spawn');
  moto.group.position.x = 12;
  for (let i = 0; i < 60; i++) moto._followGround(1 / 60);
  assert.ok(Math.abs(moto.group.position.y - 0.2) < 1e-3, 'sobe a calçada');
  const main = fs.readFileSync(path.join(here, '..', 'src', 'main.js'), 'utf8');
  assert.match(main, /getGroundHeight: \(x, z\) => city\.getSurfaceHeight\(x, z\)/);
});

test('rotatória: placa "Dê a preferência" em cada entrada, no lado direito de quem chega', () => {
  const { roads } = makeCity(900);
  assert.equal(roads.yieldSignCount, 4);
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  const found = [];
  for (let i = 0; i < roads.yieldSignCount; i++) {
    roads._yieldSigns.post.getMatrixAt(i, m); m.decompose(p, q, s);
    found.push([p.x, p.z]);
    assert.ok(!roads.isPointOnRoad(p.x, p.z), 'placa fora do asfalto');
    assert.ok(Math.hypot(p.x, p.z) > 50 && Math.hypot(p.x, p.z) < 60);
  }
  // avenida leste: quem chega anda para -x; o lado direito é -z
  assert.ok(found.some(([x, z]) => x > 50 && z < -7), 'placa da avenida leste no lado direito (-z)');
});

test('avenidas alinhadas à grade ganham faixas de pedestre nos cruzamentos', () => {
  const { roads } = makeCity(900);
  const [leste, oeste, norte, sul] = roads.editor.routes.map((er) => er.route.uniforms);
  assert.deepEqual([leste.uGridAxis.value, leste.uGridDir.value], [1, 1]);
  assert.deepEqual([oeste.uGridAxis.value, oeste.uGridDir.value], [1, -1]);
  assert.deepEqual([norte.uGridAxis.value, norte.uGridDir.value], [2, -1]);
  assert.deepEqual([sul.uGridAxis.value, sul.uGridDir.value], [2, 1]);
  const ring = roads.routes.find((r) => r.kind === 'roundabout');
  assert.equal(ring.uniforms.uGridAxis.value, 0);
});

// ===========================================================================
// Casas: porta no vão sem janela, telhado assentado e centrado
// ===========================================================================
test('casas: porta no vão central do térreo (o shader não desenha janela ali) e telhado no lugar', () => {
  noDom();
  const { city } = makeCity(900);
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  const wp = new THREE.Vector3(), ws = new THREE.Vector3();
  assert.ok(city._houseRecords.length >= 300);
  for (let i = 0; i < city._houseRecords.length; i++) {
    const h = city._houseRecords[i];
    // regra da porta = regra do shader (coluna floor(n/2) de n = round(w / 2,8))
    const n = Math.max(1, Math.floor(h.w / HOUSE_BAY + 0.5)), b = h.w / n;
    const col = Math.floor((h.doorX + h.w / 2) / b);
    assert.equal(col, Math.floor(n / 2), 'porta na coluna sem janela');
    assert.ok(Math.abs((h.doorX + h.w / 2) - b * (col + 0.5)) < 1e-9, 'porta centrada no vão');
    assert.ok(houseBayWidth(h.w) >= 2.4, 'vão largo o bastante para a porta');
    // telhado: mesmo centro da parede, base 8 cm abaixo do topo, beiral de 30/40 cm
    city.houseWallMesh.getMatrixAt(i, m); m.decompose(wp, q, ws);
    city.houseRoofMesh.getMatrixAt(i, m); m.decompose(p, q, s);
    // (tolerância de 1 mm: as matrizes das instâncias são float32)
    assert.ok(Math.hypot(p.x - wp.x, p.z - wp.z) < 1e-3, 'telhado centrado na casa');
    assert.ok(Math.abs(p.y - (wp.y + ws.y / 2 - 0.08)) < 1e-3, 'telhado assentado na parede (sem fresta)');
    assert.ok(Math.abs(s.x - (ws.x + 0.6)) < 1e-3 && Math.abs(s.z - (ws.z + 0.8)) < 1e-3, 'beiral uniforme');
    // porta encostada na fachada da frente, voltada para a rua
    city.houseDoorMesh.getMatrixAt(i, m); m.decompose(p, q, s);
    const fx = Math.sin(h.ry), fz = Math.cos(h.ry);
    const front = (p.x - wp.x) * fx + (p.z - wp.z) * fz;
    assert.ok(Math.abs(front - (h.d / 2 + 0.04)) < 1e-3, 'porta na fachada da frente');
    assert.ok(isInStreet(wp.x + fx * (h.d / 2 + 9.5), wp.z + fz * (h.d / 2 + 9.5), 1), 'frente da casa virada para a rua');
  }
  // forro do telhado (face de baixo) existe: nada de vão visível por baixo do beiral
  const roofPos = city.houseRoofMesh.geometry.attributes.position;
  assert.equal(roofPos.count, 24, '8 triângulos (2 águas, 2 oitões, forro)');
});

// ===========================================================================
// Prédios novos: pódio + torre recuada + platibanda
// ===========================================================================
test('prédios: pódio no alinhamento, torre recuada por cima, platibanda no topo', () => {
  noDom();
  const { city } = makeCity(900);
  const groups = city.editables.filter((e) => e.kind === 'predio');
  assert.ok(groups.length >= 40, `prédios: ${groups.length}`);
  const box = new THREE.Box3();
  let tall = 0;
  for (const g of groups) {
    g.getBounds(box);
    const pod = g.members.find((r) => r.mesh === city.buildingPodiumMesh);
    const tower = g.members.find((r) => [city.buildingGlassMesh, city.buildingConcreteMesh, city.buildingBrickMesh].includes(r.mesh));
    assert.ok(pod && tower, 'todo prédio tem pódio e torre');
    assert.ok(tower.sx <= pod.sx + 1e-6 && tower.sz <= pod.sz + 1e-6, 'torre não é maior que o pódio');
    assert.ok(Math.abs((tower.rel - tower.sy / 2) - pod.sy) < 1e-6, 'torre começa no topo do pódio');
    if (box.max.y > 80) tall++;
  }
  assert.ok(tall >= 5, `arranha-céus: ${tall}`);
  // nenhum prédio no lote reservado da loja
  const s = LAYOUT.shop;
  for (const r of city._mapRects.filter((r) => ['glass', 'office', 'brick'].includes(r.kind))) {
    assert.ok(Math.abs(r.x - s.x) > (r.w + s.w) / 2 || Math.abs(r.z - s.z) > (r.d + s.d) / 2, 'lote da loja livre');
  }
});

// ===========================================================================
// Postes: braço sobre a pista, luz real reposicionada, dia/noite
// ===========================================================================
test('postes: luminária sobre a pista e luzes reais nos postes mais próximos à noite', () => {
  noDom();
  const { city, roads } = makeCity(900);
  assert.ok(city._lamps.length > 150, `postes: ${city._lamps.length}`);
  let onRoad = 0;
  for (const L of city._lamps) {
    const hx = L.group.ox + L.dirX * 2.62, hz = L.group.oz + L.dirZ * 2.62;
    if (isInStreet(hx, hz, 0.5) || roads.isPointOnRoad(hx, hz, 0.5)) onRoad++;
    assert.ok(!isInStreet(L.group.ox, L.group.oz) && !roads.isPointOnRoad(L.group.ox, L.group.oz), 'poste fora da pista');
  }
  assert.ok(onRoad / city._lamps.length > 0.95, `luminária sobre a pista em ${(onRoad / city._lamps.length * 100).toFixed(0)}%`);

  assert.equal(CityGenerator.nightFactor(12), 0);
  assert.equal(CityGenerator.nightFactor(0), 1);
  assert.equal(CityGenerator.nightFactor(21), 1);
  assert.ok(CityGenerator.nightFactor(13, true) >= 0.55, 'chuva escurece');

  const viewer = new THREE.Vector3(150, 2, 3);
  city.updateLighting(0, viewer, 0.3);
  assert.ok(city._lampLights.every((l) => l.intensity === 0), 'de dia: luzes apagadas');
  assert.equal(city._nightU.value, 0);
  city.updateLighting(1, viewer, 0.3);
  const lit = city._lampLights.filter((l) => l.intensity > 0);
  assert.equal(lit.length, city._lampLights.length, 'à noite: todas as luzes reais em uso');
  for (const l of lit) {
    assert.ok(Math.hypot(l.position.x - viewer.x, l.position.z - viewer.z) < 90, 'luz perto da câmera');
    assert.ok(l.position.y > 7 && l.target.position.y < l.position.y, 'luz no alto, apontada para o chão');
  }
  assert.equal(city._nightU.value, 1, 'janelas acesas à noite');
  assert.ok(city.lampPoolMesh.material.opacity > 0.3, 'mancha de luz no asfalto');
  assert.equal(city._lampLights.length, 6, 'quantidade fixa (não recompila shaders)');
});

// ===========================================================================
// Árvores da cidade: modelo do projeto, instanciado, animação morph, cull
// ===========================================================================
function morphTreesGLB() {
  // 3 árvores (como o trees_animated.glb) com 1 morph target e um clipe "MorphBake"
  const positions = [], index = [], delta = [];
  [[-6, 0], [6, 0], [0, 9]].forEach(([cx, cz]) => {
    const base = positions.length / 3;
    positions.push(cx - 0.4, 0, cz, cx + 0.4, 0, cz, cx, 5, cz, cx - 2, 3, cz, cx + 2, 3, cz, cx, 7, cz);
    delta.push(0, 0, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0.8, 0, 0);
    index.push(base, base + 1, base + 2, base + 3, base + 4, base + 5);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  geo.morphAttributes.position = [new THREE.Float32BufferAttribute(delta, 3)];
  geo.morphTargetsRelative = true;
  const leaves = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ name: 'leaves' }));
  leaves.name = 'mesh_1';
  leaves.updateMorphTargets();
  const sceneG = new THREE.Group();
  sceneG.add(leaves);
  const clip = new THREE.AnimationClip('MorphBake', 2, [
    new THREE.NumberKeyframeTrack('mesh_1.morphTargetInfluences', [0, 1, 2], [0, 1, 0]),
  ]);
  return { scene: sceneG, animations: [clip] };
}

test('árvores da cidade: GLB do projeto instanciado, animado (morph) e com cull por distância', async () => {
  noDom();
  const glb = morphTreesGLB();
  const orig = GLTFLoader.prototype.loadAsync;
  GLTFLoader.prototype.loadAsync = async () => glb;
  const scene = new THREE.Scene();
  const bodies = [];
  const physics = { addStaticCylinder: (r, h, p) => { const b = new CANNON.Body({ mass: 0 }); b.position.set(p.x, p.y, p.z); bodies.push(b); return b; } };
  const fm = new ForestManager({ scene, physics, obstacleMeshes: [], city: { getTerrainHeight: () => 0, getSurfaceHeight: () => 0.2 } });
  const spots = [];
  for (let i = 0; i < 30; i++) spots.push({ x: -300 + i * 20, z: 100 });
  fm.plantCityTrees(spots); // antes de carregar: fica pendente
  await until(() => fm.ready && fm._city);
  GLTFLoader.prototype.loadAsync = orig;

  assert.equal(fm._city.trees.length, 30);
  assert.ok(fm._morphTable, 'tabela de animação amostrada do clipe');
  const tab = fm._morphTable.table.values().next().value;
  assert.ok(Math.max(...tab) > 0.9, 'clipe amostrado (pico de influência ~1)');

  // cull: só as árvores a até 320 m da câmera são desenhadas
  fm.update(0.016, new THREE.Vector3(-300, 10, 100), false);
  const drawn = fm._city.variants.reduce((a, v) => a + v.slots.length, 0);
  const expected = spots.filter((s) => Math.hypot(s.x + 300, s.z - 100) <= 320).length;
  assert.equal(drawn, expected, 'cull por distância');
  fm.update(0.016, new THREE.Vector3(-300, 10, 100), true);
  assert.equal(fm._city.variants.reduce((a, v) => a + v.slots.length, 0), 30, 'editor mostra todas');

  // vento por instância no shader: fase por árvore + tabela do clipe em uniform
  fm.update(0.25, new THREE.Vector3(-300, 10, 100), true);
  const m = fm._city.variants.find((v) => v.slots.length).meshes[0];
  const ph = m.geometry.attributes.aWindPhase;
  assert.ok(ph && ph.isInstancedBufferAttribute, 'fase por instância');
  assert.ok(new Set(Array.from(ph.array.slice(0, m.count)).map((v) => v.toFixed(3))).size > 1, 'cada árvore balança num tempo diferente');
  assert.ok(fm._windU.value > 0.25, 'tempo do vento avança');
  const wu = m.material.userData.windUniforms;
  assert.ok(Math.max(...wu.uWind.value.map((v) => v.x)) > 0.9, 'tabela do clipe MorphBake no uniform');
  // o renderer do Three 0.160 lê object.morphTargetInfluences em toda malha com morph
  for (const v of fm._city.variants) for (const mesh of v.meshes) {
    if (mesh.userData.morphCount) assert.equal(mesh.morphTargetInfluences.length, mesh.userData.morphCount);
  }
  const fake = { vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: '', uniforms: {} };
  m.material.onBeforeCompile(fake);
  assert.ok(!/morphTargetInfluences\[ i \]/.test(fake.vertexShader), 'pesos vêm do vento, não do uniform global');
  assert.match(fake.vertexShader, /cityMorphW\[ i \]/);
  assert.match(fake.vertexShader, /attribute float aWindPhase/);

  // editor: clique resolve a árvore, mover reposiciona instância e física
  const t = fm._city.trees[0];
  const v = fm._city.variants[t.v];
  const slot = v.slots.indexOf(t);
  assert.equal(fm.resolvePick({ object: v.meshes[0], instanceId: slot }), t);
  t.setTransform({ x: t.x + 3 });
  assert.equal(t.body.position.x, t.x);
  fm.update(0.016, new THREE.Vector3(-300, 10, 100), true);
  const mm = new THREE.Matrix4(); v.meshes[0].getMatrixAt(v.slots.indexOf(t), mm);
  assert.ok(Math.abs(new THREE.Vector3().setFromMatrixPosition(mm).x - t.x) < 1e-6);
  assert.deepEqual(t.toOverride(), { id: t.id, x: Math.round(t.x * 10) / 10, z: t.z });
  const clone = fm.cloneEditable(t, 0, 0);
  assert.ok(clone && fm._city.trees.includes(clone));
  assert.equal(fm.splitEditable(t).parts[0], t, 'árvore individual não se separa');
});

// ===========================================================================
// NPCs: rede de calçadas, caminhada, fuga, queda
// ===========================================================================
test('NPCs: calçadas e faixas de pedestre, passeiam e fogem de arma/tiro', () => {
  noDom();
  const graph = buildSidewalkGraph();
  assert.ok(graph.length > 150, `nós de calçada: ${graph.length}`);
  for (const n of graph) {
    assert.ok(slabContains(n.x, n.z) && !isInStreet(n.x, n.z), 'nó sobre a calçada');
  }
  const crossings = graph.reduce((a, n) => a + n.edges.filter((e) => e.crossing).length, 0);
  assert.ok(crossings > 50, `travessias: ${crossings / 2}`);

  const { city } = makeCity(900);
  const npcs = new NPCSystem({ scene: new THREE.Scene(), city, count: 40, seed: 3 });
  assert.equal(npcs.npcs.length, 40);
  const start = npcs.npcs.map((n) => [n.x, n.z]);
  for (let i = 0; i < 300; i++) npcs.update(1 / 30, { playerPos: new THREE.Vector3(999, 0, 999) });
  const moved = npcs.npcs.filter((n, i) => Math.hypot(n.x - start[i][0], n.z - start[i][1]) > 2).length;
  assert.ok(moved > 25, `andaram: ${moved}`);
  // quem está na rua está atravessando numa faixa de pedestre (perto do cruzamento)
  const S = LAYOUT.S;
  for (const n of npcs.npcs.filter((p) => isInStreet(p.x, p.z))) {
    const kx = Math.round(n.x / S), kz = Math.round(n.z / S);
    const nearX = Math.abs(n.x - kx * S) < 14, nearZ = Math.abs(n.z - kz * S) < 14;
    assert.ok(nearX && nearZ, `pedestre na rua só na faixa (${n.x.toFixed(1)}, ${n.z.toFixed(1)})`);
  }

  // tiro: todos no raio fogem
  const a = npcs.npcs[0];
  npcs.reportThreat({ x: a.x + 5, z: a.z }, 40, 'gunshot');
  assert.equal(a.state, 'flee');
  const d0 = Math.hypot(a.x - (a.fleeFrom.x), a.z - a.fleeFrom.z);
  for (let i = 0; i < 90; i++) npcs.update(1 / 30, {});
  assert.ok(Math.hypot(a.x - a.fleeFrom.x, a.z - a.fleeFrom.z) > d0, 'afastou-se da ameaça');

  // arma sacada atrás das costas a 15 m: não vê, não foge
  const b = npcs.npcs.find((n) => n.state !== 'flee');
  b.state = 'idle'; b.stateT = 10;
  npcs.reportThreat({ x: b.x - Math.sin(b.yaw) * 15, z: b.z - Math.cos(b.yaw) * 15 }, 20, 'armed');
  assert.notEqual(b.state, 'flee', 'atrás das costas não percebe');
  npcs.reportThreat({ x: b.x + Math.sin(b.yaw) * 15, z: b.z + Math.cos(b.yaw) * 15 }, 20, 'armed');
  assert.equal(b.state, 'flee', 'vendo a arma, foge');

  // raycast + hit: cai e depois foge
  const c = npcs.npcs[5];
  c.state = 'idle'; c.stateT = 10; c.x = 600; c.z = 600; // isolado: o raio só pode acertar ele
  c.y = city.getSurfaceHeight(c.x, c.z);
  const origin = new THREE.Vector3(c.x, c.y + 1.3, c.z - 10);
  const h = npcs.raycast(origin, new THREE.Vector3(0, 0, 1), 50);
  assert.equal(h.npc, c);
  npcs.hit(c, origin);
  assert.equal(c.state, 'down');
  for (let i = 0; i < 300; i++) npcs.update(1 / 30, {});
  assert.notEqual(c.state, 'down', 'levanta depois de alguns segundos');
});

test('NPCs: corpo instanciado (6 draw calls) e poses', () => {
  noDom();
  const crowd = new HumanoidCrowd({ scene: new THREE.Scene(), capacity: 10 });
  assert.equal(crowd.meshes.length, 6);
  const i = crowd.add({ skin: 0xffffff, hair: 0, shirt: 0, pants: 0, shoes: 0, height: 1, longHair: false });
  crowd.write(i, { x: 1, y: 0, z: 2, yaw: 0, pose: poseFor('walk', 1, 1.4) });
  const m = new THREE.Matrix4(), p = new THREE.Vector3();
  crowd.head.getMatrixAt(i, m); p.setFromMatrixPosition(m);
  assert.ok(Math.abs(p.y - 1.67) < 0.1, `cabeça a ~1,67 m (${p.y.toFixed(2)})`);
  crowd.write(i, { x: 1, y: 0, z: 2, yaw: 0, pose: poseFor('down', 0) });
  crowd.head.getMatrixAt(i, m); p.setFromMatrixPosition(m);
  assert.ok(p.y < 0.5, 'caído: cabeça perto do chão');
  assert.ok(poseFor('flee', 0).armL < -2, 'fuga: braços para cima');
});

// ===========================================================================
// Armas: drops, pegar, atirar, NPC reage
// ===========================================================================
test('armas: 8 tipos, compra no ARSENAL, tiro fere (cabeça ×2,5) e mata, taco, granada em área, todos fogem', () => {
  noDom();
  memStorage();
  const { WEAPONS, WEAPON_SLOTS } = WeaponsMod;
  const { city, physicsWorld } = makeCity(900);
  const npcs = new NPCSystem({ scene: new THREE.Scene(), city, count: 10, seed: 9 });
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
  const player = { group: new THREE.Group(), body: null, model: null, animator: null };
  const weapons = new WeaponSystem({ scene: new THREE.Scene(), camera, player, physics: { world: physicsWorld }, city, npcs });
  assert.equal(WEAPON_SPAWNS.length, 0, 'nenhuma arma jogada no mapa (agora se compra)');
  assert.equal(weapons.pickups.length, 0);
  assert.ok(Object.keys(WEAPONS).length >= 8, 'pistola, revólver, SMG, fuzil, espingarda, sniper, taco, granada');
  assert.equal(WEAPON_SLOTS.length, 8, 'roda com 8 categorias');
  for (const [t, d] of Object.entries(WEAPONS)) assert.ok(d.price > 0 && WEAPON_SLOTS.some((s) => s.id === d.slot), t);

  // loja: compra, sem dinheiro, já tem, munição
  localStorage.setItem('game_money', '300');
  assert.equal(weapons.buy('fuzil').ok, false, 'sem dinheiro');
  assert.equal(weapons.buy('pistola').ok, true);
  assert.equal(localStorage.getItem('game_money'), '50');
  assert.equal(weapons.buy('pistola').ok, false, 'já tem a pistola');
  localStorage.setItem('game_money', '100');
  assert.equal(weapons.buy('pistola', 'municao').ok, true);
  assert.equal(weapons.inventory.pistola.reserve, WEAPONS.pistola.reserve + WEAPONS.pistola.mag * 2);
  assert.ok(weapons.equip('pistola') && weapons.drawn);

  // NPC à frente da câmera (praça aberta ao lado da rotatória)
  const target = npcs.npcs[0];
  target.state = 'idle'; target.stateT = 99;
  target.x = 63; target.z = 27;
  target.y = city.getSurfaceHeight(target.x, target.z);
  player.group.position.set(target.x, target.y, target.z - 6);
  camera.position.set(target.x, target.y + 1.25 * target.app.height, target.z - 9);
  camera.lookAt(target.x, target.y + 1.25 * target.app.height, target.z);
  camera.updateMatrixWorld();
  weapons.update(0.016, { playerPos: player.group.position, enabled: true }); // posiciona a arma na mão
  const other = npcs.npcs[1];
  other.x = target.x + 20; other.z = target.z; other.state = 'idle'; other.stateT = 99;
  weapons.aiming = true;
  weapons.fire();
  assert.equal(target.health.hp, 100 - WEAPONS.pistola.damage, 'tiro no corpo tira 34');
  assert.equal(target.state, 'flee', 'ferido foge');
  assert.equal(other.state, 'flee', 'quem ouviu o tiro foge');
  assert.equal(weapons.inventory.pistola.mag, WEAPONS.pistola.mag - 1);
  // tiro na cabeça: ×2,5 => morre e não "absorve" mais tiros
  camera.lookAt(target.x, target.y + 1.66 * target.app.height, target.z);
  camera.updateMatrixWorld();
  weapons.cooldown = 0;
  weapons.fire();
  assert.equal(target.state, 'dead', 'tiro na cabeça mata');
  assert.equal(npcs.kills, 1);
  assert.equal(npcs.raycast(camera.position, new THREE.Vector3(0, 0, 1), 50), null, 'corpo no chão não absorve tiros');
  // munição acaba -> recarrega
  weapons.inventory.pistola.mag = 0;
  weapons.fire();
  assert.ok(weapons.reloadT > 0);

  // taco: golpe à frente (1,5 m) derruba
  weapons.give('taco', { silent: true });
  weapons.equip('taco');
  const v = npcs.npcs[2];
  v.state = 'idle'; v.stateT = 99; v.x = target.x - 4; v.z = target.z - 4.5; v.y = city.getSurfaceHeight(v.x, v.z);
  player.group.position.set(v.x, v.y, v.z - 1.5); player.group.rotation.y = 0;
  weapons.cooldown = 0;
  weapons.fire();
  weapons.update(0.25, { playerPos: player.group.position, enabled: true });
  assert.equal(v.health.hp, 100 - WEAPONS.taco.damage, 'taco tira 45');
  assert.equal(v.state, 'down', 'golpe forte derruba');

  // granada: explosão fere em área
  const w = npcs.npcs[3];
  w.state = 'idle'; w.x = other.x; w.z = other.z + 2; w.y = city.getSurfaceHeight(w.x, w.z);
  const n = weapons.explode(new THREE.Vector3(other.x, other.y + 0.6, other.z), WEAPONS.granada.radius, WEAPONS.granada.damage);
  assert.ok(n >= 2, `explosão atingiu ${n}`);
  assert.equal(other.state, 'dead', 'no centro da explosão');
  assert.ok(w.health.hp < 100);
  // granada lançada: voa, quica e explode sozinha
  weapons.give('granada', { silent: true });
  const g = weapons.spawnGrenade(new THREE.Vector3(10, 3, 60), new THREE.Vector3(0, 2, 5), 0.5);
  for (let i = 0; i < 40; i++) weapons.update(1 / 30, { enabled: false });
  assert.ok(g.exploded && g.pos.z > 61, 'granada voou e explodiu');
});

test('roda de armas: câmera lenta, escolhe por ângulo e equipa ao soltar', () => {
  noDom();
  memStorage();
  const { city, physicsWorld } = makeCity(900);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
  const player = { group: new THREE.Group(), body: null, model: null, animator: null };
  const weapons = new WeaponSystem({ scene: new THREE.Scene(), camera, player, physics: { world: physicsWorld }, city });
  weapons.give('pistola', { silent: true }); weapons.give('revolver', { silent: true }); weapons.give('fuzil', { silent: true });
  weapons.openWheel();
  for (let i = 0; i < 30; i++) weapons.update(1 / 60, { realDt: 1 / 60, enabled: true });
  assert.ok(weapons.timeScale < 0.25, `mundo em câmera lenta (${weapons.timeScale.toFixed(2)})`);
  // categoria "fuzis" = índice 4 (sentido horário a partir do topo, 8 fatias)
  weapons.wheel.pickAngle(-Math.PI / 2 + 4 * (Math.PI * 2 / 8));
  weapons.closeWheel(true);
  assert.equal(weapons.current, 'fuzil');
  assert.ok(weapons.drawn);
  // pistolas: duas armas na mesma categoria, troca com cycle
  weapons.openWheel();
  weapons.wheel.pickAngle(-Math.PI / 2 + 2 * (Math.PI * 2 / 8));
  weapons.wheel.cycle(1);
  weapons.closeWheel(true);
  assert.equal(weapons.current, 'revolver');
  for (let i = 0; i < 60; i++) weapons.update(1 / 60, { realDt: 1 / 60, enabled: true });
  assert.ok(weapons.timeScale > 0.95, 'tempo volta ao normal');
  // categoria vazia não troca; desarmado guarda
  weapons.openWheel(); weapons.wheel.pickAngle(-Math.PI / 2 + 6 * (Math.PI * 2 / 8)); weapons.closeWheel(true);
  assert.equal(weapons.current, 'revolver');
  weapons.openWheel(); weapons.wheel.pickAngle(-Math.PI / 2); weapons.closeWheel(true);
  assert.equal(weapons.drawn, false, 'desarmado');
});

test('IK de 2 ossos: a mão chega ao alvo e o cotovelo vai para o lado do polo', async () => {
  const { solveTwoBoneIK } = await import('../src/player/WeaponPose.js');
  const root = new THREE.Group();
  const a = new THREE.Bone(); a.position.set(0, 1.4, 0); root.add(a);
  const b = new THREE.Bone(); b.position.set(-0.3, 0, 0); a.add(b);
  const c = new THREE.Bone(); c.position.set(-0.28, 0, 0); b.add(c);
  root.updateMatrixWorld(true);
  const target = new THREE.Vector3(-0.15, 1.25, 0.38);
  const pole = new THREE.Vector3(-0.5, 0.8, -0.2);
  solveTwoBoneIK(a, b, c, target, pole, 1);
  root.updateMatrixWorld(true);
  const pc = c.getWorldPosition(new THREE.Vector3());
  assert.ok(pc.distanceTo(target) < 1e-3, `mão a ${(pc.distanceTo(target) * 100).toFixed(2)} cm do alvo`);
  assert.ok(Math.abs(a.getWorldPosition(new THREE.Vector3()).distanceTo(b.getWorldPosition(new THREE.Vector3())) - 0.3) < 1e-6, 'ossos não esticam');
  // cotovelo do lado do polo (em relação à linha ombro→alvo)
  const pa = a.getWorldPosition(new THREE.Vector3()), pb = b.getWorldPosition(new THREE.Vector3());
  const axis = target.clone().sub(pa).normalize();
  const e = pb.clone().sub(pa); e.addScaledVector(axis, -e.dot(axis));
  const p = pole.clone().sub(pa); p.addScaledVector(axis, -p.dot(axis));
  assert.ok(e.dot(p) > 0, 'cotovelo aponta para o polo');
  // alvo longe demais: estica na direção dele sem quebrar
  const far = new THREE.Vector3(-3, 1.4, 2);
  solveTwoBoneIK(a, b, c, far, pole, 1);
  root.updateMatrixWorld(true);
  const dir = c.getWorldPosition(new THREE.Vector3()).sub(pa).normalize();
  assert.ok(dir.dot(far.clone().sub(pa).normalize()) > 0.999, 'aponta para o alvo distante');
});

test('pose da arma: mirando, a palma vai à empunhadura, o cano aponta para a mira e a mão esquerda apoia', async () => {
  const { WeaponPose } = await import('../src/player/WeaponPose.js');
  const { DEFAULT_WEAPON_POSES } = await import('../src/config/weaponPoses.js');
  const { buildProceduralWeapon } = await import('../src/world/WeaponModels.js');
  // esqueleto em T-pose (frente = +z, direita do personagem = -x), nomes do Mixamo
  const group = new THREE.Group();
  const model = new THREE.Group(); group.add(model);
  const bone = (name, parent, x, y, z) => { const b = new THREE.Bone(); b.name = `mixamorig:${name}`; b.position.set(x, y, z); parent.add(b); return b; };
  const hips = bone('Hips', model, 0, 1.0, 0);
  const spine = bone('Spine', hips, 0, 0.1, 0), spine1 = bone('Spine1', spine, 0, 0.12, 0), spine2 = bone('Spine2', spine1, 0, 0.14, 0);
  for (const [side, s] of [['Right', -1], ['Left', 1]]) {
    const sh = bone(`${side}Shoulder`, spine2, s * 0.06, 0.12, 0);
    const arm = bone(`${side}Arm`, sh, s * 0.12, 0, 0);
    const fore = bone(`${side}ForeArm`, arm, s * 0.28, 0, 0);
    const hand = bone(`${side}Hand`, fore, s * 0.26, 0, 0);
    bone(`${side}HandMiddle1`, hand, s * 0.09, 0, 0);
    bone(`${side}HandIndex1`, hand, s * 0.085, 0, 0.025);
    bone(`${side}HandPinky1`, hand, s * 0.075, 0, -0.03);
  }
  group.updateMatrixWorld(true);
  const bindPose = new Map();
  model.traverse((o) => { if (o.isBone) bindPose.set(o, o.quaternion.clone()); });
  const player = { group, model, animator: { bindPose } };
  const poses = JSON.parse(JSON.stringify(DEFAULT_WEAPON_POSES));
  const wp = new WeaponPose(player, poses);
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(-0.6, 1.75, -2.0);
  const aimPoint = new THREE.Vector3(-0.6, 1.45, 30);
  camera.lookAt(aimPoint); camera.updateMatrixWorld();
  const gun = buildProceduralWeapon('pistola');
  let res = null;
  for (let i = 0; i < 3; i++) res = wp.update({ type: 'pistola', model: gun, drawn: true, aiming: true, camera, aimPoint, dt: 1 });
  assert.ok(res && res.pos && res.quat, 'devolve a posição da arma');
  gun.position.copy(res.pos); gun.quaternion.copy(res.quat); gun.updateMatrixWorld(true);
  const b = wp.bones();
  group.updateMatrixWorld(true);
  const hq = b.rHand.getWorldQuaternion(new THREE.Quaternion());
  const palm = b.rHand.getWorldPosition(new THREE.Vector3()).add(wp.palmOffset('R', hq));
  assert.ok(palm.distanceTo(res.pos) < 0.02, `palma a ${(palm.distanceTo(res.pos) * 100).toFixed(1)} cm da empunhadura`);
  const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(res.quat);
  const want = aimPoint.clone().sub(res.pos).normalize();
  assert.ok(fwd.dot(want) > 0.995, 'cano aponta para a mira');
  assert.ok(res.pos.z > 0.25 && Math.abs(res.pos.y - b.rArm.getWorldPosition(new THREE.Vector3()).y) < 0.2, 'arma à frente, na altura do ombro');
  const lq = b.lHand.getWorldQuaternion(new THREE.Quaternion());
  const lpalm = b.lHand.getWorldPosition(new THREE.Vector3()).add(wp.palmOffset('L', lq));
  const fg = gun.localToWorld(gun.userData.foregrip.clone());
  assert.ok(lpalm.distanceTo(fg) < 0.03, `mão esquerda a ${(lpalm.distanceTo(fg) * 100).toFixed(1)} cm do apoio`);
  // calibração muda o resultado na hora
  poses.pistola.aim.hand[2] += 0.1;
  const res2 = wp.update({ type: 'pistola', model: gun, drawn: true, aiming: true, camera, aimPoint, dt: 1 });
  assert.ok(res2.pos.z > res.pos.z + 0.05, 'mão mais à frente após calibrar');
});

test('dano: vida, colete, regeneração, caixa (dragão), barras e chefe', async () => {
  const { Health, DamageSystem } = await import('../src/core/Combat.js');
  const h = new Health(200, { armor: 50, regenTo: 0.5, regenDelay: 2, regenRate: 10 });
  h.damage(100);
  assert.equal(h.armor, 0, 'colete absorve primeiro (70%)');
  assert.equal(h.hp, 150);
  h.damage(80);
  assert.equal(h.hp, 70);
  for (let i = 0; i < 40; i++) h.update(0.25);
  assert.equal(h.hp, 100, 'regenera até 50%');
  let died = false; h.onDeath = () => { died = true; };
  h.damage(500);
  assert.ok(!h.alive && died);
  const ds = new DamageSystem();
  const dragonHp = new Health(1200);
  const box = new THREE.Box3(new THREE.Vector3(-3, 0, 20), new THREE.Vector3(3, 4, 30));
  const t = ds.register({ id: 'dragao', label: 'Dragão', boss: true, health: dragonHp, box: () => box, position: () => new THREE.Vector3(0, 2, 25) });
  const hit = ds.raycast(new THREE.Vector3(0, 2, 0), new THREE.Vector3(0, 0, 1), 100);
  assert.equal(hit.target, t);
  assert.ok(Math.abs(hit.dist - 20) < 1e-6);
  ds.apply(hit, 190);
  assert.equal(dragonHp.hp, 1010);
  assert.equal(ds.explode(new THREE.Vector3(0, 2, 24), 8, 230), 1, 'explosão perto do dragão');
  assert.ok(dragonHp.hp < 1010);
});

test('criaturas: dragão desmaia e se recupera; cachorro e coelhos podem ser feridos', async () => {
  const { Dragon } = await import('../src/world/Dragon.js');
  const d = Object.create(Dragon.prototype);
  const { Health } = await import('../src/core/Combat.js');
  Object.assign(d, { health: new Health(1200), knockedOut: false, koT: 0, velocity: new THREE.Vector3(), isMounted: false,
    aiState: 'SKY_PATROL', group: new THREE.Group(), GROUND_LIMIT: 0.5, mixer: null, actions: {} });
  d.health.onDeath = () => d.knockOut();
  d.group.position.set(0, 30, 0);
  d.health.damage(2000);
  assert.ok(d.knockedOut, 'sem vida: desmaia');
  for (let i = 0; i < 200; i++) d._updateKnockedOut(0.05);
  assert.equal(d.group.position.y, 0.5, 'cai até o chão');
  for (let i = 0; i < 420; i++) d._updateKnockedOut(0.05);
  assert.ok(!d.knockedOut && d.health.hp === 1200, 'recupera a vida depois de 30 s');
  const { Dogs } = await import('../src/world/Dogs.js');
  const dogs = new Dogs({ scene: new THREE.Scene(), player: { group: new THREE.Group() } });
  dogs.activeCompanion = { model: new THREE.Group(), mixer: null };
  const dt = dogs.asDamageTarget();
  assert.ok(dt.enabled());
  dogs.health.damage(100);
  assert.ok(dogs._koT > 0, 'cachorro desacordado');
  const { Animals } = await import('../src/world/Animals.js');
  const an = Object.create(Animals.prototype);
  an.rabbits = [{ mesh: new THREE.Group(), body: null, tipo: 'normal', mixer: null }];
  an.rabbits[0].mesh.position.set(0, 0.3, 10);
  const at = an.asDamageTarget();
  const rh = at.raycast(new THREE.Vector3(0, 0.3, 0), new THREE.Vector3(0, 0, 1), 50);
  assert.ok(rh && rh.rabbit === an.rabbits[0]);
  an.damageRabbit(an.rabbits[0], 30);
  assert.ok(an.rabbits[0].dead, 'coelho morre com um tiro');
});

test('loja de armas ARSENAL: lote reservado, balcão abre o catálogo, compra pelo dinheiro do jogo', async () => {
  noDom();
  memStorage();
  const { GunShop, GUNSHOP_COUNTER_ZONE } = await import('../src/world/GunShop.js');
  const { city, physicsWorld } = makeCity(900);
  const s = LAYOUT.gunShop;
  for (const r of city._mapRects) {
    const overlap = Math.abs(r.x - s.x) < (r.w + s.w) / 2 && Math.abs(r.z - s.z) < (r.d + s.d) / 2;
    assert.ok(!overlap, `nenhum prédio gerado no lote do ARSENAL (${r.kind} em ${r.x},${r.z})`);
  }
  assert.ok(slabContains(s.x, s.z) && !isInStreet(s.x, s.z - s.d / 2 - 2), 'de frente para a calçada');
  const statics = [];
  const physics = { addStaticBox: (size, pos) => statics.push({ size, pos }) };
  const camera = new THREE.PerspectiveCamera();
  const weapons = new WeaponSystem({ scene: new THREE.Scene(), camera, player: { group: new THREE.Group() }, physics: { world: physicsWorld }, city });
  const shop = new GunShop({ scene: new THREE.Scene(), physics, city, weapons });
  assert.ok(statics.length >= 8, 'paredes e balcões com colisão');
  const doorX = s.x, doorZ = s.z - s.d / 2 + 0.15;
  for (const b of statics) {
    const inX = Math.abs(doorX - b.pos.x) < b.size.x / 2, inZ = Math.abs(doorZ - b.pos.z) < b.size.z / 2;
    assert.ok(!(inX && inZ && b.pos.y - b.size.y / 2 < 1), 'porta livre');
  }
  assert.ok(shop.stats.pieces > 150 && shop.stats.meshes <= 10, `${shop.stats.pieces} peças em ${shop.stats.meshes} malhas`);
  shop.update(new THREE.Vector3(s.x, 0, s.z - 20), 0.1);
  assert.equal(shop.shopActive, false);
  shop.update(new THREE.Vector3(s.x + GUNSHOP_COUNTER_ZONE.lx, 0, s.z + GUNSHOP_COUNTER_ZONE.lz), 0.1);
  assert.equal(shop.shopActive, true, 'no balcão abre');
  localStorage.setItem('game_money', '1000');
  assert.equal(shop.buy('submetralhadora').ok, true);
  assert.ok(weapons.inventory.submetralhadora);
  assert.equal(localStorage.getItem('game_money'), '100');
});

test('jogador: velocidades reais, nasce no chão, morte e retorno', async () => {
  const { CONFIG } = await import('../src/config.js');
  // Rodada 8: mais rápidos (caminhada rápida e sprint), mas ainda sem "voar" (antes eram 85 m/s)
  assert.ok(CONFIG.PLAYER_SPEED >= 2.2 && CONFIG.PLAYER_SPEED <= 3.2, `andar ${CONFIG.PLAYER_SPEED} m/s`);
  assert.ok(CONFIG.PLAYER_RUN_SPEED >= 6 && CONFIG.PLAYER_RUN_SPEED <= 8, `correr ${CONFIG.PLAYER_RUN_SPEED} m/s`);
  const { CharacterController } = await import('../src/player/CharacterController.js');
  const fake = { height: 1.75, body: new CANNON.Body({ mass: 70 }), group: new THREE.Group() };
  CharacterController.prototype.placeAt.call(fake, 3, 0.2, 4);
  assert.ok(Math.abs(fake.body.position.y - (0.2 + 1.75 / 2 + 0.02)) < 1e-9 && fake.group.position.y < 0.25, 'em pé no chão');
  const main = fs.readFileSync(path.join(here, '../src/main.js'), 'utf8');
  assert.match(main, /player\.placeAt\(SPAWN\.x, city\.getSurfaceHeight\(SPAWN\.x, SPAWN\.z\), SPAWN\.z\)/, 'main.js coloca o jogador no chão antes do cachorro nascer');
  assert.ok(main.indexOf('player.placeAt(') < main.indexOf('dogs.spawnCompanion('), 'antes do cachorro');
  assert.ok(!/new Collectibles\(/.test(main), 'memórias/cristais retirados');
  // morte: câmera lenta, cobra a taxa e volta ao ponto de retorno
  noDom(); memStorage();
  localStorage.setItem('game_money', '500');
  const { PlayerHealth, DEATH_FEE } = await import('../src/player/PlayerHealth.js');
  const pl = { group: new THREE.Group(), body: null, placeAt(x, y, z) { this.group.position.set(x, y, z); } };
  pl.group.position.set(50, 0, 50);
  const ph = new PlayerHealth({ player: pl, getRespawn: () => ({ x: 1, y: 0, z: 2 }) });
  ph.health.damage(500);
  assert.ok(ph.dead);
  for (let i = 0; i < 30; i++) ph.update(0.016, 0.1);
  assert.ok(ph.timeScale < 0.6, 'câmera lenta ao morrer');
  for (let i = 0; i < 20; i++) ph.update(0.016, 0.1);
  assert.ok(!ph.dead && ph.health.hp === ph.health.max, 'renasceu com vida cheia');
  assert.equal(pl.group.position.x, 1);
  assert.equal(localStorage.getItem('game_money'), String(500 - DEATH_FEE));
});

test('história: 5 atos do roteiro, missão atual, progresso e aba da pausa', async () => {
  noDom(); memStorage();
  const { StoryManager, ACTS, CAST, PLACES } = await import('../src/story/Story.js');
  assert.equal(ACTS.length, 5);
  assert.deepEqual(ACTS.map((a) => a.title), ['Batismo de Sangue', 'Febre do Asfalto', 'Maré Vermelha', 'Dia do Julgamento', 'Reis da Capital']);
  assert.ok(CAST.some((c) => c.name === 'General Kael') && CAST.some((c) => c.name === 'Dom Valério'));
  for (const m of ACTS.flatMap((a) => a.missions)) assert.ok(PLACES[m.place], `local de ${m.id}`);
  const mm = new Minimap({ player: { group: new THREE.Group() }, city: null });
  const st = new StoryManager({ minimap: mm });
  assert.equal(st.current().id, '1-1');
  assert.equal(st.status(st.current()), 'disponivel', 'a Reunião de Paz já é jogável (src/story/Missions.js)');
  assert.equal(st.status(ACTS[0].missions[2]), 'bloqueada');
  assert.ok(mm.pois.some((p) => p.id === 'historia' && p.getPos().x === PLACES.cafe.x), 'marcador da missão no radar');
  st.complete();
  assert.equal(st.current().id, '1-2');
  assert.equal(JSON.parse(localStorage.getItem('game_story')).done[0], '1-1', 'progresso salvo');
  assert.match(st.panelHTML(), /Batismo de Sangue/);
});

test('placa PARE: face reta (UV alinhado à posição) e texto dentro do octógono', () => {
  noDom();
  const { city } = makeCity(900);
  const geo = city.stopSignMeshes.face.geometry;
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  let maxY = -Infinity;
  for (let i = 0; i < pos.count; i++) maxY = Math.max(maxY, pos.getY(i));
  const top = [];
  for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getY(i) - maxY) < 1e-6) top.push(i);
  assert.equal(top.length, 2, 'lado reto em cima (octógono "de pé")');
  const cy = 2.3, R = 0.4;
  for (let i = 0; i < pos.count; i++) {
    assert.ok(Math.abs(uv.getX(i) - (pos.getX(i) / R + 1) / 2) < 1e-6 && Math.abs(uv.getY(i) - ((pos.getY(i) - cy) / R + 1) / 2) < 1e-6, 'UV sem rotação');
  }
  const cg = fs.readFileSync(path.join(here, '../src/world/CityGenerator.js'), 'utf8');
  assert.match(cg, /measureText\('PARE'\)\.width > maxW/, 'fonte ajustada para caber');
  assert.ok(!/rotateZ\(Math\.PI \/ 8\)/.test(cg), 'sem girar a face depois do UV');
});

// ===========================================================================
// GPS: rota pelas ruas
// ===========================================================================
test('GPS: rota pela grade de ruas e pela rotatória', () => {
  noDom();
  const g = new RoadGraph();
  assert.ok(g.nodes.length > 60 && g.edges.length > 100);
  const from = { x: 200, z: 130 }, to = { x: -230, z: -120 };
  const r = g.route(from, to);
  assert.ok(r.length >= Math.hypot(to.x - from.x, to.z - from.z), 'não atravessa quarteirões');
  assert.ok(r.length < 1400, `rota razoável (${r.length.toFixed(0)} m)`);
  // todos os pontos internos estão sobre ruas (ou no anel da rotatória)
  for (const [x, z] of r.points.slice(1, -1)) {
    const onRing = Math.abs(Math.hypot(x, z) - LAYOUT.ring.r) <= LAYOUT.ring.w / 2 + 0.5;
    assert.ok(isInStreet(x, z, 0.5) || onRing, `ponto na rua (${x.toFixed(1)}, ${z.toFixed(1)})`);
  }
  // ir de leste a oeste pela avenida passa pela rotatória
  const r2 = g.route({ x: 150, z: 0 }, { x: -150, z: 0 });
  assert.ok(r2.points.some(([x, z]) => Math.abs(Math.hypot(x, z) - LAYOUT.ring.r) < 1), 'contorna a rotatória');
  assert.ok(r2.length > 300 && r2.length < 400);

  const mm = new Minimap({ player: { group: new THREE.Group() }, city: null });
  mm.addPOI({ id: 'x', label: 'X', icon: 'X', getPos: () => ({ x: 10, z: 10 }) });
  mm.setWaypoint(-230, -120, 'Teste');
  mm.update(0.1, 0);
  assert.ok(mm.route && mm.route.points.length > 2);
  mm.player.group.position.set(-228, 0, -120);
  mm._routeT = 99;
  mm.update(0.1, 0);
  assert.equal(mm.waypoint, null, 'chegou: GPS limpa sozinho');
});

// ===========================================================================
// Loja de roupas de verdade
// ===========================================================================
test('loja: prédio no lote reservado, balcão abre o catálogo e a compra debita o dinheiro', () => {
  noDom();
  memStorage();
  const { city, physicsWorld } = makeCity(900);
  const statics = [];
  const physics = { addStaticBox: (size, pos) => statics.push({ size, pos }) };
  const shop = new Shop({ scene: new THREE.Scene(), physics, city });
  const s = LAYOUT.shop;
  assert.ok(slabContains(s.x, s.z), 'loja sobre o lote');
  assert.ok(statics.length >= 8, `colisões (paredes, balcão, araras): ${statics.length}`);
  // porta livre: nenhum corpo no vão da porta
  const doorX = s.x, doorZ = s.z - s.d / 2 + 0.15;
  for (const b of statics) {
    const inX = Math.abs(doorX - b.pos.x) < b.size.x / 2, inZ = Math.abs(doorZ - b.pos.z) < b.size.z / 2;
    assert.ok(!(inX && inZ && b.pos.y - b.size.y / 2 < 1), 'vão da porta sem colisão');
  }
  // decoração rica (centenas de peças) agrupada em poucas malhas (leve para a GPU)
  assert.ok(shop.stats.pieces > 600, `peças de decoração: ${shop.stats.pieces}`);
  assert.ok(shop.stats.meshes <= 10, `malhas agrupadas: ${shop.stats.meshes}`);
  let meshes = 0; shop.group.traverse((o) => { if (o.isMesh) meshes++; });
  assert.ok(meshes < 60, `draw calls da loja: ${meshes}`);
  assert.ok(shop.attendant && shop.attendant.userData.joints.head);
  // sem "tapete" roxo e com a marca nova
  const shopSrc = fs.readFileSync(path.join(here, '../src/world/Shop.js'), 'utf8');
  assert.ok(!/MODA DO REINO|rug|0x7c3aed/.test(shopSrc), 'sem o letreiro roxo antigo nem tapetes');
  assert.match(shopSrc, /SHOP_BRAND = 'AURA'/);

  // fora do balcão: fechado; no balcão: aberto
  shop.update(new THREE.Vector3(s.x, 0, s.z - 20), 0.1);
  assert.equal(shop.shopActive, false);
  shop.update(new THREE.Vector3(s.x + SHOP_COUNTER_ZONE.lx, 0, s.z + SHOP_COUNTER_ZONE.lz), 0.1);
  assert.equal(shop.shopActive, true);

  // compra
  localStorage.setItem('game_money', '200');
  assert.equal(shop.buy('rosa', 150), true);
  assert.equal(localStorage.getItem('game_money'), '50');
  assert.equal(shop.buy('rosa', 150), false, 'sem dinheiro não compra');
  assert.equal(localStorage.getItem('game_money'), '50');
});

test('FPS: média, mínimo e quadros lentos', () => {
  noDom();
  const f = new FPSCounter({});
  for (let i = 0; i < 20; i++) f.update(1 / 60);
  for (let i = 0; i < 5; i++) f.update(1 / 20);
  assert.ok(f.fps > 30 && f.fps < 60, `fps ${f.fps.toFixed(1)}`);
  assert.ok(f.lastMin <= 21 && f.slowPct > 10);
});

// ===========================================================================
// Rodada 5: PARE, gráficos, NPCs, radar em veículos, mapa da pausa, loading
// ===========================================================================
test('placas PARE: uma por linha de retenção, na calçada, à direita de quem chega, viradas para ele', () => {
  noDom();
  const { city } = makeCity(900);
  const spots = city.stopSignSpots();
  assert.ok(spots.length > 150, `placas: ${spots.length}`);
  assert.equal(city.stopSignCount, spots.length);
  assert.equal(city.stopSignMeshes.face.count, spots.length);
  const S = LAYOUT.S;
  for (const s of spots) {
    assert.ok(slabContains(s.x, s.z) && !isInStreet(s.x, s.z, 0.3), `placa na calçada (${s.x.toFixed(1)}, ${s.z.toFixed(1)})`);
    // a normal da face aponta para o lado de onde o carro vem (longe do cruzamento)
    const nx = Math.sin(s.ry), nz = Math.cos(s.ry);
    const cx = Math.round(s.x / S) * S, cz = Math.round(s.z / S) * S;
    assert.ok(nx * (s.x - cx) + nz * (s.z - cz) > 0, 'face voltada para quem chega');
    // mão direita: quem chega (andando contra a normal) vê a placa do lado direito
    const fx = -nx, fz = -nz;           // sentido de marcha
    const rx = -fz, rz = fx;            // direita do motorista
    assert.ok(rx * (s.x - cx) + rz * (s.z - cz) > 0, 'placa à direita');
  }
  // linha de retenção mais larga (0,60 m) no chão da cidade e nas avenidas
  const cg = fs.readFileSync(path.join(here, '../src/world/CityGenerator.js'), 'utf8');
  const rs = fs.readFileSync(path.join(here, '../src/world/RoadSystem.js'), 'utf8');
  assert.match(cg, /stopL = step\(4\.4, dd\) \* step\(dd, 5\.0\)/);
  assert.match(rs, /rdXStop = step\(4\.4, rdDd\) \* step\(rdDd, 5\.0\)/);
});

test('modos gráficos: presets, placa de vídeo, automático e aplicação nos sistemas', async () => {
  noDom();
  memStorage();
  const { GraphicsSettings, PRESETS, PRESET_ORDER, gpuTier, MAX_NPCS } = await import('../src/core/GraphicsSettings.js');
  assert.deepEqual(PRESET_ORDER, ['leve', 'medio', 'hard', 'ultra']);
  assert.equal(gpuTier('ANGLE (AMD, AMD Radeon RX 7600 (0x00007480) Direct3D11 vs_5_0 ps_5_0, D3D11)'), 'hard');
  assert.equal(gpuTier('ANGLE (NVIDIA, NVIDIA GeForce RTX 4090 Direct3D11)'), 'ultra');
  assert.equal(gpuTier('ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)'), 'leve');
  assert.equal(gpuTier('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)'), 'medio');
  assert.equal(gpuTier('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))'), 'leve');
  for (const id of PRESET_ORDER) {
    const p = PRESETS[id];
    assert.ok(p.npcCount <= MAX_NPCS && p.lampLights <= 6 && p.treeDist > 0 && p.far > 0, id);
  }
  // cada nível é mais pesado que o anterior
  for (let i = 1; i < PRESET_ORDER.length; i++) {
    const a = PRESETS[PRESET_ORDER[i - 1]], b = PRESETS[PRESET_ORDER[i]];
    assert.ok(b.pixelRatio >= a.pixelRatio && b.npcCount > a.npcCount && b.treeDist > a.treeDist && b.lampLights >= a.lampLights);
  }

  const { city } = makeCity(900);
  const npcs = new NPCSystem({ scene: new THREE.Scene(), city, count: MAX_NPCS });
  const forest = {};
  const camera = new THREE.PerspectiveCamera();
  const renderer = { shadowMap: { enabled: true, type: 0 }, setPixelRatio(v) { this.pr = v; }, setSize() {}, getContext: () => null };
  const sun = new THREE.DirectionalLight();
  const water = { uniforms: { uQuality: { value: 1 } }, params: { quality: 'Alta' } };
  const g = new GraphicsSettings({ renderer, camera, scene: new THREE.Scene(), dayNight: { dirLight: sun }, city, forest, npcs, water });
  assert.equal(g.mode, 'auto');

  g.setMode('leve');
  assert.equal(renderer.shadowMap.enabled, false, 'Leve: sem sombras');
  assert.equal(city._lampLights.filter((l) => l.visible).length, 0, 'Leve: sem luz real nos postes');
  assert.equal(npcs.active.length, PRESETS.leve.npcCount);
  assert.equal(forest.cityTreeDrawDist, PRESETS.leve.treeDist);
  assert.equal(water.uniforms.uQuality.value, 0);
  assert.equal(camera.far, PRESETS.leve.far);
  assert.equal(JSON.parse(localStorage.getItem('game_graphics')).mode, 'leve', 'escolha salva');

  g.setMode('ultra');
  assert.equal(renderer.shadowMap.enabled, true);
  assert.equal(sun.shadow.mapSize.x, 4096);
  assert.equal(city._lampLights.filter((l) => l.visible).length, 6);
  assert.equal(npcs.active.length, MAX_NPCS);
  assert.equal(water.uniforms.uQuality.value, 1);

  // automático: começa pela placa e desce com FPS baixo, sobe com FPS alto
  g.setMode('auto');
  g.apply('hard', { silent: true });
  g._grace = 0;
  for (let i = 0; i < 5 * 15; i++) g.update(1 / 15, true); // 15 FPS por 5 s
  assert.equal(g.current, 'medio', 'FPS baixo: desce um nível');
  g._grace = 0;
  for (let i = 0; i < 13 * 120; i++) g.update(1 / 120, true); // 120 FPS por 13 s
  assert.equal(g.current, 'hard', 'FPS alto: sobe um nível');
  const before = g.current;
  g.update(1, false);
  assert.equal(g.current, before, 'pausado/menu: não mexe');
});

test('NPCs: mais pedestres, ativos pelo modo gráfico e LOD por distância', () => {
  noDom();
  const { city } = makeCity(900);
  const npcs = new NPCSystem({ scene: new THREE.Scene(), city, count: 170 });
  assert.equal(npcs.npcs.length, 170, 'cria 170 (Ultra)');
  npcs.setActiveCount(90);
  assert.equal(npcs.active.length, 90);
  npcs.drawDist = 100;
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 2, 0);
  npcs.update(0.05, { camera, playerPos: new THREE.Vector3(0, 0, 0), hour: 12 });
  const far = npcs.npcs.filter((n) => !n.inactive && n._far);
  const near = npcs.npcs.filter((n) => !n.inactive && !n._far);
  assert.ok(far.length > 0 && near.length > 0, `perto ${near.length} / longe ${far.length}`);
  for (const n of far) assert.equal(npcs.renderer._vis[n.slot], false, 'longe: escondido');
  for (const n of near) assert.equal(npcs.renderer._vis[n.slot], true, 'perto: visível');
  for (const n of npcs.npcs.filter((p) => p.inactive)) assert.equal(npcs.renderer._vis[n.slot], false, 'inativo: escondido');
  // inativos não reagem e não são atingidos
  const idle = npcs.npcs.find((n) => n.inactive);
  npcs.reportThreat({ x: idle.x, z: idle.z }, 50, 'gunshot');
  assert.notEqual(idle.state, 'flee');
  // longe continua andando (em ritmo reduzido)
  const f = far[0], x0 = f.x, z0 = f.z;
  for (let i = 0; i < 40; i++) npcs.update(0.05, { camera, hour: 12 });
  assert.ok(Math.hypot(f.x - x0, f.z - z0) > 0.05 || f.state !== 'walk', 'longe ainda se move');
});

test('radar acompanha a moto/dragão e o mapa da pausa traça a rota', () => {
  noDom();
  const player = { group: new THREE.Group() };
  const moto = new THREE.Group();
  const mm = new Minimap({ player, city: null });
  let riding = false;
  mm.getTarget = () => (riding ? moto : player.group);
  player.group.position.set(10, 0, 10);
  mm.update(0.1, 0);
  assert.equal(mm._lastPos.x, 10);
  riding = true;
  moto.position.set(100, 0, 0);
  mm.update(0.1, 0);
  moto.position.set(100, 0, 20);  // andando para +z
  mm.update(0.1, 0);
  assert.equal(mm._lastPos.z, 20, 'radar segue a moto');
  assert.ok(Math.abs(mm._heading - 0) < 1e-6, 'rumo pelo movimento (+z)');
  moto.position.set(80, 0, 20);   // andando para -x
  mm.update(0.1, 0);
  assert.ok(Math.abs(mm._heading + Math.PI / 2) < 1e-6);

  // mapa "da pausa": view sem DOM, destino marcado com o jogo parado já calcula a rota
  const view = mm.attachView({ width: 600, height: 600 }, null, () => true);
  mm.centerView(view, 3);
  assert.equal(view.cx, 80);
  mm.setWaypoint(-230, -120, 'Lago');
  mm.route = null;
  mm.renderViews(0.016);
  assert.ok(mm.route && mm.route.points.length > 2, 'rota pela rua calculada na pausa');
});

test('tela de carregamento: progresso real (arquivos + bytes), monotônico, termina em 100%', async () => {
  noDom();
  const { LoadingScreen } = await import('../src/ui/LoadingScreen.js');
  const manager = new THREE.LoadingManager();
  const ls = new LoadingScreen({ manager });
  manager.itemStart('a.glb'); manager.itemStart('b.glb');
  ls.files.set('a.glb', { loaded: 50, total: 100 });
  ls.files.set('b.glb', { loaded: 0, total: 300 });
  assert.equal(Math.round(ls.progress()), 25, '0 prontos + metade de um = 25%');
  manager.itemEnd('a.glb');
  ls.files.get('a.glb').loaded = 100;
  ls.files.get('b.glb').loaded = 150;
  assert.equal(Math.round(ls.progress()), 75);
  assert.deepEqual(ls.bytes(), { loaded: 250, total: 400 });
  manager.itemStart('c.png'); // arquivo novo entra na fila: a barra não volta
  assert.ok(ls.progress() >= 75, 'nunca volta para trás');
  let done = false;
  ls.whenDone(() => { done = true; });
  manager.itemEnd('b.glb'); manager.itemEnd('c.png');
  await new Promise((r) => setTimeout(r, 900));
  assert.equal(ls.progress(), 100);
  assert.equal(done, true, 'avisa o menu quando termina');
});

// ===========================================================================
// Fase 3 — veículos (trânsito, colisão, entrar/roubar/sair, dano)
// ===========================================================================
const { VehicleSystem } = await import('../src/world/vehicles/VehicleSystem.js');
const { LaneGraph } = await import('../src/world/vehicles/LaneGraph.js');
const { DamageSystem: DamageSys } = await import('../src/core/Combat.js');

const stubPlayer = (x = 0, z = 0, world = null) => {
  const body = world ? new CANNON.Body({ mass: 70 }) : null;
  if (body) { body.addShape(new CANNON.Sphere(0.45)); body.position.set(x, 0.9, z); world.addBody(body); }
  const p = {
    group: new THREE.Group(), body, ready: true, height: 1.75, model: null, animator: null, _input: [0, 0, 0],
    setInput(f, r, cy) { this._input = [f, r, cy]; },
    placeAt(px, py, pz) { this.group.position.set(px, py, pz); if (body) body.position.set(px, py + 0.9, pz); },
    triggerFall() { this.fell = true; },
  };
  p.group.position.set(x, 0, z);
  return p;
};

test('trânsito: faixas na mão direita, todas ligadas, dentro das ruas; rotatória anti-horária', () => {
  const G = new LaneGraph();
  assert.ok(G.roadLanes.length > 200 && G.nodes.size > 60, `${G.roadLanes.length} faixas, ${G.nodes.size} cruzamentos`);
  for (const l of G.lanes) assert.ok(l.next.length > 0, `faixa ${l.id} (${l.kind}) sem saída`);
  for (const l of G.roadLanes) for (const p of l.pts) assert.ok(isInStreet(p[0], p[1]), `ponta fora da rua ${p}`);
  // mão direita: na avenida leste (z = 0), quem vai para leste fica em z > 0 e quem vai para oeste em z < 0
  const east = G.roadLanes.find((l) => l.streetK === 0 && Math.abs(l.pts[0][1]) < 6 && l.dir[0] > 0.9 && l.pts[0][0] > 50);
  const west = G.roadLanes.find((l) => l.streetK === 0 && Math.abs(l.pts[0][1]) < 6 && l.dir[0] < -0.9 && l.pts[0][0] > 50);
  assert.ok(east.pts[0][1] > 0 && west.pts[0][1] < 0, 'mão direita');
  assert.equal(east.lanesPerDir, 2, 'avenida: 2 faixas por sentido');
  // anel: ângulo diminui ao longo da faixa (anti-horário visto de cima, com o norte em -z)
  for (const arc of [...G.ringArcs.XE, ...G.ringArcs.EX]) {
    const a0 = Math.atan2(arc.pts[0][1], arc.pts[0][0]), a1 = Math.atan2(arc.pts[1][1], arc.pts[1][0]);
    assert.ok(Math.sin(a1 - a0) < 0, 'sentido do anel');
  }
  assert.equal(G.roadLanes.filter((l) => l.yieldAtEnd).length, 8, '4 avenidas x 2 faixas dão a preferência no anel');
  assert.ok(G.roadLanes.filter((l) => l.stopAtEnd).length > 200, 'PARE em todas as aproximações da grade');
  assert.ok(G.parking.length > 100, 'vagas junto ao meio-fio');
});

test('trânsito: motoristas NPC rodam pela cidade sem sair da rua nem entrar em prédios', () => {
  const { physicsWorld, city, scene } = makeCity();
  const player = stubPlayer(0, 60);
  const vs = new VehicleSystem({ scene, physics: { world: physicsWorld }, city, player });
  vs.setDensity(18, 8);
  let off = 0, inside = 0;
  for (let f = 0; f < 30 * 40; f++) {
    vs.update(1 / 30, { hour: 12, playing: true });
    if (f % 15) continue;
    for (const v of vs.vehicles) {
      if (!v.active || v.role !== 'traffic') continue;
      if (!isInStreet(v.x, v.z, 1.5) && Math.hypot(v.x, v.z) > 50) off++;
      vs.obstacles.query(v.x - 0.5, v.z - 0.5, v.x + 0.5, v.z + 0.5, (it) => {
        if (it.kind !== 'box') return;
        const dx = v.x - it.x, dz = v.z - it.z, lx = dx * it.c - dz * it.s, lz = dx * it.s + dz * it.c;
        if (Math.abs(lx) < it.hx - 0.4 && Math.abs(lz) < it.hz - 0.4 && it.y1 > v.y + 0.5) inside++;
      });
    }
  }
  const tr = vs.vehicles.filter((v) => v.active && v.role === 'traffic');
  assert.equal(tr.length, 18, 'bolha de trânsito cheia');
  assert.ok(vs.vehicles.filter((v) => v.active && v.role === 'parked').length >= 6, 'estacionados');
  assert.ok(vs.obstacles.items.length > 300, `obstáculos fixos: ${vs.obstacles.items.length}`);
  assert.equal(off, 0, 'ninguém fora da rua');
  assert.equal(inside, 0, 'ninguém dentro de prédio');
  const avg = tr.reduce((s, v) => s + Math.abs(v.speed), 0) / tr.length;
  assert.ok(avg > 2, `andando (${avg.toFixed(1)} m/s)`);
  assert.ok(tr.every((v) => v.driver && v.driver.app), 'todos com motorista');
  // até 6 partes por TIPO (8 tipos com o helicóptero), não importa quantos veículos
  assert.ok(vs.renderer.drawCalls <= 6 * Object.keys(vs.types).length, `instancing: ${vs.renderer.drawCalls} malhas para ${vs.vehicles.length} veículos`);
});

test('PARE: o carro para na linha de retenção e depois atravessa o cruzamento', () => {
  const scene = new THREE.Scene();
  const player = stubPlayer(0, 0);
  const vs = new VehicleSystem({ scene, physics: { world: new CANNON.World() }, city: null, player });
  vs.setDensity(0, 0);
  const lane = vs.graph.roadLanes.find((l) => l.stopAtEnd && l.streetK !== 0 && l.len > 50 && Math.abs(l.pts[0][0]) < 200 && Math.abs(l.pts[0][1]) < 200);
  player.group.position.set(lane.pts[1][0] + 40, 0, lane.pts[1][1] + 40);
  const v = vs.spawn('sedan', 0, 0, 0, { role: 'traffic', driver: true });
  vs.ai.place(v, lane, lane.len - 32, 9);
  let minNearLine = Infinity, crossed = false;
  for (let f = 0; f < 30 * 14 && !crossed; f++) {
    vs.update(1 / 30, { playing: true });
    if (v.ai.lane === lane) {
      const dStop = lane.len - v.ai.s - v.T.L / 2;
      if (dStop < 2) minNearLine = Math.min(minNearLine, Math.abs(v.speed));
    } else if (v.ai.lane.kind === 'conn' || v.ai.lane !== lane) crossed = true;
  }
  assert.ok(minNearLine < 0.5, `parou na linha (vel. mínima ${minNearLine.toFixed(2)} m/s)`);
  assert.ok(crossed, 'depois atravessou');
});

test('colisão: carro bate no muro e para antes dele; carros batendo trocam impulso', () => {
  const world = new CANNON.World();
  const wall = new CANNON.Body({ mass: 0 });
  wall.addShape(new CANNON.Box(new CANNON.Vec3(5, 3, 0.5)));
  wall.position.set(0, 3, 20);
  world.addBody(wall);
  const vs = new VehicleSystem({ scene: new THREE.Scene(), physics: { world }, city: null, player: stubPlayer(0, 0) });
  vs.setDensity(0, 0);
  const v = vs.spawn('sedan', 0, 10, 0, { role: 'free' });
  v.speed = 18;
  for (let f = 0; f < 60; f++) vs.update(1 / 30, {});
  assert.ok(v.z + v.T.L / 2 <= 19.5 + 0.05, `não atravessou o muro (frente em z=${(v.z + v.T.L / 2).toFixed(2)})`);
  assert.ok(Math.abs(v.speed) < 6, 'perdeu a velocidade');
  assert.ok(v.health.hp < v.health.max, 'amassou (dano de batida)');
  // frontal entre dois carros: ninguém fica sobreposto e a velocidade cai
  const a = vs.spawn('sedan', -20, -10, Math.PI / 2, { role: 'free' });
  const b = vs.spawn('hatch', -8, -10, -Math.PI / 2, { role: 'free' });
  a.speed = 10; b.speed = 10;
  for (let f = 0; f < 45; f++) vs.update(1 / 30, {});
  assert.ok(Math.abs(a.x - b.x) >= (a.T.L + b.T.L) / 2 - 0.15, 'sem sobreposição');
  assert.ok(Math.abs(a.speed) < 6 && Math.abs(b.speed) < 6, 'impulso trocado');
  assert.ok(vs.stats.crashes >= 3);
});

test('entrar, ROUBAR (motorista vai para a calçada) e sair do carro, sem teleporte', () => {
  const world = new CANNON.World();
  const player = stubPlayer(0, 0, world);
  const adopted = [];
  const npcs = { npcs: [], adopt: (app, x, z, yaw, o) => { adopted.push({ x, z, state: o.state }); return {}; }, reportThreat() {}, damageNPC() {} };
  const vs = new VehicleSystem({ scene: new THREE.Scene(), physics: { world }, city: null, player, npcs, orbitCamera: { yaw: 0, pitch: 0.3, distance: 8 } });
  vs.setDensity(0, 0);
  const v = vs.spawn('sedan', 0, 0, 0, { role: 'traffic', driver: true });
  // faixa perto do jogador (longe demais a "bolha" do trânsito recolhe o carro)
  const lane = vs.graph.roadLanes.find((l) => l.len > 40 && Math.hypot(l.pts[0][0], l.pts[0][1]) < 160);
  vs.ai.place(v, lane, 20, 0);
  player.placeAt(v.x + 3, 0, v.z + 3);
  vs.update(1 / 30, {});
  // jogador do lado do motorista, 1,2 m para fora e 1,5 m para a frente da porta
  const start = new THREE.Vector3(v.T.entry[0] + 1.2, 0, v.T.entry[2] + 1.5).applyMatrix4(v.matrix);
  player.placeAt(start.x, 0, start.z);
  assert.equal(vs.handleUse({}), true, 'E perto do carro');
  assert.equal(vs.state, 'entering');
  const path = [];
  for (let f = 0; f < 30 * 7 && vs.state !== 'driving'; f++) {
    // (o próprio VehicleSystem leva o personagem até a porta: não depende da física nem do FPS)
    vs.update(1 / 30, {});
    path.push(player.group.position.clone());
  }
  assert.equal(vs.state, 'driving', 'sentou e fechou a porta');
  assert.equal(adopted.length, 1, 'o motorista foi puxado para fora');
  assert.equal(adopted[0].state, 'down');
  assert.equal(v.driver, 'player');
  assert.equal(player.body.collisionFilterMask, 0, 'corpo do jogador não colide dentro do carro');
  let maxStep = 0;
  for (let i = 1; i < path.length; i++) maxStep = Math.max(maxStep, path[i].distanceTo(path[i - 1]));
  assert.ok(maxStep < 0.35, `sem teleporte (maior passo ${maxStep.toFixed(2)} m)`);
  // sair
  assert.equal(vs.handleUse({}), true);
  for (let f = 0; f < 30 * 5 && vs.state !== 'foot'; f++) vs.update(1 / 30, {});
  assert.equal(vs.state, 'foot');
  assert.equal(v.driver, null);
  assert.equal(player.body.collisionFilterMask, -1, 'colisão restaurada');
  const exitP = vs._entryWorld(v, new THREE.Vector3());
  assert.ok(Math.hypot(player.group.position.x - exitP.x, player.group.position.z - exitP.z) < 0.6, 'desceu ao lado da porta');
  assert.equal(vs.stats.jacked, 1);
});

test('tiro no carro: dano, explosão em cadeia, carro queimado; pedestre adotado sem criar ninguém', () => {
  const vs = new VehicleSystem({ scene: new THREE.Scene(), physics: { world: new CANNON.World() }, city: null, player: stubPlayer(0, 0) });
  vs.setDensity(0, 0);
  const dmg = new DamageSys();
  dmg.register(vs.asDamageTarget());
  const v = vs.spawn('sedan', 0, 10, 0, { role: 'parked' });
  const v2 = vs.spawn('hatch', 2.6, 10, 0, { role: 'parked' });
  vs.update(1 / 30, {});
  const hit = dmg.raycast(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), 60);
  assert.ok(hit && hit.target.id === 'veiculos' && hit.vehicle === v, 'raio acerta o carro');
  dmg.apply(hit, 400, { weapon: 'fuzil' });
  assert.equal(v.health.hp, 600);
  let booms = 0;
  vs.onExplode = (pos, r, d) => { booms++; dmg.explode(pos, r, d); };
  dmg.apply(hit, 700, { weapon: 'fuzil' });
  assert.ok(v.burnt && booms >= 1, 'explodiu');
  assert.ok(v2.health.hp < v2.health.max, 'explosão atingiu o carro ao lado');
  // queimado some quando ninguém vê e o fogo apaga
  v.burnT = 0;
  vs.player.group.position.set(0, 0, 200);
  vs._bubbleT = 0;
  vs.update(1 / 30, {});
  assert.equal(v.active, false, 'carcaça recolhida');

  const { city } = makeCity();
  const npcs = new NPCSystem({ scene: new THREE.Scene(), city, count: 8 });
  const n0 = npcs.npcs.length;
  const n = npcs.adopt({ shirt: 0xff0000 }, 5, 6, 0, { state: 'down' });
  assert.equal(npcs.npcs.length, n0, 'ninguém criado');
  assert.ok(n && n.state === 'down' && n.x === 5 && n.z === 6 && n.app.shirt === 0xff0000);
});

// ===========================================================================
// Fase 3 — conversas com 2 respostas, inimigos/gangues e missões do Ato I
// ===========================================================================
const { Dialogue } = await import('../src/ui/Dialogue.js');
const { Conversations, TALKS, ARMED_TALK } = await import('../src/story/Conversations.js');
const { Enemies, TURFS } = await import('../src/world/Enemies.js');

test('conversa: legenda + 2 respostas opostas com consequências (gentil, grosso, assalto)', async () => {
  noDom();
  const dlg = new Dialogue();
  dlg.speed = 400;
  const money = [];
  const flee = [];
  const npcs = { _startFlee: (n) => flee.push(n.id), reportThreat() {}, _pickNext() {}, _say() {} };
  const conv = new Conversations({ dialogue: dlg, npcs, getPlayerPos: () => ({ x: 0, z: 0 }), onMoney: (n) => money.push(n), rand: () => 0.99 });
  // cada conversa do roteiro tem uma resposta de cada jeito, com texto e reação
  for (const list of Object.values(TALKS)) for (const s of list) {
    assert.ok(s.line && s.a.text && s.b.text && s.a.reply && s.b.reply && s.a.tone !== s.b.tone);
  }
  const n = { id: 1, name: 'Vera', persona: { id: 'aposentado' }, x: 1, z: 1, state: 'walk', mood: 0.5 };
  setTimeout(() => dlg.pick(1), 20);                 // responde do jeito GROSSO
  const r1 = await conv.talkTo(n);
  assert.equal(r1.choice, 1);
  assert.equal(r1.effect, 'offended');
  assert.ok(n.mood < 0.5 && n.state === 'walk', 'ofendido, vai embora');
  setTimeout(() => dlg.pick(0), 20);                 // agora GENTIL (a 2ª conversa do aposentado dá dinheiro)
  const r2 = await conv.talkTo({ ...n, id: 2 });
  assert.equal(r2.effect, 'money:40');
  assert.deepEqual(money, [40]);
  // com arma na mão: acalmar x assaltar
  conv.isArmed = () => true;
  assert.equal(conv.scriptFor(n), ARMED_TALK);
  setTimeout(() => dlg.pick(1), 20);
  const r3 = await conv.talkTo({ ...n, id: 3 });
  assert.equal(r3.effect, 'rob');
  assert.ok(money[1] >= 15 && flee.includes(3), 'entregou a carteira e fugiu');
  assert.equal(dlg.isOpen, false, 'fecha no fim');
  // sem resposta: o tempo acaba e vale a primeira opção
  conv.isArmed = () => false;
  const r4 = await conv.talkTo({ ...n, id: 4 });
  assert.equal(r4.choice, 0);
});

test('inimigos: atiram só com linha de visão, gangue fica hostil ao ser provocada, morrem e somem', async () => {
  noDom();
  const world = new CANNON.World();
  const player = stubPlayer(0, 0, world);
  const damage = new DamageSys();
  const { PlayerHealth } = await import('../src/player/PlayerHealth.js');
  memStorage();
  const ph = new PlayerHealth({ player, damage });
  const shots = [];
  const weapons = { fxShot: (a, b) => shots.push([a.clone(), b.clone()]) };
  const en = new Enemies({ scene: new THREE.Scene(), physics: { world }, weapons, player, damage });
  en.playerTarget = ph.target;
  damage.register(en.asDamageTarget());
  assert.equal(TURFS.length >= 2, true, 'territórios de gangue');
  const m = en.spawn('mercenario', 0, 14, Math.PI, { hostile: true, tag: 't' });
  for (let i = 0; i < 30 * 6; i++) en.update(1 / 30, { playerPos: player.group.position });
  assert.ok(shots.length > 5, `atirou (${shots.length})`);
  assert.ok(ph.health.hp < ph.health.max, `acertou o jogador (vida ${ph.health.hp.toFixed(0)})`);
  // parede entre os dois: para de acertar
  const wall = new CANNON.Body({ mass: 0 });
  wall.addShape(new CANNON.Box(new CANNON.Vec3(30, 4, 0.4)));
  wall.position.set(0, 2, 5);
  world.addBody(wall);
  ph.health.reset();
  m.losT = 0; // a linha de visão é refeita a cada ~0,2 s; aqui força refazer já
  const before = shots.length;
  for (let i = 0; i < 30 * 5; i++) en.update(1 / 30, { playerPos: player.group.position });
  assert.equal(ph.health.hp, ph.health.max, 'sem linha de visão não acerta');
  assert.equal(shots.length, before, 'nem atira através da parede');
  world.removeBody(wall); // (corpo da física do teste; nada do mundo 3D é removido)
  // gangue neutra: mirar nela por um tempo deixa o grupo todo hostil
  const g = en.spawnGroup('vandalos', 8, -6, 3, { tag: 'g' });
  assert.ok(g.members.every((e) => !e.hostile));
  const aimFrom = new THREE.Vector3(0, 1.6, 0);
  const aimDir = new THREE.Vector3(g.leader.x, g.leader.y + 1.2, g.leader.z).sub(aimFrom).normalize();
  for (let i = 0; i < 30; i++) en.update(1 / 30, { playerPos: player.group.position, aiming: true, aimDir, aimFrom });
  assert.ok(g.members.every((e) => e.hostile), 'grupo inteiro hostil');
  assert.ok(en.blips().length >= 4, 'pontos vermelhos no radar');
  // tiro na cabeça do mercenário: morre (colete absorve parte), conta a morte
  const hit = damage.raycast(new THREE.Vector3(m.x, m.y + 1.66 * m.app.height, m.z - 5), new THREE.Vector3(0, 0, 1), 20);
  assert.ok(hit && hit.enemy === m && hit.part === 'cabeca');
  for (let k = 0; k < 6 && m.state !== 'dead'; k++) damage.apply(hit, 60, { weapon: 'pistola' });
  assert.equal(m.state, 'dead');
  assert.equal(en.kills, 1);
  assert.equal(en.aliveCount('t'), 0);
});

test('missões do Ato I: Reunião de Paz (sentar, 1ª pessoa, 2 respostas) e Massacre da Praça (SUVs, mercenários, fuga)', async () => {
  noDom();
  memStorage();
  const { MissionDirector } = await import('../src/story/Missions.js');
  const { StoryManager } = await import('../src/story/Story.js');
  const { Cafe, PLAYER_STOOL } = await import('../src/world/Cafe.js');
  const world = new CANNON.World();
  const player = stubPlayer(PLAYER_STOOL.x, PLAYER_STOOL.z - 0.8, world);
  const damage = new DamageSys();
  const vehicles = new VehicleSystem({ scene: new THREE.Scene(), physics: { world }, city: null, player });
  vehicles.setDensity(0, 0);
  const en = new Enemies({ scene: new THREE.Scene(), physics: null, player, damage, vehicles });
  damage.register(en.asDamageTarget());
  const story = new StoryManager({});
  story.state = { mission: '1-1', done: [] };
  const dlg = new Dialogue();
  dlg.speed = 400;
  const cafe = new Cafe({ scene: new THREE.Scene(), physics: null, city: null });
  const moto = { isMounted: false, group: new THREE.Group(), getGroundHeight: () => 0 };
  const given = [];
  const weapons = { drawn: false, give: (t) => given.push(t), addAmmo() {}, equip() {} };
  let reward = 0;
  const md = new MissionDirector({ story, dialogue: dlg, cafe, enemies: en, vehicles, weapons, player, moto, seat: vehicles.seat, onReward: (n) => { reward = n; } });
  md.speed = 50;
  assert.equal(story.status(story.current()), 'disponivel', '1-1 jogável');
  assert.equal(md.tryStart(), true, 'E na mesa de xadrez');
  // espera a conversa (as respostas acabam no tempo e valem a 1ª opção)
  for (let i = 0; i < 400 && md.active !== '1-2'; i++) { md.update(1 / 30, 1 / 30); await new Promise((r) => setTimeout(r, 5)); }
  assert.ok(story.state.done.includes('1-1'), 'reunião concluída');
  assert.equal(md.active, '1-2');
  assert.equal(md.choices.valerio0, 'a');
  assert.equal(md.suvs.length, 3, 'três SUVs pretas');
  assert.ok(md.suvs.every((v) => v.color.getHex() === 0x0b0b0c));
  // a 1ª SUV chega: câmera lenta, chute na mesa, pistola na mão
  for (let f = 0; f < 30 * 12 && md.phase === 'suvs'; f++) { vehicles.update(1 / 30, {}); md.update(1 / 30, 1 / 30); }
  assert.notEqual(md.phase, 'suvs', 'a primeira SUV parou na calçada');
  assert.ok(given.includes('pistola') && weapons.drawn, 'pegou a pistola');
  assert.ok(md._slowT > 0 && md.timeScale < 1, 'câmera lenta do chute na mesa');
  assert.equal(md.controlsPlayer, false, 'levantou da mesa');
  // as outras duas chegam e todos os mercenários descem
  const unloaded = () => md.suvs.every((v) => v.script && v.script.done);
  for (let f = 0; f < 30 * 12 && !unloaded(); f++) { vehicles.update(1 / 30, {}); md.update(1 / 30, 1 / 30); }
  assert.ok(unloaded(), 'as três SUVs pararam');
  assert.equal(en.aliveCount('m12'), 12, `mercenários: ${en.aliveCount('m12')}`);
  // elimina todos -> fuga na Twister
  for (const e of en.list) if (e.active && e.tag === 'm12') en.damageEnemy(e, 9999, {});
  md.phase = 'tiroteio';
  md.update(1 / 30, 1 / 30);
  assert.equal(md.phase, 'fuga');
  moto.isMounted = true;
  moto.group.position.set(400, 0, 27);
  md.update(1 / 30, 1 / 30);
  assert.ok(story.state.done.includes('1-2'), 'massacre concluído');
  assert.equal(reward, 1500);
  assert.equal(md.active, null);
  assert.equal(story.current().id, '1-3', 'próxima: A Vingança');
});

// ===========================================================================
// Fase 4 — praia, casa do jogador, interiores, garagens, parceiro(a), celular, helicóptero
// ===========================================================================
test('praia: coqueiros, poucas malhas, roda-gigante ($5, volta inteira) e banhistas que fogem e levam tiro', async () => {
  noDom();
  const { Beach, BEACH } = await import('../src/world/Beach.js');
  const { city, physicsWorld } = makeCity(900);
  const before = forbidden.length;
  const player = stubPlayer(BEACH.wheel.x, BEACH.wheel.z - 2.2, physicsWorld);
  player.group.position.y = BEACH.pier.top;
  let money = 10;
  const beach = new Beach({ scene: new THREE.Scene(), physics: { world: physicsWorld }, city, player, onMoney: (n) => { if (money + n < 0) return false; money += n; return true; } });
  assert.ok(beach.palmCount >= 20, `coqueiros: ${beach.palmCount}`);
  assert.ok(beach.stats.meshes <= 12, `poucas malhas: ${beach.stats.meshes}`);
  assert.ok(beach.people.length >= 30, `banhistas: ${beach.people.length}`);
  const c = beach.interactions(player.group.position);
  assert.ok(c && c[0].label.includes('roda-gigante'));
  c[0].action();
  assert.ok(beach.controlsPlayer && money === 5, 'pagou $5 e embarcou');
  let maxY = 0;
  for (let i = 0; i < 30 * 90 && beach.controlsPlayer; i++) { beach.update(1 / 30, { active: false }); maxY = Math.max(maxY, player.group.position.y); }
  assert.ok(!beach.controlsPlayer, 'a volta termina sozinha');
  assert.ok(maxY > 25, `subiu (${maxY.toFixed(1)} m)`);
  assert.ok(Math.abs(player.group.position.y - BEACH.pier.top) < 0.05, 'desceu no píer');
  assert.equal(player.body.collisionFilterMask, -1, 'corpo volta a colidir');
  money = 2;
  assert.equal(beach.startRide(), false, 'sem dinheiro não embarca');
  const dmg = new DamageSys();
  dmg.register(beach.asDamageTarget());
  const p = beach.people.find((q) => q.kind === 'stand');
  const hit = dmg.raycast(new THREE.Vector3(p.x, p.y + 1.25, p.z - 8), new THREE.Vector3(0, 0, 1), 20);
  assert.ok(hit && hit.bather === p, 'o tiro acerta o banhista');
  dmg.apply(hit, 20, { weapon: 'pistola' });
  assert.equal(p.state, 'panic');
  assert.ok(beach.people.filter((q) => q.state === 'panic').length > 3, 'quem está perto também foge');
  assert.equal(forbidden.length, before);
});

test('casa do jogador: lote reservado, portas automáticas, sofá/TV, cama (dorme e salva), garagem, câmera e luz', async () => {
  noDom();
  memStorage();
  const { PlayerHouse, toWorld, HOUSE } = await import('../src/world/PlayerHouse.js');
  const { SaveGame } = await import('../src/core/SaveGame.js');
  const { city, physicsWorld } = makeCity(900);
  const before = forbidden.length;
  const lights = { req: null, request(pts, i) { this.req = { pts, i }; } };
  const house = new PlayerHouse({ scene: new THREE.Scene(), physics: { world: physicsWorld }, city, lights });
  assert.equal(house.hiddenHouses.length, 2, 'as 2 casas geradas no lote somem');
  assert.equal(city._houseRecords.filter((h) => h.reserved).length, 2);
  assert.ok(house.doors.length === 6 && house.paintings.length === 7, '6 portas e 7 quadros');
  const L = HOUSE.lot;
  const vs = new VehicleSystem({ scene: new THREE.Scene(), physics: { world: physicsWorld }, city, player: stubPlayer(0, 0) });
  assert.ok(vs._driveways().every((d) => !(d.x > L.x0 && d.x < L.x1 && d.z > L.z0 && d.z < L.z1)), 'sem carro de morador no lote');
  assert.ok(!isInStreet(house.doorPos.x, house.doorPos.z) && !isInStreet(toWorld(9.8, 16).x, toWorld(9.8, 16).z), 'a casa e a entrada não invadem a rua');
  // porta da frente: abre com o jogador chegando (corpo sai do caminho) e fecha depois
  const front = house.doors.find((d) => d.key === 'frente');
  const pf = toWorld(-1.95, 7.2);
  const pp = new THREE.Vector3(pf.x, house.base, pf.z);
  for (let i = 0; i < 30; i++) house.update(1 / 30, { playerPos: pp });
  assert.ok(front.t === 1 && front.body.position.y < -100, 'porta aberta');
  pp.x += 40;
  for (let i = 0; i < 120; i++) house.update(1 / 30, { playerPos: pp });
  assert.ok(front.t === 0 && front.body.position.y > 0, 'porta fechada de novo');
  // sofá: senta (a casa move o personagem), a TV liga, muda de canal, levanta
  const s = toWorld(3.0, 3.5);
  const player = stubPlayer(s.x, s.z, physicsWorld);
  player.group.position.y = house.FY;
  house.player = player;
  const sofa = house.interactions(player.group.position).find((q) => q.label.startsWith('Sentar'));
  assert.ok(sofa, 'E no sofá');
  sofa.action();
  assert.ok(house.controlsPlayer && house.tv.on, 'sentou e a TV ligou');
  assert.equal(player.body.collisionFilterMask, 0, 'corpo fantasma sentado');
  house.channel(1);
  assert.equal(house.tv.ch, 1);
  assert.ok(house.interactions(player.group.position)[0].label.startsWith('Levantar'));
  house.standUp();
  assert.ok(!house.controlsPlayer && player.body.collisionFilterMask === -1);
  // cama: passa o tempo (21h -> 7h), enche a vida e salva
  let hour = 21, healed = 0;
  house.getHour = () => hour; house.setHour = (h) => { hour = h; }; house.heal = (n) => { healed += n; };
  house.sleep();
  assert.equal(hour, 7);
  assert.ok(healed > 100 && house.pose && house.pose.kind === 'bed');
  assert.ok(SaveGame.load().sleptAt > 0, 'jogo salvo');
  house.standUp();
  // garagem: o portão abre sozinho com o carro chegando e avisa o trânsito (obstáculos)
  let changed = 0;
  house.onObstaclesChanged = () => changed++;
  const gv = toWorld(9.8, 14);
  for (let i = 0; i < 90; i++) house.update(1 / 30, { playerPos: new THREE.Vector3(gv.x, 0, gv.z), vehicle: { x: gv.x, z: gv.z } });
  assert.ok(house.gdoor.open && house.gdoor.t === 1 && changed === 1, 'portão aberto');
  assert.equal(house.roomAt(house.garageSpot().x, house.garageSpot().z), 'garagem');
  // câmera: dentro da sala não atravessa a parede (janela) nem o teto
  const ps = toWorld(3, 3);
  const tgt = new THREE.Vector3(ps.x, house.FY + 1.2, ps.z);
  assert.ok(house.capCamera(tgt, new THREE.Vector3(1, 0, 0), 9) < 3.2);
  assert.ok(house.capCamera(tgt, new THREE.Vector3(0, 1, 0), 9) < 1.8);
  // luz interna: 2 pontos pedidos com o jogador dentro, à noite
  house.update(1 / 30, { playerPos: tgt, night: 1 });
  assert.ok(lights.req && lights.req.pts.length === 2 && lights.req.i > 10);
  assert.equal(forbidden.length, before);
});

test('interiores: E na porta de um morador entra, morador reage, E na porta de dentro volta para a calçada', async () => {
  noDom();
  const { Interiors, INTERIOR } = await import('../src/world/Interiors.js');
  const { city, physicsWorld } = makeCity(900);
  const before = forbidden.length;
  const it = new Interiors({ scene: new THREE.Scene(), physics: { world: physicsWorld }, city });
  assert.ok(it.houses.length > 200, `${it.houses.length} casas com porta`);
  const H = it.houses[10];
  const P = it._doorPose(H, {});
  const player = stubPlayer(P.x + P.fx * 0.9, P.z + P.fz * 0.9, physicsWorld);
  player.group.position.y = P.y;
  it.player = player;
  const said = [];
  it.toast = (t) => said.push(t);
  const c = it.interactions(player.group.position);
  assert.ok(c && c[0].label === 'Entrar na casa');
  c[0].action();
  assert.ok(it.inside === H && it.contains(player.group.position), 'dentro do interior');
  assert.equal(said.length, 1, 'morador (ou casa vazia) reage');
  assert.ok(it.anchor.position.distanceTo(new THREE.Vector3(P.x + P.fx * 1.3, P.y, P.z + P.fz * 1.3)) < 1e-6, 'âncora na porta');
  for (let i = 0; i < 90; i++) it.update(1 / 30);
  assert.ok(!it._doorAnim && Math.abs(H.rec.ry - H.orig.ry) < 1e-9, 'a porta de fora fechou');
  const cap = it.capCamera(new THREE.Vector3(INTERIOR.x, 1.2, INTERIOR.z), new THREE.Vector3(1, 0, 0), 9);
  assert.ok(cap < INTERIOR.hx, 'câmera presa na sala');
  player.group.position.set(INTERIOR.x, 0, INTERIOR.z + INTERIOR.hz - 0.8);
  const out = it.interactions(player.group.position).find((q) => q.label === 'Sair da casa');
  assert.ok(out);
  out.action();
  assert.ok(!it.inside);
  assert.ok(Math.hypot(player.group.position.x - (P.x + P.fx * 1.3), player.group.position.z - (P.z + P.fz * 1.3)) < 0.01, 'de volta na calçada');
  assert.equal(forbidden.length, before);
});

test('garagens dos moradores: abre (casca oca no lugar da caixa, portão enrola) e fecha de volta', async () => {
  noDom();
  const { Garages } = await import('../src/world/Garages.js');
  const { city, physicsWorld } = makeCity(900);
  const before = forbidden.length;
  const n0 = physicsWorld.bodies.length;
  const gs = new Garages({ scene: new THREE.Scene(), physics: { world: physicsWorld }, city });
  assert.ok(gs.list.length > 100, `${gs.list.length} garagens`);
  assert.equal(physicsWorld.bodies.length - n0, 15, '3 cascas × 5 paredes, criadas uma vez só');
  const G = gs.list[5];
  const P = gs._pose(G, {});
  const pos = new THREE.Vector3(P.x + P.fx * 4.3, P.y, P.z + P.fz * 4.3);
  let changes = 0;
  gs.onChange = () => changes++;
  const c = gs.interactions(pos);
  assert.ok(c && c[0].label.startsWith('Abrir'));
  c[0].action();
  assert.ok(G.shell && G.gRec.sx === 0, 'a caixa maciça sumiu e a casca entrou');
  for (let i = 0; i < 60; i++) gs.update(1 / 30, { playerPos: pos });
  assert.ok(G.t === 1 && G.dRec.sy < 0.5, 'portão enrolado');
  const close = gs.interactions(pos)[0];
  assert.ok(close.label.startsWith('Fechar'));
  close.action();
  for (let i = 0; i < 90; i++) gs.update(1 / 30, { playerPos: pos });
  assert.ok(!G.shell && G.gRec.sx === G.orig.sx && Math.abs(G.dRec.sy - G.orig.dsy) < 1e-9, 'tudo volta ao normal');
  assert.ok(changes >= 2 && gs.shells.every((s) => !s.used));
  assert.equal(forbidden.length, before);
});

test('helicóptero: nunca entra no trânsito, decola, paira, segue a câmera, pousa suave; no ar E salta', async () => {
  noDom();
  const { pickVehicleType } = await import('../src/world/vehicles/VehicleTypes.js');
  let r = 7;
  const rand = () => (r = (r * 9301 + 49297) % 233280) / 233280;
  for (let i = 0; i < 3000; i++) assert.notEqual(pickVehicleType(rand), 'heli');
  const player = stubPlayer(0, 0);
  const input = { keys: { w: false, s: false, a: false, d: false, shift: false }, joystick: { x: 0, y: 0 }, getMovement: () => ({ forward: 0, right: 0 }), getGamepad: () => null };
  const cam = { yaw: Math.PI, distance: 8, facingYaw() { return Math.atan2(-Math.sin(this.yaw), -Math.cos(this.yaw)); } };
  const vs = new VehicleSystem({ scene: new THREE.Scene(), player, input, orbitCamera: cam });
  vs.setDensity(0, 0);
  const v = vs.spawn('heli', 0, 0, 0, { role: 'parked', keep: true });
  assert.ok(v && v.T.kind === 'heli' && vs.renderer.types.heli.nWheels === 2, '2 rotores');
  vs.current = v; vs.state = 'driving'; vs.seq = { phase: 'drive', t: 0 };
  const step = (sec) => { for (let i = 0; i < sec * 30; i++) vs.update(1 / 30, {}); };
  input.keys.w = true; step(6); input.keys.w = false;
  assert.ok(v.y > 15 && !v.landed, `subiu (${v.y.toFixed(1)} m)`);
  const y0 = v.y;
  step(4);
  assert.ok(Math.abs(v.y - y0) < 5, 'segura a altitude sozinho');
  input.keys.shift = true; step(3); input.keys.shift = false;
  assert.ok(Math.hypot(v.vx, v.vz) > 20, 'anda para a frente');
  cam.yaw = Math.PI / 2;
  step(3);
  const dy = Math.atan2(Math.sin(v.yaw - cam.facingYaw()), Math.cos(v.yaw - cam.facingYaw()));
  assert.ok(Math.abs(dy) < 0.1, 'o nariz segue a câmera');
  assert.equal(vs.requestExit(), true);
  assert.equal(vs.seq.phase, 'bail', 'no ar: salta');
  vs.state = 'driving'; vs.seq = { phase: 'drive', t: 0 };
  input.keys.s = true;
  for (let i = 0; i < 30 * 30 && !v.landed; i++) vs.update(1 / 30, {});
  input.keys.s = false;
  assert.ok(v.landed && !v.burnt && v.health.hp > v.health.max * 0.9, `pouso suave (vida ${v.health.hp.toFixed(0)})`);
  assert.equal(vs.requestExit(), true);
  assert.equal(vs.seq.phase, 'brake', 'no chão: desce normal');
});

test('parceiro(a): rotina em casa pelo grafo, segue o jogador e vai de carona (porta do carona) e desce junto', async () => {
  noDom();
  memStorage();
  const { PlayerHouse } = await import('../src/world/PlayerHouse.js');
  const { Companion, bfs } = await import('../src/world/Companion.js');
  const { city, physicsWorld } = makeCity(900);
  const before = forbidden.length;
  const house = new PlayerHouse({ scene: new THREE.Scene(), physics: { world: physicsWorld }, city });
  const nav = house.navWorld();
  for (const k of ['sofa2', 'cama2', 'balcao', 'geladeira', 'janela', 'tv', 'piscina', 'jardim', 'garagem']) assert.ok(bfs(nav.adj, 'rua', house.spotWorld(k).node), `caminho até ${k}`);
  const player = stubPlayer(house.doorPos.x, house.doorPos.z, physicsWorld);
  const vs = new VehicleSystem({ scene: new THREE.Scene(), physics: { world: physicsWorld }, city, player });
  vs.setDensity(0, 0);
  const comp = new Companion({ scene: new THREE.Scene(), city, house, vehicles: vs, player });
  const anim = { actions: {}, fadeTo() {}, update() {}, resumeState() {}, currentActionName: null };
  comp.models.gustavo = { model: new THREE.Group(), animator: anim, seat: null, ready: true };
  comp.id = 'gustavo'; comp.name = 'Gustavo';
  let hour = 14;
  comp.getHour = () => hour;
  comp._start();
  assert.ok(comp.state === 'home' && comp.spot === 'sofa2', 'à tarde: sofá');
  hour = 12.5;
  const pp = player.group.position;
  for (let i = 0; i < 30 * 3; i++) comp.update(1 / 30, { playerPos: pp });
  assert.equal(comp.spot, 'balcao', 'hora do almoço: cozinha');
  for (let i = 0; i < 30 * 60 && comp.mode === 'walk'; i++) comp.update(1 / 30, { playerPos: pp });
  const b = house.spotWorld('balcao').stand;
  assert.ok(comp.mode === 'act' && Math.hypot(comp.group.position.x - b.x, comp.group.position.z - b.z) < 0.3, 'chegou andando pelo grafo');
  // vem junto: segue o caminho do jogador pela rua
  comp.follow();
  comp._teleport(pp.x, pp.z - 2, 0);
  const start = comp.group.position.clone();
  for (let i = 0; i < 30 * 10; i++) { pp.z += 2 / 30; comp.update(1 / 30, { playerPos: pp, playerYaw: 0 }); }
  const gap = Math.hypot(pp.x - comp.group.position.x, pp.z - comp.group.position.z);
  assert.ok(comp.group.position.distanceTo(start) > 15 && gap < 5, `acompanha o jogador (andou ${comp.group.position.distanceTo(start).toFixed(1)} m, ficou a ${gap.toFixed(1)} m)`);
  // carro: vai até a porta do carona, entra, viaja junto e desce quando o jogador desce
  const car = vs.spawn('sedan', pp.x + 3, pp.z, 0, { role: 'parked' });
  vs.update(1 / 30, {});
  vs.current = car; vs.state = 'entering'; vs.seq = { phase: 'walk', t: 0 };
  let sawDoor = false;
  for (let i = 0; i < 30 * 8 && comp.state !== 'car'; i++) { comp.update(1 / 30, { playerPos: pp }); if (car.doorRT === 1) sawDoor = true; }
  assert.ok(comp.state === 'car' && sawDoor, 'entrou pela porta do carona');
  vs.state = 'driving'; vs.seq = { phase: 'drive', t: 0 };
  car.speed = 10;
  for (let i = 0; i < 30; i++) { vs.update(1 / 30, {}); comp.update(1 / 30, { playerPos: player.group.position }); }
  assert.ok(comp.group.position.distanceTo(car.proxy.position) < 0.01, 'viaja dentro do carro');
  vs.state = 'exiting'; vs.seq = { phase: 'open', t: 0 };
  for (let i = 0; i < 30 * 2 && comp.state !== 'follow'; i++) comp.update(1 / 30, { playerPos: player.group.position });
  assert.equal(comp.state, 'follow', 'desceu junto');
  assert.equal(forbidden.length, before);
});

test('celular: abre (setas presas), navega, liga, mensagens e ajustes salvos (renascer em casa)', async () => {
  noDom();
  memStorage();
  const { Phone } = await import('../src/ui/Phone.js');
  const { SaveGame } = await import('../src/core/SaveGame.js');
  const input = { captureArrows: false, keys: { w: true, a: false, s: false, d: false }, getGamepad: () => null };
  const ph = new Phone({ input });
  assert.equal(ph.unread, 3, '3 mensagens de boas-vindas');
  ph.toggle(true);
  assert.ok(ph.isOpen && input.captureArrows && !input.keys.w, 'setas presas no celular');
  ph.move(0, 1);
  assert.equal(ph.cur.sel, 3, 'grade de 3 colunas');
  ph.move(1, 0);
  assert.equal(ph.cur.sel, 4);
  let called = 0;
  ph.contacts = [{ icon: '❤️', name: 'Gustavo', actions: [{ label: 'Vem me encontrar', run: () => { called++; return 'Tô indo!'; } }] }];
  ph.cur.sel = 0; ph.select();
  assert.equal(ph.cur.app, 'contatos');
  ph.select();
  assert.equal(ph.cur.app, 'contato');
  ph.select();
  assert.equal(ph.cur.app, 'ligando');
  await until(() => ph.cur.app === 'resposta', 4000);
  assert.ok(called === 1 && ph.cur.reply === 'Tô indo!');
  ph.back(); ph.back(); ph.back();
  assert.equal(ph.cur.app, 'home');
  ph.cur.sel = 6; ph.select();
  assert.equal(ph.cur.app, 'ajustes');
  ph.cur.sel = 4; ph.move(1, 0);
  assert.equal(SaveGame.settings().respawn, 'casa', 'renascer em casa salvo');
  ph.receive('Dom Valério', 'Teste');
  assert.equal(ph.unread, 4);
  ph.back(); ph.cur.sel = 1; ph.select(); ph.select();
  assert.ok(ph.cur.app === 'mensagem' && ph.unread === 3, 'lida');
  ph.toggle(false);
  assert.ok(!ph.isOpen && !input.captureArrows);
});

test('entrar no carro vindo do lado do carona: contorna o carro e chega na porta (sem ir e voltar)', () => {
  noDom();
  for (const [px, pz] of [[0, 2], [0, 4.5], [0, -1]]) {
    const player = stubPlayer(px, pz);
    const vs = new VehicleSystem({ scene: new THREE.Scene(), player });
    vs.setDensity(0, 0);
    const v = vs.spawn('sedan', 4, 2, 0, { role: 'parked' });   // jogador à direita do carro (porta do motorista à esquerda)
    vs.update(1 / 30, {});
    assert.ok(vs.enter(v));
    for (let i = 0; i < 30 * 9 && vs.state === 'entering' && vs.seq.phase === 'walk'; i++) vs.update(1 / 30, {});
    assert.equal(vs.state, 'entering', `não cancelou (partindo de ${px},${pz})`);
    assert.notEqual(vs.seq.phase, 'walk', `chegou na porta (partindo de ${px},${pz})`);
  }
});

test('main.js e UIManager ligam a Fase 4 (praia, casa, interiores, garagens, parceiro, celular, helicóptero, E)', () => {
  const main = fs.readFileSync(path.join(here, '..', 'src', 'main.js'), 'utf8');
  for (const s of ['new Beach(', 'new PlayerHouse(', 'new Interiors(', 'new Garages(', 'new Companion(', 'new Phone(', 'new Interact(',
    'new LightRig(', "spawn('heli'", 'ui.contextUse', 'interiors.anchor', 'capDistance', 'inHouseLot(p)', 'damage.register(beach.asDamageTarget())']) {
    assert.ok(main.includes(s), s);
  }
  const ui = fs.readFileSync(path.join(here, '..', 'src', 'ui', 'UIManager.js'), 'utf8');
  assert.ok((ui.match(/this\.contextUse\(\)/g) || []).length >= 2, 'E e botão X');
});

// ===========================================================================
// Rodada 8 — controle, velocidade, queda livre, parceiro(a), celular na mão, lojas, polícia
// ===========================================================================
const seededRand = (seed = 7) => { let r = seed; return () => (r = (r * 9301 + 49297) % 233280) / 233280; };

test('Rodada 8 — controle: câmera do analógico direito não é invertida; RT/LT aceleram e freiam, o analógico só vira', async () => {
  noDom();
  const ui = fs.readFileSync(path.join(here, '../src/ui/UIManager.js'), 'utf8');
  assert.match(ui, /this\.orbitCamera\.pitch \+ padState\.camY \* 0\.03/, 'analógico para cima (eixo Y negativo) diminui o pitch: olha para cima');
  const { Input } = await import('../src/Input.js');
  const pad = { connected: true, axes: [0, -1, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  const me = { keys: { w: false, a: false, s: false, d: false, shift: false }, joystick: { x: 0, y: 0 }, captureArrows: false, getGamepad: () => pad, setMode() {} };
  let di = Input.prototype.getDriveInput.call(me);
  assert.equal(di.throttle, 0, 'analógico para a frente NÃO acelera');
  pad.buttons[7] = { pressed: true, value: 0.8 };
  pad.axes[0] = 0.6;
  di = Input.prototype.getDriveInput.call(me);
  assert.ok(Math.abs(di.throttle - 0.8) < 1e-9 && Math.abs(di.steer - 0.6) < 1e-9 && di.brake === 0, 'RT acelera, analógico vira');
  pad.buttons[7] = { pressed: false, value: 0 };
  pad.buttons[6] = { pressed: true, value: 1 };
  assert.equal(Input.prototype.getDriveInput.call(me).brake, 1, 'LT freia/dá ré');
  pad.buttons[6] = { pressed: false, value: 0 };
  pad.axes[0] = 0;
  me.keys.w = true;
  assert.equal(Input.prototype.getDriveInput.call(me).throttle, 1, 'W continua acelerando');
  me.keys.w = false;
  const moto = fs.readFileSync(path.join(here, '../src/world/Motorcycle.js'), 'utf8');
  assert.match(moto, /input\.getDriveInput\(\)/, 'a moto usa RT/LT');
  assert.match(moto, /forward = di\.throttle - di\.brake/);
  // carro do VehicleSystem: o eixo Y do analógico (getMovement) não acelera mais
  const player = stubPlayer(0, 0);
  const drive = { throttle: 0, brake: 0, steer: 0, boost: false };
  const input = { keys: {}, joystick: { x: 0, y: 0 }, getMovement: () => ({ forward: 1, right: 0 }), getDriveInput: () => drive, getGamepad: () => null };
  const vs = new VehicleSystem({ scene: new THREE.Scene(), player, input });
  vs.setDensity(0, 0);
  const v = vs.spawn('sedan', 0, 0, 0, { role: 'parked' });
  vs.current = v; vs.state = 'driving'; vs.seq = { phase: 'drive', t: 0 };
  vs.update(1 / 30, {});
  assert.equal(v.ctrl.throttle, 0, 'analógico para a frente não acelera o carro');
  drive.throttle = 1; drive.steer = -0.5;
  vs.update(1 / 30, {});
  assert.ok(v.ctrl.throttle === 1 && Math.abs(v.ctrl.steer + 0.5) < 1e-9, 'RT acelera e o analógico vira');
});

test('Rodada 8 — queda livre: cai rápido de verdade, sem andar no ar, pose de paraquedista e dano pela altura (colete não segura)', async () => {
  noDom();
  memStorage();
  const { Freefall, FALL, applyFallPose, findFallBones } = await import('../src/player/Freefall.js');
  const { fallDamage, PlayerHealth, PLAYER_MAX_HP } = await import('../src/player/PlayerHealth.js');
  const mkWorld = () => {
    const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0) });
    const ground = new CANNON.Body({ mass: 0 });
    ground.addShape(new CANNON.Plane());
    ground.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
    world.addBody(ground);
    return world;
  };
  const mkCtrl = (world, footY) => {
    const body = new CANNON.Body({ mass: 70, fixedRotation: true, linearDamping: 0.9 });
    body.addShape(new CANNON.Sphere(0.48), new CANNON.Vec3(0, -0.395, 0));
    body.addShape(new CANNON.Sphere(0.48), new CANNON.Vec3(0, 0.395, 0));
    body.position.set(0, footY + 0.875, 0);
    world.addBody(body);
    const c = {
      body, physics: { world }, height: 1.75, group: new THREE.Group(), model: new THREE.Group(), velocity: new THREE.Vector3(),
      _wantVel: { active: true }, fell: 0, triggerFall() { this.fell++; },
      animator: { actions: {}, fadeTo() {}, update() {}, resumeState() {}, isSpecialActionPlaying: false, isStunned: false },
    };
    c.fall = new Freefall(c);
    return c;
  };
  const run = (world, c, sec) => {
    let vmax = 0, tilt = 0;
    for (let i = 0; i < sec * 60; i++) {
      world.step(1 / 60);
      c.fall.update(1 / 60);
      vmax = Math.max(vmax, -c.body.velocity.y);
      tilt = Math.max(tilt, c.model.rotation.x);
      if (c.fall.stats.landings) break;
    }
    return { vmax, tilt };
  };
  // salto do helicóptero a 45 m
  const w1 = mkWorld();
  const a = mkCtrl(w1, 45);
  a.fall.forced = true;
  const r1 = run(w1, a, 12);
  assert.ok(r1.vmax > 22, `cai de verdade (${r1.vmax.toFixed(1)} m/s; antes o amortecimento travava em ~4 m/s)`);
  assert.ok(r1.tilt > 1.1, 'deitou de barriga para baixo (paraquedista)');
  assert.ok(!a.fall.on && a.fall.lastLanding && a.fall.lastLanding.speed > 22, `pousou a ${a.fall.lastLanding && a.fall.lastLanding.speed.toFixed(1)} m/s`);
  assert.equal(a.fell, 1, 'queda forte: cai no chão (animação)');
  assert.equal(a.body.linearDamping, 0.9, 'amortecimento normal de volta');
  assert.equal(a.model.rotation.x, 0, 'de pé de novo');
  assert.ok(a.body.position.y > 0.5, 'não atravessou o chão');
  assert.ok(fallDamage(a.fall.lastLanding.speed) >= PLAYER_MAX_HP, 'de 45 m sem paraquedas: morre');
  // saiu andando da beira de um prédio de 10 m: entra em queda livre sozinho, sem andar no ar
  const w2 = mkWorld();
  const b = mkCtrl(w2, 10);
  b.velocity.set(0, 0, 1);   // o jogador segura W no ar: só uma deriva leve
  run(w2, b, 6);
  assert.equal(b.fall.stats.falls, 1, 'virou queda livre');
  assert.equal(b._wantVel.active, false, 'a caminhada não é reaplicada no ar');
  const s2 = b.fall.lastLanding.speed;
  assert.ok(s2 > 10 && s2 < 15, `de 10 m pousa a ${s2.toFixed(1)} m/s`);
  assert.ok(fallDamage(s2) > 20 && fallDamage(s2) < PLAYER_MAX_HP * 0.75, `machuca sem matar (${fallDamage(s2).toFixed(0)})`);
  assert.ok(Math.abs(b.body.position.z) < 6, 'deriva pequena (não anda no ar)');
  // degrau/meio-fio (1,2 m): não é queda livre
  const w3 = mkWorld();
  const c3 = mkCtrl(w3, 1.2);
  for (let i = 0; i < 90; i++) { w3.step(1 / 60); c3.fall.update(1 / 60); }
  assert.equal(c3.fall.stats.falls, 0, 'queda curta continua normal');
  // pose de paraquedista num esqueleto Mixamo: braços abertos, antebraços para cima, joelhos dobrados
  const root = new THREE.Group();
  const bone = (name, x, y, z, parent) => { const o = new THREE.Bone(); o.name = `mixamorig${name}`; o.position.set(x, y, z); (parent || root).add(o); return o; };
  const hips = bone('Hips', 0, 0.95, 0);
  const sp2 = bone('Spine2', 0, 0.12, 0, bone('Spine1', 0, 0.12, 0, bone('Spine', 0, 0.1, 0, hips)));
  bone('Head', 0, 0.1, 0, bone('Neck', 0, 0.15, 0, sp2));
  for (const [side, sx] of [['Left', 1], ['Right', -1]]) {
    const arm = bone(`${side}Arm`, sx * 0.18, 0.1, 0, sp2);
    bone(`${side}Hand`, 0, -0.25, 0, bone(`${side}ForeArm`, 0, -0.28, 0, arm));
    bone(`${side}Foot`, 0, -0.42, 0, bone(`${side}Leg`, 0, -0.43, 0, bone(`${side}UpLeg`, sx * 0.1, -0.05, 0, hips)));
  }
  root.updateMatrixWorld(true);
  const B = findFallBones(root);
  applyFallPose(root, B, 1, 1, 0);
  const dir = (p, q) => q.getWorldPosition(new THREE.Vector3()).sub(p.getWorldPosition(new THREE.Vector3())).normalize();
  assert.ok(dir(B.leftarm, B.leftforearm).dot(new THREE.Vector3(1, 0.3, -0.3).normalize()) > 0.97, 'braço esquerdo aberto');
  assert.ok(dir(B.rightarm, B.rightforearm).dot(new THREE.Vector3(-1, 0.3, -0.3).normalize()) > 0.97, 'braço direito aberto (espelho)');
  assert.ok(dir(B.leftforearm, B.lefthand).dot(new THREE.Vector3(0.3, 1, -0.25).normalize()) > 0.95, 'antebraço para cima');
  assert.ok(dir(B.leftleg, B.leftfoot).dot(new THREE.Vector3(0.25, -0.55, -0.85).normalize()) > 0.95, 'joelho dobrado, pé para o céu');
  assert.ok(FALL.tilt > 1.2, 'o corpo deita (~78°)');
  // dano de queda: pela velocidade do impacto; colete não absorve
  const pl = { group: new THREE.Group(), body: { velocity: { y: 0 }, position: { y: 20 } }, placeAt() {}, triggerFall() {} };
  const ph = new PlayerHealth({ player: pl });
  ph.health.armor = 100;
  ph.update(0.016, 0.016);                                     // parado no alto (20 m)
  pl.body.velocity.y = -14; pl.body.position.y = 9; ph.update(0.016, 0.016);
  pl.body.velocity.y = 0; pl.body.position.y = 0.9; ph.update(0.016, 0.016);
  assert.equal(ph.health.armor, 100, 'colete não segura queda');
  assert.ok(Math.abs(ph.health.hp - (PLAYER_MAX_HP - (14 - 9) * 21)) < 1e-6, 'dano pela velocidade');
  // Rodada 10: tranco da física contra uma parede (velocidade -14 SEM ter caído) não machuca
  const pl2 = { group: new THREE.Group(), body: { velocity: { y: 0 }, position: { y: 0.9 } }, placeAt() {}, triggerFall() {} };
  const ph2 = new PlayerHealth({ player: pl2 });
  ph2.update(0.016, 0.016);
  pl2.body.velocity.y = -14; ph2.update(0.016, 0.016);
  pl2.body.velocity.y = 0; ph2.update(0.016, 0.016);
  assert.equal(ph2.health.hp, PLAYER_MAX_HP, 'encostar na porta da delegacia não mata (sem queda, sem dano)');
  assert.ok(ph2.lastFall && ph2.lastFall.damage === 0);
  assert.equal(fallDamage(8.5), 0, 'até ~4 m não machuca');
  assert.ok(fallDamage(Math.sqrt(2 * 9.82 * 8)) < PLAYER_MAX_HP * 0.5, '8 m machuca');
  assert.ok(fallDamage(Math.sqrt(2 * 9.82 * 18)) >= PLAYER_MAX_HP, '18 m mata');
  const cc = fs.readFileSync(path.join(here, '../src/player/CharacterController.js'), 'utf8');
  assert.match(cc, /this\.fall && this\.fall\.update\(delta\)/, 'o controlador passa pela queda livre antes de andar');
  assert.match(cc, /Math\.abs\(contact\.ni\.y\) < 0\.6/, 'esbarrar em parede correndo não derruba mais');
});

test('Rodada 8 — helicóptero sem piloto despenca; o(a) parceiro(a) começa ao lado, acompanha a corrida e salta junto do helicóptero', async () => {
  noDom();
  memStorage();
  const { Companion } = await import('../src/world/Companion.js');
  const player = stubPlayer(0, 0);
  const vs = new VehicleSystem({ scene: new THREE.Scene(), player });
  vs.setDensity(0, 0);
  // helicóptero abandonado no ar: perde a sustentação e cai como na vida real
  const h = vs.spawn('heli', 30, 30, 0, { role: 'parked', keep: true });
  h.y = 60; h.landed = false; h.rotorSpeed = 1; h.vy = 0;
  for (let i = 0; i < 30 * 3; i++) vs.update(1 / 30, {});
  assert.ok(h.y < 45 && h.vy < -12, `despencou (y ${h.y.toFixed(1)}, vy ${h.vy.toFixed(1)})`);
  // parceiro(a): começa o jogo do lado do jogador, seguindo
  const comp = new Companion({ scene: new THREE.Scene(), city: null, house: null, vehicles: vs, player });
  const anim = { actions: {}, fadeTo() {}, update() {}, resumeState() {}, currentActionName: null };
  comp.models.gustavo = { model: new THREE.Group(), animator: anim, seat: null, ready: true };
  comp.id = 'gustavo'; comp.name = 'Gustavo';
  let said = '';
  comp.toast = (t) => { said = t; };
  comp.startWithPlayer = true;
  comp._start();
  assert.equal(comp.state, 'follow', 'começa seguindo');
  assert.ok(comp.group.position.distanceTo(player.group.position) < 3.5, 'aparece do lado do jogador');
  assert.match(said, /Gustavo está com você/);
  // jogador correndo a 7 m/s: o parceiro acompanha
  const pp = player.group.position;
  for (let i = 0; i < 30 * 10; i++) { pp.z += 7 / 30; comp.update(1 / 30, { playerPos: pp, playerYaw: 0 }); }
  const gap = Math.hypot(pp.x - comp.group.position.x, pp.z - comp.group.position.z);
  assert.ok(gap < 9, `acompanha a corrida (ficou a ${gap.toFixed(1)} m)`);
  // jogador saltou do helicóptero no ar: o parceiro salta junto e cai (de alto se machuca)
  vs.despawn(h);   // (só existe 1 helicóptero no pool)
  const jump = (alt) => {
    const hv = vs.spawn('heli', pp.x + 20, pp.z, 0, { role: 'parked', keep: true });
    hv.y = alt; hv.landed = false; hv.vx = hv.vz = hv.vy = 0;
    hv.proxy.position.set(hv.x, hv.y, hv.z);
    comp.car = hv; comp.state = 'car';
    comp.update(1 / 30, { playerPos: pp });
    assert.equal(comp.state, 'fall', 'saltou junto');
    for (let i = 0; i < 30 * 10 && comp.state === 'fall'; i++) comp.update(1 / 30, { playerPos: pp });
    vs.despawn(hv);
    return comp.lastLanding;
  };
  const hi = jump(50);
  assert.ok(hi.speed > 20 && comp.state === 'ko', `de 50 m: desacordado(a) (${hi.speed.toFixed(1)} m/s)`);
  for (let i = 0; i < 30 * 21 && comp.state === 'ko'; i++) comp.update(1 / 30, { playerPos: pp });
  assert.notEqual(comp.state, 'ko', 'a ambulância leva para casa');
  comp.follow();
  const lo = jump(4);
  assert.ok(lo.speed < 14 && ['stumble', 'follow'].includes(comp.state), `de 4 m: só tropeça (${lo.speed.toFixed(1)} m/s, ${comp.state})`);
  assert.ok(Math.abs(comp.models.gustavo.model.rotation.x) < 1e-9, 'o corpo endireitou depois de pousar');
});

test('Rodada 8 — celular na mão: a tela 3D desenha o mesmo que o celular do canto e a mão vai para a frente do peito', async () => {
  noDom();
  memStorage();
  const { Phone } = await import('../src/ui/Phone.js');
  const { PhoneProp, PHONE_HOLD } = await import('../src/player/PhoneProp.js');
  const ph = new Phone({ input: { captureArrows: false, keys: {}, getGamepad: () => null } });
  const texts = [];
  const base = {
    measureText: (t) => ({ width: String(t).length * 7 }), fillText: (t) => texts.push(String(t)),
    createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }),
  };
  const ctx = new Proxy(base, { get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => { o[k] = v; return true; } });
  ph.drawScreen(ctx, 256, 448);
  for (const s of ['Nova Dracônia', 'Contatos', 'Mensagens', 'Agenda', 'Ajustes']) assert.ok(texts.includes(s), `tela inicial mostra "${s}"`);
  ph.toggle(true);
  ph.getMoney = () => 1234;
  ph.cur = { app: 'agenda', sel: 0 };
  texts.length = 0;
  ph.drawScreen(ctx, 256, 448);
  assert.ok(texts.includes('Agenda') && texts.some((t) => t.includes('$1234')), 'agenda com o dinheiro');
  ph.cur = { app: 'mensagens', sel: 0 };
  texts.length = 0;
  ph.drawScreen(ctx, 256, 448);
  assert.ok(texts.some((t) => t.includes('Salva-Mar')), 'lista de mensagens');
  // IK: mão direita leva o celular para a frente do peito, tela para os olhos
  const model = new THREE.Group();
  const bone = (name, x, y, z, parent) => { const o = new THREE.Bone(); o.name = `mixamorig${name}`; o.position.set(x, y, z); (parent || model).add(o); return o; };
  const hips = bone('Hips', 0, 0.95, 0);
  const sp2 = bone('Spine2', 0, 0.12, 0, bone('Spine1', 0, 0.12, 0, bone('Spine', 0, 0.1, 0, hips)));
  bone('Head', 0, 0.1, 0, bone('Neck', 0, 0.15, 0, sp2));
  for (const [side, sx] of [['Left', 1], ['Right', -1]]) {
    const hand = bone(`${side}Hand`, 0, -0.25, 0, bone(`${side}ForeArm`, 0, -0.28, 0, bone(`${side}Arm`, sx * 0.18, 0.1, 0, sp2)));
    bone(`${side}HandMiddle1`, 0, -0.09, 0, hand);
    bone(`${side}HandIndex1`, 0, -0.09, 0.025, hand);
    bone(`${side}HandPinky1`, 0, -0.08, -0.025, hand);
  }
  const group = new THREE.Group();
  group.add(model);
  group.position.set(5, 0, -3);
  group.rotation.y = 0.7;
  group.updateMatrixWorld(true);
  const bindPose = new Map();
  model.traverse((o) => { if (o.isBone) bindPose.set(o, o.quaternion.clone()); });
  const player = { model, group, animator: { bindPose }, ready: true, height: 1.75 };
  const scene = new THREE.Scene();
  const prop = new PhoneProp({ scene, player, phone: ph });
  for (let i = 0; i < 12; i++) {
    for (const [b, q] of bindPose) b.quaternion.copy(q);   // a "animação" volta à pose de repouso a cada quadro
    prop.update(0.1, true);
  }
  assert.ok(prop.group.visible, 'celular aparece na mão');
  const local = group.worldToLocal(prop.group.position.clone());
  assert.ok(Math.abs(local.y - PHONE_HOLD.pos[1]) < 0.15 && local.z > 0.15 && local.z < 0.45, `na frente do peito (local ${local.x.toFixed(2)}, ${local.y.toFixed(2)}, ${local.z.toFixed(2)})`);
  const hand = model.getObjectByName('mixamorigRightHand').getWorldPosition(new THREE.Vector3());
  assert.ok(hand.distanceTo(prop.group.position) < 0.2, `a mão segura o celular (${hand.distanceTo(prop.group.position).toFixed(2)} m)`);
  const n = new THREE.Vector3(0, 0, 1).applyQuaternion(prop.group.quaternion);
  const eyes = new THREE.Vector3(0, 1.62, 0.07).applyMatrix4(group.matrixWorld);
  assert.ok(n.dot(eyes.sub(prop.group.position).normalize()) > 0.95, 'tela virada para os olhos');
  prop.update(0.5, false);
  prop.update(0.5, false);
  assert.ok(!prop.group.visible, 'fechou: guardou o celular');
  prop.hide();
  assert.equal(prop.w, 0);
});

test('Rodada 8 — lojas: mirar rende o(a) atendente e ele(a) entrega o caixa; tiro na caixa registradora dá dinheiro; matar fecha a loja até o jogador ir embora', async () => {
  noDom();
  memStorage();
  localStorage.setItem('game_money', '100');
  const { ShopCrime } = await import('../src/world/ShopCrime.js');
  const { GunShop, GUNSHOP_COUNTER_ZONE } = await import('../src/world/GunShop.js');
  const { Storage } = await import('../src/utils/Storage.js');
  const loja = new Shop({ scene: new THREE.Scene() });
  const arsenal = new GunShop({ scene: new THREE.Scene() });
  const damage = new DamageSys();
  const crimes = [];
  const sc = new ShopCrime({
    shops: [
      { shop: loja, clerk: loja.attendant, register: [5.4, 1.12, 4.1, 0.46, 0.12, 0.38], name: 'AURA', cash: [400, 900] },
      { shop: arsenal, clerk: arsenal.clerk, register: [2.4, 1.2, 3.6, 0.42, 0.16, 0.35], name: 'ARSENAL' },
    ],
    rand: () => 0.5,
  });
  sc.onCrime = (s) => crimes.push(s);
  sc.onMoney = (n) => Storage.addMoney(n);
  damage.register(sc.asDamageTarget());
  // dentro da AURA, mirando no peito da atendente
  const d = loja.def;
  const pp = new THREE.Vector3(d.x + 5, 0, d.z + 1.5);
  const c = sc.clerkWorld(sc.list[0]);
  const aimFrom = new THREE.Vector3(pp.x, 1.6, pp.z);
  const aimDir = new THREE.Vector3(c.x, c.y + 1.2, c.z).sub(aimFrom).normalize();
  for (let i = 0; i < 30 * 4; i++) { loja.update(pp, 1 / 30); sc.update(1 / 30, { playerPos: pp, armed: true, aiming: true, aimDir, aimFrom }); }
  assert.ok(loja.inside && sc.list[0].robbed && loja.blocked, 'rendida: entregou o dinheiro e o caixa fechou');
  assert.equal(Storage.getMoney(), 100 + 650, '$400–900 do assalto');
  assert.ok(crimes.includes(2), 'assalto: 2 estrelas');
  assert.ok(loja.attendant.userData.joints.armL.rotation.x < -2, 'mãos para cima');
  loja.update(new THREE.Vector3(loja.counterPos.x, 0, loja.counterPos.z), 0.1);
  assert.equal(loja.shopActive, false, 'loja assaltada não vende');
  // tiro na caixa registradora do ARSENAL
  const g = arsenal.group.position;
  const reg = new THREE.Vector3(g.x + 2.4, g.y + 1.2, g.z + 3.6);
  const hit = damage.raycast(new THREE.Vector3(reg.x, reg.y, reg.z - 3), new THREE.Vector3(0, 0, 1), 10);
  assert.ok(hit && hit.what === 'register', 'acertou a caixa registradora');
  damage.apply(hit, 30, { weapon: 'pistola' });
  assert.equal(Storage.getMoney(), 750 + 165, '$80–250 do caixa');
  assert.ok(crimes.includes(1), 'arrombar o caixa: 1 estrela');
  assert.equal(damage.raycast(new THREE.Vector3(reg.x, reg.y, reg.z - 3), new THREE.Vector3(0, 0, 1), 10)?.what, undefined, 'caixa vazio não dá mais nada');
  // matar o vendedor do ARSENAL
  const cc = sc.clerkWorld(sc.list[1]);
  const h2 = damage.raycast(new THREE.Vector3(cc.x, cc.y + 1.25, cc.z - 4), new THREE.Vector3(0, 0, 1), 10);
  assert.ok(h2 && h2.what === 'clerk', 'acertou o vendedor');
  for (let k = 0; k < 6 && sc.list[1].alive; k++) damage.apply(h2, 40, { weapon: 'pistola' });
  assert.ok(!sc.list[1].alive && arsenal.blocked && crimes.includes(3), 'morto: loja fechada, 3 estrelas');
  for (let i = 0; i < 30; i++) sc.update(1 / 30, { playerPos: cc });
  assert.ok(sc.list[1].pool.visible && Math.abs(arsenal.clerk.rotation.x) + Math.abs(arsenal.clerk.rotation.z) > 0.5, 'caiu, com poça de sangue');
  arsenal.update(new THREE.Vector3(g.x + GUNSHOP_COUNTER_ZONE.lx, 0, g.z + GUNSHOP_COUNTER_ZONE.lz), 0.1);
  assert.equal(arsenal.shopActive, false, 'o balcão não vende');
  // longe por mais de 60 s: tudo volta ao normal
  const far = new THREE.Vector3(g.x + 400, 0, g.z);
  for (let i = 0; i < 62; i++) sc.update(1, { playerPos: far });
  assert.ok(sc.list[1].alive && !arsenal.blocked && sc.list[1].regCash && !sc.list[1].pool.visible, 'ARSENAL reabriu');
  assert.ok(!sc.list[0].robbed && !loja.blocked, 'AURA reabriu');
  // E no balcão com a atendente rendida pega o dinheiro
  for (let i = 0; i < 30; i++) { loja.update(pp, 1 / 30); sc.update(1 / 30, { playerPos: pp, armed: true, aiming: true, aimDir, aimFrom }); }
  const acts = sc.interactions(new THREE.Vector3(g.x, 0, g.z));
  assert.equal(acts, null, 'longe do balcão: nada');
});

test('Rodada 8 — polícia: delegacias, viatura com giroflex, estrelas, perseguição, prisão (70% do dinheiro e 90% da munição), despistar e safe house', async () => {
  noDom();
  memStorage();
  localStorage.setItem('game_money', '1000');
  const { Police, WANTED } = await import('../src/world/Police.js');
  const { Storage } = await import('../src/utils/Storage.js');
  const { Health } = await import('../src/core/Combat.js');
  const { buildVehicleModel, pixelText } = await import('../src/world/vehicles/VehicleModels.js');
  const { VEHICLE_TYPES, pickVehicleType } = await import('../src/world/vehicles/VehicleTypes.js');
  const { city, physicsWorld } = makeCity(900);
  const before = forbidden.length;
  // lotes reservados: nenhum prédio gerado em cima das delegacias
  for (const st of LAYOUT.police) {
    for (const r of city._mapRects.filter((q) => ['glass', 'office', 'brick'].includes(q.kind))) {
      assert.ok(Math.abs(r.x - st.x) > r.w / 2 + 10 || Math.abs(r.z - st.z) > r.d / 2 + 10, `lote da ${st.name} livre (${r.kind} em ${r.x},${r.z})`);
    }
  }
  // viatura: nunca no trânsito comum; giroflex e "POLÍCIA" em letras
  const rr = seededRand(3);
  for (let i = 0; i < 2000; i++) assert.notEqual(pickVehicleType(rr), 'policia');
  const m = buildVehicleModel(VEHICLE_TYPES.policia), ms = buildVehicleModel(VEHICLE_TYPES.sedan);
  assert.ok(m.siren && m.sirens.length === 2, '2 lâmpadas no giroflex');
  assert.ok(m.trim.attributes.position.count > ms.trim.attributes.position.count + 1000, 'faixas, letras, para-choque e barra de luz');
  assert.ok(Math.abs(pixelText('POLÍCIA', 0.02, () => new THREE.BoxGeometry()).width - 41 * 0.02) < 1e-9);
  const player = stubPlayer(3.5, 190, physicsWorld);
  const vs = new VehicleSystem({ scene: new THREE.Scene(), physics: { world: physicsWorld }, city, player });
  vs.setDensity(0, 0);
  assert.ok(vs.renderer.drawCalls <= 6 * Object.keys(vs.types).length, `instancing: ${vs.renderer.drawCalls} malhas`);
  const E = vs.renderer.types.policia;
  assert.ok(E.siren && E.nSirens === 2, 'malha do giroflex');
  const lv = (t) => [vs.renderer.sirenLevel({ siren: true, id: 0 }, 0, t), vs.renderer.sirenLevel({ siren: true, id: 0 }, 1, t)];
  assert.ok(lv(0.01)[0] > 0.9 && lv(0.01)[1] < 0.2 && lv(0.21)[0] < 0.2 && lv(0.21)[1] > 0.9, 'vermelho e azul alternados');
  assert.ok(vs.renderer.sirenLevel({ siren: false, id: 0 }, 0, 0) < 0.2, 'desligado: apagado');
  const damage = new DamageSys();
  const en = new Enemies({ scene: new THREE.Scene(), physics: { world: physicsWorld }, player, damage, vehicles: vs });
  damage.register(en.asDamageTarget());
  let scaled = null;
  const weapons = { stats: { shots: 0 }, drawn: false, scaleAmmo(k) { scaled = k; return { before: 100, after: 90 }; } };
  const npcs = { npcs: [], playerKills: 0 };
  const police = new Police({ scene: new THREE.Scene(), city, vehicles: vs, enemies: en, npcs, weapons, player, rand: seededRand(11) });
  assert.equal(police.stations.length, 2);
  assert.ok(city._mapRects.filter((q) => q.kind === 'policia').length === 2, 'delegacias no radar');
  assert.ok(police.stations.every((st) => st.group.getObjectByName('letreiro-policia')), 'letreiro POLÍCIA');
  police.parkCars();
  assert.equal(vs.vehicles.filter((v) => v.active && v.type === 'policia').length, 4, '2 viaturas paradas em cada delegacia');
  const P = player.group.position;
  const ctx = () => ({ playerPos: P, inVehicle: false, vehicle: null, mounted: false, vehSpeed: 0, armed: false, aiming: false, dead: false, realDt: 1 / 30 });
  // patrulhas: viaturas rodando pela cidade (giroflex desligado) antes de qualquer crime
  for (let i = 0; i < 30 * 3 && !police.patrols.length; i++) { vs.update(1 / 30, {}); police.update(1 / 30, ctx()); }
  assert.ok(police.patrols.length >= 1 && police.patrols.every((v) => v.driver && !v.siren && v.role === 'traffic'), 'viaturas patrulhando a cidade');
  // crimes: tiro com testemunha, pedestre morto, policial morto
  police.update(1 / 30, ctx());
  npcs.npcs.push({ x: P.x + 6, z: P.z, inactive: false, state: 'walk' });
  weapons.stats.shots = 1;
  police.update(1 / 30, ctx());
  assert.equal(police.level, 1, 'tiro em público: 1 estrela');
  assert.ok(police.patrols.length === 0 && police.units.length >= 1 && police.units.every((q) => q.v.siren), 'a patrulha ligou a sirene e veio');
  npcs.playerKills = 1;
  police.update(1 / 30, ctx());
  assert.equal(police.level, 2, 'matou pedestre: 2 estrelas');
  const fakeN = { reportThreat() {}, _say() {}, _line() { return ''; }, _startFlee() {}, _rand: () => 0.5 };
  NPCSystem.prototype.damageNPC.call(fakeN, { health: new Health(50), state: 'walk', x: 0, z: 0 }, 999, { weapon: 'pistola' });
  NPCSystem.prototype.damageNPC.call(fakeN, { health: new Health(50), state: 'walk', x: 0, z: 0 }, 999, { from: { x: 1, z: 1 } });
  assert.ok(fakeN.kills === 2 && fakeN.playerKills === 1, 'só conta crime quando foi o jogador');
  police.clear(true, true);
  assert.equal(police.level, 0);
  // 1 estrela: viatura aparece longe, vem pelas ruas e os policiais descem para prender
  police.report(1, 'testou', P);
  for (let i = 0; i < 30 * 3 && !police.units.length; i++) { vs.update(1 / 30, {}); police.update(1 / 30, ctx()); }
  assert.ok(police.units.length >= 1, 'viatura a caminho');
  const u = police.units[0];
  assert.ok(u.v.siren && u.v.driver && u.v.ai && u.v.ai.emergency, 'sirene, policial ao volante, rota até o jogador');
  const d0 = Math.hypot(u.v.x - P.x, u.v.z - P.z);
  assert.ok(d0 >= WANTED.spawnMin - 1 && d0 <= WANTED.spawnMax + 1, `apareceu longe (${d0.toFixed(0)} m)`);
  // à noite o giroflex ilumina a rua: as 2 luzes fixas do LightRig, vermelha e azul (sem luz nova)
  const { LightRig } = await import('../src/core/Interact.js');
  const rig = new LightRig(null, THREE);
  police.lights = rig;
  police._glow({ night: 1, playerPos: { x: u.v.x + 5, z: u.v.z } });
  rig.apply();
  assert.ok(rig.lights[0].color.getHex() === 0xff2a1a && rig.lights[1].color.getHex() === 0x2a5bff && rig.lights[0].distance === 18, 'giroflex: luz vermelha e azul na rua');
  rig.request([[0, 0, 0], [1, 0, 0]], 10);
  rig.apply();
  assert.ok(rig.lights[0].color.getHex() === 0xffd7a3 && rig.lights[0].distance === 11, 'dentro de casa as luzes voltam ao normal');
  police.lights = null;
  let sawDeploy = false, minD = Infinity;
  for (let i = 0; i < 30 * 70 && !police.busted; i++) {
    vs.update(1 / 30, {});
    en.update(1 / 30, { playerPos: P });
    police.update(1 / 30, ctx());
    if (police.units.some((q) => q.state === 'deployed')) sawDeploy = true;
    for (const q of police.units) minD = Math.min(minD, Math.hypot(q.v.x - P.x, q.v.z - P.z));
  }
  assert.ok(sawDeploy, `policiais desceram da viatura (chegou a ${minD.toFixed(0)} m)`);
  assert.ok(police.busted, 'encostaram no jogador parado: PRESO');
  assert.ok(police.officers.every((e) => !e.hostile), 'com 1 estrela ninguém atirou');
  for (let i = 0; i < 30 * 6 && police.busted; i++) police.update(1 / 30, ctx());
  assert.ok(!police.busted && police.level === 0, 'cumpriu a pena');
  assert.equal(Storage.getMoney(), 700, 'saiu com 70% do dinheiro');
  assert.equal(scaled, 0.9, 'e 90% da munição');
  const door = police.stations.map((st) => Math.hypot(st.door.x - P.x, st.door.z - P.z)).sort((x, y) => x - y)[0];
  assert.ok(door < 1, 'saiu pela porta da delegacia');
  assert.equal(police.units.length + police.officers.length, 0, 'unidades dispensadas');
  // despistar: longe de todas as unidades por (9 + 3×estrelas) s
  player.placeAt(0, 0, -2600);
  police.report(1, 'testou', P);
  for (let i = 0; i < 30 * (WANTED.knownT - 1) && police.level; i++) police.update(1 / 30, ctx());
  assert.ok(police.level === 1 && police.seen, 'logo depois do crime a polícia sabe onde o jogador está');
  for (let i = 0; i < 30 * (WANTED.evadeT(1) + 3) && police.level; i++) police.update(1 / 30, ctx());
  assert.equal(police.level, 0, 'despistou');
  // safe house: escondido em casa, a polícia desiste
  player.placeAt(3.5, 0, 190);
  police.isSafe = () => true;
  police.report(2, 'testou', P);
  for (let i = 0; i < 30 * 4 && police.level; i++) police.update(1 / 30, ctx());
  assert.equal(police.level, 0, 'na Casa de Gustavo e Yasmin a polícia desiste');
  police.isSafe = () => false;
  // matou um policial: 4 estrelas
  const cop = en.spawn('policia', P.x + 3, P.z, 0, {});
  en.damageEnemy(cop, 9999, { weapon: 'pistola' });
  assert.equal(police.level, 4, 'matou policial: 4 estrelas');
  // morreu procurado(a): sai da cadeia
  police.onPlayerDeath();
  const jp = police.jailPoint(P);
  assert.ok(police.pendingJail && jp.noFee && jp.station, 'renasce na delegacia, sem taxa do hospital');
  localStorage.setItem('game_money', '500');
  const msg = police.serveSentence('morto', jp.station);
  assert.ok(Storage.getMoney() === 350 && /70%/.test(msg) && police.level === 0 && !police.pendingJail);
  // missão rodando: sem polícia
  police.suppress = () => true;
  assert.equal(police.report(3, 'testou', P), false);
  assert.equal(police.level, 0);
  assert.equal(forbidden.length, before, 'nada destruído');
});

test('Rodada 8 — viaturas chegam até o jogador partindo de lados diferentes (rota pelas ruas, troca de faixa no cruzamento)', async () => {
  noDom();
  memStorage();
  const { Police } = await import('../src/world/Police.js');
  const { city, physicsWorld } = makeCity(900);
  const player = stubPlayer(3.5, 190);
  const P = player.group.position;
  const vs = new VehicleSystem({ scene: new THREE.Scene(), physics: { world: physicsWorld }, city, player });
  vs.setDensity(0, 0);
  const police = new Police({ scene: new THREE.Scene(), city, vehicles: vs, player });
  const ctx = { playerPos: P, inVehicle: false, vehicle: null, mounted: false, vehSpeed: 0, armed: false, aiming: false, dead: false, realDt: 1 / 30 };
  for (const [sx, sz] of [[67, 263], [-120, 250], [176, 200]]) {
    police.clear(true, true);
    const near = vs.graph.nearestLane(sx, sz, null, 12);
    const p = vs.graph.pointAt(near.lane, near.s, {});
    const v = vs.spawn('policia', p.x, p.z, Math.atan2(p.dx, p.dz), { role: 'police', keep: true, driver: { shirt: 0x1e3a6e }, siren: true });
    vs.ai.place(v, near.lane, near.s, 10);
    police.level = 2;
    police.knownT = 99;
    police.spawnT = 999;   // só esta viatura
    police.units.push({ v, gid: 1, app: {}, state: 'chase', t: 0, stuckT: 0, stopT: 0, crew: 0, tick: 0 });
    let reached = -1;
    for (let i = 0; i < 30 * 45 && reached < 0; i++) {
      vs.update(1 / 30, {});
      police.update(1 / 30, ctx);
      if (Math.hypot(v.x - P.x, v.z - P.z) < 12) reached = i / 30;
    }
    assert.ok(reached >= 0, `viatura saindo de ${sx},${sz} chegou até o jogador`);
    vs.despawn(v);
  }
});

test('Rodada 8 — main.js liga polícia, lojas, celular na mão, queda livre, parceiro(a) ao lado e a Casa de Gustavo e Yasmin', () => {
  const main = fs.readFileSync(path.join(here, '..', 'src', 'main.js'), 'utf8');
  for (const s of ['new Police(', 'police.parkCars()', 'new ShopCrime(', 'damage.register(shopCrime.asDamageTarget())', 'new PhoneProp(',
    'phoneProp.update(', 'police.update(', 'shopCrime.update(', 'player.fall.groundAt', 'companion.startWithPlayer = true',
    'police.isSafe = (p) => house.inLot(p.x, p.z)', 'police.pendingJail', 'police.timeScale', 'Casa de Gustavo e Yasmin', 'police.blips()',
    'playerFalling: player.inFreefall']) {
    assert.ok(main.includes(s), s);
  }
  const ph = fs.readFileSync(path.join(here, '../src/world/PlayerHouse.js'), 'utf8');
  assert.match(ph, /Gustavo & Yasmin/, 'placa da família na frente da casa');
  const vsrc = fs.readFileSync(path.join(here, '../src/world/vehicles/VehicleSystem.js'), 'utf8');
  assert.match(vsrc, /pl\.forceFreefall = true/, 'salto do helicóptero liga a queda livre');
  const css = fs.readFileSync(path.join(here, '..', 'style.css'), 'utf8');
  assert.ok(css.includes('#wanted') && css.includes('#busted'), 'estrelas e "PRESO!" no HUD');
});

// ===========================================================================
// Rodada 9 — restaurantes de comida + delivery com motoboy
// ===========================================================================
test('Rodada 9 — 6 restaurantes (1 comida cada) em lotes livres, balcão e app; motoboy sai do restaurante e chega até você', async () => {
  noDom(); memStorage(); localStorage.setItem('game_money', '1000');
  const { FoodDelivery, FOODS, DELIVERY } = await import('../src/world/FoodDelivery.js');
  const { Storage } = await import('../src/utils/Storage.js');
  const { city, physicsWorld } = makeCity(900);
  // lotes reservados: nenhum prédio gerado em cima dos restaurantes
  assert.equal(LAYOUT.food.length, 6);
  for (const f of LAYOUT.food) {
    for (const r of city._mapRects.filter((q) => ['glass', 'office', 'brick'].includes(q.kind))) {
      assert.ok(Math.abs(r.x - f.x) > r.w / 2 + 6 || Math.abs(r.z - f.z) > r.d / 2 + 6, `lote do restaurante ${f.id} livre`);
    }
  }
  const player = stubPlayer(-150, 100, physicsWorld);
  const P = player.group.position;
  const vs = new VehicleSystem({ scene: new THREE.Scene(), physics: { world: physicsWorld }, city, player });
  vs.setDensity(0, 0);
  const fd = new FoodDelivery({ scene: new THREE.Scene(), city, vehicles: vs, player, rand: seededRand(5) });
  let healed = 0; const toasts = [];
  fd.heal = (n) => { healed += n; };
  fd.toast = (t) => toasts.push(t);
  // cada restaurante é de UMA comida diferente, com letreiro e cardápio
  const foods = new Set(fd.restaurants.map((r) => r.food));
  assert.equal(foods.size, 6, 'uma comida por restaurante');
  for (const r of fd.restaurants) {
    assert.ok(FOODS[r.id] && r.price > 0 && r.heal > 0);
    assert.ok(fd.root.getObjectByName(`letreiro-${r.id}`) && fd.root.getObjectByName(`cardapio-${r.id}`), `letreiro e cardápio: ${r.name}`);
    assert.ok(city._mapRects.some((q) => q.kind === 'restaurante' && Math.hypot(q.x - r.toWorld(0, 4).x, q.z - r.toWorld(0, 4).z) < 0.5), `radar: ${r.name}`);
    assert.ok(vs.graph.nearestLane(r.curb.x, r.curb.z, null, 14), `rua na frente: ${r.name}`);
  }
  // poucas malhas: tudo junto por material + 2 placas por restaurante + bag
  let meshes = 0; fd.root.traverse((o) => { if (o.isMesh) meshes++; });
  assert.ok(meshes <= 12 + 6 * 2 + 4, `malhas: ${meshes}`);
  // balcão: comer na hora
  const acai = fd.restaurant('acai');
  const opts = fd.interactions({ x: acai.counter.x, z: acai.counter.z });
  const buy = opts.find((o) => /Comprar/.test(o.label));
  assert.ok(buy && /Açaí/.test(buy.label));
  buy.action();
  assert.equal(Storage.getMoney(), 1000 - acai.price);
  assert.equal(healed, acai.heal);
  // app: menu, pedido pago, cancelamento só enquanto prepara (reembolso)
  assert.equal(fd.menu().length, 6);
  let res = fd.placeOrder('pizza');
  assert.ok(res.ok, res.text);
  assert.equal(Storage.getMoney(), 1000 - acai.price - (FOODS.pizza.price + DELIVERY.fee));
  assert.ok(!fd.placeOrder('sushi').ok, 'um pedido por vez');
  assert.ok(fd.status().canCancel && /Preparando/.test(fd.status().lines[0]));
  assert.ok(fd.cancel().ok);
  assert.equal(Storage.getMoney(), 1000 - acai.price, 'reembolso total');
  localStorage.setItem('game_money', '3');
  assert.ok(!fd.placeOrder('churrasco').ok, 'sem dinheiro: recusado');
  localStorage.setItem('game_money', '1000');
  // pedido de verdade: o motoboy nasce NA FRENTE do restaurante, vai pelas faixas e chega até você
  healed = 0;
  res = fd.placeOrder('acai');
  assert.ok(res.ok);
  const seen = new Set();
  let spawnD = null, laneT = 0, t = 0, arrived = false;
  for (let i = 0; i < 30 * 120 && fd.order; i++) {
    t += 1 / 30;
    vs.update(1 / 30, {});
    fd.update(1 / 30, { playerPos: P });
    const o = fd.order;
    if (!o) break;
    seen.add(o.state);
    if (o.v && spawnD === null) { spawnD = Math.hypot(o.v.x - acai.spot.x, o.v.z - acai.spot.z); assert.equal(o.v.type, 'moto'); assert.ok(o.v.driver, 'motoboy montado na moto'); }
    if (o.state === 'rota' && o.v.ai) laneT += 1 / 30;
    if (o.state === 'esperando') { arrived = true; break; }
  }
  assert.ok(arrived, `chegou (estados: ${[...seen].join(',')})`);
  assert.ok(spawnD !== null && spawnD < 1.5, 'saiu da vaga em frente ao restaurante');
  assert.ok(seen.has('preparando') && seen.has('saindo') && seen.has('chegando'), [...seen].join(','));
  const o = fd.order;
  assert.ok(Math.hypot(o.v.x - P.x, o.v.z - P.z) < 6, `parou do seu lado (posição exata): ${Math.hypot(o.v.x - P.x, o.v.z - P.z).toFixed(2)} m`);
  assert.ok(fd.bag.visible, 'bag térmica nas costas do motoboy');
  assert.ok(/Chegou/.test(fd.status().lines[0]));
  assert.ok(toasts.some((x) => /saiu do Açaí da Orla/.test(x)) && toasts.some((x) => /chegou/.test(x)));
  // E perto da moto: pegar o pedido
  const take = fd.interactions({ x: o.v.x + 1, z: o.v.z }).find((q) => q.priority === 2);
  assert.ok(take && /Pegar o pedido/.test(take.label));
  take.action();
  assert.equal(fd.order, null);
  assert.equal(healed, acai.heal);
  assert.equal(fd.stats.delivered, 1);
  assert.ok(/Entregue/.test(fd.status().lines[0]));
  // depois ele vai embora pelo trânsito e some longe da câmera
  const v = o.v;
  assert.ok(v.ai && !v.script, 'voltou para a faixa');
  for (let i = 0; i < 30 * (DELIVERY.leaveMax + 2) && fd.leaving.length; i++) { vs.update(1 / 30, {}); fd.update(1 / 30, { playerPos: P }); }
  assert.ok(!v.active && !fd.leaving.length, 'moto devolvida ao pool');
  assert.ok(!fd.bag.visible);
});

test('Rodada 9 — motoboy segue você se você andar; moto destruída = reembolso; roubar a moto = lanche junto', async () => {
  noDom(); memStorage(); localStorage.setItem('game_money', '1000');
  const { FoodDelivery } = await import('../src/world/FoodDelivery.js');
  const { Storage } = await import('../src/utils/Storage.js');
  const { city, physicsWorld } = makeCity(900);
  const player = stubPlayer(-150, 100, physicsWorld);
  const P = player.group.position;
  const vs = new VehicleSystem({ scene: new THREE.Scene(), physics: { world: physicsWorld }, city, player });
  vs.setDensity(0, 0);
  const fd = new FoodDelivery({ scene: new THREE.Scene(), city, vehicles: vs, player, rand: seededRand(9) });
  let healed = 0; fd.heal = (n) => { healed += n; };
  const run = (sec, cond = () => false) => { for (let i = 0; i < 30 * sec; i++) { vs.update(1 / 30, {}); fd.update(1 / 30, { playerPos: P }); if (cond()) return true; } return false; };
  // 1) você anda enquanto ele vem: o alvo do script acompanha a posição atual
  assert.ok(fd.placeOrder('acai').ok);
  assert.ok(run(90, () => fd.order && fd.order.state === 'chegando'), 'entrou na reta final');
  P.x += 6;
  run(0.2);
  const s = fd.order.v.script;
  assert.ok(s && Math.abs(s.x - P.x) < 0.01 && Math.abs(s.z - P.z) < 0.01, 'vai até a posição exata atual');
  assert.ok(run(30, () => fd.order && fd.order.state === 'esperando'), 'chegou no novo ponto');
  assert.ok(Math.hypot(fd.order.v.x - P.x, fd.order.v.z - P.z) < 8, `perto do novo ponto: ${Math.hypot(fd.order.v.x - P.x, fd.order.v.z - P.z).toFixed(1)} m`);
  // 2) moto destruída no caminho: reembolso
  fd.handOver();
  run(1);
  const before = Storage.getMoney();
  assert.ok(fd.placeOrder('acai').ok);
  assert.ok(run(30, () => fd.order && fd.order.v));
  fd.order.v.burnt = true;
  run(0.1);
  assert.equal(fd.order, null);
  assert.equal(Storage.getMoney(), before, 'reembolso do pedido');
  assert.equal(fd.stats.refunds, 1);
  // 3) o jogador rouba a moto do motoboy: o lanche vem junto
  healed = 0;
  assert.ok(fd.placeOrder('acai').ok);
  assert.ok(run(30, () => fd.order && fd.order.v && fd.order.state !== 'preparando'), 'motoboy a caminho');
  const mv = fd.order.v;
  vs.current = mv;
  run(0.1);
  assert.equal(fd.order, null);
  assert.ok(healed > 0, 'comeu o lanche roubado');
  assert.ok(mv.active && !mv.keep, 'a moto fica com você');
  vs.current = null;
  // 4) morreu ou foi preso(a): pedido cancelado
  assert.ok(fd.placeOrder('acai').ok);
  fd.update(1 / 30, { playerPos: P, dead: true });
  assert.equal(fd.order, null);
});

test('Rodada 9 — celular: app Delivery (lista, pedir, status ao vivo, cancelar) e main.js ligado', async () => {
  noDom(); memStorage(); localStorage.setItem('game_money', '1000');
  const { Phone } = await import('../src/ui/Phone.js');
  const { FoodDelivery } = await import('../src/world/FoodDelivery.js');
  const { city } = makeCity(900);
  const fd = new FoodDelivery({ scene: new THREE.Scene(), city, vehicles: null, player: null });
  const phone = new Phone({});
  phone.delivery = fd;
  phone.isOpen = true;
  phone.cur = { app: 'home', sel: 0 };
  const home = phone._items();
  const idx = home.findIndex((a) => a.id === 'delivery');
  assert.ok(idx >= 0, 'app Delivery na tela inicial');
  phone.cur.sel = idx; phone.select();
  assert.equal(phone.cur.app, 'delivery');
  assert.equal(phone._items().length, 6);
  phone.cur.sel = phone._items().findIndex((r) => r.id === 'sushi');
  phone.select();
  assert.equal(phone.cur.app, 'delivery-loja');
  phone.cur.sel = 0; phone.select();                       // Pedir
  assert.equal(phone.cur.app, 'delivery-pedido');
  assert.ok(fd.order && fd.order.rest.id === 'sushi');
  assert.ok(phone._deliveryLines().some((l) => /Preparando/.test(l)));
  // status ao vivo: a cada mudança o app redesenha
  const v0 = fd.version;
  fd.update(0.6, {});
  fd.update(0.6, {});
  assert.ok(fd.version > v0);
  phone.cur.sel = 0; phone.select();                       // Cancelar
  assert.equal(fd.order, null);
  phone.back();
  assert.equal(phone.cur.app, 'delivery');
  assert.ok(!phone._items()[0].status, 'sem pedido ativo: só os restaurantes');
  // a tela 3D (celular na mão) desenha o app sem erro
  const calls = [];
  const ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : (k === 'measureText' ? () => ({ width: 10 }) : k === 'createLinearGradient' || k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => calls.push(k))), set: (o, k, v) => { o[k] = v; return true; } });
  for (const app of ['delivery', 'delivery-pedido']) { phone.cur = { app, sel: 0 }; phone.drawScreen(ctx, 256, 448); }
  phone.cur = { app: 'delivery-loja', sel: 0, rest: fd.menu()[0] };
  phone.drawScreen(ctx, 256, 448);
  assert.ok(calls.includes('fillText'));
  // main.js
  const main = fs.readFileSync(path.join(here, '..', 'src', 'main.js'), 'utf8');
  for (const sn of ['new FoodDelivery(', 'delivery.update(', 'phone.delivery = delivery', 'delivery.heal = (n) => playerHealth.health.heal(n)',
    'delivery.courierPos()', "delivery.placeOrder('pizza')", 'shopCrime, delivery]', 'delivery.restaurants']) {
    assert.ok(main.includes(sn), sn);
  }
  assert.ok(!/setTimeout\(\(\) => \{ playerHealth\.health\.heal\(40\)/.test(main), 'a pizza falsa (timer) saiu');
  const html = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
  assert.ok(html.includes('Delivery') && html.includes('boot-error'), 'controles + aviso de boot');
});

// ===========================================================================
// Rodada 10 — celular clicável, controle completo, polícia com tolerância, parceiro(a) que luta
// e vai na garupa, dragão fora da casa, sofá/cama/roda-gigante, morte nas portas da delegacia
// ===========================================================================
test('Rodada 10 — polícia: bater na viatura ou ficar na frente dela dá aviso; insistir (ou bater com tudo) dá estrela', async () => {
  noDom(); memStorage();
  const { Police, TOLERANCE } = await import('../src/world/Police.js');
  const { city, physicsWorld } = makeCity(900);
  const player = stubPlayer(3.5, 190, physicsWorld);
  const vs = new VehicleSystem({ scene: new THREE.Scene(), physics: { world: physicsWorld }, city, player });
  vs.setDensity(0, 0);
  const police = new Police({ scene: new THREE.Scene(), city, vehicles: vs, player, rand: seededRand(3) });
  const toasts = []; police.toast = (t) => toasts.push(t);
  const P = player.group.position;
  const ctx = { playerPos: P, inVehicle: false, vehicle: null, mounted: false, vehSpeed: 0, armed: false, aiming: false, dead: false, realDt: 1 / 30 };
  const cop = vs.spawn('policia', 3.5, 180, 0, { role: 'traffic', driver: { shirt: 0x1e3a6e } });
  assert.ok(cop && cop.police);
  // 1) parado na frente: a buzina da viatura vira aviso (giroflex + fala); no 3º aviso, 1 estrela
  vs.onHonkAtPlayer(cop);
  assert.equal(police.level, 0);
  assert.ok(cop.siren, 'giroflex pisca no aviso');
  assert.ok(/Saia da frente/.test(toasts.at(-1)) && /aviso/.test(toasts.at(-1)));
  for (let i = 0; i < 45; i++) police.update(1 / 30, ctx);
  assert.ok(!cop.siren, 'o giroflex apaga depois do aviso');
  vs.onHonkAtPlayer(cop);
  assert.ok(/Último aviso/.test(toasts.at(-1)));
  assert.equal(police.level, 0);
  vs.onHonkAtPlayer(cop);
  assert.equal(police.level, 1, 'insistiu: vêm prender');
  assert.ok(/atrapalhou a viatura/.test(toasts.at(-1)));
  police.clear(true, true);
  // 2) batida do SEU carro numa viatura (caminho real do VehicleSystem._impact)
  const car = vs.spawn('sedan', 3.5, 174, 0, { role: 'free' });
  vs.current = car; vs.state = 'driving';
  police.tol.strikes = 0;
  vs._impact(cop, 4, car);
  assert.equal(police.level, 0);
  assert.ok(/batida na viatura/.test(toasts.at(-1)));
  cop.crashCD = 0;
  vs._impact(cop, TOLERANCE.bumpHard + 1, car);                // forte conta 2 -> chega no limite
  assert.equal(police.level, 1, 'bateu de novo (forte): estrela');
  assert.ok(cop.driver, 'o policial não desce xingando como um civil');
  police.clear(true, true);
  // 3) batida com tudo: estrela na hora
  police.tol.strikes = 0; cop.crashCD = 0;
  vs._impact(cop, TOLERANCE.bumpWild + 2, car);
  assert.equal(police.level, 1);
  // 4) já procurado(a): bater na viatura esquenta (heat)
  const h0 = police.heat;
  cop.crashCD = 0;
  vs._impact(cop, 4, car);
  assert.ok(police.heat > h0);
  vs.current = null; vs.state = 'foot';
  // esquecem com o tempo
  police.clear(true, true);
  police.tol.strikes = 0;
  vs.onHonkAtPlayer(cop);
  police.time += TOLERANCE.forget + 1;
  vs.onHonkAtPlayer(cop);
  assert.equal(police.tol.strikes, 1, 'depois de um tempo os avisos zeram');
});

/** Parceiro(a) sem o GLB (Node): modelo vazio, animador e SeatPose de mentira. */
function fakeCompanion(Companion, opts) {
  const c = new Companion(opts);
  const model = new THREE.Group();
  c.group.add(model);
  const animator = { actions: {}, update() {}, fadeTo() {}, resumeState() {}, currentActionName: null };
  c.models.yasmin = { model, animator, seat: { bones: () => null, pose: () => null, apply() {} }, ready: true };
  c.id = 'yasmin'; c.name = 'Yasmin';
  c.group.visible = true;
  c.state = 'follow';
  return c;
}

test('Rodada 10 — parceiro(a): vida própria, mira e atira nos inimigos hostis, os inimigos miram nele(a); sem fogo amigo; morre e volta do hospital', async () => {
  noDom(); memStorage();
  const { Companion, COMPANION } = await import('../src/world/Companion.js');
  const { Enemies } = await import('../src/world/Enemies.js');
  const { city, physicsWorld } = makeCity(900);
  // tudo na avenida leste (z = 0): rua aberta, sem prédio no meio da linha de tiro
  const player = stubPlayer(66, -1, physicsWorld);
  const P = player.group.position;
  const damage = new DamageSys();
  const en = new Enemies({ scene: new THREE.Scene(), physics: { world: physicsWorld }, player, damage, seed: 4 });
  const fx = [];
  const weapons = { fxShot: (a, b, o) => fx.push(o) };
  const c = fakeCompanion(Companion, { scene: new THREE.Scene(), city, player });
  c.enemies = en; c.weapons = weapons;
  const said = []; c.toast = (t) => said.push(t);
  c.group.position.set(68, 0, -1);
  const tgt = damage.register(c.asDamageTarget());
  en.ally = { position: () => c.allyPos(), target: tgt };
  assert.equal(c.health.max, COMPANION.hp);
  // sem fogo amigo: o raio do jogador atravessa o(a) parceiro(a)
  const o = new THREE.Vector3(64, 1.25, -1), d = new THREE.Vector3(1, 0, 0);
  assert.ok(damage.raycast(o, d, 20, { exclude: null }), 'sem exclusão o raio acertaria');
  assert.equal(damage.raycast(o, d, 20, { exclude: [null, tgt] }), null, 'com a lista de amigos, não acerta');
  // inimigo hostil a 12 m
  const e = en.spawn('sindicato', 80, -1, -Math.PI / 2, { hostile: true });
  assert.ok(e && e.hostile);
  e.state = 'combat';
  let fired = 0;
  for (let i = 0; i < 30 * 8 && e.state !== 'dead'; i++) {
    c.update(1 / 30, { playerPos: P, playerYaw: 0 });
    if (c.gun.visible) fired++;
  }
  assert.ok(c.combat.shots > 0, `atirou: ${c.combat.shots}`);
  assert.ok(fired > 0, 'a pistola aparece na mão');
  assert.ok(e.health.hp < e.health.max || e.state === 'dead', 'acertou o inimigo');
  assert.ok(fx.length > 0 && fx.every((q) => q.sound === 'pistol'), 'efeito e som do tiro');
  // os inimigos atiram nele(a) quando ele(a) está bem mais perto que você
  c.group.position.set(100, 0, -1);
  P.set(60, 0, -1);
  const e2 = en.spawn('sindicato', 108, -1, -Math.PI / 2, { hostile: true });
  e2.state = 'combat';
  const hp0 = c.health.hp;
  for (let i = 0; i < 30 * 12 && c.health.hp === hp0; i++) en.update(1 / 30, { playerPos: P });
  assert.ok(c.health.hp < hp0, 'o(a) parceiro(a) leva tiro');
  // vida zerada: cai, vai para o hospital, ninguém mira mais nele(a); depois volta
  c.health.damage(9999, {});
  assert.ok(c.dead && c.state === 'ko');
  assert.equal(c.allyPos(), null);
  assert.ok(!tgt.enabled(), 'fora do DamageSystem enquanto caído(a)');
  assert.equal(c.call(), false, 'no hospital não atende');
  assert.ok(said.some((t) => /hospital/.test(t)));
  for (let i = 0; i < 30 * (COMPANION.hospitalT + 2); i++) c.update(1 / 30, { playerPos: P });
  assert.ok(!c.dead && c.health.hp === c.health.max, 'teve alta com a vida cheia');
  assert.ok(said.some((t) => /teve alta/.test(t)));
});

test('Rodada 10 — parceiro(a) sobe na garupa da moto Twister e do dragão e desce junto', async () => {
  noDom(); memStorage();
  const { Companion } = await import('../src/world/Companion.js');
  const player = stubPlayer(0, 0);
  const c = fakeCompanion(Companion, { scene: new THREE.Scene(), player });
  c.group.position.set(3, 0, 0);
  const moto = { isMounted: true, group: new THREE.Group(), leanGroup: new THREE.Group(), speed: 0 };
  moto.group.add(moto.leanGroup);
  moto.group.position.set(1, 0, 0);
  const dragon = { isMounted: false, group: new THREE.Group() };
  const ctx = () => ({ playerPos: player.group.position, mounted: moto.isMounted || dragon.isMounted, moto, dragon });
  c.update(1 / 30, ctx());
  assert.equal(c.state, 'toMount');
  for (let i = 0; i < 30 * 5 && c.state !== 'mount'; i++) c.update(1 / 30, ctx());
  assert.equal(c.state, 'mount');
  assert.ok(c.riding && c.following && !c.inCar);
  // a moto anda: a garupa vai junto
  for (let i = 0; i < 30; i++) { moto.group.position.x += 0.5; c.update(1 / 30, ctx()); }
  assert.ok(Math.abs(c.group.position.x - moto.group.position.x) < 1.5, 'acompanha a moto');
  assert.equal(c.trafficPerson(), null);
  assert.equal(c.sendHome(), false, 'na garupa não vai para casa');
  moto.isMounted = false;
  c.update(1 / 30, ctx());
  assert.equal(c.state, 'follow', 'desceu junto');
  // dragão
  dragon.isMounted = true; dragon.group.position.set(c.group.position.x + 6, 0, 0);
  c.update(1 / 30, ctx());
  assert.equal(c.state, 'toMount');
  assert.equal(c.mountKind, 'dragon');
  for (let i = 0; i < 30 * 5 && c.state !== 'mount'; i++) c.update(1 / 30, ctx());
  assert.equal(c.state, 'mount');
  dragon.isMounted = false;
  c.update(1 / 30, ctx());
  assert.equal(c.state, 'follow');
  // longe demais: espera
  moto.isMounted = true; moto.group.position.set(200, 0, 0);
  c.update(1 / 30, ctx());
  assert.equal(c.state, 'wait');
});

test('Rodada 10.1 — garupa colada no piloto: quadril dela 0,30 m atrás do dele, mãos na cintura dele, pés nas pedaleiras', async () => {
  noDom(); memStorage();
  const { Companion, PILLION } = await import('../src/world/Companion.js');
  const player = stubPlayer(0, 0);
  // piloto com um osso de quadril de verdade, dentro do leanGroup da moto
  const moto = { isMounted: true, group: new THREE.Group(), leanGroup: new THREE.Group(), speed: 0 };
  moto.group.add(moto.leanGroup);
  moto.group.position.set(10, 0, 5);
  moto.group.rotation.y = 0.7;
  const model = new THREE.Group();
  const hips = new THREE.Bone(); hips.name = 'mixamorig:Hips'; hips.position.set(0, 0.78, 0);
  model.add(hips);
  player.group.add(model);
  player.model = model;
  moto.leanGroup.add(player.group);
  player.group.position.set(0, 0.04, -0.22);
  const c = fakeCompanion(Companion, { scene: new THREE.Scene(), player });
  c.mountKind = 'moto';
  const spec = c._pillionSpec(moto.leanGroup);
  assert.ok(Math.abs(spec.seat[1] - (0.04 + 0.78 + PILLION.up)) < 1e-6, `altura do quadril dela = a dele: ${spec.seat[1]}`);
  assert.ok(Math.abs(spec.seat[2] - (-0.22 - PILLION.backMoto)) < 1e-6, `logo atrás dele: ${spec.seat[2]}`);
  for (const hnd of spec.hands) assert.ok(Math.abs(hnd[2] - (-0.22 - 0.06)) < 1e-6 && Math.abs(Math.abs(hnd[0]) - 0.19) < 1e-6, 'mãos na cintura dele');
  for (const f of spec.feet) assert.ok(f[1] >= 0.28 && f[1] < spec.seat[1] - 0.4 && f[2] > spec.seat[2], 'pés nas pedaleiras, embaixo e à frente do quadril');
  assert.ok(spec.seat[2] > -0.7 + 0.1 && spec.seat[1] < 1.06 - 0.15, 'mais à frente e mais baixa que a garupa fixa antiga (z -0,7, y 1,06)');
  c._dismount(false);
  assert.equal(c._pSpec, null, 'ao descer, recalcula na próxima vez');
});

test('Rodada 10 — ninguém atravessa ninguém: dragão fora do lote da casa, ator empurrado para fora da parede', async () => {
  noDom(); memStorage();
  const { pushOutStatic, keepApart } = await import('../src/core/Separation.js');
  const { StaticObstacles } = await import('../src/world/vehicles/VehicleCollision.js');
  const world = new CANNON.World();
  const wall = new CANNON.Body({ mass: 0 });
  wall.addShape(new CANNON.Box(new CANNON.Vec3(5, 1.5, 0.1)));
  wall.position.set(0, 1.5, 0);
  world.addBody(wall);
  const obs = new StaticObstacles({ cell: 10 });
  obs.rebuild(world, () => 0, () => false);
  const p = { x: 1, z: 0.05 };
  const moved = pushOutStatic(obs, p, 0.3, 0, 1.6);
  assert.ok(moved > 0 && Math.abs(p.z) >= 0.399, `saiu da parede: z=${p.z.toFixed(3)}`);
  const q = { x: 0.2, z: 0 };
  assert.ok(keepApart(q, { x: 0, z: 0 }, 0.75) && Math.hypot(q.x, q.z) >= 0.749);
  // lote da casa
  const { PlayerHouse, HOUSE } = await import('../src/world/PlayerHouse.js');
  const { city } = makeCity(900);
  const house = new PlayerHouse({ scene: new THREE.Scene(), city });
  const L = HOUSE.lot;
  const d = { x: (L.x0 + L.x1) / 2, z: (L.z0 + L.z1) / 2 };
  assert.ok(house.inLot(d.x, d.z));
  assert.ok(house.pushOutOfLot(d, 5));
  assert.ok(!house.inLot(d.x, d.z), 'o dragão sai do lote');
  assert.equal(house.pushOutOfLot(d, 5), false, 'já está fora');
  const main = fs.readFileSync(path.join(here, '..', 'src', 'main.js'), 'utf8');
  assert.ok(main.includes('keepBodiesApart(delta)') && main.includes('house.pushOutOfLot(dp, 5)'));
});

test('Rodada 10 — sofá, cama e roda-gigante: sentado(a) EM CIMA (não dentro); cabine aberta com banco', async () => {
  const ph = fs.readFileSync(path.join(here, '../src/world/PlayerHouse.js'), 'utf8');
  const seatY = Number(ph.match(/const SOFA_SPEC = \{ kind: 'chair', seat: \[0, ([\d.]+)/)[1]);
  assert.ok(seatY >= 0.54 + 0.1, `quadril acima da almofada (topo 0,54): ${seatY}`);
  const lieY = Number(ph.match(/const BED_LIE_Y = ([\d.]+)/)[1]);
  assert.ok(lieY >= 0.645 + 0.15, `deitado(a) acima do edredom (topo 0,645): ${lieY}`);
  const { RIDE_SPEC } = await import('../src/world/Beach.js');
  assert.ok(RIDE_SPEC.seat[1] >= 0.42 + 0.1, 'quadril acima do banco da cabine');
  for (const f of RIDE_SPEC.feet) assert.ok(Math.abs(f[2]) < 0.6 && f[1] > 0.02, 'pés dentro da cabine, no piso');
  assert.ok(Math.abs(RIDE_SPEC.seat[2]) < 0.6);
  const bsrc = fs.readFileSync(path.join(here, '../src/world/Beach.js'), 'utf8');
  assert.ok(bsrc.includes('banco (fundo, +z)') && !bsrc.includes('BoxGeometry(1.7, 1.5, 1.3)'), 'cabine aberta, não um bloco maciço');
  const cc = fs.readFileSync(path.join(here, '../src/player/CharacterController.js'), 'utf8');
  assert.ok(cc.includes('r.y < -this.height / 2 + 0.45'), 'rampa só com o contato sob os pés (não escala parede/porta)');
});

test('Rodada 10 — celular abre pelo botão; controle Xbox: pausa, menus, mapa, conversa, buzina, ARSENAL; documento de controles; $100 mil', async () => {
  const phs = fs.readFileSync(path.join(here, '../src/ui/Phone.js'), 'utf8');
  assert.match(phs, /badge\.addEventListener\('click'/, 'o botão 📱 abre o celular');
  const css = fs.readFileSync(path.join(here, '..', 'style.css'), 'utf8');
  assert.ok(!/#phone-badge \{[^}]*pointer-events: none/.test(css), 'o botão recebe clique');
  const ui = fs.readFileSync(path.join(here, '../src/ui/UIManager.js'), 'utf8');
  for (const s of ['padState.btnStart', 'cycleTab', '_padMenus', 'this.toggleMap', 'this.talk()', 'this.moto.startHorn()', 'this.moto.toggleHeadlight()', 'this.arsenal && this.arsenal.shopActive', 'this.missions.tryStart()']) {
    assert.ok(ui.includes(s), s);
  }
  const inp = fs.readFileSync(path.join(here, '../src/Input.js'), 'utf8');
  for (const s of ['btnRS', 'dUp', 'dRight', 'yHeld', 'btnLB']) assert.ok(inp.includes(s), s);
  // o D-pad a pé virou atalho (o analógico anda)
  noDom();
  const { Input } = await import('../src/Input.js');
  const inpObj = Object.create(Input.prototype);
  inpObj.keys = {}; inpObj.joystick = { x: 0, y: 0 }; inpObj.captureArrows = false; inpObj.weaponMode = false; inpObj.setMode = () => {};
  const btn = (on) => ({ pressed: on, value: on ? 1 : 0 });
  const pad = { axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => btn(false)) };
  inpObj.getGamepad = () => pad;
  pad.buttons[12] = btn(true);
  assert.equal(inpObj.getMovement().forward, 0, 'D-pad não anda');
  pad.buttons[12] = btn(false); pad.axes[1] = -1;
  assert.ok(inpObj.getMovement().forward > 0.9, 'analógico anda');
  pad.buttons[0] = btn(true); inpObj.captureArrows = true;
  assert.ok(!inpObj.getMovement().isRunning, 'celular aberto: A não corre');
  inpObj.captureArrows = false;
  assert.ok(inpObj.getMovement().isRunning, 'celular fechado: A corre');
  const { PauseMenu } = await import('../src/ui/PauseMenu.js');
  const pm = new PauseMenu({});
  pm.canPause = true; pm.pause();
  const t0 = pm.tab; pm.cycleTab(1);
  assert.notEqual(pm.tab, t0, 'LB/RB trocam a aba');
  const doc = fs.readFileSync(path.join(here, '..', 'docs', 'CONTROLES.md'), 'utf8');
  for (const s of ['Controle', 'Teclado', 'Moto Twister', 'Helicóptero', 'Dragão', 'Celular', 'Armas', 'Menu', 'View', 'D-pad']) assert.ok(doc.includes(s), s);
  const main = fs.readFileSync(path.join(here, '..', 'src', 'main.js'), 'utf8');
  assert.ok(main.includes("localStorage.getItem('game_bonus_100k')") && main.includes('100000 - m'), 'saldo de $100 mil');
  for (const s of ['companion.enemies = enemies', 'weapons.friendlyTargets = [companion.damageTarget]', 'enemies.ally =', 'moto, dragon,', 'ui.footShortcuts']) assert.ok(main.includes(s), s);
});

// ===========================================================================
// Rodada 11 — parceiro(a) corta caminho, corpo nunca dentro da parede, dono da ARSENAL revida
// ===========================================================================
test('Rodada 11 — parceiro(a) vai pelo caminho mais curto (corta as voltas que você deu) e só contorna o que bloqueia', async () => {
  noDom(); memStorage();
  const { Companion } = await import('../src/world/Companion.js');
  const { segmentClear } = await import('../src/core/Separation.js');
  const { StaticObstacles } = await import('../src/world/vehicles/VehicleCollision.js');
  const world = new CANNON.World();
  const wall = new CANNON.Body({ mass: 0 });
  wall.addShape(new CANNON.Box(new CANNON.Vec3(4, 1.5, 0.15)));     // muro de 8 m em z = 10
  wall.position.set(0, 1.5, 10);
  world.addBody(wall);
  const obs = new StaticObstacles({ cell: 10 });
  obs.rebuild(world, () => 0, () => false);
  assert.ok(segmentClear(obs, -10, 0, 10, 0, 0.3, 0), 'campo aberto: livre');
  assert.ok(!segmentClear(obs, 0, 0, 0, 20, 0.3, 0), 'atravessar o muro: bloqueado');
  const player = stubPlayer(0, 0);
  const c = fakeCompanion(Companion, { scene: new THREE.Scene(), player, vehicles: { obstacles: obs } });
  c.group.position.set(0, 0, 0);
  const P = player.group.position;
  // você deu uma volta grande (zigue-zague longe) e parou a 18 m em linha reta, sem nada no meio
  const walkTo = (x, z, steps = 30) => {
    const x0 = P.x, z0 = P.z;
    for (let i = 1; i <= steps; i++) { P.set(x0 + ((x - x0) * i) / steps, 0, z0 + ((z - z0) * i) / steps); c.update(0.001, { playerPos: P, playerYaw: 0 }); }
  };
  c.group.position.set(0, 0, 0);
  walkTo(-15, -15); walkTo(15, -15); walkTo(18, 0);
  c.group.position.set(0, 0, 0);
  c._shortT = 0;
  c.update(1 / 30, { playerPos: P, playerYaw: 0 });
  assert.equal(c.crumbs.length, 1, 'joga fora o zigue-zague');
  assert.ok(Math.abs(c.crumbs[0].x - P.x) < 0.01 && Math.abs(c.crumbs[0].z - P.z) < 0.01, 'vai reto até você');
  let path = 0, last = c.group.position.clone();
  for (let i = 0; i < 30 * 6 && c.group.position.distanceTo(P) > 2.4; i++) { c.update(1 / 30, { playerPos: P, playerYaw: 0 }); path += c.group.position.distanceTo(last); last.copy(c.group.position); }
  assert.ok(path < 18 * 1.15, `andou quase em linha reta: ${path.toFixed(1)} m (os seus passos tinham ~80 m)`);
  // agora com o muro entre vocês: segue o seu trajeto até onde dá para ver e corta dali
  c.crumbs.length = 0;
  c.group.position.set(0, 0, 0);
  P.set(0, 0, 0);
  walkTo(7, 5, 20); walkTo(7, 15, 20); walkTo(0, 20, 20);
  c.group.position.set(0, 0, 0);
  c._shortT = 0;
  c.update(1 / 30, { playerPos: P, playerYaw: 0 });
  const first = c.crumbs[0];
  assert.ok(c.crumbs.length > 1, 'não atravessa o muro');
  assert.ok(segmentClear(obs, 0, 0, first.x, first.z, 0.3, 0), 'próximo ponto visível dali');
  assert.ok(Math.hypot(first.x, first.z) > 3, `pulou os passos do começo (próximo ponto a ${Math.hypot(first.x, first.z).toFixed(1)} m)`);
  assert.ok(c.stats.shortcuts >= 2);
});

test('Rodada 11 — o corpo do jogador nunca fica dentro da parede das lojas; portas automáticas fora da grade', async () => {
  noDom(); memStorage();
  const { pushOutStatic } = await import('../src/core/Separation.js');
  const { StaticObstacles } = await import('../src/world/vehicles/VehicleCollision.js');
  const { GunShop } = await import('../src/world/GunShop.js');
  const { PhysicsWorld } = await import('../src/physics/Physics.js');
  const physics = new PhysicsWorld();
  const arsenal = new GunShop({ scene: new THREE.Scene(), physics });
  const obs = new StaticObstacles({ cell: 10 });
  obs.rebuild(physics.world, () => 0, (b) => b.isDoor);
  const d = arsenal.def;
  // no meio da parede lateral (fina, 0,3 m) e de frente para a vitrine
  for (const p0 of [{ x: d.x + d.w / 2 - 0.15, z: d.z }, { x: d.x - d.w / 2 + 0.15, z: d.z + 1 }, { x: d.x + 4, z: d.z - d.d / 2 + 0.15 }]) {
    const p = { ...p0 };
    assert.ok(pushOutStatic(obs, p, 0.33, 0, 1.5) > 0, 'estava dentro da parede');
    assert.equal(pushOutStatic(obs, { ...p }, 0.33, 0, 1.5), 0, `saiu da parede (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`);
  }
  // rampa inclinada não empurra (anda por cima)
  const w2 = new CANNON.World();
  const ramp = new CANNON.Body({ mass: 0 });
  ramp.addShape(new CANNON.Box(new CANNON.Vec3(2, 0.1, 3)));
  ramp.position.set(0, 1, 0); ramp.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), 0.35);
  w2.addBody(ramp);
  const o2 = new StaticObstacles({ cell: 10 }); o2.rebuild(w2, () => 0);
  assert.equal(pushOutStatic(o2, { x: 0, z: 0 }, 0.33, 0.4, 1.5), 0);
  const main = fs.readFileSync(path.join(here, '..', 'src', 'main.js'), 'utf8');
  assert.ok(main.includes('pushOutStatic(vehicles.obstacles, q, (player.radius || 0.35) * 0.95, feet, 1.5)'), 'aplicado ao jogador a cada quadro');
  const vsrc = fs.readFileSync(path.join(here, '../src/world/vehicles/VehicleSystem.js'), 'utf8');
  assert.ok(vsrc.includes('b.isVehicle || b.isDoor'));
  const phs = fs.readFileSync(path.join(here, '../src/world/PlayerHouse.js'), 'utf8');
  assert.ok((phs.match(/isDoor = true/g) || []).length >= 2, 'portas e porta de correr marcadas');
});

test('Rodada 11 — o dono da ARSENAL não se rende: saca a espingarda, atira em você e só acalma quando você vai embora', async () => {
  noDom(); memStorage();
  localStorage.setItem('game_money', '100');
  const { ShopCrime, ARMED_CLERK } = await import('../src/world/ShopCrime.js');
  const { GunShop } = await import('../src/world/GunShop.js');
  const { Storage } = await import('../src/utils/Storage.js');
  const arsenal = new GunShop({ scene: new THREE.Scene() });
  const crimes = [], toasts = [], fx = [];
  let hurt = 0;
  const sc = new ShopCrime({
    scene: new THREE.Scene(),
    shops: [{ shop: arsenal, clerk: arsenal.clerk, register: [2.4, 1.2, 3.6, 0.42, 0.16, 0.35], name: 'ARSENAL', armed: true }],
    rand: () => 0.3,
  });
  sc.onCrime = (s) => crimes.push(s);
  sc.toast = (t) => toasts.push(t);
  sc.shootPlayer = (dmg) => { hurt += dmg; };
  sc.fx = (a, b, o) => fx.push(o);
  const e = sc.list[0];
  assert.equal(e.health.max, ARMED_CLERK.hp, 'mais resistente que a atendente');
  const d = arsenal.def;
  const pp = new THREE.Vector3(d.x, 0, d.z - 1);
  const c = sc.clerkWorld(e);
  const aimFrom = new THREE.Vector3(pp.x, 1.6, pp.z);
  const aimDir = new THREE.Vector3(c.x, c.y + 1.2, c.z).sub(aimFrom).normalize();
  for (let i = 0; i < 30 * 5; i++) { arsenal.update(pp, 1 / 30); sc.update(1 / 30, { playerPos: pp, armed: true, aiming: true, aimDir, aimFrom }); }
  assert.ok(e.hostileT > 0 && !e.robbed, 'não entregou o dinheiro: partiu para cima');
  assert.ok(e.handsUp < 0.1, 'não levantou as mãos');
  assert.ok(e.gun.visible, 'espingarda na mão');
  assert.ok(sc.stats.clerkShots >= 3 && hurt > 0, `atirou em você (${sc.stats.clerkShots} tiros, ${hurt} de dano)`);
  assert.ok(fx.every((o) => o.sound === 'shotgun'), 'som de espingarda');
  assert.ok(crimes.includes(2) && toasts.some((t) => /chumbo/.test(t)));
  assert.ok(arsenal.blocked, 'não vende para quem tentou assaltar');
  assert.equal(Storage.getMoney(), 100, 'nada de dinheiro do caixa');
  // longe: guarda a arma
  const far = new THREE.Vector3(d.x + 60, 0, d.z);
  const shots = sc.stats.clerkShots;
  for (let i = 0; i < 30 * (ARMED_CLERK.calmT + 1); i++) sc.update(1 / 30, { playerPos: far });
  assert.ok(e.hostileT === 0 && !e.gun.visible && sc.stats.clerkShots === shots, 'acalmou e não atira de longe');
  // atirar nele também faz revidar (e ele pode morrer)
  e.health.reset();
  sc._hurt(e, 30, { weapon: 'pistola' });
  assert.ok(e.alive && e.hostileT > 0, 'levou tiro: revida');
  sc._hurt(e, 999, { weapon: 'pistola' });
  assert.ok(!e.alive && !e.gun.visible && crimes.includes(3));
  // longe por 60 s: tudo volta
  for (let i = 0; i < 62; i++) sc.update(1, { playerPos: new THREE.Vector3(d.x + 400, 0, d.z) });
  assert.ok(e.alive && !arsenal.blocked && !e.fought);
  const main = fs.readFileSync(path.join(here, '..', 'src', 'main.js'), 'utf8');
  assert.ok(main.includes("name: 'ARSENAL', icon: '🔫', cash: [600, 1200], armed: true") && main.includes('shopCrime.shootPlayer ='));
});

// ===========================================================================
// Rodada 12 — roda-gigante a dois, cachorro espera, velocímetro da Honda, zoom da luneta
// ===========================================================================
test('Rodada 12 — roda-gigante: parceiro(a) senta do seu lado na MESMA cabine e desce junto', async () => {
  noDom(); memStorage();
  const { Companion } = await import('../src/world/Companion.js');
  const { rideSpec, RIDE_SIDE } = await import('../src/world/Beach.js');
  assert.ok(rideSpec(-RIDE_SIDE).seat[0] < 0 && rideSpec(RIDE_SIDE).seat[0] > 0, 'um de cada lado do banco');
  for (const s of [rideSpec(-RIDE_SIDE), rideSpec(RIDE_SIDE)]) for (const f of s.feet) assert.ok(Math.abs(f[0]) < 0.8, 'pés dentro da cabine (1,7 m)');
  const player = stubPlayer(0, 0);
  const c = fakeCompanion(Companion, { scene: new THREE.Scene(), player });
  c.group.position.set(2, 0, 0);
  const cab = new THREE.Vector3(5, 20, 3);
  const beach = { ride: { cabin: 0 }, rideFrame: (out) => out.compose(cab, new THREE.Quaternion(), new THREE.Vector3(1, 1, 1)) };
  c.update(1 / 30, { playerPos: player.group.position, beach });
  assert.equal(c.state, 'ferris');
  c.update(1 / 30, { playerPos: player.group.position, beach });
  assert.ok(c.group.position.distanceTo(cab) < 1.2, `dentro da cabine (${c.group.position.distanceTo(cab).toFixed(2)} m do centro do banco)`);
  assert.ok(c.riding && c.following && c.interactions(c.group.position) === null && c.trafficPerson() === null);
  cab.y = 35;
  c.update(1 / 30, { playerPos: player.group.position, beach });
  assert.ok(Math.abs(c.group.position.y - 35) < 1.2, 'sobe com a cabine');
  beach.ride = null;
  c.update(1 / 30, { playerPos: player.group.position, beach });
  assert.equal(c.state, 'follow', 'desceu junto');
  assert.ok(c.group.position.distanceTo(player.group.position) < 2, 'no píer, do seu lado');
});

test('Rodada 12 — cachorro espera no chão quando você está num veículo / roda-gigante (não voa atrás)', async () => {
  noDom(); memStorage();
  const { Dogs } = await import('../src/world/Dogs.js');
  const player = stubPlayer(0, 0);
  const dogs = new Dogs({ scene: new THREE.Scene(), player });
  const model = new THREE.Group(); model.visible = true;
  dogs.activeCompanion = { model, actions: {}, currentAction: 'idle', baseYOffset: 0, runSpeed: 7.6, walkSpeed: 2.8, mixer: null };
  dogs.groundAt = () => 0;
  model.position.set(3, 0, 0);
  dogs.hold = true;
  player.group.position.set(40, 25, 0);          // na roda-gigante, lá em cima
  for (let i = 0; i < 60; i++) dogs.update(1 / 30);
  assert.ok(model.position.distanceTo(new THREE.Vector3(3, 0, 0)) < 1e-6, 'ficou parado no chão esperando');
  // estava voando antes (versão antiga): desce para o chão
  model.position.set(3, 18, 0);
  dogs.update(1 / 30);
  assert.equal(model.position.y, 0);
  // você voltou a pé, longe: ele aparece do seu lado
  dogs.hold = false;
  player.group.position.set(200, 0, 0);
  dogs.update(1 / 30);
  assert.ok(Math.hypot(model.position.x - 200, model.position.z) < 4, 'alcança você');
  const main = fs.readFileSync(path.join(here, '..', 'src', 'main.js'), 'utf8');
  assert.ok(main.includes('dogs.hold = vehicles.controlsPlayer || moto.isMounted || posed()'));
});

test('Rodada 12 — velocímetro da Honda Twister 300 e zoom da luneta em fases (2x, 4x, 7x, 12x)', async () => {
  const vsrc = fs.readFileSync(path.join(here, '../src/world/vehicles/VehicleSystem.js'), 'utf8');
  assert.ok(vsrc.includes('ctx.moto && ctx.moto.isMounted && !driving') && vsrc.includes("classList.toggle('moto'"), 'HUD de velocidade também na moto do jogador');
  // HUD lógico (sem DOM): simula os elementos
  noDom(); memStorage();
  const els = {};
  const mk = () => ({ textContent: '', style: {}, classList: { toggle() {}, remove() {} } });
  const hud = { style: {}, classList: { on: new Set(), toggle(c, v) { if (v) this.on.add(c); else this.on.delete(c); }, remove() {} }, querySelector: (q) => (els[q] || (els[q] = mk())) };
  const vs = new VehicleSystem({ scene: new THREE.Scene(), player: stubPlayer(0, 0) });
  vs._hudEl = hud; vs._hintEl = { innerHTML: '', style: {} };
  vs._hud(1 / 30, { moto: { isMounted: true, speed: 50, maxSpeed: 42, boostSpeed: 62 }, playing: true });
  assert.equal(hud.style.display, 'block');
  assert.equal(els.b.textContent, String(Math.round(50 * 3.6)), '180 km/h');
  assert.ok(/TURBO/.test(els.span.textContent));
  assert.ok(hud.classList.on.has('moto'));
  vs._hud(1 / 30, { moto: { isMounted: false }, playing: true });
  assert.equal(hud.style.display, 'none');
  // luneta
  const { WeaponSystem, SCOPE_ZOOM } = await import('../src/world/WeaponSystem.js');
  assert.ok(SCOPE_ZOOM.length >= 4 && SCOPE_ZOOM.every((z, i) => i === 0 || z.fov < SCOPE_ZOOM[i - 1].fov), 'cada fase aproxima mais');
  const oc = { scope: 1, scopeFov: 0, onScopeWheel: null };
  const ws = Object.create(WeaponSystem.prototype);
  ws.orbitCamera = oc; ws.scopeLevel = 1; ws._audio = () => null;
  oc.scopeFov = SCOPE_ZOOM[1].fov;
  assert.equal(ws.zoomScope(1), 2); assert.equal(oc.scopeFov, SCOPE_ZOOM[2].fov);
  ws.zoomScope(1); ws.zoomScope(1); ws.zoomScope(1);
  assert.equal(ws.scopeLevel, SCOPE_ZOOM.length - 1, 'para no zoom máximo');
  ws.zoomScope(-1); ws.zoomScope(-1); ws.zoomScope(-1); ws.zoomScope(-1);
  assert.equal(ws.scopeLevel, 0, 'e no mínimo');
  const rig = fs.readFileSync(path.join(here, '../src/player/OrbitCameraRig.js'), 'utf8');
  assert.ok(rig.includes('this.onScopeWheel(dir)') && rig.includes('this._scopeFov / 68'), 'rodinha troca o zoom; sensibilidade cai com o zoom');
  const wsrc = fs.readFileSync(path.join(here, '../src/world/WeaponSystem.js'), 'utf8');
  assert.ok(wsrc.includes('if (edge(12)) this.zoomScope(1)'), 'D-pad no controle');
});

// ===========================================================================
// Rodada 13 — todas as animações no esqueleto da Yasmin (arquivos reais)
// ===========================================================================
test('Rodada 13 — cada animação configurada carrega (GLB e FBX), casa com os ossos da Yasmin e deixa ela em pé', async () => {
  noDom(); memStorage();
  if (typeof globalThis.self === 'undefined') globalThis.self = globalThis;
  const { CONFIG } = await import('../src/config.js');
  const { CharacterAnimator, parseAnimationClips, normalizeBoneName, ONE_SHOT_ACTIONS } = await import('../src/player/CharacterAnimator.js');
  const root = path.join(here, '..');
  const bytes = (u) => { const b = fs.readFileSync(path.join(root, decodeURI(u).replace(/^\.\//, ''))); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
  const L = new GLTFLoader();
  L.register(() => ({ name: 'sem_textura', loadTexture: () => Promise.resolve(null) }));
  const warn = console.warn; console.warn = () => {};
  const g = await new Promise((res, rej) => L.parse(bytes(CONFIG.ACTIVE_MODEL), '', res, rej));
  const model = g.scene;
  const anim = new CharacterAnimator(L);
  anim.bindModel(model);
  const bone = (k) => { let b = null; model.traverse((o) => { if (!b && o.isBone && normalizeBoneName(o.name) === k) b = o; }); return b; };
  const B = { hips: bone('hips'), head: bone('head'), lf: bone('leftfoot'), rf: bone('rightfoot') };
  model.updateMatrixWorld(true);
  const W = (b) => b.getWorldPosition(new THREE.Vector3());
  const H = W(B.head).y - Math.min(W(B.lf).y, W(B.rf).y);
  const all = { ...CONFIG.ANIMATIONS, ...CONFIG.EXTRA_ANIMATIONS };
  const needed = ['idle', 'walk', 'run', 'falling', 'stairs', 'jump', 'victory', 'excited', 'dance_macarena', 'hiphop', 'punch', 'boxing', 'kick', 'kick2', 'kiss'];
  for (const k of needed) assert.ok(all[k], `animação configurada: ${k}`);
  for (const u of Object.values(all)) assert.ok(!/Animações FBX\/GLB\/|anim_boxing\.glb|anim_dwarf2\.glb/.test(u), `não usa as cópias quebradas: ${u}`);
  const report = [];
  for (const [name, url] of Object.entries(all)) {
    const clips = await parseAnimationClips(bytes(url), url, L);
    assert.ok(clips.length > 0, `${name}: clipe dentro de ${url}`);
    anim.rawClips[name] = clips[0];
    anim.createAction(name, clips[0]);
    const clip = anim.retargetedClips[name];
    assert.ok(clip && clip.tracks.length >= 50, `${name}: ${clip ? clip.tracks.length : 0} trilhas casam com os ossos da Yasmin`);
    // pose em 5 instantes: tronco em pé (cabeça acima do quadril) e cabeça bem acima dos pés
    const mixer = new THREE.AnimationMixer(model);
    const act = mixer.clipAction(clip); act.play();
    const ups = [], hs = [];
    for (const f of [0.05, 0.25, 0.5, 0.75, 0.95]) {
      mixer.setTime(clip.duration * f);
      model.updateMatrixWorld(true);
      const hd = W(B.head), hp = W(B.hips);
      ups.push(hd.clone().sub(hp).normalize().y);
      hs.push((hd.y - Math.min(W(B.lf).y, W(B.rf).y)) / H);
    }
    act.stop(); mixer.uncacheRoot(model);
    for (const [b, q] of anim.bindPose) b.quaternion.copy(q);
    for (const [b, p] of anim.bindPositions) b.position.copy(p);
    report.push(`${name} up ${Math.min(...ups).toFixed(2)} h ${Math.min(...hs).toFixed(2)}`);
    assert.ok(ups[0] > 0.8 && hs[0] > 0.8, `${name}: começa em pé (up ${ups[0].toFixed(2)}, altura ${hs[0].toFixed(2)})`);
    if (name !== 'falling') {
      assert.ok(Math.min(...ups) > 0.4, `${name}: não deita nem vira de cabeça para baixo (${ups.map((x) => x.toFixed(2))})`);
      assert.ok(Math.min(...hs) > 0.55, `${name}: pernas para baixo (${hs.map((x) => x.toFixed(2))})`);
    }
    // quadril não "voa": clipe em centímetros (stairs) convertido para a escala dela
    const hp = clip.tracks.find((t) => t.name.endsWith('.position') && normalizeBoneName(t.name.split('.')[0]) === 'hips');
    if (hp) {
      const rest = anim.bindPositions.get(B.hips);
      let maxD = 0;
      for (let i = 0; i < hp.values.length; i += 3) maxD = Math.max(maxD, Math.hypot(hp.values[i] - rest.x, hp.values[i + 1] - rest.y, hp.values[i + 2] - rest.z));
      assert.ok(maxD < 1.2, `${name}: quadril se mexe no máximo ${maxD.toFixed(2)} (sem andar sozinho)`);
    }
    const once = ONE_SHOT_ACTIONS.includes(name);
    assert.equal(anim.actions[name].loop === THREE.LoopOnce, once, `${name}: ${once ? 'toca uma vez' : 'repete'}`);
  }
  console.warn = warn;
  // FBX do Mixamo sem correção; GLB do Blender com correção (decidido sozinho)
  assert.equal(anim._needsHipFix(anim.rawClips.punch), false);
  assert.equal(anim._needsHipFix(anim.rawClips.idle), true);
  fs.writeFileSync(path.join(here, 'anim_report.txt'), report.join('\n'));
});

test('Rodada 13 — pulo, golpes em sequência (soco → chute → combo → chute giratório) e beijo ligados', async () => {
  noDom(); memStorage();
  const { Melee, MELEE } = await import('../src/player/Melee.js');
  const damage = new DamageSys();
  const hpT = new (await import('../src/core/Combat.js')).Health(100);
  const dummy = damage.register({ id: 'boneco', kind: 'npc', health: hpT, spheres: () => [[0, 1.2, 1.2, 0.35, 'corpo']] });
  const played = [];
  const player = {
    ready: true, group: new THREE.Group(), actions: { punch: 1, kick: 1, boxing: 1, kick2: 1 },
    playOneShot: (name, o) => { played.push(name); return 0.8; },
  };
  const m = new Melee({ player, damage });
  for (let i = 0; i < 4; i++) {
    assert.ok(m.attack());
    for (let k = 0; k < 30 * 1.3 && m.busy; k++) m.update(1 / 30);
    m.update(1 / 30);
  }
  assert.deepEqual(played, MELEE.combo.map((s) => s.anim), 'sequência de 4 golpes');
  assert.ok(hpT.hp < 100 && m.stats.hits >= 4, `golpes acertaram o boneco na frente (vida ${hpT.hp})`);
  // depois de uma pausa, recomeça no soco
  for (let k = 0; k < 60; k++) m.update(1 / 30);
  m.attack();
  assert.equal(played.at(-1), 'punch');
  assert.ok(dummy);
  const main = fs.readFileSync(path.join(here, '..', 'src', 'main.js'), 'utf8');
  for (const s of ['new Melee(', 'weapons.onUnarmedAttack = doPunch', 'weapons.onJump = doJump', 'companion.onKiss', 'melee.update(delta)', "k === 'f'"]) assert.ok(main.includes(s), s);
  const comp = fs.readFileSync(path.join(here, '../src/world/Companion.js'), 'utf8');
  assert.ok(comp.includes('Dar um beijo em') && comp.includes("A.fadeTo('kiss'"));
  const cc = fs.readFileSync(path.join(here, '../src/player/CharacterController.js'), 'utf8');
  assert.ok((cc.match(/^ {2}jump\(\) \{/gm) || []).length === 1, 'um só método de pulo');
  assert.ok(cc.includes('EXTRA_ANIMATIONS') && cc.includes('Promise.all'));
});

// ===========================================================================
// Rodada 14: campanha jogável (1-3 a 5-1)
// ===========================================================================
function campaignStubs(story) {
  const enemies = {
    list: [],
    spawn(team, x, z, yaw, o) { const e = { team, x, z, tag: o.tag, name: o.name, hp: o.hp, active: true, state: 'idle' }; this.list.push(e); return e; },
    aliveCount(tag) { return this.list.filter((e) => e.active && e.state !== 'dead' && e.tag === tag).length; },
    clearTag(tag) { for (const e of this.list) if (e.tag === tag) e.active = false; },
    killAll() { for (const e of this.list) e.state = 'dead'; },
  };
  const police = { level: 0, report(s) { this.level = Math.max(this.level, s); return true; }, clear() { this.level = 0; } };
  const player = { group: { position: { x: 0, y: 0, z: 0 } } };
  let money = 20000;
  const log = [];
  const vehicles = { inVehicle: false, current: null, spawn: (type, x, z) => ({ type, x, z, active: true }) };
  const dayNight = { time: 12 };
  return {
    enemies, police, player, vehicles, dayNight, log,
    opts: {
      story, enemies, police, player, vehicles, dayNight, rand: () => 0.5,
      banner: (top, title, sub, kind) => log.push(['banner', title, kind || '']),
      objective: () => {}, toast: (t) => log.push(['toast', t]),
      onReward: (n) => { money += n; }, getMoney: () => money, addMoney: (n) => { money += n; },
      houseDoor: () => ({ x: -112.5, z: 316 }),
    },
    money: () => money,
  };
}

test('campanha: toda missão depois de 1-2 tem roteiro jogável e lugar existente', async () => {
  noDom(); memStorage();
  const { ACTS, PLACES } = await import('../src/story/Story.js');
  const { CAMPAIGN } = await import('../src/story/Campaign.js');
  const ids = ACTS.flatMap((a) => a.missions.map((m) => m.id));
  for (const id of ids.slice(2)) {
    assert.ok(CAMPAIGN[id], `roteiro de ${id}`);
    for (const s of CAMPAIGN[id].steps) if (s.place) assert.ok(PLACES[s.place], `${id}: lugar ${s.place}`);
  }
  for (const m of ACTS.flatMap((a) => a.missions)) assert.ok(!m.requires || !m.requires.length, `${m.id} sem "em produção"`);
  assert.ok(PLACES.cais.z < 380, 'cais na praia, não no mar');
});

test('campanha: 1-3 com luta, chefe e fuga da polícia; concluir libera 2-1', async () => {
  noDom(); memStorage();
  const { StoryManager, PLACES } = await import('../src/story/Story.js');
  const { Campaign } = await import('../src/story/Campaign.js');
  const mm = new Minimap({ player: { group: new THREE.Group() }, city: null });
  const st = new StoryManager({ minimap: mm });
  st.complete('1-1'); st.complete('1-2');
  assert.equal(st.current().id, '1-3');
  const S = campaignStubs(st);
  const c = new Campaign({ ...S.opts, minimap: mm });
  st.startPos = (id) => c.startPos(id);
  assert.equal(c.tryStart({ x: 500, z: 500 }), false, 'longe do ⭐ não começa');
  const sp = c.startPos('1-3');
  assert.deepEqual(mm.pois.find((p) => p.id === 'historia').getPos(), sp, '⭐ no início da missão');
  assert.ok(c.tryStart({ x: sp.x, z: sp.z }));
  assert.equal(S.dayNight.time, 21.5, 'missão noturna');
  S.player.group.position.x = PLACES.mansao.x; S.player.group.position.z = PLACES.mansao.z;
  const tick = (n = 1, dt = 0.5) => { for (let i = 0; i < n; i++) c.update(dt, { playerPos: S.player.group.position }); };
  tick();                                        // goto -> say
  tick(9);                                       // fala -> luta
  assert.equal(c.step.type, 'fight');
  assert.equal(S.enemies.aliveCount('c13a'), 5);
  S.enemies.killAll(); tick(4);                  // -> fala do Valério -> chefe
  tick(9);
  assert.equal(c.step.tag, 'c13b');
  assert.ok(S.enemies.list.some((e) => e.team === 'chefe' && e.name === 'Dom Valério'));
  S.enemies.killAll(); tick(4); tick(9);
  assert.equal(c.step.type, 'wanted');
  assert.equal(S.police.level, 2, 'polícia vem atrás');
  tick(6);
  assert.equal(c.active, '1-3', 'com estrelas ainda não acaba');
  S.police.level = 0; tick(2);
  assert.equal(c.active, null);
  assert.equal(st.current().id, '2-1');
  assert.ok(S.log.some((l) => l[0] === 'banner' && l[2] === 'ok'));
  assert.equal(S.money(), 26000, 'recompensa');
  assert.ok(S.enemies.list.every((e) => !e.active), 'inimigos da missão liberados');
});

test('campanha: racha com checkpoints e tempo; sair do carro ou morrer = fracasso', async () => {
  noDom(); memStorage();
  const { StoryManager } = await import('../src/story/Story.js');
  const { Campaign, CAMPAIGN } = await import('../src/story/Campaign.js');
  const mm = new Minimap({ player: { group: new THREE.Group() }, city: null });
  const st = new StoryManager({ minimap: mm });
  const S = campaignStubs(st);
  const c = new Campaign({ ...S.opts, minimap: mm });
  c.start('2-3');
  const P = S.player.group.position;
  P.x = -260; P.z = 352;
  c.update(0.5, { playerPos: P, inVehicle: false });
  assert.equal(c.step.type, 'goto', 'a pé não larga');
  c.update(0.5, { playerPos: P, inVehicle: true });
  for (let i = 0; i < 8; i++) c.update(0.5, { playerPos: P, inVehicle: true });
  assert.equal(c.step.type, 'race');
  for (const pt of CAMPAIGN['2-3'].steps.find((s) => s.type === 'race').points) {
    P.x = pt.x; P.z = pt.z; c.update(1, { playerPos: P, inVehicle: true });
  }
  assert.ok(S.log.some((l) => l[0] === 'toast' && /Racha vencido/.test(l[1])));
  // de novo, mas sai do carro: fracasso
  c.fail('teste'); c.start('2-3');
  c.update(0.5, { playerPos: P, inVehicle: true });
  P.x = -260; c.update(0.5, { playerPos: P, inVehicle: true });
  for (let i = 0; i < 8; i++) c.update(0.5, { playerPos: P, inVehicle: true });
  for (let i = 0; i < 6; i++) c.update(0.5, { playerPos: P, inVehicle: false });
  assert.equal(c.active, null);
  assert.ok(S.log.some((l) => l[2] === 'fail'));
  // 2-2: paga o carro e ganha o esportivo
  c.start('2-2');
  const sp = c.startPos('2-2'); P.x = sp.x; P.z = sp.z;
  c.update(0.5, { playerPos: P });
  c.update(0.5, { playerPos: P });
  assert.equal(c.step.type, 'car');
  assert.equal(c.prizeCar.type, 'esportivo');
  assert.equal(S.money(), 12000, 'pagou $8000');
  S.vehicles.current = c.prizeCar; S.vehicles.inVehicle = true;
  c.update(0.5, { playerPos: P, inVehicle: true });
  for (let i = 0; i < 9; i++) c.update(0.5, { playerPos: P, inVehicle: true });
  assert.equal(c.active, null, '2-2 concluída');
  // morrer no meio = fracasso
  c.start('4-2');
  c.update(0.5, { playerPos: P, dead: true });
  assert.equal(c.active, null);
});

test('campanha: inimigos fora de prédio/água, guarda de Kael no pátio do castelo (chão da física)', async () => {
  noDom(); memStorage();
  const { StoryManager } = await import('../src/story/Story.js');
  const { Campaign, CAMPAIGN } = await import('../src/story/Campaign.js');
  const { makeGroundAt, makeBlocked } = await import('../src/world/MissionGround.js');
  const { StaticObstacles } = await import('../src/world/vehicles/VehicleCollision.js');
  // base maciça de 3,2 m (como a do castelo) e um "prédio"
  const world = new CANNON.World();
  const plinth = new CANNON.Body({ mass: 0 }); plinth.addShape(new CANNON.Box(new CANNON.Vec3(30, 1.6, 30))); plinth.position.set(0, 1.6, -250); world.addBody(plinth);
  const bld = new CANNON.Body({ mass: 0 }); bld.addShape(new CANNON.Box(new CANNON.Vec3(5, 10, 5))); bld.position.set(100, 10, 100); world.addBody(bld);
  const obs = new StaticObstacles({ cell: 10 }); obs.rebuild(world, () => 0);
  const city = { getSurfaceHeight: (x, z) => (z > 380 ? -3 : 0) };
  const zone = { x0: -33, x1: 33, z0: -283, z1: -200 };
  const groundAt = makeGroundAt({ city, physics: { world }, zones: [() => zone] });
  assert.ok(Math.abs(groundAt(0, -250, 3.2) - 3.2) < 0.01, 'no pátio: em cima da base');
  assert.equal(groundAt(0, -250, 0), 0, 'embaixo não sobe 3 m de uma vez');
  assert.equal(groundAt(100, 100, 20), 0, 'fora da zona: chão da cidade');
  const blocked = makeBlocked({ city, obstacles: obs, groundAt });
  assert.ok(blocked(100, 100) && blocked(0, -250) && blocked(0, 390), 'prédio, base do castelo (no chão) e mar');
  assert.ok(!blocked(0, -250, 3.2) && !blocked(60, 60), 'pátio e rua livres');
  // a campanha usa isso: ninguém nasce dentro do prédio; no castelo, todos no pátio
  const st = new StoryManager({});
  const S = campaignStubs(st);
  const c = new Campaign({ ...S.opts, blocked, snap: (x, z) => ({ x, z }), area: (pl) => (pl === 'castelo' ? { y: 3.2, clamp: { x0: -24, x1: 24, z0: -272, z1: -232 } } : null) });
  const spawned = [];
  S.enemies.spawn = (team, x, z, yaw, o) => { spawned.push({ x, z, y: o.y, clamp: o.clamp }); return { active: true }; };
  for (let i = 0; i < 40; i++) { const p = c._spot({ x: 100, z: 100 }, 8, null); assert.ok(!blocked(p.x, p.z), `fora do prédio (${p.x.toFixed(1)},${p.z.toFixed(1)})`); }
  c._spawn(CAMPAIGN['4-3'].steps.find((s) => s.tag === 'c43b'));
  assert.equal(spawned.length, 4);
  for (const e of spawned) assert.ok(e.y === 3.2 && e.clamp && e.x >= -24 && e.x <= 24 && e.z >= -272 && e.z <= -232, 'no pátio');
  // 4-1 e 4-3 não começam no próprio destino
  assert.notDeepEqual(c.startPos('4-1'), c.startPos('4-2'));
  assert.equal(CAMPAIGN['4-3'].steps[0].place, 'escada');
});

test('main.js: campanha ligada (snap na rua, ⭐, E, update, morte)', () => {
  const main = fs.readFileSync(path.join(here, '..', 'src', 'main.js'), 'utf8');
  assert.match(main, /import \{ Campaign \} from '\.\/story\/Campaign\.js'/);
  assert.match(main, /new Campaign\(\{/);
  assert.match(main, /story\.startPos = /);
  assert.match(main, /missions\.tryStart = \(\) => _tryStartAct1\(\) \|\| campaign\.tryStart/);
  assert.match(main, /campaign\.update\(delta/);
  assert.match(main, /campaign\.fail\('Você morreu\.'\)/);
});

test('nenhum dispose/remove disparado em todo o teste', () => {
  assert.equal(forbidden.length, 0, forbidden.join(','));
});
