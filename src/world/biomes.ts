/** Deterministic climate, biome weights and highland overlay (Phase 5.3 rework).

Архитектура (после ретурна):
  1. biomeAt(x,z) — по климатическим полям (temperature, moisture).
     Высота НЕ влияет на выбор биома, только на overlay гор.
  2. heightForBiome(biome, x, z) — рельеф зависит от биома:
     пустыня — плоско, смешанный лес — холмы, тайга — холмы повыше,
     саванна — равнины, горы (overlay) — очень высокие.
  3. Снеговая линия — только в горах (по высоте) и в тайге (по холодам),
     не «глобально».
*/

export const CLIMATE = {
  tempFreq: 0.009,
  moistureFreq: 0.010,
  warpFreq: 0.0027,
  warpAmplitude: 22,
  lapseStart: 25,
  lapseSpan: 25,
  lapseAmount: 0.62,
} as const;

export type BiomeId = 'temperate' | 'taiga' | 'desert' | 'savanna';
export type BaseBiome = BiomeId;

export interface BiomeSample {
  primary: BiomeId;
  temp: number;
  moisture: number;
  weights: Record<BiomeId, number>;
  /** Independent highland overlay weight. */
  mountain: number;
  /** Snow/climate cover weight: taiga (by coldness) + mountain (by height). */
  snowline: number;
}

export interface BiomeInfo {
  id: BiomeId;
  temp: number;
  moisture: number;
  tint: [number, number, number];
  treeDensity: number;
  floraDensity: number;
}

/** Явные палитры по биомам — RGB (0..1).
 *
 * Отдельные породы получают свой tint в CrownMesh/FloraLayer поверх этого
 * базового цвета (хвоя холоднее лиственных, пескопривычная пальма ярче и т.д.).
 *
 * Hex / HSV для отчёта:
 *   temperate  #77c45a  HSV(93°, 59%, 78%)  тёплый насыщенный зелёный (смешанный лес)
 *   taiga       #3b7561  HSV(142°, 38%, 42%)  тёмный холодный сине-зелёный (хвоя)
 *   desert      #d9a85a  HSV(39°, 64%, 85%)  тёплый жёлто-бежевый песок
 *   savanna     #b8a066  HSV(44°, 43%, 70%)  сухая жёлто-оливковая трава
 *   mountain    #788280  HSV(117°, 5%, 54%)  серый камень (overlay)
 *   snowCap     #e8eef2  HSV(195°, 17%, 93%)  снег (white-blue)
 */
export const BIOME_TINT: Record<BiomeId, [number, number, number]> = {
  temperate: [0.46, 0.78, 0.32], // #77c45a  тёплый насыщенный зелёный (смешанный лес)
  taiga:      [0.22, 0.46, 0.38], // #3b7561  тёмный холодный сине-зелёный (хвоя)
  desert:     [0.85, 0.66, 0.35], // #d9a85a  тёплый жёлто-бежевый песок
  savanna:    [0.72, 0.62, 0.40], // #b8a066  сухая жёлто-оливковая трава (саванна)
};

/** Точка snowCap (снежная шапка хвои/поверхности) — чистый snow white-blue. */
export const SNOW_CAP_TINT: [number, number, number] = [0.91, 0.93, 0.95]; // #e8eef2

/** Камень гор (mountain overlay) — серый, применяется как mix к базовому цвету. */
export const MOUNTAIN_TINT: [number, number, number] = [0.47, 0.51, 0.50]; // #788280

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const smooth01 = (v: number): number => { const t = clamp01(v); return t * t * (3 - 2 * t); };
function smoothRange(a: number, b: number, v: number): number {
  if (a === b) return v >= b ? 1 : 0;
  return a < b ? smooth01((v - a) / (b - a)) : 1 - smooth01((v - b) / (a - b));
}
const fract = (v: number): number => v - Math.floor(v);

/** Smooth stateless value noise; deliberately mirrors the GLSL implementation below. */
const HASH_CACHE = new Map<string, number>();
/** Test/benchmark hook: reset the memoized lattice hashes without changing output. */
export function clearBiomeNoiseCacheForTests(): void { HASH_CACHE.clear(); }
function hashNoise(ix: number, iz: number, seed: number): number {
  const key = `${ix},${iz},${seed}`;
  const hit = HASH_CACHE.get(key);
  if (hit !== undefined) return hit;
  const value = fract(Math.sin(ix * 127.1 + iz * 311.7 + seed * 74.7) * 43758.5453123) * 2 - 1;
  if (HASH_CACHE.size >= 500_000) HASH_CACHE.clear();
  HASH_CACHE.set(key, value);
  return value;
}

export function valueNoise2D(x: number, z: number, seed: number): number {
  const ix = Math.floor(x), iz = Math.floor(z);
  const tx0 = x - ix, tz0 = z - iz;
  const tx = tx0 * tx0 * (3 - 2 * tx0);
  const tz = tz0 * tz0 * (3 - 2 * tz0);
  const a = hashNoise(ix, iz, seed), b = hashNoise(ix + 1, iz, seed);
  const c = hashNoise(ix, iz + 1, seed), d = hashNoise(ix + 1, iz + 1, seed);
  const u = a + (b - a) * tx, v = c + (d - c) * tx;
  return (u + (v - u) * tz + 1) * 0.5;
}

/** Broad seeded warped climate fields. Height used ONLY for lapse rate (temperature drop with altitude). */
export function climateAt(wx: number, wz: number, seed: number, height: number): { temp: number; moisture: number } {
  const s = seed | 0;
  const f = CLIMATE.warpFreq;
  const warpX = (valueNoise2D(wx * f + 13.7, wz * f - 21.3, s + 101) * 2 - 1) * CLIMATE.warpAmplitude;
  const warpZ = (valueNoise2D(wx * f - 37.1, wz * f + 8.9, s + 202) * 2 - 1) * CLIMATE.warpAmplitude;
  const x = wx + warpX, z = wz + warpZ;
  const rawT = valueNoise2D(x * CLIMATE.tempFreq, z * CLIMATE.tempFreq, s + 11);
  const rawM = valueNoise2D(x * CLIMATE.moistureFreq, z * CLIMATE.moistureFreq, s + 22);
  const lapse = smooth01((height - CLIMATE.lapseStart) / CLIMATE.lapseSpan) * CLIMATE.lapseAmount;
  return { temp: clamp01(rawT - lapse), moisture: clamp01(rawM) };
}

/** Large regional mountain-range mask. Ridged detail is applied by TerrainGenerator. */
export function mountainPotentialAt(wx: number, wz: number, seed: number): number {
  const f = CLIMATE.warpFreq * 0.72;
  const wxp = (valueNoise2D(wx * f + 90.2, wz * f + 31.4, seed + 305) * 2 - 1) * 45;
  const wzp = (valueNoise2D(wx * f - 44.8, wz * f + 72.6, seed + 401) * 2 - 1) * 45;
  return smoothRange(0.43, 0.69, valueNoise2D((wx + wxp) * 0.0030, (wz + wzp) * 0.0030, seed + 503));
}

/**
 * Биом по климатическим полям (temperature, moisture).
 * Высота НЕ влияет на выбор биома — только на mountain overlay (который здесь
 * считается по mountainPotential, а не по высоте).
 *
 * Новая сигнатура: biomeAt(x, z, seed, seaLevel?) — без height.
 * Климат считается на уровне seaLevel (базовый уровень), без lapse от высоты.
 */
export function biomeAt(wx: number, wz: number, seed: number, seaLevel = 14): BiomeSample {
  // Климат на базовом уровне (seaLevel) — без влияния высоты на биом
  const { temp, moisture } = climateAt(wx, wz, seed, seaLevel);

  // --- Биомные веса (по температуре и влажности) ---

  // Taiga: холодные температуры (0.10–0.22), с хвостом до 0.30
  const taigaRaw = smoothRange(0.10, 0.22, temp) * (1 - smoothRange(0.34, 0.47, temp));

  // Desert: горячие И очень сухие (moisture < 0.20)
  const desertRaw = smoothRange(0.65, 0.82, temp) * smoothRange(0.22, 0.10, moisture);

  // Savanna: горячие (0.58–0.75) И сухие (moisture 0.18–0.40), но не пустыня
  const savannaRaw = Math.pow(
    smoothRange(0.58, 0.75, temp) * smoothRange(0.18, 0.40, moisture),
    0.7,
  ) * (1 - desertRaw);

  // Temperate: умеренные температуры (0.28–0.52) И умеренная влажность (0.18–0.65),
  // плюс горячие-влажные области (>0.52 temp, >0.40 moisture) — «теплый влажный»
  const temperateRaw = Math.max(
    Math.pow(smoothRange(0.28, 0.52, temp) * smoothRange(0.18, 0.65, moisture), 0.8),
    smoothRange(0.55, 0.72, temp) * smoothRange(0.42, 0.65, moisture),
  );

  // Нормализация
  const sum = Math.max(1e-8, taigaRaw + desertRaw + savannaRaw + temperateRaw);
  const weights: Record<BiomeId, number> = {
    temperate: temperateRaw / sum,
    taiga: taigaRaw / sum,
    desert: desertRaw / sum,
    savanna: savannaRaw / sum,
  };

  let primary: BiomeId = 'temperate';
  for (const id of ['taiga', 'desert', 'savanna'] as const) {
    if (weights[id] > weights[primary]) primary = id;
  }

  // --- Mountain overlay (по mountainPotential, НЕ по высоте) ---
  const range = mountainPotentialAt(wx, wz, seed);
  const mountain = clamp01(range);

  // --- Snowline: только taiga (по холодам) + mountain (по высоте, позже) ---
  // В саванне и пустыне снега нет. В temperate — только если mountain overlay.
  // Taiga snowline: по температуре (чем холоднее, тем выше snowline)
  const taigaSnow = weights.taiga * (1 - smoothRange(0.30, 0.45, temp));
  // Mountain snowline пока не добавляем (нужна высота), только taiga
  const snowline = clamp01(taigaSnow);

  return { primary, temp, moisture, weights, mountain, snowline };
}

/**
 * Рельеф по биому.
 *
 * Правила:
 *  - Пустыня: почти плоская, небольшие поднятия (дюны/барханы, амплитуда малая),
 *    редкие скальные выходы.
 *  - Смешанный лес: холмы и равнины, умеренная амплитуда.
 *  - Тайга: холмы повыше + равнины, более пересечённый рельеф.
 *  - Саванна: равнины с редкими холмами, сухая, открытая.
 *  - Горы (overlay): очень высокие горы — добавляется сверху по mountainPotential.
 */
export function heightForBiome(
  biome: BiomeId,
  wx: number,
  wz: number,
  seed: number,
  seaLevel: number,
  mountainPotential: number,
): number {
  const base = seaLevel;
  const large = valueNoise2D(wx * 0.008, wz * 0.008, seed);     // крупный рельеф
  const detail = valueNoise2D(wx * 0.04, wz * 0.04, seed + 100); // мелкая деталь

  let h: number;
  switch (biome) {
    case 'desert':
      // Почти плоская, небольшие дюны (амплитуда ~1.5), редкие скальные выходы
      h = base + 1.5 + large * 1.2 + detail * 0.4;
      // Редкие скальные выходы в пустыне
      if (valueNoise2D(wx * 0.015, wz * 0.015, seed + 200) > 0.7) {
        h += 2 + valueNoise2D(wx * 0.03, wz * 0.03, seed + 300) * 2;
      }
      break;
    case 'temperate':
      // Холмы и равнины, умеренная амплитуда (~4)
      h = base + 3 + large * 3.5 + detail * 1.0;
      break;
    case 'taiga':
      // Холмы повыше + равнины, более пересечённый рельеф (амплитуда ~6)
      h = base + 3 + large * 5.5 + detail * 1.5;
      break;
    case 'savanna':
      // Равнины с редкими холмами (амплитуда ~2), сухая, открытая
      h = base + 2 + large * 1.8 + detail * 0.6;
      break;
    default:
      h = base + 3 + large * 3.5 + detail * 1.0;
  }

  // Mountain overlay: добавляется сверху по mountainPotential
  if (mountainPotential > 0.35) {
    const mountainHeight = (mountainPotential - 0.35) * 28; // до ~18 блоков
    const cliffNoise = valueNoise2D(wx * 0.02, wz * 0.02, seed + 200);
    h += mountainHeight + cliffNoise * 3;
  }

  return h;
}

export function biomeInfo(id: BiomeId): BiomeInfo {
  switch (id) {
    case 'temperate':
      return {
        id,
        temp: 0.50,
        moisture: 0.52,
        tint: BIOME_TINT.temperate,
        treeDensity: 1.0,
        floraDensity: 1.0,
      };
    case 'taiga':
      return {
        id,
        temp: 0.25,
        moisture: 0.55,
        tint: BIOME_TINT.taiga,
        treeDensity: 0.92,
        floraDensity: 0.64,
      };
    case 'desert':
      return {
        id,
        temp: 0.78,
        moisture: 0.15,
        tint: BIOME_TINT.desert,
        treeDensity: 0.08, // в разы меньше — почти нет деревьев
        floraDensity: 0.12,
      };
    case 'savanna':
      return {
        id,
        temp: 0.70,
        moisture: 0.28,
        tint: BIOME_TINT.savanna,
        treeDensity: 0.25, // редкие деревья (баобаб, саксаул, пальма, юкка)
        floraDensity: 0.20, // сухая трава, редкие кусты
      };
    default:
      return {
        id: 'temperate',
        temp: 0.50,
        moisture: 0.52,
        tint: BIOME_TINT.temperate,
        treeDensity: 1.0,
        floraDensity: 1.0,
      };
  }
}

/** Legacy compatibility flag: the future Asian biome remains disabled. */
export const ASIAN_ENABLED = false;

/**
 * Границы snowline по температуре (в шейдере используются те же пороги,
 * что и в биомных weights): snowline = taiga_weight * (1 - ramp(0.30, 0.45, temp)).
 * Значение > 0.5 означает, что снег покрывает поверхность/хвою.
 */
const SNOWLINE_TEMP_LO = 0.30;
const SNOWLINE_TEMP_HI = 0.45;
const TAIGA_TEMP_LO = 0.10;
const TAIGA_TEMP_MID = 0.22;
const TAIGA_TEMP_COLD_LO = 0.34;
const TAIGA_TEMP_COLD_HI = 0.47;
const DESERT_TEMP_LO = 0.65;
const DESERT_TEMP_HI = 0.82;
const DESERT_MOISTURE_LO = 0.10;
const DESERT_MOISTURE_HI = 0.22;
const SAVANNA_TEMP_LO = 0.58;
const SAVANNA_TEMP_HI = 0.75;
const SAVANNA_MOISTURE_LO = 0.18;
const SAVANNA_MOISTURE_HI = 0.40;
const TEMPERATE_TEMP_LO = 0.28;
const TEMPERATE_TEMP_HI = 0.52;
const TEMPERATE_MOISTURE_LO = 0.18;
const TEMPERATE_MOISTURE_HI = 0.65;
const HOTWET_TEMP_LO = 0.55;
const HOTWET_TEMP_HI = 0.72;
const HOTWET_MOISTURE_LO = 0.42;
const HOTWET_MOISTURE_HI = 0.65;
const MOUNTAIN_ELEV_LO = 28.0;
const MOUNTAIN_ELEV_HI = 42.0;

/**
 * Общие GLSL-заглушки: hash noise, value noise, ramp.
 * Выносятся отдельно, чтобы reuse в askaClimate и askaMountainPotential
 * без дублирования.
 */
function askeGLSLCommon(): string {
  return /* glsl */ `
float askaHashNoise(vec2 p, float seed) {
  return fract(sin(p.x * 127.1 + p.y * 311.7 + seed * 74.7) * 43758.5453123) * 2.0 - 1.0;
}
float askaValueNoise(vec2 p, float seed) {
  vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  float a = askaHashNoise(i, seed), b = askaHashNoise(i+vec2(1.0,0.0), seed);
  float c = askaHashNoise(i+vec2(0.0,1.0), seed), d = askaHashNoise(i+vec2(1.0,1.0), seed);
  return (mix(mix(a,b,f.x),mix(c,d,f.x),f.y)+1.0)*0.5;
}
float askaRamp(float a, float b, float x) {
  if (a < b) { float t = clamp((x-a)/(b-a),0.0,1.0); return t*t*(3.0-2.0*t); }
  float t = clamp((x-b)/(a-b),0.0,1.0); return 1.0-t*t*(3.0-2.0*t);
}
`;
}

/** GLSL mirror of climateAt/valueNoise2D for biome tinting and material transitions. */
export function biomeTintGlsl(): string {
  const tf = CLIMATE.tempFreq.toFixed(6), mf = CLIMATE.moistureFreq.toFixed(6), wf = CLIMATE.warpFreq.toFixed(6);
  const wa = CLIMATE.warpAmplitude.toFixed(2), ls = CLIMATE.lapseStart.toFixed(2), lspan = CLIMATE.lapseSpan.toFixed(2), la = CLIMATE.lapseAmount.toFixed(3);
  const stlo = SNOWLINE_TEMP_LO.toFixed(2), sthi = SNOWLINE_TEMP_HI.toFixed(2);
  const tlo = TAIGA_TEMP_LO.toFixed(2), tmid = TAIGA_TEMP_MID.toFixed(2);
  const tclo = TAIGA_TEMP_COLD_LO.toFixed(2), tchi = TAIGA_TEMP_COLD_HI.toFixed(2);
  const dlo = DESERT_TEMP_LO.toFixed(2), dhi = DESERT_TEMP_HI.toFixed(2);
  const dplo = DESERT_MOISTURE_LO.toFixed(2), dphi = DESERT_MOISTURE_HI.toFixed(2);
  const slo = SAVANNA_TEMP_LO.toFixed(2), shi = SAVANNA_TEMP_HI.toFixed(2);
  const smlo = SAVANNA_MOISTURE_LO.toFixed(2), smhi = SAVANNA_MOISTURE_HI.toFixed(2);
  const telo = TEMPERATE_TEMP_LO.toFixed(2), tehi = TEMPERATE_TEMP_HI.toFixed(2);
  const temlo = TEMPERATE_MOISTURE_LO.toFixed(2), temhi = TEMPERATE_MOISTURE_HI.toFixed(2);
  const hlo = HOTWET_TEMP_LO.toFixed(2), hhi = HOTWET_TEMP_HI.toFixed(2);
  const hmlo = HOTWET_MOISTURE_LO.toFixed(2), hmhi = HOTWET_MOISTURE_HI.toFixed(2);
  const melo = MOUNTAIN_ELEV_LO.toFixed(2), mehi = MOUNTAIN_ELEV_HI.toFixed(2);
  const common = `${askeGLSLCommon()}`;
  return /* glsl */ `
${common}
// askaClimate — зеркало CPU climateAt (температура + влажность по координате).
vec2 askaClimate(vec3 wp, float seed) {
  float f = ${wf};
  float wx = (askaValueNoise(wp.xz*f+vec2(13.7,-21.3), seed+101.0)*2.0-1.0)*${wa};
  float wz = (askaValueNoise(wp.xz*f+vec2(-37.1,8.9), seed+202.0)*2.0-1.0)*${wa};
  vec2 q = wp.xz + vec2(wx, wz);
  float t = askaValueNoise(q*${tf}, seed+11.0) - askaRamp(${ls}, ${ls}+${lspan}, wp.y)*${la};
  float m = askaValueNoise(q*${mf}, seed+22.0);
  return clamp(vec2(t, m), 0.0, 1.0);
}
// askaMountainPotential — зеркало CPU mountainPotentialAt.
highp float askaMountainPotential(vec3 wp, float seed) {
  float f = ${wf} * 0.72;
  vec2 warp = vec2(
    (askaValueNoise(wp.xz*f+vec2(90.2,31.4),seed+305.0)*2.0-1.0)*45.0,
    (askaValueNoise(wp.xz*f+vec2(-44.8,72.6),seed+401.0)*2.0-1.0)*45.0
  );
  vec2 q = wp.xz + warp;
  float raw = askaValueNoise(q*0.0030, seed+503.0);
  return askaRamp(${melo}, ${mehi}, raw);
}
// askaBiomeTint — нормализованные weights, без elevation-хаков.
// Снег — только через taiga (по температуре) + mountain (по высоте).
// Палитры соответствуют BIOME_TINT / SNOW_CAP_TINT / MOUNTAIN_TINT из CPU.
vec3 askaBiomeTint(vec3 wp, float seed, float seaLevel) {
  vec2 c = askaClimate(wp, seed);
  float temp = c.x, moisture = c.y;

  // Сырые биомные веса (зеркало CPU biomeAt):
  // Taiga: холодные температуры
  float taigaRaw = askaRamp(${tlo}, ${tmid}, temp) * (1.0 - askaRamp(${tclo}, ${tchi}, temp));
  // Desert: горячие И очень сухие (moisture < 0.22)
  float desertRaw = askaRamp(${dlo}, ${dhi}, temp) * askaRamp(${dplo}, ${dphi}, moisture);
  // Savanna: горячие (0.58-0.75) И сухие (moisture 0.18-0.40), но не пустыня
  float savannaProduct = askaRamp(${slo}, ${shi}, temp) * askaRamp(${smlo}, ${smhi}, moisture);
  float savannaRaw = pow(savannaProduct, 0.7) * (1.0 - desertRaw);
  // Temperate: умеренные (0.28-0.52) И умеренная влажность, плюс горячие-влажные
  float temperateProduct = askaRamp(${telo}, ${tehi}, temp) * askaRamp(${temlo}, ${temhi}, moisture);
  float temperateRaw = max(pow(temperateProduct, 0.8), askaRamp(${hlo}, ${hhi}, temp) * askaRamp(${hmlo}, ${hmhi}, moisture));

  // Нормализованные weights
  float sum = taigaRaw + desertRaw + savannaRaw + temperateRaw;
  sum = max(sum, 1e-6);
  float wTemperate = temperateRaw / sum;
  float wTaiga     = taigaRaw / sum;
  float wDesert    = desertRaw / sum;
  float wSavanna   = savannaRaw / sum;

  // Базовый цвет по биому
  vec3 temperateCol = vec3(${BIOME_TINT.temperate[0].toFixed(3)}, ${BIOME_TINT.temperate[1].toFixed(3)}, ${BIOME_TINT.temperate[2].toFixed(3)});
  vec3 taigaCol     = vec3(${BIOME_TINT.taiga[0].toFixed(3)},     ${BIOME_TINT.taiga[1].toFixed(3)},     ${BIOME_TINT.taiga[2].toFixed(3)});
  vec3 desertCol    = vec3(${BIOME_TINT.desert[0].toFixed(3)},    ${BIOME_TINT.desert[1].toFixed(3)},    ${BIOME_TINT.desert[2].toFixed(3)});
  vec3 savannaCol   = vec3(${BIOME_TINT.savanna[0].toFixed(3)},   ${BIOME_TINT.savanna[1].toFixed(3)},   ${BIOME_TINT.savanna[2].toFixed(3)});
  vec3 col = temperateCol;
  col = mix(col, taigaCol,  wTaiga);
  col = mix(col, desertCol, wDesert);
  col = mix(col, savannaCol, wSavanna);

  // Mountain overlay: камень серый по степени mountain (не по высоте brute-force).
  float mountain = askaMountainPotential(wp, seed);
  col = mix(col, vec3(${MOUNTAIN_TINT[0].toFixed(3)}, ${MOUNTAIN_TINT[1].toFixed(3)}, ${MOUNTAIN_TINT[2].toFixed(3)}), mountain * 0.55);

  // Snowline: taiga (по температуре) + mountain (по высоте).
  // В саванне и пустыне снега нет.
  float taigaSnow = wTaiga * (1.0 - askaRamp(${stlo}, ${sthi}, temp));
  float mountainSnow = mountain * askaRamp(${melo}, ${mehi}, wp.y);
  float snowline = clamp(taigaSnow + mountainSnow, 0.0, 1.0);
  // Плавный переход 0.5..0.75 — без «стен».
  float snowCover = smoothstep(0.5, 0.75, snowline);
  col = mix(col, vec3(${SNOW_CAP_TINT[0].toFixed(3)}, ${SNOW_CAP_TINT[1].toFixed(3)}, ${SNOW_CAP_TINT[2].toFixed(3)}), snowCover * 0.8);

  return col;
}`;
}

/** Проверка, что GLSL генерируется без ошибок и имеет нужную структуру. */
export function validateBiomeTintGlsl(): string {
  const glsl = biomeTintGlsl();
  if (!glsl.includes('askaBiomeTint')) throw new Error('GLSL missing askaBiomeTint');
  if (!glsl.includes('askaClimate')) throw new Error('GLSL missing askaClimate');
  if (!glsl.includes('askaMountainPotential')) throw new Error('GLSL missing askaMountainPotential');
  if (glsl.includes('snowyRaw')) throw new Error('GLSL contains legacy snowyRaw');
  if (!glsl.includes('savannaRaw')) throw new Error('GLSL missing savannaRaw');
  if (!glsl.includes('vec3 savannaCol')) throw new Error('GLSL missing savannaCol');
  return glsl;
}
