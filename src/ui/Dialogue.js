// =============================================================================
// Dialogue — conversas com LEGENDA e 2 respostas opostas (estilo GTA VI)
// -----------------------------------------------------------------------------
// say(quem, texto)         mostra a fala como legenda (sem balão) pelo tempo de leitura;
//                          Enter/Espaço/clique pula.
// choose([a, b])           mostra duas respostas, uma de cada jeito (ex.: gentil × grossa).
//                          Escolha com 1/2, ←/→ + Enter, clique, ou X/B no controle.
//                          Se o tempo acabar, vale a opção padrão (ou a primeira).
// Enquanto aberto: o jogador não anda nem saca arma (o main.js consulta isOpen).
// =============================================================================

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Dialogue {
  constructor() {
    this.isOpen = false;
    this.optEls = [];        // botões das respostas (vazio sem DOM: testes em Node)
    this.speed = 1;          // > 1 acelera falas e prazo (testes)
    this._skip = null;
    this._pick = null;
    this._sel = 0;
    this._opts = null;
    this._padPrev = [];
    this._build();
    this._bind();
  }

  _build() {
    if (typeof document === 'undefined' || !document.body) return;
    const el = document.createElement('div');
    el.id = 'dlg';
    el.innerHTML = `
      <div class="dlg-sub"><b class="dlg-who"></b><span class="dlg-text"></span></div>
      <div class="dlg-choices">
        <button class="dlg-opt" data-i="0"><kbd>1</kbd><em></em><span></span></button>
        <button class="dlg-opt" data-i="1"><kbd>2</kbd><em></em><span></span></button>
      </div>
      <div class="dlg-timer"><i></i></div>`;
    document.body.appendChild(el);
    this.el = el;
    this.whoEl = el.querySelector('.dlg-who');
    this.textEl = el.querySelector('.dlg-text');
    this.choicesEl = el.querySelector('.dlg-choices');
    this.optEls = [...el.querySelectorAll('.dlg-opt')];
    this.timerEl = el.querySelector('.dlg-timer i');
    this.optEls.forEach((b, i) => b.addEventListener('click', (e) => { e.stopPropagation(); this.pick(i); }));
    el.addEventListener('click', () => this.skip());
  }

  _bind() {
    if (typeof window === 'undefined') return;
    window.addEventListener('keydown', (e) => {
      if (!this.isOpen) return;
      const k = e.key || '';
      if (this._pick) {
        if (k === '1') { e.preventDefault(); this.pick(0); }
        else if (k === '2') { e.preventDefault(); this.pick(1); }
        else if (k === 'ArrowLeft' || k === 'ArrowRight') { e.preventDefault(); this._select(k === 'ArrowLeft' ? 0 : 1); }
        else if (k === 'Enter') { e.preventDefault(); this.pick(this._sel); }
        return;
      }
      if (k === 'Enter' || k === ' ') { e.preventDefault(); this.skip(); }
    }, true);
  }

  /** Controle: X = resposta da esquerda, B = da direita, A = pula a fala. Chamar 1x por quadro. */
  pollGamepad(pad) {
    if (!this.isOpen || !pad || !pad.buttons) return;
    const now = pad.buttons.map((b) => !!(b && b.pressed));
    const down = (i) => now[i] && !this._padPrev[i];
    if (this._pick) { if (down(2)) this.pick(0); else if (down(1)) this.pick(1); }
    else if (down(0)) this.skip();
    this._padPrev = now;
  }

  _show(on) {
    this.isOpen = on;
    if (this.el) this.el.classList.toggle('on', on);
  }

  _select(i) {
    this._sel = i;
    this.optEls.forEach((b, k) => b.classList.toggle('sel', k === i));
  }

  open() { this._show(true); }

  close() {
    this._show(false);
    if (this.choicesEl) this.choicesEl.classList.remove('on');
    if (this._pick) { const p = this._pick; this._pick = null; p(-1); }
    if (this._skip) { const s = this._skip; this._skip = null; s(); }
  }

  /** Fala em legenda. Resolve quando o tempo de leitura acaba (ou o jogador pula). */
  async say(who, text, secs = null) {
    this._show(true);
    if (this.choicesEl) this.choicesEl.classList.remove('on');
    if (this.whoEl) { this.whoEl.textContent = who ? `${who}:` : ''; this.whoEl.style.display = who ? '' : 'none'; }
    if (this.textEl) this.textEl.textContent = text;
    this.lastLine = { who, text };
    const dur = secs ?? Math.min(6.5, 1.6 + String(text).length * 0.055);
    await new Promise((resolve) => {
      let done = false;
      const fin = () => { if (!done) { done = true; this._skip = null; resolve(); } };
      this._skip = fin;
      sleep((dur * 1000) / this.speed).then(fin);
    });
  }

  /**
   * Duas respostas opostas. opts: [{ text, tone }, { text, tone }] (tone: 'Gentil', 'Grosso', ...)
   * @returns índice escolhido (0/1), o padrão se o tempo acabar, ou -1 se a conversa foi fechada
   */
  async choose(opts, { timeout = 15, defaultIndex = 0, prompt = null } = {}) {
    this._show(true);
    this._opts = opts;
    if (prompt !== null && this.textEl) this.textEl.textContent = prompt;
    this.optEls.forEach((b, i) => {
      const o = opts[i] || { text: '', tone: '' };
      b.querySelector('em').textContent = o.tone || '';
      b.querySelector('span').textContent = o.text;
      b.dataset.tone = (o.tone || '').toLowerCase();
    });
    this._select(0);
    if (this.choicesEl) this.choicesEl.classList.add('on');
    const t0 = Date.now();
    const result = await new Promise((resolve) => {
      let done = false;
      this._pick = (i) => { if (done) return; done = true; this._pick = null; resolve(i); };
      const tick = () => {
        if (done) return;
        const k = Math.max(0, 1 - (Date.now() - t0) / ((timeout * 1000) / this.speed));
        if (this.timerEl) this.timerEl.style.width = `${(k * 100).toFixed(1)}%`;
        if (k <= 0) { this.pick(defaultIndex); return; }
        setTimeout(tick, Math.max(5, 100 / this.speed));
      };
      tick();
    });
    if (this.choicesEl) this.choicesEl.classList.remove('on');
    this.lastChoice = result;
    return result;
  }

  /** Escolhe uma resposta (teclado, clique, controle ou testes). */
  pick(i) { if (this._pick) this._pick(i); }

  /** Pula a fala atual. */
  skip() { if (this._skip) this._skip(); }
}
