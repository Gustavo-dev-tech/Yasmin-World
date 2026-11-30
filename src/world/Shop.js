import * as THREE from 'three';
import { LAYOUT } from './CityLayout.js';
import { createStaticHumanoid, poseFor } from './Humanoid.js';
import { Storage } from '../utils/Storage.js';
import { Batch, kitMaterials, oakFloorTexture, woodGrainTexture, mirrorTexture, canvasTexture, texturedPlane } from './ShopKit.js';

// =============================================================================
// Shop — "AURA · ateliê de moda" (loja de roupas na avenida leste)
// -----------------------------------------------------------------------------
// Direção de arte (por que estas escolhas):
//  - Marca curta e fácil de ler de longe (4 letras), com serifa de alto contraste (estilo
//    das grifes de moda) e espaçamento largo; subtítulo em caixa-alta fina.
//  - Paleta de boutique: off-white (#F3EEE6), preto fosco (#151515), dourado champanhe
//    (#C8A46A) e carvalho claro. Nada de roxo/neon (lembra balada/jogo, não moda).
//  - Fachada: pedra clara, pórtico preto, faixa preta com letras douradas iluminadas por
//    trás, placa de bandeira (perpendicular) com o monograma "A" e marquise preta na porta.
//  - Interior por zonas (sem "tapetes" e sem vazios): vitrines com manequins, ilha central
//    com manequins, mesas de dobrados, arara lateral cheia com degradê de cores, parede de
//    sapatos e bolsas, provadores com cortina, espelhos, plantas, caixa com balcão de
//    carvalho e mármore, parede da marca e luz de vitrine (trilhos, pendentes, sancas).
// Tudo é agrupado em ~10 malhas (ShopKit.Batch) para não pesar.
// Comprar: pare em frente ao balcão -> abre o catálogo (#shop-ui). Dinheiro: Storage.
// =============================================================================

export const SHOP_COUNTER_ZONE = { lx: 5, lz: 2.9, r: 1.9 }; // em relação ao centro da loja
export const SHOP_BRAND = 'AURA';
const STARTER_BONUS = 300;
const TEST_BONUS = 2200; // extra para testar a loja de armas (uma vez por navegador)

const C = {
  ivory: 0xf3eee6, stone: 0xe4ddd1, greige: 0xd9d1c4, black: 0x151515, charcoal: 0x2b2b2d,
  gold: 0xc8a46a, brass: 0xb8915a, oak: 0xc69c6d, oakDark: 0x9c7348, marble: 0xf2f0ec,
  sage: 0x8a9a7b, leaf: 0x3f6b3a, leafDark: 0x2e5230, terracotta: 0xb4603f, white: 0xfafaf8,
};
// roupas em degradês (como as boutiques organizam por cor)
const GARMENTS = [
  0xf7f5f0, 0xefe9e1, 0xe3d6c3, 0xd8c7a8, 0xc7a27a, 0xb68b5e, 0x8b6b4e, 0x5e4636,
  0xd9a6a0, 0xc98f86, 0xb4603f, 0x8e3b2f, 0x6e2232, 0x4b1e2a,
  0xa7b59a, 0x8a9a7b, 0x5f7356, 0x3d4f3a,
  0x9bb0c8, 0x6e88a8, 0x4a6a8e, 0x2d405f, 0x24304a,
  0x8d8d8f, 0x5a5a5d, 0x2e2e30, 0x161616,
];

export class Shop {
  constructor(opts) {
    const o = opts && opts.isScene ? { scene: opts } : (opts || {});
    this.scene = o.scene;
    this.physics = o.physics || null;
    this.city = o.city || null;
    this.def = { ...LAYOUT.shop };
    this.shopActive = false;
    this.closedByUser = false;
    this.inside = false;
    this.group = new THREE.Group();
    this.group.name = 'LojaAURA';
    this._t = 0;
    this.stats = { pieces: 0, meshes: 0 };

    const d = this.def;
    this.base = this.city ? this.city.getSurfaceHeight(d.x, d.z) : 0;
    this.group.position.set(d.x, this.base, d.z);
    this._build();
    if (this.scene) this.scene.add(this.group);

    // posição do balcão no mundo (zona de compra) e da porta (GPS)
    this.counterPos = new THREE.Vector3(d.x + SHOP_COUNTER_ZONE.lx, this.base, d.z + SHOP_COUNTER_ZONE.lz);
    this.doorPos = new THREE.Vector3(d.x, this.base, d.z - d.d / 2 - 1.5);
    this.pad = { position: this.counterPos }; // compatibilidade

    this.shopUI = typeof document !== 'undefined' ? document.getElementById('shop-ui') : null;
    if (typeof window !== 'undefined') {
      window.fecharLoja = () => this.close();
      window.comprarRoupa = (modelo, preco) => this.buy(modelo, preco);
      if (!localStorage.getItem('game_starter_bonus')) {
        localStorage.setItem('game_starter_bonus', '1');
        Storage.addMoney(STARTER_BONUS);
      }
      if (!localStorage.getItem('game_starter_bonus2')) {
        localStorage.setItem('game_starter_bonus2', '1');
        Storage.addMoney(TEST_BONUS);
      }
    }
  }

  // ------------------------------------------------------------- compra
  /** Compra (debita do Storage) e dispara 'roupaComprada' (o UIManager troca a roupa). */
  buy(modelo, preco = 0) {
    const money = Storage.getMoney();
    const fb = typeof document !== 'undefined' ? document.getElementById('shop-feedback') : null;
    if (money < preco) {
      if (fb) {
        fb.style.color = '#b4603f';
        fb.innerText = `Saldo insuficiente: faltam $${preco - money}.`;
        setTimeout(() => { fb.innerText = ''; }, 2500);
      }
      return false;
    }
    if (preco > 0) Storage.addMoney(-preco);
    const el = typeof document !== 'undefined' ? document.getElementById('money-display') : null;
    if (el) el.innerText = `$${Storage.getMoney().toString().padStart(7, '0')}`;
    this._say(preco > 0 ? 'Ótima escolha! Ficou lindo em você.' : 'Pode levar, é cortesia da casa!');
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('roupaComprada', { detail: modelo }));
    return true;
  }

  close() {
    this.shopActive = false;
    this.closedByUser = true;
    if (typeof document !== 'undefined' && document.activeElement) document.activeElement.blur();
    if (this.shopUI) this.shopUI.classList.add('hidden');
  }

  // ------------------------------------------------------------ update
  update(playerPos, dt = 1 / 60) {
    this._t += dt;
    const d = this.def;
    const lx = playerPos.x - d.x, lz = playerPos.z - d.z;
    const inside = Math.abs(lx) < d.w / 2 - 0.3 && Math.abs(lz) < d.d / 2 - 0.3;
    if (inside && !this.inside && !this.blocked) this._say(`Olá! Bem-vindo(a) à ${SHOP_BRAND}. Quando quiser, venha ao caixa.`);
    this.inside = inside;

    if (this.attendant) {
      const j = this.attendant.userData.joints;
      const target = inside ? Math.atan2(playerPos.x - (d.x + 5), playerPos.z - (d.z + 5.4)) - Math.PI : 0;
      j.head.rotation.y = THREE.MathUtils.lerp(j.head.rotation.y, THREE.MathUtils.clamp(target, -0.9, 0.9), 0.1);
      j.torso.position.y = 0.92 + Math.sin(this._t * 1.4) * 0.004;
      j.armR.rotation.x = inside && this._t - (this._greetT || -9) < 2.5 ? -2.8 + Math.sin(this._t * 8) * 0.3 : poseFor('idle', this._t).armR;
    }

    // blocked: atendente assaltado(a) ou morto(a) (ShopCrime) — o caixa não abre
    const atCounter = !this.blocked && Math.hypot(playerPos.x - this.counterPos.x, playerPos.z - this.counterPos.z) < SHOP_COUNTER_ZONE.r;
    if (!this.shopUI) { this.shopActive = atCounter; return; }
    if (atCounter) {
      if (!this.shopActive && !this.closedByUser) {
        this.shopActive = true;
        this.shopUI.classList.remove('hidden');
      }
    } else {
      this.closedByUser = false;
      if (this.shopActive) {
        this.shopActive = false;
        this.shopUI.classList.add('hidden');
      }
    }
  }

  _say(text) {
    this._greetT = this._t;
    const el = typeof document !== 'undefined' ? document.getElementById('game-toast') : null;
    if (!el) return;
    el.textContent = `🛍️ ${SHOP_BRAND}: ${text}`;
    el.style.display = 'block';
    clearTimeout(this._sayTimer);
    this._sayTimer = setTimeout(() => { el.style.display = 'none'; }, 3000);
  }

  // ------------------------------------------------------------ construção
  _build() {
    const { w, d } = this.def;
    const H = 5.2, T = 0.3, z0 = -d / 2, zb = d / 2, xr = w / 2;
    const M = kitMaterials({ woodMap: woodGrainTexture(), mirrorMap: mirrorTexture() });
    const B = new Batch();
    const g = this.group;
    const BOX = new THREE.BoxGeometry(1, 1, 1);
    const CYL = new THREE.CylinderGeometry(1, 1, 1, 16);
    const SPH = new THREE.SphereGeometry(1, 14, 10);
    const box = (key, col, x, y, z, sx, sy, sz, rot = {}) => B.add(key, M[key], BOX, { x, y, z, sx, sy, sz, ...rot }, col);
    const cyl = (key, col, x, y, z, r, h, rot = {}) => B.add(key, M[key], CYL, { x, y, z, sx: r, sy: h, sz: r, ...rot }, col);
    const sph = (key, col, x, y, z, sx, sy = sx, sz = sx) => B.add(key, M[key], SPH, { x, y, z, sx, sy, sz }, col);
    const collide = (sx, sy, sz, x, y, z, ry = 0) => {
      if (this.physics) this.physics.addStaticBox({ x: sx, y: sy, z: sz }, { x: this.def.x + x, y: this.base + y, z: this.def.z + z }, ry);
    };
    let rnd = 12345;
    const rand = () => { rnd = (rnd * 16807) % 2147483647; return rnd / 2147483647; };

    // ================= estrutura =================
    const floorTex = oakFloorTexture([4, 3]);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.4, d - 0.4).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ map: floorTex, color: floorTex ? 0xffffff : C.oak, roughness: 0.5 }));
    floor.position.y = 0.012; floor.receiveShadow = true; g.add(floor);
    box('paint', C.white, 0, H + 0.15, 0, w, 0.3, d);                                  // teto
    box('paint', C.black, 0, H + 0.42, 0, w + 0.4, 0.24, d + 0.4);                     // platibanda
    box('paint', C.ivory, 0, H / 2, zb - T / 2, w, H, T); collide(w, H, T, 0, H / 2, zb - T / 2);
    for (const s of [-1, 1]) { box('paint', C.ivory, s * (xr - T / 2), H / 2, 0, T, H, d); collide(T, H, d, s * (xr - T / 2), H / 2, 0); }
    // rodapé de carvalho e sanca de luz no teto
    for (const s of [-1, 1]) box('wood', C.oakDark, s * (xr - T - 0.01), 0.07, 0, 0.03, 0.14, d - 0.6);
    box('wood', C.oakDark, 0, 0.07, zb - T - 0.01, w - 0.6, 0.14, 0.03);
    box('paint', C.white, 0, H - 0.12, 0, w - 2.2, 0.06, d - 2.4);                    // forro rebaixado
    box('glow', 0xfff3dc, 0, H - 0.16, 0, w - 2.4, 0.01, d - 2.6);                     // sanca (luz indireta)
    for (const x of [-5.6, 0, 5.6]) box('glow', 0xfffaf0, x, H - 0.2, -0.2, 0.18, 0.02, d - 4);  // lineares
    // trilhos com spots
    for (const x of [-7.6, 7.6]) {
      box('metal', C.black, x, H - 0.26, 0, 0.06, 0.05, d - 2.5);
      for (let z = -5; z <= 5; z += 2.5) {
        cyl('metal', C.black, x, H - 0.36, z, 0.06, 0.16, { rx: 0.5 * Math.sign(-x) });
        cyl('glow', 0xfff1d6, x + 0.02 * Math.sign(-x), H - 0.44, z, 0.045, 0.01, { rx: 0.5 * Math.sign(-x) });
      }
    }

    // ================= fachada =================
    const doorHalf = 1.3;
    for (const s of [-1, 1]) {
      box('paint', C.stone, s * (xr - 0.5), H / 2, z0 + T / 2, 1.0, H, T);                       // pilares de pedra
      for (let k = 0; k < 6; k++) box('paint', 0xd2c9bb, s * (xr - 0.5), 0.4 + k * 0.85, z0 - 0.002, 1.0, 0.015, 0.01); // juntas
      const gx0 = doorHalf + 0.25, gx1 = xr - 1.0, gw = gx1 - gx0, gcx = s * (gx0 + gw / 2);
      box('metal', C.black, gcx, 0.25, z0 + T / 2, gw, 0.5, T);                                  // base da vitrine
      box('glass', 0xbcd6e4, gcx, 1.9, z0 + T / 2, gw, 2.8, 0.03);                               // vidro
      box('metal', C.black, s * (doorHalf + 0.06), 1.9, z0 + T / 2, 0.12, 2.8, T);               // montante da porta
      box('metal', C.black, gcx, 3.32, z0 + T / 2, gw, 0.08, T);                                 // travessa
      box('glow', 0xfff4dc, gcx, 3.2, z0 + 0.5, gw - 0.2, 0.02, 0.1);                           // luz da vitrine
      box('paint', C.stone, gcx, 4.55, z0 + T / 2, gw, 1.3, T);                                  // pedra acima
      collide(xr - doorHalf, H, T, s * (doorHalf + (xr - doorHalf) / 2), H / 2, z0 + T / 2);
      // portas de vidro abertas (folhas giradas para dentro, puxador de latão)
      const hx = s * doorHalf;
      box('glass', 0xc8dde8, hx - s * 0.06, 1.55, z0 + 0.62, 0.03, 3.0, 1.15, { ry: 0 });
      box('metal', C.black, hx - s * 0.06, 0.03, z0 + 0.62, 0.05, 0.05, 1.15);
      box('metal', C.black, hx - s * 0.06, 3.07, z0 + 0.62, 0.05, 0.05, 1.15);
      cyl('metal', C.brass, hx - s * 0.1, 1.2, z0 + 1.1, 0.016, 1.1);
    }
    box('paint', C.stone, 0, 4.25, z0 + T / 2, doorHalf * 2 + 0.4, 1.9, T);                       // verga
    // faixa preta da marca (letras douradas)
    box('paint', C.black, 0, 3.78, z0 - 0.06, w - 1.2, 0.95, 0.12);
    const signTex = this._brandTexture();
    const sign = texturedPlane(9.6, 0.95, signTex, C.gold);
    sign.position.set(0, 3.78, z0 - 0.125); sign.rotation.y = Math.PI; g.add(sign);
    box('glow', 0xffe2a8, 0, 3.28, z0 - 0.13, w - 1.4, 0.02, 0.03);                             // filete de luz
    // marquise preta na porta com 3 luzes
    box('metal', C.black, 0, 3.1, z0 - 0.6, 3.6, 0.08, 1.2);
    for (const x of [-1, 0, 1]) cyl('glow', 0xfff1d6, x, 3.055, z0 - 0.65, 0.06, 0.01);
    for (const s of [-1, 1]) cyl('metal', C.black, s * 1.7, 3.3, z0 - 0.7, 0.012, 0.5, { rx: -0.9 });
    // placa de bandeira com monograma (dupla face)
    box('metal', C.black, -xr + 0.05, 3.55, z0 - 0.32, 0.06, 0.06, 0.62);
    const mono = this._monogramTexture();
    for (const s of [1, -1]) {
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.42, 32), new THREE.MeshBasicMaterial({ map: mono, color: mono ? 0xffffff : C.black, toneMapped: false }));
      disc.position.set(-xr + 0.05 + s * 0.035, 3.05, z0 - 0.65); disc.rotation.y = s * Math.PI / 2; g.add(disc);
    }
    cyl('metal', C.brass, -xr + 0.05, 3.05, z0 - 0.65, 0.44, 0.06, { rz: Math.PI / 2 });
    // vasos com buxinhos na entrada
    for (const s of [-1, 1]) {
      box('paint', C.black, s * 2.15, 0.33, z0 - 0.62, 0.62, 0.66, 0.62);
      sph('fabric', C.leaf, s * 2.15, 1.02, z0 - 0.62, 0.42, 0.4, 0.42);
      sph('fabric', C.leafDark, s * 2.15 + 0.12, 1.12, z0 - 0.52, 0.22);
    }
    // piso de pedra na soleira (faixa nivelada, não é tapete)
    box('gloss', C.stone, 0, 0.014, z0 + 0.55, doorHalf * 2 - 0.1, 0.004, 0.9);

    // ================= peças =================
    const garment = (x, y, z, ry, col, kind = 'shirt') => {
      // cabide
      B.add('metal', M.metal, new THREE.TorusGeometry(0.028, 0.004, 4, 10, Math.PI * 1.3), { x, y: y + 0.03, z, ry: ry + Math.PI / 2 }, C.brass);
      const dx = Math.cos(ry), dz = -Math.sin(ry); // eixo da largura da peça
      const P = (u, v) => [x + dx * u, y + v, z + dz * u];
      const bx = (u, v, sw, sh, sd, c, rz = 0) => { const [px, py, pz] = P(u, v); box('fabric', c, px, py, pz, sw, sh, sd, { ry, rz }); };
      const darker = new THREE.Color(col).multiplyScalar(0.8).getHex();
      if (kind === 'dress') {
        bx(0, -0.24, 0.26, 0.3, 0.06, col);
        const [px, py, pz] = P(0, -0.78);
        B.add('fabric', M.fabric, new THREE.CylinderGeometry(0.15, 0.33, 0.8, 14), { x: px, y: py, z: pz, ry, sz: 0.32 }, col);
        bx(0.11, -0.07, 0.03, 0.12, 0.02, col); bx(-0.11, -0.07, 0.03, 0.12, 0.02, col);
        return;
      }
      if (kind === 'pants') {
        bx(0, -0.06, 0.4, 0.06, 0.05, col);
        bx(0.1, -0.42, 0.18, 0.68, 0.045, col); bx(-0.1, -0.42, 0.18, 0.68, 0.045, col);
        return;
      }
      const long = kind === 'coat' ? 1.0 : kind === 'jacket' ? 0.72 : 0.62;
      box('metal', C.brass, ...P(0, -0.035), 0.42, 0.01, 0.01, { ry });
      bx(0, -0.09, 0.46, 0.06, 0.06, col);                                  // ombros
      bx(0, -0.1 - long / 2, 0.42, long, 0.05, col);                        // corpo
      bx(0.25, -0.1 - long * 0.42, 0.1, long * 0.82, 0.05, col, -0.1);      // mangas
      bx(-0.25, -0.1 - long * 0.42, 0.1, long * 0.82, 0.05, col, 0.1);
      bx(0, -0.07, 0.16, 0.05, 0.065, darker);                               // gola
      if (kind !== 'shirt') { bx(0.07, -0.3, 0.05, 0.32, 0.058, darker, 0.15); bx(-0.07, -0.3, 0.05, 0.32, 0.058, darker, -0.15); }
    };
    const stack = (x, y, z, ry, col, n = 5) => {
      for (let i = 0; i < n; i++) {
        const c = new THREE.Color(col).multiplyScalar(0.92 + rand() * 0.16).getHex();
        box('fabric', c, x + (rand() - 0.5) * 0.02, y + 0.024 + i * 0.047, z + (rand() - 0.5) * 0.02, 0.34, 0.045, 0.27, { ry: ry + (rand() - 0.5) * 0.05 });
      }
    };
    const shoePair = (x, y, z, ry, col, boot = false) => {
      for (const s of [-1, 1]) {
        const ox = Math.cos(ry) * 0.065 * s, oz = -Math.sin(ry) * 0.065 * s;
        box('fabric', 0x222222, x + ox, y + 0.012, z + oz, 0.09, 0.024, 0.26, { ry });
        sph('fabric', col, x + ox - Math.sin(ry) * 0.01, y + 0.06, z + oz, 0.048, boot ? 0.09 : 0.045, 0.12);
        if (boot) box('fabric', col, x + ox - Math.sin(ry) * 0.06, y + 0.13, z + oz - Math.cos(ry) * 0.06, 0.08, 0.2, 0.09, { ry }); // cano da bota no calcanhar
      }
    };
    const bag = (x, y, z, ry, col) => {
      box('fabric', col, x, y + 0.14, z, 0.32, 0.26, 0.13, { ry });
      B.add('metal', M.metal, new THREE.TorusGeometry(0.09, 0.008, 4, 12, Math.PI), { x, y: y + 0.27, z, ry }, C.brass);
    };
    const plant = (x, z, h = 2.0) => {
      B.add('gloss', M.gloss, new THREE.CylinderGeometry(0.3, 0.24, 0.55, 18), { x, y: 0.275, z }, 0xe9e2d8);
      cyl('wood', C.oakDark, x, 0.55 + h * 0.28, z, 0.025, h * 0.56);
      // copa cheia (folhas grandes e irregulares, tipo figueira-lira), sem "discos"
      for (let i = 0; i < 16; i++) {
        const a = i * 2.39, r = 0.12 + (i % 4) * 0.06, yy = 0.75 + h * (0.35 + (i / 16) * 0.5);
        const s = 0.13 + (i % 3) * 0.03;
        sph('fabric', [C.leaf, C.leafDark, 0x4f7a43][i % 3], x + Math.cos(a) * r, yy, z + Math.sin(a) * r, s * 1.3, s * 0.85, s);
      }
      sph('fabric', C.leaf, x, 0.75 + h * 0.86, z, 0.24, 0.26, 0.24);
    };
    const mannequin = (x, z, ry, outfit, plinthH = 0) => {
      const app = { skin: 0xf0ebe3, hair: 0xf0ebe3, shirt: outfit[0], pants: outfit[1], shoes: outfit[2] ?? 0x161616, height: 1.0, longHair: false };
      const man = createStaticHumanoid(app, poseFor(outfit[3] || 'idle', 1.1));
      man.position.set(x, plinthH, z);
      man.rotation.y = ry;
      man.updateMatrixWorld(true);
      man.traverse((m) => {
        if (!m.isMesh) return;
        const col = m.material.color.getHex();
        const key = col === app.skin ? 'gloss' : 'fabric';
        B.add(key, M[key], m.geometry, m.matrixWorld.clone(), col);
      });
      cyl('metal', C.brass, x, plinthH + 0.01, z, 0.18, 0.02);
    };

    // ================= vitrines (manequins para a rua) =================
    for (const s of [-1, 1]) {
      const cx = s * 5.6;
      box('paint', C.greige, cx, 0.15, z0 + 0.95, 6.2, 0.3, 1.3);                                 // tablado
      box('wood', C.oak, cx, 0.31, z0 + 0.95, 6.2, 0.02, 1.3);
      // vitrine aberta para dentro (sem painel cego): só um friso baixo de carvalho atrás do tablado
      box('wood', C.oakDark, cx, 0.45, z0 + 1.62, 6.2, 0.3, 0.06);
      collide(6.2, 0.6, 1.3, cx, 0.3, z0 + 0.95);
      mannequin(cx - 1.4, z0 + 0.95, Math.PI, s < 0 ? [0xb68b5e, 0x2e2e30, 0x5e4636, 'idle'] : [0xf7f5f0, 0x24304a, 0xf7f5f0, 'talk'], 0.32);
      mannequin(cx + 1.3, z0 + 1.0, Math.PI - s * 0.35, s < 0 ? [0x6e2232, 0x6e2232, 0x161616, 'talk'] : [0x8a9a7b, 0xe3d6c3, 0x8b6b4e, 'idle'], 0.32);
      if (s < 0) { cyl('paint', C.black, cx + 0.1, 0.55, z0 + 1.0, 0.25, 0.48); bag(cx + 0.1, 0.79, z0 + 1.0, 0.4, 0xb68b5e); }
      else { plant(cx + 0.05, z0 + 1.15, 1.4); }
    }

    // ================= arara lateral esquerda (degradê de cores) =================
    const railX = -xr + T + 0.42;
    for (const z of [-4.8, -1.2, 2.4]) { cyl('metal', C.black, railX, 1.0, z, 0.018, 2.0); box('metal', C.black, railX + 0.3, 2.0, z, 0.62, 0.025, 0.025); }
    cyl('metal', C.black, railX, 1.82, -1.2, 0.016, 7.4, { rx: Math.PI / 2 });
    let gi = 0;
    for (let z = -4.6; z <= 2.3; z += 0.13) {
      const kinds = ['shirt', 'shirt', 'jacket', 'shirt', 'coat', 'dress', 'pants'];
      const kind = kinds[Math.floor(gi / 7) % kinds.length];
      // arara ao longo de z: peças "de ombro" (largura em x), lado a lado como numa loja real
      garment(railX, 1.84, z, 0, GARMENTS[Math.floor(gi / 2) % GARMENTS.length], kind);
      gi++;
    }
    // prateleira alta com dobrados e caixas
    box('wood', C.oak, railX + 0.05, 2.45, -1.2, 0.5, 0.04, 7.6);
    for (let z = -4.6; z <= 2.4; z += 0.6) stack(railX + 0.05, 2.47, z, Math.PI / 2, GARMENTS[(Math.floor(z * 3) + 40) % GARMENTS.length], 4);
    // espelho de corpo inteiro entre a arara e os provadores
    box('metal', C.brass, -xr + T + 0.03, 1.4, 4.0, 0.04, 2.3, 0.9);
    box('mirror', 0xffffff, -xr + T + 0.06, 1.4, 4.0, 0.01, 2.2, 0.8);

    // ================= provadores (fundo, esquerda) =================
    for (let i = 0; i < 3; i++) {
      const fx = -8.6 + i * 1.9;
      box('wood', C.oak, fx - 0.93, 1.25, zb - T - 0.85, 0.06, 2.5, 1.7);
      box('wood', C.oak, fx, 2.5, zb - T - 0.85, 1.92, 0.08, 1.7);
      // cortina em pregas
      for (let k = 0; k < 8; k++) box('fabric', k % 2 ? C.sage : 0x7d8d6f, fx - 0.78 + k * 0.22, 1.25, zb - T - 1.7 + (k % 2) * 0.03, 0.2, 2.2, 0.05);
      cyl('metal', C.brass, fx, 2.42, zb - T - 1.72, 0.012, 1.8, { rz: Math.PI / 2 });
      box('mirror', 0xffffff, fx, 1.4, zb - T - 0.04, 0.8, 1.9, 0.01);
      box('wood', C.oakDark, fx + 0.45, 0.25, zb - T - 0.5, 0.4, 0.06, 0.3);
    }
    box('wood', C.oak, -8.6 + 2 * 1.9 + 0.93, 1.25, zb - T - 0.85, 0.06, 2.5, 1.7);
    collide(5.8, 2.5, 1.7, -6.7, 1.25, zb - T - 0.85);
    // banco de veludo em frente aos provadores
    box('fabric', C.sage, -6.7, 0.32, 3.6, 1.7, 0.2, 0.5);
    for (const s of [-1, 1]) cyl('metal', C.brass, -6.7 + s * 0.75, 0.11, 3.6, 0.02, 0.22);
    collide(1.7, 0.45, 0.5, -6.7, 0.22, 3.6);

    // ================= ilha central com manequins + pendentes =================
    cyl('paint', C.ivory, -2.6, 0.17, -1.6, 1.15, 0.34);
    cyl('wood', C.oak, -2.6, 0.35, -1.6, 1.15, 0.02);
    collide(2.2, 0.6, 2.2, -2.6, 0.3, -1.6);
    mannequin(-2.6, -2.25, Math.PI, [0x2d405f, 0xd8c7a8, 0x5e4636, 'idle'], 0.36);
    mannequin(-3.2, -1.15, -Math.PI * 0.4, [0xd9a6a0, 0xd9a6a0, 0xf7f5f0, 'talk'], 0.36);
    mannequin(-2.0, -1.1, Math.PI * 0.4, [0x161616, 0x161616, 0x161616, 'idle'], 0.36);
    for (const [px, pz, h] of [[-3.0, -1.4, 3.6], [-2.4, -1.9, 3.85], [-2.2, -1.2, 3.4]]) {
      cyl('metal', C.black, px, (H + h) / 2, pz, 0.004, H - h);
      cyl('metal', C.brass, px, h + 0.08, pz, 0.07, 0.08);
      sph('glow', 0xfff0d0, px, h - 0.06, pz, 0.15);
    }
    // mesas de dobrados (ninho: alta + baixa)
    const table = (x, z, tw, td, th) => {
      box('wood', C.oak, x, th - 0.025, z, tw, 0.05, td);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) box('metal', C.black, x + sx * (tw / 2 - 0.06), (th - 0.05) / 2, z + sz * (td / 2 - 0.06), 0.035, th - 0.05, 0.035);
      collide(tw, th, td, x, th / 2, z);
    };
    table(2.1, -3.4, 2.1, 0.9, 0.82); table(2.9, -2.35, 1.5, 0.8, 0.58);
    [[1.4, -3.4], [2.1, -3.4], [2.8, -3.4]].forEach(([x, z], i) => stack(x, 0.82, z, 0, GARMENTS[3 + i * 2], 6));
    [[2.4, -2.35], [3.3, -2.35]].forEach(([x, z], i) => stack(x, 0.58, z, 0.1, GARMENTS[15 + i * 2], 4));
    bag(3.55, 0.58, -2.15, -0.5, 0x5e4636);
    // arara solta (face frontal) perto das mesas
    for (const s of [-1, 1]) cyl('metal', C.black, 6.0 + s * 0.9, 0.85, -3.6, 0.018, 1.7);
    cyl('metal', C.black, 6.0, 1.7, -3.6, 0.016, 1.8, { rz: Math.PI / 2 });
    for (const s of [-1, 1]) box('metal', C.black, 6.0 + s * 0.9, 0.02, -3.6, 0.45, 0.03, 0.45);
    for (let k = 0; k < 11; k++) garment(5.25 + k * 0.15, 1.72, -3.6, Math.PI / 2, GARMENTS[8 + (k % 6)], k % 4 === 3 ? 'dress' : 'shirt');
    collide(1.9, 1.7, 0.6, 6.0, 0.85, -3.6);

    // ================= parede de sapatos e bolsas (direita) =================
    const sx0 = xr - T - 0.22;
    for (let r = 0; r < 5; r++) {
      const y = 0.45 + r * 0.42;
      box('wood', C.oak, sx0, y, -3.4, 0.36, 0.035, 4.6);
      box('glow', 0xfff3dc, sx0 - 0.15, y - 0.03, -3.4, 0.01, 0.01, 4.5);
      for (let k = 0; k < 7; k++) {
        const z = -5.4 + k * 0.62;
        const cols = [0xf7f5f0, 0x161616, 0xb68b5e, 0x5e4636, 0xd9a6a0, 0x24304a, 0x8a9a7b];
        shoePair(sx0 - 0.02, y + 0.018, z, -Math.PI / 2, cols[(k + r * 2) % cols.length], (k + r) % 5 === 0);
      }
    }
    // nichos com bolsas e chapéus
    for (let r = 0; r < 3; r++) {
      const y = 0.6 + r * 0.7;
      box('wood', C.oak, sx0, y, 0.7, 0.36, 0.04, 2.0);
      for (let k = 0; k < 3; k++) {
        const z = 0.05 + k * 0.62;
        if (r === 2) { cyl('fabric', [0x161616, 0xd8c7a8, 0x8b6b4e][k], sx0 - 0.02, y + 0.1, z, 0.1, 0.13); cyl('fabric', [0x161616, 0xd8c7a8, 0x8b6b4e][k], sx0 - 0.02, y + 0.03, z, 0.2, 0.012); }
        else bag(sx0 - 0.02, y + 0.02, z, Math.PI / 2, [0x5e4636, 0x161616, 0xb4603f, 0xe3d6c3, 0x6e2232, 0x8b6b4e][k + r * 3]);
      }
    }
    collide(0.5, 2.6, 7.2, sx0, 1.3, -1.6);
    plant(xr - T - 0.6, -6.2, 1.9);

    // ================= caixa: balcão de carvalho + mármore, parede da marca =================
    box('wood', C.oak, 5, 0.5, 4.1, 4.2, 1.0, 0.8); collide(4.2, 1.0, 0.8, 5, 0.5, 4.1);
    box('gloss', C.marble, 5, 1.03, 4.1, 4.4, 0.06, 0.95);
    box('metal', C.black, 5, 0.04, 3.68, 4.2, 0.08, 0.02);
    box('wood', C.oak, 2.9, 0.5, 5.0, 0.8, 1.0, 2.0); collide(0.8, 1.0, 2.0, 2.9, 0.5, 5.0);
    box('gloss', C.marble, 2.9, 1.03, 5.0, 0.95, 0.06, 2.1);
    for (let k = 0; k < 14; k++) box('wood', C.oakDark, 3.1 + k * 0.3, 0.5, 3.69, 0.12, 0.9, 0.02);   // ripas do balcão
    // caixa registradora / POS / sacolas / flores
    box('metal', C.charcoal, 5.4, 1.12, 4.1, 0.46, 0.12, 0.38);
    box('glow', 0x9fe3c0, 5.4, 1.32, 4.0, 0.34, 0.2, 0.012, { rx: -0.35 });
    box('metal', C.black, 5.4, 1.32, 4.015, 0.36, 0.22, 0.01, { rx: -0.35 });
    box('metal', C.black, 4.4, 1.12, 3.88, 0.08, 0.13, 0.16, { rx: -0.3 });
    for (const [bx, col] of [[6.45, C.black], [6.85, C.ivory]]) {
      box('fabric', col, bx, 1.26, 4.25, 0.3, 0.38, 0.13);
      B.add('metal', M.metal, new THREE.TorusGeometry(0.07, 0.006, 4, 12, Math.PI), { x: bx, y: 1.45, z: 4.25 }, C.gold);
      box('glow', C.gold, bx, 1.28, 4.183, 0.12, 0.03, 0.005);
    }
    B.add('gloss', M.gloss, new THREE.CylinderGeometry(0.06, 0.05, 0.22, 12), { x: 3.4, y: 1.17, z: 4.1 }, 0xe9e2d8);
    for (let i = 0; i < 6; i++) sph('fabric', i % 2 ? 0xf2d4cf : 0xfaf6ef, 3.4 + Math.cos(i) * 0.06, 1.36 + (i % 3) * 0.03, 4.1 + Math.sin(i) * 0.06, 0.05);
    // parede da marca atrás do caixa: ripado de carvalho + letras douradas
    for (let k = 0; k < 26; k++) box('wood', k % 2 ? C.oak : C.oakDark, 1.6 + k * 0.32, 2.0, zb - T - 0.04, 0.2, 4.0, 0.06);
    const wallLogo = texturedPlane(3.4, 0.9, this._brandTexture(true), C.gold, { transparent: true });
    wallLogo.position.set(5.6, 3.1, zb - T - 0.09); wallLogo.rotation.y = Math.PI; g.add(wallLogo);
    for (const y of [1.6, 2.2]) {
      box('wood', C.oakDark, 7.9, y, zb - T - 0.18, 2.6, 0.04, 0.3);
      for (let k = 0; k < 4; k++) box('paint', k % 2 ? C.black : C.ivory, 6.9 + k * 0.62, y + 0.14, zb - T - 0.18, 0.4, 0.24, 0.26);
    }
    // atendente atrás do balcão (uniforme preto, crachá dourado)
    this.attendant = createStaticHumanoid({ skin: 0xe0ac69, hair: 0x3b2314, shirt: 0x151515, pants: 0x2b2b2d, shoes: 0x111111, height: 0.97, longHair: true });
    this.attendant.position.set(5, 0, 5.4);
    this.attendant.rotation.y = Math.PI;
    g.add(this.attendant);

    // ================= quadros e plantas =================
    const poster = this._posterTexture();
    for (const [px, pz, ry] of [[-xr + T + 0.04, -5.6, Math.PI / 2], [-0.6, zb - T - 0.04, Math.PI]]) {
      const frame = new THREE.Group();
      const f = new THREE.Mesh(new THREE.BoxGeometry(1.06, 1.46, 0.04), new THREE.MeshStandardMaterial({ color: C.black, roughness: 0.5 }));
      const art = texturedPlane(0.96, 1.36, poster, C.ivory, { basic: false });
      art.position.z = 0.025;
      frame.add(f, art);
      frame.position.set(px, 2.0, pz); frame.rotation.y = ry;
      g.add(frame);
    }
    plant(-0.6, zb - T - 0.6, 1.7);
    plant(-xr + T + 0.6, -6.3, 1.6);

    // luz quente real (mesma quantidade de antes: não recompila os materiais da cidade)
    const light = new THREE.PointLight(0xfff0d8, 30, 26, 1.6);
    light.position.set(0, H - 0.7, 0);
    g.add(light);

    this.stats.pieces = B.count;
    const meshes = B.build(g, { noShadow: ['glow', 'glass', 'mirror'] });
    this.stats.meshes = meshes.length;
  }

  // ------------------------------------------------------------ marca
  /** Logotipo "AURA" + "ATELIÊ DE MODA" em dourado (fundo preto ou transparente). */
  _brandTexture(transparent = false) {
    return canvasTexture(2048, 204, (c, W, Hh) => {
      if (!transparent) { c.fillStyle = '#151515'; c.fillRect(0, 0, W, Hh); }
      const gold = c.createLinearGradient(0, 0, 0, Hh);
      gold.addColorStop(0, '#f1dcae'); gold.addColorStop(0.5, '#c8a46a'); gold.addColorStop(1, '#9d7b46');
      c.fillStyle = gold;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = '400 128px "Bodoni MT", Didot, "Playfair Display", Georgia, "Times New Roman", serif';
      const word = SHOP_BRAND.split('').join(String.fromCharCode(8202, 8202, 8202));
      c.shadowColor = 'rgba(241,220,174,0.55)'; c.shadowBlur = 18;
      c.fillText(word, W / 2, Hh * 0.42);
      c.shadowBlur = 0;
      c.font = '600 30px "Segoe UI", Arial, sans-serif';
      c.fillText('A T E L I Ê   D E   M O D A', W / 2, Hh * 0.84);
      c.fillRect(W / 2 - 330, Hh * 0.72, 180, 2); c.fillRect(W / 2 + 150, Hh * 0.72, 180, 2);
    });
  }

  _monogramTexture() {
    return canvasTexture(256, 256, (c, W) => {
      c.fillStyle = '#151515'; c.beginPath(); c.arc(W / 2, W / 2, W / 2, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#c8a46a'; c.lineWidth = 6; c.beginPath(); c.arc(W / 2, W / 2, W / 2 - 16, 0, Math.PI * 2); c.stroke();
      c.fillStyle = '#d8b77c'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = '400 150px "Bodoni MT", Didot, Georgia, serif';
      c.fillText('A', W / 2, W / 2 + 8);
    });
  }

  _posterTexture() {
    return canvasTexture(384, 544, (c, W, Hh) => {
      c.fillStyle = '#efe9e1'; c.fillRect(0, 0, W, Hh);
      c.fillStyle = '#c8a46a'; c.beginPath(); c.arc(W * 0.62, Hh * 0.36, 92, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#151515';
      c.beginPath(); c.moveTo(W * 0.24, Hh * 0.78); c.lineTo(W * 0.24, Hh * 0.38); c.arc(W * 0.42, Hh * 0.38, W * 0.18, Math.PI, 0); c.lineTo(W * 0.6, Hh * 0.78); c.fill();
      c.fillStyle = '#8a9a7b'; c.fillRect(W * 0.18, Hh * 0.78, W * 0.64, 6);
      c.fillStyle = '#151515'; c.textAlign = 'center';
      c.font = '400 54px "Bodoni MT", Didot, Georgia, serif';
      c.fillText('AURA', W / 2, Hh * 0.88);
      c.font = '600 15px "Segoe UI", Arial, sans-serif';
      c.fillText('COLEÇÃO  OUTONO · INVERNO', W / 2, Hh * 0.93);
    });
  }
}
