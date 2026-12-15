import assert from 'node:assert/strict';
import { BlockId } from '../src/world/BlockRegistry';
import { FurnaceSystem, burnSeconds, createFurnaceState, tickFurnace, validFurnaceState, type FurnaceState } from '../src/game/Furnace';
import { MaterialItemId } from '../src/game/items';
import { decodeSave, encodeSave, type SaveData } from '../src/game/SaveCode';

let passed = 0;
const ok = (name: string, condition: unknown) => { assert.ok(condition, name); passed++; };
const eq = (name: string, actual: unknown, expected: unknown) => { assert.deepEqual(actual, expected, name); passed++; };
const stack = (id: number, count = 1) => ({ id, count, durability: 0 });

// Fuel durations differ and wood + coal are both accepted.
eq('coal burn time', burnSeconds(MaterialItemId.Coal), 8);
eq('log burn time', burnSeconds(BlockId.Log), 4);
eq('planks burn time', burnSeconds(BlockId.Planks), 2);
eq('non-fuel has zero burn time', burnSeconds(BlockId.Stone), 0);
ok('coal and wood have different durations', burnSeconds(MaterialItemId.Coal) !== burnSeconds(BlockId.Log));

// No input: do not consume fuel. No fuel: do not advance cooking progress.
const idle = createFurnaceState(); idle.fuel = stack(MaterialItemId.Coal, 1);
tickFurnace(idle, 2);
eq('fuel retained when there is no input', idle.fuel?.count, 1);
eq('idle machine does not ignite', idle.burnTime, 0);
const noFuel = createFurnaceState(); noFuel.input = stack(BlockId.IronOre, 1);
tickFurnace(noFuel, 2);
eq('no-fuel progress stays zero', noFuel.progress, 0);
eq('no-fuel input is retained', noFuel.input?.count, 1);

// Iron ore -> ingot; previewed smelt recipe completes and leaves expected fuel balance.
const iron = createFurnaceState(); iron.input = stack(BlockId.IronOre, 1); iron.fuel = stack(MaterialItemId.Coal, 1);
tickFurnace(iron, 2.5);
ok('partial progress is between 0 and 1', iron.progress > 0 && iron.progress < 1);
ok('fuel visibly burning during progress', iron.burnTime < iron.burnDuration && iron.burnTime > 0);
tickFurnace(iron, 2.5);
eq('iron input consumed', iron.input, null);
eq('iron ingot delivered to output', iron.output, stack(MaterialItemId.IronIngot, 1));
eq('coal remaining burn time is retained', iron.burnTime, 3);

// Wood fuel can continue a partially cooked recipe across fuel units.
const wood = createFurnaceState(); wood.input = stack(BlockId.CopperOre, 1); wood.fuel = stack(BlockId.Log, 2);
tickFurnace(wood, 5);
eq('copper ore becomes ingot using wood', wood.output, stack(MaterialItemId.CopperIngot, 1));
eq('one of two logs remains in fuel slot', wood.fuel?.count, 1);
eq('spent log has zero remaining burn', wood.burnTime, 0);

// Food cooking shares the same machine.
const food = createFurnaceState(); food.input = stack(MaterialItemId.RawMeat, 1); food.fuel = stack(BlockId.Planks, 2);
tickFurnace(food, 4);
eq('raw meat cooks into existing cooked item', food.output, stack(MaterialItemId.CookedMeat, 1));

// Full or incompatible output prevents consuming fuel or input.
const blocked = createFurnaceState(); blocked.input = stack(BlockId.IronOre, 1); blocked.fuel = stack(MaterialItemId.Coal, 1); blocked.output = stack(MaterialItemId.IronIngot, 64);
tickFurnace(blocked, 8);
eq('blocked output leaves input intact', blocked.input?.count, 1);
eq('blocked output does not take fuel', blocked.fuel?.count, 1);
eq('blocked output does not ignite', blocked.burnTime, 0);

// State validation and sparse persistence across manager recreation/chunk lifecycle.
const persisted = createFurnaceState();
persisted.input = stack(BlockId.IronOre, 1); persisted.fuel = stack(MaterialItemId.Coal, 2); persisted.progress = 0.35; persisted.burnTime = 2.8; persisted.burnDuration = 8;
ok('valid mid-smelt state passes validator', validFurnaceState(persisted));
const manager = new FurnaceSystem();
Object.assign(manager.getOrCreate(3, 20, 4), persisted);
const snapshot = manager.snapshot();
eq('sparse snapshot has one coordinate entry', snapshot.length, 1);
const reloadedManager = new FurnaceSystem(); reloadedManager.restore(snapshot);
eq('reloaded state preserves progress and fuel', reloadedManager.get(3, 20, 4), persisted);

// SaveCode signed round-trip; optional field keeps old saves compatible.
const save: SaveData = {
  v: 1, game: '0.0.1', name: 'Furnace QA', seed: 17, dayTime: 0.4, savedAt: 1,
  player: { x: 0, y: 30, z: 0, yaw: 0, pitch: 0 },
  edits: [[3, 20, 4, BlockId.Furnace]], berryCooldowns: [], furnaces: snapshot,
  playedSec: 5, broken: 0,
};
const code = await encodeSave(save);
const decoded = await decodeSave(code);
ok('SaveCode furnace round-trip decodes', decoded.ok && !!decoded.data);
eq('SaveCode furnace state round-trips exactly', decoded.data?.furnaces, snapshot);
const oldSave: SaveData = { ...save, furnaces: undefined };
ok('old save without furnace field remains readable', (await decodeSave(await encodeSave(oldSave))).ok);
const invalid = { ...save, furnaces: [[3, 20, 4, { ...persisted, progress: 2 }]] as unknown as SaveData['furnaces'] };
await assert.rejects(() => encodeSave(invalid)); passed++;

console.log(`furnace-test: ${passed} PASS, 0 FAIL`);
