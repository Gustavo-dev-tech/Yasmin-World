import * as THREE from 'three';
import { Storage } from '../utils/Storage.js';
import { LAYOUT, lineW, lineExistsV, lineExistsH, districtOf, blockBounds } from '../world/CityLayout.js';
import { RoadGraph } from '../world/RoadGraph.js';

// =============================================================================
// Minimap — radar estilo GTA + mapa completo (tecla M) + GPS com rota pelas ruas
// -----------------------------------------------------------------------------
// - Radar circular gira com a câmera (frente = para cima) e dá zoom conforme a velocidade.
// - Pontos de interesse (POIs): moto, dragão, loja de roupas, castelo, armas, memórias...
//   Os importantes ficam presos na borda do radar quando estão longe (como no GTA).
// - GPS: no mapa (M) clique para marcar destino, clique num ícone para ir até ele,
//   botão direito limpa. A rota é calculada pelas ruas (RoadGraph/Dijkstra) e
//   desenhada em magenta no radar e no mapa; um feixe marca o destino no mundo.
// - Aviso de proximidade: perto de um POI interativo aparece a dica (ex.: "E para pilotar").
// =============================================================================

const MAP_PX_PER_M = 1.2;

export class Minimap {
  constructor({ player, gameModeManager = null, city = null, scene = null, orbitCamera = null } = {}) {
    this.player = player;
    this.gameModeManager = gameModeManager;
    this.city = city;
    this.scene = scene;
    this.orbitCamera = orbitCamera;
    this.pois = [];
    this.waypoint = null;
    this.route = null;
    this.bigMapOpen = false;
    this.graph = new RoadGraph();
    this.vehicle = 'pe'; // 'pe' | 'moto' | 'dragao' | 'carro'... (zoom do radar)
    // O que o radar acompanha: o jogador a pé ou o veículo/montaria em uso (main.js troca).
    this.getTarget = () => (this.player ? this.player.group : null);
    this._pos = new THREE.Vector3();
    this._lastPos = null;
    this._heading = 0;          // rumo (rad, convenção do jogador: frente = (sin h, cos h))
    this._views = [];           // mapas grandes (tecla M e tela de pausa)
    this._routeT = 0;
    this._t = 0;

    this.canvas = typeof document !== 'undefined' ? document.getElementById('minimap-canvas') : null;
    this.ctx = this.canvas ? this.canvas.getContext('2d') : null;
    if (this.canvas) {
      this.canvas.width = this.canvas.height = 360;
      const box = document.getElementById('minimap-container');
      if (box) { box.style.width = '180px'; box.style.height = '180px'; }
    }
    this._buildDOM();
    this._buildBeacon();
    this._mapImage = null;
  }

  /**
   * Registra um ponto de interesse.
   * @param {object} poi { id, label, icon, color, getPos: () => {x,z}, always?, prompt?, promptRadius?, visible?: () => bool }
   */
  addPOI(poi) {
    this.pois.push({ always: false, promptRadius: 0, visible: () => true, ...poi });
  }

  // --------------------------------------------------------------- GPS
  setWaypoint(x, z, label = 'Destino') {
    this.waypoint = { x, z, label };
    this._routeT = 1e9;
    this._routeDirty = true; // a pausa redesenha a rota na hora (o update do jogo está parado)
    if (this._beacon) this._beacon.visible = true;
    this._updateBeacon();
    this._toast(`📍 GPS: ${label}`);
  }

  clearWaypoint() {
    this.waypoint = null;
    this.route = null;
    if (this._beacon) this._beacon.visible = false;
    if (this._gpsEl) this._gpsEl.style.display = 'none';
  }

  _updateRoute(dt, pos) {
    if (!this.waypoint) return;
    this._routeT += dt;
    const moved = !this._routeFrom || Math.hypot(pos.x - this._routeFrom.x, pos.z - this._routeFrom.z) > 6;
    if (this._routeT > 1 || moved) {
      this._routeT = 0;
      this._routeFrom = { x: pos.x, z: pos.z };
      this.route = this.graph.route(pos, this.waypoint);
    }
    const d = Math.hypot(this.waypoint.x - pos.x, this.waypoint.z - pos.z);
    if (d < 12) {
      this._toast(`✅ Você chegou: ${this.waypoint.label}`);
      this.clearWaypoint();
      return;
    }
    if (this._gpsEl) {
      const len = this.route ? this.route.length : d;
      this._gpsEl.style.display = 'block';
      this._gpsEl.textContent = `📍 ${this.waypoint.label} · ${len < 1000 ? `${Math.round(len)} m` : `${(len / 1000).toFixed(1)} km`}`;
    }
  }

  // --------------------------------------------------------- mapa base
  _mapExtent() {
    const half = this.city ? this.city.worldSize / 2 : 450;
    return half + 120;
  }

  /** Desenha a ilha inteira uma vez num canvas fora da tela (reaproveitado no radar e no mapa). */
  _renderMapImage() {
    if (typeof document === 'undefined') return null;
    const W = this._mapExtent();
    const k = MAP_PX_PER_M;
    const size = Math.ceil(W * 2 * k);
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const c = cv.getContext('2d');
    const X = (x) => (x + W) * k, Z = (z) => (z + W) * k;
    const rect = (x0, z0, x1, z1, col) => { c.fillStyle = col; c.fillRect(X(x0), Z(z0), (x1 - x0) * k, (z1 - z0) * k); };

    c.fillStyle = '#1d4e6e'; c.fillRect(0, 0, size, size);
    const half = this.city ? this.city.worldSize / 2 : 450;
    const shore = this.city ? this.city.getShorelineSize() / 2 : half - 70;
    rect(-shore, -shore, shore, shore, '#d9c89a');                       // praia
    const green = shore - 22;
    rect(-green, -green, green, green, '#6f9b5a');                       // terra
    const ch = LAYOUT.cityHalf + 7;
    rect(-ch, -ch, ch, ch, '#8f9796');                                  // calçadão da orla

    // quarteirões por bairro
    const K = LAYOUT.K;
    for (let bi = -K; bi < K; bi++) for (let bj = -K; bj < K; bj++) {
      const d = districtOf(bi, bj), b = blockBounds(bi, bj);
      const col = d === 'centro' ? '#c9c6bf' : d === 'residencial' ? '#9fbf86' : d === 'docas' ? '#b3ada3' : '#78a95f';
      rect(b.x0, b.z0, b.x1, b.z1, col);
    }
    // lago e rio
    const lk = LAYOUT.lake, rv = LAYOUT.river;
    c.fillStyle = '#2f7ea8';
    c.beginPath(); c.ellipse(X(lk.x), Z(lk.z), (lk.rx + lk.bank * 0.6) * k, (lk.rz + lk.bank * 0.6) * k, 0, 0, Math.PI * 2); c.fill();
    rect(-shore, rv.z - rv.halfW - rv.bank * 0.6, shore, rv.z + rv.halfW + rv.bank * 0.6, '#2f7ea8');

    // prédios e casas
    if (this.city && this.city.getMapData) {
      const { rects, shop } = this.city.getMapData();
      for (const r of rects) {
        const col = r.kind === 'casa' ? '#e8d2ad' : r.kind === 'garagem' ? '#a9a39a' : r.kind === 'glass' ? '#6b7b8c' : r.kind === 'brick' ? '#9a6a55' : r.kind === 'policia' ? '#3b5ba5' : r.kind === 'restaurante' ? '#c2410c' : '#8a8f99';
        rect(r.x - r.w / 2, r.z - r.d / 2, r.x + r.w / 2, r.z + r.d / 2, col);
      }
      if (shop) rect(shop.x - shop.w / 2, shop.z - shop.d / 2, shop.x + shop.w / 2, shop.z + shop.d / 2, '#a855f7');
    }

    // ruas (a grade + avenidas), amostradas a cada 2 m
    const S = LAYOUT.S;
    c.fillStyle = '#3c4148';
    for (let kk = -K; kk <= K; kk++) {
      const hw = lineW(kk) / 2;
      c.fillStyle = kk === 0 ? '#4a5058' : '#3c4148';
      for (let t = -K * S - 6; t <= K * S + 6; t += 2) {
        if (lineExistsV(kk, t)) rect(kk * S - hw, t - 1.1, kk * S + hw, t + 1.1, c.fillStyle);
        if (lineExistsH(kk, t)) rect(t - 1.1, kk * S - hw, t + 1.1, kk * S + hw, c.fillStyle);
      }
    }
    // rotatória
    c.strokeStyle = '#4a5058'; c.lineWidth = LAYOUT.ring.w * k;
    c.beginPath(); c.arc(X(0), Z(0), LAYOUT.ring.r * k, 0, Math.PI * 2); c.stroke();
    c.fillStyle = '#6f9b5a'; c.beginPath(); c.arc(X(0), Z(0), (LAYOUT.ring.r - LAYOUT.ring.w / 2) * k, 0, Math.PI * 2); c.fill();
    // pontes
    if (this.city && this.city._bridges) for (const b of this.city._bridges) rect(b.x - b.half, b.z0, b.x + b.half, b.z1, '#5a5f66');
    return cv;
  }

  _ensureMap() {
    if (!this._mapImage) this._mapImage = this._renderMapImage();
    return this._mapImage;
  }

  // --------------------------------------------------------------- update
  /** Posição (mundo) e rumo de quem o radar acompanha: jogador, moto, dragão, carro... */
  _track() {
    const obj = (this.getTarget && this.getTarget()) || (this.player && this.player.group);
    if (!obj) return null;
    if (obj.getWorldPosition && obj.parent) obj.getWorldPosition(this._pos); else this._pos.copy(obj.position);
    const p = this._pos;
    if (this.player && obj === this.player.group) {
      this._heading = obj.rotation.y; // a pé: rotação do personagem (vale parado também)
    } else if (this._lastPos) {
      // veículo: rumo pelo deslocamento (independe do eixo "frente" de cada modelo)
      const dx = p.x - this._lastPos.x, dz = p.z - this._lastPos.z;
      if (dx * dx + dz * dz > 0.0004) this._heading = Math.atan2(dx, dz);
    }
    this._lastPos = (this._lastPos || new THREE.Vector3()).copy(p);
    return p;
  }

  update(dt, camYaw = 0) {
    this._t += dt;
    if (!this.player) return;
    const pPos = this._track();
    if (!pPos) return;
    const moneyEl = typeof document !== 'undefined' ? document.getElementById('money-display') : null;
    if (moneyEl) moneyEl.innerText = `$${Storage.getMoney().toString().padStart(7, '0')}`;

    this._updateRoute(dt, pPos);
    this._updateBeacon();
    this._updatePrompt(pPos);
    this._drawRadar(pPos, camYaw);
    this.renderViews();
  }

  _updateBeacon() {
    if (!this._beacon || !this.waypoint) return;
    const y = this.city ? this.city.getSurfaceHeight(this.waypoint.x, this.waypoint.z) : 0;
    this._beacon.position.set(this.waypoint.x, y, this.waypoint.z);
    this._beacon.children[0].material.opacity = 0.28 + Math.sin(this._t * 3) * 0.08;
  }

  /** Redesenha os mapas grandes visíveis (chamado também com o jogo pausado). */
  renderViews(dt = 0) {
    if (dt) this._t += dt;
    if (!this._views.length) return;
    const pPos = this._lastPos || this._track();
    if (!pPos) return;
    if (this.waypoint && (!this.route || this._routeDirty)) {
      this._routeDirty = false;
      this.route = this.graph.route(pPos, this.waypoint);
    }
    for (const v of this._views) if (v.isVisible()) this._drawView(v, pPos);
  }

  _poiPositions() {
    return this.pois.filter((p) => p.visible()).map((p) => ({ poi: p, pos: p.getPos() })).filter((e) => e.pos);
  }

  _drawRadar(pPos, camYaw) {
    const ctx = this.ctx;
    if (!ctx) return;
    const img = this._ensureMap();
    const w = this.canvas.width, c = w / 2, R = c - 6;
    const zoom = this.vehicle === 'dragao' ? 0.45 : (this.vehicle === 'moto' || this.vehicle === 'carro') ? 0.95 : 1.55; // px (do canvas 360) por metro
    const W = this._mapExtent(), k = MAP_PX_PER_M;
    // rotação: a direção para onde a câmera olha fica para cima
    const fx = -Math.sin(camYaw), fz = -Math.cos(camYaw);
    const rot = -Math.PI / 2 - Math.atan2(fz, fx);

    ctx.clearRect(0, 0, w, w);
    ctx.save();
    ctx.beginPath(); ctx.arc(c, c, R, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = '#1d4e6e'; ctx.fillRect(0, 0, w, w);
    ctx.translate(c, c); ctx.rotate(rot); ctx.scale(zoom / k, zoom / k);
    ctx.translate(-(pPos.x + W) * k, -(pPos.z + W) * k);
    if (img) ctx.drawImage(img, 0, 0);
    if (this.route) this._strokeRoute(ctx, (x) => (x + W) * k, (z) => (z + W) * k, 7 * k / zoom);
    ctx.restore();

    // blips (de pé, posição girada)
    const cos = Math.cos(rot), sin = Math.sin(rot);
    const toRadar = (x, z) => {
      const dx = (x - pPos.x) * zoom, dz = (z - pPos.z) * zoom;
      return [c + dx * cos - dz * sin, c + dx * sin + dz * cos];
    };
    const blips = this._poiPositions();
    if (this.waypoint) blips.push({ poi: { icon: '📍', color: '#d946ef', always: true }, pos: this.waypoint });
    for (const { poi, pos } of blips) {
      let [sx, sy] = toRadar(pos.x, pos.z);
      const dx = sx - c, dy = sy - c, d = Math.hypot(dx, dy);
      if (d > R - 12) {
        if (!poi.always) continue;
        sx = c + (dx / d) * (R - 12); sy = c + (dy / d) * (R - 12);
      }
      this._blip(ctx, sx, sy, poi, 15);
    }
    // inimigos hostis: pontos vermelhos (como no GTA)
    if (this.extraBlips) {
      for (const b of this.extraBlips()) {
        const [sx, sy] = toRadar(b.x, b.z);
        if (Math.hypot(sx - c, sy - c) > R - 8) continue;
        const r = b.boss ? 8 : 6;
        ctx.fillStyle = 'rgba(15,23,42,.9)'; ctx.beginPath(); ctx.arc(sx, sy, r + 2, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = b.color || '#ef4444'; ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.fill();
      }
    }
    // jogador (ou veículo)
    const h = this._heading;
    const ang = Math.atan2(Math.cos(h), Math.sin(h)) + rot;
    ctx.save();
    ctx.translate(c, c); ctx.rotate(ang + Math.PI / 2);
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(11, 11); ctx.lineTo(0, 5); ctx.lineTo(-11, 11); ctx.closePath();
    ctx.stroke(); ctx.fill();
    ctx.restore();
    // norte
    const nx = c + (0 * cos - -1 * sin) * (R - 14), ny = c + (0 * sin + -1 * cos) * (R - 14);
    ctx.fillStyle = '#0f172a'; ctx.beginPath(); ctx.arc(nx, ny, 12, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 15px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny + 1);
    // aro com VIDA (metade esquerda) e COLETE (metade direita), como no GTA IV
    ctx.lineWidth = 12; ctx.strokeStyle = 'rgba(15,23,42,.92)';
    ctx.beginPath(); ctx.arc(c, c, R - 1, 0, Math.PI * 2); ctx.stroke();
    const hp = this.health;
    if (hp) {
      const f = Math.max(0, Math.min(1, hp.frac));
      const low = f < 0.25;
      const blink = low && Math.floor(this._t * 4) % 2 === 0;
      ctx.lineCap = 'butt';
      ctx.lineWidth = 8;
      ctx.strokeStyle = 'rgba(34,197,94,.22)';
      ctx.beginPath(); ctx.arc(c, c, R - 1, Math.PI / 2 + 0.03, Math.PI * 1.5 - 0.03); ctx.stroke();
      if (f > 0) {
        ctx.strokeStyle = hp.hurt ? '#fca5a5' : low ? (blink ? '#ef4444' : '#7f1d1d') : f < 0.5 ? '#facc15' : '#4ade80';
        ctx.beginPath(); ctx.arc(c, c, R - 1, Math.PI / 2 + 0.03, Math.PI / 2 + 0.03 + (Math.PI - 0.06) * f); ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(56,189,248,.18)';
      ctx.beginPath(); ctx.arc(c, c, R - 1, Math.PI / 2 - 0.03, -Math.PI / 2 + 0.03, true); ctx.stroke();
      if (hp.armor > 0) {
        ctx.strokeStyle = '#38bdf8';
        ctx.beginPath(); ctx.arc(c, c, R - 1, Math.PI / 2 - 0.03, Math.PI / 2 - 0.03 - (Math.PI - 0.06) * hp.armor, true); ctx.stroke();
      }
    }
  }

  _strokeRoute(ctx, X, Z, width) {
    const pts = this.route.points;
    if (!pts || pts.length < 2) return;
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (const [col, wd] of [['rgba(15,23,42,.85)', width * 1.6], ['#d946ef', width]]) {
      ctx.strokeStyle = col; ctx.lineWidth = wd;
      ctx.beginPath();
      ctx.moveTo(X(pts[0][0]), Z(pts[0][1]));
      for (let i = 1; i < pts.length; i++) ctx.lineTo(X(pts[i][0]), Z(pts[i][1]));
      ctx.stroke();
    }
  }

  _blip(ctx, x, y, poi, r) {
    ctx.fillStyle = 'rgba(15,23,42,.85)';
    ctx.beginPath(); ctx.arc(x, y, r + 2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = poi.color || '#38bdf8';
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.font = `${Math.round(r * 1.15)}px system-ui, "Segoe UI Emoji"`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(poi.icon || '•', x, y + 1);
  }

  // -------------------------------------------------------- mapa grande (M)
  _buildDOM() {
    if (typeof document === 'undefined') return;
    const gps = document.createElement('div');
    gps.style.cssText = 'display:none;background:rgba(15,23,42,.88);color:#f0abfc;font:700 13px system-ui;padding:5px 10px;'
      + 'border-radius:10px;border:1px solid rgba(217,70,239,.5);pointer-events:none;';
    const hud = document.getElementById('gta-hud');
    if (hud) hud.insertBefore(gps, document.getElementById('money-display'));
    this._gpsEl = gps;

    const prompt = document.createElement('div');
    prompt.id = 'poi-prompt';
    prompt.style.cssText = 'position:fixed;left:16px;bottom:200px;z-index:1000;display:none;background:rgba(15,23,42,.9);color:#fff;'
      + 'font:600 14px system-ui;padding:8px 14px;border-radius:10px;border-left:4px solid #38bdf8;pointer-events:none;max-width:320px;';
    document.body.appendChild(prompt);
    this._promptEl = prompt;

    const overlay = document.createElement('div');
    overlay.id = 'big-map';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2000;display:none;background:rgba(2,6,23,.92);';
    overlay.innerHTML = '<canvas style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);border-radius:10px;'
      + 'box-shadow:0 10px 40px rgba(0,0,0,.6);cursor:crosshair"></canvas>'
      + '<div class="bm-side" style="position:absolute;right:18px;top:18px;width:250px;color:#fff;font:600 13px system-ui;'
      + 'background:rgba(15,23,42,.9);border-radius:12px;padding:12px;border:1px solid rgba(255,255,255,.15)"></div>'
      + '<div style="position:absolute;left:18px;bottom:16px;color:#cbd5e1;font:600 13px system-ui">'
      + 'Clique: marcar destino · Clique num ícone: ir até ele · Botão direito: limpar GPS · M / Esc: fechar</div>';
    document.body.appendChild(overlay);
    this._overlay = overlay;
    this._bigCanvas = overlay.querySelector('canvas');
    this._side = overlay.querySelector('.bm-side');
    this._bigView = this.attachView(this._bigCanvas, this._side, () => this.bigMapOpen);

    window.addEventListener('keydown', (e) => {
      const k = (e.key || '').toLowerCase();
      if (k === 'm' && !e.repeat && (this.canOpen ? this.canOpen() : true)) this.toggleBigMap();
      else if (k === 'escape' && this.bigMapOpen) { e.preventDefault(); this.toggleBigMap(false); } // a pausa ignora este Esc
    });
  }

  /**
   * Liga um <canvas> (e um painel lateral opcional com a lista de destinos) como mapa
   * interativo: roda do mouse = zoom, arrastar = mover, clique = destino do GPS,
   * clique num ícone = rota até ele, botão direito = limpar GPS.
   * @param isVisible () => bool  (só desenha quando visível)
   */
  attachView(canvas, side = null, isVisible = () => true) {
    const v = { canvas, side, isVisible, zoom: 1, cx: 0, cz: 0, blips: [], sideT: -1 };
    this._views.push(v);
    if (!canvas || !canvas.addEventListener) return v;
    const toWorld = (e) => {
      const r = canvas.getBoundingClientRect();
      const px = (e.clientX - r.left) * (canvas.width / r.width), py = (e.clientY - r.top) * (canvas.height / r.height);
      const s = this._viewScale(v);
      return { px, py, x: (px - canvas.width / 2) / s + v.cx, z: (py - canvas.height / 2) / s + v.cz };
    };
    let drag = null;
    canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); this.clearWaypoint(); });
    canvas.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      drag = { x: e.clientX, y: e.clientY, cx: v.cx, cz: v.cz, moved: false };
    });
    window.addEventListener('mousemove', (e) => {
      if (!drag) return;
      const r = canvas.getBoundingClientRect();
      const k = canvas.width / r.width, s = this._viewScale(v);
      const dx = (e.clientX - drag.x) * k, dy = (e.clientY - drag.y) * k;
      if (Math.abs(dx) + Math.abs(dy) > 6) drag.moved = true;
      if (drag.moved) { v.cx = drag.cx - dx / s; v.cz = drag.cz - dy / s; this._clampView(v); }
    });
    window.addEventListener('mouseup', (e) => {
      if (!drag) return;
      const wasDrag = drag.moved;
      drag = null;
      if (wasDrag || e.button !== 0) return;
      const w = toWorld(e);
      const hit = v.blips.find((b) => Math.hypot(b.x - w.px, b.y - w.py) < 18);
      if (hit) this.setWaypoint(hit.pos.x, hit.pos.z, hit.poi.label);
      else this.setWaypoint(w.x, w.z, 'Ponto marcado');
    });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const before = toWorld(e);
      v.zoom = THREE.MathUtils.clamp(v.zoom * (e.deltaY > 0 ? 1 / 1.25 : 1.25), 1, 8);
      const s = this._viewScale(v);
      v.cx = before.x - (before.px - canvas.width / 2) / s;
      v.cz = before.z - (before.py - canvas.height / 2) / s;
      this._clampView(v);
    }, { passive: false });
    return v;
  }

  /** Centraliza um mapa no jogador (zoom opcional). */
  centerView(v, zoom = null) {
    if (!v) return;
    if (zoom) v.zoom = zoom;
    const p = this._lastPos || this._track() || { x: 0, z: 0 };
    v.cx = p.x; v.cz = p.z;
    this._clampView(v);
  }

  _viewScale(v) { return (v.canvas.width / (this._mapExtent() * 2)) * v.zoom; }

  _clampView(v) {
    const W = this._mapExtent(), lim = W - W / v.zoom;
    v.cx = THREE.MathUtils.clamp(v.cx, -lim, lim);
    v.cz = THREE.MathUtils.clamp(v.cz, -lim, lim);
  }

  toggleBigMap(force) {
    this.bigMapOpen = force === undefined ? !this.bigMapOpen : force;
    if (!this._overlay) return;
    this._overlay.style.display = this.bigMapOpen ? 'block' : 'none';
    if (this.bigMapOpen) {
      const s = Math.floor(Math.min(window.innerWidth - 320, window.innerHeight - 60));
      this._bigCanvas.width = this._bigCanvas.height = Math.max(300, s);
      this._bigCanvas.style.left = `calc(50% - 130px)`;
      this._bigView.sideT = -1;
      this.renderViews();
    }
  }

  _drawView(v, pPos) {
    const cv = v.canvas, ctx = cv.getContext && cv.getContext('2d');
    if (!ctx) return;
    const img = this._ensureMap();
    const W = this._mapExtent(), size = cv.width, s = this._viewScale(v);
    const X = (x) => (x - v.cx) * s + size / 2, Z = (z) => (z - v.cz) * s + cv.height / 2;
    ctx.fillStyle = '#1d4e6e'; ctx.fillRect(0, 0, size, cv.height);
    if (img) ctx.drawImage(img, X(-W), Z(-W), W * 2 * s, W * 2 * s);
    ctx.fillStyle = 'rgba(15,23,42,.75)'; ctx.font = '600 13px system-ui'; ctx.textAlign = 'center';
    const labels = [['Centro', 0, -100], ['Parque do Lago', LAYOUT.lake.x, LAYOUT.lake.z - 62], ['Castelo', 0, -300],
      ['Rio', -230, LAYOUT.river.z], ['Docas', 45, 340], ['Orla', 0, LAYOUT.cityHalf + 40]];
    for (const [t, x, z] of labels) {
      const w = ctx.measureText(t).width + 12;
      ctx.fillStyle = 'rgba(15,23,42,.7)'; ctx.fillRect(X(x) - w / 2, Z(z) - 10, w, 20);
      ctx.fillStyle = '#fff'; ctx.fillText(t, X(x), Z(z) + 4);
    }
    if (this.route) this._strokeRoute(ctx, X, Z, 3 + v.zoom);
    v.blips = [];
    const blips = this._poiPositions();
    if (this.waypoint) blips.push({ poi: { icon: '📍', color: '#d946ef', label: this.waypoint.label }, pos: this.waypoint });
    const r = Math.min(16, 10 + v.zoom);
    for (const b of blips) {
      const x = X(b.pos.x), y = Z(b.pos.z);
      if (x < -20 || y < -20 || x > size + 20 || y > cv.height + 20) continue;
      this._blip(ctx, x, y, b.poi, r);
      v.blips.push({ ...b, x, y });
    }
    // jogador (ou veículo em uso)
    const h = this._heading;
    ctx.save(); ctx.translate(X(pPos.x), Z(pPos.z)); ctx.rotate(Math.atan2(Math.cos(h), Math.sin(h)) + Math.PI / 2);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 2;
    const a = 11 + v.zoom;
    ctx.beginPath(); ctx.moveTo(0, -a); ctx.lineTo(a * 0.72, a * 0.72); ctx.lineTo(0, a * 0.36); ctx.lineTo(-a * 0.72, a * 0.72); ctx.closePath(); ctx.stroke(); ctx.fill();
    ctx.restore();

    // lista lateral (clicar = GPS)
    if (v.side && (v.sideT < 0 || this._t - v.sideT > 0.5)) {
      v.sideT = this._t;
      const esc = (t) => String(t).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
      const items = this._poiPositions().map(({ poi, pos }) => ({ poi, pos, d: Math.hypot(pos.x - pPos.x, pos.z - pPos.z) }))
        .sort((p, q) => p.d - q.d)
        .map(({ poi, pos, d }) => `<div class="bm-item" data-x="${pos.x}" data-z="${pos.z}" data-l="${esc(poi.label)}" style="cursor:pointer;padding:5px 4px;border-bottom:1px solid rgba(255,255,255,.08)">`
          + `${poi.icon} ${esc(poi.label)} <span style="float:right;opacity:.7">${Math.round(d)} m</span></div>`).join('');
      const wp = this.waypoint
        ? `<div style="margin:4px 0 8px;color:#f0abfc">📍 ${esc(this.waypoint.label)}${this.route ? ` · ${Math.round(this.route.length)} m pela rua` : ''}</div>` : '';
      v.side.innerHTML = `<div style="font-size:15px;margin-bottom:6px">🗺️ Nova Dracônia — GPS</div>${wp}${items}`;
      v.side.querySelectorAll('[data-x]').forEach((el) => el.addEventListener('click', () => {
        this.setWaypoint(+el.dataset.x, +el.dataset.z, el.dataset.l);
        v.sideT = -1;
      }));
    }
  }

  // ------------------------------------------------- dica de proximidade
  _updatePrompt(pPos) {
    if (!this._promptEl) return;
    let best = null, bd = Infinity;
    for (const { poi, pos } of this._poiPositions()) {
      if (!poi.prompt || !poi.promptRadius) continue;
      const d = Math.hypot(pos.x - pPos.x, pos.z - pPos.z);
      if (d < poi.promptRadius && d < bd) { bd = d; best = poi; }
    }
    if (!best) { this._promptEl.style.display = 'none'; return; }
    const text = typeof best.prompt === 'function' ? best.prompt() : best.prompt;
    if (!text) { this._promptEl.style.display = 'none'; return; }
    this._promptEl.style.display = 'block';
    this._promptEl.style.borderLeftColor = best.color || '#38bdf8';
    this._promptEl.innerHTML = `${best.icon} <b>${best.label}</b><br><span style="opacity:.85">${text}</span>`;
  }

  _buildBeacon() {
    if (!this.scene) return;
    const g = new THREE.Group();
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(1.1, 1.1, 70, 16, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xd946ef, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
    );
    beam.position.y = 35;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(2.2, 3.0, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xd946ef, transparent: true, opacity: 0.8, depthWrite: false }),
    );
    ring.position.y = 0.15;
    g.add(beam, ring);
    g.visible = false;
    this.scene.add(g);
    this._beacon = g;
  }

  _toast(text) {
    const el = typeof document !== 'undefined' ? document.getElementById('game-toast') : null;
    if (!el) return;
    el.textContent = text;
    el.style.display = 'block';
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => { el.style.display = 'none'; }, 2600);
  }
}
