import * as THREE from 'three';
import { WeaponPose, solveTwoBoneIK, setBoneWorldQuaternion, rotateBoneWorld } from './WeaponPose.js';

// =============================================================================
// PhoneProp — o personagem PEGA o celular na mão (estilo GTA IV) quando o celular abre
// -----------------------------------------------------------------------------
// Um celular 3D (corpo + tela) que vive na raiz da cena (nada é preso nos ossos: Regra de
// Ouro). A cada quadro, DEPOIS da animação: IK de 2 ossos leva a mão direita para a frente
// do peito, a palma vira para o rosto, a cabeça abaixa um pouco e o celular fica na palma
// com a tela virada para os olhos. A tela é um CanvasTexture desenhado por Phone.drawScreen:
// mostra exatamente o mesmo que o celular do canto da tela.
// Só a pé (no carro/moto, sentado ou caindo o celular fica só no canto da tela).
// =============================================================================

export const PHONE_SIZE = { w: 0.074, h: 0.148, d: 0.011 };
export const PHONE_HOLD = {
  pos: [-0.1, 1.31, 0.3],     // centro do celular (corpo: x = esquerda, y = cima, z = frente) p/ 1,75 m
  eyes: [0, 1.62, 0.07],
  pole: [-0.5, 0.85, -0.1],   // cotovelo para baixo e para fora (lado direito)
};
export const SCREEN_PX = { w: 256, h: 448 };

const _p = new THREE.Vector3(), _e = new THREE.Vector3(), _pole = new THREE.Vector3(), _n = new THREE.Vector3();
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _up = new THREE.Vector3(), _f = new THREE.Vector3();
const _palm = new THREE.Vector3(), _wrist = new THREE.Vector3(), _hp = new THREE.Vector3(), _bx = new THREE.Vector3();
const _q = new THREE.Quaternion(), _qh = new THREE.Quaternion(), _qc = new THREE.Quaternion(), _gq = new THREE.Quaternion();
const _m = new THREE.Matrix4();

export class PhoneProp {
  constructor({ scene = null, player = null, phone = null } = {}) {
    this.player = player;
    this.phone = phone;
    this.w = 0;
    this.active = false;
    this.group = new THREE.Group();
    this.group.name = 'CelularNaMao';
    this.group.visible = false;
    const { w, h, d } = PHONE_SIZE;
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color: 0x1a1d23, roughness: 0.42, metalness: 0.35 }));
    body.castShadow = true;
    this.group.add(body);
    // moldura e detalhes (alto-falante, câmera traseira)
    const trim = new THREE.MeshStandardMaterial({ color: 0x0c0d10, roughness: 0.3, metalness: 0.2 });
    const speaker = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.0025, 0.001), trim);
    speaker.position.set(0, h / 2 - 0.0075, d / 2 + 0.0006);
    const cam = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.002, 12), trim);
    cam.rotation.x = Math.PI / 2;
    cam.position.set(w / 2 - 0.013, h / 2 - 0.016, -d / 2 - 0.001);
    this.group.add(speaker, cam);
    // tela: canvas com a mesma imagem do celular do canto
    this.canvas = null;
    this.ctx = null;
    this.texture = null;
    if (typeof document !== 'undefined' && document.createElement) {
      const cv = document.createElement('canvas');
      if (cv.getContext) {
        cv.width = SCREEN_PX.w; cv.height = SCREEN_PX.h;
        const ctx = cv.getContext('2d');
        if (ctx && typeof ctx.fillText === 'function') {
          this.canvas = cv; this.ctx = ctx;
          this.texture = new THREE.CanvasTexture(cv);
          this.texture.colorSpace = THREE.SRGBColorSpace;
          this.texture.anisotropy = 4;
        }
      }
    }
    const sw = w - 0.008, sh = sw * (SCREEN_PX.h / SCREEN_PX.w);
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(sw, Math.min(sh, h - 0.022)),
      new THREE.MeshBasicMaterial({ map: this.texture, color: this.texture ? 0xffffff : 0x0b3a6f, toneMapped: false }));
    screen.position.set(0, -0.001, d / 2 + 0.0008);
    this.screen = screen;
    this.group.add(screen);
    if (scene) scene.add(this.group);
    this.pose = player ? new WeaponPose(player, {}) : null;
    this._ver = -1;
    this._drawT = 0;
    this.stats = { draws: 0, frames: 0 };
  }

  /** Some na hora (entrou no carro, sentou, está caindo): sem IK brigando com outra pose. */
  hide() {
    this.w = 0;
    this.active = false;
    this.group.visible = false;
  }

  /** Redesenha a tela quando o celular mudou (e 4x/s na tela de "ligando", que anima). */
  _redraw(dt) {
    const ph = this.phone;
    if (!ph || !this.ctx || typeof ph.drawScreen !== 'function') return;
    this._drawT -= dt;
    const anim = ph.cur && ph.cur.app === 'ligando';
    if (ph.version === this._ver && !(anim && this._drawT <= 0)) return;
    this._ver = ph.version;
    this._drawT = 0.25;
    try { ph.drawScreen(this.ctx, SCREEN_PX.w, SCREEN_PX.h); } catch (e) { console.warn('[PhoneProp] tela', e); }
    if (this.texture) this.texture.needsUpdate = true;
    this.stats.draws++;
  }

  /**
   * Chamar DEPOIS da animação do personagem (e do WeaponSystem), antes de renderizar.
   * @param active celular aberto e o jogador a pé (sem veículo, sem pose, sem queda)
   */
  update(dt, active) {
    this.active = !!active;
    this.w += ((active ? 1 : 0) - this.w) * Math.min(1, dt * 9);
    if (this.w < 0.02 && !active) { this.w = 0; this.group.visible = false; return; }
    const pl = this.player;
    const B = this.pose && pl && pl.ready && pl.model && pl.model.visible ? this.pose.bones() : null;
    if (!B) { this.group.visible = false; return; }
    const g = pl.group;
    g.updateMatrixWorld(true);
    const s = (pl.height || 1.75) / 1.75;
    const toW = (a, out) => out.set(a[0] * s, a[1] * s, a[2] * s).applyMatrix4(g.matrixWorld);
    const P = toW(PHONE_HOLD.pos, _p), E = toW(PHONE_HOLD.eyes, _e), pole = toW(PHONE_HOLD.pole, _pole);
    // referencial do celular: tela (+z) para os olhos, topo (+y) para "cima" do corpo
    g.getWorldQuaternion(_gq);
    const n = _n.subVectors(E, P).normalize();
    _up.set(0, 1, 0).applyQuaternion(_gq);
    const y = _y.copy(_up).addScaledVector(n, -_up.dot(n)).normalize();
    const x = _x.crossVectors(y, n).normalize();
    _m.makeBasis(x, y, n);
    _q.setFromRotationMatrix(_m);
    const w = this.w * this.w * (3 - 2 * this.w);
    // cabeça olha para o celular
    _bx.set(1, 0, 0).applyQuaternion(_gq);
    const bones = this.pose._bones;
    const head = this._head(pl);
    if (head.neck) rotateBoneWorld(head.neck, _bx, 0.16 * w);
    if (head.head) rotateBoneWorld(head.head, _bx, 0.2 * w);
    // mão: palma para o rosto, dedos para o lado esquerdo do celular (pegada da mão direita)
    _f.copy(x).multiplyScalar(-0.75).addScaledVector(y, 0.65).normalize();
    const handQ = this.pose.handWorldQ('R', _f, n, null, _qh);
    if (handQ) {
      const palmOff = this.pose.palmOffset('R', handQ, _palm);
      _wrist.copy(P).addScaledVector(n, -(PHONE_SIZE.d / 2 + 0.012)).sub(palmOff);
      solveTwoBoneIK(bones.rArm, bones.rFore, bones.rHand, _wrist, pole, w);
      bones.rHand.getWorldQuaternion(_qc);
      setBoneWorldQuaternion(bones.rHand, _qc.slerp(handQ, w));
      // o celular fica onde a palma realmente chegou (se o braço não alcançar, vai junto)
      bones.rHand.getWorldPosition(_hp);
      this.pose.palmOffset('R', bones.rHand.getWorldQuaternion(_qc), _palm);
      _hp.add(_palm).addScaledVector(n, PHONE_SIZE.d / 2 + 0.012);
      this.group.position.copy(_hp);
    } else {
      solveTwoBoneIK(bones.rArm, bones.rFore, bones.rHand, P, pole, w);
      this.group.position.copy(P);
    }
    this.group.quaternion.copy(_q);
    const sc = Math.max(0.001, Math.min(1, (this.w - 0.2) / 0.5));
    this.group.scale.setScalar(sc);
    this.group.visible = this.w > 0.2;
    this.stats.frames++;
    if (this.group.visible) this._redraw(dt);
  }

  _head(pl) {
    if (this._headModel !== pl.model) {
      this._headModel = pl.model;
      this._headBones = { neck: null, head: null };
      pl.model.traverse((o) => {
        if (!o.isBone) return;
        const k = o.name.replace(/^.*\|/, '').replace(/mixamorig[_:]?/gi, '').toLowerCase().replace(/[^a-z0-9]/g, '');
        if (k === 'neck' && !this._headBones.neck) this._headBones.neck = o;
        if (k === 'head' && !this._headBones.head) this._headBones.head = o;
      });
    }
    return this._headBones;
  }
}
