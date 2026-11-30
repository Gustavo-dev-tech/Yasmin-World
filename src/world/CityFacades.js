// =============================================================================
// CityFacades — fachadas procedurais (prédios e casas) em coordenadas LOCAIS
// -----------------------------------------------------------------------------
// As janelas são calculadas por face, a partir da posição do vértice na caixa
// unitária (BoxGeometry 1×1×1) e da escala da instância. Assim cada prédio tem
// colunas de janelas centradas na própria fachada (nada de janela cortada na
// quina) e as casas reservam o vão da porta (a porta nunca cai sobre uma janela).
// =============================================================================

/** Varyings + uniform compartilhados (vertex e fragment). */
export const FACADE_SHARED = `
  uniform float uNight;
  varying vec4 vFacade;      // x: posição ao longo da face (m), y: altura (m), z: largura da face, w: altura da face
  varying float vFacadeSide; // 0 topo/base, 1 = +z (frente), 2 = -z, 3 = +x, 4 = -x  (eixos LOCAIS)
  varying float vFacadeSeed; // aleatório estável por instância
`;

/** Trecho de vertex shader (vai depois de begin_vertex). */
export const FACADE_VERTEX = `
  #ifdef USE_INSTANCING
    vec3 fcS = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
    vec2 fcT = instanceMatrix[3].xz;
  #else
    vec3 fcS = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));
    vec2 fcT = modelMatrix[3].xz;
  #endif
  if (abs(normal.x) > 0.5) vFacade = vec4((0.5 - position.z * sign(normal.x)) * fcS.z, (position.y + 0.5) * fcS.y, fcS.z, fcS.y);
  else vFacade = vec4((position.x * sign(normal.z + 0.001) + 0.5) * fcS.x, (position.y + 0.5) * fcS.y, fcS.x, fcS.y);
  vFacadeSide = abs(normal.y) > 0.5 ? 0.0 : (normal.z > 0.5 ? 1.0 : (normal.z < -0.5 ? 2.0 : (normal.x > 0.5 ? 3.0 : 4.0)));
  vFacadeSeed = cityHash12(fcT * 0.37 + 11.0);
`;

/** Funções só de fragment shader (usam fwidth e cameraPosition). */
export const FACADE_FRAGMENT_DECL = `
  vec3 fcGlow = vec3(0.0);
  float fcGlass = 0.0;

  // Grade de janelas da face. Retorna (vidro, moldura); 'cell' = (coluna, andar).
  vec2 fcWindows(vec2 p, float faceW, float bay, float flH, float winW, float winH, float sill, out vec2 cell) {
    float n = max(1.0, floor(faceW / bay + 0.5));
    float b = faceW / n;
    vec2 g = vec2(p.x / b, p.y / flH);
    cell = floor(g);
    vec2 f = fract(g);
    vec2 aa = max(fwidth(g) * 1.2, vec2(1e-4));
    float hx = (winW / b) * 0.5, y0 = sill / flH, y1 = (sill + winH) / flH;
    float inX = smoothstep(0.5 - hx - aa.x, 0.5 - hx, f.x) * (1.0 - smoothstep(0.5 + hx, 0.5 + hx + aa.x, f.x));
    float inY = smoothstep(y0 - aa.y, y0, f.y) * (1.0 - smoothstep(y1, y1 + aa.y, f.y));
    float fr = 0.11 / b, fry = 0.11 / flH;
    float oX = smoothstep(0.5 - hx - fr - aa.x, 0.5 - hx - fr, f.x) * (1.0 - smoothstep(0.5 + hx + fr, 0.5 + hx + fr + aa.x, f.x));
    float oY = smoothstep(y0 - fry - aa.y, y0 - fry, f.y) * (1.0 - smoothstep(y1 + fry, y1 + fry + aa.y, f.y));
    float glass = inX * inY;
    return vec2(glass, clamp(oX * oY - glass, 0.0, 1.0));
  }

  // Reflexo falso de céu/cidade no vidro (sem envMap): dia azul, noite escura.
  vec3 fcSky(vec3 N) {
    vec3 V = normalize(cameraPosition - vCityWorldPos);
    vec3 R = reflect(-V, N);
    vec3 day = mix(vec3(0.66, 0.73, 0.80), vec3(0.30, 0.50, 0.80), clamp(R.y * 1.6, 0.0, 1.0));
    day = mix(vec3(0.34, 0.35, 0.35), day, smoothstep(-0.12, 0.06, R.y));
    vec3 night = mix(vec3(0.025, 0.03, 0.045), vec3(0.05, 0.06, 0.10), clamp(R.y, 0.0, 1.0));
    return mix(day, night, uNight);
  }
  float fcFresnel(vec3 N) {
    vec3 V = normalize(cameraPosition - vCityWorldPos);
    return pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0);
  }
  vec3 fcRoof(vec3 base) {
    return base * mix(0.85, 1.1, cityNoise2(vCityWorldPos.xz * 0.7));
  }
`;

// ---- Tipos de fachada (trecho do color_fragment) ------------------------------

/** Torre de vidro (curtain wall): montantes finos, faixas de laje, interior aceso à noite. */
export const GLASS_TOWER_COLOR = `
  vec3 fcN = normalize(vCityNormalW);
  if (vFacadeSide < 0.5) {
    diffuseColor.rgb = fcRoof(vec3(0.30, 0.31, 0.32));
  } else {
    vec2 cell;
    vec2 w = fcWindows(vFacade.xy, vFacade.z, 1.6, 3.6, 1.46, 2.95, 0.5, cell);
    float r = cityHash12(cell * vec2(1.0, 0.37) + vFacadeSeed * 91.0);
    vec3 tint = mix(vec3(0.09, 0.19, 0.25), vec3(0.15, 0.23, 0.20), vFacadeSeed) * (0.85 + 0.3 * r);
    vec3 glassCol = mix(tint, fcSky(fcN), 0.32 + 0.55 * fcFresnel(fcN));
    float lit = step(0.58, cityHash12(floor(cell / vec2(3.0, 1.0)) + vFacadeSeed * 53.0)) * uNight;
    vec3 interior = mix(vec3(1.0, 0.86, 0.62), vec3(0.78, 0.86, 1.0), step(0.7, r)) * (0.55 + 0.45 * r);
    glassCol = mix(glassCol, interior, lit * 0.85);
    vec3 c = mix(vec3(0.15, 0.16, 0.17), glassCol, w.x);
    c = mix(c, vec3(0.24, 0.25, 0.26), w.y);
    diffuseColor.rgb = c;
    fcGlass = w.x;
    fcGlow = interior * lit * w.x * 1.3;
  }
`;

/** Escritório em pedra/concreto: janelas recortadas, pilastras, cornija no topo. */
export const OFFICE_COLOR = `
  vec3 fcN = normalize(vCityNormalW);
  vec3 wall = diffuseColor.rgb;
  if (vFacadeSide < 0.5) {
    diffuseColor.rgb = fcRoof(wall * 0.55);
  } else {
    vec2 cell;
    vec2 w = fcWindows(vFacade.xy, vFacade.z, 3.2, 3.6, 1.9, 2.15, 0.8, cell);
    float pil = step(0.5, mod(cell.x, 2.0));
    wall *= mix(1.0, 0.93, pil);
    float slab = 1.0 - smoothstep(0.0, 0.06, abs(fract(vFacade.y / 3.6) - 0.02) - 0.02);
    wall *= mix(1.0, 0.82, slab);
    wall *= mix(0.78, 1.0, smoothstep(0.0, 8.0, vFacade.y));                           // sujeira perto do chão
    wall = mix(wall, wall * 0.7, step(vFacade.w - 1.0, vFacade.y));                     // cornija
    float r = cityHash12(cell + vFacadeSeed * 77.0);
    vec3 glassCol = mix(vec3(0.10, 0.13, 0.16), fcSky(fcN), 0.25 + 0.5 * fcFresnel(fcN));
    float lit = step(0.55, r) * uNight;
    vec3 interior = vec3(1.0, 0.85, 0.6) * (0.55 + 0.45 * r);
    glassCol = mix(glassCol, interior, lit * 0.9);
    vec3 c = mix(wall, glassCol, w.x);
    c = mix(c, wall * 0.6, w.y);
    diffuseColor.rgb = c;
    fcGlass = w.x;
    fcGlow = interior * lit * w.x * 1.2;
  }
`;

/** Residencial em tijolo: assentamento em amarração, janelas com moldura branca. */
export const BRICK_COLOR = `
  vec3 fcN = normalize(vCityNormalW);
  vec3 brick = diffuseColor.rgb;
  if (vFacadeSide < 0.5) {
    diffuseColor.rgb = fcRoof(vec3(0.27, 0.26, 0.25));
  } else {
    vec2 bp = vec2(vFacade.x / 0.24, vFacade.y / 0.075);
    bp.x += 0.5 * mod(floor(bp.y), 2.0);
    vec2 bf = fract(bp);
    float mortar = max(1.0 - smoothstep(0.0, 0.08, bf.y), 1.0 - smoothstep(0.0, 0.04, bf.x));
    float fade = clamp(1.0 - length(fwidth(bp)) * 0.6, 0.0, 1.0);              // some ao longe (sem serrilhado)
    brick *= mix(0.9, 1.08, cityHash12(floor(bp) + vFacadeSeed * 13.0) * fade + (1.0 - fade) * 0.5);
    brick = mix(brick, vec3(0.62, 0.58, 0.53), mortar * fade * 0.7);
    vec2 cell;
    vec2 w = fcWindows(vFacade.xy, vFacade.z, 2.8, 3.1, 1.3, 1.7, 0.85, cell);
    float r = cityHash12(cell + vFacadeSeed * 31.0);
    vec3 glassCol = mix(vec3(0.12, 0.14, 0.17), fcSky(fcN), 0.2 + 0.45 * fcFresnel(fcN));
    float lit = step(0.5, r) * uNight;
    vec3 interior = vec3(1.0, 0.8, 0.52) * (0.5 + 0.5 * r);
    glassCol = mix(glassCol, interior, lit * 0.9);
    vec3 c = mix(brick, glassCol, w.x);
    c = mix(c, vec3(0.9, 0.89, 0.86), w.y);
    c = mix(c, c * 0.75, step(vFacade.w - 0.6, vFacade.y));
    diffuseColor.rgb = c;
    fcGlass = w.x;
    fcGlow = interior * lit * w.x * 1.1;
  }
`;

/** Térreo comercial (pódio): vitrines grandes, letreiro na cor da marca (instanceColor). */
export const PODIUM_COLOR = `
  vec3 fcN = normalize(vCityNormalW);
  vec3 brand = diffuseColor.rgb;
  if (vFacadeSide < 0.5) {
    diffuseColor.rgb = fcRoof(vec3(0.33, 0.33, 0.33));
  } else {
    float n = max(1.0, floor(vFacade.z / 4.2 + 0.5));
    float b = vFacade.z / n;
    float u = fract(vFacade.x / b);
    float col = floor(vFacade.x / b);
    float aa = fwidth(vFacade.x / b) * 1.5;
    float pane = smoothstep(0.04, 0.04 + aa, u) * (1.0 - smoothstep(0.96 - aa, 0.96, u));
    float shop = step(0.35, vFacade.y) * (1.0 - step(3.55, vFacade.y)) * pane;
    float fsign = step(3.75, vFacade.y) * (1.0 - step(4.6, vFacade.y));
    float r = cityHash12(vec2(col, vFacadeSide) + vFacadeSeed * 19.0);
    vec3 glassCol = mix(vec3(0.07, 0.09, 0.10), fcSky(fcN), 0.3 + 0.5 * fcFresnel(fcN));
    vec3 inside = mix(vec3(1.0, 0.92, 0.78), vec3(0.85, 0.92, 1.0), step(0.6, r)) * (0.45 + 0.35 * r);
    float litShop = max(uNight, 0.35) * step(0.15, r);
    glassCol = mix(glassCol, inside, litShop * 0.75);
    vec3 wall = vec3(0.20, 0.21, 0.22);
    vec3 c = wall;
    c = mix(c, brand, fsign);
    c = mix(c, glassCol, shop);
    c = mix(c, vec3(0.5, 0.5, 0.49), step(vFacade.y, 0.35));                    // embasamento de pedra
    if (vFacade.y > 4.8) {                                                         // pódio de 2 andares
      vec2 cell;
      vec2 w = fcWindows(vec2(vFacade.x, vFacade.y - 4.8), vFacade.z, 2.4, 3.4, 1.8, 2.0, 0.7, cell);
      c = mix(vec3(0.42, 0.42, 0.41), glassCol, w.x);
    }
    diffuseColor.rgb = c;
    fcGlass = shop;
    fcGlow = inside * litShop * shop * 0.9 + brand * fsign * uNight * 0.8;
  }
`;

/** Paredes de casa: janelas com moldura; a coluna do meio do térreo da FRENTE (+z) é a porta. */
export const HOUSE_COLOR = `
  vec3 fcN = normalize(vCityNormalW);
  vec3 wall = diffuseColor.rgb;
  if (vFacadeSide > 0.5) {
    vec2 cell;
    vec2 w = fcWindows(vFacade.xy, vFacade.z, 2.8, 2.9, 1.15, 1.35, 0.95, cell);
    float n = max(1.0, floor(vFacade.z / 2.8 + 0.5));
    float doorCol = floor(n * 0.5);
    float isFront = 1.0 - step(0.5, abs(vFacadeSide - 1.0));
    float isDoor = isFront * (1.0 - step(0.5, cell.y)) * (1.0 - step(0.5, abs(cell.x - doorCol)));
    w *= 1.0 - isDoor;
    wall *= mix(0.72, 1.0, step(0.32, vFacade.y));                                  // rodapé/fundação
    float r = cityHash12(cell + vFacadeSeed * 41.0);
    vec3 glassCol = mix(vec3(0.12, 0.15, 0.19), fcSky(fcN), 0.25 + 0.45 * fcFresnel(fcN));
    float lit = step(0.45, r) * uNight;
    vec3 interior = vec3(1.0, 0.8, 0.5) * (0.5 + 0.5 * r);
    glassCol = mix(glassCol, interior, lit * 0.9);
    vec3 c = mix(wall, glassCol, w.x);
    c = mix(c, vec3(0.93, 0.92, 0.88), w.y);
    diffuseColor.rgb = c;
    fcGlass = w.x;
    fcGlow = interior * lit * w.x;
  } else {
    diffuseColor.rgb = wall * 0.8;
  }
`;

// Mesmos valores usados no HOUSE_COLOR acima (vão 2,8 m, andar 2,9 m).
export const HOUSE_BAY = 2.8;
export const HOUSE_FLOOR = 2.9;

/** Mesma regra do shader: posição local X (centro) do vão da porta numa fachada de largura w. */
export function houseDoorLocalX(w) {
  const n = Math.max(1, Math.floor(w / HOUSE_BAY + 0.5));
  const b = w / n;
  return -w / 2 + b * (Math.floor(n * 0.5) + 0.5);
}

/** Largura do vão (uma coluna de janelas). */
export function houseBayWidth(w) {
  return w / Math.max(1, Math.floor(w / HOUSE_BAY + 0.5));
}

export const FACADE_EMISSIVE = `totalEmissiveRadiance += fcGlow;`;
export const FACADE_ROUGHNESS = `roughnessFactor = mix(roughnessFactor, 0.16, fcGlass);`;
