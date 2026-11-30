import * as THREE from 'three';
import { LAYOUT } from './CityLayout.js';
import { Batch, kitMaterials, canvasTexture, texturedPlane } from './ShopKit.js';
import { randomAppearance } from './Humanoid.js';
import { Storage } from '../utils/Storage.js';

// =============================================================================
// FoodDelivery (Rodada 9) — restaurantes de comida + delivery de verdade
// -----------------------------------------------------------------------------
// Seis restaurantes no centro, cada um de UMA comida (pizza, hambúrguer, sushi, açaí,
// pastel, churrasco), em lotes reservados (LAYOUT.food). No balcão de cada um dá para
// comprar e comer na hora (E). Pelo celular (app Delivery) você pede e paga; o restaurante
// prepara, um motoboy SAI DO RESTAURANTE numa moto do trânsito (com a bag nas costas),
// vai pelas ruas (faixas do LaneGraph, como o trânsito) até perto de você e, nos últimos
// metros, segue direto até a sua posição exata (atualizada a cada quadro: se você andar,
// ele vai atrás). Ao chegar ele buzina e espera; E perto dele = pegar o pedido (vida).
// Depois ele volta para o trânsito e some longe da câmera.
// Regra de ouro: tudo nasce no boot (prédios, bag); a moto vem do pool do VehicleSystem.
// =============================================================================

export const FOODS = {
  pizza: { name: 'Pizzaria do Dragão', de: 'da', em: 'na', food: 'Pizza de calabresa', icon: '🍕', price: 18, heal: 45, prep: 10, wall: 0xf3e6cf, accent: 0xc0392b, accent2: 0x1e8449, css: ['#c0392b', '#7b1d14'] },
  burger: { name: 'Burger Brasa', de: 'do', em: 'no', food: 'X-Bacon artesanal', icon: '🍔', price: 22, heal: 50, prep: 8, wall: 0x3a3330, accent: 0xf39c12, accent2: 0xd35400, css: ['#f39c12', '#a04000'] },
  sushi: { name: 'Sushi Sakura', de: 'do', em: 'no', food: 'Combinado de sushi (16 peças)', icon: '🍣', price: 35, heal: 60, prep: 12, wall: 0xf5f1ea, accent: 0xb71c1c, accent2: 0x1a1a1a, css: ['#b71c1c', '#3b0a0a'] },
  acai: { name: 'Açaí da Orla', de: 'do', em: 'no', food: 'Açaí 500 ml com granola e banana', icon: '🍇', price: 16, heal: 35, prep: 6, wall: 0xeadcf3, accent: 0x6a1b9a, accent2: 0x2e7d32, css: ['#6a1b9a', '#2c0b45'] },
  pastel: { name: 'Pastelaria Feira Livre', de: 'da', em: 'na', food: 'Pastel de carne + caldo de cana', icon: '🥟', price: 12, heal: 30, prep: 6, wall: 0xfff1c1, accent: 0xe67e22, accent2: 0x1565c0, css: ['#e67e22', '#8a4a10'] },
  churrasco: { name: 'Churrascaria Fogo Gaúcho', de: 'da', em: 'na', food: 'Espeto misto com farofa', icon: '🍖', price: 40, heal: 75, prep: 14, wall: 0xd9c6a5, accent: 0x7f1d1d, accent2: 0x3e2723, css: ['#7f1d1d', '#2b0a0a'] },
};

export const DELIVERY = {
  fee: 5,              // taxa de entrega ($)
  directDist: 30,      // a menos disso sai da faixa e vai direto até você
  stopDist: 2.4,       // para a esta distância de você
  handR: 3.6,          // E para pegar o pedido (a pé)
  carR: 6,             // dentro de um carro parado: entrega pela janela
  waitMax: 120,        // espera até 2 min; depois vai embora (sem reembolso)
  routeMax: 150,       // rota travada/longa demais: reposiciona fora da vista
  leaveMax: 60,
  riderNames: ['Jonas', 'Rafa', 'Duda', 'Téo', 'Biel', 'Lu', 'Nando', 'Kel'],
};

const STATE_LABEL = { preparando: 'Preparando', saindo: 'Saindo do restaurante', rota: 'A caminho', chegando: 'Chegando', esperando: 'Chegou!', entregue: 'Entregue', cancelado: 'Cancelado' };
const W = 16, D = 11, H = 5.4, Z0 = 4;          // prédio (local): frente em z = Z0 + D/2 = 9.5
const ZF = Z0 + D / 2;
const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const hyp = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);

function fmtTime(s) {
  s = Math.max(0, Math.round(s));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60), r = s % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
}

export class FoodDelivery {
  constructor({ scene = null, physics = null, city = null, vehicles = null, player = null, rand = Math.random } = {}) {
    this.scene = scene; this.physics = physics; this.city = city; this.vehicles = vehicles; this.player = player;
    this.rand = rand;
    // ganchos (main.js)
    this.toast = () => {};
    this.heal = () => {};
    this.getMoney = () => Storage.getMoney();
    this.addMoney = (n) => Storage.addMoney(n);
    this.order = null;           // pedido ativo
    this.last = null;            // último pedido encerrado (para o app)
    this.leaving = [];           // motos que já entregaram e voltam para o trânsito
    this.version = 0;            // muda quando o status muda (o celular redesenha)
    this.stats = { orders: 0, delivered: 0, cancelled: 0, counter: 0, repositions: 0, refunds: 0 };
    this._statusKey = '';
    this._statusT = 0;
    this.root = new THREE.Group();
    this.root.name = 'Restaurantes';
    this.restaurants = (LAYOUT.food || []).filter((d) => FOODS[d.id]).map((d) => this._place(d));
    this._buildAll();
    this._buildBag();
    if (this.scene) this.scene.add(this.root);
  }

  // ================================================================ restaurantes
  _place(def) {
    const F = FOODS[def.id];
    const base = this.city ? this.city.getSurfaceHeight(def.x, def.z) : 0;
    const ry = def.ry || 0;
    const c = Math.cos(ry), s = Math.sin(ry);
    // local (lx, lz) -> mundo; frente local = +z -> mundo (sin ry, cos ry)
    const toWorld = (lx, lz) => ({ x: def.x + lx * c + lz * s, z: def.z - lx * s + lz * c });
    const r = { ...def, ...F, base, ry, toWorld };
    r.counter = toWorld(3, ZF + 1.0);
    r.door = toWorld(-4, ZF + 1.2);
    r.spot = { ...toWorld(6.8, ZF + 4.4), yaw: ry };          // vaga da moto do motoboy
    r.curb = toWorld(0, 20);
    r.matrix = new THREE.Matrix4().compose(new THREE.Vector3(def.x, base, def.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(1, 1, 1));
    return r;
  }

  _buildAll() {
    const M = kitMaterials();
    this.materials = M;
    const B = new Batch();
    const BOX = new THREE.BoxGeometry(1, 1, 1);
    const CYL = new THREE.CylinderGeometry(1, 1, 1, 16);
    const CONE = new THREE.CylinderGeometry(0, 1, 1, 10);
    const HALF = new THREE.CylinderGeometry(1, 1, 1, 16, 1, false, 0, Math.PI);
    const DOME = new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    const BALL = new THREE.SphereGeometry(1, 10, 8);
    const BOWL = new THREE.CylinderGeometry(1, 0.6, 1, 16);
    for (const r of this.restaurants) {
      // put: peça em coordenadas locais do lote (opcional: dentro do emblema E)
      const put = (key, col, geo, t, E = null) => {
        _e.set(t.rx || 0, t.ry || 0, t.rz || 0, 'YXZ');
        _m.compose(_p.set(t.x || 0, t.y || 0, t.z || 0), _q.setFromEuler(_e), _s.set(t.sx ?? 1, t.sy ?? 1, t.sz ?? 1));
        if (E) _m.premultiply(E);
        _m2.multiplyMatrices(r.matrix, _m);
        B.add(key, M[key], geo, _m2.clone(), col);
      };
      const box = (key, col, x, y, z, sx, sy, sz, rot = {}, E = null) => put(key, col, BOX, { x, y, z, sx, sy, sz, ...rot }, E);
      const cyl = (key, col, x, y, z, rad, h, rot = {}, E = null, geo = CYL) => put(key, col, geo, { x, y, z, sx: rad, sy: h, sz: rad, ...rot }, E);
      const A = r.accent, A2 = r.accent2;
      // ---- lote: piso de pedra, jardim nos fundos, calçada da frente
      box('paint', 0xb8ad9c, 0, 0.012, 0, 33.6, 0.024, 33.6);
      box('paint', 0x4f7d3a, 0, 0.03, -10.5, 30, 0.03, 11);
      for (const x of [-11, -5.5, 0, 5.5, 11]) {
        cyl('paint', 0x2f5d2a, x, 0.75, -12, 0.9, 1.4, {}, null, BALL);
        cyl('wood', 0x5b3a1e, x, 0.4, -12, 0.12, 0.8);
      }
      box('paint', 0xd4cdc0, 0, 0.035, ZF + 3.6, W + 6, 0.02, 7.2);
      for (let k = 0; k < 4; k++) box('paint', 0xf1efe9, 6.8 + (k - 1.5) * 0.02, 0.05, ZF + 4.4, 0.08, 0.01, 2.4, { ry: 0 });
      box('paint', 0xf1efe9, 5.6, 0.05, ZF + 4.4, 0.08, 0.012, 2.6);
      box('paint', 0xf1efe9, 8.0, 0.05, ZF + 4.4, 0.08, 0.012, 2.6);
      // ---- prédio
      box('paint', r.wall, 0, H / 2, Z0, W, H, D);
      box('paint', A, 0, H + 0.2, Z0, W + 0.3, 0.4, D + 0.3);          // platibanda
      box('paint', 0x6f6a63, 0, 0.22, Z0, W + 0.06, 0.44, D + 0.06);  // rodapé
      box('paint', A2, 0, 3.02, ZF + 0.04, W + 0.04, 0.16, 0.1);       // friso
      // vitrine (interior iluminado), porta de vidro e balcão
      box('paint', 0x2a211a, -4.0, 1.5, ZF + 0.02, 6.4, 2.4, 0.04);
      box('glow', 0xffe2b0, -4.0, 2.55, ZF + 0.05, 6.2, 0.08, 0.02);
      box('glass', 0xbfd8e6, -4.0, 1.5, ZF + 0.07, 6.4, 2.4, 0.04);
      box('glass', 0xbfd8e6, -6.2, 1.3, ZF + 0.09, 1.2, 2.5, 0.05);
      box('metal', 0x8d9399, -6.2, 2.56, ZF + 0.1, 1.3, 0.06, 0.08);
      for (const x of [-7.2, -0.8]) box('metal', 0x8d9399, x, 1.5, ZF + 0.08, 0.08, 2.5, 0.08);
      // balcão (janela de atendimento) com tampo de madeira e pedido pronto
      box('paint', 0x1e1a17, 3.0, 1.75, ZF + 0.02, 4.2, 1.5, 0.04);
      box('glow', 0xfff1d0, 3.0, 2.45, ZF + 0.05, 4.0, 0.06, 0.02);
      box('wood', 0x8a5a33, 3.0, 1.02, ZF + 0.35, 4.6, 0.08, 0.7);
      box('paint', A2, 3.0, 0.5, ZF + 0.12, 4.6, 1.0, 0.24);
      box('paint', A, 2.0, 1.2, ZF + 0.38, 0.5, 0.28, 0.4);           // sacola em cima do balcão
      box('paint', 0xffffff, 3.4, 1.12, ZF + 0.42, 0.4, 0.12, 0.4);
      // toldo listrado (inclinado)
      for (let i = 0; i < 16; i++) {
        box('fabric', i % 2 ? 0xfafafa : A, -7.5 + i, 3.35, ZF + 1.0, 1.0, 0.06, 2.1, { rx: 0.32 });
      }
      for (let i = 0; i < 16; i++) box('fabric', i % 2 ? 0xfafafa : A, -7.5 + i, 2.88, ZF + 2.02, 1.0, 0.26, 0.04);
      // mesinhas com guarda-sol na frente
      for (const x of [-6.0, -2.4]) {
        cyl('wood', 0x7a4a26, x, 0.74, ZF + 4.0, 0.55, 0.05);
        cyl('metal', 0x444444, x, 0.37, ZF + 4.0, 0.05, 0.74);
        cyl('metal', 0xcfcfcf, x, 1.25, ZF + 4.0, 0.035, 2.5);
        cyl('fabric', A, x, 2.3, ZF + 4.0, 1.25, 0.45, {}, null, CONE);
        for (const dz of [-0.85, 0.85]) {
          box('wood', 0x6b4022, x, 0.45, ZF + 4.0 + dz, 0.42, 0.05, 0.42);
          box('wood', 0x6b4022, x, 0.72, ZF + 4.0 + dz * 1.22, 0.42, 0.5, 0.04);
          for (const lx of [-0.17, 0.17]) box('metal', 0x444444, x + lx, 0.22, ZF + 4.0 + dz, 0.03, 0.44, 0.03);
        }
      }
      // luminária de parede e caixa do ar-condicionado
      for (const x of [-7.6, 7.6]) box('glow', 0xffe9b8, x, 2.6, ZF + 0.12, 0.25, 0.25, 0.2);
      box('metal', 0x9aa0a6, -4, H + 0.75, Z0 - 2, 2.0, 1.1, 1.4);
      // ---- emblema 3D da comida no telhado (de frente para a rua)
      this._emblem(r, put, box, cyl, { CYL, CONE, HALF, DOME, BALL, BOWL });
    }
    B.build(this.root);
    // ---- letreiros (canvas) + cardápio do balcão
    for (const r of this.restaurants) {
      const tex = canvasTexture(1024, 192, (c, w, h) => {
        const g = c.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, r.css[0]); g.addColorStop(1, r.css[1]);
        c.fillStyle = g; c.fillRect(0, 0, w, h);
        c.strokeStyle = '#fff7e6'; c.lineWidth = 6; c.strokeRect(6, 6, w - 12, h - 12);
        c.font = '120px "Segoe UI Emoji", "Noto Color Emoji", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText(r.icon, 100, 100);
        c.fillStyle = '#ffffff'; c.textAlign = 'left';
        const name = r.name.toUpperCase();
        let px = 74;
        c.font = `bold ${px}px Arial Black, Arial, sans-serif`;
        while (c.measureText(name).width > w - 230 && px > 34) { px -= 2; c.font = `bold ${px}px Arial Black, Arial, sans-serif`; }
        c.fillText(name, 196, 76);
        c.font = 'bold 38px Arial, sans-serif'; c.fillStyle = '#ffe9c7';
        c.fillText(`${r.food} · delivery pelo celular`, 200, 148);
      });
      const sign = texturedPlane(9, 1.69, tex, r.accent);
      this._local(sign, r, 0, 4.25, ZF + 0.06);
      sign.name = `letreiro-${r.id}`;
      this.root.add(sign);
      const menu = canvasTexture(256, 192, (c, w, h) => {
        c.fillStyle = '#1b1b1b'; c.fillRect(0, 0, w, h);
        c.strokeStyle = r.css[0]; c.lineWidth = 8; c.strokeRect(4, 4, w - 8, h - 8);
        c.fillStyle = '#ffffff'; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.font = '58px "Segoe UI Emoji", "Noto Color Emoji", sans-serif'; c.fillText(r.icon, w / 2, 52);
        c.font = 'bold 24px Arial, sans-serif';
        const words = r.food.split(' ');
        let l1 = '', l2 = '';
        for (const wd of words) { if (c.measureText(`${l1} ${wd}`).width < w - 30 && !l2) l1 = l1 ? `${l1} ${wd}` : wd; else l2 = l2 ? `${l2} ${wd}` : wd; }
        c.fillText(l1, w / 2, 108); if (l2) { c.font = 'bold 20px Arial, sans-serif'; c.fillText(l2.slice(0, 22), w / 2, 134); }
        c.fillStyle = '#facc15'; c.font = 'bold 34px Arial Black, Arial, sans-serif'; c.fillText(`$ ${r.price}`, w / 2, 168);
      });
      const board = texturedPlane(1.3, 0.98, menu, 0x1b1b1b);
      this._local(board, r, 6.1, 1.9, ZF + 0.06);
      board.name = `cardapio-${r.id}`;
      this.root.add(board);
      // física: o prédio é sólido; radar: pegada laranja
      const c0 = r.toWorld(0, Z0);
      if (this.physics && this.physics.addStaticBox) this.physics.addStaticBox({ x: W, y: H, z: D }, { x: c0.x, y: r.base + H / 2, z: c0.z }, r.ry);
      if (this.city && this.city._mapRects) {
        const turned = Math.abs(Math.sin(r.ry)) > 0.5;
        this.city._mapRects.push({ x: c0.x, z: c0.z, w: turned ? D : W, d: turned ? W : D, h: H, kind: 'restaurante' });
      }
    }
  }

  _local(obj, r, lx, y, lz) {
    const w = r.toWorld(lx, lz);
    obj.position.set(w.x, r.base + y, w.z);
    obj.rotation.set(0, r.ry, 0);
  }

  /** Comida gigante no telhado (peças coloridas; uma malha por material para todos). */
  _emblem(r, put, box, cyl, G) {
    const E = new THREE.Matrix4();
    const at = (y, z, rx = 0, sc = 1) => E.compose(new THREE.Vector3(0, H + y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, 0)), new THREE.Vector3(sc, sc, sc));
    // suporte metálico
    box('metal', 0x55595e, -1.2, H + 0.7, ZF - 1.6, 0.12, 1.4, 0.12);
    box('metal', 0x55595e, 1.2, H + 0.7, ZF - 1.6, 0.12, 1.4, 0.12);
    switch (r.id) {
      case 'pizza': {
        at(2.4, ZF - 1.4, Math.PI / 2 - 0.25);
        cyl('paint', 0xd9a441, 0, 0, 0, 1.9, 0.28, {}, E);
        cyl('paint', 0xc0392b, 0, 0.15, 0, 1.68, 0.04, {}, E);
        cyl('paint', 0xf6d36b, 0, 0.18, 0, 1.5, 0.03, {}, E);
        for (let i = 0; i < 7; i++) { const a = i * 0.9, d = i ? 1.0 : 0; cyl('paint', 0x8e1b1b, Math.cos(a) * d, 0.21, Math.sin(a) * d, 0.26, 0.04, {}, E); }
        for (let i = 0; i < 5; i++) { const a = i * 1.3 + 0.4; box('paint', 0x2e7d32, Math.cos(a) * 0.6, 0.22, Math.sin(a) * 0.6, 0.18, 0.02, 0.1, { ry: a }, E); }
        break;
      }
      case 'burger': {
        at(1.2, ZF - 1.6, 0, 1);
        cyl('paint', 0xc98336, 0, 0.25, 0, 1.5, 0.5, {}, E);
        cyl('paint', 0x5a3418, 0, 0.7, 0, 1.6, 0.42, {}, E);
        box('paint', 0xf6c431, 0, 0.95, 0, 2.3, 0.06, 2.3, { ry: Math.PI / 4 }, E);
        cyl('paint', 0x4caf50, 0, 1.03, 0, 1.68, 0.1, {}, E);
        cyl('paint', 0xd63b2f, 0, 1.14, 0, 1.45, 0.12, {}, E);
        cyl('paint', 0xd9913f, 0, 1.2, 0, 1.55, 1.2, {}, E, G.DOME);
        for (let i = 0; i < 10; i++) { const a = i * 2.4, d = 0.4 + (i % 3) * 0.35; box('paint', 0xfff4d6, Math.cos(a) * d, 1.2 + Math.sqrt(Math.max(0, 1 - (d / 1.55) ** 2)) * 1.2, Math.sin(a) * d, 0.12, 0.05, 0.07, { ry: a }, E); }
        break;
      }
      case 'sushi': {
        at(1.0, ZF - 1.6, 0, 1);
        box('wood', 0x8d6e4b, 0, 0.1, 0, 4.2, 0.2, 1.6, {}, E);
        for (const x of [-1.0, 1.0]) {
          cyl('paint', 0x111111, x, 0.85, 0, 0.75, 1.3, {}, E);
          cyl('paint', 0xf7f7f2, x, 1.51, 0, 0.66, 0.04, {}, E);
          cyl('paint', 0xf47c48, x, 1.53, 0, 0.28, 0.04, {}, E);
        }
        box('wood', 0xd7b98a, 0.2, 1.9, 0.4, 3.6, 0.07, 0.07, { rz: 0.35 }, E);
        box('wood', 0xd7b98a, 0.2, 2.0, 0.6, 3.6, 0.07, 0.07, { rz: 0.42 }, E);
        break;
      }
      case 'acai': {
        at(1.0, ZF - 1.6, 0, 1);
        cyl('gloss', 0x5b2a86, 0, 0.75, 0, 1.6, 1.5, {}, E, G.BOWL);
        cyl('paint', 0x3d0f5e, 0, 1.5, 0, 1.5, 0.06, {}, E);
        for (let i = 0; i < 6; i++) { const a = i * 1.05; cyl('paint', 0xf7e49a, Math.cos(a) * 0.9, 1.56, Math.sin(a) * 0.9, 0.3, 0.06, {}, E); }
        for (let i = 0; i < 14; i++) { const a = i * 2.2, d = 0.2 + (i % 4) * 0.2; box('paint', 0x9c6b33, Math.cos(a) * d, 1.56, Math.sin(a) * d, 0.12, 0.08, 0.1, { ry: a }, E); }
        cyl('gloss', 0xd62839, 0, 1.75, 0, 0.32, 0.32, {}, E, G.BALL);
        box('paint', 0x2e7d32, 0, 2.08, 0, 0.3, 0.06, 0.12, {}, E);
        break;
      }
      case 'pastel': {
        at(1.6, ZF - 1.4, Math.PI / 2 - 0.3, 1);
        put('paint', 0xe0a845, G.HALF, { x: 0, y: 0, z: 0, sx: 2.0, sy: 0.4, sz: 2.0, ry: Math.PI / 2 }, E);
        for (let i = 0; i <= 10; i++) { const a = (i / 10) * Math.PI; box('paint', 0xc98a2c, Math.cos(a) * 1.95, 0, Math.sin(a) * 1.95 * -1 + 0, 0.22, 0.42, 0.14, { ry: -a }, E); }
        break;
      }
      case 'churrasco': {
        at(2.9, ZF - 1.6, 0, 1);
        box('metal', 0xbfc4c9, 0, 0, 0, 0.08, 3.6, 0.08, {}, E);
        const cols = [0x7b3f1f, 0xa0522d, 0x4e7f2a, 0x7b3f1f, 0xc0392b, 0xa0522d];
        cols.forEach((col, i) => box('paint', col, 0, -1.25 + i * 0.5, 0, 0.62, 0.42, 0.62, { ry: i * 0.6 }, E));
        for (let i = 0; i < 4; i++) cyl('glow', i % 2 ? 0xffb02e : 0xff6a1a, (i - 1.5) * 0.35, -2.1, 0, 0.22, 0.8 + (i % 2) * 0.3, {}, E, G.CONE);
        box('metal', 0x2b2b2b, 0, -2.6, 0, 2.0, 0.2, 0.9, {}, E);
        break;
      }
      default:
    }
  }

  /** Bag térmica nas costas do motoboy (uma malha; segue a matriz da moto). */
  _buildBag() {
    const B = new Batch();
    const BOX = new THREE.BoxGeometry(1, 1, 1);
    const M = this.materials || kitMaterials();
    B.add('paint', M.paint, BOX, { x: 0, y: 0, z: 0, sx: 0.5, sy: 0.46, sz: 0.46 }, 0xd32f2f);
    B.add('paint', M.paint, BOX, { x: 0, y: 0.05, z: 0.235, sx: 0.36, sy: 0.12, sz: 0.01 }, 0xffffff);
    B.add('paint', M.paint, BOX, { x: 0, y: 0.05, z: -0.235, sx: 0.36, sy: 0.12, sz: 0.01 }, 0xffffff);
    B.add('paint', M.paint, BOX, { x: 0, y: 0.235, z: 0, sx: 0.52, sy: 0.02, sz: 0.48 }, 0x9b1c1c);
    this.bag = new THREE.Group();
    this.bag.name = 'bag-delivery';
    B.build(this.bag);
    this.bag.matrixAutoUpdate = false;
    this.bag.visible = false;
    this._bagLocal = new THREE.Matrix4().makeTranslation(0, 1.4, -0.7);
    this._bagMeshes = this.bag.children;
    this.root.add(this.bag);
    this._bagColor = new THREE.Color();
  }

  _updateBag() {
    const o = this.order, v = o && o.v;
    const show = !!(v && v.active && !v.burnt && v.driver && v._shown !== false && ['saindo', 'rota', 'chegando', 'esperando'].includes(o.state));
    this.bag.visible = show;
    if (!show) return;
    if (v.matrix) this.bag.matrix.multiplyMatrices(v.matrix, this._bagLocal);
    else this.bag.matrix.makeTranslation(v.x, (v.y || 0) + 1.4, v.z);
    this.bag.matrixWorldNeedsUpdate = true;
  }

  // ================================================================ cardápio / pedido
  /** Lista para o app (celular). */
  menu() {
    return this.restaurants.map((r) => ({ id: r.id, icon: r.icon, name: r.name, food: r.food, price: r.price, total: r.price + DELIVERY.fee, x: r.door.x, z: r.door.z }));
  }

  restaurant(id) { return this.restaurants.find((r) => r.id === id) || null; }

  /** Faz o pedido (paga na hora, como num app). Retorna { ok, text }. */
  placeOrder(id) {
    const r = this.restaurant(id);
    if (!r) return { ok: false, text: 'Restaurante não encontrado.' };
    if (this.order) return { ok: false, text: `Você já tem um pedido em andamento (${this.order.rest.food}). Espere chegar ou cancele.` };
    const total = r.price + DELIVERY.fee;
    if (this.getMoney() < total) return { ok: false, text: `Pagamento recusado: o pedido custa $${total} (comida $${r.price} + entrega $${DELIVERY.fee}).` };
    this.addMoney(-total);
    const rider = DELIVERY.riderNames[Math.floor(this.rand() * DELIVERY.riderNames.length) % DELIVERY.riderNames.length];
    this.order = { rest: r, state: 'preparando', t: 0, stateT: 0, prep: r.prep, paid: total, v: null, rider, waitT: 0, routeT: 0, retryT: 0, tick: 0, dist: null, honked: false, startedAt: Date.now() };
    this.stats.orders++;
    this._bump();
    this.toast(`${r.icon} Pedido feito: ${r.food} (${r.name}) · pago $${total}`);
    return { ok: true, text: `Pedido confirmado! ${r.name} já está preparando: ${r.food}. Pronto em uns ${fmtTime(r.prep)}; aí um motoboy sai do restaurante até você.` };
  }

  /** Cancelar: só enquanto o restaurante prepara (reembolso total). */
  cancel() {
    const o = this.order;
    if (!o) return { ok: false, text: 'Nenhum pedido em andamento.' };
    if (o.state !== 'preparando') return { ok: false, text: `O motoboy ${o.rider} já saiu com o pedido: não dá mais para cancelar.` };
    this.addMoney(o.paid);
    this.stats.refunds++;
    this._finish('cancelado', `Pedido cancelado. Reembolso de $${o.paid}.`);
    return { ok: true, text: `Pedido cancelado. Os $${o.paid} voltaram para a sua conta.` };
  }

  get canCancel() { return !!(this.order && this.order.state === 'preparando'); }

  /** Texto do status (app Delivery). */
  status() {
    const o = this.order;
    if (!o) {
      if (!this.last) return null;
      return { active: false, title: `${this.last.icon} ${this.last.food}`, lines: [this.last.text, `💳 Pago: $${this.last.paid}`], canCancel: false };
    }
    const r = o.rest;
    const lines = [];
    const st = STATE_LABEL[o.state] || o.state;
    if (o.state === 'preparando') lines.push(`👨‍🍳 ${st} · pronto em ${fmtTime(Math.max(0, o.prep - o.stateT))}`);
    else if (o.state === 'saindo') lines.push(`🛵 ${o.rider}: ${st.toLowerCase()}`);
    else if (o.state === 'rota' || o.state === 'chegando') {
      const d = o.dist ?? 0;
      lines.push(`🛵 ${st} · ${Math.round(d)} m · chega em ~${fmtTime(d / 9)}`);
    } else if (o.state === 'esperando') lines.push(`📍 ${st} ${o.rider} está te esperando (E perto da moto)`);
    lines.push(`🏪 ${r.name}`);
    lines.push(`💳 Pago: $${o.paid} (entrega $${DELIVERY.fee})`);
    return { active: true, state: o.state, title: `${r.icon} ${r.food}`, lines, canCancel: o.state === 'preparando' };
  }

  _bump() { this.version++; }

  _finish(state, text) {
    const o = this.order;
    if (!o) return;
    this.last = { state, text, icon: o.rest.icon, food: o.rest.food, paid: o.paid, at: Date.now() };
    if (state === 'entregue') this.stats.delivered++;
    else this.stats.cancelled++;
    // a moto fica no mundo voltando para o trânsito (state 'voltando'), mas sem pedido
    if (o.v && o.v.active && !o.v.burnt && !o.v.dead && this.vehicles && this.vehicles.current !== o.v && state !== 'roubado') {
      this.leaving.push({ v: o.v, t: 0 });
      this._toLane(o.v, null);
    } else if (o.v && this.vehicles && this.vehicles.current !== o.v) {
      // moto destruída: deixa os destroços para o VehicleSystem (sem "keep", a bolha recolhe)
      o.v.delivery = false; o.v.keep = false;
    }
    this.order = null;
    this._bump();
  }

  // ================================================================ balcão
  /** Comprar e comer no balcão. */
  buyAtCounter(r) {
    if (this.getMoney() < r.price) { this.toast(`💳 Dinheiro insuficiente: ${r.food} custa $${r.price}`); return false; }
    this.addMoney(-r.price);
    this.heal(r.heal);
    this.stats.counter++;
    this.toast(`${r.icon} Você comeu ${r.food} ${r.em} ${r.name} · vida +${r.heal}`);
    return true;
  }

  // ================================================================ Interact
  interactions(pos) {
    if (!pos) return null;
    const out = [];
    for (const r of this.restaurants) {
      const d = hyp(pos.x, pos.z, r.counter.x, r.counter.z);
      if (d < 2.6) out.push({ label: `${r.icon} Comprar ${r.food} · $${r.price}`, dist: d, action: () => this.buyAtCounter(r) });
    }
    const o = this.order;
    if (o && o.v && o.v.active && (o.state === 'esperando' || (o.state === 'chegando' && Math.abs(o.v.speed) < 1.5))) {
      const d = hyp(pos.x, pos.z, o.v.x, o.v.z);
      if (d < DELIVERY.handR) out.push({ label: `${o.rest.icon} Pegar o pedido com ${o.rider}`, dist: d, priority: 2, action: () => this.handOver() });
    }
    return out;
  }

  /** Pegar o pedido do motoboy. */
  handOver(how = 'mao') {
    const o = this.order;
    if (!o) return false;
    const r = o.rest;
    this.heal(r.heal);
    this.toast(how === 'janela' ? `${r.icon} ${o.rider} entregou pela janela: ${r.food} · vida +${r.heal}` : `${r.icon} Pedido entregue por ${o.rider}: ${r.food} · vida +${r.heal}. Bom apetite!`);
    this._finish('entregue', `Entregue por ${o.rider} · vida +${r.heal}`);
    return true;
  }

  // ================================================================ blips
  courierPos() {
    const o = this.order;
    return o && o.v && o.v.active ? { x: o.v.x, z: o.v.z } : null;
  }

  blips() {
    const p = this.courierPos();
    return p ? [{ x: p.x, z: p.z, color: '#f97316' }] : [];
  }

  // ================================================================ moto
  _freeMoto(P) {
    const VS = this.vehicles;
    if (VS.vehicles.some((o) => !o.active && o.type === 'moto')) return true;
    // pool cheio: "pega" uma moto do trânsito fora da vista (a mais longe de você)
    let best = null, bd = -1;
    for (const o of VS.vehicles) {
      if (!o.active || o.type !== 'moto' || o.role !== 'traffic' || o === VS.current || o.keep) continue;
      if (VS._visible && VS._visible(o.x, o.z, 3)) continue;
      const d = P ? hyp(o.x, o.z, P.x, P.z) : 0;
      if (d > bd) { bd = d; best = o; }
    }
    if (best) { VS.despawn(best); return true; }
    return false;
  }

  _riderApp(r) {
    return { ...randomAppearance(this.rand), shirt: r.accent, pants: 0x1f2937, hair: 0x111111, longHair: false };
  }

  _dispatch(P) {
    const o = this.order, r = o.rest, VS = this.vehicles;
    if (!VS || !VS.graph) return false;
    if (!this._freeMoto(P)) return false;
    const v = VS.spawn('moto', r.spot.x, r.spot.z, r.spot.yaw, { role: 'delivery', keep: true, driver: this._riderApp(r), color: 0xd32f2f, label: `Moto do motoboy (${r.name})` });
    if (!v) return false;
    if (v.type !== 'moto') { VS.despawn(v); return false; }
    v.delivery = true;
    o.v = v;
    // sai da vaga até a faixa da rua em frente (um pouco à frente no sentido dela)
    const near = VS.graph.nearestLane(r.curb.x, r.curb.z, null, 14);
    if (near) {
      const s2 = Math.min(near.lane.len - 0.5, near.s + 6);
      const q = VS.graph.pointAt(near.lane, s2, {});
      o.exit = { lane: near.lane, s: s2 };
      v.script = { x: q.x, z: q.z, speed: 5, stopDist: 1.4, onArrive: () => this._onCurb() };
    } else {
      o.exit = null;
      v.script = { x: r.curb.x, z: r.curb.z, speed: 5, stopDist: 1.5, onArrive: () => this._onCurb() };
    }
    this._setState('saindo');
    this.toast(`🛵 ${o.rider} saiu ${r.de} ${r.name} com o seu pedido · acompanhe no mapa`);
    return true;
  }

  _onCurb() {
    const o = this.order;
    if (!o || !o.v || o.state !== 'saindo') return;
    const v = o.v, VS = this.vehicles;
    v.script = null;
    if (o.exit) { VS.ai.place(v, o.exit.lane, o.exit.s, Math.max(4, Math.abs(v.speed))); }
    else this._toLane(v, null);
    if (v.ai) { v.ai.target = this._target ? { x: this._target.x, z: this._target.z } : null; v.ai.emergency = false; }
    v.speedMul = 1.12;
    this._setState('rota');
  }

  /** Volta para as faixas (sem teleporte) e, com T, segue rota até T. */
  _toLane(v, T) {
    const VS = this.vehicles;
    if (!VS) return;
    v.script = null;
    if (!v.ai && VS.graph) {
      const near = VS.graph.nearestLane(v.x, v.z, v.yaw, 14) || VS.graph.nearestLane(v.x, v.z, null, 18);
      if (near) v.ai = { lane: near.lane, s: near.s, next: null, granted: null, queuedAt: null, stoppedT: 0, waitT: 0, crashT: 0, blockedT: 0, honkT: 0, occupying: null, lat: 0 };
    }
    if (v.ai) { v.ai.target = T ? { x: T.x, z: T.z } : null; v.ai.emergency = false; v.ai.lost = false; }
  }

  _direct(v, x, z, speed, onArrive) {
    const VS = this.vehicles;
    if (v.ai && VS) VS.ai.detach(v);
    if (!v.script || (v.script.done && !v.script.hold)) v.script = { x, z, speed, stopDist: DELIVERY.stopDist, onArrive };
    else { v.script.x = x; v.script.z = z; v.script.speed = speed; v.script.stopDist = DELIVERY.stopDist; v.script.onArrive = onArrive; v.script.done = false; v.script.hold = false; }
  }

  _hold(v) { v.script = { x: v.x, z: v.z, speed: 0, stopDist: 50, done: true, hold: true }; }

  /** Rota travada: reaparece numa faixa fora da vista, 50–110 m de você. */
  _reposition(P) {
    const o = this.order, v = o.v, VS = this.vehicles;
    if (!VS || !VS.graph) return false;
    if (VS._visible && VS._visible(v.x, v.z, 3)) return false;
    for (let i = 0; i < 40; i++) {
      const { lane, s } = VS.graph.randomRoadPoint(this.rand);
      const p = VS.graph.pointAt(lane, s, {});
      const d = hyp(p.x, p.z, P.x, P.z);
      if (d < 50 || d > 110) continue;
      if (VS._visible && VS._visible(p.x, p.z, 4)) continue;
      if (VS._tooClose && VS._tooClose(p.x, p.z, 8)) continue;
      v.script = null;
      if (v.ai) VS.ai.detach(v);
      VS.ai.place(v, lane, s, 8);
      v.ai.target = { x: P.x, z: P.z }; v.ai.emergency = false;
      o.routeT = 0;
      this.stats.repositions++;
      return true;
    }
    return false;
  }

  _release(v) {
    if (!v) return;
    v.delivery = false;
    v.keep = false;
    if (v.active && this.vehicles && this.vehicles.current !== v) this.vehicles.despawn(v);
  }

  _setState(s) {
    const o = this.order;
    if (!o) return;
    o.state = s; o.stateT = 0;
    this._bump();
  }

  _honk() {
    if (typeof window === 'undefined') return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this._ac = this._ac || new AC();
      const ctx = this._ac, t = ctx.currentTime;
      for (const at of [0, 0.32]) {
        const os = ctx.createOscillator(), g = ctx.createGain();
        os.type = 'square'; os.frequency.value = 420;
        g.gain.setValueAtTime(0.06, t + at); g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.22);
        os.connect(g).connect(ctx.destination);
        os.start(t + at); os.stop(t + at + 0.24);
      }
    } catch (_) { /* sem áudio */ }
  }

  // ================================================================ quadro
  /**
   * ctx: { playerPos, inVehicle, vehSpeed, dead, busted }
   */
  update(dt, ctx = {}) {
    const P = ctx.playerPos || (this.player && this.player.group && this.player.group.position);
    this._target = P;
    const VS = this.vehicles;
    // motos que já entregaram: voltam ao trânsito e somem longe da câmera
    if (this.leaving.length) {
      for (const L of this.leaving) {
        const v = L.v;
        L.t += dt;
        if (!v.active || VS.current === v || v.burnt) { v.delivery = false; v.keep = false; L.done = true; continue; }
        const far = P ? hyp(v.x, v.z, P.x, P.z) : 999;
        if ((far > 70 && !(VS._visible && VS._visible(v.x, v.z, 3))) || L.t > DELIVERY.leaveMax) { this._release(v); L.done = true; }
      }
      this.leaving = this.leaving.filter((L) => !L.done);
    }
    const o = this.order;
    if (o) this._tick(o, dt, ctx, P);
    this._updateBag();
    // o app redesenha quando o texto do status muda (no máximo 2x/s)
    this._statusT -= dt;
    if (this._statusT <= 0) {
      this._statusT = 0.5;
      const s = this.status();
      const key = s ? s.lines.join('|') : '';
      if (key !== this._statusKey) { this._statusKey = key; this._bump(); }
    }
  }

  _tick(o, dt, ctx, P) {
    const VS = this.vehicles;
    o.t += dt; o.stateT += dt;
    if (ctx.dead || ctx.busted) { this.toast(`${o.rest.icon} Seu pedido foi cancelado (sem reembolso).`); this._finish('cancelado', 'Cancelado: você não pôde receber.'); return; }
    if (o.state === 'preparando') {
      if (o.stateT >= o.prep) {
        o.retryT -= dt;
        if (o.retryT <= 0) { o.retryT = 1; this._dispatch(P); }
      }
      return;
    }
    const v = o.v;
    if (!v || !v.active || v.burnt || v.dead) {
      this.addMoney(o.paid);
      this.stats.refunds++;
      this.toast(`🛵 O motoboy ${o.rider} sofreu um acidente. Reembolso de $${o.paid}.`);
      this._finish('cancelado', `Acidente com o motoboy · reembolso de $${o.paid}`);
      return;
    }
    if (VS.current === v) {
      // o jogador roubou a moto do motoboy: a comida vem junto (e a polícia já soube do roubo)
      const r = o.rest;
      this.heal(r.heal);
      v.delivery = false; v.keep = false;
      this.toast(`😈 Você roubou a moto de ${o.rider}... e o lanche: ${r.food} · vida +${r.heal}`);
      this._finish('roubado', 'Você roubou o motoboy.');
      return;
    }
    if (!P) return;
    const d = hyp(v.x, v.z, P.x, P.z);
    o.dist = d;
    switch (o.state) {
      case 'saindo':
        if (o.stateT > 12) this._onCurb();         // travou na saída: entra na faixa mesmo assim
        break;
      case 'rota': {
        o.routeT += dt;
        o.tick -= dt;
        if (o.tick <= 0) { o.tick = 0.5; if (v.ai) { v.ai.target = { x: P.x, z: P.z }; v.ai.emergency = false; } else this._toLane(v, P); }
        o.noDirectT = Math.max(0, (o.noDirectT || 0) - dt);
        if (d < DELIVERY.directDist && o.noDirectT <= 0) { this._direct(v, P.x, P.z, 9, () => this._arrive()); this._setState('chegando'); break; }
        const stuck = !v.ai || v.ai.lost || (v.ai.blockedT || 0) > 12;
        if ((stuck && o.stateT > 4) || o.routeT > DELIVERY.routeMax) this._reposition(P);
        break;
      }
      case 'chegando': {
        if (v.script && !v.script.done) { v.script.x = P.x; v.script.z = P.z; v.script.speed = d > 12 ? 9 : 6; }
        else if (!v.script) this._direct(v, P.x, P.z, 9, () => this._arrive());
        if (d > DELIVERY.directDist + 15) { this._toLane(v, P); this._setState('rota'); break; }
        // parado sem chegar (bateu num muro, carro na frente): perto = estaciona ali; longe = volta à rua
        o.slowT = Math.abs(v.speed) < 0.5 ? (o.slowT || 0) + dt : 0;
        if (o.slowT > 3 && o.stateT > 2) {
          o.slowT = 0;
          // você está num lugar onde a moto não entra (prédio, lote fechado): ela para no ponto
          // mais perto que deu e espera você vir buscar
          if (d < DELIVERY.directDist - 4) this._arrive();
          else { this._toLane(v, P); this._setState('rota'); o.noDirectT = 6; }
          break;
        }
        this._autoCar(o, v, d, ctx);
        break;
      }
      case 'esperando': {
        o.waitT += dt;
        if (!o.honked) {
          o.honked = true; this._honk();
          this.toast((o.arriveD || 0) > 6
            ? `🛵 ${o.rider} chegou com ${o.rest.food}, mas a moto não entra aí: ele está a ${Math.round(o.arriveD)} m, na rua. Vá até ele e aperte E`
            : `🛵 ${o.rider} chegou com ${o.rest.food}! Vá até a moto e aperte E`);
        }
        if (d > Math.max(22, (o.arriveD || 0) + 8)) {
          if (d < DELIVERY.directDist) { this._direct(v, P.x, P.z, 9, () => this._arrive()); this._setState('chegando'); }
          else { this._toLane(v, P); this._setState('rota'); }
          o.honked = false;
          break;
        }
        this._autoCar(o, v, d, ctx);
        if (this.order && o.waitT > DELIVERY.waitMax) {
          this.toast(`🛵 ${o.rider} esperou ${fmtTime(DELIVERY.waitMax)} e foi embora.`);
          this._finish('cancelado', 'O motoboy esperou e foi embora.');
        }
        break;
      }
      default:
    }
  }

  /** Você está num carro parado ao lado: entrega pela janela. */
  _autoCar(o, v, d, ctx) {
    if (!this.order || !ctx.inVehicle) return;
    if (d < DELIVERY.carR && (ctx.vehSpeed || 0) < 1.5 && Math.abs(v.speed) < 1.5) this.handOver('janela');
  }

  _arrive() {
    const o = this.order;
    if (!o || !o.v) return;
    this._hold(o.v);
    o.waitT = 0;
    const P = this._target;
    o.arriveD = P ? hyp(o.v.x, o.v.z, P.x, P.z) : 0;
    this._setState('esperando');
  }
}
