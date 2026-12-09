/**
 * Реестр блоков (Шаг 4): текстурные роли граней + эмиссия света.
 * Hotbar использует HOTBAR_ORDER. Лимит по ГДД — 250 типов.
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
}

const T = (top: TileName, side: TileName, bottom?: TileName) => ({
  top,
  side,
  bottom: bottom ?? side,
});

const BLOCKS: Record<number, BlockDef> = {
  [BlockId.Air]: { name: 'Air', ruName: 'Воздух', tiles: T('dirt', 'dirt'), opaque: false, light: 0 },
  [BlockId.Grass]: { name: 'Grass', ruName: 'Трава', tiles: T('grass_top', 'grass_side', 'dirt'), opaque: true, light: 0 },
  [BlockId.Dirt]: { name: 'Dirt', ruName: 'Земля', tiles: T('dirt', 'dirt'), opaque: true, light: 0 },
  [BlockId.Stone]: { name: 'Stone', ruName: 'Камень', tiles: T('stone', 'stone'), opaque: true, light: 0 },
  [BlockId.Sand]: { name: 'Sand', ruName: 'Песок', tiles: T('sand', 'sand'), opaque: true, light: 0 },
  [BlockId.Log]: { name: 'Log', ruName: 'Брёвна', tiles: T('log_top', 'log_side'), opaque: true, light: 0 },
  [BlockId.Leaves]: { name: 'Leaves', ruName: 'Листва', tiles: T('leaves', 'leaves'), opaque: true, light: 0 },
  [BlockId.Planks]: { name: 'Planks', ruName: 'Доски', tiles: T('planks', 'planks'), opaque: true, light: 0 },
  [BlockId.Cobble]: { name: 'Cobblestone', ruName: 'Булыжник', tiles: T('cobble', 'cobble'), opaque: true, light: 0 },
  [BlockId.Brick]: { name: 'Brick', ruName: 'Кирпич', tiles: T('brick', 'brick'), opaque: true, light: 0 },
  [BlockId.Gravel]: { name: 'Gravel', ruName: 'Гравий', tiles: T('gravel', 'gravel'), opaque: true, light: 0 },
  [BlockId.Glowrock]: { name: 'Glowrock', ruName: 'Светящийся камень', tiles: T('glowrock', 'glowrock'), opaque: true, light: 15 },
  [BlockId.Water]: { name: 'Water', ruName: 'Вода', tiles: T('water', 'water'), opaque: false, light: 0 },
  [BlockId.LeavesSakura]: { name: 'LeavesSakura', ruName: 'Листва сакуры', tiles: T('leaves_sakura', 'leaves_sakura'), opaque: false, light: 0 },
};

export const MAX_BLOCK_ID = 250;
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

export function isLeaves(id: number): boolean {
  return id === BlockId.Leaves || id === BlockId.LeavesSakura;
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
