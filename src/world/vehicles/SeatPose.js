import * as THREE from 'three';
import { normalizeBoneName } from '../../player/CharacterAnimator.js';
import { solveTwoBoneIK, rotateBoneWorld } from '../../player/WeaponPose.js';

// =============================================================================
// SeatPose — o personagem SENTADO no veículo (volante, pedais, guidão, pedaleiras)
// -----------------------------------------------------------------------------
// Parte da pose de repouso (bind) e resolve IK de 2 ossos em cada perna e cada braço até
// os pontos do veículo (VehicleTypes: seat, hands, feet). Funciona com qualquer rig
// (Yasmin, Gustavo, modelos novos) porque usa os ossos reais em espaço de mundo, como a
// pose das armas. O resultado (rotação local de cada osso + posição do grupo no veículo)
// fica em cache por modelo e por tipo de veículo; a cada quadro só se copia/mistura.
// =============================================================================

const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);

export class SeatPose {
  constructor(player) {
    this.player = player;
    this._cache = new Map();
    this._model = null;
    this._bones = null;
  }

  bones() {
    const model = this.player && this.player.model;
    if (!model) return null;
    if (this._model === model && this._bones !== undefined && this._bones !== null) return this._bones;
    const map = {};
    model.traverse((o) => { if (o.isBone) { const k = normalizeBoneName(o.name); if (!map[k]) map[k] = o; } });
    const b = {
      hips: map.hips, spine: map.spine, spine1: map.spine1, spine2: map.spine2, head: map.head,
      lUp: map.leftupleg, lLeg: map.leftleg, lFoot: map.leftfoot, rUp: map.rightupleg, rLeg: map.rightleg, rFoot: map.rightfoot,
      lArm: map.leftarm, lFore: map.leftforearm, lHand: map.lefthand, rArm: map.rightarm, rFore: map.rightforearm, rHand: map.righthand,
    };
    const ok = ['hips', 'lUp', 'lLeg', 'lFoot', 'rUp', 'rLeg', 'rFoot', 'lArm', 'lFore', 'lHand', 'rArm', 'rFore', 'rHand'].every((k) => b[k]);
    this._model = model;
    this._cache.clear();
    this._bones = ok ? b : null;
    return this._bones;
  }

  /**
   * Pose sentada para um tipo de veículo.
   * @returns {{ quats: Map<Bone, Quaternion>, hipsPos: Vector3|null, groupLocal: Vector3 }} ou null
   */
  pose(typeId, T) {
    const b = this.bones();
    const anim = this.player.animator;
    const bind = anim && anim.bindPose;
    if (!b || !bind || !bind.size) return null;
    if (this._cache.has(typeId)) return this._cache.get(typeId);
    const g = this.player.group;
    const saved = new Map();
    for (const bone of bind.keys()) saved.set(bone, { q: bone.quaternion.clone(), p: bone.position.clone() });
    const gp = g.position.clone(), gq = g.quaternion.clone();

    // 1. repouso, com o grupo na origem (o veículo também está na origem)
    for (const [bone, q] of bind) bone.quaternion.copy(q);
    const bindPos = anim.bindPositions;
    if (bindPos) for (const [bone, p] of bindPos) bone.position.copy(p);
    g.position.set(0, 0, 0);
    g.quaternion.identity();
    g.updateMatrixWorld(true);
    const hip0 = b.hips.getWorldPosition(new THREE.Vector3());
    g.position.set(T.seat[0] - hip0.x, T.seat[1] - hip0.y, T.seat[2] - hip0.z);
    g.updateMatrixWorld(true);

    // 2. coluna (reclina no carro, inclina para a frente na moto) e cabeça olhando à frente
    const bike = T.kind === 'bike';
    const right = new THREE.Vector3(-1, 0, 0);
    const lean = bike ? -0.5 : T.kind === 'car' ? 0.16 : 0.05;     // + = para trás
    const spines = [b.spine, b.spine1, b.spine2].filter(Boolean);
    for (const s of spines) rotateBoneWorld(s, right, lean / spines.length);
    if (b.head) rotateBoneWorld(b.head, right, -lean * 0.75);
    g.updateMatrixWorld(true);

    // 3. pernas: pés nos pedais (carro) ou nas pedaleiras (moto); joelhos para cima/frente
    const [fl, fr] = T.feet;
    const kneeL = bike ? V([fl[0] + 0.3, 1.0, fl[2] + 0.55]) : V([fl[0] + 0.04, T.seat[1] + 0.9, fl[2] + 0.1]);
    const kneeR = bike ? V([fr[0] - 0.3, 1.0, fr[2] + 0.55]) : V([fr[0] - 0.04, T.seat[1] + 0.9, fr[2] + 0.1]);
    solveTwoBoneIK(b.lUp, b.lLeg, b.lFoot, V(fl), kneeL);
    solveTwoBoneIK(b.rUp, b.rLeg, b.rFoot, V(fr), kneeR);

    // 4. braços: mãos no volante/guidão; cotovelos para baixo e para fora
    const [hl, hr] = T.hands;
    const elL = V([hl[0] + 0.4, hl[1] - 0.5, hl[2] - 0.35]);
    const elR = V([hr[0] - 0.4, hr[1] - 0.5, hr[2] - 0.35]);
    g.updateMatrixWorld(true);
    solveTwoBoneIK(b.lArm, b.lFore, b.lHand, V(hl), elL);
    solveTwoBoneIK(b.rArm, b.rFore, b.rHand, V(hr), elR);
    g.updateMatrixWorld(true);

    const quats = new Map();
    for (const bone of bind.keys()) quats.set(bone, bone.quaternion.clone());
    const hipsPos = b.hips.position.clone();
    const res = { quats, hipsPos, groupLocal: g.position.clone() };

    // 5. devolve tudo como estava
    for (const [bone, st] of saved) { bone.quaternion.copy(st.q); bone.position.copy(st.p); }
    g.position.copy(gp);
    g.quaternion.copy(gq);
    g.updateMatrixWorld(true);
    this._cache.set(typeId, res);
    return res;
  }

  /** Aplica (w = 1) ou mistura com a pose atual da animação (0 < w < 1). */
  apply(res, w = 1) {
    if (!res) return;
    const b = this._bones;
    for (const [bone, q] of res.quats) {
      if (w >= 0.999) bone.quaternion.copy(q);
      else if (w > 0.001) bone.quaternion.slerp(q, w);
    }
    if (b && b.hips && res.hipsPos) {
      if (w >= 0.999) b.hips.position.copy(res.hipsPos);
      else if (w > 0.001) b.hips.position.lerp(res.hipsPos, w);
    }
  }
}
