import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { buildProceduralWeapon, loadWeaponGLBs } from './WeaponModels.js';
import { WeaponPose } from '../player/WeaponPose.js';
import { loadWeaponPoses, saveWeaponPoses, DEFAULT_WEAPON_POSES } from '../config/weaponPoses.js';
import { WeaponWheel } from '../ui/WeaponWheel.js';
import { DamageSystem } from '../core/Combat.js';
import { Storage } from '../utils/Storage.js';

// =============================================================================
// WeaponSystem — armas no estilo GTA
// -----------------------------------------------------------------------------
// Comprar: loja ARSENAL (as armas não ficam mais jogadas pelo mapa).
// Teclado/mouse:  TAB (segurar) roda de armas em câmera lenta P&B · 1–8 categorias · Q guardar/sacar
//                 BOTÃO DIREITO mirar (câmera no ombro) · ESQUERDO atirar/golpear/arremessar
//                 R ou X recarregar · F8 calibrar a pose da arma
// Controle:       LB (segurar) roda · LB (toque) guardar/sacar · RB próxima · LT mirar · RT atirar · B recarregar
// Dano:           pedestres, coelhos, cachorro e dragão (DamageSystem). Tiros na cabeça: ×2,5.
// =============================================================================

export const WEAPON_SLOTS = [
  { id: 'desarmado', label: 'Desarmado', icon: '✊' },
  { id: 'melee', label: 'Corpo a corpo', icon: '🏏' },
  { id: 'pistolas', label: 'Pistolas', icon: '🔫' },
  { id: 'smg', label: 'Submetralhadoras', icon: '🔫' },
  { id: 'fuzis', label: 'Fuzis', icon: '🔫' },
  { id: 'espingardas', label: 'Espingardas', icon: '💥' },
  { id: 'precisao', label: 'Precisão', icon: '🎯' },
  { id: 'arremesso', label: 'Arremesso', icon: '💣' },
];

export const WEAPONS = {
  taco: { name: 'Taco de beisebol', slot: 'melee', icon: '🏏', melee: true, rate: 0.62, damage: 45, range: 2.4, price: 60 },
  pistola: { name: 'Pistola 9mm', slot: 'pistolas', icon: '🔫', rate: 0.2, mag: 15, reserve: 60, damage: 34, pellets: 1, spread: 0.006, range: 150, reload: 1.3, sound: 'pistol', price: 250, ammoPrice: 40, recoil: 0.035 },
  revolver: { name: 'Revólver .357', slot: 'pistolas', icon: '🔫', rate: 0.6, mag: 6, reserve: 36, damage: 80, pellets: 1, spread: 0.004, range: 170, reload: 2.1, sound: 'revolver', price: 450, ammoPrice: 50, recoil: 0.09 },
  submetralhadora: { name: 'Submetralhadora', slot: 'smg', icon: '🔫', rate: 0.075, auto: true, mag: 30, reserve: 180, damage: 21, pellets: 1, spread: 0.02, range: 120, reload: 1.7, sound: 'smg', price: 900, ammoPrice: 60, recoil: 0.016 },
  fuzil: { name: 'Fuzil de assalto', slot: 'fuzis', icon: '🔫', rate: 0.1, auto: true, mag: 30, reserve: 180, damage: 32, pellets: 1, spread: 0.01, range: 220, reload: 2.0, sound: 'rifle', price: 1600, ammoPrice: 80, recoil: 0.022 },
  espingarda: { name: 'Espingarda', slot: 'espingardas', icon: '💥', rate: 0.85, mag: 6, reserve: 36, damage: 16, pellets: 8, spread: 0.065, range: 45, reload: 2.4, sound: 'shotgun', price: 1100, ammoPrice: 60, recoil: 0.11 },
  sniper: { name: 'Rifle de precisão', slot: 'precisao', icon: '🎯', rate: 1.25, mag: 5, reserve: 25, damage: 190, pellets: 1, spread: 0.0006, range: 600, reload: 2.8, sound: 'sniper', scope: true, price: 2500, ammoPrice: 120, recoil: 0.14 },
  granada: { name: 'Granada', slot: 'arremesso', icon: '💣', throwable: true, rate: 1.1, mag: 1, reserve: 2, damage: 230, radius: 8, fuse: 2.6, price: 150, ammoPrice: 150 },
};
export const WEAPON_ORDER = Object.keys(WEAPONS);

/** Armas jogadas no mapa: desativado (agora se compra no ARSENAL). Mantido para drops futuros. */
export const WEAPON_SPAWNS = [];

/** Compatibilidade: modelo procedural de uma arma. */
export function buildWeaponModel(type) { return buildProceduralWeapon(type); }

const SLOWMO = 0.18;          // velocidade do mundo com a roda aberta
/**
 * Rodada 12: níveis de zoom da luneta, como no GTA V (campo de visão em graus; o normal é 60).
 * Rodinha do mouse ou D-pad ↑/↓ no controle trocam o nível mirando com o rifle de precisão.
 */
export const SCOPE_ZOOM = [{ fov: 26, label: '2x' }, { fov: 15, label: '4x' }, { fov: 8.5, label: '7x' }, { fov: 4.8, label: '12x' }];
const tmpV = new THREE.Vector3();

export class WeaponSystem {
  constructor({ scene, camera, player, physics, city, npcs = null, input = null, orbitCamera = null, domElement = null,
    damage = null, playerTarget = null } = {}) {
    this.scene = scene;
    this.camera = camera;
    this.player = player;
    this.physics = physics;
    this.city = city;
    this.npcs = npcs;
    this.input = input;
    this.orbitCamera = orbitCamera;
    this.scopeLevel = 1;             // SCOPE_ZOOM[1] = 4x ao abrir a luneta
    if (orbitCamera) {
      orbitCamera.scopeFov = SCOPE_ZOOM[this.scopeLevel].fov;
      orbitCamera.onScopeWheel = (dir) => this.zoomScope(dir > 0 ? -1 : 1);   // rodinha para frente = mais zoom
    }
    this.domElement = domElement;
    this.damage = damage || new DamageSystem();
    if (!damage && npcs && npcs.asDamageTarget) this.damage.register(npcs.asDamageTarget());
    this.playerTarget = playerTarget;
    this.canAct = () => true;  // o main.js troca (jogo iniciado, sem pausa, sem editor, a pé)
    this.inventory = {};       // type -> { mag, reserve }
    this.current = null;       // null = desarmado
    this.lastArmed = null;
    this.drawn = false;
    this.aiming = false;
    this.cooldown = 0;
    this.reloadT = 0;
    this.timeScale = 1;
    this.calibrating = false;
    this.pickups = [];         // compatibilidade (POIs do mapa): nada no chão
    this.grenades = [];
    this.stats = { shots: 0, hits: 0, kills: 0 };
    this._firing = false;
    this._aimHeld = false;
    this._latch = false;       // semiautomática: um tiro por clique
    this._threatT = 0;
    this._melee = null;
    this._throwT = 0;

    this.poses = loadWeaponPoses();
    this.pose = new WeaponPose(player, this.poses);
    this._held = {};
    for (const t of WEAPON_ORDER) {
      const m = buildProceduralWeapon(t);
      m.visible = false;
      if (scene) scene.add(m);
      this._held[t] = m;
    }
    this._buildEffects();
    this._buildHUD();
    this.wheel = new WeaponWheel({
      slots: WEAPON_SLOTS,
      items: (slot) => this.ownedInSlot(slot).map((t) => ({ type: t, name: WEAPONS[t].name, icon: WEAPONS[t].icon, ammo: this._ammoText(t) })),
      current: () => (this.drawn ? this.current : null),
      onSelect: (t) => this.equip(t),
    });
    this._bindInput();
    // modelos do Blender (assets/models/armas/armas.json) substituem os procedurais quando existirem
    if (typeof window !== 'undefined') loadWeaponGLBs((type, model) => this.setWeaponModel(type, model));
  }

  // ------------------------------------------------------------ inventário
  ownedInSlot(slot) { return WEAPON_ORDER.filter((t) => WEAPONS[t].slot === slot && this.inventory[t]); }

  _ammoText(t) {
    const d = WEAPONS[t], inv = this.inventory[t];
    if (!inv || d.melee) return '';
    if (d.throwable) return `${inv.mag + inv.reserve}x`;
    return `${inv.mag} / ${inv.reserve}`;
  }

  /** Troca o modelo de uma arma (ex.: GLB do Blender). O antigo só fica invisível (Regra de Ouro). */
  setWeaponModel(type, model) {
    const old = this._held[type];
    if (old) { old.visible = false; old.userData.replaced = true; }
    model.visible = false;
    if (this.scene) this.scene.add(model);
    this._held[type] = model;
  }

  /** Dá a arma (ou completa a munição). */
  give(type, { silent = false } = {}) {
    const def = WEAPONS[type];
    if (!def) return false;
    const inv = this.inventory[type];
    if (def.melee) this.inventory[type] = { mag: 0, reserve: 0 };
    else if (inv) inv.reserve = Math.min(def.reserve * 4, inv.reserve + def.reserve + (def.throwable ? 1 : 0));
    else this.inventory[type] = { mag: def.mag, reserve: def.reserve };
    if (!this.current) { this.current = type; this.lastArmed = type; }
    if (!silent) this._toast(`${def.icon} ${def.name} — TAB abre a roda de armas · Q saca`);
    this._refreshHUD();
    return true;
  }

  /** Munição extra (compra). */
  addAmmo(type, amount = null) {
    const def = WEAPONS[type], inv = this.inventory[type];
    if (!def || !inv || def.melee) return false;
    inv.reserve = Math.min(def.reserve * 6, inv.reserve + (amount ?? (def.throwable ? 1 : def.mag * 2)));
    this._refreshHUD();
    return true;
  }

  /** Total de munição (pente + reserva) de cada arma de fogo/arremesso: { tipo: n }. */
  ammoTotals() {
    const out = {};
    for (const [t, inv] of Object.entries(this.inventory)) {
      const def = WEAPONS[t];
      if (def && !def.melee) out[t] = inv.mag + inv.reserve;
    }
    return out;
  }

  /**
   * Fica com a fração k da munição de cada arma (saiu da cadeia: 90%). As armas continuam;
   * granada que zerar some do inventário. Retorna { antes, depois } (totais somados).
   */
  scaleAmmo(k) {
    let before = 0, after = 0;
    for (const [t, inv] of Object.entries(this.inventory)) {
      const def = WEAPONS[t];
      if (!def || def.melee) continue;
      const total = inv.mag + inv.reserve;
      const keep = Math.max(0, Math.min(total, Math.round(total * k)));
      before += total; after += keep;
      if (def.throwable && keep <= 0) {
        delete this.inventory[t];
        if (this.current === t) { this.current = WEAPON_ORDER.find((o) => this.inventory[o]) || null; this.drawn = false; }
        continue;
      }
      inv.mag = Math.min(def.throwable ? 1 : def.mag, keep);
      inv.reserve = keep - inv.mag;
    }
    this.reloadT = 0;
    this._refreshHUD();
    return { before, after };
  }

  /** Compra com o dinheiro do jogo. kind: 'arma' | 'municao'. Retorna { ok, msg }. */
  buy(type, kind = 'arma') {
    const def = WEAPONS[type];
    if (!def) return { ok: false, msg: 'Item inválido' };
    const owned = !!this.inventory[type];
    if (kind === 'arma' && owned && !def.throwable) return { ok: false, msg: 'Você já tem esta arma — compre munição.' };
    if (kind === 'municao' && (!owned || def.melee)) return { ok: false, msg: 'Compre a arma primeiro.' };
    const price = kind === 'arma' ? def.price : def.ammoPrice;
    const money = Storage.getMoney();
    if (money < price) return { ok: false, msg: `Dinheiro insuficiente: faltam $${price - money}.` };
    Storage.addMoney(-price);
    if (kind === 'arma') this.give(type, { silent: true }); else this.addAmmo(type);
    return { ok: true, msg: kind === 'arma' ? `${def.name} comprada!` : `Munição de ${def.name} comprada!` };
  }

  /** Equipa (null = desarmado). */
  equip(type) {
    if (type && !this.inventory[type]) return false;
    if (!type) { this.drawn = false; this._refreshHUD(); return true; }
    if (type !== this.current) this.reloadT = 0;
    this.current = type;
    this.lastArmed = type;
    this.drawn = true;
    if (this.npcs && this.player && !WEAPONS[type].melee) this.npcs.reportThreat(this.player.group.position, 20, 'armed');
    this._refreshHUD();
    return true;
  }

  toggleDraw() {
    if (!this.current && this.lastArmed && this.inventory[this.lastArmed]) this.current = this.lastArmed;
    if (!this.current) { this._toast('Você não tem armas. Compre no ARSENAL 🔫 (veja o mapa: M).'); return; }
    this.drawn = !this.drawn;
    if (this.drawn && this.npcs && this.player) this.npcs.reportThreat(this.player.group.position, 20, 'armed');
    this._refreshHUD();
  }

  selectSlot(i) {
    const slot = WEAPON_SLOTS[i];
    if (!slot) return;
    if (slot.id === 'desarmado') { this.equip(null); return; }
    const owned = this.ownedInSlot(slot.id);
    if (!owned.length) { this._toast(`${slot.label}: vazio — compre no ARSENAL`); return; }
    const k = owned.indexOf(this.current);
    this.equip(owned[(k + 1) % owned.length]);
  }

  nextWeapon() {
    const owned = WEAPON_ORDER.filter((t) => this.inventory[t]);
    if (!owned.length) return;
    const i = owned.indexOf(this.current);
    this.equip(owned[(i + 1) % owned.length]);
  }

  reload() {
    const inv = this.current && this.inventory[this.current];
    const def = this.current && WEAPONS[this.current];
    if (!inv || !def || def.melee || def.throwable || this.reloadT > 0 || inv.mag >= def.mag || inv.reserve <= 0) return;
    this.reloadT = def.reload;
    this._refreshHUD();
  }

  // ----------------------------------------------------------------- input
  _bindInput() {
    if (typeof window === 'undefined') return;
    const dom = this.domElement
      || (typeof document !== 'undefined' ? document.querySelector('body > canvas:not(#minimap-canvas)') : null);
    window.addEventListener('keydown', (e) => {
      const k = (e.key || '').toLowerCase();
      // F8 abre a calibração. F7 também funciona, mas no Edge/Chrome ele abre o aviso de "Navegação por cursor".
      if (k === 'f8' || k === 'f7') { e.preventDefault(); this.toggleCalibration(); return; }
      if (k === 'tab') {
        e.preventDefault(); // não troca o foco da página
        if (!e.repeat && this.canAct() && !this.calibrating) this.openWheel();
        return;
      }
      if (!this.canAct() || this.calibrating) return;
      if (this.wheel.isOpen) {
        if (k === 'q') this.wheel.cycle(-1);
        if (k === 'e') this.wheel.cycle(1);
        return;
      }
      if (k === 'q' && !e.repeat) this.toggleDraw();
      if ((k === 'x' || k === 'r') && !e.repeat) this.reload();
      const n = ['1', '2', '3', '4', '5', '6', '7', '8'].indexOf(k);
      if (n >= 0 && !e.repeat) this.selectSlot(n);
    });
    window.addEventListener('keyup', (e) => {
      if ((e.key || '').toLowerCase() === 'tab') this.closeWheel(true);
    });
    if (dom) dom.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('mousedown', (e) => {
      if (this.wheel.isOpen || this.calibrating) return;
      if (dom && e.target !== dom) return; // clique em botão da interface não atira
      if (e.button === 2) this._aimHeld = true;
      if (e.button === 0 && this.drawn && this.canAct()) this._firing = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) { this._firing = false; this._latch = false; }
      if (e.button === 2) this._aimHeld = false;
    });
    window.addEventListener('blur', () => { this._firing = false; this._aimHeld = false; this.closeWheel(false); });
  }

  openWheel() {
    if (this.wheel.isOpen) return;
    this.wheel.open();
    if (this.orbitCamera) this.orbitCamera.inputLocked = true;
    this._firing = false;
    this._setSlowmoFx(true);
  }

  closeWheel(apply = true) {
    if (!this.wheel.isOpen) return;
    this.wheel.close(apply);
    if (this.orbitCamera) this.orbitCamera.inputLocked = false;
    this._setSlowmoFx(false);
  }

  _setSlowmoFx(on) {
    if (typeof document === 'undefined') return;
    const cv = this.domElement || document.querySelector('body > canvas:not(#minimap-canvas)');
    if (cv) cv.classList.toggle('nd-slowmo', on);
    if (this._vignette) this._vignette.classList.toggle('on', on);
  }

  _pollGamepad(realDt) {
    const out = { fire: false, aim: false };
    const pad = this.input && this.input.getGamepad ? this.input.getGamepad() : null;
    if (!pad) return out;
    const b = (i) => !!(pad.buttons[i] && pad.buttons[i].pressed);
    const prev = this._padPrev || [];
    const edge = (i) => b(i) && !prev[i];
    // LB: toque = guardar/sacar; segurar = roda de armas
    if (b(4)) {
      this._lbT = (this._lbT || 0) + realDt;
      if (this._lbT > 0.22 && !this.wheel.isOpen) this.openWheel();
      if (this.wheel.isOpen) {
        const x = pad.axes[2] || 0, y = pad.axes[3] || 0;
        if (Math.hypot(x, y) > 0.55) this.wheel.pickAngle(Math.atan2(y, x));
        if (edge(5)) this.wheel.cycle(1);
      }
    } else if (prev[4]) {
      if (this.wheel.isOpen) this.closeWheel(true);
      else if ((this._lbT || 0) <= 0.22) this.toggleDraw();
      this._lbT = 0;
    }
    if (!this.wheel.isOpen) {
      // Rodada 13: sem arma na mão, RB = golpe (soco/chute) e B = pular
      if (edge(5)) { if (!this.drawn && this.onUnarmedAttack) this.onUnarmedAttack(); else this.nextWeapon(); }
      if (edge(1)) { if (this.drawn) this.reload(); else if (this.onJump) this.onJump(); }
      // luneta: D-pad ↑ aproxima, ↓ afasta (o UIManager não usa o D-pad enquanto a luneta está aberta)
      if (this.orbitCamera && this.orbitCamera.scope > 0.5) {
        if (edge(12)) this.zoomScope(1);
        if (edge(13)) this.zoomScope(-1);
      }
      out.aim = this.drawn && (pad.buttons[6] ? pad.buttons[6].value > 0.3 : false);
      out.fire = this.drawn && (pad.buttons[7] ? pad.buttons[7].value > 0.4 : false);
    }
    this._padPrev = pad.buttons.map((x) => !!(x && x.pressed));
    return out;
  }

  // ----------------------------------------------------------------- update
  /**
   * @param dt     tempo do MUNDO (já em câmera lenta quando a roda está aberta)
   * @param o      { realDt, playerPos, enabled, time }
   */
  update(dt, { realDt = dt, playerPos = null, enabled = true } = {}) {
    // câmera lenta com a roda aberta (suave, ~0,15 s)
    const tsTarget = this.wheel.isOpen ? SLOWMO : 1;
    this.timeScale += (tsTarget - this.timeScale) * Math.min(1, realDt * 12);
    this._updateEffects(dt);
    this._updateGrenades(dt);
    const active = enabled && this.canAct();
    if (!active) {
      if (this.wheel.isOpen) this.closeWheel(false);
      for (const m of Object.values(this._held)) m.visible = false;
      this._setCrosshair(false);
      this._setScope(false);
      if (this.orbitCamera) { this.orbitCamera.shoulderTarget = 0; this.orbitCamera.aimTarget = 0; this.orbitCamera.scopeTarget = 0; }
      if (this.player) { this.player.faceYawOverride = null; this.player.speedMultiplier = 1; }
      if (this.input) this.input.weaponMode = false;
      this.aiming = false;
      return;
    }
    const pad = this._pollGamepad(realDt);
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) {
        const inv = this.inventory[this.current], def = WEAPONS[this.current];
        if (inv && def) {
          const take = Math.min(def.mag - inv.mag, inv.reserve);
          inv.mag += take; inv.reserve -= take;
        }
        this._refreshHUD();
      }
    }

    const def = this.current ? WEAPONS[this.current] : null;
    const cal = this.calibrating ? this._cal : null;
    const drawn = (this.drawn && !!def) || !!cal;
    const type = cal ? cal.type : this.current;
    const tdef = WEAPONS[type] || def;
    this.aiming = drawn && !this.wheel.isOpen && (cal ? cal.state === 'mirando' : (this._aimHeld || pad.aim)) && !(tdef && tdef.melee);
    if (this.input) this.input.weaponMode = drawn;
    const oc = this.orbitCamera;
    if (oc) {
      oc.shoulderTarget = drawn && !cal ? 1 : 0;
      oc.aimTarget = this.aiming && !cal ? 1 : 0;
      oc.scopeTarget = this.aiming && !cal && tdef && tdef.scope ? 1 : 0;
    }
    this._setScope(!!(oc && oc.scope > 0.55));
    if (this.player) {
      const shooting = this._firing || pad.fire || this._melee || this._throwT > 0;
      this.player.faceYawOverride = !cal && drawn && oc && (this.aiming || shooting) ? oc.facingYaw() : null;
      this.player.speedMultiplier = this.aiming ? 0.6 : 1;
    }

    // pose (segurando / mirando) e arma na mão
    for (const [t, m] of Object.entries(this._held)) m.visible = drawn && t === type && !(WEAPONS[t].throwable && this._throwT > 0 && this._thrown);
    if (this.pose.swing > 0) this.pose.swing = Math.max(0, this.pose.swing - dt / (this.pose.swingKind === 'throw' ? 0.55 : 0.42));
    if (drawn && this.player && this.player.group) {
      const model = this._held[type];
      const aimPoint = this._aimPoint(tmpV);
      const res = this.pose.update({ type, model, drawn: true, aiming: this.aiming, camera: this.camera, aimPoint, dt: realDt });
      if (res && model) {
        model.position.copy(res.pos);
        model.quaternion.copy(res.quat);
        model.scale.setScalar(res.scale || 1);
      } else if (model) {
        model.position.copy(this.player.group.position).add(new THREE.Vector3(0, 1.1, 0));
      }
    } else {
      this.pose.update({ type, drawn: false, dt: realDt });
    }
    this._setCrosshair(drawn && !cal && !(oc && oc.scope > 0.55));
    if (!drawn || !this.player || !this.player.group) return;

    if (this._melee) this._updateMelee(dt);
    if (this._throwT > 0) this._updateThrow(dt);

    this._threatT -= dt;
    if (this._threatT <= 0 && this.npcs && !tdef.melee) { this.npcs.reportThreat(this.player.group.position, 20, 'armed'); this._threatT = 0.5; }

    const wantFire = !cal && (this._firing || pad.fire) && !this.wheel.isOpen;
    if (!wantFire) this._latch = false;
    if (wantFire && this.cooldown <= 0 && this.reloadT <= 0 && (def.auto || !this._latch)) {
      this._latch = true;
      this.fire();
    }
  }

  // ------------------------------------------------------------------- mira
  _aimPoint(out) {
    const cam = this.camera;
    const dir = this._tmpDir || (this._tmpDir = new THREE.Vector3());
    cam.getWorldDirection(dir);
    return out.copy(cam.position).addScaledVector(dir, 80);
  }

  _muzzle() {
    const m = this._held[this.current];
    if (!m) return this.player.group.position.clone().add(new THREE.Vector3(0, 1.4, 0));
    m.updateMatrixWorld(true);
    return m.localToWorld((m.userData.muzzle || new THREE.Vector3(0, 0, 0.2)).clone());
  }

  // ------------------------------------------------------------------- tiro
  fire() {
    const def = WEAPONS[this.current];
    const inv = this.inventory[this.current];
    if (!def || !inv) return;
    if (def.melee) { this._startMelee(def); return; }
    if (def.throwable) { this._startThrow(def); return; }
    if (inv.mag <= 0) { this.reload(); this._click(); this.cooldown = 0.3; return; }
    inv.mag--;
    this.cooldown = def.rate;
    this.stats.shots++;

    const cam = this.camera;
    const camDir = new THREE.Vector3();
    cam.getWorldDirection(camDir);
    const playerPos = this.player.group.position;
    // o raio sai da câmera, mas começa depois do corpo do jogador
    const ahead = Math.max(0, camDir.dot(new THREE.Vector3().subVectors(playerPos, cam.position))) + 0.8;
    const origin = cam.position.clone().addScaledVector(camDir, ahead);
    const muzzle = this._muzzle();
    const moving = this.player.isMoving ? 1.4 : 1;
    const spreadMul = (this.aiming ? 1 : 2.4) * moving;
    const right = new THREE.Vector3().crossVectors(camDir, new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(right, camDir).normalize();

    let anyHit = false;
    for (let k = 0; k < def.pellets; k++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * def.spread * spreadMul;
      const dir = camDir.clone().addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();
      let hit = this._trace(origin, dir, def.range);
      // a bala sai do CANO: se uma parede estiver entre o cano e o alvo, ela para na parede
      const toHit = new THREE.Vector3().subVectors(hit.point, muzzle);
      const len = toHit.length();
      if (len > 0.5) {
        const block = this._worldRay(muzzle, hit.point);
        if (block && block.dist < len - 0.35) hit = { point: block.point, world: true, dist: block.dist };
      }
      this._tracer(muzzle, hit.point);
      if (hit.target) {
        this.damage.apply(hit, def.damage, { from: playerPos, weapon: this.current });
        this.stats.hits++;
        anyHit = true;
        this._impact(hit.point, 'flesh');
      } else if (hit.world) {
        this._impact(hit.point, 'world');
      }
    }
    this._muzzleFlash(muzzle);
    this._bang(def.sound);
    if (this.orbitCamera) this.orbitCamera.recoil = Math.min(0.35, this.orbitCamera.recoil + (def.recoil || 0.02) * (this.aiming ? 0.7 : 1));
    if (this.npcs) this.npcs.reportThreat(playerPos, 80, 'gunshot');
    if (anyHit && this._cross) { this._cross.classList.add('hit'); clearTimeout(this._hitT); this._hitT = setTimeout(() => this._cross && this._cross.classList.remove('hit'), 120); }
    if (inv.mag <= 0 && inv.reserve > 0) this.reload();
    this._refreshHUD();
  }

  /** Quem os tiros do jogador atravessam: ele mesmo e o(a) parceiro(a) (sem fogo amigo). */
  _friendly() {
    return this.friendlyTargets && this.friendlyTargets.length ? [this.playerTarget, ...this.friendlyTargets] : this.playerTarget;
  }

  /** Raio contra alvos vivos (DamageSystem) e o mundo (física: prédios, chão, árvores). */
  _trace(origin, dir, range) {
    let best = { dist: range, point: origin.clone().addScaledVector(dir, range), target: null, world: false };
    const h = this.damage ? this.damage.raycast(origin, dir, range, { exclude: this._friendly() }) : null;
    if (h && h.dist < best.dist) best = { ...h, world: false };
    const w = this._worldRay(origin, origin.clone().addScaledVector(dir, best.dist));
    if (w && w.dist < best.dist) best = { dist: w.dist, point: w.point, target: null, world: true };
    return best;
  }

  _worldRay(from, to) {
    const world = this.physics && this.physics.world;
    if (!world || typeof world.raycastClosest !== 'function') {
      // sem física: só o chão
      if (this.city && to.y < this.city.getSurfaceHeight(to.x, to.z)) {
        const d = from.distanceTo(to);
        return { dist: d, point: to.clone() };
      }
      return null;
    }
    const res = new CANNON.RaycastResult();
    const pb = this.player && this.player.body;
    // os corpos dos veículos (grupo 4) ficam de fora: o tiro neles é tratado pelo alvo "veiculos"
    // do DamageSystem (senão a caixa da física "rouba" o acerto e o carro não leva dano)
    world.raycastClosest(new CANNON.Vec3(from.x, from.y, from.z), new CANNON.Vec3(to.x, to.y, to.z),
      { skipBackfaces: true, collisionFilterMask: -1 & ~4 }, res);
    if (!res.hasHit || res.body === pb) return null;
    return { dist: res.distance, point: new THREE.Vector3(res.hitPointWorld.x, res.hitPointWorld.y, res.hitPointWorld.z), body: res.body };
  }

  // --------------------------------------------------------- corpo a corpo
  _startMelee(def) {
    this.cooldown = def.rate;
    this.pose.swing = 1;
    this.pose.swingKind = 'melee';
    this._melee = { t: 0.16, done: false, def };
    this._bang('swing');
  }

  _updateMelee(dt) {
    const m = this._melee;
    m.t -= dt;
    if (m.t > 0 || m.done) { if (this.pose.swing <= 0) this._melee = null; return; }
    m.done = true;
    const g = this.player.group;
    const fwd = new THREE.Vector3(Math.sin(g.rotation.y), 0, Math.cos(g.rotation.y));
    const chest = g.position.clone().add(new THREE.Vector3(0, 1.2, 0));
    const hitSet = new Set();
    for (const a of [-0.45, -0.2, 0, 0.2, 0.45]) {
      for (const dy of [0.35, 0, -0.45]) {
        const d = fwd.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), a).add(new THREE.Vector3(0, dy * 0.5, 0)).normalize();
        const h = this.damage.raycast(chest, d, m.def.range, { exclude: this._friendly() });
        const key = h && (h.npc || h.target);
        if (h && !hitSet.has(key)) {
          hitSet.add(key);
          this.damage.apply(h, m.def.damage, { from: g.position, weapon: 'taco', melee: true });
          this._impact(h.point, 'flesh');
          this._bang('thud');
        }
      }
    }
    if (hitSet.size && this.npcs) this.npcs.reportThreat(g.position, 25, 'gunshot');
  }

  // ------------------------------------------------------------- granadas
  _startThrow(def) {
    const inv = this.inventory[this.current];
    if (!inv || inv.mag + inv.reserve <= 0) return;
    this.cooldown = def.rate;
    this.pose.swing = 1;
    this.pose.swingKind = 'throw';
    this._throwT = 0.3;
    this._thrown = false;
  }

  _updateThrow(dt) {
    this._throwT -= dt;
    if (this._thrown || this._throwT > 0.05) { if (this._throwT <= 0) this._throwT = 0; return; }
    this._thrown = true;
    const def = WEAPONS.granada, inv = this.inventory.granada;
    if (!inv) return;
    const from = this._muzzle();
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    const vel = dir.multiplyScalar(this.aiming ? 18 : 14).add(new THREE.Vector3(0, this.aiming ? 4.5 : 5.5, 0));
    this.spawnGrenade(from, vel, def.fuse);
    inv.mag -= 1;
    if (inv.mag <= 0 && inv.reserve > 0) { inv.mag = 1; inv.reserve -= 1; }
    if (inv.mag <= 0) {
      delete this.inventory.granada;
      this.drawn = false;
      this.current = WEAPON_ORDER.find((t) => this.inventory[t]) || null;
    }
    this._refreshHUD();
  }

  spawnGrenade(pos, vel, fuse = 2.6) {
    // pool fixo de 6 granadas (nada é criado/destruído durante o jogo)
    if (!this._grenadePool) {
      this._grenadePool = [];
      for (let i = 0; i < 6; i++) {
        const m = buildProceduralWeapon('granada');
        m.visible = false;
        if (this.scene) this.scene.add(m);
        this._grenadePool.push(m);
      }
      this._grenadeIdx = 0;
    }
    const mesh = this._grenadePool[this._grenadeIdx++ % this._grenadePool.length];
    const prev = this.grenades.find((x) => x.mesh === mesh);
    if (prev) this.explode(prev.pos, WEAPONS.granada.radius, WEAPONS.granada.damage, prev);
    mesh.position.copy(pos);
    mesh.visible = true;
    const g = { mesh, pos: pos.clone(), vel: vel.clone(), fuse, spin: new THREE.Vector3(Math.random() * 9, Math.random() * 9, 0) };
    this.grenades.push(g);
    return g;
  }

  _updateGrenades(dt) {
    if (!this.grenades.length || !(dt > 0)) return;
    for (const g of this.grenades) {
      if (g.exploded) continue;
      g.fuse -= dt;
      g.vel.y -= 9.8 * dt;
      const next = g.pos.clone().addScaledVector(g.vel, dt);
      const wall = this._worldRay(g.pos, next);
      if (wall && wall.dist < g.pos.distanceTo(next)) {
        // quica na parede: inverte a componente principal e perde energia
        const n = next.clone().sub(g.pos).normalize();
        g.vel.reflect(Math.abs(n.y) > 0.7 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(n.x, 0, n.z).normalize()).multiplyScalar(0.4);
        next.copy(wall.point).addScaledVector(n, -0.08);
      }
      const ground = this.city ? this.city.getSurfaceHeight(next.x, next.z) : 0;
      if (next.y < ground + 0.05) {
        next.y = ground + 0.05;
        if (g.vel.y < 0) g.vel.y = -g.vel.y * 0.35;
        g.vel.x *= 0.7; g.vel.z *= 0.7;
        if (Math.abs(g.vel.y) < 0.6) g.vel.y = 0;
      }
      g.pos.copy(next);
      g.mesh.position.copy(next);
      g.mesh.rotation.x += g.spin.x * dt; g.mesh.rotation.y += g.spin.y * dt;
      if (g.fuse <= 0) this.explode(g.pos, WEAPONS.granada.radius, WEAPONS.granada.damage, g);
    }
    this.grenades = this.grenades.filter((g) => !g.exploded);
  }

  /** Explosão: dano em área (inclui o jogador), clarão, tremor e todos fogem. */
  explode(pos, radius = 8, dmg = 230, g = null) {
    if (g) { g.exploded = true; g.mesh.visible = false; }
    const n = this.damage ? this.damage.explode(pos, radius, dmg, { from: pos, explosion: true }) : 0;
    this._explosionFx(pos);
    this._bang('boom');
    if (this.orbitCamera && this.camera) {
      const d = this.camera.position.distanceTo(pos);
      this.orbitCamera.shake = Math.max(this.orbitCamera.shake, THREE.MathUtils.clamp(1.2 - d / 45, 0, 1));
    }
    if (this.npcs) this.npcs.reportThreat(pos, 70, 'gunshot');
    return n;
  }

  // ---------------------------------------------------------------- efeitos
  _buildEffects() {
    const N = 64, data = new Uint8Array(N * N * 4);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const r = Math.hypot((x + 0.5) / N * 2 - 1, (y + 0.5) / N * 2 - 1);
      const a = Math.max(0, 1 - r) ** 1.6;
      const k = (y * N + x) * 4;
      data[k] = 255; data[k + 1] = 255; data[k + 2] = 255; data[k + 3] = Math.round(a * 255);
    }
    const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
    tex.needsUpdate = true;
    this._glowTex = tex;
    this._flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0xffd9a0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this._flash.scale.setScalar(0.5);
    this._flash.visible = false;
    this._flashT = 0;
    // explosão: sprite grande + bola de fogo (sem luz extra para não recompilar shaders)
    this._boom = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0xff9a3c, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this._boom.visible = false;
    this._boomT = 0;
    if (this.scene) this.scene.add(this._flash, this._boom);

    // traçantes: cilindros finos que "voam" do cano até o alvo (bem visíveis com a câmera no ombro)
    const tGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2);
    this._tracers = [];
    for (let i = 0; i < 32; i++) {   // 32: os inimigos também usam (fxShot)
      const mesh = new THREE.Mesh(tGeo, new THREE.MeshBasicMaterial({ color: 0xffe7a8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
      mesh.frustumCulled = false;
      mesh.visible = false;
      if (this.scene) this.scene.add(mesh);
      this._tracers.push({ mesh, a: new THREE.Vector3(), b: new THREE.Vector3(), t: 1, dur: 0.1 });
    }
    this._sparks = [];
    for (let i = 0; i < 24; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, color: 0xffd08a }));
      s.visible = false;
      if (this.scene) this.scene.add(s);
      this._sparks.push({ s, t: 0 });
    }
    this._tracerIdx = 0;
    this._sparkIdx = 0;
  }

  /**
   * Tiro de OUTRA pessoa (inimigos, guardas, mercenários): traçante, clarão no cano, impacto
   * e estampido com volume pela distância até a câmera. impact: 'world' | 'flesh' | null.
   */
  fxShot(from, to, { sound = 'rifle', impact = 'world' } = {}) {
    this._tracer(from, to);
    this._muzzleFlash(from);
    if (impact) this._impact(to, impact);
    const ear = this.camera ? this.camera.position : null;
    const d = ear ? ear.distanceTo(from) : 0;
    const vol = Math.max(0, 1 - d / 130);
    if (vol > 0.03) this._bang(sound, vol * 0.85);
  }

  _tracer(a, b) {
    const tr = this._tracers[this._tracerIdx++ % this._tracers.length];
    tr.a.copy(a); tr.b.copy(b);
    const d = a.distanceTo(b);
    tr.dur = THREE.MathUtils.clamp(d / 420, 0.05, 0.28);   // ~420 m/s: dá para ver a bala ir
    tr.t = 0;
    tr.len = Math.min(d, Math.max(1.6, d * 0.22));
    tr.mesh.visible = true;
  }

  _impact(p, kind = 'world') {
    const sp = this._sparks[this._sparkIdx++ % this._sparks.length];
    sp.s.position.copy(p);
    sp.s.material.color.setHex(kind === 'flesh' ? 0xb3122a : 0xffd08a);
    sp.s.material.blending = kind === 'flesh' ? THREE.NormalBlending : THREE.AdditiveBlending;
    sp.s.scale.setScalar(kind === 'flesh' ? 0.25 : 0.35);
    sp.s.visible = true;
    sp.t = 0.2;
    sp.kind = kind;
  }

  _muzzleFlash(p) {
    this._flash.position.copy(p);
    this._flash.material.rotation = Math.random() * Math.PI;
    this._flash.scale.setScalar(0.35 + Math.random() * 0.25);
    this._flash.visible = true;
    this._flashT = 0.05;
  }

  _explosionFx(p) {
    this._boom.position.copy(p).add(new THREE.Vector3(0, 1, 0));
    this._boom.visible = true;
    this._boomT = 0.6;
  }

  _updateEffects(dt) {
    if (!(dt > 0)) return;
    if (this._flashT > 0) {
      this._flashT -= dt;
      if (this._flashT <= 0) this._flash.visible = false;
    }
    if (this._boomT > 0) {
      this._boomT -= dt;
      const k = 1 - this._boomT / 0.6;
      this._boom.scale.setScalar(2 + k * 14);
      this._boom.material.opacity = Math.max(0, 1 - k);
      if (this._boomT <= 0) this._boom.visible = false;
    }
    for (const tr of this._tracers) {
      if (tr.t >= 1) continue;
      tr.t = Math.min(1, tr.t + dt / tr.dur);
      const total = tr.a.distanceTo(tr.b);
      const head = tr.t * total;
      const tail = Math.max(0, head - tr.len);
      const dir = tmpV.subVectors(tr.b, tr.a).normalize();
      tr.mesh.position.copy(tr.a).addScaledVector(dir, tail);
      tr.mesh.lookAt(tr.mesh.position.clone().add(dir));
      tr.mesh.scale.set(0.012, 0.012, Math.max(0.01, head - tail));
      tr.mesh.material.opacity = 0.95 * (1 - tr.t * 0.5);
      if (tr.t >= 1) tr.mesh.visible = false;
    }
    for (const sp of this._sparks) {
      if (sp.t <= 0) continue;
      sp.t -= dt;
      sp.s.scale.setScalar((sp.kind === 'flesh' ? 0.25 : 0.35) + (0.2 - sp.t) * 2);
      sp.s.material.opacity = Math.max(0, sp.t / 0.2);
      if (sp.t <= 0) sp.s.visible = false;
    }
  }

  // ------------------------------------------------------------------- som
  _audio() {
    if (typeof window === 'undefined') return null;
    if (!this._ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this._ctx = new AC();
    }
    if (this._ctx.state === 'suspended') this._ctx.resume();
    return this._ctx;
  }

  _bang(kind, volume = 1) {
    const ctx = this._audio();
    if (!ctx) return;
    const P = {
      pistol: [0.22, 2400, 0.6, 4], revolver: [0.35, 1700, 0.85, 3], smg: [0.12, 3200, 0.5, 4], rifle: [0.2, 2600, 0.7, 3.5],
      shotgun: [0.45, 1400, 0.9, 2.5], sniper: [0.7, 1200, 1.0, 2], boom: [1.4, 500, 1.0, 1.6], swing: [0.18, 900, 0.18, 1.2], thud: [0.12, 500, 0.5, 3],
    }[kind] || [0.2, 2400, 0.6, 4];
    const [dur, freq, vol, curve] = P;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / ch.length, curve);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = Math.max(0.3, this.timeScale); // câmera lenta: som grave
    const lp = ctx.createBiquadFilter();
    lp.type = kind === 'swing' ? 'bandpass' : 'lowpass';
    lp.frequency.value = freq;
    const gain = ctx.createGain();
    gain.gain.value = vol * volume;
    src.connect(lp).connect(gain).connect(ctx.destination);
    src.start();
  }

  _click() {
    const ctx = this._audio();
    if (!ctx) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = 900; g.gain.value = 0.08;
    o.connect(g).connect(ctx.destination);
    o.start(); o.stop(ctx.currentTime + 0.03);
  }

  // ------------------------------------------------------------------- HUD
  _buildHUD() {
    if (typeof document === 'undefined') return;
    const hud = document.createElement('div');
    hud.id = 'weapon-hud';
    hud.style.display = 'none';
    document.body.appendChild(hud);
    const cross = document.createElement('div');
    cross.id = 'crosshair';
    cross.style.display = 'none';
    document.body.appendChild(cross);
    const scope = document.createElement('div');
    scope.id = 'scope-overlay';
    scope.style.display = 'none';
    document.body.appendChild(scope);
    const vig = document.createElement('div');
    vig.id = 'slowmo-vignette';
    document.body.appendChild(vig);
    const toast = document.getElementById('game-toast') || document.createElement('div');
    if (!toast.id) {
      toast.id = 'game-toast';
      toast.style.cssText = 'position:fixed;left:50%;top:70px;transform:translateX(-50%);z-index:1001;background:rgba(15,23,42,.9);'
        + 'color:#fff;font:600 15px system-ui,sans-serif;padding:8px 16px;border-radius:10px;display:none;pointer-events:none;';
      document.body.appendChild(toast);
    }
    this._hud = hud; this._cross = cross; this._toastEl = toast; this._scopeEl = scope; this._vignette = vig;
  }

  _refreshHUD() {
    if (!this._hud) return;
    const def = this.current && WEAPONS[this.current];
    if (!def || !this.drawn) { this._hud.style.display = 'none'; return; }
    this._hud.style.display = 'block';
    const inv = this.inventory[this.current];
    const ammo = def.melee ? '' : def.throwable ? `<b>${inv.mag + inv.reserve}</b>` : `<b>${inv.mag}</b><span>/ ${inv.reserve}</span>`;
    const state = this.reloadT > 0 ? '<em>RECARREGANDO…</em>' : '';
    this._hud.innerHTML = `<div class="wh-icon">${def.icon}</div><div class="wh-body"><div class="wh-name">${def.name}</div><div class="wh-ammo">${ammo}${state}</div></div>`;
  }

  _setCrosshair(v) {
    if (!this._cross) return;
    this._cross.style.display = v ? 'block' : 'none';
    if (v) this._cross.classList.toggle('aim', this.aiming);
  }

  _setScope(v) {
    if (!this._scopeEl) return;
    this._scopeEl.style.display = v ? 'block' : 'none';
    if (v) {
      const lbl = `🔭 ${SCOPE_ZOOM[this.scopeLevel].label}  ·  rodinha / D-pad ↑↓`;
      if (!this._scopeTxt) {
        this._scopeTxt = document.createElement('div');
        this._scopeTxt.className = 'scope-zoom';
        this._scopeEl.appendChild(this._scopeTxt);
      }
      if (this._scopeTxt.textContent !== lbl) this._scopeTxt.textContent = lbl;
    }
  }

  /** Luneta: +1 aproxima, -1 afasta (níveis SCOPE_ZOOM). Retorna o nível atual. */
  zoomScope(d) {
    const n = Math.max(0, Math.min(SCOPE_ZOOM.length - 1, this.scopeLevel + d));
    if (n !== this.scopeLevel) {
      this.scopeLevel = n;
      if (this.orbitCamera) this.orbitCamera.scopeFov = SCOPE_ZOOM[n].fov;
      this._clickZoom();
      this._setScope(!!(this.orbitCamera && this.orbitCamera.scope > 0.55));
    }
    return this.scopeLevel;
  }

  /** "Clique" curtinho da luneta girando. */
  _clickZoom() {
    const ac = this._audio();
    if (!ac || !ac.createOscillator) return;
    try {
      const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
      o.type = 'square'; o.frequency.value = 2400;
      g.gain.setValueAtTime(0.025, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
      o.connect(g).connect(ac.destination); o.start(t); o.stop(t + 0.04);
    } catch (_) { /* sem áudio */ }
  }

  _toast(text) {
    if (!this._toastEl) return;
    this._toastEl.textContent = text;
    this._toastEl.style.display = 'block';
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => { this._toastEl.style.display = 'none'; }, 2600);
  }

  // ------------------------------------------------ calibração da pose (F8)
  /**
   * Painel para ajustar como o personagem SEGURA e MIRA cada arma. Mudanças valem na hora,
   * ficam salvas no navegador e "Copiar JSON" gera o texto para colar em src/config/weaponPoses.js.
   */
  async toggleCalibration() {
    if (typeof document === 'undefined') return;
    if (this.calibrating) { this.calibrating = false; if (this._gui) this._gui.hide(); this._toast('Calibração fechada (valores salvos)'); return; }
    if (!this.canAct()) { this._toast('Calibração: entre no jogo a pé primeiro'); return; }
    this.calibrating = true;
    if (!this._cal) this._cal = { type: this.current || 'pistola', state: 'segurando' };
    if (!this._gui) await this._buildCalibrationGUI();
    this._gui.show();
    this._toast('🔧 Calibrar arma: arraste a câmera para olhar · F8 fecha');
  }

  async _buildCalibrationGUI() {
    const { default: GUI } = await import('lil-gui');
    const gui = new GUI({ title: '🔧 Calibrar arma (F8)', width: 330 });
    gui.domElement.style.zIndex = '3000';
    const cal = this._cal;
    const pose = () => this.poses[cal.type];
    const save = () => { clearTimeout(this._saveT); this._saveT = setTimeout(() => saveWeaponPoses(this.poses), 250); };
    let folders = [];
    const rebuild = () => {
      folders.forEach((f) => f.destroy());
      folders = [];
      const p = pose();
      const vec = (parent, obj, key, labels, min, max, step) => labels.forEach((l, i) => parent.add(obj[key], i, min, max, step).name(l).onChange(save));
      const fArma = gui.addFolder('Arma na mão (pegada)'); folders.push(fArma);
      vec(fArma, p.grip, 'pos', ['Posição X (esq+)', 'Posição Y (cima+)', 'Posição Z (frente+)'], -0.3, 0.3, 0.002);
      vec(fArma, p.grip, 'rot', ['Girar X (inclinar)', 'Girar Y (virar)', 'Girar Z (rolar)'], -180, 180, 1);
      fArma.add(p.grip, 'scale', 0.3, 3, 0.01).name('Escala').onChange(save);
      const fMao = gui.addFolder('Mãos (rotação extra)'); folders.push(fMao);
      vec(fMao, p, 'handR', ['Mão direita X', 'Mão direita Y', 'Mão direita Z'], -180, 180, 1);
      vec(fMao, p, 'handL', ['Mão esquerda X', 'Mão esquerda Y', 'Mão esquerda Z'], -180, 180, 1);
      vec(fMao, p, 'leftGrip', ['Ponto mão esq. X', 'Ponto mão esq. Y', 'Ponto mão esq. Z'], -0.4, 0.4, 0.002);
      fMao.add(p, 'leftHand', { 'Nunca': 'never', 'Só mirando': 'aim', 'Sempre (2 mãos)': 'always' }).name('Mão esquerda na arma').onChange(save);
      const fHold = gui.addFolder('Segurando (sem mirar)'); folders.push(fHold);
      fHold.add(p.hold, 'mode', { 'Segue a animação': 'anim', 'Posição fixa (IK)': 'ik' }).name('Modo').onChange(save);
      vec(fHold, p.hold, 'hand', ['Mão: direita', 'Mão: altura', 'Mão: frente'], -0.6, 1.8, 0.005);
      fHold.add(p.hold, 'pitch', -90, 60, 1).name('Inclinação do cano').onChange(save);
      fHold.add(p.hold, 'yaw', -90, 90, 1).name('Direção do cano').onChange(save);
      const fAim = gui.addFolder('Mirando (botão direito)'); folders.push(fAim);
      vec(fAim, p.aim, 'hand', ['Mão: direita', 'Mão: cima', 'Mão: frente'], -0.6, 0.9, 0.005);
      fAim.add(p.aim, 'yaw', -30, 30, 0.5).name('Desvio do cano').onChange(save);
      fAim.add(p, 'spine', 0, 1, 0.01).name('Coluna acompanha o olhar').onChange(save);
      const fCot = gui.addFolder('Cotovelos (para onde apontam)'); folders.push(fCot);
      vec(fCot, p, 'elbowR', ['Direito: lado', 'Direito: altura', 'Direito: frente'], -1.5, 1.5, 0.01);
      vec(fCot, p, 'elbowL', ['Esquerdo: lado', 'Esquerdo: altura', 'Esquerdo: frente'], -1.5, 1.5, 0.01);
      folders.forEach((f) => f.close());
      fArma.open();
    };
    gui.add(cal, 'type', WEAPON_ORDER).name('Arma').onChange(() => rebuild());
    gui.add(cal, 'state', { 'Segurando': 'segurando', 'Mirando': 'mirando' }).name('Estado (prévia)');
    const views = {
      frente: () => { if (this.orbitCamera && this.player) this.orbitCamera.yaw = this.player.group.rotation.y; },
      lado: () => { if (this.orbitCamera && this.player) this.orbitCamera.yaw = this.player.group.rotation.y + Math.PI / 2; },
      tras: () => { if (this.orbitCamera && this.player) this.orbitCamera.yaw = this.player.group.rotation.y + Math.PI; },
      copiar: () => {
        const out = {};
        for (const t of WEAPON_ORDER) out[t] = this.poses[t];
        const txt = JSON.stringify(out, null, 2);
        console.log('[Calibração] Cole em src/config/weaponPoses.js (DEFAULT_WEAPON_POSES):\n', txt);
        if (navigator.clipboard) navigator.clipboard.writeText(txt).catch(() => {});
        this._toast('📋 JSON copiado (e impresso no console F12)');
      },
      restaurar: () => {
        this.poses[cal.type] = JSON.parse(JSON.stringify(DEFAULT_WEAPON_POSES[cal.type] || DEFAULT_WEAPON_POSES._base));
        saveWeaponPoses(this.poses);
        rebuild();
      },
      fechar: () => this.toggleCalibration(),
    };
    gui.add(views, 'frente').name('👁 Ver de frente');
    gui.add(views, 'lado').name('👁 Ver de lado');
    gui.add(views, 'tras').name('👁 Ver de trás');
    gui.add(views, 'copiar').name('📋 Copiar JSON (todas)');
    gui.add(views, 'restaurar').name('↺ Restaurar padrão desta arma');
    gui.add(views, 'fechar').name('✖ Fechar (F8)');
    this._gui = gui;
    rebuild();
  }
}
