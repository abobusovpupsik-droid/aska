import * as THREE from 'three';

/**
 * Небесный купол ASKA: инвертированная сфера, следит за камерой.
 * Градиент зенит→горизонт (Rayleigh-подобный pow), диск солнца + гало,
 * диск луны, процедурные звёзды ночью. Принимает общие lighting-uniforms
 * (uSunDir/uMoonDir/uNightFactor/uFogColor) — палитру обновляет Game.
 */
export class SkyDome {
  readonly mesh: THREE.Mesh;
  private uniforms: Record<string, THREE.IUniform>;

  constructor(lightingUniforms: {
    uSunDir: { value: THREE.Vector3 };
    uMoonDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
    uMoonColor: { value: THREE.Color };
    uNightFactor: { value: number };
    uFogColor: { value: THREE.Color };
  }) {
    this.uniforms = {
      uSunDir: lightingUniforms.uSunDir,
      uMoonDir: lightingUniforms.uMoonDir,
      uSunColor: lightingUniforms.uSunColor,
      uMoonColor: lightingUniforms.uMoonColor,
      uNightFactor: lightingUniforms.uNightFactor,
      uFogColor: lightingUniforms.uFogColor,
      uZenith: { value: new THREE.Color(0x33689e) },
      uHorizon: { value: new THREE.Color(0xa9c6de) },
      uGround: { value: new THREE.Color(0x1c2126) },
      uTime: { value: 0 },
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
        uniform float uNightFactor;
        uniform float uTime;
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uGround;
        uniform vec3 uFogColor;

        float hash13(vec3 p) {
          p = fract(p * 443.8975);
          p += dot(p, p.yzx + 19.19);
          return fract((p.x + p.y) * p.z);
        }

        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;

          // Градиент неба
          vec3 col;
          if (h >= 0.0) {
            col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.58));
          } else {
            col = mix(uHorizon, uGround, pow(clamp(-h * 2.2, 0.0, 1.0), 0.7));
          }

          // Горизонтная дымка к туману (склейка с далью мира)
          float haze = pow(clamp(1.0 - abs(h) * 3.4, 0.0, 1.0), 3.0);
          col = mix(col, uFogColor, haze * 0.72);

          float sunDot = dot(d, uSunDir);
          // Солнечный диск (чуть крупнее реального — читается на UHD) + гало
          float sunDisk = smoothstep(0.99855, 0.99915, sunDot);
          float sunHalo = pow(max(sunDot, 0.0), 350.0) * 1.5
                        + pow(max(sunDot, 0.0), 24.0) * 0.16;
          col += uSunColor * (sunDisk * 2.6 + sunHalo);

          // Лунный диск
          float moonDot = dot(d, uMoonDir);
          float moonDisk = smoothstep(0.99935, 0.99975, moonDot);
          float moonHalo = pow(max(moonDot, 0.0), 800.0) * 1.1;
          col += uMoonColor * (moonDisk * 1.6 + moonHalo) * (0.35 + 0.65 * uNightFactor);

          // Звёзды (только ночью и над горизонтом)
          if (uNightFactor > 0.08 && h > -0.08) {
            vec3 cell = floor(d * 170.0);
            float h0 = hash13(cell);
            if (h0 > 0.9945) {
              vec3 center = cell + 0.5;
              float dist = length(d * 170.0 - center);
              float twinkle = 0.72 + 0.28 * sin(uTime * 2.1 + h0 * 97.0);
              float star = smoothstep(0.42, 0.05, dist) * twinkle;
              float brightness = (h0 - 0.9945) * 145.0;
              col += vec3(0.86, 0.9, 1.0) * star * brightness * uNightFactor * smoothstep(-0.08, 0.25, h);
            }
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(640, 32, 18), material);
    this.mesh.name = 'sky-dome';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
  }

  /** Подгонка палитры под время суток + следование за камерой */
  update(cameraPosition: THREE.Vector3, zenith: THREE.Color, horizon: THREE.Color, fogColor: THREE.Color, time: number): void {
    this.mesh.position.copy(cameraPosition);
    (this.uniforms.uZenith.value as THREE.Color).copy(zenith);
    (this.uniforms.uHorizon.value as THREE.Color).copy(horizon);
    (this.uniforms.uFogColor.value as THREE.Color).copy(fogColor);
    this.uniforms.uTime.value = time;
  }
}
