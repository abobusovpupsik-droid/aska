/**
 * ПРЕДМЕТЫ ASKA (Ф5-1).
 *
 * Пространство ID append-only: блоки занимают 1..255 (свои ID из BlockRegistry),
 * инструменты и материалы живут с 256 — так один uint16 в SoA-пуле дропов
 * однозначно различает «предмет-блок» и «предмет-инструмент», и старые сейвы
 * (там лежат только блочные ID) остаются валидными.
 *
 * Единица измерения урона — не «своя скорость на блок», а канон Minecraft:
 *   progress/tick = speed / (hardness · 30)
 * при 20 тиках в секунду это даёт привычные 1.2 / 0.6 / 0.4 с по камню
 * для дерева / камня / железа. Поэтому hardness здесь — «канонная» жёсткость
 * (камень 1.5, дерево 2.0 …), а не прежние «секунды руками».
 */
import { BlockId, getBlockDef } from '../world/BlockRegistry';

export type ToolClass = 'pickaxe' | 'axe' | 'shovel';
export type ToolTier = 'wood' | 'stone' | 'iron';

export interface ToolDef {
  tool: ToolClass;
  tier: ToolTier;
  /** Канонная скорость (рука 1, дерево 2, камень 4, железо 6) */
  speed: number;
  maxDurability: number;
}

export interface ItemDef {
  id: number;
  ruName: string;
  maxStack: number;
  /** Тайл атласа для иконки/грани дропа */
  tile: string;
  /** Если предмет — блок, его BlockId (нужно для постановки) */
  blockId?: number;
  tool?: ToolDef;
}

// --- ID инструментов (append-only, 256+) ---
export const ToolItemId = {
  WoodPickaxe: 256,
  WoodAxe: 257,
  WoodShovel: 258,
  StonePickaxe: 259,
  StoneAxe: 260,
  StoneShovel: 261,
  IronPickaxe: 262,
  IronAxe: 263,
  IronShovel: 264,
} as const;

/** Прочность по канону: дерево 60, камень 132, железо 250 */
const DURABILITY: Record<ToolTier, number> = { wood: 60, stone: 132, iron: 250 };
const SPEED: Record<ToolTier, number> = { wood: 2, stone: 4, iron: 6 };

const TOOL_RU: Record<ToolClass, string> = {
  pickaxe: 'Кирка',
  axe: 'Топор',
  shovel: 'Лопата',
};
const TIER_RU: Record<ToolTier, string> = { wood: 'деревянная', stone: 'каменная', iron: 'железная' };
const TIER_ADJ_M: Record<ToolTier, string> = { wood: 'деревянный', stone: 'каменный', iron: 'железный' };

/** Имя тайла-заглушки для инструмента (реальная иконка рисуется векторно, см. InventoryScreen) */
const TIER_TILE: Record<ToolTier, string> = { wood: 'planks', stone: 'cobble', iron: 'iron_ore' };

function toolDefs(): ItemDef[] {
  const out: ItemDef[] = [];
  for (const tier of ['wood', 'stone', 'iron'] as ToolTier[]) {
    for (const tool of ['pickaxe', 'axe', 'shovel'] as ToolClass[]) {
      const id =
        tool === 'pickaxe'
          ? tier === 'wood' ? ToolItemId.WoodPickaxe : tier === 'stone' ? ToolItemId.StonePickaxe : ToolItemId.IronPickaxe
          : tool === 'axe'
            ? tier === 'wood' ? ToolItemId.WoodAxe : tier === 'stone' ? ToolItemId.StoneAxe : ToolItemId.IronAxe
            : tier === 'wood' ? ToolItemId.WoodShovel : tier === 'stone' ? ToolItemId.StoneShovel : ToolItemId.IronShovel;
      const noun = tool === 'pickaxe' ? TOOL_RU.pickaxe : tool === 'axe' ? TOOL_RU.axe : TOOL_RU.shovel;
      const adj = tool === 'pickaxe' ? TIER_RU[tier] : TIER_ADJ_M[tier];
      out.push({
        id,
        ruName: `${adj} ${noun.toLowerCase()}`,
        maxStack: 1,
        tile: TIER_TILE[tier],
        tool: { tool, tier, speed: SPEED[tier], maxDurability: DURABILITY[tier] },
      });
    }
  }
  return out;
}

/** Предметы-блоки: всё, у чего есть BlockDef и что имеет смысл носить в кармане */
const BLOCK_ITEM_IDS: number[] = [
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
  BlockId.CoalOre,
  BlockId.IronOre,
  BlockId.Torch,
  BlockId.BarkMaple,
  BlockId.BarkAsh,
  BlockId.BarkBirch,
  BlockId.BarkLinden,
  BlockId.BarkPine,
  BlockId.LeavesSakura,
];

export const ITEM_DEFS: Record<number, ItemDef> = Object.fromEntries([
  ...BLOCK_ITEM_IDS.map((id) => [
    id,
    {
      id,
      ruName: getBlockDef(id).ruName,
      maxStack: 64,
      tile: getBlockDef(id).tiles.top,
      blockId: id,
    } as ItemDef,
  ]),
  ...toolDefs().map((d) => [d.id, d] as const),
]);

// --- Материалы (не блоки): уголь, палка, железный слиток ---
export const MaterialItemId = {
  Coal: 280,
  Stick: 281,
  IronIngot: 282,
} as const;

const MATERIAL_DEFS: ItemDef[] = [
  { id: MaterialItemId.Coal, ruName: 'Уголь', maxStack: 64, tile: 'coal_ore' },
  { id: MaterialItemId.Stick, ruName: 'Палка', maxStack: 64, tile: 'planks' },
  { id: MaterialItemId.IronIngot, ruName: 'Железный слиток', maxStack: 64, tile: 'iron_ore' },
];
for (const d of MATERIAL_DEFS) ITEM_DEFS[d.id] = d;

/** Блоки, которые выпадают не собой, а другим предметом (камень → булыжник) */
const DROP_OVERRIDE: Record<number, number> = {
  [BlockId.Stone]: BlockId.Cobble,
  [BlockId.Grass]: BlockId.Dirt,
  [BlockId.CoalOre]: MaterialItemId.Coal,
  [BlockId.IronOre]: BlockId.IronOre,
  [BlockId.Leaves]: BlockId.Leaves,
  [BlockId.LeavesSakura]: BlockId.Leaves,
};

export function getItemDef(id: number): ItemDef | undefined {
  return ITEM_DEFS[id];
}

export function isItem(id: number): boolean {
  return ITEM_DEFS[id] !== undefined;
}

export function isTool(id: number): boolean {
  return ITEM_DEFS[id]?.tool !== undefined;
}

export function toolOf(id: number): ToolDef | undefined {
  return ITEM_DEFS[id]?.tool;
}

/** Сколько копий предмета влезает в слот */
export function maxStackOf(id: number): number {
  return ITEM_DEFS[id]?.maxStack ?? 64;
}

/** Предмет, который выпадет из сломанного блока */
export function dropOfBlock(blockId: number): number {
  return DROP_OVERRIDE[blockId] ?? blockId;
}

// --- Классы блоков для бонуса инструмента ---
const PICKAXE_BLOCKS = new Set<number>([
  BlockId.Stone, BlockId.Cobble, BlockId.Brick, BlockId.Glowrock,
  BlockId.CoalOre, BlockId.IronOre,
]);
const AXE_BLOCKS = new Set<number>([
  BlockId.Log, BlockId.Planks,
  BlockId.BarkMaple, BlockId.BarkAsh, BlockId.BarkBirch, BlockId.BarkLinden, BlockId.BarkPine,
]);
const SHOVEL_BLOCKS = new Set<number>([
  BlockId.Dirt, BlockId.Grass, BlockId.Sand, BlockId.Gravel,
]);

/** Какой класс инструмента нужен блоку (null — ломается любым) */
export function toolClassForBlock(blockId: number): ToolClass | null {
  if (PICKAXE_BLOCKS.has(blockId)) return 'pickaxe';
  if (AXE_BLOCKS.has(blockId)) return 'axe';
  if (SHOVEL_BLOCKS.has(blockId)) return 'shovel';
  return null;
}

/**
 * КАНОННАЯ жёсткость (как в Minecraft) и время ломания:
 *   t = hardness · 1.6 / speed      (эквивалент progress/tick = speed / (hardness·32))
 * По камню (hardness 1.5): рука 2.4 с, дерево 1.2, камень 0.6, железо 0.4 —
 * ровно утверждённые 1.2 / 0.6 / 0.4 с. Коэффициент 1.6 (а не 1.5) взят осознанно:
 * он даёт круглые секунды из ТЗ, а соотношение ступеней 2/4/6 остаётся канонным.
 */
const HARDNESS: Record<number, number> = {
  [BlockId.Grass]: 0.6,
  [BlockId.Dirt]: 0.5,
  [BlockId.Sand]: 0.5,
  [BlockId.Gravel]: 0.6,
  [BlockId.Log]: 2.0,
  [BlockId.Planks]: 2.0,
  [BlockId.BarkMaple]: 2.0,
  [BlockId.BarkAsh]: 2.0,
  [BlockId.BarkBirch]: 2.0,
  [BlockId.BarkLinden]: 2.0,
  [BlockId.BarkPine]: 2.0,
  [BlockId.Stone]: 1.5,
  [BlockId.Cobble]: 2.0,
  [BlockId.Brick]: 2.0,
  [BlockId.Glowrock]: 1.5,
  [BlockId.CoalOre]: 3.0,
  [BlockId.IronOre]: 3.0,
  [BlockId.Torch]: 0.05,
  [BlockId.Leaves]: 0.2,
  [BlockId.LeavesSakura]: 0.2,
  [BlockId.LeavesOak]: 0.2,
  [BlockId.LeavesMaple]: 0.2,
  [BlockId.LeavesAsh]: 0.2,
  [BlockId.LeavesBirch]: 0.2,
  [BlockId.LeavesLinden]: 0.2,
  [BlockId.LeavesPine]: 0.2,
};

/** Канонная жёсткость блока. Infinity — не ломается. */
export function hardnessOf(blockId: number): number {
  if (blockId === BlockId.Air) return Infinity;
  if (blockId === BlockId.Water) return Infinity;
  return HARDNESS[blockId] ?? 2.0;
}

/**
 * Время ломания блока, секунд.
 * Множитель скорости применяется ТОЛЬКО при совпадении класса инструмента
 * (кирка→камень/руда, топор→дерево, лопата→земля); иначе инструмент = рука.
 */
export function breakTimeSeconds(blockId: number, toolId: number | null): number {
  const hardness = hardnessOf(blockId);
  if (!isFinite(hardness)) return Infinity;
  let speed = 1;
  const tool = toolId === null ? undefined : toolOf(toolId);
  if (tool) {
    const cls = toolClassForBlock(blockId);
    if (cls && cls === tool.tool) speed = tool.speed;
  }
  return (hardness * 1.6) / speed;
}

/** Тратится ли прочность при ломании этого блока (листва/трава — нет) */
export function costsDurability(blockId: number): boolean {
  return hardnessOf(blockId) >= 0.5;
}

export const DEFAULT_MAX_STACK = 64;
