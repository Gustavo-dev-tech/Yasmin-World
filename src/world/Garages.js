import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { Batch, kitMaterials } from './ShopKit.js';

// =============================================================================
// Garages — as garagens das casas dos moradores abrem e fecham.
// -----------------------------------------------------------------------------
// A garagem da cidade é uma caixa maciça (InstancedMesh + corpo físico). Para abrir, a
// caixa some (escala 0 no registro da instância) e no lugar entra uma "casca" oca do
// mesmo tamanho e da mesma cor (paredes, piso, bancada, prateleiras e luz), e o portão
// enrola para cima. Ao fechar, tudo volta. 3 cascas reaproveitadas (nada é criado ou
// destruído durante o jogo). E na frente do portão abre/fecha; de vez em quando um
// vizinho abre a garagem sozinho e fecha depois.
// =============================================================================

const W = 4.2, D = 6, H = 2.9, DW = 3.3, DH = 2.3, T = 0.15;
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler();

export class Garages {
  constructor({ scene, physics = null, city = null } = {}) {
    this.scene = scene;
    this.physics = physics;
    this.city = city;
    this.onChange = null;          // corpos mudaram: o trânsito relê os obstáculos
    this.toast = () => {};
    this.time = 0;
    this.list = [];
    this._ambT = 18;
    this.stats = { opened: 0, closed: 0 };
    const recs = (city && city._houseRecords) || [];
    for (const h of recs) {
      if (!h.hasGarage || !h.garageRec || !h.garageDoorRec || h.reserved) continue;
      const g = h.garageRec, d = h.garageDoorRec;
      this.list.push({ h, id: h.id, gRec: g, dRec: d, orig: { sx: g.sx, sy: g.sy, sz: g.sz, dsy: d.sy, drel: d.rel }, t: 0, open: false, shell: null, closeT: 0, by: null });
    }
    this.shells = [];
    for (let i = 0; i < 3; i++) this.shells.push(this._makeShell(i));
  }

  _makeShell(i) {
    const M = kitMaterials();
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xe8dcc8, roughness: 0.9 });
    const group = new THREE.Group();
    group.name = `garagem-oca-${i}`;
    group.visible = false;
    const add = (sx, sy, sz, x, y, z, mat = wallMat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
      m.position.set(x, y, z);
      m.castShadow = m.receiveShadow = true;
      group.add(m);
      return m;
    };
    const zf = D / 2, zb = -D / 2;
    add(T, H, D, -W / 2 + T / 2, H / 2, 0);                    // parede esquerda
    add(T, H, D, W / 2 - T / 2, H / 2, 0);                     // parede direita
    add(W, H, T, 0, H / 2, zb + T / 2);                        // fundo
    const pier = (W - DW) / 2;
    add(pier, H, T, -W / 2 + pier / 2, H / 2, zf - T / 2);     // pilares da frente
    add(pier, H, T, W / 2 - pier / 2, H / 2, zf - T / 2);
    add(DW, H - DH, T, 0, DH + (H - DH) / 2, zf - T / 2);      // verga sobre o portão
    add(W - 0.02, 0.05, D - 0.02, 0, H - 0.03, 0, new THREE.MeshStandardMaterial({ color: 0xe9e6df, roughness: 0.95 }));   // forro
    const b = new Batch();
    const box = (key, col, x, y, z, sx, sy, sz) => b.add(key, M[key], new THREE.BoxGeometry(sx, sy, sz), { x, y, z }, col);
    box('paint', 0x8f8c85, 0, 0.012, 0, W - 0.3, 0.02, D - 0.3);                          // piso
    box('wood', 0x8b6a4e, 0, 0.9, zb + 0.5, 2.4, 0.06, 0.6);                              // bancada
    for (const x of [-1.1, 1.1]) box('metal', 0x3a3d42, x, 0.45, zb + 0.5, 0.05, 0.9, 0.5);
    box('wood', 0x9b7653, 0, 1.6, zb + 0.17, 2.4, 0.9, 0.02);                             // painel de ferramentas
    for (let k = 0; k < 6; k++) box('metal', [0x3a3d42, 0xc8102e][k % 2], -0.9 + k * 0.36, 1.6, zb + 0.2, 0.05, 0.3, 0.03);
    for (const y of [0.05, 0.75, 1.45]) box('metal', 0x8d9196, -W / 2 + 0.45, y, -0.6, 0.5, 0.03, 1.6);
    for (let k = 0; k < 4; k++) box('paint', [0xc9a66b, 0xb08d57][k % 2], -W / 2 + 0.45, 0.3 + Math.floor(k / 2) * 0.7, -1.0 + (k % 2) * 0.8, 0.4, 0.4, 0.5);
    for (let k = 0; k < 3; k++) b.add('metal', M.metal, new THREE.CylinderGeometry(0.12, 0.12, 0.24, 12), { x: W / 2 - 0.4, y: 0.12, z: 1.2 + k * 0.3 }, [0xe63946, 0x2a6fb5, 0xffffff][k]);
    b.add('glow', M.glow, new THREE.BoxGeometry(0.12, 0.04, 1.2), { x: 0, y: H - 0.08, z: 0 }, 0xf4f8ff);
    b.build(group);
    if (this.scene) this.scene.add(group);
    // corpos (paredes + pilares), guardados longe até a casca ser usada
    const bodies = [];
    const specs = [[T, H, D, -W / 2 + T / 2, 0], [T, H, D, W / 2 - T / 2, 0], [W, H, T, 0, zb + T / 2], [pier, H, T, -W / 2 + pier / 2, zf - T / 2], [pier, H, T, W / 2 - pier / 2, zf - T / 2]];
    if (this.physics && this.physics.world) {
      for (const [sx, sy, sz, x, z] of specs) {
        const bd = new CANNON.Body({ mass: 0, material: this.physics.defaultMaterial });
        bd.addShape(new CANNON.Box(new CANNON.Vec3(sx / 2, sy / 2, sz / 2)));
        bd.position.set(0, -9999, 0);
        bd.local = { x, y: sy / 2, z };
        this.physics.world.addBody(bd);
        bodies.push(bd);
      }
    }
    return { group, wallMat, bodies, used: null };
  }

  /** Centro (chão), rumo e frente da garagem, lidos do que está desenhado. */
  _pose(G, out = {}) {
    const r = G.gRec;
    const hiddenBySelf = G.shell && r.sx === 0;
    if (hiddenBySelf) { Object.assign(out, G.pose); return out; }
    r.mesh.getMatrixAt(r.i, _m);
    _m.decompose(_p, _q, _s);
    if (_s.x < 1e-3) return null;
    _e.setFromQuaternion(_q, 'YXZ');
    out.x = _p.x; out.z = _p.z;
    out.y = _p.y - _s.y * 0.5;            // chão da garagem (a caixa é unitária escalada)
    out.yaw = _e.y; out.fx = Math.sin(_e.y); out.fz = Math.cos(_e.y);
    return out;
  }

  // ============================================================ interações
  nearest(pos, r = 2.8) {
    let best = null, bd = r;
    const tmp = this._tmp || (this._tmp = {});
    for (const G of this.list) {
      const dx = G.h.cx - pos.x, dz = G.h.cz - pos.z;
      if (dx * dx + dz * dz > 300) continue;
      const P = this._pose(G, tmp);
      if (!P) continue;
      const ox = P.x + P.fx * (D / 2 + 1.3), oz = P.z + P.fz * (D / 2 + 1.3);
      const d = Math.hypot(pos.x - ox, pos.z - oz);
      if (d < bd && Math.abs(pos.y - P.y) < 1.8) { bd = d; best = { G, dist: d }; }
    }
    return best;
  }

  interactions(pos) {
    if (!pos) return null;
    const n = this.nearest(pos, 2.8);
    if (!n) return null;
    const G = n.G;
    const blockedBy = (g) => !!this._lastCtx && this._occupied(g, this._lastCtx);
    return [{
      label: G.open ? 'Fechar o portão da garagem' : 'Abrir o portão da garagem do vizinho', dist: n.dist + 0.2,
      action: () => (G.open ? this.close(G, { manual: true, blockedBy }) : this.open(G, { by: 'player' })),
    }];
  }

  // ============================================================ abrir / fechar
  open(G, { by = 'player' } = {}) {
    if (G.open) return true;
    if (!G.shell) {
      let sh = this.shells.find((s) => !s.used);
      if (!sh) {
        // todas em uso: fecha na hora a garagem aberta há mais tempo (que ninguém está usando)
        const victim = this.list.filter((o) => o.shell && o !== G && o.by !== 'player-in').sort((a, b) => a.openedAt - b.openedAt)[0];
        if (!victim) return false;
        this._detach(victim);
        sh = this.shells.find((s) => !s.used);
        if (!sh) return false;
      }
      const P = this._pose(G, {});
      if (!P) return false;
      this._attach(G, sh, P);
    }
    G.open = true;
    G.by = by;
    G.openedAt = this.time;
    G.closeT = by === 'player' ? 45 : 25 + Math.random() * 30;
    this.stats.opened++;
    return true;
  }

  close(G, { manual = false, blockedBy = null } = {}) {
    if (!G.open) return true;
    if (blockedBy && blockedBy(G)) { if (manual) this.toast('🚗 Tem alguma coisa no caminho do portão'); return false; }
    G.open = false;
    return true;
  }

  _attach(G, sh, P) {
    sh.used = G;
    G.shell = sh;
    G.pose = { ...P };
    sh.wallMat.color.set(G.h.wallColor !== undefined ? G.h.wallColor : 0xe8dcc8);
    sh.group.position.set(P.x, P.y, P.z);
    sh.group.rotation.set(0, P.yaw, 0);
    sh.group.visible = true;
    sh.group.updateMatrixWorld(true);
    const c = Math.cos(P.yaw), s = Math.sin(P.yaw);
    for (const bd of sh.bodies) {
      const L = bd.local;
      bd.position.set(P.x + L.x * c + L.z * s, P.y + L.y, P.z - L.x * s + L.z * c);
      bd.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), P.yaw);
      bd.aabbNeedsUpdate = true;
    }
    // some a caixa maciça (e o corpo dela)
    const r = G.gRec;
    r.sx = 0; r.sy = 0; r.sz = 0;
    if (this.city && this.city.refreshInstanceRecord) this.city.refreshInstanceRecord(r);
    this._changed();
  }

  _detach(G) {
    const sh = G.shell;
    const r = G.gRec, o = G.orig;
    r.sx = o.sx; r.sy = o.sy; r.sz = o.sz;
    if (this.city && this.city.refreshInstanceRecord) this.city.refreshInstanceRecord(r);
    G.t = 0; G.open = false;
    this._writeDoor(G);
    if (sh) {
      sh.used = null;
      sh.group.visible = false;
      for (const bd of sh.bodies) { bd.position.set(0, -9999, 0); bd.aabbNeedsUpdate = true; }
    }
    G.shell = null;
    this.stats.closed++;
    this._changed();
  }

  _writeDoor(G) {
    const d = G.dRec, o = G.orig;
    const e = G.t * G.t * (3 - 2 * G.t);
    d.sy = o.dsy * (1 - e) + 0.22 * e;
    d.rel = o.drel + (o.dsy - d.sy) / 2;
    if (this.city && this.city.refreshInstanceRecord) this.city.refreshInstanceRecord(d);
  }

  _changed() { if (this.onChange) this.onChange(); }

  /** Algo dentro da garagem ou no vão do portão (jogador, carro). */
  _occupied(G, ctx) {
    if (!G.pose) return false;
    const P = G.pose, c = Math.cos(P.yaw), s = Math.sin(P.yaw);
    // pad = folga nas laterais; front = quanto conta para fora do portão
    const inside = (x, z, pad, front) => {
      const dx = x - P.x, dz = z - P.z;
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      return Math.abs(lx) < W / 2 + pad && lz > -D / 2 - pad && lz < D / 2 + front;
    };
    // jogador: só dentro da garagem (ou em cima da linha do portão); carro: também meio para fora
    if (ctx.playerPos && inside(ctx.playerPos.x, ctx.playerPos.z, 0.2, 0.45)) return true;
    for (const v of ctx.vehicles || []) if (v.active && inside(v.x, v.z, 1.0, 2.2)) return true;
    return false;
  }

  /** ctx: { playerPos, vehicles } */
  update(dt, ctx = {}) {
    this.time += dt;
    this._lastCtx = ctx;
    const pp = ctx.playerPos;
    for (const G of this.list) {
      if (!G.shell) continue;
      // fecha sozinha depois de um tempo (se ninguém estiver dentro nem no vão)
      if (G.open) {
        G.closeT -= dt;
        const far = !pp || Math.hypot(pp.x - G.pose.x, pp.z - G.pose.z) > 9;
        if (G.closeT <= 0 && far && !this._occupied(G, ctx)) G.open = false;
      } else if (this._occupied(G, ctx) && G.t > 0.3) {
        G.open = true;        // não fecha em cima de ninguém
      }
      const tgt = G.open ? 1 : 0;
      if (G.t !== tgt) {
        G.t = Math.max(0, Math.min(1, G.t + Math.sign(tgt - G.t) * dt * 0.6));
        this._writeDoor(G);
        if (G.t === 0 && !G.open) this._detach(G);
      }
    }
    // vizinhos: de vez em quando uma garagem perto (mas fora do alcance) abre sozinha
    this._ambT -= dt;
    if (this._ambT <= 0 && pp) {
      this._ambT = 20 + Math.random() * 25;
      const cand = this.list.filter((G) => !G.open && !G.shell && Math.hypot(G.h.cx - pp.x, G.h.cz - pp.z) > 22 && Math.hypot(G.h.cx - pp.x, G.h.cz - pp.z) < 85);
      if (cand.length && this.shells.some((s) => !s.used)) this.open(cand[Math.floor(Math.random() * cand.length)], { by: 'vizinho' });
    }
  }

  get openCount() { return this.list.filter((G) => G.open).length; }
}
