/**
 * ПРЕСЕТЫ СВЕТА ПО УСТРОЙСТВАМ (Б-2.4).
 *
 * Зачем: SSGI у нас — самый дорогой проход (лучи + temporal денойз), и он же
 * самый «характерный». Ставить один набор параметров на все машины нельзя:
 * на RX 9070 XT хочется плотных лучей и честного ночного гасения, на встроенной
 * графике — вообще без лучей, но с сохранённым SSAO, чтобы картинка не
 * превратилась в плоскую заливку.
 *
 * Как выбирается (в порядке приоритета):
 *   1. ?ssgi=<off|low|medium|high>  — явный выбор, перекрывает всё;
 *   2. автоопределение по renderer.info + deviceMemory/hardwareConcurrency;
 *   3. LIGHTING.ssgi как есть (устройство не распознали).
 *
 * Все параметры — ЧИСЛА, никаких «магических» качелей: каждый влияет на
 * конкретную вещь, и это записано в комментарии.
 */
import { LIGHTING } from './LightingConfig';

export type SsgiTier = 'off' | 'low' | 'medium' | 'high';

/** Что именно различается между пресетами */
export interface SsgiPreset {
  tier: SsgiTier;
  enabled: boolean;
  /** Полное описание опций SSGIEffect (совместимо с LIGHTING.ssgi) */
  options: Record<string, number | boolean>;
  /** Комментарий для HUD/лога: почему такой пресет */
  note: string;
}

/**
 * Базовый набор — берём из LIGHTING.ssgi, чтобы правки конфига в одном месте
 * продолжали работать. Пресеты лишь переопределяют «дорогие» поля.
 */
function baseOptions(): Record<string, number | boolean> {
  const { enabled: _e, ...rest } = LIGHTING.ssgi as unknown as Record<string, number | boolean | undefined> & {
    enabled: boolean;
  };
  const out: Record<string, number | boolean> = {};
  for (const [k, v] of Object.entries(rest)) {
    if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
  }
  return out;
}

export const SSGI_PRESETS: Record<SsgiTier, SsgiPreset> = {
  /**
   * OFF: лучей нет вовсе. Отскок нулевой, но SSAO и прямой свет остаются —
   * сцена не «плоская», просто без цветных отсветов. Ставится на слабые GPU.
   */
  off: {
    tier: 'off',
    enabled: false,
    options: {},
    note: 'SSGI выключен: только прямой свет + SSAO',
  },

  /**
   * LOW: четверть разрешения, 8 шагов, без refine, spp 1, денойз 1 проход.
   * Лучи в 4 раза дешевле high, отскок виден крупными пятнами.
   */
  low: {
    tier: 'low',
    enabled: true,
    options: {
      ...baseOptions(),
      // ПОЛОВИННОЕ, А НЕ ЧЕТВЕРТНОЕ РАЗРЕШЕНИЕ. На четверти картинка
      // рассыпалась в крап: буфер GI в 4 раза мельче экрана, апскейл не
      // спасает, а temporal-накопление на воде не сходится. Лучи дороже,
      // но шума нет — это важнее для «низкого» профиля.
      resolutionScale: 0.5,
      steps: 8,
      refineSteps: 2,
      spp: 1,
      distance: 8,
      denoiseIterations: 2,
      denoiseKernel: 3,
      denoiseDiffuse: 18,
      denoiseSpecular: 16,
      giBoost: 2.4,
    },
    note: 'SSGI низкое: половинное разрешение, 8 шагов, денойз 2×3',
  },

  /**
   * MEDIUM: половинное разрешение — штатный режим для большинства машин.
   * Отскок читается, цена приемлема.
   */
  medium: {
    tier: 'medium',
    enabled: true,
    options: {
      ...baseOptions(),
      resolutionScale: 0.5,
      steps: 14,
      refineSteps: 3,
      spp: 1,
      distance: 10,
      denoiseIterations: 3,
      denoiseKernel: 3,
      denoiseDiffuse: 20,
      denoiseSpecular: 17,
      giBoost: 3.2,
    },
    note: 'SSGI среднее: половинное разрешение, 14 шагов',
  },

  /**
   * HIGH: то, что сдавалось в ролике — половинное разрешение, 20 шагов,
   * refine 5, spp 2, денойз 3×3. Самый честный отскок.
   */
  high: {
    tier: 'high',
    enabled: true,
    options: { ...baseOptions() },
    note: 'SSGI высокое: 20 шагов, spp 2, temporal SVGF',
  },
};

/**
 * Автоопределение по признакам устройства. Возвращает пресет и причину —
 * причину пишем в HUD, чтобы не гадать «почему тут мыло».
 */
export function autoSsgiTier(): { tier: SsgiTier; reason: string } {
  const nav = navigator as Navigator & { deviceMemory?: number; gpu?: unknown };
  const mem = nav.deviceMemory ?? 0;
  const cores = nav.hardwareConcurrency ?? 4;
  const dpr = window.devicePixelRatio || 1;
  const px = window.innerWidth * window.innerHeight * dpr * dpr;

  // Мобильные/встроенные: мало памяти или мало ядер → низкий пресет.
  if (mem > 0 && mem <= 4) return { tier: 'low', reason: `мало памяти (${mem} ГБ)` };
  if (cores <= 4) return { tier: 'low', reason: `мало ядер (${cores})` };
  // Очень крупный кадр: лучи дорожают линейно по числу пикселей.
  if (px > 1920 * 1080 * 2.2) return { tier: 'medium', reason: 'крупный кадр (4K+)' };
  if (mem > 0 && mem <= 8) return { tier: 'medium', reason: `память ${mem} ГБ` };
  return { tier: 'high', reason: 'признаки сильного GPU' };
}

/** Итоговый пресет с учётом URL (`?ssgi=off|low|medium|high`). */
export function resolveSsgiPreset(search: string): SsgiPreset & { reason: string } {
  const p = new URLSearchParams(search).get('ssgi')?.toLowerCase() ?? '';
  if (p === '0' || p === 'off') return { ...SSGI_PRESETS.off, reason: '?ssgi=off' };
  if (p === 'low' || p === 'medium' || p === 'high') {
    return { ...SSGI_PRESETS[p as SsgiTier], reason: `?ssgi=${p}` };
  }
  const auto = autoSsgiTier();
  return { ...SSGI_PRESETS[auto.tier], reason: `авто: ${auto.reason}` };
}
