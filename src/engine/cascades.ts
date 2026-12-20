import * as THREE from 'three';
import { LIGHTING } from './LightingConfig';

/**
 * Каскадные тени (CSM-lite) для ASKA.
 *
 * Два каскада: 0–SPLIT и SPLIT–FAR блоков от камеры.
 * Для каждого каскада строится AABB восьми углов усечённого конуса в мировых
 * координатах, проецируется на оси солнца, расширяется до размеров текселя
 * (texel-snapping — устраняет «плавание» теней при движении камеры),
 * и направляющий свет (DirectionalLight, intensity 0 — только рендер карты
 * глубины) выставляется по осям.
 *
 * Матрицы shadow.matrix (NDC→[0,1] + proj*view) читаются материалами напрямую.
 */

const UP_Y = new THREE.Vector3(0, 1, 0);
const UP_X = new THREE.Vector3(1, 0, 0);

export interface CascadeSpec {
  /** Дальний план каскада, блоков */
  split: number;
  /** Разрешение карты теней */
  mapSize: number;
  /** Триггер для шейдера: far plane в единицах мира (для выбора каскада) */
}

export const CASCADES: CascadeSpec[] = [
  { split: LIGHTING.shadows.split, mapSize: LIGHTING.shadows.cascade0 },
  { split: 128, mapSize: LIGHTING.shadows.cascade1 },
];

export class SunCascades {
  readonly lights: THREE.DirectionalLight[] = [];

  private planes: [number, number][] = [
    [0.1, CASCADES[0].split],
    [CASCADES[0].split, CASCADES[1].split],
  ];

  constructor() {
    for (let i = 0; i < CASCADES.length; i++) {
      const light = new THREE.DirectionalLight(0xffffff, 0);
      light.castShadow = true;
      light.shadow.mapSize.set(CASCADES[i].mapSize, CASCADES[i].mapSize);
      light.shadow.camera.near = 1;
      light.shadow.camera.far = 500;
      light.shadow.bias = -0.0002;
      // normalBias реализуем в шейдере (смещение по мировой нормали),
      // здесь — 0, чтобы не удваивать смещение.
      light.shadow.normalBias = 0;
      light.shadow.intensity = 1; // влияние на сцену нулевое (intensity света = 0)
      this.lights.push(light);
    }
  }

  /** Apply one preset's map size and active cascade count, dropping stale GPU targets. */
  setShadowQuality(mapSize: number, cascadeCount: 0 | 1 | 2): void {
    const size = Math.max(1, Math.floor(mapSize));
    for (let i = 0; i < this.lights.length; i++) {
      const light = this.lights[i];
      light.castShadow = i < cascadeCount;
      light.shadow.mapSize.set(size, size);
      light.shadow.map?.dispose();
      light.shadow.map = null;
    }
  }

  /** Добавляет оба света (и их target) в сцену */
  addToScene(scene: THREE.Scene): void {
    for (const light of this.lights) {
      scene.add(light);
      scene.add(light.target);
    }
  }

  /**
   * Обновляет позиции каскадов по текущей камере и направлению солнца.
   * Вызывается каждый кадр до render().
   */
  update(camera: THREE.PerspectiveCamera, sunDir: THREE.Vector3): void {
    camera.updateMatrixWorld();

    // Оси света
    // Матрица взгляда three: z = normalize(eye - target) = sunDir (камера светит вдоль -sunDir)
    const zAxis = sunDir.clone().normalize();
    // right = normalize(cross(up, zAxis)); выбираем up так, чтобы не было вырождения
    const up = Math.abs(sunDir.y) > 0.95 ? UP_X : UP_Y;
    const xAxis = new THREE.Vector3().crossVectors(up, zAxis).normalize();
    const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();

    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));

    for (let i = 0; i < this.lights.length; i++) {
      const [near, far] = this.planes[i];
      // Texel snapping must use the active preset's actual map size, not the
      // hard-coded module defaults (4096/2048), or Low gets unstable shadow texels.
      const mapSize = Math.max(1, this.lights[i].shadow.mapSize.x);

      // Углы среза конуса видимости в camera-space → world-space
      const corners = this.frustumSliceCorners(camera, near, far, tanHalfFov);

      // AABB в осях света
      let minX = Infinity, maxX = -Infinity;
      let minY = Infinity, maxY = -Infinity;
      let minZ = Infinity, maxZ = -Infinity;
      for (const c of corners) {
        const x = c.dot(xAxis);
        const y = c.dot(yAxis);
        const z = c.dot(zAxis);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }

      // Texel snapping: расширяем границы до сетки текселей —
      // тени не «плывут» при движении камеры
      const texelX = (maxX - minX) / mapSize;
      const texelY = (maxY - minY) / mapSize;
      minX = Math.floor(minX / texelX) * texelX;
      maxX = Math.ceil(maxX / texelX) * texelX;
      minY = Math.floor(minY / texelY) * texelY;
      maxY = Math.ceil(maxY / texelY) * texelY;

      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;
      const cz = (minZ + maxZ) * 0.5;

      // Центр среза в world-space (оси ортонормированы)
      const center = new THREE.Vector3()
        .addScaledVector(xAxis, cx)
        .addScaledVector(yAxis, cy)
        .addScaledVector(zAxis, cz);

      const halfW = (maxX - minX) * 0.5;
      const halfH = (maxY - minY) * 0.5;
      const depth = maxZ - minZ;

      const light = this.lights[i];
      const dist = depth * 0.5 + 60;
      light.position.copy(center).addScaledVector(sunDir, dist);
      light.target.position.copy(center);
      light.target.updateMatrixWorld();
      light.updateMatrixWorld();

      const cam = light.shadow.camera as THREE.OrthographicCamera;
      cam.left = -halfW;
      cam.right = halfW;
      cam.top = halfH;
      cam.bottom = -halfH;
      cam.near = Math.max(1, dist - depth * 0.5 - 30);
      cam.far = dist + depth * 0.5 + 30;
      cam.updateProjectionMatrix();
    }
  }

  private frustumSliceCorners(
    camera: THREE.PerspectiveCamera,
    near: number,
    far: number,
    tanHalfFov: number,
  ): THREE.Vector3[] {
    const corners: THREE.Vector3[] = [];
    for (const z of [near, far]) {
      const halfH = tanHalfFov * z;
      const halfW = halfH * camera.aspect;
      for (const sy of [-1, 1]) {
        for (const sx of [-1, 1]) {
          const v = new THREE.Vector3(sx * halfW, sy * halfH, -z);
          v.applyMatrix4(camera.matrixWorld);
          corners.push(v);
        }
      }
    }
    return corners;
  }
}
