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
 *   ssao.* ................ SSAO half-res (postprocessing), 32 taps, rings=7
 *   ssgi.* ................ SSGI (realism-effects на postprocessing): steps/spp/denoise
 *   ssr.enabled ........... только флаг (реализация — с водой, Подшаг Жидкости)
 *   glint.* ............... микро-блик Cook–Torrance (GGX) от солнца; glint.enabled=false выключает
 *   ambient.* ............. непрямой свет: дневная/ночная румба неба и земли
 *   glowrock.* ............ тёплый блочный свет от Glowrock
 */

export const LIGHTING = {
  // ---------- Солнце / Луна ----------
  sun: {
    colorDay: 0xffe0a8,   // золотое солнце (было почти белым — выжигало света)
    colorLow: 0xff7a1e,   // у горизонта — огненное
    intensity: 3.35,      // чуть ниже: AGX держит света иначе, нужен запас
  },
  moon: {
    color: 0xb9c8ff,
    intensity: 0.42,
  },

  // ---------- Вода ----------
  water: {
    refraction: true,       // экранное преломление дна (default ON — просьба пользователя)
    refractScale: 0.045,    // сила искажения UV (×1/dist falloff в шейдере)
    refractStrength: 0.85,  // доля сцены под водой в цвете (1 = полностью дно+небо вместо краски)
    refractionHalfRes: true,// половинное разрешение препасса
  },

  // ---------- Тон-маппинг (AGX, секция в Game.ts) ----------
  // Grading (белый баланс / vibrance / saturation / contrast / холодные тени) —
  // ColorGradingEffect до AGX (линейный HDR), конфигурация в Game.ts.
  tone: {
    // 0.88 → 1.02: кадры уходили в темноту (замер: средняя яркость 60 из 255 в
    // полдень — это «сумерки», а не день). Экспозиция поднята вместе с румбой
    // неба, см. ambient.skyDayEnergy.
    exposure: 1.02,
  },

  // ---------- Color grading (stylized Minecraft): WB + vibrance + холодные тени ----------
  grading: {
    temperatureK: 6150,      // тёплый баланс белого (золотой свет)
    vibrance: 0.24,          // сочная зелень/трава при AGX
    saturation: 0.15,        // глобальная насыщенность
    contrast: 0.08,          // контраст вокруг линейного mid-gray (0.18)
    pivot: 0.18,             // линейный mid-gray
    shadowTint: 0x86b4ff,    // холодные синие тени
    shadowRange: 0.26,       // до какого luma действует тинт
    shadowStrength: 0.3,     // сила подмеса теней
  },

  // ---------- Небо (Hosek–Wilkie 2012 по умолчанию; Preetham — переключатель) ----------
  sky: {
    model: 'hosek' as 'hosek' | 'preetham', // 'hosek' — физика измеренных небес; 'preetham' — классика 1999
    turbidity: 3.0,        // T ∈ [1, 10] для Hosek (Preetham валиден лишь [2, 6])
    groundAlbedo: 0.1,     // отражение земли (трава ≈ 0.09 по измерениям)
    skyBrightness: 0.082,  // масштаб XYZ → linear HDR
    sunDiskIntensity: 6.5, // ядро солнца (ACES уведёт в белое)
    // Ночная палитра (модели неба — дневные; ночь задаётся явно)
    nightZenith: 0x050b1c,
    nightHorizon: 0x101a30,
    nightGround: 0x0b0e14,
  },

  // ---------- Туман по Koschmieder ----------
  fog: {
    // V: T(30м)=0.86, T(128м)=0.51, T(300м)=0.21 — почти незаметна вблизи;
    // дальние панорамы срезает Height Fog (см. ниже), а не «серая стена»
    visibilityMeters: 750,
    caveFogColor: 0x0a0c12,// airlight под землёй (пещерная тьма)
    // Height Fog: плотность падает с высотой по exp(-(y-baseY)/falloff);
    // в низинах у воды — полный σ, на холмах (y≈40+) — в разы меньше
    heightBaseY: 16,
    heightFalloff: 24,
    heightMinFactor: 0.15,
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
  // ---------- SSAO (postprocessing SSAOEffect, half-res + depth-aware upsample) ----------
  ssao: {
    // ВЫКЛЮЧЕН. Замер ВЧ-шума кадра (средняя |Δ| соседних пикселей):
    //   листва 4.87 с AO → 3.97 без; вода 2.99 → 1.70; берег 4.41 → 3.02.
    // Визуально: с AO листва и вода покрыты мелким тёмным крапом, без AO —
    // чистые. SSAO считает 32 тапа по 64×64 noise-текстуре и НЕ денойзит
    // результат; на нашей плоскости-доминирующей сцене это даёт регулярный
    // шум, который TRAA не убирает (шум пространственный).
    // Контактные затемнения при этом не теряются: их даёт SSGI (GI с
    // клэмпом честности). Runtime opt-in живёт в GraphicsSettings.ssao;
    // все четыре tier defaults сейчас false, а ?ssao=on/off — diagnostic override.
    samples: 32,               // taps per pixel (rings=7; не кратно 7)
    rings: 7,                  // спиральные кольца
    radius: 0.15,              // радиус окклюзии (доля разрешения)
    intensity: 1.0,
    worldDistanceThreshold: 6, // AO затухает дальше 6 м — только контактные тени
    worldDistanceFalloff: 2.0,
    worldProximityThreshold: 0.45,
    worldProximityFalloff: 0.22,
    bias: 0.025,
    luminanceInfluence: 0.6,
    // FULL-RES. При half-res depth-aware upsample AO «звенит»: соседние
    // пиксели получают окклюзию из разных текселей буфера половинного
    // разрешения, и на ровных поверхностях (вода, камень) появляется крап.
    // Замер: ВЧ-шум на воде 2.99 (AO вкл) против 1.71 (AO выкл) — источник
    // именно здесь, а не в воде. SSAO у нас дешёвый на фоне SSGI, полное
    // разрешение по картинке важнее.
    resolutionScale: 1.0,
  },

  // ---------- SSGI (realism-effects SSGIEffect): диффузный отскок света ----------
  // Трава → зелёный отсвет на камнях, листва → тёплый подлесок.
  ssgi: {
    enabled: true,
    // FULL-RES. Half-res + depth-aware upsample был вторым (после SSAO)
    // источником крапа: соседние пиксели берут GI из разных текселей буфера
    // половинного разрешения. Замер ВЧ-шума: вода 3.02 (half) → 2.16 (GI выкл).
    resolutionScale: 1.0,
    steps: 20,                 // шаги луча
    refineSteps: 5,            // уточняющие шаги у поверхности
    spp: 2,                    // samples per pixel (temporal SVGF сглаживает)
    distance: 12,              // дальность трассировки отскока (м) — чуть дальше для крупных строений
    thickness: 2.0,            // условная толщина поверхности (м)
    maxRoughness: 1.0,
    blend: 0.82,               // temporal blend SVGF (плотнее накопление = меньше зерна)
    denoiseIterations: 4,      // четыре прохода бокса — плотный деноиз, крап уходит
    denoiseKernel: 5,          // 5×5 tap-kernel: шире размытие шума SVGF
    denoiseDiffuse: 22,
    denoiseSpecular: 18,
    depthPhi: 3,
    normalPhi: 50,
    roughnessPhi: 1,
    // importanceSampling: ВЫКЛ. Нужная realism-effects CPU-readable equirect
    // (image.data) для histogram-CDF воркера; PMREM-текстура из fromScene() —
    // GPU framebuffer без CPU data → воркер падает
    // (Cannot read properties of undefined (reading 'length')).
    importanceSampling: false,
    missedRays: false,
    giBoost: 4.0,              // усиление непрямого света ×4 (просьба пользователя: «хочу, чтобы цвела»; прямой свет не трогает)

    // ---------- ЧЕСТНОСТЬ И ГИБКОСТЬ (Б-2.3) ----------
    // Гейт экспозиции: энергия отскока не может превышать приходящий свет.
    // Прямой свет уже посчитан в RenderPass по физике (у нас нет физических
    // единиц, но соотношение «луна в 8 раз слабее солнца» сохраняется).
    // Поэтому непрямой свет ОБЯЗАН следовать за солнцем, иначе ночью он
    // остаётся дневным и превращается в подсветку из ниоткуда.
    // 1.0 — строго по солнцу; меньше — приглушение, больше — свободнее.
    dayGate: 1.0,
    // Минимальная доля: сколько отскока остаётся в полной темноте
    // (пещеры: отскок от Glowrock и лавы). 0 — ночью GI не светит вовсе.
    dayFloor: 0.06,
    // Ограничитель яркости непрямого света: сколько раз он может превысить
    // локальную яркость прямого света в том же пикселе. Это и есть защита от
    // «свечения»: GI добавляет свет, но не изобретает его. 0 — не ограничивать.
    maxGiRatio: 1.6,
  },

  // ---------- SSR (ТОЛЬКО ФЛАГ; включать с водой, Подшаг Жидкости) ----------
  ssr: {
    enabled: false,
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
    // Небо в тенях: заметно светлее прежнего 0x93c2ec. Замер по кадру в полдень
    // дал (0,15,36) на вертикальных гранях — это была «щель», а не тень.
    skyDay: 0xb4d6ff,
    skyNight: 0x1a2338,
    // Отражение от травы/земли: тёплое и светлое, чтобы низ блоков не чернел.
    groundDay: 0x8f8168,
    groundNight: 0x11111a,
    sunsetWarm: 0xd98a52,   // закатный подогрев румбы
    /**
     * ВКЛАД НЕБА В ТЕНЬ. Раньше румба умножалась на 0.8 и в шейдере на 0.34 у
     * грани, повёрнутой от неба, — суммарно выходило ~0.27, и обращённые к
     * камере грани блоков (треть экрана!) становились почти чёрными полосами.
     * Теперь: 1.0 здесь и мягкая доля 0.62 вместо 0.34 в шейдере.
     * Это физически честнее: у отражённого света нет «чёткой тени».
     */
    bounce: 1.0,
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

/**
 * Баланс белого из цветовой температуры (Tanner Helland, приближённо).
 * Возвращает линейные множители RGB относительно нейтрального 6500 K:
 * [r, g, b], нормализованные так, чтобы g ≈ 1.
 *
 * Вынесено из Game.ts: тем же грейдингом пользуется заставка меню
 * (MenuBackdrop), и дублировать формулу — значит гарантированно
 * разъехаться по цвету между меню и игрой.
 */
export function whiteBalanceFromKelvin(kelvin: number): [number, number, number] {
  const ref = whiteBalanceRaw(6500);
  const raw = whiteBalanceRaw(kelvin);
  return [raw[0] / ref[0], raw[1] / ref[1], raw[2] / ref[2]];
}

function whiteBalanceRaw(kelvin: number): [number, number, number] {
  const t = Math.min(40000, Math.max(1000, kelvin)) / 100;
  const chan = (x: number) => Math.min(255, Math.max(0, x)) / 255;
  let r: number, g: number, b: number;
  if (t <= 66) r = 255;
  else r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
  if (t <= 66) g = 99.4708025861 * Math.log(t) - 161.1195681661;
  else g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  if (t >= 66) b = 255;
  else if (t <= 19) b = 0;
  else b = 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return [chan(r), chan(g), chan(b)];
}
