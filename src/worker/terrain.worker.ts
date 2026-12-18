/// <reference lib="webworker" />
import { TerrainGenerator } from '../world/TerrainGenerator';
import { createPaddedVolume } from '../world/PaddedVolume';
import { LEAF_PLATES } from '../world/leafPlates';
import { buildSliceArrays, buildFluidArrays, buildLeavesArrays, addLeafPlates, type ChunkArrays, type CrownInfo } from '../world/Mesher';
import { forEachTree } from '../world/trees';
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
  voxels: Uint16Array;
  /** Небесный свет 32³ (0..15) — для локального пересчёта света после правок */
  skyLight: Uint8Array;
  /** Блочный свет 32³ (0..15) — то же для Glowrock */
  blockLight: Uint8Array;
  /** Есть ли в срезе блочный свет: главному потоку не нужно это пересчитывать */
  hasBlockLight?: boolean;
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  uvs: Float32Array;
  /** Векторно (sky/15, block/15) на вершину */
  light: Float32Array;
  /** 0..1 — вес ветра (высота вдоль растения) */
  wind: Float32Array;
  /** Объёмная нормаль листвы (от центра кроны) */
  leafNormal: Float32Array;
  /** 1 у листвы — включает транслюценцию */
  flutter: Float32Array;
  /** 1 у блоков, тинтуемых цветом биома */
  tintable: Float32Array;
  indices: Uint16Array | Uint32Array;
  empty: boolean;
  /** Жидкости (вода): отдельный полупрозрачный меш */
  fluid: {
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
  } | null;
  /** Листва: cutout-меш со своим материалом */
  leaves: {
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

  // Центры крон вокруг колонны — из них мешер берёт объёмные нормали листвы.
  // Обход тот же, что при штамповке (forEachTree), поэтому центры совпадают
  // с фактически поставленными блоками.
  const crowns: CrownInfo[] = [];
  const S = 32;
  forEachTree(
    cx * S, cz * S, cx * S + S, cz * S + S,
    seed,
    (x, z) => gen.groundHeightAt(x, z),
    14, // SEA_LEVEL
    (x, z) => gen.waterLevelAt(x, z),
    (t) => {
      crowns.push({
        x: t.x, z: t.z,
        crownOffX: t.crownOffX, crownOffZ: t.crownOffZ,
        crownCenterY: t.crownCenterY, crownR: t.crownR,
        leaves: t.leaves,
      });
    },
  );

  for (const cy of [0, 1]) {
    const sliceVoxels = volume.sliceVoxels(cy);
    const sliceSky = volume.sliceSky(cy);
    const sliceBlock = volume.sliceBlockLight(cy);
    let hasBlockLight = false;
    for (let i = 0; i < sliceBlock.length; i++) {
      if (sliceBlock[i] !== 0) {
        hasBlockLight = true;
        break;
      }
    }
    const arrays = buildSliceArrays(volume, cy, tileUv, crowns);
    const fluid = buildFluidArrays(volume, cy, tileUv);
    const leaves = buildLeavesArrays(volume, cy, tileUv, crowns);
    // Листовые пластины ОТКЛЮЧЕНЫ (крона блочная, как в Minecraft). Флаг —
    // один на весь проект, чтобы включение было осознанным решением.
    if (leaves && LEAF_PLATES) addLeafPlates(leaves as unknown as ChunkArrays, volume, cy, tileUv, crowns);

    if (!arrays) {
      chunks.push({
        cy,
        voxels: sliceVoxels,
        skyLight: sliceSky,
        blockLight: sliceBlock,
        hasBlockLight,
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
      transfer.push(sliceVoxels.buffer as ArrayBuffer, sliceSky.buffer as ArrayBuffer, sliceBlock.buffer as ArrayBuffer);
      if (fluid) {
        transfer.push(
          fluid.positions.buffer as ArrayBuffer,
          fluid.normals.buffer as ArrayBuffer,
          fluid.colors.buffer as ArrayBuffer,
          fluid.uvs.buffer as ArrayBuffer,
          fluid.light.buffer as ArrayBuffer,
          fluid.wind.buffer as ArrayBuffer,
          fluid.leafNormal.buffer as ArrayBuffer,
          fluid.flutter.buffer as ArrayBuffer,
          fluid.tintable.buffer as ArrayBuffer,
          fluid.indices.buffer as ArrayBuffer,
        );
      }
      continue;
    }

    chunks.push({
      cy,
      voxels: sliceVoxels,
      skyLight: sliceSky,
      blockLight: sliceBlock,
      hasBlockLight,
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
    transfer.push(
      sliceVoxels.buffer as ArrayBuffer,
      sliceSky.buffer as ArrayBuffer,
      sliceBlock.buffer as ArrayBuffer,
      arrays.positions.buffer as ArrayBuffer,
      arrays.normals.buffer as ArrayBuffer,
      arrays.colors.buffer as ArrayBuffer,
      arrays.uvs.buffer as ArrayBuffer,
      arrays.light.buffer as ArrayBuffer,
      arrays.wind.buffer as ArrayBuffer,
      arrays.leafNormal.buffer as ArrayBuffer,
      arrays.flutter.buffer as ArrayBuffer,
      arrays.tintable.buffer as ArrayBuffer,
      arrays.indices.buffer as ArrayBuffer,
    );
    if (leaves) {
      transfer.push(
        leaves.positions.buffer as ArrayBuffer,
        leaves.normals.buffer as ArrayBuffer,
        leaves.colors.buffer as ArrayBuffer,
        leaves.uvs.buffer as ArrayBuffer,
        leaves.light.buffer as ArrayBuffer,
        leaves.wind.buffer as ArrayBuffer,
        leaves.leafNormal.buffer as ArrayBuffer,
        leaves.flutter.buffer as ArrayBuffer,
        leaves.tintable.buffer as ArrayBuffer,
        leaves.indices.buffer as ArrayBuffer,
      );
    }
    if (fluid) {
      transfer.push(
        fluid.positions.buffer as ArrayBuffer,
        fluid.normals.buffer as ArrayBuffer,
        fluid.colors.buffer as ArrayBuffer,
        fluid.uvs.buffer as ArrayBuffer,
        fluid.light.buffer as ArrayBuffer,
        fluid.wind.buffer as ArrayBuffer,
        fluid.leafNormal.buffer as ArrayBuffer,
        fluid.flutter.buffer as ArrayBuffer,
        fluid.tintable.buffer as ArrayBuffer,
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
