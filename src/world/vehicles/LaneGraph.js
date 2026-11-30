import { LAYOUT, lineW, lineExistsV, lineExistsH, isInStreet } from '../CityLayout.js';

// =============================================================================
// LaneGraph — faixas de trânsito da cidade (mão DIREITA, como no Brasil)
// -----------------------------------------------------------------------------
// - Ruas da grade (a cada 88 m): 1 faixa por sentido (rua 10 m: a 2,5 m do eixo;
//   orla 12 m: a 3 m). Avenidas (14 m, eixo k = 0): 2 faixas por sentido (1,75 e 5,1 m).
// - Cada faixa termina na LINHA DE RETENÇÃO pintada (borda da transversal + 5,1 m):
//   todos os cruzamentos da grade têm placa PARE em todas as aproximações.
// - Conectores (curvas Bézier) atravessam o cruzamento: reto, direita (faixa externa) e
//   esquerda (faixa interna).
// - Rotatória central: faixa única no anel (r = 42 m) no sentido anti-horário (visto de
//   cima), com "dê a preferência" na entrada.
// - Vagas de estacionamento junto ao meio-fio das ruas de bairro.
// =============================================================================

const S = LAYOUT.S, K = LAYOUT.K;
const STOP_BACK = 5.1;          // frente do carro para aqui (linha de retenção: 4,4–5,0 m)
const RING_R = 42;              // raio da faixa do anel
const RING_MOUTH = LAYOUT.ring.r + LAYOUT.ring.w / 2 + 2;   // fim/início da avenida junto ao anel (50 m)
const RING_DA = 0.38;           // entrada/saída a ±0,38 rad do eixo da avenida

const keyOf = (i, j) => `${i},${j}`;
const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];   // leste, sul, oeste, norte
const dirIndex = (dx, dz) => (Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 0 : 2) : (dz > 0 ? 1 : 3));

function polyLength(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return cum;
}

function bezier(p0, p1, p2, n = 10) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, c = t * t;
    out.push([a * p0[0] + b * p1[0] + c * p2[0], a * p0[1] + b * p1[1] + c * p2[1]]);
  }
  return out;
}

/** Interseção das retas p + t·d e q + s·e (2D). null se paralelas. */
function lineHit(p, d, q, e) {
  const den = d[0] * e[1] - d[1] * e[0];
  if (Math.abs(den) < 1e-6) return null;
  const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den;
  return [p[0] + d[0] * t, p[1] + d[1] * t];
}

export class LaneGraph {
  constructor() {
    this.lanes = [];          // { id, kind: 'road'|'conn'|'ring', pts, cum, len, speed, next: [], ... }
    this.nodes = new Map();   // cruzamentos: key -> { key, x, z, queue: [], occupants: Set }
    this.parking = [];        // { x, z, yaw, lane }
    this._build();
  }

  _lane(o) {
    const cum = polyLength(o.pts);
    const lane = { id: this.lanes.length, next: [], prev: [], ...o, cum, len: cum[cum.length - 1] };
    this.lanes.push(lane);
    return lane;
  }

  _build() {
    // ---- nós da grade (o centro 0,0 é a rotatória)
    for (let i = -K; i <= K; i++) {
      for (let j = -K; j <= K; j++) {
        if (i === 0 && j === 0) continue;
        if (isInStreet(i * S, j * S)) this.nodes.set(keyOf(i, j), { key: keyOf(i, j), i, j, x: i * S, z: j * S, queue: [], occupants: new Set(), in: [], out: [] });
      }
    }
    const segOk = (fn, a, b) => { for (let t = 0.1; t < 1; t += 0.1) if (!fn(a + (b - a) * t)) return false; return true; };
    const ring = { in: [[], [], [], []], out: [[], [], [], []] };   // por eixo (DIRS)

    // ---- trechos de rua entre nós vizinhos (e avenida ↔ anel)
    const addSegment = (A, B, k, alongX) => {
      // A, B: { x, z, node|null, ringAxis|undefined }
      const w = lineW(k);
      const lanesPerDir = k === 0 ? 2 : 1;
      // rua de bairro: faixa a 2 m do eixo (sobra a faixa de estacionamento junto ao meio-fio)
      const offs = lanesPerDir === 2 ? [1.75, 5.1] : [Math.abs(k) === K ? 3.0 : 2.0];
      const speed = k === 0 ? 14 : Math.abs(k) === K ? 13 : 11;
      for (const [P, Q] of [[A, B], [B, A]]) {
        const len = Math.hypot(Q.x - P.x, Q.z - P.z);
        const d = [(Q.x - P.x) / len, (Q.z - P.z) / len];
        const r = [-d[1], d[0]];                                    // direita do sentido de marcha
        const crossHalf = (N) => (N.node ? lineW(alongX ? N.node.i : N.node.j) / 2 : 0);
        const s0 = P.node ? crossHalf(P) + 0.6 : 0;
        const s1 = Q.node ? crossHalf(Q) + STOP_BACK : 0;
        offs.forEach((off, li) => {
          const a = [P.x + d[0] * s0 + r[0] * off, P.z + d[1] * s0 + r[1] * off];
          const b = [Q.x - d[0] * s1 + r[0] * off, Q.z - d[1] * s1 + r[1] * off];
          const lane = this._lane({
            kind: 'road', pts: [a, b], speed, dir: d, laneIdx: li, lanesPerDir, streetK: k, width: w,
            from: P.node ? P.node.key : 'anel', to: Q.node ? Q.node.key : 'anel',
            stopAtEnd: !!Q.node, yieldAtEnd: Q.ringAxis !== undefined, ringAxis: Q.ringAxis ?? P.ringAxis,
          });
          if (Q.node) Q.node.in.push(lane); else ring.in[Q.ringAxis].push(lane);
          if (P.node) P.node.out.push(lane); else ring.out[P.ringAxis].push(lane);
          // vagas junto ao meio-fio (só ruas de bairro, fora dos 16 m perto dos cruzamentos)
          if (k !== 0 && Math.abs(k) !== K) {
            const cOff = w / 2 - 1.0;
            for (let t = 16; t < len - s0 - s1 - 16; t += 13) {
              const x = a[0] + d[0] * t + r[0] * (cOff - off), z = a[1] + d[1] * t + r[1] * (cOff - off);
              if (!isInStreet(x, z)) continue;
              this.parking.push({ x, z, yaw: Math.atan2(d[0], d[1]), lane: lane.id });
            }
          }
        });
      }
    };

    for (let i = -K; i <= K; i++) {
      for (let j = -K; j <= K; j++) {
        const here = this.nodes.get(keyOf(i, j));
        const isRing = i === 0 && j === 0;
        if (!here && !isRing) continue;
        // leste (horizontal z = j*S). Junto ao anel o trecho vai da BOCA (50 m) até o cruzamento.
        const east = this.nodes.get(keyOf(i + 1, j));
        const eastRing = i + 1 === 0 && j === 0;
        if (east || eastRing) {
          const A = isRing ? { x: RING_MOUTH, z: 0, node: null, ringAxis: 0 } : { x: here.x, z: here.z, node: here };
          const B = eastRing ? { x: -RING_MOUTH, z: 0, node: null, ringAxis: 2 } : { x: east.x, z: east.z, node: east };
          if (segOk((x) => lineExistsH(j, x), A.x, B.x)) addSegment(A, B, j, true);
        }
        // sul (vertical x = i*S)
        const south = this.nodes.get(keyOf(i, j + 1));
        const southRing = i === 0 && j + 1 === 0;
        if (south || southRing) {
          const A = isRing ? { x: 0, z: RING_MOUTH, node: null, ringAxis: 1 } : { x: here.x, z: here.z, node: here };
          const B = southRing ? { x: 0, z: -RING_MOUTH, node: null, ringAxis: 3 } : { x: south.x, z: south.z, node: south };
          if (segOk((z) => lineExistsV(i, z), A.z, B.z)) addSegment(A, B, i, false);
        }
      }
    }

    // ---- conectores nos cruzamentos
    for (const node of this.nodes.values()) {
      const deadEnd = new Set(node.out.map((l) => dirIndex(l.dir[0], l.dir[1]))).size <= 1;
      for (const a of node.in) {
        for (const b of node.out) {
          const dot = a.dir[0] * b.dir[0] + a.dir[1] * b.dir[1];
          const cross = a.dir[0] * b.dir[1] - a.dir[1] * b.dir[0];
          let turn = dot > 0.7 ? 's' : dot < -0.7 ? 'u' : cross > 0 ? 'r' : 'l';
          if (turn === 'u' && !deadEnd) continue;
          // disciplina de faixa: direita pela externa, esquerda pela interna, reto na mesma
          if (turn === 'r' && (a.laneIdx !== a.lanesPerDir - 1 || b.laneIdx !== b.lanesPerDir - 1)) continue;
          if (turn === 'l' && (a.laneIdx !== 0 || b.laneIdx !== 0)) continue;
          if (turn === 's' && Math.min(a.laneIdx, b.lanesPerDir - 1) !== b.laneIdx) continue;
          if (turn === 'u' && (a.laneIdx !== 0 || b.laneIdx !== 0)) continue;
          const p0 = a.pts[a.pts.length - 1], p2 = b.pts[0];
          let pts;
          if (turn === 's') pts = [p0, p2];
          else if (turn === 'u') pts = bezier(p0, [node.x + a.dir[0] * 4, node.z + a.dir[1] * 4], p2, 10);
          else pts = bezier(p0, lineHit(p0, a.dir, p2, b.dir) || [node.x, node.z], p2, 10);
          const c = this._lane({
            kind: 'conn', pts, speed: turn === 's' ? 9 : turn === 'r' ? 5.5 : 6.5, node: node.key, turn,
            approach: dirIndex(a.dir[0], a.dir[1]), dir: b.dir,
          });
          a.next.push(c); c.next.push(b); b.prev.push(c); c.prev.push(a);
        }
      }
    }

    // ---- rotatória: X_k (saída, θk+0,38) → E_k (entrada, θk−0,38) → X_(k−1) ...
    const theta = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
    const P = (a) => [Math.cos(a) * RING_R, Math.sin(a) * RING_R];
    const tan = (a) => [Math.sin(a), -Math.cos(a)];                // sentido de marcha (ângulo decrescente)
    const arc = (a0, a1) => {
      const pts = [], n = Math.max(3, Math.ceil(Math.abs(a1 - a0) / 0.08));
      for (let s = 0; s <= n; s++) pts.push(P(a0 + (a1 - a0) * (s / n)));
      return pts;
    };
    const order = [0, 3, 2, 1];                                      // leste → norte → oeste → sul (anti-horário)
    const arcsXE = [], arcsEX = [];
    for (let idx = 0; idx < 4; idx++) {
      const k = order[idx], kn = order[(idx + 1) % 4];
      const tk = theta[k];
      let tn = theta[kn];
      while (tn > tk - RING_DA) tn -= Math.PI * 2;
      arcsXE[k] = this._lane({ kind: 'ring', pts: arc(tk + RING_DA, tk - RING_DA), speed: 8, ringAxis: k, ringFrom: 'X', dir: tan(tk) });
      arcsEX[k] = this._lane({ kind: 'ring', pts: arc(tk - RING_DA, tn + RING_DA), speed: 8, ringAxis: k, ringFrom: 'E', toAxis: kn, dir: tan(tk - 0.8) });
    }
    for (let k = 0; k < 4; k++) {
      const kn = arcsEX[k].toAxis;
      arcsXE[k].next.push(arcsEX[k]);
      arcsEX[k].next.push(arcsXE[kn]);
      // entradas
      const E = P(theta[k] - RING_DA), tE = tan(theta[k] - RING_DA);
      for (const a of ring.in[k]) {
        const p0 = a.pts[a.pts.length - 1];
        const c = this._lane({ kind: 'conn', pts: bezier(p0, [E[0] - tE[0] * 8, E[1] - tE[1] * 8], E, 10), speed: 7, turn: 'r', ringEntry: k, dir: tE });
        a.next.push(c); c.next.push(arcsEX[k]);
      }
      // saídas
      const X = P(theta[k] + RING_DA), tX = tan(theta[k] + RING_DA);
      for (const b of ring.out[k]) {
        const p2 = b.pts[0];
        const c = this._lane({ kind: 'conn', pts: bezier(X, [X[0] + tX[0] * 8, X[1] + tX[1] * 8], p2, 10), speed: 7, turn: 'r', ringExit: k, dir: b.dir });
        arcsEX[this._prevAxis(order, k)].next.push(c);
        c.next.push(b);
      }
    }
    this.ringArcs = { XE: arcsXE, EX: arcsEX };
    this.roadLanes = this.lanes.filter((l) => l.kind === 'road');
    this._totalRoad = this.roadLanes.reduce((s, l) => s + l.len, 0);
  }

  /** Eixo anterior no sentido de marcha do anel (quem chega a X_k vem do arco E_(anterior)→X_k). */
  _prevAxis(order, k) {
    const idx = order.indexOf(k);
    return order[(idx + 3) % 4];
  }

  /** Ponto e direção a uma distância s ao longo da faixa. */
  pointAt(lane, s, out = { x: 0, z: 0, dx: 0, dz: 1 }) {
    const cum = lane.cum, pts = lane.pts;
    if (s <= 0) { out.x = pts[0][0]; out.z = pts[0][1]; this._dirAt(lane, 1, out); return out; }
    if (s >= lane.len) { const n = pts.length - 1; out.x = pts[n][0]; out.z = pts[n][1]; this._dirAt(lane, n, out); return out; }
    let i = 1;
    while (i < cum.length - 1 && cum[i] < s) i++;
    const t = (s - cum[i - 1]) / Math.max(1e-6, cum[i] - cum[i - 1]);
    out.x = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t;
    out.z = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t;
    this._dirAt(lane, i, out);
    return out;
  }

  _dirAt(lane, i, out) {
    const a = lane.pts[i - 1], b = lane.pts[i];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    out.dx = (b[0] - a[0]) / l; out.dz = (b[1] - a[1]) / l;
  }

  /** Projeção de (x, z) na faixa: distância ao longo dela (s) e distância lateral. */
  project(lane, x, z) {
    let best = { s: 0, d: Infinity };
    for (let i = 1; i < lane.pts.length; i++) {
      const a = lane.pts[i - 1], b = lane.pts[i];
      const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
      let t = l2 > 0 ? ((x - a[0]) * dx + (z - a[1]) * dz) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      const px = a[0] + dx * t, pz = a[1] + dz * t;
      const d = Math.hypot(x - px, z - pz);
      if (d < best.d) best = { s: lane.cum[i - 1] + Math.sqrt(l2) * t, d };
    }
    return best;
  }

  /** Faixa de rua mais próxima com sentido parecido com o rumo (para voltar ao trânsito). */
  nearestLane(x, z, yaw = null, maxDist = 9) {
    let best = null;
    const fx = Math.sin(yaw ?? 0), fz = Math.cos(yaw ?? 0);
    for (const lane of this.lanes) {
      if (lane.kind === 'conn') continue;
      const p = this.project(lane, x, z);
      if (p.d > maxDist) continue;
      if (yaw !== null) {
        const q = this.pointAt(lane, p.s);
        if (q.dx * fx + q.dz * fz < 0.4) continue;
      }
      if (!best || p.d < best.d) best = { lane, s: p.s, d: p.d };
    }
    return best;
  }

  /** Sorteia um ponto numa faixa de rua (proporcional ao comprimento). */
  randomRoadPoint(rand) {
    let r = rand() * this._totalRoad;
    for (const l of this.roadLanes) {
      if (r <= l.len) return { lane: l, s: Math.max(6, Math.min(l.len - 10, r)) };
      r -= l.len;
    }
    const l = this.roadLanes[0];
    return { lane: l, s: l.len / 2 };
  }
}

export { STOP_BACK, RING_R };
