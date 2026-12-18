import assert from 'node:assert/strict';
import * as THREE from 'three';
import { raycastVoxel } from '../src/engine/VoxelRaycaster';
import { BlockId, MAX_BLOCK_ID, getBlockDef, isKnownBlockId } from '../src/world/BlockRegistry';
import { blockIdOf, encodeBlockState, validateBlockState } from '../src/world/BlockState';
import { getItemDef, miningDropOfBlock, toolClassForBlock, ToolItemId } from '../src/game/items';
import { stationTypeForBlock } from '../src/game/Stations';

let passed = 0;
const ok = (name: string, condition: unknown) => { assert.ok(condition, name); passed++; };
const eq = (name: string, actual: unknown, expected: unknown) => { assert.deepEqual(actual, expected, name); passed++; };

const ids = [...new Set(Object.values(BlockId))];
ok('all BlockIds fit within the 15-bit raw-state ID field', ids.every((id) => Number.isInteger(id) && id >= 0 && id <= MAX_BLOCK_ID));
eq('append-only Workbench ID', BlockId.Workbench, 54);
eq('append-only Furnace ID', BlockId.Furnace, 55);
ok('both station IDs are registered and fit the 15-bit ID field', isKnownBlockId(BlockId.Workbench) && isKnownBlockId(BlockId.Furnace) && BlockId.Furnace <= 0x7fff);
for (const id of [BlockId.Workbench, BlockId.Furnace]) {
  const raw = encodeBlockState(id);
  eq(`state codec preserves station ${id}`, blockIdOf(raw), id);
  ok(`validator accepts station ${id}`, validateBlockState(raw).valid);
  ok(`registered visual definition ${id}`, !!getBlockDef(id).ruName);
  eq(`station item places its block ${id}`, getItemDef(id)?.blockId, id);
  eq(`station drops itself ${id}`, miningDropOfBlock(id, ToolItemId.WoodPickaxe), id);
}

eq('right-click Workbench resolves to 3×3 station', stationTypeForBlock(BlockId.Workbench), 'workbench');
eq('right-click Furnace resolves to furnace station', stationTypeForBlock(BlockId.Furnace), 'furnace');
eq('ordinary target does not intercept use', stationTypeForBlock(BlockId.Stone), null);
eq('empty/air target does not intercept use', stationTypeForBlock(BlockId.Air), null);
eq('empty berry shrub is not a station', stationTypeForBlock(BlockId.BerryLingonberry), null);
eq('workbench is axe-class block', toolClassForBlock(BlockId.Workbench), 'axe');
eq('furnace is pickaxe-class block', toolClassForBlock(BlockId.Furnace), 'pickaxe');
assert.throws(() => encodeBlockState(BlockId.Workbench, 0x8000));
passed++;
const frontHit = raycastVoxel(new THREE.Vector3(0.5, 0.5, 0.5), new THREE.Vector3(0, 0, 1), 8, (_x, _y, z) =>
  z === 2 ? BlockId.BerryLingonberry : z === 4 ? BlockId.Workbench : BlockId.Air,
);
eq('front interactive plant is the actual raycast target', frontHit?.z, 2);
eq('rear Workbench cannot intercept front target use', stationTypeForBlock(BlockId.BerryLingonberry), null);

console.log(`workbench-test: ${passed} PASS, 0 FAIL`);
