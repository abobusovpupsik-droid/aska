import { Simplex, hash2D } from './noise';
import { BlockId } from './BlockRegistry';
import { CHUNK_SIZE, WORLD_HEIGHT } from '../utils/constants';

/**
 * Процедурная генерация (чистая детерминированная функция мира по seed).
 * БЕЗ состояния: один и тот же (wx, wy, wz, seed) → один и тот же блок.
 *
 * Слои:
 *   рельеф (fbm2D) → y > h: воздух; y == h: трава/песок; ниже 3: земля; глубже: камень
 *   пещеры (noise3D) → тоннели в камне
 *   деревья (хеш по колонке) → ствол + крона
 */

export const SEED = 1337;
export const SEA_LEVEL = 12;

const BASE_HEIGHT = 24;
const AMP = 18;
const DETAIL_AMP = 6;

export class TerrainGenerator {
  private simplex: Simplex;

  constructor(public readonly seed: number = SEED) {
    this.simplex = new Simplex(seed);
  }

  heightAt(wx: number, wz: number): number {
    const continent = this.simplex.fbm2D(wx * 0.006, wz * 0.006, 2);
    const hills = this.simplex.fbm2D(wx * 0.02, wz * 0.02, 3);
    const detail = this.simplex.noise2D(wx * 0.06, wz * 0.06);
    const h = BASE_HEIGHT + continent * AMP + hills * DETAIL_AMP + detail * 2;
    return Math.max(2, Math.min(WORLD_HEIGHT - 16, Math.round(h)));
  }

  private caveAt(wx: number, wy: number, wz: number): boolean {
    // Пещеры только глубоко под поверхностью
    const n = this.simplex.noise3D(wx * 0.035, wy * 0.05, wz * 0.035);
    return n > 0.72;
  }

  /** Базовый рельеф на координате (без деревьев) */
  baseBlockAt(wx: number, wy: number, wz: number): number {
    const h = this.heightAt(wx, wz);
    if (wy > h) return BlockId.Air;
    if (this.caveAt(wx, wy, wz) && wy < h - 3) return BlockId.Air;

    const atBeach = h <= SEA_LEVEL + 2;
    if (wy === h) return atBeach ? BlockId.Sand : BlockId.Grass;
    if (wy >= h - 2) return atBeach ? BlockId.Sand : BlockId.Dirt;
    return BlockId.Stone;
  }

  /** Является ли колонка стволом дерева (детерминированно по хешу) */
  private treeAt(wx: number, wz: number): { baseY: number; isTrunk: boolean } | null {
    // Редкая плотность: ~4% колонок
    // Редкая плотность: ~0.8% колонок
    const r = hash2D(wx, wz, this.seed ^ 0x9e3779b9);
    if (r > 0.008) return null;
    const h = this.heightAt(wx, wz);
    if (h <= SEA_LEVEL + 2) return null; // не на пляже
    return { baseY: h + 1, isTrunk: true };
  }

  /** Полный блок с учётом деревьев вокруг (крона мешает? нет — деревья не пересекаются по плотности хеша относительно редкие; проверяем 3×3 соседние колонки на кроны) */
  blockAt(wx: number, wy: number, wz: number): number {
    // 1) Свой ствол
    const t = this.treeAt(wx, wz);
    if (t && wy >= t.baseY && wy < t.baseY + 4) return BlockId.Log;

    // 2) Крона: проверяем стволы в радиусе 2
    const h = this.heightAt(wx, wz);
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        if (dx === 0 && dz === 0) continue;
        const tx = wx + dx;
        const tz = wz + dz;
        const tr = hash2D(tx, tz, this.seed ^ 0x9e3779b9);
        if (tr > 0.008) continue;
        const th = this.heightAt(tx, tz);
        if (th <= SEA_LEVEL + 2) continue;
        const baseY = th + 1;
        const crownCenterY = baseY + 4;
        const dy = wy - crownCenterY;
        if (Math.abs(dy) <= 1) {
          const adx = Math.abs(dx);
          const adz = Math.abs(dz);
          // Углы кроны скругляем
          if (adx === 2 && adz === 2) continue;
          if (wy >= crownCenterY - 1 && wy <= crownCenterY && adx <= 2 && adz <= 2)
            return BlockId.Leaves;
        }
        if (dy === 2 && dx === 0 && dz === 0) return BlockId.Leaves;
      }
    }

    return this.baseBlockAt(wx, wy, wz);
  }

  /** Заполняет воксельный массив чанка (локальные 0..SIZE-1). Правки editLog применяются в вызывающем коде. */
  fillChunk(
    cx: number,
    cy: number,
    cz: number,
    out: Uint8Array,
  ): Uint8Array {
    const SIZE = CHUNK_SIZE;
    const originX = cx * SIZE;
    const originY = cy * CHUNK_SIZE;
    const originZ = cz * SIZE;
    for (let y = 0; y < CHUNK_SIZE; y++) {
      for (let z = 0; z < SIZE; z++) {
        for (let x = 0; x < SIZE; x++) {
          const wx = originX + x;
          const wy = originY + y;
          const wz = originZ + z;
          out[x + SIZE * z + SIZE * SIZE * y] =
            wy < WORLD_HEIGHT ? this.blockAt(wx, wy, wz) : BlockId.Air;
        }
      }
    }
    return out;
  }
}
