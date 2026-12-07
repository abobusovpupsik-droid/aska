/**
 * ╔══════════════════════════════════════════════════════════════╗
 * ║  ЕДИНЫЙ КОНФИГ СВЕТА ASKA (Подшаг Б-2 «Свет v2»)              ║
 * ║  Все параметры освещения/атмосферы/тона вынесены сюда.        ║
 * ║  Ни один шейдер не хранит «магические» константы —            ║
 * ║  всё приходит через uniforms, заполняемые из этого объекта.   ║
 * ╚══════════════════════════════════════════════════════════════╝
 *
 * Все цвета — hex в sRGB (ColorManagement r170 сама переведёт в linear).
 * Все расстояния — мировые блоки (1 блок = 1 метр в «человеческом» масштабе).
 *
 * Что крутить и куда катится картинка:
 *   tone.exposure ......... экспозиция ACES (1.0 — нейтрально, 1.1–1.3 — светлее/кинематографичнее)
 *   sky.turbidity ......... мутность воздуха T∈[2,6]; меньше — глубже синь зенита, больше — белизна/дымка
 *   sky.skyBrightness ..... общая шкала яркости Preetham-неба (ккд/м² → HDR); больше = ярче небо и блики
 *   sky.sunDiskIntensity .. пиковая яркость диска солнца (ядро уходит в белое через ACES-плечо)
 *   fog.visibilityMeters .. дальность видимости V (контраст 2%, Косchmieder σ = 3.912/V);
 *                           меньше = гуще дымка, быстрее растворяется горизонт/граница чанков
 *   time.dayLengthSeconds . длина игровых суток в реальных секундах (1200 = 20 мин)
 *   shadows.cascade0/1 .... размеры теневых карт каскадов (px)
 *   shadows.pcfSize ....... сторона ядра PCF (3 или 5)
 *   shadows.maxDistance ... дальше этого расстояния тени растворяются (м)
 *   ssao.* ................ полноэкранный SSAO: 32 ядра, полное разрешение
 *   glint.* ............... микро-блик Cook–Torrance (GGX) от солнца; glint.enabled=false выключает
 *   ambient.* ............. непрямой свет: дневная/ночная румба неба и земли
 *   glowrock.* ............ тёплый блочный свет от Glowrock
 */

export const LIGHTING = {
  // ---------- Солнце / Луна ----------
  sun: {
    colorDay: 0xfff3de,   // высоко над горизонтом — почти белое
    colorLow: 0xff9a3c,   // у горизонта — огненное
    intensity: 3.2,       // прямой свет (линейный HDR)
  },
  moon: {
    color: 0xb9c8ff,
    intensity: 0.42,
  },

  // ---------- Тон-маппинг (ACES Filmic, через OutputPass) ----------
  tone: {
    exposure: 1.0,
  },

  // ---------- Небо по Preetham (1999) ----------
  sky: {
    turbidity: 3.4,        // T ∈ [2, 6] — мутность; 2 = кристально, 6 = дымка
    skyBrightness: 0.10,   // масштаб ккд/м² → linear HDR
    sunDiskIntensity: 6.5, // ядро солнца (ACES уведёт в белое)
    sunsetBoost: 1.35,     // усиление аэрозольного окрашивания у кромки солнца (огненность заката)
    thetaSMax: 1.50,       // кламп зенитного угла солнца (рад) — модель валидна до ~86°
    // Ночная палитра (Preetham — модель ясного дня; ночь задаётся явно)
    nightZenith: 0x050b1c,
    nightHorizon: 0x101a30,
    nightGround: 0x0b0e14,
  },

  // ---------- Туман по Koschmieder ----------
  fog: {
    visibilityMeters: 145, // V: при 128 м дальности T(edge) ≈ 0.032 — горизонт скрыт полностью
    caveFogColor: 0x0a0c12,// airlight под землёй (пещерная тьма)
  },

  // ---------- Сутки ----------
  time: {
    dayLengthSeconds: 1200, // скорость смены дня и ночи
  },

  // ---------- Тени (CSM, кастомный PCF в шейдере мира) ----------
  shadows: {
    cascade0: 4096,
    cascade1: 2048,
    split: 48.0,          // граница каскадов (м)
    pcfSize: 5,           // 5×5 rotated-Poisson + IGNoise
    maxDistance: 120.0,   // дальше — тени растворяются в дымке
    normalBias: 0.17,     // смещение приёмника по нормали против acne
  },

  // ---------- SSAO (полное разрешение) ----------
  ssao: {
    kernelSize: 32,
    radius: 5.0,
    minDistance: 0.0075,
    maxDistance: 0.11,
  },

  // ---------- Микро-блик Cook–Torrance (GGX) ----------
  glint: {
    enabled: true,
    strength: 0.16,        // сила спекуляра (умеренная — «влажная плёнка», не светофор)
    roughness: 0.32,       // шероховатость блика (листья/мокрый камень — сатин)
    fresnelF0: 0.04,       // диэлектрик (Шлик)
  },

  // ---------- Непрямой свет (hemi) ----------
  ambient: {
    skyDay: 0xaec6de,
    skyNight: 0x1a2338,
    groundDay: 0x6b5f4f,
    groundNight: 0x11111a,
    sunsetWarm: 0xd98a52,   // закатный подогрев румбы
  },

  // ---------- Glowrock (тёплый блочный свет) ----------
  glowrock: {
    color: 0xff9a42,
    intensity: 1.75,
    decay: 2,               // физический inverse-square
    dynamicIntensity: 9.0,  // 2 динамических точечных света от ближайших Glowrock
    dynamicDistance: 12.0,
  },
} as const;

/** Экстинкция Косchmieder из дальности видимости: σ = 3.912 / V */
export function koschmiederBeta(visibilityMeters: number): number {
  return 3.912 / Math.max(1.0, visibilityMeters);
}

/** Эффективное небо: всё, что нужно шейдерам (заполняется Game из LIGHTING) */
export interface LightingDerived {
  fogBeta: number;
  turbidity: number;
}

export const LIGHTING_DERIVED: LightingDerived = {
  fogBeta: koschmiederBeta(LIGHTING.fog.visibilityMeters),
  turbidity: LIGHTING.sky.turbidity,
};
