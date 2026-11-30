import { LAYOUT, lineExistsV, lineExistsH, isInStreet } from './CityLayout.js';

// =============================================================================
// RoadGraph — grafo das ruas para o GPS
// -----------------------------------------------------------------------------
// Nós: cruzamentos da grade (a cada 88 m) + as 4 bocas da rotatória central.
// Arestas: trechos de rua entre cruzamentos vizinhos (só onde a rua existe) e os
// arcos do anel da rotatória (com pontos intermediários, para o traçado seguir o anel).
// route(a, b): projeta origem/destino na rua mais próxima e roda Dijkstra.
// =============================================================================

export class RoadGraph {
  constructor() {
    this.nodes = [];
    this.edges = [];
    this._build();
  }

  _node(x, z) {
    const id = this.nodes.length;
    this.nodes.push({ id, x, z, adj: [] });
    return id;
  }

  _edge(a, b, pts = null) {
    const A = this.nodes[a], B = this.nodes[b];
    const poly = pts || [[A.x, A.z], [B.x, B.z]];
    let len = 0;
    for (let i = 1; i < poly.length; i++) len += Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]);
    const e = { id: this.edges.length, a, b, poly, len };
    this.edges.push(e);
    A.adj.push(e);
    B.adj.push(e);
    return e;
  }

  _build() {
    const S = LAYOUT.S, K = LAYOUT.K;
    const grid = new Map();
    for (let i = -K; i <= K; i++) {
      for (let j = -K; j <= K; j++) {
        if (isInStreet(i * S, j * S)) grid.set(`${i},${j}`, this._node(i * S, j * S));
      }
    }
    const segOk = (fn, a, b) => { for (let t = 0.1; t < 1; t += 0.1) if (!fn(a + (b - a) * t)) return false; return true; };
    for (let i = -K; i <= K; i++) {
      for (let j = -K; j <= K; j++) {
        const here = grid.get(`${i},${j}`);
        if (here === undefined) continue;
        const east = grid.get(`${i + 1},${j}`);
        if (east !== undefined && segOk((x) => lineExistsH(j, x), i * S, (i + 1) * S)) this._edge(here, east);
        const south = grid.get(`${i},${j + 1}`);
        if (south !== undefined && segOk((z) => lineExistsV(i, z), j * S, (j + 1) * S)) this._edge(here, south);
      }
    }
    // rotatória: 4 bocas no raio externo, ligadas às avenidas e entre si pelo anel
    const Ro = LAYOUT.ring.r + LAYOUT.ring.w / 2, R = LAYOUT.ring.r;
    const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    const mouths = dirs.map(([dx, dz]) => this._node(dx * Ro, dz * Ro));
    dirs.forEach(([dx, dz], k) => {
      const g = grid.get(`${dx},${dz}`);
      const exists = dx !== 0 ? lineExistsH(0, dx * (Ro + 20)) : lineExistsV(0, dz * (Ro + 20));
      if (g !== undefined && exists) this._edge(mouths[k], g);
    });
    for (let k = 0; k < 4; k++) {
      const a0 = Math.atan2(dirs[k][1], dirs[k][0]);
      const pts = [];
      for (let s = 0; s <= 8; s++) {
        const a = a0 + (s / 8) * (Math.PI / 2);
        const r = s === 0 || s === 8 ? Ro : R;
        pts.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      this._edge(mouths[k], mouths[(k + 1) % 4], pts);
    }
  }

  /** Ponto mais próximo em alguma aresta: { edge, t (0..1 ao longo do comprimento), x, z, dist }. */
  project(x, z) {
    let best = null;
    for (const e of this.edges) {
      let acc = 0;
      for (let i = 1; i < e.poly.length; i++) {
        const [ax, az] = e.poly[i - 1], [bx, bz] = e.poly[i];
        const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
        const segLen = Math.sqrt(l2);
        let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
        t = Math.max(0, Math.min(1, t));
        const px = ax + dx * t, pz = az + dz * t;
        const d = Math.hypot(x - px, z - pz);
        if (!best || d < best.dist) best = { edge: e, along: acc + segLen * t, x: px, z: pz, dist: d, seg: i };
        acc += segLen;
      }
    }
    return best;
  }

  /** Trecho da polilinha da aresta entre dois comprimentos (along). */
  _slice(e, from, to) {
    const out = [];
    let acc = 0;
    const forward = to >= from;
    const lo = Math.min(from, to), hi = Math.max(from, to);
    const pts = [];
    for (let i = 1; i < e.poly.length; i++) {
      const [ax, az] = e.poly[i - 1], [bx, bz] = e.poly[i];
      const L = Math.hypot(bx - ax, bz - az);
      const s0 = acc, s1 = acc + L;
      if (s1 >= lo && s0 <= hi) {
        const t0 = L > 0 ? Math.max(0, (lo - s0) / L) : 0, t1 = L > 0 ? Math.min(1, (hi - s0) / L) : 1;
        if (!pts.length) pts.push([ax + (bx - ax) * t0, az + (bz - az) * t0]);
        pts.push([ax + (bx - ax) * t1, az + (bz - az) * t1]);
      }
      acc = s1;
    }
    if (!forward) pts.reverse();
    out.push(...pts);
    return out;
  }

  /**
   * Rota pela rua entre dois pontos quaisquer do mapa.
   * @returns {{ points: number[][], length: number }} polilinha (x, z) do início ao fim
   */
  route(from, to) {
    const A = this.project(from.x, from.z), B = this.project(to.x, to.z);
    if (!A || !B) return { points: [[from.x, from.z], [to.x, to.z]], length: Math.hypot(to.x - from.x, to.z - from.z) };
    if (A.edge === B.edge) {
      const pts = [[from.x, from.z], ...this._slice(A.edge, A.along, B.along), [to.x, to.z]];
      return { points: pts, length: Math.abs(B.along - A.along) + A.dist + B.dist };
    }
    // Dijkstra com 2 nós virtuais (pontos projetados)
    const N = this.nodes.length, START = N, END = N + 1;
    const dist = new Float64Array(N + 2).fill(Infinity);
    const prev = new Array(N + 2).fill(null);
    const startLinks = [{ node: A.edge.a, cost: A.along }, { node: A.edge.b, cost: A.edge.len - A.along }];
    const endLinks = new Map([[B.edge.a, B.along], [B.edge.b, B.edge.len - B.along]]);
    dist[START] = 0;
    const open = new Set([START]);
    const visited = new Set();
    while (open.size) {
      let u = null, ud = Infinity;
      for (const n of open) if (dist[n] < ud) { ud = dist[n]; u = n; }
      open.delete(u);
      if (u === END) break;
      visited.add(u);
      const relax = (v, w, via) => {
        if (visited.has(v)) return;
        if (dist[u] + w < dist[v]) { dist[v] = dist[u] + w; prev[v] = { u, via }; open.add(v); }
      };
      if (u === START) { for (const l of startLinks) relax(l.node, l.cost, 'start'); continue; }
      for (const e of this.nodes[u].adj) relax(e.a === u ? e.b : e.a, e.len, e);
      if (endLinks.has(u)) relax(END, endLinks.get(u), 'end');
    }
    if (!Number.isFinite(dist[END])) return { points: [[from.x, from.z], [to.x, to.z]], length: Math.hypot(to.x - from.x, to.z - from.z) };

    // reconstrói: lista de nós
    const chain = [];
    for (let v = END; v !== null && v !== START; v = prev[v] ? prev[v].u : null) chain.push({ v, via: prev[v] ? prev[v].via : null });
    chain.reverse();
    const pts = [[from.x, from.z]];
    const first = chain[0].v;
    pts.push(...this._slice(A.edge, A.along, first === A.edge.a ? 0 : A.edge.len));
    for (let k = 1; k < chain.length; k++) {
      const { v, via } = chain[k];
      const u = chain[k - 1].v;
      if (via === 'end') {
        pts.push(...this._slice(B.edge, u === B.edge.a ? 0 : B.edge.len, B.along));
      } else if (via && via.poly) {
        const p = via.a === u ? via.poly : via.poly.slice().reverse();
        pts.push(...p);
      }
    }
    pts.push([to.x, to.z]);
    return { points: pts, length: dist[END] + A.dist + B.dist };
  }
}
