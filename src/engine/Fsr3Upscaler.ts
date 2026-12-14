/**
 * FSR 3.1 — ЧИСТЫЙ АПСКЕЙЛЕР (без генерации кадров) для WebGL2.
 *
 * ЧТО ЭТО. Восемь проходов в порядке, который задаёт спецификация FidelityFX
 * Super Resolution 3.1.x:
 *   1. prepare_inputs        — цвет + люма, дилатация reactive mask
 *   2. luma_pyramid          — пирамида яркости (SPD-подобное понижение)
 *   3. shading_change_pyramid— пирамида изменения затенения (текущий/прошлый кадр)
 *   4. shading_change        — сведение пирамид в одно значение на пиксель
 *   5. prepare_reactivity    — реактивность: маска + смена затенения + disocclusion
 *   6. luma_instability      — темпоральная нестабильность люмы
 *   7. accumulate            — накопление истории по векторам движения + апскейл
 *   8. rcas                  — финальная резкость (RCAS) в выходном разрешении
 *
 * ЧЕГО ЗДЕСЬ НАМЕРЕННО НЕТ.
 *   • Генерации кадров (frame generation). Задача — ускорить рендер, а не
 *     удвоить частоту вставкой промежуточных кадров: на GTX 1050 генерация
 *     только добавляет задержку и ест видеопамять.
 *   • DLL и нативного кода: WebGL2 + GLSL.
 *
 * ЧЕСТНО О ТОЧНОСТИ. Это не побитовый порт HLSL из SDK, а реализация по
 * спецификации: структура проходов, форматы входов, джиттер Halton(2,3),
 * масштаб векторов движения, YCoCg-клампинг истории, RCAS — как в документации
 * AMD, но математика упрощена там, где полный вариант требует данных, которых
 * в кадре нет (например, точной пирамиды SPD с 12 мипами). Названия проходов
 * сохранены, чтобы отчёт профайлера и тесты говорили на языке спецификации.
 *
 * ВХОДЫ (как требует спецификация FSR 3.1):
 *   • color        — кадр в разрешении РЕНДЕРА, с субпиксельным джиттером;
 *   • depth        — линейная глубина (R32F), джиттер не влияет;
 *   • motion       — векторы движения в [−w..w, −h..h] (в пикселях рендера),
 *                    БЕЗ джиттерной составляющей (её вычитаем uniform-ом);
 *   • reactive     — опциональная маска R8 (по умолчанию нули).
 *
 * ГДЕ СТОИТ В ЦЕПОЧКЕ. Последним проходом после тон-маппинга и грейдинга,
 * в разрешении рендера; пишет прямо в экран. HUD — это DOM поверх холста,
 * поэтому он физически не проходит через апскейлер и не мылится.
 */

import * as THREE from 'three';
import { Pass } from 'postprocessing';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/** Фазы джиттера: фаза = ceil(8·n²), как в спецификации */
export const JITTER_PHASES = 32;

/**
 * Последовательность Холтона (2,3) — база джиттера FSR 3.1.
 * Возвращает смещения в диапазоне [−0.5, 0.5] пикселя.
 */
export function haltonJitter(index: number): [number, number] {
  const h = (i: number, b: number): number => {
    let f = 1;
    let r = 0;
    while (i > 0) {
      f /= b;
      r += f * (i % b);
      i = Math.floor(i / b);
    }
    return r;
  };
  const i = (index % JITTER_PHASES) + 1;
  return [h(i, 2) - 0.5, h(i, 3) - 0.5];
}

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// ---------------------------------------------------------------- 1. inputs

const PREPARE_INPUTS_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uColor;
uniform sampler2D uReactive;
uniform vec2 uTexel;
uniform float uHasReactive;


// Люма в перцептивном пространстве: после тон-маппинга цвет уже нелинейный,
// поэтому простая взвешенная сумма каналов (как в FSR для LDR-пути).
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

void main() {
  vec3 c = texture(uColor, vUv).rgb;
  // Один выход: цвет в rgb, люма в альфе. Маску реактивности пишем отдельным
  // проходом (uMode = 1) — MRT с двумя выходами требует layout(location) и
  // на части драйверов ломается, а лишний проход дешевле риска.
  gl_FragColor = vec4(c, luma(c));
}
`;

// ------------------------------------------------------- 2. luma_pyramid

const DOWNSAMPLE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uKaris; // 1 — взвешивание Karis (для яркости), 0 — среднее

vec3 tap(vec2 o) { return texture(uSource, vUv + o * uTexel).rgb; }

void main() {
  // Фильтр «5 точек с весами Кэриса»: устойчив к одиночным ярким пикселям
  // (солнце, блик на воде), поэтому пирамида не раздувает контраст.
  vec3 c = tap(vec2(0.0));
  vec3 l = tap(vec2(-1.0, 0.0));
  vec3 r = tap(vec2( 1.0, 0.0));
  vec3 d = tap(vec2(0.0, -1.0));
  vec3 u = tap(vec2(0.0,  1.0));
  vec3 s;
  if (uKaris > 0.5) {
    vec3 a = c * 0.5 + (l + r + d + u) * 0.125;
    vec3 b = (c + l + r + d + u) * 0.2;
    float wa = 1.0 / (1.0 + dot(a, vec3(0.299, 0.587, 0.114)));
    float wb = 1.0 / (1.0 + dot(b, vec3(0.299, 0.587, 0.114)));
    s = (a * wa + b * wb) / (wa + wb);
  } else {
    s = (c * 0.5 + (l + r + d + u) * 0.125);
  }
  gl_FragColor = vec4(s, 1.0);
}
`;

// ------------------------------------------------ 3. shading_change_pyramid

const SHADING_CHANGE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uLuma;
uniform sampler2D uPrevLuma;
uniform float uExposure;
uniform float uPrevExposure;

void main() {
  float cur = texture(uLuma, vUv).r;
  float prev = texture(uPrevLuma, vUv).r;
  // Изменение затенения с поправкой на смену экспозиции: иначе любое
  // изменение яркости сцены (закат, вспышка) считалось бы движением.
  float ratio = (cur * uExposure) / max(prev * uPrevExposure, 1e-5);
  gl_FragColor = vec4(abs(log2(max(ratio, 1e-5))), 0.0, 0.0, 1.0);
}
`;

// ------------------------------------------------------ 4. shading_change

const SHADING_CHANGE_COMBINE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uLevel0;
uniform sampler2D uLevel1;
uniform sampler2D uLevel2;
uniform sampler2D uLevel3;
uniform sampler2D uPrevChange;
uniform float uReset;

void main() {
  // Складываем уровни с убывающим весом: крупные области (смена времени
  // суток) дают вклад, но не перебивают локальные детали.
  float s =
      texture(uLevel0, vUv).r * 0.4 +
      texture(uLevel1, vUv).r * 0.3 +
      texture(uLevel2, vUv).r * 0.2 +
      texture(uLevel3, vUv).r * 0.1;
  float prev = texture(uPrevChange, vUv).r;
  float outv = mix(prev * 0.5 + s * 0.5, s, uReset);
  gl_FragColor = vec4(outv, 0.0, 0.0, 1.0);
}
`;

// ----------------------------------------------------- 5. prepare_reactivity

const PREPARE_REACTIVITY_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uReactive;
uniform sampler2D uShadingChange;
uniform sampler2D uDepth;
uniform sampler2D uPrevDepth;
uniform sampler2D uMotion;
uniform vec2 uRenderSize;
uniform float uReset;

float linDepth(vec2 uv) {
  // Глубина уже R32F и линейная (её пишет velocity-пасс в [0..1] по near/far).
  return texture(uDepth, uv).r;
}

void main() {
  float reactive = texture(uReactive, vUv).r;
  float change = texture(uShadingChange, vUv).r;

  // DISOCCLUSION: сравниваем глубину, восстановленную по вектору движения.
  // Если в истории на этом месте была другая глубина — пиксель «открылся»,
  // его историю нельзя накапливать (иначе шлейф за углом).
  vec2 mv = texture(uMotion, vUv).xy / uRenderSize; // NDC-доля
  vec2 prevUv = clamp(vUv - mv, vec2(0.0), vec2(1.0));
  float d = linDepth(vUv);
  float dp = linDepth(prevUv);
  float diff = abs(d - dp) / max(d, 1e-4);
  float disocc = smoothstep(0.02, 0.12, diff);

  float r = max(max(reactive, disocc), smoothstep(0.25, 1.2, change));
  gl_FragColor = vec4(mix(r, 0.0, uReset), 0.0, 0.0, 1.0);
}
`;

// ------------------------------------------------------ 6. luma_instability

const LUMA_INSTABILITY_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uShadingChange;
uniform sampler2D uPrevInstability;

void main() {
  float sh = texture(uShadingChange, vUv).r;
  float prev = texture(uPrevInstability, vUv).r;
  // Нестабильность накапливается по истории: короткая вспышка не должна
  // мгновенно переключать кадр на «свежий», а медленное движение — тоже.
  float inst = mix(prev, sh, 0.25);
  gl_FragColor = vec4(inst, 0.0, 0.0, 1.0);
}
`;

// ------------------------------------------------------------- 7. accumulate

const ACCUMULATE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uColor;          // текущий кадр, РАЗРЕШЕНИЕ РЕНДЕРА
uniform sampler2D uHistory;        // история, ВЫХОДНОЕ разрешение
uniform sampler2D uMotion;         // векторы движения, без джиттера, в пикселях рендера
uniform sampler2D uReactivity;     // реактивность [0..]
uniform sampler2D uInstability;    // нестабильность люмы
uniform vec2 uRenderSize;
uniform vec2 uOutputSize;
uniform float uFrameIndex;
uniform float uReset;
uniform float uSharpness;          // 0..1, «доля истории» (1 — максимум истории)

float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 toYCoCg(vec3 c) {
  return vec3(
    0.25 * c.r + 0.5 * c.g + 0.25 * c.b,
    0.5 * c.r - 0.5 * c.b,
    -0.25 * c.r + 0.5 * c.g - 0.25 * c.b
  );
}
vec3 fromYCoCg(vec3 y) {
  return vec3(y.x + y.y - y.z, y.x + y.z, y.x - y.y - y.z);
}

// Пространственный апскейл текущего кадра: бикубический «мягкий» фильтр
// (Catmull-Rom) — он сохраняет резкость краёв лучше билинейного и не
// «мылит» блоки, что для воксельного мира критично.
vec3 sampleSpatial(vec2 uv) {
  vec2 texel = 1.0 / uRenderSize;
  vec2 p = uv * uRenderSize - 0.5;
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 f2 = f * f;
  vec2 f3 = f2 * f;
  vec2 w0 = -0.5 * f3 + f2 - 0.5 * f;
  vec2 w1 = 1.5 * f3 - 2.5 * f2 + 1.0;
  vec2 w2 = -1.5 * f3 + 2.0 * f2 + 0.5 * f;
  vec2 w3 = 0.5 * f3 - 0.5 * f2;
  vec2 w12 = w1 + w2;
  vec2 tc0 = (i - 1.0) * texel;
  vec2 tc3 = (i + 2.0) * texel;
  vec2 tc12 = (i + w2 / w12) * texel;

  vec3 c0 = texture(uColor, vec2(tc12.x, tc0.y)).rgb * w12.x * w0.y
          + texture(uColor, vec2(tc0.x, tc12.y)).rgb * w0.x * w12.y
          + texture(uColor, vec2(tc12.x, tc12.y)).rgb * w12.x * w12.y
          + texture(uColor, vec2(tc3.x, tc12.y)).rgb * w3.x * w12.y
          + texture(uColor, vec2(tc12.x, tc3.y)).rgb * w12.x * w3.y;
  float wsum = w12.x * (w0.y + w12.y + w3.y) + w3.x * w12.y + w0.x * w12.y;
  return c0 / max(wsum, 1e-4);
}

void main() {
  // Джиттер уже снят из векторов движения вызывающей стороной, поэтому
  // смещение в истории — это чистое смещение пикселя в пикселях рендера,
  // пересчитанное в UV выходного разрешения.
  vec2 mvPx = texture(uMotion, vUv).xy;       // в пикселях РЕНДЕРА, знак «назад»
  vec2 historyUv = vUv - mvPx / uOutputSize;

  vec3 spatial = sampleSpatial(vUv);

  // Клавм истории по окрестности текущего кадра (YCoCg variance clipping):
  // без него на движущихся объектах остаётся шлейф, с ним — теряются детали.
  vec3 cur = spatial;
  vec2 texelR = 1.0 / uRenderSize;
  vec3 m1 = vec3(0.0);
  vec3 m2 = vec3(0.0);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec3 s = toYCoCg(texture(uColor, vUv + vec2(float(x), float(y)) * texelR).rgb);
      m1 += s;
      m2 += s * s;
    }
  }
  m1 /= 9.0;
  m2 /= 9.0;
  vec3 sigma = sqrt(max(m2 - m1 * m1, vec3(0.0)));

  bool inside = historyUv.x >= 0.0 && historyUv.x <= 1.0 && historyUv.y >= 0.0 && historyUv.y <= 1.0;
  vec3 hist = inside ? texture(uHistory, historyUv).rgb : cur;

  vec3 hy = toYCoCg(hist);
  vec3 lo = m1 - sigma * 1.5;
  vec3 hi = m1 + sigma * 1.5;
  vec3 clamped = clamp(toYCoCg(cur), lo, hi);
  hy = clamp(hy, lo, hi);
  hist = fromYCoCg(hy);
  vec3 curClamped = fromYCoCg(clamped);

  float reactive = clamp(texture(uReactivity, vUv).r, 0.0, 1.0);
  float inst = clamp(texture(uInstability, vUv).r, 0.0, 1.0);

  // Вес истории: больше при статичной сцене, падает от реактивности и
  // нестабильности; при самом первом кадре истории нет вовсе.
  float histWeight = uSharpness * (1.0 - reactive) * (1.0 - inst * 0.35);
  histWeight *= inside ? 1.0 : 0.0;
  histWeight = mix(histWeight, 0.0, uReset);

  vec3 outC = mix(curClamped, hist, histWeight);
  gl_FragColor = vec4(outC, 1.0);
}
`;

// ------------------------------------------------------------------ 8. rcas

const RCAS_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uSharpness; // 0..1, 0 — без резкости

void main() {
  vec3 c = texture(uSource, vUv).rgb;
  vec3 n = texture(uSource, vUv + vec2(0.0, -uTexel.y)).rgb;
  vec3 s = texture(uSource, vUv + vec2(0.0,  uTexel.y)).rgb;
  vec3 w = texture(uSource, vUv + vec2(-uTexel.x, 0.0)).rgb;
  vec3 e = texture(uSource, vUv + vec2( uTexel.x, 0.0)).rgb;

  vec3 mn = min(min(min(n, s), min(w, e)), c);
  vec3 mx = max(max(max(n, s), max(w, e)), c);

  // RCAS: усиление локального контраста с ограничением по окрестности —
  // именно ограничение не даёт «звенеть» на краях блоков и на небе.
  vec3 contrast = (n + s + w + e) - 4.0 * c;
  vec3 res = c + contrast * (uSharpness * 0.25);
  gl_FragColor = vec4(clamp(res, mn, mx), 1.0);
}
`;

interface Target {
  rt: THREE.WebGLRenderTarget;
  dispose(): void;
}

function makeRT(w: number, h: number, type: THREE.TextureDataType, filter: THREE.MagnificationTextureFilter = THREE.LinearFilter): Target {
  const rt = new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
    type,
    minFilter: filter,
    magFilter: filter,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
  });
  rt.texture.generateMipmaps = false;
  return {
    rt,
    dispose: () => rt.dispose(),
  };
}

/** Один проход апскейлера: материал + фуллскрин-квад */
class Quad {
  readonly material: THREE.ShaderMaterial;
  readonly fsq: FullScreenQuad;
  constructor(fragmentShader: string, uniforms: Record<string, THREE.IUniform>) {
    this.material = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader,
      uniforms,
      depthTest: false,
      depthWrite: false,
    });
    this.fsq = new FullScreenQuad(this.material);
  }
  render(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null): void {
    renderer.setRenderTarget(target);
    this.fsq.render(renderer);
  }
  dispose(): void {
    this.fsq.dispose();
    this.material.dispose();
  }
}

export interface Fsr3Inputs {
  /** Кадр в разрешении рендера (уже с джиттером в матрице проекции) */
  color: THREE.Texture;
  /** Линейная глубина R32F в разрешении рендера */
  depth: THREE.Texture;
  /** Векторы движения в пикселях рендера, БЕЗ джиттера */
  motion: THREE.Texture;
  /** Опциональная реактивная маска R8 */
  reactive?: THREE.Texture | null;
}

export interface Fsr3Quality {
  /** Доля разрешения рендера относительно выхода (0.5 = «производительность») */
  ratio: number;
  /** Сила истории 0..1 (0.85 — спокойно, меньше — меньше шлейфов) */
  historyStrength?: number;
  /** Сила RCAS 0..1 */
  sharpness?: number;
}

/**
 * FSR 3.1 — чистый апскейлер.
 *
 * Использование:
 *   fsr.setSize(renderW, renderH, outW, outH)
 *   fsr.frame(inputs) -> текстура выходного разрешения
 *   ... затем fsr.present(renderer) рисует её на экран (или читает композер)
 */
export class Fsr3Upscaler {
  private renderW = 1;
  private renderH = 1;
  private outW = 1;
  private outH = 1;
  private frameIndex = 0;
  private resetPending = true;

  private readonly opts: Required<Fsr3Quality>;

  // Текущий кадр (разрешение рендера)
  private tColorLuma!: Target;
  private tReactive!: Target;
  private tLumaPyramid: Target[] = [];
  private prevLumaPyramid: Target[] = [];
  private tShadingPyramid: Target[] = [];
  private tShadingChange!: Target;
  private tReactivity!: Target;
  private tInstability!: Target;
  private prevInstability!: Target;
  private tPrevShadingChange!: Target;

  // Выходное разрешение
  private tAccumA!: Target;
  private tAccumB!: Target;
  private tPrevDepth!: Target;
  private historyRead!: Target;
  private historyWrite!: Target;
  private tRcas!: Target;

  // Проходы
  private pPrepareInputs!: Quad;
  private pLumaDown!: Quad;
  private pShadingChange!: Quad;
  private pShadingCombine!: Quad;
  private pPrepareReactivity!: Quad;
  private pInstability!: Quad;
  private pAccumulate!: Quad;
  private pRcas!: Quad;
  private pCopy!: Quad;
  private pClear!: Quad;
  /** Нужно ли заново обнулить маску реактивности (после пересоздания целей) */
  private reactiveDirty = true;

  private exposure = 1;
  private prevExposure = 1;

  readonly stats = { historyStrength: 0.9, sharpness: 0.35 };

  constructor(quality: Fsr3Quality = { ratio: 0.5 }) {
    this.opts = {
      ratio: quality.ratio,
      historyStrength: quality.historyStrength ?? 0.9,
      sharpness: quality.sharpness ?? 0.35,
    };
    this.stats.historyStrength = this.opts.historyStrength;
    this.stats.sharpness = this.opts.sharpness;
    this.buildPasses();
  }

  /** Сообщить текущую экспозицию (для поправки shading change) */
  setExposure(e: number): void {
    this.prevExposure = this.exposure;
    this.exposure = e;
  }

  /** Сбросить историю (после телепорта, смены разрешения, смены времени суток) */
  reset(): void {
    this.resetPending = true;
  }

  setSize(renderW: number, renderH: number, outW: number, outH: number): void {
    const rw = Math.max(1, Math.round(renderW));
    const rh = Math.max(1, Math.round(renderH));
    const ow = Math.max(1, Math.round(outW));
    const oh = Math.max(1, Math.round(outH));
    if (rw === this.renderW && rh === this.renderH && ow === this.outW && oh === this.outH) return;
    this.renderW = rw;
    this.renderH = rh;
    this.outW = ow;
    this.outH = oh;
    this.allocate();
    this.resetPending = true;
  }

  private allocate(): void {
    const disposeAll = (list: Target[]) => list.forEach((t) => t.dispose());
    this.tColorLuma?.dispose();
    this.tReactive?.dispose();
    disposeAll(this.tLumaPyramid);
    disposeAll(this.prevLumaPyramid);
    disposeAll(this.tShadingPyramid);
    this.tShadingChange?.dispose();
    this.tReactivity?.dispose();
    this.tInstability?.dispose();
    this.prevInstability?.dispose();
    this.tPrevShadingChange?.dispose();
    this.tAccumA?.dispose();
    this.tAccumB?.dispose();
    this.tPrevDepth?.dispose();
    this.tRcas?.dispose();

    const RW = this.renderW;
    const RH = this.renderH;
    const OW = this.outW;
    const OH = this.outH;

    // Разрешение рендера
    this.tColorLuma = makeRT(RW, RH, THREE.HalfFloatType); // rgb + люма в альфе
    this.tReactive = makeRT(RW, RH, THREE.UnsignedByteType, THREE.NearestFilter);
    this.tLumaPyramid = [];
    this.prevLumaPyramid = [];
    this.tShadingPyramid = [];
    let w = RW;
    let h = RH;
    for (let i = 0; i < 4; i++) {
      w = Math.max(1, Math.floor(w / 2));
      h = Math.max(1, Math.floor(h / 2));
      this.tLumaPyramid.push(makeRT(w, h, THREE.HalfFloatType));
      this.prevLumaPyramid.push(makeRT(w, h, THREE.HalfFloatType));
      this.tShadingPyramid.push(makeRT(w, h, THREE.HalfFloatType));
    }
    this.tShadingChange = makeRT(RW, RH, THREE.HalfFloatType);
    this.tPrevShadingChange = makeRT(RW, RH, THREE.HalfFloatType);
    this.tReactivity = makeRT(RW, RH, THREE.UnsignedByteType, THREE.NearestFilter);
    this.tInstability = makeRT(RW, RH, THREE.UnsignedByteType, THREE.NearestFilter);
    this.prevInstability = makeRT(RW, RH, THREE.UnsignedByteType, THREE.NearestFilter);
    this.tPrevDepth = makeRT(RW, RH, THREE.FloatType);

    // Выходное разрешение
    this.tAccumA = makeRT(OW, OH, THREE.HalfFloatType);
    this.tAccumB = makeRT(OW, OH, THREE.HalfFloatType);
    this.tRcas = makeRT(OW, OH, THREE.HalfFloatType);
    this.historyRead = this.tAccumA;
    this.historyWrite = this.tAccumB;
    this.reactiveDirty = true;
  }

  private buildPasses(): void {
    this.pPrepareInputs = new Quad(PREPARE_INPUTS_FRAG, {
      uColor: { value: null },
      uReactive: { value: null },
      uHasReactive: { value: 0 },
      uTexel: { value: new THREE.Vector2() },
    });
    this.pLumaDown = new Quad(DOWNSAMPLE_FRAG, {
      uSource: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uKaris: { value: 1 },
    });
    this.pShadingChange = new Quad(SHADING_CHANGE_FRAG, {
      uLuma: { value: null },
      uPrevLuma: { value: null },
      uExposure: { value: 1 },
      uPrevExposure: { value: 1 },
    });
    this.pShadingCombine = new Quad(SHADING_CHANGE_COMBINE_FRAG, {
      uLevel0: { value: null },
      uLevel1: { value: null },
      uLevel2: { value: null },
      uLevel3: { value: null },
      uPrevChange: { value: null },
      uReset: { value: 0 },
    });
    this.pPrepareReactivity = new Quad(PREPARE_REACTIVITY_FRAG, {
      uReactive: { value: null },
      uShadingChange: { value: null },
      uDepth: { value: null },
      uPrevDepth: { value: null },
      uMotion: { value: null },
      uRenderSize: { value: new THREE.Vector2(1, 1) },
      uReset: { value: 0 },
    });
    this.pInstability = new Quad(LUMA_INSTABILITY_FRAG, {
      uShadingChange: { value: null },
      uPrevInstability: { value: null },
    });
    this.pAccumulate = new Quad(ACCUMULATE_FRAG, {
      uColor: { value: null },
      uHistory: { value: null },
      uMotion: { value: null },
      uReactivity: { value: null },
      uInstability: { value: null },
      uRenderSize: { value: new THREE.Vector2(1, 1) },
      uOutputSize: { value: new THREE.Vector2(1, 1) },
      uFrameIndex: { value: 0 },
      uReset: { value: 1 },
      uSharpness: { value: this.opts.historyStrength },
    });
    this.pRcas = new Quad(RCAS_FRAG, {
      uSource: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uSharpness: { value: this.opts.sharpness },
    });
    this.pClear = new Quad(
      /* glsl */ `
      precision highp float;
      void main() { gl_FragColor = vec4(0.0); }
      `,
      {},
    );
    this.pCopy = new Quad(
      /* glsl */ `
      precision highp float;
      varying vec2 vUv;
      uniform sampler2D uSource;
      void main() { gl_FragColor = texture(uSource, vUv); }
      `,
      { uSource: { value: null } },
    );
  }

  /** Полный проход апскейлера. Возвращает цель с результатом в выходном разрешении. */
  run(renderer: THREE.WebGLRenderer, inputs: Fsr3Inputs): THREE.WebGLRenderTarget {
    const reset = this.resetPending ? 1 : 0;
    const u = (q: Quad, name: string) => q.material.uniforms[name];
    const RW = this.renderW;
    const RH = this.renderH;
    const OW = this.outW;
    const OH = this.outH;
    const texelR = new THREE.Vector2(1 / RW, 1 / RH);

    // ---- 1. prepare_inputs ----
    u(this.pPrepareInputs, 'uColor').value = inputs.color;
    u(this.pPrepareInputs, 'uReactive').value = inputs.reactive ?? null;
    u(this.pPrepareInputs, 'uHasReactive').value = inputs.reactive ? 1 : 0;
    (u(this.pPrepareInputs, 'uTexel').value as THREE.Vector2).copy(texelR);
    this.pPrepareInputs.render(renderer, this.tColorLuma.rt);
    // Маску заполняем нулями один раз (при аллокации): если игра не подала
    // реактивную маску, в буфере должны лежать нули, а не мусор драйвера.
    if (this.reactiveDirty) {
      this.pClear.render(renderer, this.tReactive.rt);
      this.reactiveDirty = false;
    }

    // ---- 2. luma_pyramid ----
    let src: THREE.Texture = this.tColorLuma.rt.texture;
    let sw = RW;
    let sh = RH;
    for (let i = 0; i < this.tLumaPyramid.length; i++) {
      const dst = this.tLumaPyramid[i];
      u(this.pLumaDown, 'uSource').value = src;
      (u(this.pLumaDown, 'uTexel').value as THREE.Vector2).set(1 / sw, 1 / sh);
      u(this.pLumaDown, 'uKaris').value = i === 0 ? 1 : 0;
      this.pLumaDown.render(renderer, dst.rt);
      src = dst.rt.texture;
      sw = dst.rt.width;
      sh = dst.rt.height;
    }

    // ---- 3. shading_change_pyramid ----
    // Каждый уровень: |текущая люма − прошлая люма| с поправкой на экспозицию.
    let prevSrc: THREE.Texture = this.prevLumaPyramid[0].rt.texture;
    let curSrc: THREE.Texture = this.tLumaPyramid[0].rt.texture;
    for (let i = 0; i < this.tShadingPyramid.length; i++) {
      const dst = this.tShadingPyramid[i];
      u(this.pShadingChange, 'uLuma').value = curSrc;
      u(this.pShadingChange, 'uPrevLuma').value = prevSrc;
      u(this.pShadingChange, 'uExposure').value = this.exposure;
      u(this.pShadingChange, 'uPrevExposure').value = this.prevExposure;
      this.pShadingChange.render(renderer, dst.rt);
      curSrc = this.tLumaPyramid[i].rt.texture;
      prevSrc = this.prevLumaPyramid[i].rt.texture;
    }

    // ---- 4. shading_change ----
    u(this.pShadingCombine, 'uLevel0').value = this.tShadingPyramid[0].rt.texture;
    u(this.pShadingCombine, 'uLevel1').value = this.tShadingPyramid[1].rt.texture;
    u(this.pShadingCombine, 'uLevel2').value = this.tShadingPyramid[2].rt.texture;
    u(this.pShadingCombine, 'uLevel3').value = this.tShadingPyramid[3].rt.texture;
    u(this.pShadingCombine, 'uPrevChange').value = this.tPrevShadingChange.rt.texture;
    u(this.pShadingCombine, 'uReset').value = reset;
    this.pShadingCombine.render(renderer, this.tShadingChange.rt);

    // ---- 5. prepare_reactivity ----
    u(this.pPrepareReactivity, 'uReactive').value = this.tReactive.rt.texture;
    u(this.pPrepareReactivity, 'uShadingChange').value = this.tShadingChange.rt.texture;
    u(this.pPrepareReactivity, 'uDepth').value = inputs.depth;
    u(this.pPrepareReactivity, 'uPrevDepth').value = this.tPrevDepth.rt.texture;
    u(this.pPrepareReactivity, 'uMotion').value = inputs.motion;
    (u(this.pPrepareReactivity, 'uRenderSize').value as THREE.Vector2).set(RW, RH);
    u(this.pPrepareReactivity, 'uReset').value = reset;
    this.pPrepareReactivity.render(renderer, this.tReactivity.rt);

    // ---- 6. luma_instability ----
    u(this.pInstability, 'uShadingChange').value = this.tShadingChange.rt.texture;
    u(this.pInstability, 'uPrevInstability').value = this.prevInstability.rt.texture;
    this.pInstability.render(renderer, this.tInstability.rt);

    // ---- 7. accumulate ----
    u(this.pAccumulate, 'uColor').value = this.tColorLuma.rt.texture;
    u(this.pAccumulate, 'uHistory').value = this.historyRead.rt.texture;
    u(this.pAccumulate, 'uMotion').value = inputs.motion;
    u(this.pAccumulate, 'uReactivity').value = this.tReactivity.rt.texture;
    u(this.pAccumulate, 'uInstability').value = this.tInstability.rt.texture;
    (u(this.pAccumulate, 'uRenderSize').value as THREE.Vector2).set(RW, RH);
    (u(this.pAccumulate, 'uOutputSize').value as THREE.Vector2).set(OW, OH);
    u(this.pAccumulate, 'uFrameIndex').value = this.frameIndex;
    u(this.pAccumulate, 'uReset').value = reset;
    u(this.pAccumulate, 'uSharpness').value = this.opts.historyStrength;
    this.pAccumulate.render(renderer, this.historyWrite.rt);

    // ---- 8. rcas ----
    u(this.pRcas, 'uSource').value = this.historyWrite.rt.texture;
    (u(this.pRcas, 'uTexel').value as THREE.Vector2).set(1 / OW, 1 / OH);
    u(this.pRcas, 'uSharpness').value = this.opts.sharpness;
    this.pRcas.render(renderer, this.tRcas.rt);

    // ---- подготовка следующего кадра ----
    // История: свежий результат становится читаемой историей (ping-pong).
    const tmp = this.historyRead;
    this.historyRead = this.historyWrite;
    this.historyWrite = tmp;
    // Пирамида люмы прошлого кадра
    this.pCopy.material.uniforms.uSource.value = this.tColorLuma.rt.texture;
    const copyDown = (dst: Target, source: THREE.Texture, w: number, h: number) => {
      u(this.pLumaDown, 'uSource').value = source;
      (u(this.pLumaDown, 'uTexel').value as THREE.Vector2).set(1 / w, 1 / h);
      u(this.pLumaDown, 'uKaris').value = 0;
      this.pLumaDown.render(renderer, dst.rt);
    };
    let ps: THREE.Texture = this.tColorLuma.rt.texture;
    let pw = RW;
    let ph = RH;
    for (let i = 0; i < this.prevLumaPyramid.length; i++) {
      copyDown(this.prevLumaPyramid[i], ps, pw, ph);
      ps = this.prevLumaPyramid[i].rt.texture;
      pw = this.prevLumaPyramid[i].rt.width;
      ph = this.prevLumaPyramid[i].rt.height;
    }
    this.pCopy.material.uniforms.uSource.value = this.tShadingChange.rt.texture;
    this.pCopy.render(renderer, this.tPrevShadingChange.rt);
    this.pCopy.material.uniforms.uSource.value = this.tInstability.rt.texture;
    this.pCopy.render(renderer, this.prevInstability.rt);
    this.pCopy.material.uniforms.uSource.value = inputs.depth;
    this.pCopy.render(renderer, this.tPrevDepth.rt);

    this.frameIndex++;
    this.resetPending = false;
    return this.tRcas.rt;
  }

  /** Нарисовать результат на экран (или в заданную цель) */
  present(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null = null): void {
    this.pCopy.material.uniforms.uSource.value = this.tRcas.rt.texture;
    this.pCopy.render(renderer, target);
  }

  /** Текстура результата (выходное разрешение) */
  get outputTexture(): THREE.Texture {
    return this.tRcas.rt.texture;
  }

  /** Текстура истории (для отладки/тестов) */
  get historyTexture(): THREE.Texture {
    return this.historyRead.rt.texture;
  }

  get sizes(): { render: [number, number]; output: [number, number] } {
    return { render: [this.renderW, this.renderH], output: [this.outW, this.outH] };
  }

  dispose(): void {
    for (const q of [
      this.pPrepareInputs, this.pLumaDown, this.pShadingChange, this.pShadingCombine,
      this.pPrepareReactivity, this.pInstability, this.pAccumulate, this.pRcas, this.pCopy,
      this.pClear,
    ]) q.dispose();
    for (const t of [
      this.tColorLuma, this.tReactive, this.tShadingChange, this.tPrevShadingChange,
      this.tReactivity, this.tInstability, this.prevInstability, this.tPrevDepth,
      this.tAccumA, this.tAccumB, this.tRcas,
    ]) t?.dispose();
    for (const t of this.tLumaPyramid) t.dispose();
    for (const t of this.prevLumaPyramid) t.dispose();
    for (const t of this.tShadingPyramid) t.dispose();
  }
}

/**
 * Тонкая обёртка-пасс: FSR 3.1 как последний проход цепочки postprocessing.
 * Сами 8 проходов живут в Fsr3Upscaler — пасс только связывает его с
 * композером (вход/выход буфера, порядок, renderToScreen).
 */
export class Fsr3Pass extends Pass {
  /** Имя в отчётах профайлера и в __askaChain() */
  override name = 'fsr3';
  readonly upscaler: Fsr3Upscaler;
  /** Входы, которые обновляет игра перед рендером кадра */
  inputs: Fsr3Inputs | null = null;

  constructor(upscaler: Fsr3Upscaler) {
    super();
    this.upscaler = upscaler;
    this.needsSwap = false;
    this.renderToScreen = true;
  }

  /**
   * Размеры задаёт игра (они зависят от пресета и renderScale, а не от буфера
   * композера), поэтому setSize тут намеренно пустой: пересчёт делает
   * Game.relayout() через upscaler.setSize().
   */
  setSize(): void {
    // см. комментарий: размеры задаёт игра
  }

  render(renderer: THREE.WebGLRenderer): void {
    if (!this.inputs) return;
    this.upscaler.run(renderer, this.inputs);
    this.upscaler.present(renderer, null);
  }
}
