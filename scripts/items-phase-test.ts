import assert from 'node:assert/strict';
import { BlockId } from '../src/world/BlockRegistry';
import { ORE_DEFINITIONS } from '../src/world/oreDefinitions';
import {
  EquipmentItemId, ITEM_DEFS, MaterialItemId, ToolItemId, hasItemTag, isEquipment, maxDurabilityOf,
  miningDropOfBlock, breakTimeSeconds, toolClassForBlock, type ItemTag,
} from '../src/game/items';
import { Inventory, checkStack, makeStack } from '../src/game/Inventory';
import { healHealth, mitigateDamage, tryFireRangedWeapon } from '../src/game/Combat';
import { PlayerController } from '../src/engine/PlayerController';

let passed = 0;
const ok = (name: string, condition: unknown) => { assert.ok(condition, name); passed++; };
const requiredTags: ItemTag[] = ['planks','logs','stone_material','fuel','ore','berries','food','leather','iron_ingot','wood_tool','stone_tool','bronze_tool','iron_tool'];
for (const tag of requiredTags) ok(`tag present: ${tag}`, Object.values(ITEM_DEFS).some((d) => d.tags?.includes(tag)));

const tiers = [
  ['wood', 60, 2, ToolItemId.WoodPickaxe, ToolItemId.WoodAxe, ToolItemId.WoodShovel],
  ['stone', 132, 4, ToolItemId.StonePickaxe, ToolItemId.StoneAxe, ToolItemId.StoneShovel],
  ['bronze', 200, 5, ToolItemId.BronzePickaxe, ToolItemId.BronzeAxe, ToolItemId.BronzeShovel],
  ['iron', 250, 6, ToolItemId.IronPickaxe, ToolItemId.IronAxe, ToolItemId.IronShovel],
] as const;
for (const [tier,durability,speed,pick,axe,shovel] of tiers) for (const [id,cls] of [[pick,'pickaxe'],[axe,'axe'],[shovel,'shovel']] as const) {
  const def = ITEM_DEFS[id];
  ok(`${tier} ${cls} ItemDef`, def?.tool?.class === cls && def.tool.tier === tier && def.tool.speed === speed && def.tool.maxDurability === durability);
  ok(`${tier} ${cls} stack metadata`, makeStack(id).count === 1 && makeStack(id).durability === durability && isEquipment(id));
}
assert.ok(Math.abs(breakTimeSeconds(BlockId.Stone, ToolItemId.BronzePickaxe) - 0.48) < 1e-8); passed++;
ok('resolver routes stone→pickaxe', toolClassForBlock(BlockId.Stone) === 'pickaxe');
ok('resolver routes logs→axe', toolClassForBlock(BlockId.Log) === 'axe');
for (const id of [BlockId.Dirt,BlockId.Grass,BlockId.Sand,BlockId.Clay]) ok(`resolver routes ground ${id}→shovel`, toolClassForBlock(id) === 'shovel');

const copper = ORE_DEFINITIONS.find((o) => o.blockId === BlockId.CopperOre)!;
ok('copper ore refuses no tool / wrong tier', miningDropOfBlock(copper.blockId, null) === null && miningDropOfBlock(copper.blockId, ToolItemId.WoodPickaxe) === null);
ok('copper ore accepts stone pick', miningDropOfBlock(copper.blockId, ToolItemId.StonePickaxe) === copper.dropId);
const gold = ORE_DEFINITIONS.find((o) => o.blockId === BlockId.GoldOre)!;
ok('bronze cannot mine iron-tier gold', miningDropOfBlock(gold.blockId, ToolItemId.BronzePickaxe) === null);
ok('iron pick mines gold', miningDropOfBlock(gold.blockId, ToolItemId.IronPickaxe) === gold.dropId);

const materialIds = [MaterialItemId.CopperIngot,MaterialItemId.TinIngot,MaterialItemId.BronzeIngot,MaterialItemId.IronIngot,MaterialItemId.GoldIngot,
  BlockId.Planks,MaterialItemId.Stick,BlockId.Cobble,BlockId.Sand,MaterialItemId.Clay,MaterialItemId.Rope,MaterialItemId.Leather,MaterialItemId.RawMeat,
  MaterialItemId.Lingonberry,MaterialItemId.Strawberry,MaterialItemId.SeaBuckthorn,MaterialItemId.Mushroom,MaterialItemId.Seeds,MaterialItemId.Gunpowder,MaterialItemId.Bullet,MaterialItemId.Shot];
ok('all requested materials have ItemDefs', materialIds.every((id) => ITEM_DEFS[id]));
ok('materials have zero durability', materialIds.every((id) => !isEquipment(id) && makeStack(id,2).durability === 0));
ok('food healing values', ITEM_DEFS[MaterialItemId.RawMeat].food!.heal < ITEM_DEFS[MaterialItemId.CookedMeat].food!.heal && ITEM_DEFS[MaterialItemId.Mushroom].food!.heal < ITEM_DEFS[MaterialItemId.CookedMushroom].food!.heal);

const swords = [EquipmentItemId.WoodenSword,EquipmentItemId.StoneSword,EquipmentItemId.BronzeSword,EquipmentItemId.IronSword];
ok('four swords have melee damage and equipment durability', swords.every((id) => !!ITEM_DEFS[id].weapon && ITEM_DEFS[id].weapon!.meleeDamage > 0 && makeStack(id).durability === maxDurabilityOf(id)));
const armorDefs = Object.values(ITEM_DEFS).filter((d) => d.armor);
ok('twelve armor pieces cover four slots across leather, bronze, and iron', armorDefs.length === 12 && new Set(armorDefs.map((d) => d.armor!.slot)).size === 4
  && [EquipmentItemId.LeatherHelmet, EquipmentItemId.BronzeHelmet, EquipmentItemId.IronHelmet].every((id) => !!ITEM_DEFS[id]?.armor));
for (const [id, slot, defense, durability] of [
  [EquipmentItemId.BronzeHelmet, 'head', 1, 105],
  [EquipmentItemId.BronzeChestplate, 'chest', 4, 150],
  [EquipmentItemId.BronzeLeggings, 'legs', 3, 135],
  [EquipmentItemId.BronzeBoots, 'feet', 1, 115],
] as const) {
  ok(`bronze armor ${slot} stats and stack metadata`, ITEM_DEFS[id]?.armor?.slot === slot
    && ITEM_DEFS[id].armor.defense === defense && ITEM_DEFS[id].armor.maxDurability === durability
    && makeStack(id).count === 1 && makeStack(id).durability === durability);
}

const inventory = new Inventory();
inventory.addItem(EquipmentItemId.IronHelmet,1);
const helmet = inventory.hotbar[0]!; inventory.hotbar[0] = null;
inventory.slotClick('armor',0,helmet,'lmb');
ok('iron helmet fits head armor slot', inventory.armor[0]?.id === EquipmentItemId.IronHelmet);
ok('armor defense sum reads equipped pieces', inventory.getArmorDefense() === ITEM_DEFS[EquipmentItemId.IronHelmet].armor!.defense);
ok('equipment stack invariants', inventory.validate().length === 0 && checkStack(makeStack(EquipmentItemId.IronHelmet)) === null);
let armorWear = 0;
const fakePlayer = Object.create(PlayerController.prototype) as PlayerController;
Object.assign(fakePlayer, { health: 20, maxHealth: 20, armorDefenseProvider: () => 10, wearArmor: () => { armorWear++; }, onHealthChange: null });
const dealt = fakePlayer.applyDamage(10);
ok('Player.applyDamage uses armor mitigation', Math.abs(dealt - 6) < 1e-8 && fakePlayer.health === 14 && armorWear === 1);
ok('healing clamps to health pool', healHealth(18,20,9) === 20);

const musket = ITEM_DEFS[EquipmentItemId.FlintlockMusket].weapon!;
let state = { readyAt: 0, shotsFired: 0 };
const noAmmo = tryFireRangedWeapon(musket,state,0,()=>false);
ok('musket refuses no ammo', !noAmmo.fired);
const shot = tryFireRangedWeapon(musket,state,0,(id)=>id===MaterialItemId.Bullet);
ok('musket consumes bullet-kind ammo and starts 2s reload', shot.fired && shot.ammoItemId===MaterialItemId.Bullet && shot.state.readyAt===2 && shot.state.shotsFired===1);
const blocked = tryFireRangedWeapon(musket,shot.state,1.99,()=>true);
ok('musket cannot fire during reload', !blocked.fired);
const afterReload = tryFireRangedWeapon(musket,shot.state,2,()=>true);
ok('musket ready after 2s', afterReload.fired);
ok('shot pellets are not accepted as the musket ammo id', tryFireRangedWeapon(musket,state,0,(id)=>id===MaterialItemId.Shot).fired === false);

console.log(`items phase unit: ${passed} PASS`);
