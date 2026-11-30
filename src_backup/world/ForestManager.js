import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { PATHS } from '../config.js';

const _r1 = (v) => Math.round(v * 10) / 10;
const _r2 = (v) => Math.round(v * 100) / 100;

class TreeEditable {
  constructor(manager, object, body, ox, oz, baseRotY, baseScale, radius, height, customId = null, label = 'Árvore (Trio)') {
    this.manager = manager;
    this.object = object;
    this.body = body;
    this.kind = 'arvore';
    this.label = label;
    this.canTransform = true;
    this.ox = ox;
    this.oz = oz;
    this.id = customId || `arvore@${ox.toFixed(1)},${oz.toFixed(1)}`;
    this.baseRotY = baseRotY;
    this.baseScale = baseScale;
    this.radius = radius;
    this.height = height;
    this.x = ox;
    this.z = oz;
    this.rot = 0;
    this.scale = 1;
    this.hidden = false;
    this.clonedFrom = null;
    this.partIndex = null;
    this._undoRemoved = false;
    this._shapeScale = 1;
    object.userData.editable = this;
  }

  get rotDeg() {
    const d = THREE.MathUtils.radToDeg(this.baseRotY + this.rot);
    return ((d + 180) % 360 + 360) % 360 - 180;
  }

  isModified() {
    if (this._undoRemoved) return false;
    return !!this.clonedFrom
      || this.hidden
      || Math.abs(this.x - this.ox) > 1e-4
      || Math.abs(this.z - this.oz) > 1e-4
      || Math.abs(this.rot) > 1e-6
      || Math.abs(this.scale - 1) > 1e-6;
  }

  setTransform({ x, z, rotDeg, scale } = {}) {
    if (x !== undefined) this.x = x;
    if (z !== undefined) this.z = z;
    if (rotDeg !== undefined) this.rot = THREE.MathUtils.degToRad(rotDeg) - this.baseRotY;
    if (scale !== undefined) this.scale = Math.max(0.05, scale);
    this._apply();
  }

  setHidden(hidden) {
    this.hidden = !!hidden;
    this._apply();
  }

  reset() {
    this.x = this.ox;
    this.z = this.oz;
    this.rot = 0;
    this.scale = 1;
    this.hidden = false;
    this._apply();
  }

  _apply() {
    const m = this.manager, o = this.object;
    const groundY = m.city ? m.city.getTerrainHeight(this.x, this.z) : 0;
    o.position.set(this.x, groundY, this.z);
    o.rotation.y = this.baseRotY + this.rot;
    o.scale.setScalar(this.baseScale * this.scale);
    o.visible = !this.hidden;

    if (this.body) {
      const h = this.height * this.scale;
      if (Math.abs(this.scale - this._shapeScale) > 1e-4) {
        this.body.shapes[0] = new CANNON.Cylinder(this.radius * this.scale, this.radius * this.scale, h, 12);
        this.body.updateBoundingRadius();
        this._shapeScale = this.scale;
      }
      this.body.position.set(this.x, this.hidden ? -9999 : groundY + h / 2, this.z);
      this.body.aabbNeedsUpdate = true;
    }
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
    this.object.updateMatrixWorld(true);
    return out.setFromObject(this.object);
  }
}

export class ForestManager {
  constructor({ scene, physics, obstacleMeshes, city }) {
    this.scene = scene;
    this.physics = physics;
    this.obstacleMeshes = obstacleMeshes;
    this.city = city;
    this.loader = new GLTFLoader();
    this.mixers = [];

    this.editables = [];
    this._editableById = new Map();
    this._treeRoots = [];
    this._pendingOverrides = null;
    this._structuralOps = [];
    this._cloneSeq = 1;

    this._fullModel = null;
    this._animations = [];
    this._baseScale = 0.25;
    this._targetHeight = 6.0;
    this._subTreeTemplates = null; // 3 árvores separadas em cache para a Tecla K (Split)
    this.ready = false;

    this._loadParkourTrail();
  }

  _applyTreeMaterials(root) {
    root.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = false;
        const oldMat = child.material;
        const matName = (oldMat?.name || child.name || '').toLowerCase();
        const isTrunk = matName.includes('trunk') || matName.includes('wood') || matName.includes('bark');

        child.material = new THREE.MeshStandardMaterial({
          map: oldMat?.map || null,
          color: oldMat?.map ? 0xffffff : isTrunk ? 0x4a2e18 : 0x2d6a4f,
          roughness: 0.8,
          metalness: 0.1,
          side: THREE.DoubleSide,
          transparent: true,
          alphaTest: 0.4,
        });
        child.material.needsUpdate = true;
      }
    });
  }

  async _loadParkourTrail() {
    const primaryUrl = PATHS?.city?.trees || './assets/models/city/trees_animated.glb';
    const fallbackUrl = './assets/models/trees_animated.glb';

    try {
      let gltf;
      try {
        gltf = await this.loader.loadAsync(primaryUrl);
      } catch (_) {
        gltf = await this.loader.loadAsync(fallbackUrl);
      }

      const fullModel = gltf.scene;
      this._applyTreeMaterials(fullModel);
      this._fullModel = fullModel;
      this._animations = gltf.animations || [];

      fullModel.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(fullModel);
      const nativeHeight = box.getSize(new THREE.Vector3()).y;

      const targetHeight = 6.0;
      const baseScale = nativeHeight > 0.1 ? targetHeight / nativeHeight : 0.25;
      this._targetHeight = targetHeight;
      this._baseScale = baseScale;

      const parkourPath = [
        { x: 18, z: -18 }, { x: -18, z: -18 },
        { x: 22, z: -34 }, { x: -22, z: -34 },
        { x: 18, z: -50 }, { x: -18, z: -50 },
        { x: 24, z: -66 }, { x: -24, z: -66 },
      ];

      // Pesos determinísticos para que os IDs/escalas sejam sempre idênticos
      const scaleFactors = [0.95, 1.04, 0.92, 1.08, 0.98, 1.02, 0.94, 1.06];

      parkourPath.forEach((point, index) => {
        const randScale = baseScale * scaleFactors[index % scaleFactors.length];
        const rotY = index % 2 === 0 ? 0 : Math.PI / 2;
        this._spawnTreeEditable({
          template: fullModel,
          x: point.x,
          z: point.z,
          rotY,
          scale: randScale,
          radius: 0.8,
          height: targetHeight,
          label: 'Árvore (Trio)',
          animOffset: index * 0.4,
        });
      });

      this.ready = true;
      if (this._pendingOverrides) {
        this.applyOverrides(this._pendingOverrides);
        this._pendingOverrides = null;
      }

      console.log('[ForestManager] Árvores plantadas e alinhadas ao terreno!');
    } catch (err) {
      console.error('[ForestManager] Erro ao carregar árvores:', err);
    }
  }

  _spawnTreeEditable({ template, x, z, rotY, scale, radius, height, customId = null, label = 'Árvore', animOffset = 0, animate = true }) {
    const treeInstance = template.clone(true);
    const groundY = this.city ? this.city.getTerrainHeight(x, z) : 0;

    treeInstance.position.set(x, groundY, z);
    treeInstance.rotation.y = rotY;
    treeInstance.scale.setScalar(scale);

    this.scene.add(treeInstance);

    const body = this.physics.addStaticCylinder(radius, height, new THREE.Vector3(x, groundY + height / 2, z));
    this.obstacleMeshes.push(treeInstance);

    const editable = new TreeEditable(this, treeInstance, body, x, z, rotY, scale, radius, height, customId, label);
    this.editables.push(editable);
    this._editableById.set(editable.id, editable);
    this._treeRoots.push(treeInstance);

    if (animate && this._animations.length > 0) {
      const mixer = new THREE.AnimationMixer(treeInstance);
      const action = mixer.clipAction(this._animations[0]);
      action.play();
      action.time = animOffset;
      this.mixers.push(mixer);
    }

    return editable;
  }

  /**
   * Constrói (uma única vez e guarda em cache) os 3 sub-modelos individuais
   * a partir do modelo de 3 árvores (por clusterização espacial X/Z dos triângulos).
   */
  _ensureSubTreeTemplates() {
    if (this._subTreeTemplates) return this._subTreeTemplates;
    if (!this._fullModel) return [];

    this._fullModel.updateMatrixWorld(true);
    const rootInv = new THREE.Matrix4().copy(this._fullModel.matrixWorld).invert();

    const allTris = [];
    const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vC = new THREE.Vector3();

    this._fullModel.traverse((child) => {
      if (!child.isMesh || !child.geometry) return;
      const geo = child.geometry;
      const pos = geo.attributes.position;
      if (!pos) return;
      const idx = geo.index ? geo.index.array : null;
      const mat = new THREE.Matrix4().multiplyMatrices(rootInv, child.matrixWorld);
      const count = idx ? idx.length : pos.count;

      for (let i = 0; i < count; i += 3) {
        const a = idx ? idx[i] : i;
        const b = idx ? idx[i + 1] : i + 1;
        const c = idx ? idx[i + 2] : i + 2;
        vA.fromBufferAttribute(pos, a).applyMatrix4(mat);
        vB.fromBufferAttribute(pos, b).applyMatrix4(mat);
        vC.fromBufferAttribute(pos, c).applyMatrix4(mat);
        allTris.push({
          mesh: child,
          a, b, c,
          cx: (vA.x + vB.x + vC.x) / 3,
          cy: (vA.y + vB.y + vC.y) / 3,
          cz: (vA.z + vB.z + vC.z) / 3,
        });
      }
    });

    if (!allTris.length) return [];

    // K-means (k = 3) no plano X/Z para separar as 3 árvores do GLB
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const t of allTris) {
      if (t.cx < minX) minX = t.cx;
      if (t.cx > maxX) maxX = t.cx;
      if (t.cz < minZ) minZ = t.cz;
      if (t.cz > maxZ) maxZ = t.cz;
    }

    const centroids = [
      { x: minX + (maxX - minX) * 0.2, z: minZ + (maxZ - minZ) * 0.2 },
      { x: minX + (maxX - minX) * 0.8, z: minZ + (maxZ - minZ) * 0.2 },
      { x: minX + (maxX - minX) * 0.5, z: minZ + (maxZ - minZ) * 0.8 },
    ];

    const assignments = new Int32Array(allTris.length);
    for (let iter = 0; iter < 12; iter++) {
      const sumX = [0, 0, 0], sumZ = [0, 0, 0], cnt = [0, 0, 0];
      for (let i = 0; i < allTris.length; i++) {
        const t = allTris[i];
        let bestK = 0, bestD = Infinity;
        for (let k = 0; k < 3; k++) {
          const dx = t.cx - centroids[k].x, dz = t.cz - centroids[k].z;
          const d = dx * dx + dz * dz;
          if (d < bestD) { bestD = d; bestK = k; }
        }
        assignments[i] = bestK;
        sumX[bestK] += t.cx;
        sumZ[bestK] += t.cz;
        cnt[bestK]++;
      }
      for (let k = 0; k < 3; k++) {
        if (cnt[k] > 0) {
          centroids[k].x = sumX[k] / cnt[k];
          centroids[k].z = sumZ[k] / cnt[k];
        }
      }
    }

    const templates = [];
    for (let k = 0; k < 3; k++) {
      const byMesh = new Map();
      let minY = Infinity;
      let sumX = 0, sumZ = 0, countK = 0;

      for (let i = 0; i < allTris.length; i++) {
        if (assignments[i] !== k) continue;
        const t = allTris[i];
        if (!byMesh.has(t.mesh)) byMesh.set(t.mesh, []);
        byMesh.get(t.mesh).push(t.a, t.b, t.c);
        if (t.cy < minY) minY = t.cy;
        sumX += t.cx;
        sumZ += t.cz;
        countK++;
      }

      if (!countK) continue;
      const offsetX = sumX / countK;
      const offsetZ = sumZ / countK;
      const offsetY = Number.isFinite(minY) ? minY : 0;

      const group = new THREE.Group();
      group.name = `SubTree_${k + 1}`;

      for (const [srcMesh, triIndices] of byMesh.entries()) {
        const srcGeo = srcMesh.geometry;
        const subGeo = new THREE.BufferGeometry();
        const mat = new THREE.Matrix4().multiplyMatrices(rootInv, srcMesh.matrixWorld);
        const normalMat = new THREE.Matrix3().getNormalMatrix(mat);

        const posAttr = srcGeo.attributes.position.clone();
        posAttr.applyMatrix4(mat);
        for (let vi = 0; vi < posAttr.count; vi++) {
          posAttr.setXYZ(
            vi,
            posAttr.getX(vi) - offsetX,
            posAttr.getY(vi) - offsetY,
            posAttr.getZ(vi) - offsetZ
          );
        }
        subGeo.setAttribute('position', posAttr);

        if (srcGeo.attributes.normal) {
          const nrmAttr = srcGeo.attributes.normal.clone();
          nrmAttr.applyNormalMatrix(normalMat);
          subGeo.setAttribute('normal', nrmAttr);
        }
        if (srcGeo.attributes.uv) {
          subGeo.setAttribute('uv', srcGeo.attributes.uv.clone());
        }
        subGeo.setIndex(triIndices);
        subGeo.computeBoundingBox();
        subGeo.computeBoundingSphere();

        const subMesh = new THREE.Mesh(subGeo, srcMesh.material);
        subMesh.castShadow = true;
        subMesh.receiveShadow = false;
        group.add(subMesh);
      }

      templates.push({
        template: group,
        localOffsetX: offsetX,
        localOffsetZ: offsetZ,
      });
    }

    this._subTreeTemplates = templates;
    return templates;
  }

  // ===========================================================================
  // EDITOR DE OBJETOS — CLONAR, SEPARAR EM 3 ÁRVORES E DESFAZER (CTRL + Z)
  // ===========================================================================

  cloneEditable(sourceTree, targetX, targetZ, customId = null) {
    if (!sourceTree || !this._fullModel) return null;
    const id = customId || `${sourceTree.id}#clone${this._cloneSeq++}`;

    let template = this._fullModel;
    let animate = true;
    if (sourceTree.partIndex !== null && this._subTreeTemplates && this._subTreeTemplates[sourceTree.partIndex]) {
      template = this._subTreeTemplates[sourceTree.partIndex].template;
      animate = false;
    }

    const cloned = this._spawnTreeEditable({
      template,
      x: targetX,
      z: targetZ,
      rotY: sourceTree.baseRotY + sourceTree.rot,
      scale: sourceTree.baseScale * sourceTree.scale,
      radius: sourceTree.radius * sourceTree.scale,
      height: sourceTree.height * sourceTree.scale,
      customId: id,
      label: `${sourceTree.label} (cópia)`,
      animate,
    });

    cloned.clonedFrom = sourceTree.id;
    cloned.partIndex = sourceTree.partIndex;
    return cloned;
  }

  /**
   * 🪓 Separar em Partes (Tecla K):
   * Divide a árvore tripla em 3 objetos TreeEditable individuais e independentes,
   * retornando `{ parts, undo }` para que o Ctrl+Z reverta a separação instantaneamente.
   */
  splitEditable(treeEditable, recordOp = true) {
    if (!treeEditable || treeEditable.partIndex !== null) {
      return { parts: treeEditable ? [treeEditable] : [], undo: null };
    }

    const subTemplates = this._ensureSubTreeTemplates();
    if (!subTemplates.length) return { parts: [treeEditable], undo: null };

    const wasHidden = treeEditable.hidden;
    treeEditable.setHidden(true);

    const totalRot = treeEditable.baseRotY + treeEditable.rot;
    const totalScale = treeEditable.baseScale * treeEditable.scale;
    const c = Math.cos(totalRot), sn = Math.sin(totalRot);

    const parts = [];
    subTemplates.forEach((sub, idx) => {
      const wx = treeEditable.x + (sub.localOffsetX * c + sub.localOffsetZ * sn) * totalScale;
      const wz = treeEditable.z + (-sub.localOffsetX * sn + sub.localOffsetZ * c) * totalScale;
      const subId = `${treeEditable.id}#sub${idx + 1}`;

      const subEditable = this._spawnTreeEditable({
        template: sub.template,
        x: wx,
        z: wz,
        rotY: totalRot,
        scale: totalScale,
        radius: 0.45,
        height: this._targetHeight * treeEditable.scale,
        customId: subId,
        label: `Árvore Individual #${idx + 1}`,
        animate: false,
      });
      subEditable.partIndex = idx;
      parts.push(subEditable);
    });

    const opRecord = { op: 'split', id: treeEditable.id };
    if (recordOp) this._structuralOps.push(opRecord);

    const undo = () => {
      for (const p of parts) {
        p.setHidden(true);
        p._undoRemoved = true;
        const idx = this.editables.indexOf(p);
        if (idx !== -1) this.editables.splice(idx, 1);
        this._editableById.delete(p.id);
      }
      const opIdx = this._structuralOps.indexOf(opRecord);
      if (opIdx !== -1) this._structuralOps.splice(opIdx, 1);
      treeEditable.setHidden(wasHidden);
    };

    return { parts, undo };
  }

  getEditables() { return this.editables; }

  getPickTargets() { return { instanced: [], objects: this._treeRoots }; }

  resolvePick(hit) {
    for (let o = hit && hit.object; o; o = o.parent) {
      if (o.userData && o.userData.editable) return o.userData.editable;
    }
    return null;
  }

  exportOverrides() {
    const ops = this._structuralOps.slice();
    const mods = this.editables.map((t) => t.toOverride()).filter(Boolean);
    return [...ops, ...mods];
  }

  applyOverrides(list = []) {
    if (!this.ready) { this._pendingOverrides = list; return 0; }
    let applied = 0;
    const missing = [];
    for (const o of list) {
      if (o.op === 'split') {
        const t = this._editableById.get(o.id);
        if (t) {
          this.splitEditable(t, true);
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
          cloned.setTransform({ x: o.x, z: o.z, rotDeg: o.rotDeg, scale: o.scale });
          cloned.setHidden(!!o.hidden);
          applied++;
        }
        continue;
      }

      const t = this._editableById.get(o.id);
      if (!t) { missing.push(o.id); continue; }
      t.setTransform({ x: o.x, z: o.z, rotDeg: o.rotDeg, scale: o.scale });
      t.setHidden(!!o.hidden);
      applied++;
    }
    if (missing.length) console.warn(`[ForestManager] ${missing.length} override(s) sem correspondência:`, missing);
    return applied;
  }

  update(delta) {
    this.mixers.forEach((mixer) => mixer.update(delta));
  }
}