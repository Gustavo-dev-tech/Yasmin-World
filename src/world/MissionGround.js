import * as CANNON from 'cannon-es';

// =============================================================================
// MissionGround (Rodada 14) — chão de verdade para quem nasce fora da grade da cidade
// -----------------------------------------------------------------------------
// city.getSurfaceHeight só conhece terreno, ruas e lajes. O castelo (base maciça de ~3,2 m) e a
// Escada Gigante são corpos da física. Dentro dessas "zonas" o chão é medido com um raio para
// baixo nos corpos estáticos, partindo de um pouco acima da altura atual (quem está no pátio
// do castelo fica no pátio; quem está embaixo não "teleporta" para cima do muro).
// blocked(x, z, y) diz se um ponto não serve para alguém nascer: dentro de prédio/muro/base,
// ou na água.
// =============================================================================

const STEP = 0.7;   // degrau máximo que alguém sobe andando

export function makeGroundAt({ city, physics, zones = [] }) {
  const from = new CANNON.Vec3(), to = new CANNON.Vec3();
  const base = (x, z) => (city ? city.getSurfaceHeight(x, z) : 0);
  const inZone = (x, z) => zones.some((zn) => {
    const r = typeof zn === 'function' ? zn() : zn;
    return r && x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1;
  });
  return (x, z, fromY) => {
    const g = base(x, z);
    const world = physics && physics.world;
    if (!world || typeof world.raycastAll !== 'function' || !inZone(x, z)) return g;
    const top = (Number.isFinite(fromY) ? fromY : g) + STEP;
    from.set(x, top, z); to.set(x, g - 0.5, z);
    let best = g;
    world.raycastAll(from, to, { skipBackfaces: true }, (r) => {
      if (!r.hasHit || !r.body || r.body.type !== CANNON.Body.STATIC || r.body.isVehicle) return;
      if (r.hitPointWorld.y > best) best = r.hitPointWorld.y;
    });
    return best;
  };
}

/** Ponto ruim para nascer? (obstáculo na altura do corpo, ou água) */
export function makeBlocked({ city, obstacles, groundAt }) {
  return (x, z, y = null) => {
    const gy = y ?? (groundAt ? groundAt(x, z) : 0);
    if (city && city.getSurfaceHeight(x, z) < -0.4 && gy < -0.4) return true;   // mar, lago, rio
    const obs = typeof obstacles === 'function' ? obstacles() : obstacles;
    if (!obs) return false;
    let hit = false;
    obs.query(x - 0.6, z - 0.6, x + 0.6, z + 0.6, (it) => {
      if (hit || it.y1 < gy + 0.4 || it.y0 > gy + 1.6) return;
      if (it.kind === 'box') {
        const dx = x - it.x, dz = z - it.z;
        const lx = dx * it.c - dz * it.s, lz = dx * it.s + dz * it.c;
        if (Math.abs(lx) < it.hx + 0.5 && Math.abs(lz) < it.hz + 0.5) hit = true;
      } else if (Math.hypot(x - it.x, z - it.z) < it.r + 0.5) hit = true;
    });
    return hit;
  };
}
