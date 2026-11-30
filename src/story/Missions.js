import * as THREE from 'three';
import { CAFE, CHESS, PLAYER_STOOL, VALERIO_STOOL } from '../world/Cafe.js';

// =============================================================================
// Missions — missões JOGÁVEIS do roteiro (Ato I)
// -----------------------------------------------------------------------------
// 1-1 Reunião de Paz: no café da Praça Central, E na mesa de xadrez -> o personagem senta
//     (pose por IK), câmera em 1ª pessoa de frente para Dom Valério, conversa com 2 respostas
//     opostas em cada fala. Termina com: "Kael mandou limpar a praça. Vocês não deviam ter vindo."
// 1-2 O Massacre da Praça: três SUVs pretas invadem a calçada, mercenários descem atirando nos
//     civis e no jogador. Câmera lenta: o personagem chuta a mesa (escudo) e pega a pistola.
//     Elimine os mercenários, pegue a Twister 300 e fuja (300 m) com mais mercenários atirando.
// Morrer = MISSÃO FRACASSADA (volta ao café e aperta E para tentar de novo).
// =============================================================================

// banquinho da mesa de xadrez: quadril sobre o assento, mãos sobre a mesa, pés no chão
const CHAIR = {
  kind: 'chair',
  seat: [0, 0.56, 0],
  hands: [[0.2, 0.86, 0.6], [-0.2, 0.86, 0.6]],
  feet: [[0.13, 0.09, 0.38], [-0.13, 0.09, 0.38]],
};

const VALERIO_TALK = [
  { line: 'Então vocês são o casal que anda causando na minha cidade. Sentem. Sabem jogar xadrez?',
    a: { tone: 'Calmo', text: 'Sabemos. Mas viemos falar de negócios, não de jogo.', reply: 'Negócios. Gosto de gente direta. Mexa uma peça enquanto conversamos.' },
    b: { tone: 'Ameaçador', text: 'Viemos pelo dinheiro. Guarda esse tabuleiro.', reply: 'Cuidado com o tom. Eu ainda estou sendo educado.' } },
  { line: 'O Sindicato da Coroa controla o porto, a polícia e cada esquina. O General Kael quer saber de que lado vocês estão.',
    a: { tone: 'Diplomático', text: 'Do nosso lado. Mas podemos ser úteis ao Kael.', reply: 'Úteis... É o que todos dizem antes de sumir no rio.' },
    b: { tone: 'Desafiador', text: 'Do lado que derrubar o Kael.', reply: 'Hm. Corajosos. Ou idiotas. Logo vamos descobrir.' } },
];

export class MissionDirector {
  /**
   * @param o { story, dialogue, cafe, enemies, vehicles, weapons, player, playerHealth, moto, npcs, minimap, camera, seat }
   */
  constructor(o = {}) {
    Object.assign(this, o);
    this.active = null;            // id da missão rodando
    this.phase = null;
    this.t = 0;
    this.timeScale = 1;            // câmera lenta da missão (chute na mesa)
    this.cinematic = null;         // câmera em 1ª pessoa: { eye: Vector3, look: Vector3 }
    this.choices = {};
    this._slowT = 0;
    this._buildDOM();
  }

  /** Sentado na mesa de xadrez: o main.js não mexe no personagem nem libera armas. */
  get controlsPlayer() { return !!this._seated; }

  // ------------------------------------------------------------------- HUD
  _buildDOM() {
    if (typeof document === 'undefined' || !document.body) return;
    const ban = document.createElement('div');
    ban.id = 'mission-banner';
    ban.innerHTML = '<div class="mb-top"></div><div class="mb-title"></div><div class="mb-sub"></div>';
    document.body.appendChild(ban);
    const fade = document.createElement('div');
    fade.id = 'mission-fade';
    document.body.appendChild(fade);
    const obj = document.createElement('div');
    obj.id = 'mission-obj';
    document.body.appendChild(obj);
    this.bannerEl = ban; this.fadeEl = fade; this.objEl = obj;
  }

  banner(top, title, sub = '', kind = '') {
    this.lastBanner = { top, title, sub, kind };
    if (!this.bannerEl) return;
    this.bannerEl.className = kind;
    this.bannerEl.querySelector('.mb-top').textContent = top;
    this.bannerEl.querySelector('.mb-title').textContent = title;
    this.bannerEl.querySelector('.mb-sub').textContent = sub;
    this.bannerEl.classList.remove('on');
    void this.bannerEl.offsetWidth;
    this.bannerEl.classList.add('on');
  }

  objective(text) {
    this.lastObjective = text;
    if (!this.objEl) return;
    this.objEl.textContent = text || '';
    this.objEl.style.display = text ? 'block' : 'none';
  }

  async fade(on, ms = 500) {
    if (this.fadeEl) this.fadeEl.classList.toggle('on', on);
    await new Promise((r) => setTimeout(r, ms / (this.speed || 1)));
  }

  // --------------------------------------------------------------- início
  /** Tecla E: começa a missão atual se o jogador estiver no marcador. */
  tryStart() {
    if (this.active || !this.story) return false;
    const m = this.story.current();
    if (!m) return false;
    const pp = this.player.group.position;
    if ((m.id === '1-1' || m.id === '1-2') && Math.hypot(pp.x - PLAYER_STOOL.x, pp.z - (PLAYER_STOOL.z - 0.6)) < 3.2) {
      if (m.id === '1-1') this.startMeeting(); else this.startAmbush(true);
      return true;
    }
    return false;
  }

  // ======================================================== 1-1 Reunião de Paz
  async startMeeting() {
    this.active = '1-1';
    this.phase = 'sentando';
    this.banner('ATO I · BATISMO DE SANGUE', 'Reunião de Paz', 'Dom Valério espera na mesa de xadrez.');
    if (this.weapons) this.weapons.drawn = false;
    await this.fade(true, 450);
    this._sit(true);
    await this.fade(false, 450);
    this.phase = 'conversa';
    this.objective('Converse com Dom Valério.');
    this.dialogue.open();
    for (let i = 0; i < VALERIO_TALK.length; i++) {
      const s = VALERIO_TALK[i];
      await this.dialogue.say('Dom Valério', s.line);
      const k = await this.dialogue.choose([s.a, s.b], { timeout: 16, defaultIndex: 0 });
      const ans = k === 1 ? s.b : s.a;
      this.choices[`valerio${i}`] = k === 1 ? 'b' : 'a';
      await this.dialogue.say(this._name(), ans.text, Math.min(4.5, 1.2 + ans.text.length * 0.045));
      await this.dialogue.say('Dom Valério', ans.reply);
    }
    this.phase = 'ameaca';
    await this.dialogue.say('Dom Valério', '(olha o relógio e sorri, frio) Kael mandou limpar a praça. Vocês não deviam ter vindo.', 4.2);
    this.dialogue.close();
    this.story.complete('1-1');
    this.active = null;
    this.startAmbush(false);
  }

  _name() { return this.getPlayerName ? this.getPlayerName() : 'Você'; }

  /** Senta / levanta o personagem no banquinho da mesa de xadrez. */
  _sit(on) {
    const pl = this.player;
    if (on) {
      if (pl.body) { pl.body.collisionFilterGroup = 0; pl.body.collisionFilterMask = 0; pl.body.velocity.set(0, 0, 0); }
      pl.setInput && pl.setInput(0, 0, 0, false);
      this._seated = true;
    } else {
      this._seated = false;
      if (pl.body) { pl.body.collisionFilterGroup = 3; pl.body.collisionFilterMask = -1; }
      const y = this.cafe ? this.cafe.base : 0;
      if (pl.placeAt) pl.placeAt(PLAYER_STOOL.x - 0.7, y, PLAYER_STOOL.z - 0.9);
      pl.group.quaternion.identity();
      pl.group.rotation.set(0, PLAYER_STOOL.yaw, 0);
      if (pl.animator) { pl.animator.currentActionName = null; pl.animator.resumeState(false, false); }
      this.cinematic = null;
    }
  }

  /** Mantém o personagem sentado e a câmera nos olhos dele (chamar todo quadro). */
  _applySeat() {
    if (!this._seated || !this.seat) return;
    const res = this.seat.pose('cadeira', CHAIR);
    const pl = this.player;
    const y = this.cafe ? this.cafe.base : 0;
    const M = new THREE.Matrix4().compose(new THREE.Vector3(PLAYER_STOOL.x, y, PLAYER_STOOL.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), PLAYER_STOOL.yaw), new THREE.Vector3(1, 1, 1));
    if (res) {
      pl.group.position.copy(res.groupLocal).applyMatrix4(M);
      pl.group.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), PLAYER_STOOL.yaw);
      this.seat.apply(res, 1);
    } else {
      pl.group.position.set(PLAYER_STOOL.x, y, PLAYER_STOOL.z);
    }
    if (pl.body) { pl.body.position.set(pl.group.position.x, pl.group.position.y + 1, pl.group.position.z); pl.body.velocity.set(0, 0, 0); }
    // 1ª pessoa: olhos do personagem olhando para Dom Valério
    pl.group.updateMatrixWorld(true);
    const head = this.seat._bones && this.seat._bones.head;
    const eye = head ? head.getWorldPosition(new THREE.Vector3()) : pl.group.position.clone().add(new THREE.Vector3(0, 1.25, 0));
    eye.add(new THREE.Vector3(0, 0.07, 0.13));
    const vy = this.cafe ? this.cafe.valerio.position.y : y;
    this.cinematic = { eye, look: new THREE.Vector3(VALERIO_STOOL.x, vy + 1.38, VALERIO_STOOL.z) };
  }

  applyCamera(camera) {
    if (!this.cinematic || !camera) return false;
    camera.position.copy(this.cinematic.eye);
    camera.lookAt(this.cinematic.look);
    return true;
  }

  // ================================================== 1-2 O Massacre da Praça
  async startAmbush(retry) {
    this.active = '1-2';
    this.phase = 'suvs';
    this.t = 0;
    this._dead = false;
    this._kills0 = this.enemies ? this.enemies.kills : 0;
    if (retry) {
      this.banner('ATO I · BATISMO DE SANGUE', 'O Massacre da Praça', 'Sobreviva à emboscada.');
      await this.fade(true, 300);
      this._sit(true);
      await this.fade(false, 300);
    }
    this.objective('Fique atento...');
    // três SUVs pretas vindo pela avenida leste, direto para a calçada do café
    const targets = [[54.5, 14.5, -2.3], [62.5, 16.5, -1.7], [70.5, 14.5, -1.1]];
    this.suvs = [];
    targets.forEach(([tx, tz], i) => {
      const v = this.vehicles && this.vehicles.spawn('suv', 150 + i * 14, -3.2 - (i % 2) * 2, -Math.PI / 2, {
        role: 'mission', keep: true, color: 0x0b0b0c, label: 'SUV do Sindicato',
        driver: { skin: 0xc68642, hair: 0x111111, shirt: 0x2b2f33, pants: 0x1e2226, shoes: 0x111111, height: 1.04 },
      });
      if (!v) return;
      v.speed = 16;
      v.script = { x: tx, z: tz, speed: 19, stopDist: 2.2, onArrive: () => this._unload(v, i) };
      this.suvs.push(v);
    });
    if (this.npcs) this.npcs.reportThreat({ x: CAFE.x, z: CAFE.z }, 30, 'gunshot');
    this._mercs = 0;
  }

  /** SUV parou: portas abrem e os mercenários descem atirando. */
  _unload(v, i) {
    if (!this.enemies || this.active !== '1-2') return;
    v.doorLT = 1; v.doorRT = 1;
    const T = v.T;
    for (let k = 0; k < 4; k++) {
      const side = k % 2 ? -1 : 1;
      const p = new THREE.Vector3(side * (T.W / 2 + 0.7), 0, 0.6 - Math.floor(k / 2) * 1.4).applyMatrix4(v.matrix);
      const e = this.enemies.spawn('mercenario', p.x, p.z, v.yaw, { hostile: true, tag: 'm12', killCivilians: 14, gun: k === 3 ? 'submetralhadora' : 'fuzil' });
      if (e) this._mercs++;
    }
    v.driver = null;
    if (this.cafe) this.cafe.setValerioVisible(false);
    if (this.phase === 'suvs') this._kick();
  }

  /** Câmera lenta: chuta a mesa de xadrez (escudo), levanta e pega a pistola. */
  _kick() {
    this.phase = 'chute';
    this._slowT = 2.6;
    this._kickT = 0;
    this._sit(false);
    if (this.weapons) {
      this.weapons.give('pistola', { silent: true });
      this.weapons.addAmmo('pistola', 45);
      this.weapons.equip('pistola');
      this.weapons.drawn = true;
    }
    this.banner('', 'CÂMERA LENTA', 'Você chutou a mesa e pegou a pistola!', 'slow');
    setTimeout(() => { if (this.active === '1-2') this.phase = 'tiroteio'; }, 900);
  }

  // ================================================================= update
  update(dt, realDt, ctx = {}) {
    if (this._seated) this._applySeat();
    // câmera lenta suave
    if (this._slowT > 0) {
      this._slowT -= realDt;
      this.timeScale += (0.22 - this.timeScale) * Math.min(1, realDt * 8);
      if (this.cafe) { this._kickT = Math.min(1, (this._kickT || 0) + realDt * 2.4); this.cafe.setTableKicked(this._kickT); }
    } else {
      this.timeScale += (1 - this.timeScale) * Math.min(1, realDt * 4);
    }
    if (this.active !== '1-2') return;
    this.t += dt;
    const alive = this.enemies ? this.enemies.aliveCount('m12') : 0;
    const killed = Math.max(0, this._mercs - alive);
    if (this.phase === 'suvs') {
      this.objective('Fique atento...');
      // segurança: se alguma SUV travar no caminho, ela "chega" assim mesmo
      if (this.t > 9) for (let i = 0; i < this.suvs.length; i++) { const v = this.suvs[i]; if (v.script && !v.script.done) { v.script.done = true; this._unload(v, i); } }
    } else if (this.phase === 'chute' || this.phase === 'tiroteio') {
      this.objective(`Elimine os mercenários (${killed}/${this._mercs}).`);
      if (this._mercs > 0 && alive === 0 && this.phase === 'tiroteio') {
        this.phase = 'fuga';
        this.banner('', 'Praça limpa', 'Pegue a Twister 300 e fuja!');
        // a moto fica estacionada na calçada da praça, perto do café
        const m = this.moto;
        if (m && m.group && !m.isMounted && Math.hypot(m.group.position.x - CAFE.x, m.group.position.z - CAFE.z) > 30) {
          m.group.position.set(CAFE.x - 12, m.getGroundHeight ? m.getGroundHeight(CAFE.x - 12, CAFE.z - 9) : 0.2, CAFE.z - 9);
          m.group.rotation.y = -Math.PI / 2;
        }
      }
    } else if (this.phase === 'fuga') {
      const onBike = this.moto && this.moto.isMounted;
      if (!onBike) this.objective('Suba na Twister 300 🏍️ (ícone azul no radar).');
      else {
        if (!this._chasers) {
          this._chasers = true;
          // reforços chegando: atiram na moto
          for (let k = 0; k < 3; k++) {
            const a = (k / 3) * Math.PI * 2;
            this.enemies.spawn('mercenario', CAFE.x + Math.cos(a) * 10, CAFE.z - 8 + Math.sin(a) * 4, 0, { hostile: true, tag: 'm12b', gun: 'fuzil' });
          }
        }
        const p = this.moto.group.position;
        const d = Math.hypot(p.x - CAFE.x, p.z - CAFE.z);
        this.objective(`Fuja da praça! (${Math.min(300, Math.round(d))}/300 m)`);
        if (d > 300) this._success();
      }
    }
  }

  _success() {
    this.banner('MISSÃO CONCLUÍDA', 'O Massacre da Praça', '+ $1.500 · Vocês sobreviveram. Agora é guerra.', 'ok');
    if (this.onReward) this.onReward(1500);
    this.story.complete('1-2');   // antes da limpeza: Valério não volta para a mesa
    this._cleanup(false);
    this.objective('');
  }

  /** Jogador morreu durante a missão. */
  onPlayerDeath() {
    if (!this.active) return;
    const id = this.active;
    this.banner('MISSÃO FRACASSADA', id === '1-1' ? 'Reunião de Paz' : 'O Massacre da Praça', 'Volte ao café da Praça e aperte E para tentar de novo.', 'fail');
    this._cleanup(true);
    this.objective('');
  }

  _cleanup(failed) {
    if (this._seated) this._sit(false);
    this.cinematic = null;
    this.timeScale = 1;
    this._slowT = 0;
    // (os reforços também saem: sem isso eles perseguiriam o jogador pela cidade para sempre)
    if (this.enemies) { this.enemies.clearTag('m12'); this.enemies.clearTag('m12b'); }
    for (const v of this.suvs || []) { v.script = null; v.keep = false; v.role = 'free'; v.doorLT = v.doorRT = 0; }
    this.suvs = [];
    if (this.cafe) { this.cafe.setValerioVisible(failed || this.story.current()?.id === '1-2'); this.cafe.setTableKicked(0); }
    this._chasers = false;
    this.active = null;
    this.phase = null;
    if (this.dialogue && this.dialogue.isOpen) this.dialogue.close();
  }
}
