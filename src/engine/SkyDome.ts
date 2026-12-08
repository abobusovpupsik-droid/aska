import * as THREE from 'three';
import { PREETHAM_GLSL } from './preetham.glsl';
import { HOSEK_GLSL } from './hosekWilkie.glsl';
import { LIGHTING } from './LightingConfig';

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
export class SkyDome {
  readonly mesh: THREE.Mesh;
  private uniforms: Record<string, THREE.IUniform>;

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
  }) {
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
      uNightZenith: { value: new THREE.Color(LIGHTING.sky.nightZenith) },
      uNightHorizon: { value: new THREE.Color(LIGHTING.sky.nightHorizon) },
      uNightGround: { value: new THREE.Color(LIGHTING.sky.nightGround) },
    };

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
              nightSky += vec3(0.86, 0.9, 1.0) * star * brightness * smoothstep(-0.08, 0.25, h);
            }
          }

          // ============ СМЕШЕНИЕ ДЕНЬ/НОЧЬ ============
          vec3 col = mix(nightSky, daySky, uDayFactor);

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
  update(cameraPosition: THREE.Vector3, time: number): void {
    this.mesh.position.copy(cameraPosition);
    this.uniforms.uTime.value = time;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
