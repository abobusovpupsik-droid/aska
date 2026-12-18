/**
 * WaterSurface — живое зеркало воды поверх воксельного заполнения.
 * Сетка-квад (size+1)² вершин, следует за WaterDynamics.
 * Вершины поднимаются на η(x,z), в фрагменте: Френель → цвет неба,
 * блик солнца (Blinn), пена по градиенту η, высотный туман (как у мира).
 * Клетки без воды отбрасываются (alpha = 0 → discard).
 */
import * as THREE from 'three';
import type { WaterDynamics } from './WaterDynamics';
import { normalizeBiomeSeed, rainbowBiomeGlsl } from '../world/biomes';

const RAINBOW_WATER_BLEND = 0.78;
const RAINBOW_WATER_TINT_GLSL = /* glsl */ `
  float rainbowWeight = askaRainbowWeight(vWorldPos.xz, uBiomeSeed);
  if (rainbowWeight > 0.0) {
    vec3 spectrum = askaRainbowSpectrum(vWorldPos.xz, uTime);
    vec3 rainbowCol = col * (vec3(0.46) + spectrum * 1.15) + spectrum * 0.06;
    col = mix(col, rainbowCol, rainbowWeight * ${RAINBOW_WATER_BLEND.toFixed(2)});
  }
`;

/** Validate the water tint is an exact no-op at mask zero and touches color only. */
export function validateRainbowWaterColorPath(): string {
  const snippet = RAINBOW_WATER_TINT_GLSL;
  if (!snippet.includes('if (rainbowWeight > 0.0)')) throw new Error('Rainbow water must branch around the tint at weight=0');
  if (!snippet.includes('col = mix(col, rainbowCol, rainbowWeight * 0.78)')) throw new Error('Rainbow water blend constant/path changed');
  if (/alpha|vWet|vDepth|gl_FragDepth|uRefract|uSsr|fresnel/i.test(snippet)) throw new Error('Rainbow water tint must not affect alpha/depth/reflection/refraction');
  const start = FRAG.indexOf(snippet);
  const alpha = FRAG.indexOf('float alpha = 1.0;', start + snippet.length);
  if (start < 0 || alpha < start) throw new Error('Rainbow water tint must be applied before unchanged alpha output');
  return snippet;
}

const VERT = /* glsl */ `
// Нестандартные атрибуты в WebGL1 ОБЯЗАНЫ иметь значение по умолчанию:
// их читает и живое зеркало (своя сетка), и воксельные меши чанков.
// Без дефолта aWet = 0 → discard всего меша, то есть старой воды вообще
// не видно, и на её месте зияют дыры в пруду (баг 2026-12-11).
attribute float aWet;
attribute float aGradX;
attribute float aGradZ;
attribute float aDepth;
attribute float aEta;
varying float vWet;
varying float vGradX;
varying float vGradZ;
varying float vDepth;
varying float vEta;
varying vec3 vWorldPos;
// 1 — своя сетка зеркала (атрибуты есть), 0 — меш чанка (атрибутов нет,
// поэтому каналы читаются как 0 и перекрываются дефолтами)
uniform float uHasSurfaceAttrs;
// ShaderMaterial НЕ делит объявления между стадиями: те же юниформы, что во
// фрагментном шейдере, обязаны быть объявлены и здесь, иначе программа не
// компилируется и материал молча не рисуется (пруд выглядит пустым).
uniform float uTime;
uniform float uWaveAmp;
void main() {
  float own = uHasSurfaceAttrs;
  vWet = own > 0.5 ? aWet : 1.0;
  vGradX = own > 0.5 ? aGradX : 0.0;
  vGradZ = own > 0.5 ? aGradZ : 0.0;
  vDepth = own > 0.5 ? aDepth : 0.0;
  vEta = own > 0.5 ? aEta : 0.0;

  vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;

  // ВЕРХНИЕ ГРАНИ ВОКСЕЛЬНОЙ ВОДЫ ЖИВУТ.
  // Раньше пруд рисовали две разные поверхности: плоские верхние грани кубов
  // и волновое «живое зеркало» — отсюда и «две воды», и неподвижная
  // поверхность. Здесь верхняя грань получает ту же волну, что и шейдерное
  // зеркало, только дешёвой аналитикой (вершинная выборка текстуры высот в
  // headless-сборке не компилируется — сэмплер в вершинном шейдере требует
  // отдельного лимита юнитов).
  if (own < 0.5 && normal.y > 0.5) {
    float w1 = sin(wp.x * 0.62 + uTime * 1.15) * cos(wp.z * 0.53 + uTime * 0.83);
    float w2 = sin((wp.x + wp.z) * 1.15 - uTime * 1.7) * 0.35;
    wp.y += (w1 * 0.9 + w2 * 0.5) * uWaveAmp;
    vGradX = -cos(wp.x * 0.62 + uTime * 1.15) * 0.62 * cos(wp.z * 0.53 + uTime * 0.83) * 0.9 * uWaveAmp
             - cos((wp.x + wp.z) * 1.15 - uTime * 1.7) * 1.15 * 0.175 * uWaveAmp;
    vGradZ = sin(wp.x * 0.62 + uTime * 1.15) * 0.53 * sin(wp.z * 0.53 + uTime * 0.83) * 0.9 * uWaveAmp
             - cos((wp.x + wp.z) * 1.15 - uTime * 1.7) * 1.15 * 0.175 * uWaveAmp;
    vEta = wp.y - (modelMatrix * vec4(position, 1.0)).y;
  }

  vWorldPos = wp;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(wp, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform vec3 uSkyColor;
uniform float uNightFactor;
uniform float uTime;
uniform float uFogBeta;
uniform float uFogBaseY;
uniform float uFogHeight;
uniform float uFogMin;
uniform vec3 uNightFog;
uniform sampler2D uRefractMap;
uniform sampler2D uRefractDepth;
uniform float uRefractEnabled;
uniform samplerCube uEnvMap;
// Матрицы камеры для экранной трассировки отражений (SSR).
// ShaderMaterial их не даёт автоматически — это не встроенные uniform'ы.
uniform mat4 uProjMatrix;
uniform mat4 uViewMatrix;
uniform float uEnvEnabled;
uniform float uFoamAmount;
uniform vec2  uImpulseCenter;
uniform float uImpulseAge;
uniform float uImpulseStrength;
uniform float uCausticStrength;
// Отладка: 0 — без ряби/искр, 1 — как есть (для поиска шума в кадре)
uniform float uRippleAmount;
// Отладка/качество: 0 — без экранных отражений (только небо из куба)
uniform float uSsrEnabled;
// Высоты SWE, переданные в шейдер ТЕКСТУРОЙ (R32F). Нужны, чтобы воксельные
// верхние грани воды двигались ровно как живое зеркало: раньше пруд рисовали
// две разные поверхности — плоские воксельные грани и волновое зеркало, из-за
// чего вода выглядела «двумя водами».
// Амплитуда волны верхних граней воксельной воды (м)
uniform float uWaveAmp;
// Опорная интенсивность солнца в полдень: нужна, чтобы понять «сколько сейчас света»
uniform float uDaySunIntensity;
uniform float uDaySunLum;
uniform vec2 uScreenSize;
uniform float uRefractScale;
uniform float uRefractStrength;
uniform float uNear;
uniform float uFar;
uniform float uDebugMode;
uniform float uBiomeSeed;
varying float vWet;
varying float vGradX;
varying float vGradZ;
varying float vDepth;
varying float vEta;
varying vec3 vWorldPos;

const float PI = 3.14159265359;

// Seeded, low-frequency Rainbow mask and slowly drifting spectrum. This helper
// is shared with the biome tint field; the water path only changes color.
${rainbowBiomeGlsl()}

// ---------- Мелкая рябь: длинный свелл (синусы) + микрошум (value-noise, 2 октавы) ----------
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i), b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
// Крупная зыбь — её видно и вблизи, и на скользящем взгляде.
// Три несогласованных направления: картинка не читается «сеткой».
vec2 rippleSwell(vec2 p, float t) {
  vec2 g = vec2(0.0);
  const vec2 dS1 = normalize(vec2(0.72, 0.69));
  const vec2 dS2 = normalize(vec2(-0.84, 0.54));
  const vec2 dS3 = normalize(vec2(0.15, -0.99));
  float kS1 = 6.28318 / 2.3, kS2 = 6.28318 / 3.4, kS3 = 6.28318 / 4.6;
  g += dS1 * (0.070 * kS1 * cos(dot(dS1, p) * kS1 + t * 1.15));
  g += dS2 * (0.050 * kS2 * cos(dot(dS2, p) * kS2 + t * 0.90));
  g += dS3 * (0.038 * kS3 * cos(dot(dS3, p) * kS3 - t * 0.72));
  return g;
}

// Микрорядбь — только для ближней зоны: на скользящем взгляде она сжимается
// до субпикселя и превращается в «соль с перцем», поэтому её гасят снаружи.
vec2 rippleMicro(vec2 p, float t) {
  const float e = 0.09;
  vec2 o1 = vec2(t * 0.055, t * 0.038);
  vec2 uv1 = p * 0.42 + o1;
  float h1 = vnoise(uv1);
  return vec2(vnoise(uv1 + vec2(e, 0.0)) - h1, vnoise(uv1 + vec2(0.0, e)) - h1) / e * 0.095;
}

// ---------- GGX (Cook-Torrance), изотропный ----------
float ggxD(float ndh, float rough) {
  float a = rough * rough;
  float a2 = a * a;
  float d = (ndh * ndh) * (a2 - 1.0) + 1.0;
  return a2 / max(PI * d * d, 1e-5);
}
float smithG1(float ndv, float rough) {
  float a = rough * rough;
  float k = a * 0.5; // Schlick-GGX для прямого света
  return ndv / (ndv * (1.0 - k) + k);
}
float fresnelSchlick(float ndv, float f0) {
  return f0 + (1.0 - f0) * pow(1.0 - ndv, 5.0);
}
// Сырая оконная глубина → линейное расстояние вдоль взгляда.
// WebGL/three.js: z' = f/(f-n) − fn/((f-n)·d)  ⇒  d = (fn/(f-n)) / (f/(f-n) − z').
// (near→0, far→1, монотонно; проверено численно: d=n→0, d=f→1)
float eyeDist(float d, float nearP, float farP) {
  float A = farP / (farP - nearP);
  float B = (nearP * farP) / (farP - nearP);
  return B / (A - d);
}

void main() {
  if (vWet < 0.5) discard;
  float gAbs = length(vec2(vGradX, vGradZ));
  float debugMode = uDebugMode;
  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  float dist = length(vWorldPos - cameraPosition);

  // ---------- Нормаль: SWE-градиент + рябь (LOD-fade по дистанции) ----------
  float rippleFade = 1.0 - smoothstep(40.0, 110.0, dist);
  // Крупная зыбь живёт всегда: именно она даёт движение поверхности и
  // широкую солнечную дорожку. Микрорядбь — только вблизи (под малым углом
  // мелкие волны не разрешаются в пиксели и дают шум).
  float grazeR = smoothstep(0.02, 0.35, clamp(viewDir.y, 0.0, 1.0));
  vec2 swell = rippleSwell(vWorldPos.xz, uTime);
  vec2 micro = rippleMicro(vWorldPos.xz, uTime) * mix(0.10, 1.0, grazeR);
  vec2 ripple = (swell + micro) * rippleFade * uRippleAmount;
  // SWE-грани (1 м сетка) на дистанции дают регулярные блики — глушим их вдаль,
  // рябь остаётся и продолжает «рвать» зеркало
  float facetFade = 1.0 - smoothstep(10.0, 38.0, dist) * 0.94;
  vec3 n = normalize(vec3(-vGradX * 8.5 * facetFade - ripple.x, 1.0, -vGradZ * 8.5 * facetFade - ripple.y));

  float ndv = clamp(dot(n, viewDir), 0.0, 1.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  fresnel = mix(0.06, 1.0, fresnel); // не даём полностью "сухой" воде даже в лоб

  // ---------- Бир-Ламберт: поглощение по столбу воды ----------
  // Глубина per-pixel из препасса (линейное расстояние по взгляду), иначе — из aDepth (усреднение по клетке → полосы)
  float depth = clamp(vDepth, 0.0, 30.0);
  float fragDist = eyeDist(gl_FragCoord.z, uNear, uFar);
  float sceneDepthRaw = 1.0;
  vec2 refrUv = gl_FragCoord.xy / uScreenSize;
  if (uRefractEnabled > 0.5) {
    vec2 ruv = clamp(refrUv + n.xz * (uRefractScale / (1.0 + dist * 0.06)), vec2(0.001), vec2(0.999));
    // Глубину тоже берём пятью тапами: одиночная выборка половинного буфера
    // ловит разные треугольники дна на соседних пикселях, и толща «звенит» —
    // это и были тёмные крапины на светлой воде.
    vec2 dtx = 1.3 / uScreenSize;
    sceneDepthRaw = texture2D(uRefractDepth, ruv).x;
    float dAcc = eyeDist(sceneDepthRaw, uNear, uFar) * 0.36;
    dAcc += eyeDist(texture2D(uRefractDepth, ruv + vec2(dtx.x, 0.0)).x, uNear, uFar) * 0.16;
    dAcc += eyeDist(texture2D(uRefractDepth, ruv - vec2(dtx.x, 0.0)).x, uNear, uFar) * 0.16;
    dAcc += eyeDist(texture2D(uRefractDepth, ruv + vec2(0.0, dtx.y)).x, uNear, uFar) * 0.16;
    dAcc += eyeDist(texture2D(uRefractDepth, ruv - vec2(0.0, dtx.y)).x, uNear, uFar) * 0.16;
    float depthPre = clamp(dAcc - fragDist, 0.0, 30.0);
    // ДАЛЬНИЙ ПЛАН — ГЛАДКАЯ ГЛУБИНА. Препасс глубины половинного разрешения,
    // и на дальних планах треугольник дна занимает 1–2 пикселя: соседние
    // пиксели читают разные треугольники, и толща «звенит» точечной рябью по
    // всей воде. Вблизи (где видно дно) оставляем точную попиксельную глубину,
    // вдали — глубину водяного столба из атрибута: она ровная и почти такая же.
    float depthCol = max(vDepth, 0.05);
    float wPre = 1.0 - smoothstep(9.0, 22.0, dist);
    depth = mix(depthCol, depthPre, wPre);
  } else {
    // БЕЗ ПРЕПАССА (низкий пресет) глубина берётся только из атрибута, а у
    // воксельных граней воды его нет — там ноль. С нулевой глубиной
    // поглощения нет вовсе: сквозь воду виден песок дна, и пруд читается
    // «молоком» (на снимке — белёсые пятна вместо воды). Даём физически
    // разумный минимум: воксельная вода в этой игре не бывает тоньше
    // полублока, иначе это уже лужа на поверхности, а не водоём.
    depth = max(depth, 0.7);
  }
  // ДОЛЯ ДНЕВНОГО СВЕТА. Вода не эмиттер: всё, что она показывает — отражение
  // и рассеяние приходящего света. Ночью солнца нет, поэтому каустика, дно и
  // рассеяние обязаны гаснуть вместе с ним, иначе пруд светится сам (баг:
  // ночью вода была бирюзовой при чёрной суше).
  // ВАЖНО: доля считается и по СИЛЕ, и по ЦВЕТУ солнца. Низкое солнце почти
  // так же «ярко» по интенсивности, но даёт втрое меньше света (красный
  // канал уходит в тепло, зелёный с синим гаснут) — по одной интенсивности
  // вода на закате считала себя дневной и оставалась бирюзовой.
  float sunLum = dot(uSunColor, vec3(0.2126, 0.7152, 0.0722));
  float dayLitW = clamp(
    (uSunIntensity / max(1e-4, uDaySunIntensity)) * (sunLum / max(1e-4, uDaySunLum)),
    0.0, 1.0);
  // Мягкая кривая: даже в сумерки вода остаётся живой, но не светится.
  dayLitW = pow(dayLitW, 0.75);

  // σ поглощения (R >> G > B): красное глохнет первым — остаётся бирюза/тил
  // σ поглощения усилено: у мелкого лесного пруда вода зелёно-тёмная, а не
  // светло-бирюзовая. Прежние значения давали в толще 2 м почти полную
  // прозрачность, и дальний план читался «молоком» из отражённого неба.
  // σ подобраны под ВОКСЕЛЬНЫЙ пруд глубиной 1–3 блока: раньше суммарное
  // пропускание давало почти полную прозрачность, и вода читалась «стеклом
  // над песчаной плиткой» — белые соты каустики сквозь голубую плёнку.
  // Красный глохнет быстрее всех, зелёный/синий держатся → тил, а не бирюза.
  vec3 sigma = vec3(1.45, 0.85, 0.70);
  vec3 transmittance = exp(-sigma * depth);
  // In-scatter (рассеянный свет внутри толщи) — мелкий бирюзовый → глубокий тил
  // Рассеяние приглушено: прежние значения давали в толще 4 м почти
  // самосветящуюся бирюзу, которая и читалась «молоком».
  vec3 inscatterShallow = vec3(0.022, 0.115, 0.150);
  vec3 inscatterDeep = vec3(0.004, 0.038, 0.085);
  float depthMix = 1.0 - exp(-depth * 0.52);
  vec3 inscatter = mix(inscatterShallow, inscatterDeep, depthMix);
  // НОЧЬ: рассеяние внутри толщи — это ОТРАЖЁННЫЙ свет, его не может быть
  // больше, чем приходит от неба и солнца. Пока dayLitW≈1 — как было, ночью
  // остаётся лишь холодная лунная примесь.
  inscatter *= mix(0.045, 1.0, dayLitW);
  // ЦВЕТ РАССЕЯНИЯ ЗАВИСИТ ОТ ЦВЕТА СВЕТА. Свет внутри толщи — это тот же
  // солнечный свет, только прошедший воду, поэтому на закате он обязан
  // краснеть вместе с солнцем. Раньше бирюза была константой, и в закатном
  // кадре пруд светился дневным цианом при оранжевом небе и чёрной траве.
  // Тинт включается только когда солнце реально ушло от белого (warm → 0 в
  // полдень), чтобы не портить основной дневной цвет воды.
  {
    vec3 lumW = vec3(0.2126, 0.7152, 0.0722);
    vec3 sunTint = uSunColor / max(1e-4, dot(uSunColor, lumW));
    float warm = clamp((1.0 - sunTint.g) * 2.5, 0.0, 1.0);
    inscatter *= mix(vec3(1.0), sunTint, warm * 0.6);
  }
  inscatter += vec3(0.008, 0.016, 0.028) * (1.0 - dayLitW) * uSkyColor;
  // ---------- ДНО (Б-3.3f): каустика + подводный тинт ----------
  // Каустика — это сфокусированный свет: узкие светлые нити на дне.
  // Физически это каустика волновой поверхности, и её характерный признак —
  // СЕТКА. Две взаимно-перпендикулярные «линзы» дают именно её, в отличие от
  // шума, который даёт облака на песке.
  // Читаем реальную глубину сцены: каустика живёт только на дне.
  float bottomDepth = 30.0;
  if (uRefractEnabled > 0.5) {
    bottomDepth = depth; // та же глубина, что уже смешана по дистанции
  }
  // ЧАСТОТА СНИЖЕНА. При масштабе 1.35×2.7 длина волны узора ≈ 1.7 м: на
  // воде, которую смотрят почти по касательной, это 2–3 пикселя на период —
  // узор алиасит и рассыпается в «соль с перцем» по всей поверхности (именно
  // это было видно на кадрах). Крупная каустика читается как пятна света на
  // дне, а не как шум.
  vec2 cp = vWorldPos.xz * 0.85;
  // Две сетки, медленно плывущие в разные стороны — каустика «дышит»
  float c1 = sin(cp.x * 1.65 + sin(cp.y * 1.15 + uTime * 0.7) * 1.5 + uTime * 0.32);
  float c2 = sin(cp.y * 1.45 + sin(cp.x * 1.25 - uTime * 0.5) * 1.6 - uTime * 0.26);
  // Тонкие гребни: пик там, где обе почти в максимуме
  // Показатель 5 и множитель 1.6 вместо 3/3.4: каустика — это РЕДКИЕ
  // светлые нити, а не сплошная сетка. На снимке прежний вариант давал
  // «кафель» по всему дну, что и читалось как «молоко под водой».
  float caustic = pow(clamp(c1 * 0.5 + 0.5, 0.0, 1.0), 5.0)
                * pow(clamp(c2 * 0.5 + 0.5, 0.0, 1.0), 5.0);
  caustic *= 1.6;
  // Гаснет с глубиной (свет рассеивается) и с дистанцией
  // LOD: гаснет по дистанции и НА СКОЛЬЖЕНИИ. Скользящий взгляд сжимает узор
  // до субпикселя — там каустики быть не должно, только общий свет дна.
  float graze = smoothstep(0.04, 0.28, ndv);
  caustic *= uCausticStrength * exp(-bottomDepth * 0.34)
           * (1.0 - smoothstep(8.0, 26.0, dist))
           * mix(0.05, 1.0, graze);
  // Каустика — сфокусированный СОЛНЕЧНЫЙ свет. Нет солнца — нет каустики.
  // Лунная доля 0.05: едва различимые нити, а не дневной узор в темноте.
  caustic *= mix(0.0, 1.0, dayLitW);

  // Дно: мокрый песок + каустика. Подводный тинт: то, что видно сквозь воду,
  // обязано быть ХОЛОДНЕЕ и зеленее воздуха — иначе вода читается как стекло
  // над сушей. Тинт делаем сдвигом каналов, а не заливкой.
  vec3 bottomAlbedo = vec3(0.55, 0.52, 0.38);
  // Свет на дне — солнечный (через толщу). Ночью освещение дна — только луна:
  // слабый холодный тон, без «дневной» яркости.
  vec3 bottomLight = mix(vec3(0.055, 0.075, 0.115), vec3(1.0, 0.97, 0.9) * 1.1, dayLitW);
  vec3 bottomCol = bottomAlbedo * bottomLight + vec3(0.9, 1.0, 0.95) * caustic * 0.55;
  // Подводный тинт: R гаснет вдвое быстрее (первым уходит красный)
  bottomCol *= mix(vec3(1.0), vec3(0.55, 0.92, 0.98), clamp(bottomDepth * 0.22, 0.0, 0.72));
  vec3 waterCol = bottomCol * transmittance + inscatter * (1.0 - transmittance);

  // ================= ОТРАЖЕНИЯ (Б-3.3e): SSR + PMREM =================
  // Порядок правильный: сначала SSR (что видно на экране — деревья, берег),
  // недостающее добираем кубической картой неба (PMREM). Так в отражении
  // есть и лес, и объёмный градиент неба, без «плоской заливки».

  // --- SSR: шагаем по экранному лучу в буфере непрозрачной сцены ---
  vec3 ssrCol = vec3(0.0);
  float ssrHit = 0.0;
  if (uRefractEnabled > 0.5 && uSsrEnabled > 0.5) {
    vec3 reflDir = reflect(-viewDir, n);
    // Экранная трассировка: 20 шагов, возрастающий шаг.
    vec3 rp = vWorldPos + n * 0.15;
    float stepLen = 0.55;
    for (int i = 0; i < 20; i++) {
      rp += reflDir * stepLen;
      stepLen *= 1.24;
      vec4 clipPos = uProjMatrix * uViewMatrix * vec4(rp, 1.0);
      if (clipPos.w <= 0.0) break;
      vec2 suv = clipPos.xy / clipPos.w * 0.5 + 0.5;
      if (suv.x < 0.002 || suv.x > 0.998 || suv.y < 0.002 || suv.y > 0.998) break;
      float sampledDepth = eyeDist(texture2D(uRefractDepth, suv).x, uNear, uFar);
      float rayDepth = eyeDist(clipPos.z / clipPos.w * 0.5 + 0.5, uNear, uFar);
      // Луч ушёл за геометрию — считаем попаданием
      if (rayDepth > sampledDepth) {
        ssrHit = 1.0;
        // Пять тапов вместо одного: буфер сцены половинного разрешения, и
        // одиночная выборка приносит в отражение «соль с перцем» (трава,
        // цветы). Отражение на воде с рябью в любом случае размыто.
        // Два кольца тапов: отражение на воде с рябью всё равно размыто, а
        // буфер сцены половинного разрешения и с дизеренным SSGI — узкий
        // фильтр оставляет от него «мраморные» пятна.
        vec2 tx = 4.5 / uScreenSize;
        vec2 txr = 9.0 / uScreenSize;
        ssrCol = texture2D(uRefractMap, suv).rgb * 0.24
               + (texture2D(uRefractMap, suv + vec2(tx.x, 0.0)).rgb
                + texture2D(uRefractMap, suv - vec2(tx.x, 0.0)).rgb
                + texture2D(uRefractMap, suv + vec2(0.0, tx.y)).rgb
                + texture2D(uRefractMap, suv - vec2(0.0, tx.y)).rgb) * 0.11
               + (texture2D(uRefractMap, suv + vec2(txr.x, txr.y)).rgb
                + texture2D(uRefractMap, suv + vec2(-txr.x, txr.y)).rgb
                + texture2D(uRefractMap, suv + vec2(txr.x, -txr.y)).rgb
                + texture2D(uRefractMap, suv + vec2(-txr.x, -txr.y)).rgb) * 0.09;
        // Затухание к краю экрана: там SSR врёт, отдаём место PMREM
        ssrHit *= 1.0 - smoothstep(0.35, 0.5, abs(suv.x - 0.5) + abs(suv.y - 0.5) * 0.6);
        break;
      }
    }
  }

  // --- PMREM: кубическая карта запечённого неба ---
  vec3 cubeCol = uSkyColor;
  if (uEnvEnabled > 0.5) {
    vec3 reflDir2 = reflect(-viewDir, n);
    cubeCol = textureCube(uEnvMap, reflDir2).rgb;
    // Лёгкая дисперсия: у горизонта небо тёплое, к зениту холодное — уже в кубе.
  }

  vec3 skyRefl = mix(cubeCol, ssrCol, clamp(ssrHit, 0.0, 1.0) * 0.45);
  // ТИНТ ОТРАЖЕНИЯ. При почти горизонтальном взгляде Френель поднимает
  // зеркало до 0.9+, и в пруду видно только небо — серо-белая пелена во весь
  // экран. Отражение в воде не нейтрально: то, что отражается, проходит
  // сквозь поверхность и красится толщей. Поэтому у неба в отражении
  // срезаем красный и придерживаем яркость — вода читается водой, а не лужей
  // молока, и остаётся видна толща под ней.
  skyRefl *= vec3(0.50, 0.74, 0.80);
  skyRefl = mix(skyRefl, skyRefl * 0.55, clamp(depth * 0.16, 0.0, 0.55));
  // Френель управляет долей отражения: у ног почти нет, на скольжении — зеркало
  // Потолок: 0.72. Физически у скользящего взгляда отражение почти единица,
  // но в стилизованной картинке это убивает и толщу, и дно, и каустику —
  // пруд становится зеркальной пластиной. Читаемость важнее формулы.
  // СТИЛИЗОВАННЫЙ БАЛАНС (как в Minecraft, а не как у фотореалистичного
  // пруда): вода — это в первую очередь ЦВЕТ ТОЛЩИ с живой рябью, а зеркало
  // лишь подчёркивает её. Прежние 0.58–0.72 при скользящем взгляде отдавали
  // почти весь пруд отражению неба, и он читался «молочной пеленой».
  float reflWeight = clamp(fresnel * 0.42, 0.0, 0.30);

  // ---------- Экранное преломление: искажаем UV, читаем непрозрачную сцену ----------
  float refractValid = 0.0;
  vec3 refractCol = waterCol;
  if (uRefractEnabled > 0.5) {
    // Сравниваем сырые оконные глубины (монотонны): сцена дальше фрагмента → можно брать
    float fragDepth = gl_FragCoord.z;
    if (sceneDepthRaw >= fragDepth - 1e-4) {
      refractValid = 1.0;
      vec2 ruv = clamp(refrUv + n.xz * (uRefractScale / (1.0 + dist * 0.06)), vec2(0.001), vec2(0.999));
      // РАЗМЫТИЕ ВЫБОРКИ ДНА. Препасс сцены — половинного разрешения и с
      // дизеренным результатом SSGI (интерливед-градиентный шум). Радиус
      // размытия обязан быть в пикселях ПРЕПАССА, иначе он не покрывает
      // даже один его тексель и шум остаётся: именно так «соль с перцем»
      // держалась на воде после первого, слишком мелкого размытия.
      // 3.4 экранных пикселя ≈ 1.7 текселя препасса; второй кольцевой тап
      // добирает блочную структуру SVGF.
      vec2 tx2 = 3.4 / uScreenSize;
      vec2 tx3 = 7.0 / uScreenSize;
      refractCol = texture2D(uRefractMap, ruv).rgb * 0.28
                 + (texture2D(uRefractMap, ruv + vec2(tx2.x, 0.0)).rgb
                  + texture2D(uRefractMap, ruv - vec2(tx2.x, 0.0)).rgb
                  + texture2D(uRefractMap, ruv + vec2(0.0, tx2.y)).rgb
                  + texture2D(uRefractMap, ruv - vec2(0.0, tx2.y)).rgb) * 0.12
                 + (texture2D(uRefractMap, ruv + vec2(tx3.x, tx3.y)).rgb
                  + texture2D(uRefractMap, ruv + vec2(-tx3.x, tx3.y)).rgb
                  + texture2D(uRefractMap, ruv + vec2(tx3.x, -tx3.y)).rgb
                  + texture2D(uRefractMap, ruv + vec2(-tx3.x, -tx3.y)).rgb) * 0.09;
    }
  }

  // Цвет воды: Бир-Ламберт-толща + преломлённое дно, затем микс с отражением.
  // Преломление видно только сквозь мелкую толщу (экспоненциальное затухание),
  // преломлённый цвет тоже тянется по σ (красный гаснет первым) — физически честно.
  vec3 refracted = refractCol * transmittance;
  float refractWeight = refractValid * uRefractStrength * 0.55 * exp(-depth * 1.9);
  vec3 waterBody = mix(waterCol, refracted, refractWeight);
  vec3 col = mix(waterBody, skyRefl, reflWeight);

  // ---------- Двойной GGX блик солнца: узкий "глиттер" + широкий "путь" ----------
  vec3 halfV = normalize(viewDir + uSunDir);
  float ndh = clamp(dot(n, halfV), 0.0, 1.0);
  float ndl = clamp(dot(n, uSunDir), 0.0, 1.0);
  float F = fresnelSchlick(clamp(dot(halfV, viewDir), 0.0, 1.0), 0.02);
  float G = smithG1(ndv, 0.11) * smithG1(ndl, 0.11);
  // Лоба A — ослепительный глиттер (шерох. ~0.09)
  float specA = ggxD(ndh, 0.09) * G * F / max(4.0 * ndv * ndl, 1e-3);
  // Лоба B — широкая светящаяся дорожка (шерох. ~0.35)
  float G2 = smithG1(ndv, 0.35) * smithG1(ndl, 0.35);
  float specB = ggxD(ndh, 0.35) * G2 * F / max(4.0 * ndv * ndl, 1e-3);
  // Потолки блика снижены: на закате вода выбеливалась в «молоко» — узкая
  // дорожка упиралась в предел 90 и заливала треть пруда. Широкий лепесток
  // урезан сильнее: именно он давал пелену. Дорожка должна СВЕТИТЬСЯ, а не
  // выжигать дно.
  specA = min(specA, 26.0);
  specB = min(specB, 1.15);
  vec3 sunSpec = uSunColor * uSunIntensity * (specA * 0.85 + specB * 0.9);
  col += sunSpec;

  // Мерцание искр на гребнях.
  // Хеш считается по МИРОВЫМ координатам (12.99 / 78.23 рад/м — периоды ~0.5 и
  // 0.08 м). Ближе 10 м это честные искры, дальше период уходит в субпиксель
  // и sparks превращаются в «соль с перцем» по всей поверхности — именно они
  // читались как шум. Поэтому искры живут только в ближней зоне, где они
  // действительно видны глазом.
  float sparkNear = 1.0 - smoothstep(5.0, 18.0, dist);
  float spark = sin(vWorldPos.x * 12.9898 + vWorldPos.z * 78.233 + uTime * 2.1) * 43758.5453;
  spark = fract(spark);
  float crest = clamp(gAbs * 3.2, 0.0, 1.0);
  col += vec3(0.9, 0.97, 1.0) * step(0.991 - crest * 0.04, spark)
       * (0.10 + crest * 0.26) * rippleFade * uRippleAmount * sparkNear;

  // ================= ПЕНА (Б-3.3d): ТРИ ИСТОЧНИКА =================
  // Общий приём — «кружево»: пена это не заливка, а рваная СЕТКА из нитей.
  // Форму даёт Voronoi-край (F2−F1): там, где ячейки почти равны, лежит
  // граница — тонкая нить. Порог по ней и есть кружево.
  // Раньше пена была смесью синуса и шума → «мыльные пятна». Так нельзя.
  float f1 = 1e9, f2 = 1e9;
  {
    vec2 p = vWorldPos.xz * 1.9;
    vec2 ip = floor(p);
    vec2 fp = fract(p);
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 g = vec2(float(i), float(j));
        vec2 o = vec2(fract(sin(dot(ip + g, vec2(127.1, 311.7))) * 43758.5453),
                      fract(sin(dot(ip + g, vec2(269.5, 183.3))) * 43758.5453));
        float d = length(g + o - fp);
        if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) { f2 = d; }
      }
    }
  }
  float edge = f2 - f1;                 // 0 на границе ячеек
  // Кружево: тонкие нити по границам + вторая, более мелкая сетка.
  // Порог УЖЕ (было 0.02…0.16): при щедром пороге нити расползались в
  // «плитку» на весь пруд — на снимке поверхность читалась не водой, а
  // кафелем. Нить должна быть тонкой линией, а не полосой.
  float lace = 1.0 - smoothstep(0.008, 0.045, edge);
  // Вторая сетка — только лёгкая «рвань», не второй слой плитки: её вклад
  // понижен с 0.3 до 0.12.
  float lace2 = 1.0 - smoothstep(0.03, 0.22,
    abs(fract(sin(dot(floor(vWorldPos.xz * 5.3 + uTime * 0.07), vec2(41.7, 289.1))) * 43758.5453) - 0.5));
  lace = clamp(lace * 0.9 + lace2 * 0.12, 0.0, 1.0);

  // --- Источник 1: БЕРЕГ. Пена у линии воды, прибой бежит к берегу. ---
  // ШИРЕ И ПЛОТНЕЕ. При 1.15 м полоса пены была почти не видна: у воды в
  // вокселях берег почти отвесный, и «мелководье» занимает 1–2 клетки.
  // Ориентир — MC Vibrant Visuals: у кромки идёт ясная, но рваная белая
  // кайма с медленным прибоем, а не размытая дымка.
  // Полоса У КРОМКИ, а не «мелководье целиком»: 1.9 м превращали весь пруд
  // в аппликацию из пены. Пена — это прибой в 30–60 см от берега плюс
  // рваные шнуры вглубь; всё остальное — вода.
  // ШИРИНА КАЙМЫ. 0.55 м — это меньше одного блока: у воксельного берега
  // «мелководье» занимает 1–2 клетки, и пена превращалась в широкую белую
  // полосу по всему урезу (на снимке — «залитый бетоном» пруд).
  float shoreBand = smoothstep(0.22, 0.01, depth);
  // Второй, редкий слой: рваные шнуры пены, которые тянет вдоль берега.
  float shoreWeave = smoothstep(0.45, 0.0, depth) * (1.0 - smoothstep(0.05, 0.35, edge)) * 0.5;
  // Прибой: медленная волна набегает и отходит. Частота 1.25 рад/с — период
  // ~5 с, как у настоящей зыби у берега.
  float surge = sin(uTime * 1.25 - depth * 5.5 + (vWorldPos.x * 0.13 + vWorldPos.z * 0.11)) * 0.5 + 0.5;
  float shoreFoam = shoreBand * (0.55 + 0.45 * surge) * (0.35 + 0.65 * lace) + shoreWeave * 0.2 * surge;

  // --- Источник 2: ГРЕБНИ. Пена на крутых гребнях волн. ---
  // Гребни: порог поднят с 0.020 до 0.055. При старом пороге малейший наклон
  // SWE (а он есть всегда — это численный шум решателя) тянул «кружево» по
  // всей поверхности, и вода выбеливалась. Пена должна появляться на гребне,
  // а не на каждой грани.
  // Порог поднят ещё раз: после того как верхние грани воксельной воды
  // получили волну, наклон gAbs на них доходит до 0.2, и прежний порог
  // зажигал «кружево» по всей поверхности. Пена — только на действительно
  // крутых гребнях.
  float crestSlope = smoothstep(0.16, 0.34, gAbs);
  float crestFoam = crestSlope * lace * 0.7;

  // --- Источник 3: ВСПЛЕСК ОТ T. Круги расходятся от точки удара. ---
  float r = length(vWorldPos.xz - uImpulseCenter);
  float ringR = uImpulseAge * 3.2;                     // фронт круга (медленный — успевает пройти по пруду)
  float ringW = 0.9 + uImpulseAge * 0.30;              // фронт ширится со временем
  float ring = exp(-pow((r - ringR) / ringW, 2.0));
  // Внутри кольца вода «перемешана» — пена не только на фронте
  float churn = exp(-r / max(1.2, ringR * 1.1)) * exp(-uImpulseAge * 0.32);
  float impactFoam = uImpulseStrength * clamp(ring * 1.2 + churn * 0.55, 0.0, 1.0) * lace;

  // Потолок пены 0.72: даже «плотная» пена в этой стилистике должна читаться
  // как пена, а не как белая заливка. Полная единица превращала весь берег
  // в одну белую плиту.
  float foam = clamp(max(max(shoreFoam, crestFoam * 0.9), impactFoam) * uFoamAmount * 0.72, 0.0, 1.0);
  // Цвет пены: не «белая краска», а подсвеченная солнцем масса с голубым
  // оттенком в тени — иначе на воде появляются пластмассовые заплаты.
  // Пена в стилистике Minecraft — это ПЛОТНАЯ светлая масса по кромке воды,
  // а не полупрозрачная плёнка: контраст «вода/пена» и есть главный признак
  // воды в этой игре. Поэтому цвет почти белый и подмешивается полностью.
  vec3 foamCol = mix(vec3(0.82, 0.90, 0.95), vec3(1.02, 1.04, 1.05), 0.35 + 0.65 * ndl);
  col = mix(col, foamCol, clamp(foam * 1.05, 0.0, 0.88));

  // НОЧНОЙ ГЕЙТ ВСЕЙ ВОДЫ. Любой член (толща, рассеяние, пена, блик) — это
  // ОТРАЖЁННЫЙ или РАССЕЯННЫЙ свет, и его не может быть больше, чем даёт
  // небо. Днём dayLitW≈1 — не трогаем; ночью гасим тело и пену до лунной
  // доли, оставляя отражения (они и делают воду видимой в темноте).
  // Без этого ночью пруд светился ярче суши — ровно тот баг, который просили
  // убрать.
  col *= mix(0.16, 1.0, dayLitW);
  // Ночью вода холодная и почти зеркальная: подмешиваем отражение неба,
  // которое само чёрно-синее.
  col = mix(col, skyRefl * vec3(0.5, 0.6, 0.75), (1.0 - dayLitW) * 0.25);

  // Высотный туман — тот же закон, что у мира
  float heightFactor = clamp(exp(-(vWorldPos.y - uFogBaseY) / uFogHeight), uFogMin, 1.0);
  float transmit = exp(-uFogBeta * dist * heightFactor);
  vec3 air = mix(uNightFog, uSkyColor, 1.0 - uNightFactor * 0.82);
  col = col * transmit + air * mix(0.25, 1.0, heightFactor) * (1.0 - transmit);

  // ОТЛАДКА: что именно читается как «дно» (препасс полуразрешённый).
  // 17 — сырой цвет препасса в UV с текущим смещением, 18 — без смещения.
  if (debugMode > 16.5 && debugMode < 17.5) {
    gl_FragColor = vec4(texture2D(uRefractMap, clamp(refrUv + n.xz * (uRefractScale / (1.0 + dist * 0.06)), vec2(0.001), vec2(0.999))).rgb, 1.0);
    return;
  }
  if (debugMode > 17.5 && debugMode < 18.5) {
    gl_FragColor = vec4(texture2D(uRefractMap, refrUv).rgb, 1.0);
    return;
  }
  // Пинпоинт по слагаемым цвета: 19 — только тело, 20 — только отражение,
  // 21 — тело+отражение (без блика, искр, пены), 22 — блик+искры.
  if (debugMode > 18.5 && debugMode < 19.5) { gl_FragColor = vec4(waterBody, 1.0); return; }
  if (debugMode > 19.5 && debugMode < 20.5) { gl_FragColor = vec4(skyRefl, 1.0); return; }
  if (debugMode > 20.5 && debugMode < 21.5) { gl_FragColor = vec4(col - sunSpec, 1.0); return; }
  if (debugMode > 21.5 && debugMode < 22.5) { gl_FragColor = vec4(sunSpec * 0.3, 1.0); return; }
  if (debugMode > 0.5) {
    vec3 dbg;
    if (debugMode < 1.5) dbg = waterBody;             // 1: тело воды
    else if (debugMode < 2.5) dbg = vec3(reflWeight); // 2: вес отражения
    else if (debugMode < 3.5) dbg = vec3(refractWeight); // 3: вес рефракции
    else if (debugMode < 4.5) dbg = vec3(depth / 4.0);   // 4: глубина столба
    else if (debugMode < 5.5) dbg = transmittance;       // 5: трансмittance
    else if (debugMode < 6.5) dbg = skyRefl;              // 6: небо
    else if (debugMode < 7.5) dbg = vec3(eyeDist(sceneDepthRaw, uNear, uFar) / 30.0); // 7: линейная глубина сцены
    else if (debugMode < 8.5) dbg = vec3(fragDist / 30.0);                             // 8: линейная глубина фрагмента
    else if (debugMode < 9.5) dbg = vec3(sceneDepthRaw);                                // 9: сырая оконная глубина сцены
    else if (debugMode < 10.5) dbg = vec3(1.0, 0.0, 1.0);                               // 10: контроль — сплошная маджента
    else if (debugMode < 11.5) dbg = vec3(foam);                         // 11: пена
    else if (debugMode < 12.5) dbg = sunSpec * 0.25;                     // 12: блик солнца
    else if (debugMode < 13.5) dbg = inscatter;                          // 13: рассеяние в толще
    else if (debugMode < 14.5) dbg = vec3(reflWeight);                   // 14: вес отражения
    else if (debugMode < 15.5) dbg = vec3(gAbs * 4.0);                   // 15: наклон SWE
    else if (debugMode < 16.5) dbg = vec3(shoreFoam, crestFoam, impactFoam); // 16: R/G/B источники пены
    gl_FragColor = vec4(dbg, 1.0);
    return;
  }
  // Rainbow biome tint runs only at positive regional weight; outside the mask
  // the legacy color reaches the exact same output branch without extra math.
  ${RAINBOW_WATER_TINT_GLSL}
  float alpha = 1.0;
  gl_FragColor = vec4(col, alpha);
}
`;

export class WaterSurface {
  readonly mesh: THREE.Mesh;
  private readonly size: number;
  private positions: Float32Array;
  private geometry!: THREE.BufferGeometry;
  private wet: Float32Array;
  private gradX: Float32Array;
  private gradZ: Float32Array;
  private vDepth: Float32Array;
  private aEta: Float32Array;
  private readonly baseY: Float32Array; // верхняя грань воды в каждой клетке
  /** Индексы треугольников: пересобираются в rebuild() по маске воды */
  private readonly indices: Uint32Array;
  private time = 0;
  readonly material: THREE.ShaderMaterial;
  /** Общий набор uniform'ов для всех материалов воды (зеркало + воксель) */
  readonly uniforms: Record<string, THREE.IUniform>;
  private static placeholder: THREE.DataTexture | null = null;

  private static cubePlaceholder: THREE.CubeTexture | null = null;
  private static getPlaceholderCube(): THREE.CubeTexture {
    if (!WaterSurface.cubePlaceholder) {
      // ЗАПОЛНИТЕЛЬ КУБА — 6 крошечных canvas, а не Uint8Array.
      // С массивом три передавал в texSubImage2D буфер без размеров, и
      // WebGL2 отвечал TypeError «Overload resolution failed» на каждый
      // из шести граней (в консоли — 6 ошибок при каждом старте).
      // Заполнитель нужен лишь до первой привязки настоящего куба неба.
      const size = 2;
      const faces: HTMLCanvasElement[] = [];
      for (let i = 0; i < 6; i++) {
        const c = document.createElement('canvas');
        c.width = size;
        c.height = size;
        const g = c.getContext('2d')!;
        g.fillStyle = 'rgb(60,60,60)';
        g.fillRect(0, 0, size, size);
        faces.push(c);
      }
      const cube = new THREE.CubeTexture(faces);
      cube.needsUpdate = true;
      WaterSurface.cubePlaceholder = cube;
    }
    return WaterSurface.cubePlaceholder;
  }

  private static getPlaceholder(): THREE.DataTexture {
    if (!WaterSurface.placeholder) {
      const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
      tex.needsUpdate = true;
      WaterSurface.placeholder = tex;
    }
    return WaterSurface.placeholder;
  }

  /**
   * Окружение для отражений: PMREM запечённого неба (Б-3.3e).
   * Без него вода отражает плоский uSkyColor и вблизи небо не читается
   * объёмным — нет солнечного пятна по направлению, нет градиента к зениту.
   */
  setEnvironment(map: THREE.Texture | null): void {
    this.material.uniforms.uEnvMap.value = map ?? WaterSurface.getPlaceholderCube();
    this.material.uniforms.uEnvEnabled.value = map ? 1.0 : 0.0;
  }

  /** Привязать источник рефракции (Game вызывает после препасса; null — выкл.) */
  setRefractionSource(
    map: THREE.Texture | null,
    depth: THREE.Texture | null,
    screenW: number,
    screenH: number,
    scale: number,
    strength: number,
    enabled: boolean,
  ): void {
    const u = this.material.uniforms;
    u.uRefractMap.value = map ?? WaterSurface.getPlaceholder();
    u.uRefractDepth.value = depth ?? WaterSurface.getPlaceholder();
    u.uScreenSize.value.set(screenW, screenH);
    u.uRefractScale.value = scale;
    u.uRefractStrength.value = strength;
    u.uRefractEnabled.value = enabled ? 1.0 : 0.0;
  }

  constructor(
    private readonly sim: WaterDynamics,
    lighting: {
      uSunDir: { value: THREE.Vector3 };
      uSunColor: { value: THREE.Color };
      uSunIntensity: { value: number };
      uNightFactor: { value: number };
      uFogBeta: { value: number };
      uFogBaseY: { value: number };
      uFogHeight: { value: number };
      uFogMin: { value: number };
      uSkyAmbient: { value: THREE.Color };
    },
    biomeSeed = 1337,
  ) {
    this.size = sim.size;
    const n = this.size + 1;
    const verts = n * n;
    this.positions = new Float32Array(verts * 3);
    this.wet = new Float32Array(verts);
    this.gradX = new Float32Array(verts);
    this.gradZ = new Float32Array(verts);
    this.vDepth = new Float32Array(verts);
    this.aEta = new Float32Array(verts);
    this.baseY = new Float32Array(verts);

    // ИНДЕКСЫ строятся в rebuild(): рисовать можно только клетки, где вода
    // есть хотя бы в одной вершине. Раньше индексировались ВСЕ клетки сетки,
    // а сухие вершины уходили на y=-1000 — каждый такой треугольник
    // растягивался в «плиту» через полмира. Эти плиты и были «синими стенами
    // и потолком в небе» на скриншоте со спавна (85% кадра — вода не там,
    // где надо, деревья проваливались сквозь неё).
    this.indices = new Uint32Array(this.size * this.size * 6);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute('aWet', new THREE.BufferAttribute(this.wet, 1));
    geometry.setAttribute('aGradX', new THREE.BufferAttribute(this.gradX, 1));
    geometry.setAttribute('aGradZ', new THREE.BufferAttribute(this.gradZ, 1));
    geometry.setAttribute('aDepth', new THREE.BufferAttribute(this.vDepth, 1));
    geometry.setAttribute('aEta', new THREE.BufferAttribute(this.aEta, 1));
    geometry.setIndex(new THREE.BufferAttribute(this.indices, 1));
    this.geometry = geometry;

    // ОДИН набор uniform-объектов на все материалы воды: живое зеркало и
    // воксельные грани обновляются вместе (sun/time/refraction). Копия
    // через material.clone() заморозила бы воксельную воду на дневном солнце.
    this.uniforms = {
        uSunDir: lighting.uSunDir,
        uSunColor: lighting.uSunColor,
        uSunIntensity: lighting.uSunIntensity,
        uNightFactor: lighting.uNightFactor,
        uFogBeta: lighting.uFogBeta,
        uFogBaseY: lighting.uFogBaseY,
        uFogHeight: lighting.uFogHeight,
        uFogMin: lighting.uFogMin,
        // Живой цвет «неба для воды»: своя копия, а не алиас ambient —
        // в неё подмешивается зарево солнца (см. setSkyTint). Раньше здесь
        // была константа 0x8fb4d9, и закатный пруд оставался дневным цианом.
        uSkyColor: { value: (lighting.uSkyAmbient.value as THREE.Color).clone() },
        uNightFog: { value: new THREE.Color(0x101a30) },
        uTime: { value: 0 },
        uBiomeSeed: { value: normalizeBiomeSeed(biomeSeed) },
        uRefractMap: { value: WaterSurface.getPlaceholder() },
        uRefractDepth: { value: WaterSurface.getPlaceholder() },
        uRefractEnabled: { value: 0 },
        // --- Б-3.3d/e/f ---
        uEnvMap: { value: WaterSurface.getPlaceholderCube() },
        uEnvEnabled: { value: 0 },
        uFoamAmount: { value: 1.0 },
        // Импульс T: отсюда расходятся круги с пеной
        uImpulseCenter: { value: new THREE.Vector2(0, 0) },
        uImpulseAge: { value: 999 },
        uImpulseStrength: { value: 0 },
        uCausticStrength: { value: 1.0 },
        uRippleAmount: { value: 1.0 },
        uSsrEnabled: { value: 1.0 },
        uWaveAmp: { value: 0.16 },
        uProjMatrix: { value: new THREE.Matrix4() },
        uViewMatrix: { value: new THREE.Matrix4() },
        uScreenSize: { value: new THREE.Vector2(1, 1) },
        uRefractScale: { value: 0.045 },
        uRefractStrength: { value: 0.85 },
        // Камера near=0.1, far=1000 (Game.ts) — не меняются в рантайме
        uNear: { value: 0.1 },
        uFar: { value: 1000.0 },
        uDebugMode: { value: 0.0 },
        uHasSurfaceAttrs: { value: 1 },
        uDaySunIntensity: { value: (lighting.uSunIntensity.value as number) || 1 },
        // Опорная СВЕТИМОСТЬ цвета солнца в полдень: нужна, чтобы закат
        // честно считался сумерками (см. dayLitW в шейдере).
        uDaySunLum: {
          value: (() => {
            const c = lighting.uSunColor.value as THREE.Color;
            return Math.max(1e-3, 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b);
          })(),
        },
    };

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      uniforms: this.uniforms,
    });

    // Текстура высот для воксельных граней (см. VERT): создаём один раз,
    // обновляем каждое обновление воды.
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.renderOrder = 4; // после воксельной воды (2) и мира
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
  }

  /**
   * Материал воксельной воды. Старые куски воксельных мешей обязаны рисоваться
   * ЭТИМ ЖЕ шейдером, иначе в пруду видны заплаты «прежней Minecraft-воды»
   * (стандартный материал атласа). Форма (uHasSurfaceAttrs=0) включает
   * дефолты: влажность 1, градиент/глубина 0.
   */
  makeVoxelMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      // Воксельные грани — единая поверхность: пишем глубину, чтобы стенки
      // соседних клеток не просвечивали друг через друга
      depthWrite: true,
      uniforms: {
        ...this.uniforms,
        // Свой флаг: у воксельного меша нет aWet/aGrad*/aDepth/aEta
        uHasSurfaceAttrs: { value: 0 },
      },
    });
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }

  /** Пересобрать статику (после recenter/правок): позиции x/z, верх воды, маска */
  rebuild(getWaterColumn: (wx: number, wz: number) => { top: number; depth: number } | null): void {
    const n = this.size + 1;
    for (let vz = 0; vz < n; vz++) {
      for (let vx = 0; vx < n; vx++) {
        const i = vz * n + vx;
        const wx = this.sim.originX + vx - 0.5;
        const wz = this.sim.originZ + vz - 0.5;
        this.positions[i * 3 + 0] = wx;
        this.positions[i * 3 + 2] = wz;
        const col = getWaterColumn(Math.floor(wx), Math.floor(wz));
        if (col) {
          this.baseY[i] = col.top + 1; // верхняя грань воды
          this.vDepth[i] = col.depth;
        } else {
          this.baseY[i] = -1000;
          this.vDepth[i] = 0;
        }
        this.wet[i] = col ? 1 : 0;
      }
    }
    // ИНДЕКСЫ по актуальной маске воды: сухие клетки не рисуем вовсе.
    // Без этого сухие вершины (y=-1000) дают треугольники-«плиты»,
    // перекрывающие полэкрана.
    // КЛЕТКА РИСУЕТСЯ ТОЛЬКО ЦЕЛИКОМ МОКРОЙ.
    // Сухие вершины стоят на y = −1000, а discard в шейдере отбрасывает лишь
    // фрагменты с vWet < 0.5 — то есть ПОЛОВИНУ треугольника, растянутого от
    // берега (y≈15) до −1000: крайние клетки давали высокие синие «стены»
    // вдоль береговой линии (их видно на заставке и на пруду крупным планом).
    // Кромка воды и так рисуется воксельными гранями тем же шейдером, так что
    // потеря полосы в одну клетку ничего не оголяет, зато стен нет.
    let k = 0;
    for (let vz = 0; vz < this.size; vz++) {
      for (let vx = 0; vx < this.size; vx++) {
        const a = vz * n + vx;
        const b = a + 1;
        const c = a + n;
        const d = c + 1;
        if (this.wet[a] < 0.5 || this.wet[b] < 0.5 || this.wet[c] < 0.5 || this.wet[d] < 0.5) continue;
        this.indices[k++] = a;
        this.indices[k++] = c;
        this.indices[k++] = b;
        this.indices[k++] = b;
        this.indices[k++] = c;
        this.indices[k++] = d;
      }
    }
    const idxAttr = this.geometry.getIndex();
    if (idxAttr) {
      idxAttr.needsUpdate = true;
      this.geometry.setDrawRange(0, k);
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.attributes.aWet.needsUpdate = true;
    this.mesh.geometry.attributes.aDepth.needsUpdate = true;
    this.mesh.geometry.computeBoundingSphere();
  }

  /**
   * Настройки воды на лету (Б-5).
   *
   * Отражения — это SSR-тапы в фрагментном шейдере (9 выборок экрана) плюс
   * выборка куба неба. На низких настройках их выключаем: качество падает
   * умеренно (остаётся преломление + цвет толщи), а кадр дешевеет заметно.
   */
  setReflectionEnabled(on: boolean): void {
    const u = this.uniforms.uSsrEnabled as { value: number } | undefined;
    if (u) u.value = on ? 1 : 0;
    const m = this.material.uniforms.uSsrEnabled as { value: number } | undefined;
    if (m) m.value = on ? 1 : 0;
  }

  /**
   * Качество волны: 0 — плоско (амплитуда 0), 1 — волна, 2 — волна + пена.
   * Волна у нас аналитическая в вершинном шейдере, поэтому «плоско» — это
   * просто нулевая амплитуда: ни одной лишней ветки в шейдере.
   */
  setWaveQuality(level: 0 | 1 | 2): void {
    const amp = level === 0 ? 0 : 0.16;
    const set = (name: string, v: number): void => {
      const u = this.material.uniforms[name] as { value: number } | undefined;
      if (u) u.value = v;
      const shared = this.uniforms[name] as { value: number } | undefined;
      if (shared) shared.value = v;
    };
    set('uWaveAmp', amp);
    // Пена: у нас уже есть множитель uFoamAmount — при 0 она не рисуется
    set('uFoamAmount', level === 2 ? 1 : 0);
  }

  /** Кадр: поднять вершины на η, посчитать градиент для пены/блика */
  /**
   * Цвет неба, который видит вода: рассеянный свет неба + зарево солнца.
   *
   * Зачем: на «Низких» отражения воды выключены, и единственное «небо» в
   * шейдере — этот uniform. Будучи просто ambient-цветом, он давал на закате
   * синевато-серую воду посреди оранжевого кадра. Физически вода отражает
   * НЕБО, а небо у горизонта красит солнце, поэтому добавляем его вклад с
   * весом, растущим по мере опускания солнца (голубой час → зарево).
   */
  setSkyTint(skyAmbient: THREE.Color, sunColor: THREE.Color, sunRatio: number): void {
    const c = this.material.uniforms.uSkyColor.value as THREE.Color;
    const warm = 0.10 + 0.55 * Math.max(0, 1 - Math.min(1, sunRatio * 1.6));
    c.copy(skyAmbient).multiplyScalar(0.92);
    c.r += sunColor.r * warm;
    c.g += sunColor.g * warm * 0.85;
    c.b += sunColor.b * warm * 0.7;
  }

  update(dt: number, camera?: THREE.PerspectiveCamera): void {
    this.time += dt;
    this.material.uniforms.uTime.value = this.time;
    // Матрицы камеры — для SSR. Копируем каждый кадр: вода движется вместе
    // с камерой, а матрица проецирования меняется при ресайзе.
    if (camera) {
      (this.material.uniforms.uProjMatrix.value as THREE.Matrix4).copy(camera.projectionMatrix);
      (this.material.uniforms.uViewMatrix.value as THREE.Matrix4).copy(camera.matrixWorldInverse);
    }

    const n = this.size + 1;
    const s = this.size;
    const eta = this.sim.heights();
    const mask = this.sim.mask;
    const sampleEta = (cx: number, cz: number): number => {
      if (cx < 0 || cz < 0 || cx >= s || cz >= s) return 0;
      const i = cz * s + cx;
      return mask[i] ? eta[i] : 0;
    };
    for (let vz = 0; vz < n; vz++) {
      for (let vx = 0; vx < n; vx++) {
        const i = vz * n + vx;
        if (this.wet[i] < 0.5) {
          this.positions[i * 3 + 1] = -1000;
          this.gradX[i] = 0;
          this.gradZ[i] = 0;
          this.aEta[i] = 0;
          continue;
        }
        // η в вершине = среднее η окружающих клеток; градиент — из тех же четырёх
        const xm = Math.max(0, vx - 1), xp = Math.min(s - 1, vx);
        const zm = Math.max(0, vz - 1), zp = Math.min(s - 1, vz);
        const e00 = sampleEta(xm, zm), e10 = sampleEta(xp, zm), e01 = sampleEta(xm, zp), e11 = sampleEta(xp, zp);
        const etaV = (e00 + e10 + e01 + e11) * 0.25;
        this.positions[i * 3 + 1] = this.baseY[i] + etaV + 0.03;
        this.aEta[i] = etaV;
        this.gradX[i] = (e10 + e11) * 0.5 - (e00 + e01) * 0.5;
        this.gradZ[i] = (e01 + e11) * 0.5 - (e00 + e10) * 0.5;
      }
    }
    const geo = this.mesh.geometry;
    geo.attributes.position.needsUpdate = true;
    geo.attributes.aGradX.needsUpdate = true;
    geo.attributes.aGradZ.needsUpdate = true;
    geo.attributes.aEta.needsUpdate = true;
  }
}
