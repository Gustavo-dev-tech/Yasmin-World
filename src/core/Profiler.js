// =============================================================================
// Profiler — quanto tempo de CPU cada sistema gasta por quadro (painel F3)
// -----------------------------------------------------------------------------
// wrap(obj, 'update', 'veículos') troca o método por uma versão que mede o tempo com
// performance.now() (custo desprezível). A cada ~0,5 s guarda a média por quadro (ms) de cada
// sistema; o FPSCounter mostra os mais pesados. "render" = tempo da CPU montando e enviando o
// quadro para a placa (com a GPU de verdade costuma ser 2–8 ms; com renderização por software,
// SwiftShader, vira centenas de ms).
// =============================================================================

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export class Profiler {
  constructor() {
    this.acc = new Map();
    this.frames = 0;
    this.t0 = now();
    this.last = [];          // [{ label, ms }] média por quadro, do mais pesado para o mais leve
    this.frameMs = 0;        // média do quadro inteiro (CPU, do começo ao fim do animate)
    this._frameStart = 0;
    this._frameAcc = 0;
  }

  /** Mede todas as chamadas de obj[method] com o rótulo dado. Retorna true se embrulhou. */
  wrap(obj, method, label) {
    const f = obj && obj[method];
    if (typeof f !== 'function' || f.__prof) return false;
    const self = this;
    const g = function profiled(...args) {
      const t = now();
      try { return f.apply(this, args); } finally { self.add(label, now() - t); }
    };
    g.__prof = true;
    obj[method] = g;
    return true;
  }

  add(label, ms) { this.acc.set(label, (this.acc.get(label) || 0) + ms); }

  beginFrame() { this._frameStart = now(); }

  endFrame() {
    if (this._frameStart) this._frameAcc += now() - this._frameStart;
    this.frames++;
    if (now() - this.t0 < 500) return;
    const n = Math.max(1, this.frames);
    this.last = [...this.acc.entries()].map(([label, ms]) => ({ label, ms: ms / n })).sort((a, b) => b.ms - a.ms);
    this.frameMs = this._frameAcc / n;
    this.acc.clear();
    this.frames = 0;
    this._frameAcc = 0;
    this.t0 = now();
  }

  top(k = 8) { return this.last.slice(0, k); }
}

/** Renderização por software (sem a placa de vídeo)? */
export function isSoftwareGPU(name = '') {
  return /swiftshader|llvmpipe|software|basic render|microsoft basic|softpipe/i.test(String(name));
}
