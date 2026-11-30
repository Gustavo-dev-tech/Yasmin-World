import * as THREE from 'three';
import { LAYOUT, LAYOUT_GLSL, junctionFlareHalf } from './CityLayout.js';

const NOISE_GLSL = `
  float cityHash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float cityNoise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    float a = cityHash12(i);
    float b = cityHash12(i + vec2(1.0, 0.0));
    float c = cityHash12(i + vec2(0.0, 1.0));
    float d = cityHash12(i + vec2(1.0, 1.0));
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }
  float cityFbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 2; i++) { // 2 oitavas (antes 5): custo por pixel bem menor
      v += amp * cityNoise2(p);
      p *= 2.02;
      amp *= 0.5;
    }
    return v * 1.3333; // renormaliza para ~[0,1] como na versão de 5 oitavas
  }
`;

const ROAD_TYPES = { 'via-dupla': 0, 'mao-unica': 1 };
const MAX_RING_MOUTHS = 8; // vias que podem encostar em uma mesma rotatória (bocas sem linha de bordo)
const MAX_YIELD_SIGNS = 32; // placas "Dê a preferência" pré-alocadas
const LATERAL_COLUMNS = 5;

const EDIT_MAX_ROWS = 400;
const EDIT_MAX_MARKERS = 512;
const PICK_RADIUS_PX = 18;
const MAX_UNDO_STEPS = 80;
const MARKER_COLORS = {
  active: 0x00f2fe,
  other: 0xff3df2,
  roundabout: 0x22ff88,
  selected: 0xffb300,
  hover: 0xffffff,
};

const TAU = Math.PI * 2;

export class RoadSystem {
  constructor({
    city = null,
    scene = null,
    getTerrainHeight = null,
    roadOffset = 0.0,
    sampleSpacing = 3.0,
    debugGUI = true,
    junction = {},
  } = {}) {
    this.city = city;
    this.scene = scene;
    this.getTerrainHeight = getTerrainHeight
      || (city ? (x, z) => city.getTerrainHeight(x, z) : () => 0);

    this.roadOffset = THREE.MathUtils.clamp(roadOffset, -0.2, 0.5);
    this.sampleSpacing = sampleSpacing;

    // angle: desvio da radial (0 = avenida aponta para o centro, como numa rotatória real).
    // fillet: raio (m) da curva do meio-fio que alarga a boca da via até encostar tangente no anel.
    this.junction = { enabled: true, angle: 0, leadIn: 18, snap: 8, overlap: 3, fillet: 12, ...junction };

    this.group = new THREE.Group();
    this.group.name = 'RoadSystem';
    if (this.scene) this.scene.add(this.group);

    this.routes = [];

    this._uTime = { value: 0 };
    this._dirty = false;
    this._seenRevision = city ? city.terrainRevision || 0 : 0;

    this.editor = {
      active: false,
      routes: [],
      roundabouts: [],
      activeIndex: -1,
      activeRoundaboutIndex: -1,
      selected: null,
      hovered: null,
      drag: null,
      tool: 'estradas',
    };
    this.editorFocus = new THREE.Vector3();

    // ---- Sistema Global de Undo (Ctrl+Z) e Redo (Ctrl+Y) ----
    this.undoStack = [];
    this.redoStack = [];
    this._isUndoing = false;
    this._isRedoing = false;
    this._preDragRoadSnap = null;
    this._sliderRoadSnap = null;
    this._sliderRoadTimer = null;

    this._editorPool = [];
    this._camera = null;
    this._cameraRig = null;
    this._savedFog = null;
    this._dom = null;
    this._ground = null;
    this._player = null;
    this._listeners = null;
    this._markers = null;
    this._markersDirty = true;
    this._markerSig = null;
    this._hintEl = null;
    this._hintMinimized = false;
    this._keys = new Set();
    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._tmpV = new THREE.Vector3();
    this._tmpDir = new THREE.Vector3();
    this._dummy = new THREE.Object3D();
    this._tmpColor = new THREE.Color();
    this._edUi = null;
    this._edCtrl = {};
    this._rbUi = null;
    this._rbCtrl = {};
    this._camUi = { distancia: 120 };
    this._camCtrl = {};
    this.objectEditor = null;
    this.onEditModeChange = null;

    if (city) city.roadSystem = this;

    if (debugGUI) this._initGUI();
  }

  // ===========================================================================
  // HISTÓRICO UNIFICADO: DESFAZER (CTRL + Z) E REFAZER (CTRL + Y)
  // ===========================================================================

  /**
   * Registra uma ação reversível na pilha global.
   * Limpa o redoStack sempre que uma nova ação original é registrada.
   */
  pushUndo(label, undoFn, redoFn = null) {
    if (this._isUndoing || this._isRedoing || typeof undoFn !== 'function') return;
    this.undoStack.push({ label, undo: undoFn, redo: redoFn });
    if (this.undoStack.length > MAX_UNDO_STEPS) this.undoStack.shift();
    this.redoStack.length = 0;
    this._syncUndoGUI();
  }

  /** Desfaz a última ação (Ctrl + Z) e a envia para a redoStack. */
  undo() {
    if (!this.undoStack.length) {
      console.log('↩️ [Undo] Nada mais para desfazer.');
      return false;
    }
    const entry = this.undoStack.pop();
    this._isUndoing = true;
    try {
      entry.undo();
      if (typeof entry.redo === 'function') {
        this.redoStack.push(entry);
        if (this.redoStack.length > MAX_UNDO_STEPS) this.redoStack.shift();
      }
      console.log(`↩️ [Ctrl+Z] Desfeito: ${entry.label}`);
    } finally {
      this._isUndoing = false;
    }
    this._flushEditorRoutes();
    this._syncEditorGUI();
    this._syncRoundaboutGUI();
    this._syncUndoGUI();
    if (this.objectEditor) {
      this.objectEditor._syncGUI();
      this.objectEditor._refreshHighlight();
    }
    return true;
  }

  /** Refaz a última ação desfeita (Ctrl + Y). */
  redo() {
    if (!this.redoStack.length) {
      console.log('↪️ [Redo] Nada para refazer.');
      return false;
    }
    const entry = this.redoStack.pop();
    if (typeof entry.redo !== 'function') return false;

    this._isRedoing = true;
    try {
      entry.redo();
      this.undoStack.push(entry);
      if (this.undoStack.length > MAX_UNDO_STEPS) this.undoStack.shift();
      console.log(`↪️ [Ctrl+Y] Refeito: ${entry.label}`);
    } finally {
      this._isRedoing = false;
    }
    this._flushEditorRoutes();
    this._syncEditorGUI();
    this._syncRoundaboutGUI();
    this._syncUndoGUI();
    if (this.objectEditor) {
      this.objectEditor._syncGUI();
      this.objectEditor._refreshHighlight();
    }
    return true;
  }

  _snapshotRoadsState() {
    return {
      activeIndex: this.editor.activeIndex,
      activeRoundaboutIndex: this.editor.activeRoundaboutIndex,
      selected: this.editor.selected ? { ...this.editor.selected } : null,
      junction: { ...this.junction },
      routes: this.editor.routes.map((er) => ({
        name: er.name,
        type: er.type,
        width: er.width,
        hidden: !!er.route.hidden,
        route: er.route,
        waypoints: er.waypoints.map(([x, z]) => [x, z]),
        widths: (er.widths || er.waypoints.map(() => er.width)).slice(),
      })),
      roundabouts: this.editor.roundabouts.map((rb) => ({
        name: rb.name,
        cx: rb.cx,
        cz: rb.cz,
        radius: rb.radius,
        width: rb.width,
        hidden: !!rb.route.hidden,
        route: rb.route,
      })),
    };
  }

  _restoreRoadsState(snap) {
    if (!snap) return;

    const keptRoutes = new Set(snap.routes.map((s) => s.route));
    for (const er of this.editor.routes) {
      if (!keptRoutes.has(er.route)) {
        er.route.hidden = true;
        this._hideEditorRoute(er.route);
        if (!this._editorPool.includes(er.route)) this._editorPool.push(er.route);
      }
    }

    this.editor.routes = snap.routes.map((s) => {
      const poolIdx = this._editorPool.indexOf(s.route);
      if (poolIdx !== -1) this._editorPool.splice(poolIdx, 1);
      s.route.hidden = s.hidden;
      s.route.waypoints = s.waypoints.map(([x, z]) => [x, z]);
      const widths = (s.widths && s.widths.length === s.waypoints.length)
        ? s.widths.slice()
        : s.waypoints.map(() => s.width);
      s.route.waypointWidths = widths;
      return {
        name: s.name,
        type: s.type,
        width: s.width,
        waypoints: s.route.waypoints,
        widths,
        route: s.route,
        dirty: true,
      };
    });

    const keptRbs = new Set(snap.roundabouts.map((s) => s.route));
    for (const rb of this.editor.roundabouts) {
      if (!keptRbs.has(rb.route)) {
        rb.route.hidden = true;
        this._hideEditorRoute(rb.route);
      }
    }

    this.editor.roundabouts = snap.roundabouts.map((s) => {
      s.route.hidden = s.hidden;
      return {
        name: s.name,
        cx: s.cx,
        cz: s.cz,
        radius: s.radius,
        width: s.width,
        route: s.route,
        dirty: true,
      };
    });

    Object.assign(this.junction, snap.junction);
    this.editor.activeIndex = Math.min(snap.activeIndex, this.editor.routes.length - 1);
    this.editor.activeRoundaboutIndex = Math.min(snap.activeRoundaboutIndex, this.editor.roundabouts.length - 1);
    this.editor.selected = snap.selected ? { ...snap.selected } : null;
    this.editor.drag = null;
    this._flushEditorRoutes();
  }

  _pushRoadUndoFromSnap(label, beforeSnap) {
    if (this._isUndoing || this._isRedoing || !beforeSnap) return;
    let afterSnap = null;
    this.pushUndo(
      label,
      () => {
        afterSnap = this._snapshotRoadsState();
        this._restoreRoadsState(beforeSnap);
      },
      () => {
        if (afterSnap) this._restoreRoadsState(afterSnap);
      }
    );
  }

  _recordRoadUndo(label) {
    if (this._isUndoing || this._isRedoing || !this.editor.active) return;
    const beforeSnap = this._snapshotRoadsState();
    this._pushRoadUndoFromSnap(label, beforeSnap);
  }

  _armRoadSliderUndo(label) {
    if (this._isUndoing || this._isRedoing) return;
    if (!this._sliderRoadSnap) {
      this._sliderRoadSnap = this._snapshotRoadsState();
      this._pushRoadUndoFromSnap(label, this._sliderRoadSnap);
    }
    clearTimeout(this._sliderRoadTimer);
    this._sliderRoadTimer = setTimeout(() => {
      this._sliderRoadSnap = null;
    }, 450);
  }

  // ===========================================================================
  // API DECLARATIVA (SUPORTA LARGURA ÚNICA OU ARRAY DE LARGURAS POR WAYPOINT)
  // ===========================================================================

  /**
   * @param {Array<[number,number]|[number,number,number]|{x,z,width?}>} waypoints
   * @param {'via-dupla'|'mao-unica'} type
   * @param {number|number[]} width  largura global (ex: 14) ou array por waypoint (ex: [14, 14, 8])
   */
  addRoute(waypoints, type = 'via-dupla', width = 14) {
    if (!waypoints || waypoints.length < 2) {
      throw new Error('RoadSystem.addRoute: informe ao menos 2 waypoints.');
    }

    const baseWidth = Array.isArray(width)
      ? (Number.isFinite(width[0]) ? width[0] : 14)
      : (Number.isFinite(width) ? width : 14);

    const pts = [];
    const widths = [];
    for (let i = 0; i < waypoints.length; i++) {
      const w = waypoints[i];
      pts.push(this._toXZ(w));
      widths.push(this._extractWaypointWidth(w, i, width, baseWidth));
    }

    const route = this._editorPool.pop() || this._createEditableRoute(type, baseWidth);
    route.hidden = false;
    route.waypoints = pts;
    route.waypointWidths = widths;

    const er = {
      name: `Rota ${this.editor.routes.length + 1}`,
      waypoints: route.waypoints,
      widths: route.waypointWidths,
      type: ROAD_TYPES[type] !== undefined ? type : 'via-dupla',
      width: baseWidth,
      route,
      dirty: false,
    };

    this.editor.routes.push(er);
    this.editor.activeIndex = this.editor.routes.length - 1;

    this._rebuildEditorRoute(er);
    this._syncEditorGUI();
    return route;
  }

  addRoundabout(centerX, centerZ, radius, width = 16) {
    if (this.editor.active && !this._isUndoing && !this._isRedoing) {
      this._recordRoadUndo('Criar rotatória');
    }

    const route = this._createEditableRoute('mao-unica', width);
    route.kind = 'roundabout';
    route.closed = true;
    route.cx = centerX;
    route.cz = centerZ;
    route.radius = radius;
    route.hidden = false;
    route.mesh.name = 'Roundabout';

    const rb = {
      name: `Rotatória ${this.editor.roundabouts.length + 1}`,
      cx: centerX,
      cz: centerZ,
      radius,
      width,
      route,
      dirty: false,
    };

    this.editor.roundabouts.push(rb);
    this.editor.activeRoundaboutIndex = this.editor.roundabouts.length - 1;

    this._rebuildEditableRoundabout(rb);
    this._markEditorRoutesDirty();
    this._flushEditorRoutes();
    this._syncRoundaboutGUI();
    return route;
  }

  updateRoundabout(routeId, { cx, cz, radius, width } = {}) {
    const rb = this.editor.roundabouts.find((item) => item.route.id === routeId);
    if (!rb) return false;
    if (cx !== undefined) rb.cx = cx;
    if (cz !== undefined) rb.cz = cz;
    if (radius !== undefined) rb.radius = Math.max(6, radius);
    if (width !== undefined) rb.width = Math.max(4, width);
    rb.dirty = true;
    this._markEditorRoutesDirty();
    this._syncRoundaboutGUI();
    return true;
  }

  isPointOnRoad(x, z, margin = 0) {
    for (let r = 0; r < this.routes.length; r++) {
      const route = this.routes[r];
      if (route.hidden || !route.mesh.visible) continue;
      if (this._routeHit(route, x, z, margin)) return true;
    }
    return false;
  }

  _routeHit(route, x, z, margin) {
    const maxW = route.maxWidth || route.width;
    const maxReach = maxW * 0.5 + margin;

    if (route.kind === 'roundabout') {
      return Math.abs(Math.hypot(x - route.cx, z - route.cz) - route.radius) <= maxReach;
    }

    const b = route.bbox;
    if (x < b.minX - maxReach || x > b.maxX + maxReach || z < b.minZ - maxReach || z > b.maxZ + maxReach) return false;

    const xz = route.xzCenter;
    const rw = route.rowWidths;
    const rows = route.rowCount !== undefined ? route.rowCount : xz.length / 2;

    for (let i = 0; i < (rows - 1) * 2; i += 2) {
      const rowIdx = i >> 1;
      const ax = xz[i], az = xz[i + 1];
      const dx = xz[i + 2] - ax, dz = xz[i + 3] - az;
      const l2 = dx * dx + dz * dz;
      let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
      // Faixa retangular por trecho (não cápsula): senão os trechos largos da boca da
      // rotatória "vazam" para os lados. Só as pontas da via têm tampa.
      const isFirst = rowIdx === 0, isLast = rowIdx === rows - 2;
      if ((t < -0.05 && !isFirst) || (t > 1.05 && !isLast)) continue;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const wLocal = rw ? (rw[rowIdx] * (1 - t) + rw[rowIdx + 1] * t) : route.width;
      const reach = wLocal * 0.5 + margin;
      const ex = ax + dx * t - x, ez = az + dz * t - z;
      if (ex * ex + ez * ez <= reach * reach) return true;
    }
    return false;
  }

  pickRoute(x, z, margin = 0) {
    for (let i = this.routes.length - 1; i >= 0; i--) {
      const r = this.routes[i];
      if (r.hidden || !r.mesh.visible) continue;
      if (this._routeHit(r, x, z, margin)) return r;
    }
    return null;
  }

  hideRoute(id) {
    const r = this.routes.find((q) => q.id === id);
    if (!r) return false;
    r.hidden = true;
    r.mesh.visible = false;
    if (r.kind === 'roundabout') this._markEditorRoutesDirty();
    return true;
  }

  showRoute(id) {
    const r = this.routes.find((q) => q.id === id);
    if (!r) return false;
    r.hidden = false;
    r.mesh.visible = r.rowCount > 1;
    if (r.kind === 'roundabout') this._markEditorRoutesDirty();
    return true;
  }

  /**
   * Costura as pontas nas rotatórias preservando e interpolando a largura de cada ponto!
   */
  _applyRoundaboutJunctions(points, widths, defaultWidth = 14) {
    const out = points.map(([x, z]) => [x, z]);
    const outW = (widths && widths.length === points.length)
      ? widths.slice()
      : points.map(() => defaultWidth);

    const res = { pts: out, widths: outW, joinStart: false, joinEnd: false };
    const J = this.junction;
    if (!J || !J.enabled || out.length < 2) return res;

    const rings = this.routes.filter((r) => r.kind === 'roundabout' && !r.hidden);
    if (!rings.length) return res;

    const phi = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(J.angle, 0, 80));
    const cosP = Math.cos(phi), sinP = Math.sin(phi);

    const find = (p) => {
      let best = null, bestScore = Infinity;
      for (const ring of rings) {
        const dx = p[0] - ring.cx, dz = p[1] - ring.cz;
        const dist = Math.hypot(dx, dz);
        const outer = ring.radius + ring.width / 2, inner = ring.radius - ring.width / 2;
        if (dist < 1e-3 || dist < inner || dist > outer + J.snap) continue;
        const score = Math.abs(dist - outer);
        if (score < bestScore) { bestScore = score; best = { ring, rx: dx / dist, rz: dz / dist, outer }; }
      }
      return best;
    };
    const near = (p, q, d) => Math.hypot(p[0] - q[0], p[1] - q[1]) < d;

    const anchorsAt = (pBase, pNext, wBase, wNext, leadLen) => {
      const list = [];
      if (!pNext) return list;
      const ux = pNext[0] - pBase[0], uz = pNext[1] - pBase[1];
      const len = Math.hypot(ux, uz);
      for (const k of [2.2, 3.4]) {
        const ad = leadLen * k;
        if (len > ad * 1.15) {
          const frac = THREE.MathUtils.clamp(ad / len, 0, 1);
          list.push({
            pt: [pBase[0] + (ux / len) * ad, pBase[1] + (uz / len) * ad],
            w: THREE.MathUtils.lerp(wBase, wNext, frac),
          });
        }
      }
      return list;
    };

    const end = find(out[out.length - 1]);
    if (end) {
      const { ring, rx, rz, outer } = end;
      const endW = outW[outW.length - 1];
      const prevW = outW.length > 1 ? outW[outW.length - 2] : endW;
      const lead = Math.max(J.leadIn, endW * 1.2);
      const tx = -rz, tz = rx;
      const R = outer - J.overlap;
      const E = [ring.cx + rx * R, ring.cz + rz * R];
      const dx = -rx * cosP + tx * sinP, dz = -rz * cosP + tz * sinP;
      const pn = out.pop();
      outW.pop();
      const anchors = anchorsAt(pn, out[out.length - 1], endW, prevW, lead);
      if (!anchors.length) {
        while (out.length > 1 && near(out[out.length - 1], E, lead * 0.9)) {
          out.pop();
          outW.pop();
        }
      }
      for (let k = anchors.length - 1; k >= 0; k--) {
        out.push(anchors[k].pt);
        outW.push(anchors[k].w);
      }
      out.push([E[0] - dx * lead, E[1] - dz * lead]);
      outW.push(THREE.MathUtils.lerp(endW, prevW, 0.25));
      out.push(E);
      outW.push(endW);
      res.joinEnd = true;
      res.ringEnd = { ring, rx, rz, outer };
    }

    const start = find(out[0]);
    if (start) {
      const { ring, rx, rz, outer } = start;
      const startW = outW[0];
      const nextW = outW.length > 1 ? outW[1] : startW;
      const lead = Math.max(J.leadIn, startW * 1.2);
      const tx = -rz, tz = rx;
      const R = outer - J.overlap;
      const E = [ring.cx + rx * R, ring.cz + rz * R];
      const dx = rx * cosP + tx * sinP, dz = rz * cosP + tz * sinP;
      const p0 = out.shift();
      outW.shift();
      const anchors = anchorsAt(p0, out[0], startW, nextW, lead);
      if (!anchors.length) {
        while (out.length > 1 && near(out[0], E, lead * 0.9)) {
          out.shift();
          outW.shift();
        }
      }
      for (let k = anchors.length - 1; k >= 0; k--) {
        out.unshift(anchors[k].pt);
        outW.unshift(anchors[k].w);
      }
      out.unshift([E[0] + dx * lead, E[1] + dz * lead]);
      outW.unshift(THREE.MathUtils.lerp(startW, nextW, 0.25));
      out.unshift(E);
      outW.unshift(startW);
      res.joinStart = true;
      res.ringStart = { ring, rx, rz, outer };
    }
    return res;
  }

  getRoutes() { return this.routes.filter((r) => !r.hidden && r.rowCount > 1); }

  setRoadOffset(value) {
    this.roadOffset = THREE.MathUtils.clamp(value, -0.2, 0.5);
    this._dirty = true;
  }

  refresh() {
    for (const route of this.routes) this._writeHeights(route, true);
    this._dirty = false;
    if (this.city) this._seenRevision = this.city.terrainRevision || 0;
  }

  update(delta) {
    this._uTime.value += delta;

    this._flushEditorRoutes();
    if (this.editor.active) {
      this._panFocus(delta);
      this._updateMarkers();
      if (this.scene && this.scene.fog && this.scene.fog.far < 45000) {
        this.scene.fog.near = 15000;
        this.scene.fog.far = 50000;
      }
      if (this._cameraRig && this._camCtrl.dist) {
        this._camUi.distancia = Math.round(this._cameraRig.distance);
        this._camCtrl.dist.updateDisplay();
      }
    }

    const revision = this.city ? this.city.terrainRevision || 0 : 0;
    const terrainChanged = revision !== this._seenRevision;
    if (!this._dirty && !terrainChanged) return;

    this._seenRevision = revision;
    this._dirty = false;
    for (const route of this.routes) this._writeHeights(route, terrainChanged);
  }

  // ===========================================================================
  // INTERNO — GEOMETRIA DINÂMICA COM LARGURA VARIÁVEL POR VÉRTICE
  // ===========================================================================

  _toXZ(w) {
    if (Array.isArray(w)) return [w[0], w[1]];
    if (w && w.z !== undefined) return [w.x, w.z];
    if (w && w.y !== undefined) return [w.x, w.y];
    throw new Error('RoadSystem: waypoint inválido.');
  }

  _extractWaypointWidth(w, idx, widthParam, fallback) {
    if (Array.isArray(w) && Number.isFinite(w[2])) return THREE.MathUtils.clamp(w[2], 3, 60);
    if (w && typeof w === 'object' && Number.isFinite(w.width)) return THREE.MathUtils.clamp(w.width, 3, 60);
    if (Array.isArray(widthParam)) {
      const val = widthParam[Math.min(idx, widthParam.length - 1)];
      if (Number.isFinite(val)) return THREE.MathUtils.clamp(val, 3, 60);
    }
    return THREE.MathUtils.clamp(fallback, 3, 60);
  }

  _typeId(type) {
    if (ROAD_TYPES[type] === undefined) return ROAD_TYPES['via-dupla'];
    return ROAD_TYPES[type];
  }

  _writeHeights(route, recomputeNormals) {
    this._writeEditableHeights(route, recomputeNormals);
  }

  _createMaterial(typeId, width, layer) {
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1.0, metalness: 0.0 });
    material.polygonOffset = true;
    material.polygonOffsetFactor = -4;
    material.polygonOffsetUnits = -4 - Math.min(layer, 12);

    const uRoadType = { value: typeId };
    const uRoadWidth = { value: width };
    const uRoadLength = { value: 0 };
    const uJoinStart = { value: 0 };
    const uJoinEnd = { value: 0 };
    // Anel ligado a cada ponta (cx, cz, raio externo; z = 0 => sem ligação). O fragment shader
    // recorta o asfalto da via dentro do anel e desenha "Dê a preferência" + ilha divisória.
    const uJoinRingS = { value: new THREE.Vector3(0, 0, 0) };
    const uJoinRingE = { value: new THREE.Vector3(0, 0, 0) };
    // Só para rotatórias: bocas das vias (x, z, meia-largura, ativo) onde a linha de bordo externa é interrompida.
    const uIsRing = { value: 0 };
    const uMouths = { value: Array.from({ length: MAX_RING_MOUTHS }, () => new THREE.Vector4(0, 0, 0, 0)) };
    // Avenida alinhada à grade da cidade: 1 = corre no eixo X, 2 = no eixo Z (0 = não alinhada).
    // uGridDir = sinal de d(coordenada)/d(comprimento), para saber o lado de quem chega no cruzamento.
    const uGridAxis = { value: 0 };
    const uGridDir = { value: 1 };
    const uTime = this._uTime;
    material.userData.roadUniforms = {
      uRoadType, uRoadWidth, uRoadLength, uJoinStart, uJoinEnd, uJoinRingS, uJoinRingE, uIsRing, uMouths,
      uGridAxis, uGridDir,
    };

    material.customProgramCacheKey = () => 'road_system_v4_grid';
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = uTime;
      shader.uniforms.uRoadType = uRoadType;
      shader.uniforms.uRoadWidth = uRoadWidth;
      shader.uniforms.uRoadLength = uRoadLength;
      shader.uniforms.uJoinStart = uJoinStart;
      shader.uniforms.uJoinEnd = uJoinEnd;
      shader.uniforms.uJoinRingS = uJoinRingS;
      shader.uniforms.uJoinRingE = uJoinRingE;
      shader.uniforms.uIsRing = uIsRing;
      shader.uniforms.uMouths = uMouths;
      shader.uniforms.uGridAxis = uGridAxis;
      shader.uniforms.uGridDir = uGridDir;

      const vertDecl = `
        attribute float aRoadWidth;
        attribute float aRoadBase;
        uniform float uTime;
        uniform float uRoadType;
        uniform float uRoadWidth;
        uniform float uRoadLength;
        uniform float uJoinStart;
        uniform float uJoinEnd;
        varying vec3 vCityWorldPos;
        varying vec2 vCityUv;
        varying float vRoadWidth;
        varying float vRoadBase;
        ${NOISE_GLSL}
      `;

      const fragDecl = `
        uniform float uTime;
        uniform float uRoadType;
        uniform float uRoadWidth;
        uniform float uRoadLength;
        uniform float uJoinStart;
        uniform float uJoinEnd;
        uniform vec3 uJoinRingS;
        uniform vec3 uJoinRingE;
        uniform float uIsRing;
        uniform vec4 uMouths[${MAX_RING_MOUTHS}];
        uniform float uGridAxis;
        uniform float uGridDir;
        varying vec3 vCityWorldPos;
        varying vec2 vCityUv;
        varying float vRoadWidth;
        varying float vRoadBase;
        ${NOISE_GLSL}
        ${LAYOUT_GLSL}
      `;

      shader.vertexShader = vertDecl + shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vCityWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
         vCityUv = uv;
         vRoadWidth = aRoadWidth > 0.1 ? aRoadWidth : uRoadWidth;
         vRoadBase = aRoadBase > 0.1 ? aRoadBase : vRoadWidth;`
      );

      shader.fragmentShader = (fragDecl + shader.fragmentShader)
        .replace('#include <color_fragment>', `#include <color_fragment>\n${ROAD_FRAGMENT_COLOR}`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${ROAD_FRAGMENT_ROUGHNESS}`);
    };
    material.needsUpdate = true;
    return material;
  }

  _createEditableRoute(type, width) {
    const COLS = LATERAL_COLUMNS;
    const nVertsMax = EDIT_MAX_ROWS * COLS;

    const positions = new Float32Array(nVertsMax * 3);
    const normals = new Float32Array(nVertsMax * 3);
    const uvs = new Float32Array(nVertsMax * 2);
    const roadWidths = new Float32Array(nVertsMax); // largura geométrica (inclui o alargamento da boca)
    const roadBases = new Float32Array(nVertsMax);  // largura das faixas (sem alargamento)
    for (let k = 0; k < nVertsMax; k++) {
      normals[k * 3 + 1] = 1;
      roadWidths[k] = width;
      roadBases[k] = width;
    }

    const indices = new Uint16Array((EDIT_MAX_ROWS - 1) * (COLS - 1) * 6);
    let n = 0;
    for (let i = 0; i < EDIT_MAX_ROWS - 1; i++) {
      for (let j = 0; j < COLS - 1; j++) {
        const a = i * COLS + j, b = a + 1;
        const c = (i + 1) * COLS + j, d = c + 1;
        indices[n++] = a; indices[n++] = b; indices[n++] = c;
        indices[n++] = b; indices[n++] = d; indices[n++] = c;
      }
    }

    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    const nrmAttr = new THREE.BufferAttribute(normals, 3);
    const uvAttr = new THREE.BufferAttribute(uvs, 2);
    const wAttr = new THREE.BufferAttribute(roadWidths, 1);
    const bAttr = new THREE.BufferAttribute(roadBases, 1);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    nrmAttr.setUsage(THREE.DynamicDrawUsage);
    uvAttr.setUsage(THREE.DynamicDrawUsage);
    wAttr.setUsage(THREE.DynamicDrawUsage);
    bAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('normal', nrmAttr);
    geo.setAttribute('uv', uvAttr);
    geo.setAttribute('aRoadWidth', wAttr);
    geo.setAttribute('aRoadBase', bAttr);
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.setDrawRange(0, 0);

    const layer = this.routes.length;
    const material = this._createMaterial(this._typeId(type), width, layer);
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = 'EditorRoad';
    mesh.receiveShadow = true;
    mesh.renderOrder = 1 + layer;
    mesh.frustumCulled = false;
    mesh.visible = false;
    this.group.add(mesh);

    const route = {
      id: layer,
      kind: 'route',
      type,
      width,
      maxWidth: width,
      closed: false,
      hidden: false,
      waypoints: [],
      waypointWidths: [],
      length: 0,
      spacing: this.sampleSpacing,
      samples: [],
      bbox: { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity },
      xz: new Float32Array(nVertsMax * 2),
      xzCenter: new Float32Array(EDIT_MAX_ROWS * 2),
      rowWidths: new Float32Array(EDIT_MAX_ROWS),
      mesh,
      nVerts: 0,
      rowCount: 0,
      editable: true,
      uniforms: material.userData.roadUniforms,
    };
    this.routes.push(route);
    return route;
  }

  _rebuildEditableRoundabout(rb) {
    const r = rb.route;
    const COLS = LATERAL_COLUMNS;
    r.cx = rb.cx;
    r.cz = rb.cz;
    r.radius = rb.radius;
    r.width = rb.width;
    r.maxWidth = rb.width;
    r.uniforms.uRoadType.value = ROAD_TYPES['mao-unica'];
    r.uniforms.uRoadWidth.value = rb.width;
    r.uniforms.uJoinStart.value = 0;
    r.uniforms.uJoinEnd.value = 0;
    r.uniforms.uJoinRingS.value.set(0, 0, 0);
    r.uniforms.uJoinRingE.value.set(0, 0, 0);
    r.uniforms.uIsRing.value = 1;
    const bArr = r.mesh.geometry.attributes.aRoadBase.array;

    const circumference = TAU * rb.radius;
    const segments = Math.min(EDIT_MAX_ROWS - 1, Math.max(48, Math.ceil(circumference / 2.0)));
    const rows = segments + 1;
    const arcTotal = Math.max(1, Math.round(circumference / 6)) * 6;

    const xz = r.xz, xzc = r.xzCenter, rw = r.rowWidths;
    const uvAttr = r.mesh.geometry.attributes.uv;
    const wAttr = r.mesh.geometry.attributes.aRoadWidth;
    const uvs = uvAttr.array;
    const wArr = wAttr.array;
    const width = rb.width;

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < rows; i++) {
      const a = (i / segments) * TAU;
      const px = rb.cx + Math.cos(a) * rb.radius;
      const pz = rb.cz + Math.sin(a) * rb.radius;
      const tx = -Math.sin(a);
      const tz = Math.cos(a);
      const arc = (i / segments) * arcTotal;

      xzc[i * 2] = px;
      xzc[i * 2 + 1] = pz;
      rw[i] = width;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;

      const sx = tz, sz = -tx;
      for (let j = 0; j < COLS; j++) {
        const u = j / (COLS - 1);
        const off = (0.5 - u) * width;
        const k = i * COLS + j;
        xz[k * 2] = px + sx * off;
        xz[k * 2 + 1] = pz + sz * off;
        uvs[k * 2] = u;
        uvs[k * 2 + 1] = arc;
        wArr[k] = width;
        bArr[k] = width;
      }

      let s = r.samples[i];
      if (!s) { s = { x: 0, z: 0, tx: 0, tz: 0, w: width }; r.samples[i] = s; }
      s.x = px; s.z = pz; s.tx = tx; s.tz = tz; s.w = width;
    }
    r.samples.length = rows;
    r.mesh.geometry.attributes.aRoadBase.needsUpdate = true;

    r.rowCount = rows;
    r.nVerts = rows * COLS;
    r.length = circumference;
    r.spacing = circumference / segments;
    r.uniforms.uRoadLength.value = circumference;
    r.bbox.minX = minX; r.bbox.maxX = maxX; r.bbox.minZ = minZ; r.bbox.maxZ = maxZ;

    uvAttr.needsUpdate = true;
    wAttr.needsUpdate = true;
    r.mesh.geometry.setDrawRange(0, segments * (COLS - 1) * 6);
    r.mesh.visible = !r.hidden;
    this._writeEditableHeights(r, true);
  }

  /**
   * Reconstrói a rota interpolando suavemente a largura entre cada waypoint (Tapering)
   * e recalcula as normais considerando as bordas não-paralelas.
   */
  _rebuildEditorRoute(er) {
    const r = er.route;
    const COLS = LATERAL_COLUMNS;
    const wps = er.waypoints;

    if (!er.widths) er.widths = [];
    while (er.widths.length < wps.length) er.widths.push(er.width || 14);
    if (er.widths.length > wps.length) er.widths.length = wps.length;

    r.type = er.type;
    r.width = er.width;
    r.waypoints = wps;
    r.waypointWidths = er.widths;
    r.uniforms.uRoadType.value = this._typeId(er.type);
    r.uniforms.uRoadWidth.value = er.width;

    let curve = null;
    let length = 0;
    let adj = null;
    if (wps.length >= 2) {
      adj = this._applyRoundaboutJunctions(wps, er.widths, er.width);
      curve = new THREE.CatmullRomCurve3(adj.pts.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
      curve.arcLengthDivisions = Math.max(200, adj.pts.length * 60);
      length = curve.getLength();
    }

    if (!curve || !(length > 0.5)) { this._hideEditorRoute(r); return; }

    // Pontas ligadas a rotatórias: amostragem mais fina (curva do meio-fio suave) e alargamento.
    const J = this.junction;
    const ends = [];
    if (adj.ringStart) ends.push({ atStart: true, info: adj.ringStart });
    if (adj.ringEnd) ends.push({ atStart: false, info: adj.ringEnd });
    const fillet = Math.max(0, J.fillet || 0);
    const fineZone = fillet + J.overlap + 10;

    const arcs = [];
    for (let a = 0; a < length;) {
      arcs.push(a);
      const dS = adj.ringStart ? a : Infinity;
      const dE = adj.ringEnd ? length - a : Infinity;
      a += Math.min(dS, dE) < fineZone ? 0.75 : this.sampleSpacing;
    }
    if (arcs.length >= 2 && length - arcs[arcs.length - 1] < 0.25) arcs.pop();
    arcs.push(length);
    if (arcs.length > EDIT_MAX_ROWS) {
      arcs.length = 0;
      for (let i = 0; i < EDIT_MAX_ROWS; i++) arcs.push((i / (EDIT_MAX_ROWS - 1)) * length);
    }
    const rows = Math.max(2, arcs.length);
    const segments = rows - 1;
    const tmpP = this._tmpRowPoint || (this._tmpRowPoint = new THREE.Vector3());
    const tmpT = this._tmpRowTangent || (this._tmpRowTangent = new THREE.Vector3());

    // Meia-largura do asfalto com o meio-fio em arco (raio `fillet`) tangente à via e ao anel externo.
    // Limitada para que a última linha da via fique dentro do anel (não sobra "dente" fora).
    const flareHalf = (px, pz, baseHalf, arc) => {
      let h = baseHalf;
      if (fillet <= 0.01) return h;
      for (const e of ends) {
        if ((e.atStart ? arc : length - arc) > fineZone * 2) continue;
        const { ring, outer: Ro } = e.info;
        const hc = baseHalf + fillet;
        const sc2 = (Ro + fillet) * (Ro + fillet) - hc * hc;
        if (sc2 <= 0) continue;
        const sc = Math.sqrt(sc2);
        const s = Math.hypot(px - ring.cx, pz - ring.cz);
        if (s >= sc) continue;
        const st = (sc * Ro) / (Ro + fillet);
        const ht = (hc * Ro) / (Ro + fillet);
        let hh = s <= st ? ht : hc - Math.sqrt(Math.max(0, fillet * fillet - (s - sc) * (s - sc)));
        const sEnd = Math.max(0, Ro - J.overlap);
        const hMax = Math.sqrt(Math.max(0, Ro * Ro - sEnd * sEnd)) - 0.3;
        hh = Math.min(hh, Math.max(baseHalf, hMax));
        if (hh > h) h = hh;
      }
      return h;
    };

    const xz = r.xz, xzc = r.xzCenter, rw = r.rowWidths;
    const uvAttr = r.mesh.geometry.attributes.uv;
    const wAttr = r.mesh.geometry.attributes.aRoadWidth;
    const bAttr = r.mesh.geometry.attributes.aRoadBase;
    const uvs = uvAttr.array;
    const wArr = wAttr.array;
    const bArr = bAttr.array;
    const ctrlWidths = adj.widths;
    const nCtrl = ctrlWidths.length;

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    let maxW = 0;

    for (let i = 0; i < rows; i++) {
      const arc = arcs[i];
      const uArc = THREE.MathUtils.clamp(arc / length, 0, 1);
      const p = curve.getPointAt(uArc, tmpP);
      const t = curve.getTangentAt(Math.min(Math.max(uArc, 0.0001), 0.9999), tmpT);
      const tl = Math.hypot(t.x, t.z) || 1;
      const tx = t.x / tl, tz = t.z / tl;

      // Interpola a largura no parâmetro exato da spline correspondente ao arco uArc
      const tSpline = curve.getUtoTmapping ? curve.getUtoTmapping(uArc) : uArc;
      const scaledIdx = tSpline * (nCtrl - 1);
      const idx0 = Math.min(Math.floor(scaledIdx), nCtrl - 1);
      const idx1 = Math.min(idx0 + 1, nCtrl - 1);
      const frac = scaledIdx - idx0;
      const smoothFrac = frac * frac * (3 - 2 * frac);
      const rowW = THREE.MathUtils.lerp(ctrlWidths[idx0], ctrlWidths[idx1], smoothFrac);
      const geoW = 2 * flareHalf(p.x, p.z, rowW * 0.5, arc); // asfalto real (boca alargada)

      rw[i] = geoW;
      if (geoW > maxW) maxW = geoW;

      xzc[i * 2] = p.x; xzc[i * 2 + 1] = p.z;
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;

      const sx = tz, sz = -tx;
      for (let j = 0; j < COLS; j++) {
        const u = j / (COLS - 1);
        const off = (0.5 - u) * geoW;
        const k = i * COLS + j;
        xz[k * 2] = p.x + sx * off;
        xz[k * 2 + 1] = p.z + sz * off;
        uvs[k * 2] = u;
        uvs[k * 2 + 1] = arc;
        wArr[k] = geoW;
        bArr[k] = rowW;
      }

      let s = r.samples[i];
      if (!s) { s = { x: 0, z: 0, tx: 0, tz: 0, w: rowW }; r.samples[i] = s; }
      s.x = p.x; s.z = p.z; s.tx = tx; s.tz = tz; s.w = rowW;
    }
    r.samples.length = rows;

    r.rowCount = rows;
    r.nVerts = rows * COLS;
    r.length = length;
    r.maxWidth = maxW || er.width;
    r.spacing = length / segments;
    r.uniforms.uRoadLength.value = length;
    r.uniforms.uJoinStart.value = adj && adj.joinStart ? 1 : 0;
    r.uniforms.uJoinEnd.value = adj && adj.joinEnd ? 1 : 0;
    const setRing = (u, info) => {
      if (info) u.value.set(info.ring.cx, info.ring.cz, info.outer);
      else u.value.set(0, 0, 0);
    };
    setRing(r.uniforms.uJoinRingS, adj.ringStart);
    setRing(r.uniforms.uJoinRingE, adj.ringEnd);

    // Avenida reta sobre um eixo da grade da cidade? Então o shader desenha os cruzamentos.
    let gridAxis = 0, gridDir = 1;
    if (this.city && this.city.layout && adj.pts.length >= 2) {
      const first = adj.pts[0], last = adj.pts[adj.pts.length - 1];
      if (adj.pts.every((p) => Math.abs(p[1]) < 0.5)) { gridAxis = 1; gridDir = Math.sign(last[0] - first[0]) || 1; }
      else if (adj.pts.every((p) => Math.abs(p[0]) < 0.5)) { gridAxis = 2; gridDir = Math.sign(last[1] - first[1]) || 1; }
    }
    r.uniforms.uGridAxis.value = gridAxis;
    r.uniforms.uGridDir.value = gridDir;
    r.bbox.minX = minX; r.bbox.maxX = maxX; r.bbox.minZ = minZ; r.bbox.maxZ = maxZ;

    // Bocas no anel: onde a linha de bordo externa da rotatória deve ser interrompida.
    r.junctionMouths = ends.map((e) => {
      const { ring, rx, rz, outer } = e.info;
      // meia-largura do asfalto na ponta (já alargada): o meio-fio encontra o anel ali
      const mouthHalf = (e.atStart ? rw[0] : rw[rows - 1]) * 0.5;
      const baseHalf = (e.atStart ? bArr[0] : bArr[(rows - 1) * COLS]) * 0.5;
      return {
        ring, x: ring.cx + rx * outer, z: ring.cz + rz * outer, hw: mouthHalf + 0.4,
        rx, rz, outer, baseHalf, atStart: e.atStart, oneWay: er.type === 'mao-unica',
      };
    });

    uvAttr.needsUpdate = true;
    wAttr.needsUpdate = true;
    bAttr.needsUpdate = true;
    r.mesh.geometry.setDrawRange(0, segments * (COLS - 1) * 6);
    r.mesh.visible = !r.hidden;
    this._writeEditableHeights(r, true);
    this._updateRingMouths();
  }

  /** Copia as bocas de todas as vias ligadas para os uniforms de cada rotatória (sem realocar nada). */
  _updateRingMouths() {
    for (const ring of this.routes) {
      if (ring.kind !== 'roundabout') continue;
      const arr = ring.uniforms.uMouths.value;
      let n = 0;
      if (!ring.hidden) {
        for (const r of this.routes) {
          if (r.kind === 'roundabout' || r.hidden || !r.rowCount || !r.junctionMouths) continue;
          for (const m of r.junctionMouths) {
            if (m.ring === ring && n < MAX_RING_MOUTHS) arr[n++].set(m.x, m.z, m.hw, 1);
          }
        }
      }
      for (; n < MAX_RING_MOUTHS; n++) arr[n].set(0, 0, 0, 0);
    }
    this._updateYieldSigns();
  }

  /**
   * Placa R-2 "Dê a preferência" (triângulo invertido, borda vermelha) no meio-fio direito
   * de cada entrada de rotatória — padrão do CTB em rotatórias. Instâncias pré-alocadas.
   */
  _ensureYieldSigns() {
    if (this._yieldSigns || !this.group) return this._yieldSigns;
    const tri = (side) => {
      const h = side * Math.sqrt(3) / 2;
      const s = new THREE.Shape();
      s.moveTo(-side / 2, h / 3);
      s.lineTo(side / 2, h / 3);
      s.lineTo(0, -2 * h / 3);
      s.closePath();
      return new THREE.ShapeGeometry(s);
    };
    const red = new THREE.InstancedMesh(tri(0.9), new THREE.MeshStandardMaterial({ color: 0xc8161d, roughness: 0.5, side: THREE.DoubleSide }), MAX_YIELD_SIGNS);
    const white = new THREE.InstancedMesh(tri(0.62), new THREE.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.5 }), MAX_YIELD_SIGNS);
    const post = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.04, 0.04, 2.3, 6), new THREE.MeshStandardMaterial({ color: 0x8c8c8c, metalness: 0.6, roughness: 0.4 }), MAX_YIELD_SIGNS);
    for (const m of [red, white, post]) {
      m.count = 0;
      m.frustumCulled = false;
      m.castShadow = true;
      m.name = 'YieldSign';
      this.group.add(m);
    }
    this._yieldSigns = { red, white, post };
    return this._yieldSigns;
  }

  _updateYieldSigns() {
    const signs = this._ensureYieldSigns();
    if (!signs) return;
    const J = this.junction;
    const d = this._dummy;
    let n = 0;
    for (const r of this.routes) {
      if (r.kind === 'roundabout' || r.hidden || !r.rowCount || !r.junctionMouths) continue;
      for (const m of r.junctionMouths) {
        if (n >= MAX_YIELD_SIGNS || m.ring.hidden) continue;
        if (m.oneWay && m.atStart) continue; // via de mão única que só SAI do anel
        const s = m.outer + 5.5;
        const lat = junctionFlareHalf(s, m.baseHalf, m.outer, J.fillet || 0, J.overlap) + 1.3;
        // quem chega anda em -r̂; o lado direito dele é (r̂z, -r̂x)
        const x = m.ring.cx + m.rx * s + m.rz * lat;
        const z = m.ring.cz + m.rz * s - m.rx * lat;
        const y = this.getTerrainHeight(x, z);
        const ry = Math.atan2(m.rx, m.rz); // face da placa voltada para quem chega
        d.position.set(x, y + 1.15, z); d.rotation.set(0, ry, 0); d.scale.set(1, 1, 1); d.updateMatrix();
        signs.post.setMatrixAt(n, d.matrix);
        d.position.set(x, y + 2.35, z); d.updateMatrix();
        signs.red.setMatrixAt(n, d.matrix);
        d.position.set(x + m.rx * 0.012, y + 2.35, z + m.rz * 0.012); d.updateMatrix();
        signs.white.setMatrixAt(n, d.matrix);
        n++;
      }
    }
    for (const k of ['red', 'white', 'post']) {
      signs[k].count = n;
      signs[k].instanceMatrix.needsUpdate = true;
    }
    this.yieldSignCount = n;
  }

  _hideEditorRoute(r) {
    r.rowCount = 0;
    r.nVerts = 0;
    r.length = 0;
    r.samples.length = 0;
    r.bbox.minX = Infinity; r.bbox.maxX = -Infinity; r.bbox.minZ = Infinity; r.bbox.maxZ = -Infinity;
    r.mesh.geometry.setDrawRange(0, 0);
    r.mesh.visible = false;
    r.junctionMouths = null;
    this._updateRingMouths();
  }

  _writeEditableHeights(route, recomputeNormals) {
    const n = route.nVerts;
    if (!n) return;
    const geo = route.mesh.geometry;
    const pos = geo.attributes.position;
    const arr = pos.array;
    const xz = route.xz;
    const off = this.roadOffset;

    for (let k = 0; k < n; k++) {
      arr[k * 3] = xz[k * 2];
      arr[k * 3 + 1] = this.getTerrainHeight(xz[k * 2], xz[k * 2 + 1]) + off;
      arr[k * 3 + 2] = xz[k * 2 + 1];
    }
    pos.needsUpdate = true;

    if (recomputeNormals) this._writeGridNormals(route);
  }

  /**
   * Calcula normais a partir das posições reais da malha (suporta bordas não-paralelas
   * produzidas pelo afunilamento de largura entre waypoints).
   */
  _writeGridNormals(route) {
    const COLS = LATERAL_COLUMNS;
    const rows = route.rowCount;
    const geo = route.mesh.geometry;
    const p = geo.attributes.position.array;
    const nAttr = geo.attributes.normal;
    const nrm = nAttr.array;

    for (let i = 0; i < rows; i++) {
      const i0 = i > 0 ? i - 1 : 0, i1 = i < rows - 1 ? i + 1 : rows - 1;
      for (let j = 0; j < COLS; j++) {
        const j0 = j > 0 ? j - 1 : 0, j1 = j < COLS - 1 ? j + 1 : COLS - 1;
        const a = (i1 * COLS + j) * 3, b = (i0 * COLS + j) * 3;
        const c = (i * COLS + j1) * 3, d = (i * COLS + j0) * 3;
        const rx = p[a] - p[b], ry = p[a + 1] - p[b + 1], rz = p[a + 2] - p[b + 2];
        const cx = p[c] - p[d], cy = p[c + 1] - p[d + 1], cz = p[c + 2] - p[d + 2];
        let nx = cy * rz - cz * ry;
        let ny = cz * rx - cx * rz;
        let nz = cx * ry - cy * rx;
        const l = Math.hypot(nx, ny, nz);
        if (l > 1e-6) {
          nx /= l; ny /= l; nz /= l;
          if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
        } else {
          nx = 0; ny = 1; nz = 0;
        }
        const k = (i * COLS + j) * 3;
        nrm[k] = nx; nrm[k + 1] = ny; nrm[k + 2] = nz;
      }
    }
    nAttr.needsUpdate = true;
  }

  _flushEditorRoutes() {
    let changed = false;
    for (const rb of this.editor.roundabouts) {
      if (!rb.dirty) continue;
      rb.dirty = false;
      this._rebuildEditableRoundabout(rb);
      changed = true;
    }
    for (const er of this.editor.routes) {
      if (!er.dirty) continue;
      er.dirty = false;
      this._rebuildEditorRoute(er);
      changed = true;
    }
    if (changed) {
      this._syncEditorGUI();
      this._syncRoundaboutGUI();
    }
  }

  // ===========================================================================
  // ROAD EDITOR — API pública
  // ===========================================================================

  get isEditing() { return this.editor.active; }

  attachCameraRig(orbitCamera) {
    this._cameraRig = orbitCamera;
    if (orbitCamera && typeof orbitCamera.setEditorMode === 'function') {
      orbitCamera.setEditorMode(this.editor.active);
    }
    return this;
  }

  attachEditor({ camera, domElement, groundMesh = null, playerPosition = null, orbitCamera = null } = {}) {
    if (!camera || !domElement) throw new Error('RoadSystem.attachEditor: informe { camera, domElement }.');
    this.detachEditor();

    this._camera = camera;
    this._dom = domElement;
    this._ground = groundMesh || (this.city ? this.city.groundMesh : null);
    this._player = playerPosition;
    if (orbitCamera) this.attachCameraRig(orbitCamera);
    this._ensureEditorAssets();

    const cap = { capture: true, passive: false };
    const l = {
      down: (e) => { if (this.handlePointerDown(e)) e.stopPropagation(); },
      move: (e) => { if (this.handlePointerMove(e)) e.stopPropagation(); },
      up: (e) => { if (this.handlePointerUp(e)) e.stopPropagation(); },
      keydown: (e) => { if (this.handleKeyDown(e)) e.stopPropagation(); },
      keyup: (e) => { this.handleKeyUp(e); },
      blur: () => this._keys.clear(),
      ctx: (e) => { if (this.editor.active) e.preventDefault(); },
    };
    window.addEventListener('pointerdown', l.down, cap);
    window.addEventListener('pointermove', l.move, cap);
    window.addEventListener('pointerup', l.up, cap);
    window.addEventListener('pointercancel', l.up, cap);
    window.addEventListener('keydown', l.keydown, cap);
    window.addEventListener('keyup', l.keyup, cap);
    window.addEventListener('blur', l.blur);
    domElement.addEventListener('contextmenu', l.ctx);
    this._listeners = l;
    return this;
  }

  detachEditor() {
    const l = this._listeners;
    if (!l) return;
    window.removeEventListener('pointerdown', l.down, true);
    window.removeEventListener('pointermove', l.move, true);
    window.removeEventListener('pointerup', l.up, true);
    window.removeEventListener('pointercancel', l.up, true);
    window.removeEventListener('keydown', l.keydown, true);
    window.removeEventListener('keyup', l.keyup, true);
    window.removeEventListener('blur', l.blur);
    if (this._dom) this._dom.removeEventListener('contextmenu', l.ctx);
    this._listeners = null;
    this.setEditMode(false);
  }

  setEditMode(enabled) {
    enabled = !!enabled;
    if (enabled === this.editor.active) return true;

    if (enabled && !this._dom) {
      console.warn('[RoadSystem] chame roads.attachEditor(...) antes de ativar o Modo Edição.');
      this._syncEditToggleGUI(false);
      return false;
    }

    this.editor.active = enabled;
    if (this._cameraRig && typeof this._cameraRig.setEditorMode === 'function') {
      this._cameraRig.setEditorMode(enabled);
    }
    if (this._camera && enabled && this._camera.far < 60000) {
      this._camera.far = 60000;
      this._camera.updateProjectionMatrix();
    }

    if (enabled) {
      if (this._player) this.editorFocus.copy(this._player);
      else if (this._camera) this.editorFocus.copy(this._camera.position);
      if (this.scene && this.scene.fog) {
        this._savedFog = { near: this.scene.fog.near, far: this.scene.fog.far };
        this.scene.fog.near = 15000;
        this.scene.fog.far = 50000;
      }
      this.group.visible = true;
      this._dom.style.touchAction = 'none';
      this._dom.style.cursor = this.editor.tool === 'objetos' ? 'pointer' : 'crosshair';
    } else {
      this.editor.drag = null;
      this.editor.hovered = null;
      this._keys.clear();
      if (this.scene && this.scene.fog && this._savedFog) {
        this.scene.fog.near = this._savedFog.near;
        this.scene.fog.far = this._savedFog.far;
      }
      if (this.objectEditor) this.objectEditor.deselect();
      if (this._dom) this._dom.style.cursor = '';
    }
    if (this._markers) this._markers.visible = enabled;
    this._markersDirty = true;
    if (this._hintEl) this._hintEl.style.display = enabled ? 'block' : 'none';
    this._syncEditToggleGUI(enabled);
    if (this.onEditModeChange) this.onEditModeChange(enabled);
    return true;
  }

  setAerialOverview(distance = 1400) {
    if (!this._cameraRig) return;
    this._cameraRig.setEditorMode(true);
    this._cameraRig.distance = distance;
    this._cameraRig.pitch = THREE.MathUtils.degToRad(82);
  }

  newEditorRoute(type = null, width = null) {
    this._recordRoadUndo('Criar nova rota');
    const t = type || (this._edUi ? this._edUi.tipo : 'via-dupla');
    const w = width || (this._edUi ? this._edUi.largura : 14);

    const route = this._editorPool.pop() || this._createEditableRoute(t, w);
    route.hidden = false;
    route.kind = 'route';
    route.closed = false;
    route.waypoints = [];
    route.waypointWidths = [];

    const er = {
      name: `Rota ${this.editor.routes.length + 1}`,
      waypoints: route.waypoints,
      widths: route.waypointWidths,
      type: t,
      width: w,
      route,
      dirty: true,
    };
    this.editor.routes.push(er);
    this.editor.activeIndex = this.editor.routes.length - 1;
    this.editor.selected = null;
    this._syncEditorGUI();
    return er;
  }

  addEditorWaypoint(x, z) {
    this._recordRoadUndo('Adicionar waypoint');
    let er = this.editor.routes[this.editor.activeIndex];
    if (!er) {
      const t = this._edUi ? this._edUi.tipo : 'via-dupla';
      const w = this._edUi ? this._edUi.largura : 14;
      const route = this._editorPool.pop() || this._createEditableRoute(t, w);
      route.hidden = false;
      route.kind = 'route';
      route.closed = false;
      route.waypoints = [];
      route.waypointWidths = [];
      er = {
        name: `Rota ${this.editor.routes.length + 1}`,
        waypoints: route.waypoints,
        widths: route.waypointWidths,
        type: t,
        width: w,
        route,
        dirty: true,
      };
      this.editor.routes.push(er);
      this.editor.activeIndex = this.editor.routes.length - 1;
    }

    const last = er.waypoints[er.waypoints.length - 1];
    if (last && Math.hypot(last[0] - x, last[1] - z) < 0.5) return;

    const inheritW = er.widths.length ? er.widths[er.widths.length - 1] : er.width;
    er.waypoints.push([x, z]);
    er.widths.push(inheritW);
    er.dirty = true;
    this.editor.selected = { kind: 'route', r: this.editor.activeIndex, w: er.waypoints.length - 1 };
    this._syncEditorGUI();
  }

  insertWaypointInMiddle(x = null, z = null) {
    this._recordRoadUndo('Inserir waypoint no meio');
    if (x === null || z === null) {
      const er = this.editor.routes[this.editor.activeIndex];
      if (!er || er.waypoints.length < 2) return;
      const selW = (this.editor.selected && this.editor.selected.kind === 'route' && this.editor.selected.r === this.editor.activeIndex)
        ? this.editor.selected.w
        : 0;
      const i0 = Math.min(selW, er.waypoints.length - 2);
      const a = er.waypoints[i0], b = er.waypoints[i0 + 1];
      const mx = (a[0] + b[0]) * 0.5, mz = (a[1] + b[1]) * 0.5;
      const mw = ((er.widths[i0] ?? er.width) + (er.widths[i0 + 1] ?? er.width)) * 0.5;
      er.waypoints.splice(i0 + 1, 0, [mx, mz]);
      er.widths.splice(i0 + 1, 0, mw);
      er.dirty = true;
      this.editor.selected = { kind: 'route', r: this.editor.activeIndex, w: i0 + 1 };
      this._syncEditorGUI();
      return;
    }

    let bestR = this.editor.activeIndex;
    let bestSeg = 0;
    let bestT = 0.5;
    let bestDist2 = Infinity;

    for (let r = 0; r < this.editor.routes.length; r++) {
      const er = this.editor.routes[r];
      if (er.route.hidden || er.waypoints.length < 2) continue;
      for (let i = 0; i < er.waypoints.length - 1; i++) {
        const ax = er.waypoints[i][0], az = er.waypoints[i][1];
        const dx = er.waypoints[i + 1][0] - ax, dz = er.waypoints[i + 1][1] - az;
        const l2 = dx * dx + dz * dz;
        let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = ax + dx * t - x, ez = az + dz * t - z;
        const d2 = ex * ex + ez * ez;
        if (d2 < bestDist2) {
          bestDist2 = d2;
          bestR = r;
          bestSeg = i;
          bestT = t;
        }
      }
    }

    const er = this.editor.routes[bestR];
    if (!er) return;
    const w0 = er.widths[bestSeg] ?? er.width;
    const w1 = er.widths[bestSeg + 1] ?? er.width;
    const interpW = THREE.MathUtils.lerp(w0, w1, bestT);
    er.waypoints.splice(bestSeg + 1, 0, [x, z]);
    er.widths.splice(bestSeg + 1, 0, interpW);
    er.dirty = true;
    this.editor.activeIndex = bestR;
    this.editor.selected = { kind: 'route', r: bestR, w: bestSeg + 1 };
    this._syncEditorGUI();
  }

  /** Iguala todos os waypoints da rota ativa para a largura atual do slider. */
  applyUniformWidthToActiveRoute() {
    const er = this.editor.routes[this.editor.activeIndex];
    if (!er || !this._edUi) return;
    this._recordRoadUndo(`Igualar largura em ${er.name}`);
    const w = this._edUi.largura;
    er.width = w;
    er.widths = er.waypoints.map(() => w);
    er.dirty = true;
    this._syncEditorGUI();
  }

  removeSelectedWaypoint() {
    const sel = this.editor.selected;
    if (!sel || sel.kind !== 'route') return;
    const er = this.editor.routes[sel.r];
    if (!er || !er.waypoints[sel.w]) return;
    this._recordRoadUndo('Remover waypoint');
    er.waypoints.splice(sel.w, 1);
    if (er.widths) er.widths.splice(sel.w, 1);
    er.dirty = true;
    this.editor.selected = er.waypoints.length ? { kind: 'route', r: sel.r, w: Math.min(sel.w, er.waypoints.length - 1) } : null;
    this.editor.drag = null;
    this._syncEditorGUI();
  }

  removeLastEditorWaypoint() {
    const er = this.editor.routes[this.editor.activeIndex];
    if (!er || !er.waypoints.length) return;
    this._recordRoadUndo('Remover último waypoint');
    er.waypoints.pop();
    if (er.widths) er.widths.pop();
    er.dirty = true;
    this.editor.selected = null;
    this.editor.drag = null;
    this._syncEditorGUI();
  }

  deleteActiveEditorRoute() {
    const idx = this.editor.activeIndex;
    const er = this.editor.routes[idx];
    if (!er) return;
    this._recordRoadUndo(`Apagar ${er.name}`);
    er.route.hidden = true;
    this._hideEditorRoute(er.route);
    this._editorPool.push(er.route);
    this.editor.routes.splice(idx, 1);
    this.editor.activeIndex = this.editor.routes.length ? Math.min(idx, this.editor.routes.length - 1) : -1;
    this.editor.selected = null;
    this.editor.hovered = null;
    this.editor.drag = null;
    this._syncEditorGUI();
  }

  cycleEditorRoute(dir) {
    const n = this.editor.routes.length;
    if (!n) return;
    this.editor.activeIndex = (this.editor.activeIndex + dir + n) % n;
    this.editor.selected = null;
    this._syncEditorGUI();
  }

  cycleRoundabout(dir) {
    const n = this.editor.roundabouts.length;
    if (!n) return;
    this.editor.activeRoundaboutIndex = (this.editor.activeRoundaboutIndex + dir + n) % n;
    this._syncRoundaboutGUI();
  }

  toggleActiveRoundaboutHidden() {
    const rb = this.editor.roundabouts[this.editor.activeRoundaboutIndex];
    if (!rb) return;
    this._recordRoadUndo('Ocultar/Mostrar rotatória');
    if (rb.route.hidden) this.showRoute(rb.route.id);
    else this.hideRoute(rb.route.id);
    this._syncRoundaboutGUI();
  }

  getEditorRoutes() {
    return this.editor.routes.map((er) => ({
      waypoints: er.waypoints.map(([x, z]) => [x, z]),
      widths: (er.widths || er.waypoints.map(() => er.width)).slice(),
      type: er.type,
      width: er.width,
    }));
  }

  /**
   * Exporta rotatórias, rotas (com número único se a largura for uniforme ou array
   * de larguras se houver afunilamento) e os overrides de objetos.
   */
  exportRoutesToConsole() {
    const rbLines = [];
    for (const rb of this.editor.roundabouts) {
      if (rb.route.hidden) continue;
      rbLines.push(`roads.addRoundabout(${+rb.cx.toFixed(1)}, ${+rb.cz.toFixed(1)}, ${+rb.radius.toFixed(1)}, ${+rb.width.toFixed(1)});`);
    }

    const routeLines = [];
    for (const er of this.editor.routes) {
      if (er.route.hidden || er.waypoints.length < 2) continue;
      const pts = er.waypoints.map(([x, z]) => `[${x.toFixed(1)}, ${z.toFixed(1)}]`).join(', ');
      const ws = (er.widths && er.widths.length === er.waypoints.length) ? er.widths : null;
      const isVariable = ws && ws.some((w) => Math.abs(w - ws[0]) > 0.05);
      const widthArg = isVariable
        ? `[${ws.map((w) => +w.toFixed(1)).join(', ')}]`
        : `${+(ws ? ws[0] : er.width).toFixed(1)}`;
      routeLines.push(`roads.addRoute([${pts}], '${er.type}', ${widthArg});`);
    }

    const objText = this.objectEditor ? this.objectEditor.exportText() : '';

    let code = '// === Malha Viária Completa (substitua as chamadas addRoundabout/addRoute antes de city.populate) ===\n';
    if (rbLines.length) code += rbLines.join('\n') + '\n';
    if (routeLines.length) code += routeLines.join('\n') + '\n';
    if (objText) code += '\n' + objText + '\n';

    code = code.trimEnd();
    console.log(code);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).catch(() => {});
    } catch (_) { /* ok */ }
    return code;
  }

  attachObjectEditor(editor) {
    this.objectEditor = editor;
    if (this._gui) editor.buildGUI(this._gui);
    return this;
  }

  setTool(tool) {
    this.editor.tool = tool === 'objetos' ? 'objetos' : 'estradas';
    if (this.editor.tool !== 'objetos' && this.objectEditor) this.objectEditor.deselect();
    this.editor.drag = null;
    if (this._dom && this.editor.active) this._dom.style.cursor = this.editor.tool === 'objetos' ? 'pointer' : 'crosshair';
    if (this._edUi) { this._edUi.ferramenta = this.editor.tool; if (this._edCtrl.tool) this._edCtrl.tool.updateDisplay(); }
  }

  _markEditorRoutesDirty() {
    for (const er of this.editor.routes) er.dirty = true;
  }

  // ===========================================================================
  // HANDLERS DE ENTRADA
  // ===========================================================================

  handlePointerDown(e) {
    if (!this.editor.active || !this._dom || e.button !== 0 || e.target !== this._dom) return false;
    this._setNdc(e);

    if (this.editor.tool === 'objetos' && this.objectEditor) {
      this._raycaster.setFromCamera(this._ndc, this._camera);
      const used = this.objectEditor.handlePointerDown(e, this._raycaster);
      if (used) {
        try { this._dom.setPointerCapture(e.pointerId); } catch (_) { /* ok */ }
        e.preventDefault();
      }
      return used;
    }

    const hit = this._pickWaypoint(e.clientX, e.clientY);
    if (hit) {
      this._preDragRoadSnap = this._snapshotRoadsState();
      this._selectMarker(hit);
      this.editor.drag = { ...hit, moved: false };
      try { this._dom.setPointerCapture(e.pointerId); } catch (_) { /* ok */ }
      this._dom.style.cursor = 'grabbing';
      e.preventDefault();
      return true;
    }

    const p = this._pickGround();
    if (!p) return false;

    if (e.shiftKey) {
      this.insertWaypointInMiddle(p.x, p.z);
    } else {
      this.addEditorWaypoint(p.x, p.z);
    }
    e.preventDefault();
    return true;
  }

  handlePointerMove(e) {
    if (!this.editor.active || !this._dom) return false;
    this._setNdc(e);

    if (this.editor.tool === 'objetos' && this.objectEditor) {
      const dragged = this.objectEditor.handlePointerMove(e);
      if (dragged) {
        this._dom.style.cursor = 'grabbing';
        return true;
      }
      if (e.target === this._dom) this._dom.style.cursor = 'pointer';
      return false;
    }

    const drag = this.editor.drag;
    if (drag) {
      const p = this._pickGroundAnalytic();
      if (!p) return true;
      if (drag.kind === 'roundabout') {
        const rb = this.editor.roundabouts[drag.r];
        if (rb && (Math.abs(rb.cx - p.x) > 1e-3 || Math.abs(rb.cz - p.z) > 1e-3)) {
          rb.cx = p.x;
          rb.cz = p.z;
          rb.dirty = true;
          drag.moved = true;
          this._markEditorRoutesDirty();
        }
      } else {
        const er = this.editor.routes[drag.r];
        if (er && er.waypoints[drag.w]) {
          if (Math.abs(er.waypoints[drag.w][0] - p.x) > 1e-3 || Math.abs(er.waypoints[drag.w][1] - p.z) > 1e-3) {
            er.waypoints[drag.w][0] = p.x;
            er.waypoints[drag.w][1] = p.z;
            er.dirty = true;
            drag.moved = true;
          }
        }
      }
      return true;
    }

    if (e.target === this._dom) {
      const hit = this._pickWaypoint(e.clientX, e.clientY);
      this.editor.hovered = hit;
      this._dom.style.cursor = hit ? 'grab' : 'crosshair';
    }
    return false;
  }

  handlePointerUp(e) {
    if (!this.editor.active) return false;
    if (this.editor.tool === 'objetos' && this.objectEditor) {
      const ended = this.objectEditor.handlePointerUp(e);
      if (ended) {
        try { this._dom.releasePointerCapture(e.pointerId); } catch (_) { /* ok */ }
        this._dom.style.cursor = 'pointer';
        return true;
      }
    }
    if (!this.editor.drag) return false;
    const wasMoved = this.editor.drag.moved;
    const snap = this._preDragRoadSnap;
    this._preDragRoadSnap = null;
    this.editor.drag = null;

    if (wasMoved && snap) {
      this._pushRoadUndoFromSnap('Mover ponto da pista/rotatória', snap);
    }

    try { this._dom.releasePointerCapture(e.pointerId); } catch (_) { /* ok */ }
    this._dom.style.cursor = this.editor.hovered ? 'grab' : 'crosshair';
    return true;
  }

  handleKeyDown(e) {
    if (!this.editor.active) return false;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return false;

    const key = (e.key || '').toLowerCase();
    const ctrl = e.ctrlKey || e.metaKey;

    // ATALHOS GLOBAIS: CTRL + Z (Desfazer) e CTRL + Y / CTRL + SHIFT + Z (Refazer)
    if (ctrl && key === 'z' && !e.shiftKey) {
      this.undo();
      e.preventDefault();
      return true;
    }
    if (ctrl && (key === 'y' || (key === 'z' && e.shiftKey))) {
      this.redo();
      e.preventDefault();
      return true;
    }

    if (this.editor.tool === 'objetos' && this.objectEditor) {
      if (this.objectEditor.handleKeyDown(e)) return true;
      if (!ctrl) this._keys.add(key);
      return false;
    }

    if (key === 'delete' || key === 'backspace') { this.removeSelectedWaypoint(); e.preventDefault(); return true; }
    if (key === 'enter') { if (!e.repeat) this.newEditorRoute(); e.preventDefault(); return true; }

    if (!ctrl) this._keys.add(key);
    return false;
  }

  handleKeyUp(e) {
    this._keys.delete((e.key || '').toLowerCase());
  }

  // ===========================================================================
  // PICKING, MARCADORES, OVERLAY MINIMIZÁVEL E CÂMERA
  // ===========================================================================

  _setNdc(e) {
    const rect = this._dom.getBoundingClientRect();
    this._ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this._ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

  _pickGround() {
    this._raycaster.setFromCamera(this._ndc, this._camera);
    if (this._ground) {
      const hits = this._raycaster.intersectObject(this._ground, false);
      if (hits.length) return { x: hits[0].point.x, z: hits[0].point.z };
    }
    return this._pickGroundAnalytic();
  }

  _pickGroundAnalytic() {
    if (!this._camera) return null;
    this._raycaster.setFromCamera(this._ndc, this._camera);
    const ray = this._raycaster.ray;
    if (ray.direction.y > -1e-4) return null;

    let y = this.city ? this.city.baseHeight || 0 : 0;
    let x = 0, z = 0;
    for (let it = 0; it < 4; it++) {
      const t = (y - ray.origin.y) / ray.direction.y;
      if (!(t > 0)) return null;
      x = ray.origin.x + ray.direction.x * t;
      z = ray.origin.z + ray.direction.z * t;
      y = this.getTerrainHeight(x, z);
    }
    return { x, z };
  }

  _markerScale(x, y, z) {
    const c = this._camera.position;
    return THREE.MathUtils.clamp(Math.hypot(c.x - x, c.y - y, c.z - z) * 0.012, 1, 45);
  }

  _pickWaypoint(clientX, clientY) {
    if (!this._camera || !this._dom) return null;
    const rect = this._dom.getBoundingClientRect();
    const v = this._tmpV;
    let best = null;
    let bestD = PICK_RADIUS_PX;

    const rbs = this.editor.roundabouts;
    for (let r = 0; r < rbs.length; r++) {
      if (rbs[r].route.hidden) continue;
      const x = rbs[r].cx, z = rbs[r].cz;
      const y = this.getTerrainHeight(x, z) + this.roadOffset;
      v.set(x, y + 1.25 * this._markerScale(x, y, z), z).project(this._camera);
      if (v.z < -1 || v.z > 1) continue;
      const sx = (v.x * 0.5 + 0.5) * rect.width + rect.left;
      const sy = (-v.y * 0.5 + 0.5) * rect.height + rect.top;
      const d = Math.hypot(sx - clientX, sy - clientY);
      if (d < bestD) { bestD = d; best = { kind: 'roundabout', r, w: 0, dist: d }; }
    }

    const routes = this.editor.routes;
    for (let r = 0; r < routes.length; r++) {
      if (routes[r].route.hidden) continue;
      const wps = routes[r].waypoints;
      for (let w = 0; w < wps.length; w++) {
        const x = wps[w][0], z = wps[w][1];
        const y = this.getTerrainHeight(x, z) + this.roadOffset;
        v.set(x, y + 1.25 * this._markerScale(x, y, z), z).project(this._camera);
        if (v.z < -1 || v.z > 1) continue;
        const sx = (v.x * 0.5 + 0.5) * rect.width + rect.left;
        const sy = (-v.y * 0.5 + 0.5) * rect.height + rect.top;
        const d = Math.hypot(sx - clientX, sy - clientY);
        if (d < bestD) { bestD = d; best = { kind: 'route', r, w, dist: d }; }
      }
    }
    return best;
  }

  _selectMarker(hit) {
    this.editor.selected = { kind: hit.kind, r: hit.r, w: hit.w };
    if (hit.kind === 'roundabout') {
      this.editor.activeRoundaboutIndex = hit.r;
      this._syncRoundaboutGUI();
    } else {
      this.editor.activeIndex = hit.r;
      this._syncEditorGUI();
    }
  }

  _ensureEditorAssets() {
    if (!this._markers) {
      const geo = new THREE.CylinderGeometry(0.55, 0.55, 2.5, 12);
      geo.translate(0, 1.25, 0);
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, opacity: 0.95, fog: false });
      const m = new THREE.InstancedMesh(geo, mat, EDIT_MAX_MARKERS);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.setColorAt(0, this._tmpColor.set(MARKER_COLORS.active));
      m.instanceColor.setUsage(THREE.DynamicDrawUsage);
      m.count = 0;
      m.frustumCulled = false;
      m.renderOrder = 999;
      m.visible = false;
      m.name = 'RoadEditorMarkers';
      (this.scene || this.group).add(m);
      this._markers = m;
    }

    if (!this._hintEl && typeof document !== 'undefined') {
      const el = document.createElement('div');
      el.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:9999;display:none;pointer-events:auto;'
        + 'font:12px/1.5 monospace;color:#cfe8ff;background:rgba(0,0,0,.78);padding:8px 12px;border-radius:6px;'
        + 'border:1px solid #00f2fe;max-width:480px;user-select:none;box-shadow:0 4px 14px rgba(0,0,0,.45);';

      const header = document.createElement('div');
      header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;cursor:pointer;';

      const title = document.createElement('b');
      title.style.color = '#00f2fe';
      title.textContent = '🛣️ SUITE DE LEVEL DESIGN (F2)';

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.textContent = '[-]';
      toggleBtn.title = 'Minimizar / Expandir ajuda';
      toggleBtn.style.cssText = 'background:rgba(0,242,254,0.15);color:#00f2fe;border:1px solid #00f2fe;'
        + 'border-radius:4px;padding:1px 7px;font:bold 11px monospace;cursor:pointer;';

      header.appendChild(title);
      header.appendChild(toggleBtn);

      const body = document.createElement('div');
      body.style.cssText = 'margin-top:6px;';
      body.innerHTML = '<b>Ctrl+Z / Ctrl+Y:</b> Desfazer e Refazer qualquer ação<br>'
        + '<b>Afinar Pista (Taper):</b> Clique num waypoint e ajuste "Largura (m)" só para aquele trecho<br>'
        + '<b>Modo Estradas:</b> Clique: novo ponto · Shift+Clique: inserir no meio · Arraste: mover<br>'
        + '<b>Modo Objetos:</b> Clique+Arraste: mover · Ctrl+D: duplicar · Ctrl+C/X/V · Tecla K: separar<br>'
        + '<b>Super Câmera:</b> Scroll ou Slider até 25.000m · WASD/Setas (+Shift): voar rápido';

      const toggleMinimize = (ev) => {
        ev.stopPropagation();
        this._hintMinimized = !this._hintMinimized;
        body.style.display = this._hintMinimized ? 'none' : 'block';
        toggleBtn.textContent = this._hintMinimized ? '[+]' : '[-]';
      };

      header.addEventListener('click', toggleMinimize);
      el.addEventListener('pointerdown', (ev) => ev.stopPropagation());

      el.appendChild(header);
      el.appendChild(body);
      document.body.appendChild(el);
      this._hintEl = el;
    }
  }

  _updateMarkers() {
    const m = this._markers;
    if (!m || !this._camera) return;

    const d = this._dummy;
    const col = this._tmpColor;
    const { routes, roundabouts, activeIndex, selected, hovered } = this.editor;
    let n = 0;

    // Só reescreve os marcadores (matrizes + cores + upload à GPU) quando algo que os afeta mudou:
    // câmera (escala por distância), seleção/hover, rota ativa, visibilidade ou posição dos waypoints.
    const cp = this._camera.position;
    let sig = cp.x * 1.0 + cp.y * 3.1 + cp.z * 5.3 + activeIndex * 7.7 + routes.length * 11 + roundabouts.length * 13;
    const selKey = (s) => (s ? (s.kind === 'route' ? 1 : 2) * 1000 + (s.r || 0) * 37 + (s.w || 0) * 3 + 1 : 0);
    sig += selKey(selected) * 17 + selKey(hovered) * 19 + (this.city ? this.city.terrainRevision || 0 : 0) * 23;
    for (let r = 0; r < roundabouts.length; r++) {
      const ra = roundabouts[r];
      sig += (ra.route.hidden ? 0 : 1) * (ra.cx * 1.7 + ra.cz * 2.3 + 1);
    }
    for (let r = 0; r < routes.length; r++) {
      const wps = routes[r].waypoints;
      const vis = routes[r].route.hidden ? 0 : 1;
      for (let w = 0; w < wps.length; w++) sig += vis * (wps[w][0] * 0.91 + wps[w][1] * 1.13 + 1);
    }
    if (!this._markersDirty && sig === this._markerSig) return;
    this._markerSig = sig;
    this._markersDirty = false;

    for (let r = 0; r < roundabouts.length && n < EDIT_MAX_MARKERS; r++) {
      if (roundabouts[r].route.hidden) continue;
      const x = roundabouts[r].cx, z = roundabouts[r].cz;
      const y = this.getTerrainHeight(x, z) + this.roadOffset;
      const s = this._markerScale(x, y, z) * 1.35;
      d.position.set(x, y, z);
      d.scale.set(s, s, s);
      d.updateMatrix();
      m.setMatrixAt(n, d.matrix);

      let hex = MARKER_COLORS.roundabout;
      if (hovered && hovered.kind === 'roundabout' && hovered.r === r) hex = MARKER_COLORS.hover;
      if (selected && selected.kind === 'roundabout' && selected.r === r) hex = MARKER_COLORS.selected;
      m.setColorAt(n, col.set(hex));
      n++;
    }

    for (let r = 0; r < routes.length && n < EDIT_MAX_MARKERS; r++) {
      if (routes[r].route.hidden) continue;
      const wps = routes[r].waypoints;
      for (let w = 0; w < wps.length && n < EDIT_MAX_MARKERS; w++) {
        const x = wps[w][0], z = wps[w][1];
        const y = this.getTerrainHeight(x, z) + this.roadOffset;
        const s = this._markerScale(x, y, z);
        d.position.set(x, y, z);
        d.scale.set(s, s, s);
        d.updateMatrix();
        m.setMatrixAt(n, d.matrix);

        let hex = r === activeIndex ? MARKER_COLORS.active : MARKER_COLORS.other;
        if (hovered && hovered.kind === 'route' && hovered.r === r && hovered.w === w) hex = MARKER_COLORS.hover;
        if (selected && selected.kind === 'route' && selected.r === r && selected.w === w) hex = MARKER_COLORS.selected;
        m.setColorAt(n, col.set(hex));
        n++;
      }
    }

    m.count = n;
    m.instanceMatrix.needsUpdate = true;
    if (n > 0) m.instanceColor.needsUpdate = true;
  }

  _panFocus(delta) {
    const k = this._keys;
    if (k.size && this._camera) {
      let f = 0, r = 0;
      if (k.has('w') || k.has('arrowup')) f += 1;
      if (k.has('s') || k.has('arrowdown')) f -= 1;
      if (k.has('d') || k.has('arrowright')) r += 1;
      if (k.has('a') || k.has('arrowleft')) r -= 1;

      if (f || r) {
        const dir = this._tmpDir;
        this._camera.getWorldDirection(dir);
        dir.y = 0;
        if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1);
        dir.normalize();

        const camDist = Math.max(15, this._camera.position.distanceTo(this.editorFocus));
        const baseSpeed = Math.max(80, camDist * 1.1);
        const speed = (k.has('shift') ? baseSpeed * 3.0 : baseSpeed) * delta;

        this.editorFocus.x += (dir.x * f - dir.z * r) * speed;
        this.editorFocus.z += (dir.z * f + dir.x * r) * speed;

        const lim = this.city && this.city.worldSize ? this.city.worldSize * 3.0 : 5000;
        this.editorFocus.x = THREE.MathUtils.clamp(this.editorFocus.x, -lim, lim);
        this.editorFocus.z = THREE.MathUtils.clamp(this.editorFocus.z, -lim, lim);
      }
    }
    this.editorFocus.y = this.getTerrainHeight(this.editorFocus.x, this.editorFocus.z);
  }

  // ===========================================================================
  // GUI (lil-gui)
  // ===========================================================================

  async _initGUI() {
    try {
      const mod = await import('lil-gui');
      const GUI = mod.default || mod.GUI;
      this._gui = new GUI({ title: '🛣️ Estradas & Level Design' });

      const el = this._gui.domElement;
      el.style.right = 'auto';
      el.style.left = '275px';

      const state = { roadOffset: this.roadOffset, visivel: this.group.visible };
      this._gui.add(state, 'roadOffset', -0.2, 0.5, 0.005).name('Offset do asfalto (Y)')
        .onChange((v) => this.setRoadOffset(v));
      this._gui.add(state, 'visivel').name('Mostrar estradas')
        .onChange((v) => { this.group.visible = v; });

      this._buildEditorGUI();
    } catch (err) {
      console.warn('[RoadSystem] lil-gui não disponível — debugGUI ignorado.', err);
    }
  }

  _buildEditorGUI() {
    const f = this._gui.addFolder('✏️ Road Editor (Rotas)');
    const ui = this._edUi = {
      modoEdicao: this.editor.active,
      tipo: 'via-dupla',
      largura: 14,
      info: 'nenhuma',
      pontoInfo: 'Rota inteira (clique num ponto p/ afinar)',
      undoInfo: 'Undo: 0 | Redo: 0',
      ferramenta: this.editor.tool,
    };
    const c = this._edCtrl;

    c.modo = f.add(ui, 'modoEdicao').name('Ativar Modo Edição (F2)').onChange((v) => this.setEditMode(v));
    c.tool = f.add(ui, 'ferramenta', ['estradas', 'objetos']).name('Ferramenta (botão esq.)')
      .onChange((v) => this.setTool(v));
    c.undoBtn = f.add({ uz: () => this.undo() }, 'uz').name('↩️ Desfazer Ação (Ctrl+Z)');
    c.redoBtn = f.add({ ry: () => this.redo() }, 'ry').name('↪️ Refazer Ação (Ctrl+Y)');
    c.undoInfo = f.add(ui, 'undoInfo').name('Histórico');
    c.undoInfo.disable();

    this._camCtrl.dist = f.add(this._camUi, 'distancia', 5, 25000, 10).name('🔭 Distância Câmera (m)')
      .onChange((v) => {
        if (this._cameraRig) {
          this._cameraRig.setEditorMode(true);
          this._cameraRig.distance = v;
        }
      });
    f.add({ top: () => this.setAerialOverview(1800) }, 'top').name('🦅 Visão Aérea da Ilha (1800m)');
    f.add({ topMax: () => this.setAerialOverview(6000) }, 'topMax').name('🛰️ Visão Satélite (6000m)');

    c.info = f.add(ui, 'info').name('Rota ativa');
    c.info.disable();
    c.pontoInfo = f.add(ui, 'pontoInfo').name('Alvo da Largura');
    c.pontoInfo.disable();

    f.add({ prev: () => this.cycleEditorRoute(-1) }, 'prev').name('◀ Rota anterior');
    f.add({ next: () => this.cycleEditorRoute(1) }, 'next').name('Rota seguinte ▶');
    f.add({ nova: () => this.newEditorRoute() }, 'nova').name('➕ Nova rota em branco (Enter)');
    f.add({ mid: () => this.insertWaypointInMiddle() }, 'mid').name('➕ Inserir ponto no meio (Shift+Clique)');

    c.tipo = f.add(ui, 'tipo', Object.keys(ROAD_TYPES)).name('Tipo de via')
      .onChange(() => this._applyEditorType());
    c.largura = f.add(ui, 'largura', 3, 40, 0.5).name('Largura (m)')
      .onChange(() => this._applyEditorWidth());
    f.add({ eq: () => this.applyUniformWidthToActiveRoute() }, 'eq').name('📏 Igualar Largura na Rota Toda');

    f.add({ del: () => this.removeSelectedWaypoint() }, 'del').name('🗑️ Remover waypoint (Del)');
    f.add({ rm: () => this.deleteActiveEditorRoute() }, 'rm').name('🧹 Apagar rota ativa');
    f.add({ exp: () => this.exportRoutesToConsole() }, 'exp').name('📋 Exportar Tudo para o Console');
    f.open();

    // ---- Editor de Rotatórias ----
    const fr = this._gui.addFolder('⭕ Editor de Rotatórias');
    const rbUi = this._rbUi = { info: 'nenhuma', cx: 0, cz: 0, radius: 40, width: 16 };
    const rc = this._rbCtrl;
    rc.info = fr.add(rbUi, 'info').name('Rotatória');
    rc.info.disable();
    fr.add({ prev: () => this.cycleRoundabout(-1) }, 'prev').name('◀ Rotatória anterior');
    fr.add({ next: () => this.cycleRoundabout(1) }, 'next').name('Rotatória seguinte ▶');
    rc.cx = fr.add(rbUi, 'cx', -2000, 2000, 0.5).name('Centro X').onChange(() => this._applyRoundaboutProps());
    rc.cz = fr.add(rbUi, 'cz', -2000, 2000, 0.5).name('Centro Z').onChange(() => this._applyRoundaboutProps());
    rc.radius = fr.add(rbUi, 'radius', 10, 200, 0.5).name('Raio (m)').onChange(() => this._applyRoundaboutProps());
    rc.width = fr.add(rbUi, 'width', 6, 40, 0.5).name('Largura (m)').onChange(() => this._applyRoundaboutProps());
    fr.add({ add: () => this.addRoundabout(this.editorFocus.x, this.editorFocus.z, 36, 14) }, 'add')
      .name('➕ Nova Rotatória no Foco');
    fr.add({ tog: () => this.toggleActiveRoundaboutHidden() }, 'tog')
      .name('🗑️ Ocultar / Mostrar Rotatória');
    fr.close();

    // ---- Curvas de inserção na rotatória ----
    const fj = this._gui.addFolder('🔄 Junção com rotatória');
    const jui = { ativa: this.junction.enabled, angulo: this.junction.angle, comprimento: this.junction.leadIn, raio: this.junction.fillet };
    fj.add(jui, 'ativa').name('Curva de inserção')
      .onChange((v) => { this._armRoadSliderUndo('Curva de inserção'); this.junction.enabled = v; this._markEditorRoutesDirty(); });
    fj.add(jui, 'angulo', 0, 70, 1).name('Desvio da radial (°)')
      .onChange((v) => { this._armRoadSliderUndo('Ângulo da junção'); this.junction.angle = v; this._markEditorRoutesDirty(); });
    fj.add(jui, 'comprimento', 8, 50, 1).name('Comprimento da curva (m)')
      .onChange((v) => { this._armRoadSliderUndo('Comprimento da junção'); this.junction.leadIn = v; this._markEditorRoutesDirty(); });
    fj.add(jui, 'raio', 0, 30, 0.5).name('Raio do meio-fio na boca (m)')
      .onChange((v) => { this._armRoadSliderUndo('Raio do meio-fio'); this.junction.fillet = v; this._markEditorRoutesDirty(); });
    fj.close();

    if (this.objectEditor) this.objectEditor.buildGUI(this._gui);
    this._syncEditorGUI();
    this._syncRoundaboutGUI();
    this._syncUndoGUI();
  }

  _applyEditorType() {
    const ui = this._edUi;
    const er = this.editor.routes[this.editor.activeIndex];
    if (!ui || !er) return;
    this._armRoadSliderUndo(`Tipo de via (${er.name})`);
    er.type = ui.tipo;
    er.dirty = true;
  }

  /**
   * Se um waypoint específico estiver selecionado, altera a largura APENAS daquele waypoint
   * (afunilando o trecho). Caso contrário, altera a largura de toda a rota ativa.
   */
  _applyEditorWidth() {
    const ui = this._edUi;
    const er = this.editor.routes[this.editor.activeIndex];
    if (!ui || !er) return;

    const sel = this.editor.selected;
    if (sel && sel.kind === 'route' && sel.r === this.editor.activeIndex && er.waypoints[sel.w]) {
      this._armRoadSliderUndo(`Largura do ponto #${sel.w + 1} (${er.name})`);
      if (!er.widths || er.widths.length !== er.waypoints.length) {
        er.widths = er.waypoints.map(() => er.width || 14);
      }
      er.widths[sel.w] = ui.largura;
      ui.pontoInfo = `Ponto #${sel.w + 1}/${er.waypoints.length} (${ui.largura.toFixed(1)}m)`;
      if (this._edCtrl.pontoInfo) this._edCtrl.pontoInfo.updateDisplay();
    } else {
      this._armRoadSliderUndo(`Largura da ${er.name}`);
      er.width = ui.largura;
      er.widths = er.waypoints.map(() => ui.largura);
    }
    er.dirty = true;
  }

  _applyRoundaboutProps() {
    const rb = this.editor.roundabouts[this.editor.activeRoundaboutIndex];
    if (!rb || !this._rbUi) return;
    this._armRoadSliderUndo(`Editar ${rb.name}`);
    rb.cx = this._rbUi.cx;
    rb.cz = this._rbUi.cz;
    rb.radius = this._rbUi.radius;
    rb.width = this._rbUi.width;
    rb.dirty = true;
    this._markEditorRoutesDirty();
  }

  _syncUndoGUI() {
    if (!this._edUi || !this._edCtrl.undoInfo) return;
    const u = this.undoStack.length;
    const r = this.redoStack.length;
    const last = u ? ` · ${this.undoStack[u - 1].label}` : '';
    this._edUi.undoInfo = `U:${u} R:${r}${last}`;
    this._edCtrl.undoInfo.updateDisplay();
  }

  _syncEditToggleGUI(value) {
    if (!this._edUi || !this._edCtrl.modo) return;
    this._edUi.modoEdicao = value;
    this._edCtrl.modo.updateDisplay();
  }

  _syncEditorGUI() {
    const ui = this._edUi;
    if (!ui) return;
    const { routes, activeIndex, selected } = this.editor;
    const er = routes[activeIndex];
    if (er) {
      ui.tipo = er.type;
      const hasWpSel = selected && selected.kind === 'route' && selected.r === activeIndex && er.waypoints[selected.w];
      if (hasWpSel) {
        const wVal = (er.widths && er.widths[selected.w] !== undefined) ? er.widths[selected.w] : er.width;
        ui.largura = +wVal.toFixed(1);
        ui.pontoInfo = `Ponto #${selected.w + 1}/${er.waypoints.length} (${ui.largura}m)`;
      } else {
        ui.largura = +er.width.toFixed(1);
        ui.pontoInfo = 'Rota inteira (clique num ponto p/ afinar)';
      }
      ui.info = `#${activeIndex + 1}/${routes.length} · ${er.waypoints.length} pts · ${er.route.length.toFixed(0)} m`;
    } else {
      ui.info = 'nenhuma (clique no chão)';
      ui.pontoInfo = 'nenhum ponto selecionado';
    }
    for (const key of ['info', 'pontoInfo', 'tipo', 'largura']) {
      if (this._edCtrl[key]) this._edCtrl[key].updateDisplay();
    }
  }

  _syncRoundaboutGUI() {
    const ui = this._rbUi;
    if (!ui) return;
    const { roundabouts, activeRoundaboutIndex } = this.editor;
    const rb = roundabouts[activeRoundaboutIndex];
    if (rb) {
      ui.info = `#${activeRoundaboutIndex + 1}/${roundabouts.length}${rb.route.hidden ? ' (OCULTA)' : ''}`;
      ui.cx = +rb.cx.toFixed(1);
      ui.cz = +rb.cz.toFixed(1);
      ui.radius = +rb.radius.toFixed(1);
      ui.width = +rb.width.toFixed(1);
    } else {
      ui.info = 'nenhuma rotatória';
    }
    for (const key of ['info', 'cx', 'cz', 'radius', 'width']) {
      if (this._rbCtrl[key]) this._rbCtrl[key].updateDisplay();
    }
  }
}

const ROAD_FRAGMENT_COLOR = `
  float rdGeoW = max(vRoadWidth, 2.0);              // asfalto real (inclui a boca alargada)
  float rdCurWidth = max(min(vRoadBase, rdGeoW), 2.0); // largura das faixas
  float rdHalf = rdCurWidth * 0.5;
  float rdLat = (vCityUv.x - 0.5) * rdGeoW;
  float rdAA = max(fwidth(rdLat), 0.003) * 1.25;
  float rdEdge = rdGeoW * 0.5 - abs(rdLat);          // meio-fio acompanha a curva da boca

  // ---- Junção com rotatória (distância do fragmento ao anel externo) ----
  float rdGS = uJoinRingS.z > 0.0 ? length(vCityWorldPos.xz - uJoinRingS.xy) - uJoinRingS.z : 1.0e4;
  float rdGE = uJoinRingE.z > 0.0 ? length(vCityWorldPos.xz - uJoinRingE.xy) - uJoinRingE.z : 1.0e4;
  float rdG = min(rdGS, rdGE);
  if (rdG < -0.04) discard;                          // dentro do anel: só a rotatória aparece (sem sobreposição)
  float rdNear = 1.0 - step(5000.0, rdG);
  float rdGAA = max(fwidth(rdG), 0.003) * 1.25;
  // Sentido de quem ENTRA no anel (mão direita): na ponta final é rdLat > 0; na inicial, rdLat < 0.
  float rdEntrySign = rdGE < rdGS ? 1.0 : -1.0;

  float rdGrainA = cityFbm(vCityWorldPos.xz * 3.2);
  float rdGrainB = cityFbm(vCityWorldPos.xz * 9.5 + vec2(53.7, -21.3));
  float rdGrain = rdGrainA * 0.6 + rdGrainB * 0.4;
  vec3 rdAsphalt = vec3(0.078, 0.075, 0.070) * mix(0.94, 1.06, rdGrain);
  rdAsphalt += (cityHash12(floor(vCityWorldPos.xz * 45.0)) - 0.5) * 0.018;
  rdAsphalt *= mix(0.90, 1.08, smoothstep(0.4, 0.7, cityFbm(vCityWorldPos.xz * 0.35 + 11.0)));

  float rdDash = step(0.5, fract(vCityUv.y / 6.0));
  float rdYellow = 1.0 - smoothstep(0.065, 0.065 + rdAA, abs(abs(rdLat) - 0.17));
  // Em vias que afunilam (ex: de 4 faixas para 2 faixas ao chegar na rotatória),
  // o tracejado lateral desaparece suavemente quando a pista fica estreita (< 9.5m).
  float rdDualFade = smoothstep(8.5, 10.5, rdCurWidth);
  float rdDualDash = (1.0 - smoothstep(0.07, 0.07 + rdAA, abs(abs(rdLat) - rdHalf * 0.5))) * rdDash * rdDualFade;

  float rdLanes = max(1.0, floor(rdCurWidth / 3.6 + 0.5));
  float rdLaneW = rdCurWidth / rdLanes;
  float rdLp = (rdLat + rdHalf) / rdLaneW;
  float rdLd = abs(fract(rdLp + 0.5) - 0.5) * rdLaneW;
  float rdLaneMask = step(0.5, rdLp) * step(rdLp, rdLanes - 0.5) * smoothstep(0.8, 1.4, rdEdge);
  float rdOneDash = (1.0 - smoothstep(0.07, 0.07 + rdAA, rdLd)) * rdDash * rdLaneMask;

  float rdIsOne = step(0.5, uRoadType);
  float rdYel = rdYellow * (1.0 - rdIsOne);
  float rdWhiteDash = mix(rdDualDash, rdOneDash, rdIsOne);
  float rdEdgeLine = 1.0 - smoothstep(0.08, 0.08 + rdAA, abs(rdEdge - 0.45));
  float rdWear = 0.72 + 0.28 * cityHash12(floor(vCityWorldPos.xz * 30.0));
  rdWear *= mix(0.65, 1.0, smoothstep(0.25, 0.7, cityFbm(vCityWorldPos.xz * 1.7 + 5.0)));

  // Faixas e linha central terminam antes da linha de "Dê a preferência".
  float rdMarkFade = mix(1.0, smoothstep(1.6, 3.5, rdG), rdNear);
  rdWhiteDash *= rdMarkFade;

  // Ilha divisória pintada (via dupla): começa estreita na linha central e abre até a boca.
  float rdIslLen = 16.0;
  float rdIslMax = min(1.9, rdHalf * 0.3);
  float rdIslHalf = mix(rdIslMax, 0.17, smoothstep(1.2, rdIslLen, rdG));
  float rdIslZone = rdNear * step(1.2, rdG) * (1.0 - step(rdIslLen, rdG)) * (1.0 - rdIsOne);
  float rdIslOutline = (1.0 - smoothstep(0.075, 0.075 + rdAA, abs(abs(rdLat) - rdIslHalf))) * rdIslZone;
  float rdIslHatch = step(fract((vCityUv.y + abs(rdLat)) / 1.4), 0.28)
    * step(abs(rdLat), rdIslHalf - 0.15) * rdIslZone;
  rdYel *= (1.0 - rdIslZone) * rdMarkFade;
  rdYel = max(rdYel, max(rdIslOutline, rdIslHatch));

  // Linha de "Dê a preferência": tracejada, rente ao anel, só nas faixas que entram.
  float rdGWBand = 1.0 - smoothstep(0.2, 0.2 + rdGAA, abs(rdG - 0.75));
  float rdGWSide = mix(step(rdIslMax, rdLat * rdEntrySign), step(rdGE, rdGS), rdIsOne);
  float rdGWDash = step(0.45, fract(rdLat / 1.0));
  float rdGiveWay = rdNear * rdGWBand * rdGWSide * rdGWDash * step(abs(rdLat), rdGeoW * 0.5 - 0.5);

  // Bordas: na boca o meio-fio da via encontra o anel; a linha de bordo some ao encostar nele.
  float rdEdgeFade = mix(1.0, smoothstep(0.1, 0.9, rdG), rdNear);
  rdEdgeLine *= rdEdgeFade;
  float rdDust = (1.0 - smoothstep(0.0, 1.1, rdEdge)) * rdEdgeFade;

  // Rotatória: interrompe a linha de bordo externa (e a poeira) onde há boca de via.
  float rdMouth = 1.0;
  for (int mi = 0; mi < ${MAX_RING_MOUTHS}; mi++) {
    vec4 m = uMouths[mi];
    if (m.w > 0.5) rdMouth = min(rdMouth, smoothstep(m.z - 0.6, m.z + 0.6, length(vCityWorldPos.xz - m.xy)));
  }
  float rdOuter = uIsRing * (1.0 - step(0.0, rdLat));
  rdEdgeLine *= mix(1.0, rdMouth, rdOuter);
  rdDust *= mix(1.0, rdMouth, rdOuter);

  // ---- Cruzamentos da avenida com as ruas da grade da cidade ----
  float rdXZebra = 0.0, rdXStop = 0.0, rdXNear = 0.0, rdXEdgeCut = 0.0;
  if (uGridAxis > 0.5) {
    bool rdAlongX = uGridAxis < 1.5;
    float rdCoord = rdAlongX ? vCityWorldPos.x : vCityWorldPos.z;
    float rdKc = lyK(rdCoord);
    float rdDc = rdCoord - rdKc * LY_S;
    bool rdOk = abs(rdKc) > 0.5 && (rdAlongX ? lyExistsV(rdKc, 0.0) : lyExistsH(rdKc, 0.0));
    if (rdOk) {
      float rdDd = abs(rdDc) - lyLineW(rdKc) * 0.5;            // distância da borda da transversal
      rdXNear = 1.0 - step(5.6, rdDd);
      rdXEdgeCut = 1.0 - step(${LAYOUT.corner.toFixed(1)}, rdDd); // esquina arredondada: sem linha de bordo
      float rdInLaneX = step(abs(rdLat), rdHalf - 0.35);
      rdXZebra = step(1.0, rdDd) * step(rdDd, 4.0) * step(0.5, fract(rdLat / 1.2 + 0.25)) * rdInLaneX;
      float rdIncomingX = step(0.0, rdLat * (-sign(rdDc * uGridDir)));
      rdXStop = step(4.4, rdDd) * step(rdDd, 5.0) * rdIncomingX * rdInLaneX; // linha de retenção de 0,60 m
    }
  }
  rdWhiteDash *= 1.0 - rdXNear;
  rdYel *= 1.0 - rdXNear;
  rdEdgeLine *= 1.0 - rdXEdgeCut;
  rdDust *= 1.0 - rdXEdgeCut;
  float rdXMark = max(rdXZebra, rdXStop);

  vec3 rdColor = mix(rdAsphalt, vec3(0.20, 0.18, 0.14), rdDust * 0.5);
  rdColor = mix(rdColor, vec3(0.88, 0.87, 0.82), max(max(max(rdWhiteDash, rdEdgeLine), rdGiveWay), rdXMark) * rdWear);
  rdColor = mix(rdColor, vec3(0.95, 0.78, 0.14), rdYel * rdWear);

  diffuseColor.rgb = rdColor;
`;

const ROAD_FRAGMENT_ROUGHNESS = `
  float rdPuddle = smoothstep(0.5, 0.78, cityFbm(vCityWorldPos.xz * 0.12 + vec2(uTime * 0.015, 0.0)));
  roughnessFactor = mix(roughnessFactor, 0.12, rdPuddle);
  roughnessFactor = mix(roughnessFactor, 0.6, max(rdWhiteDash, rdYel) * rdWear);
`;