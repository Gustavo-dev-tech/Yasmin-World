import * as THREE from 'three';

// =============================================================================
// VehicleDynamics — direção arcade (modelo de bicicleta) igual para jogador e IA
// -----------------------------------------------------------------------------
// Entradas: throttle (0..1), brake (0..1: freia; parado, dá ré), steer (-1..1, + = direita),
// handbrake (freio de mão: derrapa). Estado: speed (m/s ao longo da frente), vLat
// (deslize lateral, + = esquerda), yaw, angVel (giro extra de batidas), steerAngle.
// Limite de aderência: acima de `grip` (m/s²) o carro sai de frente; com freio de mão a
// traseira escorrega (drift). Velocidades em m/s reais (sedã ~165 km/h no máximo).
// =============================================================================

const _e = new THREE.Euler(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function stepVehicle(v, c, dt) {
  const T = v.T;
  const vs = Math.abs(v.speed);
  // ---- direção (menos esterço em alta velocidade)
  const limit = T.steer / (1 + vs / 20);
  const target = clamp(c.steer || 0, -1, 1) * limit;
  v.steerAngle += (target - v.steerAngle) * Math.min(1, dt * 7);

  // ---- aceleração / freio / ré
  let a = 0;
  const thr = clamp(c.throttle || 0, 0, 1), brk = clamp(c.brake || 0, 0, 1);
  if (v.dead) {
    // motor morto (destruído/afogado): só desacelera
  } else if (thr > 0) {
    if (v.speed < -0.4) a += T.brake * thr;
    else a += T.accel * thr * Math.max(0, 1 - (v.speed / T.maxSpeed) ** 2);
  }
  // freio: só o JOGADOR (c.reverseOk) engata a ré segurando o freio parado; IA, carro
  // estacionado e carro "segurado" (sendo roubado) apenas param, nunca andam de ré sozinhos
  let brakeTo0 = 0;
  if (brk > 0) {
    if (c.reverseOk && v.speed <= 0.4) {
      if (!v.dead && v.speed > -T.reverse) a -= T.accel * 0.55 * brk;   // jogador segurando S: ré
    } else {
      brakeTo0 = T.brake * brk;                                         // freia até parar (não inverte)
    }
  }
  // atrito de rolagem + arrasto (sempre contra o movimento)
  const resist = 0.45 + 0.0016 * v.speed * v.speed + (c.handbrake ? 6.5 : 0) + (thr === 0 && brk === 0 ? 0.9 : 0) + (v.inWater ? 6 : 0);
  const before = v.speed;
  v.speed += a * dt;
  const drop = (resist + brakeTo0) * dt;
  if (Math.abs(v.speed) <= drop) v.speed = 0; else v.speed -= Math.sign(v.speed) * drop;
  // freando para a frente não vira ré no mesmo quadro
  if (before > 0 && v.speed < 0 && brk > 0 && thr === 0 && before > 0.4) v.speed = 0;
  v.accelNow = (v.speed - before) / Math.max(dt, 1e-4);

  // ---- giro (bicicleta) com limite de aderência
  let yawRate = -v.speed * Math.tan(v.steerAngle) / T.wheelbase;
  const latReq = Math.abs(v.speed * yawRate);
  const grip = c.handbrake ? T.grip * 0.42 : T.grip;
  if (latReq > grip && vs > 0.5) {
    const excess = latReq - grip;
    if (c.handbrake) yawRate *= 1.22;              // traseira solta: o carro gira mais
    else yawRate *= grip / latReq;                 // sai de frente
    v.vLat += -Math.sign(yawRate * v.speed) * excess * dt * (c.handbrake ? 0.9 : 0.35);
  }
  v.vLat *= Math.exp(-(c.handbrake ? 1.1 : 5.5) * dt);
  if (Math.abs(v.vLat) < 0.01) v.vLat = 0;
  v.yawRate = yawRate;

  // ---- integra posição/rumo
  const sy = Math.sin(v.yaw), cy = Math.cos(v.yaw);
  v.vx = sy * v.speed + cy * v.vLat;
  v.vz = cy * v.speed - sy * v.vLat;
  v.x += v.vx * dt;
  v.z += v.vz * dt;
  v.yaw += (yawRate + v.angVel) * dt;
  v.angVel *= Math.exp(-3.2 * dt);
  if (Math.abs(v.angVel) < 1e-3) v.angVel = 0;
  v.spin += (v.speed / T.wheelR) * dt;
}

/** Converte uma velocidade de mundo (vx, vz) de volta para speed/vLat do veículo. */
export function setWorldVelocity(v, vx, vz) {
  const sy = Math.sin(v.yaw), cy = Math.cos(v.yaw);
  v.speed = vx * sy + vz * cy;
  v.vLat = vx * cy - vz * sy;
  v.vx = vx; v.vz = vz;
}

/** Apoia as rodas no piso: altura média, arfagem (frente/trás) e rolagem (lados). */
export function followGround(v, groundAt, dt, snap = false) {
  const T = v.T;
  const sy = Math.sin(v.yaw), cy = Math.cos(v.yaw);
  const hz = T.wheelbase / 2, hx = Math.max(0.2, T.track / 2);
  const fx = sy * hz, fz = cy * hz, lx = cy * hx, lz = -sy * hx;
  const g = (x, z) => { const h = groundAt(x, z); return Number.isFinite(h) ? h : 0; };
  const hFL = g(v.x + fx + lx, v.z + fz + lz), hFR = g(v.x + fx - lx, v.z + fz - lz);
  const hRL = g(v.x - fx + lx, v.z - fz + lz), hRR = g(v.x - fx - lx, v.z - fz - lz);
  const yT = (hFL + hFR + hRL + hRR) / 4;
  const pitchT = Math.atan2((hFL + hFR) - (hRL + hRR), 2 * T.wheelbase);
  const rollT = T.kind === 'bike' ? 0 : Math.atan2((hFL + hRL) - (hFR + hRR), 2 * Math.max(0.4, T.track));
  const k = snap || Math.abs(yT - v.y) > 1.5 ? 1 : Math.min(1, dt * 12);
  v.y += (yT - v.y) * k;
  // inclinação visual extra: mergulha ao frear, rola para fora na curva; moto inclina para dentro
  const dyn = T.kind === 'bike' ? 0 : clamp((v.accelNow || 0) * 0.0035, -0.04, 0.03);
  const lean = T.kind === 'bike'
    ? clamp(v.steerAngle * Math.abs(v.speed) * 0.07, -0.6, 0.6) * (v.driver ? 1 : 0)
    : clamp((v.yawRate || 0) * v.speed * 0.008, -0.05, 0.05);
  const kk = snap ? 1 : Math.min(1, dt * 8);
  v.pitch += ((pitchT + dyn) - v.pitch) * kk;
  v.roll += ((rollT + lean + (v.parkedLean || 0)) - v.roll) * kk;
}

/** Matriz de mundo do veículo. */
export function composeVehicleMatrix(v) {
  _q.setFromEuler(_e.set(-v.pitch, v.yaw, v.roll, 'YXZ'));
  return v.matrix.compose(_p.set(v.x, v.y, v.z), _q, _s);
}

/**
 * Resposta de colisão contra algo fixo: n = direção para EMPURRAR o veículo (para fora).
 * Retorna a velocidade de impacto (m/s, ≥ 0).
 */
export function bounceStatic(v, nx, nz, depth, restitution = 0.22) {
  v.x += nx * depth;
  v.z += nz * depth;
  const vn = v.vx * nx + v.vz * nz;
  if (vn >= 0) return 0;
  let vx = v.vx - (1 + restitution) * vn * nx, vz = v.vz - (1 + restitution) * vn * nz;
  // atrito na parede: perde um pouco da velocidade tangencial
  const tx = vx - (vx * nx + vz * nz) * nx, tz = vz - (vx * nx + vz * nz) * nz;
  vx -= tx * 0.12; vz -= tz * 0.12;
  setWorldVelocity(v, vx, vz);
  // batida de quina gira o carro
  const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
  v.angVel += (fx * nz - fz * nx) * Math.min(1.5, -vn * 0.06);
  return -vn;
}

/** Colisão entre dois veículos (impulso inelástico). n: de A para B. Retorna o impacto (m/s). */
export function bouncePair(A, B, nx, nz, depth, restitution = 0.15) {
  const mA = A.T.mass, mB = B.T.mass, inv = 1 / mA + 1 / mB;
  const fixedA = A.anchored, fixedB = B.anchored;
  const wA = fixedA ? 0 : fixedB ? 1 : mB / (mA + mB), wB = fixedB ? 0 : fixedA ? 1 : mA / (mA + mB);
  A.x -= nx * depth * wA; A.z -= nz * depth * wA;
  B.x += nx * depth * wB; B.z += nz * depth * wB;
  const rvx = B.vx - A.vx, rvz = B.vz - A.vz;
  const vn = rvx * nx + rvz * nz;
  if (vn >= 0) return 0;
  const j = -(1 + restitution) * vn / inv;
  if (!fixedA) setWorldVelocity(A, A.vx - (j / mA) * nx, A.vz - (j / mA) * nz);
  if (!fixedB) setWorldVelocity(B, B.vx + (j / mB) * nx, B.vz + (j / mB) * nz);
  // giro: batida fora do centro (ponto de contato ≈ meio caminho entre os centros)
  const cx = (A.x + B.x) / 2, cz = (A.z + B.z) / 2;
  const IA = mA * (A.T.L * A.T.L + A.T.W * A.T.W) / 12, IB = mB * (B.T.L * B.T.L + B.T.W * B.T.W) / 12;
  const rAx = cx - A.x, rAz = cz - A.z, rBx = cx - B.x, rBz = cz - B.z;
  if (!fixedA) A.angVel += clamp(-j * (rAz * nx - rAx * nz) / IA, -2.5, 2.5);
  if (!fixedB) B.angVel += clamp(j * (rBz * nx - rBx * nz) / IB, -2.5, 2.5);
  return -vn;
}
