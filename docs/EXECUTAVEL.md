# Nova Dracônia — Do navegador para um executável (jogo instalável)

Roteiro para transformar o jogo web em um `.exe` instalável no Windows e, se quiser, publicá-lo na Steam. Nada disto foi aplicado ainda. É um plano em etapas, cada uma testável sozinha. Revisado na Rodada 11.

## 0. Ponto de partida (hoje, Rodada 11)
- `index.html` carrega Three.js 0.160, cannon-es 0.20 e lil-gui 0.19 de **CDN** (jsdelivr) pelo importmap, e o nipplejs pelo cdnjs. **Sem internet, o jogo não abre.**
- Não há bundler. Os módulos são servidos crus por `python servidor.py` (sem cache; o `http.server` puro causava a tela preta da Rodada 9).
- São ~85 módulos em `src/` (cidade, trânsito, polícia, gangues, missões, casa, parceiro(a), celular, delivery, helicóptero, dragão).
- Os assets pesam ~300 MB (`castle.glb` 39 MB, `moto_twister_300.glb` 38 MB, `dragon.glb` 28 MB, texturas PNG de 4–8 MB).
- Os saves ficam em `localStorage`: `game_money`, `game_save` (casa, carro da garagem, hora), `game_phone`, `game_photos`, `game_graphics`, recordes e os bônus (`game_starter_bonus`, `game_bonus_100k`).
- O título já é "Nova Dracônia". Em `index.html` ainda sobra a função antiga `window.comprarRoupa` (é sobrescrita pela `Shop`); convém removê-la na etapa 1.

## 0.1 Fora do navegador dá para ter muito mais coisas?

Depende de **qual** executável. Resumo honesto:

| | Navegador hoje | `.exe` com Electron (etapas 1–6) | Engine nativa (Godot / Unity / Unreal) |
|---|---|---|---|
| Motor do jogo | JavaScript + WebGL2 | **O mesmo** JavaScript + WebGL2 (o Electron é um Chromium) | C# / C++ / GDScript, GPU nativa |
| Limites que somem | — | Internet/CDN, cache que deixa a tela preta, aba em segundo plano freando o jogo, aviso de "arquivo local", GPU integrada em notebook (força a dedicada), saves presos ao navegador | Todos os de cima, mais: desempenho de CPU e GPU muito maior |
| Limites que continuam | Uma thread para lógica + física, WebGL2, GC do JavaScript | **Os mesmos** — o FPS não muda sozinho só por virar `.exe` | Quase nenhum (consoles exigem licença) |
| Esforço | — | 2–4 dias | Meses (reescrever tudo; o código JS não é reaproveitado) |

Então: o Electron **não** deixa o jogo mais rápido por mágica. O que ele destrava de verdade:
1. **Acesso ao computador** (processo principal em Node): saves em arquivo, ler/gravar mods e fotos, abrir outro programa.
2. **IA local para a Yasmin e o Gustavo** sem configurar nada: o instalador pode trazer o `llama.cpp`/Ollama e um modelo pequeno (2–4 GB), e o jogo conversa com ele por IPC. Sem chave na nuvem, sem servidor, funciona offline. No navegador isso exige o usuário instalar o Ollama à parte e liberar o CORS.
3. **Voz**: microfone e reconhecimento de fala locais (Whisper.cpp) e voz sintetizada, também offline.
4. **Steam** (conquistas, nuvem, overlay) e atualização automática.
5. **GPU de alto desempenho** forçada nos notebooks com 2 placas (`force_high_performance_gpu`) — isso sim costuma dobrar o FPS em notebook.

Para ter "muito mais coisas" na tela (mais NPCs, carros, cidade maior) **sem** trocar de engine, estes passos valem tanto no navegador quanto no `.exe` e são os que mais rendem:
- **Física num Web Worker** e trocar cannon-es por **Rapier** (WASM, 5–10× mais rápido): libera a thread principal.
- **WebGPU** (`WebGPURenderer` do Three.js): menos custo por objeto; o Chromium do Electron já suporta.
- **Streaming da cidade** por quarteirão e LOD (prédios e castelo).
- **Compressão dos modelos** (Draco/KTX2, seção 6): carrega mais rápido e usa menos memória.

> **Rodada 14:** o plano de port para engine nativa (Unreal 5 / Unity 6 / Godot 4), com a especificação de todos
> os sistemas e os números, está em **`docs/CONVERSAO-AAA.md`**. Este arquivo continua valendo para o `.exe` com Electron.

**Recomendação:** fazer o Electron primeiro (resolve internet, cache, saves, GPU do notebook e abre a porta para a IA local e a Steam). Depois Rapier em Worker + WebGPU se o FPS medido na sua GPU não chegar a 60. Reescrever numa engine nativa só se o objetivo virar algo do tamanho de um GTA comercial — é outro projeto.

## 1. Escolher o "invólucro" (runtime de desktop)

| Opção | Como funciona | Tamanho do instalador | Prós | Contras |
|---|---|---|---|---|
| **Electron** (recomendado) | Chromium + Node empacotados | ~90 MB + assets | WebGL/Gamepad iguais ao Chrome em todas as máquinas, ecossistema maduro, **steamworks.js** pronto | Instalador grande, mais RAM |
| Tauri 2 | WebView do sistema (WebView2 no Windows) + Rust | ~10 MB + assets | Leve, seguro | WebGL/gamepad variam por WebView (macOS/Linux usam WebKit), integração Steam mais trabalhosa |
| NW.js | Chromium + Node | ~100 MB | Simples | Comunidade menor que a do Electron |
| Reescrever em engine (Godot/Unity/Unreal) | Port completo | — | Desempenho e ferramentas de console | Meses de trabalho; o código JS não é reaproveitado |

**Recomendação: Electron.** Ele roda o mesmo Chromium em todo lugar, então o que funciona no Edge/Chrome funciona no `.exe`. A Gamepad API do Xbox continua funcionando, e o Steam overlay tem soluções conhecidas.

## 2. Etapa 1 — Tirar a dependência de internet (Vite)
1. Na raiz do projeto:
   ```
   npm init -y
   npm i three@0.160.0 cannon-es@0.20.0 lil-gui@0.19 nipplejs@0.10.1
   npm i -D vite
   ```
2. No `index.html`:
   - Apague o bloco `<script type="importmap">` e o `<script src=".../nipplejs.min.js">`.
   - Apague o `window.comprarRoupa` antigo.
   - Mantenha `<script type="module" src="src/main.js">`.
3. Os imports `'three'`, `'three/addons/...'`, `'cannon-es'` e `'lil-gui'` já estão no formato que o Vite resolve.
4. O nipplejs hoje é um global (`window.nipplejs`). Em `src/Input.js`, troque por `import nipplejs from 'nipplejs'`.
5. Mova `assets/` para `public/assets/`. O Vite copia essa pasta sem alterar, e os caminhos `./assets/...` do `config.js` continuam valendo.
6. `vite.config.js`:
   ```js
   export default { base: './', build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 4000 } };
   ```
   O `base: './'` é obrigatório para funcionar dentro do Electron (`file://`).
7. `npx vite` para desenvolver e `npx vite build` para gerar `dist/`. Teste o `dist/` com `npx vite preview` e **sem internet**.

## 3. Etapa 2 — Empacotar com Electron
1. Instale: `npm i -D electron electron-builder`.
2. Crie `electron/main.cjs`:
   ```js
   const { app, BrowserWindow } = require('electron');
   const path = require('path');
   app.commandLine.appendSwitch('enable-gpu-rasterization');
   app.commandLine.appendSwitch('ignore-gpu-blocklist');
   app.commandLine.appendSwitch('force_high_performance_gpu'); // notebooks com 2 GPUs
   app.whenReady().then(() => {
     const win = new BrowserWindow({
       width: 1600, height: 900, fullscreenable: true, autoHideMenuBar: true,
       backgroundColor: '#000000',
       webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true,
                         preload: path.join(__dirname, 'preload.cjs'),
                         backgroundThrottling: false },
     });
     win.loadFile(path.join(__dirname, '../dist/index.html'));
   });
   app.on('window-all-closed', () => app.quit());
   ```
3. No `package.json`:
   ```json
   "main": "electron/main.cjs",
   "scripts": { "dev": "vite", "build": "vite build", "app": "vite build && electron .", "dist": "vite build && electron-builder" },
   "build": { "appId": "com.seunome.novadraconia", "productName": "Nova Dracônia",
              "files": ["dist/**", "electron/**"], "asar": true,
              "win": { "target": ["nsis"], "icon": "build/icon.ico" } }
   ```
4. `npm run app` abre o jogo numa janela. `npm run dist` gera `release/Nova Dracônia Setup x.y.z.exe`.
5. Segurança: mantenha `nodeIntegration:false`, `contextIsolation:true` e `sandbox:true`. Exponha ao jogo só o que for necessário via `preload.cjs` + `contextBridge` (salvar, sair, Steam).
6. **Alternativa a `file://`:** registre um protocolo próprio (`protocol.handle('app', ...)`) e carregue `app://index.html`. Isso evita restrições de CORS/`fetch` em `file://` com alguns loaders de GLB.

## 4. Etapa 3 — Saves de verdade
O `localStorage` funciona no Electron, mas fica preso ao perfil do Chromium e é fácil de perder.
1. Crie `src/utils/SaveSystem.js` com `load()`/`save(data)`.
   - No navegador, ele usa `localStorage`.
   - No Electron, chama `window.native.save(json)` (exposto pelo preload), que grava `app.getPath('userData')/save.json` de forma atômica (grava em `.tmp` e renomeia).
2. Faça o `Storage.js` delegar ao `SaveSystem`. O save deve ter: dinheiro, roupas compradas, memórias coletadas, recordes, posição do jogador e opções gráficas.
3. Inclua `version` no save e migre os formatos antigos.
4. Na Steam, ligue o **Steam Cloud** (Auto-Cloud apontando para a pasta do save).

## 5. Etapa 4 — Experiência de jogo de desktop
- **Tela cheia e resolução:** opções no menu de pausa: `win.setFullScreen`, escala de renderização (`renderer.setPixelRatio`) e VSync (via flag do Chromium).
- **Menu de gráficos** usando os parâmetros que já existem:
  - Sombras.
  - `LAMP_REAL_LIGHTS`, `CITY_TREE_DRAW_DIST`.
  - Número de NPCs.
  - Qualidade da água.
  - Pixel ratio.
  - Presets: Baixo, Médio, Alto.
- **Mouse:** use Pointer Lock (`renderer.domElement.requestPointerLock()`) para mirar com as armas sem o cursor sair da janela.
- **Gamepad:** a Gamepad API funciona no Electron. O Steam Input também consegue remapear controles se o jogo usar o layout Xbox padrão.
- **Loading:** pré-carregue os GLB grandes atrás da barra de loading que já existe. Comprima os modelos (próxima seção).
- **Áudio:** o Chromium exige um gesto antes do AudioContext. O clique em "START GAME" já resolve isso.
- **Sair do jogo:** botão "Sair" no menu chamando `window.native.quit()`.

## 6. Etapa 5 — Assets e performance
1. **Compactar modelos** com glTF-Transform:
   ```
   npx @gltf-transform/cli optimize castle.glb castle.glb --compress draco --texture-compress webp
   ```
   Isso reduz os GLB em 60–90%. No código, configure `DRACOLoader` (e `KTX2Loader` se usar texturas KTX2/Basis) no `GLTFLoader`. As texturas PNG de 8 MB do cão também podem ir para KTX2.
2. Converta os FBX de animação para GLB (já existe a pasta `Animações FBX/GLB`) e carregue só GLB. O `FBXLoader` é lento e gera o aviso de skin weights.
3. Remova os arquivos duplicados (`Animações FBX` x `animacoes`, texturas do cão repetidas) do pacote final.
4. **Meta: 60 FPS em GPU média.** Antes de publicar, meça com o painel F3 numa GPU real (os números do teste headless são de CPU). Se faltar desempenho:
   - Use LOD nos prédios e no castelo.
   - Aplique frustum/distance culling nos NPCs.
   - Faça streaming de quarteirões (carregar e descarregar por distância, sem `dispose` durante o editor).
5. Considere `renderer.shadowMap.autoUpdate = false` e atualizar as sombras só quando o sol se move de forma relevante.

## 7. Etapa 6 — Distribuição
1. **Ícone e marca:** `build/icon.ico` (256×256). O título "Nova Dracônia" já está no `index.html`.
2. **Assinatura de código (Windows):** sem assinatura, o SmartScreen mostra "Editor desconhecido".
   - Compre um certificado de Code Signing (OV/EV) ou use o Azure Trusted Signing.
   - Configure em `build.win` (`certificateFile`/`signtoolOptions`, ou o `azureSignOptions` do electron-builder).
3. **Instalador:** NSIS (padrão do electron-builder), com atalhos e desinstalador. Para atualizações automáticas fora da Steam, use `electron-updater` com um servidor ou GitHub Releases.
4. **Itch.io:** o caminho mais simples. Envie o `.zip`/`.exe` pelo `butler`. Dá até para publicar a versão web (`dist/`) direto no navegador.
5. **Steam:**
   - Crie a conta no Steamworks e pague o Steam Direct (US$ 100 por jogo) para receber o AppID.
   - Integração: `npm i steamworks.js`. Inicialize no processo principal do Electron com o AppID e exponha ao jogo, via preload, as conquistas, o Rich Presence e o overlay.
   - Steam overlay no Electron: use as flags recomendadas pelo `steamworks.js` (`electronEnableSteamOverlay`) e teste em modo janela e em tela cheia.
   - Envie as builds com o SteamCMD/ContentBuilder (depots para Windows; Linux é opcional, com Electron no Proton ou nativo).
   - A página da loja precisa de cápsulas, screenshots, trailer e classificação etária. Armas e violência entram no questionário de conteúdo.
6. **Direitos dos assets:** antes de vender, confirme a licença de cada modelo e animação. Os modelos Mixamo são liberados para jogos. O `castle.glb`, a moto, o dragão, os capacetes e o pacote RSG Dogs precisam ter licença comercial. Os rostos de pessoas reais (`gustavo.glb`, fotos) precisam de autorização das pessoas.

## 8. Etapa 7 — Versões para outras plataformas (opcional)
- **macOS:** electron-builder com target `dmg`. Exige um Mac para assinar e notarizar (conta Apple Developer, US$ 99 por ano).
- **Linux/Steam Deck:** target `AppImage`. A Steam Deck também roda a build Windows pelo Proton. Teste o controle e a resolução 1280×800.
- **Mobile:** Capacitor empacota o `dist/` como app Android/iOS. Exige um modo gráfico "Baixo", porque a cidade atual é pesada para celular.
- **Consoles:** não é viável com tecnologia web. Seria preciso portar para uma engine nativa.

## 8.1 Etapa extra — IA local para os personagens (só no `.exe`)
1. Empacote o servidor do `llama.cpp` (`llama-server.exe`, ~10 MB) e um modelo GGUF pequeno (ex.: Llama 3.2 3B Q4, ~2 GB) em `resources/ai/`.
2. No `electron/main.cjs`, inicie o servidor na abertura (`child_process.spawn`, porta local só em `127.0.0.1`) e encerre na saída.
3. No `preload.cjs`, exponha `window.native.ai(prompt)` que faz o `fetch` ao servidor local (o jogo não precisa de CORS nem de chave).
4. No jogo, o `CONFIG.NPC_AI` já tem o formato da chamada (hoje Ollama em `localhost:11434`); a Yasmin/Gustavo usariam o mesmo canal para **falas** e para escolher **intenções** (seguir, esperar, ir para casa, brigar, entrar no carro), sempre de forma assíncrona (1–8 s por resposta).
5. Requisitos do PC: ~6–8 GB de RAM livre; com GPU, as respostas caem para ~1 s.

## 9. Checklist resumido
- [ ] Vite + dependências locais, jogo abre sem internet
- [ ] `index.html` limpo (sem importmap/CDN e sem a `comprarRoupa` antiga)
- [ ] Electron abre o `dist/` com a GPU de alto desempenho
- [ ] SaveSystem em arquivo + versão do save
- [ ] Menu de gráficos com presets + Pointer Lock + Sair
- [ ] Modelos com Draco/KTX2; FBX convertidos; arquivos duplicados removidos
- [ ] 60 FPS medidos em GPU média
- [ ] Ícone, título e instalador NSIS assinado
- [ ] Licenças dos assets confirmadas
- [ ] (Steam) AppID, steamworks.js, Cloud, conquistas, depots, página da loja

## 10. Esforço estimado
| Etapa | Esforço |
|---|---|
| 1. Vite / sem CDN | 2–4 h |
| 2. Electron + instalador | 3–6 h |
| 3. Saves em arquivo | 3–5 h |
| 4. Opções de desktop (gráficos, pointer lock, sair) | 6–10 h |
| 5. Compressão de assets e performance | 8–20 h |
| 6. Assinatura + Steam | 1–3 dias (mais a espera de revisão da Valve) |
| 8.1 IA local embutida (llama.cpp) | 1–2 dias |
| Física em Worker + Rapier | 3–6 dias |
| WebGPU (trocar o renderer e revisar os shaders próprios) | 1–2 semanas |
