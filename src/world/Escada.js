import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const round3 = (v) => Math.round(v * 1000) / 1000;

/* ============================================================
   GLSL da pedra (injetado no MeshStandardMaterial via onBeforeCompile).
   Usa a posição/normal LOCAIS da escada (todas as geometrias têm a
   translação "assada"): blocos alinhados às faces e contínuos entre peças.
   Local y == altura sobre a grama (y = 0), o que dá musgo/sujeira na base.
============================================================ */
const STONE_PARS = /* glsl */ `
  varying vec3 vLPos;
  varying vec3 vLNrm;
  uniform float uWetness;
  uniform float uMoss;
  uniform float uWear;
  uniform float uBump;
  uniform vec3 uStoneA;
  uniform vec3 uStoneB;
  uniform vec3 uMortar;
  uniform vec3 uMossColor;

  float sHash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float sNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = sHash(i);
    float b = sHash(i + vec2(1.0, 0.0));
    float c = sHash(i + vec2(0.0, 1.0));
    float d = sHash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float sFbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * sNoise(p);
      p *= 2.03;
      a *= 0.5;
    }
    return v;
  }

  // Projeção por eixo dominante da normal local
  vec2 stoneUV(vec3 p, vec3 n) {
    vec3 an = abs(n);
    if (an.y >= an.x && an.y >= an.z) return p.xz;
    if (an.x >= an.z) return vec2(p.z, p.y);
    return vec2(p.x, p.y);
  }

  // Aparelho de pedra em fiadas alternadas (running bond)
  void stoneBlocks(vec2 uv, out float blockHash, out float d, out float h) {
    float rowH = 0.30;
    float row = floor(uv.y / rowH);
    float len = 0.60 + 0.30 * sHash(vec2(row, 3.7));
    float shift = sHash(vec2(row, 9.1)) * 3.0;
    float x = uv.x / len + shift;
    float col = floor(x);
    vec2 f = vec2(fract(x), fract(uv.y / rowH));
    blockHash = sHash(vec2(col, row));
    float dx = min(f.x, 1.0 - f.x) * len;
    float dy = min(f.y, 1.0 - f.y) * rowH;
    d = min(dx, dy);
    float plateau = smoothstep(0.0, 0.07, d);
    h = plateau * (0.020 + 0.012 * sHash(vec2(col, row) + 2.3))
      + sFbm(uv * 11.0) * 0.006 * plateau;
  }

  // Bump por derivadas de tela (Mikkelsen), em espaço de vista
  vec3 stoneBump(vec3 pos, vec3 N, float h) {
    vec3 sx = dFdx(pos);
    vec3 sy = dFdy(pos);
    float dhx = dFdx(h);
    float dhy = dFdy(h);
    vec3 r1 = cross(sy, N);
    vec3 r2 = cross(N, sx);
    float det = dot(sx, r1);
    vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
    return normalize(abs(det) * N - grad);
  }
`;

const STONE_COLOR = /* glsl */ `
  vec3 sN = normalize(vLNrm);
  vec2 sUV = stoneUV(vLPos, sN);
  float sBlock;
  float sEdgeD;
  float sH;
  stoneBlocks(sUV, sBlock, sEdgeD, sH);
  float sMortar = 1.0 - smoothstep(0.008, 0.032, sEdgeD);

  vec3 sStone = mix(uStoneB, uStoneA, sBlock);
  sStone *= 0.80 + 0.40 * sFbm(sUV * 3.0 + sBlock * 17.0);

  // desgaste nas quinas dos blocos
  float sChip = (1.0 - smoothstep(0.03, 0.10, sEdgeD)) * (1.0 - sMortar);
  sStone += vec3(0.07) * sChip * uWear;

  // sujeira perto do chão
  sStone *= 1.0 - 0.45 * smoothstep(1.4, 0.0, vLPos.y);

  // musgo: mais forte na base e nas faces superiores
  float sMossN = sFbm(sUV * 2.1 + vec2(11.0, 5.0));
  float sLow = 1.0 - clamp(vLPos.y / 1.5, 0.0, 1.0);
  float sMossMask = smoothstep(0.42, 0.72, sMossN + sLow * 0.5 - 0.12);
  sMossMask *= uMoss * mix(0.65, 1.0, step(0.5, sN.y));
  vec3 sMossCol = mix(vec3(0.07, 0.14, 0.05), uMossColor, sFbm(sUV * 9.0));
  sStone = mix(sStone, sMossCol, sMossMask);

  vec3 sMortarCol = uMortar * (0.7 + 0.5 * sNoise(sUV * 24.0));
  vec3 sCol = mix(sStone, sMortarCol, sMortar);
  sCol *= mix(1.0, 0.55, uWetness);
  diffuseColor.rgb = sCol;
`;

const STONE_ROUGH = /* glsl */ `
  float sTop = step(0.5, sN.y);
  roughnessFactor = mix(0.93, 0.62, uWetness);
  roughnessFactor = mix(roughnessFactor, 0.32, uWetness * sTop * (1.0 - sMortar));
  roughnessFactor = mix(roughnessFactor, 0.97, sMortar);
  roughnessFactor = mix(roughnessFactor, 0.88, sMossMask);
`;

const STONE_NORMAL = /* glsl */ `
  normal = stoneBump(-vViewPosition, normal, sH * uBump);
`;

/* ============================================================
   GLSL das chamas (planos cruzados, aditivo)
============================================================ */
const FLAME_VERT = /* glsl */ `
  attribute float aSeed;
  varying vec2 vUv;
  varying float vSeed;
  void main() {
    vUv = uv;
    vSeed = aSeed;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FLAME_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying float vSeed;

  float fHash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float fNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(fHash(i), fHash(i + vec2(1.0, 0.0)), f.x),
      mix(fHash(i + vec2(0.0, 1.0)), fHash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  void main() {
    float h = vUv.y;
    float t = uTime + vSeed * 10.0;
    float sway = (fNoise(vec2(h * 3.0, t * 1.6)) - 0.5) * 0.35 * h;
    float x = vUv.x - 0.5 + sway;
    float width = mix(0.36, 0.02, pow(h, 0.7));
    float body = 1.0 - smoothstep(width * 0.55, width, abs(x));
    float tip = 1.0 - smoothstep(0.70, 1.0, h + (fNoise(vec2(vUv.x * 5.0, t * 3.0)) - 0.5) * 0.25);
    float base = smoothstep(0.0, 0.10, h);
    float flame = body * tip * base;
    flame *= 0.75 + 0.5 * fNoise(vec2(vUv.x * 4.0 + t * 0.5, h * 5.0 - t * 4.0));

    vec3 hot = vec3(1.0, 0.92, 0.55);
    vec3 mid = vec3(1.0, 0.45, 0.08);
    vec3 cool = vec3(0.75, 0.12, 0.02);
    vec3 col = mix(hot, mid, smoothstep(0.0, 0.45, h));
    col = mix(col, cool, smoothstep(0.45, 1.0, h));

    gl_FragColor = vec4(col * 1.6, flame);
    #include <colorspace_fragment>
  }
`;

export class Escada {
  constructor({ scene, physics, castle = null }) {
    this.scene = scene;
    this.physics = physics;
    this.castle = castle;

    this.group = new THREE.Group();
    this.group.name = 'Escada';
    scene.add(this.group);

    this.origin = new THREE.Vector3();
    this.yaw = 0;
    this.effectiveHeight = 3.2;
    this.effectiveOffsetZ = 0;

    this.bodies = [];
    this._debugMeshes = [];
    this._rebuildQueued = false;
    this._debugMat = new THREE.LineBasicMaterial({ color: 0xffaa00, depthTest: false });

    this.params = {
      alignToPlinthEdge: true,   // rampa começa exatamente na borda da base marrom
      offsetX: 0,                // deslocamento lateral em relação ao centro do portão
      offsetZ: 0,                // distância portão → início do patamar (manual)
      rotationYDeg: 0,
      width: 6.5,
      autoHeight: true,          // altura = soleira do portão
      totalHeight: 3.2,
      totalRun: 10.5,            // comprimento horizontal da rampa
      stepsCount: 18,
      landingLength: 3.5,
      wallHeight: 1.15,
      wallThickness: 0.6,
      pillarSize: 0.9,
      pillarHeight: 1.7,

      stoneColorA: '#5a5d60',
      stoneColorB: '#3e4042',
      mortarColor: '#1c1d1f',
      mossAmount: 0.7,
      wearAmount: 1.0,
      bumpStrength: 1.0,

      carpetEnabled: true,
      carpetWidth: 2.2,
      carpetColor: '#6e1414',

      braziers: true,
      fireLights: true,
      fireIntensity: 26,

      physicsEnabled: true,
      showColliders: false,
    };

    this.stoneUniforms = {
      uWetness: { value: 0 },
      uMoss: { value: this.params.mossAmount },
      uWear: { value: this.params.wearAmount },
      uBump: { value: this.params.bumpStrength },
      uStoneA: { value: new THREE.Color(this.params.stoneColorA) },
      uStoneB: { value: new THREE.Color(this.params.stoneColorB) },
      uMortar: { value: new THREE.Color(this.params.mortarColor) },
      uMossColor: { value: new THREE.Color('#2f4a1c') },
    };
    this.flameUniforms = { uTime: { value: 0 } };

    this.stoneMaterial = this._createStoneMaterial();
    this.woodMaterial = new THREE.MeshStandardMaterial({ color: 0x4b2f1c, roughness: 0.92, metalness: 0.0 });
    this.ironMaterial = new THREE.MeshStandardMaterial({
      color: 0x2b2c2f, roughness: 0.55, metalness: 0.45, side: THREE.DoubleSide,
    });
    this.coalMaterial = new THREE.MeshBasicMaterial({ color: 0xff5a14 });
    this.carpetMaterial = new THREE.MeshStandardMaterial({
      roughness: 0.95, metalness: 0.0, side: THREE.DoubleSide,
    });
    this.carpetTexture = null;
    this._refreshCarpetTexture();
    this.flameMaterial = new THREE.ShaderMaterial({
      uniforms: this.flameUniforms,
      vertexShader: FLAME_VERT,
      fragmentShader: FLAME_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      fog: false,
    });

    // Somente 2 PointLights (portão). Criadas UMA vez: mudar a contagem de luzes
    // força recompilação de todos os materiais da cena (travada).
    this.fireLights = [0, 1].map(() => {
      const l = new THREE.PointLight(0xff8a3c, 0, 22, 2);
      scene.add(l);
      return l;
    });
    this._lightAnchors = [new THREE.Vector3(), new THREE.Vector3()];

    if (castle) {
      this.group.visible = castle.ready;
      castle.onChange(() => this.requestRebuild());
      castle.readyPromise.then(() => {
        this.group.visible = true;
        this.rebuild();
      });
    } else {
      this.rebuild();
    }
  }

  // ------------------------------------------------------------
  // Materiais
  // ------------------------------------------------------------
  _createStoneMaterial() {
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0.0 });
    const uniforms = this.stoneUniforms;

    mat.onBeforeCompile = (shader) => {
      Object.keys(uniforms).forEach((k) => (shader.uniforms[k] = uniforms[k]));

      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vLPos;\nvarying vec3 vLNrm;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLPos = position;\nvLNrm = normal;');

      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + STONE_PARS)
        .replace('#include <color_fragment>', '#include <color_fragment>\n' + STONE_COLOR)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + STONE_ROUGH)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + STONE_NORMAL);
    };
    mat.customProgramCacheKey = () => 'escada-stone-v1';
    return mat;
  }

  _refreshCarpetTexture() {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 256;
    const ctx = c.getContext('2d');

    ctx.fillStyle = this.params.carpetColor;
    ctx.fillRect(0, 0, 128, 256);

    const grad = ctx.createRadialGradient(64, 128, 10, 64, 128, 140);
    grad.addColorStop(0, 'rgba(255,255,255,0.10)');
    grad.addColorStop(1, 'rgba(0,0,0,0.25)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 256);

    for (let i = 0; i < 3500; i++) {
      const a = Math.random() * 0.22;
      ctx.fillStyle = Math.random() > 0.5 ? `rgba(0,0,0,${a})` : `rgba(255,220,200,${a * 0.5})`;
      ctx.fillRect(Math.random() * 128, Math.random() * 256, 1 + Math.random() * 2, 1);
    }

    ctx.fillStyle = '#b8923a';
    ctx.fillRect(7, 0, 3, 256);
    ctx.fillRect(118, 0, 3, 256);
    ctx.fillStyle = '#2a0a0a';
    ctx.fillRect(12, 0, 2, 256);
    ctx.fillRect(114, 0, 2, 256);

    ctx.strokeStyle = 'rgba(184,146,58,0.55)';
    ctx.lineWidth = 2;
    for (let y = 32; y < 256; y += 64) {
      ctx.beginPath();
      ctx.moveTo(64, y - 22);
      ctx.lineTo(86, y);
      ctx.lineTo(64, y + 22);
      ctx.lineTo(42, y);
      ctx.closePath();
      ctx.stroke();
    }

    if (this.carpetTexture) this.carpetTexture.dispose();
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    this.carpetTexture = tex;
    this.carpetMaterial.map = tex;
    this.carpetMaterial.needsUpdate = true;
  }

  // ------------------------------------------------------------
  // Reconstrução
  // ------------------------------------------------------------
  requestRebuild() {
    if (this._rebuildQueued) return;
    this._rebuildQueued = true;
    requestAnimationFrame(() => {
      this._rebuildQueued = false;
      this.rebuild();
    });
  }

  _localToWorld(x, y, z) {
    return new THREE.Vector3(x, y, z).applyAxisAngle(Y_AXIS, this.yaw).add(this.origin);
  }

  _disposeBuilt() {
    for (const obj of [...this.group.children]) {
      this.group.remove(obj);
      obj.traverse((n) => {
        if (n.geometry) n.geometry.dispose(); // materiais são compartilhados: não descartar
      });
    }
    if (this.physics) this.bodies.forEach((b) => this.physics.world.removeBody(b));
    this.bodies.length = 0;
    this._debugMeshes.forEach((m) => {
      this.scene.remove(m);
      m.geometry.dispose();
    });
    this._debugMeshes.length = 0;
  }

  rebuild() {
    this._disposeBuilt();

    const p = this.params;
    const castle = this.castle;
    if (castle && !castle.ready) return;

    // --- Âncora no portão ---
    const gate = castle ? castle.getGateWorldPosition() : new THREE.Vector3(0, 3.2, 0);
    const castleYaw = castle ? castle.getYaw() : 0;
    this.yaw = castleYaw + THREE.MathUtils.degToRad(p.rotationYDeg);
    this.origin.set(gate.x, 0, gate.z);
    this.group.position.copy(this.origin);
    this.group.rotation.y = this.yaw;

    // --- Dimensões efetivas ---
    const H = p.autoHeight && castle ? Math.max(gate.y, 0.6) : p.totalHeight;
    this.effectiveHeight = H;

    const W = p.width;
    const N = Math.max(4, Math.round(p.stepsCount));
    const L = p.landingLength;
    const run = p.totalRun;
    const cx = p.offsetX;
    const wt = p.wallThickness;
    const wallH = p.wallHeight;
    const ps = p.pillarSize;
    const pillarH = p.pillarHeight;
    const sink = 0.35;               // blocos enterrados: nunca aparece vão sob a pedra
    const top = H + 0.02;            // 2 cm acima da base marrom: evita z-fighting
    const rise = top / N;
    const treadCount = N - 1;
    const t = run / treadCount;

    let oz = p.offsetZ;
    if (p.alignToPlinthEdge && castle) oz = Math.max(0, castle.getLedgeToFront() - L);
    this.effectiveOffsetZ = oz;
    const z0 = oz + L;               // fim do patamar / início da descida
    const stepTop = (i) => top - (i + 1) * rise;

    const stoneGeos = [];
    const woodGeos = [];
    const ironGeos = [];

    const addBox = (list, w, h, d, x, y, z, radius = 0) => {
      let g;
      if (radius > 0) {
        const r = Math.min(radius, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001);
        g = new RoundedBoxGeometry(w, h, d, 2, Math.max(r, 0.002));
      } else {
        g = new THREE.BoxGeometry(w, h, d);
      }
      g.translate(x, y, z);
      list.push(g);
    };

    // --- Patamar (bloco maciço até o subsolo) ---
    addBox(stoneGeos, W, top + sink, L, cx, (top - sink) / 2, oz + L / 2, 0.03);

    // --- Degraus (blocos maciços: descem até o subsolo) ---
    for (let i = 0; i < treadCount; i++) {
      const yTop = stepTop(i);
      const zc = z0 + (i + 0.5) * t;
      addBox(stoneGeos, W, yTop + sink, t + 0.002, cx, (yTop - sink) / 2, zc, 0.03);
    }

    // --- Parapeitos escalonados com moldura (coping) ---
    const sideX = [cx - (W - wt) / 2, cx + (W - wt) / 2];
    sideX.forEach((sx) => {
      addBox(stoneGeos, wt, wallH, L, sx, top + wallH / 2, oz + L / 2, 0.025);
      addBox(stoneGeos, wt + 0.16, 0.12, L + 0.04, sx, top + wallH + 0.06, oz + L / 2, 0.03);
      for (let i = 0; i < treadCount; i++) {
        const yTop = stepTop(i);
        const zc = z0 + (i + 0.5) * t;
        addBox(stoneGeos, wt, wallH, t + 0.002, sx, yTop + wallH / 2, zc, 0.025);
        addBox(stoneGeos, wt + 0.16, 0.12, t + 0.03, sx, yTop + wallH + 0.06, zc, 0.03);
      }
    });

    // --- Pilares (portão, fim do patamar, base) com anéis de madeira/ferro ---
    const pillarX = [cx - (W - ps) / 2, cx + (W - ps) / 2];
    const pillarRows = [
      { z: oz + ps / 2, y: top, brazier: true, light: true },
      { z: z0 - ps / 2, y: top, brazier: false, light: false },
      { z: z0 + treadCount * t - ps / 2, y: stepTop(treadCount - 1), brazier: true, light: false },
    ];

    let brazierIndex = 0;
    let lightIndex = 0;
    const flameSpecs = [];

    pillarRows.forEach((row) => {
      pillarX.forEach((px) => {
        addBox(stoneGeos, ps, pillarH, ps, px, row.y + pillarH / 2, row.z, 0.04);
        addBox(stoneGeos, ps + 0.2, 0.14, ps + 0.2, px, row.y + pillarH + 0.07, row.z, 0.04);

        [0.45, 1.2].forEach((hb) => {
          if (hb > pillarH - 0.2) return;
          addBox(woodGeos, ps + 0.08, 0.09, ps + 0.08, px, row.y + hb, row.z);
          addBox(ironGeos, ps + 0.11, 0.025, ps + 0.11, px, row.y + hb + 0.06, row.z);
          addBox(ironGeos, ps + 0.11, 0.025, ps + 0.11, px, row.y + hb - 0.06, row.z);
        });

        if (p.braziers && row.brazier) {
          const by = row.y + pillarH + 0.14;
          this._buildBrazier(ironGeos, flameSpecs, px, by, row.z, brazierIndex++);
          if (row.light && lightIndex < 2) {
            this._lightAnchors[lightIndex].copy(this._localToWorld(px, by + 0.9, row.z));
            lightIndex++;
          }
        }
      });
    });

    // --- Malhas mescladas (1 draw call por material) ---
    const addMerged = (geos, material, shadows = true) => {
      if (geos.length === 0) return;
      const merged = mergeGeometries(geos, false);
      geos.forEach((g) => g.dispose());
      if (!merged) {
        console.error('[Escada] Falha ao mesclar geometrias (atributos incompatíveis).');
        return;
      }
      const mesh = new THREE.Mesh(merged, material);
      mesh.castShadow = shadows;
      mesh.receiveShadow = shadows;
      this.group.add(mesh);
    };
    addMerged(stoneGeos, this.stoneMaterial);
    addMerged(woodGeos, this.woodMaterial);
    addMerged(ironGeos, this.ironMaterial);

    // --- Braseiros: brasas + chamas ---
    flameSpecs.forEach((spec) => {
      const coal = new THREE.Mesh(new THREE.CircleGeometry(0.31, 14), this.coalMaterial);
      coal.rotation.x = -Math.PI / 2;
      coal.position.set(spec.x, spec.y + 0.34 + 0.27, spec.z);
      this.group.add(coal);

      for (let k = 0; k < 3; k++) {
        const g = new THREE.PlaneGeometry(0.72, 1.05);
        g.translate(0, 0.525, 0);
        g.rotateY((k * Math.PI) / 3);
        g.setAttribute('aSeed', new THREE.BufferAttribute(new Float32Array(4).fill(spec.seed + k * 0.37), 1));
        g.translate(spec.x, spec.y + 0.34 + 0.26, spec.z);
        const m = new THREE.Mesh(g, this.flameMaterial);
        m.renderOrder = 5;
        m.frustumCulled = false;
        this.group.add(m);
      }
    });

    // --- Tapete real (faixa central que acompanha patamar + degraus) ---
    if (p.carpetEnabled) {
      const pts = [[oz, top], [z0, top]];
      for (let i = 0; i < treadCount; i++) {
        const y = stepTop(i);
        pts.push([z0 + i * t, y]);
        pts.push([z0 + (i + 1) * t, y]);
      }
      pts.push([z0 + treadCount * t, 0]);

      const carpetGeo = this._buildCarpetGeometry(pts, cx, p.carpetWidth);
      const carpet = new THREE.Mesh(carpetGeo, this.carpetMaterial);
      carpet.receiveShadow = true;
      this.group.add(carpet);
    }

    // --- Física ---
    if (this.physics && p.physicsEnabled) {
      this._buildPhysics({ W, N, L, oz, z0, run, t, top, rise, cx, wt, wallH, treadCount });
    }
  }

  _buildBrazier(ironGeos, flameSpecs, x, y, z, index) {
    const stem = new THREE.CylinderGeometry(0.06, 0.09, 0.34, 8);
    stem.translate(x, y + 0.17, z);
    ironGeos.push(stem);

    const profile = [
      [0.001, 0.0], [0.12, 0.02], [0.19, 0.10], [0.31, 0.22], [0.40, 0.33],
      [0.42, 0.37], [0.38, 0.37], [0.33, 0.30], [0.24, 0.20], [0.001, 0.12],
    ].map(([r, h]) => new THREE.Vector2(r, h));
    const bowl = new THREE.LatheGeometry(profile, 14);
    bowl.translate(x, y + 0.34, z);
    ironGeos.push(bowl);

    flameSpecs.push({ x, y, z, seed: index * 1.7 });
  }

  _buildCarpetGeometry(pts, cx, cw) {
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];
    const eps = 0.012;
    const x0 = cx - cw / 2;
    const x1 = cx + cw / 2;
    let vAccum = 0;
    let quad = 0;

    for (let i = 0; i < pts.length - 1; i++) {
      const [az, ay] = pts[i];
      const [bz, by] = pts[i + 1];
      const dz = bz - az;
      const dy = by - ay;
      const len = Math.hypot(dz, dy);
      if (len < 1e-5) continue;

      // normal no plano (z, y): à esquerda do sentido do caminho
      const nzc = -dy / len;
      const nyc = dz / len;
      const aZ = az + nzc * eps;
      const aY = ay + nyc * eps;
      const bZ = bz + nzc * eps;
      const bY = by + nyc * eps;

      positions.push(x0, aY, aZ, x1, aY, aZ, x1, bY, bZ, x0, bY, bZ);
      for (let k = 0; k < 4; k++) normals.push(0, nyc, nzc);
      const v0 = vAccum / 2.4;
      const v1 = (vAccum + len) / 2.4;
      uvs.push(0, v0, 1, v0, 1, v1, 0, v1);
      vAccum += len;

      const b = quad * 4;
      indices.push(b, b + 2, b + 1, b, b + 3, b + 2);
      quad++;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    return geo;
  }

  // ------------------------------------------------------------
  // Física (cannon-es): rampa inclinada + piso do patamar + muretas
  // ------------------------------------------------------------
  _addBody(sx, sy, sz, lx, ly, lz, pitch = 0) {
    const pos = this._localToWorld(lx, ly, lz);
    const q = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, this.yaw);
    if (pitch !== 0) q.multiply(new THREE.Quaternion().setFromAxisAngle(X_AXIS, pitch));

    const body = new CANNON.Body({ mass: 0, material: this.physics.defaultMaterial });
    body.addShape(new CANNON.Box(new CANNON.Vec3(sx / 2, sy / 2, sz / 2)));
    body.position.set(pos.x, pos.y, pos.z);
    body.quaternion.set(q.x, q.y, q.z, q.w);
    this.physics.world.addBody(body);
    this.bodies.push(body);

    const box = new THREE.BoxGeometry(sx, sy, sz);
    const line = new THREE.LineSegments(new THREE.EdgesGeometry(box), this._debugMat);
    box.dispose();
    line.position.copy(pos);
    line.quaternion.copy(q);
    line.visible = this.params.showColliders;
    line.renderOrder = 11;
    this.scene.add(line);
    this._debugMeshes.push(line);
  }

  _buildPhysics({ W, N, L, oz, z0, run, t, top, rise, cx, wt, wallH, treadCount }) {
    // Piso do patamar
    this._addBody(W, 0.8, L, cx, top - 0.4, oz + L / 2);

    // Rampa: passa pelos "narizes" dos degraus, rebaixada em meio degrau
    // (metade do dente de serra fica acima, metade abaixo do degrau visual).
    const runFull = N * t;
    const shift = rise * 0.5;
    const phi = Math.atan2(top, runFull);
    const rampLen = Math.hypot(runFull, top);
    const thick = 0.7;
    const midZ = z0 + runFull / 2;
    const midY = (top - shift) / 2;
    const cosP = Math.cos(phi);
    const sinP = Math.sin(phi);

    this._addBody(W, thick, rampLen, cx, midY - cosP * (thick / 2), midZ - sinP * (thick / 2), phi);

    // Muretas laterais (colunas verticais, acompanham a inclinação)
    const colH = wallH + 0.6;
    [cx - (W - wt) / 2, cx + (W - wt) / 2].forEach((sx) => {
      // patamar
      this._addBody(wt, colH, L, sx, top + colH / 2 - 0.3, oz + L / 2);
      // rampa
      this._addBody(wt, colH, rampLen, sx, midY + cosP * (colH / 2 - 0.3), midZ + sinP * (colH / 2 - 0.3), phi);
    });
  }

  // ------------------------------------------------------------
  // Loop: chamas, umidade da chuva e luz dos braseiros
  // ------------------------------------------------------------
  update(delta, elapsed, dayNight = null) {
    this.flameUniforms.uTime.value = elapsed;

    const u = this.stoneUniforms;
    const raining = dayNight?.isRaining ? dayNight.isRaining() : false;
    u.uWetness.value += ((raining ? 1 : 0) - u.uWetness.value) * Math.min(delta * 1.2, 1);

    const sun = dayNight?.dirLight?.intensity ?? 0;
    const dayFactor = THREE.MathUtils.clamp(sun / 1.2, 0, 1);
    const p = this.params;

    this.fireLights.forEach((light, i) => {
      if (!p.fireLights || !p.braziers) {
        light.intensity = 0;
        return;
      }
      const flick = 1 + 0.22 * Math.sin(elapsed * 11 + i * 2.1) + 0.12 * Math.sin(elapsed * 23 + i * 5.3);
      light.intensity = p.fireIntensity * flick * (0.4 + 0.6 * (1 - dayFactor));
      light.position.copy(this._lightAnchors[i]);
    });
  }

  // ------------------------------------------------------------
  // lil-gui: pasta "🏰 Castelo & Escada do Portão"
  // ------------------------------------------------------------
  attachGUI(gui) {
    const p = this.params;
    const rb = () => this.requestRebuild();

    const root = gui.addFolder('🏰 Castelo & Escada do Portão');
    if (this.castle) this.castle.attachGUI(root);

    const f = root.addFolder('🪜 Escada do Portão');

    const fPos = f.addFolder('Posição & Forma');
    const ctrlAlign = fPos
      .add(p, 'alignToPlinthEdge')
      .name('Encostar rampa na borda da base')
      .onChange((v) => {
        if (!v) p.offsetZ = round3(this.effectiveOffsetZ);
        rb();
      });
    fPos.add(p, 'offsetX', -12, 12, 0.05).name('offsetX (lateral)').onChange(rb);
    fPos.add(p, 'offsetZ', 0, 25, 0.05).name('offsetZ (dist. do portão, modo manual)').listen().onChange(rb);
    fPos.add(p, 'rotationYDeg', -180, 180, 0.5).name('Rotação Y extra (°)').onChange(rb);
    fPos.add(p, 'width', 2, 14, 0.1).name('Largura').onChange(rb);
    fPos.add(p, 'autoHeight').name('Altura = soleira do portão').onChange(rb);
    fPos.add(p, 'totalHeight', 0.5, 8, 0.05).name('Altura total (modo manual)').onChange(rb);
    fPos.add(p, 'totalRun', 3, 30, 0.1).name('Comprimento da rampa').onChange(rb);
    fPos.add(p, 'stepsCount', 4, 40, 1).name('Nº de degraus').onChange(rb);
    fPos.add(p, 'landingLength', 1, 12, 0.1).name('Patamar (comprimento)').onChange(rb);
    fPos
      .add({ align: () => { p.alignToPlinthEdge = true; ctrlAlign.updateDisplay(); rb(); } }, 'align')
      .name('🧲 Alinhar rampa à borda da base');

    const fArch = f.addFolder('Arquitetura');
    fArch.add(p, 'wallHeight', 0.4, 2.5, 0.05).name('Altura do parapeito').onChange(rb);
    fArch.add(p, 'wallThickness', 0.3, 1.2, 0.05).name('Espessura do parapeito').onChange(rb);
    fArch.add(p, 'pillarSize', 0.5, 1.6, 0.05).name('Largura dos pilares').onChange(rb);
    fArch.add(p, 'pillarHeight', 1.0, 3.0, 0.05).name('Altura dos pilares').onChange(rb);

    const fStone = f.addFolder('🪨 Pedra');
    fStone.addColor(p, 'stoneColorA').name('Pedra clara').onChange((v) => this.stoneUniforms.uStoneA.value.set(v));
    fStone.addColor(p, 'stoneColorB').name('Pedra escura').onChange((v) => this.stoneUniforms.uStoneB.value.set(v));
    fStone.addColor(p, 'mortarColor').name('Rejunte').onChange((v) => this.stoneUniforms.uMortar.value.set(v));
    fStone.add(p, 'mossAmount', 0, 1.5, 0.05).name('Musgo').onChange((v) => (this.stoneUniforms.uMoss.value = v));
    fStone.add(p, 'wearAmount', 0, 3, 0.05).name('Desgaste das quinas').onChange((v) => (this.stoneUniforms.uWear.value = v));
    fStone.add(p, 'bumpStrength', 0, 3, 0.05).name('Relevo').onChange((v) => (this.stoneUniforms.uBump.value = v));

    const fDeco = f.addFolder('🔥 Tapete & Braseiros');
    fDeco.add(p, 'carpetEnabled').name('Tapete real').onChange(rb);
    fDeco.add(p, 'carpetWidth', 0.8, 5, 0.1).name('Largura do tapete').onChange(rb);
    fDeco.addColor(p, 'carpetColor').name('Cor do tapete').onFinishChange(() => this._refreshCarpetTexture());
    fDeco.add(p, 'braziers').name('Braseiros').onChange(rb);
    fDeco.add(p, 'fireLights').name('Luz dos braseiros (portão)');
    fDeco.add(p, 'fireIntensity', 0, 80, 1).name('Intensidade da luz');

    const fPhys = f.addFolder('🧱 Física');
    fPhys.add(p, 'physicsEnabled').name('Colisão da escada').onChange(rb);
    fPhys.add(p, 'showColliders').name('Mostrar colisores (laranja)').onChange((v) => {
      this._debugMeshes.forEach((m) => (m.visible = v));
    });

    root.add({ exportar: () => this.exportPreset() }, 'exportar').name('📋 Exportar Preset Castelo/Escada');
    return root;
  }

  getPreset() {
    const p = this.params;
    return {
      alignToPlinthEdge: p.alignToPlinthEdge,
      offsetX: round3(p.offsetX),
      offsetZ: round3(p.alignToPlinthEdge ? this.effectiveOffsetZ : p.offsetZ),
      rotationYDeg: round3(p.rotationYDeg),
      width: round3(p.width),
      autoHeight: p.autoHeight,
      totalHeight: round3(p.autoHeight ? this.effectiveHeight : p.totalHeight),
      totalRun: round3(p.totalRun),
      stepsCount: p.stepsCount,
      landingLength: round3(p.landingLength),
      wallHeight: round3(p.wallHeight),
      pillarHeight: round3(p.pillarHeight),
      carpetEnabled: p.carpetEnabled,
      carpetColor: p.carpetColor,
    };
  }

  exportPreset() {
    const preset = {
      castle: this.castle ? this.castle.getPreset() : null,
      escada: this.getPreset(),
    };
    console.log('📋 Preset Castelo/Escada:', JSON.stringify(preset, null, 2));
  }
}