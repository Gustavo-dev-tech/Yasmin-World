# 00 - LEIA PRIMEIRO

## Resumo executivo
Jogo 3D de exploração urbana e direção no navegador ("Nova Dracônia — Império de Cinzas e Fogo"), em JavaScript (ES Modules), Three.js, Cannon-es e lil-gui. O trabalho recente construiu uma Suíte de Level Design in-game (F2): malha viária (`RoadSystem.js`), manipulação de prédios/árvores (`InstanceEditor.js`, `CityGenerator.js`, `ForestManager.js`), terreno junto ao oceano (`WaterSystem.js`), câmera "Modo Deus" (`OrbitCameraRig.js`) e suporte a controle Xbox (`Input.js`).

As tarefas P0 e P1 deste handoff foram aplicadas no disco (ver `08-estado-atual.md`). Um backup do `src/` anterior está em `src_backup/`.

**Documentação atualizada (leia antes destes arquivos):**
- `docs/MUDANCAS.md`: todas as mudanças, rodada por rodada (consolidação, junções, cidade em grade, postes, GPS, NPCs, armas, loja...).
- `docs/PROJETO-COMPLETO.md`: arquitetura, boot, controles, APIs, NPCs com modelos reais, IA local, testes.
- `docs/EXECUTAVEL.md`: plano para virar `.exe`/Steam.

## Ordem recomendada de leitura
00 → 01 → 03 → 04 → 05 → 02 → 08 → 09 → 10 → 06 → 07 → 11 → 12 → CHECKLIST-DE-COMPLETUDE

## Os 3 fatos mais importantes
1. **Regra de Ouro do WebGL:** NUNCA chamar `geometry.dispose()`, `material.dispose()` ou `group.remove()` durante a edição ao vivo. Buffers de capacidade fixa (`EDIT_MAX_ROWS = 400`, slots extras `+160` nos InstancedMesh), reescrita in-place com `needsUpdate = true` + `setDrawRange()`. "Remover" = escala 0 ou `visible = false` + corpo físico em Y = -9999.
2. **Ordem de boot em `src/main.js`:** `addRoundabout` → `addRoute` → `city.populate(roads)`. `forestManager.applyOverrides` aplica a árvore-mãe `arvore@18.0,-18.0` antes do `split`.
3. **A pasta do projeto é aninhada:** `...\Yasmin-World-main\Yasmin-World-main\`. Não há git. Leia sempre os arquivos reais do disco antes de qualquer patch.

## Prompt de arranque sugerido
```
Leia todos os arquivos em docs/handoff/ seguindo a ordem de 00-LEIA-PRIMEIRO.md.
Inspecione os arquivos reais (src/main.js, src/world/, src/player/, src/Input.js) e reconcilie com 08-estado-atual.md.
Antes de editar, apresente um plano e pergunte se pode iniciar.
Respeite a Regra de Ouro do WebGL e responda em português do Brasil.
```

## Rodada 14 — port para engine AAA

Se a tarefa for converter o jogo para Unreal Engine 5, Unity 6 ou Godot 4, comece por **`docs/CONVERSAO-AAA.md`**: especificação de todos os sistemas com os números reais, conversão de coordenadas, equivalências por engine, plano em fases com critérios de aceite e um prompt pronto.
