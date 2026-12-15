import * as THREE from 'three';
import { PREETHAM_GLSL } from './preetham.glsl';
import { HOSEK_GLSL } from './hosekWilkie.glsl';
import { LIGHTING } from './LightingConfig';
import { CLOUDS_GLSL } from './clouds.glsl';
import type { WindUniforms } from './wind';

/**
 * Небесный купол ASKA (Свет v2, Подшаг Б-2):
 * - День: аналитическое небо по Preetham (1999) — Rayleigh-синий зенит,
 *   тёплая circumsolar-зона у солнца (физическое гало через член C·e^{D·γ}).
 * - Солнечный диск: HDR-ядро (ACES срезает в белое), угловой радиус 0.264°.
 * - Ночь: глубокий зенит, луна с узкой короной (GGX-подобное рассеяние),
 *   процедурные мерцающие звёзды.
 * - Горизонт = источник airlight для тумана Koschmieder — стык мир↔небо
 *   физически непрерывен (та же функция Preetham в шейдере мира).
 *
 * Подгонку «огненности» заката не делаем подкрасами — она эмерджентна из
 * модели при θ_s → 90° (усиление e^{D·γ}). Если нужно прижечь сильнее —
 * крутить T (мутность) и экспозицию в LightingConfig.
 */
/**
 * Во сколько раз часы облаков медленнее игровых. Подобрано так, чтобы при
 * базовой скорости ветра полный проход тучи занимал 4–6 минут.
 */
const CLOUD_TIME_SCALE = 0.06;

export class SkyDome {
  readonly mesh: THREE.Mesh;
  private uniforms: Record<string, THREE.IUniform>;
  private windUniforms: WindUniforms | null;
  /** Прошлое значение игрового времени — для дельты часов облаков */
  private lastTime = 0;

  constructor(lightingUniforms: {
    uSunDir: { value: THREE.Vector3 };
    uMoonDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
    uMoonColor: { value: THREE.Color };
    uMoonIntensity: { value: number };
    uDayFactor: { value: number };
    uNightFactor: { value: number };
    uSkyModel: { value: number };
    uHosek: { value: Float32Array };
    uSkyAmbient?: { value: THREE.Color };
  }, wind?: WindUniforms) {
    this.uniforms = {
      uSunDir: lightingUniforms.uSunDir,
      uMoonDir: lightingUniforms.uMoonDir,
      uSunColor: lightingUniforms.uSunColor,
      uMoonColor: lightingUniforms.uMoonColor,
      uMoonIntensity: lightingUniforms.uMoonIntensity,
      uDayFactor: lightingUniforms.uDayFactor,
      uNightFactor: lightingUniforms.uNightFactor,
      uTime: { value: 0 },
      uTurbidity: { value: LIGHTING.sky.turbidity },
      uSkyBrightness: { value: LIGHTING.sky.skyBrightness },
      uSunDiskIntensity: { value: LIGHTING.sky.sunDiskIntensity },
      uSkyModel: lightingUniforms.uSkyModel,
      uHosek: lightingUniforms.uHosek,
      uSunIntensity: { value: 1.0 },
      uNightZenith: { value: new THREE.Color(LIGHTING.sky.nightZenith) },
      uNightHorizon: { value: new THREE.Color(LIGHTING.sky.nightHorizon) },
      uNightGround: { value: new THREE.Color(LIGHTING.sky.nightGround) },
      // --- Облака (Б-4) ---
      uCloudsEnabled: { value: 1 },
      uCloudCoverage: { value: 0.52 },
      uCloudDensity: { value: 1.0 },
      uCloudBase: { value: 420 },
      uCloudTop: { value: 980 },
      uCloudSpeed: { value: 0.9 },
      // Отдельные часы облаков. Раньше uCloudTime был равен общему elapsed, и
      // при uCloudScale = 0.0016 (метры → UV) туча проходила экран за секунды:
      // «Made in Heaven». Теперь время облаков идёт медленнее в CLOUD_TIME_SCALE
      // раз, а скорость ветра добавляет вариацию поверх этого базового хода.
      uCloudClock: { value: 0 },
      uCloudWind: { value: new THREE.Vector2(0.82, 0.57) },
      uCloudTime: { value: 0 },
      uCloudSteps: { value: 10 },
      uCloudErosion: { value: 0.55 },
      uCloudScale: { value: 0.0016 },
      uSkyAmbient: lightingUniforms.uSkyAmbient ?? { value: new THREE.Color(0.4, 0.55, 0.8) },
      // Ветер общий с травой: облака дрейфуют в ту же сторону
      ...(wind ? { uWindDir: wind.uWindDir, uWindStrength: wind.uWindStrength } : {}),
    };
    this.windUniforms = wind ?? null;

    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vDir;
        uniform vec3 uSunDir;
        uniform vec3 uMoonDir;
        uniform vec3 uSunColor;
        uniform vec3 uMoonColor;
        uniform float uMoonIntensity;
        uniform float uDayFactor;
        uniform float uNightFactor;
        uniform float uTime;
        uniform float uTurbidity;
        uniform float uSkyBrightness;
        uniform float uSunDiskIntensity;
        uniform vec3 uNightZenith;
        uniform vec3 uNightHorizon;
        uniform vec3 uNightGround;

        ${PREETHAM_GLSL}
        ${HOSEK_GLSL}
        ${CLOUDS_GLSL}
        uniform float uSunIntensity;
        uniform vec3 uSkyAmbient;

        float hash13(vec3 p) {
          p = fract(p * 443.8975);
          p += dot(p, p.yzx + 19.19);
          return fract((p.x + p.y) * p.z);
        }

        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;

          // ============ ДЕНЬ: Hosek–Wilkie (или Preetham) ============
          vec3 daySky = askaSky(d, uSunDir, uTurbidity, uSkyBrightness);
          // Ниже горизонта — быстро темнеем к земле
          daySky *= mix(0.16, 1.0, smoothstep(-0.38, 0.02, h));

          // Солнце краснеет у горизонта (Rayleigh ∝ λ⁻⁴: ~38 воздушных масс пути)
          float lowSun = 1.0 - smoothstep(0.04, 0.42, uSunDir.y);
          vec3 sunTint = mix(vec3(1.0), vec3(1.28, 0.32, 0.07), pow(lowSun, 1.3));
          // Солнечный диск + узкое внутреннее гало поверх Preetham
          float cosSun = dot(d, uSunDir);
          float sunDisk = smoothstep(0.99983, 0.99991, cosSun); // r ≈ 0.264°
          float innerHalo = pow(max(cosSun, 0.0), 900.0) * 0.55;  // тесная aureola
          daySky += uSunColor * sunTint * (uSunDiskIntensity * sunDisk + innerHalo);

          // ============ НОЧЬ ============
          vec3 nightSky;
          if (h >= 0.0) {
            nightSky = mix(uNightHorizon, uNightZenith, pow(clamp(h, 0.0, 1.0), 0.62));
          } else {
            nightSky = mix(uNightHorizon, uNightGround, pow(clamp(-h * 2.4, 0.0, 1.0), 0.7));
          }
          // Луна: диск + узкая корона (forward-рассеяние)
          float cosMoon = dot(d, uMoonDir);
          float moonDisk = smoothstep(0.99965, 0.99987, cosMoon);
          float corona = pow(max(cosMoon, 0.0), 700.0) * 0.5
                       + pow(max(cosMoon, 0.0), 30.0) * 0.045;
          nightSky += uMoonColor * (moonDisk * 1.7 + corona * uMoonIntensity * 3.0);
          // Звёзды
          if (uNightFactor > 0.08 && h > -0.08) {
            vec3 cell = floor(d * 170.0);
            float h0 = hash13(cell);
            if (h0 > 0.9945) {
              vec3 center = cell + 0.5;
              float dist = length(d * 170.0 - center);
              float twinkle = 0.72 + 0.28 * sin(uTime * 2.1 + h0 * 97.0);
              float star = smoothstep(0.42, 0.05, dist) * twinkle;
              float brightness = (h0 - 0.9945) * 145.0;
              nightSky += vec3(0.86, 0.9, 1.0) * star * brightness * 1.35 * smoothstep(-0.08, 0.25, h);
            }
          }

          // ============ СМЕШЕНИЕ ДЕНЬ/НОЧЬ ============
          // ВАЖНО: дневное небо гасим ДО смешения. Раньше множитель стоял
          // после mix(), то есть бил и по ночному небу: звёзды, луна и ночная
          // палитра умирали вместе с сумерками (умножение на 0.08).
          daySky *= mix(0.05, 1.0, uDayFactor);
          vec3 col = mix(nightSky, daySky, uDayFactor);

          // ============ ОБЛАКА (Б-4) ============
          // Марш по слою вдоль луча. Цвет берётся из того же дня/ночи, что и
          // небо, поэтому на закате облака окрашиваются автоматически —
          // отдельного «закатного режима» нет.
          if (uCloudsEnabled > 0.5 && h > 0.015) {
            vec3 ro = cameraPosition;
            // Солнце и небо — те же, что рисуют атмосферу
            // Облака ночью — тёмно-синяя вата, а не сепия.
            // Прямой свет солнца гасим В НОЛЬ вместе с днём: mix(0.06,1) оставлял
            // 6 % тёплого закатного солнца, а фаза × 46 превращала эти 6 % в
            // заметную бежевую подсветку — облака светились сепией на ночном небе.
            // Ambient ночью — само ночное небо (зенит + горизонт, оба холодные).
            vec3 sunCol = uSunColor * uSunIntensity * uDayFactor;
            vec3 nightAmb = uNightHorizon.rgb * 0.85 + uNightZenith.rgb * 0.75;
            vec3 amb = mix(nightAmb, uSkyAmbient.rgb * 0.85 + uSunColor.rgb * uSunIntensity * 0.06, uDayFactor);
            float jitter = hash13(vec3(gl_FragCoord.xy, uTime));
            vec4 cl = askaCloudMarch(ro, d, uSunDir, sunCol, amb, jitter);
            // Дымка у горизонта: дальние облака сливаются с атмосферой,
            // иначе силуэт слоя обрывается резкой линией.
            float fade = smoothstep(0.02, 0.28, h);
            col = mix(col, cl.rgb, cl.a * fade);
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(640, 48, 28), material);
    this.mesh.name = 'sky-dome';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
  }

  /** Следование за камерой + мерцание звёзд */
  /** Качество облаков: 0 — выкл, 1 — низкое (CI/слабая GPU), 2 — высокое */
  setCloudQuality(level: number): void {
    if (level <= 0) {
      this.uniforms.uCloudsEnabled.value = 0;
      return;
    }
    this.uniforms.uCloudsEnabled.value = 1;
    this.uniforms.uCloudSteps.value = level >= 2 ? 14 : 6;
    this.uniforms.uCloudErosion.value = level >= 2 ? 0.55 : 0.38;
  }

  /** Подстройка формы облаков (в том числе из URL для отладки) */
  setWeatherCloudCoverage(coverage: number, dt = 0.1): void {
    const target = Math.max(0.12, Math.min(0.90, coverage));
    const current = this.uniforms.uCloudCoverage.value as number;
    this.uniforms.uCloudCoverage.value = current + (target - current) * Math.min(1, Math.max(0, dt) * 0.35);
  }

  setCloudTuning(t: { base?: number; top?: number; coverage?: number; density?: number; scale?: number }): void {
    if (Number.isFinite(t.base)) this.uniforms.uCloudBase.value = t.base;
    if (Number.isFinite(t.top)) this.uniforms.uCloudTop.value = t.top;
    if (Number.isFinite(t.coverage)) this.uniforms.uCloudCoverage.value = t.coverage;
    if (Number.isFinite(t.density)) this.uniforms.uCloudDensity.value = t.density;
    if (Number.isFinite(t.scale)) this.uniforms.uCloudScale.value = t.scale;
  }

  update(cameraPosition: THREE.Vector3, time: number): void {
    this.mesh.position.copy(cameraPosition);
    this.uniforms.uTime.value = time;
    // Облака дрейфуют тем быстрее, чем сильнее ветер — тот же WindState.
    // Свои часы: копим приращение, а не берём абсолютное elapsed — иначе при
    // смене скорости облака «прыгают» на накопленную разницу.
    const prevTime = this.lastTime;
    this.lastTime = time;
    const dt = prevTime > 0 && time >= prevTime ? time - prevTime : 0;
    const clock = (this.uniforms.uCloudClock.value as number) + dt * CLOUD_TIME_SCALE;
    this.uniforms.uCloudClock.value = clock;
    this.uniforms.uCloudTime.value = clock;
    if (this.windUniforms) {
      const w = this.windUniforms.uWindStrength.value;
      // Скорость подобрана по кадру: полный проход типичной тучи — 4–6 минут
      // (как в Valheim), а не секунды. Ветер её только слегка разгоняет.
      this.uniforms.uCloudSpeed.value = 0.55 + w * 0.45;
      const d = this.windUniforms.uWindDir.value;
      (this.uniforms.uCloudWind.value as THREE.Vector2).set(d.x, d.y);
    }
  }

  /** Прямой свет солнца — для освещения облаков (меняется в цикле суток) */
  setSunIntensity(v: number): void {
    this.uniforms.uSunIntensity.value = v;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
