import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// =============================================================================
// ShopKit — ferramentas para montar interiores detalhados SEM pesar
// -----------------------------------------------------------------------------
// Batch: junta centenas de peças (roupas, prateleiras, sapatos, plantas...) em UMA malha
// por material, com a cor de cada peça gravada nos vértices. Resultado: a loja inteira
// custa ~10 draw calls em vez de 500+ (importante para notebooks).
// Também: texturas desenhadas em canvas (madeira, pedra, espelho, letreiros) que viram
// cor lisa quando não há canvas (testes em Node).
// =============================================================================

const KEEP = ['position', 'normal', 'uv'];
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _c = new THREE.Color();

export function transformOf({ x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1 } = {}, out = new THREE.Matrix4()) {
  _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ'));
  return out.compose(new THREE.Vector3(x, y, z), _q, new THREE.Vector3(sx, sy, sz));
}

export class Batch {
  constructor() {
    this.groups = new Map(); // key -> { material, geos: [] }
    this.count = 0;          // peças adicionadas (decoração)
  }

  /** Adiciona uma geometria (é clonada) com transformação e cor. */
  add(key, material, geo, t = {}, color = 0xffffff) {
    let g = this.groups.get(key);
    if (!g) { g = { material, geos: [] }; this.groups.set(key, g); }
    let gg = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(gg.attributes)) if (!KEEP.includes(k)) gg.deleteAttribute(k);
    if (!gg.attributes.uv) gg.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(gg.attributes.position.count * 2), 2));
    gg.applyMatrix4(t.isMatrix4 ? t : transformOf(t, _m));
    _c.set(color);
    const n = gg.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; }
    gg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.geos.push(gg);
    this.count++;
    return gg;
  }

  /** Junta tudo e coloca no grupo. Retorna as malhas criadas. */
  build(parent, { noShadow = [] } = {}) {
    const meshes = [];
    for (const [key, g] of this.groups) {
      if (!g.geos.length) continue;
      const geo = mergeGeometries(g.geos, false);
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, g.material);
      mesh.name = `batch:${key}`;
      mesh.castShadow = !noShadow.includes(key) && !g.material.transparent;
      mesh.receiveShadow = !g.material.transparent;
      parent.add(mesh);
      meshes.push(mesh);
    }
    this.groups.clear();
    return meshes;
  }
}

/** Materiais padrão com cor por vértice. */
export function kitMaterials(extra = {}) {
  const v = { vertexColors: true, color: 0xffffff };
  return {
    paint: new THREE.MeshStandardMaterial({ ...v, roughness: 0.88 }),
    wood: new THREE.MeshStandardMaterial({ ...v, roughness: 0.55, map: extra.woodMap || null }),
    metal: new THREE.MeshStandardMaterial({ ...v, roughness: 0.32, metalness: 0.85 }),
    fabric: new THREE.MeshStandardMaterial({ ...v, roughness: 0.96 }),
    gloss: new THREE.MeshStandardMaterial({ ...v, roughness: 0.2 }),
    glow: new THREE.MeshBasicMaterial({ ...v, toneMapped: false }),
    glass: new THREE.MeshStandardMaterial({ ...v, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.2, depthWrite: false }),
    mirror: new THREE.MeshBasicMaterial({ ...v, map: extra.mirrorMap || null }),
  };
}

// ----------------------------------------------------------------- texturas
export function canvasTexture(w, h, draw, { repeat = null, srgb = true } = {}) {
  if (typeof document === 'undefined' || !document.createElement) return null;
  const cv = document.createElement('canvas');
  if (!cv.getContext) return null;
  cv.width = w; cv.height = h;
  const c = cv.getContext('2d');
  if (!c || typeof c.fillText !== 'function' || typeof c.createLinearGradient !== 'function') return null;
  draw(c, w, h);
  const t = new THREE.CanvasTexture(cv);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  return t;
}

/** Piso de tábuas de carvalho (tons variados, juntas finas). */
export function oakFloorTexture(repeat = [3, 3]) {
  return canvasTexture(512, 512, (c, w, h) => {
    const rows = 8, rh = h / rows;
    for (let r = 0; r < rows; r++) {
      let x = -((r * 137) % 200);
      while (x < w) {
        const len = 180 + ((r * 53 + x * 7) % 140);
        const tone = 0.86 + (((r * 31 + Math.floor(x)) * 17) % 100) / 700;
        c.fillStyle = `rgb(${Math.round(196 * tone)},${Math.round(158 * tone)},${Math.round(112 * tone)})`;
        c.fillRect(x, r * rh, len, rh);
        c.strokeStyle = 'rgba(80,55,30,0.12)';
        for (let k = 0; k < 6; k++) { c.beginPath(); c.moveTo(x, r * rh + 4 + k * rh / 6); c.lineTo(x + len, r * rh + 6 + k * rh / 6); c.stroke(); }
        c.fillStyle = 'rgba(60,40,22,0.55)';
        c.fillRect(x, r * rh, 2, rh);
        x += len;
      }
      c.fillStyle = 'rgba(60,40,22,0.5)';
      c.fillRect(0, r * rh, w, 2);
    }
  }, { repeat });
}

/** Veio de madeira suave para móveis. */
export function woodGrainTexture() {
  return canvasTexture(256, 256, (c, w, h) => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) {
      c.strokeStyle = `rgba(90,60,30,${0.04 + (i % 5) * 0.012})`;
      c.lineWidth = 1 + (i % 3);
      c.beginPath();
      const y = (i * 37) % h;
      c.moveTo(0, y);
      for (let x = 0; x <= w; x += 32) c.lineTo(x, y + Math.sin((x + i * 13) * 0.05) * 3);
      c.stroke();
    }
  }, { repeat: [1, 1] });
}

/** Espelho: gradiente prateado com reflexos diagonais. */
export function mirrorTexture() {
  return canvasTexture(128, 256, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#dfe6ea'); g.addColorStop(0.45, '#a9b6be'); g.addColorStop(0.55, '#c9d3d8'); g.addColorStop(1, '#8c9aa3');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(255,255,255,0.35)';
    c.beginPath(); c.moveTo(w * 0.15, 0); c.lineTo(w * 0.38, 0); c.lineTo(w * 0.05, h); c.lineTo(0, h); c.fill();
    c.fillStyle = 'rgba(255,255,255,0.18)';
    c.beginPath(); c.moveTo(w * 0.55, 0); c.lineTo(w * 0.65, 0); c.lineTo(w * 0.32, h); c.lineTo(w * 0.24, h); c.fill();
  }, { srgb: true });
}

/** Plano com textura (letreiros, quadros). Sem canvas: cor lisa. */
export function texturedPlane(w, h, tex, fallback = 0x222222, { basic = true, transparent = false, emissive = 0 } = {}) {
  const mat = basic
    ? new THREE.MeshBasicMaterial({ map: tex, color: tex ? 0xffffff : fallback, transparent, toneMapped: false })
    : new THREE.MeshStandardMaterial({ map: tex, color: tex ? 0xffffff : fallback, roughness: 0.6, transparent, emissive, emissiveMap: emissive ? tex : null });
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
}
