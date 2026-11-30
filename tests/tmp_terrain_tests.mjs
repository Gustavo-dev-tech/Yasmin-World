for (const ws of [900, 3000, 6000]) {
  test(`terreno uniforme com worldSize=${ws}`, () => {
    const { city } = makeCity(ws);
    const half = ws / 2;
    for (const [x, z] of [[half, 0], [-half, 0], [0, half], [0, -half], [half, half], [-half, half]]) {
      assert.ok(Math.abs(city.getTerrainHeight(x, z) - -4) < 1e-6, `borda (${x},${z})`);
    }
    // cidade plana: fora do lago/rio e antes da praia, o solo é exatamente a base
    const cs = city.getCoastStart();
    let min = Infinity, max = -Infinity;
    for (let i = 0; i <= 60; i++) for (let j = 0; j <= 60; j++) {
      const x = -cs + (2 * cs * i) / 60, z = -cs + (2 * cs * j) / 60;
      if (waterDepression(x, z) > 0) continue;
      const y = city.getTerrainHeight(x, z);
      min = Math.min(min, y); max = Math.max(max, y);
    }
    assert.ok(min >= -1e-9 && max <= 1e-9, `interior plano (min=${min}, max=${max})`);
  });
}

test('oceano decorativo é só um anel no horizonte (nada sob a ilha)', () => {
  const { city } = makeCity(900);
  const pos = city.oceanMesh.geometry.attributes.position;
  let inner = Infinity;
  for (let i = 0; i < pos.count; i++) inner = Math.min(inner, Math.max(Math.abs(pos.getX(i)), Math.abs(pos.getZ(i))));
  assert.ok(inner >= 900 * 0.68 - 1e-6, `buraco do anel começa em ${inner} m (ilha vai até 450 m)`);
  // o oceano do WaterSystem começa na linha d'água da praia (terreno ~ nível do mar ali)
  const shoreHalf = city.getShorelineSize() / 2;
  const yShore = city.getTerrainHeight(shoreHalf, 0);
  assert.ok(yShore < LAYOUT.waterLevel && yShore > LAYOUT.waterLevel - 0.4, `linha d'água em ${shoreHalf} m (y=${yShore.toFixed(2)})`);
  assert.ok(city.getTerrainHeight(shoreHalf - 3, 0) > LAYOUT.waterLevel, 'antes da linha d’água está seco');
  assert.ok(Math.abs(city.worldSizeFromShoreline(city.getShorelineSize()) - 900) < 1e-6);
});

test('redimensionar o solo em runtime expande uniformemente e move o píer', () => {
  const { city } = makeCity(900);
  const pier0 = city._pierParts.map((p) => p.z);
  const wh0 = city._warehouseRecs.map((w) => w.rec.pz);
  city.setParameters({ worldSize: 3000 });
  city.update(0); // modo edição passa delta 0 e ainda precisa aplicar a GUI
  assert.equal(city.groundMesh.scale.x, 3000 / 900);
  assert.equal(city._groundUniforms.uWorldHalf.value, 1500);
  assert.equal(city._floorBody.shapes[0].halfExtents.x, 3000);

  const pos = city.groundMesh.geometry.attributes.position;
  const s = city.groundMesh.scale.x;
  let maxEdge = -Infinity, minEdge = Infinity;
  for (let i = 0; i < pos.count; i++) {
    const ed = Math.max(Math.abs(pos.getX(i) * s), Math.abs(pos.getZ(i) * s));
    const y = pos.getY(i);
    if (ed > 1500 - 1e-3) { maxEdge = Math.max(maxEdge, y); minEdge = Math.min(minEdge, y); }
  }
  assert.ok(Math.abs(maxEdge + 4) < 1e-6 && Math.abs(minEdge + 4) < 1e-6, 'malha: borda dos 4 lados em -4');
  assert.deepEqual(city._warehouseRecs.map((w) => w.rec.pz), wh0, 'armazéns ficam nas docas');
  assert.ok(pier0.every((z, i) => city._pierParts[i].z > z), 'píer acompanhou a costa');
  for (const p of city._pierParts) assert.ok(p.x === LAYOUT.S && p.z >= city.getCoastStart() - 10);
  assert.equal(city.riverMesh.scale.x, 3000 * 1.2, 'rio vai até o mar');

  // heightfield é reconstruído quando o slider para
  city._hfDirtyAt = -1e9;
  city.update(0);
  const hf = city._terrainHF;
  assert.ok(Math.abs(hf.elementSize - 3000 / 450) < 1e-9);
  assert.equal(forbidden.length, 0, 'sem dispose/remove: ' + forbidden.join(','));
});

