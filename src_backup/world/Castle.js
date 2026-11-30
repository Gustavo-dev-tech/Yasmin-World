import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const GATE_NAME_REGEX = /(gate|port[aã]o|portcullis|porta|door|entrada|entrance)/i;
const round3 = (v) => Math.round(v * 1000) / 1000;

export class Castle {
  constructor({
    scene,
    physics = null,
    modelUrls = ['./assets/models/city/castle.glb', './assets/models/castle.glb'],
    position = new THREE.Vector3(0, -0.35, -65),
    rotationYDeg = 0,
    footprint = 64,
    islandSafeHalf = 100,
  }) {
    this.scene = scene;
    this.physics = physics;
    this.modelUrls = modelUrls;
    this.islandSafeHalf = islandSafeHalf;

    this.group = new THREE.Group();
    this.group.name = 'Castle';
    scene.add(this.group);

    // pivot recebe o modelo já centralizado em X/Z e assentado com a base em y = 0 (local)
    this.pivot = new THREE.Group();
    this.group.add(this.pivot);

    this.model = null;
    this.ready = false;
    this.usedUrl = null;
    this.baseSize = new THREE.Vector3(60, 14, 50); // tamanho da base marrom (escala 1)
    this.modelHeight = 14;

    this.bodies = [];
    this._debugMeshes = [];
    this._listeners = [];
    this._physicsQueued = false;
    this._lastScale = 1;
    this._debugMat = new THREE.LineBasicMaterial({ color: 0x00ff88, depthTest: false });

    this.params = {
      posX: position.x,
      posY: position.y,            // "afundar a base": -0.35 = base cravada 35 cm no solo
      posZ: position.z,
      scale: 1,
      rotationYDeg,
      autoFit: true,
      footprint,                   // maior dimensão horizontal alvo (m) quando autoFit

      // Portão (metros, referencial local do castelo, já na escala atual)
      gateOffsetX: 0,
      gateFaceZ: 21.5,             // z da face do portão (+Z = frente)
      gateSillHeight: 3.55,        // altura da soleira ACIMA da base do modelo
      gateWidth: 4.2,
      ledge: 3.5,                  // largura do patamar da base marrom à frente do muro

      collidersEnabled: true,
      wallThickness: 1.8,
      wallHeight: 14,
      foundationEnabled: true,
      foundationDepth: 3.0,
      showGateMarker: true,        // desligue depois de calibrar
      showColliders: false,
    };

    this.info = { sillWorldY: '—', footprint: '—', island: '—', source: '—' };

    this.foundation = this._createFoundation();
    scene.add(this.foundation);

    this.gateMarker = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ color: 0x00ffff, transparent: true, opacity: 0.35, depthTest: false })
    );
    this.gateMarker.renderOrder = 10;
    scene.add(this.gateMarker);

    this._applyTransform();
    this.readyPromise = this._load();
  }

  // ------------------------------------------------------------
  // API pública
  // ------------------------------------------------------------
  onChange(fn) {
    this._listeners.push(fn);
  }

  getYaw() {
    return THREE.MathUtils.degToRad(this.params.rotationYDeg);
  }

  getFootprint() {
    const s = this.params.scale;
    return { W: this.baseSize.x * s, D: this.baseSize.z * s, H: this.modelHeight * s };
  }

  // Ponto central da face do portão. y = altura da soleira NO MUNDO.
  getGateWorldPosition(target = new THREE.Vector3()) {
    const p = this.params;
    target.set(p.gateOffsetX, 0, p.gateFaceZ).applyAxisAngle(Y_AXIS, this.getYaw());
    target.x += p.posX;
    target.z += p.posZ;
    target.y = p.posY + p.gateSillHeight;
    return target;
  }

  // Direção "para fora" do portão (a escada desce nesse sentido).
  getGateForward(target = new THREE.Vector3()) {
    return target.set(0, 0, 1).applyAxisAngle(Y_AXIS, this.getYaw());
  }

  // Distância entre a face do portão e a borda frontal da base marrom.
  getLedgeToFront() {
    const { D } = this.getFootprint();
    return Math.max(0, D / 2 - this.params.gateFaceZ);
  }

  setScale(newScale) {
    const p = this.params;
    const ratio = newScale / this._lastScale;
    p.scale = newScale;
    // Os parâmetros do portão pertencem ao modelo: escalam junto.
    p.gateOffsetX *= ratio;
    p.gateFaceZ *= ratio;
    p.gateSillHeight *= ratio;
    p.gateWidth *= ratio;
    p.ledge *= ratio;
    this._lastScale = newScale;
    this._onChanged();
  }

  refit() {
    const m = Math.max(this.baseSize.x, this.baseSize.z);
    if (m > 0.001) this.setScale(round3(THREE.MathUtils.clamp(this.params.footprint / m, 0.05, 20)));
  }

  clampToIsland() {
    const p = this.params;
    const { W, D } = this.getFootprint();
    const yaw = this.getYaw();
    const hx = Math.abs(Math.cos(yaw)) * W / 2 + Math.abs(Math.sin(yaw)) * D / 2;
    const hz = Math.abs(Math.sin(yaw)) * W / 2 + Math.abs(Math.cos(yaw)) * D / 2;
    const lim = this.islandSafeHalf;
    p.posX = THREE.MathUtils.clamp(p.posX, -Math.max(0, lim - hx), Math.max(0, lim - hx));
    p.posZ = THREE.MathUtils.clamp(p.posZ, -Math.max(0, lim - hz), Math.max(0, lim - hz));
    this._onChanged();
  }

  requestPhysicsRebuild() {
    if (this._physicsQueued) return;
    this._physicsQueued = true;
    requestAnimationFrame(() => {
      this._physicsQueued = false;
      this._rebuildPhysics();
    });
  }

  getPreset() {
    const p = this.params;
    return {
      posX: round3(p.posX), posY: round3(p.posY), posZ: round3(p.posZ),
      scale: round3(p.scale), rotationYDeg: round3(p.rotationYDeg),
      gateOffsetX: round3(p.gateOffsetX), gateFaceZ: round3(p.gateFaceZ),
      gateSillHeight: round3(p.gateSillHeight), gateWidth: round3(p.gateWidth),
      ledge: round3(p.ledge), wallThickness: round3(p.wallThickness), wallHeight: round3(p.wallHeight),
      foundationDepth: round3(p.foundationDepth),
    };
  }

  exportPreset() {
    console.log('📋 Preset Castelo:', JSON.stringify(this.getPreset(), null, 2));
  }

  // ------------------------------------------------------------
  // Carregamento e medição do modelo
  // ------------------------------------------------------------
  async _load() {
    const loader = new GLTFLoader();
    let gltf = null;

    for (const url of this.modelUrls) {
      try {
        gltf = await loader.loadAsync(url);
        this.usedUrl = url;
        break;
      } catch (err) {
        console.warn(`[Castle] Não foi possível carregar "${url}".`, err?.message ?? err);
      }
    }

    let model;
    if (gltf) {
      model = gltf.scene;
    } else {
      console.error('[Castle] Nenhum castle.glb encontrado — usando castelo provisório procedural.');
      model = this._buildPlaceholder();
      this.usedUrl = '(provisório procedural)';
    }

    model.traverse((c) => {
      if (c.isMesh) {
        c.castShadow = true;
        c.receiveShadow = true;
      }
    });
    model.position.set(0, 0, 0);
    model.rotation.set(0, 0, 0);
    model.scale.set(1, 1, 1);
    model.updateMatrixWorld(true);

    const measure = this._measureModel(model);
    const { base, overall, plinthDetected, plinthHeight } = measure;
    const baseCenter = base.getCenter(new THREE.Vector3());
    const baseSize = base.getSize(new THREE.Vector3());

    this.baseSize.copy(baseSize);
    this.modelHeight = overall.max.y - base.min.y;

    // Centraliza X/Z na base e crava o fundo da base em y = 0 (local do pivot)
    model.position.set(-baseCenter.x, -base.min.y, -baseCenter.z);
    this.pivot.add(model);
    this.model = model;

    const p = this.params;
    if (p.autoFit) {
      const m = Math.max(baseSize.x, baseSize.z);
      p.scale = round3(THREE.MathUtils.clamp(p.footprint / Math.max(m, 0.001), 0.05, 20));
    }
    this._lastScale = p.scale;
    const s = p.scale;

    // Valores padrão do portão (podem ser sobrescritos pela detecção por nome)
    p.gateOffsetX = 0;
    p.gateFaceZ = (baseSize.z * s) / 2 - p.ledge;
    p.gateSillHeight = plinthDetected ? plinthHeight * s : 3.2 - p.posY;

    const gate = this._detectGate(model, baseCenter, base.min.y, s, baseSize);
    if (gate) {
      p.gateOffsetX = gate.offsetX;
      p.gateFaceZ = gate.faceZ;
      if (gate.sill > 0.3 && gate.sill < 10) p.gateSillHeight = gate.sill;
      p.gateWidth = THREE.MathUtils.clamp(gate.width, 2, 10);
      p.ledge = THREE.MathUtils.clamp((baseSize.z * s) / 2 - gate.faceZ, 0.5, 12);
      console.info(`[Castle] Portão detectado pelo nó "${gate.name}".`);
    } else if (plinthDetected) {
      console.info('[Castle] Base detectada por malha; portão NÃO detectado por nome — calibre pela pasta 🚪.');
    } else {
      console.info('[Castle] Base/portão não detectados automaticamente — calibre pela pasta 🚪.');
    }

    this.ready = true;
    this._applyTransform();
    this.requestPhysicsRebuild();
    this._emitChange();
    console.info(
      `[Castle] Pronto. Fonte: ${this.usedUrl} | escala ${p.scale} | base ${baseSize.x.toFixed(1)}×${baseSize.z.toFixed(1)} (esc. 1)`
    );
  }

  // A "base" é a união das malhas com pegada horizontal >= 50% da maior: ignora detalhes soltos
  // (bandeiras, restos de geometria) que não devem definir onde o castelo encosta no chão.
  _measureModel(model) {
    const meshes = [];
    model.traverse((c) => {
      if (!c.isMesh) return;
      const box = new THREE.Box3().setFromObject(c);
      if (box.isEmpty()) return;
      const size = box.getSize(new THREE.Vector3());
      meshes.push({ box, area: size.x * size.z });
    });

    const overall = new THREE.Box3().setFromObject(model);
    if (meshes.length === 0) return { base: overall.clone(), overall, plinthDetected: false, plinthHeight: 0 };

    const maxArea = Math.max(...meshes.map((m) => m.area));
    const big = meshes.filter((m) => m.area >= maxArea * 0.5);
    const base = new THREE.Box3();
    big.forEach((m) => base.union(m.box));

    const baseTop = Math.max(...big.map((m) => m.box.max.y));
    const plinthHeight = baseTop - base.min.y;
    const totalHeight = overall.max.y - overall.min.y;
    const plinthDetected = plinthHeight > 0.2 && plinthHeight < totalHeight * 0.45;

    return { base, overall, plinthDetected, plinthHeight };
  }

  _detectGate(model, baseCenter, baseBottom, s, baseSize) {
    const candidates = [];
    model.traverse((node) => {
      if (!node.name || !GATE_NAME_REGEX.test(node.name)) return;
      const box = new THREE.Box3().setFromObject(node);
      if (box.isEmpty()) return;
      candidates.push({ name: node.name, box, size: box.getSize(new THREE.Vector3()) });
    });

    if (candidates.length === 0) return null;

    console.table(
      candidates.map((c) => ({
        nome: c.name,
        largura: +c.size.x.toFixed(2),
        altura: +c.size.y.toFixed(2),
        profundidade: +c.size.z.toFixed(2),
      }))
    );

    const valid = candidates.filter((c) => c.size.x > baseSize.x * 0.02 && c.size.x < baseSize.x * 0.4);
    if (valid.length === 0) return null;
    valid.sort((a, b) => b.size.x * b.size.y - a.size.x * a.size.y);
    const pick = valid[0];

    const center = pick.box.getCenter(new THREE.Vector3());
    return {
      name: pick.name,
      offsetX: (center.x - baseCenter.x) * s,
      faceZ: (pick.box.max.z - baseCenter.z) * s,
      sill: (pick.box.min.y - baseBottom) * s,
      width: pick.size.x * s,
    };
  }

  _buildPlaceholder() {
    const g = new THREE.Group();
    const brown = new THREE.MeshStandardMaterial({ color: 0x4a3323, roughness: 1 });
    const stone = new THREE.MeshStandardMaterial({ color: 0x6a6d70, roughness: 0.9 });

    const plinth = new THREE.Mesh(new THREE.BoxGeometry(60, 3.2, 50), brown);
    plinth.position.set(0, 1.6, 0);
    g.add(plinth);

    [[0, 22, 52, 1.6], [0, -22, 52, 1.6], [-26, 0, 1.6, 44], [26, 0, 1.6, 44]].forEach(([x, z, w, d]) => {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(w, 9, d), stone);
      wall.position.set(x, 3.2 + 4.5, z);
      g.add(wall);
    });

    const keep = new THREE.Mesh(new THREE.BoxGeometry(16, 16, 16), stone);
    keep.position.set(0, 3.2 + 8, -6);
    g.add(keep);
    return g;
  }

  // ------------------------------------------------------------
  // Transformação, fundação e marcador
  // ------------------------------------------------------------
  _createFoundation() {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: 0x3f2a1b, roughness: 1.0, metalness: 0.0 })
    );
    mesh.name = 'CastleFoundation';
    mesh.receiveShadow = true;
    mesh.visible = false;
    return mesh;
  }

  _applyTransform() {
    const p = this.params;
    const yaw = this.getYaw();

    this.group.position.set(p.posX, p.posY, p.posZ);
    this.group.rotation.y = yaw;
    this.group.scale.setScalar(p.scale);

    // Fundação: caixa marrom enterrada sob a base. Preenche qualquer vão entre a base e o solo.
    const { W, D } = this.getFootprint();
    const topLocal = Math.min(p.gateSillHeight * 0.6, 1.5);
    const totalH = p.foundationDepth + topLocal;
    this.foundation.visible = p.foundationEnabled && this.ready;
    this.foundation.scale.set(W * 0.985, totalH, D * 0.985);
    this.foundation.position.set(p.posX, p.posY + topLocal - totalH / 2, p.posZ);
    this.foundation.rotation.y = yaw;

    // Marcador do portão (ajuda de calibração)
    const gate = this.getGateWorldPosition();
    this.gateMarker.visible = p.showGateMarker && this.ready;
    this.gateMarker.position.set(gate.x, gate.y + 1.5, gate.z);
    this.gateMarker.scale.set(p.gateWidth, 3, 0.25);
    this.gateMarker.rotation.y = yaw;

    this._refreshInfo();
  }

  _refreshInfo() {
    const p = this.params;
    const { W, D } = this.getFootprint();
    const yaw = this.getYaw();
    const hx = Math.abs(Math.cos(yaw)) * W / 2 + Math.abs(Math.sin(yaw)) * D / 2;
    const hz = Math.abs(Math.sin(yaw)) * W / 2 + Math.abs(Math.cos(yaw)) * D / 2;
    const inside =
      Math.abs(p.posX) + hx <= this.islandSafeHalf && Math.abs(p.posZ) + hz <= this.islandSafeHalf;

    this.info.sillWorldY = `${(p.posY + p.gateSillHeight).toFixed(2)} m`;
    this.info.footprint = `${W.toFixed(1)} × ${D.toFixed(1)} m`;
    this.info.island = inside ? '✅ dentro da grama' : '⚠️ invade praia/mar';
    this.info.source = this.usedUrl ?? '(carregando…)';
  }

  _onChanged() {
    this._applyTransform();
    this.requestPhysicsRebuild();
    this._emitChange();
  }

  _emitChange() {
    this._listeners.forEach((fn) => fn(this));
  }

  // ------------------------------------------------------------
  // Física (cannon-es): talude sólido + anel de muralhas com vão no portão
  // ------------------------------------------------------------
  _clearPhysics() {
    if (this.physics) this.bodies.forEach((b) => this.physics.world.removeBody(b));
    this.bodies.length = 0;
    this._debugMeshes.forEach((m) => {
      this.scene.remove(m);
      m.geometry.dispose();
    });
    this._debugMeshes.length = 0;
  }

  _addDebugBox(sx, sy, sz, pos, yaw) {
    const box = new THREE.BoxGeometry(sx, sy, sz);
    const line = new THREE.LineSegments(new THREE.EdgesGeometry(box), this._debugMat);
    box.dispose();
    line.position.copy(pos);
    line.rotation.y = yaw;
    line.visible = this.params.showColliders;
    line.renderOrder = 11;
    this.scene.add(line);
    this._debugMeshes.push(line);
  }

  _rebuildPhysics() {
    this._clearPhysics();
    const p = this.params;
    if (!this.physics || !this.ready || !p.collidersEnabled) return;

    const { W, D } = this.getFootprint();
    const yaw = this.getYaw();
    const plinthTop = p.posY + p.gateSillHeight;
    const center = new THREE.Vector3(p.posX, 0, p.posZ);

    const addBox = (lx, cy, lz, sx, sy, sz) => {
      if (sx < 0.05 || sy < 0.05 || sz < 0.05) return;
      const pos = new THREE.Vector3(lx, 0, lz).applyAxisAngle(Y_AXIS, yaw).add(center);
      pos.y = cy;
      const body = this.physics.addStaticBox({ x: sx, y: sy, z: sz }, pos, yaw);
      this.bodies.push(body);
      this._addDebugBox(sx, sy, sz, pos, yaw);
    };

    // Talude/base: massa sólida do subsolo até o topo do patamar (jogador pode andar em cima)
    addBox(0, (plinthTop - 3) / 2, 0, W, plinthTop + 3, D);

    // Anel de muralhas (faces EXTERNAS alinhadas ao limite; vão = portão)
    const t = p.wallThickness;
    const wh = p.wallHeight;
    const hxOuter = W / 2 - p.ledge;
    if (hxOuter <= 1) return;

    const zFront = p.gateFaceZ;
    const zBack = -(D / 2 - p.ledge);
    const lenZ = zFront - zBack;
    if (lenZ <= 1) return;

    const cy = plinthTop + wh / 2;
    const cz = (zFront + zBack) / 2;

    addBox(-(hxOuter - t / 2), cy, cz, t, wh, lenZ); // esquerda
    addBox(hxOuter - t / 2, cy, cz, t, wh, lenZ);    // direita
    addBox(0, cy, zBack + t / 2, hxOuter * 2, wh, t); // fundo

    // Frente: duas metades com o vão do portão no meio
    const gL = p.gateOffsetX - p.gateWidth / 2;
    const gR = p.gateOffsetX + p.gateWidth / 2;
    const zf = zFront - t / 2;
    if (gL - -hxOuter > 0.2) addBox((-hxOuter + gL) / 2, cy, zf, gL + hxOuter, wh, t);
    if (hxOuter - gR > 0.2) addBox((gR + hxOuter) / 2, cy, zf, hxOuter - gR, wh, t);
  }

  // ------------------------------------------------------------
  // lil-gui (mesmo padrão do GroundSystem.attachGUI)
  // ------------------------------------------------------------
  attachGUI(parent) {
    const p = this.params;
    const f = parent.addFolder('🏯 Castelo (modelo)');
    const tf = () => this._onChanged();

    f.add(p, 'posX', -100, 100, 0.1).name('posX').listen().onChange(tf);
    f.add(p, 'posY', -6, 3, 0.05).name('posY (afundar base no solo)').onChange(tf);
    f.add(p, 'posZ', -100, 100, 0.1).name('posZ').listen().onChange(tf);
    f.add(p, 'scale', 0.1, 6, 0.005).name('Escala').listen().onChange((v) => this.setScale(v));
    f.add(p, 'rotationYDeg', -180, 180, 0.5).name('Rotação Y (°)').onChange(tf);
    f.add(p, 'footprint', 20, 200, 1).name('Tamanho-alvo (autoFit)');
    f.add({ refit: () => this.refit() }, 'refit').name('📐 Ajustar escala ao tamanho-alvo');
    f.add({ clamp: () => this.clampToIsland() }, 'clamp').name('🏝️ Manter dentro da ilha');

    const g = f.addFolder('🚪 Portão (calibração)');
    g.add(p, 'showGateMarker').name('Mostrar marcador ciano').onChange(tf);
    g.add(p, 'gateOffsetX', -50, 50, 0.05).name('Portão X (lateral)').listen().onChange(tf);
    g.add(p, 'gateFaceZ', -80, 80, 0.05).name('Portão Z (face)').listen().onChange(tf);
    g.add(p, 'gateSillHeight', 0.5, 12, 0.05).name('Soleira (acima da base do modelo)').listen().onChange(tf);
    g.add(p, 'gateWidth', 2, 12, 0.1).name('Largura do vão').listen().onChange(tf);
    g.add(p, 'ledge', 0, 14, 0.1).name('Patamar da base (largura)').listen().onChange(tf);
    g.add(this.info, 'sillWorldY').name('Soleira (Y no mundo)').listen().disable();
    g.add(this.info, 'footprint').name('Área da base').listen().disable();
    g.add(this.info, 'island').name('Posição na ilha').listen().disable();
    g.add(this.info, 'source').name('Modelo carregado').listen().disable();

    const ph = f.addFolder('🧱 Física & Fundação');
    ph.add(p, 'collidersEnabled').name('Colisão do castelo').onChange(tf);
    ph.add(p, 'wallThickness', 0.5, 4, 0.1).name('Espessura das muralhas').onChange(tf);
    ph.add(p, 'wallHeight', 4, 30, 0.5).name('Altura das muralhas').onChange(tf);
    ph.add(p, 'foundationEnabled').name('Fundação enterrada').onChange(tf);
    ph.add(p, 'foundationDepth', 0.5, 8, 0.1).name('Profundidade da fundação').onChange(tf);
    ph.add(p, 'showColliders').name('Mostrar colisores (verde)').onChange((v) => {
      this._debugMeshes.forEach((m) => (m.visible = v));
    });

    f.add({ exportar: () => this.exportPreset() }, 'exportar').name('📋 Exportar Preset Castelo');
    return f;
  }
}