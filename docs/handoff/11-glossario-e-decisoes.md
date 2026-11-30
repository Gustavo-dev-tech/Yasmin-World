# 11 - Glossário e decisões

## Glossário
- **Regra de Ouro do WebGL:** proibido `geometry.dispose()`, `material.dispose()`, `group.remove()` e alocar buffers GPU na edição ao vivo.
- **Tapering:** largura da pista interpolada entre waypoints via atributo `aRoadWidth`.
- **Curva de inserção:** desvio local (~25°) nas pontas que encostam em rotatórias, com 2 âncoras colineares (2.2x e 3.4x o leadIn).
- **InstancedMesh:** centenas de cópias em um draw call, identificadas por `instanceId`.
- **CityEditable / TreeEditable / RoadSelection:** contrato de objetos manipulados pelo `InstanceEditor.js` (`x`, `z`, `rotDeg`, `scale`, `hidden`, `setTransform`, `setHidden`, `reset`, `toOverride`, `getBounds`). `CityEditable` também tem `scaleY`.
- **Split (K):** separa objeto composto (K-means k = 3 nas árvores; ACs/marquise/neon nos prédios).
- **Seed determinística (mulberry32, 20240611):** garante IDs estáveis. Não alterar.
- **Modo Deus:** câmera orbital livre do editor, até 25000 m.
- **Piso infalível (`_floorBody`):** uma caixa plana em vez de Trimesh/Heightfield.
- **`uWorldHalf`:** metade do `worldSize`; base da costa uniforme.

## Decisões (ADR)
| # | Decisão | Descartado | Motivo / consequência |
|---|---|---|---|
| D1 | `RoadSystem` desacoplado do `CityGenerator` via `isPointOnRoad()` | Ruas dentro do CityGenerator | Exige `addRoundabout` → `addRoute` → `populate` |
| D2 | Buffers fixos + `setDrawRange` + pool + slots +160 | `dispose()` a cada arrasto | Limite de ~160 clones por categoria |
| D3 | RNG determinístico por quarteirão | `Math.random()` | Overrides casam após F5 |
| D4 | Split de árvores via K-means em runtime | Editar o GLB no Blender | Sub-árvores sem animação de esqueleto |
| D5 | Congelar tempo com `worldDelta = 0` | Pular `dayNight.update()` | Slider de hora segue funcional |
| D6 | Testar Xbox no Edge | Brigar com o Chrome | Zero retrabalho no `Input.js` |
| D7 | Táxi IA adiado | Implementar agora | Depende de vias e POIs finais |
| D8 | Costa proporcional a `uWorldHalf`; píer/armazéns seguem a costa | Constantes fixas | Layout do 900 m mudou; costa a ~387–450 m do centro |
| D9 | Qualidade gráfica da água (Alta/Performance) | Remover Worley | Usuário escolhe visual vs. desempenho |
