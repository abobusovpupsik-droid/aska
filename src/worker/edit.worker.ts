/// <reference lib="webworker" />
import { createPaddedVolume } from '../world/PaddedVolume';
import { buildSliceArrays, buildFluidArrays, buildLeavesArrays, type ChunkArrays, type CrownInfo } from '../world/Mesher';
import { forEachTree } from '../world/trees';
import { tileUv } from '../world/atlasLayout';
import { BlockId } from '../world/BlockRegistry';
import { blockIdOf } from '../world/BlockState';
import { CHUNK_HEIGHT } from '../utils/constants';

/**
 * ВОРКЕР ПРАВОК: пересборка геометрии колонны после ломания/установки блока.
 *
 * ПОЧЕМУ ОТДЕЛЬНЫЙ ВОРКЕР, А НЕ ОБЩИЙ С ГЕНЕРАЦИЕЙ.
 * Генерация мира — «пакетная» работа: колонна целиком, потом следующая.
 * Правка — интерактивная: игрок только что ударил блок и ждёт результата через
 * 1–3 кадра. Если правки ставить в ту же очередь, они встают ЗА всеми
 * колоннами, которые сейчас грузятся, и «фриз» превращается в «блок исчез через
 * полсекунды». Поэтому у правок свой поток и своя приоритетная очередь.
 *
 * ЧТО ОТПРАВЛЯЕТ MAIN THREAD (и почему это дёшево):
 *   { type:'edit', cx, cz, seq, chunk: {cy0: {voxels, sky, block}, cy1: {...}} }
 *   — только 32³-срезы колонны: воксели + ДВА световых канала. Свет уже
 *     пересчитан локально в главном потоке (это дёшево: радиус 15, а не
 *     flood-fill по всей колонне), поэтому воркеру не нужно гонять BFS —
 *     он просто мешит по готовым данным.
 *
 * ПОЧЕМУ НЕ ПЕРЕСЧИТЫВАЕМ СВЕТ В ВОРКЕРЕ.
 * Локальный пересчёт требует знать соседей за границей чанка (паддинг).
 * В воркере есть генератор, но НЕ актуальные правки игрока за пределами
 * колонны. Знание «где сейчас источник света» живёт в главном потоке
 * (Chunk.voxels + sky/block), и отдавать его целиком на каждую правку дороже,
 * чем посчитать локально.
 */

export interface EditColumnSlice {
  cy: number;
  /** Воксели 32³ */
  voxels: Uint16Array;
  /** Небесный свет 32³ (0..15) */
  sky: Uint8Array;
  /** Блочный свет 32³ (0..15) */
  block: Uint8Array;
}

export interface EditRequest {
  type: 'edit';
  cx: number;
  cz: number;
  /** Сквозной номер правки: main thread отбросит устаревшие ответы */
  seq: number;
  /** Сид мира — нужен только для центров крон (нормали листвы) */
  seed: number;
  chunks: EditColumnSlice[];
}

export interface EditColumnChunk {
  cy: number;
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  uvs: Float32Array;
  light: Float32Array;
  wind: Float32Array;
  leafNormal: Float32Array;
  flutter: Float32Array;
  tintable: Float32Array;
  indices: Uint16Array | Uint32Array;
  empty: boolean;
  fluid: ChunkArrays | null;
  leaves: ChunkArrays | null;
}

export interface EditResponse {
  type: 'edited';
  cx: number;
  cz: number;
  seq: number;
  chunks: EditColumnChunk[];
}

const ctx = self as unknown as DedicatedWorkerGlobalScope;

/**
 * Сборка VolumeLike из среза 32³.
 *
 * Мешеру нужен объём с паддингом 34×34×66 (соседи за границей нужны для
 * корректных граней и AO). Срезы приходят без паддинга, поэтому паддинг
 * заполняем нулями-воздухом, а сами ячейки копируем на место. Это даёт
 * 1-блочную неточность на САМОЙ границе чанка — ровно там, где main thread
 * всё равно пересобирает соседнюю колонну (правка на границе планирует
 * пересборку соседа, см. World.setBlockWorld).
 */
function volumeFromSlices(cx: number, cz: number, slices: EditColumnSlice[]) {
  const P = 34;
  const H = 66;
  const originX = cx * 32;
  const originZ = cz * 32;
  const voxels = new Uint16Array(P * P * H);
  const sky = new Uint8Array(P * P * H);
  const block = new Uint8Array(P * P * H);
  const idx = (px: number, gy: number, pz: number) => px + P * pz + P * P * gy;

  // «Нижний мир» и «выше мира» — как в PaddedVolume: камень/воздух.
  for (let gy = 0; gy < H; gy++) {
    const wy = gy - 1;
    if (wy >= 0 && wy <= 64) continue;
    const id = wy < 0 ? BlockId.Stone : BlockId.Air;
    for (let pz = 0; pz < P; pz++) for (let px = 0; px < P; px++) voxels[idx(px, gy, pz)] = id;
  }

  for (const slice of slices) {
    const gy0 = slice.cy * 32 + 1;
    for (let y = 0; y < 32; y++) {
      const gy = gy0 + y;
      if (gy < 0 || gy >= H) continue;
      for (let z = 0; z < 32; z++) {
        for (let x = 0; x < 32; x++) {
          const src = x + 32 * z + 32 * 32 * y;
          const dst = idx(x + 1, gy, z + 1);
          voxels[dst] = slice.voxels[src];
          sky[dst] = slice.sky[src];
          block[dst] = slice.block[src];
        }
      }
    }
  }

  return { P, H, originX, originZ, voxels, sky, block };
}

function handleEdit(req: EditRequest): void {
  const { cx, cz, seq, seed, chunks } = req;
  const volume = volumeFromSlices(cx, cz, chunks);

  const crowns: CrownInfo[] = [];
  const S = 32;
  forEachTree(
    cx * S, cz * S, cx * S + S, cz * S + S,
    seed,
    (x, z) => {
      // Высота грунта: ищем сверху вниз по объёму (в воркере нет генератора)
      for (let gy = volume.H - 1; gy >= 0; gy--) {
        const v = volume.voxels[gy * volume.P * volume.P + (z - volume.originZ + 1) * volume.P + (x - volume.originX + 1)];
        if (blockIdOf(v) !== BlockId.Air) return gy - 1;
      }
      return 0;
    },
    14,
    () => -1,
    (t) => {
      crowns.push({
        x: t.x, z: t.z,
        crownOffX: t.crownOffX, crownOffZ: t.crownOffZ,
        crownCenterY: t.crownCenterY, crownR: t.crownR,
        leaves: t.leaves,
      });
    },
  );

  const transfer: ArrayBuffer[] = [];
  const out: EditColumnChunk[] = [];

  for (const slice of chunks) {
    const cy = slice.cy;
    const arrays = buildSliceArrays(volume, cy, tileUv, crowns);
    const fluid = buildFluidArrays(volume, cy, tileUv);
    const leaves = buildLeavesArrays(volume, cy, tileUv, crowns);

    const pushArr = (a: ArrayLike<number> | null | undefined) => {
      if (a && 'buffer' in a) transfer.push((a as unknown as { buffer: ArrayBuffer }).buffer);
    };

    if (!arrays) {
      out.push({
        cy,
        positions: new Float32Array(0),
        normals: new Float32Array(0),
        colors: new Float32Array(0),
        uvs: new Float32Array(0),
        light: new Float32Array(0),
        wind: new Float32Array(0),
        leafNormal: new Float32Array(0),
        flutter: new Float32Array(0),
        tintable: new Float32Array(0),
        indices: new Uint16Array(0),
        empty: true,
        fluid,
        leaves,
      });
    } else {
      out.push({
        cy,
        positions: arrays.positions,
        normals: arrays.normals,
        colors: arrays.colors,
        uvs: arrays.uvs,
        light: arrays.light,
        wind: arrays.wind,
        leafNormal: arrays.leafNormal,
        flutter: arrays.flutter,
        tintable: arrays.tintable,
        indices: arrays.indices,
        empty: false,
        fluid,
        leaves,
      });
      for (const key of ['positions', 'normals', 'colors', 'uvs', 'light', 'wind', 'leafNormal', 'flutter', 'tintable', 'indices'] as const) {
        pushArr(arrays[key]);
      }
    }
    if (leaves) {
      for (const key of ['positions', 'normals', 'colors', 'uvs', 'light', 'wind', 'leafNormal', 'flutter', 'tintable', 'indices'] as const) {
        pushArr(leaves[key]);
      }
    }
    if (fluid) {
      for (const key of ['positions', 'normals', 'colors', 'uvs', 'light', 'wind', 'leafNormal', 'flutter', 'tintable', 'indices'] as const) {
        pushArr(fluid[key]);
      }
    }
  }

  const res: EditResponse = { type: 'edited', cx, cz, seq, chunks: out };
  ctx.postMessage(res, transfer);
}

ctx.onmessage = (event: MessageEvent<EditRequest>) => {
  const req = event.data;
  if (req.type !== 'edit') return;
  handleEdit(req);
};

// CHUNK_HEIGHT импортирован, чтобы связь «32 блока на срез» была видна из кода:
// при смене высоты чанка протокол обязан поменяться вместе с ним.
void CHUNK_HEIGHT;
