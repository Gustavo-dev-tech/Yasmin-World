import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  LAYOUT, LAYOUT_GLSL, lineW, lineExistsV, lineExistsH, isInStreet, districtOf, blockBounds,
  isRingBlock, ringBlockOutline, slabContains, waterDepression, bridges,
} from './CityLayout.js';
import {
  FACADE_SHARED, FACADE_VERTEX, FACADE_FRAGMENT_DECL, FACADE_EMISSIVE, FACADE_ROUGHNESS,
  GLASS_TOWER_COLOR, OFFICE_COLOR, BRICK_COLOR, PODIUM_COLOR, HOUSE_COLOR, houseDoorLocalX, houseBayWidth,
} from './CityFacades.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const NOISE_GLSL = `
  float cityHash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float cityNoise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    float a = cityHash12(i);
    float b = cityHash12(i + vec2(1.0, 0.0));
    float c = cityHash12(i + vec2(0.0, 1.0));
    float d = cityHash12(i + vec2(1.0, 1.0));
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }
  float cityFbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 2; i++) { // 2 oitavas (antes 5): custo por pixel bem menor
      v += amp * cityNoise2(p);
      p *= 2.02;
      amp *= 0.5;
    }
    return v * 1.3333; // renormaliza para ~[0,1] como na versão de 5 oitavas
  }
`;

// Oceano decorativo: só um ANEL no horizonte (além do oceano do WaterSystem), nunca sob a ilha.
const OCEAN_DEPTH = 0.3;
const OCEAN_INNER = 0.68; // meia-largura do buraco = 0.68 × worldSize (o WaterSystem cobre até 0.7×)
const OCEAN_OUTER = 2.0;
const LAMP_REAL_LIGHTS = 6; // SpotLights reais reposicionadas nos postes mais próximos da câmera
export const STOP_SIGN_R = 0.4;   // raio do octógono da placa PARE (0,80 m de largura)
export const STOP_SIGN_Y = 2.3;   // altura do centro da placa
const HF_POINTS = 451;    // resolução do piso físico (heightfield) — independe do tamanho do mundo

const f1 = (v) => (Number.isInteger(v) ? `${v}.0` : `${v}`); // número como literal GLSL

const _tmpBoxA = new THREE.Box3();
const _tmpM4 = new THREE.Matrix4();
const _r1 = (v) => Math.round(v * 10) / 10;
const _r2 = (v) => Math.round(v * 100) / 100;

class CityEditable {
  constructor(city, kind, label, ox, oz, customId = null) {
    this.city = city;
    this.kind = kind;
    this.label = label;
    this.ox = ox;
    this.oz = oz;
    this.id = customId || `${kind}@${ox.toFixed(1)},${oz.toFixed(1)}`;
    this.x = ox;
    this.z = oz;
    this.rot = 0;
    this.scale = 1;
    this.scaleY = 1; // multiplicador extra de altura (escala não-uniforme opcional)
    this.hidden = false;
    this.modified = false;
    this.canTransform = true;
    this.clonedFrom = null;
    this._undoRemoved = false;
    this.members = [];
    this.objects = [];
  }

  get baseRy() {
    if (this.members.length) return this.members[0].ry;
    if (this.objects.length) return this.objects[0].ry0;
    return 0;
  }

  get rotDeg() {
    const d = THREE.MathUtils.radToDeg(this.baseRy + this.rot);
    return ((d + 180) % 360 + 360) % 360 - 180;
  }

  isModified() { return !this._undoRemoved && (this.modified || !!this.clonedFrom); }

  _recompute() {
    this.modified = !!this.clonedFrom
      || this.hidden
      || Math.abs(this.x - this.ox) > 1e-4
      || Math.abs(this.z - this.oz) > 1e-4
      || Math.abs(this.rot) > 1e-6
      || Math.abs(this.scale - 1) > 1e-6
      || Math.abs(this.scaleY - 1) > 1e-6;
  }

  setTransform({ x, z, rotDeg, scale, scaleY } = {}, refresh = true) {
    if (x !== undefined) this.x = x;
    if (z !== undefined) this.z = z;
    if (rotDeg !== undefined) this.rot = THREE.MathUtils.degToRad(rotDeg) - this.baseRy;
    if (scale !== undefined) this.scale = Math.max(0.05, scale);
    if (scaleY !== undefined) this.scaleY = THREE.MathUtils.clamp(scaleY, 0.1, 10);
    this._recompute();
    if (refresh) this.city._refreshEditable(this);
  }

  setHidden(hidden, refresh = true) {
    this.hidden = !!hidden;
    this._recompute();
    if (refresh) this.city._refreshEditable(this);
  }

  reset() {
    this.x = this.ox;
    this.z = this.oz;
    this.rot = 0;
    this.scale = 1;
    this.scaleY = 1;
    this.hidden = false;
    this._recompute();
    this.city._refreshEditable(this);
  }

  toOverride() {
    if (this._undoRemoved || !this.isModified()) return null;
    const o = this.clonedFrom
      ? { op: 'clone', sourceId: this.clonedFrom, id: this.id, x: _r1(this.x), z: _r1(this.z) }
      : { id: this.id };

    if (!this.clonedFrom && (Math.abs(this.x - this.ox) > 0.04 || Math.abs(this.z - this.oz) > 0.04)) {
      o.x = _r1(this.x);
      o.z = _r1(this.z);
    }
    if (Math.abs(this.rot) > 1e-4) o.rotDeg = _r1(this.rotDeg);
    if (Math.abs(this.scale - 1) > 1e-4) o.scale = _r2(this.scale);
    if (Math.abs(this.scaleY - 1) > 1e-4) o.scaleY = _r2(this.scaleY);
    if (this.hidden) o.hidden = true;
    return o;
  }

  getBounds(out) {
    out.makeEmpty();
    if (this.hidden) return out;
    for (const r of this.members) {
      const geo = r.mesh.geometry;
      if (!geo.boundingBox) geo.computeBoundingBox();
      r.mesh.getMatrixAt(r.i, _tmpM4);
      out.union(_tmpBoxA.copy(geo.boundingBox).applyMatrix4(_tmpM4));
    }
    for (const o of this.objects) {
      o.obj.updateMatrixWorld(true);
      out.union(_tmpBoxA.setFromObject(o.obj));
    }
    return out;
  }
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class CityGenerator {
  constructor({
    scene,
    physicsWorld = null,
    physicsMaterial = null,
    worldSize = 900,
    groundSegments = 300,
    seed = 20240611,
    baseHeight = 0,
    plazaRadius = 130,
    debugGUI = false,
  } = {}) {
    this.scene = scene;
    this.physicsWorld = physicsWorld;
    this.physicsMaterial = physicsMaterial;
    this.layout = LAYOUT;
    this._bridges = bridges();
    this.worldSize = worldSize;
    this.baseWorldSize = worldSize;
    this.worldScale = 1;
    this.onWorldSizeChange = null;
    this.seed = seed;
    this._rng = mulberry32(seed);
    this.groundSegments = groundSegments;

    this.baseHeight = baseHeight;
    this.plazaRadius = plazaRadius;

    this.group = new THREE.Group();
    this.group.name = 'NovaDraconiaCity';

    this.groundMesh = null;
    this.oceanMesh = null;

    this.collisionMeshes = [];
    this._physicsBodies = [];
    this._proxyBodyPairs = [];
    this._floorBody = null;

    this._instRecords = [];
    this._objRecords = [];
    this._pierParts = [];
    this._pierDeckProxy = null;

    this.roadSystem = null;
    this.terrainRevision = 0;
    this._populated = false;

    this.editables = [];
    this._editableById = new Map();
    this._editableByInstance = new Map();
    this._pickMeshes = [];
    this._pickObjects = [];
    this._bodiedMeshes = new Set();
    this._collidableInstancedMeshes = new Set();
    this._structuralOps = [];
    this._cloneSeq = 1;

    this._groundUniforms = {
      uTime: { value: 0 },
      uPlazaRadius: { value: this.plazaRadius },
      uWorldHalf: { value: this.worldSize * 0.5 },
      uBase: { value: baseHeight },
    };
    // 0 = dia, 1 = noite (janelas acesas, postes). Atualizado por updateLighting().
    this._nightU = { value: 0 };
    this._mapRects = []; // pegadas de prédios/casas para o minimapa
    this.treeSpots = []; // posições de árvores da cidade (plantadas pelo ForestManager)

    this._dirty = false;
    this._built = false;

    this._time = 0;
    this._shaderMaterials = [];
    this._neonLights = [];
    this.lampPostMesh = null;
    this.lampLightMesh = null;
    this._lampBaseColors = [];
    this._lampDefective = [];

    this._dummy = new THREE.Object3D();
    this._tmpMat = new THREE.Matrix4();
    this._tmpPos = new THREE.Vector3();
    this._tmpQuat = new THREE.Quaternion();
    this._tmpScale = new THREE.Vector3();
    this._tmpColor = new THREE.Color();

    this._constructWorld();
    if (this.scene) {
      this.scene.add(this.group);
      if (this.groundMesh) this.scene.add(this.groundMesh);
    }
    this._buildFloorPhysics();

    if (debugGUI) this._initDebugGUI();
  }

  _constructWorld() {
    if (this._built) return;
    this._built = true;

    this._buildGround();
    this._buildOcean();
  }

  populate(roadSystem = this.roadSystem) {
    if (this._populated) return;
    this._populated = true;
    if (roadSystem) this.roadSystem = roadSystem;

    this._buildBlockSlabs();
    this._buildDowntown();
    this._buildHouses();
    this._buildParkTrees();
    this._buildInlandWater();
    this._buildBridges();
    this._buildStreetLamps();
    this._buildStopSigns();
    this._buildPier();
    this._buildWarehouses();
    this._buildUrbanClutter();
    this._buildPhysicsProxies();
  }

  /** Rua da grade OU via do RoadSystem (avenidas/rotatória). */
  _anyRoadHit(x, z, margin = 0) {
    return isInStreet(x, z, margin) || this._roadHit(x, z, margin);
  }

  _roadHit(x, z, margin = 0) {
    return !!(this.roadSystem && this.roadSystem.isPointOnRoad(x, z, margin));
  }

  _rectHitsRoad(cx, cz, hx, hz, margin = 0, step = 4) {
    if (!this.roadSystem) return false;
    const nx = Math.max(1, Math.ceil((hx * 2) / step));
    const nz = Math.max(1, Math.ceil((hz * 2) / step));
    for (let i = 0; i <= nx; i++) {
      const x = cx - hx + (2 * hx * i) / nx;
      for (let j = 0; j <= nz; j++) {
        const z = cz - hz + (2 * hz * j) / nz;
        if (this.roadSystem.isPointOnRoad(x, z, margin)) return true;
      }
    }
    return false;
  }

  setParameters({ baseHeight, plazaRadius, worldSize } = {}) {
    if (baseHeight !== undefined) this.baseHeight = baseHeight;
    if (plazaRadius !== undefined) this.plazaRadius = Math.max(20, plazaRadius);
    if (worldSize !== undefined) this.worldSize = THREE.MathUtils.clamp(worldSize, 200, 6000);
    this._dirty = true;
  }

  rebuild(overrides = {}) {
    this.setParameters(overrides);
    this._applyParameters();
  }

  _applyParameters() {
    this._dirty = false;

    this._groundUniforms.uPlazaRadius.value = this.plazaRadius;
    this._groundUniforms.uWorldHalf.value = this.worldSize * 0.5;
    if (this._groundUniforms.uBase.value !== this.baseHeight) this._scheduleTerrainPhysics();
    this._groundUniforms.uBase.value = this.baseHeight;

    const scale = this.worldSize / this.baseWorldSize;
    let sizeChanged = false;
    if (Math.abs(scale - this.worldScale) > 1e-6) {
      this.worldScale = scale;
      this.groundMesh.scale.set(scale, 1, scale);
      if (this.oceanMesh) this.oceanMesh.scale.set(scale, 1, scale);
      this._resizeFloorPhysics();
      sizeChanged = true;
    }

    this._writeGroundHeights();
    this.terrainRevision++;

    if (sizeChanged) this._layoutWaterfront();
    this._applyInstanceTransforms();
    this._applyObjectTransforms();
    this._updatePier();
    if (this.oceanMesh) this.oceanMesh.position.y = this.baseHeight - OCEAN_DEPTH;

    this._syncInstancedProxies();
    this._syncPhysics();

    if (sizeChanged && this.onWorldSizeChange) this.onWorldSizeChange(this.worldSize);
  }

  _resizeFloorPhysics() {
    this._scheduleTerrainPhysics();
    if (!this._floorBody) return;
    const shape = this._floorBody.shapes[0];
    shape.halfExtents.set(this.worldSize, this._floorHalfY, this.worldSize);
    shape.updateConvexPolyhedronRepresentation();
    shape.updateBoundingSphereRadius();
    this._floorBody.updateBoundingRadius();
    this._floorBody.aabbNeedsUpdate = true;
  }

  /** Reconstrói o heightfield quando o slider parar (evita refazer 200 mil alturas por frame). */
  _scheduleTerrainPhysics() {
    this._hfDirtyAt = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  }

  _cheapNoise(x, z) {
    return (
      Math.sin(x * 0.013 + z * 0.027) * 0.5 +
      Math.sin(x * 0.034 - z * 0.011) * 0.3 +
      Math.sin((x + z) * 0.021) * 0.2
    );
  }

  /**
   * Altura do SOLO (malha do chão). Cidade plana como em Los Santos; só afunda na praia
   * (últimos 14% dos 4 lados, máx. 90 m), no lago e no rio. A física usa exatamente
   * a mesma função (via getSurfaceHeight), então o personagem nunca afunda no visual.
   */
  getTerrainHeight(x, z) {
    const base = this.baseHeight;
    const half = this.worldSize * 0.5;
    const edgeDist = Math.max(Math.abs(x), Math.abs(z));
    const coastBlend = THREE.MathUtils.smoothstep(edgeDist, half - this.getCoastWidth(), half);
    const h = base - 4.0 * coastBlend;
    return Math.min(h, base - waterDepression(x, z));
  }

  _onBridge(x, z) {
    for (const b of this._bridges) {
      if (Math.abs(x - b.x) <= b.half && z >= b.z0 && z <= b.z1) return b;
    }
    return null;
  }

  /** Altura por onde se anda/dirige: solo + calçadas/lotes + tabuleiro das pontes. */
  getSurfaceHeight(x, z) {
    if (this._onBridge(x, z)) return this.baseHeight;
    const g = this.getTerrainHeight(x, z);
    return slabContains(x, z) ? Math.max(g, this.baseHeight) + LAYOUT.slabH : g;
  }

  /** Altura para as malhas das avenidas (passam planas sobre as pontes). */
  getRoadHeight(x, z) {
    return this._onBridge(x, z) ? this.baseHeight : this.getTerrainHeight(x, z);
  }

  /** Lado (m) do "buraco" do oceano do WaterSystem: começa exatamente na linha d'água da praia. */
  getShorelineSize(worldSize = this.worldSize) {
    const half = worldSize * 0.5;
    const cw = Math.min(90, half * 0.14);
    return 2 * (half - cw + cw * 0.15);
  }

  /** Inverso de getShorelineSize (slider do WaterSystem -> tamanho do solo). */
  worldSizeFromShoreline(land) {
    let lo = 200, hi = 6000;
    for (let i = 0; i < 50; i++) {
      const mid = (lo + hi) / 2;
      if (this.getShorelineSize(mid) < land) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }

  getCoastWidth() {
    return Math.min(90, this.worldSize * 0.5 * 0.14);
  }

  /** Distância (m) do centro até onde a costa começa a descer, nos 4 lados. */
  getCoastStart() {
    return this.worldSize * 0.5 - this.getCoastWidth();
  }

  _rand() { return this._rng(); }

  _reseed(a, b = 0) {
    this._rng = mulberry32((this.seed ^ Math.imul(a + 1, 73856093) ^ Math.imul(b + 1, 19349663)) >>> 0);
  }

  _randomRange(min, max) {
    return min + this._rand() * (max - min);
  }

  _newEditable(kind, label, ox, oz, customId = null) {
    const g = new CityEditable(this, kind, label, ox, oz, customId);
    this.editables.push(g);
    this._editableById.set(g.id, g);
    return g;
  }

  _registerPick(...meshes) { for (const m of meshes) this._pickMeshes.push(m); }

  _place(mesh, i, { x, z, ax = x, az = z, rel, ry = 0, sx = 1, sy = 1, sz = 1 }, group = null) {
    const rec = { mesh, i, x, z, ax, az, rel, ry, sx, sy, sz, group };
    this._instRecords.push(rec);
    if (group) {
      group.members.push(rec);
      this._editableByInstance.set(`${mesh.uuid}:${i}`, group);
    }
    this._writeRecord(rec);
    return rec;
  }

  _writeRecord(r) {
    const d = this._dummy, g = r.group;
    if (g && g.modified) {
      const ox = r.x - g.ox, oz = r.z - g.oz;
      const c = Math.cos(g.rot), sn = Math.sin(g.rot);
      d.position.set(
        g.x + (ox * c + oz * sn) * g.scale,
        this.getTerrainHeight(g.x, g.z) + r.rel * g.scale * g.scaleY,
        g.z + (-ox * sn + oz * c) * g.scale
      );
      d.rotation.set(0, r.ry + g.rot, 0);
      if (g.hidden) d.scale.set(0, 0, 0);
      else d.scale.set(r.sx * g.scale, r.sy * g.scale * g.scaleY, r.sz * g.scale);
    } else {
      d.position.set(r.x, this.getTerrainHeight(r.ax, r.az) + r.rel, r.z);
      d.rotation.set(0, r.ry, 0);
      d.scale.set(r.sx, r.sy, r.sz);
    }
    d.updateMatrix();
    r.mesh.setMatrixAt(r.i, d.matrix);
  }

  _applyInstanceTransforms() {
    const touched = new Set();
    for (const r of this._instRecords) {
      this._writeRecord(r);
      touched.add(r.mesh);
    }
    for (const m of touched) {
      m.instanceMatrix.needsUpdate = true;
      if (typeof m.computeBoundingSphere === 'function') m.computeBoundingSphere();
    }
  }

  _trackObject(obj, ax, az, rel, group = null) {
    const rec = {
      obj, ax, az, rel, group,
      px: obj.position.x, pz: obj.position.z, ry0: obj.rotation.y,
      sx0: obj.scale.x, sy0: obj.scale.y, sz0: obj.scale.z,
    };
    this._objRecords.push(rec);
    if (group) {
      group.objects.push(rec);
      obj.userData.editable = group;
      this._pickObjects.push(obj);
    }
    return rec;
  }

  _writeObjectRecord(r) {
    const o = r.obj, g = r.group;
    if (g && g.modified) {
      const ox = r.px - g.ox, oz = r.pz - g.oz;
      const c = Math.cos(g.rot), sn = Math.sin(g.rot);
      o.position.set(
        g.x + (ox * c + oz * sn) * g.scale,
        this.getTerrainHeight(g.x, g.z) + r.rel * g.scale * g.scaleY,
        g.z + (-ox * sn + oz * c) * g.scale
      );
      o.rotation.y = r.ry0 + g.rot;
      o.scale.set(r.sx0 * g.scale, r.sy0 * g.scale * g.scaleY, r.sz0 * g.scale);
      o.visible = !g.hidden;
      o.userData.editorHidden = g.hidden;
    } else {
      o.position.set(r.px, this.getTerrainHeight(r.ax, r.az) + r.rel, r.pz);
      o.rotation.y = r.ry0;
      o.scale.set(r.sx0, r.sy0, r.sz0);
      o.visible = true;
      o.userData.editorHidden = false;
    }
  }

  _applyObjectTransforms() {
    for (const r of this._objRecords) this._writeObjectRecord(r);
  }

  _refreshEditable(g) {
    const touched = new Set();
    for (const r of g.members) { this._writeRecord(r); touched.add(r.mesh); }
    for (const o of g.objects) this._writeObjectRecord(o);
    for (const m of touched) {
      m.instanceMatrix.needsUpdate = true;
      if (typeof m.computeBoundingSphere === 'function') m.computeBoundingSphere();
    }
    this._syncEditableProxies(g);
  }

  cloneEditable(sourceGroup, targetX, targetZ, customId = null) {
    if (!sourceGroup) return null;
    const id = customId || `${sourceGroup.id}#clone${this._cloneSeq++}`;
    const cloneGroup = this._newEditable(sourceGroup.kind, `${sourceGroup.label} (cópia)`, sourceGroup.ox, sourceGroup.oz, id);
    cloneGroup.clonedFrom = sourceGroup.id;
    cloneGroup.x = targetX;
    cloneGroup.z = targetZ;
    cloneGroup.rot = sourceGroup.rot;
    cloneGroup.scale = sourceGroup.scale;
    cloneGroup.scaleY = sourceGroup.scaleY;
    cloneGroup.modified = true;

    for (const r of sourceGroup.members) {
      const mesh = r.mesh;
      const maxCap = mesh.instanceMatrix.count;
      if (mesh.count >= maxCap) continue;
      const newIdx = mesh.count++;
      if (mesh.instanceColor) {
        mesh.getColorAt(r.i, this._tmpColor);
        mesh.setColorAt(newIdx, this._tmpColor);
        mesh.instanceColor.needsUpdate = true;
      }
      if (mesh === this.lampLightMesh) {
        this._lampBaseColors[newIdx] = (this._lampBaseColors[r.i] || new THREE.Color(0xffb066)).clone();
        this._lampDefective[newIdx] = !!this._lampDefective[r.i];
      }

      this._place(mesh, newIdx, {
        x: r.x, z: r.z, ax: r.ax, az: r.az, rel: r.rel,
        ry: r.ry, sx: r.sx, sy: r.sy, sz: r.sz,
      }, cloneGroup);

      if (this._collidableInstancedMeshes.has(mesh)) {
        this._pushSingleInstancedProxy(mesh, newIdx, 'ClonedCollisionProxy');
      }
    }

    for (const o of sourceGroup.objects) {
      // Object3D.clone() serializa userData em JSON; a referência circular ao CityEditable
      // (userData.editable -> city -> ...) faria o clone lançar TypeError. Tira e devolve.
      const savedEditable = o.obj.userData.editable;
      delete o.obj.userData.editable;
      let clonedMesh;
      try { clonedMesh = o.obj.clone(); } finally { o.obj.userData.editable = savedEditable; }
      if (o.obj.name === 'BaseNeon') {
        clonedMesh.material = o.obj.material.clone();
        this._neonLights.push({
          mesh: clonedMesh,
          baseIntensity: 1.4,
          phase: this._rand() * Math.PI * 2,
          defective: false,
        });
      }
      this.group.add(clonedMesh);
      this._trackObject(clonedMesh, o.ax, o.az, o.rel, cloneGroup);
      if (o.obj.name === 'Warehouse') {
        this.collisionMeshes.push(clonedMesh);
      }
    }

    this._buildPhysicsProxies();
    this._refreshEditable(cloneGroup);
    return cloneGroup;
  }

  splitEditable(group, recordOp = true) {
    if (!group) return { parts: [], undo: null };
    const totalParts = group.members.length + group.objects.length;
    if (totalParts <= 1) return { parts: [group], undo: null };

    // Salva estado completo antes do split para permitir Ctrl+Z
    const preGroup = {
      ox: group.ox, oz: group.oz, x: group.x, z: group.z, rot: group.rot, scale: group.scale, scaleY: group.scaleY,
      members: group.members.map((r) => ({ rec: r, x: r.x, z: r.z, ax: r.ax, az: r.az, rel: r.rel, ry: r.ry, sx: r.sx, sy: r.sy, sz: r.sz })),
      objects: group.objects.map((o) => ({ rec: o, px: o.px, pz: o.pz, ax: o.ax, az: o.az, rel: o.rel, ry0: o.ry0, sx0: o.sx0, sy0: o.sy0, sz0: o.sz0 })),
    };

    const c = Math.cos(group.rot), sn = Math.sin(group.rot);
    const s = group.scale;
    const sy = group.scaleY;
    const result = [group];
    const createdSubs = [];
    let subIdx = 1;

    if (group.members.length > 0) {
      const mainR = group.members[0];
      const ox = mainR.x - group.ox, oz = mainR.z - group.oz;
      const wx = group.x + (ox * c + oz * sn) * s;
      const wz = group.z + (-ox * sn + oz * c) * s;

      const extraMembers = group.members.slice(1);
      group.members.length = 1;

      mainR.x = wx; mainR.z = wz; mainR.ax = wx; mainR.az = wz;
      mainR.rel *= s * sy;
      mainR.ry += group.rot;
      mainR.sx *= s; mainR.sy *= s * sy; mainR.sz *= s;

      group.ox = wx; group.oz = wz; group.x = wx; group.z = wz;
      group.rot = 0; group.scale = 1; group.scaleY = 1;
      group._recompute();

      for (const r of extraMembers) {
        const rox = r.x - preGroup.ox, roz = r.z - preGroup.oz;
        const rwx = preGroup.x + (rox * c + roz * sn) * s;
        const rwz = preGroup.z + (-rox * sn + roz * c) * s;
        const subId = `${group.id}#part${subIdx++}`;
        const subGroup = this._newEditable(`${group.kind}_parte`, `${group.label} — Parte ${subIdx - 1}`, rwx, rwz, subId);

        r.x = rwx; r.z = rwz; r.ax = rwx; r.az = rwz;
        r.rel *= s * sy;
        r.ry += preGroup.rot;
        r.sx *= s; r.sy *= s * sy; r.sz *= s;
        r.group = subGroup;

        subGroup.members.push(r);
        this._editableByInstance.set(`${r.mesh.uuid}:${r.i}`, subGroup);
        this._refreshEditable(subGroup);
        result.push(subGroup);
        createdSubs.push(subGroup);
      }
    }

    if (group.objects.length > 0) {
      const extraObjects = group.objects.slice();
      group.objects.length = 0;

      for (const o of extraObjects) {
        const oox = o.px - preGroup.ox, ooz = o.pz - preGroup.oz;
        const owx = preGroup.x + (oox * c + ooz * sn) * s;
        const owz = preGroup.z + (-oox * sn + ooz * c) * s;
        const subId = `${group.id}#part${subIdx++}`;
        const subGroup = this._newEditable(`${group.kind}_neon`, `${group.label} — Neon`, owx, owz, subId);

        o.px = owx; o.pz = owz; o.ax = owx; o.az = owz;
        o.rel *= s * sy;
        o.ry0 += preGroup.rot;
        o.sx0 *= s; o.sy0 *= s * sy; o.sz0 *= s;
        o.group = subGroup;
        o.obj.userData.editable = subGroup;

        subGroup.objects.push(o);
        this._refreshEditable(subGroup);
        result.push(subGroup);
        createdSubs.push(subGroup);
      }
    }

    this._refreshEditable(group);
    const opRecord = { op: 'split', id: group.id };
    if (recordOp) this._structuralOps.push(opRecord);

    const undo = () => {
      for (const sub of createdSubs) {
        sub._undoRemoved = true;
        const idx = this.editables.indexOf(sub);
        if (idx !== -1) this.editables.splice(idx, 1);
        this._editableById.delete(sub.id);
      }
      const opIdx = this._structuralOps.indexOf(opRecord);
      if (opIdx !== -1) this._structuralOps.splice(opIdx, 1);

      group.ox = preGroup.ox; group.oz = preGroup.oz;
      group.x = preGroup.x; group.z = preGroup.z;
      group.rot = preGroup.rot; group.scale = preGroup.scale; group.scaleY = preGroup.scaleY;
      group.members = preGroup.members.map((m) => {
        Object.assign(m.rec, { x: m.x, z: m.z, ax: m.ax, az: m.az, rel: m.rel, ry: m.ry, sx: m.sx, sy: m.sy, sz: m.sz, group });
        this._editableByInstance.set(`${m.rec.mesh.uuid}:${m.rec.i}`, group);
        return m.rec;
      });
      group.objects = preGroup.objects.map((m) => {
        Object.assign(m.rec, { px: m.px, pz: m.pz, ax: m.ax, az: m.az, rel: m.rel, ry0: m.ry0, sx0: m.sx0, sy0: m.sy0, sz0: m.sz0, group });
        m.rec.obj.userData.editable = group;
        return m.rec;
      });
      group._recompute();
      this._refreshEditable(group);
    };

    return { parts: result, undo };
  }

  getEditables() { return this.editables; }

  getPickTargets() { return { instanced: this._pickMeshes, objects: this._pickObjects }; }

  resolvePick(hit) {
    if (!hit || !hit.object) return null;
    if (hit.instanceId !== undefined && hit.instanceId !== null) {
      return this._editableByInstance.get(`${hit.object.uuid}:${hit.instanceId}`) || null;
    }
    return hit.object.userData.editable || null;
  }

  exportOverrides() {
    const ops = this._structuralOps.slice();
    const mods = this.editables.map((g) => g.toOverride()).filter(Boolean);
    return [...ops, ...mods];
  }

  applyOverrides(list = []) {
    let applied = 0;
    const missing = [];
    const touched = [];
    for (const o of list) {
      if (o.op === 'split') {
        const g = this._editableById.get(o.id);
        if (g) {
          this.splitEditable(g, true);
          applied++;
        } else {
          missing.push(o.id);
        }
        continue;
      }
      if (o.op === 'clone') {
        const src = this._editableById.get(o.sourceId);
        if (!src) { missing.push(o.sourceId); continue; }
        const cloned = this.cloneEditable(src, o.x ?? src.x, o.z ?? src.z, o.id);
        if (cloned) {
          cloned.setTransform({ x: o.x, z: o.z, rotDeg: o.rotDeg, scale: o.scale, scaleY: o.scaleY }, false);
          cloned.setHidden(!!o.hidden, false);
          touched.push(cloned);
          applied++;
        }
        continue;
      }

      const g = this._editableById.get(o.id);
      if (!g) { missing.push(o.id); continue; }
      g.setTransform({ x: o.x, z: o.z, rotDeg: o.rotDeg, scale: o.scale, scaleY: o.scaleY }, false);
      g.setHidden(!!o.hidden, false);
      touched.push(g);
      applied++;
    }
    for (const g of touched) this._refreshEditable(g);
    if (missing.length) console.warn(`[CityGenerator] ${missing.length} override(s) sem correspondência:`, missing);
    return applied;
  }

  _buildFloorPhysics() {
    if (!this.physicsWorld) return;

    // Rede de segurança: caixa larga 6 m abaixo do nível base (abaixo do fundo do mar/lago/rio).
    const halfY = 10;
    this._floorHalfY = halfY;
    this._floorDrop = 6;
    const floorShape = new CANNON.Box(new CANNON.Vec3(this.worldSize, halfY, this.worldSize));
    const floorBody = new CANNON.Body({ mass: 0, material: this.physicsMaterial || undefined });
    floorBody.addShape(floorShape);
    floorBody.position.set(0, this.baseHeight - this._floorDrop - halfY, 0);
    this.physicsWorld.addBody(floorBody);
    this._physicsBodies.push(floorBody);
    this._floorBody = floorBody;

    // Piso real: heightfield com a MESMA altura do visual (ruas, calçadas, praia, lago, rio, pontes).
    this._terrainBody = new CANNON.Body({ mass: 0, material: this.physicsMaterial || undefined });
    this._terrainBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    this._rebuildTerrainPhysics(false);
    this.physicsWorld.addBody(this._terrainBody);
    this._physicsBodies.push(this._terrainBody);
  }

  /** Recria só a forma do heightfield (CPU/física; nenhum buffer de GPU é tocado). */
  _rebuildTerrainPhysics(replace = true) {
    const body = this._terrainBody;
    if (!body) return;
    const n = HF_POINTS;
    const half = this.worldSize / 2;
    const es = this.worldSize / (n - 1);
    const data = new Array(n);
    for (let i = 0; i < n; i++) {
      const col = new Array(n);
      const x = -half + i * es;
      for (let j = 0; j < n; j++) col[j] = this.getSurfaceHeight(x, half - j * es);
      data[i] = col;
    }
    const shape = new CANNON.Heightfield(data, { elementSize: es });
    if (replace && body.shapes.length) body.removeShape(body.shapes[0]);
    body.addShape(shape);
    body.position.set(-half, 0, half);
    body.aabbNeedsUpdate = true;
    this._terrainHF = shape;
    this._hfDirtyAt = null;
  }

  _buildPhysicsProxies() {
    if (!this.physicsWorld) return;

    for (const mesh of this.collisionMeshes) {
      if (mesh === this.groundMesh || this._bodiedMeshes.has(mesh)) continue;

      const sx = Math.max(mesh.scale.x / 2, 0.05);
      const sy = Math.max(mesh.scale.y / 2, 0.05);
      const sz = Math.max(mesh.scale.z / 2, 0.05);

      const shape = new CANNON.Box(new CANNON.Vec3(sx, sy, sz));
      const body = new CANNON.Body({ mass: 0, material: this.physicsMaterial || undefined });
      body.addShape(shape);
      body.position.copy(mesh.position);
      body.quaternion.copy(mesh.quaternion);

      this.physicsWorld.addBody(body);
      this._physicsBodies.push(body);
      this._proxyBodyPairs.push({ mesh, body });
      this._bodiedMeshes.add(mesh);
    }
  }

  _syncPhysics() {
    if (!this.physicsWorld) return;

    if (this._floorBody) {
      this._floorBody.position.y = this.baseHeight - this._floorDrop - this._floorHalfY;
      this._floorBody.aabbNeedsUpdate = true;
    }
    for (const pair of this._proxyBodyPairs) this._syncPair(pair);
  }

  _syncPair({ mesh, body }) {
    const hidden = !!mesh.userData.editorHidden;
    body.position.set(mesh.position.x, hidden ? -9999 : mesh.position.y, mesh.position.z);
    body.quaternion.set(mesh.quaternion.x, mesh.quaternion.y, mesh.quaternion.z, mesh.quaternion.w);

    const shape = body.shapes[0];
    const hx = Math.max(mesh.scale.x / 2, 0.05), hy = Math.max(mesh.scale.y / 2, 0.05), hz = Math.max(mesh.scale.z / 2, 0.05);
    const he = shape.halfExtents;
    if (Math.abs(he.x - hx) > 1e-4 || Math.abs(he.y - hy) > 1e-4 || Math.abs(he.z - hz) > 1e-4) {
      he.set(hx, hy, hz);
      shape.updateConvexPolyhedronRepresentation();
      shape.updateBoundingSphereRadius();
      body.updateBoundingRadius();
    }
    body.aabbNeedsUpdate = true;
  }

  _syncInstancedProxies() {
    for (const proxy of this.collisionMeshes) this._syncOneInstancedProxy(proxy);
  }

  /**
   * Reescreve UMA instância a partir do registro (porta abrindo, garagem enrolando, garagem
   * trocada pela casca oca) e acerta o corpo físico dela. Nada é criado nem destruído.
   */
  refreshInstanceRecord(rec) {
    if (!rec) return;
    this._writeRecord(rec);
    rec.mesh.instanceMatrix.needsUpdate = true;
    this._ensureProxyMaps();
    const proxy = this._proxyByInstance.get(`${rec.mesh.uuid}:${rec.i}`);
    if (!proxy) return;
    this._syncOneInstancedProxy(proxy);
    const pair = this._pairByMesh.get(proxy);
    if (pair) this._syncPair(pair);
  }

  /** Esconde (ou mostra) um objeto editável inteiro — casa, prédio — com a física junto. */
  setEditableHidden(id, hidden = true) {
    const g = this._editableById.get(id);
    if (!g) return false;
    g.setHidden(!!hidden, false);
    this._refreshEditable(g);
    return true;
  }

  _syncOneInstancedProxy(proxy) {
    const src = proxy.userData && proxy.userData.src;
    if (!src) return;
    const m = this._tmpMat, pos = this._tmpPos, quat = this._tmpQuat, scale = this._tmpScale;
    src.mesh.getMatrixAt(src.i, m);
    m.decompose(pos, quat, scale);
    proxy.position.copy(pos);
    proxy.quaternion.copy(quat);
    proxy.scale.copy(scale);
    proxy.userData.editorHidden = scale.x < 1e-4;
  }

  /** Índices (instância -> proxy e malha -> corpo físico) para sincronizar só o item editado. */
  _ensureProxyMaps() {
    if (this._proxyMapCount !== this.collisionMeshes.length || this._pairMapCount !== this._proxyBodyPairs.length) {
      this._proxyByInstance = new Map();
      for (const proxy of this.collisionMeshes) {
        const src = proxy.userData && proxy.userData.src;
        if (src) this._proxyByInstance.set(`${src.mesh.uuid}:${src.i}`, proxy);
      }
      this._pairByMesh = new Map();
      for (const pair of this._proxyBodyPairs) this._pairByMesh.set(pair.mesh, pair);
      this._proxyMapCount = this.collisionMeshes.length;
      this._pairMapCount = this._proxyBodyPairs.length;
    }
  }

  /** Sincroniza proxies e corpos físicos apenas do grupo editado (evita varrer centenas de objetos por pointermove). */
  _syncEditableProxies(g) {
    this._ensureProxyMaps();
    const sync = (mesh) => {
      const pair = this._pairByMesh.get(mesh);
      if (pair) this._syncPair(pair);
    };
    for (const r of g.members) {
      const proxy = this._proxyByInstance.get(`${r.mesh.uuid}:${r.i}`);
      if (!proxy) continue;
      this._syncOneInstancedProxy(proxy);
      sync(proxy);
    }
    for (const o of g.objects) sync(o.obj);
  }

  async _initDebugGUI() {
    try {
      const mod = await import('lil-gui');
      const GUI = mod.default || mod.GUI;
      this._gui = new GUI({ title: 'Nova Dracônia — Cidade' });

      const el = this._gui.domElement;
      el.style.right = 'auto';
      el.style.left = '15px';

      const state = {
        baseHeight: this.baseHeight,
        plazaRadius: this.plazaRadius,
        worldSize: this.worldSize,
      };

      this._gui.add(state, 'baseHeight', -20, 20, 0.5).name('Altura base (Y)')
        .onChange((v) => this.setParameters({ baseHeight: v }));
      this._gui.add(state, 'plazaRadius', 60, 220, 1).name('Raio da praça')
        .onChange((v) => this.setParameters({ plazaRadius: v }));
      this._gui.add(state, 'worldSize', 300, 6000, 10).name('Tamanho do solo (m)')
        .onChange((v) => this.setParameters({ worldSize: v }));
    } catch (err) {
      console.warn('[CityGenerator] lil-gui não disponível — debugGUI ignorado.', err);
    }
  }

  _attachCityShader(material, {
    uniforms = {},
    sharedDeclGLSL = '',
    vertexExtra = '',
    fragmentColorExtra = '',
    fragmentRoughnessExtra = '',
    fragmentEmissiveExtra = '',
    fragmentDeclGLSL = '', // só no fragment shader (pode usar fwidth, cameraPosition etc.)
    cacheKey,
  }) {
    if (!cacheKey) throw new Error('CityGenerator: _attachCityShader requer cacheKey único.');
    material.customProgramCacheKey = () => cacheKey;

    material.onBeforeCompile = (shader) => {
      Object.entries(uniforms).forEach(([key, val]) => { shader.uniforms[key] = val; });
      material.userData.shader = shader;

      const sharedBlock = `
        varying vec3 vCityWorldPos;
        varying vec3 vCityNormalW;
        ${NOISE_GLSL}
        ${sharedDeclGLSL}
      `;

      let vs = sharedBlock + shader.vertexShader;
      let fs = sharedBlock + fragmentDeclGLSL + shader.fragmentShader;

      const worldPosInject = `
        vec3 cityInstancedPos = position;
        vec3 cityInstancedNormal = normal;
        #ifdef USE_INSTANCING
          cityInstancedPos = (instanceMatrix * vec4(position, 1.0)).xyz;
          cityInstancedNormal = mat3(instanceMatrix) * normal;
        #endif
        vCityWorldPos = (modelMatrix * vec4(cityInstancedPos, 1.0)).xyz;
        vCityNormalW = normalize(mat3(modelMatrix) * cityInstancedNormal);
        ${vertexExtra}
      `;
      vs = vs.replace('#include <begin_vertex>', `#include <begin_vertex>\n${worldPosInject}`);

      if (fragmentColorExtra) {
        fs = fs.replace('#include <color_fragment>', `#include <color_fragment>\n${fragmentColorExtra}`);
      }
      if (fragmentRoughnessExtra) {
        fs = fs.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${fragmentRoughnessExtra}`);
      }
      if (fragmentEmissiveExtra) {
        fs = fs.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${fragmentEmissiveExtra}`);
      }

      shader.vertexShader = vs;
      shader.fragmentShader = fs;
    };

    material.needsUpdate = true;
    if (uniforms.uTime) this._shaderMaterials.push(material);
  }

  _groundMaterial() {
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1.0, metalness: 0.0 });
    this._attachCityShader(material, {
      uniforms: this._groundUniforms,
      sharedDeclGLSL: `uniform float uTime;\nuniform float uPlazaRadius;\nuniform float uWorldHalf;\nuniform float uBase;\n${LAYOUT_GLSL}`,
      cacheKey: 'city_ground_v7_praia',
      fragmentColorExtra: `
        vec2 gp = vCityWorldPos.xz;
        float gy = vCityWorldPos.y;
        vec3 cAsph = vec3(0.105, 0.102, 0.098);
        vec3 cSand = vec3(0.70, 0.62, 0.44);
        vec3 cWet  = vec3(0.36, 0.33, 0.25);
        vec3 cMud  = vec3(0.19, 0.18, 0.14);
        float grassN = cityFbm(gp * 0.08);
        vec3 grass = mix(vec3(0.20, 0.33, 0.13), vec3(0.33, 0.36, 0.18), smoothstep(0.35, 0.75, grassN));

        float gEdge = max(abs(gp.x), abs(gp.y));
        float gDistrict = lyDistrict(gp);
        float kx = lyK(gp.x), kz = lyK(gp.y);
        float dx = gp.x - kx * LY_S, dz = gp.y - kz * LY_S;
        float hwV = lyLineW(kx) * 0.5, hwH = lyLineW(kz) * 0.5;
        bool inV = abs(dx) < hwV && lyExistsV(kx, gp.y);
        bool inH = abs(dz) < hwH && lyExistsH(kz, gp.x);
        bool dry = gy > uBase - 0.12;
        bool street = (inV || inH) && dry;

        vec3 zone = cAsph;
        if (gEdge <= LY_CITY) {
          if (gDistrict > 2.5 && gDistrict < 3.5) zone = grass;        // parques e terreno do castelo
          if (length(gp) < 31.0) zone = grass;                           // ilha central da rotatória
        } else {
          float gCoast = uWorldHalf - min(90.0, uWorldHalf * 0.14);
          float gSandT = smoothstep(gCoast - 14.0, gCoast, gEdge);
          // orla SUL (Praia de Nova Dracônia, src/world/Beach.js): areia desde o calçadão até o mar
          if (gp.y > abs(gp.x)) gSandT = max(gSandT, smoothstep(LY_CITY + 6.4, LY_CITY + 8.0, gEdge));
          vec3 gSand = cSand * mix(0.93, 1.05, cityNoise2(gp * 0.9)) * mix(0.97, 1.02, cityNoise2(gp * 6.0));
          zone = mix(grass, gSand, gSandT);
          zone = mix(vec3(0.50, 0.49, 0.46), zone, smoothstep(LY_CITY + 6.0, LY_CITY + 6.6, gEdge)); // calçadão da orla
        }
        if (street) zone = cAsph;

        // margens e fundo (praia, lago, rio) pela profundidade real do vértice
        float under = uBase - gy;
        zone = mix(zone, cWet, smoothstep(0.02, 0.3, under));
        zone = mix(zone, cMud, smoothstep(0.7, 2.6, under));

        float grain = cityFbm(gp * 0.35);
        zone *= mix(0.9, 1.1, grain);
        zone += (cityNoise2(gp * 25.0) - 0.5) * 0.05;

        // ---- Sinalização das ruas de bairro (as avenidas k=0 são malhas do RoadSystem) ----
        float gMark = 0.0; float gYellow = 0.0;
        if (street && !(inV && inH)) {
          bool vert = inV && abs(kx) > 0.5;
          bool horz = inH && abs(kz) > 0.5;
          if (vert || horz) {
            float lat = vert ? dx : dz;                 // deslocamento lateral na rua
            float along = vert ? gp.y : gp.x;
            float hwSelf = vert ? hwV : hwH;
            float dCross = vert ? dz : dx;              // distância ao eixo da transversal mais próxima
            float hwCross = vert ? hwH : hwV;
            bool crossOk = vert ? lyExistsH(kz, kx * LY_S) : lyExistsV(kx, kz * LY_S);
            float dd = abs(dCross) - hwCross;           // distância da borda da transversal
            float inLane = step(abs(lat), hwSelf - 0.35);
            // mão direita: quem chega ao cruzamento está do lado direito do sentido de marcha
            float incoming = vert ? step(0.0, lat * dCross) : step(lat * dCross, 0.0);
            if (crossOk && dd < 5.6) {
              float zebra = step(1.0, dd) * step(dd, 4.0) * step(0.5, fract(lat / 1.2 + 0.25));
              // linha de retenção (CTB: 0,30–0,60 m) — 0,60 m, 0,4 m depois da faixa de pedestre
              float stopL = step(4.4, dd) * step(dd, 5.0) * incoming;
              gMark = max(zebra, stopL) * inLane;
            } else {
              float isBlv = step(LY_K - 0.5, abs(vert ? kx : kz));
              float dbl = 1.0 - smoothstep(0.06, 0.09, abs(abs(lat) - 0.17));
              float dash = (1.0 - smoothstep(0.08, 0.11, abs(lat))) * step(0.5, fract(along / 6.0));
              gYellow = mix(dash, dbl, isBlv);
            }
          }
        }
        float gWear = 0.75 + 0.25 * cityHash12(floor(gp * 30.0));
        zone = mix(zone, vec3(0.86, 0.85, 0.80), gMark * gWear);
        zone = mix(zone, vec3(0.93, 0.76, 0.16), gYellow * gWear);

        diffuseColor.rgb = zone;
      `,
      fragmentRoughnessExtra: `
        float gWetness = smoothstep(0.45, 0.85, cityNoise2(vCityWorldPos.xz * 0.08 + uTime * 0.01));
        roughnessFactor = mix(roughnessFactor, 0.35, gWetness * 0.5);
      `,
    });
    return material;
  }

  _oceanMaterial() {
    const material = new THREE.MeshStandardMaterial({
      color: 0x0c2d42, roughness: 0.25, metalness: 0.2, transparent: true, opacity: 0.92,
    });
    this._attachCityShader(material, {
      uniforms: { uTime: { value: 0 } },
      sharedDeclGLSL: 'uniform float uTime;',
      cacheKey: 'city_ocean_v1',
      fragmentColorExtra: `
        float wave = cityFbm(vCityWorldPos.xz * 0.05 + vec2(uTime * 0.04, uTime * 0.02));
        diffuseColor.rgb *= mix(0.85, 1.25, wave);
      `,
      fragmentRoughnessExtra: `
        roughnessFactor = mix(0.1, 0.4, cityNoise2(vCityWorldPos.xz * 0.1 + uTime * 0.03));
      `,
    });
    return material;
  }

  /**
   * Material de fachada procedural (janelas em coordenadas locais da caixa instanciada).
   * kind: 'glass' | 'office' | 'brick' | 'podium' | 'house'
   */
  _facadeMaterial(kind) {
    const presets = {
      glass: { color: GLASS_TOWER_COLOR, roughness: 0.55, metalness: 0.15 },
      office: { color: OFFICE_COLOR, roughness: 0.9, metalness: 0.02 },
      brick: { color: BRICK_COLOR, roughness: 0.92, metalness: 0.0 },
      podium: { color: PODIUM_COLOR, roughness: 0.6, metalness: 0.1 },
      house: { color: HOUSE_COLOR, roughness: 0.88, metalness: 0.0 },
    };
    const p = presets[kind];
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: p.roughness, metalness: p.metalness });
    this._attachCityShader(material, {
      uniforms: { uNight: this._nightU },
      sharedDeclGLSL: FACADE_SHARED,
      fragmentDeclGLSL: FACADE_FRAGMENT_DECL,
      vertexExtra: FACADE_VERTEX,
      cacheKey: `city_facade_${kind}_v1`,
      fragmentColorExtra: p.color,
      fragmentRoughnessExtra: FACADE_ROUGHNESS,
      fragmentEmissiveExtra: FACADE_EMISSIVE,
    });
    return material;
  }

  /** Parede lisa (garagem, platibanda, chaminé): sem janelas. */
  _plainMaterial(roughness = 0.9, metalness = 0.0) {
    return new THREE.MeshStandardMaterial({ color: 0xffffff, roughness, metalness });
  }

  _concreteJointFragmentGLSL(baseColorExpr) {
    return `
      float jointXDist = abs(fract(vCityWorldPos.x / 2.0 + 0.5) - 0.5);
      float jointZDist = abs(fract(vCityWorldPos.z / 2.0 + 0.5) - 0.5);
      float groove = 1.0 - smoothstep(0.0, 0.03, min(jointXDist, jointZDist));
      float swGrain = cityFbm(vCityWorldPos.xz * 0.6);
      vec3 swColor = ${baseColorExpr} * mix(0.94, 1.06, swGrain);
      swColor *= mix(1.0, 0.55, groove);
      diffuseColor.rgb = swColor;
    `;
  }

  _sidewalkMaterial() {
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 });
    material.polygonOffset = true;
    material.polygonOffsetFactor = -1;
    material.polygonOffsetUnits = -1;
    this._attachCityShader(material, {
      cacheKey: 'city_sidewalk_v1',
      fragmentColorExtra: this._concreteJointFragmentGLSL('vec3(0.54, 0.53, 0.50)'),
    });
    return material;
  }

  _curbMaterial() {
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
    material.polygonOffset = true;
    material.polygonOffsetFactor = -1;
    material.polygonOffsetUnits = -1;
    this._attachCityShader(material, {
      cacheKey: 'city_curb_v1',
      fragmentColorExtra: this._concreteJointFragmentGLSL('vec3(0.62, 0.61, 0.57)'),
    });
    return material;
  }

  /** Laje do quarteirão: calçada (3 m) na borda + interior (grama nos bairros, praça no centro). */
  _slabMaterial() {
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 });
    this._attachCityShader(material, {
      cacheKey: 'city_block_slab_v1',
      sharedDeclGLSL: LAYOUT_GLSL,
      fragmentColorExtra: `
        vec2 sp = vCityWorldPos.xz;
        float sd = lyEdgeDist(sp);
        float sDist = lyDistrict(sp);
        float jx = abs(fract(sp.x / 1.5 + 0.5) - 0.5), jz = abs(fract(sp.y / 1.5 + 0.5) - 0.5);
        float groove = 1.0 - smoothstep(0.0, 0.03, min(jx, jz));
        vec3 walk = vec3(0.58, 0.57, 0.54) * mix(0.94, 1.06, cityFbm(sp * 0.6)) * mix(1.0, 0.6, groove);
        float gN = cityFbm(sp * 0.09);
        vec3 grass = mix(vec3(0.21, 0.34, 0.14), vec3(0.31, 0.37, 0.18), smoothstep(0.35, 0.75, gN));
        float px = abs(fract(sp.x / 3.0 + 0.5) - 0.5), pz = abs(fract(sp.y / 3.0 + 0.5) - 0.5);
        vec3 plaza = vec3(0.46, 0.44, 0.41) * mix(1.0, 0.75, 1.0 - smoothstep(0.0, 0.025, min(px, pz)));
        vec3 lot = sDist > 1.5 && sDist < 2.5 ? grass : (sDist > 3.5 ? vec3(0.33, 0.33, 0.32) : plaza);
        vec3 sc = mix(lot, walk, 1.0 - smoothstep(${f1(LAYOUT.sidewalk - 0.05)}, ${f1(LAYOUT.sidewalk)}, sd));
        sc = mix(sc, vec3(0.70, 0.69, 0.66), 1.0 - smoothstep(0.25, 0.32, sd));   // meio-fio
        if (abs(normalize(vCityNormalW).y) < 0.5) sc = vec3(0.62, 0.61, 0.58);   // face do meio-fio
        diffuseColor.rgb = sc;
      `,
    });
    return material;
  }


  _garageDoorMaterial() {
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.2 });
    this._attachCityShader(material, {
      cacheKey: 'city_garage_door_v1',
      fragmentColorExtra: `
        float gPanel = 1.0 - smoothstep(0.0, 0.03, abs(fract(vCityWorldPos.y / 0.55) - 0.5) - 0.44);
        diffuseColor.rgb = mix(vec3(0.88, 0.87, 0.83), vec3(0.62, 0.61, 0.58), gPanel);
      `,
    });
    return material;
  }

  _pierMaterial() { return new THREE.MeshStandardMaterial({ color: 0x5b3a22, roughness: 1.0 }); }
  _warehouseMaterial() { return new THREE.MeshStandardMaterial({ color: 0x6b3f2a, roughness: 0.95, metalness: 0.1 }); }
  _lampMetalMaterial() { return new THREE.MeshStandardMaterial({ color: 0x2b2b2b, roughness: 0.75, metalness: 0.4 }); }
  _lampBulbMaterial() {
    return new THREE.MeshStandardMaterial({
      color: 0xffb066, emissive: 0xff8c3a, emissiveIntensity: 1.3, roughness: 0.4,
    });
  }
  _neonMaterial(hex) {
    return new THREE.MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: 1.0, roughness: 0.5 });
  }
  _acUnitMaterial() { return new THREE.MeshStandardMaterial({ color: 0x4d524f, roughness: 0.8, metalness: 0.3 }); }
  _marqueeMaterial() { return new THREE.MeshStandardMaterial({ color: 0x7a1f1f, roughness: 0.6, metalness: 0.1 }); }
  _trashCanMaterial() { return new THREE.MeshStandardMaterial({ color: 0x3a3f3a, roughness: 0.7, metalness: 0.5 }); }
  _crateMaterial() { return new THREE.MeshStandardMaterial({ color: 0x5c4630, roughness: 0.9, metalness: 0.0 }); }
  _barricadeMaterial() { return new THREE.MeshStandardMaterial({ color: 0xc8c3b8, roughness: 0.9, metalness: 0.0 }); }

  _buildGround() {
    const geo = new THREE.PlaneGeometry(this.worldSize, this.worldSize, this.groundSegments, this.groundSegments);
    geo.rotateX(-Math.PI / 2);
    geo.attributes.position.setUsage(THREE.DynamicDrawUsage);

    this.groundMesh = new THREE.Mesh(geo, this._groundMaterial());
    this.groundMesh.receiveShadow = true;
    this.groundMesh.name = 'CityGroundTerrain';

    this._writeGroundHeights();
    this.collisionMeshes.push(this.groundMesh);
  }

  _writeGroundHeights() {
    const geo = this.groundMesh.geometry;
    const pos = geo.attributes.position;
    const s = this.groundMesh.scale.x;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, this.getTerrainHeight(pos.getX(i) * s, pos.getZ(i) * s));
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.attributes.normal.needsUpdate = true;
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
  }

  _buildOcean() {
    // Anel quadrado: buraco central maior que a ilha + oceano do WaterSystem. Escala junto com o mundo.
    const a = this.worldSize * OCEAN_INNER, b = this.worldSize * OCEAN_OUTER;
    const v = [
      -b, 0, -b, b, 0, -b, b, 0, b, -b, 0, b, // externo
      -a, 0, -a, a, 0, -a, a, 0, a, -a, 0, a, // interno
    ];
    const idx = [];
    for (let i = 0; i < 4; i++) {
      const o0 = i, o1 = (i + 1) % 4, i0 = 4 + i, i1 = 4 + ((i + 1) % 4);
      idx.push(o0, i0, o1, o1, i0, i1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, this._oceanMaterial());
    mesh.position.y = this.baseHeight - OCEAN_DEPTH;
    mesh.name = 'DecorativeOcean';
    this.oceanMesh = mesh;
    this.group.add(mesh);
  }

  // ===========================================================================
  // QUARTEIRÕES (grade estilo GTA): calçadas/lotes, centro com prédios alinhados,
  // bairros com casas (com e sem garagem), parques, lago, rio e pontes.
  // ===========================================================================

  _forEachBlock(fn) {
    const K = LAYOUT.K;
    for (let bi = -K; bi < K; bi++) {
      for (let bj = -K; bj < K; bj++) fn(bi, bj, districtOf(bi, bj), blockBounds(bi, bj));
    }
  }

  _extrudeOutline(pts, h) {
    const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, z)));
    const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 6 });
    geo.rotateX(Math.PI / 2); // (x, y, z) -> (x, -z, y): o "y" do contorno vira o z do mundo
    geo.translate(0, h, 0);
    return geo;
  }

  _roundedRectOutline(w, d, r) {
    const pts = [];
    const hx = w / 2, hz = d / 2;
    const corner = (cx, cz, a0) => {
      for (let i = 0; i <= 6; i++) {
        const a = a0 + (i / 6) * (Math.PI / 2);
        pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
      }
    };
    corner(hx - r, hz - r, 0);
    corner(-hx + r, hz - r, Math.PI / 2);
    corner(-hx + r, -hz + r, Math.PI);
    corner(hx - r, -hz + r, Math.PI * 1.5);
    return pts;
  }

  _buildBlockSlabs() {
    const EXTRA = 40;
    const slabH = LAYOUT.slabH;
    const material = this._slabMaterial();
    const blocks = [];
    this._forEachBlock((bi, bj, district, b) => {
      if (district === 'centro' || district === 'residencial' || district === 'docas') blocks.push({ bi, bj, b });
    });

    const geo = this._extrudeOutline(this._roundedRectOutline(78, 78, LAYOUT.corner), slabH);
    const ringGeo = this._extrudeOutline(ringBlockOutline(), slabH);
    const mesh = new THREE.InstancedMesh(geo, material, blocks.length + EXTRA);
    const ringMesh = new THREE.InstancedMesh(ringGeo, material, 4 + EXTRA);
    for (const m of [mesh, ringMesh]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.receiveShadow = true;
    }

    const ringRot = { '0,0': 0, '0,-1': Math.PI / 2, '-1,-1': Math.PI, '-1,0': -Math.PI / 2 };
    let n = 0, nr = 0;
    for (const { bi, bj, b } of blocks) {
      if (isRingBlock(bi, bj)) {
        const g = this._newEditable('calcada', 'Calçada da rotatória', 0, 0, `calcada_anel@${bi},${bj}`);
        this._place(ringMesh, nr++, { x: 0, z: 0, rel: 0, ry: ringRot[`${bi},${bj}`] }, g);
        continue;
      }
      const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
      const g = this._newEditable('calcada', 'Calçada do quarteirão', cx, cz);
      this._place(mesh, n++, { x: cx, z: cz, rel: 0, sx: (b.x1 - b.x0) / 78, sy: 1, sz: (b.z1 - b.z0) / 78 }, g);
    }
    mesh.count = n;
    ringMesh.count = nr;
    this.slabMesh = mesh;
    this.group.add(mesh, ringMesh);
    this._registerPick(mesh, ringMesh);
  }

  /** Lotes 2×2 de um quarteirão (bordas já descontando a calçada). */
  _blockLots(b) {
    const sw = LAYOUT.sidewalk;
    const mx = (b.x0 + b.x1) / 2, mz = (b.z0 + b.z1) / 2;
    const xs = [[b.x0 + sw, mx - 1], [mx + 1, b.x1 - sw]];
    const zs = [[b.z0 + sw, mz - 1], [mz + 1, b.z1 - sw]];
    const lots = [];
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 2; j++) lots.push({ x0: xs[i][0], x1: xs[i][1], z0: zs[j][0], z1: zs[j][1], i, j });
    }
    return lots;
  }

  _isReservedLot(lot) {
    // lotes das lojas (roupas AURA e armas ARSENAL), das delegacias e dos restaurantes: sem prédio gerado
    return [LAYOUT.shop, LAYOUT.gunShop, ...(LAYOUT.police || []), ...(LAYOUT.food || [])].some((s) => s && s.x > lot.x0 && s.x < lot.x1 && s.z > lot.z0 && s.z < lot.z1);
  }

  _newInstanced(geo, mat, capacity, { shadow = true } = {}) {
    const m = new THREE.InstancedMesh(geo, mat, capacity);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.castShadow = shadow;
    m.receiveShadow = true;
    return m;
  }

  /**
   * Centro (downtown): cada lote recebe um prédio composto, como nas cidades do GTA:
   *  - pódio comercial no alinhamento da calçada (vitrines + letreiro da marca);
   *  - torre recuada (vidro, escritório em pedra ou residencial em tijolo);
   *  - torres altas ganham um segundo corpo mais estreito, platibanda, casa de máquinas e antena.
   */
  _buildDowntown() {
    const EXTRA = 160;
    const box = new THREE.BoxGeometry(1, 1, 1);
    const glass = this._newInstanced(box, this._facadeMaterial('glass'), 120 + EXTRA);
    const office = this._newInstanced(box, this._facadeMaterial('office'), 120 + EXTRA);
    const brick = this._newInstanced(box, this._facadeMaterial('brick'), 120 + EXTRA);
    const podium = this._newInstanced(box, this._facadeMaterial('podium'), 120 + EXTRA);
    const cap = this._newInstanced(box, this._plainMaterial(0.75, 0.25), 260 + EXTRA);
    const ac = this._newInstanced(box, this._acUnitMaterial(), 520 + EXTRA * 2);
    const spire = this._newInstanced(new THREE.CylinderGeometry(0.08, 0.22, 1, 8), this._plainMaterial(0.4, 0.8), 60 + EXTRA);

    const color = new THREE.Color();
    const n = { glass: 0, office: 0, brick: 0, podium: 0, cap: 0, ac: 0, spire: 0 };
    const meshes = { glass, office, brick };
    this._plazaSpots = [];

    this._forEachBlock((bi, bj, district, b) => {
      if (district !== 'centro') return;
      for (const lot of this._blockLots(b)) {
        if (this._isReservedLot(lot)) continue;
        this._reseed(bi * 13 + 101, bj * 17 + lot.i * 3 + lot.j + 211);
        const cx = (lot.x0 + lot.x1) / 2, cz = (lot.z0 + lot.z1) / 2;
        if (isRingBlock(bi, bj)) {
          // só o lote do canto externo: os outros ficam livres (praça em volta da rotatória)
          const nx = Math.min(Math.abs(lot.x0), Math.abs(lot.x1)), nz = Math.min(Math.abs(lot.z0), Math.abs(lot.z1));
          if (Math.hypot(nx, nz) < 64) { this._plazaSpots.push({ x: cx, z: cz }); continue; }
        }
        if (this._rand() < 0.08) { this._plazaSpots.push({ x: cx, z: cz }); continue; }

        const fw = (lot.x1 - lot.x0) - 0.8, fd = (lot.z1 - lot.z0) - 0.8;
        if (this._anyRoadHit(cx, cz, Math.max(fw, fd) * 0.5)) { this._plazaSpots.push({ x: cx, z: cz }); continue; }

        const dist = Math.hypot(cx, cz);
        const roll = this._rand();
        let type;
        if (dist < 140) type = roll < 0.6 ? 'glass' : 'office';
        else if (dist < 230) type = roll < 0.3 ? 'glass' : roll < 0.72 ? 'office' : 'brick';
        else type = roll < 0.55 ? 'brick' : 'office';

        let H;
        if (type === 'glass') H = 55 + 95 * Math.exp(-dist / 150) * this._randomRange(0.6, 1.15);
        else if (type === 'office') H = 24 + 50 * Math.exp(-dist / 180) * this._randomRange(0.6, 1.2);
        else H = 13 + this._randomRange(0, 16);
        const podH = type === 'brick' ? 4.5 : (this._rand() < 0.3 ? 9.6 : 4.8);
        if (n[type] >= 120 || n.podium >= 120) continue;

        const label = { glass: 'Torre de vidro', office: 'Prédio de escritórios', brick: 'Prédio residencial' }[type];
        const g = this._newEditable('predio', label, cx, cz);

        // pódio comercial (cor da marca no letreiro)
        color.setHSL(this._rand(), this._randomRange(0.55, 0.8), this._randomRange(0.38, 0.5));
        this._place(podium, n.podium, { x: cx, z: cz, rel: podH / 2, sx: fw, sy: podH, sz: fd }, g);
        podium.setColorAt(n.podium++, color);

        // torre
        const set = type === 'glass' ? this._randomRange(2.5, 5) : type === 'office' ? this._randomRange(0.8, 2.2) : 0;
        const tw = fw - set * 2, td = fd - set * 2;
        const upper = type === 'glass' && H > 85;
        const shaftH = upper ? (H - podH) * 0.7 : H - podH;
        if (type === 'office') color.setHSL(this._randomRange(0.07, 0.12), this._randomRange(0.08, 0.2), this._randomRange(0.55, 0.74));
        else if (type === 'brick') color.setHSL(this._randomRange(0.01, 0.05), this._randomRange(0.42, 0.6), this._randomRange(0.27, 0.37));
        else color.setRGB(1, 1, 1);
        const mesh = meshes[type];
        this._place(mesh, n[type], { x: cx, z: cz, rel: podH + shaftH / 2, sx: tw, sy: shaftH, sz: td }, g);
        mesh.setColorAt(n[type]++, color);
        let topY = podH + shaftH, topW = tw, topD = td;
        if (upper && n.glass < 120) {
          const uh = H - podH - shaftH;
          topW = tw - 6; topD = td - 6;
          this._place(glass, n.glass, { x: cx, z: cz, rel: topY + uh / 2, sx: topW, sy: uh, sz: topD }, g);
          glass.setColorAt(n.glass++, color.setRGB(1, 1, 1));
          topY += uh;
        }

        // platibanda (borda do topo) + casa de máquinas + antena
        color.setHSL(0.6, 0.03, type === 'glass' ? 0.2 : 0.32);
        this._place(cap, n.cap, { x: cx, z: cz, rel: topY + 0.5, sx: topW + 0.4, sy: 1.0, sz: topD + 0.4 }, g);
        cap.setColorAt(n.cap++, color);
        if (set > 0.5) { // telhado do pódio aparente
          color.setHSL(0.6, 0.02, 0.3);
          this._place(cap, n.cap, { x: cx, z: cz, rel: podH + 0.3, sx: fw + 0.2, sy: 0.6, sz: fd + 0.2 }, g);
          cap.setColorAt(n.cap++, color);
        }
        if (H > 40) {
          color.setHSL(0.6, 0.03, 0.42);
          this._place(cap, n.cap, { x: cx + topW * 0.15, z: cz - topD * 0.1, rel: topY + 2.4, sx: topW * 0.35, sy: 2.8, sz: topD * 0.3 }, g);
          cap.setColorAt(n.cap++, color);
        }
        const acCount = 2 + Math.floor(this._rand() * 3);
        for (let a = 0; a < acCount && n.ac < 520; a++) {
          const s = this._randomRange(1.3, 2.2);
          this._place(ac, n.ac++, {
            x: cx + this._randomRange(-topW * 0.35, topW * 0.35), z: cz + this._randomRange(-topD * 0.35, topD * 0.35),
            ax: cx, az: cz, rel: topY + 1.0 + s * 0.35, ry: (Math.PI / 2) * Math.floor(this._rand() * 4),
            sx: s, sy: s * 0.7, sz: s,
          }, g);
        }
        if (type === 'glass' && H > 100 && this._rand() < 0.65 && n.spire < 60) {
          const sh = this._randomRange(8, 18);
          this._place(spire, n.spire++, { x: cx, z: cz, rel: topY + 1.0 + sh / 2, sy: sh }, g);
        }

        this._mapRects.push({ x: cx, z: cz, w: fw, d: fd, h: H, kind: type });
      }
    });

    glass.count = n.glass; office.count = n.office; brick.count = n.brick;
    podium.count = n.podium; cap.count = n.cap; ac.count = n.ac; spire.count = n.spire;
    for (const m of [glass, office, brick, podium, cap]) if (m.instanceColor) m.instanceColor.needsUpdate = true;

    const all = [podium, glass, office, brick, cap, ac, spire];
    this.group.add(...all);
    this._registerPick(...all);
    this.buildingGlassMesh = glass;
    this.buildingConcreteMesh = office;
    this.buildingBrickMesh = brick;
    this.buildingPodiumMesh = podium;

    for (const m of [podium, glass, office, brick]) {
      this._collidableInstancedMeshes.add(m);
      this._pushInstancedBoxProxies(m, m.count, 'BuildingCollisionProxy');
    }
  }

  /** Prisma de telhado (cumeeira no eixo X local), base em y = 0, com forro embaixo (nada de "vão"). */
  _buildRoofGeometry() {
    const A = [-0.5, 0, -0.5], B = [0.5, 0, -0.5], C = [0.5, 1, 0], D = [-0.5, 1, 0];
    const E = [-0.5, 0, 0.5], F = [0.5, 0, 0.5];
    const tris = [
      A, C, B, A, D, C, // água de trás
      E, F, C, E, C, D, // água da frente
      B, C, F, A, E, D, // oitões
      A, B, F, A, F, E, // forro (face de baixo, normal -y)
    ];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3));
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Bairros residenciais: casas montadas no referencial LOCAL de cada lote (frente = +z local,
   * virada para a rua) e só depois giradas para o mundo. A porta fica sempre no vão central do
   * térreo da fachada da frente, que o shader deixa sem janela; o telhado assenta 8 cm abaixo
   * do topo da parede e tem forro, então não há fresta nem deslocamento.
   */
  _buildHouses() {
    const EXTRA = 160;
    const MAX = 360 + EXTRA, MAXG = 220 + EXTRA;
    const slabH = LAYOUT.slabH, sw = LAYOUT.sidewalk;
    const box = new THREE.BoxGeometry(1, 1, 1);
    const P = {
      walls: this._newInstanced(box, this._facadeMaterial('house'), MAX),
      roof: this._newInstanced(this._buildRoofGeometry(), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82 }), MAX),
      chimney: this._newInstanced(box, this._plainMaterial(0.9), MAX),
      door: this._newInstanced(box, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 }), MAX),
      canopy: this._newInstanced(box, this._plainMaterial(0.7), MAX),
      step: this._newInstanced(box, new THREE.MeshStandardMaterial({ color: 0x9b9890, roughness: 0.95 }), MAX),
      walk: this._newInstanced(box, new THREE.MeshStandardMaterial({ color: 0xa8a49b, roughness: 0.95 }), MAX, { shadow: false }),
      garage: this._newInstanced(box, this._plainMaterial(0.88), MAXG),
      garageRoof: this._newInstanced(box, new THREE.MeshStandardMaterial({ color: 0x3a3a3c, roughness: 0.8 }), MAXG),
      garageDoor: this._newInstanced(box, this._garageDoorMaterial(), MAXG),
      driveway: this._newInstanced(box, new THREE.MeshStandardMaterial({ color: 0x8d8a84, roughness: 0.95 }), MAXG, { shadow: false }),
    };
    const cnt = Object.fromEntries(Object.keys(P).map((k) => [k, 0]));
    const color = new THREE.Color();
    const wallColor = new THREE.Color();
    this._treeSpots = this._treeSpots || [];
    this._houseRecords = [];

    this._forEachBlock((bi, bj, district, b) => {
      if (district !== 'residencial') return;
      const alongX = ((bi + bj) & 1) === 0; // alterna a orientação das fileiras entre quarteirões
      const rows = alongX
        ? [{ front: [0, -1], edge: b.z0, a0: b.x0, a1: b.x1 }, { front: [0, 1], edge: b.z1, a0: b.x0, a1: b.x1 }]
        : [{ front: [-1, 0], edge: b.x0, a0: b.z0, a1: b.z1 }, { front: [1, 0], edge: b.x1, a0: b.z0, a1: b.z1 }];

      rows.forEach((row, ri) => {
        const nLots = 5;
        const lotW = (row.a1 - row.a0 - sw * 2) / nLots;
        const ry = Math.atan2(row.front[0], row.front[1]); // +z local aponta para a rua
        const cosR = Math.cos(ry), sinR = Math.sin(ry);
        const inward = [-row.front[0], -row.front[1]];
        for (let i = 0; i < nLots; i++) {
          if (cnt.walls >= MAX - EXTRA) return;
          this._reseed(bi * 41 + bj * 7 + 3001, ri * 10 + i);
          const lotC = row.a0 + sw + lotW * (i + 0.5);
          const hasGarage = this._rand() < 0.45 && cnt.garage < MAXG - EXTRA;
          const floors = this._rand() < 0.35 ? 2 : 1;
          const wallH = floors * 2.9 + 0.3;
          const w = hasGarage ? this._randomRange(7.4, 8.4) : this._randomRange(8.5, 10.5);
          const d = this._randomRange(8, 10);
          const side = this._rand() < 0.5 ? -1 : 1; // lado da garagem (eixo x local)
          const setback = sw + 5;                     // frente da casa a 8 m da rua
          const along = lotC - (hasGarage ? side * 2.2 * (alongX ? cosR : -sinR) : 0);
          const depth = setback + d / 2;
          const cx = alongX ? along : row.edge + inward[0] * depth;
          const cz = alongX ? row.edge + inward[1] * depth : along;
          // local (lx, lz) -> mundo
          const L = (lx, lz) => ({ x: cx + lx * cosR + lz * sinR, z: cz - lx * sinR + lz * cosR });
          const put = (key, lx, ly, lz, sx, sy, sz, col = null, geoRel = null) => {
            const p = L(lx, lz);
            const idx = cnt[key]++;
            const rec = this._place(P[key], idx, { x: p.x, z: p.z, ax: cx, az: cz, rel: geoRel ?? (slabH + ly), ry, sx, sy, sz }, g);
            if (col) P[key].setColorAt(idx, col);
            rec.world = p;   // centro da peça no mundo (portas e garagens são animadas por estes registros)
            return rec;
          };

          const g = this._newEditable('casa', hasGarage ? 'Casa com garagem' : 'Casa', cx, cz);
          wallColor.setHSL(this._rand() < 0.6 ? this._randomRange(0.06, 0.14) : this._randomRange(0.5, 0.6),
            this._randomRange(0.2, 0.42), this._randomRange(0.62, 0.8));
          put('walls', 0, wallH / 2, 0, w, wallH, d, wallColor);

          const roofH = this._randomRange(1.6, 2.3);
          color.setHSL(this._rand() < 0.5 ? 0.02 : 0.07, this._randomRange(0.25, 0.55), this._randomRange(0.18, 0.32));
          put('roof', 0, 0, 0, w + 0.6, roofH, d + 0.8, color, slabH + wallH - 0.08);
          if (this._rand() < 0.4) {
            color.setHSL(0.03, 0.35, 0.32);
            put('chimney', side * -w * 0.28, wallH + roofH * 0.5, -d * 0.12, 0.6, roofH + 0.9, 0.6, color);
          }

          // porta no vão central do térreo (mesma regra do shader) + cobertura + degrau + caminho
          const dx = houseDoorLocalX(w);
          color.setHSL(this._rand() < 0.5 ? 0.07 : this._rand(), 0.45, 0.25);
          const doorRec = put('door', dx, 1.075, d / 2 + 0.04, Math.min(1.0, houseBayWidth(w) - 0.6), 2.15, 0.08, color);
          color.setHSL(0.6, 0.02, 0.85);
          put('canopy', dx, 2.45, d / 2 + 0.45, 1.7, 0.12, 0.9, color);
          put('step', dx, 0.09, d / 2 + 0.45, 1.6, 0.18, 0.9);
          const walkLen = setback - 0.9 - sw;
          put('walk', dx, 0.015, d / 2 + 0.9 + walkLen / 2, 1.2, 0.03, walkLen);

          let garageRec = null, garageDoorRec = null;
          if (hasGarage) {
            const gx = side * (w / 2 + 2.15);
            garageRec = put('garage', gx, 1.45, d / 2 - 2.5, 4.2, 2.9, 6, wallColor);
            put('garageRoof', gx, 2.99, d / 2 - 2.5, 4.5, 0.18, 6.3);
            garageDoorRec = put('garageDoor', gx, 1.15, d / 2 + 0.54, 3.3, 2.3, 0.08);
            const dLen = setback - 0.5 - sw;
            put('driveway', gx, 0.015, d / 2 + 0.5 + dLen / 2, 3.4, 0.03, dLen);
            const gp = L(gx, d / 2 - 2.5);
            const turned = Math.abs(sinR) > 0.5;
            this._mapRects.push({ x: gp.x, z: gp.z, w: turned ? 6 : 4.2, d: turned ? 4.2 : 6, h: 2.9, kind: 'garagem' });
          }

          const turned = Math.abs(sinR) > 0.5;
          this._mapRects.push({ x: cx, z: cz, w: turned ? d : w, d: turned ? w : d, h: wallH + roofH, kind: 'casa' });
          this._houseRecords.push({
            cx, cz, ry, w, d, wallH, roofH, doorX: dx, hasGarage, side, floors,
            id: g.id, doorRec, garageRec, garageDoorRec, gx: hasGarage ? side * (w / 2 + 2.15) : 0, wallColor: wallColor.getHex(),
          });

          if (this._rand() < 0.3) {
            const t = L(-side * w * 0.4, d / 2 + 2.6);
            this._treeSpots.push({ x: t.x, z: t.z, small: true });
          }
        }
      });
    });

    for (const k of Object.keys(P)) P[k].count = cnt[k];
    for (const m of Object.values(P)) if (m.instanceColor) m.instanceColor.needsUpdate = true;

    this.houseWallMesh = P.walls;
    this.houseRoofMesh = P.roof;
    this.houseDoorMesh = P.door;
    this.garageMesh = P.garage;
    this.group.add(...Object.values(P));
    this._registerPick(...Object.values(P));
    this._collidableInstancedMeshes.add(P.walls);
    this._collidableInstancedMeshes.add(P.garage);
    this._pushInstancedBoxProxies(P.walls, cnt.walls, 'HouseCollisionProxy');
    this._pushInstancedBoxProxies(P.garage, cnt.garage, 'GarageCollisionProxy');
  }

  /**
   * Posições das árvores da cidade (parques, margens, praças, jardins). As árvores em si são o
   * modelo animado do projeto (trees_animated.glb), plantadas pelo ForestManager.plantCityTrees().
   */
  _buildParkTrees() {
    const spots = (this._treeSpots || []).slice();
    const lk = LAYOUT.lake, rv = LAYOUT.river;
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2;
      spots.push({ x: lk.x + Math.cos(a) * (lk.rx + 16), z: lk.z + Math.sin(a) * (lk.rz + 16) });
    }
    for (let x = -345; x <= 345; x += 22) {
      for (const sgn of [-1, 1]) spots.push({ x: x + sgn * 5, z: rv.z + sgn * (rv.halfW + rv.bank + 6) });
    }
    for (let x = -78; x <= 78; x += 19.5) spots.push({ x, z: -184 }, { x, z: -344 });
    for (const p of this._plazaSpots || []) {
      spots.push({ x: p.x - 7, z: p.z - 7 }, { x: p.x + 7, z: p.z + 7 });
    }
    const s = LAYOUT.shop;
    const valid = spots.filter((p) => !this._anyRoadHit(p.x, p.z, 1.5)
      && this.getTerrainHeight(p.x, p.z) > this.baseHeight - 0.05
      && !this._onBridge(p.x, p.z)
      && !(Math.abs(p.x - s.x) < s.w / 2 + 3 && Math.abs(p.z - s.z) < s.d / 2 + 3));
    this.treeSpots = valid.map((p) => ({ ...p, y: this.getSurfaceHeight(p.x, p.z) }));
  }

  /** Dados para o minimapa: quarteirões, pegadas de prédios/casas, loja. */
  getMapData() {
    return { rects: this._mapRects.slice(), shop: { ...LAYOUT.shop }, bridges: this._bridges.slice() };
  }

  /** Lago e rio: superfícies de água leves (mesmo shader do oceano decorativo). */
  _buildInlandWater() {
    const lk = LAYOUT.lake, rv = LAYOUT.river;
    const lake = new THREE.Mesh(new THREE.CircleGeometry(1, 64).rotateX(-Math.PI / 2), this._oceanMaterial());
    lake.scale.set(lk.rx + lk.bank, 1, lk.rz + lk.bank);
    lake.position.set(lk.x, this.baseHeight + LAYOUT.waterLevel, lk.z);
    lake.name = 'Lake';
    const river = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this._oceanMaterial());
    river.scale.set(this.getShorelineSize(), 1, (rv.halfW + rv.bank + 1) * 2);
    river.position.set(0, this.baseHeight + LAYOUT.waterLevel, rv.z);
    river.name = 'River';
    this.lakeMesh = lake;
    this.riverMesh = river;
    this.group.add(lake, river);
  }

  /** Pontes sobre o rio: tabuleiro com o mesmo shader do chão (ruas pintadas) + guarda-corpos. */
  _buildBridges() {
    const railMat = new THREE.MeshStandardMaterial({ color: 0x9a968e, roughness: 0.9 });
    const box = new THREE.BoxGeometry(1, 1, 1);
    this._bridgeParts = [];
    for (const b of this._bridges) {
      const len = b.z1 - b.z0, cz = (b.z0 + b.z1) / 2;
      const deck = new THREE.Mesh(box, this.groundMesh.material);
      deck.scale.set(b.half * 2, 1.0, len);
      deck.position.set(b.x, this.baseHeight - 0.5, cz);
      deck.receiveShadow = true;
      deck.name = 'BridgeDeck';
      this.group.add(deck);
      this._bridgeParts.push(deck);
      for (const sgn of [-1, 1]) {
        const rail = new THREE.Mesh(box, railMat);
        rail.scale.set(0.45, 1.1, len);
        rail.position.set(b.x + sgn * (b.half - 0.22), this.baseHeight + 0.55, cz);
        rail.castShadow = true;
        rail.name = 'BridgeRail';
        this.group.add(rail);
        this.collisionMeshes.push(rail);
        this._bridgeParts.push(rail);
      }
    }
  }

  _pushSingleInstancedProxy(instancedMesh, i, name) {
    const m = this._tmpMat, pos = this._tmpPos, quat = this._tmpQuat, scale = this._tmpScale;
    instancedMesh.getMatrixAt(i, m);
    m.decompose(pos, quat, scale);

    const proxy = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    proxy.position.copy(pos);
    proxy.quaternion.copy(quat);
    proxy.scale.copy(scale);
    proxy.visible = false;
    proxy.name = name;
    proxy.userData.src = { mesh: instancedMesh, i };

    this.collisionMeshes.push(proxy);
    return proxy;
  }

  _pushInstancedBoxProxies(instancedMesh, count, name) {
    for (let i = 0; i < count; i++) {
      this._pushSingleInstancedProxy(instancedMesh, i, name);
    }
  }

  _buildMarqueeGeometry() {
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.lineTo(1.4, 0);
    shape.lineTo(1.1, 0.5);
    shape.lineTo(0, 0.5);
    shape.lineTo(0, 0);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false, steps: 1 });
    geo.translate(0, 0, -0.5);
    return geo;
  }

  _addBaseNeon(x, z, ax, az, footprint, group = null) {
    const isOrange = this._rand() < 0.5;
    const hex = isOrange ? 0xff5522 : 0xff2222;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), this._neonMaterial(hex));

    mesh.position.set(x, this.getTerrainHeight(ax, az) + 1.3, z);
    mesh.scale.set(footprint * 0.9, 0.5, footprint * 0.9 + 0.3);
    mesh.name = 'BaseNeon';
    this.group.add(mesh);
    this._trackObject(mesh, ax, az, 1.3, group);

    this._neonLights.push({
      mesh,
      baseIntensity: this._randomRange(1.0, 1.8),
      phase: this._rand() * Math.PI * 2,
      defective: this._rand() < 0.4,
    });
  }

  /**
   * Postes de iluminação pública modernos (padrão de avenida):
   *  - corpo único (poste cônico + base + braço curvo + luminária) em UMA malha instanciada;
   *  - lente LED voltada para baixo (acende à noite) e mancha de luz no asfalto;
   *  - luz REAL: um conjunto fixo de SpotLights (LAMP_REAL_LIGHTS) é reposicionado nos postes
   *    mais próximos da câmera (técnica de "light pooling", como nos jogos de mundo aberto).
   * Referencial local: origem na base, +z aponta para a pista.
   */
  _buildStreetLamps() {
    const routes = this.roadSystem ? this.roadSystem.getRoutes() : [];
    const LAMP_LIMIT = 520;
    const MAX_LAMPS = LAMP_LIMIT + 160;

    const parts = [];
    const pole = new THREE.CylinderGeometry(0.075, 0.13, 7.6, 10, 1); pole.translate(0, 3.8, 0); parts.push(pole);
    const base = new THREE.CylinderGeometry(0.2, 0.26, 0.7, 10, 1); base.translate(0, 0.35, 0); parts.push(base);
    const armCurve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 7.25, 0), new THREE.Vector3(0, 7.95, 0.9), new THREE.Vector3(0, 7.78, 2.3));
    parts.push(new THREE.TubeGeometry(armCurve, 12, 0.055, 6, false));
    const head = new THREE.BoxGeometry(0.38, 0.16, 0.95); head.translate(0, 7.74, 2.62); parts.push(head);
    const headTop = new THREE.BoxGeometry(0.3, 0.06, 0.8); headTop.translate(0, 7.84, 2.6); parts.push(headTop);
    const strip = (g) => { // mergeGeometries exige os mesmos atributos (posição/normal/uv)
      const keep = ['position', 'normal', 'uv'];
      for (const k of Object.keys(g.attributes)) if (!keep.includes(k)) g.deleteAttribute(k);
      return g.index ? g.toNonIndexed() : g;
    };
    const bodyGeo = mergeGeometries(parts.map(strip), false);
    const lensGeo = new THREE.PlaneGeometry(0.3, 0.82); lensGeo.rotateX(Math.PI / 2); lensGeo.translate(0, 7.655, 2.62);
    const poolGeo = new THREE.PlaneGeometry(1, 1); poolGeo.rotateX(-Math.PI / 2);

    this.lampPostMesh = this._newInstanced(bodyGeo, new THREE.MeshStandardMaterial({ color: 0x8b9095, roughness: 0.45, metalness: 0.7 }), MAX_LAMPS);
    this.lampLightMesh = this._newInstanced(lensGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), MAX_LAMPS, { shadow: false });
    this.lampPoolMesh = this._newInstanced(poolGeo, new THREE.MeshBasicMaterial({
      map: this._radialTexture(), color: 0xffcf96, transparent: true, opacity: 0, depthWrite: false,
      blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8,
    }), MAX_LAMPS, { shadow: false });
    this.lampPoolMesh.receiveShadow = false;
    this.lampPoolMesh.renderOrder = 50;

    const color = new THREE.Color();
    let idx = 0;
    this._lamps = [];
    this._reseed(7001);

    const addLamp = (bx, bz, dirX, dirZ) => {
      const ry = Math.atan2(dirX, dirZ);
      const onSlab = slabContains(bx, bz);
      const rel = onSlab ? LAYOUT.slabH : 0;
      const lampGroup = this._newEditable('poste', 'Poste de luz', bx, bz);
      this._place(this.lampPostMesh, idx, { x: bx, z: bz, rel, ry }, lampGroup);
      this._place(this.lampLightMesh, idx, { x: bx, z: bz, rel, ry }, lampGroup);
      const px = bx + dirX * 2.7, pz = bz + dirZ * 2.7;
      this._place(this.lampPoolMesh, idx, { x: px, z: pz, ax: bx, az: bz, rel: 0.09, ry, sx: 15, sy: 1, sz: 15 }, lampGroup);
      color.setRGB(0.7, 0.7, 0.68);
      this.lampLightMesh.setColorAt(idx, color);
      this._lampBaseColors.push(new THREE.Color(1.0, 0.86, 0.62));
      this._lampDefective.push(this._rand() < 0.06);
      this._lamps.push({ i: idx, group: lampGroup, dirX, dirZ, rel });
      idx++;
    };

    for (const route of routes) {
      const stride = Math.max(1, Math.round(30 / route.spacing));
      let n = 0;
      for (let i = 2; i < route.samples.length - 1 && idx < LAMP_LIMIT; i += stride, n++) {
        const s = route.samples[i];
        const sign = n % 2 === 0 ? 1 : -1;
        const dist = route.width / 2 + 1.2;
        const nx = s.tz * sign, nz = -s.tx * sign;
        const bx = s.x + nx * dist, bz = s.z + nz * dist;
        if (this._roadHit(bx, bz, 0.6) || isInStreet(bx, bz, 4)) continue;
        addLamp(bx, bz, -nx, -nz);
      }
    }

    // Ruas da grade: um poste a cada ~36 m, alternando os lados, longe dos cruzamentos.
    const S = LAYOUT.S, K = LAYOUT.K;
    for (let k = -K; k <= K && idx < LAMP_LIMIT; k++) {
      if (k === 0) continue; // avenidas já receberam postes acima
      const off = lineW(k) / 2 + 1.2;
      for (let t = -K * S + 18, n = 0; t <= K * S - 18 && idx < LAMP_LIMIT; t += 36, n++) {
        const kc = Math.round(t / S);
        if (Math.abs(t - kc * S) < lineW(kc) / 2 + 8) continue;
        const sign = n % 2 === 0 ? 1 : -1;
        if (lineExistsV(k, t)) {
          const bx = k * S + sign * off, bz = t;
          if (!this._roadHit(bx, bz, 0.6) && !isInStreet(bx, bz, 0.3)) addLamp(bx, bz, -sign, 0);
        }
        if (lineExistsH(k, t) && idx < LAMP_LIMIT) {
          const bx = t, bz = k * S - sign * off;
          if (!this._roadHit(bx, bz, 0.6) && !isInStreet(bx, bz, 0.3)) addLamp(bx, bz, 0, sign);
        }
      }
    }

    for (const m of [this.lampPostMesh, this.lampLightMesh, this.lampPoolMesh]) m.count = idx;
    if (this.lampLightMesh.instanceColor) this.lampLightMesh.instanceColor.needsUpdate = true;
    this.group.add(this.lampPostMesh, this.lampLightMesh, this.lampPoolMesh);
    this._registerPick(this.lampPostMesh, this.lampLightMesh);

    // Luzes reais (quantidade FIXA: mudar o número de luzes recompila todos os shaders).
    this._lampLights = [];
    for (let i = 0; i < LAMP_REAL_LIGHTS; i++) {
      const light = new THREE.SpotLight(0xffd7a0, 0, 26, 1.0, 0.75, 1.3);
      light.castShadow = false;
      light.position.set(0, -500, 0);
      light.target.position.set(0, -510, 0);
      this.group.add(light, light.target);
      this._lampLights.push(light);
    }
    this._lampAssignT = 1e9;
  }

  /**
   * Locais das placas R-1 "PARE": uma em cada aproximação de cruzamento da grade onde há
   * linha de retenção pintada, no meio-fio DIREITO de quem chega, logo depois da linha.
   * Retorna [{ x, z, ry }] (ry: a face da placa olha para quem chega).
   */
  stopSignSpots() {
    const S = LAYOUT.S, K = LAYOUT.K, out = [];
    for (let a = -K; a <= K; a++) {
      for (let b = -K; b <= K; b++) {
        if (a === 0 && b === 0) continue; // rotatória
        // rua vertical x = a·S cruzando a horizontal z = b·S (e vice-versa)
        for (const vert of [true, false]) {
          const kSelf = vert ? a : b, kCross = vert ? b : a;
          const cx = a * S, cz = b * S;
          const crossOk = vert ? lineExistsH(b, cx) : lineExistsV(a, cz);
          if (!crossOk) continue;
          const hwSelf = lineW(kSelf) / 2, hwCross = lineW(kCross) / 2;
          for (const s of [-1, 1]) { // lado de onde o veículo chega
            const probe = s * (hwCross + 10);
            const segOk = vert ? lineExistsV(a, cz + probe) : lineExistsH(b, cx + probe);
            if (!segOk) continue;
            // mão direita: na vertical o lado é +s, na horizontal é -s (igual ao shader)
            const side = vert ? s : -s;
            const along = s * (hwCross + 5.4);
            const lat = side * (hwSelf + 1.25);
            const x = vert ? cx + lat : cx + along;
            const z = vert ? cz + along : cz + lat;
            if (isInStreet(x, z, 0.3) || !slabContains(x, z) || this._roadHit(x, z, 0.4)) continue;
            const ry = vert ? (s > 0 ? 0 : Math.PI) : (s > 0 ? Math.PI / 2 : -Math.PI / 2);
            out.push({ x, z, ry });
          }
        }
      }
    }
    return out;
  }

  /** Placas R-1 "PARE" (octógono vermelho, borda e letras brancas) — 4 InstancedMesh. */
  _buildStopSigns() {
    const spots = this.stopSignSpots();
    const N = spots.length;
    if (!N) return;
    const R = STOP_SIGN_R; // octógono de 0,80 m (placa urbana padrão)
    // thetaStart = π/8: lados retos em cima/embaixo. O UV do CircleGeometry vem da POSIÇÃO do
    // vértice, então a textura fica reta (antes: rotateZ depois do UV => letras tortas a 22,5°).
    const oct = (r, z) => new THREE.CircleGeometry(r, 8, Math.PI / 8).translate(0, STOP_SIGN_Y, z);
    const faceTex = this._stopSignTexture();
    const post = this._newInstanced(new THREE.CylinderGeometry(0.035, 0.035, STOP_SIGN_Y + 0.25, 8).translate(0, (STOP_SIGN_Y + 0.25) / 2, -0.04),
      new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.7, roughness: 0.4 }), N);
    // a face já traz a borda branca desenhada (sem textura nos testes: vermelho liso)
    const face = this._newInstanced(oct(R, 0.0), new THREE.MeshStandardMaterial({
      color: faceTex ? 0xffffff : 0xc3161c, map: faceTex, roughness: 0.42, emissive: 0x220000, emissiveIntensity: 0.2,
    }), N, { shadow: false });
    const back = oct(R, 0); back.rotateY(Math.PI); back.translate(0, 0, -0.012);
    const backMesh = this._newInstanced(back, new THREE.MeshStandardMaterial({ color: 0x8d949b, metalness: 0.5, roughness: 0.5 }), N, { shadow: false });
    spots.forEach((s, i) => {
      for (const m of [post, face, backMesh]) this._place(m, i, { x: s.x, z: s.z, rel: LAYOUT.slabH, ry: s.ry });
    });
    for (const m of [post, face, backMesh]) { m.count = N; m.name = 'StopSign'; this.group.add(m); }
    this.stopSignMeshes = { post, face, back: backMesh };
    this.stopSignCount = N;
  }

  /**
   * Textura da placa PARE (R-1): octógono vermelho com orla branca e a palavra PARE centralizada,
   * com o tamanho da fonte calculado para caber (o octógono ocupa a textura inteira, igual ao UV).
   * Sem <canvas> (testes): null.
   */
  _stopSignTexture() {
    if (typeof document === 'undefined' || !document.createElement) return null;
    const cv = document.createElement('canvas');
    if (!cv.getContext) return null;
    const S = 256, c = cv.getContext('2d');
    if (!c || typeof c.fillText !== 'function') return null;
    cv.width = cv.height = S;
    const octPath = (r) => {
      c.beginPath();
      for (let k = 0; k < 8; k++) {
        const a = Math.PI / 8 + (k * Math.PI) / 4;
        const x = S / 2 + Math.cos(a) * r, y = S / 2 - Math.sin(a) * r;
        if (k === 0) c.moveTo(x, y); else c.lineTo(x, y);
      }
      c.closePath();
    };
    c.clearRect(0, 0, S, S);
    octPath(S / 2);        c.fillStyle = '#f4f4f1'; c.fill();   // orla branca
    octPath(S / 2 * 0.87); c.fillStyle = '#c3161c'; c.fill();   // fundo vermelho
    c.fillStyle = '#ffffff';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    let px = 96;
    const maxW = S * 0.66; // largura útil dentro do octógono
    do { c.font = `900 ${px}px "Arial Black", Arial, sans-serif`; px -= 2; } while (c.measureText('PARE').width > maxW && px > 20);
    c.fillText('PARE', S / 2, S / 2 + px * 0.04);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }

  /** Textura radial (mancha de luz) gerada em código: funciona sem <canvas>. */
  _radialTexture() {
    const N = 64;
    const data = new Uint8Array(N * N * 4);
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const dx = (x + 0.5) / N * 2 - 1, dy = (y + 0.5) / N * 2 - 1;
        const r = Math.min(1, Math.hypot(dx, dy));
        const a = Math.pow(Math.max(0, 1 - r), 2.2);
        const k = (y * N + x) * 4;
        data[k] = data[k + 1] = data[k + 2] = 255;
        data[k + 3] = Math.round(a * 255);
      }
    }
    const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
    tex.needsUpdate = true;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    return tex;
  }

  /** 0 = dia pleno, 1 = noite (com transições no amanhecer/entardecer). Chuva escurece. */
  static nightFactor(hour, raining = false) {
    const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const h = ((hour % 24) + 24) % 24;
    const n = h < 12 ? 1 - ss(5.8, 7.0, h) : ss(17.4, 18.6, h);
    return raining ? Math.max(n, 0.55) : n;
  }

  /**
   * Iluminação dependente da hora: janelas acesas (uNight), lentes e manchas dos postes,
   * e as luzes reais nos postes mais próximos do observador. Chamar 1x por frame.
   */
  updateLighting(night, viewerPos = null, delta = 0) {
    this._night = night;
    this._nightU.value = night;
    this._lightT = (this._lightT || 0) + delta;
    if (!this.lampLightMesh || !this._lamps) return;

    const t = this._lightT;
    const c = this._tmpColor;
    const flick = (i) => {
      if (!this._lampDefective[i]) return 1;
      const f = Math.sin(t * 16 + i) * Math.sin(t * 4.1 + i * 1.7);
      return THREE.MathUtils.clamp(0.3 + f * 1.1, 0.05, 1.3);
    };
    const changed = Math.abs((this._lastLampNight ?? -1) - night) > 0.01 || this._lampDefective.some(Boolean);
    if (changed) {
      for (const L of this._lamps) {
        const on = night * flick(L.i);
        c.setRGB(0.7, 0.7, 0.68).lerp(this._lampBaseColors[L.i], Math.min(1, on));
        this.lampLightMesh.setColorAt(L.i, c);
      }
      this.lampLightMesh.instanceColor.needsUpdate = true;
      this._lastLampNight = night;
    }
    this.lampPoolMesh.material.opacity = 0.42 * night;
    this.lampPoolMesh.visible = night > 0.02;

    // reatribui as luzes reais 4x por segundo (ou na hora, se o observador "teleportou")
    this._lampAssignT += delta;
    const lights = this._lampLights;
    if (night <= 0.02 || !viewerPos) {
      for (const l of lights) l.intensity = 0;
      return;
    }
    const moved = !this._lastViewer || this._lastViewer.distanceToSquared(viewerPos) > 400;
    if (this._lampAssignT > 0.25 || moved) {
      this._lampAssignT = 0;
      this._lastViewer = (this._lastViewer || new THREE.Vector3()).copy(viewerPos);
      const best = [];
      for (const L of this._lamps) {
        if (L.group.hidden) continue;
        const gx = L.group.modified ? L.group.x : L.group.ox;
        const gz = L.group.modified ? L.group.z : L.group.oz;
        const d2 = (gx - viewerPos.x) ** 2 + (gz - viewerPos.z) ** 2;
        if (d2 > 90 * 90) continue;
        best.push({ L, d2, gx, gz });
      }
      best.sort((a, b) => a.d2 - b.d2);
      this._lampAssigned = best.slice(0, lights.length);
      lights.forEach((light, k) => {
        const a = this._lampAssigned[k];
        if (!a) { light.position.set(0, -500, 0); light.target.position.set(0, -510, 0); return; }
        const rot = a.L.group.modified ? a.L.group.rot : 0;
        const dx = a.L.dirX * Math.cos(rot) + a.L.dirZ * Math.sin(rot);
        const dz = -a.L.dirX * Math.sin(rot) + a.L.dirZ * Math.cos(rot);
        const hx = a.gx + dx * 2.62, hz = a.gz + dz * 2.62;
        const y = this.getTerrainHeight(a.gx, a.gz) + a.L.rel;
        light.position.set(hx, y + 7.6, hz);
        light.target.position.set(hx + dx * 0.6, y, hz + dz * 0.6);
        light.target.updateMatrixWorld();
      });
    }
    const active = this._realLampCount ?? lights.length;
    lights.forEach((light, k) => {
      const a = this._lampAssigned && this._lampAssigned[k];
      light.intensity = a && k < active ? 55 * night * flick(a.L.i) : 0;
    });
  }

  /**
   * Quantas das luzes reais dos postes ficam ligadas (modos gráficos). As luzes desligadas
   * ficam invisíveis (saem do shader: recompila 1x ao trocar de modo, não a cada frame).
   */
  setRealLampCount(n) {
    const lights = this._lampLights || [];
    this._realLampCount = Math.max(0, Math.min(lights.length, n | 0));
    lights.forEach((l, k) => { l.visible = k < this._realLampCount; });
  }

  _buildPier() {
    const pierMat = this._pierMaterial();
    const unitGeo = new THREE.BoxGeometry(1, 1, 1);

    // Píer reto, no prolongamento da rua x = 88 (sai das docas direto para o mar, sentido +Z).
    const dir = new THREE.Vector3(0, 0, 1);
    const length = 102;
    this._pierDir = dir.clone();
    this._pierX0 = LAYOUT.S;
    const pierStart = this._pierStartPoint();

    const plankLength = 3.2;
    const plankCount = Math.floor(length / plankLength);
    const pierWidth = 7;

    const pierGroup = new THREE.Group();
    pierGroup.name = 'Pier';

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;

    for (let i = 0; i < plankCount; i++) {
      const center = pierStart.clone().addScaledVector(dir, (i + 0.5) * plankLength);

      const plank = new THREE.Mesh(unitGeo, pierMat);
      plank.scale.set(pierWidth, 0.3, plankLength * 0.92);
      plank.rotation.y = Math.atan2(dir.x, dir.z);
      plank.castShadow = true;
      plank.receiveShadow = true;
      pierGroup.add(plank);

      let pylon = null;
      if (i % 3 === 0) {
        pylon = new THREE.Mesh(unitGeo, pierMat);
        pylon.scale.set(0.5, 1, 0.5);
        pierGroup.add(pylon);
      }

      this._pierParts.push({ plank, pylon, x: center.x, z: center.z, s: (i + 0.5) * plankLength });

      minX = Math.min(minX, center.x - pierWidth / 2);
      maxX = Math.max(maxX, center.x + pierWidth / 2);
      minZ = Math.min(minZ, center.z - plankLength / 2);
      maxZ = Math.max(maxZ, center.z + plankLength / 2);
    }
    this._pierSize = { pierWidth, plankLength };

    this.group.add(pierGroup);

    const deckProxy = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    deckProxy.position.set((minX + maxX) / 2, 0, (minZ + maxZ) / 2);
    deckProxy.scale.set(maxX - minX, 0.4, maxZ - minZ);
    deckProxy.visible = false;
    deckProxy.name = 'PierDeckCollisionProxy';
    this._pierDeckProxy = deckProxy;
    this.collisionMeshes.push(deckProxy);

    this._updatePier();
  }

  /** Início do píer: dentro da faixa da costa +Z, entrando no mar. */
  _pierStartPoint() {
    // começa no calçadão da orla e atravessa a praia até o mar
    return new THREE.Vector3(this._pierX0, 0, Math.max(LAYOUT.cityHalf + 8, this.getCoastStart() - 10));
  }

  /**
   * Reposiciona o píer na costa atual (após mudar worldSize) e estica o rio até o mar.
   * Os armazéns ficam fixos no quarteirão das docas. Só move/escala: zero dispose.
   */
  _layoutWaterfront() {
    if (this._pierParts.length) {
      const start = this._pierStartPoint();
      const dir = this._pierDir;
      const { pierWidth, plankLength } = this._pierSize;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const part of this._pierParts) {
        part.x = start.x + dir.x * part.s;
        part.z = start.z + dir.z * part.s;
        minX = Math.min(minX, part.x - pierWidth / 2);
        maxX = Math.max(maxX, part.x + pierWidth / 2);
        minZ = Math.min(minZ, part.z - plankLength / 2);
        maxZ = Math.max(maxZ, part.z + plankLength / 2);
      }
      if (this._pierDeckProxy) {
        this._pierDeckProxy.position.x = (minX + maxX) / 2;
        this._pierDeckProxy.position.z = (minZ + maxZ) / 2;
        this._pierDeckProxy.scale.set(maxX - minX, 0.4, maxZ - minZ);
      }
    }
    // o rio vai de uma linha d'água da praia à outra (não avança por cima do mar)
    if (this.riverMesh) this.riverMesh.scale.x = this.getShorelineSize();
  }

  _updatePier() {
    if (!this._pierParts.length) return;
    let deckSum = 0;
    for (const part of this._pierParts) {
      const groundY = this.getTerrainHeight(part.x, part.z);
      const deckY = Math.max(groundY, this.baseHeight - 0.5) + 1.4;

      part.plank.position.set(part.x, deckY, part.z);
      if (part.pylon) {
        const pylonHeight = deckY - (this.baseHeight - 4.0);
        part.pylon.scale.y = pylonHeight;
        part.pylon.position.set(part.x, deckY - pylonHeight / 2, part.z);
      }
      deckSum += deckY;
    }
    if (this._pierDeckProxy) this._pierDeckProxy.position.y = deckSum / this._pierParts.length;
  }

  _buildWarehouses() {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    // Quarteirão das docas (x 7..83, z 269..347), alinhados à grade.
    const spots = [
      { x: 30, z: 292, w: 18, h: 12, d: 24, rot: 0 },
      { x: 60, z: 292, w: 22, h: 14, d: 24, rot: 0 },
      { x: 45, z: 328, w: 40, h: 10, d: 16, rot: 0 },
    ];

    this._warehouseRecs = [];
    this._reseed(9001);
    for (const s of spots) {
      if (this._anyRoadHit(s.x, s.z, Math.max(s.w, s.d) * 0.5)) continue;
      const material = this._warehouseMaterial();
      material.color.offsetHSL(0, this._randomRange(-0.04, 0.04), this._randomRange(-0.08, 0.08));

      const mesh = new THREE.Mesh(geo, material);
      mesh.position.set(s.x, this.getTerrainHeight(s.x, s.z) + s.h / 2, s.z);
      mesh.scale.set(s.w, s.h, s.d);
      mesh.rotation.y = s.rot;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = 'Warehouse';

      this.group.add(mesh);
      const wRec = this._trackObject(mesh, s.x, s.z, s.h / 2, this._newEditable('armazem', 'Armazém', s.x, s.z));
      this._warehouseRecs.push({ rec: wRec, spot: s });
      this.collisionMeshes.push(mesh);
    }
  }

  _buildBarricadeGeometry() {
    const shape = new THREE.Shape();
    shape.moveTo(-0.6, 0);
    shape.lineTo(0.6, 0);
    shape.lineTo(0.35, 0.9);
    shape.lineTo(-0.35, 0.9);
    shape.lineTo(-0.6, 0);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 1.8, bevelEnabled: false, steps: 1 });
    geo.center();
    return geo;
  }

  _buildUrbanClutter() {
    const routes = this.roadSystem ? this.roadSystem.getRoutes() : [];
    const EXTRA = 160;
    const MAX_TRASH = 140 + EXTRA;
    const MAX_CRATE = 90 + EXTRA;
    const MAX_BARRICADE = 70 + EXTRA;

    const trashGeo = new THREE.CylinderGeometry(0.4, 0.35, 0.9, 10);
    const crateGeo = new THREE.BoxGeometry(1, 1, 1);
    const barricadeGeo = this._buildBarricadeGeometry();

    const trashMesh = new THREE.InstancedMesh(trashGeo, this._trashCanMaterial(), MAX_TRASH);
    const crateMesh = new THREE.InstancedMesh(crateGeo, this._crateMaterial(), MAX_CRATE);
    const barricadeMesh = new THREE.InstancedMesh(barricadeGeo, this._barricadeMaterial(), MAX_BARRICADE);
    for (const m of [trashMesh, crateMesh, barricadeMesh]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
    }

    const color = new THREE.Color();
    let trashIdx = 0, crateIdx = 0, barricadeIdx = 0;
    this._reseed(8001);

    for (const route of routes) {
      const stride = Math.max(1, Math.round(33 / route.spacing));
      for (let i = 3; i < route.samples.length - 2; i += stride) {
        const s = route.samples[i];
        const sign = this._rand() < 0.5 ? 1 : -1;
        const off = route.width / 2 + this._randomRange(1.5, 4);
        const sx = s.x + s.tz * sign * off;
        const sz = s.z - s.tx * sign * off;

        if (this._roadHit(sx, sz, 1.0) || isInStreet(sx, sz, 1.0)) continue;

        const roll = this._rand();
        if (roll < 0.45 && trashIdx < 140) {
          this._place(trashMesh, trashIdx, { x: sx, z: sz, rel: 0.45, ry: this._rand() * Math.PI * 2 }, this._newEditable('lixeira', 'Lixeira', sx, sz));
          color.setHSL(0.3, 0.1, this._randomRange(0.18, 0.3));
          trashMesh.setColorAt(trashIdx, color);
          trashIdx++;
        } else if (roll < 0.75 && crateIdx < 90) {
          const k = this._randomRange(1.1, 1.8);
          this._place(crateMesh, crateIdx, { x: sx, z: sz, rel: k / 2, ry: this._rand() * Math.PI * 2, sx: k, sy: k, sz: k }, this._newEditable('caixote', 'Caixote', sx, sz));
          color.setHSL(0.08, 0.35, this._randomRange(0.22, 0.34));
          crateMesh.setColorAt(crateIdx, color);
          crateIdx++;
        } else if (barricadeIdx < 70) {
          this._place(barricadeMesh, barricadeIdx, {
            x: sx, z: sz, rel: 0.45,
            ry: Math.atan2(s.tx, s.tz) + (this._rand() < 0.5 ? 0 : Math.PI / 2),
          }, this._newEditable('barricada', 'Barricada de concreto', sx, sz));
          barricadeIdx++;
        }
      }
    }

    trashMesh.count = trashIdx;
    crateMesh.count = crateIdx;
    barricadeMesh.count = barricadeIdx;
    if (trashMesh.instanceColor) trashMesh.instanceColor.needsUpdate = true;
    if (crateMesh.instanceColor) crateMesh.instanceColor.needsUpdate = true;

    this.group.add(trashMesh, crateMesh, barricadeMesh);
    this._registerPick(trashMesh, crateMesh, barricadeMesh);

    this._collidableInstancedMeshes.add(crateMesh);
    this._collidableInstancedMeshes.add(barricadeMesh);
    this._pushInstancedBoxProxies(crateMesh, crateIdx, 'CrateCollisionProxy');
    this._pushInstancedBoxProxies(barricadeMesh, barricadeIdx, 'BarricadeCollisionProxy');
  }

  update(delta) {
    if (!this._populated) {
      this.populate(this.roadSystem);
    }

    if (this._dirty) this._applyParameters();

    if (this._hfDirtyAt != null) {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - this._hfDirtyAt > 350) this._rebuildTerrainPhysics(true);
    }

    // Tempo congelado (modo edição passa delta = 0): nada de animar neons/lâmpadas/shaders.
    if (!(delta > 0)) return;

    this._time += delta;

    for (const mat of this._shaderMaterials) {
      if (mat.userData.shader) mat.userData.shader.uniforms.uTime.value = this._time;
    }

    for (const neon of this._neonLights) {
      let intensity;
      if (neon.defective) {
        const flicker = Math.sin(this._time * 14 + neon.phase) * Math.sin(this._time * 5.3 + neon.phase * 2.0);
        const dropout = Math.sin(this._time * 0.7 + neon.phase) > 0.85 ? 0.05 : 1.0;
        intensity = neon.baseIntensity * THREE.MathUtils.clamp(0.4 + flicker * 0.8, 0, 1.6) * dropout;
      } else {
        intensity = neon.baseIntensity * (0.92 + Math.sin(this._time * 2 + neon.phase) * 0.08);
      }
      neon.mesh.material.emissiveIntensity = intensity;
    }
    // (lentes dos postes e luzes reais: ver updateLighting)
  }
}