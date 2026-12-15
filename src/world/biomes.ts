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

export const BIOME_TINT: Record<BiomeId, [number, number, number]> = {
  temperate: [0.46, 0.78, 0.32],
  taiga: [0.32, 0.54, 0.44],
  desert: [0.84, 0.74, 0.42],
  snowy: [0.62, 0.74, 0.78],
};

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

/** GLSL mirror of climateAt/valueNoise2D for biome tinting and material transitions. */
export function biomeTintGlsl(): string {
  const tf = CLIMATE.tempFreq.toFixed(6), mf = CLIMATE.moistureFreq.toFixed(6), wf = CLIMATE.warpFreq.toFixed(6);
  const wa = CLIMATE.warpAmplitude.toFixed(2), ls = CLIMATE.lapseStart.toFixed(2), lspan = CLIMATE.lapseSpan.toFixed(2), la = CLIMATE.lapseAmount.toFixed(3);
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
vec2 askaClimate(vec3 wp, float seed) {
  float f=${wf};
  float wx=(askaValueNoise(wp.xz*f+vec2(13.7,-21.3),seed+101.0)*2.0-1.0)*${wa};
  float wz=(askaValueNoise(wp.xz*f+vec2(-37.1,8.9),seed+202.0)*2.0-1.0)*${wa};
  vec2 q=wp.xz+vec2(wx,wz);
  float t=askaValueNoise(q*${tf},seed+11.0)-askaRamp(${ls},${ls}+${lspan},wp.y)*${la};
  float m=askaValueNoise(q*${mf},seed+22.0);
  return clamp(vec2(t,m),0.0,1.0);
}
vec3 askaBiomeTint(vec3 wp, float seed, float seaLevel) {
  vec2 c=askaClimate(wp,seed);
  float snowy=1.0-askaRamp(0.10,0.23,c.x);
  float taiga=askaRamp(0.10,0.22,c.x)*(1.0-askaRamp(0.34,0.47,c.x));
  float desert=askaRamp(0.61,0.78,c.x)*(1.0-askaRamp(0.25,0.43,c.y));
  vec3 col=vec3(0.46,0.78,0.32);
  col=mix(col,vec3(0.32,0.54,0.44),taiga);
  col=mix(col,vec3(0.62,0.74,0.78),snowy);
  col=mix(col,vec3(0.84,0.74,0.42),desert);
  float high=smoothstep(21.0,43.0,wp.y);
  col=mix(col,vec3(0.55,0.59,0.57),high*0.68);
  col=mix(col,vec3(0.84,0.74,0.42),smoothstep(2.5,0.5,wp.y-seaLevel));
  return col;
}
`;
}
