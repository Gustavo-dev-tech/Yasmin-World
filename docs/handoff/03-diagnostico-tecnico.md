# 03 - Diagnóstico técnico

## Malha viária e tapering (`RoadSystem.js`)
- Cada rota/rotatória é alocada uma vez com `EDIT_MAX_ROWS = 400` × `LATERAL_COLUMNS = 5`. Edições reescrevem `position`, `normal`, `uv` e `aRoadWidth` com `needsUpdate = true` e `setDrawRange(0, count)`. Rotas apagadas voltam para `_editorPool`.
- `_applyRoundaboutJunctions` detecta pontas a até 8 m da borda externa de uma rotatória e projeta o ponto final 3 m para dentro do anel. Desde a revisão da junção: entrada radial (`junction.angle = 0`), boca alargada com meio-fio em arco de raio `junction.fillet = 12 m` tangente à via e ao anel (atributo `aRoadBase` guarda a largura das faixas; `aRoadWidth` a do asfalto), linhas a cada 0,75 m perto da rotatória.
- Shader da via: recorta (`discard`) o asfalto dentro do anel (`uJoinRingS/uJoinRingE`), termina faixas antes da linha tracejada de "Dê a preferência" (só nas faixas que entram, mão direita) e pinta ilha divisória amarela com hachura. Shader do anel: interrompe a linha de bordo externa em cada boca (`uMouths[8]`).
- Largura por waypoint com `smoothstep`, escrita por vértice em `aRoadWidth`. O tracejado lateral some quando a pista afunila abaixo de 9.5 m (`rdDualFade`).

## Terreno, oceano e expansão uniforme (`CityGenerator.js` + `WaterSystem.js`)
- Sliders de tamanho não funcionavam porque o anel de água (±125 a ±300 m) ficava sob o solo de 900 m. Hoje `city.onWorldSizeChange` ↔ `water.onWorldSizeChange` estão ligados no `main.js`.
- **Solução aplicada:** `getTerrainHeight` e o shader do chão usam `uWorldHalf = worldSize * 0.5`. Costa quadrada (`max(|x|,|z|)`) descendo só nos últimos 14% (máx. 90 m) nos 4 lados; colinas sempre >= 0; `DecorativeOcean` em `baseHeight - 3.6`.
- Píer e armazéns acompanham a costa +Z (`_layoutWaterfront`), sem criar/descartar malhas.

## InstancedMesh, picking e split
- Prédios, calçadas, meios-fios, ACs, marquises, postes, lixeiras, caixotes e barricadas são `InstancedMesh`; `BaseNeon` e `Warehouse` são `Mesh`. IDs determinísticos `${kind}@${ox},${oz}`. Slots extras `EXTRA = 160` permitem clonar sem `dispose()`.
- Árvores: clones do `trees_animated.glb` (3 árvores por arquivo). `_ensureSubTreeTemplates()` roda K-means (k = 3) uma vez, agora **compactando os vértices** de cada sub-árvore. Sub-árvores: `${id}#sub1..3`.
- Escala de altura opcional (`scaleY`) para elementos da cidade.

## Física
- `PhysicsWorld`: gravidade -9.82, `SAPBroadphase`, `allowSleep`, `step(1/60, delta, 10)`.
- Piso: uma `CANNON.Box` plana (`_floorBody`). Ocultar = corpo em Y = -9999.
- `CharacterController` constrói o corpo direto (`new CANNON.Body`).

## Câmera, WebGL e performance
- `OrbitCameraRig.setEditorMode(bool)`: `editorMaxDistance = 25000`.
- Otimizações aplicadas: `cityFbm` com 2 oitavas (renormalizado), sync de proxies/física só do item editado, `CityGenerator.update` retorna cedo com `delta <= 0`, marcadores do editor só reescritos quando algo muda, sombras só nos troncos, proxy leve em `obstacleMeshes`, modo "Performance" na água, guardas contra tamanho 0x0.
