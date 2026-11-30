# 07 - Testes

## Histórico
| Cenário | Resultado | Rótulo |
|---|---|---|
| Smoke test do Road Editor (Node, Three.js simulado) | Passou | TESTADO COM SIMULAÇÃO |
| 57 testes de lógica + 23 de GUI (curvas, IDs estáveis, setWorldSize, ausência de dispose) | Passaram | TESTADO COM SIMULAÇÃO |
| Uso real do editor: separar 4 árvores triplas, posicionar 12 sub-árvores, exportar 19 overrides | Funcionou | CONFIRMADO |
| Xbox Bluetooth: Chrome vs Edge | Chrome falha, Edge funciona | CONFIRMADO |
| Expansão do terreno (versão antiga) | Alagava metade do mapa | CONFIRMADO |
| FPS ~10 | Era o modo economia de bateria | CONFIRMADO |
| Ctrl+Z | Funcionou | CONFIRMADO |

## Verificações feitas pelo Kiro (sem navegador)
O ambiente do Kiro não tem rede (nodejs.org e cdn.jsdelivr.net não resolvem), bloqueia escrita fora do projeto e derruba o Edge/Chrome headless. Não foi possível instalar Node nem rodar o jogo. Foi feito:
- Checagem de balanceamento de delimitadores, aspas, templates GLSL e comentários nos 8 arquivos editados: todos OK (também OK nos backups).
- Port em Python da fórmula `getTerrainHeight` para `worldSize` = 900, 3000 e 6000: interior com altura >= 0, borda dos 4 lados em exatamente -4.0, oceano em -3.6 (acima da borda e abaixo do interior).

## Testes automatizados (Node, sem GPU) — TESTADO
Depois que o sandbox foi desligado: Node portátil + `three@0.160.0`, `cannon-es@0.20.0`, `lil-gui@0.19` em `tests/`. Rodar com `npm.cmd test` (ver `tests/README.md`).
Resultado: **18 de 18 passaram**, importando os módulos reais de `src/`.
- O teste encontrou um bug real que já existia: `CityGenerator.cloneEditable` lançava `TypeError: Converting circular structure to JSON` ao duplicar (Ctrl+D) armazéns e neons, porque `Object3D.clone()` serializa `userData.editable`. Corrigido.

## Smoke test no navegador (Edge headless, WebGL por software) — TESTADO
`npm.cmd run smoke` rodado pelo usuário: o jogo carregou por completo (66 requisições), todos os módulos inicializaram (Dragon, Dogs, Castle, Motorcycle, ForestManager) e houve render (WebGL ativo).
Sem erros de compilação de shader, sem exceções, sem `GL_INVALID_FRAMEBUFFER_OPERATION` e sem aviso de override sem correspondência (os 19 overrides das árvores casaram).
Só apareceram avisos já conhecidos e não fatais: `KHR_materials_pbrSpecularGlossiness`, FBX com mais de 4 skin weights, AudioContext aguardando gesto, Tracking Prevention do nipplejs e mensagens internas do Edge (MSAL).

## Rodadas 2–4 (junções, cidade em grade, postes, GPS, NPCs, armas, loja) — TESTADO
- `npm.cmd test`: **41 de 41** passaram (eram 18; +23 testes cobrindo junções, grade, heightfield, lago/rio, moto, placas, faixas, casas, prédios, postes, árvores animadas, NPCs, armas, GPS, loja, FPS e ausência de dispose/remove).
- `tests/screens2.mjs` (Edge headless, SwiftShader): o jogo carrega sem exceções. Estado: 209 árvores da cidade, 60 NPCs, 218 postes, 6 armas. 11 screenshots em `tests/shots2/` conferidos (dia, casas, loja por fora e por dentro, postes à noite, radar com rota, mapa M).
- Bug encontrado e corrigido no navegador: o InstancedMesh das árvores sem `morphTargetInfluences` quebrava o `WebGLMorphtargets.update`.
- O FPS dos screenshots é de renderização por CPU e não vale como medida.

## Ainda NÃO VERIFICADO (exige interação humana)
- FPS real com GPU; tiro/fuga dos NPCs e compra na loja jogando de verdade (cobertos só pelos testes de lógica).
- IA dos NPCs com Ollama ligado (`CONFIG.NPC_AI.enabled = true`).
O smoke test não aperta F2 nem mexe nos sliders. Falta conferir à mão:
- Terreno `uWorldHalf` (costa nos 4 lados, oceano em `baseHeight - 3.6`), píer/armazéns na costa.
- `cityFbm` com 2 oitavas (comparar o visual do asfalto e do chão).
- Sync físico localizado (`_syncEditableProxies`), cache dos marcadores do editor.
- Compactação de vértices e sombras só nos troncos (`ForestManager`).
- Qualidade "Performance" da água.
- Guardas contra 0x0 no `main.js`.
- Escala de altura (`scaleY`) e favicon.

## Roteiro de validação manual
1. Abrir `http://localhost:5500` no Edge, maximizado, fora do modo economia.
2. Console (F12): sem erros vermelhos e sem aviso de ID faltando em `applyOverrides`.
3. As 4 árvores triplas devem estar separadas ao redor da rotatória, sem duplicatas.
4. F2: testar [-]/[+] do painel, reduzir a largura de um waypoint (tapering), Ctrl+Z/Ctrl+Y em estradas e objetos.
5. Aumentar "Tamanho do solo (m)" até 3000 em Visão Satélite: a ilha deve crescer simetricamente, seca por dentro, com água só no perímetro; o píer deve seguir a costa.
6. Selecionar um prédio, usar "Altura (escala Y)", exportar e conferir `scaleY` no log.
7. Água: alternar "Qualidade gráfica" Alta/Performance.
8. Minimizar e restaurar a janela: sem `GL_INVALID_FRAMEBUFFER_OPERATION`.
