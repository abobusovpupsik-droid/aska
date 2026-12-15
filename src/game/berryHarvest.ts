import { BlockId, isBerryBushId } from '../world/BlockRegistry';
import { blockIdOf, isBerryReady } from '../world/BlockState';
import { hash2D } from '../world/noise';
import { MaterialItemId } from './items';

export interface BerryHarvest {
  itemId: number;
  count: number;
  emptyRaw: number;
}

/** Pure right-click resolver. Empty/non-berry blocks are not consumed as use actions. */
export function berryHarvestOf(raw: number, x: number, y: number, z: number, seed: number): BerryHarvest | null {
  const id = blockIdOf(raw);
  if (!isBerryBushId(id) || !isBerryReady(raw)) return null;
  const itemId = id === BlockId.BerryLingonberry
    ? MaterialItemId.Lingonberry
    : id === BlockId.BerryStrawberry
      ? MaterialItemId.Strawberry
      : id === BlockId.BerrySeaBuckthorn
        ? MaterialItemId.SeaBuckthorn
        : null;
  if (itemId === null) return null;
  const count = 1 + Math.floor(hash2D(x + y * 31, z, seed) * 3);
  return { itemId, count, emptyRaw: id };
}
