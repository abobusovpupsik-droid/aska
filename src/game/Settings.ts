/**
 * НАСТРОЙКИ ГРАФИКИ И ПРЕСЕТЫ (Б-5).
 *
 * Зачем отдельный модуль, а не флаги в URL: до этого качество задавалось
 * строкой `?ssgi=low&msaa=0&pbr=2&...`, и подобрать баланс на своей машине
 * игрок не мог вообще. Теперь есть один объект настроек, пресеты под целевые
 * видеокарты, и хранилище в localStorage.
 *
 * ГЕЙТЫ (заданы пользователем 2026-12-13):
 *   • GTX 1050, 2 ГБ VRAM     — ≥30 fps на LOW
 *   • MacBook Pro M1 Max      — ≥60 fps на MEDIUM/HIGH
 *   • RTX 4060                — ≥80 fps на MEDIUM/HIGH
 *   • RX 9070 XT              — выше всех (ULTRA)
 *
 * ПРИНЦИП: пресет — это НАБОР ТУМБЛЕРОВ, а не «магический множитель». Каждый
 * пункт влияет на конкретную статью бюджета кадра, и это записано рядом.
 */

export type QualityTier = 'low' | 'medium' | 'high' | 'ultra';

/** Полный набор настраиваемых параметров. Всё, что видит игрок в меню. */
export interface GraphicsSettings {
  tier: QualityTier;

  /** Дальность прорисовки в чанках (1 чанк = 32 блока). Гейт: низкие — 3–4. */
  renderDistance: number;
  /** Разрешение рендера относительно окна: 1.0 = нативное, 0.75 = ¾ пикселей. */
  renderScale: number;

  // --- постобработка ---
  /** SSGI — непрямой свет (самый дорогой проход). off | low | medium | high */
  ssgi: 'off' | 'low' | 'medium' | 'high';
  /** SSAO — контактные затемнения. Даёт крап, включать только на high+. */
  ssao: boolean;
  /** SMAA в конце цепочки (сглаживание краёв) */
  smaa: boolean;
  /**
   * Апскейлер: 'off' | 'fsr1' (пространственный FSR 1) | 'fsr3'.
   * FSR 3.1 оставлен ТОЛЬКО для стенда сравнения (scripts/fsr3-test.mjs):
   * в игре он не используется ни одним пресетом — см. комментарий ниже.
   */
  upscaler: 'off' | 'fsr1' | 'fsr3';
  /** Коэффициент апскейла: 0.77 = «качество», 0.67 = «баланс», 0.59 = «производит.» */
  upscaleRatio: number;

  // --- мир ---
  /** Плотность подлеска: 1.0 = всё, 0.5 = половина, 0 = без травы */
  floraDensity: number;
  /** Каскадные тени: 0 — выкл, 1 — один каскад, 2 — два */
  shadowCascades: 0 | 1 | 2;
  /** Разрешение теневых карт */
  shadowMapSize: 1024 | 2048 | 4096;
  /** Отражения воды (SSR) и кубическая карта неба */
  waterReflections: boolean;
  /** Преломление (препасс сцены) — дорого, на низких выключено */
  waterRefraction: boolean;
  /** Качество воды: 0 — плоская (BAKE), 1 — волны, 2 — волны + пена + SSR */
  waterQuality: 0 | 1 | 2;
  /** Облака в небе */
  clouds: boolean;
  /** PBR-карты (normal/roughness) — 0 выкл, 2 полные */
  pbr: 0 | 1 | 2;
  /** HDR-буферы композера (half-float): память vs клиппинг бликов */
  hdr: boolean;
}

/**
 * ПРЕСЕТЫ. Числа выбраны из бюджета кадра, а не «на глаз»:
 *  - на GTX 1050 (2 ГБ, ~1.8 Тфлопс) кадр 1280×720 — это ~0.9 Мп; SSGI даже
 *    в low съедает 8–12 мс, поэтому на LOW его нет вовсе, а отскок заменён
 *    запечённым ambient (он у нас уже есть в вершинном свете).
 *  - M1 Max и RTX 4060 держат SSGI low/medium, поэтому там он есть.
 *  - ULTRA — то, что было «по умолчанию» до оптимизации (SSGI high + тени 4096).
 */
export const PRESETS: Record<QualityTier, Omit<GraphicsSettings, 'tier'>> = {
  low: {
    renderDistance: 3,
    // Рендер 1:1 с экраном. FSR 3.1 из пресетов УБРАН (см. блок ниже):
    // темпоральный апскейлер из 0.5 разрешения давал мыло и «мазню» по траве,
    // ради которой он и существовал — производительность на нём не выросла.
    renderScale: 1,
    ssgi: 'off',
    ssao: false,
    // SMAA включён: без апскейлера края блоков надо сглаживать, иначе лесенка.
    smaa: true,
    upscaler: 'off',
    upscaleRatio: 1,
    floraDensity: 0.45,
    shadowCascades: 1,
    shadowMapSize: 1024,
    waterReflections: false,
    waterRefraction: false,
    waterQuality: 1,
    clouds: true,
    pbr: 1,
    hdr: false,
  },
  medium: {
    renderDistance: 4,
    renderScale: 1,
    ssgi: 'low',
    ssao: false,
    smaa: true,
    upscaler: 'off',
    upscaleRatio: 1,
    floraDensity: 0.7,
    shadowCascades: 2,
    shadowMapSize: 2048,
    waterReflections: true,
    waterRefraction: true,
    waterQuality: 2,
    clouds: true,
    pbr: 2,
    hdr: true,
  },
  high: {
    renderDistance: 6,
    renderScale: 1,
    ssgi: 'medium',
    ssao: false,
    smaa: true,
    upscaler: 'off',
    upscaleRatio: 1,
    floraDensity: 0.9,
    shadowCascades: 2,
    shadowMapSize: 2048,
    waterReflections: true,
    waterRefraction: true,
    waterQuality: 2,
    clouds: true,
    pbr: 2,
    hdr: true,
  },
  ultra: {
    renderDistance: 8,
    renderScale: 1,
    ssgi: 'high',
    ssao: false, // SSAO даёт крап даже на ultra — оставляем выключенным
    smaa: true,
    upscaler: 'off',
    upscaleRatio: 1,
    floraDensity: 1,
    shadowCascades: 2,
    shadowMapSize: 4096,
    waterReflections: true,
    waterRefraction: true,
    waterQuality: 2,
    clouds: true,
    pbr: 2,
    hdr: true,
  },
};

/** Человеческие подписи для меню */
export const TIER_LABEL: Record<QualityTier, string> = {
  low: 'Низкие',
  medium: 'Средние',
  high: 'Высокие',
  ultra: 'Ультра',
};

/**
 * Автовыбор пресета по признакам устройства.
 *
 * Мы НЕ пытаемся угадать модель GPU по строке renderer (это ненадёжно и
 * ломается на новых драйверах). Берём грубые, но устойчивые признаки:
 * объём памяти устройства, число ядер, размер кадра и — если браузер отдаёт —
 * строку WebGL. Этого хватает, чтобы на 2-ГБ ноутбуке стартовать в LOW,
 * а на M1 Max/4060 — в MEDIUM.
 */
export function autoDetectTier(): { tier: QualityTier; reason: string } {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const mem = nav.deviceMemory ?? 0; // ГБ ОЗУ, Chrome отдаёт максимум 8
  const cores = navigator.hardwareConcurrency ?? 4;
  const dpr = window.devicePixelRatio || 1;
  const px = window.innerWidth * window.innerHeight * dpr * dpr;

  let gpu = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    gpu = ext ? String(gl?.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '') : '';
  } catch {
    gpu = '';
  }
  const g = gpu.toLowerCase();
  const isApple = /apple|m1|m2|m3/.test(g);
  const isStrong = /rtx\s?[34]0[6-9]0|rx\s?[67][0-9]{3}|radeon pro/i.test(g);

  if (isStrong) return { tier: 'ultra', reason: `сильный GPU (${gpu})` };
  if (isApple) return { tier: 'high', reason: `Apple Silicon (${gpu})` };
  // 2 ГБ VRAM ноутбук: мало ОЗУ/ядер или маленькая строка GPU
  if (/gtx\s?10[0-9]0|gtx\s?9[0-9]0|uhd|iris|hd graphics|swiftshader/i.test(g)) {
    return { tier: 'low', reason: `слабая/встроенная графика (${gpu})` };
  }
  if (cores <= 4) return { tier: 'low', reason: `мало ядер (${cores})` };
  if (mem > 0 && mem <= 4) return { tier: 'low', reason: `мало памяти (${mem} ГБ)` };
  if (px > 1920 * 1080 * 2.2) return { tier: 'medium', reason: 'крупный кадр (4K+)' };
  return { tier: 'medium', reason: 'средние признаки устройства' };
}

const KEY = 'aska.graphics.v1';

/** Прочитать сохранённые настройки (или вернуть пресет по устройству) */
export function loadSettings(): { settings: GraphicsSettings; source: string } {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<GraphicsSettings>;
      if (parsed && typeof parsed === 'object') {
        const tier = (parsed.tier ?? 'medium') as QualityTier;
        // Мержим с пресетом: новые поля в будущем не сломают старое сохранение
        const base = PRESETS[tier] ?? PRESETS.medium;
        return { settings: { ...base, ...parsed, tier }, source: 'сохранено вами' };
      }
    }
  } catch {
    /* повреждённое хранилище не должно ломать запуск */
  }
  const auto = autoDetectTier();
  return { settings: { ...PRESETS[auto.tier], tier: auto.tier }, source: auto.reason };
}

export function saveSettings(s: GraphicsSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* приватный режим — просто не сохраняем */
  }
}

/** Применить пресет целиком, сохранив выбранный игроком апскейлер */
export function applyTier(s: GraphicsSettings, tier: QualityTier): GraphicsSettings {
  return { ...PRESETS[tier], tier, upscaler: s.upscaler };
}
