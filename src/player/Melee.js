import * as THREE from 'three';

// =============================================================================
// Melee (Rodada 13) — briga sem arma, com as animações do Mixamo feitas para a Yasmin
// -----------------------------------------------------------------------------
// Sem arma na mão: clique (ou F, ou RB no controle) dá um golpe. Golpes seguidos dentro de
// 1,1 s viram sequência: soco (Jab Cross) → chute (Mma Kick) → combo de socos (Boxing
// Punch Combo) → chute giratório (Inside Crescent Kick). O dano sai no meio do movimento,
// num leque de raios na frente do corpo (pega pedestres, gangues, policiais, animais...).
// =============================================================================

export const MELEE = {
  window: 1.1,      // s depois do golpe para encadear o próximo
  combo: [
    { anim: 'punch', label: 'soco', dmg: 22, hits: [0.28], lock: 0.6, range: 1.45, timeScale: 1.6 },
    { anim: 'kick', label: 'chute', dmg: 34, hits: [0.45], lock: 0.85, range: 1.85, timeScale: 1.35 },
    { anim: 'boxing', label: 'sequência de socos', dmg: 16, hits: [0.22, 0.45, 0.7], lock: 1.05, range: 1.45, timeScale: 1.55 },
    { anim: 'kick2', label: 'chute giratório', dmg: 48, hits: [0.6], lock: 1.2, range: 1.95, timeScale: 1.4 },
  ],
};

const UP = new THREE.Vector3(0, 1, 0);

export class Melee {
  /**
   * @param player   CharacterController (playOneShot, actions, group)
   * @param damage   DamageSystem
   * @param exclude  () => [alvos que não levam o golpe] (você e o(a) parceiro(a))
   */
  constructor({ player, damage = null, exclude = () => null } = {}) {
    this.player = player;
    this.damage = damage;
    this.exclude = exclude;
    this.onHit = null;        // (hit, dmg, step) => void   (som, polícia, NPCs fogem)
    this.onSwing = null;      // (step) => void
    this.facing = null;       // () => yaw   (vira para onde a câmera olha ao golpear)
    this.time = 0;
    this.step = -1;
    this.busyUntil = 0;
    this.lastEnd = -99;
    this.pending = [];        // [{ t, dmg, range }]
    this.queued = false;
    this.stats = { swings: 0, hits: 0 };
  }

  get busy() { return this.time < this.busyUntil; }

  /** Pede um golpe (se já estiver golpeando, guarda o próximo da sequência). */
  attack() {
    if (!this.player || !this.player.ready) return false;
    if (this.busy) { this.queued = true; return true; }
    const n = MELEE.combo.length;
    const avail = MELEE.combo.map((s, i) => (this.player.actions[s.anim] ? i : -1)).filter((i) => i >= 0);
    if (!avail.length) return false;
    let next = this.time - this.lastEnd < MELEE.window ? (this.step + 1) % n : 0;
    let guard = 0;
    while (!avail.includes(next) && guard++ < n) next = (next + 1) % n;
    const S = MELEE.combo[next];
    if (this.facing && this.player.group) {
      const yaw = this.facing();
      if (Number.isFinite(yaw)) this.player.group.rotation.y = yaw;
    }
    const dur = this.player.playOneShot(S.anim, { timeScale: S.timeScale, lockS: S.lock });
    if (!dur) return false;
    this.step = next;
    this.busyUntil = this.time + S.lock;
    for (const f of S.hits) this.pending.push({ t: this.time + dur * f, dmg: S.dmg, range: S.range, step: next });
    this.stats.swings++;
    if (this.onSwing) this.onSwing(S);
    return true;
  }

  update(dt) {
    this.time += dt;
    if (this.pending.length) {
      const due = this.pending.filter((h) => h.t <= this.time);
      this.pending = this.pending.filter((h) => h.t > this.time);
      for (const h of due) this._strike(h);
    }
    if (!this.busy && this.step >= 0 && this.busyUntil > 0 && this.lastEnd < this.busyUntil) {
      this.lastEnd = this.busyUntil;
      if (this.queued) { this.queued = false; this.attack(); }
    }
  }

  /** Leque de raios na frente do peito (altura do peito e da barriga). */
  _strike(h) {
    if (!this.damage || !this.player || !this.player.group) return;
    const g = this.player.group;
    const yaw = g.rotation.y;
    const chest = new THREE.Vector3(g.position.x, g.position.y + 1.2, g.position.z);
    const seen = new Set();
    let hitAny = false;
    for (const a of [-0.45, 0, 0.45]) {
      for (const dy of [0.15, -0.35]) {
        const dir = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)).applyAxisAngle(UP, a);
        const from = chest.clone().add(new THREE.Vector3(0, dy, 0)).addScaledVector(dir, -0.15);
        const hit = this.damage.raycast(from, dir, h.range + 0.15, { exclude: this.exclude() });
        if (!hit) continue;
        const key = hit.npc || hit.enemy || hit.bather || (hit.what ? `${hit.what}${hit.shopIdx}` : null) || hit.target;
        if (seen.has(key)) continue;
        seen.add(key);
        this.damage.apply(hit, h.dmg, { from: { x: g.position.x, z: g.position.z }, melee: true, weapon: 'soco', byPlayer: true, headMult: 1.3 });
        this.stats.hits++;
        hitAny = true;
        if (this.onHit) this.onHit(hit, h.dmg, MELEE.combo[h.step]);
      }
    }
    return hitAny;
  }
}
