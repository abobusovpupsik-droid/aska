/**
 * Материал флоры.
 *
 * Почему не `MeshStandardMaterial` мира: у мира гибридный свет (ASKA) и
 * воксельный AO в вершинных цветах. У флоры нет ни вокселей, ни AO — а главное,
 * ей нужны три вещи, которых у мира нет:
 *
 *  1. Двусторонность. Скрещённые квады видно с любой стороны. Значит:
 *     side = DoubleSide, и в шейдере нормаль разворачивается по
 *     `gl_FrontFacing` — иначе изнанка получает N·L < 0 и становится
 *     чёрным треугольником. Это не косметика, а условие корректности.
 *  2. Мягкая нормаль. Нормаль листа принудительно поднята вверх: лист ловит
 *     свет как горизонтальная поверхность, а не как повёрнутая плоскость.
 *     Прямая нормаль квада даёт «наждачку» — одна грань кустика вспыхивает,
 *     другая проваливается в тень.
 *  3. Отсутствие теней на себя. Травинка не отбрасывает тень на соседнюю
 *     травинку в 5 см — это физически шум. Тени от флоры выключены, но она
 *     принимает тень от деревьев (uShadowMap) — так подлесок в тени кроны
 *     законно темнее.
 *
 * Свет переиспользуется из тех же uniform'ов, что у мира (LightingConfig),
 * поэтому смена времени суток двигает и флору без отдельной синхронизации.
 */

import * as THREE from 'three';
import { PREETHAM_GLSL } from '../engine/preetham.glsl';
import { HOSEK_GLSL } from '../engine/hosekWilkie.glsl';
import type { LightingUniforms } from '../engine/lighting';
import { biomeTintGlsl, normalizeBiomeSeed } from '../world/biomes';

export interface FloraMaterialOptions {
  lighting: LightingUniforms;
  /** Жёсткость нормали: 0 — строго вверх, 1 — как у плоскости */
  normalSoftness?: number;
}

/**
 * Ветряная анимация: трава и цветы качаются. Смещение — по времени и мировой
 * позиции, поэтому соседние кустики качаются не синхронно (иначе поле
 * дёргается одним куском). Амплитуда растёт с высотой вершины: основание
 * прибито к земле, кончик ходит.
 */
const WIND_GLSL = /* glsl */ `
float floraWind(vec3 wp, out vec3 axis) {
  float t = uTime * 1.35;
  // две несоизмеримые волны: поле «дышит», но не пульсирует
  float a = sin(wp.x * 0.28 + wp.z * 0.19 + t) * 0.62
          + sin(wp.x * 0.11 - wp.z * 0.34 + t * 0.71) * 0.38;
  axis = vec3(0.82, 0.0, 0.57);
  return a;
}
`;

export function createFloraMaterial(options: FloraMaterialOptions & { biomeSeed?: number; seaLevel?: number }): THREE.ShaderMaterial {
  const L = options.lighting;
  const softness = options.normalSoftness ?? 1.0;
  const biomeSeed = options.biomeSeed ?? 1337;
  const seaLevel = options.seaLevel ?? 14;

  const material = new THREE.ShaderMaterial({
    uniforms: {
      ...L,
      uAtlas: { value: null },
      uNormalSoftness: { value: softness },
      uFloraMode: { value: 2 }, // 0 — плоский цвет, 1 — альбедо, 2 — полный свет
      uTime: { value: 0 },
      uBiomeSeed: { value: normalizeBiomeSeed(biomeSeed) },
      uSeaLevel: { value: seaLevel },
    },
    vertexShader: /* glsl */ `
      attribute vec2 aLight;
      attribute float aKind;
      attribute float aTint;
      attribute vec4 aUvRect;

      varying vec2 vLight;
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
      varying vec2 vUv;
      varying float vKind;
      varying float vTint;
      varying float vHeightUp;   // 0 у земли, 1 у кончика
      varying float vFacing;

      uniform float uTime;
      uniform float uNormalSoftness;
      uniform float uBiomeSeed;
      uniform float uSeaLevel;

      ${WIND_GLSL}

      void main() {
        vec3 pos = position;
        // высота вершины в кустике (0..1) — база прибита к земле
        vHeightUp = clamp(position.y, 0.0, 1.0);

        // мировое положение ДО качания: нужно, чтобы качание считалось
        // от корня, а не от вершины (иначе кустик «едет»)
        vec4 worldBase = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec3 axis;
        float sway = floraWind(worldBase.xyz, axis);
        // ветер валит траву по горизонтали, кончик сильнее основания
        float amp = 0.10 * vHeightUp * vHeightUp;
        pos.x += axis.x * sway * amp;
        pos.z += axis.z * sway * amp;
        // и чуть проседает по высоте — иначе кажется, что травинки растягиваются
        pos.y -= abs(sway) * amp * 0.35;

        vec4 world = instanceMatrix * vec4(pos, 1.0);
        world = modelMatrix * world;
        vWorldPos = world.xyz;
        // UV в атлас флоры: базовый квад 0..1 растягивается на прямоугольник
        // конкретного вида. Инстансный атрибут, потому что в одном InstancedMesh
        // лежат все виды сразу — общий material, разные тайлы.
        vUv = aUvRect.xy + uv * (aUvRect.zw - aUvRect.xy);
        vKind = aKind;
        vTint = aTint;
        vLight = aLight;

        // Мягкая нормаль: подмешиваем к «вверх» нормаль квада, но не полностью.
        vec3 nQuad = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        vec3 nUp = vec3(0.0, 1.0, 0.0);
        vNormalW = normalize(mix(nUp, nQuad, uNormalSoftness * 0.35));

        // gl_FrontFacing один в фрагментном шейдере, но направление «куда
        // смотрит камера» проще посчитать здесь и передать.
        vec3 toCam = cameraPosition - world.xyz;
        vFacing = dot(nQuad, toCam) >= 0.0 ? 1.0 : -1.0;

        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;

      uniform sampler2D uAtlas;
      uniform float uFloraMode;
      uniform float uTime;
      uniform float uBiomeSeed;
      uniform float uSeaLevel;

      varying vec2 vLight;
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
      varying vec2 vUv;
      varying float vKind;
      varying float vTint;
      varying float vHeightUp;
      varying float vFacing;

      uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uSunIntensity;
      uniform vec3 uMoonDir; uniform vec3 uMoonColor; uniform float uMoonIntensity;
      uniform float uDayFactor; uniform float uNightFactor;
      uniform sampler2D uShadowMap0; uniform sampler2D uShadowMap1;
      uniform mat4 uShadowMatrix0; uniform mat4 uShadowMatrix1;
      uniform vec2 uShadowMapSize0; uniform vec2 uShadowMapSize1;
      uniform float uShadowSplit; uniform float uShadowsEnabled;
      uniform vec3 uSkyAmbient; uniform vec3 uGroundAmbient;
      uniform float uNormalBias; uniform float uShadowMaxDistance;
      uniform float uTurbidity; uniform float uSkyBrightness;
      uniform float uFogBeta; uniform float uFogBaseY;
      uniform float uFogHeight; uniform float uFogMin;
      uniform vec3 uNightFog; uniform vec3 uCaveFogColor;

      ${PREETHAM_GLSL}
      ${HOSEK_GLSL}
      ${biomeTintGlsl()}

      float floraIgn(vec2 p) {
        return fract(52.9829189 * fract(0.06711056 * p.x + 0.00583715 * p.y));
      }
      float floraUnpackDepth(vec4 v) {
        return dot(v, vec4(255.0/256.0, 255.0/256.0/256.0, 255.0/256.0/65536.0, 255.0/256.0/16777216.0));
      }
      float floraShadow(sampler2D sm, mat4 mtx, vec2 size, vec3 wp, vec3 n, float bias, vec2 fc) {
        vec3 pos = wp + n * uNormalBias;
        vec4 sc = mtx * vec4(pos, 1.0);
        sc.xyz /= sc.w;
        if (sc.x < 0.004 || sc.x > 0.996 || sc.y < 0.004 || sc.y > 0.996 || sc.z <= 0.0 || sc.z >= 1.0) return 1.0;
        vec2 texel = 1.0 / size;
        float ang = floraIgn(fc) * 6.2831853;
        mat2 rot = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
        float sum = 0.0;
        for (int y = -1; y <= 1; y++) {
          for (int x = -1; x <= 1; x++) {
            vec2 off = rot * (vec2(float(x), float(y)) * texel);
            float d = floraUnpackDepth(texture2D(sm, sc.xy + off));
            sum += step(sc.z - bias, d);
          }
        }
        return sum / 9.0;
      }

      void main() {
        vec4 tex = texture2D(uAtlas, vUv);

        // Маска формы. Тайл флоры — не квадрат с картинкой, а спрайт: у цветка
        // лепестки не заполняют квад, у травы между травинками пусто. Без
        // discard эти пиксели дают либо чёрные силуэты (alpha=0 → rgb=0),
        // либо, если их добивает туман, — белые прямоугольники поверх земли.
        // Порог 0.5 работает как alphaTest: пиксель либо лист, либо ничего,
        // поэтому прозрачность не нужна, сортировки нет и lighting честный.
        if (tex.a < 0.5) discard;

        // ---- альбедо ----
        vec3 albedo = tex.rgb;

        // Биомный tint: тот же askaBiomeTint, что и у мировых блоков.
        // Рассчитывается по мировой позиции вершины — так цвет травы/листвы
        // плавно меняется по климату, без резких границ.
        vec3 biomeTint = askaBiomeTint(vWorldPos, uBiomeSeed, uSeaLevel);
        albedo *= biomeTint;
        vec2 regional = askaRegionalWeights(vWorldPos, uBiomeSeed, uSeaLevel);
        vec3 spectrum = askaRainbowSpectrum(vWorldPos.xz, uTime);
        albedo = mix(albedo, albedo * spectrum, regional.y * 0.86);

        // Слабый случайный оттенок на экземпляр — ±0.05, а не основной цвет.
        // Это убирает «одинаковый газон» без нарушения биомного цвета.
        albedo *= 1.0 + vTint * 0.05;

        // у основания темнее — самозатенение внутри пучка (дешевле AO)
        albedo *= mix(0.72, 1.0, smoothstep(0.0, 0.55, vHeightUp));

        if (uFloraMode < 0.5) {
          gl_FragColor = vec4(albedo, 1.0);
          return;
        }
        if (uFloraMode > 2.5 && uFloraMode < 3.5) {
          // 3 — UV как цвет (R=u, G=v): читается прямо с картинки
          gl_FragColor = vec4(vUv, 0.0, 1.0);
          return;
        }
        if (uFloraMode > 3.5) {
          // 4 — сплошная маджента: проверка «это точно флора?»
          gl_FragColor = vec4(1.0, 0.0, 1.0, 1.0);
          return;
        }

        // ---- нормаль ----
        // Разворот по лицу: изнанка квада не должна получать N·L < 0.
        // vFacing посчитан в вершинном шейдере из положения камеры.
        vec3 n = normalize(vNormalW + vec3(0.0, 1e-5, 0.0)) * vFacing;

        float skyVis = clamp(vLight.x * 1.18, 0.0, 1.0);

        // ---- прямой свет ----
        float ndlSun = max(dot(n, uSunDir), 0.0);
        // листва просвечивает: обратная сторона не чёрная, а тёмно-зелёная
        float transmit = max(-dot(n, uSunDir), 0.0) * 0.35;
        vec3 sun = uSunColor * uSunIntensity * (ndlSun + transmit);
        float ndlMoon = max(dot(n, uMoonDir), 0.0);
        vec3 moon = uMoonColor * uMoonIntensity * (ndlMoon + transmit * 0.3);

        // ---- тень от деревьев (флора тень НЕ отбрасывает, только принимает) ----
        float shadow = 1.0;
        if (uShadowsEnabled > 0.5) {
          float viewDist = distance(cameraPosition, vWorldPos);
          float s0 = floraShadow(uShadowMap0, uShadowMatrix0, uShadowMapSize0, vWorldPos, n, 0.0018, gl_FragCoord.xy);
          float s1 = floraShadow(uShadowMap1, uShadowMatrix1, uShadowMapSize1, vWorldPos, n, 0.0026, gl_FragCoord.xy);
          shadow = mix(s0, s1, smoothstep(uShadowSplit - 6.0, uShadowSplit + 6.0, viewDist));
          float fade = 1.0 - smoothstep(uShadowMaxDistance * 0.55, uShadowMaxDistance, viewDist);
          shadow = mix(1.0, shadow, fade);
        }
        sun *= mix(0.07, 1.0, skyVis) * shadow;

        // ---- непрямой свет: небо сверху, отражение от земли снизу ----
        // Доля 0.62, а не 0.34: у отражённого света нет «жёсткой тени», и трава
        // в кроне не должна проваливаться в чёрное. Сверху добавляем треть
        // небесной румбы независимо от нормали — это свет, пришедший сбоку.
        float up = clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 ambient = (mix(uGroundAmbient, uSkyAmbient, up) + uSkyAmbient * 0.3)
                     * mix(0.78, 1.0, skyVis);

        vec3 color = albedo * (sun + moon + ambient);

        // ---- мягкий «просвет» на кончиках: лист на солнце светится ----
        // ВАЖНО: основание pow() обязано быть >= 0. 1.0 - abs(dot(...)) из-за
        // погрешности float уходит в -1e-7, pow(отрицательное, 2.5) = NaN,
        // NaN утекает в HDR-буфер, отравляет историю TRAA и авто-экспозицию —
        // и весь кадр превращается в чёрно-белую кашу. Одного такого пикселя
        // достаточно: экспозиция видит NaN как «бесконечно ярко» и жмёт всё вниз.
        float fres = max(0.0, 1.0 - abs(dot(normalize(cameraPosition - vWorldPos), n)));
        float rim = pow(fres, 2.5);
        color += albedo * sun * rim * 0.18;

        // ---- туман (тот же, что у мира) ----
        vec3 toFrag = vWorldPos - cameraPosition;
        float dist = length(toFrag);
        vec3 viewDir = toFrag / max(dist, 1e-4);
        float sunward = pow(max(dot(viewDir, uSunDir), 0.0), 8.0);
        float lowSun = 1.0 - smoothstep(0.04, 0.42, uSunDir.y);
        vec3 hazeTint = mix(vec3(0.80, 0.88, 1.16), vec3(1.28, 0.66, 0.24), clamp(sunward * lowSun, 0.0, 1.0) * 0.85);
        vec3 dayAir = askaSky(viewDir, uSunDir, uTurbidity, uSkyBrightness) * hazeTint;
        dayAir *= mix(0.25, 1.0, smoothstep(-0.5, 0.05, viewDir.y));
        vec3 air = mix(uNightFog, dayAir, uDayFactor);
        air = mix(uCaveFogColor, air, smoothstep(0.02, 0.38, skyVis));
        float heightFactor = clamp(exp(-(vWorldPos.y - uFogBaseY) / uFogHeight), uFogMin, 1.0);
        float transmitFog = exp(-uFogBeta * dist * heightFactor);
        vec3 airF = air * mix(0.25, 1.0, heightFactor);
        color = color * transmitFog + airF * (1.0 - transmitFog);

        gl_FragColor = vec4(color, 1.0);
      }
    `,
    side: THREE.DoubleSide,
    transparent: false,
    /**
     * ГЛУБИНУ ФЛОРА ПИШЕТ. Раньше здесь стояло depthWrite: false — и это был
     * обход бага, а не оптимизация. Симптом обхода: сквозь листву и траву
     * видны объекты позади (ствол, другой куст, вода, небо) — потому что
     * фрагменты флоры не занимали z-буфер и всё, что рисовалось позже,
     * ложилось ПОВЕРХ неё независимо от расстояния.
     *
     * Настоящая причина, по которой глубину когда-то отключили: SSGI
     * восстанавливает геометрию из буфера глубины служебного прохода
     * (VelocityDepthNormal), а у инстансных квадов флоры там нет согласованных
     * нормалей — GI получал глубину без нормалей и выдавал мусор.
     *
     * Правильное лечение — не отключать глубину, а ИСКЛЮЧИТЬ флору из
     * служебных проходов (SSGI MRT и velocity/normal). Это делает Game
     * (patchServicePass): флора просто не участвует в служебных перерисовках,
     * а в основном проходе пишет глубину как обычная геометрия. Так SSGI снова
     * видит плоскость грунта (как и раньше), а листва больше не просвечивает.
     *
     * alphaTest в шейдере уже есть (`if (tex.a < 0.5) discard`), поэтому
     * запись глубины безопасна: прозрачные пиксели до записи не доходят.
     */
    depthWrite: true,
  });

  return material;
}
