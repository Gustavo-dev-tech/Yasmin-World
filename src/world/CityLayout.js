// =============================================================================
// CityLayout — planta da cidade (grade de ruas estilo Los Santos/GTA)
// -----------------------------------------------------------------------------
// Fonte única da verdade usada pelo terreno, física, ruas (shader) e construções.
// Coordenadas em metros, centro (0,0) = rotatória central.
//
//  - Linhas da grade a cada S = 88 m (k = -4..4) nos eixos X e Z.
//  - k = 0 são as AVENIDAS (malhas do RoadSystem, 14 m); k = ±4 são as AVENIDAS
//    DE ORLA (12 m); as demais são ruas de bairro (10 m). Ruas de bairro são
//    pintadas no shader do chão (sem malha extra).
//  - Quarteirões: centro (downtown, prédios), bairros residenciais (casas),
//    parque do lago (oeste), terreno do castelo (norte), parque do rio e docas.
// =============================================================================

export const LAYOUT = {
  S: 88,
  K: 4,
  streetW: 10,
  avenueW: 14,
  boulevardW: 12,
  sidewalk: 3,
  corner: 6,           // raio do meio-fio nas esquinas dos quarteirões
  slabH: 0.2,          // altura da calçada / lote
  ring: { r: 40, w: 16, fillet: 12, overlap: 3 },
  // Avenidas (k = 0) só existem nestes trechos (fora deles não há rua no eixo)
  avenueV: [[48, 352], [-176, -48]],   // x = 0, faixas de z
  avenueH: [[48, 352], [-352, -48]],   // z = 0, faixas de x
  // Interiores sem ruas de bairro [minX, minZ, maxX, maxZ]
  noStreet: [
    [-83, -347, 83, -181],   // terreno do castelo (norte)
    [-347, -171, -181, -5],  // parque do lago (oeste)
  ],
  // Loja de roupas (lote reservado no centro, de frente para a avenida leste z = 0).
  // x/z = centro do prédio; a porta fica na fachada voltada para -z.
  shop: { x: 113.5, z: 18.5, w: 20, d: 15 },
  // Loja de armas ARSENAL (espelho da loja de roupas, de frente para a avenida OESTE z = 0).
  gunShop: { x: -113.5, z: 18.5, w: 18, d: 14 },
  // Delegacias (Rodada 8): lotes reservados no centro, de frente para a avenida x = 0
  // (sul e norte). x/z = centro do lote; face = lado da fachada (-1: porta para -x, +1: para +x).
  police: [
    { id: 'central', name: 'Delegacia Central', x: 27, z: 113.5, face: -1 },
    { id: 'norte', name: 'Delegacia Norte', x: -27, z: -113.5, face: 1 },
  ],
  // Restaurantes (Rodada 9): um lote reservado por comida, no centro. x/z = centro do lote;
  // ry = rumo da fachada (frente = (sin ry, cos ry)), sempre virada para a rua mais próxima.
  food: [
    { id: 'pizza', x: 63, z: 113.5, ry: Math.PI / 2 },
    { id: 'burger', x: 113.5, z: 63, ry: 0 },
    { id: 'sushi', x: -63, z: 113.5, ry: -Math.PI / 2 },
    { id: 'acai', x: -113.5, z: 63, ry: 0 },
    { id: 'pastel', x: 63, z: -113.5, ry: Math.PI / 2 },
    { id: 'churrasco', x: 113.5, z: -63, ry: Math.PI },
  ],
  river: { z: 220, halfW: 9, bank: 7, depth: 2.6, flatDepth: 6 },
  lake: { x: -264, z: -88, rx: 52, rz: 42, bank: 7, depth: 3.0, flatDepth: 10 },
  waterLevel: -0.15,
};

LAYOUT.cityHalf = LAYOUT.K * LAYOUT.S + LAYOUT.boulevardW / 2; // 358

const L = LAYOUT;

export function lineW(k) {
  const a = Math.abs(k);
  if (a === 0) return L.avenueW;
  if (a === L.K) return L.boulevardW;
  return L.streetW;
}

function inRanges(v, ranges) {
  for (const [a, b] of ranges) if (v >= a && v <= b) return true;
  return false;
}

function excluded(x, z) {
  for (const [x0, z0, x1, z1] of L.noStreet) if (x > x0 && x < x1 && z > z0 && z < z1) return true;
  return false;
}

/** A linha vertical x = k*S existe na altura z? */
export function lineExistsV(k, z) {
  const lim = L.K * L.S + L.boulevardW / 2;
  if (Math.abs(z) > lim) return false;
  if (k === 0) return inRanges(z, L.avenueV);
  return !excluded(k * L.S, z);
}

/** A linha horizontal z = k*S existe na posição x? */
export function lineExistsH(k, x) {
  const lim = L.K * L.S + L.boulevardW / 2;
  if (Math.abs(x) > lim) return false;
  if (k === 0) return inRanges(x, L.avenueH);
  return !excluded(x, k * L.S);
}

const clampK = (v) => Math.max(-L.K, Math.min(L.K, Math.round(v / L.S)));

/** Ponto sobre uma rua da grade (inclui avenidas k=0 e cruzamentos). */
export function isInStreet(x, z, margin = 0) {
  const kx = clampK(x), kz = clampK(z);
  if (Math.abs(x - kx * L.S) < lineW(kx) / 2 + margin && lineExistsV(kx, z)) return true;
  if (Math.abs(z - kz * L.S) < lineW(kz) / 2 + margin && lineExistsH(kz, x)) return true;
  return false;
}

/** Tipo do quarteirão (bi, bj = índice do bloco, -4..3). */
export function districtOf(bi, bj) {
  if (bi < -L.K || bi >= L.K || bj < -L.K || bj >= L.K) return 'fora';
  if ((bi === -1 || bi === 0) && (bj === -4 || bj === -3)) return 'castelo';
  if ((bi === -4 || bi === -3) && (bj === -2 || bj === -1)) return 'lago';
  if (bj === 2) return 'rio';
  if (bi === 0 && bj === 3) return 'docas';
  if (bi >= -2 && bi <= 1 && bj >= -2 && bj <= 1) return 'centro';
  return 'residencial';
}

/** Limites internos (bordas das ruas) do quarteirão. */
export function blockBounds(bi, bj) {
  return {
    x0: bi * L.S + lineW(bi) / 2,
    x1: (bi + 1) * L.S - lineW(bi + 1) / 2,
    z0: bj * L.S + lineW(bj) / 2,
    z1: (bj + 1) * L.S - lineW(bj + 1) / 2,
  };
}

export function blockAt(x, z) {
  const bi = Math.floor(x / L.S), bj = Math.floor(z / L.S);
  return { bi, bj, district: districtOf(bi, bj), ...blockBounds(bi, bj) };
}

export const isRingBlock = (bi, bj) => (bi === -1 || bi === 0) && (bj === -1 || bj === 0);

/**
 * Meia-largura da boca de uma via que encosta na rotatória (meio-fio em arco
 * tangente à via e ao anel). Mesma fórmula do RoadSystem.
 */
export function junctionFlareHalf(s, baseHalf, Ro, fillet, overlap) {
  if (fillet <= 0.01) return baseHalf;
  const hc = baseHalf + fillet;
  const sc2 = (Ro + fillet) * (Ro + fillet) - hc * hc;
  if (sc2 <= 0) return baseHalf;
  const sc = Math.sqrt(sc2);
  if (s >= sc) return baseHalf;
  const st = (sc * Ro) / (Ro + fillet);
  const ht = (hc * Ro) / (Ro + fillet);
  let h = s <= st ? ht : hc - Math.sqrt(Math.max(0, fillet * fillet - (s - sc) * (s - sc)));
  const sEnd = Math.max(0, Ro - overlap);
  const hMax = Math.sqrt(Math.max(0, Ro * Ro - sEnd * sEnd)) - 0.3;
  return Math.max(baseHalf, Math.min(h, Math.max(baseHalf, hMax)));
}

const ringOuter = () => L.ring.r + L.ring.w / 2;

/** Dentro da laje (calçada + lote) de um quarteirão com construções? */
export function slabContains(x, z) {
  const b = blockAt(x, z);
  if (b.district !== 'centro' && b.district !== 'residencial' && b.district !== 'docas') return false;
  if (x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1) return false;
  // cantos arredondados
  const r = L.corner;
  const cx = Math.min(Math.max(x, b.x0 + r), b.x1 - r);
  const cz = Math.min(Math.max(z, b.z0 + r), b.z1 - r);
  if (Math.hypot(x - cx, z - cz) > r) return false;
  if (isRingBlock(b.bi, b.bj)) {
    const s = Math.hypot(x, z);
    const Ro = ringOuter();
    if (s < Ro) return false;
    const half = L.avenueW / 2;
    if (Math.abs(z) < junctionFlareHalf(s, half, Ro, L.ring.fillet, L.ring.overlap)) return false;
    if (Math.abs(x) < junctionFlareHalf(s, half, Ro, L.ring.fillet, L.ring.overlap)) return false;
  }
  return true;
}

/** Contorno (polilinha x,z) da laje do quarteirão NE junto à rotatória. Gira 90° para os outros 3. */
export function ringBlockOutline() {
  const b = blockBounds(0, 0); // x0=z0=7, x1=z1=83
  const r = L.corner;
  const Ro = ringOuter();
  const R = L.ring.fillet;
  const half = L.avenueW / 2;
  const hc = half + R;
  const sc = Math.sqrt((Ro + R) * (Ro + R) - hc * hc);
  const pts = [];
  const arc = (cx, cz, rad, a0, a1, n) => {
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      pts.push([cx + Math.cos(a) * rad, cz + Math.sin(a) * rad]);
    }
  };
  // borda junto à avenida leste (z = 7), de fora para dentro
  pts.push([b.x1 - r, b.z0]);
  pts.push([sc, b.z0]);
  // meio-fio da boca leste: centro (sc, 7+R), de -90° até apontar para a origem
  const aE = Math.atan2(-(b.z0 + R), -sc);
  arc(sc, b.z0 + R, R, -Math.PI / 2, aE < -Math.PI / 2 ? aE : aE - 2 * Math.PI, 10);
  // anel externo
  const tE = [sc * Ro / (Ro + R), hc * Ro / (Ro + R)];
  const tS = [hc * Ro / (Ro + R), sc * Ro / (Ro + R)];
  arc(0, 0, Ro, Math.atan2(tE[1], tE[0]), Math.atan2(tS[1], tS[0]), 16);
  // meio-fio da boca sul: centro (7+R, sc), da direção da origem até 180°
  const aS = Math.atan2(-sc, -(b.x0 + R));
  arc(b.x0 + R, sc, R, aS, -Math.PI, 10);
  pts.push([b.x0, b.z1 - r]);
  arc(b.x0 + r, b.z1 - r, r, Math.PI, Math.PI / 2, 6);
  pts.push([b.x1 - r, b.z1]);
  arc(b.x1 - r, b.z1 - r, r, Math.PI / 2, 0, 6);
  pts.push([b.x1, b.z0 + r]);
  arc(b.x1 - r, b.z0 + r, r, 0, -Math.PI / 2, 6);
  return pts;
}

const sstep = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };

/** Quanto o terreno afunda (m) por causa do lago e do rio. */
export function waterDepression(x, z) {
  let dep = 0;
  const lk = L.lake;
  const q = Math.hypot((x - lk.x) / lk.rx, (z - lk.z) / lk.rz);
  const dLake = (q - 1) * Math.min(lk.rx, lk.rz);
  dep = Math.max(dep, lk.depth * sstep((lk.bank - dLake) / (lk.bank + lk.flatDepth)));
  const rv = L.river;
  const dRiver = Math.abs(z - rv.z) - rv.halfW;
  dep = Math.max(dep, rv.depth * sstep((rv.bank - dRiver) / (rv.bank + rv.flatDepth)));
  return dep;
}

/** Pontes: uma por rua norte-sul que cruza o rio (x, meia-largura, z0, z1). */
export function bridges() {
  const out = [];
  const rv = L.river;
  const span = rv.halfW + rv.bank + 2;
  for (let k = -L.K; k <= L.K; k++) {
    if (!lineExistsV(k, rv.z)) continue;
    out.push({ x: k * L.S, half: lineW(k) / 2 + 1.5, z0: rv.z - span, z1: rv.z + span, k });
  }
  return out;
}

export function onBridge(x, z) {
  for (const b of bridges()) {
    if (Math.abs(x - b.x) <= b.half && z >= b.z0 && z <= b.z1) return b;
  }
  return null;
}

// -----------------------------------------------------------------------------
// GLSL equivalente (mesmas regras) para os shaders do chão, calçadas e vias.
// -----------------------------------------------------------------------------
const f = (v) => (Number.isInteger(v) ? `${v}.0` : `${v}`);

export const LAYOUT_GLSL = `
  const float LY_S = ${f(L.S)};
  const float LY_K = ${f(L.K)};
  const float LY_ST = ${f(L.streetW)};
  const float LY_AV = ${f(L.avenueW)};
  const float LY_BL = ${f(L.boulevardW)};
  const float LY_CITY = ${f(L.cityHalf)};
  float lyLineW(float k) { float a = abs(k); return a < 0.5 ? LY_AV : (a > LY_K - 0.5 ? LY_BL : LY_ST); }
  bool lyExcluded(vec2 p) {
    ${L.noStreet.map(([x0, z0, x1, z1]) => `if (p.x > ${f(x0)} && p.x < ${f(x1)} && p.y > ${f(z0)} && p.y < ${f(z1)}) return true;`).join('\n    ')}
    return false;
  }
  bool lyExistsV(float k, float z) {
    if (abs(z) > LY_CITY) return false;
    if (abs(k) < 0.5) return ${L.avenueV.map(([a, b]) => `(z >= ${f(a)} && z <= ${f(b)})`).join(' || ')};
    return !lyExcluded(vec2(k * LY_S, z));
  }
  bool lyExistsH(float k, float x) {
    if (abs(x) > LY_CITY) return false;
    if (abs(k) < 0.5) return ${L.avenueH.map(([a, b]) => `(x >= ${f(a)} && x <= ${f(b)})`).join(' || ')};
    return !lyExcluded(vec2(x, k * LY_S));
  }
  float lyK(float v) { return clamp(floor(v / LY_S + 0.5), -LY_K, LY_K); }
  // district: 0 fora, 1 centro, 2 residencial, 3 parque (lago/castelo/rio), 4 docas
  float lyDistrict(vec2 p) {
    float bi = floor(p.x / LY_S), bj = floor(p.y / LY_S);
    if (bi < -LY_K || bi >= LY_K || bj < -LY_K || bj >= LY_K) return 0.0;
    if ((bi == -1.0 || bi == 0.0) && (bj == -4.0 || bj == -3.0)) return 3.0;
    if ((bi == -4.0 || bi == -3.0) && (bj == -2.0 || bj == -1.0)) return 3.0;
    if (bj == 2.0) return 3.0;
    if (bi == 0.0 && bj == 3.0) return 4.0;
    if (bi >= -2.0 && bi <= 1.0 && bj >= -2.0 && bj <= 1.0) return 1.0;
    return 2.0;
  }
  // distância (m) até a borda da rua mais próxima, dentro do quarteirão
  float lyEdgeDist(vec2 p) {
    float bi = floor(p.x / LY_S), bj = floor(p.y / LY_S);
    float x0 = bi * LY_S + lyLineW(bi) * 0.5, x1 = (bi + 1.0) * LY_S - lyLineW(bi + 1.0) * 0.5;
    float z0 = bj * LY_S + lyLineW(bj) * 0.5, z1 = (bj + 1.0) * LY_S - lyLineW(bj + 1.0) * 0.5;
    float d = min(min(p.x - x0, x1 - p.x), min(p.y - z0, z1 - p.y));
    float s = length(p);
    if (s < ${f(L.S)}) d = min(d, s - ${f(L.ring.r + L.ring.w / 2)});
    return d;
  }
`;
