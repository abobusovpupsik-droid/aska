import * as THREE from 'three';
import { CHUNK_SIZE } from '../utils/constants';
import { BlockId, isOpaque, tileForFace } from './BlockRegistry';
import type { TileName } from './atlasLayout';
import type { VolumeLike } from './volume';
import { volIndex, worldX, worldZ, worldY } from './volume';

/**
 * Naive Mesher (Шаг 4): Naive + Face Culling + Vertex AO + per-vertex свет.
 *
 * Шейдинг на вершину:
 *   color = AO(level) × dirShade         — мягкие тёмные уголки (0.42..1.0)
 *   aLight = vec2(sky/15, block/15)      — добавлено в шейдер через onBeforeCompile
 *
 * AO: для каждой вершины грани — 3 соседа в плоскости грани со стороны
 * открытой грани (боковой-1, боковой-2, диагональ). Если закрыты оба
 * боковых — глухой угол → 0. Иначе 3 − (s1 + s2 + d).
 * Если на диагонали AO тензорин больше по поперечному развороту квада —
 * порядок индексов меняется на обратный (убирает «бабочку» на кваде).
 *
 * Per-vertex свет: max из тех же трёх соседних air-клеток (sky и block
 * каналы по отдельности) → плавные градиенты у входов в пещеры и у Glowrock.
 *
 * buildSliceArrays — чистая функция (без DOM/THREE-объектов): используется
 * из Web Worker, main thread (синхронный ремешинг) и Node-тестами.
 */

interface FaceDef {
  dir: [number, number, number];
  /** 4 угла грани (локальные координаты куба 0..1) */
  corners: [number, number, number][];
  uvs: [number, number][];
  shade: number;
}

const FACES: FaceDef[] = [
  {
    dir: [-1, 0, 0],
    corners: [
      [0, 1, 0],
      [0, 0, 0],
      [0, 1, 1],
      [0, 0, 1],
    ],
    uvs: [
      [0, 0],
      [0, 1],
      [1, 0],
      [1, 1],
    ],
    shade: 0.72,
  },
  {
    dir: [1, 0, 0],
    corners: [
      [1, 1, 1],
      [1, 0, 1],
      [1, 1, 0],
      [1, 0, 0],
    ],
    uvs: [
      [1, 0],
      [1, 1],
      [0, 0],
      [0, 1],
    ],
    shade: 0.72,
  },
  {
    dir: [0, -1, 0],
    corners: [
      [1, 0, 1],
      [0, 0, 1],
      [1, 0, 0],
      [0, 0, 0],
    ],
    uvs: [
      [1, 1],
      [0, 1],
      [1, 0],
      [0, 0],
    ],
    shade: 0.5,
  },
  {
    dir: [0, 1, 0],
    corners: [
      [0, 1, 1],
      [1, 1, 1],
      [0, 1, 0],
      [1, 1, 0],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ],
    shade: 1.0,
  },
  {
    dir: [0, 0, -1],
    corners: [
      [1, 0, 0],
      [0, 0, 0],
      [1, 1, 0],
      [0, 1, 0],
    ],
    uvs: [
      [1, 1],
      [0, 1],
      [1, 0],
      [0, 0],
    ],
    shade: 0.85,
  },
  {
    dir: [0, 0, 1],
    corners: [
      [0, 0, 1],
      [1, 0, 1],
      [0, 1, 1],
      [1, 1, 1],
    ],
    uvs: [
      [0, 1],
      [1, 1],
      [0, 0],
      [1, 0],
    ],
    shade: 0.85,
  },
];

const AO_TABLE = [0.42, 0.65, 0.85, 1.0] as const;

export interface ChunkArrays {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  uvs: Float32Array;
  /** Пер-вершинно vec2: (sky/15, block/15) */
  light: Float32Array;
  indices: Uint16Array | Uint32Array;
}

export type AtlasUvFn = (name: TileName) => { u0: number; v0: number; u1: number; v1: number };

/** Окклюзия ячейки паддинга (непрозрачный блок = 1) */
function occluded(v: VolumeLike, px: number, gy: number, pz: number): number {
  if (px < 0 || px >= v.P || gy < 0 || gy >= v.H || pz < 0 || pz >= v.P) return 0;
  return isOpaque(v.voxels[volIndex(v, px, gy, pz)]) ? 1 : 0;
}

function skyCell(v: VolumeLike, px: number, gy: number, pz: number): number {
  if (px < 0 || px >= v.P || gy < 0 || gy >= v.H || pz < 0 || pz >= v.P) return 15;
  return v.sky[volIndex(v, px, gy, pz)];
}

function blockCell(v: VolumeLike, px: number, gy: number, pz: number): number {
  if (px < 0 || px >= v.P || gy < 0 || gy >= v.H || pz < 0 || pz >= v.P) return 0;
  return v.block[volIndex(v, px, gy, pz)];
}

/**
 * Мешит срез 32³ (cy = 0|1) из паддинг-колонны.
 * Возвращает null, если видимых граней нет (например, полностью воздух).
 */
export function buildSliceArrays(
  volume: VolumeLike,
  cy: number,
  atlasUv: AtlasUvFn,
): ChunkArrays | null {
  const P = volume.P;
  const gy0 = cy * CHUNK_SIZE + 1; // паддинг: срез cy=0 → gy 1..32

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const light: number[] = [];
  const indices: number[] = [];

  for (let y = 0; y < CHUNK_SIZE; y++) {
    const gy = gy0 + y;
    for (let z = 0; z < CHUNK_SIZE; z++) {
      const pz = z + 1;
      for (let x = 0; x < CHUNK_SIZE; x++) {
        const px = x + 1;
        const id = volume.voxels[volIndex(volume, px, gy, pz)];
        if (id === BlockId.Air || id === BlockId.Water) continue; // вода — отдельным проходом (buildFluidArrays)

        const wx = worldX(volume, px);
        const wy = worldY(gy);
        const wz = worldZ(volume, pz);

        for (const face of FACES) {
          const dir = face.dir;
          const qx = px + dir[0];
          const qy = gy + dir[1];
          const qz = pz + dir[2];
          // Face culling: непрозрачный сосед скрывает грань
          if (occluded(volume, qx, qy, qz) === 1) continue;

          const roleY = dir[1] as -1 | 0 | 1;
          const tile = tileForFace(id, roleY === 0 ? null : roleY);
          const rect = atlasUv(tile);

          // Два варьирующихся оси грани и знаки у каждого угла
          const nAxis = dir[0] !== 0 ? 0 : dir[1] !== 0 ? 1 : 2;
          const axes = [0, 1, 2].filter((a) => a !== nAxis);

          // AO и свет для 4 углов
          const ao: number[] = [0, 0, 0, 0];
          const skyL: number[] = [0, 0, 0, 0];
          const blockL: number[] = [0, 0, 0, 0];

          for (let i = 0; i < 4; i++) {
            const corner = face.corners[i];
            // Смещения к сторонам от открытой ячейки (qx,qy,qz) к углу
            const offs = axes.map((a) => (corner[a] === 0 ? -1 : 1));
            const s1: [number, number, number] = [0, 0, 0];
            const s2: [number, number, number] = [0, 0, 0];
            s1[axes[0]] = offs[0];
            s2[axes[1]] = offs[1];
            const d: [number, number, number] = [s1[0] + s2[0], s1[1] + s2[1], s1[2] + s2[2]];

            const o1 = occluded(volume, qx + s1[0], qy + s1[1], qz + s1[2]);
            const o2 = occluded(volume, qx + s2[0], qy + s2[1], qz + s2[2]);
            const od = occluded(volume, qx + d[0], qy + d[1], qz + d[2]);
            ao[i] = o1 === 1 && o2 === 1 ? 0 : 3 - (o1 + o2 + od);

            skyL[i] = Math.max(
              skyCell(volume, qx + s1[0], qy + s1[1], qz + s1[2]),
              skyCell(volume, qx + s2[0], qy + s2[1], qz + s2[2]),
              skyCell(volume, qx + d[0], qy + d[1], qz + d[2]),
            );
            blockL[i] = Math.max(
              blockCell(volume, qx + s1[0], qy + s1[1], qz + s1[2]),
              blockCell(volume, qx + s2[0], qy + s2[1], qz + s2[2]),
              blockCell(volume, qx + d[0], qy + d[1], qz + d[2]),
            );
          }

          const ndx = positions.length / 3;
          for (let i = 0; i < 4; i++) {
            const corner = face.corners[i];
            positions.push(wx + corner[0], wy + corner[1], wz + corner[2]);
            normals.push(dir[0], dir[1], dir[2]);
            const aoMul = AO_TABLE[ao[i]] * face.shade;
            colors.push(aoMul, aoMul, aoMul);
            const [lu, lv] = face.uvs[i];
            uvs.push(rect.u0 + (rect.u1 - rect.u0) * lu, rect.v0 + (rect.v1 - rect.v0) * lv);
            light.push(skyL[i] / 15, blockL[i] / 15);
          }

          // Разворот квада, чтобы AO-градиент шёл вдоль «светлой» диагонали
          if (ao[1] + ao[2] > ao[0] + ao[3]) {
            indices.push(ndx, ndx + 1, ndx + 3, ndx, ndx + 3, ndx + 2);
          } else {
            indices.push(ndx, ndx + 1, ndx + 2, ndx + 2, ndx + 1, ndx + 3);
          }
        }
      }
    }
  }

  if (indices.length === 0) return null;

  const vertCount = positions.length / 3;
  const IndexArray = vertCount > 65535 ? Uint32Array : Uint16Array;

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    uvs: new Float32Array(uvs),
    light: new Float32Array(light),
    indices: new IndexArray(indices),
  };
}

/**
 * Жидкостной проход: вода рендерится ОТДЕЛЬНЫМ мешем (полупрозрачный
 * MeshStandardMaterial), чтобы не смешивать альфу с непрозрачным миром.
 *
 * Отличия от основного меша:
 *  - грань к воде скрыта; грань к непрозрачному соседу скрыта; иначе — рисуем;
 *  - AO нет (вода плоская) — только направленное затенение face.shade;
 *  - свет: sky/block от тех же трёх «соседних» ячеек (плавные градиенты у пещер);
 *  - верхняя грань на y+1 (полные блоки; высоты уровней и волны Герстнера — Подшаг Б-3.2).
 */
export function buildFluidArrays(
  volume: VolumeLike,
  cy: number,
  atlasUv: AtlasUvFn,
): ChunkArrays | null {
  const P = volume.P;
  const gy0 = cy * CHUNK_SIZE + 1;

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const light: number[] = [];
  const indices: number[] = [];

  const waterRect = atlasUv('water');

  for (let y = 0; y < CHUNK_SIZE; y++) {
    const gy = gy0 + y;
    for (let z = 0; z < CHUNK_SIZE; z++) {
      const pz = z + 1;
      for (let x = 0; x < CHUNK_SIZE; x++) {
        const px = x + 1;
        const id = volume.voxels[volIndex(volume, px, gy, pz)];
        if (id !== BlockId.Water) continue;

        const wx = worldX(volume, px);
        const wy = worldY(gy);
        const wz = worldZ(volume, pz);

        for (const face of FACES) {
          const dir = face.dir;
          const qx = px + dir[0];
          const qy = gy + dir[1];
          const qz = pz + dir[2];
          // Соседняя вода скрывает грань; непрозрачный сосед тоже скрывает (её не видно)
          const nId =
            qx < 0 || qx >= P || qy < 0 || qy >= volume.H || qz < 0 || qz >= P
              ? BlockId.Air
              : volume.voxels[volIndex(volume, qx, qy, qz)];
          if (nId === BlockId.Water) continue;
          if (isOpaque(nId)) continue;

          const nAxis = dir[0] !== 0 ? 0 : dir[1] !== 0 ? 1 : 2;
          const axes = [0, 1, 2].filter((a) => a !== nAxis);

          const nLight: number[] = [0, 0, 0, 0];
          const bLight: number[] = [0, 0, 0, 0];
          for (let i = 0; i < 4; i++) {
            const corner = face.corners[i];
            const offs = axes.map((a) => (corner[a] === 0 ? -1 : 1));
            const s1: [number, number, number] = [0, 0, 0];
            const s2: [number, number, number] = [0, 0, 0];
            s1[axes[0]] = offs[0];
            s2[axes[1]] = offs[1];
            const d: [number, number, number] = [s1[0] + s2[0], s1[1] + s2[1], s1[2] + s2[2]];
            nLight[i] = Math.max(
              skyCell(volume, qx + s1[0], qy + s1[1], qz + s1[2]),
              skyCell(volume, qx + s2[0], qy + s2[1], qz + s2[2]),
              skyCell(volume, qx + d[0], qy + d[1], qz + d[2]),
            );
            bLight[i] = Math.max(
              blockCell(volume, qx + s1[0], qy + s1[1], qz + s1[2]),
              blockCell(volume, qx + s2[0], qy + s2[1], qz + s2[2]),
              blockCell(volume, qx + d[0], qy + d[1], qz + d[2]),
            );
          }

          const ndx = positions.length / 3;
          for (let i = 0; i < 4; i++) {
            const corner = face.corners[i];
            positions.push(wx + corner[0], wy + corner[1], wz + corner[2]);
            normals.push(dir[0], dir[1], dir[2]);
            colors.push(face.shade, face.shade, face.shade);
            const [lu, lv] = face.uvs[i];
            uvs.push(
              waterRect.u0 + (waterRect.u1 - waterRect.u0) * lu,
              waterRect.v0 + (waterRect.v1 - waterRect.v0) * lv,
            );
            light.push(nLight[i] / 15, bLight[i] / 15);
          }
          indices.push(ndx, ndx + 1, ndx + 2, ndx + 2, ndx + 1, ndx + 3);
        }
      }
    }
  }

  if (indices.length === 0) return null;

  const vertCount = positions.length / 3;
  const IndexArray = vertCount > 65535 ? Uint32Array : Uint16Array;

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    uvs: new Float32Array(uvs),
    light: new Float32Array(light),
    indices: new IndexArray(indices),
  };
}

export function arraysToGeometry(arrays: ChunkArrays): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(arrays.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(arrays.normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(arrays.colors, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(arrays.uvs, 2));
  geometry.setAttribute('aLight', new THREE.BufferAttribute(arrays.light, 2));
  geometry.setIndex(new THREE.BufferAttribute(arrays.indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}
