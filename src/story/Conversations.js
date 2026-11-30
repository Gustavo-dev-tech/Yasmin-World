// =============================================================================
// Conversations — falar com pedestres (tecla T) com 2 respostas OPOSTAS
// -----------------------------------------------------------------------------
// O pedestre puxa assunto (fala conforme a "personalidade" dele, a hora e se o jogador está
// armado). O jogador responde de um jeito ou do jeito totalmente oposto; cada resposta tem
// consequência: dica, dinheiro, comida (vida), o pedestre ofendido vai embora, foge
// assustado, empurra o jogador ou entrega a carteira (assalto com arma na mão).
// Só legendas, sem balão (estilo GTA VI). Fonte das falas: este arquivo (fácil de editar).
// =============================================================================

/** e: efeito da resposta. money:N, heal:N, hint, offended, angry, shove, rob, flee, calm */
export const TALKS = {
  estudante: [
    { line: 'E aí! Vocês não são aquela dupla que chegou ontem na cidade?',
      a: { tone: 'Gentil', text: 'Somos sim. Conhece um lugar bom pra ficar por aqui?', reply: 'Tem um prédio barato perto das docas. Só não fala pro Sindicato que fui eu que contei.', e: 'hint' },
      b: { tone: 'Grosso', text: 'Não te interessa, moleque. Vaza.', reply: 'Credo... Não admira que o Sindicato esteja atrás de vocês.', e: 'offended' } },
    { line: 'Você viu o dragão voando ontem à noite? Ninguém acredita em mim!',
      a: { tone: 'Gentil', text: 'Vi sim. De perto ele é ainda mais bonito, pode acreditar.', reply: 'Eu sabia! Agora vou esfregar isso na cara da galera da faculdade!', e: 'calm' },
      b: { tone: 'Debochado', text: 'Dragão? Para de usar essas coisas aí, garoto.', reply: 'Tá, tá... vamos ver quando ele pousar na sua frente.', e: 'offended' } },
  ],
  vendedor: [
    { line: 'Olha o churrasquinho! Promoção pra quem é novo na cidade!',
      a: { tone: 'Gentil', text: 'Me vê um, por favor. Tá com uma cara ótima.', reply: 'Esse é por conta da casa! Volte sempre, freguês.', e: 'heal:40' },
      b: { tone: 'Grosso', text: 'Tira esse cheiro de fumaça de perto de mim.', reply: 'Hunf! Então passa fome, ô fresco.', e: 'offended' } },
    { line: 'Psiu... quer um relógio original? Só cinquentinha.',
      a: { tone: 'Gentil', text: 'Agradeço, mas hoje tô sem grana. Boas vendas!', reply: 'Sem problema, chefia. Tô sempre aqui na esquina.', e: 'calm' },
      b: { tone: 'Grosso', text: 'Original? Isso aí caiu de um caminhão.', reply: 'Caiu nada! ...Tá bom, caiu. Mas não espalha, hein.', e: 'offended' } },
  ],
  aposentado: [
    { line: 'No meu tempo essa cidade não tinha esse tal de Sindicato da Coroa, sabia?',
      a: { tone: 'Gentil', text: 'Imagino. O que mudou desde que eles chegaram?', reply: 'O General Kael comprou a polícia e o porto. Cuidado com as docas, jovem.', e: 'hint' },
      b: { tone: 'Grosso', text: 'Ninguém perguntou, vovô.', reply: 'Mal-educado! No meu tempo isso dava um puxão de orelha.', e: 'offended' } },
    { line: 'Você sabe que horas passa o ônibus da avenida?',
      a: { tone: 'Gentil', text: 'Passa toda hora na avenida principal. Quer que eu te acompanhe até o ponto?', reply: 'Que gentileza! A juventude ainda tem jeito. Toma, pra um sorvete.', e: 'money:40' },
      b: { tone: 'Grosso', text: 'Tenho cara de relógio?', reply: 'Tem cara de quem vai acabar mal, isso sim.', e: 'offended' } },
  ],
  executiva: [
    { line: 'Desculpa, estou atrasadíssima para uma reunião no centro!',
      a: { tone: 'Gentil', text: 'Sem problema, boa reunião! Corre que ainda dá tempo.', reply: 'Obrigada! Se precisar de carro, a concessionária da zona leste está com promoção.', e: 'hint' },
      b: { tone: 'Grosso', text: 'Então sai da frente e para de reclamar.', reply: 'Que gente sem educação nessa cidade...', e: 'offended' } },
    { line: 'Ouviram falar que o Sindicato está planejando alguma coisa na praça?',
      a: { tone: 'Gentil', text: 'Não sabia. Obrigado pelo aviso, vou ficar de olho.', reply: 'Só... tomem cuidado. Eles não brincam em serviço.', e: 'calm' },
      b: { tone: 'Grosso', text: 'Fofoca de escritório. Vai trabalhar.', reply: 'Depois não digam que ninguém avisou.', e: 'offended' } },
  ],
  turista: [
    { line: 'Com licença! Pode tirar uma foto minha com o castelo atrás?',
      a: { tone: 'Gentil', text: 'Claro! Fala "xis"! ...Pronto, ficou ótima.', reply: 'Ficou linda! Obrigado, gente boa. Pega aqui uma lembrancinha.', e: 'money:25' },
      b: { tone: 'Grosso', text: 'Tira você, eu tô ocupado.', reply: 'Puxa... e eu achando que o povo daqui era simpático.', e: 'offended' } },
    { line: 'Estou perdido. Onde fica a loja de roupas AURA?',
      a: { tone: 'Gentil', text: 'Na avenida leste, perto da rotatória. Abre o mapa (M) que você acha.', reply: 'Muito obrigado! Que cidade bonita, vocês são muito acolhedores.', e: 'calm' },
      b: { tone: 'Grosso', text: 'Se vira. Compra um mapa.', reply: 'Que grosseria! Vou dar uma estrela pra essa cidade.', e: 'offended' } },
  ],
  atleta: [
    { line: 'Opa, tô no meu quinto quilômetro! Bora correr junto?',
      a: { tone: 'Gentil', text: 'Hoje não, mas admiro a disposição. Bom treino!', reply: 'Valeu! Corre no parque do lago no fim da tarde, a vista é incrível.', e: 'calm' },
      b: { tone: 'Provocador', text: 'Sai da minha frente, maromba.', reply: 'Repete isso se tiver coragem!', e: 'shove' } },
    { line: 'Você treina? Tem jeito de quem aguenta uma briga.',
      a: { tone: 'Gentil', text: 'Aguento, mas prefiro evitar. Paz, irmão.', reply: 'Sábio. Nessa cidade quem procura briga encontra rápido.', e: 'calm' },
      b: { tone: 'Grosso', text: 'Quer testar? Vem.', reply: 'Hoje não, que eu tô atrasado. Mas eu não esqueço essa cara.', e: 'angry' } },
  ],
};

/** Noite (qualquer personalidade, metade das vezes). */
export const NIGHT_TALKS = [
  { line: 'Tá tarde pra andar por aqui... o Sindicato patrulha essas ruas de madrugada.',
    a: { tone: 'Gentil', text: 'Valeu pelo aviso. Vou tomar cuidado.', reply: 'É sério. Vai com Deus.', e: 'calm' },
    b: { tone: 'Grosso', text: 'Eu não tenho medo de ninguém.', reply: 'Coragem e burrice andam juntas, sabia?', e: 'offended' } },
];

/** Com arma na mão: a conversa vira tensão (acalmar × assaltar). */
export const ARMED_TALK = {
  line: 'P-por favor... guarda essa arma. Eu não fiz nada!',
  a: { tone: 'Acalmar', text: 'Calma, não vou te machucar. Pode ir.', reply: 'O-obrigado... (sai andando rápido)', e: 'calm' },
  b: { tone: 'Assaltar', text: 'Passa a carteira. Agora.', reply: 'Toma, toma! Leva tudo, só não atira!', e: 'rob' },
};

/** Gangues (tecla T perto de um membro): uma resposta evita a briga, a outra começa o tiroteio. */
export const GANG_TALKS = {
  sindicato: {
    line: 'Tá perdido? Aqui é território do Sindicato da Coroa.',
    a: { tone: 'Respeitoso', text: 'Só de passagem. Não quero confusão.', reply: 'Então passa reto e não olha pra trás.', e: 'calm' },
    b: { tone: 'Provocador', text: 'Território é de quem toma. E eu vim tomar.', reply: 'Ah, é? Então vem tomar! Pega!', e: 'provoke' },
  },
  vandalos: {
    line: 'Ei! Esse bairro é dos Vândalos. Pedágio: cinquentinha.',
    a: { tone: 'Pagar', text: 'Tá bom, toma. Sem estresse.', reply: 'Assim que eu gosto. Pode circular.', e: 'pay:50' },
    b: { tone: 'Encarar', text: 'Pedágio? Vem cobrar, se tiver coragem.', reply: 'Rapaziada, pega!', e: 'provoke' },
  },
};

const pickFrom = (arr, rand) => arr[Math.floor(rand() * arr.length) % arr.length];

export class Conversations {
  /**
   * @param o { dialogue, npcs, getPlayerPos, isArmed, orbitCamera, onMoney(n), onHeal(n), onShove(), hour(), rand }
   */
  constructor(o = {}) {
    Object.assign(this, { rand: Math.random, hour: () => 12, isArmed: () => false, onMoney: null, onHeal: null, onShove: null }, o);
    this.busy = false;
    this.history = [];
  }

  /** Escolhe a conversa para este pedestre. */
  scriptFor(n) {
    if (this.isArmed()) return ARMED_TALK;
    const h = this.hour();
    if ((h < 6 || h > 20.5) && this.rand() < 0.5) return pickFrom(NIGHT_TALKS, this.rand);
    const list = TALKS[n.persona && n.persona.id] || TALKS.estudante;
    return pickFrom(list, this.rand);
  }

  /** Conversa completa: fala do pedestre -> 2 respostas -> reação + consequência. */
  async talkTo(n) {
    if (this.busy || !n || !this.dialogue) return null;
    this.busy = true;
    const npcs = this.npcs;
    const pp = this.getPlayerPos ? this.getPlayerPos() : null;
    try {
      n.state = 'talk'; n.talkT = 99; n.talkWith = 'player'; n.curSpeed = 0;
      if (pp) n.yaw = Math.atan2(pp.x - n.x, pp.z - n.z);
      this._frameCamera(n, pp);
      const s = this.scriptFor(n);
      this.dialogue.open();
      await this.dialogue.say(n.name, s.line);
      const i = await this.dialogue.choose([s.a, s.b], { timeout: 14, defaultIndex: 0 });
      if (i < 0) return null;
      const ans = i === 0 ? s.a : s.b;
      await this.dialogue.say(this.getPlayerName ? this.getPlayerName() : 'Você', ans.text, Math.min(4, 1.2 + ans.text.length * 0.04));
      await this.dialogue.say(n.name, ans.reply);
      this._apply(n, ans.e, pp);
      this.history.push({ npc: n.id, choice: i, effect: ans.e });
      return { choice: i, effect: ans.e };
    } finally {
      this.dialogue.close();
      if (n.state === 'talk') { n.state = 'walk'; n.talkT = 0; n.talkWith = null; }
      this._restoreCamera();
      this.busy = false;
    }
  }

  /** Conversa com um membro de gangue (Enemies). Resposta provocadora = tiroteio. */
  async talkToGang(e, enemies) {
    if (this.busy || !e || !this.dialogue) return null;
    this.busy = true;
    const pp = this.getPlayerPos ? this.getPlayerPos() : null;
    try {
      if (pp) e.yaw = Math.atan2(pp.x - e.x, pp.z - e.z);
      this._frameCamera(e, pp);
      const s = GANG_TALKS[e.team] || GANG_TALKS.vandalos;
      this.dialogue.open();
      await this.dialogue.say(e.T ? e.T.label : 'Gangue', s.line);
      const i = await this.dialogue.choose([s.a, s.b], { timeout: 10, defaultIndex: 0 });
      if (i < 0) return null;
      const ans = i === 0 ? s.a : s.b;
      await this.dialogue.say(this.getPlayerName ? this.getPlayerName() : 'Você', ans.text, Math.min(4, 1.2 + ans.text.length * 0.04));
      let effect = ans.e;
      if (effect.startsWith('pay:')) {
        const fee = Number(effect.split(':')[1]) || 50;
        const money = this.getMoney ? this.getMoney() : Infinity;
        if (money >= fee) { if (this.onMoney) this.onMoney(-fee); }
        else effect = 'provoke';
      }
      await this.dialogue.say(e.T ? e.T.label : 'Gangue', effect === 'provoke' && ans.e.startsWith('pay') ? 'Sem grana? Então paga de outro jeito!' : ans.reply);
      if (effect === 'provoke' && enemies) enemies.provoke(e, pp);
      this.history.push({ gang: e.team, choice: i, effect });
      return { choice: i, effect };
    } finally {
      this.dialogue.close();
      this._restoreCamera();
      this.busy = false;
    }
  }

  _apply(n, effect = 'calm', pp) {
    const [kind, arg] = String(effect).split(':');
    const npcs = this.npcs;
    if (kind === 'money' && this.onMoney) this.onMoney(Number(arg) || 20);
    if (kind === 'heal' && this.onHeal) this.onHeal(Number(arg) || 25);
    if (kind === 'rob') {
      const amount = 15 + Math.floor(this.rand() * 60);
      if (this.onMoney) this.onMoney(amount);
      if (npcs && pp) { npcs._startFlee(n, pp); npcs.reportThreat(pp, 22, 'armed'); }
      return;
    }
    if (kind === 'shove' && this.onShove) this.onShove(n);
    if ((kind === 'offended' || kind === 'angry' || kind === 'shove') && npcs) {
      n.mood = Math.max(0, (n.mood || 0.5) - 0.4);
      n.state = 'walk';
      if (npcs._pickNext) npcs._pickNext(n);
      if (npcs._say) npcs._say(n, kind === 'angry' ? 'Some da minha frente.' : '...', 2);
    }
    if (kind === 'calm' || kind === 'hint') n.mood = Math.min(1, (n.mood || 0.5) + 0.3);
  }

  // câmera "por cima do ombro" olhando o pedestre durante a conversa
  _frameCamera(n, pp) {
    const oc = this.orbitCamera;
    if (!oc || !pp) return;
    this._cam = { yaw: oc.yaw, pitch: oc.pitch, distance: oc.distance };
    oc.yaw = Math.atan2(pp.x - n.x, pp.z - n.z) + 0.35;
    oc.pitch = 0.12;
    oc.distance = Math.min(oc.distance, 3.4);
  }

  _restoreCamera() {
    const oc = this.orbitCamera;
    if (!oc || !this._cam) return;
    oc.pitch = this._cam.pitch;
    oc.distance = this._cam.distance;
    this._cam = null;
  }
}
