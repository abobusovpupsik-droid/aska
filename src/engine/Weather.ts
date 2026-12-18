import * as THREE from 'three';
import { isAboveSnowline } from '../world/biomes';

export type PrecipitationKind = 'none' | 'rain' | 'snow';

/** Complete deterministic, JSON-serializable weather sample for a world-time instant. */
export interface WeatherState {
  time: number;
  kind: PrecipitationKind;
  precipitation: number;
  temperature: number;
  humidity: number;
  fog: number;
  cloud: number;
  wind: [number, number];
  windStrength: number;
}

/**
 * Детерминированная погода с учётом биома и высоты.
 *
 * Правила осадков (после выбора интенсивности по влажности):
 *  - desert         → precip = 0 (нет осадков, только пыль/дымка визуально)
 *  - snowy          → snow (если precip > порог)
 *  - taiga          → snow если height выше world-space высоты снеговой линии, иначе rain
 *  - mountain       → snow если mountain > 0 И height выше снеговой линии, иначе rain
 *  - temperate      → rain (по умолчанию для тёплого влажного климата)
 *
 * `snowline` is a normalized coldness score; isAboveSnowline converts it to Y.
 * Порог снега по температуре: temp < 0.34. При temp >= 0.34 в тайге/горах —
 * дождь, даже если precip > 0.
 */
export interface BiomeClimate {
  temperature: number;
  humidity: number;
  primary: 'temperate' | 'taiga' | 'desert' | 'savanna';
  mountain: number;
  snowline: number;
  height: number;
}

const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));
const smooth = (x: number): number => { const t = clamp01(x); return t * t * (3 - 2 * t); };
const hash = (n: number, seed: number): number => {
  let x = (Math.imul(n | 0, 0x45d9f3b) ^ Math.imul(seed | 0, 0x27d4eb2d)) | 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
};

/** Pure weather timeline. Same seed, time and climate always returns byte-for-byte equivalent data. */
export function weatherAt(seed: number, timeSeconds: number, climate: BiomeClimate): WeatherState {
  const time = Math.max(0, Number.isFinite(timeSeconds) ? timeSeconds : 0);
  const temp = clamp01(climate.temperature), humidity = clamp01(climate.humidity);
  const primary = climate.primary, mountain = clamp01(climate.mountain), snowline = clamp01(climate.snowline), height = climate.height;
  const segmentLength = 180;
  const segment = Math.floor(time / segmentLength);
  const local = (time - segment * segmentLength) / segmentLength;
  const current = hash(segment, seed);
  const next = hash(segment + 1, seed);
  const wetTarget = smooth((humidity - 0.36) / 0.52);
  const chance = current;
  let precipitation = 0;
  if (chance < wetTarget * 0.72) {
    const peak = 0.28 + hash(segment + 17, seed) * 0.72;
    const envelope = smooth(local / 0.17) * (1 - smooth((local - 0.77) / 0.23));
    precipitation = clamp01(peak * envelope * (0.35 + humidity * 0.65));
  }
  // Пустыня: никаких осадков (снег/дождь). Только визуальная пыль/дымка.
  if (primary === 'desert') precipitation = 0;
  // Снег только в тайге (выше снеговой линии) и в горах (выше снеговой линии).
  // В саванне и пустыне снега нет. В смешанном лесу — только если mountain overlay.
  const aboveSnowline = isAboveSnowline(height, snowline);
  const isSnowCondition = (primary === 'taiga' && aboveSnowline)
    || (mountain > 0.05 && aboveSnowline);
  const kind: PrecipitationKind = precipitation < 0.025 ? 'none'
    : isSnowCondition && temp < 0.34 ? 'snow'
    : 'rain';
  const gust = 0.25 + 1.55 * hash(segment + 41, seed);
  const angle = hash(segment + 73, seed) * Math.PI * 2;
  const transition = smooth(local / 0.12) * (1 - smooth((local - 0.88) / 0.12));
  const windStrength = 0.28 + gust * (0.35 + transition * 0.65);
  const cloud = clamp01(0.16 + humidity * 0.54 + precipitation * 0.36 + (next - 0.5) * 0.12);
  const fog = clamp01(0.06 + humidity * 0.20 + precipitation * 0.40 + (kind === 'snow' ? precipitation * 0.16 : 0));
  return {
    time, kind, precipitation, temperature: temp, humidity,
    fog, cloud, wind: [Math.cos(angle), Math.sin(angle)], windStrength,
  };
}

/**
 * One bounded GPU point pool (single draw call). Positions are camera-relative,
 * deterministic, and recycled in a fixed cylinder; cost does not grow with time.
 */
export class WeatherParticles {
  static readonly CAPACITY = 1400;
  private readonly positions: Float32Array;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.PointsMaterial;
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private elapsed = 0;
  private readonly radius = 24;
  private readonly height = 22;

  constructor(scene: THREE.Scene, seed: number) {
    const n = WeatherParticles.CAPACITY;
    this.positions = new Float32Array(n * 3);
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setDrawRange(0, n);
    this.material = new THREE.PointsMaterial({ color: 0xd9e9f4, size: 0.075, transparent: true, opacity: 0, depthWrite: false, sizeAttenuation: true });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    // Initialize the fixed pool without random-number APIs.
    for (let i = 0; i < n; i++) {
      const k = i * 3;
      this.positions[k] = (hash(i * 3, seed) * 2 - 1) * this.radius;
      this.positions[k + 1] = hash(i * 3 + 1, seed) * this.height;
      this.positions[k + 2] = (hash(i * 3 + 2, seed) * 2 - 1) * this.radius;
    }
    this.geometry.attributes.position.needsUpdate = true;
    scene.add(this.points);
  }

  update(dt: number, camera: THREE.Vector3, state: WeatherState, enabled = true): void {
    const intensity = enabled ? clamp01(state.precipitation) : 0;
    const count = Math.floor(WeatherParticles.CAPACITY * intensity);
    this.geometry.setDrawRange(0, count);
    this.material.opacity = intensity <= 0.01 ? 0 : (state.kind === 'snow' ? 0.72 : 0.56) * Math.min(1, intensity * 1.5);
    this.material.color.set(state.kind === 'snow' ? 0xd7e5f0 : 0xa9c8e0);
    // Readable flakes/rain streak sprites on a 960×540 view; tiny 0.09-unit
    // snow points vanished at normal camera distances despite a full 1,400 pool.
    this.material.size = state.kind === 'snow' ? 0.28 : 0.11;
    this.points.visible = count > 0;
    if (!count) return;
    const delta = Math.min(0.1, Math.max(0, dt));
    this.elapsed += delta;
    const fall = state.kind === 'snow' ? 2.6 : 18.0;
    const wx = state.wind[0] * state.windStrength;
    const wz = state.wind[1] * state.windStrength;
    for (let i = 0; i < count; i++) {
      const k = i * 3;
      let x = this.positions[k] + wx * delta;
      let y = this.positions[k + 1] - fall * delta;
      let z = this.positions[k + 2] + wz * delta;
      if (x > this.radius) x -= this.radius * 2; else if (x < -this.radius) x += this.radius * 2;
      if (z > this.radius) z -= this.radius * 2; else if (z < -this.radius) z += this.radius * 2;
      if (y < 0) y += this.height;
      this.positions[k] = x; this.positions[k + 1] = y; this.positions[k + 2] = z;
    }
    this.points.position.set(camera.x, camera.y - this.height * 0.35, camera.z);
    this.geometry.attributes.position.needsUpdate = true;
  }

  dispose(): void { this.points.removeFromParent(); this.geometry.dispose(); this.material.dispose(); }
}
