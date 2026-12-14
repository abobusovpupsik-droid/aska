/**
 * ОБЛАКА (Б-4): 2.5D-марш по слою, а не полный волюметрик.
 *
 * Почему не Nubis (Horizon Zero Dawn): тот требует 3D-текстур Perlin-Worley
 * 128³, марша в ¼ разрешения и темпоральной репроекции. В WebGL2 на 1080p60
 * это неподъёмно, а в CI на SwiftShader — тем более.
 *
 * Здесь маршируется только СЛОЙ облаков (cloudBase..cloudTop) по лучу из
 * камеры внутри существующего шейдера неба. Это даёт то, что видно глазом:
 *   - плоское основание и кучевые «кочаны» сверху (вертикальный профиль),
 *   - параллакс: облака реально ближе/дальше, а не наклейка на купол,
 *   - эрозию краёв (второй слой шума вычитается),
 *   - самозатенение 5 шагами к солнцу — без него облака выглядят плоскими,
 *   - двухлепестковую фазу HG: серебряная кайма против солнца и тёплый низ
 *     на закате получаются сами, без «закатного режима».
 *
 * Рисуется в шейдере неба → нет отдельного пасса, нет буфера, нет репроекции.
 */
export const CLOUDS_GLSL = /* glsl */ `
uniform float uCloudsEnabled;   // 0 — выключено
uniform float uCloudCoverage;   // 0..1 — сколько неба занято
uniform float uCloudDensity;    // плотность
uniform float uCloudBase;       // нижняя граница слоя (м)
uniform float uCloudTop;        // верхняя граница слоя (м)
uniform float uCloudSpeed;      // скорость дрейфа
uniform vec2  uCloudWind;       // направление дрейфа
uniform float uCloudTime;
uniform float uCloudSteps;      // качество: 6 / 10 / 14
uniform float uCloudErosion;
uniform float uCloudScale;

float askaCloudHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float askaCloudNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(askaCloudHash(i), askaCloudHash(i + vec2(1.0, 0.0)), u.x),
             mix(askaCloudHash(i + vec2(0.0, 1.0)), askaCloudHash(i + vec2(1.0, 1.0)), u.x), u.y);
}

/** FBM: крупная форма. Нормирован в 0..1 — иначе среднее 0.47 и порог
 *  покрытия «протекает»: плотность становится чуть больше нуля ПО ВСЕМУ небу,
 *  и 14 шагов накапливают полностью непрозрачную дымку (проверено кадром). */
float askaCloudFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  float norm = 0.0;
  for (int i = 0; i < 4; i++) {
    v += askaCloudNoise(p) * a;
    norm += a;
    p *= 2.03;
    a *= 0.5;
  }
  return v / norm;
}

/** Ворли: ячеистые «кочаны». Дешевле 3D-текстуры, но даёт нужную форму. */
float askaCloudWorley(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  float d = 1.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = vec2(askaCloudHash(i + g), askaCloudHash(i + g + 19.7));
      float dd = length(g + o - f);
      d = min(d, dd);
    }
  }
  return d;
}

/**
 * Плотность облака в точке. wp — мировая позиция.
 * shape = FBM(покрытие) × вертикальный профиль (плоское дно, пышный верх)
 * detail = Worley по краям — вычитается, чтобы края были рваными.
 */
float askaCloudDensity(vec3 wp) {
  if (wp.y < uCloudBase || wp.y > uCloudTop) return 0.0;
  float h = (wp.y - uCloudBase) / (uCloudTop - uCloudBase);
  // Вертикальный профиль: снизу резкий старт (плоское основание),
  // сверху плавное затухание (кучевые кочаны).
  float shape = smoothstep(0.0, 0.10, h) * smoothstep(1.0, 0.55, h);

  vec2 uv = wp.xz * uCloudScale;
  uv -= uCloudWind * (uCloudTime * uCloudSpeed);
  // Крупные пятна покрытия
  float base = askaCloudFbm(uv);
  // Ремап покрытия: 0 при «нет облака», 1 в ядре. Деление на coverage —
  // чтобы край был мягким и НЕ тянулся бесконечно тонким хвостом.
  float cov = (base - (1.0 - uCloudCoverage)) / max(uCloudCoverage, 0.06);
  cov = smoothstep(0.0, 0.45, cov);
  if (cov <= 0.0) return 0.0;

  // Эрозия: высокочастотный Worley выбивает края — иначе облако как вата.
  float det = askaCloudWorley(uv * 6.0) * 0.8 + askaCloudWorley(uv * 13.0) * 0.2;
  float density = cov * shape * uCloudDensity - det * uCloudErosion * shape * 0.42;
  return max(0.0, density);
}

/**
 * Гладкая плотность — ТОЛЬКО для самозатенения.
 *
 * Ловушка, найденная на кадре: если шаги к солнцу сэмплируют ту же
 * высокочастотную эрозию, что и основной марш, освещение получается
 * «соль с перцем» — облако выглядит гранулированной пылью, а не массой.
 * Затенение обязано считаться по крупной форме.
 */
float askaCloudDensitySmooth(vec3 wp) {
  if (wp.y < uCloudBase || wp.y > uCloudTop) return 0.0;
  float h = (wp.y - uCloudBase) / (uCloudTop - uCloudBase);
  float shape = smoothstep(0.0, 0.10, h) * smoothstep(1.0, 0.55, h);
  vec2 uv = wp.xz * uCloudScale - uCloudWind * (uCloudTime * uCloudSpeed);
  float base = askaCloudFbm(uv);
  float cov = (base - (1.0 - uCloudCoverage)) / max(uCloudCoverage, 0.06);
  return max(0.0, smoothstep(0.0, 0.45, cov) * shape * uCloudDensity);
}

/**
 * Марш по слою. Возвращает (цвет, прозрачность).
 * ro — начало луча (камера), rd — направление, sunColor — прямой свет.
 */
vec4 askaCloudMarch(vec3 ro, vec3 rd, vec3 sunDir, vec3 sunColor, vec3 skyAmbient, float jitter) {
  // Переход через слой: параметризуем расстояния до нижней и верхней плоскости.
  float tBot, tTop;
  if (abs(rd.y) < 1e-4) {
    if (ro.y < uCloudBase || ro.y > uCloudTop) return vec4(0.0);
    tBot = 0.0; tTop = 8000.0;
  } else {
    tBot = (uCloudBase - ro.y) / rd.y;
    tTop = (uCloudTop - ro.y) / rd.y;
    if (tBot > tTop) { float tmp = tBot; tBot = tTop; tTop = tmp; }
  }
  tBot = max(tBot, 0.0);
  tTop = min(tTop, 12000.0);
  if (tTop <= tBot) return vec4(0.0);

  int steps = int(uCloudSteps);
  float stepLen = (tTop - tBot) / float(steps);

  float transmittance = 1.0;
  vec3 scattered = vec3(0.0);

  // Джиттер старта: без него ступени видны полосами.
  float t = tBot + stepLen * jitter;

  for (int i = 0; i < 16; i++) {
    if (i >= steps) break;
    vec3 p = ro + rd * t;
    float density = askaCloudDensity(p);
    if (density > 0.002) {
      // Самозатенение: 4 шага к солнцу внутри слоя.
      float shadow = 0.0;
      float ls = (uCloudTop - uCloudBase) * 0.16;
      vec3 lp = p;
      for (int j = 0; j < 4; j++) {
        lp += sunDir * ls;
        shadow += askaCloudDensitySmooth(lp);
        ls *= 1.6;
      }
      // Beer–Lambert по накопленной плотности + powder-терм:
      // плотные ядра не должны быть грязно-серыми, у них сахарная кромка.
      float tau = shadow * 2.6;
      float powder = 1.0 - exp(-2.0 * density * 8.0);
      float lightT = exp(-tau) * max(powder, 0.06);

      // Двухлепестковая фазовая функция Henyey–Greenstein:
      // g1 = 0.8 (вперёд, серебряная кайма), g2 = -0.3 (назад).
      float cosT = dot(rd, sunDir);
      float g1 = 0.8, g2 = -0.3;
      float p1 = (1.0 - g1 * g1) / pow(1.0 + g1 * g1 - 2.0 * g1 * cosT, 1.5);
      float p2 = (1.0 - g2 * g2) / pow(1.0 + g2 * g2 - 2.0 * g2 * cosT, 1.5);
      // Фаза ограничена сверху: без clamp-а у самого солнца p1 уходит в сотни,
      // облако вспыхивает белым пятном.
      float phase = min(mix(p1, p2, 0.45) * 0.06 + 0.035, 0.55);

      // Цвет: прямой свет с фазой + голубой подсвет неба снизу.
      // Яркость подобрана по кадру: при 9.0 облака выходили бледной дымкой,
      // почти неотличимой от неба. Настоящее кучевое облако днём — это
      // почти белый объект с яркостью выше неба.
      vec3 sunLit = sunColor * lightT * phase * 46.0;
      float hFrac = clamp((p.y - uCloudBase) / (uCloudTop - uCloudBase), 0.0, 1.0);
      // Низ облака подсвечен землёй/небом, верх — солнцем.
      // Ночью небесная румба почти нулевая — раньше её умножали на 1.4 и
      // получали светящуюся сепию. Ограничиваем вклад неба сверху.
      vec3 ambient = min(skyAmbient, vec3(0.85)) * mix(0.95, 0.55, hFrac) * 1.15;
      vec3 sampleCol = sunLit + ambient;

      // Beer–Lambert по текущему шагу
      float ext = density * stepLen * 0.022;
      float stepT = exp(-ext);
      scattered += transmittance * (1.0 - stepT) * sampleCol;
      transmittance *= stepT;
      if (transmittance < 0.02) break;
    }
    t += stepLen;
  }

  return vec4(scattered, 1.0 - transmittance);
}
`;
