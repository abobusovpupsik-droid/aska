/** Deterministic climate, biome weights and highland overlay (Phase 5.3). */

export const CLIMATE = {
  tempFreq: 0.009,
  moistureFreq: 0.010,
  warpFreq: 0.0027,
  warpAmplitude: 22,
  lapseStart: 25,
  lapseSpan: 25,
  lapseAmount: 0.62,
} as const;

export type BiomeId = 'temperate' | 'taiga' | 'desert' | 'snowy';
export type BaseBiome = BiomeId;

export interface BiomeSample {
  primary: BiomeId;
  temp: number;
  moisture: number;
  weights: Record<BiomeId, number>;
  /** Independent highland overlay weight. */
  mountain: number;
  /** Snow/climate/elevation cover weight. */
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

/**
 * Явные палитры по биомам — одним числом RGB (0..1).
 *
 * Отдельные породы получают свой tint в CrownMesh/FloraLayer поверх этого
 * базового цвета (хвоя холоднее лиственных, пескопривычная пальма ярче и т.д.).
 *
 * Hex / HSV для отчёта:
 *   temperate ( mixed/leс mixed )  #77c45a  HSV(93°, 59%, 78%)  warm saturated green
 *   taiga       #3f6b4c  HSV(142°, 38%, 42%)  dark cold blue-green
 *   desert      #d9a85a  HSV(39°, 64%, 85%)  warm sand
 *   snowy       #9fb8c4  HSV(196°, 24%, 77%)  cold blue-white
 *   mountain    #808a82  HSV(117°, 5%, 54%)  stone gray (overlay)
 *   snowCap     #e8eef2  HSV(195°, 17%, 93%)  snow white-blue
 */
export const BIOME_TINT: Record<BiomeId, [number, number, number]> = {
  temperate: [0.46, 0.78, 0.32], // #77c45a  warm saturated green (mixed forest grass/leaves base)
  taiga:      [0.22, 0.46, 0.38], // #3b7561  dark cold blue-green (conifer canopy base — хвоя темнее лиственных)
  desert:     [0.85, 0.66, 0.35], // #d9a85a  warm sand (песок)
  snowy:      [0.62, 0.72, 0.78], // #9fb6c4  cold blue-white (снежный биом — почти белый, холодный оттенок)
};

/**
 * Точка snowCap (снежная шапка хвои/поверхности) — чистый snow white-blue.
 * Используется в GLSL как конечный цвет снега поверх биомного tint.
 */
export const SNOW_CAP_TINT: [number, number, number] = [0.91, 0.93, 0.95]; // #e8eef2

/**
 * Камень гор (mountain overlay) — серый, применяется как mix к базовому цвету.
 */
export const MOUNTAIN_TINT: [number, number, number] = [0.47, 0.51, 0.50]; // #788280 (≈ #808a82)

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const smooth01 = (v: number): number => { const t = clamp01(v); return t * t * (3 - 2 * t); };
const smoothRange = (a: number, b: number, v: number): number => {
  if (a === b) return v >= b ? 1 : 0;
  return a < b ? smooth01((v - a) / (b - a)) : 1 - smooth01((v - b) / (a - b));
};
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

/** Broad seeded warped climate fields. No mutable state, Math.random or DOM. */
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

/** The one public world-coordinate biome API. High mountains overlay base climate. */
export function biomeAt(wx: number, wz: number, seed: number, height: number, seaLevel = 14): BiomeSample {
  const { temp, moisture } = climateAt(wx, wz, seed, height);
  const snowy = 1 - smoothRange(0.10, 0.23, temp);
  const taiga = smoothRange(0.10, 0.22, temp) * (1 - smoothRange(0.34, 0.47, temp));
  const arid = smoothRange(0.61, 0.78, temp) * (1 - smoothRange(0.25, 0.43, moisture));
  const temperate = Math.max(0, 1 - snowy - taiga - arid);
  const sum = Math.max(1e-8, snowy + taiga + arid + temperate);
  const weights: Record<BiomeId, number> = {
    temperate: temperate / sum,
    taiga: taiga / sum,
    desert: arid / sum,
    snowy: snowy / sum,
  };
  let primary: BiomeId = 'temperate';
  for (const id of ['taiga', 'desert', 'snowy'] as const) if (weights[id] > weights[primary]) primary = id;

  const range = mountainPotentialAt(wx, wz, seed);
  const elevation = smoothRange(Math.max(seaLevel + 7, 21), 43, height);
  const mountain = clamp01(range * elevation);
  const highCold = smoothRange(0.52, 0.20, temp) * smoothRange(31, 45, height);
  const snowline = clamp01(Math.max(weights.snowy, weights.taiga * smoothRange(0.43, 0.30, temp), mountain * highCold));
  return { primary, temp, moisture, weights, mountain, snowline };
}

export function biomeInfo(id: BiomeId): BiomeInfo {
  switch (id) {
    case 'taiga': return { id, temp: 0.28, moisture: 0.58, tint: BIOME_TINT.taiga, treeDensity: 0.92, floraDensity: 0.64 };
    case 'desert': return { id, temp: 0.78, moisture: 0.18, tint: BIOME_TINT.desert, treeDensity: 0.32, floraDensity: 0.12 };
    case 'snowy': return { id, temp: 0.08, moisture: 0.62, tint: BIOME_TINT.snowy, treeDensity: 0.56, floraDensity: 0.34 };
    default: return { id: 'temperate', temp: 0.58, moisture: 0.58, tint: BIOME_TINT.temperate, treeDensity: 1, floraDensity: 1 };
  }
}

/** Legacy compatibility flag: the future Asian biome remains disabled. */
export const ASIAN_ENABLED = false;

/**
 * Границы snowline по температуре (в шейдере ������оятся те же пороги,
 * что и в биомных weights): snowline = max(snowy_weight, taiga_weight * coldFactor).
 * Значение > 0.5 означает, что снег покрывает поверхность/хвою.
 */
const SNOWLINE_TEMP_LO = 0.10;
const SNOWLINE_TEMP_HI = 0.23;
const TAIGA_TEMP_LO = 0.10;
const TAIGA_TEMP_MID = 0.22;
const TAIGA_TEMP_COLD_LO = 0.34;
const TAIGA_TEMP_COLD_HI = 0.47;
const TAIGA_SNOWLINE_TEMP_LO = 0.30;
const TAIGA_SNOWLINE_TEMP_HI = 0.43;
const DESERT_TEMP_LO = 0.61;
const DESERT_TEMP_HI = 0.78;
const DESERT_MOISTURE_LO = 0.25;
const DESERT_MOISTURE_HI = 0.43;
const MOUNTAIN_ELEV_LO = 21.0;
const MOUNTAIN_ELEV_HI = 43.0;
const MOUNTAIN_SNOWLINE_TEMP_LO = 0.20;
const MOUNTAIN_SNOWLINE_TEMP_HI = 0.52;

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
  const sll = SNOWLINE_TEMP_LO.toFixed(2), slh = SNOWLINE_TEMP_HI.toFixed(2);
  const tlo = TAIGA_TEMP_LO.toFixed(2), tmid = TAIGA_TEMP_MID.toFixed(2);
  const tclo = TAIGA_TEMP_COLD_LO.toFixed(2), tchi = TAIGA_TEMP_COLD_HI.toFixed(2);
  const tsll = TAIGA_SNOWLINE_TEMP_LO.toFixed(2), tslh = TAIGA_SNOWLINE_TEMP_HI.toFixed(2);
  const dlo = DESERT_TEMP_LO.toFixed(2), dhi = DESERT_TEMP_HI.toFixed(2);
  const mlo = DESERT_MOISTURE_LO.toFixed(2), mhi = DESERT_MOISTURE_HI.toFixed(2);
  const melo = MOUNTAIN_ELEV_LO.toFixed(2), mehi = MOUNTAIN_ELEV_HI.toFixed(2);
  const msll = MOUNTAIN_SNOWLINE_TEMP_LO.toFixed(2), mslh = MOUNTAIN_SNOWLINE_TEMP_HI.toFixed(2);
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
// Подаётся после askaClimate, чтобы не загромождать вершинные атрибуты.
highp float askaMountainPotential(vec3 wp, float seed) {
  float f = ${wf} * 0.72;
  vec2 warp = vec2(
    (askaValueNoise(wp.xz*f+vec2(90.2,31.4),seed+305.0)*2.0-1.0)*45.0,
    (askaValueNoise(wp.xz*f+vec2(-44.8,72.6),seed+401.0)*2.0-1.0)*45.0
  );
  vec2 q = wp.xz + warp;
  float raw = askaValueNoise(q*0.0030, seed+503.0);
  // soft thresholds 0.43..0.69 — зеркало CPU mountainPotentialAt.
  return askaRamp(${melo}, ${mehi}, raw);
}
// askaBiomeTint — нормализованные weights, без elevation-хаков.
// Снег и камень — только через snowline/mountain (зеркало biomeAt).
// Палитры соответствуют BIOME_TINT / SNOW_CAP_TINT / MOUNTAIN_TINT из CPU.
vec3 askaBiomeTint(vec3 wp, float seed, float seaLevel) {
  vec2 c = askaClimate(wp, seed);
  // Сырые биомные веса (как в biomeAt, но на GLSL).
  float snowyRaw   = 1.0 - askaRamp(${sll}, ${slh}, c.x);
  float taigaRaw   = askaRamp(${tlo}, ${tmid}, c.x) * (1.0 - askaRamp(${tclo}, ${tchi}, c.x));
  float desertRaw  = askaRamp(${dlo}, ${dhi}, c.x) * (1.0 - askaRamp(${mlo}, ${mhi}, c.y));
  float temperateRaw = 1.0 - snowyRaw - taigaRaw - desertRaw;
  // Нормализованные weights — зеркало biomeAt.weights.
  float sum = snowyRaw + taigaRaw + desertRaw + temperateRaw;
  sum = max(sum, 1e-6);
  float wTemperate = temperateRaw / sum;
  float wTaiga     = taigaRaw / sum;
  float wDesert    = desertRaw / sum;
  float wSnowy     = snowyRaw / sum;
  // Базовый цвет по биому — нормализованный mix, зеркало biomeAt.
  vec3 temperateCol = vec3(${BIOME_TINT.temperate[0].toFixed(3)}, ${BIOME_TINT.temperate[1].toFixed(3)}, ${BIOME_TINT.temperate[2].toFixed(3)});
  vec3 taigaCol     = vec3(${BIOME_TINT.taiga[0].toFixed(3)},     ${BIOME_TINT.taiga[1].toFixed(3)},     ${BIOME_TINT.taiga[2].toFixed(3)});
  vec3 desertCol    = vec3(${BIOME_TINT.desert[0].toFixed(3)},    ${BIOME_TINT.desert[1].toFixed(3)},    ${BIOME_TINT.desert[2].toFixed(3)});
  vec3 snowyCol     = vec3(${BIOME_TINT.snowy[0].toFixed(3)},     ${BIOME_TINT.snowy[1].toFixed(3)},     ${BIOME_TINT.snowy[2].toFixed(3)});
  vec3 col = temperateCol;
  col = mix(col, taigaCol,  wTaiga);
  col = mix(col, snowyCol,  wSnowy);
  col = mix(col, desertCol, wDesert);
  // Mountain overlay: камень серый по степени mountain (не по высоте brute-force).
  float mountain = askaMountainPotential(wp, seed) * askaRamp(${melo}, ${mehi}, wp.y);
  col = mix(col, vec3(${MOUNTAIN_TINT[0].toFixed(3)}, ${MOUNTAIN_TINT[1].toFixed(3)}, ${MOUNTAIN_TINT[2].toFixed(3)}), mountain * 0.55);
  // Snowline: по температуре + mountain, как в biomeAt.
  float mountainHighCold = askaRamp(${msll}, ${mslh}, c.x) * askaRamp(31.0, 45.0, wp.y);
  float snowlineRaw = max(wSnowy, wTaiga * askaRamp(${tsll}, ${tslh}, c.x));
  float snowline = clamp(snowlineRaw + mountainHighCold * 0.5, 0.0, 1.0);
  // Снег поверх биомного tint: при snowline > 0.5.
  // Плавный переход 0.5..0.75 — без «стен».
  float snowCover = smoothstep(0.5, 0.75, snowline);
  col = mix(col, vec3(${SNOW_CAP_TINT[0].toFixed(3)}, ${SNOW_CAP_TINT[1].toFixed(3)}, ${SNOW_CAP_TINT[2].toFixed(3)}), snowCover * 0.8);
  return col;
}`;
}
