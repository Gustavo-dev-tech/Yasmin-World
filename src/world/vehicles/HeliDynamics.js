// =============================================================================
// HeliDynamics — voo arcade do helicóptero (mesmo estado dos carros: x, y, z, yaw, pitch,
// roll, vx, vz, speed) + vy, rotorSpeed (0..1), rotorAngle e landed.
// -----------------------------------------------------------------------------
// Entradas (ctrl): engine (motor ligado), lift (-1..1: desce/sobe), fwd (-1..1: tração
// para a frente), strafe (-1..1: + = direita), hover (freio no ar), yawTo (rumo desejado,
// rad: o nariz segue a câmera). O rotor leva ~3 s para girar; abaixo de 60% não sustenta.
// Sem comando de subida/descida e com o rotor cheio, ele segura a altitude sozinho.
// env.groundAt(x, z, y) = piso sob o helicóptero (terreno ou telhado).
// =============================================================================

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const angDiff = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

export const HELI = {
  g: 9.82,
  lift: 6.5,        // m/s² acima/abaixo do pairar
  thrust: 10.5,     // m/s² de tração horizontal
  maxH: 48,         // m/s (~173 km/h)
  maxUp: 9,
  maxDown: 14,
  yawRate: 1.35,    // rad/s
  ceiling: 280,     // m
  spoolUp: 0.32,    // fração do rotor por segundo
  spoolDown: 0.16,
  spoolDownAir: 0.5, // sem piloto no ar o rotor perde a sustentação em ~1 s e ele despenca
};

export function stepHeli(v, c, dt, env) {
  const want = c.engine && !v.dead ? 1 : 0;
  v.rotorSpeed = v.rotorSpeed || 0;
  const k = want > v.rotorSpeed ? HELI.spoolUp : (v.landed ? HELI.spoolDown : HELI.spoolDownAir);
  v.rotorSpeed = clamp(v.rotorSpeed + clamp(want - v.rotorSpeed, -k * dt, k * dt), 0, 1);
  v.rotorAngle = ((v.rotorAngle || 0) + v.rotorSpeed * 27 * dt) % (Math.PI * 2000);
  const power = clamp((v.rotorSpeed - 0.6) / 0.4, 0, 1);

  // ---- vertical
  v.vy = v.vy || 0;
  const lift = clamp(c.lift || 0, -1, 1);
  let ay;
  if (power >= 0.999 && Math.abs(lift) < 0.05 && !v.landed) ay = -v.vy * 2.2;   // segura a altitude
  else ay = -HELI.g + power * (HELI.g + lift * HELI.lift);
  v.vy = clamp(v.vy + ay * dt, -HELI.maxDown * (power > 0 ? 1 : 2.2), HELI.maxUp);
  if (v.landed && v.vy < 0) v.vy = 0;
  // perto do chão o piloto "segura" a descida (pouso suave com S apertado); sem rotor, cai
  if (power > 0.5 && v.vy < 0 && env && env.groundAt) {
    const alt = v.y - env.groundAt(v.x, v.z, v.y);
    if (alt < 9) v.vy = Math.max(v.vy, -(2.4 + Math.max(0, alt) * 1.15));
  }

  // ---- horizontal (frente = (sin, cos); direita = (-cos, sin))
  const sy = Math.sin(v.yaw), cy = Math.cos(v.yaw);
  const fwd = clamp(c.fwd || 0, -1, 1) * power, right = clamp(c.strafe || 0, -1, 1) * power;
  v.vx = v.vx || 0; v.vz = v.vz || 0;
  if (!v.landed) {
    v.vx += (sy * fwd - cy * right) * HELI.thrust * dt;
    v.vz += (cy * fwd + sy * right) * HELI.thrust * dt;
  }
  const drag = c.hover ? 1.9 : (fwd === 0 && right === 0 ? 0.55 : 0.16);
  const dk = Math.exp(-drag * dt);
  v.vx *= dk; v.vz *= dk;
  let hs = Math.hypot(v.vx, v.vz);
  if (hs > HELI.maxH) { v.vx *= HELI.maxH / hs; v.vz *= HELI.maxH / hs; hs = HELI.maxH; }

  // ---- rumo: no ar o nariz vira para onde a câmera olha
  if (!v.landed && c.yawTo !== null && c.yawTo !== undefined && power > 0) {
    const d = angDiff(v.yaw, c.yawTo);
    v.yaw += clamp(d * 2.2, -HELI.yawRate, HELI.yawRate) * dt * power;
  }

  // ---- integra e apoia no piso (terreno ou telhado)
  v.x += v.vx * dt; v.z += v.vz * dt; v.y += v.vy * dt;
  const gy = env && env.groundAt ? env.groundAt(v.x, v.z, v.y) : 0;
  v.impact = 0;
  if (v.y <= gy) {
    if (!v.landed) v.impact = Math.max(0, -v.vy) + hs * 0.25;
    v.y = gy;
    if (v.vy < 0) v.vy = 0;
    v.landed = true;
    const f = Math.exp(-5 * dt);
    v.vx *= f; v.vz *= f;
  } else if (v.y > gy + 0.08 || v.vy > 0.2) {
    v.landed = false;
  }
  if (v.y > HELI.ceiling) { v.y = HELI.ceiling; v.vy = Math.min(0, v.vy); }

  // ---- inclinação visual (nariz abaixa acelerando, rola de lado)
  const lf = v.vx * sy + v.vz * cy, ll = v.vx * cy - v.vz * sy;   // frente, esquerda
  const pitchT = v.landed ? 0 : clamp(-fwd * 0.2 - lf * 0.0035, -0.32, 0.18);
  const rollT = v.landed ? 0 : clamp(right * 0.24 - ll * 0.003, -0.38, 0.38);
  const kk = Math.min(1, dt * 3);
  v.pitch = (v.pitch || 0) + (pitchT - (v.pitch || 0)) * kk;
  v.roll = (v.roll || 0) + (rollT - (v.roll || 0)) * kk;
  v.speed = lf; v.vLat = ll;
  v.steerAngle = 0; v.angVel = 0; v.accelNow = 0; v.yawRate = 0;
  return v.impact;
}

/** Altura acima do piso (para o HUD e para saber se dá para descer andando). */
export function heliAltitude(v, groundAt) {
  return Math.max(0, v.y - groundAt(v.x, v.z, v.y));
}
