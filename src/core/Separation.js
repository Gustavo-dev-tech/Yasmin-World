import { obbCircle } from '../world/vehicles/VehicleCollision.js';

// =============================================================================
// Separation (Rodada 10) — "dois corpos não ocupam o mesmo lugar" para quem NÃO tem corpo
// de física (parceiro(a), cachorro, dragão): empurra o círculo do ator para fora das
// paredes/móveis (os mesmos obstáculos estáticos que os veículos usam) e de outros atores.
// =============================================================================

/**
 * Empurra o ponto p ({x, z}) de raio r para fora dos obstáculos estáticos que cruzam a faixa de
 * altura [y, y + h]. Retorna quanto andou (m).
 */
export function pushOutStatic(obstacles, p, r, y = 0, h = 1.6) {
  if (!obstacles || !obstacles.query || !p) return 0;
  let moved = 0;
  for (let pass = 0; pass < 2; pass++) {
    let any = false;
    obstacles.query(p.x - r - 0.5, p.z - r - 0.5, p.x + r + 0.5, p.z + r + 0.5, (it) => {
      if (it.y1 < y + 0.3 || it.y0 > y + h) return;            // degrau baixo / teto alto
      if (it.tilted) return;                                    // rampa/escada inclinada: anda por cima
      let nx, nz, depth;
      if (it.kind === 'box') {
        const hit = obbCircle(it, p.x, p.z, r);
        if (!hit) return;
        ({ nx, nz, depth } = hit);
      } else {
        const dx = p.x - it.x, dz = p.z - it.z, d = Math.hypot(dx, dz), rr = r + (it.r || 0);
        if (d >= rr) return;
        if (d < 1e-6) { nx = 1; nz = 0; } else { nx = dx / d; nz = dz / d; }
        depth = rr - d;
      }
      p.x += nx * (depth + 0.001); p.z += nz * (depth + 0.001);
      moved += depth;
      any = true;
    });
    if (!any) break;
  }
  return moved;
}

/**
 * O caminho reto de (ax, az) até (bx, bz) está livre para um corpo de raio r (faixa de altura
 * [y, y + h])? Usado pelo(a) parceiro(a) para cortar caminho em vez de repetir os seus passos.
 */
export function segmentClear(obstacles, ax, az, bx, bz, r = 0.3, y = 0, h = 1.6) {
  if (!obstacles || !obstacles.query) return true;
  const d = Math.hypot(bx - ax, bz - az);
  if (d < 1e-3) return true;
  const items = [];
  obstacles.query(Math.min(ax, bx) - r - 0.5, Math.min(az, bz) - r - 0.5, Math.max(ax, bx) + r + 0.5, Math.max(az, bz) + r + 0.5, (it) => {
    if (it.y1 < y + 0.3 || it.y0 > y + h || it.tilted) return;
    items.push(it);
  });
  if (!items.length) return true;
  const n = Math.max(1, Math.ceil(d / 0.35));
  for (let k = 0; k <= n; k++) {
    const t = k / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
    for (const it of items) {
      if (it.kind === 'box') { if (obbCircle(it, x, z, r)) return false; }
      else if (Math.hypot(x - it.x, z - it.z) < (it.r || 0) + r) return false;
    }
  }
  return true;
}

/** Mantém p a pelo menos `minD` de q (só p se mexe). Retorna true se empurrou. */
export function keepApart(p, q, minD) {
  if (!p || !q) return false;
  const dx = p.x - q.x, dz = p.z - q.z, d = Math.hypot(dx, dz);
  if (d >= minD) return false;
  const nx = d > 1e-6 ? dx / d : 1, nz = d > 1e-6 ? dz / d : 0;
  p.x = q.x + nx * minD; p.z = q.z + nz * minD;
  return true;
}
