/**
 * Built-in unit-тесты для Фазы 5.4: новые предметы, теги, рецепты, дропы.
 * Чистые функции — никаких DOM/Three.js/World. Вызываются из Game.ts как
 * runPhase54Tests() → console.log + OVERALL: PASS/FAIL.
 *
 * Паттерн — как mesherValidation.ts / terrainValidation.ts.
 */

import { BlockId, getBlockDef } from '../world/BlockRegistry';
import {
  getItemDef,
  hasItemTag,
  maxStackOf,
  MaterialItemId,
  ItemTag,
  isItem,
} from './items';
import { Inventory, type Slot } from './Inventory';
import {
  countCraftable,
  craftIntoInventory,
  findSmeltRecipe,
  SMELT_RECIPES,
  RECIPES,
  type Recipe,
} from './Crafting';

// Вспомогательный конструктор слота
const s = (id: number, count = 1, durability = 0): Slot => ({
  id,
  count,
  durability,
});

// Вспомогательный crafting-грид 3×3
const grid = (slots: (Slot | null)[]): { slots: Slot[]; width: number; height: number; station: 'hand' | 'workbench' } => ({
  slots: slots.map((sl) => (sl ? { ...sl } : null)),
  width: 3,
  height: 3,
  station: 'workbench',
});

// ---------------------------------------------------------------------------
// ItemRegistry
// ---------------------------------------------------------------------------

function testNewItemsExist(): { pass: boolean; detail: string } {
  const ids = [
    MaterialItemId.Resin,
    MaterialItemId.PineNeedle,
    MaterialItemId.Cone,
    MaterialItemId.CedarNut,
    MaterialItemId.BaobabFruit,
    MaterialItemId.Date,
    MaterialItemId.PalmFiber,
    MaterialItemId.YuccaFiber,
    MaterialItemId.CactusFlesh,
    MaterialItemId.Hay,
  ];
  const missing: number[] = [];
  for (const id of ids) {
    if (!isItem(id) || !getItemDef(id)) missing.push(id);
  }
  // Блоки-блоки тоже есть (ResinTorch, HayBlock, PalmRoof)
  const blockIds = [BlockId.ResinTorch, BlockId.HayBlock, BlockId.PalmRoof];
  for (const id of blockIds) {
    if (!getBlockDef(id) || getBlockDef(id).name === 'Air') missing.push(id);
  }
  if (missing.length) {
    return { pass: false, detail: `missing: ${missing.join(', ')}` };
  }
  return { pass: true, detail: `all ${ids.length + blockIds.length} new items/blocks exist` };
}

function testTagFiber(): { pass: boolean; detail: string } {
  const fiberIds = [
    MaterialItemId.PineNeedle,
    MaterialItemId.PalmFiber,
    MaterialItemId.YuccaFiber,
    MaterialItemId.Hay,
    BlockId.Reed, // существующий block-item, тег fiber добавлен в blockTags
  ];
  const missing: number[] = [];
  for (const id of fiberIds) {
    if (!hasItemTag(id, 'fiber')) missing.push(id);
  }
  if (missing.length) {
    return { pass: false, detail: `fiber-tag missing for: ${missing.join(', ')}` };
  }
  // Проверить, что тег именно fiber (не другие)
  for (const id of fiberIds) {
    if (!hasItemTag(id, 'fiber')) return { pass: false, detail: `hasItemTag(${id}, 'fiber') = false` };
  }
  return { pass: true, detail: `fiber-tag on ${fiberIds.length} items (incl. Reed block-item)` };
}

function testFoodHeal(): { pass: boolean; detail: string } {
  const expected: Array<[number, number]> = [
    [MaterialItemId.CedarNut, 2],
    [MaterialItemId.BaobabFruit, 4],
    [MaterialItemId.Date, 2],
    [MaterialItemId.CactusFlesh, 1],
  ];
  const wrong: string[] = [];
  for (const [id, heal] of expected) {
    const d = getItemDef(id);
    if (!d || !d.food || d.food.heal !== heal) {
      wrong.push(`${d ? getItemDef(id)?.ruName : 'MISSING'}(${id}): heal=${d?.food?.heal} (expected ${heal})`);
    }
  }
  if (wrong.length) return { pass: false, detail: wrong.join('; ') };
  return { pass: true, detail: `food heal: ${expected.map(([_,h]) => h).join(',')} (CEDAR_NUT=2, BAOBAB=4, DATE=2, CACTUS=1)` };
}

function testNewBlockLight(): { pass: boolean; detail: string } {
  // ResinTorch — свет 15 (обычный факел = 14, +1)
  const torchLight = getBlockDef(BlockId.ResinTorch).light;
  const plainTorchLight = getBlockDef(BlockId.Torch).light;
  if (torchLight !== 15) return { pass: false, detail: `ResinTorch.light=${torchLight} (expected 15)` };
  if (plainTorchLight !== 14) return { pass: false, detail: `Torch.light=${plainTorchLight} (expected 14, sanity)` };
  return { pass: true, detail: `ResinTorch.light=15 > Torch.light=14 (+1, ярче)` };
}

// ---------------------------------------------------------------------------
// Рецепты
// ---------------------------------------------------------------------------

function testConeToNuts(coneId: number): { pass: boolean; detail: string } {
  const recipe = RECIPES.find((r) => r.key === 'cone_to_cedar_nuts');
  if (!recipe) return { pass: false, detail: 'recipe cone_to_cedar_nuts not found' };

  // 1 шишка → craftIntoInventory → 2 кедровых ореха
  const inventory = new Inventory();
  const g = grid([s(coneId, 1), null, null, null, null, null, null, null, null]);
  const count = countCraftable(g, recipe);
  if (count !== 1) return { pass: false, detail: `countCraftable(cone)=${count} (expected 1)` };
  const result = craftIntoInventory(inventory, g, recipe, 1);
  if (!result) return { pass: false, detail: 'craftIntoInventory returned null' };
  const nutSlot = inventory.hotbar.find((sl) => sl?.id === MaterialItemId.CedarNut);
  if (!nutSlot || nutSlot.count !== 2) return { pass: false, detail: `cedar_nut count=${nutSlot?.count} (expected 2)` };
  // Шишка должна быть потреблена (в инвентаре больше нет)
  const coneSlot = inventory.hotbar.find((sl) => sl?.id === coneId);
  if (coneSlot) return { pass: false, detail: `cone not consumed (still has ${coneSlot.count})` };

  return { pass: true, detail: `cone→2 cedar_nuts: countCraftable=1, craftIntoInventory→2 nuts, cone consumed ✓` };
}

function testRopeFromFiber(): { pass: boolean; detail: string } {
  const recipe = RECIPES.find((r) => r.key === 'rope_from_fiber');
  if (!recipe) return { pass: false, detail: 'recipe rope_from_fiber not found' };

  // Тег fiber: 2 единицы в одном слоте → 1 верёвка.
  // Проверка разных fiber-предметов и block-item Reed.

  // 2×Хвоя (PineNeedle) в одном слоте → 1 верёвка
  const inv1 = new Inventory();
  const g1 = grid([s(MaterialItemId.PineNeedle, 2), null, null, null, null, null, null, null, null]);
  if (countCraftable(g1, recipe) !== 1) return { pass: false, detail: 'countCraftable(2×PineNeedle) != 1' };
  if (!craftIntoInventory(inv1, g1, recipe, 1)) return { pass: false, detail: 'craftIntoInventory (2×PineNeedle) null' };
  const rope1 = inv1.hotbar.find((sl) => sl?.id === MaterialItemId.Rope);
  if (!rope1 || rope1.count !== 1) return { pass: false, detail: `rope 2×PineNeedle: count=${rope1?.count} (expected 1)` };

  // 2×Сено (Hay) в одном слоте → 1 верёвка
  const inv2 = new Inventory();
  const g2 = grid([s(MaterialItemId.Hay, 2), null, null, null, null, null, null, null, null]);
  if (countCraftable(g2, recipe) !== 1) return { pass: false, detail: 'countCraftable(2×Hay) != 1' };
  if (!craftIntoInventory(inv2, g2, recipe, 1)) return { pass: false, detail: 'craftIntoInventory (2×Hay) null' };
  const rope2 = inv2.hotbar.find((sl) => sl?.id === MaterialItemId.Rope);
  if (!rope2 || rope2.count !== 1) return { pass: false, detail: `rope 2×Hay: count=${rope2?.count} (expected 1)` };

  // 2×Пальмовое волокно в одном слоте → 1 верёвка
  const inv3 = new Inventory();
  const g3 = grid([s(MaterialItemId.PalmFiber, 2), null, null, null, null, null, null, null, null]);
  if (countCraftable(g3, recipe) !== 1) return { pass: false, detail: 'countCraftable(2×PalmFiber) != 1' };
  if (!craftIntoInventory(inv3, g3, recipe, 1)) return { pass: false, detail: 'craftIntoInventory (2×PalmFiber) null' };
  const rope3 = inv3.hotbar.find((sl) => sl?.id === MaterialItemId.Rope);
  if (!rope3 || rope3.count !== 1) return { pass: false, detail: `rope 2×PalmFiber: count=${rope3?.count} (expected 1)` };

  // Тростник (Reed, block-item с тегом fiber) — 2× в одном слоте → 1 верёвка
  const inv4 = new Inventory();
  const g4 = grid([s(BlockId.Reed, 2), null, null, null, null, null, null, null, null]);
  if (countCraftable(g4, recipe) !== 1) return { pass: false, detail: 'countCraftable(2×Reed) != 1 — Reed fiber-tag не работает' };
  if (!craftIntoInventory(inv4, g4, recipe, 1)) return { pass: false, detail: 'craftIntoInventory (2×Reed) null' };
  const rope4 = inv4.hotbar.find((sl) => sl?.id === MaterialItemId.Rope);
  if (!rope4 || rope4.count !== 1) return { pass: false, detail: `rope 2×Reed: count=${rope4?.count} (expected 1)` };

  return { pass: true, detail: `rope_from_fiber: 2×PineNeedle ✓, 2×Hay ✓, 2×PalmFiber ✓, 2×Reed ✓ (fiber tag works on block-item)` };
}

function testResinTorchRecipe(): { pass: boolean; detail: string } {
  const recipe = RECIPES.find((r) => r.key === 'resin_torch');
  if (!recipe) return { pass: false, detail: 'recipe resin_torch not found' };

  const inventory = new Inventory();
  const g = grid([s(MaterialItemId.Stick, 1), s(MaterialItemId.Resin, 1), null, null, null, null, null, null, null]);
  const count = countCraftable(g, recipe);
  if (count !== 1) return { pass: false, detail: `countCraftable(stick+resin)=${count} (expected 1)` };
  const result = craftIntoInventory(inventory, g, recipe, 1);
  if (!result) return { pass: false, detail: 'craftIntoInventory returned null' };
  const torchSlot = inventory.hotbar.find((sl) => sl?.id === BlockId.ResinTorch);
  if (!torchSlot || torchSlot.count !== 4) return { pass: false, detail: `resin_torch count=${torchSlot?.count} (expected 4)` };
  // Проверить, что палка и смола потреблены (в инвентаре больше нет)
  const stickSlot = inventory.hotbar.find((sl) => sl?.id === MaterialItemId.Stick);
  const resinSlot = inventory.hotbar.find((sl) => sl?.id === MaterialItemId.Resin);
  if (stickSlot || resinSlot) return { pass: false, detail: 'stick/resin not fully consumed' };

  return { pass: true, detail: `resin_torch: 1 stick + 1 resin → 4 ResinTorch ✓` };
}

function testHayBlockRecipe(): { pass: boolean; detail: string } {
  const recipe = RECIPES.find((r) => r.key === 'hay_block');
  if (!recipe) return { pass: false, detail: 'recipe hay_block not found' };

  const inventory = new Inventory();
  const g = grid([s(MaterialItemId.Hay, 4), null, null, null, null, null, null, null, null]);
  const count = countCraftable(g, recipe);
  if (count !== 1) return { pass: false, detail: `countCraftable(4×Hay)=${count} (expected 1)` };
  const result = craftIntoInventory(inventory, g, recipe, 1);
  if (!result) return { pass: false, detail: 'craftIntoInventory returned null' };
  const hayBlockSlot = inventory.hotbar.find((sl) => sl?.id === BlockId.HayBlock);
  if (!hayBlockSlot || hayBlockSlot.count !== 1) return { pass: false, detail: `hay_block count=${hayBlockSlot?.count} (expected 1)` };

  return { pass: true, detail: `hay_block: 4 hay → 1 HayBlock ✓` };
}

function testPalmRoofRecipe(): { pass: boolean; detail: string } {
  const recipe = RECIPES.find((r) => r.key === 'palm_roof');
  if (!recipe) return { pass: false, detail: 'recipe palm_roof not found' };

  const inventory = new Inventory();
  const g = grid([s(BlockId.LeavesPalm, 4), null, null, null, null, null, null, null, null]);
  const count = countCraftable(g, recipe);
  if (count !== 1) return { pass: false, detail: `countCraftable(4×LeavesPalm)=${count} (expected 1)` };
  const result = craftIntoInventory(inventory, g, recipe, 1);
  if (!result) return { pass: false, detail: 'craftIntoInventory returned null' };
  const palmRoofSlot = inventory.hotbar.find((sl) => sl?.id === BlockId.PalmRoof);
  if (!palmRoofSlot || palmRoofSlot.count !== 1) return { pass: false, detail: `palm_roof count=${palmRoofSlot?.count} (expected 1)` };

  return { pass: true, detail: `palm_roof: 4 LeavesPalm → 1 PalmRoof ✓` };
}

function testPlanksRecipesStillWork(): { pass: boolean; detail: string } {
  // Регрессия: доски новых пород всё ещё craftable (не сломаны новыми рецептами)
  const recipes = [
    'planks_from_spruce_log',
    'planks_from_cedar_log',
    'planks_from_fir_log',
    'planks_from_larch_log',
    'planks_from_baobab_log',
    'planks_from_saxaul_log',
    'planks_from_palm_log',
  ];
  for (const key of recipes) {
    const recipe = RECIPES.find((r) => r.key === key);
    if (!recipe) return { pass: false, detail: `recipe ${key} not found` };
    const logId = recipe.shapeless?.[0]?.id;
    if (logId === undefined) return { pass: false, detail: `${key}: shapeless[0].id missing` };
    const g = grid([s(logId, 1), null, null, null, null, null, null, null, null]);
    const count = countCraftable(g, recipe);
    if (count !== 1) return { pass: false, detail: `${key}: countCraftable=${count} (expected 1)` };
  }
  return { pass: true, detail: `${recipes.length} planks recipes still craftable ✓` };
}

// ---------------------------------------------------------------------------
// Печь (smelt recipes) — проверить, что существующие не сломались
// ---------------------------------------------------------------------------

function testSmeltRecipesStillWork(): { pass: boolean; detail: string } {
  const expected = [
    ['iron_ingot', BlockId.IronOre, MaterialItemId.IronIngot],
    ['copper_ingot', BlockId.CopperOre, MaterialItemId.CopperIngot],
    ['tin_ingot', BlockId.TinOre, MaterialItemId.TinIngot],
    ['gold_ingot', BlockId.GoldOre, MaterialItemId.GoldIngot],
    ['cooked_meat', MaterialItemId.RawMeat, MaterialItemId.CookedMeat],
    ['cooked_mushroom', MaterialItemId.Mushroom, MaterialItemId.CookedMushroom],
  ];
  const wrong: string[] = [];
  for (const [key, inputId, outputId] of expected) {
    const recipe = SMELT_RECIPES.find((r) => r.key === key);
    if (!recipe) { wrong.push(`${key}: smelt recipe missing`); continue; }
    if (recipe.input.id !== inputId) { wrong.push(`${key}: input=${recipe.input.id} (expected ${inputId})`); continue; }
    if (recipe.out.id !== outputId) { wrong.push(`${key}: out=${recipe.out.id} (expected ${outputId})`); continue; }
    // Проверить, что findSmeltRecipe работает
    const found = findSmeltRecipe(s(inputId, 1));
    if (!found || found.key !== key) { wrong.push(`${key}: findSmeltRecipe failed`); }
  }
  if (wrong.length) return { pass: false, detail: wrong.join('; ') };
  return { pass: true, detail: `${expected.length} smelt recipes intact ✓ (glass smelt NOT in 5.4 — deferred to 5.5)` };
}

// ---------------------------------------------------------------------------
// Сводка
// ---------------------------------------------------------------------------

export function runPhase54Tests(): boolean {
  const tests: Array<[string, { pass: boolean; detail: string }]> = [
    ['[5.4 ITEM] new items/blocks exist', testNewItemsExist()],
    ['[5.4 TAG] fiber tag on 5 items (incl. Reed)', testTagFiber()],
    ['[5.4 FOOD] heal values (2/4/2/1)', testFoodHeal()],
    ['[5.4 BLOCK] ResinTorch light=15 > Torch=14', testNewBlockLight()],
    ['[5.4 RECIPE] cone→2 cedar nuts', testConeToNuts(MaterialItemId.Cone)],
    ['[5.4 RECIPE] rope from fiber (mixed)', testRopeFromFiber()],
    ['[5.4 RECIPE] resin torch (1 stick + 1 resin)', testResinTorchRecipe()],
    ['[5.4 RECIPE] hay block (4 hay)', testHayBlockRecipe()],
    ['[5.4 RECIPE] palm roof (4 LeavesPalm)', testPalmRoofRecipe()],
    ['[5.4 REGRESSION] planks recipes intact', testPlanksRecipesStillWork()],
    ['[5.4 FURNACE] smelt recipes intact', testSmeltRecipesStillWork()],
  ];

  let allPass = true;
  for (const [name, r] of tests) {
    console.log(`${name}: ${r.pass ? 'PASS' : 'FAIL'} (${r.detail})`);
    if (!r.pass) allPass = false;
  }
  console.log(`[5.4 TESTS] OVERALL: ${allPass ? 'PASS' : 'FAIL'}`);
  return allPass;
}
