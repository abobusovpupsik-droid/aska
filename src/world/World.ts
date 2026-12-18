import * as THREE from 'three';
import { PREETHAM_GLSL } from '../engine/preetham.glsl';
import { HOSEK_GLSL } from '../engine/hosekWilkie.glsl';
import { CHUNK_SIZE, CHUNK_HEIGHT, GENERATED_CY, RENDER_RADIUS, SEED } from '../utils/constants';
import { Chunk } from './Chunk';
import { LocalRelight } from './localLight';
import type { EditRequest, EditResponse, EditColumnSlice, EditColumnChunk } from '../worker/edit.worker';
import { LEAF_PLATES } from './leafPlates';
import { arraysToGeometry, buildSliceArrays, buildFluidArrays, buildLeavesArrays, addLeafPlates, type AtlasUvFn, type ChunkArrays, type CrownInfo } from './Mesher';
import { BlockId, blockLightValue, isBerryBushId } from './BlockRegistry';
import { blockIdOf, encodeBlockState, isBerryReady, normalizeBlockState, STATE_BERRY_READY } from './BlockState';
import { hash2D } from './noise';
import type { WorkerEdit } from '../worker/terrain.worker';
import { createPaddedVolume } from './PaddedVolume';
import { createLightingUniforms, type LightingUniforms } from '../engine/lighting';
import { createWindUniforms, WIND_GLSL, type WindUniforms } from '../engine/wind';
import { forEachTree } from './trees';
import { biomeTintGlsl, normalizeBiomeSeed, GRASS_SIDE_ALPHA_MASK_GLSL, BIOME_TINT_ALBEDO_APPLY_GLSL } from './biomes';

/**
 * Мягкость нормалей листвы: доля нормали ГРАНИ в смешанной нормали.
 * 0.2 = 80 % объёмной (крона светится как масса) + 20 % грани (силуэт
 * не мылится). Та же цифра, что для флоры — одна ручка на всю зелень.
 */
const LEAF_NORMAL_MIX = { value: 0.2 };

export interface WorldOptions {
  /** Атлас <CanvasTexture> для материала (albedo, sRGB) */
  atlasTexture: THREE.Texture;
  /** Атлас нормалей (tangent-space, линейный). null/undefined — рельеф выключен */
  atlasNormal?: THREE.Texture | null;
  /** Атлас roughness (в G-канале, линейный). null/undefined — плоская шероховатость */
  atlasRough?: THREE.Texture | null;
  /** Чистая функция UV тайла (без DOM) — для синхронного ремешинга */
  atlasUv: AtlasUvFn;
  /**
   * Детерминированная генерация для чанков, которых ещё/уже нет в памяти
   * (использована в getBlockWorld и ремешинге на границах). Обычно
   * `(x,y,z) => terrain.blockAt(x,y,z)`.
   */
  fallback: (wx: number, wy: number, wz: number) => number;
  seed?: number;
  /** Общие uniform'ы освещения (солнце/луна/туман/тени) — создаёт Game */
  lightingUniforms?: LightingUniforms;
  /** Общие uniform'ы ветра (трава/листва/облака) — создаёт Game */
  windUniforms?: WindUniforms;
  /** 0 — волосы листвы стоят (диагностика), 1 — качаются */
  windEnabled?: boolean;
  /** 0 — тинт биома выключен (диагностика), 1 — включён */
  biomeTint?: boolean;
  /** Высота грунта (для центров крон при ремешинге). По умолчанию — из fallback */
  heightAt?: (x: number, z: number) => number;
  /** Уровень моря — пляжный песок в тинте */
  seaLevel?: number;
}

/**
 * Класс World — стриминг чанков + editLog (Шаг 3).
 *
 * - Чанки хранятся в Map<key, Chunk>, меши — в Map<key, Mesh>.
 * - Генерация выполняется Web Worker'ом (см. ChunkManager); готовые чанки
 *   приходят через `addGeneratedChunk` вместе с вокселями и массивами меша.
 * - editLog: Map<"x,y,z", id> — правки игрока поверх процедурной генерации.
 *   Передаётся в воркер при генерации (постройки не исчезают при перезагрузке
 *   чанка) и учитывается в getBlockWorld. Станет основой сохранений в IndexedDB.
 */
/** Общий нулевой срез 32³: используется вместо копии «нулевого» блочного света */
const ZERO_SLICE = new Uint8Array(32 * 32 * 32);

export class World {
  private chunks = new Map<string, Chunk>();
  private meshes = new Map<string, THREE.Mesh>();
  /**
   * ПУЛ ФОНОВОГО МЕШИНГА (Б-7).
   *
   * Правка блока больше не перемешивает колонну в главном потоке. Вместо этого:
   *   1. воксель меняется сразу (рейкаст и столкновения видят новое состояние);
   *   2. свет пересчитывается ЛОКАЛЬНО вокруг правки (radius 15);
   *   3. геометрия пересобирается в edit.worker, ответ применяется по бюджету
   *      времени, а не «всё сразу».
   */
  private editWorker: Worker | null = null;
  /** Локальный пересчёт света: один экземпляр на мир, буферы переиспользуются */
  private readonly relight = new LocalRelight(this as unknown as { getChunk: World['getChunk'] });
  private editSeq = 0;
  /** Запросы, которые надо отправить воркеру: ключ → последняя правка */
  private editDirty = new Map<string, { cx: number; cz: number; seq: number }>();
  /** Готовые меши, ждущие применения (бюджет по времени на кадр) */
  private editReady: Array<{ res: EditResponse; at: number }> = [];
  /** Геометрии на утилизацию — dispose не в кадре, а в простое */
  private trash: THREE.BufferGeometry[] = [];
  /** Сколько ячеек света пересчитано за последнюю правку (метрика) */
  readonly lastLightCells = { sky: 0, block: 0 };
  /** Разбивка времени правки: свет vs постановка задачи воркеру */
  readonly lastEditPhases = { light: 0, request: 0, lightSky: 0, lightBlock: 0 };
  /** Включён ли режим «мешинг в воркере» (можно выключить для отладки) */
  editWorkerEnabled = true;
  /** Glowrock-эмиттеры по чанкам: плоские [x,y,z,...] в мировых координатах */
  private emittersByChunk = new Map<string, number[]>();
  private emittersFlat: number[] = [];
  private emittersDirty = true;
  readonly group = new THREE.Group();

  private material: THREE.MeshStandardMaterial;
  /** Карты рельефа (stylized PBR). undefined — фича выключена (?pbr=0) */
  private readonly pbrNormal: THREE.Texture | null;
  private readonly pbrRough: THREE.Texture | null;
  /** Сила рельефа: 0 полностью гасит нормали (аварийный выключатель) */
  readonly normalStrength = { value: 1.0 };
  /** 0 — плоский шейдинг, 1 — только нормали, 2 — нормали + roughness из карт */
  readonly pbrMode = { value: 0 };
  readonly matDebug = { value: 0 };
  /** Полупрозрачный материал воды (ocean/lakes/rivers). Отдельный проход после непрозрачного мира */
  private waterMaterial: THREE.Material;
  /** Второй материал: листва (cutout, DoubleSide) — отдельный проход после непрозрачного */
  private leavesMaterial: THREE.MeshStandardMaterial;
  /** Общие uniform'ы ветра */
  readonly wind: WindUniforms;
  readonly windEnabled = { value: 1 };
  readonly tintEnabled = { value: 1 };
  /** Уровень моря — нужен тинту, чтобы пляж был песком */
  readonly seaLevelUniform = { value: 14 };

  /** Показать/скрыть ВСЮ воксельную воду (материал общий для всех fluid-мешей).
   *  Используется препассом рефракции: воксельная вода не должна писаться
   *  в цвет/глубину препасса — иначе она перекрывает дно и «красит» рефракцию. */
  setFluidVisible(visible: boolean): void {
    this.waterMaterial.visible = visible;
  }

  /**
   * Подключить единый материал воды (шейдер WaterSurface). После этого все
   * воксельные fluid-меши, включая уже загруженные чанки, рисуются им.
   */
  setFluidMaterial(material: THREE.Material): void {
    const prev = this.waterMaterial;
    this.waterMaterial = material;
    for (const [key, mesh] of this.meshes) {
      if (key.endsWith('#fluid')) mesh.material = material;
    }
    prev.dispose();
  }
  /** Uniform'ы освещения — общие с Game (цикл суток, каскады, туман) */
  readonly lighting: LightingUniforms;
  private atlasUv: AtlasUvFn;
  private fallback: (wx: number, wy: number, wz: number) => number;
  private seed: number;
  private heightAt: (x: number, z: number) => number;
  private seaLevel: number;

  /** Лог правок игрока (мировые координаты) */
  readonly editLog = new Map<string, number>();
  /** Sparse timers exist only for berry bushes harvested while empty. */
  readonly berryCooldowns = new Map<string, { blockId: number; readyAt: number; duration: number }>();

  constructor(options: WorldOptions) {
    this.atlasUv = options.atlasUv;
    this.fallback = options.fallback;
    this.seed = options.seed ?? SEED;
    // Высота грунта: нужна только для пересчёта центров крон при ремешинге.
    // Если не передали — считаем рельеф по высоте первого непрозрачного блока.
    this.heightAt =
      options.heightAt ??
      ((x, z) => {
        for (let y = 60; y > -1; y--) {
          if (this.fallback(x, y, z) !== 0) return y;
        }
        return 0;
      });
    this.seaLevel = options.seaLevel ?? 14;
    this.lighting = options.lightingUniforms ?? createLightingUniforms();
    this.wind = options.windUniforms ?? createWindUniforms();
    this.windEnabled.value = options.windEnabled === false ? 0 : 1;
    this.tintEnabled.value = options.biomeTint === false ? 0 : 1;
    this.pbrNormal = options.atlasNormal ?? null;
    this.pbrRough = options.atlasRough ?? null;
    const L = this.lighting;
    this.material = new THREE.MeshStandardMaterial({
      map: options.atlasTexture,
      vertexColors: true,
      roughness: 0.95,
      metalness: 0.0,
    });
    // ВОДА (2026-12): отдельного «майнкрафт-материала» больше нет. Воксельные
    // грани рисуются тем же шейдером, что и живое зеркало (WaterSurface), —
    // иначе в пруду видны заплаты старой воды. Материал приходит извне через
    // setFluidMaterial(); до этого момента воксельная вода просто не видна.
    this.waterMaterial = new THREE.MeshBasicMaterial({ visible: false });

    /**
     * ЛИСТВА (Б-4): cutout, а не куб.
     *
     * alphaTest отбрасывает фрагменты с alpha < 0.5: листва становится
     * «дырявой», сквозь неё видно небо. Прозрачный блендинг здесь был бы
     * ошибкой — взаимное перекрытие листьев сортировалось бы случайно.
     *
     * depthWrite: true — в отличие от флоры! Здесь это корректно: листва
     * непрозрачна после отсечения и пишет глубину. Проблема флоры была не в
     * depthWrite как таковом, а в том, что SSGI восстанавливал геометрию из
     * глубины без согласованных нормалей. Листва нормали ОБЯЗАНА писать
     * (aLeafNormal) — иначе вернётся та же чёрная каша.
     *
     * DoubleSide обязателен: сквозь дырки видны изнанки листьев с обратной
     * стороны кроны. Без него крона просвечивает насквозь до неба.
     */
    this.leavesMaterial = new THREE.MeshStandardMaterial({
      map: options.atlasTexture,
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.0,
      alphaTest: 0.5,
      transparent: false,
      depthWrite: true,
      side: THREE.DoubleSide,
    });
    this.leavesMaterial.fog = false;

    this.material.fog = false; // туман — аналитически в шейдере (см. ниже)
    // Инъекция гибридного освещения (ASKA, Подшаг А):
    //  прямой свет  = солнце/луна × N·L × теневой каскад × skyVis(запечён)
    //  непрямой     = запечённый sky-румба (градиент по N) + тёплый Glowrock
    //  + 2 динамических точечных света от ближайших Glowrock
    //  атмосфера    = Косchmieder: T(d)=e^{−σd} (σ=3.912/V) + Preetham airlight
    // Стандартный цикл света three не используется (lights_fragment_begin пуст),
    // иначе его PCF-вызовы от каскадных теневых карт тратили бы 18 текстурных
    // тапов на фрагмент впустую.
    // Инжектор общий для непрозрачного мира и листвы: у листвы свой материал,
    // но шейдер должен быть ТЕМ ЖЕ — иначе листва выпадет из общей атмосферы
    // (туман, тинт, транслюценция) и будет читаться как наклейка.
    const injectWorldShader = (
      mat: THREE.MeshStandardMaterial,
      opts: { leavesOnly: boolean },
    ): void => {
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, L);
      shader.uniforms.uNormalMap = { value: this.pbrNormal };
      shader.uniforms.uRoughMap = { value: this.pbrRough };
      shader.uniforms.uNormalStrength = this.normalStrength;
      shader.uniforms.uPbrEnabled = this.pbrMode;
      shader.uniforms.uMatDebug = this.matDebug;
      Object.assign(shader.uniforms, this.wind);
      shader.uniforms.uWindEnabled = this.windEnabled;
      // У листвы материала своя копия униформы: 0.2 — мягкость, 0 — нет mix
      shader.uniforms.uLeafNormalMix = opts.leavesOnly ? LEAF_NORMAL_MIX : { value: 0 };
      shader.uniforms.uBiomeTintEnabled = this.tintEnabled;
      shader.uniforms.uBiomeSeed = { value: normalizeBiomeSeed(this.seed) };
      shader.uniforms.uSeaLevel = this.seaLevelUniform;


      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
attribute vec2 aLight;
attribute float aWind;      // 0..1 — высота точки вдоль растения
attribute vec3 aLeafNormal; // объёмная нормаль листвы (от центра кроны)
attribute float aFlutter;   // 1 у листвы, 0 у прочего
attribute float aTintable;  // 1 climate, 2 Grass+Rainbow, 3 Rainbow species
varying vec2 vLight;
varying vec3 vWorldPos;
varying vec3 vNormalW;
varying vec3 vLeafNormalW;
varying float vWindH;
varying float vFlutter;
varying float vTintable;
varying vec2 vTileUv;
${WIND_GLSL}
uniform float uWindEnabled;
uniform float uLeafNormalMix;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
vLight = aLight;
vTileUv = uv;
vWindH = aWind;
vFlutter = aFlutter;
vTintable = aTintable;
// --- ВЕТЕР (Б-4) ---
// Смещение считается в МИРОВЫХ координатах и до всякой модели-матрицы:
// поле порывов одно на всю сцену, поэтому луг ложится волной.
vec3 windBase = (modelMatrix * vec4(transformed, 1.0)).xyz;
vec2 windOff = vec2(0.0);
if (uWindEnabled > 0.5 && aWind > 0.001) {
  windOff = askaWindBend(windBase, aWind, uGrassAmp, 1.0);
  transformed.xz += windOff;
  // компенсация длины дуги: кончик опускается, растение не растягивается
  transformed.y += askaArcDrop(windOff, max(1.0, aWind * 6.0));
}
vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
// Нормаль: у листвы смешиваем объёмную (от центра кроны) с гранью.
// uLeafNormalMix = 0.2 — 80 % объёма + 20 % грани: крона светится как масса,
// но силуэт не мылится. Та же цифра «мягкости», что у флоры.
vec3 nLocal = objectNormal;
if (uLeafNormalMix > 0.001) {
  nLocal = normalize(mix(normalize(aLeafNormal), objectNormal, uLeafNormalMix));
}
vLeafNormalW = normalize(mat3(modelMatrix) * normalize(aLeafNormal + vec3(0.0, 1e-5, 0.0)));
vec3 nW = normalize(mat3(modelMatrix) * nLocal);
if (uWindEnabled > 0.5 && aWind > 0.001) {
  nW = askaTiltNormal(nW, windOff, max(1.0, aWind * 6.0));
}
vNormalW = nW;`);

      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
varying vec2 vLight;
varying vec3 vWorldPos;
varying vec3 vNormalW;
varying vec2 vTileUv;
uniform sampler2D uNormalMap; uniform sampler2D uRoughMap;
uniform float uNormalStrength; uniform float uPbrEnabled; uniform float uMatDebug;
uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uSunIntensity;
uniform vec3 uMoonDir; uniform vec3 uMoonColor; uniform float uMoonIntensity;
uniform float uNightFactor; uniform float uDayFactor;
uniform sampler2D uShadowMap0; uniform sampler2D uShadowMap1;
uniform mat4 uShadowMatrix0; uniform mat4 uShadowMatrix1;
uniform vec2 uShadowMapSize0; uniform vec2 uShadowMapSize1;
uniform float uShadowSplit; uniform float uShadowsEnabled;
uniform vec3 uSkyAmbient; uniform vec3 uGroundAmbient;
uniform float uTurbidity; uniform float uSkyBrightness; uniform float uFogBeta;
uniform float uFogBaseY; uniform float uFogHeight; uniform float uFogMin;
uniform vec3 uNightFog; uniform vec3 uCaveFogColor;
uniform float uShadowMaxDistance; uniform float uNormalBias;
uniform vec3 uGlowPos0; uniform vec3 uGlowPos1;
uniform float uGlowIntensity0; uniform float uGlowIntensity1;
uniform vec3 uGlowColor; uniform float uGlowDistance; uniform float uBlockGlowIntensity;
uniform float uGlintEnabled; uniform float uGlintStrength; uniform float uGlintRoughness; uniform float uGlintF0;
uniform float uLeafNormalMix; uniform float uBiomeTintEnabled;
uniform float uBiomeSeed; uniform float uSeaLevel;
uniform float uWindTime;
varying float vTintable;
varying vec3 vLeafNormalW;
varying float vWindH;
varying float vFlutter;

${PREETHAM_GLSL}
${biomeTintGlsl()}
${HOSEK_GLSL}

float askaIGN(vec2 p) {
  return fract(52.9829189 * fract(0.06711056 * p.x + 0.00583715 * p.y));
}

float askaUnpackDepth(vec4 v) {
  return dot(v, vec4(255.0/256.0, 255.0/256.0/256.0, 255.0/256.0/65536.0, 255.0/256.0/16777216.0));
}

float cascadeShadow(sampler2D shadowMap, mat4 shadowMatrix, vec2 mapSize,
                    vec3 worldPos, vec3 worldNormal, float bias, vec2 fragCoord) {
  // смещение приёмника по мировой нормали (normalBias) против shadow acne
  vec3 pos = worldPos + worldNormal * uNormalBias;
  vec4 sc = shadowMatrix * vec4(pos, 1.0);
  sc.xyz /= sc.w;
  if (sc.x < 0.004 || sc.x > 0.996 || sc.y < 0.004 || sc.y > 0.996 || sc.z <= 0.0 || sc.z >= 1.0) return 1.0;
  vec2 texel = 1.0 / mapSize;
  // 5×5 tent-kernel, повёрнутое на фрагмент-зависимый угол (IGNoise) —
  // мягкие края без «рельсового» паттерна
  float ang = askaIGN(fragCoord) * 6.2831853;
  float sn = sin(ang), cs = cos(ang);
  mat2 rot = mat2(cs, -sn, sn, cs);
  float sum = 0.0;
  for (int y = -2; y <= 2; y++) {
    for (int x = -2; x <= 2; x++) {
      float w = float((3 - abs(x)) * (3 - abs(y)));
      vec2 off = rot * (vec2(float(x), float(y)) * texel);
      float depth = askaUnpackDepth(texture2D(shadowMap, sc.xy + off));
      sum += w * step(sc.z - bias, depth);
    }
  }
  return sum * (1.0 / 81.0);
}`)
        .replace('#include <lights_fragment_begin>', `// ASKA: стандартный цикл света three отключён — см. lights_fragment_end
vec3 geometryPosition = - vViewPosition;
vec3 geometryNormal = normal;
vec3 geometryViewDir = normalize( vViewPosition );`)
        .replace('#include <lights_fragment_maps>', '// ASKA: lightmap/envmap не используются')
        .replace('#include <lights_fragment_end>', `{
  vec3 nBase = normalize(vNormalW);
  vec3 n = nBase;
  // --- Рельеф из normal-map (stylized PBR) ---
  // У воксельного меша нет tangent-атрибута (и не нужен): грани axis-aligned,
  // поэтому базис строится в шейдере. +1 fetch, ~10 ALU.
  float rough = 1.0;
  if (uPbrEnabled > 0.5) {
    if (uPbrEnabled > 1.5) {
      // roughMap: three-совместимое чтение — шероховатость в .g
      rough = texture2D(uRoughMap, vTileUv).g;
    }
    if (uPbrEnabled > 0.5 && uNormalStrength > 0.001 && uNormalStrength < 1.5) {
      vec3 T = abs(nBase.y) > 0.99 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), nBase));
      vec3 B = cross(nBase, T);
      // tangent-space normal: xy в [-1,1], z = «наружу»
      vec3 nTex = texture2D(uNormalMap, vTileUv).xyz * 2.0 - 1.0;
      nTex.xy *= uNormalStrength;
      n = normalize(T * nTex.x + B * nTex.y + nBase * nTex.z);
    }
  }
  vec3 albedo = diffuseColor.rgb;
  float skyVis = clamp(vLight.x * 1.18, 0.0, 1.0);

  // --- БИОМНЫЙ ТИНТ (Б-4) ---
  // Тайлы травы и листвы теперь grayscale: цвет даёт биом.
  // Один и тот же рисунок = изумрудный луг / олива / песок / снег.
  if (uBiomeTintEnabled > 0.5 && vTintable > 0.5) {
    // Маска в альфе тайла: у травы-сбоку альфа=255 только на зелёной бахроме,
    // чтобы тинт не покрасил землю под ней. У листвы альфа=255 везде, где
    // пиксель не отброшен cutout'ом, — то есть ровно на листьях.
    float tintMask = ${GRASS_SIDE_ALPHA_MASK_GLSL};
    vec3 tint = askaBiomeTint(vWorldPos, uBiomeSeed, uSeaLevel);
    vec2 regional = askaRegionalWeights(vWorldPos, uBiomeSeed, uSeaLevel);
    vec3 spectrum = askaRainbowSpectrum(vWorldPos.xz, uWindTime);
    if (vTintable > 1.5 && vTintable < 2.5) {
      // Grass keeps its climate tint, then smoothly receives the Rainbow spectrum.
      tint = mix(tint, spectrum, regional.y * 0.94);
    } else if (vTintable > 2.5) {
      // Only Rainbow species (not ordinary logs/leaves) get the spectral tint.
      tint = mix(vec3(1.0), spectrum, regional.y * 0.96);
    }
    ${BIOME_TINT_ALBEDO_APPLY_GLSL}
  }

  // --- ИЗНАНКА ЛИСТВЫ ---
  // DoubleSide: у изнанки нормаль смотрит от камеры, и без разворота
  // вся обратная сторона кроны чёрная. gl_FrontFacing — штатный способ.
  if (!gl_FrontFacing) {
    n = -n;
  }

  // --- Прямой свет ---
  float ndlSun = max(dot(n, uSunDir), 0.0);
  float ndlMoon = max(dot(n, uMoonDir), 0.0);
  vec3 directSun = uSunColor * uSunIntensity * ndlSun;
  vec3 directMoon = uMoonColor * uMoonIntensity * ndlMoon;

  // --- Тени: два каскада + мягкий стык ---
  float shadow = 1.0;
  if (uShadowsEnabled > 0.5) {
    float viewDist = distance(cameraPosition, vWorldPos);
    float s0 = cascadeShadow(uShadowMap0, uShadowMatrix0, uShadowMapSize0, vWorldPos, n, 0.0016, gl_FragCoord.xy);
    float s1 = cascadeShadow(uShadowMap1, uShadowMatrix1, uShadowMapSize1, vWorldPos, n, 0.0024, gl_FragCoord.xy);
    shadow = mix(s0, s1, smoothstep(uShadowSplit - 6.0, uShadowSplit + 6.0, viewDist));
    // Дальше maxDistance тени растворяются в дымке
    float fade = 1.0 - smoothstep(uShadowMaxDistance * 0.55, uShadowMaxDistance, viewDist);
    shadow = mix(1.0, shadow, fade);
  }
  // --- ТРАНСЛЮЦЕНЦИЯ ЛИСТВЫ ---
  // Свет, прошедший сквозь лист. Самый сильный признак «листва живая»:
  // на закате крона светится насквозь. Одно dot — почти бесплатно.
  if (vFlutter > 0.5) {
    vec3 backLightDir = -normalize(vLeafNormalW);
    float trans = pow(clamp(dot(-n, uSunDir), 0.0, 1.0), 1.5);
    directSun += uSunColor * uSunIntensity * trans * 0.42 * mix(0.3, 1.0, skyVis)
                 * (0.6 + 0.4 * shadow);
    // Мягкий подсвет кроны, когда солнце за ней: у листвы нет карты теней
    // от самой себя, поэтому «светится насквозь» она должна чуть щедрее,
    // иначе на закате весь лес читается чёрными силуэтами на фоне неба.
    float towardSun = clamp(dot(backLightDir, uSunDir) * 0.5 + 0.5, 0.0, 1.0);
    directSun += uSunColor * uSunIntensity * towardSun * trans * 0.30 * mix(0.25, 1.0, skyVis);
    directSun += uSkyAmbient * 0.22 * towardSun * mix(0.45, 1.0, skyVis);
  }

  // Небо (и его тень) не проникает под землю / в пещеру
  directSun *= mix(0.07, 1.0, skyVis);
  directMoon *= mix(0.55, 1.0, skyVis) * (0.45 + 0.55 * shadow); // лунный свет без своей карты теней

  // --- Непрямой свет: запечённый sky-румба + пепельно-тёплый Glowrock ---
  float hemi = clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
  // ДОЛЯ НЕБА В ТЕНИ. Было 0.34 — и грани блоков, повёрнутые от неба (а это
  // треть экрана: вертикальные стенки, «полки» рельефа), читались почти
  // чёрными полосами даже в полдень. У отражённого света нет чёткой тени,
  // физически честная доля — 0.62, плюс треть небесной румбы «сбоку»:
  // именно она делает тень синеватой, а не чёрной. В пещере (skyVis → 0)
  // по-прежнему темно — там работает только блочный свет.
  vec3 skyAmb = (mix(uGroundAmbient, uSkyAmbient, hemi) + uSkyAmbient * 0.3)
              * mix(0.78, 1.0, skyVis);
  vec3 blockAmb = pow(max(vLight.y, 0.0), 0.65) * uGlowColor * uBlockGlowIntensity;

  // Динамические точечные света от двух ближайших Glowrock (decay=2, distance=12)
  vec3 glowAmb = vec3(0.0);
  vec3 glowCol = uGlowColor;
  vec3 toGlow0 = uGlowPos0 - vWorldPos;
  float dGlow0 = length(toGlow0);
  if (dGlow0 < uGlowDistance) {
    float att = 1.0 / max(dGlow0 * dGlow0, 0.3);
    float cut = smoothstep(uGlowDistance, uGlowDistance * 0.66, dGlow0);
    glowAmb += glowCol * uGlowIntensity0 * att * cut * max(dot(n, toGlow0 / max(dGlow0, 1e-4)), 0.0);
  }
  vec3 toGlow1 = uGlowPos1 - vWorldPos;
  float dGlow1 = length(toGlow1);
  if (dGlow1 < uGlowDistance) {
    float att = 1.0 / max(dGlow1 * dGlow1, 0.3);
    float cut = smoothstep(uGlowDistance, uGlowDistance * 0.66, dGlow1);
    glowAmb += glowCol * uGlowIntensity1 * att * cut * max(dot(n, toGlow1 / max(dGlow1, 1e-4)), 0.0);
  }

  // --- Микро-блик Cook–Torrance (Trowbridge–Reitz GGX, Schlick F, Smith G) ---
  vec3 glintSpec = vec3(0.0);
  if (uGlintEnabled > 0.5) {
    vec3 Vv = normalize(cameraPosition - vWorldPos);
    float ndl = max(dot(n, uSunDir), 0.0);
    if (ndl > 0.0) {
      vec3 H = normalize(Vv + uSunDir);
      float ndv = clamp(dot(n, Vv), 1e-4, 1.0);
      float ndh = clamp(dot(n, H), 0.0, 1.0);
      float vdh = clamp(dot(Vv, H), 0.0, 1.0);
      // Шероховатость: из roughMap (stylized PBR), иначе глобальная
      float roughClamped = clamp(rough, 0.04, 1.0);
      float a = (uPbrEnabled > 0.5 ? roughClamped * roughClamped : uGlintRoughness * uGlintRoughness);
      float a2 = a * a;
      float dd = ndh * ndh * (a2 - 1.0) + 1.0;
      float D = a2 / max(PREETHAM_PI * dd * dd, 1e-6);
      float fr = pow(1.0 - vdh, 5.0);
      vec3 F = vec3(uGlintF0) + (1.0 - vec3(uGlintF0)) * fr;
      float kk = a * 0.5; // Schlick–GGX, прямой свет
      float gv = ndv / (ndv * (1.0 - kk) + kk);
      float gl2 = ndl / (ndl * (1.0 - kk) + kk);
      float G = gv * gl2;
      glintSpec = (D * F * G) / max(4.0 * ndv * ndl, 1e-4);
      glintSpec *= uSunColor * uSunIntensity * ndl * shadow
                 * mix(0.07, 1.0, skyVis) * uGlintStrength;
    }
  }

  reflectedLight.directDiffuse = albedo * (directSun * shadow + directMoon);
  reflectedLight.indirectDiffuse = albedo * (skyAmb + blockAmb + glowAmb);
  reflectedLight.directSpecular = glintSpec;
  reflectedLight.indirectSpecular = vec3(0.0);
}`)
        .replace('#include <fog_fragment>', `{
  vec3 toFrag = vWorldPos - cameraPosition;
  float dist = length(toFrag);
  vec3 viewDir = toFrag / max(dist, 1e-4);
  float skyVis = clamp(vLight.x * 1.18, 0.0, 1.0);
  // Airlight — радианс Preetham-неба в направлении взгляда,
  // с хроматическим сдвигом аэрической перспективы:
  // днём — глубокий синий (Rayleigh), у солнца на закате — золото (Mie)
  float lowSun = 1.0 - smoothstep(0.04, 0.42, uSunDir.y);
  float sunward = pow(max(dot(viewDir, uSunDir), 0.0), 8.0);
  vec3 hazeTint = mix(vec3(0.80, 0.88, 1.16), vec3(1.28, 0.66, 0.24), clamp(sunward * lowSun, 0.0, 1.0) * 0.85);
  vec3 dayAir = askaSky(viewDir, uSunDir, uTurbidity, uSkyBrightness) * hazeTint;
  dayAir *= mix(0.25, 1.0, smoothstep(-0.5, 0.05, viewDir.y)); // ниже горизонта темнее
  vec3 air = mix(uNightFog, dayAir, uDayFactor);
  // Подземка/пещера: физического неба нет — пещерная тьма
  air = mix(uCaveFogColor, air, smoothstep(0.02, 0.38, skyVis));
  // Height Fog: плотность падает с высотой фрагмента — в низинах у воды дымка,
  // на холмах воздух прозрачен (серая стена уходит)
  float heightFactor = clamp(exp(-(vWorldPos.y - uFogBaseY) / uFogHeight), uFogMin, 1.0);
  float transmit = exp(-uFogBeta * dist * heightFactor);
  vec3 airF = air * mix(0.25, 1.0, heightFactor);
  if (uMatDebug > 0.5) {
    // === ПРИБОР ?matdebug ===
    // Ставим ТОЛЬКО здесь: всё, что выше, three перезаписывает в
    // <opaque_fragment>. Это последняя точка, где цвет ещё наш.
    //  1 — чистое альбедо (что реально лежит в атласе, без света/тумана)
    //  2 — карта тайлов (какой тайл даёт пятно)
    if (uMatDebug < 1.5) {
      // 1 — альбедо × вершинный цвет (как в игре, но без света)
      gl_FragColor = vec4(diffuseColor.rgb, 1.0);
    } else if (uMatDebug < 2.5) {
      // 3 — ТОЛЬКО текстура, без вершинных цветов/AO
      gl_FragColor = vec4(texture2D(map, vTileUv).rgb, 1.0);
    } else if (uMatDebug < 3.5) {
      // 4 — UV как цвет: R = u*255, G = v*255. Читается прямо с картинки.
      gl_FragColor = vec4(vTileUv, 0.0, 1.0);
    } else {
      vec2 tp = vTileUv * 512.0 / 36.0;
      float id = floor(tp.x) + floor(tp.y) * floor(512.0 / 36.0);
      vec3 dbg;
      if (id < 0.5)       dbg = vec3(1.0, 1.0, 1.0);    // 0 grass_top — БЕЛЫЙ
      else if (id < 1.5)  dbg = vec3(0.4, 1.0, 0.2);    // 1 grass_side
      else if (id < 2.5)  dbg = vec3(0.6, 0.30, 0.05);  // 2 dirt
      else if (id < 3.5)  dbg = vec3(0.5, 0.5, 0.5);    // 3 stone
      else if (id < 4.5)  dbg = vec3(1.0, 0.95, 0.5);   // 4 sand
      else if (id < 5.5)  dbg = vec3(0.9, 0.6, 0.2);    // 5 planks
      else if (id < 6.5)  dbg = vec3(0.35, 0.18, 0.05); // 6 log_side
      else if (id < 7.5)  dbg = vec3(0.55, 0.35, 0.12); // 7 log_top
      else if (id < 8.5)  dbg = vec3(0.0, 0.6, 0.0);    // 8 leaves
      else if (id < 9.5)  dbg = vec3(0.45, 0.45, 0.55); // 9 cobble
      else if (id < 10.5) dbg = vec3(0.8, 0.2, 0.2);    // 10 brick
      else if (id < 11.5) dbg = vec3(0.6, 0.55, 0.35);  // 11 gravel
      else if (id < 12.5) dbg = vec3(1.0, 0.3, 1.0);    // 12 glowrock
      else if (id < 13.5) dbg = vec3(0.0, 0.4, 1.0);    // 13 water
      else                dbg = vec3(1.0, 0.4, 0.8);    // 14 sakura
      gl_FragColor = vec4(dbg, 1.0);
    }
  } else {
    gl_FragColor.rgb = gl_FragColor.rgb * transmit + airF * (1.0 - transmit);
  }
}`);
    };
    }; // конец injectWorldShader

    injectWorldShader(this.material, { leavesOnly: false });
    injectWorldShader(this.leavesMaterial, { leavesOnly: true });
    // Разные программы — иначе three переиспользует один кэш по типу материала
    this.material.customProgramCacheKey = () => 'aska-world';
    this.leavesMaterial.customProgramCacheKey = () => 'aska-leaves';
  }

  getSeed(): number {
    return this.seed;
  }

  get chunkCount(): number {
    return this.chunks.size;
  }

  /** Ключи загруженных чанков — для ChunkManager (выгрузка по радиусу) */
  chunkKeys(): string[] {
    return [...this.chunks.keys()];
  }

  hasChunk(cx: number, cy: number, cz: number): boolean {
    return this.chunks.has(`${cx},${cy},${cz}`);
  }

  getChunk(cx: number, cy: number, cz: number): Chunk | undefined {
    return this.chunks.get(`${cx},${cy},${cz}`);
  }

  // ---------- editLog ----------

  private editKey(x: number, y: number, z: number): string {
    return `${x},${y},${z}`;
  }

  /** Store sparse harvested-bush timer; interval is a stable 60–120 seconds per coordinate. */
  scheduleBerryRegrowth(x: number, y: number, z: number, gameTimeSec: number): number {
    const raw = this.getBlockWorld(x, y, z);
    const id = blockIdOf(raw);
    if (!isBerryBushId(id) || isBerryReady(raw)) return 0;
    const duration = 60 + Math.floor(hash2D(x, z, (this.seed ^ Math.imul(y, 0x45d9f3b)) >>> 0) * 61);
    this.berryCooldowns.set(this.editKey(x, y, z), { blockId: id, readyAt: gameTimeSec + duration, duration });
    return duration;
  }

  /** Persistable tuple form for compact SaveData JSON. */
  berryCooldownSnapshot(): Array<[number, number, number, number, number, number]> {
    const out: Array<[number, number, number, number, number, number]> = [];
    for (const [key, timer] of this.berryCooldowns) {
      const [x, y, z] = key.split(',').map(Number);
      out.push([x, y, z, timer.blockId, timer.readyAt, timer.duration]);
    }
    return out;
  }

  restoreBerryCooldowns(entries: Array<[number, number, number, number, number, number]> | undefined): void {
    this.berryCooldowns.clear();
    for (const entry of entries ?? []) {
      if (!Array.isArray(entry) || entry.length !== 6) continue;
      const [x, y, z, blockId, readyAt, duration] = entry;
      if (![x, y, z, blockId, readyAt, duration].every(Number.isFinite) || ![x, y, z, blockId, duration].every(Number.isInteger) || readyAt < 0 || duration < 60 || duration > 120) continue;
      const raw = this.getBlockWorld(x, y, z);
      if (!isBerryBushId(blockId) || blockIdOf(raw) !== blockId || isBerryReady(raw)) continue;
      this.berryCooldowns.set(this.editKey(x, y, z), { blockId, readyAt, duration });
    }
  }

  /** Advance ripe states through the ordinary World edit/remesh path. */
  updateBerryRegrowth(gameTimeSec: number): number {
    let regrown = 0;
    for (const [key, timer] of [...this.berryCooldowns]) {
      if (gameTimeSec < timer.readyAt) continue;
      const [x, y, z] = key.split(',').map(Number);
      const raw = this.getBlockWorld(x, y, z);
      const id = blockIdOf(raw);
      this.berryCooldowns.delete(key);
      if (!isBerryBushId(id) || id !== timer.blockId || isBerryReady(raw)) continue;
      this.setBlockWorld(x, y, z, encodeBlockState(id, STATE_BERRY_READY));
      regrown++;
    }
    return regrown;
  }

  /** Правки, попадающие в box [min..max] (мировые координаты) — для воркера */
  editsForBounds(
    minX: number, minY: number, minZ: number,
    maxX: number, maxY: number, maxZ: number,
  ): WorkerEdit[] {
    const out: WorkerEdit[] = [];
    for (const [key, id] of this.editLog) {
      const [x, y, z] = key.split(',').map(Number);
      if (x >= minX && x <= maxX && y >= minY && y <= maxY && z >= minZ && z <= maxZ) {
        out.push({ x, y, z, id: normalizeBlockState(id) });
      }
    }
    return out;
  }

  // ---------- Воксельный доступ ----------

  /** Returns the validated raw Uint16 state; decode with blockIdOf() before block comparisons. */
  getBlockWorld(wx: number, wy: number, wz: number): number {
    const edited = this.editLog.get(this.editKey(wx, wy, wz));
    if (edited !== undefined) return normalizeBlockState(edited);

    const cx = Math.floor(wx / CHUNK_SIZE);
    const cy = Math.floor(wy / CHUNK_HEIGHT);
    const cz = Math.floor(wz / CHUNK_SIZE);
    const chunk = this.getChunk(cx, cy, cz);
    if (chunk) return normalizeBlockState(chunk.getBlock(wx - chunk.originX, wy - chunk.originY, wz - chunk.originZ));

    if (wy < 0) return BlockId.Stone;
    return normalizeBlockState(this.fallback(wx, wy, wz));
  }

  /** Write a raw Uint16 BlockState (15-bit base ID + validated high-bit metadata). */
  setBlockWorld(wx: number, wy: number, wz: number, rawState: number): void {
    const raw = normalizeBlockState(rawState);
    const id = blockIdOf(raw);
    const key = this.editKey(wx, wy, wz);
    this.editLog.set(key, raw);
    const timer = this.berryCooldowns.get(key);
    if (!isBerryBushId(id) || isBerryReady(raw) || (timer && timer.blockId !== id)) this.berryCooldowns.delete(key);

    const cx = Math.floor(wx / CHUNK_SIZE);
    const cy = Math.floor(wy / CHUNK_HEIGHT);
    const cz = Math.floor(wz / CHUNK_SIZE);
    const chunk = this.getChunk(cx, cy, cz);

    // Чанк не загружен — правка сохранена в editLog, воркер применит при генерации
    if (!chunk) return;

    const lx = wx - chunk.originX;
    const ly = wy - chunk.originY;
    const lz = wz - chunk.originZ;
    // Была ли на этом месте лампа — понадобится и для флага света, и для
    // выбора стратегии пересчёта.
    const prevRaw = chunk.voxels[lx + CHUNK_SIZE * (lz + CHUNK_SIZE * ly)];
    const prevId = blockIdOf(prevRaw);
    const removedLightSource = prevId !== 0 && blockLightValue(prevId) > 0;
    // wasLightSource: ставим источник света (Glowrock) — свет вырастет даже
    // под непрозрачным перекрытием, поэтому упрощённый путь отключаем.
    const wasLightSource = id !== BlockId.Air && blockLightValue(id) > 0;
    chunk.setBlock(lx, ly, lz, raw);
    this.scanChunkGlowrock(chunk.key, chunk);
    // Флаг «рядом есть блочный свет» обновляем только когда он мог измениться:
    // поставили источник или убрали источник.
    if (wasLightSource || removedLightSource) {
      let any = false;
      for (let i = 0; i < chunk.blockLight.length; i++) {
        if (chunk.blockLight[i] !== 0) {
          any = true;
          break;
        }
      }
      chunk.hasBlockLight = any;
    }

    // ---- СВЕТ: ЛОКАЛЬНО, ВОКРУГ ПРАВКИ ----
    // Полный flood-fill по колонне (два BFS по 76 тыс. ячеек) убран: он и был
    // тем самым «стопом на долю секунды». Радиус 15 — максимальная дистанция,
    // на которую вообще может распространиться свет уровня 15.
    const tLight = performance.now();
    const light = this.relight.apply(wx, wy, wz, wasLightSource);
    this.lastEditPhases.light = performance.now() - tLight;
    this.lastEditPhases.lightSky = this.relight.timing.sky;
    this.lastEditPhases.lightBlock = this.relight.timing.block;
    this.lastLightCells.sky = light.sky;
    this.lastLightCells.block = light.block;

    // ---- ГЕОМЕТРИЯ: В ВОРКЕР ----
    // Оптимистичная латка: сам блок уже изменён в вокселях, рейкаст и
    // столкновения видят новое состояние сразу. Геометрия приезжает через
    // 1–3 кадра; если игрок ломает блок — он исчезнет и без пересборки
    // (грань пропадёт), поэтому задержка не читается как «залипание».
    const tReq = performance.now();
    const queueColumn = (qcx: number, qcz: number) => this.requestRemesh(qcx, qcz);
    if (this.editWorkerEnabled) {
      queueColumn(cx, cz);
      if (lx === 0) queueColumn(cx - 1, cz);
      if (lx === CHUNK_SIZE - 1) queueColumn(cx + 1, cz);
      if (lz === 0) queueColumn(cx, cz - 1);
      if (lz === CHUNK_SIZE - 1) queueColumn(cx, cz + 1);
    } else {
      // Аварийный путь (отладка): синхронный ремешинг как раньше
      this.remeshChunk(chunk);
    }
    this.lastEditPhases.request = performance.now() - tReq;
  }

  /**
   * Доступ к картам света чанков как к единой функции мира.
   * Позволяет локальному пересчёту работать по мировым координатам и не
   * знать, что свет лежит в 32³-срезах.
   */
  private lightAccessor(): {
    get: (x: number, y: number, z: number) => number;
    set: (x: number, y: number, z: number, v: number) => void;
  } {
    const chunkAt = (x: number, y: number, z: number) =>
      this.getChunk(Math.floor(x / CHUNK_SIZE), Math.floor(y / CHUNK_HEIGHT), Math.floor(z / CHUNK_SIZE));
    return {
      get: (x, y, z) => {
        const c = chunkAt(x, y, z);
        if (!c) return 0;
        return c.sky[Chunk.index(x - c.originX, y - c.originY, z - c.originZ)];
      },
      set: (x, y, z, v) => {
        const c = chunkAt(x, y, z);
        if (!c) return;
        c.sky[Chunk.index(x - c.originX, y - c.originY, z - c.originZ)] = v;
      },
    };
  }

  private remeshIfExists(cx: number, cy: number, cz: number): void {
    const neighbor = this.getChunk(cx, cy, cz);
    if (neighbor) this.remeshChunk(neighbor);
  }

  // ---------- Генерация (из воркера) ----------

  /** Принимает готовый чанк: воксели + предсозданные массивы меша (+ жидкостного) */
  addGeneratedChunk(
    cx: number,
    cy: number,
    cz: number,
    voxels: Uint16Array,
    /** Небесный свет среза (0..15) — для локального пересчёта после правок */
    skyLight: Uint8Array,
    /** Блочный свет среза (0..15) */
    blockLight: Uint8Array,
    /** Предвычисленный в воркере флаг наличия блочного света */
    hasBlockLight: boolean | undefined,
    arrays: {
      positions: Float32Array;
      normals: Float32Array;
      colors: Float32Array;
      uvs: Float32Array;
      light: Float32Array;
      wind: Float32Array;
      leafNormal: Float32Array;
      flutter: Float32Array;
      tintable: Float32Array;
      indices: Uint16Array | Uint32Array;
    } | null,
    fluid: ChunkArrays | null = null,
    leaves: ChunkArrays | null = null,
  ): void {
    const key = `${cx},${cy},${cz}`;
    this.removeChunk(cx, cy, cz);

    const chunk = new Chunk(cx, cy, cz);
    chunk.voxels.set(voxels);
    for (let i = 0; i < chunk.voxels.length; i++) chunk.voxels[i] = normalizeBlockState(chunk.voxels[i]);
    if (skyLight) chunk.sky.set(skyLight);
    if (blockLight) {
      chunk.blockLight.set(blockLight);
      chunk.hasBlockLight = hasBlockLight ?? false;
    }
    this.chunks.set(key, chunk);
    this.scanChunkGlowrock(key, chunk);

    if (arrays) {
      const geometry = arraysToGeometry({
        positions: arrays.positions,
        normals: arrays.normals,
        colors: arrays.colors,
        uvs: arrays.uvs,
        light: arrays.light,
        wind: arrays.wind,
        leafNormal: arrays.leafNormal,
        flutter: arrays.flutter,
        tintable: arrays.tintable,
        indices: arrays.indices,
      });
      this.attachMesh(key, geometry);
    }
    if (leaves) {
      this.attachLeavesMesh(key, arraysToGeometry(leaves));
    }
    if (fluid) {
      const fluidGeometry = arraysToGeometry(fluid);
      this.attachFluidMesh(key, fluidGeometry);
    }
  }

  /** Синхронный ремешинг колонны после правки (свет и AO пересчитываются целиком) */
  remeshChunk(chunk: Chunk): void {
    const { cx, cz } = chunk;
    // Одна паддинг-колонна на всю колонну (cy=0 и cy=1) — свет считается корректно
    const edits = this.editsForBounds(
      cx * CHUNK_SIZE - 1, -10, cz * CHUNK_SIZE - 1,
      cx * CHUNK_SIZE + CHUNK_SIZE, 100, cz * CHUNK_SIZE + CHUNK_SIZE,
    );
    const volume = createPaddedVolume({
      fallback: this.fallback,
      edits,
      cx,
      cz,
    });

    // Перемешываем оба вертикальных слоя колонны, если загружены —
    // правка в cy=1 меняет свет/AO в cy=0 и наоборот
    for (const cy of [0, 1]) {
      const target = this.getChunk(cx, cy, cz);
      if (!target) continue;
      const crowns = this.crownsFor(cx, cz);
      const arrays = buildSliceArrays(volume, cy, this.atlasUv, crowns);
      const fluid = buildFluidArrays(volume, cy, this.atlasUv);
      const leaves = buildLeavesArrays(volume, cy, this.atlasUv, crowns);
      // Листовые пластины ОТКЛЮЧЕНЫ: по решению пользователя крона блочная,
      // как в Minecraft. Функция остаётся в мешере (addLeafPlates) — включить
      // обратно = одна строка, но по умолчанию её нет.
      if (leaves && LEAF_PLATES) addLeafPlates(leaves, volume, cy, this.atlasUv, crowns);
      this.detachMesh(target.key);
      this.detachMesh(target.key + '#fluid');
      this.detachMesh(target.key + '#leaves');
      if (arrays) {
        this.attachMesh(target.key, arraysToGeometry(arrays));
      }
      if (leaves) {
        this.attachLeavesMesh(target.key, arraysToGeometry(leaves));
      }
      if (fluid) {
        this.attachFluidMesh(target.key, arraysToGeometry(fluid));
      }
      // Обновляем воксели чанка на случай рассинхрона (мир мог меняться)
      target.voxels.set(volume.sliceVoxels(cy));
    }
  }

  // ---------- Фоновый мешинг правок (Б-7) ----------

  private ensureEditWorker(): Worker {
    if (this.editWorker) return this.editWorker;
    this.editWorker = new Worker(new URL('../worker/edit.worker.ts', import.meta.url), {
      type: 'module',
    });
    this.editWorker.onmessage = (e: MessageEvent<EditResponse>) => {
      const res = e.data;
      if (res?.type !== 'edited') return;
      const pending = this.editDirty.get(`${res.cx},${res.cz}`);
      // Пока воркер мешил, игрок мог успеть сломать ещё блок в этой же
      // колонне. Такой ответ устарел: результат отбрасываем, запрос уже
      // стоит в очереди заново (epoch растёт только у свежих правок).
      if (!pending || pending.seq !== res.seq) return;
      this.editReady.push({ res, at: performance.now() });
    };
    this.editWorker.onerror = (e) => {
      console.error('[World] edit.worker error:', e.message);
    };
    return this.editWorker;
  }

  /**
   * Прогреть edit-воркер заранее. Первая правка иначе включает ленивое
   * создание воркера и JIT-разогрев кода нарезки — замер показал лишние
   * несколько миллисекунд именно на первом ударе кирки.
   */
  warmEditWorker(): void {
    if (this.editWorkerEnabled) this.ensureEditWorker();
  }

  /** Поставить колонну в очередь на фоновую пересборку */
  private requestRemesh(cx: number, cz: number): void {
    const key = `${cx},${cz}`;
    const seq = ++this.editSeq;
    this.editDirty.set(key, { cx, cz, seq });
    const { req, transfer } = this.buildEditRequest(cx, cz, seq);
    // Передаём владение буферами: без transfer-list postMessage скопировал бы
    // ещё раз 192 KiB voxel+sky на правку (до 256 KiB, если есть block light).
    this.ensureEditWorker().postMessage(req, transfer);
  }

  /**
   * Снимок колонны для воркера: воксели + ДВА световых канала по срезам.
   *
   * Копируем (slice), а не передаём буферы чанка: чанк живёт дальше и меняется,
   * а передача владения вырвала бы данные из-под рейкаста. Один срез: 64 KiB
   * Uint16 voxel + 32 KiB sky; два вертикальных среза — 192 KiB (до 256 KiB
   * при ненулевой block light), поэтому её нулевой канал передаём общей заглушкой.
   */
  private buildEditRequest(
    cx: number,
    cz: number,
    seq: number,
  ): { req: EditRequest; transfer: ArrayBuffer[] } {
    const chunks: EditColumnSlice[] = [];
    const transfer: ArrayBuffer[] = [];
    for (const cy of [0, 1]) {
      const chunk = this.getChunk(cx, cy, cz);
      if (!chunk) continue;
      const voxels = chunk.voxels.slice();
      const sky = chunk.sky.slice();
      transfer.push(voxels.buffer as ArrayBuffer, sky.buffer as ArrayBuffer);
      // Блочный свет обычно нулевой: не копируем 32 КБ ради нулей, а отдаём
      // общий пустой буфер (он не в списке передачи и воркер его не меняет).
      let block: Uint8Array;
      if (chunk.hasBlockLight) {
        block = chunk.blockLight.slice();
        transfer.push(block.buffer as ArrayBuffer);
      } else {
        block = ZERO_SLICE;
      }
      chunks.push({ cy, voxels, sky, block });
    }
    return { req: { type: 'edit', cx, cz, seq, seed: this.seed, chunks }, transfer };
  }

  /**
   * Применить готовые меши с бюджетом по времени.
   *
   * Вызывать каждый кадр из игрового цикла. Бюджет нужен, чтобы «пачка»
   * ответов (например, игрок построил стену и пересобралось 5 колонн) не
   * съела кадр целиком: swap геометрии дешёвый, но не бесплатный.
   */
  flushEdits(budgetMs = 2): void {
    if (this.editReady.length === 0 && this.trash.length === 0) {
      // Ничего не делаем — не трогаем кадр вовсе
      if (this.trash.length > 0) this.scheduleTrashFlush();
      return;
    }
    const started = performance.now();
    while (this.editReady.length > 0) {
      const item = this.editReady.shift()!;
      this.applyEditColumn(item.res);
      if (performance.now() - started > budgetMs) break;
    }
    this.scheduleTrashFlush();
  }

  private applyEditColumn(res: EditResponse): void {
    const key = `${res.cx},${res.cz}`;
    const pending = this.editDirty.get(key);
    if (pending && pending.seq !== res.seq) return; // опоздал
    this.editDirty.delete(key);

    for (const chunk of res.chunks) {
      const target = this.getChunk(res.cx, chunk.cy, res.cz);
      if (!target) continue;
      const base = target.key;
      this.detachMeshDeferred(base);
      this.detachMeshDeferred(base + '#fluid');
      this.detachMeshDeferred(base + '#leaves');
      if (!chunk.empty) {
        this.attachMeshFast(base, chunk);
      }
      if (chunk.leaves) this.attachLeavesFast(base, chunk.leaves);
      if (chunk.fluid) this.attachFluidFast(base, chunk.fluid);
    }
    // Подлесок тоже зависит от поверхности: после правки пересаживаем его с
    // учётом нового рельефа (иначе куст висит над выкопанной ямой).
    this.floraRebuild?.(res.cx, res.cz);
  }

  /** Небесный свет в мировых координатах (для тестов и отладки) */
  skyAtWorld(x: number, y: number, z: number): number {
    const c = this.getChunk(
      Math.floor(x / CHUNK_SIZE),
      Math.floor(y / CHUNK_HEIGHT),
      Math.floor(z / CHUNK_SIZE),
    );
    if (!c) return 0;
    return c.sky[x - c.originX + CHUNK_SIZE * (z - c.originZ) + CHUNK_SIZE * CHUNK_SIZE * (y - c.originY)];
  }

  /** Высота поверхности в мировых координатах (по фактическим вокселям) */
  groundHeightAtWorld(x: number, z: number): number {
    for (let y = CHUNK_HEIGHT * 2 - 1; y >= 0; y--) {
      const id = this.getBlockWorld(x, y, z);
      if (blockIdOf(id) !== BlockId.Air) return y;
    }
    return 0;
  }

  /** Снять геометрию, но утилизировать её позже (в простое, не в кадре) */
  private detachMeshDeferred(key: string): void {
    const old = this.meshes.get(key);
    if (!old) return;
    this.group.remove(old);
    this.meshes.delete(key);
    this.trash.push(old.geometry);
  }

  /**
   * dispose() вызывает освобождение GL-объектов и может стоить миллисекунды
   * (а на некоторых драйверах — синхронной работы). В кадре его делать нельзя:
   * это второй источник «микро-фризов» рядом с GC. Копим и чистим в простое.
   */
  private trashScheduled = false;
  private scheduleTrashFlush(): void {
    if (this.trashScheduled || this.trash.length === 0) return;
    this.trashScheduled = true;
    const flush = () => {
      this.trashScheduled = false;
      for (const g of this.trash) g.dispose();
      this.trash.length = 0;
    };
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void })
      .requestIdleCallback;
    if (ric) ric(flush, { timeout: 500 });
    else setTimeout(flush, 120);
  }

  private attachMeshFast(key: string, chunk: EditColumnChunk): void {
    const geo = arraysToGeometry({
      positions: chunk.positions,
      normals: chunk.normals,
      colors: chunk.colors,
      uvs: chunk.uvs,
      light: chunk.light,
      wind: chunk.wind,
      leafNormal: chunk.leafNormal,
      flutter: chunk.flutter,
      tintable: chunk.tintable,
      indices: chunk.indices,
    });
    this.attachMesh(key, geo);
  }

  private attachLeavesFast(key: string, arrays: ChunkArrays): void {
    this.attachLeavesMesh(key, arraysToGeometry(arrays));
  }

  private attachFluidFast(key: string, arrays: ChunkArrays): void {
    this.attachFluidMesh(key, arraysToGeometry(arrays));
  }

  /**
   * Хук пересборки подлеска колонны после правки: ставит ChunkManager
   * (у него есть FloraLayer и текущий центр LOD).
   */
  floraRebuild: ((cx: number, cz: number) => void) | null = null;

  /**
   * Оптимистичная латка (мгновенное исчезновение блока).
   *
   * Когда игрок ломает блок, старая геометрия колонны ещё 1–3 кадра содержит
   * грань этого блока. Чтобы не выглядело «залипшим», просим пересобрать
   * колонну сразу (это делает setBlockWorld) — а на случай задержки скрываем
   * подсветку и трещину (это делает Game).
   *
   * Постановку блока показываем мгновенно другой дорогой: грань нового блока
   * видна, потому что старый меш не перекрывает место воздуха, а новый блок
   * встаёт «в дырку» уже в первом кадре после правки (см. Game.placeBlock —
   * там выставляется временный куб-предпросмотр до прихода геометрии).
   */
  private detachMesh(key: string): void {
    const old = this.meshes.get(key);
    if (old) {
      this.group.remove(old);
      old.geometry.dispose();
      this.meshes.delete(key);
    }
  }

  /**
   * Листва: свой материал (alphaTest + DoubleSide), свой порядок отрисовки.
   * renderOrder 1 — после непрозрачного мира (0), но до воды (2).
   */
  private attachLeavesMesh(key: string, geometry: THREE.BufferGeometry): void {
    const mesh = new THREE.Mesh(geometry, this.leavesMaterial);
    mesh.renderOrder = 1;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    this.meshes.set(key + '#leaves', mesh);
  }

  /** Затопленность колонки: для отсева деревьев в воде достаточно уровня моря */
  private waterLevelAt(x: number, z: number): number {
    void x;
    void z;
    return this.seaLevel;
  }

  /** Центры крон вокруг чанка — для объёмных нормалей листвы */
  private crownsFor(cx: number, cz: number): CrownInfo[] {
    const S = CHUNK_SIZE;
    const out: CrownInfo[] = [];
    forEachTree(
      cx * S, cz * S, cx * S + S, cz * S + S,
      this.seed,
      (x, z) => this.heightAt(x, z),
      this.seaLevel,
      (x, z) => this.waterLevelAt(x, z),
      (t) => {
        out.push({
          x: t.x, z: t.z,
          crownOffX: t.crownOffX, crownOffZ: t.crownOffZ,
          crownCenterY: t.crownCenterY, crownR: t.crownR,
          leaves: t.leaves,
        });
      },
    );
    return out;
  }

  private attachFluidMesh(key: string, geometry: THREE.BufferGeometry): void {
    const mesh = new THREE.Mesh(geometry, this.waterMaterial);
    mesh.renderOrder = 2; // после непрозрачного мира
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    this.meshes.set(key + '#fluid', mesh);
  }

  private attachMesh(key: string, geometry: THREE.BufferGeometry): void {
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    this.meshes.set(key, mesh);
  }

  removeChunk(cx: number, cy: number, cz: number): void {
    const key = `${cx},${cy},${cz}`;
    this.detachMesh(key);
    this.detachMesh(key + '#fluid');
    this.detachMesh(key + '#leaves');
    this.chunks.delete(key);
    if (this.emittersByChunk.delete(key)) this.emittersDirty = true;
  }

  /** Позиции Glowrock в загруженных чанках: плоский [x,y,z,...] */
  getGlowrockEmitters(): number[] {
    if (this.emittersDirty) {
      this.emittersFlat = [];
      for (const list of this.emittersByChunk.values()) {
        for (let i = 0; i < list.length; i++) this.emittersFlat.push(list[i]);
      }
      this.emittersDirty = false;
    }
    return this.emittersFlat;
  }

  private scanChunkGlowrock(key: string, chunk: Chunk): void {
    const list: number[] = [];
    const ox = chunk.originX, oy = chunk.originY, oz = chunk.originZ;
    for (let y = 0; y < CHUNK_HEIGHT; y++) {
      for (let z = 0; z < CHUNK_SIZE; z++) {
        for (let x = 0; x < CHUNK_SIZE; x++) {
          if (blockIdOf(chunk.voxels[Chunk.index(x, y, z)]) === BlockId.Glowrock) {
            list.push(ox + x, oy + y, oz + z);
          }
        }
      }
    }
    this.emittersByChunk.set(key, list);
    this.emittersDirty = true;
  }

  /** Ключи колонок вида "cx,cz" (для стриминга) */
  columnKeys(): string[] {
    const cols = new Set<string>();
    for (const key of this.chunks.keys()) {
      const [cx, , cz] = key.split(',');
      cols.add(`${cx},${cz}`);
    }
    return [...cols];
  }

  hasColumn(cx: number, cz: number): boolean {
    return this.getChunk(cx, 0, cz) !== undefined || this.getChunk(cx, 1, cz) !== undefined;
  }

  removeColumn(cx: number, cz: number): void {
    this.removeChunk(cx, 0, cz);
    this.removeChunk(cx, 1, cz);
  }

  /** Какие cy реально генерируем (см. constants.GENERATED_CY) */
  static generatedLayers(): readonly number[] {
    return GENERATED_CY;
  }

  static renderRadius(): number {
    return RENDER_RADIUS;
  }

  // ---------- Статистика / очистка ----------

  get stats(): { chunks: number; triangles: number; vertices: number } {
    let triangles = 0;
    let vertices = 0;
    for (const mesh of this.meshes.values()) {
      const geo = mesh.geometry;
      vertices += geo.getAttribute('position').count;
      const index = geo.getIndex();
      triangles += index ? index.count / 3 : geo.getAttribute('position').count / 3;
    }
    return { chunks: this.meshes.size, triangles, vertices };
  }

  dispose(): void {
    for (const mesh of this.meshes.values()) mesh.geometry.dispose();
    this.meshes.clear();
    this.chunks.clear();
    this.material.dispose();
    this.waterMaterial.dispose();
  }
}
