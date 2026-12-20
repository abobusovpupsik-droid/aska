import assert from 'node:assert/strict';
import { BlockId } from '../src/world/BlockRegistry.ts';
import { createFurnaceState } from '../src/game/Furnace.ts';
import { craftIntoInventory, matchRecipe, RECIPES, SMELT_RECIPES } from '../src/game/Crafting.ts';
import { Inventory } from '../src/game/Inventory.ts';
import { EquipmentItemId, MaterialItemId, ToolItemId } from '../src/game/items.ts';
import {
  categoryEntries,
  groupRecipeBookEntries,
  ingredientAvailability,
  isRecipeIngredientMatch,
  planCraftAutofill,
  planFurnaceAutofill,
  recipeCategory,
  recipeSearchMatches,
  recipeStationLabel,
} from '../src/game/RecipeBook.ts';

const allEntries = groupRecipeBookEntries();
const findCraft = (key) => RECIPES.find((recipe) => recipe.key === key);
const findEntry = (key) => allEntries.find((entry) => entry.key === key);
const allHandGrid = { width: 2, height: 2, station: 'hand', gridIndices: [0, 1, 3, 4] };
const allBenchGrid = { width: 3, height: 3, station: 'workbench', gridIndices: [0, 1, 2, 3, 4, 5, 6, 7, 8] };

assert.equal(allEntries.length, 49, '29 accepted grouped entries plus 20 unique Phase 5.4.6 content recipes including BronzeIngot alloying');
assert.equal(allEntries.filter((entry) => entry.key === `craft:hand:${BlockId.Planks}`).length, 1,
  'equivalent generic-planks log variants appear as one recipe-book entry');
assert.equal(findEntry(`craft:hand:${BlockId.Planks}`).variants.length, 16,
  'all existing log-to-generic-planks recipes remain available as variants');
assert.equal(findEntry(`craft:workbench:${ToolItemId.WoodPickaxe}`).station, 'workbench');
assert.equal(allEntries.filter((entry) => entry.kind === 'smelt').length, SMELT_RECIPES.length,
  'furnace recipes are included in the same searchable registry');
assert.equal(recipeStationLabel('furnace'), 'Печь · плавка');
assert.equal(recipeSearchMatches(findEntry(`craft:workbench:${ToolItemId.WoodPickaxe}`), 'деревянная кирка'), true);
assert.equal(isRecipeIngredientMatch(findEntry('craft:hand:315'), 'волокно'), true);
assert.equal(categoryEntries(allEntries, 'furnace').length, SMELT_RECIPES.length);
assert.equal(recipeCategory(findEntry(`craft:hand:${BlockId.SakuraScreen}`)), 'decor');
assert.equal(recipeCategory(findEntry(`craft:hand:${MaterialItemId.GreenTea}`)), 'food');
assert.equal(recipeCategory(findEntry(`craft:hand:${BlockId.SakuraFloor}`)), 'decor');
assert.equal(recipeCategory(findEntry(`craft:hand:${BlockId.SakuraLantern}`)), 'functional');
assert.equal(recipeCategory(findEntry(`craft:workbench:${EquipmentItemId.BronzeHelmet}`)), 'armor');
assert.equal(recipeCategory(findEntry(`craft:workbench:${MaterialItemId.BronzeIngot}`)), 'materials');
assert.equal(recipeSearchMatches(findEntry(`craft:workbench:${MaterialItemId.BronzeIngot}`), 'бронзовый слиток'), true);
const addedRecipeOutputs = [
  MaterialItemId.PinePitch, MaterialItemId.BlueberryJam, MaterialItemId.MintTea, MaterialItemId.AloeDrink,
  MaterialItemId.SaffronStew, MaterialItemId.PrismCandy, BlockId.SakuraFloor, BlockId.PrismTile,
  BlockId.TeaCrate, BlockId.PineCrate, BlockId.PalmMat, BlockId.BaobabTotem, BlockId.ClayPot,
  BlockId.SakuraLantern, BlockId.PrismLamp, EquipmentItemId.BronzeHelmet, EquipmentItemId.BronzeChestplate,
  EquipmentItemId.BronzeLeggings, EquipmentItemId.BronzeBoots, MaterialItemId.BronzeIngot,
];
assert.equal(addedRecipeOutputs.filter((id) => allEntries.some((entry) => entry.out.id === id)).length, 20,
  'all 20 new content recipes are searchable book entries');

const copperSmelt = SMELT_RECIPES.find((recipe) => recipe.key === 'copper_ingot');
const tinSmelt = SMELT_RECIPES.find((recipe) => recipe.key === 'tin_ingot');
assert.deepEqual(copperSmelt?.input, { id: BlockId.CopperOre, count: 1 });
assert.deepEqual(copperSmelt?.out, { id: MaterialItemId.CopperIngot, count: 1 });
assert.deepEqual(tinSmelt?.input, { id: BlockId.TinOre, count: 1 });
assert.deepEqual(tinSmelt?.out, { id: MaterialItemId.TinIngot, count: 1 });
const bronzeAlloy = findCraft('bronze_ingot_alloy');
assert.equal(bronzeAlloy?.station, 'workbench');
assert.deepEqual(bronzeAlloy?.out, { id: MaterialItemId.BronzeIngot, count: 4 });
assert.equal(bronzeAlloy?.shape, undefined, 'approved Workbench alloy is shapeless, not a fixed grid pattern');
assert.deepEqual(bronzeAlloy?.shapeless, [
  { id: MaterialItemId.CopperIngot, count: 3 }, { id: MaterialItemId.TinIngot, count: 1 },
]);
const alloySources = new Inventory();
alloySources.addItem(MaterialItemId.CopperIngot, 6);
alloySources.addItem(MaterialItemId.TinIngot, 2);
const alloyPlan = planCraftAutofill(alloySources, bronzeAlloy, allBenchGrid);
assert.equal(alloyPlan.reason, 'ready');
assert.equal(alloyPlan.plan.craftCount, 2, 'Workbench alloy yields four BronzeIngots from a 3:1 Copper:Tin ratio');
assert(alloyPlan.plan.grid.slots.some((slot) => slot?.id === MaterialItemId.CopperIngot && slot.count === 6));
assert(alloyPlan.plan.grid.slots.some((slot) => slot?.id === MaterialItemId.TinIngot && slot.count === 2));
const alloyOutputs = new Inventory();
const alloyCraft = craftIntoInventory(alloyOutputs, alloyPlan.plan.grid, bronzeAlloy, 2);
assert.equal(alloyCraft?.produced, 8);
assert.equal(alloyOutputs.countOwned(MaterialItemId.BronzeIngot), 8);
assert(alloyCraft.slots.every((slot) => slot === null), 'alloy crafting consumes both copper and tin stacks');
const bronzeBootPlan = planCraftAutofill(alloyOutputs, findCraft('bronze_boots'), allBenchGrid);
assert.equal(bronzeBootPlan.reason, 'ready', 'alloy output can enter the existing bronze armor recipe');
assert.equal(bronzeBootPlan.plan.craftCount, 2);
const underRatio = { slots: [
  { id: MaterialItemId.CopperIngot, count: 2, durability: 0 },
  { id: MaterialItemId.TinIngot, count: 1, durability: 0 },
  null, null, null, null, null, null, null,
], width: 3, height: 3, station: 'workbench' };
assert.equal(matchRecipe(underRatio), null, 'two copper ingots do not satisfy the 3:1 alloy ratio');
const unorderedAlloy = { slots: [
  null, null, null,
  { id: MaterialItemId.TinIngot, count: 1, durability: 0 },
  null, null, null, null,
  { id: MaterialItemId.CopperIngot, count: 3, durability: 0 },
], width: 3, height: 3, station: 'workbench' };
assert.equal(matchRecipe(unorderedAlloy), bronzeAlloy, 'shapeless alloy accepts copper/tin in any grid cells and order');
const alloyWithExtraSlots = [...unorderedAlloy.slots];
alloyWithExtraSlots[0] = { id: BlockId.Sand, count: 1, durability: 0 };
const alloyWithExtra = { ...unorderedAlloy, slots: alloyWithExtraSlots };
assert.equal(matchRecipe(alloyWithExtra), null, 'alloy rejects unrelated extra grid ingredients');

const handInventory = new Inventory();
handInventory.addItem(MaterialItemId.SakuraPetal, 6);
handInventory.addItem(BlockId.Planks, 3);
handInventory.craft[0] = { id: BlockId.Dirt, count: 2, durability: 0 };
const screenRecipe = findCraft('sakura_screen');
const handBefore = JSON.stringify(handInventory.snapshot());
const handPlan = planCraftAutofill(handInventory, screenRecipe, allHandGrid);
assert.equal(handPlan.reason, 'ready');
assert.equal(handPlan.plan.craftCount, 3);
assert.equal(handInventory.craft[0].id, BlockId.Dirt, 'planning is pure and leaves the live inventory unchanged');
assert.equal(handBefore, JSON.stringify(handInventory.snapshot()));
assert(handPlan.plan.snapshot.craft.some((stack) => stack?.id === MaterialItemId.SakuraPetal));
assert(handPlan.plan.snapshot.craft.some((stack) => stack?.id === BlockId.Planks));
assert.equal(handPlan.plan.snapshot.craft[0].count, 6);
assert.equal(handPlan.plan.snapshot.craft[1].count, 3);
assert(handPlan.plan.snapshot.hotbar.concat(handPlan.plan.snapshot.main).some((stack) => stack?.id === BlockId.Dirt && stack.count === 2),
  'displaced grid items return to storage without loss');

const jamInventory = new Inventory();
jamInventory.addItem(MaterialItemId.Blueberry, 4);
jamInventory.addItem(MaterialItemId.Date, 2);
const jamPlan = planCraftAutofill(jamInventory, findCraft('blueberry_jam'), allHandGrid);
assert.equal(jamPlan.reason, 'ready');
assert.equal(jamPlan.plan.craftCount, 2, 'new forage-to-food recipe fills the hand 2×2 grid');
assert(jamPlan.plan.snapshot.craft.some((stack) => stack?.id === MaterialItemId.Blueberry && stack.count === 4));
assert(jamPlan.plan.snapshot.craft.some((stack) => stack?.id === MaterialItemId.Date && stack.count === 2));

const benchInventory = new Inventory();
benchInventory.addItem(BlockId.Sand, 8);
benchInventory.addItem(MaterialItemId.Gunpowder, 10);
const tntPlan = planCraftAutofill(benchInventory, findCraft('tnt'), allBenchGrid);
assert.equal(tntPlan.reason, 'ready');
assert.equal(tntPlan.plan.craftCount, 2);
assert.equal(tntPlan.plan.grid.slots.filter((slot) => slot?.id === BlockId.Sand).length, 4);
assert.equal(tntPlan.plan.grid.slots.filter((slot) => slot?.id === MaterialItemId.Gunpowder).length, 5);

const bronzeArmorInventory = new Inventory();
bronzeArmorInventory.addItem(MaterialItemId.BronzeIngot, 10);
const bronzeArmorPlan = planCraftAutofill(bronzeArmorInventory, findCraft('bronze_helmet'), allBenchGrid);
assert.equal(bronzeArmorPlan.reason, 'ready');
assert.equal(bronzeArmorPlan.plan.craftCount, 2, 'new bronze-tier armor fills its 3×3 workbench layout');
assert.equal(bronzeArmorPlan.plan.grid.slots.filter((slot) => slot?.id === MaterialItemId.BronzeIngot).length, 5);

const woodToolInventory = new Inventory();
woodToolInventory.addItem(BlockId.Planks, 16);
woodToolInventory.addItem(MaterialItemId.Stick, 4);
const toolPlan = planCraftAutofill(woodToolInventory, findCraft('wood_pickaxe'), allBenchGrid);
assert.equal(toolPlan.reason, 'ready');
assert.equal(toolPlan.plan.craftCount, 2, '3x3 autofill spreads reusable stacks across the correct shaped cells');

const wrongStation = planCraftAutofill(woodToolInventory, findCraft('tnt'), allHandGrid);
assert.equal(wrongStation.reason, 'station');

const full = new Inventory();
for (const slots of [full.hotbar, full.main]) for (let i = 0; i < slots.length; i++) slots[i] = { id: BlockId.Cobble, count: 64, durability: 0 };
full.craft[0] = { id: MaterialItemId.SakuraPetal, count: 10, durability: 0 };
full.craft[1] = { id: BlockId.Planks, count: 5, durability: 0 };
const fullBefore = JSON.stringify(full.snapshot());
const noOutputRoom = planCraftAutofill(full, screenRecipe, allHandGrid);
assert.equal(noOutputRoom.reason, 'output-space');
assert.equal(JSON.stringify(full.snapshot()), fullBefore, 'failed capacity check is atomic and loses nothing');
full.craft[0] = { id: BlockId.Dirt, count: 1, durability: 0 };
full.craft[1] = { id: MaterialItemId.SakuraPetal, count: 10, durability: 0 };
full.craft[3] = { id: BlockId.Planks, count: 10, durability: 0 };
const returnBefore = JSON.stringify(full.snapshot());
const noReturnRoom = planCraftAutofill(full, screenRecipe, allHandGrid);
assert.equal(noReturnRoom.reason, 'return-space');
assert.equal(JSON.stringify(full.snapshot()), returnBefore, 'failed grid-return capacity check is atomic and loses nothing');

const furnaceInventory = new Inventory();
furnaceInventory.addItem(BlockId.IronOre, 3);
furnaceInventory.addItem(MaterialItemId.Coal, 2);
const furnace = createFurnaceState();
const ironSmelt = SMELT_RECIPES.find((recipe) => recipe.key === 'iron_ingot');
const furnaceBefore = JSON.stringify(furnaceInventory.snapshot());
const furnacePlan = planFurnaceAutofill(furnaceInventory, furnace, ironSmelt);
assert.equal(furnacePlan.reason, 'ready');
assert.equal(furnacePlan.plan.state.input.count, 3);
assert.equal(furnacePlan.plan.state.fuel.count, 2);
assert.equal(furnacePlan.plan.inputMoved, 3);
assert.equal(furnacePlan.plan.fuelMoved, 2);
assert.equal(JSON.stringify(furnaceInventory.snapshot()), furnaceBefore, 'furnace plan does not mutate before commit');

const noFuelInventory = new Inventory();
noFuelInventory.addItem(BlockId.IronOre, 1);
const noFuelPlan = planFurnaceAutofill(noFuelInventory, createFurnaceState(), ironSmelt);
assert.equal(noFuelPlan.reason, 'ready');
assert.equal(noFuelPlan.plan.state.input.count, 1);
assert.equal(noFuelPlan.plan.state.fuel, null, 'ore may be staged even when the player still needs fuel');

const blockedFurnace = createFurnaceState();
blockedFurnace.input = { id: BlockId.CopperOre, count: 1, durability: 0 };
const blockedBefore = JSON.stringify(furnaceInventory.snapshot());
const blocked = planFurnaceAutofill(furnaceInventory, blockedFurnace, ironSmelt);
assert.equal(blocked.reason, 'input-blocked');
assert.equal(JSON.stringify(furnaceInventory.snapshot()), blockedBefore);

const blockedOutput = createFurnaceState();
blockedOutput.output = { id: BlockId.CookedMeat, count: 64, durability: 0 };
assert.equal(planFurnaceAutofill(furnaceInventory, blockedOutput, ironSmelt).reason, 'output-space');

const bookStatus = ingredientAvailability(handInventory, findEntry(`craft:hand:${BlockId.SakuraScreen}`), 'hand', allHandGrid);
assert(bookStatus.craftPlan || bookStatus.reason.includes('ингредиентов'));
console.log(`[RECIPE BOOK] PASS (${allEntries.length} grouped entries; search/categories/ingredient filters; 2x2+3x3/furnace autofill; atomic capacity and return checks)`);
