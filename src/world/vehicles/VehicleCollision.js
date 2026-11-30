import * as CANNON from 'cannon-es';

// =============================================================================
// VehicleCollision — colisão 2D (planta) dos veículos com o mundo e entre si
// -----------------------------------------------------------------------------
// StaticObstacles lê os corpos ESTÁTICOS da física (prédios, casas, garagens, lojas,
// castelo, árvores...) e guarda cada um como retângulo orientado (OBB) ou círculo, com a
// faixa de altura. Uma grade espacial responde "o que existe perto daqui" em O(1).
// Assim o carro bate em tudo que o jogador bate, sem física pesada (cannon) por veículo.
// Meio-fio, degraus e lajes (< 35 cm) não contam: o carro sobe neles.
// =============================================================================

export class StaticObstacles {
  constructor({ cell = 10 } = {}) {
    this.cell = cell;
    this.items = [];
    this.grid = new Map();
    this._stamp = 0;
  }

  /**
   * @param world  CANNON.World
   * @param groundAt (x, z) => altura do piso naquele ponto
   * @param skip   (body) => true para ignorar (ex.: corpos dos próprios veículos)
   */
  rebuild(world, groundAt = () => 0, skip = null) {
    this.items = [];
    this.grid.clear();
    if (!world) return 0;
    const q = new CANNON.Quaternion(), off = new CANNON.Vec3(), ax = new CANNON.Vec3(), ay = new CANNON.Vec3();
    const X = new CANNON.Vec3(1, 0, 0), Y = new CANNON.Vec3(0, 1, 0);
    for (const body of world.bodies) {
      if (body.type !== CANNON.Body.STATIC || (skip && skip(body))) continue;
      for (let s = 0; s < body.shapes.length; s++) {
        const shape = body.shapes[s];
        body.quaternion.mult(body.shapeOrientations[s] || new CANNON.Quaternion(), q);
        body.quaternion.vmult(body.shapeOffsets[s] || new CANNON.Vec3(), off);
        const cx = body.position.x + off.x, cy = body.position.y + off.y, cz = body.position.z + off.z;
        let item = null;
        if (shape.type === CANNON.Shape.types.BOX) {
          const he = shape.halfExtents;
          if (he.x > 400 || he.z > 400) continue;                  // piso de segurança gigante
          q.vmult(X, ax); q.vmult(Y, ay);
          if (Math.abs(ay.y) > 0.985) {
            // só giro em Y: retângulo orientado
            const yaw = Math.atan2(-ax.z, ax.x);
            item = { kind: 'box', x: cx, z: cz, hx: he.x, hz: he.z, c: Math.cos(yaw), s: Math.sin(yaw), y0: cy - he.y, y1: cy + he.y };
          } else {
            // inclinado (rampas, telhados): caixa alinhada que o envolve
            let mx = 0, my = 0, mz = 0;
            const v = new CANNON.Vec3();
            for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
              q.vmult(new CANNON.Vec3(sx * he.x, sy * he.y, sz * he.z), v);
              mx = Math.max(mx, Math.abs(v.x)); my = Math.max(my, Math.abs(v.y)); mz = Math.max(mz, Math.abs(v.z));
            }
            item = { kind: 'box', x: cx, z: cz, hx: mx, hz: mz, c: 1, s: 0, y0: cy - my, y1: cy + my, tilted: true };
          }
        } else if (shape.type === CANNON.Shape.types.CYLINDER) {
          const r = Math.max(shape.radiusTop || 0, shape.radiusBottom || 0);
          item = { kind: 'circle', x: cx, z: cz, r, y0: cy - shape.height / 2, y1: cy + shape.height / 2 };
        } else if (shape.type === CANNON.Shape.types.SPHERE) {
          item = { kind: 'circle', x: cx, z: cz, r: shape.radius, y0: cy - shape.radius, y1: cy + shape.radius };
        }
        if (!item) continue;
        const g = groundAt(item.x, item.z);
        const gy = Number.isFinite(g) ? g : 0;
        if (item.y1 < gy + 0.35 || item.y0 > gy + 2.6) continue;    // meio-fio/laje ou coisa no alto
        if (item.y1 < -500) continue;                                // escondido pelo editor
        item.id = this.items.length;
        this.items.push(item);
        this._insert(item);
      }
    }
    return this.items.length;
  }

  _insert(it) {
    const ext = it.kind === 'box' ? Math.abs(it.hx * it.c) + Math.abs(it.hz * it.s) : it.r;
    const ezx = it.kind === 'box' ? Math.abs(it.hx * it.s) + Math.abs(it.hz * it.c) : it.r;
    const c = this.cell;
    const i0 = Math.floor((it.x - ext) / c), i1 = Math.floor((it.x + ext) / c);
    const j0 = Math.floor((it.z - ezx) / c), j1 = Math.floor((it.z + ezx) / c);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4000) return;              // gigante: ignora
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = i * 73856093 ^ j * 19349663;
      let list = this.grid.get(k);
      if (!list) { list = []; this.grid.set(k, list); }
      list.push(it);
    }
  }

  /** Chama fn(item) para cada obstáculo cujo quadrado da grade toca o retângulo. */
  query(x0, z0, x1, z1, fn) {
    const c = this.cell, stamp = ++this._stamp;
    for (let i = Math.floor(x0 / c); i <= Math.floor(x1 / c); i++) {
      for (let j = Math.floor(z0 / c); j <= Math.floor(z1 / c); j++) {
        const list = this.grid.get(i * 73856093 ^ j * 19349663);
        if (!list) continue;
        for (const it of list) { if (it._q === stamp) continue; it._q = stamp; fn(it); }
      }
    }
  }
}

/**
 * Retângulo orientado do veículo. yaw = rotação Y; frente (sin, cos), esquerda (cos, -sin).
 * hx = meia-largura (eixo esquerda), hz = meio-comprimento (eixo frente).
 */
export function vehicleOBB(x, z, yaw, hx, hz, out = {}) {
  out.x = x; out.z = z; out.hx = hx; out.hz = hz; out.c = Math.cos(yaw); out.s = Math.sin(yaw);
  return out;
}

// eixos de um OBB: u = (c, -s) (largura), v = (s, c) (frente)
function projR(o, nx, nz) { return o.hx * Math.abs(o.c * nx - o.s * nz) + o.hz * Math.abs(o.s * nx + o.c * nz); }

/** SAT entre dois OBB. Retorna { depth, nx, nz } (normal de A para B) ou null. */
export function obbOverlap(a, b) {
  const dx = b.x - a.x, dz = b.z - a.z;
  let best = Infinity, bx = 0, bz = 0;
  const axes = [[a.c, -a.s], [a.s, a.c], [b.c, -b.s], [b.s, b.c]];
  for (const [nx, nz] of axes) {
    const d = dx * nx + dz * nz;
    const o = projR(a, nx, nz) + projR(b, nx, nz) - Math.abs(d);
    if (o <= 0) return null;
    if (o < best) { best = o; const sg = d >= 0 ? 1 : -1; bx = nx * sg; bz = nz * sg; }
  }
  return { depth: best, nx: bx, nz: bz };
}

/** OBB × círculo. Normal do OBB para o círculo. */
export function obbCircle(a, cx, cz, r) {
  const dx = cx - a.x, dz = cz - a.z;
  const lx = dx * a.c - dz * a.s, lz = dx * a.s + dz * a.c;       // coordenadas locais (u, v)
  const qx = Math.max(-a.hx, Math.min(a.hx, lx)), qz = Math.max(-a.hz, Math.min(a.hz, lz));
  let ex = lx - qx, ez = lz - qz;
  let d = Math.hypot(ex, ez), depth;
  if (d > 1e-6) {
    if (d >= r) return null;
    depth = r - d; ex /= d; ez /= d;
  } else {
    // centro dentro do retângulo: sai pela face mais próxima
    const px = a.hx - Math.abs(lx), pz = a.hz - Math.abs(lz);
    if (px < pz) { ex = Math.sign(lx) || 1; ez = 0; depth = r + px; } else { ex = 0; ez = Math.sign(lz) || 1; depth = r + pz; }
  }
  // de volta ao mundo: n = ex*u + ez*v
  return { depth, nx: ex * a.c + ez * a.s, nz: -ex * a.s + ez * a.c };
}

/** Ponto dentro do OBB (com folga)? */
export function obbContains(a, x, z, pad = 0) {
  const dx = x - a.x, dz = z - a.z;
  const lx = dx * a.c - dz * a.s, lz = dx * a.s + dz * a.c;
  return Math.abs(lx) <= a.hx + pad && Math.abs(lz) <= a.hz + pad;
}

/** Interseção raio 3D × caixa do veículo (no referencial dele, só yaw). Retorna distância ou -1. */
export function rayVehicleBox(o, d, v, maxDist) {
  const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
  // mundo -> local: rotação inversa em Y
  const ox = o.x - v.x, oz = o.z - v.z;
  const lox = ox * c - oz * s, loz = ox * s + oz * c, loy = o.y - v.y;
  const ldx = d.x * c - d.z * s, ldz = d.x * s + d.z * c, ldy = d.y;
  const T = v.T;
  const lo = [-T.W / 2, 0.1, -T.L / 2], hi = [T.W / 2, T.H, T.L / 2];
  const O = [lox, loy, loz], D = [ldx, ldy, ldz];
  let t0 = 0, t1 = maxDist;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(D[k]) < 1e-9) { if (O[k] < lo[k] || O[k] > hi[k]) return -1; continue; }
    let a = (lo[k] - O[k]) / D[k], b = (hi[k] - O[k]) / D[k];
    if (a > b) { const t = a; a = b; b = t; }
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    if (t0 > t1) return -1;
  }
  return t0;
}
