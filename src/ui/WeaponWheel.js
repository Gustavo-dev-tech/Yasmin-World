// =============================================================================
// WeaponWheel — roda de armas do GTA V
// -----------------------------------------------------------------------------
// Segure TAB (ou LB no controle): o mundo entra em câmera lenta e fica em preto e branco
// (o WeaponSystem cuida disso), a roda aparece e o mouse/analógico direito escolhe a
// categoria. Roda do mouse / Q / E trocam a arma dentro da categoria. Soltar TAB equipa.
// Clique também equipa na hora.
// =============================================================================

const SVGNS = 'http://www.w3.org/2000/svg';

export class WeaponWheel {
  /**
   * @param o { slots: [{ id, label }], items: (slotId) => [{ type, name, icon, ammo }],
   *            current: () => type|null, onSelect: (type|null) => void }
   */
  constructor(o) {
    this.slots = o.slots;
    this.items = o.items;
    this.current = o.current;
    this.onSelect = o.onSelect;
    this.isOpen = false;
    this.hover = 0;
    this.sub = {};        // índice escolhido dentro de cada categoria
    this._build();
  }

  _build() {
    if (typeof document === 'undefined') return;
    const el = document.createElement('div');
    el.id = 'weapon-wheel';
    el.className = 'ww hidden';
    const n = this.slots.length, R = 230, r0 = 92;
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('viewBox', '-250 -250 500 500');
    svg.classList.add('ww-svg');
    this._segs = [];
    for (let i = 0; i < n; i++) {
      const a0 = -Math.PI / 2 + (i - 0.5) * (2 * Math.PI / n) + 0.012;
      const a1 = -Math.PI / 2 + (i + 0.5) * (2 * Math.PI / n) - 0.012;
      const p = (a, rad) => `${(Math.cos(a) * rad).toFixed(1)} ${(Math.sin(a) * rad).toFixed(1)}`;
      const path = document.createElementNS(SVGNS, 'path');
      path.setAttribute('d', `M ${p(a0, r0)} L ${p(a0, R)} A ${R} ${R} 0 0 1 ${p(a1, R)} L ${p(a1, r0)} A ${r0} ${r0} 0 0 0 ${p(a0, r0)} Z`);
      path.classList.add('ww-seg');
      svg.appendChild(path);
      this._segs.push(path);
    }
    el.appendChild(svg);
    this._labels = this.slots.map((s, i) => {
      const a = -Math.PI / 2 + i * (2 * Math.PI / n);
      const lab = document.createElement('div');
      lab.className = 'ww-slot';
      lab.style.left = `calc(50% + ${(Math.cos(a) * 161).toFixed(0)}px)`;
      lab.style.top = `calc(50% + ${(Math.sin(a) * 161).toFixed(0)}px)`;
      lab.innerHTML = '<span class="ww-icon"></span><span class="ww-name"></span><span class="ww-ammo"></span>';
      el.appendChild(lab);
      return lab;
    });
    const center = document.createElement('div');
    center.className = 'ww-center';
    center.innerHTML = '<div class="ww-cat"></div><div class="ww-title"></div><div class="ww-sub"></div><div class="ww-hint">Mouse escolhe · Roda/Q/E troca · solte TAB</div>';
    el.appendChild(center);
    document.body.appendChild(el);
    this.el = el;
    this._center = center;

    window.addEventListener('mousemove', (e) => {
      if (!this.isOpen) return;
      const dx = e.clientX - window.innerWidth / 2, dy = e.clientY - window.innerHeight / 2;
      if (Math.hypot(dx, dy) < 40) return; // zona morta no centro
      this.pickAngle(Math.atan2(dy, dx));
    });
    window.addEventListener('wheel', (e) => { if (this.isOpen) { e.preventDefault(); this.cycle(e.deltaY > 0 ? 1 : -1); } }, { passive: false });
    el.addEventListener('mousedown', (e) => { if (this.isOpen && e.button === 0) { this.close(true); } });
  }

  /** Escolhe a categoria por um ângulo de tela (0 = direita, sentido horário). */
  pickAngle(angle) {
    const n = this.slots.length;
    let a = angle + Math.PI / 2; // 0 = topo
    a = ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const i = Math.round(a / (2 * Math.PI / n)) % n;
    if (i !== this.hover) { this.hover = i; this.render(); }
  }

  cycle(dir) {
    const slot = this.slots[this.hover];
    const list = this.items(slot.id);
    if (list.length < 2) return;
    this.sub[slot.id] = ((this.sub[slot.id] || 0) + dir + list.length) % list.length;
    this.render();
  }

  selected() {
    const slot = this.slots[this.hover];
    const list = this.items(slot.id);
    if (!list.length) return { slot, item: null, empty: slot.id !== 'desarmado' };
    const item = list[Math.min(list.length - 1, this.sub[slot.id] || 0)];
    return { slot, item, empty: false };
  }

  open() {
    if (this.isOpen) return;
    this.isOpen = true;
    // abre na categoria da arma atual
    const cur = this.current();
    const idx = this.slots.findIndex((s) => this.items(s.id).some((it) => it.type === cur));
    this.hover = cur ? Math.max(0, idx) : 0;
    if (cur && idx >= 0) {
      const list = this.items(this.slots[idx].id);
      this.sub[this.slots[idx].id] = Math.max(0, list.findIndex((it) => it.type === cur));
    }
    if (this.el) this.el.classList.remove('hidden');
    this.render();
  }

  /** Fecha; se apply, equipa a seleção (categoria vazia não troca). */
  close(apply = true) {
    if (!this.isOpen) return null;
    this.isOpen = false;
    if (this.el) this.el.classList.add('hidden');
    const sel = this.selected();
    if (!apply || sel.empty) return null;
    const type = sel.item ? sel.item.type : null;
    if (this.onSelect) this.onSelect(type);
    return type;
  }

  render() {
    if (!this.el) return;
    this.slots.forEach((s, i) => {
      const list = this.items(s.id);
      const has = list.length > 0 || s.id === 'desarmado';
      const pick = list[Math.min(list.length - 1, this.sub[s.id] || 0)];
      this._segs[i].classList.toggle('on', i === this.hover);
      this._segs[i].classList.toggle('empty', !has);
      const lab = this._labels[i];
      lab.classList.toggle('on', i === this.hover);
      lab.classList.toggle('empty', !has);
      lab.querySelector('.ww-icon').textContent = s.id === 'desarmado' ? '✊' : pick ? pick.icon : s.icon || '·';
      lab.querySelector('.ww-name').textContent = s.id === 'desarmado' ? 'Desarmado' : pick ? pick.name : s.label;
      lab.querySelector('.ww-ammo').textContent = pick && pick.ammo ? pick.ammo : list.length > 1 ? `${list.length} armas` : '';
    });
    const sel = this.selected();
    this._center.querySelector('.ww-cat').textContent = sel.slot.label.toUpperCase();
    this._center.querySelector('.ww-title').textContent = sel.slot.id === 'desarmado' ? 'Desarmado' : sel.item ? sel.item.name : 'Vazio — compre no ARSENAL';
    const list = this.items(sel.slot.id);
    this._center.querySelector('.ww-sub').textContent = sel.item && sel.item.ammo
      ? `${sel.item.ammo}${list.length > 1 ? ` · ${(this.sub[sel.slot.id] || 0) + 1}/${list.length}` : ''}` : '';
  }
}
