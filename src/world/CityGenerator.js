import * as THREE from 'three';
import * as CANNON from 'cannon-es';

/**
 * Biblioteca GLSL compartilhada (hash / value-noise / fbm) injetada em todos os
 * materiais procedurais desta classe.
 */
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

/**
 * CityGenerator
 * =============================================================================
 * Gerador procedural da Ilha de Nova Dracônia ('Império de Cinzas e Fogo').
 *
 * REGRA DE OURO DESTA VERSÃO — EDIÇÃO EM TEMPO REAL 100% NÃO-DESTRUTIVA
 * ---------------------------------------------------------------------
 * Tudo (geometrias, materiais, InstancedMesh, corpos Cannon) é criado UMA
 * ÚNICA VEZ em `_constructWorld()` / `_buildPhysics()`. Depois disso o
 * lil-gui (ou `setParameters()`) só atualiza DADOS dentro dos objetos que já
 * existem:
 *
 *   baseHeight / plazaRadius / roadOffset
 *     ├─ ground:   atributo `position` (Y) do groundMesh  + normais + bounds
 *     ├─ asfalto:  buffers `position` dos ribbons (curva Catmull-Rom reavaliada)
 *     ├─ prédios, calçadas, meios-fios, postes, clutter:  `instanceMatrix`
 *     ├─ neons, armazéns, píer, oceano:  `.position` / `.scale` dos Mesh
 *     ├─ proxies de colisão:  `.position` dos Mesh invisíveis
 *     └─ física:  `.position` dos CANNON.Body já existentes (nunca recriados)
 *
 * NUNCA são chamados: geometry.dispose(), material.dispose(), group.remove(),
 * nem recriados InstancedMesh/BufferGeometry/CANNON.Body após o construtor.
 * Os buffers mantêm exatamente o mesmo tamanho (só `needsUpdate = true`), então
 * o WebGL jamais precisa realocar/destruir nada com o frame em andamento.
 * As mudanças da GUI são apenas marcadas (`_dirty`) e aplicadas no início de
 * `update()`, ou seja, num ponto bem definido do frame, antes do render.
 *
 * OUTRAS GARANTIAS MANTIDAS
 *  - `this.groundMesh` é um Mesh independente, filho direto da cena (raycast).
 *  - Piso físico = UMA CANNON.Box plana gigante (sem Trimesh/Heightfield).
 *  - Asfalto com polygonOffset(-4) + renderOrder = 1 (anti z-fighting).
 *  - Todo visual da cidade vive em `this.group` (agora adicionado à cena pelo
 *    próprio construtor — antes ninguém fazia `scene.add(city.group)`, e por
 *    isso prédios, calçadas, neons e asfalto "sumiam").
 *
 * Uso (main.js — nenhuma mudança necessária):
 *   const city = new CityGenerator({
 *     scene, physicsWorld: physics.world, physicsMaterial: physics.defaultMaterial,
 *     worldSize: 900, baseHeight: 0, debugGUI: true,
 *   });
 *   // loop: city.update(delta);
 *   // programático: city.setParameters({ baseHeight: 2, plazaRadius: 150, roadOffset: 0.15 });
 * =============================================================================
 */
export class CityGenerator {
  constructor({
    scene,
    physicsWorld = null,
    physicsMaterial = null,
    worldSize = 900,
    groundSegments = 180,
    baseHeight = 0,
    plazaRadius = 130,
    roadOffset = 0.3, // > topo da calçada (0.22): o asfalto flutua visivelmente acima dela
    debugGUI = false,
  } = {}) {
    this.scene = scene;
    this.physicsWorld = physicsWorld;
    this.physicsMaterial = physicsMaterial;
    this.worldSize = worldSize;
    this.groundSegments = groundSegments;

    // ---- Parâmetros editáveis em tempo real (GUI) ----
    this.baseHeight = baseHeight;   // "botão mestre": nível Y da cidade
    this.plazaRadius = plazaRadius; // raio do platô plano da Praça Central
    this.roadOffset = roadOffset;   // elevação do asfalto sobre o terreno (anti z-fighting)
    this.roadOffsetBoost = 1;       // multiplicador de teste (GUI: "Offset x10") para enxergar a mudança

    this.group = new THREE.Group();
    this.group.name = 'NovaDraconiaCity';

    this.groundMesh = null; // filho direto da cena (fora de this.group)
    this.oceanMesh = null;

    /** Proxies Box invisíveis (inclui this.groundMesh) — para inspeção/raycast externos. */
    this.collisionMeshes = [];
    this._physicsBodies = []; // corpos Cannon criados no construtor (nunca recriados)
    this._proxyBodyPairs = []; // { mesh, body } — para mover o body quando o proxy move
    this._floorBody = null;

    // ---- Registros que permitem re-posicionar tudo sem recriar nada ----
    this._instRecords = [];   // transformações de instâncias (InstancedMesh)
    this._objRecords = [];    // Mesh avulsos ancorados no terreno
    this._pierParts = [];
    this._pierDeckProxy = null;
    this._roadCurves = [];

    // Uniforms compartilhados por referência (alterar .value atualiza o shader vivo)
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

    // Temporários reutilizados (zero alocação no loop)
    this._dummy = new THREE.Object3D();
    this._tmpMat = new THREE.Matrix4();
    this._tmpPos = new THREE.Vector3();
    this._tmpQuat = new THREE.Quaternion();
    this._tmpScale = new THREE.Vector3();
    this._tmpColor = new THREE.Color();

    this._constructWorld();
    if (this.scene) {
      this.scene.add(this.group);       // CORREÇÃO: sem isto nada de this.group era renderizado
      if (this.groundMesh) this.scene.add(this.groundMesh);
    }
    this._buildPhysics();

    if (debugGUI) this._initDebugGUI();
  }

  // ===========================================================================
  // CONSTRUÇÃO (executa uma única vez)
  // ===========================================================================

  _constructWorld() {
    if (this._built) return;
    this._built = true;

    this._buildGround();
    this._buildOcean();

    const crossRoad = this._buildRoadRibbon(
      [[-this.worldSize * 0.42, 0], [-40, 0], [40, 0], [this.worldSize * 0.42, 0]], 16
    );
    const northRoad = this._buildRoadRibbon(
      [[0, 40], [30, 70], [65, 105], [95, 142], [92, 182]], 14
    );
    const southRoad = this._buildRoadRibbon(
      [[0, -40], [-18, -95], [8, -165], [-12, -235], [6, -300]], 14
    );

    this._roadCurves = [crossRoad, northRoad, southRoad];
    this._roadCurves.forEach((r) => this.group.add(r.mesh));

    this._buildPlazaBlocksAndBuildings();
    this._buildStreetLamps(this._roadCurves);
    this._buildPier();
    this._buildWarehouses();
    this._buildUrbanClutter(this._roadCurves);
  }

  // ===========================================================================
  // EDIÇÃO EM TEMPO REAL — API PÚBLICA (não-destrutiva)
  // ===========================================================================

  /**
   * Altera parâmetros da cidade. A aplicação é adiada para o início do próximo
   * `update()` (vários sliders no mesmo frame viram UMA única atualização).
   */
  setParameters({ baseHeight, plazaRadius, roadOffset, roadOffsetBoost } = {}) {
    if (baseHeight !== undefined) this.baseHeight = baseHeight;
    if (plazaRadius !== undefined) this.plazaRadius = Math.max(20, plazaRadius);
    if (roadOffset !== undefined) this.roadOffset = roadOffset;
    if (roadOffsetBoost !== undefined) this.roadOffsetBoost = roadOffsetBoost;
    this._dirty = true;
  }

  /**
   * Compatibilidade: antes destruía e recriava tudo. Agora é só um alias
   * NÃO-destrutivo que reaplica os parâmetros sobre os objetos existentes.
   * (`worldSize` não é mais alterável em tempo real — exigiria novos buffers.)
   */
  rebuild(overrides = {}) {
    this.setParameters(overrides);
    this._applyParameters();
  }

  /** Reaplica TODOS os parâmetros sobre os recursos já existentes. */
  _applyParameters() {
    this._dirty = false;

    // 1) Shader do chão (blend da praça / costa / sul seguem plazaRadius)
    this._groundUniforms.uPlazaRadius.value = this.plazaRadius;

    // 2) Malha do chão: apenas atributo Y existente + normais + bounds
    this._writeGroundHeights();

    // 3) Asfalto: reavalia CatmullRom e reescreve os buffers existentes
    for (const road of this._roadCurves) this._writeRoadRibbon(road);

    // 4) Instâncias (prédios, calçadas, postes, clutter...) e Mesh avulsos
    this._applyInstanceTransforms();
    this._applyObjectTransforms();
    this._updatePier();
    if (this.oceanMesh) this.oceanMesh.position.y = this.baseHeight - 0.4;

    // 5) Proxies de colisão e corpos Cannon (só .position)
    this._syncInstancedProxies();
    this._syncPhysics();
  }

  // ===========================================================================
  // RELEVO
  // ===========================================================================

  _cheapNoise(x, z) {
    return (
      Math.sin(x * 0.013 + z * 0.027) * 0.5 +
      Math.sin(x * 0.034 - z * 0.011) * 0.3 +
      Math.sin((x + z) * 0.021) * 0.2
    );
  }

  /**
   * Altura do terreno em (x,z). A Praça Central é SEMPRE perfeitamente plana
   * em `this.baseHeight` (piso físico infalível + raycast confiável). Fora
   * dela, desce suavemente rumo à costa/cais (leste) e fica irregular rumo à
   * Rota da Fortaleza (sul) — tudo relativo a `this.baseHeight`.
   */
  getTerrainHeight(x, z) {
    const base = this.baseHeight;
    const plazaRadius = this.plazaRadius;

    const distCenter = Math.hypot(x, z);
    const plazaBlend = 1 - THREE.MathUtils.smoothstep(distCenter, plazaRadius * 0.6, plazaRadius);

    const coastZ = 85 + x * 0.22; // geografia da costa — não depende de baseHeight
    const coastBlend = THREE.MathUtils.smoothstep(z, coastZ - 10, coastZ + 40);

    const southFactor = THREE.MathUtils.smoothstep(-z, plazaRadius * 0.5, 420);
    const edgeNoise = this._cheapNoise(x, z) * 16 * southFactor;

    let h = base;
    h = THREE.MathUtils.lerp(h, base - 4.0, coastBlend);
    h += edgeNoise;
    h = THREE.MathUtils.lerp(h, base, plazaBlend);

    return h;
  }

  _randomRange(min, max) {
    return min + Math.random() * (max - min);
  }

  // ===========================================================================
  // REGISTROS DE TRANSFORMAÇÃO (a espinha dorsal da edição não-destrutiva)
  // ===========================================================================

  /**
   * Registra a transformação de UMA instância e já a escreve na matriz.
   * Y final = getTerrainHeight(ax, az) + rel  → recalculável a qualquer momento.
   */
  _place(mesh, i, { x, z, ax = x, az = z, rel, ry = 0, sx = 1, sy = 1, sz = 1 }) {
    const rec = { mesh, i, x, z, ax, az, rel, ry, sx, sy, sz };
    this._instRecords.push(rec);
    this._writeRecord(rec);
  }

  _writeRecord(r) {
    const d = this._dummy;
    d.position.set(r.x, this.getTerrainHeight(r.ax, r.az) + r.rel, r.z);
    d.rotation.set(0, r.ry, 0);
    d.scale.set(r.sx, r.sy, r.sz);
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
      // Bounds do InstancedMesh (r153+) — evita culling/raycast com esfera velha.
      if (typeof m.computeBoundingSphere === 'function') m.computeBoundingSphere();
    }
  }

  /** Mesh avulsos ancorados ao terreno (neons, armazéns...). */
  _trackObject(obj, ax, az, rel) {
    this._objRecords.push({ obj, ax, az, rel });
  }

  _applyObjectTransforms() {
    for (const r of this._objRecords) {
      r.obj.position.y = this.getTerrainHeight(r.ax, r.az) + r.rel;
    }
  }

  // ===========================================================================
  // FÍSICA (Cannon-es) — criada uma vez; depois só se move .position
  // ===========================================================================

  /**
   * Piso infalível: UMA caixa plana cobrindo o mundo inteiro em `baseHeight`
   * mais um Box por proxy simplificado (prédios, píer, caixotes, barricadas).
   */
  _buildPhysics() {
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

    for (const mesh of this.collisionMeshes) {
      if (mesh === this.groundMesh) continue; // coberto pela caixa-piso acima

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
    }
  }

  /** Move (sem recriar) o piso e todos os corpos estáticos para as novas posições. */
  _syncPhysics() {
    if (!this.physicsWorld) return;

    if (this._floorBody) {
      this._floorBody.position.y = this.baseHeight - this._floorHalfY;
      this._floorBody.aabbNeedsUpdate = true;
    }
    for (const { mesh, body } of this._proxyBodyPairs) {
      body.position.set(mesh.position.x, mesh.position.y, mesh.position.z);
      body.aabbNeedsUpdate = true;
    }
  }

  /** Reposiciona os proxies "instanciados" a partir das matrizes já atualizadas. */
  _syncInstancedProxies() {
    const m = this._tmpMat, pos = this._tmpPos, quat = this._tmpQuat, scale = this._tmpScale;
    for (const proxy of this.collisionMeshes) {
      const src = proxy.userData && proxy.userData.src;
      if (!src) continue;
      src.mesh.getMatrixAt(src.i, m);
      m.decompose(pos, quat, scale);
      proxy.position.copy(pos);
    }
  }

  // ===========================================================================
  // GUI DE DEBUG (lil-gui — opcional, carregada dinamicamente)
  // ===========================================================================

  async _initDebugGUI() {
    try {
      const mod = await import('lil-gui');
      const GUI = mod.default || mod.GUI;
      this._gui = new GUI({ title: 'Nova Dracônia — Cidade' });

      // O lil-gui nasce em top-right, o MESMO canto do menu "Mundo, Oceano & Castelo (G)".
      // Como esta GUI é criada depois (import assíncrono), ela ficava POR CIMA da outra
      // e escondia o menu do mundo. Movemos esta para o canto superior esquerdo.
      const el = this._gui.domElement;
      el.style.right = 'auto';
      el.style.left = '15px';

      const state = {
        baseHeight: this.baseHeight,
        plazaRadius: this.plazaRadius,
        roadOffset: this.roadOffset,
        roadBoost10x: this.roadOffsetBoost > 1,
      };

      // onChange (ao vivo) apenas MARCA os parâmetros; o update() aplica no frame.
      this._gui.add(state, 'baseHeight', -20, 20, 0.5).name('Altura base (Y)')
        .onChange((v) => this.setParameters({ baseHeight: v }));
      this._gui.add(state, 'plazaRadius', 60, 220, 1).name('Raio da praça')
        .onChange((v) => this.setParameters({ plazaRadius: v }));
      this._gui.add(state, 'roadOffset', 0.02, 1.0, 0.01).name('Offset do asfalto (Y)')
        .onChange((v) => this.setParameters({ roadOffset: v }));
      this._gui.add(state, 'roadBoost10x').name('Offset do asfalto x10 (teste)')
        .onChange((on) => this.setParameters({ roadOffsetBoost: on ? 10 : 1 }));
    } catch (err) {
      console.warn('[CityGenerator] lil-gui não disponível — debugGUI ignorado.', err);
    }
  }

  // ===========================================================================
  // INFRAESTRUTURA DE SHADER PROCEDURAL (onBeforeCompile)
  // ===========================================================================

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

  // ===========================================================================
  // MATERIAIS PROCEDURAIS "HERO"
  // ===========================================================================

  _groundMaterial() {
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1.0, metalness: 0.0 });
    this._attachCityShader(material, {
      // Uniforms COMPARTILHADOS por referência: mudar uPlazaRadius.value na GUI
      // atualiza o shader já compilado, sem recompilar nem recriar o material.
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

  _roadMaterial() {
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1.0, metalness: 0.0 });

    // Anti z-fighting: polygonOffset no rasterizador (+ offset geométrico em Y
    // via `roadOffset`) e renderOrder = 1 no mesh.
    material.polygonOffset = true;
    material.polygonOffsetFactor = -4;
    material.polygonOffsetUnits = -4;

    this._attachCityShader(material, {
      uniforms: { uTime: { value: 0 } },
      sharedDeclGLSL: 'uniform float uTime;\nvarying vec2 vCityUv;',
      cacheKey: 'city_road_v2',
      vertexExtra: `vCityUv = uv;`,
      fragmentColorExtra: `
        float grainA = cityFbm(vCityWorldPos.xz * 3.2);
        float grainB = cityFbm(vCityWorldPos.xz * 9.5 + vec2(53.7, -21.3));
        float grain = grainA * 0.6 + grainB * 0.4;
        vec3 asphalt = vec3(0.078, 0.075, 0.070) * mix(0.94, 1.06, grain);
        float speckle = cityHash12(floor(vCityWorldPos.xz * 45.0));
        asphalt += (speckle - 0.5) * 0.018;

        float yellowA = 1.0 - smoothstep(0.010, 0.018, abs(vCityUv.x - 0.47));
        float yellowB = 1.0 - smoothstep(0.010, 0.018, abs(vCityUv.x - 0.53));
        float centerDoubleYellow = max(yellowA, yellowB);

        float dash = step(0.5, fract(vCityUv.y / 6.0));
        float laneLeft  = (1.0 - smoothstep(0.008, 0.016, abs(vCityUv.x - 0.25))) * dash;
        float laneRight = (1.0 - smoothstep(0.008, 0.016, abs(vCityUv.x - 0.75))) * dash;
        float dashedLaneLines = max(laneLeft, laneRight);

        float edgeDist = min(vCityUv.x, 1.0 - vCityUv.x);
        float dustMask = 1.0 - smoothstep(0.0, 0.09, edgeDist);
        vec3 dustColor = vec3(0.20, 0.18, 0.14);

        vec3 roadColor = mix(asphalt, dustColor, dustMask * 0.55);
        roadColor = mix(roadColor, vec3(0.95, 0.78, 0.14), centerDoubleYellow);
        roadColor = mix(roadColor, vec3(0.88, 0.87, 0.82), dashedLaneLines);

        diffuseColor.rgb = roadColor;
      `,
      fragmentRoughnessExtra: `
        float puddle = smoothstep(0.5, 0.78, cityFbm(vCityWorldPos.xz * 0.12 + vec2(uTime * 0.015, 0.0)));
        roughnessFactor = mix(roughnessFactor, 0.12, puddle);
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

  // ===========================================================================
  // CHÃO E OCEANO
  // ===========================================================================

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

  /**
   * Reescreve APENAS o atributo Y do buffer já existente (X/Z são fixos), as
   * normais e as bounds. O buffer nunca é recriado nem muda de tamanho.
   */
  _writeGroundHeights() {
    const geo = this.groundMesh.geometry;
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, this.getTerrainHeight(pos.getX(i), pos.getZ(i)));
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals(); // reescreve o atributo 'normal' existente
    geo.attributes.normal.needsUpdate = true;
    geo.computeBoundingSphere(); // culling/raycast corretos após mover vértices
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

  // ===========================================================================
  // ESTRADAS
  // ===========================================================================

  /**
   * Cria o ribbon UMA vez, com buffers de tamanho fixo (divisions+1 amostras).
   * A geometria é (re)preenchida por `_writeRoadRibbon`, que também é usada em
   * tempo real — sem nunca alocar buffers novos.
   */
  _buildRoadRibbon(waypointsXZ, width) {
    const controlPoints = waypointsXZ.map(([x, z]) => new THREE.Vector3(x, 0, z));
    const curve = new THREE.CatmullRomCurve3(controlPoints, false, 'catmullrom', 0.5);

    const divisions = Math.max(waypointsXZ.length * 14, 48);
    const samples = divisions + 1; // getPoints(n) devolve n+1 pontos

    const positions = new Float32Array(samples * 2 * 3);
    const uvs = new Float32Array(samples * 2 * 2);
    const indices = [];
    for (let i = 0; i < samples - 1; i++) {
      const a = i * 2, b = i * 2 + 1, c = (i + 1) * 2, d = (i + 1) * 2 + 1;
      // Winding anti-horário visto de CIMA (+Y) => normais para cima. A ordem antiga
      // (a, c, b, b, c, d) gerava faces voltadas p/ BAIXO e o FrontSide as descartava.
      indices.push(a, b, c, b, d, c);
    }

    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    // 'normal' é criado aqui (1ª vez) por computeVertexNormals e depois só reescrito.
    geo.computeVertexNormals();
    geo.attributes.normal.setUsage(THREE.DynamicDrawUsage);

    const mesh = new THREE.Mesh(geo, this._roadMaterial());
    mesh.receiveShadow = true;
    mesh.renderOrder = 1; // desenhado depois do chão (renderOrder 0 por padrão)
    mesh.name = 'Road';

    const road = { mesh, curve, points: null, width, divisions };
    this._writeRoadRibbon(road);
    return road;
  }

  /** Reavalia a curva Catmull-Rom e reescreve position/uv/normal do ribbon existente. */
  _writeRoadRibbon(road) {
    const { curve, width, divisions, mesh } = road;
    const geo = mesh.geometry;

    curve.updateArcLengths(); // garante consistência caso os control points mudem
    const points = curve.getPoints(divisions);
    road.points = points; // lamps/clutter usam `points` (mesma contagem sempre)

    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    const up = this._tmpUp || (this._tmpUp = new THREE.Vector3(0, 1, 0));
    const tangent = new THREE.Vector3();
    const side = new THREE.Vector3();

    const lift = this.roadOffset * this.roadOffsetBoost; // elevação efetiva do asfalto

    let arcLength = 0;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (i > 0) arcLength += p.distanceTo(points[i - 1]);

      const t = i / (points.length - 1);
      curve.getTangentAt(Math.min(Math.max(t, 0.0001), 0.9999), tangent).normalize();
      side.crossVectors(up, tangent).normalize();

      const y = this.getTerrainHeight(p.x, p.z) + lift;
      const lx = p.x + side.x * (width / 2), lz = p.z + side.z * (width / 2);
      const rx = p.x - side.x * (width / 2), rz = p.z - side.z * (width / 2);

      pos.setXYZ(i * 2, lx, y, lz);
      pos.setXYZ(i * 2 + 1, rx, y, rz);
      uv.setXY(i * 2, 0, arcLength);
      uv.setXY(i * 2 + 1, 1, arcLength);
    }

    pos.needsUpdate = true;
    uv.needsUpdate = true;
    geo.computeVertexNormals();
    geo.attributes.normal.needsUpdate = true;
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
  }

  // ===========================================================================
  // PRAÇA — quarteirões, prédios, AC, marquises
  // ===========================================================================

  _buildPlazaBlocksAndBuildings() {
    const cell = 46;
    const half = 2;
    const MAX_CONCRETE = 260;
    const MAX_GLASS = 140;
    const MAX_AC = 400;
    const MAX_MARQUEE = 80;

    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const concreteMesh = new THREE.InstancedMesh(boxGeo, this._concreteBuildingMaterial(), MAX_CONCRETE);
    const glassMesh = new THREE.InstancedMesh(boxGeo, this._glassBuildingMaterial(), MAX_GLASS);
    const sidewalkMesh = new THREE.InstancedMesh(boxGeo, this._sidewalkMaterial(), (half * 2 + 1) * (half * 2 + 1));
    const curbMesh = new THREE.InstancedMesh(boxGeo, this._curbMaterial(), (half * 2 + 1) * (half * 2 + 1) * 4);
    const acGeo = new THREE.BoxGeometry(1, 1, 1);
    const acMesh = new THREE.InstancedMesh(acGeo, this._acUnitMaterial(), MAX_AC);
    const marqueeGeo = this._buildMarqueeGeometry();
    const marqueeMesh = new THREE.InstancedMesh(marqueeGeo, this._marqueeMaterial(), MAX_MARQUEE);

    for (const m of [concreteMesh, glassMesh, sidewalkMesh, curbMesh, acMesh, marqueeMesh]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    }

    const color = new THREE.Color();
    let concreteIdx = 0, glassIdx = 0, sidewalkIdx = 0, curbIdx = 0, acIdx = 0, marqueeIdx = 0;

    for (let gx = -half; gx <= half; gx++) {
      for (let gz = -half; gz <= half; gz++) {
        if (gx === 0 || gz === 0) continue;

        const cx = gx * cell;
        const cz = gz * cell;
        const blockSize = cell * 0.92;
        const curbH = 0.22, curbT = 0.5, halfBlock = blockSize / 2;

        // Calçada
        this._place(sidewalkMesh, sidewalkIdx++, {
          x: cx, z: cz, rel: 0.12, sx: blockSize, sy: 0.2, sz: blockSize,
        });

        // Meios-fios (4 lados)
        const curbRel = 0.12 + curbH / 2;
        this._place(curbMesh, curbIdx++, { x: cx, z: cz - halfBlock + curbT / 2, ax: cx, az: cz, rel: curbRel, sx: blockSize, sy: curbH, sz: curbT });
        this._place(curbMesh, curbIdx++, { x: cx, z: cz + halfBlock - curbT / 2, ax: cx, az: cz, rel: curbRel, sx: blockSize, sy: curbH, sz: curbT });
        this._place(curbMesh, curbIdx++, { x: cx + halfBlock - curbT / 2, z: cz, ax: cx, az: cz, rel: curbRel, sx: curbT, sy: curbH, sz: blockSize });
        this._place(curbMesh, curbIdx++, { x: cx - halfBlock + curbT / 2, z: cz, ax: cx, az: cz, rel: curbRel, sx: curbT, sy: curbH, sz: blockSize });

        const isGlass = Math.random() < 0.38;
        const height = this._randomRange(22, 78);
        const footprint = cell * 0.5 + this._randomRange(-3, 5);
        const px = cx + this._randomRange(-4, 4);
        const pz = cz + this._randomRange(-4, 4);
        const rotY = this._randomRange(-0.05, 0.05);

        const bRec = { x: px, z: pz, ax: cx, az: cz, rel: height / 2, ry: rotY, sx: footprint, sy: height, sz: footprint };
        if (isGlass) {
          color.setHSL(0.58, 0.25, this._randomRange(0.12, 0.22));
          this._place(glassMesh, glassIdx, bRec);
          glassMesh.setColorAt(glassIdx, color);
          glassIdx++;
        } else {
          color.setHSL(0.08, 0.05, this._randomRange(0.16, 0.26));
          this._place(concreteMesh, concreteIdx, bRec);
          concreteMesh.setColorAt(concreteIdx, color);
          concreteIdx++;
        }

        const acCount = 1 + Math.floor(Math.random() * 3);
        for (let a = 0; a < acCount && acIdx < MAX_AC; a++) {
          const ox = this._randomRange(-footprint * 0.3, footprint * 0.3);
          const oz = this._randomRange(-footprint * 0.3, footprint * 0.3);
          const acSize = this._randomRange(1.4, 2.4);
          this._place(acMesh, acIdx++, {
            x: px + ox, z: pz + oz, ax: cx, az: cz, rel: height + acSize * 0.4,
            ry: Math.random() * Math.PI, sx: acSize, sy: acSize * 0.7, sz: acSize,
          });
        }

        if (Math.random() < 0.4 && marqueeIdx < MAX_MARQUEE) {
          const faceAngle = Math.atan2(-pz, -px);
          this._place(marqueeMesh, marqueeIdx++, {
            x: px - Math.cos(faceAngle) * footprint * 0.5,
            z: pz - Math.sin(faceAngle) * footprint * 0.5,
            ax: cx, az: cz, rel: 3.4,
            ry: faceAngle + Math.PI / 2, sx: 1, sy: 1, sz: this._randomRange(3.5, 6),
          });
        }

        if (Math.random() < 0.55) this._addBaseNeon(px, pz, cx, cz, footprint);
      }
    }

    const skylineCount = 130;
    for (let i = 0; i < skylineCount && (concreteIdx < MAX_CONCRETE || glassIdx < MAX_GLASS); i++) {
      const angle = Math.random() * Math.PI * 2;
      const radius = this._randomRange(150, 400);
      const px = Math.cos(angle) * radius;
      const pz = Math.sin(angle) * radius;
      const groundY = this.getTerrainHeight(px, pz);
      if (groundY < this.baseHeight - 2.0) continue; // não planta prédio na água

      const isGlass = Math.random() < 0.3;
      const height = this._randomRange(18, 95);
      const footprint = this._randomRange(14, 26);
      const rec = { x: px, z: pz, rel: height / 2, ry: this._randomRange(0, Math.PI), sx: footprint, sy: height, sz: footprint };

      if (isGlass && glassIdx < MAX_GLASS) {
        color.setHSL(0.58, 0.2, this._randomRange(0.1, 0.18));
        this._place(glassMesh, glassIdx, rec);
        glassMesh.setColorAt(glassIdx, color);
        glassIdx++;
      } else if (concreteIdx < MAX_CONCRETE) {
        color.setHSL(0.07, 0.04, this._randomRange(0.13, 0.22));
        this._place(concreteMesh, concreteIdx, rec);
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
    this.buildingConcreteMesh = concreteMesh;
    this.buildingGlassMesh = glassMesh;

    this._pushInstancedBoxProxies(concreteMesh, concreteIdx, 'BuildingCollisionProxy');
    this._pushInstancedBoxProxies(glassMesh, glassIdx, 'BuildingCollisionProxy');
  }

  /** Cria proxies Box invisíveis ligados (userData.src) às suas instâncias de origem. */
  _pushInstancedBoxProxies(instancedMesh, count, name) {
    const m = this._tmpMat, pos = this._tmpPos, quat = this._tmpQuat, scale = this._tmpScale;

    for (let i = 0; i < count; i++) {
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

  _addBaseNeon(x, z, ax, az, footprint) {
    const isOrange = Math.random() < 0.5;
    const hex = isOrange ? 0xff5522 : 0xff2222;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), this._neonMaterial(hex));

    mesh.position.set(x, this.getTerrainHeight(ax, az) + 1.3, z);
    mesh.scale.set(footprint * 0.9, 0.5, footprint * 0.9 + 0.3);
    mesh.name = 'BaseNeon';
    this.group.add(mesh);
    this._trackObject(mesh, ax, az, 1.3);

    this._neonLights.push({
      mesh,
      baseIntensity: this._randomRange(1.0, 1.8),
      phase: Math.random() * Math.PI * 2,
      defective: Math.random() < 0.4,
    });
  }

  // ===========================================================================
  // POSTES
  // ===========================================================================

  _buildStreetLamps(roadCurves) {
    const MAX_LAMPS = 220;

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
    }

    const up = new THREE.Vector3(0, 1, 0);
    const color = new THREE.Color();
    let idx = 0;

    for (const { curve, points, width } of roadCurves) {
      for (let i = 4; i < points.length - 4 && idx < MAX_LAMPS; i += 7) {
        const p = points[i];
        const t = i / (points.length - 1);
        const tangent = curve.getTangentAt(t).normalize();
        const side = new THREE.Vector3().crossVectors(up, tangent).normalize();

        const base = new THREE.Vector3(p.x, 0, p.z).addScaledVector(side, width / 2 + 2.2);
        const facing = Math.atan2(tangent.x, tangent.z);

        // Âncora = pé do poste; cada peça só difere no `rel` (altura relativa)
        const common = { x: base.x, z: base.z };
        this._place(lampBaseMesh, idx, { ...common, rel: 0.25, ry: facing });
        this._place(this.lampPostMesh, idx, { ...common, rel: 3, ry: facing });
        this._place(lampArmMesh, idx, { ...common, rel: 5.9, ry: facing + Math.PI / 2 });
        this._place(this.lampLightMesh, idx, { ...common, rel: 6.1, ry: 0 });

        color.set(0xffb066);
        this.lampLightMesh.setColorAt(idx, color);
        this._lampBaseColors.push(color.clone());
        this._lampDefective.push(Math.random() < 0.15);

        idx++;
      }
    }

    this.lampPostMesh.count = idx;
    lampBaseMesh.count = idx;
    lampArmMesh.count = idx;
    this.lampLightMesh.count = idx;
    if (this.lampLightMesh.instanceColor) this.lampLightMesh.instanceColor.needsUpdate = true;

    this.group.add(this.lampPostMesh, lampBaseMesh, lampArmMesh, this.lampLightMesh);
  }

  // ===========================================================================
  // CAIS
  // ===========================================================================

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

  /** Reposiciona tábuas/pilares/proxy do píer (só position/scale dos Mesh existentes). */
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

    for (const s of spots) {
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
      this._trackObject(mesh, s.x, s.z, s.h / 2);
      this.collisionMeshes.push(mesh);
    }
  }

  // ===========================================================================
  // CLUTTER URBANO
  // ===========================================================================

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

  _buildUrbanClutter(roadCurves) {
    const MAX_TRASH = 140;
    const MAX_CRATE = 90;
    const MAX_BARRICADE = 70;

    const trashGeo = new THREE.CylinderGeometry(0.4, 0.35, 0.9, 10);
    const crateGeo = new THREE.BoxGeometry(1, 1, 1);
    const barricadeGeo = this._buildBarricadeGeometry();

    const trashMesh = new THREE.InstancedMesh(trashGeo, this._trashCanMaterial(), MAX_TRASH);
    const crateMesh = new THREE.InstancedMesh(crateGeo, this._crateMaterial(), MAX_CRATE);
    const barricadeMesh = new THREE.InstancedMesh(barricadeGeo, this._barricadeMaterial(), MAX_BARRICADE);
    for (const m of [trashMesh, crateMesh, barricadeMesh]) m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const color = new THREE.Color();
    const up = new THREE.Vector3(0, 1, 0);
    let trashIdx = 0, crateIdx = 0, barricadeIdx = 0;

    for (const { curve, points, width } of roadCurves) {
      for (let i = 6; i < points.length - 6; i += 11) {
        const p = points[i];
        const t = i / (points.length - 1);
        const tangent = curve.getTangentAt(t).normalize();
        const side = new THREE.Vector3().crossVectors(up, tangent).normalize();

        const spot = new THREE.Vector3(p.x, 0, p.z).addScaledVector(side, -(width / 2 + this._randomRange(1.5, 4)));

        const roll = Math.random();
        if (roll < 0.45 && trashIdx < MAX_TRASH) {
          this._place(trashMesh, trashIdx, { x: spot.x, z: spot.z, rel: 0.45, ry: Math.random() * Math.PI * 2 });
          color.setHSL(0.3, 0.1, this._randomRange(0.18, 0.3));
          trashMesh.setColorAt(trashIdx, color);
          trashIdx++;
        } else if (roll < 0.75 && crateIdx < MAX_CRATE) {
          const s = this._randomRange(1.1, 1.8);
          this._place(crateMesh, crateIdx, { x: spot.x, z: spot.z, rel: s / 2, ry: Math.random() * Math.PI * 2, sx: s, sy: s, sz: s });
          color.setHSL(0.08, 0.35, this._randomRange(0.22, 0.34));
          crateMesh.setColorAt(crateIdx, color);
          crateIdx++;
        } else if (barricadeIdx < MAX_BARRICADE) {
          this._place(barricadeMesh, barricadeIdx, {
            x: spot.x, z: spot.z, rel: 0.45,
            ry: Math.atan2(tangent.x, tangent.z) + (Math.random() < 0.5 ? 0 : Math.PI / 2),
          });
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

    this._pushInstancedBoxProxies(crateMesh, crateIdx, 'CrateCollisionProxy');
    this._pushInstancedBoxProxies(barricadeMesh, barricadeIdx, 'BarricadeCollisionProxy');
  }

  // ===========================================================================
  // UPDATE
  // ===========================================================================

  update(delta) {
    // Aplica edições pendentes da GUI num ponto bem definido do frame (pré-render).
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