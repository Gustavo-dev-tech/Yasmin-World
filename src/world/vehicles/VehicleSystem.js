import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { VEHICLE_TYPES, VEHICLE_ORDER, pickVehicleType } from './VehicleTypes.js';
import { VehicleRenderer } from './VehicleRenderer.js';
import { StaticObstacles, vehicleOBB, obbOverlap, obbCircle, obbContains, rayVehicleBox } from './VehicleCollision.js';
import { stepVehicle, followGround, composeVehicleMatrix, bounceStatic, bouncePair, setWorldVelocity } from './VehicleDynamics.js';
import { LaneGraph } from './LaneGraph.js';
import { TrafficAI } from './Traffic.js';
import { SeatPose } from './SeatPose.js';
import { stepHeli, heliAltitude } from './HeliDynamics.js';
import { HumanoidCrowd, poseFor, randomAppearance } from '../Humanoid.js';
import { Health } from '../../core/Combat.js';
import { LAYOUT, isInStreet } from '../CityLayout.js';

// =============================================================================
// VehicleSystem — carros, SUVs, esportivos, caminhões, ônibus e motos (estilo GTA)
// -----------------------------------------------------------------------------
//  • Trânsito: "bolha" em volta do jogador (como no GTA): carros nascem nas faixas longe da
//    câmera e somem quando ficam longe; motoristas NPC (TrafficAI) respeitam PARE e rotatória.
//  • Estacionados: junto ao meio-fio e nas entradas de garagem das casas.
//  • Jogador: E (X no controle) perto de um veículo -> anda até a porta, ABRE a porta, (se
//    houver motorista: puxa ele para fora — roubo), SENTA (pose por IK) e fecha a porta.
//    E de novo: freia, abre a porta, desce e fecha. Em alta velocidade: pula do veículo.
//    Direção: W/S acelera/freia/ré, A/D vira, Espaço freio de mão, H buzina.
//    Controle: RT/LT acelerador/freio, analógico esquerdo, A freio de mão, Y buzina.
//  • Colisão com prédios/árvores/postes (StaticObstacles), entre veículos, atropelamento,
//    dano (tiros, batidas, explosões), fumaça, fogo e explosão.
//  • Nada é criado/destruído durante o jogo: pool fixo por tipo (Regra de Ouro).
// =============================================================================

export const GROUP_WORLD = 1, GROUP_PLAYER = 2, GROUP_VEHICLE = 4;
const DRIVER_HIP = 0.92;           // altura do quadril do boneco do HumanoidCrowd (escala 1)
const CAM_DIST = { car: 6.4, truck: 10, bus: 12.5, bike: 5.2, heli: 13 };
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _e = new THREE.Euler();
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const angDiff = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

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

export class VehicleSystem {
  constructor({ scene, physics = null, city = null, player = null, npcs = null, input = null, orbitCamera = null, camera = null,
    seed = 4242, types = VEHICLE_TYPES } = {}) {
    this.scene = scene;
    this.physics = physics;
    this.city = city;
    this.player = player;
    this.npcs = npcs;
    this.input = input;
    this.orbitCamera = orbitCamera;
    this.camera = camera;
    this.types = types;
    this.rand = rngFrom(seed);
    this.groundAt = (x, z) => (city ? city.getSurfaceHeight(x, z) : 0);
    this.graph = new LaneGraph();
    this.ai = new TrafficAI({ graph: this.graph, rand: this.rand });
    this.obstacles = new StaticObstacles({ cell: 10 });
    this._obsBuilt = false;
    this.renderer = new VehicleRenderer({ scene, types });
    this.seat = new SeatPose(player);
    this.canAct = () => true;          // o main.js troca (jogo rodando, a pé, sem loja/editor)
    this.onPlayerHit = null;           // (dano, deOnde) => void   jogador atropelado
    this.onPlayerDamage = null;        // (dano) => void           tiros/batidas com o jogador dentro
    this.onExplode = null;             // (pos, raio, dano) => void explosão de veículo (WeaponSystem.explode)
    this.extraPeople = null;           // () => [{x, z, r}]       (inimigos a pé) para a IA frear
    this.onRunOver = null;             // (x, z, raio, velocidade) => void (inimigos atropelados)
    this.trafficTarget = 14;
    this.parkedTarget = 10;
    this.drawDist = 240;
    this.time = 0;
    this.state = 'foot';               // foot | entering | driving | exiting
    this.current = null;
    this.seq = null;
    this.cameraTarget = new THREE.Vector3();
    this.focusOverride = null;         // {x, z}: centro da "bolha" quando o jogador está num interior
    this.onExit = null;                // (v) => void  o jogador terminou de sair (ou pulou) do veículo
    this.stats = { spawned: 0, despawned: 0, jacked: 0, crashes: 0, explosions: 0, runOver: 0, peopleHit: 0 };
    this.onVehicleHit = null;          // (v, dano, info) => void  tiro/explosão num veículo (Police: viaturas)
    this.onPoliceEject = null;         // (v, ponto) => void  roubou uma viatura com o policial dentro
    this._keys = { space: false, h: false };
    this._bubbleT = 0;
    this._filled = false;
    this._people = [];
    for (let i = 0; i < 64; i++) this._people.push({ x: 0, z: 0, r: 0.4, isPlayer: false });

    // ---- pool fixo de veículos (por tipo)
    this.vehicles = [];
    for (const type of VEHICLE_ORDER) {
      if (!types[type]) continue;
      for (let s = 0; s < types[type].capacity; s++) this.vehicles.push(this._makeVehicle(type, s));
    }
    // motoristas NPC: 1 boneco por veículo, desenhados juntos (6 draw calls)
    this.drivers = new HumanoidCrowd({ scene, capacity: this.vehicles.length + 2 });
    for (const v of this.vehicles) { v.crowdSlot = this.drivers.add(randomAppearance(this.rand)); this.drivers.setVisible(v.crowdSlot, false); }
    if (player && player.body) player.body.collisionFilterGroup = GROUP_WORLD | GROUP_PLAYER;
    this._buildFX();
    this._buildHUD();
    this._bindKeys();
  }

  // ======================================================================= pool
  _makeVehicle(type, slot) {
    const T = this.types[type];
    const v = {
      id: this.vehicles.length, type, T, slot, active: false, role: null,
      x: 0, y: -500, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 0, vLat: 0, vx: 0, vz: 0, angVel: 0, steerAngle: 0, spin: 0,
      accelNow: 0, yawRate: 0, matrix: new THREE.Matrix4(), proxy: new THREE.Object3D(),
      ctrl: { throttle: 0, brake: 0, steer: 0, handbrake: false },
      health: new Health(T.hp), dead: false, burnt: false, burnT: 0, fireT: 0, color: new THREE.Color(T.colors[0]),
      doorL: 0, doorR: 0, doorLT: 0, doorRT: 0, driver: null, ai: null, head: 0, tail: 0, _shown: false,
      inWater: false, waterT: 0, crashCD: 0, smokeT: 0, keep: false, label: T.label,
    };
    if (this.physics && this.physics.world) {
      const body = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, collisionFilterGroup: GROUP_VEHICLE, collisionFilterMask: GROUP_PLAYER });
      body.addShape(new CANNON.Box(new CANNON.Vec3(T.W / 2, T.H * 0.42, T.L / 2)));
      body.position.set(0, -500, 0);
      body.isVehicle = true;
      this.physics.world.addBody(body);
      v.body = body;
    }
    return v;
  }

  /** Lê de novo os obstáculos fixos (chamar depois do editor mexer no mapa). */
  rebuildObstacles() {
    const world = this.physics && this.physics.world;
    // portas automáticas da casa ficam de fora: abrem/fecham o tempo todo sem refazer a grade
    const n = this.obstacles.rebuild(world, this.groundAt, (b) => b.isVehicle || b.isDoor);
    this._obsBuilt = true;
    return n;
  }

  /** Trânsito/estacionados por modo gráfico. */
  setDensity(traffic, parked = this.parkedTarget) {
    this.trafficTarget = Math.max(0, traffic | 0);
    this.parkedTarget = Math.max(0, parked | 0);
  }

  get active() { return this.vehicles.filter((v) => v.active); }
  get inVehicle() { return this.state === 'driving' || (this.state === 'exiting' && this.seq && this.seq.phase !== 'close'); }
  /** Jogador sob controle do sistema de veículos (entrando, dirigindo, saindo). */
  get controlsPlayer() { return this.state !== 'foot'; }

  _take(type) {
    let v = this.vehicles.find((o) => !o.active && o.type === type);
    const T = this.types[type];
    if (!v && !(T && T.kind === 'heli')) v = this.vehicles.find((o) => !o.active && o.T.kind === 'car');
    return v || null;
  }

  /** Piso para o helicóptero: terreno ou o topo de um prédio/casa logo abaixo dele. */
  _heliGround(x, z, y) {
    let g = this.groundAt(x, z);
    if (!Number.isFinite(g)) g = 0;
    this.obstacles.query(x - 0.5, z - 0.5, x + 0.5, z + 0.5, (it) => {
      if (it.y1 > y + 0.6 || it.y1 <= g) return;
      const inside = it.kind === 'box' ? obbContains(it, x, z, 0.2) : Math.hypot(it.x - x, it.z - z) < it.r;
      if (inside) g = it.y1;
    });
    return g;
  }

  /** Comandos do helicóptero (teclado: W/S sobe/desce, A/D de lado, Shift tração, Espaço freia; mouse = rumo). */
  _heliControls(v, c, flying) {
    c.engine = flying || (this.state === 'entering' && this.seq && this.seq.phase === 'close');
    c.lift = 0; c.fwd = 0; c.strafe = 0; c.hover = false; c.yawTo = null;
    c.throttle = 0; c.brake = 0; c.steer = 0; c.handbrake = false;
    if (!flying) return;
    const k = (this.input && this.input.keys) || {};
    let lift = (k.w ? 1 : 0) - (k.s ? 1 : 0), strafe = (k.d ? 1 : 0) - (k.a ? 1 : 0), fwd = k.shift ? 1 : 0;
    let hover = !!this._keys.space;
    const js = this.input && this.input.joystick;
    if (js && (js.x || js.y)) { fwd = -js.y; strafe = js.x; }
    const pad = this.input && this.input.getGamepad ? this.input.getGamepad() : null;
    if (pad && pad.buttons) {
      const rt = pad.buttons[7] ? pad.buttons[7].value || 0 : 0, lt = pad.buttons[6] ? pad.buttons[6].value || 0 : 0;
      if (rt > 0.05 || lt > 0.05) lift = rt - lt;
      const ax0 = Math.abs(pad.axes[0]) > 0.2 ? pad.axes[0] : 0, ax1 = Math.abs(pad.axes[1]) > 0.2 ? pad.axes[1] : 0;
      if (ax1) fwd = -ax1;
      if (ax0) strafe = ax0;
      if (pad.buttons[0] && pad.buttons[0].pressed) hover = true;
    }
    if (!this.canAct()) { lift = 0; fwd = 0; strafe = 0; hover = true; }
    c.lift = clamp(lift, -1, 1); c.fwd = clamp(fwd, -1, 1); c.strafe = clamp(strafe, -1, 1); c.hover = hover;
    c.yawTo = this.orbitCamera && this.orbitCamera.facingYaw ? this.orbitCamera.facingYaw() : null;
  }

  _heliStep(v, dt) {
    if (!v._heliEnv) v._heliEnv = { groundAt: (x, z, y) => this._heliGround(x, z, y) };
    const wasLanded = v.landed;
    const imp = stepHeli(v, v.ctrl, dt, v._heliEnv);
    if (imp > 7 && !wasLanded) {
      this._impact(v, imp * 1.6, null);
      if (imp > 15) this.damageVehicle(v, 9999, { crash: true });
    }
  }

  /** Banco do carona (companheiro) no mundo: posição do quadril alinhada pelo SeatPose dele. */
  passengerWorld(v, res, outP, outQ) {
    outP.copy(res.groupLocal).applyMatrix4(v.matrix);
    outQ.setFromEuler(_e.set(-v.pitch, v.yaw, v.roll, 'YXZ'));
  }

  /**
   * Ativa um veículo no mundo. opts: { role: 'traffic'|'parked'|'mission'|'free', color, driver: app|true|null, speed }
   */
  spawn(type, x, z, yaw = 0, opts = {}) {
    const v = this._take(type);
    if (!v) return null;
    const T = v.T;
    v.active = true;
    v.role = opts.role || 'free';
    v.keep = !!opts.keep;
    v.police = !!T.police;          // viatura (Police.js liga o giroflex: v.siren)
    v.siren = !!opts.siren;
    v.patrol = false;
    v.stationCar = null;
    v.script = null;
    v.x = x; v.z = z; v.yaw = yaw; v.y = this.groundAt(x, z);
    v.speed = opts.speed || 0; v.vLat = 0; v.angVel = 0; v.steerAngle = 0; v.pitch = 0; v.roll = 0; v.vx = v.vz = 0;
    v.health.reset(); v.dead = false; v.burnt = false; v.burnT = 0; v.fireT = 0; v.inWater = false; v.waterT = 0; v.smokeT = 0;
    v.doorL = v.doorR = v.doorLT = v.doorRT = 0;
    v.ctrl.throttle = v.ctrl.brake = v.ctrl.steer = 0; v.ctrl.handbrake = v.role === 'parked';
    v.ctrl.engine = false; v.ctrl.lift = v.ctrl.fwd = v.ctrl.strafe = 0;
    v.vy = 0; v.landed = true; v.rotorSpeed = 0; v.rotorAngle = 0; v.impact = 0;
    v.passenger = null;
    v.label = opts.label || T.label;
    v.color.set(opts.color !== undefined ? opts.color : T.colors[Math.floor(this.rand() * T.colors.length)]);
    this.renderer.setColor(type, v.slot, v.color);
    v.driver = null;
    if (opts.driver) {
      const app = opts.driver === true ? randomAppearance(this.rand) : opts.driver;
      v.driver = { app };
      this.drivers.setAppearance(v.crowdSlot, app);
    }
    v._headK = v._tailK = -1;
    followGround(v, this.groundAt, 0, true);
    composeVehicleMatrix(v);
    this.stats.spawned++;
    return v;
  }

  despawn(v) {
    if (!v || !v.active || v === this.current) return;
    this.ai.detach(v);
    v.active = false;
    v.driver = null;
    v._shown = false;
    this.renderer.hide(v.type, v.slot);
    this.drivers.setVisible(v.crowdSlot, false);
    if (v.body) { v.body.position.set(0, -500, 0); v.body.velocity.set(0, 0, 0); }
    this.stats.despawned++;
  }

  // ===================================================================== bolha
  _visible(x, z, r = 3) {
    if (!this._frustumOk) return false;
    return this._frustum.intersectsSphere(this._sphere.set(_v1.set(x, this.groundAt(x, z) + 1, z), r));
  }

  _tooClose(x, z, d) {
    const d2 = d * d;
    for (const v of this.vehicles) if (v.active && (v.x - x) ** 2 + (v.z - z) ** 2 < d2) return true;
    return false;
  }

  _bubble(ctx) {
    const P = ctx.focus;
    if (!P) return;
    const cam = this.camera;
    if (cam) {
      if (!this._frustum) { this._frustum = new THREE.Frustum(); this._sphere = new THREE.Sphere(); this._pm = new THREE.Matrix4(); }
      cam.updateMatrixWorld();
      this._pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      this._frustum.setFromProjectionMatrix(this._pm);
      this._frustumOk = true;
    }
    const first = !this._filled;
    // ---- some quem ficou longe (e ninguém está vendo)
    for (const v of this.vehicles) {
      if (!v.active || v === this.current || v.keep) continue;
      const d = Math.hypot(v.x - P.x, v.z - P.z);
      const lim = v.role === 'traffic' ? 300 : v.role === 'parked' ? 240 : 280;
      const stuck = v.ai && (v.ai.lost || v.ai.blockedT > 25);
      const gone = v.burnt && v.burnT <= 0;
      if ((d > lim || (stuck && d > 45) || (gone && d > 40)) && !this._visible(v.x, v.z, 4)) this.despawn(v);
    }
    // ---- trânsito
    let traffic = 0, parked = 0;
    for (const v of this.vehicles) {
      if (!v.active) continue;
      if (v.role === 'traffic') traffic++;
      else if (v.role === 'parked') parked++;
    }
    for (let tries = 0; traffic < this.trafficTarget && tries < (first ? 120 : 6); tries++) {
      const { lane, s } = this.graph.randomRoadPoint(this.rand);
      const p = this.graph.pointAt(lane, s, {});
      const d = Math.hypot(p.x - P.x, p.z - P.z);
      if (d < (first ? 30 : 75) || d > 250) continue;
      if (!first && d < 170 && this._visible(p.x, p.z, 4)) continue;
      if (this._tooClose(p.x, p.z, 16)) continue;
      // ônibus e caminhões só nas avenidas e na orla
      const big = lane.streetK === 0 || Math.abs(lane.streetK) === LAYOUT.K;
      const type = pickVehicleType(this.rand, (id) => (id === 'onibus' || id === 'caminhao' ? big : true));
      const v = this.spawn(type, p.x, p.z, Math.atan2(p.dx, p.dz), { role: 'traffic', driver: true });
      if (!v) break;
      this.ai.place(v, lane, s, lane.speed * (0.6 + this.rand() * 0.3));
      v.speedMul = 0.85 + this.rand() * 0.3;
      traffic++;
    }
    // ---- estacionados (meio-fio e entradas de garagem)
    const spots = this._spots || (this._spots = this.graph.parking.concat(this._driveways()));
    for (let tries = 0; parked < this.parkedTarget && tries < (first ? 160 : 8); tries++) {
      const sp = spots[Math.floor(this.rand() * spots.length)];
      if (!sp) break;
      const d = Math.hypot(sp.x - P.x, sp.z - P.z);
      if (d < (first ? 12 : 35) || d > 210) continue;
      if (!first && d < 130 && this._visible(sp.x, sp.z, 4)) continue;
      if (this._tooClose(sp.x, sp.z, 7)) continue;
      const type = sp.driveway ? (this.rand() < 0.6 ? 'hatch' : 'sedan') : pickVehicleType(this.rand, (id) => id !== 'onibus' && id !== 'caminhao');
      if (sp.driveway && type !== 'hatch' && type !== 'sedan') continue;
      const v = this.spawn(type, sp.x, sp.z, sp.yaw, { role: 'parked' });
      if (!v) break;
      parked++;
    }
    this._filled = true;
  }

  /** Vagas nas entradas de garagem das casas (de frente para a rua). */
  _driveways() {
    if (this._dw) return this._dw;
    this._dw = [];
    const recs = (this.city && this.city._houseRecords) || [];
    for (const r of recs) {
      if (!r.hasGarage || r.reserved) continue;   // reserved: lote da casa do jogador
      const cosR = Math.cos(r.ry), sinR = Math.sin(r.ry);
      const lx = r.side * (r.w / 2 + 2.15), lz = r.d / 2 + 0.55 + 2.25;
      this._dw.push({ x: r.cx + lx * cosR + lz * sinR, z: r.cz - lx * sinR + lz * cosR, yaw: r.ry, driveway: true });
    }
    return this._dw;
  }

  // ==================================================================== update
  /**
   * @param ctx { camera, realDt, enabled, moto, hour, playing }
   */
  update(dt, ctx = {}) {
    if (!this._obsBuilt) this.rebuildObstacles();
    this.time += dt;
    const night = ctx.hour !== undefined ? (ctx.hour < 6.3 || ctx.hour > 18.4) : false;
    const pp = this.player && this.player.group ? this.player.group.position : null;
    const focus = this.focusOverride || (this.current && this.inVehicle ? this.current : pp);
    if (dt > 0 && focus) {
      this._bubbleT -= dt;
      if (this._bubbleT <= 0) { this._bubbleT = 0.35; this._bubble({ focus }); }
    }
    const list = this._list || (this._list = []);
    list.length = 0;
    for (const v of this.vehicles) if (v.active) list.push(v);

    if (dt > 0) {
      const people = this._gatherPeople(ctx);
      // ---- comandos (jogador / IA / sem motorista)
      for (const v of list) {
        if (v === this.current && this.state !== 'foot') this._playerControls(v, dt);
        else if (v.script && !v.dead) this._scriptControl(v, dt);
        else if (v.ai && v.driver && !v.dead) {
          if (v.hold) { v.ctrl.throttle = 0; v.ctrl.brake = 1; v.ctrl.steer = 0; }
          else this.ai.drive(v, dt, list, people, { honk: (o) => this._honk(o) });
        } else {
          v.ctrl.throttle = 0; v.ctrl.steer *= 0.9;
          v.ctrl.brake = v.role === 'parked' ? 1 : 0.12;
          v.ctrl.handbrake = v.role === 'parked' || (v.role === 'free' && Math.abs(v.speed) < 3);
        }
      }
      // ---- física (parados longe não gastam CPU)
      for (const v of list) {
        if (v.T.kind === 'heli') {
          if (!(v === this.current && this.state !== 'foot')) this._heliControls(v, v.ctrl, false);
          if (v.ctrl.engine || !v.landed || v.rotorSpeed > 0 || Math.abs(v.vx) + Math.abs(v.vz) > 0.01) this._heliStep(v, dt);
          v.crashCD = Math.max(0, v.crashCD - dt);
          continue;
        }
        const moving = Math.abs(v.speed) > 0.02 || Math.abs(v.vLat) > 0.02 || Math.abs(v.angVel) > 0.01 || v.ctrl.throttle > 0 || v.ctrl.brake > 0.5 && v.driver;
        if (!moving && v !== this.current) continue;
        stepVehicle(v, v.ctrl, dt);
        v.crashCD = Math.max(0, v.crashCD - dt);
      }
      this._collide(list, dt);
      this._actors(list, dt, ctx);
      this._doors(list, dt);
      this._damageOverTime(list, dt);
    }
    for (const v of list) {
      const near = !pp || Math.abs(v.x - pp.x) + Math.abs(v.z - pp.z) < 320;
      const still = Math.abs(v.speed) < 0.02 && Math.abs(v.vLat) < 0.02 && Math.abs(v.angVel) < 0.01;
      // parado e já apoiado no chão: não precisa amostrar o piso de novo (o helicóptero se apoia sozinho)
      if (v.T.kind !== 'heli' && ((near && !(still && v._grounded)) || v === this.current)) {
        followGround(v, this.groundAt, Math.max(dt, 1e-3), !v._shown || !v._grounded);
        v._grounded = still;
      }
      composeVehicleMatrix(v);
      v.proxy.position.set(v.x, v.y, v.z);
      v.proxy.rotation.set(0, v.yaw, 0);
      if (v.body) {
        v.body.position.set(v.x, v.y + v.T.H * 0.46, v.z);
        v.body.quaternion.setFromAxisAngle(_cannonY, v.yaw);
        v.body.velocity.set(v.vx || 0, 0, v.vz || 0);
        v.body.aabbNeedsUpdate = true;
      }
    }
    this._updatePlayer(dt, ctx);
    this._render(list, ctx, night);
    this._updateFX(dt, ctx);
    this._hud(dt, ctx);
  }

  _gatherPeople(ctx) {
    const out = this._peopleOut || (this._peopleOut = []);
    out.length = 0;
    let k = 0;
    const take = () => (k < this._people.length ? this._people[k++] : null);
    const pp = this.player && this.player.group ? this.player.group.position : null;
    // a pé (ou indo até a porta de um carro): o trânsito freia para o jogador
    if (pp && (this.state === 'foot' || (this.state === 'entering' && this.seq && this.seq.phase === 'walk'))) {
      const o = take(); o.x = pp.x; o.z = pp.z; o.r = 0.45; o.isPlayer = true; out.push(o);
    }
    if (ctx.moto && ctx.moto.isMounted) { const o = take(); const m = ctx.moto.group.position; o.x = m.x; o.z = m.z; o.r = 0.9; o.isPlayer = true; out.push(o); }
    if (this.npcs) {
      for (const n of this.npcs.npcs) {
        if (n.inactive || n._far || n.state === 'dead' || !isInStreet(n.x, n.z, 0.8)) continue;
        const o = take(); if (!o) break;
        o.x = n.x; o.z = n.z; o.r = 0.35; o.isPlayer = false; out.push(o);
      }
    }
    if (this.extraPeople) for (const e of this.extraPeople()) { const o = take(); if (!o) break; o.x = e.x; o.z = e.z; o.r = e.r || 0.4; o.isPlayer = false; out.push(o); }
    return out;
  }

  // ================================================================== jogador
  _playerControls(v, dt) {
    const c = v.ctrl;
    const s = this.state, ph = this.seq && this.seq.phase;
    c.reverseOk = false;
    if (v.T.kind === 'heli') { this._heliControls(v, c, s === 'driving'); return; }
    if (s !== 'driving' && !(s === 'entering' && ph === 'close')) {
      // entrando/saindo: freia
      c.throttle = 0; c.brake = 1; c.steer = 0; c.handbrake = s === 'exiting' && ph !== 'brake';
      return;
    }
    c.reverseOk = true;   // só o jogador engata a ré segurando o freio
    // controle: RT acelera, LT freia/ré, analógico esquerdo só vira (Input.getDriveInput)
    let thr = 0, brk = 0, steer = 0;
    if (this.input && typeof this.input.getDriveInput === 'function') {
      const di = this.input.getDriveInput();
      thr = di.throttle; brk = di.brake; steer = di.steer;
    } else {
      const mv = this.input ? this.input.getMovement() : { forward: 0, right: 0 };
      thr = Math.max(0, mv.forward); brk = Math.max(0, -mv.forward); steer = mv.right;
    }
    let hb = this._keys.space;
    const pad = this.input && this.input.getGamepad ? this.input.getGamepad() : null;
    if (pad && pad.buttons) {
      if (pad.buttons[0] && pad.buttons[0].pressed) hb = true;
      if (pad.buttons[3] && pad.buttons[3].pressed && !this._padHorn) { this._padHorn = true; this._hornOn(true); }
      else if (!(pad.buttons[3] && pad.buttons[3].pressed) && this._padHorn) { this._padHorn = false; this._hornOn(false); }
    }
    if (!this.canAct()) { thr = 0; brk = 0.4; }
    c.throttle = thr; c.brake = brk; c.steer = clamp(steer, -1, 1); c.handbrake = hb;
  }

  /**
   * Veículo de missão indo direto para um ponto (v.script = { x, z, speed, stopDist, onArrive }).
   * Sai da faixa se precisar (as SUVs da emboscada "invadem a calçada").
   */
  _scriptControl(v, dt) {
    const s = v.script, c = v.ctrl, T = v.T;
    c.reverseOk = false; c.handbrake = false;
    if (s.done) { c.throttle = 0; c.brake = 1; c.steer = 0; c.handbrake = Math.abs(v.speed) < 1; return; }
    const dx = s.x - v.x, dz = s.z - v.z, d = Math.hypot(dx, dz);
    const stop = s.stopDist || 2;
    if (d < stop || (d < stop + 3 && Math.abs(v.speed) < 0.6 && (s.stuckT = (s.stuckT || 0) + dt) > 1.5)) {
      s.done = true; c.throttle = 0; c.brake = 1;
      if (s.onArrive) s.onArrive(v);
      return;
    }
    const sy = Math.sin(v.yaw), cy = Math.cos(v.yaw);
    const lf = dx * sy + dz * cy, lr = -dx * cy + dz * sy;
    const alpha = Math.atan2(lr, Math.max(0.1, lf));
    const ang = Math.atan(2 * T.wheelbase * Math.sin(alpha) / Math.max(2, d));
    const limit = T.steer / (1 + Math.abs(v.speed) / 20);
    c.steer = clamp(ang / limit, -1, 1);
    const vT = Math.min(s.speed || 12, Math.sqrt(2 * 6.5 * Math.max(0, d - stop)));
    const dv = vT - v.speed;
    c.throttle = dv > 0.2 ? clamp(dv * 0.5, 0, 1) : 0;
    c.brake = dv < -0.3 ? clamp(-dv * 0.35, 0, 1) : 0;
  }

  /** Veículo mais perto do jogador que dá para entrar (até `r` m da porta ou da lataria). */
  nearestEnterable(r = 3.2) {
    const pp = this.player && this.player.group ? this.player.group.position : null;
    if (!pp) return null;
    let best = null, bd = Infinity;
    for (const v of this.vehicles) {
      if (!v.active || v.burnt || Math.abs(v.speed) > 7 || (v.T.kind === 'heli' && !v.landed)) continue;
      const e = this._entryWorld(v, _v1);
      const dDoor = Math.hypot(e.x - pp.x, e.z - pp.z);
      const o = vehicleOBB(v.x, v.z, v.yaw, v.T.W / 2, v.T.L / 2, this._obbP || (this._obbP = {}));
      const hit = obbCircle(o, pp.x, pp.z, 1.4);
      const d = Math.min(dDoor, hit ? 1.4 - hit.depth + 0.6 : Infinity);
      if (d < r && d < bd) { bd = d; best = v; }
    }
    return best ? { v: best, dist: bd } : null;
  }

  _entryWorld(v, out = new THREE.Vector3(), side = 1) {
    const e = v.T.entry;
    return out.set(e[0] * side, e[1], e[2]).applyMatrix4(v.matrix);
  }

  /**
   * Tecla E / botão X. Retorna true se o sistema de veículos usou a tecla.
   * @param motoDist distância até a moto do jogador (se ela estiver mais perto, a moto ganha)
   */
  handleUse({ motoDist = Infinity } = {}) {
    if (this.state === 'driving') { this.requestExit(); return true; }
    if (this.state !== 'foot') return true;
    if (!this.canAct()) return false;
    const n = this.nearestEnterable(3.3);
    if (!n || motoDist < n.dist) return false;
    this.enter(n.v);
    return true;
  }

  enter(v) {
    if (!v || this.state !== 'foot' || !this.player || !this.player.ready) return false;
    this.current = v;
    this.state = 'entering';
    this.seq = { phase: 'walk', t: 0 };
    v.hold = !!(v.ai && v.driver);
    if (this.onEnterStart) this.onEnterStart(v);
    this.player._wantVel && (this.player._wantVel.active = false);
    return true;
  }

  requestExit() {
    if (this.state !== 'driving' || !this.current) return false;
    const v = this.current;
    this.state = 'exiting';
    // helicóptero no ar: pula (sem paraquedas!); carro rápido: se joga do carro
    const bail = v.T.kind === 'heli' ? !v.landed && heliAltitude(v, (x, z, y) => this._heliGround(x, z, y)) > 1.2 : Math.abs(v.speed) > 9;
    this.seq = { phase: bail ? 'bail' : 'brake', t: 0 };
    this._hornOn(false);
    return true;
  }

  _exited(v) {
    if (this.onExit) this.onExit(v);
  }

  /** Sai na hora, sem animação (morte, cutscene, teleporte). */
  forceExit() {
    const v = this.current;
    if (!v) return;
    if (this.state === 'entering' && this.seq && this.seq.phase === 'walk') { this._abortEnter(); return; }
    this._restorePlayer(v, this._exitPoint(v));
    this._engine(false);
    this._hornOn(false);
    v.role = v.keep ? 'parked' : 'free';
    if (v.driver === 'player') v.driver = null;
    v.doorLT = v.doorRT = 0;
    this.current = null;
    this.state = 'foot';
    this.seq = null;
    this._exited(v);
  }

  _exitPoint(v) {
    const T = v.T;
    const tryP = (side, back = 0) => {
      const p = new THREE.Vector3(T.entry[0] * side, 0, T.entry[2] - back).applyMatrix4(v.matrix);
      p.y = this.groundAt(p.x, p.z);
      return this._freeSpot(p.x, p.z, 0.5, v) ? p : null;
    };
    return tryP(1) || tryP(-1) || tryP(1, T.L * 0.5 + 1) || tryP(0.01, T.L / 2 + 1.4) || tryP(1);
  }

  _freeSpot(x, z, r, ignore = null) {
    let free = true;
    this.obstacles.query(x - r - 1, z - r - 1, x + r + 1, z + r + 1, (it) => {
      if (!free) return;
      if (it.kind === 'box') { if (obbCircle(it, x, z, r)) free = false; } else if (Math.hypot(it.x - x, it.z - z) < it.r + r) free = false;
    });
    if (!free) return false;
    for (const o of this.vehicles) {
      if (!o.active || o === ignore) continue;
      if (obbCircle(vehicleOBB(o.x, o.z, o.yaw, o.T.W / 2, o.T.L / 2, this._obbF || (this._obbF = {})), x, z, r)) return false;
    }
    return true;
  }

  _seatWorld(v, res, outP, outQ) {
    outP.copy(res.groupLocal).applyMatrix4(v.matrix);
    outQ.setFromEuler(_e.set(-v.pitch, v.yaw, v.roll, 'YXZ'));
  }

  _setBodyGhost(on) {
    const b = this.player && this.player.body;
    if (!b) return;
    if (on) { b.collisionFilterGroup = 0; b.collisionFilterMask = 0; b.velocity.set(0, 0, 0); }
    else { b.collisionFilterGroup = GROUP_WORLD | GROUP_PLAYER; b.collisionFilterMask = -1; }
  }

  _restorePlayer(v, p) {
    const pl = this.player;
    this._setBodyGhost(false);
    if (pl.model) pl.model.visible = true;
    pl.group.quaternion.identity();
    pl.group.rotation.set(0, v ? v.yaw : pl.group.rotation.y, 0);
    if (p && pl.placeAt) pl.placeAt(p.x, this.groundAt(p.x, p.z), p.z);
    if (pl.animator) { pl.animator.currentActionName = null; pl.animator.resumeState(false, false); }
    if (pl._wantVel) pl._wantVel.active = false;
    if (this.orbitCamera && this._savedDist) { this.orbitCamera.distance = this._savedDist; this._savedDist = null; }
  }

  _ejectDriver(v) {
    if (!v.driver) return;
    const app = v.driver.app;
    v.driver = null;
    this.drivers.setVisible(v.crowdSlot, false);
    if (v.ai) this.ai.detach(v);
    v.hold = false;
    v.role = 'free';
    const side = v.T.door === 'R' ? -1 : 1;
    const p = new THREE.Vector3(v.T.entry[0] * side * 1.25, 0, v.T.entry[2] - 0.4).applyMatrix4(v.matrix);
    // viatura: o policial que estava ao volante desce e reage (Police.js), não foge como civil
    if (v.police && this.onPoliceEject) {
      this.onPoliceEject(v, p, app);
      this.stats.jacked++;
      return;
    }
    if (this.npcs && this.npcs.adopt) {
      const pp = this.player.group.position;
      this.npcs.adopt(app, p.x, p.z, v.yaw + Math.PI / 2 * side, { state: 'down', downT: 1.4, from: { x: pp.x, z: pp.z }, say: 'Ei! Meu carro!' });
      this.npcs.reportThreat(pp, 16, 'hit');
    }
    this.stats.jacked++;
  }

  /**
   * Caminhada ROTEIRIZADA até a porta (como no GTA): o próprio sistema move o personagem, com a
   * animação de andar, sem depender da física nem do FPS. (Antes usava a física normal e, com o
   * FPS baixo, o personagem quase não saía do lugar e a entrada era cancelada.)
   * Retorna a distância que ainda falta.
   */
  _stepToward(goal, dt) {
    const pl = this.player;
    const p = pl.group.position;
    const dx = goal.x - p.x, dz = goal.z - p.z;
    const d = Math.hypot(dx, dz);
    const speed = d > 2.5 ? 3.2 : 1.75;
    const step = Math.min(d, speed * dt);
    if (d > 1e-4) {
      p.x += (dx / d) * step;
      p.z += (dz / d) * step;
      pl.group.rotation.y += angDiff(pl.group.rotation.y, Math.atan2(dx, dz)) * Math.min(1, dt * 12);
    }
    p.y = this.groundAt(p.x, p.z);
    if (pl.body) { pl.body.position.set(p.x, p.y + pl.height / 2, p.z); pl.body.velocity.set(0, 0, 0); }
    if (pl.animator) {
      const run = speed > 2 && pl.actions && pl.actions.run;
      pl.animator.fadeTo(d - step > 0.02 ? (run ? 'run' : 'walk') : 'idle', 0.15);
      pl.animator.update(dt);
    }
    return d - step;
  }

  _updatePlayer(dt, ctx) {
    const v = this.current;
    if (!v || this.state === 'foot') return;
    const pl = this.player;
    const seq = this.seq;
    seq.t += dt;
    const T = v.T;
    const doorKey = T.door === 'R' ? 'doorRT' : T.door === 'L' ? 'doorLT' : null;
    const res = this.seat.pose(v.type, T);

    if (this.state === 'entering') {
      if (seq.phase === 'walk') {
        // o corpo não colide durante a caminhada roteirizada (nada empurra nem trava o personagem)
        if (!seq.ghost) { seq.ghost = true; this._setBodyGhost(true); pl.setInput && pl.setInput(0, 0, 0, false); }
        // contorna o veículo se o jogador estiver do outro lado (porta do ônibus é à direita)
        const target = this._entryWorld(v, _v2, 1);
        if (!seq.route) {
          // do lado errado: quina do meu lado (se estiver ao lado do carro), quina do lado da porta, porta.
          // (antes ia e voltava entre a quina e a porta até o tempo acabar e a entrada ser cancelada)
          seq.route = [];
          const local = pl.group.position.clone().applyMatrix4(new THREE.Matrix4().copy(v.matrix).invert());
          const side = Math.sign(T.entry[0] || 1), mine = Math.sign(local.x || 1);
          if (T.kind !== 'bike' && mine !== side) {
            const endZ = (local.z >= 0 ? 1 : -1) * (T.L / 2 + 0.9);
            if (Math.abs(local.z) < T.L / 2 + 0.3) seq.route.push(new THREE.Vector3(mine * (T.W / 2 + 0.8), 0, endZ));
            seq.route.push(new THREE.Vector3(side * (T.W / 2 + 0.8), 0, endZ));
          }
        }
        if (seq.route.length) {
          if (this._stepToward(_v1.copy(seq.route[0]).applyMatrix4(v.matrix), dt) < 0.12) seq.route.shift();
        } else if (this._stepToward(target, dt) < 0.02) {
          seq.phase = 'open'; seq.t = 0;
          seq.standP = new THREE.Vector3(target.x, this.groundAt(target.x, target.z), target.z);
          // vira para a porta (de frente para o carro)
          const toCar = Math.atan2(v.x - target.x, v.z - target.z);
          seq.faceYaw = T.kind === 'bike' ? v.yaw : toCar;
        }
        if (seq.t > 8) this._abortEnter();   // segurança (o trajeto leva no máximo ~3 s)
        return;
      }
      // a partir daqui o sistema controla o grupo do personagem
      const p = pl.group.position;
      if (seq.phase === 'open') {
        pl.group.rotation.y += angDiff(pl.group.rotation.y, seq.faceYaw) * Math.min(1, dt * 10);
        if (pl.animator) { pl.animator.fadeTo('idle', 0.2); pl.animator.update(dt); }
        if (doorKey) v[doorKey] = 1;
        if (seq.jack === undefined) seq.jack = !!(v.driver && v.driver !== 'player' && v.ai);
        if (seq.jack && seq.t > 0.32 && !seq.jacked) { seq.jacked = true; this._ejectDriver(v); }
        if (seq.t > (seq.jack ? 1.0 : 0.42)) {
          seq.phase = 'in'; seq.t = 0;
          seq.standP = p.clone();
          seq.standQ = pl.group.quaternion.clone();
          if (v.ai) this.ai.detach(v);
          v.hold = false;
        }
        return;
      }
      if (seq.phase === 'in') {
        const dur = T.kind === 'bike' ? 0.6 : T.kind === 'bus' ? 1.1 : 0.75;
        const w = ease(seq.t / dur);
        if (pl.animator) pl.animator.update(dt);
        if (res) {
          this._seatWorld(v, res, _v1, _q1);
          p.copy(seq.standP).lerp(_v1, w);
          p.y += Math.sin(w * Math.PI) * (T.kind === 'bike' ? 0.22 : 0.1);
          pl.group.quaternion.copy(seq.standQ).slerp(_q1, w);
          this.seat.apply(res, w);
        } else {
          p.lerp(v.proxy.position, w);
          if (w > 0.6 && pl.model) pl.model.visible = false;
        }
        if (seq.t >= dur) { seq.phase = 'close'; seq.t = 0; this._beginDriving(v); }
        this._syncBody(v);
        return;
      }
      if (seq.phase === 'close') {
        if (doorKey) v[doorKey] = 0;
        this._seat(v, res);
        if (seq.t > 0.3) { this.state = 'driving'; this.seq = { phase: 'drive', t: 0 }; }
        return;
      }
    }

    if (this.state === 'driving') { this._seat(v, res); return; }

    if (this.state === 'exiting') {
      if (seq.phase === 'bail') {
        // pula do veículo em movimento
        const p = this._exitPoint(v);
        const out = new THREE.Vector3(Math.cos(v.yaw), 0, -Math.sin(v.yaw)).multiplyScalar(T.door === 'R' ? -0.8 : 0.8);
        p.add(out);
        this._restorePlayer(v, p);
        if (T.kind === 'heli') {
          // salta do helicóptero: começa na altura dele e cai (a física cuida da queda)
          const side = new THREE.Vector3(T.entry[0], 0, T.entry[2]).applyMatrix4(v.matrix);
          if (pl.body) {
            pl.body.position.set(side.x, v.y + 0.4 + pl.height / 2, side.z);
            pl.body.previousPosition.copy(pl.body.position);
            pl.body.velocity.set(v.vx * 0.6, Math.min(0, v.vy), v.vz * 0.6);
          }
          pl.group.position.set(side.x, v.y + 0.4, side.z);
          // queda livre de verdade, já na pose de paraquedista (CharacterController/Freefall)
          pl.forceFreefall = true;
          v.ctrl.engine = false;
        } else {
          if (pl.triggerFall) pl.triggerFall();
          if (this.onPlayerHit) this.onPlayerHit(Math.min(60, Math.abs(v.speed) * 2.2), v.proxy.position);
        }
        this._engine(false);
        v.role = v.keep ? 'parked' : 'free';
        v.driver = null;
        this.current = null; this.state = 'foot'; this.seq = null;
        this._exited(v);
        return;
      }
      if (seq.phase === 'brake') {
        this._seat(v, res);
        if (Math.abs(v.speed) < 0.7 || seq.t > 3) { seq.phase = 'open'; seq.t = 0; }
        return;
      }
      if (seq.phase === 'open') {
        this._seat(v, res);
        if (doorKey) v[doorKey] = 1;
        if (seq.t > 0.38) {
          seq.phase = 'out'; seq.t = 0;
          seq.outP = this._exitPoint(v);
          if (pl.animator) { pl.animator.currentActionName = null; pl.animator.fadeTo('idle', 0); }
          this._engine(false);
        }
        return;
      }
      if (seq.phase === 'out') {
        const dur = T.kind === 'bike' ? 0.55 : T.kind === 'bus' ? 1.0 : 0.68;
        const w = 1 - ease(seq.t / dur);
        if (pl.animator) pl.animator.update(dt);
        if (res) {
          this._seatWorld(v, res, _v1, _q1);
          const stand = seq.outP;
          const faceQ = _q2.setFromEuler(_e.set(0, Math.atan2(stand.x - v.x, stand.z - v.z), 0));
          pl.group.position.copy(stand).lerp(_v1, w);
          pl.group.position.y += Math.sin(w * Math.PI) * 0.1;
          pl.group.quaternion.copy(faceQ).slerp(_q1, w);
          this.seat.apply(res, w);
        }
        this._syncBody(v);
        if (seq.t >= dur) {
          seq.phase = 'close'; seq.t = 0;
          this._restorePlayer(v, seq.outP);
          pl.group.rotation.set(0, Math.atan2(seq.outP.x - v.x, seq.outP.z - v.z), 0);
          v.role = v.keep ? 'parked' : 'free';
          v.driver = null;
          v.ctrl.handbrake = true;
        }
        return;
      }
      if (seq.phase === 'close') {
        if (doorKey) v[doorKey] = 0;
        this.current = null; this.state = 'foot'; this.seq = null;
        this._exited(v);
      }
    }
  }

  _abortEnter() {
    const v = this.current;
    if (v) v.hold = false;
    this._setBodyGhost(false);
    this.current = null; this.state = 'foot'; this.seq = null;
  }

  _beginDriving(v) {
    v.role = 'player';
    v.driver = 'player';
    if (v.ai) this.ai.detach(v);
    if (v.T.kind !== 'heli' && !v.ownCar) v.keep = false;   // o helicóptero e o carro da garagem continuam no mapa
    if (this.orbitCamera) {
      if (!this._savedDist) this._savedDist = this.orbitCamera.distance;
      this.orbitCamera.distance = Math.max(this._savedDist * 0.6, CAM_DIST[v.T.kind] || 6.4);
    }
    this._engine(true, v);
    this._showName(v.label);
    if (this.onEnter) this.onEnter(v);
  }

  _seat(v, res) {
    const pl = this.player;
    if (res) {
      this._seatWorld(v, res, _v1, _q1);
      pl.group.position.copy(_v1);
      pl.group.quaternion.copy(_q1);
      this.seat.apply(res, 1);
    } else {
      pl.group.position.copy(v.proxy.position);
      if (pl.model) pl.model.visible = false;
    }
    this._syncBody(v);
  }

  _syncBody(v) {
    const b = this.player && this.player.body;
    if (!b) return;
    b.position.set(v.x, v.y + this.player.height / 2 + 0.3, v.z);
    b.velocity.set(0, 0, 0);
  }

  // ================================================================ colisões
  _collide(list, dt) {
    const oA = this._oA || (this._oA = {}), oB = this._oB || (this._oB = {});
    // ---- contra o mundo fixo
    for (const v of list) {
      const moving = Math.abs(v.speed) > 0.05 || Math.abs(v.vLat) > 0.05 || Math.abs(v.angVel) > 0.02;
      if (!moving) continue;
      const T = v.T;
      vehicleOBB(v.x, v.z, v.yaw, T.W / 2, T.L / 2, oA);
      const r = Math.max(T.W, T.L) / 2 + 0.6;
      const vy = v.y;
      this.obstacles.query(v.x - r, v.z - r, v.x + r, v.z + r, (it) => {
        if (it.y1 < vy + 0.3 || it.y0 > vy + T.H) return;
        const h = it.kind === 'box' ? obbOverlap(oA, it) : obbCircle(oA, it.x, it.z, it.r);
        if (!h) return;
        const imp = bounceStatic(v, -h.nx, -h.nz, h.depth + 0.002);
        oA.x = v.x; oA.z = v.z;
        if (imp > 2.5) this._impact(v, imp, null);
      });
    }
    // ---- veículo × veículo
    for (let i = 0; i < list.length; i++) {
      const A = list[i];
      for (let j = i + 1; j < list.length; j++) {
        const B = list[j];
        const rr = (Math.max(A.T.L, A.T.W) + Math.max(B.T.L, B.T.W)) / 2;
        const dx = B.x - A.x, dz = B.z - A.z;
        if (dx * dx + dz * dz > rr * rr) continue;
        // um passa por cima do outro (helicóptero no ar, viaduto): não batem
        if (A.y > B.y + B.T.H - 0.2 || B.y > A.y + A.T.H - 0.2) continue;
        vehicleOBB(A.x, A.z, A.yaw, A.T.W / 2, A.T.L / 2, oA);
        vehicleOBB(B.x, B.z, B.yaw, B.T.W / 2, B.T.L / 2, oB);
        const h = obbOverlap(oA, oB);
        if (!h) continue;
        const imp = bouncePair(A, B, h.nx, h.nz, h.depth + 0.002);
        if (imp > 2.5) { this._impact(A, imp, B); this._impact(B, imp, A); }
      }
    }
  }

  _impact(v, imp, other) {
    if (v.crashCD > 0) return;
    v.crashCD = 0.35;
    this.stats.crashes++;
    if (imp > 5) this.damageVehicle(v, (imp - 5) * (v.T.kind === 'bike' ? 30 : 16), { crash: true });
    if (v.ai) this.ai.crash(v, Math.min(2, imp / 8));
    const pv = this.current && this.inVehicle ? this.current : null;
    if (v === pv) {
      if (this.orbitCamera) this.orbitCamera.shake = Math.max(this.orbitCamera.shake || 0, clamp(imp / 22, 0, 0.8));
      if (imp > 9 && this.onPlayerDamage) this.onPlayerDamage((imp - 9) * 3);
      // moto: batida forte derruba o piloto
      if (v.T.kind === 'bike' && imp > 11 && this.state === 'driving') { this.seq = { phase: 'bail', t: 0 }; this.state = 'exiting'; }
    }
    // o carro do jogador bateu neste: a polícia avalia (aviso ou estrela) — Police.onPlayerBump
    if (other && other === pv && this.onPlayerBump) this.onPlayerBump(v, imp);
    if (other === pv && v.driver && v.driver !== 'player' && !v.police && imp > 7 && this.rand() < 0.35) {
      // motorista bravo desce do carro e sai xingando
      this._ejectDriverAngry(v);
    }
    this._crashSound(v, imp);
  }

  _ejectDriverAngry(v) {
    if (!v.driver || v.driver === 'player') return;
    const app = v.driver.app;
    v.driver = null;
    this.drivers.setVisible(v.crowdSlot, false);
    this.ai.detach(v);
    v.role = 'free';
    const p = new THREE.Vector3(v.T.entry[0], 0, v.T.entry[2]).applyMatrix4(v.matrix);
    if (this.npcs && this.npcs.adopt) this.npcs.adopt(app, p.x, p.z, v.yaw, { state: 'flee', from: { x: v.x, z: v.z }, say: 'Tá maluco?! Olha o que você fez!' });
  }

  /** Jogador a pé atropelado; pedestres (e inimigos) atropelados pelo veículo do jogador. */
  _actors(list, dt, ctx) {
    const pl = this.player;
    const pp = pl && pl.group ? pl.group.position : null;
    const o = this._oC || (this._oC = {});
    if (pp && this.state === 'foot' && !(ctx.moto && ctx.moto.isMounted)) {
      for (const v of list) {
        const rel = Math.hypot(v.vx || 0, v.vz || 0);
        if (rel < 4.5 || (v.T.kind === 'heli' && v.y > pp.y + 1.2)) continue;
        vehicleOBB(v.x, v.z, v.yaw, v.T.W / 2, v.T.L / 2, o);
        const h = obbCircle(o, pp.x, pp.z, 0.5);
        if (!h || (this._hitCD || 0) > this.time) continue;
        this._hitCD = this.time + 1.2;
        if (pl.body) { pl.body.velocity.set(h.nx * rel * 0.6, 3 + rel * 0.1, h.nz * rel * 0.6); pl.body.wakeUp(); }
        if (pl.triggerFall) pl.triggerFall();
        if (this.onPlayerHit) this.onPlayerHit((rel - 3) * 7, v.proxy.position);
        v.speed *= 0.8;
        this.stats.runOver++;
      }
    }
    const pv = this.current && this.inVehicle && !(this.current.T.kind === 'heli' && !this.current.landed) ? this.current : null;
    if (pv && this.npcs) {
      const sp = Math.hypot(pv.vx || 0, pv.vz || 0);
      vehicleOBB(pv.x, pv.z, pv.yaw, pv.T.W / 2, pv.T.L / 2, o);
      const R = pv.T.L / 2 + 1.5;
      for (const n of this.npcs.npcs) {
        if (n.inactive || n._far || n.state === 'dead') continue;
        if (Math.abs(n.x - pv.x) > R || Math.abs(n.z - pv.z) > R) continue;
        const h = obbCircle(o, n.x, n.z, 0.38);
        if (!h) continue;
        n.x += h.nx * h.depth; n.z += h.nz * h.depth;
        if (sp > 2.6 && !(n._runT > this.time)) {
          n._runT = this.time + 1;
          this.npcs.damageNPC(n, sp * 8.5, { from: { x: pv.x, z: pv.z }, knockdown: true, byPlayer: true });
          this.stats.runOver++;
          this.stats.peopleHit = (this.stats.peopleHit || 0) + 1;   // pedestre atropelado pelo jogador (crime)
        }
      }
      if (this.onRunOver && sp > 2.6) this.onRunOver(pv, sp);
    }
  }

  _doors(list, dt) {
    const k = Math.min(1, dt * 9);
    for (const v of list) {
      const max = v.T.kind === 'bus' ? 1.25 : 1.1;
      v.doorL += (v.doorLT * max - v.doorL) * k;
      v.doorR += (v.doorRT * max - v.doorR) * k;
      if (Math.abs(v.doorL) < 1e-3) v.doorL = 0;
      if (Math.abs(v.doorR) < 1e-3) v.doorR = 0;
    }
  }

  _damageOverTime(list, dt) {
    for (const v of list) {
      // água: o motor afoga
      const g = this.groundAt(v.x, v.z);
      v.inWater = g < LAYOUT.waterLevel - 0.6 && (v.T.kind !== 'heli' || v.y < LAYOUT.waterLevel + 0.4);
      if (v.inWater && !v.burnt) {
        v.waterT += dt;
        if (v.waterT > 2.5 && !v.dead) { v.dead = true; if (v.ai) this.ai.detach(v); }
      } else v.waterT = 0;
      // incêndio: abaixo de 15% o motor pega fogo e explode em alguns segundos
      if (!v.burnt && v.health.frac < 0.15 && v.health.hp > 0) {
        v.fireT += dt;
        if (v.fireT > 6) this.damageVehicle(v, 9999, { fire: true });
      }
      if (v.burnt) v.burnT = Math.max(0, v.burnT - dt);
    }
  }

  // ==================================================================== dano
  raycast(o, d, maxDist) {
    let best = null;
    for (const v of this.vehicles) {
      if (!v.active || !v._shown) continue;
      const dx = v.x - o.x, dz = v.z - o.z;
      const reach = maxDist + v.T.L;
      if (dx * dx + dz * dz > reach * reach) continue;
      const t = rayVehicleBox(o, d, v, best ? best.dist : maxDist);
      if (t >= 0 && (!best || t < best.dist)) best = { dist: t, vehicle: v, part: 'carroceria' };
    }
    if (best) best.point = new THREE.Vector3(o.x + d.x * best.dist, o.y + d.y * best.dist, o.z + d.z * best.dist);
    return best;
  }

  damageVehicle(v, amount, info = {}) {
    if (!v || !v.active || v.burnt) return 0;
    const dealt = v.health.damage(amount, info);
    const pv = this.current && this.inVehicle ? this.current : null;
    if (v === pv && (info.weapon || info.explosion) && this.onPlayerDamage) this.onPlayerDamage(amount * 0.22);
    // tiro/explosão num veículo (a polícia reage quando é numa viatura)
    if ((info.weapon || info.explosion) && v !== pv && this.onVehicleHit) this.onVehicleHit(v, amount, info);
    // motorista NPC levou tiro: desce correndo ou acelera para fugir (viatura não foge)
    if (!info.crash && v.driver && v.driver !== 'player' && v.ai && !v.police) {
      if (this.rand() < 0.6 || Math.abs(v.speed) < 2) this._panic(v);
      else v.speedMul = 1.7;
    }
    if (v.health.hp <= 0) this._explode(v);
    return dealt;
  }

  _panic(v) {
    if (!v.driver || v.driver === 'player') return;
    const app = v.driver.app;
    v.driver = null;
    this.drivers.setVisible(v.crowdSlot, false);
    this.ai.detach(v);
    v.role = 'free';
    const p = new THREE.Vector3(v.T.entry[0], 0, v.T.entry[2]).applyMatrix4(v.matrix);
    v.doorLT = 1;
    setTimeout(() => { v.doorLT = 0; }, 900);
    const pp = this.player.group.position;
    if (this.npcs && this.npcs.adopt) this.npcs.adopt(app, p.x, p.z, v.yaw, { state: 'flee', from: { x: pp.x, z: pp.z }, say: 'Não atira!' });
  }

  _explode(v) {
    if (v.burnt) return;
    v.burnt = true; v.dead = true;
    v.burnT = 30; v.fireT = 0;
    this.stats.explosions++;
    this.renderer.setColor(v.type, v.slot, 0x1b1a19);
    if (v.driver && v.driver !== 'player') { v.driver = null; this.drivers.setVisible(v.crowdSlot, false); }
    if (v.ai) this.ai.detach(v);
    v.angVel += (this.rand() - 0.5) * 2;
    v.speed *= 0.4;
    const pv = this.current && this.inVehicle ? this.current : null;
    if (v === pv) {
      this.forceExit();
      if (this.onPlayerDamage) this.onPlayerDamage(9999);
    } else if (v === this.current) this._abortEnter();
    if (this.onExplode) this.onExplode(new THREE.Vector3(v.x, v.y + 1, v.z), v.T.kind === 'bus' || v.T.kind === 'truck' ? 9 : 7, 190);
    for (let i = 0; i < 6; i++) this._emit('fire', v, 0.8);
  }

  /** Para o DamageSystem: todos os veículos são um alvo de grupo. */
  asDamageTarget() {
    if (this._target) return this._target;
    this._target = {
      id: 'veiculos', label: 'Veículo', kind: 'vehicle', noBar: true,
      alive: () => true,
      raycast: (o, d, max) => this.raycast(o, d, max),
      damage: (amount, info) => this.damageVehicle(info.hit && info.hit.vehicle, amount, info),
      explode: (pos, radius, dmg) => {
        let n = 0;
        for (const v of this.vehicles) {
          if (!v.active || v.burnt) continue;
          const d = Math.hypot(v.x - pos.x, (v.y + 0.8) - pos.y, v.z - pos.z);
          if (d > radius + v.T.L / 2) continue;
          const k = clamp(1 - Math.max(0, d - v.T.L / 3) / radius, 0, 1);
          // empurrão da explosão
          const dx = v.x - pos.x, dz = v.z - pos.z, l = Math.hypot(dx, dz) || 1;
          setWorldVelocity(v, (v.vx || 0) + (dx / l) * 6 * k, (v.vz || 0) + (dz / l) * 6 * k);
          v.angVel += (this.rand() - 0.5) * 3 * k;
          this.damageVehicle(v, dmg * k * 3.2 + 10, { explosion: true });
          n++;
        }
        return n;
      },
      healthOf: (hit) => hit.vehicle && hit.vehicle.health,
      barKey: (hit) => hit.vehicle,
    };
    return this._target;
  }

  // =========================================================== moto do jogador
  /** A moto Twister (Motorcycle.js) também bate em prédios e em veículos. */
  collideMoto(moto, dt) {
    if (!moto || !moto.isMounted || !moto.group) return;
    const p = moto.group.position, yaw = moto.group.rotation.y;
    const o = vehicleOBB(p.x, p.z, yaw, 0.38, 1.05, this._oM || (this._oM = {}));
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    let hitSpeed = 0;
    const push = (nx, nz, depth) => {
      p.x += nx * depth; p.z += nz * depth; o.x = p.x; o.z = p.z;
      const vn = (fx * nx + fz * nz) * moto.speed;
      if (vn < 0) { hitSpeed = Math.max(hitSpeed, -vn); moto.speed *= Math.max(0, 1 + (fx * nx + fz * nz)) * 0.6; }
    };
    this.obstacles.query(p.x - 2, p.z - 2, p.x + 2, p.z + 2, (it) => {
      if (it.y1 < p.y + 0.3 || it.y0 > p.y + 1.4) return;
      const h = it.kind === 'box' ? obbOverlap(o, it) : obbCircle(o, it.x, it.z, it.r);
      if (h) push(-h.nx, -h.nz, h.depth + 0.002);
    });
    for (const v of this.vehicles) {
      if (!v.active || Math.abs(v.x - p.x) > 8 || Math.abs(v.z - p.z) > 8) continue;
      const ob = vehicleOBB(v.x, v.z, v.yaw, v.T.W / 2, v.T.L / 2, this._oB2 || (this._oB2 = {}));
      const h = obbOverlap(o, ob);
      if (!h) continue;
      push(-h.nx, -h.nz, h.depth * 0.85);
      v.x += h.nx * h.depth * 0.15; v.z += h.nz * h.depth * 0.15;
      if (v.ai) this.ai.crash(v, 0.5);
      // a polícia nota quem bate na viatura (tolerância em Police.js)
      if (this.onPlayerBump && !(v._bumpCD > this.time)) { v._bumpCD = this.time + 0.8; this.onPlayerBump(v, Math.max(2.6, Math.abs(moto.speed) * 0.6)); }
    }
    if (hitSpeed > 4) {
      if (this.orbitCamera) this.orbitCamera.shake = Math.max(this.orbitCamera.shake || 0, clamp(hitSpeed / 25, 0, 0.7));
      this._crashSound(null, hitSpeed, p);
      if (hitSpeed > 13 && this.onMotoCrash) this.onMotoCrash(hitSpeed);
    }
  }

  // ============================================================== render/HUD
  _render(list, ctx, night) {
    const cam = this.camera ? this.camera.position : (this.player && this.player.group.position);
    this.renderer.time = this.time;   // giroflex das viaturas pisca no relógio dos veículos
    const dd = this.drawDist * this.drawDist;
    for (const v of list) {
      const far = cam && (v.x - cam.x) ** 2 + (v.z - cam.z) ** 2 > dd && v !== this.current;
      if (far) {
        if (v._shown) { v._shown = false; this.renderer.hide(v.type, v.slot); this.drivers.setVisible(v.crowdSlot, false); }
        continue;
      }
      v._shown = true;
      const engineOn = !v.dead && (v.driver || v === this.current);
      const braking = engineOn && (v.ctrl.brake > 0.1 || (v.speed < -0.2));
      v.head = v.burnt ? 0.05 : engineOn ? (night ? 1.8 : 0.85) : 0.55;
      v.tail = v.burnt ? 0.05 : braking ? 1.9 : engineOn ? (night ? 1.0 : 0.45) : 0.3;
      if (v.T.kind === 'heli' && !v.burnt) {
        // farol de pouso + faróis anticolisão piscando com o rotor girando
        const on = v.rotorSpeed > 0.05;
        v.head = on ? (night ? 2.0 : 0.7) : 0.3;
        v.tail = on ? (((this.time * 1.25 + v.id * 0.37) % 1) < 0.14 ? 2.4 : 0.12) : 0.15;
      }
      this.renderer.write(v);
    }
    // motoristas NPC sentados (o boneco some de vez quando não há motorista)
    for (const v of this.vehicles) {
      const want = v.active && v._shown && v.driver && v.driver !== 'player';
      if (want) {
        const k = v.driver.app.height || 1;
        _v1.set(v.T.seat[0], v.T.seat[1] - DRIVER_HIP * k + (v.T.kind === 'bike' ? 0.02 : 0.04), v.T.seat[2] + 0.05).applyMatrix4(v.matrix);
        this.drivers.setVisible(v.crowdSlot, true);
        this.drivers.write(v.crowdSlot, { x: _v1.x, y: _v1.y, z: _v1.z, yaw: v.yaw, pose: poseFor(v.T.kind === 'bike' ? 'ride' : 'sit', this.time + v.id) });
        v._driverOn = true;
      } else if (v._driverOn !== false) {
        this.drivers.setVisible(v.crowdSlot, false);
        this.drivers.write(v.crowdSlot, { x: 0, y: -500, z: 0, yaw: 0, pose: _idlePose });
        v._driverOn = false;
      }
    }
    this.renderer.finish();
    this.drivers.finish();

    // câmera: alvo e auto-alinhamento atrás do veículo (sem mexer no mouse)
    const v = this.current;
    if (v && (this.state === 'driving' || this.state === 'exiting' || (this.state === 'entering' && this.seq && this.seq.phase === 'close'))) {
      this.cameraTarget.set(v.x, v.y + v.T.H * 0.55 - 1.1, v.z);
      const oc = this.orbitCamera;
      const idle = !oc || !oc.lastInputT || (performance.now() - oc.lastInputT) > 1400;
      if (oc && idle && v.speed > 2.5 && this.state === 'driving' && v.T.kind !== 'heli') {
        oc.yaw += angDiff(oc.yaw, v.yaw + Math.PI) * Math.min(1, (ctx.realDt || 0.016) * 1.8);
        oc.pitch += (0.2 - oc.pitch) * Math.min(1, (ctx.realDt || 0.016) * 0.8);
      }
    } else if (this.player && this.player.group) {
      this.cameraTarget.copy(this.player.group.position);
    }
  }

  _buildHUD() {
    if (typeof document === 'undefined' || !document.body) return;
    const hud = document.createElement('div');
    hud.id = 'veh-hud';
    hud.innerHTML = '<div class="vh-speed"><b>0</b><span>km/h</span></div><div class="vh-bar"><i></i></div>';
    document.body.appendChild(hud);
    const name = document.createElement('div');
    name.id = 'veh-name';
    document.body.appendChild(name);
    const hint = document.createElement('div');
    hint.id = 'veh-hint';
    document.body.appendChild(hint);
    this._hudEl = hud; this._nameEl = name; this._hintEl = hint;
  }

  _showName(label) {
    if (!this._nameEl) return;
    this._nameEl.textContent = label;
    this._nameEl.classList.remove('on');
    void this._nameEl.offsetWidth;
    this._nameEl.classList.add('on');
  }

  _hud(dt, ctx) {
    if (!this._hudEl) return;
    const v = this.current;
    const driving = v && this.state === 'driving';
    // Rodada 12: a moto Honda Twister 300 (Motorcycle.js, fora do pool) também tem velocímetro;
    // a barra mostra quanto da velocidade máxima (turbo) você está usando
    const M = ctx.moto && ctx.moto.isMounted && !driving ? ctx.moto : null;
    this._hudEl.style.display = driving || M ? 'block' : 'none';
    this._hudEl.classList.toggle('moto', !!M);
    if (M) {
      const kmh = Math.round(Math.abs(M.speed || 0) * 3.6);
      const b = this._hudEl.querySelector('b');
      if (b.textContent !== String(kmh)) b.textContent = String(kmh);
      const unit = this._hudEl.querySelector('span');
      const ut = `km/h${M.speed > (M.maxSpeed || 42) + 0.5 ? ' · TURBO' : ''}${M.speed < -0.5 ? ' · RÉ' : ''}`;
      if (unit.textContent !== ut) unit.textContent = ut;
      this._hudEl.querySelector('i').style.width = `${Math.round(clamp(Math.abs(M.speed || 0) / (M.boostSpeed || 62), 0, 1) * 100)}%`;
      this._hudEl.classList.remove('low');
    }
    if (driving) {
      const heli = v.T.kind === 'heli';
      const kmh = Math.round((heli ? Math.hypot(v.vx || 0, v.vz || 0) : Math.abs(v.speed)) * 3.6);
      const b = this._hudEl.querySelector('b');
      if (b.textContent !== String(kmh)) b.textContent = String(kmh);
      const unit = this._hudEl.querySelector('span');
      const ut = heli ? `km/h · ALT ${Math.round(heliAltitude(v, (x, z, y) => this._heliGround(x, z, y)))} m${v.rotorSpeed < 0.98 ? ' · rotor ' + Math.round(v.rotorSpeed * 100) + '%' : ''}` : 'km/h';
      if (unit && unit.textContent !== ut) unit.textContent = ut;
      this._hudEl.querySelector('i').style.width = `${Math.round(clamp(v.health.frac, 0, 1) * 100)}%`;
      this._hudEl.classList.toggle('low', v.health.frac < 0.3);
    }
    let hint = '';
    if (this.state === 'foot' && ctx.playing && this.canAct()) {
      const n = this.nearestEnterable(3.3);
      if (n && !(ctx.motoDist < n.dist)) hint = `<b>E</b> ${n.v.driver && n.v.driver !== 'player' ? 'Roubar' : 'Entrar'} · ${n.v.label}`;
    } else if (driving && ctx.playing) {
      const heliHint = '<b>W/S</b> sobe/desce · <b>Shift</b> para a frente · <b>A/D</b> de lado · <b>mouse</b> vira · <b>Espaço</b> freia · <b>E</b> sair (no ar: salta)';
      hint = this._hintShownT === undefined || this._hintShownT > 0 ? (v.T.kind === 'heli' ? heliHint : '<b>E</b> sair · <b>Espaço</b> freio de mão · <b>H</b> buzina') : '';
      this._hintShownT = (this._hintShownT ?? 6) - dt;
    }
    if (this._hintEl.innerHTML !== hint) this._hintEl.innerHTML = hint;
    this._hintEl.style.display = hint ? 'block' : 'none';
    if (!driving) this._hintShownT = undefined;
    if (driving) this._engineUpdate(v);
  }

  _bindKeys() {
    if (typeof window === 'undefined') return;
    window.addEventListener('keydown', (e) => {
      const k = (e.key || '').toLowerCase();
      if (k === ' ' || e.code === 'Space') { this._keys.space = true; if (this.state === 'driving') e.preventDefault(); }
      if (k === 'h' && !e.repeat && this.state === 'driving') this._hornOn(true);
    });
    window.addEventListener('keyup', (e) => {
      const k = (e.key || '').toLowerCase();
      if (k === ' ' || e.code === 'Space') this._keys.space = false;
      if (k === 'h') this._hornOn(false);
    });
    window.addEventListener('blur', () => { this._keys.space = false; this._hornOn(false); });
  }

  // =================================================================== áudio
  _ctx() {
    if (typeof window === 'undefined') return null;
    if (!this._ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { this._ac = new AC(); } catch (_) { return null; }
    }
    if (this._ac.state === 'suspended') this._ac.resume();
    return this._ac;
  }

  _engine(on, v = null) {
    const ctx = this._ctx();
    if (!ctx) return;
    if (on && v && v.T.kind === 'heli') {
      if (this._eng) return;
      // rotor: ruído grave "batendo" (LFO na amplitude = passagem das pás) + turbina aguda
      const len = Math.floor(ctx.sampleRate * 2), buf = ctx.createBuffer(1, len, ctx.sampleRate), ch = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) { last = (last + 0.04 * (Math.random() * 2 - 1)) / 1.04; ch[i] = last * 4; }
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 380;
      const chop = ctx.createGain(); chop.gain.value = 0.5;
      const lfo = ctx.createOscillator(); lfo.type = 'triangle'; lfo.frequency.value = 2;
      const lfoAmt = ctx.createGain(); lfoAmt.gain.value = 0.5;
      lfo.connect(lfoAmt).connect(chop.gain);
      const g = ctx.createGain(); g.gain.value = 0.0001;
      const o1 = ctx.createOscillator(); o1.type = 'sine'; o1.frequency.value = 900;
      const g1 = ctx.createGain(); g1.gain.value = 0.004;
      src.connect(f).connect(chop).connect(g);
      o1.connect(g1).connect(g);
      g.connect(ctx.destination);
      src.start(); lfo.start(); o1.start();
      g.gain.linearRampToValueAtTime(0.06, ctx.currentTime + 0.5);
      this._eng = { o1, o2: lfo, src, f, g, lfo, kind: 'heli' };
      return;
    }
    if (on) {
      if (this._eng) return;
      const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      o1.type = 'sawtooth'; o2.type = 'square';
      f.type = 'lowpass'; f.frequency.value = 420;
      g.gain.value = 0.0001;
      o1.connect(f); o2.connect(f); f.connect(g); g.connect(ctx.destination);
      o1.start(); o2.start();
      g.gain.linearRampToValueAtTime(0.05, ctx.currentTime + 0.3);
      this._eng = { o1, o2, f, g, kind: v ? v.T.kind : 'car' };
    } else if (this._eng) {
      const e = this._eng;
      this._eng = null;
      e.g.gain.cancelScheduledValues(ctx.currentTime);
      e.g.gain.setValueAtTime(e.g.gain.value, ctx.currentTime);
      e.g.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 0.4);
      setTimeout(() => { try { e.o1.stop(); e.o2.stop(); if (e.src) e.src.stop(); } catch (_) { /* já parou */ } }, 500);
    }
  }

  _engineUpdate(v) {
    const e = this._eng;
    if (!e || !this._ac) return;
    if (e.kind === 'heli') {
      const t = this._ac.currentTime, r = v.rotorSpeed || 0;
      e.lfo.frequency.setTargetAtTime(1 + r * 5.5, t, 0.1);
      e.f.frequency.setTargetAtTime(220 + r * 380 + Math.abs(v.ctrl.lift || 0) * 120, t, 0.1);
      e.o1.frequency.setTargetAtTime(500 + r * 700, t, 0.2);
      e.g.gain.setTargetAtTime(v.dead ? 0.0001 : 0.015 + r * 0.06, t, 0.15);
      return;
    }
    const sp = Math.abs(v.speed);
    const gearSpan = v.T.kind === 'bike' ? 7 : v.T.kind === 'car' ? 9 : 5;
    const gear = Math.min(5, Math.floor(sp / gearSpan));
    const rpm = 0.2 + ((sp % gearSpan) / gearSpan) * 0.8 * (gear < 5 ? 1 : 0.4) + v.ctrl.throttle * 0.15;
    const base = v.T.kind === 'bike' ? 70 : v.T.kind === 'car' ? 38 : 24;
    const freq = base + rpm * base * 1.6 + gear * 4;
    const t = this._ac.currentTime;
    e.o1.frequency.setTargetAtTime(freq, t, 0.05);
    e.o2.frequency.setTargetAtTime(freq * 0.5, t, 0.05);
    e.f.frequency.setTargetAtTime(300 + rpm * 900, t, 0.08);
    e.g.gain.setTargetAtTime(v.dead ? 0.0001 : 0.03 + v.ctrl.throttle * 0.035, t, 0.1);
  }

  _hornOn(on) {
    const ctx = on ? this._ctx() : this._ac;
    if (!ctx) return;
    if (on && !this._horn && this.state === 'driving') {
      const kind = this.current ? this.current.T.kind : 'car';
      const g = ctx.createGain(), f = ctx.createBiquadFilter();
      const a = ctx.createOscillator(), b = ctx.createOscillator();
      a.type = b.type = 'square';
      a.frequency.value = kind === 'truck' || kind === 'bus' ? 220 : 400;
      b.frequency.value = kind === 'truck' || kind === 'bus' ? 277 : 500;
      f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 1.2;
      g.gain.value = 0.12;
      a.connect(f); b.connect(f); f.connect(g); g.connect(ctx.destination);
      a.start(); b.start();
      this._horn = { a, b, g };
      this.npcs && this.current && this.npcs.reportThreat(this.current.proxy.position, 10, 'hit');
    } else if (!on && this._horn) {
      const h = this._horn;
      this._horn = null;
      h.g.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.02);
      setTimeout(() => { try { h.a.stop(); h.b.stop(); } catch (_) { /* já parou */ } }, 120);
    }
  }

  _honk(v) {
    // só é chamada quando o jogador (a pé ou de carro) está parado na frente deste veículo
    if (this.onHonkAtPlayer) this.onHonkAtPlayer(v);
    const ctx = this._ctx();
    const pp = this.player && this.player.group.position;
    if (!ctx || !pp) return;
    const d = Math.hypot(v.x - pp.x, v.z - pp.z);
    const vol = clamp(0.1 * (1 - d / 60), 0, 0.1);
    if (vol <= 0.003) return;
    const g = ctx.createGain(), a = ctx.createOscillator(), b = ctx.createOscillator();
    a.type = b.type = 'square';
    a.frequency.value = 390 + this.rand() * 60; b.frequency.value = a.frequency.value * 1.25;
    g.gain.value = vol;
    a.connect(g); b.connect(g); g.connect(ctx.destination);
    const t = ctx.currentTime;
    a.start(t); b.start(t); a.stop(t + 0.28); b.stop(t + 0.28);
  }

  _crashSound(v, imp, pos = null) {
    const ctx = this._ctx();
    const pp = this.player && this.player.group.position;
    if (!ctx || !pp) return;
    const p = pos || (v && v.proxy.position);
    const d = p ? Math.hypot(p.x - pp.x, p.z - pp.z) : 0;
    const vol = clamp((imp / 18) * (1 - d / 80), 0, 0.6);
    if (vol < 0.02) return;
    const dur = 0.35;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / ch.length, 2.4);
    const src = ctx.createBufferSource(), lp = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = buf; lp.type = 'lowpass'; lp.frequency.value = 900 + imp * 40; g.gain.value = vol;
    src.connect(lp).connect(g).connect(ctx.destination);
    src.start();
  }

  // ===================================================================== FX
  _buildFX() {
    const N = 48, data = new Uint8Array(32 * 32 * 4);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const r = Math.hypot((x + 0.5) / 16 - 1, (y + 0.5) / 16 - 1);
      const a = Math.max(0, 1 - r) ** 1.5;
      const k = (y * 32 + x) * 4;
      data[k] = data[k + 1] = data[k + 2] = 255; data[k + 3] = Math.round(a * 255);
    }
    const tex = new THREE.DataTexture(data, 32, 32, THREE.RGBAFormat);
    tex.needsUpdate = true;
    this._fx = [];
    for (let i = 0; i < N; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, color: 0x555555 }));
      s.visible = false;
      if (this.scene) this.scene.add(s);
      this._fx.push({ s, t: 0, life: 1, vx: 0, vy: 0, vz: 0, kind: 'smoke' });
    }
    this._fxIdx = 0;
  }

  _emit(kind, v, spread = 0.3) {
    const p = this._fx[this._fxIdx++ % this._fx.length];
    const fz = v.T.kind === 'bus' ? -v.T.L / 2 + 1 : v.T.L / 2 - 0.8;
    _v1.set((this.rand() - 0.5) * spread, v.T.H * (kind === 'fire' ? 0.55 : 0.7), fz).applyMatrix4(v.matrix);
    p.s.position.copy(_v1);
    p.kind = kind;
    p.life = kind === 'fire' ? 0.45 + this.rand() * 0.3 : 1.6 + this.rand();
    p.t = p.life;
    p.vx = (this.rand() - 0.5) * 0.6; p.vy = kind === 'fire' ? 1.6 : 1.1 + this.rand() * 0.6; p.vz = (this.rand() - 0.5) * 0.6;
    const m = p.s.material;
    m.color.setHex(kind === 'fire' ? 0xff7a1a : kind === 'black' ? 0x1c1c1c : 0x8a8a8a);
    m.blending = kind === 'fire' ? THREE.AdditiveBlending : THREE.NormalBlending;
    p.s.visible = true;
  }

  _updateFX(dt, ctx) {
    if (!(dt > 0) || !this._fx) return;
    const cam = this.camera ? this.camera.position : null;
    for (const v of this.vehicles) {
      if (!v.active || !v._shown) continue;
      if (cam && Math.hypot(v.x - cam.x, v.z - cam.z) > 90) continue;
      const f = v.health.frac;
      const smoking = v.burnt ? v.burnT > 0 : f < 0.4;
      if (!smoking) continue;
      v.smokeT -= dt;
      if (v.smokeT <= 0) {
        v.smokeT = v.burnt ? 0.12 : f < 0.15 ? 0.08 : 0.25;
        this._emit(v.burnt || f < 0.2 ? 'black' : 'smoke', v);
        if (f < 0.15 || (v.burnt && v.burnT > 12)) this._emit('fire', v, 0.5);
      }
    }
    for (const p of this._fx) {
      if (p.t <= 0) continue;
      p.t -= dt;
      const k = 1 - p.t / p.life;
      p.s.position.x += p.vx * dt; p.s.position.y += p.vy * dt; p.s.position.z += p.vz * dt;
      p.s.scale.setScalar(p.kind === 'fire' ? 0.7 + k * 0.6 : 0.6 + k * 2.4);
      p.s.material.opacity = (p.kind === 'fire' ? 0.9 : 0.55) * (1 - k);
      if (p.t <= 0) p.s.visible = false;
    }
  }
}

const _cannonY = new CANNON.Vec3(0, 1, 0);
const _idlePose = poseFor('idle', 0);
