import * as THREE from 'three';

// =============================================================================
// GraphicsSettings — modos gráficos Leve / Médio / Hard / Ultra + Automático
// -----------------------------------------------------------------------------
// Cada preset controla o que mais pesa na GPU/CPU deste jogo:
//   resolução interna (pixelRatio), sombras (liga/desliga + tamanho do mapa), luzes
//   reais dos postes, distância das árvores animadas, quantidade e distância de NPCs,
//   qualidade da água e distância de visão (camera.far).
// Automático: escolhe o preset pela placa de vídeo detectada (WEBGL_debug_renderer_info)
// e depois ajusta pelo FPS medido em jogo (desce se < 30 FPS, sobe se > 70 FPS).
// A escolha fica salva em localStorage ('game_graphics').
// =============================================================================

export const PRESET_ORDER = ['leve', 'medio', 'hard', 'ultra'];

export const PRESETS = {
  leve: {
    label: 'Leve', desc: 'Para notebooks e placas integradas. Sem sombras, resolução reduzida.',
    pixelRatio: 0.7, shadows: false, shadowSize: 1024, lampLights: 0,
    treeDist: 150, npcCount: 50, npcDist: 90, traffic: 8, parked: 6, water: 'Performance', far: 1400,
  },
  medio: {
    label: 'Médio', desc: 'Equilíbrio. Sombras simples, 2 luzes reais nos postes.',
    pixelRatio: 1.0, shadows: true, shadowSize: 1024, lampLights: 2,
    treeDist: 230, npcCount: 90, npcDist: 130, traffic: 14, parked: 10, water: 'Performance', far: 2200,
  },
  hard: {
    label: 'Hard', desc: 'Placas dedicadas (ex.: RX 6600/7600, RTX 3060). Sombras suaves, água completa.',
    pixelRatio: 1.25, shadows: true, shadowSize: 2048, lampLights: 4,
    treeDist: 320, npcCount: 130, npcDist: 180, traffic: 20, parked: 14, water: 'Alta', far: 3200,
  },
  ultra: {
    label: 'Ultra', desc: 'Placas fortes (RTX 4070+, RX 7800+). Resolução nativa, tudo no máximo.',
    pixelRatio: 2.0, shadows: true, shadowSize: 4096, lampLights: 6,
    treeDist: 480, npcCount: 170, npcDist: 240, traffic: 26, parked: 18, water: 'Alta', far: 4000,
  },
};

export const MAX_NPCS = PRESETS.ultra.npcCount;
const STORAGE_KEY = 'game_graphics';

/** Classifica a placa de vídeo pelo nome informado pelo WebGL. */
export function gpuTier(name = '') {
  const n = name.toLowerCase();
  if (!n) return 'medio';
  if (/swiftshader|llvmpipe|software|basic render|microsoft basic/.test(n)) return 'leve';
  if (/rtx\s*(40[789]0|30[89]0|50\d0)|rx\s*(79\d0|69\d0|78\d0|9070)|radeon pro w7/.test(n)) return 'ultra';
  if (/rtx|rx\s*[5-9]\d{3}|gtx\s*(16|10[6-8])|arc\s*a[57]|radeon\s*(rx|pro)/.test(n)) return 'hard';
  if (/iris|radeon\(tm\)\s*graphics|radeon graphics|vega|apple m|mali-g7|adreno\s*7/.test(n)) return 'medio';
  if (/intel|uhd|hd graphics|mali|adreno|powervr/.test(n)) return 'leve';
  return 'medio';
}

export function detectGPU(renderer) {
  try {
    const gl = renderer && renderer.getContext ? renderer.getContext() : null;
    if (!gl) return '';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    return String(name || '');
  } catch (_) {
    return '';
  }
}

export class GraphicsSettings {
  /**
   * @param {object} o { renderer, camera, scene, dayNight, city, forest, npcs, water }
   */
  constructor(o = {}) {
    Object.assign(this, { renderer: null, camera: null, scene: null, dayNight: null, city: null, forest: null, npcs: null, water: null, vehicles: null }, o);
    this.gpuName = detectGPU(this.renderer);
    this.recommended = gpuTier(this.gpuName);
    const saved = this._load();
    this.mode = saved.mode || 'auto';          // 'auto' | id do preset
    this.current = null;                        // preset aplicado
    this._autoCeil = PRESET_ORDER.indexOf(this.recommended);
    this._autoT = 0;
    this._autoSamples = [];
    this._upVotes = 0;
    this._grace = 6;                            // segundos ignorados após trocar (shaders recompilando)
    this.onChange = null;
    this.apply(this.mode === 'auto' ? (saved.autoLast || this.recommended) : this.mode, { silent: true });
  }

  _load() {
    try { return JSON.parse((typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_KEY)) || '{}') || {}; } catch (_) { return {}; }
  }

  _save() {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ mode: this.mode, autoLast: this.mode === 'auto' ? this.current : undefined }));
    } catch (_) { /* sem storage */ }
  }

  get label() {
    const p = PRESETS[this.current];
    return this.mode === 'auto' ? `Automático (${p.label})` : p.label;
  }

  /** Escolha do jogador: 'auto' ou um preset. */
  setMode(mode) {
    this.mode = mode === 'auto' || PRESETS[mode] ? mode : 'auto';
    this._autoSamples = [];
    this._upVotes = 0;
    this.apply(this.mode === 'auto' ? this.recommended : this.mode);
  }

  /** Aplica um preset (sem destruir nada da cena; só ajusta parâmetros). */
  apply(id, { silent = false } = {}) {
    const p = PRESETS[id] || PRESETS.medio;
    const prev = this.current ? PRESETS[this.current] : null;
    this.current = PRESETS[id] ? id : 'medio';
    this._grace = 6;
    const r = this.renderer;

    if (r && r.setPixelRatio) {
      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
      r.setPixelRatio(Math.max(0.5, Math.min(dpr, p.pixelRatio)));
      if (typeof window !== 'undefined' && window.innerWidth > 0) r.setSize(window.innerWidth, window.innerHeight);
    }

    // sombras: ligar/desligar recompila os materiais 1x (só ao trocar de preset)
    if (r && r.shadowMap) {
      const changed = r.shadowMap.enabled !== p.shadows;
      r.shadowMap.enabled = p.shadows;
      r.shadowMap.type = p.shadowSize >= 2048 ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
      if (changed && this.scene) this.scene.traverse((o) => {
        const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        for (const m of mats) m.needsUpdate = true;
      });
    }
    const sun = this.dayNight && this.dayNight.dirLight;
    if (sun && sun.shadow && (!prev || prev.shadowSize !== p.shadowSize)) {
      sun.shadow.mapSize.set(p.shadowSize, p.shadowSize);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } // é recriado no próximo render
    }

    if (this.city && this.city.setRealLampCount) this.city.setRealLampCount(p.lampLights);
    if (this.forest) this.forest.cityTreeDrawDist = p.treeDist;
    if (this.npcs && this.npcs.setActiveCount) {
      this.npcs.setActiveCount(p.npcCount);
      this.npcs.drawDist = p.npcDist;
    }
    if (this.vehicles && this.vehicles.setDensity) this.vehicles.setDensity(p.traffic, p.parked);
    if (this.water && this.water.uniforms && this.water.uniforms.uQuality) {
      this.water.uniforms.uQuality.value = p.water === 'Performance' ? 0 : 1;
      if (this.water.params) this.water.params.quality = p.water;
    }
    if (this.camera) {
      this.camera.far = p.far;
      this.camera.updateProjectionMatrix();
    }
    this._save();
    if (!silent && this.onChange) this.onChange(this.current, this.mode);
    return p;
  }

  /**
   * Automático: chamar 1x por frame com o tempo do frame. Só age com o jogo rodando.
   * Desce um nível se a média de 4 s ficar abaixo de 30 FPS; sobe se ficar acima de 70 FPS
   * por 3 janelas seguidas (sem passar do nível recomendado para a placa + 1).
   */
  update(frameSeconds, active = true) {
    if (this.mode !== 'auto' || !active || !(frameSeconds > 0)) return;
    if (this._grace > 0) { this._grace -= frameSeconds; return; }
    this._autoSamples.push(frameSeconds);
    this._autoT += frameSeconds;
    if (this._autoT < 4) return;
    const avgFps = this._autoSamples.length / this._autoT;
    this._autoT = 0;
    this._autoSamples = [];
    const i = PRESET_ORDER.indexOf(this.current);
    if (avgFps < 30 && i > 0) {
      this._upVotes = 0;
      this.apply(PRESET_ORDER[i - 1]);
    } else if (avgFps > 70 && i < Math.min(PRESET_ORDER.length - 1, this._autoCeil + 1)) {
      if (++this._upVotes >= 3) { this._upVotes = 0; this.apply(PRESET_ORDER[i + 1]); }
    } else {
      this._upVotes = 0;
    }
  }

  /**
   * Painel de escolha (usado no menu principal e na pausa).
   * @param {HTMLElement} el contêiner vazio
   */
  buildPanel(el) {
    if (!el || typeof document === 'undefined') return;
    const render = () => {
      const opts = [['auto', 'Automático', `Escolhe sozinho pela placa e pelo FPS. Recomendado para esta placa: ${PRESETS[this.recommended].label}.`]]
        .concat(PRESET_ORDER.map((id) => [id, PRESETS[id].label, PRESETS[id].desc]));
      const p = PRESETS[this.current];
      el.innerHTML = `
        <div class="gfx-gpu">Placa detectada: <b>${this.gpuName || 'desconhecida'}</b></div>
        <div class="gfx-list">${opts.map(([id, label, desc]) => `
          <button class="gfx-opt${this.mode === id ? ' active' : ''}" data-id="${id}">
            <span class="gfx-name">${label}${id === this.recommended ? ' <i>recomendado</i>' : ''}</span>
            <span class="gfx-desc">${desc}</span>
          </button>`).join('')}
        </div>
        <div class="gfx-now">Em uso: <b>${this.label}</b> · resolução ${Math.round(Math.min(p.pixelRatio, 2) * 100)}% · sombras ${p.shadows ? `${p.shadowSize}px` : 'desligadas'} · ${p.lampLights} luzes de poste · ${p.npcCount} pedestres · ${p.traffic} carros no trânsito · árvores até ${p.treeDist} m</div>`;
      el.querySelectorAll('.gfx-opt').forEach((b) => b.addEventListener('click', () => { this.setMode(b.dataset.id); render(); }));
    };
    render();
    this._panels = (this._panels || []).concat(render);
  }

  refreshPanels() { (this._panels || []).forEach((f) => f()); }
}
