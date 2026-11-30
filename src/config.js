export const PATHS = {
  characters: {
    yasmin: './assets/models/personagens/garota.glb',
    yasminWalk: './assets/models/personagens/garota_animada.glb',
    gustavo: './assets/models/personagens/gustavo.glb',
    vestidoBranco: './assets/models/vestuario/garota_vestido_branco.glb',
    garotaRosa: './assets/models/vestuario/garota_rosa.glb',
  },
  vehicles: {
    motoTwister: './assets/models/veiculos/moto_twister_300.glb',
  },
  city: {
    castle: './assets/models/city/castle.glb',
    escada: './assets/models/city/escada.glb',
    trees: './assets/models/city/trees_animated.glb',
  },
  creatures: {
    dragon: './assets/models/creatures/dragon.glb',
    rabbit: './assets/models/creatures/rabbit.glb',
    dogGolden: './assets/models/creatures/dog_golden.glb',
    dogFolder: './assets/models/creatures/',
    germanShepherdFolder: './assets/models/creatures/RSG_DogsPack_GermanShepherd_FBX/',
  },
  audio: {
    dragonFly: './assets/audio/sfx/dragon-voando.mp3',
  },
  fmv: {
    opening: './assets/fmv/fmv_01_abertura.mp4',
    plazaAmbush: './assets/fmv/fmv_02_emboscada_praca.mp4',
    dragonAwakening: './assets/fmv/fmv_03_despertar_dragao.mp4',
    finale: './assets/fmv/fmv_04_final_capital.mp4',
  }
};

export const CONFIG = {
  DEBUG: true, 

  // IA aberta (opcional) para as falas dos pedestres (tecla T perto de um NPC).
  // Usa um modelo local via Ollama (https://ollama.com): `ollama pull llama3.2:3b` e `ollama serve`.
  // Com enabled: false (padrão) os NPCs usam falas prontas, sem rede.
  NPC_AI: {
    enabled: false,
    endpoint: 'http://localhost:11434/api/generate',
    model: 'llama3.2:3b',
    timeoutMs: 8000,
  },
  
  ACTIVE_MODEL: './assets/models/personagens/garota.glb',
  PLAYER_RADIUS: 0.48,
  PLAYER_HEIGHT: 1.75,
  // Velocidades em m/s (antes: 90 e 162 => ~85 m/s andando e ~154 m/s correndo, medido).
  // Rodada 8: o jogador achou 1,75 / 4,6 lento demais. Agora "andar" é uma caminhada rápida e
  // "correr" é um sprint de jogo (referência GTA: ~2,5 m/s e ~7 m/s).
  PLAYER_SPEED: 2.6,       // andar (W)
  PLAYER_RUN_SPEED: 7.0,   // correr (Shift / A no controle)
  // Velocidade "natural" de cada animação (m/s com timeScale 1): o passo acompanha o chão, sem patinar.
  WALK_ANIM_SPEED: 1.45,
  RUN_ANIM_SPEED: 4.2,

  // Caminhada: o clipe de andar (Mixamo, 1,2 s) que já vem em garota_animada.glb.
  WALK_ANIMATION_URL: './assets/models/personagens/garota_animada.glb',
  
  // Rodada 13: todas as animações foram testadas no esqueleto da Yasmin (tests/probe_anim.mjs ->
  // tests/probe_anim.txt). Ficaram de fora as cópias quebradas (pernas viradas para cima):
  // "Animações FBX/GLB/*.glb" e "animacoes/combate/anim_boxing.glb" — use os FBX originais.
  ANIMATIONS: {
    idle: './assets/animacoes/locomocao/anim_dwarf.glb',
    walk: './assets/models/personagens/garota_animada.glb',
    run: './assets/animacoes/locomocao/anim_run.glb',
    falling: './assets/animacoes/locomocao/anim_falling.glb',
    // subir escada/rampa: o FBX "stairs" (antes apontava para anim_dwarf2.glb, que é a corrida)
    stairs: './assets/animacoes/locomocao/stairs',
  },
  // Golpes, pulo, danças, comemorações e beijo (carregam junto, em paralelo)
  EXTRA_ANIMATIONS: {
    jump: './assets/Animações FBX/Jump (correndo).fbx',          // Espaço · B no controle (sem arma)
    victory: './assets/animacoes/interacoes/anim_victory.glb',    // Comemorar (alterna com excited)
    excited: './assets/animacoes/interacoes/anim_excited.glb',
    dance_macarena: './assets/animacoes/interacoes/anim_macarena.glb', // Dançar (alterna com hiphop)
    hiphop: './assets/animacoes/interacoes/anim_hiphop.glb',
    punch: './assets/Animações FBX/Jab Cross.fbx',               // soco (sem arma): clique / F / RB
    boxing: './assets/Animações FBX/Boxing Punch Combo.fbx',     // 3º golpe da sequência
    kick: './assets/Animações FBX/Mma Kick.fbx',                 // chute (2º golpe)
    kick2: './assets/Animações FBX/Inside Crescent Kick.fbx',    // chute giratório (4º golpe)
    kiss: './assets/Animações FBX/Kiss.fbx',                     // beijo no(a) parceiro(a) (E perto)
  },
};


/* VERSAO ANTIGA FUNCIONAL
export const CONFIG = {
  DEBUG: true, 
  
  // CORREÇÃO: Apontando para o arquivo real declarado nos PATHS
  ACTIVE_MODEL: './assets/models/personagens/garota.glb',
  PLAYER_RADIUS: 0.48,
  PLAYER_HEIGHT: 1.75,
  PLAYER_SPEED: 90.0,

  // Sistema de Animações Centralizado
  WALK_ANIMATION_URL: './assets/animacoes/locomocao/walk.fbx',
  
  ANIMATIONS: {
    idle: './assets/animacoes/locomocao/idle.fbx',
    walk: './assets/animacoes/locomocao/walk.fbx',
    run: './assets/animacoes/locomocao/run.fbx',
    jump: './assets/animacoes/locomocao/jump.fbx',
    falling: './assets/animacoes/locomocao/falling.fbx',
    
    // Animação da escada
    stairs: './assets/animacoes/locomocao/stairs.fbx',
  }
};
*/