# 05 - Arquitetura e fluxos

## Boot (`src/main.js`)
```mermaid
flowchart TD
    A[Scene, Camera, WebGLRenderer, Clock] --> B[DayNightCycle, OrbitCameraRig, PhysicsWorld]
    B --> C[CharacterController + WaterSystem]
    C --> D[CityGenerator: chão + oceano + piso físico]
    D --> E[RoadSystem]
    E --> F[roads.addRoundabout - SEMPRE PRIMEIRO]
    F --> G[roads.addRoute]
    G --> H[city.populate roads]
    H --> I[Sync worldSize city <-> water]
    I --> J[roads.attachEditor + F2]
    J --> K[Castle, Escada, ForestManager, Animals]
    K --> L[InstanceEditor: city + forestManager + roads]
    L --> M[forestManager.applyOverrides - 19 linhas]
    M --> N[Collectibles, Shop, Dragon, Moto, Dogs, UIManager]
    N --> O[Loop animate]
```
Regras: `addRoundabout` antes de `addRoute`; todas as rotas antes de `city.populate(roads)`; se `applyOverrides` roda antes do GLB carregar, a lista fica em `_pendingOverrides`.

## Loop (`animate`)
- Se a janela estiver minimizada/0x0 ou `document.hidden`, o frame é ignorado.
- `worldDelta = editing ? 0 : delta`. Editando: `dayNight.update(0)`, `water.update(0)`, `city.update(0)` (retorna cedo), `roads.update(delta)`, câmera orbita `roads.editorFocus`.
- Jogando: física, jogador, moto, dragão, cães, câmera no jogador.

## Level Design
Eventos pointer/key em `window` (`capture: true`) → `RoadSystem.handle*` (estradas) ou `InstanceEditor.handle*` (objetos). Arrasto usa `_pickGroundAnalytic()`. Undo/redo global (`undoStack`/`redoStack`, `MAX_UNDO_STEPS = 80`). Exportação imprime `addRoundabout`, `addRoute` e `applyOverrides`.

## Idempotência
- IDs determinísticos (mulberry32). `applyOverrides` registra `console.warn` para IDs ausentes.
- `ForestManager.splitEditable` ignora split duplicado (`#sub1` já existe).
- `ForestManager` tem fallback de `trees_animated.glb` para `./assets/models/trees_animated.glb`.
