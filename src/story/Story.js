// =============================================================================
// Story — "Império de Cinzas e Fogo" (roteiro em 5 atos: codigo_completo.txt)
// -----------------------------------------------------------------------------
// Fonte única da história: atos, missões, personagens e locais no mapa. O StoryManager
// guarda o progresso (localStorage 'game_story'), mostra o objetivo atual no HUD, marca o
// início da missão no radar/GPS e alimenta a aba HISTÓRIA da pausa.
// Missões com `requires` ainda não são jogáveis: dependem de sistemas da fase 3
// (inimigos armados, veículos, cenas). Ao chegar no marcador o jogo avisa isso.
// =============================================================================

export const CAST = [
  { id: 'yasmin', name: 'Yasmin', role: 'Protagonista', desc: 'Metade da dupla que decide tomar Nova Dracônia do Sindicato da Coroa.' },
  { id: 'gustavo', name: 'Gustavo', role: 'Protagonista', desc: 'Metade da dupla. Os dois agem juntos, como um casal implacável.' },
  { id: 'kael', name: 'General Kael', role: 'Vilão principal', desc: 'Lidera o Sindicato da Coroa, ditadura militar-criminosa que domina a Capital.' },
  { id: 'valerio', name: 'Dom Valério', role: 'Chefe do submundo (Ato I)', desc: 'Armou a "reunião de paz" na Praça Central.' },
  { id: 'hector', name: 'Hector "Cicatriz" Varga', role: 'Traficante de armas (Ato II)', desc: 'Forneceu os fuzis do massacre e comanda rachas na Avenida da Orla.' },
  { id: 'serena', name: 'Capitã Serena', role: 'Dona do cais (Ato III)', desc: 'Transporta o armamento pesado de Kael pelas docas.' },
];

/** Locais da história no mapa (coordenadas do mundo). */
export const PLACES = {
  cafe: { x: 60.5, z: 21.6, label: 'Café da Praça Central' },   // em frente à mesa de xadrez (src/world/Cafe.js)
  mansao: { x: -230, z: 300, label: 'Mansão de Dom Valério' },
  esconderijo: { x: 210, z: -220, label: 'Esconderijo' },
  concessionaria: { x: 200, z: 120, label: 'Concessionária' },
  orla: { x: 0, z: 352, label: 'Avenida da Orla' },
  galpao: { x: 44, z: 330, label: 'Galpão de Hector (Docas)' },
  cais: { x: -120, z: 362, label: 'Cais da Capitã Serena (praia)' },   // Rodada 14: era no mar (z 395)
  casa: { x: -112.5, z: 316, label: 'Casa de Gustavo e Yasmin' },
  escada: { x: 0, z: -205, label: 'Base da Escada Gigante' },
  castelo: { x: 0, z: -250, label: 'Castelo / Fortaleza' },
};

export const ACTS = [
  {
    id: 1, title: 'Batismo de Sangue', subtitle: 'O Massacre da Praça',
    missions: [
      { id: '1-1', title: 'Reunião de Paz', place: 'cafe', objective: 'Vá ao café da Praça Central encontrar Dom Valério (E na mesa de xadrez).' },
      { id: '1-2', title: 'O Massacre da Praça', place: 'cafe', objective: 'Sobreviva aos mercenários e fuja na Twister 300 (E na mesa de xadrez para tentar de novo).' },
      // Rodada 14: do 1-3 em diante as missões são jogáveis (src/story/Campaign.js)
      { id: '1-3', title: 'A Vingança', place: 'mansao', objective: 'À noite, invada a mansão de Dom Valério, derrote-o e despiste a polícia.' },
    ],
  },
  {
    id: 2, title: 'Febre do Asfalto', subtitle: 'Guerra de Ruas e Carros',
    missions: [
      { id: '2-1', title: 'Um Lugar para Nós', place: 'casa', objective: 'Esconda-se na Casa de Gustavo e Yasmin, o novo QG.' },
      { id: '2-2', title: 'Carro Novo', place: 'concessionaria', objective: 'Compre o Esportivo Faísca na concessionária ($8.000).' },
      { id: '2-3', title: 'Racha na Orla', place: 'orla', objective: 'Vença o racha de Hector na Avenida da Orla (6 pontos, 50 s).' },
      { id: '2-4', title: 'Cicatriz', place: 'galpao', objective: 'Invada o galpão de Hector nas docas e derrote o "Cicatriz".' },
    ],
  },
  {
    id: 3, title: 'Maré Vermelha', subtitle: 'Infiltração Noturna',
    missions: [
      { id: '3-1', title: 'Neblina no Cais', place: 'cais', objective: 'À noite, elimine as sentinelas do cais da Capitã Serena.' },
      { id: '3-2', title: 'Fogo no Píer', place: 'cais', objective: 'Sobreviva às ondas de mercenários e detenha a Capitã Serena.' },
    ],
  },
  {
    id: 4, title: 'Dia do Julgamento', subtitle: 'A Fúria do Dragão',
    missions: [
      { id: '4-1', title: 'Estado de Sítio', place: 'escada', objective: 'Saia de casa e, com 3 estrelas, atravesse a cidade até a Escada Gigante.' },
      { id: '4-2', title: 'A Subida', place: 'escada', objective: 'Abra caminho pelas barreiras de mercenários na Escada Gigante.' },
      { id: '4-3', title: 'O Despertar', place: 'castelo', objective: 'Derrote o General Kael no castelo e liberte o Dragão Ancestral.' },
    ],
  },
  {
    id: 5, title: 'Reis da Capital', subtitle: 'Mundo livre',
    missions: [
      { id: '5-1', title: 'Reis da Capital', place: 'cafe', objective: 'Volte ao Café da Praça, onde tudo começou.' },
    ],
  },
];

const KEY = 'game_story';

export class StoryManager {
  constructor({ minimap = null } = {}) {
    this.minimap = minimap;
    this.state = this._load();
    this._hudEl = null;
    this._notified = new Set();
    this._buildHUD();
    if (minimap) this._addPOI();
  }

  _load() {
    try { return { mission: '1-1', done: [], ...(JSON.parse(localStorage.getItem(KEY) || '{}') || {}) }; } catch (_) { return { mission: '1-1', done: [] }; }
  }

  _save() { try { localStorage.setItem(KEY, JSON.stringify(this.state)); } catch (_) { /* sem storage */ } }

  allMissions() { return ACTS.flatMap((a) => a.missions.map((m) => ({ ...m, act: a }))); }

  current() { return this.allMissions().find((m) => m.id === this.state.mission) || null; }

  status(m) {
    if (this.state.done.includes(m.id)) return 'concluida';
    if (m.id === this.state.mission) return m.requires && m.requires.length ? 'em-producao' : 'disponivel';
    return 'bloqueada';
  }

  /** Conclui a missão atual e libera a próxima (para quando as missões forem jogáveis). */
  complete(id = this.state.mission) {
    if (!this.state.done.includes(id)) this.state.done.push(id);
    const all = this.allMissions();
    const i = all.findIndex((m) => m.id === id);
    if (all[i + 1]) this.state.mission = all[i + 1].id;
    this._save();
    this._renderHUD();
  }

  _addPOI() {
    this.minimap.addPOI({
      id: 'historia', label: 'Missão', icon: '⭐', color: '#facc15', always: true,
      getPos: () => { const m = this.current(); if (!m) return null; return (this.startPos && this.startPos(m.id)) || PLACES[m.place]; },
      promptRadius: 10,
      prompt: () => {
        const m = this.current();
        if (!m || (this.isBusy && this.isBusy())) return '';   // missão já em andamento
        if (m.requires && m.requires.length) return `${m.title}: em produção (falta ${m.requires.join(', ')}).`;
        return `${m.title}: pressione E para começar.`;
      },
    });
  }

  _buildHUD() {
    if (typeof document === 'undefined') return;
    const el = document.createElement('div');
    el.id = 'story-hud';
    document.body.appendChild(el);
    this._hudEl = el;
    this._renderHUD();
  }

  _renderHUD() {
    if (!this._hudEl) return;
    const m = this.current();
    if (!m) { this._hudEl.style.display = 'none'; return; }
    this._hudEl.innerHTML = `<div class="sh-act">ATO ${m.act.id} · ${m.act.title.toUpperCase()}</div><div class="sh-obj">${m.objective}</div>`;
  }

  setVisible(v) { if (this._hudEl) this._hudEl.style.display = v ? 'block' : 'none'; }

  /** HTML da aba HISTÓRIA da pausa. */
  panelHTML() {
    const esc = (t) => String(t).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
    const badge = { concluida: '✔ Concluída', disponivel: '▶ Disponível', 'em-producao': '🛠 Em produção', bloqueada: '🔒 Bloqueada' };
    const acts = ACTS.map((a) => `<div class="st-act"><div class="st-act-h">ATO ${a.id} — ${esc(a.title)} <small>${esc(a.subtitle)}</small></div>`
      + a.missions.map((m) => {
        const s = this.status(m);
        return `<div class="st-m ${s}"><span class="st-b">${badge[s]}</span><b>${esc(m.title)}</b> · ${esc(m.objective)}`
          + `${s === 'em-producao' ? `<div class="st-req">Precisa de: ${esc(m.requires.join(', '))}</div>` : ''}</div>`;
      }).join('') + '</div>').join('');
    const cast = CAST.map((c) => `<div class="st-c"><b>${esc(c.name)}</b><small>${esc(c.role)}</small><p>${esc(c.desc)}</p></div>`).join('');
    return `<div class="st-wrap"><div class="st-col">${acts}</div><div class="st-col st-cast"><div class="st-act-h">PERSONAGENS</div>${cast}</div></div>`;
  }
}
