import { Simplex, hash2D } from './noise';
import { BlockId } from './BlockRegistry';
import { encodeBlockState, STATE_BERRY_READY } from './BlockState';
import { biomeAt, heightForBiome, type BiomeSample, type BiomeId } from './biomes';
import { ORE_DEFINITIONS, oreHash } from './oreDefinitions';
import { stampTrees } from './trees';
import { CHUNK_SIZE, WORLD_HEIGHT } from '../utils/constants';

/**
 * Процедурная генерация (чистая детерминированная функция мира по seed).
 * БЕЗ состояния: один и тот же (wx, wy, wz, seed) → один и тот же блок.
 *
 * Архитектура (после ретурна Фазы 5.3):
 *   1. biomeAt(x,z) — по климатическим полям (temperature, moisture).
 *      Высота НЕ влияет на выбор биома, только на overlay гор.
 *   2. heightForBiome(biome, x, z) — рельеф зависит от биома:
 *      пустыня — плоско, смешанный лес — холмы, тайга — холмы повыше,
 *      саванна — равнины, горы (overlay) — очень высокие.
 *   3. Снеговая линия — только в горах (по высоте) и в тайге (по холодам).
 *
 * Слои:
 *   рельеф (биом-зависимый + fbm2D) → y > ground: вода/воздух; y == ground: трава/песок/земля; ниже 3: камень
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

/** Реки: domain-warped ridge noise. Частоты подобраны под русла шириной 1–3 блока на крутом склоне */
const RIVER_FREQ = 0.021;
const RIVER_WARP_FREQ = 0.008;
const RIVER_WARP_AMP = 26;
/** Полуширина русла в единицах ridge-шума. */
const RIVER_HALF_WIDTH = 0.055;
/** Порог, с которого колонка считается водой. */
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
  private biomeSampleCache = new Map<string, BiomeSample>();
  private oreCellCache = new Map<string, { ore: (typeof ORE_DEFINITIONS)[number] | null; points: Set<string> }>();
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

  /**
   * Биом-срез в колонке (без высоты — климат на уровне моря).
   * Mountain overlay уже включён в sample.mountain.
   */
  private biomeSampleAt(wx: number, wz: number): BiomeSample {
    const key = `${wx},${wz}`;
    const hit = this.biomeSampleCache.get(key);
    if (hit) return hit;
    const sample = biomeAt(wx, wz, this.seed, SEA_LEVEL);
    if (this.biomeSampleCache.size >= 100_000) this.biomeSampleCache.clear();
    this.biomeSampleCache.set(key, sample);
    return sample;
  }

  /** Базовый рельеф по биому + шумовая добавка, непрерывный. Кэшируется */
  private baseHeightFloat(wx: number, wz: number): number {
    return this.cached('h', wx, wz, () => {
      const sample = this.biomeSampleAt(wx, wz);
      const biome = sample.primary;
      const mountain = sample.mountain;

      // Шумовые компоненты (сохраняем стиль рельефа)
      const continent = this.simplex.fbm2D(wx * 0.006, wz * 0.006, 2);
      const hills = this.simplex.fbm2D(wx * 0.02, wz * 0.02, 3);
      const detail = this.simplex.noise2D(wx * 0.06, wz * 0.06);

      // Базовая высота ЗАВИСИТ ОТ БИОМА:
      //  - Пустыня: почти плоская, небольшие дюны (амплитуда малая)
      //  - Смешанный лес: холмы и равнины, умеренная амплитуда
      //  - Тайга: холмы повыше + равнины, более пересечённый рельеф
      //  - Саванна: равнины с редкими холмами, сухая, открытая
      let base: number;
      switch (biome) {
        case 'desert':
          // Почти плоская, небольшие дюны, редкие скальные выходы
          base = SEA_LEVEL + 1.5 + continent * 2.5 + hills * 1.0 + detail * 0.4;
          break;
        case 'temperate':
          // Холмы и равнины, умеренная амплитуда
          base = SEA_LEVEL + 3 + continent * 5 + hills * 3 + detail * 1.0;
          break;
        case 'taiga':
          // Холмы повыше + равнины, более пересечённый рельеф
          base = SEA_LEVEL + 3 + continent * 6 + hills * 4 + detail * 1.5;
          break;
        case 'savanna':
          // Равнины с редкими холмами, сухая, открытая
          base = SEA_LEVEL + 2 + continent * 3 + hills * 1.5 + detail * 0.6;
          break;
        default:
          base = SEA_LEVEL + 3 + continent * 5 + hills * 3 + detail * 1.0;
      }

      // Пустынные дюны: abs-value noise делает широкие дюнные гряды
      if (biome === 'desert') {
        const duneRidge = 1 - Math.abs(this.simplex.noise2D(wx * 0.017, wz * 0.017));
        const duneRelief = (duneRidge * duneRidge * 7.0 - 1.6);
        base += duneRelief * 0.6; // умеренная дюновая текстура
      }

      // Саваннные холмы: редкие, низкие
      if (biome === 'savanna') {
        const hillNoise = this.simplex.noise2D(wx * 0.012, wz * 0.012);
        if (hillNoise > 0.6) {
          base += (hillNoise - 0.6) * 2.0;
        }
      }

      // Горный overlay: добавляется по mountainPotential (не по высоте)
      const ridge = 1 - Math.abs(this.simplex.noise2D(wx * 0.025, wz * 0.025));
      const mountainRelief = mountain * (3.0 + ridge * 35.0 + this.simplex.noise2D(wx * 0.055, wz * 0.055) * 2.5);
      return base + mountainRelief;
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
   */
  private lakeLevelAt(wx: number, wz: number): number {
    return this.cached('l', wx, wz, () => {
      const h0 = this.heightAt(wx, wz);
      if (h0 < SEA_LEVEL) return -1; // это океан, а не озеро

      // 1) Спуск по градиенту до дна бассейна (или до моря).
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

  /** Уровень русла вокруг колонки: низшая высота дна в окне (2w+1)². */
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
      const waterTop = this.waterLevelAt(wx, wz);
      if (wy <= waterTop) {
        if (wy === waterTop) {
          const sample = this.biomeSampleAt(wx, wz);
          // Лёд только в тайге (снеговая линия) или в горах — не в пустыне/саванне
          if (sample.snowline > 0.52 && sample.weights.desert < 0.45 && sample.weights.savanna < 0.45) {
            return sample.mountain > 0.20 && h >= 34 ? BlockId.Ice : BlockId.Snow;
          }
        }
        return BlockId.Water;
      }
      // Desert plants sit at y = h+1 (depth = -1): check BEFORE returning Air
      const sample = this.biomeSampleAt(wx, wz);
      if (sample.weights.desert > 0.52 && wy === h + 1) {
        const r = hash2D(wx, wz, this.seed ^ 0xDE1);
        if (r < 0.10) return BlockId.Cactus;
        if (r < 0.18) return BlockId.DeadBush;
        if (r < 0.58) return BlockId.DryGrass;
        return BlockId.Air;
      }
      return BlockId.Air;
    }
    if (this.caveAt(wx, wy, wz) && wy < h - 3) return BlockId.Air;

    const depth = h - wy;
    const atBeach = h <= SEA_LEVEL + 2;
    const inRiver = depth <= 1 && this.riverFactor(wx, wz) > 0;

    // Поверхность (depth === 0)
    if (depth === 0) {
      const sample = this.biomeSampleAt(wx, wz);
      const highMountainRock = sample.mountain > 0.20 && h >= 34;
      // Снег только в тайге (снеговая линия) или в горах — не в пустыне/саванне
      if (sample.snowline > 0.52 && sample.weights.desert < 0.45 && sample.weights.savanna < 0.45) {
        return highMountainRock ? BlockId.Snow : BlockId.SnowGrass;
      }
      if (highMountainRock) return BlockId.Stone;
      // Пустыня: поверхность — песок
      if (sample.weights.desert > 0.52) {
        return BlockId.Sand;
      }
      // Саванна: поверхность — земля/сухая трава, иногда песок у воды
      if (sample.weights.savanna > 0.52) {
        // У воды может быть песок, иначе — земля
        const nearWater = this.waterLevelAt(wx, wz) >= h;
        return nearWater && this.riverFactor(wx, wz) > 0.1 ? BlockId.Sand : BlockId.Dirt;
      }
      // Берег реки или пляж
      if (inRiver || atBeach) return BlockId.Gravel;
      return BlockId.Grass;
    }

    // Блок СНЕЗА поверхности (depth = -1): пустынные растения ставятся НА песок,
    // а не вместо него — так они видны на скриншотах и обнаруживаются witness.
    if (depth === -1) {
      const sample = this.biomeSampleAt(wx, wz);
      // Только в пустыне — кактус, мёртвый куст, сухая трава. Юкка убрана (теперь саванна-дерево).
      if (sample.weights.desert > 0.52) {
        const r = hash2D(wx, wz, this.seed ^ 0xDE1);
        if (r < 0.10) return BlockId.Cactus;       // 10% — кактус
        if (r < 0.18) return BlockId.DeadBush;    //  8% — мёртвый куст
        if (r < 0.58) return BlockId.DryGrass;    // 40% — сухая трава (cutout)
        return BlockId.Air;                        // 32% — воздух (над песок)
      }
      return BlockId.Air;
    }

    if (depth <= 2) {
      if (this.biomeSampleAt(wx, wz).weights.desert > 0.52) return BlockId.Sand;
      if (inRiver || atBeach) return BlockId.Gravel;
      return BlockId.Dirt;
    }

    // Рудные жилы
    const ore = this.oreAt(wx, wy, wz);
    if (ore !== BlockId.Air) return ore;
    if (depth <= 7 && this.biomeSampleAt(wx, wz).weights.desert > 0.52) return BlockId.Sandstone;
    return BlockId.Stone;
  }

  /** Детерминированные рудные жилы. */
  private oreAt(wx: number, wy: number, wz: number): number {
    const surface = Math.floor(this.groundHeightFloat(wx, wz));
    if (wy >= surface - 2) return BlockId.Air;

    const gx = Math.floor(wx / 8);
    const gy = Math.floor(wy / 8);
    const gz = Math.floor(wz / 8);
    for (let dx = 0; dx <= 1; dx++) {
      for (let dy = 0; dy <= 1; dy++) {
        for (let dz = 0; dz <= 1; dz++) {
          const cx = gx + dx, cy = gy + dy, cz = gz + dz;
          const cell = this.oreCell(cx, cy, cz);
          const ore = cell.ore;
          const depth = surface - wy;
          if (!ore || depth < ore.minDepth || depth > ore.maxDepth) continue;
          if (cell.points.has(`${wx},${wy},${wz}`)) return ore.blockId;
        }
      }
    }
    return BlockId.Air;
  }

  private oreCell(cx: number, cy: number, cz: number) {
    const key = `${cx},${cy},${cz}`;
    const hit = this.oreCellCache.get(key);
    if (hit) return hit;
    const ore = this.oreCellType(cx, cy, cz);
    const points = new Set<string>();
    if (ore) {
      const path = this.oreCellPath(cx, cy, cz);
      if (path.every(([x, y, z]) => this.isStoneHost(x, y, z, ore))) {
        for (const [x, y, z] of path) points.add(`${x},${y},${z}`);
      }
    }
    const cell = { ore, points };
    if (this.oreCellCache.size >= 16000) this.oreCellCache.clear();
    this.oreCellCache.set(key, cell);
    return cell;
  }

  private isStoneHost(wx: number, wy: number, wz: number, ore: (typeof ORE_DEFINITIONS)[number]): boolean {
    const surface = Math.floor(this.groundHeightFloat(wx, wz));
    const depth = surface - wy;
    if (depth < ore.minDepth || depth > ore.maxDepth || wy >= surface - 2) return false;
    if (this.caveAt(wx, wy, wz) && wy < surface - 3) return false;
    return true;
  }

  private oreCellType(cx: number, cy: number, cz: number) {
    const pick = (oreHash(cx, cy, cz, this.seed ^ 0x5a17) / 0x1_0000_0000);
    let cumulative = 0;
    for (const ore of ORE_DEFINITIONS) {
      cumulative += ore.frequency;
      if (pick < cumulative) return ore;
    }
    return null;
  }

  private oreCellPath(cx: number, cy: number, cz: number): Array<[number, number, number]> {
    const seed = oreHash(cx, cy, cz, this.seed ^ 0x0ae5);
    const length = 2 + (seed % 5);
    let x = cx * 8;
    let y = cy * 8;
    let z = cz * 8;
    const path: Array<[number, number, number]> = [[x, y, z]];
    const directions: ReadonlyArray<readonly [number, number, number]> = [
      [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
    ];
    let state = seed;
    while (path.length < length) {
      state = oreHash(state, path.length, seed, 0x71a1);
      const choices = directions.filter(([dx, dy, dz]) => {
        const nx = x + dx - cx * 8;
        const ny = y + dy - cy * 8;
        const nz = z + dz - cz * 8;
        return Math.abs(nx) <= 2 && Math.abs(ny) <= 2 && Math.abs(nz) <= 2
          && !path.some(([px, py, pz]) => px === x + dx && py === y + dy && pz === z + dz);
      });
      const [dx, dy, dz] = choices[state % choices.length];
      x += dx; y += dy; z += dz;
      path.push([x, y, z]);
    }
    return path;
  }

  /** Deterministic resource plant candidate for one global 6×6 cell. */
  private resourcePlantAt(wx: number, wz: number): number {
    const cellX = Math.floor(wx / 6);
    const cellZ = Math.floor(wz / 6);
    const px = cellX * 6 + Math.floor(hash2D(cellX, cellZ, this.seed ^ 0x51a7) * 6);
    const pz = cellZ * 6 + Math.floor(hash2D(cellX, cellZ, this.seed ^ 0x2e19) * 6);
    if (wx !== px || wz !== pz) return BlockId.Air;

    const ground = this.groundHeightAt(wx, wz);
    if (ground <= SEA_LEVEL + 1 || ground >= WORLD_HEIGHT - 2) return BlockId.Air;
    const surface = this.baseBlockAt(wx, ground, wz);
    // Поверхность для растений: трава, песок, земля, камень (горы), снег (тайга/горы)
    if (surface !== BlockId.Grass && surface !== BlockId.Sand && surface !== BlockId.Dirt
        && surface !== BlockId.Stone && surface !== BlockId.SnowGrass) return BlockId.Air;

    const sample = this.biomeSampleAt(wx, wz);
    const biome = sample.primary;
    const chance = hash2D(cellX, cellZ, this.seed ^ 0x7b31);
    const kind = hash2D(wx, wz, this.seed ^ 0x3a9d);

    // Рush near water
    let nextToWater = false;
    if (surface === BlockId.Sand || surface === BlockId.Dirt || surface === BlockId.Grass) {
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const level = this.waterLevelAt(wx + dx, wz + dz);
        if (level >= ground && this.baseBlockAt(wx + dx, level, wz + dz) === BlockId.Water) {
          nextToWater = true; break;
        }
      }
    }
    if (nextToWater && kind < 0.32) return BlockId.Reed;

    // --- ПУСТЫНЯ: кактусы, мёртвый куст, сухая трава. Без юкки (теперь саванна-дерево). ---
    if (biome === 'desert') {
      if (surface !== BlockId.Sand || chance > 0.20) return BlockId.Air;
      if (kind < 0.10) {
        const neighbors = [[1,0],[-1,0],[0,1],[0,-1]] as const;
        if (neighbors.some(([dx,dz]) => this.baseBlockAt(wx+dx, ground+1, wz+dz) !== BlockId.Air)) return BlockId.Air;
        return BlockId.Cactus;
      }
      // Юкка удалена из пустыни — теперь саванна-дерево
      return kind < 0.43 ? BlockId.DeadBush : BlockId.DryGrass;
    }

    // Горы: лишайники, редкая трава/грибы
    if (sample.mountain > 0.42) {
      if (surface === BlockId.Stone) return ground >= 40 && kind < 0.60 ? BlockId.Lichen : BlockId.Air;
      if (ground >= 40 && kind < 0.22) return BlockId.Lichen;
      if (chance > 0.10) return BlockId.Air;
      return kind < 0.25 ? BlockId.MushroomBrown : BlockId.TallGrass;
    }

    // ТАЙГА: брусника, грибы, редкая трава
    if (biome === 'taiga') {
      if (chance > 0.42) return BlockId.Air;
      if (kind < 0.34) return BlockId.BerryLingonberry;
      if (kind < 0.62) return kind < 0.48 ? BlockId.MushroomBrown : BlockId.MushroomRed;
      if (kind < 0.70) return BlockId.FlowerPoppy;
      if (kind < 0.76) return BlockId.FlowerChamomile;
      return BlockId.TallGrass;
    }

    // САВАННА: редкие кусты, сухая трава. Деревья (баобаб/саксаул/пальма/юкка) — через stampTrees.
    if (biome === 'savanna') {
      if (chance > 0.72) return BlockId.Air;
      if (kind < 0.15) return BlockId.DeadBush;      // редкий куст
      if (kind < 0.45) return BlockId.DryGrass;     // сухая трава
      if (kind < 0.60) return BlockId.FlowerPoppy;   // редкий цветок
      return BlockId.TallGrass;
    }

    // СМЕШАННЫЙ ЛЕС: ягоды, цветы, грибы, трава
    if (biome === 'temperate') {
      if (chance > 0.72) return BlockId.Air;
      if (kind < 0.12) return BlockId.BerryStrawberry;
      if (kind < 0.29) return BlockId.BerrySeaBuckthorn;
      if (kind < 0.36) return kind < 0.325 ? BlockId.MushroomBrown : BlockId.MushroomRed;
      if (kind < 0.51) return BlockId.FlowerPoppy;
      if (kind < 0.66) return BlockId.FlowerDandelion;
      if (kind < 0.81) return BlockId.FlowerChamomile;
      if (kind < 0.92) return BlockId.FlowerCornflower;
      return BlockId.TallGrass;
    }

    return BlockId.Air;
  }

  private stampResourcePlants(cx: number, cy: number, cz: number, out: Uint8Array): void {
    const size = CHUNK_SIZE;
    const ox = cx * size, oy = cy * size, oz = cz * size;
    const minCellX = Math.floor(ox / 6), maxCellX = Math.floor((ox + size - 1) / 6);
    const minCellZ = Math.floor(oz / 6), maxCellZ = Math.floor((oz + size - 1) / 6);
    for (let cellX = minCellX; cellX <= maxCellX; cellX++) {
      for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ++) {
        const wx = cellX * 6 + Math.floor(hash2D(cellX, cellZ, this.seed ^ 0x51a7) * 6);
        const wz = cellZ * 6 + Math.floor(hash2D(cellX, cellZ, this.seed ^ 0x2e19) * 6);
        if (wx < ox || wx >= ox + size || wz < oz || wz >= oz + size) continue;
        const raw = this.resourcePlantAt(wx, wz);
        if (raw === BlockId.Air) continue;
        const wy = this.groundHeightAt(wx, wz) + 1;
        const height = raw === BlockId.Cactus ? 1 + Math.floor(hash2D(wx, wz, this.seed ^ 0xCA71) * 3) : 1;
        for (let dy = 0; dy < height; dy++) {
          const ly = wy + dy - oy;
          if (ly < 0 || ly >= size) continue;
          const idx = wx - ox + size * (wz - oz) + size * size * ly;
          if (out[idx] === BlockId.Air) out[idx] = raw;
          else break;
        }
      }
    }
  }

  /** Блок рельефа БЕЗ деревьев и без растительности. */
  blockAt(wx: number, wy: number, wz: number): number {
    return this.baseBlockAt(wx, wy, wz);
  }

  /** Полный блок мира: рельеф + деревья. */
  blockAtWithTrees(wx: number, wy: number, wz: number): number {
    const base = this.baseBlockAt(wx, wy, wz);
    if (base !== BlockId.Air) return base;
    const h = this.heightAt(wx, wz);
    if (h <= SEA_LEVEL + 2) return base;
    let result: number = BlockId.Air;
    stampTrees(
      wx, wz, wx + 1, wz + 1,
      this.seed,
      (x, z) => this.groundHeightAt(x, z),
      SEA_LEVEL,
      (x, z) => this.waterLevelAt(x, z),
      (bx, by, bz, id) => {
        if (bx === wx && by === wy && bz === wz) result = id;
      },
    );
    if (result !== BlockId.Air) return result;
    const ground = this.groundHeightAt(wx, wz);
    if (wy === ground + 1) return this.resourcePlantAt(wx, wz);
    return base;
  }

  /** Заполняет воксельный массив чанка: рельеф + деревья + ресурсные растения. */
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
    // 1) Рельеф — линейный проход, без деревьев
    for (let y = 0; y < CHUNK_SIZE; y++) {
      for (let z = 0; z < SIZE; z++) {
        for (let x = 0; x < SIZE; x++) {
          const wx = originX + x;
          const wy = originY + y;
          const wz = originZ + z;
          out[x + SIZE * z + SIZE * SIZE * y] =
            wy < WORLD_HEIGHT ? this.baseBlockAt(wx, wy, wz) : BlockId.Air;
        }
      }
    }
    // 2) Деревья — отдельный проход
    stampTrees(
      originX, originZ, originX + SIZE, originZ + SIZE,
      this.seed,
      (x, z) => this.groundHeightAt(x, z),
      SEA_LEVEL,
      (x, z) => this.waterLevelAt(x, z),
      (wx, wy, wz, id) => {
        const x = wx - originX;
        const y = wy - originY;
        const z = wz - originZ;
        if (x < 0 || y < 0 || z < 0 || x >= SIZE || y >= CHUNK_SIZE || z >= SIZE) return;
        const idx = x + SIZE * z + SIZE * SIZE * y;
        if (out[idx] === BlockId.Air) out[idx] = id;
      },
    );
    // 3) Resource plants
    this.stampResourcePlants(cx, cy, cz, out);
    return out;
  }
}
