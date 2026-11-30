// =============================================================================
// Interact — ações de contexto na tecla E (botão X do controle)
// -----------------------------------------------------------------------------
// Cada sistema registra um "provedor" que devolve as ações possíveis perto do jogador
// (dormir, sentar no sofá, ligar a TV, abrir a garagem, entrar numa casa, andar na
// roda-gigante...). A ação mais próxima aparece na dica da tela e roda ao apertar E.
// Candidato: { label, dist, action, priority? }
// =============================================================================

export class Interact {
  constructor() {
    this.providers = [];
    this.best = null;
    this.canAct = () => true;
    this._el = null;
    this._shown = '';
    if (typeof document !== 'undefined' && document.body) {
      const el = document.createElement('div');
      el.id = 'act-hint';
      document.body.appendChild(el);
      this._el = el;
    }
  }

  /** fn(pos) => [candidatos] */
  add(fn) { this.providers.push(fn); return fn; }

  /** rival = distância da porta de veículo mais perto (o veículo ganha se estiver mais perto). */
  update(pos, rival = Infinity) {
    let best = null;
    if (pos && this.canAct()) {
      for (const p of this.providers) {
        const list = p(pos);
        if (!list) continue;
        for (const c of list) {
          if (!c || !(c.dist >= 0)) continue;
          const pr = c.priority || 0, bp = best ? best.priority || 0 : 0;
          if (!best || pr > bp || (pr === bp && c.dist < best.dist)) best = c;
        }
      }
    }
    if (best && !(best.priority > 0) && rival < best.dist) best = null;
    this.best = best;
    const html = best ? `<b>E</b> ${best.label}` : '';
    if (this._el && html !== this._shown) {
      this._shown = html;
      this._el.innerHTML = html;
      this._el.style.display = html ? 'block' : 'none';
    }
    return best;
  }

  /** Roda a melhor ação (se houver e estiver a até maxDist). */
  tryUse(maxDist = Infinity) {
    const b = this.best;
    if (!b || b.dist > maxDist) return false;
    this.best = null;
    b.action();
    return true;
  }
}

/**
 * Tela preta de transição (entrar/sair de casas, dormir). Um único elemento, reaproveitado.
 * run(meio) escurece, chama meio(), espera e clareia. Devolve false se já houver uma rodando.
 */
export class Fader {
  constructor() {
    this.busy = false;
    this.el = null;
    if (typeof document !== 'undefined' && document.body) {
      const el = document.createElement('div');
      el.id = 'nd-fade';
      document.body.appendChild(el);
      this.el = el;
    }
  }

  run(mid, { dur = 450, hold = 350, text = '' } = {}) {
    if (this.busy) return false;
    this.busy = true;
    const el = this.el;
    const done = () => { this.busy = false; };
    if (!el) { try { mid(); } finally { done(); } return true; }
    el.textContent = text;
    el.style.transitionDuration = `${dur}ms`;
    el.classList.add('on');
    setTimeout(() => {
      try { mid(); } catch (e) { console.error('[Fader]', e); }
      setTimeout(() => { el.classList.remove('on'); setTimeout(done, dur); }, hold);
    }, dur);
    return true;
  }
}

/**
 * Duas PointLights criadas no início e nunca removidas (mudar a quantidade de luzes recompila
 * todos os shaders). O sistema que estiver "dentro" (casa do jogador, interior de uma casa)
 * pede as luzes a cada quadro; sem ninguém pedindo, a intensidade vai a zero.
 */
export class LightRig {
  constructor(scene, THREE) {
    this.lights = [];
    for (let i = 0; i < 2; i++) {
      const l = new THREE.PointLight(0xffd7a3, 0, 11, 1.7);
      l.castShadow = false;
      l.position.set(0, -500, 0);
      if (scene) scene.add(l);
      this.lights.push(l);
    }
    this._req = null;
  }

  /**
   * points: [[x,y,z], [x,y,z]] · intensity (candelas, ~10–25 para um cômodo)
   * opts (opcional): { colors: [hex, hex], levels: [0..1, 0..1], distance } — giroflex da polícia
   * (trocar cor/alcance/intensidade não recompila shaders; só a QUANTIDADE de luzes recompila).
   */
  request(points, intensity, opts = null) {
    if (this._req && this._req.intensity >= intensity) return;
    this._req = { points, intensity, opts };
  }

  /** Chamar 1x por quadro depois dos pedidos. */
  apply() {
    const r = this._req;
    this.lights.forEach((l, i) => {
      if (r && r.points[i]) {
        const o = r.opts;
        l.position.set(r.points[i][0], r.points[i][1], r.points[i][2]);
        l.color.setHex(o && o.colors ? o.colors[i] : 0xffd7a3);
        l.distance = o && o.distance ? o.distance : 11;
        const target = r.intensity * (o && o.levels ? o.levels[i] : 1);
        l.intensity += (target - l.intensity) * (o ? 0.6 : 0.2);
      } else {
        l.intensity *= 0.8;
        if (l.intensity < 0.01) l.intensity = 0;
      }
    });
    this._req = null;
  }
}
