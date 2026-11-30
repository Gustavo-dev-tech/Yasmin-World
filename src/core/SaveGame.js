// =============================================================================
// SaveGame — progresso guardado no navegador (localStorage)
// -----------------------------------------------------------------------------
// game_save      armas e munição, carro guardado na garagem, roupas compradas
// game_settings  opções do celular (renascer em casa, toque, tema, papel de parede)
// game_phone     mensagens recebidas (lidas / não lidas)
// game_photos    fotos tiradas com a câmera do celular (até 8, JPEG pequeno)
// (dinheiro e história já tinham as próprias chaves: game_money e game_story)
// =============================================================================

const read = (key, fallback) => {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const v = JSON.parse(localStorage.getItem(key) || 'null');
    return v === null || v === undefined ? fallback : v;
  } catch (_) { return fallback; }
};

const write = (key, value) => {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(value)); return true; } catch (_) { return false; }
};

export const SaveGame = {
  load() { return read('game_save', {}); },
  save(patch) { const cur = this.load(); const next = { ...cur, ...patch, savedAt: Date.now() }; write('game_save', next); return next; },

  settings() {
    return { respawn: 'praca', ringtone: 0, theme: 'azul', vibrate: true, wallpaper: null, ...read('game_settings', {}) };
  },
  setSetting(key, value) { const s = this.settings(); s[key] = value; write('game_settings', s); return s; },

  phone() { return { messages: [], ...read('game_phone', {}) }; },
  savePhone(data) { return write('game_phone', data); },

  photos() { const p = read('game_photos', []); return Array.isArray(p) ? p : []; },
  addPhoto(dataUrl, max = 8) {
    const list = this.photos();
    list.unshift({ url: dataUrl, t: Date.now() });
    while (list.length) {
      if (list.length <= max && write('game_photos', list)) return list;
      list.pop(); // sem espaço (ou acima do limite): descarta a mais antiga e tenta de novo
    }
    write('game_photos', []);
    return [];
  },
  removePhoto(i) { const list = this.photos(); list.splice(i, 1); write('game_photos', list); return list; },

  outfits() { return read('game_outfits', []); },
  addOutfit(key) { const o = new Set(this.outfits()); o.add(key); write('game_outfits', [...o]); return [...o]; },
};
