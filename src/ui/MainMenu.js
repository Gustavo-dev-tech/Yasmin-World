// =============================================================================
// MainMenu — menu inicial (coluna à esquerda sobre a cidade desfocada, estilo GTA)
// JOGAR · GRÁFICOS · CONTROLES · CRÉDITOS. Setas ↑/↓ (ou D-pad) navegam, Enter seleciona.
// Fica escondido até a LoadingScreen terminar (main.js chama show()).
// =============================================================================

export class MainMenu {
  constructor({ onStartGame }) {
    this.onStartGame = onStartGame;
    const $ = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
    this.menuEl = $('main-menu');
    this.btnStart = $('btn-start');
    this.btnControls = $('btn-controls');
    this.btnCredits = $('btn-credits');
    this.btnGraphics = $('btn-graphics');
    this.hintEl = $('nd-menu-hint');

    this.modalControls = $('modal-controls');
    this.modalCredits = $('modal-credits');
    this.modalGraphics = $('modal-graphics');
    this.btnCloseControls = $('btn-close-controls');
    this.btnCloseCredits = $('btn-close-credits');
    this.btnCloseGraphics = $('btn-close-graphics');

    this.isOpen = !!this.menuEl && !this.menuEl.classList.contains('hidden');
    this.items = this.menuEl ? Array.from(this.menuEl.querySelectorAll('.nd-item')) : [];
    this.index = 0;
    this.graphics = null;
    this._bindEvents();
  }

  /** Liga o painel de gráficos (GraphicsSettings) e mostra a placa detectada no rodapé. */
  attachGraphics(graphics) {
    this.graphics = graphics;
    const panel = typeof document !== 'undefined' ? document.getElementById('nd-gfx-menu') : null;
    if (panel) graphics.buildPanel(panel);
    this.refreshGraphicsLabel();
  }

  refreshGraphicsLabel() {
    if (!this.graphics || typeof document === 'undefined') return;
    const small = document.getElementById('nd-menu-gfx');
    if (small) small.textContent = this.graphics.label;
    const gpu = document.getElementById('nd-menu-gpu');
    if (gpu) gpu.textContent = this.graphics.gpuName ? `GPU: ${this.graphics.gpuName.replace(/^ANGLE \(|\)$/g, '')}` : '';
  }

  _open(modal) { if (modal) modal.classList.remove('hidden'); }
  _close(modal) { if (modal) modal.classList.add('hidden'); }
  _modalOpen() {
    return [this.modalControls, this.modalCredits, this.modalGraphics].some((m) => m && !m.classList.contains('hidden'));
  }

  _focus(i) {
    if (!this.items.length) return;
    this.index = (i + this.items.length) % this.items.length;
    this.items.forEach((b, k) => b.classList.toggle('focused', k === this.index));
    if (this.hintEl) this.hintEl.textContent = this.items[this.index].dataset.hint || '';
  }

  _bindEvents() {
    const on = (el, ev, fn) => el && el.addEventListener(ev, fn);
    on(this.btnStart, 'click', () => {
      this.hide();
      if (this.onStartGame) this.onStartGame();
    });
    on(this.btnControls, 'click', () => this._open(this.modalControls));
    on(this.btnCloseControls, 'click', () => this._close(this.modalControls));
    on(this.btnCredits, 'click', () => this._open(this.modalCredits));
    on(this.btnCloseCredits, 'click', () => this._close(this.modalCredits));
    on(this.btnGraphics, 'click', () => { if (this.graphics) this.graphics.refreshPanels(); this._open(this.modalGraphics); });
    on(this.btnCloseGraphics, 'click', () => { this._close(this.modalGraphics); this.refreshGraphicsLabel(); });
    this.items.forEach((b, k) => on(b, 'mouseenter', () => this._focus(k)));

    if (typeof window === 'undefined') return;
    window.addEventListener('keydown', (e) => {
      if (!this.isOpen) return;
      if (this._modalOpen()) {
        if (e.key === 'Escape') { [this.modalControls, this.modalCredits, this.modalGraphics].forEach((m) => this._close(m)); this.refreshGraphicsLabel(); }
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') { e.preventDefault(); this._focus(this.index + 1); }
      else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') { e.preventDefault(); this._focus(this.index - 1); }
      else if (e.key === 'Enter') { e.preventDefault(); if (this.items[this.index]) this.items[this.index].click(); }
    });
  }

  /** Controle: 'up' | 'down' | 'ok' (A) | 'back' (B fecha a janela aberta). */
  pad(action) {
    if (!this.isOpen) return;
    if (this._modalOpen()) {
      if (action === 'back' || action === 'ok') { [this.modalControls, this.modalCredits, this.modalGraphics].forEach((m) => this._close(m)); this.refreshGraphicsLabel(); }
      return;
    }
    if (action === 'down') this._focus(this.index + 1);
    else if (action === 'up') this._focus(this.index - 1);
    else if (action === 'ok' && this.items[this.index]) this.items[this.index].click();
  }

  hide() {
    if (this.menuEl) this.menuEl.classList.add('hidden');
    this.isOpen = false;
    // os painéis de depuração (lil-gui) continuam escondidos até o jogo começar (UIManager)
  }

  show() {
    if (typeof document !== 'undefined') document.body.classList.add('nd-menu-open'); // esconde os painéis lil-gui
    if (this.menuEl) this.menuEl.classList.remove('hidden');
    this.isOpen = true;
    this._focus(0);
    this.refreshGraphicsLabel();
  }
}
