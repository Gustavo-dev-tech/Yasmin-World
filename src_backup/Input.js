export class Input {
  constructor() {
    this.keys = { w: false, a: false, s: false, d: false, shift: false };
    this.joystick = { x: 0, y: 0 };
    this.prevButtons = [];

    this.currentMode = null;
    this.joystickZone = document.getElementById('joystick-zone');
    
    // NOVO: O Input agora TRAVA no controle exato que o jogador escolher
    this.activePadIndex = null; 

    this._initKeyboard();
    this._initTouchJoystick();
    this._initGamepadEvents();
  }

  setMode(mode) {
    if (this.currentMode === mode) return;
    this.currentMode = mode;
    console.log('[Input] Dispositivo ativo agora:', mode);

    if (this.joystickZone) {
      if (mode === 'touch') {
        this.joystickZone.style.opacity = '1';
        this.joystickZone.style.pointerEvents = 'auto';
      } else {
        this.joystickZone.style.opacity = '0';
        this.joystickZone.style.pointerEvents = 'none';
      }
    }
  }

  _normalizeKey(e) {
    const k = (e.key || '').toLowerCase();
    const c = (e.code || '').toLowerCase();
    if (k === 'w' || c === 'keyw' || k === 'arrowup' || c === 'arrowup') return 'w';
    if (k === 's' || c === 'keys' || k === 'arrowdown' || c === 'arrowdown') return 's';
    if (k === 'a' || c === 'keya' || k === 'arrowleft' || c === 'arrowleft') return 'a';
    if (k === 'd' || c === 'keyd' || k === 'arrowright' || c === 'arrowright') return 'd';
    if (k === 'shift' || c.includes('shift')) return 'shift';
    return null;
  }

  _initKeyboard() {
    window.addEventListener('keydown', (e) => {
      this.setMode('keyboard');
      const mapped = this._normalizeKey(e);
      if (mapped) {
        this.keys[mapped] = true;
        if (e.ctrlKey || e.altKey || e.key.startsWith('Arrow')) e.preventDefault();
      }
      const k = (e.key || '').toLowerCase();
      if ((e.ctrlKey || e.altKey) && (k === 'e' || k === 'f' || k === 'g')) e.preventDefault();
    }, { passive: false });

    window.addEventListener('keyup', (e) => {
      const mapped = this._normalizeKey(e);
      if (mapped) this.keys[mapped] = false;
    });

    window.addEventListener('blur', () => {
      this.keys = { w: false, a: false, s: false, d: false, shift: false };
    });
  }

  _initTouchJoystick() {
    if (!this.joystickZone) return;

    let knob = this.joystickZone.querySelector('.knob');
    if (!knob) {
      knob = document.createElement('div');
      knob.className = 'knob';
      knob.style.cssText = 'width:50px; height:50px; background:rgba(255,255,255,0.7); border-radius:50%; position:absolute; top:50%; left:50%; transform:translate(-50%, -50%); pointer-events:none; transition:transform 0.2s ease-out;';
      this.joystickZone.style.cssText = 'position:relative; background:rgba(0,0,0,0.2); border-radius:50%;';
      this.joystickZone.appendChild(knob);
    }

    let isDragging = false, maxRadius = 0, centerX = 0, centerY = 0;

    const onStart = (e) => {
      this.setMode('touch');
      isDragging = true;
      const rect = this.joystickZone.getBoundingClientRect();
      centerX = rect.left + rect.width / 2;
      centerY = rect.top + rect.height / 2;
      maxRadius = (rect.width / 2) || 60;
      onMove(e);
    };

    const onMove = (e) => {
      if (!isDragging) return;
      if (e.cancelable) e.preventDefault();
      knob.style.transition = 'none';
      const touch = e.touches[0];
      let dx = touch.clientX - centerX, dy = touch.clientY - centerY;
      const dist = Math.hypot(dx, dy);
      if (dist > maxRadius) { dx = (dx / dist) * maxRadius; dy = (dy / dist) * maxRadius; }
      this.joystick.x = dx / maxRadius;
      this.joystick.y = dy / maxRadius;
      knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    };

    const onEnd = () => {
      isDragging = false;
      this.joystick.x = 0; this.joystick.y = 0;
      knob.style.transition = 'transform 0.2s ease-out';
      knob.style.transform = 'translate(-50%, -50%)';
    };

    document.addEventListener('touchstart', (e) => { if (e.touches && e.touches.length > 0) this.setMode('touch'); }, { passive: true });
    this.joystickZone.addEventListener('touchstart', onStart, { passive: false });
    this.joystickZone.addEventListener('touchmove', onMove, { passive: false });
    this.joystickZone.addEventListener('touchend', onEnd);
    this.joystickZone.addEventListener('touchcancel', onEnd);
  }

  // ==========================================
  // CONTROLE DO XBOX (GAMEPAD)
  // ==========================================
  _initGamepadEvents() {
    window.addEventListener("gamepadconnected", (e) => {
      console.log(`🎮 [Input] Sistema detectou conexão física: "${e.gamepad.id}" (Slot ${e.gamepad.index})`);
    });

    window.addEventListener("gamepaddisconnected", (e) => {
      console.log(`🔌 [Input] Gamepad DESCONECTADO: "${e.gamepad.id}"`);
      if (this.activePadIndex === e.gamepad.index) {
        this.activePadIndex = null;
        this.setMode('keyboard');
      }
    });
  }

  getGamepad() {
    const gamepads = navigator.getGamepads ? navigator.getGamepads() : [];
    
    // 1. Se já travamos em um controle que está sendo usado, mantém ele.
    if (this.activePadIndex !== null) {
      const pad = gamepads[this.activePadIndex];
      if (pad && pad.connected) return pad;
      this.activePadIndex = null; 
    }

    // 2. Se ainda não temos um controle ativo, varre todos para ver qual o jogador está apertando.
    for (let i = 0; i < gamepads.length; i++) {
      const pad = gamepads[i];
      // Ignora sensores fantasmas (precisa ter no mínimo 4 botões para ser considerado um controle real)
      if (pad && pad.connected && pad.buttons && pad.buttons.length >= 4) {
        
        const isButtonPressed = pad.buttons.some(b => b.pressed || (b.value && b.value > 0.1));
        const isAxisMoved = pad.axes && pad.axes.some(a => Math.abs(a) > 0.2);

        // Assim que o jogador encostar no analógico ou apertar um botão, travamos neste slot!
        if (isButtonPressed || isAxisMoved) {
          console.log(`🎯 [Input] Controle Bluetooth ATIVADO no slot ${i}: ${pad.id}`);
          this.activePadIndex = i;
          return pad;
        }
      }
    }

    // 3. Fallback: Retorna o primeiro controle conectado para a UI saber que existe um
    for (let i = 0; i < gamepads.length; i++) {
      const pad = gamepads[i];
      if (pad && pad.connected && pad.buttons && pad.buttons.length >= 4) {
        return pad;
      }
    }

    return null;
  }

  getMovement() {
    let forward = 0, right = 0, isRunning = this.keys.shift;

    // 1. Teclado
    if (this.keys.w) forward += 1;
    if (this.keys.s) forward -= 1;
    if (this.keys.a) right -= 1;
    if (this.keys.d) right += 1;

    // 2. Touch
    if (this.joystick.y !== 0) forward = -this.joystick.y;
    if (this.joystick.x !== 0) right = this.joystick.x;

    // 3. Controle
    const pad = this.getGamepad();
    if (pad) {
      const ax0 = Math.abs(pad.axes[0]) > 0.2 ? pad.axes[0] : 0; // Analógico Esquerdo X
      const ax1 = Math.abs(pad.axes[1]) > 0.2 ? pad.axes[1] : 0; // Analógico Esquerdo Y

      // Captura movimento das Setas (D-Pad) do Xbox via Bluetooth
      const dpadUp = pad.buttons[12]?.pressed ? 1 : 0;
      const dpadDown = pad.buttons[13]?.pressed ? 1 : 0;
      const dpadLeft = pad.buttons[14]?.pressed ? 1 : 0;
      const dpadRight = pad.buttons[15]?.pressed ? 1 : 0;

      if (ax0 !== 0 || ax1 !== 0 || dpadUp || dpadDown || dpadLeft || dpadRight || pad.buttons.some(b => b && b.pressed)) {
        this.setMode('gamepad');
      }

      forward -= ax1;
      forward += dpadUp;
      forward -= dpadDown;

      right += ax0;
      right -= dpadLeft;
      right += dpadRight;

      // Corrida (Botão A [0], LT/RT [6,7] ou Clicar no analógico [10,11])
      if (pad.buttons[0]?.pressed || pad.buttons[6]?.pressed || pad.buttons[7]?.pressed || pad.buttons[10]?.pressed) {
        isRunning = true;
      }
    }

    // Normaliza
    const len = Math.hypot(forward, right);
    if (len > 1.0) { forward /= len; right /= len; }

    return { forward, right, isRunning };
  }

  getGamepadState() {
    const pad = this.getGamepad();
    if (!pad) return null;

    const state = {
      // Analógico Direito = Controle de Câmera
      camX: Math.abs(pad.axes[2]) > 0.2 ? pad.axes[2] : 0,
      camY: Math.abs(pad.axes[3]) > 0.2 ? pad.axes[3] : 0,
      
      // Botões de Ação
      btnA: this._isButtonPressed(pad, 0),
      btnB: this._isButtonPressed(pad, 1),
      btnX: this._isButtonPressed(pad, 2),
      btnY: this._isButtonPressed(pad, 3),
      btnStart: this._isButtonPressed(pad, 9)
    };

    // Armazena o clique atual para não disparar ações repetidas
    this.prevButtons = pad.buttons.map(b => b && b.pressed);
    return state;
  }

  _isButtonPressed(pad, index) {
    if (!pad.buttons || !pad.buttons[index]) return false;
    const isPressed = pad.buttons[index].pressed;
    const wasPressed = this.prevButtons[index] || false;
    return isPressed && !wasPressed;
  }
}