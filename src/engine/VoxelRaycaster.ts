import * as THREE from 'three';

/**
 * DDA Raycasting по вокселям (Amanatides & Woo).
 * Дистанция по умолчанию — 8 блоков (как в Minecraft).
 *
 * Возвращает координаты блока под прицелом и нормаль грани,
 * по которой можно вычислить позицию для установки нового блока:
 *   placePos = hitPos + normal
 */
export interface VoxelHit {
  x: number;
  y: number;
  z: number;
  /** Нормаль грани, через которую луч вошёл в блок */
  nx: number;
  ny: number;
  nz: number;
  distance: number;
}

export function raycastVoxel(
  origin: THREE.Vector3,
  direction: THREE.Vector3,
  maxDistance: number,
  getBlock: (x: number, y: number, z: number) => number,
): VoxelHit | null {
  const dir = direction.clone().normalize();

  let x = Math.floor(origin.x);
  let y = Math.floor(origin.y);
  let z = Math.floor(origin.z);

  const stepX = dir.x > 0 ? 1 : -1;
  const stepY = dir.y > 0 ? 1 : -1;
  const stepZ = dir.z > 0 ? 1 : -1;

  const tDeltaX = dir.x !== 0 ? Math.abs(1 / dir.x) : Infinity;
  const tDeltaY = dir.y !== 0 ? Math.abs(1 / dir.y) : Infinity;
  const tDeltaZ = dir.z !== 0 ? Math.abs(1 / dir.z) : Infinity;

  let tMaxX =
    dir.x !== 0
      ? (dir.x > 0 ? x + 1 - origin.x : origin.x - x) * tDeltaX
      : Infinity;
  let tMaxY =
    dir.y !== 0
      ? (dir.y > 0 ? y + 1 - origin.y : origin.y - y) * tDeltaY
      : Infinity;
  let tMaxZ =
    dir.z !== 0
      ? (dir.z > 0 ? z + 1 - origin.z : origin.z - z) * tDeltaZ
      : Infinity;

  let nx = 0;
  let ny = 0;
  let nz = 0;
  let t = 0;

  // Проверяем стартовый воксель (камера внутри блока — редкий случай в полёте)
  if (getBlock(x, y, z) !== 0) {
    return { x, y, z, nx: 0, ny: 1, nz: 0, distance: 0 };
  }

  for (let i = 0; i < 256; i++) {
    // Шаг по оси с наименьшим tMax
    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      x += stepX;
      t = tMaxX;
      tMaxX += tDeltaX;
      nx = -stepX;
      ny = 0;
      nz = 0;
    } else if (tMaxY < tMaxZ) {
      y += stepY;
      t = tMaxY;
      tMaxY += tDeltaY;
      nx = 0;
      ny = -stepY;
      nz = 0;
    } else {
      z += stepZ;
      t = tMaxZ;
      tMaxZ += tDeltaZ;
      nx = 0;
      ny = 0;
      nz = -stepZ;
    }

    if (t > maxDistance) return null;

    if (getBlock(x, y, z) !== 0) {
      return { x, y, z, nx, ny, nz, distance: t };
    }
  }

  return null;
}
