import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { Batch, kitMaterials, canvasTexture } from './ShopKit.js';
import { HumanoidCrowd, poseFor, randomAppearance } from './Humanoid.js';
import { Health } from '../core/Combat.js';

// =============================================================================
// Beach — Praia de Nova Dracônia (orla sul, ao lado das docas), no estilo de Vespucci/Del
// Perro (GTA V) com um toque carioca:
//  • calçadão com as ondas pretas e brancas de Copacabana, postes, bancos, duchas e lixeiras;
//  • coqueiros que balançam com o vento, quiosques com mesas e guarda-sóis, postos de
//    salva-vidas coloridos (dá para subir a rampa), quadra de vôlei com jogo rolando;
//  • guarda-sóis listrados, cadeiras, cangas, isopores e castelinhos de areia;
//  • píer com rampa, quiosque de lembranças, pescadores e a RODA-GIGANTE (anda nela: E);
//  • barcos e jet ski no mar, boias, gaivotas, som das ondas;
//  • banhistas: tomando sol, sentados, conversando, andando na beira d'água, jogando vôlei.
//    Fogem de tiros e podem ser atingidos (DamageSystem);
//  • base Salva-Mar com o heliponto (o helicóptero nasce ali — src/world/vehicles).
// Tudo estático vira poucas malhas (ShopKit.Batch). Nada é criado ou destruído depois.
// =============================================================================

export const BEACH = {
  x0: -338, x1: -14,
  walkZ0: 358.2, walkZ1: 364.4,
  pier: { x: -150, w: 10, z0: 364.4, zFlat: 380, z1: 470, top: 2.2 },
  wheel: { x: -150, z: 452, r: 13, hubY: 17.7, speed: 0.085 },
  helipad: { x: -36, z: 374, size: 15 },
  hq: { x: -62, z: 371, w: 9, d: 6 },
};

const rng = (seed) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
const UP = new THREE.Vector3(0, 1, 0);
/** Pose na cabine da roda-gigante: quadril sobre o banco (topo a 0,42 m), pés no piso, mãos nas coxas. */
export const RIDE_SPEC = { kind: 'chair', seat: [0, 0.55, -0.36], hands: [[0.2, 0.64, -0.04], [-0.2, 0.64, -0.04]], feet: [[0.14, 0.08, 0.18], [-0.14, 0.08, 0.18]] };
/** Rodada 12: dois no mesmo banco. dx = deslocamento lateral (jogador -0,36, parceiro(a) +0,36). */
export const RIDE_SIDE = 0.36;
export function rideSpec(dx = 0) {
  const sh = (a) => [a[0] + dx, a[1], a[2]];
  return { kind: 'chair', seat: sh(RIDE_SPEC.seat), hands: RIDE_SPEC.hands.map(sh), feet: RIDE_SPEC.feet.map(sh) };
}

/** Geometria de um cilindro entre dois pontos (troncos, cordas, postes inclinados). */
function segment(a, b, r0, r1 = r0, seg = 7) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
  const len = Math.max(0.01, A.distanceTo(B));
  const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1);
  _q.setFromUnitVectors(UP, B.clone().sub(A).normalize());
  return g.applyMatrix4(_m.compose(A.add(B).multiplyScalar(0.5), _q, _s));
}

/**
 * Coqueiro procedural (tronco curvo em anéis + folhas em "V" + cocos) em dois lotes:
 * trunkBatch (material do tronco) e leafBatch (folhas, que balançam no shader).
 */
export function buildPalm(trunkBatch, leafBatch, mats, x, y, z, { height = 8.5, lean = 1.4, dir = 0, seed = 1 } = {}) {
  const r = rng(seed * 7919 + 17);
  const dx = Math.sin(dir), dz = Math.cos(dir);
  const top = [x + dx * lean, y + height, z + dz * lean];
  const ctrl = [x + dx * lean * 0.15, y + height * 0.55, z + dz * lean * 0.15];
  const P = (t) => [0, 1, 2].map((k) => (1 - t) * (1 - t) * [x, y, z][k] + 2 * (1 - t) * t * ctrl[k] + t * t * top[k]);
  const N = 8;
  for (let i = 0; i < N; i++) {
    const t0 = i / N, t1 = (i + 1) / N;
    trunkBatch.add('tronco', mats.trunk, segment(P(t0), P(t1), 0.25 - 0.08 * t0, 0.25 - 0.08 * t1), {}, i % 2 ? 0x8a6b4c : 0x75593f);
  }
  // cocos
  for (let k = 0; k < 4; k++) {
    const a = k * 1.6 + r();
    trunkBatch.add('tronco', mats.trunk, new THREE.SphereGeometry(0.15, 7, 5), { x: top[0] + Math.cos(a) * 0.22, y: top[1] - 0.35, z: top[2] + Math.sin(a) * 0.22 }, 0x6b4a1f);
  }
  // folhas
  const nF = 9;
  for (let f = 0; f < nF; f++) {
    const a = (f / nF) * Math.PI * 2 + r() * 0.4;
    const L = 3.3 + r() * 1.1;
    const ux = Math.cos(a), uz = Math.sin(a), sx = -uz, sz = ux;
    const pos = [];
    const SEG = 7;
    const pt = (t) => [top[0] + ux * L * t, top[1] + 0.5 * t - 2.1 * t * t, top[2] + uz * L * t];
    for (let s = 0; s < SEG; s++) {
      const ta = s / SEG, tb = (s + 1) / SEG;
      const wa = 0.62 * Math.pow(Math.sin(Math.PI * Math.min(0.98, ta + 0.04)), 0.7), wb = 0.62 * Math.pow(Math.sin(Math.PI * Math.min(0.98, tb + 0.04)), 0.7);
      const A = pt(ta), B = pt(tb);
      for (const side of [1, -1]) {
        const Aw = [A[0] + sx * wa * side, A[1] - 0.16 * wa, A[2] + sz * wa * side];
        const Bw = [B[0] + sx * wb * side, B[1] - 0.16 * wb, B[2] + sz * wb * side];
        pos.push(...A, ...Bw, ...B, ...A, ...Aw, ...Bw);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    leafBatch.add('folhas', mats.leaves, g, {}, [0x3d7a2c, 0x4f8c36, 0x5f9a3e][f % 3]);
  }
  return { top, base: [x, y, z] };
}

/** Materiais dos coqueiros (as folhas balançam: uTime no shader). */
export function palmMaterials() {
  const uniforms = { uTime: { value: 0 } };
  const leaves = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide });
  leaves.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uniforms.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float pSw = smoothstep(5.0, 10.0, position.y);
        transformed.x += sin(uTime * 1.25 + position.x * 0.21 + position.z * 0.13) * 0.16 * pSw;
        transformed.z += cos(uTime * 1.05 + position.z * 0.19) * 0.11 * pSw;`);
  };
  leaves.customProgramCacheKey = () => 'palma_folhas_v1';
  return { trunk: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }), leaves, uniforms };
}

export class Beach {
  constructor({ scene, physics = null, city = null, player = null, seat = null, onMoney = null } = {}) {
    this.scene = scene;
    this.physics = physics;
    this.city = city;
    this.player = player;
    this.seat = seat;
    this.onMoney = onMoney;
    this.group = new THREE.Group();
    this.group.name = 'Praia';
    this.H = (x, z) => (city ? city.getTerrainHeight(x, z) : 0);
    this.shoreZ = city ? city.getShorelineSize() / 2 : 396.5;
    this.rand = rng(20240611);
    this.time = 0;
    this.wheelAngle = 0;
    this.ride = null;
    this.bodies = [];
    this._reserved = [];
    this.stats = { pieces: 0, meshes: 0 };
    this._build();
    if (scene) scene.add(this.group);
  }

  // ------------------------------------------------------------ utilidades
  _reserve(x0, z0, x1, z1) { this._reserved.push([x0, z0, x1, z1]); }
  _free(x, z, r) { return !this._reserved.some(([a, b, c, d]) => x > a - r && x < c + r && z > b - r && z < d + r); }

  _body(sx, sy, sz, x, y, z, ry = 0, rx = 0) {
    if (!this.physics || !this.physics.world) return null;
    const body = new CANNON.Body({ mass: 0, material: this.physics.defaultMaterial });
    body.addShape(new CANNON.Box(new CANNON.Vec3(sx / 2, sy / 2, sz / 2)));
    body.position.set(x, y, z);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, 0, 'YXZ'));
    body.quaternion.set(q.x, q.y, q.z, q.w);
    this.physics.world.addBody(body);
    this.bodies.push(body);
    return body;
  }

  // ================================================================ construção
  _build() {
    const B = BEACH, H = this.H, r = this.rand;
    const M = kitMaterials();
    this.mats = M;
    this.nightMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, emissive: 0xffe0a6, emissiveIntensity: 0 });
    const b = new Batch();
    this.batch = b;
    const box = (key, col, x, y, z, sx, sy, sz, ry = 0, rx = 0, rz = 0) => b.add(key, M[key] || this.nightMat, new THREE.BoxGeometry(sx, sy, sz), { x, y, z, ry, rx, rz }, col);
    const cyl = (key, col, x, y, z, r0, r1, h, seg = 10) => b.add(key, M[key], new THREE.CylinderGeometry(r0, r1, h, seg), { x, y, z }, col);
    const lamp = (x, y, z, s = 0.22, col = 0xfff1d0) => b.add('noite', this.nightMat, new THREE.SphereGeometry(s, 10, 8), { x, y, z }, col);
    this._box = box; this._cyl = cyl;

    // ---- calçadão de Copacabana (ondas pretas e brancas)
    const waveTex = canvasTexture(256, 256, (c, w, h) => {
      c.fillStyle = '#f2efe8'; c.fillRect(0, 0, w, h);
      c.strokeStyle = '#1b1b1b'; c.lineWidth = 30; c.lineCap = 'butt';
      for (const y0 of [64, 192]) {
        c.beginPath();
        for (let x = -10; x <= w + 10; x += 4) c.lineTo(x, y0 + Math.sin((x / w) * Math.PI * 2) * 34);
        c.stroke();
      }
    }, { repeat: [Math.round((B.x1 - B.x0) / 3.4), 1.8] });
    const walk = new THREE.Mesh(new THREE.PlaneGeometry(B.x1 - B.x0, B.walkZ1 - B.walkZ0),
      new THREE.MeshStandardMaterial({ map: waveTex, color: waveTex ? 0xffffff : 0xd9d4c8, roughness: 0.85 }));
    walk.rotation.x = -Math.PI / 2;
    walk.position.set((B.x0 + B.x1) / 2, H((B.x0 + B.x1) / 2, 361) + 0.025, (B.walkZ0 + B.walkZ1) / 2);
    walk.receiveShadow = true;
    walk.name = 'Calcadao';
    this.group.add(walk);
    // meio-fio entre o calçadão e a areia
    box('paint', 0xc9c4b8, (B.x0 + B.x1) / 2, 0.06, B.walkZ1 + 0.12, B.x1 - B.x0, 0.14, 0.24);

    // ---- reservas (nada de guarda-sol em cima de quiosque, píer, posto, quadra...)
    const pier = B.pier, wheel = B.wheel;
    this._reserve(pier.x - pier.w / 2 - 1.5, B.walkZ1, pier.x + pier.w / 2 + 1.5, 520);
    this._reserve(B.hq.x - B.hq.w / 2 - 1.5, 365, B.hq.x + B.hq.w / 2 + 1.5, B.hq.z + B.hq.d / 2 + 2);
    this._reserve(B.helipad.x - 9, 365, B.helipad.x + 9, B.helipad.z + 9);
    this._reserve(-272, 371, -252, 383);                // vôlei
    this._reserve(-347, 364, -330, 420);                 // pedras (oeste)
    this._reserve(-20, 364, 0, 420);                     // quebra-mar (docas)

    // ---- calçadão: postes, bancos, lixeiras, duchas
    for (let x = B.x0 + 8; x < B.x1 - 4; x += 20) {
      if (Math.abs(x - pier.x) < 8) continue;
      cyl('metal', 0x2d3136, x, 1.9, B.walkZ0 + 0.5, 0.06, 0.09, 3.8, 8);
      box('metal', 0x2d3136, x, 3.75, B.walkZ0 + 0.85, 0.08, 0.08, 0.8);
      lamp(x, 3.6, B.walkZ0 + 1.25, 0.24);
      if ((x / 20) % 2 < 1) {
        // banco de frente para o mar
        box('wood', 0x8b6a4e, x + 6, 0.45, B.walkZ1 - 0.9, 2.2, 0.08, 0.5);
        box('wood', 0x8b6a4e, x + 6, 0.8, B.walkZ1 - 1.15, 2.2, 0.45, 0.06, 0, -0.15);
        for (const ox of [-0.9, 0.9]) box('metal', 0x2d3136, x + 6 + ox, 0.22, B.walkZ1 - 0.95, 0.08, 0.44, 0.5);
        this._body(2.2, 0.9, 0.7, x + 6, 0.45, B.walkZ1 - 0.95);
      } else {
        cyl('paint', 0x2f7d44, x + 6, 0.45, B.walkZ1 - 0.6, 0.28, 0.24, 0.9, 10);    // lixeira
        cyl('metal', 0x9aa0a6, x + 6, 1.15, B.walkZ1 + 0.9, 0.05, 0.05, 2.3, 6);      // ducha
        box('metal', 0x9aa0a6, x + 6, 2.3, B.walkZ1 + 1.2, 0.08, 0.08, 0.6);
        cyl('metal', 0xb8bec4, x + 6, 2.25, B.walkZ1 + 1.48, 0.1, 0.06, 0.08, 10);
        box('metal', 0x6f757b, x + 6, 0.03, B.walkZ1 + 1.4, 1.1, 0.05, 1.1);
      }
    }

    // ---- coqueiros
    this.palmMats = palmMaterials();
    const trunks = new Batch(), leaves = new Batch();
    const palmAt = (x, z, k) => {
      buildPalm(trunks, leaves, this.palmMats, x, H(x, z), z, { height: 7.5 + r() * 3, lean: 0.6 + r() * 1.6, dir: Math.PI + (r() - 0.5) * 1.6, seed: k });
      if (this.physics && this.physics.addStaticCylinder) this.bodies.push(this.physics.addStaticCylinder(0.26, 3, new THREE.Vector3(x, H(x, z) + 1.5, z)));
      this._reserve(x - 0.6, z - 0.6, x + 0.6, z + 0.6);
    };
    let pk = 0;
    for (let x = B.x0 + 5; x < B.x1 - 6; x += 11 + r() * 4) {
      const z = 367.4 + r() * 2.2;
      if (this._free(x, z, 2.5)) palmAt(x, z, pk++);
    }
    // ---- quiosques
    const kiosks = [[-296, 'ÁGUA DE COCO', 0x2f8f6a], [-205, 'QUIOSQUE DO DRAGÃO', 0xd4572a], [-96, 'BAR DA ORLA', 0x2a6fb5]];
    this.kiosks = [];
    for (const [kx, name, col] of kiosks) this._kiosk(kx, 369.2, name, col, trunks, leaves, () => pk++);
    // ---- postos de salva-vidas
    const towerCols = [0x2bb3a8, 0xf2c94c, 0xf27aa5, 0xf2994a];
    [-318, -246, -182, -110].forEach((tx, i) => this._tower(tx, this.shoreZ - 13, towerCols[i % 4], i + 2));
    // ---- quadra de vôlei
    this._volleyCourt(-262, 377);
    // ---- base Salva-Mar + heliponto
    this._salvaMar();
    // ---- píer com a roda-gigante
    this._pier();
    // ---- pedras (oeste e quebra-mar das docas)
    for (let i = 0; i < 26; i++) {
      const west = i < 12;
      const x = west ? -344 + r() * 12 : -16 + r() * 9;
      const z = west ? 366 + r() * 30 : 366 + (i - 12) * 3.4 + r() * 2;
      const s = 0.9 + r() * 1.8;
      b.add('paint', M.paint, new THREE.IcosahedronGeometry(1, 0), { x, y: H(x, z) + s * 0.25, z, rx: r() * 3, ry: r() * 3, sx: s * 1.3, sy: s * 0.8, sz: s }, [0x6e6a64, 0x7c776f, 0x5f5b56][i % 3]);
      if (s > 1.4) this._body(s * 1.6, s * 1.2, s * 1.6, x, H(x, z) + s * 0.3, z);
    }
    // ---- guarda-sóis, cadeiras, cangas, isopores
    this.spots = { lie: [], sit: [] };
    const umbCols = [[0xe63946, 0xffffff], [0x1d6fb8, 0xffffff], [0xf4a261, 0x2a9d8f], [0xffd166, 0xef476f], [0x06d6a0, 0xffffff], [0x8338ec, 0xffbe0b]];
    let placed = 0;
    for (let tries = 0; tries < 900 && placed < 42; tries++) {
      const x = B.x0 + 10 + r() * (B.x1 - B.x0 - 20), z = 372 + r() * (this.shoreZ - 377);
      if (!this._free(x, z, 3.2)) continue;
      this._umbrella(x, z, umbCols[placed % umbCols.length], placed);
      this._reserve(x - 1.8, z - 1.8, x + 1.8, z + 1.8);
      placed++;
    }
    // castelinhos de areia
    for (let i = 0; i < 5; i++) {
      const x = -320 + i * 62 + r() * 10, z = this.shoreZ - 4.5;
      if (!this._free(x, z, 1)) continue;
      const y = H(x, z);
      box('paint', 0xc9b27e, x, y + 0.15, z, 0.9, 0.3, 0.9);
      for (const [ox, oz] of [[-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35], [0.35, 0.35]]) b.add('paint', M.paint, new THREE.ConeGeometry(0.16, 0.42, 6), { x: x + ox, y: y + 0.45, z: z + oz }, 0xcdb582);
    }

    // monta as malhas
    const built = b.build(this.group, { noShadow: ['noite'] });
    const tm = trunks.build(this.group), lm = leaves.build(this.group);
    this.stats.pieces = b.count + trunks.count + leaves.count;
    this.stats.meshes = built.length + tm.length + lm.length;
    this.palmCount = pk;

    this._sea();
    this._crowd();
  }

  _kiosk(x, z, name, col, trunks, leaves, nextPalm) {
    const box = this._box, cyl = this._cyl, H = this.H, y = H(x, z), M = this.mats;
    this._reserve(x - 7, z - 3, x + 7, z + 9);
    box('wood', 0x9b7653, x, y + 0.1, z, 6.4, 0.2, 4.6);                           // deck
    box('paint', 0xf3ead8, x, y + 1.45, z - 1.4, 5.6, 2.5, 1.6);                     // cozinha
    box('wood', 0x6b4b33, x, y + 0.65, z + 0.4, 5.2, 1.1, 0.7);                      // balcão
    box('gloss', 0xe8e1d4, x, y + 1.23, z + 0.45, 5.4, 0.06, 0.85);
    for (let i = 0; i < 6; i++) box('gloss', [0xe63946, 0xffd166, 0x06d6a0, 0x118ab2][i % 4], x - 2 + i * 0.8, y + 2.1, z - 0.55, 0.12, 0.32, 0.12);
    box('glass', 0xffffff, x + 2.2, y + 1.0, z - 0.5, 0.9, 1.6, 0.6);                // geladeira de bebidas
    box('glow', 0xbfe6ff, x + 2.2, y + 1.0, z - 0.19, 0.8, 1.4, 0.02);
    // telhado de palha (pirâmide) + luzinhas
    this.batch.add('fabric', M.fabric, new THREE.ConeGeometry(4.6, 1.7, 4, 1), { x, y: y + 3.55, z: z - 0.2, ry: Math.PI / 4, sx: 1.05, sz: 0.85 }, 0xc9a86a);
    for (const ox of [-2.9, 2.9]) for (const oz of [-2.2, 1.7]) cyl('wood', 0x6b4b33, x + ox, y + 1.35, z + oz, 0.09, 0.11, 2.7, 8);
    for (let i = 0; i < 11; i++) this.batch.add('noite', this.nightMat, new THREE.SphereGeometry(0.07, 6, 5), { x: x - 2.9 + i * 0.58, y: y + 2.72 - Math.sin((i / 10) * Math.PI) * 0.15, z: z + 1.75 }, [0xffd27a, 0xff9ec7, 0x9ee7ff][i % 3]);
    // letreiro
    const tex = canvasTexture(512, 96, (c, w, h) => {
      c.fillStyle = '#' + col.toString(16).padStart(6, '0'); c.fillRect(0, 0, w, h);
      c.fillStyle = '#fff8e8'; c.font = 'bold 50px Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(name, w / 2, h / 2 + 2);
    });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 0.8), new THREE.MeshBasicMaterial({ map: tex, color: tex ? 0xffffff : col }));
    sign.position.set(x, y + 3.0, z + 1.8);
    this.group.add(sign);
    // mesinhas com guarda-sol na frente (lado do mar)
    for (let i = 0; i < 3; i++) {
      const tx = x - 3 + i * 3, tz = z + 5.2;
      cyl('metal', 0x3a3a3c, tx, y + 0.37, tz, 0.04, 0.04, 0.74, 6);
      cyl('gloss', 0xffffff, tx, y + 0.75, tz, 0.48, 0.48, 0.04, 14);
      for (const s of [-1, 1]) {
        this._box('paint', 0xffffff, tx + s * 0.75, y + 0.4, tz, 0.42, 0.06, 0.42);
        this._box('paint', 0xffffff, tx + s * 0.92, y + 0.68, tz, 0.06, 0.5, 0.42);
      }
      this._umbrellaCanopy(tx, y + 2.3, tz, [col, 0xffffff], 1.25);
      cyl('metal', 0xdddddd, tx, y + 1.3, tz, 0.025, 0.025, 2.0, 6);
    }
    this._body(6, 2.6, 2.6, x, y + 1.3, z - 0.9);
    this.kiosks.push({ x, z, name });
    // coqueiros do quiosque
    for (const [ox, oz] of [[-5.6, 1.5], [5.8, 2.4]]) {
      buildPalm(trunks, leaves, this.palmMats, x + ox, H(x + ox, z + oz), z + oz, { height: 8 + this.rand() * 2, lean: 1.2, dir: Math.PI + ox * 0.08, seed: 900 + nextPalm() });
      if (this.physics && this.physics.addStaticCylinder) this.bodies.push(this.physics.addStaticCylinder(0.26, 3, new THREE.Vector3(x + ox, H(x + ox, z + oz) + 1.5, z + oz)));
    }
  }

  _umbrellaCanopy(x, y, z, cols, radius = 1.35) {
    for (let k = 0; k < 8; k++) {
      this.batch.add('fabric', this.mats.fabric, new THREE.ConeGeometry(radius, 0.45, 2, 1, true, (k * Math.PI) / 4, Math.PI / 4), { x, y, z }, cols[k % 2]);
    }
  }

  _umbrella(x, z, cols, i) {
    const y = this.H(x, z), r = this.rand;
    const lean = (r() - 0.5) * 0.25;
    this.batch.add('metal', this.mats.metal, segment([x, y - 0.2, z], [x + lean, y + 2.25, z], 0.03), {}, 0xdddddd);
    this._umbrellaCanopy(x + lean, y + 2.35, z, cols);
    const yaw = r() * Math.PI * 2;
    const ox = Math.cos(yaw) * 1.1, oz = Math.sin(yaw) * 1.1;
    if (i % 3 !== 2) {
      // cadeira de praia (sentado) olhando para o mar
      const cx = x + ox, cz = z + oz;
      this._box('metal', 0xcfd3d6, cx, y + 0.17, cz, 0.6, 0.06, 0.55);
      this._box('fabric', cols[0], cx, y + 0.27, cz, 0.56, 0.05, 0.5);
      this._box('fabric', cols[0], cx, y + 0.55, cz - 0.3, 0.56, 0.55, 0.05, 0, -0.45);
      this.spots.sit.push({ x: cx, z: cz, y: y + 0.3, yaw: 0 });
    }
    // canga + banhista deitado
    const tx = x - ox * 1.3, tz = z - oz * 1.3 + 0.6;
    const towelYaw = r() * 0.6 - 0.3;
    this._box('fabric', [0xff6b6b, 0x4ecdc4, 0xffe66d, 0x9b5de5, 0xf15bb5][i % 5], tx, y + 0.015, tz, 0.95, 0.02, 1.9, towelYaw);
    if (i % 2 === 0) this.spots.lie.push({ x: tx, z: tz + 0.55 * Math.cos(towelYaw), y: y + 0.02, yaw: towelYaw + Math.PI });
    if (i % 4 === 1) this._box('gloss', 0xf5f5f5, x + oz * 0.8, y + 0.2, z - ox * 0.8, 0.55, 0.4, 0.38);   // isopor
  }

  _tower(x, z, col, num) {
    const box = this._box, cyl = this._cyl, y = this.H(x, z);
    this._reserve(x - 3, z - 6.5, x + 3, z + 3);
    const top = y + 2.2;
    for (const ox of [-1.4, 1.4]) for (const oz of [-1.4, 1.4]) cyl('wood', 0xd8d2c4, x + ox, y + 1.1, z + oz, 0.1, 0.12, 2.2, 8);
    box('wood', 0xe9e4d8, x, top, z, 3.6, 0.16, 3.6);
    box('paint', col, x, top + 1.15, z - 0.2, 2.5, 2.1, 2.3);
    box('glass', 0xffffff, x, top + 1.35, z + 0.97, 2.0, 1.0, 0.04);
    box('paint', 0xffffff, x, top + 2.32, z - 0.2, 2.9, 0.12, 2.8, 0, 0.12);
    // rampa até a areia (lado da cidade, -z)
    const len = Math.hypot(4.6, 2.2), ang = Math.atan2(2.2, 4.6);
    box('wood', 0xe9e4d8, x + 0.8, y + 1.1, z - 1.8 - 2.3, 1.1, 0.1, len, 0, -ang);
    for (const s of [-1, 1]) box('paint', 0xffffff, x + s * 1.75, top + 0.5, z, 0.06, 0.9, 3.6);
    cyl('metal', 0xcccccc, x - 1.6, top + 2.4, z + 1.5, 0.03, 0.03, 4.4, 6);
    box('fabric', 0xffd400, x - 1.25, top + 4.25, z + 1.5, 0.7, 0.42, 0.02);
    box('fabric', 0xd62828, x - 1.25, top + 4.25, z + 1.5, 0.7, 0.21, 0.025);
    this.batch.add('gloss', this.mats.gloss, new THREE.TorusGeometry(0.33, 0.08, 6, 14), { x: x + 1.25, y: top + 1.1, z: z + 1.0 }, 0xff6a00);
    const tex = canvasTexture(256, 96, (c, w, h) => {
      c.fillStyle = '#d62828'; c.fillRect(0, 0, w, h);
      c.fillStyle = '#fff'; c.font = 'bold 54px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(`POSTO ${num}`, w / 2, h / 2 + 2);
    });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.6), new THREE.MeshBasicMaterial({ map: tex, color: tex ? 0xffffff : 0xd62828 }));
    sign.position.set(x, top + 2.05, z + 0.98);
    this.group.add(sign);
    // física: plataforma (dá para subir pela rampa), cabine e rampa inclinada
    this._body(3.6, 0.2, 3.6, x, top - 0.02, z);
    this._body(2.5, 2.1, 2.3, x, top + 1.15, z - 0.2);
    const n = [0, Math.cos(ang), -Math.sin(-ang)];
    this._body(1.1, 0.2, len, x + 0.8, y + 1.1 - 0.1 * n[1], z - 4.1 + 0.1 * Math.sin(ang), 0, -ang);
    for (const s of [-1, 1]) this._body(0.08, 0.9, 3.6, x + s * 1.75, top + 0.5, z);
    this._body(3.6, 0.9, 0.08, x, top + 0.5, z + 1.75);
  }

  _volleyCourt(cx, cz) {
    const box = this._box, y = this.H(cx, cz);
    for (const [x, z, sx, sz] of [[cx, cz - 4, 16, 0.06], [cx, cz + 4, 16, 0.06], [cx - 8, cz, 0.06, 8], [cx + 8, cz, 0.06, 8]]) box('paint', 0x2a6fb5, x, y + 0.02, z, sx, 0.03, sz);
    for (const s of [-1, 1]) this._cyl('metal', 0xe0e0e0, cx, y + 1.25, cz + s * 4.6, 0.05, 0.05, 2.5, 8);
    box('paint', 0xffffff, cx, y + 2.38, cz, 0.04, 0.06, 9.2);
    const netTex = canvasTexture(128, 64, (c, w, h) => {
      c.clearRect(0, 0, w, h); c.strokeStyle = 'rgba(255,255,255,0.9)'; c.lineWidth = 2;
      for (let i = 0; i <= w; i += 8) { c.beginPath(); c.moveTo(i, 0); c.lineTo(i, h); c.stroke(); }
      for (let j = 0; j <= h; j += 8) { c.beginPath(); c.moveTo(0, j); c.lineTo(w, j); c.stroke(); }
    }, { repeat: [6, 1] });
    const net = new THREE.Mesh(new THREE.PlaneGeometry(9.2, 0.9), new THREE.MeshBasicMaterial({ map: netTex, color: netTex ? 0xffffff : 0xeeeeee, transparent: true, opacity: netTex ? 1 : 0.4, side: THREE.DoubleSide, depthWrite: false }));
    net.rotation.y = Math.PI / 2;
    net.position.set(cx, y + 1.95, cz);
    this.group.add(net);
    this.court = { x: cx, z: cz, y };
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), new THREE.MeshStandardMaterial({ color: 0xffe27a, roughness: 0.5 }));
    this.ball.castShadow = true;
    this.ball.position.set(cx, y + 0.11, cz);
    this.group.add(this.ball);
  }

  _salvaMar() {
    const box = this._box, B = BEACH, hq = B.hq, y = this.H(hq.x, hq.z);
    box('paint', 0xf4f4f2, hq.x, y + 1.6, hq.z, hq.w, 3.2, hq.d);
    box('paint', 0xd62828, hq.x, y + 2.75, hq.z + hq.d / 2 + 0.01, hq.w, 0.5, 0.04);
    box('glass', 0xffffff, hq.x, y + 1.25, hq.z + hq.d / 2 + 0.02, hq.w - 1.6, 1.8, 0.04);
    box('noite', 0xcfe8ff, hq.x, y + 1.25, hq.z + hq.d / 2 - 0.05, hq.w - 1.8, 1.6, 0.02);
    box('paint', 0xd9d9d6, hq.x, y + 3.28, hq.z, hq.w + 0.4, 0.16, hq.d + 0.4);
    for (const s of [-1, 1]) box('metal', 0xbfc4c8, hq.x + s * (hq.w / 2 + 0.1), y + 3.75, hq.z, 0.05, 0.8, hq.d + 0.4);
    const tex = canvasTexture(512, 96, (c, w, h) => {
      c.fillStyle = '#d62828'; c.fillRect(0, 0, w, h);
      c.fillStyle = '#fff'; c.font = 'bold 60px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('✚ SALVA-MAR', w / 2, h / 2 + 3);
    });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 0.95), new THREE.MeshBasicMaterial({ map: tex, color: tex ? 0xffffff : 0xd62828 }));
    sign.position.set(hq.x, y + 3.95, hq.z + hq.d / 2 + 0.25);
    this.group.add(sign);
    this._body(hq.w, 3.2, hq.d, hq.x, y + 1.6, hq.z);
    // heliponto: placa de concreto com o "H" e luzes na borda
    const hp = B.helipad, s = hp.size;
    const hTex = canvasTexture(512, 512, (c, w, h) => {
      c.fillStyle = '#5c5f63'; c.fillRect(0, 0, w, h);
      c.strokeStyle = '#f2c94c'; c.lineWidth = 22; c.beginPath(); c.arc(w / 2, h / 2, w * 0.38, 0, Math.PI * 2); c.stroke();
      c.strokeStyle = '#ffffff'; c.lineWidth = 10; c.strokeRect(12, 12, w - 24, h - 24);
      c.fillStyle = '#ffffff'; c.font = 'bold 300px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('H', w / 2, h / 2 + 12);
    });
    const pad = new THREE.Mesh(new THREE.BoxGeometry(s, 0.1, s), new THREE.MeshStandardMaterial({ map: hTex, color: hTex ? 0xffffff : 0x5c5f63, roughness: 0.9 }));
    pad.position.set(hp.x, this.H(hp.x, hp.z) + 0.02, hp.z);
    pad.receiveShadow = true;
    this.group.add(pad);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const px = hp.x + Math.sign(Math.cos(a)) * Math.min(1, Math.abs(Math.cos(a)) * 1.42) * (s / 2 - 0.3);
      const pz = hp.z + Math.sign(Math.sin(a)) * Math.min(1, Math.abs(Math.sin(a)) * 1.42) * (s / 2 - 0.3);
      this.batch.add('noite', this.nightMat, new THREE.SphereGeometry(0.1, 6, 5), { x: px, y: this.H(px, pz) + 0.12, z: pz }, 0x7fffa0);
    }
    // biruta
    this._cyl('metal', 0xdddddd, hp.x + s / 2 + 1.5, 2.4, hp.z - s / 2, 0.04, 0.04, 4.8, 6);
    this.windsock = new THREE.Mesh(new THREE.ConeGeometry(0.28, 1.6, 10, 1, true).rotateZ(-Math.PI / 2).translate(0.8, 0, 0),
      new THREE.MeshStandardMaterial({ color: 0xff7b1c, side: THREE.DoubleSide, roughness: 0.7 }));
    this.windsock.position.set(hp.x + s / 2 + 1.5, 4.7, hp.z - s / 2);
    this.group.add(this.windsock);
  }

  _pier() {
    const P = BEACH.pier, W = BEACH.wheel, box = this._box, cyl = this._cyl, M = this.mats;
    const plank = canvasTexture(256, 256, (c, w, h) => {
      for (let i = 0; i < 8; i++) { c.fillStyle = `rgb(${120 + (i * 37) % 30},${92 + (i * 17) % 20},${64 + (i * 11) % 14})`; c.fillRect(0, i * 32, w, 31); }
      c.fillStyle = 'rgba(40,25,15,0.5)'; for (let i = 0; i < 8; i++) c.fillRect(0, i * 32 + 31, w, 1);
    }, { repeat: [1, 30] });
    const deckMat = new THREE.MeshStandardMaterial({ map: plank, color: plank ? 0xffffff : 0x8b6a4e, roughness: 0.85 });
    // rampa (do calçadão até 2,2 m) e trecho reto sobre o mar
    const rampLen = Math.hypot(P.zFlat - P.z0, P.top - 0.18), ang = Math.atan2(P.top - 0.18, P.zFlat - P.z0);
    const ramp = new THREE.Mesh(new THREE.BoxGeometry(P.w, 0.3, rampLen), deckMat);
    ramp.position.set(P.x, (0.18 + P.top) / 2 - 0.15, (P.z0 + P.zFlat) / 2);
    ramp.rotation.x = -ang;
    const flat = new THREE.Mesh(new THREE.BoxGeometry(P.w, 0.3, P.z1 - P.zFlat), deckMat);
    flat.position.set(P.x, P.top - 0.15, (P.zFlat + P.z1) / 2);
    for (const m of [ramp, flat]) { m.castShadow = m.receiveShadow = true; this.group.add(m); }
    const n = [Math.cos(ang), Math.sin(ang)];
    this._body(P.w, 0.4, rampLen, P.x, (0.18 + P.top) / 2 - 0.2 * n[0], (P.z0 + P.zFlat) / 2 + 0.2 * n[1], 0, -ang);
    this._body(P.w, 0.4, P.z1 - P.zFlat, P.x, P.top - 0.2, (P.zFlat + P.z1) / 2);
    // pilares, guarda-corpo e postes
    for (let z = P.zFlat - 8; z <= P.z1; z += 6) {
      for (const s of [-1, 1]) cyl('wood', 0x5e4636, P.x + s * (P.w / 2 - 0.4), (P.top - 6) / 2, z, 0.22, 0.26, P.top + 6, 8);
    }
    for (const s of [-1, 1]) {
      const xr = P.x + s * (P.w / 2 - 0.08);
      for (let z = P.zFlat; z <= P.z1; z += 2) box('wood', 0xe9e4d8, xr, P.top + 0.55, z, 0.08, 1.1, 0.08);
      box('wood', 0xe9e4d8, xr, P.top + 1.1, (P.zFlat + P.z1) / 2, 0.12, 0.08, P.z1 - P.zFlat);
      this._body(0.15, 1.2, P.z1 - P.zFlat, xr, P.top + 0.6, (P.zFlat + P.z1) / 2);
      box('wood', 0xe9e4d8, xr, (0.18 + P.top) / 2 + 1.0, (P.z0 + P.zFlat) / 2, 0.1, 0.08, rampLen, 0, -ang);
      this._body(0.15, 1.2, rampLen, xr, (0.18 + P.top) / 2 + 0.6, (P.z0 + P.zFlat) / 2, 0, -ang);
      for (let z = P.zFlat + 6; z < P.z1; z += 15) {
        cyl('metal', 0x2d3136, xr - s * 0.25, P.top + 1.8, z, 0.05, 0.07, 3.6, 8);
        this.batch.add('noite', this.nightMat, new THREE.SphereGeometry(0.22, 10, 8), { x: xr - s * 0.25, y: P.top + 3.7, z }, 0xfff1d0);
      }
    }
    box('wood', 0xe9e4d8, P.x, P.top + 1.1, P.z1 - 0.06, P.w, 0.08, 0.12);
    this._body(P.w, 1.2, 0.15, P.x, P.top + 0.6, P.z1 - 0.06);
    // barraca de lembranças e pescadores
    box('paint', 0xf3ead8, P.x + 2.8, P.top + 1.1, 410, 2.4, 2.2, 2.0);
    for (let k = 0; k < 6; k++) box('fabric', k % 2 ? 0xffffff : 0x1d6fb8, P.x + 2.8 - 1.0 + k * 0.4, P.top + 2.35, 410 + 0.4, 0.4, 0.08, 2.4);
    this._body(2.4, 2.2, 2.0, P.x + 2.8, P.top + 1.1, 410);
    this.fishers = [[P.x - P.w / 2 + 0.9, 425, -Math.PI / 2], [P.x + P.w / 2 - 0.9, 438, Math.PI / 2]];
    for (const [fx, fz, fy] of this.fishers) {
      this.batch.add('metal', M.metal, segment([fx, P.top + 1.1, fz], [fx + Math.sin(fy) * 3.2, P.top + 3.2, fz + Math.cos(fy) * 3.2], 0.02, 0.008, 5), {}, 0x2b2b2b);
    }

    // ---- roda-gigante
    const hub = new THREE.Vector3(W.x, W.hubY, W.z);
    this.wheelHub = hub;
    for (const s of [-1, 1]) {
      for (const sx of [-1, 1]) {
        this.batch.add('metal', M.metal, segment([W.x + sx * 6.5, P.top, W.z + s * 2.2], [W.x, W.hubY, W.z + s * 2.0], 0.22, 0.16, 8), {}, 0xeceff1);
        this._body(1.0, 2.0, 1.0, W.x + sx * 6.3, P.top + 1, W.z + s * 2.2);
      }
    }
    cyl('metal', 0x9aa0a6, W.x, W.hubY, W.z, 0.35, 0.35, 4.4, 14).applyMatrix4(new THREE.Matrix4());
    // (o eixo é um cilindro deitado no eixo z)
    this.batch.groups.get('metal').geos[this.batch.groups.get('metal').geos.length - 1].applyMatrix4(
      new THREE.Matrix4().makeTranslation(W.x, W.hubY, W.z).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)).multiply(new THREE.Matrix4().makeTranslation(-W.x, -W.hubY, -W.z)));
    // plataforma de embarque e bilheteria
    box('paint', 0xd62828, W.x, P.top + 0.15, W.z, 4, 0.3, 3);
    this._body(4, 0.3, 3, W.x, P.top + 0.15, W.z);
    box('paint', 0xf3ead8, W.x - 3.6, P.top + 1.1, W.z - 5, 1.8, 2.2, 1.8);
    this._body(1.8, 2.2, 1.8, W.x - 3.6, P.top + 1.1, W.z - 5);

    const rot = new THREE.Group();
    rot.position.copy(hub);
    this.group.add(rot);
    this.wheelGroup = rot;
    const wb = new Batch();
    const ringMat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.6, roughness: 0.35 });
    for (const zz of [-0.9, 0.9]) {
      wb.add('aro', ringMat, new THREE.TorusGeometry(W.r, 0.16, 6, 72), { z: zz }, 0xf4f6f8);
      wb.add('aro', ringMat, new THREE.TorusGeometry(W.r * 0.55, 0.1, 6, 48), { z: zz }, 0xf4f6f8);
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        wb.add('aro', ringMat, segment([0, 0, zz], [Math.cos(a) * W.r, Math.sin(a) * W.r, zz], 0.06, 0.06, 5), {}, 0xdfe3e6);
      }
    }
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      wb.add('aro', ringMat, segment([Math.cos(a) * W.r, Math.sin(a) * W.r, -0.9], [Math.cos(a) * W.r, Math.sin(a) * W.r, 0.9], 0.07, 0.07, 5), {}, 0xd62828);
    }
    wb.build(rot);
    // luzes do aro (piscam em sequência à noite)
    this.wheelLights = new THREE.InstancedMesh(new THREE.SphereGeometry(0.3, 7, 5), new THREE.MeshBasicMaterial({ toneMapped: false }), 48);
    const c = new THREE.Color();
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      this.wheelLights.setMatrixAt(i, _m.makeTranslation(Math.cos(a) * (W.r + 0.25), Math.sin(a) * (W.r + 0.25), 1.0));
      this.wheelLights.setColorAt(i, c.setRGB(0.3, 0.3, 0.3));
    }
    rot.add(this.wheelLights);
    // cabines (sempre de pé): InstancedMesh escrita a cada quadro
    // Rodada 10: cabine aberta (piso, mureta, colunas, teto e banco no fundo). Antes era um bloco
    // maciço: quem andava ficava escondido dentro e só as pernas apareciam por baixo.
    const cabParts = [
      new THREE.BoxGeometry(1.7, 0.06, 1.3).translate(0, -2.27, 0),               // piso
      new THREE.BoxGeometry(1.7, 0.55, 0.05).translate(0, -1.965, -0.625),       // mureta da frente
      new THREE.BoxGeometry(1.7, 0.55, 0.05).translate(0, -1.965, 0.625),        // mureta do fundo
      new THREE.BoxGeometry(0.05, 0.55, 1.3).translate(0.825, -1.965, 0),
      new THREE.BoxGeometry(0.05, 0.55, 1.3).translate(-0.825, -1.965, 0),
      ...[[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([sx, sz]) => new THREE.BoxGeometry(0.06, 1.46, 0.06).translate(sx * 0.82, -1.53, sz * 0.62)),
      new THREE.BoxGeometry(1.76, 0.07, 1.36).translate(0, -0.8, 0),             // teto
      new THREE.BoxGeometry(1.5, 0.42, 0.42).translate(0, -2.03, 0.4),           // banco (fundo, +z)
      new THREE.CylinderGeometry(1.0, 1.0, 0.18, 12).translate(0, -0.72, 0),
      new THREE.BoxGeometry(0.06, 0.8, 0.06).translate(0, -0.4, 0),
    ].map((g) => { const n = g.toNonIndexed(); for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal') n.deleteAttribute(k); return n; });
    const cabGeo = mergeSimple(cabParts);
    this.cabins = new THREE.InstancedMesh(cabGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }), 16);
    this.cabins.castShadow = true;
    this.cabins.frustumCulled = false;
    const rainbow = [0xe63946, 0xf4a261, 0xffd166, 0x06d6a0, 0x118ab2, 0x8338ec, 0xff4d8d, 0x2ec4b6];
    for (let i = 0; i < 16; i++) this.cabins.setColorAt(i, c.set(rainbow[i % rainbow.length]));
    this.group.add(this.cabins);
    this._updateWheel(0);
  }

  _sea() {
    const r = this.rand, shore = this.shoreZ;
    // barcos ancorados + jet ski
    const hull = mergeSimple([
      new THREE.BoxGeometry(2.2, 0.8, 6).translate(0, 0.4, 0),
      new THREE.ConeGeometry(1.1, 2.2, 4).rotateX(Math.PI / 2).rotateZ(Math.PI / 4).scale(1, 0.55, 1).translate(0, 0.45, 4.05),
      new THREE.BoxGeometry(1.6, 0.9, 1.8).translate(0, 1.2, -0.6),
    ].map((g) => { const n = g.toNonIndexed(); for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal') n.deleteAttribute(k); return n; }));
    this.boats = new THREE.InstancedMesh(hull, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45 }), 4);
    this.boats.castShadow = true;
    this.boatData = [[-282, shore + 34, 0.4, 0xf4f4f4], [-212, shore + 48, -0.9, 0x1d6fb8], [-88, shore + 30, 2.2, 0xd62828], [-120, shore + 20, 0, 0xffd166]];
    const c = new THREE.Color();
    this.boatData.forEach((d, i) => this.boats.setColorAt(i, c.set(d[3])));
    this.group.add(this.boats);
    // boias
    this.buoys = new THREE.InstancedMesh(new THREE.SphereGeometry(0.35, 10, 8), new THREE.MeshStandardMaterial({ color: 0xff7b1c, roughness: 0.5 }), 18);
    this.buoyPos = [];
    for (let i = 0; i < 18; i++) this.buoyPos.push([BEACH.x0 + 10 + i * 18, shore + 14]);
    this.group.add(this.buoys);
    // gaivotas
    const gull = new THREE.BufferGeometry();
    gull.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, -0.55, 0.12, -0.12, -0.05, 0, 0.18, 0, 0, 0, 0.05, 0, 0.18, 0.55, 0.12, -0.12], 3));
    gull.computeVertexNormals();
    this.gulls = new THREE.InstancedMesh(gull, new THREE.MeshBasicMaterial({ color: 0xf5f5f5, side: THREE.DoubleSide }), 9);
    this.gullData = Array.from({ length: 9 }, () => ({ cx: -330 + r() * 300, cz: 380 + r() * 40, rad: 18 + r() * 35, h: 14 + r() * 12, w: 0.2 + r() * 0.25, ph: r() * 6 }));
    this.gulls.frustumCulled = false;
    this.group.add(this.gulls);
    this._updateSea(0);
  }

  _crowd() {
    const r = this.rand;
    const people = [];
    const add = (kind, x, z, yaw, extra = {}) => people.push({ kind, home: { x, z, yaw }, x, z, yaw, ...extra });
    this.spots.lie.slice(0, 12).forEach((s) => add('lie', s.x, s.z, s.yaw));
    this.spots.sit.slice(0, 8).forEach((s) => add('sit', s.x, s.z, Math.PI * 0 + 0, { seatY: s.y }));
    for (let i = 0; i < 4; i++) add('stand', -300 + i * 75 + r() * 20, this.shoreZ - 1.2, 0);
    for (let i = 0; i < 4; i++) add('walk', -320 + i * 70, this.shoreZ - 3, Math.PI / 2, { x0: -330 + i * 70, x1: -270 + i * 70 });
    const C = this.court;
    for (const [ox, oz] of [[-4, -1.6], [-4, 1.6], [4, -1.6], [4, 1.6]]) add('volley', C.x + ox, C.z + oz, ox < 0 ? Math.PI / 2 : -Math.PI / 2);
    for (const [fx, fz, fy] of this.fishers) add('fish', fx, fz, fy);
    this.crowd = new HumanoidCrowd({ scene: this.scene, capacity: people.length + 1 });
    for (const p of people) {
      p.app = { ...randomAppearance(r) };
      if (p.kind === 'lie' || p.kind === 'stand' || p.kind === 'volley') p.app.shirt = p.app.skin; // roupa de praia
      p.slot = this.crowd.add(p.app);
      p.phase = r() * 10;
      p.state = 'normal';
      p.health = new Health(60);
      p.dir = 1;
    }
    this.people = people;
    this._ballT = 0;
    this._ballFrom = 0;
    this._ballTo = 2;
  }

  // ================================================================ roda-gigante
  _cabinPos(i, out) {
    const W = BEACH.wheel, a = this.wheelAngle + (i / 16) * Math.PI * 2;
    return out.set(W.x + Math.cos(a) * W.r, W.hubY + Math.sin(a) * W.r, W.z);
  }

  _updateWheel(dt) {
    this.wheelAngle += dt * BEACH.wheel.speed;
    if (this.wheelGroup) this.wheelGroup.rotation.z = this.wheelAngle;
    for (let i = 0; i < 16; i++) {
      this._cabinPos(i, _v);
      this.cabins.setMatrixAt(i, _m.makeTranslation(_v.x, _v.y, _v.z));
    }
    this.cabins.instanceMatrix.needsUpdate = true;
  }

  /** Cabine que está mais perto do chão agora. */
  bottomCabin() {
    let best = 0, by = Infinity;
    for (let i = 0; i < 16; i++) { this._cabinPos(i, _v); if (_v.y < by) { by = _v.y; best = i; } }
    return best;
  }

  get controlsPlayer() { return !!this.ride; }

  startRide() {
    if (this.ride || !this.player) return false;
    if (this.onMoney && this.onMoney(-5) === false) return false;
    const i = this.bottomCabin();
    this.ride = { cabin: i, a0: this.wheelAngle, t: 0 };
    const b = this.player.body;
    if (b) { b.collisionFilterGroup = 0; b.collisionFilterMask = 0; b.velocity.set(0, 0, 0); }
    return true;
  }

  _endRide() {
    const W = BEACH.wheel, P = BEACH.pier, pl = this.player;
    this.ride = null;
    if (pl.body) { pl.body.collisionFilterGroup = 3; pl.body.collisionFilterMask = -1; }
    pl.group.quaternion.identity();
    pl.group.rotation.set(0, Math.PI, 0);
    if (pl.placeAt) pl.placeAt(W.x - 2.6, P.top, W.z - 2.2);
    if (pl.animator) { pl.animator.currentActionName = null; pl.animator.resumeState(false, false); }
  }

  _updateRide(dt) {
    const R = this.ride, pl = this.player;
    R.t += dt;
    this._cabinPos(R.cabin, _v);
    // sentado no banco do fundo (local: +z = para onde olha = -z do mundo). Piso em y -2,24.
    const spec = this._specL || (this._specL = rideSpec(-RIDE_SIDE));
    const res = this.seat ? this.seat.pose('roda-gigante-esq', spec) : null;
    const M = this.rideFrame(this._rideM || (this._rideM = new THREE.Matrix4()));
    if (res) {
      pl.group.position.copy(res.groupLocal).applyMatrix4(M);
      pl.group.quaternion.setFromAxisAngle(UP, Math.PI);
      this.seat.apply(res, 1);
    } else {
      pl.group.position.set(_v.x, _v.y - 2.24, _v.z + 0.2);
    }
    if (pl.body) { pl.body.position.set(pl.group.position.x, pl.group.position.y + 1, pl.group.position.z); pl.body.velocity.set(0, 0, 0); }
    if (this.wheelAngle - R.a0 >= Math.PI * 2 - 0.02) this._endRide();
  }

  /** Referencial do banco da cabine em que se está andando (null fora do passeio). */
  rideFrame(out = new THREE.Matrix4()) {
    if (!this.ride) return null;
    this._cabinPos(this.ride.cabin, _v);
    return out.compose(new THREE.Vector3(_v.x, _v.y - 2.24, _v.z), new THREE.Quaternion().setFromAxisAngle(UP, Math.PI), _s);
  }

  /** Para o Interact (tecla E): andar na roda-gigante. */
  interactions(pos) {
    if (this.ride || !pos) return null;
    const W = BEACH.wheel;
    const d = Math.hypot(pos.x - W.x, pos.z - (W.z - 2.2));
    if (d > 3.2 || Math.abs(pos.y - BEACH.pier.top) > 1.5) return null;
    return [{ label: 'Andar na roda-gigante ($5)', dist: d, action: () => this.startRide() }];
  }

  // ================================================================ banhistas
  reportThreat(pos, radius = 40) {
    if (pos.z < BEACH.walkZ0 - 30) return;
    for (const p of this.people) {
      if (p.state === 'down' || p.kind === 'fish') continue;
      if (Math.hypot(p.x - pos.x, p.z - pos.z) > radius + 10) continue;
      p.state = 'panic';
      p.t = 9 + this.rand() * 6;
      p.dir = p.x >= pos.x ? 1 : -1;
      if (p.kind === 'volley') this._ballDrop = true;
    }
  }

  _spheres(p) {
    const k = p.app.height || 1, y = p.y;
    if (p.state === 'down' || (p.state === 'normal' && p.kind === 'lie')) {
      const s = Math.sin(p.yaw), c = Math.cos(p.yaw), sign = p.state === 'down' ? 1 : -1;
      return [[p.x + s * 0.55 * k * sign, y + 0.18, p.z + c * 0.55 * k * sign, 0.36, 'corpo'], [p.x + s * 1.15 * k * sign, y + 0.16, p.z + c * 1.15 * k * sign, 0.18, 'cabeca']];
    }
    if (p.state === 'normal' && p.kind === 'sit') return [[p.x, p.seatY + 0.3 * k, p.z, 0.33 * k, 'corpo'], [p.x, p.seatY + 0.78 * k, p.z, 0.16 * k, 'cabeca']];
    return [[p.x, y + 1.25 * k, p.z, 0.32 * k, 'corpo'], [p.x, y + 0.6 * k, p.z, 0.3 * k, 'pernas'], [p.x, y + 1.66 * k, p.z, 0.16 * k, 'cabeca']];
  }

  raycast(o, d, maxDist) {
    let best = null;
    for (const p of this.people) {
      if (p.state === 'down' && p.health.hp <= 0) continue;
      for (const [sx, sy, sz, r, part] of this._spheres(p)) {
        const lx = o.x - sx, ly = o.y - sy, lz = o.z - sz;
        const b = lx * d.x + ly * d.y + lz * d.z, c = lx * lx + ly * ly + lz * lz - r * r, h = b * b - c;
        if (h < 0) continue;
        const t = -b - Math.sqrt(h);
        if (t > 0 && t < maxDist && (!best || t < best.dist)) best = { bather: p, dist: t, part };
      }
    }
    if (best) best.point = new THREE.Vector3(o.x + d.x * best.dist, o.y + d.y * best.dist, o.z + d.z * best.dist);
    return best;
  }

  hurt(p, amount, from) {
    if (!p || (p.state === 'down' && p.health.hp <= 0)) return 0;
    const dealt = p.health.damage(amount);
    if (p.health.hp <= 0) { p.state = 'down'; p.t = 25; }
    this.reportThreat(from || p, 45);
    if (p.health.hp > 0) { p.state = 'panic'; p.t = 12; }
    return dealt;
  }

  asDamageTarget() {
    if (this._target) return this._target;
    this._target = {
      id: 'praia', label: 'Banhista', kind: 'npc',
      alive: () => true,
      raycast: (o, d, max) => this.raycast(o, d, max),
      damage: (amount, info) => this.hurt(info.hit && info.hit.bather, amount, info.from),
      explode: (pos, radius, dmg) => {
        let n = 0;
        for (const p of this.people) {
          const d = Math.hypot(p.x - pos.x, p.y + 1 - pos.y, p.z - pos.z);
          if (d > radius) continue;
          this.hurt(p, dmg * (1 - d / radius) + 5, pos);
          n++;
        }
        return n;
      },
      barKey: (hit) => hit.bather,
      healthOf: (hit) => hit.bather && hit.bather.health,
      barPosition: (hit) => (hit.bather ? new THREE.Vector3(hit.bather.x, hit.bather.y + 2, hit.bather.z) : null),
    };
    return this._target;
  }

  _updateCrowd(dt, ctx) {
    const H = this.H, C = this.court, cam = ctx.camera ? ctx.camera.position : null;
    for (const p of this.people) {
      p.phase += dt * 2.2;
      let pose, y = H(p.x, p.z), wx = p.x, wz = p.z, wyaw = p.yaw;
      if (p.state === 'down') {
        p.t -= dt;
        pose = poseFor('down', 0);
        if (p.t <= 0 && (!cam || Math.hypot(cam.x - p.x, cam.z - p.z) > 60)) {
          p.health.reset(); p.state = 'normal'; p.x = p.home.x; p.z = p.home.z; p.yaw = p.home.yaw;
        }
      } else if (p.state === 'panic') {
        p.t -= dt;
        p.x = Math.max(BEACH.x0 + 4, Math.min(BEACH.x1 - 4, p.x + p.dir * 4.4 * dt));
        p.z += ((this.shoreZ - 8) - p.z) * Math.min(1, dt * 0.6);
        p.yaw = Math.atan2(p.dir, 0);
        pose = poseFor('flee', p.phase * 2.4, 4.4);
        wx = p.x; wz = p.z; wyaw = p.yaw;
        if (p.t <= 0) p.state = 'return';
      } else if (p.state === 'return') {
        const dx = p.home.x - p.x, dz = p.home.z - p.z, d = Math.hypot(dx, dz);
        if (d < 0.3) { p.state = 'normal'; p.yaw = p.home.yaw; p.x = p.home.x; p.z = p.home.z; }
        else { const s = Math.min(d, 1.3 * dt); p.x += (dx / d) * s; p.z += (dz / d) * s; p.yaw = Math.atan2(dx, dz); }
        pose = poseFor('walk', p.phase * 2, 1.3);
        wx = p.x; wz = p.z; wyaw = p.yaw;
      } else if (p.kind === 'lie') {
        pose = poseFor('lie', p.phase);
        y += 0.01;
      } else if (p.kind === 'sit') {
        pose = poseFor('sit', p.phase);
        y = p.home.y !== undefined ? p.home.y : p.seatY - 0.92 * (p.app.height || 1) + 0.04;
        y = p.seatY - 0.92 * (p.app.height || 1) + 0.06;
      } else if (p.kind === 'walk') {
        p.x += p.dir * 1.2 * dt;
        if (p.x > p.x1) p.dir = -1; else if (p.x < p.x0) p.dir = 1;
        p.yaw = p.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
        pose = poseFor('walk', p.phase * 2.2, 1.2);
        wx = p.x; wz = p.z; wyaw = p.yaw;
        y = H(p.x, p.z);
      } else if (p.kind === 'volley') {
        const hitting = this._hitter === p && this._hitT > 0;
        pose = poseFor(hitting ? 'wave' : 'idle', p.phase * (hitting ? 3 : 1));
        if (!hitting) { pose.legL = Math.sin(p.phase * 1.7) * 0.15; pose.legR = -pose.legL; }
      } else if (p.kind === 'fish') {
        pose = poseFor('idle', p.phase);
        pose.armR = -1.0; pose.armL = -0.9;
        y = BEACH.pier.top;
      } else {
        pose = poseFor('idle', p.phase);
        if (p.kind === 'stand') pose.head = Math.sin(p.phase * 0.3) * 0.35;
      }
      if (p.kind === 'fish' && p.state !== 'normal') y = BEACH.pier.top;
      p.y = y;
      this.crowd.write(p.slot, { x: wx, y, z: wz, yaw: wyaw, pose });
    }
    this.crowd.finish();
    // bola do vôlei
    const players = this.people.filter((p) => p.kind === 'volley');
    const playing = players.every((p) => p.state === 'normal');
    if (playing && this.ball) {
      this._ballT += dt / 1.5;
      if (this._ballT >= 1) {
        this._ballT -= 1;
        this._ballFrom = this._ballTo;
        this._ballTo = (this._ballFrom < 2 ? 2 : 0) + Math.floor(this.rand() * 2);
        this._hitter = players[this._ballFrom];
        this._hitT = 0.35;
      }
      this._hitT = Math.max(0, (this._hitT || 0) - dt);
      const A = players[this._ballFrom], Bp = players[this._ballTo], t = this._ballT;
      this.ball.position.set(A.x + (Bp.x - A.x) * t, C.y + 2.2 + Math.sin(Math.PI * t) * 4.2 - 0.0, A.z + (Bp.z - A.z) * t);
    } else if (this.ball) {
      this.ball.position.y += ((C.y + 0.11) - this.ball.position.y) * Math.min(1, dt * 5);
    }
  }

  _updateSea(dt) {
    const t = this.time;
    this.boatData.forEach((d, i) => {
      let [x, z, yaw] = d;
      if (i === 3) { const a = t * 0.35; x = -120 + Math.cos(a) * 18; z = this.shoreZ + 22 + Math.sin(a) * 9; yaw = a + Math.PI; }
      _q.setFromEuler(new THREE.Euler(Math.sin(t * 1.3 + i) * 0.04, yaw, Math.cos(t * 1.1 + i) * 0.05, 'YXZ'));
      const s = i === 3 ? 0.45 : 1;
      this.boats.setMatrixAt(i, _m.compose(_v.set(x, -0.55 + Math.sin(t * 1.4 + i * 2) * 0.12, z), _q, new THREE.Vector3(s, s, s)));
    });
    this.boats.instanceMatrix.needsUpdate = true;
    this.buoyPos.forEach(([x, z], i) => this.buoys.setMatrixAt(i, _m.makeTranslation(x, -0.1 + Math.sin(t * 1.6 + i) * 0.1, z)));
    this.buoys.instanceMatrix.needsUpdate = true;
    this.gullData.forEach((g, i) => {
      const a = t * g.w + g.ph;
      const x = g.cx + Math.cos(a) * g.rad, z = g.cz + Math.sin(a) * g.rad;
      _q.setFromEuler(new THREE.Euler(0, -a, 0.25, 'YXZ'));
      const flap = 0.55 + Math.abs(Math.sin(t * 6 + i)) * 0.6;
      this.gulls.setMatrixAt(i, _m.compose(_v.set(x, g.h + Math.sin(t + i) * 0.6, z), _q, new THREE.Vector3(1, flap, 1)));
    });
    this.gulls.instanceMatrix.needsUpdate = true;
  }

  /** Som das ondas (Web Audio), mais forte perto da beira d'água. */
  _ambience(cam) {
    if (typeof window === 'undefined' || !cam) return;
    const near = cam.x > BEACH.x0 - 60 && cam.x < BEACH.x1 + 60 ? Math.abs(cam.z - this.shoreZ) : Infinity;
    const vol = Math.max(0, 1 - near / 80) * 0.11;
    if (!this._au) {
      if (vol <= 0) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        const ctx = new AC();
        const len = ctx.sampleRate * 3, buf = ctx.createBuffer(1, len, ctx.sampleRate), ch = buf.getChannelData(0);
        let last = 0;
        for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; ch[i] = last * 3.2; }
        const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
        const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700;
        const g = ctx.createGain(); g.gain.value = 0;
        src.connect(lp).connect(g).connect(ctx.destination);
        src.start();
        this._au = { ctx, g, lp };
      } catch (_) { this._au = { dead: true }; }
    }
    if (this._au.dead) return;
    const swell = 0.65 + 0.35 * Math.sin(this.time * 0.45);
    if (this._au.ctx.state === 'suspended') this._au.ctx.resume();
    this._au.g.gain.setTargetAtTime(vol * swell, this._au.ctx.currentTime, 0.25);
    this._au.lp.frequency.setTargetAtTime(500 + swell * 500, this._au.ctx.currentTime, 0.3);
  }

  /**
   * @param ctx { camera, night (0..1), active (jogo rodando) }
   */
  update(dt, ctx = {}) {
    this.time += dt;
    const night = ctx.night || 0;
    this.nightMat.emissiveIntensity = night * 2.4;
    this.palmMats.uniforms.uTime.value = this.time;
    this._updateWheel(dt);
    // luzes da roda: de dia apagadinhas, de noite correndo em sequência
    if (this.wheelLights && ((this._lt = (this._lt || 0) - dt) <= 0)) {
      this._lt = 0.12;
      const c = new THREE.Color(), k = Math.floor(this.time * 8);
      for (let i = 0; i < 48; i++) {
        const on = night > 0.3 ? ((i + k) % 6 < 3 ? 1 : 0.25) : 0.22;
        c.setHSL(((i / 48) + this.time * 0.05) % 1, 0.9, 0.55).multiplyScalar(on * (night > 0.3 ? 2.8 : 1));
        this.wheelLights.setColorAt(i, c);
      }
      this.wheelLights.instanceColor.needsUpdate = true;
    }
    if (this.windsock) {
      this.windsock.rotation.y = 0.6 + Math.sin(this.time * 0.2) * 0.4;
      this.windsock.rotation.z = -0.1 + Math.sin(this.time * 3.1) * 0.05;
    }
    this._updateSea(dt);
    this._updateCrowd(dt, ctx);
    if (this.ride) this._updateRide(dt);
    if (ctx.active !== false) this._ambience(ctx.camera ? ctx.camera.position : null);
  }
}

/** mergeGeometries sem depender do addon (geometrias já sem índice e com os mesmos atributos). */
function mergeSimple(list) {
  let n = 0;
  for (const g of list) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  let o = 0;
  for (const g of list) {
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.computeBoundingSphere();
  return out;
}

export { mergeSimple };
