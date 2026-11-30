import * as THREE from 'three';
import { Health } from '../core/Combat.js';
import { Storage } from '../utils/Storage.js';

// =============================================================================
// PlayerHealth — vida do jogador no estilo GTA IV
// -----------------------------------------------------------------------------
// - Vida 200 + colete (0–100), mostrados como ANEL em volta do radar (vida à esquerda,
//   colete à direita, igual ao GTA IV). O Minimap desenha o anel (minimap.health).
// - Regenera sozinho até 50% depois de 10 s sem dano (como no GTA V).
// - Dano por queda (pouso acima de 9 m/s; ~17 m de altura mata) e por explosões — o jogador é um
//   alvo do DamageSystem, mas os próprios tiros não o atingem.
// - Morte: câmera lenta + preto e branco + "VOCÊ MORREU"; 4 s depois renasce no ponto de
//   retorno (por enquanto a Praça Central; depois, a casa/esconderijo) pagando $100.
// =============================================================================

export const PLAYER_MAX_HP = 200;
export const DEATH_FEE = 100;
// Queda (Rodada 8, com a queda livre real): dano a partir de 9 m/s (~4 m de altura),
// 21 de vida por m/s acima disso => ~5 m arranha, ~10 m tira metade, ~17 m mata (vida cheia).
// O colete não protege de queda.
export const FALL_SAFE_SPEED = 9;
const GRAVITY = 9.82;
export const FALL_DMG_PER_MS = 21;
export function fallDamage(impactSpeed) {
  return impactSpeed > FALL_SAFE_SPEED ? (impactSpeed - FALL_SAFE_SPEED) * FALL_DMG_PER_MS : 0;
}

export class PlayerHealth {
  constructor({ player, damage = null, minimap = null, domElement = null, getRespawn = null, onRespawn = null } = {}) {
    this.player = player;
    this.minimap = minimap;
    this.domElement = domElement;
    this.getRespawn = getRespawn || (() => ({ x: 0, z: 0 }));
    this.onRespawn = onRespawn;
    this.health = new Health(PLAYER_MAX_HP, { armor: 0, maxArmor: 100, regenTo: 0.5, regenDelay: 10, regenRate: 4 });
    this.dead = false;
    this.deadT = 0;
    this.timeScale = 1;
    this._lastVy = 0;
    this._topY = null;
    this._hurtT = 0;
    this.health.onDamage = (amt) => { this._hurtT = 0.35; this._flashHurt(amt); };
    this.health.onDeath = (info) => this._die(info);
    this.target = null;
    if (damage) this.target = damage.register(this.asDamageTarget());
    this._buildDOM();
  }

  asDamageTarget() {
    const p = () => this.player.group.position;
    return {
      id: 'jogador', label: 'Você', kind: 'player',
      health: this.health,
      enabled: () => !this.dead && !this.mounted,
      spheres: () => {
        const q = p();
        return [[q.x, q.y + 1.25, q.z, 0.32, 'corpo'], [q.x, q.y + 0.6, q.z, 0.3, 'pernas'], [q.x, q.y + 1.62, q.z, 0.15, 'cabeca']];
      },
      position: () => p().clone().add(new THREE.Vector3(0, 1, 0)),
      noBar: true,
    };
  }

  /** @param realDt tempo real · o { mounted } (moto/dragão: sem dano de queda) */
  update(dt, realDt = dt, { mounted = false, active = true } = {}) {
    this.mounted = mounted;
    if (this.dead) {
      this.deadT += realDt;
      this.timeScale += (0.3 - this.timeScale) * Math.min(1, realDt * 4);
      if (this.deadT > 4) this._respawn();
      this._syncHUD();
      return;
    }
    this.timeScale += (1 - this.timeScale) * Math.min(1, realDt * 4);
    if (!active) { this._syncHUD(); return; }
    this.health.update(dt);
    // queda: pousou rápido demais (a velocidade de antes do impacto diz a altura)
    const body = this.player && this.player.body;
    if (body && !mounted) {
      const vy = body.velocity.y, y = body.position ? body.position.y : null;
      if (y !== null && this._topY === null) this._topY = y;
      if (this._lastVy < -FALL_SAFE_SPEED && vy > -3) {
        // a velocidade pode "pular" num tranco da física contra uma parede sem queda de verdade
        // (Rodada 10: morria encostando na porta da delegacia). O impacto vale no máximo o que
        // a altura que ele realmente caiu permite: v = sqrt(2·g·h).
        const drop = y === null ? Infinity : Math.max(0, (this._topY ?? y) - y);
        const speed = Math.min(-this._lastVy, Math.sqrt(2 * GRAVITY * drop) + 1);
        this.lastFall = { speed, drop, damage: fallDamage(speed) };
        if (this.lastFall.damage > 0) this.health.damage(this.lastFall.damage, { fall: true, ignoreArmor: true });
      }
      // ponto mais alto desde que começou a cair (subindo ou parado: acompanha a altura)
      if (y !== null && vy > -1) this._topY = y;
      this._lastVy = vy;
    } else {
      this._lastVy = 0;
      this._topY = null;
    }
    this._hurtT = Math.max(0, this._hurtT - realDt);
    this._syncHUD();
  }

  _syncHUD() {
    if (this.minimap) {
      this.minimap.health = { frac: this.health.frac, armor: this.health.maxArmor ? this.health.armor / this.health.maxArmor : 0, hurt: this._hurtT > 0 };
    }
  }

  _die() {
    if (this.dead) return;
    this.dead = true;
    this.deadT = 0;
    if (this.onDeath) this.onDeath();   // ex.: missão fracassada
    if (this.player && this.player.triggerFall) this.player.triggerFall();
    if (this._wasted) this._wasted.classList.add('on');
    if (this.domElement) this.domElement.classList.add('nd-wasted');
  }

  _respawn() {
    this.dead = false;
    this.health.reset();
    this.health.armor = 0;
    this.timeScale = 1;
    // r: { x, y, z, noFee?, message? } — a polícia (morreu procurado) troca o hospital pela cadeia
    const r = this.getRespawn() || { x: 0, z: 0 };
    const money = Storage.getMoney();
    const fee = r.noFee ? 0 : Math.min(DEATH_FEE, money);
    if (fee > 0) Storage.addMoney(-fee);
    const extra = this.onRespawn ? this.onRespawn(r) : null;
    if (this.player && this.player.placeAt) this.player.placeAt(r.x, r.y ?? 0, r.z);
    if (this._wasted) this._wasted.classList.remove('on');
    if (this.domElement) this.domElement.classList.remove('nd-wasted');
    const toast = typeof document !== 'undefined' ? document.getElementById('game-toast') : null;
    if (toast) {
      const msg = (typeof extra === 'string' && extra) || r.message;
      toast.textContent = msg || (fee > 0 ? `🏥 Você foi socorrido(a). Despesas médicas: $${fee}` : '🏥 Você foi socorrido(a).');
      toast.style.display = 'block';
      setTimeout(() => { toast.style.display = 'none'; }, msg ? 6000 : 3200);
    }
  }

  _buildDOM() {
    if (typeof document === 'undefined') return;
    const w = document.createElement('div');
    w.id = 'wasted';
    w.innerHTML = '<div class="w-band"><span>VOCÊ MORREU</span></div>';
    document.body.appendChild(w);
    this._wasted = w;
    const hurt = document.createElement('div');
    hurt.id = 'hurt-flash';
    document.body.appendChild(hurt);
    this._hurtEl = hurt;
  }

  _flashHurt(amount) {
    if (!this._hurtEl) return;
    this._hurtEl.style.opacity = String(Math.min(0.75, 0.25 + amount / 120));
    clearTimeout(this._hurtTimer);
    this._hurtTimer = setTimeout(() => { if (this._hurtEl) this._hurtEl.style.opacity = '0'; }, 160);
  }
}
