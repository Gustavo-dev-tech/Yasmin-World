import { PLACES } from './Story.js';

// =============================================================================
// Campaign (Rodada 14) — o resto da história JOGÁVEL (missões 1-3 a 5-1)
// -----------------------------------------------------------------------------
// Cada missão é uma lista de etapas usando os sistemas que o jogo já tem (gangues armadas,
// chefes, polícia, veículos, dia/noite). Tipos de etapa:
//   say    { who, text }                         fala na tela (legenda)
//   goto   { place | at, r, vehicle?, night? }   chegar a um lugar (a pé ou num veículo)
//   fight  { place | at, groups:[{team,n,gun,boss,name}], tag, ring }  derrotar todos
//   pay    { amount, what }                      pagar (se tiver o dinheiro)
//   car    { type, at }                          ganhar um carro (fica na rua, à sua espera)
//   race   { points:[{x,z}], time }              checkpoints de carro/moto contra o relógio
//   wanted { stars, then: 'evade' | 'reach', place? } ficar procurado(a) e despistar/chegar
//   survive{ t }                                 aguentar t segundos (com os inimigos da etapa)
// Morrer, ser preso(a) ou estourar o tempo = MISSÃO FRACASSADA (volte ao ⭐ e aperte E).
// =============================================================================

const P = (name) => PLACES[name];

/** Roteiro das missões jogáveis. Recompensa em $. */
export const CAMPAIGN = {
  '1-3': {
    title: 'A Vingança', reward: 6000, night: true,
    intro: 'Valério vendeu vocês para o Kael. Hoje à noite, a mansão dele cai.',
    steps: [
      { type: 'goto', place: 'mansao', r: 40, text: 'Vá até a mansão de Dom Valério (⭐ no radar).' },
      { type: 'say', who: 'Gustavo', text: 'Seguranças na porta. Ninguém sai daqui vivo para avisar o Kael.' },
      { type: 'fight', place: 'mansao', tag: 'c13a', ring: 16, groups: [{ team: 'guarda', n: 5 }], text: 'Elimine os seguranças da mansão' },
      { type: 'say', who: 'Dom Valério', text: 'Vocês?! Eu devia ter terminado o serviço na praça!' },
      { type: 'fight', place: 'mansao', tag: 'c13b', ring: 10, groups: [{ team: 'chefe', n: 1, name: 'Dom Valério' }, { team: 'guarda', n: 2 }], text: 'Derrote Dom Valério' },
      { type: 'say', who: 'Yasmin', text: 'O cofre era dele. Agora é nosso. A polícia vai chegar — vamos!' },
      { type: 'wanted', stars: 2, then: 'evade', text: 'A polícia ouviu os tiros: despiste a polícia' },
    ],
  },
  '2-1': {
    title: 'Um Lugar para Nós', reward: 1500,
    intro: 'Depois da mansão, vocês precisam sumir por uns dias. A casa nº 27 vira o esconderijo.',
    steps: [
      { type: 'goto', place: 'casa', r: 9, text: 'Vá para a Casa de Gustavo e Yasmin (🏠 no radar).' },
      { type: 'say', who: 'Yasmin', text: 'Aqui ninguém acha a gente. Polícia nenhuma entra no nosso lote.' },
      { type: 'say', who: 'Gustavo', text: 'Garagem, cama, geladeira... É o nosso QG agora.' },
    ],
  },
  '2-2': {
    title: 'Carro Novo', reward: 0,
    intro: 'Hector "Cicatriz" Varga só aceita rachar com quem tem um carro de verdade.',
    steps: [
      { type: 'goto', place: 'concessionaria', r: 14, text: 'Vá até a concessionária (⭐ no radar).' },
      { type: 'pay', amount: 8000, what: 'o Esportivo Faísca', text: 'Compre o Esportivo Faísca ($8.000)' },
      { type: 'car', kind: 'esportivo', text: 'Entre no seu Esportivo Faísca (E perto da porta)' },
      { type: 'say', who: 'Gustavo', text: 'Isso sim é carro. Hector vai engolir poeira na Orla.' },
    ],
  },
  '2-3': {
    title: 'Racha na Orla', reward: 5000,
    intro: 'Hector marcou o racha na Avenida da Orla. Passe pelos 6 pontos antes do tempo acabar.',
    steps: [
      { type: 'goto', at: { x: -260, z: 352 }, r: 14, vehicle: true, text: 'Leve um carro ou moto até a largada do racha (oeste da Avenida da Orla).' },
      { type: 'say', who: 'Hector', text: 'Se perder, o carro é meu. Valendo!' },
      { type: 'race', time: 50, points: [{ x: -160, z: 352 }, { x: -60, z: 352 }, { x: 40, z: 352 }, { x: 140, z: 352 }, { x: 240, z: 352 }, { x: 320, z: 352 }], text: 'Racha: passe pelos pontos' },
      { type: 'say', who: 'Hector', text: 'Sorte de principiante. Venham ao meu galpão... se tiverem coragem.' },
    ],
  },
  '2-4': {
    title: 'Cicatriz', reward: 8000,
    intro: 'Foram os fuzis do Hector que mataram os civis na praça. Ele paga hoje.',
    steps: [
      { type: 'goto', place: 'galpao', r: 35, text: 'Vá ao galpão de Hector nas docas (⭐ no radar).' },
      { type: 'fight', place: 'galpao', tag: 'c24a', ring: 15, groups: [{ team: 'vandalos', n: 6 }], text: 'Elimine os Vândalos de Hector' },
      { type: 'fight', place: 'galpao', tag: 'c24b', ring: 10, groups: [{ team: 'chefe', n: 1, name: 'Hector "Cicatriz" Varga' }, { team: 'vandalos', n: 3 }], text: 'Derrote Hector "Cicatriz" Varga' },
      { type: 'say', who: 'Yasmin', text: 'Nas coisas dele: a rota do armamento do Kael. Passa pelo cais da Capitã Serena.' },
    ],
  },
  '3-1': {
    title: 'Neblina no Cais', reward: 4000, night: true,
    intro: 'De noite e em silêncio: as sentinelas da Capitã Serena guardam o cais.',
    steps: [
      { type: 'goto', place: 'cais', r: 40, text: 'Chegue ao cais pela praia (⭐ no radar).' },
      { type: 'fight', place: 'cais', tag: 'c31', ring: 14, groups: [{ team: 'guarda', n: 4 }], text: 'Elimine as sentinelas do cais' },
      { type: 'say', who: 'Gustavo', text: 'Caixas com o brasão do Kael. Fuzis, granadas... A Serena está chegando.' },
    ],
  },
  '3-2': {
    title: 'Fogo no Píer', reward: 9000,
    intro: 'A Capitã Serena chegou com os homens de Kael. Ninguém sai do cais.',
    steps: [
      { type: 'goto', place: 'cais', r: 30, text: 'Volte ao cais (⭐ no radar).' },
      { type: 'fight', place: 'cais', tag: 'c32a', ring: 18, groups: [{ team: 'mercenario', n: 5 }], text: 'Sobreviva aos mercenários (1ª onda)' },
      { type: 'fight', place: 'cais', tag: 'c32b', ring: 18, groups: [{ team: 'mercenario', n: 4 }], text: 'Mais mercenários! (2ª onda)' },
      { type: 'fight', place: 'cais', tag: 'c32c', ring: 10, groups: [{ team: 'chefe', n: 1, name: 'Capitã Serena' }, { team: 'mercenario', n: 2 }], text: 'Detenha a Capitã Serena' },
      { type: 'say', who: 'Capitã Serena', text: 'Kael... está no castelo. Com o Dragão Ancestral acorrentado. Vocês não têm chance.' },
    ],
  },
  '4-1': {
    title: 'Estado de Sítio', reward: 10000,
    intro: 'Kael declarou estado de sítio: a polícia inteira está atrás de vocês.',
    steps: [
      // começa em casa (o QG): a travessia é da porta de casa até a Escada Gigante
      { type: 'goto', place: 'casa', r: 9, text: 'Vá para a Casa de Gustavo e Yasmin (🏠 no radar).' },
      { type: 'say', who: 'Gustavo', text: 'O rádio da polícia só fala da gente. Pega a arma, vamos para o castelo.' },
      { type: 'wanted', stars: 3, then: 'reach', place: 'escada', r: 25, text: 'Atravesse a cidade em guerra até a Escada Gigante' },
      { type: 'say', who: 'Yasmin', text: 'Chegamos. Lá em cima está o castelo.' },
    ],
  },
  '4-2': {
    title: 'A Subida', reward: 10000,
    intro: 'A Escada Gigante está tomada pelos mercenários de Kael.',
    steps: [
      { type: 'goto', place: 'escada', r: 30, text: 'Vá até a base da Escada Gigante (⭐ no radar).' },
      { type: 'fight', place: 'escada', tag: 'c42a', ring: 16, groups: [{ team: 'mercenario', n: 5 }], text: 'Abra caminho na escada (1ª barreira)' },
      { type: 'fight', place: 'escada', tag: 'c42b', ring: 16, groups: [{ team: 'mercenario', n: 5 }, { team: 'guarda', n: 2 }], text: 'Abra caminho na escada (2ª barreira)' },
    ],
  },
  '4-3': {
    title: 'O Despertar', reward: 25000,
    intro: 'O General Kael espera no castelo. Liberte o Dragão Ancestral.',
    steps: [
      { type: 'goto', place: 'escada', r: 14, text: 'Volte à base da Escada Gigante (⭐ no radar).' },
      { type: 'say', who: 'Yasmin', text: 'O portão está aberto. Lá dentro, só o Kael e a guarda dele.' },
      { type: 'goto', place: 'castelo', r: 22, text: 'Suba a escada e entre no pátio do castelo pelo portão.' },
      { type: 'say', who: 'General Kael', text: 'O casal da praça. Vieram morrer na frente do meu dragão?' },
      { type: 'fight', place: 'castelo', tag: 'c43a', ring: 18, groups: [{ team: 'mercenario', n: 6 }], text: 'Derrote a guarda de elite de Kael' },
      { type: 'fight', place: 'castelo', tag: 'c43b', ring: 12, groups: [{ team: 'chefe', n: 1, name: 'General Kael', hp: 900 }, { team: 'mercenario', n: 3 }], text: 'Derrote o General Kael' },
      { type: 'say', who: 'Gustavo', text: 'As correntes caíram. O dragão é livre — e está do nosso lado.' },
      { type: 'say', who: 'Yasmin', text: 'Nova Dracônia é nossa. Aperte C para chamar o dragão quando quiser.' },
    ],
  },
  '5-1': {
    title: 'Reis da Capital', reward: 50000,
    intro: 'O Sindicato da Coroa caiu. A cidade é de vocês.',
    steps: [
      { type: 'goto', place: 'cafe', r: 14, text: 'Volte ao Café da Praça, onde tudo começou.' },
      { type: 'say', who: 'Yasmin', text: 'Lembra da reunião de paz? Agora a mesa é nossa.' },
      { type: 'say', who: 'Gustavo', text: 'Reis da Capital. E isso é só o começo.' },
    ],
  },
};

const EVADE_MAX = 240;      // s para despistar / chegar procurado(a)

export class Campaign {
  /**
   * @param o { story, enemies, police, vehicles, player, playerHealth, minimap, dayNight, moto,
   *            banner(top,title,sub,kind), objective(text), toast(text), onReward(n), getMoney, addMoney,
   *            snap(x,z) -> {x,z} (ponto de rua perto), houseDoor() -> {x,z}, rand,
   *            blocked(x,z,y) -> bool (dentro de prédio/muro ou na água),
   *            area(place) -> { y, clamp:{x0,x1,z0,z1} } | null (pátio do castelo) }
   */
  constructor(o = {}) {
    Object.assign(this, o);
    this.rand = this.rand || Math.random;
    this.active = null;
    this.stepI = 0;
    this.t = 0;
    this.stepT = 0;
    this.stats = { started: 0, done: 0, failed: 0 };
  }

  has(id) { return !!CAMPAIGN[id]; }

  /** Onde a missão começa (o ⭐ do radar). */
  startPos(id) {
    const M = CAMPAIGN[id];
    if (!M) return null;
    const s = M.steps.find((st) => st.place || st.at) || {};
    return this._pos(s);
  }

  _pos(s) {
    if (!s) return null;
    if (s.at) return s.at;
    if (s.place === 'casa' && this.houseDoor) return this.houseDoor();
    const p = s.place && P(s.place);
    if (!p) return null;
    // (o ponto de rua mais perto não muda: calcula uma vez por lugar, não a cada quadro)
    const cache = this._posCache || (this._posCache = {});
    return cache[s.place] || (cache[s.place] = this.snap ? this.snap(p.x, p.z) : { x: p.x, z: p.z });
  }

  /** E no ⭐: começa a missão atual (o jogador precisa estar perto do início). */
  tryStart(pos) {
    if (this.active || !this.story) return false;
    const m = this.story.current();
    if (!m || !CAMPAIGN[m.id]) return false;
    const sp = this.startPos(m.id);
    if (!sp || !pos || Math.hypot(pos.x - sp.x, pos.z - sp.z) > 14) return false;
    this.start(m.id);
    return true;
  }

  start(id) {
    const M = CAMPAIGN[id];
    if (!M) return false;
    this.active = id;
    this.stepI = -1;
    this.t = 0;
    this.stats.started++;
    const m = this.story && this.story.allMissions().find((q) => q.id === id);
    this.banner && this.banner(m ? `ATO ${['', 'I', 'II', 'III', 'IV', 'V'][m.act.id] || m.act.id} · ${m.act.title.toUpperCase()}` : '', M.title, M.intro);
    if (M.night && this.dayNight && this.dayNight.time > 6 && this.dayNight.time < 19.5) {
      this.dayNight.time = 21.5;
      this.toast && this.toast('🌙 A missão acontece à noite...');
    }
    this._next();
    return true;
  }

  _next() {
    const M = CAMPAIGN[this.active];
    this.stepI++;
    this.stepT = 0;
    this.step = M.steps[this.stepI] || null;
    if (!this.step) { this._success(); return; }
    const s = this.step;
    if (s.type === 'say') {
      this.toast && this.toast(`🎬 ${s.who}: "${s.text}"`);
      this.objective && this.objective(`${s.who}: ${s.text}`);
    } else if (s.type === 'fight') {
      this._spawn(s);
    } else if (s.type === 'race') {
      this.raceI = 0;
      this._wp(s.points[0], 'Racha');
    } else if (s.type === 'wanted') {
      if (this.police) this.police.report(s.stars, s.then === 'reach' ? 'está sendo caçado(a) pelo Kael' : 'fez barulho demais', this.player.group.position);
      if (s.then === 'reach') this._wp(this._pos(s), 'Escada Gigante');
    } else if (s.type === 'goto') {
      this._wp(this._pos(s), CAMPAIGN[this.active].title);
    } else if (s.type === 'car') {
      this._giveCar(s);
    }
  }

  _wp(p, label) { if (p && this.minimap && this.minimap.setWaypoint) this.minimap.setWaypoint(p.x, p.z, label); }

  /**
   * Um lugar livre perto do centro: em volta, em anel. Ponto dentro de prédio/muro ou na água
   * vai para a rua mais perto (snap); se nem assim der, sorteia outro. area = { y, clamp } para
   * lugares fora do chão da cidade (pátio do castelo, em cima da base de 3 m).
   */
  _spot(c, ring, area) {
    const free = (p) => !this.blocked || !this.blocked(p.x, p.z, area ? area.y : null);
    const inArea = (p) => {
      const k = area && area.clamp;
      return k ? { x: Math.min(k.x1, Math.max(k.x0, p.x)), z: Math.min(k.z1, Math.max(k.z0, p.z)) } : p;
    };
    for (let tries = 0; tries < 10; tries++) {
      const a = this.rand() * Math.PI * 2, r = ring * (0.55 + this.rand() * 0.45);
      let p = inArea({ x: c.x + Math.cos(a) * r, z: c.z + Math.sin(a) * r });
      if (free(p)) return { ...p, a };
      if (area || !this.snap) continue;
      p = this.snap(p.x, p.z, 22);
      if (free(p)) return { ...p, a };
    }
    return { x: c.x, z: c.z, a: this.rand() * Math.PI * 2 };
  }

  _spawn(s) {
    const c = this._pos(s);
    this.fightAt = c;
    this.fightN = 0;
    if (!this.enemies || !c) return;
    const area = this.area ? this.area(s.place) : null;
    for (const g of s.groups) {
      for (let k = 0; k < g.n; k++) {
        const p = this._spot(c, s.ring || 14, area);
        const e = this.enemies.spawn(g.team, p.x, p.z, p.a + Math.PI, {
          hostile: true, tag: s.tag, name: g.name, hp: g.hp, gun: g.gun,
          y: area ? area.y : undefined, clamp: area ? area.clamp : undefined,
        });
        if (e) { this.fightN++; if (g.team === 'chefe' && g.name) e.name = g.name; }
      }
    }
  }

  _giveCar(s) {
    const VS = this.vehicles, pp = this.player.group.position;
    let spot = this.snap ? this.snap(pp.x + 6, pp.z + 6, 25) : { x: pp.x + 6, z: pp.z + 6 };
    const v = VS && VS.spawn ? VS.spawn(s.kind, spot.x, spot.z, 0, { role: 'free', keep: true, color: 0xd90429, label: 'Seu Esportivo Faísca' }) : null;
    this.prizeCar = v;
    if (v) { this._wp(spot, 'Seu carro'); if (this.onCar) this.onCar(v); }
  }

  /** ctx: { playerPos, inVehicle, mounted, dead, busted } */
  update(dt, ctx = {}) {
    if (!this.active || !this.step) return;
    this.t += dt;
    this.stepT += dt;
    const s = this.step, pp = ctx.playerPos || this.player.group.position;
    if (ctx.dead || ctx.busted) { this.fail(ctx.busted ? 'Você foi preso(a).' : 'Você morreu.'); return; }
    switch (s.type) {
      case 'say':
        if (this.stepT > 3.6) this._next();
        break;
      case 'goto': {
        const p = this._pos(s);
        const d = p ? Math.hypot(pp.x - p.x, pp.z - p.z) : 0;
        const ok = d < (s.r || 10) && (!s.vehicle || ctx.inVehicle || ctx.mounted);
        this.objective && this.objective(`${s.text} (${Math.round(d)} m)`);
        if (ok) this._next();
        break;
      }
      case 'fight': {
        const alive = this.enemies ? this.enemies.aliveCount(s.tag) : 0;
        this.objective && this.objective(`${s.text} (${Math.max(0, this.fightN - alive)}/${this.fightN})`);
        if (alive === 0 && this.stepT > 1) this._next();
        // fugiu da briga para longe: falha
        if (this.fightAt && Math.hypot(pp.x - this.fightAt.x, pp.z - this.fightAt.z) > 260) this.fail('Você abandonou a briga.');
        break;
      }
      case 'pay': {
        const money = this.getMoney ? this.getMoney() : 0;
        if (money >= s.amount) {
          this.addMoney && this.addMoney(-s.amount);
          this.toast && this.toast(`💳 Você comprou ${s.what} por $${s.amount.toLocaleString('pt-BR')}`);
          this._next();
        } else {
          this.objective && this.objective(`${s.text} — falta $${(s.amount - money).toLocaleString('pt-BR')}`);
          if (this.stepT > 8) this.fail(`Sem dinheiro para ${s.what}.`);
        }
        break;
      }
      case 'car': {
        const v = this.prizeCar;
        this.objective && this.objective(s.text);
        if (!v || !v.active) { this._next(); break; }
        if (this.vehicles && this.vehicles.current === v && this.vehicles.inVehicle) this._next();
        break;
      }
      case 'race': {
        const left = s.time - this.stepT;
        const p = s.points[this.raceI];
        const d = Math.hypot(pp.x - p.x, pp.z - p.z);
        this.objective && this.objective(`${s.text} ${this.raceI + 1}/${s.points.length} · ${Math.round(d)} m · ⏱ ${Math.max(0, left).toFixed(1)} s`);
        if (!(ctx.inVehicle || ctx.mounted) && this.stepT > 2) { this.fail('Você saiu do veículo no meio do racha.'); break; }
        if (d < 18) {
          this.raceI++;
          if (this.raceI >= s.points.length) { this.toast && this.toast(`🏁 Racha vencido em ${this.stepT.toFixed(1)} s!`); this._next(); break; }
          this._wp(s.points[this.raceI], `Ponto ${this.raceI + 1}`);
        }
        if (left <= 0) this.fail('O tempo do racha acabou.');
        break;
      }
      case 'wanted': {
        const lvl = this.police ? this.police.level : 0;
        if (s.then === 'evade') {
          this.objective && this.objective(lvl > 0 ? `${s.text} (${'★'.repeat(lvl)})` : s.text);
          if (lvl === 0 && this.stepT > 2) this._next();
        } else {
          const p = this._pos(s);
          const d = p ? Math.hypot(pp.x - p.x, pp.z - p.z) : 0;
          this.objective && this.objective(`${s.text} (${Math.round(d)} m · ${'★'.repeat(Math.max(lvl, 1))})`);
          if (d < (s.r || 20)) { if (this.police) this.police.clear(true); this._next(); }
        }
        if (this.stepT > EVADE_MAX) this.fail('A polícia te cercou.');
        break;
      }
      case 'survive':
        this.objective && this.objective(`Aguente firme (${Math.max(0, s.t - this.stepT).toFixed(0)} s)`);
        if (this.stepT >= s.t) this._next();
        break;
      default: this._next();
    }
  }

  _cleanup() {
    if (this.enemies) for (const st of CAMPAIGN[this.active].steps) if (st.tag) this.enemies.clearTag(st.tag);
    if (this.minimap && this.minimap.clearWaypoint) this.minimap.clearWaypoint();
    this.objective && this.objective('');
    this.active = null;
    this.step = null;
  }

  _success() {
    const id = this.active, M = CAMPAIGN[id];
    this.stats.done++;
    this.banner && this.banner('MISSÃO CONCLUÍDA', M.title, M.reward ? `+ $${M.reward.toLocaleString('pt-BR')}` : '', 'ok');
    if (M.reward && this.onReward) this.onReward(M.reward);
    if (this.story) this.story.complete(id);
    if (this.prizeCar) { this.prizeCar.keep = true; this.prizeCar = null; }
    if (this.onComplete) this.onComplete(id);
    this._cleanup();
  }

  fail(why = '') {
    if (!this.active) return;
    const M = CAMPAIGN[this.active];
    this.stats.failed++;
    this.banner && this.banner('MISSÃO FRACASSADA', M.title, `${why} Volte ao ⭐ e aperte E para tentar de novo.`, 'fail');
    this._cleanup();
  }
}
