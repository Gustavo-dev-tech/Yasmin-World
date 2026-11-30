import * as THREE from 'three';
import GUI from 'lil-gui';
import { MainMenu } from './MainMenu.js';
import { PauseMenu } from './PauseMenu.js';

export class UIManager {
  constructor({ player, dragon, moto, dogs, loja, input, orbitCamera, water, ground, dayNight, castle, escada }) {
    this.player = player;
    this.dragon = dragon;
    this.moto = moto;
    this.dogs = dogs;
    this.loja = loja;
    this.input = input;
    this.orbitCamera = orbitCamera;
    this.water = water;
    this.ground = ground;
    this.dayNight = dayNight;
    
    this.castle = castle;
    this.escada = escada;

    this.isGameStarted = false;
    this.lastPadTime = 0;
    this.currentCharacterId = 'yasmin';

    // Elementos do DOM
    this.uiContainer = document.getElementById('ui-container');
    this.actionsPanel = document.getElementById('actions-panel');
    this.modalControls = document.getElementById('modal-controls');
    this.charSelectDiv = document.getElementById('character-select-menu');
    this.mainMenuDiv = document.getElementById('main-menu');
    this.btnMount = document.getElementById('btn-mount');
    this.btnRide = document.getElementById('btn-ride');
    this.btnHeadlight = document.getElementById('btn-headlight');

    // Cria automaticamente os botões de Chamar Dragão e Buzina se não existirem no index.html
    this._ensureExtraHUDButtons();

    if (this.uiContainer) this.uiContainer.classList.add('hidden');
    if (this.actionsPanel) this.actionsPanel.classList.add('hidden');

    this._initTopLoadingBar();
    this._initMenus();
    this._initWaterGUI();
    this._bindEvents();
  }

  get isPaused() {
    return this.pauseMenu ? this.pauseMenu.isPaused : false;
  }

  // =========================================================================
  // CRIA OS BOTÕES DE CHAMAR DRAGÃO E BUZINA DA MOTO NO HUD AUTOMATICAMENTE
  // =========================================================================
  _ensureExtraHUDButtons() {
    if (!this.actionsPanel) return;

    // 1. Botão de Chamar o Dragão (C)
    this.btnSummonDragon = document.getElementById('btn-summon-dragon');
    if (!this.btnSummonDragon) {
      this.btnSummonDragon = document.createElement('button');
      this.btnSummonDragon.id = 'btn-summon-dragon';
      this.btnSummonDragon.className = this.btnMount ? this.btnMount.className : 'action-btn hidden';
      this.btnSummonDragon.classList.add('hidden');
      this.btnSummonDragon.innerText = '🐉 Chamar Dragão (C)';
      this.actionsPanel.appendChild(this.btnSummonDragon);
    }

    // 2. Botão de Buzina da Moto (H)
    this.btnHorn = document.getElementById('btn-horn');
    if (!this.btnHorn) {
      this.btnHorn = document.createElement('button');
      this.btnHorn.id = 'btn-horn';
      this.btnHorn.className = this.btnHeadlight ? this.btnHeadlight.className : 'action-btn hidden';
      this.btnHorn.classList.add('hidden');
      this.btnHorn.innerText = '🔊 Buzinar (H)';
      this.actionsPanel.appendChild(this.btnHorn);
    }
  }

  // =========================================================================
  // BARRA DE CARREGAMENTO SUPERIOR (SEM DESCRIÇÃO / APENAS VISUAL)
  // =========================================================================
  _initTopLoadingBar() {
    const barContainer = document.createElement('div');
    barContainer.id = 'top-loading-bar-container';
    barContainer.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 5px;
      background: rgba(255, 255, 255, 0.08);
      z-index: 99999;
      pointer-events: none;
      transition: opacity 0.5s ease;
      opacity: 1;
    `;

    const barFill = document.createElement('div');
    barFill.id = 'top-loading-bar-fill';
    barFill.style.cssText = `
      width: 5%;
      height: 100%;
      background: linear-gradient(90deg, #00f2fe 0%, #4facfe 50%, #ffd700 100%);
      box-shadow: 0 0 12px rgba(79, 172, 254, 0.9), 0 0 6px rgba(255, 215, 0, 0.8);
      transition: width 0.25s ease-out;
    `;

    barContainer.appendChild(barFill);
    document.body.appendChild(barContainer);

    this.loadingBarContainer = barContainer;
    this.loadingBarFill = barFill;
    this.isWorldLoaded = false;

    // O carregamento inicial é mostrado pela LoadingScreen (src/ui/LoadingScreen.js), que é dona
    // dos callbacks do THREE.DefaultLoadingManager. Esta barra fina só aparece em trocas de roupa.
    barContainer.style.opacity = '0';
  }

  showLoadingBar(percent) {
    if (!this.loadingBarContainer || !this.loadingBarFill) return;
    this.loadingBarContainer.style.opacity = '1';
    this.loadingBarFill.style.width = `${percent}%`;
  }

  hideLoadingBar() {
    if (!this.loadingBarContainer || !this.loadingBarFill) return;
    this.loadingBarFill.style.width = '100%';
    setTimeout(() => {
      this.loadingBarContainer.style.opacity = '0';
    }, 350);
  }

  _initMenus() {
    this.pauseMenu = new PauseMenu({
      onResume: () => console.log('[Game] Jogo Retomado'),
      onOpenControls: () => {
        if (this.modalControls) this.modalControls.classList.remove('hidden');
      },
      onMainMenu: () => {
        this.isGameStarted = false;
        this.pauseMenu.canPause = false;
        this.mainMenu.show();
        document.body.classList.add('nd-menu-open');
        if (this.uiContainer) this.uiContainer.classList.add('hidden');
        if (this.actionsPanel) this.actionsPanel.classList.add('hidden');
      }
    });

    this.mainMenu = new MainMenu({
      onStartGame: () => {
        if (this.charSelect) this.charSelect.open();          // tela nova (src/ui/CharacterSelect.js)
        else if (this.charSelectDiv) this.charSelectDiv.classList.remove('hidden');
      }
    });
  }

  // =========================================================================
  // GUI DO MUNDO — Oceano (ondas), Dia/Noite (hora) e Castelo/Escada  [Tecla G]
  // =========================================================================
  _initWaterGUI() {
    if (this.waterGui) return;                 // idempotente
    if (!this.water && !this.escada) return;

    this.waterGui = new GUI({ title: '🌍 Mundo, Oceano & Castelo (Tecla G)' });
    this._waterGuiHidden = false;

    // Fica acima de qualquer outra GUI que nasça no mesmo canto (ex.: a do CityGenerator).
    this.waterGui.domElement.style.zIndex = '1002';

    // Cada seção é isolada: se uma falhar, as outras continuam aparecendo.
    if (this.water) {
      if (typeof this.water.attachGUI === 'function') {
        try {
          this.water.attachGUI(this.waterGui, this.dayNight); // ondas + hora do dia
        } catch (err) {
          console.error('[UIManager] Falha em water.attachGUI():', err);
        }
      } else {
        console.warn('[UIManager] WaterSystem não possui attachGUI(gui, dayNight) — seção de oceano/horário ignorada.');
      }
    }

    if (this.escada) {
      if (typeof this.escada.attachGUI === 'function') {
        try {
          this.escada.attachGUI(this.waterGui); // castelo + escada
        } catch (err) {
          console.error('[UIManager] Falha em escada.attachGUI():', err);
        }
      } else {
        console.warn('[UIManager] Escada não possui attachGUI(gui) — seção do castelo ignorada.');
      }
    }

    this.waterGui.close(); // começa recolhida (clique no título para expandir) — tecla G esconde/mostra
  }

  _toggleWaterGUI() {
    if (!this.waterGui) return;
    this._waterGuiHidden = !this._waterGuiHidden;
    if (this._waterGuiHidden) this.waterGui.hide();
    else this.waterGui.show();
  }

  //window.selectCharacter

  async _waitForPlayerReady() {
    if (this.player && this.player.ready) return;
    this.showLoadingBar(65);
    await new Promise((resolve) => {
      const check = setInterval(() => {
        if (this.player && this.player.ready) {
          clearInterval(check);
          resolve();
        }
      }, 60);
    });
  }

  _bindEvents() {
    window.addEventListener('roupaComprada', async (e) => {
      const outfit = e.detail;
      if (this.player && this.player.ready) {
        const feedback = document.getElementById('shop-feedback');
        if (feedback) feedback.innerText = 'Equipando...';

        this.showLoadingBar(40);
        await this.player.changeOutfit(outfit);
        this.hideLoadingBar();

        if (feedback) {
          feedback.innerText = 'Item equipado!';
          setTimeout(() => { feedback.innerText = ''; }, 1500);
        }
        this.loja.close();
      }
    });

    if (this.btnMount) {
      this.btnMount.addEventListener('click', () => {
        if (this.dragon && !this.moto.isMounted) {
          this.dragon.toggleMount(this.player, this.dogs);
        }
      });
    }

    // Clique no botão de Chamar o Dragão
    if (this.btnSummonDragon) {
      this.btnSummonDragon.addEventListener('click', () => {
        if (this.dragon && this.dragon.isLoaded && !this.dragon.isMounted && !this.moto.isMounted) {
          this.dragon.summon(this.player.group.position, this.orbitCamera.yaw);
        }
      });
    }

    if (this.btnRide) {
      this.btnRide.addEventListener('click', () => {
        if (this.moto && !this.dragon.isMounted) {
          this.moto.toggleMount(this.player, this.dogs);
        }
      });
    }

    if (this.btnHeadlight) {
      this.btnHeadlight.addEventListener('click', () => {
        if (this.moto && this.moto.isLoaded) {
          this.moto.toggleHeadlight();
        }
      });
    }

    // Botão de Buzina da Moto (Funciona segurando no mouse/celular ou dando um clique)
    if (this.btnHorn) {
      const startH = (e) => {
        e.preventDefault();
        if (this.moto && this.moto.isMounted) this.moto.startHorn();
      };
      const stopH = () => {
        if (this.moto) this.moto.stopHorn();
      };
      this.btnHorn.addEventListener('mousedown', startH);
      this.btnHorn.addEventListener('mouseup', stopH);
      this.btnHorn.addEventListener('mouseleave', stopH);
      this.btnHorn.addEventListener('touchstart', startH, { passive: false });
      this.btnHorn.addEventListener('touchend', stopH);
      this.btnHorn.addEventListener('touchcancel', stopH);
    }

    window.addEventListener('keydown', (e) => {
      const key = (e.key || '').toLowerCase();

      // Tecla G: mostra/esconde a GUI do Mundo (ignora se estiver digitando num campo da GUI)
      if (key === 'g' && !e.repeat && this.waterGui) {
        const tag = (e.target && e.target.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        this._toggleWaterGUI();
        return;
      }

      if (!this.isGameStarted || this.isPaused || this.loja.shopActive) return;

      const inCar = !!(this.vehicles && this.vehicles.controlsPlayer);

      // Tecla C: Chamar o Dragão
      if (key === 'c' && !inCar && this.dragon && this.dragon.isLoaded && !this.dragon.isMounted && !this.moto.isMounted) {
        this.dragon.summon(this.player.group.position, this.orbitCamera.yaw);
      }

      // Tecla E: entrar/sair de carros e motos do trânsito; montar/desmontar da Moto ou do Dragão
      if (key === 'e' && !e.repeat) {
        const activePos = this.moto?.isMounted
          ? this.moto.group.position
          : this.dragon?.isMounted
          ? this.dragon.group.position
          : this.player.group.position;

        // missão do roteiro no marcador (ex.: sentar na mesa de xadrez do café)
        if (!inCar && !this.moto?.isMounted && !this.dragon?.isMounted && this.missions && this.missions.tryStart()) return;

        // ações de contexto (portas, sofá, TV, cama, garagens, roda-gigante, parceiro): o main.js
        // compara com a porta do veículo mais perto antes de decidir (src/core/Interact.js)
        if (!inCar && !this.moto?.isMounted && !this.dragon?.isMounted && this.contextUse && this.contextUse()) return;

        // veículos (src/world/vehicles): sair do atual, ou entrar no mais perto (a moto Twister
        // ganha se estiver mais perto que a porta)
        if (this.vehicles && !this.moto?.isMounted && !this.dragon?.isMounted) {
          const motoDist = this.moto && this.moto.isLoaded ? this.player.group.position.distanceTo(this.moto.group.position) : Infinity;
          if (this.vehicles.handleUse({ motoDist: motoDist <= 4.5 ? motoDist : Infinity })) return;
        }

        if (this.moto && this.moto.isMounted) {
          this.moto.toggleMount(this.player, this.dogs);
          return;
        }
        if (this.dragon && this.dragon.isMounted) {
          this.dragon.toggleMount(this.player, this.dogs);
          return;
        }

        const distMoto = this.moto && this.moto.isLoaded ? activePos.distanceTo(this.moto.group.position) : Infinity;
        const distDragon = this.dragon && this.dragon.isLoaded ? activePos.distanceTo(this.dragon.group.position) : Infinity;

        if (distMoto <= 4.5 && distMoto <= distDragon) {
          this.moto.toggleMount(this.player, this.dogs);
        } else if (distDragon <= 12.0) {
          this.dragon.toggleMount(this.player, this.dogs);
        }
      }

      // Tecla F: Farol da Moto
      if (key === 'f' && !e.repeat && this.moto && this.moto.isLoaded && this.moto.isMounted) {
        this.moto.toggleHeadlight();
      }

      // Tecla H: Buzina da Moto (Segurar)
      if (key === 'h' && this.moto && this.moto.isLoaded && this.moto.isMounted) {
        this.moto.startHorn();
      }
    });

    window.addEventListener('keyup', (e) => {
      const key = (e.key || '').toLowerCase();
      if (key === 'h' && this.moto) {
        this.moto.stopHorn();
      }
    });

    window.selectCharacter = async (charId) => {
      const targetChar = (charId || 'yasmin').toLowerCase();

      await this._waitForPlayerReady();

      if (targetChar !== this.currentCharacterId) {
        this.showLoadingBar(50);
        await this.player.changeOutfit(targetChar);
        this.currentCharacterId = targetChar;
        this.hideLoadingBar();
      } else {
        this.hideLoadingBar();
      }

      if (this.charSelectDiv) this.charSelectDiv.classList.add('hidden');
      if (this.mainMenuDiv) this.mainMenuDiv.classList.add('hidden');
      document.body.classList.remove('nd-menu-open'); // painéis lil-gui (F2/G) voltam a aparecer

      this.isGameStarted = true;
      this.pauseMenu.canPause = true;

      if (this.uiContainer) this.uiContainer.classList.remove('hidden');
      if (this.actionsPanel) this.actionsPanel.classList.remove('hidden');

      window.focus();
      console.log(`[Game] Jogo Iniciado com: ${targetChar.toUpperCase()}!`);
    };

    window.triggerAnim = (animName) => {
      if ((this.dragon && this.dragon.isMounted) || (this.moto && this.moto.isMounted)) return;
      if (this.player && this.player.ready && !this.isPaused) {
        this.player.playTrigger(animName);
      }
    };
  }

  updateGamepad(elapsed, activePlayerPos) {
    const padState = this.input.getGamepadState();
    if (!padState) return;
    // ---- menus (antes do jogo): D-pad / analógico navegam, A escolhe, B volta
    if (!this.isGameStarted) { this._padMenus(elapsed, padState); return; }
    // ---- pausa: botão Menu (☰) abre/fecha; LB/RB ou D-pad ←/→ trocam a aba; B continua
    if (padState.btnStart && this.pauseMenu && this.pauseMenu.canPause && !(this.dialogue && this.dialogue.isOpen)) { this.pauseMenu.toggle(); return; }
    if (this.isPaused) {
      if (padState.btnB) this.pauseMenu.resume();
      else if (padState.btnLB || padState.dLeft) this.pauseMenu.cycleTab(-1);
      else if (padState.btnRB || padState.dRight) this.pauseMenu.cycleTab(1);
      return;
    }
    if (this.dialogue && this.dialogue.isOpen) return; // X/B escolhem a resposta da conversa
    const phoneOpen = !!this.input.captureArrows;          // celular aberto: D-pad/A/B são dele
    if (phoneOpen) {
      if (this._padHornOn && this.moto) { this.moto.stopHorn(); this._padHornOn = false; }
      return;
    }
    const onFoot = !(this.vehicles && this.vehicles.controlsPlayer) && !this.moto?.isMounted && !this.dragon?.isMounted;
    // mapa grande: clique do analógico direito (ou D-pad ← a pé)
    if (padState.btnRS || (padState.dLeft && onFoot && !(this.orbitCamera.scope > 0.5) && this.footShortcuts && this.footShortcuts())) {
      if (this.toggleMap) this.toggleMap();
      return;
    }
    if (this.mapOpen && this.mapOpen()) { if (padState.btnB) this.toggleMap(false); return; }

    // lojas (AURA e ARSENAL): analógico/D-pad ↑↓ escolhem, A compra, B sai
    const shop = this.loja.shopActive ? { sel: '.shop-btn, #btn-close-shop', close: () => this.loja.close() }
      : this.arsenal && this.arsenal.shopActive ? { sel: '#gun-shop-ui button', close: () => this.arsenal.close() } : null;
    if (shop) {
      const btns = Array.from(document.querySelectorAll(shop.sel));
      if (!btns.length) return;
      let idx = btns.findIndex((b) => b === document.activeElement);
      if (idx < 0) idx = Math.min(this._shopIdx || 0, btns.length - 1);
      const down = padState.dDown || ((padState.camY > 0.5 || padState.stickY > 0.5) && elapsed - this.lastPadTime > 0.2);
      const up = padState.dUp || ((padState.camY < -0.5 || padState.stickY < -0.5) && elapsed - this.lastPadTime > 0.2);
      if (down || up) {
        idx = (idx + (down ? 1 : -1) + btns.length) % btns.length;
        btns[idx].focus();
        this.lastPadTime = elapsed;
      }
      this._shopIdx = idx;
      if (padState.btnA) {
        btns[idx].click();
        // a ARSENAL redesenha a lista depois da compra: devolve o foco ao mesmo botão
        const again = Array.from(document.querySelectorAll(shop.sel));
        if (again[idx]) again[idx].focus();
      }
      if (padState.btnB) shop.close();
    } else {
      // a mira fica mais fina com zoom (a luneta reduz a sensibilidade, igual ao mouse)
      const sens = this.orbitCamera.sensitivityScale || 1;
      this.orbitCamera.yaw -= padState.camX * 0.05 * sens;
      // analógico direito para cima (eixo Y negativo) = olhar para cima (câmera desce, pitch diminui).
      // Vale a pé, mirando com arma e nos veículos (a mira usa a mesma câmera).
      if (padState.camX || padState.camY) this.orbitCamera.lastInputT = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this.orbitCamera.pitch = THREE.MathUtils.clamp(
        this.orbitCamera.pitch + padState.camY * 0.03 * sens,
        this.orbitCamera.minPitch,
        this.orbitCamera.maxPitch
      );

      if (padState.btnX) {
        const distMoto = this.moto && this.moto.isLoaded ? activePlayerPos.distanceTo(this.moto.group.position) : Infinity;
        const distDragon = this.dragon && this.dragon.isLoaded ? activePlayerPos.distanceTo(this.dragon.group.position) : Infinity;

        if (onFoot && this.missions && this.missions.tryStart()) {
          // missão do roteiro no marcador (igual ao E)
        } else if (onFoot && this.contextUse && this.contextUse()) {
          // ação de contexto (porta, sofá, cama, garagem...)
        } else if (this.vehicles && !this.moto?.isMounted && !this.dragon?.isMounted
          && this.vehicles.handleUse({ motoDist: distMoto <= 4.5 ? distMoto : Infinity })) {
          // entrou/saiu de um veículo do trânsito
        } else if (this.moto && (this.moto.isMounted || (distMoto <= 4.5 && !this.dragon.isMounted))) {
          this.moto.toggleMount(this.player, this.dogs);
        } else if (this.dragon && (this.dragon.isMounted || (distDragon <= 12.0 && !this.moto.isMounted))) {
          this.dragon.toggleMount(this.player, this.dogs);
        }
      }

      // Botão Y no Controle Xbox: Buzina se estiver na Moto, ou Chama o Dragão se estiver a pé!
      // (dentro de um carro o Y é a buzina do carro, tratada pelo VehicleSystem)
      // Moto Twister: segurar Y = buzina contínua (como o H); D-pad ↑ = farol
      if (this.moto && this.moto.isMounted) {
        if (padState.yHeld && !this._padHornOn) { this.moto.startHorn(); this._padHornOn = true; }
        else if (!padState.yHeld && this._padHornOn) { this.moto.stopHorn(); this._padHornOn = false; }
        if (padState.dUp) this.moto.toggleHeadlight();
      } else {
        if (this._padHornOn && this.moto) { this.moto.stopHorn(); this._padHornOn = false; }
        if (padState.btnY && !(this.vehicles && this.vehicles.controlsPlayer) && this.dragon && !this.dragon.isMounted && this.dragon.isLoaded) {
          this.dragon.summon(this.player.group.position, this.orbitCamera.yaw);
        }
      }

      // a pé: D-pad ↑ comemorar · ↓ dançar · → conversar (T) · ← mapa (acima)
      const scoped = this.orbitCamera.scope > 0.5;          // luneta: D-pad ↑↓ = zoom (WeaponSystem)
      if (onFoot && !scoped && this.footShortcuts && this.footShortcuts()) {
        if (padState.dUp) window.triggerAnim && window.triggerAnim('celebrate');
        else if (padState.dDown) window.triggerAnim && window.triggerAnim('dance');
        else if (padState.dRight && this.talk) this.talk();
      }
    }
  }

  /** Menu principal e escolha de personagem pelo controle. */
  _padMenus(elapsed, s) {
    const rep = elapsed - (this._menuPadT || 0) > 0.22;
    const vert = s.dUp ? -1 : s.dDown ? 1 : rep && s.stickY ? Math.sign(s.stickY) : 0;
    const horiz = s.dLeft ? -1 : s.dRight ? 1 : rep && s.stickX ? Math.sign(s.stickX) : 0;
    if (vert || horiz) this._menuPadT = elapsed;
    const cs = this.charSelect;
    if (cs && cs.isOpen) {
      if (horiz) cs.focus(cs.index + horiz);
      if (s.btnA || s.btnStart) cs.cards[cs.index] && cs.cards[cs.index].click();
      else if (s.btnB) cs.back();
      return;
    }
    const mm = this.mainMenu;
    if (mm && mm.isOpen && mm.pad) {
      if (vert) mm.pad(vert > 0 ? 'down' : 'up');
      if (s.btnA || s.btnStart) mm.pad('ok');
      else if (s.btnB) mm.pad('back');
    }
  }

  updateHUDButtons(activePlayerPos) {
    const actionBtns = this.actionsPanel
      ? this.actionsPanel.querySelectorAll(
          'button:not(#btn-mount):not(#btn-summon-dragon):not(#btn-ride):not(#btn-headlight):not(#btn-horn):not(#btn-pause)'
        )
      : [];

    // 1. Botões do Dragão (Montar vs Chamar Dragão)
    if (this.dragon && this.dragon.isLoaded) {
      const distDragon = activePlayerPos.distanceTo(this.dragon.group.position);

      if (this.dragon.isMounted) {
        if (this.btnMount) {
          this.btnMount.classList.remove('hidden');
          this.btnMount.innerText = '🛑 Desmontar (E / X)';
        }
        if (this.btnSummonDragon) this.btnSummonDragon.classList.add('hidden');
      } else if (!this.moto.isMounted && distDragon <= 12.0) {
        if (this.btnMount) {
          this.btnMount.classList.remove('hidden');
          this.btnMount.innerText = '🐉 Montar no Dragão (E / X)';
        }
        if (this.btnSummonDragon) this.btnSummonDragon.classList.add('hidden');
      } else if (!this.moto.isMounted) {
        if (this.btnMount) this.btnMount.classList.add('hidden');
        if (this.btnSummonDragon) {
          this.btnSummonDragon.classList.remove('hidden');
          this.btnSummonDragon.innerText = this.dragon.isSummoned
            ? '🐉 Dragão descendo...'
            : '🐉 Chamar Dragão (C)';
        }
      } else {
        if (this.btnMount) this.btnMount.classList.add('hidden');
        if (this.btnSummonDragon) this.btnSummonDragon.classList.add('hidden');
      }
    }

    // 2. Botões da Moto (Pilotar, Farol e Buzina)
    if (this.moto && this.moto.isLoaded && this.btnRide) {
      const distMoto = activePlayerPos.distanceTo(this.moto.group.position);
      if (this.moto.isMounted) {
        this.btnRide.classList.remove('hidden');
        this.btnRide.innerText = '🛑 Descer da Moto (E / X)';

        if (this.btnHeadlight) {
          this.btnHeadlight.classList.remove('hidden');
          this.btnHeadlight.innerText = this.moto.headlightOn ? '💡 Farol: ON (F)' : '💡 Farol: OFF (F)';
          this.btnHeadlight.style.borderColor = this.moto.headlightOn ? '#ffd700' : 'rgba(255,255,255,0.25)';
        }
        if (this.btnHorn) {
          this.btnHorn.classList.remove('hidden');
          this.btnHorn.style.borderColor = this.moto.isHonking ? '#00f2fe' : 'rgba(255,255,255,0.25)';
        }
      } else if (!this.dragon.isMounted && distMoto <= 4.5) {
        this.btnRide.classList.remove('hidden');
        this.btnRide.innerText = '🏍️ Pilotar (E / X)';
        if (this.btnHeadlight) this.btnHeadlight.classList.add('hidden');
        if (this.btnHorn) this.btnHorn.classList.add('hidden');
      } else {
        this.btnRide.classList.add('hidden');
        if (this.btnHeadlight) this.btnHeadlight.classList.add('hidden');
        if (this.btnHorn) this.btnHorn.classList.add('hidden');
      }
    }

    if (this.dragon.isMounted || this.moto.isMounted || (this.vehicles && this.vehicles.controlsPlayer)) {
      actionBtns.forEach((btn) => btn.classList.add('hidden'));
    } else {
      actionBtns.forEach((btn) => btn.classList.remove('hidden'));
    }
  }
}

//_initWaterGUI()