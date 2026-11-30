import { SaveGame } from '../core/SaveGame.js';

// =============================================================================
// Phone — celular no estilo GTA IV (tecla N · botão View do controle)
// -----------------------------------------------------------------------------
// Sobe no canto inferior direito; dá para andar com ele aberto (WASD). Setas navegam,
// Enter escolhe, Backspace volta (Esc fecha). Controle: D-pad, A escolhe, B volta.
// Apps: Contatos (ligar para o(a) parceiro(a), mecânico, pizzaria, Salva-Mar, Dom Valério),
// Mensagens, Câmera (foto do jogo vai para a Galeria), Galeria (papel de parede), GPS,
// Agenda (hora, clima, dinheiro, objetivo), Ajustes (toque, tema, papel de parede,
// vibrar, renascer em casa) e Ajuda. Tudo salvo no navegador (SaveGame).
// =============================================================================

const APPS = [
  { id: 'contatos', icon: '📇', name: 'Contatos' },
  { id: 'mensagens', icon: '💬', name: 'Mensagens' },
  { id: 'camera', icon: '📷', name: 'Câmera' },
  { id: 'galeria', icon: '🖼️', name: 'Galeria' },
  { id: 'gps', icon: '🗺️', name: 'GPS' },
  { id: 'agenda', icon: '📅', name: 'Agenda' },
  { id: 'ajustes', icon: '⚙️', name: 'Ajustes' },
  { id: 'ajuda', icon: '❔', name: 'Ajuda' },
  { id: 'delivery', icon: '🛵', name: 'Delivery' },
];
const THEMES = ['azul', 'rosa', 'verde', 'grafite'];
const WALLS = ['padrao', 'aurora', 'foto'];
const WALL_NAMES = { padrao: 'Padrão', aurora: 'Aurora', foto: 'Última foto' };
const RINGS = [
  [[988, 0.12], [1319, 0.12], [988, 0.12], [1319, 0.24]],
  [[659, 0.1], [784, 0.1], [988, 0.1], [1175, 0.2], [988, 0.1], [1175, 0.3]],
  [[523, 0.18], [523, 0.18], [784, 0.36]],
];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class Phone {
  constructor({ input = null } = {}) {
    this.input = input;
    this.isOpen = false;
    this.canOpen = () => true;
    // ganchos (main.js)
    this.toast = () => {};
    this.getHour = () => 12;
    this.isRaining = () => false;
    this.getMoney = () => 0;
    this.objective = () => null;
    this.companionName = () => 'Gustavo';
    this.companionState = () => '';
    this.capture = null;                 // () => dataURL (JPEG) da tela do jogo
    this.places = [];                    // [{ icon, label, x, z }]
    this.setWaypoint = null;             // (x, z, label)
    this.clearWaypoint = null;
    this.contacts = [];                  // [{ id, icon, name, actions: [{ label, run: () => texto }] }]
    this.delivery = null;                // FoodDelivery: menu(), placeOrder(id), cancel(), status(), version
    this.onOpen = null;
    this.onClose = null;
    this.stack = [];
    this.cur = { app: 'home', sel: 0 };
    this.version = 0;                    // muda a cada redesenho (o celular 3D na mão redesenha junto)
    this._seedMessages();
    this._buildDOM();
    this._bindKeys();
    this._pad = {};
  }

  // ---------------------------------------------------------------- dados
  _seedMessages() {
    const P = SaveGame.phone();
    if (!P.seeded) {
      P.seeded = true;
      P.messages = [
        { from: 'Salva-Mar', text: 'O helicóptero Colibri está liberado no heliponto da praia (orla sul). Bom voo!', t: Date.now() - 3000, read: false },
        { from: 'Dom Valério', text: 'Precisamos conversar sobre a paz entre as famílias. Café da Praça, quando puder.', t: Date.now() - 2000, read: false },
        { from: '❤️', text: 'Bom dia! Estou em casa (Rua das Palmeiras, nº 27, bairro oeste). Me liga se quiser companhia!', t: Date.now() - 1000, read: false, companion: true },
      ];
      SaveGame.savePhone(P);
    }
    this.data = P;
  }

  get unread() { return (this.data.messages || []).filter((m) => !m.read).length; }

  /** Mensagem nova (toque + vibração + aviso). */
  receive(from, text) {
    this.data.messages.unshift({ from, text, t: Date.now(), read: false });
    if (this.data.messages.length > 30) this.data.messages.length = 30;
    SaveGame.savePhone(this.data);
    this._ring();
    this.toast(`📩 Mensagem de ${from} · aperte N para ler`);
    if (this.isOpen) this.render();
    this._badge();
  }

  // ---------------------------------------------------------------- DOM
  _buildDOM() {
    if (typeof document === 'undefined' || !document.body) return;
    const el = document.createElement('div');
    el.id = 'phone';
    el.innerHTML = `
      <div class="ph-body">
        <div class="ph-speaker"></div>
        <div class="ph-screen">
          <div class="ph-status"><span class="ph-sig">▂▄▆█ ND</span><b class="ph-clock">12:00</b><span class="ph-bat">▮▮▮▯</span></div>
          <div class="ph-title"></div>
          <div class="ph-content"></div>
        </div>
        <div class="ph-keys"><span>▲▼◀▶ navegar</span><span>Enter abrir</span><span>⌫ voltar</span></div>
      </div>
      <div class="ph-cam"><div class="ph-cam-frame"></div><div class="ph-cam-hint">📷 <b>Enter</b> tirar foto · <b>⌫</b> sair</div><div class="ph-flash"></div></div>`;
    document.body.appendChild(el);
    // Botão do celular (Rodada 10): antes era só um aviso "📱 3" que não recebia clique e
    // ficava em cima do botão "Comemorar". Agora é um botão de verdade no painel de ações.
    const badge = document.createElement('button');
    badge.id = 'phone-badge';
    badge.type = 'button';
    badge.className = 'btn-action';
    badge.title = 'Celular (N · botão View do controle)';
    badge.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      if (this.isOpen || this.canOpen()) this.toggle();
      badge.blur();
    });
    const panel = document.getElementById('actions-panel');
    if (panel) panel.insertBefore(badge, panel.firstChild); else document.body.appendChild(badge);
    this.el = el; this.badgeEl = badge;
    this.titleEl = el.querySelector('.ph-title');
    this.contentEl = el.querySelector('.ph-content');
    this.clockEl = el.querySelector('.ph-clock');
    this._applyLook();
    this._badge();
  }

  _applyLook() {
    if (!this.el) return;
    const S = SaveGame.settings();
    for (const t of THEMES) this.el.classList.toggle(`theme-${t}`, S.theme === t);
    const scr = this.el.querySelector('.ph-screen');
    const photo = SaveGame.photos()[0];
    scr.style.backgroundImage = S.wallpaper === 'foto' && photo ? `linear-gradient(rgba(0,0,0,.45),rgba(0,0,0,.55)), url(${photo.url})` : '';
    scr.classList.toggle('wall-aurora', S.wallpaper === 'aurora');
    this.version++;
  }

  _badge() {
    if (!this.badgeEl) return;
    const n = this.unread;
    this.badgeEl.innerHTML = this.isOpen ? '📱 Fechar celular (N)' : `📱 Celular (N)${n ? ` <em>${n}</em>` : ''}`;
    this.badgeEl.classList.toggle('has-new', !!n && !this.isOpen);
  }

  // ---------------------------------------------------------------- abrir/fechar
  toggle(force) {
    const open = force === undefined ? !this.isOpen : !!force;
    if (open === this.isOpen) return;
    if (open && !this.canOpen()) return;
    this.isOpen = open;
    if (this.input) {
      this.input.captureArrows = open;
      if (open) for (const k of ['w', 'a', 's', 'd']) this.input.keys[k] = false;
    }
    if (open) { this.stack = []; this.cur = { app: 'home', sel: this.cur.app === 'home' ? this.cur.sel : 0 }; this._beep(1400, 0.04); }
    if (this.el) { this.el.classList.toggle('on', open); this.el.classList.remove('cam'); }
    if (open) { this.render(); if (this.onOpen) this.onOpen(); } else if (this.onClose) this.onClose();
    this._badge();
  }

  _go(screen) { this.stack.push(this.cur); this.cur = { sel: 0, ...screen }; this.render(); this._beep(1200, 0.03); }

  back() {
    if (this.cur.app === 'camera' && this.el) this.el.classList.remove('cam');
    if (!this.stack.length) { this.toggle(false); return; }
    this.cur = this.stack.pop();
    this.render();
    this._beep(900, 0.03);
  }

  _items() {
    const c = this.cur;
    switch (c.app) {
      case 'home': return APPS;
      case 'contatos': return this.contacts;
      case 'contato': return c.contact.actions;
      case 'mensagens': return this.data.messages;
      case 'gps': return [...this.places, { icon: '✖', label: 'Limpar rota', clear: true }];
      case 'ajustes': return this._settingsRows();
      case 'galeria': return ['wall', 'del'];
      case 'delivery': return this._deliveryRows();
      case 'delivery-loja': return [{ act: 'pedir', label: `Pedir · $${c.rest.total} (entrega incluída)` }, { act: 'gps', label: 'Ir até lá (GPS) e comer no balcão' }];
      case 'delivery-pedido': { const s = this.delivery && this.delivery.status(); return s && s.canCancel ? [{ act: 'cancelar', label: 'Cancelar pedido (reembolso)' }] : []; }
      default: return [];
    }
  }

  move(dx, dy) {
    if (!this.isOpen) return;
    const c = this.cur;
    if (c.app === 'galeria' && dx) {
      const n = SaveGame.photos().length;
      if (n) { c.photo = ((c.photo || 0) + dx + n) % n; this.render(); }
      return;
    }
    if (c.app === 'ajustes' && dx) { this._changeSetting(this._settingsRows()[c.sel], dx); return; }
    const items = this._items();
    if (!items.length) return;
    const cols = c.app === 'home' ? 3 : 1;
    let s = c.sel + dx + dy * cols;
    if (cols === 1 && dx) s = c.sel;
    c.sel = Math.max(0, Math.min(items.length - 1, s));
    this.render();
    this._beep(1600, 0.015);
  }

  select() {
    if (!this.isOpen) return;
    const c = this.cur, items = this._items(), it = items[c.sel];
    switch (c.app) {
      case 'home':
        if (it.id === 'camera') { this._go({ app: 'camera' }); if (this.el) this.el.classList.add('cam'); return; }
        if (it.id === 'mensagens') { this._go({ app: 'mensagens' }); return; }
        this._go({ app: it.id, photo: 0 });
        return;
      case 'contatos': if (it) this._go({ app: 'contato', contact: it }); return;
      case 'contato': if (it) this._call(c.contact, it); return;
      case 'mensagens':
        if (!it) return;
        it.read = true; SaveGame.savePhone(this.data); this._badge();
        this._go({ app: 'mensagem', msg: it });
        return;
      case 'gps':
        if (!it) return;
        if (it.clear) { if (this.clearWaypoint) this.clearWaypoint(); this.toast('🗺️ Rota apagada'); }
        else { if (this.setWaypoint) this.setWaypoint(it.x, it.z, it.label); this.toast(`🗺️ GPS: ${it.label}`); }
        this.back();
        return;
      case 'camera': this._photo(); return;
      case 'galeria': {
        const list = SaveGame.photos(), i = c.photo || 0;
        if (!list[i]) return;
        if (c.sel === 0) { SaveGame.setSetting('wallpaper', 'foto'); if (i !== 0) { const p = list.splice(i, 1)[0]; list.unshift(p); this._savePhotoOrder(list); c.photo = 0; } this._applyLook(); this.toast('🖼️ Papel de parede trocado'); }
        else { SaveGame.removePhoto(i); c.photo = Math.max(0, i - 1); this._applyLook(); this.toast('🗑️ Foto apagada'); }
        this.render();
        return;
      }
      case 'ajustes': this._changeSetting(it, 1); return;
      case 'delivery':
        if (!it) return;
        if (it.status) this._go({ app: 'delivery-pedido' });
        else this._go({ app: 'delivery-loja', rest: it });
        return;
      case 'delivery-loja': {
        if (!it || !this.delivery) return;
        if (it.act === 'gps') {
          if (this.setWaypoint) this.setWaypoint(c.rest.x, c.rest.z, c.rest.name);
          this.toast(`🗺️ GPS: ${c.rest.name}`);
          this.back();
          return;
        }
        const res = this.delivery.placeOrder(c.rest.id);
        if (res.ok) { this.cur = { app: 'delivery-pedido', sel: 0, note: res.text }; this.render(); this._beep(1800, 0.06); }
        else { this.toast(`💳 ${res.text}`); this.cur.note = res.text; this.render(); }
        return;
      }
      case 'delivery-pedido':
        if (it && it.act === 'cancelar' && this.delivery) { const res = this.delivery.cancel(); this.toast(res.text); c.note = res.text; c.sel = 0; this.render(); }
        return;
      default:
    }
  }

  /** App Delivery: pedido em andamento (se houver) + restaurantes. */
  _deliveryRows() {
    if (!this.delivery) return [];
    const s = this.delivery.status();
    const rows = s && s.active ? [{ status: true, icon: '🛵', name: `Seu pedido: ${s.title}`, food: s.lines[0] }] : [];
    return rows.concat(this.delivery.menu());
  }

  /** Linhas do status do pedido (ou o último pedido). */
  _deliveryLines() {
    const s = this.delivery && this.delivery.status();
    const out = [];
    if (s) out.push(s.title, ...s.lines);
    else out.push('Nenhum pedido. Escolha um restaurante no app Delivery.');
    if (this.cur.note) out.push(this.cur.note);
    return out;
  }

  _savePhotoOrder(list) {
    try { localStorage.setItem('game_photos', JSON.stringify(list)); } catch (_) { /* sem espaço */ }
  }

  // ---------------------------------------------------------------- ações
  _call(contact, action) {
    this._go({ app: 'ligando', contact, action, t: 0 });
    this._ringback();
    clearTimeout(this._callTimer);
    this._callTimer = setTimeout(() => {
      if (this.cur.app !== 'ligando') return;
      let reply = '';
      try { reply = action.run() || ''; } catch (e) { reply = 'A ligação caiu...'; console.warn(e); }
      this.cur = { app: 'resposta', contact, reply, sel: 0 };
      this.render();
    }, 1300);
  }

  _photo() {
    if (!this.capture) { this.toast('📷 Câmera indisponível'); return; }
    const url = this.capture();
    if (!url) { this.toast('📷 Não deu para tirar a foto'); return; }
    const list = SaveGame.addPhoto(url, 8);
    const flash = this.el && this.el.querySelector('.ph-flash');
    if (flash) { flash.classList.remove('go'); void flash.offsetWidth; flash.classList.add('go'); }
    this._beep(2200, 0.05);
    this.toast(`📸 Foto salva na Galeria (${list.length}/8)`);
    if (SaveGame.settings().wallpaper === 'foto') this._applyLook();
  }

  _settingsRows() {
    const S = SaveGame.settings();
    return [
      { key: 'ringtone', label: 'Toque', value: `Toque ${S.ringtone + 1}` },
      { key: 'theme', label: 'Tema', value: S.theme[0].toUpperCase() + S.theme.slice(1) },
      { key: 'wallpaper', label: 'Papel de parede', value: WALL_NAMES[S.wallpaper || 'padrao'] || 'Padrão' },
      { key: 'vibrate', label: 'Vibrar', value: S.vibrate ? 'Sim' : 'Não' },
      { key: 'respawn', label: 'Renascer em', value: S.respawn === 'casa' ? 'Casa' : 'Praça' },
    ];
  }

  _changeSetting(row, d) {
    if (!row) return;
    const S = SaveGame.settings();
    const cyc = (arr, v) => arr[(arr.indexOf(v) + d + arr.length) % arr.length];
    if (row.key === 'ringtone') { SaveGame.setSetting('ringtone', (S.ringtone + d + RINGS.length) % RINGS.length); this._ring(true); }
    else if (row.key === 'theme') SaveGame.setSetting('theme', cyc(THEMES, S.theme));
    else if (row.key === 'wallpaper') SaveGame.setSetting('wallpaper', cyc(WALLS, S.wallpaper || 'padrao'));
    else if (row.key === 'vibrate') SaveGame.setSetting('vibrate', !S.vibrate);
    else if (row.key === 'respawn') { const v = S.respawn === 'casa' ? 'praca' : 'casa'; SaveGame.setSetting('respawn', v); this.toast(v === 'casa' ? '🏠 Você vai renascer em casa' : '⛲ Você vai renascer na praça'); }
    this._applyLook();
    this.render();
  }

  // ---------------------------------------------------------------- desenho
  render() {
    if (!this.el) return;
    const c = this.cur;
    let title = '', html = '';
    const list = (items, fn) => `<ul class="ph-list">${items.map((it, i) => `<li class="${i === c.sel ? 'sel' : ''}">${fn(it, i)}</li>`).join('')}</ul>`;
    switch (c.app) {
      case 'home':
        title = 'Nova Dracônia';
        html = `<div class="ph-grid">${APPS.map((a, i) => `<div class="ph-app ${i === c.sel ? 'sel' : ''}"><i>${a.icon}</i><span>${a.name}${a.id === 'mensagens' && this.unread ? ` <em>${this.unread}</em>` : ''}</span></div>`).join('')}</div>`;
        break;
      case 'contatos':
        title = 'Contatos';
        html = list(this.contacts, (k) => `<i>${k.icon}</i> ${esc(k.name)}`);
        break;
      case 'contato':
        title = `${c.contact.icon} ${esc(c.contact.name)}`;
        html = list(c.contact.actions, (a) => `📞 ${esc(a.label)}`);
        break;
      case 'ligando':
        title = 'Ligando...';
        html = `<div class="ph-call"><div class="ph-avatar">${c.contact.icon}</div><b>${esc(c.contact.name)}</b><p>${esc(c.action.label)}</p><div class="ph-dots"><i></i><i></i><i></i></div></div>`;
        break;
      case 'resposta':
        title = `${c.contact.icon} ${esc(c.contact.name)}`;
        html = `<div class="ph-msg"><p>${esc(c.reply || '...')}</p><small>⌫ voltar</small></div>`;
        break;
      case 'mensagens':
        title = 'Mensagens';
        html = this.data.messages.length ? list(this.data.messages, (m) => `${m.read ? '' : '<b class="dot">●</b>'}<b>${esc(m.companion ? `❤️ ${this.companionName()}` : m.from)}</b><small>${esc(m.text.slice(0, 34))}${m.text.length > 34 ? '…' : ''}</small>`) : '<p class="ph-empty">Nenhuma mensagem.</p>';
        break;
      case 'mensagem':
        title = esc(c.msg.companion ? `❤️ ${this.companionName()}` : c.msg.from);
        html = `<div class="ph-msg"><p>${esc(c.msg.text)}</p><small>${new Date(c.msg.t).toLocaleString('pt-BR')}</small></div>`;
        break;
      case 'camera':
        title = 'Câmera';
        html = '<p class="ph-empty">Enquadre e aperte Enter.</p>';
        break;
      case 'galeria': {
        title = 'Galeria';
        const ph = SaveGame.photos();
        const i = Math.min(c.photo || 0, Math.max(0, ph.length - 1));
        html = ph.length
          ? `<div class="ph-photo"><img src="${ph[i].url}" alt="foto"><small>◀ ${i + 1}/${ph.length} ▶</small></div>${list([{ t: '🖼️ Usar como papel de parede' }, { t: '🗑️ Apagar foto' }], (o) => o.t)}`
          : '<p class="ph-empty">Nenhuma foto ainda. Use a Câmera!</p>';
        break;
      }
      case 'gps':
        title = 'GPS';
        html = list(this._items(), (p) => `<i>${p.icon}</i> ${esc(p.label)}`);
        break;
      case 'agenda': {
        title = 'Agenda';
        const h = this.getHour(), hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
        const obj = this.objective();
        html = `<div class="ph-info"><p>🕒 <b>${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}</b></p><p>${this.isRaining() ? '🌧️ Chuva' : h > 6 && h < 18.5 ? '☀️ Tempo bom' : '🌙 Noite limpa'}</p><p>💵 $${this.getMoney()}</p><p>⭐ ${esc(obj || 'Explore a cidade')}</p><p>❤️ ${esc(this.companionName())}: ${esc(this.companionState())}</p></div>`;
        break;
      }
      case 'ajustes':
        title = 'Ajustes';
        html = list(this._settingsRows(), (r) => `${esc(r.label)} <span class="ph-val">◀ ${esc(r.value)} ▶</span>`);
        break;
      case 'ajuda':
        title = 'Ajuda';
        html = '<div class="ph-info small"><p><b>N</b> abre/fecha · <b>setas</b> navegam · <b>Enter</b> escolhe · <b>⌫</b> volta</p><p><b>E</b> ações: portas, sofá, TV, cama, geladeira, garagem, roda-gigante</p><p><b>Helicóptero:</b> W/S sobe/desce · Shift frente · A/D lado · mouse vira · Espaço freia</p><p><b>Polícia:</b> crimes dão estrelas ★ · fuja das viaturas ou esconda-se em casa</p><p><b>Delivery:</b> peça no app 🛵 · o motoboy sai do restaurante até você · E perto da moto pega o pedido</p><p>Controle: <b>View</b> abre · D-pad · A/B</p></div>';
        break;
      case 'delivery':
        title = '🛵 Delivery';
        html = this.delivery ? list(this._deliveryRows(), (r) => `<i>${r.icon}</i><b>${esc(r.name)}</b><small>${esc(r.status ? r.food : `${r.food} · $${r.total}`)}</small>`) : '<p class="ph-empty">Sem restaurantes.</p>';
        break;
      case 'delivery-loja':
        title = `${c.rest.icon} ${esc(c.rest.name)}`;
        html = `<div class="ph-info small"><p><b>${esc(c.rest.food)}</b></p><p>Comida $${c.rest.price} · entrega $${c.rest.total - c.rest.price}</p>${c.note ? `<p>${esc(c.note)}</p>` : ''}</div>${list(this._items(), (o) => esc(o.label))}`;
        break;
      case 'delivery-pedido':
        title = '🛵 Seu pedido';
        html = `<div class="ph-info small">${this._deliveryLines().map((l) => `<p>${esc(l)}</p>`).join('')}</div>${list(this._items(), (o) => esc(o.label))}`;
        break;
      default:
    }
    this.titleEl.innerHTML = title;
    this.contentEl.innerHTML = html;
    const sel = this.contentEl.querySelector('.sel');
    if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'nearest' });
    this.version++;
  }

  // ------------------------------------------------------- tela do celular 3D
  /**
   * Desenha a MESMA tela do canto (tema, papel de parede, barra de status, título e o app
   * aberto) num canvas 2D: é a textura da tela do celular que o personagem segura (PhoneProp).
   * Tamanho de referência: 222×388 px (a tela do celular do canto); tudo escala com W.
   */
  drawScreen(ctx, W, H) {
    const S = SaveGame.settings();
    const k = W / 222;
    const c = this.cur;
    const font = (px, w = 600) => `${w} ${Math.round(px * k)}px "Segoe UI", system-ui, sans-serif`;
    const emoji = (px) => `${Math.round(px * k)}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
    // ---- fundo (tema + papel de parede)
    const TH = { azul: ['#0b3a6f', '#06203d'], rosa: ['#9d2a64', '#3d0b28'], verde: ['#1f6b4a', '#08291c'], grafite: ['#3a3f47', '#121417'] }[S.theme] || ['#0b3a6f', '#06203d'];
    let g = ctx.createLinearGradient(0, 0, W * 0.18, H);
    g.addColorStop(0, TH[0]); g.addColorStop(0.7, TH[1]); g.addColorStop(1, TH[1]);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    if (S.wallpaper === 'aurora') {
      ctx.fillStyle = '#0b1d3a'; ctx.fillRect(0, 0, W, H);
      for (const [x, y, r, col] of [[0.3, 0.1, 0.7, 'rgba(94,234,212,0.55)'], [0.8, 0.4, 0.75, 'rgba(168,85,247,0.55)']]) {
        const rg = ctx.createRadialGradient(W * x, H * y, 0, W * x, H * y, W * r);
        rg.addColorStop(0, col); rg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H);
      }
    } else if (S.wallpaper === 'foto') {
      const img = this._wallImage();
      if (img && img.complete && img.naturalWidth) {
        const s = Math.max(W / img.naturalWidth, H / img.naturalHeight);
        const iw = img.naturalWidth * s, ih = img.naturalHeight * s;
        try { ctx.drawImage(img, (W - iw) / 2, (H - ih) / 2, iw, ih); } catch (_) { /* imagem inválida */ }
        ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(0, 0, W, H);
      }
    }
    // ---- barra de status
    const h = this.getHour(), hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
    ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(0, 0, W, 22 * k);
    ctx.fillStyle = '#ffffff'; ctx.textBaseline = 'middle';
    ctx.font = font(11, 600); ctx.textAlign = 'left'; ctx.fillText('▂▄▆█ ND', 9 * k, 11 * k);
    ctx.font = font(12, 800); ctx.textAlign = 'center'; ctx.fillText(`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, W / 2, 11 * k);
    ctx.font = font(11, 600); ctx.textAlign = 'right'; ctx.fillText('▮▮▮▯', W - 9 * k, 11 * k);
    // ---- título
    const title = this._screenTitle();
    ctx.textAlign = 'left'; ctx.font = font(14, 800);
    ctx.fillText(this._fit(ctx, title, W - 20 * k), 10 * k, 37 * k);
    ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(0, 50 * k, W, Math.max(1, k));
    const top = 56 * k, pad = 6 * k, inner = W - pad * 2;
    // ---- conteúdo
    const rows = (items, label, sub = null) => {
      let y = top;
      const rh = (sub ? 44 : 34) * k, gap = 4 * k;
      // rola para o selecionado ficar visível
      const fit = Math.max(1, Math.floor((H - top - 8 * k) / (rh + gap)));
      const first = Math.max(0, Math.min(c.sel - fit + 1, items.length - fit));
      for (let i = first; i < items.length && y + rh < H; i++) {
        const sel = i === c.sel;
        this._round(ctx, pad, y, inner, rh, 8 * k, sel ? 'rgba(250,204,21,0.92)' : 'rgba(0,0,0,0.25)');
        ctx.fillStyle = sel ? '#111111' : '#ffffff';
        ctx.textAlign = 'left';
        ctx.font = font(13, 600);
        ctx.fillText(this._fit(ctx, label(items[i], i), inner - 18 * k), pad + 9 * k, y + (sub ? 15 : rh / 2 / k) * k);
        if (sub) {
          ctx.font = font(11, 500);
          ctx.globalAlpha = 0.78;
          ctx.fillText(this._fit(ctx, sub(items[i], i), inner - 18 * k), pad + 9 * k, y + 32 * k);
          ctx.globalAlpha = 1;
        }
        y += rh + gap;
      }
    };
    const para = (text, x, y, maxW, lh, maxLines = 8) => {
      const words = String(text).split(/\s+/);
      let line = '', n = 0;
      for (const w of words) {
        const t = line ? `${line} ${w}` : w;
        if (ctx.measureText(t).width > maxW && line) { ctx.fillText(line, x, y + n * lh); n++; line = w; if (n >= maxLines) return n; }
        else line = t;
      }
      if (line) { ctx.fillText(line, x, y + n * lh); n++; }
      return n;
    };
    const bubble = (text, foot) => {
      ctx.font = font(13, 500);
      const lines = Math.min(9, this._countLines(ctx, text, inner - 34 * k));
      const bh = (lines * 18 + 20) * k;
      this._round(ctx, pad + 6 * k, top + 6 * k, inner - 12 * k, bh, 12 * k, 'rgba(255,255,255,0.92)');
      ctx.fillStyle = '#111111'; ctx.textAlign = 'left';
      para(text, pad + 18 * k, top + 6 * k + 19 * k, inner - 34 * k, 18 * k, 9);
      ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.font = font(11, 500);
      ctx.fillText(foot, pad + 8 * k, top + bh + 22 * k);
    };
    switch (c.app) {
      case 'home': {
        const cw = inner / 3, ch = 74 * k;
        APPS.forEach((a, i) => {
          const x = pad + (i % 3) * cw, y = top + 4 * k + Math.floor(i / 3) * (ch + 6 * k);
          if (i === c.sel) {
            this._round(ctx, x + 2 * k, y, cw - 4 * k, ch, 10 * k, 'rgba(255,255,255,0.22)');
            ctx.strokeStyle = 'rgba(250,204,21,0.9)'; ctx.lineWidth = 2 * k;
            this._round(ctx, x + 2 * k, y, cw - 4 * k, ch, 10 * k, null, true);
          }
          ctx.textAlign = 'center'; ctx.fillStyle = '#ffffff';
          ctx.font = emoji(26); ctx.fillText(a.icon, x + cw / 2, y + 28 * k);
          ctx.font = font(10, 600); ctx.fillText(a.name, x + cw / 2, y + 58 * k);
          if (a.id === 'mensagens' && this.unread) {
            this._round(ctx, x + cw - 24 * k, y + 6 * k, 18 * k, 14 * k, 7 * k, '#ef4444');
            ctx.fillStyle = '#ffffff'; ctx.font = font(10, 800); ctx.fillText(String(this.unread), x + cw - 15 * k, y + 13.5 * k);
          }
        });
        break;
      }
      case 'contatos': rows(this.contacts, (q) => `${q.icon}  ${q.name}`); break;
      case 'contato': rows(c.contact.actions, (a) => `📞  ${a.label}`); break;
      case 'gps': rows(this._items(), (p) => `${p.icon}  ${p.label}`); break;
      case 'ajustes': rows(this._settingsRows(), (r) => `${r.label}:  ◀ ${r.value} ▶`); break;
      case 'mensagens':
        if (!this.data.messages.length) { ctx.textAlign = 'center'; ctx.font = font(13, 500); ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.fillText('Nenhuma mensagem.', W / 2, top + 30 * k); break; }
        rows(this.data.messages, (m) => `${m.read ? '' : '● '}${m.companion ? `❤️ ${this.companionName()}` : m.from}`, (m) => m.text);
        break;
      case 'mensagem': bubble(c.msg.text, new Date(c.msg.t).toLocaleString('pt-BR')); break;
      case 'resposta': bubble(c.reply || '...', '⌫ voltar'); break;
      case 'ligando': {
        ctx.textAlign = 'center'; ctx.fillStyle = '#ffffff';
        ctx.font = emoji(54); ctx.fillText(c.contact.icon, W / 2, top + 70 * k);
        ctx.font = font(15, 800); ctx.fillText(this._fit(ctx, c.contact.name, inner), W / 2, top + 128 * k);
        ctx.globalAlpha = 0.8; ctx.font = font(12, 500); ctx.fillText(this._fit(ctx, c.action.label, inner), W / 2, top + 150 * k); ctx.globalAlpha = 1;
        const t = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
        for (let i = 0; i < 3; i++) {
          ctx.globalAlpha = 0.2 + 0.8 * Math.max(0, Math.sin(t * Math.PI * 2 - i * 1.2));
          ctx.beginPath(); ctx.arc(W / 2 + (i - 1) * 18 * k, top + 182 * k, 4 * k, 0, Math.PI * 2); ctx.fill();
        }
        ctx.globalAlpha = 1;
        break;
      }
      case 'camera': {
        ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3 * k;
        const m = 18 * k, L = 26 * k, x0 = m, y0 = top + m, x1 = W - m, y1 = H - m;
        for (const [x, y, dx, dy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]]) {
          ctx.beginPath(); ctx.moveTo(x + dx * L, y); ctx.lineTo(x, y); ctx.lineTo(x, y + dy * L); ctx.stroke();
        }
        ctx.textAlign = 'center'; ctx.fillStyle = '#ffffff'; ctx.font = font(13, 600);
        ctx.fillText('📷 Enter: tirar foto', W / 2, (y0 + y1) / 2);
        break;
      }
      case 'galeria': {
        const ph = SaveGame.photos();
        if (!ph.length) { ctx.textAlign = 'center'; ctx.font = font(13, 500); ctx.fillStyle = 'rgba(255,255,255,0.75)'; para('Nenhuma foto ainda. Use a Câmera!', pad + 8 * k, top + 30 * k, inner - 16 * k, 18 * k); break; }
        const i = Math.min(c.photo || 0, ph.length - 1);
        const img = this._photoImage(ph[i].url);
        const bw = inner, bh = bw * 0.62;
        this._round(ctx, pad, top + 4 * k, bw, bh, 8 * k, 'rgba(0,0,0,0.4)');
        if (img && img.complete && img.naturalWidth) { try { ctx.drawImage(img, pad, top + 4 * k, bw, bh); } catch (_) { /* foto inválida */ } }
        ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.font = font(11, 600);
        ctx.fillText(`◀ ${i + 1}/${ph.length} ▶`, W / 2, top + bh + 18 * k);
        const opts = ['🖼️ Usar como papel de parede', '🗑️ Apagar foto'];
        opts.forEach((t, j) => {
          const y = top + bh + 30 * k + j * 38 * k;
          this._round(ctx, pad, y, inner, 32 * k, 8 * k, j === c.sel ? 'rgba(250,204,21,0.92)' : 'rgba(0,0,0,0.25)');
          ctx.fillStyle = j === c.sel ? '#111111' : '#ffffff'; ctx.textAlign = 'left'; ctx.font = font(12, 600);
          ctx.fillText(t, pad + 9 * k, y + 16 * k);
        });
        break;
      }
      case 'agenda': {
        const obj = this.objective();
        const lines = [
          `🕒 ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
          this.isRaining() ? '🌧️ Chuva' : h > 6 && h < 18.5 ? '☀️ Tempo bom' : '🌙 Noite limpa',
          `💵 $${this.getMoney()}`,
          `⭐ ${obj || 'Explore a cidade'}`,
          `❤️ ${this.companionName()}: ${this.companionState()}`,
        ];
        let y = top + 4 * k;
        for (const l of lines) {
          ctx.font = font(13, 600);
          const n = Math.min(3, this._countLines(ctx, l, inner - 18 * k));
          const bh = (n * 17 + 14) * k;
          this._round(ctx, pad, y, inner, bh, 8 * k, 'rgba(0,0,0,0.25)');
          ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left';
          para(l, pad + 9 * k, y + 15 * k, inner - 18 * k, 17 * k, 3);
          y += bh + 6 * k;
        }
        break;
      }
      case 'delivery': rows(this._deliveryRows(), (r) => `${r.icon}  ${r.name}`, (r) => (r.status ? r.food : `${r.food} · $${r.total}`)); break;
      case 'delivery-loja':
      case 'delivery-pedido': {
        const lines = c.app === 'delivery-loja'
          ? [c.rest.food, `Comida $${c.rest.price} · entrega $${c.rest.total - c.rest.price}`, ...(c.note ? [c.note] : [])]
          : this._deliveryLines();
        let y = top + 4 * k;
        for (const l of lines) {
          ctx.font = font(12, 600);
          const n = Math.min(4, this._countLines(ctx, l, inner - 18 * k));
          const bh = (n * 16 + 12) * k;
          if (y + bh > H - 40 * k) break;
          this._round(ctx, pad, y, inner, bh, 8 * k, 'rgba(0,0,0,0.28)');
          ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left';
          para(l, pad + 9 * k, y + 14 * k, inner - 18 * k, 16 * k, 4);
          y += bh + 5 * k;
        }
        this._items().forEach((o, j) => {
          const yy = y + 4 * k + j * 38 * k;
          if (yy + 32 * k > H) return;
          this._round(ctx, pad, yy, inner, 32 * k, 8 * k, j === c.sel ? 'rgba(250,204,21,0.92)' : 'rgba(0,0,0,0.25)');
          ctx.fillStyle = j === c.sel ? '#111111' : '#ffffff'; ctx.textAlign = 'left'; ctx.font = font(12, 600);
          ctx.fillText(this._fit(ctx, o.label, inner - 18 * k), pad + 9 * k, yy + 16 * k);
        });
        break;
      }
      case 'ajuda': {
        const lines = ['N abre/fecha · setas navegam · Enter escolhe · ⌫ volta', 'E ações: portas, sofá, TV, cama, geladeira, garagem, roda-gigante',
          'Helicóptero: W/S sobe/desce · Shift frente · A/D lado · mouse vira · Espaço freia',
          'Polícia: crimes dão estrelas ★ · fuja das viaturas ou esconda-se em casa',
          'Delivery: peça no app 🛵 · o motoboy vem até você · E perto da moto', 'Controle: View abre · D-pad · A/B'];
        let y = top + 4 * k;
        for (const l of lines) {
          ctx.font = font(11, 500);
          const n = Math.min(4, this._countLines(ctx, l, inner - 18 * k));
          const bh = (n * 15 + 12) * k;
          this._round(ctx, pad, y, inner, bh, 8 * k, 'rgba(0,0,0,0.25)');
          ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left';
          para(l, pad + 9 * k, y + 13 * k, inner - 18 * k, 15 * k, 4);
          y += bh + 6 * k;
        }
        break;
      }
      default:
    }
  }

  _screenTitle() {
    const c = this.cur;
    switch (c.app) {
      case 'home': return 'Nova Dracônia';
      case 'contatos': return 'Contatos';
      case 'contato': case 'resposta': return `${c.contact.icon} ${c.contact.name}`;
      case 'ligando': return 'Ligando...';
      case 'mensagens': return 'Mensagens';
      case 'mensagem': return c.msg.companion ? `❤️ ${this.companionName()}` : c.msg.from;
      case 'camera': return 'Câmera';
      case 'galeria': return 'Galeria';
      case 'gps': return 'GPS';
      case 'agenda': return 'Agenda';
      case 'ajustes': return 'Ajustes';
      case 'ajuda': return 'Ajuda';
      case 'delivery': return '🛵 Delivery';
      case 'delivery-loja': return `${c.rest.icon} ${c.rest.name}`;
      case 'delivery-pedido': return '🛵 Seu pedido';
      default: return '';
    }
  }

  _fit(ctx, text, maxW) {
    let t = String(text);
    if (ctx.measureText(t).width <= maxW) return t;
    while (t.length > 1 && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
    return `${t}…`;
  }

  _countLines(ctx, text, maxW) {
    const words = String(text).split(/\s+/);
    let line = '', n = 0;
    for (const w of words) {
      const t = line ? `${line} ${w}` : w;
      if (ctx.measureText(t).width > maxW && line) { n++; line = w; } else line = t;
    }
    return n + (line ? 1 : 0);
  }

  _round(ctx, x, y, w, h, r, fill, stroke = false) {
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, r);
    else { ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
    if (stroke) ctx.stroke();
    else if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  }

  _photoImage(url) {
    if (typeof Image === 'undefined' || !url) return null;
    this._imgs = this._imgs || new Map();
    let img = this._imgs.get(url);
    if (!img) {
      img = new Image();
      img.onload = () => { this.version++; };
      img.src = url;
      this._imgs.set(url, img);
      if (this._imgs.size > 10) this._imgs.delete(this._imgs.keys().next().value);
    }
    return img;
  }

  _wallImage() {
    const p = SaveGame.photos()[0];
    return p ? this._photoImage(p.url) : null;
  }

  // ---------------------------------------------------------------- teclas
  _bindKeys() {
    if (typeof window === 'undefined') return;
    window.addEventListener('keydown', (e) => {
      const k = e.key;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((k === 'n' || k === 'N') && !e.repeat && !e.ctrlKey && !e.altKey) {
        if (this.isOpen || this.canOpen()) { this.toggle(); e.preventDefault(); e.stopImmediatePropagation(); }
        return;
      }
      if (!this.isOpen) return;
      let used = true;
      if (k === 'ArrowUp') this.move(0, -1);
      else if (k === 'ArrowDown') this.move(0, 1);
      else if (k === 'ArrowLeft') this.move(-1, 0);
      else if (k === 'ArrowRight') this.move(1, 0);
      else if (k === 'Enter') { if (!e.repeat) this.select(); }
      else if (k === 'Backspace') this.back();
      else if (k === 'Escape') this.toggle(false);
      else used = false;
      if (used) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
  }

  /** Controle (View abre; D-pad, A e B quando aberto) e o relógio da tela. */
  update(dt) {
    const pad = this.input && this.input.getGamepad ? this.input.getGamepad() : null;
    if (pad && pad.buttons) {
      const edge = (i) => { const on = !!(pad.buttons[i] && pad.buttons[i].pressed); const was = this._pad[i]; this._pad[i] = on; return on && !was; };
      if (edge(8) && (this.isOpen || this.canOpen())) this.toggle();
      if (this.isOpen) {
        if (edge(12)) this.move(0, -1);
        if (edge(13)) this.move(0, 1);
        if (edge(14)) this.move(-1, 0);
        if (edge(15)) this.move(1, 0);
        if (edge(0)) this.select();
        if (edge(1)) this.back();
      } else { for (const i of [0, 1, 12, 13, 14, 15]) edge(i); }
    }
    if (this.isOpen && this.clockEl) {
      this._clockT = (this._clockT || 0) - dt;
      if (this._clockT <= 0) {
        this._clockT = 0.5;
        const h = this.getHour(), hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
        const txt = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
        if (this.clockEl.textContent !== txt) { this.clockEl.textContent = txt; this.version++; }
      }
    }
    // app Delivery aberto: redesenha quando o status do pedido muda (distância, estado)
    if (this.isOpen && this.delivery && String(this.cur.app).startsWith('delivery') && this.delivery.version !== this._dlV) {
      this._dlV = this.delivery.version;
      const n = this._items().length;
      if (this.cur.sel >= n) this.cur.sel = Math.max(0, n - 1);
      this.render();
    }
  }

  // ---------------------------------------------------------------- som
  _ac() {
    if (typeof window === 'undefined') return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!this._ctx) { try { this._ctx = new AC(); } catch (_) { return null; } }
    if (this._ctx.state === 'suspended') this._ctx.resume();
    return this._ctx;
  }

  _beep(f, d, vol = 0.05, at = 0) {
    const ctx = this._ac();
    if (!ctx) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'square'; o.frequency.value = f;
    g.gain.value = vol;
    o.connect(g).connect(ctx.destination);
    const t = ctx.currentTime + at;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.start(t); o.stop(t + d + 0.02);
  }

  _ring(preview = false) {
    const S = SaveGame.settings();
    let at = 0;
    for (let rep = 0; rep < (preview ? 1 : 2); rep++) {
      for (const [f, d] of RINGS[S.ringtone % RINGS.length]) { this._beep(f, d * 0.9, 0.06, at); at += d; }
      at += 0.25;
    }
    if (S.vibrate && this.badgeEl && !preview) { this.badgeEl.classList.remove('vib'); void this.badgeEl.offsetWidth; this.badgeEl.classList.add('vib'); }
  }

  _ringback() { this._beep(440, 0.4, 0.035, 0); this._beep(440, 0.4, 0.035, 0.9); }
}
