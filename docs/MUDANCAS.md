# Nova Dracônia — Registro completo de mudanças (para handoff a outra IA)

Este arquivo descreve **tudo o que foi alterado** no projeto pelo Kiro, rodada por rodada, arquivo por arquivo.
Para a visão geral do projeto (arquitetura, APIs, controles), leia `docs/PROJETO-COMPLETO.md`.
Para transformar o jogo em executável, leia `docs/EXECUTAVEL.md`.

## Contexto rápido para quem assume
- Pasta real do projeto: `...\Yasmin-World-main\Yasmin-World-main\` (aninhada). Não há git. Backup do `src/` original em `src_backup/`.
- Stack: Three.js 0.160 + cannon-es 0.20 + lil-gui 0.19, via importmap/CDN no `index.html`. Sem bundler.
- Rodar: `python -m http.server 5500 --bind 127.0.0.1` na pasta do projeto e abrir `http://127.0.0.1:5500` (Ctrl+F5 após mudanças).
- Testes: `tests/` (Node portátil + three/cannon-es/lil-gui locais). `npm.cmd test` → **41/41 passando** na última rodada.
- Restrições permanentes:
  1. **Regra de Ouro do WebGL:** nada de `dispose()`/`remove()` durante a edição ao vivo (F2). Remover = escala 0 / `visible=false` + corpo físico em y = -9999. Há um teste que falha se algum dispose/remove for chamado.
  2. Seed `20240611` (mulberry32) não muda: os IDs estáveis (`predio@x,z`, `arvore@x,z`) dependem dela.
  3. Os 19 overrides das árvores em `src/main.js` devem ser mantidos.
  4. Responder ao usuário em português do Brasil.

---

## Rodada 1 — Consolidação (P0/P1)

| Arquivo | Mudança |
|---|---|
| `src/world/CityGenerator.js` | Terreno com `uWorldHalf` (costa quadrada nos 4 lados, colinas ≥ 0, oceano em `baseHeight - 3.6` no JS e no shader). `cityFbm` de 5 → 2 oitavas (renormalizado). Sync de física só do item editado (`_syncEditableProxies`). `update(0)` retorna cedo. Píer e armazéns seguem a costa +Z (`_layoutWaterfront`). Corrigido `cloneEditable` que dava `Converting circular structure to JSON` (o `Object3D.clone()` serializava `userData.editable`). |
| `src/world/RoadSystem.js` | `cityFbm` com 2 oitavas. Marcadores do editor só são reescritos quando algo muda (`_markersDirty` + assinatura). |
| `src/world/ForestManager.js` | Trava anti-split duplicado (`#sub1`), compactação de vértices das sub-árvores, só troncos projetam sombra, proxy leve em `obstacleMeshes`. |
| `src/main.js` | 19 overrides das árvores aplicados (antes só em comentário). Guardas contra janela 0x0 em `animate`, `resize` e `renderer.setSize`. |
| `src/world/Mirror.js` | Render target com mínimo de 1 px. |
| `src/world/WaterSystem.js` | Opção "Qualidade gráfica" Alta/Performance (Worley desligável). |
| `src/world/InstanceEditor.js` | Slider "Altura (escala Y)" (`scaleY`), exportado/reaplicado nos overrides. |
| `index.html` | Favicon inline (elimina o 404). |
| `docs/handoff/` | 00–12 + CHECKLIST criados. |
| `tests/` | Infra de testes (Node portátil, `logic.test.mjs`, `register.mjs` para resolver `three`/`cannon-es` sem importmap, smoke no Edge headless). |

## Rodada 2 — Junções da rotatória

| Arquivo | Mudança |
|---|---|
| `src/world/RoadSystem.js` | Junção via ↔ rotatória refeita: a via chega **radial**, alarga na boca com **meio-fio em arco** (fillet), a ponta entra no anel, o anel é recortado no shader (linha de bordo interrompida por boca), linha de "dê a preferência" e **ilha divisória** pintadas. A fórmula do alargamento depois foi para `CityLayout.junctionFlareHalf` (rodada 3). |

## Rodada 3 — Cidade em grade (estilo GTA), física e moto

| Arquivo | Mudança |
|---|---|
| `src/world/CityLayout.js` (novo) | Fonte única do desenho da cidade: grade a cada `S = 88 m`, `K = 4` (9×9 linhas), ruas 10 m, avenidas 14 m (eixos x=0/z=0), bulevar de borda 12 m, calçada 3 m, raio de esquina 6 m. Distritos: centro (prédios), bairros (casas), parque do lago (oeste), terreno do castelo (norte), parque do rio e docas. Rio em z=220, lago em (-264,-88), pontes. Funções: `lineW`, `lineExistsV/H`, `isInStreet`, `districtOf`, `blockBounds`, `blockAt`, `isRingBlock`, `slabContains`, `ringBlockOutline`, `waterDepression`, `bridges`, `onBridge`, e `LAYOUT_GLSL` (mesma lógica no shader). |
| `src/world/CityGenerator.js` | Chão desenha as ruas da grade; quarteirões com calçada/meio-fio (`_buildBlockSlabs`); prédios alinhados às ruas; casas viradas para a rua, algumas com garagem; lago/rio só nas depressões, com superfícies próprias; pontes. **Física do piso virou heightfield** com a mesma altura do visual (o personagem não afunda mais). Oceano decorativo só como anel no horizonte (nada sob a ilha). |
| `src/world/RoadSystem.js` | Placas "Dê a preferência" em cada entrada da rotatória (lado direito de quem chega); faixas de pedestre nos cruzamentos das avenidas alinhadas à grade. |
| `src/world/Motorcycle.js` | Nasce e anda apoiada no chão (`getGroundHeight`, `_followGround`). |
| `src/player/OrbitCameraRig.js` | `getGroundHeight`: a câmera não atravessa o chão. |
| `src/main.js` | Rotatória (0,0) r=40 + 4 avenidas nos eixos; rede de segurança que devolve o jogador acima do piso se ele atravessar. |

## Rodada 4 (atual) — Postes, GPS, casas, prédios, árvores, NPCs, armas, FPS, loja

### Novos arquivos
| Arquivo | O que é |
|---|---|
| `src/world/CityFacades.js` | Shaders de fachada (GLSL em strings) aplicados via `onBeforeCompile`. As janelas são calculadas nas **coordenadas locais da instância** (não em coordenadas do mundo), então não cortam nas quinas e não sobrepõem portas. Variantes: `GLASS_TOWER_COLOR` (pele de vidro com montantes), `OFFICE_COLOR` (concreto com faixas de janela), `BRICK_COLOR` (tijolo com janelas recuadas), `PODIUM_COLOR` (térreo comercial com vitrines e marquise), `HOUSE_COLOR` (casas). Janelas acendem à noite por instância (`fcGlow`). Constantes `HOUSE_BAY = 2.8`, `HOUSE_FLOOR = 2.9`; `houseDoorLocalX(w)` dá a posição da porta no vão central. |
| `src/world/Humanoid.js` | Corpo humano simples (caixas + esferas) com poses procedurais (`poseFor(state, phase, speed)`: idle, walk, run, flee, talk, wave, down). `HumanoidCrowd` desenha todos os NPCs com **6 InstancedMesh = 6 draw calls**. `createStaticHumanoid` (usado na atendente da loja). Interface trocável para modelos reais no futuro (ver PROJETO-COMPLETO §NPCs). |
| `src/world/NPCSystem.js` | Pedestres autônomos. Grafo de calçadas (`buildSidewalkGraph`: 4 cantos por cruzamento a 2,2 m da rua, atravessando nas faixas). Máquina de estados com prioridade: down → flee → dodge (moto) → talk → walk/idle. Visão de 110° para arma sacada, audição por raio para tiros. Falas locais por personalidade/hora; **IA aberta opcional via Ollama local** (`CONFIG.NPC_AI`). Tecla T conversa com o NPC mais próximo. Balões de fala em DOM. |
| `src/world/WeaponSystem.js` | Armas estilo GTA: `WEAPONS` (pistola, submetralhadora, espingarda), 6 drops em `WEAPON_SPAWNS` (calçadas/parques, verificados por teste), modelo procedural (`buildWeaponModel`), pegar passando por cima, sacar/guardar, mira pela câmera, tiro com raycast analítico contra NPCs + `raycastClosest` do cannon contra o mundo, recarga, sons WebAudio sintetizados, HUD (munição) e mira em DOM. Tiro e arma sacada avisam o `NPCSystem` (`reportThreat`). |
| `src/world/RoadGraph.js` | Grafo viário (cruzamentos da grade + anel da rotatória) com Dijkstra: `project(x,z)` acha o ponto de via mais próximo, `route(from,to)` devolve a polilinha. Usado pelo GPS. |
| `src/ui/FPSCounter.js` | Contador de FPS no topo (média, mínimo, ms por quadro). F3 mostra detalhes (draw calls, triângulos, quadros lentos). |

### Arquivos reescritos
| Arquivo | Mudança |
|---|---|
| `src/ui/Minimap.js` | Radar redondo que **gira com a câmera** (norte indicado), mapa completo na tecla **M** com lista de destinos e distâncias, **GPS**: clique no mapa marca destino, clique num ícone vai até ele, botão direito limpa; a rota segue as ruas (RoadGraph) e é desenhada no radar e no mapa; chip "📍 destino · distância"; farol 3D no destino; recalcula a rota quando o jogador se afasta. POIs via `addPOI({ id, label, icon, color, getPos, always, promptRadius, prompt })`: o prompt aparece ao chegar perto (moto, dragão, loja, portal, memórias, armas). Também atualiza `#money-display` a partir do `Storage`. |
| `src/world/Shop.js` | A "bola amarela" virou a loja **Moda do Reino**, um prédio de verdade no lote reservado `LAYOUT.shop` (x 113.5, z 18.5, 20×15 m, de frente para a avenida leste). Vitrines, porta, letreiro, araras com roupas, prateleiras, manequins, provadores, espelho, balcão com caixa registradora e maquininha, atendente (Humanoid estático). Paredes com física. Parar no balcão (`SHOP_COUNTER_ZONE`) abre o catálogo `#shop-ui`. `buy(modelo, preco)` debita do `Storage` e dispara `roupaComprada`. `window.comprarRoupa` e `window.fecharLoja` são sobrescritos pela loja. Bônus inicial único de $300 (`localStorage.game_starter_bonus`). |

### Arquivos alterados
| Arquivo | Mudança |
|---|---|
| `src/world/CityGenerator.js` | **Prédios:** pódio comercial (térreo com vitrines) + torre recuada (vidro, escritório ou tijolo) + platibanda + casa de máquinas + ar-condicionados + antena. Meshes: `buildingPodiumMesh`, `buildingGlassMesh`, `buildingConcreteMesh` (escritório), `buildingBrickMesh`. **Casas:** porta sempre no vão central da fachada da frente (o shader não desenha janela ali); telhado assentado em `wallH - 0.08` com beiral (sofito, 24 vértices) — antes ficava flutuando; meshes `houseWallMesh`, `houseRoofMesh`, `houseDoorMesh`, `garageMesh`, registros em `_houseRecords`. **Postes:** corpo moderno mesclado (base, haste cônica, braço, luminária), lente que acende à noite, mancha de luz aditiva no asfalto (`lampPoolMesh`), e **pool fixo de `LAMP_REAL_LIGHTS = 6` SpotLights** reatribuídos a cada 0,25 s aos postes mais próximos da câmera (o número de luzes nunca muda, então não há recompilação de shader). `static nightFactor(hour, raining)` e `updateLighting(night, viewerPos, delta)`. `_isReservedLot` (lote da loja), `treeSpots` (pontos para árvores), `getMapData()` (para o mapa). `_attachCityShader` ganhou a opção `fragmentDeclGLSL`. |
| `src/world/ForestManager.js` | **Árvores da cidade usam o GLB animado do projeto** (`assets/models/city/trees_animated.glb`), separado em 3 variantes por K-means, como InstancedMesh. O vento vem do clip `MorphBake` do GLB: os morph targets são amostrados numa tabela de uniforms e o shader mistura por instância (`aWindPhase`), porque `setMorphAt` não existe no Three 0.160. Cull por distância `CITY_TREE_DRAW_DIST = 320`. Árvores editáveis no F2 (`CityTreeEditable`). Novos: `plantCityTrees(spots)`, `_addCityTree`, `_refreshCityInstances`, `_updateCityTrees`, `_windMaterial`, `_buildMorphTable`, `_sampleMorph`; `update(delta, viewerPos, showAll)`. **Correção:** o InstancedMesh precisa de `morphTargetInfluences = new Array(n).fill(0)` e `morphTargetDictionary = {}`, senão o Three quebra em `WebGLMorphtargets.update` (`reading 'length'`). |
| `src/world/Collectibles.js` | `MEMORY_REWARD = 100`: cada memória paga $100 no `Storage`. |
| `src/main.js` | Cria `NPCSystem` (60 NPCs), `WeaponSystem`, `FPSCounter`, POIs do mapa (moto, dragão, loja, castelo em (0,-250), portal, memórias, armas). `playing()` e `canAct` bloqueiam armas/NPCs em pausa, editor, mapa aberto, loja aberta ou montado. `city.updateLighting(...)` e `fps.update(rawDelta)` no loop. `window.game` exposto em DEBUG (scene, renderer, camera, dayNight, water, city, roads, ui, npcs, weapons, minimap, forestManager, loja). |
| `src/config.js` | `CONFIG.NPC_AI = { enabled: false, endpoint: 'http://localhost:11434/api/generate', model: 'llama3.2:3b', timeoutMs: 8000 }`. |
| Dinheiro (`Storage`, HUD, loja, memórias) | Uma única fonte: `Storage.getMoney/addMoney` (`localStorage.game_money`). HUD (`#money-display`), loja, memórias e modos de jogo leem e gravam no mesmo lugar. |
| `tests/logic.test.mjs` | +10 testes (casas, prédios, postes, árvores, NPCs ×2, armas, GPS, loja, FPS). Total 41. |
| `tests/screens2.mjs` | Screenshots de validação (dia, noite, loja, GPS) em `tests/shots2/`. |

### Validação desta rodada
- `npm.cmd test`: **41/41** (inclui a asserção de `morphTargetInfluences`).
- Edge headless (SwiftShader, WebGL na CPU): jogo carrega sem exceções; estado `{"arvoresCidade":209,"npcs":60,"postes":218,"armas":6}`. 11 screenshots conferidos: centro, casas (porta no vão, telhado assentado), loja por fora e por dentro, postes à noite com mancha de luz, cidade à noite, radar com rota do GPS, mapa M com a lista de destinos.
- Ajuste feito após os screenshots: o HUD das armas cobria o dinheiro (o chip do GPS empurra o dinheiro para baixo); movido para `top: 312px`.
- FPS nos screenshots (~0–10) **não é representativo**: é renderização por software. Medir no navegador real com GPU.

### Decisões e alternativas rejeitadas
| Decisão | Rejeitado | Motivo |
|---|---|---|
| Janelas no espaço local da instância | Janelas em coordenadas do mundo | Cortavam nas quinas e caíam em cima das portas |
| 6 SpotLights reatribuídos | Uma luz por poste (218) | Custo de GPU; mudar a contagem de luzes recompila todos os shaders |
| Tabela de morph em uniforms | `InstancedMesh.setMorphAt` | Não existe no Three 0.160 |
| NPC instanciado (6 draw calls) | 60 SkinnedMesh | Custo; a interface permite trocar por GLB depois |
| Ollama local, desligado por padrão | API na nuvem | Exigiria chave/segredo no cliente |
| Sons de arma por WebAudio | Arquivos de áudio | Não havia assets; zero download |

## Rodada 5 — Fase 1: loading real, menu, modos gráficos, pausa com mapa/GPS, radar em veículos, mais NPCs, PARE

### Novos arquivos
| Arquivo | O que é |
|---|---|
| `src/ui/LoadingScreen.js` | Primeira tela com progresso **real**: embrulha `itemStart/itemEnd` do `THREE.DefaultLoadingManager` (conta a fila) e `FileLoader.prototype.load` (bytes por arquivo). % = (arquivos prontos + fração dos em andamento) / total, nunca volta. Mostra arquivo atual com MB, arquivos x/y, MB totais, dicas rotativas, botão "Continuar mesmo assim" após 45 s. Só termina se a fila ficar vazia por 0,8 s (carregamentos encadeados). **Precisa ser criada no topo do `main.js`.** |
| `src/core/GraphicsSettings.js` | Modos **Leve / Médio / Hard / Ultra / Automático**. Cada preset: `pixelRatio`, sombras (liga/desliga + `shadowSize`), `lampLights` (luzes reais dos postes), `treeDist`, `npcCount`, `npcDist`, água, `camera.far`. `gpuTier(nome)` classifica a placa (RX 7600 → Hard; RTX 4090 → Ultra; Intel UHD/SwiftShader → Leve; Iris Xe → Médio). Automático: começa pela placa e ajusta pelo FPS (média de 4 s < 30 desce; > 70 por 3 janelas sobe, até recomendado+1). Salvo em `localStorage.game_graphics`. `buildPanel(el)` monta o painel (menu e pausa). |

### Arquivos reescritos
| Arquivo | Mudança |
|---|---|
| `src/ui/MainMenu.js` + `index.html` | Menu estilo GTA: coluna à esquerda sobre a cidade desfocada; JOGAR, GRÁFICOS (mostra o modo em uso), CONTROLES, CRÉDITOS; ↑/↓ + Enter; dica por item; GPU no rodapé. Só aparece depois do loading. Título da página: "Nova Dracônia". |
| `src/ui/PauseMenu.js` | Pausa estilo GTA V montada em JS dentro de `#pause-menu`: abas **MAPA** (mapa completo com GPS: roda = zoom, arrastar = mover, clique = destino, clique em ícone = rota, botão direito = limpar, lista lateral ordenada por distância), **GRÁFICOS**, **CONTROLES**; Q/E troca aba; Esc/P abre/fecha; botões Centralizar, Menu principal, Continuar. `attach({ minimap, graphics })`. |

### Arquivos alterados
| Arquivo | Mudança |
|---|---|
| `src/ui/Minimap.js` | `getTarget()` (o `main.js` devolve moto/dragão/jogador): o radar e os mapas seguem o veículo; rumo do veículo calculado pelo deslocamento. Mapa grande virou "view" reutilizável: `attachView(canvas, side, isVisible)`, `centerView(v, zoom)`, `renderViews(dt)` (desenha também com o jogo pausado e calcula a rota na hora). Esc que fecha o mapa M chama `preventDefault()` e a pausa o ignora. |
| `src/world/NPCSystem.js` | `setActiveCount(n)`, `active`, `drawDist`: os NPCs além da distância ficam invisíveis e "pensam" 1 a cada 4 quadros; inativos não reagem nem são atingidos. O `main.js` cria `MAX_NPCS = 170` e o modo gráfico ativa 50/90/130/170. |
| `src/world/CityGenerator.js` | **Placas R-1 "PARE"** (`stopSignSpots()`, `_buildStopSigns()`, 4 InstancedMesh, textura em canvas): uma por linha de retenção, no meio-fio direito de quem chega, face para o motorista — 188 placas. **Linha de retenção de 0,45 → 0,60 m** (CTB 0,30–0,60). `setRealLampCount(n)`: luzes reais de poste ligadas pelo modo gráfico (as demais ficam `visible=false`). |
| `src/world/RoadSystem.js` | Linha de retenção das avenidas também com 0,60 m. |
| `src/world/ForestManager.js` | `cityTreeDrawDist` (instância) substitui a constante quando definido; trocar o valor reconstrói as instâncias. |
| `src/world/WeaponSystem.js` | **Correção do tiro:** o clique era comparado com `document.querySelector('canvas')`, que é o canvas do **minimapa**; nenhum clique no jogo atirava. Agora recebe `domElement: renderer.domElement`. |
| `src/ui/UIManager.js` | Não sobrescreve mais os callbacks do `DefaultLoadingManager` (são da LoadingScreen); remove a classe `nd-menu-open` ao começar o jogo. |
| `style.css` | Estilos do loading, menu, modal, painel de gráficos e pausa. `body.nd-menu-open` esconde os painéis lil-gui e o FPS durante loading/menu. |
| `tests/logic.test.mjs` | +5 testes (PARE, gráficos, NPCs/LOD, radar em veículo + mapa da pausa, loading). Total **46/46**. `tests/screens3.mjs` gera `tests/shots3/`. |

## Rodada 6 — Fase 2 (combate) + correções pedidas

### Novos arquivos
| Arquivo | O que é |
|---|---|
| `src/core/Combat.js` | `Health` (vida, colete que absorve 70%, regeneração até uma fração, onDamage/onDeath), `DamageSystem` (registro de alvos com `spheres`, `box` ou `raycast` próprio; `raycast(o, d, max, {exclude})`, `apply(hit, dano)` com tiro na cabeça ×2,5, `explode(pos, raio, dano)` com queda linear) e `HealthBars` (barrinhas DOM sobre quem levou dano por 3 s + barra de chefe do dragão). **`register` guarda o MESMO objeto** (o `exclude` compara a referência). |
| `src/player/PlayerHealth.js` | Vida 200 + colete (anel do radar estilo GTA IV), regenera até 50% após 10 s, dano de queda (>11 m/s), alvo de explosões, morte com câmera lenta + P&B + "VOCÊ MORREU", retorno ao ponto de spawn pagando $100. |
| `src/player/WeaponPose.js` | Pose de arma por IK: `solveTwoBoneIK` (Holden + giro para o polo), `rotateBoneWorld`, `setBoneWorldQuaternion`, `frameFromForward`. A classe mede a palma de cada mão na pose de repouso (funciona com qualquer rig), inclina a coluna com o olhar, leva a PALMA à empunhadura, mão esquerda ao `foregrip`, golpe de taco e arremesso procedurais. |
| `src/config/weaponPoses.js` | Pose padrão de cada arma (pegada, mãos, segurando, mirando, cotovelos, coluna). `loadWeaponPoses`/`saveWeaponPoses` (localStorage `game_weapon_poses`). |
| `src/world/WeaponModels.js` | 8 armas procedurais com convenção fixa (+Z cano, +Y cima, +X esquerda, origem na palma; `muzzle`, `foregrip`, `scope`) e carregador de GLB por manifesto (`assets/models/armas/armas.json`). |
| `src/ui/WeaponWheel.js` | Roda de armas do GTA V (8 categorias em SVG, escolha por ângulo do mouse/analógico, troca dentro da categoria por roda/Q/E). |
| `src/world/ShopKit.js` | `Batch` (junta centenas de peças em 1 malha por material com cor por vértice), materiais do kit e texturas em canvas (carvalho, veio, espelho, planos com textura). |
| `src/world/GunShop.js` | Loja de armas **ARSENAL** em `LAYOUT.gunShop` (avenida oeste): fachada escura com faixa vermelha e grades, painéis com armas expostas, balcão de vidro, munição, alvos, vendedor; catálogo `#gun-shop-ui` com compra de arma/munição. |
| `src/story/Story.js` | Roteiro "Império de Cinzas e Fogo" (5 atos de `codigo_completo.txt`): `ACTS`, `CAST`, `PLACES`, `StoryManager` (missão atual no HUD, marcador ⭐ no radar, progresso em `game_story`, HTML da aba HISTÓRIA). Missões marcadas "em produção" até existirem inimigos armados/veículos. |
| `src/ui/CharacterSelect.js` | Tela de escolha nova (cartões grandes, ←/→/Enter/Esc) e retrato renderizado do próprio modelo 3D quando falta a foto (Yasmin). |
| `tools/blender/exportar_arma.py` + `docs/ARMAS-BLENDER.md` | Pipeline Blender → jogo e guia da calibração F8. |
| `assets/models/armas/armas.json` | Manifesto dos GLB de armas (vazio até você exportar). |

### Arquivos reescritos
| Arquivo | Mudança |
|---|---|
| `src/world/WeaponSystem.js` | 8 armas (taco, pistola, revólver, submetralhadora, fuzil, espingarda, rifle de precisão, granada) em 8 categorias; compra (`buy`), `equip`, `selectSlot`; **câmera no ombro** (botão direito) com zoom e luneta; tiro sai do CANO até o ponto do centro da tela (parede no caminho bloqueia); traçantes visíveis que "voam"; dano via DamageSystem; coice; corpo a corpo; granadas com física simples (quicam) e explosão em área com tremor; **roda TAB** com câmera lenta (0,18×) e **preto e branco** (filtro CSS só no canvas); gamepad (LB segurar = roda, LT mira, RT tiro); painel **F8 Calibrar arma** (F7 também aceito; no Edge ele abre o aviso de "navegação por cursor"). Armas não ficam mais no mapa (`WEAPON_SPAWNS = []`). |
| `src/world/Shop.js` | Loja **AURA · ateliê de moda** (marca e paleta novas, sem roxo e sem tapetes): fachada de pedra, faixa preta com letras douradas, placa de bandeira com monograma, marquise, buxinhos; dentro: piso de carvalho, sanca e trilhos de luz, vitrines com manequins, ilha central com 3 manequins e pendentes, mesas de dobrados, arara de ombro em degradê, arara frontal, parede de sapatos e bolsas, provadores com cortina, espelhos, banco de veludo, plantas, caixa com balcão de carvalho/mármore e parede da marca ripada. ~10 malhas no total. Bônus único extra de $2.200 (`game_starter_bonus2`) para testar a loja de armas. |

### Arquivos alterados
| Arquivo | Mudança |
|---|---|
| `src/config.js` | **Velocidades reais**: andar 1,75 m/s, correr 4,6 m/s (antes 90/162 => ~85 e ~154 m/s medidos). Caminhada com o clipe de `garota_animada.glb`. |
| `src/player/CharacterController.js` | Velocidade reaplicada no `preStep` de cada sub-passo (não depende do FPS), `placeAt()` (nasce no chão), `faceYawOverride` (mirando, o corpo fica de frente para a câmera e anda de lado), `speedMultiplier`, passo da animação sincronizado com a velocidade. |
| `src/player/OrbitCameraRig.js` | Modo tiro: `shoulderTarget`/`aimTarget`/`scopeTarget`, deslocamento para o ombro direito, aproximação, FOV, sensibilidade menor mirando, coice, tremor, `inputLocked` (roda aberta), `facingYaw()`. |
| `src/physics/Physics.js` | Passo único do tamanho do quadro quando `delta < 1/90` (câmera lenta fluida; 120–144 Hz). |
| `src/world/NPCSystem.js` | Vida (100), `damageNPC` (fere/derruba/mata), estado `dead` (corpo fica 25 s e renasce longe da câmera), raycast devolve a parte (cabeça), `asDamageTarget()`, `kills`. |
| `src/world/Dragon.js` | Vida 1200; ao zerar **desmaia** (cai planando, fica 30 s, recupera) — não dá para montar desacordado; ferido no chão, decola. |
| `src/world/Dogs.js` / `Animals.js` | Cachorro: vida 80, desacordado 15 s. Coelhos: vida 25, morrem e renascem em 40 s; alvo de grupo. |
| `src/ui/Minimap.js` | Anel de **vida (esquerda) e colete (direita)** em volta do radar, como no GTA IV (pisca abaixo de 25%). |
| `src/ui/PauseMenu.js` | Aba **HISTÓRIA** (atos, missões com status e personagens). |
| `src/world/CityGenerator.js` | **Placa PARE corrigida**: octógono com `thetaStart = π/8` (UV sem giro, lados retos), textura com orla branca e "PARE" com fonte ajustada por `measureText`; constantes `STOP_SIGN_R/Y`. Lote do ARSENAL reservado. |
| `src/world/CityLayout.js` | `LAYOUT.gunShop`. |
| `src/main.js` | Jogador e cachorro nascem no chão (`player.placeAt` antes do cachorro); **memórias/cristais retirados**; DamageSystem com NPCs, coelhos, cachorro e dragão; PlayerHealth; ARSENAL + POI; StoryManager; CharacterSelect; câmera lenta global (`timeScale`) com câmera/HUD em tempo real. |
| `src/Input.js` | Com arma sacada, LT/RT não fazem correr (são mirar/atirar). |
| `index.html` / `style.css` | Tela de personagem nova, catálogo AURA, controles novos, estilos de roda, HUD de arma, mira, luneta, vinheta, tela de morte, barras de vida, ARSENAL e história. |
| `tests/logic.test.mjs` | +9 testes (armas, roda, IK, pose, dano, criaturas, ARSENAL, jogador, história, PARE). **55/55**. `tests/screens4.mjs` gera `tests/shots4/`. |

## Rodada 6.1 — retrato do Gustavo no mesmo padrão da Yasmin

| Arquivo | Mudança |
|---|---|
| `src/ui/CharacterSelect.js` | Os **dois** retratos agora saem do modelo 3D (antes só a Yasmin; o Gustavo usava a foto). O personagem que não está carregado no mundo é carregado numa cena de estúdio separada (luz de estúdio, camada 7, PNG transparente) e descartado depois da foto (a cópia temporária é a única exceção à Regra de Ouro). **Enquadramento pelo esqueleto** (osso da cabeça + quadril, FOV 24°), não pela caixa do modelo: com a caixa o Gustavo saía menor. Pose idle (0,9 s do clipe). Cache em `localStorage` com a chave `nd_portrait_v3:<id>:<tamanho>:<data>` do GLB (muda o arquivo ⇒ refaz o retrato; chaves antigas são apagadas). |
| `index.html` / `style.css` | Os dois `<img>` sem `src`, dentro de `.cs-portrait.loading` com o aviso "PREPARANDO RETRATO…". `assets/photos/gustavo.png` ficou só como reserva (`data-fallback`) se o 3D falhar. |
| `src/main.js` | `CharacterSelect` recebe `getCurrentId`; `preparePortraits()` roda 0,4 s depois do fim do carregamento (não atrasa a entrada no jogo). |
| `tests/screens7.mjs` | Verificação no navegador: os dois retratos gerados do 3D e, depois de recarregar, servidos do cache. |

## Rodada 7 — Fase 3 (veículos, conversas, gangues, missões 1-1/1-2) e Fase 4 (praia, casas, parceiro, celular, helicóptero)

### Novos arquivos — Fase 3
| Arquivo | O que é |
|---|---|
| `src/world/vehicles/VehicleTypes.js` | Ficha de cada tipo (sedã, hatch, SUV, esportivo, caminhão, ônibus, moto e, na Fase 4, helicóptero): medidas, desempenho, banco, mãos, pés, porta, cores, capacidade do pool, peso no trânsito. `pickVehicleType` ignora tipos com peso 0. Banco do carona (`passenger`) calculado para todos. |
| `src/world/vehicles/VehicleModels.js` | Modelos procedurais por partes (pintura, vidro, acabamento, roda, faróis, lanternas). Portas da frente dentro da pintura com o atributo `aDoor`. |
| `src/world/vehicles/VehicleRenderer.js` | Uma InstancedMesh por tipo e parte (≈6 draw calls por tipo). Portas abrem no shader (`iDoor`). |
| `src/world/vehicles/VehicleCollision.js` | `StaticObstacles` lê os corpos estáticos da física (OBB/círculo + faixa de altura, grade espacial). SAT OBB×OBB e OBB×círculo. |
| `src/world/vehicles/LaneGraph.js` / `Traffic.js` | Faixas na mão direita, cruzamentos, rotatória, vagas no meio-fio; IA de motoristas (PARE, preferência, frear para pedestres). |
| `src/world/vehicles/VehicleDynamics.js` | Direção arcade (bicicleta), aderência, freio de mão, ré só para o jogador (`reverseOk`). |
| `src/world/vehicles/SeatPose.js` | Personagem sentado por IK (volante, pedais, guidão), em cache por modelo e tipo. Reaproveitado no sofá, na roda-gigante e no banco do carona. |
| `src/world/vehicles/VehicleSystem.js` | Pool fixo, "bolha" de trânsito, estacionados, entrar (caminhada roteirizada até a porta), roubar, dirigir, sair/pular, colisão, atropelamento, dano/fogo/explosão, HUD, motor e buzina por WebAudio. |
| `src/ui/Dialogue.js` · `src/story/Conversations.js` | Legenda e 2 respostas opostas (T perto de pedestre e de gangue). |
| `src/world/Enemies.js` | Gangues nos territórios, mercenários e seguranças: linha de visão, tiro no jogador, ficam hostis se provocados, pontos vermelhos no radar. |
| `src/world/Cafe.js` · `src/story/Missions.js` | Café da Praça e missões jogáveis 1-1 (Reunião de Paz) e 1-2 (Massacre da Praça). |

### Novos arquivos — Fase 4
| Arquivo | O que é |
|---|---|
| `src/core/Interact.js` | `Interact` (ações de contexto do E com dica na tela; o veículo ganha se a porta dele estiver mais perto), `Fader` (tela preta de transição), `LightRig` (2 PointLights criadas uma vez; casa e interiores pedem a cada quadro, sem recompilar shaders). |
| `src/core/SaveGame.js` | `game_save` (carro da garagem, sono), `game_settings` (renascer em casa/praça, toque, tema, papel de parede, vibrar), `game_phone`, `game_photos` (até 8), `game_outfits`. |
| `src/world/Beach.js` | Praia da orla sul: calçadão de ondas, 26 coqueiros com folhas animadas, 3 quiosques, 4 postos de salva-vidas com rampa, vôlei com bola, 42 guarda-sóis, cadeiras, cangas, castelinhos, píer com barraca e pescadores, **roda-gigante** com 16 cabines e luzes em sequência à noite (E, $5, uma volta), barcos, jet ski, boias, gaivotas, som das ondas, 34 banhistas (fogem de tiros e podem ser atingidos), base Salva-Mar e heliponto. 10 malhas, 1.699 peças, ~0,2 ms por quadro. |
| `src/world/PlayerHouse.js` | Casa do jogador (nº 27, bairro oeste) construída no lote (2 casas geradas escondidas). Sala, cozinha/jantar, corredor, quarto, banheiro, lavanderia, garagem, jardim, deck, churrasqueira, piscina. 6 portas automáticas, portas de correr, portão de enrolar, sofá + TV (5 canais em canvas), cama (dorme, passa o tempo, enche a vida, salva), geladeira, guarda-roupa, chuveiro, 7 quadros pintados em canvas, câmera que não atravessa parede, luz interna. 9 malhas, 783 peças, 96 corpos. |
| `src/world/Interiors.js` | Interior único das casas dos moradores (308 casas), longe do mapa, redecorado por casa; a porta da fachada gira, a tela escurece e o jogador entra; morador reage (dia, noite, armado, casa vazia); E na porta de dentro volta para a calçada. Âncora na porta para o trânsito, pedestres, gangues e radar. |
| `src/world/Garages.js` | Garagens dos moradores (150) abrem e fecham: caixa maciça some, casca oca com bancada/prateleiras entra, portão enrola. 3 cascas reaproveitadas; vizinhos abrem sozinhos. |
| `src/world/Companion.js` | O(a) parceiro(a) (o outro personagem): rotina por hora em casa pelo grafo da casa, segue o jogador pelo caminho dele, vai de carona (porta do carona, pose por IK) e desce junto, senta no sofá/deita na cama ao lado do jogador, espera na porta dos interiores. |
| `src/ui/Phone.js` | Celular estilo GTA IV (N): Contatos, Mensagens, Câmera, Galeria, GPS, Agenda, Ajustes, Ajuda. |
| `src/world/vehicles/HeliDynamics.js` | Voo do helicóptero: rotor leva ~3 s, segura a altitude sozinho, tração, deslize lateral, freio no ar, nariz segue a câmera, pouso suave perto do chão. |

### Arquivos alterados — Fase 4
| Arquivo | Mudança |
|---|---|
| `src/world/CityGenerator.js` | `put()` devolve o registro com `rec.world`; `_houseRecords` guarda `id`, `doorRec`, `garageRec`, `garageDoorRec`, `wallColor`; novos `refreshInstanceRecord(rec)` (reescreve 1 instância e o corpo dela) e `setEditableHidden(id)`; areia da orla sul no shader do chão (cache `city_ground_v7_praia`). |
| `src/world/Humanoid.js` | Pose `'lie'` (deitado de barriga para cima, para os banhistas). |
| `src/world/vehicles/VehicleTypes.js` · `VehicleModels.js` · `VehicleRenderer.js` | Tipo `heli` (peso 0), `buildHeli` (cabine com bolha, cauda, deriva, esquis) e rotores (eixo, giro e escala por "roda"). |
| `src/world/vehicles/VehicleSystem.js` | Helicóptero (controles, voo, pouso em telhado `_heliGround`, HUD com altitude, som de rotor, salto no ar), `focusOverride`, `onExit`, `passengerWorld`, vagas de garagem ignoram lotes `reserved`, helicóptero/carro do jogador ficam no mapa (`keep`). **Correção:** chegando pelo lado do carona, o personagem ia e voltava entre a quina e a porta até a entrada ser cancelada (8 s); agora segue uma rota fixa (quina do lado dele → quina do lado da porta → porta). |
| `src/Input.js` | `captureArrows`: com o celular aberto as setas e o D-pad não andam. |
| `src/player/OrbitCameraRig.js` | Gancho `capDistance(target, dir, dist)` (câmera não atravessa paredes dentro de casa). |
| `src/ui/UIManager.js` | E e botão X chamam `contextUse()` antes dos veículos. |
| `src/main.js` | Liga tudo: praia (+ alvo de dano), casa, interiores, garagens, parceiro (também freia o trânsito), celular, `Interact`, `LightRig`, `Fader`, helicóptero no heliponto e carro do jogador na garagem (renascem), POIs 🏠 🏖️ 🎡 🚁 ❤️ 🚗, renascer em casa, âncora dos interiores, filtro de árvores no lote da casa. |
| `index.html` · `style.css` | Controles novos; estilos do celular, da dica de ação e da tela preta. |
| `tests/logic.test.mjs` | +9 testes da Fase 4 (praia, casa, interiores, garagens, helicóptero, parceiro, celular, entrada pelo lado do carona, ligação no main.js); o teste de instancing passou a contar 6 partes por tipo. **73/73**. `tests/screens9.mjs` gera `tests/shots9/` e `tests/screens10.mjs` (carona) gera `tests/shots10/`. |

### Decisões e alternativas rejeitadas
| Decisão | Rejeitado | Motivo |
|---|---|---|
| Interior dos moradores longe do mapa, com teleporte e tela preta | Interior embaixo da casa; casas geradas ocas | O piso/heightfield empurra corpos para cima; o shader das fachadas desenha janelas que não batem com um interior |
| Casa do jogador real, no lote, vista pelas janelas | Teleporte também para a casa do jogador | A casa principal merecia entrar/sair sem corte, de carro na garagem |
| Garagens trocam a caixa maciça por uma casca oca (pool de 3) | Uma casca por casa | 150 garagens × malhas + corpos sempre na cena |
| Helicóptero dentro do `VehicleSystem` (tipo `heli`) | Sistema separado | Reaproveita entrar/sair, HUD, dano, colisão, radar e o banco do carona |
| Luz interna com 2 PointLights fixas (`LightRig`) | Luzes por cômodo | Mudar a quantidade de luzes recompila todos os shaders |
| Parceiro(a) sem física, seguindo o caminho do jogador | Corpo cannon próprio | O caminho do jogador já é livre; física travava em portas e degraus a FPS baixo |

## Rodada 8 — controle, velocidade, queda livre, parceiro(a) ao lado, celular na mão, crime nas lojas, polícia e safe house

### Novos arquivos
| Arquivo | O que é |
|---|---|
| `src/player/Freefall.js` | Queda livre de verdade. Entra sozinha quando o jogador cai mais de 1,8 m (raio da física para achar o piso, ignorando o próprio corpo) ou na hora do salto do helicóptero (`forceFreefall`). No ar: sem o `linearDamping` 0,9 (que segurava a queda em ~4 m/s), arrasto do ar (terminal ~55 m/s), sem reaplicar a caminhada, deriva leve com o analógico. Pose procedural por cima da animação: abanando os braços em quedas curtas, **paraquedista** (corpo deitado 78°, braços abertos com antebraços para cima, pernas abertas e joelhos dobrados) nas longas. Pouso: varredura do quadro anterior até agora (não atravessa piso/telhado a 30–55 m/s), amortecimento de volta e animação de queda se o impacto passar de 7 m/s. `applyFallPose`/`tiltBody`/`airDrag` também servem ao parceiro(a). |
| `src/player/PhoneProp.js` | O personagem pega o celular: celular 3D na raiz da cena, IK de 2 ossos leva a mão direita para a frente do peito, palma para o rosto, cabeça abaixa, tela virada para os olhos. A tela é um `CanvasTexture` desenhado por `Phone.drawScreen` (redesenha quando `phone.version` muda). Só a pé. |
| `src/world/ShopCrime.js` | Assalto e morte dos atendentes da AURA e do ARSENAL: mirar de perto rende (mãos ao alto) e em ~3 s entrega o caixa ($400–900 na AURA, $600–1200 no ARSENAL, 2★); atirar fere e mata (cai atrás do balcão com poça de sangue, 3★, a loja para de vender); tiro na **caixa registradora** abre e solta as notas ($80–250, 1★); E no balcão com o atendente rendido/morto pega o dinheiro. Tudo volta depois de 60 s com o jogador a mais de 120 m. |
| `src/world/Police.js` | Polícia: 2 delegacias (Central e Norte, lotes reservados em `LAYOUT.police`, prédio de 2 andares com letreiro "POLÍCIA", marquise, bandeiras, carceragem gradeada, física sólida, 2 viaturas paradas na frente que voltam se forem levadas), **2 patrulhas** circulando no trânsito, estrelas de 0 a 5 (HUD `#wanted`), crimes lidos dos outros sistemas, viaturas que aparecem fora da vista e vêm pelas ruas com rota até o jogador (sirene: ignoram o PARE), param e os policiais descem; de carro elas colam e tentam fechar. 1★ vêm prender, 2★ atiram se o jogador estiver armado ou de carro, 3★+ atiram sempre. Encostar no jogador parado/andando (ou no carro parado) = **PRESO!** (câmera lenta, preto e branco). Despistar: longe das unidades por 9 + 3×estrelas s (depois dos 12 s da denúncia). Preso ou morto com estrelas: sai da delegacia mais perto com **70% do dinheiro e 90% da munição**. Safe house: escondido no lote da Casa de Gustavo e Yasmin por 3 s, a polícia desiste. Sirene por WebAudio. Missão rodando: sem polícia. |

### Arquivos alterados
| Arquivo | Mudança |
|---|---|
| `src/ui/UIManager.js` | Analógico direito para cima agora olha para cima (`pitch + camY`), a pé, mirando e nos veículos; mexer o analógico segura o realinhamento automático da câmera do carro. |
| `src/Input.js` | `getDriveInput()`: RT acelera, LT freia/ré (pressão), analógico esquerdo e D-pad ←/→ só viram, A ou clique no analógico = turbo; teclado W/S/A/D/Shift; touch pelo joystick. |
| `src/world/Motorcycle.js` · `src/world/vehicles/VehicleSystem.js` | Moto e carros usam `getDriveInput()` (o eixo Y do analógico não acelera mais). VehicleSystem: `pl.forceFreefall` no salto do helicóptero, ganchos `onVehicleHit` e `onPoliceEject`, contador `peopleHit`, `v.police/siren/patrol/stationCar` zerados no spawn, `renderer.time` para o giroflex, viatura não "foge" quando leva tiro. |
| `src/world/vehicles/HeliDynamics.js` | Sem piloto no ar o rotor perde a sustentação em ~1 s (`spoolDownAir`) e o helicóptero despenca. |
| `src/config.js` · `src/player/CharacterController.js` | Andar 1,75 → **2,6 m/s**, correr 4,6 → **7,0 m/s** (passo da animação até 1,9×). Controlador passa pela queda livre antes de andar; atordoado mantém a gravidade (não fica parado no ar); só batida contra o **chão** (normal vertical, > 7 m/s) derruba — antes qualquer parede a mais de 2 m/s derrubava. |
| `src/player/PlayerHealth.js` · `src/core/Combat.js` | Dano de queda pela velocidade do impacto: a partir de 9 m/s, 21 de vida por m/s (~5 m arranha, ~10 m tira metade, ~17 m mata); colete não absorve (`ignoreArmor`). Renascer aceita `{ noFee, message }` e a mensagem devolvida por `onRespawn` (cadeia). |
| `src/world/Companion.js` | Começa o jogo **ao lado do jogador, seguindo** (`startWithPlayer`), com aviso. Mais rápido (7,6 / 2,9 / 2,4 m/s). Salta junto do helicóptero (estado `fall` com a pose de paraquedista); de alto fica desacordado(a) (`ko`) e a ambulância leva para casa; de baixo só tropeça (`stumble`). Não "anda no ar" atrás do jogador que está caindo. |
| `src/world/Dogs.js` | Cachorro mais rápido (2,8 / 7,6 m/s) para acompanhar. |
| `src/world/Enemies.js` | Time `policia` (farda azul-marinho, pistola sempre à mostra), modo `approach` (ir até um ponto sem atirar), gancho `onHurt`, policiais em azul no radar, pool de 28. |
| `src/world/vehicles/VehicleTypes.js` · `VehicleModels.js` · `VehicleRenderer.js` | Tipo `policia` (sedã preparado, peso 0). Faixas pretas com **"POLÍCIA"** em letras de caixinhas nas laterais (partes fixas da lataria), "190" atrás, teto preto, barra de luz, para-choque de impulsão, antena; giroflex = 1 malha com 2 instâncias por viatura (vermelho/azul alternados). 7 malhas no tipo, 54 no total (limite do teste de instancing). |
| `src/world/vehicles/Traffic.js` | Viatura com `ai.target`: em cada cruzamento escolhe a saída que mais aproxima do alvo; `ai.emergency`: não para no PARE/rotatória e anda 45% mais rápido (mas freia para quem está na frente). |
| `src/world/NPCSystem.js` | `playerKills`: mortes causadas pelo jogador (tiro, atropelo, explosão) — base do crime. |
| `src/world/WeaponSystem.js` | `ammoTotals()` e `scaleAmmo(k)` (fica com k da munição de cada arma). |
| `src/world/Shop.js` · `src/world/GunShop.js` | `blocked`: com o atendente rendido/morto o balcão não abre e ninguém dá boas-vindas. |
| `src/world/CityLayout.js` · `src/world/CityGenerator.js` · `src/ui/Minimap.js` | `LAYOUT.police` (2 lotes reservados no centro, sem prédio gerado; o resto da cidade não muda), pegada azul no radar. |
| `src/world/PlayerHouse.js` | Placa da família na frente: **"Casa de Gustavo & Yasmin · Nº 27"**. |
| `src/ui/Phone.js` | `drawScreen(ctx, W, H)` (tela inteira em canvas: tema, papel de parede, status, título, grade, listas, mensagens, ligação, câmera, galeria, agenda, ajuda), `version`. |
| `src/main.js` | Liga polícia (antes do radar: as delegacias entram no mapa), lojas, celular na mão, queda livre (`player.fall.groundAt`), parceiro(a) ao lado, safe house (`police.isSafe = house.inLot`), cadeia no renascer, `police.timeScale`, bloqueios (`inFreefall`, `busted`), POIs 🚓, pontos azuis no radar, nome "Casa de Gustavo e Yasmin" no radar e no GPS do celular. |
| `index.html` · `style.css` | Controles novos (RT/LT, câmera, polícia, lojas, safe house); estrelas `#wanted` e "PRESO!" `#busted`. |
| `tests/logic.test.mjs` | +7 testes (controle, queda livre, helicóptero/parceiro, celular na mão, lojas, polícia, main.js); velocidades do jogador com novos limites. **80/80**. `tests/screens11.mjs` gera `tests/shots11/`. |

### Decisões e alternativas rejeitadas
| Decisão | Rejeitado | Motivo |
|---|---|---|
| Queda livre num módulo próprio (`Freefall`) chamado pelo controlador | Só baixar o `linearDamping` | O amortecimento é o que deixa o andar firme; no ar ele precisa sair e a caminhada também |
| Pose de queda procedural (direções dos ossos no espaço do corpo) | Animação Mixamo de paraquedista | Não há o arquivo; a procedural serve aos dois personagens e ao parceiro(a) |
| Celular 3D na raiz da cena, copiando a mão por IK | Prender o celular no osso da mão | `add` num osso tira o objeto de outro pai (Regra de Ouro) |
| Letras "POLÍCIA" em caixinhas no acabamento | Decalque com textura | As malhas dos veículos não têm UV (Bag só guarda posição/normal/cor) e seria +1 malha por tipo |
| Policiais = time do `Enemies` | Sistema de pedestres próprio | Reaproveita mira, linha de visão, tiro, dano, radar e corpos instanciados |
| Viaturas pelas faixas (rota gulosa) e direto só no fim | Ir sempre em linha reta | Em linha reta elas batiam nos quarteirões |

## Rodada 9 — tela preta no boot, restaurantes de comida e delivery com motoboy

### Tela preta em http://localhost:8000/
- Causa: o código estava certo (sintaxe dos 80 arquivos OK; o jogo abriu até o menu num Edge com perfil limpo, tanto pelo servidor de teste quanto pelo `python -m http.server` da porta 8000, que entregava os 82 arquivos idênticos aos do disco). O `http.server` não manda `Cache-Control`, então o navegador reaproveita módulos `.js` antigos do cache e mistura com os novos (ex.: um `PlayerHealth.js` velho sem `export fallDamage`); o grafo de módulos falha e nada aparece.
- `servidor.py` (novo, na raiz): mesmo servidor, com `Cache-Control: no-store`. Uso: `python servidor.py` e abrir http://localhost:8000/ (Ctrl+F5 na primeira vez).
- `index.html`: aviso "O jogo não iniciou" se em 15 s o `main.js` não rodar, com os erros capturados e o que fazer (Ctrl+F5, `servidor.py`, internet para o CDN). `main.js` marca `window.__ndBooted` e remove o aviso se ele aparecer por lentidão.
- `tests/bootcheck.mjs`: abre o jogo num Edge headless com perfil novo e registra exceções, erros de console e HTTP ≥ 400. `tests/tools/cmp8000.mjs` compara o que a porta 8000 entrega com o disco.

### Novos arquivos
| Arquivo | O que é |
|---|---|
| `src/world/FoodDelivery.js` | 6 restaurantes, um por comida: Pizzaria do Dragão (pizza de calabresa), Burger Brasa (X-Bacon), Sushi Sakura (combinado), Açaí da Orla (açaí 500 ml), Pastelaria Feira Livre (pastel + caldo de cana), Churrascaria Fogo Gaúcho (espeto misto). Lotes reservados `LAYOUT.food`; prédio de 16×11 m com vitrine, porta, balcão de atendimento, toldo listrado, mesinhas com guarda-sol, jardim nos fundos, letreiro e cardápio em canvas e a comida gigante em 3D no telhado. Tudo dos 6 numa única `Batch` (uma malha por material) + 2 placas por restaurante. Física sólida, pegada laranja no radar. **Balcão (E):** come na hora. **Delivery:** paga no app (comida + $5); o restaurante prepara (6–14 s); um motoboy (camisa na cor do restaurante, bag térmica vermelha nas costas) sai da vaga em frente ao restaurante numa moto do pool, entra na faixa da rua, vai pelas ruas com rota até você e, a menos de 30 m, segue direto até a sua posição exata (atualizada a cada quadro). Para a ~2,4 m, buzina e espera até 2 min; E perto da moto pega o pedido (vida). Num carro/moto parado ao lado: entrega pela janela. Se a moto não consegue chegar (você dentro de um lote fechado), ela para no ponto mais perto da rua e avisa a distância. Depois volta para o trânsito e some longe da câmera. Moto destruída = reembolso; roubar a moto do motoboy = o lanche vem junto; morrer/ser preso(a) = pedido cancelado. Cancelar só enquanto prepara (reembolso total). Um pedido por vez. |
| `servidor.py` | Servidor local sem cache (ver acima). |

### Arquivos alterados
| Arquivo | Mudança |
|---|---|
| `src/world/CityLayout.js` | `LAYOUT.food`: 6 lotes no centro, fachada virada para a rua mais próxima (`ry`). |
| `src/world/CityGenerator.js` | `_isReservedLot` inclui os restaurantes (sem torre gerada em cima). Cada lote tem semente própria, então os outros prédios e as árvores não mudam. |
| `src/ui/Phone.js` | App **🛵 Delivery** (9º app): lista de restaurantes com comida e preço, tela do restaurante (Pedir / GPS até o balcão), status ao vivo do pedido (preparando, saindo, a caminho com distância e tempo, chegou, entregue) e cancelar. Desenhado no celular do canto e na tela 3D da mão (`drawScreen`). Linha nova na Ajuda. |
| `src/ui/Minimap.js` | Cor `restaurante` no mapa. |
| `src/main.js` | Cria o `FoodDelivery` depois da polícia; POIs dos 6 restaurantes e do 🛵 motoboy; GPS; provedor do E; `update` com a posição do jogador (num interior: a porta). O contato "Pizzaria do Dragão" agora faz um pedido real (o timer falso de 12 s saiu) e diz o status. |
| `index.html` | Linha de controles da comida/delivery; aviso de boot. |
| `tests/logic.test.mjs` | +3 testes (restaurantes/balcão/app/motoboy até você e volta; seguir o jogador, reembolso, roubo, cancelamento por morte; celular + main.js). **84/84**. `tests/probe_r9.mjs` (lotes), `tests/probe_r9b.mjs` (6/6 entregas), `tests/screens13.mjs` (navegador) em `tests/shots13/`. |

### Decisões e alternativas rejeitadas
| Decisão | Rejeitado | Motivo |
|---|---|---|
| Motoboy numa moto do pool do `VehicleSystem` (pega uma do trânsito fora da vista se faltar) | Criar uma moto própria | Reaproveita física, colisão, piloto visível e pose de pilotar; Regra de Ouro |
| Rota pelas faixas e direto só nos últimos 30 m | Linha reta desde o restaurante | Em linha reta a moto batia nos quarteirões (mesmo motivo das viaturas) |
| Motoboy entrega montado na moto (E perto dela) | Descer e andar até você | Os pilotos são instâncias de multidão sem caminhada própria; descer exigiria outro sistema de pedestres |
| Pagamento na hora do pedido | Pagar na entrega | É como nos apps reais e permite o reembolso automático em acidente |

## Rodada 10 — celular, controle Xbox, roda-gigante, delegacia, polícia, dragão, sofá/cama, parceiro(a) combatente e garupa

| Arquivo | Mudança |
|---|---|
| `src/ui/Phone.js`, `style.css`, `index.html` | O "📱 3" era um aviso sem clique (`pointer-events: none`), desenhado em cima do botão Comemorar: clicar nele acionava o Comemorar. Virou o botão **📱 Celular (N)** no painel de ações, com o número de mensagens novas. Removido o `<div id="actions-panel">` duplicado depois do `</html>`. |
| `src/Input.js`, `src/ui/UIManager.js`, `MainMenu.js`, `PauseMenu.js`, `NPCSystem.js`, `Enemies.js`, `main.js` | Controle Xbox completo: Menu = pausa (LB/RB ou D-pad trocam a aba, B continua); menu principal e escolha de personagem; clique do RS = mapa; a pé o D-pad virou atalho (↑ comemorar, ↓ dançar, ← mapa, → conversar) e o analógico anda; X começa missão; Twister: Y segurado buzina, D-pad ↑ farol; ARSENAL navegável; celular aberto: A não corre. `tryTalk()` nos dois sistemas de conversa. Documento novo **`docs/CONTROLES.md`**. |
| `src/world/Beach.js` | Cabine da roda-gigante era um bloco maciço (o personagem ficava dentro e só as pernas saíam por baixo). Agora: piso, muretas, colunas, teto e banco; pose sentada no banco (`RIDE_SPEC`). |
| `src/player/CharacterController.js`, `src/player/PlayerHealth.js` | Morte nas portas da delegacia: o "impulso de rampa" valia para qualquer contato inclinado (quina de parede, coluna), o personagem subia a parede e o dano de queda era calculado só pela velocidade de um quadro. Agora a rampa só conta com o contato sob os pés, e o dano de queda é limitado pela altura que ele realmente caiu (`v ≤ √(2·g·h)`). Um tranco da física sem queda não machuca. |
| `src/world/PlayerHouse.js` | Sofá: quadril a 0,66 m (almofada 0,54; antes 0,50 e afundava). Cama: deitado a 0,82 m (edredom 0,645; antes 0,72). Vale para o(a) parceiro(a). `pushOutOfLot()`. |
| `src/world/Police.js`, `VehicleSystem.js` | **Tolerância**: bater numa viatura (`onPlayerBump`, carro ou Twister) ou ficar parado na frente dela (`onHonkAtPlayer`, quando a viatura buzina) = aviso com giroflex, "whoop" da sirene e fala do policial. 3 avisos em 45 s = 1★ (vêm prender). Batida forte (≥ 9 m/s) conta 2, muito forte (≥ 15 m/s) dá a estrela na hora; já procurado(a) esquenta o nível. O policial não desce mais "xingando" como um civil. |
| `src/core/Separation.js` (novo), `main.js` | Ninguém atravessa ninguém: o dragão é empurrado para fora do lote da casa e de prédios/muros; o cachorro e o(a) parceiro(a) ficam fora das paredes e não entram no corpo do jogador (o cachorro preso do outro lado da parede alcança você). |
| `src/world/Companion.js`, `Enemies.js`, `Combat.js`, `WeaponSystem.js`, `main.js` | Parceiro(a) com **vida própria** (200, regenera até 60%), **pistola** (sem re-parentar: segue a mão por IK) e **combate**: com inimigos hostis a até 32 m (gangue, mercenário, policial atirando) fica do seu lado, mira e atira; se você se afasta mais de 14 m, corre atrás. Os inimigos atiram nele(a) quando ele(a) está bem mais perto que você. Seus tiros não o(a) acertam (`exclude` aceita lista). Vida zerada: cai, vai ao hospital ~10 s e volta para casa com a vida cheia. **Garupa** da moto Twister e do dragão (além de carro, ônibus, motos do trânsito e helicóptero). |
| `src/main.js` | Saldo de **$100.000** uma vez por navegador (`game_bonus_100k`). Agenda do celular mostra a vida do(a) parceiro(a). |
| `tests/logic.test.mjs` | +6 testes (polícia/tolerância, parceiro(a) combate e hospital, garupa, separação, sofá/cama/roda, controle/celular/documento/$100 mil) e o teste de queda cobre o tranco sem queda. **90/90**. `tests/screens14.mjs` (navegador) em `tests/shots14/`. |

## Rodada 10.1 — garupa colada no piloto
- `src/world/Companion.js`: a garupa (moto Twister e dragão) usava pontos fixos e ficava ~0,5 m atrás e ~0,3 m acima do quadril do piloto, solta sobre a roda traseira. Agora `_pillionSpec()` mede o osso do quadril do jogador no referencial da moto/dragão e põe o quadril do(a) parceiro(a) 0,30 m atrás (dragão 0,34) na mesma altura, mãos na cintura do piloto e pés nas pedaleiras de trás. Ajuste fino em `PILLION`. Teste novo: **91/91**.

## Rodada 11 — parceiro(a) pelo caminho mais curto, corpo fora das paredes, ARSENAL revida, documento do executável

| Arquivo | Mudança |
|---|---|
| `src/world/Companion.js`, `src/core/Separation.js` | O(a) parceiro(a) repetia todos os passos do jogador (as "migalhas"). Agora, a cada 0,3 s: caminho reto livre até o jogador (`segmentClear` contra os obstáculos fixos) = vai reto e descarta o trajeto; senão pula para a migalha mais adiante que dá para ver dali. Só segue o trajeto onde há parede/prédio no meio. |
| `src/main.js`, `src/core/Separation.js`, `VehicleCollision.js`, `VehicleSystem.js`, `PlayerHouse.js` | O corpo do jogador afundava nas paredes finas (0,3 m) das lojas. Depois de cada passo da física o círculo do corpo é empurrado para fora dos obstáculos fixos (os mesmos dos carros), tirando só a velocidade contra a parede (desliza ao longo dela). Rampas inclinadas (`tilted`) e degraus baixos não contam; portas automáticas da casa (`isDoor`) ficam fora da grade (abrem/fecham sem refazê-la). |
| `src/world/ShopCrime.js`, `main.js` | `armed: true` na ARSENAL (`ARMED_CLERK`): mirar ou atirar no dono = ele não se rende, saca a espingarda (modelo criado no boot), vira para você e atira (24 de dano, ~1 tiro/s, até 18 m); 2 estrelas; a loja não vende mais para você. Acalma 6 s depois de você estar a mais de 28 m. Vida 160. Matar ainda funciona (3 estrelas, caixa pelo E). |
| `docs/EXECUTAVEL.md` | Estado atual atualizado; nova seção 0.1 "fora do navegador dá para ter muito mais coisas?" (o que o Electron destrava e o que não muda); seção 8.1 IA local embutida (llama.cpp) para os personagens; esforço de Rapier em Worker e WebGPU. |
| `tests/logic.test.mjs` | +3 testes. **94/94**. |

## Rodada 12 — roda-gigante a dois, cachorro espera, velocímetro da Honda, zoom da luneta

| Arquivo | Mudança |
|---|---|
| `src/world/Beach.js`, `src/world/Companion.js` | Dois no mesmo banco: `rideSpec(dx)` e `rideFrame()`; o jogador senta à esquerda (−0,36 m) e o(a) parceiro(a) (estado novo `ferris`) à direita, na mesma cabine; desce no píer do seu lado. Antes ele(a) seguia as migalhas no ar. |
| `src/world/Dogs.js`, `main.js` | `dogs.hold`: em qualquer veículo, moto, roda-gigante, sofá/cama, queda livre ou cena de missão o cachorro espera parado no chão (antes acompanhava a altura do jogador e "voava"). Se estava no ar, desce; ao voltar a pé longe (> 70 m), aparece do seu lado. |
| `src/world/vehicles/VehicleSystem.js`, `style.css` | Velocímetro também na Honda Twister 300 (moto do jogador, fora do pool): km/h, "TURBO"/"RÉ" e barra verde→vermelha da velocidade máxima com turbo. POI renomeado para "Honda Twister 300". |
| `src/world/WeaponSystem.js`, `OrbitCameraRig.js`, `UIManager.js`, `style.css` | Luneta em fases como no GTA V (`SCOPE_ZOOM`: 2x, 4x, 7x, 12x): rodinha do mouse ou D-pad ↑/↓ mirando; transição suave, clique sonoro, rótulo do nível; a sensibilidade (mouse **e** controle) cai com o zoom. Com a luneta aberta o D-pad não dispara os atalhos de comemorar/dançar/mapa. |
| `tests/logic.test.mjs` | +3 testes. **97/97**. |

## Rodada 13 — todas as animações testadas e configuradas na Yasmin

Inventário testado no esqueleto da Yasmin (`garota.glb`, 54 ossos Mixamo) com `tests/probe_anim.mjs` (relatório em `tests/probe_anim.txt` e `tests/probe_anim2.txt`). Para cada arquivo: abre, redireciona para os ossos dela e mede a pose em 5 instantes (tronco em pé? cabeça acima dos pés?).

| Arquivo | Resultado | Uso no jogo |
|---|---|---|
| `animacoes/locomocao/anim_dwarf.glb` | OK (GLB, precisa da correção de 90° do quadril) | `idle` |
| `models/personagens/garota_animada.glb` | OK (GLB, correção) | `walk` |
| `animacoes/locomocao/anim_run.glb` | OK (GLB, correção) | `run` |
| `animacoes/locomocao/anim_falling.glb` | OK (termina deitada, de propósito) | `falling` (queda, morte) |
| `animacoes/locomocao/stairs` (FBX sem extensão) | OK depois da conversão de escala (estava em cm, quadril ×92) e sem a subida acumulada | `stairs` (rampas/degraus). Antes apontava para `anim_dwarf2.glb`, que é a corrida |
| `Animações FBX/Jump (correndo).fbx` | OK (FBX, **sem** correção) | `jump` (novo: Espaço / B) |
| `animacoes/interacoes/anim_victory.glb` · `anim_excited.glb` | OK | Comemorar (alternam) |
| `animacoes/interacoes/anim_macarena.glb` · `anim_hiphop.glb` | OK | Dançar (alternam) |
| `Animações FBX/Jab Cross.fbx` · `Mma Kick.fbx` · `Boxing Punch Combo.fbx` · `Inside Crescent Kick.fbx` | OK (FBX, sem correção) | briga sem arma (novo): soco → chute → combo → chute giratório |
| `Animações FBX/Kiss.fbx` | OK | beijo no(a) parceiro(a) (novo, os dois tocam) |
| `animacoes/interacoes/montada_dragon.fbx` | OK (FBX, sem correção) | já usado pelo dragão |
| `Animações FBX/GLB/*.glb` e `animacoes/combate/anim_boxing.glb` (mesmo arquivo) | **Quebrados**: tronco em pé mas pernas viradas para cima | não usados; os FBX originais servem |
| `anim_dwarf2.glb`, `anim_dwarf4.glb`, `anim_excite2.glb` | OK, mas são pacotes com cópias dos clipes acima (7–10 clipes) | não usados |
| `Dwarf Idle.fbx`, `Excited.fbx`, `Victory.fbx`, `Macarena Dance.fbx`, `Hip Hop Dancing.fbx`, `Run Forward.fbx`, `Falling Down.fbx` | OK | reserva (iguais aos GLB em uso) |

| Arquivo | Mudança |
|---|---|
| `src/player/CharacterAnimator.js` | `loadAnimationClips`/`parseAnimationClips`: abre GLB **e FBX** (decide pelo cabeçalho, então o "stairs" sem extensão funciona). `_needsHipFix`: a correção de 90° do quadril agora é decidida clipe a clipe (GLB do Blender precisam; FBX do Mixamo não — antes a correção deitava todos os FBX). Quadril em cm convertido para a escala dela e sem "andar sozinho" (tira o deslocamento acumulado). `celebrate` alterna Victory/Excited. |
| `src/config.js` | `ANIMATIONS` corrigido (`stairs` real, `jump` não é mais a queda) e `EXTRA_ANIMATIONS` com pulo, comemorações, danças, golpes e beijo. |
| `src/player/CharacterController.js` | Carrega tudo em paralelo. `playOneShot(nome, { lockS })` (andar não corta o golpe/pulo/beijo no meio). `jump()` novo (só no chão, ~1,1 m); o pulo antigo duplicado saiu. |
| `src/player/Melee.js` (novo), `WeaponSystem.js`, `main.js` | Briga sem arma com dano no meio do golpe (leque de raios na frente do corpo; pega pedestres, gangues, policiais; a polícia vê como agressão). Clique rápido ou F; RB/B no controle sem arma = golpe/pulo. |
| `src/world/Companion.js` | "Dar um beijo em ..." (E perto): ficam de frente a ~0,5 m e os dois tocam Kiss. O(a) parceiro(a) recebe todas as animações novas também. |
| `tests/logic.test.mjs` | +2 testes (um abre os 15 arquivos de verdade no esqueleto da Yasmin). **99/99**. |

## Rodada 14 — história inteira jogável (1-3 a 5-1) e roteiro revisado

| Arquivo | Mudança |
|---|---|
| `src/story/Campaign.js` (novo) | Motor de missões por etapas (`say`, `goto`, `fight`, `pay`, `car`, `race`, `wanted`, `survive`) que usa as gangues, chefes, polícia, veículos e dia/noite que já existiam. `CAMPAIGN` tem o roteiro de 1-3 a 5-1. Morrer, ser preso(a), sair do carro no racha, estourar o tempo ou abandonar a briga (> 260 m) = MISSÃO FRACASSADA; volte ao ⭐ e aperte E. Os pontos de luta grudam na rua mais perto (`snap`) para ninguém nascer dentro de prédio. |
| `src/story/Story.js` | Roteiro revisado: textos novos, sem "em produção" (`requires` removido). Cais saiu do mar (z 395) para a praia (-120, 362); lugar novo `casa` (porta da casa nº 27). 3-1 virou "Neblina no Cais" (não existe nado no jogo); 5-1 "Reis da Capital" volta ao café. O ⭐ fica no início real da missão (`story.startPos`) e some o "pressione E" com missão em andamento (`story.isBusy`). |
| `src/main.js` | Cria a `Campaign`, liga o ⭐, o E/botão X (`missions.tryStart` tenta o Ato I e depois a campanha), o `update` no loop e a falha na morte. `window.game.campaign` no modo debug. |
| `tests/logic.test.mjs` | +4 testes (roteiro completo, 1-3 do início ao fim com chefe e polícia, racha/compra do carro/fracassos, ligação no main.js). **103/103**. |

Missões: 1-3 A Vingança (mansão, Dom Valério, despistar 2★, à noite) · 2-1 Um Lugar para Nós (casa) · 2-2 Carro Novo (paga $8.000, ganha o Esportivo Faísca) · 2-3 Racha na Orla (6 pontos em 50 s) · 2-4 Cicatriz (galpão, Hector) · 3-1 Neblina no Cais (sentinelas, à noite) · 3-2 Fogo no Píer (2 ondas + Capitã Serena) · 4-1 Estado de Sítio (3★ até a Escada) · 4-2 A Subida (2 barreiras) · 4-3 O Despertar (General Kael, 900 de vida) · 5-1 Reis da Capital (café).

### Rodada 14.1 — o que faltava (posições, castelo, racha)

Sonda `tests/probe_r14.mjs` (Node) mostrou 3 problemas: a guarda do 4-3 nascia **dentro** da base maciça do castelo (o chão dos inimigos era só o da cidade, y = 0, e a base tem ~2,8 m); todos os inimigos eram "colados" na linha do meio da rua (ficavam enfileirados); e o racha pedia só 25 km/h de média.

| Arquivo | Mudança |
|---|---|
| `src/world/MissionGround.js` (novo) | `makeGroundAt`: no castelo e na escada o chão é medido com raio para baixo nos corpos estáticos, saindo de 0,7 m acima da altura atual (quem está no pátio fica no pátio; quem está embaixo não sobe no muro). `makeBlocked`: ponto dentro de prédio/muro/base (obstáculos 2D na altura do corpo) ou na água. |
| `src/world/Enemies.js` | Gancho `groundAt(x, z, y)`; `spawn` aceita `y` (altura de partida) e `clamp` (área de onde o inimigo não sai). Sem o gancho, tudo igual a antes. |
| `src/story/Campaign.js` | `_spot`: o ponto sorteado em volta do centro fica onde está se estiver livre; bloqueado vai para a rua mais perto; senão sorteia outro (até 10). `area('castelo')` põe a guarda de Kael no pátio (altura da base, presa entre os muros). 4-1 começa em casa (antes começava no próprio destino). 4-3 começa no pé da escada e pede para subir até o pátio. Racha: 85 s → **50 s** (580 m, ~42 km/h de média). |
| `src/main.js` | Liga `enemies.groundAt` (zona do castelo + escada), `blocked`, `area` e o `snap` só para pontos bloqueados. `window.game.castle/escada/castleYard`. |
| `tests/campaigncheck.mjs` (novo) | Verificação no Edge com a física e o modelo real do castelo. |
| `tests/logic.test.mjs` | +1 teste (chão da física, bloqueio, pátio). **104/104**. |

Resultado no navegador (`tests/campaigncheck.txt`): o jogo carrega sem exceção; pátio do castelo em y = 2,84 m; as 12 lutas nascem completas, **0 inimigo em lugar bloqueado**; guarda de Kael toda a 2,84 m dentro do pátio; nenhuma ⭐ de início em lugar bloqueado.

Ainda não testado jogando de verdade: dificuldade de cada luta e o racha com trânsito.

### Rodada 14.2 — 2 FPS com a RX 7600 (diagnóstico)

Sintoma relatado: 2 FPS (≈ 550 ms por quadro) no Ultra e no Leve, GPU em 5% e CPU em ~56% no Gerenciador de Tarefas. Esse padrão é de **renderização por software**: o navegador não está usando a placa e desenha tudo na CPU (SwiftShader / "Microsoft Basic Render Driver"), que usa vários núcleos ao mesmo tempo.

| Arquivo | Mudança |
|---|---|
| `src/core/Profiler.js` (novo) | Mede o tempo de CPU por sistema (`wrap(obj, método, rótulo)`), média a cada 0,5 s. `isSoftwareGPU(nome)`. |
| `src/ui/FPSCounter.js` | `setGPU(nome, software)`: com renderização por software mostra "⚠ SEM GPU" no contador e um aviso vermelho com o passo a passo. F3 agora mostra a placa em uso e os 10 sistemas que mais gastam CPU por quadro. |
| `src/main.js` | Liga o profiler em ~40 sistemas + `renderer.render`; aviso quando o contexto WebGL é perdido (driver reiniciou). `window.game.prof`. |
| `tests/perfcheck.mjs` (novo) | Mede o profiler no Edge headless (Ultra e Leve). No headless o render é sempre por software; só os números de JavaScript valem. |

Não verificado no PC do dono: depende de ele abrir o jogo de novo e ver se o aviso aparece / mandar o F3.

## Pendências conhecidas
- Campanha: falta jogar cada missão do começo ao fim e ajustar a dificuldade.
- Validar o FPS real numa máquina com GPU (o alvo é 60 FPS; postes reais e árvores animadas têm parâmetros para baixar, ver PROJETO-COMPLETO §Performance).
- Quando o jogador foge de carro, só os policiais a menos de 14 m da viatura voltam para ela; os outros ficam a pé e somem quando estão longe e fora da vista.
- P2.1 Táxi com IA por voz continua aprovado mas **não iniciado** (aguarda o usuário).
