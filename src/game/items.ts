/**
 * Предметы ASKA (Подшаг Б-1).
 * ID предмета == ID блока для всех блоков (1:1). Инструменты/материалы — в Подшаге В.
 */
import { BlockId } from '../world/BlockRegistry';
import { getBlockDef } from '../world/BlockRegistry';

export interface ItemDef {
  id: number;
  /** Имя для всплывающих подсказок/инвентаря */
  ruName: string;
  maxStack: number;
  /** Тайл атласа для иконки (верхняя грань для блоков) */
  tile: string;
}

/** Синтетическое имя тайла для иконок (берём из реестра блоков) */
function tileOf(id: number): string {
  return getBlockDef(id).tiles.top;
}

export const ITEM_DEFS: Record<number, ItemDef> = Object.fromEntries(
  [
    BlockId.Grass,
    BlockId.Dirt,
    BlockId.Stone,
    BlockId.Sand,
    BlockId.Log,
    BlockId.Leaves,
    BlockId.Planks,
    BlockId.Cobble,
    BlockId.Brick,
    BlockId.Gravel,
    BlockId.Glowrock,
  ].map((id) => [
    id,
    {
      id,
      ruName: getBlockDef(id).ruName,
      maxStack: 64,
      tile: tileOf(id),
    },
  ]),
);

export function getItemDef(id: number): ItemDef | undefined {
  return ITEM_DEFS[id];
}

/** Существует ли предмет с таким ID (для дропов/подбора) */
export function isItem(id: number): boolean {
  return ITEM_DEFS[id] !== undefined;
}

/**
 * Жёсткость блоков — время непрерывного ломания голыми руками, секунд.
 * Из утверждённого плана: dirt 0.5, sand 0.45, grass 0.6, wood 1.2,
 * stone 1.8, cobble 2.0, brick/glowrock 2.2.
 */
const HARDNESS: Record<number, number> = {
  [BlockId.Grass]: 0.6,
  [BlockId.Dirt]: 0.5,
  [BlockId.Stone]: 1.8,
  [BlockId.Sand]: 0.45,
  [BlockId.Log]: 1.2,
  [BlockId.Leaves]: 0.35,
  [BlockId.Planks]: 1.0,
  [BlockId.Cobble]: 2.0,
  [BlockId.Brick]: 2.2,
  [BlockId.Gravel]: 0.55,
  [BlockId.Glowrock]: 2.2,
};

/** Время ломания (сек). Infinity = не ломается. */
export function hardnessOf(id: number): number {
  if (id === BlockId.Air) return Infinity;
  return HARDNESS[id] ?? 1.0;
}

export const DEFAULT_MAX_STACK = 64;
