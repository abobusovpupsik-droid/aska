import { BlockId, isOpaque, isLeaves, blockLightValue } from './BlockRegistry';
import { blockIdOf, normalizeBlockState } from './BlockState';
import type { VolumeLike } from './volume';
import { volIndex, voxelAt, skyAt, blockLightAt } from './volume';

/**
 * Создание паддинг-колонны 34×66 и flood-fill освещения (Шаг 4).
 * Чистая детерминированная функция — вызывается из Web Worker'а
 * (генерация чанков) и из main thread (синхронный ремешинг после правок).
 *
 * Координаты: px,pz ∈ [0,34), gy ∈ [0,66). wy = gy − 1.
 * Колонна всегда покрывает y ∈ [-1, 64] — в нашем мире рельеф ≤ ~50,
 * поэтому свет считается полностью корректно внутри этой коробки.
 */

export const VOL_P = 34;
export const VOL_H = 66;
const TOP_LIGHT = 15;
const LEAF_ATTENUATION = 6; // каждое пройденное «сквозь листву» уменьшает свет

export interface PaddedVolume extends VolumeLike {
  /** Сериализованные данные для передачи в main thread */
  sliceVoxels(cy: number): Uint16Array;
  /**
   * Срез карты небесного света (32³) — нужен main thread'у, чтобы после
   * правки блока пересчитывать свет ЛОКАЛЬНО, а не flood-fill'ом по всей
   * колонне (именно этот flood-fill и был фризом при ломании блока).
   */
  sliceSky(cy: number): Uint8Array;
  /** Срез карты блочного света (32³) — то же самое для Glowrock */
  sliceBlockLight(cy: number): Uint8Array;
}

export interface PaddedVolumeOptions {
  /** Детерминированная генерация блока (мировые координаты) */
  fallback: (x: number, y: number, z: number) => number;
  /** Правки игрока поверх генерации (мировые координаты) */
  edits: Array<{ x: number; y: number; z: number; id: number }>;
  /** Координаты колонны в чанках */
  cx: number;
  cz: number;
  /**
   * Быстрый путь для правки блока: пропустить полный flood-fill света.
   *
   * Блок в игре меняется на уже сгенерированном и уже освещённом участке.
   * Полный BFS по 34×34×66 (≈76 тысяч ячеек) — это и есть фриз на полкадра.
   * С генерацией в воркере свет пересчитывать заново не нужно: мы берём
   * маску «какие воксели поменялись» и пересчитываем свет ЛОКАЛЬНО вокруг
   * правки (см. World.applyLocalLight).
   */
  noLight?: boolean;
}

/** Срез 32³ из паддинга (gy 1..32 для cy=0, gy 33..64 для cy=1) */
function sliceChannel(channel: Uint16Array, sliceCy: number): Uint16Array;
function sliceChannel(channel: Uint8Array, sliceCy: number): Uint8Array;
function sliceChannel(channel: Uint8Array | Uint16Array, sliceCy: number): Uint8Array | Uint16Array {
  const P = VOL_P;
  const out = channel instanceof Uint16Array
    ? new Uint16Array(32 * 32 * 32)
    : new Uint8Array(32 * 32 * 32);
  const gy0 = sliceCy * 32 + 1;
  let o = 0;
  for (let y = 0; y < 32; y++) {
    for (let z = 0; z < 32; z++) {
      for (let x = 0; x < 32; x++) {
        out[o++] = channel[(x + 1) + P * (z + 1) + P * P * (gy0 + y)];
      }
    }
  }
  return out;
}

export function createPaddedVolume(options: PaddedVolumeOptions): PaddedVolume {
  const { fallback, edits, cx, cz } = options;
  const noLight = options.noLight === true;
  const P = VOL_P;
  const H = VOL_H;
  const originX = cx * 32;
  const originZ = cz * 32;

  const voxels = new Uint16Array(P * P * H);
  const sky = new Uint8Array(P * P * H);
  const block = new Uint8Array(P * P * H);

  // --- 1) Заполнение вокселей ---
  for (let gy = 0; gy < H; gy++) {
    const wy = gy - 1;
    for (let pz = 0; pz < P; pz++) {
      const wz = originZ + pz - 1;
      for (let px = 0; px < P; px++) {
        const wx = originX + px - 1;
        const idx = volIndex({ P, H, originX, originZ, voxels, sky, block }, px, gy, pz);
        let id: number;
        if (wy < 0) id = BlockId.Stone; // «низ мира» — камень
        else if (wy > 64) id = BlockId.Air;
        else id = normalizeBlockState(fallback(wx, wy, wz));
        voxels[idx] = id;
      }
    }
  }

  // --- 2) Правки поверх генерации ---
  for (const e of edits) {
    const px = e.x - originX + 1;
    const gy = e.y + 1;
    const pz = e.z - originZ + 1;
    if (px >= 0 && px < P && gy >= 0 && gy < H && pz >= 0 && pz < P) {
      voxels[volIndex({ P, H, originX, originZ, voxels, sky, block }, px, gy, pz)] = normalizeBlockState(e.id);
    }
  }

  const volume: PaddedVolume = {
    P,
    H,
    originX,
    originZ,
    voxels,
    sky,
    block,
    sliceVoxels(sliceCy: number): Uint16Array {
      return sliceChannel(voxels, sliceCy);
    },
    sliceSky(sliceCy: number): Uint8Array {
      return sliceChannel(sky, sliceCy);
    },
    sliceBlockLight(sliceCy: number): Uint8Array {
      return sliceChannel(block, sliceCy);
    },
  };

  // Быстрый путь (правка блока): свет не считаем вовсе — его приносит
  // вызывающая сторона в готовых буферах, меняются только правленые ячейки.
  if (noLight) return volume;

  // --- 3) Sky light: вертикальный проход колонны ---
  // Сверху вниз: воздух сохраняет свет колонны (15), листва ослабляет,
  // непрозрачные блоки обнуляют. Это корректно для Hills (рельеф блокирует),
  // а пещеры оставляет тёмными с последующим горизонтальным BFS.
  for (let pz = 0; pz < P; pz++) {
    for (let px = 0; px < P; px++) {
      let light = TOP_LIGHT;
      for (let gy = H - 1; gy >= 0; gy--) {
        const idx = volIndex(volume, px, gy, pz);
        const v = voxels[idx];
        const id = blockIdOf(v);
        if (isLeaves(id)) {
          sky[idx] = light;
          light = Math.max(0, light - LEAF_ATTENUATION);
        } else if (isOpaque(id)) {
          sky[idx] = 0;
          light = 0;
        } else {
          sky[idx] = light;
        }
      }
    }
  }
  // Горизонтальное/вертикальное распространение (BFS, −1 за шаг)
  floodFill(volume, sky, (v) => isOpaque(blockIdOf(v)));

  // --- 4) Block light: от источников (Glowrock), BFS −1 ---
  const seeds: number[] = [];
  for (let gy = 0; gy < H; gy++) {
    for (let pz = 0; pz < P; pz++) {
      for (let px = 0; px < P; px++) {
        const idx = volIndex(volume, px, gy, pz);
        const emit = blockLightValue(blockIdOf(voxels[idx]));
        if (emit > 0) {
          block[idx] = emit;
          seeds.push(idx);
        }
      }
    }
  }
  floodFillFromSeeds(volume, block, seeds, (v) => isOpaque(blockIdOf(v)));

  return volume;
}

/** BFS из всех ячеек с light > 0, уменьшение на 1 за шаг, через непрозрачное — нельзя */
function floodFill(
  volume: VolumeLike,
  grid: Uint8Array,
  isBlocked: (v: number) => boolean,
): void {
  const P = volume.P;
  const H = volume.H;
  const queue = new Int32Array(P * P * H);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] > 0) queue[tail++] = i;
  }
  spread(volume, grid, queue, () => head, (h) => (head = h), () => tail, (t) => (tail = t), isBlocked);
}

function floodFillFromSeeds(
  volume: VolumeLike,
  grid: Uint8Array,
  seeds: number[],
  isBlocked: (v: number) => boolean,
): void {
  const P = volume.P;
  const H = volume.H;
  const queue = new Int32Array(P * P * H);
  for (let i = 0; i < seeds.length; i++) queue[i] = seeds[i];
  let head = 0;
  let tail = seeds.length;

  spread(
    volume,
    grid,
    queue,
    () => head,
    (h) => (head = h),
    () => tail,
    (t) => (tail = t),
    isBlocked,
  );
}

const DIRS = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
] as const;

function spread(
  volume: VolumeLike,
  grid: Uint8Array,
  queue: Int32Array,
  getHead: () => number,
  setHead: (n: number) => void,
  getTail: () => number,
  setTail: (n: number) => void,
  isBlocked: (v: number) => boolean,
): void {
  const P = volume.P;
  const H = volume.H;
  let head = getHead();
  let tail = getTail();

  while (head < tail) {
    const idx = queue[head++];
    const cur = grid[idx];
    if (cur <= 1) continue;

    // Распаковываем индекс → px, gy, pz
    const gy = Math.floor(idx / (P * P));
    const rem = idx - gy * P * P;
    const pz = Math.floor(rem / P);
    const px = rem - pz * P;

    for (const [dx, dy, dz] of DIRS) {
      const nx = px + dx;
      const ny = gy + dy;
      const nz = pz + dz;
      if (nx < 0 || nx >= P || ny < 0 || ny >= H || nz < 0 || nz >= P) continue;
      const nIdx = nx + P * nz + P * P * ny;
      if (isBlocked(blockIdOf(volume.voxels[nIdx]))) continue; // непрозрачное не пропускает свет
      const candidate = cur - 1;
      if (grid[nIdx] < candidate) {
        grid[nIdx] = candidate;
        queue[tail++] = nIdx;
      }
    }
  }

  setHead(head);
  setTail(tail);
}
