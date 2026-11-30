import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { PATHS } from '../config.js';
import { Health } from '../core/Combat.js';

const DOG_KO_SECONDS = 15;

export class Dogs {
  constructor({ scene, player }) {
    this.scene = scene;
    this.player = player;
    this.activeCompanion = null;
    this.fbxLoader = new FBXLoader();
    this.textureLoader = new THREE.TextureLoader();

    const baseFolder = PATHS?.creatures?.dogFolder || './assets/models/creatures/';
    this.baseFolder = baseFolder;
    this.fallbackFolder = './assets/models/';

    this.dogBreeds = [
      { id: 'golden', name: 'Pastor Alemão', fileName: 'dog_mesh.fbx', targetHeight: 0.75 },
    ];

    // Vida: o cachorro pode ser ferido (tiros/explosões). Sem vida ele fica desacordado
    // DOG_KO_SECONDS e depois levanta (é o companheiro do jogador, não morre).
    this.health = new Health(80);
    this._koT = 0;
    this.health.onDeath = () => { this._koT = DOG_KO_SECONDS; };
    this.hold = false;          // main.js: jogador num veículo/roda-gigante/sofá -> o cachorro espera
    this.groundAt = null;       // (x, z) => altura do chão
  }

  /** Alvo para o DamageSystem. */
  asDamageTarget() {
    const model = () => this.activeCompanion && this.activeCompanion.model;
    return {
      id: 'cachorro', label: 'Cachorro', kind: 'animal',
      health: this.health,
      enabled: () => !!(model() && model().visible),
      spheres: () => {
        const p = model().position;
        return [[p.x, p.y + 0.38, p.z, 0.42, 'corpo'], [p.x + Math.sin(model().rotation.y) * 0.45, p.y + 0.55, p.z + Math.cos(model().rotation.y) * 0.45, 0.2, 'cabeca']];
      },
      position: () => model().position.clone().add(new THREE.Vector3(0, 0.4, 0)),
      barPosition: () => model().position.clone().add(new THREE.Vector3(0, 1.05, 0)),
    };
  }

  // Permite que o Dragon.js oculte/mostre o cachorro ao montar/desmontar
  get companion() {
    return this.activeCompanion ? this.activeCompanion.model : null;
  }

  async _loadTexWithFallback(fileName) {
    try {
      return await this.textureLoader.loadAsync(`${this.baseFolder}${fileName}`);
    } catch (_) {
      return await this.textureLoader.loadAsync(`${this.fallbackFolder}${fileName}`);
    }
  }

  async _loadFbxWithFallback(fileName) {
    try {
      return await this.fbxLoader.loadAsync(`${this.baseFolder}${fileName}`);
    } catch (_) {
      return await this.fbxLoader.loadAsync(`${this.fallbackFolder}${fileName}`);
    }
  }

  async spawnCompanion(breedId = 'golden') {
    const breed = this.dogBreeds.find((b) => b.id === breedId) || this.dogBreeds[0];

    try {
      // 1. Texturas PBR
      let mapB = null, mapN = null, mapR = null;
      try {
        const [texB, texN, texR] = await Promise.all([
          this._loadTexWithFallback('dog_b.png'),
          this._loadTexWithFallback('dog_n.png'),
          this._loadTexWithFallback('dog_r.png'),
        ]);

        texB.colorSpace = THREE.SRGBColorSpace;
        texB.flipY = true;
        texN.flipY = true;
        texR.flipY = true;

        mapB = texB;
        mapN = texN;
        mapR = texR;
      } catch (tErr) {
        console.warn('[Dogs] Texturas PBR não encontradas.');
      }

      // 2. Modelo FBX Principal
      const dogModel = await this._loadFbxWithFallback(breed.fileName);

      dogModel.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;

          if (mapB) {
            child.material = new THREE.MeshStandardMaterial({
              map: mapB,
              normalMap: mapN || null,
              roughnessMap: mapR || null,
              roughness: 0.7,
              metalness: 0.0,
            });
            child.material.needsUpdate = true;
          }
        }
      });

      // 3. Auto-dimensionamento e Altura do Solo
      dogModel.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(dogModel);
      const size = box.getSize(new THREE.Vector3());

      if (size.y > 0.01) {
        const scaleFactor = breed.targetHeight / size.y;
        dogModel.scale.setScalar(scaleFactor);
      }

      dogModel.updateMatrixWorld(true);
      const scaledBox = new THREE.Box3().setFromObject(dogModel);
      const baseYOffset = -scaledBox.min.y + 0.02;

      const playerPos = this.player.group.position;
      dogModel.position.set(playerPos.x + 1.8, playerPos.y + baseYOffset, playerPos.z + 1.8);
      this.scene.add(dogModel);

      // 4. Carregamento de Animações
      const mixer = new THREE.AnimationMixer(dogModel);
      const actions = {};

      const [runFbx, walkFbx, idleFbx, playFbx] = await Promise.all([
        this._loadFbxWithFallback('dog_run.fbx').catch(() => null),
        this._loadFbxWithFallback('dog_walk.fbx').catch(() => null),
        this._loadFbxWithFallback('dog_idle.fbx').catch(() => null),
        this._loadFbxWithFallback('dog_play.fbx').catch(() => null),
      ]);

      if (runFbx && runFbx.animations && runFbx.animations.length > 0) {
        actions['run'] = mixer.clipAction(runFbx.animations[0]);
      }
      if (walkFbx && walkFbx.animations && walkFbx.animations.length > 0) {
        actions['walk'] = mixer.clipAction(walkFbx.animations[0]);
      }
      if (idleFbx && idleFbx.animations && idleFbx.animations.length > 0) {
        actions['idle'] = mixer.clipAction(idleFbx.animations[0]);
      }
      if (playFbx && playFbx.animations && playFbx.animations.length > 0) {
        actions['play'] = mixer.clipAction(playFbx.animations[0]);
        actions['play'].setLoop(THREE.LoopOnce);
        actions['play'].clampWhenFinished = true;
      }

      if (!actions['walk'] && actions['run']) {
        actions['walk'] = actions['run'];
      }

      if (actions['idle']) actions['idle'].play();

      this.activeCompanion = {
        model: dogModel,
        mixer,
        actions,
        currentAction: 'idle',
        baseYOffset,
        // Rodada 8: o jogador ficou mais rápido (2,6 / 7,0 m/s); o cão acompanha
        walkSpeed: 2.8,
        runSpeed: 7.6,
        idleTimer: 0,
        cycleTimer: 0,
        hasPlayedFirst: false,
        isPlayingAnim: false,
        playDuration: 3.2,
        playAnimTimer: 0,
      };

      console.log('[Dogs] Companheiro canino pronto!');
    } catch (err) {
      console.error(`[Dogs] Erro ao carregar "${breed.fileName}":`, err);
    }
  }

  update(delta) {
    if (!this.activeCompanion || !this.player || !this.activeCompanion.model.visible) return;

    const dog = this.activeCompanion;
    if (this._koT > 0) {
      // desacordado: deitado de lado até levantar
      this._koT -= delta;
      dog.model.rotation.z = THREE.MathUtils.lerp(dog.model.rotation.z, Math.PI / 2, Math.min(1, delta * 6));
      if (dog.mixer) dog.mixer.update(delta * 0.15);
      if (this._koT <= 0) { dog.model.rotation.z = 0; this.health.reset(); }
      return;
    }
    const dogPos = dog.model.position;
    // Rodada 12: você está num veículo, na roda-gigante, no sofá/cama...: o cachorro espera
    // sentadinho onde está (no chão), em vez de "voar" atrás de você. Quando você volta a pé
    // e está longe demais, ele aparece perto de você.
    if (this.hold) {
      this._held = true;
      this._holdIdle(dog, delta);
      return;
    }
    const playerPos = this.player.group.position;
    if (this._held) {
      this._held = false;
      const far = Math.hypot(playerPos.x - dogPos.x, playerPos.z - dogPos.z);
      if (far > 70) {
        const yaw = this.player.group.rotation.y || 0;
        dogPos.set(playerPos.x - Math.sin(yaw) * 2.2, playerPos.y + dog.baseYOffset, playerPos.z - Math.cos(yaw) * 2.2);
      }
    }

    const distance = dogPos.distanceTo(new THREE.Vector3(playerPos.x, dogPos.y, playerPos.z));

    let targetAction = 'idle';
    let moveSpeed = 0;
    let extraY = 0;

    if (distance > 5.5) {
      targetAction = 'run';
      moveSpeed = dog.runSpeed;
      extraY = 0.18;
      this._resetIdleCounters(dog);
    } else if (distance > 2.0) {
      targetAction = 'walk';
      moveSpeed = dog.walkSpeed;
      extraY = 0.03;
      this._resetIdleCounters(dog);
    } else {
      if (dog.isPlayingAnim) {
        dog.playAnimTimer += delta;
        targetAction = 'play';

        if (dog.playAnimTimer >= dog.playDuration) {
          dog.isPlayingAnim = false;
          dog.playAnimTimer = 0;
          dog.cycleTimer = 0;
          targetAction = 'idle';
        }
      } else {
        dog.idleTimer += delta;
        dog.cycleTimer += delta;

        const triggerFirstTime = !dog.hasPlayedFirst && dog.idleTimer >= 4.0;
        const triggerRepeatTime = dog.hasPlayedFirst && dog.cycleTimer >= 10.0;

        if ((triggerFirstTime || triggerRepeatTime) && dog.actions['play']) {
          targetAction = 'play';
          dog.isPlayingAnim = true;
          dog.playAnimTimer = 0;
          dog.hasPlayedFirst = true;
        } else {
          targetAction = 'idle';
        }
      }
    }

    const targetY = playerPos.y + dog.baseYOffset + extraY;
    dogPos.y = THREE.MathUtils.lerp(dogPos.y, targetY, delta * 8);

    if (moveSpeed > 0) {
      const dir = new THREE.Vector3().subVectors(playerPos, dogPos);
      dir.y = 0;
      dir.normalize();

      dogPos.x += dir.x * moveSpeed * delta;
      dogPos.z += dir.z * moveSpeed * delta;

      const targetAngle = Math.atan2(dir.x, dir.z);
      let diff = targetAngle - dog.model.rotation.y;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      dog.model.rotation.y += diff * Math.min(delta * 10, 1);

      const turnLean = THREE.MathUtils.clamp(diff * 0.25, -0.2, 0.2);
      dog.model.rotation.z = THREE.MathUtils.lerp(dog.model.rotation.z, -turnLean, delta * 6);
    } else {
      dog.model.rotation.z = THREE.MathUtils.lerp(dog.model.rotation.z, 0, delta * 6);
    }

    if (dog.actions[targetAction] && dog.currentAction !== targetAction) {
      const prevAction = dog.actions[dog.currentAction];
      const nextAction = dog.actions[targetAction];

      if (prevAction) prevAction.fadeOut(0.25);

      nextAction.reset().fadeIn(0.25).play();

      if (targetAction === 'walk' && nextAction === dog.actions['run']) {
        nextAction.timeScale = 0.5;
      } else {
        nextAction.timeScale = 1.0;
      }

      dog.currentAction = targetAction;
    }

    if (dog.mixer) dog.mixer.update(delta);
  }

  /** Parado esperando: fica no chão onde está, animação de repouso. */
  _holdIdle(dog, delta) {
    const p = dog.model.position;
    if (this.groundAt) {
      const g = this.groundAt(p.x, p.z);
      // já estava no ar (seguiu você para cima): desce para o chão. Píer/varanda (< 6 m) ficam.
      if (Number.isFinite(g) && p.y > g + dog.baseYOffset + 6) p.y = g + dog.baseYOffset;
    }
    dog.model.rotation.z = THREE.MathUtils.lerp(dog.model.rotation.z, 0, Math.min(1, delta * 6));
    const want = dog.actions.idle ? 'idle' : dog.currentAction;
    if (want && dog.actions[want] && dog.currentAction !== want) {
      const prev = dog.actions[dog.currentAction];
      if (prev) prev.fadeOut(0.25);
      dog.actions[want].reset().fadeIn(0.25).play();
      dog.actions[want].timeScale = 1;
      dog.currentAction = want;
    }
    this._resetIdleCounters(dog);
    if (dog.mixer) dog.mixer.update(delta);
  }

  _resetIdleCounters(dog) {
    dog.idleTimer = 0;
    dog.cycleTimer = 0;
    dog.hasPlayedFirst = false;
    dog.isPlayingAnim = false;
    dog.playAnimTimer = 0;
  }
}