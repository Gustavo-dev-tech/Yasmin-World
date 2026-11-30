# 08 - Estado atual

## Situação confirmada
Jogo inicia, Xbox funciona no Edge, o FPS baixo era a economia de bateria, e o editor F2 funciona (rotatórias, câmera aérea, Ctrl+Z, split de árvores, log de exportação).

## Auditoria do disco e o que foi feito (P0/P1)
| Item | Antes | Agora |
|---|---|---|
| Terreno (`CityGenerator.js`) | `coastZ = 85 + x*0.22`, `420.0` fixos, oceano em `base - 0.4` | `uWorldHalf`, costa quadrada, colinas >= 0, oceano em `base - 3.6` (JS e shader) |
| Píer/armazéns | Coordenadas fixas (ficariam em terra) | Seguem a costa +Z (`_layoutWaterfront`). IDs dos armazéns mudaram (`armazem@x,z` usa o novo z). |
| Performance cidade | `cityFbm` 5 oitavas; sync global a cada pointermove | 2 oitavas; sync só do item editado; `update(0)` retorna cedo |
| `RoadSystem.js` | `cityFbm` 5 oitavas; marcadores reescritos todo frame | 2 oitavas; marcadores só quando algo muda (`_markersDirty` + assinatura) |
| `ForestManager.js` | Sem trava de split; vértices duplicados; folhas com sombra | Trava `#sub1`; vértices compactados; só troncos projetam sombra; proxy leve em `obstacleMeshes` |
| `main.js` | Overrides só em comentário | 19 overrides aplicados; guardas 0x0 no loop/resize/renderer |
| `WaterSystem.js` | Worley sempre ligado | Opção "Qualidade gráfica" (Alta/Performance) |
| `InstanceEditor.js` | Só escala uniforme | Slider "Altura (escala Y)" para elementos da cidade |
| `index.html` | Sem favicon | Favicon inline (zera o 404) |
| `RoadSystem.js` AutoSave | Não existe no disco | Sem risco de conflito com `localStorage` |

## Log aprovado das árvores (agora em `src/main.js`)
Ver o bloco `forestManager.applyOverrides([...])` em `src/main.js`. A árvore-mãe `arvore@18.0,-18.0` é movida antes do split.

## Rodadas seguintes (resumo; detalhes em `docs/MUDANCAS.md`)
- Junções radiais na rotatória, com boca, meio-fio, "dê a preferência" e ilha.
- Cidade em grade de 88 m (`CityLayout.js`).
- Física do piso em heightfield.
- Lago, rio e pontes. Placas e faixas de pedestre.
- Moto e câmera presas ao chão.
- Postes realistas com luz real (pool de 6 SpotLights).
- Prédios com pódio, torre e platibanda. Casas com porta no vão central e telhado assentado.
- Árvores da cidade com o GLB animado.
- 60 NPCs com IA (Ollama opcional).
- Armas estilo GTA.
- GPS com radar e mapa (M).
- Contador de FPS.
- Loja "Moda do Reino" com compra funcionando.

## Riscos conhecidos
- `CityGenerator.populate(roads)` roda 1 vez no boot: rotas criadas ao vivo só afetam prédios/postes após exportar e recarregar.
- `EXTRA = 160` clones por categoria de InstancedMesh por sessão.
- Com `worldSize = 900` o desenho da cidade mudou: antes a costa ficava em z ≈ 85+, agora fica a ~387–450 m do centro nos 4 lados. O píer e os armazéns foram movidos para a costa +Z, longe do fim da rua (84, 100).
- O piso físico é uma caixa plana: a descida da costa é só visual.
- Sub-árvores individuais não têm animação de esqueleto.
