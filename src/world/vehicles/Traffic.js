import { obbContains, vehicleOBB } from './VehicleCollision.js';

// =============================================================================
// TrafficAI — motoristas NPC
// -----------------------------------------------------------------------------
// Seguem as faixas do LaneGraph (perseguição pura: miram um ponto à frente na faixa),
// respeitam o PARE (param na linha de retenção, esperam a vez — quem chegou primeiro
// passa; carros da mesma aproximação passam em fila), dão a preferência na rotatória,
// mantêm distância de quem está na frente (carros, motos, jogador e pedestres), buzinam
// quando o jogador fecha a passagem e se recuperam depois de uma batida.
// A física (VehicleDynamics) é a mesma do jogador: a IA só decide acelerador/freio/volante.
// =============================================================================

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const TURN_W = { s: 3, r: 1.6, l: 1.4, u: 0.15 };

export class TrafficAI {
  constructor({ graph, rand = Math.random }) {
    this.graph = graph;
    this.rand = rand;
    this.time = 0;
    this._pts = [];
    for (let i = 0; i < 20; i++) this._pts.push({ x: 0, z: 0, d: 0 });
    this._tmp = { x: 0, z: 0, dx: 0, dz: 1 };
    this._obb = {};
  }

  /** Coloca o veículo numa faixa (posição, rumo e velocidade). */
  place(v, lane, s, speed = null) {
    const p = this.graph.pointAt(lane, s, {});
    v.x = p.x; v.z = p.z; v.yaw = Math.atan2(p.dx, p.dz);
    v.speed = speed ?? lane.speed * 0.8;
    v.vLat = 0; v.angVel = 0; v.steerAngle = 0;
    v.ai = { lane, s, next: null, granted: null, queuedAt: null, stoppedT: 0, waitT: 0, crashT: 0, blockedT: 0, honkT: 0, occupying: null, lat: 0 };
  }

  detach(v) {
    if (!v.ai) return;
    this._release(v);
    this._unqueue(v);
    v.ai = null;
  }

  _node(key) { return key ? this.graph.nodes.get(key) : null; }

  _unqueue(v) {
    const ai = v.ai;
    if (!ai || !ai.queuedAt) return;
    const n = this._node(ai.queuedAt);
    if (n) { const i = n.queue.findIndex((q) => q.v === v); if (i >= 0) n.queue.splice(i, 1); }
    ai.queuedAt = null;
  }

  _release(v) {
    const ai = v.ai;
    if (!ai || !ai.occupying) return;
    const n = this._node(ai.occupying);
    if (n) n.occupants.delete(v);
    ai.occupying = null;
  }

  _chooseNext(lane) {
    let opts = lane.next;
    if (!opts.length) return null;
    // viatura em perseguição (ai.target): escolhe a saída que mais aproxima do alvo. Com a
    // sirene ela também pode sair pelas conversões das faixas vizinhas (troca de faixa no
    // cruzamento) — senão, presa na faixa da direita, só conseguiria seguir reto ou virar à direita.
    const T = this._target;
    if (T && this._emergency && lane.kind === 'road' && lane.to) {
      if (!lane._sib) {
        lane._sib = this.graph.roadLanes.filter((l) => l !== lane && l.to === lane.to
          && Math.abs(l.dir[0] - lane.dir[0]) + Math.abs(l.dir[1] - lane.dir[1]) < 1e-3);
      }
      for (const s of lane._sib) opts = opts.concat(s.next);
    }
    if (opts.length === 1) return opts[0];
    if (T) {
      let best = null, bd = Infinity;
      for (const o of opts) {
        const tip = o.kind === 'conn' && o.next && o.next.length ? o.next[0] : o;
        const p = tip.pts[tip.pts.length - 1];
        let d = Math.hypot(p[0] - T.x, p[1] - T.z);
        if (o.turn === 'u') d += 25;                  // retorno só se compensar muito
        d += this.rand() * 4;                         // um pouco de variação (não ficam em fila)
        if (d < bd) { bd = d; best = o; }
      }
      if (best) return best;
    }
    const w = opts.map((o) => (o.kind === 'conn' ? (o.ringExit !== undefined ? 1 : TURN_W[o.turn] || 1) : 1.25));
    let r = this.rand() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < opts.length; i++) { r -= w[i]; if (r <= 0) return opts[i]; }
    return opts[opts.length - 1];
  }

  _enterLane(v, lane, overflow) {
    const ai = v.ai;
    if (ai.lane.kind === 'conn' && ai.lane.node && ai.occupying === ai.lane.node && lane.kind !== 'conn') {
      ai.releaseAfter = v.T.L * 0.6;            // solta o cruzamento quando a traseira sair
    }
    ai.lane = lane;
    ai.s = Math.max(0, overflow);
    ai.next = null;
    if (lane.kind !== 'conn') { ai.granted = null; ai.stoppedT = 0; ai.waitT = 0; }
  }

  /** O cruzamento deixa este carro passar? (chegou primeiro, sem conflito, ou cansou de esperar) */
  _canGo(v, node) {
    const q = node.queue;
    const me = q.find((e) => e.v === v);
    if (!me) return false;
    if (v.ai.waitT > 7) return true;
    for (const o of node.occupants) if (!o.active || !o.ai || o.ai.occupying !== node.key) node.occupants.delete(o);
    const myApproach = me.approach;
    if (node.occupants.size) {
      for (const o of node.occupants) if (o.ai.approachAt !== myApproach || o.ai.turnAt === 'l' || me.turn === 'l') return false;
    }
    // primeiro da fila (por ordem de chegada) entre quem está parado
    const first = q.reduce((a, b) => (b.t < a.t ? b : a), q[0]);
    return first.v === v || (first.approach === myApproach && !node.occupants.size);
  }

  /** Amostra o caminho à frente (pontos a cada `step` m até `dist`). */
  _sample(v, dist, step) {
    const G = this.graph, ai = v.ai, pts = this._pts;
    let lane = ai.lane, s = ai.s, n = 0, acc = 0;
    const tmp = this._tmp;
    while (acc < dist && n < pts.length) {
      s += step; acc += step;
      while (s > lane.len) {
        // a próxima faixa do carro é decidida agora; as seguintes só são "espiadas" (reto)
        const nx = lane === ai.lane ? (ai.next || (ai.next = this._chooseNext(lane))) : this._peekNext(lane);
        if (!nx) { s = lane.len; break; }
        s -= lane.len;
        lane = nx;
      }
      G.pointAt(lane, s, tmp);
      const p = pts[n++];
      p.x = tmp.x; p.z = tmp.z; p.d = acc;
      if (s >= lane.len && !lane.next.length) break;
    }
    pts.n = n;
    return pts;
  }

  _peekNext(lane) { return lane.next.length === 1 ? lane.next[0] : lane.next.find((l) => l.turn === 's') || lane.next[0] || null; }

  /** Distância livre à frente pelo caminho (veículos, jogador, moto, pedestres). */
  _gapAhead(v, pts, others, people) {
    const T = v.T, halfW = T.W / 2 + 0.25;
    let gap = Infinity, who = null;
    const range = (pts.n ? pts[pts.n - 1].d : 0) + 8;
    const r2 = range * range;
    for (const o of others) {
      if (o === v || !o.active) continue;
      const dx = o.x - v.x, dz = o.z - v.z;
      if (dx * dx + dz * dz > r2) continue;
      // carro atrás de mim no mesmo sentido não conta
      if (dx * Math.sin(v.yaw) + dz * Math.cos(v.yaw) < 0) continue;
      const ob = vehicleOBB(o.x, o.z, o.yaw, o.T.W / 2, o.T.L / 2, this._obb);
      for (let k = 0; k < pts.n; k++) {
        const p = pts[k];
        if (p.d - T.L / 2 > gap) break;
        if (obbContains(ob, p.x, p.z, halfW)) { const g = p.d - T.L / 2; if (g < gap) { gap = g; who = o; } break; }
      }
    }
    for (const h of people) {
      const dx = h.x - v.x, dz = h.z - v.z;
      if (dx * dx + dz * dz > r2) continue;
      const rr = halfW + (h.r || 0.4);
      for (let k = 0; k < pts.n; k++) {
        const p = pts[k];
        if (p.d - T.L / 2 > gap) break;
        if ((p.x - h.x) ** 2 + (p.z - h.z) ** 2 < rr * rr) { const g = p.d - T.L / 2; if (g < gap) { gap = g; who = h; } break; }
      }
    }
    return { gap: Math.max(0, gap), who };
  }

  _ringClear(v, lane) {
    const axis = lane.ringAxis;
    const arcIn = this.graph.ringArcs.XE[axis];
    const E = arcIn.pts[arcIn.pts.length - 1];
    for (const o of this._others) {
      if (o === v || !o.active) continue;
      const d = Math.hypot(o.x - E[0], o.z - E[1]);
      if (d < 11) return false;
      if (o.ai && o.ai.lane === arcIn && o.ai.s > arcIn.len - 24) return false;
      if (o.driver === 'player' && d < 26) {
        // jogador vindo pelo anel: espera
        const dot = (E[0] - o.x) * Math.sin(o.yaw) + (E[1] - o.z) * Math.cos(o.yaw);
        if (dot > 0 && Math.abs(o.speed) > 2) return false;
      }
    }
    return true;
  }

  /** Volta para a faixa mais próxima depois de uma batida. Sem faixa por perto: fica parado. */
  _reacquire(v) {
    const near = this.graph.nearestLane(v.x, v.z, v.yaw, 8);
    if (!near) { v.ai.lost = true; return; }
    this._release(v); this._unqueue(v);
    v.ai.lane = near.lane; v.ai.s = near.s; v.ai.next = null; v.ai.granted = null; v.ai.lost = false;
  }

  /**
   * Decide os comandos de um carro da IA.
   * @param others todos os veículos ativos · people [{x, z, r}] (jogador, pedestres na rua)
   */
  drive(v, dt, others, people, hooks = {}) {
    const ai = v.ai, G = this.graph, T = v.T, c = v.ctrl;
    this._others = others;
    this._target = ai.target || null;   // perseguição: rota até o alvo (_chooseNext)
    this._emergency = !!ai.emergency;
    // sirene ligada: não para no PARE nem espera a vez na rotatória (mas freia para quem está na frente)
    if (ai.emergency && !ai.granted) ai.granted = 'sirene';
    c.handbrake = false;
    if (ai.crashT > 0) {
      ai.crashT -= dt;
      c.throttle = 0; c.brake = 0.5; c.steer = 0;
      if (ai.crashT <= 0) this._reacquire(v);
      return;
    }
    if (ai.lost) { c.throttle = 0; c.brake = 1; c.steer = 0; ai.blockedT += dt; return; }

    // ---- progresso na faixa
    const pr = G.project(ai.lane, v.x, v.z);
    ai.s = pr.s; ai.lat = pr.d;
    if (pr.d > 6) { this._reacquire(v); if (ai.lost) return; }
    let guard = 0;
    while (ai.s >= ai.lane.len - 0.02 && guard++ < 4) {
      if (ai.lane.kind === 'road' && (ai.lane.stopAtEnd || ai.lane.yieldAtEnd) && !ai.granted) break;
      const nxt = ai.next || this._chooseNext(ai.lane);
      if (!nxt) break;
      this._enterLane(v, nxt, ai.s - ai.lane.len);
      ai.s = Math.min(G.project(ai.lane, v.x, v.z).s, ai.lane.len);
    }
    if (ai.releaseAfter !== undefined) {
      ai.releaseAfter -= Math.abs(v.speed) * dt;
      if (ai.releaseAfter <= 0) { this._release(v); ai.releaseAfter = undefined; }
    }
    if (!ai.next && ai.lane.len - ai.s < 45) ai.next = this._chooseNext(ai.lane);

    // ---- velocidade desejada
    const lane = ai.lane;
    if (ai.emergency && !ai.granted) ai.granted = 'sirene';
    let vMax = lane.speed * (v.speedMul || 1) * (ai.emergency ? 1.45 : 1);
    const dEnd = lane.len - ai.s;
    if (ai.next) vMax = Math.min(vMax, Math.sqrt(ai.next.speed * ai.next.speed + 2 * 2.6 * Math.max(0, dEnd - T.L / 2)));
    const atStop = lane.kind === 'road' && (lane.stopAtEnd || lane.yieldAtEnd) && !ai.granted;
    if (atStop) {
      const dStop = dEnd - T.L / 2 - 0.15;
      vMax = Math.min(vMax, Math.sqrt(2 * 3.0 * Math.max(0, dStop - 0.25)));
      if (lane.yieldAtEnd) {
        if (dStop < 9 && this._ringClear(v, lane)) { ai.granted = 'anel'; }
        else if (dStop < 1.4 && Math.abs(v.speed) < 0.6) ai.waitT += dt;
        if (ai.waitT > 9) ai.granted = 'anel';
      } else if (dStop < 1.4 && Math.abs(v.speed) < 0.5) {
        const node = this._node(lane.to);
        if (node) {
          if (!ai.queuedAt) {
            const nxt = ai.next || (ai.next = this._chooseNext(lane));
            node.queue.push({ v, t: this.time, approach: nxt ? nxt.approach : 0, turn: nxt ? nxt.turn : 's' });
            ai.queuedAt = node.key;
          }
          ai.stoppedT += dt; ai.waitT += dt;
          if (ai.stoppedT > 0.5 && this._canGo(v, node)) {
            this._unqueue(v);
            node.occupants.add(v);
            ai.occupying = node.key;
            ai.approachAt = ai.next ? ai.next.approach : 0;
            ai.turnAt = ai.next ? ai.next.turn : 's';
            ai.granted = node.key;
          }
        } else ai.granted = 'livre';
      }
    }

    // ---- quem está na frente
    const look = clamp(8 + Math.abs(v.speed) * 1.9, 10, 36);
    const pts = this._sample(v, look, 2.4);
    const { gap, who } = this._gapAhead(v, pts, others, people);
    if (gap < Infinity) vMax = Math.min(vMax, Math.sqrt(2 * 4.2 * Math.max(0, gap - 2.2)));
    const blockedByPlayer = who && (who.isPlayer || who.driver === 'player') && gap < 6;
    if (Math.abs(v.speed) < 0.4 && gap < 6) ai.blockedT += dt; else ai.blockedT = Math.max(0, ai.blockedT - dt * 2);
    ai.honkT -= dt;
    if (blockedByPlayer && ai.blockedT > 2.2 && ai.honkT <= 0 && hooks.honk) { hooks.honk(v); ai.honkT = 3 + this.rand() * 3; }

    // ---- acelerador / freio
    const dv = vMax - v.speed;
    c.throttle = dv > 0.15 ? clamp(dv * 0.45, 0, 1) : 0;
    c.brake = dv < -0.25 ? clamp(-dv * 0.4, 0, 1) : 0;
    if (vMax < 0.25 && v.speed < 0.8) { c.brake = 1; c.throttle = 0; }
    if (v.speed < -0.2) { c.throttle = 0.6; c.brake = 0; }

    // ---- volante (perseguição pura)
    const Ld = clamp(3.2 + Math.abs(v.speed) * 0.55, 3.2, 14);
    let tx = v.x + Math.sin(v.yaw) * Ld, tz = v.z + Math.cos(v.yaw) * Ld;
    for (let k = 0; k < pts.n; k++) { if (pts[k].d >= Ld) { tx = pts[k].x; tz = pts[k].z; break; } if (k === pts.n - 1) { tx = pts[k].x; tz = pts[k].z; } }
    const dx = tx - v.x, dz = tz - v.z;
    const lf = dx * Math.sin(v.yaw) + dz * Math.cos(v.yaw);
    const lr = -dx * Math.cos(v.yaw) + dz * Math.sin(v.yaw);
    const alpha = Math.atan2(lr, Math.max(0.1, lf));
    const ang = Math.atan(2 * T.wheelbase * Math.sin(alpha) / Math.max(2, Math.hypot(dx, dz)));
    const limit = T.steer / (1 + Math.abs(v.speed) / 20);
    c.steer = clamp(ang / limit, -1, 1);
  }

  /** Batida forte: o motorista para um pouco e depois volta para a faixa. */
  crash(v, strength = 1) {
    if (!v.ai) return;
    v.ai.crashT = Math.max(v.ai.crashT, 1.2 + strength * 1.5);
    this._release(v); this._unqueue(v);
    v.ai.granted = null;
  }
}
