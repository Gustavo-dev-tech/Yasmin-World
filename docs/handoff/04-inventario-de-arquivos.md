# 04 - Inventário de arquivos

Projeto em `Yasmin-World-main/Yasmin-World-main/`. Backup anterior às mudanças: `src_backup/`.

## Núcleo
| Caminho | Função |
|---|---|
| `src/main.js` | Orquestrador: cena, câmera, renderer, física, cidade, estradas, editor, veículos, UI, loop `animate()`. |
| `src/config.js` | `PATHS` e `CONFIG`. |
| `src/Input.js` | Teclado, joystick touch e Gamepad API. Não alterar (Xbox funciona no Edge). |
| `src/physics/Physics.js` | Wrapper do cannon-es. |
| `src/player/*` | `CharacterController`, `CharacterAnimator`, `WardrobeManager`, `OrbitCameraRig`. |
| `src/world/CityGenerator.js` | Terreno, oceano decorativo, prédios, postes, píer, armazéns, proxies físicos, overrides. |
| `src/world/RoadSystem.js` | Malha viária + Road Editor + undo/redo global. |
| `src/world/InstanceEditor.js` | Editor universal de objetos. |
| `src/world/ForestManager.js` | Árvores, split K-means, overrides. |
| `src/world/WaterSystem.js` | Oceano em anel, ondas, qualidade Alta/Performance. |
| `src/world/Mirror.js` | Espelho (não usado no boot atual). |

## Outros módulos
`DayNightCycle.js`, `Castle.js`, `Escada.js`, `Animals.js`, `Collectibles.js`, `Dragon.js`, `Motorcycle.js`, `Dogs.js`, `Shop.js`, `src/game/*`, `src/ui/*`, `src/utils/Storage.js`.

## Legados (manter onde estão, sem apagar)
- `src/world/GroundSystem.js` e `src/world/World.js`: não importados pelo `main.js`.
- `codigo_completo.txt` e `DOCUMENTAÇÃO.txt` na raiz do projeto.
