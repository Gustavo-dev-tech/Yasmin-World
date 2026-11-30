# Nova Dracônia — Manual de conversão para engine AAA (Unreal Engine 5 / Unity 6 / Godot 4)

> **Para a IA que vai ler este arquivo:** este é o documento de entrada para portar o jogo. Ele descreve
> **o que cada sistema faz, com os números reais**, independente de engine, e diz o que pode ser
> traduzido direto e o que precisa ser refeito com as ferramentas da engine. Leia na ordem. Quando um
> número aqui divergir do código, **o código manda** (`src/`), e corrija este manual.
> Escrito na Rodada 14 (novembro/2026). Caminhos relativos à pasta do projeto
> `Yasmin-World-main/Yasmin-World-main/` (a pasta é aninhada).

Documentos complementares (não repetidos aqui):
- `docs/PROJETO-COMPLETO.md` — APIs de cada módulo no jogo web.
- `docs/MUDANCAS.md` — histórico rodada a rodada (por que cada coisa é como é).
- `docs/CONTROLES.md` — tabela completa de teclado/mouse e controle Xbox.
- `docs/EXECUTAVEL.md` — empacotar a versão web como `.exe` (Electron), sem trocar de engine.
- `docs/ARMAS-BLENDER.md` — como modelar armas com os pontos de encaixe.
- `docs/handoff/00..12` — contexto, cronologia, diagnóstico, inventário, arquitetura, testes, glossário.

---

## 0. Resumo em 10 linhas

1. Jogo 3D de mundo aberto estilo GTA numa ilha: cidade em grade, praia, castelo com escada gigante, dragão montável.
2. Protagonistas: **Yasmin** e **Gustavo** (casal). O jogador escolhe um; o outro vira o(a) **parceiro(a)** controlado por IA.
3. Sistemas: trânsito com IA, carros/moto/helicóptero dirigíveis, polícia com estrelas, gangues armadas, 8 armas, briga corpo a corpo, pedestres, casa do jogador com sofá/cama/TV, interiores, lojas (roupa, armas, comida), delivery, celular, roda-gigante, história em 5 atos (14 missões jogáveis).
4. Hoje: navegador, **Three.js 0.160 + cannon-es 0.20 + lil-gui**, sem bundler, ~85 módulos JS em `src/`, ~300 MB de assets.
5. A cidade é **procedural e determinística** (semente `20240611`): o mesmo código gera sempre a mesma cidade.
6. Quase toda a lógica de jogo é **JavaScript puro** (números e máquinas de estado) e se traduz quase linha a linha para C#/C++/GDScript.
7. O que **não** se traduz: shaders GLSL, InstancedMesh, HUD em HTML/CSS, física cannon-es, retarget de animação do Three.js.
8. Testes: `tests/logic.test.mjs` (104 testes em Node) descreve o comportamento esperado — use como **critério de aceite** de cada sistema portado.
9. Regras de ouro do projeto (seção 2) valem também na engine nova.
10. Plano recomendado: seção 11 (fatias verticais, uma de cada vez, sempre jogável).

---

## 1. Qual engine (decisão do dono do projeto)

| | Unreal Engine 5.4+ | Unity 6 (HDRP) | Godot 4.3+ |
|---|---|---|---|
| Visual "AAA" | **O melhor**: Lumen, Nanite, MetaHuman, Chaos Vehicles | Muito bom com HDRP | Bom (SDFGI/VoxelGI), abaixo dos outros |
| Linguagem | C++ + Blueprints | **C#** (o mais parecido com o JS atual) | GDScript (parecido com Python) ou C# |
| Custo | Grátis; 5% de royalty acima de US$ 1 mi | Grátis até US$ 200 mil/ano (Personal) | Grátis, MIT |
| PC necessário | Forte (16–32 GB RAM, GPU 8 GB+) | Médio | Leve |
| Tempo estimado do port (com IA) | 1–3 meses | 3–5 semanas | 2–4 semanas |

A GPU do dono é uma **Radeon RX 7600 (8 GB)**: roda as três. Na Unreal, use Lumen em "High" (não "Epic") e
Nanite nos prédios. Em todas: o editor e a cena são montados **no editor da engine**; a IA escreve
código e scripts de importação, o humano testa jogando.

Convenção deste manual: quando houver diferença entre engines, aparece `UE:` / `Unity:` / `Godot:`.

---

## 2. Regras que não podem se perder no port

1. **Regra de Ouro (pools fixos).** No jogo web nada é criado nem destruído durante o jogo: tudo nasce no boot
   e é escondido/reaproveitado (veículos, inimigos, NPCs, policiais, efeitos). Na engine nova:
   **object pooling** para atores (UE: pool de Actors ou Mass; Unity: `ObjectPool<T>`; Godot: nós
   pré-instanciados com `visible=false`/`process_mode`), HISM/GPU instancing/MultiMesh para cenário.
   Motivo histórico: travadas por coleta de lixo e recompilação de shader no meio do jogo.
2. **Cidade determinística.** Semente `20240611` e o gerador `mulberry32` (32 bits) — veja §5.2. Se trocar o
   RNG, a cidade muda e as coordenadas de missões/lojas param de bater. Alternativa melhor (§11, fase 0):
   **exportar a cidade gerada para JSON uma vez** e importar na engine como dados fixos.
3. **19 overrides de árvores** em `src/main.js` (~linhas 230–265) arrumam a praça central. A ordem importa
   (mover a árvore-mãe antes do split; split duplicado é ignorado). Exporte o resultado final, não as operações.
4. **Uma função de altura só.** Física e visual usam a mesma `getSurfaceHeight(x,z)` (§5.3). Se o colisor do
   chão e a malha divergirem, personagens flutuam ou afundam.
5. **Sem root motion.** As animações têm o deslocamento da raiz removido; quem move é o controlador (§7.3).
6. **Tempo do mundo × tempo real.** Câmera lenta (roda de armas 0,18; morte 0,3; chute da mesa 0,22) multiplica
   o `dt` do mundo; câmera, HUD e menus usam o tempo real. UE: `Global Time Dilation` + atores de UI com
   `CustomTimeDilation=1`. Unity: `Time.timeScale` + UI com `unscaledDeltaTime`. Godot: `Engine.time_scale` +
   nós com `process_mode` e `Time.get_ticks_msec`.
7. **Jogador e parceiro(a) nunca se acertam.** Os raycasts de tiro de um excluem o outro.
8. **Armadura nunca absorve dano de queda.**
9. **Assets quebrados excluídos**: `assets/Animações FBX/GLB/*.glb` e `assets/animacoes/combate/anim_boxing.glb`
   (pernas viradas). Use os FBX originais (§9).

---

## 3. Sistema de coordenadas e unidades

- Unidades: **metros, segundos, m/s, radianos, kg**. Gravidade −9,82 m/s².
- Mundo (Three.js): destro, **+Y para cima**. Origem (0,0) = centro da rotatória central.
- Pontos cardeais (usados em textos e no `LaneGraph`): **Norte = −Z** (castelo em z −250), **Sul = +Z**
  (rio z 220, praia z ≈ 358–364), Leste = +X, Oeste = −X (lago em x −264).
- **Rumo (yaw):** frente = `(sin yaw, cos yaw)` em (x, z); `yaw = atan2(dx, dz)`. Yaw 0 olha para +Z (sul).
- Referencial local de veículo (`VehicleTypes.js`): origem no chão no meio do entre-eixos, **+Z frente,
  +X ESQUERDA (lado do motorista, Brasil)**, +Y cima.
- Referencial local da casa: `+z = rua` (`PlayerHouse.js`, `toWorld/toLocal`).

Conversão (escolha UMA e use em todo importador):

| Engine | Eixos | Posição (x,y,z do jogo → engine) | Yaw (rad do jogo → engine) |
|---|---|---|---|
| Godot 4 | destro, Y cima (iguais ao jogo) | `(x, y, z)` | `rotation.y = yaw` para modelos que olham para +Z (padrão de modelo importado no Godot 4). `look_at` usa −Z: cuidado com câmeras |
| Unity | canhoto, Y cima, +Z frente | `(x, y, -z)` | `eulerY = 180° − yaw·180/π` |
| Unreal | canhoto, **Z cima**, **centímetros**, +X frente | `(X, Y, Z) = (x·100, z·100, y·100)` (trocar Y↔Z já corrige a mão; leste = +X, sul = +Y) | `Yaw = 90° − yaw·180/π` |

Confira com um teste: um carro com yaw 0 no jogo anda para +Z (sul). Depois de converter, ele tem que andar para o sul da engine
(Godot +Z, Unity −Z, Unreal +Y).

Teste de sanidade obrigatório depois de importar: o castelo deve ficar ao norte da rotatória, a praia ao sul,
o lago a oeste e a casa do jogador em (−112,5; 300,4) do jogo, no bairro sudoeste.

---

## 4. Arquitetura atual

### 4.1 Mapa de módulos (`src/`)

Legenda da coluna **Port**: **L** = lógica pura, traduzir direto · **R** = refazer com recursos da engine ·
**D** = dados/tabelas (exportar para JSON/DataTable/ScriptableObject/Resource) · **X** = não portar.

| Pasta / arquivo | O que faz | Port |
|---|---|---|
| `main.js` | Boot, ligação entre sistemas ("ganchos" `x.onY = ...`), loop por quadro | L (vira GameMode/GameManager) |
| `config.js`, `config/weaponPoses.js` | Caminhos de assets, velocidades, animações, IA dos NPCs, poses de arma | D |
| `Input.js` | Teclado, mouse, toque e gamepad | R (UE Enhanced Input / Unity Input System / Godot InputMap) |
| `physics/Physics.js` | Mundo cannon-es (60 Hz fixo, até 10 subpassos), helpers de corpos | R (física nativa) |
| `core/Combat.js` | `Health`, `DamageSystem` (raycast em esferas por parte do corpo), barras de vida | L |
| `core/Separation.js` | `pushOutStatic`, `segmentClear`, `keepApart` (atores sem corpo físico) | L ou R (cápsula/NavMesh) |
| `core/GraphicsSettings.js` | Presets Leve/Médio/Hard/Ultra/Auto | D + R (Scalability/Quality) |
| `core/Interact.js` | Ações de contexto (E), `LightRig`, `Fader` | L |
| `core/SaveGame.js`, `utils/Storage.js` | Saves em `localStorage` | L (SaveGame da engine, §8.4) |
| `player/CharacterController.js` | Cápsula, andar/correr, pulo, rampa, atordoamento | R (CharacterMovement) + números |
| `player/CharacterAnimator.js` | Retarget Mixamo, correção de quadril, cm→m, sem root motion | R (retarget da engine) |
| `player/Freefall.js` | Queda livre (paraquedista), arrasto, pose procedural | L + R (pose) |
| `player/PlayerHealth.js` | Vida 200, dano de queda, morte com câmera lenta, hospital | L |
| `player/Melee.js` | Combo de 4 golpes | L (+ anim notifies) |
| `player/WeaponPose.js` | IK de 2 ossos para segurar/mirar | R (IK da engine) + números |
| `player/OrbitCameraRig.js` | Câmera orbital 3ª pessoa, ombro, mira, luneta, tremor, recuo | R (SpringArm/Cinemachine/SpringArm3D) + números |
| `player/WardrobeManager.js` | Roupas (troca de modelo) e capacetes | R |
| `player/PhoneProp.js` | Celular 3D na mão (IK) | R |
| `world/CityLayout.js` | **Fonte única** da grade, distritos, rio, lago, lotes reservados | **L + D** |
| `world/CityGenerator.js` (~2400 linhas) | Gera prédios, casas, lajes, postes, placas, píer, armazéns, física | L (regras) + R (malhas/shaders) |
| `world/CityFacades.js` | Texturas/janelas das fachadas | R |
| `world/RoadSystem.js` (~2400) | Avenidas com malha + shader (faixas, poças), rotatória, junções, faixas de pedestre, editor | R (UE: spline + PCG; Unity: Splines; Godot: Path3D) |
| `world/RoadGraph.js` | Grafo de ruas para o GPS (Dijkstra) | L |
| `world/WaterSystem.js` | Mar em anel, ondas, chuva | R (UE Water / Crest / shader próprio) |
| `world/DayNightCycle.js` | Hora, sol/lua, céu, tempestades, raios | R (UE Sky Atmosphere + Volumetric Clouds) + regras |
| `world/ForestManager.js` | Árvores GLB instanciadas, split, cull | R (Foliage/PCG) |
| `world/Castle.js`, `world/Escada.js` | Castelo (GLB, base maciça + muralhas com portão) e escadaria com braseiros | R |
| `world/Beach.js` | Praia, calçadão, quiosques, píer, **roda-gigante**, heliponto | R + L (roda) |
| `world/PlayerHouse.js` (~72 KB) | Casa nº 27: portas automáticas, sofá, TV, cama, geladeira, guarda-roupa, garagem, piscina, nav do parceiro | R (montar no editor) + L (interações) |
| `world/Interiors.js` | Interiores das casas dos moradores (teleporte para sala fora do mapa) | R |
| `world/Garages.js` | Garagens com portão de enrolar | R |
| `world/Shop.js`, `GunShop.js`, `ShopKit.js` | Loja de roupas AURA, loja de armas ARSENAL, kit de móveis | R + D (preços) |
| `world/ShopCrime.js` | Assalto às lojas (atendente se rende, ARSENAL revida) | L |
| `world/FoodDelivery.js` | 6 restaurantes, balcão e entrega por motoboy | L + D |
| `world/Cafe.js` | Café da praça (missões 1-1/1-2) | R |
| `world/NPCSystem.js`, `world/Humanoid.js` | Pedestres (grafo de calçadas, fuga, conversa), multidão instanciada | L (IA) + R (UE Mass Crowd / Unity DOTS / MultiMesh) |
| `world/Enemies.js` | Gangues, mercenários, chefes, policiais a pé | L |
| `world/Police.js` | Estrelas de procurado, viaturas, prisão, delegacias | L |
| `world/Companion.js` | Parceiro(a): rotina em casa, segue, carona, garupa, luta, hospital, beijo | L + R (IK/anim) |
| `world/Dragon.js` | Dragão montável (voa, pousa, chamado por C) | L + R |
| `world/Motorcycle.js` | Honda Twister 300 do jogador | L + R |
| `world/Dogs.js`, `world/Animals.js` | Cachorro companheiro, coelhos | L + R |
| `world/WeaponSystem.js`, `WeaponModels.js` | 8 armas, roda de armas, mira, luneta, granada, compra/munição | L + D + R (VFX/áudio) |
| `world/MissionGround.js` | Chão medido na física no castelo/escada, ponto bloqueado | L (some com NavMesh) |
| `world/Collectibles.js` | Memórias 💎 ($100 cada) | L |
| `world/InstanceEditor.js` | Editor in-game (F2) de prédios/árvores | **X** (o editor da engine substitui) |
| `world/GroundSystem.js`, `world/World.js` | Legado, não usados | **X** |
| `world/vehicles/VehicleTypes.js` | Ficha de cada veículo | **D** |
| `world/vehicles/VehicleDynamics.js` | Modelo "bicicleta" arcade (carro e IA) | **L** (ou Chaos Vehicles) |
| `world/vehicles/HeliDynamics.js` | Voo do helicóptero | L |
| `world/vehicles/LaneGraph.js`, `Traffic.js` | Faixas, PARE, rotatória, IA de trânsito | **L** |
| `world/vehicles/VehicleCollision.js` | Obstáculos 2D (OBB/círculo) em grade espacial | L ou R (física nativa) |
| `world/vehicles/VehicleModels.js`, `VehicleRenderer.js` | Modelos procedurais instanciados | **R** (use modelos 3D de verdade) |
| `world/vehicles/SeatPose.js` | IK de sentar no veículo/sofá/roda | R + números |
| `world/vehicles/VehicleSystem.js` (~67 KB) | Pool, bolha de trânsito, entrar/roubar/sair, dano, HUD | L + R |
| `story/Story.js` | Atos, elenco, lugares, progresso | **D + L** |
| `story/Missions.js` | Missões 1-1 e 1-2 (roteirizadas) | L |
| `story/Campaign.js` | Motor de etapas, missões 1-3 a 5-1 | **L + D** |
| `story/Conversations.js`, `ui/Dialogue.js` | Conversa com pedestre/gangue: legenda + 2 respostas | L + R (UI) |
| `game/*` | Portal de desafios: Parkour (moedas) e Pontos de Controle | L |
| `ui/*` | HUD, radar/GPS, celular, menus, carregamento, roda de armas, seleção de personagem | **R** (UMG / UI Toolkit / Control) |
| `DebugHelper.js` | Depuração | X |

### 4.2 Como os sistemas conversam

`main.js` cria tudo e liga por **ganchos** (funções atribuídas): ex. `police.isSafe = (p) => house.inLot(p)`,
`enemies.groundAt = ...`, `playerHealth.onDeath = () => { police.onPlayerDeath(); missions.onPlayerDeath(); campaign.fail(...) }`.
Não há eventos globais. Na engine: use **interfaces + delegates/eventos** (UE: `DECLARE_DYNAMIC_MULTICAST_DELEGATE`;
Unity: `event Action<>`/`UnityEvent`; Godot: `signal`). Liste os ganchos lendo `main.js` (busque `\.\w+ = \(`).

Predicados de "quem pode agir agora" (`main.js`, busque `canAct =`): `weapons.canAct`, `vehicles.canAct`, `npcs.canAct`,
`enemies.canAct`, `interact.canAct`, `phone.canOpen`. Todos combinam: jogando, sem pausa, sem loja aberta,
sem diálogo, vivo, não preso, não em queda livre, não montado. Recrie como um **estado do jogador** central
(enum + flags) consultado por todos.

### 4.3 Ordem de boot (`main.js`)

1. Tela de carregamento (mede arquivos e bytes reais). Bônus único de $100 mil (`game_bonus_100k`).
2. Cena, câmera (FOV 60, near 0,1, far 4000), renderer (sombras PCF soft, sRGB, pixelRatio ≤ 2).
3. Dia/noite, câmera orbital, física.
4. Jogador em (0, 5, 0).
5. Água; **cidade** (`worldSize 900`); **ruas**: `addRoundabout(0,0,40,16)` e 4 avenidas
   (`[[48,0],[230,0],[352,0]]`, `[[-48,0],[-170,0],[-352,0]]`, `[[0,-48],[0,-130],[0,-176]]`, `[[0,48],[0,200],[0,352]]`, largura 14);
   **depois** `city.populate(roads)` (as ruas bloqueiam prédios — a ordem importa).
6. Castelo `(0, −0,35, −250)`, footprint 64, e escada; floresta + 19 overrides; animais.
7. Praia, casa, interiores, garagens, loja de roupas; dragão, moto, cachorro, modos, input.
8. NPCs (170), dano, **veículos**, armas, inimigos, parceiro(a), loja de armas, assalto, polícia (+ viaturas estacionadas), delivery.
9. Radar, vida do jogador, história, diálogo, café, missões, campanha, gráficos, UI, loop.

### 4.4 Ordem por quadro (`animate`)

`delta = realDelta × timeScale` (timeScale = roda de armas × morte × missão × polícia), limitado a 0,1 s.

1. FPS, gráficos (modo automático), dia/noite, água, iluminação da cidade (fator noite), cidade, ruas, gamepad da UI.
2. **Jogo rodando:** física → jogador (ou moto/dragão se montado) → cachorro/dragão → separação (parceiro, cão, dragão fora das paredes; `pushOutStatic`) →
   **veículos** → praia → casa → interiores → garagens → parceiro(a) → interações → luzes → celular → respawn do heli/carro →
   modos → radar → floresta → animais → lojas → escada → **câmera** → câmera de missão → **armas** (depois da câmera: a mira usa a posição dela) →
   briga → celular na mão → vida do jogador → barras → **NPCs → inimigos → assalto → polícia → delivery → missões → campanha** → render.
3. **Pausa:** só o mapa da pausa e as armas com dt 0. **Menu:** câmera girando devagar e trânsito ao fundo.

Na engine, isso vira **Tick groups / ordem de execução**: UE `PrePhysics/DuringPhysics/PostPhysics` + `AddTickPrerequisiteActor`;
Unity `[DefaultExecutionOrder]`; Godot `process_priority`. O essencial: **câmera antes das armas**, e
**IA (NPC/inimigos/polícia) depois do movimento do jogador**.

---

## 5. Mundo

### 5.1 Grade da cidade (`world/CityLayout.js`) — lógica pura, portar 1:1

| Chave | Valor | Significado |
|---|---|---|
| `S` | 88 | Espaçamento da grade (m): linhas em x = k·88 e z = k·88, k = −4..4 |
| `K` | 4 | Meia-contagem da grade |
| `streetW` | 10 | Ruas de bairro |
| `avenueW` | 14 | Avenidas nos eixos (k = 0) |
| `boulevardW` | 12 | Bulevar da borda (k = ±4) |
| `sidewalk` | 3 | Calçada |
| `corner` | 6 | Raio do meio-fio nas esquinas |
| `slabH` | 0,2 | Altura da laje (calçada/lote) |
| `ring` | r 40, w 16, fillet 12, overlap 3 | Rotatória central |
| `avenueV` | z em [48,352] e [−176,−48] | Trechos da avenida x = 0 |
| `avenueH` | x em [48,352] e [−352,−48] | Trechos da avenida z = 0 |
| `noStreet` | castelo `[-83,-347,83,-181]`; parque do lago `[-347,-171,-181,-5]` | Sem ruas `[minX,minZ,maxX,maxZ]` |
| `shop` (AURA) | x 113,5, z 18,5, 20×15, porta para −z | Loja de roupas |
| `gunShop` (ARSENAL) | x −113,5, z 18,5, 18×14 | Loja de armas |
| `police` | central (27; 113,5) face −1; norte (−27; −113,5) face +1 | Delegacias |
| `food` | pizza (63; 113,5; π/2), burger (113,5; 63; 0), sushi (−63; 113,5; −π/2), açaí (−113,5; 63; 0), pastel (63; −113,5; π/2), churrasco (113,5; −63; π) | Restaurantes (x, z, ry) |
| `river` | z 220, halfW 9, bank 7, depth 2,6 | Rio leste-oeste |
| `lake` | (−264, −88), rx 52, rz 42, bank 7, depth 3 | Lago elíptico |
| `waterLevel` | −0,15 | |
| `cityHalf` | 358 | Meia-largura da cidade |

Funções: `lineW(k)` (14 / 12 / 10), `lineExistsV/H`, `isInStreet(x,z,margin)`, `districtOf(bi,bj)`
(`castelo` bi∈{−1,0}, bj∈{−4,−3}; `lago` bi∈{−4,−3}, bj∈{−2,−1}; `rio` bj=2; `docas` (0,3); `centro` bi,bj∈[−2,1];
resto `residencial`; fora da grade `fora`), `blockAt`, `blockBounds`, `slabContains` (laje só em centro/residencial/docas,
cantos r 6, fora do anel), `waterDepression`, `bridges()` (uma ponte por rua N-S sobre o rio), `onBridge`,
`junctionFlareHalf` (boca alargada avenida↔rotatória). `LAYOUT_GLSL` duplica as regras no shader do chão
(códigos de distrito: 0 fora, 1 centro, 2 residencial, 3 parque, 4 docas) — na engine, **asse em textura** ou
reescreva em HLSL/Material Function.

### 5.2 Gerador (`world/CityGenerator.js`)

- RNG `mulberry32(seed)`, semente padrão **20240611**. Re-semente por quarteirão:
  `seed ^ imul(a+1, 73856093) ^ imul(b+1, 19349663) >>> 0`; lotes do centro `_reseed(bi*13+101, bj*17+lot.i*3+lot.j+211)`.
  Para reproduzir em C#/C++: inteiros de 32 bits com overflow (`unchecked` em C#, `uint32_t` em C++).
- `populate(roads)`, nesta ordem: lajes → centro (prédios) → casas → árvores dos parques → água interior → pontes →
  postes → placas PARE → píer → armazéns → entulho urbano (lixeiras, caixotes, barreiras, ar-condicionado) → corpos físicos.
- **Prédios do centro:** cada lote vira prédio, exceto: blocos da rotatória (só o canto externo; perto do centro vira praça),
  8% sorteados como praça, lote que toca rua vira praça. Tipo pela distância d ao centro:
  d < 140 → 60% vidro, senão escritório; d < 230 → 30% vidro / 42% escritório / 28% tijolo; resto 55% tijolo.
  Altura: vidro `55 + 95·e^(−d/150)·U(0,6;1,15)`; escritório `24 + 50·e^(−d/180)·U(0,6;1,2)`; tijolo `13 + U(0,16)`.
  Pódio 4,5 (tijolo) ou 9,6/4,8; torre recuada; vidro > 85 m ganha seção superior. Todos são caixas escaladas.
- **Casas** dos bairros alinhadas e viradas para a rua; algumas com garagem. Lote da casa do jogador é reservado.
- **Física:** chão em heightfield 451×451; prédios como caixas estáticas.
- Iluminação noturna: `nightFactor(h, chuva)`: h<12 → `1 − smoothstep(5,8; 7,0; h)`, senão `smoothstep(17,4; 18,6; h)`; com chuva ≥ 0,55.
  Até 6 luzes reais de poste movidas para os postes mais próximos da câmera (o resto é emissivo).

**Recomendação AAA:** não porte o gerador de malhas. **Exporte a cidade gerada** (posição, rotação, escala e
tipo de cada prédio/casa/poste/árvore/placa + polilinhas das ruas + lotes) para JSON (§11, fase 0) e, na engine,
instancie **modelos de verdade** por tipo (kits modulares de prédio grátis: Quixel Megascans/Fab na UE, Kenney,
Synty pagos opcionais). UE: PCG Framework lê o JSON e espalha; Unity: script de editor; Godot: `@tool` script.

### 5.3 Alturas (portar exatamente)

- `getTerrainHeight(x,z) = min(base − 4·smoothstep(half − coastW, half, max(|x|,|z|)), base − waterDepression(x,z))`,
  `coastW = min(90, half·0,14)`, `half = worldSize/2 = 450`.
- `getSurfaceHeight(x,z)`: na ponte → `base`; senão terreno + 0,2 onde `slabContains` (calçadas/lotes).
- `getRoadHeight(x,z)`: ponte → `base`; senão terreno.
Na engine: gere a **landscape/terrain** a partir de `getTerrainHeight` (heightmap 451×451 ou maior) e as
lajes como malhas de 0,2 m. Depois disso, use traces de física para o chão (some a necessidade de `MissionGround.js`).

### 5.4 Ruas (`RoadSystem.js`, `RoadGraph.js`)

- Ruas de bairro são **pintadas no shader do chão** (não têm malha). Avenidas e rotatória são malhas com shader
  (faixas, linhas, poças na chuva, faixas de pedestre). Placas "Dê a preferência" (até 32) nas bocas da rotatória;
  placas PARE nos cruzamentos de bairro (`stopSignSpots()` no gerador; octógono 0,80 m, a 2,3 m).
- GPS: `RoadGraph` projeta o ponto na rua mais próxima e roda Dijkstra; o radar desenha a rota.
- Engine: UE → **splines de estrada** (plugin "Road" do PCG, ou "City Sample" como referência) + decals; Unity → Splines + mesh extrude;
  Godot → `Path3D` + `CSGPolygon3D`/malha gerada. GPS: **NavMesh com área "rua"** ou o próprio LaneGraph (§6.4).

### 5.5 Água, dia/noite, clima

- Mar em anel ao redor da ilha (só no horizonte, nada sob a ilha), ondas, qualidade Alta/Performance, até 16 ondulações.
- Dia/noite: `TEST_MODE = true` → começa 12h e anda 0,035 h/s; senão 8h e 0,1 h/s. Tempestades automáticas com chuva
  e raios (`isRaining()`); a chuva molha ruas (poças) e a escada (`uWetness`).
- Engine: UE **Water plugin + Sky Atmosphere + Volumetric Clouds + Ultra Dynamic Sky** (pago, opcional); Unity HDRP
  Water System + Physically Based Sky; Godot `WorldEnvironment` + shader de água.

### 5.6 Lugares fixos (coordenadas do jogo)

| Lugar | x | z | Observação |
|---|---|---|---|
| Rotatória central / Praça | 0 | 0 | r 40, jogador nasce aqui |
| Café da Praça (missões 1-1, 1-2, 5-1) | 60,5 | 21,6 | `CAFE` (63, 27); mesa de xadrez (60,5; 23,5); banco do jogador (60,5; 22,55) |
| Mansão de Dom Valério (1-3) | −230 | 300 | bairro sudoeste |
| Casa do jogador nº 27 (2-1, 4-1) | −112,5 | 300,4 | ry π/2, lote x[−132,−93] z[286,2;314,6]; porta ≈ (−105, 302) |
| Concessionária (2-2) | 200 | 120 | |
| Avenida da Orla / largada do racha (2-3) | −260 → 320 | 352 | 6 pontos |
| Galpão de Hector, docas (2-4) | 44 | 330 | |
| Cais da Capitã Serena (3-1, 3-2) | −120 | 362 | na praia |
| Praia | x −338 a −14 | 358,2–364,4 | calçadão; roda-gigante no píer; heliponto Salva-Mar |
| Base da Escada Gigante (4-1, 4-2) | 0 | −205 | |
| Castelo (4-3) | 0 | −250 | base maciça ≈ 2,84 m; pátio entre muralhas de 14 m; portão na face +Z (largura 4,2) |
| Esconderijo | 210 | −220 | sem uso em missão |
| Lojas e delegacias | §5.1 | | |

---

## 6. Veículos, trânsito e polícia

### 6.1 Ficha dos veículos (`VehicleTypes.js`) — dados

| id | tipo | C / L / A (m) | entre-eixos | vel. máx (m/s) | acel | freio | ré | esterço (rad) | massa | hp | aderência | pool | peso no trânsito |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| sedan | car | 4,55 / 1,82 / 1,45 | 2,72 | 46 | 7,4 | 13 | 9 | 0,6 | 1350 | 1000 | 9,5 | 16 | 30 |
| hatch | car | 3,95 / 1,74 / 1,5 | 2,47 | 42 | 7,0 | 12,5 | 8 | 0,62 | 1100 | 900 | 9,5 | 12 | 26 |
| suv | car | 4,85 / 1,95 / 1,78 | 2,86 | 43 | 6,6 | 12 | 8 | 0,58 | 2050 | 1300 | 9 | 10 | 16 |
| esportivo (Faísca) | car | 4,45 / 1,92 / 1,27 | 2,62 | 62 | 10,5 | 15 | 9 | 0,56 | 1400 | 950 | 11 | 4 | 5 |
| caminhao | truck | 7,4 / 2,45 / 3,25 | 4,3 | 27 | 3,3 | 8,5 | 5 | 0,55 | 7000 | 1800 | 7,5 | 4 | 8 |
| onibus | bus | 11,6 / 2,55 / 3,15 | 6,1 | 23 | 2,7 | 8 | 4 | 0,6 | 11000 | 2200 | 7 | 3 | 5 |
| moto (trânsito) | bike | 2,05 / 0,78 / 1,15 | 1,38 | 40 | 8,6 | 12 | 3 | 0,55 | 160 | 420 | 10 | 6 | 10 |
| policia | car | 4,6 / 1,84 / 1,47 | 2,72 | 54 | 8,8 | 14 | 9 | 0,6 | 1500 | 1500 | 10,5 | 10 | 0 |
| heli | heli | 8,8 / 2,0 / 2,6 | — | 52 | 8 | 6 | 0 | 0,5 | 1300 | 900 | 8 | 1 | 0 |

Peso 0 = nunca aparece no trânsito comum. Porta do ônibus à direita; carros pela esquerda. Cada tipo tem
também `seat`, `entry`, `door`, `hands`, `feet` (pose de dirigir) e `colors`. A moto do jogador
(**Honda Twister 300**, `Motorcycle.js`, GLB de 38 MB) é separada do pool. Câmera por tipo: carro 6,4 m,
caminhão 10, ônibus 12,5, moto 5,2, heli 13.

### 6.2 Dinâmica (`VehicleDynamics.js`) — "bicicleta" arcade, lógica pura

1. Esterço: `limite = steer / (1 + |v|/20)`, suavizado a `dt·7`.
2. Acelerador: indo de ré (v < −0,4) freia; senão `a += accel·thr·max(0, 1 − (v/vmax)²)`.
3. Freio: só o **jogador** engata ré (v ≤ 0,4 → até `−reverse`); a IA só para.
4. Resistência: `0,45 + 0,0016·v² (+6,5 freio de mão, +0,9 solto, +6 na água)`.
5. Guinada: `yawRate = −v·tan(ângulo)/entreEixos`. Se a demanda lateral passa da aderência: com freio de mão,
   ×1,22 (derrapagem); sem, sub-esterço. Escorregamento lateral acumula e decai.
6. Chão: 4 rodas amostram a altura → arfagem e rolagem; moto inclina `clamp(steer·|v|·0,07, ±0,6)`.
7. Batidas: `bounceStatic` (e 0,22, atrito 12%, giro) e `bouncePair` (impulso por massa).
- Helicóptero (`HeliDynamics.js`): sustentação 6,5, empuxo 10,5, vel. horizontal 48, subida 9, descida 14,
  guinada 1,35 rad/s, teto 280 m; sem piloto no ar perde sustentação em ~1 s e cai.

**Engine:** para o visual AAA, troque por **Chaos Vehicles (UE)** / **WheelCollider (Unity; ou o Edy's Vehicle Physics, pago)** /
**VehicleBody3D (Godot)** e **ajuste até reproduzir as vel. máx/aceleração da tabela**. Se preferir o comportamento
arcade atual (mais estável e barato para 30+ carros de IA), porte `stepVehicle` como movimento cinemático — é
assim que o jogo atual funciona: **os carros não usam física dinâmica**, só um colisor.

### 6.3 Sistema de veículos (`VehicleSystem.js`)

- **Pool fixo** por tipo (coluna "pool"). Veículo livre fica escondido a y = −500.
- **Bolha de trânsito** a cada 0,35 s em volta do foco (veículo atual, jogador, ou porta do interior):
  alvo 14 em movimento + 10 estacionados (presets: 8/14/20/26 e 6/10/14/18). Some quem está longe (trânsito 300 m,
  estacionado 240, livre 280), preso (`blockedT > 25`) a > 45 m, ou queimado a > 40 m — e nunca à vista (4 m).
- Entrar/roubar/sair: estados `foot → enter → driving → exit`; o personagem anda até a porta (trajeto roteirizado),
  abre, puxa o motorista (roubo), senta com IK. Sair de viatura com o policial dentro = crime.
- Dano: `hp` do tipo; 0 → explosão em cadeia, carro queimado. Atirar no carro passa pelo `DamageSystem`.
- Velocímetro no HUD (carros e Twister). Carro do jogador nasce na garagem de casa; estacionar outro lá e descer o torna "seu".
- Grupos de colisão: mundo 1, jogador 2, veículo 4.

### 6.4 Faixas e IA de trânsito (`LaneGraph.js`, `Traffic.js`) — lógica pura

- Nós = cruzamentos da grade (`"i,j"`). Faixas `{ kind: road|conn|ring, pts, cum, len, speed, next[], turn: s|r|l|u }`.
  `pointAt(lane, s)` e `nearestLane(x, z, yaw, maxDist)`.
- PARE: o carro para com o nariz a 5,1 m; anda se (a) esperou > 7 s, (b) chegou primeiro, ou (c) mesma aproximação
  que o primeiro e cruzamento vazio; bloqueia se alguém de outra aproximação ocupa ou se algum vira à esquerda.
- Rotatória: anel de faixa r 42, entradas/saídas a ±0,38 rad do eixo, preferência para quem está no anel.
- Preferência de conversão: reto 3, direita 1,6, esquerda 1,4, retorno 0,15.
- Perseguição (viaturas): escolhe a faixa que mais aproxima do alvo; com sirene ignora PARE.
- Mantém distância de carros, motos, pedestres e do jogador; buzina; recupera depois de batida.
**Engine:** porte como está (é o "cérebro" do trânsito) e use só o movimento/visual da engine. Alternativa UE:
**Mass Traffic do City Sample** (pesado de adaptar). Recomendo portar o LaneGraph.

### 6.5 Polícia (`Police.js`)

| Chave | Valor |
|---|---|
| Estrelas máx | 5 |
| Viaturas por nível | 0, 1, 2, 3, 4, 4 |
| Policiais a pé máx | 0, 2, 4, 6, 8, 10 |
| Raio de visão | 0, 48, 56, 66, 76, 86 m |
| Tempo para despistar | 9 + 3·nível s (fora da visão) |
| Viaturas nascem | 70–135 m, a cada 3,5 s, fora da vista |
| Denúncia por rádio | a polícia sabe a posição por 12 s |
| Patrulhas | 2, entre 90 e 210 m |
| Prisão | toque a 1,9 m (3,0 de carro parado) por 1,3 s |
| Preso | perde 30% do dinheiro e 10% da munição; sai pela delegacia mais próxima |
| Casa segura | no lote da casa a polícia não entra; 3 s para "sumir" |
| Tolerância | 3 avisos em 45 s = 1★; batida ≥ 9 m/s = 2 avisos; ≥ 15 m/s = 1★ direto |

Crimes → estrelas: tiro em público 1; atropelar 1; roubar carro perto da polícia 1; matar pedestre 2 (sobe);
assaltar loja 2; atirar no atendente 2; matar atendente 3; atacar policial/viatura 3; matar policial 4 (sobe).
1★: tentam prender, não atiram. 2★: atiram se você está armado ou de carro. 3★+: sempre atiram.
Durante as missões 1-1/1-2 a polícia é suspensa (`suppress`).

### 6.6 Outros: assalto, delivery

- `ShopCrime.js`: mirar no atendente → ele se rende; tiro no caixa → $80–250 e 1★. Na ARSENAL o dono revida:
  hp 160, espingarda, 24 de dano, ~1 tiro/s, até 18 m, acalma 6 s depois de você estar a > 28 m; matar = 3★; caixa $600–1200.
- `FoodDelivery.js` (`FOODS`): pizza $18/+45 vida/10 s de preparo, burger 22/50/8, sushi 35/60/12, açaí 16/35/6,
  pastel 12/30/6, churrasco 40/75/14. Taxa de entrega $5. Estados: preparando → saindo → rota → chegando → esperando → entregue|cancelado.
  A menos de 30 m o motoboy sai da faixa e vem direto; se a moto dele explodir, reembolso.

---

## 7. Personagens, animação e câmera

### 7.1 Controlador do jogador (`CharacterController.js`, `config.js`)

| Parâmetro | Valor |
|---|---|
| Cápsula | raio 0,48, altura 1,75, massa 70 |
| Andar / correr | 2,6 / 7,0 m/s (mirando ×0,6; golpe de briga ×0,25) |
| Velocidade natural dos clipes | andar 1,45, correr 4,2 (timeScale = clamp(v/ref, 0,55; 1,9) — evita "patinar") |
| Giro | lerp `dt·12` para a direção; `dt·14` para a câmera ao mirar |
| Pulo | vy 4,7 (~1,1 m), recarga 0,9 s, só a ≤ 0,35 m do chão |
| Rampa | normal.y entre 0,35 e 0,95 sob a canela → `vy = v·0,45` e clipe `stairs` |
| Atordoamento | impacto > 7 m/s no chão → empurra 0,6 m, clipe `falling`, 2,2 s travado |
| Movimento | relativo à câmera: dirX = −f·sin(yaw) + r·cos(yaw), dirZ = −f·cos(yaw) − r·sin(yaw) |
| Ocioso | `idle`; após 10 s `idle_dwarf` |

UE: `CharacterMovementComponent` (MaxWalkSpeed 260 / 700 cm/s, JumpZVelocity 470, CapsuleRadius 48, CapsuleHalfHeight 87,5, gravidade −982 cm/s²).
Unity: `CharacterController` + script. Godot: `CharacterBody3D` + `move_and_slide`.

### 7.2 Queda livre (`Freefall.js`) e vida (`PlayerHealth.js`)

- Queda conta a partir de 1,8 m e −2 m/s; terminal 55 m/s; pose de paraquedista após 0,5 s (inclina 78°);
  controle no ar 2,2 m/s² até 7 m/s; arrasto `v *= 1/(1 + K·|v|·dt)`, `K = g/55²`. Pulo do helicóptero inicia direto.
- Vida 200; colete até 100 (absorve até 70% do golpe); regenera até 50% após 10 s, 4 hp/s.
- Dano de queda: `v > 9 ? (v − 9)·21 : 0`, com `v` limitado a `√(2·9,82·altura_real) + 1` (evita morte por tranco em parede);
  ignora colete. ~5 m arranha, ~10 m tira metade, ~17 m mata.
- Morte: "VOCÊ MORREU", tela cinza, câmera lenta 0,3, 4 s reais → hospital (ou cadeia se procurado) com taxa de $100.
- Esferas de acerto: corpo y+1,25 r 0,32; pernas y+0,6 r 0,3; cabeça y+1,62 r 0,15.

### 7.3 Animação (`CharacterAnimator.js`) — ponto mais delicado do port

- Esqueleto **Mixamo** (Yasmin: `garota.glb`, 54 ossos). Nomes normalizados: tira `prefixo|`, `mixamorig:`/`mixamorig_`, minúsculas, só alfanuméricos.
- **Correção do quadril:** clipes GLB exportados do Blender (`assets/animacoes/*`, `garota_animada.glb`) vêm com o quadril
  girado 90° em X; os **FBX do Mixamo não**. O jogo decide por clipe (se a cabeça fica mais alta corrigindo, corrige).
  **No port: importe os FBX originais do Mixamo** sempre que existirem; se usar os GLB, confira o quadril.
- **Escala:** o clipe `stairs` (FBX **sem extensão**) está em centímetros → escala 0,01.
- **Sem root motion:** remove o deslocamento X/Z da raiz entre o 1º e o último quadro (e Y só se > 0,25 m, a subida da escada).
  UE: `Root Motion` desligado + "Force Root Lock"; Unity: `Apply Root Motion` off, "Bake Into Pose"; Godot: `root_motion_track` vazio.
- Retarget: UE **IK Retargeter** (IK Rig Mixamo → Manny/MetaHuman, se quiser trocar os corpos); Unity **Humanoid**;
  Godot **BoneMap + SkeletonProfileHumanoid**.

Clipes usados (`config.js`):

| Nome | Arquivo | Uso |
|---|---|---|
| idle | `assets/animacoes/locomocao/anim_dwarf.glb` | parado |
| walk | `assets/models/personagens/garota_animada.glb` | andar |
| run | `assets/animacoes/locomocao/anim_run.glb` | correr |
| falling | `assets/animacoes/locomocao/anim_falling.glb` | atordoado / morte (termina deitado) |
| stairs | `assets/animacoes/locomocao/stairs` (FBX sem extensão, cm) | rampa/escada |
| jump | `assets/Animações FBX/Jump (correndo).fbx` | pulo |
| victory, excited | `assets/animacoes/interacoes/anim_victory.glb`, `anim_excited.glb` | comemorar (alterna) |
| dance_macarena, hiphop | `.../anim_macarena.glb`, `anim_hiphop.glb` | dançar (alterna) |
| punch, kick, boxing, kick2 | `Animações FBX/Jab Cross.fbx`, `Mma Kick.fbx`, `Boxing Punch Combo.fbx`, `Inside Crescent Kick.fbx` | combo de briga |
| kiss | `Animações FBX/Kiss.fbx` | beijo no(a) parceiro(a) |
| (montaria) | `assets/animacoes/interacoes/montada_dragon.fbx` | montar no dragão |

Uma vez só (LoopOnce + segura o último quadro): punch, kick, kick2, boxing, jump, victory, excited, falling, kiss.

### 7.4 Personagens e roupas (`WardrobeManager.js`, `CharacterSelect.js`)

- Modelos: Yasmin `assets/models/personagens/garota.glb` (14,5 MB), Gustavo `gustavo.glb` (13,7 MB),
  vestido branco `assets/models/vestuario/garota_vestido_branco.glb`; `garota_rosa.glb` é referenciado mas **não existe**.
- Roupa = troca de modelo inteiro + re-bind do animador. Capacetes (6) em `assets/models/vestuario/cabeca/` com tamanho
  0,36–0,38 e deslocamento ~(0; 0,09; −0,02) presos à cabeça.
- Tecido/cabelo balançam por shader (ondulação na normal proporcional à velocidade) → UE: Chaos Cloth ou Groom; Unity: Cloth; Godot: `SoftBody3D`/shader.
- **Visual AAA:** considere recriar Yasmin e Gustavo no **MetaHuman Creator** (grátis na UE) usando as fotos (`assets/photos`)
  como referência e retargetar as mesmas animações Mixamo. Rostos de pessoas reais precisam de autorização delas.

### 7.5 IK (`WeaponPose.js`, `SeatPose.js`, `PhoneProp.js`)

- IK analítico de 2 ossos (método de D. Holden), com polo do cotovelo/joelho. Usado para: segurar/mirar arma, sentar
  (carro, moto, sofá, cadeira do café, roda-gigante), garupa, celular na mão.
- Poses de arma (`config/weaponPoses.js`, m e graus): base `aim.hand [−0,12, −0,02, 0,5]` (do ombro, espaço da câmera),
  coluna segue a câmera 0,65; duas mãos `aim.hand [−0,04, −0,07, 0,3]`, mão esquerda sempre no guarda-mão. Ajustes por arma no arquivo.
- Sentar: quadril em `T.seat`, coluna inclina (moto −0,5 rad, carro +0,16), pés e mãos por IK. Specs: `CHAIR`
  (`Missions.js`), `SOFA_SPEC` (`PlayerHouse.js`), `RIDE_SPEC` (`Beach.js`), `PILLION_*` (`Companion.js`).
- Engine: UE **Control Rig** (Two Bone IK, Full Body IK) + "hand IK" no AnimBP; Unity **Animation Rigging**
  (`TwoBoneIKConstraint`, `MultiAimConstraint`); Godot `SkeletonIK3D` ou os modificadores de IK das versões mais novas
  (confira na documentação da sua versão). Copie os números.

### 7.6 Câmera (`OrbitCameraRig.js`)

Pitch inicial 20°, distância 8 (1–48), pitch −45° a 85°, sensibilidade 0,006 rad/px, FOV 60.
Modos: ombro (mirando), mira, **luneta** (FOV 26/15/8,5/4,8 = 2x/4x/7x/12x; abre em 4x), tremor (explosões),
recuo (acumula até 0,35 rad e volta sozinho). No carro, realinha atrás só depois de um tempo sem mexer.
Dentro de casa/interiores, a câmera não atravessa paredes (`capCamera`). Missão 1-1: 1ª pessoa sentado.
Engine: UE SpringArm + CameraManager (ou **GASP**/Lyra como base); Unity **Cinemachine 3** (ThirdPersonFollow); Godot `SpringArm3D`.

---

## 8. Combate, IA e jogabilidade

### 8.1 Dano (`core/Combat.js`) — lógica pura

- `Health(max, {armor, maxArmor, regenTo, regenDelay, regenRate})`. Colete absorve `min(colete, 70%)`.
- `DamageSystem`: alvos registrados com esferas `[x,y,z,r,parte]` (parte: corpo, pernas, cabeça), caixa, ou raycast próprio.
  Raycast acha o alvo vivo mais próximo; **cabeça ×2,5** (briga ×1,3; inimigos acertando você ×1,6 com 10% de chance de cabeça).
- Explosão: `dano·(1 − d/raio) + 5`. Barras de vida acima de quem levou dano (3 s); barra de chefe (8 s).
Engine: UE **Gameplay Ability System** (atributos Health/Armor, GameplayEffects) ou componente simples; Unity componente `Health`;
Godot nó `Health`. Hitboxes por osso (Physics Asset) no lugar das esferas.

### 8.2 Armas (`WeaponSystem.js`) — dados

| id | nome | dano | cadência (s) | pente | reserva | projéteis | dispersão (rad) | alcance | recarga (s) | recuo | preço / munição |
|---|---|---|---|---|---|---|---|---|---|---|---|
| taco | Taco de beisebol | 45 | 0,62 | — | — | — | — | 2,4 | — | — | 60 |
| pistola | Pistola 9mm | 34 | 0,2 | 15 | 60 | 1 | 0,006 | 150 | 1,3 | 0,035 | 250 / 40 |
| revolver | Revólver .357 | 80 | 0,6 | 6 | 36 | 1 | 0,004 | 170 | 2,1 | 0,09 | 450 / 50 |
| submetralhadora | Submetralhadora | 21 | 0,075 | 30 | 180 | 1 | 0,02 | 120 | 1,7 | 0,016 | 900 / 60 |
| fuzil | Fuzil de assalto | 32 | 0,1 | 30 | 180 | 1 | 0,01 | 220 | 2,0 | 0,022 | 1600 / 80 |
| espingarda | Espingarda | 16 × 8 | 0,85 | 6 | 36 | 8 | 0,065 | 45 | 2,4 | 0,11 | 1100 / 60 |
| sniper | Rifle de precisão | 190 | 1,25 | 5 | 25 | 1 | 0,0006 | 600 | 2,8 | 0,14 | 2500 / 120 |
| granada | Granada | 230 (raio 8) | 1,1 | 1 | 2 | — | — | arremesso | — | — | 150 / 150 (pavio 2,6 s) |

- Categorias da roda: desarmado, corpo a corpo, pistolas, SMG, fuzis, espingardas, precisão, arremesso.
- Roda de armas (Tab / LB segurado): mundo a **0,18** de velocidade, tela cinza. Mirar (botão direito / LT) → ombro, ×0,6 de velocidade.
- Munição comprada até reserva ×4; pegada no chão até ×6. Modelos: `assets/models/armas/` (só `pistola.glb` existe; o resto é procedural).
- **Visual AAA:** pegue modelos de arma grátis (Fab/Quixel, Sketchfab CC0) com os pontos grip/foregrip/muzzle/scope (`docs/ARMAS-BLENDER.md`).

### 8.3 Briga (`Melee.js`)

Janela de combo 1,1 s. Golpes: soco 22 (alcance 1,45), chute 34 (1,85), sequência de socos 16×3 (1,45), chute giratório 48 (1,95).
Momento do acerto = fração do clipe (0,28 / 0,45 / 0,22-0,45-0,7 / 0,6) → **Anim Notifies** na engine.
Acerto: 3 raios em leque (−0,45; 0; +0,45 rad) na altura do peito, cada alvo uma vez por golpe.

### 8.4 Inimigos (`Enemies.js`)

| Equipe | Nome | hp | colete | precisão | arma |
|---|---|---|---|---|---|
| sindicato | Sindicato da Coroa | 120 | 0 | 0,27 | pistola |
| vandalos | Os Vândalos | 100 | 0 | 0,22 | pistola |
| mercenario | Mercenário de Kael | 150 | 60 | 0,32 | fuzil |
| guarda | Segurança de Valério | 130 | 30 | 0,30 | submetralhadora |
| chefe | (nome do chefe) | 420 | 80 | 0,36 | revólver |
| policia | Polícia | 130 | 40 | 0,26 | pistola |

Armas dos inimigos: pistola 13 dano/0,5 s/rajada 3/45 m; revólver 26/0,85/2/50; SMG 8/0,11/6/40; fuzil 12/0,13/5/75.
- Territórios: docas (sindicato, (44,300), r 42, grupos de 4), oeste (vândalos, (−132,132), r 40, 3), nordeste (vândalos, (176,−132), r 38, 3).
  O grupo nasce quando você está a 60–170 m; morto inteiro → 150 s para voltar.
- Provocação: mirar neles > 0,7 s a < 30 m, chegar armado a < 22 m depois de alerta, ou dano. O grupo inteiro vira hostil.
- Combate: distância preferida da arma ±3 m; avança 3,4 m/s, recua 1,8, anda de lado 1,5; linha de visão por raycast a cada 0,18–0,3 s;
  rajadas com 0,7–1,8 s entre elas; recarga 2,2 s.
- Chance de acerto: `precisão × clamp(1,25 − d/alcance; 0,25; 1) × (você andando 0,68) × (0,55 + 0,45·aquecimento) × (no carro 0,9)`.
- Pool de 28. Opções de spawn: `hostile, tag, gun, hp, name, patrol, guardPost (coleira 10 m), clamp (área), y (altura inicial)`.
Engine: **Behavior Tree + EQS (UE)** / **Behavior Designer ou FSM (Unity)** / **LimboAI ou FSM (Godot)**, com NavMesh. Porte os números.

### 8.5 Parceiro(a) (`Companion.js`)

- hp 200, alcance de tiro 32 m, fica perto até 14 m, dano 26, precisão 0,5, tiro a cada 0,55–1,0 s, hospital 10 s.
- Estados: `off, home, goHome, arriving, follow, wait, toCar, enterCar, car, exitCar, fall, stumble, ko, toMount, mount, ferris`.
- Rotina em casa por hora: 23–7 cama; 7–8,2 balcão; 8,2–12 piscina/jardim; 12–13 balcão; 13–15,5 sofá; 15,5–17 janela;
  17–19 jardim/TV; 19–20 geladeira; 20–23 sofá. Grafo `HOUSE_NAV` para andar dentro de casa.
- Seguir: migalhas a cada 0,5 m do seu caminho (máx 90); atalho em linha reta quando livre (`segmentClear`); teleporta para 2,2 m atrás
  se ficar a > 45 m ou > 6 m de altura. Velocidade 2,4 / 2,9 / 7,6 conforme a distância.
- Carro: entra pela porta do carona; espera do lado de fora quando você entra num interior. Garupa na moto/dragão (IK a partir do seu quadril).
- Roda-gigante: mesmo banco, 0,36 m ao lado. Beijo: E perto → ambos tocam `kiss`.
Engine: **AI Controller + Behavior Tree + NavMesh** (UE), NavMeshAgent (Unity), NavigationAgent3D (Godot). O "seguir pelas migalhas"
some com NavMesh; mantenha a rotina e os estados.

### 8.6 Pedestres (`NPCSystem.js`)

Até 170 (presets 50/90/130/170, distância 90–240 m). Andam num grafo de calçadas (nós a 2,2 m da rua, atravessam nas faixas).
Fogem de arma/tiro, caem, morrem (hp 100), renascem após 25 s. T = conversa com legenda e 2 respostas (gentil / grosso / assalto).
IA opcional por Ollama (`CONFIG.NPC_AI`, desligado: `llama3.2:3b` em `localhost:11434`, 8 s de limite, até 18 palavras).
Engine: **UE Mass Crowd / ZoneGraph** (City Sample), Unity DOTS ou animação por GPU, Godot MultiMesh + animação em textura.

### 8.7 Dragão, cachorro, coelhos

Dragão: hp 1200, nocaute 30 s, chamado com C/Y, voa, pousa, montável (pose `montada_dragon.fbx`), garupa.
Cachorro companheiro (golden): segue, espera quando você está num veículo, nocaute 15 s. Coelhos hp 25.

### 8.8 Casa, interiores, lojas, atividades

- Casa nº 27: portas automáticas, portas de correr de vidro, portão de garagem que abre quando seu carro chega, sofá + TV (5 canais:
  NDN Notícias, Desenhos, Rádio Dracônia FM, Natureza, Futebol), cama (dorme até 7h ou +6 h, vida cheia, salva), geladeira (cura),
  guarda-roupa (roupas compradas), chuveiro, 7 quadros, piscina, deck, churrasqueira. A polícia não entra no lote.
- Interiores dos moradores: E na porta → teleporta para um interior fora do mapa; morador reage; E na porta de dentro volta.
  Na engine: **Level Streaming / subcena aditiva** em vez de teleporte.
- Loja AURA (roupas), ARSENAL (armas), 6 restaurantes, roda-gigante ($5, ~74 s por volta), modos Parkour (moedas $25) e
  Pontos de Controle ($1000 por vitória), memórias 💎 ($100).

---

## 9. História e missões

### 9.1 Roteiro (`story/Story.js`)

Vilão: **General Kael**, chefe do Sindicato da Coroa. Chefes por ato: Dom Valério (I), Hector "Cicatriz" Varga (II), Capitã Serena (III).

| Ato | Título | Missões |
|---|---|---|
| I | Batismo de Sangue | 1-1 Reunião de Paz · 1-2 O Massacre da Praça · 1-3 A Vingança |
| II | Febre do Asfalto | 2-1 Um Lugar para Nós · 2-2 Carro Novo · 2-3 Racha na Orla · 2-4 Cicatriz |
| III | Maré Vermelha | 3-1 Neblina no Cais · 3-2 Fogo no Píer |
| IV | Dia do Julgamento | 4-1 Estado de Sítio · 4-2 A Subida · 4-3 O Despertar |
| V | Reis da Capital | 5-1 Reis da Capital |

Progresso: `{ mission: '1-1', done: [] }` em `game_story`; `complete(id)` avança para a próxima na ordem.
⭐ no radar no ponto de início; E/X a até 14 m começa (1-1/1-2: a 3,2 m do banco do café).

### 9.2 Missões roteirizadas (`story/Missions.js`)

- **1-1 Reunião de Paz:** senta (fade 450 ms, IK na cadeira, câmera 1ª pessoa) → 2 falas de Dom Valério, cada uma com 2 respostas
  (Calmo/Ameaçador, Diplomático/Desafiador; 16 s para escolher) → ameaça → começa 1-2.
- **1-2 O Massacre da Praça:** 3 SUVs pretas chegam ao café (vel. 19), descem 4 mercenários de cada (fuzil; 1 SMG), atiram em civis;
  você chuta a mesa em câmera lenta (0,22 por 2,6 s), ganha pistola + 45 balas; elimine todos → suba na Twister → 3 perseguidores →
  fuja 300 m do café. +$1500.

### 9.3 Motor de campanha (`story/Campaign.js`) — portar como dados + interpretador

Etapas: `say {who, text}` (3,6 s) · `goto {place|at, r, vehicle?}` · `fight {place, tag, ring, groups:[{team, n, name, hp, gun}]}` ·
`pay {amount, what}` · `car {kind}` · `race {points, time}` (raio 18 m por ponto, sair do veículo = falha) ·
`wanted {stars, then: evade|reach, place, r}` (máx 240 s) · `survive {t}`.
Falha: morrer, ser preso(a), tempo, sair do carro no racha, fugir > 260 m da briga. Missões noturnas pulam para 21h30.

| id | Título | Recompensa | Roteiro |
|---|---|---|---|
| 1-3 | A Vingança (noite) | 6000 | mansão → 5 seguranças → Dom Valério + 2 → despistar 2★ |
| 2-1 | Um Lugar para Nós | 1500 | ir para casa |
| 2-2 | Carro Novo | 0 | concessionária → pagar $8000 → entrar no Esportivo Faísca |
| 2-3 | Racha na Orla | 5000 | largada (−260, 352) de carro/moto → 6 pontos até x 320 em 50 s |
| 2-4 | Cicatriz | 8000 | galpão → 6 vândalos → Hector + 3 |
| 3-1 | Neblina no Cais (noite) | 4000 | cais → 4 sentinelas |
| 3-2 | Fogo no Píer | 9000 | 5 + 4 mercenários → Capitã Serena + 2 |
| 4-1 | Estado de Sítio | 10000 | casa → 3★ → chegar à Escada Gigante |
| 4-2 | A Subida | 10000 | escada → 5 mercenários → 5 + 2 guardas |
| 4-3 | O Despertar | 25000 | pé da escada → pátio do castelo → 6 mercenários → General Kael (hp 900) + 3 → dragão liberto |
| 5-1 | Reis da Capital | 50000 | voltar ao café |

Textos completos (falas, introduções) estão no próprio `Campaign.js`. Engine: **DataTable/DataAsset** (UE), **ScriptableObject** (Unity),
**Resource .tres** (Godot) + um "MissionRunner" que interpreta as etapas. Cinemáticas (opcional AAA): UE **Sequencer**, Unity **Timeline**, Godot **AnimationPlayer**.
Os vídeos FMV de `config.js` (`assets/fmv/*.mp4`) **não existem**.

---

## 10. Interface, entrada, saves, economia, gráficos

### 10.1 Interface (`src/ui/*`, `index.html`)

Tudo é HTML/CSS hoje → refazer em **UMG/CommonUI (UE)**, **UI Toolkit/uGUI (Unity)**, **Control (Godot)**.

| Tela/HUD | O que tem |
|---|---|
| Carregamento | barra real (arquivos e bytes), dicas |
| Menu principal | JOGAR, GRÁFICOS, CONTROLES, CRÉDITOS |
| Seleção de personagem | 2 cartões com retrato renderizado do modelo 3D |
| HUD | radar circular que gira com a câmera (anel de vida à esquerda e colete à direita, estilo GTA IV), estrelas, dinheiro, objetivo da missão, banner de missão, toasts, barras de vida, barra de chefe, velocímetro, mira, luneta, vinheta de câmera lenta, "VOCÊ MORREU", flash de dano, botões Dançar/Comemorar/Chamar Dragão/📱 |
| Mapa grande (M) | zoom, arrastar, GPS pelas ruas, POIs |
| Pausa | MAPA, HISTÓRIA (atos e elenco), GRÁFICOS, CONTROLES |
| Celular (N / View) | Contatos (parceiro(a), mecânico, pizzaria, Salva-Mar, Dom Valério), Mensagens, Câmera, Galeria (8 fotos), GPS, Agenda, Ajustes (respawn, toque, tema, vibrar, papel de parede), Ajuda, Delivery |
| Diálogo | legenda + 2 respostas (1/2 ou X/B) |
| Roda de armas | radial, 8 categorias |
| Lojas | catálogo da AURA (roupas/capacetes), ARSENAL (armas/munição), balcão de comida |

### 10.2 Entrada

Tabela completa em `docs/CONTROLES.md`. Resumo: WASD/analógico esquerdo, Shift/A correr, E/X contexto (portas, veículos, missão, sofá...),
C/Y dragão, T/D-pad → conversar, M mapa, N/View celular, Esc/Menu pausa, Espaço/B pulo (sem arma), clique/F/RB briga (sem arma),
Q/LB sacar, Tab/LB segurado roda, botão direito/LT mirar, esquerdo/RT atirar, R recarregar, D-pad ↑/↓ comemorar/dançar (ou zoom da luneta).
Dirigir: RT acelera, LT freia/ré, analógico esquerdo esterça, A turbo. Ferramentas F2/F3/F7/F8/G = só desenvolvimento (não portar).

### 10.3 Saves (`localStorage` hoje)

| Chave | Conteúdo |
|---|---|
| `game_money` | dinheiro (≥ 0) |
| `game_story` | `{ mission, done[] }` |
| `game_save` | armas e munição, carro da garagem, hora, roupas, `savedAt` |
| `game_settings` | `{ respawn: 'praca', ringtone, theme, vibrate, wallpaper }` |
| `game_phone` | `{ messages[] }` |
| `game_photos` | até 8 fotos (JPEG dataURL) |
| `game_outfits` | roupas compradas |
| `game_graphics` | `{ mode, autoLast }` |
| `game_weapon_poses` | ajustes das poses de arma (dev) |
| `game_parkour_best`, `game_cp_wins` | recordes |
| `game_starter_bonus`, `game_starter_bonus2`, `game_bonus_100k` | bônus únicos ($300, $2200, completa até $100 mil) |

Engine: um objeto de save versionado (`version`) num arquivo — UE `USaveGame`, Unity JSON em `Application.persistentDataPath`,
Godot `FileAccess`/`ConfigFile` em `user://`. Escreva um conversor que leia o JSON do `localStorage` (exportado do navegador) para não perder o progresso.

### 10.4 Economia (resumo)

Entradas: missões (tabela §9.3 e +$1500 da 1-2), memórias $100, parkour $25/moeda, pontos de controle $1000, assalto $80–250 (ARSENAL $600–1200),
bônus únicos. Saídas: armas/munição (§8.2), roupas (AURA), comida $12–40 (+$5 entrega), roda-gigante $5, hospital $100, prisão −30%, carro da 2-2 $8000.

### 10.5 Presets gráficos (`GraphicsSettings.js`)

| Preset | pixelRatio | sombras | mapa de sombra | luzes de poste | árvores (m) | NPCs | dist. NPC | trânsito | estacionados | água | far |
|---|---|---|---|---|---|---|---|---|---|---|---|
| leve | 0,7 | não | 1024 | 0 | 150 | 50 | 90 | 8 | 6 | Performance | 1400 |
| medio | 1,0 | sim | 1024 | 2 | 230 | 90 | 130 | 14 | 10 | Performance | 2200 |
| hard | 1,25 | sim | 2048 | 4 | 320 | 130 | 180 | 20 | 14 | Alta | 3200 |
| ultra | 2,0 | sim | 4096 | 6 | 480 | 170 | 240 | 26 | 18 | Alta | 4000 |

Auto: escolhe pela GPU e ajusta pelo FPS (< 30 desce, > 70 sobe). Engine: **Scalability (UE)**, **Quality Settings (Unity)**,
configurações de projeto (Godot). Mantenha os números de densidade (NPCs/trânsito) como "Densidade da cidade".

---

## 11. Plano de migração (fatias verticais, sempre jogável)

Cada fase termina com algo jogável e com os **critérios de aceite** tirados de `tests/logic.test.mjs`
(nomes dos testes entre aspas — leia o teste para os números exatos).

**Fase 0 — Preparar dados (1–2 dias, ainda no projeto web).**
1. Criar `tests/tools/export_port_data.mjs` (Node, como `tests/probe_r14.mjs`): gerar a cidade com a semente e as ruas do boot e gravar em
   `port-data/`: `city.json` (cada prédio/casa/poste/placa/árvore com tipo, x, y, z, ry, sx, sy, sz, distrito), `lanes.json`
   (faixas do `LaneGraph` com pontos e ligações), `sidewalks.json` (grafo dos pedestres), `roads.json` (avenidas/rotatória),
   `places.json` (§5.6 + lojas/delegacias/restaurantes), `heightmap.r16` (de `getTerrainHeight`, 1009×1009 para UE),
   e as tabelas `vehicles.json`, `weapons.json`, `teams.json`, `campaign.json`, `story.json`, `graphics.json`.
2. Converter FBX/GLB de personagens e animações para FBX limpos (Blender), conferindo o quadril (§7.3).
3. Comprimir/otimizar modelos pesados (castelo 39 MB, moto 38 MB, dragão 28 MB).

**Fase 1 — Fundação (1–2 semanas).** Projeto na engine, terreno pelo heightmap, cidade instanciada a partir de `city.json`
(caixas primeiro, kits de prédio depois), jogador com câmera, andar/correr/pular, dia/noite, um carro dirigível.
Aceite: "grade: ruas a cada 88 m...", "física: o piso tem a mesma altura do visual em todo lugar", "jogador: velocidades...".

**Fase 2 — Animação e combate (1–2 semanas).** Retarget Mixamo, IK de arma, 8 armas, roda de armas, luneta, briga, vida/morte/hospital,
queda livre. Aceite: "armas: 8 tipos...", "roda de armas: câmera lenta...", "dano: vida, colete...", "queda livre...", "pulo/combo/beijo".

**Fase 3 — Trânsito e polícia (1–2 semanas).** LaneGraph portado, IA de trânsito com PARE/rotatória, pool de veículos, entrar/roubar/sair,
dano/explosão, polícia com estrelas e prisão. Aceite: testes de "faixas", "motoristas", "PARE", "colisão", "entrar/roubar/sair",
"polícia: delegacias, estrelas...", "tolerância".

**Fase 4 — Vida na cidade (1–2 semanas).** Pedestres (crowd), gangues/territórios, parceiro(a), cachorro, dragão, praia e roda-gigante,
casa do jogador, interiores, lojas, delivery, celular, radar/GPS/mapa.

**Fase 5 — História (1 semana).** `story.json` + `campaign.json` + MissionRunner; missões 1-1 e 1-2 refeitas com cinemática.
Aceite: "missões do Ato I...", "campanha: toda missão depois de 1-2...", "campanha: 1-3...", "campanha: racha...".

**Fase 6 — Polimento AAA (contínuo).** Materiais PBR (Megascans/Fab, Poly Haven, ambientCG — grátis), Lumen/Nanite, chuva com poças,
pós-processamento, áudio (motores, sirenes, ambiente), MetaHumans, cinemáticas, otimização (alvo 60 FPS na RX 7600 em 1080p).

Regra de trabalho com a IA: **uma fase por vez, um sistema por vez**; para cada sistema, entregue à IA (1) esta seção do manual,
(2) o arquivo JS original, (3) o teste correspondente, e peça "porte para <engine> mantendo os números; liste o que não deu para portar".

---

## 12. Tabela de equivalências

| No jogo web | Unreal Engine 5 | Unity 6 | Godot 4 |
|---|---|---|---|
| `main.js` (boot + ganchos) | GameMode + GameInstance + Subsystems | GameManager (MonoBehaviour) + ScriptableObjects | Autoload (singleton) + cena principal |
| Loop `animate()` | Tick + tick groups | Update/FixedUpdate + execution order | `_process`/`_physics_process` + prioridade |
| cannon-es | Chaos Physics | PhysX | Godot Physics / Jolt |
| `CharacterController.js` | ACharacter + CharacterMovement | CharacterController | CharacterBody3D |
| AnimationMixer + retarget | AnimBP + IK Retargeter + Control Rig | Animator (Humanoid) + Animation Rigging | AnimationTree + BoneMap + IK (SkeletonIK3D ou modificadores novos) |
| InstancedMesh | HISM / ISM / Nanite / PCG | GPU Instancing / Entities Graphics | MultiMeshInstance3D |
| Shaders GLSL (`onBeforeCompile`) | Material Editor / Material Functions | Shader Graph (HDRP) | Visual Shader / `.gdshader` |
| `RoadSystem` (malha + shader) | Splines + PCG + Decals | Splines + Decal Projector | Path3D + CSGPolygon3D + Decal |
| `LaneGraph`/`Traffic` | portar (C++) ou Mass Traffic | portar (C#) | portar (GDScript/C#) |
| `NPCSystem` | Mass Crowd + ZoneGraph | DOTS / animação GPU | MultiMesh + animação em textura |
| IA inimigos/parceiro | AIController + Behavior Tree + EQS + NavMesh | NavMeshAgent + FSM/BT | NavigationAgent3D + FSM (LimboAI) |
| `DamageSystem` | GAS ou ActorComponent + Physics Asset | componente Health + colliders por osso | nó Health + Area3D por osso |
| HUD HTML/CSS | UMG / CommonUI | UI Toolkit / uGUI | Control / CanvasLayer |
| `localStorage` | USaveGame | JSON em persistentDataPath | FileAccess em `user://` |
| `GraphicsSettings` | Scalability + GameUserSettings | Quality Settings + URP/HDRP Assets | ProjectSettings + WorldEnvironment |
| Água/céu | Water plugin + Sky Atmosphere + Volumetric Clouds | HDRP Water + PBR Sky | WorldEnvironment + shader |
| Áudio WebAudio | MetaSounds | AudioMixer | AudioStreamPlayer3D + Bus |
| Interiores por teleporte | Level Streaming / World Partition | cenas aditivas | `change_scene` / subcenas |
| Editor F2 | (o editor da engine) | (o editor) | (o editor) |
| `CONFIG.NPC_AI` (Ollama) | plugin HTTP (VaRest) ou `FHttpModule` → Ollama | `UnityWebRequest` → Ollama | `HTTPRequest` → Ollama |

---

## 13. Assets

| Pasta | Conteúdo | Observação |
|---|---|---|
| `assets/models/personagens/` | `garota.glb` (Yasmin, 14,5 MB), `garota_animada.glb` (andar), `gustavo.glb` (13,7 MB) | Mixamo, 54 ossos |
| `assets/models/vestuario/` | `garota_vestido_branco.glb`; `cabeca/` 6 capacetes (2–19 MB) | `garota_rosa.glb` falta |
| `assets/models/veiculos/` | `moto_twister_300.glb` (38 MB) | os outros veículos são procedurais → trocar por modelos |
| `assets/models/city/` | `castle.glb` (38,8 MB), `escada.glb`, `trees_animated.glb` (8,9 MB) | |
| `assets/models/creatures/` | `dragon.glb` (27,8 MB), `rabbit.glb`, `dog_golden.glb`, FBX do cão + texturas 4–8 MB, pacote RSG Pastor Alemão (FBX) | |
| `assets/models/armas/` | `armas.json`, `pistola.glb` | |
| `assets/animacoes/` | locomoção, interações, `montada_dragon.fbx`; `combate/anim_boxing.glb` **quebrado** | ver §7.3 |
| `assets/Animações FBX/` | 13 FBX Mixamo; `GLB/` **quebrados** | prefira estes FBX |
| `assets/audio/sfx/` | `dragon-voando.mp3` | o resto do som é sintetizado (WebAudio) → precisa de áudio de verdade |
| `assets/photos/` | retratos e miniaturas | rostos reais: pedir autorização |

Licenças: Mixamo é liberado para jogos. **Confirme a licença comercial** de `castle.glb`, moto, dragão, capacetes e RSG Dogs antes de vender.
Fontes grátis para o salto visual: **Fab/Quixel Megascans** (grátis na UE), **Poly Haven**, **ambientCG** (CC0), **Kenney** (CC0), **Mixamo**.

---

## 14. Armadilhas conhecidas (leia antes de portar cada sistema)

1. Cidade: `city.populate(roads)` só **depois** das ruas (elas bloqueiam prédios). Avenida x=0 não existe dentro do castelo/rotatória.
2. Pontes forçam altura `base` sobre o rio; avenidas ficam planas sobre as pontes.
3. Só o jogador dá ré; a IA só freia. Viatura e helicóptero nunca entram no trânsito comum.
4. Polícia: 1★ não atira. Dentro do lote da casa não há perseguição. Missões 1-1/1-2 desligam a polícia; a campanha não.
5. Castelo: a base é maciça (~2,84 m) e as muralhas (14 m) **não** entram nos obstáculos 2D (estão "no alto"); os defensores do 4-3
   ficam presos ao pátio por `clamp`. Com NavMesh isso some, mas confira o portão de 4,2 m.
6. Animação: correção de quadril por clipe; `stairs` em cm e sem extensão; sem root motion; não use os GLB quebrados.
7. Câmera lenta: duas escalas (mundo × real). O respawn conta em tempo **real** (4 s).
8. Dano de queda limitado pela altura real; colete não protege de queda.
9. Tiros do jogador e do(a) parceiro(a) se excluem; o(a) parceiro(a) não atira se você está na linha.
10. Paredes: o jogo empurra o corpo do jogador para fora de paredes após cada passo de física (`pushOutStatic`, ignora portas e rampas).
    Em engine com CCD/sweep isso não é necessário — mas teste correr contra quinas a 7 m/s.
11. Garupa e roda-gigante: posição medida a partir do **osso do quadril do piloto**, não de um ponto fixo.
12. `index.html` tem a função antiga `window.comprarRoupa` (sobrescrita) — não portar.
13. `GroundSystem.js` e `World.js` são legado.
14. FMV de `config.js` não existem; `garota_rosa.glb` não existe.

---

## 15. Decisões em aberto (perguntar ao dono antes de implementar)

- Engine escolhida (§1).
- Nível de sangue/violência (afeta a classificação etária).
- Respawn em casa como padrão? (hoje: praça/hospital; ajuste `game_settings.respawn`).
- IA da Yasmin/Gustavo: **local** (Ollama/llama.cpp — a RX 7600 roda modelos de 3–8B) ou nuvem; **texto ou voz**.
- Recriar os personagens como MetaHumans (rostos reais) ou manter os modelos atuais.

---

## 16. Prompt pronto para outra IA

```
Você vai portar o jogo "Nova Dracônia" (hoje Three.js + cannon-es no navegador) para <ENGINE>.
Leia docs/CONVERSAO-AAA.md inteiro antes de escrever código. Regras:
1. Mantenha os números do manual (velocidades, danos, raios, tempos, preços) — eles foram calibrados jogando.
2. Respeite a seção 2 (pools fixos, uma função de altura, sem root motion, tempo do mundo × real).
3. Trabalhe um sistema por vez, na ordem da seção 11. Para o sistema atual eu vou te mandar:
   a seção do manual, o arquivo original em src/ e o teste de tests/logic.test.mjs.
4. Converta coordenadas com a fórmula da seção 3 escolhida para <ENGINE> e use-a em todo lugar.
5. Ao terminar cada sistema, liste: o que foi portado, o que mudou e por quê, e como eu testo no editor.
6. Se algo do manual contradisser o código original, siga o código e me avise.
Sistema atual: <NOME DO SISTEMA>.
```
