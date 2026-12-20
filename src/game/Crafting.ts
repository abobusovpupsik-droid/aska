/**
 * Deterministic, data-only crafting registry and pure matcher.
 * Recipe definitions remain JSON-compatible TypeScript data; matching never
 * touches DOM, Three.js, or mutable game state.
 */
import { BlockId } from '../world/BlockRegistry';
import { EquipmentItemId, hasItemTag, MaterialItemId, ToolItemId, type ItemTag } from './items';
import { Inventory, type ItemStack, type Slot } from './Inventory';

export interface Ingredient {
  id?: number;
  tag?: ItemTag;
  count?: number;
}
export type CraftStation = 'hand' | 'workbench';
export interface Recipe {
  key: string;
  station: CraftStation;
  out: { id: number; count: number };
  shape?: readonly string[];
  keyMap?: Readonly<Record<string, Ingredient>>;
  shapeless?: readonly Ingredient[];
  mirrored?: boolean;
}
export interface CraftGrid {
  width: number;
  height: number;
  slots: readonly Slot[];
  station: CraftStation;
}
export interface SmeltRecipe {
  key: string;
  input: Ingredient;
  seconds: number;
  out: { id: number; count: number };
}

const exact = (id: number, count = 1): Ingredient => ({ id, count });
const tag = (name: ItemTag, count = 1): Ingredient => ({ tag: name, count });

/** Stable append-only recipe table. Keep definitions data-only for serialization. */
export const RECIPES: readonly Recipe[] = [
  { key: 'planks_from_log', station: 'hand', out: { id: BlockId.Planks, count: 4 }, shapeless: [exact(BlockId.Log)] },
  { key: 'planks_from_bark_maple', station: 'hand', out: { id: BlockId.Planks, count: 4 }, shapeless: [exact(BlockId.BarkMaple)] },
  { key: 'planks_from_bark_ash', station: 'hand', out: { id: BlockId.Planks, count: 4 }, shapeless: [exact(BlockId.BarkAsh)] },
  { key: 'planks_from_bark_birch', station: 'hand', out: { id: BlockId.Planks, count: 4 }, shapeless: [exact(BlockId.BarkBirch)] },
  { key: 'planks_from_bark_linden', station: 'hand', out: { id: BlockId.Planks, count: 4 }, shapeless: [exact(BlockId.BarkLinden)] },
  { key: 'planks_from_bark_pine', station: 'hand', out: { id: BlockId.Planks, count: 4 }, shapeless: [exact(BlockId.BarkPine)] },
  { key: 'planks_from_spruce_log', station: 'hand', out: { id: BlockId.Planks, count: 4 }, shapeless: [exact(BlockId.LogSpruce)] },
  { key: 'planks_from_cedar_log', station: 'hand', out: { id: BlockId.Planks, count: 4 }, shapeless: [exact(BlockId.LogCedar)] },
  { key: 'planks_from_fir_log', station: 'hand', out: { id: BlockId.Planks, count: 4 }, shapeless: [exact(BlockId.LogFir)] },
  { key: 'planks_from_larch_log', station: 'hand', out: { id: BlockId.Planks, count: 4 }, shapeless: [exact(BlockId.LogLarch)] },
  { key: 'planks_from_baobab_log', station: 'hand', out: { id: BlockId.Planks, count: 4 }, shapeless: [exact(BlockId.LogBaobab)] },
  { key: 'planks_from_saxaul_log', station: 'hand', out: { id: BlockId.Planks, count: 4 }, shapeless: [exact(BlockId.LogSaxaul)] },
  { key: 'planks_from_palm_log', station: 'hand', out: { id: BlockId.Planks, count: 4 }, shapeless: [exact(BlockId.LogPalm)] },
  // Phase 5.4.5 additions follow the established generic log→planks recipe.
  { key: 'planks_from_magnolia_log', station: 'hand', out: { id: BlockId.Planks, count: 4 }, shapeless: [exact(BlockId.LogMagnolia)] },
  { key: 'planks_from_sequoia_log', station: 'hand', out: { id: BlockId.Planks, count: 4 }, shapeless: [exact(BlockId.LogSequoia)] },
  { key: 'planks_from_rainbow_log', station: 'hand', out: { id: BlockId.Planks, count: 4 }, shapeless: [exact(BlockId.LogRainbow)] },
  // Phase 5.4 recipes
  // Шишка → 2 кедровых ореха (без станции)
  { key: 'cone_to_cedar_nuts', station: 'hand', out: { id: MaterialItemId.CedarNut, count: 2 }, shapeless: [exact(MaterialItemId.Cone)] },
  // Волокно (fiber: хвоя, пальмовое волокно, юкка-волокно, сено, тростник) → верёвка
  { key: 'rope_from_fiber', station: 'hand', out: { id: MaterialItemId.Rope, count: 1 }, shapeless: [tag('fiber', 2)] },
  // Смоляной факел: 1 палка + 1 смола → 4 смоляных факела (свет 15, ярче обычного факела)
  { key: 'resin_torch', station: 'hand', out: { id: BlockId.ResinTorch, count: 4 }, shapeless: [exact(MaterialItemId.Stick), exact(MaterialItemId.Resin)] },
  // Сноп сена: 4 сена → 1 сноп (блок-декор)
  { key: 'hay_block', station: 'hand', out: { id: BlockId.HayBlock, count: 1 }, shapeless: [exact(MaterialItemId.Hay, 4)] },
  // Пальмовая кровля: 4 листья пальмы → 1 кровля (блок-декор)
  { key: 'palm_roof', station: 'hand', out: { id: BlockId.PalmRoof, count: 1 }, shapeless: [exact(BlockId.LeavesPalm, 4)] },
  // Phase 5.4.6 regional material loops; all three recipes are shapeless hand crafts.
  { key: 'green_tea', station: 'hand', out: { id: MaterialItemId.GreenTea, count: 1 }, shapeless: [exact(MaterialItemId.TeaLeaf, 3)] },
  { key: 'sakura_screen', station: 'hand', out: { id: BlockId.SakuraScreen, count: 1 }, shapeless: [exact(MaterialItemId.SakuraPetal, 2), exact(BlockId.Planks)] },
  { key: 'prism_decor', station: 'hand', out: { id: BlockId.PrismDecor, count: 1 }, shapeless: [exact(MaterialItemId.PrismPollen, 2), exact(BlockId.Planks)] },
  // Approved exact 3×3 cross/diagonal TNT layout: gunpowder cross, sand corners.
  { key: 'tnt', station: 'workbench', out: { id: BlockId.TNT, count: 1 }, shape: ['SPS', 'PPP', 'SPS'], keyMap: { 'S': exact(BlockId.Sand), 'P': exact(MaterialItemId.Gunpowder) }, mirrored: false },
  { key: 'sticks_from_planks', station: 'hand', out: { id: MaterialItemId.Stick, count: 4 }, shape: ['#', '#'], keyMap: { '#': tag('planks') } },
  { key: 'wood_pickaxe', station: 'workbench', out: { id: ToolItemId.WoodPickaxe, count: 1 }, shape: ['###', ' | ', ' | '], keyMap: { '#': tag('planks'), '|': exact(MaterialItemId.Stick) } },
  { key: 'wood_axe', station: 'workbench', out: { id: ToolItemId.WoodAxe, count: 1 }, shape: ['##', '#|', ' |'], keyMap: { '#': tag('planks'), '|': exact(MaterialItemId.Stick) } },
  { key: 'wood_shovel', station: 'workbench', out: { id: ToolItemId.WoodShovel, count: 1 }, shape: ['#', '|', '|'], keyMap: { '#': tag('planks'), '|': exact(MaterialItemId.Stick) } },
  { key: 'stone_pickaxe', station: 'workbench', out: { id: ToolItemId.StonePickaxe, count: 1 }, shape: ['###', ' | ', ' | '], keyMap: { '#': tag('stone_material'), '|': exact(MaterialItemId.Stick) } },
  { key: 'stone_axe', station: 'workbench', out: { id: ToolItemId.StoneAxe, count: 1 }, shape: ['##', '#|', ' |'], keyMap: { '#': tag('stone_material'), '|': exact(MaterialItemId.Stick) } },
  { key: 'stone_shovel', station: 'workbench', out: { id: ToolItemId.StoneShovel, count: 1 }, shape: ['#', '|', '|'], keyMap: { '#': tag('stone_material'), '|': exact(MaterialItemId.Stick) } },
  { key: 'iron_pickaxe', station: 'workbench', out: { id: ToolItemId.IronPickaxe, count: 1 }, shape: ['###', ' | ', ' | '], keyMap: { '#': exact(MaterialItemId.IronIngot), '|': exact(MaterialItemId.Stick) } },
  { key: 'iron_axe', station: 'workbench', out: { id: ToolItemId.IronAxe, count: 1 }, shape: ['##', '#|', ' |'], keyMap: { '#': exact(MaterialItemId.IronIngot), '|': exact(MaterialItemId.Stick) } },
  { key: 'iron_shovel', station: 'workbench', out: { id: ToolItemId.IronShovel, count: 1 }, shape: ['#', '|', '|'], keyMap: { '#': exact(MaterialItemId.IronIngot), '|': exact(MaterialItemId.Stick) } },
  { key: 'workbench', station: 'hand', out: { id: BlockId.Workbench, count: 1 }, shape: ['##', '##'], keyMap: { '#': tag('planks') } },
  { key: 'furnace', station: 'workbench', out: { id: BlockId.Furnace, count: 1 }, shape: ['###', '# #', '###'], keyMap: { '#': exact(BlockId.Cobble) } },
  { key: 'torches_from_coal', station: 'hand', out: { id: BlockId.Torch, count: 4 }, shape: ['#', '|'], keyMap: { '#': exact(MaterialItemId.Coal), '|': exact(MaterialItemId.Stick) } },
  // Phase 5.4.6 content expansion; these recipes are appended after all legacy rows.
  { key: 'pine_pitch', station: 'hand', out: { id: MaterialItemId.PinePitch, count: 1 }, shapeless: [exact(MaterialItemId.Resin), exact(MaterialItemId.PineNeedle)] },
  { key: 'blueberry_jam', station: 'hand', out: { id: MaterialItemId.BlueberryJam, count: 1 }, shapeless: [exact(MaterialItemId.Blueberry, 2), exact(MaterialItemId.Date)] },
  { key: 'mint_tea', station: 'hand', out: { id: MaterialItemId.MintTea, count: 1 }, shapeless: [exact(MaterialItemId.GreenTea), exact(MaterialItemId.MintLeaf, 2)] },
  { key: 'aloe_drink', station: 'hand', out: { id: MaterialItemId.AloeDrink, count: 1 }, shapeless: [exact(MaterialItemId.AloeGel), exact(MaterialItemId.CactusFlesh), exact(MaterialItemId.GreenTea)] },
  { key: 'saffron_stew', station: 'hand', out: { id: MaterialItemId.SaffronStew, count: 1 }, shapeless: [exact(MaterialItemId.Saffron), exact(MaterialItemId.BaobabFruit), exact(MaterialItemId.CookedMeat)] },
  { key: 'prism_candy', station: 'hand', out: { id: MaterialItemId.PrismCandy, count: 1 }, shapeless: [exact(MaterialItemId.PrismPollen), exact(MaterialItemId.BlueberryJam)] },
  { key: 'sakura_floor', station: 'hand', out: { id: BlockId.SakuraFloor, count: 1 }, shapeless: [exact(MaterialItemId.SakuraPetal, 2), exact(BlockId.Planks, 2), exact(BlockId.Sand)] },
  { key: 'prism_tile', station: 'hand', out: { id: BlockId.PrismTile, count: 1 }, shapeless: [exact(MaterialItemId.PrismPollen, 2), exact(BlockId.Sand, 2)] },
  { key: 'tea_crate', station: 'hand', out: { id: BlockId.TeaCrate, count: 1 }, shapeless: [exact(MaterialItemId.TeaLeaf, 2), exact(BlockId.Planks, 2)] },
  { key: 'pine_crate', station: 'hand', out: { id: BlockId.PineCrate, count: 1 }, shapeless: [exact(MaterialItemId.PineNeedle, 2), exact(BlockId.Planks, 2)] },
  { key: 'palm_mat', station: 'hand', out: { id: BlockId.PalmMat, count: 1 }, shapeless: [exact(MaterialItemId.PalmFiber, 2), exact(MaterialItemId.Hay)] },
  { key: 'baobab_totem', station: 'hand', out: { id: BlockId.BaobabTotem, count: 1 }, shapeless: [exact(BlockId.LogBaobab), exact(MaterialItemId.BaobabFruit)] },
  { key: 'clay_pot', station: 'hand', out: { id: BlockId.ClayPot, count: 1 }, shapeless: [exact(MaterialItemId.Clay, 3)] },
  { key: 'sakura_lantern', station: 'hand', out: { id: BlockId.SakuraLantern, count: 1 }, shapeless: [exact(BlockId.SakuraScreen), exact(MaterialItemId.PinePitch)] },
  { key: 'prism_lamp', station: 'hand', out: { id: BlockId.PrismLamp, count: 1 }, shapeless: [exact(BlockId.PrismDecor), exact(MaterialItemId.PinePitch)] },
  { key: 'bronze_helmet', station: 'workbench', out: { id: EquipmentItemId.BronzeHelmet, count: 1 }, shape: ['BBB', 'B B'], keyMap: { B: exact(MaterialItemId.BronzeIngot) } },
  { key: 'bronze_chestplate', station: 'workbench', out: { id: EquipmentItemId.BronzeChestplate, count: 1 }, shape: ['B B', 'BBB', 'BBB'], keyMap: { B: exact(MaterialItemId.BronzeIngot) } },
  { key: 'bronze_leggings', station: 'workbench', out: { id: EquipmentItemId.BronzeLeggings, count: 1 }, shape: ['BBB', 'B B', 'B B'], keyMap: { B: exact(MaterialItemId.BronzeIngot) } },
  { key: 'bronze_boots', station: 'workbench', out: { id: EquipmentItemId.BronzeBoots, count: 1 }, shape: ['B B', 'B B'], keyMap: { B: exact(MaterialItemId.BronzeIngot) } },
  // Approved survival alloy path: 3 smelted copper ingots + 1 tin ingot → 4 bronze ingots at the Workbench.
  { key: 'bronze_ingot_alloy', station: 'workbench', out: { id: MaterialItemId.BronzeIngot, count: 4 }, shapeless: [exact(MaterialItemId.CopperIngot, 3), exact(MaterialItemId.TinIngot, 1)] },
];

export const SMELT_RECIPES: readonly SmeltRecipe[] = [
  { key: 'iron_ingot', input: exact(BlockId.IronOre), seconds: 5, out: { id: MaterialItemId.IronIngot, count: 1 } },
  { key: 'copper_ingot', input: exact(BlockId.CopperOre), seconds: 4, out: { id: MaterialItemId.CopperIngot, count: 1 } },
  { key: 'tin_ingot', input: exact(BlockId.TinOre), seconds: 4, out: { id: MaterialItemId.TinIngot, count: 1 } },
  { key: 'gold_ingot', input: exact(BlockId.GoldOre), seconds: 6, out: { id: MaterialItemId.GoldIngot, count: 1 } },
  { key: 'cooked_meat', input: exact(MaterialItemId.RawMeat), seconds: 4, out: { id: MaterialItemId.CookedMeat, count: 1 } },
  { key: 'cooked_mushroom', input: exact(MaterialItemId.Mushroom), seconds: 3, out: { id: MaterialItemId.CookedMushroom, count: 1 } },
];

interface Cell { x: number; y: number; ingredient: Ingredient }
function normalizeRows(rows: readonly string[]): string[] {
  const width = Math.max(0, ...rows.map((row) => row.length));
  const grid = rows.map((row) => row.padEnd(width, ' ').replace(/\./g, ' ').split(''));
  let left = width, right = -1, top = grid.length, bottom = -1;
  for (let y = 0; y < grid.length; y++) for (let x = 0; x < width; x++) {
    if (grid[y][x] !== ' ') { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
  }
  if (right < left || bottom < top) return [];
  return grid.slice(top, bottom + 1).map((row) => row.slice(left, right + 1).join(''));
}
function idOfIngredient(i: Ingredient): number { return i.count ?? 1; }
function matches(stack: Slot, ingredient: Ingredient): boolean {
  if (!stack || stack.count < idOfIngredient(ingredient)) return false;
  if (ingredient.id !== undefined) return stack.id === ingredient.id;
  if (ingredient.tag !== undefined) return hasItemTag(stack.id, ingredient.tag);
  return false;
}
function cellsFor(recipe: Recipe): Cell[] {
  if (!recipe.shape || !recipe.keyMap) return [];
  const rows = normalizeRows(recipe.shape);
  const cells: Cell[] = [];
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch === ' ') return;
    const ingredient = recipe.keyMap![ch];
    if (ingredient) cells.push({ x, y, ingredient });
  }));
  return cells;
}
function dimensions(recipe: Recipe): [number, number] {
  const rows = normalizeRows(recipe.shape ?? []);
  return [Math.max(0, ...rows.map((r) => r.length)), rows.length];
}
function slotAt(grid: CraftGrid, x: number, y: number): Slot { return grid.slots[y * grid.width + x] ?? null; }
function shapedMatch(grid: CraftGrid, recipe: Recipe): boolean {
  const [rw, rh] = dimensions(recipe);
  if (!rw || !rh || rw > grid.width || rh > grid.height) return false;
  const rows = normalizeRows(recipe.shape ?? []);
  const cells = cellsFor(recipe);
  const mirrors = recipe.mirrored === false ? [false] : [false, true];
  for (let oy = 0; oy <= grid.height - rh; oy++) for (let ox = 0; ox <= grid.width - rw; ox++) for (const mirror of mirrors) {
    let ok = true;
    for (let y = 0; y < grid.height && ok; y++) for (let x = 0; x < grid.width; x++) {
      const rx = x - ox, ry = y - oy;
      if (rx < 0 || ry < 0 || rx >= rw || ry >= rh) { if (slotAt(grid, x, y)) ok = false; continue; }
      const mx = mirror ? rw - 1 - rx : rx;
      const ch = rows[ry]?.[mx] ?? ' ';
      const ingredient = ch === ' ' ? undefined : recipe.keyMap?.[ch];
      const stack = slotAt(grid, x, y);
      if (!ingredient ? !!stack : !matches(stack, ingredient)) { ok = false; break; }
    }
    if (ok && cells.length) return true;
  }
  return false;
}
function shapelessAssignment(grid: CraftGrid, recipe: Recipe): Array<[number, Ingredient]> | null {
  const entries = recipe.shapeless ?? [];
  const occupied: Array<[number, NonNullable<Slot>]> = [];
  grid.slots.forEach((s, i) => { if (s) occupied.push([i, s]); });
  if (!occupied.length || occupied.length !== entries.length) return null;
  const order = entries.map((ingredient, i) => i).sort((a, b) => {
    const aa = entries[a], bb = entries[b];
    return Number(aa.tag !== undefined) - Number(bb.tag !== undefined);
  });
  const used = new Set<number>();
  const result: Array<[number, Ingredient]> = [];
  const visit = (n: number): boolean => {
    if (n === order.length) return true;
    const ingredient = entries[order[n]];
    for (const [index, stack] of occupied) {
      if (used.has(index) || !matches(stack, ingredient)) continue;
      used.add(index); result.push([index, ingredient]);
      if (visit(n + 1)) return true;
      result.pop(); used.delete(index);
    }
    return false;
  };
  return visit(0) ? result : null;
}
function stationAllows(recipe: Recipe, station: CraftStation): boolean {
  return station === 'workbench' || recipe.station === 'hand';
}

/** Accepts a sized grid; legacy single-array callers are interpreted as 3×3 bench. */
export function matchRecipe(grid: CraftGrid): Recipe | null;
export function matchRecipe(slots: readonly Slot[], width?: number, height?: number, station?: CraftStation): Recipe | null;
export function matchRecipe(input: CraftGrid | readonly Slot[], width = 3, height = 3, station: CraftStation = 'workbench'): Recipe | null {
  const legacySlots = Array.isArray(input) ? [...input] : null;
  if (legacySlots && width === 3 && height === 3 && legacySlots.length < 9) legacySlots.push(...new Array(9 - legacySlots.length).fill(null));
  const grid: CraftGrid = legacySlots
    ? { slots: legacySlots, width, height, station }
    : input as CraftGrid;
  if (grid.slots.length !== grid.width * grid.height || grid.width < 1 || grid.height < 1) return null;
  for (const recipe of RECIPES) {
    if (!stationAllows(recipe, grid.station)) continue;
    if (recipe.shape ? shapedMatch(grid, recipe) : shapelessAssignment(grid, recipe) !== null) return recipe;
  }
  return null;
}

export function countCraftable(grid: CraftGrid, recipe: Recipe): number {
  if (!stationAllows(recipe, grid.station)) return 0;
  let n = Infinity;
  if (recipe.shape) {
    const rows = normalizeRows(recipe.shape);
    let offset: { x: number; y: number; mirror: boolean } | null = null;
    const [rw, rh] = dimensions(recipe);
    outer: for (let oy = 0; oy <= grid.height - rh; oy++) for (let ox = 0; ox <= grid.width - rw; ox++) for (const mirror of recipe.mirrored === false ? [false] : [false, true]) {
      const candidate = { x: ox, y: oy, mirror };
      const test = { ...grid, slots: grid.slots };
      let ok = true;
      for (let y = 0; y < grid.height && ok; y++) for (let x = 0; x < grid.width; x++) {
        const rx = x - ox, ry = y - oy;
        const ch = rx < 0 || ry < 0 || rx >= rw || ry >= rh ? ' ' : rows[ry]?.[mirror ? rw - 1 - rx : rx] ?? ' ';
        const ingredient = ch === ' ' ? undefined : recipe.keyMap?.[ch];
        if (ingredient ? !matches(slotAt(test, x, y), ingredient) : !!slotAt(test, x, y)) { ok = false; break; }
      }
      if (ok) { offset = candidate; break outer; }
    }
    if (!offset) return 0;
    for (const cell of cellsFor(recipe)) {
      const x = offset.x + (offset.mirror ? rw - 1 - cell.x : cell.x);
      const stack = slotAt(grid, x, offset.y + cell.y);
      if (!stack) return 0;
      n = Math.min(n, Math.floor(stack.count / idOfIngredient(cell.ingredient)));
    }
  } else {
    const assignment = shapelessAssignment(grid, recipe);
    if (!assignment) return 0;
    for (const [index, ingredient] of assignment) {
      const stack = grid.slots[index];
      if (!stack) return 0;
      n = Math.min(n, Math.floor(stack.count / idOfIngredient(ingredient)));
    }
  }
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

export function consumeRecipe(grid: CraftGrid, recipe: Recipe, times = 1): Slot[] | null {
  if (!Number.isInteger(times) || times < 1 || countCraftable(grid, recipe) < times) return null;
  const next = grid.slots.map((s) => s ? { ...s } : null);
  const consume = (index: number, count: number) => {
    const stack = next[index];
    if (!stack) return false;
    stack.count -= count * times;
    if (stack.count <= 0) next[index] = null;
    return true;
  };
  if (recipe.shape) {
    const rows = normalizeRows(recipe.shape), [rw] = dimensions(recipe);
    let match: { x: number; y: number; mirror: boolean } | null = null;
    outer: for (let oy = 0; oy <= grid.height - rows.length; oy++) for (let ox = 0; ox <= grid.width - rw; ox++) for (const mirror of recipe.mirrored === false ? [false] : [false, true]) {
      const candidateGrid = { ...grid, slots: next };
      const cells = cellsFor(recipe);
      let ok = true;
      for (let y = 0; y < grid.height && ok; y++) for (let x = 0; x < grid.width; x++) {
        const rx = x - ox, ry = y - oy;
        const ch = rx < 0 || ry < 0 || rx >= rw || ry >= rows.length ? ' ' : rows[ry]?.[mirror ? rw - 1 - rx : rx] ?? ' ';
        const ingredient = ch === ' ' ? undefined : recipe.keyMap?.[ch];
        if (ingredient ? !matches(slotAt(candidateGrid, x, y), ingredient) : !!slotAt(candidateGrid, x, y)) { ok = false; break; }
      }
      if (ok && cells.length) { match = { x: ox, y: oy, mirror }; break outer; }
    }
    if (!match) return null;
    for (const cell of cellsFor(recipe)) {
      const x = match.x + (match.mirror ? rw - 1 - cell.x : cell.x);
      if (!consume((match.y + cell.y) * grid.width + x, idOfIngredient(cell.ingredient))) return null;
    }
  } else {
    const assignment = shapelessAssignment(grid, recipe);
    if (!assignment) return null;
    for (const [index, ingredient] of assignment) if (!consume(index, idOfIngredient(ingredient))) return null;
  }
  return next;
}

/** Atomic commit helper shared by UI and tests. No ingredient is consumed unless the full output fits. */
export function craftIntoInventory(inventory: Inventory, grid: CraftGrid, recipe: Recipe, times = 1): { slots: Slot[]; produced: number } | null {
  if (!Number.isInteger(times) || times < 1 || countCraftable(grid, recipe) < times) return null;
  const outputCount = recipe.out.count * times;
  if (!inventory.canFitItem(recipe.out.id, outputCount)) return null;
  const next = consumeRecipe(grid, recipe, times);
  if (!next) return null;
  if (inventory.addItem(recipe.out.id, outputCount) !== 0) return null;
  return { slots: next, produced: outputCount };
}

/** Return crafting-grid items without loss; caller handles any returned overflow. */
export function returnGridItems(inventory: Inventory, slots: readonly Slot[]): Slot[] {
  return slots.map((stack) => {
    if (!stack) return null;
    const remaining = inventory.addItem(stack.id, stack.count, stack.durability);
    return remaining > 0 ? { ...stack, count: remaining } : null;
  });
}

/** Compatibility helper retained for older callers/tests. */
export function consumeGrid(grid: readonly Slot[], times = 1): Slot[] {
  const recipe = matchRecipe(grid);
  if (!recipe) return grid.map((s) => s ? { ...s } : null);
  return consumeRecipe({ slots: grid, width: 3, height: 3, station: 'workbench' }, recipe, times) ?? grid.map((s) => s ? { ...s } : null);
}

/** Compatibility helper retained for older tests. */
export function craftableCount(grid: readonly Slot[], recipe: Recipe): number {
  return countCraftable({ slots: grid, width: 3, height: 3, station: 'workbench' }, recipe);
}

/** Validate registry is stable JSON-compatible data (used by station tests). */
export function serializeRecipeRegistry(): string {
  return JSON.stringify({ recipes: RECIPES, smelting: SMELT_RECIPES });
}

export function findSmeltRecipe(input: Slot): SmeltRecipe | null {
  if (!input) return null;
  return SMELT_RECIPES.find((recipe) => matches(input, recipe.input)) ?? null;
}
