import * as THREE from 'three';
import { Batch, kitMaterials, canvasTexture } from './ShopKit.js';
import { createStaticHumanoid, poseFor } from './Humanoid.js';

// =============================================================================
// Cafe — "Café da Praça" (Ato I, missão "Reunião de Paz")
// -----------------------------------------------------------------------------
// Terraço no lote livre da praça junto à avenida leste: quiosque com toldo, mesas com
// guarda-sol, floreiras e a MESA DE XADREZ de pedra onde Dom Valério espera. A mesa de
// xadrez é um grupo próprio (o jogador a chuta e ela vira escudo na emboscada).
// Tudo do cenário é juntado em poucas malhas (ShopKit.Batch).
// =============================================================================

export const CAFE = { x: 63, z: 27, yaw: 0 };          // centro do terraço (lote livre da praça)
export const CHESS = { x: 60.5, z: 23.5 };              // mesa de xadrez
export const PLAYER_STOOL = { x: 60.5, z: 22.55, yaw: 0 };       // jogador olha para +z (Valério)
export const VALERIO_STOOL = { x: 60.5, z: 24.45, yaw: Math.PI };

export class Cafe {
  constructor({ scene, physics = null, city = null } = {}) {
    this.scene = scene;
    this.physics = physics;
    this.city = city;
    this.group = new THREE.Group();
    this.group.name = 'CafeDaPraca';
    this.base = city ? city.getSurfaceHeight(CAFE.x, CAFE.z) : 0;
    this._build();
    if (scene) scene.add(this.group);
  }

  _build() {
    const M = kitMaterials();
    const b = new Batch();
    const y0 = this.base;
    const box = (key, col, x, y, z, sx, sy, sz, ry = 0) => b.add(key, M[key], new THREE.BoxGeometry(sx, sy, sz), { x, y: y0 + y, z, ry }, col);
    const cyl = (key, col, x, y, z, r0, r1, h, seg = 12) => b.add(key, M[key], new THREE.CylinderGeometry(r0, r1, h, seg), { x, y: y0 + y, z }, col);
    const cone = (key, col, x, y, z, r, h) => b.add(key, M[key], new THREE.ConeGeometry(r, h, 10, 1, true), { x, y: y0 + y, z }, col);
    const C = CAFE;

    // deck de madeira e meio-fio do terraço
    box('wood', 0x8b6a4e, C.x, 0.04, C.z, 18, 0.08, 13);
    for (const [x, z, sx, sz] of [[C.x, C.z - 6.6, 18.4, 0.3], [C.x, C.z + 6.6, 18.4, 0.3], [C.x - 9.1, C.z, 0.3, 13.4], [C.x + 9.1, C.z, 0.3, 13.4]]) box('paint', 0x5b5b5e, x, 0.12, z, sx, 0.24, sz);

    // quiosque (fundo do terraço) com balcão, toldo listrado e letreiro
    const kx = C.x + 4.5, kz = C.z + 4.4;
    box('paint', 0xe9e2d2, kx, 1.4, kz + 0.6, 6, 2.8, 2.6);
    box('wood', 0x5e4636, kx, 0.55, kz - 0.85, 5.6, 1.1, 0.5);
    box('gloss', 0xd8d4ca, kx, 1.12, kz - 0.85, 5.8, 0.05, 0.62);
    for (let i = 0; i < 8; i++) box('fabric', i % 2 ? 0xf3eee6 : 0x2f6b4f, kx - 2.62 + i * 0.75, 2.95, kz - 1.2, 0.75, 0.06, 1.8, 0);
    box('paint', 0x2f6b4f, kx, 3.0, kz - 2.08, 6.1, 0.24, 0.06);
    // máquina de café e vitrine
    box('metal', 0xb9bec4, kx - 1.6, 1.36, kz - 0.75, 0.6, 0.42, 0.4);
    box('glass', 0xffffff, kx + 1.2, 1.4, kz - 0.8, 1.6, 0.5, 0.45);
    box('glow', 0xffe7b0, kx, 2.3, kz - 0.71, 4.6, 0.04, 0.02);

    // mesas redondas com cadeiras e guarda-sol
    const tables = [[C.x - 5.5, C.z - 3.2], [C.x - 5.5, C.z + 1.8], [C.x - 1.2, C.z + 2.6], [C.x + 2.6, C.z - 2.8], [C.x + 6.2, C.z - 2.4]];
    tables.forEach(([x, z], i) => {
      cyl('metal', 0x2b2b2e, x, 0.38, z, 0.05, 0.05, 0.74, 8);
      cyl('metal', 0x2b2b2e, x, 0.02, z, 0.28, 0.32, 0.04, 12);
      cyl('gloss', 0xf3eee6, x, 0.76, z, 0.45, 0.45, 0.04, 18);
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2 + i;
        const cx = x + Math.cos(a) * 0.75, cz = z + Math.sin(a) * 0.75;
        box('wood', 0x7a5a3f, cx, 0.45, cz, 0.42, 0.05, 0.42, a);
        box('wood', 0x7a5a3f, cx + Math.cos(a) * 0.19, 0.72, cz + Math.sin(a) * 0.19, 0.42, 0.5, 0.05, -a + Math.PI / 2);
        for (const [dx, dz] of [[-0.17, -0.17], [0.17, -0.17], [-0.17, 0.17], [0.17, 0.17]]) box('metal', 0x2b2b2e, cx + dx, 0.22, cz + dz, 0.03, 0.44, 0.03);
      }
      cyl('metal', 0xcfc8b8, x, 1.3, z, 0.025, 0.025, 2.2, 6);
      cone('fabric', i % 2 ? 0x2f6b4f : 0xc8a46a, x, 2.35, z, 1.35, 0.5);
    });

    // floreiras e postes de luz baixos
    for (const [x, z] of [[C.x - 8.2, C.z - 5.6], [C.x + 8.2, C.z - 5.6], [C.x - 8.2, C.z + 5.6], [C.x + 8.2, C.z + 5.6], [C.x, C.z - 5.9]]) {
      box('wood', 0x5e4636, x, 0.3, z, 1.2, 0.6, 0.7);
      for (let k = 0; k < 6; k++) b.add('fabric', M.fabric, new THREE.SphereGeometry(0.28, 8, 6), { x: x - 0.4 + (k % 3) * 0.4, y: y0 + 0.75 + (k > 2 ? 0.12 : 0), z: z - 0.12 + (k > 2 ? 0.2 : 0), sx: 1, sy: 0.8, sz: 1 }, [0x3d6b35, 0x4f7a43, 0x5f8a4a][k % 3]);
    }
    b.build(this.group);

    // ---- mesa de xadrez (separada: vira escudo quando o jogador chuta)
    this.chess = new THREE.Group();
    this.chess.position.set(CHESS.x, y0, CHESS.z);
    const stone = new THREE.MeshStandardMaterial({ color: 0x9c968c, roughness: 0.9 });
    const top = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.08, 0.86), stone);
    top.position.y = 0.74;
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.7, 10), stone);
    leg.position.y = 0.35;
    const boardTex = canvasTexture(256, 256, (c, w, h) => {
      for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) { c.fillStyle = (i + j) % 2 ? '#2b2420' : '#e8dcc8'; c.fillRect(i * w / 8, j * h / 8, w / 8, h / 8); }
    });
    const board = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.6), new THREE.MeshStandardMaterial({ map: boardTex, color: boardTex ? 0xffffff : 0x8a7a66, roughness: 0.6 }));
    board.rotation.x = -Math.PI / 2;
    board.position.y = 0.785;
    this.chess.add(top, leg, board);
    // peças (cilindros pequenos, brancas e pretas)
    const white = new THREE.MeshStandardMaterial({ color: 0xf1ebdf, roughness: 0.5 }), black = new THREE.MeshStandardMaterial({ color: 0x1c1a18, roughness: 0.5 });
    const piece = new THREE.CylinderGeometry(0.022, 0.03, 0.07, 8);
    const kingG = new THREE.CylinderGeometry(0.026, 0.034, 0.11, 8);
    for (let i = 0; i < 8; i++) {
      for (const [row, mat] of [[1, white], [6, black]]) {
        const p = new THREE.Mesh(piece, mat);
        p.position.set(-0.2625 + i * 0.075, 0.82, -0.2625 + row * 0.075);
        this.chess.add(p);
      }
      for (const [row, mat] of [[0, white], [7, black]]) {
        const p = new THREE.Mesh(i === 4 ? kingG : piece, mat);
        p.position.set(-0.2625 + i * 0.075, i === 4 ? 0.84 : 0.82, -0.2625 + row * 0.075);
        this.chess.add(p);
      }
    }
    for (const [x, z] of [[PLAYER_STOOL.x, PLAYER_STOOL.z - 0.2], [VALERIO_STOOL.x, VALERIO_STOOL.z + 0.2]]) {
      const st = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.46, 10), stone);
      st.position.set(x, y0 + 0.23, z);
      this.group.add(st);
    }
    this.group.add(this.chess);
    if (this.physics) {
      this.physics.addStaticBox({ x: 6, y: 2.8, z: 2.6 }, { x: kx, y: y0 + 1.4, z: kz + 0.6 }, 0);
      this.physics.addStaticBox({ x: 0.86, y: 0.8, z: 0.86 }, { x: CHESS.x, y: y0 + 0.4, z: CHESS.z }, 0);
    }

    // letreiro do quiosque
    const signTex = canvasTexture(512, 96, (c, w, h) => {
      c.fillStyle = '#2f6b4f'; c.fillRect(0, 0, w, h);
      c.fillStyle = '#f3eee6'; c.font = 'bold 54px Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('CAFÉ DA PRAÇA', w / 2, h / 2 + 2);
    });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 0.78), new THREE.MeshBasicMaterial({ map: signTex, color: signTex ? 0xffffff : 0x2f6b4f }));
    sign.position.set(kx, y0 + 3.5, kz - 2.12);
    sign.rotation.y = Math.PI;
    this.group.add(sign);

    // ---- Dom Valério (sentado) e dois seguranças de terno
    const suit = { skin: 0xe0ac69, hair: 0x8a8a8a, shirt: 0xe8e1d4, pants: 0x2a2a2a, shoes: 0x3b2314, height: 1.02, longHair: false };
    this.valerio = createStaticHumanoid(suit, { ...poseFor('sit', 0), armL: -0.9, armR: -0.95 });
    this.valerio.position.set(VALERIO_STOOL.x, y0 + 0.46 - 0.92 * 1.02 + 0.04, VALERIO_STOOL.z);
    this.valerio.rotation.y = VALERIO_STOOL.yaw;
    this.guards = [];
    const guardApp = { skin: 0x8d5524, hair: 0x1b1b1b, shirt: 0x141414, pants: 0x141414, shoes: 0x0b0b0b, height: 1.08, longHair: false };
    for (const [dx, dz] of [[-1.3, 1.6], [1.3, 1.6]]) {
      const gd = createStaticHumanoid(guardApp, poseFor('idle', 0));
      gd.position.set(VALERIO_STOOL.x + dx, y0, VALERIO_STOOL.z + dz);
      gd.rotation.y = Math.PI;
      this.guards.push(gd);
      this.group.add(gd);
    }
    this.group.add(this.valerio);
  }

  /** Mostra/esconde Dom Valério e os seguranças (ele foge na emboscada). */
  setValerioVisible(v) {
    this.valerio.visible = v;
    for (const g of this.guards) g.visible = v;
  }

  /** O jogador chuta a mesa de xadrez: ela tomba e vira escudo (0 = em pé, 1 = tombada). */
  setTableKicked(k) {
    const t = Math.max(0, Math.min(1, k));
    this.chess.rotation.x = -t * Math.PI / 2;
    this.chess.position.z = CHESS.z + t * 0.5;
    this.chess.position.y = this.base + t * 0.43;
  }
}
