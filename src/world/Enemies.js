import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HumanoidCrowd, poseFor, BODY, randomAppearance } from './Humanoid.js';
import { Health } from '../core/Combat.js';
import { obbCircle, vehicleOBB } from './vehicles/VehicleCollision.js';

// =============================================================================
// Enemies — gente ARMADA: gangues de rua, mercenários do General Kael, seguranças, chefes
// -----------------------------------------------------------------------------
// • Gangues andam em grupo pelo território (TURFS) e ficam na delas. Viram hostis se o
//   jogador mirar neles, atirar perto, ferir alguém do grupo ou responder mal (conversa T).
// • Mercenários/seguranças das missões já chegam atirando.
// • Combate: encaram o jogador, mantêm distância conforme a arma, andam de lado, atiram em
//   rajadas só com linha de visão (a física bloqueia: paredes, carros), erram mais de longe e
//   com o jogador correndo, recarregam. Tiro no carro do jogador danifica o carro.
// • Corpos instanciados (HumanoidCrowd, 6 draw calls) + 2 malhas de arma. Pool fixo.
// =============================================================================

export const TEAMS = {
  sindicato: { label: 'Sindicato da Coroa', hp: 120, armor: 0, acc: 0.27, gun: 'pistola', radar: true,
    app: { shirt: 0x161616, pants: 0x1c1c1c, shoes: 0x111111 } },
  vandalos: { label: 'Os Vândalos', hp: 100, armor: 0, acc: 0.22, gun: 'pistola', radar: true,
    app: { shirt: 0x2f7d32, pants: 0x34383d, shoes: 0xeeeeee } },
  mercenario: { label: 'Mercenário de Kael', hp: 150, armor: 60, acc: 0.32, gun: 'fuzil', alwaysArmed: true,
    app: { shirt: 0x2b2f33, pants: 0x1e2226, shoes: 0x111111, hair: 0x111111 } },
  guarda: { label: 'Segurança de Valério', hp: 130, armor: 30, acc: 0.3, gun: 'submetralhadora', alwaysArmed: true,
    app: { shirt: 0x1f2a44, pants: 0x14161c, shoes: 0x111111 } },
  chefe: { label: 'Dom Valério', hp: 420, armor: 80, acc: 0.36, gun: 'revolver', alwaysArmed: true, boss: true,
    app: { shirt: 0xe8e1d4, pants: 0x2a2a2a, shoes: 0x3b2314, hair: 0x8a8a8a } },
  // Polícia (Police.js decide quando atiram: só com 2+ estrelas; com 1 estrela vêm prender)
  policia: { label: 'Polícia', hp: 130, armor: 40, acc: 0.26, gun: 'pistola', alwaysArmed: true, police: true,
    app: { shirt: 0x1e3a6e, pants: 0x14192b, shoes: 0x0e0e10 } },
};

export const ENEMY_GUNS = {
  pistola: { dmg: 13, rate: 0.5, burst: 3, mag: 12, range: 45, sound: 'pistol', mesh: 'pistol', dist: 10 },
  revolver: { dmg: 26, rate: 0.85, burst: 2, mag: 6, range: 50, sound: 'revolver', mesh: 'pistol', dist: 11 },
  submetralhadora: { dmg: 8, rate: 0.11, burst: 6, mag: 30, range: 40, sound: 'smg', mesh: 'rifle', dist: 12 },
  fuzil: { dmg: 12, rate: 0.13, burst: 5, mag: 30, range: 75, sound: 'rifle', mesh: 'rifle', dist: 17 },
};

/** Territórios de gangue no mapa (centro, raio e tamanho do grupo). */
export const TURFS = [
  { id: 'docas', team: 'sindicato', x: 44, z: 300, r: 42, size: 4 },
  { id: 'oeste', team: 'vandalos', x: -132, z: 132, r: 40, size: 3 },
  { id: 'nordeste', team: 'vandalos', x: 176, z: -132, r: 38, size: 3 },
];

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const angDiff = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
const _M = new THREE.Matrix4(), _T = new THREE.Matrix4(), _R = new THREE.Matrix4(), _S = new THREE.Matrix4();
const _v = new THREE.Vector3(), _w = new THREE.Vector3();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

function gunGeometry(kind) {
  const parts = [];
  const add = (w, h, d, x, y, z) => parts.push(new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed());
  if (kind === 'pistol') {
    add(0.035, 0.05, 0.2, 0, 0.03, 0.07);
    add(0.032, 0.11, 0.045, 0, -0.03, -0.005);
  } else {
    add(0.05, 0.08, 0.46, 0, 0.03, 0.14);
    add(0.025, 0.025, 0.3, 0, 0.045, 0.5);
    add(0.04, 0.15, 0.06, 0, -0.06, 0.12);
    add(0.045, 0.1, 0.24, 0, 0.0, -0.16);
    add(0.03, 0.09, 0.04, 0, -0.04, -0.01);
  }
  for (const g of parts) for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  return mergeGeometries(parts, false);
}

export class Enemies {
  constructor({ scene, city = null, npcs = null, damage = null, physics = null, weapons = null, player = null,
    vehicles = null, capacity = 28, seed = 99 } = {}) {
    this.scene = scene;
    this.city = city;
    this.npcs = npcs;
    this.damage = damage;
    this.physics = physics;
    this.weapons = weapons;
    this.player = player;
    this.vehicles = vehicles;
    this.playerTarget = null;          // alvo do jogador no DamageSystem (PlayerHealth.target)
    this.canAct = () => true;
    this.onProvoke = null;             // (grupo, time) => void   (aviso na tela)
    this.onKill = null;                // (inimigo) => void
    this.onHurt = null;                // (inimigo, dano, info) => void  (Police: atacaram um policial)
    this.turfs = TURFS.map((t) => ({ ...t, group: null, cooldown: 0 }));
    let a = seed >>> 0;
    this.rand = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    this.crowd = new HumanoidCrowd({ scene, capacity: capacity + 1 });
    this.list = [];
    for (let i = 0; i < capacity; i++) {
      const app = randomAppearance(this.rand);
      this.list.push({ id: i, slot: this.crowd.add(app), app, active: false, health: new Health(100), state: 'off', x: 0, y: -500, z: 0, yaw: 0, phase: 0 });
      this.crowd.setVisible(i, false);
    }
    const mat = new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.45, metalness: 0.7 });
    this.gunMeshes = {};
    for (const kind of ['pistol', 'rifle']) {
      const m = new THREE.InstancedMesh(gunGeometry(kind), mat, capacity);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.castShadow = true;
      for (let i = 0; i < capacity; i++) m.setMatrixAt(i, ZERO);
      m.name = `inimigos_${kind}`;
      if (scene) scene.add(m);
      this.gunMeshes[kind] = m;
    }
    this.time = 0;
    this.kills = 0;
    this._groupId = 0;
    this._res = new CANNON.RaycastResult();
    this._bindKeys();
  }

  // ===================================================================== pool
  /**
   * Coloca uma pessoa armada no mundo.
   * opts: { hostile, tag, group, gun, hp, killCivilians, patrol: [[x,z]...], guardPost: {x,z}, name }
   */
  spawn(team, x, z, yaw = 0, opts = {}) {
    const e = this.list.find((o) => !o.active);
    if (!e) return null;
    const T = TEAMS[team] || TEAMS.vandalos;
    const app = { ...randomAppearance(this.rand), ...T.app, height: 0.96 + this.rand() * 0.12 };
    Object.assign(e, {
      active: true, team, T, app, x, z, y: this._ground(x, z, opts.y), yaw, clamp: opts.clamp || null, state: opts.hostile ? 'combat' : 'idle',
      hostile: !!opts.hostile, tag: opts.tag || null, group: opts.group ?? null, leader: opts.leader ?? null, offset: opts.offset || [0, 0],
      gun: opts.gun || T.gun, killCivilians: opts.killCivilians || 0, patrol: opts.patrol || null, patrolIdx: 0,
      guardPost: opts.guardPost || null, name: opts.name || T.label,
      fireT: 0.6 + this.rand() * 1.2, burstLeft: 0, reloadT: 0, ammo: 0, warm: 0, los: false, losT: 0, strafeT: 0, strafeDir: 1,
      aimedT: 0, deadT: 0, curSpeed: 0, phase: this.rand() * 10, distBias: (this.rand() - 0.5) * 6, from: null, to: null, alertT: 0,
      vx: 0, vz: 0, approach: opts.approach || null, unit: opts.unit || null, turf: opts.turf || null,
    });
    e.health = new Health(opts.hp || T.hp, { armor: T.armor, maxArmor: Math.max(1, T.armor) });
    e.ammo = ENEMY_GUNS[e.gun].mag;
    this.crowd.setAppearance(e.slot, app);
    this.crowd.setVisible(e.slot, true);
    return e;
  }

  release(e) {
    if (!e || !e.active) return;
    e.active = false;
    e.state = 'off';
    this.crowd.setVisible(e.slot, false);
    for (const m of Object.values(this.gunMeshes)) m.setMatrixAt(e.slot, ZERO);
  }

  /** Grupo (gangue) andando junto: o primeiro lidera, os outros seguem em formação. */
  spawnGroup(team, x, z, n, opts = {}) {
    const g = ++this._groupId;
    const members = [];
    const forms = [[0, 0], [-1.3, -1.6], [1.3, -1.6], [0, -3.0], [-1.6, -3.4], [1.6, -3.4]];
    let leader = null;
    for (let i = 0; i < n; i++) {
      const [ox, oz] = forms[i % forms.length];
      const e = this.spawn(team, x + ox, z + oz, opts.yaw || 0, { ...opts, group: g, offset: [ox, oz] });
      if (!e) break;
      if (!leader) leader = e;
      e.leader = leader === e ? null : leader;
      members.push(e);
    }
    return { id: g, members, leader };
  }

  get active() { return this.list.filter((e) => e.active); }
  aliveCount(tag = null) { return this.list.filter((e) => e.active && e.state !== 'dead' && (tag === null || e.tag === tag)).length; }
  hostileCount() { return this.list.filter((e) => e.active && e.hostile && e.state !== 'dead').length; }
  clearTag(tag) { for (const e of this.list) if (e.active && e.tag === tag) this.release(e); }

  /** Vira hostil (e avisa o grupo inteiro). */
  provoke(e, from = null) {
    if (!e || !e.active || e.state === 'dead') return;
    const targets = e.group !== null ? this.list.filter((o) => o.active && o.group === e.group && o.state !== 'dead') : [e];
    let changed = false;
    for (const o of targets) {
      if (!o.hostile) { o.hostile = true; o.state = 'combat'; o.fireT = 0.4 + this.rand() * 0.6; changed = true; }
    }
    if (changed && this.onProvoke) this.onProvoke(targets, e.T);
  }

  /** Tiro/explosão perto: gangues por perto sacam as armas e procuram o atirador. */
  reportGunshot(pos, radius = 45) {
    for (const e of this.list) {
      if (!e.active || e.hostile || e.state === 'dead') continue;
      if (Math.hypot(e.x - pos.x, e.z - pos.z) < radius) e.alertT = Math.max(e.alertT, 6);
    }
  }

  // =================================================================== update
  // groundAt (opcional, main.js): chão medido na física no castelo e na escada (Rodada 14)
  _ground(x, z, y) {
    if (this.groundAt) return this.groundAt(x, z, y);
    return this.city ? this.city.getSurfaceHeight(x, z) : 0;
  }

  /**
   * @param ctx { playerPos, camera, inVehicle, vehicle, playerMoving, aiming, aimDir (Vector3), aimFrom, playerArmed }
   */
  update(dt, ctx = {}) {
    if (dt > 0) {
      this.time += dt;
      this._turfs(dt, ctx);
      for (const e of this.list) if (e.active) this._think(e, dt, ctx);
      this._collide(dt);
    }
    this._render(ctx);
  }

  _turfs(dt, ctx) {
    const P = ctx.playerPos;
    if (!P || !this.npcs || !this.npcs.graph) return;
    for (const t of this.turfs) {
      t.cooldown = Math.max(0, t.cooldown - dt);
      const d = Math.hypot(P.x - t.x, P.z - t.z);
      const g = t.group;
      if (g) {
        const alive = g.members.filter((e) => e.active && e.group === g.id && e.state !== 'dead');
        const anyHostile = alive.some((e) => e.hostile);
        if (!alive.length) { t.group = null; t.cooldown = 150; continue; }
        if (d > 300 && !anyHostile) { for (const e of alive) this.release(e); t.group = null; }
        continue;
      }
      if (t.cooldown > 0 || d > 170 || d < 60) continue;
      const node = this.npcs.nearestNode(t.x, t.z);
      const n = this.npcs.graph[node];
      if (!n) continue;
      t.group = this.spawnGroup(t.team, n.x, n.z, t.size, { tag: `turf:${t.id}`, turf: t });
      for (const e of t.group.members) { e.turf = t; e.from = e.to = node; }
    }
  }

  _think(e, dt, ctx) {
    e.phase += dt * (e.curSpeed > 0.2 ? e.curSpeed * 3.2 : 2);
    if (e.state === 'dead') {
      e.curSpeed = 0;
      e.deadT -= dt;
      const cam = ctx.camera ? ctx.camera.position : ctx.playerPos;
      if (e.deadT <= 0 && (!cam || Math.hypot(e.x - cam.x, e.z - cam.z) > 50)) this.release(e);
      return;
    }
    e.alertT = Math.max(0, e.alertT - dt);
    let P = ctx.inVehicle && ctx.vehicle ? ctx.vehicle.proxy.position : ctx.playerPos;
    let d = P ? Math.hypot(P.x - e.x, P.z - e.z) : Infinity;
    // Rodada 10: em combate, quem estiver bem mais perto leva os tiros — você ou o(a) parceiro(a)
    e._toAlly = false;
    if (e.hostile && this.ally && this.ally.target) {
      const A = this.ally.position();
      if (A) {
        const da = Math.hypot(A.x - e.x, A.z - e.z);
        if (da < d * 0.8) { P = A; d = da; e._toAlly = true; }
      }
    }

    // provocação: jogador mirando nele de perto, ou armado depois de tiros por perto
    if (!e.hostile && P && this.canAct()) {
      if (ctx.aiming && ctx.aimDir && ctx.aimFrom && d < 30) {
        const tx = e.x - ctx.aimFrom.x, ty = (e.y + 1.2) - ctx.aimFrom.y, tz = e.z - ctx.aimFrom.z;
        const along = tx * ctx.aimDir.x + ty * ctx.aimDir.y + tz * ctx.aimDir.z;
        const perp2 = tx * tx + ty * ty + tz * tz - along * along;
        if (along > 0 && perp2 < 1.6 * 1.6) e.aimedT += dt; else e.aimedT = Math.max(0, e.aimedT - dt);
        if (e.aimedT > 0.7) this.provoke(e, ctx.playerPos);
      }
      if (e.alertT > 0 && ctx.playerArmed && d < 22) this.provoke(e, ctx.playerPos);
    }

    if (e.hostile && P) { this._combat(e, dt, ctx, P, d); return; }
    // ir até um ponto (policial vindo prender o jogador, voltando para a viatura...): Police.js
    if (e.approach) {
      const A = e.approach;
      const left = this._moveToward(e, A.x, A.z, A.speed || 3.4, dt);
      if (left < (A.stop || 1.0)) {
        e.curSpeed = 0;
        if (P && A.face !== false) e.yaw += angDiff(e.yaw, Math.atan2(P.x - e.x, P.z - e.z)) * Math.min(1, dt * 6);
      }
      return;
    }
    if (e.leader && e.leader.active && e.leader.state !== 'dead') { this._follow(e, dt); return; }
    if (e.patrol && e.patrol.length) { this._patrol(e, dt); return; }
    if (e.turf) { this._wander(e, dt); return; }
    e.curSpeed = 0;
    if (P && d < 6) e.yaw += angDiff(e.yaw, Math.atan2(P.x - e.x, P.z - e.z)) * Math.min(1, dt * 3);
  }

  _moveToward(e, tx, tz, speed, dt, face = true) {
    const dx = tx - e.x, dz = tz - e.z, d = Math.hypot(dx, dz);
    if (d < 0.05) { e.curSpeed = 0; return d; }
    e.curSpeed += (speed - e.curSpeed) * Math.min(1, dt * 5);
    const step = Math.min(d, e.curSpeed * dt);
    e.x += (dx / d) * step; e.z += (dz / d) * step;
    if (face) e.yaw += angDiff(e.yaw, Math.atan2(dx, dz)) * Math.min(1, dt * 8);
    return d;
  }

  _wander(e, dt) {
    const G = this.npcs && this.npcs.graph;
    if (!G || e.to === null) { e.curSpeed = 0; return; }
    const tgt = G[e.to];
    if (!tgt) return;
    const d = this._moveToward(e, tgt.x, tgt.z, 1.25, dt);
    if (d < 0.7) {
      const opts = (G[e.to].edges || []).filter((ed) => ed.to !== e.from && Math.hypot(G[ed.to].x - e.turf.x, G[ed.to].z - e.turf.z) < e.turf.r + 20);
      const list = opts.length ? opts : (G[e.to].edges || []);
      if (!list.length) return;
      const pick = list[Math.floor(this.rand() * list.length)];
      e.from = e.to; e.to = pick.to;
    }
  }

  _follow(e, dt) {
    const L = e.leader;
    const c = Math.cos(L.yaw), s = Math.sin(L.yaw);
    const [ox, oz] = e.offset;
    const tx = L.x + ox * c + oz * s, tz = L.z - ox * s + oz * c;
    const d = Math.hypot(tx - e.x, tz - e.z);
    if (d < 0.4) { e.curSpeed *= 0.8; e.yaw += angDiff(e.yaw, L.yaw) * Math.min(1, dt * 4); return; }
    this._moveToward(e, tx, tz, clamp(d * 1.2, 0.6, 2.6), dt);
  }

  _patrol(e, dt) {
    const p = e.patrol[e.patrolIdx % e.patrol.length];
    const d = this._moveToward(e, p[0], p[1], 1.2, dt);
    if (d < 0.6) e.patrolIdx++;
  }

  _combat(e, dt, ctx, P, d) {
    const gun = ENEMY_GUNS[e.gun];
    const toYaw = Math.atan2(P.x - e.x, P.z - e.z);
    e.yaw += angDiff(e.yaw, toYaw) * Math.min(1, dt * 7);
    // posição: aproxima, recua ou anda de lado
    const desired = gun.dist + e.distBias;
    e.strafeT -= dt;
    if (e.strafeT <= 0) { e.strafeDir = this.rand() < 0.5 ? -1 : 1; e.strafeT = 1.2 + this.rand() * 2.2; }
    const fx = Math.sin(toYaw), fz = Math.cos(toYaw), rx = -fz, rz = fx;
    let mvx = 0, mvz = 0, sp = 0;
    if (d > desired + 5) { mvx = fx; mvz = fz; sp = 3.4; }
    else if (d < desired - 4) { mvx = -fx; mvz = -fz; sp = 1.8; }
    else { mvx = rx * e.strafeDir; mvz = rz * e.strafeDir; sp = 1.5; }
    if (e.guardPost && Math.hypot(e.x - e.guardPost.x, e.z - e.guardPost.z) > 10) { mvx = e.guardPost.x - e.x; mvz = e.guardPost.z - e.z; const l = Math.hypot(mvx, mvz) || 1; mvx /= l; mvz /= l; sp = 2.5; }
    if (e.reloadT > 0) sp *= 0.6;
    e.curSpeed += (sp - e.curSpeed) * Math.min(1, dt * 5);
    e.x += mvx * e.curSpeed * dt; e.z += mvz * e.curSpeed * dt;
    // linha de visão (a cada ~0,2 s)
    e.losT -= dt;
    if (e.losT <= 0) { e.losT = 0.18 + this.rand() * 0.12; e.los = this._los(e, P, ctx); }
    // alvo civil (massacre da praça): às vezes atira em quem está fugindo por perto
    e.killCivilians = Math.max(0, e.killCivilians - dt);
    // tiro em rajadas
    if (e.reloadT > 0) { e.reloadT -= dt; return; }
    e.fireT -= dt;
    if (e.fireT > 0) return;
    if (e.burstLeft <= 0) { e.burstLeft = gun.burst; e.fireT = 0.7 + this.rand() * 1.1; return; }
    if (e.killCivilians > 0 && this.npcs && this.rand() < 0.45) {
      const n = this._civilianTarget(e);
      if (n) { this._shootCivilian(e, n, gun); e.burstLeft--; e.fireT = gun.rate; this._spendAmmo(e, gun); return; }
    }
    if (!e.los || d > gun.range || !this.canAct()) { e.fireT = 0.25; return; }
    this._shoot(e, ctx, P, d, gun);
    e.burstLeft--;
    e.fireT = gun.rate;
    this._spendAmmo(e, gun);
  }

  _spendAmmo(e, gun) {
    e.ammo--;
    if (e.ammo <= 0) { e.reloadT = 2.2; e.ammo = gun.mag; e.burstLeft = 0; }
  }

  _civilianTarget(e) {
    let best = null, bd = 26;
    for (const n of this.npcs.npcs) {
      if (n.inactive || n._far || n.state === 'dead') continue;
      const d = Math.hypot(n.x - e.x, n.z - e.z);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }

  _shootCivilian(e, n, gun) {
    const muzzle = this._muzzle(e, new THREE.Vector3());
    const k = n.app.height || 1;
    const hit = this.rand() < 0.4;
    const to = new THREE.Vector3(n.x + (hit ? 0 : (this.rand() - 0.5) * 3), n.y + 1.2 * k, n.z + (hit ? 0 : (this.rand() - 0.5) * 3));
    if (hit) this.npcs.damageNPC(n, gun.dmg * 3, { from: { x: e.x, z: e.z } });
    if (this.weapons && this.weapons.fxShot) this.weapons.fxShot(muzzle, to, { sound: gun.sound, impact: hit ? 'flesh' : 'world' });
    if (this.npcs) this.npcs.reportThreat(muzzle, 70, 'gunshot');
    e.yaw = Math.atan2(n.x - e.x, n.z - e.z);
  }

  _los(e, P, ctx) {
    const world = this.physics && this.physics.world;
    if (!world) return true;
    const from = new CANNON.Vec3(e.x, e.y + 1.45, e.z);
    const to = new CANNON.Vec3(P.x, P.y + 1.2, P.z);
    const res = this._res;
    res.reset();
    world.raycastClosest(from, to, { skipBackfaces: true, collisionFilterMask: -1 }, res);
    if (!res.hasHit) return true;
    const pb = this.player && this.player.body;
    if (res.body === pb) return true;
    if (ctx.inVehicle && ctx.vehicle && res.body === ctx.vehicle.body) return true;
    const total = from.distanceTo(to);
    return res.distance > total - 0.9;
  }

  _shoot(e, ctx, P, d, gun) {
    const muzzle = this._muzzle(e, new THREE.Vector3());
    const ally = e._toAlly && this.ally;
    const inVeh = !ally && ctx.inVehicle;
    const chest = new THREE.Vector3(P.x, P.y + (inVeh ? 1.0 : 1.25), P.z);
    const moving = !ally && ctx.playerMoving ? 0.68 : 1;
    const p = e.T.acc * clamp(1.25 - d / gun.range, 0.25, 1) * moving * (0.55 + 0.45 * e.warm) * (inVeh ? 0.9 : 1);
    e.warm = Math.min(1, e.warm + 0.2);
    let to, impact = 'world';
    if (this.rand() < p) {
      to = chest.clone().add(new THREE.Vector3((this.rand() - 0.5) * 0.3, (this.rand() - 0.5) * 0.3, (this.rand() - 0.5) * 0.3));
      if (ally) {
        if (this.damage) this.damage.apply({ target: ally.target, part: this.rand() < 0.1 ? 'cabeca' : 'corpo', dist: d, point: to }, gun.dmg, { from: muzzle, weapon: e.gun, headMult: 1.6 });
        impact = 'flesh';
      } else if (inVeh && ctx.vehicle && this.vehicles) this.vehicles.damageVehicle(ctx.vehicle, gun.dmg * 2.4, { weapon: e.gun, from: muzzle });
      else if (this.damage && this.playerTarget) {
        this.damage.apply({ target: this.playerTarget, part: this.rand() < 0.1 ? 'cabeca' : 'corpo', dist: d, point: to }, gun.dmg, { from: muzzle, weapon: e.gun, headMult: 1.6 });
        impact = 'flesh';
      }
    } else {
      // errou: passa perto e para no que estiver atrás
      const side = new THREE.Vector3(-(chest.z - muzzle.z), 0, chest.x - muzzle.x).normalize();
      const miss = chest.clone().addScaledVector(side, (this.rand() < 0.5 ? -1 : 1) * (0.6 + this.rand() * 1.2)).add(new THREE.Vector3(0, (this.rand() - 0.4) * 1.2, 0));
      const dir = miss.sub(muzzle).normalize();
      to = muzzle.clone().addScaledVector(dir, gun.range);
      const w = this._worldHit(muzzle, to);
      if (w) to = w;
    }
    if (this.weapons && this.weapons.fxShot) this.weapons.fxShot(muzzle, to, { sound: gun.sound, impact });
    if (this.npcs) this.npcs.reportThreat(muzzle, 60, 'gunshot');
  }

  _worldHit(from, to) {
    const world = this.physics && this.physics.world;
    if (!world) return null;
    const res = this._res;
    res.reset();
    world.raycastClosest(new CANNON.Vec3(from.x, from.y, from.z), new CANNON.Vec3(to.x, to.y, to.z), { skipBackfaces: true, collisionFilterMask: -1 }, res);
    return res.hasHit ? new THREE.Vector3(res.hitPointWorld.x, res.hitPointWorld.y, res.hitPointWorld.z) : null;
  }

  // ------------------------------------------------------------ esqueleto
  _poseOf(e) {
    if (e.state === 'dead') return poseFor('down', 0);
    const armed = e.hostile || e.T.alwaysArmed;
    if (armed) return poseFor('aim', e.phase, e.curSpeed);
    return poseFor(e.curSpeed > 0.2 ? 'walk' : 'idle', e.phase, e.curSpeed);
  }

  /** Matriz da mão da arma (braço "armL" do HumanoidCrowd = lado direito do boneco). */
  _handMatrix(e, pose, out) {
    const B = BODY, k = e.app.height || 1;
    out.makeRotationY(e.yaw).setPosition(e.x, e.y, e.z).multiply(_S.makeScale(k, k, k));
    out.multiply(_T.makeTranslation(0, B.hipY + pose.bob, 0)).multiply(_R.makeRotationX(pose.lean));
    out.multiply(_T.makeTranslation(-B.shoulderX, B.shoulderY - B.hipY, 0)).multiply(_R.makeRotationX(pose.armL));
    out.multiply(_R.makeRotationZ(-pose.armSpreadL)).multiply(_T.makeTranslation(0, -B.armLen, 0));
    out.multiply(_R.makeRotationX(Math.PI / 2));
    return out;
  }

  _muzzle(e, out) {
    const pose = this._poseOf(e);
    this._handMatrix(e, pose, _M);
    const len = ENEMY_GUNS[e.gun].mesh === 'rifle' ? 0.64 : 0.2;
    return out.set(0, 0.04, len).applyMatrix4(_M);
  }

  _collide() {
    const obs = this.vehicles && this.vehicles.obstacles;
    for (const e of this.list) {
      if (!e.active || e.state === 'dead') continue;
      if (obs) {
        obs.query(e.x - 1, e.z - 1, e.x + 1, e.z + 1, (it) => {
          if (it.y1 < e.y + 0.4 || it.y0 > e.y + 1.6) return;
          if (it.kind === 'box') { const h = obbCircle(it, e.x, e.z, 0.4); if (h) { e.x += h.nx * h.depth; e.z += h.nz * h.depth; } }
          else { const dx = e.x - it.x, dz = e.z - it.z, dd = Math.hypot(dx, dz), r = it.r + 0.4; if (dd < r && dd > 1e-4) { e.x += (dx / dd) * (r - dd); e.z += (dz / dd) * (r - dd); } }
        });
      }
      if (this.vehicles) {
        for (const v of this.vehicles.vehicles) {
          if (!v.active || Math.abs(v.x - e.x) > 8 || Math.abs(v.z - e.z) > 8) continue;
          const h = obbCircle(vehicleOBB(v.x, v.z, v.yaw, v.T.W / 2, v.T.L / 2, this._ob || (this._ob = {})), e.x, e.z, 0.4);
          if (h) { e.x += h.nx * h.depth; e.z += h.nz * h.depth; }
        }
      }
      for (const o of this.list) {
        if (o === e || !o.active || o.state === 'dead') continue;
        const dx = e.x - o.x, dz = e.z - o.z, d2 = dx * dx + dz * dz;
        if (d2 > 0.64 || d2 < 1e-6) continue;
        const d = Math.sqrt(d2), push = (0.8 - d) * 0.5;
        e.x += (dx / d) * push; e.z += (dz / d) * push;
      }
      // defensores presos a uma área (pátio do castelo: os muros não entram nos obstáculos 2D)
      const c = e.clamp;
      if (c) { e.x = Math.min(c.x1, Math.max(c.x0, e.x)); e.z = Math.min(c.z1, Math.max(c.z0, e.z)); }
      e.y = this._ground(e.x, e.z, e.y);
    }
  }

  _render() {
    for (const e of this.list) {
      if (!e.active) { if (e._wrote !== false) { this.crowd.setVisible(e.slot, false); this.crowd.write(e.slot, { x: 0, y: -500, z: 0, yaw: 0, pose: _idle }); e._wrote = false; } continue; }
      e._wrote = true;
      const pose = this._poseOf(e);
      this.crowd.setVisible(e.slot, true);
      this.crowd.write(e.slot, { x: e.x, y: e.y, z: e.z, yaw: e.yaw, pose });
      const kind = ENEMY_GUNS[e.gun].mesh;
      const armed = (e.hostile || e.T.alwaysArmed) && e.state !== 'dead';
      for (const [k, m] of Object.entries(this.gunMeshes)) {
        if (armed && k === kind) m.setMatrixAt(e.slot, this._handMatrix(e, pose, _M));
        else m.setMatrixAt(e.slot, ZERO);
      }
    }
    this.crowd.finish();
    for (const m of Object.values(this.gunMeshes)) m.instanceMatrix.needsUpdate = true;
  }

  // ==================================================================== dano
  raycast(o, d, maxDist) {
    let best = null;
    for (const e of this.list) {
      if (!e.active || e.state === 'dead') continue;
      const k = e.app.height || 1;
      const spheres = [[e.x, e.y + 1.25 * k, e.z, 0.32 * k, 'corpo'], [e.x, e.y + 0.6 * k, e.z, 0.3 * k, 'pernas'], [e.x, e.y + 1.66 * k, e.z, 0.16 * k, 'cabeca']];
      for (const [sx, sy, sz, r, part] of spheres) {
        const lx = o.x - sx, ly = o.y - sy, lz = o.z - sz;
        const b = lx * d.x + ly * d.y + lz * d.z;
        const c = lx * lx + ly * ly + lz * lz - r * r;
        const h = b * b - c;
        if (h < 0) continue;
        const t = -b - Math.sqrt(h);
        if (t > 0 && t < maxDist && (!best || t < best.dist)) best = { enemy: e, dist: t, part };
      }
    }
    if (best) best.point = new THREE.Vector3(o.x + d.x * best.dist, o.y + d.y * best.dist, o.z + d.z * best.dist);
    return best;
  }

  damageEnemy(e, amount, info = {}) {
    if (!e || !e.active || e.state === 'dead') return 0;
    const dealt = e.health.damage(amount, info);
    this.provoke(e, info.from || null);
    if (this.onHurt) this.onHurt(e, dealt, info);
    if (!e.health.alive) {
      e.state = 'dead';
      e.deadT = 25;
      e.curSpeed = 0;
      this.kills++;
      if (this.onKill) this.onKill(e);
    }
    return dealt;
  }

  asDamageTarget() {
    if (this._target) return this._target;
    this._target = {
      id: 'inimigos', label: 'Inimigo', kind: 'npc',
      alive: () => true,
      raycast: (o, d, max) => this.raycast(o, d, max),
      damage: (amount, info) => this.damageEnemy(info.hit && info.hit.enemy, amount, info),
      explode: (pos, radius, dmg, info) => {
        let n = 0;
        for (const e of this.list) {
          if (!e.active || e.state === 'dead') continue;
          const d = Math.hypot(e.x - pos.x, (e.y + 1) - pos.y, e.z - pos.z);
          if (d > radius) continue;
          this.damageEnemy(e, dmg * (1 - d / radius) + 5, { from: pos, explosion: true });
          const bars = info && info.system && info.system.bars;
          if (bars) bars.show(this._target, { enemy: e });
          n++;
        }
        return n;
      },
      barKey: (hit) => hit.enemy,
      healthOf: (hit) => hit.enemy && hit.enemy.health,
      barPosition: (hit) => (hit.enemy && hit.enemy.active ? new THREE.Vector3(hit.enemy.x, hit.enemy.y + 2.05 * (hit.enemy.app.height || 1), hit.enemy.z) : null),
    };
    return this._target;
  }

  /** Atropelados pelo carro do jogador. */
  runOver(v, speed) {
    const o = vehicleOBB(v.x, v.z, v.yaw, v.T.W / 2, v.T.L / 2, this._ob2 || (this._ob2 = {}));
    for (const e of this.list) {
      if (!e.active || e.state === 'dead') continue;
      const h = obbCircle(o, e.x, e.z, 0.42);
      if (!h) continue;
      e.x += h.nx * h.depth; e.z += h.nz * h.depth;
      if (!(e._runT > this.time)) { e._runT = this.time + 1; this.damageEnemy(e, speed * 9, { from: { x: v.x, z: v.z } }); }
    }
  }

  /** Pessoas armadas na rua (para a IA do trânsito frear). */
  people() {
    return this.list.filter((e) => e.active && e.state !== 'dead').map((e) => ({ x: e.x, z: e.z, r: 0.4 }));
  }

  /** Pontos vermelhos no radar: hostis (e gangues identificadas). */
  blips() {
    const out = [];
    for (const e of this.list) {
      if (!e.active || e.state === 'dead') continue;
      if (e.T.police) out.push({ x: e.x, z: e.z, color: '#3b82f6' });   // policial: azul
      else if (e.hostile) out.push({ x: e.x, z: e.z, color: '#ef4444', boss: !!e.T.boss });
    }
    return out;
  }

  /** Gangue por perto para conversar (T). */
  nearestNeutral(pos, maxDist = 3.2) {
    let best = null, bd = maxDist;
    for (const e of this.list) {
      if (!e.active || e.hostile || e.state === 'dead' || !e.turf) continue;
      const d = Math.hypot(e.x - pos.x, e.z - pos.z);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  _bindKeys() {
    if (typeof window === 'undefined') return;
    window.addEventListener('keydown', (ev) => {
      if ((ev.key || '').toLowerCase() !== 't' || ev.repeat) return;
      this.tryTalk();
    });
  }

  /** T (ou D-pad → no controle): conversa com o membro de gangue neutro mais perto. */
  tryTalk() {
    if (!this.onTalk || !this.canAct() || !this.player) return false;
    const e = this.nearestNeutral(this.player.group.position);
    if (!e) return false;
    this.onTalk(e);
    return true;
  }
}

const _idle = poseFor('idle', 0);
