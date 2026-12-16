/**
 * Fixed-capacity, deterministic Sakura petal pool (Phase 5.4.5).
 *
 * The pool is independent from WeatherParticles: 192 instanced cutout-style
 * petals in one draw call, camera-relative and deterministically recycled.
 * It becomes invisible/count=0 outside Asian regions, at low quality, or when
 * VFX are explicitly disabled. No per-frame geometry/material allocation.
 */
import * as THREE from 'three';
import { hash2D } from '../world/noise';

export interface PetalWind {
  wind: readonly [number, number];
  windStrength: number;
}

export class SakuraPetals {
  static readonly CAPACITY = 192;
  private static readonly RADIUS = 18;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.MeshBasicMaterial;
  readonly mesh: THREE.InstancedMesh;
  private readonly ages = new Float32Array(SakuraPetals.CAPACITY);
  private readonly lifetimes = new Float32Array(SakuraPetals.CAPACITY);
  private readonly x = new Float32Array(SakuraPetals.CAPACITY);
  private readonly y = new Float32Array(SakuraPetals.CAPACITY);
  private readonly z = new Float32Array(SakuraPetals.CAPACITY);
  private readonly yaw = new Float32Array(SakuraPetals.CAPACITY);
  private readonly roll = new Float32Array(SakuraPetals.CAPACITY);
  private readonly scale = new Float32Array(SakuraPetals.CAPACITY);
  private readonly cycles = new Uint32Array(SakuraPetals.CAPACITY);
  private readonly dummy = new THREE.Object3D();
  private seed: number;
  private elapsed = 0;
  private active = false;
  private disposed = false;

  constructor(scene: THREE.Scene, seed: number) {
    this.seed = seed | 0;
    const shape = new THREE.Shape();
    shape.moveTo(0, -0.5);
    shape.bezierCurveTo(-0.48, -0.34, -0.52, 0.30, 0, 0.5);
    shape.bezierCurveTo(0.52, 0.30, 0.48, -0.34, 0, -0.5);
    this.geometry = new THREE.ShapeGeometry(shape, 6);
    this.material = new THREE.MeshBasicMaterial({
      color: 0xf4b9d0,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, SakuraPetals.CAPACITY);
    this.mesh.name = 'sakura-petals';
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.renderOrder = 4;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.mesh);
  }

  get capacity(): number { return SakuraPetals.CAPACITY; }
  get liveCount(): number { return this.mesh.count; }
  get enabled(): boolean { return this.active && this.mesh.visible && this.mesh.count > 0; }

  setSeed(seed: number): void {
    if ((seed | 0) === this.seed) return;
    this.seed = seed | 0;
    this.active = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  private recycle(i: number, camera: THREE.Vector3): void {
    const cycle = ++this.cycles[i];
    const salt = this.seed ^ (0x5A4B + i * 131 + cycle * 977);
    const a = hash2D(i * 3 + cycle, cycle * 5 + 1, salt);
    const b = hash2D(i * 7 + cycle * 11, cycle * 13 + 2, salt ^ 0x137);
    const c = hash2D(i * 17 + cycle * 19, cycle * 23 + 3, salt ^ 0x2A1);
    this.x[i] = camera.x + (a * 2 - 1) * SakuraPetals.RADIUS;
    this.y[i] = camera.y - 4 + b * 13;
    this.z[i] = camera.z + (c * 2 - 1) * SakuraPetals.RADIUS;
    this.ages[i] = 0;
    this.lifetimes[i] = 4.5 + hash2D(i + cycle * 29, 37, salt ^ 0x713) * 5.5;
    this.yaw[i] = hash2D(i + cycle, 41, salt ^ 0x91) * Math.PI * 2;
    this.roll[i] = hash2D(i * 5 + cycle, 43, salt ^ 0xB7) * Math.PI * 2;
    this.scale[i] = 0.12 + hash2D(i * 9 + cycle, 47, salt ^ 0xC3) * 0.10;
  }

  /**
   * Update the bounded pool. `asianWeight` is the independent regional mask;
   * low-tier/off VFX hides the pool rather than allocating/discarding geometry.
   */
  update(
    dt: number,
    camera: THREE.Vector3,
    wind: PetalWind,
    asianWeight: number,
    vfxEnabled: boolean,
  ): void {
    if (this.disposed) return;
    const shouldRun = vfxEnabled && asianWeight >= 0.5;
    if (!shouldRun) {
      this.active = false;
      this.mesh.visible = false;
      this.mesh.count = 0;
      return;
    }
    if (!this.active) {
      for (let i = 0; i < SakuraPetals.CAPACITY; i++) this.recycle(i, camera);
      this.active = true;
    }

    const step = Math.min(0.1, Math.max(0, Number.isFinite(dt) ? dt : 0));
    this.elapsed += step;
    const wx = wind.wind[0] * wind.windStrength;
    const wz = wind.wind[1] * wind.windStrength;
    for (let i = 0; i < SakuraPetals.CAPACITY; i++) {
      this.ages[i] += step;
      this.x[i] += (wx * 0.34 + Math.sin(this.elapsed * 1.7 + i * 0.71) * 0.16) * step;
      this.y[i] -= (0.32 + hash2D(i, 53, this.seed ^ 0xD31) * 0.38) * step;
      this.z[i] += (wz * 0.34 + Math.cos(this.elapsed * 1.3 + i * 0.47) * 0.13) * step;
      if (
        this.ages[i] >= this.lifetimes[i]
        || this.y[i] < camera.y - 6
        || Math.abs(this.x[i] - camera.x) > SakuraPetals.RADIUS + 3
        || Math.abs(this.z[i] - camera.z) > SakuraPetals.RADIUS + 3
      ) {
        this.recycle(i, camera);
      }

      this.dummy.position.set(this.x[i], this.y[i], this.z[i]);
      this.yaw[i] += step * (0.7 + (i % 5) * 0.12);
      this.roll[i] += step * (0.35 + (i % 7) * 0.07);
      this.dummy.rotation.set(Math.sin(this.elapsed + i) * 0.65, this.yaw[i], this.roll[i]);
      this.dummy.scale.set(this.scale[i] * 1.25, this.scale[i], 1);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.count = SakuraPetals.CAPACITY;
    this.mesh.visible = true;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.active = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
