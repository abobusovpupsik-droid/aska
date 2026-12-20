import { Simplex, hash2D } from './noise';
import { BlockId } from './BlockRegistry';
import { encodeBlockState, STATE_BERRY_READY } from './BlockState';
import { biomeAt, heightForBiome, isAboveSnowline, type BiomeSample, type BiomeId } from './biomes';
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

// The former world generator used this broad, continuous multi-scale field as
// its terrain backbone. Keep a modest biome-specific blend of it: climates and
// regional biomes shape the local profile, but should not erase the old
// continent-scale landforms and leave isolated overlay peaks above a flat map.
const LEGACY_BASE_HEIGHT = 24;
const LEGACY_CONTINENT_AMP = 18;
const LEGACY_HILLS_AMP = 6;
const LEGACY_DETAIL_AMP = 2;
const LEGACY_BACKBONE_BLEND: Record<BiomeId, number> = {
  desert: 0.30,
  temperate: 0.40,
  taiga: 0.42,
  savanna: 0.30,
};
const ASIAN_BACKBONE_BLEND = 0.34;
const RAINBOW_BACKBONE_BLEND = 0.24;
const MOUNTAIN_SURFACE_MIN_WEIGHT = 0.20;
const MOUNTAIN_SURFACE_MIN_HEIGHT = 34;

/** Реки: domain-warped ridge noise. Частоты подобраны под русла шириной 1–3 блока на крутом склоне */
const RIVER_FREQ = 0.004;
const RIVER_WARP_FREQ = 0.0015;
const RIVER_WARP_AMP = 45;
/** Euclidean half-width (in blocks) of the carved river bed around its zero contour. */
const RIVER_HALF_WIDTH = 1.95;
/** Порог, с которого колонка считается водой. */
const RIVER_WATER_CORE = 0.40;
const RIVER_DEPTH = 1.6;
/** Озёра: радиус кольцевой перетечки и максимальная глубина воды */
const LAKE_RING_RADIUS = 30;
const LAKE_MAX_DEPTH = 4;
const LAKE_RING_SAMPLES = 24;
const LAKE_DRAINAGE_MAX_STEPS = 64;
type LakeDrainageEntry =
  | { x: number; z: number; height: number }
  | { terminal: true; level: number; steps: number; next?: { x: number; z: number; height: number } };

const NEIGH8: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];
const LAKE_RING_OFFSETS: ReadonlyArray<readonly [number, number]> = Array.from(
  { length: LAKE_RING_SAMPLES },
  (_, k) => {
    const angle = (k / LAKE_RING_SAMPLES) * Math.PI * 2;
    return [Math.round(Math.cos(angle) * LAKE_RING_RADIUS), Math.round(Math.sin(angle) * LAKE_RING_RADIUS)] as const;
  },
);
const CACHE_COORD_OFFSET = 1_000_000;
const CACHE_COORD_WIDTH = 2_000_001;
const CACHE_NAMESPACE_ID: Readonly<Record<string, number>> = {
  hr: 0, h: 1, rr: 2, r: 3, g: 4, l: 5, w: 6, p: 7,
};
const CACHE_NAMESPACE_COUNT = 8;

/** Collision-free integer coordinate pair for the common world range. */
function packedCoordinateKey(wx: number, wz: number): number | undefined {
  if (!Number.isInteger(wx) || !Number.isInteger(wz)
      || Math.abs(wx) > CACHE_COORD_OFFSET || Math.abs(wz) > CACHE_COORD_OFFSET) return undefined;
  return (wx + CACHE_COORD_OFFSET) * CACHE_COORD_WIDTH + (wz + CACHE_COORD_OFFSET);
}

function coordinateCacheKey(wx: number, wz: number): number | string {
  const packed = packedCoordinateKey(wx, wz);
  return packed === undefined ? `${wx},${wz}` : packed;
}

const smooth01 = (t: number): number => {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
};

export class TerrainGenerator {
  private simplex: Simplex;
  /** Кэш колонковых (2D) величин: ключ `${wx},${wz}` */
  private cache = new Map<number | string, number>();
  /** Numeric-key integer heights bypass repeated float-height work in lake walks. */
  private integerHeightCache = new Map<number, number>();
  private biomeSampleCache = new Map<number | string, BiomeSample>();
  private oreCellCache = new Map<string, { ore: (typeof ORE_DEFINITIONS)[number] | null; points: Set<string> }>();
  /** Shared downhill-lake next steps and basin spill levels amortize nearby queries. */
  private lakeDrainageCache = new Map<number | string, LakeDrainageEntry>();
  /** One-entry, bounded refill cache. The stored copy is never exposed to callers. */
  private recentChunk: { cx: number; cy: number; cz: number; blocks: Uint16Array } | null = null;
  private static readonly CACHE_LIMIT = 400_000;
  private static readonly INTEGER_HEIGHT_CACHE_LIMIT = 200_000;
  private static readonly LAKE_DRAINAGE_CACHE_LIMIT = 65_536;

  constructor(public seed: number = SEED) {
    this.simplex = new Simplex(seed);
  }

  /** Reseed a pre-created game shell before loading an imported save. */
  reseed(seed: number): void {
    this.seed = seed;
    this.simplex = new Simplex(seed);
    this.cache.clear();
    this.integerHeightCache.clear();
    this.biomeSampleCache.clear();
    this.oreCellCache.clear();
    this.lakeDrainageCache.clear();
    this.recentChunk = null;
  }

  /** Benchmark hook: drop only the completed-buffer memo, preserving terrain/noise caches. */
  invalidateRecentChunkForTests(): void {
    this.recentChunk = null;
  }

  private cached(ns: string, wx: number, wz: number, fn: () => number): number {
    if (!Number.isInteger(wx) || !Number.isInteger(wz)) return fn();
    const pair = packedCoordinateKey(wx, wz);
    const namespace = CACHE_NAMESPACE_ID[ns];
    const key = pair === undefined || namespace === undefined
      ? `${ns}${wx},${wz}`
      : pair * CACHE_NAMESPACE_COUNT + namespace;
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
    const key = coordinateCacheKey(wx, wz);
    const hit = this.biomeSampleCache.get(key);
    if (hit) return hit;
    const sample = biomeAt(wx, wz, this.seed, SEA_LEVEL);
    if (this.biomeSampleCache.size >= 100_000) this.biomeSampleCache.clear();
    this.biomeSampleCache.set(key, sample);
    return sample;
  }

  /** Stone/Snow caps only belong to an elevated, positively weighted mountain. */
  private isMountainSurface(sample: BiomeSample, ground: number): boolean {
    return sample.mountain > MOUNTAIN_SURFACE_MIN_WEIGHT && ground >= MOUNTAIN_SURFACE_MIN_HEIGHT;
  }

  /** Dirt beneath a mountain cap becomes stone wherever a cardinal slope face is exposed. */
  private isExposedMountainSide(wx: number, wy: number, wz: number, ground: number, sample: BiomeSample): boolean {
    if (!this.isMountainSurface(sample, ground) || wy >= ground) return false;
    return ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const)
      .some(([dx, dz]) => this.groundHeightAt(wx + dx, wz + dz) < wy);
  }

  /** Snowline is a normalized climate score; apply it to actual world-space Y. */
  private hasSnowCover(sample: BiomeSample, ground: number): boolean {
    if (sample.primary === 'desert' || sample.weights.desert >= 0.45 || sample.weights.savanna >= 0.45) return false;
    if (sample.primary !== 'taiga' && sample.mountain <= MOUNTAIN_SURFACE_MIN_WEIGHT) return false;
    return isAboveSnowline(ground, sample.snowline, SEA_LEVEL);
  }

  /** Raw continuous profile before the cardinal slope filter. */
  private rawBaseHeightFloat(wx: number, wz: number): number {
    return this.cached('hr', wx, wz, () => {
      const sample = this.biomeSampleAt(wx, wz);
      const w = sample.weights;
      const rw = sample.regionalWeights;
      const baseClimateWeight = Math.max(0, 1 - rw.asian - rw.rainbow);

      // Shared noise coordinates keep every profile continuous across biome
      // borders. The old broad field is blended underneath the new profiles,
      // rather than replacing them or being discarded by a regional mask.
      const continent = this.simplex.fbm2D(wx * 0.006, wz * 0.006, 2);
      const hills = this.simplex.fbm2D(wx * 0.02, wz * 0.02, 3);
      const detail = this.simplex.noise2D(wx * 0.06, wz * 0.06);
      const desertBase = SEA_LEVEL + 1.5 + continent * 2.5 + hills * 1.0 + detail * 0.4;
      const temperateBase = SEA_LEVEL + 3 + continent * 5 + hills * 3 + detail * 1.0;
      const taigaBase = SEA_LEVEL + 3 + continent * 6 + hills * 4 + detail * 1.5;
      const savannaBase = SEA_LEVEL + 2 + continent * 3 + hills * 1.5 + detail * 0.6;
      const asianBase = SEA_LEVEL + 3 + continent * 4.1 + hills * 2.2 + detail * 0.8;
      const rainbowBase = SEA_LEVEL + 2.8 + continent * 2.7 + hills * 1.4 + detail * 0.55;
      const biomeProfile = baseClimateWeight * (
        w.desert * desertBase + w.temperate * temperateBase + w.taiga * taigaBase + w.savanna * savannaBase
      ) + rw.asian * asianBase + rw.rainbow * rainbowBase;

      // Restore the old generator's continuous continent/hill/detail backbone,
      // but attenuate it per profile so deserts and Rainbow lowlands stay gentler
      // than temperate hills and Taiga. Both sets of weights blend continuously.
      const legacyBackbone = LEGACY_BASE_HEIGHT
        + continent * LEGACY_CONTINENT_AMP
        + hills * LEGACY_HILLS_AMP
        + detail * LEGACY_DETAIL_AMP;
      const backboneBlend = baseClimateWeight * (
        w.desert * LEGACY_BACKBONE_BLEND.desert
        + w.temperate * LEGACY_BACKBONE_BLEND.temperate
        + w.taiga * LEGACY_BACKBONE_BLEND.taiga
        + w.savanna * LEGACY_BACKBONE_BLEND.savanna
      ) + rw.asian * ASIAN_BACKBONE_BLEND + rw.rainbow * RAINBOW_BACKBONE_BLEND;
      let base = biomeProfile * (1 - backboneBlend) + legacyBackbone * backboneBlend;

      // Dune/hill accents follow their climate weights, so they fade out smoothly
      // instead of appearing as a hard edge at `primary` changes.
      if (w.desert > 0.05 && baseClimateWeight > 0) {
        const duneRidge = 1 - Math.abs(this.simplex.noise2D(wx * 0.017, wz * 0.017));
        const duneRelief = (duneRidge * duneRidge * 7.0 - 1.6);
        base += duneRelief * 0.6 * w.desert * baseClimateWeight;
      }
      if (w.savanna > 0.05 && baseClimateWeight > 0) {
        const hillNoise = this.simplex.noise2D(wx * 0.012, wz * 0.012);
        if (hillNoise > 0.6) base += (hillNoise - 0.6) * 2.0 * w.savanna * baseClimateWeight;
      }

      // The mountain overlay stays independent of climate and regional masks;
      // its ridged relief is the only route to exposed high-altitude Stone.
      const mountain = sample.mountain;
      const ridge = 1 - Math.abs(this.simplex.noise2D(wx * 0.025, wz * 0.025));
      // Keep peaks high but broaden the massif: the smaller ridge/detail amplitudes
      // replace one-cell cliffs with traversable slopes rather than post-hoc caps.
      const mountainRelief = mountain * (20.0 + ridge * 8.0 + this.simplex.noise2D(wx * 0.055, wz * 0.055) * 0.25);
      return base + mountainRelief;
    });
  }

  /**
   * The 7×7 separable [1,5,11,14,11,5,1] kernel is the existing 5×5
   * binomial blur convolved with a 3-tap box blur. It removes isolated two-
   * block stair spikes on dry non-mountain ground while preserving broad
   * biome/range profiles; the mountain overlay still supplies the only exposed
   * high-rock terrain. Shared raw samples stay deterministic across chunk seams.
   */
  private baseHeightFloat(wx: number, wz: number): number {
    return this.cached('h', wx, wz, () => {
      const kernel = [1, 5, 11, 14, 11, 5, 1] as const;
      let sum = 0;
      for (let dx = -3; dx <= 3; dx++) {
        for (let dz = -3; dz <= 3; dz++) {
          sum += kernel[dx + 3] * kernel[dz + 3] * this.rawBaseHeightFloat(wx + dx, wz + dz);
        }
      }
      return sum / 2304;
    });
  }

  heightAt(wx: number, wz: number): number {
    const key = packedCoordinateKey(wx, wz);
    if (key !== undefined) {
      const hit = this.integerHeightCache.get(key);
      if (hit !== undefined) return hit;
      const h = Math.max(2, Math.min(WORLD_HEIGHT - 16, Math.round(this.baseHeightFloat(wx, wz))));
      if (this.integerHeightCache.size >= TerrainGenerator.INTEGER_HEIGHT_CACHE_LIMIT) {
        this.integerHeightCache.clear();
      }
      this.integerHeightCache.set(key, h);
      return h;
    }
    const h = this.baseHeightFloat(wx, wz);
    return Math.max(2, Math.min(WORLD_HEIGHT - 16, Math.round(h)));
  }

  /** Signed value of the single broad domain-warped contour field. */
  private riverContourAt(wx: number, wz: number): number {
    const warpX = this.simplex.noise2D(wx * RIVER_WARP_FREQ + 100.3, wz * RIVER_WARP_FREQ + 100.3) * RIVER_WARP_AMP;
    const warpZ = this.simplex.noise2D(wx * RIVER_WARP_FREQ + 37.7, wz * RIVER_WARP_FREQ + 37.7) * RIVER_WARP_AMP;
    // Higher fbm octaves formed many short closed contours. Keep one broad,
    // smoothly warped contour field so its river reaches remain connected.
    return this.simplex.noise2D((wx + warpX) * RIVER_FREQ + 71.9, (wz + warpZ) * RIVER_FREQ + 71.9);
  }

  /**
   * Convert the contour's noise delta into a local world-space distance. Using
   * |f| / |gradient(f)| gives the zero contour a stable block-scale width even
   * where the simplex field gradient changes, instead of 1–13 voxel channels.
   */
  private rawRiverFactor(wx: number, wz: number): number {
    return this.cached('rr', wx, wz, () => {
      const center = this.riverContourAt(wx, wz);
      const gx = (this.riverContourAt(wx + 1, wz) - this.riverContourAt(wx - 1, wz)) * 0.5;
      const gz = (this.riverContourAt(wx, wz + 1) - this.riverContourAt(wx, wz - 1)) * 0.5;
      const gradient = Math.max(0.00025, Math.hypot(gx, gz));
      const distance = Math.abs(center) / gradient;
      if (distance >= RIVER_HALF_WIDTH) return 0;
      return smooth01(1 - distance / RIVER_HALF_WIDTH);
    });
  }

  /** Smooth distance-field mask: the water core is 2–4 blocks; the soft rim carves banks. */
  riverFactor(wx: number, wz: number): number {
    return this.rawRiverFactor(wx, wz);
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

  private rememberLakeDrainageStep(wx: number, wz: number, x: number, z: number, height: number): void {
    const key = coordinateCacheKey(wx, wz);
    if (this.lakeDrainageCache.size >= TerrainGenerator.LAKE_DRAINAGE_CACHE_LIMIT
        && !this.lakeDrainageCache.has(key)) this.lakeDrainageCache.clear();
    this.lakeDrainageCache.set(key, { x, z, height });
  }

  private rememberLakeDrainageTerminalPath(
    path: readonly { x: number; z: number; height: number }[],
    level: number,
  ): void {
    if (path.length === 0) return;
    if (this.lakeDrainageCache.size + path.length > TerrainGenerator.LAKE_DRAINAGE_CACHE_LIMIT) {
      this.lakeDrainageCache.clear();
    }
    for (let index = 0; index < path.length; index++) {
      const position = path[index], next = path[index + 1];
      this.lakeDrainageCache.set(coordinateCacheKey(position.x, position.z), {
        terminal: true,
        level,
        steps: path.length - index - 1,
        ...(next ? { next: { x: next.x, z: next.z, height: next.height } } : {}),
      });
    }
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

      // 1) Спуск по градиенту. Equal-height moves decrease the coordinate
      // tie-break, making routes acyclic and independent of query history.
      // Memoized terminal suffixes can answer nearby columns without walking.
      let cx = wx, cz = wz, ch = h0;
      const path = [{ x: cx, z: cz, height: ch }];
      let reachedLocalPit = false;
      for (let step = 0; step < LAKE_DRAINAGE_MAX_STEPS; step++) {
        const route = this.lakeDrainageCache.get(coordinateCacheKey(cx, cz));
        if (route && 'terminal' in route && step + route.steps <= LAKE_DRAINAGE_MAX_STEPS) {
          return route.level > Math.floor(this.groundHeightFloat(wx, wz)) ? route.level : -1;
        }

        let found = false;
        let bestH = Infinity, bx = cx, bz = cz;
        if (route && 'terminal' in route) {
          // The basin is beyond this query's 64-step budget; keep following its
          // memoized next edge so the historical cutoff still applies exactly.
          if (!route.next) {
            reachedLocalPit = true;
            break;
          }
          bestH = route.next.height; bx = route.next.x; bz = route.next.z; found = true;
        } else if (route !== undefined) {
          bestH = route.height; bx = route.x; bz = route.z; found = true;
        } else {
          for (const [dx, dz] of NEIGH8) {
            const nx = cx + dx, nz = cz + dz;
            const nh = this.heightAt(nx, nz);
            if (nh > ch) continue; // вверх не идём
            // On a height plateau, follow only lexicographically lower cells.
            // This replaces visited-set backtracking with a stable DAG route.
            if (nh === ch && (nx > cx || (nx === cx && nz >= cz))) continue;
            if (!found || nh < bestH || (nh === bestH && (nx < bx || (nx === bx && nz < bz)))) {
              bestH = nh; bx = nx; bz = nz; found = true;
            }
          }
          if (!found) {
            reachedLocalPit = true;
            break; // локальный пит — дно бассейна
          }
          this.rememberLakeDrainageStep(cx, cz, bx, bz, bestH);
        }

        cx = bx; cz = bz; ch = bestH;
        path.push({ x: cx, z: cz, height: ch });
        if (ch < SEA_LEVEL) {
          this.rememberLakeDrainageTerminalPath(path, -1);
          return -1; // стекает в море — озера нет
        }
      }

      // 2) Перетечка: самая низкая точка кольца вокруг дна бассейна. Terminal
      // suffixes also memoize this spill level instead of resampling its ring.
      const terminal = this.lakeDrainageCache.get(coordinateCacheKey(cx, cz));
      let level: number;
      if (terminal && 'terminal' in terminal) {
        level = terminal.level;
      } else {
        let ringMin = Infinity;
        for (const [dx, dz] of LAKE_RING_OFFSETS) {
          const rh = this.heightAt(cx + dx, cz + dz);
          if (rh < ringMin) ringMin = rh;
        }
        level = Math.min(ch + LAKE_MAX_DEPTH, Math.floor(ringMin));
        if (reachedLocalPit) this.rememberLakeDrainageTerminalPath(path, level);
      }
      if (level <= Math.floor(this.groundHeightFloat(wx, wz))) return -1; // не выше земли
      return level;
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
        // River water fills the carved bed to one block below its local natural bank.
        // The old min(surf, bank) selected the bed itself and generated no water.
        const bankY = Math.floor(hBase);
        const waterY = Math.max(surf + 1, Math.min(bankY - 1, surf + 2));
        if (waterY > SEA_LEVEL) top = Math.max(top, waterY);
      }
      const lakeY = this.lakeLevelAt(wx, wz);
      if (lakeY > surf) top = Math.max(top, lakeY);
      return top;
    });
  }

  /** Dry sand shelf: two cardinal ground cells out from a water column. */
  private isShorelineSand(wx: number, wz: number, ground: number, verticalTolerance = 2): boolean {
    if (this.waterLevelAt(wx, wz) >= ground) return false;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      for (let distance = 1; distance <= 2; distance++) {
        const waterTop = this.waterLevelAt(wx + dx * distance, wz + dz * distance);
        if (waterTop >= SEA_LEVEL && Math.abs(ground - waterTop) <= verticalTolerance) return true;
      }
    }
    return false;
  }

  /** Resource plants (except reeds) keep a two-block buffer from any water column. */
  private isNearWater(wx: number, wz: number, radius = 2): boolean {
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        if (this.waterLevelAt(wx + dx, wz + dz) >= SEA_LEVEL) return true;
      }
    }
    return false;
  }

  private caveAt(wx: number, wy: number, wz: number): boolean {
    // Пещеры только глубоко под поверхностью
    const n = this.simplex.noise3D(wx * 0.035, wy * 0.05, wz * 0.035);
    return n > 0.72;
  }

  /**
   * Hot fillChunk path: share height, water and biome samples across all 32 Y
   *   voxels in a column instead of rebuilding cache keys for every block.
   */
  private baseBlockAtInColumn(
    wx: number,
    wy: number,
    wz: number,
    h: number,
    waterTop: number,
    sample: BiomeSample,
    shorelineSand: boolean,
  ): number {
    if (wy === 0) return BlockId.Bedrock;
    if (wy > h) {
      if (wy <= waterTop) {
        if (wy === waterTop && this.hasSnowCover(sample, wy)) {
          return this.isMountainSurface(sample, h) ? BlockId.Ice : BlockId.Snow;
        }
        return BlockId.Water;
      }
      return BlockId.Air;
    }
    // Caves only affect solid voxels deeper than three blocks below the
    // surface. Check that cheap bound first so the top four layers avoid an
    // otherwise unnecessary 3D simplex-noise evaluation in this hot path.
    if (wy < h - 3 && this.caveAt(wx, wy, wz)) return BlockId.Air;

    const depth = h - wy;
    const atBeach = h <= SEA_LEVEL + 2;
    const needRiver = depth <= 1 || (depth === 0 && sample.weights.savanna > 0.52);
    const river = needRiver ? this.riverFactor(wx, wz) : 0;
    const inRiver = depth <= 1 && river > 0;

    if (depth === 0) {
      const highMountainRock = this.isMountainSurface(sample, h);
      if (this.hasSnowCover(sample, h)) {
        return highMountainRock ? BlockId.Snow : BlockId.SnowGrass;
      }
      if (highMountainRock) return BlockId.Stone;
      if (sample.primary === 'desert') return BlockId.Sand;
      if (sample.weights.savanna > 0.52) {
        return waterTop >= h && river > 0.1 || shorelineSand ? BlockId.Sand : BlockId.Dirt;
      }
      if (shorelineSand) return BlockId.Sand;
      if (inRiver) return BlockId.Gravel;
      if (atBeach) return BlockId.Gravel;
      return BlockId.Grass;
    }

    if (depth <= 2) {
      if (this.isExposedMountainSide(wx, wy, wz, h, sample)) return BlockId.Stone;
      if (sample.primary === 'desert') return BlockId.Sand;
      if (shorelineSand) return BlockId.Sand;
      if (inRiver || atBeach) return BlockId.Gravel;
      return BlockId.Dirt;
    }

    const ore = this.oreAt(wx, wy, wz, h);
    if (ore !== BlockId.Air) return ore;
    if (depth <= 7 && sample.primary === 'desert') return BlockId.Sandstone;
    return BlockId.Stone;
  }

  /** Базовый рельеф на координате (без деревьев) */
  baseBlockAt(wx: number, wy: number, wz: number): number {
    if (wy === 0) return BlockId.Bedrock;
    const g = this.groundHeightFloat(wx, wz);
    const h = Math.floor(g);
    if (wy > h) {
      const waterTop = this.waterLevelAt(wx, wz);
      if (wy <= waterTop) {
        if (wy === waterTop) {
          const sample = this.biomeSampleAt(wx, wz);
          // Snow/ice must not create a false grass/snow surface in primary Desert.
          if (this.hasSnowCover(sample, wy)) {
            return this.isMountainSurface(sample, h) ? BlockId.Ice : BlockId.Snow;
          }
        }
        return BlockId.Water;
      }
      // Resource plants are stamped in one dedicated pass so their full
      // height and water/beach exclusions are identical in fillChunk queries.
      return BlockId.Air;
    }
    if (this.caveAt(wx, wy, wz) && wy < h - 3) return BlockId.Air;

    const depth = h - wy;
    const atBeach = h <= SEA_LEVEL + 2;
    const inRiver = depth <= 1 && this.riverFactor(wx, wz) > 0;
    const sample = this.biomeSampleAt(wx, wz);

    // Поверхность (depth === 0)
    if (depth === 0) {
      const highMountainRock = this.isMountainSurface(sample, h);
      // Snow cover never turns a primary Desert surface into grass/snow-grass.
      if (this.hasSnowCover(sample, h)) {
        return highMountainRock ? BlockId.Snow : BlockId.SnowGrass;
      }
      if (highMountainRock) return BlockId.Stone;
      // Desert primary keeps its upper ground layer Sand through climate blends.
      if (sample.primary === 'desert') {
        return BlockId.Sand;
      }
      // Саванна: поверхность — земля/сухая трава, иногда песок у воды
      if (sample.weights.savanna > 0.52) {
        // Песчаный берег одинаков для океана/озера; речное русло сохраняет Sand только по прежнему критерию.
        const sameColumnRiver = this.waterLevelAt(wx, wz) >= h && this.riverFactor(wx, wz) > 0.1;
        return sameColumnRiver || this.isShorelineSand(wx, wz, h) ? BlockId.Sand : BlockId.Dirt;
      }
      // Every non-desert bank uses the same two-cell dry Sand shelf.
      const shorelineSand = this.isShorelineSand(wx, wz, h);
      if (shorelineSand) return BlockId.Sand;
      if (inRiver) return BlockId.Gravel;
      if (atBeach) return BlockId.Gravel;
      return BlockId.Grass;
    }

    if (depth <= 2) {
      if (this.isExposedMountainSide(wx, wy, wz, h, sample)) return BlockId.Stone;
      if (sample.primary === 'desert') return BlockId.Sand;
      if (this.isShorelineSand(wx, wz, h)) return BlockId.Sand;
      if (inRiver || atBeach) return BlockId.Gravel;
      return BlockId.Dirt;
    }

    // Рудные жилы
    const ore = this.oreAt(wx, wy, wz);
    if (ore !== BlockId.Air) return ore;
    if (depth <= 7 && sample.primary === 'desert') return BlockId.Sandstone;
    return BlockId.Stone;
  }

  /** Детерминированные рудные жилы. */
  private oreAt(wx: number, wy: number, wz: number, surface = Math.floor(this.groundHeightFloat(wx, wz))): number {
    if (wy >= surface - 2) return BlockId.Air;

    const gx = Math.floor(wx / 8);
    const gy = Math.floor(wy / 8);
    const gz = Math.floor(wz / 8);
    const rx = wx - gx * 8, ry = wy - gy * 8, rz = wz - gz * 8;
    // Ore paths start at their cell origin and never leave the ±2 cube. Most
    // voxels cannot belong to any path, and every remaining voxel has exactly
    // one possible owner cell; avoid probing all eight neighboring cells.
    if ((rx >= 3 && rx <= 5) || (ry >= 3 && ry <= 5) || (rz >= 3 && rz <= 5)) return BlockId.Air;
    const cx = gx + (rx >= 6 ? 1 : 0);
    const cy = gy + (ry >= 6 ? 1 : 0);
    const cz = gz + (rz >= 6 ? 1 : 0);
    const cell = this.oreCell(cx, cy, cz);
    const ore = cell.ore;
    const depth = surface - wy;
    if (!ore || depth < ore.minDepth || depth > ore.maxDepth) return BlockId.Air;
    return cell.points.has(`${wx},${wy},${wz}`) ? ore.blockId : BlockId.Air;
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
    return this.cached('p', wx, wz, () => this.computeResourcePlantAt(wx, wz));
  }

  private computeResourcePlantAt(wx: number, wz: number): number {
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
    const chance = hash2D(cellX, cellZ, this.seed ^ 0x7b31);
    const kind = hash2D(wx, wz, this.seed ^ 0x3a9d);

    // TeaBush is a sparse, cell-based Asian resource plant. It shares the
    // ordinary crossed-plant/block-edit path and never occupies sand/stone.
    const asianWeight = sample.regionalWeights.asian;
    if (surface === BlockId.Grass && sample.mountain < 0.42 && asianWeight > 0.18
        && this.waterLevelAt(wx, wz) < ground && chance < 0.48 * asianWeight) return BlockId.TeaBush;

    // New ground flora is a fallback for otherwise-empty ground-plant slots.
    // Existing TeaBush, reeds, berries, mushrooms, flowers, and other resource
    // plants retain their prior candidate and density unchanged.
    const rainbowWeight = sample.regionalWeights.rainbow;
    const regionalPlantRoll = hash2D(cellX, cellZ, this.seed ^ 0xA511);
    const regionalGroundFlora = (): number => {
      const savannaForageSurface = sample.weights.savanna > 0.62
        && (surface === BlockId.Sand || surface === BlockId.Dirt);
      if ((surface !== BlockId.Grass && !savannaForageSurface) || ground <= SEA_LEVEL + 2 || sample.mountain >= 0.42
          || this.waterLevelAt(wx, wz) >= ground) return BlockId.Air;
      if (asianWeight >= 0.20 && regionalPlantRoll < 0.88 * asianWeight) {
        return kind < 0.5 ? BlockId.AsianIris : BlockId.AsianFern;
      }
      if (rainbowWeight >= 0.20 && regionalPlantRoll < 0.88 * rainbowWeight) {
        return kind < 0.5 ? BlockId.RainbowBloom : BlockId.PrismGrass;
      }
      if (asianWeight >= 0.20 || rainbowWeight >= 0.20) return BlockId.Air;
      // New forage occupies only previously-empty regional fallback slots; the
      // established climate-plant rolls above remain unchanged.
      const forage = hash2D(cellX, cellZ, this.seed ^ 0x5F46);
      if (sample.weights.taiga > 0.68 && forage < 0.42) return BlockId.BlueberryBush;
      if (sample.weights.temperate > 0.72 && forage < 0.34) return BlockId.MintPatch;
      if (sample.weights.savanna > 0.62 && forage < 0.28) return BlockId.SaffronFlower;
      return BlockId.Air;
    };

    // Select an existing climate plant profile by normalized weights. In pure
    // biomes this is the old table; at boundaries neighboring cells blend types.
    let profileRoll = hash2D(cellX, cellZ, this.seed ^ 0xB10);
    let biome: BiomeId = 'temperate';
    for (const id of ['desert', 'taiga', 'savanna', 'temperate'] as const) {
      profileRoll -= sample.weights[id];
      if (profileRoll <= 0) { biome = id; break; }
    }

    // Reed near water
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

    // Desert/Savanna ground resources do not grow on the beach or within a
    // two-block water buffer. Reeds above intentionally remain water-adjacent.
    if ((biome === 'desert' || biome === 'savanna')
        && (ground <= SEA_LEVEL + 2 || this.isNearWater(wx, wz, 2))) return BlockId.Air;

    // --- ПУСТЫНЯ: кактусы, мёртвый куст, сухая трава. Без юкки (теперь саванна-дерево). ---
    if (biome === 'desert') {
      if (surface !== BlockId.Sand) return BlockId.Air;
      if (chance > 0.20) {
        // Aloe is an additive sparse forage roll in cells that were previously
        // empty; cactus/dead-bush/dry-grass probability and density stay exact.
        return sample.weights.desert > 0.72 && chance > 0.96 && kind < 0.62
          ? BlockId.AloeVera : BlockId.Air;
      }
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
      if (chance > 0.42) return regionalGroundFlora();
      if (kind < 0.34) return BlockId.BerryLingonberry;
      if (kind < 0.62) return kind < 0.48 ? BlockId.MushroomBrown : BlockId.MushroomRed;
      if (kind < 0.70) return BlockId.FlowerPoppy;
      if (kind < 0.76) return BlockId.FlowerChamomile;
      return BlockId.TallGrass;
    }

    // САВАННА: редкие кусты, сухая трава. Деревья (баобаб/саксаул/пальма/юкка) — через stampTrees.
    if (biome === 'savanna') {
      if (chance > 0.72) return regionalGroundFlora();
      if (kind < 0.15) return BlockId.DeadBush;      // редкий куст
      if (kind < 0.45) return BlockId.DryGrass;     // сухая трава
      if (kind < 0.60) return BlockId.FlowerPoppy;   // редкий цветок
      return BlockId.TallGrass;
    }

    // СМЕШАННЫЙ ЛЕС: ягоды, цветы, грибы, трава
    if (biome === 'temperate') {
      if (chance > 0.72) return regionalGroundFlora();
      if (kind < 0.12) return BlockId.BerryStrawberry;
      if (kind < 0.29) return BlockId.BerrySeaBuckthorn;
      if (kind < 0.36) return kind < 0.325 ? BlockId.MushroomBrown : BlockId.MushroomRed;
      if (kind < 0.51) return BlockId.FlowerPoppy;
      if (kind < 0.66) return BlockId.FlowerDandelion;
      if (kind < 0.81) return BlockId.FlowerChamomile;
      if (kind < 0.92) return BlockId.FlowerCornflower;
      return BlockId.TallGrass;
    }

    return regionalGroundFlora();
  }

  private cactusHeightAt(wx: number, wz: number): number {
    return 2 + Math.floor(hash2D(wx, wz, this.seed ^ 0xCA71) * 3);
  }

  private stampResourcePlants(cx: number, cy: number, cz: number, out: Uint16Array): void {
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
        const height = raw === BlockId.Cactus ? this.cactusHeightAt(wx, wz) : 1;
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
    if (wy < ground + 1 || wy > ground + 4) return base;
    const plant = this.resourcePlantAt(wx, wz);
    if (plant === BlockId.Cactus && wy < ground + 1 + this.cactusHeightAt(wx, wz)) return BlockId.Cactus;
    if (wy === ground + 1) return plant;
    return base;
  }

  /** Заполняет воксельный массив чанка: рельеф + деревья + ресурсные растения. */
  fillChunk(
    cx: number,
    cy: number,
    cz: number,
    out: Uint16Array,
  ): Uint16Array {
    const SIZE = CHUNK_SIZE;
    const originX = cx * SIZE;
    const originY = cy * CHUNK_SIZE;
    const originZ = cz * SIZE;
    const requiredSize = SIZE * SIZE * CHUNK_SIZE;
    const recent = this.recentChunk;
    if (recent && recent.cx === cx && recent.cy === cy && recent.cz === cz && out.length >= requiredSize) {
      out.set(recent.blocks);
      return out;
    }
    // 1) Terrain — cache column data once, but keep the output loop contiguous
    // in x/z/y order (same raw Uint16 state values as baseBlockAt).
    const columnCount = SIZE * SIZE;
    const columnHeights = new Int16Array(columnCount);
    const columnWaterTops = new Int16Array(columnCount);
    columnWaterTops.fill(-1);
    const columnSamples: BiomeSample[] = new Array(columnCount);
    const columnShorelineSand = new Uint8Array(columnCount);
    for (let z = 0; z < SIZE; z++) {
      const wz = originZ + z;
      for (let x = 0; x < SIZE; x++) {
        const wx = originX + x;
        const col = x + SIZE * z;
        const h = Math.floor(this.groundHeightFloat(wx, wz));
        const sample = this.biomeSampleAt(wx, wz);
        columnHeights[col] = h;
        columnSamples[col] = sample;
        if (sample.primary !== 'desert' && h >= originY && h <= originY + CHUNK_SIZE + 1) {
          columnShorelineSand[col] = this.isShorelineSand(wx, wz, h) ? 1 : 0;
        }
        // Above-surface blocks need waterTop; a surface-only savanna column
        // also needs it for the shore/sand decision.
        if (h < originY + CHUNK_SIZE - 1
            || (h === originY + CHUNK_SIZE - 1 && sample.weights.savanna > 0.52)) {
          columnWaterTops[col] = this.waterLevelAt(wx, wz);
        }
      }
    }
    for (let y = 0; y < CHUNK_SIZE; y++) {
      const wy = originY + y;
      const rowOffset = SIZE * SIZE * y;
      for (let z = 0; z < SIZE; z++) {
        const wz = originZ + z;
        const columnOffset = SIZE * z;
        for (let x = 0; x < SIZE; x++) {
          const wx = originX + x;
          const col = columnOffset + x;
          out[rowOffset + col] = wy < WORLD_HEIGHT
            ? this.baseBlockAtInColumn(
              wx, wy, wz, columnHeights[col], columnWaterTops[col], columnSamples[col], columnShorelineSand[col] !== 0,
            )
            : BlockId.Air;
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
    if (out.length >= requiredSize) {
      // Keep only the most recent generated chunk (64 KiB), and do not retain
      // the caller's mutable output buffer. Refill retries remain deterministic.
      this.recentChunk = { cx, cy, cz, blocks: out.slice(0, requiredSize) };
    }
    return out;
  }
}
