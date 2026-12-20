import { BlockId } from '../world/BlockRegistry';
import { burnSeconds, type FurnaceState } from './Furnace';
import { Inventory, MAX_STACK, type InventorySnapshot, type ItemStack, type Slot } from './Inventory';
import { getItemDef, hasItemTag, isEquipment, maxStackOf, type ItemTag } from './items';
import {
  RECIPES,
  SMELT_RECIPES,
  countCraftable,
  matchRecipe,
  type CraftGrid,
  type CraftStation,
  type Ingredient,
  type Recipe,
  type SmeltRecipe,
} from './Crafting';

export type RecipeBookStation = CraftStation | 'furnace';
export type RecipeCategory = 'all' | 'materials' | 'blocks' | 'functional' | 'decor' | 'tools' | 'weapons' | 'armor' | 'food' | 'furnace';

export interface CraftBookEntry {
  kind: 'craft';
  key: string;
  station: CraftStation;
  out: Recipe['out'];
  variants: readonly Recipe[];
}

export interface SmeltBookEntry {
  kind: 'smelt';
  key: string;
  station: 'furnace';
  out: SmeltRecipe['out'];
  variants: readonly SmeltRecipe[];
}

export type RecipeBookEntry = CraftBookEntry | SmeltBookEntry;

export interface CraftAutofillPlan {
  recipe: Recipe;
  snapshot: InventorySnapshot;
  craftCount: number;
  grid: CraftGrid;
}

export interface CraftAutofillAssessment {
  plan: CraftAutofillPlan | null;
  reason: 'ready' | 'station' | 'ingredients' | 'return-space' | 'output-space' | 'grid';
}

export interface FurnaceAutofillPlan {
  recipe: SmeltRecipe;
  snapshot: InventorySnapshot;
  state: FurnaceState;
  inputMoved: number;
  fuelMoved: number;
}

export interface FurnaceAutofillAssessment {
  plan: FurnaceAutofillPlan | null;
  reason: 'ready' | 'ingredients' | 'input-blocked' | 'output-space';
}

interface RequirementCell {
  index: number;
  ingredient: Ingredient;
}
interface SourcePool {
  id: number;
  count: number;
  durability: number;
  origin: 'craft' | 'hotbar' | 'main';
  index: number;
}
interface Assignment {
  index: number;
  stack: ItemStack;
}

const TAG_LABEL: Partial<Record<ItemTag, string>> = {
  planks: 'доски',
  logs: 'брёвна и кора',
  stone_material: 'камень',
  fuel: 'топливо',
  ore: 'руда',
  berries: 'ягоды',
  food: 'еда',
  leather: 'кожа',
  iron_ingot: 'железный слиток',
  wood_tool: 'деревянный инструмент',
  stone_tool: 'каменный инструмент',
  bronze_tool: 'бронзовый инструмент',
  iron_tool: 'железный инструмент',
  fiber: 'волокно',
};

function matchesIngredient(id: number, ingredient: Ingredient): boolean {
  if (ingredient.id !== undefined) return id === ingredient.id;
  return ingredient.tag !== undefined && hasItemTag(id, ingredient.tag);
}

function ingredientCount(ingredient: Ingredient): number {
  return Math.max(1, Math.floor(ingredient.count ?? 1));
}

function ingredientLabel(ingredient: Ingredient): string {
  if (ingredient.id !== undefined) return getItemDef(ingredient.id)?.ruName ?? `Предмет ${ingredient.id}`;
  if (ingredient.tag) return TAG_LABEL[ingredient.tag] ?? ingredient.tag;
  return 'предмет';
}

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

function recipeRequirements(recipe: Recipe, width: number, height: number): RequirementCell[] | null {
  if (recipe.shapeless) {
    if (recipe.shapeless.length > width * height) return null;
    return recipe.shapeless.map((ingredient, index) => ({ index, ingredient }));
  }
  if (!recipe.shape || !recipe.keyMap) return null;
  const rows = normalizeRows(recipe.shape);
  const recipeWidth = Math.max(0, ...rows.map((row) => row.length));
  const recipeHeight = rows.length;
  if (!recipeWidth || !recipeHeight || recipeWidth > width || recipeHeight > height) return null;
  const offsetX = Math.floor((width - recipeWidth) / 2);
  const offsetY = Math.floor((height - recipeHeight) / 2);
  const result: RequirementCell[] = [];
  rows.forEach((row, y) => [...row].forEach((character, x) => {
    if (character === ' ') return;
    const ingredient = recipe.keyMap?.[character];
    if (ingredient) result.push({ index: (offsetY + y) * width + offsetX + x, ingredient });
  }));
  return result.length ? result : null;
}

function sourcePools(inventory: Inventory, activeGridIndices: readonly number[]): SourcePool[] {
  const pools: SourcePool[] = [];
  // Reuse items already in the active crafting grid before drawing from storage.
  for (const index of activeGridIndices) {
    const stack = inventory.craft[index];
    if (stack) pools.push({ ...stack, origin: 'craft', index });
  }
  for (const [origin, slots] of [['hotbar', inventory.hotbar], ['main', inventory.main]] as const) {
    slots.forEach((stack, index) => {
      if (stack) pools.push({ ...stack, origin, index });
    });
  }
  return pools;
}

function allocateRequirements(
  requirements: readonly RequirementCell[],
  pools: readonly SourcePool[],
  times: number,
): { pools: SourcePool[]; assignments: Assignment[] } | null {
  const remaining = pools.map((pool) => ({ ...pool }));
  const assignments: Assignment[] = [];
  // Exact ingredients first, so a flexible tag cannot consume a reserved exact item.
  const ordered = [...requirements].sort((a, b) => Number(a.ingredient.tag !== undefined) - Number(b.ingredient.tag !== undefined));
  for (const requirement of ordered) {
    const amount = ingredientCount(requirement.ingredient) * times;
    if (!Number.isInteger(amount) || amount < 1) return null;
    const ids = [...new Set(remaining.filter((pool) => pool.count > 0 && matchesIngredient(pool.id, requirement.ingredient)).map((pool) => pool.id))]
      .filter((id) => !isEquipment(id) || amount === 1)
      .filter((id) => amount <= maxStackOf(id));
    let chosenId: number | undefined;
    for (const id of ids) {
      const available = remaining.reduce((sum, pool) => sum + (pool.id === id ? pool.count : 0), 0);
      if (available >= amount) { chosenId = id; break; }
    }
    if (chosenId === undefined) return null;
    let needed = amount;
    let durability = 0;
    for (const pool of remaining) {
      if (pool.id !== chosenId || pool.count <= 0 || needed <= 0) continue;
      const take = Math.min(pool.count, needed);
      if (durability === 0) durability = pool.durability;
      pool.count -= take;
      needed -= take;
    }
    if (needed > 0) return null;
    assignments.push({ index: requirement.index, stack: { id: chosenId, count: amount, durability } });
  }
  return { pools: remaining, assignments };
}

function cloneInventory(source: Inventory): Inventory {
  const result = new Inventory();
  result.restore(source.snapshot());
  return result;
}

function buildCraftPlan(
  inventory: Inventory,
  recipe: Recipe,
  width: number,
  height: number,
  station: CraftStation,
  gridIndices: readonly number[],
  times: number,
  requirements: readonly RequirementCell[],
  pools: readonly SourcePool[],
): { snapshot: InventorySnapshot; grid: CraftGrid; returnOverflow: boolean; outputFits: boolean } | null {
  const allocation = allocateRequirements(requirements, pools, times);
  if (!allocation) return null;
  const candidate = cloneInventory(inventory);
  for (const index of gridIndices) candidate.craft[index] = null;

  // Apply storage withdrawals after a complete allocation has been verified.
  for (const pool of allocation.pools) {
    const original = pools.find((item) => item.origin === pool.origin && item.index === pool.index && item.id === pool.id);
    if (!original || pool.origin === 'craft') continue;
    const source = pool.origin === 'hotbar' ? candidate.hotbar : candidate.main;
    const slot = source[pool.index];
    if (!slot || slot.id !== pool.id) return null;
    slot.count = pool.count;
    if (slot.count <= 0) source[pool.index] = null;
  }

  for (const pool of allocation.pools) {
    if (pool.origin !== 'craft' || pool.count <= 0) continue;
    if (candidate.addItem(pool.id, pool.count, pool.durability) !== 0) {
      return { snapshot: candidate.snapshot(), grid: { width, height, slots: [], station }, returnOverflow: true, outputFits: false };
    }
  }

  const slots: Slot[] = new Array(width * height).fill(null);
  for (const assignment of allocation.assignments) slots[assignment.index] = { ...assignment.stack };
  const grid: CraftGrid = { width, height, slots, station };
  const matched = matchRecipe(grid);
  if (!matched || matched.key !== recipe.key || countCraftable(grid, recipe) < times) return null;
  gridIndices.forEach((target, index) => { candidate.craft[target] = slots[index] ? { ...slots[index]! } : null; });
  const outputFits = candidate.canFitItem(recipe.out.id, recipe.out.count * times);
  return { snapshot: candidate.snapshot(), grid, returnOverflow: false, outputFits };
}

export function planCraftAutofill(
  inventory: Inventory,
  recipe: Recipe,
  options: { width: number; height: number; station: CraftStation; gridIndices: readonly number[] },
): CraftAutofillAssessment {
  const { width, height, station, gridIndices } = options;
  if (recipe.station === 'workbench' && station !== 'workbench') return { plan: null, reason: 'station' };
  if (width * height !== gridIndices.length || width < 1 || height < 1) return { plan: null, reason: 'grid' };
  const requirements = recipeRequirements(recipe, width, height);
  if (!requirements) return { plan: null, reason: 'grid' };
  const pools = sourcePools(inventory, gridIndices);
  let inputMax = 0;
  for (let times = 1; times <= MAX_STACK; times++) {
    if (!allocateRequirements(requirements, pools, times)) break;
    inputMax = times;
  }
  if (!inputMax) return { plan: null, reason: 'ingredients' };

  let sawReturnOverflow = false;
  let sawOutputSpace = false;
  for (let times = inputMax; times >= 1; times--) {
    const built = buildCraftPlan(inventory, recipe, width, height, station, gridIndices, times, requirements, pools);
    if (!built) continue;
    if (built.returnOverflow) { sawReturnOverflow = true; continue; }
    if (!built.outputFits) { sawOutputSpace = true; continue; }
    return {
      plan: { recipe, snapshot: built.snapshot, craftCount: times, grid: built.grid },
      reason: 'ready',
    };
  }
  return { plan: null, reason: sawOutputSpace ? 'output-space' : sawReturnOverflow ? 'return-space' : 'output-space' };
}

function inputMatches(stack: Slot, ingredient: Ingredient): boolean {
  if (!stack || stack.count < ingredientCount(ingredient)) return false;
  return matchesIngredient(stack.id, ingredient);
}

function takeFromInventory(inventory: Inventory, id: number, count: number): number {
  let remaining = count;
  for (const slots of [inventory.hotbar, inventory.main]) {
    for (let index = 0; index < slots.length && remaining > 0; index++) {
      const stack = slots[index];
      if (!stack || stack.id !== id) continue;
      const take = Math.min(stack.count, remaining);
      stack.count -= take;
      remaining -= take;
      if (stack.count <= 0) slots[index] = null;
    }
  }
  return count - remaining;
}

function countInInventory(inventory: Inventory, id: number): number {
  return inventory.hotbar.concat(inventory.main).reduce((sum, stack) => sum + (stack?.id === id ? stack.count : 0), 0);
}

function outputHasRoom(state: FurnaceState, recipe: SmeltRecipe): boolean {
  if (!state.output) return true;
  if (state.output.id !== recipe.out.id) return false;
  return state.output.count + recipe.out.count <= maxStackOf(recipe.out.id);
}

export function planFurnaceAutofill(
  inventory: Inventory,
  furnace: FurnaceState,
  recipe: SmeltRecipe,
): FurnaceAutofillAssessment {
  if (!outputHasRoom(furnace, recipe)) return { plan: null, reason: 'output-space' };
  if (furnace.input && !inputMatches(furnace.input, recipe.input)) return { plan: null, reason: 'input-blocked' };

  const candidateInventory = cloneInventory(inventory);
  const state: FurnaceState = {
    input: furnace.input ? { ...furnace.input } : null,
    fuel: furnace.fuel ? { ...furnace.fuel } : null,
    output: furnace.output ? { ...furnace.output } : null,
    progress: furnace.progress,
    burnTime: furnace.burnTime,
    burnDuration: furnace.burnDuration,
  };
  let inputMoved = 0;
  if (!state.input) {
    const ids = [...new Set(candidateInventory.hotbar.concat(candidateInventory.main)
      .filter((stack): stack is ItemStack => !!stack && matchesIngredient(stack.id, recipe.input))
      .map((stack) => stack.id))];
    const inputId = ids.find((id) => countInInventory(candidateInventory, id) > 0);
    if (inputId === undefined) return { plan: null, reason: 'ingredients' };
    const amount = Math.min(maxStackOf(inputId), countInInventory(candidateInventory, inputId));
    inputMoved = takeFromInventory(candidateInventory, inputId, amount);
    state.input = { id: inputId, count: inputMoved, durability: 0 };
  } else {
    const space = Math.max(0, maxStackOf(state.input.id) - state.input.count);
    inputMoved = takeFromInventory(candidateInventory, state.input.id, Math.min(space, countInInventory(candidateInventory, state.input.id)));
    state.input.count += inputMoved;
  }

  let fuelMoved = 0;
  if (!state.fuel) {
    const fuelIds = [...new Set(candidateInventory.hotbar.concat(candidateInventory.main)
      .filter((stack): stack is ItemStack => !!stack && burnSeconds(stack.id) > 0)
      .map((stack) => stack.id))]
      .sort((a, b) => burnSeconds(b) - burnSeconds(a) || a - b);
    const fuelId = fuelIds[0];
    if (fuelId !== undefined) {
      fuelMoved = takeFromInventory(candidateInventory, fuelId, Math.min(MAX_STACK, countInInventory(candidateInventory, fuelId)));
      if (fuelMoved > 0) state.fuel = { id: fuelId, count: fuelMoved, durability: 0 };
    }
  } else if (burnSeconds(state.fuel.id) > 0) {
    const space = Math.max(0, MAX_STACK - state.fuel.count);
    fuelMoved = takeFromInventory(candidateInventory, state.fuel.id, Math.min(space, countInInventory(candidateInventory, state.fuel.id)));
    state.fuel.count += fuelMoved;
  }

  return {
    plan: { recipe, snapshot: candidateInventory.snapshot(), state, inputMoved, fuelMoved },
    reason: 'ready',
  };
}

export function groupRecipeBookEntries(): RecipeBookEntry[] {
  const groups = new Map<string, CraftBookEntry>();
  for (const recipe of RECIPES) {
    const key = `craft:${recipe.station}:${recipe.out.id}`;
    const existing = groups.get(key);
    if (existing) existing.variants = [...existing.variants, recipe];
    else groups.set(key, { kind: 'craft', key, station: recipe.station, out: recipe.out, variants: [recipe] });
  }
  const craftEntries = [...groups.values()];
  const smeltEntries: SmeltBookEntry[] = SMELT_RECIPES.map((recipe) => ({
    kind: 'smelt',
    key: `smelt:${recipe.key}`,
    station: 'furnace',
    out: recipe.out,
    variants: [recipe],
  }));
  return [...craftEntries, ...smeltEntries].sort((a, b) => {
    const aName = getItemDef(a.out.id)?.ruName ?? '';
    const bName = getItemDef(b.out.id)?.ruName ?? '';
    return aName.localeCompare(bName, 'ru') || a.station.localeCompare(b.station);
  });
}

export function recipeCategory(entry: RecipeBookEntry): Exclude<RecipeCategory, 'all'> {
  if (entry.kind === 'smelt') return 'furnace';
  const item = getItemDef(entry.out.id);
  if (item?.food) return 'food';
  if (item?.armor) return 'armor';
  if (item?.weapon) return 'weapons';
  if (item?.tool) return 'tools';
  if ([BlockId.HayBlock, BlockId.PalmRoof, BlockId.SakuraScreen, BlockId.PrismDecor,
    BlockId.SakuraFloor, BlockId.PrismTile, BlockId.TeaCrate, BlockId.PineCrate,
    BlockId.PalmMat, BlockId.BaobabTotem, BlockId.ClayPot].includes(entry.out.id as never)) return 'decor';
  if ([BlockId.Workbench, BlockId.Furnace, BlockId.Torch, BlockId.ResinTorch, BlockId.TNT,
    BlockId.SakuraLantern, BlockId.PrismLamp].includes(entry.out.id as never)) return 'functional';
  if (item?.blockId !== undefined) return 'blocks';
  return 'materials';
}

export function recipeIngredients(entry: RecipeBookEntry): string[] {
  const variants = entry.variants.map((recipe) => {
    if (entry.kind === 'smelt') {
      const smelt = recipe as SmeltRecipe;
      return [`${ingredientCount(smelt.input)}× ${ingredientLabel(smelt.input)}`];
    }
    const craft = recipe as Recipe;
    const ingredients = craft.shapeless
      ? [...craft.shapeless]
      : (() => {
          const rows = normalizeRows(craft.shape ?? []);
          const result: Ingredient[] = [];
          for (const row of rows) for (const character of row) {
            if (character !== ' ') {
              const ingredient = craft.keyMap?.[character];
              if (ingredient) result.push(ingredient);
            }
          }
          return result;
        })();
    const grouped = new Map<string, { ingredient: Ingredient; count: number }>();
    for (const ingredient of ingredients) {
      const key = ingredient.id !== undefined ? `id:${ingredient.id}` : `tag:${ingredient.tag ?? ''}`;
      const current = grouped.get(key);
      if (current) current.count += ingredientCount(ingredient);
      else grouped.set(key, { ingredient, count: ingredientCount(ingredient) });
    }
    return [...grouped.values()].map(({ ingredient, count }) => `${count}× ${ingredientLabel(ingredient)}`);
  });
  const unique = [...new Set(variants.flat())];
  return unique.length ? unique : ['Рецепт без ингредиентов'];
}

export function recipeSearchText(entry: RecipeBookEntry): string {
  const outputName = getItemDef(entry.out.id)?.ruName ?? '';
  const keys = entry.variants.map((variant) => variant.key).join(' ');
  return `${outputName} ${keys} ${recipeIngredients(entry).join(' ')}`.toLocaleLowerCase('ru');
}

export function recipeStationLabel(station: RecipeBookStation): string {
  if (station === 'hand') return 'Инвентарь · 2×2';
  if (station === 'workbench') return 'Верстак · 3×3';
  return 'Печь · плавка';
}

export function recipeLocationAvailable(entry: RecipeBookEntry, current: RecipeBookStation): boolean {
  if (entry.kind === 'smelt') return current === 'furnace';
  return current === 'workbench' || (current === 'hand' && entry.station === 'hand');
}

export function isRecipeIngredientMatch(entry: RecipeBookEntry, query: string): boolean {
  const normalized = query.trim().toLocaleLowerCase('ru');
  if (!normalized) return true;
  return recipeIngredients(entry).some((ingredient) => ingredient.toLocaleLowerCase('ru').includes(normalized));
}

export function recipeSearchMatches(entry: RecipeBookEntry, query: string): boolean {
  const normalized = query.trim().toLocaleLowerCase('ru');
  return !normalized || recipeSearchText(entry).includes(normalized);
}

export function recipeCategoryLabel(category: RecipeCategory): string {
  const labels: Record<RecipeCategory, string> = {
    all: 'Все', materials: 'Материалы', blocks: 'Блоки', functional: 'Функц.', decor: 'Декор',
    tools: 'Инструменты', weapons: 'Оружие', armor: 'Броня', food: 'Еда', furnace: 'Печь',
  };
  return labels[category];
}

export function ingredientAvailability(
  inventory: Inventory,
  entry: RecipeBookEntry,
  station: RecipeBookStation,
  gridOptions: { width: number; height: number; gridIndices: readonly number[] },
  furnace?: FurnaceState | null,
): { craftCount: number; reason: string; craftPlan?: CraftAutofillPlan; furnacePlan?: FurnaceAutofillPlan } {
  if (!recipeLocationAvailable(entry, station)) {
    return { craftCount: 0, reason: `Нужно: ${recipeStationLabel(entry.station)}` };
  }
  if (entry.kind === 'craft') {
    const assessments = entry.variants.map((recipe) => planCraftAutofill(inventory, recipe, {
      width: gridOptions.width,
      height: gridOptions.height,
      station: station === 'workbench' ? 'workbench' : 'hand',
      gridIndices: gridOptions.gridIndices,
    }));
    const ready = assessments.find((assessment) => assessment.plan);
    if (ready?.plan) return { craftCount: ready.plan.craftCount, reason: 'Можно выложить', craftPlan: ready.plan };
    const reason = assessments.some((assessment) => assessment.reason === 'output-space') ? 'Освободите место для результата'
      : assessments.some((assessment) => assessment.reason === 'return-space') ? 'Освободите место для возврата ингредиентов'
        : assessments.every((assessment) => assessment.reason === 'grid') ? 'Не помещается в эту сетку'
          : 'Не хватает ингредиентов';
    return { craftCount: 0, reason };
  }
  if (!furnace) return { craftCount: 0, reason: 'Печь не выбрана' };
  const assessment = planFurnaceAutofill(inventory, furnace, entry.variants[0] as SmeltRecipe);
  if (!assessment.plan) {
    const reason = assessment.reason === 'output-space' ? 'Освободите выход печи'
      : assessment.reason === 'input-blocked' ? 'Сначала освободите вход печи'
        : 'Нет сырья';
    return { craftCount: 0, reason };
  }
  const inputCount = assessment.plan.state.input?.count ?? 0;
  const fuelLabel = assessment.plan.state.fuel ? ' · топливо есть' : ' · нужно топливо';
  return { craftCount: Math.min(inputCount, MAX_STACK), reason: `${inputCount} сырья${fuelLabel}`, furnacePlan: assessment.plan };
}

export function categoryEntries(entries: readonly RecipeBookEntry[], category: RecipeCategory): RecipeBookEntry[] {
  return category === 'all' ? [...entries] : entries.filter((entry) => recipeCategory(entry) === category);
}

export function ingredientTagLabel(tag: ItemTag): string {
  return TAG_LABEL[tag] ?? tag;
}
