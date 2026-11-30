import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { normalizeBoneName } from './CharacterAnimator.js';
import { rotateBoneWorld } from './WeaponPose.js';

// =============================================================================
// Freefall — queda de verdade (salto do helicóptero, beirada de prédio, escadaria...)
// -----------------------------------------------------------------------------
// O corpo do jogador tem linearDamping 0,9 (para andar sem deslizar). Isso segurava qualquer
// queda em ~4 m/s e o personagem "andava no ar" com a animação de caminhada. Em queda livre:
//  - o amortecimento sai e entra o arrasto do ar (terminal ~55 m/s, barriga para baixo);
//  - a velocidade de caminhada não é reaplicada (nada de andar no ar); o embalo continua e o
//    controle só dá uma deriva leve (como um paraquedista);
//  - pose procedural por cima da animação: nas quedas curtas abana os braços em pé; nas
//    longas vira paraquedista (corpo deitado de barriga para baixo, braços e pernas abertos);
//  - ao tocar o chão volta ao normal. O dano/morte sai da velocidade do impacto (PlayerHealth:
//    ~5 m machuca pouco, ~17 m mata) e quedas fortes derrubam (animação de queda).
// Mesma pose para o(a) parceiro(a) (Companion), que salta junto do helicóptero.
// =============================================================================

export const FALL = {
  g: 9.82,
  minHeight: 1.8,     // m acima do piso para contar como queda (degrau/meio-fio/rampa não contam)
  minVy: -2.0,        // m/s descendo
  terminal: 55,       // m/s
  skyAfter: 0.5,      // s caindo até virar paraquedista (antes: abana os braços em pé)
  skyBlend: 0.6,      // s da transição
  tilt: THREE.MathUtils.degToRad(78),
  airAccel: 2.2,      // m/s² de deriva com o analógico/WASD
  airMax: 7,          // m/s de deriva máxima que o controle consegue dar
  hipsK: 0.54,        // altura do quadril / altura do personagem (pivô da inclinação)
  hardLanding: 7,     // m/s: acima disso cai no chão ao pousar (animação de queda)
};
export const FALL_DRAG_K = FALL.g / (FALL.terminal * FALL.terminal);

const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const lerp = (a, b, t) => a + (b - a) * t;

// Direções dos ossos no referencial do CORPO EM PÉ (x = esquerda, y = cima, z = frente), lado
// esquerdo (o direito é o espelho em x). No paraquedista o corpo inteiro deita para a frente
// (FALL.tilt): "frente" vira "para baixo" e "-z" (costas) vira "para o céu".
const SKY = {
  arm: [1, 0.3, -0.3],         // braço aberto, um pouco para cima (corpo arqueado)
  forearm: [0.3, 1, -0.25],    // antebraço dobrado, mãos na altura da cabeça
  upleg: [0.35, -1, -0.2],     // pernas abertas
  leg: [0.25, -0.55, -0.85],   // joelhos dobrados, pés para o céu
};
const FLAIL = {
  arm: [0.75, 0.75, 0.1],      // braços para cima, abanando
  forearm: [0.35, 1, 0.25],
  upleg: [0.12, -1, 0.3],
  leg: [0.08, -1, -0.35],
};
const PAIRS = [['arm', 'forearm'], ['forearm', 'hand'], ['upleg', 'leg'], ['leg', 'foot']];
const SPINE = [['spine1', -0.14], ['spine2', -0.14], ['neck', -0.22], ['head', -0.18]];

const _q = new THREE.Quaternion();
const _pa = new THREE.Vector3(), _pb = new THREE.Vector3(), _d = new THREE.Vector3(), _ax = new THREE.Vector3(), _cur = new THREE.Vector3();
const _bx = new THREE.Vector3();

/** Mapa nome-normalizado → osso (Mixamo: leftarm, leftforearm, lefthand, leftupleg, ...). */
export function findFallBones(model) {
  const map = {};
  if (!model) return map;
  model.traverse((o) => { if (o.isBone) { const k = normalizeBoneName(o.name); if (!map[k]) map[k] = o; } });
  return map;
}

/** Gira o osso para o segmento osso→filho apontar (com peso w) na direção de MUNDO dir. */
function aimBone(bone, child, dir, w) {
  bone.getWorldPosition(_pa);
  child.getWorldPosition(_pb);
  _cur.subVectors(_pb, _pa);
  if (_cur.lengthSq() < 1e-10) return;
  _cur.normalize();
  const ang = Math.acos(Math.max(-1, Math.min(1, _cur.dot(dir)))) * w;
  if (ang < 1e-4) return;
  _ax.crossVectors(_cur, dir);
  if (_ax.lengthSq() < 1e-12) return;
  rotateBoneWorld(bone, _ax.normalize(), ang);
}

/**
 * Pose de queda POR CIMA da animação atual (chamar depois do mixer).
 * @param root  objeto cujo referencial é o corpo (o modelo, já inclinado)
 * @param bones findFallBones(modelo)
 * @param sky   0 = abanando em pé · 1 = paraquedista
 * @param w     peso total 0..1
 * @param t     tempo (tremido do vento)
 */
export function applyFallPose(root, bones, sky, w, t = 0) {
  if (!root || !bones || !(w > 0.001)) return;
  root.updateWorldMatrix(true, false);
  const q = root.getWorldQuaternion(_q);
  // qual lado é a esquerda neste rig (Mixamo: +x do corpo)
  let side = 1;
  if (bones.leftarm && bones.rightarm) {
    bones.leftarm.getWorldPosition(_pa);
    bones.rightarm.getWorldPosition(_pb);
    _d.set(1, 0, 0).applyQuaternion(q);
    side = _pa.sub(_pb).dot(_d) >= 0 ? 1 : -1;
  }
  // coluna arqueada e cabeça erguida (paraquedista olha para o horizonte)
  const bx = _bx.set(1, 0, 0).applyQuaternion(q);
  for (const [name, a] of SPINE) {
    if (bones[name]) rotateBoneWorld(bones[name], bx, a * sky * w);
  }
  for (const s of ['left', 'right']) {
    const sx = (s === 'left' ? 1 : -1) * side;
    for (const [p, ch] of PAIRS) {
      const b = bones[s + p], c = bones[s + ch];
      if (!b || !c) continue;
      const A = FLAIL[p], B = SKY[p];
      const limb = p === 'arm' || p === 'forearm';
      const ph = t * lerp(7.5, 12, sky) + (s === 'left' ? 0 : 1.9) + p.length * 0.7;
      const amp = lerp(limb ? 0.4 : 0.15, 0.05, sky);
      _d.set(
        lerp(A[0], B[0], sky) * sx,
        lerp(A[1], B[1], sky) + Math.sin(ph) * amp,
        lerp(A[2], B[2], sky) + Math.cos(ph) * amp * 0.6,
      ).normalize().applyQuaternion(q);
      aimBone(b, c, _d, w);
    }
  }
}

/** Inclinação do corpo (gira em volta do quadril, não dos pés). */
export function tiltBody(model, angle, height) {
  if (!model) return;
  const hp = height * FALL.hipsK;
  model.rotation.x = angle;
  model.position.set(0, hp * (1 - Math.cos(angle)), -hp * Math.sin(angle));
}

/** Arrasto do ar (implícito, estável em qualquer FPS) num vetor com x, y, z. */
export function airDrag(v, dt) {
  const s = Math.hypot(v.x, v.y, v.z);
  const f = 1 / (1 + FALL_DRAG_K * s * dt);
  v.x *= f; v.y *= f; v.z *= f;
}

export class Freefall {
  /** @param ctrl CharacterController (body, group, model, animator, height, physics, velocity) */
  constructor(ctrl) {
    this.c = ctrl;
    this.on = false;
    this.t = 0;
    this.w = 0;
    this.sky = 0;
    this.forced = false;       // salto do helicóptero: entra na hora em queda livre
    this.startY = 0;
    this.peakY = 0;
    this.lastVy = 0;
    this.hCap = 0;
    this.lastLanding = null;   // { speed, height }
    this.stats = { falls: 0, landings: 0 };
    this.groundAt = null;      // (x, z) => y do terreno (main.js: city.getSurfaceHeight)
    this.onLand = null;        // ({ speed, height }) => void
    this.onStart = null;
    this._damping0 = 0.9;
    this._bones = null;
    this._bonesModel = null;
    this._res = new CANNON.RaycastResult();
    this._from = new CANNON.Vec3();
    this._to = new CANNON.Vec3();
  }

  /**
   * Primeiro piso (física, grupo 1 = mundo; veículos ficam de fora) num raio de "from" até "to",
   * ignorando o próprio corpo (o raio começa DENTRO dele: assim acha o chão mesmo com o pé
   * afundado alguns centímetros). Retorna { x, y, z } ou null.
   */
  _rayDown(from, to) {
    const c = this.c, b = c.body;
    const world = c.physics && c.physics.world;
    if (!world || typeof world.raycastAll !== 'function') return null;
    let best = Infinity, hit = null;
    world.raycastAll(from, to, { skipBackfaces: true, collisionFilterMask: 1 }, (r) => {
      if (!r.hasHit || r.body === b || !(r.distance < best)) return;
      best = r.distance;
      hit = hit || {};
      hit.x = r.hitPointWorld.x; hit.y = r.hitPointWorld.y; hit.z = r.hitPointWorld.z;
    });
    return hit;
  }

  /** Altura dos pés acima do piso logo abaixo (física: prédios, telhados, terreno). */
  heightAboveGround(max = 60) {
    const c = this.c, b = c.body;
    if (!b) return 0;
    const footY = b.position.y - c.height / 2;
    let ground = -Infinity;
    this._from.set(b.position.x, footY + 0.45, b.position.z);
    this._to.set(b.position.x, footY - max, b.position.z);
    const h = this._rayDown(this._from, this._to);
    if (h) ground = h.y;
    if (typeof this.groundAt === 'function') {
      const g = this.groundAt(b.position.x, b.position.z);
      if (Number.isFinite(g) && g <= footY + 0.4) ground = Math.max(ground, g);
    }
    return Number.isFinite(ground) ? Math.max(0, footY - ground) : max;
  }

  /** Passou pelo piso desde o quadro anterior? Coloca em pé em cima dele (true = pousou). */
  _sweep(b) {
    const c = this.c, h2 = c.height / 2, P = this._prev;
    let hitY = null, hx = b.position.x, hz = b.position.z;
    this._from.set(P.x, P.y - h2 + 0.3, P.z);
    this._to.set(b.position.x, b.position.y - h2 - 0.05, b.position.z);
    const hit = this._rayDown(this._from, this._to);
    if (hit) { hitY = hit.y; hx = hit.x; hz = hit.z; }
    if (hitY === null && typeof this.groundAt === 'function') {
      const g = this.groundAt(b.position.x, b.position.z);
      if (Number.isFinite(g) && b.position.y - h2 < g - 0.05) hitY = g;
    }
    if (hitY === null) return false;
    // velocidade de antes do impacto (o PlayerHealth tira a vida por ela)
    this.lastVy = Math.min(this.lastVy, b.velocity.y);
    b.position.set(hx, hitY + h2 + 0.02, hz);
    b.previousPosition.copy(b.position);
    b.interpolatedPosition.copy(b.position);
    b.velocity.set(0, 0, 0);
    c.group.position.set(hx, hitY + 0.02, hz);
    return true;
  }

  /** @param forced salto (helicóptero): já sai na pose de paraquedista */
  start(forced = false) {
    const c = this.c, b = c.body;
    this.on = true;
    this.t = 0;
    this.w = 0;
    this.sky = 0;
    this.startY = b.position.y;
    this.peakY = b.position.y;
    this.hCap = Math.hypot(b.velocity.x, b.velocity.z);
    this._wasForced = !!forced;
    this._prev = null;
    this.lastVy = b.velocity.y;   // sem velocidade "velha" de antes do veículo
    this._damping0 = b.linearDamping > 0.05 ? b.linearDamping : 0.9;
    b.linearDamping = 0;
    b.wakeUp();
    if (c._wantVel) c._wantVel.active = false;
    c.isMoving = false;
    c.isRunning = false;
    const A = c.animator;
    if (A) {
      A.isSpecialActionPlaying = true;
      if (A.actions && A.actions.idle) A.fadeTo('idle', 0.25);
    }
    this.stats.falls++;
    if (this.onStart) this.onStart();
  }

  end(landed) {
    const c = this.c, b = c.body;
    this.on = false;
    this.w = 0;
    this._prev = null;
    if (b) b.linearDamping = this._damping0;
    tiltBody(c.model, 0, c.height);
    if (c.model) c.model.position.set(0, 0, 0);
    const A = c.animator;
    if (A) A.isSpecialActionPlaying = false;
    if (!landed) return;
    const speed = Math.max(0, -this.lastVy);
    const height = Math.max(0, this.peakY - (b ? b.position.y : 0));
    this.lastLanding = { speed, height };
    this.stats.landings++;
    if (this.onLand) this.onLand(this.lastLanding);
    if (speed > FALL.hardLanding && typeof c.triggerFall === 'function') {
      if (A) A.isStunned = false;
      c.triggerFall();
    } else if (A) {
      A.currentActionName = null;
      if (typeof A.resumeState === 'function') A.resumeState(false, false);
    }
  }

  /**
   * A cada quadro, ANTES da lógica de andar. Retorna true enquanto estiver caindo (o
   * controlador não aplica a caminhada nem o "atordoado" que congela o corpo).
   */
  update(dt) {
    const c = this.c, b = c.body;
    if (!b) return false;
    // sentado/montado/dirigindo (corpo sem colisão) ou cinemático: não é queda
    if (b.collisionFilterMask === 0 || b.type !== CANNON.Body.DYNAMIC) {
      if (this.on) this.end(false);
      this.forced = false;
      this.lastVy = 0;
      return false;
    }
    const vy = b.velocity.y;
    if (!this.on) {
      const forced = this.forced;
      this.forced = false;
      if (!forced && (!(vy < FALL.minVy) || this.heightAboveGround(40) < FALL.minHeight)) { this.lastVy = vy; return false; }
      this.start(forced);
    }
    this.t += dt;
    this.peakY = Math.max(this.peakY, b.position.y);

    // rápido demais (30–55 m/s) o corpo pode atravessar o piso/telhado entre dois passos da
    // física: um raio do quadro anterior até agora acha o piso e o pouso acontece nele
    if (this._prev && vy < -6 && this.t > 0.05 && this._sweep(b)) {
      this.end(true);
      this.lastVy = 0;
      this._prev = null;
      return false;
    }
    this._prev = this._prev || new THREE.Vector3();
    this._prev.set(b.position.x, b.position.y, b.position.z);

    // pousou? (o impacto zera a velocidade vertical de uma vez) ou está parado no chão
    const impact = this.lastVy < -3 && vy > this.lastVy * 0.3 && vy > -2.5;
    const resting = this.t > 0.25 && Math.abs(vy) < 0.6 && this.heightAboveGround(2) < 0.3;
    if (impact || resting) {
      this.end(true);
      this.lastVy = vy;
      return false;
    }
    if (this.t > 90) { this.end(false); return false; }

    // ar: arrasto e uma deriva leve com o controle (sem andar)
    airDrag(b.velocity, dt);
    const ix = c.velocity ? c.velocity.x : 0, iz = c.velocity ? c.velocity.z : 0;
    if (ix || iz) {
      b.velocity.x += ix * FALL.airAccel * dt;
      b.velocity.z += iz * FALL.airAccel * dt;
      const hs = Math.hypot(b.velocity.x, b.velocity.z), cap = Math.max(this.hCap, FALL.airMax);
      if (hs > cap) { b.velocity.x *= cap / hs; b.velocity.z *= cap / hs; }
    }
    this.hCap = Math.max(0, this.hCap - dt * 0.4);
    if (c._wantVel) c._wantVel.active = false;

    // rumo: a cabeça vai para onde o corpo está derivando (ou para onde o jogador manda)
    const g = c.group;
    const hx = ix || iz ? ix : b.velocity.x, hz = ix || iz ? iz : b.velocity.z;
    if (Math.hypot(hx, hz) > 0.3) {
      let d = Math.atan2(hx, hz) - g.rotation.y;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      g.rotation.y += d * Math.min(1, dt * 2.2);
    }
    g.position.set(b.position.x, b.position.y - c.height / 2, b.position.z);

    // pose
    const skyT = this._wasForced ? this.t / 0.5 : (this.t - FALL.skyAfter) / FALL.skyBlend;
    this.sky = smooth(skyT);
    this.w = smooth(this.t / 0.22);
    tiltBody(c.model, FALL.tilt * this.sky * this.w, c.height);
    if (c.animator) c.animator.update(dt);
    this.applyPose();
    this.lastVy = vy;
    return true;
  }

  applyPose() {
    const c = this.c, model = c.model;
    if (!model) return;
    if (this._bonesModel !== model) { this._bones = findFallBones(model); this._bonesModel = model; }
    applyFallPose(model, this._bones, this.sky, this.w, this.t);
  }
}
