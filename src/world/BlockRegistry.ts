/**
 * Реестр блоков: текстурные роли граней + эмиссия света.
 * Hotbar использует HOTBAR_ORDER. BlockId ≤ 0x7f: старший бит raw byte оставлен под BlockState.
 */
import type { TileName } from './TextureAtlas';

export const BlockId = {
  Air: 0,
  Grass: 1,
  Dirt: 2,
  Stone: 3,
  Sand: 4,
  Log: 5,
  Leaves: 6,
  Planks: 7,
  Cobble: 8, // остался типом, вне хотбара
  Brick: 9,
  Gravel: 10,
  Glowrock: 11, // Светящийся камень — единственный источник света
  Water: 12,   // Вода: океаны/озёра/реки (Подшаг Б-3). Непрозрачна для света нет — sky проходит
  LeavesSakura: 13, // Розовая листва сакуры (Б-3.5)
  // --- Б-4: кора и листва по породам ---
  // Кора: Log остаётся «дубовым» для обратной совместимости хотбара и правок.
  BarkMaple: 20,
  BarkAsh: 21,
  BarkBirch: 22,
  BarkLinden: 23,
  BarkPine: 24,
  LeavesOak: 14,
  LeavesMaple: 15,
  LeavesAsh: 16,
  LeavesBirch: 17,
  LeavesLinden: 18,
  LeavesPine: 19,
  // --- Ф5-1/5.2: ресурсы и 11 видов подземной руды ---
  // Генерация: TerrainGenerator + конфигурация oreDefinitions.ts.
  CoalOre: 30,
  IronOre: 31,
  // Факел — источник света, ставится из предмета «Факел» (крафт: уголь + палка).
  Torch: 32,
  CopperOre: 33,
  TinOre: 34,
  GoldOre: 35,
  NiterOre: 36,
  SulfurOre: 37,
  RedstoneOre: 38,
  LapisOre: 39,
  DiamondOre: 40,
  EmeraldOre: 41,
} as const;

export type BlockIdValue = (typeof BlockId)[keyof typeof BlockId];

interface BlockDef {
  name: string;
  ruName: string;
  /** Тайлы для ролей граней. top = +Y, bottom = -Y, side = остальные */
  tiles: { top: TileName; side: TileName; bottom: TileName };
  opaque: boolean;
  /** Яркость собственного света (0–15). Только Glowrock пока. */
  light: number;
  /**
   * Cutout-листва (Б-4): рисуется отдельным материалом с alphaTest.
   * Не непрозрачна (иначе дырок нет), но и не блендинг (иначе сортировка).
   */
  cutout?: boolean;
  /** Тинтуется цветом биома (трава, листва). Ground-тайлы уже grayscale. */
  tintable?: boolean;
  /** Свой GLSL-вес ветра: 1 — листва (качается), 0 — не качается */
  wind?: number;
}

const T = (top: TileName, side: TileName, bottom?: TileName) => ({
  top,
  side,
  bottom: bottom ?? side,
});

const BLOCKS: Record<number, BlockDef> = {
  [BlockId.Air]: { name: 'Air', ruName: 'Воздух', tiles: T('dirt', 'dirt'), opaque: false, light: 0 },
  [BlockId.Grass]: { name: 'Grass', ruName: 'Трава', tiles: T('grass_top', 'grass_side', 'dirt'), opaque: true, light: 0, tintable: true },
  [BlockId.Dirt]: { name: 'Dirt', ruName: 'Земля', tiles: T('dirt', 'dirt'), opaque: true, light: 0 },
  [BlockId.Stone]: { name: 'Stone', ruName: 'Камень', tiles: T('stone', 'stone'), opaque: true, light: 0 },
  [BlockId.Sand]: { name: 'Sand', ruName: 'Песок', tiles: T('sand', 'sand'), opaque: true, light: 0 },
  [BlockId.Log]: { name: 'Log', ruName: 'Брёвна', tiles: T('log_top', 'log_side'), opaque: true, light: 0 },
  [BlockId.Leaves]: { name: 'Leaves', ruName: 'Листва', tiles: T('leaves_oak', 'leaves_oak'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
  [BlockId.Planks]: { name: 'Planks', ruName: 'Доски', tiles: T('planks', 'planks'), opaque: true, light: 0 },
  [BlockId.Cobble]: { name: 'Cobblestone', ruName: 'Булыжник', tiles: T('cobble', 'cobble'), opaque: true, light: 0 },
  [BlockId.Brick]: { name: 'Brick', ruName: 'Кирпич', tiles: T('brick', 'brick'), opaque: true, light: 0 },
  [BlockId.Gravel]: { name: 'Gravel', ruName: 'Гравий', tiles: T('gravel', 'gravel'), opaque: true, light: 0 },
  [BlockId.Glowrock]: { name: 'Glowrock', ruName: 'Светящийся камень', tiles: T('glowrock', 'glowrock'), opaque: true, light: 15 },
  [BlockId.Water]: { name: 'Water', ruName: 'Вода', tiles: T('water', 'water'), opaque: false, light: 0 },
  [BlockId.LeavesSakura]: { name: 'LeavesSakura', ruName: 'Листва сакуры', tiles: T('leaves_sakura', 'leaves_sakura'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
  // --- Б-4 ---
  [BlockId.BarkMaple]: { name: 'BarkMaple', ruName: 'Клён', tiles: T('log_top', 'bark_maple'), opaque: true, light: 0 },
  [BlockId.BarkAsh]: { name: 'BarkAsh', ruName: 'Ясень', tiles: T('log_top', 'bark_ash'), opaque: true, light: 0 },
  [BlockId.BarkBirch]: { name: 'BarkBirch', ruName: 'Берёза', tiles: T('log_top', 'bark_birch'), opaque: true, light: 0 },
  [BlockId.BarkLinden]: { name: 'BarkLinden', ruName: 'Липа', tiles: T('log_top', 'bark_linden'), opaque: true, light: 0 },
  [BlockId.BarkPine]: { name: 'BarkPine', ruName: 'Сосна', tiles: T('log_top', 'bark_pine'), opaque: true, light: 0 },
  [BlockId.LeavesOak]: { name: 'LeavesOak', ruName: 'Листва дуба', tiles: T('leaves_oak', 'leaves_oak'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
  [BlockId.LeavesMaple]: { name: 'LeavesMaple', ruName: 'Листва клёна', tiles: T('leaves_maple', 'leaves_maple'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
  [BlockId.LeavesAsh]: { name: 'LeavesAsh', ruName: 'Листва ясеня', tiles: T('leaves_ash', 'leaves_ash'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
  [BlockId.LeavesBirch]: { name: 'LeavesBirch', ruName: 'Листва берёзы', tiles: T('leaves_birch', 'leaves_birch'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
  [BlockId.LeavesLinden]: { name: 'LeavesLinden', ruName: 'Листва липы', tiles: T('leaves_linden', 'leaves_linden'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
  [BlockId.CoalOre]: { name: 'CoalOre', ruName: 'Угольная руда', tiles: T('coal_ore', 'coal_ore'), opaque: true, light: 0 },
  [BlockId.IronOre]: { name: 'IronOre', ruName: 'Железная руда', tiles: T('iron_ore', 'iron_ore'), opaque: true, light: 0 },
  [BlockId.CopperOre]: { name: 'CopperOre', ruName: 'Медная руда', tiles: T('copper_ore', 'copper_ore'), opaque: true, light: 0 },
  [BlockId.TinOre]: { name: 'TinOre', ruName: 'Оловянная руда', tiles: T('tin_ore', 'tin_ore'), opaque: true, light: 0 },
  [BlockId.GoldOre]: { name: 'GoldOre', ruName: 'Золотая руда', tiles: T('gold_ore', 'gold_ore'), opaque: true, light: 0 },
  [BlockId.NiterOre]: { name: 'NiterOre', ruName: 'Селитровая руда', tiles: T('niter_ore', 'niter_ore'), opaque: true, light: 0 },
  [BlockId.SulfurOre]: { name: 'SulfurOre', ruName: 'Серная руда', tiles: T('sulfur_ore', 'sulfur_ore'), opaque: true, light: 0 },
  [BlockId.RedstoneOre]: { name: 'RedstoneOre', ruName: 'Руда красного камня', tiles: T('redstone_ore', 'redstone_ore'), opaque: true, light: 0 },
  [BlockId.LapisOre]: { name: 'LapisOre', ruName: 'Лазуритовая руда', tiles: T('lapis_ore', 'lapis_ore'), opaque: true, light: 0 },
  [BlockId.DiamondOre]: { name: 'DiamondOre', ruName: 'Алмазная руда', tiles: T('diamond_ore', 'diamond_ore'), opaque: true, light: 0 },
  [BlockId.EmeraldOre]: { name: 'EmeraldOre', ruName: 'Изумрудная руда', tiles: T('emerald_ore', 'emerald_ore'), opaque: true, light: 0 },
  // Факел: непрозрачный для мешера (иначе нужен отдельный cutout-проход),
  // но со светом 14 — ровно как в каноне.
  [BlockId.Torch]: { name: 'Torch', ruName: 'Факел', tiles: T('torch', 'torch'), opaque: true, light: 14 },
  [BlockId.LeavesPine]: { name: 'LeavesPine', ruName: 'Хвоя сосны', tiles: T('leaves_pine', 'leaves_pine'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
};

/** Exclusive state-bit boundary; every base BlockId must be strictly below 0x80. */
export const MAX_BLOCK_ID = 0x7f;
/** Хотбар: слот 8 — Светящийся камень вместо Булыжника */
export const HOTBAR_ORDER: number[] = [
  BlockId.Grass,
  BlockId.Dirt,
  BlockId.Stone,
  BlockId.Sand,
  BlockId.Log,
  BlockId.Leaves,
  BlockId.Planks,
  BlockId.Glowrock,
  BlockId.Brick,
];

export function getBlockDef(id: number): BlockDef {
  return BLOCKS[id] ?? BLOCKS[BlockId.Air];
}

export function isOpaque(id: number): boolean {
  return getBlockDef(id).opaque;
}

const LEAF_IDS = new Set<number>([
  BlockId.Leaves,
  BlockId.LeavesSakura,
  BlockId.LeavesOak,
  BlockId.LeavesMaple,
  BlockId.LeavesAsh,
  BlockId.LeavesBirch,
  BlockId.LeavesLinden,
  BlockId.LeavesPine,
]);

export function isLeaves(id: number): boolean {
  return LEAF_IDS.has(id);
}

/** Блок — cutout (рисуется материалом листвы с alphaTest) */
export function isCutout(id: number): boolean {
  return getBlockDef(id).cutout === true;
}

/** Блок тинтуется цветом биома */
export function isTintable(id: number): boolean {
  return getBlockDef(id).tintable === true;
}

/** Блок качается на ветру (вес 0..1) */
export function windWeight(id: number): number {
  return getBlockDef(id).wind ?? 0;
}

/** Блок — ствол любой породы */
export function isBark(id: number): boolean {
  return (
    id === BlockId.Log ||
    id === BlockId.BarkMaple ||
    id === BlockId.BarkAsh ||
    id === BlockId.BarkBirch ||
    id === BlockId.BarkLinden ||
    id === BlockId.BarkPine
  );
}

/** Собственная яркость света блока (seed для flood-fill) */
export function blockLightValue(id: number): number {
  return getBlockDef(id).light;
}

export function tileForFace(id: number, faceDirY: number | null): TileName {
  const def = getBlockDef(id);
  if (faceDirY === 1) return def.tiles.top;
  if (faceDirY === -1) return def.tiles.bottom;
  return def.tiles.side;
}

export function getBlockColor(id: number): number {
  // Финальный цвет даёт текстура; вершинный цвет хранит AO × направленное затенение
  void id;
  return 0xffffff;
}
