# 02 - Cronologia completa

## Linha do tempo
1. **Road Editor inicial:** embutido no `RoadSystem.js` (`attachEditor`, F2, buffers `EDIT_MAX_ROWS = 400`, pool de reuso, exportação para o console). Limitação: só editava rotas novas e as junções na rotatória formavam "T" de 90°.
2. **Controle Xbox via Bluetooth (`Input.js`):** `gamepadconnected/disconnected`, trava de slot (`activePadIndex`), filtro anti-sensor fantasma (`buttons.length >= 4`), D-Pad, deadzone 0.2. Teste em gamepad-tester.com: "None detected" no Chrome e Xbox 360 Controller no Edge. O código estava certo; o bloqueio era do Chrome.
3. **Pacote de 5 evoluções:** `InstanceEditor.js`, curvas de inserção (~25° + 2 âncoras colineares a 2.2x e 3.4x o leadIn), RNG determinístico (mulberry32, seed 20240611) para IDs estáveis (`predio@x,z`), sincronização `city.worldSize` ↔ `water.setWorldSize()`, tempo congelado (`worldDelta = editing ? 0 : delta`, `EDITOR_DAYLIGHT_HOUR = 12`).
4. **Suíte avançada:** edição de rotas existentes, Shift+Clique para inserir waypoint, editor de rotatórias, arrasto, Ctrl+D/C/X/V, slots extras (+160), Split (K) com K-means (k = 3) para separar as 3 árvores do GLB, câmera Modo Deus (25000 m, far 60000), Ctrl+Z/Ctrl+Y, tapering (`aRoadWidth`), minimizar painel, expansão uniforme do terreno.
5. **FPS baixo (~10):** causa principal foi o notebook em Modo de Economia de Bateria. Shaders pesados também contribuíam.
6. **Log das árvores da rotatória:** 19 overrides aprovados (ver `08-estado-atual.md`).
7. **Backlog aprovado:** Táxi com IA por voz (P2.1).

## Becos sem saída
1. Culpar o `Input.js` pelo Xbox (era o Chrome).
2. Curva de inserção sem âncoras entortava a avenida inteira.
3. Escalar o `groundMesh` mantendo `coastZ = 85 + x*0.22` e `420.0` fixos alagava metade do mapa.
4. Assumir que árvores eram `InstancedMesh` (são clones do GLB).
5. Atribuir os 10 FPS só aos shaders.
6. Arquivos `*_2.js`/`*_3.js` fora de sincronia entre chats (resolvido ao trabalhar direto na pasta).
