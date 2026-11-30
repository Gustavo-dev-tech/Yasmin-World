import * as THREE from 'three';
import { Health, raySphere } from '../core/Combat.js';
import { buildProceduralWeapon } from './WeaponModels.js';
import { frameFromForward } from '../player/WeaponPose.js';

// =============================================================================
// ShopCrime — assaltar e matar os atendentes das lojas (AURA e ARSENAL), estilo GTA
// -----------------------------------------------------------------------------
// • Apontar a arma para o(a) atendente (de perto, dentro da loja): ele(a) levanta as mãos e,
//   depois de alguns segundos sob a mira, entrega o dinheiro do caixa (assalto: 2 estrelas).
// • Atirar no(a) atendente: leva dano (barra de vida) e morre (cai atrás do balcão, poça de
//   sangue): 3 estrelas. A loja fecha (o balcão não vende) até o jogador ir embora.
// • Atirar na CAIXA REGISTRADORA: ela abre e o dinheiro sai ($80–250, 1 estrela).
//   Com o(a) atendente rendido(a) ou morto(a), E no balcão também pega o dinheiro.
// • Tudo volta ao normal depois que o jogador fica longe (> 120 m) por 60 s.
// Nada é criado durante o jogo (a poça de sangue e as notas existem desde o início).
// =============================================================================

export const SHOP_CRIME = {
  aimRange: 22,        // m: mira no(a) atendente a partir daqui
  aimRadius: 0.75,     // m: distância do raio da mira até o peito
  surrender: 0.45,     // s sob a mira até levantar as mãos
  handOver: 3.2,       // s sob a mira até entregar o dinheiro
  robMin: 400, robMax: 900,
  regMin: 80, regMax: 250,
  respawnAway: 120,    // m
  respawnT: 60,        // s longe
  clerkHp: 70,
};

/**
 * Rodada 11: o dono da ARSENAL não se rende — saca a espingarda do balcão e revida.
 * Mirar nele ou atirar nele = ele atira em você até você sair de perto (ou ele morrer).
 */
export const ARMED_CLERK = {
  hp: 160, draw: 0.6, rate: 1.05, range: 18, dmg: 24, acc: 0.55, calmAway: 28, calmT: 6, gun: 'espingarda',
};

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _ray = new THREE.Ray(), _hit = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0), RIGHT = new THREE.Vector3(1, 0, 0);

export class ShopCrime {
  /**
   * @param shops [{ shop, clerk (Group de createStaticHumanoid), register: [lx, ly, lz, sx, sy, sz] (local da loja),
   *                 name, icon, cash: [min, max] }]
   */
  constructor({ scene = null, shops = [], rand = Math.random } = {}) {
    this.scene = scene;
    this.rand = rand;
    this.onCrime = null;      // (estrelas, motivo, pos) => void
    this.onMoney = null;      // (valor) => void
    this.toast = () => {};
    this.shootPlayer = null;  // (dano, de: Vector3) => void   atendente armado(a) acertou você
    this.fx = null;           // (de, até, { sound, impact }) => void   tracer, clarão e estampido
    this.stats = { robberies: 0, kills: 0, registers: 0, clerkShots: 0, clerkHits: 0, fights: 0 };
    this.list = shops.filter((s) => s && s.shop && s.clerk).map((s, i) => this._make(s, i));
    this.target = null;
  }

  _make(s, i) {
    const shop = s.shop, clerk = s.clerk;
    const g = shop.group;
    const R = s.register || [0, 1, 0, 0.45, 0.15, 0.4];
    const e = {
      i, shop, clerk, name: s.name || 'Loja', icon: s.icon || '🏪', cash: s.cash || [SHOP_CRIME.robMin, SHOP_CRIME.robMax],
      health: new Health(s.armed ? ARMED_CLERK.hp : SHOP_CRIME.clerkHp), alive: true, robbed: false, handsUp: 0, aimT: 0, scaredT: 0,
      regCash: true, regOpenT: 0, awayT: 0, deadT: 0, fallT: 0,
      armed: !!s.armed, hostileT: 0, fireT: 0, calmT: 0, fought: false, gun: null,
      reg: R, regBox: new THREE.Box3(),
      home: { pos: clerk.position.clone(), quat: clerk.quaternion.clone() },
    };
    const lx = R[0], ly = R[1], lz = R[2];
    e.regBox.setFromCenterAndSize(new THREE.Vector3(g.position.x + lx, g.position.y + ly, g.position.z + lz), new THREE.Vector3(R[3] + 0.1, R[4] + 0.12, R[5] + 0.1));
    // poça de sangue e notas de dinheiro (escondidas até precisar)
    const pool = new THREE.Mesh(new THREE.CircleGeometry(0.55, 20), new THREE.MeshStandardMaterial({ color: 0x5c0b0b, roughness: 0.25, metalness: 0.1, transparent: true, opacity: 0.92 }));
    pool.rotation.x = -Math.PI / 2;
    pool.visible = false;
    pool.name = `sangue_${e.name}`;
    g.add(pool);
    e.pool = pool;
    const bills = new THREE.Group();
    const billMat = new THREE.MeshStandardMaterial({ color: 0x5aa35a, roughness: 0.8, side: THREE.DoubleSide });
    for (let k = 0; k < 6; k++) {
      const b = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.07), billMat);
      b.userData.v = new THREE.Vector3();
      bills.add(b);
    }
    bills.visible = false;
    bills.name = `notas_${e.name}`;
    g.add(bills);
    e.bills = bills;
    e.billsT = 0;
    if (e.armed) {
      // a espingarda fica escondida no balcão (criada agora, nunca removida)
      e.gun = buildProceduralWeapon(ARMED_CLERK.gun);
      e.gun.name = `arma_${e.name}`;
      e.gun.visible = false;
      if (this.scene) this.scene.add(e.gun);
    }
    return e;
  }

  // ------------------------------------------------------------------ consultas
  clerkWorld(e, out = new THREE.Vector3()) {
    return out.copy(e.clerk.position).add(e.shop.group.position);
  }

  get blockedCount() { return this.list.filter((e) => e.shop.blocked).length; }

  /** Alvo do DamageSystem: atendentes (esferas) e caixas registradoras (caixa). */
  asDamageTarget() {
    if (this.target) return this.target;
    this.target = {
      id: 'lojas', label: 'Atendente', kind: 'npc',
      alive: () => true,
      raycast: (o, d, max) => this.raycast(o, d, max),
      damage: (amount, info) => this.damage(info.hit, amount, info),
      explode: (pos, radius, dmg) => {
        let n = 0;
        for (const e of this.list) {
          if (!e.alive) continue;
          const c = this.clerkWorld(e, _v);
          const d = Math.hypot(c.x - pos.x, c.y + 1.1 - pos.y, c.z - pos.z);
          if (d > radius) continue;
          this._hurt(e, dmg * (1 - d / radius) + 5, { explosion: true });
          n++;
        }
        return n;
      },
      barKey: (hit) => (hit && hit.what === 'clerk' ? this.list[hit.shopIdx] : null),
      healthOf: (hit) => (hit && hit.what === 'clerk' && this.list[hit.shopIdx] ? this.list[hit.shopIdx].health : null),
      barPosition: (hit) => {
        const e = hit && hit.what === 'clerk' ? this.list[hit.shopIdx] : null;
        return e && e.alive ? this.clerkWorld(e, new THREE.Vector3()).add(new THREE.Vector3(0, 2.05, 0)) : null;
      },
    };
    return this.target;
  }

  raycast(o, d, maxDist) {
    let best = null;
    for (const e of this.list) {
      if (e.alive) {
        const c = this.clerkWorld(e, _v), k = e.clerk.scale.y || 1;
        for (const [y, r, part] of [[1.25, 0.3, 'corpo'], [1.66, 0.15, 'cabeca'], [0.7, 0.26, 'pernas']]) {
          const t = raySphere(o, d, c.x, c.y + y * k, c.z, r * k);
          if (t >= 0 && t < (best ? best.dist : maxDist)) best = { dist: t, part, what: 'clerk', shopIdx: e.i };
        }
      }
      if (e.regCash) {
        _ray.origin.copy(o); _ray.direction.copy(d);
        const p = _ray.intersectBox(e.regBox, _hit);
        if (p) {
          const t = p.distanceTo(o);
          if (t < (best ? best.dist : maxDist)) best = { dist: t, part: 'corpo', what: 'register', shopIdx: e.i };
        }
      }
    }
    if (best) best.point = new THREE.Vector3(o.x + d.x * best.dist, o.y + d.y * best.dist, o.z + d.z * best.dist);
    return best;
  }

  damage(hit, amount, info = {}) {
    const e = hit ? this.list[hit.shopIdx] : null;
    if (!e) return 0;
    if (hit.what === 'register') { this._openRegister(e, 'tiro'); return 0; }
    return this._hurt(e, amount, info);
  }

  _hurt(e, amount, info = {}) {
    if (!e.alive) return 0;
    const dealt = e.health.damage(amount, info);
    e.scaredT = 12;
    if (e.armed && e.health.alive) this._provoke(e, `🔫 ${e.name}: "Tá maluco(a)?! Agora é bala!"`);
    if (!e.health.alive) this._kill(e);
    else if (this.onCrime) this.onCrime(2, `atirou no(a) atendente da ${e.name}`, this.clerkWorld(e, new THREE.Vector3()));
    return dealt;
  }

  /** Atendente armado(a) parte para cima: saca e atira. */
  _provoke(e, line) {
    if (!e.armed || !e.alive) return;
    const first = e.hostileT <= 0;
    e.hostileT = 1;
    e.calmT = 0;
    e.fought = true;
    e.shop.blocked = true;
    if (first) {
      e.fireT = ARMED_CLERK.draw;
      this.stats.fights++;
      this.toast(line);
      if (this.onCrime) this.onCrime(2, `tentou assaltar a ${e.name}`, this.clerkWorld(e, new THREE.Vector3()));
    }
  }

  /** Atendente armado(a) em combate: vira para você, mira e atira. */
  _fight(e, dt, P, dP, c) {
    const j = e.clerk.userData.joints || {};
    const k = e.clerk.scale.y || 1;
    // vira para o jogador
    const yaw = Math.atan2(P.x - c.x, P.z - c.z);
    e.clerk.quaternion.setFromAxisAngle(UP, yaw);
    // braços para a frente segurando a espingarda
    if (j.armR) j.armR.rotation.set(-1.45, 0, 0.1);
    if (j.armL) j.armL.rotation.set(-1.35, 0, -0.35);
    e._arms = true;
    const chest = _w.set(c.x, c.y + 1.3 * k, c.z);
    const dir = new THREE.Vector3(P.x - chest.x, (P.y + 1.2) - chest.y, P.z - chest.z).normalize();
    if (e.gun) {
      e.gun.position.copy(chest).addScaledVector(dir, 0.42);
      frameFromForward(dir, UP, e.gun.quaternion);
      e.gun.visible = true;
    }
    // acalma se você sair de perto
    e.calmT = dP > ARMED_CLERK.calmAway ? e.calmT + dt : 0;
    if (e.calmT > ARMED_CLERK.calmT) { this._calm(e); return; }
    e.fireT -= dt;
    if (e.fireT > 0 || dP > ARMED_CLERK.range) return;
    e.fireT = ARMED_CLERK.rate * (0.85 + this.rand() * 0.3);
    const muzzle = chest.clone().addScaledVector(dir, 0.95);
    const hit = this.rand() < ARMED_CLERK.acc * Math.max(0.35, 1.2 - dP / ARMED_CLERK.range);
    const to = new THREE.Vector3(P.x, P.y + 1.2, P.z);
    if (!hit) to.add(new THREE.Vector3((this.rand() - 0.5) * 2.6, (this.rand() - 0.3) * 1.2, (this.rand() - 0.5) * 2.6));
    this.stats.clerkShots++;
    if (hit) { this.stats.clerkHits++; if (this.shootPlayer) this.shootPlayer(ARMED_CLERK.dmg, muzzle); }
    if (this.fx) this.fx(muzzle, to, { sound: 'shotgun', impact: hit ? 'flesh' : 'world' });
  }

  _calm(e) {
    e.hostileT = 0;
    e.calmT = 0;
    if (e.gun) e.gun.visible = false;
    e.clerk.quaternion.copy(e.home.quat);
    const j = e.clerk.userData.joints || {};
    if (j.armL) j.armL.rotation.set(0, 0, -0.06);
    if (j.armR) j.armR.rotation.set(0, 0, 0.06);
    e._arms = false;
    this.toast(`🔫 ${e.name}: "E não volta mais aqui!"`);
  }

  _kill(e) {
    e.alive = false;
    e.hostileT = 0;
    if (e.gun) e.gun.visible = false;
    e.deadT = 0;
    e.fallT = 0;
    e.handsUp = 0;
    e.shop.blocked = true;
    this.stats.kills++;
    const c = this.clerkWorld(e, new THREE.Vector3());
    // cai deitado(a) de costas atrás do balcão, com a cabeça para o meio da loja
    const dir = e.home.pos.x > 0.5 ? -1 : 1;
    e.deadQuat = new THREE.Quaternion().setFromAxisAngle(UP, (Math.PI / 2) * dir)
      .multiply(_q2.setFromAxisAngle(RIGHT, Math.PI / 2))
      .multiply(_q3.setFromAxisAngle(UP, Math.PI));
    e.pool.position.set(e.home.pos.x + dir * 0.85, 0.012, e.home.pos.z);
    e.pool.scale.setScalar(0.2);
    e.pool.visible = true;
    this.toast(`☠️ Você matou o(a) atendente da ${e.name}. A loja fechou — a polícia está vindo!`);
    if (this.onCrime) this.onCrime(3, `matou o(a) atendente da ${e.name}`, c);
  }

  _openRegister(e, how) {
    if (!e.regCash) return false;
    e.regCash = false;
    e.regOpenT = 0;
    const [a, b] = how === 'assalto' ? e.cash : [SHOP_CRIME.regMin, SHOP_CRIME.regMax];
    const n = Math.round(a + this.rand() * (b - a));
    if (this.onMoney) this.onMoney(n);
    this.stats.registers++;
    // notas voando do caixa
    e.bills.position.set(e.reg[0], e.reg[1] + 0.12, e.reg[2]);
    e.bills.visible = true;
    e.billsT = 1.6;
    for (const b of e.bills.children) {
      b.position.set(0, 0, 0);
      b.rotation.set(this.rand() * 3, this.rand() * 3, this.rand() * 3);
      b.userData.v.set((this.rand() - 0.5) * 2.2, 1.6 + this.rand() * 1.4, (this.rand() - 0.5) * 2.2 - 0.6);
    }
    if (how === 'assalto') this.toast(`💰 ${e.name}: o(a) atendente entregou o dinheiro do caixa! +$${n} · a polícia foi chamada`);
    else this.toast(`💵 Caixa registradora da ${e.name} arrombada: +$${n}`);
    if (this.onCrime) this.onCrime(how === 'assalto' ? 2 : 1, how === 'assalto' ? `assaltou a ${e.name}` : `arrombou o caixa da ${e.name}`, this.clerkWorld(e, new THREE.Vector3()));
    return true;
  }

  /** E no balcão: com o(a) atendente rendido(a) ou morto(a), pega o dinheiro do caixa. */
  interactions(pos) {
    if (!pos) return null;
    for (const e of this.list) {
      if (!e.regCash || (e.alive && e.handsUp < 0.6)) continue;
      const g = e.shop.group;
      const d = Math.hypot(pos.x - (g.position.x + e.reg[0]), pos.z - (g.position.z + e.reg[2]));
      if (d > 2.2) continue;
      return [{ label: `Pegar o dinheiro do caixa (${e.name})`, dist: d, action: () => this._openRegister(e, e.alive ? 'assalto' : 'tiro') }];
    }
    return null;
  }

  // ------------------------------------------------------------------ quadro
  /**
   * @param ctx { playerPos, armed, aiming, aimDir, aimFrom }
   * Rodar DEPOIS do update das lojas (elas mexem nos braços do(a) atendente a cada quadro).
   */
  update(dt, ctx = {}) {
    const P = ctx.playerPos;
    for (const e of this.list) {
      const j = e.clerk.userData.joints || {};
      const c = this.clerkWorld(e, _v);
      const dP = P ? Math.hypot(P.x - c.x, P.z - c.z) : Infinity;
      // notas voando
      if (e.billsT > 0) {
        e.billsT -= dt;
        for (const b of e.bills.children) {
          const v = b.userData.v;
          v.y -= 9.8 * dt * 0.35;
          b.position.addScaledVector(v, dt);
          if (b.position.y < -e.reg[1] + 0.02) { b.position.y = -e.reg[1] + 0.02; v.set(0, 0, 0); }
          b.rotation.x += dt * 6; b.rotation.z += dt * 4;
        }
        if (e.billsT <= 0) e.bills.visible = false;
      }
      // volta ao normal com o jogador longe
      if (!e.alive || e.robbed || !e.regCash || (e.fought && e.hostileT <= 0)) {
        e.awayT = dP > SHOP_CRIME.respawnAway ? e.awayT + dt : 0;
        if (e.awayT > SHOP_CRIME.respawnT) this._reset(e);
      }
      if (!e.alive) {
        e.fallT = Math.min(1, e.fallT + dt * 2.2);
        e.clerk.position.copy(e.home.pos).add(_w.set(0, 0.12 * e.fallT, 0));
        e.clerk.quaternion.copy(e.home.quat).slerp(e.deadQuat, e.fallT * e.fallT);
        if (j.armL) j.armL.rotation.set(-0.3, 0, -0.5);
        if (j.armR) j.armR.rotation.set(-0.3, 0, 0.5);
        if (e.pool.scale.x < 1) e.pool.scale.setScalar(Math.min(1, e.pool.scale.x + dt * 0.35));
        continue;
      }
      // mira: arma apontada para o peito do(a) atendente, de perto
      let aimed = false;
      if (P && ctx.armed && ctx.aiming && ctx.aimDir && ctx.aimFrom && dP < SHOP_CRIME.aimRange && e.shop.inside) {
        const k = e.clerk.scale.y || 1;
        const tx = c.x - ctx.aimFrom.x, ty = c.y + 1.25 * k - ctx.aimFrom.y, tz = c.z - ctx.aimFrom.z;
        const along = tx * ctx.aimDir.x + ty * ctx.aimDir.y + tz * ctx.aimDir.z;
        const perp2 = tx * tx + ty * ty + tz * tz - along * along;
        aimed = along > 0 && perp2 < SHOP_CRIME.aimRadius * SHOP_CRIME.aimRadius;
      }
      // atendente armado(a): não se rende, revida
      if (e.armed) {
        e.aimT = aimed ? e.aimT + dt : Math.max(0, e.aimT - dt * 0.5);
        if (aimed && e.aimT > SHOP_CRIME.surrender) this._provoke(e, `🔫 ${e.name}: "Assalto na MINHA loja de armas? Vai levar chumbo!"`);
        if (e.hostileT > 0 && P) this._fight(e, dt, P, dP, c);
        continue;                       // nunca levanta as mãos
      }
      if (aimed) {
        e.aimT += dt;
        e.scaredT = 8;
        if (e.aimT > SHOP_CRIME.surrender && !e.shop.blocked) {
          e.shop.blocked = true;   // rendido(a): o balcão para de vender
          this.toast(`🙌 ${e.name}: "Calma! Calma! Não atira, eu passo o dinheiro!"`);
        }
        if (e.aimT > SHOP_CRIME.handOver && !e.robbed) {
          e.robbed = true;
          this.stats.robberies++;
          this._openRegister(e, 'assalto');
        }
      } else {
        e.aimT = Math.max(0, e.aimT - dt * 0.5);
      }
      e.scaredT = Math.max(0, e.scaredT - dt);
      const want = e.scaredT > 0 || e.robbed ? 1 : 0;
      e.handsUp += (want - e.handsUp) * Math.min(1, dt * 7);
      if (e.handsUp > 0.02) {
        const h = e.handsUp, wob = Math.sin(performance.now() * 0.02) * 0.06 * h;
        if (j.armL) { j.armL.rotation.x = -2.85 * h + wob; j.armL.rotation.z = -0.06 - 0.3 * h; }
        if (j.armR) { j.armR.rotation.x = -2.85 * h - wob; j.armR.rotation.z = 0.06 + 0.3 * h; }
        e._arms = true;
      } else if (e._arms) {
        // mãos de volta ao lugar (a loja volta a animar o braço direito)
        if (j.armL) j.armL.rotation.set(0, 0, -0.06);
        if (j.armR) j.armR.rotation.set(0, 0, 0.06);
        e._arms = false;
      }
      // rendido(a) e ninguém mais mirando: a loja reabre quando o susto passa (se não foi assaltada)
      if (e.shop.blocked && !e.robbed && e.scaredT <= 0 && e.aimT <= 0.01 && e.regCash) e.shop.blocked = false;
    }
  }

  _reset(e) {
    e.alive = true;
    e.robbed = false;
    e.regCash = true;
    e.health.reset();
    e.handsUp = 0;
    e.aimT = 0;
    e.scaredT = 0;
    e.awayT = 0;
    e.hostileT = 0; e.fought = false; e.calmT = 0;
    if (e.gun) e.gun.visible = false;
    e.clerk.position.copy(e.home.pos);
    e.clerk.quaternion.copy(e.home.quat);
    const j = e.clerk.userData.joints || {};
    if (j.armL) j.armL.rotation.set(0, 0, -0.06);
    if (j.armR) j.armR.rotation.set(0, 0, 0.06);
    e.pool.visible = false;
    e.bills.visible = false;
    e.shop.blocked = false;
  }
}
