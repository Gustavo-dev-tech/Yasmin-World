import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// =============================================================================
// WeaponModels — modelos das armas: procedurais (padrão) ou GLB feitos no Blender
// -----------------------------------------------------------------------------
// Convenção (procedural e GLB):  +Z = para onde o cano aponta · +Y = cima · +X = lado ESQUERDO
//                                origem = ponto da empunhadura (onde fica a palma da mão direita)
// Pontos especiais (Object3D vazios no GLB, lidos pelo nome):
//   muzzle   — boca do cano (sai o tiro, o clarão e o traçante)
//   foregrip — onde a mão ESQUERDA segura (guarda-mão / bomba / lateral da pistola)
//   grip     — (opcional) se existir, o modelo é deslocado para que este ponto vire a origem
// Para usar um modelo do Blender: exporte com tools/blender/exportar_arma.py e ele entra em
// assets/models/armas/<tipo>.glb + armas.json. Veja docs/ARMAS-BLENDER.md.
// =============================================================================

export const WEAPON_MODEL_DIR = './assets/models/armas/';
export const WEAPON_MANIFEST = `${WEAPON_MODEL_DIR}armas.json`;

const mats = {};
function mat(key) {
  if (mats[key]) return mats[key];
  const defs = {
    metal: { color: 0x1c1d20, roughness: 0.32, metalness: 0.85 },
    steel: { color: 0x8a8f96, roughness: 0.28, metalness: 0.9 },
    polymer: { color: 0x2a2b2e, roughness: 0.75, metalness: 0.05 },
    tan: { color: 0x9b8566, roughness: 0.7, metalness: 0.05 },
    wood: { color: 0x6b4423, roughness: 0.62, metalness: 0 },
    woodLight: { color: 0xb07a45, roughness: 0.55, metalness: 0 },
    glass: { color: 0x2c6e9e, roughness: 0.05, metalness: 0.6 },
    olive: { color: 0x4b5a32, roughness: 0.7, metalness: 0.1 },
    tape: { color: 0x111111, roughness: 0.9, metalness: 0 },
  };
  mats[key] = new THREE.MeshStandardMaterial(defs[key] || defs.metal);
  return mats[key];
}

function builder(g) {
  const box = (w, h, d, m, x = 0, y = 0, z = 0, rx = 0) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(m));
    mesh.position.set(x, y, z); mesh.rotation.x = rx; mesh.castShadow = true; g.add(mesh); return mesh;
  };
  const cyl = (r, l, m, x = 0, y = 0, z = 0, seg = 12, r2 = r) => {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r2, r, l, seg), mat(m));
    mesh.rotation.x = Math.PI / 2; mesh.position.set(x, y, z); mesh.castShadow = true; g.add(mesh); return mesh;
  };
  return { box, cyl };
}

/** Modelo procedural (sempre disponível). */
export function buildProceduralWeapon(type) {
  const g = new THREE.Group();
  const { box, cyl } = builder(g);
  const ud = g.userData;
  switch (type) {
    case 'pistola':
      box(0.032, 0.11, 0.05, 'polymer', 0, -0.015, -0.012, -0.22);     // cabo
      box(0.034, 0.036, 0.2, 'metal', 0, 0.055, 0.045);                 // ferrolho
      box(0.03, 0.024, 0.15, 'polymer', 0, 0.026, 0.035);               // armação
      box(0.008, 0.03, 0.04, 'metal', 0, 0.012, 0.03);                  // guarda-mato
      ud.muzzle = new THREE.Vector3(0, 0.056, 0.15); ud.foregrip = new THREE.Vector3(0.034, -0.03, -0.004);
      break;
    case 'revolver':
      box(0.03, 0.1, 0.05, 'wood', 0, -0.02, -0.02, -0.3);
      box(0.032, 0.05, 0.09, 'steel', 0, 0.045, 0.02);                  // armação
      cyl(0.024, 0.045, 'steel', 0, 0.045, 0.045, 8);                   // tambor
      cyl(0.009, 0.16, 'steel', 0, 0.06, 0.13);                         // cano
      box(0.012, 0.05, 0.14, 'steel', 0, 0.075, 0.13);                  // costela do cano
      ud.muzzle = new THREE.Vector3(0, 0.06, 0.21); ud.foregrip = new THREE.Vector3(0.033, -0.03, -0.01);
      break;
    case 'submetralhadora':
      box(0.03, 0.1, 0.045, 'polymer', 0, -0.025, 0, -0.2);
      box(0.05, 0.07, 0.3, 'metal', 0, 0.05, 0.06);
      box(0.03, 0.14, 0.035, 'polymer', 0, -0.04, 0.12, 0.12);          // carregador
      cyl(0.012, 0.1, 'metal', 0, 0.065, 0.25);
      box(0.03, 0.03, 0.18, 'polymer', 0, 0.04, -0.17);                 // coronha retrátil
      box(0.05, 0.08, 0.02, 'polymer', 0, 0.03, -0.26);
      ud.muzzle = new THREE.Vector3(0, 0.065, 0.31); ud.foregrip = new THREE.Vector3(0, 0.01, 0.17);
      break;
    case 'fuzil':
      box(0.03, 0.1, 0.045, 'polymer', 0, -0.03, 0, -0.25);             // empunhadura
      box(0.055, 0.075, 0.34, 'metal', 0, 0.045, 0.06);                 // receptor
      box(0.05, 0.065, 0.24, 'tan', 0, 0.045, 0.34);                    // guarda-mão
      cyl(0.011, 0.2, 'metal', 0, 0.05, 0.55);                          // cano
      cyl(0.016, 0.05, 'metal', 0, 0.05, 0.66, 6);                      // quebra-chamas
      box(0.032, 0.16, 0.06, 'metal', 0, -0.05, 0.12, 0.22);            // carregador curvo
      box(0.045, 0.09, 0.26, 'tan', 0, 0.025, -0.22);                   // coronha
      box(0.035, 0.035, 0.12, 'metal', 0, 0.1, 0.07);                   // mira/alça
      ud.muzzle = new THREE.Vector3(0, 0.05, 0.69); ud.foregrip = new THREE.Vector3(0, 0.005, 0.34);
      break;
    case 'espingarda':
      box(0.035, 0.1, 0.05, 'wood', 0, -0.03, -0.01, -0.3);
      box(0.05, 0.07, 0.24, 'metal', 0, 0.04, 0.06);
      cyl(0.017, 0.58, 'metal', 0, 0.065, 0.45);                        // cano
      cyl(0.015, 0.42, 'metal', 0, 0.035, 0.38);                        // tubo do carregador
      cyl(0.03, 0.16, 'woodLight', 0, 0.035, 0.36, 10);                 // telha (bomba)
      box(0.045, 0.1, 0.32, 'wood', 0, 0.0, -0.24, 0.12);               // coronha
      ud.muzzle = new THREE.Vector3(0, 0.065, 0.74); ud.foregrip = new THREE.Vector3(0, 0.0, 0.36);
      break;
    case 'sniper':
      box(0.03, 0.1, 0.045, 'olive', 0, -0.03, 0, -0.25);
      box(0.055, 0.07, 0.36, 'olive', 0, 0.04, 0.08);
      cyl(0.012, 0.62, 'metal', 0, 0.055, 0.55);
      cyl(0.02, 0.07, 'metal', 0, 0.055, 0.86, 8);                      // freio de boca
      cyl(0.026, 0.3, 'metal', 0, 0.125, 0.07);                         // luneta
      cyl(0.03, 0.04, 'metal', 0, 0.125, 0.22); cyl(0.03, 0.04, 'metal', 0, 0.125, -0.08);
      box(0.05, 0.11, 0.3, 'olive', 0, 0.015, -0.26);
      box(0.012, 0.12, 0.012, 'metal', 0.02, -0.06, 0.3, 0.4); box(0.012, 0.12, 0.012, 'metal', -0.02, -0.06, 0.3, 0.4); // bipé
      ud.muzzle = new THREE.Vector3(0, 0.055, 0.9); ud.foregrip = new THREE.Vector3(0, 0.0, 0.3);
      ud.scope = new THREE.Vector3(0, 0.125, -0.06);
      break;
    case 'taco': {
      const prof = [];
      const pts = [[0.017, -0.1], [0.016, 0.0], [0.016, 0.18], [0.022, 0.35], [0.03, 0.55], [0.034, 0.72], [0.033, 0.76], [0.02, 0.78]];
      pts.forEach(([r, y]) => prof.push(new THREE.Vector2(r, y)));
      const geo = new THREE.LatheGeometry(prof, 14).rotateX(Math.PI / 2);
      const bat = new THREE.Mesh(geo, mat('woodLight')); bat.castShadow = true; g.add(bat);
      cyl(0.024, 0.014, 'woodLight', 0, 0, -0.105);                    // pomo
      cyl(0.0185, 0.16, 'tape', 0, 0, -0.02);                           // fita do cabo
      ud.muzzle = new THREE.Vector3(0, 0, 0.75); ud.foregrip = new THREE.Vector3(0, 0, -0.06);
      ud.melee = true;
      break;
    }
    case 'granada': {
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 10), mat('olive'));
      body.scale.set(1, 1, 1.25); body.castShadow = true; g.add(body);
      box(0.012, 0.05, 0.016, 'steel', 0, 0.035, -0.01, 0.3);           // alavanca
      cyl(0.012, 0.02, 'steel', 0, 0.04, 0.02);
      ud.muzzle = new THREE.Vector3(0, 0, 0.05); ud.foregrip = new THREE.Vector3(0, 0, 0);
      ud.throwable = true;
      break;
    }
    default:
      box(0.04, 0.08, 0.2, 'metal');
      ud.muzzle = new THREE.Vector3(0, 0.03, 0.12);
  }
  ud.type = type;
  ud.procedural = true;
  return g;
}

/**
 * Prepara um GLB exportado do Blender: acha os vazios "muzzle"/"foregrip"/"grip", centraliza
 * na empunhadura e confere a escala (arma de 5 cm a 2,5 m).
 */
export function prepareGLBWeapon(root, type) {
  const g = new THREE.Group();
  g.add(root);
  root.updateMatrixWorld(true);
  const find = (name) => {
    let found = null;
    root.traverse((o) => { if (!found && o.name && o.name.toLowerCase().replace(/[^a-z]/g, '') === name) found = o; });
    return found;
  };
  const gripObj = find('grip');
  if (gripObj) {
    const p = gripObj.getWorldPosition(new THREE.Vector3());
    root.position.sub(p);
    root.updateMatrixWorld(true);
  }
  const pt = (name, fallback) => {
    const o = find(name);
    return o ? o.getWorldPosition(new THREE.Vector3()) : fallback;
  };
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const len = Math.max(size.x, size.y, size.z);
  if (len > 2.5 || len < 0.05) console.warn(`[Armas] ${type}.glb tem ${len.toFixed(2)} m: confira a escala (metros) no Blender.`);
  g.userData.muzzle = pt('muzzle', new THREE.Vector3(0, 0, box.max.z));
  g.userData.foregrip = pt('foregrip', new THREE.Vector3(0.03, -0.03, 0));
  if (type === 'sniper') g.userData.scope = pt('scope', new THREE.Vector3(0, 0.12, 0));
  g.userData.type = type;
  g.userData.glb = true;
  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

/**
 * Lê assets/models/armas/armas.json e carrega os GLB listados. Cada modelo carregado
 * substitui o procedural via onModel(type, group). Sem manifesto/arquivo: fica o procedural.
 * Formato do manifesto: { "modelos": { "pistola": "pistola.glb", ... } }
 */
export async function loadWeaponGLBs(onModel, { manifestUrl = WEAPON_MANIFEST } = {}) {
  if (typeof fetch !== 'function') return [];
  let manifest = null;
  try {
    const res = await fetch(manifestUrl, { cache: 'no-store' });
    if (!res.ok) return [];
    manifest = await res.json();
  } catch (_) { return []; }
  const list = Object.entries((manifest && manifest.modelos) || {});
  const loader = new GLTFLoader();
  const done = [];
  await Promise.all(list.map(async ([type, file]) => {
    try {
      const gltf = await loader.loadAsync(file.includes('/') ? file : `${WEAPON_MODEL_DIR}${file}`);
      onModel(type, prepareGLBWeapon(gltf.scene, type));
      done.push(type);
    } catch (err) {
      console.warn(`[Armas] Não carregou ${file} (fica o modelo procedural):`, err && err.message);
    }
  }));
  return done;
}
