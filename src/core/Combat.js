import * as THREE from 'three';

// =============================================================================
// Combat — vida e dano para TODOS: jogador, pedestres, coelhos, cachorro e dragão.
// -----------------------------------------------------------------------------
// Health:        pontos de vida (+ colete opcional), regeneração, eventos de dano/morte.
// DamageSystem:  registro de alvos atingíveis. A arma pergunta "o que este raio acerta
//                primeiro?" (raycast) ou "quem está nesta explosão?" (explode) e o sistema
//                aplica o dano no alvo certo. Cada alvo informa sua forma de acerto:
//                  - { spheres: () => [[x,y,z,r,parte], ...] }  (pessoas, animais pequenos)
//                  - { box: () => THREE.Box3 }                  (dragão, cachorro)
//                  - { raycast: (o, d, max) => hit }            (multidões: NPCSystem)
// HealthBars:    barrinhas de vida flutuando sobre quem levou dano (somem após 3 s) e a
//                barra grande do dragão no topo da tela.
// =============================================================================

export class Health {
  constructor(max = 100, { armor = 0, maxArmor = 100, regenTo = 0, regenDelay = 8, regenRate = 6 } = {}) {
    this.max = max;
    this.hp = max;
    this.armor = armor;
    this.maxArmor = maxArmor;
    this.regenTo = regenTo;       // fração até onde regenera sozinho (GTA: metade)
    this.regenDelay = regenDelay; // segundos sem levar dano antes de regenerar
    this.regenRate = regenRate;   // hp por segundo
    this.sinceHit = 99;
    this.lastHitT = -99;
    this.onDamage = null;         // (amount, info) => void
    this.onDeath = null;          // (info) => void
  }

  get alive() { return this.hp > 0; }
  get frac() { return this.max > 0 ? this.hp / this.max : 0; }

  /** Aplica dano (o colete absorve 70% primeiro). Retorna o dano efetivo na vida. */
  damage(amount, info = {}) {
    if (!(amount > 0) || this.hp <= 0) return 0;
    let a = amount;
    if (this.armor > 0 && !info.ignoreArmor) {   // ignoreArmor: o colete não segura queda
      const absorbed = Math.min(this.armor, a * 0.7);
      this.armor -= absorbed;
      a -= absorbed;
    }
    const before = this.hp;
    this.hp = Math.max(0, this.hp - a);
    this.sinceHit = 0;
    if (this.onDamage) this.onDamage(before - this.hp, info);
    if (this.hp <= 0 && this.onDeath) this.onDeath(info);
    return before - this.hp;
  }

  heal(amount) { this.hp = Math.min(this.max, this.hp + amount); }
  reset() { this.hp = this.max; this.sinceHit = 99; }

  update(dt) {
    this.sinceHit += dt;
    if (this.hp > 0 && this.regenTo > 0 && this.sinceHit > this.regenDelay) {
      const cap = this.max * this.regenTo;
      if (this.hp < cap) this.hp = Math.min(cap, this.hp + this.regenRate * dt);
    }
  }
}

const _v = new THREE.Vector3();
const _ray = new THREE.Ray();

/** Interseção raio × esfera (distância ou -1). dir normalizado. */
export function raySphere(o, d, cx, cy, cz, r) {
  const lx = o.x - cx, ly = o.y - cy, lz = o.z - cz;
  const b = lx * d.x + ly * d.y + lz * d.z;
  const c = lx * lx + ly * ly + lz * lz - r * r;
  const h = b * b - c;
  if (h < 0) return -1;
  const t = -b - Math.sqrt(h);
  return t > 0 ? t : (-b + Math.sqrt(h) > 0 ? 0 : -1);
}

export class DamageSystem {
  constructor() {
    this.targets = [];
    this.bars = null;
    this.events = [];   // últimos acertos (testes/depuração)
  }

  /**
   * @param t {object} { id, label, kind, health, spheres?|box?|raycast?, alive?: ()=>bool,
   *                     onHit?(amount, info), position?: ()=>Vector3, barHeight?, boss? }
   */
  register(t) {
    // guarda o MESMO objeto (a identidade importa: "exclude" compara a referência)
    if (typeof t.alive !== 'function') t.alive = () => (t.health ? t.health.alive : true);
    this.targets.push(t);
    return t;
  }

  /** Primeiro alvo atingido pelo raio (ignora mortos e "exclude"). */
  raycast(origin, dir, maxDist, { exclude = null } = {}) {
    // exclude: um alvo ou uma lista (o jogador e o(a) parceiro(a) não levam os próprios tiros)
    const skip = Array.isArray(exclude) ? (t) => exclude.includes(t) : (t) => t === exclude;
    let best = null;
    for (const t of this.targets) {
      if (skip(t) || (t.enabled && !t.enabled()) || !t.alive()) continue;
      if (t.raycast) {
        const h = t.raycast(origin, dir, best ? best.dist : maxDist);
        if (h && h.dist < (best ? best.dist : maxDist)) best = { ...h, target: t };
        continue;
      }
      if (t.spheres) {
        for (const s of t.spheres()) {
          const d = raySphere(origin, dir, s[0], s[1], s[2], s[3]);
          if (d >= 0 && d < (best ? best.dist : maxDist)) best = { dist: d, target: t, part: s[4] || 'corpo' };
        }
        continue;
      }
      if (t.box) {
        const box = t.box();
        if (!box) continue;
        _ray.origin.copy(origin); _ray.direction.copy(dir);
        const p = _ray.intersectBox(box, _v);
        if (p) {
          const d = p.distanceTo(origin);
          if (d < (best ? best.dist : maxDist)) best = { dist: d, target: t, part: 'corpo' };
        }
      }
    }
    if (best && !best.point) best.point = origin.clone().addScaledVector(dir, best.dist);
    return best;
  }

  /** Aplica dano num alvo (e mostra a barrinha). */
  apply(hit, amount, info = {}) {
    if (!hit || !hit.target) return 0;
    const t = hit.target;
    const mult = hit.part === 'cabeca' ? (info.headMult ?? 2.5) : 1;
    const amt = amount * mult;
    let dealt = 0;
    if (t.damage) dealt = t.damage(amt, { ...info, hit });   // alvos de grupo (NPCSystem) tratam o hit
    else if (t.health) dealt = t.health.damage(amt, { ...info, hit });
    if (t.onHit) t.onHit(amt, { ...info, hit });
    this.events.push({ id: t.id, amount: amt, part: hit.part || 'corpo', t: performance.now() });
    if (this.events.length > 32) this.events.shift();
    if (this.bars) this.bars.show(t, hit);
    return dealt;
  }

  /** Explosão: dano com queda linear até o raio. Retorna quantos foram atingidos. */
  explode(pos, radius, damage, info = {}) {
    let n = 0;
    for (const t of this.targets) {
      if ((t.enabled && !t.enabled()) || !t.alive()) continue;
      if (t.explode) { n += t.explode(pos, radius, damage, { ...info, system: this }); continue; }
      const p = t.position ? t.position() : null;
      if (!p) continue;
      const d = p.distanceTo(pos);
      if (d > radius) continue;
      this.apply({ target: t, part: 'corpo', dist: d, point: p.clone() }, damage * (1 - d / radius) + 5, { ...info, explosion: true });
      n++;
    }
    return n;
  }
}

/** Barrinhas de vida em DOM (pool), presas acima da cabeça de quem levou dano. */
export class HealthBars {
  constructor() {
    this.active = new Map(); // target -> { el, t, hit }
    this.root = null;
    this.boss = null;
  }

  _ensure() {
    if (this.root || typeof document === 'undefined') return !!this.root;
    this.root = document.createElement('div');
    this.root.id = 'hp-bars';
    this.root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:880;';
    document.body.appendChild(this.root);
    const boss = document.createElement('div');
    boss.id = 'boss-bar';
    boss.innerHTML = '<div class="bb-name"></div><div class="bb-track"><div class="bb-fill"></div></div>';
    boss.style.display = 'none';
    document.body.appendChild(boss);
    this.boss = boss;
    return true;
  }

  show(t, hit) {
    if (t.noBar || !this._ensure()) return;
    if (t.boss) { this._bossT = 8; this._bossTarget = t; return; }
    let rec = this.active.get(t.barKey ? t.barKey(hit) : t);
    const key = t.barKey ? t.barKey(hit) : t;
    if (!rec) {
      const el = document.createElement('div');
      el.className = 'hp-bar';
      el.innerHTML = '<i></i>';
      this.root.appendChild(el);
      rec = { el, t: 0, target: t, hit };
      this.active.set(key, rec);
    }
    rec.t = 3;
    rec.hit = hit;
  }

  update(dt, camera) {
    if (!this.root || !camera) return;
    const w = window.innerWidth, h = window.innerHeight;
    for (const [key, rec] of this.active) {
      rec.t -= dt;
      const t = rec.target;
      const health = t.healthOf ? t.healthOf(rec.hit) : t.health;
      const pos = t.barPosition ? t.barPosition(rec.hit) : (t.position ? t.position() : null);
      if (rec.t <= 0 || !health || !pos) {
        rec.el.remove();
        this.active.delete(key);
        continue;
      }
      _v.copy(pos).project(camera);
      if (_v.z > 1 || Math.abs(_v.x) > 1.2 || Math.abs(_v.y) > 1.2) { rec.el.style.display = 'none'; continue; }
      rec.el.style.display = 'block';
      rec.el.style.left = `${(_v.x * 0.5 + 0.5) * w}px`;
      rec.el.style.top = `${(-_v.y * 0.5 + 0.5) * h}px`;
      rec.el.style.opacity = String(Math.min(1, rec.t * 2));
      const f = Math.max(0, health.frac);
      const fill = rec.el.firstChild;
      fill.style.width = `${(f * 100).toFixed(0)}%`;
      fill.style.background = f > 0.5 ? '#4ade80' : f > 0.25 ? '#facc15' : '#ef4444';
    }
    if (this.boss) {
      this._bossT = (this._bossT || 0) - dt;
      const t = this._bossTarget;
      if (t && this._bossT > 0) {
        this.boss.style.display = 'block';
        this.boss.querySelector('.bb-name').textContent = t.health.alive ? `${t.label}` : `${t.label} — desacordado`;
        this.boss.querySelector('.bb-fill').style.width = `${(Math.max(0, t.health.frac) * 100).toFixed(1)}%`;
      } else {
        this.boss.style.display = 'none';
      }
    }
  }
}
