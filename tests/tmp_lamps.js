  /**
   * Postes de iluminação pública modernos (padrão de avenida):
   *  - corpo único (poste cônico + base + braço curvo + luminária) em UMA malha instanciada;
   *  - lente LED voltada para baixo (acende à noite) e mancha de luz no asfalto;
   *  - luz REAL: um conjunto fixo de SpotLights (LAMP_REAL_LIGHTS) é reposicionado nos postes
   *    mais próximos da câmera (técnica de "light pooling", como nos jogos de mundo aberto).
   * Referencial local: origem na base, +z aponta para a pista.
   */
  _buildStreetLamps() {
    const routes = this.roadSystem ? this.roadSystem.getRoutes() : [];
    const LAMP_LIMIT = 520;
    const MAX_LAMPS = LAMP_LIMIT + 160;

    const parts = [];
    const pole = new THREE.CylinderGeometry(0.075, 0.13, 7.6, 10, 1); pole.translate(0, 3.8, 0); parts.push(pole);
    const base = new THREE.CylinderGeometry(0.2, 0.26, 0.7, 10, 1); base.translate(0, 0.35, 0); parts.push(base);
    const armCurve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 7.25, 0), new THREE.Vector3(0, 7.95, 0.9), new THREE.Vector3(0, 7.78, 2.3));
    parts.push(new THREE.TubeGeometry(armCurve, 12, 0.055, 6, false));
    const head = new THREE.BoxGeometry(0.38, 0.16, 0.95); head.translate(0, 7.74, 2.62); parts.push(head);
    const headTop = new THREE.BoxGeometry(0.3, 0.06, 0.8); headTop.translate(0, 7.84, 2.6); parts.push(headTop);
    const strip = (g) => { // mergeGeometries exige os mesmos atributos (posição/normal/uv)
      const keep = ['position', 'normal', 'uv'];
      for (const k of Object.keys(g.attributes)) if (!keep.includes(k)) g.deleteAttribute(k);
      return g.index ? g.toNonIndexed() : g;
    };
    const bodyGeo = mergeGeometries(parts.map(strip), false);
    const lensGeo = new THREE.PlaneGeometry(0.3, 0.82); lensGeo.rotateX(Math.PI / 2); lensGeo.translate(0, 7.655, 2.62);
    const poolGeo = new THREE.PlaneGeometry(1, 1); poolGeo.rotateX(-Math.PI / 2);

    this.lampPostMesh = this._newInstanced(bodyGeo, new THREE.MeshStandardMaterial({ color: 0x8b9095, roughness: 0.45, metalness: 0.7 }), MAX_LAMPS);
    this.lampLightMesh = this._newInstanced(lensGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), MAX_LAMPS, { shadow: false });
    this.lampPoolMesh = this._newInstanced(poolGeo, new THREE.MeshBasicMaterial({
      map: this._radialTexture(), color: 0xffcf96, transparent: true, opacity: 0, depthWrite: false,
      blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8,
    }), MAX_LAMPS, { shadow: false });
    this.lampPoolMesh.receiveShadow = false;
    this.lampPoolMesh.renderOrder = 50;

    const color = new THREE.Color();
    let idx = 0;
    this._lamps = [];
    this._reseed(7001);

    const addLamp = (bx, bz, dirX, dirZ) => {
      const ry = Math.atan2(dirX, dirZ);
      const onSlab = slabContains(bx, bz);
      const rel = onSlab ? LAYOUT.slabH : 0;
      const lampGroup = this._newEditable('poste', 'Poste de luz', bx, bz);
      this._place(this.lampPostMesh, idx, { x: bx, z: bz, rel, ry }, lampGroup);
      this._place(this.lampLightMesh, idx, { x: bx, z: bz, rel, ry }, lampGroup);
      const px = bx + dirX * 2.7, pz = bz + dirZ * 2.7;
      this._place(this.lampPoolMesh, idx, { x: px, z: pz, ax: bx, az: bz, rel: 0.09, ry, sx: 15, sy: 1, sz: 15 }, lampGroup);
      color.setRGB(0.7, 0.7, 0.68);
      this.lampLightMesh.setColorAt(idx, color);
      this._lampBaseColors.push(new THREE.Color(1.0, 0.86, 0.62));
      this._lampDefective.push(this._rand() < 0.06);
      this._lamps.push({ i: idx, group: lampGroup, dirX, dirZ, rel });
      idx++;
    };

    for (const route of routes) {
      const stride = Math.max(1, Math.round(30 / route.spacing));
      let n = 0;
      for (let i = 2; i < route.samples.length - 1 && idx < LAMP_LIMIT; i += stride, n++) {
        const s = route.samples[i];
        const sign = n % 2 === 0 ? 1 : -1;
        const dist = route.width / 2 + 1.2;
        const nx = s.tz * sign, nz = -s.tx * sign;
        const bx = s.x + nx * dist, bz = s.z + nz * dist;
        if (this._roadHit(bx, bz, 0.6) || isInStreet(bx, bz, 4)) continue;
        addLamp(bx, bz, -nx, -nz);
      }
    }

    // Ruas da grade: um poste a cada ~36 m, alternando os lados, longe dos cruzamentos.
    const S = LAYOUT.S, K = LAYOUT.K;
    for (let k = -K; k <= K && idx < LAMP_LIMIT; k++) {
      if (k === 0) continue; // avenidas já receberam postes acima
      const off = lineW(k) / 2 + 1.2;
      for (let t = -K * S + 18, n = 0; t <= K * S - 18 && idx < LAMP_LIMIT; t += 36, n++) {
        const kc = Math.round(t / S);
        if (Math.abs(t - kc * S) < lineW(kc) / 2 + 8) continue;
        const sign = n % 2 === 0 ? 1 : -1;
        if (lineExistsV(k, t)) {
          const bx = k * S + sign * off, bz = t;
          if (!this._roadHit(bx, bz, 0.6) && !isInStreet(bx, bz, 0.3)) addLamp(bx, bz, -sign, 0);
        }
        if (lineExistsH(k, t) && idx < LAMP_LIMIT) {
          const bx = t, bz = k * S - sign * off;
          if (!this._roadHit(bx, bz, 0.6) && !isInStreet(bx, bz, 0.3)) addLamp(bx, bz, 0, sign);
        }
      }
    }

    for (const m of [this.lampPostMesh, this.lampLightMesh, this.lampPoolMesh]) m.count = idx;
    if (this.lampLightMesh.instanceColor) this.lampLightMesh.instanceColor.needsUpdate = true;
    this.group.add(this.lampPostMesh, this.lampLightMesh, this.lampPoolMesh);
    this._registerPick(this.lampPostMesh, this.lampLightMesh);

    // Luzes reais (quantidade FIXA: mudar o número de luzes recompila todos os shaders).
    this._lampLights = [];
    for (let i = 0; i < LAMP_REAL_LIGHTS; i++) {
      const light = new THREE.SpotLight(0xffd7a0, 0, 26, 1.0, 0.75, 1.3);
      light.castShadow = false;
      light.position.set(0, -500, 0);
      light.target.position.set(0, -510, 0);
      this.group.add(light, light.target);
      this._lampLights.push(light);
    }
    this._lampAssignT = 1e9;
  }

  /** Textura radial (mancha de luz) gerada em código: funciona sem <canvas>. */
  _radialTexture() {
    const N = 64;
    const data = new Uint8Array(N * N * 4);
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const dx = (x + 0.5) / N * 2 - 1, dy = (y + 0.5) / N * 2 - 1;
        const r = Math.min(1, Math.hypot(dx, dy));
        const a = Math.pow(Math.max(0, 1 - r), 2.2);
        const k = (y * N + x) * 4;
        data[k] = data[k + 1] = data[k + 2] = 255;
        data[k + 3] = Math.round(a * 255);
      }
    }
    const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
    tex.needsUpdate = true;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    return tex;
  }

  /** 0 = dia pleno, 1 = noite (com transições no amanhecer/entardecer). Chuva escurece. */
  static nightFactor(hour, raining = false) {
    const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const h = ((hour % 24) + 24) % 24;
    const n = h < 12 ? 1 - ss(5.8, 7.0, h) : ss(17.4, 18.6, h);
    return raining ? Math.max(n, 0.55) : n;
  }

  /**
   * Iluminação dependente da hora: janelas acesas (uNight), lentes e manchas dos postes,
   * e as luzes reais nos postes mais próximos do observador. Chamar 1x por frame.
   */
  updateLighting(night, viewerPos = null, delta = 0) {
    this._night = night;
    this._nightU.value = night;
    this._lightT = (this._lightT || 0) + delta;
    if (!this.lampLightMesh || !this._lamps) return;

    const t = this._lightT;
    const c = this._tmpColor;
    const flick = (i) => {
      if (!this._lampDefective[i]) return 1;
      const f = Math.sin(t * 16 + i) * Math.sin(t * 4.1 + i * 1.7);
      return THREE.MathUtils.clamp(0.3 + f * 1.1, 0.05, 1.3);
    };
    const changed = Math.abs((this._lastLampNight ?? -1) - night) > 0.01 || this._lampDefective.some(Boolean);
    if (changed) {
      for (const L of this._lamps) {
        const on = night * flick(L.i);
        c.setRGB(0.7, 0.7, 0.68).lerp(this._lampBaseColors[L.i], Math.min(1, on));
        this.lampLightMesh.setColorAt(L.i, c);
      }
      this.lampLightMesh.instanceColor.needsUpdate = true;
      this._lastLampNight = night;
    }
    this.lampPoolMesh.material.opacity = 0.42 * night;
    this.lampPoolMesh.visible = night > 0.02;

    // reatribui as luzes reais 4x por segundo (ou na hora, se o observador "teleportou")
    this._lampAssignT += delta;
    const lights = this._lampLights;
    if (night <= 0.02 || !viewerPos) {
      for (const l of lights) l.intensity = 0;
      return;
    }
    const moved = !this._lastViewer || this._lastViewer.distanceToSquared(viewerPos) > 400;
    if (this._lampAssignT > 0.25 || moved) {
      this._lampAssignT = 0;
      this._lastViewer = (this._lastViewer || new THREE.Vector3()).copy(viewerPos);
      const best = [];
      for (const L of this._lamps) {
        if (L.group.hidden) continue;
        const r = this._instRecords.find ? null : null; // (posição vem do registro do grupo)
        const gx = L.group.modified ? L.group.x : L.group.ox;
        const gz = L.group.modified ? L.group.z : L.group.oz;
        const d2 = (gx - viewerPos.x) ** 2 + (gz - viewerPos.z) ** 2;
        if (d2 > 90 * 90) continue;
        best.push({ L, d2, gx, gz });
      }
      best.sort((a, b) => a.d2 - b.d2);
      this._lampAssigned = best.slice(0, lights.length);
      lights.forEach((light, k) => {
        const a = this._lampAssigned[k];
        if (!a) { light.position.set(0, -500, 0); light.target.position.set(0, -510, 0); return; }
        const rot = a.L.group.modified ? a.L.group.rot : 0;
        const dx = a.L.dirX * Math.cos(rot) + a.L.dirZ * Math.sin(rot);
        const dz = -a.L.dirX * Math.sin(rot) + a.L.dirZ * Math.cos(rot);
        const hx = a.gx + dx * 2.62, hz = a.gz + dz * 2.62;
        const y = this.getTerrainHeight(a.gx, a.gz) + a.L.rel;
        light.position.set(hx, y + 7.6, hz);
        light.target.position.set(hx + dx * 0.6, y, hz + dz * 0.6);
        light.target.updateMatrixWorld();
      });
    }
    lights.forEach((light, k) => {
      const a = this._lampAssigned && this._lampAssigned[k];
      light.intensity = a ? 55 * night * flick(a.L.i) : 0;
    });
  }

