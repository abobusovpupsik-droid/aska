import { BlockId } from '../world/BlockRegistry';
import { hash2D } from '../world/noise';
import { MaterialItemId } from './items';

export interface SupplementalDrop { id: number; count: number }

/**
 * Centralized form of the accepted Phase 5.4 side-drop table. Conditions,
 * thresholds, ordering, IDs and count expressions intentionally match the
 * original Game break path so Stage F can verify the legacy rates directly.
 */
export function legacyBiomeSideDrops(
  blockId: number,
  x: number,
  y: number,
  z: number,
  worldSeed: number,
): SupplementalDrop[] {
  const roll = hash2D(x, z, worldSeed ^ y);
  const drops: SupplementalDrop[] = [];
  if (blockId === BlockId.LogSpruce || blockId === BlockId.LogFir || blockId === BlockId.LogLarch
      || blockId === BlockId.LogCedar || blockId === BlockId.BarkPine) {
    if (roll < 0.30) drops.push({ id: MaterialItemId.Resin, count: 1 });
    if (roll < 0.80) drops.push({ id: MaterialItemId.PineNeedle, count: 1 + (hash2D(x + 1, z, worldSeed ^ y) & 1) });
  }
  if (blockId === BlockId.LogCedar || blockId === BlockId.BarkPine) {
    if (roll < 0.40) drops.push({ id: MaterialItemId.Cone, count: 1 + (hash2D(x, z + 1, worldSeed ^ y) & 1) });
  }
  if (blockId === BlockId.LogBaobab && roll < 0.35) {
    drops.push({ id: MaterialItemId.BaobabFruit, count: 1 + (hash2D(x + 1, z, worldSeed ^ y) & 1) });
  }
  if (blockId === BlockId.LogPalm) {
    if (roll < 0.50) drops.push({ id: MaterialItemId.Date, count: 2 + (hash2D(x, z + 1, worldSeed ^ y) & 3) });
    if (roll < 0.60) drops.push({ id: MaterialItemId.PalmFiber, count: 1 + (hash2D(x + 1, z + 1, worldSeed ^ y) & 2) });
  }
  if (blockId === BlockId.Yucca && roll < 0.50) {
    drops.push({ id: MaterialItemId.YuccaFiber, count: 1 + (hash2D(x + 1, z, worldSeed ^ y) & 1) });
  }
  if (blockId === BlockId.Cactus && roll < 0.40) {
    drops.push({ id: MaterialItemId.CactusFlesh, count: 1 + (hash2D(x, z + 1, worldSeed ^ y) & 1) });
  }
  if (blockId === BlockId.DryGrass && roll < 0.50) {
    drops.push({ id: MaterialItemId.Hay, count: 1 + (hash2D(x + 1, z + 1, worldSeed ^ y) & 1) });
  }
  if (blockId === BlockId.DeadBush && roll < 0.40) {
    drops.push({ id: MaterialItemId.Stick, count: 1 + (hash2D(x + 2, z, worldSeed ^ y) & 1) });
  }
  return drops;
}

/**
 * Phase 5.4.6 regional side drops. These are additive to the old block-item
 * drops: Sakura leaves still yield their ordinary leaf item, and RainbowBloom
 * remains placeable. The existing SakuraPetals visual pool is intentionally
 * untouched; this mining yield is a separate deterministic resource loop.
 */
export function phase546SupplementalDrops(
  blockId: number,
  x: number,
  y: number,
  z: number,
  worldSeed: number,
): SupplementalDrop[] {
  const roll = hash2D(x, z, worldSeed ^ y);
  if (blockId === BlockId.LeavesSakura && roll < 0.35) {
    return [{ id: MaterialItemId.SakuraPetal, count: 1 }];
  }
  if (blockId === BlockId.RainbowBloom && roll < 0.35) {
    return [{ id: MaterialItemId.PrismPollen, count: 1 }];
  }
  // New forage drops are deterministic, additive to each plant's placeable
  // block-item drop, and never touch the accepted legacy biome rates above.
  if (blockId === BlockId.BlueberryBush && roll < 0.65) {
    return [{ id: MaterialItemId.Blueberry, count: 1 + (hash2D(x + 3, z - 5, worldSeed ^ y ^ 0xB1E) < 0.45 ? 1 : 0) }];
  }
  if (blockId === BlockId.MintPatch && roll < 0.70) {
    return [{ id: MaterialItemId.MintLeaf, count: 1 + (hash2D(x - 7, z + 2, worldSeed ^ y ^ 0xA17) < 0.50 ? 1 : 0) }];
  }
  if (blockId === BlockId.AloeVera && roll < 0.70) {
    return [{ id: MaterialItemId.AloeGel, count: 1 + (hash2D(x + 5, z + 9, worldSeed ^ y ^ 0xA10) < 0.35 ? 1 : 0) }];
  }
  if (blockId === BlockId.SaffronFlower && roll < 0.45) {
    return [{ id: MaterialItemId.Saffron, count: 1 }];
  }
  return [];
}
