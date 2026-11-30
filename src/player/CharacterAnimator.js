import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';

const HIPS_ROTATION_CORRECTION =
  new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);

const ROOT_BONE_KEYWORDS = ['hips', 'pelvis', 'root'];
// Rodada 13: golpes, pulo, comemorações e beijo tocam uma vez e voltam para a locomoção
export const ONE_SHOT_ACTIONS = ['punch', 'kick', 'kick2', 'boxing', 'jump', 'victory', 'excited', 'falling', 'kiss'];

/**
 * Lê um arquivo de animação: GLB/GLTF ou FBX (Mixamo), inclusive sem extensão (o "stairs"
 * do projeto é um FBX sem ".fbx"): decide pelo cabeçalho do arquivo. Retorna os clipes.
 */
export async function loadAnimationClips(url, gltfLoader = null) {
  const fl = new THREE.FileLoader();
  fl.setResponseType('arraybuffer');
  let safe = url;
  try { safe = encodeURI(decodeURI(url)); } catch (_) { /* já codificado */ }
  const data = await fl.loadAsync(safe);
  return parseAnimationClips(data, url, gltfLoader);
}

/** Mesmo que loadAnimationClips, a partir dos bytes já lidos (testes em Node). */
export async function parseAnimationClips(data, url = '', gltfLoader = null) {
  const head = String.fromCharCode(...new Uint8Array(data, 0, Math.min(20, data.byteLength)));
  const base = url.slice(0, url.lastIndexOf('/') + 1);
  if (head.startsWith('glTF') || head.trimStart().startsWith('{')) {
    const L = gltfLoader || new GLTFLoader();
    const g = await new Promise((res, rej) => L.parse(data, base, res, rej));
    return g.animations || [];
  }
  if (head.startsWith('Kaydara FBX') || /\.fbx$/i.test(url) || head.startsWith('; FBX')) {
    return new FBXLoader().parse(data, base).animations || [];
  }
  throw new Error(`formato de animação desconhecido: ${url}`);
}

export function normalizeBoneName(name) {
  return name
    .replace(/^.*\|/, '')
    .replace(/mixamorig[_:]?/gi, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function isRootBoneName(normalizedName) {
  return ROOT_BONE_KEYWORDS.some((kw) => normalizedName.includes(kw));
}

export class CharacterAnimator {
  constructor(loader) {
    this.loader = loader;
    this.model = null;
    this.mixer = null;

    this.rawClips = {};
    this.retargetedClips = {};
    this.actions = {};
    this.currentActionName = null;

    this.bones = { leftArm: null, rightArm: null, head: null };
    this.bindPose = new Map();
    this.boneMap = {};

    this.isSpecialActionPlaying = false;
    this.isStunned = false;
    this.danceIndex = 0;

    this._onMixerFinished = () => {
      if (!this.isStunned) {
        this.isSpecialActionPlaying = false;
      }
    };
  }

  bindModel(model) {
    this.unbindCurrentModel();
    this.model = model;
    this.scanSkeleton(model);

    this.mixer = new THREE.AnimationMixer(model);
    this.mixer.addEventListener('finished', this._onMixerFinished);

    // Reconstrói todas as animações já carregadas para o novo esqueleto
    for (const [name, rawClip] of Object.entries(this.rawClips)) {
      this.createAction(name, rawClip);
    }
  }

  unbindCurrentModel() {
    if (this.mixer && this.model) {
      this.mixer.stopAllAction();
      this.mixer.removeEventListener('finished', this._onMixerFinished);
      Object.values(this.retargetedClips).forEach((clip) => this.mixer.uncacheClip(clip));
      this.mixer.uncacheRoot(this.model);
      this.mixer = null;
    }
    this.actions = {};
    this.retargetedClips = {};
    this.currentActionName = null;
  }

  scanSkeleton(model) {
    this.bindPose = new Map();
    this.bindPositions = new Map(); // posição de repouso (o quadril sentado no veículo volta para ela)
    this.boneMap = {};
    this.bones = { leftArm: null, rightArm: null, head: null };

    model.traverse((child) => {
      if (!child.isBone) return;

      this.bindPose.set(child, child.quaternion.clone());
      this.bindPositions.set(child, child.position.clone());
      const clean = normalizeBoneName(child.name);
      this.boneMap[clean] = child.name;

      if (clean === 'head') {
        this.bones.head = child;
      }

      if (clean.includes('arm') && !clean.includes('fore') && !clean.includes('hand')) {
        if (clean.includes('left') || clean.startsWith('l')) this.bones.leftArm = this.bones.leftArm || child;
        if (clean.includes('right') || clean.startsWith('r')) this.bones.rightArm = this.bones.rightArm || child;
      }
      if (clean === 'hips') this.bones.hips = child;
    });
    // Para decidir, clipe a clipe, se o quadril precisa da correção de 90° (ver _needsHipFix):
    // direção quadril -> cabeça no referencial do quadril, e a rotação de mundo do pai do quadril.
    this._hipFix = new WeakMap();
    this._hipUpLocal = null;
    const hips = this.bones.hips, head = this.bones.head;
    if (hips && head && hips.parent) {
      model.updateMatrixWorld(true);
      const hp = hips.getWorldPosition(new THREE.Vector3()), hd = head.getWorldPosition(new THREE.Vector3());
      const hq = hips.getWorldQuaternion(new THREE.Quaternion());
      this._hipUpLocal = hd.sub(hp).applyQuaternion(hq.invert()).normalize();
      this._hipParentQ = hips.parent.getWorldQuaternion(new THREE.Quaternion());
    }
  }

  /**
   * Rodada 13: os clipes do projeto vêm de 2 jeitos. Os GLB exportados do Blender (pasta
   * assets/animacoes, garota_animada) têm o quadril girado 90° e PRECISAM da correção; os FBX do
   * Mixamo (pasta "Animações FBX", stairs, montada_dragon) já vêm em pé e a correção os deitava.
   * Decide pelo primeiro quadro: qual versão deixa a cabeça para cima.
   */
  _needsHipFix(rawClip) {
    if (!this._hipUpLocal) return true;
    if (this._hipFix.has(rawClip)) return this._hipFix.get(rawClip);
    const t = rawClip.tracks.find((tr) => tr.name.endsWith('.quaternion') && normalizeBoneName(tr.name.slice(0, tr.name.lastIndexOf('.'))) === 'hips');
    let fix = true;
    if (t) {
      const q0 = new THREE.Quaternion(t.values[0], t.values[1], t.values[2], t.values[3]);
      const upWith = this._hipUpLocal.clone().applyQuaternion(this._hipParentQ.clone().multiply(HIPS_ROTATION_CORRECTION.clone().multiply(q0))).y;
      const upWithout = this._hipUpLocal.clone().applyQuaternion(this._hipParentQ.clone().multiply(q0)).y;
      fix = upWith > upWithout;
    }
    this._hipFix.set(rawClip, fix);
    return fix;
  }

  async loadSingleAnimation(name, url) {
    try {
      const clips = await loadAnimationClips(url, this.loader);
      const rawClip = clips[0];
      if (!rawClip) return;

      this.rawClips[name] = rawClip;
      this.createAction(name, rawClip);
    } catch (err) {
      console.warn(`[CharacterAnimator] Erro ao carregar animação "${name}":`, err);
    }
  }

  registerEmbeddedClips(clips = []) {
    clips.forEach((clip) => {
      const key = clip.name?.toLowerCase();
      if (key && !this.rawClips[key]) {
        this.rawClips[key] = clip;
        this.createAction(key, clip);
      }
    });
  }

  createAction(name, rawClip) {
    if (!this.mixer) return;

    const clip = this._retargetClip(rawClip, this.boneMap);
    if (clip.tracks.length === 0) return;

    const action = this.mixer.clipAction(clip);

    if (ONE_SHOT_ACTIONS.includes(name)) {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
    } else {
      action.setLoop(THREE.LoopRepeat, Infinity);
    }

    this.retargetedClips[name] = clip;
    this.actions[name] = action;
  }

  _retargetClip(rawClip, boneMap) {
    const clip = rawClip.clone();
    const tracksToKeep = [];
    const hipFix = this._needsHipFix ? this._needsHipFix(rawClip) : true;

    clip.tracks.forEach((track) => {
      const parts = track.name.split('.');
      const property = parts.pop();
      const rawBoneStr = parts.join('.');
      const cleanBone = normalizeBoneName(rawBoneStr);
      const targetBoneName = boneMap[cleanBone];

      if (!targetBoneName) return;

      const isRoot = isRootBoneName(cleanBone);

      if (isRoot && property === 'position') {
        track = this._rebaseHipsPositionTrack(track, targetBoneName);
      }

      if (isRoot && property === 'quaternion' && hipFix) {
        track = this._applyHipsRotationCorrection(track, HIPS_ROTATION_CORRECTION);
      }

      track.name = `${targetBoneName}.${property}`;
      tracksToKeep.push(track);
    });

    clip.tracks = tracksToKeep;
    return clip;
  }

  _rebaseHipsPositionTrack(track, targetBoneName) {
    let targetBone = null;
    this.model.traverse((child) => {
      if (child.isBone && child.name === targetBoneName) targetBone = child;
    });
    if (!targetBone) return track;

    const restPos = (this.bindPositions && this.bindPositions.get(targetBone)) || targetBone.position.clone();
    const values = track.values, times = track.times;
    const n = values.length / 3;
    const baseX = values[0], baseY = values[1], baseZ = values[2];
    // Rodada 13: clipe em centímetros (FBX do Mixamo sem conversão, ex.: "stairs", quadril ~92× o
    // do modelo): converte para a escala da Yasmin. Os outros ficam como sempre ficaram.
    const ratio = Math.abs(baseY) > 1e-6 ? restPos.y / baseY : 1;
    const k = ratio > 0 && ratio < 0.2 ? ratio : 1;
    // Sem "andar sozinho": tira o deslocamento acumulado do começo ao fim (quem anda é o
    // controlador). A oscilação do passo continua.
    const T = times[n - 1] - times[0] || 1;
    const driftX = values[(n - 1) * 3] - baseX, driftY = values[(n - 1) * 3 + 1] - baseY, driftZ = values[(n - 1) * 3 + 2] - baseZ;
    const loopY = Math.abs(driftY) * k > 0.25;    // subindo escada: tira a subida também

    const newValues = new Float32Array(values.length);
    for (let i = 0; i < n; i++) {
      const f = (times[i] - times[0]) / T;
      newValues[i * 3]     = restPos.x + (values[i * 3]     - baseX - driftX * f) * k;
      newValues[i * 3 + 1] = restPos.y + (values[i * 3 + 1] - baseY - (loopY ? driftY * f : 0)) * k;
      newValues[i * 3 + 2] = restPos.z + (values[i * 3 + 2] - baseZ - driftZ * f) * k;
    }

    return new THREE.VectorKeyframeTrack(track.name, track.times, newValues);
  }

  _applyHipsRotationCorrection(track, correctionQuat) {
    const values = track.values;
    const newValues = new Float32Array(values.length);
    const q = new THREE.Quaternion();

    for (let i = 0; i < values.length; i += 4) {
      q.set(values[i], values[i + 1], values[i + 2], values[i + 3]);
      q.premultiply(correctionQuat);
      newValues[i] = q.x; newValues[i + 1] = q.y; newValues[i + 2] = q.z; newValues[i + 3] = q.w;
    }

    return new THREE.QuaternionKeyframeTrack(track.name, track.times, newValues);
  }

  fadeTo(targetName, duration = 0.2) {
    if (this.currentActionName === targetName) return;

    const current = this.actions[this.currentActionName];
    const target = this.actions[targetName];

    if (current) current.fadeOut(duration);

    if (target) {
      target.reset().fadeIn(duration).play();
      this.currentActionName = targetName;
    } else if (current) {
      this.currentActionName = null;
    }
  }

  playTrigger(actionName) {
    if (this.isStunned) return;

    if (actionName === 'dance') {
      const dances = ['dance_macarena', 'hiphop'].filter((d) => this.actions[d]);
      if (dances.length > 0) {
        actionName = dances[this.danceIndex % dances.length];
        this.danceIndex++;
      }
    }
    // Comemorar: alterna "Victory" e "Excited"
    if (actionName === 'celebrate') {
      const list = ['victory', 'excited'].filter((d) => this.actions[d]);
      if (list.length) { actionName = list[(this.celebrateIndex = (this.celebrateIndex || 0) + 1) % list.length]; }
    }

    if (!this.actions[actionName]) return;

    this.isSpecialActionPlaying = true;
    this.fadeTo(actionName, 0.15);
  }

  applyRestPose() {
    if (this.bones.leftArm && this.bindPose.has(this.bones.leftArm)) {
      const qDown = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -1.25);
      this.bones.leftArm.quaternion.copy(this.bindPose.get(this.bones.leftArm)).multiply(qDown);
    }
    if (this.bones.rightArm && this.bindPose.has(this.bones.rightArm)) {
      const qDown = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 1.25);
      this.bones.rightArm.quaternion.copy(this.bindPose.get(this.bones.rightArm)).multiply(qDown);
    }
  }

  resumeState(isMoving, isRunning) {
    if (isMoving) {
      const target = isRunning && this.actions['run'] ? 'run' : 'walk';
      if (this.actions[target]) {
        this.fadeTo(target, 0.0);
        return;
      }
    }
    if (this.actions['idle']) {
      this.fadeTo('idle', 0.0);
      return;
    }
    this.applyRestPose();
  }

  update(delta) {
    if (this.mixer) this.mixer.update(delta);
  }
}

//loadSingleAnimation