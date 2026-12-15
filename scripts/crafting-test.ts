import assert from 'node:assert/strict';
import { BlockId } from '../src/world/BlockRegistry';
import { Inventory, type Slot } from '../src/game/Inventory';
import {
  RECIPES, craftIntoInventory, countCraftable, matchRecipe, returnGridItems,
  serializeRecipeRegistry, type CraftGrid,
} from '../src/game/Crafting';
import { MaterialItemId, ToolItemId } from '../src/game/items';

let passed = 0;
const ok = (name: string, value: unknown) => { assert.ok(value, name); passed++; };
const eq = (name: string, actual: unknown, expected: unknown) => { assert.deepEqual(actual, expected, name); passed++; };
const stack = (id: number, count = 1): Slot => ({ id, count, durability: 0 });
const shaped = (rows: (number | null)[][], station: 'hand' | 'workbench' = 'workbench'): CraftGrid => ({
  width: rows[0].length, height: rows.length, slots: rows.flat().map((id) => id === null ? null : stack(id)), station,
});

// Stable, deterministic, serializable registry.
const serialized = serializeRecipeRegistry();
eq('registry JSON stable on repeat', serializeRecipeRegistry(), serialized);
const parsed = JSON.parse(serialized) as { recipes: Array<{ key: string }>; smelting: Array<{ key: string }> };
ok('registry JSON round-trips as data', parsed.recipes.length === RECIPES.length && parsed.smelting.length > 0);
eq('recipe keys unique', new Set(RECIPES.map((r) => r.key)).size, RECIPES.length);

// Hand inventory is truly 2×2: 3-high pickaxe does not match, small hand recipes do.
const pick2 = shaped([[BlockId.Planks, BlockId.Planks], [MaterialItemId.Stick, null]], 'hand');
eq('3×3 pickaxe cannot match 2×2 hand grid', matchRecipe(pick2), null);
const log2: CraftGrid = { width: 2, height: 2, slots: [stack(BlockId.Log), null, null, null], station: 'hand' };
eq('2×2 hand shapeless log recipe', matchRecipe(log2)?.key, 'planks_from_log');

// Wooden/stone/iron pickaxe preview must equal the committed output.
const pickaxeFixtures = [
  { key: 'wood_pickaxe', material: BlockId.Planks, result: ToolItemId.WoodPickaxe },
  { key: 'stone_pickaxe', material: BlockId.Cobble, result: ToolItemId.StonePickaxe },
  { key: 'iron_pickaxe', material: MaterialItemId.IronIngot, result: ToolItemId.IronPickaxe },
];
for (const fixture of pickaxeFixtures) {
  const grid = shaped([[fixture.material, fixture.material, fixture.material], [null, MaterialItemId.Stick, null], [null, MaterialItemId.Stick, null]]);
  const preview = matchRecipe(grid);
  eq(`${fixture.key}: preview recipe`, preview?.key, fixture.key);
  eq(`${fixture.key}: preview stack`, preview?.out, { id: fixture.result, count: 1 });
  const inventory = new Inventory();
  const commit = preview && craftIntoInventory(inventory, grid, preview, 1);
  ok(`${fixture.key}: commit succeeds`, !!commit);
  eq(`${fixture.key}: committed result equals preview`, inventory.countOwned(fixture.result), preview!.out.count);
  eq(`${fixture.key}: all five ingredients consumed once`, commit!.slots.filter(Boolean).length, 0);
}

// Ingredient tags, offsets, mirroring, and exact match behavior.
const taggedWood = shaped([[BlockId.Planks, BlockId.Planks, BlockId.Planks], [null, MaterialItemId.Stick, null], [null, MaterialItemId.Stick, null]]);
eq('wood tool recipe resolves the `planks` tag', matchRecipe(taggedWood)?.key, 'wood_pickaxe');
const offsetGrid: CraftGrid = { width: 3, height: 3, station: 'workbench', slots: [null, null, null, null, BlockId.Planks, null, null, BlockId.Planks, null].map((v) => typeof v === 'number' ? stack(v) : null) };
eq('shaped recipe can be offset', matchRecipe(offsetGrid)?.key, 'sticks_from_planks');
const axeMirrored = shaped([[BlockId.Planks, BlockId.Planks, null], [MaterialItemId.Stick, BlockId.Planks, null], [MaterialItemId.Stick, null, null]]);
eq('asymmetric shaped recipe mirrors horizontally', matchRecipe(axeMirrored)?.key, 'wood_axe');
const cluttered = { ...offsetGrid, slots: [...offsetGrid.slots, stack(BlockId.Stone)] };
eq('grid shape mismatch rejects extra cell', matchRecipe(cluttered), null);

// Shapeless input is order-independent and consumes one per cell.
const shapelessLog = { width: 2, height: 2, station: 'hand' as const, slots: [stack(BlockId.Log, 3), null, null, null] };
const shapelessRecipe = matchRecipe(shapelessLog)!;
eq('shapeless has 3 craft repetitions', countCraftable(shapelessLog, shapelessRecipe), 3);
const outputInv = new Inventory();
const shifted = craftIntoInventory(outputInv, shapelessLog, shapelessRecipe, 3);
ok('shift-craft 3 repetitions succeeds', !!shifted);
eq('shift-craft makes 12 planks', outputInv.countOwned(BlockId.Planks), 12);
eq('shift-craft consumes three logs', shifted!.slots[0], null);

// One-click consumes exactly one of each occupied cell.
const sticksGrid: CraftGrid = { width: 2, height: 2, station: 'hand', slots: [stack(BlockId.Planks, 3), null, stack(BlockId.Planks, 2), null] };
const stickRecipe = matchRecipe(sticksGrid)!;
eq('two plank cells craft sticks', stickRecipe.key, 'sticks_from_planks');
const one = craftIntoInventory(new Inventory(), sticksGrid, stickRecipe, 1)!;
eq('one craft consumes one from each cell', one.slots.map((s) => s?.count ?? 0), [2, 0, 1, 0]);

// Transaction is atomic when output cannot fit.
const full = new Inventory();
for (const s of full.hotbar) void s;
for (let i = 0; i < full.hotbar.length; i++) full.hotbar[i] = { id: BlockId.Stone, count: 64, durability: 0 };
for (let i = 0; i < full.main.length; i++) full.main[i] = { id: BlockId.Stone, count: 64, durability: 0 };
const noFitGrid = shaped([[BlockId.Planks, BlockId.Planks, BlockId.Planks], [null, MaterialItemId.Stick, null], [null, MaterialItemId.Stick, null]]);
const noFitRecipe = matchRecipe(noFitGrid)!;
eq('no output capacity means no commit', craftIntoInventory(full, noFitGrid, noFitRecipe, 1), null);
eq('failed commit leaves ingredients intact', noFitGrid.slots.filter(Boolean).length, 5);

// Closing returns stacks to inventory and reports leftovers without loss/duplication.
const returnInv = new Inventory();
for (let i = 0; i < 9; i++) returnInv.hotbar[i] = { id: BlockId.Stone, count: 64, durability: 0 };
for (let i = 0; i < 35; i++) returnInv.main[i] = { id: BlockId.Stone, count: 64, durability: 0 };
returnInv.main[35] = { id: BlockId.Dirt, count: 60, durability: 0 };
const returning = [stack(BlockId.Dirt, 10), null];
const leftovers = returnGridItems(returnInv, returning);
eq('return fills existing stack to max', returnInv.countOwned(BlockId.Dirt), 64);
eq('return overflow remains explicit', leftovers[0]?.count, 6);
eq('no loss or duplication on return', returnInv.countOwned(BlockId.Dirt) + (leftovers[0]?.count ?? 0), 70);

console.log(`crafting-test: ${passed} PASS, 0 FAIL`);
