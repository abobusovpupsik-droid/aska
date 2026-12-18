import { hash2D } from '../world/noise';
import { BlockId } from '../world/BlockRegistry';
import { MaterialItemId } from './items';

export interface TeaBushHarvestDrop { id: number; count: number }

/** Deterministic TeaBush bonus drop: exactly one or two leaves per broken block. */
export function teaLeafDropCount(x: number, y: number, z: number, worldSeed: number): 1 | 2 {
  return hash2D(x, z, worldSeed ^ y) < 0.5 ? 1 : 2;
}

/** Exact bundle produced by Game's TeaBush mining branch: block item + leaves. */
export function teaBushHarvestDrops(x: number, y: number, z: number, worldSeed: number): TeaBushHarvestDrop[] {
  return [
    { id: BlockId.TeaBush, count: 1 },
    { id: MaterialItemId.TeaLeaf, count: teaLeafDropCount(x, y, z, worldSeed) },
  ];
}
