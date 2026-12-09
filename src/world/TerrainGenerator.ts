import { Simplex, hash2D } from './noise';
import { BlockId } from './BlockRegistry';
import { CHUNK_SIZE, WORLD_HEIGHT } from '../utils/constants';

/**
 * Процедурная генерация (чистая детерминированная функция мира по seed).
 * БЕЗ состояния: один и тот же (wx, wy, wz, seed) → один и тот же блок.
 *
 * Слои:
 *   рельеф (fbm2D) → y > ground: вода/воздух; y == ground: трава/песок; ниже 3: земля; глубже: камень
 *   реки (domain-warped ridge noise) → русло с песчаной отмосткой, вода 1 блока
 *   озёра (сток-впадина + кольцевая перетечка вокруг локального минимума) → до 4 блоков глубины
 *   океан (всё ниже SEA_LEVEL) → статичная вода до уровня 14 (не тикает)
 *   пещеры (noise3D) → тоннели в камне
 *   деревья (хеш по колонке) → ствол + крона
 *
 * Все 2D-функции кэшируются по колонке (Map с жёстким лимитом) — иначе
 * вода/реки считались бы на каждую воздушную ячейку.
 */

export const SEED = 1337;
export const SEA_LEVEL = 14;

const BASE_HEIGHT = 24;
const AMP = 18;
const DETAIL_AMP = 6;

/** Реки: domain-warped ridge noise. Частоты подобраны под русла шириной 1–3 блока на крутом склоне */
const RIVER_FREQ = 0.021;
const RIVER_WARP_FREQ = 0.008;
const RIVER_WARP_AMP = 26;
/** Полуширина русла в единицах ridge-шума. 0.030 давало русло шириной 1 колонку —
 *  вода распадалась на одиночные квады-«ромбы» на склонах. */
const RIVER_HALF_WIDTH = 0.055;
/** Порог, с которого колонка считается водой. Ниже — только вырезанное дно без воды:
 *  река остаётся непрерывной в центре русла, но не «протекает» тонкой плёнкой по склону. */
const RIVER_WATER_CORE = 0.62;
/** Полуразмер окна, по которому берётся уровень русла (низшая точка). 1 = 3×3. */
const RIVER_LEVEL_WINDOW = 1;
const RIVER_DEPTH = 2.2;
/** Озёра: радиус кольцевой перетечки и максимальная глубина воды */
const LAKE_RING_RADIUS = 30;
const LAKE_MAX_DEPTH = 4;
const LAKE_RING_SAMPLES = 24;
const NEIGH8: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

const smooth01 = (t: number): number => {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
};

export class TerrainGenerator {
  private simplex: Simplex;
  /** Кэш колонковых (2D) величин: ключ `${wx},${wz}` */
  private cache = new Map<string, number>();
  private static readonly CACHE_LIMIT = 400_000;

  constructor(public readonly seed: number = SEED) {
    this.simplex = new Simplex(seed);
  }

  private cached(ns: string, wx: number, wz: number, fn: () => number): number {
    if (!Number.isInteger(wx) || !Number.isInteger(wz)) return fn();
    const key = `${ns}${wx},${wz}`;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    const value = fn();
    if (this.cache.size >= TerrainGenerator.CACHE_LIMIT) this.cache.clear();
    this.cache.set(key, value);
    return value;
  }

  /** Базовый рельеф (шумовая добавка над BASE_HEIGHT), непрерывный. Кэшируется */
  private baseHeightFloat(wx: number, wz: number): number {
    return this.cached('h', wx, wz, () => {
      const continent = this.simplex.fbm2D(wx * 0.006, wz * 0.006, 2);
      const hills = this.simplex.fbm2D(wx * 0.02, wz * 0.02, 3);
      const detail = this.simplex.noise2D(wx * 0.06, wz * 0.06);
      return BASE_HEIGHT + continent * AMP + hills * DETAIL_AMP + detail * 2;
    });
  }

  heightAt(wx: number, wz: number): number {
    const h = this.baseHeightFloat(wx, wz);
    return Math.max(2, Math.min(WORLD_HEIGHT - 16, Math.round(h)));
  }

  /** Фактор русла реки в колонке: 1 в центре → 0 на отмостке */
  riverFactor(wx: number, wz: number): number {
    return this.cached('r', wx, wz, () => {
      const warpX = this.simplex.fbm2D(wx * RIVER_WARP_FREQ + 100.3, wz * RIVER_WARP_FREQ + 100.3, 2) * RIVER_WARP_AMP;
      const warpZ = this.simplex.fbm2D(wx * RIVER_WARP_FREQ + 37.7, wz * RIVER_WARP_FREQ + 37.7, 2) * RIVER_WARP_AMP;
      const rn = this.simplex.fbm2D((wx + warpX) * RIVER_FREQ + 71.9, (wz + warpZ) * RIVER_FREQ + 71.9, 3);
      const d = Math.abs(rn);
      if (d >= RIVER_HALF_WIDTH) return 0;
      return smooth01(1 - d / RIVER_HALF_WIDTH);
    });
  }

  /** Поверхность земли с вырезами под реки (непрерывная). Кэшируется */
  private groundHeightFloat(wx: number, wz: number): number {
    return this.cached('g', wx, wz, () => {
      const h = this.baseHeightFloat(wx, wz);
      if (h <= SEA_LEVEL + 0.5) return h; // море и береговую линию не режем
      const rf = this.riverFactor(wx, wz);
      if (rf <= 0) return h;
      return h - RIVER_DEPTH * rf;
    });
  }

  /** Верхний твёрдый блок колонки (целочисленный) */
  groundHeightAt(wx: number, wz: number): number {
    const g = this.groundHeightFloat(wx, wz);
    return Math.max(2, Math.min(WORLD_HEIGHT - 16, Math.floor(g)));
  }

  /**
   * Уровень озёрной воды в колонке (-1 — озера нет).
   * Алгоритм: спуск по градиенту до дна бассейна (или до моря),
   * затем уровень = min(дно + LAKE_MAX_DEPTH, кольцевая перетечка радиусом LAKE_RING_RADIUS).
   * Спуск конfluentный даже на террасах: плато (nh == ch) не обрывают поиск —
   * идём по самому низкому НЕПОСЕЩЁННОМУ соседу с лексикографическим tie-break,
   * поэтому все колонки одного бассейна сходятся в один и тот же пит → уровень единый.
   * Кэшируется по колонке.
   */
  private lakeLevelAt(wx: number, wz: number): number {
    return this.cached('l', wx, wz, () => {
      const h0 = this.heightAt(wx, wz);
      if (h0 < SEA_LEVEL) return -1; // это океан, а не озеро

      // 1) Спуск по градиенту до дна бассейна (или до моря).
      // Посещённые клетки помечаем — плато перестают «ловить» спуск,
      // выбор детерминирован глобальным правилом (мин. высота, затем мин. x, затем мин. z).
      let cx = wx, cz = wz, ch = h0;
      const visited = new Set<string>([`${cx},${cz}`]);
      for (let step = 0; step < 64; step++) {
        let found = false;
        let bestH = Infinity, bx = cx, bz = cz;
        for (const [dx, dz] of NEIGH8) {
          const nx = cx + dx, nz = cz + dz;
          if (visited.has(`${nx},${nz}`)) continue;
          const nh = this.heightAt(nx, nz);
          if (nh > ch) continue; // вверх не идём (равные — можно, по плато)
          if (!found || nh < bestH || (nh === bestH && (nx < bx || (nx === bx && nz < bz)))) {
            bestH = nh; bx = nx; bz = nz; found = true;
          }
        }
        if (!found) break; // локальный пит — дно бассейна
        cx = bx; cz = bz; ch = bestH;
        visited.add(`${cx},${cz}`);
        if (ch < SEA_LEVEL) return -1; // стекает в море — озера нет
      }

      // 2) Перетечка: самая низкая точка кольца вокруг дна бассейна
      let ringMin = Infinity;
      for (let k = 0; k < LAKE_RING_SAMPLES; k++) {
        const a = (k / LAKE_RING_SAMPLES) * Math.PI * 2;
        const rh = this.heightAt(
          Math.round(cx + Math.cos(a) * LAKE_RING_RADIUS),
          Math.round(cz + Math.sin(a) * LAKE_RING_RADIUS),
        );
        if (rh < ringMin) ringMin = rh;
      }
      const level = Math.min(ch + LAKE_MAX_DEPTH, Math.floor(ringMin));
      if (level <= Math.floor(this.groundHeightFloat(wx, wz))) return -1; // не выше земли
      return level;
    });
  }

  /** Уровень русла вокруг колонки: низшая высота дна в окне (2w+1)².
   *
   *  Уровень НЕ зависит от самой колонки — только от её окружения. Это ключевое
   *  свойство: две соседние колонки видят почти одно и то же окно, поэтому получают
   *  одинаковый уровень и вода образует связную полосу, а не набор одиночных квадов.
   *  Плюс вода никогда не поднимается выше низшей точки — не «висит» в воздухе.
   */
  private riverLevelNear(wx: number, wz: number): number {
    return this.cached('rl', wx, wz, () => {
      const w = RIVER_LEVEL_WINDOW;
      let min = Infinity;
      for (let dx = -w; dx <= w; dx++) {
        for (let dz = -w; dz <= w; dz++) {
          const nh = this.heightAt(wx + dx, wz + dz);
          if (nh < min) min = nh;
        }
      }
      return min;
    });
  }

  /** Верхняя водная ячейка колонки (y), либо -1. Кэшируется */
  waterLevelAt(wx: number, wz: number): number {
    return this.cached('w', wx, wz, () => {
      const hBase = this.baseHeightFloat(wx, wz);
      if (hBase < SEA_LEVEL) return SEA_LEVEL; // океан: статичная вода до y=14 (не тикает)
      const surf = this.groundHeightAt(wx, wz);
      let top = -1;
      const rf = this.riverFactor(wx, wz);
      if (rf > RIVER_WATER_CORE) {
        // Вода только в ядре русла. Уровень — низшая точка окрестности (общий для
        // соседей) ⇒ связная полоса воды, никогда не выше собственного водосбора.
        // Раньше здесь было surf + 1 на колонку: на склоне это давало висячие
        // ромбы воды над землёй — те самые «штрихи» на берегу.
        const waterY = Math.min(surf, this.riverLevelNear(wx, wz));
        if (waterY > SEA_LEVEL) top = Math.max(top, waterY);
      }
      const lakeY = this.lakeLevelAt(wx, wz);
      if (lakeY > surf) top = Math.max(top, lakeY);
      return top;
    });
  }

  private caveAt(wx: number, wy: number, wz: number): boolean {
    // Пещеры только глубоко под поверхностью
    const n = this.simplex.noise3D(wx * 0.035, wy * 0.05, wz * 0.035);
    return n > 0.72;
  }

  /** Базовый рельеф на координате (без деревьев) */
  baseBlockAt(wx: number, wy: number, wz: number): number {
    const g = this.groundHeightFloat(wx, wz);
    const h = Math.floor(g);
    if (wy > h) {
      // Воздух → может быть водой (океан/озеро/река)
      const waterTop = this.waterLevelAt(wx, wz);
      return wy <= waterTop ? BlockId.Water : BlockId.Air;
    }
    if (this.caveAt(wx, wy, wz) && wy < h - 3) return BlockId.Air;

    const atBeach = h <= SEA_LEVEL + 2;
    const inRiver = this.riverFactor(wx, wz) > 0 && wy >= h - 1; // песчаная отмостка русла
    if (wy === h) return atBeach || inRiver ? BlockId.Sand : BlockId.Grass;
    if (wy >= h - 2) return atBeach || inRiver ? BlockId.Sand : BlockId.Dirt;
    return BlockId.Stone;
  }

  /** Является ли колонка стволом дерева (детерминированно по хешу) */
  private treeAt(wx: number, wz: number): { baseY: number; isTrunk: boolean } | null {
    // Редкая плотность: ~4% колонок
    // Редкая плотность: ~0.8% колонок
    const r = hash2D(wx, wz, this.seed ^ 0x9e3779b9);
    if (r > 0.008) return null;
    const h = this.groundHeightAt(wx, wz); // вырезанное русло — земля может быть ниже
    if (h <= SEA_LEVEL + 2) return null; // не на пляже
    if (this.waterLevelAt(wx, wz) >= h) return null; // колонка затоплена — дерева нет
    return { baseY: h + 1, isTrunk: true };
  }

  /** Полный блок с учётом деревьев вокруг (крона мешает? нет — деревья не пересекаются по плотности хеша относительно редкие; проверяем 3×3 соседние колонки на кроны) */
  blockAt(wx: number, wy: number, wz: number): number {
    // 1) Свой ствол
    const t = this.treeAt(wx, wz);
    if (t && wy >= t.baseY && wy < t.baseY + 4) return BlockId.Log;

    // 2) Крона: проверяем стволы в радиусе 2
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        if (dx === 0 && dz === 0) continue;
        const tx = wx + dx;
        const tz = wz + dz;
        const tr = hash2D(tx, tz, this.seed ^ 0x9e3779b9);
        if (tr > 0.008) continue;
        const th = this.groundHeightAt(tx, tz);
        if (th <= SEA_LEVEL + 2) continue;
        if (this.waterLevelAt(tx, tz) >= th) continue; // затопленный ствол — кроны нет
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
