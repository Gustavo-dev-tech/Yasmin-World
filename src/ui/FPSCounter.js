// =============================================================================
// FPSCounter — desempenho em tempo real (canto superior, centro).
//   Compacto:  "62 FPS · 16,1 ms"
//   F3:        detalhado (mín/máx de 1 s, % de frames lentos, draw calls, triângulos,
//              geometrias, texturas e programas de shader do renderer)
// Cores: verde ≥ 55 FPS, amarelo ≥ 30, vermelho < 30.
// =============================================================================

export class FPSCounter {
  constructor({ renderer = null } = {}) {
    this.renderer = renderer;
    this.detailed = false;
    this.frames = 0;
    this.acc = 0;
    this.min = Infinity;
    this.max = 0;
    this.slow = 0;
    this.fps = 0;
    this.ms = 0;
    if (typeof document === 'undefined') return;
    const el = document.createElement('div');
    el.id = 'fps-counter';
    el.style.cssText = 'position:fixed;top:6px;left:50%;transform:translateX(-50%);z-index:3000;pointer-events:none;'
      + 'background:rgba(15,23,42,.8);font:700 12px ui-monospace,Consolas,monospace;padding:4px 10px;border-radius:8px;'
      + 'border:1px solid rgba(255,255,255,.15);white-space:pre;text-align:center;color:#22c55e;';
    el.textContent = '-- FPS';
    document.body.appendChild(el);
    this.el = el;
    window.addEventListener('keydown', (e) => {
      if (e.key === 'F3') { e.preventDefault(); this.detailed = !this.detailed; this._render(); }
    });
  }

  /** Chame 1x por frame com o tempo real do frame (s), antes do clamp do delta. */
  update(frameSeconds) {
    if (!(frameSeconds > 0)) return;
    this.frames++;
    this.acc += frameSeconds;
    const inst = 1 / frameSeconds;
    this.min = Math.min(this.min, inst);
    this.max = Math.max(this.max, inst);
    if (frameSeconds > 1 / 30) this.slow++;
    if (this.acc >= 0.5) {
      this.fps = this.frames / this.acc;
      this.ms = (this.acc / this.frames) * 1000;
      this.slowPct = (this.slow / this.frames) * 100;
      this.lastMin = this.min; this.lastMax = this.max;
      this._render();
      this.frames = 0; this.acc = 0; this.min = Infinity; this.max = 0; this.slow = 0;
    }
  }

  _render() {
    if (!this.el) return;
    const f = this.fps;
    this.el.style.color = f >= 55 ? '#22c55e' : f >= 30 ? '#facc15' : '#ef4444';
    let txt = `${Math.round(f)} FPS · ${this.ms.toFixed(1).replace('.', ',')} ms`;
    if (this.detailed) {
      const info = this.renderer && this.renderer.info;
      txt += `\nmín ${Math.round(this.lastMin || 0)} · máx ${Math.round(this.lastMax || 0)} · lentos ${(this.slowPct || 0).toFixed(0)}%`;
      if (info) {
        txt += `\n${info.render.calls} draw calls · ${(info.render.triangles / 1e6).toFixed(2)} M tri`;
        txt += `\n${info.memory.geometries} geo · ${info.memory.textures} tex · ${info.programs ? info.programs.length : '?'} shaders`;
      }
      txt += '\n(F3 para esconder)';
    }
    this.el.textContent = txt;
  }
}
