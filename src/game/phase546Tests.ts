import * as THREE from 'three';
import { BlastEffects } from '../engine/BlastEffects';
import { WaterImpactSystem } from '../engine/WaterImpacts';
import { BlockId, getBlockDef, isBlastProtected, isKnownBlockId, isSolidForCollision, isBark, isCrossedPlant, tileForFace } from '../world/BlockRegistry';
import { TerrainGenerator, SEED, SEA_LEVEL } from '../world/TerrainGenerator';
import { biomeAt } from '../world/biomes';
import { CHUNK_SIZE } from '../utils/constants';
import { PAINTERS } from '../world/tileArt';
import { TILE_ORDER, computeTileRects } from '../world/atlasLayout';
import { blockIdOf, encodeBlockState, validateBlockState } from '../world/BlockState';
import {
  dropOfBlock, EquipmentItemId, getItemDef, isItem, MaterialItemId, miningDropOfBlock,
  hardnessOf, breakTimeSeconds, costsDurability,
} from './items';
import { RECIPES, SMELT_RECIPES, countCraftable, craftIntoInventory, matchRecipe, type CraftGrid, type Recipe } from './Crafting';
import { Inventory, type Slot } from './Inventory';
import { legacyBiomeSideDrops, phase546SupplementalDrops } from './biomeResourceDrops';
import {
  BlastCenter, TNT_BLAST_RADIUS, TNT_BLOCK_BREAK_THRESHOLD, TNT_FUSE_MS, TNT_MAX_ARMED,
  TntFuseManager, planBlastDestruction, planTntWaterImpact, tntDamageAtDistance,
} from './Tnt';
import { mitigateDamage } from './Combat';
import { SakuraPetals } from '../engine/SakuraPetals';

interface Result { pass: boolean; detail: string }
const pass = (detail: string): Result => ({ pass: true, detail });
const fail = (detail: string): Result => ({ pass: false, detail });
const exact = (id: number, count = 1): Slot => ({ id, count, durability: 0 });
const grid = (slots: Slot[], station: CraftGrid['station'] = 'hand'): CraftGrid => ({ width: 3, height: 3, slots, station });

function testAppendOnlyBlocksAndArt(): Result {
  const expected: Array<[keyof typeof BlockId, number]> = [
    ['TNT', 98], ['Bedrock', 99], ['SakuraScreen', 100], ['PrismDecor', 101],
    ['SakuraFloor', 102], ['PrismTile', 103], ['TeaCrate', 104], ['PineCrate', 105],
    ['PalmMat', 106], ['BaobabTotem', 107], ['ClayPot', 108], ['SakuraLantern', 109],
    ['PrismLamp', 110], ['BlueberryBush', 111], ['MintPatch', 112], ['AloeVera', 113], ['SaffronFlower', 114],
  ];
  for (const [name, id] of expected) {
    if (BlockId[name] !== id || !isKnownBlockId(id) || !validateBlockState(encodeBlockState(id)).valid) {
      return fail(`${String(name)} must be a known append-only BlockId=${id}`);
    }
  }
  for (const id of [BlockId.TNT, BlockId.Bedrock, BlockId.SakuraScreen, BlockId.PrismDecor,
    BlockId.SakuraFloor, BlockId.PrismTile, BlockId.TeaCrate, BlockId.PineCrate, BlockId.PalmMat,
    BlockId.BaobabTotem, BlockId.ClayPot, BlockId.SakuraLantern, BlockId.PrismLamp]) {
    if (!getBlockDef(id).opaque) return fail(`solid/decorative block ${id} must stay on the opaque render path`);
  }
  for (const id of [BlockId.BlueberryBush, BlockId.MintPatch, BlockId.AloeVera, BlockId.SaffronFlower]) {
    if (getBlockDef(id).opaque || !isCrossedPlant(id) || isSolidForCollision(id)) return fail(`forage plant ${id} must be cutout, crossed and passable`);
  }
  if (isKnownBlockId(86) || isItem(BlockId.Bedrock) || !isBlastProtected(BlockId.Bedrock)) {
    return fail('Glass=86 reservation, non-item Bedrock and shared blast protection must remain intact');
  }
  if (TILE_ORDER.length !== 136 || new Set(TILE_ORDER).size !== 136) {
    return fail(`append-only atlas must contain 136 unique tiles, got ${TILE_ORDER.length}/${new Set(TILE_ORDER).size}`);
  }
  // Frozen FNV-1a witness over the first 109 legacy tile names and UV rectangles
  // captured before the 5.4.6 expansion. It detects any old atlas coordinate shift.
  let uvHash = 0x811c9dc5;
  const rects = computeTileRects();
  for (const name of TILE_ORDER.slice(0, 109)) {
    const rect = rects.get(name)!;
    const text = `${name}:${[rect.u0, rect.v0, rect.u1, rect.v1].map((value) => value.toFixed(8)).join(',')}\n`;
    for (const char of text) { uvHash ^= char.charCodeAt(0); uvHash = Math.imul(uvHash, 0x01000193) >>> 0; }
  }
  if (uvHash !== 0x4bdf701d) return fail(`legacy atlas UV baseline changed: 109-tile FNV=${uvHash.toString(16)} expected 4bdf701d`);

  const tiles = [
    'tnt', 'bedrock', 'sakura_screen', 'prism_decor', 'green_tea', 'sakura_petal', 'prism_pollen',
    'sakura_floor', 'prism_tile', 'tea_crate', 'pine_crate', 'palm_mat', 'baobab_totem', 'clay_pot',
    'sakura_lantern', 'prism_lamp', 'plant_blueberry', 'plant_mint', 'plant_aloe', 'plant_saffron',
    'blueberry', 'mint_leaf', 'aloe_gel', 'saffron', 'pine_pitch', 'blueberry_jam', 'mint_tea',
    'aloe_drink', 'saffron_stew', 'prism_candy', 'bronze_helmet', 'bronze_chestplate', 'bronze_leggings', 'bronze_boots',
  ];
  for (const tile of tiles) {
    const painter = PAINTERS[tile];
    if (!painter || !TILE_ORDER.includes(tile as (typeof TILE_ORDER)[number])) return fail(`${tile} missing painter/atlas UV`);
    const art = painter();
    if (art.rgba.length !== 4096 || art.height.length !== 1024) return fail(`${tile} painter dimensions invalid`);
    const cutout = tile.startsWith('plant_');
    let solid = 0;
    for (let i = 3; i < art.rgba.length; i += 4) {
      if (art.rgba[i] >= 128) solid++;
      if (!cutout && art.rgba[i] !== 255) return fail(`${tile} must remain an opaque atlas tile`);
    }
    if (cutout && (solid < 80 || solid > 760)) return fail(`${tile} cutout silhouette coverage out of bounds: ${solid}/1024`);
  }
  for (const id of [BlockId.TNT, BlockId.SakuraScreen, BlockId.PrismDecor, BlockId.SakuraFloor, BlockId.PrismTile,
    BlockId.TeaCrate, BlockId.PineCrate, BlockId.PalmMat, BlockId.BaobabTotem, BlockId.ClayPot,
    BlockId.SakuraLantern, BlockId.PrismLamp, BlockId.BlueberryBush, BlockId.MintPatch, BlockId.AloeVera, BlockId.SaffronFlower]) {
    if (!isItem(id) || (getItemDef(id)?.blockId !== id)) return fail(`new placeable block ${id} lacks its block-item link`);
    if (!TILE_ORDER.includes(getItemDef(id)!.tile as (typeof TILE_ORDER)[number])) return fail(`block item ${id} tile is absent from atlas`);
  }
  if (getBlockDef(BlockId.SakuraLantern).light !== 14 || getBlockDef(BlockId.PrismLamp).light !== 15) return fail('new lantern/lamp must emit usable light');
  if (!isSolidForCollision(BlockId.Bedrock)) return fail('Bedrock must remain collision-solid');
  return pass('IDs 98–114 and 34 added atlas tiles are append-only; frozen UV hash proves old 109 tile rectangles unchanged; Glass=86 reserved; Bedrock protected/non-item; new lamps emit light');
}

function testRegionalItemsAndDrops(): Result {
  const ids = [MaterialItemId.GreenTea, MaterialItemId.SakuraPetal, MaterialItemId.PrismPollen];
  if (ids.join(',') !== '334,335,336' || new Set(ids).size !== ids.length) return fail('new material IDs must be exactly 334–336 and unique');
  const greenTea = getItemDef(MaterialItemId.GreenTea);
  const petal = getItemDef(MaterialItemId.SakuraPetal);
  const pollen = getItemDef(MaterialItemId.PrismPollen);
  if (!greenTea || greenTea.food?.heal !== 3 || !greenTea.tags?.includes('food') || greenTea.maxStack !== 64) {
    return fail('GreenTea must be stack-64 food with exactly 3 HP healing');
  }
  if (!petal || petal.food || petal.maxStack !== 64 || !pollen || pollen.food || pollen.maxStack !== 64) {
    return fail('SakuraPetal and PrismPollen must be stack-64 materials, not food');
  }
  for (const id of ids) {
    const item = getItemDef(id)!;
    if (!TILE_ORDER.includes(item.tile as (typeof TILE_ORDER)[number]) || !PAINTERS[item.tile]) return fail(`material ${id} icon tile/painter missing`);
  }
  if (MaterialItemId.TeaLeaf !== 333 || getItemDef(MaterialItemId.TeaLeaf)?.food
      || getItemDef(MaterialItemId.TeaLeaf)?.tags?.length) return fail('TeaLeaf=333 must remain a plain non-food material');
  const newMaterials = [MaterialItemId.Blueberry, MaterialItemId.MintLeaf, MaterialItemId.AloeGel,
    MaterialItemId.Saffron, MaterialItemId.PinePitch, MaterialItemId.BlueberryJam, MaterialItemId.MintTea,
    MaterialItemId.AloeDrink, MaterialItemId.SaffronStew, MaterialItemId.PrismCandy];
  if (newMaterials.join(',') !== '337,338,339,340,341,342,343,344,345,346') return fail('new material/food IDs must be append-only 337–346');
  for (const id of newMaterials) {
    const item = getItemDef(id);
    if (!item || !PAINTERS[item.tile] || !TILE_ORDER.includes(item.tile as (typeof TILE_ORDER)[number])) return fail(`new item ${id} is missing its own atlas icon`);
  }
  const expectedHealing: Array<[number, number]> = [
    [MaterialItemId.Blueberry, 2], [MaterialItemId.BlueberryJam, 5], [MaterialItemId.MintTea, 4],
    [MaterialItemId.AloeDrink, 5], [MaterialItemId.SaffronStew, 6], [MaterialItemId.PrismCandy, 4],
  ];
  for (const [id, heal] of expectedHealing) {
    if (getItemDef(id)?.food?.heal !== heal || !getItemDef(id)?.tags?.includes('food')) return fail(`food item ${id} must be edible and heal ${heal}`);
  }
  const armorIds = [EquipmentItemId.BronzeHelmet, EquipmentItemId.BronzeChestplate, EquipmentItemId.BronzeLeggings, EquipmentItemId.BronzeBoots];
  if (armorIds.join(',') !== '350,351,352,353' || armorIds.some((id) => !getItemDef(id)?.armor || !getItemDef(id)?.tags?.includes('bronze_armor'))) {
    return fail('new bronze armor must be real, tagged equipment IDs 350–353 inside the existing tier progression');
  }
  const copperSmelt = SMELT_RECIPES.find((recipe) => recipe.key === 'copper_ingot');
  const tinSmelt = SMELT_RECIPES.find((recipe) => recipe.key === 'tin_ingot');
  const alloy = RECIPES.find((recipe) => recipe.key === 'bronze_ingot_alloy');
  if (!copperSmelt || copperSmelt.input.id !== BlockId.CopperOre || copperSmelt.out.id !== MaterialItemId.CopperIngot
      || !tinSmelt || tinSmelt.input.id !== BlockId.TinOre || tinSmelt.out.id !== MaterialItemId.TinIngot
      || !alloy || alloy.station !== 'workbench' || alloy.out.id !== MaterialItemId.BronzeIngot || alloy.out.count !== 4
      || !alloy.shapeless || alloy.shape !== undefined
      || alloy.shapeless?.[0]?.id !== MaterialItemId.CopperIngot || alloy.shapeless?.[0]?.count !== 3
      || alloy.shapeless?.[1]?.id !== MaterialItemId.TinIngot || alloy.shapeless?.[1]?.count !== 1) {
    return fail('BronzeIngot survival path must be CopperOre/TinOre → ingots → 3:1 Workbench alloy, output 4');
  }
  const alloySlots: Slot[] = new Array<Slot>(9).fill(null);
  alloySlots[0] = exact(MaterialItemId.CopperIngot, 3); alloySlots[1] = exact(MaterialItemId.TinIngot, 1);
  const alloyGrid: CraftGrid = { width: 3, height: 3, slots: alloySlots, station: 'workbench' };
  if (matchRecipe(alloyGrid) !== alloy || countCraftable(alloyGrid, alloy) !== 1) return fail('3 copper + 1 tin must match only at the Workbench');
  const unorderedAlloySlots: Slot[] = new Array<Slot>(9).fill(null);
  unorderedAlloySlots[8] = exact(MaterialItemId.CopperIngot, 3); unorderedAlloySlots[3] = exact(MaterialItemId.TinIngot, 1);
  const unorderedAlloyGrid: CraftGrid = { width: 3, height: 3, slots: unorderedAlloySlots, station: 'workbench' };
  if (matchRecipe(unorderedAlloyGrid) !== alloy || countCraftable(unorderedAlloyGrid, alloy) !== 1) return fail('shapeless bronze alloy must accept ingredients in any occupied cells/order');
  const bronzeOutput = new Inventory();
  const alloyCraft = craftIntoInventory(bronzeOutput, alloyGrid, alloy);
  if (!alloyCraft || alloyCraft.produced !== 4 || bronzeOutput.totalCount(MaterialItemId.BronzeIngot) !== 4 || alloyCraft.slots.some(Boolean)) {
    return fail('bronze alloy must consume 3 CopperIngots + 1 TinIngot and produce 4 BronzeIngots');
  }
  const tooLittleCopper: Slot[] = new Array<Slot>(9).fill(null);
  tooLittleCopper[0] = exact(MaterialItemId.CopperIngot, 2); tooLittleCopper[1] = exact(MaterialItemId.TinIngot, 1);
  if (matchRecipe({ width: 3, height: 3, slots: tooLittleCopper, station: 'workbench' }) !== null
      || matchRecipe({ width: 3, height: 3, slots: alloySlots, station: 'hand' }) !== null) {
    return fail('bronze alloy must reject incomplete ratios and hand crafting');
  }
  const bootsRecipe = RECIPES.find((recipe) => recipe.key === 'bronze_boots');
  const bootsSlots: Slot[] = new Array<Slot>(9).fill(null);
  for (const index of [0, 2, 3, 5]) bootsSlots[index] = exact(MaterialItemId.BronzeIngot);
  const armorOutput = new Inventory();
  if (!bootsRecipe || matchRecipe({ width: 3, height: 3, slots: bootsSlots, station: 'workbench' }) !== bootsRecipe
      || !craftIntoInventory(armorOutput, { width: 3, height: 3, slots: bootsSlots, station: 'workbench' }, bootsRecipe)
      || armorOutput.totalCount(EquipmentItemId.BronzeBoots) !== 1) {
    return fail('BronzeIngots from the alloy must feed the existing bronze armor recipe');
  }
  for (const [plant, item] of [[BlockId.BlueberryBush, MaterialItemId.Blueberry], [BlockId.MintPatch, MaterialItemId.MintLeaf],
    [BlockId.AloeVera, MaterialItemId.AloeGel], [BlockId.SaffronFlower, MaterialItemId.Saffron]] as const) {
    const drops = phase546SupplementalDrops(plant, 17, 23, -41, SEED);
    const again = phase546SupplementalDrops(plant, 17, 23, -41, SEED);
    if (JSON.stringify(drops) !== JSON.stringify(again) || drops.some((drop) => drop.id !== item || drop.count < 1 || drop.count > 2)) {
      return fail(`plant ${plant} resource drop must be deterministic, usable and bounded`);
    }
  }
  const forageRates = [
    [BlockId.BlueberryBush, 0.65], [BlockId.MintPatch, 0.70], [BlockId.AloeVera, 0.70], [BlockId.SaffronFlower, 0.45],
  ] as const;
  for (const [plant, chance] of forageRates) {
    let yields = 0; const trials = 512;
    for (let i = 0; i < trials; i++) {
      const x = i * 17 - 4300, y = i % 13, z = i * 29 - 9100;
      const drops = phase546SupplementalDrops(plant, x, y, z, SEED);
      if (JSON.stringify(drops) !== JSON.stringify(phase546SupplementalDrops(plant, x, y, z, SEED))) return fail(`plant ${plant} drop changed across identical seeded queries`);
      if (drops.length) yields++;
    }
    if (Math.abs(yields / trials - chance) > 0.09) return fail(`plant ${plant} yield census ${yields}/${trials} outside ${chance.toFixed(2)} ±0.09`);
  }
  if (miningDropOfBlock(BlockId.LeavesSakura, null) !== BlockId.Leaves
      || miningDropOfBlock(BlockId.RainbowBloom, null) !== BlockId.RainbowBloom) {
    return fail('regional block-item drops must remain intact alongside side resources');
  }

  let sakuraYields = 0, pollenYields = 0;
  const n = 256;
  for (let i = 0; i < n; i++) {
    const x = i - 120, y = i % 11, z = i * 7 - 800;
    const sakura = phase546SupplementalDrops(BlockId.LeavesSakura, x, y, z, SEED);
    const rainbow = phase546SupplementalDrops(BlockId.RainbowBloom, x, y, z, SEED);
    if (JSON.stringify(sakura) !== JSON.stringify(phase546SupplementalDrops(BlockId.LeavesSakura, x, y, z, SEED))) return fail('Sakura drop helper must be deterministic');
    if (JSON.stringify(rainbow) !== JSON.stringify(phase546SupplementalDrops(BlockId.RainbowBloom, x, y, z, SEED))) return fail('Rainbow drop helper must be deterministic');
    if (sakura.length) {
      if (sakura.length !== 1 || sakura[0].id !== MaterialItemId.SakuraPetal || sakura[0].count !== 1) return fail('Sakura side drop identity/count invalid');
      sakuraYields++;
    }
    if (rainbow.length) {
      if (rainbow.length !== 1 || rainbow[0].id !== MaterialItemId.PrismPollen || rainbow[0].count !== 1) return fail('PrismPollen side drop identity/count invalid');
      pollenYields++;
    }
  }
  if (sakuraYields < 60 || sakuraYields > 115 || pollenYields < 60 || pollenYields > 115) {
    return fail(`seeded 35% regional drop census out of tolerance: Sakura=${sakuraYields}/${n}, Rainbow=${pollenYields}/${n}`);
  }
  return pass(`GreenTea=334 heals 3; SakuraPetal=335 and PrismPollen=336 remain deterministic 35% side drops; Copper/Tin smelts feed 3:1 Workbench bronze alloy (4 ingots) and existing bronze armor; old base drops preserved`);
}

function testLegacyBiomeDropRates(): Result {
  const rates: Array<[number, number, number]> = [
    [BlockId.LogSpruce, MaterialItemId.Resin, 0.30],
    [BlockId.LogSpruce, MaterialItemId.PineNeedle, 0.80],
    [BlockId.LogCedar, MaterialItemId.Cone, 0.40],
    [BlockId.LogBaobab, MaterialItemId.BaobabFruit, 0.35],
    [BlockId.LogPalm, MaterialItemId.Date, 0.50],
    [BlockId.LogPalm, MaterialItemId.PalmFiber, 0.60],
    [BlockId.Cactus, MaterialItemId.CactusFlesh, 0.40],
    [BlockId.DryGrass, MaterialItemId.Hay, 0.50],
  ];
  const trials = 2048;
  const summary: string[] = [];
  for (const [blockId, itemId, target] of rates) {
    let yielded = 0;
    for (let i = 0; i < trials; i++) {
      const x = i * 17 - 12000, y = i % 31, z = i * 43 - 7000;
      const drops = legacyBiomeSideDrops(blockId, x, y, z, SEED);
      const matches = drops.filter((drop) => drop.id === itemId);
      if (matches.length > 1 || matches.some((drop) => drop.count < 1 || drop.count > 64)) return fail(`legacy item ${itemId} drop count must remain one valid stack`);
      if (matches.length) yielded++;
      if (JSON.stringify(drops) !== JSON.stringify(legacyBiomeSideDrops(blockId, x, y, z, SEED))) return fail(`legacy block ${blockId} drop helper is not deterministic`);
    }
    const measured = yielded / trials;
    if (Math.abs(measured - target) > 0.025) return fail(`legacy drop rate ${blockId}→${itemId} is ${measured.toFixed(3)}, expected ${(target * 100).toFixed(0)}% ±2.5%`);
    summary.push(`${itemId}:${(measured * 100).toFixed(1)}%`);
  }
  return pass(`legacy resource rates unchanged in ${trials}-sample seeded census: ${summary.join(', ')}`);
}

function testForageGeneration(): Result {
  const terrain = new TerrainGenerator(1);
  const fixtures: Array<{ id: number; name: string; x: number; z: number; biome: 'temperate' | 'taiga' | 'desert' | 'savanna'; minWeight: number }> = [
    { id: BlockId.BlueberryBush, name: 'BlueberryBush', x: 1811, z: 3891, biome: 'taiga', minWeight: 0.68 },
    { id: BlockId.MintPatch, name: 'MintPatch', x: 8694, z: -5719, biome: 'temperate', minWeight: 0.72 },
    { id: BlockId.AloeVera, name: 'AloeVera', x: 5520, z: 6482, biome: 'desert', minWeight: 0.72 },
    { id: BlockId.SaffronFlower, name: 'SaffronFlower', x: -10656, z: -6720, biome: 'savanna', minWeight: 0.62 },
  ];
  for (const fixture of fixtures) {
    const ground = terrain.groundHeightAt(fixture.x, fixture.z);
    const sample = biomeAt(fixture.x, fixture.z, 1, SEA_LEVEL);
    const block = terrain.blockAtWithTrees(fixture.x, ground + 1, fixture.z);
    if (ground <= SEA_LEVEL + 2 || sample.weights[fixture.biome] < fixture.minWeight || block !== fixture.id) {
      return fail(`${fixture.name} fixed seed-1 fixture invalid: block=${block}, ground=${ground}, ${fixture.biome}=${sample.weights[fixture.biome].toFixed(3)}`);
    }
    if (getItemDef(fixture.id)?.blockId !== fixture.id) return fail(`${fixture.name} must remain a harvested, placeable block item`);
  }
  return pass('all four new forage plants naturally generate in dry seed-1 biome fixtures and have placeable block-item forms');
}

function testRegionalAndTntRecipes(): Result {
  const newRecipes: Array<{ key: string; expectedOut: number; slots: Slot[]; station: CraftGrid['station'] }> = [];
  const tea = new Array<Slot>(9).fill(null); tea[1] = exact(MaterialItemId.TeaLeaf, 3);
  newRecipes.push({ key: 'green_tea', expectedOut: MaterialItemId.GreenTea, slots: tea, station: 'hand' });
  const screen = new Array<Slot>(9).fill(null); screen[2] = exact(MaterialItemId.SakuraPetal, 2); screen[7] = exact(BlockId.Planks);
  newRecipes.push({ key: 'sakura_screen', expectedOut: BlockId.SakuraScreen, slots: screen, station: 'hand' });
  const decor = new Array<Slot>(9).fill(null); decor[0] = exact(MaterialItemId.PrismPollen, 2); decor[8] = exact(BlockId.Planks);
  newRecipes.push({ key: 'prism_decor', expectedOut: BlockId.PrismDecor, slots: decor, station: 'hand' });
  for (const item of newRecipes) {
    const expected = RECIPES.find((recipe) => recipe.key === item.key);
    const matched = matchRecipe(grid(item.slots, item.station));
    if (!expected || matched !== expected || matched.out.id !== item.expectedOut || countCraftable(grid(item.slots, item.station), expected) !== 1) {
      return fail(`${item.key} hand recipe did not match exact registered input/output`);
    }
    const inventory = new Inventory();
    const crafted = craftIntoInventory(inventory, grid(item.slots, item.station), expected);
    if (!crafted || inventory.totalCount(item.expectedOut) !== 1) return fail(`${item.key} failed atomic output/consume test`);
    if (crafted.slots.some(Boolean)) return fail(`${item.key} did not consume all inputs`);
  }

  const expandedKeys = ['pine_pitch', 'blueberry_jam', 'mint_tea', 'aloe_drink', 'saffron_stew', 'prism_candy',
    'sakura_floor', 'prism_tile', 'tea_crate', 'pine_crate', 'palm_mat', 'baobab_totem', 'clay_pot',
    'sakura_lantern', 'prism_lamp', 'bronze_helmet', 'bronze_chestplate', 'bronze_leggings', 'bronze_boots', 'bronze_ingot_alloy'];
  const expandedRecipes = RECIPES.slice(-expandedKeys.length);
  if (expandedRecipes.map((recipe) => recipe.key).join(',') !== expandedKeys.join(',')) return fail('the 20 expansion recipes must stay appended after all accepted recipe rows');
  for (const recipe of expandedRecipes) {
    const width = recipe.station === 'hand' ? 2 : 3, height = width;
    const slots = new Array<Slot>(width * height).fill(null);
    if (recipe.shapeless) {
      recipe.shapeless.forEach((ingredient, index) => {
        if (ingredient.id === undefined) throw new Error(`${recipe.key} test fixture must use exact item IDs`);
        slots[index] = exact(ingredient.id, ingredient.count ?? 1);
      });
    } else {
      const rows = recipe.shape ?? [];
      rows.forEach((row, y) => [...row].forEach((ch, x) => {
        if (ch === ' ') return;
        const ingredient = recipe.keyMap?.[ch];
        if (!ingredient?.id) throw new Error(`${recipe.key} shaped test fixture missing exact key ${ch}`);
        slots[y * width + x] = exact(ingredient.id, ingredient.count ?? 1);
      }));
    }
    const craftGrid: CraftGrid = { width, height, slots, station: recipe.station };
    if (matchRecipe(craftGrid) !== recipe || countCraftable(craftGrid, recipe) !== 1) return fail(`${recipe.key} does not match at its listed crafting mode`);
    const inventory = new Inventory();
    const crafted = craftIntoInventory(inventory, craftGrid, recipe);
    if (!crafted || inventory.totalCount(recipe.out.id) !== recipe.out.count || crafted.slots.some(Boolean)) return fail(`${recipe.key} failed output/consume check`);
  }

  const tnt = new Array<Slot>(9).fill(null);
  for (const index of [0, 2, 6, 8]) tnt[index] = exact(BlockId.Sand);
  for (const index of [1, 3, 4, 5, 7]) tnt[index] = exact(MaterialItemId.Gunpowder);
  const recipe = RECIPES.find((candidate) => candidate.key === 'tnt');
  if (!recipe || recipe.station !== 'workbench' || recipe.out.id !== BlockId.TNT
      || matchRecipe(grid(tnt, 'workbench')) !== recipe || countCraftable(grid(tnt, 'workbench'), recipe) !== 1) {
    return fail('TNT requires exactly the approved 3×3 workbench cross/diagonal recipe');
  }
  if (matchRecipe(grid(tnt, 'hand')) !== null) return fail('TNT recipe must not be hand craftable');
  const spoof = [...tnt]; spoof[4] = exact(BlockId.Planks);
  if (matchRecipe(grid(spoof, 'workbench')) !== null) return fail('TNT exact IDs must reject a tag/item spoof');
  const inv = new Inventory();
  const result = craftIntoInventory(inv, grid(tnt, 'workbench'), recipe);
  if (!result || inv.totalCount(BlockId.TNT) !== 1 || result.slots.some(Boolean)) return fail('TNT recipe consume/output mismatch');

  const logIds = [...new Set(Object.values(BlockId)
    .filter((id) => isBark(Number(id)))
    .map(Number))].sort((a, b) => a - b);
  const plankCraftRecipes = RECIPES.filter((candidate) => candidate.out.id === BlockId.Planks && candidate.out.count === 4);
  const plankRecipes = plankCraftRecipes.map((candidate) => candidate.shapeless?.length === 1 ? candidate.shapeless[0].id : undefined);
  if (logIds.length !== 16 || plankCraftRecipes.length !== 16 || new Set(plankRecipes).size !== 16
      || logIds.some((id) => !isItem(id) || !plankRecipes.includes(id) || !TILE_ORDER.includes(tileForFace(id, 1) as (typeof TILE_ORDER)[number]))) {
    return fail(`all 16 registered tree logs must remain items with unique generic four-Planks recipes and valid top tiles; logs=${logIds.length}, recipes=${plankCraftRecipes.length}`);
  }
  for (const id of logIds) {
    const recipe = plankCraftRecipes.find((candidate) => candidate.shapeless?.length === 1 && candidate.shapeless[0].id === id);
    const slots: Slot[] = new Array<Slot>(9).fill(null); slots[4] = exact(id);
    const craftGrid: CraftGrid = { width: 3, height: 3, slots, station: 'hand' };
    const inventory = new Inventory();
    const crafted = recipe && matchRecipe(craftGrid) === recipe && countCraftable(craftGrid, recipe) === 1
      ? craftIntoInventory(inventory, craftGrid, recipe) : null;
    if (!crafted || inventory.totalCount(BlockId.Planks) !== 4 || crafted.slots.some(Boolean)) {
      return fail(`generic four-Planks recipe failed real match/consume/output round-trip for log block ${id}`);
    }
  }
  return pass(`Accepted three regional hand recipes remain intact; 20 appended expansion recipes craft in 2×2 or 3×3; exact TNT recipe; all 16 generic log→4 Planks recipes match, consume and output correctly`);
}

function testBedrockGenerationAndMining(): Result {
  const terrain = new TerrainGenerator(SEED);
  if (terrain.baseBlockAt(0, 0, 0) !== BlockId.Bedrock || terrain.blockAtWithTrees(0, 0, 0) !== BlockId.Bedrock) {
    return fail('Bedrock must occupy y=0 in direct terrain queries');
  }
  const chunk = terrain.fillChunk(0, 0, 0, new Uint16Array(CHUNK_SIZE ** 3));
  for (let z = 0; z < CHUNK_SIZE; z++) for (let x = 0; x < CHUNK_SIZE; x++) {
    if (blockIdOf(chunk[x + CHUNK_SIZE * z]) !== BlockId.Bedrock) return fail(`fillChunk missed y=0 Bedrock at ${x},${z}`);
  }
  if (miningDropOfBlock(BlockId.Bedrock, null) !== null || dropOfBlock(BlockId.Bedrock) !== null
      || hardnessOf(BlockId.Bedrock) !== Infinity || breakTimeSeconds(BlockId.Bedrock, null) !== Infinity
      || costsDurability(BlockId.Bedrock)) return fail('Bedrock must have no mining/drop path or tool durability cost');
  return pass('Bedrock=99 is generated across y=0, is blast-protected, unmineable, and never drops an item');
}

function testTntFusesAndBlastRules(): Result {
  const fuses = new TntFuseManager();
  if (fuses.ignite(1, -1, 2, BlockId.Torch)) return fail('TNT fuses must not arm below the Bedrock floor');
  if (fuses.ignite(1, 10, 2, MaterialItemId.Gunpowder)) return fail('non-torch item must not ignite TNT');
  if (!fuses.ignite(1, 10, 2, BlockId.Torch) || fuses.ignite(1, 10, 2, BlockId.ResinTorch)) return fail('Torch must arm once; duplicate click must not reset/duplicate fuse');
  if (fuses.remainingMsAt(1, 10, 2) !== TNT_FUSE_MS || fuses.size !== 1) return fail('new TNT fuse must begin at exactly 3000 ms');
  let detonations = 0;
  const detonationCount = (): number => detonations;
  const fuseCount = (): number => fuses.size;
  const isTnt = (x: number, y: number, z: number) => x === 1 && y === 10 && z === 2;
  for (let i = 0; i < 11; i++) fuses.tick(250, isTnt, () => detonations++);
  if (detonations || fuses.remainingMsAt(1, 10, 2) !== 250) return fail('fuse expired before 3.0 s');
  fuses.tick(250, isTnt, () => detonations++);
  fuses.tick(250, isTnt, () => detonations++);
  if (detonationCount() !== 1 || fuseCount() !== 0) return fail('3.0 s fuse must produce exactly one detonation');

  if (!fuses.ignite(2, 10, 2, BlockId.ResinTorch)) return fail('ResinTorch must ignite TNT without item consumption');
  fuses.tick(100, () => false, () => detonations++);
  if (fuseCount() !== 0 || detonationCount() !== 1) return fail('removed TNT must cancel its sparse fuse');
  fuses.restore([[4, 10, -2, 1250], [5, 10, -2, 0], [6, 10, -2, TNT_FUSE_MS + 1], [7, -1, -2, 400]], (x) => x === 4 || x === 7);
  if (fuses.size !== 1 || fuses.remainingMsAt(4, 10, -2) !== 1250) return fail('restore must keep only bounded live TNT above y=0 and exact remaining fuse');
  const snapshot = fuses.snapshot();
  if (snapshot.length !== 1 || snapshot[0][3] !== 1250) return fail('active fuse snapshot must preserve remaining ms');
  fuses.clear();
  const cappedFuses = new TntFuseManager();
  for (let i = 0; i < TNT_MAX_ARMED; i++) {
    if (!cappedFuses.ignite(i, 12, 0, BlockId.Torch)) return fail('armed TNT cap rejected a slot before the documented maximum');
  }
  if (cappedFuses.ignite(99, 12, 0, BlockId.Torch) || cappedFuses.size !== TNT_MAX_ARMED) return fail('armed TNT count must be hard-capped at eight');
  cappedFuses.clear();

  const center: BlastCenter = { x: 0.5, y: 10.5, z: 0.5 };
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  const open = new Map<string, number>([
    [key(0, 10, 0), BlockId.TNT], [key(4, 10, 0), BlockId.Stone],
    [key(5, 10, 0), BlockId.Stone], [key(6, 10, 0), BlockId.Stone],
    [key(0, 0, 0), BlockId.Bedrock], [key(0, 9, 1), BlockId.Planks],
  ]);
  const lookup = (map: Map<string, number>) => (x: number, y: number, z: number) => map.get(key(x, y, z)) ?? BlockId.Air;
  const plan = planBlastDestruction(center, lookup(open));
  const positions = new Set(plan.map((cell) => key(cell.x, cell.y, cell.z)));
  if (!positions.has(key(4, 10, 0)) || positions.has(key(5, 10, 0)) || positions.has(key(6, 10, 0))) {
    return fail('open-air destruction must follow the documented radius-5/spherical 0.05-strength cutoff');
  }
  if (positions.has(key(0, 0, 0)) || plan.some((cell) => cell.id === BlockId.Water)) return fail('blast planner edited Bedrock or Water');
  const bottomPlan = planBlastDestruction({ x: 0.5, y: 0.5, z: 0.5 }, (_x, y) => y < 0 ? BlockId.Stone : BlockId.Bedrock);
  if (bottomPlan.some((cell) => cell.y < 0)) return fail('blast planner must not write outside the world below the protected Bedrock floor');
  const customProtected = planBlastDestruction(center, lookup(open), (id, x, y, z) => isBlastProtected(id) || (x === 4 && y === 10 && z === 0));
  if (customProtected.some((cell) => cell.x === 4 && cell.y === 10 && cell.z === 0)) return fail('protectedFromExplosion fixture must be excluded');

  const flooded = new Map(open);
  flooded.set(key(1, 10, 0), BlockId.Water); flooded.set(key(2, 10, 0), BlockId.Water);
  const damped = planBlastDestruction(center, lookup(flooded));
  if (damped.some((cell) => cell.x === 4 && cell.y === 10 && cell.z === 0)) return fail('intervening water must attenuate block destruction');
  if (flooded.get(key(1, 10, 0)) !== BlockId.Water || flooded.get(key(2, 10, 0)) !== BlockId.Water) return fail('water IDs must remain unchanged');
  const surfaceImpact = planTntWaterImpact(center, () => ({ top: 10, depth: 3 }), () => 0.25);
  if (!surfaceImpact || Math.abs(surfaceImpact.y - 11.25) > 1e-9 || surfaceImpact.energy <= 0) return fail('nearby water surface must receive one bounded dynamite impact');
  const deepImpact = planTntWaterImpact({ x: 0.5, y: 5.5, z: 0.5 }, () => ({ top: 14, depth: 10 }));
  if (!deepImpact || deepImpact.surfaceDistance <= TNT_BLAST_RADIUS || deepImpact.waterDistance > TNT_BLAST_RADIUS || deepImpact.energy <= 0) {
    return fail('underwater TNT must still produce an attenuated surface ripple when the water column is in radius');
  }
  if (planTntWaterImpact({ x: 0.5, y: 30, z: 0.5 }, () => ({ top: 14, depth: 10 })) !== null
      || planTntWaterImpact(center, () => null) !== null) return fail('dry or out-of-radius columns must not create a water impact');
  const dense = planBlastDestruction(center, () => BlockId.Stone);
  if (dense.length > 515 || dense.some((cell) => Math.hypot(cell.x + 0.5 - center.x, cell.y + 0.5 - center.y, cell.z + 0.5 - center.z) > TNT_BLAST_RADIUS)) {
    return fail(`dense radius-5 plan must remain spherical and bounded, got ${dense.length} cells`);
  }
  const wrongProtectedThreshold = TNT_BLOCK_BREAK_THRESHOLD <= 0;
  if (wrongProtectedThreshold) return fail('blast threshold must be positive and deterministic');

  const damage = [tntDamageAtDistance(0), tntDamageAtDistance(2.5), tntDamageAtDistance(5), tntDamageAtDistance(7)];
  if (damage[0] !== 12 || damage[1] !== 6 || damage[2] !== 0 || damage[3] !== 0) return fail('player damage must follow 12×max(0,1−dist/5)');
  if (Math.max(0, 20 - mitigateDamage(damage[0], 0)) !== 8
      || mitigateDamage(12, 0) !== 12 || Math.abs(mitigateDamage(12, 5) - 9.6) > 1e-9) {
    return fail('center blast must leave a 20-HP unarmored player alive and use existing armor mitigation');
  }
  if (TNT_MAX_ARMED !== 8 || TNT_MAX_ARMED < 1 || SakuraPetals.CAPACITY !== 192) return fail('TNT queue cap or existing Sakura pool capacity changed');
  return pass(`Fuse=3.0 s/one event; radius ${TNT_BLAST_RADIUS}, deterministic water attenuation and protected fixture PASS; dense plan ${dense.length} cells; damage/armor formula PASS`);
}

function testBoundedEffectPools(): Result {
  const scene = new THREE.Scene();
  const blasts = new BlastEffects(scene);
  const center = { x: 0, y: 10, z: 0 };
  for (let i = 0; i < 10; i++) blasts.spawn(center, SEED + i);
  if (blasts.capacity !== 256 || blasts.liveCount > 256 || scene.children.filter((child) => child.name === 'tnt-blast-particles').length !== 1) {
    blasts.dispose(); return fail('TNT must use one fixed pool capped at 256 points');
  }
  for (let i = 0; i < 12; i++) blasts.update(0.1);
  if (blasts.liveCount !== 0) { blasts.dispose(); return fail('blast particles must expire and recycle'); }

  const water = new WaterImpactSystem(() => null, () => 0);
  const waterScene = new THREE.Scene();
  waterScene.add(water.group);
  let impactCount = 0;
  let source = '';
  water.onImpact = (event) => { impactCount++; source = event.source; };
  for (let i = 0; i < 20; i++) water.triggerImpact(i, 4, 0, 1.4, 2.1, 'dynamite');
  if (impactCount !== 20 || source !== 'dynamite' || water.particleCapacity !== 256 || water.liveParticleCount > 256) {
    water.dispose(); blasts.dispose(); return fail('dynamite water impacts must reuse the bounded splash pool/source path');
  }

  // 120 consecutive effect bursts stand in for repeated detonations; assert
  // bounded pools, expiry, and cleanup, even when the browser denies audio.
  const stressScene = new THREE.Scene();
  const stressBlasts = new BlastEffects(stressScene);
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const audioHost = typeof window === 'undefined' ? null : window;
  const previousAudioContext = audioHost ? Object.getOwnPropertyDescriptor(audioHost, 'AudioContext') : undefined;
  let audioDeniedAttempts = 0;
  let stressError = '';
  const deniedAudio = class {
    constructor() { audioDeniedAttempts++; throw new Error('autoplay denied'); }
  };
  try {
    if (audioHost) {
      Object.defineProperty(audioHost, 'AudioContext', { configurable: true, writable: true, value: deniedAudio });
    } else {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: { AudioContext: deniedAudio } as unknown as Window,
      });
    }
    for (let i = 0; i < 120; i++) {
      stressBlasts.spawn(center, SEED + i);
      water.triggerImpact(i, 4, -i, 1.4, 2.1, 'dynamite');
      if (stressBlasts.liveCount > stressBlasts.capacity || water.liveParticleCount > water.particleCapacity) {
        throw new Error('particle capacity exceeded during 120-effect stress');
      }
    }
  } catch (error) {
    stressError = error instanceof Error ? error.message : String(error);
  } finally {
    if (audioHost) {
      if (previousAudioContext) Object.defineProperty(audioHost, 'AudioContext', previousAudioContext);
      else Reflect.deleteProperty(audioHost, 'AudioContext');
    } else if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
  if (stressError) { stressBlasts.dispose(); water.dispose(); blasts.dispose(); return fail(`blocked-audio stress failed safely: ${stressError}`); }
  if (Number(audioDeniedAttempts) !== 120 || Number(impactCount) !== 140 || stressBlasts.liveCount > 256 || water.liveParticleCount > 256) {
    stressBlasts.dispose(); water.dispose(); blasts.dispose(); return fail('120 repeated detonations must emit bounded effects and water callbacks');
  }
  for (let i = 0; i < 12; i++) stressBlasts.update(0.1);
  water.update(2);
  if (stressBlasts.liveCount !== 0 || water.liveParticleCount !== 0) {
    stressBlasts.dispose(); water.dispose(); blasts.dispose(); return fail('stressed blast/water particles must expire without pool leaks');
  }
  stressBlasts.dispose();
  if (stressScene.children.length || stressBlasts.liveCount !== 0) return fail('stress blast dispose must release mesh, buffers and particles');
  blasts.dispose();
  if (scene.children.some((child) => child.name === 'tnt-blast-particles')) return fail('blast pool dispose must detach its mesh');
  water.dispose();
  water.dispose();
  if (water.group.parent || water.group.children.length) return fail('water impact dispose must detach and clear its group idempotently');
  water.triggerImpact(0, 0, 0, 1, 1, 'dynamite');
  if (Number(impactCount) !== 140 || water.liveParticleCount !== 0) return fail('disposed water effects must not allocate or emit callbacks');
  return pass('120 repeated effect bursts pass with AudioContext denial; blast/water pools stay ≤256, expire to zero, and dispose idempotently');
}

export function runPhase546Tests(): boolean {
  const tests: Array<[string, Result]> = [
    ['[5.4.6 IDS/ART] append-only blocks and opaque art', testAppendOnlyBlocksAndArt()],
    ['[5.4.6 RESOURCES] material stats and deterministic regional drops', testRegionalItemsAndDrops()],
    ['[5.4.6 STAGE F] accepted legacy biome resource drop rates', testLegacyBiomeDropRates()],
    ['[5.4.6 CRAFTING] regional loops, exact TNT layout and generic planks', testRegionalAndTntRecipes()],
    ['[5.4.6 FORAGE] seed-1 temperate/taiga/desert/savanna plants', testForageGeneration()],
    ['[5.4.6 BEDROCK] y=0 generation and no mining/drop', testBedrockGenerationAndMining()],
    ['[5.4.6 TNT] fuse, radius, protection, water and armor', testTntFusesAndBlastRules()],
    ['[5.4.6 POOLS] bounded blast and water effects', testBoundedEffectPools()],
  ];
  let allPass = true;
  for (const [name, result] of tests) {
    console.log(`${name}: ${result.pass ? 'PASS' : 'FAIL'} (${result.detail})`);
    if (!result.pass) allPass = false;
  }
  console.log(`[5.4.6 TESTS] OVERALL: ${allPass ? 'PASS' : 'FAIL'}`);
  return allPass;
}
