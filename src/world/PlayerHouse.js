import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { Batch, kitMaterials, canvasTexture, oakFloorTexture, mirrorTexture } from './ShopKit.js';
import { SaveGame } from '../core/SaveGame.js';

// =============================================================================
// PlayerHouse — a casa do jogador (bairro residencial a oeste, perto da praia)
// -----------------------------------------------------------------------------
// Casa térrea moderna construída DE VERDADE no lote (sem teleporte): sala com sofá e TV
// que funciona (5 canais), cozinha com geladeira, sala de jantar com portas de correr,
// quarto com cama de casal (dormir passa o tempo, enche a vida e salva), banheiro com
// chuveiro, lavanderia, garagem com portão de enrolar (o carro guardado fica ali),
// 7 quadros nas paredes, jardim na frente, deck, churrasqueira e piscina no quintal.
// As portas abrem sozinhas quando alguém chega perto (e fecham depois).
// Referencial LOCAL: +z = frente (rua, a leste), +x = lado da garagem; o grupo é girado
// HOUSE.ry no mundo. Nada é criado ou destruído depois da construção (Regra de Ouro).
// =============================================================================

export const HOUSE = {
  x: -112.5, z: 300.4, ry: Math.PI / 2,
  lot: { x0: -132, x1: -93, z0: 286.2, z1: 314.6 },   // mundo: sem casas geradas e sem árvores
  number: 27,
};

const WH = 2.9;                       // pé-direito
const COS = Math.cos(HOUSE.ry), SIN = Math.sin(HOUSE.ry);
const UP = new THREE.Vector3(0, 1, 0), RIGHT = new THREE.Vector3(1, 0, 0);
const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4();
const _one = new THREE.Vector3(1, 1, 1), _ray = new THREE.Ray(), _hit = new THREE.Vector3();
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** local (x, z) -> mundo */
export const toWorld = (lx, lz) => ({ x: HOUSE.x + lx * COS + lz * SIN, z: HOUSE.z - lx * SIN + lz * COS });
/** mundo (x, z) -> local */
export const toLocal = (x, z) => { const dx = x - HOUSE.x, dz = z - HOUSE.z; return { x: dx * COS - dz * SIN, z: dx * SIN + dz * COS }; };

const C = {
  facade: 0xf1eee8, inner: 0xf6f2ea, plinth: 0x6e6a64, frame: 0x2b2d31, roof: 0x4a4d52,
  casing: 0xe6dccb, slat: 0x8a5a3b, garageIn: 0xdedad2,
};

// pose sentada no sofá (o SeatPose resolve o IK a partir disto)
// O SeatPose alinha a ARTICULAÇÃO do quadril ao `seat`; o bumbum fica ~0,12 m abaixo dela.
// Almofada do sofá: topo a 0,54 m do piso -> quadril a 0,66 (Rodada 10: antes 0,50, afundava).
const SOFA_SPEC = { kind: 'chair', seat: [0, 0.66, -0.06], hands: [[0.24, 0.74, 0.26], [-0.24, 0.74, 0.26]], feet: [[0.15, 0.08, 0.55], [-0.15, 0.08, 0.55]] };
// Deitado: o edredom tem o topo a 0,645 m; costas ~0,15 m atrás da origem do modelo.
const BED_LIE_Y = 0.82;

/** Lugares (locais). yaw local: 0 = olhando para +z. */
export const HOUSE_SPOTS = {
  sofa1: { seat: [2.5, 3.5], yaw: Math.PI / 2, stand: [3.3, 3.5], node: 'sofaF' },
  sofa2: { seat: [2.5, 2.7], yaw: Math.PI / 2, stand: [3.3, 2.7], node: 'sofaF' },
  cama1: { feet: [-8.95, 3.6], yaw: Math.PI / 2, stand: [-8.4, 4.55], node: 'cama' },
  cama2: { feet: [-8.95, 2.8], yaw: Math.PI / 2, stand: [-8.4, 1.9], node: 'quartoS' },
  balcao: { stand: [1.0, -4.75], yaw: Math.PI, node: 'cozSW' },
  geladeira: { stand: [5.95, -4.6], yaw: Math.PI / 2, node: 'cozSE' },
  janela: { stand: [3.0, 5.35], yaw: 0, node: 'salaN' },
  tv: { stand: [5.4, 3.5], yaw: Math.PI / 2, node: 'tvF' },
  piscina: { stand: [2.8, -11.4], yaw: Math.PI, node: 'piscina' },
  jardim: { stand: [-6.0, 10.5], yaw: 0, node: 'jardim' },
  porta: { stand: [-1.95, 7.6], yaw: 0, node: 'porta' },
  garagem: { stand: [8.4, 1.6], yaw: Math.PI / 2, node: 'garagem' },
};

/** Grafo de caminhada (local): passa pelos vãos das portas. */
export const HOUSE_NAV = {
  nodes: {
    rua: [-1.95, 17.4], jardim: [-1.95, 10], porta: [-1.95, 7.1], hallF: [-1.95, 5.0], hallM: [-2.5, 1.0], hallB: [-2.5, -3.4],
    arcoSala: [-0.4, 3.3], salaS: [0.9, 1.2], salaE: [3.3, 1.2], sofaF: [3.3, 3.2], salaN: [3.3, 5.3], tvF: [5.5, 3.5], salaGar: [6.2, 1.0],
    portaGaragem: [7.0, 1.0], garagem: [8.4, 1.6],
    correr: [2.5, 0.0], cozN: [2.5, -0.9], cozW: [-0.2, -1.2], arcoCoz: [-0.4, -3.4], cozSW: [0.2, -4.5], cozE: [4.9, -1.0], cozSE: [5.2, -4.3],
    portaQuarto: [-4.0, 4.05], quarto: [-6.0, 3.4], cama: [-8.4, 4.55], quartoS: [-8.4, 1.1], portaBanho: [-9.0, 0.0], banho: [-8.8, -2.6],
    portaLav: [-4.0, -2.2], lav: [-5.6, -2.6],
    portaFundos: [-2.55, -6.0], deck: [-2.55, -7.6], quintal: [-2.5, -10.6], piscina: [2.8, -11.2],
  },
  edges: [
    ['rua', 'jardim'], ['jardim', 'porta'], ['porta', 'hallF'], ['hallF', 'hallM'], ['hallM', 'hallB'], ['hallF', 'arcoSala'],
    ['arcoSala', 'salaS'], ['salaS', 'salaE'], ['salaE', 'sofaF'], ['sofaF', 'salaN'], ['salaE', 'tvF'], ['salaE', 'salaGar'],
    ['salaGar', 'portaGaragem'], ['portaGaragem', 'garagem'],
    ['salaS', 'correr'], ['correr', 'cozN'], ['cozN', 'cozW'], ['cozW', 'arcoCoz'], ['arcoCoz', 'hallB'], ['cozW', 'cozSW'],
    ['cozN', 'cozE'], ['cozE', 'cozSE'],
    ['hallF', 'portaQuarto'], ['portaQuarto', 'quarto'], ['quarto', 'cama'], ['quarto', 'quartoS'], ['quartoS', 'portaBanho'], ['portaBanho', 'banho'],
    ['hallB', 'portaLav'], ['portaLav', 'lav'],
    ['hallB', 'portaFundos'], ['portaFundos', 'deck'], ['deck', 'quintal'], ['quintal', 'piscina'],
  ],
};

// luzes dos cômodos (local x, altura acima do piso, z)
// (um pouco abaixo do forro: a luz se espalha pelo teto em vez de fazer só uma mancha)
const ROOM_LIGHTS = [
  ['sala', 3.2, 2.2, 3.0], ['cozinha', 2.6, 2.2, -3.0], ['corredor', -2.5, 2.2, 0.5], ['quarto', -7.5, 2.2, 3.0],
  ['banheiro', -9.0, 2.2, -3.0], ['lavanderia', -5.5, 2.2, -3.0], ['garagem', 9.8, 2.1, 3.2],
];

const TV_CHANNELS = ['NDN Notícias', 'Desenhos', 'Rádio Dracônia FM', 'Natureza', 'Futebol'];
const NEWS = [
  'Gangues disputam território no centro de Nova Dracônia',
  'Dragão Ancestral é visto sobrevoando o castelo',
  'Roda-gigante do píer bate recorde de visitantes',
  'Prefeitura promete reforma das avenidas',
  'Previsão: sol com pancadas de chuva no fim da tarde',
];

export class PlayerHouse {
  constructor({ scene, physics = null, city = null, player = null, seat = null, lights = null, input = null } = {}) {
    this.scene = scene;
    this.physics = physics;
    this.city = city;
    this.player = player;
    this.seat = seat;
    this.lights = lights;
    this.input = input;
    // ganchos (o main.js preenche)
    this.toast = () => {};
    this.heal = () => {};
    this.getHour = () => 12;
    this.setHour = () => {};
    this.fade = (mid) => { mid(); return true; };
    this.outfits = () => [];
    this.changeOutfit = async () => {};
    this.currentOutfit = () => null;
    this.onObstaclesChanged = null;
    this.onSlept = null;

    this.base = city ? city.getSurfaceHeight(HOUSE.x, HOUSE.z) : 0.2;
    this.FY = this.base + 0.15;
    this.GY = this.base + 0.02;
    this.group = new THREE.Group();
    this.group.name = 'CasaDoJogador';
    this.group.position.set(HOUSE.x, 0, HOUSE.z);
    this.group.rotation.y = HOUSE.ry;
    this.bodies = [];
    this.camBoxes = [];
    this.doors = [];
    this.time = 0;
    this.pose = null;
    this.tv = { on: false, ch: 0, t: 0, chT: 0 };
    this._eatT = -99;
    this._near = false;
    this.stats = { pieces: 0, meshes: 0, bodies: 0 };
    this._reserveLot();
    this._build();
    if (scene) scene.add(this.group);
    this.group.updateMatrixWorld(true);
    this.stats.bodies = this.bodies.length;
    this._bindKeys();
  }

  // ------------------------------------------------------------------ lote
  _reserveLot() {
    const L = HOUSE.lot, c = this.city;
    this.hiddenHouses = [];
    if (!c) return;
    for (const h of c._houseRecords || []) {
      if (h.cx > L.x0 && h.cx < L.x1 && h.cz > L.z0 && h.cz < L.z1) {
        h.reserved = true;
        if (c.setEditableHidden && c.setEditableHidden(h.id, true)) this.hiddenHouses.push(h.id);
      }
    }
    if (Array.isArray(c._mapRects)) {
      for (let i = c._mapRects.length - 1; i >= 0; i--) {
        const r = c._mapRects[i];
        if ((r.kind === 'casa' || r.kind === 'garagem') && r.x > L.x0 && r.x < L.x1 && r.z > L.z0 && r.z < L.z1) c._mapRects.splice(i, 1);
      }
      const a = toWorld(-2, 0), g = toWorld(9.8, 3.2);
      c._mapRects.push({ x: a.x, z: a.z, w: 12.4, d: 18.4, h: 3.2, kind: 'casa' });
      c._mapRects.push({ x: g.x, z: g.z, w: 6.4, d: 5.6, h: 2.9, kind: 'garagem' });
    }
  }

  // ------------------------------------------------------------- utilidades
  toWorld(lx, lz) { return toWorld(lx, lz); }
  toLocal(x, z) { return toLocal(x, z); }
  yawToWorld(a) { return a + HOUSE.ry; }

  _body(lx, y, lz, sx, sy, sz, rot = 0) {
    if (!this.physics || !this.physics.world) return null;
    const p = toWorld(lx, lz);
    const body = new CANNON.Body({ mass: 0, material: this.physics.defaultMaterial });
    body.addShape(new CANNON.Box(new CANNON.Vec3(sx / 2, sy / 2, sz / 2)));
    body.position.set(p.x, y, p.z);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), HOUSE.ry + rot);
    this.physics.world.addBody(body);
    this.bodies.push(body);
    return body;
  }

  /** Caixa (mundo) que a câmera não atravessa. */
  _camBox(lx, y, lz, sx, sy, sz) {
    const p = toWorld(lx, lz);
    const hx = (Math.abs(sx * COS) + Math.abs(sz * SIN)) / 2, hz = (Math.abs(sx * SIN) + Math.abs(sz * COS)) / 2;
    this.camBoxes.push(new THREE.Box3(new THREE.Vector3(p.x - hx, y - sy / 2, p.z - hz), new THREE.Vector3(p.x + hx, y + sy / 2, p.z + hz)));
  }

  /**
   * Parede reta com vãos. axis 'x' = corre ao longo de x local (z = at); 'z' = ao longo de z (x = at).
   * holes: [{ a, b, y0, y1, kind: 'win'|'door'|'arch'|'slide'|'garage' }] (y relativo ao piso).
   * out: lado de fora (+1/-1 no eixo perpendicular) ou 0 (parede interna, mesma cor dos dois lados).
   */
  _wall(axis, at, s0, s1, holes = [], { t = 0.2, out = 0, h = WH, floor = this.FY, outCol = C.facade, inCol = C.inner } = {}) {
    const { box } = this._b;
    const piece = (a, b, y0, y1, solid) => {
      const len = b - a, hh = y1 - y0;
      if (len < 0.005 || hh < 0.005) return;
      const mid = (a + b) / 2, y = floor + (y0 + y1) / 2;
      const [x, z, sx, sz] = axis === 'x' ? [mid, at, len, t] : [at, mid, t, len];
      box('paint', out ? outCol : inCol, x, y, z, sx, hh, sz);
      if (out) {
        const off = -out * (t / 2 + 0.006);
        if (axis === 'x') box('paint', inCol, x, y, z + off, sx, hh, 0.012);
        else box('paint', inCol, x + off, y, z, 0.012, hh, sz);
      }
      if (solid) this._body(x, y, z, sx, hh, sz);
      this._camBox(x, y, z, sx, hh, sz);
    };
    const hs = holes.slice().sort((p, q) => p.a - q.a);
    let cur = s0;
    for (const o of hs) {
      piece(cur, o.a, 0, h, true);
      if (o.y0 > 0.005) piece(o.a, o.b, 0, o.y0, true);
      if (o.y1 < h - 0.005) piece(o.a, o.b, o.y1, h, false);
      this._opening(axis, at, o, t, floor);
      cur = o.b;
    }
    piece(cur, s1, 0, h, true);
  }

  _opening(axis, at, o, t, floor) {
    const { box } = this._b;
    const len = o.b - o.a, mid = (o.a + o.b) / 2;
    const put = (key, col, u, y, sAlong, sy, sAcross) => (axis === 'x'
      ? box(key, col, u, floor + y, at, sAlong, sy, sAcross)
      : box(key, col, at, floor + y, u, sAcross, sy, sAlong));
    if (o.kind === 'win') {
      const hh = o.y1 - o.y0, yc = (o.y0 + o.y1) / 2;
      put('metal', C.frame, mid, o.y0 + 0.03, len, 0.06, t + 0.05);
      put('metal', C.frame, mid, o.y1 - 0.03, len, 0.06, t * 0.6);
      put('metal', C.frame, o.a + 0.03, yc, 0.06, hh, t * 0.6);
      put('metal', C.frame, o.b - 0.03, yc, 0.06, hh, t * 0.6);
      if (len > 1.8) put('metal', C.frame, mid, yc, 0.05, hh, t * 0.5);
      put('glass', 0xffffff, mid, yc, len - 0.08, hh - 0.08, 0.02);
      if (axis === 'x') { this._body(mid, floor + yc, at, len, hh, 0.05); this._camBox(mid, floor + yc, at, len, hh, 0.05); }
      else { this._body(at, floor + yc, mid, 0.05, hh, len); this._camBox(at, floor + yc, mid, 0.05, hh, len); }
    } else if (o.kind === 'garage') {
      put('metal', 0x3a3d42, o.a + 0.04, o.y1 / 2, 0.08, o.y1, t + 0.04);
      put('metal', 0x3a3d42, o.b - 0.04, o.y1 / 2, 0.08, o.y1, t + 0.04);
      put('metal', 0x3a3d42, mid, o.y1 + 0.05, len, 0.1, t + 0.04);
    } else {
      const hh = o.y1;
      put('wood', C.casing, o.a + 0.03, hh / 2, 0.06, hh, t + 0.04);
      put('wood', C.casing, o.b - 0.03, hh / 2, 0.06, hh, t + 0.04);
      put('wood', C.casing, mid, hh + 0.03, len, 0.06, t + 0.04);
    }
  }

  // ============================================================== construção
  _build() {
    const M = kitMaterials({ mirrorMap: mirrorTexture() });
    this.mats = M;
    this.lampMat = new THREE.MeshStandardMaterial({ vertexColors: true, emissive: 0xffe2b0, emissiveIntensity: 0.1, roughness: 0.4 });
    const b = new Batch();
    this.batch = b;
    const mat = (key) => (key === 'lamp' ? this.lampMat : M[key]);
    const box = (key, col, x, y, z, sx, sy, sz, ry = 0, rx = 0, rz = 0) => b.add(key, mat(key), new THREE.BoxGeometry(sx, sy, sz), { x, y, z, ry, rx, rz }, col);
    const cyl = (key, col, x, y, z, r0, r1, h, seg = 12, rx = 0, rz = 0) => b.add(key, mat(key), new THREE.CylinderGeometry(r0, r1, h, seg), { x, y, z, rx, rz }, col);
    const sph = (key, col, x, y, z, r, sx = 1, sy = 1, sz = 1) => b.add(key, mat(key), new THREE.SphereGeometry(r, 10, 8), { x, y, z, sx, sy, sz }, col);
    this._b = { box, cyl, sph };
    const FY = this.FY, GY = this.GY, base = this.base;
    const win = (a, b2, y0, y1) => ({ a, b: b2, y0, y1, kind: 'win' });
    const door = (a, b2, y1 = 2.2) => ({ a, b: b2, y0: 0, y1, kind: 'door' });
    const arch = (a, b2, y1 = 2.35) => ({ a, b: b2, y0: 0, y1, kind: 'arch' });

    // ---- laje (piso 15 cm acima da calçada) e degrau da entrada
    box('paint', C.plinth, -2, base + 0.075, 0, 18.4, 0.15, 12.4);
    this._body(-2, base + 0.075, 0, 18.4, 0.15, 12.4);
    box('paint', 0xb9b4aa, -1.95, base + 0.0375, 6.55, 1.8, 0.075, 0.5);
    this._body(-1.95, base + 0.0375, 6.55, 1.8, 0.075, 0.5);

    // ---- pisos: tábuas de carvalho (sala, quarto, corredor), porcelanato (cozinha, banheiro, lavanderia)
    const oak = oakFloorTexture([1, 1]);
    const tile = canvasTexture(256, 256, (c, w, h) => {
      c.fillStyle = '#ebe8e2'; c.fillRect(0, 0, w, h);
      c.strokeStyle = 'rgba(120,115,105,0.5)'; c.lineWidth = 3;
      for (let i = 0; i <= 2; i++) {
        c.beginPath(); c.moveTo((i * w) / 2, 0); c.lineTo((i * w) / 2, h); c.stroke();
        c.beginPath(); c.moveTo(0, (i * h) / 2); c.lineTo(w, (i * h) / 2); c.stroke();
      }
    });
    const floor = (tex, fallback, x0, x1, z0, z1, y = FY + 0.003, rep = 1.6) => {
      const t = tex ? tex.clone() : null;
      if (t) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set((x1 - x0) / rep, (z1 - z0) / rep); t.needsUpdate = true; }
      const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), new THREE.MeshStandardMaterial({ map: t, color: t ? 0xffffff : fallback, roughness: 0.62 }));
      m.rotation.x = -Math.PI / 2;
      m.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
      m.receiveShadow = true;
      this.group.add(m);
      return m;
    };
    floor(oak, 0xc49e70, -1, 7, 0, 6);
    floor(oak, 0xc49e70, -11, -4, 0, 6);
    floor(oak, 0xc49e70, -4, -1, -6, 6);
    floor(tile, 0xe6e2da, -1, 7, -6, 0, FY + 0.003, 1.2);
    floor(tile, 0xdfe7ea, -11, -7, -6, 0, FY + 0.003, 0.8);
    floor(tile, 0xe6e2da, -7, -4, -6, 0, FY + 0.003, 1.0);
    floor(null, 0x9a978f, 7, 12.6, 0, 6.4, GY + 0.004);

    // ---- paredes externas (fachada branca por fora, tinta clara por dentro) e internas
    const ext = { t: 0.2, outCol: C.facade, inCol: C.inner };
    this._wall('x', 6, -11.1, 7.1, [win(-9.6, -6.4, 0.9, 2.3), win(-3.6, -2.9, 0.15, 2.2), door(-2.6, -1.3), win(0.4, 5.6, 0.45, 2.5)], { ...ext, out: 1 });
    this._wall('x', -6, -11.1, 7.1, [win(-10.4, -9.4, 1.6, 2.3), win(-6.2, -4.8, 1.2, 2.2), door(-3.2, -1.9), win(2.0, 4.0, 1.1, 2.2)], { ...ext, out: -1 });
    this._wall('z', -11, -5.9, 5.9, [win(4.6, 5.6, 0.9, 2.3)], { ...ext, out: -1 });
    this._wall('z', 7, -5.9, 5.9, [win(-3.2, -1.6, 1.0, 2.2), door(0.4, 1.6)], { ...ext, out: 1 });
    const inn = { t: 0.12 };
    this._wall('x', 0, -10.9, -4.06, [door(-9.6, -8.4)], inn);                                   // quarto | banheiro e lavanderia
    this._wall('z', -4, -5.9, 5.9, [door(-2.8, -1.6), door(3.4, 4.7)], inn);                     // corredor | quarto e lavanderia
    this._wall('z', -1, -5.9, 5.9, [arch(-4.2, -2.6, 2.3), arch(2.0, 4.6, 2.4)], inn);           // corredor | sala e cozinha
    this._wall('z', -7, -5.9, -0.06, [], inn);                                                   // banheiro | lavanderia
    this._wall('x', 0, -0.94, 6.9, [{ a: 1.0, b: 4.0, y0: 0, y1: 2.3, kind: 'slide' }], inn);    // sala | jantar (portas de correr)
    // ---- garagem (anexa, piso no nível da rua)
    const gar = { t: 0.2, h: 2.75, floor: GY, outCol: C.facade, inCol: C.garageIn };
    this._wall('x', 0.1, 7.0, 12.7, [], { ...gar, out: -1 });
    this._wall('z', 12.5, 0.2, 6.2, [win(2.2, 3.6, 1.5, 2.2)], { ...gar, out: 1 });
    this._wall('x', 6.3, 7.0, 12.6, [{ a: 7.4, b: 12.2, y0: 0, y1: 2.45, kind: 'garage' }], { ...gar, out: 1 });

    // ---- forro, laje com beiral, placas solares
    box('paint', 0xfbfaf7, -2, FY + WH - 0.012, 0, 18.0, 0.024, 12.0);
    box('paint', C.roof, -2, FY + WH + 0.11, 0, 19.4, 0.22, 13.2);
    this._camBox(-2, FY + WH + 0.1, 0, 18.4, 0.24, 12.4);
    box('paint', 0xe9e6df, 9.8, GY + 2.74, 3.2, 5.4, 0.02, 6.1);
    box('paint', C.roof, 9.85, GY + 2.86, 3.25, 6.2, 0.2, 7.0);
    this._camBox(9.8, GY + 2.86, 3.2, 5.8, 0.22, 6.6);
    for (let i = 0; i < 6; i++) {
      box('gloss', 0x1d2b4a, -9.2 + i * 1.75, FY + WH + 0.45, -3.2, 1.6, 0.05, 1.05, 0, 0.32);
      box('metal', 0x9aa0a6, -9.2 + i * 1.75, FY + WH + 0.3, -2.9, 0.06, 0.2, 0.06);
    }
    // ---- marquise, réguas de madeira, arandelas e número da casa
    box('paint', 0xf6f4ef, -2.4, FY + 2.52, 6.85, 3.2, 0.12, 1.5);
    box('wood', C.slat, -2.4, FY + 2.455, 6.85, 3.1, 0.01, 1.4);
    for (let x = -10.95; x < -9.85; x += 0.15) box('wood', C.slat, x, FY + 1.45, 6.13, 0.06, WH, 0.05);
    for (let x = 5.75; x < 7.0; x += 0.15) box('wood', C.slat, x, FY + 1.45, 6.13, 0.06, WH, 0.05);
    box('lamp', 0xfff1d0, -0.9, FY + 2.0, 6.14, 0.12, 0.25, 0.08);
    box('lamp', 0xfff1d0, 12.4, GY + 2.2, 6.45, 0.12, 0.25, 0.08);
    const numTex = canvasTexture(128, 96, (c, w, h) => {
      c.fillStyle = '#2b2d31'; c.fillRect(0, 0, w, h);
      c.fillStyle = '#f1eee8'; c.font = 'bold 64px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(String(HOUSE.number), w / 2, h / 2 + 3);
    });
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.32), new THREE.MeshStandardMaterial({ map: numTex, color: numTex ? 0xffffff : 0x2b2d31, roughness: 0.5 }));
    plate.position.set(-0.1, FY + 1.65, 6.112);
    this.group.add(plate);

    // ---- portas que abrem sozinhas (dobradiça, ângulo da folha, abertura)
    this._door('frente', -2.6, 6, 0, Math.PI / 2, 1.3, 0x5a3d28, 1.7);
    this._door('fundos', -3.2, -6, 0, -Math.PI / 2, 1.3, 0x7a5a3f, 1.6);
    this._door('quarto', -4, 4.7, Math.PI / 2, Math.PI / 2, 1.3, 0xe9e2d6, 1.4);
    this._door('lavanderia', -4, -1.6, Math.PI / 2, Math.PI / 2, 1.2, 0xe9e2d6, 1.4);
    this._door('banheiro', -9.6, 0, 0, Math.PI / 2, 1.2, 0xe9e2d6, 1.4);
    this._door('garagem', 7, 0.4, -Math.PI / 2, Math.PI / 2, 1.2, 0xd9d4ca, 1.4);
    this._slidingDoors();
    this._garageDoor();

    this._furnish();
    this._yard();
    const meshes = b.build(this.group, { noShadow: ['glass', 'lamp'] });
    this.stats.pieces = b.count;
    this.stats.meshes = meshes.length;
  }

  _door(key, hx, hz, beta, theta, len, col, autoR, floor = this.FY) {
    const g = new THREE.Group();
    g.name = `porta:${key}`;
    g.position.set(hx, floor, hz);
    g.rotation.y = beta;
    const db = new Batch();
    db.add('wood', this.mats.wood, new THREE.BoxGeometry(len - 0.04, 2.14, 0.05), { x: len / 2, y: 1.08, z: 0 }, col);
    db.add('wood', this.mats.wood, new THREE.BoxGeometry(len - 0.3, 0.02, 0.055), { x: len / 2, y: 1.6, z: 0 }, col - 0x0a0a0a > 0 ? col - 0x0a0a0a : col);
    for (const s of [1, -1]) db.add('wood', this.mats.wood, new THREE.BoxGeometry(0.13, 0.03, 0.03), { x: len - 0.15, y: 1.02, z: s * 0.045 }, 0xc9ccd0);
    db.build(g);
    this.group.add(g);
    const cx = hx + Math.cos(beta) * (len / 2), cz = hz - Math.sin(beta) * (len / 2);
    const body = this._body(cx, floor + 1.08, cz, len, 2.15, 0.1, beta);
    if (body) body.isDoor = true;     // abre e fecha sozinha: fora dos obstáculos fixos (Separation)
    const d = { key, g, beta, theta, len, cx, cz, floor, body, t: 0, open: false, autoR, far: 0, bodyIn: true };
    this.doors.push(d);
    return d;
  }

  _slidingDoors() {
    const FY = this.FY;
    const glass = new THREE.MeshStandardMaterial({ color: 0xbfd6e2, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide });
    this.slide = { t: 0, open: false, far: 0, cx: 2.5, cz: 0, panels: [], body: null, bodyIn: true };
    for (const [x0, x1] of [[1.75, 0.3], [3.25, 4.7]]) {
      const g = new THREE.Group();
      const pane = new THREE.Mesh(new THREE.BoxGeometry(1.48, 2.24, 0.02), glass);
      pane.position.y = 1.14;
      const fb = new Batch();
      for (const [x, y, sx, sy] of [[0, 0.02, 1.5, 0.04], [0, 2.26, 1.5, 0.04], [-0.73, 1.14, 0.04, 2.28], [0.73, 1.14, 0.04, 2.28]]) {
        fb.add('metal', this.mats.metal, new THREE.BoxGeometry(sx, sy, 0.04), { x, y, z: 0 }, C.frame);
      }
      fb.build(g);
      g.add(pane);
      g.position.set(x0, FY, 0.1);
      this.group.add(g);
      this.slide.panels.push({ g, x0, x1 });
    }
    this.slide.body = this._body(2.5, FY + 1.15, 0, 3.0, 2.3, 0.08);
    if (this.slide.body) this.slide.body.isDoor = true;
  }

  _garageDoor() {
    const GY = this.GY;
    const tex = canvasTexture(256, 128, (c, w, h) => {
      c.fillStyle = '#d9d6cf'; c.fillRect(0, 0, w, h);
      for (let i = 0; i < 10; i++) { c.fillStyle = 'rgba(80,78,72,0.35)'; c.fillRect(0, i * (h / 10), w, 2); c.fillStyle = 'rgba(255,255,255,0.35)'; c.fillRect(0, i * (h / 10) + 3, w, 1); }
      c.fillStyle = '#4a4d52'; c.fillRect(w / 2 - 18, h - 16, 36, 5);
    });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(4.8, 2.45, 0.06), new THREE.MeshStandardMaterial({ map: tex, color: tex ? 0xffffff : 0xd9d6cf, roughness: 0.55, metalness: 0.25 }));
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.position.set(9.8, GY + 1.225, 6.3);
    this.group.add(mesh);
    this.gdoor = { t: 0, open: false, mesh, far: 0, body: this._body(9.8, GY + 1.225, 6.3, 4.8, 2.45, 0.16), bodyIn: true, cx: 9.8, cz: 6.3 };
    // caixa do rolo e botão interno
    this._b.box('metal', 0x5b5e63, 9.8, GY + 2.58, 6.12, 4.9, 0.22, 0.22);
    this._b.box('metal', 0x3a3d42, 7.18, GY + 1.3, 2.4, 0.04, 0.16, 0.1);
    this._b.box('lamp', 0x7fff9a, 7.155, GY + 1.33, 2.4, 0.02, 0.03, 0.03);
  }

  // ================================================================ móveis
  _furnish() {
    const { box, cyl, sph } = this._b;
    const FY = this.FY, GY = this.GY;
    const f = (y) => FY + y;
    const rnd = rng(HOUSE.number);
    const plant = (x, z, s = 1, y0 = FY) => {
      cyl('paint', 0xd9d4ca, x, y0 + 0.22 * s, z, 0.2 * s, 0.15 * s, 0.44 * s, 12);
      sph('paint', 0x3b2a1e, x, y0 + 0.43 * s, z, 0.17 * s, 1, 0.2, 1);
      for (let k = 0; k < 7; k++) {
        const a = k * 0.9;
        sph('fabric', [0x3d7a2c, 0x4f8c36, 0x2f6b2a][k % 3], x + Math.cos(a) * 0.16 * s, y0 + (0.7 + (k % 3) * 0.18) * s, z + Math.sin(a) * 0.16 * s, 0.2 * s, 1, 1.4, 1);
      }
    };
    const ceil = (x, z, r = 0.28, y = FY + WH - 0.035) => cyl('lamp', 0xfff3dc, x, y, z, r, r * 0.92, 0.05, 18);

    // ================= SALA: tapete, sofá de 3 lugares virado para a TV, mesa de centro, estante
    box('fabric', 0xb79b7a, 4.0, f(0.008), 3.5, 3.4, 0.012, 2.8);
    box('fabric', 0xd8c4a6, 4.0, f(0.015), 3.5, 3.0, 0.004, 2.4);
    const sofa = 0x4a5d73, cush = 0x5a6f88;
    box('fabric', sofa, 2.35, f(0.22), 3.5, 0.95, 0.36, 2.6);
    for (const z of [2.66, 3.5, 4.34]) box('fabric', cush, 2.42, f(0.47), z, 0.8, 0.14, 0.82);
    box('fabric', sofa, 1.97, f(0.7), 3.5, 0.22, 0.62, 2.6);
    for (const z of [2.66, 3.5, 4.34]) box('fabric', cush, 2.14, f(0.8), z, 0.16, 0.42, 0.8, 0, 0, -0.18);
    for (const z of [2.12, 4.88]) box('fabric', sofa, 2.35, f(0.36), z, 0.95, 0.62, 0.2);
    box('fabric', 0xf2c94c, 2.25, f(0.68), 2.45, 0.12, 0.34, 0.34, 0.3);
    box('fabric', 0xe76f51, 2.25, f(0.68), 4.55, 0.12, 0.34, 0.34, -0.3);
    box('fabric', 0x9b5de5, 2.6, f(0.56), 4.1, 0.5, 0.03, 0.7, 0.2);            // manta
    for (const [x, z] of [[1.95, 2.25], [2.75, 2.25], [1.95, 4.75], [2.75, 4.75]]) box('metal', 0x2b2b2e, x, f(0.025), z, 0.05, 0.05, 0.05);
    this._body(2.35, f(0.45), 3.5, 0.95, 0.9, 2.6);
    box('gloss', 0x5e4636, 4.3, f(0.42), 3.5, 0.7, 0.05, 1.2);
    for (const [dx, dz] of [[-0.3, -0.55], [0.3, -0.55], [-0.3, 0.55], [0.3, 0.55]]) box('metal', 0x2b2b2e, 4.3 + dx, f(0.2), 3.5 + dz, 0.04, 0.4, 0.04);
    box('fabric', 0x2a6fb5, 4.25, f(0.455), 3.2, 0.24, 0.02, 0.32);
    box('fabric', 0xe8e1d4, 4.27, f(0.475), 3.22, 0.22, 0.02, 0.3, 0.2);
    cyl('gloss', 0xf4f1ea, 4.35, f(0.55), 3.85, 0.07, 0.05, 0.2, 10);
    sph('fabric', 0xe63946, 4.35, f(0.7), 3.85, 0.08);
    sph('fabric', 0xffd166, 4.3, f(0.68), 3.92, 0.06);
    this._body(4.3, f(0.23), 3.5, 0.7, 0.46, 1.2);
    // rack + TV (a tela é uma malha à parte, com os canais)
    box('wood', 0x3b2f2a, 6.7, f(0.24), 3.5, 0.45, 0.48, 2.4);
    box('gloss', 0x1a1a1c, 6.62, f(0.53), 3.5, 0.12, 0.08, 1.0);
    box('gloss', 0x111214, 6.86, f(1.45), 3.5, 0.06, 1.12, 1.95);
    box('gloss', 0x2b2b2e, 6.6, f(0.5), 2.6, 0.25, 0.04, 0.32);                // videogame
    this._body(6.7, f(0.25), 3.5, 0.5, 0.5, 2.4);
    cyl('paint', 0xf4f1ea, 6.7, f(0.58), 4.5, 0.08, 0.07, 0.18);
    sph('fabric', 0x3d7a2c, 6.7, f(0.76), 4.5, 0.15, 1, 1.2, 1);
    // estante com livros
    box('wood', 0x6b4b33, -0.92, f(1.0), 1.0, 0.03, 2.0, 1.7);
    for (const z of [0.16, 1.84]) box('wood', 0x6b4b33, -0.76, f(1.0), z, 0.36, 2.0, 0.03);
    for (const y of [0.02, 0.42, 0.82, 1.22, 1.62, 1.99]) box('wood', 0x6b4b33, -0.76, f(y), 1.0, 0.36, 0.03, 1.7);
    const bookCols = [0x7a1d1d, 0x1f3f8f, 0x2e5d4b, 0xc9a227, 0x5b2a86, 0xd4572a, 0x2b2b2e, 0xe8e1d4];
    for (const y of [0.04, 0.44, 0.84, 1.24]) {
      let z = 0.2;
      while (z < 1.74) {
        const w = 0.03 + rnd() * 0.04, h = 0.2 + rnd() * 0.12;
        if (rnd() < 0.1) { z += 0.14; continue; }
        box('paint', bookCols[Math.floor(rnd() * bookCols.length)], -0.78, f(y + h / 2), z + w / 2, 0.24, h, w);
        z += w + 0.004;
      }
    }
    cyl('gloss', 0xc9a227, -0.76, f(1.75), 0.6, 0.06, 0.06, 0.22, 10);             // troféu
    box('wood', 0x3b2f2a, -0.8, f(1.73), 1.3, 0.04, 0.2, 0.26);                     // porta-retrato
    this._body(-0.76, f(1.0), 1.0, 0.38, 2.0, 1.7);
    // luminária de chão e plantas
    cyl('metal', 0x2b2b2e, 1.6, f(0.75), 5.45, 0.015, 0.015, 1.5, 6);
    cyl('metal', 0x2b2b2e, 1.6, f(0.01), 5.45, 0.16, 0.16, 0.02, 12);
    cyl('lamp', 0xfff1d0, 1.6, f(1.55), 5.45, 0.14, 0.2, 0.26, 14);
    plant(6.5, 5.5, 1.2);
    plant(0.35, 0.45, 1.0);
    ceil(3.4, 3.0);

    // ================= COZINHA E JANTAR
    box('paint', 0xf3efe6, 1.875, f(0.43), -5.59, 5.45, 0.86, 0.6);
    box('gloss', 0x2f2f33, 1.875, f(0.885), -5.57, 5.5, 0.05, 0.66);
    for (let x = -0.55; x < 4.6; x += 0.6) box('metal', 0x9aa0a6, x, f(0.75), -5.28, 0.2, 0.02, 0.02);
    box('metal', 0xb8bec4, 3.0, f(0.905), -5.6, 0.75, 0.02, 0.45);
    cyl('metal', 0xc4c9ce, 3.0, f(1.05), -5.82, 0.02, 0.02, 0.3, 8);
    box('metal', 0xc4c9ce, 3.0, f(1.19), -5.7, 0.03, 0.03, 0.24);
    box('gloss', 0x111214, 0.4, f(0.912), -5.58, 0.75, 0.01, 0.55);
    for (const [dx, dz] of [[-0.17, -0.12], [0.17, -0.12], [-0.17, 0.13], [0.17, 0.13]]) cyl('metal', 0x3a3a3c, 0.4 + dx, f(0.92), -5.58 + dz, 0.08, 0.08, 0.01, 14);
    box('gloss', 0x1c1c1f, 0.4, f(0.45), -5.285, 0.62, 0.5, 0.02);
    box('metal', 0xc4c9ce, 0.4, f(2.05), -5.7, 0.8, 0.12, 0.45);
    box('metal', 0xc4c9ce, 0.4, f(2.5), -5.82, 0.3, 0.8, 0.15);
    for (const [x0, x1] of [[-0.88, -0.05], [0.85, 1.9]]) box('paint', 0xf3efe6, (x0 + x1) / 2, f(1.9), -5.72, x1 - x0, 0.7, 0.35);
    box('gloss', 0x2b2b2e, 1.6, f(1.05), -5.6, 0.5, 0.3, 0.38);                      // micro-ondas
    box('glass', 0xffffff, 1.55, f(1.05), -5.405, 0.32, 0.2, 0.01);
    this._body(1.875, f(0.45), -5.59, 5.45, 0.9, 0.62);
    // geladeira inox de duas portas
    box('metal', 0xc9ced3, 6.54, f(0.925), -4.6, 0.72, 1.85, 0.86);
    box('metal', 0x8d9196, 6.175, f(0.925), -4.6, 0.01, 1.8, 0.01);
    for (const dz of [-0.06, 0.06]) box('metal', 0x6f757b, 6.16, f(1.05), -4.6 + dz, 0.03, 0.5, 0.03);
    box('glow', 0x9ee7ff, 6.175, f(1.45), -4.85, 0.005, 0.12, 0.08);
    this._body(6.54, f(0.93), -4.6, 0.72, 1.86, 0.86);
    // bancada lateral (cafeteira, xícaras)
    box('paint', 0xf3efe6, 6.6, f(0.43), -2.55, 0.6, 0.86, 2.7);
    box('gloss', 0x2f2f33, 6.58, f(0.885), -2.55, 0.66, 0.05, 2.75);
    box('gloss', 0x1c1c1f, 6.65, f(1.07), -3.4, 0.3, 0.32, 0.25);
    for (const dz of [0, 0.15]) cyl('gloss', 0xf4f1ea, 6.55, f(0.95), -1.6 + dz, 0.045, 0.035, 0.08, 10);
    this._body(6.6, f(0.45), -2.55, 0.62, 0.9, 2.7);
    // mesa de jantar com 6 cadeiras e fruteira
    box('wood', 0x8b6a4e, 2.6, f(0.75), -2.5, 1.9, 0.05, 1.0);
    for (const [dx, dz] of [[-0.85, -0.42], [0.85, -0.42], [-0.85, 0.42], [0.85, 0.42]]) box('wood', 0x6b4b33, 2.6 + dx, f(0.37), -2.5 + dz, 0.06, 0.74, 0.06);
    const chair = (x, z, yaw) => {
      box('wood', 0x6b4b33, x, f(0.45), z, 0.44, 0.05, 0.44, yaw);
      box('wood', 0x6b4b33, x - Math.sin(yaw) * 0.2, f(0.72), z - Math.cos(yaw) * 0.2, 0.44, 0.5, 0.04, yaw);
      for (const [dx, dz] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]) box('metal', 0x2b2b2e, x + dx, f(0.22), z + dz, 0.03, 0.44, 0.03);
    };
    chair(2.0, -3.25, 0); chair(3.2, -3.25, 0); chair(2.0, -1.75, Math.PI); chair(3.2, -1.75, Math.PI);
    chair(1.35, -2.5, Math.PI / 2); chair(3.85, -2.5, -Math.PI / 2);
    cyl('gloss', 0xf4f1ea, 2.6, f(0.81), -2.5, 0.18, 0.1, 0.08, 14);
    for (const [dx, dz, c] of [[-0.06, 0, 0xe63946], [0.06, 0.03, 0xffd166], [0, -0.07, 0x7ac74f], [0.02, 0.06, 0xf4a261]]) sph('gloss', c, 2.6 + dx, f(0.88), -2.5 + dz, 0.06);
    this._body(2.6, f(0.39), -2.5, 1.9, 0.78, 1.0);
    cyl('metal', 0x2b2b2e, 2.6, f(2.55), -2.5, 0.006, 0.006, 0.7, 4);
    cyl('lamp', 0xffe0a6, 2.6, f(2.12), -2.5, 0.12, 0.34, 0.24, 18);
    ceil(1.6, -4.4, 0.22);

    // ================= CORREDOR: aparador, cabideiro, capacho
    box('wood', 0x5e4636, -3.75, f(0.4), 1.2, 0.36, 0.8, 1.3);
    box('wood', 0x7a5a3f, -3.75, f(0.81), 1.2, 0.4, 0.03, 1.36);
    cyl('gloss', 0x2a6fb5, -3.75, f(0.96), 0.75, 0.06, 0.08, 0.26, 10);
    box('gloss', 0xc9a227, -3.75, f(0.84), 1.55, 0.2, 0.04, 0.14);
    this._body(-3.75, f(0.4), 1.2, 0.38, 0.8, 1.3);
    cyl('metal', 0x2b2b2e, -3.6, f(0.9), 5.55, 0.02, 0.02, 1.8, 6);
    cyl('metal', 0x2b2b2e, -3.6, f(0.01), 5.55, 0.18, 0.18, 0.02, 10);
    for (let k = 0; k < 4; k++) { const a = (k * Math.PI) / 2; box('metal', 0x2b2b2e, -3.6 + Math.cos(a) * 0.1, f(1.75), 5.55 + Math.sin(a) * 0.1, 0.2, 0.02, 0.02, a); }
    box('fabric', 0x8a3b2b, -3.5, f(1.38), 5.5, 0.1, 0.62, 0.36);
    box('fabric', 0x6b5a45, -1.95, f(0.008), 5.45, 1.0, 0.012, 0.6);
    plant(-1.45, -5.45, 0.9);
    ceil(-2.5, 3.2, 0.2); ceil(-2.5, -3.0, 0.2);

    // ================= QUARTO: cama de casal, criados-mudos, guarda-roupa, cômoda com espelho
    box('wood', 0x6b4b33, -9.85, f(0.18), 3.2, 2.1, 0.36, 1.7);
    box('fabric', 0xf2f2ee, -9.85, f(0.47), 3.2, 2.0, 0.22, 1.62);
    box('fabric', 0x7a9cc6, -9.35, f(0.61), 3.2, 1.25, 0.07, 1.68);
    box('fabric', 0x5f82b0, -8.85, f(0.62), 3.2, 0.3, 0.08, 1.7);
    for (const z of [2.8, 3.6]) box('fabric', 0xffffff, -10.55, f(0.65), z, 0.42, 0.13, 0.66);
    box('fabric', 0x8a7a6a, -10.93, f(0.95), 3.2, 0.08, 1.1, 1.85);
    this._body(-9.85, f(0.31), 3.2, 2.1, 0.62, 1.7);
    for (const z of [1.95, 4.45]) {
      box('wood', 0x5e4636, -10.65, f(0.25), z, 0.45, 0.5, 0.45);
      cyl('gloss', 0xe8e1d4, -10.65, f(0.58), z, 0.06, 0.08, 0.16, 10);
      cyl('lamp', 0xfff1d0, -10.65, f(0.76), z, 0.1, 0.16, 0.2, 12);
      this._body(-10.65, f(0.28), z, 0.46, 0.56, 0.46);
    }
    box('fabric', 0xe8dcc8, -7.4, f(0.008), 3.2, 2.0, 0.012, 2.8);
    box('wood', 0xe9e1d3, -6.0, f(1.15), 0.37, 3.2, 2.3, 0.6);
    for (const x of [-6.8, -6.0, -5.2]) box('wood', 0xbfb5a5, x, f(1.15), 0.675, 0.01, 2.2, 0.01);
    for (const x of [-6.9, -6.7, -6.1, -5.9, -5.3, -5.1]) box('metal', 0x9aa0a6, x, f(1.15), 0.69, 0.02, 0.35, 0.02);
    this._body(-6.0, f(1.15), 0.37, 3.2, 2.3, 0.62);
    box('wood', 0x5e4636, -5.0, f(0.42), 5.65, 1.2, 0.84, 0.48);
    for (const y of [0.22, 0.5, 0.74]) box('metal', 0x9aa0a6, -5.0, f(y), 5.4, 0.3, 0.02, 0.02);
    box('wood', 0x3b2f2a, -5.0, f(1.45), 5.895, 0.88, 1.08, 0.005);
    box('mirror', 0xffffff, -5.0, f(1.45), 5.885, 0.8, 1.0, 0.01);
    box('fabric', 0xc06c84, -5.25, f(0.87), 5.6, 0.22, 0.06, 0.16);
    cyl('gloss', 0xf4a6c6, -4.75, f(0.91), 5.65, 0.04, 0.05, 0.12, 8);
    this._body(-5.0, f(0.42), 5.65, 1.2, 0.84, 0.5);
    plant(-4.55, 5.15, 0.8);
    ceil(-7.5, 3.0);

    // ================= BANHEIRO: chuveiro com vidro, vaso, pia com espelho, toalha
    box('gloss', 0xf4f4f2, -10.35, f(0.03), -5.35, 1.2, 0.06, 1.2);
    box('glass', 0xffffff, -9.75, f(1.05), -5.45, 0.02, 2.0, 1.0);
    this._body(-9.75, f(1.05), -5.45, 0.04, 2.0, 1.0);
    cyl('metal', 0xc4c9ce, -10.5, f(2.1), -5.6, 0.12, 0.12, 0.02, 14);
    cyl('metal', 0xc4c9ce, -10.5, f(2.15), -5.78, 0.012, 0.012, 0.36, 6, Math.PI / 2);
    box('gloss', 0xf7f7f5, -7.45, f(0.2), -4.3, 0.55, 0.4, 0.4);
    box('gloss', 0xf7f7f5, -7.2, f(0.55), -4.3, 0.18, 0.45, 0.42);
    box('gloss', 0xffffff, -7.5, f(0.42), -4.3, 0.5, 0.04, 0.42);
    this._body(-7.35, f(0.3), -4.3, 0.6, 0.6, 0.45);
    box('wood', 0x7a5a3f, -8.6, f(0.4), -5.68, 0.9, 0.8, 0.45);
    box('gloss', 0xf7f7f5, -8.6, f(0.82), -5.66, 0.95, 0.04, 0.5);
    cyl('gloss', 0xffffff, -8.6, f(0.86), -5.62, 0.18, 0.14, 0.08, 16);
    cyl('metal', 0xc4c9ce, -8.6, f(0.95), -5.84, 0.015, 0.015, 0.2, 6);
    box('mirror', 0xffffff, -8.6, f(1.6), -5.885, 0.8, 0.9, 0.01);
    box('lamp', 0xffffff, -8.6, f(2.1), -5.87, 0.7, 0.05, 0.04);
    this._body(-8.6, f(0.42), -5.68, 0.95, 0.84, 0.5);
    box('metal', 0xc4c9ce, -7.08, f(1.25), -1.6, 0.04, 0.03, 0.7);
    box('fabric', 0x4ecdc4, -7.1, f(0.95), -1.6, 0.03, 0.6, 0.55);
    box('fabric', 0xffffff, -8.0, f(0.008), -2.2, 0.9, 0.012, 0.6);
    ceil(-9.0, -3.0, 0.22);

    // ================= LAVANDERIA
    box('gloss', 0xf7f7f5, -6.4, f(0.43), -5.55, 0.6, 0.86, 0.62);
    cyl('glass', 0xffffff, -6.4, f(0.48), -5.23, 0.2, 0.2, 0.02, 18, Math.PI / 2);
    cyl('metal', 0x9aa0a6, -6.4, f(0.48), -5.235, 0.23, 0.23, 0.01, 18, Math.PI / 2);
    box('gloss', 0xf7f7f5, -5.6, f(0.43), -5.6, 0.7, 0.86, 0.55);
    box('metal', 0xb8bec4, -5.6, f(0.865), -5.6, 0.55, 0.02, 0.4);
    box('wood', 0xd8d2c4, -6.85, f(1.6), -3.0, 0.25, 0.03, 1.6);
    for (let k = 0; k < 5; k++) cyl('gloss', [0x2a6fb5, 0xe63946, 0xffd166, 0x06d6a0, 0xf4f4f4][k], -6.85, f(1.72), -3.6 + k * 0.3, 0.05, 0.05, 0.22, 8);
    this._body(-6.0, f(0.43), -5.57, 1.5, 0.86, 0.62);
    ceil(-5.5, -3.0, 0.2);

    // ================= GARAGEM: bancada, painel de ferramentas, estante com caixas, latas de tinta
    box('wood', 0x8b6a4e, 10.85, GY + 0.9, 0.62, 3.1, 0.06, 0.7);
    for (const x of [9.4, 12.3]) for (const z of [0.35, 0.9]) box('metal', 0x3a3d42, x, GY + 0.45, z, 0.05, 0.9, 0.05);
    box('wood', 0x9b7653, 10.85, GY + 1.55, 0.22, 3.0, 1.0, 0.02);
    for (let k = 0; k < 9; k++) box('metal', [0x3a3d42, 0xc8102e, 0x2b2b2e][k % 3], 9.6 + k * 0.32, GY + 1.5 + (k % 2) * 0.2, 0.25, 0.05, 0.28 + (k % 3) * 0.08, 0.03);
    box('gloss', 0xc8102e, 11.6, GY + 1.05, 0.6, 0.5, 0.24, 0.26);
    this._body(10.85, GY + 0.47, 0.62, 3.1, 0.95, 0.72);
    for (const y of [0.05, 0.7, 1.35, 2.0]) box('metal', 0x8d9196, 12.12, GY + y, 1.7, 0.5, 0.03, 1.4);
    for (const z of [1.0, 2.4]) box('metal', 0x3a3d42, 12.12, GY + 1.05, z, 0.5, 2.1, 0.03);
    for (let k = 0; k < 6; k++) box('paint', [0xc9a66b, 0xb08d57, 0xd8c08a][k % 3], 12.12, GY + 0.27 + Math.floor(k / 2) * 0.65, 1.3 + (k % 2) * 0.75, 0.42, 0.4, 0.55);
    this._body(12.12, GY + 1.05, 1.7, 0.52, 2.1, 1.42);
    for (let k = 0; k < 3; k++) cyl('metal', [0xe63946, 0x2a6fb5, 0xffffff][k], 7.5 + k * 0.3, GY + 0.12, 5.7, 0.12, 0.12, 0.24, 12);
    box('lamp', 0xf4f8ff, 9.8, GY + 2.7, 3.2, 0.14, 0.05, 1.4);

    this._art();
  }

  // ======================================================= quadros e TV
  _art() {
    const FY = this.FY;
    // [tipo, ponto na face da parede (x, altura, z), largura, altura, rumo da face]
    const P = [
      ['sunset', 5.5, 1.6, 0.06, 1.5, 0.95, 0],
      ['abstract', -0.94, 1.55, 5.25, 0.62, 0.9, Math.PI / 2],
      ['still', -0.94, 1.6, -1.3, 0.8, 0.6, Math.PI / 2],
      ['portrait', -3.94, 1.65, 1.2, 0.85, 1.05, Math.PI / 2],
      ['beach', -10.888, 1.95, 3.2, 1.5, 0.7, Math.PI / 2],
      ['castle', -4.06, 1.6, 1.6, 0.9, 0.65, -Math.PI / 2],
      ['dragon', -1.06, 1.6, -0.6, 0.8, 1.0, -Math.PI / 2],
    ];
    this.paintings = [];
    for (const [kind, ax, ay, az, w, h, yaw] of P) {
      const nx = Math.sin(yaw), nz = Math.cos(yaw);
      this._b.box('wood', 0x3b2f2a, ax + nx * 0.018, FY + ay, az + nz * 0.018, w + 0.1, h + 0.1, 0.035, yaw);
      const tex = paintingTexture(kind, w / h);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, color: tex ? 0xffffff : PAINT_FALLBACK[kind], roughness: 0.75 }));
      m.name = `quadro:${kind}`;
      m.position.set(ax + nx * 0.037, FY + ay, az + nz * 0.037);
      m.rotation.y = yaw;
      this.group.add(m);
      this.paintings.push(m);
    }
    // tela da TV (canvas redesenhado ~7x/s quando ligada e o jogador está perto)
    let tex = null;
    if (typeof document !== 'undefined' && document.createElement) {
      const cv = document.createElement('canvas');
      cv.width = 256; cv.height = 144;
      const ctx = cv.getContext && cv.getContext('2d');
      if (ctx && typeof ctx.fillText === 'function') {
        this.tv.canvas = cv; this.tv.ctx = ctx;
        tex = new THREE.CanvasTexture(cv);
        tex.colorSpace = THREE.SRGBColorSpace;
      }
    }
    this.tv.tex = tex;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.84, 1.03), new THREE.MeshBasicMaterial({ map: tex, color: tex ? 0xffffff : 0x050506, toneMapped: false }));
    screen.name = 'tela-tv';
    screen.position.set(6.825, FY + 1.45, 3.5);
    screen.rotation.y = -Math.PI / 2;
    this.group.add(screen);
    this.tv.mesh = screen;
    this._drawTV();
  }

  _drawTV() {
    const T = this.tv, c = T.ctx;
    if (!c) return;
    const w = 256, h = 144, t = this.time;
    if (!T.on) {
      const g = c.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#0d0f12'); g.addColorStop(0.5, '#1b1f25'); g.addColorStop(1, '#08090b');
      c.fillStyle = g; c.fillRect(0, 0, w, h);
      if (T.tex) T.tex.needsUpdate = true;
      return;
    }
    drawChannel(c, w, h, T.ch, t);
    if (this.time - T.chT < 2) {
      c.fillStyle = 'rgba(0,0,0,0.55)'; c.fillRect(6, 6, 150, 22);
      c.fillStyle = '#7CFC9A'; c.font = 'bold 13px monospace'; c.textAlign = 'left'; c.textBaseline = 'middle';
      c.fillText(`CH ${T.ch + 1} · ${TV_CHANNELS[T.ch]}`, 12, 17);
    }
    if (T.tex) T.tex.needsUpdate = true;
  }

  // ======================================================= quintal e jardim
  _yard() {
    const { box, cyl, sph } = this._b;
    const base = this.base, FY = this.FY;
    const g = (y) => base + y;
    box('fabric', 0x5f8f3e, 0, g(0.008), -1.25, 28.4, 0.016, 35.5);                   // gramado do lote
    for (let z = 7.0; z < 16.0; z += 0.7) box('paint', 0xc9c4b8, -1.95, g(0.03), z, 1.1, 0.03, 0.55);
    box('paint', 0x9c988f, 9.8, g(0.022), 11.45, 5.0, 0.03, 10.1);                   // entrada da garagem
    const hedge = (x0, x1, z0, z1, h = 0.75) => {
      box('fabric', 0x3f6b35, (x0 + x1) / 2, g(h / 2), (z0 + z1) / 2, x1 - x0, h, z1 - z0);
      this._body((x0 + x1) / 2, g(h / 2), (z0 + z1) / 2, x1 - x0, h, z1 - z0);
    };
    hedge(-14.2, -2.7, 15.9, 16.4); hedge(-1.2, 7.1, 15.9, 16.4); hedge(12.5, 14.2, 15.9, 16.4);
    hedge(-14.2, -13.7, 6.4, 15.9); hedge(13.7, 14.2, 6.6, 15.9);
    // canteiros floridos sob as janelas
    box('paint', 0x5a4632, 3.0, g(0.1), 6.5, 5.2, 0.2, 0.6);
    for (let k = 0; k < 18; k++) sph('fabric', [0xe63946, 0xf4a261, 0xffd166, 0xf72585, 0xffffff][k % 5], 0.6 + k * 0.28, g(0.28 + (k % 2) * 0.05), 6.35 + (k % 3) * 0.15, 0.09);
    box('paint', 0x5a4632, -8.0, g(0.1), 6.5, 3.4, 0.2, 0.6);
    for (let k = 0; k < 11; k++) sph('fabric', [0xb5179e, 0xffd166, 0xffffff][k % 3], -9.5 + k * 0.3, g(0.28 + (k % 2) * 0.05), 6.35 + (k % 3) * 0.15, 0.09);
    // caixa de correio, luminárias do caminho, arbustos
    box('metal', 0x2b2b2e, -3.6, g(0.55), 15.6, 0.06, 1.1, 0.06);
    box('metal', 0xc8102e, -3.6, g(1.15), 15.6, 0.28, 0.22, 0.42);
    box('paint', 0xffd400, -3.45, g(1.3), 15.72, 0.02, 0.16, 0.06);
    // placa da família (Rodada 8): "Casa de Gustavo e Yasmin" — a safe house dos dois
    box('wood', 0x6b4b33, -5.6, g(0.7), 15.6, 0.09, 1.4, 0.09);
    box('wood', 0x5a3d28, -5.6, g(1.42), 15.585, 1.46, 0.5, 0.05);
    const nameTex = canvasTexture(512, 170, (c, w, h) => {
      c.fillStyle = '#f3ead8'; c.fillRect(0, 0, w, h);
      c.strokeStyle = '#5a3d28'; c.lineWidth = 8; c.strokeRect(8, 8, w - 16, h - 16);
      c.fillStyle = '#3b2a1e'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = 'italic 600 30px Georgia, serif'; c.fillText('Casa de', w / 2, 44);
      c.font = 'bold 52px Georgia, serif'; c.fillText('Gustavo & Yasmin', w / 2, 98);
      c.font = '600 24px sans-serif'; c.fillText(`Nº ${HOUSE.number}  ·  ❤`, w / 2, 145);
    });
    const nameSign = new THREE.Mesh(new THREE.PlaneGeometry(1.36, 0.45), new THREE.MeshStandardMaterial({ map: nameTex, color: nameTex ? 0xffffff : 0xf3ead8, roughness: 0.7 }));
    nameSign.position.set(-5.6, g(1.42), 15.615);
    nameSign.name = 'placa-casa-gustavo-yasmin';
    this.group.add(nameSign);
    for (const z of [8.5, 11.5, 14.5]) for (const s of [-1, 1]) {
      cyl('metal', 0x2b2b2e, -1.95 + s * 0.9, g(0.25), z, 0.03, 0.03, 0.5, 6);
      sph('lamp', 0xfff1d0, -1.95 + s * 0.9, g(0.53), z, 0.06);
    }
    for (const [x, z, s] of [[-12.5, 7.6, 1], [-12.6, 12, 1.3], [6.3, 8.3, 0.9], [-5.5, 14.4, 1.1], [13.2, 3, 1], [-12.8, -15, 1.4], [11.5, -14, 1.2]]) {
      sph('fabric', 0x4f7a43, x, g(0.45 * s), z, 0.6 * s, 1.1, 0.8, 1);
    }
    // deck de madeira nos fundos (mesma altura do piso)
    box('wood', 0x9b7653, -2, base + 0.075, -7.65, 18.2, 0.15, 3.1);
    this._body(-2, base + 0.075, -7.65, 18.2, 0.15, 3.1);
    for (let x = -10.85; x < 7.0; x += 0.3) box('wood', 0x7f5f43, x, base + 0.152, -7.65, 0.012, 0.004, 3.08);
    // churrasqueira de tijolos
    box('paint', 0x9c4a3a, 5.6, FY + 0.5, -8.4, 1.4, 1.0, 0.7);
    box('gloss', 0x2b2b2e, 5.6, FY + 1.02, -8.4, 1.2, 0.05, 0.55);
    box('metal', 0x3a3d42, 5.6, FY + 1.08, -8.4, 1.1, 0.02, 0.5);
    box('paint', 0x8a3b2b, 5.6, FY + 1.8, -8.62, 0.5, 1.6, 0.36);
    this._body(5.6, FY + 0.9, -8.45, 1.4, 1.8, 0.75);
    // mesa externa
    box('wood', 0x7a5a3f, -6.5, FY + 0.74, -7.6, 1.6, 0.05, 0.9);
    for (const [dx, dz] of [[-0.7, -0.38], [0.7, -0.38], [-0.7, 0.38], [0.7, 0.38]]) box('metal', 0x2b2b2e, -6.5 + dx, FY + 0.37, -7.6 + dz, 0.04, 0.74, 0.04);
    for (const [x, z] of [[-7.0, -8.35], [-6.0, -8.35], [-7.0, -6.85], [-6.0, -6.85]]) box('fabric', 0xe8e1d4, x, FY + 0.45, z, 0.45, 0.06, 0.45);
    this._body(-6.5, FY + 0.38, -7.6, 1.6, 0.76, 0.9);
    // piscina elevada com borda de pedra e água animada
    const P0 = -7, P1 = 1, Q0 = -17, Q1 = -12.5;
    for (const [x, z, sx, sz] of [[(P0 + P1) / 2, Q0 - 0.2, P1 - P0 + 0.8, 0.4], [(P0 + P1) / 2, Q1 + 0.2, P1 - P0 + 0.8, 0.4], [P0 - 0.2, (Q0 + Q1) / 2, 0.4, Q1 - Q0], [P1 + 0.2, (Q0 + Q1) / 2, 0.4, Q1 - Q0]]) {
      box('paint', 0xe8e4da, x, g(0.27), z, sx, 0.54, sz);
      this._body(x, g(0.27), z, sx, 0.54, sz);
    }
    box('paint', 0x2a9fd6, (P0 + P1) / 2, g(0.2), (Q0 + Q1) / 2, P1 - P0, 0.4, Q1 - Q0);
    for (const dz of [-0.25, 0.25]) cyl('metal', 0xc4c9ce, P1 - 0.25, g(0.75), Q1 - 0.8 + dz, 0.025, 0.025, 0.6, 6);
    const wtex = canvasTexture(128, 128, (c, w, h) => {
      c.fillStyle = '#3fb7dd'; c.fillRect(0, 0, w, h);
      c.strokeStyle = 'rgba(255,255,255,0.35)'; c.lineWidth = 2;
      for (let i = 0; i < 14; i++) {
        const y = (i * 37) % h;
        c.beginPath(); c.moveTo(0, y);
        for (let x = 0; x <= w; x += 16) c.lineTo(x, y + Math.sin((x + i * 20) * 0.09) * 6);
        c.stroke();
      }
    }, { repeat: [3, 2] });
    this.poolTex = wtex;
    const water = new THREE.Mesh(new THREE.PlaneGeometry(P1 - P0, Q1 - Q0), new THREE.MeshStandardMaterial({ map: wtex, color: wtex ? 0xffffff : 0x48cae4, roughness: 0.06, metalness: 0.05, transparent: true, opacity: 0.88 }));
    water.name = 'piscina';
    water.rotation.x = -Math.PI / 2;
    water.position.set((P0 + P1) / 2, g(0.45), (Q0 + Q1) / 2);
    this.group.add(water);
    // espreguiçadeiras e guarda-sol
    for (const x of [2.4, 3.6]) {
      box('metal', 0xf4f4f2, x, g(0.2), -14.6, 0.7, 0.08, 1.9);
      box('fabric', 0x1d6fb8, x, g(0.27), -14.25, 0.66, 0.06, 1.2);
      box('fabric', 0x1d6fb8, x, g(0.5), -15.3, 0.66, 0.06, 0.75, 0, 0.75);
      this._body(x, g(0.3), -14.6, 0.72, 0.6, 1.9);
    }
    cyl('metal', 0xdddddd, 3.0, g(1.2), -16.2, 0.025, 0.025, 2.4, 6);
    for (let k = 0; k < 8; k++) {
      this.batch.add('fabric', this.mats.fabric, new THREE.ConeGeometry(1.4, 0.45, 2, 1, true, (k * Math.PI) / 4, Math.PI / 4), { x: 3.0, y: g(2.35), z: -16.2 }, k % 2 ? 0xffffff : 0xe63946);
    }
    // cerca de madeira (fundos e laterais)
    const fence = (x0, x1, z0, z1, h = 1.8) => {
      box('wood', 0x8b6a4e, (x0 + x1) / 2, g(h / 2), (z0 + z1) / 2, x1 - x0, h, z1 - z0);
      this._body((x0 + x1) / 2, g(h / 2), (z0 + z1) / 2, x1 - x0, h, z1 - z0);
    };
    fence(-14.2, 14.2, -19.1, -18.95); fence(-14.25, -14.1, -19, 6.4); fence(14.1, 14.25, -19, 6.6);
    for (const [x, z] of [[-10, -12], [8, -12], [-10, -17.5], [8, -17.5]]) {
      cyl('metal', 0x2b2b2e, x, g(0.3), z, 0.03, 0.03, 0.6, 6);
      sph('lamp', 0xfff1d0, x, g(0.63), z, 0.07);
    }
  }

  // ======================================================== consultas
  /** Jogador sentado no sofá ou deitado na cama (a casa move o personagem). */
  get controlsPlayer() { return !!this.pose; }

  /** 'casa' | 'garagem' | null */
  roomAt(x, z) {
    const p = toLocal(x, z);
    if (p.x > -11 && p.x < 7 && p.z > -6 && p.z < 6) return 'casa';
    if (p.x > 7 && p.x < 12.6 && p.z > 0.1 && p.z < 6.35) return 'garagem';
    return null;
  }

  get inside() {
    const pp = this.player && this.player.group ? this.player.group.position : null;
    return !!(pp && this.roomAt(pp.x, pp.z));
  }

  /**
   * Rodada 10: empurra p ({x, z}) para fora do lote (mais `pad` m de folga), pela borda mais perto.
   * O dragão usa isto: ele é grande demais para o jardim e atravessava as paredes da casa.
   */
  pushOutOfLot(p, pad = 0) {
    const l = toLocal(p.x, p.z);
    const hx = 15 + pad, hz = 20 + pad;
    if (Math.abs(l.x) >= hx || Math.abs(l.z) >= hz) return false;
    if (hx - Math.abs(l.x) < hz - Math.abs(l.z)) l.x = (l.x < 0 ? -1 : 1) * hx;
    else l.z = (l.z < 0 ? -1 : 1) * hz;
    const w = toWorld(l.x, l.z);
    p.x = w.x; p.z = w.z;
    return true;
  }

  /** Dentro do lote (jardim, quintal, garagem ou casa): a câmera também respeita as paredes. */
  inLot(x, z) {
    const p = toLocal(x, z);
    return p.x > -15 && p.x < 15 && p.z > -20 && p.z < 20;
  }

  /** Piso sob (x, z): casa + deck, garagem; null fora (vale a altura da cidade). */
  floorAt(x, z) {
    const p = toLocal(x, z);
    if (p.x > -11.2 && p.x < 7.2 && p.z > -9.2 && p.z < 6.2) return this.FY;
    if (p.x > 7 && p.x < 12.6 && p.z > 0 && p.z < 6.4) return this.GY;
    return null;
  }

  /** A câmera não atravessa paredes nem o teto (gancho do OrbitCameraRig). */
  capCamera(target, dir, dist) {
    _ray.origin.copy(target);
    _ray.direction.copy(dir);
    let best = dist;
    for (const b of this.camBoxes) {
      if (b.containsPoint(target)) continue;
      const p = _ray.intersectBox(b, _hit);
      if (p) { const d = p.distanceTo(target); if (d < best) best = d; }
    }
    return best - 0.22;
  }

  /** Lugar da casa em coordenadas do mundo (para o companheiro). */
  spotWorld(name) {
    const s = HOUSE_SPOTS[name];
    if (!s) return null;
    const out = { name, yaw: s.yaw + HOUSE.ry, node: s.node, stand: s.stand ? toWorld(s.stand[0], s.stand[1]) : null, y: this.FY };
    if (name === 'garagem') out.y = this.GY;
    if (name === 'jardim' || name === 'piscina' || name === 'porta') out.y = null;
    if (s.seat) out.seat = toWorld(s.seat[0], s.seat[1]);
    if (s.feet) { out.feet = toWorld(s.feet[0], s.feet[1]); out.lieY = this.FY + BED_LIE_Y; }
    return out;
  }

  /** Grafo de caminhada no mundo: { nodes: { nome: {x, z} }, adj: { nome: [vizinhos] } }. */
  navWorld() {
    if (this._nav) return this._nav;
    const nodes = {}, adj = {};
    for (const [k, [x, z]] of Object.entries(HOUSE_NAV.nodes)) { nodes[k] = toWorld(x, z); adj[k] = []; }
    for (const [a, b] of HOUSE_NAV.edges) { adj[a].push(b); adj[b].push(a); }
    this._nav = { nodes, adj };
    return this._nav;
  }

  /** Vaga do carro na garagem (mundo). */
  garageSpot() {
    const p = toWorld(9.8, 3.4);
    return { x: p.x, z: p.z, yaw: HOUSE.ry };
  }

  /** Ponto para renascer em casa (sala, perto do sofá). */
  respawnPoint() {
    const p = toWorld(0.9, 1.4);
    return { x: p.x, y: this.FY, z: p.z, yaw: HOUSE.ry + Math.PI / 2 };
  }

  get doorPos() { return toWorld(-1.95, 7.6); }

  // ========================================================= interações (E)
  interactions(pos) {
    if (!pos) return null;
    const out = this._cands || (this._cands = []);
    out.length = 0;
    if (this.pose) {
      const lbl = this.pose.kind === 'bed' ? 'Levantar da cama' : `Levantar do sofá${this.tv.on ? ' · ←/→ muda o canal' : ''}`;
      out.push({ label: lbl, dist: 0, priority: 10, action: () => this.standUp() });
      return out;
    }
    const p = toLocal(pos.x, pos.z);
    if (p.x < -16 || p.x > 16 || p.z < -21 || p.z > 20) return null;
    const near = (ax, az, r) => { const d = Math.hypot(p.x - ax, p.z - az); return d <= r ? d : -1; };
    const inHouse = pos.y > this.FY - 0.5 && pos.y < this.FY + 2 && this.roomAt(pos.x, pos.z) === 'casa';
    let d;
    if (inHouse) {
      if ((d = near(2.9, 3.5, 1.9)) >= 0) out.push({ label: 'Sentar no sofá e ver TV', dist: d, action: () => this.sitSofa() });
      if ((d = near(5.6, 3.5, 2.2)) >= 0) out.push({ label: this.tv.on ? 'Desligar a TV' : 'Ligar a TV', dist: d + 0.3, action: () => this.toggleTV() });
      if ((d = near(-8.5, 3.2, 1.7)) >= 0) out.push({ label: 'Dormir (passa o tempo e salva o jogo)', dist: d, action: () => this.sleep() });
      if ((d = near(5.9, -4.6, 1.3)) >= 0) out.push({ label: 'Comer algo da geladeira (+60 de vida)', dist: d, action: () => this.eat() });
      if ((d = near(-6.0, 1.1, 1.4)) >= 0) out.push({ label: 'Trocar de roupa no guarda-roupa', dist: d, action: () => this.wardrobe() });
      if ((d = near(-9.6, -4.4, 1.3)) >= 0) out.push({ label: 'Tomar banho', dist: d, action: () => this.shower() });
    }
    const gl = this.gdoor.open ? 'Fechar o portão da garagem' : 'Abrir o portão da garagem';
    if ((d = near(9.8, 8.4, 3.0)) >= 0 || (d = near(9.8, 4.6, 2.0)) >= 0 || (d = near(7.4, 2.4, 1.3)) >= 0) {
      out.push({ label: gl, dist: d, action: () => this.toggleGarage() });
    }
    return out;
  }

  _ghost(on) {
    const b = this.player && this.player.body;
    if (!b) return;
    if (on) { b.collisionFilterGroup = 0; b.collisionFilterMask = 0; b.velocity.set(0, 0, 0); }
    else { b.collisionFilterGroup = 3; b.collisionFilterMask = -1; }
  }

  _startPose(kind, spot) {
    const pl = this.player;
    this.pose = { kind, spot, t: 0 };
    this._ghost(true);
    if (pl._wantVel) pl._wantVel.active = false;
    if (pl.setInput) pl.setInput(0, 0, 0, false);
    if (pl.animator && kind === 'bed') { pl.animator.fadeTo('idle', 0); pl.animator.update(0.05); }
    if (this.onPoseStart) this.onPoseStart(kind);
    this._applyPose(0);
  }

  sitSofa(spot = 'sofa1') {
    if (this.pose || !this.player || !this.player.ready) return false;
    this._startPose('sofa', HOUSE_SPOTS[spot]);
    if (!this.tv.on) this.toggleTV(true);
    return true;
  }

  standUp() {
    const P = this.pose, pl = this.player;
    if (!P || !pl) return false;
    this.pose = null;
    const s = P.spot, st = toWorld(s.stand[0], s.stand[1]);
    pl.group.quaternion.identity();
    pl.group.rotation.set(0, s.yaw + HOUSE.ry, 0);
    this._ghost(false);
    if (pl.placeAt) pl.placeAt(st.x, this.FY, st.z);
    if (pl.animator) { pl.animator.currentActionName = null; pl.animator.resumeState(false, false); }
    return true;
  }

  _applyPose(dt) {
    const P = this.pose, pl = this.player;
    if (!P || !pl || !pl.group) return;
    P.t += dt;
    const s = P.spot;
    if (P.kind === 'sofa') {
      const wp = toWorld(s.seat[0], s.seat[1]);
      _q.setFromAxisAngle(UP, s.yaw + HOUSE.ry);
      const res = this.seat ? this.seat.pose('sofa', SOFA_SPEC) : null;
      if (res) {
        _m.compose(_v.set(wp.x, this.FY, wp.z), _q, _one);
        pl.group.position.copy(res.groupLocal).applyMatrix4(_m);
        pl.group.quaternion.copy(_q);
        this.seat.apply(res, 1);
      } else {
        pl.group.position.set(wp.x, this.FY, wp.z);
        pl.group.quaternion.copy(_q);
      }
    } else {
      // deitado de barriga para cima: a cabeça vai para a cabeceira (-x local)
      const wp = toWorld(s.feet[0], s.feet[1]);
      _q.setFromAxisAngle(UP, s.yaw + HOUSE.ry).multiply(_q2.setFromAxisAngle(RIGHT, -Math.PI / 2));
      pl.group.position.set(wp.x, this.FY + BED_LIE_Y, wp.z);
      pl.group.quaternion.copy(_q);
    }
    if (pl.body) {
      pl.body.position.set(pl.group.position.x, this.FY + (pl.height || 1.75) / 2 + 0.05, pl.group.position.z);
      pl.body.velocity.set(0, 0, 0);
    }
  }

  sleep() {
    if (this.pose || !this.player || !this.player.ready) return false;
    return this.fade(() => {
      const h = this.getHour();
      const nh = h >= 19 || h < 5 ? 7 : (h + 6) % 24;
      this.setHour(nh);
      this.heal(9999);
      this._startPose('bed', HOUSE_SPOTS.cama1);
      SaveGame.save({ sleptAt: Date.now(), hour: nh });
      this.toast(`😴 Você dormiu até as ${String(Math.floor(nh)).padStart(2, '0')}h · vida cheia · jogo salvo`);
      if (this.onSlept) this.onSlept(nh);
    }, { dur: 700, hold: 1100, text: '💤 Zzz...' });
  }

  eat() {
    if (this.time < this._eatT) { this.toast('🧊 A geladeira está quase vazia... volte daqui a pouco'); return false; }
    this._eatT = this.time + 20;
    this.heal(60);
    this.toast('🥪 Lanche da geladeira: vida +60');
    return true;
  }

  shower() {
    return this.fade(() => { this.heal(15); this.toast('🚿 Banho tomado. Que refrescante!'); }, { dur: 400, hold: 700, text: '🚿' });
  }

  async wardrobe() {
    const list = this.outfits() || [];
    if (list.length < 2) { this.toast('👗 Só tem a roupa do corpo. Compre mais na loja AURA (avenida leste)'); return false; }
    const cur = this.currentOutfit();
    const next = list[(Math.max(0, list.indexOf(cur)) + 1) % list.length];
    this.toast('👕 Trocando de roupa...');
    await this.changeOutfit(next);
    return true;
  }

  toggleTV(force) {
    this.tv.on = force === undefined ? !this.tv.on : !!force;
    this.tv.chT = this.time;
    this._drawTV();
  }

  channel(d) {
    if (!this.tv.on) return;
    this.tv.ch = (this.tv.ch + d + TV_CHANNELS.length) % TV_CHANNELS.length;
    this.tv.chT = this.time;
    this._drawTV();
  }

  toggleGarage(force) {
    const G = this.gdoor;
    G.open = force === undefined ? !G.open : !!force;
    G.auto = false;
    G.far = 0;
    this.toast(G.open ? '🚗 Abrindo o portão da garagem' : '🚗 Fechando o portão da garagem');
  }

  _bindKeys() {
    if (typeof window === 'undefined') return;
    window.addEventListener('keydown', (e) => {
      if (!this.pose || this.pose.kind !== 'sofa') return;
      if (e.key === 'ArrowLeft') { this.channel(-1); e.preventDefault(); }
      if (e.key === 'ArrowRight') { this.channel(1); e.preventDefault(); }
    });
  }

  // ================================================================ quadro a quadro
  /** ctx: { playerPos, others: [posições], night (0..1), vehicle (o do jogador), vehicles (lista) } */
  update(dt, ctx = {}) {
    this.time += dt;
    const night = ctx.night || 0;
    this.lampMat.emissiveIntensity = 0.12 + night * 2.2;
    if (this.pose) this._applyPose(dt);
    const pp = ctx.playerPos || (this.player && this.player.group ? this.player.group.position : null);
    if (!pp) return;
    const lp = toLocal(pp.x, pp.z);
    const near = lp.x > -32 && lp.x < 32 && lp.z > -36 && lp.z < 36;
    this._near = near;
    const moving = this.gdoor.open || this.gdoor.t > 0 || this.slide.t > 0 || this.doors.some((d) => d.t > 0);
    if (!near && !moving && !(ctx.others && ctx.others.length)) return;
    const people = this._people || (this._people = []);
    people.length = 0;
    if (!this.pose) people.push(lp);
    for (const o of ctx.others || []) if (o) people.push(toLocal(o.x, o.z));
    for (const d of this.doors) this._autoDoor(d, people, dt);
    this._autoSlide(people, dt);
    this._updateGarage(dt, lp, ctx);
    if (this.tv.on && near) { this.tv.t += dt; if (this.tv.t > 0.14) { this.tv.t = 0; this._drawTV(); } }
    if (this.poolTex && near) { this.poolTex.offset.x = (this.time * 0.025) % 1; this.poolTex.offset.y = Math.sin(this.time * 0.35) * 0.04; }
    if (this.lights && near) this._requestLights(lp, night);
    // controle: D-pad esquerda/direita muda o canal sentado no sofá
    if (this.pose && this.pose.kind === 'sofa' && this.input && this.input.getGamepad) {
      const pad = this.input.getGamepad();
      const l = !!(pad && pad.buttons[14] && pad.buttons[14].pressed), r = !!(pad && pad.buttons[15] && pad.buttons[15].pressed);
      if (l && !this._padL) this.channel(-1);
      if (r && !this._padR) this.channel(1);
      this._padL = l; this._padR = r;
    }
  }

  _autoDoor(d, people, dt) {
    let close = false;
    for (const p of people) if (Math.abs(p.x - d.cx) < d.autoR && Math.abs(p.z - d.cz) < d.autoR) { close = true; break; }
    if (close) { d.open = true; d.far = 0; } else if (d.open) { d.far += dt; if (d.far > 1.4) d.open = false; }
    const tgt = d.open ? 1 : 0;
    if (d.t !== tgt) {
      d.t = clamp(d.t + Math.sign(tgt - d.t) * dt * 2.4, 0, 1);
      d.g.rotation.y = d.beta + d.theta * ease(d.t);
    }
    if (d.body) {
      if (d.t > 0.02 && d.bodyIn) { d.body.position.y = -9999; d.bodyIn = false; d.body.aabbNeedsUpdate = true; }
      else if (d.t <= 0 && !d.bodyIn) { d.body.position.y = d.floor + 1.08; d.bodyIn = true; d.body.aabbNeedsUpdate = true; }
    }
  }

  _autoSlide(people, dt) {
    const S = this.slide;
    let close = false;
    for (const p of people) if (Math.abs(p.x - S.cx) < 2.3 && Math.abs(p.z - S.cz) < 1.7) { close = true; break; }
    if (close) { S.open = true; S.far = 0; } else if (S.open) { S.far += dt; if (S.far > 1.4) S.open = false; }
    const tgt = S.open ? 1 : 0;
    if (S.t !== tgt) {
      S.t = clamp(S.t + Math.sign(tgt - S.t) * dt * 1.8, 0, 1);
      const e = ease(S.t);
      for (const pn of S.panels) pn.g.position.x = pn.x0 + (pn.x1 - pn.x0) * e;
    }
    if (S.body) {
      if (S.t > 0.02 && S.bodyIn) { S.body.position.y = -9999; S.bodyIn = false; S.body.aabbNeedsUpdate = true; }
      else if (S.t <= 0 && !S.bodyIn) { S.body.position.y = this.FY + 1.15; S.bodyIn = true; S.body.aabbNeedsUpdate = true; }
    }
  }

  _updateGarage(dt, lp, ctx) {
    const G = this.gdoor;
    const v = ctx.vehicle || null;
    const vl = v ? toLocal(v.x, v.z) : null;
    // chegando de carro: o portão abre sozinho (como no GTA)
    if (vl && !G.open && vl.x > 6.6 && vl.x < 13 && vl.z > 2 && vl.z < 19) { G.open = true; G.auto = true; G.far = 0; }
    const meNear = (lp.x > 4 && lp.x < 15.5 && lp.z > -2 && lp.z < 15) || (vl && vl.x > 4 && vl.x < 15.5 && vl.z > -2 && vl.z < 19);
    // algum veículo parado no vão do portão: não fecha em cima dele
    let blocked = false;
    for (const o of ctx.vehicles || []) {
      if (!o.active) continue;
      const q = toLocal(o.x, o.z);
      if (q.x > 6.8 && q.x < 12.8 && q.z > 3.6 && q.z < 9) { blocked = true; break; }
    }
    if (G.open && !meNear && !blocked) { G.far += dt; if (G.far > (G.auto ? 4 : 30)) { G.open = false; G.auto = false; G.far = 0; } }
    else G.far = 0;
    const tgt = G.open ? 1 : 0;
    if (G.t !== tgt) {
      G.t = clamp(G.t + Math.sign(tgt - G.t) * dt * 0.55, 0, 1);
      const sy = 1 - 0.93 * ease(G.t);
      G.mesh.scale.y = sy;
      G.mesh.position.y = this.GY + 2.45 - (2.45 * sy) / 2;
    }
    if (G.body) {
      if (G.t > 0.55 && G.bodyIn) { G.body.position.y = -9999; G.bodyIn = false; G.body.aabbNeedsUpdate = true; this._obsChanged(); }
      else if (G.t <= 0 && !G.bodyIn) { G.body.position.y = this.GY + 1.225; G.bodyIn = true; G.body.aabbNeedsUpdate = true; this._obsChanged(); }
    }
  }

  _obsChanged() { if (this.onObstaclesChanged) this.onObstaclesChanged(); }

  _requestLights(lp, night) {
    const inside = lp.x > -11 && lp.x < 12.6 && lp.z > -6 && lp.z < 6.4;
    if (!inside && night < 0.3) return;
    if (!this._lightPts) {
      this._lightPts = ROOM_LIGHTS.map(([n, x, h, z]) => {
        const w = toWorld(x, z);
        return { n, lx: x, lz: z, p: [w.x, (n === 'garagem' ? this.GY : this.FY) + h, w.z], d: 0 };
      });
      this._lightSorted = this._lightPts.slice();
    }
    let pts;
    if (inside) {
      for (const L of this._lightPts) L.d = Math.hypot(L.lx - lp.x, L.lz - lp.z);
      this._lightSorted.sort((a, b) => a.d - b.d);
      pts = [this._lightSorted[0].p, this._lightSorted[1].p];
      this.lights.request(pts, 9 + night * 14);
    } else {
      pts = [this._lightPts[0].p, this._lightPts[3].p];   // sala e quarto: janelas acesas à noite
      this.lights.request(pts, 10 * night);
    }
  }
}

// ============================================================================ apoio
function rng(seed) {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PAINT_FALLBACK = { sunset: 0xd4418e, abstract: 0x2a6fb5, still: 0x8b6a4e, portrait: 0xc06c84, beach: 0x48cae4, castle: 0x1d3557, dragon: 0x7a1d1d };

/** Quadros pintados em canvas (sem canvas, cor lisa). */
function paintingTexture(kind, aspect) {
  const W = 256, H = Math.max(64, Math.round(256 / aspect));
  return canvasTexture(W, H, (c, w, h) => {
    const lin = (x0, y0, x1, y1, stops) => { const g = c.createLinearGradient(x0, y0, x1, y1); for (const [t, col] of stops) g.addColorStop(t, col); return g; };
    const circle = (x, y, r, col) => { c.fillStyle = col; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); };
    if (kind === 'sunset') {
      c.fillStyle = lin(0, 0, 0, h * 0.62, [[0, '#2b1055'], [0.55, '#d4418e'], [1, '#ffb347']]); c.fillRect(0, 0, w, h * 0.62);
      circle(w * 0.62, h * 0.6, h * 0.15, '#ffe29a');
      c.fillStyle = lin(0, h * 0.62, 0, h, [[0, '#1d3557'], [1, '#0b132b']]); c.fillRect(0, h * 0.62, w, h);
      c.strokeStyle = 'rgba(255,214,150,0.6)'; c.lineWidth = 2;
      for (let i = 0; i < 7; i++) { const y = h * 0.66 + i * 7; c.beginPath(); c.moveTo(w * 0.62 - 40 + i * 5, y); c.lineTo(w * 0.62 + 40 - i * 5, y); c.stroke(); }
      c.fillStyle = '#1a0b2e';
      c.beginPath(); c.moveTo(w * 0.18, h * 0.32); c.quadraticCurveTo(w * 0.27, h * 0.2, w * 0.36, h * 0.3); c.quadraticCurveTo(w * 0.29, h * 0.31, w * 0.31, h * 0.37); c.quadraticCurveTo(w * 0.25, h * 0.32, w * 0.18, h * 0.32); c.fill();
      c.beginPath(); c.moveTo(w * 0.26, h * 0.29); c.lineTo(w * 0.17, h * 0.15); c.lineTo(w * 0.31, h * 0.26); c.fill();
    } else if (kind === 'abstract') {
      c.fillStyle = '#f3ead8'; c.fillRect(0, 0, w, h);
      const cols = ['#e63946', '#1d3557', '#f4a261', '#2a9d8f', '#ffd166', '#8338ec'];
      for (let i = 0; i < 9; i++) circle((0.15 + ((i * 37) % 70) / 100) * w, (0.1 + ((i * 53) % 80) / 100) * h, 12 + ((i * 17) % 30), cols[i % cols.length]);
      c.strokeStyle = '#111'; c.lineWidth = 4;
      for (let i = 0; i < 4; i++) { c.beginPath(); c.moveTo(0, h * (0.2 + i * 0.2)); c.lineTo(w, h * (0.35 + i * 0.15)); c.stroke(); }
    } else if (kind === 'still') {
      c.fillStyle = lin(0, 0, 0, h, [[0, '#3b2f2a'], [1, '#1c1512']]); c.fillRect(0, 0, w, h);
      c.fillStyle = '#6b4b33'; c.fillRect(0, h * 0.72, w, h * 0.28);
      c.fillStyle = '#d9d4ca'; c.beginPath(); c.ellipse(w * 0.5, h * 0.72, w * 0.28, h * 0.1, 0, 0, Math.PI); c.fill();
      circle(w * 0.4, h * 0.6, h * 0.11, '#c1121f'); circle(w * 0.55, h * 0.58, h * 0.12, '#f4a261'); circle(w * 0.62, h * 0.66, h * 0.08, '#7ac74f'); circle(w * 0.47, h * 0.66, h * 0.07, '#ffd166');
    } else if (kind === 'portrait') {
      c.fillStyle = lin(0, 0, 0, h, [[0, '#ffd6e0'], [1, '#f7a1b8']]); c.fillRect(0, 0, w, h);
      for (const [x, skin, hair, shirt] of [[0.36, '#f1c27d', '#3b2314', '#c06c84'], [0.64, '#e0ac69', '#1b1b1b', '#1d6fb8']]) {
        c.fillStyle = shirt; c.beginPath(); c.ellipse(w * x, h * 0.86, w * 0.17, h * 0.2, 0, 0, Math.PI * 2); c.fill();
        circle(w * x, h * 0.5, w * 0.11, skin);
        c.fillStyle = hair; c.beginPath(); c.arc(w * x, h * 0.47, w * 0.115, Math.PI, 0); c.fill();
      }
      c.fillStyle = '#e63946'; c.font = `bold ${Math.round(h * 0.16)}px sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('♥', w * 0.5, h * 0.22);
      c.fillStyle = '#5b2a46'; c.font = `bold ${Math.round(h * 0.07)}px Georgia, serif`;
      c.fillText('Y & G', w * 0.5, h * 0.08);
    } else if (kind === 'beach') {
      c.fillStyle = lin(0, 0, 0, h * 0.55, [[0, '#4cc9f0'], [1, '#bde0fe']]); c.fillRect(0, 0, w, h * 0.55);
      c.fillStyle = '#0077b6'; c.fillRect(0, h * 0.55, w, h * 0.2);
      c.fillStyle = '#f1dca7'; c.fillRect(0, h * 0.75, w, h * 0.25);
      c.strokeStyle = '#ffffff'; c.lineWidth = 2; c.beginPath(); c.arc(w * 0.78, h * 0.42, h * 0.26, 0, Math.PI * 2); c.stroke();
      for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; c.beginPath(); c.moveTo(w * 0.78, h * 0.42); c.lineTo(w * 0.78 + Math.cos(a) * h * 0.26, h * 0.42 + Math.sin(a) * h * 0.26); c.stroke(); }
      for (const x of [0.12, 0.3]) {
        c.strokeStyle = '#6b4b33'; c.lineWidth = 5; c.beginPath(); c.moveTo(w * x, h * 0.85); c.quadraticCurveTo(w * (x + 0.02), h * 0.5, w * (x + 0.05), h * 0.32); c.stroke();
        c.fillStyle = '#2d6a4f';
        for (let k = 0; k < 5; k++) { c.beginPath(); c.ellipse(w * (x + 0.05) + Math.cos(k * 1.3) * 18, h * 0.32 + Math.sin(k * 1.3) * 6, 22, 6, k * 1.3, 0, Math.PI * 2); c.fill(); }
      }
    } else if (kind === 'castle') {
      c.fillStyle = lin(0, 0, 0, h, [[0, '#0b132b'], [1, '#3a506b']]); c.fillRect(0, 0, w, h);
      for (let i = 0; i < 40; i++) { c.fillStyle = 'rgba(255,255,255,0.8)'; c.fillRect((i * 97) % w, (i * 41) % (h * 0.6), 1.5, 1.5); }
      circle(w * 0.8, h * 0.22, h * 0.1, '#fdf0d5');
      c.fillStyle = '#111827';
      c.fillRect(w * 0.25, h * 0.45, w * 0.5, h * 0.55);
      for (const [x, tw, th] of [[0.22, 0.1, 0.4], [0.68, 0.1, 0.4], [0.45, 0.12, 0.55]]) {
        c.fillRect(w * x, h * (1 - th - 0.15), w * tw, h * th);
        c.beginPath(); c.moveTo(w * x - 4, h * (1 - th - 0.15)); c.lineTo(w * (x + tw / 2), h * (1 - th - 0.3)); c.lineTo(w * (x + tw) + 4, h * (1 - th - 0.15)); c.fill();
      }
      c.fillStyle = '#ffd166';
      for (let i = 0; i < 6; i++) c.fillRect(w * (0.3 + (i % 3) * 0.15), h * (0.6 + Math.floor(i / 3) * 0.12), 4, 6);
    } else {
      c.fillStyle = lin(0, 0, 0, h, [[0, '#7a1d1d'], [1, '#2b0b0b']]); c.fillRect(0, 0, w, h);
      c.strokeStyle = '#f4a261'; c.lineWidth = 6; c.lineCap = 'round';
      c.beginPath(); c.moveTo(w * 0.2, h * 0.8); c.bezierCurveTo(w * 0.1, h * 0.4, w * 0.9, h * 0.5, w * 0.6, h * 0.2); c.stroke();
      c.fillStyle = '#f4a261'; c.beginPath(); c.moveTo(w * 0.6, h * 0.2); c.lineTo(w * 0.78, h * 0.12); c.lineTo(w * 0.66, h * 0.28); c.fill();
      c.fillStyle = '#ffd166'; c.beginPath(); c.moveTo(w * 0.45, h * 0.45); c.lineTo(w * 0.85, h * 0.32); c.lineTo(w * 0.55, h * 0.6); c.fill();
      c.fillStyle = 'rgba(255,200,120,0.9)'; c.font = `bold ${Math.round(h * 0.07)}px Georgia, serif`; c.textAlign = 'center';
      c.fillText('DRACÔNIA', w * 0.5, h * 0.93);
    }
  });
}

/** Um quadro de cada canal da TV (desenhado ~7x por segundo). */
function drawChannel(c, w, h, ch, t) {
  c.textAlign = 'left'; c.textBaseline = 'middle';
  if (ch === 0) {
    const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#0b2545'); g.addColorStop(1, '#13315c');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = '#e63946'; c.fillRect(10, 10, 46, 20); c.fillStyle = '#fff'; c.font = 'bold 14px sans-serif'; c.fillText('NDN', 15, 21);
    c.fillStyle = '#f1c27d'; c.beginPath(); c.arc(70, 64, 16, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#1b1b1b'; c.beginPath(); c.arc(70, 58, 16, Math.PI, 0); c.fill();
    c.fillStyle = '#2b2d42'; c.fillRect(48, 82, 44, 40);
    c.fillStyle = 'rgba(255,255,255,0.12)'; c.fillRect(118, 34, 128, 70);
    c.fillStyle = '#ffd166'; c.fillRect(126, 44, 112, 50 * (0.6 + 0.4 * Math.sin(t * 0.7)));
    c.fillStyle = '#c1121f'; c.fillRect(0, 112, w, 32);
    c.fillStyle = '#fff'; c.font = 'bold 13px sans-serif';
    const msg = NEWS.join('   •   ');
    const x = w - ((t * 45) % (msg.length * 7.2 + w));
    c.fillText(msg, x, 128);
  } else if (ch === 1) {
    c.fillStyle = '#8ecae6'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#90be6d'; c.beginPath(); c.ellipse(60, h, 120, 50, 0, 0, Math.PI * 2); c.fill(); c.beginPath(); c.ellipse(210, h + 10, 110, 55, 0, 0, Math.PI * 2); c.fill();
    const bx = 128 + Math.sin(t * 1.6) * 60, by = 80 - Math.abs(Math.sin(t * 3.2)) * 30;
    c.fillStyle = '#52b788'; c.beginPath(); c.arc(bx, by, 22, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#fff'; c.beginPath(); c.arc(bx + 7, by - 6, 7, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#111'; c.beginPath(); c.arc(bx + 9, by - 6, 3, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#ffb703'; c.beginPath(); c.moveTo(bx - 10, by - 20); c.lineTo(bx - 4, by - 32); c.lineTo(bx + 2, by - 20); c.fill();
    c.fillStyle = '#ffd166'; for (let i = 0; i < 5; i++) { const sx = (i * 61 + t * 20) % w; c.fillRect(sx, 20 + (i % 2) * 14, 4, 4); }
  } else if (ch === 2) {
    c.fillStyle = '#240046'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 16; i++) {
      const v = 0.25 + 0.75 * Math.abs(Math.sin(t * (2 + (i % 5) * 0.7) + i * 1.3));
      const hh = v * 80;
      c.fillStyle = `hsl(${(i * 18 + t * 40) % 360},90%,60%)`;
      c.fillRect(12 + i * 15, 118 - hh, 11, hh);
    }
    c.fillStyle = '#fff'; c.font = 'bold 15px sans-serif'; c.fillText('Rádio Dracônia FM 98,7', 14, 18);
    c.font = '11px sans-serif'; c.fillStyle = '#e0aaff'; c.fillText('♪ tocando agora: Noites de Neon', 14, 134);
  } else if (ch === 3) {
    const g = c.createLinearGradient(0, 0, 0, h * 0.6); g.addColorStop(0, '#ff7b00'); g.addColorStop(1, '#ffd000');
    c.fillStyle = g; c.fillRect(0, 0, w, h * 0.6);
    c.fillStyle = '#fff3b0'; c.beginPath(); c.arc(w * 0.5, h * 0.58, 26, Math.PI, 0); c.fill();
    c.fillStyle = '#023e8a'; c.fillRect(0, h * 0.6, w, h * 0.4);
    c.strokeStyle = 'rgba(255,255,255,0.45)'; c.lineWidth = 2;
    for (let i = 0; i < 5; i++) { c.beginPath(); for (let x = 0; x <= w; x += 8) c.lineTo(x, h * 0.66 + i * 9 + Math.sin(x * 0.06 + t * 2 + i) * 2); c.stroke(); }
    c.strokeStyle = '#222'; c.lineWidth = 2;
    for (let i = 0; i < 3; i++) { const bx = (t * 18 + i * 70) % (w + 40) - 20, by = 30 + i * 12; c.beginPath(); c.moveTo(bx - 6, by - 3); c.lineTo(bx, by); c.lineTo(bx + 6, by - 3); c.stroke(); }
  } else {
    for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? '#2d6a4f' : '#40916c'; c.fillRect((i * w) / 8, 0, w / 8 + 1, h); }
    c.strokeStyle = '#fff'; c.lineWidth = 2; c.strokeRect(10, 10, w - 20, h - 20);
    c.beginPath(); c.moveTo(w / 2, 10); c.lineTo(w / 2, h - 10); c.stroke(); c.beginPath(); c.arc(w / 2, h / 2, 20, 0, Math.PI * 2); c.stroke();
    const bx = w / 2 + Math.sin(t * 0.9) * 90, by = h / 2 + Math.sin(t * 1.7) * 40;
    for (let i = 0; i < 6; i++) { c.fillStyle = i < 3 ? '#e63946' : '#ffd166'; c.beginPath(); c.arc(bx + Math.sin(t + i * 2) * 40 + (i < 3 ? -20 : 20), by + Math.cos(t * 1.3 + i) * 25, 4, 0, Math.PI * 2); c.fill(); }
    c.fillStyle = '#fff'; c.beginPath(); c.arc(bx, by, 3, 0, Math.PI * 2); c.fill();
    c.fillStyle = 'rgba(0,0,0,0.6)'; c.fillRect(w - 98, 14, 84, 18);
    c.fillStyle = '#fff'; c.font = 'bold 11px monospace'; c.fillText('DRA 2 x 1 CIN', w - 94, 23);
  }
}

export { paintingTexture, drawChannel, TV_CHANNELS };
export { SOFA_SPEC };
