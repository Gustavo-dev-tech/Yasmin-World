import * as THREE from 'three';
import { buildVehicleModel, createVehicleMaterials } from './VehicleModels.js';

// =============================================================================
// VehicleRenderer — desenha TODOS os veículos com InstancedMesh (por tipo e por parte)
// -----------------------------------------------------------------------------
// Interface usada pelo VehicleSystem (igual à do HumanoidCrowd dos pedestres):
//   write(v)   escreve as matrizes de um veículo (corpo, rodas, portas, luzes)
//   finish()   1x por quadro
// Para trocar pelos modelos reais (GLB) no futuro: um renderer com a mesma interface
// (ver docs/VEICULOS.md). Nada é criado ou destruído durante o jogo (Regra de Ouro).
// =============================================================================

const _M = new THREE.Matrix4(), _W = new THREE.Matrix4(), _R = new THREE.Matrix4(), _S = new THREE.Matrix4();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const _c = new THREE.Color();

export class VehicleRenderer {
  constructor({ scene, types }) {
    this.mats = createVehicleMaterials();
    this.types = {};
    this.meshes = [];
    for (const [id, T] of Object.entries(types)) {
      const model = buildVehicleModel(T);
      const cap = T.capacity;
      const E = { id, T, model, cap, nWheels: model.wheels.length };
      const mk = (geo, mat, count, { shadow = false, color = false, name = '' } = {}) => {
        if (!geo) return null;
        const m = new THREE.InstancedMesh(geo, mat, count);
        m.name = `veh_${id}_${name}`;
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        m.frustumCulled = false;
        m.castShadow = shadow;
        m.receiveShadow = shadow;
        for (let i = 0; i < count; i++) m.setMatrixAt(i, ZERO);
        if (color) { for (let i = 0; i < count; i++) m.setColorAt(i, _c.setRGB(1, 1, 1)); m.instanceColor.setUsage(THREE.DynamicDrawUsage); }
        if (scene) scene.add(m);
        this.meshes.push(m);
        return m;
      };
      const doorAttr = (geo) => {
        if (!geo) return;
        const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2);
        a.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('iDoor', a);
      };
      doorAttr(model.paint);
      doorAttr(model.glass);
      E.paint = mk(model.paint, this.mats.paint, cap, { shadow: true, color: true, name: 'pintura' });
      E.paint.customDepthMaterial = this.mats.depth;
      E.glass = mk(model.glass, this.mats.glass, cap, { name: 'vidros' });
      if (E.glass) E.glass.renderOrder = 2;
      E.trim = mk(model.trim, this.mats.trim, cap, { shadow: true, name: 'acabamento' });
      E.wheel = mk(model.wheel, this.mats.wheel, cap * E.nWheels, { shadow: true, name: 'rodas' });
      E.head = mk(model.head, this.mats.lamp, cap, { color: true, name: 'farois' });
      E.tail = mk(model.tail, this.mats.lamp, cap, { color: true, name: 'lanternas' });
      // viatura: giroflex (uma instância por lâmpada; a cor de cada uma pisca no write)
      E.nSirens = model.sirens ? model.sirens.length : 0;
      E.siren = E.nSirens ? mk(model.siren, this.mats.lamp, cap * E.nSirens, { color: true, name: 'giroflex' }) : null;
      this.types[id] = E;
    }
    this.time = 0;   // o VehicleSystem atualiza (o giroflex pisca no relógio dos veículos)
  }

  /** Cor da pintura de um veículo (instanceColor). */
  setColor(type, slot, color) {
    const E = this.types[type];
    if (!E) return;
    E.paint.setColorAt(slot, _c.set(color));
    E.paint.instanceColor.needsUpdate = true;
  }

  hide(type, slot) {
    const E = this.types[type];
    if (!E) return;
    for (const m of [E.paint, E.glass, E.trim, E.head, E.tail]) if (m) m.setMatrixAt(slot, ZERO);
    for (let k = 0; k < E.nWheels; k++) E.wheel.setMatrixAt(slot * E.nWheels + k, ZERO);
    for (let k = 0; k < E.nSirens; k++) E.siren.setMatrixAt(slot * E.nSirens + k, ZERO);
  }

  /** Brilho de cada lâmpada do giroflex: ligado = pisca alternado (vermelho/azul), desligado = apagado. */
  sirenLevel(v, k, t = this.time) {
    if (!v.siren || v.burnt) return 0.16;
    const ph = (t * 2.6 + (v.id || 0) * 0.31) % 1;              // ~2,6 ciclos por segundo
    const a = ph < 0.5, strobe = (ph * 8) % 1 < 0.55;            // cada lado pisca 2x na sua metade
    return (k === 0 ? a : !a) && strobe ? 1.0 : 0.1;
  }

  /**
   * @param v { type, slot, matrix (Matrix4 mundo), doorL, doorR (rad), steerAngle, spin, head (0..), tail (0..) }
   */
  write(v) {
    const E = this.types[v.type];
    if (!E) return;
    const i = v.slot, M = v.matrix;
    E.paint.setMatrixAt(i, M);
    if (E.glass) E.glass.setMatrixAt(i, M);
    E.trim.setMatrixAt(i, M);
    E.head.setMatrixAt(i, M);
    E.tail.setMatrixAt(i, M);
    for (const geo of [E.paint.geometry, E.glass && E.glass.geometry]) {
      if (!geo) continue;
      const a = geo.attributes.iDoor;
      if (a.getX(i) !== v.doorL || a.getY(i) !== v.doorR) { a.setXY(i, v.doorL, v.doorR); a.needsUpdate = true; }
    }
    if (v._headK !== v.head) { v._headK = v.head; E.head.setColorAt(i, _c.setScalar(v.head)); E.head.instanceColor.needsUpdate = true; }
    if (v._tailK !== v.tail) { v._tailK = v.tail; E.tail.setColorAt(i, _c.setScalar(v.tail)); E.tail.instanceColor.needsUpdate = true; }
    if (E.siren) {
      const S = E.model.sirens;
      for (let k = 0; k < S.length; k++) {
        const s = S[k], j = i * S.length + k;
        _W.makeTranslation(s.x, s.y, s.z);
        _M.multiplyMatrices(M, _W);
        E.siren.setMatrixAt(j, _M);
        const lv = this.sirenLevel(v, k);
        if (!v._sirK) v._sirK = [];
        if (v._sirK[k] !== lv) {
          v._sirK[k] = lv;
          E.siren.setColorAt(j, _c.setRGB(s.color[0] * lv, s.color[1] * lv, s.color[2] * lv));
          E.siren.instanceColor.needsUpdate = true;
        }
      }
    }
    const wheels = E.model.wheels;
    for (let k = 0; k < wheels.length; k++) {
      const w = wheels[k];
      _W.makeTranslation(w.x, w.y, w.z);
      if (w.axis) {
        // rotor de helicóptero: 'y' = principal (horizontal), 'x' = cauda (pá de pé, gira no eixo X)
        if (w.axis === 'x') _W.multiply(_R.makeRotationZ(Math.PI / 2));
        _W.multiply(_S.makeRotationY((v.rotorAngle || 0) * (w.rate || 1)));
        if (w.s && w.s !== 1) _W.multiply(_R.makeScale(w.s, w.s, w.s));
        _M.multiplyMatrices(M, _W);
        E.wheel.setMatrixAt(i * E.nWheels + k, _M);
        continue;
      }
      if (w.steer && v.steerAngle) _W.multiply(_R.makeRotationY(-v.steerAngle));
      if (w.right) _W.multiply(_R.makeRotationY(Math.PI));
      _W.multiply(_S.makeRotationX(w.right ? -v.spin * (E.T.wheelR / w.r) : v.spin * (E.T.wheelR / w.r)));
      _M.multiplyMatrices(M, _W);
      E.wheel.setMatrixAt(i * E.nWheels + k, _M);
    }
  }

  finish() {
    for (const m of this.meshes) m.instanceMatrix.needsUpdate = true;
  }

  /** Quantas InstancedMesh (≈ draw calls) os veículos usam. */
  get drawCalls() { return this.meshes.length; }
}
