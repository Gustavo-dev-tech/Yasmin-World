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
    this.pinchZoomSpeed = 0.05;
    this.target = new THREE.Vector3();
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

        this.yaw -= deltaX * this.yawSpeed;
        this.pitch = THREE.MathUtils.clamp(
          this.pitch - deltaY * this.pitchSpeed,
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

    const focusPoint = playerPosition.clone().add(new THREE.Vector3(0, targetHeight, 0));
    const lerpAlpha = 1 - Math.pow(0.001, delta);
    this.target.lerp(focusPoint, lerpAlpha);

    const horizontalR = this.distance * Math.cos(this.pitch);
    const x = this.target.x + horizontalR * Math.sin(this.yaw);
    const z = this.target.z + horizontalR * Math.cos(this.yaw);

    let y = this.target.y + this.distance * Math.sin(this.pitch);
    y = Math.max(0.4, y);

    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.target);
  }
}