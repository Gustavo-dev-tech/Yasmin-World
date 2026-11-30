import * as THREE from 'three';
import * as CANNON from 'cannon-es';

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
    for (int i = 0; i < 5; i++) {
      v += amp * cityNoise2(p);
      p *= 2.02;
      amp *= 0.5;
    }
    return v;
  }
`;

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
      || Math.abs(this.scale - 1) > 1e-6;
  }

  setTransform({ x, z, rotDeg, scale } = {}, refresh = true) {
    if (x !== undefined) this.x = x;
    if (z !== undefined) this.z = z;
    if (rotDeg !== undefined) this.rot = THREE.MathUtils.degToRad(rotDeg) - this.baseRy;
    if (scale !== undefined) this.scale = Math.max(0.05, scale);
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
    groundSegments = 180,
    seed = 20240611,
    baseHeight = 0,
    plazaRadius = 130,
    debugGUI = false,
  } = {}) {
    this.scene = scene;
    this.physicsWorld = physicsWorld;
    this.physicsMaterial = physicsMaterial;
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
    };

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

    this._buildPlazaBlocksAndBuildings();
    this._buildStreetLamps();
    this._buildPier();
    this._buildWarehouses();
    this._buildUrbanClutter();
    this._buildPhysicsProxies();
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

    this._applyInstanceTransforms();
    this._applyObjectTransforms();
    this._updatePier();
    if (this.oceanMesh) this.oceanMesh.position.y = this.baseHeight - 0.4;

    this._syncInstancedProxies();
    this._syncPhysics();

    if (sizeChanged && this.onWorldSizeChange) this.onWorldSizeChange(this.worldSize);
  }

  _resizeFloorPhysics() {
    if (!this._floorBody) return;
    const shape = this._floorBody.shapes[0];
    shape.halfExtents.set(this.worldSize / 2, this._floorHalfY, this.worldSize / 2);
    shape.updateConvexPolyhedronRepresentation();
    shape.updateBoundingSphereRadius();
    this._floorBody.updateBoundingRadius();
    this._floorBody.aabbNeedsUpdate = true;
  }

  _cheapNoise(x, z) {
    return (
      Math.sin(x * 0.013 + z * 0.027) * 0.5 +
      Math.sin(x * 0.034 - z * 0.011) * 0.3 +
      Math.sin((x + z) * 0.021) * 0.2
    );
  }

  getTerrainHeight(x, z) {
    const base = this.baseHeight;
    const plazaRadius = this.plazaRadius;

    const distCenter = Math.hypot(x, z);
    const plazaBlend = 1 - THREE.MathUtils.smoothstep(distCenter, plazaRadius * 0.6, plazaRadius);

    const coastZ = 85 + x * 0.22;
    const coastBlend = THREE.MathUtils.smoothstep(z, coastZ - 10, coastZ + 40);

    const southFactor = THREE.MathUtils.smoothstep(-z, plazaRadius * 0.5, 420);
    const edgeNoise = this._cheapNoise(x, z) * 16 * southFactor;

    let h = base;
    h = THREE.MathUtils.lerp(h, base - 4.0, coastBlend);
    h += edgeNoise;
    h = THREE.MathUtils.lerp(h, base, plazaBlend);

    return h;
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
        this.getTerrainHeight(g.x, g.z) + r.rel * g.scale,
        g.z + (-ox * sn + oz * c) * g.scale
      );
      d.rotation.set(0, r.ry + g.rot, 0);
      if (g.hidden) d.scale.set(0, 0, 0);
      else d.scale.set(r.sx * g.scale, r.sy * g.scale, r.sz * g.scale);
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
        this.getTerrainHeight(g.x, g.z) + r.rel * g.scale,
        g.z + (-ox * sn + oz * c) * g.scale
      );
      o.rotation.y = r.ry0 + g.rot;
      o.scale.set(r.sx0 * g.scale, r.sy0 * g.scale, r.sz0 * g.scale);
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
    this._syncInstancedProxies();
    this._syncPhysics();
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
      const clonedMesh = o.obj.clone();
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
      ox: group.ox, oz: group.oz, x: group.x, z: group.z, rot: group.rot, scale: group.scale,
      members: group.members.map((r) => ({ rec: r, x: r.x, z: r.z, ax: r.ax, az: r.az, rel: r.rel, ry: r.ry, sx: r.sx, sy: r.sy, sz: r.sz })),
      objects: group.objects.map((o) => ({ rec: o, px: o.px, pz: o.pz, ax: o.ax, az: o.az, rel: o.rel, ry0: o.ry0, sx0: o.sx0, sy0: o.sy0, sz0: o.sz0 })),
    };

    const c = Math.cos(group.rot), sn = Math.sin(group.rot);
    const s = group.scale;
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
      mainR.rel *= s;
      mainR.ry += group.rot;
      mainR.sx *= s; mainR.sy *= s; mainR.sz *= s;

      group.ox = wx; group.oz = wz; group.x = wx; group.z = wz;
      group.rot = 0; group.scale = 1;
      group._recompute();

      for (const r of extraMembers) {
        const rox = r.x - preGroup.ox, roz = r.z - preGroup.oz;
        const rwx = preGroup.x + (rox * c + roz * sn) * s;
        const rwz = preGroup.z + (-rox * sn + roz * c) * s;
        const subId = `${group.id}#part${subIdx++}`;
        const subGroup = this._newEditable(`${group.kind}_parte`, `${group.label} — Parte ${subIdx - 1}`, rwx, rwz, subId);

        r.x = rwx; r.z = rwz; r.ax = rwx; r.az = rwz;
        r.rel *= s;
        r.ry += preGroup.rot;
        r.sx *= s; r.sy *= s; r.sz *= s;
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
        o.rel *= s;
        o.ry0 += preGroup.rot;
        o.sx0 *= s; o.sy0 *= s; o.sz0 *= s;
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
      group.rot = preGroup.rot; group.scale = preGroup.scale;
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
          cloned.setTransform({ x: o.x, z: o.z, rotDeg: o.rotDeg, scale: o.scale }, false);
          cloned.setHidden(!!o.hidden, false);
          touched.push(cloned);
          applied++;
        }
        continue;
      }

      const g = this._editableById.get(o.id);
      if (!g) { missing.push(o.id); continue; }
      g.setTransform({ x: o.x, z: o.z, rotDeg: o.rotDeg, scale: o.scale }, false);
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

    const halfY = 10;
    this._floorHalfY = halfY;
    const floorShape = new CANNON.Box(new CANNON.Vec3(this.worldSize / 2, halfY, this.worldSize / 2));
    const floorBody = new CANNON.Body({ mass: 0, material: this.physicsMaterial || undefined });
    floorBody.addShape(floorShape);
    floorBody.position.set(0, this.baseHeight - halfY, 0);
    this.physicsWorld.addBody(floorBody);
    this._physicsBodies.push(floorBody);
    this._floorBody = floorBody;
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
      this._floorBody.position.y = this.baseHeight - this._floorHalfY;
      this._floorBody.aabbNeedsUpdate = true;
    }
    for (const { mesh, body } of this._proxyBodyPairs) {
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
  }

  _syncInstancedProxies() {
    const m = this._tmpMat, pos = this._tmpPos, quat = this._tmpQuat, scale = this._tmpScale;
    for (const proxy of this.collisionMeshes) {
      const src = proxy.userData && proxy.userData.src;
      if (!src) continue;
      src.mesh.getMatrixAt(src.i, m);
      m.decompose(pos, quat, scale);
      proxy.position.copy(pos);
      proxy.quaternion.copy(quat);
      proxy.scale.copy(scale);
      proxy.userData.editorHidden = scale.x < 1e-4;
    }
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
      let fs = sharedBlock + shader.fragmentShader;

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
      sharedDeclGLSL: 'uniform float uTime;\nuniform float uPlazaRadius;',
      cacheKey: 'city_ground_v4',
      fragmentColorExtra: `
        vec3 zAsphalt = vec3(0.165, 0.160, 0.150);
        vec3 zSand    = vec3(0.64, 0.54, 0.35);
        vec3 zWetSand = vec3(0.28, 0.27, 0.22);
        vec3 zDirt    = vec3(0.26, 0.21, 0.17);

        float gDistCenter = length(vCityWorldPos.xz);
        float gPlazaBlend = 1.0 - smoothstep(uPlazaRadius * 0.6, uPlazaRadius, gDistCenter);

        float gCoastZ = 85.0 + vCityWorldPos.x * 0.22;
        float gCoastBlend = smoothstep(gCoastZ - 10.0, gCoastZ + 40.0, vCityWorldPos.z);
        float gSouthFactor = smoothstep(uPlazaRadius * 0.5, 420.0, -vCityWorldPos.z);

        vec3 zone = mix(zAsphalt, zSand, clamp(gCoastBlend * 2.0, 0.0, 1.0));
        zone = mix(zone, zWetSand, smoothstep(0.6, 1.0, gCoastBlend));
        zone = mix(zone, zDirt, gSouthFactor * (1.0 - gCoastBlend));
        zone = mix(zone, zAsphalt, gPlazaBlend);

        float grain = cityFbm(vCityWorldPos.xz * 0.35);
        zone *= mix(0.88, 1.14, grain);
        float fineGrain = cityFbm(vCityWorldPos.xz * 25.0);
        zone += (fineGrain - 0.5) * 0.08;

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

  _concreteBuildingMaterial() {
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0.05 });
    this._attachCityShader(material, {
      cacheKey: 'city_concrete_v1',
      fragmentColorExtra: `
        float floorHeight = 3.1;
        float floorMod = abs(fract(vCityWorldPos.y / floorHeight) - 0.5);
        float seam = 1.0 - smoothstep(0.0, 0.035, floorMod);
        diffuseColor.rgb *= mix(1.0, 0.72, seam * 0.65);

        float grimeGrad = smoothstep(42.0, -4.0, vCityWorldPos.y);
        float streak = cityFbm(vec2(vCityWorldPos.x * 0.35 + vCityWorldPos.z * 0.35, vCityWorldPos.y * 0.045));
        float grime = clamp(streak * grimeGrad * 1.5, 0.0, 1.0);
        diffuseColor.rgb *= mix(1.0, 0.6, grime);

        float microVariation = cityHash12(floor(vCityWorldPos.xz * 3.0) + floor(vCityWorldPos.y * 0.3));
        diffuseColor.rgb *= mix(0.92, 1.08, microVariation);
      `,
    });
    return material;
  }

  _glassBuildingMaterial() {
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.12, metalness: 0.8 });
    this._attachCityShader(material, {
      uniforms: { uTime: { value: 0 } },
      sharedDeclGLSL: 'uniform float uTime;\nfloat cityLitMask = 0.0;\nvec3 cityWindowGlow = vec3(0.0);',
      cacheKey: 'city_glass_v2',
      fragmentColorExtra: `
        bool xFace = abs(vCityNormalW.x) > abs(vCityNormalW.z);
        vec2 tileCoord = xFace ? vCityWorldPos.zy : vCityWorldPos.xy;
        float isSide = step(abs(vCityNormalW.y), 0.5);

        vec2 windowSize = vec2(2.0, 3.0);
        vec2 cellId = floor(tileCoord / windowSize);
        vec2 cellUv = fract(tileCoord / windowSize);

        float paneMaskX = step(0.15, cellUv.x) * step(cellUv.x, 0.85);
        float paneMaskY = step(0.12, cellUv.y) * step(cellUv.y, 0.88);
        float frame = 1.0 - (paneMaskX * paneMaskY);

        float cellHash = cityHash12(cellId + floor(vCityWorldPos.xz * 0.013));
        float lit = step(0.84, cellHash);

        float shimmer = sin(tileCoord.y * 0.6 - uTime * 1.2 + cellHash * 6.28) * 0.03;
        vec3 darkGlass = (vec3(0.035, 0.05, 0.065) + shimmer) * mix(0.82, 1.25, cityHash12(cellId * 1.7));

        vec3 officeDim = vec3(0.30, 0.24, 0.13);
        vec3 officeBright = vec3(1.0, 0.82, 0.46);
        float ceilingGrad = smoothstep(0.08, 0.9, cellUv.y);
        vec3 litGlass = mix(officeDim, officeBright, ceilingGrad);

        vec3 paneColor = mix(darkGlass, litGlass, lit);
        vec3 frameColor = vec3(0.04, 0.04, 0.045);

        vec3 glassFinal = mix(paneColor, frameColor, frame);
        diffuseColor.rgb = mix(diffuseColor.rgb, glassFinal, isSide);

        float paneGate = lit * (1.0 - frame) * isSide;
        cityLitMask = paneGate;
        cityWindowGlow = litGlass * paneGate;
      `,
      fragmentRoughnessExtra: `
        roughnessFactor = mix(roughnessFactor, 0.5, cityLitMask);
      `,
      fragmentEmissiveExtra: `
        totalEmissiveRadiance += cityWindowGlow * 1.5;
      `,
    });
    return material;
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
    const geo = new THREE.PlaneGeometry(this.worldSize * 1.6, this.worldSize * 1.6, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, this._oceanMaterial());
    mesh.position.y = this.baseHeight - 0.4;
    mesh.name = 'DecorativeOcean';
    this.oceanMesh = mesh;
    this.group.add(mesh);
  }

  _buildPlazaBlocksAndBuildings() {
    const cell = 46;
    const half = 2;
    const EXTRA = 160;
    const MAX_CONCRETE = 260 + EXTRA;
    const MAX_GLASS = 140 + EXTRA;
    const MAX_AC = 400 + EXTRA * 2;
    const MAX_MARQUEE = 80 + EXTRA;
    const MAX_SIDEWALK = (half * 2 + 1) * (half * 2 + 1) + EXTRA;
    const MAX_CURB = (half * 2 + 1) * (half * 2 + 1) * 4 + EXTRA * 4;

    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const concreteMesh = new THREE.InstancedMesh(boxGeo, this._concreteBuildingMaterial(), MAX_CONCRETE);
    const glassMesh = new THREE.InstancedMesh(boxGeo, this._glassBuildingMaterial(), MAX_GLASS);
    const sidewalkMesh = new THREE.InstancedMesh(boxGeo, this._sidewalkMaterial(), MAX_SIDEWALK);
    const curbMesh = new THREE.InstancedMesh(boxGeo, this._curbMaterial(), MAX_CURB);
    const acGeo = new THREE.BoxGeometry(1, 1, 1);
    const acMesh = new THREE.InstancedMesh(acGeo, this._acUnitMaterial(), MAX_AC);
    const marqueeGeo = this._buildMarqueeGeometry();
    const marqueeMesh = new THREE.InstancedMesh(marqueeGeo, this._marqueeMaterial(), MAX_MARQUEE);

    for (const m of [concreteMesh, glassMesh, sidewalkMesh, curbMesh, acMesh, marqueeMesh]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
    }

    const color = new THREE.Color();
    let concreteIdx = 0, glassIdx = 0, sidewalkIdx = 0, curbIdx = 0, acIdx = 0, marqueeIdx = 0;

    for (let gx = -half; gx <= half; gx++) {
      for (let gz = -half; gz <= half; gz++) {
        if (gx === 0 || gz === 0) continue;

        this._reseed(gx + 11, gz + 29);

        const cx = gx * cell;
        const cz = gz * cell;
        const blockSize = cell * 0.92;
        const curbH = 0.22, curbT = 0.5, halfBlock = blockSize / 2;

        if (this._rectHitsRoad(cx, cz, halfBlock, halfBlock, 2.0)) continue;

        const swGroup = this._newEditable('calcada', 'Calçada do quarteirão', cx, cz);
        this._place(sidewalkMesh, sidewalkIdx++, {
          x: cx, z: cz, rel: 0.12, sx: blockSize, sy: 0.2, sz: blockSize,
        }, swGroup);

        const curbRel = 0.12 + curbH / 2;
        this._place(curbMesh, curbIdx++, { x: cx, z: cz - halfBlock + curbT / 2, ax: cx, az: cz, rel: curbRel, sx: blockSize, sy: curbH, sz: curbT }, swGroup);
        this._place(curbMesh, curbIdx++, { x: cx, z: cz + halfBlock - curbT / 2, ax: cx, az: cz, rel: curbRel, sx: blockSize, sy: curbH, sz: curbT }, swGroup);
        this._place(curbMesh, curbIdx++, { x: cx + halfBlock - curbT / 2, z: cz, ax: cx, az: cz, rel: curbRel, sx: curbT, sy: curbH, sz: blockSize }, swGroup);
        this._place(curbMesh, curbIdx++, { x: cx - halfBlock + curbT / 2, z: cz, ax: cx, az: cz, rel: curbRel, sx: curbT, sy: curbH, sz: blockSize }, swGroup);

        const isGlass = this._rand() < 0.38;
        const height = this._randomRange(22, 78);
        const footprint = cell * 0.5 + this._randomRange(-3, 5);
        const px = cx + this._randomRange(-4, 4);
        const pz = cz + this._randomRange(-4, 4);
        const rotY = this._randomRange(-0.05, 0.05);

        const placeBuilding = !this._rectHitsRoad(px, pz, footprint / 2, footprint / 2, 1.0);

        if (placeBuilding) {
          const bGroup = this._newEditable('predio', isGlass ? 'Prédio de vidro' : 'Prédio de concreto', px, pz);
          const bRec = { x: px, z: pz, ax: cx, az: cz, rel: height / 2, ry: rotY, sx: footprint, sy: height, sz: footprint };
          if (isGlass) {
            color.setHSL(0.58, 0.25, this._randomRange(0.12, 0.22));
            this._place(glassMesh, glassIdx, bRec, bGroup);
            glassMesh.setColorAt(glassIdx, color);
            glassIdx++;
          } else {
            color.setHSL(0.08, 0.05, this._randomRange(0.16, 0.26));
            this._place(concreteMesh, concreteIdx, bRec, bGroup);
            concreteMesh.setColorAt(concreteIdx, color);
            concreteIdx++;
          }

          const acCount = 1 + Math.floor(this._rand() * 3);
          for (let a = 0; a < acCount && acIdx < MAX_AC; a++) {
            const ox = this._randomRange(-footprint * 0.3, footprint * 0.3);
            const oz = this._randomRange(-footprint * 0.3, footprint * 0.3);
            const acSize = this._randomRange(1.4, 2.4);
            this._place(acMesh, acIdx++, {
              x: px + ox, z: pz + oz, ax: cx, az: cz, rel: height + acSize * 0.4,
              ry: this._rand() * Math.PI, sx: acSize, sy: acSize * 0.7, sz: acSize,
            }, bGroup);
          }

          if (this._rand() < 0.4 && marqueeIdx < MAX_MARQUEE) {
            const faceAngle = Math.atan2(-pz, -px);
            this._place(marqueeMesh, marqueeIdx++, {
              x: px - Math.cos(faceAngle) * footprint * 0.5,
              z: pz - Math.sin(faceAngle) * footprint * 0.5,
              ax: cx, az: cz, rel: 3.4,
              ry: faceAngle + Math.PI / 2, sx: 1, sy: 1, sz: this._randomRange(3.5, 6),
            }, bGroup);
          }

          if (this._rand() < 0.55) this._addBaseNeon(px, pz, cx, cz, footprint, bGroup);
        }
      }
    }

    const skylineCount = 130;
    for (let i = 0; i < skylineCount && (concreteIdx < 260 || glassIdx < 140); i++) {
      this._reseed(5000 + i);
      const angle = this._rand() * Math.PI * 2;
      const radius = this._randomRange(150, 400);
      const px = Math.cos(angle) * radius;
      const pz = Math.sin(angle) * radius;
      const groundY = this.getTerrainHeight(px, pz);
      if (groundY < this.baseHeight - 2.0) continue;
      if (this._roadHit(px, pz, 16)) continue;

      const isGlass = this._rand() < 0.3;
      const height = this._randomRange(18, 95);
      const footprint = this._randomRange(14, 26);
      const rec = { x: px, z: pz, rel: height / 2, ry: this._randomRange(0, Math.PI), sx: footprint, sy: height, sz: footprint };

      if (isGlass && glassIdx < 140) {
        color.setHSL(0.58, 0.2, this._randomRange(0.1, 0.18));
        this._place(glassMesh, glassIdx, rec, this._newEditable('predio', 'Prédio de vidro (skyline)', px, pz));
        glassMesh.setColorAt(glassIdx, color);
        glassIdx++;
      } else if (concreteIdx < 260) {
        color.setHSL(0.07, 0.04, this._randomRange(0.13, 0.22));
        this._place(concreteMesh, concreteIdx, rec, this._newEditable('predio', 'Prédio de concreto (skyline)', px, pz));
        concreteMesh.setColorAt(concreteIdx, color);
        concreteIdx++;
      }
    }

    concreteMesh.count = concreteIdx;
    glassMesh.count = glassIdx;
    sidewalkMesh.count = sidewalkIdx;
    curbMesh.count = curbIdx;
    acMesh.count = acIdx;
    marqueeMesh.count = marqueeIdx;
    if (concreteMesh.instanceColor) concreteMesh.instanceColor.needsUpdate = true;
    if (glassMesh.instanceColor) glassMesh.instanceColor.needsUpdate = true;

    this.group.add(concreteMesh, glassMesh, sidewalkMesh, curbMesh, acMesh, marqueeMesh);
    this._registerPick(concreteMesh, glassMesh, sidewalkMesh, curbMesh, acMesh, marqueeMesh);
    this.buildingConcreteMesh = concreteMesh;
    this.buildingGlassMesh = glassMesh;

    this._collidableInstancedMeshes.add(concreteMesh);
    this._collidableInstancedMeshes.add(glassMesh);
    this._pushInstancedBoxProxies(concreteMesh, concreteIdx, 'BuildingCollisionProxy');
    this._pushInstancedBoxProxies(glassMesh, glassIdx, 'BuildingCollisionProxy');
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

  _buildStreetLamps() {
    const routes = this.roadSystem ? this.roadSystem.getRoutes() : [];
    const MAX_LAMPS = 220 + 160;

    const postGeo = new THREE.CylinderGeometry(0.15, 0.2, 6, 8);
    const baseGeo = new THREE.CylinderGeometry(0.42, 0.5, 0.5, 10);
    const armGeo = new THREE.BoxGeometry(1.1, 0.16, 0.16);
    const bulbGeo = new THREE.SphereGeometry(0.35, 10, 10);

    this.lampPostMesh = new THREE.InstancedMesh(postGeo, this._lampMetalMaterial(), MAX_LAMPS);
    const lampBaseMesh = new THREE.InstancedMesh(baseGeo, this._lampMetalMaterial(), MAX_LAMPS);
    const lampArmMesh = new THREE.InstancedMesh(armGeo, this._lampMetalMaterial(), MAX_LAMPS);
    this.lampLightMesh = new THREE.InstancedMesh(bulbGeo, this._lampBulbMaterial(), MAX_LAMPS);

    for (const m of [this.lampPostMesh, lampBaseMesh, lampArmMesh, this.lampLightMesh]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
    }

    const color = new THREE.Color();
    let idx = 0;
    this._reseed(7001);

    for (const route of routes) {
      const stride = Math.max(1, Math.round(28 / route.spacing));
      let n = 0;
      for (let i = 2; i < route.samples.length - 1 && idx < 220; i += stride, n++) {
        const s = route.samples[i];
        const sign = n % 2 === 0 ? 1 : -1;
        const dist = route.width / 2 + 2.2;
        const bx = s.x + s.tz * sign * dist;
        const bz = s.z - s.tx * sign * dist;

        if (this._roadHit(bx, bz, 1.0)) continue;

        const facing = Math.atan2(s.tx, s.tz);
        const common = { x: bx, z: bz };
        const lampGroup = this._newEditable('poste', 'Poste de luz', bx, bz);
        this._place(lampBaseMesh, idx, { ...common, rel: 0.25, ry: facing }, lampGroup);
        this._place(this.lampPostMesh, idx, { ...common, rel: 3, ry: facing }, lampGroup);
        this._place(lampArmMesh, idx, { ...common, rel: 5.9, ry: facing + Math.PI / 2 }, lampGroup);
        this._place(this.lampLightMesh, idx, { ...common, rel: 6.1, ry: 0 }, lampGroup);

        color.set(0xffb066);
        this.lampLightMesh.setColorAt(idx, color);
        this._lampBaseColors.push(color.clone());
        this._lampDefective.push(this._rand() < 0.15);

        idx++;
      }
    }

    this.lampPostMesh.count = idx;
    lampBaseMesh.count = idx;
    lampArmMesh.count = idx;
    this.lampLightMesh.count = idx;
    if (this.lampLightMesh.instanceColor) this.lampLightMesh.instanceColor.needsUpdate = true;

    this.group.add(this.lampPostMesh, lampBaseMesh, lampArmMesh, this.lampLightMesh);
    this._registerPick(this.lampPostMesh, lampBaseMesh, lampArmMesh, this.lampLightMesh);
  }

  _buildPier() {
    const pierMat = this._pierMaterial();
    const unitGeo = new THREE.BoxGeometry(1, 1, 1);

    const pierStart = new THREE.Vector3(85, 0, 118);
    const pierEnd = new THREE.Vector3(118, 0, 215);
    const dir = new THREE.Vector3().subVectors(pierEnd, pierStart);
    const length = dir.length();
    dir.normalize();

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

      this._pierParts.push({ plank, pylon, x: center.x, z: center.z });

      minX = Math.min(minX, center.x - pierWidth / 2);
      maxX = Math.max(maxX, center.x + pierWidth / 2);
      minZ = Math.min(minZ, center.z - plankLength / 2);
      maxZ = Math.max(maxZ, center.z + plankLength / 2);
    }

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
    const spots = [
      { x: 58, z: 132, w: 18, h: 12, d: 22, rot: 0.15 },
      { x: 38, z: 158, w: 14, h: 10, d: 16, rot: -0.12 },
      { x: 70, z: 172, w: 20, h: 14, d: 18, rot: 0.3 },
    ];

    this._reseed(9001);
    for (const s of spots) {
      if (this._roadHit(s.x, s.z, Math.max(s.w, s.d) * 0.7)) continue;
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
      this._trackObject(mesh, s.x, s.z, s.h / 2, this._newEditable('armazem', 'Armazém', s.x, s.z));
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

        if (this._roadHit(sx, sz, 1.0)) continue;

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

    if (this.lampLightMesh && this.lampLightMesh.instanceColor) {
      const c = this._tmpColor;
      for (let i = 0; i < this._lampBaseColors.length; i++) {
        const base = this._lampBaseColors[i];
        let mult;
        if (this._lampDefective[i]) {
          const flicker = Math.sin(this._time * 16 + i) * Math.sin(this._time * 4.1 + i * 1.7);
          mult = THREE.MathUtils.clamp(0.3 + flicker * 1.1, 0.05, 1.6);
        } else {
          mult = 0.95 + Math.sin(this._time * 1.5 + i) * 0.05;
        }
        c.copy(base).multiplyScalar(mult);
        this.lampLightMesh.setColorAt(i, c);
      }
      this.lampLightMesh.instanceColor.needsUpdate = true;
    }
  }
}