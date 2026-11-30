import * as THREE from 'three';

// =============================================================================
// LoadingScreen — primeira tela: progresso REAL do carregamento
// -----------------------------------------------------------------------------
// Mede o que de fato está baixando:
//  - THREE.DefaultLoadingManager: quantos arquivos (GLB, FBX, texturas, áudio) existem e terminaram;
//  - FileLoader.load (embrulhado): bytes recebidos / total de cada arquivo em andamento.
// Porcentagem = (arquivos prontos + fração dos que estão baixando) / total de arquivos.
// Ela nunca volta para trás (arquivos novos podem entrar na fila no meio do caminho).
// Tem que ser criada ANTES de qualquer loader começar (topo do main.js).
// =============================================================================

const TIPS = [
  'Pressione M para abrir o mapa e marcar um destino no GPS.',
  'Na pausa (Esc) o mapa completo mostra a rota até qualquer lugar.',
  'Pegue as memórias 💎 pela cidade: cada uma vale $100 na loja.',
  'Q saca a arma e o clique esquerdo atira. X recarrega.',
  'Pressione E perto da moto ou do dragão para montar.',
  'C chama o dragão de qualquer lugar da cidade.',
  'T conversa com os pedestres. Eles fogem se você sacar uma arma.',
  'Modos gráficos: Leve, Médio, Hard, Ultra ou Automático (menu e pausa).',
  'F3 mostra os detalhes de desempenho (FPS, draw calls).',
];

const fmtMB = (b) => `${(b / 1048576).toFixed(b > 10485760 ? 0 : 1)} MB`;

export class LoadingScreen {
  constructor({ manager = THREE.DefaultLoadingManager } = {}) {
    this.manager = manager;
    this.total = 0;
    this.loaded = 0;
    this.failed = 0;
    this.files = new Map();   // url -> { loaded, total }
    this.pct = 0;
    this.done = false;
    this.current = '';
    this.onDone = null;
    this._start = typeof performance !== 'undefined' ? performance.now() : 0;
    this._tip = 0;
    this._hook();
    this._buildDOM();
    this._tick = this._tick.bind(this);
    if (typeof requestAnimationFrame !== 'undefined') requestAnimationFrame(this._tick);
  }

  // ----------------------------------------------------------------- medição
  _hook() {
    const m = this.manager;
    const prev = { progress: m.onProgress, load: m.onLoad, error: m.onError };
    // o LoadingManager só informa o total no 1º arquivo (onStart): contamos a fila aqui
    const itemStart = m.itemStart.bind(m), itemEnd = m.itemEnd.bind(m);
    m.itemStart = (url) => { this.total++; this.current = url; itemStart(url); };
    m.itemEnd = (url) => { this.loaded++; itemEnd(url); };
    m.onProgress = (url, loaded, total) => {
      const f = this.files.get(url);
      if (f) f.loaded = f.total = Math.max(f.total, f.loaded, 1);
      this.current = url;
      prev.progress && prev.progress(url, loaded, total);
    };
    m.onError = (url) => { this.failed++; this.current = url; prev.error && prev.error(url); };
    // A fila pode esvaziar por um instante entre carregamentos encadeados (modelo -> texturas):
    // só termina se continuar vazia por 0,8 s.
    m.onLoad = () => {
      prev.load && prev.load();
      clearTimeout(this._doneTimer);
      this._doneTimer = setTimeout(() => { if (this.loaded >= this.total) this._finish(); }, 800);
    };

    // bytes por arquivo (GLTFLoader, FBXLoader, AudioLoader... usam FileLoader por baixo)
    const proto = THREE.FileLoader.prototype;
    if (!proto.__ndLoadingWrapped) {
      const orig = proto.load;
      const self = this;
      proto.load = function (url, onLoad, onProgress, onError) {
        const key = this.manager && this.manager.resolveURL ? this.manager.resolveURL(url) : url;
        const rec = { loaded: 0, total: 0 };
        self.files.set(key, rec);
        return orig.call(this, url, onLoad, (e) => {
          if (e && e.lengthComputable !== false) { rec.loaded = e.loaded || 0; rec.total = e.total || rec.total; }
          self.current = key;
          if (onProgress) onProgress(e);
        }, onError);
      };
      proto.__ndLoadingWrapped = true;
    }
  }

  /** 0..100, monotônico. */
  progress() {
    if (this.done) return 100;
    let partial = 0;
    for (const f of this.files.values()) if (f.total > 0 && f.loaded < f.total) partial += f.loaded / f.total;
    const total = Math.max(1, this.total);
    const raw = ((this.loaded + Math.min(partial, total - this.loaded)) / total) * 100;
    this.pct = Math.max(this.pct, Math.min(99, raw));
    return this.pct;
  }

  bytes() {
    let l = 0, t = 0;
    for (const f of this.files.values()) { l += Math.min(f.loaded, f.total || f.loaded); t += f.total || f.loaded; }
    return { loaded: l, total: t };
  }

  // -------------------------------------------------------------------- DOM
  _buildDOM() {
    if (typeof document === 'undefined') return;
    const el = document.createElement('div');
    el.id = 'nd-loading';
    el.innerHTML = `
      <div class="ndl-center">
        <div class="ndl-emblem">🐉</div>
        <h1 class="ndl-title">NOVA DRACÔNIA</h1>
        <div class="ndl-sub">Império de Cinzas e Fogo</div>
      </div>
      <div class="ndl-bottom">
        <div class="ndl-row"><span class="ndl-status">Preparando o mundo…</span><span class="ndl-pct">0%</span></div>
        <div class="ndl-bar"><div class="ndl-fill"></div><div class="ndl-glow"></div></div>
        <div class="ndl-row ndl-small"><span class="ndl-file">&nbsp;</span><span class="ndl-bytes"></span></div>
        <div class="ndl-tip"></div>
        <button class="ndl-skip" style="display:none">Continuar mesmo assim</button>
      </div>`;
    document.body.appendChild(el);
    document.body.classList.add('nd-menu-open'); // esconde os painéis lil-gui durante o loading e o menu
    this.el = el;
    this.$ = (s) => el.querySelector(s);
    this.$('.ndl-skip').addEventListener('click', () => this._finish(true));
  }

  _tick(now) {
    if (!this.el || this._closed) return;
    const pct = this.progress();
    const b = this.bytes();
    this.$('.ndl-fill').style.width = `${pct.toFixed(1)}%`;
    this.$('.ndl-glow').style.left = `${pct.toFixed(1)}%`;
    this.$('.ndl-pct').textContent = `${Math.floor(pct)}%`;
    const name = this.current ? decodeURIComponent(this.current.split('/').pop().split('?')[0]) : '';
    const f = this.current ? this.files.get(this.current) : null;
    this.$('.ndl-file').textContent = this.done ? 'Tudo pronto!' : name
      ? `Carregando ${name}${f && f.total ? ` · ${fmtMB(f.loaded)} de ${fmtMB(f.total)}` : ''}` : 'Iniciando…';
    this.$('.ndl-bytes').textContent = `${Math.min(this.loaded, this.total)} / ${this.total} arquivos${b.total ? ` · ${fmtMB(b.loaded)} de ${fmtMB(b.total)}` : ''}`;
    this.$('.ndl-status').textContent = this.done ? 'Mundo carregado' : pct < 25 ? 'Construindo a cidade…'
      : pct < 55 ? 'Carregando personagens e animações…' : pct < 85 ? 'Carregando o castelo, o dragão e os veículos…' : 'Últimos detalhes…';
    const elapsed = (now - this._start) / 1000;
    const tipIdx = Math.floor(elapsed / 5) % TIPS.length;
    if (tipIdx !== this._tip || !this.$('.ndl-tip').textContent) { this._tip = tipIdx; this.$('.ndl-tip').textContent = `💡 ${TIPS[tipIdx]}`; }
    if (elapsed > 45 && !this.done) this.$('.ndl-skip').style.display = 'inline-block';
    if (this.failed) this.$('.ndl-skip').textContent = `Continuar (${this.failed} arquivo(s) falharam)`;
    requestAnimationFrame(this._tick);
  }

  _finish(force = false) {
    if (this.done && !force) return;
    this.done = true;
    this.pct = 100;
    if (!this.el) { if (this.onDone) this.onDone(); return; }
    this.$('.ndl-fill').style.width = '100%';
    this.$('.ndl-pct').textContent = '100%';
    setTimeout(() => {
      this.el.classList.add('ndl-out');
      setTimeout(() => { this._closed = true; this.el.style.display = 'none'; }, 700);
      if (this.onDone) { const cb = this.onDone; this.onDone = null; cb(); }
    }, force ? 0 : 450);
  }

  /** Chama fn quando terminar (ou na hora, se já terminou). */
  whenDone(fn) {
    if (this.done && this._closed !== undefined) { fn(); return; }
    if (this.done) { setTimeout(fn, 500); return; }
    const prev = this.onDone;
    this.onDone = () => { if (prev) prev(); fn(); };
  }
}
