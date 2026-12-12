/**
 * БИОМЫ (Б-4): климат вместо «двух синусов влажности».
 *
 * Раньше тип дерева выбирался случайно из списка «кому подошла высота».
 * Поэтому дуб стоял рядом с елью, а сакура — в обычном лесу. Здесь климат
 * становится явной сущностью с двумя осями, как в реальной географии:
 *
 *   temperature — тепло (юг/низина тепло, верх холодно)
 *   moisture    — влажность (луг сырой, пустыня сухая)
 *
 * Оба поля — суммы синусов. Это не «шум ради шума»: суммы нужны потому, что
 * ровно те же формулы считаются в GLSL (см. BIOME_TINT_GLSL) для цвета
 * травы. Если поменять коэффициенты здесь, надо поменять и там — поэтому
 * константы вынесены в CLIMATE, и шейдерный чанк собирается из них.
 */

/** Коэффициенты климата. ОДИН источник правды: CPU-размещение и GPU-тинт. */
export const CLIMATE = {
  tempFreq: 0.009,
  moistFreq: 0.014,
  /** Похолодание с высотой: с 22 блоков до 36 температура падает на 0.45 */
  lapseStart: 22,
  lapseSpan: 14,
  lapseAmount: 0.45,
} as const;

export type BiomeId = 'temperate' | 'taiga' | 'meadow' | 'desert' | 'highland' | 'asian';

export interface BiomeInfo {
  id: BiomeId;
  /** Температура 0..1 (уже с поправкой на высоту) */
  temp: number;
  /** Влажность 0..1 */
  moisture: number;
  /** Цвет травы/листвы биома, sRGB 0..1 */
  tint: [number, number, number];
  /** Плотность деревьев (множитель к базовой) */
  treeDensity: number;
  /** Плотность подлеска (множитель к флоре) */
  floraDensity: number;
}

/** Трава биома: сочная зелень → олива → песок → снег. S ≤ 0.55, никакой кислоты. */
export const BIOME_TINT: Record<BiomeId, [number, number, number]> = {
  temperate: [0.34, 0.62, 0.24],
  taiga: [0.24, 0.42, 0.34],
  meadow: [0.48, 0.66, 0.26],
  desert: [0.72, 0.62, 0.32],
  highland: [0.42, 0.48, 0.40],
  asian: [0.52, 0.40, 0.46],
};

/** Климат в точке. Те же формулы — в GLSL (BIOME_TINT_GLSL). */
export function climateAt(
  wx: number,
  wz: number,
  seed: number,
  height: number,
): { temp: number; moisture: number } {
  const s = seed * 0.001;
  const f = CLIMATE.tempFreq;
  const rawT =
    Math.sin(wx * f + wz * f * 0.8 + s) * 0.6 +
    Math.sin(wx * f * 2.1 - wz * f * 1.7 + s * 2.0) * 0.4;
  let temp = rawT * 0.5 + 0.5;
  // Похолодание с высотой — как в горах: наверху тайга, а не луг.
  const lapse = Math.min(1, Math.max(0, (height - CLIMATE.lapseStart) / CLIMATE.lapseSpan));
  temp -= lapse * CLIMATE.lapseAmount;

  const mf = CLIMATE.moistFreq;
  const rawM =
    Math.sin(wx * mf + wz * mf * 0.6 + s * 0.9) * 0.6 +
    Math.sin(wx * mf * 2.7 - wz * mf * 1.9 + s * 1.9) * 0.4;
  const moisture = rawM * 0.5 + 0.5;

  return { temp: Math.max(0, Math.min(1, temp)), moisture: Math.max(0, Math.min(1, moisture)) };
}

/**
 * Определение биома. Пороги подобраны так, чтобы все шесть встречались
 * в реальном диапазоне высот мира (12..31, уровень моря 14).
 */
export function biomeAt(temp: number, moisture: number, height: number, seaLevel: number): BiomeId {
  if (height <= seaLevel + 1) return 'desert'; // пляж: песком и остаётся
  if (temp > 0.74 && moisture > 0.68) return 'asian'; // задел под азиатский биом
  if (moisture < 0.24) return 'desert';
  if (temp < 0.42 || height > 26) return 'taiga';
  if (moisture > 0.56) return 'temperate';
  if (moisture > 0.40) return 'meadow';
  return 'highland';
}

export function biomeInfo(id: BiomeId): BiomeInfo {
  const tint = BIOME_TINT[id];
  switch (id) {
    case 'taiga':
      return { id, temp: 0.3, moisture: 0.55, tint, treeDensity: 0.9, floraDensity: 0.75 };
    case 'meadow':
      return { id, temp: 0.55, moisture: 0.46, tint, treeDensity: 0.55, floraDensity: 1.25 };
    case 'desert':
      return { id, temp: 0.7, moisture: 0.15, tint, treeDensity: 0.06, floraDensity: 0.25 };
    case 'highland':
      return { id, temp: 0.45, moisture: 0.32, tint, treeDensity: 0.45, floraDensity: 0.6 };
    case 'asian':
      return { id, temp: 0.8, moisture: 0.75, tint, treeDensity: 0.85, floraDensity: 1.0 };
    case 'temperate':
    default:
      return { id, temp: 0.6, moisture: 0.62, tint, treeDensity: 1.0, floraDensity: 1.0 };
  }
}

/**
 * Азиатский биом выключен по требованию: сакура не должна появляться
 * в обычном лесу. Код и тайл остаются — включение одной константой.
 */
export const ASIAN_ENABLED = false;

/**
 * GLSL-версия климата для тинта: ровно те же формулы, что climateAt().
 * Так цвет травы на GPU и размещение деревьев на CPU не разъедутся.
 */
export function biomeTintGlsl(): string {
  const f = CLIMATE.tempFreq.toFixed(6);
  const mf = CLIMATE.moistFreq.toFixed(6);
  const ls = CLIMATE.lapseStart.toFixed(2);
  const lsp = CLIMATE.lapseSpan.toFixed(2);
  const la = CLIMATE.lapseAmount.toFixed(3);
  return /* glsl */ `
// --- Климат (Б-4). Зеркало src/world/biomes.ts:climateAt ---
vec2 askaClimate(vec3 wp, float seed) {
  float s = seed * 0.001;
  float f = ${f};
  float rawT = sin(wp.x * f + wp.z * f * 0.8 + s) * 0.6
             + sin(wp.x * f * 2.1 - wp.z * f * 1.7 + s * 2.0) * 0.4;
  float temp = rawT * 0.5 + 0.5;
  float lapse = clamp((wp.y - ${ls}) / ${lsp}, 0.0, 1.0);
  temp -= lapse * ${la};

  float mf = ${mf};
  float rawM = sin(wp.x * mf + wp.z * mf * 0.6 + s * 0.9) * 0.6
             + sin(wp.x * mf * 2.7 - wp.z * mf * 1.9 + s * 1.9) * 0.4;
  float moisture = rawM * 0.5 + 0.5;
  return vec2(clamp(temp, 0.0, 1.0), clamp(moisture, 0.0, 1.0));
}

// Палитра биомов: те же значения, что BIOME_TINT, но в линейном пространстве
// (тинт применяется к уже декодированному albedo).
vec3 askaBiomeTint(vec3 wp, float seed, float seaLevel) {
  vec2 c = askaClimate(wp, seed);
  float temp = c.x, moist = c.y;

  // Тинт работает КАК МНОЖИТЕЛЬ на grayscale-тайл. Прежние значения были
  // тёмными (0.24…0.34 в красном) — после умножения на серую рампу крона и
  // газон уходили в почти чёрную массу. Здесь цвета светлее и чище, чтобы
  // итог = «сочная зелень», а не «олива в тени».
  vec3 cTemperate = vec3(0.46, 0.78, 0.32);
  vec3 cTaiga     = vec3(0.32, 0.54, 0.44);
  vec3 cMeadow    = vec3(0.60, 0.82, 0.34);
  vec3 cDesert    = vec3(0.84, 0.74, 0.42);
  vec3 cHighland  = vec3(0.54, 0.60, 0.50);

  // Плавные переходы вместо порогов: у порога видны ступеньки, а газон
  // не должен «резаться» по прямой линии на границе биомов.
  vec3 col = cTemperate;
  col = mix(col, cMeadow, smoothstep(0.56, 0.40, moist) * smoothstep(0.42, 0.60, temp));
  col = mix(col, cHighland, smoothstep(0.40, 0.26, moist) * smoothstep(0.55, 0.40, temp));
  col = mix(col, cDesert, smoothstep(0.24, 0.12, moist));
  col = mix(col, cTaiga, smoothstep(0.42, 0.30, temp));
  // Пляж — песок независимо от климата.
  col = mix(col, cDesert, smoothstep(2.5, 0.5, wp.y - seaLevel));

  // Насыщенность держим в «сочной» зоне: обесцвечиваем к luminance на 20 %.
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(lum), col, 0.7);
  return col;
}
`;
}
