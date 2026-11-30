import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { PATHS } from '../config.js';

const _r1 = (v) => Math.round(v * 10) / 10;
const _r2 = (v) => Math.round(v * 100) / 100;

// Árvores da cidade além desta distância (m) da câmera não são desenhadas (nem animadas).
const CITY_TREE_DRAW_DIST = 320;

/**
 * Árvore da cidade (instância de uma das 3 variantes do trees_animated.glb).
 * Mesmo contrato do editor de objetos que TreeEditable (x, z, rotDeg, scale, hidden...).
 */
class CityTreeEditable {
  constructor(manager, { x, z, v, scale, rotY, phase, body, height, radius, customId }) {
    this.manager = manager;
    this.kind = 'arvore';
    this.label = 'Árvore da cidade';
    this.canTransform = true;
    this.id = customId || `arvore_cidade@${x.toFixed(1)},${z.toFixed(1)}`;
    this.ox = x; this.oz = z;
    this.x = x; this.z = z;
    this.v = v;
    this.partIndex = v; // árvore individual: Tecla K não separa
    this.baseRotY = rotY;
    this.baseScale = scale;
    this.rot = 0;
    this.scale = 1;
    this.phase = phase;
    this.body = body;
    this.height = height;
    this.radius = radius;
    this.hidden = false;
    this.clonedFrom = null;
    this._undoRemoved = false;
  }

  get rotDeg() {
    const d = THREE.MathUtils.radToDeg(this.baseRotY + this.rot);
    return ((d + 180) % 360 + 360) % 360 - 180;
  }

  isModified() {
    if (this._undoRemoved) return false;
    return !!this.clonedFrom || this.hidden
      || Math.abs(this.x - this.ox) > 1e-4 || Math.abs(this.z - this.oz) > 1e-4
      || Math.abs(this.rot) > 1e-6 || Math.abs(this.scale - 1) > 1e-6;
  }

  setTransform({ x, z, rotDeg, scale } = {}) {
    if (x !== undefined) this.x = x;
    if (z !== undefined) this.z = z;
    if (rotDeg !== undefined) this.rot = THREE.MathUtils.degToRad(rotDeg) - this.baseRotY;
    if (scale !== undefined) this.scale = Math.max(0.05, scale);
    this._apply();
  }

  setHidden(hidden) { this.hidden = !!hidden; this._apply(); }

  reset() {
    this.x = this.ox; this.z = this.oz; this.rot = 0; this.scale = 1; this.hidden = false;
    this._apply();
  }

  _apply() {
    const m = this.manager;
    if (this.body) {
      const y = m.city ? (m.city.getSurfaceHeight ? m.city.getSurfaceHeight(this.x, this.z) : m.city.getTerrainHeight(this.x, this.z)) : 0;
      this.body.position.set(this.x, this.hidden ? -9999 : y + (this.height * this.scale) / 2, this.z);
      this.body.aabbNeedsUpdate = true;
    }
    if (m._city) m._city.dirty = true;
  }

  toOverride() {
    if (this._undoRemoved || !this.isModified()) return null;
    const o = this.clonedFrom
      ? { op: 'clone', sourceId: this.clonedFrom, id: this.id, x: _r1(this.x), z: _r1(this.z) }
      : { id: this.id };
    if (!this.clonedFrom && (Math.abs(this.x - this.ox) > 0.04 || Math.abs(this.z - this.oz) > 0.04)) {
      o.x = _r1(this.x); o.z = _r1(this.z);
    }
    if (Math.abs(this.rot) > 1e-4) o.rotDeg = _r1(this.rotDeg);
    if (Math.abs(this.scale - 1) > 1e-4) o.scale = _r2(this.scale);
    if (this.hidden) o.hidden = true;
    return o;
  }

  getBounds(out) {
    out.makeEmpty();
    if (this.hidden) return out;
    const m = this.manager;
    const y = m.city ? (m.city.getSurfaceHeight ? m.city.getSurfaceHeight(this.x, this.z) : 0) : 0;
    const r = 2.6 * (this.baseScale / m._baseScale) * this.scale;
    const h = this.height * this.scale;
    out.min.set(this.x - r, y, this.z - r);
    out.max.set(this.x + r, y + h, this.z + r);
    return out;
  }
}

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
    this._morphedMeshes = [];      // sub-árvores separadas que recebem a animação de vento
    this._city = null;             // árvores instanciadas da cidade (plantCityTrees)
    this._pendingCitySpots = null;
    this.ready = false;

    this._loadParkourTrail();
  }

  _applyTreeMaterials(root) {
    root.traverse((child) => {
      if (child.isMesh) {
        const oldMat = child.material;
        const matName = (oldMat?.name || child.name || '').toLowerCase();
        const isTrunk = matName.includes('trunk') || matName.includes('wood') || matName.includes('bark');
        // Folhas transparentes DoubleSide são caras no shadow pass: só os troncos projetam sombra.
        child.castShadow = isTrunk;
        child.receiveShadow = false;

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
      this._buildMorphTable();
      if (this._pendingCitySpots) {
        this.plantCityTrees(this._pendingCitySpots);
        this._pendingCitySpots = null;
      }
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
    // Proxy leve (cilindro de 8 lados) em obstacleMeshes: evita testar raycast contra milhares
    // de triângulos de folhas. É filho da árvore, então acompanha mover/escalar/ocultar.
    if (!this._obstacleProxyGeo) this._obstacleProxyGeo = new THREE.CylinderGeometry(1, 1, 1, 8);
    const proxy = new THREE.Mesh(this._obstacleProxyGeo);
    proxy.visible = false;
    proxy.name = 'TreeObstacleProxy';
    proxy.scale.set(radius / scale, height / scale, radius / scale);
    proxy.position.y = height / 2 / scale;
    treeInstance.add(proxy);
    this.obstacleMeshes.push(proxy);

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
    } else {
      // sub-árvore separada (Tecla K): mesma animação de vento, amostrada da tabela
      treeInstance.traverse((o) => {
        if (o.isMesh && o.userData.morphSource && o.morphTargetInfluences && o.morphTargetInfluences.length) {
          this._morphedMeshes.push({ mesh: o, src: o.userData.morphSource, phase: animOffset + x * 0.13 + z * 0.07 });
        }
      });
    }

    return editable;
  }

  // ===========================================================================
  // ANIMAÇÃO DE VENTO (morph targets do GLB) — tabela amostrada 1x do clipe original
  // ===========================================================================

  _buildMorphTable() {
    if (this._morphTable !== undefined) return this._morphTable;
    this._morphTable = null;
    const clip = this._animations[0];
    if (!clip || !this._fullModel) return null;
    const meshes = [];
    this._fullModel.traverse((o) => { if (o.isMesh && o.morphTargetInfluences && o.morphTargetInfluences.length) meshes.push(o); });
    if (!meshes.length) return null;
    const mixer = new THREE.AnimationMixer(this._fullModel);
    const action = mixer.clipAction(clip);
    action.play();
    const STEPS = 64;
    const table = new Map(meshes.map((m) => [m, new Float32Array(STEPS * m.morphTargetInfluences.length)]));
    for (let s = 0; s < STEPS; s++) {
      action.time = (s / STEPS) * clip.duration;
      mixer.update(0);
      for (const m of meshes) table.get(m).set(m.morphTargetInfluences, s * m.morphTargetInfluences.length);
    }
    action.stop();
    mixer.uncacheRoot(this._fullModel);
    for (const m of meshes) m.morphTargetInfluences.fill(0);
    this._morphTable = { steps: STEPS, duration: clip.duration || 1, table };
    return this._morphTable;
  }

  /** Pesos dos morphs do mesh-fonte `src` no instante t (s), interpolando a tabela. */
  _sampleMorph(src, t, out) {
    const mt = this._morphTable;
    const tab = mt && mt.table.get(src);
    if (!tab) { out.fill(0); return out; }
    const n = out.length;
    const u = ((((t % mt.duration) + mt.duration) % mt.duration) / mt.duration) * mt.steps;
    const i0 = Math.floor(u) % mt.steps, i1 = (i0 + 1) % mt.steps, f = u - Math.floor(u);
    for (let k = 0; k < n; k++) out[k] = tab[i0 * n + k] * (1 - f) + tab[i1 * n + k] * f;
    return out;
  }

  // ===========================================================================
  // ÁRVORES DA CIDADE — instanciadas (3 variantes do GLB), animadas e com cull por distância
  // ===========================================================================

  /** Planta as árvores da cidade (parques, margens, praças, jardins) com o modelo animado do projeto. */
  plantCityTrees(spots = []) {
    if (!this.ready) { this._pendingCitySpots = spots; return; }
    const templates = this._ensureSubTreeTemplates();
    if (!templates.length || this._city) return;
    this._buildMorphTable();
    const EXTRA = 40;
    const rng = (i) => { const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return s - Math.floor(s); };

    this._city = { variants: [], trees: [], dirty: true, timer: 0, viewer: new THREE.Vector3(), showAll: false };
    const perVariant = templates.map(() => 0);
    const plan = spots.map((s, i) => {
      const v = Math.floor(rng(i + 1) * templates.length) % templates.length;
      perVariant[v]++;
      return { s, v, i };
    });

    templates.forEach((tpl, v) => {
      const parts = [];
      tpl.template.traverse((o) => { if (o.isMesh) parts.push(o); });
      const capacity = perVariant[v] + EXTRA;
      const meshes = parts.map((p) => {
        const morphCount = (p.geometry.morphAttributes.position || []).length;
        let geo = p.geometry, material = p.material;
        if (morphCount && p.userData.morphSource && this._morphTable) {
          // vento por instância no shader (o Three 0.160 não tem morph por instância nativo)
          geo = p.geometry.clone();
          geo.setAttribute('aWindPhase', new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1));
          material = this._windMaterial(p.material, p.userData.morphSource, morphCount, v);
        }
        const m = new THREE.InstancedMesh(geo, material, capacity);
        // No Three 0.160 a InstancedMesh não cria morphTargetInfluences e o renderer quebra ao
        // ler esse array. Zeros: os pesos de verdade vêm do shader de vento (_windMaterial).
        if (morphCount && !m.morphTargetInfluences) {
          m.morphTargetInfluences = new Array(morphCount).fill(0);
          m.morphTargetDictionary = {};
        }
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        m.frustumCulled = false;
        m.castShadow = p.castShadow;
        m.receiveShadow = false;
        m.userData.cityTreeVariant = v;
        m.userData.morphSource = p.userData.morphSource || null;
        m.userData.morphCount = morphCount;
        m.count = 0;
        m.name = `CityTree_v${v + 1}`;
        this.scene.add(m);
        return m;
      });
      this._city.variants.push({ meshes, slots: [], capacity });
    });

    for (const { s, v, i } of plan) {
      const scale = this._baseScale * (s.small ? 0.7 + rng(i + 7) * 0.2 : 0.9 + rng(i + 7) * 0.35);
      this._addCityTree({ x: s.x, z: s.z, v, scale, rotY: rng(i + 3) * Math.PI * 2, phase: rng(i + 11) * 6.4 });
    }
    console.log(`[ForestManager] ${this._city.trees.length} árvores animadas plantadas na cidade.`);
  }

  _addCityTree({ x, z, v, scale, rotY, phase, customId = null, clonedFrom = null }) {
    const c = this._city;
    if (!c) return null;
    c.perVariant = c.perVariant || c.variants.map(() => 0);
    if (c.perVariant[v] + 1 > c.variants[v].capacity) {
      console.warn('[ForestManager] Capacidade de árvores da variante esgotada; clone ignorado.');
      return null;
    }
    c.perVariant[v]++;
    const height = this._targetHeight * (scale / this._baseScale);
    const radius = 0.35 * (scale / this._baseScale);
    const y = this.city ? (this.city.getSurfaceHeight ? this.city.getSurfaceHeight(x, z) : this.city.getTerrainHeight(x, z)) : 0;
    const body = this.physics && this.physics.addStaticCylinder
      ? this.physics.addStaticCylinder(radius, height, new THREE.Vector3(x, y + height / 2, z)) : null;
    const tree = new CityTreeEditable(this, { x, z, v, scale, rotY, phase, body, height, radius, customId });
    tree.clonedFrom = clonedFrom;
    c.trees.push(tree);
    this.editables.push(tree);
    this._editableById.set(tree.id, tree);
    c.dirty = true;
    return tree;
  }

  /** Reconstrói as instâncias visíveis (perto do observador) de cada variante. */
  _refreshCityInstances() {
    const c = this._city;
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const dist = this.cityTreeDrawDist ?? CITY_TREE_DRAW_DIST; // ajustado pelos modos gráficos
    const R2 = dist * dist;
    for (const variant of c.variants) variant.slots = [];
    for (const t of c.trees) {
      if (t.hidden || t._undoRemoved) continue;
      if (!c.showAll && (t.x - c.viewer.x) ** 2 + (t.z - c.viewer.z) ** 2 > R2) continue;
      c.variants[t.v].slots.push(t);
    }
    for (const variant of c.variants) {
      variant.slots.forEach((t, i) => {
        const y = this.city ? (this.city.getSurfaceHeight ? this.city.getSurfaceHeight(t.x, t.z) : this.city.getTerrainHeight(t.x, t.z)) : 0;
        p.set(t.x, y, t.z);
        q.setFromAxisAngle(up, t.baseRotY + t.rot);
        s.setScalar(t.baseScale * t.scale);
        m4.compose(p, q, s);
        for (const m of variant.meshes) m.setMatrixAt(i, m4);
      });
      for (const m of variant.meshes) {
        m.count = variant.slots.length;
        m.instanceMatrix.needsUpdate = true;
        const ph = m.geometry.attributes.aWindPhase;
        if (ph) {
          variant.slots.forEach((t, i) => { ph.array[i] = t.phase; });
          ph.needsUpdate = true;
        }
      }
    }
    c.dirty = false;
  }

  /**
   * Material das folhas instanciadas: os pesos dos morph targets vêm da tabela do clipe
   * "MorphBake" (uniform) amostrada em (tempo + fase da instância). Reaproveita os trechos
   * de morph do próprio Three.js, trocando só a origem dos pesos.
   */
  _windMaterial(srcMaterial, morphSource, morphCount, variant) {
    const STEPS = 48;
    const V = Math.ceil(morphCount / 4);
    const table = [];
    const w = new Array(morphCount).fill(0);
    const dur = this._morphTable.duration;
    for (let s = 0; s < STEPS; s++) {
      this._sampleMorph(morphSource, (s / STEPS) * dur, w);
      for (let c = 0; c < V; c++) table.push(new THREE.Vector4(w[c * 4] || 0, w[c * 4 + 1] || 0, w[c * 4 + 2] || 0, w[c * 4 + 3] || 0));
    }
    if (!this._windU) this._windU = { value: 0 };
    const mat = srcMaterial.clone();
    const uniforms = { uWindTime: this._windU, uWindDur: { value: dur }, uWind: { value: table } };
    mat.userData.windUniforms = uniforms;
    mat.customProgramCacheKey = () => `city_tree_wind_v1_${variant}_${morphCount}`;
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      const swap = (chunk) => THREE.ShaderChunk[chunk].replace(/morphTargetInfluences\[ i \]/g, 'cityMorphW[ i ]');
      const weights = `
        #ifdef USE_MORPHTARGETS
          float cityMorphW[ MORPHTARGETS_COUNT ];
          {
            float wt = mod(uWindTime + aWindPhase, uWindDur) / uWindDur * ${STEPS}.0;
            int i0 = int(floor(wt));
            int i1 = i0 + 1;
            if (i1 >= ${STEPS}) i1 = 0;
            float wf = fract(wt);
            for (int i = 0; i < MORPHTARGETS_COUNT; i++) {
              int c = i / 4;
              int comp = i - c * 4;
              cityMorphW[i] = mix(uWind[i0 * ${V} + c][comp], uWind[i1 * ${V} + c][comp], wf);
            }
          }
        #endif
      `;
      shader.vertexShader = `attribute float aWindPhase;\nuniform float uWindTime;\nuniform float uWindDur;\nuniform vec4 uWind[${STEPS * V}];\n`
        + shader.vertexShader
          .replace('void main() {', `void main() {\n${weights}`)
          .replace('#include <morphnormal_vertex>', swap('morphnormal_vertex'))
          .replace('#include <morphtarget_vertex>', swap('morphtarget_vertex'))
          .replace('#include <morphcolor_vertex>', swap('morphcolor_vertex'));
    };
    mat.needsUpdate = true;
    return mat;
  }

  _updateCityTrees(delta, viewerPos, showAll) {
    const c = this._city;
    if (!c) return;
    c.timer += delta;
    const moved = viewerPos && c.viewer.distanceToSquared(viewerPos) > 25 * 25;
    if (showAll !== c.showAll) { c.showAll = showAll; c.dirty = true; }
    if (this.cityTreeDrawDist !== c._lastDist) { c._lastDist = this.cityTreeDrawDist; c.dirty = true; }
    if (moved || c.dirty) {
      if (viewerPos) c.viewer.copy(viewerPos);
      this._refreshCityInstances();
    }
    if (!(delta > 0) || !this._morphTable) return;
    this._windTime = (this._windTime || 0) + delta;
    if (this._windU) this._windU.value = this._windTime; // o shader calcula o vento de cada árvore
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

        // Compacta: guarda só os vértices usados por esta sub-árvore e remapeia os índices
        // (antes cada sub-árvore carregava o buffer de vértices das 3 árvores inteiras).
        const srcPos = srcGeo.attributes.position;
        const srcNrm = srcGeo.attributes.normal || null;
        const srcUv = srcGeo.attributes.uv || null;
        const remap = new Int32Array(srcPos.count).fill(-1);
        let used = 0;
        for (let ti = 0; ti < triIndices.length; ti++) {
          const v = triIndices[ti];
          if (remap[v] === -1) remap[v] = used++;
        }

        const newPos = new Float32Array(used * 3);
        const newNrm = srcNrm ? new Float32Array(used * 3) : null;
        const newUv = srcUv ? new Float32Array(used * 2) : null;
        const tmpV = new THREE.Vector3();
        for (let v = 0; v < remap.length; v++) {
          const nv = remap[v];
          if (nv === -1) continue;
          tmpV.fromBufferAttribute(srcPos, v).applyMatrix4(mat);
          newPos[nv * 3] = tmpV.x - offsetX;
          newPos[nv * 3 + 1] = tmpV.y - offsetY;
          newPos[nv * 3 + 2] = tmpV.z - offsetZ;
          if (newNrm) {
            tmpV.fromBufferAttribute(srcNrm, v).applyMatrix3(normalMat).normalize();
            newNrm[nv * 3] = tmpV.x; newNrm[nv * 3 + 1] = tmpV.y; newNrm[nv * 3 + 2] = tmpV.z;
          }
          if (newUv) {
            newUv[nv * 2] = srcUv.getX(v);
            newUv[nv * 2 + 1] = srcUv.getY(v);
          }
        }
        const newIdx = used > 65535 ? new Uint32Array(triIndices.length) : new Uint16Array(triIndices.length);
        for (let ti = 0; ti < triIndices.length; ti++) newIdx[ti] = remap[triIndices[ti]];

        subGeo.setAttribute('position', new THREE.BufferAttribute(newPos, 3));
        if (newNrm) subGeo.setAttribute('normal', new THREE.BufferAttribute(newNrm, 3));
        if (newUv) subGeo.setAttribute('uv', new THREE.BufferAttribute(newUv, 2));
        subGeo.setIndex(new THREE.BufferAttribute(newIdx, 1));

        // Morph targets (animação de vento "MorphBake" do GLB): remapeados com os mesmos índices.
        const srcMorphs = srcGeo.morphAttributes || {};
        const relative = !!srcGeo.morphTargetsRelative;
        const linear = new THREE.Matrix3().setFromMatrix4(mat);
        const remapMorph = (list, isNormal) => list.map((attr) => {
          const out = new Float32Array(used * 3);
          for (let v = 0; v < remap.length; v++) {
            const nv = remap[v];
            if (nv === -1) continue;
            tmpV.fromBufferAttribute(attr, v);
            if (isNormal) tmpV.applyMatrix3(normalMat);
            else if (relative) tmpV.applyMatrix3(linear);
            else tmpV.applyMatrix4(mat).sub({ x: offsetX, y: offsetY, z: offsetZ });
            out[nv * 3] = tmpV.x; out[nv * 3 + 1] = tmpV.y; out[nv * 3 + 2] = tmpV.z;
          }
          return new THREE.BufferAttribute(out, 3);
        });
        if (srcMorphs.position && srcMorphs.position.length) {
          subGeo.morphAttributes.position = remapMorph(srcMorphs.position, false);
          if (srcMorphs.normal && srcMorphs.normal.length) subGeo.morphAttributes.normal = remapMorph(srcMorphs.normal, true);
          subGeo.morphTargetsRelative = relative;
        }
        subGeo.computeBoundingBox();
        subGeo.computeBoundingSphere();

        const subMesh = new THREE.Mesh(subGeo, srcMesh.material);
        subMesh.castShadow = srcMesh.castShadow;
        subMesh.receiveShadow = false;
        subMesh.userData.morphSource = srcMesh; // para amostrar a animação original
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
    if (sourceTree instanceof CityTreeEditable) {
      return this._addCityTree({
        x: targetX, z: targetZ, v: sourceTree.v, scale: sourceTree.baseScale * sourceTree.scale,
        rotY: sourceTree.baseRotY + sourceTree.rot, phase: sourceTree.phase + 1.7, customId: id, clonedFrom: sourceTree.id,
      });
    }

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

    // Trava anti-split duplicado: se as sub-árvores já existem (ex.: override do main.js + reaplicação),
    // não cria outras por cima.
    if (this._editableById.has(`${treeEditable.id}#sub1`)) {
      const existing = [1, 2, 3]
        .map((n) => this._editableById.get(`${treeEditable.id}#sub${n}`))
        .filter(Boolean);
      return { parts: existing, undo: null };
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

  getPickTargets() {
    // Árvores da cidade: só a parte sem morph (tronco) é usada no clique (barato e preciso o bastante)
    const instanced = [];
    if (this._city) {
      for (const v of this._city.variants) {
        const trunks = v.meshes.filter((m) => !m.userData.morphCount);
        instanced.push(...(trunks.length ? trunks : v.meshes));
      }
    }
    return { instanced, objects: this._treeRoots };
  }

  resolvePick(hit) {
    if (hit && hit.object && hit.object.userData.cityTreeVariant !== undefined && hit.instanceId != null && this._city) {
      return this._city.variants[hit.object.userData.cityTreeVariant].slots[hit.instanceId] || null;
    }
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

  /**
   * @param delta     segundos (0 = tempo congelado no editor)
   * @param viewerPos posição da câmera (cull por distância das árvores da cidade)
   * @param showAll   true no editor: desenha todas as árvores, sem cull
   */
  update(delta, viewerPos = null, showAll = false) {
    this.mixers.forEach((mixer) => mixer.update(delta));
    if (delta > 0 && this._morphTable && this._morphedMeshes.length) {
      this._windTime = (this._windTime || 0);
      for (const it of this._morphedMeshes) {
        this._sampleMorph(it.src, (this._windTime + delta) + it.phase, it.mesh.morphTargetInfluences);
      }
    }
    this._updateCityTrees(delta, viewerPos, showAll);
    if (!this._city && delta > 0) this._windTime = (this._windTime || 0) + delta;
  }
}