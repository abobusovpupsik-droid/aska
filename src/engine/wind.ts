/**
 * ВЕТЕР (Б-4): один источник правды для травы, листвы, деревьев и облаков.
 *
 * Наивный вариант «синус по мировым координатам» даёт «солдат»: все травинки
 * качаются синхронно. Индустриальный стандарт — три слоя:
 *
 *   1) ПОЛЕ ПОРЫВОВ — шум в XZ, сдвигаемый ветром. Соседние растения берут
 *      почти одинаковое значение, поэтому луг ложится ВОЛНОЙ, а порыв едет
 *      по нему в направлении ветра.
 *   2) СОБСТВЕННОЕ КАЧАНИЕ — две синусоиды с разными направлениями, даёт
 *      каждому кусту свою фазу.
 *   3) ДРОЖЬ — быстрый мелкий шум, только у листвы и травы (у стволов нет).
 *
 * Сила ветра домножает и смещение, и скорость прокрутки поля: ветер крепчает —
 * значит и дует быстрее. Это то, что читается как «ветер усиливается».
 *
 * Архитектура под погоду: WindState — это набор THREE.Uniform, которые
 * разделяют ВСЕ материалы (мир, листва, флора, небо). Пресеты calm/breeze/storm
 * меняют их разом. Дождь/ураган позже подключаются сюда же, шейдеры менять
 * не придётся.
 */
import * as THREE from 'three';

export type Weather = 'calm' | 'breeze' | 'storm';

export interface WindUniforms {
  uWindTime: THREE.IUniform<number>;
  /** 0 — штиль, 1 — бриз, 2.2 — шторм. Масштабирует и амплитуду, и скорость. */
  uWindStrength: THREE.IUniform<number>;
  uWindDir: THREE.IUniform<THREE.Vector2>;
  /** Размер пятен порывов в блоках */
  uGustScale: THREE.IUniform<number>;
  uGustThreshold: THREE.IUniform<number>;
  /** Амплитуда качания травы в блоках при силе 1 */
  uGrassAmp: THREE.IUniform<number>;
  /** Амплитуда листвы деревьев */
  uLeafAmp: THREE.IUniform<number>;
  /** Дрожь листвы */
  uFlutter: THREE.IUniform<number>;
}

export function createWindUniforms(): WindUniforms {
  return {
    uWindTime: { value: 0 },
    uWindStrength: { value: 1.0 },
    uWindDir: { value: new THREE.Vector2(0.82, 0.57) },
    uGustScale: { value: 42.0 },
    uGustThreshold: { value: 0.30 },
    uGrassAmp: { value: 0.17 },
    uLeafAmp: { value: 0.11 },
    uFlutter: { value: 0.035 },
  };
}

const PRESETS: Record<Weather, Partial<Record<keyof WindUniforms, number>>> = {
  calm: { uWindStrength: 0.32, uGustScale: 60, uGustThreshold: 0.48, uFlutter: 0.012 },
  breeze: { uWindStrength: 1.0, uGustScale: 42, uGustThreshold: 0.30, uFlutter: 0.035 },
  storm: { uWindStrength: 2.2, uGustScale: 26, uGustThreshold: 0.14, uFlutter: 0.09 },
};

/**
 * Погода: меняет силу/масштаб/порог разом. Отдельный объект, потому что
 * завтра сюда же придут дождь и ураган.
 */
export class WindState {
  readonly uniforms: WindUniforms;
  weather: Weather = 'breeze';
  private target = 1.0;

  constructor(uniforms: WindUniforms) {
    this.uniforms = uniforms;
  }

  setWeather(w: Weather): void {
    this.weather = w;
    const p = PRESETS[w];
    if (p.uWindStrength !== undefined) this.target = p.uWindStrength;
    if (p.uGustScale !== undefined) this.uniforms.uGustScale.value = p.uGustScale;
    if (p.uGustThreshold !== undefined) this.uniforms.uGustThreshold.value = p.uGustThreshold;
    if (p.uFlutter !== undefined) this.uniforms.uFlutter.value = p.uFlutter;
  }

  /** dt — секунды. Сила подтягивается плавно: погода не «щёлкает». */
  update(dt: number): void {
    const u = this.uniforms;
    u.uWindTime.value += dt * (0.6 + u.uWindStrength.value * 0.4);
    const s = u.uWindStrength.value;
    u.uWindStrength.value += (this.target - s) * Math.min(1, dt * 1.5);
  }
}

/**
 * Общий GLSL для всех растительных материалов.
 *
 * Требует в вершинном шейдере: uniform-блок ниже + `varying vec3 vWindWorld;`.
 * Вызывается из vertex shader ПОСЛЕ вычисления мировой позиции вершины.
 *
 * Почему поле считается по миру, а не по локальным координатам инстанса:
 * если считать локально, каждый куст качается в свою сторону и это выглядит
 * как танец, а не как ветер. Поле обязано быть общим для всей сцены.
 */
export const WIND_GLSL = /* glsl */ `
uniform float uWindTime;
uniform float uWindStrength;
uniform vec2  uWindDir;
uniform float uGustScale;
uniform float uGustThreshold;
uniform float uGrassAmp;
uniform float uLeafAmp;
uniform float uFlutter;

// Дешёвый 2D value-noise (4 хэша на вызов). Не Perlin: нужен только
// гладкий «холм-порыв», а производные нам не нужны.
float askaHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float askaNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(askaHash(i), askaHash(i + vec2(1.0, 0.0)), u.x),
             mix(askaHash(i + vec2(0.0, 1.0)), askaHash(i + vec2(1.0, 1.0)), u.x), u.y);
}

// Поле порывов: 2 октавы, сдвигается ветром. 0..1
float askaGust(vec3 wp) {
  vec2 uv = wp.xz / uGustScale;
  // Ветер движется в направлении uWindDir; сила ускоряет прокрутку —
  // «крепчает» читается как «быстрее несёт».
  uv -= uWindDir * (uWindTime * 0.22 * uWindStrength);
  float g = askaNoise(uv) * 0.66 + askaNoise(uv * 2.7 + 11.3) * 0.34;
  return smoothstep(uGustThreshold, 1.0, g);
}

// Общий изгиб: возвращает смещение XZ в блоках.
// h01 — высота точки вдоль растения (0 корень, 1 кончик).
// amp — базовая амплитуда (трава шире, ствол уже).
vec2 askaWindBend(vec3 wp, float h01, float amp, float stiffness) {
  float gust = askaGust(wp);

  // Слой 2: своя фаза у каждого места. Разные направления — чтобы не было
  // диагонального «рельса» в поле.
  float sway =
      sin(uWindTime * 1.7 + wp.x * 0.31 + wp.z * 0.19) * 0.55
    + sin(uWindTime * 2.9 - wp.x * 0.23 + wp.z * 0.37) * 0.30;

  // Слой 3: дрожь (только для листвы/травы — передаётся через amp).
  float flutter = sin(uWindTime * 17.0 + wp.x * 3.1 + wp.z * 2.3) * uFlutter;

  float bend = (gust * uWindStrength * 1.0 + sway * (0.30 + 0.70 * gust)) * amp * stiffness;
  bend += flutter * amp * h01;

  // Вес по высоте: корень стоит на месте, кончик ходит больше всего.
  // pow 1.5 — изгиб, а не сдвиг: у основания почти ноль.
  float w = pow(h01, 1.5);
  return uWindDir * bend * w;
}

// Компенсация длины дуги: если кончик уехал по XZ, он обязан опуститься,
// иначе травинка растягивается как резиновая (видно на крупном плане).
float askaArcDrop(vec2 off, float height) {
  float len = length(off);
  return -(len * len) / max(0.001, 2.0 * height);
}

// Наклон нормали вслед за изгибом: скошенная поверхность иначе светится так,
// будто стоит прямо, и качание читается как плоская картонка.
vec3 askaTiltNormal(vec3 n, vec2 off, float height) {
  float slope = length(off) / max(0.001, height);
  vec3 d = vec3(uWindDir.x, 0.0, uWindDir.y);
  return normalize(n - d * slope * dot(n, d) * 1.4);
}
`;
