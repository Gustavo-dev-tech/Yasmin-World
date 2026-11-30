  _isReservedLot(lot) {
    const s = LAYOUT.shop;
    return s.x > lot.x0 && s.x < lot.x1 && s.z > lot.z0 && s.z < lot.z1;
  }

  _newInstanced(geo, mat, capacity, { shadow = true } = {}) {
    const m = new THREE.InstancedMesh(geo, mat, capacity);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.castShadow = shadow;
    m.receiveShadow = true;
    return m;
  }

  /**
   * Centro (downtown): cada lote recebe um prédio composto, como nas cidades do GTA:
   *  - pódio comercial no alinhamento da calçada (vitrines + letreiro da marca);
   *  - torre recuada (vidro, escritório em pedra ou residencial em tijolo);
   *  - torres altas ganham um segundo corpo mais estreito, platibanda, casa de máquinas e antena.
   */
  _buildDowntown() {
    const EXTRA = 160;
    const box = new THREE.BoxGeometry(1, 1, 1);
    const glass = this._newInstanced(box, this._facadeMaterial('glass'), 120 + EXTRA);
    const office = this._newInstanced(box, this._facadeMaterial('office'), 120 + EXTRA);
    const brick = this._newInstanced(box, this._facadeMaterial('brick'), 120 + EXTRA);
    const podium = this._newInstanced(box, this._facadeMaterial('podium'), 120 + EXTRA);
    const cap = this._newInstanced(box, this._plainMaterial(0.75, 0.25), 260 + EXTRA);
    const ac = this._newInstanced(box, this._acUnitMaterial(), 520 + EXTRA * 2);
    const spire = this._newInstanced(new THREE.CylinderGeometry(0.08, 0.22, 1, 8), this._plainMaterial(0.4, 0.8), 60 + EXTRA);

    const color = new THREE.Color();
    const n = { glass: 0, office: 0, brick: 0, podium: 0, cap: 0, ac: 0, spire: 0 };
    const meshes = { glass, office, brick };
    this._plazaSpots = [];

    this._forEachBlock((bi, bj, district, b) => {
      if (district !== 'centro') return;
      for (const lot of this._blockLots(b)) {
        if (this._isReservedLot(lot)) continue;
        this._reseed(bi * 13 + 101, bj * 17 + lot.i * 3 + lot.j + 211);
        const cx = (lot.x0 + lot.x1) / 2, cz = (lot.z0 + lot.z1) / 2;
        if (isRingBlock(bi, bj)) {
          // só o lote do canto externo: os outros ficam livres (praça em volta da rotatória)
          const nx = Math.min(Math.abs(lot.x0), Math.abs(lot.x1)), nz = Math.min(Math.abs(lot.z0), Math.abs(lot.z1));
          if (Math.hypot(nx, nz) < 64) { this._plazaSpots.push({ x: cx, z: cz }); continue; }
        }
        if (this._rand() < 0.08) { this._plazaSpots.push({ x: cx, z: cz }); continue; }

        const fw = (lot.x1 - lot.x0) - 0.8, fd = (lot.z1 - lot.z0) - 0.8;
        if (this._anyRoadHit(cx, cz, Math.max(fw, fd) * 0.5)) { this._plazaSpots.push({ x: cx, z: cz }); continue; }

        const dist = Math.hypot(cx, cz);
        const roll = this._rand();
        let type;
        if (dist < 140) type = roll < 0.6 ? 'glass' : 'office';
        else if (dist < 230) type = roll < 0.3 ? 'glass' : roll < 0.72 ? 'office' : 'brick';
        else type = roll < 0.55 ? 'brick' : 'office';

        let H;
        if (type === 'glass') H = 55 + 95 * Math.exp(-dist / 150) * this._randomRange(0.6, 1.15);
        else if (type === 'office') H = 24 + 50 * Math.exp(-dist / 180) * this._randomRange(0.6, 1.2);
        else H = 13 + this._randomRange(0, 16);
        const podH = type === 'brick' ? 4.5 : (this._rand() < 0.3 ? 9.6 : 4.8);
        if (n[type] >= 120 || n.podium >= 120) continue;

        const label = { glass: 'Torre de vidro', office: 'Prédio de escritórios', brick: 'Prédio residencial' }[type];
        const g = this._newEditable('predio', label, cx, cz);

        // pódio comercial (cor da marca no letreiro)
        color.setHSL(this._rand(), this._randomRange(0.55, 0.8), this._randomRange(0.38, 0.5));
        this._place(podium, n.podium, { x: cx, z: cz, rel: podH / 2, sx: fw, sy: podH, sz: fd }, g);
        podium.setColorAt(n.podium++, color);

        // torre
        const set = type === 'glass' ? this._randomRange(2.5, 5) : type === 'office' ? this._randomRange(0.8, 2.2) : 0;
        const tw = fw - set * 2, td = fd - set * 2;
        const upper = type === 'glass' && H > 85;
        const shaftH = upper ? (H - podH) * 0.7 : H - podH;
        if (type === 'office') color.setHSL(this._randomRange(0.07, 0.12), this._randomRange(0.08, 0.2), this._randomRange(0.55, 0.74));
        else if (type === 'brick') color.setHSL(this._randomRange(0.01, 0.05), this._randomRange(0.42, 0.6), this._randomRange(0.27, 0.37));
        else color.setRGB(1, 1, 1);
        const mesh = meshes[type];
        this._place(mesh, n[type], { x: cx, z: cz, rel: podH + shaftH / 2, sx: tw, sy: shaftH, sz: td }, g);
        mesh.setColorAt(n[type]++, color);
        let topY = podH + shaftH, topW = tw, topD = td;
        if (upper && n.glass < 120) {
          const uh = H - podH - shaftH;
          topW = tw - 6; topD = td - 6;
          this._place(glass, n.glass, { x: cx, z: cz, rel: topY + uh / 2, sx: topW, sy: uh, sz: topD }, g);
          glass.setColorAt(n.glass++, color.setRGB(1, 1, 1));
          topY += uh;
        }

        // platibanda (borda do topo) + casa de máquinas + antena
        color.setHSL(0.6, 0.03, type === 'glass' ? 0.2 : 0.32);
        this._place(cap, n.cap, { x: cx, z: cz, rel: topY + 0.5, sx: topW + 0.4, sy: 1.0, sz: topD + 0.4 }, g);
        cap.setColorAt(n.cap++, color);
        if (set > 0.5) { // telhado do pódio aparente
          color.setHSL(0.6, 0.02, 0.3);
          this._place(cap, n.cap, { x: cx, z: cz, rel: podH + 0.3, sx: fw + 0.2, sy: 0.6, sz: fd + 0.2 }, g);
          cap.setColorAt(n.cap++, color);
        }
        if (H > 40) {
          color.setHSL(0.6, 0.03, 0.42);
          this._place(cap, n.cap, { x: cx + topW * 0.15, z: cz - topD * 0.1, rel: topY + 2.4, sx: topW * 0.35, sy: 2.8, sz: topD * 0.3 }, g);
          cap.setColorAt(n.cap++, color);
        }
        const acCount = 2 + Math.floor(this._rand() * 3);
        for (let a = 0; a < acCount && n.ac < 520; a++) {
          const s = this._randomRange(1.3, 2.2);
          this._place(ac, n.ac++, {
            x: cx + this._randomRange(-topW * 0.35, topW * 0.35), z: cz + this._randomRange(-topD * 0.35, topD * 0.35),
            ax: cx, az: cz, rel: topY + 1.0 + s * 0.35, ry: (Math.PI / 2) * Math.floor(this._rand() * 4),
            sx: s, sy: s * 0.7, sz: s,
          }, g);
        }
        if (type === 'glass' && H > 100 && this._rand() < 0.65 && n.spire < 60) {
          const sh = this._randomRange(8, 18);
          this._place(spire, n.spire++, { x: cx, z: cz, rel: topY + 1.0 + sh / 2, sy: sh }, g);
        }

        this._mapRects.push({ x: cx, z: cz, w: fw, d: fd, h: H, kind: type });
      }
    });

    glass.count = n.glass; office.count = n.office; brick.count = n.brick;
    podium.count = n.podium; cap.count = n.cap; ac.count = n.ac; spire.count = n.spire;
    for (const m of [glass, office, brick, podium, cap]) if (m.instanceColor) m.instanceColor.needsUpdate = true;

    const all = [podium, glass, office, brick, cap, ac, spire];
    this.group.add(...all);
    this._registerPick(...all);
    this.buildingGlassMesh = glass;
    this.buildingConcreteMesh = office;
    this.buildingBrickMesh = brick;
    this.buildingPodiumMesh = podium;

    for (const m of [podium, glass, office, brick]) {
      this._collidableInstancedMeshes.add(m);
      this._pushInstancedBoxProxies(m, m.count, 'BuildingCollisionProxy');
    }
  }

  /** Prisma de telhado (cumeeira no eixo X local), base em y = 0, com forro embaixo (nada de "vão"). */
  _buildRoofGeometry() {
    const A = [-0.5, 0, -0.5], B = [0.5, 0, -0.5], C = [0.5, 1, 0], D = [-0.5, 1, 0];
    const E = [-0.5, 0, 0.5], F = [0.5, 0, 0.5];
    const tris = [
      A, C, B, A, D, C, // água de trás
      E, F, C, E, C, D, // água da frente
      B, C, F, A, E, D, // oitões
      A, B, F, A, F, E, // forro (face de baixo, normal -y)
    ];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3));
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Bairros residenciais: casas montadas no referencial LOCAL de cada lote (frente = +z local,
   * virada para a rua) e só depois giradas para o mundo. A porta fica sempre no vão central do
   * térreo da fachada da frente, que o shader deixa sem janela; o telhado assenta 8 cm abaixo
   * do topo da parede e tem forro, então não há fresta nem deslocamento.
   */
  _buildHouses() {
    const EXTRA = 160;
    const MAX = 360 + EXTRA, MAXG = 220 + EXTRA;
    const slabH = LAYOUT.slabH, sw = LAYOUT.sidewalk;
    const box = new THREE.BoxGeometry(1, 1, 1);
    const P = {
      walls: this._newInstanced(box, this._facadeMaterial('house'), MAX),
      roof: this._newInstanced(this._buildRoofGeometry(), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82 }), MAX),
      chimney: this._newInstanced(box, this._plainMaterial(0.9), MAX),
      door: this._newInstanced(box, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 }), MAX),
      canopy: this._newInstanced(box, this._plainMaterial(0.7), MAX),
      step: this._newInstanced(box, new THREE.MeshStandardMaterial({ color: 0x9b9890, roughness: 0.95 }), MAX),
      walk: this._newInstanced(box, new THREE.MeshStandardMaterial({ color: 0xa8a49b, roughness: 0.95 }), MAX, { shadow: false }),
      garage: this._newInstanced(box, this._plainMaterial(0.88), MAXG),
      garageRoof: this._newInstanced(box, new THREE.MeshStandardMaterial({ color: 0x3a3a3c, roughness: 0.8 }), MAXG),
      garageDoor: this._newInstanced(box, this._garageDoorMaterial(), MAXG),
      driveway: this._newInstanced(box, new THREE.MeshStandardMaterial({ color: 0x8d8a84, roughness: 0.95 }), MAXG, { shadow: false }),
    };
    const cnt = Object.fromEntries(Object.keys(P).map((k) => [k, 0]));
    const color = new THREE.Color();
    const wallColor = new THREE.Color();
    this._treeSpots = this._treeSpots || [];
    this._houseRecords = [];

    this._forEachBlock((bi, bj, district, b) => {
      if (district !== 'residencial') return;
      const alongX = ((bi + bj) & 1) === 0; // alterna a orientação das fileiras entre quarteirões
      const rows = alongX
        ? [{ front: [0, -1], edge: b.z0, a0: b.x0, a1: b.x1 }, { front: [0, 1], edge: b.z1, a0: b.x0, a1: b.x1 }]
        : [{ front: [-1, 0], edge: b.x0, a0: b.z0, a1: b.z1 }, { front: [1, 0], edge: b.x1, a0: b.z0, a1: b.z1 }];

      rows.forEach((row, ri) => {
        const nLots = 5;
        const lotW = (row.a1 - row.a0 - sw * 2) / nLots;
        const ry = Math.atan2(row.front[0], row.front[1]); // +z local aponta para a rua
        const cosR = Math.cos(ry), sinR = Math.sin(ry);
        const inward = [-row.front[0], -row.front[1]];
        for (let i = 0; i < nLots; i++) {
          if (cnt.walls >= MAX - EXTRA) return;
          this._reseed(bi * 41 + bj * 7 + 3001, ri * 10 + i);
          const lotC = row.a0 + sw + lotW * (i + 0.5);
          const hasGarage = this._rand() < 0.45 && cnt.garage < MAXG - EXTRA;
          const floors = this._rand() < 0.35 ? 2 : 1;
          const wallH = floors * 2.9 + 0.3;
          const w = hasGarage ? this._randomRange(7.4, 8.4) : this._randomRange(8.5, 10.5);
          const d = this._randomRange(8, 10);
          const side = this._rand() < 0.5 ? -1 : 1; // lado da garagem (eixo x local)
          const setback = sw + 5;                     // frente da casa a 8 m da rua
          const along = lotC - (hasGarage ? side * 2.2 * (alongX ? cosR : -sinR) : 0);
          const depth = setback + d / 2;
          const cx = alongX ? along : row.edge + inward[0] * depth;
          const cz = alongX ? row.edge + inward[1] * depth : along;
          // local (lx, lz) -> mundo
          const L = (lx, lz) => ({ x: cx + lx * cosR + lz * sinR, z: cz - lx * sinR + lz * cosR });
          const put = (key, lx, ly, lz, sx, sy, sz, col = null, geoRel = null) => {
            const p = L(lx, lz);
            const idx = cnt[key]++;
            this._place(P[key], idx, { x: p.x, z: p.z, ax: cx, az: cz, rel: geoRel ?? (slabH + ly), ry, sx, sy, sz }, g);
            if (col) P[key].setColorAt(idx, col);
            return p;
          };

          const g = this._newEditable('casa', hasGarage ? 'Casa com garagem' : 'Casa', cx, cz);
          wallColor.setHSL(this._rand() < 0.6 ? this._randomRange(0.06, 0.14) : this._randomRange(0.5, 0.6),
            this._randomRange(0.2, 0.42), this._randomRange(0.62, 0.8));
          put('walls', 0, wallH / 2, 0, w, wallH, d, wallColor);

          const roofH = this._randomRange(1.6, 2.3);
          color.setHSL(this._rand() < 0.5 ? 0.02 : 0.07, this._randomRange(0.25, 0.55), this._randomRange(0.18, 0.32));
          put('roof', 0, 0, 0, w + 0.6, roofH, d + 0.8, color, slabH + wallH - 0.08);
          if (this._rand() < 0.4) {
            color.setHSL(0.03, 0.35, 0.32);
            put('chimney', side * -w * 0.28, wallH + roofH * 0.5, -d * 0.12, 0.6, roofH + 0.9, 0.6, color);
          }

          // porta no vão central do térreo (mesma regra do shader) + cobertura + degrau + caminho
          const dx = houseDoorLocalX(w);
          color.setHSL(this._rand() < 0.5 ? 0.07 : this._rand(), 0.45, 0.25);
          put('door', dx, 1.075, d / 2 + 0.04, Math.min(1.0, houseBayWidth(w) - 0.6), 2.15, 0.08, color);
          color.setHSL(0.6, 0.02, 0.85);
          put('canopy', dx, 2.45, d / 2 + 0.45, 1.7, 0.12, 0.9, color);
          put('step', dx, 0.09, d / 2 + 0.45, 1.6, 0.18, 0.9);
          const walkLen = setback - 0.9 - sw;
          put('walk', dx, 0.015, d / 2 + 0.9 + walkLen / 2, 1.2, 0.03, walkLen);

          if (hasGarage) {
            const gx = side * (w / 2 + 2.15);
            put('garage', gx, 1.45, d / 2 - 2.5, 4.2, 2.9, 6, wallColor);
            put('garageRoof', gx, 2.99, d / 2 - 2.5, 4.5, 0.18, 6.3);
            put('garageDoor', gx, 1.15, d / 2 + 0.54, 3.3, 2.3, 0.08);
            const dLen = setback - 0.5 - sw;
            put('driveway', gx, 0.015, d / 2 + 0.5 + dLen / 2, 3.4, 0.03, dLen);
            const gp = L(gx, d / 2 - 2.5);
            const turned = Math.abs(sinR) > 0.5;
            this._mapRects.push({ x: gp.x, z: gp.z, w: turned ? 6 : 4.2, d: turned ? 4.2 : 6, h: 2.9, kind: 'garagem' });
          }

          const turned = Math.abs(sinR) > 0.5;
          this._mapRects.push({ x: cx, z: cz, w: turned ? d : w, d: turned ? w : d, h: wallH + roofH, kind: 'casa' });
          this._houseRecords.push({ cx, cz, ry, w, d, wallH, roofH, doorX: dx, hasGarage, side });

          if (this._rand() < 0.3) {
            const t = L(-side * w * 0.4, d / 2 + 2.6);
            this._treeSpots.push({ x: t.x, z: t.z, small: true });
          }
        }
      });
    });

    for (const k of Object.keys(P)) P[k].count = cnt[k];
    for (const m of Object.values(P)) if (m.instanceColor) m.instanceColor.needsUpdate = true;

    this.houseWallMesh = P.walls;
    this.houseRoofMesh = P.roof;
    this.houseDoorMesh = P.door;
    this.garageMesh = P.garage;
    this.group.add(...Object.values(P));
    this._registerPick(...Object.values(P));
    this._collidableInstancedMeshes.add(P.walls);
    this._collidableInstancedMeshes.add(P.garage);
    this._pushInstancedBoxProxies(P.walls, cnt.walls, 'HouseCollisionProxy');
    this._pushInstancedBoxProxies(P.garage, cnt.garage, 'GarageCollisionProxy');
  }

  /**
   * Posições das árvores da cidade (parques, margens, praças, jardins). As árvores em si são o
   * modelo animado do projeto (trees_animated.glb), plantadas pelo ForestManager.plantCityTrees().
   */
  _buildParkTrees() {
    const spots = (this._treeSpots || []).slice();
    const lk = LAYOUT.lake, rv = LAYOUT.river;
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2;
      spots.push({ x: lk.x + Math.cos(a) * (lk.rx + 16), z: lk.z + Math.sin(a) * (lk.rz + 16) });
    }
    for (let x = -345; x <= 345; x += 22) {
      for (const sgn of [-1, 1]) spots.push({ x: x + sgn * 5, z: rv.z + sgn * (rv.halfW + rv.bank + 6) });
    }
    for (let x = -78; x <= 78; x += 19.5) spots.push({ x, z: -184 }, { x, z: -344 });
    for (const p of this._plazaSpots || []) {
      spots.push({ x: p.x - 7, z: p.z - 7 }, { x: p.x + 7, z: p.z + 7 });
    }
    const s = LAYOUT.shop;
    const valid = spots.filter((p) => !this._anyRoadHit(p.x, p.z, 1.5)
      && this.getTerrainHeight(p.x, p.z) > this.baseHeight - 0.05
      && !this._onBridge(p.x, p.z)
      && !(Math.abs(p.x - s.x) < s.w / 2 + 3 && Math.abs(p.z - s.z) < s.d / 2 + 3));
    this.treeSpots = valid.map((p) => ({ ...p, y: this.getSurfaceHeight(p.x, p.z) }));
  }

  /** Dados para o minimapa: quarteirões, pegadas de prédios/casas, loja. */
  getMapData() {
    return { rects: this._mapRects.slice(), shop: { ...LAYOUT.shop }, bridges: this._bridges.slice() };
  }

