import { BlockId, isBlastProtected } from '../world/BlockRegistry';

export const TNT_FUSE_MS = 3000;
export const TNT_BLAST_RADIUS = 5;
export const TNT_DAMAGE_AT_CENTER = 12;
export const TNT_MAX_ARMED = 8;
export const TNT_MAX_SIMULATION_STEP_MS = 250;
export const TNT_MAX_EDITS_PER_TICK = 64;
export const TNT_WATER_ATTENUATION = 0.35;
export const TNT_BLOCK_BREAK_THRESHOLD = 0.05;

export type ActiveTntSaveEntry = [x: number, y: number, z: number, remainingMs: number];
export interface BlastCenter { x: number; y: number; z: number }
export interface BlastBlock { x: number; y: number; z: number; id: number; distance: number; energy: number }
export type BlastProtectionCheck = (id: number, x: number, y: number, z: number) => boolean;

const tntKey = (x: number, y: number, z: number): string => `${x},${y},${z}`;
const isTorchItem = (id: number): boolean => id === BlockId.Torch || id === BlockId.ResinTorch;

/** Sparse fuse state; timers use simulation milliseconds and expire exactly once. */
export class TntFuseManager {
  private readonly fuses = new Map<string, ActiveTntSaveEntry>();

  get size(): number { return this.fuses.size; }
  has(x: number, y: number, z: number): boolean { return this.fuses.has(tntKey(x, y, z)); }
  remainingMsAt(x: number, y: number, z: number): number | null {
    return this.fuses.get(tntKey(x, y, z))?.[3] ?? null;
  }

  ignite(x: number, y: number, z: number, selectedItemId: number): boolean {
    if (![x, y, z].every(Number.isInteger) || y < 0 || !isTorchItem(selectedItemId)) return false;
    const key = tntKey(x, y, z);
    if (this.fuses.has(key) || this.fuses.size >= TNT_MAX_ARMED) return false;
    this.fuses.set(key, [x, y, z, TNT_FUSE_MS]);
    return true;
  }

  cancel(x: number, y: number, z: number): boolean {
    return this.fuses.delete(tntKey(x, y, z));
  }

  /**
   * Decrement by a bounded simulation step. Remove the fuse before callback so
   * a throwing/re-entrant effect cannot schedule the same explosion twice.
   */
  tick(
    deltaMs: number,
    isStillTnt: (x: number, y: number, z: number) => boolean,
    onDetonate: (x: number, y: number, z: number) => void,
  ): void {
    const step = Math.min(TNT_MAX_SIMULATION_STEP_MS, Math.max(0, Number.isFinite(deltaMs) ? deltaMs : 0));
    if (step <= 0) return;
    for (const [key, entry] of this.fuses) {
      const [x, y, z, remaining] = entry;
      if (!isStillTnt(x, y, z)) {
        this.fuses.delete(key);
        continue;
      }
      const next = remaining - step;
      if (next <= 0) {
        this.fuses.delete(key);
        onDetonate(x, y, z);
      } else {
        this.fuses.set(key, [x, y, z, next]);
      }
    }
  }

  snapshot(): ActiveTntSaveEntry[] {
    return [...this.fuses.values()]
      .filter((entry) => Number.isFinite(entry[3]) && entry[3] > 0 && entry[3] <= TNT_FUSE_MS)
      .map((entry) => [...entry] as ActiveTntSaveEntry)
      .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  }

  /** Clear then accept only unique, bounded fuses whose cell still contains TNT. */
  restore(
    entries: readonly ActiveTntSaveEntry[] | undefined,
    isStillTnt: (x: number, y: number, z: number) => boolean,
  ): void {
    this.fuses.clear();
    if (!Array.isArray(entries)) return;
    const seen = new Set<string>();
    for (const entry of entries.slice(0, TNT_MAX_ARMED)) {
      if (!Array.isArray(entry) || entry.length !== 4) continue;
      const [x, y, z, remainingMs] = entry;
      if (![x, y, z].every(Number.isInteger) || y < 0
          || !Number.isFinite(remainingMs) || remainingMs <= 0 || remainingMs > TNT_FUSE_MS) continue;
      const key = tntKey(x, y, z);
      if (seen.has(key) || !isStillTnt(x, y, z)) continue;
      seen.add(key);
      this.fuses.set(key, [x, y, z, remainingMs]);
    }
  }

  clear(): void { this.fuses.clear(); }
}

/** Approved center-to-edge raw damage; armor mitigation remains PlayerController's job. */
export function tntDamageAtDistance(distance: number): number {
  if (!Number.isFinite(distance) || distance < 0) return 0;
  return TNT_DAMAGE_AT_CENTER * Math.max(0, 1 - distance / TNT_BLAST_RADIUS);
}

function waterCellsOnSegment(
  center: BlastCenter,
  target: BlastCenter,
  getBlock: (x: number, y: number, z: number) => number,
): number {
  const dx = target.x - center.x, dy = target.y - center.y, dz = target.z - center.z;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy, dz) * 2));
  const visited = new Set<string>();
  let count = 0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = Math.floor(center.x + dx * t), y = Math.floor(center.y + dy * t), z = Math.floor(center.z + dz * t);
    const key = tntKey(x, y, z);
    if (visited.has(key)) continue;
    visited.add(key);
    if (getBlock(x, y, z) === BlockId.Water) count++;
  }
  return count;
}

/**
 * Deterministic spherical blast planner. Block centers within radius 5 are
 * considered; Air, Water and blast-protected blocks are excluded. Destruction
 * requires radial strength × 0.35^waterCells >= 0.05. Thus the open-air
 * effective cutoff is 4.75 blocks, while intervening water monotonically
 * attenuates destruction without shrinking player-damage or water-effect radius.
 */
export function planBlastDestruction(
  center: BlastCenter,
  getBlock: (x: number, y: number, z: number) => number,
  protectedCheck: BlastProtectionCheck = isBlastProtected,
): BlastBlock[] {
  const r = TNT_BLAST_RADIUS;
  const minX = Math.ceil(center.x - r - 0.5), maxX = Math.floor(center.x + r - 0.5);
  const minY = Math.ceil(center.y - r - 0.5), maxY = Math.floor(center.y + r - 0.5);
  const minZ = Math.ceil(center.z - r - 0.5), maxZ = Math.floor(center.z + r - 0.5);
  const cells: BlastBlock[] = [];
  for (let y = Math.max(0, minY); y <= maxY; y++) for (let z = minZ; z <= maxZ; z++) for (let x = minX; x <= maxX; x++) {
    const id = getBlock(x, y, z);
    if (id === BlockId.Air || id === BlockId.Water || protectedCheck(id, x, y, z)) continue;
    const target = { x: x + 0.5, y: y + 0.5, z: z + 0.5 };
    const distance = Math.hypot(target.x - center.x, target.y - center.y, target.z - center.z);
    if (distance > r) continue;
    const radial = Math.max(0, 1 - distance / r);
    const waterCount = waterCellsOnSegment(center, target, getBlock);
    const energy = radial * Math.pow(TNT_WATER_ATTENUATION, waterCount);
    if (energy < TNT_BLOCK_BREAK_THRESHOLD) continue;
    cells.push({ x, y, z, id, distance, energy });
  }
  cells.sort((a, b) => a.distance - b.distance || a.x - b.x || a.y - b.y || a.z - b.z);
  return cells;
}

export interface TntWaterImpact {
  /** Chosen world-space point on the water surface. */
  x: number;
  y: number;
  z: number;
  energy: number;
  surfaceDistance: number;
  waterDistance: number;
}

/**
 * Select one bounded ripple target. A shallow surface can be hit directly by
 * the radius-5 blast; for a TNT charge surrounded by water deeper than 5
 * blocks, a weak attenuated pulse still reaches the nearest surface. Dry areas
 * and water outside the blast sphere produce no impact.
 */
export function planTntWaterImpact(
  center: BlastCenter,
  getColumn: (x: number, z: number) => { top: number; depth: number } | null,
  surfaceOffset: (x: number, z: number) => number = () => 0,
): TntWaterImpact | null {
  let best: (TntWaterImpact & { score: number; direct: boolean }) | null = null;
  const originX = Math.floor(center.x), originZ = Math.floor(center.z);
  for (let dz = -TNT_BLAST_RADIUS; dz <= TNT_BLAST_RADIUS; dz++) {
    for (let dx = -TNT_BLAST_RADIUS; dx <= TNT_BLAST_RADIUS; dx++) {
      const x = originX + dx + 0.5, z = originZ + dz + 0.5;
      const column = getColumn(x, z);
      if (!column || !Number.isFinite(column.top) || !Number.isFinite(column.depth) || column.depth <= 0) continue;
      const offset = surfaceOffset(x, z);
      const y = column.top + 1 + (Number.isFinite(offset) ? offset : 0);
      const surfaceDistance = Math.hypot(x - center.x, y - center.y, z - center.z);
      const depth = Math.max(1, Math.ceil(column.depth));
      const bottom = column.top - depth + 1;
      const waterY = Math.max(bottom, Math.min(column.top, Math.floor(center.y)));
      const waterDistance = Math.hypot(x - center.x, waterY + 0.5 - center.y, z - center.z);
      const direct = surfaceDistance <= TNT_BLAST_RADIUS;
      if (!direct && waterDistance > TNT_BLAST_RADIUS) continue;

      const energy = direct
        ? 1.6 * Math.max(0, 1 - surfaceDistance / TNT_BLAST_RADIUS)
        : 0.24 * Math.max(0.15, 1 - waterDistance / TNT_BLAST_RADIUS);
      if (energy <= 0) continue;
      const score = direct ? surfaceDistance : TNT_BLAST_RADIUS + waterDistance;
      if (!best || (direct && !best.direct) || (direct === best.direct && score < best.score)) {
        best = { x, y, z, energy, surfaceDistance, waterDistance, score, direct };
      }
    }
  }
  if (!best) return null;
  return {
    x: best.x, y: best.y, z: best.z, energy: best.energy,
    surfaceDistance: best.surfaceDistance, waterDistance: best.waterDistance,
  };
}
