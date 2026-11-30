import * as THREE from 'three';
import { normalizeBoneName } from './CharacterAnimator.js';

// =============================================================================
// WeaponPose — como o personagem SEGURA e MIRA cada arma (estilo GTA)
// -----------------------------------------------------------------------------
// Roda DEPOIS da animação (mixer) a cada quadro:
//  1. a coluna inclina com o olhar da câmera (mirar para cima/baixo);
//  2. calcula onde a arma fica ("segurando" ou "mirando") e para onde o cano aponta;
//  3. gira a mão direita para a pegada e usa IK de 2 ossos para levar a PALMA até a empunhadura;
//  4. armas de duas mãos (e a pistola mirando): IK do braço esquerdo até o guarda-mão.
// Tudo sai dos ossos reais (Yasmin, Gustavo ou modelos novos) e é ajustável ao vivo no painel
// "Calibrar arma" (F8). Valores padrão em src/config/weaponPoses.js.
// =============================================================================

const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3(), _v5 = new THREE.Vector3(), _v6 = new THREE.Vector3();
const _m = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);
const DEG = Math.PI / 180;
const clamp1 = (x) => Math.max(-1, Math.min(1, x));

/** Gira um osso em torno de um eixo do MUNDO (mantém a hierarquia). */
export function rotateBoneWorld(bone, axisWorld, angle) {
  if (!bone || !bone.parent || !(Math.abs(angle) > 1e-7)) return;
  const P = bone.parent.getWorldQuaternion(_q1);
  const R = _q2.setFromAxisAngle(axisWorld, angle);
  const Pinv = _q3.copy(P).invert();
  bone.quaternion.premultiply(Pinv.multiply(R).multiply(P));
}

/** Define a rotação de MUNDO de um osso. */
export function setBoneWorldQuaternion(bone, qWorld) {
  if (!bone || !bone.parent) return;
  const P = bone.parent.getWorldQuaternion(_q1).invert();
  bone.quaternion.copy(P.multiply(qWorld));
}

/**
 * IK analítico de 2 ossos (D. Holden, "Simple Two Joint IK") + giro para o cotovelo ir ao polo.
 * a = braço (ombro), b = antebraço (cotovelo), c = mão (punho). target/pole em mundo.
 */
export function solveTwoBoneIK(a, b, c, target, pole, weight = 1) {
  if (!a || !b || !c || weight <= 0) return;
  const qa0 = weight < 1 ? a.quaternion.clone() : null, qb0 = weight < 1 ? b.quaternion.clone() : null;
  const pa = a.getWorldPosition(new THREE.Vector3());
  const pb = b.getWorldPosition(new THREE.Vector3());
  const pc = c.getWorldPosition(new THREE.Vector3());
  const lab = pa.distanceTo(pb), lcb = pb.distanceTo(pc);
  if (lab < 1e-5 || lcb < 1e-5) return;
  const lat = THREE.MathUtils.clamp(pa.distanceTo(target), 1e-4, (lab + lcb) * 0.9995);
  const ac = _v1.subVectors(pc, pa).normalize();
  const ab = _v2.subVectors(pb, pa).normalize();
  const ba = _v3.subVectors(pa, pb).normalize();
  const bc = _v4.subVectors(pc, pb).normalize();
  const ac_ab_0 = Math.acos(clamp1(ac.dot(ab)));
  const ba_bc_0 = Math.acos(clamp1(ba.dot(bc)));
  const ac_ab_1 = Math.acos(clamp1((lcb * lcb - lab * lab - lat * lat) / (-2 * lab * lat)));
  const ba_bc_1 = Math.acos(clamp1((lat * lat - lab * lab - lcb * lcb) / (-2 * lab * lcb)));
  // plano de dobra: o atual; se o braço estiver esticado, o plano do polo
  const axis0 = new THREE.Vector3().crossVectors(ac, ab);
  if (axis0.lengthSq() < 1e-8) axis0.crossVectors(ac, _v5.subVectors(pole, pa));
  if (axis0.lengthSq() < 1e-8) axis0.crossVectors(ac, UP);
  axis0.normalize();
  rotateBoneWorld(a, axis0, ac_ab_1 - ac_ab_0);
  rotateBoneWorld(b, axis0, ba_bc_1 - ba_bc_0);
  // aponta a cadeia para o alvo
  const at = _v6.subVectors(target, pa).normalize();
  c.getWorldPosition(pc);
  const ac2 = _v1.subVectors(pc, pa).normalize();
  const axis1 = new THREE.Vector3().crossVectors(ac2, at);
  const ang1 = Math.acos(clamp1(ac2.dot(at)));
  if (axis1.lengthSq() > 1e-12) rotateBoneWorld(a, axis1.normalize(), ang1);
  // gira em torno do eixo ombro→alvo até o cotovelo ficar do lado do polo
  b.getWorldPosition(pb);
  const e = _v2.subVectors(pb, pa); e.addScaledVector(at, -e.dot(at));
  const p = _v3.subVectors(pole, pa); p.addScaledVector(at, -p.dot(at));
  if (e.lengthSq() > 1e-10 && p.lengthSq() > 1e-10) {
    const tw = Math.atan2(_v4.crossVectors(e, p).dot(at), e.dot(p));
    rotateBoneWorld(a, at, tw);
  }
  if (weight < 1) {
    a.quaternion.copy(qa0.slerp(a.quaternion.clone(), weight));
    b.quaternion.copy(qb0.slerp(b.quaternion.clone(), weight));
  }
}

/** Quaternion de um referencial com z = frente, y ≈ cima, x = esquerda (padrão das armas). */
export function frameFromForward(fwd, up = UP, out = new THREE.Quaternion()) {
  const z = _v1.copy(fwd).normalize();
  const x = _v2.crossVectors(up, z);
  if (x.lengthSq() < 1e-8) x.set(1, 0, 0);
  x.normalize();
  const y = _v3.crossVectors(z, x).normalize();
  _m.makeBasis(x, y, z);
  return out.setFromRotationMatrix(_m);
}

const eulerQ = (deg, out = new THREE.Quaternion()) => out.setFromEuler(new THREE.Euler((deg[0] || 0) * DEG, (deg[1] || 0) * DEG, (deg[2] || 0) * DEG, 'YXZ'));

export class WeaponPose {
  constructor(player, poses) {
    this.player = player;
    this.poses = poses;
    this.drawW = 0;
    this.aimW = 0;
    this.enabled = true;
    this._bones = null;
    this._model = null;
    this._handC = { R: null, L: null };
    this.swing = 0;      // 1→0 durante um golpe de corpo a corpo / arremesso
    this.swingKind = null;
  }

  bones() {
    const model = this.player && this.player.model;
    if (!model) return null;
    if (this._model === model && this._bones) return this._bones;
    const map = {};
    model.traverse((o) => { if (o.isBone) { const k = normalizeBoneName(o.name); if (!map[k]) map[k] = o; } });
    const b = {
      spine: map.spine, spine1: map.spine1, spine2: map.spine2,
      rArm: map.rightarm, rFore: map.rightforearm, rHand: map.righthand,
      lArm: map.leftarm, lFore: map.leftforearm, lHand: map.lefthand,
      rIdx: map.righthandindex1, rMid: map.righthandmiddle1, rPinky: map.righthandpinky1,
      lIdx: map.lefthandindex1, lMid: map.lefthandmiddle1, lPinky: map.lefthandpinky1,
    };
    this._bones = b.rArm && b.rFore && b.rHand ? b : null;
    this._model = model;
    this._handC = { R: null, L: null };
    if (this._bones) this._measureHands();
    return this._bones;
  }

  /**
   * Mede na pose de repouso (bind) a direção dos dedos, a normal da palma e o centro da palma
   * de cada mão. Com isso a pegada é calculada para QUALQUER rig (T-pose, A-pose, outro eixo).
   */
  _measureHands() {
    const b = this._bones, anim = this.player.animator;
    const bind = anim && anim.bindPose;
    if (!bind || !bind.size) return;
    const saved = new Map();
    for (const bone of bind.keys()) saved.set(bone, bone.quaternion.clone());
    for (const [bone, q] of bind) bone.quaternion.copy(q);
    this.player.group.updateMatrixWorld(true);
    const gInv = this.player.group.getWorldQuaternion(new THREE.Quaternion()).invert();
    const local = (bone) => bone.getWorldPosition(new THREE.Vector3()).applyQuaternion(gInv);
    const measure = (hand, mid, idx, pinky, right) => {
      if (!hand || !mid) return null;
      const ph = local(hand), f = local(mid).sub(ph).normalize();
      let across = idx && pinky ? local(idx).sub(local(pinky)) : new THREE.Vector3(0, 0, 1);
      across.addScaledVector(f, -across.dot(f));
      if (across.lengthSq() < 1e-8) across = new THREE.Vector3(0, 0, 1);
      across.normalize();
      // normal da palma (lado de dentro). Conferido em T-pose (polegar para a frente =>
      // palma para baixo). Direita: indicador×dedos; esquerda: dedos×indicador.
      const n = right ? new THREE.Vector3().crossVectors(across, f).normalize() : new THREE.Vector3().crossVectors(f, across).normalize();
      const restBasis = new THREE.Matrix4().makeBasis(f, n, new THREE.Vector3().crossVectors(f, n));
      const qHandRest = hand.getWorldQuaternion(new THREE.Quaternion()).premultiply(gInv);
      // centro da palma em relação ao punho, no referencial da mão (metros, sem escala)
      const qhwInv = hand.getWorldQuaternion(new THREE.Quaternion()).invert();
      const palm = mid.getWorldPosition(new THREE.Vector3()).sub(hand.getWorldPosition(new THREE.Vector3()))
        .applyQuaternion(qhwInv).multiplyScalar(0.55);
      return { restBasis, qHandRest, palm };
    };
    this._handC.R = measure(b.rHand, b.rMid, b.rIdx, b.rPinky, true);
    this._handC.L = measure(b.lHand, b.lMid, b.lIdx, b.lPinky, false);
    for (const [bone, q] of saved) bone.quaternion.copy(q);
    this.player.group.updateMatrixWorld(true);
  }

  /** Rotação de MUNDO da mão para os dedos apontarem em "fingers" e a palma para "palm". */
  handWorldQ(side, fingers, palm, extraDeg = null, out = new THREE.Quaternion()) {
    const C = this._handC[side];
    if (!C) return null;
    const f = _v4.copy(fingers).normalize();
    const n = _v5.copy(palm).addScaledVector(f, -palm.dot(f));
    if (n.lengthSq() < 1e-8) return null;
    n.normalize();
    const desired = new THREE.Matrix4().makeBasis(f, n, new THREE.Vector3().crossVectors(f, n));
    // mão(mundo) = Desejada · Repouso⁻¹ · mão_repouso(corpo)  (a rotação do corpo se cancela)
    const R = new THREE.Matrix4().multiplyMatrices(desired, C.restBasis.clone().transpose());
    out.setFromRotationMatrix(R).multiply(C.qHandRest);
    if (extraDeg && (extraDeg[0] || extraDeg[1] || extraDeg[2])) out.multiply(eulerQ(extraDeg, _q3));
    return out;
  }

  /** Centro da palma em mundo para uma rotação de mão (para posicionar a empunhadura). */
  palmOffset(side, handQ, out = new THREE.Vector3()) {
    const C = this._handC[side];
    return C ? out.copy(C.palm).applyQuaternion(handQ) : out.set(0, 0, 0);
  }

  /** Pegada da mão direita para uma arma com orientação weaponQ (palma na lateral esquerda da arma). */
  _gripHandQ(weaponQ, P, out) {
    const fingers = new THREE.Vector3(0, -0.35, 1).applyQuaternion(weaponQ);   // dedos para a frente/baixo do cabo
    const palm = new THREE.Vector3(1, 0, 0).applyQuaternion(weaponQ);          // x da arma = esquerda dela
    return this.handWorldQ('R', fingers, palm, P.handR, out);
  }

  /**
   * @param o { type, model, drawn, aiming, camera, aimPoint, dt }
   * Retorna { pos, quat, scale } da arma em mundo (ou null sem esqueleto / guardada).
   */
  update(o) {
    const dt = o.dt || 0.016;
    const toward = (v, t, rate) => v + (t - v) * Math.min(1, dt * rate);
    this.drawW = toward(this.drawW, o.drawn ? 1 : 0, 10);
    this.aimW = toward(this.aimW, o.drawn && o.aiming ? 1 : 0, 12);
    const b = this.bones();
    if (!b || !this.enabled || this.drawW < 0.01) return null;
    const P = this.poses[o.type] || this.poses._base;
    const g = this.player.group;
    g.updateMatrixWorld(true);
    const gq = g.getWorldQuaternion(new THREE.Quaternion());
    const fwdChar = new THREE.Vector3(0, 0, 1).applyQuaternion(gq).setY(0).normalize();
    const rightChar = new THREE.Vector3(-1, 0, 0).applyQuaternion(gq).setY(0).normalize();
    const aimDir = o.aimPoint && o.camera
      ? new THREE.Vector3().subVectors(o.aimPoint, o.camera.position).normalize()
      : fwdChar.clone();
    const w = this.drawW, aimW = this.aimW;

    // ---- 1. coluna acompanha o olhar (mirando) -----------------------------------------
    const pitch = Math.asin(THREE.MathUtils.clamp(aimDir.y, -0.95, 0.95));
    const spineAmt = pitch * (P.spine ?? 0.65) * aimW;
    const spines = [b.spine, b.spine1, b.spine2].filter(Boolean);
    // girar em torno da "direita" do corpo por +θ inclina a frente para CIMA (θ<0 = para baixo)
    for (const s of spines) rotateBoneWorld(s, rightChar, spineAmt / spines.length);
    g.updateMatrixWorld(true);

    // ---- 2. onde fica a empunhadura e para onde aponta o cano -----------------------------
    const shoulder = b.rArm.getWorldPosition(new THREE.Vector3());
    const camRight = new THREE.Vector3().crossVectors(aimDir, UP).normalize();
    const camUp = new THREE.Vector3().crossVectors(camRight, aimDir).normalize();
    const ah = (P.aim && P.aim.hand) || [-0.12, -0.02, 0.5];
    const gripAim = shoulder.clone().addScaledVector(camRight, ah[0]).addScaledVector(camUp, ah[1]).addScaledVector(aimDir, ah[2]);
    const aimPt = o.aimPoint || gripAim.clone().addScaledVector(aimDir, 50);
    const qAim = frameFromForward(new THREE.Vector3().subVectors(aimPt, gripAim), UP);
    if (P.aim && P.aim.yaw) qAim.multiply(_q1.setFromAxisAngle(UP, P.aim.yaw * DEG));

    const hold = P.hold || { mode: 'anim' };
    let gripHold, qHold, holdIK = hold.mode === 'ik';
    if (holdIK) {
      const hh = hold.hand || [0.17, 1.02, 0.3];
      gripHold = g.getWorldPosition(new THREE.Vector3())
        .addScaledVector(rightChar, hh[0]).addScaledVector(UP, hh[1]).addScaledVector(fwdChar, hh[2]);
      const dir = fwdChar.clone().applyAxisAngle(rightChar, (hold.pitch || 0) * DEG).applyAxisAngle(UP, (hold.yaw || 0) * DEG);
      qHold = frameFromForward(dir, UP);
    } else {
      // segue a mão ANIMADA: a arma fica na palma com a orientação da pegada
      const hq = b.rHand.getWorldQuaternion(new THREE.Quaternion());
      const ideal = this._gripHandQ(new THREE.Quaternion(), P, new THREE.Quaternion()); // mão p/ arma "identidade"
      qHold = ideal ? hq.clone().multiply(ideal.invert()) : hq.clone();
      gripHold = b.rHand.getWorldPosition(new THREE.Vector3()).add(this.palmOffset('R', hq));
    }

    // golpe de taco / arremesso de granada: arco procedural à frente do corpo
    if (this.swing > 0 && this.swingKind) {
      const k = 1 - this.swing;
      const thr = this.swingKind === 'throw';
      const a0 = thr ? -2.2 : -1.9, a1 = thr ? 0.7 : 1.3;
      const ang = a0 + (a1 - a0) * k;
      gripHold = g.getWorldPosition(new THREE.Vector3())
        .addScaledVector(UP, (thr ? 1.55 : 1.25) + Math.sin(k * Math.PI) * 0.22 + (thr ? Math.sin(ang) * 0.3 : 0))
        .addScaledVector(fwdChar, Math.cos(ang) * (thr ? 0.45 : 0.62))
        .addScaledVector(rightChar, 0.14 - Math.sin(ang) * 0.36);
      qHold = frameFromForward(fwdChar.clone().applyAxisAngle(UP, -ang * 0.8).addScaledVector(UP, thr ? 0.7 : 0.2), UP);
      holdIK = true;
    }

    const gripQ = eulerQ((P.grip && P.grip.rot) || [0, 0, 0]);
    const gripPos = new THREE.Vector3().fromArray((P.grip && P.grip.pos) || [0, 0, 0]);
    const ikW = w * (holdIK ? 1 : aimW);
    const gripW = gripHold.clone().lerp(gripAim, aimW);
    const qW = qHold.clone().slerp(qAim, aimW);
    const weaponQ = qW.clone().multiply(gripQ);
    const weaponPos = gripW.clone().add(gripPos.clone().applyQuaternion(qW));

    // ---- 3. mão direita: pegada + IK do braço até a palma ficar na empunhadura -----------
    if (ikW > 0.001) {
      const hq = this._gripHandQ(qW, P, new THREE.Quaternion());
      const wristTarget = gripW.clone();
      if (hq) wristTarget.sub(this.palmOffset('R', hq));
      const el = P.elbowR || [0.45, -0.6, -0.2];
      const pole = shoulder.clone().addScaledVector(rightChar, el[0]).addScaledVector(UP, el[1]).addScaledVector(fwdChar, el[2]);
      solveTwoBoneIK(b.rArm, b.rFore, b.rHand, wristTarget, pole, ikW);
      if (hq) {
        const cur = b.rHand.getWorldQuaternion(new THREE.Quaternion());
        setBoneWorldQuaternion(b.rHand, cur.slerp(hq, ikW));
      }
    }

    // ---- 4. mão esquerda na arma -----------------------------------------------------------
    const leftMode = P.leftHand || 'aim';
    const leftW = leftMode === 'always' ? w : leftMode === 'aim' ? w * aimW : 0;
    if (leftW > 0.01 && b.lArm && b.lFore && b.lHand && o.model && !(this.swing > 0)) {
      const fg = (o.model.userData && o.model.userData.foregrip) || new THREE.Vector3(0.03, -0.04, 0.02);
      const lg = new THREE.Vector3().fromArray(P.leftGrip || [0, 0, 0]);
      const target = fg.clone().add(lg).applyQuaternion(weaponQ).add(weaponPos);
      const wFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(weaponQ);
      const wRight = new THREE.Vector3(-1, 0, 0).applyQuaternion(weaponQ);
      const wUp = new THREE.Vector3(0, 1, 0).applyQuaternion(weaponQ);
      const twoHanded = leftMode === 'always';
      // fuzil: palma para cima segurando o guarda-mão; pistola: mão de apoio por baixo/lateral
      const fingers = twoHanded ? wRight.clone().addScaledVector(wFwd, 0.55) : wFwd.clone().addScaledVector(wUp, -0.7);
      const palm = twoHanded ? wUp : wRight;
      const hq = this.handWorldQ('L', fingers, palm, P.handL);
      if (hq) target.sub(this.palmOffset('L', hq));
      const ls = b.lArm.getWorldPosition(new THREE.Vector3());
      const el = P.elbowL || [-0.45, -0.6, -0.2];
      const pole = ls.addScaledVector(rightChar, el[0]).addScaledVector(UP, el[1]).addScaledVector(fwdChar, el[2]);
      solveTwoBoneIK(b.lArm, b.lFore, b.lHand, target, pole, leftW);
      if (hq) {
        const cur = b.lHand.getWorldQuaternion(new THREE.Quaternion());
        setBoneWorldQuaternion(b.lHand, cur.slerp(hq, leftW));
      }
    }

    g.updateMatrixWorld(true);
    const scale = (P.grip && P.grip.scale) || 1;
    if (ikW < 0.999) {
      // a pé, sem IK total: a arma vai exatamente para a palma da mão animada
      const hq = b.rHand.getWorldQuaternion(new THREE.Quaternion());
      const ideal = this._gripHandQ(new THREE.Quaternion(), P, new THREE.Quaternion());
      const q = (ideal ? hq.clone().multiply(ideal.invert()) : hq.clone()).slerp(qW, ikW);
      const pos = b.rHand.getWorldPosition(new THREE.Vector3()).add(this.palmOffset('R', hq)).lerp(gripW, ikW);
      q.multiply(gripQ);
      pos.add(gripPos.clone().applyQuaternion(q));
      return { pos, quat: q, scale };
    }
    return { pos: weaponPos, quat: weaponQ, scale };
  }
}
