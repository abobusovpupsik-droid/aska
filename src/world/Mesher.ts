import * as THREE from 'three';
import { CHUNK_SIZE } from '../utils/constants';
import {
  BlockId,
  isOpaque,
  isCutout,
  isLeaves,
  tileForFace,
  windWeight,
  isTintable,
  isCrossedPlant,
} from './BlockRegistry';
import { blockIdOf, isBerryReady } from './BlockState';
import type { TileName } from './atlasLayout';
import type { VolumeLike } from './volume';
import { volIndex, worldX, worldZ, worldY } from './volume';
import { plateStyle, hashPlate } from './leafPlates';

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
    shade: 0.86,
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
    shade: 0.86,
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
    shade: 0.62,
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
    shade: 0.92,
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
    shade: 0.92,
  },
];

// AO мягче прежнего [0.42, 0.65, 0.85, 1.0]: глубокий угол читался как дыра.
// Свет неба и так даёт «мягкую тень», AO должен только подчёркивать стык.
const AO_TABLE = [0.58, 0.76, 0.9, 1.0] as const;

/** 1 = regular climate tint, 2 = Grass (climate + Rainbow spectrum), 3 = Rainbow species spectrum. */
function tintMode(id: number): number {
  if (!isTintable(id)) return 0;
  if (id === BlockId.Grass) return 2;
  if (id === BlockId.LogRainbow || id === BlockId.LeavesRainbow) return 3;
  return 1;
}

export interface ChunkArraysExtras {
  /** 0..1 — высота точки вдоль растения (вес ветра) */
  wind: Float32Array;
  /** Объёмная нормаль листвы (от центра кроны) */
  leafNormal: Float32Array;
  /** 1 у листвы (нужно для транслюценции), 0 у прочего */
  flutter: Float32Array;
  /** 1 у блоков, тинтуемых цветом биома */
  tintable: Float32Array;
}

export interface ChunkArrays extends ChunkArraysExtras {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  uvs: Float32Array;
  /** Пер-вершинно vec2: (sky/15, block/15) */
  light: Float32Array;
  indices: Uint16Array | Uint32Array;
}

/** Метаданные деревьев, нужные мешеру: центры крон для объёмных нормалей. */
export interface CrownInfo {
  /** Центр ствола (мировые) */
  x: number;
  z: number;
  /** Уже с джиттером: смещение кроны от ствола */
  crownOffX: number;
  crownOffZ: number;
  crownCenterY: number;
  /** Радиус кроны — по нему нормализуется объёмная нормаль */
  crownR: number;
  /** Тип блока листвы этой породы */
  leaves: number;
}

/**
 * Ближайший центр кроны для вокселя листвы → объёмная нормаль.
 *
 * Зачем: если оставить нормаль грани, крона распадается на 6 плоскостей и
 * читается как куб. Если поставить сферическую нормаль от центра кроны —
 * крона превращается в гладкий бильярдный шар. Рабочее решение — смешать:
 * 80 % объёмной + 20 % грани (см. uLeafNormalMix в World.ts).
 */
function leafNormalAt(
  wx: number,
  wy: number,
  wz: number,
  crowns: CrownInfo[] | undefined,
): [number, number, number] {
  if (!crowns || crowns.length === 0) return [0, 1, 0];
  let best: CrownInfo | null = null;
  let bestD = Infinity;
  for (const c of crowns) {
    const dx = wx - (c.x + c.crownOffX);
    const dz = wz - (c.z + c.crownOffZ);
    const d = dx * dx + dz * dz;
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  if (!best) return [0, 1, 0];
  const nx = wx - (best.x + best.crownOffX);
  const ny = (wy - best.crownCenterY) * 0.85;
  const nz = wz - (best.z + best.crownOffZ);
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-4) return [0, 1, 0];
  return [nx / len, ny / len, nz / len];
}

export type AtlasUvFn = (name: TileName) => { u0: number; v0: number; u1: number; v1: number };

/** Окклюзия ячейки паддинга (непрозрачный блок = 1) */
function occluded(v: VolumeLike, px: number, gy: number, pz: number): number {
  if (px < 0 || px >= v.P || gy < 0 || gy >= v.H || pz < 0 || pz >= v.P) return 0;
  return isOpaque(blockIdOf(v.voxels[volIndex(v, px, gy, pz)])) ? 1 : 0;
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
  crowns?: CrownInfo[],
): ChunkArrays | null {
  const P = volume.P;
  const gy0 = cy * CHUNK_SIZE + 1; // паддинг: срез cy=0 → gy 1..32

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const light: number[] = [];
  const indices: number[] = [];
  const wind: number[] = [];
  const leafNormal: number[] = [];
  const flutter: number[] = [];
  const tintable: number[] = [];

  for (let y = 0; y < CHUNK_SIZE; y++) {
    const gy = gy0 + y;
    for (let z = 0; z < CHUNK_SIZE; z++) {
      const pz = z + 1;
      for (let x = 0; x < CHUNK_SIZE; x++) {
        const px = x + 1;
        const raw = volume.voxels[volIndex(volume, px, gy, pz)];
        const id = blockIdOf(raw);
        if (id === BlockId.Air || id === BlockId.Water) continue; // вода — отдельным проходом (buildFluidArrays)
        if (isCutout(id)) continue; // листва — отдельным проходом (buildLeavesArrays)

        const wx = worldX(volume, px);
        const wy = worldY(gy);
        const wz = worldZ(volume, pz);

        for (const face of FACES) {
          const dir = face.dir;
          const qx = px + dir[0];
          const qy = gy + dir[1];
          const qz = pz + dir[2];
          // Face culling: непрозрачный сосед скрывает грань.
          // ВАЖНО: cutout-сосед (листва) грань НЕ скрывает — иначе крона станет
          // полой скорлупой. isOpaque() у листвы уже false, дополнить нечем.
          if (occluded(volume, qx, qy, qz) === 1) continue;

          const roleY = dir[1] as -1 | 0 | 1;
          const tile = tileForFace(id, roleY === 0 ? null : roleY, isBerryReady(raw));
          const rect = atlasUv(tile);

          // Два варьирующихся оси грани и знаки у каждого угла
          const nAxis = dir[0] !== 0 ? 0 : dir[1] !== 0 ? 1 : 2;
          const axes = [0, 1, 2].filter((a) => a !== nAxis);

          // AO и свет для 4 углов
          const ao: number[] = [0, 0, 0, 0];
          const skyL: number[] = [0, 0, 0, 0];
          const blockL: number[] = [0, 0, 0, 0];
          // СВЕТ САМОЙ ОТКРЫТОЙ ЯЧЕЙКИ. Раньше брался максимум только по трём
          // ДИАГОНАЛЬНЫМ соседям — и в «ступеньке» рельефа (открытая ячейка
          // глубиной в один блок) все три диагонали оказывались в камне,
          // максимум = 0, и вертикальные грани читались чёрными полосами.
          const skySelf = skyCell(volume, qx, qy, qz);
          const blockSelf = blockCell(volume, qx, qy, qz);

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
              skySelf,
              skyCell(volume, qx + s1[0], qy + s1[1], qz + s1[2]),
              skyCell(volume, qx + s2[0], qy + s2[1], qz + s2[2]),
              skyCell(volume, qx + d[0], qy + d[1], qz + d[2]),
            );
            blockL[i] = Math.max(
              blockSelf,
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
            wind.push(0);
            leafNormal.push(0, 1, 0);
            flutter.push(0);
            tintable.push(tintMode(id));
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
    wind: new Float32Array(wind),
    leafNormal: new Float32Array(leafNormal),
    flutter: new Float32Array(flutter),
    tintable: new Float32Array(tintable),
    indices: new IndexArray(indices),
  };
}

/**
 * ПРОХОД ЛИСТВЫ (Б-4): cutout-геометрия отдельным массивом.
 *
 * Отличия от непрозрачного прохода:
 *  - грань с соседом-cutout НЕ вырезается. Иначе крона — полая скорлупа, и
 *    сквозь дырки видно не глубину чащи, а мир за деревом (просвет читается
 *    как дыра в мир). Цена — примерно в 1.6 раза больше граней на крону.
 *  - AO не считается: листва не должна затемнять соседей, иначе у липы
 *    ствол покрывается чёрными пятнами. AO берётся только от непрозрачных.
 *  - у каждой вершины есть ВЕС ВЕТРА (aWind): 0 у основания кроны, 1 у
 *    макушки. Плюс объёмная нормаль от центра кроны и флаг «дрожи».
 */
export function buildLeavesArrays(
  volume: VolumeLike,
  cy: number,
  atlasUv: AtlasUvFn,
  crowns?: CrownInfo[],
): ChunkArrays | null {
  const P = volume.P;
  const gy0 = cy * CHUNK_SIZE + 1;

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const light: number[] = [];
  const indices: number[] = [];
  const wind: number[] = [];
  const leafNormal: number[] = [];
  const flutter: number[] = [];
  const tintable: number[] = [];

  for (let y = 0; y < CHUNK_SIZE; y++) {
    const gy = gy0 + y;
    for (let z = 0; z < CHUNK_SIZE; z++) {
      const pz = z + 1;
      for (let x = 0; x < CHUNK_SIZE; x++) {
        const px = x + 1;
        const raw = volume.voxels[volIndex(volume, px, gy, pz)];
        const id = blockIdOf(raw);
        if (!isCutout(id)) continue;

        const wx = worldX(volume, px);
        const wy = worldY(gy);
        const wz = worldZ(volume, pz);
        const wn = leafNormalAt(wx, wy, wz, crowns);
        const wWeight = windWeight(id);

        // Targetable resource plants use the classic two diagonal crossed quads.
        // This is deliberately separate from decorative FloraLayer instancing.
        if (isCrossedPlant(id)) {
          const tile = tileForFace(id, null, isBerryReady(raw));
          const rect = atlasUv(tile);
          const s = 0.16;
          const quads: Array<{ points: [number, number, number][]; normal: [number, number, number] }> = [
            { points: [[wx + s, wy, wz + s], [wx + s, wy + 1, wz + s], [wx + 1 - s, wy, wz + 1 - s], [wx + 1 - s, wy + 1, wz + 1 - s]], normal: [-Math.SQRT1_2, 0, Math.SQRT1_2] },
            { points: [[wx + 1 - s, wy, wz + s], [wx + 1 - s, wy + 1, wz + s], [wx + s, wy, wz + 1 - s], [wx + s, wy + 1, wz + 1 - s]], normal: [Math.SQRT1_2, 0, Math.SQRT1_2] },
          ];
          const sky = skyCell(volume, px, gy, pz) / 15;
          const block = blockCell(volume, px, gy, pz) / 15;
          for (const quad of quads) {
            const base = positions.length / 3;
            for (let i = 0; i < 4; i++) {
              const [u, v] = [[0, 1], [0, 0], [1, 1], [1, 0]][i];
              positions.push(...quad.points[i]);
              normals.push(...quad.normal);
              colors.push(1, 1, 1);
              uvs.push(rect.u0 + (rect.u1 - rect.u0) * u, rect.v0 + (rect.v1 - rect.v0) * v);
              light.push(sky, block);
              wind.push(0);
              leafNormal.push(0, 1, 0);
              flutter.push(0);
              tintable.push(tintMode(id));
            }
            indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
          }
          continue;
        }

        for (const face of FACES) {
          const dir = face.dir;
          const qx = px + dir[0];
          const qy = gy + dir[1];
          const qz = pz + dir[2];

          // Сосед-листва НЕ скрывает грань — крона остаётся объёмной.
          const nRaw =
            qx < 0 || qx >= P || qy < 0 || qy >= volume.H || qz < 0 || qz >= P
              ? BlockId.Air
              : volume.voxels[volIndex(volume, qx, qy, qz)];
          const nId = blockIdOf(nRaw);
          if (nId === id) continue;       // та же листва — внутренняя грань не нужна
          if (isOpaque(nId)) continue;    // за непрозрачным блоком не видно

          const roleY = dir[1] as -1 | 0 | 1;
          const tile = tileForFace(id, roleY === 0 ? null : roleY, isBerryReady(raw));
          const rect = atlasUv(tile);

          const nAxis = dir[0] !== 0 ? 0 : dir[1] !== 0 ? 1 : 2;
          const axes = [0, 1, 2].filter((a) => a !== nAxis);

          const skyL: number[] = [0, 0, 0, 0];
          const blockL: number[] = [0, 0, 0, 0];
          // Та же поправка, что у непрозрачных граней: свет открытой ячейки
          // обязан участвовать в максимуме (иначе листва в «щели» чернеет).
          const skySelf = skyCell(volume, qx, qy, qz);
          const blockSelf = blockCell(volume, qx, qy, qz);
          for (let i = 0; i < 4; i++) {
            const corner = face.corners[i];
            const offs = axes.map((a) => (corner[a] === 0 ? -1 : 1));
            const s1: [number, number, number] = [0, 0, 0];
            const s2: [number, number, number] = [0, 0, 0];
            s1[axes[0]] = offs[0];
            s2[axes[1]] = offs[1];
            const d: [number, number, number] = [s1[0] + s2[0], s1[1] + s2[1], s1[2] + s2[2]];
            skyL[i] = Math.max(
              skySelf,
              skyCell(volume, qx + s1[0], qy + s1[1], qz + s1[2]),
              skyCell(volume, qx + s2[0], qy + s2[1], qz + s2[2]),
              skyCell(volume, qx + d[0], qy + d[1], qz + d[2]),
            );
            blockL[i] = Math.max(
              blockSelf,
              blockCell(volume, qx + s1[0], qy + s1[1], qz + s1[2]),
              blockCell(volume, qx + s2[0], qy + s2[1], qz + s2[2]),
              blockCell(volume, qx + d[0], qy + d[1], qz + d[2]),
            );
          }

          // Вес ветра по высоте: центр кроны → 0.15, макушка → 1.0.
          // Считаем от глобальной высоты: у высокого дерева качается только
          // верх, у низкого — почти всё.
          const relY = wy + 0.5;
          let windH = 0.35;
          if (crowns && crowns.length) {
            let best: CrownInfo | null = null;
            let bestD = Infinity;
            for (const c of crowns) {
              const dx = wx - (c.x + c.crownOffX);
              const dz = wz - (c.z + c.crownOffZ);
              const dd = dx * dx + dz * dz;
              if (dd < bestD) { bestD = dd; best = c; }
            }
            if (best) {
              // 0 у основания кроны, 1 на макушке
              const bottom = best.crownCenterY - best.crownR;
              const span = Math.max(1, best.crownR * 2);
              windH = Math.max(0, Math.min(1, (relY - bottom) / span));
            }
          }

          const ndx = positions.length / 3;
          for (let i = 0; i < 4; i++) {
            const corner = face.corners[i];
            positions.push(wx + corner[0], wy + corner[1], wz + corner[2]);
            normals.push(dir[0], dir[1], dir[2]);
            // Листва не темнеет от AO — только направленное затенение грани.
            const shade = face.shade * 0.94 + 0.06;
            colors.push(shade, shade, shade);
            const [lu, lv] = face.uvs[i];
            uvs.push(rect.u0 + (rect.u1 - rect.u0) * lu, rect.v0 + (rect.v1 - rect.v0) * lv);
            light.push(skyL[i] / 15, blockL[i] / 15);
            wind.push(windH * wWeight);
            leafNormal.push(wn[0], wn[1], wn[2]);
            flutter.push(1);
            tintable.push(tintMode(id));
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
    wind: new Float32Array(wind),
    leafNormal: new Float32Array(leafNormal),
    flutter: new Float32Array(flutter),
    tintable: new Float32Array(tintable),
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
/**
 * ЛИСТОВЫЕ ПЛАСТИНЫ (Б-4.1): объёмная оболочка кроны.
 *
 * Пластины — НЕ блоки: они не занимают сетку и не участвуют в воксельном
 * освещении. Они живут поверх кроны, но в том же меше, что и листва, — значит
 * наследуют материал, ветер, туман, двусторонность и тинт биома.
 *
 * Чтобы не получить мусор:
 *  - пластина ставится только у вокселя с открытой стороной (видимая оболочка);
 *  - за границу вокселя не выходим дальше 0.45 — иначе шов между чанками;
 *  - количество/размер зависит от породы (leafPlates.PlateStyle);
 *  - нормаль — объёмная (от центра кроны), пластина освещается как масса.
 */
export function addLeafPlates(
  arrays: ChunkArrays,
  volume: VolumeLike,
  cy: number,
  atlasUv: AtlasUvFn,
  crowns?: CrownInfo[],
): void {
  const P = volume.P;
  const gy0 = cy * CHUNK_SIZE + 1;
  // Массивы приходят типизированными; пишем через «сырые» view для скорости.
  // Новые вершины собираем в обычные JS-массивы и в конце СЛИВАЕМ с
  // типизированными: у Float32Array нет push (на этом был молчаливый
  // TypeError в воркере — крона оставалась без пластин).
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const uvs: number[] = [];
  const lgt: number[] = [];
  const wnd: number[] = [];
  const lfN: number[] = [];
  const flt: number[] = [];
  const tnt: number[] = [];
  const idx: number[] = [];
  const baseVert = arrays.positions.length / 3;

  const speciesOf = (id: number): string => {
    switch (id) {
      case BlockId.LeavesMaple: return 'maple';
      case BlockId.LeavesAsh: return 'ash';
      case BlockId.LeavesBirch: return 'birch';
      case BlockId.LeavesLinden: return 'linden';
      case BlockId.LeavesPine: return 'pine';
      case BlockId.LeavesMagnolia: return 'magnolia';
      case BlockId.LeavesSequoia: return 'sequoia';
      case BlockId.LeavesRainbow: return 'rainbow';
      case BlockId.LeavesSakura: return 'sakura';
      default: return 'oak';
    }
  };

  const openAt = (px: number, gy: number, pz: number): boolean => {
    if (px < 0 || px >= P || gy < 0 || gy >= volume.H || pz < 0 || pz >= P) return true;
    const n = blockIdOf(volume.voxels[volIndex(volume, px, gy, pz)]);
    return n === BlockId.Air;
  };

  for (let y = 0; y < CHUNK_SIZE; y++) {
    const gy = gy0 + y;
    for (let z = 0; z < CHUNK_SIZE; z++) {
      const pz = z + 1;
      for (let x = 0; x < CHUNK_SIZE; x++) {
        const px = x + 1;
        const raw = volume.voxels[volIndex(volume, px, gy, pz)];
        const id = blockIdOf(raw);
        if (!isCutout(id) || isCrossedPlant(id)) continue;

        const exposed =
          openAt(px + 1, gy, pz) || openAt(px - 1, gy, pz) ||
          openAt(px, gy, pz + 1) || openAt(px, gy, pz - 1) || openAt(px, gy + 1, pz);
        if (!exposed) continue;

        const st = plateStyle(speciesOf(id));
        if (st.perBlock <= 0) continue;

        const wx = worldX(volume, px);
        const wy = worldY(gy);
        const wz = worldZ(volume, pz);
        const tile = tileForFace(id, null);
        const rect = atlasUv(tile);
        const wn = leafNormalAt(wx, wy, wz, crowns);

        let windH = 0.5;
        if (crowns && crowns.length) {
          let best: CrownInfo | null = null;
          let bestD = Infinity;
          for (const c of crowns) {
            const dx = wx - (c.x + c.crownOffX);
            const dz = wz - (c.z + c.crownOffZ);
            const dd = dx * dx + dz * dz;
            if (dd < bestD) { bestD = dd; best = c; }
          }
          if (best) {
            const bottom = best.crownCenterY - best.crownR;
            const span = Math.max(1, best.crownR * 2);
            windH = Math.max(0, Math.min(1, (wy + 0.5 - bottom) / span));
          }
        }

        for (let k = 0; k < st.perBlock; k++) {
          const h1 = hashPlate(wx, wy, wz, 11 + k * 7);
          const h2 = hashPlate(wx, wy, wz, 23 + k * 5);
          const h3 = hashPlate(wx, wy, wz, 37 + k * 3);
          const h4 = hashPlate(wx, wy, wz, 53 + k * 9);

          const hw = (st.size[0] + (st.size[1] - st.size[0]) * h1) * 0.5;
          const hh = hw * (st.aspect[0] + (st.aspect[1] - st.aspect[0]) * h2);

          const cxw = wx + 0.5 + (h3 - 0.5) * 0.5 + wn[0] * st.puff * (0.4 + h1 * 0.8);
          const cyw = wy + 0.5 + (h4 - 0.5) * 0.5 + wn[1] * st.puff * (0.4 + h2 * 0.8);
          const czw = wz + 0.5 + (h1 - 0.5) * 0.5 + wn[2] * st.puff * (0.4 + h3 * 0.8);

          // Не вылезаем за воксель больше чем на 0.45 → нет шва между чанками
          const lim = 0.45;
          if (cxw - hw < wx - lim || cxw + hw > wx + 1 + lim) continue;
          if (czw - hw < wz - lim || czw + hw > wz + 1 + lim) continue;

          const yaw = h2 * Math.PI * 2;
          const flat = h4 < st.flatShare;
          const tilt = (flat ? Math.PI * 0.5 : 0) + (h3 - 0.5) * st.tiltSpread;
          const cu = Math.cos(yaw);
          const su = Math.sin(yaw);
          const ct = Math.cos(tilt);
          const stn = Math.sin(tilt);
          // u = (cu, 0, su); v = (-su*ct, stn, cu*ct)
          const ux = cu, uy = 0, uz = su;
          const vx = -su * ct, vy = stn, vz = cu * ct;

          const shade = 0.7 + 0.3 * Math.max(0, wn[1]) + (h3 - 0.5) * 0.16;
          const base = baseVert + pos.length / 3;
          const corners: Array<[number, number]> = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
          for (const [cu2, cv2] of corners) {
            const ax = cu2 * hw;
            const ay = cv2 * hh;
            pos.push(cxw + ux * ax + vx * ay, cyw + uy * ax + vy * ay, czw + uz * ax + vz * ay);
            nor.push(wn[0], wn[1], wn[2]);
            col.push(shade, shade, shade);
            const lu = cu2 > 0 ? 1 : 0;
            const lv = cv2 > 0 ? 1 : 0;
            uvs.push(
              rect.u0 + (rect.u1 - rect.u0) * lu,
              rect.v0 + (rect.v1 - rect.v0) * lv,
            );
            lgt.push(0.85 + 0.15 * windH, 0);
            wnd.push(windH * windWeight(id));
            lfN.push(wn[0], wn[1], wn[2]);
            flt.push(1);
            tnt.push(tintMode(id));
          }
          // Квад двусторонний: обе стороны видны (gl_FrontFacing в шейдере)
          idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
      }
    }
  }

  if (idx.length === 0) return;

  const merge = (src: Float32Array, add: number[]): Float32Array => {
    if (add.length === 0) return src;
    const out = new Float32Array(src.length + add.length);
    out.set(src);
    out.set(add, src.length);
    return out;
  };
  arrays.positions = merge(arrays.positions, pos);
  arrays.normals = merge(arrays.normals, nor);
  arrays.colors = merge(arrays.colors, col);
  arrays.uvs = merge(arrays.uvs, uvs);
  arrays.light = merge(arrays.light, lgt);
  arrays.wind = merge(arrays.wind, wnd);
  arrays.leafNormal = merge(arrays.leafNormal, lfN);
  arrays.flutter = merge(arrays.flutter, flt);
  arrays.tintable = merge(arrays.tintable, tnt);
  {
    // Индексы: старые и новые (уже сдвинутые на baseVert)
    const oldIdx = arrays.indices;
    const total = oldIdx.length + idx.length;
    const out = total > 65535 ? new Uint32Array(total) : new Uint16Array(total);
    out.set(oldIdx);
    out.set(idx, oldIdx.length);
    arrays.indices = out;
  }
}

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
  const wind: number[] = [];
  const leafNormal: number[] = [];
  const flutter: number[] = [];
  const tintable: number[] = [];

  const waterRect = atlasUv('water');

  for (let y = 0; y < CHUNK_SIZE; y++) {
    const gy = gy0 + y;
    for (let z = 0; z < CHUNK_SIZE; z++) {
      const pz = z + 1;
      for (let x = 0; x < CHUNK_SIZE; x++) {
        const px = x + 1;
        const raw = volume.voxels[volIndex(volume, px, gy, pz)];
        const id = blockIdOf(raw);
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
          const nRaw =
            qx < 0 || qx >= P || qy < 0 || qy >= volume.H || qz < 0 || qz >= P
              ? BlockId.Air
              : volume.voxels[volIndex(volume, qx, qy, qz)];
          const nId = blockIdOf(nRaw);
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
            wind.push(0);
            leafNormal.push(0, 1, 0);
            flutter.push(0);
            tintable.push(0);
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
    wind: new Float32Array(wind),
    leafNormal: new Float32Array(leafNormal),
    flutter: new Float32Array(flutter),
    tintable: new Float32Array(tintable),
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
  geometry.setAttribute('aWind', new THREE.BufferAttribute(arrays.wind, 1));
  geometry.setAttribute('aLeafNormal', new THREE.BufferAttribute(arrays.leafNormal, 3));
  geometry.setAttribute('aFlutter', new THREE.BufferAttribute(arrays.flutter, 1));
  geometry.setAttribute('aTintable', new THREE.BufferAttribute(arrays.tintable, 1));
  geometry.setIndex(new THREE.BufferAttribute(arrays.indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}
