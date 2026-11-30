  // ===========================================================================
  // QUARTEIRÕES (grade estilo GTA): calçadas/lotes, centro com prédios alinhados,
  // bairros com casas (com e sem garagem), parques, lago, rio e pontes.
  // ===========================================================================

  _forEachBlock(fn) {
    const K = LAYOUT.K;
    for (let bi = -K; bi < K; bi++) {
      for (let bj = -K; bj < K; bj++) fn(bi, bj, districtOf(bi, bj), blockBounds(bi, bj));
    }
  }

  _extrudeOutline(pts, h) {
    const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, z)));
    const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 6 });
    geo.rotateX(Math.PI / 2); // (x, y, z) -> (x, -z, y): o "y" do contorno vira o z do mundo
    geo.translate(0, h, 0);
    return geo;
  }

  _roundedRectOutline(w, d, r) {
    const pts = [];
    const hx = w / 2, hz = d / 2;
    const corner = (cx, cz, a0) => {
      for (let i = 0; i <= 6; i++) {
        const a = a0 + (i / 6) * (Math.PI / 2);
        pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
      }
    };
    corner(hx - r, hz - r, 0);
    corner(-hx + r, hz - r, Math.PI / 2);
    corner(-hx + r, -hz + r, Math.PI);
    corner(hx - r, -hz + r, Math.PI * 1.5);
    return pts;
  }

  _buildBlockSlabs() {
    const EXTRA = 40;
    const slabH = LAYOUT.slabH;
    const material = this._slabMaterial();
    const blocks = [];
    this._forEachBlock((bi, bj, district, b) => {
      if (district === 'centro' || district === 'residencial' || district === 'docas') blocks.push({ bi, bj, b });
    });

    const geo = this._extrudeOutline(this._roundedRectOutline(78, 78, LAYOUT.corner), slabH);
    const ringGeo = this._extrudeOutline(ringBlockOutline(), slabH);
    const mesh = new THREE.InstancedMesh(geo, material, blocks.length + EXTRA);
    const ringMesh = new THREE.InstancedMesh(ringGeo, material, 4 + EXTRA);
    for (const m of [mesh, ringMesh]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.receiveShadow = true;
    }

    const ringRot = { '0,0': 0, '0,-1': Math.PI / 2, '-1,-1': Math.PI, '-1,0': -Math.PI / 2 };
    let n = 0, nr = 0;
    for (const { bi, bj, b } of blocks) {
      if (isRingBlock(bi, bj)) {
        const g = this._newEditable('calcada', 'Calçada da rotatória', 0, 0, `calcada_anel@${bi},${bj}`);
        this._place(ringMesh, nr++, { x: 0, z: 0, rel: 0, ry: ringRot[`${bi},${bj}`] }, g);
        continue;
      }
      const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
      const g = this._newEditable('calcada', 'Calçada do quarteirão', cx, cz);
      this._place(mesh, n++, { x: cx, z: cz, rel: 0, sx: (b.x1 - b.x0) / 78, sy: 1, sz: (b.z1 - b.z0) / 78 }, g);
    }
    mesh.count = n;
    ringMesh.count = nr;
    this.slabMesh = mesh;
    this.group.add(mesh, ringMesh);
    this._registerPick(mesh, ringMesh);
  }

  /** Lotes 2×2 de um quarteirão (bordas já descontando a calçada). */
  _blockLots(b) {
    const sw = LAYOUT.sidewalk;
    const mx = (b.x0 + b.x1) / 2, mz = (b.z0 + b.z1) / 2;
    const xs = [[b.x0 + sw, mx - 1], [mx + 1, b.x1 - sw]];
    const zs = [[b.z0 + sw, mz - 1], [mz + 1, b.z1 - sw]];
    const lots = [];
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 2; j++) lots.push({ x0: xs[i][0], x1: xs[i][1], z0: zs[j][0], z1: zs[j][1], i, j });
    }
    return lots;
  }

  _buildDowntown() {
    const EXTRA = 160;
    const MAX_CONCRETE = 120 + EXTRA;
    const MAX_GLASS = 120 + EXTRA;
    const MAX_AC = 300 + EXTRA * 2;
    const MAX_MARQUEE = 80 + EXTRA;

    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const concreteMesh = new THREE.InstancedMesh(boxGeo, this._concreteBuildingMaterial(), MAX_CONCRETE);
    const glassMesh = new THREE.InstancedMesh(boxGeo, this._glassBuildingMaterial(), MAX_GLASS);
    const acMesh = new THREE.InstancedMesh(boxGeo, this._acUnitMaterial(), MAX_AC);
    const marqueeMesh = new THREE.InstancedMesh(this._buildMarqueeGeometry(), this._marqueeMaterial(), MAX_MARQUEE);
    for (const m of [concreteMesh, glassMesh, acMesh, marqueeMesh]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
    }

    const color = new THREE.Color();
    let concreteIdx = 0, glassIdx = 0, acIdx = 0, marqueeIdx = 0;
    this._plazaSpots = [];

    this._forEachBlock((bi, bj, district, b) => {
      if (district !== 'centro') return;
      for (const lot of this._blockLots(b)) {
        this._reseed(bi * 13 + 101, bj * 17 + lot.i * 3 + lot.j + 211);
        const cx = (lot.x0 + lot.x1) / 2, cz = (lot.z0 + lot.z1) / 2;
        if (isRingBlock(bi, bj)) {
          // só o lote do canto externo: os outros ficam livres (praça em volta da rotatória)
          const nx = Math.min(Math.abs(lot.x0), Math.abs(lot.x1)), nz = Math.min(Math.abs(lot.z0), Math.abs(lot.z1));
          if (Math.hypot(nx, nz) < 64) { this._plazaSpots.push({ x: cx, z: cz }); continue; }
        }
        if (this._rand() < 0.1) { this._plazaSpots.push({ x: cx, z: cz }); continue; }

        const margin = this._randomRange(0.8, 2.5);
        const fw = (lot.x1 - lot.x0) - margin * 2, fd = (lot.z1 - lot.z0) - margin * 2;
        if (this._anyRoadHit(cx, cz, Math.max(fw, fd) * 0.5)) { this._plazaSpots.push({ x: cx, z: cz }); continue; }

        const dist = Math.hypot(cx, cz);
        const height = 22 + 105 * Math.exp(-dist / 140) * this._randomRange(0.45, 1.15);
        const isGlass = this._rand() < 0.42;
        const label = isGlass ? 'Prédio de vidro' : 'Prédio de concreto';
        const g = this._newEditable('predio', label, cx, cz);
        const rec = { x: cx, z: cz, rel: height / 2, ry: 0, sx: fw, sy: height, sz: fd };
        if (isGlass && glassIdx < MAX_GLASS - EXTRA) {
          color.setHSL(0.58, 0.25, this._randomRange(0.12, 0.22));
          this._place(glassMesh, glassIdx, rec, g);
          glassMesh.setColorAt(glassIdx++, color);
        } else if (concreteIdx < MAX_CONCRETE - EXTRA) {
          color.setHSL(0.08, 0.05, this._randomRange(0.16, 0.28));
          this._place(concreteMesh, concreteIdx, rec, g);
          concreteMesh.setColorAt(concreteIdx++, color);
        } else continue;

        const acCount = 1 + Math.floor(this._rand() * 3);
        for (let a = 0; a < acCount && acIdx < MAX_AC - EXTRA; a++) {
          const acSize = this._randomRange(1.4, 2.4);
          this._place(acMesh, acIdx++, {
            x: cx + this._randomRange(-fw * 0.3, fw * 0.3), z: cz + this._randomRange(-fd * 0.3, fd * 0.3),
            ax: cx, az: cz, rel: height + acSize * 0.35, ry: (Math.PI / 2) * Math.floor(this._rand() * 4),
            sx: acSize, sy: acSize * 0.7, sz: acSize,
          }, g);
        }

        // marquise na fachada voltada para a rua (lado do lote que encosta na calçada)
        if (this._rand() < 0.45 && marqueeIdx < MAX_MARQUEE - EXTRA) {
          const dirZ = lot.j === 0 ? -1 : 1;
          this._place(marqueeMesh, marqueeIdx++, {
            x: cx, z: cz + dirZ * fd / 2, ax: cx, az: cz, rel: 3.4,
            ry: dirZ < 0 ? Math.PI / 2 : -Math.PI / 2, sx: 1, sy: 1, sz: Math.min(fw * 0.6, 14),
          }, g);
        }
        if (this._rand() < 0.5) this._addBaseNeon(cx, cz, cx, cz, Math.min(fw, fd), g);
      }
    });

    concreteMesh.count = concreteIdx;
    glassMesh.count = glassIdx;
    acMesh.count = acIdx;
    marqueeMesh.count = marqueeIdx;
    if (concreteMesh.instanceColor) concreteMesh.instanceColor.needsUpdate = true;
    if (glassMesh.instanceColor) glassMesh.instanceColor.needsUpdate = true;

    this.group.add(concreteMesh, glassMesh, acMesh, marqueeMesh);
    this._registerPick(concreteMesh, glassMesh, acMesh, marqueeMesh);
    this.buildingConcreteMesh = concreteMesh;
    this.buildingGlassMesh = glassMesh;

    this._collidableInstancedMeshes.add(concreteMesh);
    this._collidableInstancedMeshes.add(glassMesh);
    this._pushInstancedBoxProxies(concreteMesh, concreteIdx, 'BuildingCollisionProxy');
    this._pushInstancedBoxProxies(glassMesh, glassIdx, 'BuildingCollisionProxy');
  }

  _buildRoofGeometry() {
    // prisma de telhado (cumeeira no eixo X), base em y = 0, altura 1, faces planas
    const A = [-0.5, 0, -0.5], B = [0.5, 0, -0.5], C = [0.5, 1, 0], D = [-0.5, 1, 0];
    const E = [-0.5, 0, 0.5], F = [0.5, 0, 0.5];
    const tris = [A, C, B, A, D, C, E, F, C, E, C, D, B, C, F, A, E, D];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3));
    geo.computeVertexNormals();
    return geo;
  }

  _buildHouses() {
    const EXTRA = 160;
    const MAX_HOUSES = 360 + EXTRA;
    const MAX_GARAGES = 220 + EXTRA;
    const slabH = LAYOUT.slabH;
    const sw = LAYOUT.sidewalk;

    const box = new THREE.BoxGeometry(1, 1, 1);
    const wallMesh = new THREE.InstancedMesh(box, this._houseWallMaterial(), MAX_HOUSES);
    const roofMesh = new THREE.InstancedMesh(this._buildRoofGeometry(), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }), MAX_HOUSES);
    const doorMesh = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ color: 0x4a2f1c, roughness: 0.7 }), MAX_HOUSES);
    const garageMesh = new THREE.InstancedMesh(box, this._houseWallMaterial(), MAX_GARAGES);
    const garageDoorMesh = new THREE.InstancedMesh(box, this._garageDoorMaterial(), MAX_GARAGES);
    const drivewayMesh = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ color: 0x8d8a84, roughness: 0.95 }), MAX_GARAGES);
    const meshes = [wallMesh, roofMesh, doorMesh, garageMesh, garageDoorMesh, drivewayMesh];
    for (const m of meshes) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.castShadow = m !== drivewayMesh;
      m.receiveShadow = true;
    }

    const color = new THREE.Color();
    let h = 0, gIdx = 0;
    this._treeSpots = this._treeSpots || [];

    this._forEachBlock((bi, bj, district, b) => {
      if (district !== 'residencial') return;
      const alongX = ((bi + bj) & 1) === 0; // alterna a orientação das fileiras entre quarteirões
      const rows = alongX
        ? [{ front: [0, -1], edge: b.z0, a0: b.x0, a1: b.x1 }, { front: [0, 1], edge: b.z1, a0: b.x0, a1: b.x1 }]
        : [{ front: [-1, 0], edge: b.x0, a0: b.z0, a1: b.z1 }, { front: [1, 0], edge: b.x1, a0: b.z0, a1: b.z1 }];
      const ry = alongX ? 0 : Math.PI / 2;

      rows.forEach((row, ri) => {
        const n = 5;
        const lotW = (row.a1 - row.a0 - sw * 2) / n;
        for (let i = 0; i < n; i++) {
          if (h >= MAX_HOUSES - EXTRA) return;
          this._reseed(bi * 41 + bj * 7 + 3001, ri * 10 + i);
          const lotC = row.a0 + sw + lotW * (i + 0.5);
          const hasGarage = this._rand() < 0.45 && gIdx < MAX_GARAGES - EXTRA;
          const floors = this._rand() < 0.35 ? 2 : 1;
          const wallH = floors * 2.9 + 0.3;
          const houseW = hasGarage ? this._randomRange(7.4, 8.4) : this._randomRange(8.5, 10.5);
          const houseD = this._randomRange(8, 10);
          const side = this._rand() < 0.5 ? -1 : 1;
          const houseAlong = lotC + (hasGarage ? -side * 2.2 : 0);
          const inward = [-row.front[0], -row.front[1]];
          const setback = sw + 5;
          // ponto (along, profundidade a partir da rua) -> mundo
          const W = (along, depth) => (alongX
            ? { x: along, z: row.edge + inward[1] * depth }
            : { x: row.edge + inward[0] * depth, z: along });

          const hc = W(houseAlong, setback + houseD / 2);
          const label = hasGarage ? 'Casa com garagem' : 'Casa';
          const g = this._newEditable('casa', label, hc.x, hc.z);

          color.setHSL(this._rand() < 0.6 ? this._randomRange(0.06, 0.14) : this._randomRange(0.5, 0.6),
            this._randomRange(0.2, 0.42), this._randomRange(0.62, 0.8));
          this._place(wallMesh, h, { x: hc.x, z: hc.z, rel: slabH + wallH / 2, ry, sx: houseW, sy: wallH, sz: houseD }, g);
          wallMesh.setColorAt(h, color);
          if (hasGarage) {
            const gc = W(houseAlong + side * (houseW / 2 + 2.15), setback + 3);
            this._place(garageMesh, gIdx, { x: gc.x, z: gc.z, ax: hc.x, az: hc.z, rel: slabH + 1.4, ry, sx: 4.2, sy: 2.8, sz: 6 }, g);
            garageMesh.setColorAt(gIdx, color);
            const gd = W(houseAlong + side * (houseW / 2 + 2.15), setback - 0.04);
            this._place(garageDoorMesh, gIdx, { x: gd.x, z: gd.z, ax: hc.x, az: hc.z, rel: slabH + 1.15, ry, sx: 3.3, sy: 2.3, sz: 0.12 }, g);
            const dw = W(houseAlong + side * (houseW / 2 + 2.15), sw + 2.5);
            this._place(drivewayMesh, gIdx, { x: dw.x, z: dw.z, ax: hc.x, az: hc.z, rel: slabH + 0.02, ry, sx: 3.4, sy: 0.04, sz: 5 }, g);
            gIdx++;
          }
          const dc = W(houseAlong + this._randomRange(-houseW * 0.25, houseW * 0.25), setback - 0.05);
          this._place(doorMesh, h, { x: dc.x, z: dc.z, ax: hc.x, az: hc.z, rel: slabH + 1.05, ry, sx: 1.1, sy: 2.1, sz: 0.12 }, g);

          color.setHSL(this._rand() < 0.5 ? 0.02 : 0.07, this._randomRange(0.25, 0.55), this._randomRange(0.18, 0.32));
          this._place(roofMesh, h, { x: hc.x, z: hc.z, rel: slabH + wallH, ry, sx: houseW + 0.6, sy: this._randomRange(1.6, 2.4), sz: houseD + 0.8 }, g);
          roofMesh.setColorAt(h, color);
          h++;

          if (this._rand() < 0.4) {
            const t = W(lotC + side * lotW * 0.3, sw + 2.2);
            this._treeSpots.push({ x: t.x, z: t.z, small: true });
          }
        }
      });
    });

    wallMesh.count = roofMesh.count = doorMesh.count = h;
    garageMesh.count = garageDoorMesh.count = drivewayMesh.count = gIdx;
    for (const m of [wallMesh, roofMesh, garageMesh]) if (m.instanceColor) m.instanceColor.needsUpdate = true;

    this.houseWallMesh = wallMesh;
    this.garageMesh = garageMesh;
    this.group.add(...meshes);
    this._registerPick(...meshes);
    this._collidableInstancedMeshes.add(wallMesh);
    this._collidableInstancedMeshes.add(garageMesh);
    this._pushInstancedBoxProxies(wallMesh, h, 'HouseCollisionProxy');
    this._pushInstancedBoxProxies(garageMesh, gIdx, 'GarageCollisionProxy');
  }

  _buildParkTrees() {
    const EXTRA = 160;
    const spots = (this._treeSpots || []).slice();
    const lk = LAYOUT.lake, rv = LAYOUT.river;

    // parque do lago: anel de árvores em volta da margem
    for (let i = 0; i < 30; i++) {
      const a = (i / 30) * Math.PI * 2;
      spots.push({ x: lk.x + Math.cos(a) * (lk.rx + 16), z: lk.z + Math.sin(a) * (lk.rz + 16) });
    }
    // parque do rio: fileiras nas duas margens
    for (let x = -350; x <= 350; x += 15) {
      for (const sgn of [-1, 1]) spots.push({ x, z: rv.z + sgn * (rv.halfW + rv.bank + 6) });
    }
    // terreno do castelo: só a borda (o castelo ocupa o meio)
    for (let x = -80; x <= 80; x += 16) spots.push({ x, z: -183 }, { x, z: -345 });
    // praças do centro
    for (const p of this._plazaSpots || []) {
      spots.push({ x: p.x - 6, z: p.z - 6 }, { x: p.x + 6, z: p.z + 6 }, { x: p.x + 6, z: p.z - 6 });
    }

    const valid = spots.filter((s) => !this._anyRoadHit(s.x, s.z, 1.5)
      && this.getTerrainHeight(s.x, s.z) > this.baseHeight - 0.05
      && !this._onBridge(s.x, s.z));

    const MAX = valid.length + EXTRA;
    const trunkMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.22, 0.32, 1, 7), new THREE.MeshStandardMaterial({ color: 0x5a3b24, roughness: 0.95 }), MAX);
    const crownMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, flatShading: true }), MAX);
    for (const m of [trunkMesh, crownMesh]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.castShadow = true;
    }
    const color = new THREE.Color();
    valid.forEach((s, i) => {
      this._reseed(7777 + i);
      const k = s.small ? this._randomRange(0.6, 0.85) : this._randomRange(0.85, 1.3);
      const base = slabContains(s.x, s.z) ? LAYOUT.slabH : 0;
      const g = this._newEditable('arvore_parque', 'Árvore', s.x, s.z);
      this._place(trunkMesh, i, { x: s.x, z: s.z, rel: base + 1.3 * k, sx: k, sy: 2.6 * k, sz: k }, g);
      this._place(crownMesh, i, { x: s.x, z: s.z, rel: base + 3.6 * k, ry: this._rand() * Math.PI, sx: 2.3 * k, sy: 2.0 * k, sz: 2.3 * k }, g);
      color.setHSL(this._randomRange(0.24, 0.33), this._randomRange(0.35, 0.55), this._randomRange(0.2, 0.32));
      crownMesh.setColorAt(i, color);
    });
    trunkMesh.count = crownMesh.count = valid.length;
    if (crownMesh.instanceColor) crownMesh.instanceColor.needsUpdate = true;
    this.group.add(trunkMesh, crownMesh);
    this._registerPick(trunkMesh, crownMesh);
    this._collidableInstancedMeshes.add(trunkMesh);
    this._pushInstancedBoxProxies(trunkMesh, valid.length, 'TreeTrunkProxy');
  }

  /** Lago e rio: superfícies de água leves (mesmo shader do oceano decorativo). */
  _buildInlandWater() {
    const lk = LAYOUT.lake, rv = LAYOUT.river;
    const lake = new THREE.Mesh(new THREE.CircleGeometry(1, 64).rotateX(-Math.PI / 2), this._oceanMaterial());
    lake.scale.set(lk.rx + lk.bank, 1, lk.rz + lk.bank);
    lake.position.set(lk.x, this.baseHeight + LAYOUT.waterLevel, lk.z);
    lake.name = 'Lake';
    const river = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this._oceanMaterial());
    river.scale.set(this.worldSize * 1.2, 1, (rv.halfW + rv.bank + 1) * 2);
    river.position.set(0, this.baseHeight + LAYOUT.waterLevel, rv.z);
    river.name = 'River';
    this.lakeMesh = lake;
    this.riverMesh = river;
    this.group.add(lake, river);
  }

  /** Pontes sobre o rio: tabuleiro com o mesmo shader do chão (ruas pintadas) + guarda-corpos. */
  _buildBridges() {
    const railMat = new THREE.MeshStandardMaterial({ color: 0x9a968e, roughness: 0.9 });
    const box = new THREE.BoxGeometry(1, 1, 1);
    this._bridgeParts = [];
    for (const b of this._bridges) {
      const len = b.z1 - b.z0, cz = (b.z0 + b.z1) / 2;
      const deck = new THREE.Mesh(box, this.groundMesh.material);
      deck.scale.set(b.half * 2, 1.0, len);
      deck.position.set(b.x, this.baseHeight - 0.5, cz);
      deck.receiveShadow = true;
      deck.name = 'BridgeDeck';
      this.group.add(deck);
      this._bridgeParts.push(deck);
      for (const sgn of [-1, 1]) {
        const rail = new THREE.Mesh(box, railMat);
        rail.scale.set(0.45, 1.1, len);
        rail.position.set(b.x + sgn * (b.half - 0.22), this.baseHeight + 0.55, cz);
        rail.castShadow = true;
        rail.name = 'BridgeRail';
        this.group.add(rail);
        this.collisionMeshes.push(rail);
        this._bridgeParts.push(rail);
      }
    }
  }

