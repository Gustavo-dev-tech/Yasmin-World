import * as THREE from 'three';

class RoadSelection {
  constructor(roads, route) {
    this.roads = roads;
    this.route = route;
    this.kind = 'estrada';
    this.isRoundabout = route.kind === 'roundabout';
    this.canTransform = this.isRoundabout;
    this.canClone = false;
    this.canSplit = false;
    this.id = `estrada#${route.id}`;
    this.label = this.isRoundabout
      ? `Rotatória #${route.id} (Raio ${route.radius.toFixed(1)}m)`
      : `Rota #${route.id} · ${route.type} · ${route.width}m`;
    this.rotDeg = 0;
    this._baseRadius = route.radius || 40;
  }

  get x() {
    if (this.isRoundabout) return this.route.cx || 0;
    const b = this.route.bbox;
    return (b.minX + b.maxX) / 2;
  }

  get z() {
    if (this.isRoundabout) return this.route.cz || 0;
    const b = this.route.bbox;
    return (b.minZ + b.maxZ) / 2;
  }

  get scale() {
    if (this.isRoundabout) return (this.route.radius || 40) / this._baseRadius;
    return 1;
  }

  get hidden() { return !!this.route.hidden; }

  setTransform({ x, z, scale } = {}) {
    if (!this.isRoundabout) return;
    const cx = x !== undefined ? x : this.route.cx;
    const cz = z !== undefined ? z : this.route.cz;
    const radius = scale !== undefined ? Math.max(6, this._baseRadius * scale) : this.route.radius;
    this.roads.updateRoundabout(this.route.id, { cx, cz, radius });
    this.label = `Rotatória #${this.route.id} (Raio ${this.route.radius.toFixed(1)}m)`;
  }

  setHidden(hidden) {
    if (hidden) this.roads.hideRoute(this.route.id);
    else this.roads.showRoute(this.route.id);
  }

  reset() {
    this.roads.showRoute(this.route.id);
  }

  isModified() { return this.hidden; }
  toOverride() { return null; }

  getBounds(out) {
    out.makeEmpty();
    if (this.hidden) return out;
    const b = this.route.bbox, m = this.route.width / 2 + 1;
    if (!Number.isFinite(b.minX)) return out;
    out.min.set(b.minX - m, -2, b.minZ - m);
    out.max.set(b.maxX + m, 6, b.maxZ + m);
    return out;
  }
}

export class InstanceEditor {
  constructor({ scene, sources = [], roads = null } = {}) {
    this.scene = scene;
    this.sources = sources;
    this.roads = roads;

    this.selected = null;
    this.selectedSource = null;
    this._dragging = null;
    this._clipboard = null;
    this._lastCursorXZ = null;

    this._sliderPreState = null;
    this._sliderTimer = null;

    this._gui = null;
    this._folder = null;
    this._guiBuilt = false;
    this._ui = { info: 'nenhum elemento selecionado', x: 0, z: 0, rotDeg: 0, scale: 1, scaleY: 1 };
    this._ctrl = {};
    this._box = new THREE.Box3();

    this._hl = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      new THREE.LineBasicMaterial({
        color: 0xffb300,
        depthTest: false,
        transparent: true,
        opacity: 0.95,
        toneMapped: false,
      })
    );
    this._hl.renderOrder = 1001;
    this._hl.frustumCulled = false;
    this._hl.visible = false;
    this._hl.name = 'InstanceEditorSelection';
    if (scene) scene.add(this._hl);
  }

  _pushUndo(label, undoFn, redoFn = null) {
    if (this.roads && typeof this.roads.pushUndo === 'function') {
      this.roads.pushUndo(label, undoFn, redoFn);
    }
  }

  _captureElementState(el) {
    if (!el) return null;
    return {
      x: el.x,
      z: el.z,
      rotDeg: el.rotDeg || 0,
      scale: el.scale || 1,
      scaleY: el.scaleY || 1,
      hidden: !!el.hidden,
    };
  }

  _restoreElementState(el, st) {
    if (!el || !st) return;
    el.setHidden(st.hidden);
    if (el.canTransform) {
      el.setTransform({ x: st.x, z: st.z, rotDeg: st.rotDeg, scale: st.scale, scaleY: st.scaleY });
    }
    this.select(el);
  }

  // ===========================================================================
  // PICKING & MOUSE DRAG
  // ===========================================================================

  handlePointerDown(e, raycaster) {
    const pGround = this.roads ? this.roads._pickGroundAnalytic() : null;
    if (pGround) this._lastCursorXZ = { x: pGround.x, z: pGround.z };

    const picked = this.pick(raycaster);
    if (picked) {
      this.select(picked.el, picked.source);
      if (picked.el.canTransform && pGround) {
        this._dragging = {
          el: picked.el,
          preState: this._captureElementState(picked.el),
          moved: false,
          offsetX: picked.el.x - pGround.x,
          offsetZ: picked.el.z - pGround.z,
          pointerId: e.pointerId,
        };
      }
      return true;
    }

    if (this.roads && pGround) {
      const route = this.roads.pickRoute(pGround.x, pGround.z, 0.5);
      if (route) {
        const rs = new RoadSelection(this.roads, route);
        this.select(rs, null);
        if (rs.canTransform) {
          this._dragging = {
            el: rs,
            preState: this._captureElementState(rs),
            moved: false,
            offsetX: rs.x - pGround.x,
            offsetZ: rs.z - pGround.z,
            pointerId: e.pointerId,
          };
        }
        return true;
      }
    }

    this.deselect();
    return true;
  }

  handlePointerMove() {
    const pGround = this.roads ? this.roads._pickGroundAnalytic() : null;
    if (pGround) this._lastCursorXZ = { x: pGround.x, z: pGround.z };

    if (!this._dragging) return false;
    if (!pGround) return true;

    const { el, offsetX, offsetZ } = this._dragging;
    if (el && el.canTransform) {
      const nx = pGround.x + offsetX;
      const nz = pGround.z + offsetZ;
      if (Math.abs(nx - el.x) > 1e-3 || Math.abs(nz - el.z) > 1e-3) {
        this._dragging.moved = true;
        el.setTransform({ x: nx, z: nz });
        this._syncGUI();
        this._refreshHighlight();
      }
    }
    return true;
  }

  handlePointerUp() {
    if (!this._dragging) return false;
    const { el, preState, moved } = this._dragging;
    this._dragging = null;

    if (moved && el && preState) {
      const postState = this._captureElementState(el);
      this._pushUndo(
        `Mover ${el.label}`,
        () => this._restoreElementState(el, preState),
        () => this._restoreElementState(el, postState)
      );
    }
    return true;
  }

  handleKeyDown(e) {
    const key = (e.key || '').toLowerCase();
    const ctrl = e.ctrlKey || e.metaKey;

    if (ctrl && key === 'z' && !e.shiftKey) {
      if (this.roads) this.roads.undo();
      e.preventDefault();
      return true;
    }
    if (ctrl && (key === 'y' || (key === 'z' && e.shiftKey))) {
      if (this.roads) this.roads.redo();
      e.preventDefault();
      return true;
    }

    if (key === 'delete' || key === 'backspace') {
      this.removeSelected();
      e.preventDefault();
      return true;
    }

    if (ctrl && key === 'd') {
      this.duplicateSelected();
      e.preventDefault();
      return true;
    }
    if (ctrl && key === 'c') {
      this.copySelected();
      e.preventDefault();
      return true;
    }
    if (ctrl && key === 'x') {
      this.cutSelected();
      e.preventDefault();
      return true;
    }
    if (ctrl && key === 'v') {
      this.pasteClipboard();
      e.preventDefault();
      return true;
    }
    if (!ctrl && key === 'k') {
      this.splitSelected();
      e.preventDefault();
      return true;
    }
    return false;
  }

  pick(raycaster) {
    let best = null;
    for (const src of this.sources) {
      const api = src.api;
      const targets = api.getPickTargets ? api.getPickTargets() : null;
      if (!targets) continue;

      const hits = [];
      if (targets.instanced && targets.instanced.length) {
        hits.push(...raycaster.intersectObjects(targets.instanced, false));
      }
      if (targets.objects && targets.objects.length) {
        hits.push(...raycaster.intersectObjects(targets.objects, true));
      }
      hits.sort((a, b) => a.distance - b.distance);

      for (const hit of hits) {
        const el = api.resolvePick(hit);
        if (!el || el.hidden) continue;
        if (!best || hit.distance < best.distance) {
          best = { el, source: src, distance: hit.distance };
        }
        break;
      }
    }
    return best;
  }

  _findSourceForElement(el) {
    if (!el) return null;
    for (const src of this.sources) {
      if (src.api && typeof src.api.getEditables === 'function') {
        if (src.api.getEditables().includes(el)) return src;
      }
    }
    return null;
  }

  // ===========================================================================
  // SELEÇÃO / AÇÕES COM SUPORTE A CTRL+Z E CTRL+Y
  // ===========================================================================

  select(element, source = null) {
    this.selected = element;
    this.selectedSource = source || this._findSourceForElement(element);
    this._syncGUI();
    this._refreshHighlight();
  }

  deselect() {
    this.selected = null;
    this.selectedSource = null;
    this._dragging = null;
    this._hl.visible = false;
    this._syncGUI();
  }

  removeSelected() {
    const el = this.selected;
    if (!el || el.hidden) return;
    const pre = this._captureElementState(el);
    el.setHidden(true);
    const post = this._captureElementState(el);
    this._pushUndo(
      `Remover ${el.label}`,
      () => this._restoreElementState(el, pre),
      () => this._restoreElementState(el, post)
    );
    this._syncGUI();
    this._refreshHighlight();
  }

  restoreSelected() {
    const el = this.selected;
    if (!el) return;
    const pre = this._captureElementState(el);
    el.reset();
    const post = this._captureElementState(el);
    this._pushUndo(
      `Restaurar ${el.label}`,
      () => this._restoreElementState(el, pre),
      () => this._restoreElementState(el, post)
    );
    this._syncGUI();
    this._refreshHighlight();
  }

  copySelected() {
    const el = this.selected;
    const source = this.selectedSource || this._findSourceForElement(el);
    if (!el || !source || !source.api.cloneEditable) {
      console.warn('[InstanceEditor] Selecione um prédio, árvore ou objeto da cidade para copiar.');
      return;
    }
    this._clipboard = { el, source, isCut: false };
    console.log(`📋 [InstanceEditor] Copiado: "${el.label}" (${el.id}). Use Ctrl+V para colar.`);
  }

  cutSelected() {
    const el = this.selected;
    const source = this.selectedSource || this._findSourceForElement(el);
    if (!el || !source) return;
    const pre = this._captureElementState(el);
    this._clipboard = { el, source, isCut: true, preState: pre };
    el.setHidden(true);
    const post = this._captureElementState(el);
    this._pushUndo(
      `Cortar ${el.label}`,
      () => this._restoreElementState(el, pre),
      () => this._restoreElementState(el, post)
    );
    this._syncGUI();
    this._refreshHighlight();
  }

  pasteClipboard() {
    if (!this._clipboard) return null;
    const { el, source, isCut, preState } = this._clipboard;
    const targetX = this._lastCursorXZ ? this._lastCursorXZ.x : el.x + 6;
    const targetZ = this._lastCursorXZ ? this._lastCursorXZ.z : el.z + 6;

    if (isCut) {
      const stateBeforePaste = preState || this._captureElementState(el);
      el.setHidden(false);
      el.setTransform({ x: targetX, z: targetZ });
      const stateAfterPaste = this._captureElementState(el);
      this._clipboard.isCut = false;
      this.select(el, source);
      this._pushUndo(
        `Mover (Colar) ${el.label}`,
        () => this._restoreElementState(el, stateBeforePaste),
        () => this._restoreElementState(el, stateAfterPaste)
      );
      return el;
    }

    if (!source || typeof source.api.cloneEditable !== 'function') return null;
    const prevSelected = this.selected;
    const cloned = source.api.cloneEditable(el, targetX, targetZ);
    if (cloned) {
      this.select(cloned, source);
      this._pushUndo(
        `Colar ${cloned.label}`,
        () => {
          cloned.setHidden(true);
          cloned._undoRemoved = true;
          if (prevSelected) this.select(prevSelected, source);
          else this.deselect();
        },
        () => {
          cloned._undoRemoved = false;
          cloned.setHidden(false);
          this.select(cloned, source);
        }
      );
    }
    return cloned;
  }

  duplicateSelected() {
    const el = this.selected;
    const source = this.selectedSource || this._findSourceForElement(el);
    if (!el || !source || typeof source.api.cloneEditable !== 'function') return null;
    const prevSelected = this.selected;
    const cloned = source.api.cloneEditable(el, el.x + 6, el.z + 6);
    if (cloned) {
      this.select(cloned, source);
      this._pushUndo(
        `Duplicar ${el.label}`,
        () => {
          cloned.setHidden(true);
          cloned._undoRemoved = true;
          if (prevSelected) this.select(prevSelected, source);
          else this.deselect();
        },
        () => {
          cloned._undoRemoved = false;
          cloned.setHidden(false);
          this.select(cloned, source);
        }
      );
    }
    return cloned;
  }

  splitSelected() {
    const el = this.selected;
    const source = this.selectedSource || this._findSourceForElement(el);
    if (!el || !source || typeof source.api.splitEditable !== 'function') return null;
    const res = source.api.splitEditable(el);
    const parts = Array.isArray(res) ? res : (res && res.parts ? res.parts : []);
    if (parts.length > 0) {
      this.select(parts[0], source);
      if (res && typeof res.undo === 'function') {
        this._pushUndo(
          `Separar em partes (${el.label})`,
          () => {
            res.undo();
            this.select(el, source);
          },
          () => {
            if (typeof res.redo === 'function') {
              res.redo();
              this.select(parts[0], source);
            } else {
              const again = source.api.splitEditable(el);
              const newParts = Array.isArray(again) ? again : (again?.parts || []);
              if (newParts.length) this.select(newParts[0], source);
            }
          }
        );
      }
    }
    return parts;
  }

  _applySliders() {
    const el = this.selected;
    if (!el || !el.canTransform) return;

    const u = this._ui;
    if (!this._sliderPreState) {
      this._sliderPreState = this._captureElementState(el);
      const snapPre = this._sliderPreState;
      const targetEl = el;
      let snapPost = null;
      this._pushUndo(
        `Transformar ${el.label}`,
        () => {
          snapPost = this._captureElementState(targetEl);
          this._restoreElementState(targetEl, snapPre);
        },
        () => {
          if (snapPost) this._restoreElementState(targetEl, snapPost);
        }
      );
    }
    clearTimeout(this._sliderTimer);
    this._sliderTimer = setTimeout(() => {
      this._sliderPreState = null;
    }, 450);

    el.setTransform({ x: u.x, z: u.z, rotDeg: u.rotDeg, scale: u.scale, scaleY: u.scaleY });
    this._refreshHighlight();
  }

  _refreshHighlight() {
    const el = this.selected;
    if (!el) {
      this._hl.visible = false;
      return;
    }
    el.getBounds(this._box);
    if (this._box.isEmpty()) {
      this._hl.visible = false;
      return;
    }
    this._box.getCenter(this._hl.position);
    this._box.getSize(this._hl.scale).addScalar(0.4);
    this._hl.visible = true;
  }

  // ===========================================================================
  // GUI
  // ===========================================================================

  buildGUI(gui) {
    if (this._guiBuilt) return;
    this._guiBuilt = true;
    this._gui = gui;

    const f = this._folder = gui.addFolder('🏙️ Editor de Objetos');
    const ui = this._ui, c = this._ctrl;
    const lim = 2500;

    c.info = f.add(ui, 'info').name('Selecionado');
    c.info.disable();
    c.x = f.add(ui, 'x', -lim, lim, 0.1).name('Posição X').onChange(() => this._applySliders());
    c.z = f.add(ui, 'z', -lim, lim, 0.1).name('Posição Z').onChange(() => this._applySliders());
    c.rot = f.add(ui, 'rotDeg', -180, 180, 1).name('Rotação (°)').onChange(() => this._applySliders());
    c.scale = f.add(ui, 'scale', 0.1, 6, 0.01).name('Escala').onChange(() => this._applySliders());
    c.scaleY = f.add(ui, 'scaleY', 0.2, 5, 0.01).name('Altura (escala Y, prédios/objetos)').onChange(() => this._applySliders());

    f.add({ uz: () => (this.roads ? this.roads.undo() : null) }, 'uz').name('↩️ Desfazer Ação (Ctrl+Z)');
    f.add({ ry: () => (this.roads ? this.roads.redo() : null) }, 'ry').name('↪️ Refazer Ação (Ctrl+Y)');
    f.add({ dup: () => this.duplicateSelected() }, 'dup').name('📑 Duplicar (Ctrl+D)');
    f.add({ cp: () => this.copySelected() }, 'cp').name('📋 Copiar (Ctrl+C)');
    f.add({ ct: () => this.cutSelected() }, 'ct').name('✂️ Cortar / Mover (Ctrl+X)');
    f.add({ ps: () => this.pasteClipboard() }, 'ps').name('📌 Colar no Cursor (Ctrl+V)');
    f.add({ sp: () => this.splitSelected() }, 'sp').name('🪓 Separar em Partes (Tecla K)');

    f.add({ rm: () => this.removeSelected() }, 'rm').name('🗑️ Remover Elemento (Del)');
    f.add({ rs: () => this.restoreSelected() }, 'rs').name('🔄 Restaurar Original');
    f.add({ ds: () => this.deselect() }, 'ds').name('✖ Desmarcar');
    f.add({ ex: () => (this.roads ? this.roads.exportRoutesToConsole() : console.log(this.exportText())) }, 'ex')
      .name('💾 Exportar Tudo (Console)');
    f.open();
    this._syncGUI();
  }

  _syncGUI() {
    const ui = this._ui, c = this._ctrl, el = this.selected;
    if (el) {
      ui.info = `${el.label}${el.hidden ? ' — REMOVIDO' : ''}`;
      ui.x = +el.x.toFixed(2);
      ui.z = +el.z.toFixed(2);
      ui.rotDeg = +(el.rotDeg || 0).toFixed(1);
      ui.scale = +(el.scale || 1).toFixed(2);
      ui.scaleY = +(el.scaleY || 1).toFixed(2);
    } else {
      ui.info = 'nenhum (ferramenta "objetos" + clique/arraste)';
    }
    for (const k of ['info', 'x', 'z', 'rot', 'scale', 'scaleY']) if (c[k]) c[k].updateDisplay();
    const can = !!(el && el.canTransform);
    for (const k of ['x', 'z', 'rot', 'scale']) if (c[k]) c[k].enable(can);
    // Altura independente só existe para elementos da cidade (CityEditable define scaleY).
    if (c.scaleY) c.scaleY.enable(can && el.scaleY !== undefined);
  }

  exportText() {
    const fmtVal = (v) => {
      if (typeof v === 'string') return `'${v}'`;
      if (Array.isArray(v)) return `[${v.map(fmtVal).join(', ')}]`;
      return v;
    };
    const fmt = (o) => '{ ' + Object.entries(o)
      .map(([k, v]) => `${k}: ${fmtVal(v)}`).join(', ') + ' }';

    let text = '';
    for (const { name, api } of this.sources) {
      const list = api.exportOverrides ? api.exportOverrides() : [];
      if (!list.length) continue;
      const when = name === 'city' ? 'DEPOIS de city.populate(roads)' : `logo após criar ${name}`;
      text += `// === Overrides de objetos (${name}: ${list.length}) — cole no main.js ${when} ===\n`;
      text += `${name}.applyOverrides([\n${list.map((o) => '  ' + fmt(o)).join(',\n')},\n]);\n`;
    }
    return text.trimEnd();
  }
}