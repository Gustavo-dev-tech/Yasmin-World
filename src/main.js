import * as THREE from 'three';
import { CONFIG } from './config.js';
import { PhysicsWorld } from './physics/Physics.js';
import { CharacterController } from './player/CharacterController.js';
import { OrbitCameraRig } from './player/OrbitCameraRig.js';
import { DayNightCycle } from './world/DayNightCycle.js';
import { WaterSystem } from './world/WaterSystem.js';
import { CityGenerator } from './world/CityGenerator.js';
import { RoadSystem } from './world/RoadSystem.js';
import { InstanceEditor } from './world/InstanceEditor.js';
import { Castle } from './world/Castle.js';
import { Escada } from './world/Escada.js';
import { Animals } from './world/Animals.js';
import { Dragon } from './world/Dragon.js';
import { Motorcycle } from './world/Motorcycle.js';
import { Input } from './Input.js';
import { DebugHelper } from './DebugHelper.js';
import { GameModeManager } from './game/GameModeManager.js';
import { Minimap } from './ui/Minimap.js';
import { Dogs } from './world/Dogs.js';
import { ForestManager } from './world/ForestManager.js';
import { Shop } from './world/Shop.js';
import { UIManager } from './ui/UIManager.js';
import { NPCSystem } from './world/NPCSystem.js';
import { WeaponSystem, WEAPONS } from './world/WeaponSystem.js';
import { FPSCounter } from './ui/FPSCounter.js';
import { LoadingScreen } from './ui/LoadingScreen.js';
import { GraphicsSettings, MAX_NPCS } from './core/GraphicsSettings.js';
import { DamageSystem, HealthBars } from './core/Combat.js';
import { PlayerHealth } from './player/PlayerHealth.js';
import { GunShop } from './world/GunShop.js';
import { StoryManager, PLACES } from './story/Story.js';
import { CharacterSelect } from './ui/CharacterSelect.js';
import { VehicleSystem } from './world/vehicles/VehicleSystem.js';
import { Dialogue } from './ui/Dialogue.js';
import { Conversations } from './story/Conversations.js';
import { Storage } from './utils/Storage.js';
import { Enemies } from './world/Enemies.js';
import { Cafe, CAFE } from './world/Cafe.js';
import { MissionDirector } from './story/Missions.js';
import { Campaign } from './story/Campaign.js';
import { makeGroundAt, makeBlocked } from './world/MissionGround.js';
import { Beach, BEACH } from './world/Beach.js';
import { PlayerHouse, HOUSE } from './world/PlayerHouse.js';
import { Interiors } from './world/Interiors.js';
import { Garages } from './world/Garages.js';
import { Companion } from './world/Companion.js';
import { Phone } from './ui/Phone.js';
import { Interact, LightRig, Fader } from './core/Interact.js';
import { SaveGame } from './core/SaveGame.js';
import { Police } from './world/Police.js';
import { ShopCrime } from './world/ShopCrime.js';
import { PhoneProp } from './player/PhoneProp.js';
import { FoodDelivery } from './world/FoodDelivery.js';
import { pushOutStatic, keepApart } from './core/Separation.js';
import { Melee } from './player/Melee.js';
import { Profiler, isSoftwareGPU } from './core/Profiler.js';

// Tela de carregamento: PRECISA nascer antes de qualquer loader (mede arquivos e bytes reais).
const loading = new LoadingScreen();
window.__ndBooted = true; // o aviso de "jogo não iniciou" do index.html checa isto
document.getElementById('boot-error')?.remove(); // DOM, não objeto THREE (internet lenta: o aviso pode ter aparecido antes)
// Rodada 10 (pedido do usuário): saldo de $100.000 agora — uma vez por navegador; quem já tem mais fica com o seu
try {
  if (!localStorage.getItem('game_bonus_100k')) {
    const m = Storage.getMoney();
    if (m < 100000) Storage.addMoney(100000 - m);
    localStorage.setItem('game_bonus_100k', '1');
  }
} catch (_) { /* navegador sem localStorage */ }

// ==========================================
// CENA, CÂMERA, RENDERER E CICLO DIA/NOITE
// ==========================================
const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 4000);
const listener = new THREE.AudioListener();
camera.add(listener);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(Math.max(1, window.innerWidth), Math.max(1, window.innerHeight));
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

const dayNight = new DayNightCycle(scene);
const orbitCamera = new OrbitCameraRig(camera, renderer.domElement);
const clock = new THREE.Clock();

// Relógio do MUNDO (sol, nuvens, chuva, ondas, neons): para enquanto o Road Editor está ativo.
let worldElapsed = 0;
let lastShots = 0;                    // tiros do jogador (os inimigos por perto escutam)
const _aimDir = new THREE.Vector3();
let wasEditing = false;
const EDITOR_DAYLIGHT_HOUR = 12; // hora fixada ao entrar no editor se estiver escuro (null = não mexe)

const debug = new DebugHelper(CONFIG.DEBUG);
const physics = new PhysicsWorld();

// Jogador nasce no centro da Praça Central
const player = new CharacterController({
  scene,
  physics,
  debug,
  modelUrl: CONFIG.ACTIVE_MODEL,
  walkAnimationUrl: CONFIG.WALK_ANIMATION_URL,
  position: new THREE.Vector3(0, 5, 0),
  radius: CONFIG.PLAYER_RADIUS,
  height: CONFIG.PLAYER_HEIGHT,
  speed: CONFIG.PLAYER_SPEED,
});

const water = new WaterSystem({
  scene,
  landSize: 250,
  oceanSize: 600,
  resolution: 48,
});

// ==========================================================================
// A NOVA CIDADE: IMPÉRIO DE CINZAS E FOGO
// ==========================================================================
const city = new CityGenerator({
  scene,
  physicsWorld: physics.world,
  physicsMaterial: physics.defaultMaterial,
  worldSize: 900,
  baseHeight: 0,
  debugGUI: true, 
});

// As avenidas passam planas sobre as pontes do rio (getRoadHeight).
const roads = new RoadSystem({ city, scene, roadOffset: 0.05, getTerrainHeight: (x, z) => city.getRoadHeight(x, z) });

// Rotatória central + 4 avenidas nos eixos da grade (CityLayout): leste/oeste até a orla,
// norte até a rua do castelo (z = -176) e sul até a orla, cruzando o rio pela ponte.
// As ruas de bairro da grade (a cada 88 m) são desenhadas pelo chão da cidade.
roads.addRoundabout(0, 0, 40, 16);
roads.addRoute([[48, 0], [230, 0], [352, 0]], 'via-dupla', 14);
roads.addRoute([[-48, 0], [-170, 0], [-352, 0]], 'via-dupla', 14);
roads.addRoute([[0, -48], [0, -130], [0, -176]], 'via-dupla', 14);
roads.addRoute([[0, 48], [0, 200], [0, 352]], 'via-dupla', 14);

city.populate(roads);

// O jogador (e o cachorro, que nasce ao lado dele) começa EM PÉ NO CHÃO da praça:
// antes nascia a 5 m de altura e caía quando o jogo começava.
const SPAWN = { x: 0, z: 0 };
player.placeAt(SPAWN.x, city.getSurfaceHeight(SPAWN.x, SPAWN.z), SPAWN.z);

const world = { obstacleMeshes: [] };
const ground = city.groundMesh;

// ==========================================
// TAMANHO DO MUNDO: solo da cidade + anel de água, sempre juntos e SEM dispose
//  - city.setParameters({ worldSize }) ESCALA groundMesh / oceano decorativo / piso físico
//  - water.setWorldSize() reescreve os vértices do anel de água e do leito no lugar
// O anel de água começava em ±125 m e ficava ESCONDIDO sob o solo de 900 m da cidade: por isso
// os sliders "Tamanho do solo / Extensão do oceano" pareciam não fazer nada. Agora andam juntos.
// ==========================================
// O mar só existe da LINHA D'ÁGUA da praia para fora (nada de água desenhada sob a ilha).
const syncWater = () => water.setWorldSize(
  city.getShorelineSize(), Math.max(water.oceanSize, city.worldSize * 1.4), { silent: true },
);
syncWater();
city.onWorldSizeChange = () => syncWater();
water.onWorldSizeChange = (land) => city.setParameters({ worldSize: city.worldSizeFromShoreline(land) });

// Câmera nunca atravessa o chão; personagem/moto usam o mesmo piso da física.
orbitCamera.getGroundHeight = (x, z) => city.getSurfaceHeight(x, z);

// ==========================================
// MODO EDITOR DE ESTRADAS (TOOLING)
// ==========================================
if (typeof roads.attachEditor === 'function') {
  roads.attachEditor({
    camera,
    domElement: renderer.domElement,
    groundMesh: city.groundMesh,
    playerPosition: player.group.position,
    orbitCamera, // <-- Liga o Super Zoom e os botões de Visão Aérea/Satélite
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'F2') {
      e.preventDefault();
      roads.setEditMode(!roads.isEditing);
    }
  });
} ''

// ==========================================
// CONSTRUÇÕES, VEÍCULOS E ANIMAIS
// ==========================================
const castle = new Castle({
  scene,
  physics,
  position: new THREE.Vector3(0, -0.35, -250),
  rotationYDeg: 0,
  footprint: 64,
});

const escada = new Escada({
  scene,
  physics,
  castle,
});

const forestManager = new ForestManager({ scene, physics, obstacleMeshes: world.obstacleMeshes, city });
const animals = new Animals({ scene, physics, obstacleMeshes: world.obstacleMeshes, city });

// ==========================================
// EDITOR DE OBJETOS (prédios, árvores, postes, caixotes, estradas...)
// F2 liga o modo edição; na GUI escolha a ferramenta "objetos": o clique esquerdo seleciona,
// o painel mostra X/Z/Rotação/Escala e "Remover Elemento". "Exportar" imprime tudo no console.
// ==========================================
const worldEditor = new InstanceEditor({
  scene,
  roads,
  sources: [
    { name: 'city', api: city },
    { name: 'forestManager', api: forestManager },
  ],
});
roads.attachObjectEditor(worldEditor);

// Cole aqui os overrides exportados pelo editor (prédios/postes/etc. e árvores):
// city.applyOverrides([ ... ]);
// forestManager.applyOverrides([ ... ]);

// Arvores: layout aprovado ao redor da rotatoria central (log exportado pelo editor).
// A arvore-mae 'arvore@18.0,-18.0' e movida ANTES do split para preservar o offset da 3a sub-arvore.
// (splitEditable ignora split duplicado, entao reaplicar este bloco e seguro.)
forestManager.applyOverrides([
  { id: 'arvore@18.0,-18.0', x: 15.7, z: -11.9, hidden: true },
  { op: 'split', id: 'arvore@18.0,-18.0' },
  { op: 'split', id: 'arvore@-18.0,-18.0' },
  { op: 'split', id: 'arvore@-22.0,-34.0' },
  { op: 'split', id: 'arvore@-18.0,-50.0' },
  { id: 'arvore@-18.0,-18.0', hidden: true },
  { id: 'arvore@-22.0,-34.0', hidden: true },
  { id: 'arvore@-18.0,-50.0', hidden: true },
  { id: 'arvore@18.0,-18.0#sub1', x: 3.5, z: -29.4 },
  { id: 'arvore@18.0,-18.0#sub2', x: -29.0, z: 9.8 },
  { id: 'arvore@-18.0,-18.0#sub1', x: -29.4, z: 2.6 },
  { id: 'arvore@-18.0,-18.0#sub2', x: -28.0, z: -9.3 },
  { id: 'arvore@-18.0,-18.0#sub3', x: -28.6, z: -4.0 },
  { id: 'arvore@-22.0,-34.0#sub1', x: -23.5, z: 18.2 },
  { id: 'arvore@-22.0,-34.0#sub2', x: -19.0, z: -21.8 },
  { id: 'arvore@-22.0,-34.0#sub3', x: -23.5, z: -16.4 },
  { id: 'arvore@-18.0,-50.0#sub1', x: -14.0, z: -25.2 },
  { id: 'arvore@-18.0,-50.0#sub2', x: -2.6, z: -29.4 },
  { id: 'arvore@-18.0,-50.0#sub3', x: -8.6, z: -29.1 },
]);
// Árvores da cidade (parques, margens, praças, jardins): o modelo animado do projeto.
// (o terraço do Café da Praça fica livre de árvores)
// (o lote da casa do jogador também fica livre: a casa tem jardim e quintal próprios)
const inHouseLot = (p) => p.x > HOUSE.lot.x0 - 1 && p.x < HOUSE.lot.x1 + 1 && p.z > HOUSE.lot.z0 - 1 && p.z < HOUSE.lot.z1 + 1;
forestManager.plantCityTrees(city.treeSpots.filter((p) => !(Math.abs(p.x - CAFE.x) < 10.5 && Math.abs(p.z - CAFE.z) < 8) && !inHouseLot(p)));
// Café da Praça Central (Ato I): mesa de xadrez de Dom Valério
const cafe = new Cafe({ scene, physics, city });

// ==========================================================================
// FASE 4: praia, casa do jogador, casas dos moradores (portas e garagens)
// ==========================================================================
// 2 luzes pontuais criadas UMA vez (casa/interiores pedem a cada quadro) e a tela preta de transição
const lightRig = new LightRig(scene, THREE);
const fader = new Fader();
// Praia da orla sul (calçadão, coqueiros, quiosques, píer com roda-gigante, banhistas, heliponto)
const beach = new Beach({
  scene, physics, city, player,
  onMoney: (n) => {
    if (n < 0 && Storage.getMoney() < -n) { minimap._toast(`💵 Você precisa de $${-n}`); return false; }
    Storage.addMoney(n);
    if (n < 0) minimap._toast(`💵 -$${-n}`);
    return true;
  },
});
// Casa do jogador (nº 27, bairro oeste): de verdade no lote, sem teleporte
const house = new PlayerHouse({ scene, physics, city, player, lights: lightRig });
// Casas dos moradores: E na porta entra (interior longe do mapa), E na porta de dentro sai
const interiors = new Interiors({ scene, physics, city, player, lights: lightRig });
// Garagens dos moradores abrem e fecham (E na frente do portão; vizinhos abrem sozinhos)
const garages = new Garages({ scene, physics, city });

// (As "memórias"/cristais da versão aniversário foram retiradas: o jogo segue o roteiro
//  "Império de Cinzas e Fogo" — ver src/story/Story.js.)
// Loja de roupas AURA (prédio de verdade na avenida leste; compre no balcão).
const loja = new Shop({ scene, physics, city });

const dragon = new Dragon({
  scene,
  physics,
  player,
  listener,
  spawnPosition: new THREE.Vector3(0, 45.0, -10),
});

const moto = new Motorcycle({
  scene,
  physics,
  player,
  spawnPosition: new THREE.Vector3(6, 0, 6), // no chão, ao lado do jogador
  getGroundHeight: (x, z) => city.getSurfaceHeight(x, z),
});

const dogs = new Dogs({ scene, player });
dogs.groundAt = (x, z) => city.getSurfaceHeight(x, z);
dogs.spawnCompanion('golden');

const gameModeManager = new GameModeManager({ scene, player });
const input = new Input();

// Pedestres (NPCs) e armas no estilo GTA
// Cria o máximo (Ultra); o modo gráfico decide quantos ficam ativos (setActiveCount).
const npcs = new NPCSystem({ scene, city, count: MAX_NPCS, aiConfig: CONFIG.NPC_AI });

// Dano e vida para todos: pedestres, coelhos, cachorro, dragão (e o jogador, mais abaixo)
const damage = new DamageSystem();
damage.bars = new HealthBars();
damage.register(npcs.asDamageTarget());
damage.register(animals.asDamageTarget());
damage.register(dogs.asDamageTarget());
const _dragonBox = new THREE.Box3();
let _dragonBoxT = -1;
damage.register({
  id: 'dragao', label: '🐉 Dragão Ancestral', kind: 'creature', boss: true,
  health: dragon.health,
  enabled: () => dragon.isLoaded && !dragon.isMounted && dragon.group.visible,
  alive: () => !dragon.knockedOut,
  box: () => {
    // caixa do dragão recalculada no máximo 4x/s (o modelo é grande e animado)
    const now = performance.now();
    if (now - _dragonBoxT > 250) { _dragonBox.setFromObject(dragon.group); _dragonBox.expandByScalar(-0.15 * dragon.scale); _dragonBoxT = now; }
    return _dragonBox;
  },
  position: () => dragon.group.position,
  onHit: () => dragon.onDamaged(),
});

// Veículos (estilo GTA): trânsito com motoristas NPC, estacionados, roubar/dirigir/sair
const vehicles = new VehicleSystem({ scene, physics, city, player, npcs, input, orbitCamera, camera });
damage.register(vehicles.asDamageTarget());
// a pose sentada (IK) do jogador serve também para o sofá e a roda-gigante
beach.seat = vehicles.seat;
house.seat = vehicles.seat;
house.input = input;
damage.register(beach.asDamageTarget());   // banhistas fogem dos tiros e podem ser atingidos
// Helicóptero Colibri no heliponto da praia (renasce lá se for destruído ou ficar longe)
const spawnHeli = () => vehicles.spawn('heli', BEACH.helipad.x, BEACH.helipad.z, -Math.PI / 2, { role: 'parked', keep: true, color: 0xd62828 });
let heli = spawnHeli();
// Carro do jogador: fica na garagem de casa (estacionar lá dentro e descer = guardar)
const ownCar = { v: null };
const ownCarSpec = () => { const s = SaveGame.load().garageCar; return s && vehicles.types[s.type] && vehicles.types[s.type].kind !== 'heli' ? s : { type: 'esportivo', color: 0xc8102e }; };
const spawnOwnCar = (x, z, yaw) => {
  const s = ownCarSpec();
  const v = vehicles.spawn(s.type, x, z, yaw, { role: 'parked', keep: true, color: s.color, label: `${vehicles.types[s.type].label} (seu)` });
  if (v) { v.ownCar = true; ownCar.v = v; }
  return v;
};
{ const g = house.garageSpot(); spawnOwnCar(g.x, g.z, g.yaw); }
vehicles.onExit = (v) => {
  if (!v || v.dead || v.T.kind === 'heli' || v.T.kind === 'bus') return;
  if (house.roomAt(v.x, v.z) !== 'garagem') return;
  SaveGame.save({ garageCar: { type: v.type, color: v.color.getHex() } });
  if (ownCar.v && ownCar.v !== v) { ownCar.v.keep = false; ownCar.v.ownCar = false; ownCar.v.role = 'free'; }
  v.ownCar = true; v.keep = true; v.role = 'parked'; ownCar.v = v;
  if (!/\(seu\)$/.test(v.label)) v.label = `${v.T.label} (seu)`;
  minimap._toast(`🏠 ${v.T.label} guardado na garagem (fica salvo)`);
};

const weapons = new WeaponSystem({ scene, camera, player, physics, city, npcs, input, orbitCamera, domElement: renderer.domElement, damage });
vehicles.onExplode = (pos, radius, dmg) => weapons.explode(pos, radius, dmg);
vehicles.onEnterStart = () => { weapons.drawn = false; };

// Gente armada: gangues nos territórios, mercenários e seguranças das missões
const enemies = new Enemies({ scene, city, npcs, damage, physics, weapons, player, vehicles });
damage.register(enemies.asDamageTarget());
// O(a) parceiro(a): o outro personagem vive no mundo (rotina em casa, segue, anda de carona)
const companion = new Companion({ scene, city, house, vehicles, player });
vehicles.extraPeople = () => {
  const list = enemies.people();
  const c = companion.trafficPerson();
  return c ? list.concat([c]) : list;
};
vehicles.onRunOver = (v, speed) => enemies.runOver(v, speed);
// Loja de armas ARSENAL (avenida oeste): as armas não ficam mais jogadas pelo mapa
const arsenal = new GunShop({ scene, physics, city, weapons });

// ---- Rodada 8: assalto/morte dos atendentes das lojas e a POLÍCIA (delegacias, viaturas, estrelas)
const shopCrime = new ShopCrime({
  scene,
  shops: [
    { shop: loja, clerk: loja.attendant, register: [5.4, 1.12, 4.1, 0.46, 0.12, 0.38], name: 'AURA', icon: '🛍️', cash: [400, 900] },
    { shop: arsenal, clerk: arsenal.clerk, register: [2.4, 1.2, 3.6, 0.42, 0.16, 0.35], name: 'ARSENAL', icon: '🔫', cash: [600, 1200], armed: true },
  ],
});
damage.register(shopCrime.asDamageTarget());
const police = new Police({ scene, physics, city, vehicles, enemies, npcs, weapons, player });
police.parkCars();
// Restaurantes + delivery de verdade (Rodada 9): motoboy sai do restaurante até você
const delivery = new FoodDelivery({ scene, physics, city, vehicles, player });
shopCrime.onCrime = (stars, reason, pos) => police.report(stars, reason, pos);
shopCrime.onMoney = (n) => Storage.addMoney(n);
// o dono da ARSENAL revida (Rodada 11): os tiros dele acertam você e fazem barulho de espingarda
shopCrime.shootPlayer = (dmg, from) => {
  if (playerHealth.dead) return;
  if (playerHealth.target) damage.apply({ target: playerHealth.target, part: 'corpo', point: player.group.position.clone() }, dmg, { from, weapon: 'espingarda' });
  else playerHealth.health.damage(dmg, { from, weapon: 'espingarda' });
};
shopCrime.fx = (a, b, o) => weapons.fxShot(a, b, o);
// queda livre: o piso do terreno completa o raio da física
player.fall.groundAt = (x, z) => city.getSurfaceHeight(x, z);

// Radar + mapa (M) + GPS + pontos de interesse
const minimap = new Minimap({ player, gameModeManager, city, scene, orbitCamera });
const v3 = (o) => (o ? { x: o.x, z: o.z } : null);
minimap.addPOI({
  id: 'moto', label: 'Honda Twister 300', icon: '🏍️', color: '#38bdf8', always: true,
  getPos: () => (moto.isLoaded && !moto.isMounted ? v3(moto.group.position) : null),
  promptRadius: 6, prompt: 'Pressione E (ou X no controle) para pilotar',
});
minimap.addPOI({
  id: 'dragao', label: 'Dragão', icon: '🐉', color: '#f97316', always: true,
  getPos: () => (dragon.isLoaded && !dragon.isMounted ? v3(dragon.group.position) : null),
  promptRadius: 14, prompt: 'Pressione E para montar · C chama o dragão',
});
minimap.addPOI({
  id: 'loja', label: 'AURA · Roupas', icon: '👕', color: '#c8a46a', always: true,
  getPos: () => v3(loja.doorPos), promptRadius: 10, prompt: 'Entre e vá até o caixa para comprar roupas e capacetes',
});
minimap.addPOI({
  id: 'arsenal', label: 'ARSENAL · Armas', icon: '🔫', color: '#ef4444', always: true,
  getPos: () => v3(arsenal.doorPos), promptRadius: 10, prompt: 'Entre e vá até o balcão para comprar armas e munição',
});
minimap.addPOI({
  id: 'castelo', label: 'Castelo', icon: '🏰', color: '#eab308', always: true,
  getPos: () => ({ x: 0, z: -250 }),
});
minimap.addPOI({
  id: 'modos', label: 'Portal de Desafios', icon: '✨', color: '#8b5cf6',
  getPos: () => v3(gameModeManager.hubPosition), promptRadius: 5, prompt: 'Pise no portal para escolher um desafio',
});
minimap.addPOI({ id: 'casa', label: 'Casa de Gustavo e Yasmin (safe house)', icon: '🏠', color: '#22c55e', always: true, getPos: () => house.doorPos });
for (const st of police.stations) {
  minimap.addPOI({ id: `policia-${st.id}`, label: st.name, icon: '🚓', color: '#3b82f6', always: true, getPos: () => ({ x: st.door.x, z: st.door.z }) });
}
for (const r of delivery.restaurants) {
  minimap.addPOI({ id: `comida-${r.id}`, label: `${r.name} · ${r.food}`, icon: r.icon, color: '#f97316', always: false, getPos: () => ({ x: r.door.x, z: r.door.z }), promptRadius: 7, prompt: `${r.name}: vá até o balcão e aperte E para comer · ou peça pelo app Delivery do celular` });
}
minimap.addPOI({ id: 'motoboy', label: 'Motoboy com o seu pedido', icon: '🛵', color: '#f97316', always: true, getPos: () => delivery.courierPos() });
minimap.addPOI({ id: 'praia', label: 'Praia', icon: '🏖️', color: '#fbbf24', always: true, getPos: () => ({ x: -205, z: 366 }) });
minimap.addPOI({ id: 'pier', label: 'Píer e roda-gigante', icon: '🎡', color: '#f472b6', always: true, getPos: () => ({ x: BEACH.wheel.x, z: BEACH.wheel.z - 2.2 }) });
minimap.addPOI({
  id: 'heli', label: 'Helicóptero', icon: '🚁', color: '#ef4444', always: true,
  getPos: () => (heli && heli.active && !heli.burnt && !(vehicles.inVehicle && vehicles.current === heli) ? { x: heli.x, z: heli.z } : null),
});
minimap.addPOI({ id: 'parceiro', label: 'Parceiro(a)', icon: '❤️', color: '#f472b6', always: true, getPos: () => companion.blipPos() });
minimap.addPOI({
  id: 'meucarro', label: 'Seu carro', icon: '🚗', color: '#a3e635',
  getPos: () => (ownCar.v && ownCar.v.active && !ownCar.v.burnt && !(vehicles.inVehicle && vehicles.current === ownCar.v) ? { x: ownCar.v.x, z: ownCar.v.z } : null),
});
// Vida do jogador (anel do radar estilo GTA IV, queda, explosões, morte e retorno)
const playerHealth = new PlayerHealth({
  player, damage, minimap, domElement: renderer.domElement,
  // morreu PROCURADO(A): sai da cadeia (delegacia mais perto). Senão: celular > Ajustes >
  // "Renascer em": praça (padrão) ou casa
  getRespawn: () => (police.pendingJail ? police.jailPoint(player.group.position)
    : SaveGame.settings().respawn === 'casa'
      ? house.respawnPoint()
      : { x: SPAWN.x, y: city.getSurfaceHeight(SPAWN.x, SPAWN.z), z: SPAWN.z }),
  onRespawn: (r) => {
    if (vehicles.controlsPlayer) vehicles.forceExit();
    if (moto.isMounted) moto.toggleMount(player, dogs);
    if (dragon.isMounted) dragon.toggleMount(player, dogs);
    if (house.controlsPlayer) house.standUp();
    interiors.reset();
    if (phone.isOpen) phone.toggle(false);
    weapons.drawn = false;
    // pena: 70% do dinheiro e 90% da munição (devolve a mensagem que aparece na tela)
    if (police.pendingJail) {
      const msg = police.serveSentence('morto', r && r.station);
      if (r && r.yaw !== undefined) setTimeout(() => { player.group.rotation.set(0, r.yaw, 0); orbitCamera.yaw = r.yaw + Math.PI; }, 0);
      return msg;
    }
    return null;
  },
});
weapons.playerTarget = playerHealth.target; // os próprios tiros não acertam o jogador
enemies.playerTarget = playerHealth.target; // ...mas os dos inimigos acertam
// atropelado, batidas fortes, tiros no carro com o jogador dentro, queda da moto
vehicles.onPlayerHit = (amount) => playerHealth.health.damage(amount, { vehicle: true });
vehicles.onPlayerDamage = (amount) => playerHealth.health.damage(amount, { vehicle: true });
vehicles.onMotoCrash = (speed) => {
  if (!moto.isMounted) return;
  moto.toggleMount(player, dogs);
  player.triggerFall();
  playerHealth.health.damage(15 + speed * 2.2, { fall: true });
};

// História (roteiro em 5 atos): objetivo no HUD, marcador ⭐ no radar e aba HISTÓRIA na pausa
const story = new StoryManager({ minimap });

// Conversas com legenda e 2 respostas opostas (tecla T perto de um pedestre)
const dialogue = new Dialogue();
const conversations = new Conversations({
  dialogue, npcs, orbitCamera,
  getPlayerPos: () => player.group.position,
  getPlayerName: () => (ui && ui.currentCharacterId === 'gustavo' ? 'Gustavo' : 'Yasmin'),
  isArmed: () => weapons.drawn,
  hour: () => dayNight.time,
  onMoney: (n) => { Storage.addMoney(n); minimap._toast(`💵 +$${n}`); },
  onHeal: (n) => { playerHealth.health.heal(n); minimap._toast(`🍢 Vida +${n}`); },
  onShove: () => { playerHealth.health.damage(8, { shove: true }); orbitCamera.shake = Math.max(orbitCamera.shake, 0.35); },
});
npcs.onTalk = (n) => conversations.talkTo(n);
conversations.getMoney = () => Storage.getMoney();
enemies.onTalk = (e) => conversations.talkToGang(e, enemies);
enemies.onProvoke = (list, T) => { if (!T.police) minimap._toast(`⚠️ ${T.label}: estão atirando em você!`); };
minimap.extraBlips = () => enemies.blips().concat(police.blips());

// Missões jogáveis do Ato I (Reunião de Paz e O Massacre da Praça)
const missions = new MissionDirector({
  story, dialogue, cafe, enemies, vehicles, weapons, player, playerHealth, moto, npcs, minimap, camera,
  seat: vehicles.seat,
  getPlayerName: () => (ui && ui.currentCharacterId === 'gustavo' ? 'Gustavo' : 'Yasmin'),
  onReward: (n) => {
    Storage.addMoney(n);
    phone.receive('Banco de Nova Dracônia', `Depósito recebido: $${n}. Saldo: $${Storage.getMoney()}.`);
  },
});
// Rodada 14 — Campanha: o resto da história jogável (1-3 a 5-1), com gangues, chefes, racha,
// polícia e carro de prêmio. Pontos de missão grudam na rua mais perto (nada dentro de prédio).
// Castelo: a base maciça (~3,2 m) e a Escada Gigante são física, fora do chão da cidade.
// Lá o chão dos inimigos é medido com raio (MissionGround) e a guarda de Kael fica no pátio.
const castleBox = () => {
  const p = castle.params, f = castle.ready ? castle.getFootprint() : { W: 64, D: 64 };
  return { p, W: f.W, D: f.D };
};
const castleZone = () => {
  const { p, W, D } = castleBox();
  return { x0: p.posX - W / 2 - 3, x1: p.posX + W / 2 + 3, z0: p.posZ - D / 2 - 3, z1: p.posZ + D / 2 + 18 };   // + escada na frente
};
const castleYard = () => {
  const { p, W, D } = castleBox();
  const hx = W / 2 - p.ledge - p.wallThickness - 1;
  return {
    y: p.posY + p.gateSillHeight,
    clamp: { x0: p.posX - hx, x1: p.posX + hx, z0: p.posZ - (D / 2 - p.ledge) + p.wallThickness + 1, z1: p.posZ + p.gateFaceZ - p.wallThickness - 1 },
  };
};
enemies.groundAt = makeGroundAt({ city, physics, zones: [castleZone] });
const spotBlocked = makeBlocked({ city, obstacles: () => vehicles.obstacles, groundAt: enemies.groundAt });
// ponto livre fica onde está; dentro de prédio/base/água vai para a rua mais perto
const snapToStreet = (x, z, maxD = 22) => {
  if (!spotBlocked(x, z)) return { x, z };
  const n = vehicles.graph && vehicles.graph.nearestLane(x, z, null, maxD);
  if (!n) return { x, z };
  const p = vehicles.graph.pointAt(n.lane, n.s, {});
  return { x: p.x, z: p.z };
};
const campaign = new Campaign({
  story, enemies, police, vehicles, player, playerHealth, minimap, dayNight, moto,
  banner: (...a) => missions.banner(...a),
  objective: (t) => missions.objective(t),
  toast: (t) => minimap._toast(t),
  onReward: (n) => {
    Storage.addMoney(n);
    phone.receive('Banco de Nova Dracônia', `Depósito recebido: $${n}. Saldo: $${Storage.getMoney()}.`);
  },
  getMoney: () => Storage.getMoney(),
  addMoney: (n) => Storage.addMoney(n),
  snap: snapToStreet,
  blocked: spotBlocked,
  area: (place) => (place === 'castelo' ? castleYard() : null),
  houseDoor: () => house.doorPos,
});
story.startPos = (id) => (campaign.has(id) ? campaign.startPos(id) : null);
story.isBusy = () => !!campaign.active || !!missions.active;
// E / botão X no ⭐: as missões do Ato I (MissionDirector) e depois as da campanha
const _tryStartAct1 = missions.tryStart.bind(missions);
missions.tryStart = () => _tryStartAct1() || campaign.tryStart(player.group.position);
playerHealth.onDeath = () => { police.onPlayerDeath(); missions.onPlayerDeath(); campaign.fail('Você morreu.'); };
// Dom Valério só espera no café enquanto as missões da praça não acabaram (progresso salvo)
cafe.setValerioVisible(['1-1', '1-2'].includes(story.current() && story.current().id));

const fps = new FPSCounter({ renderer });

// O radar acompanha quem está em movimento: a pé, de moto, no dragão ou no veículo em uso.
// (dentro da casa de um morador, o radar mostra a porta por onde o jogador entrou)
minimap.getTarget = () => (interiors.inside ? interiors.anchor : vehicles.inVehicle ? vehicles.current.proxy : moto.isMounted ? moto.group : dragon.isMounted ? dragon.group : player.group);
// a câmera não atravessa paredes dentro de casa / do interior
const capInterior = (t, d, dist) => interiors.capCamera(t, d, dist);
const capHouse = (t, d, dist) => house.capCamera(t, d, dist);
let companionFor = null;     // personagem do jogador para quem o(a) parceiro(a) foi escolhido(a)
let respawnT = 3;            // checagem do helicóptero e do carro do jogador

// Modos gráficos (Leve / Médio / Hard / Ultra / Automático)
const graphics = new GraphicsSettings({ renderer, camera, scene, dayNight, city, forest: forestManager, npcs, water, vehicles });

const ui = new UIManager({
  player,
  dragon,
  moto,
  dogs,
  loja,
  input,
  orbitCamera,
  water,
  ground,
  dayNight,
  castle,
  escada,
});
ui.vehicles = vehicles;
ui.missions = missions;

// Quem pode agir agora (jogo rodando, sem pausa, sem editor, sem mapa aberto)
const playing = () => ui.isGameStarted && !ui.isPaused && !roads.isEditing && !minimap.bigMapOpen;
const inShop = () => loja.shopActive || arsenal.shopActive;
// sentado no sofá / deitado na cama / na roda-gigante: outro sistema move o personagem
const posed = () => house.controlsPlayer || beach.controlsPlayer;
// (caindo de verdade ou sendo preso(a): sem arma, sem entrar em carro, sem ações de contexto)
weapons.canAct = () => playing() && !moto.isMounted && !dragon.isMounted && !vehicles.controlsPlayer && !missions.controlsPlayer && !inShop() && !playerHealth.dead && !dialogue.isOpen && !posed() && !phone.isOpen
  && !player.inFreefall && !police.busted;
npcs.canAct = () => playing() && !inShop() && !vehicles.controlsPlayer && !missions.controlsPlayer && !dialogue.isOpen && !posed();
vehicles.canAct = () => playing() && !moto.isMounted && !dragon.isMounted && !inShop() && !playerHealth.dead && !dialogue.isOpen && !missions.controlsPlayer && !posed() && !fader.busy
  && !player.inFreefall && !police.busted;
enemies.canAct = () => playing() && !playerHealth.dead && !inShop() && !dialogue.isOpen && !police.busted;
ui.dialogue = dialogue;
minimap.canOpen = () => ui.isGameStarted && !roads.isEditing && !ui.isPaused;
// controle Xbox (Rodada 10): atalhos que só existiam no teclado — ver docs/CONTROLES.md
ui.arsenal = arsenal;
ui.toggleMap = (force) => { if (force === false || minimap.bigMapOpen || minimap.canOpen()) minimap.toggleBigMap(force); };
ui.mapOpen = () => minimap.bigMapOpen;
ui.footShortcuts = () => playing() && !posed() && !playerHealth.dead && !inShop() && !police.busted && !player.inFreefall;
ui.talk = () => npcs.tryTalk() || enemies.tryTalk();

// ---- Rodada 13: animações da Yasmin em uso — pulo, briga sem arma (soco/chute/combo) e beijo
const melee = new Melee({ player, damage, exclude: () => [playerHealth.target, companion.damageTarget].filter(Boolean) });
melee.facing = () => (orbitCamera.facingYaw ? orbitCamera.facingYaw() : player.group.rotation.y);
melee.onSwing = () => { player.speedMultiplier = 0.25; };
melee.onHit = (hit, dmg, step) => {
  npcs.reportThreat(player.group.position, 14, 'fight');
  if (orbitCamera) orbitCamera.shake = Math.max(orbitCamera.shake || 0, step && step.anim.startsWith('kick') ? 0.18 : 0.1);
  if (weapons._bang) { try { weapons._impact(hit.point || player.group.position, 'flesh'); } catch (_) { /* sem efeito */ } }
};
const canBrawl = () => weapons.canAct() && !weapons.drawn && !player.inFreefall && !(weapons.wheel && weapons.wheel.isOpen);
const doJump = () => { if (canBrawl() && !melee.busy) player.jump(); };
const doPunch = () => { if (canBrawl()) melee.attack(); };
weapons.onUnarmedAttack = doPunch;          // RB no controle (sem arma)
weapons.onJump = doJump;                    // B no controle (sem arma)
companion.onKiss = (yaw) => {
  player.group.rotation.y = yaw;
  player.playOneShot('kiss', { fade: 0.15 });
};
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    const k = (e.key || '').toLowerCase();
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || e.repeat) return;
    // Espaço com um botão da tela em foco (Dançar, Celular...) não "clica" nele: só pula
    if (k === ' ' && tag === 'BUTTON' && e.target.blur) { e.preventDefault(); e.target.blur(); }
    if (k === ' ' && !vehicles.controlsPlayer && !moto.isMounted && !dragon.isMounted) { doJump(); }
    else if (k === 'f' && !moto.isMounted) doPunch();
  });
  // clique rápido no jogo sem arma = golpe (arrastar continua girando a câmera)
  let down = null;
  renderer.domElement.addEventListener('pointerdown', (e) => { if (e.button === 0) down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (e.button !== 0 || !down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y), dt = performance.now() - down.t;
    down = null;
    if (moved < 6 && dt < 350 && e.pointerType !== 'touch') doPunch();
  });
}

// ---- parceiro(a) com vida e pistola (Rodada 10): ajuda na briga e os inimigos também miram nele(a)
companion.enemies = enemies;
companion.weapons = weapons;
companion.damageTarget = damage.register(companion.asDamageTarget());
weapons.friendlyTargets = [companion.damageTarget];          // seus tiros não acertam o(a) parceiro(a)
enemies.ally = { position: () => companion.allyPos(), target: companion.damageTarget };

// ---- "dois corpos não ocupam o mesmo lugar" para quem não tem física (Rodada 10)
let dogStuckT = 0;
let _pushP = null;
const bodyStats = { wallPush: 0 };
function keepBodiesApart(dt) {
  const obs = vehicles.obstacles, pp = player.group.position;
  // dragão: não entra no lote da casa nem atravessa prédios/muros (só quando está baixo)
  if (dragon.isLoaded && dragon.group) {
    const dp = dragon.group.position;
    if (dp.y < 12) house.pushOutOfLot(dp, 5);
    pushOutStatic(obs, dp, 4.2, dp.y, 5);
    if (!dragon.isMounted && !moto.isMounted && !vehicles.inVehicle) keepApart(dp, pp, 5.5);
  }
  // cachorro: fora das paredes e móveis; se ficar preso do outro lado da parede, alcança você
  const dog = dogs.activeCompanion;
  if (dog && dog.model && dog.model.visible && !(dogs._koT > 0)) {
    const q = dog.model.position;
    const moved = pushOutStatic(obs, q, 0.35, Math.min(q.y, pp.y), 0.8);
    const far = Math.hypot(q.x - pp.x, q.z - pp.z);
    dogStuckT = moved > 0.002 && far > 4 && !dogs.hold ? dogStuckT + dt : Math.max(0, dogStuckT - dt * 0.5);
    if (dogStuckT > 3) {
      const yaw = player.group.rotation.y;
      q.x = pp.x - Math.sin(yaw) * 1.6; q.z = pp.z - Math.cos(yaw) * 1.6;
      dogStuckT = 0;
    }
    if (!moto.isMounted && !vehicles.inVehicle) keepApart(q, pp, 0.7);
  }
  // parceiro(a) a pé: fora das paredes e sem entrar no corpo do jogador
  if (companion.ready && companion.group.visible && !companion.act && ['follow', 'wait', 'goHome', 'fight'].includes(companion.state)) {
    const c = companion.group.position;
    pushOutStatic(obs, c, 0.28, c.y, 1.5);
    if (!vehicles.inVehicle && !moto.isMounted && !dragon.isMounted) keepApart(c, pp, 0.75);
  }
}

// ---- Fase 4: ganchos da casa, interiores, garagens, parceiro(a) e celular
const toast = (t) => minimap._toast(t);
house.toast = toast;
house.heal = (n) => playerHealth.health.heal(n);
house.getHour = () => dayNight.time;
house.setHour = (h) => { dayNight.time = h; };
house.fade = (mid, opts) => fader.run(mid, opts);
house.onObstaclesChanged = () => vehicles.rebuildObstacles();
house.onPoseStart = () => { weapons.drawn = false; };
// guarda-roupa: as roupas do personagem atual (a Yasmin tem as da loja AURA; o Gustavo, a dele)
const outfitKey = () => { const k = player.wardrobe && player.wardrobe.currentOutfitKey; return !k || k === 'padrao' ? 'yasmin' : k; };
house.outfits = () => (ui.currentCharacterId === 'gustavo' ? ['gustavo'] : ['yasmin', ...SaveGame.outfits().filter((k) => k === 'vestido_branco' || k === 'rosa')]);
house.currentOutfit = outfitKey;
house.changeOutfit = (k) => player.changeOutfit(k);
window.addEventListener('roupaComprada', (e) => { if (e && (e.detail === 'vestido_branco' || e.detail === 'rosa')) SaveGame.addOutfit(e.detail); });
interiors.fade = (mid, opts) => fader.run(mid, opts);
interiors.toast = toast;
interiors.getHour = () => dayNight.time;
interiors.isArmed = () => weapons.drawn;
interiors.heal = (n) => playerHealth.health.heal(n);
// depois do teleporte a câmera vai junto na hora (sem "voar" pelo mapa)
interiors.onTeleport = (p, camYaw) => { orbitCamera.target.set(p.x, p.y + 1.1, p.z); orbitCamera.yaw = camYaw; };
garages.toast = toast;
garages.onChange = () => vehicles.rebuildObstacles();
companion.toast = toast;
companion.getHour = () => dayNight.time;
let gameDay = 0, lastHour = dayNight.time;
companion.getDay = () => gameDay;

// celular (N): contatos, mensagens, câmera, galeria, GPS, agenda, ajustes
const phone = new Phone({ input });
phone.toast = toast;
phone.canOpen = () => playing() && !playerHealth.dead && !dialogue.isOpen && !inShop() && !(weapons.wheel && weapons.wheel.isOpen) && !police.busted;
// o personagem pega o celular na mão e a tela 3D mostra o mesmo que o celular do canto
const phoneProp = new PhoneProp({ scene, player, phone });
phone.getHour = () => dayNight.time;
phone.isRaining = () => typeof dayNight.isRaining === 'function' && dayNight.isRaining();
phone.getMoney = () => Storage.getMoney();
phone.objective = () => { const m = story.current(); return m ? `${m.title}: ${m.objective}` : null; };
phone.companionName = () => companion.name || 'Parceiro(a)';
const COMP_STATE = { home: 'em casa', follow: 'com você', toCar: 'entrando no carro', enterCar: 'entrando no carro', car: 'no carro com você', exitCar: 'descendo do carro', wait: 'te esperando', goHome: 'voltando para casa', arriving: 'a caminho', off: 'chegando...', fall: 'caindo!', stumble: 'se levantando', ko: 'machucado(a), indo para casa', toMount: 'subindo na garupa', mount: 'na garupa com você' };
phone.companionState = () => {
  if (companion.dead) return 'no hospital (volta para casa logo)';
  const s = companion.fighting ? 'na briga com você' : (COMP_STATE[companion.state] || companion.state);
  return `${s} · vida ${Math.round(companion.health.frac * 100)}%`;
};
phone.setWaypoint = (x, z, label) => minimap.setWaypoint(x, z, label);
phone.clearWaypoint = () => minimap.clearWaypoint();
phone.capture = () => {
  try {
    renderer.render(scene, camera);
    const src = renderer.domElement, cv = document.createElement('canvas');
    cv.width = 320; cv.height = Math.max(1, Math.round((320 * src.height) / Math.max(1, src.width)));
    cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', 0.72);
  } catch (e) { console.warn('[Celular] foto', e); return null; }
};
phone.places = [
  { icon: '🏠', label: 'Casa de Gustavo e Yasmin', ...house.doorPos },
  ...police.stations.map((st) => ({ icon: '🚓', label: st.name, x: st.door.x, z: st.door.z })),
  { icon: '🏖️', label: 'Praia (calçadão)', x: -205, z: 362 },
  { icon: '🎡', label: 'Píer e roda-gigante', x: BEACH.pier.x, z: BEACH.pier.z0 + 3 },
  { icon: '🚁', label: 'Heliponto (Salva-Mar)', x: BEACH.helipad.x, z: BEACH.helipad.z },
  { icon: '👕', label: 'Loja AURA', ...(v3(loja.doorPos) || { x: 120, z: 30 }) },
  { icon: '🔫', label: 'ARSENAL', ...(v3(arsenal.doorPos) || { x: -120, z: 30 }) },
  { icon: '☕', label: 'Café da Praça', x: CAFE.x, z: CAFE.z },
  { icon: '🏰', label: 'Castelo', x: 0, z: -230 },
];
const deliverOwnCar = () => {
  if (vehicles.inVehicle) return 'Você já está dirigindo! Me liga quando precisar.';
  const pp = player.group.position;
  const spots = vehicles.graph.parking
    .map((s) => ({ s, d: Math.hypot(s.x - pp.x, s.z - pp.z) }))
    .filter((o) => o.d > 9 && o.d < 80).sort((a, b) => a.d - b.d);
  const pick = spots.find((o) => !vehicles._tooClose(o.s.x, o.s.z, 6));
  if (!pick) return 'Não achei vaga perto de você. Vá para uma rua e me ligue de novo.';
  if (ownCar.v && ownCar.v.active && ownCar.v !== vehicles.current) { ownCar.v.keep = false; vehicles.despawn(ownCar.v); }
  const v = spawnOwnCar(pick.s.x, pick.s.z, pick.s.yaw);
  if (!v) return 'O guincho quebrou no caminho... tente de novo.';
  minimap.setWaypoint(pick.s.x, pick.s.z, 'Seu carro');
  return 'Deixei seu carro estacionado aqui perto. Marquei no GPS!';
};
// delivery de verdade (FoodDelivery): paga na hora, o motoboy sai do restaurante até você
delivery.toast = toast;
delivery.heal = (n) => playerHealth.health.heal(n);
phone.delivery = delivery;
phone.places.push(...delivery.restaurants.map((r) => ({ icon: r.icon, label: r.name, x: r.door.x, z: r.door.z })));
const orderPizza = () => delivery.placeOrder('pizza').text;
phone.contacts = [
  {
    icon: '❤️', get name() { return companion.name || 'Parceiro(a)'; },
    actions: [
      { label: 'Vem me encontrar', run: () => { if (!companion.ready) return 'Estou me arrumando, já já fico pronta(o)!'; if (companion.dead) return 'Estou no hospital... Assim que tiver alta eu vou para casa.'; const was = companion.following; companion.call(); return was ? 'Já estou do seu lado!' : 'Tô indo! Chego rapidinho.'; } },
      { label: 'Volta para casa', run: () => { if (!companion.following) return 'Já estou em casa te esperando!'; if (companion.inCar) return 'Me deixa em casa primeiro, né?'; companion.sendHome(); return 'Tá bom, te espero em casa!'; } },
    ],
  },
  { icon: '🔧', name: 'Mecânico Zé', actions: [{ label: 'Trazer meu carro', run: deliverOwnCar }] },
  { icon: '🍕', name: 'Pizzaria do Dragão', actions: [{ label: 'Pedir uma pizza (delivery)', run: orderPizza }, { label: 'Como está meu pedido?', run: () => { const s = delivery.status(); return s && s.active ? `${s.title}: ${s.lines[0]}` : 'Nenhum pedido em andamento. Peça pelo app 🛵 Delivery!'; } }] },
  {
    icon: '🚁', name: 'Salva-Mar', actions: [{ label: 'Onde está o helicóptero?', run: () => {
      if (heli && heli.active && !heli.burnt) { minimap.setWaypoint(heli.x, heli.z, 'Helicóptero'); return 'O Colibri está aqui: marquei no seu GPS. Bom voo!'; }
      return 'O helicóptero está na manutenção. Volte daqui a pouco.';
    } }],
  },
  {
    icon: '🎩', name: 'Dom Valério', actions: [{ label: 'Ligar', run: () => {
      const m = story.current();
      if (m && (m.id === '1-1' || m.id === '1-2')) { minimap.setWaypoint(CAFE.x, CAFE.z, 'Café da Praça'); return 'Estou no Café da Praça. Venha logo, temos muito o que conversar.'; }
      return 'Agora não posso falar. Os tempos estão difíceis.';
    } }],
  },
];

// tecla E: ações de contexto (portas, sofá, TV, cama, garagem, roda-gigante, parceiro)
const interact = new Interact();
for (const src of [house, interiors, garages, beach, companion, shopCrime, delivery]) interact.add((pos) => src.interactions(pos));
interact.canAct = () => playing() && !vehicles.controlsPlayer && !missions.controlsPlayer && !moto.isMounted && !dragon.isMounted
  && !inShop() && !playerHealth.dead && !dialogue.isOpen && !beach.controlsPlayer && !fader.busy && !player.inFreefall && !police.busted;

// ---- polícia: ganchos (avisos, missão sem polícia, safe house, prisão e cadeia)
police.toast = toast;
shopCrime.toast = toast;
police.domElement = renderer.domElement;
police.lights = lightRig;   // à noite o giroflex ilumina a rua (as 2 luzes fixas da casa/interiores)
police.fade = (mid, opts) => fader.run(mid, opts);
police.suppress = () => !!missions.active;
police.isSafe = (p) => house.inLot(p.x, p.z);
police.onBusted = () => {
  if (vehicles.controlsPlayer) vehicles.forceExit();
  if (moto.isMounted) moto.toggleMount(player, dogs);
  if (dragon.isMounted) dragon.toggleMount(player, dogs);
  if (house.controlsPlayer) house.standUp();
  if (phone.isOpen) phone.toggle(false);
  weapons.drawn = false;
  player.setInput(0, 0, orbitCamera.yaw, false);
};
police.onJail = (st) => {
  interiors.reset();
  if (st) {
    orbitCamera.yaw = st.yaw + Math.PI;
    orbitCamera.target.set(player.group.position.x, player.group.position.y + 1.1, player.group.position.z);
  }
};
// o(a) parceiro(a) começa o jogo ao lado do jogador (antes ficava em casa e ninguém achava)
companion.startWithPlayer = true;
ui.contextUse = () => interact.tryUse();

// Escolha de personagem (retrato do modelo 3D quando falta a foto)
const charSelect = new CharacterSelect({
  renderer, scene, player,
  onBack: () => ui.mainMenu.show(),
  getCurrentId: () => ui.currentCharacterId || 'yasmin',
});
ui.charSelect = charSelect;

// Pausa com mapa/GPS, história e gráficos; menu principal com gráficos
ui.pauseMenu.attach({ minimap, graphics, story });
ui.mainMenu.attachGraphics(graphics);
graphics.onChange = () => {
  graphics.refreshPanels();
  ui.mainMenu.refreshGraphicsLabel();
  minimap._toast(`⚙️ Gráficos: ${graphics.label}`);
};

// Fim do carregamento: some a tela de loading e aparece o menu principal
loading.whenDone(() => {
  ui.isWorldLoaded = true;
  if (!ui.isGameStarted) ui.mainMenu.show();
  // castelo/árvores carregam depois: os veículos releem os obstáculos fixos da física
  vehicles.rebuildObstacles();
  // os retratos 3D dos dois personagens já começam a ser feitos no menu (ficam prontos antes do JOGAR)
  setTimeout(() => charSelect.preparePortraits(), 400);
});

if (CONFIG.DEBUG) {
  window.game = { scene, renderer, camera, dayNight, water, city, roads, ui, npcs, weapons, minimap, forestManager, loja, graphics,
    loading, moto, dragon, player, dogs, animals, damage, playerHealth, arsenal, story, charSelect, orbitCamera, physics, PLACES, vehicles,
    dialogue, conversations, input, enemies, missions, campaign, cafe, castle, escada, castleYard,
    beach, house, interiors, garages, companion, phone, interact, lightRig, fader, ownCar, SaveGame,
    police, shopCrime, phoneProp, delivery,
    get heli() { return heli; } };
}

// Rodada 14.2 — diagnóstico de desempenho (F3): placa de vídeo em uso e tempo de CPU por sistema.
// Se o navegador estiver renderizando por software (SwiftShader / "Microsoft Basic Render"),
// aparece um aviso vermelho com o passo a passo para ligar a placa de vídeo.
const prof = new Profiler();
fps.profiler = prof;
if (window.game) window.game.prof = prof;
fps.setGPU(graphics.gpuName, isSoftwareGPU(graphics.gpuName));
if (isSoftwareGPU(graphics.gpuName)) console.warn('[GPU] renderização por software:', graphics.gpuName);
// a placa "caiu" (driver reiniciou / memória de vídeo estourou): o Chrome passa a desenhar por software
// depois de algumas quedas — avisa para fechar e abrir o navegador de novo
renderer.domElement.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  console.warn('[GPU] contexto WebGL perdido');
  minimap._toast('⚠️ A placa de vídeo reiniciou (contexto WebGL perdido). Feche TODAS as janelas do navegador e abra de novo; se repetir, use o modo gráfico Hard.');
});
for (const [o, m, label] of [
  [physics, 'step', 'física'], [player, 'update', 'jogador'], [vehicles, 'update', 'veículos'], [npcs, 'update', 'pedestres'],
  [enemies, 'update', 'inimigos'], [police, 'update', 'polícia'], [companion, 'update', 'parceiro(a)'], [weapons, 'update', 'armas'],
  [forestManager, 'update', 'árvores'], [animals, 'update', 'animais'], [dayNight, 'update', 'dia/noite'], [water, 'update', 'água'],
  [city, 'updateLighting', 'luzes'], [city, 'update', 'cidade'], [roads, 'update', 'ruas'], [minimap, 'update', 'radar'],
  [minimap, 'renderViews', 'mapa'], [beach, 'update', 'praia'], [house, 'update', 'casa'], [dragon, 'update', 'dragão'],
  [moto, 'update', 'moto'], [dogs, 'update', 'cachorro'], [orbitCamera, 'update', 'câmera'], [escada, 'update', 'escada'],
  [delivery, 'update', 'delivery'], [shopCrime, 'update', 'assalto'], [interiors, 'update', 'interiores'], [garages, 'update', 'garagens'],
  [phone, 'update', 'celular'], [phoneProp, 'update', 'cel. na mão'], [graphics, 'update', 'gráficos'], [ui, 'updateGamepad', 'interface'],
  [interact, 'update', 'interações'], [loja, 'update', 'loja'], [arsenal, 'update', 'arsenal'], [melee, 'update', 'briga'],
  [playerHealth, 'update', 'vida'], [damage.bars, 'update', 'barras'], [gameModeManager, 'update', 'modos'],
  [missions, 'update', 'missões'], [campaign, 'update', 'campanha'], [renderer, 'render', 'render'],
]) prof.wrap(o, m, label);

// ==========================================
// LOOP PRINCIPAL DE EXECUÇÃO
// ==========================================
function animate() {
  requestAnimationFrame(animate);
  prof.beginFrame();

  // Janela minimizada / tamanho 0x0: render com framebuffer sem anexos gera
  // GL_INVALID_FRAMEBUFFER_OPERATION. Pula o frame e descarta o tempo acumulado.
  if (document.hidden || window.innerWidth <= 0 || window.innerHeight <= 0) {
    clock.getDelta();
    return;
  }

  const rawDelta = clock.getDelta();
  const realDelta = Math.min(rawDelta, 0.1);
  // câmera lenta: roda de armas aberta (GTA V) ou sequência de morte — o MUNDO desacelera,
  // a câmera, o HUD e a roda continuam no tempo real
  const timeScale = weapons.timeScale * playerHealth.timeScale * missions.timeScale * police.timeScale;
  const delta = realDelta * timeScale;
  const elapsed = clock.getElapsedTime();
  fps.update(rawDelta);
  graphics.update(rawDelta, ui.isGameStarted && !ui.isPaused && !roads.isEditing);

  const activePlayerPos = vehicles.inVehicle ? vehicles.current.proxy.position
    : (moto && moto.isMounted) ? moto.group.position : player.group.position;
  // dentro de uma casa de morador: trânsito, pedestres e gangues continuam em volta da porta
  const streamPos = interiors.inside ? interiors.anchor.position : activePlayerPos;

  // ---- TEMPO DO MUNDO ----------------------------------------------------------------
  // Com o editor ativo, o relógio do mundo para: dayNight.update(0) NÃO avança a hora, as nuvens, a
  // chuva, a tempestade nem os shaders de estrelas/aurora — mas AINDA recalcula sol/luz/sombras a
  // partir de dayNight.time, então o slider "Hora do dia" continua funcionando ao vivo.
  const editing = roads.isEditing;
  const worldDelta = editing ? 0 : delta;
  if (!editing) worldElapsed += delta;

  if (editing && !wasEditing && EDITOR_DAYLIGHT_HOUR !== null) {
    const h = dayNight.time;
    if (h < 7 || h > 17) dayNight.time = EDITOR_DAYLIGHT_HOUR; // trabalhar no escuro é ruim
  }
  if (!editing && wasEditing) vehicles.rebuildObstacles(); // o editor pode ter movido prédios/árvores
  wasEditing = editing;

  dayNight.update(worldDelta, activePlayerPos);
  water.update(worldDelta, worldElapsed, activePlayerPos, dayNight);
  // janelas acesas, postes (lentes + manchas) e luzes reais nos postes perto da câmera
  const raining = typeof dayNight.isRaining === 'function' && dayNight.isRaining();
  city.updateLighting(CityGenerator.nightFactor(dayNight.time, raining), camera.position, delta);

  city.update(worldDelta); // aplica edições da GUI (terreno/tamanho) e anima neons só fora do editor
  roads.update(delta);     // tempo REAL: o pan da câmera do editor precisa do delta verdadeiro

  ui.updateGamepad(elapsed, activePlayerPos);

  // --- NOVA LÓGICA DO EDITOR ---
  if (roads.isEditing) {
    // MODO EDITOR: Pausa o jogador e a física. A câmera vira modo "Drone" livre.
    orbitCamera.update(roads.editorFocus, delta);
    forestManager.update(worldDelta, camera.position, true);
    animals.update(worldDelta, worldElapsed);
    npcs.update(0, { camera });
    vehicles.update(0, { camera, hour: dayNight.time });
    enemies.update(0, { camera });
    weapons.update(0, { realDt: realDelta, enabled: false, time: elapsed });
  } else if (ui.isGameStarted && !ui.isPaused) {
    // MODO JOGO NORMAL
    // o(a) parceiro(a) é o outro personagem (escolhido quando o jogo começa)
    if (ui.currentCharacterId && companionFor !== ui.currentCharacterId) { companionFor = ui.currentCharacterId; companion.setPlayerCharacter(companionFor); }
    if (dayNight.time < lastHour - 12) gameDay++;
    lastHour = dayNight.time;
    vehicles.focusOverride = interiors.inside ? interiors.anchor.position : null;
    physics.step(delta);
    // Rede de segurança: se o corpo atravessar o piso (ex.: teleporte, queda muito rápida), volta para cima.
    if (player.body && !(moto && moto.isMounted) && !(dragon && dragon.isMounted) && !vehicles.controlsPlayer && !posed()) {
      const bp = player.body.position;
      const floorY = city.getSurfaceHeight(bp.x, bp.z);
      if (bp.y < floorY - 1.5) {
        bp.y = floorY + player.height / 2 + 0.2;
        player.body.velocity.set(0, 0, 0);
      }
      // Rodada 11: o corpo NUNCA fica dentro de uma parede. A física às vezes deixa a cápsula
      // afundar nas paredes finas (0,3 m) das lojas, delegacias e restaurantes (FPS baixo, quina
      // de parede); aqui o círculo do corpo é empurrado para fora dos mesmos obstáculos que os
      // carros usam. Degraus baixos e rampas não contam.
      if (player.body.collisionFilterMask !== 0 && !missions.controlsPlayer && !police.busted) {
        const feet = bp.y - player.height / 2;
        const q = _pushP || (_pushP = { x: 0, z: 0 });
        q.x = bp.x; q.z = bp.z;
        if (pushOutStatic(vehicles.obstacles, q, (player.radius || 0.35) * 0.95, feet, 1.5) > 0.002) {
          const nx = q.x - bp.x, nz = q.z - bp.z, l = Math.hypot(nx, nz) || 1;
          bp.x = q.x; bp.z = q.z;
          // tira só a velocidade que empurrava contra a parede (desliza ao longo dela)
          const v = player.body.velocity, vn = (v.x * nx + v.z * nz) / l;
          if (vn < 0) { v.x -= (nx / l) * vn; v.z -= (nz / l) * vn; }
          bodyStats.wallPush++;
        }
      }
    }
    ui.updateHUDButtons(activePlayerPos);
    // cachorro espera (no chão) enquanto você está num veículo, na roda-gigante, no sofá/cama ou caindo
    dogs.hold = vehicles.controlsPlayer || moto.isMounted || posed() || player.inFreefall || missions.controlsPlayer;

    if (dragon && dragon.isMounted) {
      dragon.update(delta, player, input, orbitCamera.yaw, dogs);
      moto.update(delta, player, input, dayNight);
    } else if (moto && moto.isMounted) {
      moto.update(delta, player, input, dayNight);
      dogs.update(delta);
      dragon.update(delta, player, input, orbitCamera.yaw, dogs);
    } else {
      // entrando/dirigindo/saindo de um veículo, ou sentado numa cena: outro sistema move o
      // personagem e a animação (até a porta ele anda num trajeto roteirizado, como no GTA)
      if (!vehicles.controlsPlayer && !missions.controlsPlayer && !posed()) {
        if (!inShop() && !minimap.bigMapOpen && !playerHealth.dead && !weapons.wheel.isOpen && !dialogue.isOpen && !police.busted) {
          const { forward, right, isRunning } = input.getMovement();
          player.setInput(forward, right, orbitCamera.yaw, isRunning && !weapons.aiming);
        } else {
          player.setInput(0, 0, orbitCamera.yaw, false);
        }
        player.update(delta, elapsed);
      }
      moto.update(delta, player, input, dayNight);

      dogs.update(delta);
      dragon.update(delta, player, input, orbitCamera.yaw, dogs);
    }
    // Rodada 10: ninguém atravessa ninguém. Dragão fora da casa e dos prédios; cachorro fora das
    // paredes (e, se ficar preso do lado de fora, alcança você); veja src/core/Separation.js
    keepBodiesApart(delta);

    if (dialogue.isOpen) dialogue.pollGamepad(input.getGamepad());

    // trânsito, carros estacionados e o veículo do jogador (colisão também da moto Twister)
    const motoDist = moto.isLoaded && !moto.isMounted ? player.group.position.distanceTo(moto.group.position) : Infinity;
    vehicles.update(delta, { camera, realDt: realDelta, moto, hour: dayNight.time, playing: playing(), motoDist });
    if (moto.isMounted) vehicles.collideMoto(moto, delta);

    // ---- Fase 4: praia, casa, interiores, garagens, parceiro(a), ações (E), luz interna, celular
    const nightK = CityGenerator.nightFactor(dayNight.time, raining);
    beach.update(delta, { camera, night: nightK, active: true });
    house.update(delta, {
      playerPos: player.group.position, night: nightK, vehicles: vehicles.vehicles,
      vehicle: vehicles.inVehicle ? vehicles.current : null,
      others: companion.ready && companion.group.visible && !companion.inCar && !companion.riding ? [companion.group.position] : null,
    });
    interiors.update(delta);
    garages.update(delta, { playerPos: player.group.position, vehicles: vehicles.vehicles });
    companion.update(delta, {
      playerPos: player.group.position, playerYaw: player.group.rotation.y, camera,
      mounted: moto.isMounted || dragon.isMounted, interior: interiors.inside ? interiors.anchor.position : null,
      playerPose: house.pose ? house.pose.kind : null,
      playerFalling: player.inFreefall,
      moto, dragon,                        // garupa (Rodada 10)
      beach,                               // roda-gigante: senta do seu lado (Rodada 12)
      canShoot: playing() && !playerHealth.dead && !police.busted,
    });
    const carNear = vehicles.state === 'foot' && vehicles.canAct() ? vehicles.nearestEnterable(3.3) : null;
    interact.update(player.group.position, carNear ? carNear.dist : Infinity);
    lightRig.apply();
    phone.update(realDelta);
    // helicóptero e carro do jogador voltam para o lugar deles se forem destruídos (com o jogador longe)
    respawnT -= delta;
    if (respawnT <= 0) {
      respawnT = 3;
      const pp = player.group.position;
      const usingHeli = heli && vehicles.current === heli && vehicles.state !== 'foot';
      const heliGone = !heli || !heli.active || (heli.burnt && heli.burnT <= 0);
      if (heliGone && !usingHeli && Math.hypot(pp.x - BEACH.helipad.x, pp.z - BEACH.helipad.z) > 130) {
        if (heli && heli.active) { heli.keep = false; vehicles.despawn(heli); }
        heli = spawnHeli();
      }
      const ov = ownCar.v, gs = house.garageSpot();
      const carGone = !ov || !ov.active || !ov.ownCar || (ov.burnt && ov.burnT <= 0);
      if (carGone && vehicles.current !== ov && Math.hypot(pp.x - gs.x, pp.z - gs.z) > 70) {
        if (ov && ov.active && ov.burnt) { ov.keep = false; vehicles.despawn(ov); }
        spawnOwnCar(gs.x, gs.z, gs.yaw);
      }
    }

    gameModeManager.update(delta, elapsed);
    minimap.vehicle = dragon.isMounted ? 'dragao' : moto.isMounted ? 'moto' : vehicles.inVehicle ? (vehicles.current.T.kind === 'heli' ? 'dragao' : 'carro') : 'pe';
    minimap.update(realDelta, orbitCamera.yaw);

    forestManager.update(delta, camera.position, false);
    animals.update(delta, elapsed);

    if (player && !moto.isMounted && !vehicles.controlsPlayer) {
      loja.update(activePlayerPos, delta);
      arsenal.update(activePlayerPos, delta);
    }

    escada.update(delta, elapsed, dayNight);
    orbitCamera.capDistance = interiors.inside ? capInterior : house.inLot(activePlayerPos.x, activePlayerPos.z) ? capHouse : null;
    orbitCamera.update(vehicles.inVehicle ? vehicles.cameraTarget : activePlayerPos, realDelta);
    missions.applyCamera(camera); // cena em 1ª pessoa (mesa de xadrez)

    // armas (depois da câmera: a mira usa a posição atual) e pedestres
    weapons.update(delta, { realDt: realDelta, playerPos: player.group.position, enabled: true, time: elapsed });
    // briga sem arma: o dano sai no meio do golpe; golpeando quase não anda
    melee.update(delta);
    if (melee.busy) player.speedMultiplier = 0.25;
    // celular na mão (IK depois da animação e das armas): só a pé
    const onFootFree = !vehicles.controlsPlayer && !moto.isMounted && !dragon.isMounted && !posed() && !missions.controlsPlayer;
    if (!onFootFree || player.inFreefall) phoneProp.hide();
    else phoneProp.update(realDelta, phone.isOpen && !playerHealth.dead && !police.busted && !fader.busy);
    playerHealth.update(delta, realDelta, { mounted: moto.isMounted || dragon.isMounted || vehicles.controlsPlayer || posed() });
    damage.bars.update(realDelta, camera);
    const pv = vehicles.inVehicle ? vehicles.current : null;
    npcs.update(delta, {
      camera,
      playerPos: streamPos,
      playerArmed: weapons.drawn && !moto.isMounted,
      motoPos: pv ? pv.proxy.position : moto.isMounted ? moto.group.position : null,
      motoSpeed: pv ? pv.speed : moto.speed,
      motoYaw: pv ? pv.yaw : moto.group.rotation.y,
      motoHitRadius: pv ? 0 : 1.6,
      hour: dayNight.time,
    });
    // gente armada (gangues e missões); eles escutam os tiros do jogador
    if (weapons.stats.shots !== lastShots) {
      lastShots = weapons.stats.shots;
      enemies.reportGunshot(player.group.position, 50);
      beach.reportThreat(player.group.position, 45);   // banhistas correm dos tiros
    }
    camera.getWorldDirection(_aimDir);
    enemies.update(delta, {
      playerPos: dragon.isMounted ? dragon.group.position : streamPos,
      camera, inVehicle: vehicles.inVehicle, vehicle: vehicles.current,
      playerMoving: pv ? Math.abs(pv.speed) > 3 : moto.isMounted ? Math.abs(moto.speed) > 3 : player.isMoving,
      aiming: weapons.aiming, aimDir: _aimDir, aimFrom: camera.position, playerArmed: weapons.drawn,
    });
    // atendentes das lojas (depois das lojas: elas mexem nos braços) e a polícia
    shopCrime.update(delta, { playerPos: player.group.position, armed: weapons.drawn, aiming: weapons.aiming, aimDir: _aimDir, aimFrom: camera.position });
    police.update(delta, {
      playerPos: activePlayerPos, camera, realDt: realDelta,
      inVehicle: vehicles.inVehicle, vehicle: vehicles.inVehicle ? vehicles.current : null,
      mounted: moto.isMounted || dragon.isMounted,
      vehSpeed: vehicles.inVehicle ? Math.abs(vehicles.current.speed) : moto.isMounted ? Math.abs(moto.speed) : 0,
      armed: weapons.drawn, aiming: weapons.aiming, dead: playerHealth.dead,
      night: nightK, indoors: interiors.inside || !!house.roomAt(player.group.position.x, player.group.position.z),
    });
    // delivery: o motoboy vai até a sua posição exata (num interior: até a porta de onde você entrou)
    delivery.update(delta, {
      playerPos: interiors.inside ? interiors.anchor.position : activePlayerPos,
      inVehicle: (vehicles.inVehicle && !(vehicles.current.T.kind === 'heli' && !vehicles.current.landed)) || moto.isMounted,
      vehSpeed: vehicles.inVehicle ? Math.abs(vehicles.current.speed) : moto.isMounted ? Math.abs(moto.speed) : 0,
      dead: playerHealth.dead, busted: !!police.busted,
    });
    missions.update(delta, realDelta);
    campaign.update(delta, {
      playerPos: activePlayerPos, inVehicle: vehicles.inVehicle,
      mounted: moto.isMounted || dragon.isMounted, dead: playerHealth.dead, busted: !!police.busted,
    });
  } else if (ui.isGameStarted && ui.isPaused) {
    // PAUSA: o mundo para, mas o mapa da pausa continua interativo (zoom, arrastar, GPS)
    minimap.renderViews(realDelta);
    weapons.update(0, { realDt: realDelta, enabled: false, time: elapsed });
  } else if (!ui.isGameStarted) {
    if (charSelect.isOpen) charSelect.tryPortraits();
    orbitCamera.yaw += 0.15 * delta;
    forestManager.update(delta, camera.position, false);
    npcs.update(delta, { camera, hour: dayNight.time });
    vehicles.update(delta, { camera, hour: dayNight.time, playing: false }); // trânsito ao fundo do menu
    animals.update(delta, elapsed);
    dragon.update(delta, player, input, orbitCamera.yaw, dogs);
    orbitCamera.update(player.group.position, delta);
  }

  if (CONFIG.DEBUG && ui.isGameStarted && !ui.isPaused && !roads.isEditing) {
    const { forward, right } = input.getMovement();
    debug.update(
      `forward: ${forward.toFixed(2)} | right: ${right.toFixed(2)}\n` +
      `pos: (${activePlayerPos.x.toFixed(1)}, ${activePlayerPos.z.toFixed(1)})\n` +
      `camYaw: ${THREE.MathUtils.radToDeg(orbitCamera.yaw).toFixed(0)}° | pitch: ${THREE.MathUtils.radToDeg(orbitCamera.pitch).toFixed(0)}°\n` +
      `fps: ${(1 / delta).toFixed(0)}`
    );
  }

  renderer.render(scene, camera);
  prof.endFrame();
}

animate();

window.addEventListener('resize', () => {
  if (window.innerWidth <= 0 || window.innerHeight <= 0) return; // minimizada: mantém o último tamanho válido
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
//if (typeof roads.attachEditor === 'function')