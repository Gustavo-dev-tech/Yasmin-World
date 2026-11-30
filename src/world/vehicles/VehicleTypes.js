// =============================================================================
// VehicleTypes — ficha técnica de cada veículo (medidas reais, desempenho, assentos)
// -----------------------------------------------------------------------------
// Convenção do espaço LOCAL do veículo (vale para os modelos procedurais e para os GLB
// que vão substituí-los): origem no chão, no centro do entre-eixos; +Z = frente,
// +X = lado ESQUERDO (motorista, Brasil), +Y = cima. Medidas em metros, velocidades em m/s.
//
//  seat   = onde fica o QUADRIL do motorista sentado (a cabeça precisa caber sob o teto)
//  entry  = onde o personagem para, em pé, antes de abrir a porta (atrás do giro da porta)
//  hands  = punhos no volante/guidão (esquerdo, direito) · feet = tornozelos (esquerdo, direito)
//  door   = porta do motorista que abre na entrada ('L' esquerda, 'R' direita, null = moto)
// =============================================================================

export const VEHICLE_TYPES = {
  sedan: {
    label: 'Sedã Aurora', kind: 'car', style: 'sedan',
    L: 4.55, W: 1.82, H: 1.45, wheelbase: 2.72, track: 1.56, wheelR: 0.33, wheelW: 0.22, clearance: 0.2,
    maxSpeed: 46, accel: 7.4, brake: 13, reverse: 9, steer: 0.6, mass: 1350, hp: 1000, grip: 9.5,
    seat: [0.37, 0.5, -0.22], entry: [1.42, 0, -0.45], door: 'L',
    hands: [[0.54, 0.92, 0.3], [0.2, 0.92, 0.3]], feet: [[0.46, 0.34, 0.78], [0.28, 0.34, 0.78]],
    colors: [0xb3261e, 0x1e2a38, 0xe8e8e4, 0x8a9096, 0x1f3f8f, 0x121212, 0xbfc3c7, 0x6e1f2b, 0x2e5d4b, 0xc9a227],
    capacity: 16, weight: 30,
  },
  hatch: {
    label: 'Hatch Brisa', kind: 'car', style: 'hatch',
    L: 3.95, W: 1.74, H: 1.5, wheelbase: 2.47, track: 1.5, wheelR: 0.31, wheelW: 0.2, clearance: 0.19,
    maxSpeed: 42, accel: 7.0, brake: 12.5, reverse: 8, steer: 0.62, mass: 1100, hp: 900, grip: 9.5,
    seat: [0.36, 0.52, -0.14], entry: [1.38, 0, -0.5], door: 'L',
    hands: [[0.53, 0.94, 0.36], [0.19, 0.94, 0.36]], feet: [[0.45, 0.35, 0.82], [0.27, 0.35, 0.82]],
    colors: [0xd94f1e, 0x2b5fae, 0xf1f1ee, 0x2c2c2e, 0x9aa1a7, 0x7a1d1d, 0x3f7f4a, 0xe0b400],
    capacity: 12, weight: 26,
  },
  suv: {
    label: 'SUV Titã', kind: 'car', style: 'suv',
    L: 4.85, W: 1.95, H: 1.78, wheelbase: 2.86, track: 1.66, wheelR: 0.38, wheelW: 0.25, clearance: 0.27,
    maxSpeed: 43, accel: 6.6, brake: 12, reverse: 8, steer: 0.58, mass: 2050, hp: 1300, grip: 9,
    seat: [0.4, 0.7, -0.27], entry: [1.5, 0, -0.5], door: 'L',
    hands: [[0.58, 1.1, 0.28], [0.22, 1.1, 0.28]], feet: [[0.49, 0.45, 0.76], [0.31, 0.45, 0.76]],
    colors: [0x111111, 0xf2f2ef, 0x9ea4aa, 0x24324a, 0x34432f, 0x5b1a1a],
    capacity: 10, weight: 16,
  },
  esportivo: {
    label: 'Esportivo Faísca', kind: 'car', style: 'sport',
    L: 4.45, W: 1.92, H: 1.27, wheelbase: 2.62, track: 1.64, wheelR: 0.34, wheelW: 0.27, clearance: 0.15,
    maxSpeed: 62, accel: 10.5, brake: 15, reverse: 9, steer: 0.56, mass: 1400, hp: 950, grip: 11,
    seat: [0.39, 0.36, -0.32], entry: [1.5, 0, -0.95], door: 'L',
    hands: [[0.56, 0.74, 0.16], [0.22, 0.74, 0.16]], feet: [[0.48, 0.25, 0.76], [0.3, 0.25, 0.76]],
    colors: [0xc8102e, 0xf6c000, 0xff6a00, 0x1d4ed8, 0xf4f4f4, 0x0d0d0d],
    capacity: 4, weight: 5,
  },
  caminhao: {
    label: 'Caminhão Baú', kind: 'truck', style: 'truck',
    L: 7.4, W: 2.45, H: 3.25, wheelbase: 4.3, track: 2.0, wheelR: 0.5, wheelW: 0.3, clearance: 0.32,
    maxSpeed: 27, accel: 3.3, brake: 8.5, reverse: 5, steer: 0.55, mass: 7000, hp: 1800, grip: 7.5,
    seat: [0.55, 1.42, 2.15], entry: [1.75, 0, 1.6], door: 'L',
    hands: [[0.74, 1.85, 2.62], [0.36, 1.85, 2.62]], feet: [[0.64, 1.0, 3.0], [0.46, 1.0, 3.0]],
    colors: [0xf2f2f0, 0xb3261e, 0x1f4e8c, 0x2e6b3f, 0xe0a100],
    capacity: 4, weight: 8,
  },
  onibus: {
    label: 'Ônibus Urbano', kind: 'bus', style: 'bus',
    L: 11.6, W: 2.55, H: 3.15, wheelbase: 6.1, track: 2.1, wheelR: 0.52, wheelW: 0.3, clearance: 0.32,
    maxSpeed: 23, accel: 2.7, brake: 8, reverse: 4, steer: 0.6, mass: 11000, hp: 2200, grip: 7,
    seat: [0.62, 1.32, 4.75], entry: [-1.75, 0, 4.0], door: 'R',
    hands: [[0.8, 1.72, 5.18], [0.44, 1.72, 5.18]], feet: [[0.7, 0.86, 5.5], [0.52, 0.86, 5.5]],
    colors: [0x1f5fbf, 0x2e8b57, 0xe0701a, 0xc0392b],
    capacity: 3, weight: 5,
  },
  moto: {
    label: 'Moto Vento 160', kind: 'bike', style: 'bike',
    L: 2.05, W: 0.78, H: 1.15, wheelbase: 1.38, track: 0, wheelR: 0.31, wheelW: 0.12, clearance: 0.15,
    maxSpeed: 40, accel: 8.6, brake: 12, reverse: 3, steer: 0.55, mass: 160, hp: 420, grip: 10,
    seat: [0, 1.0, -0.3], entry: [0.9, 0, -0.25], door: null,
    hands: [[0.31, 1.05, 0.42], [-0.31, 1.05, 0.42]], feet: [[0.21, 0.38, 0.0], [-0.21, 0.38, 0.0]],
    colors: [0xc8102e, 0x111111, 0x1d4ed8, 0xf4f4f4, 0x3f7f4a],
    capacity: 6, weight: 10,
  },
  // Viatura da polícia (sedã preparado: giroflex, para-choque de impulsão, faixas "POLÍCIA").
  // Só a Police.js coloca no mundo (weight 0: nunca aparece no trânsito comum).
  policia: {
    label: 'Viatura da Polícia', kind: 'car', style: 'sedan', police: true,
    L: 4.6, W: 1.84, H: 1.47, wheelbase: 2.72, track: 1.57, wheelR: 0.34, wheelW: 0.23, clearance: 0.21,
    maxSpeed: 54, accel: 8.8, brake: 14, reverse: 9, steer: 0.6, mass: 1500, hp: 1500, grip: 10.5,
    seat: [0.37, 0.5, -0.22], entry: [1.42, 0, -0.45], door: 'L',
    hands: [[0.54, 0.92, 0.3], [0.2, 0.92, 0.3]], feet: [[0.46, 0.34, 0.78], [0.28, 0.34, 0.78]],
    colors: [0xf4f5f2],
    capacity: 10, weight: 0,
  },
  // Helicóptero leve (fica no heliponto da praia; nunca entra no trânsito: weight 0).
  // L/W = fuselagem (a colisão usa só o corpo; o rotor de 10 m passa por cima de tudo).
  heli: {
    label: 'Helicóptero Colibri', kind: 'heli', style: 'heli',
    L: 8.8, W: 2.0, H: 2.6, wheelbase: 2.6, track: 1.9, wheelR: 0.3, wheelW: 0.1, clearance: 0.1,
    maxSpeed: 52, accel: 8, brake: 6, reverse: 0, steer: 0.5, mass: 1300, hp: 900, grip: 8,
    seat: [0.42, 1.0, 2.9], entry: [1.55, 0, 2.75], door: null,
    hands: [[0.62, 1.02, 3.22], [0.3, 1.02, 3.42]], feet: [[0.52, 0.72, 3.92], [0.32, 0.72, 3.92]],
    passenger: [-0.42, 1.0, 2.9],
    rotorR: 5.2, mastY: 3.05, mastZ: 2.0,
    colors: [0xd62828, 0xf4f4f2, 0x1d3557],
    capacity: 1, weight: 0,
  },
};

// Banco do carona (o companheiro): espelho do motorista quando o tipo não define um.
for (const T of Object.values(VEHICLE_TYPES)) {
  if (!T.passenger) T.passenger = T.kind === 'bike' ? [0, T.seat[1] + 0.06, T.seat[2] - 0.5] : [-T.seat[0], T.seat[1], T.seat[2] - (T.kind === 'bus' ? 2.2 : 0)];
}

export const VEHICLE_ORDER = Object.keys(VEHICLE_TYPES);

/** Escolha ponderada de um tipo (rand() em 0..1). `allow(id)` filtra (ex.: ônibus só em avenidas). */
export function pickVehicleType(rand, allow = () => true) {
  const list = VEHICLE_ORDER.filter((id) => VEHICLE_TYPES[id].weight > 0 && allow(id));
  const total = list.reduce((s, id) => s + VEHICLE_TYPES[id].weight, 0);
  let r = rand() * total;
  for (const id of list) { r -= VEHICLE_TYPES[id].weight; if (r <= 0) return id; }
  return list[list.length - 1] || 'sedan';
}
