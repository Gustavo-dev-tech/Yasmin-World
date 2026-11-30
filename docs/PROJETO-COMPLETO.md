# Nova Dracônia — Documentação completa do projeto

Jogo 3D de mundo aberto no navegador: uma cidade em grade (estilo GTA) numa ilha, com castelo, dragão montável, moto, cães, coelhos, pedestres com IA, armas, loja de roupas, ciclo dia/noite com chuva e um editor de level design in-game (F2).

Documentos irmãos:
- `docs/MUDANCAS.md`: tudo o que mudou, rodada por rodada.
- `docs/EXECUTAVEL.md`: como transformar em jogo instalável (Windows/Steam).
- `docs/handoff/`: handoff original (00–12) e estado atual.

---

## 1. Como rodar

1. Na pasta do projeto (`...\Yasmin-World-main\Yasmin-World-main\`):
   `python servidor.py` (porta 8000; outra porta: `python servidor.py 5500`). Ele manda `Cache-Control: no-store`.
   O `python -m http.server` também serve, mas sem cabeçalho de cache o navegador pode misturar módulos antigos e novos e a tela fica preta (Rodada 9).
2. Abrir `http://localhost:8000/` no **Edge** (o controle Xbox via Bluetooth funciona no Edge; no Chrome ele não é detectado nesta máquina).
3. Depois de alterar código: **Ctrl+F5**. Se o jogo não iniciar em 15 s, a página mostra o aviso "O jogo não iniciou" com o erro.
4. Precisa de internet: Three.js, cannon-es, lil-gui e nipplejs vêm de CDN pelo importmap do `index.html`.

Abrir o `index.html` direto do disco (`file://`) **não funciona**: módulos ES e o carregamento de GLB exigem HTTP.

## 2. Stack

| Item | Versão / origem |
|---|---|
| Render | Three.js 0.160 (CDN, importmap) |
| Física | cannon-es 0.20 |
| GUI de depuração | lil-gui 0.19 |
| Joystick touch | nipplejs |
| Linguagem | JavaScript ES Modules, sem bundler, sem TypeScript |
| Assets | GLB/FBX/PNG/MP3 em `assets/` |
| Persistência | `localStorage` (dinheiro, recordes, bônus inicial) |

## 3. Estrutura de pastas

```
index.html            HTML, importmap, HUD, menus, catálogo da loja (#shop-ui)
style.css             estilos do HUD e menus
src/
  main.js             boot e loop principal
  config.js           PATHS (assets) e CONFIG (jogador, animações, IA dos NPCs)
  Input.js            teclado, touch (nipplejs), gamepad
  DebugHelper.js      painel de debug (canto superior esquerdo)
  physics/Physics.js  PhysicsWorld (cannon-es)
  player/             CharacterController, CharacterAnimator (retarget), OrbitCameraRig, WardrobeManager
  world/              cidade, estradas, água, dia/noite, castelo, escada, dragão, moto, animais, NPCs, armas, loja...
  game/               GameModeManager, ParkourMode, ControlPointsMode
  ui/                 UIManager, Minimap (radar/GPS/mapa), FPSCounter, MainMenu, PauseMenu
  utils/Storage.js    dinheiro e recordes (localStorage)
assets/               modelos, animações, áudio, fotos
docs/                 esta documentação
tests/                testes automatizados (Node) e scripts de navegador (Edge headless)
src_backup/           cópia do src/ anterior às mudanças do Kiro
```

`GroundSystem.js` e `World.js` são legados: estão no disco mas o `main.js` não os usa (o chão vem do `CityGenerator`). Foram mantidos de propósito.

## 4. Ordem de boot (`src/main.js`)

1. Cena, câmera (60°, far 4000), renderer (sombras PCFSoft, sRGB), `DayNightCycle`, `OrbitCameraRig`.
2. `PhysicsWorld`, `CharacterController` (jogador em (0,5,0)).
3. `WaterSystem`, `CityGenerator` (worldSize 900).
4. `RoadSystem` → `addRoundabout(0,0,40,16)` → 4 `addRoute` nos eixos → **`city.populate(roads)`**. Essa ordem é obrigatória: as ruas bloqueiam os lotes antes de os prédios nascerem.
5. Sincroniza o tamanho do solo com a água (`syncWater`), câmera presa acima do chão.
6. Editor F2 (`roads.attachEditor`), `Castle` (0,-0.35,-250), `Escada`, `ForestManager`, `Animals`.
7. `InstanceEditor` (fontes `city` e `forestManager`).
8. `forestManager.applyOverrides([...19 overrides...])` e `plantCityTrees(city.treeSpots)`.
9. `Collectibles`, `Shop`, `Dragon`, `Motorcycle`, `Dogs`, `GameModeManager`, `Input`.
10. `NPCSystem` (60), `WeaponSystem`, `Minimap` + POIs, `FPSCounter`, `UIManager`.
11. `animate()`.

### Loop (`animate`)
- Pula o quadro com a janela oculta ou 0x0 (evita `GL_INVALID_FRAMEBUFFER_OPERATION`).
- `delta` limitado a 0,1 s. Com o editor aberto o **tempo do mundo para** (`worldDelta = 0`) e, se estiver escuro, a hora vai para 12h.
- Ordem: dia/noite → água → iluminação da cidade → cidade → estradas → gamepad → (editor | jogo | menu).
- No jogo: física → rede de segurança do piso → veículo ativo ou jogador → coletáveis → modos → minimapa → árvores → animais → loja → escada → câmera → **armas** (depois da câmera, porque a mira usa a posição dela) → **NPCs** → render.

## 5. Controles

| Ação | Teclado/mouse | Controle Xbox |
|---|---|---|
| Andar (2,6 m/s) | WASD | analógico esquerdo / D-pad |
| Correr (7,0 m/s) | Shift | A, LT/RT ou clique no analógico |
| Câmera | arrastar o mouse | analógico direito (para cima olha para cima, também mirando) |
| Montar/desmontar (moto, dragão) | E | X |
| Chamar o dragão | C | — |
| Mapa completo / GPS | M (ou aba MAPA da pausa) | — |
| Modos gráficos | Menu principal → GRÁFICOS ou pausa → GRÁFICOS | — |
| Roda de armas (câmera lenta, P&B) | segurar TAB | segurar LB |
| Sacar/guardar arma | Q | LB (toque) |
| Categorias de arma | 1–8 | RB (próxima) |
| Mirar (câmera no ombro) | segurar botão direito | LT |
| Atirar / golpear / arremessar | clique esquerdo | RT |
| Recarregar | R ou X | B |
| Calibrar pose da arma | F8 | — |
| Conversar com pedestre | T | — |
| Entrar/sair de carro, moto, caminhão, ônibus, helicóptero | E | X |
| Dirigir (carro e moto) | W/S acelera, freia e ré · A/D vira · Espaço freio de mão · H buzina · Shift turbo (moto) | RT acelera · LT freia/ré · analógico esquerdo só vira · carro: A freio de mão, Y buzina · moto: A turbo |
| Assaltar loja | mirar no(a) atendente de perto · atirar na caixa registradora · E no balcão (atendente rendido/morto) | LT mirando · RT · X |
| Helicóptero | W/S sobe/desce · Shift para a frente · A/D de lado · mouse vira o nariz · Espaço freia no ar · E sai (no ar: salta) | RT/LT altitude · analógico esquerdo move · A freia |
| Ações de contexto (porta de casa, portão de garagem, sofá/TV, cama, geladeira, guarda-roupa, chuveiro, roda-gigante, parceiro) | E (a dica aparece embaixo, centralizada) | X |
| Mudar o canal da TV (sentado no sofá) | ←/→ | D-pad ←/→ |
| Celular | N · setas navegam · Enter escolhe · Backspace volta · Esc fecha | View · D-pad · A · B |
| Detalhes do FPS | F3 | — |
| Editor de level design | F2 | — |
| Pausa | botão Pause, Esc ou P | Start |

No mapa (M): clique marca um destino, clique num ícone traça a rota até ele, botão direito limpa o GPS, M/Esc fecha.

A pé, o RT do controle também faz correr. Com a arma sacada, o RT atira. Dirigindo, o analógico esquerdo não acelera (só RT/LT).

## 6. Módulos e APIs

### 6.1 Cidade
**`world/CityLayout.js`** é a fonte única do desenho: grade a cada 88 m (`LAYOUT.S`), `K = 4`, ruas 10 m, avenidas 14 m nos eixos, bulevar 12 m na borda (`cityHalf = 358`), calçadas de 3 m, rotatória r=40/w=16, rio em z=220, lago em (-264,-88), lote da loja `LAYOUT.shop`. Funções puras (`isInStreet`, `blockAt`, `districtOf`, `slabContains`, `waterDepression`, `onBridge`...) e `LAYOUT_GLSL` com a mesma lógica para os shaders. **Mudou a grade? Mude só aqui.**

**`world/CityGenerator.js`**: terreno, quarteirões, prédios, casas, postes, parques, lago/rio/pontes, píer, armazéns, entulho urbano, física do piso (heightfield) e os elementos editáveis.
- Altura: `getTerrainHeight(x,z)`, `getSurfaceHeight(x,z)` (inclui pontes), `getRoadHeight(x,z)`.
- Tamanho: `setParameters({ baseHeight, plazaRadius, worldSize })`, `getShorelineSize()`, `worldSizeFromShoreline()`, `onWorldSizeChange`.
- Edição: `cloneEditable`, `splitEditable`, `resolvePick`, `exportOverrides()`, `applyOverrides(list)`.
- Iluminação: `CityGenerator.nightFactor(hour, raining)` (0 de dia, 1 à noite) e `updateLighting(night, viewerPos, delta)`.
- Dados: `treeSpots` (onde plantar árvores), `getMapData()` (para o mapa), `_houseRecords`.
- Prédios: pódio + torre recuada (vidro/escritório/tijolo) + platibanda, casa de máquinas, ACs e antena. Fachadas em `CityFacades.js`.
- Casas: porta no vão central da frente (`houseDoorLocalX`), telhado em `wallH - 0.08` com beiral, garagem em parte delas.
- Postes: 218 postes instanciados; lente e mancha de luz no asfalto à noite; 6 SpotLights reais (`LAMP_REAL_LIGHTS`) vão para os postes mais próximos da câmera a cada 0,25 s.

**`world/CityFacades.js`**: GLSL das fachadas, injetado por `onBeforeCompile`. Janelas no espaço local da instância; acendem à noite de forma variada por instância.

**`world/RoadSystem.js`**: rotas (`addRoute(waypoints, tipo, largura)`), rotatórias (`addRoundabout`), junções radiais com boca e meio-fio, placas "Dê a preferência", faixas de pedestre, `isPointOnRoad`, undo/redo, editor F2 (`attachEditor`, `setEditMode`, `attachObjectEditor`). Buffers de capacidade fixa (`EDIT_MAX_ROWS = 400`).

**`world/RoadGraph.js`**: grafo das ruas para o GPS: `project(x,z)` e `route(from,to)` (Dijkstra).

### 6.2 Vegetação e água
**`world/ForestManager.js`**:
- Árvores "trio" do GLB (clones editáveis, split em sub-árvores).
- Árvores da cidade instanciadas com o vento do clip `MorphBake` do próprio GLB (`plantCityTrees`, cull a 320 m).
- `applyOverrides`, `exportOverrides`, `update(delta, viewerPos, showAll)`.

**`world/WaterSystem.js`**: anel de mar, ondas, qualidade Alta/Performance, `setWorldSize(land, ocean)`.

### 6.3 Personagem e câmera
- `player/CharacterController.js`: corpo físico (cápsula), movimento relativo à câmera, pulo, queda, `changeOutfit(key)`, `equipHelmet(key)`, `playTrigger(nome)`.
- `player/CharacterAnimator.js`: retarget de animações Mixamo (GLB/FBX) para o esqueleto do modelo (`normalizeBoneName`, `fadeTo`).
- `player/WardrobeManager.js`: roupas (`DEFAULT_OUTFITS`) e capacetes (`DEFAULT_HELMETS`), shader de tecido.
- `player/OrbitCameraRig.js`: câmera orbital em terceira pessoa, modo Deus no editor, `getGroundHeight` impede atravessar o chão.

### 6.4 Veículos e criaturas
`Motorcycle.js` (farol, buzina, segue o chão), `Dragon.js` (patrulha, pouso, montaria, chamado por C), `Dogs.js` (cão companheiro), `Animals.js` (coelhos), `Castle.js` + `Escada.js` (castelo com física e escadaria com GUI).

### 6.5 NPCs (pedestres)
**`world/NPCSystem.js`**: `new NPCSystem({ scene, city, count, seed, renderer, aiConfig })`.
- Andam por um grafo de calçadas e atravessam nas faixas.
- Estados, por prioridade:
  1. **down**: atingido, cai e depois foge.
  2. **flee**: viu arma sacada no campo de visão de 110° ou ouviu tiro; corre com os braços para cima.
  3. **dodge**: pula para o lado quando a moto vem na direção dele.
  4. **talk**: conversa com o jogador (T) ou com outro NPC.
  5. **walk/idle**: passeia e às vezes para.
- API:
  - `update(dt, { camera, playerPos, playerArmed, motoPos, motoSpeed, motoYaw, hour })`.
  - `reportThreat(pos, radius, kind)`, `raycast(origin, dir, maxDist)`, `hit(npc, fromPos)`.
  - `nearest(pos, maxDist)`, `talkTo(npc, playerPos, ctx)`, `canAct`.

**`world/Humanoid.js`**: `HumanoidCrowd` (6 draw calls), `poseFor(state, phase, speed)`, `randomAppearance(rand)`, `createStaticHumanoid(appearance, pose)`.

#### Trocar o boneco simples por modelos de pessoas reais (GLB/Mixamo)
O `NPCSystem` só conversa com o "renderer" por 4 métodos. Basta criar uma classe com a mesma interface e passar `new NPCSystem({ renderer: new MeuRendererGLB(...) })`:

```js
class GLBCrowdRenderer {
  constructor({ scene, models, clips }) { /* carregue os GLB uma vez */ }
  add(appearance)             { /* clone (SkeletonUtils.clone) + AnimationMixer; retorna índice */ }
  write(i, { x, y, z, yaw, pose }) { /* posiciona; escolha o clip pelo estado (pose.fallen, velocidade) */ }
  setVisible(i, visible)      { /* esconde fora do alcance */ }
  finish()                    { /* 1x por quadro: mixer.update(dt) dos visíveis */ }
}
```

Recomendações:
- Use `SkeletonUtils.clone` (o `clone()` comum quebra o esqueleto).
- Reaproveite o `CharacterAnimator` para retarget dos clips Mixamo: idle, walk, run, "terrified/running scared" para flee, "falling back death" para down, talking, waving.
- O `NPCSystem` passa o estado em `pose`. Se preferir o nome do estado, guarde `n.state` também.
- Performance:
  - 60 SkinnedMesh custam muito mais que 6 draw calls.
  - Anime só quem estiver a menos de ~60 m.
  - Mantenha um impostor ou o corpo instanciado para os NPCs distantes (LOD).
  - Reduza a taxa do mixer à distância.
- Não use `dispose()` ao esconder NPCs (Regra de Ouro). Use `visible = false` e reaproveite o objeto.

#### IA aberta para as falas (opcional, local, sem chave)
1. Instale o Ollama (https://ollama.com).
2. Rode `ollama pull llama3.2:3b` e depois `ollama serve` (porta 11434).
3. Em `src/config.js`, mude `CONFIG.NPC_AI.enabled` para `true`. Também pode trocar o `model` (por exemplo `qwen2.5:3b` ou `gemma2:2b`).
4. Se o navegador bloquear por CORS, inicie o Ollama com `OLLAMA_ORIGINS=http://127.0.0.1:5500`.

Ao apertar T, o NPC manda ao modelo nome, personalidade, hora e se o jogador está armado, e responde em até 18 palavras. Se a IA falhar ou passar de `timeoutMs`, ele usa as falas prontas. Não coloque chave de API de nuvem no código do cliente. Se quiser IA na nuvem, use um backend próprio que guarde a chave.

### 6.6 Armas
**`world/WeaponSystem.js`**:
- `WEAPONS`:

  | Arma | Pente | Reserva | Projéteis por tiro | Alcance |
  |---|---|---|---|---|
  | pistola | 12 | 48 | 1 | 140 m |
  | submetralhadora | 30 | 150 | 1 | 120 m |
  | espingarda | 6 | 30 | 8 | 45 m |

- Há 6 drops em `WEAPON_SPAWNS`. Passar por cima pega a arma ou a munição.
- O tiro sai do centro da câmera. O alvo é o NPC mais próximo no raio (cálculo analítico) ou a parede/chão (`raycastClosest` do cannon), o que vier primeiro.
- Efeitos: clarão, traçante, impacto e sons sintetizados por WebAudio.
- Cada tiro chama `npcs.reportThreat`.
- O HUD (`#weapon-hud`) e a mira são DOM.
- `canAct` é definido no `main.js` e bloqueia as armas em pausa, editor, mapa, loja e montado.

### 6.7 Mapa, GPS e POIs
**`ui/Minimap.js`**:
- Radar que gira com a câmera.
- Mapa completo (M), desenhado a partir de `city.getMapData()`.
- GPS por `RoadGraph`, com farol 3D no destino.
- Prompts ao chegar perto de um POI.
- API:
  - `addPOI({ id, label, icon, color, getPos, always, promptRadius, prompt })`: `getPos` retorna `{x,z}` ou `null` para esconder.
  - `setWaypoint(x, z, label)`, `clearWaypoint()`, `toggleBigMap(force)`.
  - `vehicle` (`'pe' | 'moto' | 'dragao'`), `canOpen`, `bigMapOpen`.

### 6.8 Loja e economia
- **`world/Shop.js`**: a loja "Moda do Reino" fica em `LAYOUT.shop` e tem interior completo e uma atendente. Pare em frente ao balcão para abrir o catálogo `#shop-ui`.
  - `buy(modelo, preco)`: debita o valor e dispara o evento `roupaComprada`. O `UIManager` então troca a roupa ou o capacete.
  - Propriedades: `shopActive`, `doorPos`, `counterPos`, `close()`.
- **Economia** (`utils/Storage.js`, `localStorage.game_money`):

  | Origem | Valor |
  |---|---|
  | Bônus inicial (uma vez) | $300 |
  | Memória 💎 (`Collectibles.MEMORY_REWARD`) | $100 |
  | Moeda do parkour | $25 |
  | Fim do parkour | $200, ou $500 com recorde |
  | Altar do modo controle | +$2 por segundo |
  | Vitória no modo controle | $1000 |

### 6.9 Interface
- `ui/UIManager.js`: menus, barra de carregamento, botões do HUD (Dançar, Comemorar, Chamar Dragão), GUI da água, eventos da loja e do guarda-roupa, gamepad na UI.
- `ui/FPSCounter.js`: `update(frameSeconds)`. O F3 mostra draw calls, triângulos e quadros lentos.
- `MainMenu`, `PauseMenu`: navegação entre telas.

### 6.10 Modos de jogo
`game/GameModeManager.js` (portal de desafios), `ParkourMode.js` (moedas e tempo), `ControlPointsMode.js` (dominar altares).

## 7. Editor de level design (F2)
- **Estradas:**
  - Criar e editar rotas e rotatórias.
  - Shift+Clique insere um waypoint.
  - Largura por waypoint (tapering).
- **Objetos:**
  - Selecionar, mover, girar, escalar.
  - Altura (escala Y).
  - Remover/restaurar.
  - Ctrl+D (duplicar), Ctrl+C/X/V (copiar, recortar, colar).
  - K (split das árvores triplas).
- **Geral:**
  - Ctrl+Z/Ctrl+Y.
  - Câmera Deus (visão aérea e satélite).
  - Tamanho do solo.
- **"Exportar"** imprime no console o bloco de overrides. Cole-o em `city.applyOverrides([...])` / `forestManager.applyOverrides([...])` no `main.js`.
- IDs estáveis (`predio@x,z`) dependem da seed `20240611`. Não mude a seed, senão os overrides salvos deixam de casar.
- **Regra de Ouro:** durante a edição nada é destruído (`dispose`/`remove`). Tudo usa buffers de capacidade fixa e slots extras (+160 por InstancedMesh).

## 7.2 Combate, lojas e história (rodada 6)
- Dano: `src/core/Combat.js`. Para tornar algo atingível: `damage.register({ id, label, health: new Health(n), spheres: () => [[x,y,z,r,'corpo']], position: () => vec })`, ou `box`/`raycast`/`explode` próprios para grupos.
- Armas: `src/world/WeaponSystem.js` (dados em `WEAPONS`), pose em `src/player/WeaponPose.js` + `src/config/weaponPoses.js`, modelos em `src/world/WeaponModels.js`. Guia Blender e F8: `docs/ARMAS-BLENDER.md`.
- Câmera lenta: `weapons.timeScale × playerHealth.timeScale` multiplica o `delta` do mundo no `main.js`; câmera, HUD e roda usam `realDelta`.
- Lojas: `Shop.js` (AURA, roupas) e `GunShop.js` (ARSENAL, armas) usam `ShopKit.Batch`. Para outro interior (casa do personagem, concessionária), siga o mesmo padrão.
- História: `src/story/Story.js` (atos/missões/personagens/locais). Para tornar uma missão jogável: remova `requires`, crie o script da missão e chame `story.complete()` ao terminar.

## 7.1 Loading, menu, pausa e modos gráficos (rodada 5)
- `ui/LoadingScreen.js`: criada na 1ª linha útil do `main.js`; `loading.whenDone(fn)` mostra o menu.
- `core/GraphicsSettings.js`: `new GraphicsSettings({ renderer, camera, scene, dayNight, city, forest, npcs, water })`, `setMode('auto'|'leve'|'medio'|'hard'|'ultra')`, `update(frameSeconds, ativo)` no loop, `buildPanel(el)`. Para adicionar um ajuste novo a todos os modos: acrescente o campo em `PRESETS` e aplique em `apply()`.
- `ui/PauseMenu.js`: `attach({ minimap, graphics })`; o mapa da pausa é um `minimap.attachView(...)`.
- Radar: `minimap.getTarget = () => objetoEmUso` (ao criar carros/helicóptero, inclua-os aqui).

## 8. Performance
Números medidos no Edge headless por software (SwiftShader). Servem para comparar, não como FPS real:

| Item | Valor |
|---|---|
| Draw calls | ~744 |
| Triângulos | ~3 M |
| Árvores da cidade | 209 |
| NPCs | 60 |
| Postes | 218 |

Ajustes disponíveis, se a máquina sofrer:

| Ajuste | Onde |
|---|---|
| Luzes reais dos postes | `LAMP_REAL_LIGHTS` em `CityGenerator.js` (6 → 3 ou 0) |
| Distância das árvores da cidade | `CITY_TREE_DRAW_DIST` em `ForestManager.js` (320) |
| Número de NPCs | `count` no `new NPCSystem` do `main.js` (60) |
| Água | GUI → Qualidade gráfica → Performance |
| Resolução | `renderer.setPixelRatio(Math.min(devicePixelRatio, 2))` → `1` |
| Sombras | `renderer.shadowMap.type` → `PCFShadowMap` ou desligar |

Notebook em modo de economia de bateria derruba o FPS para ~10. Esse foi o problema real do passado.

## 9. Testes

Na pasta `tests/`, com o Node portátil em `C:\Users\gustavo.teixeira\tools\node-v26.13.1-win-x64`:

| Comando | O quê |
|---|---|
| `npm.cmd test` | 41 testes de lógica em Node, sem GPU, importando o `src/` real |
| `npm.cmd run smoke` | Abre o jogo no Edge headless e verifica o console |
| `n.cmd screens2.mjs` | 11 screenshots em `tests/shots2/` |

- No PowerShell, use `npm.cmd` (a política de execução bloqueia o `npm.ps1`).
- `register.mjs` resolve os imports `three`/`cannon-es`/`lil-gui` sem importmap.
- Os testes cobrem:
  - Terreno e física.
  - Junções, grade, casas, prédios e postes.
  - Árvores e NPCs.
  - Armas, GPS, loja e FPS.
  - Ausência total de `dispose`/`remove`.

## 7.3 Veículos, conversas, gangues e missões do Ato I (Fase 3)
- `world/vehicles/`: `VehicleTypes` (ficha de cada tipo; convenção local +Z frente, +X esquerda), `VehicleModels` (modelos procedurais por partes), `VehicleRenderer` (InstancedMesh por tipo e parte; portas giram no shader por `aDoor`/`iDoor`; rotores do helicóptero via `axis`/`rate`/`s` nas "rodas"), `VehicleCollision` (OBB 2D contra os corpos estáticos da física), `LaneGraph` + `Traffic` (faixas, PARE, rotatória, IA), `VehicleDynamics` (bicicleta arcade), `HeliDynamics` (voo), `SeatPose` (IK sentado), `VehicleSystem` (pool fixo, bolha de trânsito, entrar/roubar/dirigir/sair, dano, HUD, som).
- `VehicleSystem`: `spawn(tipo, x, z, yaw, { role, keep, color, label, driver })`, `despawn`, `enter`, `requestExit`, `forceExit`, `handleUse`, `nearestEnterable(r)`, `rebuildObstacles()` (chamar quando a física fixa muda), `focusOverride` (centro da bolha), `passengerWorld(v, res, p, q)`, ganchos `onEnter`, `onExit`, `onExplode`, `onPlayerHit`, `extraPeople`.
- Conversas com 2 respostas: `ui/Dialogue.js` + `story/Conversations.js` (T perto de um pedestre). Gangues e mercenários: `world/Enemies.js`. Missões 1-1 e 1-2: `story/Missions.js` + `world/Cafe.js`.

## 7.4 Praia, casa, interiores, garagens, parceiro(a), celular e helicóptero (Fase 4)
- **Praia** (`world/Beach.js`, `BEACH`): orla sul de x −338 a −14. Calçadão de ondas, coqueiros (folhas balançam no shader), quiosques, postos de salva-vidas com rampa, vôlei, guarda-sóis, píer com **roda-gigante** (E no embarque, $5, uma volta de ~74 s), barcos, boias, gaivotas, som das ondas, banhistas (`asDamageTarget()`, `reportThreat()`), base Salva-Mar com o **heliponto**.
- **Casa do jogador** (`world/PlayerHouse.js`, `HOUSE`): lote x[−132,−93] z[286,315], nº 27. Esconde as 2 casas geradas no lote (`city.setEditableHidden`) e marca `reserved` (sem carro de morador na entrada). Referencial local +z = rua. Portas automáticas (corpo físico sai do caminho), portas de correr de vidro, portão de enrolar (abre sozinho quando o carro do jogador chega; `onObstaclesChanged`), sofá (`sitSofa`, pose por IK), TV com 5 canais em canvas, cama (`sleep`: 7h ou +6h, vida cheia, `SaveGame.save`), geladeira, guarda-roupa (roupas compradas na AURA), chuveiro, 7 quadros, piscina, deck, churrasqueira. `capCamera()` impede a câmera de atravessar paredes; `spotWorld()`/`navWorld()` para o parceiro.
- **Interiores** (`world/Interiors.js`, `INTERIOR`): 1 interior montado em (0, 0, −2600) e redecorado por casa (cor, sofá, quadro, piano ou escrivaninha, morador). `enter(H)`/`exit()` com tela preta (`Fader`); a porta da fachada gira pelo registro da instância (`city.refreshInstanceRecord`). Enquanto o jogador está dentro, `interiors.anchor` (a porta) é o centro do trânsito, dos pedestres, das gangues e do radar.
- **Garagens** (`world/Garages.js`): 3 cascas ocas reaproveitadas; abrir = esconder a caixa maciça + mostrar a casca + enrolar o portão; fechar desfaz. Vizinhos abrem/fecham sozinhos de vez em quando. `onChange` relê os obstáculos do trânsito.
- **Parceiro(a)** (`world/Companion.js`): o outro personagem (`setPlayerCharacter(id)`). Rotina por hora em casa (pelo grafo da casa), `follow()` (segue pelo caminho do jogador), `sendHome()`, `call()` (celular: chega andando). Entra pela porta do carona (`T.passenger`), senta por IK, desce junto; espera na porta de interiores e enquanto o jogador está na moto/dragão. Invulnerável, fora do fogo amigo.
- **Celular** (`ui/Phone.js`): N. Contatos (parceiro, Mecânico Zé traz o seu carro, Pizzaria, Salva-Mar, Dom Valério), Mensagens (`receive(de, texto)`), Câmera (foto do jogo → Galeria, até 8), Galeria (papel de parede), GPS, Agenda, Ajustes (toque, tema, papel de parede, vibrar, **renascer em casa ou na praça**), Ajuda. `Input.captureArrows` faz as setas navegarem sem andar.
- **Helicóptero** (`heli` em `VehicleTypes`, peso 0 = nunca no trânsito): nasce no heliponto, pousa em telhados (`_heliGround`), segura a altitude sozinho, pouso suave perto do chão, rotor com som, HUD com altitude. Renasce no heliponto se for destruído (com o jogador longe).
- **Apoio**: `core/Interact.js` (`Interact` = ações de contexto do E; `Fader`; `LightRig` = 2 PointLights fixas para interiores), `core/SaveGame.js` (save, ajustes, celular, fotos, roupas), `OrbitCameraRig.capDistance`, `UIManager.contextUse`.
- **Carro do jogador**: nasce na garagem de casa; estacionar outro carro lá dentro e descer = ele vira o seu carro (salvo em `game_save.garageCar`).

## 7.5 Polícia, crime nas lojas, queda livre e celular na mão (Rodada 8)
- **Polícia** (`world/Police.js`, `WANTED`): delegacias em `LAYOUT.police` (Central x 27 z 113,5, Norte x −27 z −113,5; o `CityGenerator` não gera prédio nesses lotes), cada uma com 2 viaturas paradas (`parkCars()`). 2 patrulhas rodam no trânsito. `report(estrelas, motivo, pos, { add, heat })` dá estrelas (máx. 5); os contadores lidos sozinhos são `weapons.stats.shots` (com testemunha), `npcs.playerKills`, `vehicles.stats.peopleHit`/`jacked` (perto da polícia), `enemies.onKill/onHurt` (policial) e `vehicles.onVehicleHit` (viatura); o `ShopCrime` chama `report` direto. Viaturas = `vehicles.spawn('policia', …, { role: 'police', keep: true, driver, siren: true })` com `ai.target` (rota até o jogador) e `ai.emergency`; perto, `v.script` direto e `_deploy()` (policiais = `enemies.spawn('policia', …)` com `approach`). Prisão: `bust()` → `serveSentence()` (70% do dinheiro, `weapons.scaleAmmo(0.9)`) → porta da delegacia mais perto. Morte com estrelas: `onPlayerDeath()` + `jailPoint()` no `getRespawn` do `PlayerHealth`. Ganchos: `suppress` (missão), `isSafe` (safe house), `onBusted`, `onJail`, `fade`, `toast`.
- **Viatura** (`policia` em `VehicleTypes`, peso 0): `buildCar` + `policeKit` (letras em caixinhas via `pixelText`, giroflex `siren`/`sirens`); `VehicleRenderer.sirenLevel(v, k, t)` pisca vermelho/azul quando `v.siren`.
- **Lojas** (`world/ShopCrime.js`): `asDamageTarget()` (atendentes em esferas, caixa registradora em Box3), `update(dt, { playerPos, armed, aiming, aimDir, aimFrom })` depois das lojas, `interactions(pos)` (E no balcão), `shop.blocked`.
- **Queda livre** (`player/Freefall.js`, `FALL`): `player.fall` (`on`, `sky`, `lastLanding`, `groundAt`), `player.forceFreefall = true`, `player.inFreefall`. Dano pelo `PlayerHealth.fallDamage(v)`.
- **Celular na mão** (`player/PhoneProp.js`): `update(dt, ativo)` depois das armas, `hide()`; tela por `Phone.drawScreen(ctx, W, H)`.
- **Parceiro(a)**: `companion.startWithPlayer` (main.js liga); estados novos `fall`, `ko`, `stumble`.

## 7.6 Restaurantes e delivery (Rodada 9)
- **Restaurantes** (`world/FoodDelivery.js`, `FOODS`, `DELIVERY`): lotes em `LAYOUT.food` (`{ id, x, z, ry }`, frente = `(sin ry, cos ry)`), reservados no `CityGenerator._isReservedLot`. Pizzaria (63, 113,5), Burger (113,5, 63), Sushi (−63, 113,5), Açaí (−113,5, 63), Pastelaria (63, −113,5), Churrascaria (113,5, −63). Para um restaurante novo: entrada em `FOODS` (nome, comida, ícone, preço, cura, preparo, cores) + lote em `LAYOUT.food` + (opcional) emblema em `_emblem`. Pontos por restaurante: `counter` (balcão, E), `door`, `spot` (vaga da moto), `curb` (rua), `toWorld(lx, lz)`.
- **Pedido**: `placeOrder(id)` → `{ ok, text }` (paga comida + `DELIVERY.fee`), `cancel()` (só preparando), `status()` (`{ active, state, title, lines, canCancel }`), `menu()`, `version` (muda quando o status muda). Estados: `preparando` → `saindo` (script da vaga até a faixa) → `rota` (`v.ai.target` = jogador, a cada 0,5 s) → `chegando` (`v.script` com a posição exata do jogador a cada quadro, a menos de `directDist`) → `esperando` (E: `handOver()`; carro parado ao lado: pela janela) → moto em `leaving` até sumir. Travou: `_reposition()` fora da vista; parou sem conseguir chegar: espera no ponto mais perto.
- **Ganchos**: `toast`, `heal(n)`, `getMoney`/`addMoney` (padrão `Storage`). `update(dt, { playerPos, inVehicle, vehSpeed, dead, busted })` depois da polícia. `interactions(pos)` no `Interact`. `courierPos()`/`blips()` para o radar. `bag` = bolsa térmica (uma malha, segue `v.matrix`).
- **Celular**: `phone.delivery = delivery` liga o app 🛵 (telas `delivery`, `delivery-loja`, `delivery-pedido`; o `Phone.update` redesenha quando `delivery.version` muda).

## 10. Problemas conhecidos
- O FPS real não foi medido com GPU.
- A polícia escolhe as ruas de forma gulosa (a saída que mais aproxima do alvo); em quarteirões fechados ela pode dar uma volta maior.
- Missões 1-3 em diante continuam "em produção" (roteiro).
- O(a) parceiro(a) anda sem física (segue o caminho do jogador); em atalhos muito longos ele(a) reaparece atrás do jogador.
- As rotas criadas ao vivo no editor só afetam prédios e postes depois de exportar e recarregar (`populate` roda uma vez).
- Sub-árvores do split não têm animação de esqueleto.
- Avisos esperados e inofensivos no console: `KHR_materials_pbrSpecularGlossiness`, FBX com mais de 4 skin weights, AudioContext aguardando gesto.
- `PATHS.characters.garotaRosa` aponta para um arquivo que não existe em `assets/`.

## 11. Próximos passos sugeridos
1. Medir o FPS real com GPU e ajustar os parâmetros da seção 8.
2. Trocar os NPCs por modelos reais (seção 6.5).
3. P2.1 Táxi com IA por voz (aprovado; só iniciar quando o usuário pedir).
4. Missões 1-3 em diante (roteiro do Ato I em diante).
5. Empacotar como executável (`docs/EXECUTAVEL.md`).
