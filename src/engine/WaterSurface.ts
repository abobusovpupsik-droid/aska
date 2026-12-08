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
varying float vWet;
varying float vGradX;
varying float vGradZ;
varying float vDepth;
varying float vEta;
varying vec3 vWorldPos;

void main() {
  if (vWet < 0.5) discard;
  float gAbs = length(vec2(vGradX, vGradZ));
  // Нормаль сильно реагирует на градиент волны — блик и кольца читаются издалека
  vec3 n = normalize(vec3(-vGradX * 6.5, 1.0, -vGradZ * 6.5));
  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  float ndv = clamp(dot(n, viewDir), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, 3.0) * 0.85 + 0.15;

  // База: глубже → темнее бирюза
  vec3 deep = vec3(0.043, 0.155, 0.235);
  vec3 shallow = vec3(0.13, 0.42, 0.52);
  vec3 waterCol = mix(shallow, deep, clamp(vDepth / 4.0, 0.0, 1.0));
  vec3 col = mix(waterCol, uSkyColor, fresnel * 0.72);

  // Солнечный блик (Blinn-Phong по нормали волны)
  vec3 halfV = normalize(viewDir + uSunDir);
  float ndh = clamp(dot(n, halfV), 0.0, 1.0);
  float spec = pow(ndh, 220.0) * 1.6 + pow(ndh, 36.0) * 0.22;
  col += uSunColor * (spec * uSunIntensity);

  // Мерцание искр на гребнях (детерминированный узор, бежит по времени)
  float spark = sin(vWorldPos.x * 12.9898 + vWorldPos.z * 78.233 + uTime * 2.1) * 43758.5453;
  spark = fract(spark);
  float crest = clamp(gAbs * 3.2, 0.0, 1.0);
  col += vec3(0.9, 0.97, 1.0) * step(0.985 - crest * 0.06, spark) * (0.35 + crest);

  // Пена: и по склонам (gAbs), и по энергетическому ядру (|η|) — кольцо читается целиком
  float foamSlope = smoothstep(0.018, 0.055, gAbs);
  float foamCore = smoothstep(0.10, 0.26, abs(vEta));
  float foam = clamp(max(foamSlope, foamCore * 0.85), 0.0, 1.0);
  col = mix(col, vec3(0.88, 0.94, 0.96), foam * 0.8);

  // Высотный туман — тот же закон, что у мира
  float dist = length(vWorldPos - cameraPosition);
  float heightFactor = clamp(exp(-(vWorldPos.y - uFogBaseY) / uFogHeight), uFogMin, 1.0);
  float transmit = exp(-uFogBeta * dist * heightFactor);
  vec3 air = mix(uNightFog, uSkyColor, 1.0 - uNightFactor * 0.82);
  col = col * transmit + air * mix(0.25, 1.0, heightFactor) * (1.0 - transmit);

  gl_FragColor = vec4(col, 0.78);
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
  private material: THREE.ShaderMaterial;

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
