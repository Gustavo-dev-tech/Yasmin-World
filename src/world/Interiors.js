import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { Batch, kitMaterials, canvasTexture, oakFloorTexture } from './ShopKit.js';
import { createStaticHumanoid, poseFor, randomAppearance } from './Humanoid.js';
import { paintingTexture } from './PlayerHouse.js';

// =============================================================================
// Interiors — as casas dos moradores (bairros residenciais) têm porta de verdade:
// E na porta -> a porta abre, a tela escurece e o jogador aparece DENTRO da casa (sala,
// cozinha, jantar, morador reagindo). E na porta de dentro -> volta para a calçada.
// O interior é um só, montado longe do mapa (INTERIOR) e redecorado a cada casa (cor das
// paredes, tecido do sofá, móveis opcionais, morador): nada é criado ou destruído depois.
// Enquanto o jogador está dentro, o trânsito/pedestres/radar usam a porta como "âncora".
// =============================================================================

export const INTERIOR = { x: 0, z: -2600, y: 0, hx: 4.5, hz: 3.5, h: 2.8 };

const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler();
const hash = (str) => { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

const LINES = {
  day: ['Oi, vizinho! Fique à vontade, mas não mexa na geladeira.', 'A porta estava aberta, né? Pode entrar...', 'Você de novo? Pelo menos limpe os pés!', 'Bom dia! Aceita um cafezinho?'],
  night: ['Ei! Isso são horas de entrar na casa dos outros?!', 'Saia da minha casa ou eu chamo a polícia!', 'Quem está aí?! ... Ah, é você. Que susto!'],
  armed: ['Calma, calma! Pode levar o que quiser!', 'Não atira! Eu tenho família!'],
  empty: ['Não tem ninguém em casa.', 'A casa está vazia. Só o relógio fazendo tique-taque.'],
};

export class Interiors {
  constructor({ scene, physics = null, city = null, player = null, lights = null } = {}) {
    this.scene = scene;
    this.physics = physics;
    this.city = city;
    this.player = player;
    this.lights = lights;
    // ganchos (main.js)
    this.fade = (mid) => { mid(); return true; };
    this.toast = () => {};
    this.getHour = () => 12;
    this.isArmed = () => false;
    this.heal = () => {};
    this.onEnter = null;
    this.onExit = null;
    this.inside = null;
    this.anchor = new THREE.Object3D();
    this.time = 0;
    this.stats = { houses: 0, visits: 0 };
    this._doorAnim = null;
    this._snack = new Set();
    this.houses = [];
    this._collect();
    this.group = new THREE.Group();
    this.group.name = 'InteriorDasCasas';
    this.group.position.set(INTERIOR.x, INTERIOR.y, INTERIOR.z);
    this._build();
    this.group.visible = false;      // aparece só quando o jogador entra
    if (scene) scene.add(this.group);
    // "buraco" escuro da porta aberta (do lado de fora)
    this.doorway = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0x0b0a09 }));
    this.doorway.visible = false;
    if (scene) scene.add(this.doorway);
  }

  /** Casas com porta (as da casa do jogador estão reservadas). */
  _collect() {
    const recs = (this.city && this.city._houseRecords) || [];
    for (const h of recs) {
      if (!h.doorRec || h.reserved) continue;
      const dr = h.doorRec;
      this.houses.push({ h, id: h.id, rec: dr, orig: { x: dr.x, z: dr.z, ry: dr.ry }, seed: hash(h.id) });
    }
    this.stats.houses = this.houses.length;
  }

  /** Posição/rumo da porta pelo que está desenhado (vale também se o editor mexeu na casa). */
  _doorPose(H, out = {}) {
    const r = H.rec;
    if (this.city && this.city._editableById) {
      const g = this.city._editableById.get(H.id);
      if (g && g.hidden) return null;
    }
    r.mesh.getMatrixAt(r.i, _m);
    _m.decompose(_p, _q, _s);
    if (_s.x < 1e-3) return null;
    _e.setFromQuaternion(_q, 'YXZ');
    const anim = this._doorAnim && this._doorAnim.H === H && this._doorAnim.moveRec;   // porta girando: usa a pose fechada
    const yaw = anim ? H.orig.ry : _e.y;
    out.x = anim ? H.closed.x : _p.x;
    out.z = anim ? H.closed.z : _p.z;
    out.y = _p.y - 1.075;
    out.yaw = yaw;
    out.fx = Math.sin(yaw); out.fz = Math.cos(yaw);   // frente da casa (para a rua)
    out.w = r.sx;
    return out;
  }

  // ================================================================ interior
  _build() {
    const I = INTERIOR, M = kitMaterials();
    this.mats = M;
    this.wallMat = new THREE.MeshStandardMaterial({ color: 0xefe6d8, roughness: 0.9 });
    this.sofaMat = new THREE.MeshStandardMaterial({ color: 0x7a4b3a, roughness: 0.95 });
    this.lampMat = new THREE.MeshStandardMaterial({ color: 0xfff3dc, emissive: 0xffe2b0, emissiveIntensity: 1.6 });
    this.viewMat = new THREE.MeshBasicMaterial({ color: 0x9fd3ff, toneMapped: false });
    const b = new Batch();
    const box = (key, col, x, y, z, sx, sy, sz, ry = 0) => b.add(key, M[key], new THREE.BoxGeometry(sx, sy, sz), { x, y, z, ry }, col);
    const cyl = (key, col, x, y, z, r0, r1, h, seg = 12) => b.add(key, M[key], new THREE.CylinderGeometry(r0, r1, h, seg), { x, y, z }, col);
    const sph = (key, col, x, y, z, r, sy = 1) => b.add(key, M[key], new THREE.SphereGeometry(r, 10, 8), { x, y, z, sy }, col);
    const add = (geo, mat, x, y, z, ry = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = m.receiveShadow = true; this.group.add(m); return m; };
    const hx = I.hx, hz = I.hz, H = I.h;
    // casca: piso de tábuas, paredes (material recolorível), forro
    const oak = oakFloorTexture([4, 3]);
    const fl = add(new THREE.PlaneGeometry(hx * 2, hz * 2), new THREE.MeshStandardMaterial({ map: oak, color: oak ? 0xffffff : 0xc49e70, roughness: 0.6 }), 0, 0.002, 0);
    fl.rotation.x = -Math.PI / 2;
    add(new THREE.BoxGeometry(hx * 2 + 0.4, 0.2, hz * 2 + 0.4), new THREE.MeshStandardMaterial({ color: 0x6e6a64 }), 0, -0.1, 0);
    add(new THREE.BoxGeometry(hx * 2, 0.05, hz * 2), new THREE.MeshStandardMaterial({ color: 0xfbfaf7, roughness: 0.95 }), 0, H + 0.025, 0);
    for (const [x, z, sx, sz] of [[0, -hz - 0.1, hx * 2 + 0.4, 0.2], [-hx - 0.1, 0, 0.2, hz * 2], [hx + 0.1, 0, 0.2, hz * 2]]) add(new THREE.BoxGeometry(sx, H, sz), this.wallMat, x, H / 2, z);
    // parede da entrada com a porta (vão x[-0.55, 0.55])
    for (const [x, sx] of [[-(hx + 0.55) / 2 - 0.1, hx - 0.55 + 0.2], [(hx + 0.55) / 2 + 0.1, hx - 0.55 + 0.2]]) add(new THREE.BoxGeometry(sx, H, 0.2), this.wallMat, x, H / 2, hz + 0.1);
    add(new THREE.BoxGeometry(1.1, H - 2.2, 0.2), this.wallMat, 0, 2.2 + (H - 2.2) / 2, hz + 0.1);
    box('wood', 0x6b4b33, 0, 1.1, hz + 0.02, 1.08, 2.18, 0.05);           // folha da porta (fechada)
    box('metal', 0xc9ccd0, 0.38, 1.02, hz - 0.03, 0.12, 0.03, 0.04);
    box('fabric', 0x6b5a45, 0, 0.006, hz - 0.5, 1.0, 0.012, 0.6);         // capacho
    // rodapés
    for (const [x, z, sx, sz] of [[0, -hz + 0.01, hx * 2, 0.02], [-hx + 0.01, 0, 0.02, hz * 2], [hx - 0.01, 0, 0.02, hz * 2]]) box('wood', 0x5e4636, x, 0.05, z, sx, 0.1, sz);
    // janelas com "vista" (cor do céu muda com a hora)
    for (const [x, y, z, w, h, ry] of [[-1.3, 1.55, -hz + 0.012, 1.6, 1.1, 0], [hx - 0.012, 1.65, -1.7, 1.4, 0.8, -Math.PI / 2]]) {
      add(new THREE.PlaneGeometry(w, h), this.viewMat, x, y, z, ry);
      const fx = ry === 0 ? 0 : -0.01;
      box('metal', 0x2b2d31, x + fx, y - h / 2 - 0.03, z + (ry === 0 ? 0.03 : 0), ry === 0 ? w + 0.1 : 0.08, 0.06, ry === 0 ? 0.08 : w + 0.1);
      box('metal', 0x2b2d31, x + fx, y + h / 2 + 0.03, z + (ry === 0 ? 0.03 : 0), ry === 0 ? w + 0.1 : 0.08, 0.06, ry === 0 ? 0.08 : w + 0.1);
      box('metal', 0x2b2d31, x + fx, y, z + (ry === 0 ? 0.03 : 0), ry === 0 ? 0.05 : 0.06, h, ry === 0 ? 0.06 : 0.05);
    }
    // ---- sala: TV na parede esquerda, sofá olhando para ela, mesa de centro, tapete, estante
    box('wood', 0x3b2f2a, -hx + 0.25, 0.25, 0, 0.45, 0.5, 2.0);
    box('gloss', 0x111214, -hx + 0.04, 1.45, 0, 0.05, 0.9, 1.6);
    box('glow', 0x1d3557, -hx + 0.07, 1.45, 0, 0.01, 0.8, 1.5);
    add(new THREE.BoxGeometry(0.9, 0.42, 2.2), this.sofaMat, -1.55, 0.21, 0);
    add(new THREE.BoxGeometry(0.22, 0.6, 2.2), this.sofaMat, -1.12, 0.6, 0);
    for (const z of [-1.0, 1.0]) add(new THREE.BoxGeometry(0.9, 0.58, 0.2), this.sofaMat, -1.55, 0.29, z);
    for (const z of [-0.5, 0.5]) box('fabric', 0xf2f2ee, -1.6, 0.48, z, 0.7, 0.12, 0.9);
    box('fabric', 0xb79b7a, -2.8, 0.006, 0, 2.2, 0.012, 2.6);
    box('gloss', 0x5e4636, -2.8, 0.4, 0, 0.6, 0.05, 1.0);
    for (const [dx, dz] of [[-0.25, -0.45], [0.25, -0.45], [-0.25, 0.45], [0.25, 0.45]]) box('metal', 0x2b2b2e, -2.8 + dx, 0.19, dz, 0.04, 0.38, 0.04);
    box('wood', 0x6b4b33, -3.3, 1.0, -hz + 0.2, 1.6, 2.0, 0.36);
    const rnd = mulberry(7);
    for (const y of [0.3, 0.75, 1.2, 1.65]) for (let k = 0; k < 9; k++) box('paint', [0x7a1d1d, 0x1f3f8f, 0x2e5d4b, 0xc9a227, 0x5b2a86][k % 5], -3.95 + k * 0.16, y + 0.13, -hz + 0.26, 0.06 + rnd() * 0.05, 0.24 + rnd() * 0.06, 0.22);
    cyl('metal', 0x2b2b2e, -0.7, 0.75, -1.9, 0.015, 0.015, 1.5, 6);
    b.add('noite', this.lampMat, new THREE.CylinderGeometry(0.14, 0.2, 0.26, 14), { x: -0.7, y: 1.55, z: -1.9 }, 0xffffff);
    cyl('paint', 0xd9d4ca, -hx + 0.4, 0.22, hz - 0.4, 0.2, 0.15, 0.44);
    for (let k = 0; k < 6; k++) sph('fabric', [0x3d7a2c, 0x4f8c36][k % 2], -hx + 0.4 + Math.cos(k) * 0.15, 0.75 + (k % 3) * 0.16, hz - 0.4 + Math.sin(k) * 0.15, 0.2, 1.3);
    // ---- cozinha e jantar
    box('paint', 0xf3efe6, hx - 0.3, 0.43, -1.4, 0.6, 0.86, 4.0);
    box('gloss', 0x2f2f33, hx - 0.32, 0.885, -1.4, 0.66, 0.05, 4.05);
    box('metal', 0xb8bec4, hx - 0.32, 0.9, -0.6, 0.45, 0.02, 0.7);
    box('gloss', 0x111214, hx - 0.32, 0.91, -2.6, 0.55, 0.01, 0.7);
    box('paint', 0xf3efe6, hx - 0.18, 1.9, -2.6, 0.35, 0.7, 1.6);
    box('metal', 0xc9ced3, hx - 0.36, 0.92, 1.35, 0.7, 1.84, 0.8);              // geladeira
    box('metal', 0x6f757b, hx - 0.73, 1.05, 1.1, 0.03, 0.5, 0.03);
    box('wood', 0x8b6a4e, 2.0, 0.75, -1.0, 1.5, 0.05, 0.9);
    for (const [dx, dz] of [[-0.65, -0.38], [0.65, -0.38], [-0.65, 0.38], [0.65, 0.38]]) box('wood', 0x6b4b33, 2.0 + dx, 0.37, -1.0 + dz, 0.05, 0.74, 0.05);
    for (const [x, z] of [[1.6, -1.75], [2.4, -1.75], [1.6, -0.25], [2.4, -0.25]]) { box('wood', 0x6b4b33, x, 0.45, z, 0.42, 0.05, 0.42); box('wood', 0x6b4b33, x, 0.72, z + (z < -1 ? -0.2 : 0.2), 0.42, 0.5, 0.04); }
    cyl('gloss', 0xf4f1ea, 2.0, 0.81, -1.0, 0.16, 0.09, 0.07, 14);
    for (const [dx, c] of [[-0.05, 0xe63946], [0.05, 0xffd166], [0, 0x7ac74f]]) sph('gloss', c, 2.0 + dx, 0.87, -1.0 + dx, 0.055);
    b.add('noite', this.lampMat, new THREE.CylinderGeometry(0.12, 0.32, 0.22, 16), { x: 2.0, y: 2.1, z: -1.0 }, 0xffffff);
    cyl('metal', 0x2b2b2e, 2.0, 2.5, -1.0, 0.006, 0.006, 0.6, 4);
    b.add('noite', this.lampMat, new THREE.CylinderGeometry(0.26, 0.24, 0.05, 16), { x: -2.2, y: H - 0.03, z: 0.2 }, 0xffffff);
    // móveis opcionais (variação entre as casas): piano ou escrivaninha com computador
    this.optA = new THREE.Group(); this.optB = new THREE.Group();
    const ba = new Batch(), bb = new Batch();
    ba.add('gloss', M.gloss, new THREE.BoxGeometry(1.5, 1.1, 0.6), { x: 1.2, y: 0.55, z: hz - 0.45 }, 0x111214);
    ba.add('gloss', M.gloss, new THREE.BoxGeometry(1.4, 0.04, 0.25), { x: 1.2, y: 0.8, z: hz - 0.85 }, 0xf4f4f2);
    ba.add('wood', M.wood, new THREE.BoxGeometry(0.8, 0.45, 0.35), { x: 1.2, y: 0.23, z: hz - 1.3 }, 0x3b2f2a);
    bb.add('wood', M.wood, new THREE.BoxGeometry(1.4, 0.05, 0.6), { x: 1.2, y: 0.75, z: hz - 0.42 }, 0x8b6a4e);
    bb.add('gloss', M.gloss, new THREE.BoxGeometry(0.6, 0.38, 0.04), { x: 1.2, y: 1.0, z: hz - 0.6 }, 0x111214);
    bb.add('glow', M.glow, new THREE.BoxGeometry(0.54, 0.32, 0.01), { x: 1.2, y: 1.0, z: hz - 0.625 }, 0x4cc9f0);
    bb.add('fabric', M.fabric, new THREE.BoxGeometry(0.5, 0.08, 0.5), { x: 1.2, y: 0.47, z: hz - 1.05 }, 0x2b2b2e);
    ba.build(this.optA); bb.build(this.optB);
    this.group.add(this.optA, this.optB);
    b.build(this.group, { noShadow: ['noite', 'glow'] });
    // quadros (trocam de textura entre as casas)
    this.paintTex = ['sunset', 'abstract', 'still', 'beach', 'castle'].map((k) => paintingTexture(k, 1.4));
    this.painting = add(new THREE.PlaneGeometry(1.1, 0.8), new THREE.MeshStandardMaterial({ map: this.paintTex[0], color: this.paintTex[0] ? 0xffffff : 0x8b6a4e, roughness: 0.8 }), 0.9, 1.6, -hz + 0.03);
    box('wood', 0x3b2f2a, 0.9, 1.6, -hz + 0.015, 1.2, 0.9, 0.02);
    // moradores (2 sentados no sofá, 2 em pé na cozinha): 1 aparece por casa, ou ninguém
    this.residents = [];
    const r2 = mulberry(31);
    for (let i = 0; i < 4; i++) {
      const sit = i < 2;
      const g = createStaticHumanoid(randomAppearance(r2), sit ? { ...poseFor('sit', 0), armL: -0.9, armR: -0.95 } : poseFor('idle', 0.4 * i));
      const k = 1;
      if (sit) { g.position.set(-1.6, 0.48 - 0.92 * k + 0.04, i ? 0.5 : -0.5); g.rotation.y = -Math.PI / 2; }
      else { g.position.set(3.3, 0, -0.3 + (i - 2) * 0.6); g.rotation.y = -Math.PI / 2; }
      g.visible = false;
      this.group.add(g);
      this.residents.push(g);
    }
    // física (fica sempre aqui, longe do mapa)
    const ox = I.x, oz = I.z;
    const body = (x, y, z, sx, sy, sz) => {
      if (!this.physics || !this.physics.world) return;
      const bd = new CANNON.Body({ mass: 0, material: this.physics.defaultMaterial });
      bd.addShape(new CANNON.Box(new CANNON.Vec3(sx / 2, sy / 2, sz / 2)));
      bd.position.set(ox + x, I.y + y, oz + z);
      this.physics.world.addBody(bd);
    };
    body(0, -0.1, 0, hx * 2 + 0.4, 0.2, hz * 2 + 0.4);
    body(0, H / 2, -hz - 0.1, hx * 2 + 0.4, H, 0.2);
    body(0, H / 2, hz + 0.1, hx * 2 + 0.4, H, 0.2);
    body(-hx - 0.1, H / 2, 0, 0.2, H, hz * 2);
    body(hx + 0.1, H / 2, 0, 0.2, H, hz * 2);
    body(0, H + 0.1, 0, hx * 2, 0.2, hz * 2);
    body(-1.5, 0.45, 0, 1.0, 0.9, 2.3);                  // sofá
    body(-2.8, 0.22, 0, 0.6, 0.45, 1.0);                 // mesa de centro
    body(-hx + 0.25, 0.25, 0, 0.5, 0.5, 2.0);            // rack
    body(-3.3, 1.0, -hz + 0.2, 1.6, 2.0, 0.4);           // estante
    body(hx - 0.3, 0.45, -1.4, 0.62, 0.9, 4.0);          // bancada
    body(hx - 0.36, 0.92, 1.35, 0.72, 1.84, 0.82);       // geladeira
    body(2.0, 0.38, -1.0, 1.5, 0.78, 0.9);               // mesa de jantar
    body(1.2, 0.5, hz - 0.45, 1.5, 1.0, 0.6);            // piano / escrivaninha
  }

  // ============================================================ interações
  /** Porta de casa mais perto (calçada na frente dela). */
  nearestDoor(pos, r = 1.6) {
    let best = null, bd = r;
    const tmp = this._tmp || (this._tmp = {});
    for (const H of this.houses) {
      const dx = H.h.cx - pos.x, dz = H.h.cz - pos.z;
      if (dx * dx + dz * dz > 225) continue;
      const P = this._doorPose(H, tmp);
      if (!P) continue;
      const ox = P.x + P.fx * 0.9, oz = P.z + P.fz * 0.9;
      const d = Math.hypot(pos.x - ox, pos.z - oz);
      if (d < bd && Math.abs(pos.y - P.y) < 1.6) { bd = d; best = { H, dist: d, pose: { ...P } }; }
    }
    return best;
  }

  /** O jogador está dentro do interior? */
  contains(pos) {
    const I = INTERIOR;
    return !!pos && Math.abs(pos.x - I.x) < I.hx + 1 && Math.abs(pos.z - I.z) < I.hz + 1 && pos.y > I.y - 2 && pos.y < I.y + I.h + 1;
  }

  interactions(pos) {
    if (!pos) return null;
    if (this.inside) {
      const lx = pos.x - INTERIOR.x, lz = pos.z - INTERIOR.z;
      const out = [];
      const dExit = Math.hypot(lx, lz - (INTERIOR.hz - 0.6));
      if (dExit < 1.5) out.push({ label: 'Sair da casa', dist: dExit, action: () => this.exit() });
      const dF = Math.hypot(lx - (INTERIOR.hx - 1.1), lz - 1.35);
      if (dF < 1.3 && !this._snack.has(this.inside.id)) {
        out.push({ label: 'Pegar um lanche na geladeira (+25)', dist: dF, action: () => {
          this._snack.add(this.inside.id); this.heal(25); this.toast('🍎 Você pegou uma fruta na geladeira do vizinho (+25)');
        } });
      }
      return out;
    }
    const n = this.nearestDoor(pos, 1.6);
    if (!n) return null;
    return [{ label: 'Entrar na casa', dist: n.dist, action: () => this.enter(n.H, n.pose) }];
  }

  enter(H, pose = null) {
    if (this.inside || !this.player || !H) return false;
    const P = pose || this._doorPose(H, {});
    if (!P) return false;
    this._openDoor(H, P, false);
    return this.fade(() => {
      this.inside = H;
      this.ret = { x: P.x + P.fx * 1.3, y: P.y, z: P.z + P.fz * 1.3, yaw: P.yaw };
      this.anchor.position.set(this.ret.x, P.y, this.ret.z);
      this.stats.visits++;
      this._decorate(H);
      const pl = this.player;
      pl.group.quaternion.identity();
      pl.group.rotation.set(0, Math.PI, 0);
      const x = INTERIOR.x, z = INTERIOR.z + INTERIOR.hz - 1.0;
      if (pl.placeAt) pl.placeAt(x, INTERIOR.y, z);
      if (this.onTeleport) this.onTeleport({ x, y: INTERIOR.y, z }, 0);
      if (this.onEnter) this.onEnter(H);
    }, { dur: 380, hold: 320 });
  }

  exit() {
    if (!this.inside) return false;
    const H = this.inside, R = this.ret;
    return this.fade(() => {
      const pl = this.player;
      const y = this.city ? this.city.getSurfaceHeight(R.x, R.z) : R.y;
      pl.group.quaternion.identity();
      pl.group.rotation.set(0, R.yaw, 0);
      if (pl.placeAt) pl.placeAt(R.x, y, R.z);
      this.inside = null;
      for (const g of this.residents) g.visible = false;
      this._openDoor(H, null, true);
      if (this.onTeleport) this.onTeleport({ x: R.x, y, z: R.z }, R.yaw + Math.PI);
      if (this.onExit) this.onExit(H, R);
    }, { dur: 380, hold: 320 });
  }

  /** Sai na hora (morte, missão, menu): sem tela preta. */
  reset() {
    if (this._doorAnim) this._finishDoor();
    this.inside = null;
    for (const g of this.residents) g.visible = false;
  }

  _decorate(H) {
    const s = H.seed, v = this.stats.visits;
    const wc = new THREE.Color(H.h.wallColor !== undefined ? H.h.wallColor : 0xefe6d8);
    this.wallMat.color.copy(wc).lerp(new THREE.Color(0xffffff), 0.55);
    this.sofaMat.color.setHSL(((s >>> 3) % 100) / 100, 0.35, 0.32);
    this.optA.visible = (s & 1) === 0;
    this.optB.visible = !this.optA.visible;
    const tex = this.paintTex[(s >>> 5) % this.paintTex.length];
    if (tex) this.painting.material.map = tex;
    for (const g of this.residents) g.visible = false;
    const hour = this.getHour(), night = hour < 6 || hour > 22;
    const who = (s >>> 7) % 5;                       // 0..3 = morador, 4 = ninguém em casa
    if (who < 4) this.residents[who].visible = true;
    const pick = (arr) => arr[((s >>> 11) + v) % arr.length];
    const line = who === 4 ? pick(LINES.empty) : this.isArmed() ? pick(LINES.armed) : night ? pick(LINES.night) : pick(LINES.day);
    this.lastLine = line;
    this.toast(who === 4 ? `🏠 ${line}` : `🗣️ Morador: "${line}"`);
  }

  // ======================================================== porta animada
  _openDoor(H, P, fromInside) {
    const pose = P || this._doorPose(H, {});
    if (!pose) return;
    if (this._doorAnim) this._finishDoor();
    const g = this.city && this.city._editableById ? this.city._editableById.get(H.id) : null;
    H.closed = { x: pose.x, z: pose.z };
    this._doorAnim = { H, pose: { ...pose }, t: fromInside ? 1 : 0, phase: fromInside ? 'hold' : 'open', hold: fromInside ? 0.9 : 1.4, moveRec: !(g && g.modified) };
    this._applyDoor(this._doorAnim);
  }

  _updateDoor(dt) {
    const A = this._doorAnim;
    if (!A) return;
    if (A.phase === 'open') { A.t = Math.min(1, A.t + dt / 0.35); if (A.t >= 1) A.phase = 'hold'; }
    else if (A.phase === 'hold') { A.hold -= dt; if (A.hold <= 0) A.phase = 'close'; }
    else { A.t = Math.max(0, A.t - dt / 0.5); if (A.t <= 0) { this._finishDoor(); return; } }
    this._applyDoor(A);
  }

  _applyDoor(A) {
    const H = A.H, r = H.rec, P = A.pose, w = r.sx;
    const e = A.t * A.t * (3 - 2 * A.t), a = -1.35 * e;      // abre para fora
    if (A.moveRec && this.city && this.city.refreshInstanceRecord) {
      const yaw = H.orig.ry;
      const ux = Math.cos(yaw), uz = -Math.sin(yaw);
      const hx = H.orig.x - ux * (w / 2), hz = H.orig.z - uz * (w / 2);   // dobradiça (borda esquerda)
      const dyaw = yaw + a;
      r.x = hx + Math.cos(dyaw) * (w / 2);
      r.z = hz - Math.sin(dyaw) * (w / 2);
      r.ry = yaw + a;
      this.city.refreshInstanceRecord(r);
    }
    const D = this.doorway;
    D.visible = A.t > 0.02;
    D.position.set(P.x - P.fx * 0.035, P.y + 1.075, P.z - P.fz * 0.035);
    D.rotation.set(0, P.yaw, 0);
    D.scale.set(w, 2.15, 1);
  }

  _finishDoor() {
    const A = this._doorAnim;
    if (!A) return;
    const r = A.H.rec, o = A.H.orig;
    if (A.moveRec) {
      r.x = o.x; r.z = o.z; r.ry = o.ry;
      if (this.city && this.city.refreshInstanceRecord) this.city.refreshInstanceRecord(r);
    }
    this.doorway.visible = false;
    this._doorAnim = null;
  }

  // ============================================================== câmera / quadro
  /** Câmera presa dentro da sala (gancho do OrbitCameraRig). */
  capCamera(target, dir, dist) {
    const I = INTERIOR;
    let best = dist;
    const axes = [[dir.x, target.x - I.x, I.hx], [dir.y, target.y - I.y - I.h / 2, I.h / 2], [dir.z, target.z - I.z, I.hz]];
    for (const [d, o, half] of axes) {
      if (Math.abs(d) < 1e-6) continue;
      const lim = d > 0 ? (half - 0.06 - o) / d : (-half + 0.06 - o) / d;
      if (lim < best) best = lim;
    }
    return best - 0.18;
  }

  update(dt) {
    this.time += dt;
    this._updateDoor(dt);
    // o interior só é desenhado com o jogador lá dentro (a câmera olhando para o norte o alcançaria)
    const want = !!this.inside;
    if (this.group.visible !== want) this.group.visible = want;
    if (!this.inside) return;
    const h = this.getHour();
    const day = h > 6.5 && h < 18 ? 1 : h > 5.5 && h < 19 ? 0.5 : 0;
    this.viewMat.color.setRGB(0.1 + 0.52 * day, 0.13 + 0.62 * day, 0.25 + 0.72 * day);
    if (this.lights) this.lights.request([[INTERIOR.x - 2.2, INTERIOR.y + 2.3, INTERIOR.z + 0.2], [INTERIOR.x + 2.0, INTERIOR.y + 2.2, INTERIOR.z - 1.0]], 15);
    const k = Math.sin(this.time * 0.8) * 0.25;
    for (const g of this.residents) if (g.visible) g.rotation.y = -Math.PI / 2 + k * 0.3;
  }
}

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
