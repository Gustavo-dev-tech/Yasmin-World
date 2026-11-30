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

  /** Rodada 14.2: nome da placa que o navegador está usando e se é renderização por software. */
  setGPU(name, software) {
    this.gpuName = name || '(desconhecida)';
    this.software = !!software;
    if (software && typeof document !== 'undefined' && !document.getElementById('gpu-warning')) {
      const w = document.createElement('div');
      w.id = 'gpu-warning';
      w.style.cssText = 'position:fixed;top:44px;left:50%;transform:translateX(-50%);z-index:3001;max-width:640px;'
        + 'background:rgba(127,29,29,.95);color:#fff;font:600 13px system-ui,sans-serif;padding:10px 14px;border-radius:10px;'
        + 'border:1px solid #fca5a5;line-height:1.45;pointer-events:auto;';
      w.innerHTML = '⚠️ <b>O navegador NÃO está usando a placa de vídeo</b> (renderização por software: '
        + `<code>${String(this.gpuName).replace(/[<>&]/g, '')}</code>). Por isso o jogo fica em 1–3 FPS.<br>`
        + '1) Chrome/Edge → Configurações → Sistema → ligue <b>"Usar aceleração gráfica quando disponível"</b> e reinicie o navegador.<br>'
        + '2) Abra <b>chrome://gpu</b> (ou edge://gpu): "WebGL" precisa estar "Hardware accelerated".<br>'
        + '3) Windows → Configurações → Sistema → Tela → Gráficos → navegador → <b>Alto desempenho</b> (a RX 7600).<br>'
        + '4) Atualize o driver AMD (Adrenalin). <span style="opacity:.7">(clique para fechar)</span>';
      w.addEventListener('click', () => { w.style.display = 'none'; });
      document.body.appendChild(w);
    }
    this._render();
  }

  _render() {
    if (!this.el) return;
    const f = this.fps;
    this.el.style.color = f >= 55 ? '#22c55e' : f >= 30 ? '#facc15' : '#ef4444';
    let txt = `${Math.round(f)} FPS · ${this.ms.toFixed(1).replace('.', ',')} ms`;
    if (this.software) txt += ' · ⚠ SEM GPU';
    if (this.detailed) {
      const info = this.renderer && this.renderer.info;
      txt += `\nmín ${Math.round(this.lastMin || 0)} · máx ${Math.round(this.lastMax || 0)} · lentos ${(this.slowPct || 0).toFixed(0)}%`;
      if (this.gpuName) txt += `\nGPU: ${String(this.gpuName).slice(0, 70)}`;
      if (info) {
        txt += `\n${info.render.calls} draw calls · ${(info.render.triangles / 1e6).toFixed(2)} M tri`;
        txt += `\n${info.memory.geometries} geo · ${info.memory.textures} tex · ${info.programs ? info.programs.length : '?'} shaders`;
      }
      const P = this.profiler;
      if (P && P.last.length) {
        txt += `\nCPU por quadro: ${P.frameMs.toFixed(1)} ms (o resto até ${this.ms.toFixed(0)} ms = espera da GPU/navegador)`;
        for (const r of P.top(10)) txt += `\n  ${r.label.padEnd(12)} ${r.ms.toFixed(1).padStart(6)} ms`;
      }
      txt += '\n(F3 para esconder)';
    }
    this.el.textContent = txt;
    this.el.style.textAlign = this.detailed ? 'left' : 'center';
  }
}
