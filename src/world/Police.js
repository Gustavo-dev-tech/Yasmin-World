import * as THREE from 'three';
import { LAYOUT } from './CityLayout.js';
import { Batch, kitMaterials, canvasTexture, texturedPlane } from './ShopKit.js';
import { randomAppearance } from './Humanoid.js';
import { Storage } from '../utils/Storage.js';

// =============================================================================
// Police — delegacias, viaturas e nível de procurado (estrelas), estilo GTA
// -----------------------------------------------------------------------------
// • 2 delegacias de verdade no centro (lotes reservados: CityLayout.police), com viaturas
//   estacionadas na frente. Viaturas = tipo 'policia' (VehicleTypes): sedã branco com faixas
//   "POLÍCIA", "190", giroflex vermelho/azul piscando e sirene (WebAudio).
// • Crimes dão estrelas (0–5): tiro em público 1 · atropelar 1 · roubar carro perto da polícia 1
//   · matar pedestre 2 (e sobe com mais mortes) · assalto à loja 2 · atirar no atendente 2 ·
//   matar atendente 3 · atacar policial/viatura 3 · matar policial 4 (e sobe).
// • Viaturas aparecem longe (fora da vista), andam pelas ruas com rota até o jogador (ignoram
//   o PARE com a sirene) e, perto, vão direto: param e os policiais descem. Com o jogador de
//   carro, colam e tentam fechar/bater.
// • 1 estrela: os policiais vêm PRENDER (sem atirar). 2: atiram se o jogador estiver armado ou
//   de carro. 3+: atiram sempre. Encostar no jogador andando/parado (ou no carro parado) = PRESO.
// • Despistar: ficar longe de todas as unidades por (9 + 3×estrelas) s. Em casa (safe house:
//   Casa de Gustavo e Yasmin) a polícia desiste depois de alguns segundos.
// • Preso, ou morto com estrelas: sai da cadeia (porta da delegacia mais perto) com 70% do
//   dinheiro e 90% da munição.
// Tudo é criado no início (delegacias, HUD); viaturas e policiais vêm dos pools (Regra de Ouro).
// =============================================================================

export const WANTED = {
  max: 5,
  cars: [0, 1, 2, 3, 4, 4],          // viaturas atrás do jogador
  maxFoot: [0, 2, 4, 6, 8, 10],      // policiais a pé, no máximo
  seeR: [0, 48, 56, 66, 76, 86],     // m: alguma unidade a esta distância "vê" o jogador
  evadeT: (lvl) => 9 + 3 * lvl,      // s longe de todas as unidades para despistar
  spawnMin: 70, spawnMax: 135,       // m: onde as viaturas aparecem
  spawnEvery: 3.5,                   // s entre uma viatura e outra
  knownT: 12,                        // s depois do crime em que a polícia sabe onde o jogador está
  patrols: 2,                        // viaturas patrulhando a cidade (no trânsito, giroflex desligado)
  patrolMin: 90, patrolMax: 210,     // m: onde as patrulhas aparecem
  arrestR: 1.9, arrestCarR: 3.0, arrestT: 1.3,
  keepMoney: 0.7, keepAmmo: 0.9,
  safeT: 3,                          // s escondido em casa até a polícia desistir
};

/**
 * Tolerância (Rodada 10): bater numa viatura ou ficar parado na frente dela não passa batido.
 * Cada incidente é um "aviso" (giroflex + sirene curta + fala do policial); `limit` avisos em
 * menos de `forget` s = 1 estrela (vêm prender). Batida forte conta 2; muito forte = estrela na hora.
 */
export const TOLERANCE = { limit: 3, forget: 45, bumpHard: 9, bumpWild: 15 };

export const POLICE_APP = { shirt: 0x1e3a6e, pants: 0x14192b, shoes: 0x0e0e10 };

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const STAR = '★';

export class Police {
  constructor({ scene = null, physics = null, city = null, vehicles = null, enemies = null, npcs = null, weapons = null,
    player = null, rand = Math.random } = {}) {
    this.scene = scene;
    this.physics = physics;
    this.city = city;
    this.vehicles = vehicles;
    this.enemies = enemies;
    this.npcs = npcs;
    this.weapons = weapons;
    this.player = player;
    this.rand = rand;
    // ganchos (main.js)
    this.toast = () => {};
    this.suppress = () => false;     // missão rodando: sem polícia
    this.isSafe = () => false;       // (pos) => está na safe house?
    this.fade = null;                // (meio, opts) => tela preta de transição
    this.onBusted = null;            // () => void   tira do carro/moto, guarda a arma
    this.onJail = null;              // (estação) => void   (interiores, sofá, celular...)
    this.domElement = null;          // canvas (preto e branco quando é preso)
    this.lights = null;              // LightRig: à noite o giroflex ilumina a rua
    // estado
    this.level = 0;
    this.heat = 0;                   // crimes acumulados no nível atual (sobe de nível)
    this.seen = false;
    this.lostT = 0;
    this.safeT = 0;
    this.lastSeen = null;
    this.time = 0;
    this.timeScale = 1;
    this.busted = null;
    this.pendingJail = null;
    this.arrestT = 0;
    this.units = [];
    this.officers = [];
    this.patrols = [];               // viaturas rodando pela cidade sem perseguir ninguém
    this.spawnT = 0;
    this.lastReason = '';
    this.stats = { crimes: 0, arrests: 0, jail: 0, copsKilled: 0, carsSpawned: 0, deployed: 0, maxLevel: 0 };
    this._seenCounters = null;
    this._lastP = null;
    this.playerSpeed = 0;
    this._gid = 9000;
    this.tol = { strikes: 0, lastT: -999, warnings: 0 };
    this._chirps = [];
    this.stations = (LAYOUT.police || []).map((d) => this._buildStation(d));
    this._parked = [];
    this._buildHUD();
    this._hookEnemies();
    this._hookVehicles();
  }

  get controlsPlayer() { return !!this.busted; }
  get wanted() { return this.level > 0; }

  // ================================================================== delegacias
  _buildStation(def) {
    const base = this.city ? this.city.getSurfaceHeight(def.x, def.z) : 0;
    const ry = def.face < 0 ? -Math.PI / 2 : Math.PI / 2;
    const g = new THREE.Group();
    g.name = `Delegacia_${def.id}`;
    g.position.set(def.x, base, def.z);
    g.rotation.y = ry;
    const st = { ...def, base, ry, group: g };
    const toWorld = (lx, lz, out = new THREE.Vector3()) => {
      const c = Math.cos(ry), s = Math.sin(ry);
      return out.set(def.x + lx * c + lz * s, base, def.z - lx * s + lz * c);
    };
    st.toWorld = toWorld;
    // saída da cadeia: no pátio, na frente da porta, olhando para a avenida. Longe o bastante da
    // fachada para a câmera (8 m atrás do personagem) ficar do lado de fora do prédio.
    st.door = toWorld(0, 14.8);
    st.yaw = ry;
    st.spots = [toWorld(6.6, 11.4), toWorld(9.6, 11.4)];     // vagas das viaturas (de frente para o prédio)
    st.spotYaw = ry + Math.PI;

    const M = kitMaterials();
    const B = new Batch();
    const BOX = new THREE.BoxGeometry(1, 1, 1);
    const CYL = new THREE.CylinderGeometry(1, 1, 1, 12);
    const box = (key, col, x, y, z, sx, sy, sz, rot = {}) => B.add(key, M[key], BOX, { x, y, z, sx, sy, sz, ...rot }, col);
    const cyl = (key, col, x, y, z, r, h) => B.add(key, M[key], CYL, { x, y, z, sx: r, sy: h, sz: r }, col);
    const W = 24, D = 16, H = 8.4, Z0 = -2;            // prédio: centro em z = -2, frente em z = 6
    const zf = Z0 + D / 2, zb = Z0 - D / 2, xr = W / 2;
    const WALL = 0xe4e7eb, BLUE = 0x1e3a6e, GLASS = 0x1b2a3b, DARK = 0x2a2d33;

    // ---- lote: asfalto do estacionamento, calçada da frente e faixas
    box('paint', 0x6d7077, 0, 0.012, 0, 34.6, 0.024, 33.6);
    box('paint', 0xc9c6bf, 0, 0.03, zf + 1.6, W + 2, 0.03, 3.2);
    for (const x of [5.1, 8.1, 11.1]) box('paint', 0xf2f2ee, x, 0.03, 11.4, 0.12, 0.012, 5.0);
    for (const x of [-5.1, -8.1, -11.1]) box('paint', 0xf2f2ee, x, 0.03, 11.4, 0.12, 0.012, 5.0);
    for (let x = -15; x <= 15; x += 2.5) if (Math.abs(x) > 4) cyl('metal', 0x2b2d33, x, 0.45, 16.4, 0.09, 0.9);

    // ---- prédio: paredes, faixa azul, platibanda
    box('paint', WALL, 0, H / 2, Z0, W, H, D);
    box('paint', BLUE, 0, 3.55, Z0, W + 0.06, 0.5, D + 0.06);
    box('paint', BLUE, 0, H + 0.25, Z0, W + 0.3, 0.5, D + 0.3);
    box('paint', 0xb9bec6, 0, 0.25, Z0, W + 0.08, 0.5, D + 0.08);              // rodapé de pedra
    // janelas (frente, lados e fundos), 2 andares
    const win = (x, y, z, w, h, ry2 = 0) => {
      box('gloss', GLASS, x, y, z, w, h, 0.06, { ry: ry2 });
      box('paint', 0xf4f5f7, x, y - h / 2 - 0.06, z, w + 0.16, 0.1, 0.14, { ry: ry2 });
    };
    for (let x = -10.5; x <= 10.5; x += 3) {
      if (Math.abs(x) > 3.5) win(x, 2.0, zf + 0.03, 2.0, 1.5);
      if (Math.abs(x) > 5.5) win(x, 5.6, zf + 0.03, 2.0, 1.5);
      win(x, 2.0, zb - 0.03, 2.0, 1.5);
      win(x, 5.6, zb - 0.03, 2.0, 1.5);
    }
    for (let z = Z0 - 6; z <= Z0 + 6; z += 3) {
      win(xr + 0.03, 5.6, z, 2.0, 1.5, Math.PI / 2);
      win(-xr - 0.03, 5.6, z, 2.0, 1.5, Math.PI / 2);
      // térreo do lado esquerdo: janelas gradeadas (carceragem)
      box('gloss', GLASS, -xr - 0.03, 2.1, z, 0.06, 1.0, 1.4);
      for (let k = -3; k <= 3; k++) box('metal', 0x3a3d42, -xr - 0.08, 2.1, z + k * 0.2, 0.04, 1.1, 0.04);
      win(xr + 0.03, 2.0, z, 2.0, 1.5, Math.PI / 2);
    }
    // ---- entrada: portas de vidro, marquise, colunas, degraus, luzes azul/vermelha
    box('glass', 0x9fc4dc, 0, 1.4, zf + 0.04, 4.2, 2.8, 0.08);
    box('metal', 0x8d9399, 0, 1.4, zf + 0.06, 0.08, 2.8, 0.1);
    box('metal', 0x8d9399, 0, 2.82, zf + 0.06, 4.3, 0.1, 0.12);
    for (const s of [-1, 1]) box('metal', 0x8d9399, s * 2.12, 1.4, zf + 0.06, 0.1, 2.8, 0.12);
    box('paint', 0xf2f3f5, 0, 3.15, zf + 1.5, 7.6, 0.3, 3.0);
    box('paint', BLUE, 0, 3.0, zf + 3.0, 7.6, 0.12, 0.06);
    for (const s of [-1, 1]) box('paint', 0xf2f3f5, s * 3.3, 1.5, zf + 2.7, 0.36, 3.0, 0.36);
    for (let k = 0; k < 3; k++) box('paint', 0xb9bec6, 0, 0.075 + k * 0.15, zf + 0.6 + (2 - k) * 0.38, 5.6 - k * 0.4, 0.15, 0.4 + (2 - k) * 0.76);
    box('glow', 0x3b82f6, -2.7, 2.2, zf + 0.06, 0.18, 0.5, 0.06);
    box('glow', 0xef4444, 2.7, 2.2, zf + 0.06, 0.18, 0.5, 0.06);
    box('glow', 0xdbe7ff, 0, 2.98, zf + 1.5, 6.6, 0.04, 2.4);                    // luz sob a marquise
    // ---- mastros com bandeiras
    const flags = [[0x009b3a, 0xfedf00], [0x1e3a6e, 0xffffff], [0xffffff, 0x1e3a6e]];
    flags.forEach(([a, b], i) => {
      const x = -12 + i * 1.6;
      cyl('metal', 0xd7dadf, x, 4.0, 14.2, 0.05, 8.0);
      box('fabric', a, x + 0.62, 7.3, 14.2, 1.2, 0.8, 0.02);
      box('fabric', b, x + 0.62, 7.3, 14.22, 0.5, 0.34, 0.02);
    });
    // ---- telhado: ar-condicionado, mastro de rádio
    box('metal', 0x9aa0a6, -6, H + 0.9, Z0 - 3, 2.2, 1.3, 1.6);
    box('metal', 0x9aa0a6, -2.5, H + 0.8, Z0 - 4, 1.6, 1.1, 1.4);
    cyl('metal', 0xc9cdd2, 7, H + 4.5, Z0 - 4, 0.08, 9);
    for (let k = 1; k <= 3; k++) box('metal', 0xc9cdd2, 7, H + 1.5 + k * 2.2, Z0 - 4, 0.9 - k * 0.2, 0.04, 0.04);
    box('glow', 0xff2020, 7, H + 9.05, Z0 - 4, 0.12, 0.12, 0.12);
    // ---- poste de luz do estacionamento
    cyl('metal', 0x3a3d42, 13.5, 3.2, 13.5, 0.08, 6.4);
    box('metal', 0x3a3d42, 12.9, 6.35, 13.5, 1.3, 0.1, 0.2);
    box('glow', 0xfff3d6, 12.4, 6.28, 13.5, 0.4, 0.04, 0.24);
    B.build(g);

    // ---- letreiro "POLÍCIA" + nome da delegacia (canvas; sem canvas vira azul liso)
    const signTex = canvasTexture(1024, 192, (c, w, h) => {
      const grd = c.createLinearGradient(0, 0, 0, h);
      grd.addColorStop(0, '#24467f'); grd.addColorStop(1, '#152c55');
      c.fillStyle = grd; c.fillRect(0, 0, w, h);
      c.strokeStyle = '#f4f5f2'; c.lineWidth = 6; c.strokeRect(6, 6, w - 12, h - 12);
      // distintivo (estrela no escudo)
      c.fillStyle = '#d4af37';
      c.beginPath(); c.moveTo(96, 26); c.lineTo(160, 50); c.lineTo(150, 128); c.lineTo(96, 168); c.lineTo(42, 128); c.lineTo(32, 50); c.closePath(); c.fill();
      c.fillStyle = '#152c55';
      c.beginPath();
      for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 18 : 40; c.lineTo(96 + Math.cos(a) * r, 92 + Math.sin(a) * r); }
      c.closePath(); c.fill();
      c.fillStyle = '#f4f5f2'; c.textAlign = 'left'; c.textBaseline = 'middle';
      c.font = 'bold 92px Arial Black, Arial, sans-serif'; c.fillText('POLÍCIA', 200, 78);
      c.font = 'bold 40px Arial, sans-serif'; c.fillStyle = '#cfe0ff'; c.fillText(def.name.toUpperCase() + '  ·  190', 204, 152);
    });
    const sign = texturedPlane(10, 1.875, signTex, 0x1e3a6e);
    sign.position.set(0, 5.05, zf + 0.05);
    sign.name = 'letreiro-policia';
    g.add(sign);
    if (this.scene) this.scene.add(g);

    // ---- física: o prédio é sólido (sem interior), colunas da marquise
    if (this.physics && this.physics.addStaticBox) {
      const c0 = toWorld(0, Z0);
      this.physics.addStaticBox({ x: W, y: H, z: D }, { x: c0.x, y: base + H / 2, z: c0.z }, ry);
      for (const s of [-1, 1]) {
        const p = toWorld(s * 3.3, zf + 2.7);
        this.physics.addStaticBox({ x: 0.36, y: 3.0, z: 0.36 }, { x: p.x, y: base + 1.5, z: p.z }, ry);
      }
    }
    // radar: pegada do prédio (azul)
    if (this.city && this.city._mapRects) {
      const c0 = toWorld(0, Z0);
      const turned = Math.abs(Math.sin(ry)) > 0.5;
      this.city._mapRects.push({ x: c0.x, z: c0.z, w: turned ? D : W, d: turned ? W : D, h: H, kind: 'policia' });
    }
    return st;
  }

  /** Viaturas estacionadas na frente das delegacias (main.js chama depois do VehicleSystem). */
  parkCars() {
    const VS = this.vehicles;
    if (!VS) return;
    for (const st of this.stations) {
      for (const p of st.spots) {
        const v = VS.spawn('policia', p.x, p.z, st.spotYaw, { role: 'parked', keep: true, label: 'Viatura da Polícia' });
        if (v) { v.stationCar = st.id; this._parked.push({ v, st, p }); }
      }
    }
  }

  /** Viatura da frente da delegacia roubada/destruída: volta para a vaga com o jogador longe. */
  _parkedTick(dt, P) {
    this._parkT = (this._parkT || 0) - dt;
    if (this._parkT > 0 || !this.vehicles) return;
    this._parkT = 10;
    const VS = this.vehicles;
    for (const rec of this._parked) {
      const v = rec.v;
      const ok = v && v.active && !v.burnt && v.stationCar === rec.st.id && Math.hypot(v.x - rec.p.x, v.z - rec.p.z) < 6;
      if (ok || VS.current === v || Math.hypot(P.x - rec.p.x, P.z - rec.p.z) < 120) continue;
      if (v && v.active && (v.burnt || Math.hypot(v.x - rec.p.x, v.z - rec.p.z) >= 6) && VS.current !== v) {
        if (v.stationCar === rec.st.id) { v.keep = false; v.stationCar = null; if (v.burnt) VS.despawn(v); }
      }
      if (VS._tooClose && VS._tooClose(rec.p.x, rec.p.z, 3)) continue;
      const nv = VS.spawn('policia', rec.p.x, rec.p.z, rec.st.spotYaw, { role: 'parked', keep: true, label: 'Viatura da Polícia' });
      if (nv) { nv.stationCar = rec.st.id; rec.v = nv; }
    }
  }

  nearestStation(pos) {
    let best = this.stations[0] || null, bd = Infinity;
    for (const st of this.stations) {
      const d = pos ? Math.hypot(st.door.x - pos.x, st.door.z - pos.z) : 0;
      if (d < bd) { bd = d; best = st; }
    }
    return best;
  }

  /** Porta da delegacia mais perto (para onde vai quem sai da cadeia). */
  jailPoint(pos) {
    const st = this.nearestStation(pos || (this.player && this.player.group.position));
    if (!st) return { x: 0, y: 0, z: 0 };
    const y = this.city ? this.city.getSurfaceHeight(st.door.x, st.door.z) : st.base;
    return { x: st.door.x, y, z: st.door.z, yaw: st.yaw, station: st, noFee: true };
  }

  // ================================================================== crimes
  /**
   * Um crime. stars = nível mínimo que ele dá. opts.add: soma +1 se já estiver procurado.
   */
  report(stars, reason = '', pos = null, opts = {}) {
    if (this.busted || this.suppress()) return false;
    const before = this.level;
    let lvl = Math.max(this.level, stars);
    if (opts.add && this.level > 0) lvl = Math.max(lvl, this.level + 1);
    if (opts.heat) {
      this.heat += opts.heat;
      if (this.heat >= 3 && this.level >= stars) { lvl = Math.max(lvl, this.level + 1); this.heat = 0; }
    }
    lvl = clamp(lvl, 0, WANTED.max);
    this.stats.crimes++;
    this.lastReason = reason;
    const P = pos || (this.player && this.player.group.position);
    if (P) this.lastSeen = { x: P.x, z: P.z };
    this.lostT = 0;
    // denúncia pelo rádio: por alguns segundos a polícia sabe onde o jogador está (as viaturas
    // que acabaram de sair vão direto até ele; o contador de "despistar" só começa depois)
    this.knownT = Math.max(this.knownT || 0, WANTED.knownT);
    if (lvl > before) {
      this.level = lvl;
      this.stats.maxLevel = Math.max(this.stats.maxLevel, lvl);
      if (before === 0) this._mobilizePatrols(P);
      this.spawnT = Math.min(this.spawnT, before === 0 ? 1.2 : 0.6);
      this.toast(`🚨 PROCURADO(A) ${STAR.repeat(lvl)}${reason ? ` — você ${reason}` : ''}`);
      this._flashT = 1.2;
    }
    return lvl > before;
  }

  /** Despistou / cumpriu pena: zera as estrelas e manda as unidades embora. */
  clear(silent = false, hard = false) {
    const had = this.level > 0;
    this.level = 0;
    this.heat = 0;
    this.arrestT = 0;
    this.lostT = 0;
    this.safeT = 0;
    this.knownT = 0;
    for (const u of this.units) {
      if (hard) this._removeUnit(u);
      else this._leave(u);
    }
    if (hard) this.units.length = 0;
    for (const e of this.officers) {
      if (hard) { if (this.enemies) this.enemies.release(e); }
      else { e.hostile = false; e.state = 'idle'; e._leaveT = 0; }
    }
    if (hard) this.officers.length = 0;
    if (had && !silent) this.toast('😎 Você despistou a polícia!');
  }

  _hookEnemies() {
    const E = this.enemies;
    if (!E) return;
    const prevKill = E.onKill, prevHurt = E.onHurt;
    E.onKill = (e) => {
      if (prevKill) prevKill(e);
      if (e.T && e.T.police) {
        this.stats.copsKilled++;
        this.report(4, 'matou um policial', { x: e.x, z: e.z }, { add: true });
      } else if (this._policeNear({ x: e.x, z: e.z }, 60)) {
        this.report(2, 'matou alguém na frente da polícia', { x: e.x, z: e.z }, { heat: 1 });
      }
    };
    E.onHurt = (e, dealt, info) => {
      if (prevHurt) prevHurt(e, dealt, info);
      if (e.T && e.T.police && (info.weapon || info.explosion || info.melee)) {
        e._attacked = true;
        if (e.health.alive) this.report(3, 'atacou um policial', { x: e.x, z: e.z });
      }
    };
  }

  _hookVehicles() {
    const VS = this.vehicles;
    if (!VS) return;
    const prevHit = VS.onVehicleHit;
    VS.onVehicleHit = (v, amount, info) => {
      if (prevHit) prevHit(v, amount, info);
      if (v.police) this.report(3, 'atirou numa viatura', { x: v.x, z: v.z });
    };
    VS.onPoliceEject = (v, p, driverApp = null) => {
      // o policial do volante desce e vai para cima de quem roubou a viatura
      const app = driverApp || (v.driver && v.driver.app) || null;
      v.driver = null;
      if (v.ai) VS.ai.detach(v);
      v.role = 'free';
      v.siren = false;
      v.patrol = false;
      const u = this.units.find((o) => o.v === v);
      if (u) { u.stolen = true; this._removeUnit(u, { keepCar: true }); this.units.splice(this.units.indexOf(u), 1); }
      const e = this._spawnOfficer(p.x, p.z, v.yaw, null, app);
      if (e) e._attacked = true;
      this.report(Math.max(2, this.level), 'roubou uma viatura', p, { add: this.level >= 2 });
    };
    // tolerância: batida do carro/moto do jogador numa viatura e jogador parado na frente dela
    const prevBump = VS.onPlayerBump, prevHonk = VS.onHonkAtPlayer;
    VS.onPlayerBump = (v, imp) => { if (prevBump) prevBump(v, imp); if (v.police) this.bumped(v, imp); };
    VS.onHonkAtPlayer = (v) => { if (prevHonk) prevHonk(v); if (v.police) this.blocked(v); };
  }

  // ================================================================== tolerância
  /** O jogador bateu numa viatura (imp = velocidade do impacto, m/s). */
  bumped(v, imp = 3) {
    if (this.busted || this.suppress()) return;
    const at = { x: v.x, z: v.z };
    if (this.level > 0) { this.report(this.level, 'bateu numa viatura', at, { heat: 1 }); return; }
    if (imp >= TOLERANCE.bumpWild) { this._chirp(v); this.report(1, 'bateu com tudo numa viatura', at); this.tol.strikes = 0; return; }
    this._strike(v, imp >= TOLERANCE.bumpHard ? 2 : 1, 'bateu numa viatura', [
      '🚓 Policial: "Ei! Olha a batida na viatura!"',
      '🚓 Policial: "Bateu de novo? Mais uma e você vai preso(a)!"',
    ]);
  }

  /** O jogador está parado na frente de uma viatura (a buzina tocou). */
  blocked(v) {
    if (this.busted || this.suppress() || this.level > 0) return;
    this._strike(v, 1, 'atrapalhou a viatura', [
      '🚓 Policial: "Saia da frente da viatura, por favor."',
      '🚓 Policial: "Último aviso: saia da frente ou vai ser detido(a)!"',
    ]);
  }

  _strike(v, n, reason, lines) {
    const T = this.tol;
    if (this.time - T.lastT > TOLERANCE.forget) T.strikes = 0;
    T.lastT = this.time;
    T.strikes += n;
    T.warnings++;
    this._chirp(v);
    if (T.strikes >= TOLERANCE.limit) {
      T.strikes = 0;
      this.report(1, reason, { x: v.x, z: v.z });
      return;
    }
    const left = TOLERANCE.limit - T.strikes;
    this.toast(`${lines[Math.min(lines.length - 1, T.strikes - 1)]}  (aviso · ${left === 1 ? 'mais 1 e é prisão' : `faltam ${left}`})`);
  }

  /** Giroflex aceso ~1,2 s + "whoop" da sirene. */
  _chirp(v) {
    if (!v) return;
    if (!v.siren) { v.siren = true; this._chirps.push({ v, t: 1.2 }); }
    if (typeof window === 'undefined') return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ac = this._chirpAC || (this._chirpAC = new AC());
      const t0 = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(620, t0);
      o.frequency.linearRampToValueAtTime(1450, t0 + 0.22);
      o.frequency.linearRampToValueAtTime(700, t0 + 0.5);
      g.gain.setValueAtTime(0.05, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.55);
      o.connect(g).connect(ac.destination);
      o.start(t0); o.stop(t0 + 0.6);
    } catch (_) { /* sem áudio */ }
  }

  _chirpTick(dt) {
    if (!this._chirps.length) return;
    for (const c of this._chirps) {
      c.t -= dt;
      // a viatura virou unidade (perseguição): o giroflex fica ligado
      if (c.t <= 0 && !this.units.some((u) => u.v === c.v)) c.v.siren = false;
    }
    this._chirps = this._chirps.filter((c) => c.t > 0);
  }

  /** Lê os contadores dos outros sistemas (tiros, mortes, atropelos, carros roubados). */
  _watchCrimes(ctx) {
    const W = this.weapons, N = this.npcs, VS = this.vehicles;
    const now = {
      shots: W && W.stats ? W.stats.shots : 0,
      kills: N ? N.playerKills || 0 : 0,
      hit: VS && VS.stats ? VS.stats.peopleHit || 0 : 0,
      jacked: VS && VS.stats ? VS.stats.jacked || 0 : 0,
    };
    const was = this._seenCounters;
    this._seenCounters = now;
    if (!was) return;
    const P = ctx.playerPos;
    if (now.shots > was.shots && P && (this._witnesses(P, 40) || this._policeNear(P, 80))) this.report(1, 'disparou uma arma em público', P);
    if (now.kills > was.kills) this.report(2, now.kills - was.kills > 1 ? 'matou pedestres' : 'matou um pedestre', P, { heat: now.kills - was.kills });
    if (now.hit > was.hit) this.report(1, 'atropelou um pedestre', P);
    if (now.jacked > was.jacked && P && this._policeNear(P, 50)) this.report(1, 'roubou um carro na frente da polícia', P);
  }

  _witnesses(P, r) {
    const N = this.npcs;
    if (!N || !N.npcs) return false;
    const r2 = r * r;
    for (const n of N.npcs) {
      if (n.inactive || n._far || n.state === 'dead') continue;
      if ((n.x - P.x) ** 2 + (n.z - P.z) ** 2 < r2) return true;
    }
    return false;
  }

  _policeNear(P, r) {
    const r2 = r * r;
    for (const u of this.units) if (u.v.active && (u.v.x - P.x) ** 2 + (u.v.z - P.z) ** 2 < r2) return true;
    for (const v of this.patrols) if (v.active && (v.x - P.x) ** 2 + (v.z - P.z) ** 2 < r2) return true;
    for (const { v } of this._parked) if (v.active && (v.x - P.x) ** 2 + (v.z - P.z) ** 2 < r2) return true;
    for (const e of this.officers) if (e.active && e.state !== 'dead' && (e.x - P.x) ** 2 + (e.z - P.z) ** 2 < r2) return true;
    return false;
  }

  // ================================================================== unidades
  _copApp() { return { ...randomAppearance(this.rand), ...POLICE_APP }; }

  _spawnOfficer(x, z, yaw, unit, app = null) {
    const E = this.enemies;
    if (!E) return null;
    const max = WANTED.maxFoot[Math.max(1, this.level)] || 2;
    if (this.officers.filter((o) => o.active && o.state !== 'dead').length >= max + 2) return null;
    const e = E.spawn('policia', x, z, yaw, { group: unit ? unit.gid : ++this._gid, tag: 'policia', unit, gun: 'pistola' });
    if (!e) return null;
    if (app) { e.app = { ...e.app, ...app, ...POLICE_APP }; E.crowd.setAppearance(e.slot, e.app); }
    e.hostile = false;
    e.state = 'idle';
    e._attacked = false;
    e._leaveT = 0;
    this.officers.push(e);
    return e;
  }

  _spawnCar(P) {
    const VS = this.vehicles;
    if (!VS || !VS.graph) return null;
    let pick = null;
    for (let tries = 0; tries < 40 && !pick; tries++) {
      const { lane, s } = VS.graph.randomRoadPoint(this.rand);
      const p = VS.graph.pointAt(lane, s, {});
      const d = Math.hypot(p.x - P.x, p.z - P.z);
      if (d < WANTED.spawnMin || d > WANTED.spawnMax) continue;
      if (tries < 30 && VS._visible && VS._visible(p.x, p.z, 4)) continue;
      if (VS._tooClose && VS._tooClose(p.x, p.z, 9)) continue;
      pick = { lane, s, p };
    }
    if (!pick) return null;
    const app = this._copApp();
    const v = VS.spawn('policia', pick.p.x, pick.p.z, Math.atan2(pick.p.dx, pick.p.dz), { role: 'police', keep: true, driver: app, siren: true });
    if (!v) return null;
    VS.ai.place(v, pick.lane, pick.s, pick.lane.speed * 0.9);
    const u = { v, gid: ++this._gid, app, state: 'chase', t: 0, stuckT: 0, stopT: 0, crew: 2, tick: 0 };
    v.ai.target = { x: P.x, z: P.z };
    v.ai.emergency = true;
    this.units.push(u);
    this.stats.carsSpawned++;
    return u;
  }

  /** Patrulhas: viaturas no trânsito (giroflex desligado). O VehicleSystem some com elas longe. */
  _patrolTick(dt, P) {
    const VS = this.vehicles;
    if (!VS || !VS.graph) return;
    this.patrols = this.patrols.filter((v) => v.active && v.patrol && !v.burnt && VS.current !== v);
    this._patrolT = (this._patrolT || 0) - dt;
    if (this._patrolT > 0) return;
    this._patrolT = 2.5;
    if (this.level > 0 || this.suppress() || this.patrols.length >= WANTED.patrols) return;
    for (let tries = 0; tries < 30; tries++) {
      const { lane, s } = VS.graph.randomRoadPoint(this.rand);
      const p = VS.graph.pointAt(lane, s, {});
      const d = Math.hypot(p.x - P.x, p.z - P.z);
      if (d < WANTED.patrolMin || d > WANTED.patrolMax) continue;
      if (VS._visible && VS._visible(p.x, p.z, 4)) continue;
      if (VS._tooClose && VS._tooClose(p.x, p.z, 12)) continue;
      const app = this._copApp();
      const v = VS.spawn('policia', p.x, p.z, Math.atan2(p.dx, p.dz), { role: 'traffic', driver: app });
      if (!v) return;
      VS.ai.place(v, lane, s, lane.speed * 0.7);
      v.speedMul = 0.85;
      v.patrol = true;
      this.patrols.push(v);
      this.stats.patrols = (this.stats.patrols || 0) + 1;
      return;
    }
  }

  /** Crime: as patrulhas por perto ligam a sirene e entram na perseguição. */
  _mobilizePatrols(P) {
    for (const v of this.patrols) {
      if (!v.active || v.burnt || (this.vehicles && this.vehicles.current === v)) continue;
      v.patrol = false;
      v.keep = true;
      v.role = 'police';
      v.siren = true;
      v.speedMul = 1;
      if (!v.driver) v.driver = { app: this._copApp() };
      const u = { v, gid: ++this._gid, app: v.driver.app, state: 'chase', t: 0, stuckT: 0, stopT: 0, crew: 2, tick: 0 };
      this.units.push(u);
      if (P) this._toLane(u, P);
    }
    this.patrols.length = 0;
  }

  _removeUnit(u, { keepCar = false } = {}) {
    const v = u.v;
    if (!keepCar && v && v.active && this.vehicles && this.vehicles.current !== v) {
      v.keep = false;
      this.vehicles.despawn(v);
    }
  }

  _leave(u) {
    const v = u.v;
    u.state = 'leave';
    u.t = 0;
    if (!v || !v.active) return;
    v.siren = false;
    v.script = null;
    if (v.ai) { v.ai.target = null; v.ai.emergency = false; }
    else this._toLane(u, null);
  }

  /** Volta para as ruas (IA de faixa) sem teleporte; com alvo, escolhe as saídas na direção dele. */
  _toLane(u, T) {
    const v = u.v, VS = this.vehicles;
    if (v.script) v.script = null;
    if (!v.ai && VS && VS.graph) {
      const near = VS.graph.nearestLane(v.x, v.z, v.yaw, 14) || VS.graph.nearestLane(v.x, v.z, null, 18);
      if (near) v.ai = { lane: near.lane, s: near.s, next: null, granted: null, queuedAt: null, stoppedT: 0, waitT: 0, crashT: 0, blockedT: 0, honkT: 0, occupying: null, lat: 0 };
    }
    if (v.ai) {
      v.ai.target = T ? { x: T.x, z: T.z } : null;
      v.ai.emergency = !!T;
      v.ai.lost = false;
    }
  }

  /** Direto para um ponto (sai da faixa). */
  _direct(u, x, z, speed, stop, onArrive = null) {
    const v = u.v, VS = this.vehicles;
    if (v.ai && VS) VS.ai.detach(v);
    if (!v.script || v.script.done && !v.script.hold) v.script = { x, z, speed, stopDist: stop, onArrive };
    else { v.script.x = x; v.script.z = z; v.script.speed = speed; v.script.stopDist = stop; v.script.onArrive = onArrive; }
  }

  /** Os policiais descem da viatura (motorista e carona). */
  _deploy(u) {
    const v = u.v;
    if (!v || !v.active || u.state === 'deployed') return;
    u.state = 'deployed';
    u.t = 0;
    v.driver = null;
    if (v.ai && this.vehicles) this.vehicles.ai.detach(v);
    // fica parada no lugar, giroflex ligado
    v.script = { x: v.x, z: v.z, speed: 0, stopDist: 50, done: true, hold: true };
    const T = v.T;
    for (const side of [1, -1]) {
      if (u.crew <= 0) break;
      const p = new THREE.Vector3(T.entry[0] * side * 1.1, 0, T.entry[2]).applyMatrix4(v.matrix);
      const e = this._spawnOfficer(p.x, p.z, v.yaw + side * Math.PI / 2, u, side > 0 ? u.app : null);
      if (e) { u.crew--; this.stats.deployed++; }
    }
    v.doorLT = 1;
    setTimeout(() => { if (v.active) v.doorLT = 0; }, 900);
  }

  /** Jogador fugiu de carro: os policiais perto da viatura voltam para ela e a perseguição continua. */
  _reboard(u) {
    const v = u.v;
    let back = 0;
    for (const e of this.officers) {
      if (!e.active || e.unit !== u || e.state === 'dead') continue;
      if (Math.hypot(e.x - v.x, e.z - v.z) < 14) { if (this.enemies) this.enemies.release(e); back++; }
    }
    this.officers = this.officers.filter((e) => e.active);
    if (!back && u.crew <= 0) return;   // ninguém para dirigir: a viatura fica
    u.crew += back;
    v.driver = { app: u.app };
    if (this.vehicles) this.vehicles.drivers.setAppearance(v.crowdSlot, u.app);
    v.siren = true;
    u.state = 'chase';
    u.t = 0;
    this._toLane(u, this.lastSeen);
  }

  // ================================================================== quadro
  /**
   * @param ctx { playerPos, inVehicle, vehicle, mounted, vehSpeed, armed, aiming, dead, camera, realDt, playing }
   */
  update(dt, ctx = {}) {
    const realDt = ctx.realDt ?? dt;
    if (this.busted) { this._updateBusted(realDt); this._hud(realDt); return; }
    const P = ctx.playerPos;
    this._watchCrimes(ctx);
    if (this.suppress() && this.level > 0) this.clear(true);
    // velocidade do jogador (qualquer modo: a pé, carro, moto)
    if (P && dt > 0) {
      if (this._lastP) {
        const sp = Math.hypot(P.x - this._lastP.x, P.z - this._lastP.z) / dt;
        this.playerSpeed += (Math.min(sp, 80) - this.playerSpeed) * Math.min(1, dt * 8);
      }
      this._lastP = { x: P.x, z: P.z };
    }
    if (!(dt > 0) || !P) { this._hud(realDt); return; }
    this.time += dt;
    this._chirpTick(dt);

    // ---- a polícia vê o jogador?
    const seeR = WANTED.seeR[this.level] || 0;
    let nearest = Infinity;
    for (const u of this.units) if (u.v.active && u.state !== 'leave') nearest = Math.min(nearest, Math.hypot(u.v.x - P.x, u.v.z - P.z));
    for (const e of this.officers) if (e.active && e.state !== 'dead') nearest = Math.min(nearest, Math.hypot(e.x - P.x, e.z - P.z));
    this.nearestUnit = nearest;
    this.knownT = Math.max(0, (this.knownT || 0) - dt);
    if (this.level > 0) {
      // sem nenhuma unidade por perto (e passada a denúncia) as estrelas piscam: as viaturas vão
      // ao último ponto visto
      this.seen = nearest < seeR || this.knownT > 0;
      if (this.seen) { this.lostT = 0; this.lastSeen = { x: P.x, z: P.z }; }
      else {
        this.lostT += dt;
        if (this.lostT > WANTED.evadeT(this.level)) this.clear(false);
      }
      // safe house: escondido(a) em casa, a polícia desiste
      const safe = this.isSafe(P);
      if (safe && nearest > 14) {
        this.safeT += dt;
        if (this.safeT > WANTED.safeT) { this.clear(true); this.toast('🏠 Você se escondeu na Casa de Gustavo e Yasmin. A polícia desistiu de você.'); }
      } else this.safeT = 0;
      this._safe = safe;
    } else {
      this.seen = false;
      this._safe = false;
    }

    // ---- novas viaturas
    if (this.level > 0) {
      this.spawnT -= dt;
      const alive = this.units.filter((u) => u.state !== 'leave' && u.v.active && !u.v.burnt).length;
      if (this.spawnT <= 0 && alive < WANTED.cars[this.level]) {
        this.spawnT = WANTED.spawnEvery;
        this._spawnCar(this.seen ? P : (this.lastSeen || P));
      }
    }

    // ---- viaturas
    for (const u of this.units) this._unitTick(u, dt, ctx, P);
    this.units = this.units.filter((u) => !u.gone);
    this._parkedTick(dt, P);
    this._patrolTick(dt, P);

    // ---- policiais a pé (estado, mira, prisão)
    this._officersTick(dt, ctx, P);

    this._siren(ctx);
    this._glow(ctx);
    this._hud(realDt);
  }

  /** À noite o giroflex da viatura mais perto ilumina a rua (as 2 luzes fixas do LightRig). */
  _glow(ctx) {
    const L = this.lights;
    if (!L || !(ctx.night > 0.35) || ctx.indoors) return;
    const cam = ctx.camera ? ctx.camera.position : ctx.playerPos;
    if (!cam) return;
    let best = null, bd = 70;
    for (const u of this.units) {
      const v = u.v;
      if (!v.active || !v.siren || v.burnt) continue;
      const d = Math.hypot(v.x - cam.x, v.z - cam.z);
      if (d < bd) { bd = d; best = v; }
    }
    if (!best || !best.matrix) return;
    const R = this.vehicles && this.vehicles.renderer;
    const t = R ? R.time : this.time;
    const on = (k) => (R ? R.sirenLevel(best, k, t) > 0.5 : k === 0);
    const m = best.matrix.elements;
    const at = (x, y, z) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
    const y = best.T.H + 0.4;
    L.request([at(0.7, y, 0), at(-0.7, y, 0)], 40 * ctx.night, {
      colors: [0xff2a1a, 0x2a5bff], levels: [on(0) ? 1 : 0.04, on(1) ? 1 : 0.04], distance: 18,
    });
  }

  _unitTick(u, dt, ctx, P) {
    const v = u.v, VS = this.vehicles;
    u.t += dt;
    if (!v.active || v.burnt) {
      if (u.state !== 'leave') u.state = 'leave';
      if (!v.active || (v.burnt && u.t > 20)) { if (v.active) this._removeUnit(u); u.gone = true; }
      return;
    }
    if (VS && VS.current === v) { u.gone = true; v.siren = false; return; }   // o jogador pegou a viatura
    const dP = Math.hypot(v.x - P.x, v.z - P.z);
    if (u.state === 'leave') {
      const vis = VS && VS._visible ? VS._visible(v.x, v.z, 4) : false;
      if ((dP > 70 && !vis) || u.t > 45) { this._removeUnit(u); u.gone = true; }
      return;
    }
    if (this.level === 0) { this._leave(u); return; }
    u.tick -= dt;
    if (u.tick > 0) return;
    u.tick = 0.25;
    const onFoot = !ctx.inVehicle && !ctx.mounted;
    const T = this.seen ? P : (this.lastSeen || P);
    const dT = Math.hypot(T.x - v.x, T.z - v.z);
    // presa/encalhada longe da vista: reaparece em outro lugar
    if (u.state !== 'deployed' && Math.abs(v.speed) < 0.6) u.stuckT += 0.25; else u.stuckT = 0;
    if (u.stuckT > 7 && dP > 35 && !(VS && VS._visible && VS._visible(v.x, v.z, 4))) {
      this._removeUnit(u);
      u.gone = true;
      return;
    }
    if (this._safe) {
      // jogador em casa: a viatura para na rua (não invade o lote)
      if (dP < 30) this._direct(u, v.x, v.z, 0, 50);
      return;
    }
    if (u.state === 'chase') {
      if (onFoot && this.seen && dT < 36) {
        u.state = 'arrive';
        this._direct(u, T.x, T.z, 12, 6.5, () => this._deploy(u));
        return;
      }
      if (!onFoot && this.seen && dT < 55) {
        const pv = ctx.vehicle;
        const lead = pv ? clamp(dT / 25, 0, 1) * 0.8 : 0;
        const tx = T.x + (pv ? (pv.vx || 0) * lead : 0), tz = T.z + (pv ? (pv.vz || 0) * lead : 0);
        this._direct(u, tx, tz, 34, 0.4);
        if ((ctx.vehSpeed || 0) < 1.5 && dT < 13) { u.stopT += 0.25; if (u.stopT > 1.2) { v.script = { x: v.x, z: v.z, speed: 0, stopDist: 50, done: true, hold: true }; this._deploy(u); } }
        else u.stopT = 0;
        return;
      }
      this._toLane(u, T);
      return;
    }
    if (u.state === 'arrive') {
      if (!onFoot || !this.seen || dT > 60) { u.state = 'chase'; this._toLane(u, T); return; }
      // travou numa esquina/poste: os policiais descem e vão a pé
      if (u.stuckT > 2.5) { this._deploy(u); return; }
      if (v.script && !v.script.done) { v.script.x = T.x; v.script.z = T.z; }
      else if (!v.script || v.script.done) this._deploy(u);
      return;
    }
    if (u.state === 'deployed') {
      if (!onFoot && dT > 28) this._reboard(u);
    }
  }

  _officersTick(dt, ctx, P) {
    const E = this.enemies;
    let close = false;
    const onFoot = !ctx.inVehicle && !ctx.mounted;
    for (const e of this.officers) {
      if (!e.active) continue;
      if (e.state === 'dead') continue;
      const d = Math.hypot(e.x - P.x, e.z - P.z);
      // apontar a arma para um policial já é crime (Enemies.provoke liga "hostile" sozinho)
      if (e.hostile && !e._wantHostile && e.aimedT > 0.7 && this.level < 2) this.report(2, 'apontou a arma para um policial', { x: e.x, z: e.z });
      if (this.level === 0) {
        // sem estrelas: guarda a arma e vai embora (some longe da vista)
        e.hostile = false;
        e.state = 'idle';
        const u = e.unit;
        e.approach = u && u.v && u.v.active ? { x: u.v.x, z: u.v.z, speed: 1.6, stop: 1.5, face: false } : null;
        e._leaveT = (e._leaveT || 0) + dt;
        const vis = this.vehicles && this.vehicles._visible ? this.vehicles._visible(e.x, e.z, 1.5) : false;
        if ((d > 45 && !vis) || e._leaveT > 30) { if (E) E.release(e); }
        continue;
      }
      const armed = !!ctx.armed;
      const shoot = !this._safe && (this.level >= 3 || e._attacked || (this.level >= 2 && (armed || !onFoot)));
      e._wantHostile = shoot;
      e.hostile = shoot;
      e.state = shoot ? 'combat' : 'idle';
      if (this._safe) e.approach = null;
      else if (!shoot) {
        // vem prender: corre de longe, chega andando
        const tx = ctx.inVehicle && ctx.vehicle ? ctx.vehicle.x : P.x, tz = ctx.inVehicle && ctx.vehicle ? ctx.vehicle.z : P.z;
        e.approach = { x: tx, z: tz, speed: d > 7 ? 4.8 : 2.2, stop: onFoot ? 1.1 : 2.2 };
      } else e.approach = null;
      // longe demais (jogador fugiu): some quando ninguém está vendo
      if (d > 110 && !(this.vehicles && this.vehicles._visible && this.vehicles._visible(e.x, e.z, 1.5))) { if (E) E.release(e); continue; }
      // prisão: encostou e o jogador está parado/andando (ou no carro parado)
      if (!ctx.dead && !this._safe) {
        const slowFoot = onFoot && this.playerSpeed < 2.9 && !ctx.aiming;
        const stoppedCar = !onFoot && (ctx.vehSpeed || 0) < 1.2;
        if ((slowFoot && d < WANTED.arrestR) || (stoppedCar && d < WANTED.arrestCarR)) close = true;
      }
    }
    this.officers = this.officers.filter((e) => e.active);
    if (close) this.arrestT += dt; else this.arrestT = Math.max(0, this.arrestT - dt * 1.5);
    if (this.arrestT > WANTED.arrestT && this.level > 0) this.bust();
  }

  // ================================================================== preso
  bust() {
    if (this.busted) return;
    this.busted = { t: 0, jailed: false };
    this.stats.arrests++;
    this.arrestT = 0;
    if (this.onBusted) this.onBusted();
    if (this._bustEl) this._bustEl.classList.add('on');
    if (this.domElement) this.domElement.classList.add('nd-wasted');
    for (const e of this.officers) { e.hostile = false; e.state = 'idle'; e.approach = null; }
  }

  _updateBusted(realDt) {
    const B = this.busted;
    B.t += realDt;
    this.timeScale += ((B.t < 3 ? 0.35 : 1) - this.timeScale) * Math.min(1, realDt * 4);
    if (B.t > 3.0 && !B.jailed) {
      B.jailed = true;
      const go = () => this._jail('preso');
      if (!(this.fade && this.fade(go, { dur: 500, hold: 700, text: 'DELEGACIA' }))) go();
    }
    if (B.t > 4.6) {
      this.busted = null;
      this.timeScale = 1;
      if (this._bustEl) this._bustEl.classList.remove('on');
      if (this.domElement) this.domElement.classList.remove('nd-wasted');
    }
  }

  _jail(kind) {
    const pl = this.player;
    const st = this.nearestStation(pl && pl.group.position);
    const msg = this.serveSentence(kind, st);
    if (pl && st) {
      const y = this.city ? this.city.getSurfaceHeight(st.door.x, st.door.z) : st.base;
      if (pl.placeAt) pl.placeAt(st.door.x, y, st.door.z);
      if (pl.group) pl.group.rotation.set(0, st.yaw, 0);
    }
    if (this.onJail) this.onJail(st);
    this.toast(msg);
  }

  /** O jogador morreu: com estrelas, renasce saindo da cadeia (PlayerHealth.getRespawn). */
  onPlayerDeath() {
    if (this.level > 0 && !this.suppress()) this.pendingJail = { kind: 'morto' };
  }

  /** Paga a pena: fica com 70% do dinheiro e 90% da munição; estrelas zeradas. Retorna a mensagem. */
  serveSentence(kind = 'preso', st = null) {
    const before = Storage.getMoney();
    const lose = Math.floor(before * (1 - WANTED.keepMoney));
    if (lose > 0) Storage.addMoney(-lose);
    const ammo = this.weapons && this.weapons.scaleAmmo ? this.weapons.scaleAmmo(WANTED.keepAmmo) : null;
    this.clear(true, true);
    this.pendingJail = null;
    this.stats.jail++;
    const station = st || this.nearestStation(this.player && this.player.group.position);
    const name = station ? station.name : 'Delegacia';
    this.lastSentence = { kind, moneyBefore: before, moneyAfter: Storage.getMoney(), ammo };
    const why = kind === 'morto' ? 'A polícia te pegou' : 'Você foi preso(a)';
    return `🚔 ${why}. Saiu da cadeia (${name}) com $${Storage.getMoney()} (70% do dinheiro) e 90% da munição.`;
  }

  // ================================================================== radar e sirene
  /** Pontos azuis no radar: viaturas em serviço. */
  blips() {
    const out = [];
    for (const u of this.units) if (u.v.active && !u.v.burnt) out.push({ x: u.v.x, z: u.v.z, color: '#3b82f6' });
    return out;
  }

  _siren(ctx) {
    let best = Infinity;
    const cam = ctx.camera ? ctx.camera.position : ctx.playerPos;
    if (cam) for (const u of this.units) if (u.v.active && u.v.siren) best = Math.min(best, Math.hypot(u.v.x - cam.x, u.v.z - cam.z));
    const W = typeof window !== 'undefined' ? window : null;
    if (!W || !(W.AudioContext || W.webkitAudioContext)) return;
    if (!this._sir) {
      if (best > 140) return;
      try {
        const ac = new (W.AudioContext || W.webkitAudioContext)();
        const o = ac.createOscillator(), lfo = ac.createOscillator(), lg = ac.createGain(), f = ac.createBiquadFilter(), g = ac.createGain();
        o.type = 'sawtooth'; o.frequency.value = 900;
        lfo.type = 'sine'; lfo.frequency.value = 0.35; lg.gain.value = 380;
        f.type = 'lowpass'; f.frequency.value = 2400;
        g.gain.value = 0;
        lfo.connect(lg).connect(o.frequency);
        o.connect(f).connect(g).connect(ac.destination);
        o.start(); lfo.start();
        this._sir = { ac, g, lfo };
      } catch (_) { this._sir = { dead: true }; }
    }
    const S = this._sir;
    if (S.dead) return;
    if (S.ac.state === 'suspended') S.ac.resume();
    const vol = best < 140 ? 0.045 * Math.pow(1 - best / 140, 1.6) : 0;
    S.g.gain.setTargetAtTime(this.busted ? 0 : vol, S.ac.currentTime, 0.2);
    S.lfo.frequency.setTargetAtTime(best < 28 ? 3.2 : 0.35, S.ac.currentTime, 0.3);   // perto: "yelp"
  }

  // ================================================================== HUD
  _buildHUD() {
    if (typeof document === 'undefined' || !document.body) return;
    const el = document.createElement('div');
    el.id = 'wanted';
    el.innerHTML = `<div class="wt-stars">${'<i>★</i>'.repeat(WANTED.max)}</div><div class="wt-label">PROCURADO(A)</div>`;
    const hud = document.getElementById('gta-hud');
    (hud || document.body).appendChild(el);
    this._hudEl = el;
    this._stars = Array.from(el.querySelectorAll('i'));
    const b = document.createElement('div');
    b.id = 'busted';
    b.innerHTML = '<div class="w-band"><span>PRESO!</span><small>A polícia te pegou</small></div>';
    document.body.appendChild(b);
    this._bustEl = b;
  }

  _hud(dt) {
    if (!this._hudEl) return;
    this._flashT = Math.max(0, (this._flashT || 0) - dt);
    const on = this.level > 0;
    const blink = on && !this.seen ? Math.floor(performance.now() / 380) % 2 === 0 : false;
    const key = `${this.level}|${blink}|${this._flashT > 0}`;
    if (key === this._hudKey) return;
    this._hudKey = key;
    this._hudEl.classList.toggle('on', on);
    this._hudEl.classList.toggle('lost', on && !this.seen);
    this._hudEl.classList.toggle('flash', this._flashT > 0);
    this._stars.forEach((s, i) => s.classList.toggle('lit', i < this.level && !(blink && i === this.level - 1)));
  }
}
