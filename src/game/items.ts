/**
 * ПРЕДМЕТЫ ASKA (Ф5-1).
 *
 * Пространство ID append-only: блоки занимают 1..127 (high bit зарезервирован
 * для BlockState), инструменты и материалы живут с 256 — так один uint16 в SoA-пуле дропов
 * однозначно различает «предмет-блок» и «предмет-инструмент», и старые сейвы
 * (там лежат только блочные ID) остаются валидными.
 *
 * Единица измерения урона — не «своя скорость на блок», а канон Minecraft:
 *   progress/tick = speed / (hardness · 30)
 * при 20 тиках в секунду это даёт привычные 1.2 / 0.6 / 0.4 с по камню
 * для дерева / камня / железа. Поэтому hardness здесь — «канонная» жёсткость
 * (камень 1.5, дерево 2.0 …), а не прежние «секунды руками».
 */
import { BlockId, getBlockDef, isBark } from '../world/BlockRegistry';
import { ORE_BY_BLOCK, ORE_DEFINITIONS, OreItemId, type OreMiningTier } from '../world/oreDefinitions';

export type ToolClass = 'pickaxe' | 'axe' | 'shovel';
export type ToolTier = 'wood' | 'stone' | 'bronze' | 'iron';
export type ItemTag = 'planks' | 'logs' | 'stone_material' | 'fuel' | 'ore' | 'berries' | 'food' | 'leather' | 'iron_ingot' | 'wood_tool' | 'stone_tool' | 'bronze_tool' | 'iron_tool' | 'fiber' | 'bronze_armor';
export type ArmorSlot = 'head' | 'chest' | 'legs' | 'feet';
export type AmmoKind = 'bullet' | 'shot';

export interface ToolDef {
  class: ToolClass;
  tier: ToolTier;
  speed: number;
  maxDurability: number;
}
export interface ArmorDef { slot: ArmorSlot; defense: number; maxDurability: number }
export interface FoodDef { heal: number }
export interface AmmoDef { kind: AmmoKind; damage: number }
export interface WeaponDef {
  meleeDamage: number;
  maxDurability: number;
  ranged?: { ammoItemId: number; reloadSeconds: number; damage: number; range: number };
}

export interface ItemDef {
  id: number;
  ruName: string;
  maxStack: number;
  /** Тайл атласа для иконки/грани дропа */
  tile: string;
  /** Если предмет — блок, его BlockId (нужно для постановки) */
  blockId?: number;
  tags?: readonly ItemTag[];
  tool?: ToolDef;
  armor?: ArmorDef;
  food?: FoodDef;
  weapon?: WeaponDef;
  ammo?: AmmoDef;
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
  // Append-only: бронзовые инструменты добавлены после исходного диапазона.
  BronzePickaxe: 265,
  BronzeAxe: 266,
  BronzeShovel: 267,
} as const;

/** Тиры: дерево 60/×2, камень 132/×4, бронза 200/×5, железо 250/×6. */
const DURABILITY: Record<ToolTier, number> = { wood: 60, stone: 132, bronze: 200, iron: 250 };
const SPEED: Record<ToolTier, number> = { wood: 2, stone: 4, bronze: 5, iron: 6 };

const TOOL_RU: Record<ToolClass, string> = {
  pickaxe: 'Кирка',
  axe: 'Топор',
  shovel: 'Лопата',
};
const TIER_RU: Record<ToolTier, string> = { wood: 'деревянная', stone: 'каменная', bronze: 'бронзовая', iron: 'железная' };
const TIER_ADJ_M: Record<ToolTier, string> = { wood: 'деревянный', stone: 'каменный', bronze: 'бронзовый', iron: 'железный' };

/** Имя тайла-заглушки для инструмента; procedural icon is drawn in ItemIcons. */
const TIER_TILE: Record<ToolTier, string> = { wood: 'planks', stone: 'cobble', bronze: 'copper_ore', iron: 'iron_ore' };

const TOOL_IDS: Record<ToolTier, Record<ToolClass, number>> = {
  wood: { pickaxe: ToolItemId.WoodPickaxe, axe: ToolItemId.WoodAxe, shovel: ToolItemId.WoodShovel },
  stone: { pickaxe: ToolItemId.StonePickaxe, axe: ToolItemId.StoneAxe, shovel: ToolItemId.StoneShovel },
  iron: { pickaxe: ToolItemId.IronPickaxe, axe: ToolItemId.IronAxe, shovel: ToolItemId.IronShovel },
  bronze: { pickaxe: ToolItemId.BronzePickaxe, axe: ToolItemId.BronzeAxe, shovel: ToolItemId.BronzeShovel },
};

function toolDefs(): ItemDef[] {
  const out: ItemDef[] = [];
  for (const tier of ['wood', 'stone', 'bronze', 'iron'] as ToolTier[]) {
    for (const toolClass of ['pickaxe', 'axe', 'shovel'] as ToolClass[]) {
      const noun = TOOL_RU[toolClass];
      const adj = toolClass === 'pickaxe' ? TIER_RU[tier] : TIER_ADJ_M[tier];
      out.push({
        id: TOOL_IDS[tier][toolClass],
        ruName: `${adj} ${noun.toLowerCase()}`,
        maxStack: 1,
        tile: TIER_TILE[tier],
        tags: [`${tier}_tool` as ItemTag],
        tool: { class: toolClass, tier, speed: SPEED[tier], maxDurability: DURABILITY[tier] },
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
  BlockId.Clay,
  BlockId.Workbench,
  BlockId.Furnace,
  BlockId.Log,
  BlockId.Leaves,
  BlockId.Planks,
  BlockId.Cobble,
  BlockId.Brick,
  BlockId.Gravel,
  BlockId.Glowrock,
  BlockId.CoalOre,
  BlockId.IronOre,
  ...ORE_DEFINITIONS.map((ore) => ore.blockId),
  BlockId.Torch,
  BlockId.BarkMaple,
  BlockId.BarkAsh,
  BlockId.BarkBirch,
  BlockId.BarkLinden,
  BlockId.BarkPine,
  BlockId.LeavesSakura,
  BlockId.BerryLingonberry,
  BlockId.BerryStrawberry,
  BlockId.BerrySeaBuckthorn,
  BlockId.TallGrass,
  BlockId.FlowerPoppy,
  BlockId.FlowerDandelion,
  BlockId.FlowerCornflower,
  BlockId.FlowerChamomile,
  BlockId.MushroomRed,
  BlockId.MushroomBrown,
  BlockId.Reed,
  // Phase 5.3 biome blocks; all are append-only and fit in the 15-bit BlockId field.
  BlockId.LogSpruce, BlockId.LeavesSpruce, BlockId.LogCedar, BlockId.LeavesCedar,
  BlockId.LogFir, BlockId.LeavesFir, BlockId.LogLarch, BlockId.LeavesLarch,
  BlockId.LeavesPineSnow, BlockId.LeavesSpruceSnow, BlockId.LeavesCedarSnow, BlockId.LeavesFirSnow, BlockId.LeavesLarchSnow,
  BlockId.LogBaobab, BlockId.LeavesBaobab, BlockId.LogSaxaul, BlockId.LogPalm, BlockId.LeavesPalm, BlockId.Yucca,
  BlockId.Snow, BlockId.SnowGrass, BlockId.Ice, BlockId.Sandstone, BlockId.Cactus,
  BlockId.DryGrass, BlockId.DeadBush, BlockId.Lichen,
  // Phase 5.4 blocks (block+item: ResinTorch, HayBlock, PalmRoof)
  BlockId.ResinTorch, BlockId.HayBlock, BlockId.PalmRoof,
  // Phase 5.4.5 append-only block items (87–93).
  BlockId.LogMagnolia, BlockId.LeavesMagnolia, BlockId.TeaBush,
  BlockId.LogSequoia, BlockId.LeavesSequoia, BlockId.LogRainbow, BlockId.LeavesRainbow,
  BlockId.AsianIris, BlockId.AsianFern, BlockId.RainbowBloom, BlockId.PrismGrass,
  // Phase 5.4.6 placed blocks; Bedrock is deliberately not an item.
  BlockId.TNT, BlockId.SakuraScreen, BlockId.PrismDecor,
  // Phase 5.4.6 content expansion: decor, working lights, and replantable flora.
  BlockId.SakuraFloor, BlockId.PrismTile, BlockId.TeaCrate, BlockId.PineCrate,
  BlockId.PalmMat, BlockId.BaobabTotem, BlockId.ClayPot, BlockId.SakuraLantern, BlockId.PrismLamp,
  BlockId.BlueberryBush, BlockId.MintPatch, BlockId.AloeVera, BlockId.SaffronFlower,
];

function blockTags(id: number): ItemTag[] {
  const tags: ItemTag[] = [];
  if (id === BlockId.Planks) tags.push('planks', 'fuel');
  if (isBark(id)) tags.push('logs', 'fuel');
  if (new Set<number>([BlockId.Stone, BlockId.Cobble, BlockId.Brick, BlockId.Gravel, BlockId.Sandstone]).has(id)) tags.push('stone_material');
  if (ORE_BY_BLOCK.has(id)) tags.push('ore');
  if (id === BlockId.CoalOre) tags.push('fuel');
  if (id === BlockId.Reed) tags.push('fiber');
  return tags;
}

export const ITEM_DEFS: Record<number, ItemDef> = Object.fromEntries([
  ...BLOCK_ITEM_IDS.map((id) => [
    id,
    {
      id,
      ruName: getBlockDef(id).ruName,
      maxStack: 64,
      tile: getBlockDef(id).tiles.top,
      blockId: id,
      tags: blockTags(id),
    } as ItemDef,
  ]),
  ...toolDefs().map((d) => [d.id, d] as const),
]);

// --- Материалы (не блоки): уголь, палка, железный слиток ---
export const MaterialItemId = {
  Coal: OreItemId.Coal,
  Stick: 281,
  IronIngot: 282,
  TinOre: OreItemId.TinOre,
  CopperOre: OreItemId.CopperOre,
  GoldOre: OreItemId.GoldOre,
  Niter: OreItemId.Niter,
  Sulfur: OreItemId.Sulfur,
  Redstone: OreItemId.Redstone,
  Lapis: OreItemId.Lapis,
  Diamond: OreItemId.Diamond,
  Emerald: OreItemId.Emerald,
  Lingonberry: 292,
  Strawberry: 293,
  SeaBuckthorn: 294,
  Mushroom: 295,
  Seeds: 296,
  // Append-only material/equipment IDs (all new items begin after 296).
  CopperIngot: 310,
  TinIngot: 311,
  BronzeIngot: 312,
  GoldIngot: 313,
  Clay: 314,
  Rope: 315,
  Leather: 316,
  RawMeat: 317,
  CookedMeat: 318,
  CookedMushroom: 319,
  Gunpowder: 320,
  Bullet: 321,
  Shot: 322,
  // Phase 5.4 append-only material IDs (323–332).
  Resin: 323,        // смола — побочный дроп хвойных; для смоляного факела
  PineNeedle: 324,   // хвоя — побочный дроп хвойных; тег fiber
  Cone: 325,         // шишка — дроп с кедра (LogCedar) и сосны (BarkPine), не с ели
  CedarNut: 326,     // кедровый орех — еда (лечит 2); 1 шишка → 2 ореха
  BaobabFruit: 327,  // баобабовый плод — еда (лечит 4)
  Date: 328,         // финик — еда (лечит 2)
  PalmFiber: 329,    // пальмовое волокно — тег fiber
  YuccaFiber: 330,   // юкка-волокно — тег fiber
  CactusFlesh: 331,  // кактусовая мякоть — еда (лечит 1)
  Hay: 332,          // сено — тег fiber; дроп с сухой травы
  TeaLeaf: 333,      // чайный лист — собираемый материал
  GreenTea: 334,     // напиток, лечит 3; 3 TeaLeaf → 1 GreenTea
  SakuraPetal: 335,  // лепесток с LeavesSakura; 2 + Planks → SakuraScreen
  PrismPollen: 336,  // пыльца RainbowBloom; 2 + Planks → PrismDecor
  // Phase 5.4.6 content expansion; all IDs append after the accepted 334–336 ledger.
  Blueberry: 337,
  MintLeaf: 338,
  AloeGel: 339,
  Saffron: 340,
  PinePitch: 341,
  BlueberryJam: 342,
  MintTea: 343,
  AloeDrink: 344,
  SaffronStew: 345,
  PrismCandy: 346,
} as const;

export const EquipmentItemId = {
  WoodenSword: 297,
  StoneSword: 298,
  BronzeSword: 299,
  IronSword: 300,
  FlintlockMusket: 301,
  LeatherHelmet: 302,
  LeatherChestplate: 303,
  LeatherLeggings: 304,
  LeatherBoots: 305,
  IronHelmet: 306,
  IronChestplate: 307,
  IronLeggings: 308,
  IronBoots: 309,
  // Phase 5.4.6 adds a middle armor step without changing existing tiers.
  BronzeHelmet: 350,
  BronzeChestplate: 351,
  BronzeLeggings: 352,
  BronzeBoots: 353,
} as const;

const MATERIAL_DEFS: ItemDef[] = [
  { id: MaterialItemId.Coal, ruName: 'Уголь', maxStack: 64, tile: 'coal_ore', tags: ['ore', 'fuel'] },
  { id: MaterialItemId.Stick, ruName: 'Палка', maxStack: 64, tile: 'planks', tags: ['fuel'] },
  { id: MaterialItemId.IronIngot, ruName: 'Железный слиток', maxStack: 64, tile: 'iron_ore', tags: ['iron_ingot'] },
  { id: MaterialItemId.TinOre, ruName: 'Оловянная руда', maxStack: 64, tile: 'tin_ore', tags: ['ore'] },
  { id: MaterialItemId.CopperOre, ruName: 'Медная руда', maxStack: 64, tile: 'copper_ore', tags: ['ore'] },
  { id: MaterialItemId.GoldOre, ruName: 'Золотая руда', maxStack: 64, tile: 'gold_ore', tags: ['ore'] },
  { id: MaterialItemId.Niter, ruName: 'Селитра', maxStack: 64, tile: 'niter_ore', tags: ['ore'] },
  { id: MaterialItemId.Sulfur, ruName: 'Сера', maxStack: 64, tile: 'sulfur_ore', tags: ['ore'] },
  { id: MaterialItemId.Redstone, ruName: 'Красный камень', maxStack: 64, tile: 'redstone_ore', tags: ['ore'] },
  { id: MaterialItemId.Lapis, ruName: 'Лазурит', maxStack: 64, tile: 'lapis_ore', tags: ['ore'] },
  { id: MaterialItemId.Diamond, ruName: 'Алмаз', maxStack: 64, tile: 'diamond_ore', tags: ['ore'] },
  { id: MaterialItemId.Emerald, ruName: 'Изумруд', maxStack: 64, tile: 'emerald_ore', tags: ['ore'] },
  { id: MaterialItemId.Lingonberry, ruName: 'Брусника', maxStack: 64, tile: 'plant_berry_lingonberry_ripe', tags: ['berries', 'food'], food: { heal: 2 } },
  { id: MaterialItemId.Strawberry, ruName: 'Земляника', maxStack: 64, tile: 'plant_berry_strawberry_ripe', tags: ['berries', 'food'], food: { heal: 2 } },
  { id: MaterialItemId.SeaBuckthorn, ruName: 'Облепиха', maxStack: 64, tile: 'plant_berry_seabuckthorn_ripe', tags: ['berries', 'food'], food: { heal: 2 } },
  { id: MaterialItemId.Mushroom, ruName: 'Гриб', maxStack: 64, tile: 'plant_mushroom_brown', tags: ['food'], food: { heal: 1 } },
  { id: MaterialItemId.Seeds, ruName: 'Семена', maxStack: 64, tile: 'plant_tall_grass' },
  { id: MaterialItemId.CopperIngot, ruName: 'Медный слиток', maxStack: 64, tile: 'copper_ore' },
  { id: MaterialItemId.TinIngot, ruName: 'Оловянный слиток', maxStack: 64, tile: 'tin_ore' },
  { id: MaterialItemId.BronzeIngot, ruName: 'Бронзовый слиток', maxStack: 64, tile: 'gold_ore' },
  { id: MaterialItemId.GoldIngot, ruName: 'Золотой слиток', maxStack: 64, tile: 'gold_ore' },
  { id: MaterialItemId.Clay, ruName: 'Глина', maxStack: 64, tile: 'dirt' },
  { id: MaterialItemId.Rope, ruName: 'Верёвка', maxStack: 64, tile: 'plant_reed' },
  { id: MaterialItemId.Leather, ruName: 'Кожа', maxStack: 64, tile: 'leaves' , tags: ['leather'] },
  { id: MaterialItemId.RawMeat, ruName: 'Сырое мясо', maxStack: 64, tile: 'brick', tags: ['food'], food: { heal: 2 } },
  { id: MaterialItemId.CookedMeat, ruName: 'Жареное мясо', maxStack: 64, tile: 'brick', tags: ['food'], food: { heal: 6 } },
  { id: MaterialItemId.CookedMushroom, ruName: 'Жареный гриб', maxStack: 64, tile: 'plant_mushroom_brown', tags: ['food'], food: { heal: 4 } },
  { id: MaterialItemId.Gunpowder, ruName: 'Порох', maxStack: 64, tile: 'coal_ore' },
  { id: MaterialItemId.Bullet, ruName: 'Пуля', maxStack: 64, tile: 'iron_ore', ammo: { kind: 'bullet', damage: 12 } },
  { id: MaterialItemId.Shot, ruName: 'Дробь', maxStack: 64, tile: 'gravel', ammo: { kind: 'shot', damage: 6 } },
  // Phase 5.4 materials
  { id: MaterialItemId.Resin, ruName: 'Смола', maxStack: 64, tile: 'coal_ore' },
  { id: MaterialItemId.PineNeedle, ruName: 'Хвоя', maxStack: 64, tile: 'leaves_spruce', tags: ['fiber'] },
  { id: MaterialItemId.Cone, ruName: 'Шишка', maxStack: 64, tile: 'log_top' },
  { id: MaterialItemId.CedarNut, ruName: 'Кедровый орех', maxStack: 64, tile: 'log_top', tags: ['food'], food: { heal: 2 } },
  { id: MaterialItemId.BaobabFruit, ruName: 'Баобабовый плод', maxStack: 64, tile: 'log_top', tags: ['food'], food: { heal: 4 } },
  { id: MaterialItemId.Date, ruName: 'Финик', maxStack: 64, tile: 'log_top', tags: ['food'], food: { heal: 2 } },
  { id: MaterialItemId.PalmFiber, ruName: 'Пальмовое волокно', maxStack: 64, tile: 'palm_fronds', tags: ['fiber'] },
  { id: MaterialItemId.YuccaFiber, ruName: 'Юкка-волокно', maxStack: 64, tile: 'yucca', tags: ['fiber'] },
  { id: MaterialItemId.CactusFlesh, ruName: 'Кактусовая мякоть', maxStack: 64, tile: 'cactus_top', tags: ['food'], food: { heal: 1 } },
  { id: MaterialItemId.Hay, ruName: 'Сено', maxStack: 64, tile: 'dry_grass', tags: ['fiber'] },
  { id: MaterialItemId.TeaLeaf, ruName: 'Чайный лист', maxStack: 64, tile: 'tea_leaf' },
  { id: MaterialItemId.GreenTea, ruName: 'Зелёный чай', maxStack: 64, tile: 'green_tea', tags: ['food'], food: { heal: 3 } },
  { id: MaterialItemId.SakuraPetal, ruName: 'Лепесток сакуры', maxStack: 64, tile: 'sakura_petal' },
  { id: MaterialItemId.PrismPollen, ruName: 'Призматическая пыльца', maxStack: 64, tile: 'prism_pollen' },
  // Phase 5.4.6 resource chain: new biome yields each have a food, craft, or block application.
  { id: MaterialItemId.Blueberry, ruName: 'Черника', maxStack: 64, tile: 'blueberry', tags: ['berries', 'food'], food: { heal: 2 } },
  { id: MaterialItemId.MintLeaf, ruName: 'Лист мяты', maxStack: 64, tile: 'mint_leaf' },
  { id: MaterialItemId.AloeGel, ruName: 'Гель алоэ', maxStack: 64, tile: 'aloe_gel' },
  { id: MaterialItemId.Saffron, ruName: 'Шафран', maxStack: 64, tile: 'saffron' },
  { id: MaterialItemId.PinePitch, ruName: 'Хвойный вар', maxStack: 64, tile: 'pine_pitch' },
  { id: MaterialItemId.BlueberryJam, ruName: 'Черничное варенье', maxStack: 64, tile: 'blueberry_jam', tags: ['food'], food: { heal: 5 } },
  { id: MaterialItemId.MintTea, ruName: 'Мятный чай', maxStack: 64, tile: 'mint_tea', tags: ['food'], food: { heal: 4 } },
  { id: MaterialItemId.AloeDrink, ruName: 'Напиток с алоэ', maxStack: 64, tile: 'aloe_drink', tags: ['food'], food: { heal: 5 } },
  { id: MaterialItemId.SaffronStew, ruName: 'Шафрановая похлёбка', maxStack: 64, tile: 'saffron_stew', tags: ['food'], food: { heal: 6 } },
  { id: MaterialItemId.PrismCandy, ruName: 'Призматическая конфета', maxStack: 64, tile: 'prism_candy', tags: ['food'], food: { heal: 4 } },
];
for (const d of MATERIAL_DEFS) ITEM_DEFS[d.id] = d;

const TIER_TAG: Record<ToolTier, ItemTag> = { wood: 'wood_tool', stone: 'stone_tool', bronze: 'bronze_tool', iron: 'iron_tool' };
const SWORD_DEFS: ItemDef[] = [
  { id: EquipmentItemId.WoodenSword, ruName: 'Деревянный меч', maxStack: 1, tile: 'planks', tags: [TIER_TAG.wood], weapon: { meleeDamage: 4, maxDurability: 60 } },
  { id: EquipmentItemId.StoneSword, ruName: 'Каменный меч', maxStack: 1, tile: 'cobble', tags: [TIER_TAG.stone], weapon: { meleeDamage: 5, maxDurability: 132 } },
  { id: EquipmentItemId.BronzeSword, ruName: 'Бронзовый меч', maxStack: 1, tile: 'copper_ore', tags: [TIER_TAG.bronze], weapon: { meleeDamage: 6, maxDurability: 200 } },
  { id: EquipmentItemId.IronSword, ruName: 'Железный меч', maxStack: 1, tile: 'iron_ore', tags: [TIER_TAG.iron], weapon: { meleeDamage: 7, maxDurability: 250 } },
  { id: EquipmentItemId.FlintlockMusket, ruName: 'Кремнёвый мушкет', maxStack: 1, tile: 'iron_ore', weapon: { meleeDamage: 2, maxDurability: 180, ranged: { ammoItemId: MaterialItemId.Bullet, reloadSeconds: 2, damage: 12, range: 48 } } },
];
const ARMOR_DEFS: ItemDef[] = [
  { id: EquipmentItemId.LeatherHelmet, ruName: 'Кожаный шлем', maxStack: 1, tile: 'leaves', tags: ['leather'], armor: { slot: 'head', defense: 1, maxDurability: 55 } },
  { id: EquipmentItemId.LeatherChestplate, ruName: 'Кожаная куртка', maxStack: 1, tile: 'leaves', tags: ['leather'], armor: { slot: 'chest', defense: 3, maxDurability: 80 } },
  { id: EquipmentItemId.LeatherLeggings, ruName: 'Кожаные штаны', maxStack: 1, tile: 'leaves', tags: ['leather'], armor: { slot: 'legs', defense: 2, maxDurability: 75 } },
  { id: EquipmentItemId.LeatherBoots, ruName: 'Кожаные ботинки', maxStack: 1, tile: 'leaves', tags: ['leather'], armor: { slot: 'feet', defense: 1, maxDurability: 65 } },
  { id: EquipmentItemId.IronHelmet, ruName: 'Железный шлем', maxStack: 1, tile: 'iron_ore', armor: { slot: 'head', defense: 2, maxDurability: 165 } },
  { id: EquipmentItemId.IronChestplate, ruName: 'Железный нагрудник', maxStack: 1, tile: 'iron_ore', armor: { slot: 'chest', defense: 6, maxDurability: 240 } },
  { id: EquipmentItemId.IronLeggings, ruName: 'Железные поножи', maxStack: 1, tile: 'iron_ore', armor: { slot: 'legs', defense: 5, maxDurability: 225 } },
  { id: EquipmentItemId.IronBoots, ruName: 'Железные ботинки', maxStack: 1, tile: 'iron_ore', armor: { slot: 'feet', defense: 2, maxDurability: 195 } },
  { id: EquipmentItemId.BronzeHelmet, ruName: 'Бронзовый шлем', maxStack: 1, tile: 'bronze_helmet', tags: ['bronze_armor'], armor: { slot: 'head', defense: 1, maxDurability: 105 } },
  { id: EquipmentItemId.BronzeChestplate, ruName: 'Бронзовый нагрудник', maxStack: 1, tile: 'bronze_chestplate', tags: ['bronze_armor'], armor: { slot: 'chest', defense: 4, maxDurability: 150 } },
  { id: EquipmentItemId.BronzeLeggings, ruName: 'Бронзовые поножи', maxStack: 1, tile: 'bronze_leggings', tags: ['bronze_armor'], armor: { slot: 'legs', defense: 3, maxDurability: 135 } },
  { id: EquipmentItemId.BronzeBoots, ruName: 'Бронзовые ботинки', maxStack: 1, tile: 'bronze_boots', tags: ['bronze_armor'], armor: { slot: 'feet', defense: 1, maxDurability: 115 } },
];
for (const d of [...SWORD_DEFS, ...ARMOR_DEFS]) ITEM_DEFS[d.id] = d;

/** Блоки, которые выпадают не собой, а другим предметом (камень → булыжник) */
const DROP_OVERRIDE: Record<number, number> = {
  [BlockId.Stone]: BlockId.Cobble,
  [BlockId.Grass]: BlockId.Dirt,
  [BlockId.Clay]: MaterialItemId.Clay,
  [BlockId.CoalOre]: MaterialItemId.Coal,
  [BlockId.IronOre]: BlockId.IronOre,
  [BlockId.Leaves]: BlockId.Leaves,
  [BlockId.LeavesSakura]: BlockId.Leaves,
  [BlockId.BerryLingonberry]: MaterialItemId.Lingonberry,
  [BlockId.BerryStrawberry]: MaterialItemId.Strawberry,
  [BlockId.BerrySeaBuckthorn]: MaterialItemId.SeaBuckthorn,
  [BlockId.MushroomRed]: MaterialItemId.Mushroom,
  [BlockId.MushroomBrown]: MaterialItemId.Mushroom,
  [BlockId.TallGrass]: MaterialItemId.Seeds,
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

export function isEquipment(id: number): boolean {
  const d = ITEM_DEFS[id];
  return !!(d?.tool || d?.weapon || d?.armor);
}

export function maxDurabilityOf(id: number): number {
  const d = ITEM_DEFS[id];
  return d?.tool?.maxDurability ?? d?.weapon?.maxDurability ?? d?.armor?.maxDurability ?? 0;
}

export function hasItemTag(id: number, tag: ItemTag): boolean {
  return ITEM_DEFS[id]?.tags?.includes(tag) ?? false;
}

export function toolOf(id: number): ToolDef | undefined {
  return ITEM_DEFS[id]?.tool;
}

/** Сколько копий предмета влезает в слот */
export function maxStackOf(id: number): number {
  return ITEM_DEFS[id]?.maxStack ?? 64;
}

/** Предмет, который выпадет из сломанного блока; null means protected/no drop. */
export function dropOfBlock(blockId: number): number | null {
  if (blockId === BlockId.Bedrock) return null;
  return ORE_BY_BLOCK.get(blockId)?.dropId ?? DROP_OVERRIDE[blockId] ?? blockId;
}

const TIER_RANK: Record<ToolTier, number> = { wood: 0, stone: 1, bronze: 2, iron: 3 };
const ORE_TIER_RANK: Record<OreMiningTier, number> = { wood: 0, stone: 1, iron: 3 };

/** Null means no item drop: ores require a pickaxe of at least their configured tier. */
export function miningDropOfBlock(blockId: number, toolId: number | null): number | null {
  if (blockId === BlockId.Bedrock) return null;
  const ore = ORE_BY_BLOCK.get(blockId);
  if (!ore) return dropOfBlock(blockId);
  const tool = toolId === null ? undefined : toolOf(toolId);
  if (!tool || tool.class !== 'pickaxe' || TIER_RANK[tool.tier] < ORE_TIER_RANK[ore.requiredTier]) return null;
  return ore.dropId;
}

// --- Классы блоков для бонуса инструмента ---
const PICKAXE_BLOCKS = new Set<number>([
  BlockId.Furnace, BlockId.Sandstone, BlockId.Ice,
  BlockId.Stone, BlockId.Cobble, BlockId.Brick, BlockId.Glowrock,
  ...ORE_DEFINITIONS.map((ore) => ore.blockId),
]);
const AXE_BLOCKS = new Set<number>([
  BlockId.Workbench,
  BlockId.Log, BlockId.Planks,
  BlockId.BarkMaple, BlockId.BarkAsh, BlockId.BarkBirch, BlockId.BarkLinden, BlockId.BarkPine,
  BlockId.LogSpruce, BlockId.LogCedar, BlockId.LogFir, BlockId.LogLarch, BlockId.LogBaobab, BlockId.LogSaxaul, BlockId.LogPalm,
  BlockId.LogMagnolia, BlockId.LogSequoia, BlockId.LogRainbow,
]);
const SHOVEL_BLOCKS = new Set<number>([
  BlockId.Dirt, BlockId.Grass, BlockId.Sand, BlockId.Gravel, BlockId.Clay, BlockId.Snow, BlockId.SnowGrass,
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
  [BlockId.Bedrock]: Infinity,
  [BlockId.TNT]: 0.35,
  [BlockId.SakuraScreen]: 1.4,
  [BlockId.PrismDecor]: 1.6,
  [BlockId.Grass]: 0.6,
  [BlockId.Dirt]: 0.5,
  [BlockId.Sand]: 0.5,
  [BlockId.Clay]: 0.6,
  [BlockId.Workbench]: 2.0,
  [BlockId.Furnace]: 3.5,
  [BlockId.Gravel]: 0.6,
  [BlockId.Log]: 2.0,
  [BlockId.Planks]: 2.0,
  [BlockId.BarkMaple]: 2.0,
  [BlockId.BarkAsh]: 2.0,
  [BlockId.BarkBirch]: 2.0,
  [BlockId.BarkLinden]: 2.0,
  [BlockId.BarkPine]: 2.0,
  [BlockId.LogSpruce]: 2.0, [BlockId.LogCedar]: 2.0, [BlockId.LogFir]: 2.0, [BlockId.LogLarch]: 2.0,
  [BlockId.LogBaobab]: 2.0, [BlockId.LogSaxaul]: 1.4, [BlockId.LogPalm]: 1.8,
  [BlockId.LogMagnolia]: 2.0, [BlockId.LogSequoia]: 2.4, [BlockId.LogRainbow]: 2.0,
  [BlockId.Snow]: 0.2, [BlockId.SnowGrass]: 0.6, [BlockId.Ice]: 0.5, [BlockId.Sandstone]: 2.0,
  [BlockId.Cactus]: 0.4, [BlockId.DryGrass]: 0.1, [BlockId.DeadBush]: 0.1, [BlockId.Lichen]: 0.1,
  [BlockId.Stone]: 1.5,
  [BlockId.Cobble]: 2.0,
  [BlockId.Brick]: 2.0,
  [BlockId.Glowrock]: 1.5,
  [BlockId.CoalOre]: 3.0,
  [BlockId.IronOre]: 3.0,
  [BlockId.CopperOre]: 3.0,
  [BlockId.TinOre]: 3.0,
  [BlockId.GoldOre]: 3.0,
  [BlockId.NiterOre]: 2.5,
  [BlockId.SulfurOre]: 2.5,
  [BlockId.RedstoneOre]: 3.0,
  [BlockId.LapisOre]: 3.0,
  [BlockId.DiamondOre]: 3.5,
  [BlockId.EmeraldOre]: 3.5,
  [BlockId.Torch]: 0.05,
  [BlockId.Leaves]: 0.2,
  [BlockId.LeavesSakura]: 0.2,
  [BlockId.LeavesOak]: 0.2,
  [BlockId.LeavesMaple]: 0.2,
  [BlockId.LeavesAsh]: 0.2,
  [BlockId.LeavesBirch]: 0.2,
  [BlockId.LeavesLinden]: 0.2,
  [BlockId.LeavesPine]: 0.2,
  [BlockId.LeavesMagnolia]: 0.2,
  [BlockId.LeavesSequoia]: 0.25,
  [BlockId.LeavesRainbow]: 0.2,
  [BlockId.TeaBush]: 0.1,
  [BlockId.BerryLingonberry]: 0.1,
  [BlockId.BerryStrawberry]: 0.1,
  [BlockId.BerrySeaBuckthorn]: 0.1,
  [BlockId.TallGrass]: 0.1,
  [BlockId.FlowerPoppy]: 0.1,
  [BlockId.FlowerDandelion]: 0.1,
  [BlockId.FlowerCornflower]: 0.1,
  [BlockId.FlowerChamomile]: 0.1,
  [BlockId.MushroomRed]: 0.1,
  [BlockId.MushroomBrown]: 0.1,
  [BlockId.Reed]: 0.1,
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
    if (cls && cls === tool.class) speed = tool.speed;
  }
  return (hardness * 1.6) / speed;
}

/** Тратится ли прочность при ломании этого блока (листва/трава — нет) */
export function costsDurability(blockId: number): boolean {
  const hardness = hardnessOf(blockId);
  return Number.isFinite(hardness) && hardness >= 0.5;
}

export const DEFAULT_MAX_STACK = 64;
