/**
 * VolumeLike — общий контракт 34×66 «паддинг-колонны» для мешера и тестов.
 *
 * Координаты:
 * - Паддинг по горизонтали: px, pz ∈ [0, P); wx = originX + px − 1
 *   (px=0 — соседний блок слева от чанка, px=1..32 — чанк, px=33 — справа).
 * - По вертикали: gy ∈ [0, H); wy = gy − 1 (gy=0 — блок y=-1, срез cy=0 = y 0..31,
 *   срез cy=1 = y 32..63, gy=65 — блок y=64).
 * - Индекс: px + P*pz + P*P*gy
 */
export interface VolumeLike {
  readonly P: number;
  readonly H: number;
  readonly originX: number;
  readonly originZ: number;
  readonly voxels: Uint16Array;
  readonly sky: Uint8Array;
  readonly block: Uint8Array;
}

export const volIndex = (v: VolumeLike, px: number, gy: number, pz: number): number =>
  px + v.P * pz + v.P * v.P * gy;

export const inVolume = (v: VolumeLike, px: number, gy: number, pz: number): boolean =>
  px >= 0 && px < v.P && gy >= 0 && gy < v.H && pz >= 0 && pz < v.P;

export function voxelAt(v: VolumeLike, px: number, gy: number, pz: number): number {
  if (!inVolume(v, px, gy, pz)) return 0; // воздух за пределами — прозрачно
  return v.voxels[volIndex(v, px, gy, pz)];
}

export function skyAt(v: VolumeLike, px: number, gy: number, pz: number): number {
  if (!inVolume(v, px, gy, pz)) return 15; // небо над миром — полная яркость
  return v.sky[volIndex(v, px, gy, pz)];
}

export function blockLightAt(v: VolumeLike, px: number, gy: number, pz: number): number {
  if (!inVolume(v, px, gy, pz)) return 0;
  return v.block[volIndex(v, px, gy, pz)];
}

export const worldX = (v: VolumeLike, px: number): number => v.originX + px - 1;
export const worldZ = (v: VolumeLike, pz: number): number => v.originZ + pz - 1;
export const worldY = (gy: number): number => gy - 1;
