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
import { Collectibles } from './world/Collectibles.js';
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

// ==========================================
// CENA, CÂMERA, RENDERER E CICLO DIA/NOITE
// ==========================================
const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 4000);
const listener = new THREE.AudioListener();
camera.add(listener);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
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

const roads = new RoadSystem({ city, scene, roadOffset: 0.05 }); 

roads.addRoundabout(0, 0, 40, 16);
roads.addRoute([[48, 0], [230, 0], [400, 0]], 'via-dupla', 14);
roads.addRoute([[-48, 0], [-170, 0], [-300, 0]], 'via-dupla', 14);
roads.addRoute([[0, -48], [0, -130], [0, -214]], 'via-dupla', 14);
roads.addRoute([[34, 34], [58, 56], [76, 80], [84, 100]], 'via-dupla', 14);

city.populate(roads);

const world = { obstacleMeshes: [] };
const ground = city.groundMesh;

// ==========================================
// TAMANHO DO MUNDO: solo da cidade + anel de água, sempre juntos e SEM dispose
//  - city.setParameters({ worldSize }) ESCALA groundMesh / oceano decorativo / piso físico
//  - water.setWorldSize() reescreve os vértices do anel de água e do leito no lugar
// O anel de água começava em ±125 m e ficava ESCONDIDO sob o solo de 900 m da cidade: por isso
// os sliders "Tamanho do solo / Extensão do oceano" pareciam não fazer nada. Agora andam juntos.
// ==========================================
water.setWorldSize(city.worldSize, Math.max(water.oceanSize, city.worldSize * 1.4), { silent: true });
city.onWorldSizeChange = (size) => water.setWorldSize(size, Math.max(water.oceanSize, size * 1.4), { silent: true });
water.onWorldSizeChange = (land) => city.setParameters({ worldSize: land });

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
const collectibles = new Collectibles({ scene });
const loja = new Shop(scene);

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
  spawnPosition: new THREE.Vector3(5, 5, 5),
});

const dogs = new Dogs({ scene, player });
dogs.spawnCompanion('golden');

const gameModeManager = new GameModeManager({ scene, player });
const minimap = new Minimap({ player, gameModeManager });
const input = new Input();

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

if (CONFIG.DEBUG) window.game = { scene, renderer, camera, dayNight, water, city, roads, ui };

// ==========================================
// LOOP PRINCIPAL DE EXECUÇÃO
// ==========================================
function animate() {
  requestAnimationFrame(animate);

  const delta = Math.min(clock.getDelta(), 0.1);
  const elapsed = clock.getElapsedTime();

  const activePlayerPos = (moto && moto.isMounted) ? moto.group.position : player.group.position;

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
  wasEditing = editing;

  dayNight.update(worldDelta, activePlayerPos);
  water.update(worldDelta, worldElapsed, activePlayerPos, dayNight);

  city.update(worldDelta); // aplica edições da GUI (terreno/tamanho) e anima neons só fora do editor
  roads.update(delta);     // tempo REAL: o pan da câmera do editor precisa do delta verdadeiro

  ui.updateGamepad(elapsed, activePlayerPos);

  // --- NOVA LÓGICA DO EDITOR ---
  if (roads.isEditing) {
    // MODO EDITOR: Pausa o jogador e a física. A câmera vira modo "Drone" livre.
    orbitCamera.update(roads.editorFocus, delta);
    forestManager.update(worldDelta);
    animals.update(worldDelta, worldElapsed);
  } else if (ui.isGameStarted && !ui.isPaused) {
    // MODO JOGO NORMAL
    physics.step(delta);
    ui.updateHUDButtons(activePlayerPos);

    if (dragon && dragon.isMounted) {
      dragon.update(delta, player, input, orbitCamera.yaw, dogs);
      moto.update(delta, player, input, dayNight);
    } else if (moto && moto.isMounted) {
      moto.update(delta, player, input, dayNight);
      dogs.update(delta);
      dragon.update(delta, player, input, orbitCamera.yaw, dogs);
    } else {
      if (!loja.shopActive) {
        const { forward, right, isRunning } = input.getMovement();
        player.setInput(forward, right, orbitCamera.yaw, isRunning);
      } else {
        player.setInput(0, 0, orbitCamera.yaw, false);
      }
      player.update(delta, elapsed);
      moto.update(delta, player, input, dayNight);

      dogs.update(delta);
      dragon.update(delta, player, input, orbitCamera.yaw, dogs);
    }

    collectibles.update(activePlayerPos, elapsed);
    gameModeManager.update(delta, elapsed);
    minimap.update(orbitCamera.yaw);

    forestManager.update(delta);
    animals.update(delta, elapsed);

    if (player && !moto.isMounted) {
      loja.update(activePlayerPos);
    }

    escada.update(delta, elapsed, dayNight);
    orbitCamera.update(activePlayerPos, delta);
  } else if (!ui.isGameStarted) {
    orbitCamera.yaw += 0.15 * delta;
    forestManager.update(delta);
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
}

animate();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
//if (typeof roads.attachEditor === 'function')