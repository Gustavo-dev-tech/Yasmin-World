import * as THREE from 'three';

export class OrbitCameraRig {
  constructor(camera, domElement) {
    this.camera = camera;
    this.domElement = domElement;
    this.yaw = 0;
    this.pitch = THREE.MathUtils.degToRad(20);
    this.distance = 8.0;

    this.minPitch = THREE.MathUtils.degToRad(-45);
    this.normalMaxPitch = THREE.MathUtils.degToRad(85);
    this.editorMaxPitch = THREE.MathUtils.degToRad(89.5);
    this.maxPitch = this.normalMaxPitch;

    this.minDistance = 1.0;
    this.normalMaxDistance = 48.0;
    this.editorMaxDistance = 25000.0; // Super distância (25 km) para visão total
    this.maxDistance = this.normalMaxDistance;

    this.editorMode = false;

    this.yawSpeed = 0.006;
    this.pitchSpeed = 0.006;
    this.lastInputT = 0;       // último giro manual (o carro só realinha a câmera depois de um tempo)
    this.pinchZoomSpeed = 0.05;
    this.target = new THREE.Vector3();

    // ---- câmera de tiro estilo GTA (sobre o ombro direito) -----------------------------
    // shoulderTarget: arma sacada (0/1) · aimTarget: mirando com o botão direito (0/1)
    // scopeTarget: luneta (sniper). O WeaponSystem escreve estes alvos a cada quadro.
    this.shoulderTarget = 0;
    this.aimTarget = 0;
    this.scopeTarget = 0;
    this.scopeFov = 15;          // campo de visão da luneta (o WeaponSystem troca pelos níveis de zoom)
    this.onScopeWheel = null;    // (dir) => void   rodinha com a luneta
    this.shoulder = 0;
    this.aim = 0;
    this.scope = 0;
    this.baseFov = camera ? camera.fov : 60;
    this.shake = 0;            // tremor (explosões)
    this.recoil = 0;           // coice vertical acumulado (rad), volta sozinho
    this.sensitivityScale = 1; // mirando: mouse mais preciso
    this.lookTarget = new THREE.Vector3();
    this.pointers = [];
    this.prevPinchDistance = null;
    this._lastX = 0;
    this._lastY = 0;
    this._bindEvents();
  }

  setEditorMode(enabled) {
    enabled = !!enabled;
    if (this.editorMode === enabled) return;
    this.editorMode = enabled;

    if (enabled) {
      this.maxDistance = this.editorMaxDistance;
      this.maxPitch = this.editorMaxPitch;
      if (this.camera && this.camera.far < 60000) {
        this.camera.far = 60000;
        this.camera.updateProjectionMatrix();
      }
    } else {
      this.maxDistance = this.normalMaxDistance;
      this.maxPitch = this.normalMaxPitch;
      this.distance = THREE.MathUtils.clamp(this.distance, this.minDistance, this.maxDistance);
      this.pitch = THREE.MathUtils.clamp(this.pitch, this.minPitch, this.maxPitch);
    }
  }

  _isOverJoystick(target) {
    return !!(target && target.closest && target.closest('#joystick-zone'));
  }

  _bindEvents() {
    const onDown = (e) => {
      if (this._isOverJoystick(e.target)) return;
      const existingPointer = this.pointers.find((p) => p.id === e.pointerId);
      if (!existingPointer) {
        this.pointers.push({ id: e.pointerId, x: e.clientX, y: e.clientY });
      }
      if (this.pointers.length === 1) {
        this._lastX = e.clientX;
        this._lastY = e.clientY;
      } else if (this.pointers.length === 2) {
        const dx = this.pointers[0].x - this.pointers[1].x;
        const dy = this.pointers[0].y - this.pointers[1].y;
        this.prevPinchDistance = Math.hypot(dx, dy);
      }
    };

    const onMove = (e) => {
      const pointer = this.pointers.find((p) => p.id === e.pointerId);
      if (!pointer) return;
      pointer.x = e.clientX;
      pointer.y = e.clientY;

      if (this.pointers.length === 1) {
        const deltaX = e.clientX - this._lastX;
        const deltaY = e.clientY - this._lastY;
        this._lastX = e.clientX;
        this._lastY = e.clientY;

        if (this.inputLocked) return; // roda de armas aberta: o mouse escolhe a arma
        if (deltaX || deltaY) this.lastInputT = typeof performance !== 'undefined' ? performance.now() : Date.now();
        this.yaw -= deltaX * this.yawSpeed * this.sensitivityScale;
        this.pitch = THREE.MathUtils.clamp(
          this.pitch - deltaY * this.pitchSpeed * this.sensitivityScale,
          this.minPitch,
          this.maxPitch
        );
      } else if (this.pointers.length === 2) {
        const dx = this.pointers[0].x - this.pointers[1].x;
        const dy = this.pointers[0].y - this.pointers[1].y;
        const currentPinchDistance = Math.hypot(dx, dy);

        if (this.prevPinchDistance !== null) {
          const pinchDelta = this.prevPinchDistance - currentPinchDistance;
          const step = Math.max(0.5, this.distance * 0.025) * pinchDelta * this.pinchZoomSpeed;
          this.distance = THREE.MathUtils.clamp(
            this.distance + step,
            this.minDistance,
            this.maxDistance
          );
        }
        this.prevPinchDistance = currentPinchDistance;
      }
    };

    const onUp = (e) => {
      this.pointers = this.pointers.filter((p) => p.id !== e.pointerId);
      if (this.pointers.length === 1) {
        this._lastX = this.pointers[0].x;
        this._lastY = this.pointers[0].y;
      } else if (this.pointers.length < 2) {
        this.prevPinchDistance = null;
      }
    };

    this.domElement.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);

    this.domElement.addEventListener('wheel', (e) => {
      if (typeof window !== 'undefined' && window.game?.roads) {
        this.setEditorMode(!!window.game.roads.isEditing);
      }
      const dir = Math.sign(e.deltaY);
      // mirando com a luneta: a rodinha troca o zoom da luneta (WeaponSystem), não a distância
      if (!this.editorMode && this.scope > 0.5 && this.onScopeWheel) { this.onScopeWheel(dir); return; }
      const factor = this.editorMode ? 0.22 : 0.08;
      const propStep = this.distance * factor;
      const minStep = this.editorMode ? 2.5 : 0.5;
      const deltaDist = dir * Math.max(propStep, minStep);

      this.distance = THREE.MathUtils.clamp(
        this.distance + deltaDist,
        this.minDistance,
        this.maxDistance
      );
    }, { passive: true });
  }

  update(playerPosition, delta) {
    if (typeof window !== 'undefined' && window.game?.roads) {
      this.setEditorMode(!!window.game.roads.isEditing);
    }

    const zoomFactor = 1 - THREE.MathUtils.clamp(
      (this.distance - this.minDistance) / (this.normalMaxDistance - this.minDistance),
      0,
      1
    );

    const targetHeight = this.editorMode
      ? 0.2
      : THREE.MathUtils.lerp(1.05, 1.18, zoomFactor);

    // modo tiro: suaviza as transições (entrar/sair da mira em ~0,2 s)
    const k = 1 - Math.pow(0.0001, Math.max(delta, 0.001));
    this.shoulder += (this.shoulderTarget - this.shoulder) * k;
    this.aim += (this.aimTarget - this.aim) * k;
    this.scope += (this.scopeTarget - this.scope) * k;
    const combat = this.editorMode ? 0 : Math.max(this.shoulder, this.aim);

    const focusPoint = playerPosition.clone().add(new THREE.Vector3(0, THREE.MathUtils.lerp(targetHeight, 1.5, combat), 0));
    const lerpAlpha = 1 - Math.pow(0.001, delta);
    this.target.lerp(focusPoint, combat > 0.01 ? 1 - Math.pow(0.00001, delta) : lerpAlpha);

    // GTA: com arma a câmera chega perto e vai para o ombro direito (o personagem fica à
    // esquerda e a mira no centro, então dá para ver o tiro sair da arma).
    const combatDist = THREE.MathUtils.lerp(3.4, THREE.MathUtils.lerp(2.05, 1.7, this.scope), this.aim);
    let dist = THREE.MathUtils.lerp(this.distance, Math.min(this.distance, combatDist), combat);
    // dentro de casa: a câmera não atravessa as paredes (quem estiver "dentro" liga o gancho)
    if (typeof this.capDistance === 'function' && !this.editorMode) {
      const cp = Math.cos(this.pitch), dir = this._capDir || (this._capDir = new THREE.Vector3());
      dir.set(cp * Math.sin(this.yaw), Math.sin(this.pitch), cp * Math.cos(this.yaw));
      const cap = this.capDistance(this.target, dir, dist);
      if (Number.isFinite(cap)) dist = Math.max(0.35, Math.min(dist, cap));
    }
    const side = THREE.MathUtils.lerp(0, THREE.MathUtils.lerp(0.5, 0.62, this.aim), combat);
    if (this.recoil > 0) this.recoil = Math.max(0, this.recoil - delta * 0.9);
    const pitch = THREE.MathUtils.clamp(this.pitch - this.recoil * 0.35, this.minPitch, this.maxPitch);

    const horizontalR = dist * Math.cos(pitch);
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw); // direita da câmera
    let x = this.target.x + horizontalR * Math.sin(this.yaw) + rx * side;
    let z = this.target.z + horizontalR * Math.cos(this.yaw) + rz * side;

    let y = this.target.y + dist * Math.sin(pitch);
    // nunca abaixo do piso real (o main.js liga getGroundHeight ao terreno da cidade)
    const ground = typeof this.getGroundHeight === 'function' ? this.getGroundHeight(x, z) : 0;
    y = Math.max((Number.isFinite(ground) ? ground : 0) + 0.4, y);

    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - delta * 1.6);
      const s = this.shake * this.shake * 0.35;
      x += (Math.random() - 0.5) * s; y += (Math.random() - 0.5) * s; z += (Math.random() - 0.5) * s;
    }
    this.camera.position.set(x, y, z);
    this.lookTarget.set(this.target.x + rx * side, this.target.y, this.target.z + rz * side);
    this.camera.lookAt(this.lookTarget);

    // zoom ao mirar (e luneta do rifle de precisão)
    // scopeFov: nível de zoom da luneta (WeaponSystem: SCOPE_ZOOM), suavizado
    this._scopeFov = this._scopeFov === undefined ? this.scopeFov : this._scopeFov + (this.scopeFov - this._scopeFov) * Math.min(1, k * 1.6);
    const fov = THREE.MathUtils.lerp(this.baseFov, THREE.MathUtils.lerp(this.baseFov * 0.8, this._scopeFov, this.scope), this.aim);
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    // com mais zoom a mira anda mais devagar (proporcional ao campo de visão, como no GTA V)
    const scopeSens = THREE.MathUtils.clamp(this._scopeFov / 68, 0.06, 0.4);
    this.sensitivityScale = THREE.MathUtils.lerp(1, THREE.MathUtils.lerp(0.6, scopeSens, this.scope), this.aim);
  }

  /** Direção "para onde a câmera olha" no plano (o corpo vira para cá ao mirar). */
  facingYaw() {
    return Math.atan2(-Math.sin(this.yaw), -Math.cos(this.yaw));
  }
}