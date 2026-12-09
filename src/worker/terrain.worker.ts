/// <reference lib="webworker" />
import { TerrainGenerator } from '../world/TerrainGenerator';
import { createPaddedVolume } from '../world/PaddedVolume';
import { buildSliceArrays, buildFluidArrays } from '../world/Mesher';
import { tileUv } from '../world/atlasLayout';

/**
 * Web Worker: генерация КОЛОННЫ (cy=0 и cy=1, y 0..63) за один job.
 *
 * Почему колонна, а не один чанк: Sky light считается вертикальным проходом
 * по колонке от верха мира вниз — для cy=0 без данных cy=1 (холмы выше 32)
 * это было бы невозможно. В нашем мире рельеф ≤ ~50, поэтому одна коробка
 * 34×66 покрывает всё.
 *
 * Протокол:
 *   IN : { type:'generate', cx, cz, seed, edits: {x,y,z,id}[] }
 *   OUT: { type:'column', cx, cz, chunks: [ { cy, voxels, positions, normals, colors, uvs, light, indices, empty }, ... ] }
 *        Все массивы — Transferable (без копирования).
 */

export interface WorkerEdit {
  x: number;
  y: number;
  z: number;
  id: number;
}

export interface GenerateRequest {
  type: 'generate';
  cx: number;
  cz: number;
  seed: number;
  edits: WorkerEdit[];
}

export interface ColumnChunk {
  cy: number;
  /** Воксели среза 32³ — main thread хранит их для рейкаста и правок */
  voxels: Uint8Array;
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  uvs: Float32Array;
  /** Векторно (sky/15, block/15) на вершину */
  light: Float32Array;
  indices: Uint16Array | Uint32Array;
  empty: boolean;
  /** Жидкости (вода): отдельный полупрозрачный меш; null-полей нет (см. handleGenerate) */
  fluid: {
    positions: Float32Array;
    normals: Float32Array;
    colors: Float32Array;
    uvs: Float32Array;
    light: Float32Array;
    indices: Uint16Array | Uint32Array;
  } | null;
}

export interface GenerateResponse {
  type: 'column';
  cx: number;
  cz: number;
  chunks: ColumnChunk[];
}

const ctx = self as unknown as DedicatedWorkerGlobalScope;

let generator: TerrainGenerator | null = null;
let currentSeed = -1;

function getGenerator(seed: number): TerrainGenerator {
  if (!generator || currentSeed !== seed) {
    generator = new TerrainGenerator(seed);
    currentSeed = seed;
  }
  return generator;
}

function handleGenerate(req: GenerateRequest): void {
  const { cx, cz, seed, edits } = req;
  const gen = getGenerator(seed);

  // Колонна 34×66 с flood-fill светом (см. PaddedVolume.ts)
  const volume = createPaddedVolume({
    fallback: (x, y, z) => gen.blockAtWithTrees(x, y, z),
    edits,
    cx,
    cz,
  });

  const transfer: ArrayBuffer[] = [];
  const chunks: ColumnChunk[] = [];

  for (const cy of [0, 1]) {
    const sliceVoxels = volume.sliceVoxels(cy);
    const arrays = buildSliceArrays(volume, cy, tileUv);
    const fluid = buildFluidArrays(volume, cy, tileUv);

    if (!arrays) {
      chunks.push({
        cy,
        voxels: sliceVoxels,
        positions: new Float32Array(0),
        normals: new Float32Array(0),
        colors: new Float32Array(0),
        uvs: new Float32Array(0),
        light: new Float32Array(0),
        indices: new Uint16Array(0),
        empty: true,
        fluid,
      });
      transfer.push(sliceVoxels.buffer as ArrayBuffer);
      if (fluid) {
        transfer.push(
          fluid.positions.buffer as ArrayBuffer,
          fluid.normals.buffer as ArrayBuffer,
          fluid.colors.buffer as ArrayBuffer,
          fluid.uvs.buffer as ArrayBuffer,
          fluid.light.buffer as ArrayBuffer,
          fluid.indices.buffer as ArrayBuffer,
        );
      }
      continue;
    }

    chunks.push({
      cy,
      voxels: sliceVoxels,
      positions: arrays.positions,
      normals: arrays.normals,
      colors: arrays.colors,
      uvs: arrays.uvs,
      light: arrays.light,
      indices: arrays.indices,
      empty: false,
      fluid,
    });
    transfer.push(
      sliceVoxels.buffer as ArrayBuffer,
      arrays.positions.buffer as ArrayBuffer,
      arrays.normals.buffer as ArrayBuffer,
      arrays.colors.buffer as ArrayBuffer,
      arrays.uvs.buffer as ArrayBuffer,
      arrays.light.buffer as ArrayBuffer,
      arrays.indices.buffer as ArrayBuffer,
    );
    if (fluid) {
      transfer.push(
        fluid.positions.buffer as ArrayBuffer,
        fluid.normals.buffer as ArrayBuffer,
        fluid.colors.buffer as ArrayBuffer,
        fluid.uvs.buffer as ArrayBuffer,
        fluid.light.buffer as ArrayBuffer,
        fluid.indices.buffer as ArrayBuffer,
      );
    }
  }

  const res: GenerateResponse = { type: 'column', cx, cz, chunks };
  ctx.postMessage(res, transfer);
}

ctx.onmessage = (event: MessageEvent<GenerateRequest>) => {
  const req = event.data;
  if (req.type !== 'generate') return;
  handleGenerate(req);
};
