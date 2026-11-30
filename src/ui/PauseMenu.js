// =============================================================================
// PauseMenu — tela de pausa no estilo GTA V
// -----------------------------------------------------------------------------
// Abas: MAPA (mapa completo com GPS: clique marca destino e traça a rota pelas ruas),
// GRÁFICOS (modos Leve/Médio/Hard/Ultra/Automático) e CONTROLES.
// Esc ou P abre/fecha · Q/E (ou ←/→) troca de aba.
// O DOM é montado aqui dentro do <div id="pause-menu"> do index.html.
// =============================================================================

const TABS = [['mapa', 'MAPA'], ['historia', 'HISTÓRIA'], ['graficos', 'GRÁFICOS'], ['controles', 'CONTROLES']];

export class PauseMenu {
  constructor({ onResume, onOpenControls, onMainMenu }) {
    this.onResume = onResume;
    this.onOpenControls = onOpenControls;
    this.onMainMenu = onMainMenu;
    this.pauseEl = typeof document !== 'undefined' ? document.getElementById('pause-menu') : null;
    this.isPaused = false;
    this.canPause = false; // só permite pausar quando o jogo já começou
    this.tab = 'mapa';
    this.minimap = null;
    this.graphics = null;
    this.mapView = null;
    this._build();
    this._bindEvents();
  }

  /** Liga o mapa (Minimap) e o painel de gráficos (GraphicsSettings). */
  attach({ minimap = null, graphics = null, story = null } = {}) {
    this.minimap = minimap;
    this.graphics = graphics;
    this.story = story;
    if (minimap && this.mapCanvas) {
      this.mapView = minimap.attachView(this.mapCanvas, this.mapSide, () => this.isPaused && this.tab === 'mapa');
    }
    if (graphics && this.gfxEl) graphics.buildPanel(this.gfxEl);
  }

  _build() {
    const el = this.pauseEl;
    if (!el) return;
    el.className = 'nd-pause hidden';
    el.innerHTML = `
      <div class="nd-pause-top">
        <div class="nd-pause-brand">NOVA DRACÔNIA <span>PAUSADO</span></div>
        <nav class="nd-tabs">${TABS.map(([id, l]) => `<button class="nd-tab" data-tab="${id}">${l}</button>`).join('')}</nav>
        <div class="nd-pause-info"><span id="nd-pause-money"></span></div>
      </div>
      <div class="nd-pause-body">
        <section class="nd-panel" data-panel="mapa">
          <div class="nd-map-wrap"><canvas class="nd-map"></canvas></div>
          <aside class="nd-map-side"></aside>
        </section>
        <section class="nd-panel" data-panel="historia"><div class="nd-story"></div></section>
        <section class="nd-panel" data-panel="graficos"><div class="nd-gfx"></div></section>
        <section class="nd-panel" data-panel="controles"><div class="nd-controls"></div></section>
      </div>
      <div class="nd-pause-bottom">
        <div class="nd-hints"><b>Roda</b> zoom · <b>Arrastar</b> mover · <b>Clique</b> marcar destino · <b>Clique num ícone</b> rota até ele · <b>Botão direito</b> limpar GPS · <b>Q/E</b> trocar aba</div>
        <div class="nd-pause-actions">
          <button id="btn-pause-center" class="nd-btn">CENTRALIZAR</button>
          <button id="btn-main-menu" class="nd-btn">MENU PRINCIPAL</button>
          <button id="btn-resume" class="nd-btn nd-btn-primary">CONTINUAR (Esc)</button>
        </div>
      </div>`;
    this.mapCanvas = el.querySelector('.nd-map');
    this.mapSide = el.querySelector('.nd-map-side');
    this.gfxEl = el.querySelector('.nd-gfx');
    const ctl = el.querySelector('.nd-controls');
    const src = document.querySelector('#modal-controls ul');
    if (ctl && src) ctl.innerHTML = `<ul>${src.innerHTML}</ul>`;
    this.btnResume = el.querySelector('#btn-resume');
    this.btnMainMenu = el.querySelector('#btn-main-menu');
    this.btnCenter = el.querySelector('#btn-pause-center');
    this.btnPauseHUD = document.getElementById('btn-pause');
    this.setTab(this.tab);
  }

  setTab(id) {
    this.tab = TABS.some(([t]) => t === id) ? id : 'mapa';
    if (!this.pauseEl) return;
    this.pauseEl.querySelectorAll('.nd-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === this.tab));
    this.pauseEl.querySelectorAll('.nd-panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === this.tab));
    if (this.btnCenter) this.btnCenter.style.display = this.tab === 'mapa' ? '' : 'none';
    if (this.tab === 'mapa') this._sizeMap();
    if (this.tab === 'graficos' && this.graphics) this.graphics.refreshPanels();
    if (this.tab === 'historia' && this.story && this.pauseEl) {
      const el = this.pauseEl.querySelector('.nd-story');
      if (el) el.innerHTML = this.story.panelHTML();
    }
  }

  _sizeMap() {
    if (!this.mapCanvas || typeof window === 'undefined') return;
    const wrap = this.mapCanvas.parentElement;
    const r = wrap ? wrap.getBoundingClientRect() : { width: 600, height: 600 };
    const s = Math.max(280, Math.floor(Math.min(r.width || 600, r.height || 600)));
    this.mapCanvas.width = this.mapCanvas.height = s;
    if (this.mapView) this.mapView.sideT = -1;
  }

  _bindEvents() {
    if (this.btnPauseHUD) this.btnPauseHUD.addEventListener('click', () => this.toggle());
    if (this.btnResume) this.btnResume.addEventListener('click', () => this.resume());
    if (this.btnMainMenu) {
      this.btnMainMenu.addEventListener('click', () => {
        this.hide();
        if (this.onMainMenu) this.onMainMenu();
      });
    }
    if (this.btnCenter) this.btnCenter.addEventListener('click', () => this.minimap && this.minimap.centerView(this.mapView, 3));
    if (this.pauseEl) {
      this.pauseEl.querySelectorAll('.nd-tab').forEach((b) => b.addEventListener('click', () => this.setTab(b.dataset.tab)));
    }
    if (typeof window === 'undefined') return;
    window.addEventListener('resize', () => { if (this.isPaused && this.tab === 'mapa') this._sizeMap(); });
    // Atalhos (Esc ou P). Um Esc já usado para fechar o mapa (M) não abre a pausa.
    window.addEventListener('keydown', (e) => {
      if (!this.canPause || e.defaultPrevented) return;
      const k = e.key || '';
      if (k === 'Escape' || k === 'p' || k === 'P') { this.toggle(); return; }
      if (!this.isPaused) return;
      const i = TABS.findIndex(([t]) => t === this.tab);
      if (k === 'q' || k === 'Q' || k === 'ArrowLeft') this.setTab(TABS[(i + TABS.length - 1) % TABS.length][0]);
      if (k === 'e' || k === 'E' || k === 'ArrowRight') this.setTab(TABS[(i + 1) % TABS.length][0]);
    });
  }

  /** Próxima/anterior aba (controle: LB/RB ou D-pad ←/→). */
  cycleTab(d) {
    if (!this.isPaused) return;
    const i = TABS.findIndex(([t]) => t === this.tab);
    this.setTab(TABS[(i + d + TABS.length) % TABS.length][0]);
  }

  toggle() {
    if (!this.canPause) return;
    if (this.isPaused) this.resume();
    else this.pause();
  }

  pause() {
    if (!this.canPause) return;
    this.isPaused = true;
    if (this.pauseEl) this.pauseEl.classList.remove('hidden');
    const money = typeof document !== 'undefined' ? document.getElementById('nd-pause-money') : null;
    const hud = typeof document !== 'undefined' ? document.getElementById('money-display') : null;
    if (money && hud) money.textContent = hud.textContent;
    this.setTab(this.tab);
    if (this.minimap && this.mapView) {
      if (this.mapView.zoom === 1) this.minimap.centerView(this.mapView, 2.5); // abre no jogador, como no GTA
      if (this.minimap.bigMapOpen) this.minimap.toggleBigMap(false);
      this.minimap.renderViews();
    }
  }

  resume() {
    this.isPaused = false;
    if (this.pauseEl) this.pauseEl.classList.add('hidden');
    if (this.onResume) this.onResume();
  }

  hide() {
    this.isPaused = false;
    if (this.pauseEl) this.pauseEl.classList.add('hidden');
  }
}
