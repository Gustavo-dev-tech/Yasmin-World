import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// =============================================================================
// VehicleModels — modelos procedurais "placeholder" (sedã, hatch, SUV, esportivo,
// caminhão baú, ônibus e moto) prontos para INSTANCING.
// -----------------------------------------------------------------------------
// Cada tipo vira poucas geometrias (pintura, vidros, acabamento com cor por vértice,
// roda, faróis, lanternas). Todos os veículos de um tipo são desenhados com UMA
// InstancedMesh por parte (≈6 draw calls por tipo, não importa quantos carros).
// As portas da frente fazem parte da pintura/vidro: cada vértice de porta carrega o
// atributo aDoor = (lado, xDobradiça, zDobradiça) e o shader gira a porta em torno da
// dobradiça com o ângulo por instância (iDoor = esquerda, direita). Assim a porta abre
// sem malha extra. Espaço local: +Z frente, +X esquerda (motorista), +Y cima, chão em y=0.
// =============================================================================

const tm = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(
  new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(sx, sy, sz));

class Bag {
  constructor({ colors = false, doors = false } = {}) { this.colors = colors; this.doors = doors; this.list = []; }

  add(geo, { m = null, color = 0xffffff, door = null } = {}) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    if (m) g.applyMatrix4(m);
    if (!g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.position.count;
    if (this.colors) {
      const c = new THREE.Color(color), a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
      g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    }
    if (this.doors) {
      const a = new Float32Array(n * 3);
      if (door) for (let i = 0; i < n; i++) { a[i * 3] = door.side; a[i * 3 + 1] = door.hx; a[i * 3 + 2] = door.hz; }
      g.setAttribute('aDoor', new THREE.BufferAttribute(a, 3));
    }
    this.list.push(g);
    return this;
  }

  build() {
    if (!this.list.length) return null;
    const g = mergeGeometries(this.list, false);
    g.computeBoundingSphere();
    this.list.length = 0;
    return g;
  }
}

// ------------------------------------------------------------------ primitivas
const box = (w, h, d, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => new THREE.BoxGeometry(w, h, d).applyMatrix4(tm(x, y, z, rx, ry, rz));

/** Polígono no plano (z, y) extrudado entre x0 e x1 (bevel arredonda as quinas). */
export function prism(poly, x0, x1, bevel = 0) {
  const shape = new THREE.Shape(poly.map(([z, y]) => new THREE.Vector2(z, y)));
  const depth = Math.max(0.002, (x1 - x0) - 2 * bevel);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: bevel > 0 ? 2 : 0, curveSegments: 1,
  });
  g.applyMatrix4(new THREE.Matrix4().makeRotationY(-Math.PI / 2)); // (sx, sy, sz) -> (-sz, sy, sx)
  g.translate(x1 - bevel, 0, 0);
  return g;
}

/** Quadrilátero (vidros). Pontos [x, y, z]. */
function quad(a, b, c, d) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...d], 3));
  g.computeVertexNormals();
  return g;
}

/** Barra (pilar, guidão, garfo) entre dois pontos. */
function beam(a, b, w, t = w) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
  const len = Math.max(0.001, A.distanceTo(B));
  const g = new THREE.BoxGeometry(w, t, len);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), B.clone().sub(A).normalize());
  return g.applyMatrix4(new THREE.Matrix4().compose(A.clone().add(B).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
}

const cylX = (r, w, x, y, z, seg = 14) => new THREE.CylinderGeometry(r, r, w, seg).applyMatrix4(tm(x, y, z, 0, 0, Math.PI / 2));
const cylZ = (r, len, x, y, z, seg = 10) => new THREE.CylinderGeometry(r, r, len, seg).applyMatrix4(tm(x, y, z, Math.PI / 2, 0, 0));

/** Recorte de polígono (z, y) por faixa de um eixo (Sutherland–Hodgman). axis 0 = z, 1 = y. */
export function clipAxis(poly, axis, lo, hi) {
  const run = (pts, keep, at) => {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const A = pts[i], B = pts[(i + 1) % pts.length];
      const ka = keep(A), kb = keep(B);
      if (ka) out.push(A);
      if (ka !== kb) out.push(at(A, B));
    }
    return out;
  };
  const at = (v) => (A, B) => {
    const t = (v - A[axis]) / (B[axis] - A[axis]);
    const p = [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t];
    p[axis] = v;
    return p;
  };
  let r = poly;
  if (lo > -Infinity) r = run(r, (p) => p[axis] >= lo - 1e-9, at(lo));
  if (hi < Infinity && r.length) r = run(r, (p) => p[axis] <= hi + 1e-9, at(hi));
  return r;
}
const clipZ = (poly, lo, hi) => clipAxis(poly, 0, lo, hi);
const clipY = (poly, lo, hi) => clipAxis(poly, 1, lo, hi);

/** Pontos do arco da caixa de roda (passa por cima da roda). */
function archPts(zc, cy, R, yb, n = 10) {
  const dz = Math.sqrt(Math.max(0.0001, R * R - (yb - cy) ** 2));
  const aL = Math.atan2(yb - cy, -dz) + Math.PI * 2, aR = Math.atan2(yb - cy, dz);
  const out = [];
  for (let i = 0; i <= n; i++) { const a = aL + (aR - aL) * (i / n); out.push([zc + Math.cos(a) * R, cy + Math.sin(a) * R]); }
  return out;
}

// --------------------------------------------------------------------- cores
const COL = {
  interior: 0x2a2a2e, seat: 0x3b3b40, seatAlt: 0x5a4636, dash: 0x1c1c1f, black: 0x121214, plastic: 0x2b2b2d,
  chrome: 0xc4c9ce, plate: 0xdcdcd2, under: 0x161616, white: 0xefefeb, rubber: 0x0f0f10,
  head: 0xfff4dc, amber: 0xffa21f, tail: 0xff2020, sign: 0xffb21a,
};

// =============================================================================
// Roda (lado ESQUERDO: aro virado para +X). Do lado direito ela é girada 180° no eixo Y.
// =============================================================================
function buildWheel(r, w, bike = false) {
  const b = new Bag({ colors: true });
  b.add(cylX(r, w, 0, 0, 0, 20), { color: COL.rubber });
  b.add(cylX(r * 0.86, w * 1.02, 0, 0, 0, 20), { color: 0x1d1d1f });
  b.add(cylX(r * (bike ? 0.7 : 0.64), w * 0.42, w * 0.32, 0, 0, 16), { color: COL.chrome });
  b.add(cylX(r * 0.18, w * 0.5, w * 0.38, 0, 0, 10), { color: 0x6f7378 });
  const spokes = bike ? 6 : 5;
  for (let k = 0; k < spokes; k++) b.add(box(0.02, r * 1.2, bike ? 0.025 : 0.055, w * 0.44, 0, 0, (k / spokes) * Math.PI, 0, 0), { color: 0xa9aeb3 });
  return b.build();
}

// =============================================================================
// Carros (sedã, hatch, SUV, esportivo): perfil lateral com caixas de roda, extrudado.
// =============================================================================
const CAR_STYLE = {
  sedan: { hood: 0.78, belt: 0.95, beltR: 0.98, zA: 0.92, zRF: 0.08, zRR: -0.95, zC: -1.55, trunk: 0.97, zB: -0.1, zDF: 0.9, zDR: -1.0, tumble: 0.1 },
  hatch: { hood: 0.8, belt: 0.97, beltR: 1.0, zA: 0.72, zRF: -0.08, zRR: -1.52, zC: -1.86, trunk: null, zB: -0.2, zDF: 0.7, zDR: -1.1, tumble: 0.1 },
  suv: { hood: 1.0, belt: 1.15, beltR: 1.17, zA: 1.0, zRF: 0.42, zRR: -2.08, zC: -2.3, trunk: null, zB: -0.15, zDF: 0.98, zDR: -1.25, tumble: 0.07 },
  sport: { hood: 0.66, belt: 0.82, beltR: 0.86, zA: 0.62, zRF: -0.22, zRR: -0.85, zC: -1.6, trunk: 0.86, zB: -0.68, zDF: 0.6, zDR: null, tumble: 0.14 },
};

function carProfile(T, P) {
  const { L, wheelbase: wb, wheelR: r, clearance: yb } = T;
  const R = r + 0.065;
  const pts = [[-L / 2 + 0.12, yb + 0.02]];
  pts.push(...archPts(-wb / 2, r, R, yb));
  pts.push(...archPts(wb / 2, r, R, yb));
  pts.push([L / 2 - 0.1, yb + 0.02], [L / 2, yb + 0.16], [L / 2 + 0.02, P.hood - 0.14], [L / 2 - 0.08, P.hood - 0.02], [L / 2 - 0.32, P.hood + 0.02]);
  pts.push([P.zA, P.belt], [P.zC, P.beltR]);
  if (P.trunk) pts.push([-L / 2 + 0.32, P.trunk], [-L / 2 + 0.04, P.trunk - 0.08]);
  else pts.push([-L / 2 + 0.05, P.beltR - 0.03]);
  pts.push([-L / 2, yb + 0.22]);
  return pts;
}

function buildCar(T) {
  const P = CAR_STYLE[T.style] || CAR_STYLE.sedan;
  const { L, W, H, clearance: yb } = T;
  const paint = new Bag({ doors: true }), glass = new Bag({ doors: true }), trim = new Bag({ colors: true });
  const head = new Bag({ colors: true }), tail = new Bag({ colors: true });
  const prof = carProfile(T, P);
  const dT = 0.07;              // espessura da porta
  const hw = W / 2;
  const doorL = { side: 1, hx: hw - dT / 2, hz: P.zDF }, doorR = { side: -1, hx: -(hw - dT / 2), hz: P.zDF };

  // ---- carroceria: frente e traseira inteiras; portas da frente separadas; "banheira" atrás das portas
  paint.add(prism(clipZ(prof, P.zDF, Infinity), -hw, hw, 0.03));
  paint.add(prism(clipZ(prof, -Infinity, P.zB), -hw, hw, 0.03));
  const doorPoly = clipZ(prof, P.zB + 0.012, P.zDF - 0.012);
  paint.add(prism(doorPoly, hw - dT, hw, 0.012), { door: doorL });
  paint.add(prism(doorPoly, -hw, -hw + dT, 0.012), { door: doorR });
  trim.add(prism(clipZ(prof, P.zB, P.zDF), -hw + dT + 0.004, hw - dT - 0.004), { color: COL.interior });
  if (P.zDR !== null) for (const s of [1, -1]) trim.add(box(0.012, P.belt - yb - 0.16, 0.012, s * (hw + 0.028), (P.belt + yb + 0.08) / 2, P.zDR), { color: COL.black });

  // ---- cabine (vidros, teto, colunas)
  const xb = hw - 0.04, xr = hw - P.tumble, Hr = H;
  const xAt = (y) => xb + (xr - xb) * Math.min(1, Math.max(0, (y - P.belt) / (Hr - P.belt)));
  glass.add(quad([-xb + 0.02, P.belt + 0.01, P.zA], [xb - 0.02, P.belt + 0.01, P.zA], [xr - 0.05, Hr - 0.02, P.zRF], [-xr + 0.05, Hr - 0.02, P.zRF]));
  glass.add(quad([xb - 0.02, P.beltR + 0.01, P.zC], [-xb + 0.02, P.beltR + 0.01, P.zC], [-xr + 0.05, Hr - 0.02, P.zRR], [xr - 0.05, Hr - 0.02, P.zRR]));
  paint.add(prism([[P.zRF + 0.04, Hr - 0.045], [P.zRF, Hr], [P.zRR, Hr], [P.zRR - 0.04, Hr - 0.045]], -xr, xr, 0.015));
  for (const s of [1, -1]) {
    paint.add(beam([s * (xb - 0.01), P.belt, P.zA], [s * (xr - 0.01), Hr - 0.01, P.zRF], 0.075, 0.05));
    paint.add(beam([s * (xb - 0.01), P.beltR, P.zC], [s * (xr - 0.01), Hr - 0.01, P.zRR], 0.11, 0.05));
    trim.add(beam([s * (xb - 0.01), P.belt, P.zB], [s * (xr - 0.01), Hr - 0.01, P.zB], 0.085, 0.04), { color: COL.black });
    // janela da porta (gira com a porta) + moldura
    const door = s > 0 ? doorL : doorR;
    const yTop = Hr - 0.045, z0 = Math.min(P.zA - 0.05, P.zDF - 0.03);
    const fz = P.zRF + (z0 - P.zRF) * 0.08;
    glass.add(quad([s * xAt(P.belt), P.belt + 0.02, z0], [s * xAt(yTop), yTop, fz], [s * xAt(yTop), yTop, P.zB + 0.05], [s * xAt(P.belt), P.belt + 0.02, P.zB + 0.05]), { door });
    paint.add(beam([s * xAt(yTop), yTop + 0.012, fz], [s * xAt(yTop), yTop + 0.012, P.zB + 0.035], 0.035, 0.03), { door });
    paint.add(beam([s * xAt(P.belt), P.belt, P.zB + 0.035], [s * xAt(yTop), yTop, P.zB + 0.035], 0.04, 0.035), { door });
    // espelho e maçaneta (na porta)
    paint.add(box(0.1, 0.085, 0.16, s * (hw + 0.07), P.belt + 0.07, z0 - 0.1), { door });
    paint.add(box(0.03, 0.035, 0.16, s * (hw + 0.012), P.belt - 0.13, P.zB + 0.24), { door });
    // vidro lateral traseiro (fixo)
    glass.add(quad([s * xAt(P.belt), P.belt + 0.02, P.zB - 0.05], [s * xAt(yTop), yTop, P.zB - 0.05], [s * xAt(yTop), yTop, P.zRR + 0.04], [s * xAt(P.beltR), P.beltR + 0.02, P.zC + 0.07]));
  }

  // ---- interior (visto pelos vidros e com a porta aberta)
  const [sx, sy, sz] = T.seat;
  for (const x of [sx, -sx]) {
    trim.add(box(0.5, 0.13, 0.52, x, sy - 0.12, sz + 0.06), { color: COL.seat });
    trim.add(box(0.5, 0.62, 0.12, x, sy + 0.2, sz - 0.24, -0.2), { color: COL.seat });
    trim.add(box(0.26, 0.17, 0.1, x, sy + 0.6, sz - 0.32, -0.15), { color: COL.seat });
  }
  if (T.style !== 'sport') {
    trim.add(box(W - 0.42, 0.13, 0.48, 0, sy - 0.1, sz - 0.88), { color: COL.seat });
    trim.add(box(W - 0.42, 0.55, 0.12, 0, sy + 0.18, sz - 1.12, -0.18), { color: COL.seat });
  }
  trim.add(box(W - 0.22, 0.2, 0.42, 0, P.belt - 0.08, P.zA - 0.28), { color: COL.dash });
  trim.add(box(0.2, 0.24, 0.62, 0, sy - 0.08, sz + 0.42), { color: COL.dash });
  const wc = [(T.hands[0][0] + T.hands[1][0]) / 2, (T.hands[0][1] + T.hands[1][1]) / 2, T.hands[0][2] + 0.02];
  trim.add(new THREE.TorusGeometry(0.17, 0.022, 6, 18).applyMatrix4(tm(wc[0], wc[1], wc[2], -0.42)), { color: COL.black });
  trim.add(beam([wc[0], wc[1] - 0.02, wc[2] + 0.02], [wc[0], P.belt - 0.12, P.zA - 0.3], 0.05), { color: COL.black });
  trim.add(box(W - 0.14, 0.05, L - 0.6, 0, yb + 0.03, 0), { color: COL.under });

  // ---- frente/traseira: grade, para-choques, placas
  trim.add(box(W * 0.46, 0.15, 0.03, 0, P.hood - 0.2, L / 2 + 0.012), { color: COL.black });
  trim.add(box(W - 0.06, 0.13, 0.1, 0, yb + 0.12, L / 2 - 0.01), { color: COL.plastic });
  trim.add(box(W - 0.06, 0.13, 0.1, 0, yb + 0.15, -L / 2 + 0.01), { color: COL.plastic });
  trim.add(box(0.42, 0.12, 0.02, 0, yb + 0.31, L / 2 + 0.03), { color: COL.plate });
  trim.add(box(0.42, 0.12, 0.02, 0, (P.trunk || P.beltR) - 0.42, -L / 2 - 0.012), { color: COL.plate });

  // ---- luzes
  for (const s of [1, -1]) {
    head.add(box(0.36, 0.1, 0.05, s * (hw - 0.26), P.hood - 0.1, L / 2 - 0.015), { color: COL.head });
    head.add(box(0.08, 0.06, 0.04, s * (hw - 0.06), P.hood - 0.12, L / 2 - 0.06), { color: COL.amber });
    if (P.trunk) tail.add(box(0.34, 0.11, 0.04, s * (hw - 0.23), P.trunk - 0.14, -L / 2 - 0.008), { color: COL.tail });
    else tail.add(box(0.12, 0.3, 0.04, s * (hw - 0.09), P.beltR - 0.17, -L / 2 - 0.01), { color: COL.tail });
  }

  const layout = carLayout(T, P);
  let siren = null;
  if (T.police) siren = policeKit(T, P, trim, layout);
  return finishModel(T, { paint, glass, trim, head, tail, siren }, layout);
}

// =============================================================================
// Viatura: faixas pretas com "POLÍCIA" nas laterais traseiras (partes fixas da lataria: as
// portas da frente giram no shader e as letras não), "190" na tampa do porta-malas, teto preto,
// giroflex no teto (2 lâmpadas: vermelha e azul, cada uma uma instância da malha "sirene") e
// para-choque de impulsão. Letras em "pixels" (caixas) no acabamento: nítidas e sem textura.
// =============================================================================
const GLYPHS = {
  P: ['1111.', '1...1', '1...1', '1111.', '1....', '1....', '1....'],
  O: ['.111.', '1...1', '1...1', '1...1', '1...1', '1...1', '.111.'],
  L: ['1....', '1....', '1....', '1....', '1....', '1....', '11111'],
  I: ['.111.', '..1..', '..1..', '..1..', '..1..', '..1..', '.111.'],
  C: ['.1111', '1....', '1....', '1....', '1....', '1....', '.1111'],
  A: ['.111.', '1...1', '1...1', '11111', '1...1', '1...1', '1...1'],
  1: ['..1..', '.11..', '..1..', '..1..', '..1..', '..1..', '.111.'],
  9: ['.111.', '1...1', '1...1', '.1111', '....1', '....1', '.111.'],
  0: ['.111.', '1...1', '1..11', '1.1.1', '11..1', '1...1', '.111.'],
};
const ACUTE = ['...1.', '..1..'];   // acento agudo do "Í" (2 linhas acima)

/**
 * Escreve um texto com letras de caixinhas. (u, v) = posição no plano do texto: u ao longo da
 * leitura, v para cima. place(u0, u1, v0, v1) devolve a geometria de um "pixel" corrido.
 */
export function pixelText(text, px, place) {
  const out = [];
  let col = 0;
  for (const ch of text) {
    const key = ch === 'Í' ? 'I' : ch;
    const g = GLYPHS[key];
    if (g) {
      const rows = ch === 'Í' ? [...ACUTE.map((r) => ({ r, row: -2 + ACUTE.indexOf(r) })), ...g.map((r, i) => ({ r, row: i }))] : g.map((r, i) => ({ r, row: i }));
      for (const { r, row } of rows) {
        // junta os pixels vizinhos da linha numa caixa só
        let start = -1;
        for (let c = 0; c <= r.length; c++) {
          const on = c < r.length && r[c] === '1';
          if (on && start < 0) start = c;
          if (!on && start >= 0) {
            out.push(place((col + start) * px, (col + c) * px, (6 - row) * px, (7 - row) * px));
            start = -1;
          }
        }
      }
    }
    col += 6;
  }
  out.width = (col - 1) * px;
  return out;
}

function policeKit(T, P, trim, layout) {
  const { L, W, H, clearance: yb } = T;
  const hw = W / 2;
  const BLK = 0x111318, WHT = 0xf4f5f2;
  // painel preto nas laterais traseiras (entre a porta e a caixa de roda traseira) + texto
  const z0 = -T.wheelbase / 2 + T.wheelR + 0.12, z1 = P.zB - 0.04;      // ~ -0.92 .. -0.14
  const y0 = yb + 0.16, y1 = P.belt - 0.06;
  const px = Math.min(0.02, (z1 - z0 - 0.06) / 41);                     // 7 letras de 5 + espaços
  for (const s of [1, -1]) {
    trim.add(box(0.008, y1 - y0, z1 - z0, s * (hw + 0.004), (y0 + y1) / 2, (z0 + z1) / 2), { color: BLK });
    // lado esquerdo (+x) lê de trás para a frente olhando de fora: u cresce para -z
    const vMid = (y0 + y1) / 2 - 3.5 * px;
    const text = pixelText('POLÍCIA', px, (u0, u1, v0, v1) => {
      const za = s > 0 ? z1 - 0.03 - u1 : z0 + 0.03 + u0, zb = s > 0 ? z1 - 0.03 - u0 : z0 + 0.03 + u1;
      return box(0.006, v1 - v0, zb - za, s * (hw + 0.011), vMid + (v0 + v1) / 2, (za + zb) / 2);
    });
    for (const g of text) trim.add(g, { color: WHT });
  }
  // "190" na traseira (acima da placa), centralizado. Olhando de trás, a leitura vai para -x.
  const yT = (P.trunk || P.beltR) - 0.29, pxT = 0.016, wT = (3 * 6 - 1) * pxT;
  for (const g of pixelText('190', pxT, (u0, u1, v0, v1) => box(u1 - u0, v1 - v0, 0.006, wT / 2 - (u0 + u1) / 2, yT + (v0 + v1) / 2, -L / 2 - 0.024))) {
    trim.add(g, { color: BLK });
  }
  // teto preto e giroflex
  const zR = (P.zRF + P.zRR) / 2, rw = hw - P.tumble - 0.06;
  trim.add(box(rw * 2, 0.012, (P.zRF - P.zRR) - 0.1, 0, H + 0.006, zR), { color: BLK });
  trim.add(box(1.16, 0.07, 0.26, 0, H + 0.045, zR), { color: 0x22252b });               // base da barra
  trim.add(box(0.18, 0.1, 0.27, 0, H + 0.1, zR), { color: 0xd8dade });                  // centro (alto-falante)
  for (const s of [1, -1]) trim.add(box(0.05, 0.05, 0.05, s * 0.5, H + 0.02, zR + 0.11), { color: 0x22252b });
  // para-choque de impulsão (quebra-mato) na frente
  for (const s of [1, -1]) {
    trim.add(box(0.05, 0.42, 0.05, s * 0.36, yb + 0.33, L / 2 + 0.12), { color: BLK });
    trim.add(box(0.05, 0.05, 0.16, s * 0.36, yb + 0.2, L / 2 + 0.05), { color: BLK });
  }
  trim.add(box(0.82, 0.05, 0.05, 0, yb + 0.52, L / 2 + 0.12), { color: BLK });
  trim.add(box(0.82, 0.05, 0.05, 0, yb + 0.3, L / 2 + 0.12), { color: BLK });
  // antena
  trim.add(box(0.012, 0.42, 0.012, -0.3, H + 0.2, P.zRR + 0.05), { color: BLK });
  // giroflex: 1 lâmpada (geometria), 2 instâncias por viatura (esquerda vermelha, direita azul)
  layout.sirens = [
    { x: 0.31, y: H + 0.105, z: zR, color: [1, 0.06, 0.04] },
    { x: -0.31, y: H + 0.105, z: zR, color: [0.12, 0.3, 1] },
  ];
  const lamp = new Bag({ colors: true });
  lamp.add(box(0.42, 0.085, 0.22, 0, 0, 0), { color: 0xffffff });
  return lamp;
}

function carLayout(T, P) {
  const wb = T.wheelbase, tr = T.track / 2, r = T.wheelR;
  return {
    wheels: [[tr, r, wb / 2, true], [-tr, r, wb / 2, true], [tr, r, -wb / 2, false], [-tr, r, -wb / 2, false]]
      .map(([x, y, z, steer]) => ({ x, y, z, r, steer, right: x < 0 })),
    style: P,
  };
}

// =============================================================================
// Caminhão baú (cabine avançada)
// =============================================================================
function buildTruck(T) {
  const { L, W, H } = T;
  const hw = W / 2, dT = 0.08;
  const paint = new Bag({ doors: true }), glass = new Bag({ doors: true }), trim = new Bag({ colors: true });
  const head = new Bag({ colors: true }), tail = new Bag({ colors: true });
  const zCabR = L / 2 - 2.25, zDF = L / 2 - 0.6, zDB = L / 2 - 1.72, cabTop = 2.75, winBot = 1.68;
  const prof = [[zCabR, 0.62], [L / 2 - 0.08, 0.62], [L / 2, 0.74], [L / 2 + 0.02, 1.45], [L / 2 - 0.12, 1.62],
    [L / 2 - 0.3, 2.6], [L / 2 - 0.52, cabTop], [zCabR, cabTop]];
  const doorL = { side: 1, hx: hw - dT / 2, hz: zDF }, doorR = { side: -1, hx: -(hw - dT / 2), hz: zDF };
  paint.add(prism(clipZ(prof, zDF, Infinity), -hw, hw, 0.04));
  paint.add(prism(clipZ(prof, -Infinity, zDB), -hw, hw, 0.04));
  paint.add(prism(clipY(clipZ(prof, zDB, zDF), cabTop - 0.12, Infinity), -hw, hw, 0.02));
  const doorPoly = [[zDB + 0.015, 0.66], [zDF - 0.015, 0.66], [zDF - 0.015, winBot], [zDB + 0.015, winBot]];
  paint.add(prism(doorPoly, hw - dT, hw, 0.012), { door: doorL });
  paint.add(prism(doorPoly, -hw, -hw + dT, 0.012), { door: doorR });
  trim.add(prism(clipY(clipZ(prof, zDB, zDF), 0, cabTop - 0.12), -hw + dT + 0.004, hw - dT - 0.004), { color: COL.interior });
  for (const s of [1, -1]) {
    const door = s > 0 ? doorL : doorR, x = s * (hw - dT / 2);
    glass.add(quad([x, winBot + 0.02, zDF - 0.08], [x, cabTop - 0.16, zDF - 0.08], [x, cabTop - 0.16, zDB + 0.08], [x, winBot + 0.02, zDB + 0.08]), { door });
    paint.add(beam([x, cabTop - 0.14, zDF - 0.04], [x, cabTop - 0.14, zDB + 0.04], dT, 0.05), { door });
    paint.add(beam([x, winBot, zDB + 0.045], [x, cabTop - 0.14, zDB + 0.045], dT, 0.06), { door });
    paint.add(beam([x, winBot, zDF - 0.045], [x, cabTop - 0.14, zDF - 0.045], dT, 0.06), { door });
    trim.add(box(0.05, 0.3, 0.2, s * (hw + 0.12), 2.0, zDF + 0.08), { color: COL.black });                 // espelho
    trim.add(box(0.35, 0.07, 0.3, s * (hw - 0.28), 0.48, zDB + 0.25), { color: COL.plastic });              // degrau
  }
  glass.add(quad([-hw + 0.12, 1.68, L / 2 - 0.13], [hw - 0.12, 1.68, L / 2 - 0.13], [hw - 0.14, 2.58, L / 2 - 0.31], [-hw + 0.14, 2.58, L / 2 - 0.31]));
  // baú, chassi, para-lamas
  const boxLen = L - 2.42, boxZ = -L / 2 + boxLen / 2;
  trim.add(box(W, H - 0.98, boxLen, 0, 0.98 + (H - 0.98) / 2, boxZ), { color: COL.white });
  trim.add(box(W + 0.012, 0.28, boxLen - 0.1, 0, 1.45, boxZ), { color: 0x1f4e8c });
  trim.add(box(W + 0.014, 0.06, boxLen - 0.1, 0, 1.68, boxZ), { color: 0xd4a017 });
  trim.add(box(1.05, 0.28, L - 0.7, 0, 0.66, -0.15), { color: COL.under });
  trim.add(cylZ(0.24, 1.0, hw - 0.42, 0.62, zCabR - 0.4), { color: COL.chrome });
  for (const s of [1, -1]) trim.add(box(0.5, 0.05, 1.5, s * (T.track / 2), T.wheelR * 2 + 0.12, -T.wheelbase / 2), { color: COL.black });
  trim.add(box(W - 0.1, 0.18, 0.12, 0, 0.5, L / 2 - 0.02), { color: COL.plastic });
  trim.add(box(W * 0.55, 0.32, 0.03, 0, 1.12, L / 2 + 0.02), { color: COL.black });
  trim.add(box(W - 0.2, 0.15, 0.1, 0, 0.62, -L / 2 + 0.02), { color: COL.plastic });
  trim.add(box(0.42, 0.12, 0.02, 0, 0.82, -L / 2 - 0.005), { color: COL.plate });
  // interior
  const [sx, sy, sz] = T.seat;
  for (const x of [sx, -sx]) {
    trim.add(box(0.52, 0.14, 0.5, x, sy - 0.12, sz + 0.05), { color: COL.seat });
    trim.add(box(0.52, 0.66, 0.12, x, sy + 0.22, sz - 0.24, -0.12), { color: COL.seat });
  }
  trim.add(box(W - 0.3, 0.3, 0.4, 0, 1.55, L / 2 - 0.35), { color: COL.dash });
  const wc = [(T.hands[0][0] + T.hands[1][0]) / 2, (T.hands[0][1] + T.hands[1][1]) / 2, T.hands[0][2] + 0.02];
  trim.add(new THREE.TorusGeometry(0.21, 0.025, 6, 18).applyMatrix4(tm(wc[0], wc[1], wc[2], -0.95)), { color: COL.black });
  for (const s of [1, -1]) {
    head.add(box(0.34, 0.16, 0.05, s * (hw - 0.3), 0.98, L / 2 + 0.01), { color: COL.head });
    head.add(box(0.1, 0.1, 0.05, s * (hw - 0.07), 0.98, L / 2 - 0.02), { color: COL.amber });
    tail.add(box(0.26, 0.12, 0.04, s * (hw - 0.25), 0.82, -L / 2 - 0.01), { color: COL.tail });
  }
  const wb = T.wheelbase, r = T.wheelR, tr = T.track / 2;
  const wheels = [[tr, wb / 2, true], [-tr, wb / 2, true], [tr + 0.17, -wb / 2, false], [tr - 0.17, -wb / 2, false], [-tr - 0.17, -wb / 2, false], [-tr + 0.17, -wb / 2, false]]
    .map(([x, z, steer]) => ({ x, y: r, z, r, steer, right: x < 0 }));
  return finishModel(T, { paint, glass, trim, head, tail }, { wheels });
}

// =============================================================================
// Ônibus urbano (porta dianteira à DIREITA, como no Brasil)
// =============================================================================
function buildBus(T) {
  const { L, W, H } = T;
  const hw = W / 2, dT = 0.08;
  const paint = new Bag({ doors: true }), glass = new Bag({ doors: true }), trim = new Bag({ colors: true });
  const head = new Bag({ colors: true }), tail = new Bag({ colors: true });
  const prof = [[-L / 2, 0.36], [L / 2 - 0.1, 0.36], [L / 2 + 0.02, 0.6], [L / 2 + 0.04, 1.0], [L / 2 - 0.02, 2.95], [L / 2 - 0.25, H], [-L / 2 + 0.15, H], [-L / 2, H - 0.15]];
  const zDF = L / 2 - 0.42, zDB = L / 2 - 1.55, topDoor = 2.62;
  const doorR = { side: -1, hx: -(hw - dT / 2), hz: zDF };
  paint.add(prism(clipZ(prof, -Infinity, zDB), -hw, hw, 0.05));
  paint.add(prism(clipZ(prof, zDF, Infinity), -hw, hw, 0.05));
  paint.add(prism(clipY(clipZ(prof, zDB, zDF), topDoor, Infinity), -hw, hw, 0.02));
  paint.add(prism(clipY(clipZ(prof, zDB, zDF), 0, topDoor), -hw + dT, hw, 0.02));
  // porta (vidro grande + painel inferior), dobradiça na frente
  const xd = -(hw - dT / 2);
  paint.add(prism([[zDB + 0.02, 0.42], [zDF - 0.02, 0.42], [zDF - 0.02, 1.0], [zDB + 0.02, 1.0]], -hw, -hw + dT, 0.01), { door: doorR });
  glass.add(quad([xd, 1.0, zDF - 0.06], [xd, topDoor - 0.06, zDF - 0.06], [xd, topDoor - 0.06, zDB + 0.06], [xd, 1.0, zDB + 0.06]), { door: doorR });
  for (const z of [zDF - 0.04, zDB + 0.04, (zDF + zDB) / 2]) paint.add(beam([xd, 0.42, z], [xd, topDoor - 0.03, z], dT, 0.06), { door: doorR });
  paint.add(beam([xd, topDoor - 0.04, zDF - 0.03], [xd, topDoor - 0.04, zDB + 0.03], dT, 0.06), { door: doorR });
  // janelas laterais, pilares, faixa branca
  for (const s of [1, -1]) {
    const x = s * (hw + 0.006), zEnd = s > 0 ? L / 2 - 0.8 : zDB - 0.12;
    glass.add(quad([x, 1.28, -L / 2 + 0.5], [x, 1.28, zEnd], [x, 2.58, zEnd], [x, 2.58, -L / 2 + 0.5]));
    for (let z = -L / 2 + 0.5; z <= zEnd + 0.01; z += (zEnd - (-L / 2 + 0.5)) / 8) trim.add(box(0.02, 1.32, 0.09, s * (hw + 0.012), 1.93, z), { color: COL.black });
    trim.add(box(0.016, 0.12, L - 0.4, s * (hw + 0.009), 0.98, 0), { color: COL.white });
    trim.add(box(0.06, 0.34, 0.12, s * (hw + 0.2), 2.45, L / 2 - 0.05), { color: COL.black });
  }
  glass.add(quad([-hw + 0.1, 1.05, L / 2 + 0.055], [hw - 0.1, 1.05, L / 2 + 0.055], [hw - 0.1, 2.82, L / 2 + 0.005], [-hw + 0.1, 2.82, L / 2 + 0.005]));
  glass.add(quad([hw - 0.25, 1.75, -L / 2 - 0.01], [-hw + 0.25, 1.75, -L / 2 - 0.01], [-hw + 0.25, 2.7, -L / 2 - 0.01], [hw - 0.25, 2.7, -L / 2 - 0.01]));
  trim.add(box(1.7, 0.26, 2.6, 0, H + 0.13, -1.6), { color: 0xcfd2d4 });
  trim.add(box(W - 0.05, 0.22, 0.12, 0, 0.45, L / 2 + 0.02), { color: COL.plastic });
  trim.add(box(W - 0.05, 0.22, 0.12, 0, 0.45, -L / 2 - 0.02), { color: COL.plastic });
  trim.add(box(W - 0.2, 0.06, L - 0.6, 0, 0.36, 0), { color: COL.under });
  trim.add(box(0.42, 0.12, 0.02, 0, 0.75, -L / 2 - 0.03), { color: COL.plate });
  // bancos
  for (let z = -L / 2 + 1.0; z < zDB - 0.6; z += 0.86) {
    for (const s of [1, -1]) {
      trim.add(box(0.9, 0.12, 0.42, s * 0.66, 0.78, z), { color: 0x2f4f7f });
      trim.add(box(0.9, 0.5, 0.08, s * 0.66, 1.08, z - 0.22, -0.1), { color: 0x2f4f7f });
    }
  }
  const [sx, sy, sz] = T.seat;
  trim.add(box(0.5, 0.14, 0.5, sx, sy - 0.12, sz + 0.04), { color: COL.seat });
  trim.add(box(0.5, 0.66, 0.12, sx, sy + 0.22, sz - 0.24, -0.12), { color: COL.seat });
  trim.add(box(W - 0.3, 0.32, 0.45, 0, 1.4, L / 2 - 0.32), { color: COL.dash });
  const wc = [(T.hands[0][0] + T.hands[1][0]) / 2, (T.hands[0][1] + T.hands[1][1]) / 2, T.hands[0][2] + 0.02];
  trim.add(new THREE.TorusGeometry(0.23, 0.025, 6, 18).applyMatrix4(tm(wc[0], wc[1], wc[2], -1.05)), { color: COL.black });
  head.add(box(W - 0.7, 0.22, 0.03, 0, 2.96, L / 2 - 0.01), { color: COL.sign });
  for (const s of [1, -1]) {
    head.add(box(0.3, 0.14, 0.05, s * (hw - 0.3), 0.72, L / 2 + 0.04), { color: COL.head });
    tail.add(box(0.2, 0.32, 0.04, s * (hw - 0.18), 0.95, -L / 2 - 0.035), { color: COL.tail });
  }
  const wb = T.wheelbase, r = T.wheelR, tr = T.track / 2;
  const wheels = [[tr, wb / 2, true], [-tr, wb / 2, true], [tr + 0.17, -wb / 2, false], [tr - 0.17, -wb / 2, false], [-tr - 0.17, -wb / 2, false], [-tr + 0.17, -wb / 2, false]]
    .map(([x, z, steer]) => ({ x, y: r, z, r, steer, right: x < 0 }));
  return finishModel(T, { paint, glass, trim, head, tail }, { wheels });
}

// =============================================================================
// Moto (naked 160 cc)
// =============================================================================
function buildBike(T) {
  const r = T.wheelR, zf = T.wheelbase / 2, zr = -T.wheelbase / 2;
  const paint = new Bag({ doors: true }), trim = new Bag({ colors: true });
  const head = new Bag({ colors: true }), tail = new Bag({ colors: true });
  const frame = 0x2b2b2e;
  trim.add(beam([0, 0.98, 0.5], [0, 0.46, -0.14], 0.05), { color: frame });
  trim.add(beam([0, 0.98, 0.5], [0, 0.86, -0.36], 0.045), { color: frame });
  trim.add(beam([0, 0.86, -0.36], [0, 0.82, -0.82], 0.04), { color: frame });
  trim.add(beam([0, 0.98, 0.5], [0, 0.36, 0.16], 0.045), { color: frame });
  for (const s of [1, -1]) {
    trim.add(beam([s * 0.08, 1.02, 0.52], [s * 0.08, r, zf], 0.04), { color: COL.chrome });
    trim.add(beam([s * 0.09, 0.46, -0.14], [s * 0.09, r, zr], 0.04, 0.06), { color: frame });
    trim.add(beam([s * 0.09, 0.82, -0.6], [s * 0.09, r + 0.05, zr + 0.05], 0.035), { color: 0xb52a2a });
  }
  trim.add(box(0.3, 0.32, 0.42, 0, 0.47, 0.06), { color: 0x3a3a3c });
  trim.add(box(0.26, 0.14, 0.2, 0, 0.7, 0.14), { color: COL.chrome });
  trim.add(beam([-0.14, 0.34, 0.12], [-0.17, 0.46, -0.72], 0.06), { color: COL.chrome });
  trim.add(box(0.1, 0.12, 0.32, -0.17, 0.5, -0.78), { color: 0x8d9196 });
  trim.add(prism([[-0.14, 0.88], [-0.2, 0.94], [-0.72, 0.92], [-0.82, 0.86], [-0.74, 0.84], [-0.18, 0.84]], -0.13, 0.13, 0.02), { color: COL.black });
  trim.add(beam([-0.34, 1.05, 0.46], [0.34, 1.05, 0.46], 0.03), { color: COL.black });
  for (const s of [1, -1]) {
    trim.add(beam([s * 0.27, 1.05, 0.46], [s * 0.36, 1.05, 0.46], 0.045), { color: COL.rubber });
    trim.add(beam([s * 0.2, 1.06, 0.47], [s * 0.26, 1.28, 0.42], 0.015), { color: COL.black });
    trim.add(box(0.1, 0.06, 0.02, s * 0.28, 1.3, 0.42), { color: COL.black });
  }
  trim.add(box(0.2, 0.12, 0.02, 0, 0.78, -0.99, 0.3), { color: COL.plate });
  paint.add(prism([[0.46, 0.83], [0.52, 0.96], [0.14, 1.04], [-0.16, 0.95], [-0.22, 0.85]], -0.16, 0.16, 0.035));
  paint.add(box(0.26, 0.24, 0.14, 0, 1.03, 0.6, 0.25));
  paint.add(box(0.14, 0.03, 0.36, 0, r + 0.33, zf, -0.1));
  paint.add(box(0.17, 0.04, 0.42, 0, r + 0.42, zr - 0.12, 0.32));
  for (const s of [1, -1]) paint.add(box(0.03, 0.16, 0.32, s * 0.15, 0.8, -0.42));
  head.add(box(0.15, 0.11, 0.03, 0, 1.0, 0.68, 0.25), { color: COL.head });
  tail.add(box(0.12, 0.05, 0.03, 0, 0.9, -0.97, 0.3), { color: COL.tail });
  const wheels = [{ x: 0, y: r, z: zf, r, steer: true, right: false }, { x: 0, y: r, z: zr, r, steer: false, right: false }];
  return finishModel(T, { paint, glass: null, trim, head, tail }, { wheels });
}

// =============================================================================
// Helicóptero leve (Colibri): cabine com bolha de vidro, cone de cauda, deriva, esquis.
// Os rotores usam a InstancedMesh das "rodas": o principal gira no eixo Y e o de cauda
// (a mesma pá, em escala 0,17) gira no eixo X (VehicleRenderer: axis/rate/s).
// =============================================================================
function taper(a, b, r0, r1, seg = 10) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
  const g = new THREE.CylinderGeometry(r1, r0, Math.max(0.01, A.distanceTo(B)), seg);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
  return g.applyMatrix4(new THREE.Matrix4().compose(A.clone().add(B).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
}

function buildRotor(R) {
  const b = new Bag({ colors: true });
  b.add(new THREE.CylinderGeometry(0.2, 0.2, 0.18, 12), { color: 0x3a3d42 });
  b.add(box(R * 2 - 0.6, 0.04, 0.27), { color: 0x26282c });
  for (const s of [1, -1]) b.add(box(0.3, 0.045, 0.275, s * (R - 0.15), 0, 0), { color: 0xf2c94c });
  return b.build();
}

function buildHeli(T) {
  const paint = new Bag({ doors: true }), glass = new Bag({ doors: true });
  const trim = new Bag({ colors: true }), head = new Bag({ colors: true }), tail = new Bag({ colors: true });
  const dark = 0x2b2d31, metal = 0x8d9196;
  // fuselagem
  paint.add(prism([[1.0, 0.5], [3.6, 0.5], [4.25, 0.85], [4.4, 1.25], [1.0, 1.25]], -0.92, 0.92, 0.1));
  paint.add(prism([[0.6, 0.55], [1.0, 0.5], [1.0, 1.25], [2.3, 1.25], [2.3, 2.32], [1.1, 2.28], [0.6, 1.8]], -0.92, 0.92, 0.1));
  glass.add(prism([[2.3, 1.25], [4.4, 1.25], [4.0, 1.92], [3.1, 2.3], [2.3, 2.3]], -0.9, 0.9, 0.08));
  for (const s of [1, -1]) glass.add(quad([s * 0.935, 1.36, 1.3], [s * 0.935, 1.36, 2.2], [s * 0.935, 2.1, 2.2], [s * 0.935, 2.1, 1.3]));
  paint.add(box(1.1, 0.45, 1.9, 0, 2.5, 1.5));                                  // carenagem do motor
  paint.add(taper([0, 1.78, 0.75], [0, 2.02, -3.9], 0.24, 0.11));               // cone de cauda
  paint.add(prism([[-3.4, 1.95], [-4.0, 1.95], [-4.35, 3.0], [-3.95, 3.0]], -0.04, 0.04));   // deriva
  paint.add(prism([[-3.6, 1.95], [-4.0, 1.95], [-4.15, 1.4], [-3.92, 1.4]], -0.04, 0.04));
  paint.add(box(1.6, 0.05, 0.45, 0, 1.95, -3.1));                               // estabilizador
  // acabamento: esquis, suportes, mastro, escapamento, interior
  for (const s of [1, -1]) {
    trim.add(beam([s * 0.95, 0.07, 0.3], [s * 0.95, 0.07, 3.9], 0.07), { color: dark });
    trim.add(beam([s * 0.95, 0.07, 3.9], [s * 0.95, 0.25, 4.25], 0.07), { color: dark });
    for (const z of [1.25, 3.15]) trim.add(beam([s * 0.95, 0.07, z], [s * 0.62, 0.56, z + 0.05], 0.06), { color: metal });
  }
  trim.add(new THREE.CylinderGeometry(0.1, 0.13, 0.42, 10).translate(0, 2.86, 2.0), { color: metal });
  trim.add(cylZ(0.12, 0.5, 0, 2.5, 0.42), { color: 0x1d1d1f });
  trim.add(box(1.55, 0.06, 2.9, 0, 0.49, 2.4), { color: 0xf4f4f2 });          // barriga clara
  for (const s of [1, -1]) {
    trim.add(box(0.5, 0.12, 0.5, s * 0.42, 0.74, 2.78), { color: COL.seat });
    trim.add(box(0.5, 0.62, 0.1, s * 0.42, 1.06, 2.5, -0.12), { color: COL.seat });
  }
  trim.add(box(1.55, 0.32, 0.32, 0, 1.22, 3.88, 0.35), { color: COL.dash });
  trim.add(beam([0.42, 0.62, 3.3], [0.42, 0.98, 3.42], 0.035), { color: COL.black });
  trim.add(beam([0.78, 0.7, 2.9], [0.74, 0.95, 3.2], 0.035), { color: COL.black });
  // luzes: farol de pouso (frente) e faróis anticolisão (cauda e barriga)
  head.add(box(0.24, 0.12, 0.05, 0, 0.66, 4.18), { color: COL.head });
  tail.add(box(0.09, 0.09, 0.09, 0, 3.04, -4.17), { color: COL.tail });
  tail.add(box(0.12, 0.06, 0.12, 0, 0.44, 2.2), { color: COL.tail });
  const wheels = [
    { x: 0, y: T.mastY + 0.02, z: T.mastZ, r: T.rotorR, axis: 'y', rate: 1, s: 1 },
    { x: -0.14, y: 2.45, z: -4.05, r: 0.9, axis: 'x', rate: 2.6, s: 0.17 },
  ];
  const out = finishModel(T, { paint, glass, trim, head, tail }, { wheels });
  out.wheel = buildRotor(T.rotorR);
  return out;
}

function finishModel(T, bags, layout) {
  const out = {
    paint: bags.paint.build(), glass: bags.glass ? bags.glass.build() : null, trim: bags.trim.build(),
    head: bags.head.build(), tail: bags.tail.build(), wheel: buildWheel(T.wheelR, T.wheelW, T.kind === 'bike'),
    wheels: layout.wheels,
    // viatura: lâmpada do giroflex (1 geometria, várias instâncias) e onde cada uma fica
    siren: bags.siren ? bags.siren.build() : null,
    sirens: layout.sirens || null,
  };
  return out;
}

/** Monta as geometrias de um tipo (VEHICLE_TYPES[id]). */
export function buildVehicleModel(T) {
  if (T.style === 'truck') return buildTruck(T);
  if (T.style === 'bus') return buildBus(T);
  if (T.style === 'bike') return buildBike(T);
  if (T.style === 'heli') return buildHeli(T);
  return buildCar(T);
}

/** Materiais compartilhados (pintura/vidro com portas animadas no shader). */
export function createVehicleMaterials() {
  const doorChunk = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aDoor;\nattribute vec2 iDoor;')
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        if (aDoor.x != 0.0) {
          float dA = -aDoor.x * (aDoor.x > 0.0 ? iDoor.x : iDoor.y);
          float dS = sin(dA), dC = cos(dA);
          objectNormal.xz = vec2(dC * objectNormal.x + dS * objectNormal.z, -dS * objectNormal.x + dC * objectNormal.z);
        }`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        if (aDoor.x != 0.0) {
          float dA2 = -aDoor.x * (aDoor.x > 0.0 ? iDoor.x : iDoor.y);
          float dS2 = sin(dA2), dC2 = cos(dA2);
          vec2 dP = transformed.xz - aDoor.yz;
          transformed.xz = aDoor.yz + vec2(dC2 * dP.x + dS2 * dP.y, -dS2 * dP.x + dC2 * dP.y);
        }`);
  };
  const withDoors = (mat, key) => {
    mat.onBeforeCompile = doorChunk;
    mat.customProgramCacheKey = () => key;
    return mat;
  };
  const depth = withDoors(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), 'veh-door-depth');
  return {
    paint: withDoors(new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.22, roughness: 0.36 }), 'veh-door-paint'),
    glass: withDoors(new THREE.MeshStandardMaterial({
      color: 0x0d151d, metalness: 0.55, roughness: 0.06, transparent: true, opacity: 0.58, side: THREE.DoubleSide, depthWrite: false,
    }), 'veh-door-glass'),
    depth,
    trim: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.12 }),
    wheel: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68, metalness: 0.28 }),
    lamp: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
  };
}
