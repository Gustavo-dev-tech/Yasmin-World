import * as THREE from 'three';
import { LAYOUT } from './CityLayout.js';
import { createStaticHumanoid, poseFor } from './Humanoid.js';
import { Storage } from '../utils/Storage.js';
import { WEAPONS, WEAPON_ORDER } from './WeaponSystem.js';
import { buildProceduralWeapon } from './WeaponModels.js';
import { Batch, kitMaterials, canvasTexture, texturedPlane } from './ShopKit.js';

// =============================================================================
// GunShop — "ARSENAL · armas & munição" (avenida oeste), no lugar das armas jogadas no mapa
// -----------------------------------------------------------------------------
// Visual de loja de armas americana (estilo Ammu-Nation): fachada de concreto escuro,
// faixa vermelha, letreiro branco em caixa-alta, grades nas vitrines. Dentro: piso de
// concreto, painéis perfurados com armas expostas, balcão de vidro com pistolas, estantes
// de munição, alvos de papel, bandeira de "proibido menores", vendedor atrás do balcão.
// Comprar: pare no balcão -> catálogo (armas e munição) com o dinheiro do jogo.
// =============================================================================

export const GUNSHOP_COUNTER_ZONE = { lx: 0, lz: 2.6, r: 1.9 };
export const GUNSHOP_BRAND = 'ARSENAL';

const C = {
  concrete: 0x6f7073, concreteDark: 0x3d3e41, wall: 0xd9d6cf, red: 0xb3191c, black: 0x161718,
  steel: 0x9aa0a6, peg: 0xc9b48f, glass: 0xa9c9d9, ammoG: 0x3f5f2f, ammoR: 0x8e2a22, ammoY: 0xc9a227, white: 0xf2f2f0,
};

export class GunShop {
  constructor({ scene, physics = null, city = null, weapons = null } = {}) {
    this.scene = scene;
    this.physics = physics;
    this.city = city;
    this.weapons = weapons;
    this.def = { ...LAYOUT.gunShop };
    this.shopActive = false;
    this.closedByUser = false;
    this.inside = false;
    this.group = new THREE.Group();
    this.group.name = 'LojaARSENAL';
    this._t = 0;
    this.stats = { pieces: 0, meshes: 0 };
    const d = this.def;
    this.base = this.city ? this.city.getSurfaceHeight(d.x, d.z) : 0;
    this.group.position.set(d.x, this.base, d.z);
    this._build();
    if (this.scene) this.scene.add(this.group);
    this.counterPos = new THREE.Vector3(d.x + GUNSHOP_COUNTER_ZONE.lx, this.base, d.z + GUNSHOP_COUNTER_ZONE.lz);
    this.doorPos = new THREE.Vector3(d.x, this.base, d.z - d.d / 2 - 1.5);
    this._buildUI();
  }

  // ---------------------------------------------------------------- compra
  buy(type, kind = 'arma') {
    if (!this.weapons) return { ok: false, msg: 'Sistema de armas indisponível' };
    const r = this.weapons.buy(type, kind);
    if (r.ok) this._say(kind === 'arma' ? 'Boa escolha. Use com responsabilidade.' : 'Munição na sacola!');
    this._renderUI(r.msg, r.ok);
    return r;
  }

  open() {
    this.shopActive = true;
    if (this._ui) { this._ui.classList.remove('hidden'); this._renderUI(); }
  }

  close() {
    this.shopActive = false;
    this.closedByUser = true;
    if (this._ui) this._ui.classList.add('hidden');
  }

  update(playerPos, dt = 1 / 60) {
    this._t += dt;
    const d = this.def;
    const lx = playerPos.x - d.x, lz = playerPos.z - d.z;
    const inside = Math.abs(lx) < d.w / 2 - 0.3 && Math.abs(lz) < d.d / 2 - 0.3;
    if (inside && !this.inside && !this.blocked) this._say(`Bem-vindo(a) ao ${GUNSHOP_BRAND}. Armas e munição no balcão.`);
    this.inside = inside;
    if (this.clerk) {
      const j = this.clerk.userData.joints;
      const target = inside ? Math.atan2(playerPos.x - d.x, playerPos.z - (d.z + 4.2)) - Math.PI : 0;
      j.head.rotation.y = THREE.MathUtils.lerp(j.head.rotation.y, THREE.MathUtils.clamp(target, -0.9, 0.9), 0.1);
      j.armR.rotation.x = poseFor('idle', this._t).armR;
    }
    // blocked: vendedor assaltado ou morto (ShopCrime) — o balcão não vende
    const atCounter = !this.blocked && Math.hypot(playerPos.x - this.counterPos.x, playerPos.z - this.counterPos.z) < GUNSHOP_COUNTER_ZONE.r;
    if (atCounter) {
      if (!this.shopActive && !this.closedByUser) this.open();
    } else {
      this.closedByUser = false;
      if (this.shopActive) { this.shopActive = false; if (this._ui) this._ui.classList.add('hidden'); }
    }
  }

  _say(text) {
    const el = typeof document !== 'undefined' ? document.getElementById('game-toast') : null;
    if (!el) return;
    el.textContent = `🔫 ${GUNSHOP_BRAND}: ${text}`;
    el.style.display = 'block';
    clearTimeout(this._sayTimer);
    this._sayTimer = setTimeout(() => { el.style.display = 'none'; }, 3000);
  }

  // -------------------------------------------------------------------- UI
  _buildUI() {
    if (typeof document === 'undefined') return;
    const ui = document.createElement('div');
    ui.id = 'gun-shop-ui';
    ui.className = 'hidden';
    document.body.appendChild(ui);
    this._ui = ui;
    ui.addEventListener('click', (e) => {
      const b = e.target.closest('[data-buy]');
      if (b) { this.buy(b.dataset.buy, b.dataset.kind); return; }
      if (e.target.closest('[data-close]')) this.close();
    });
    window.addEventListener('keydown', (e) => { if (this.shopActive && (e.key === 'Escape' || e.key === 'Backspace')) { e.preventDefault(); this.close(); } });
  }

  _renderUI(msg = '', ok = true) {
    if (!this._ui) return;
    const w = this.weapons;
    const rows = WEAPON_ORDER.map((t) => {
      const d = WEAPONS[t];
      const owned = w && w.inventory[t];
      const ammo = owned && !d.melee ? `<span class="gs-ammo">${w._ammoText(t)}</span>` : '';
      const buyBtn = !owned || d.throwable
        ? `<button data-buy="${t}" data-kind="arma">${d.throwable ? 'Comprar 1' : 'Comprar'} <b>$${d.price}</b></button>` : '<span class="gs-owned">✔ Sua</span>';
      const ammoBtn = owned && !d.melee && !d.throwable ? `<button data-buy="${t}" data-kind="municao">Munição <b>$${d.ammoPrice}</b></button>` : '';
      return `<div class="gs-row${owned ? ' owned' : ''}"><div class="gs-ic">${d.icon}</div><div class="gs-info"><div class="gs-name">${d.name}</div>`
        + `<div class="gs-meta">${d.melee ? 'Corpo a corpo' : d.throwable ? `Explosão de ${d.radius} m` : `Dano ${d.damage}${d.pellets > 1 ? `×${d.pellets}` : ''} · pente ${d.mag} · ${d.auto ? 'automática' : 'semi'}`}</div></div>${ammo}<div class="gs-btns">${buyBtn}${ammoBtn}</div></div>`;
    }).join('');
    this._ui.innerHTML = `<div class="gs-card"><div class="gs-head"><div class="gs-brand">${GUNSHOP_BRAND}<small>ARMAS & MUNIÇÃO</small></div>`
      + `<div class="gs-money">$${Storage.getMoney().toLocaleString('pt-BR')}</div></div><div class="gs-list">${rows}</div>`
      + `<div class="gs-msg ${ok ? 'ok' : 'err'}">${msg}</div><div class="gs-foot"><span>TAB: roda de armas · botão direito: mirar</span><button data-close>Sair (Esc)</button></div></div>`;
  }

  // ----------------------------------------------------------------- prédio
  _build() {
    const { w, d } = this.def;
    const H = 4.8, T = 0.3, z0 = -d / 2, zb = d / 2, xr = w / 2;
    const M = kitMaterials();
    const B = new Batch();
    const g = this.group;
    const BOX = new THREE.BoxGeometry(1, 1, 1);
    const CYL = new THREE.CylinderGeometry(1, 1, 1, 14);
    const box = (key, col, x, y, z, sx, sy, sz, rot = {}) => B.add(key, M[key], BOX, { x, y, z, sx, sy, sz, ...rot }, col);
    const cyl = (key, col, x, y, z, r, h, rot = {}) => B.add(key, M[key], CYL, { x, y, z, sx: r, sy: h, sz: r, ...rot }, col);
    const collide = (sx, sy, sz, x, y, z) => {
      if (this.physics) this.physics.addStaticBox({ x: sx, y: sy, z: sz }, { x: this.def.x + x, y: this.base + y, z: this.def.z + z }, 0);
    };
    // Exibe uma arma "de perfil": ry gira o cano no plano, rz deita, rx põe em pé.
    const gunOnWall = (type, x, y, z, ry, rz = 0, s = 1, rx = 0) => {
      const model = buildProceduralWeapon(type);
      model.position.set(x, y, z); model.rotation.set(rx, ry, rz); model.scale.setScalar(s);
      model.updateMatrixWorld(true);
      model.traverse((m) => { if (m.isMesh) B.add('metal', M.metal, m.geometry, m.matrixWorld.clone(), m.material.color.getHex()); });
    };

    // estrutura
    const floorTex = canvasTexture(256, 256, (c, W) => {
      c.fillStyle = '#76777a'; c.fillRect(0, 0, W, W);
      for (let i = 0; i < 900; i++) { c.fillStyle = `rgba(${i % 2 ? 255 : 0},${i % 2 ? 255 : 0},${i % 2 ? 255 : 0},0.05)`; c.fillRect((i * 97) % W, (i * 53) % W, 2, 2); }
      c.strokeStyle = 'rgba(30,30,30,0.35)'; c.lineWidth = 2; c.strokeRect(0, 0, W, W);
    }, { repeat: [5, 4] });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.4, d - 0.4).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ map: floorTex, color: floorTex ? 0xffffff : C.concrete, roughness: 0.75 }));
    floor.position.y = 0.012; floor.receiveShadow = true; g.add(floor);
    box('paint', C.white, 0, H + 0.15, 0, w, 0.3, d);
    box('paint', C.concreteDark, 0, H + 0.4, 0, w + 0.4, 0.2, d + 0.4);
    box('paint', C.wall, 0, H / 2, zb - T / 2, w, H, T); collide(w, H, T, 0, H / 2, zb - T / 2);
    for (const s of [-1, 1]) { box('paint', C.wall, s * (xr - T / 2), H / 2, 0, T, H, d); collide(T, H, d, s * (xr - T / 2), H / 2, 0); }
    box('paint', C.red, 0, 1.1, zb - T - 0.01, w - 0.6, 0.5, 0.02);                          // faixa vermelha interna
    for (const s of [-1, 1]) box('paint', C.red, s * (xr - T - 0.01), 1.1, 0, 0.02, 0.5, d - 0.6);
    for (const x of [-5, 0, 5]) box('glow', 0xf4f7ff, x, H - 0.02, 0, 0.3, 0.02, d - 3);     // luminárias industriais
    // fachada
    const doorHalf = 1.1;
    for (const s of [-1, 1]) {
      box('paint', C.concreteDark, s * (xr - 0.45), H / 2, z0 + T / 2, 0.9, H, T);
      const gx0 = doorHalf + 0.2, gx1 = xr - 0.9, gw = gx1 - gx0, gcx = s * (gx0 + gw / 2);
      box('paint', C.concreteDark, gcx, 0.45, z0 + T / 2, gw, 0.9, T);
      box('glass', C.glass, gcx, 1.9, z0 + T / 2, gw, 2.0, 0.03);
      for (let k = 0; k <= 10; k++) box('metal', C.black, gcx - gw / 2 + (k * gw) / 10, 1.9, z0 - 0.05, 0.03, 2.0, 0.03);   // grade
      for (const y of [1.0, 1.9, 2.8]) box('metal', C.black, gcx, y, z0 - 0.05, gw, 0.03, 0.03);
      box('paint', C.concreteDark, gcx, 3.8, z0 + T / 2, gw, 2.0, T);
      box('metal', C.black, s * (doorHalf + 0.05), 1.5, z0 + T / 2, 0.1, 3.0, T);
      collide(xr - doorHalf, H, T, s * (doorHalf + (xr - doorHalf) / 2), H / 2, z0 + T / 2);
    }
    box('paint', C.concreteDark, 0, 3.9, z0 + T / 2, doorHalf * 2 + 0.3, 1.8, T);
    box('glass', C.glass, -doorHalf + 0.05, 1.5, z0 + 0.6, 0.03, 2.9, 1.0);                 // folha aberta
    box('paint', C.red, 0, 3.55, z0 - 0.04, w - 0.4, 0.14, 0.08);                            // faixa vermelha
    box('paint', C.black, 0, 4.15, z0 - 0.06, w - 3, 0.95, 0.1);
    const sign = texturedPlane(w - 3.2, 0.9, this._signTexture(), C.white);
    sign.position.set(0, 4.15, z0 - 0.115); sign.rotation.y = Math.PI; g.add(sign);
    box('glow', 0xff5a4f, 0, 3.47, z0 - 0.09, w - 0.6, 0.02, 0.02);
    // alvo de papel e aviso na vitrine
    const target = texturedPlane(0.9, 1.3, this._targetTexture(), C.white);
    target.position.set(-5.2, 1.9, z0 + 0.25); target.rotation.y = Math.PI; g.add(target);

    // painéis perfurados com armas (paredes laterais e fundo)
    const peg = (x, z, ry, len) => {
      box('wood', C.peg, x, 2.3, z, ry ? 0.04 : len, 2.2, ry ? len : 0.04);
    };
    peg(-xr + T + 0.03, -0.5, 1, 9.5); peg(xr - T - 0.03, -0.5, 1, 9.5); peg(0, zb - T - 0.03, 0, 11);
    const wallGuns = ['fuzil', 'espingarda', 'sniper', 'submetralhadora', 'fuzil', 'espingarda'];
    // paredes laterais: cano ao longo de z, lateral da arma virada para o salão
    wallGuns.forEach((t, i) => {
      gunOnWall(t, -xr + T + 0.12, 3.0 - (i % 3) * 0.6, -4.6 + Math.floor(i / 3) * 4.0, 0, 0, 1.25);
      gunOnWall(wallGuns[(i + 2) % 6], xr - T - 0.12, 3.0 - (i % 3) * 0.6, -4.6 + Math.floor(i / 3) * 4.0, Math.PI, 0, 1.25);
    });
    // fundo: pistolas de perfil (cano ao longo de x) e tacos em pé
    ['pistola', 'revolver', 'pistola', 'submetralhadora', 'revolver', 'pistola'].forEach((t, i) => {
      gunOnWall(t, -4.2 + i * 1.7, 2.9, zb - T - 0.1, Math.PI / 2, 0, 1.6);
      if (i % 2 === 0) gunOnWall('taco', -3.4 + i * 1.7, 1.55, zb - T - 0.1, 0, 0, 1, -Math.PI / 2);
    });
    // estantes de munição (caixas coloridas)
    for (const s of [-1, 1]) {
      const sx = s * (xr - T - 0.45);
      for (let r = 0; r < 4; r++) {
        box('metal', C.steel, sx, 0.3 + r * 0.42, 4.0, 0.7, 0.03, 2.4);
        for (let k = 0; k < 8; k++) {
          const cols = [C.ammoG, C.ammoR, C.ammoY, C.black];
          box('paint', cols[(k + r) % 4], sx, 0.42 + r * 0.42, 3.0 + k * 0.28, 0.32, 0.2, 0.22);
        }
      }
      for (const z of [2.8, 5.2]) box('metal', C.steel, sx, 0.85, z, 0.04, 1.7, 0.04);
      collide(0.8, 1.8, 2.5, sx, 0.9, 4.0);
    }
    // caixas de granadas (cesto) e alvos
    box('wood', 0x6b5a3a, 5.6, 0.3, -3.6, 1.0, 0.6, 0.7); collide(1.0, 0.6, 0.7, 5.6, 0.3, -3.6);
    for (let k = 0; k < 6; k++) gunOnWall('granada', 5.3 + (k % 3) * 0.3, 0.65, -3.8 + Math.floor(k / 3) * 0.35, k, 0, 1.4);
    // balcão de vidro em L com pistolas dentro
    box('metal', C.black, 0, 0.45, 3.7, 6.0, 0.9, 0.9); collide(6.0, 1.05, 0.9, 0, 0.5, 3.7);
    box('glass', C.glass, 0, 1.0, 3.7, 6.0, 0.2, 0.9);
    box('metal', C.steel, 0, 1.11, 3.7, 6.06, 0.02, 0.96);
    box('glow', 0xf4f7ff, 0, 0.93, 3.7, 5.8, 0.01, 0.7);
    ['pistola', 'revolver', 'pistola', 'revolver', 'submetralhadora'].forEach((t, i) => gunOnWall(t, -2.2 + i * 1.1, 0.96, 3.7, Math.PI / 2, Math.PI / 2, 1.2));
    box('metal', 0x2b2c2e, 2.4, 1.2, 3.6, 0.42, 0.16, 0.35);                                  // caixa registradora
    box('glow', 0x9fe3c0, 2.4, 1.36, 3.5, 0.3, 0.16, 0.01, { rx: -0.35 });
    // vendedor (camisa preta, colete tático)
    this.clerk = createStaticHumanoid({ skin: 0xc68642, hair: 0x1b1b1b, shirt: 0x161718, pants: 0x3d4b2f, shoes: 0x111111, height: 1.03, longHair: false });
    this.clerk.position.set(0, 0, 4.8);
    this.clerk.rotation.y = Math.PI;
    g.add(this.clerk);
    // luz fria real (1 só)
    const light = new THREE.PointLight(0xe8f0ff, 24, 22, 1.6);
    light.position.set(0, H - 0.6, 0);
    g.add(light);
    this.stats.pieces = B.count;
    this.stats.meshes = B.build(g, { noShadow: ['glow', 'glass'] }).length;
  }

  _signTexture() {
    return canvasTexture(1536, 108, (c, W, Hh) => {
      c.fillStyle = '#161718'; c.fillRect(0, 0, W, Hh);
      c.fillStyle = '#f2f2f0'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = '900 76px Impact, "Arial Black", Arial, sans-serif';
      c.fillText('A R S E N A L', W / 2 - 120, Hh * 0.52);
      c.fillStyle = '#e0312f';
      c.font = '700 26px "Segoe UI", Arial, sans-serif';
      c.fillText('ARMAS & MUNIÇÃO', W / 2 + 430, Hh * 0.52);
      c.fillRect(W / 2 + 290, Hh * 0.2, 4, Hh * 0.6);
    });
  }

  _targetTexture() {
    return canvasTexture(180, 260, (c, W, Hh) => {
      c.fillStyle = '#f2efe6'; c.fillRect(0, 0, W, Hh);
      c.fillStyle = '#161718';
      c.beginPath(); c.arc(W / 2, 62, 34, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.moveTo(W / 2 - 70, Hh); c.quadraticCurveTo(W / 2 - 66, 112, W / 2, 104); c.quadraticCurveTo(W / 2 + 66, 112, W / 2 + 70, Hh); c.fill();
      c.strokeStyle = '#f2efe6'; c.lineWidth = 3;
      for (const r of [16, 34, 52]) { c.beginPath(); c.arc(W / 2, 170, r, 0, Math.PI * 2); c.stroke(); }
      c.fillStyle = '#e0312f'; c.beginPath(); c.arc(W / 2, 170, 7, 0, Math.PI * 2); c.fill();
    });
  }
}
