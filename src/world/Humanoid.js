import * as THREE from 'three';

// =============================================================================
// Humanoid — corpo humano simples (caixas + esferas) com animação procedural.
// -----------------------------------------------------------------------------
// HumanoidCrowd desenha TODAS as pessoas com 6 InstancedMesh (pernas, pés, braços,
// tronco, cabeça, cabelo) => 6 draw calls para 60+ NPCs.
//
// Para trocar por modelos reais (GLB/Mixamo) no futuro, basta implementar um
// "renderer" com a mesma interface usada pelo NPCSystem:
//   add(appearance) -> índice
//   write(i, { x, y, z, yaw, pose })    // pose = poseFor(state, phase, speed)
//   setVisible(i, bool)
//   finish()                            // 1x por frame, depois dos write()
// e passar `new NPCSystem({ renderer: meuRendererGLB, ... })`. Veja docs/PROJETO-COMPLETO.md.
// =============================================================================

export const BODY = {
  hipY: 0.92, hipX: 0.1, legLen: 0.88, legW: 0.15, legD: 0.17,
  footL: 0.27, footH: 0.08, footW: 0.12,
  torsoW: 0.42, torsoH: 0.6, torsoD: 0.24, torsoY: 1.22,
  shoulderY: 1.48, shoulderX: 0.27, armLen: 0.62, armW: 0.11,
  headR: 0.12, headY: 1.67,
};

const SKIN = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac, 0x6b4226];
const HAIR = [0x1b1b1b, 0x3b2314, 0x6a4e2e, 0xb08d57, 0x8a8a8a, 0x2a1a0f];
const SHIRT = [0x2b6cb0, 0xc53030, 0x2f855a, 0xd69e2e, 0x6b46c1, 0xe2e8f0, 0x1a202c, 0xdd6b20, 0x319795, 0xb83280];
const PANTS = [0x1a365d, 0x2d3748, 0x4a5568, 0x744210, 0x22543d, 0x1a1a1a, 0x9c7b52];

/** Aparência aleatória estável a partir de um número (0..1). */
export function randomAppearance(rand) {
  const pick = (arr) => arr[Math.floor(rand() * arr.length) % arr.length];
  return {
    skin: pick(SKIN), hair: pick(HAIR), shirt: pick(SHIRT), pants: pick(PANTS),
    shoes: rand() < 0.5 ? 0x111111 : 0xeeeeee,
    height: 0.9 + rand() * 0.18, // escala (1 = 1,75 m)
    longHair: rand() < 0.4,
  };
}

/**
 * Pose procedural. Estados: idle, walk, run, flee (braços para cima), talk, down (caído), wave.
 * Retorna ângulos (rad) dos membros e deslocamentos do corpo.
 */
export function poseFor(state, phase, speed = 0) {
  const p = { legL: 0, legR: 0, armL: 0, armR: 0, armSpreadL: 0.06, armSpreadR: 0.06, bob: 0, lean: 0, head: 0, fallen: false };
  const s = Math.sin(phase);
  switch (state) {
    case 'walk': {
      const a = Math.min(1.4, 0.35 + speed * 0.3);
      p.legL = s * 0.5 * a; p.legR = -p.legL;
      p.armL = -s * 0.4 * a; p.armR = -p.armL;
      p.bob = Math.abs(Math.cos(phase)) * 0.03;
      break;
    }
    case 'run':
    case 'flee': {
      p.legL = s * 0.95; p.legR = -p.legL;
      p.bob = Math.abs(Math.cos(phase)) * 0.07;
      p.lean = 0.22;
      if (state === 'flee') { // corre com os braços para cima (pânico)
        p.armL = -2.7 + s * 0.25; p.armR = -2.7 - s * 0.25; p.armSpreadL = 0.35; p.armSpreadR = 0.35;
      } else {
        p.armL = -s * 1.0; p.armR = -p.armL;
      }
      break;
    }
    case 'talk':
      p.armR = -0.6 + Math.sin(phase * 1.7) * 0.35;
      p.armSpreadR = 0.25;
      p.head = Math.sin(phase * 0.8) * 0.2;
      p.bob = Math.sin(phase * 0.5) * 0.005;
      break;
    case 'wave':
      p.armR = -2.9; p.armSpreadR = 0.15 + Math.sin(phase * 6) * 0.35;
      break;
    case 'down':
      p.fallen = true;
      p.armL = -0.3; p.armR = -1.2; p.legL = 0.1; p.legR = -0.15;
      break;
    case 'lie': // tomando sol: deitado de barriga para cima, braços abertos
      p.fallen = true; p.faceUp = true;
      p.armL = -0.25; p.armR = -0.25; p.armSpreadL = 0.55; p.armSpreadR = 0.55;
      p.legL = 0.08; p.legR = -0.06;
      p.bob = Math.sin(phase * 0.5) * 0.004;
      break;
    case 'sit': // motorista: pernas para a frente, mãos no volante, leve balanço
      p.legL = p.legR = -1.42;
      p.armL = -1.05 + Math.sin(phase * 0.7) * 0.03; p.armR = -1.05 - Math.sin(phase * 0.7) * 0.03;
      p.armSpreadL = p.armSpreadR = -0.12;
      p.lean = -0.12;
      p.head = Math.sin(phase * 0.23) * 0.25;
      break;
    case 'ride': // na moto: inclinado para a frente, pernas abertas nas pedaleiras
      p.legL = p.legR = -1.0;
      p.armL = p.armR = -1.25;
      p.armSpreadL = p.armSpreadR = 0.12;
      p.lean = 0.42;
      break;
    case 'aim': // arma apontada para a frente (inimigos). "armL" fica em x < 0 = lado DIREITO do boneco
      p.armL = -1.52; p.armSpreadL = -0.06;
      p.armR = -1.36; p.armSpreadR = -0.45;
      p.bob = Math.sin(phase * 0.6) * 0.004;
      p.legL = Math.sin(phase) * 0.35 * Math.min(1, speed); p.legR = -p.legL;
      break;
    default: // idle (respiração)
      p.bob = Math.sin(phase * 0.6) * 0.006;
      p.armL = Math.sin(phase * 0.4) * 0.03; p.armR = -p.armL;
  }
  return p;
}

export class HumanoidCrowd {
  constructor({ scene, capacity = 80 }) {
    this.capacity = capacity;
    this.count = 0;
    const box = new THREE.BoxGeometry(1, 1, 1);
    const sphere = new THREE.SphereGeometry(1, 12, 10);
    const hairGeo = new THREE.SphereGeometry(1, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.6);
    const mat = () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
    const mk = (geo, n, name) => {
      const m = new THREE.InstancedMesh(geo, mat(), n);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.castShadow = true;
      m.receiveShadow = true;
      m.count = 0;
      m.name = name;
      m.setColorAt(0, new THREE.Color()); // cria instanceColor
      scene.add(m);
      return m;
    };
    this.legs = mk(box, capacity * 2, 'NPC_legs');
    this.feet = mk(box, capacity * 2, 'NPC_feet');
    this.arms = mk(box, capacity * 2, 'NPC_arms');
    this.torso = mk(box, capacity, 'NPC_torso');
    this.head = mk(sphere, capacity, 'NPC_head');
    this.hair = mk(hairGeo, capacity, 'NPC_hair');
    this.meshes = [this.legs, this.feet, this.arms, this.torso, this.head, this.hair];
    this._vis = [];
    this._app = [];
    this._m = new THREE.Matrix4();
    this._b = new THREE.Matrix4();
    this._t = new THREE.Matrix4();
    this._r = new THREE.Matrix4();
    this._s = new THREE.Matrix4();
    this._zero = new THREE.Matrix4().makeScale(0, 0, 0);
  }

  add(appearance) {
    if (this.count >= this.capacity) return -1;
    const i = this.count++;
    this._app[i] = appearance;
    this._vis[i] = true;
    const c = new THREE.Color();
    const set = (mesh, k, hex) => mesh.setColorAt(k, c.set(hex));
    set(this.legs, i * 2, appearance.pants); set(this.legs, i * 2 + 1, appearance.pants);
    set(this.feet, i * 2, appearance.shoes); set(this.feet, i * 2 + 1, appearance.shoes);
    set(this.arms, i * 2, appearance.shirt); set(this.arms, i * 2 + 1, appearance.shirt);
    set(this.torso, i, appearance.shirt);
    set(this.head, i, appearance.skin);
    set(this.hair, i, appearance.hair);
    for (const m of this.meshes) m.instanceColor.needsUpdate = true;
    this.legs.count = this.feet.count = this.arms.count = this.count * 2;
    this.torso.count = this.head.count = this.hair.count = this.count;
    return i;
  }

  setVisible(i, v) { this._vis[i] = v; }

  /** Troca as cores de uma pessoa já criada (ex.: motorista que desceu do carro vira pedestre). */
  setAppearance(i, appearance) {
    if (i < 0 || i >= this.count) return;
    this._app[i] = appearance;
    const c = new THREE.Color();
    const set = (mesh, k, hex) => mesh.setColorAt(k, c.set(hex));
    set(this.legs, i * 2, appearance.pants); set(this.legs, i * 2 + 1, appearance.pants);
    set(this.feet, i * 2, appearance.shoes); set(this.feet, i * 2 + 1, appearance.shoes);
    set(this.arms, i * 2, appearance.shirt); set(this.arms, i * 2 + 1, appearance.shirt);
    set(this.torso, i, appearance.shirt);
    set(this.head, i, appearance.skin);
    set(this.hair, i, appearance.hair);
    for (const m of this.meshes) m.instanceColor.needsUpdate = true;
  }

  /** Escreve as matrizes de uma pessoa. */
  write(i, { x, y, z, yaw, pose }) {
    const B = BODY;
    const app = this._app[i];
    if (!this._vis[i]) {
      for (const [mesh, k] of [[this.legs, i * 2], [this.legs, i * 2 + 1], [this.feet, i * 2], [this.feet, i * 2 + 1],
        [this.arms, i * 2], [this.arms, i * 2 + 1], [this.torso, i], [this.head, i], [this.hair, i]]) mesh.setMatrixAt(k, this._zero);
      return;
    }
    const k = app.height;
    const base = this._b.makeRotationY(yaw).setPosition(x, y, z);
    base.multiply(this._s.makeScale(k, k, k));
    if (pose.fallen) { // deitado de bruços, para a frente (ou de barriga para cima: tomando sol)
      base.multiply(this._t.makeTranslation(0, 0.13, 0)).multiply(this._r.makeRotationX(pose.faceUp ? -Math.PI / 2 : Math.PI / 2));
    }
    const M = this._m;
    const T = (tx, ty, tz) => this._t.makeTranslation(tx, ty, tz);
    const part = (mesh, idx, chain) => { mesh.setMatrixAt(idx, chain); };

    // pernas e pés
    for (const side of [-1, 1]) {
      const ang = side < 0 ? pose.legL : pose.legR;
      const li = i * 2 + (side < 0 ? 0 : 1);
      M.copy(base).multiply(T(side * B.hipX, B.hipY + pose.bob, 0)).multiply(this._r.makeRotationX(ang));
      const hip = M.clone();
      M.multiply(T(0, -B.legLen / 2, 0)).multiply(this._s.makeScale(B.legW, B.legLen, B.legD));
      part(this.legs, li, M);
      M.copy(hip).multiply(T(0, -B.legLen + B.footH / 2, 0.05)).multiply(this._s.makeScale(B.footW, B.footH, B.footL));
      part(this.feet, li, M);
    }
    // tronco (inclinação para a frente ao correr)
    const torso = new THREE.Matrix4().copy(base).multiply(T(0, B.hipY + pose.bob, 0)).multiply(this._r.makeRotationX(pose.lean));
    M.copy(torso).multiply(T(0, B.torsoY - B.hipY, 0)).multiply(this._s.makeScale(B.torsoW, B.torsoH, B.torsoD));
    part(this.torso, i, M);
    // braços
    for (const side of [-1, 1]) {
      const ang = side < 0 ? pose.armL : pose.armR;
      const spread = side < 0 ? pose.armSpreadL : pose.armSpreadR;
      M.copy(torso).multiply(T(side * B.shoulderX, B.shoulderY - B.hipY, 0))
        .multiply(this._r.makeRotationX(ang)).multiply(new THREE.Matrix4().makeRotationZ(side * spread))
        .multiply(T(0, -B.armLen / 2, 0)).multiply(this._s.makeScale(B.armW, B.armLen, B.armW));
      part(this.arms, i * 2 + (side < 0 ? 0 : 1), M);
    }
    // cabeça e cabelo
    const head = new THREE.Matrix4().copy(torso).multiply(T(0, B.headY - B.hipY, 0)).multiply(this._r.makeRotationY(pose.head));
    M.copy(head).multiply(this._s.makeScale(B.headR, B.headR * 1.12, B.headR));
    part(this.head, i, M);
    const hr = B.headR * 1.08;
    M.copy(head).multiply(T(0, 0.015, -0.012)).multiply(this._s.makeScale(hr, app.longHair ? hr * 1.35 : hr, hr * 1.04));
    part(this.hair, i, M);
  }

  finish() {
    for (const m of this.meshes) m.instanceMatrix.needsUpdate = true;
  }
}

/**
 * Pessoa avulsa (Group com meshes próprios), para personagens fixos: atendente da loja,
 * manequins. Mesmo esqueleto/proporções do HumanoidCrowd.
 */
export function createStaticHumanoid(appearance, pose = poseFor('idle', 0)) {
  const B = BODY;
  const g = new THREE.Group();
  const mat = (hex) => new THREE.MeshStandardMaterial({ color: hex, roughness: 0.85 });
  const box = (w, h, d, hex) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(hex)); m.castShadow = true; return m; };
  const joints = {};
  for (const side of [-1, 1]) {
    const hip = new THREE.Group(); hip.position.set(side * B.hipX, B.hipY, 0);
    const leg = box(B.legW, B.legLen, B.legD, appearance.pants); leg.position.y = -B.legLen / 2; hip.add(leg);
    const foot = box(B.footW, B.footH, B.footL, appearance.shoes); foot.position.set(0, -B.legLen + B.footH / 2, 0.05); hip.add(foot);
    hip.rotation.x = side < 0 ? pose.legL : pose.legR;
    g.add(hip);
  }
  const torso = new THREE.Group(); torso.position.y = B.hipY; torso.rotation.x = pose.lean; g.add(torso);
  const chest = box(B.torsoW, B.torsoH, B.torsoD, appearance.shirt); chest.position.y = B.torsoY - B.hipY; torso.add(chest);
  for (const side of [-1, 1]) {
    const sh = new THREE.Group(); sh.position.set(side * B.shoulderX, B.shoulderY - B.hipY, 0);
    const arm = box(B.armW, B.armLen, B.armW, appearance.shirt); arm.position.y = -B.armLen / 2;
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), mat(appearance.skin)); hand.position.y = -B.armLen;
    sh.add(arm, hand);
    sh.rotation.set(side < 0 ? pose.armL : pose.armR, 0, side * (side < 0 ? pose.armSpreadL : pose.armSpreadR));
    torso.add(sh);
    joints[side < 0 ? 'armL' : 'armR'] = sh;
  }
  const head = new THREE.Group(); head.position.y = B.headY - B.hipY; torso.add(head);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(B.headR, 14, 12), mat(appearance.skin)); skull.scale.y = 1.12; skull.castShadow = true; head.add(skull);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(B.headR * 1.08, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.6), mat(appearance.hair));
  hair.position.set(0, 0.015, -0.012); if (appearance.longHair) hair.scale.y = 1.35; head.add(hair);
  joints.head = head;
  joints.torso = torso;
  g.scale.setScalar(appearance.height || 1);
  g.userData.joints = joints;
  return g;
}
