# Testes automatizados

Ficam isolados nesta pasta. O jogo continua usando o CDN do `index.html`; o `node_modules` daqui só serve aos testes.

Node portátil instalado em `C:\Users\gustavo.teixeira\tools\node-v26.13.1-win-x64` (sem instalador, sem PATH global).

```powershell
cd tests
$env:Path = "$env:USERPROFILE\tools\node-v26.13.1-win-x64;$env:Path"
npm.cmd test      # 18 testes de lógica dos módulos reais (sem GPU)
npm.cmd run smoke # abre o jogo no Edge headless por 45 s e grava o console em tests/smoke.log
```

Use `npm.cmd` (a política de execução do Windows bloqueia o `npm.ps1`).

## O que `npm test` cobre
- Terreno uniforme com `worldSize` 900/3000/6000 e redimensionamento em runtime (malha, física, píer, armazéns).
- `city.update(0)` congela o tempo.
- Sync localizado de proxies/física igual ao sync global.
- `scaleY`: só altera a altura, exporta e reaplica.
- Clonar / separar / desfazer split de prédios.
- Os 19 overrides das árvores lidos do `src/main.js` real, 12 sub-árvores nas posições do log, trava anti-split, vértices compactados, sombras, proxies leves.
- `cityFbm` com 2 oitavas; cache dos marcadores do editor; undo/redo; `isPointOnRoad`.
- Uniform/shader de qualidade da água; guardas contra 0x0; ordem de boot do `main.js`.
- Nenhum `dispose()`/`remove()` chamado durante tudo isso.
