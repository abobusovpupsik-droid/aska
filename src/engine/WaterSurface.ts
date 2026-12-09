/**
 * WaterSurface — живое зеркало воды поверх воксельного заполнения.
 * Сетка-квад (size+1)² вершин, следует за WaterDynamics.
 * Вершины поднимаются на η(x,z), в фрагменте: Френель → цвет неба,
 * блик солнца (Blinn), пена по градиенту η, высотный туман (как у мира).
 * Клетки без воды отбрасываются (alpha = 0 → discard).
 */
import * as THREE from 'three';
import type { WaterDynamics } from './WaterDynamics';

const VERT = /* glsl */ `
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
void main() {
  vWet = aWet;
  vGradX = aGradX;
  vGradZ = aGradZ;
  vDepth = aDepth;
  vEta = aEta;
  vWorldPos = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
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
uniform vec2 uScreenSize;
uniform float uRefractScale;
uniform float uRefractStrength;
uniform float uNear;
uniform float uFar;
uniform float uDebugMode;
varying float vWet;
varying float vGradX;
varying float vGradZ;
varying float vDepth;
varying float vEta;
varying vec3 vWorldPos;

const float PI = 3.14159265359;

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
vec2 rippleGrad(vec2 p, float t) {
  vec2 g = vec2(0.0);

  // Свелл — длинные несогласованные синусы (нет гребневой частотной сетки)
  const vec2 dS1 = normalize(vec2(0.72, 0.69));
  const vec2 dS2 = normalize(vec2(-0.84, 0.54));
  float kS1 = 6.28318 / 2.3, kS2 = 6.28318 / 3.4;
  g += dS1 * (0.045 * kS1 * cos(dot(dS1, p) * kS1 + t * 1.1));
  g += dS2 * (0.030 * kS2 * cos(dot(dS2, p) * kS2 + t * 0.85));

  // Микрошум — 2 октавы бегущего value-noise (конечные разности)
  const float e = 0.09;
  vec2 o1 = vec2(t * 0.055, t * 0.038);
  vec2 uv1 = p * 0.42 + o1;
  float h1 = vnoise(uv1);
  g += vec2(vnoise(uv1 + vec2(e, 0.0)) - h1, vnoise(uv1 + vec2(0.0, e)) - h1) / e * 0.095;

  return g;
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
  vec2 ripple = rippleGrad(vWorldPos.xz, uTime);
  float rippleFade = 1.0 - smoothstep(40.0, 110.0, dist);
  ripple *= rippleFade;
  // SWE-грани (1 м сетка) на дистанции дают регулярные блики — глушим их вдаль,
  // рябь остаётся и продолжает «рвать» зеркало
  float facetFade = 1.0 - smoothstep(10.0, 38.0, dist) * 0.94;
  vec3 n = normalize(vec3(-vGradX * 5.5 * facetFade - ripple.x, 1.0, -vGradZ * 5.5 * facetFade - ripple.y));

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
    sceneDepthRaw = texture2D(uRefractDepth, ruv).x;
    depth = clamp(eyeDist(sceneDepthRaw, uNear, uFar) - fragDist, 0.0, 30.0);
  }
  // σ поглощения (R >> G > B): красное глохнет первым — остаётся бирюза/тил
  vec3 sigma = vec3(0.42, 0.055, 0.032);
  vec3 transmittance = exp(-sigma * depth);
  // In-scatter (рассеянный свет внутри толщи) — мелкий бирюзовый → глубокий тил
  vec3 inscatterShallow = vec3(0.068, 0.36, 0.40);
  vec3 inscatterDeep = vec3(0.008, 0.075, 0.135);
  float depthMix = 1.0 - exp(-depth * 0.52);
  vec3 inscatter = mix(inscatterShallow, inscatterDeep, depthMix);
  // "Дно" = условный мокрый песок, тонет по Бир-Ламберту; для чистой глубокой воды → in-scatter
  vec3 bottomAlbedo = vec3(0.55, 0.52, 0.38);
  vec3 bottomLight = vec3(1.0, 0.97, 0.9) * 1.1;
  vec3 waterCol = bottomAlbedo * bottomLight * transmittance + inscatter * (1.0 - transmittance);

  // ---------- Отражение неба (пока аналитическое; Б-3.3e заменит на PMREM/SSR) ----------
  vec3 skyRefl = uSkyColor;
  // Отражаем мир: Френель управляет долей неба
  float reflWeight = clamp(fresnel * 0.85 + 0.08, 0.0, 1.0);

  // ---------- Экранное преломление: искажаем UV, читаем непрозрачную сцену ----------
  float refractValid = 0.0;
  vec3 refractCol = waterCol;
  if (uRefractEnabled > 0.5) {
    // Сравниваем сырые оконные глубины (монотонны): сцена дальше фрагмента → можно брать
    float fragDepth = gl_FragCoord.z;
    if (sceneDepthRaw >= fragDepth - 1e-4) {
      refractValid = 1.0;
      vec2 ruv = clamp(refrUv + n.xz * (uRefractScale / (1.0 + dist * 0.06)), vec2(0.001), vec2(0.999));
      refractCol = texture2D(uRefractMap, ruv).rgb;
    }
  }

  // Цвет воды: Бир-Ламберт-толща + преломлённое дно, затем микс с отражением.
  // Преломление видно только сквозь мелкую толщу (экспоненциальное затухание),
  // преломлённый цвет тоже тянется по σ (красный гаснет первым) — физически честно.
  vec3 refracted = refractCol * transmittance;
  float refractWeight = refractValid * uRefractStrength * exp(-depth * 1.05);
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
  specA = min(specA, 90.0);
  specB = min(specB, 4.0);
  vec3 sunSpec = uSunColor * uSunIntensity * (specA * 0.85 + specB * 1.15);
  col += sunSpec;

  // Мерцание искр на гребнях
  float spark = sin(vWorldPos.x * 12.9898 + vWorldPos.z * 78.233 + uTime * 2.1) * 43758.5453;
  spark = fract(spark);
  float crest = clamp(gAbs * 3.2, 0.0, 1.0);
  col += vec3(0.9, 0.97, 1.0) * step(0.988 - crest * 0.05, spark) * (0.18 + crest * 0.5) * rippleFade;

  // Пена (пока по градиенту; Б-3.3d заменит на адвектируемое пенное поле)
  // Прибойная полоса у отмели: vDepth < 0.7 м, фаза бежит по времени, кружево по шуму
  float shoreBand = smoothstep(0.72, 0.10, depth);
  float breaker = sin(uTime * 1.45 - depth * 8.2 + (vWorldPos.x + vWorldPos.z) * 0.045) * 0.5 + 0.5;
  float lace = vnoise(vWorldPos.xz * 2.4 + vec2(uTime * 0.32, -uTime * 0.21));
  lace = smoothstep(0.48, 0.75, lace);
  float shoreFoam = shoreBand * clamp(breaker * 0.72 + lace * 0.72, 0.0, 1.0);

  float foamSlope = smoothstep(0.018, 0.055, gAbs);
  float foamCore = smoothstep(0.10, 0.26, abs(vEta));
  float foam = clamp(max(max(foamSlope, foamCore * 0.85), shoreFoam), 0.0, 1.0);
  col = mix(col, vec3(1.6, 1.7, 1.75), foam * 0.85);

  // Высотный туман — тот же закон, что у мира
  float heightFactor = clamp(exp(-(vWorldPos.y - uFogBaseY) / uFogHeight), uFogMin, 1.0);
  float transmit = exp(-uFogBeta * dist * heightFactor);
  vec3 air = mix(uNightFog, uSkyColor, 1.0 - uNightFactor * 0.82);
  col = col * transmit + air * mix(0.25, 1.0, heightFactor) * (1.0 - transmit);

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
    gl_FragColor = vec4(dbg, 1.0);
    return;
  }
  float alpha = 1.0;
  gl_FragColor = vec4(col, alpha);
}
`;

export class WaterSurface {
  readonly mesh: THREE.Mesh;
  private readonly size: number;
  private positions: Float32Array;
  private wet: Float32Array;
  private gradX: Float32Array;
  private gradZ: Float32Array;
  private vDepth: Float32Array;
  private aEta: Float32Array;
  private readonly baseY: Float32Array; // верхняя грань воды в каждой клетке
  private time = 0;
  readonly material: THREE.ShaderMaterial;
  private static placeholder: THREE.DataTexture | null = null;

  private static getPlaceholder(): THREE.DataTexture {
    if (!WaterSurface.placeholder) {
      const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
      tex.needsUpdate = true;
      WaterSurface.placeholder = tex;
    }
    return WaterSurface.placeholder;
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
    },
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

    const indices: number[] = [];
    for (let z = 0; z < this.size; z++) {
      for (let x = 0; x < this.size; x++) {
        const a = z * n + x;
        const b = a + 1;
        const c = a + n;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute('aWet', new THREE.BufferAttribute(this.wet, 1));
    geometry.setAttribute('aGradX', new THREE.BufferAttribute(this.gradX, 1));
    geometry.setAttribute('aGradZ', new THREE.BufferAttribute(this.gradZ, 1));
    geometry.setAttribute('aDepth', new THREE.BufferAttribute(this.vDepth, 1));
    geometry.setAttribute('aEta', new THREE.BufferAttribute(this.aEta, 1));
    geometry.setIndex(indices);

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uSunDir: lighting.uSunDir,
        uSunColor: lighting.uSunColor,
        uSunIntensity: lighting.uSunIntensity,
        uNightFactor: lighting.uNightFactor,
        uFogBeta: lighting.uFogBeta,
        uFogBaseY: lighting.uFogBaseY,
        uFogHeight: lighting.uFogHeight,
        uFogMin: lighting.uFogMin,
        uSkyColor: { value: new THREE.Color(0x8fb4d9) },
        uNightFog: { value: new THREE.Color(0x101a30) },
        uTime: { value: 0 },
        uRefractMap: { value: WaterSurface.getPlaceholder() },
        uRefractDepth: { value: WaterSurface.getPlaceholder() },
        uRefractEnabled: { value: 0 },
        uScreenSize: { value: new THREE.Vector2(1, 1) },
        uRefractScale: { value: 0.045 },
        uRefractStrength: { value: 0.85 },
        // Камера near=0.1, far=1000 (Game.ts) — не меняются в рантайме
        uNear: { value: 0.1 },
        uFar: { value: 1000.0 },
        uDebugMode: { value: 0.0 },
      },
    });

    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.renderOrder = 4; // после воксельной воды (2) и мира
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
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
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.attributes.aWet.needsUpdate = true;
    this.mesh.geometry.attributes.aDepth.needsUpdate = true;
  }

  /** Кадр: поднять вершины на η, посчитать градиент для пены/блика */
  update(dt: number): void {
    this.time += dt;
    this.material.uniforms.uTime.value = this.time;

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
