import { BlockId, type BlockIdValue } from './BlockRegistry';

export type OreMiningTier = 'wood' | 'stone' | 'iron';

/** Append-only item IDs for mined ore/material drops (iron ore remains block item 31). */
export const OreItemId = {
  Coal: 280,
  TinOre: 283,
  CopperOre: 284,
  GoldOre: 285,
  Niter: 286,
  Sulfur: 287,
  Redstone: 288,
  Lapis: 289,
  Diamond: 290,
  Emerald: 291,
} as const;

export interface OreDefinition {
  blockId: BlockIdValue;
  name: string;
  minDepth: number;
  maxDepth: number;
  /** Relative probability per deterministic ore-cell; all probabilities sum below 1. */
  frequency: number;
  requiredTier: OreMiningTier;
  /** Drop Item ID. Most raw ores use non-placeable material items; iron remains block item 31. */
  dropId: number;
}

/** Fixed 5.2 ore scope. Depth bounds are inclusive blocks below the local surface. */
export const ORE_DEFINITIONS: readonly OreDefinition[] = [
  { blockId: BlockId.CoalOre, name: 'coal', minDepth: 5, maxDepth: 60, frequency: 0.18, requiredTier: 'wood', dropId: OreItemId.Coal },
  { blockId: BlockId.CopperOre, name: 'copper', minDepth: 10, maxDepth: 50, frequency: 0.10, requiredTier: 'stone', dropId: OreItemId.CopperOre },
  { blockId: BlockId.TinOre, name: 'tin', minDepth: 10, maxDepth: 50, frequency: 0.08, requiredTier: 'stone', dropId: OreItemId.TinOre },
  { blockId: BlockId.IronOre, name: 'iron', minDepth: 15, maxDepth: 60, frequency: 0.12, requiredTier: 'stone', dropId: BlockId.IronOre },
  { blockId: BlockId.GoldOre, name: 'gold', minDepth: 25, maxDepth: 70, frequency: 0.06, requiredTier: 'iron', dropId: OreItemId.GoldOre },
  { blockId: BlockId.NiterOre, name: 'niter', minDepth: 15, maxDepth: 55, frequency: 0.09, requiredTier: 'wood', dropId: OreItemId.Niter },
  { blockId: BlockId.SulfurOre, name: 'sulfur', minDepth: 20, maxDepth: 60, frequency: 0.09, requiredTier: 'wood', dropId: OreItemId.Sulfur },
  { blockId: BlockId.RedstoneOre, name: 'redstone', minDepth: 10, maxDepth: 45, frequency: 0.08, requiredTier: 'iron', dropId: OreItemId.Redstone },
  { blockId: BlockId.LapisOre, name: 'lapis', minDepth: 20, maxDepth: 55, frequency: 0.07, requiredTier: 'stone', dropId: OreItemId.Lapis },
  { blockId: BlockId.DiamondOre, name: 'diamond', minDepth: 40, maxDepth: 80, frequency: 0.035, requiredTier: 'iron', dropId: OreItemId.Diamond },
  { blockId: BlockId.EmeraldOre, name: 'emerald', minDepth: 40, maxDepth: 80, frequency: 0.025, requiredTier: 'iron', dropId: OreItemId.Emerald },
];

export const ORE_BY_BLOCK = new Map<number, OreDefinition>(ORE_DEFINITIONS.map((ore) => [ore.blockId, ore]));

/** Deterministic integer hash shared by the ore-cell selector and vein walk. */
export function oreHash(x: number, y: number, z: number, salt: number): number {
  let h = (x | 0) * 0x27d4eb2d ^ (y | 0) * 0x165667b1 ^ (z | 0) * 0x9e3779b1 ^ salt;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}
