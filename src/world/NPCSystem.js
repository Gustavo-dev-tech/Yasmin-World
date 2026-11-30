import * as THREE from 'three';
import { LAYOUT, lineW, lineExistsV, lineExistsH, isInStreet, slabContains } from './CityLayout.js';
import { HumanoidCrowd, poseFor, randomAppearance } from './Humanoid.js';
import { Health } from '../core/Combat.js';

export const NPC_MAX_HP = 100;
const NPC_RESPAWN_S = 25;   // corpo fica no chão e depois o pedestre "renasce" longe da câmera

// =============================================================================
// NPCSystem — pedestres com comportamento autônomo
// -----------------------------------------------------------------------------
// Cérebro (máquina de estados com prioridades):
//   1. down    — atingido: cai, fica no chão alguns segundos e depois foge;
//   2. flee    — ameaça (arma sacada perto, tiros, atropelo): corre para longe pela calçada;
//   3. dodge   — moto vindo na direção: salta para o lado;
//   4. talk    — conversa com o jogador (tecla T) ou com outro pedestre;
//   5. walk / idle — passeia pela rede de calçadas e faixas de pedestre, para às vezes.
// Percepção: campo de visão (110°) para arma sacada, audição (raio) para tiros.
// Diálogo: falas locais por personalidade/humor/hora; opcionalmente uma IA aberta
// (Ollama, modelo local) via CONFIG.NPC_AI — ver src/config.js.
// =============================================================================

const NAMES = ['Ana', 'Bruno', 'Carla', 'Diego', 'Elisa', 'Fábio', 'Gabi', 'Heitor', 'Iara', 'João', 'Kátia', 'Lucas',
  'Marina', 'Nina', 'Otávio', 'Paula', 'Rafa', 'Sofia', 'Tiago', 'Vera', 'Wesley', 'Yuri', 'Zeca', 'Bia'];
const PERSONAS = [
  { id: 'estudante', desc: 'estudante universitário animado' },
  { id: 'vendedor', desc: 'vendedor ambulante simpático' },
  { id: 'aposentado', desc: 'aposentado que conhece a cidade inteira' },
  { id: 'executiva', desc: 'executiva apressada do centro' },
  { id: 'turista', desc: 'turista perdido encantado com o dragão' },
  { id: 'atleta', desc: 'corredor que treina no parque do lago' },
];
const LINES = {
  calm: [
    'Bom dia! Já viu o castelo lá no norte?',
    'Dizem que tem um dragão sobrevoando a cidade...',
    'A loja de roupas da avenida leste está com novidades!',
    'Cuidado com o trânsito na rotatória.',
    'O pôr do sol na orla é o mais bonito de Nova Dracônia.',
    'Já foi pescar no lago do parque oeste?',
  ],
  night: ['Está tarde, hein? Vou pra casa.', 'A cidade fica linda com as luzes acesas.'],
  scared: ['Socorro!', 'Ele está armado!', 'Corre!', 'Não atire!', 'Chamem a polícia!'],
  hurt: ['Ai!', 'Por quê?!', 'Alguém me ajude!'],
  annoyed: ['Ei, olha por onde anda!', 'Quase me atropelou!', 'Calma aí!'],
};

const rngFrom = (seed) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * Rede de calçadas: 4 cantos por cruzamento (sobre a calçada), ligados ao longo dos
 * quarteirões e atravessando as ruas nas faixas de pedestre.
 */
export function buildSidewalkGraph() {
  // 2,2 m da borda da rua: dentro da calçada (3 m), fora do arredondamento da esquina (raio 6 m)
  // e alinhado com a faixa de pedestre (pintada de 1 a 4 m da rua transversal).
  const S = LAYOUT.S, K = LAYOUT.K, off = 2.2;
  const nodes = [];
  const key = new Map();
  const id = (i, j, sx, sz) => `${i},${j},${sx},${sz}`;
  for (let i = -K; i <= K; i++) {
    for (let j = -K; j <= K; j++) {
      if (!isInStreet(i * S, j * S)) continue;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const x = i * S + sx * (lineW(i) / 2 + off), z = j * S + sz * (lineW(j) / 2 + off);
        if (!slabContains(x, z) || isInStreet(x, z)) continue;
        key.set(id(i, j, sx, sz), nodes.length);
        nodes.push({ x, z, i, j, sx, sz, edges: [] });
      }
    }
  }
  const link = (a, b, crossing = false) => {
    if (a === undefined || b === undefined || a === b) return;
    const A = nodes[a], B = nodes[b];
    if (A.edges.some((e) => e.to === b)) return;
    const len = Math.hypot(A.x - B.x, A.z - B.z);
    A.edges.push({ to: b, len, crossing });
    B.edges.push({ to: a, len, crossing });
  };
  const sidewalkOk = (ax, az, bx, bz) => {
    for (let t = 0.1; t <= 0.9; t += 0.2) if (!slabContains(ax + (bx - ax) * t, az + (bz - az) * t)) return false;
    return true;
  };
  for (const n of nodes) {
    // ao longo do quarteirão (até o próximo cruzamento, mesmo lado)
    const nx = key.get(id(n.i + 1, n.j, -1, n.sz));
    if (n.sx === 1 && nx !== undefined && sidewalkOk(n.x, n.z, nodes[nx].x, nodes[nx].z)) link(key.get(id(n.i, n.j, 1, n.sz)), nx);
    const nz = key.get(id(n.i, n.j + 1, n.sx, -1));
    if (n.sz === 1 && nz !== undefined && sidewalkOk(n.x, n.z, nodes[nz].x, nodes[nz].z)) link(key.get(id(n.i, n.j, n.sx, 1)), nz);
    // faixas de pedestre: atravessa a rua vertical (x = i*S) e a horizontal (z = j*S)
    const across = key.get(id(n.i, n.j, -n.sx, n.sz));
    if (across !== undefined && lineExistsV(n.i, n.z)) link(key.get(id(n.i, n.j, n.sx, n.sz)), across, true);
    const acrossZ = key.get(id(n.i, n.j, n.sx, -n.sz));
    if (acrossZ !== undefined && lineExistsH(n.j, n.x)) link(key.get(id(n.i, n.j, n.sx, n.sz)), acrossZ, true);
  }
  return nodes.filter(Boolean);
}

export class NPCSystem {
  constructor({ scene, city, count = 60, seed = 777, renderer = null, aiConfig = null } = {}) {
    this.scene = scene;
    this.city = city;
    this.aiConfig = aiConfig;
    this.graph = buildSidewalkGraph();
    this.renderer = renderer || new HumanoidCrowd({ scene, capacity: count + 4 });
    this.npcs = [];
    this.threats = [];
    this.time = 0;
    this._rand = rngFrom(seed);
    this.canAct = () => true;
    this._bubbleRoot = null;
    this._usable = this.graph.map((n, i) => (n.edges.length ? i : -1)).filter((i) => i >= 0);
    for (let i = 0; i < count && this._usable.length; i++) this._spawn(i);
    this.activeCount = this.npcs.length; // os modos gráficos reduzem (setActiveCount)
    this.drawDist = Infinity;            // além disso o NPC some e é simulado em ritmo reduzido
    this._frame = 0;
    this._bindKeys();
  }

  /** Quantos pedestres existem de fato no mundo (os demais ficam guardados, invisíveis). */
  setActiveCount(n) {
    this.activeCount = Math.max(0, Math.min(this.npcs.length, n | 0));
    this.npcs.forEach((p, i) => { p.inactive = i >= this.activeCount; });
  }

  /** Pedestres ativos (os que existem no mundo agora). */
  get active() { return this.npcs.filter((n) => !n.inactive); }

  _spawn(i) {
    const r = this._rand;
    // 65% no centro (mais movimento), o resto espalhado
    let nodeIdx;
    for (let tries = 0; tries < 12; tries++) {
      nodeIdx = this._usable[Math.floor(r() * this._usable.length)];
      const n = this.graph[nodeIdx];
      if (r() > 0.65 || Math.hypot(n.x, n.z) < 200) break;
    }
    const node = this.graph[nodeIdx];
    const app = randomAppearance(r);
    const slot = this.renderer.add(app);
    const persona = PERSONAS[Math.floor(r() * PERSONAS.length)];
    const npc = {
      id: i, slot, app, persona,
      name: NAMES[i % NAMES.length],
      x: node.x + (r() - 0.5) * 2, z: node.z + (r() - 0.5) * 2, y: 0,
      yaw: r() * Math.PI * 2,
      from: nodeIdx, to: nodeIdx, lane: (r() - 0.5) * 1.2,
      speed: 1.1 + r() * 0.5, curSpeed: 0,
      state: 'idle', stateT: r() * 3, phase: r() * 10,
      fear: 0, calmT: 0, downT: 0, talkT: 0, talkWith: null,
      bubble: null, bubbleT: 0, mood: r(),
      health: new Health(NPC_MAX_HP), deadT: 0,
    };
    this._pickNext(npc);
    this.npcs.push(npc);
  }

  // ---------------------------------------------------------------- percepção
  /**
   * Ameaça no mundo. kind: 'armed' (arma sacada), 'gunshot' (tiro), 'hit' (atropelo/colisão).
   * Pedestres dentro do raio avaliam (visão/audição) e fogem.
   */
  reportThreat(pos, radius, kind = 'gunshot') {
    this.threats.push({ x: pos.x, z: pos.z, radius, kind, t: this.time });
    if (this.threats.length > 20) this.threats.shift();
    for (const n of this.npcs) {
      if (n.state === 'down' || n.state === 'dead' || n.inactive) continue;
      const dx = n.x - pos.x, dz = n.z - pos.z;
      const d = Math.hypot(dx, dz);
      if (d > radius) continue;
      if (kind === 'armed' && d > 8) {
        // só reage se estiver olhando para o jogador (campo de visão ~110°)
        const fx = Math.sin(n.yaw), fz = Math.cos(n.yaw);
        const dot = (-dx * fx - dz * fz) / (d || 1);
        if (dot < Math.cos(THREE.MathUtils.degToRad(55))) continue;
      }
      this._startFlee(n, pos);
    }
  }

  _startFlee(n, pos) {
    const was = n.state === 'flee';
    n.state = 'flee';
    n.fleeFrom = { x: pos.x, z: pos.z };
    n.calmT = 10 + this._rand() * 6;
    n.talkWith = null;
    if (!was) { this._say(n, this._line('scared')); this._pickFleeTarget(n); }
  }

  /** Projétil/raio contra os pedestres (cápsula aproximada por 2 esferas). */
  raycast(origin, dir, maxDist) {
    let best = null;
    const o = origin, d = dir;
    for (const n of this.npcs) {
      if (n.inactive || n._far) continue;
      const k = n.app.height;
      if (n.state === 'dead') continue; // corpo no chão não "absorve" tiros
      const spheres = n.state === 'down'
        ? [[n.x + Math.sin(n.yaw) * 0.6 * k, n.y + 0.15, n.z + Math.cos(n.yaw) * 0.6 * k, 0.35, 'corpo']]
        : [[n.x, n.y + 1.25 * k, n.z, 0.32 * k, 'corpo'], [n.x, n.y + 0.6 * k, n.z, 0.3 * k, 'pernas'], [n.x, n.y + 1.66 * k, n.z, 0.16 * k, 'cabeca']];
      for (const [sx, sy, sz, r, part] of spheres) {
        const lx = o.x - sx, ly = o.y - sy, lz = o.z - sz;
        const b = lx * d.x + ly * d.y + lz * d.z;
        const c = lx * lx + ly * ly + lz * lz - r * r;
        const h = b * b - c;
        if (h < 0) continue;
        const t = -b - Math.sqrt(h);
        if (t > 0 && t < maxDist && (!best || t < best.dist)) best = { npc: n, dist: t, part };
      }
    }
    if (best) best.point = new THREE.Vector3(o.x + d.x * best.dist, o.y + d.y * best.dist, o.z + d.z * best.dist);
    return best;
  }

  /** Pedestre atingido (atropelo/empurrão): dano leve, cai e depois foge. */
  hit(npc, fromPos) {
    this.damageNPC(npc, 40, { from: fromPos, knockdown: true });
  }

  /**
   * Dano num pedestre. Vivo: grita, cambaleia/cai (dano alto) e foge. Sem vida: morre, fica
   * no chão NPC_RESPAWN_S segundos e "renasce" longe da câmera. Todos em volta fogem.
   */
  damageNPC(npc, amount, { from = null, knockdown = false, byPlayer = false, weapon = null, explosion = false } = {}) {
    if (!npc || npc.inactive || npc.state === 'dead') return 0;
    const dealt = npc.health.damage(amount);
    const src = from || npc;
    npc.fleeFrom = { x: src.x, z: src.z };
    // tiro do jogador (WeaponSystem manda "weapon"), atropelo pelo carro dele, explosão (granada/carro)
    const player = byPlayer || !!weapon || explosion;
    if (!npc.health.alive) {
      npc.state = 'dead';
      npc.deadT = NPC_RESPAWN_S;
      npc.curSpeed = 0;
      npc.talkWith = null;
      npc.bubbleT = 0;
      this.kills = (this.kills || 0) + 1;
      if (player) this.playerKills = (this.playerKills || 0) + 1;   // crime (Police.js)
    } else if (knockdown || amount >= 45) {
      npc.state = 'down';
      npc.downT = 2.5 + this._rand() * 2.5;
      this._say(npc, this._line('hurt'));
    } else {
      this._say(npc, this._line('hurt'), 2);
      this._startFlee(npc, src);
    }
    this.reportThreat(npc, 35, 'gunshot');
    return dealt;
  }

  /** Para o DamageSystem: a multidão inteira é um "alvo de grupo". */
  asDamageTarget() {
    if (this._barTarget) return this._barTarget;
    this._barTarget = {
      id: 'npcs', label: 'Pedestre', kind: 'npc',
      alive: () => true,
      raycast: (o, d, max) => this.raycast(o, d, max),
      damage: (amount, info) => this.damageNPC(info.hit && info.hit.npc, amount, info),
      explode: (pos, radius, dmg, info) => {
        let n = 0;
        for (const p of this.npcs) {
          if (p.inactive || p.state === 'dead') continue;
          const d = Math.hypot(p.x - pos.x, (p.y + 1) - pos.y, p.z - pos.z);
          if (d > radius) continue;
          this.damageNPC(p, dmg * (1 - d / radius) + 5, { from: pos, knockdown: true, explosion: true });
          const bars = info && info.system && info.system.bars;
          if (bars) bars.show(this._barTarget, { npc: p });
          n++;
        }
        return n;
      },
      barKey: (hit) => hit.npc,
      healthOf: (hit) => hit.npc && hit.npc.health,
      barPosition: (hit) => hit.npc && !hit.npc.inactive
        ? new THREE.Vector3(hit.npc.x, hit.npc.y + 2.05 * hit.npc.app.height, hit.npc.z) : null,
    };
    return this._barTarget;
  }

  /** Nó da calçada mais próximo (para quem "aparece" fora da rede, ex.: motorista que desceu). */
  nearestNode(x, z) {
    let best = this._usable[0], bd = Infinity;
    for (const i of this._usable) {
      const g = this.graph[i];
      const d = (g.x - x) ** 2 + (g.z - z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  /**
   * Usa um pedestre do conjunto (o mais longe do jogador, ninguém vê a troca) para virar uma
   * pessoa nova num ponto: o motorista arrancado do carro, quem desce de um ônibus...
   * Nada é criado: o pedestre muda de roupa (cores) e de lugar.
   * @param state 'down' (caiu), 'flee' (sai correndo) ou 'walk'
   */
  adopt(app, x, z, yaw = 0, { state = 'flee', from = null, downT = 1.3, say = null } = {}) {
    const ref = this.playerPos || { x, z };
    let best = null, bd = -1;
    for (const n of this.npcs) {
      if (n.inactive || n.state === 'talk' || n.adoptedT > 0) continue;
      const d = (n.x - ref.x) ** 2 + (n.z - ref.z) ** 2;
      if (d > bd) { bd = d; best = n; }
    }
    if (!best) return null;
    if (app) {
      best.app = { ...best.app, ...app };
      if (this.renderer.setAppearance) this.renderer.setAppearance(best.slot, best.app);
    }
    best.x = x; best.z = z; best.yaw = yaw;
    best.health.reset();
    best.curSpeed = 0;
    best.talkWith = null;
    best._far = false;
    best.adoptedT = 8;
    best.from = best.to = this.nearestNode(x, z);
    const src = from || { x, z };
    if (state === 'down') { best.state = 'down'; best.downT = downT; best.fleeFrom = { x: src.x, z: src.z }; }
    else if (state === 'flee') this._startFlee(best, src);
    else { best.state = 'walk'; this._pickNext(best); }
    if (say) this._say(best, say, 3);
    return best;
  }

  _respawn(n) {
    // renasce num nó longe do jogador/câmera (ninguém "ressuscita" na frente do jogador)
    const ref = this.playerPos || { x: 0, z: 0 };
    let idx = n.to;
    for (let tries = 0; tries < 30; tries++) {
      const cand = this._usable[Math.floor(this._rand() * this._usable.length)];
      const g = this.graph[cand];
      if (Math.hypot(g.x - ref.x, g.z - ref.z) > 120) { idx = cand; break; }
    }
    const node = this.graph[idx];
    n.x = node.x; n.z = node.z;
    n.from = n.to = idx;
    n.health.reset();
    n.state = 'walk';
    n.fleeFrom = null;
    n.calmT = 0;
    this._pickNext(n);
  }

  // --------------------------------------------------------------- navegação
  _neighbors(idx) { return this.graph[idx] ? this.graph[idx].edges : []; }

  _pickNext(n) {
    const edges = this._neighbors(n.to);
    if (!edges.length) { n.state = 'idle'; n.stateT = 3; return; }
    const options = edges.filter((e) => e.to !== n.from);
    const list = options.length ? options : edges;
    // prefere seguir reto; atravessa a rua com menos frequência
    let pick = list[Math.floor(this._rand() * list.length)];
    if (pick.crossing && this._rand() < 0.5 && list.length > 1) pick = list.find((e) => !e.crossing) || pick;
    n.from = n.to;
    n.to = pick.to;
  }

  _pickFleeTarget(n) {
    const edges = this._neighbors(n.to);
    if (!edges.length || !n.fleeFrom) return;
    let best = null, bestD = -Infinity;
    for (const e of edges) {
      const g = this.graph[e.to];
      const d = Math.hypot(g.x - n.fleeFrom.x, g.z - n.fleeFrom.z);
      if (d > bestD) { bestD = d; best = e; }
    }
    n.from = n.to;
    n.to = best.to;
  }

  // ------------------------------------------------------------------ diálogo
  _line(kind) {
    const h = this.hour ?? 12;
    let list = LINES[kind] || LINES.calm;
    if (kind === 'calm' && (h < 6 || h > 20) && this._rand() < 0.5) list = LINES.night;
    return list[Math.floor(this._rand() * list.length)];
  }

  _say(n, text, secs = 3.5) {
    n.bubble = text;
    n.bubbleT = secs;
  }

  nearest(pos, maxDist = 3) {
    let best = null, bd = maxDist;
    for (const n of this.npcs) {
      if (n.state === 'down' || n.state === 'dead' || n.inactive) continue;
      const d = Math.hypot(n.x - pos.x, n.z - pos.z);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }

  /** Conversa com o jogador: para, vira para ele e responde (IA local opcional). */
  async talkTo(n, playerPos, context = {}) {
    if (!n || n.state === 'flee' || n.state === 'down') return null;
    n.state = 'talk';
    n.talkT = 6;
    n.talkWith = 'player';
    n.yaw = Math.atan2(playerPos.x - n.x, playerPos.z - n.z);
    let text = this._line('calm');
    const ai = this.aiConfig;
    if (ai && ai.enabled && typeof fetch === 'function') {
      this._say(n, '...', 8);
      try {
        const prompt = `Você é ${n.name}, ${n.persona.desc}, pedestre da cidade de Nova Dracônia (jogo). ` +
          `São ${Math.floor(this.hour ?? 12)}h. ${context.armed ? 'O jogador está segurando uma arma e você está nervoso. ' : ''}` +
          'Responda em português do Brasil, em no máximo 18 palavras, puxando conversa com o jogador.';
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = setTimeout(() => ctrl && ctrl.abort(), ai.timeoutMs || 8000);
        const res = await fetch(ai.endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: ai.model, prompt, stream: false, options: { temperature: 0.8 } }),
          signal: ctrl ? ctrl.signal : undefined,
        });
        clearTimeout(timer);
        const data = await res.json();
        if (data && typeof data.response === 'string' && data.response.trim()) text = data.response.trim().slice(0, 160);
      } catch (_) { /* sem IA local: usa as falas prontas */ }
    }
    this._say(n, `${n.name}: ${text}`, 5.5);
    return text;
  }

  _bindKeys() {
    if (typeof window === 'undefined') return;
    window.addEventListener('keydown', (e) => {
      if ((e.key || '').toLowerCase() !== 't' || e.repeat) return;
      this.tryTalk();
    });
  }

  /** T (ou D-pad → no controle): conversa com o pedestre mais perto. Retorna true se começou. */
  tryTalk() {
    if (!this.canAct() || !this.playerPos) return false;
    const n = this.nearest(this.playerPos, 3.2);
    if (!n) return false;
    // conversa com legenda e 2 respostas (src/story/Conversations.js); sem ela, o balão antigo
    if (this.onTalk) this.onTalk(n);
    else this.talkTo(n, this.playerPos, { armed: this.playerArmed });
    return true;
  }

  // ------------------------------------------------------------------- update
  /**
   * @param dt   segundos (0 = congelado no editor)
   * @param ctx  { playerPos, playerArmed, motoPos, motoSpeed, motoYaw, camera, hour }
   */
  update(dt, ctx = {}) {
    this.playerPos = ctx.playerPos || null;
    this.playerArmed = !!ctx.playerArmed;
    this.hour = ctx.hour;
    const eye = ctx.camera ? ctx.camera.position : ctx.playerPos;
    const far2 = Number.isFinite(this.drawDist) ? this.drawDist * this.drawDist : Infinity;
    this._frame++;
    for (const n of this.npcs) {
      n._far = !!eye && (n.x - eye.x) ** 2 + (n.z - eye.z) ** 2 > far2;
    }
    if (dt > 0) {
      this.time += dt;
      const step = Math.min(dt, 0.05);
      // longe da câmera: pensa 1 a cada 4 quadros (com o tempo acumulado), economiza CPU
      for (const n of this.npcs) {
        if (n.inactive) continue;
        if (n._far) {
          n._acc = (n._acc || 0) + dt;
          if ((this._frame + n.id) % 4 !== 0) continue;
          this._think(n, Math.min(n._acc, 0.2), ctx);
          n._acc = 0;
        } else {
          this._think(n, step, ctx);
        }
      }
      this._separate(step, ctx);
    }
    for (const n of this.npcs) {
      const show = !n.inactive && !n._far;
      if (show !== n._shown) { n._shown = show; this.renderer.setVisible(n.slot, show); }
      if (!show) {
        if (n._wroteHidden) continue;   // matriz zerada já escrita
        n._wroteHidden = true;
      } else {
        n._wroteHidden = false;
      }
      n.y = this.city ? this.city.getSurfaceHeight(n.x, n.z) : 0;
      const animState = n.state === 'flee' ? 'flee' : (n.state === 'down' || n.state === 'dead') ? 'down' : n.state === 'talk' ? 'talk'
        : n.curSpeed > 2.5 ? 'run' : n.curSpeed > 0.2 ? 'walk' : 'idle';
      const rate = animState === 'walk' ? n.curSpeed * 4.2 : animState === 'run' || animState === 'flee' ? n.curSpeed * 2.6 : 2;
      n.phase += dt * rate;
      this.renderer.write(n.slot, { x: n.x, y: n.y, z: n.z, yaw: n.yaw, pose: poseFor(animState, n.phase, n.curSpeed) });
    }
    this.renderer.finish();
    this._updateBubbles(dt, ctx.camera);
  }

  _think(n, dt, ctx) {
    n.bubbleT = Math.max(0, n.bubbleT - dt);
    if (n.adoptedT > 0) n.adoptedT -= dt;
    const player = ctx.playerPos;

    if (n.state === 'dead') {
      n.curSpeed = 0;
      n.deadT -= dt;
      // só renasce quando ninguém está olhando (longe da câmera ou fora do alcance)
      if (n.deadT <= 0 && (n._far || !player || Math.hypot(n.x - player.x, n.z - player.z) > 60)) this._respawn(n);
      return;
    }

    if (n.state === 'down') {
      n.curSpeed = 0;
      n.downT -= dt;
      if (n.downT <= 0) this._startFlee(n, n.fleeFrom || n);
      return;
    }

    // moto vindo na direção do pedestre: desvia (pulo para o lado)
    if (ctx.motoPos && Math.abs(ctx.motoSpeed || 0) > 6) {
      const dx = n.x - ctx.motoPos.x, dz = n.z - ctx.motoPos.z;
      const d = Math.hypot(dx, dz);
      const fx = Math.sin(ctx.motoYaw || 0) * Math.sign(ctx.motoSpeed), fz = Math.cos(ctx.motoYaw || 0) * Math.sign(ctx.motoSpeed);
      const ahead = (dx * fx + dz * fz) / (d || 1);
      if (d < 9 && ahead > 0.75) {
        const side = dx * fz - dz * fx > 0 ? 1 : -1;
        n.x += fz * side * 5.5 * dt; n.z -= fx * side * 5.5 * dt;
        if (n.bubbleT <= 0) this._say(n, this._line('annoyed'), 2);
        // (carros têm o próprio atropelamento pelo retângulo do veículo: motoHitRadius = 0)
        if (d < (ctx.motoHitRadius ?? 1.6)) { this.hit(n, ctx.motoPos); return; }
      }
    }

    if (n.state === 'flee') {
      n.calmT -= dt;
      const armedNear = player && this.playerArmed && Math.hypot(n.x - player.x, n.z - player.z) < 22;
      if (armedNear) { n.calmT = Math.max(n.calmT, 6); n.fleeFrom = { x: player.x, z: player.z }; }
      if (n.calmT <= 0) { n.state = 'walk'; n.fleeFrom = null; }
      this._moveAlongGraph(n, dt, 4.6, true);
      return;
    }

    if (n.state === 'talk') {
      n.curSpeed = 0;
      n.talkT -= dt;
      if (n.talkWith === 'player' && player) n.yaw = Math.atan2(player.x - n.x, player.z - n.z);
      if (n.talkWith && n.talkWith !== 'player') n.yaw = Math.atan2(n.talkWith.x - n.x, n.talkWith.z - n.z);
      if (n.talkT <= 0) { n.state = 'walk'; n.talkWith = null; }
      return;
    }

    if (n.state === 'idle') {
      n.curSpeed = 0;
      n.stateT -= dt;
      if (player && Math.hypot(player.x - n.x, player.z - n.z) < 4) n.yaw = Math.atan2(player.x - n.x, player.z - n.z);
      if (n.stateT <= 0) n.state = 'walk';
      return;
    }

    // walk
    if (this._rand() < dt * 0.04) { n.state = 'idle'; n.stateT = 2 + this._rand() * 4; return; }
    if (this._rand() < dt * 0.05) {
      const other = this.npcs.find((o) => o !== n && !o.inactive && o.state === 'walk' && Math.hypot(o.x - n.x, o.z - n.z) < 2.6);
      if (other) {
        n.state = other.state = 'talk';
        n.talkT = other.talkT = 4 + this._rand() * 5;
        n.talkWith = other; other.talkWith = n;
        this._say(n, this._line('calm'));
        return;
      }
    }
    this._moveAlongGraph(n, dt, n.speed, false);
  }

  _moveAlongGraph(n, dt, speed, fleeing) {
    const target = this.graph[n.to];
    if (!target) return;
    // pequeno desvio lateral para não andarem todos na mesma linha
    const from = this.graph[n.from] || target;
    let ex = target.x - from.x, ez = target.z - from.z;
    const el = Math.hypot(ex, ez) || 1;
    ex /= el; ez /= el;
    const tx = target.x + -ez * n.lane, tz = target.z + ex * n.lane;
    const dx = tx - n.x, dz = tz - n.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.6) {
      if (fleeing) this._pickFleeTarget(n); else this._pickNext(n);
      return;
    }
    n.curSpeed = THREE.MathUtils.lerp(n.curSpeed, speed, Math.min(1, dt * 4));
    const stepLen = Math.min(d, n.curSpeed * dt);
    n.x += (dx / d) * stepLen;
    n.z += (dz / d) * stepLen;
    const yaw = Math.atan2(dx, dz);
    let diff = yaw - n.yaw;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    n.yaw += diff * Math.min(1, dt * 8);
  }

  /** Separação simples entre pedestres e do jogador (não se atravessam). */
  _separate(dt, ctx) {
    const list = this.npcs;
    for (let a = 0; a < list.length; a++) {
      const A = list[a];
      if (A.state === 'down' || A.state === 'dead' || A.inactive || A._far) continue;
      for (let b = a + 1; b < list.length; b++) {
        const B = list[b];
        if (B.state === 'down' || B.state === 'dead' || B.inactive || B._far) continue;
        const dx = B.x - A.x, dz = B.z - A.z;
        const d2 = dx * dx + dz * dz;
        if (d2 > 0.64 || d2 < 1e-6) continue;
        const d = Math.sqrt(d2), push = (0.8 - d) * 0.5;
        A.x -= (dx / d) * push; A.z -= (dz / d) * push;
        B.x += (dx / d) * push; B.z += (dz / d) * push;
      }
      if (ctx.playerPos) {
        const dx = A.x - ctx.playerPos.x, dz = A.z - ctx.playerPos.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.9 && d > 1e-4) {
          A.x += (dx / d) * (0.9 - d); A.z += (dz / d) * (0.9 - d);
          if (A.bubbleT <= 0 && A.state === 'walk' && this._rand() < 0.02) this._say(A, this._line('annoyed'), 2);
        }
      }
    }
  }

  // ---------------------------------------------------------- balões de fala
  _updateBubbles(dt, camera) {
    if (typeof document === 'undefined' || !camera) return;
    if (!this._bubbleRoot) {
      this._bubbleRoot = document.createElement('div');
      this._bubbleRoot.id = 'npc-bubbles';
      this._bubbleRoot.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:900;';
      document.body.appendChild(this._bubbleRoot);
      this._bubbleEls = new Map();
    }
    const v = this._tmpV || (this._tmpV = new THREE.Vector3());
    const w = window.innerWidth, h = window.innerHeight;
    for (const n of this.npcs) {
      let el = this._bubbleEls.get(n);
      const show = !n.inactive && n.bubble && n.bubbleT > 0 && camera.position.distanceTo(v.set(n.x, n.y + 2, n.z)) < 35;
      if (!show) { if (el) el.style.display = 'none'; continue; }
      if (!el) {
        el = document.createElement('div');
        el.style.cssText = 'position:absolute;transform:translate(-50%,-100%);background:rgba(15,23,42,.88);color:#fff;'
          + 'font:600 13px system-ui,sans-serif;padding:5px 9px;border-radius:10px;max-width:240px;text-align:center;'
          + 'border:1px solid rgba(255,255,255,.25);white-space:normal;';
        this._bubbleRoot.appendChild(el);
        this._bubbleEls.set(n, el);
      }
      v.set(n.x, n.y + 2.1 * n.app.height, n.z).project(camera);
      if (v.z > 1) { el.style.display = 'none'; continue; }
      el.style.display = 'block';
      el.style.left = `${(v.x * 0.5 + 0.5) * w}px`;
      el.style.top = `${(-v.y * 0.5 + 0.5) * h}px`;
      if (el.textContent !== n.bubble) el.textContent = n.bubble;
    }
  }
}
