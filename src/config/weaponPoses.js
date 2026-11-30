// =============================================================================
// Poses de arma (padrão). O painel "Calibrar arma" (F8) edita estes valores ao vivo,
// salva no localStorage ('game_weapon_poses') e tem o botão "Copiar JSON": cole o
// resultado aqui para virar o novo padrão do jogo.
// -----------------------------------------------------------------------------
// Unidades: posições em metros, ângulos em graus.
//  grip:      ajuste da ARMA em relação à mão direita (move/gira o modelo na mão).
//  handR/L:   ajuste da ROTAÇÃO da mão (postura da pegada) sobre a orientação automática.
//  hold:      "segurando" (arma sacada, sem mirar)
//     mode 'anim' = a mão segue a animação (pistola baixa ao lado do corpo)
//     mode 'ik'   = posição baixa à frente do corpo (fuzis): hand = [direita, altura, frente]
//                   a partir dos pés; pitch = inclinação do cano (negativo = para baixo)
//  aim:       "mirando" (botão direito): hand = [direita, cima, frente] a partir do OMBRO,
//             no espaço da câmera. O cano aponta para a mira.
//  elbowR/L:  para onde o cotovelo aponta [direita, cima, frente] a partir do ombro.
//  leftHand:  'never' | 'aim' (só mirando) | 'always' (arma de duas mãos)
//  spine:     quanto da inclinação da câmera (olhar p/ cima/baixo) vai para a coluna (0–1).
// =============================================================================

const base = {
  grip: { pos: [0, 0, 0], rot: [0, 0, 0], scale: 1 },
  handR: [0, 0, 0],
  handL: [0, 0, 0],
  leftGrip: [0, 0, 0],
  hold: { mode: 'anim', hand: [0.2, 1.0, 0.3], pitch: -30, yaw: 0 },
  aim: { hand: [-0.12, -0.02, 0.5], yaw: 0 },
  elbowR: [0.45, -0.6, -0.2],
  elbowL: [-0.45, -0.6, -0.2],
  leftHand: 'aim',
  spine: 0.65,
};

const twoHanded = {
  hold: { mode: 'ik', hand: [0.17, 1.02, 0.3], pitch: -32, yaw: -12 },
  aim: { hand: [-0.04, -0.07, 0.3], yaw: 0 },
  leftHand: 'always',
  spine: 0.7,
};

const merge = (...parts) => JSON.parse(JSON.stringify(Object.assign({}, ...parts)));

export const DEFAULT_WEAPON_POSES = {
  _base: merge(base),
  pistola: merge(base),
  revolver: merge(base, { aim: { hand: [-0.12, -0.01, 0.52], yaw: 0 } }),
  submetralhadora: merge(base, twoHanded, { aim: { hand: [-0.06, -0.06, 0.36], yaw: 0 } }),
  fuzil: merge(base, twoHanded),
  espingarda: merge(base, twoHanded, { hold: { mode: 'ik', hand: [0.17, 1.0, 0.28], pitch: -36, yaw: -12 } }),
  sniper: merge(base, twoHanded, { aim: { hand: [-0.03, -0.06, 0.27], yaw: 0 } }),
  // corpo a corpo e arremesso: segurando = animação; "mirando" não se aplica (golpe/arremesso são procedurais)
  taco: merge(base, { leftHand: 'never', spine: 0.3, grip: { pos: [0, 0, 0], rot: [-70, 0, 0], scale: 1 } }),
  granada: merge(base, { leftHand: 'never', spine: 0.4 }),
};

export const POSE_STORAGE_KEY = 'game_weapon_poses';

/** Padrão + o que foi calibrado e salvo pelo jogador. */
export function loadWeaponPoses() {
  const out = JSON.parse(JSON.stringify(DEFAULT_WEAPON_POSES));
  try {
    const saved = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem(POSE_STORAGE_KEY) || '{}') : {};
    for (const [k, v] of Object.entries(saved || {})) out[k] = { ...(out[k] || out._base), ...v };
  } catch (_) { /* storage indisponível */ }
  return out;
}

export function saveWeaponPoses(poses) {
  try {
    if (typeof localStorage === 'undefined') return;
    const diff = {};
    for (const [k, v] of Object.entries(poses)) {
      if (k.startsWith('_')) continue;
      if (JSON.stringify(v) !== JSON.stringify(DEFAULT_WEAPON_POSES[k])) diff[k] = v;
    }
    localStorage.setItem(POSE_STORAGE_KEY, JSON.stringify(diff));
  } catch (_) { /* sem storage */ }
}
