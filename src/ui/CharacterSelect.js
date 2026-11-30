import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CONFIG, PATHS } from '../config.js';
import { CharacterAnimator, normalizeBoneName } from '../player/CharacterAnimator.js';

// =============================================================================
// CharacterSelect — tela de escolha de personagem
// -----------------------------------------------------------------------------
// Dois cartões grandes (retrato, nome, descrição da história) sobre a cidade desfocada.
// ← → escolhe · Enter confirma · Esc volta.
// Os DOIS retratos são fotografados dos modelos 3D (mesma câmera, luz de estúdio, pose
// "parado" e fundo transparente), então Yasmin e Gustavo ficam no mesmo padrão:
//  - o personagem já carregado (o do jogador) é fotografado direto da cena;
//  - o outro é carregado numa cena de estúdio separada, fotografado e descartado.
// O PNG fica guardado no navegador (localStorage), com a data e o tamanho do .glb na chave:
// nas próximas aberturas aparece na hora, e se o modelo mudar a foto é refeita sozinha.
// =============================================================================

const CACHE_PREFIX = 'nd_portrait_v3:'; // mude a versão para refazer todos os retratos
const MODEL_URLS = {
  yasmin: CONFIG.ACTIVE_MODEL || PATHS.characters.yasmin,
  gustavo: PATHS.characters.gustavo,
};

export class CharacterSelect {
  constructor({ renderer = null, scene = null, player = null, onBack = null, getCurrentId = null } = {}) {
    this.renderer = renderer;
    this.scene = scene;
    this.player = player;
    this.onBack = onBack;
    this.getCurrentId = getCurrentId || (() => 'yasmin');
    this.root = typeof document !== 'undefined' ? document.getElementById('character-select-menu') : null;
    this.cards = this.root ? Array.from(this.root.querySelectorAll('.cs-card')) : [];
    this.index = 0;
    this._done = new Set();     // retratos prontos
    this._busy = false;
    this._bind();
  }

  get isOpen() { return !!this.root && !this.root.classList.contains('hidden'); }

  _bind() {
    if (!this.root) return;
    this.cards.forEach((c, i) => c.addEventListener('mouseenter', () => this.focus(i)));
    const back = this.root.querySelector('#btn-back-menu');
    if (back) back.addEventListener('click', () => this.back());
    window.addEventListener('keydown', (e) => {
      if (!this.isOpen) return;
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') { e.preventDefault(); this.focus(this.index - 1); }
      else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') { e.preventDefault(); this.focus(this.index + 1); }
      else if (e.key === 'Enter') { e.preventDefault(); this.cards[this.index] && this.cards[this.index].click(); }
      else if (e.key === 'Escape') { e.preventDefault(); this.back(); }
    });
    // retratos já guardados aparecem na hora (antes mesmo do jogo terminar de carregar)
    for (const id of Object.keys(MODEL_URLS)) {
      const cached = this._latestCached(id);
      if (cached) this._setPortrait(id, cached, false);
    }
  }

  open() {
    if (!this.root) return;
    this.root.classList.remove('hidden');
    this.focus(this.index);
    this.preparePortraits();
  }

  close() { if (this.root) this.root.classList.add('hidden'); }

  back() {
    this.close();
    if (this.onBack) this.onBack();
  }

  focus(i) {
    if (!this.cards.length) return;
    this.index = (i + this.cards.length) % this.cards.length;
    this.cards.forEach((c, k) => c.classList.toggle('focused', k === this.index));
  }

  /** Compatibilidade com o main.js antigo. */
  tryPortraits() { this.preparePortraits(); }

  /** Gera (ou lê do cache) os retratos dos dois personagens. Pode ser chamada várias vezes. */
  async preparePortraits() {
    if (this._busy || !this.root || !this.player || !this.player.ready || !this.player.model) return;
    if (Object.keys(MODEL_URLS).every((id) => this._done.has(id))) return;
    this._busy = true;
    try {
      for (const id of Object.keys(MODEL_URLS)) {
        if (this._done.has(id)) continue;
        const key = await this._cacheKey(id);
        const cached = key ? this._getCache(key) : null;
        if (cached) { this._setPortrait(id, cached); continue; }
        this._markLoading(id, true);
        const url = id === this.getCurrentId()
          ? this.renderPortrait(this.player.model, { facingYaw: this.player.group.rotation.y })
          : await this._renderStudioCopy(id);
        if (url) {
          this._setPortrait(id, url);
          if (key) this._putCache(id, key, url);
        } else {
          this._fallbackPhoto(id);
        }
        this._markLoading(id, false);
      }
    } catch (err) {
      console.warn('[CharacterSelect] retratos:', err);
    } finally {
      this._busy = false;
    }
  }

  // ------------------------------------------------------------- DOM / cache
  _img(id) { return this.root ? this.root.querySelector(`img[data-char="${id}"]`) : null; }

  _setPortrait(id, url, done = true) {
    const img = this._img(id);
    if (!img) return;
    img.src = url;
    img.dataset.rendered = '1';
    img.style.visibility = 'visible';
    const wrap = img.closest('.cs-portrait');
    if (wrap) wrap.classList.add('ready');
    if (done) this._done.add(id);
  }

  _markLoading(id, on) {
    const img = this._img(id);
    const wrap = img && img.closest('.cs-portrait');
    if (wrap) wrap.classList.toggle('loading', on);
  }

  _fallbackPhoto(id) {
    const img = this._img(id);
    if (!img) return;
    if (img.dataset.fallback) { img.src = img.dataset.fallback; img.dataset.rendered = '0'; img.style.visibility = 'visible'; }
    this._done.add(id);
  }

  async _cacheKey(id) {
    if (typeof fetch !== 'function' || typeof localStorage === 'undefined') return null;
    try {
      const r = await fetch(MODEL_URLS[id], { method: 'HEAD', cache: 'no-store' });
      if (!r.ok) return null;
      return `${CACHE_PREFIX}${id}:${r.headers.get('content-length') || ''}:${r.headers.get('last-modified') || ''}`;
    } catch (_) { return null; }
  }

  _getCache(key) { try { return localStorage.getItem(key); } catch (_) { return null; } }

  _latestCached(id) {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(`${CACHE_PREFIX}${id}:`)) return localStorage.getItem(k);
      }
    } catch (_) { /* sem storage */ }
    return null;
  }

  _putCache(id, key, url) {
    try {
      // apaga retratos antigos deste personagem (modelo trocado) antes de guardar o novo
      const old = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k !== key && new RegExp(`^nd_portrait_v\\d+:${id}:`).test(k)) old.push(k); // versões e modelos antigos
      }
      old.forEach((k) => localStorage.removeItem(k));
      localStorage.setItem(key, url);
    } catch (_) { /* cota cheia: só não guarda */ }
  }

  // ---------------------------------------------------------------- retratos
  /**
   * Carrega o modelo do outro personagem numa cena de estúdio, aplica a pose "parado"
   * (o mesmo clipe do jogador, adaptado ao esqueleto dele), fotografa e libera a memória.
   */
  async _renderStudioCopy(id) {
    const url = MODEL_URLS[id];
    if (!url || !this.renderer) return null;
    let model = null;
    try {
      const gltf = await new GLTFLoader().loadAsync(url);
      model = gltf.scene;
      const wardrobe = this.player.wardrobe;
      if (wardrobe) { wardrobe.prepareMaterials(model); wardrobe.fitModel(model, this.player.height || 1.75); }
      const studio = new THREE.Scene();
      studio.add(model);
      const raw = this.player.animator && this.player.animator.rawClips && this.player.animator.rawClips.idle;
      let anim = null;
      if (raw) {
        anim = new CharacterAnimator(null);
        anim.rawClips = { idle: raw };
        anim.bindModel(model);
      }
      const dataUrl = this.renderPortrait(model, { scene: studio, facingYaw: 0, animator: anim });
      if (anim && anim.mixer) { anim.mixer.stopAllAction(); anim.mixer.uncacheRoot(model); }
      return dataUrl;
    } catch (err) {
      console.warn(`[CharacterSelect] não deu para fotografar ${id}:`, err);
      return null;
    } finally {
      // cópia só para a foto: devolve a memória da GPU (não faz parte do mundo nem do editor)
      if (model && this.player.wardrobe && this.player.wardrobe.disposeModel) this.player.wardrobe.disposeModel(model);
    }
  }

  /**
   * Fotografa um modelo (camada 7, só ele e 3 luzes de estúdio) num alvo 384×512 e devolve
   * um PNG com fundo transparente. Plano americano (cabeça aos joelhos), igual para os dois.
   */
  renderPortrait(model, { scene = this.scene, facingYaw = 0, animator = null, w = 384, h = 512 } = {}) {
    const r = this.renderer;
    if (!r || !scene || typeof document === 'undefined' || !r.readRenderTargetPixels) return null;
    const LAYER = 7;
    const touched = [];
    const lights = [];
    try {
      // no menu o personagem não é animado (ficaria em T-pose): aplica a pose "parado"
      const anim = animator || this.player.animator;
      if (anim && anim.mixer && anim.actions && anim.actions.idle) {
        const a = anim.actions.idle;
        a.reset(); a.setEffectiveWeight(1); a.play();
        anim.currentActionName = 'idle';
        anim.mixer.update(0.9);
      } else if (anim && anim.applyRestPose) {
        anim.applyRestPose();
      }
      model.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(model);
      if (box.isEmpty()) return null;
      const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
      // enquadra pelo ESQUELETO (cabeça e quadril), não pela caixa da malha: assim os dois
      // personagens saem do mesmo tamanho mesmo que um .glb tenha peças extras na caixa
      let head = null, hips = null;
      model.traverse((o) => {
        if (!o.isBone) return;
        const n = normalizeBoneName(o.name);
        if (n === 'head' && !head) head = o;
        if (n === 'hips' && !hips) hips = o;
      });
      if (head && hips) {
        const groundY = model.getWorldPosition(new THREE.Vector3()).y;
        const hp = hips.getWorldPosition(new THREE.Vector3());
        const tall = head.getWorldPosition(new THREE.Vector3()).y + 0.13 - groundY;
        if (tall > 0.5) { size.y = tall; center.set(hp.x, groundY + tall / 2, hp.z); }
      }
      const fwd = new THREE.Vector3(Math.sin(facingYaw), 0, Math.cos(facingYaw));
      const cam = new THREE.PerspectiveCamera(24, w / h, 0.05, 50);
      const dist = (size.y * 0.4) / Math.tan(THREE.MathUtils.degToRad(12));
      const look = center.clone().add(new THREE.Vector3(0, size.y * 0.2, 0));
      cam.position.copy(look).addScaledVector(fwd, dist).add(new THREE.Vector3(0, size.y * 0.05, 0))
        .add(new THREE.Vector3(fwd.z, 0, -fwd.x).multiplyScalar(dist * 0.18));
      cam.lookAt(look);
      cam.layers.set(LAYER);
      model.traverse((o) => { o.layers.enable(LAYER); touched.push(o); });
      const key = new THREE.DirectionalLight(0xfff4e6, 2.6); key.position.copy(cam.position).add(new THREE.Vector3(1.5, 2, 0)); key.target.position.copy(look);
      const rim = new THREE.DirectionalLight(0xbcd2ff, 1.6); rim.position.copy(look).addScaledVector(fwd, -3).add(new THREE.Vector3(0, 2, 0)); rim.target.position.copy(look);
      const amb = new THREE.HemisphereLight(0xffffff, 0x444444, 1.1);
      for (const l of [key, rim, amb]) { l.layers.set(LAYER); scene.add(l); if (l.target) scene.add(l.target); lights.push(l); }
      const rt = new THREE.WebGLRenderTarget(w, h, { samples: 4 });
      const prevTarget = r.getRenderTarget();
      const prevColor = r.getClearColor(new THREE.Color()), prevAlpha = r.getClearAlpha();
      const prevShadow = r.shadowMap.enabled;
      r.shadowMap.enabled = false;
      r.setRenderTarget(rt);
      r.setClearColor(0x000000, 0);
      r.clear(true, true, true);
      r.render(scene, cam);
      const px = new Uint8Array(w * h * 4);
      r.readRenderTargetPixels(rt, 0, 0, w, h, px);
      r.setRenderTarget(prevTarget);
      r.setClearColor(prevColor, prevAlpha);
      r.shadowMap.enabled = prevShadow;
      rt.dispose(); // alvo temporário da foto
      // linear -> sRGB e inverte Y (readPixels começa embaixo)
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const ctx = cv.getContext('2d');
      const out = ctx.createImageData(w, h);
      const toS = (v) => { const c = v / 255; return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)); };
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = ((h - 1 - y) * w + x) * 4, o = (y * w + x) * 4;
          out.data[o] = toS(px[i]); out.data[o + 1] = toS(px[i + 1]); out.data[o + 2] = toS(px[i + 2]); out.data[o + 3] = px[i + 3];
        }
      }
      ctx.putImageData(out, 0, 0);
      return cv.toDataURL('image/png');
    } catch (err) {
      console.warn('[CharacterSelect] retrato falhou:', err);
      return null;
    } finally {
      for (const o of touched) o.layers.disable(LAYER);
      // luzes de estúdio: ficam desligadas e invisíveis (na cena do jogo nada é removido)
      for (const l of lights) { l.visible = false; l.intensity = 0; }
    }
  }
}
