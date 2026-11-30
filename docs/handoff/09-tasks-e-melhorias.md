# 09 - Tasks e melhorias

## P0 - Consolidação (CONCLUÍDO no código, falta validar no navegador)
- **P0.1** Auditoria e unificação: arquivos reais auditados; `RoadSystem.js` já era a versão com `aRoadWidth` + undo/redo.
- **P0.2** Terreno uniforme com `uWorldHalf` + `DecorativeOcean` em `baseHeight - 3.6`.
- **P0.3** 19 overrides das árvores no `main.js` + trava anti-split duplicado.

## P1 - Otimização e estabilidade (CONCLUÍDO no código, falta validar no navegador)
- **P1.1** `cityFbm` 2 oitavas; sync localizado; `update` com early return; cache de marcadores; compactação de vértices; sombras só nos troncos; proxy leve em `obstacleMeshes`; qualidade Alta/Performance na água.
- **P1.2** Proteção contra 0x0: `renderer.setSize` com mínimo 1, `resize` ignora 0x0, `animate` ignora janela 0x0/oculta, `Mirror.js` com textura mínima de 1 px.
- **P1.3** Escala de altura (`scaleY`), favicon, píer/armazéns na costa. Os módulos legados (`GroundSystem.js`, `World.js`) foram mantidos, sem apagar.

## Pendente / sugestões
- Validar no navegador o shader de faixas nas junções e no tapering (`uJoinStart/uJoinEnd`, `aRoadWidth`).
- Validar Ctrl+Y completo em todas as operações.
- Escala não-uniforme completa (X/Z independentes) não foi feita; só a altura.
- Armazéns já movidos pelo usuário mantêm a posição quando o solo muda.

## Rodada 4 (CONCLUÍDO, 41/41 testes + screenshots)
Postes com luz real, GPS e POIs, casas (porta e telhado), prédios novos, árvores animadas do GLB, NPCs inteligentes, armas, FPS, loja real e documentação (`docs/MUDANCAS.md`, `docs/PROJETO-COMPLETO.md`, `docs/EXECUTAVEL.md`).

## Próximos (sugestões, não aprovadas)
- Medir o FPS com GPU e ajustar (`LAMP_REAL_LIGHTS`, `CITY_TREE_DRAW_DIST`, número de NPCs).
- Renderer GLB para os NPCs (modelos de pessoas reais com animações Mixamo). A interface está descrita em PROJETO-COMPLETO §6.5.
- Trânsito de carros pelo `RoadGraph`; polícia/procurado.
- Empacotar como executável (`docs/EXECUTAVEL.md`).

## P2.1 - Táxi autônomo com IA por voz (APROVADO, NÃO INICIAR)
Só iniciar quando o usuário avisar que a cidade está pronta. Escopo: `src/world/TaxiSystem.js`, táxi NPC nas vias (`roads.getRoutes()`), chamada e embarque, pergunta por voz "Para onde vamos hoje?", Web Speech API `pt-BR`, matching de intenções com POIs (dragão, castelo, loja, rotatórias, píer), navegação autônoma e desembarque. Esforço estimado: 8–14 h.
