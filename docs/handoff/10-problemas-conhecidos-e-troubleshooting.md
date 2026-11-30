# 10 - Problemas conhecidos e troubleshooting

| Sintoma | Causa | Como confirmar | Como resolver | Status |
|---|---|---|---|---|
| Xbox Bluetooth não responde | Chrome bloqueia/conflita; Steam/DS4Windows pode sequestrar | gamepad-tester.com no Chrome e no Edge | Usar Edge, clicar no canvas, apertar A. Não alterar `Input.js` | Confirmado |
| ~10–15 FPS | Economia de bateria; shaders pesados | Ícone de bateria, aba Performance | Modo Desempenho; otimizações P1.1 já aplicadas; água em "Performance" | Confirmado |
| `GL_INVALID_FRAMEBUFFER_OPERATION: Attachment has zero size` | Janela 0x0 / aba minimizada | Erro repetido após o boot | Guardas P1.2 já aplicadas; recarregar maximizado | Corrigido no código, validar |
| Metade do mapa alagada ao aumentar o solo | Constantes fixas de costa | Visão Satélite, solo = 3000 | Terreno por `uWorldHalf` (aplicado) | Corrigido no código, validar |
| Entrada da avenida vira "dente" na rotatória | Largura uniforme | Modo edição | Reduzir largura do waypoint da ponta + curva de inserção | Confirmado |
| Câmera do editor não afasta / mapa some na neblina | `orbitCamera` não passado, `maxDistance` baixo, `fog.far` curto | Conferir `attachEditor` e `OrbitCameraRig` | `orbitCamera` passado; `editorMaxDistance = 25000`; `fog.far = 50000` | OK no disco |
| Árvores duplicadas / split 2 vezes | Reaplicar split | Contar `#sub1` | Trava em `splitEditable` (aplicada) | Corrigido |
| 404 em `favicon.ico` | Sem favicon | Console | Favicon inline no `index.html` | Corrigido |
| Avisos do GLTFLoader/FBXLoader | Extensões/skin weights dos modelos | Console no boot | Não fatais | Confirmado |
| `physics.addPlayerBody is not a function` | Histórico antigo | — | Já resolvido | Confirmado |
| IDs de `armazem@...` mudaram | Armazéns agora seguem a costa | Console (`applyOverrides` avisa IDs ausentes) | Reexportar overrides de armazéns | Esperado |
