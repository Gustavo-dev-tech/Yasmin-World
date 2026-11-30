import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as CANNON from 'cannon-es';
import { CONFIG } from '../config.js';
import { CharacterAnimator } from './CharacterAnimator.js';
import { WardrobeManager } from './WardrobeManager.js';
import { Freefall } from './Freefall.js';

export class CharacterController {
  constructor({
    scene,
    physics,
    debug,
    modelUrl,
    walkAnimationUrl = null,
    position = new THREE.Vector3(),
    radius = 0.48,
    height = 1.75,
    speed = 1.75,
    runSpeed = null,
  }) {
    this.scene = scene;
    this.physics = physics;
    this.debug = debug;
    this.height = height;
    this.radius = radius;
    this.defaultModelUrl = modelUrl;

    this.speed = speed;
    this.baseSpeed = speed;
    this.runSpeed = runSpeed ?? CONFIG.PLAYER_RUN_SPEED ?? speed * 2.6;
    this.speedMultiplier = 1;      // armas/IA podem reduzir (ex.: mirando anda mais devagar)
    this.faceYawOverride = null;   // mirando: o corpo vira para a câmera (WeaponSystem)

    this.group = new THREE.Group();
    this.group.position.copy(position);
    this.scene.add(this.group);

    this.model = null;
    this.loader = new GLTFLoader();

    this.animator = new CharacterAnimator(this.loader);
    this.wardrobe = new WardrobeManager(this);

    this.velocity = new THREE.Vector3();
    this.isMoving = false;
    this.isRunning = false;
    this.ready = false;
    this.idleTimer = 0;

    this._initPhysics(position);
    this._setupCollisionDetection();
    // queda livre de verdade (sem andar no ar; pose de queda/paraquedista; ver Freefall.js)
    this.fall = new Freefall(this);
    this._load(modelUrl, walkAnimationUrl);
  }

  get actions() { return this.animator.actions; }
  get mixer() { return this.animator.mixer; }
  /** Caindo de verdade (salto do helicóptero, beirada de prédio). */
  get inFreefall() { return !!(this.fall && this.fall.on); }
  /** O VehicleSystem liga ao saltar do helicóptero: entra na queda livre no próximo quadro. */
  set forceFreefall(v) { if (this.fall) this.fall.forced = !!v; }
  get forceFreefall() { return !!(this.fall && this.fall.forced); }

  _initPhysics(position) {
    if (!this.physics || !this.physics.world) return;

    const radius = this.radius;
    const height = this.height - radius * 2;

    const sphereShape = new CANNON.Sphere(radius);
    const cylinderShape = new CANNON.Cylinder(radius, radius, height, 16);

    this.body = new CANNON.Body({
      mass: 70,
      fixedRotation: true,
      linearDamping: 0.9,
      position: new CANNON.Vec3(position.x, position.y + this.height / 2, position.z),
    });

    this.body.addShape(sphereShape, new CANNON.Vec3(0, height / 2, 0));
    this.body.addShape(cylinderShape, new CANNON.Vec3(0, 0, 0));
    this.body.addShape(sphereShape, new CANNON.Vec3(0, -height / 2, 0));

    this.physics.world.addBody(this.body);

    // A velocidade horizontal é reaplicada ANTES de cada sub-passo da física. Antes ela só era
    // escrita 1x por quadro e o amortecimento (linearDamping) a reduzia de forma diferente
    // conforme o FPS (a 9 FPS o personagem andava ~16% mais devagar que a 60 FPS).
    this._wantVel = { x: 0, z: 0, active: false, t: 0 };
    this.physics.world.addEventListener('preStep', () => {
      // só enquanto o próprio controlador está ativo (montado na moto/dragão ele não roda)
      if (!this._wantVel.active || performance.now() - this._wantVel.t > 150) return;
      this.body.velocity.x = this._wantVel.x;
      this.body.velocity.z = this._wantVel.z;
    });
  }

  /** Coloca o personagem em pé no chão (sem queda ao nascer). */
  placeAt(x, groundY, z) {
    if (this.fall && this.fall.on) this.fall.end(false);   // teleporte/renascer: acabou a queda
    const y = groundY + this.height / 2 + 0.02;
    if (this.body) {
      this.body.position.set(x, y, z);
      this.body.previousPosition.set(x, y, z);
      this.body.interpolatedPosition.set(x, y, z);
      this.body.velocity.set(0, 0, 0);
    }
    this.group.position.set(x, groundY + 0.02, z);
  }

  _setupCollisionDetection() {
    this.body.addEventListener('collide', (event) => {
      if (!this.ready || this.animator.isStunned) return;
      // em queda livre o pouso é tratado pelo Freefall (dano pela velocidade + animação)
      if (this.fall && this.fall.on) return;

      const contact = event.contact;
      const relativeVelocity = Math.abs(contact.getImpactVelocityAlongNormal());
      // só batida contra o CHÃO (normal vertical). Antes qualquer parede a mais de 2 m/s
      // derrubava o personagem — correndo a 7 m/s ele tropeçaria em tudo.
      if (Math.abs(contact.ni.y) < 0.6) return;

      // Recuo caso caia muito forte no chão
      if (relativeVelocity > 7.0 && this.actions['falling']) {
        const recoilDir = this.velocity.clone().negate().normalize();
        if (recoilDir.lengthSq() < 0.1) {
          recoilDir.set(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.group.rotation.y);
        }

        const recoilDistance = 0.6;
        this.body.position.x += recoilDir.x * recoilDistance;
        this.body.position.z += recoilDir.z * recoilDistance;
        this.body.velocity.set(0, 0, 0);

        this.triggerFall();
      }
    });
  }

  triggerFall() {
    if (this.animator.isStunned) return;

    this.animator.isStunned = true;
    this.animator.isSpecialActionPlaying = true;

    this.velocity.set(0, 0, 0);
    this.body.velocity.set(0, 0, 0);

    if (this.model) this.model.position.set(0, 0, 0);
    this.animator.fadeTo('falling', 0.1);

    setTimeout(() => {
      this.animator.isStunned = false;
      this.animator.isSpecialActionPlaying = false;
      this.idleTimer = 0;
      if (this.model) this.model.position.set(0, 0, 0);
    }, 2200);
  }

  async _load(modelUrl, walkAnimationUrl) {
    try {
      const gltf = await this.loader.loadAsync(modelUrl);
      this.model = gltf.scene;
      this.debug?.dumpModel(gltf, modelUrl);

      this.wardrobe.prepareMaterials(this.model);
      this.wardrobe.fitModel(this.model, this.height);
      this.group.add(this.model);

      this.animator.bindModel(this.model);

      // Rodada 13: todas as animações (locomoção + golpes, pulo, danças, comemorações, beijo)
      // carregam em paralelo; GLB e FBX (CharacterAnimator.loadAnimationClips)
      const all = { ...(CONFIG.ANIMATIONS || {}), ...(CONFIG.EXTRA_ANIMATIONS || {}) };
      if (walkAnimationUrl && !all.walk) all.walk = walkAnimationUrl;
      await Promise.all(Object.entries(all).filter(([, url]) => url).map(([key, url]) => this.animator.loadSingleAnimation(key, url)));

      this.ready = true;
    } catch (err) {
      console.error('[CharacterController] Erro ao carregar personagem:', err);
    }
  }

  async changeOutfit(modeloKey) {
    return this.wardrobe.changeOutfit(modeloKey);
  }

  async equipHelmet(helmetKey) {
    return this.wardrobe.equipHelmet(helmetKey);
  }

  playTrigger(actionName) {
    if (this.wardrobe.isSwapping) return;
    this.animator.playTrigger(actionName);
  }

  /**
   * Rodada 13: pulo (Espaço · B no controle sem arma). Só no chão; ~1,1 m de altura, com a
   * animação "Jump (correndo)" do Mixamo. Retorna true se pulou.
   */
  jump() {
    if (!this.ready || !this.body || this.animator.isStunned || this.inFreefall) return false;
    const now = performance.now();
    if (now - (this._jumpAt || 0) < 900) return false;
    const fall = this.fall;
    const h = fall && fall.heightAboveGround ? fall.heightAboveGround() : 0;
    if (h > 0.35 || Math.abs(this.body.velocity.y) > 1.5) return false;
    this._jumpAt = now;
    this.body.velocity.y = 4.7;
    this.body.wakeUp && this.body.wakeUp();
    this.playOneShot('jump', { timeScale: 1.15, lockS: 0.75 });
    return true;
  }

  setInput(forward, right, camYaw, isRunning = false) {
    if (this.animator.isStunned) {
      this.velocity.set(0, 0, 0);
      this.isMoving = false;
      this.isRunning = false;
      return;
    }

    const dirX = -forward * Math.sin(camYaw) + right * Math.cos(camYaw);
    const dirZ = -forward * Math.cos(camYaw) - right * Math.sin(camYaw);

    this.velocity.set(dirX, 0, dirZ);
    if (this.velocity.lengthSq() > 1) this.velocity.normalize();

    this.isMoving = this.velocity.lengthSq() > 0.0001;
    this.isRunning = isRunning && this.isMoving;

    if (this.isMoving) {
      this.idleTimer = 0;
      // andar cancela danças/comemorações; pulo, golpes e beijo terminam antes (actionLockUntil)
      if (!(performance.now() < (this.actionLockUntil || 0))) this.animator.isSpecialActionPlaying = false;
    }
  }

  /**
   * Toca um clipe de uma vez (golpe, pulo, beijo) travando a locomoção por `lockS` segundos.
   * Retorna a duração do clipe (s) ou 0 se não existir.
   */
  playOneShot(name, { lockS = null, timeScale = 1, fade = 0.08 } = {}) {
    const a = this.actions[name];
    if (!a || !this.ready || this.animator.isStunned) return 0;
    a.timeScale = timeScale;
    this.animator.currentActionName = this.animator.currentActionName === name ? null : this.animator.currentActionName;
    this.animator.isSpecialActionPlaying = true;
    this.animator.fadeTo(name, fade);
    const dur = a.getClip().duration / timeScale;
    this.actionLockUntil = performance.now() + (lockS ?? dur) * 1000;
    return dur;
  }

  update(delta) {
    if (!this.ready || this.wardrobe.isSwapping) return;

    // caindo de verdade: física de queda + pose; nada de caminhada (nem de "andar no ar")
    if (this.fall && this.fall.update(delta)) return;

    if (this.animator.isStunned) {
      // atordoado: não anda, mas a gravidade continua (antes o corpo ficava parado no ar)
      this.body.velocity.set(0, Math.min(0, this.body.velocity.y), 0);
      this.velocity.set(0, 0, 0);
      this._wantVel.active = false;
      this.animator.update(delta);
      this.group.position.set(this.body.position.x, this.body.position.y - this.height / 2, this.body.position.z);
      return;
    }

    if (this.isMoving) this.body.wakeUp();

    // ==========================================
    // 1. DETECÇÃO DE ESCADA / INCLINAÇÃO
    // ==========================================
    let isOnSlope = false;
    if (this.physics && this.physics.world) {
      this.physics.world.contacts.forEach((contact) => {
        if (contact.bi === this.body || contact.bj === this.body) {
          const normal = contact.bi === this.body ? contact.ni.clone().negate() : contact.ni;
          const r = contact.bi === this.body ? contact.ri : contact.rj;   // centro do corpo -> ponto de contato
          // Rampa/degrau só se o contato estiver SOB OS PÉS (até a canela) e a normal apontar
          // bem para cima. Antes qualquer contato inclinado contava (quina de parede, coluna,
          // porta da delegacia): o personagem "escalava" o prédio e caía lá de cima.
          if (normal.y > 0.35 && normal.y < 0.95 && r && r.y < -this.height / 2 + 0.45) {
            isOnSlope = true;
          }
        }
      });
    }

    const currentSpeed = (this.isRunning ? this.runSpeed : this.baseSpeed) * this.speedMultiplier;
    this.body.velocity.x = this.velocity.x * currentSpeed;
    this.body.velocity.z = this.velocity.z * currentSpeed;
    this._wantVel.x = this.body.velocity.x;
    this._wantVel.z = this.body.velocity.z;
    this._wantVel.active = true;
    this._wantVel.t = performance.now();

    // ==========================================
    // 2. IMPULSO SUAVE DE SUBIDA (Evita o travamento físico)
    // ==========================================
    if (this.isMoving && isOnSlope) {
      this.body.velocity.y = currentSpeed * 0.45;
    }

    // Move o Mesh Visual colado no Body da Física
    this.group.position.set(this.body.position.x, this.body.position.y - this.height / 2, this.body.position.z);

    if (this.faceYawOverride !== null && this.faceYawOverride !== undefined) {
      // mirando: o corpo fica de frente para a câmera e o jogador anda de lado (strafe)
      let diff = this.faceYawOverride - this.group.rotation.y;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.group.rotation.y += diff * Math.min(delta * 14, 1);
    } else if (this.isMoving) {
      const targetRot = Math.atan2(this.velocity.x, this.velocity.z);
      let diff = targetRot - this.group.rotation.y;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.group.rotation.y += diff * Math.min(delta * 12, 1);
    }

    // passo sincronizado com a velocidade (sem "patinar" e sem perna acelerada)
    const animName = this.animator.currentActionName;
    if (animName === 'walk' || animName === 'run') {
      const ref = animName === 'run' ? (CONFIG.RUN_ANIM_SPEED || 4.2) : (CONFIG.WALK_ANIM_SPEED || 1.45);
      const a = this.actions[animName];
      if (a) a.timeScale = THREE.MathUtils.clamp(currentSpeed / ref, 0.55, 1.9);
    }

    // ==========================================
    // 3. ANIMAÇÃO DINÂMICA TIPO GTA V
    // ==========================================
    if (!this.animator.isSpecialActionPlaying) {
      if (this.isMoving) {
        // Se estiver subindo a rampa e a animação stairs.fbx estiver configurada
        if (isOnSlope && this.actions['stairs']) {
          this.animator.fadeTo('stairs', 0.2);
        } else if (this.isRunning && this.actions['run']) {
          this.animator.fadeTo('run', 0.15);
        } else if (this.actions['walk']) {
          this.animator.fadeTo('walk', 0.15);
        }
      } else {
        this.idleTimer += delta;

        if (this.idleTimer > 10 && this.actions['idle_dwarf']) {
          this.animator.fadeTo('idle_dwarf', 0.3);
        } else if (this.idleTimer <= 10) {
          if (this.actions['idle']) {
            this.animator.fadeTo('idle', 0.2);
          } else {
            if (this.animator.currentActionName) {
              this.actions[this.animator.currentActionName].fadeOut(0.2);
              this.animator.currentActionName = null;
            }
            this.animator.applyRestPose();
          }
        }
      }
    }

    this.animator.update(delta);
  }
}