import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CharacterAnimator, normalizeBoneName } from '../player/CharacterAnimator.js';
import { SeatPose } from './vehicles/SeatPose.js';
import { SOFA_SPEC } from './PlayerHouse.js';
import { PATHS, CONFIG } from '../config.js';
import { FALL, applyFallPose, findFallBones, tiltBody, airDrag } from '../player/Freefall.js';
import { fallDamage, PLAYER_MAX_HP } from '../player/PlayerHealth.js';
import * as CANNON from 'cannon-es';
import { Health } from '../core/Combat.js';
import { buildProceduralWeapon } from './WeaponModels.js';
import { solveTwoBoneIK, frameFromForward } from '../player/WeaponPose.js';
import { segmentClear } from '../core/Separation.js';
import { rideSpec, RIDE_SIDE } from './Beach.js';

/**
 * Rodada 10: o(a) parceiro(a) tem vida própria e uma pistola. Com inimigos hostis (gangues,
 * mercenários, policiais atirando) por perto, ele(a) para do seu lado, mira e atira.
 * Vida zerada: cai, a ambulância leva para o hospital e ele(a) volta para casa depois.
 */
export const COMPANION = {
  hp: 200, range: 32, keepNear: 14, dmg: 26, acc: 0.5, fireMin: 0.55, fireMax: 1.0,
  regenTo: 0.6, regenDelay: 8, regenRate: 5, hospitalT: 10,
};
/** Garupa da moto Twister (referencial do leanGroup: +z = frente, piloto com o quadril em z ≈ -0,22). */
export const PILLION_MOTO = { kind: 'bike', seat: [0, 1.06, -0.7], hands: [[0.16, 1.16, -0.4], [-0.16, 1.16, -0.4]], feet: [[0.21, 0.36, -0.5], [-0.21, 0.36, -0.5]] };
/** Distâncias da garupa em relação ao quadril do piloto (m): atrás e para cima. */
export const PILLION = { backMoto: 0.3, backDragon: 0.34, up: 0.02 };
/** Garupa do dragão (referencial do jogador montado: atrás dele, pernas abertas). */
export const PILLION_DRAGON = { kind: 'bike', seat: [0, 0.98, -0.72], hands: [[0.17, 1.12, -0.38], [-0.17, 1.12, -0.38]], feet: [[0.42, 0.42, -0.55], [-0.42, 0.42, -0.55]] };

// =============================================================================
// Companion — o(a) parceiro(a): se o jogador escolhe a Yasmin, o Gustavo vive no mundo
// (e vice-versa). Sozinho ele(a) segue uma rotina em casa (café na cozinha, piscina,
// sofá vendo TV, dorme na cama à noite). Chamado (E perto dele(a) ou pelo celular), vem
// junto: segue o jogador pelo caminho que ele fez, entra nos carros pela porta do carona,
// senta (pose por IK, como o motorista), desce quando o jogador desce e espera na porta
// quando o jogador entra na casa de alguém. Rodada 10: sobe na garupa da moto e do dragão,
// tem vida própria (os tiros do jogador não o(a) atingem) e uma pistola para ajudar na briga.
// Nada é removido: os dois modelos ficam carregados e só um aparece (Regra de Ouro).
// =============================================================================

const NAMES = { yasmin: 'Yasmin', gustavo: 'Gustavo' };
const URLS = { yasmin: CONFIG.ACTIVE_MODEL, gustavo: PATHS.characters.gustavo };
const UP = new THREE.Vector3(0, 1, 0), RIGHT = new THREE.Vector3(1, 0, 0);
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4();
const _one = new THREE.Vector3(1, 1, 1);
const angDiff = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Rotina em casa pela hora do dia. */
function routineSpot(h, day) {
  if (h >= 23 || h < 7) return 'cama2';
  if (h < 8.2) return 'balcao';
  if (h < 12) return day % 2 ? 'piscina' : 'jardim';
  if (h < 13) return 'balcao';
  if (h < 15.5) return 'sofa2';
  if (h < 17) return 'janela';
  if (h < 19) return day % 2 ? 'jardim' : 'tv';
  if (h < 20) return 'geladeira';
  return 'sofa2';
}

export class Companion {
  constructor({ scene, city = null, house = null, vehicles = null, player = null } = {}) {
    this.scene = scene;
    this.city = city;
    this.house = house;
    this.vehicles = vehicles;
    this.player = player;
    this.toast = () => {};
    this.getHour = () => 12;
    this.getDay = () => 0;
    this.group = new THREE.Group();
    this.group.name = 'Companheiro';
    this.group.visible = false;
    if (scene) scene.add(this.group);
    this.loader = new GLTFLoader();
    this.models = {};           // id -> { model, animator, seat, ready }
    this.id = null;
    this.name = '';
    this.state = 'off';
    this.crumbs = [];
    this.path = [];
    this.spot = null;
    this.act = null;            // { kind: 'sit'|'lie'|'stand', spot }
    this.time = 0;
    this.speed = 0;
    this.seatRes = null;
    this.car = null;
    this.stats = { carRides: 0, teleports: 0, falls: 0 };
    this.position = this.group.position;
    this.startWithPlayer = false;  // main.js liga: o(a) parceiro(a) começa o jogo ao lado do jogador
    // combate e vida (Rodada 10). main.js liga: enemies, weapons (efeitos de tiro), damageTarget
    this.enemies = null;
    this.weapons = null;
    this.health = new Health(COMPANION.hp, { regenTo: COMPANION.regenTo, regenDelay: COMPANION.regenDelay, regenRate: COMPANION.regenRate });
    this.health.onDeath = () => this._die();
    this.combat = { target: null, fireT: 0.6, losT: 0, los: false, aimW: 0, shots: 0, hits: 0, kills: 0, deaths: 0 };
    this.gun = buildProceduralWeapon('pistola');
    this.gun.name = 'arma-parceiro';
    this.gun.visible = false;
    if (scene) scene.add(this.gun);
    this.mountKind = null;         // 'moto' | 'dragon' na garupa
    this._res = new CANNON.RaycastResult();
  }

  get ready() { const M = this.models[this.id]; return !!(M && M.ready); }
  get model() { const M = this.models[this.id]; return M ? M.model : null; }
  get animator() { const M = this.models[this.id]; return M ? M.animator : null; }
  get following() { return ['follow', 'toCar', 'enterCar', 'car', 'exitCar', 'wait', 'arriving', 'fall', 'stumble', 'toMount', 'mount', 'ferris'].includes(this.state); }
  get inCar() { return this.state === 'car' || this.state === 'enterCar'; }
  /** Na garupa da moto ou do dragão. */
  get riding() { return this.state === 'mount' || this.state === 'ferris'; }
  /** Vida zerada (no "hospital" até voltar para casa). */
  get dead() { return this.state === 'ko' && !!this._koDead; }
  get fighting() { return !!this.combat.target && this.state === 'follow'; }

  // ------------------------------------------------------------- carregar
  /** O jogador escolheu `playerId`: o companheiro é o outro personagem. */
  setPlayerCharacter(playerId) {
    const id = playerId === 'gustavo' ? 'yasmin' : 'gustavo';
    if (this.id === id && this.state !== 'off') return;
    for (const [k, M] of Object.entries(this.models)) if (M.model) M.model.visible = k === id;
    this.id = id;
    this.name = NAMES[id];
    if (!this.models[id]) this._load(id);
    else if (this.models[id].ready) this._start();
  }

  async _load(id) {
    const M = { model: null, animator: null, seat: null, ready: false };
    this.models[id] = M;
    try {
      const gltf = await this.loader.loadAsync(URLS[id]);
      const model = gltf.scene;
      model.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
        for (const mat of Array.isArray(o.material) ? o.material : [o.material]) {
          if (!mat) continue;
          if ('metalness' in mat) mat.metalness = 0;
          if ('roughness' in mat) mat.roughness = 0.6;
        }
      });
      model.updateMatrixWorld(true);
      const size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
      if (size.y > 0.01) model.scale.setScalar((CONFIG.PLAYER_HEIGHT || 1.75) / size.y);
      this.group.add(model);
      model.visible = this.id === id;
      const animator = new CharacterAnimator(this.loader);
      // as animações do jogador servem para os dois (mesmo esqueleto Mixamo, retarget por nome)
      await this._waitPlayerClips();
      const src = this.player && this.player.animator ? this.player.animator.rawClips : {};
      for (const [k, clip] of Object.entries(src)) animator.rawClips[k] = clip;
      animator.bindModel(model);
      M.model = model; M.animator = animator;
      M.seat = new SeatPose({ get model() { return model; }, animator, group: this.group });
      M.ready = true;
      if (this.id === id) this._start();
    } catch (e) {
      console.warn('[Companion] não carregou o modelo', id, e && e.message);
    }
  }

  _waitPlayerClips() {
    return new Promise((resolve) => {
      let n = 0;
      const tick = () => {
        const a = this.player && this.player.animator;
        if ((this.player && this.player.ready && a && Object.keys(a.rawClips).length) || n++ > 300) resolve();
        else setTimeout(tick, 100);
      };
      tick();
    });
  }

  _start() {
    this.group.visible = true;
    this.state = 'home';
    this.spot = null;
    // Rodada 8: o jogador não achava o(a) parceiro(a) (ficava em casa, longe da praça). Agora
    // ele(a) começa o jogo AO LADO do jogador, seguindo. E perto dele(a) manda para casa.
    const pp = this.startWithPlayer && this.player && this.player.group ? this.player.group.position : null;
    if (pp) {
      const yaw = this.player.group.rotation.y || 0;
      this._teleport(pp.x - Math.sin(yaw) * 2.2 + Math.cos(yaw) * 0.8, pp.z - Math.cos(yaw) * 2.2 - Math.sin(yaw) * 0.8, yaw, pp.y);
      this.state = 'follow';
      this.crumbs.length = 0;
      const ela = this.id === 'yasmin';
      this.toast(`❤️ ${this.name} está com você e te segue! E perto ${ela ? 'dela' : 'dele'} manda para casa · no celular (N) dá para chamar ${ela ? 'ela' : 'ele'} de volta`);
      return;
    }
    this._placeHome(true);
  }

  // --------------------------------------------------------------- utilidades
  _ground(x, z) {
    const f = this.house ? this.house.floorAt(x, z) : null;
    if (f !== null && f !== undefined) return f;
    return this.city ? this.city.getSurfaceHeight(x, z) : 0;
  }

  _anim(name, dt, speed = 0) {
    const A = this.animator;
    if (!A) return;
    if (A.actions[name]) A.fadeTo(name, 0.2);
    if ((name === 'walk' || name === 'run') && A.actions[name]) {
      const ref = name === 'run' ? (CONFIG.RUN_ANIM_SPEED || 4.2) : (CONFIG.WALK_ANIM_SPEED || 1.45);
      A.actions[name].timeScale = THREE.MathUtils.clamp(speed / ref, 0.55, 2.0);
    }
    A.update(dt);
  }

  /** Anda em linha reta até (x, z) (y pelo piso, ou o y dado). Retorna a distância que falta. */
  _step(x, z, dt, speed, y = null) {
    const p = this.group.position;
    const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
    const s = Math.min(d, speed * dt);
    if (d > 1e-4) {
      p.x += (dx / d) * s; p.z += (dz / d) * s;
      this.group.rotation.y += angDiff(this.group.rotation.y, Math.atan2(dx, dz)) * Math.min(1, dt * 10);
    }
    p.y = y !== null ? y : this._ground(p.x, p.z);
    this.speed = d > 1e-3 ? speed : 0;
    return d - s;
  }

  _clearPose() {
    this.group.quaternion.identity();
    this.group.rotation.set(0, this.group.rotation.y, 0);
    const A = this.animator;
    if (A) { A.currentActionName = null; A.resumeState(false, false); }
  }

  /** Teleporta (fora da vista do jogador, ou quando está longe demais). */
  _teleport(x, z, yaw = this.group.rotation.y, y = null) {
    this.group.quaternion.identity();
    this.group.rotation.set(0, yaw, 0);
    this.group.position.set(x, y !== null ? y : this._ground(x, z), z);
    this.stats.teleports++;
  }

  _say(lines) {
    const l = Array.isArray(lines) ? lines[Math.floor(Math.random() * lines.length)] : lines;
    this.toast(`❤️ ${this.name}: "${l}"`);
  }

  _visible(camera) {
    if (!camera) return false;
    if (!this._fr) { this._fr = new THREE.Frustum(); this._pm = new THREE.Matrix4(); this._sp = new THREE.Sphere(); }
    camera.updateMatrixWorld();
    this._pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this._fr.setFromProjectionMatrix(this._pm);
    return this._fr.intersectsSphere(this._sp.set(_v.copy(this.group.position).setY(this.group.position.y + 1), 1));
  }

  // ===================================================================== casa
  _placeHome(snap) {
    if (!this.house) { this.state = 'follow'; return; }
    this._goSpot(routineSpot(this.getHour(), this.getDay()), snap);
  }

  _goSpot(name, snap = false) {
    const S = this.house && this.house.spotWorld(name);
    if (!S) return;
    this._endAct();
    this.spot = name;
    this.spotW = S;
    if (snap) { this._arrive(S, true); return; }
    const nav = this.house.navWorld();
    const nodes = bfs(nav.adj, this._nearestNode(nav), S.node) || [S.node];
    this.path = nodes.map((n) => nav.nodes[n]).concat([S.stand]);
    this.mode = 'walk';
  }

  _nearestNode(nav) {
    let best = null, bd = Infinity;
    const p = this.group.position;
    for (const [k, q] of Object.entries(nav.nodes)) {
      const d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2;
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  }

  _arrive(S, snap) {
    this.mode = 'act';
    this.path = [];
    this.act = { kind: S.seat ? 'sit' : S.feet ? 'lie' : 'stand', S };
    if (snap || this.act.kind !== 'stand') this._teleport(S.stand.x, S.stand.z, S.yaw, S.y);
    if (this.act.kind === 'sit' && this.house && !this.house.tv.on && !this._playerFar) this.house.toggleTV(true);
  }

  _endAct() {
    const A = this.act;
    this.act = null;
    if (A && A.kind !== 'stand') {
      this._clearPose();
      if (A.S && A.S.stand) this._teleport(A.S.stand.x, A.S.stand.z, A.S.yaw, A.S.y);
    }
  }

  _applyAct(dt, far) {
    const A = this.act;
    if (!A) return;
    const S = A.S, M = this.models[this.id];
    if (A.kind === 'sit') {
      const res = M && M.seat ? M.seat.pose('sofa', SOFA_SPEC) : null;
      _q.setFromAxisAngle(UP, S.yaw);
      if (res) {
        _m.compose(_v.set(S.seat.x, S.y, S.seat.z), _q, _one);
        this.group.position.copy(res.groupLocal).applyMatrix4(_m);
        this.group.quaternion.copy(_q);
        M.seat.apply(res, 1);
      } else {
        this.group.position.set(S.seat.x, S.y, S.seat.z);
        this.group.quaternion.copy(_q);
      }
    } else if (A.kind === 'lie') {
      _q.setFromAxisAngle(UP, S.yaw).multiply(_q2.setFromAxisAngle(RIGHT, -Math.PI / 2));
      this.group.position.set(S.feet.x, S.lieY, S.feet.z);
      this.group.quaternion.copy(_q);
      if (!A.posed && this.animator) { this.animator.fadeTo('idle', 0); this.animator.update(0.05); A.posed = true; }
    } else {
      this.group.rotation.y += angDiff(this.group.rotation.y, S.yaw) * Math.min(1, dt * 4);
      if (!far) this._anim('idle', dt);
    }
    this.speed = 0;
  }

  _updateHome(dt, ctx) {
    const pp = ctx.playerPos, p = this.group.position;
    const far = !pp || Math.hypot(pp.x - p.x, pp.z - p.z) > 90;
    this._playerFar = far;
    this._routineT = (this._routineT || 0) - dt;
    if (this._routineT <= 0) {
      this._routineT = 2;
      const want = routineSpot(this.getHour(), this.getDay());
      if (want !== this.spot) this._goSpot(want, far);
    }
    if (this.mode === 'walk') {
      if (far) { this._arrive(this.spotW, true); return; }
      const tgt = this.path[0];
      if (!tgt) { this._arrive(this.spotW, false); return; }
      if (this._step(tgt.x, tgt.z, dt, 1.5) < 0.08) this.path.shift();
      this._anim('walk', dt, 1.5);
      return;
    }
    this._applyAct(dt, far);
  }

  // =================================================================== seguir
  /** Caindo/levantando: ignora pedidos. Desacordado(a): levanta antes de atender. */
  _fallBusy() {
    if (this.state === 'fall' || this.state === 'stumble') return true;
    if (this.dead) return true;                                          // no hospital
    if (this.state === 'toMount' || this.state === 'mount' || this.state === 'ferris') return true;
    if (this.state === 'ko') { this._clearPose(); this.state = 'home'; }   // quem chamou define o próximo estado
    return false;
  }

  follow() {
    if (!this.ready || this._fallBusy()) return false;
    this._endAct();
    this.state = 'follow';
    this.crumbs.length = 0;
    this._say(['Bora! Vou com você.', 'Onde a gente vai hoje?', 'Te sigo para qualquer lugar!']);
    return true;
  }

  sendHome() {
    if (!this.ready || this._fallBusy()) return false;
    if (this.inCar || this.riding) return false;
    this._endAct();
    this.state = 'goHome';
    this._goHomeT = 0;
    this._say(['Tá bom, te espero em casa!', 'Vou para casa. Não demora, hein!']);
    return true;
  }

  /** Celular: "vem me encontrar". Longe: chega daqui a alguns segundos, andando. */
  call() {
    if (!this.ready || this._fallBusy()) return false;
    if (this.following) { this._say('Já estou do seu lado, bobo(a)!'); return true; }
    const pp = this.player && this.player.group.position;
    const d = pp ? Math.hypot(pp.x - this.group.position.x, pp.z - this.group.position.z) : 0;
    if (d < 40) return this.follow();
    this.state = 'arriving';
    this._arriveT = 6 + Math.random() * 4;
    this._say('Tô indo te encontrar! Chego rapidinho.');
    return true;
  }

  /**
   * Beijo: fica de frente para você, a ~0,5 m, e os dois tocam "Kiss". main.js (onKiss) vira
   * o jogador e toca a animação dele. Retorna true se começou.
   */
  kiss() {
    const A = this.animator, pl = this.player;
    if (!A || !A.actions.kiss || !pl || !pl.group || this.state !== 'follow' || this._kissT > 0) return false;
    const pp = pl.group.position, p = this.group.position;
    let yaw = Math.atan2(p.x - pp.x, p.z - pp.z);          // jogador -> parceiro(a)
    if (!Number.isFinite(yaw)) yaw = pl.group.rotation.y;
    this._teleport(pp.x + Math.sin(yaw) * 0.52, pp.z + Math.cos(yaw) * 0.52, yaw + Math.PI, pp.y);
    this._kissT = A.actions.kiss.getClip().duration;
    A.currentActionName = null;
    A.fadeTo('kiss', 0.15);
    this.stats.kisses = (this.stats.kisses || 0) + 1;
    if (this.onKiss) this.onKiss(yaw);
    setTimeout(() => this._say(['Te amo! ❤️', 'Hmm... de novo? 😘', 'Você é tudo pra mim!']), 1800);
    return true;
  }

  _updateFollow(dt, ctx) {
    const pp = ctx.playerPos;
    if (!pp) return;
    const p = this.group.position;
    if (this._kissT > 0) {
      this._kissT -= dt;
      this.speed = 0;
      if (this.animator) this.animator.update(dt);
      if (this._kissT <= 0 && this.animator) this.animator.fadeTo('idle', 0.3);
      return;
    }
    // o jogador sentou no sofá / deitou: senta ou deita do lado
    if (ctx.playerPose && this.house) {
      const name = ctx.playerPose === 'sofa' ? 'sofa2' : 'cama2';
      if (!this.act || this.act.S.name !== name) { this._endAct(); this.act = { kind: name === 'sofa2' ? 'sit' : 'lie', S: this.house.spotWorld(name) }; }
      this._applyAct(dt, false);
      return;
    }
    if (this.act) { this._endAct(); this.crumbs.length = 0; }
    // o jogador está caindo (pulou de um prédio): espera ele chegar no chão (nada de "andar no ar")
    if (ctx.playerFalling) {
      this.crumbs.length = 0;
      this.speed = 0;
      this._anim('idle', dt);
      return;
    }
    // caminho do jogador ("migalhas")
    const last = this.crumbs[this.crumbs.length - 1];
    const jump = last ? Math.hypot(pp.x - last.x, pp.z - last.z) : 0;
    if (!last || jump > 0.5) {
      if (jump > 8) this.crumbs.length = 0;
      this.crumbs.push({ x: pp.x, y: pp.y, z: pp.z });
      if (this.crumbs.length > 90) this.crumbs.shift();
    }
    const dP = Math.hypot(pp.x - p.x, pp.z - p.z);
    if (dP > 45 || Math.abs(pp.y - p.y) > 6) {
      const yaw = ctx.playerYaw || 0;
      this._teleport(pp.x - Math.sin(yaw) * 2.2, pp.z - Math.cos(yaw) * 2.2, yaw, pp.y);
      this.crumbs.length = 0;
      return;
    }
    if (dP < 2.3) {
      this.group.rotation.y += angDiff(this.group.rotation.y, Math.atan2(pp.x - p.x, pp.z - p.z)) * Math.min(1, dt * 5);
      this.speed = 0;
      this._anim('idle', dt);
      return;
    }
    // Rodada 11: caminho mais curto. Antes ele(a) repetia todos os seus passos (as "migalhas"),
    // mesmo podendo ir reto. Agora, a cada 0,3 s: se o caminho reto até você estiver livre (sem
    // parede, prédio, carro parado...), vai reto; senão pula para a migalha MAIS ADIANTE que
    // dá para ver dali (corta as curvas e as voltas que você deu). Só repete o trajeto onde precisa.
    this._shortT = (this._shortT || 0) - dt;
    const obs = this.vehicles && this.vehicles.obstacles;
    if (obs && this._shortT <= 0 && this.crumbs.length > 1) {
      this._shortT = 0.3;
      this.stats.shortcuts = this.stats.shortcuts || 0;
      if (Math.abs(pp.y - p.y) < 1.2 && segmentClear(obs, p.x, p.z, pp.x, pp.z, 0.3, p.y)) {
        if (this.crumbs.length > 1) this.stats.shortcuts++;
        this.crumbs.length = 0;
        this.crumbs.push({ x: pp.x, y: pp.y, z: pp.z });
      } else {
        for (let i = this.crumbs.length - 1; i > 0; i -= 2) {
          const c = this.crumbs[i];
          if (Math.abs((c.y ?? p.y) - p.y) < 1.2 && segmentClear(obs, p.x, p.z, c.x, c.z, 0.3, p.y)) { this.crumbs.splice(0, i); this.stats.shortcuts++; break; }
        }
      }
    }
    while (this.crumbs.length > 1 && Math.hypot(this.crumbs[0].x - p.x, this.crumbs[0].z - p.z) < 0.5) this.crumbs.shift();
    const c = this.crumbs[0] || pp;
    // Rodada 8: o jogador anda a 2,6 m/s e corre a 7,0 m/s; o parceiro precisa ser um pouco mais rápido
    const sp = dP > 7 ? 7.6 : dP > 3.5 ? 2.9 : 2.4;
    const y = p.y + ((c.y !== undefined ? c.y : this._ground(c.x, c.z)) - p.y) * Math.min(1, dt * 8);
    this._step(c.x, c.z, dt, sp, y);
    this._anim(sp > 3 ? 'run' : 'walk', dt, sp);
  }

  // ===================================================================== carro
  _canRide(v) { return !!(v && v.active && !v.burnt && v.T && v.T.passenger); }

  _passEntry(v, out) {
    const T = v.T, e = T.entry;
    const side = T.kind === 'bus' ? 1 : -1;
    return out.set(e[0] * side, 0, e[2] - (T.kind === 'bus' ? 1.0 : 0)).applyMatrix4(v.matrix);
  }

  _door(v) { return v.T.kind === 'car' || v.T.kind === 'truck' ? (v.T.door === 'R' ? 'doorLT' : 'doorRT') : null; }

  _passRes(v) {
    const M = this.models[this.id];
    if (!M || !M.seat) return null;
    const T = v.T, p = T.passenger;
    const spec = T.kind === 'bike'
      ? { kind: 'bike', seat: p, hands: [[0.17, p[1] + 0.18, p[2] + 0.3], [-0.17, p[1] + 0.18, p[2] + 0.3]], feet: [[0.21, 0.42, p[2] + 0.12], [-0.21, 0.42, p[2] + 0.12]] }
      : { kind: 'car', seat: p, hands: [[p[0] + 0.17, p[1] + 0.12, p[2] + 0.42], [p[0] - 0.17, p[1] + 0.12, p[2] + 0.42]], feet: [[p[0] + 0.13, p[1] - 0.16, p[2] + 0.95], [p[0] - 0.13, p[1] - 0.16, p[2] + 0.95]] };
    return M.seat.pose(`carona:${v.type}`, spec);
  }

  _boardNow(v) {
    this._endAct();
    this.car = v;
    this.state = 'car';
    this.stats.carRides++;
  }

  _leaveCar(instant) {
    const v = this.car;
    this.car = null;
    this._clearPose();
    if (v && instant) {
      const e = this._passEntry(v, _v2);
      this._teleport(e.x, e.z, v.yaw, null);
    }
    this.state = 'follow';
    this.crumbs.length = 0;
  }

  _updateCar(dt, ctx) {
    const VS = this.vehicles, v = this.car;
    if (!VS || !v || !v.active || v.burnt) { this._leaveCar(true); return; }
    const M = this.models[this.id];
    if (this.state === 'toCar') {
      if (VS.state === 'foot' && VS.current !== v) { this.car = null; this.state = 'follow'; return; }
      const e = this._passEntry(v, _v2);
      const left = this._step(e.x, e.z, dt, 3.4);
      this._anim(left > 0.05 ? 'run' : 'idle', dt, 3.4);
      this._toCarT += dt;
      const moved = Math.hypot(v.x - this._carX, v.z - this._carZ) > 2.5;
      if (left < 0.06 || this._toCarT > 5 || moved) {
        this.state = 'enterCar';
        this._seatT = 0;
        this._fromP = this.group.position.clone();
        this._fromQ = this.group.quaternion.clone();
        const dk = this._door(v);
        if (dk) v[dk] = 1;
      }
      return;
    }
    const res = this._passRes(v);
    if (this.state === 'enterCar') {
      this._seatT += dt;
      const w = ease(this._seatT / 0.7);
      if (res) {
        VS.passengerWorld(v, res, _v, _q);
        this.group.position.copy(this._fromP).lerp(_v, w);
        this.group.quaternion.copy(this._fromQ).slerp(_q, w);
        M.seat.apply(res, w);
      }
      if (this._seatT >= 0.7) {
        this.state = 'car';
        const dk = this._door(v);
        if (dk) v[dk] = 0;
        this.stats.carRides++;
        if (Math.random() < 0.6) this._say(v.T.kind === 'heli' ? ['Que alto! Segura firme!', 'Uau, dá para ver a praia daqui!'] : ['Cinto colocado. Vamos!', 'Bora! Mas dirige com cuidado.', 'Posso escolher a música?']);
      }
      return;
    }
    if (this.state === 'car') {
      if (res) {
        VS.passengerWorld(v, res, _v, _q);
        this.group.position.copy(_v);
        this.group.quaternion.copy(_q);
        M.seat.apply(res, 1);
      } else this.group.position.copy(v.proxy.position);
      if (VS.current !== v || VS.state === 'exiting' || VS.state === 'foot') {
        if (v.T.kind === 'heli' && !v.landed) { this._startFall(v); return; }   // o jogador saltou: salta junto
        this.state = 'exitCar';
        this._seatT = 0;
        const e = this._passEntry(v, new THREE.Vector3());
        e.y = this._ground(e.x, e.z);
        this._outP = e;
        const dk = this._door(v);
        if (dk) v[dk] = 1;
      }
      return;
    }
    if (this.state === 'exitCar') {
      this._seatT += dt;
      const w = 1 - ease(this._seatT / 0.6);
      if (res) {
        VS.passengerWorld(v, res, _v, _q);
        this.group.position.copy(this._outP).lerp(_v, w);
        _q2.setFromAxisAngle(UP, v.yaw + Math.PI / 2 * (v.T.kind === 'bus' ? -1 : 1));
        this.group.quaternion.copy(_q2).slerp(_q, w);
        M.seat.apply(res, w);
      }
      if (this._seatT >= 0.6) {
        const dk = this._door(v);
        if (dk) v[dk] = 0;
        this._leaveCar(false);
      }
    }
  }

  // ============================================ queda (salta junto do helicóptero)
  /** O jogador saltou do helicóptero no ar: o(a) parceiro(a) salta pela porta do carona. */
  _startFall(v) {
    const e = this._passEntry(v, _v2);
    this.car = null;
    this._clearPose();
    this.group.position.set(e.x, v.y + 0.5, e.z);
    this.group.rotation.set(0, v.yaw, 0);
    this.fallV = { x: (v.vx || 0) * 0.6, y: Math.min(0, v.vy || 0), z: (v.vz || 0) * 0.6 };
    this.fallT = 0;
    this.state = 'fall';
    this.stats.falls = (this.stats.falls || 0) + 1;
    this._say(['Aaaaah! Você é louco(a)?!', 'Sem paraquedas?! AAAAH!']);
  }

  /** Piso sob a queda: terreno, telhado (obstáculos do trânsito) ou o piso da casa. */
  _fallGround(x, z, y) {
    let g = this._ground(x, z);
    const VS = this.vehicles;
    if (VS && typeof VS._heliGround === 'function') { const r = VS._heliGround(x, z, y); if (Number.isFinite(r)) g = Math.max(g, r); }
    return g;
  }

  _updateFall(dt) {
    const p = this.group.position, V = this.fallV, M = this.models[this.id];
    this.fallT += dt;
    V.y -= FALL.g * dt;
    airDrag(V, dt);
    p.x += V.x * dt; p.y += V.y * dt; p.z += V.z * dt;
    const g = this._fallGround(p.x, p.z, p.y);
    if (p.y <= g) {
      p.y = g;
      const speed = -V.y;
      if (M && M.model) { tiltBody(M.model, 0, CONFIG.PLAYER_HEIGHT || 1.75); M.model.position.set(0, 0, 0); }
      this.lastLanding = { speed, damage: fallDamage(speed) };
      if (this.lastLanding.damage >= PLAYER_MAX_HP) {
        // caiu alto demais: desacordado(a) no chão; a ambulância leva para casa
        this.state = 'ko';
        this._koT = 0;
        this._koYaw = this.group.rotation.y;
        this.toast(`💔 ${this.name} caiu de muito alto e se machucou feio... A ambulância vai levar para casa.`);
      } else if (speed > FALL.hardLanding) {
        this.state = 'stumble';
        this._stumbleT = 0;
        const A = this.animator;
        if (A) { A.currentActionName = null; if (A.actions.falling) A.fadeTo('falling', 0.1); }
        this._say(['Ai! Essa doeu...', 'Nunca mais faço isso!']);
      } else {
        this._clearPose();
        this.state = 'follow';
        this.crumbs.length = 0;
      }
      return;
    }
    const sky = Math.min(1, this.fallT / 0.5), w = Math.min(1, this.fallT / 0.2);
    const sk = sky * sky * (3 - 2 * sky), wk = w * w * (3 - 2 * w);
    if (M && M.model) tiltBody(M.model, FALL.tilt * sk * wk, CONFIG.PLAYER_HEIGHT || 1.75);
    const hx = V.x, hz = V.z;
    if (Math.hypot(hx, hz) > 0.5) this.group.rotation.y += angDiff(this.group.rotation.y, Math.atan2(hx, hz)) * Math.min(1, dt * 2);
    this._anim('idle', dt);
    if (M && M.model) {
      if (this._fallModel !== M.model) { this._fallBones = findFallBones(M.model); this._fallModel = M.model; }
      applyFallPose(M.model, this._fallBones, sk, wk, this.time);
    }
  }

  _updateKO(dt, ctx) {
    this._koT += dt;
    const p = this.group.position;
    _q.setFromAxisAngle(UP, this._koYaw || 0).multiply(_q2.setFromAxisAngle(RIGHT, -Math.PI / 2));
    this.group.quaternion.copy(_q);
    p.y = this._fallGround(p.x, p.z, p.y + 0.5) + 0.13;
    this._anim('idle', dt * 0.2);
    const pp = ctx.playerPos;
    const away = pp ? Math.hypot(pp.x - p.x, pp.z - p.z) : 99;
    const minT = this._koDead ? COMPANION.hospitalT : 6;
    if (this._koT > minT + 14 || (this._koT > minT && (away > 25 || !this._visible(ctx.camera)))) {
      this._clearPose();
      this.state = 'home';
      this._placeHome(true);
      if (this._koDead) {
        this._koDead = false;
        this.health.reset();
        this.toast(`🏥 ${this.name} teve alta do hospital e está em casa. Ligue pelo celular (N) para chamar de novo.`);
      }
    }
  }

  _updateStumble(dt) {
    this._stumbleT += dt;
    const A = this.animator;
    if (A) A.update(dt);
    if (this._stumbleT > 1.9) {
      if (A) A.fadeTo('idle', 0.3);   // sai da animação de queda (one-shot) misturando
      this.state = 'follow';
      this.crumbs.length = 0;
    }
  }

  // ===================================================================== vida
  /** Alvo do DamageSystem (tiros dos inimigos, explosões). Os tiros do jogador não o(a) atingem. */
  asDamageTarget() {
    const p = this.group.position, self = this;
    return {
      id: 'parceiro', get label() { return self.name || 'Parceiro(a)'; }, kind: 'npc',
      health: this.health,
      enabled: () => this.ready && this.group.visible && !this.inCar && !this.dead && this.state !== 'off',
      spheres: () => (this.riding
        ? [[p.x, p.y + 1.35, p.z, 0.34, 'corpo'], [p.x, p.y + 1.85, p.z, 0.15, 'cabeca']]
        : [[p.x, p.y + 1.25, p.z, 0.32, 'corpo'], [p.x, p.y + 0.6, p.z, 0.3, 'pernas'], [p.x, p.y + 1.62, p.z, 0.15, 'cabeca']]),
      position: () => p.clone().add(new THREE.Vector3(0, 1, 0)),
      barPosition: () => new THREE.Vector3(p.x, p.y + 2.1, p.z),
    };
  }

  /** Onde os inimigos miram nele(a) (null = fora de alcance: no carro, em casa caído(a)...). */
  allyPos() {
    if (!this.ready || !this.group.visible || this.inCar || this.dead || this.state === 'off' || this.state === 'home') return null;
    return this.group.position;
  }

  _die() {
    if (this.dead) return;
    this.combat.deaths++;
    this.combat.target = null;
    this.gun.visible = false;
    if (this.riding || this.state === 'toMount') this._dismount(false);
    if (this.car) { this.car = null; }
    this._endAct();
    this._clearPose();
    this.state = 'ko';
    this._koT = 0;
    this._koYaw = this.group.rotation.y;
    this._koDead = true;
    const ela = this.id === 'yasmin';
    this.toast(`💔 ${this.name} foi ${ela ? 'baleada' : 'baleado'} e caiu! A ambulância vai levar ${ela ? 'ela' : 'ele'} para o hospital...`);
  }

  // ===================================================================== combate
  /** Inimigo hostil mais perto (gangue, mercenário ou policial atirando). */
  _pickTarget() {
    const E = this.enemies;
    if (!E || !E.list) return null;
    const p = this.group.position, C = this.combat;
    const ok = (e) => e && e.active && e.state !== 'dead' && e.hostile;
    if (ok(C.target) && Math.hypot(C.target.x - p.x, C.target.z - p.z) < COMPANION.range + 6) return C.target;
    let best = null, bd = COMPANION.range;
    for (const e of E.list) {
      if (!ok(e)) continue;
      const d = Math.hypot(e.x - p.x, e.z - p.z);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  _los(e) {
    const w = this.enemies && this.enemies.physics && this.enemies.physics.world;
    if (!w) return true;
    const p = this.group.position;
    const from = new CANNON.Vec3(p.x, p.y + 1.45, p.z), to = new CANNON.Vec3(e.x, e.y + 1.2, e.z);
    const res = this._res;
    res.reset();
    w.raycastClosest(from, to, { skipBackfaces: true, collisionFilterMask: -1 }, res);
    if (!res.hasHit) return true;
    if (this.player && res.body === this.player.body) return false;   // não atira através de você
    return res.distance > from.distanceTo(to) - 0.9;
  }

  /** Braço direito estendido para o alvo (IK) e a pistola na mão. w = 0..1. */
  _aim(e, w) {
    const M = this.models[this.id];
    const b = M && M.seat ? M.seat.bones() : null;
    if (!e || w <= 0.01) { this.gun.visible = false; return null; }
    if (!b) {
      // modelo sem os ossos esperados: a pistola sai da altura do peito, sem pose de braço
      const p = this.group.position;
      const from = new THREE.Vector3(p.x, p.y + 1.4, p.z);
      const dir = new THREE.Vector3(e.x, e.y + 1.3, e.z).sub(from).normalize();
      this.gun.position.copy(from).addScaledVector(dir, 0.45);
      frameFromForward(dir, UP, this.gun.quaternion);
      this.gun.visible = w > 0.5;
      return { dir, muzzle: this.gun.position.clone().addScaledVector(dir, 0.2) };
    }
    this.group.updateMatrixWorld(true);
    const sh = b.rArm.getWorldPosition(new THREE.Vector3());
    const tgt = new THREE.Vector3(e.x, e.y + 1.3, e.z);
    const dir = tgt.clone().sub(sh).normalize();
    const hand = sh.clone().addScaledVector(dir, 0.58);
    const pole = sh.clone().add(new THREE.Vector3(0, -0.6, 0));
    solveTwoBoneIK(b.rArm, b.rFore, b.rHand, hand, pole, w);
    this.group.updateMatrixWorld(true);
    const hp = b.rHand.getWorldPosition(new THREE.Vector3());
    this.gun.position.copy(hp).addScaledVector(dir, 0.05);
    frameFromForward(dir, UP, this.gun.quaternion);
    this.gun.visible = w > 0.5;
    return { dir, muzzle: this.gun.position.clone().addScaledVector(dir, 0.2) };
  }

  _shoot(e, aim) {
    const C = this.combat, p = this.group.position;
    const d = Math.hypot(e.x - p.x, e.z - p.z);
    const pHit = COMPANION.acc * THREE.MathUtils.clamp(1.25 - d / COMPANION.range, 0.3, 1);
    const hit = Math.random() < pHit;
    const chest = new THREE.Vector3(e.x, e.y + 1.25, e.z);
    const to = hit ? chest : chest.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2.4, (Math.random() - 0.3) * 1.2, (Math.random() - 0.5) * 2.4));
    C.shots++;
    if (hit && this.enemies) {
      C.hits++;
      this.enemies.damageEnemy(e, COMPANION.dmg, { from: { x: p.x, z: p.z }, weapon: 'pistola', ally: true });
      if (e.state === 'dead') {
        C.kills++;
        if (Math.random() < 0.5) this._say(['Menos um!', 'Peguei ele!', 'Fica atrás de mim!']);
      }
    }
    if (this.weapons && this.weapons.fxShot) this.weapons.fxShot(aim.muzzle, to, { sound: 'pistol', impact: hit ? 'flesh' : 'world' });
  }

  /** Briga: fica perto de você (até 14 m), mira e atira em rajadas curtas. */
  _updateFight(dt, ctx, e) {
    const C = this.combat, p = this.group.position, pp = ctx.playerPos;
    const dP = pp ? Math.hypot(pp.x - p.x, pp.z - p.z) : 0;
    if (dP > COMPANION.keepNear) {
      // ficou para trás: corre atrás de você e não atira
      C.aimW = Math.max(0, C.aimW - dt * 4);
      this._updateFollow(dt, ctx);
      this._aim(e, C.aimW);
      return;
    }
    this.group.rotation.y += angDiff(this.group.rotation.y, Math.atan2(e.x - p.x, e.z - p.z)) * Math.min(1, dt * 8);
    this.speed = 0;
    this._anim('idle', dt);
    C.aimW = Math.min(1, C.aimW + dt * 4);
    const aim = this._aim(e, C.aimW);
    C.losT -= dt;
    if (C.losT <= 0) { C.losT = 0.25; C.los = this._los(e); }
    C.fireT -= dt;
    if (aim && C.aimW > 0.8 && C.fireT <= 0 && C.los && !(ctx.canShoot === false)) {
      C.fireT = COMPANION.fireMin + Math.random() * (COMPANION.fireMax - COMPANION.fireMin);
      this._shoot(e, aim);
    }
  }

  // ===================================================================== roda-gigante
  _updateFerris(dt, ctx) {
    const B = ctx.beach, M = this.models[this.id];
    const F = B && B.ride ? B.rideFrame(this._ferrisM || (this._ferrisM = new THREE.Matrix4())) : null;
    if (!F) {
      // o passeio acabou: desce no píer, do lado de você
      this._clearPose();
      const pp = ctx.playerPos;
      if (pp) this._teleport(pp.x + 1.1, pp.z + 0.4, this.player ? this.player.group.rotation.y : 0, pp.y);
      this.state = 'follow';
      this.crumbs.length = 0;
      return;
    }
    const spec = this._ferrisSpec || (this._ferrisSpec = rideSpec(RIDE_SIDE));
    const res = M && M.seat && spec ? M.seat.pose('roda-gigante-dir', spec) : null;
    if (res) {
      this.group.position.copy(res.groupLocal).applyMatrix4(F);
      F.decompose(_v2, this.group.quaternion, new THREE.Vector3());
      if (M.animator) M.animator.update(0);
      M.seat.apply(res, 1);
    } else {
      F.decompose(this.group.position, this.group.quaternion, new THREE.Vector3());
    }
  }

  // ===================================================================== garupa
  _mountAnchor(ctx) {
    if (this.mountKind === 'moto') return ctx.moto && ctx.moto.isMounted ? ctx.moto.group.position : null;
    if (this.mountKind === 'dragon') return ctx.dragon && ctx.dragon.isMounted ? ctx.dragon.group.position : null;
    return null;
  }

  /** Pose e posição na garupa (moto: referencial do leanGroup; dragão: referencial do jogador). */
  _mountWorld(ctx, outP, outQ) {
    const M = this.models[this.id];
    if (!M || !M.seat) return null;
    let frame;
    if (this.mountKind === 'moto') { frame = ctx.moto.leanGroup || ctx.moto.group; }
    else frame = this.player && this.player.group;
    if (!frame) return null;
    frame.updateWorldMatrix(true, false);
    const spec = this._pillionSpec(frame);
    const res = M.seat.pose(spec.key, spec);
    if (!res) return null;
    outP.copy(res.groupLocal).applyMatrix4(frame.matrixWorld);
    frame.matrixWorld.decompose(_v2, outQ, new THREE.Vector3());
    return res;
  }

  /** Osso do quadril do jogador (o piloto). */
  _playerHips() {
    const m = this.player && this.player.model;
    if (!m) return null;
    if (this._phModel !== m) {
      this._phModel = m; this._ph = null;
      m.traverse((o) => { if (!this._ph && o.isBone && normalizeBoneName(o.name) === 'hips') this._ph = o; });
    }
    return this._ph;
  }

  /**
   * Garupa colada no piloto, como na vida real: o quadril dela logo atrás do quadril dele
   * (medido no osso de verdade, no referencial da moto/dragão), mãos na cintura dele e pés
   * nas pedaleiras de trás. Sem o osso, usa os valores fixos.
   */
  _pillionSpec(frame) {
    if (this._pSpec && this._pSpec.frame === frame) return this._pSpec;
    const moto = this.mountKind === 'moto';
    let spec = { ...(moto ? PILLION_MOTO : PILLION_DRAGON), key: moto ? 'garupa:twister' : 'garupa:dragao' };
    const h = this._playerHips();
    if (h) {
      frame.updateWorldMatrix(true, true);
      const l = frame.worldToLocal(h.getWorldPosition(new THREE.Vector3()));
      const sy = l.y + PILLION.up, sz = l.z - (moto ? PILLION.backMoto : PILLION.backDragon);
      const fw = moto ? 0.2 : 0.42;
      const fy = moto ? Math.max(0.28, sy - 0.6) : sy - 0.5;
      const hy = l.y + 0.12, hz = l.z - 0.06;
      spec = {
        kind: 'bike', seat: [l.x, sy, sz],
        hands: [[l.x + 0.19, hy, hz], [l.x - 0.19, hy, hz]],
        feet: [[l.x + fw, fy, sz + 0.14], [l.x - fw, fy, sz + 0.14]],
        key: `${spec.key}:${sy.toFixed(2)}:${sz.toFixed(2)}`,
      };
    }
    this._pSpec = { ...spec, frame };
    return this._pSpec;
  }

  _dismount(instant = true) {
    const kind = this.mountKind;
    this.mountKind = null;
    this._pSpec = null;
    this._clearPose();
    if (instant) {
      const pp = this.player && this.player.group ? this.player.group.position : this.group.position;
      const yaw = this.group.rotation.y;
      const side = kind === 'dragon' ? 3.2 : 1.1;
      this._teleport(pp.x - Math.cos(yaw) * side, pp.z + Math.sin(yaw) * side, yaw, null);
    }
    this.state = 'follow';
    this.crumbs.length = 0;
  }

  _updateMount(dt, ctx) {
    const anchor = this._mountAnchor(ctx);
    if (!anchor) { this._dismount(true); return; }
    const M = this.models[this.id];
    if (this.state === 'toMount') {
      this._toMountT += dt;
      const reach = this.mountKind === 'dragon' ? 4.5 : 1.3;
      const left = this._step(anchor.x, anchor.z, dt, 5.5) - reach;
      this._anim(left > 0.05 ? 'run' : 'idle', dt, 5.5);
      const moved = Math.hypot(anchor.x - this._mountX, anchor.z - this._mountZ) > 3;
      if (left <= 0.05 || this._toMountT > 4 || moved) {
        this.state = 'mount';
        this._seatT = 0;
        this._fromP = this.group.position.clone();
        this._fromQ = this.group.quaternion.clone();
        this.stats.carRides++;
        if (Math.random() < 0.6) this._say(this.mountKind === 'dragon' ? ['Segura que eu vou junto!', 'Voar de dragão? Bora!'] : ['Garupa! Vai devagar, hein.', 'Bora de moto!']);
      }
      return;
    }
    const res = this._mountWorld(ctx, _v, _q);
    this._seatT = (this._seatT || 0) + dt;
    const w = ease(this._seatT / 0.5);
    if (res) {
      if (w < 1) { this.group.position.copy(this._fromP).lerp(_v, w); this.group.quaternion.copy(this._fromQ).slerp(_q, w); }
      else { this.group.position.copy(_v); this.group.quaternion.copy(_q); }
      if (M && M.animator) M.animator.update(0);
      M.seat.apply(res, w);
    } else {
      this.group.position.set(anchor.x, anchor.y + 1, anchor.z);
    }
  }

  // ===================================================================== quadro
  /**
   * ctx: { playerPos, playerYaw, camera, mounted (moto/dragão), interior (âncora da porta ou null),
   *        playerPose ('sofa'|'bed'|null) }
   */
  update(dt, ctx = {}) {
    if (!this.ready || this.state === 'off') return;
    this.time += dt;
    if (!this.dead) this.health.update(dt);
    const wasFight = this.combat.aimW > 0;
    if (this.state !== 'follow') { this.combat.target = null; this.combat.aimW = 0; this.gun.visible = false; }
    const VS = this.vehicles, p = this.group.position, pp = ctx.playerPos;
    // trilha do jogador (para aparecer "chegando" por um caminho que existe)
    if (pp) {
      const tr = this._trail || (this._trail = []);
      const l = tr[tr.length - 1];
      if (!l || Math.hypot(pp.x - l.x, pp.z - l.z) > 1) { tr.push({ x: pp.x, y: pp.y, z: pp.z }); if (tr.length > 40) tr.shift(); }
    }
    switch (this.state) {
      case 'home': this._updateHome(dt, ctx); break;
      case 'fall': this._updateFall(dt); break;
      case 'ko': this._updateKO(dt, ctx); break;
      case 'stumble': this._updateStumble(dt); break;
      case 'arriving': {
        this._arriveT -= dt;
        if (this._arriveT > 0 || !pp) { if (this.act) this._applyAct(dt, true); break; }
        this._endAct();
        const tr = this._trail || [];
        const back = tr.length > 12 ? tr[tr.length - 12] : null;
        if (back) this._teleport(back.x, back.z, Math.atan2(pp.x - back.x, pp.z - back.z), back.y);
        else { const yaw = ctx.playerYaw || 0; this._teleport(pp.x - Math.sin(yaw) * 10, pp.z - Math.cos(yaw) * 10, yaw, null); }
        this.state = 'follow';
        this.crumbs.length = 0;
        this._say(['Cheguei! Sentiu minha falta?', 'Oi! Vim correndo.']);
        break;
      }
      case 'goHome': {
        this._goHomeT += dt;
        const H = this.house;
        const door = H ? H.doorPos : null;
        const homeD = door ? Math.hypot(p.x - door.x, p.z - door.z) : 0;
        if (homeD < 22) { this.state = 'home'; this._goSpot(routineSpot(this.getHour(), this.getDay()), false); break; }
        const away = pp ? Math.hypot(pp.x - p.x, pp.z - p.z) : 99;
        if (this._goHomeT > 3 && (away > 25 || !this._visible(ctx.camera))) { this.state = 'home'; this._placeHome(true); break; }
        const dir = door ? Math.atan2(door.x - p.x, door.z - p.z) : this.group.rotation.y;
        this._step(p.x + Math.sin(dir) * 3, p.z + Math.cos(dir) * 3, dt, 1.7);
        this._anim('walk', dt, 1.7);
        break;
      }
      case 'wait': {
        // esperando: o jogador entrou numa casa ou subiu na moto/dragão
        if (ctx.interior) {
          const a = ctx.interior;
          const left = this._step(a.x + 1.4, a.z + 0.6, dt, 1.7);
          this._anim(left > 0.05 ? 'walk' : 'idle', dt, 1.7);
        } else if (ctx.mounted) {
          this._anim('idle', dt);
        } else {
          this.state = 'follow';
          this.crumbs.length = 0;
        }
        break;
      }
      case 'toMount':
      case 'mount': this._updateMount(dt, ctx); break;
      case 'ferris': this._updateFerris(dt, ctx); break;
      case 'follow': {
        // Rodada 12: roda-gigante — senta do seu lado, na mesma cabine
        if (ctx.beach && ctx.beach.ride && pp && Math.hypot(pp.x - p.x, pp.z - p.z) < 30) {
          this._endAct();
          this.state = 'ferris';
          this._seatT = 0;
          if (Math.random() < 0.7) this._say(['Que vista linda daqui de cima!', 'Segura minha mão!', 'Adoro roda-gigante!']);
          break;
        }
        if (ctx.interior) { this.state = 'wait'; this._say('Vou te esperar aqui fora.'); break; }
        if (ctx.mounted) {
          // Rodada 10: sobe na garupa da moto Twister ou do dragão com você
          const kind = ctx.moto && ctx.moto.isMounted ? 'moto' : ctx.dragon && ctx.dragon.isMounted ? 'dragon' : null;
          const a = kind === 'moto' ? ctx.moto.group.position : kind === 'dragon' ? ctx.dragon.group.position : null;
          if (a && Math.hypot(a.x - p.x, a.z - p.z) < 35) {
            this.mountKind = kind; this._pSpec = null; this.state = 'toMount'; this._toMountT = 0; this._mountX = a.x; this._mountZ = a.z;
            break;
          }
          this.state = 'wait'; if (Math.random() < 0.5) this._say('Vai lá! Te espero aqui.');
          break;
        }
        // briga: inimigos hostis por perto -> mira e atira (sem sair de perto de você).
        // Se você entra num veículo, ela larga a briga e vai junto.
        const boarding = VS && (VS.state === 'entering' || VS.state === 'driving') && this._canRide(VS.current);
        const foe = ctx.playerPose || boarding ? null : this._pickTarget();
        this.combat.target = foe;
        if (foe) {
          if (!wasFight && Math.random() < 0.7) this._say(['Cuidado! Eu te cubro!', 'Deixa comigo!', 'Atrás de mim!']);
          this._updateFight(dt, ctx, foe);
          break;
        }
        this.combat.aimW = 0;
        this.gun.visible = false;
        // o jogador está entrando/dirigindo um veículo: vai para o banco do carona
        if (VS && (VS.state === 'entering' || VS.state === 'driving') && this._canRide(VS.current)) {
          const v = VS.current;
          const d = Math.hypot(v.x - p.x, v.z - p.z);
          if (d < 30 && VS.state === 'entering') { this.car = v; this.state = 'toCar'; this._toCarT = 0; this._carX = v.x; this._carZ = v.z; break; }
          if (VS.state === 'driving') { this._boardNow(v); break; }
        }
        this._updateFollow(dt, ctx);
        break;
      }
      default: this._updateCar(dt, ctx);
    }
  }

  // ===================================================================== consultas
  interactions(pos) {
    if (!this.ready || !pos || this.inCar || this.riding || this.state === 'toMount' || this.state === 'toCar' || this.state === 'exitCar' || this.state === 'off') return null;
    if (this.state === 'fall' || this.state === 'ko' || this.state === 'stumble') return null;
    if (this.act && this.act.kind === 'lie') return null;
    const p = this.group.position;
    const d = Math.hypot(pos.x - p.x, pos.z - p.z);
    if (d > 2.2 || Math.abs(pos.y - p.y) > 1.6) return null;
    if (this.following) {
      const out = [{ label: `Pedir para ${this.name} voltar para casa`, dist: d + 0.4, action: () => this.sendHome() }];
      // Rodada 13: beijo (animação "Kiss" do Mixamo nos dois)
      if (this.state === 'follow' && !this.combat.target && this.animator && this.animator.actions.kiss) {
        out.push({ label: `Dar um beijo em ${this.name} 💋`, dist: d + 0.2, action: () => this.kiss() });
      }
      return out;
    }
    return [{ label: `Chamar ${this.name} para vir junto`, dist: d + 0.4, action: () => this.follow() }];
  }

  /** Para o trânsito frear (a pé e visível). */
  trafficPerson() {
    if (!this.ready || !this.group.visible || this.inCar || this.riding || this.state === 'off') return null;
    const p = this.group.position;
    return { x: p.x, z: p.z, r: 0.4 };
  }

  /** Radar: posição quando não está dentro do carro do jogador. */
  blipPos() {
    if (!this.ready || this.state === 'off' || this.inCar) return null;
    return { x: this.group.position.x, z: this.group.position.z };
  }
}

/** Caminho mais curto (em número de nós) num grafo { nó: [vizinhos] }. */
export function bfs(adj, start, goal) {
  if (!start || !goal || !adj[start] || !adj[goal]) return null;
  if (start === goal) return [goal];
  const prev = { [start]: null };
  const q = [start];
  while (q.length) {
    const n = q.shift();
    for (const m of adj[n]) {
      if (m in prev) continue;
      prev[m] = n;
      if (m === goal) {
        const out = [m];
        let k = n;
        while (k) { out.unshift(k); k = prev[k]; }
        return out;
      }
      q.push(m);
    }
  }
  return null;
}
