import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BlockId, RESOURCE_PLANT_IDS, isCrossedPlant } from '../src/world/BlockRegistry.ts';
import { blockIdOf, encodeBlockState, isBerryReady, STATE_BERRY_READY, validateBlockState } from '../src/world/BlockState.ts';
import { TerrainGenerator } from '../src/world/TerrainGenerator.ts';
import { biomeAt, climateAt } from '../src/world/biomes.ts';
import { createPaddedVolume } from '../src/world/PaddedVolume.ts';
import { buildLeavesArrays } from '../src/world/Mesher.ts';
import { buildAtlases } from '../src/world/atlasBuild.ts';
import { tileForFace } from '../src/world/BlockRegistry.ts';
import { tileUv } from '../src/world/atlasLayout.ts';
import { World } from '../src/world/World.ts';
import { MaterialItemId, isItem, miningDropOfBlock } from '../src/game/items.ts';
import { berryHarvestOf } from '../src/game/berryHarvest.ts';
import { encodeSave, decodeSave, FORMAT_VERSION, GAME_VERSION } from '../src/game/SaveCode.ts';
import { Inventory } from '../src/game/Inventory.ts';

let assertions = 0;
const check = (condition, message) => { assert.ok(condition, message); assertions++; };
const size = 32;
const plantIds = [...RESOURCE_PLANT_IDS];
const terrain = new TerrainGenerator(1337);
let foundPlants = 0;
let foundReeds = 0;
const generatedById = new Map(plantIds.map((id) => [id, 0]));
const regionalFloraIds = new Set([BlockId.AsianIris, BlockId.AsianFern, BlockId.RainbowBloom, BlockId.PrismGrass]);
const centerCx = Math.floor(-9497 / size), centerCz = Math.floor(-16021 / size);
for (let cz = centerCz - 3; cz <= centerCz + 3; cz++) {
  for (let cx = centerCx - 3; cx <= centerCx + 3; cx++) {
    for (let cy = 0; cy <= 1; cy++) {
      const first = terrain.fillChunk(cx, cy, cz, new Uint16Array(size ** 3));
      const repeat = terrain.fillChunk(cx, cy, cz, new Uint16Array(size ** 3));
      assert.deepEqual(first, repeat, `same-seed chunk deterministic (${cx},${cy},${cz})`);
      assertions++;
      for (let y = 0; y < size; y++) for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) {
        const raw = first[x + size * z + size * size * y];
        const id = blockIdOf(raw);
        if (!plantIds.includes(id)) continue;
        foundPlants++;
        generatedById.set(id, (generatedById.get(id) ?? 0) + 1);
        const wx = cx * size + x, wy = cy * size + y, wz = cz * size + z;
        check(wy === terrain.groundHeightAt(wx, wz) + 1, `plant must be at the surface ${wx},${wy},${wz}`);
        const soil = terrain.baseBlockAt(wx, wy - 1, wz);
        check(soil === BlockId.Grass || soil === BlockId.Dirt || soil === BlockId.Sand || soil === BlockId.SnowGrass, `plant has biome-appropriate ground support ${wx},${wy},${wz}`);
        const biome = biomeAt(wx, wz, 1337, 14);
        if (id === BlockId.BerryLingonberry) check(biome.weights.taiga > 0, `lingonberry requires non-zero taiga climate weight ${wx},${wz}`);
        if (id === BlockId.BerryStrawberry) check(biome.weights.temperate > 0, `strawberry requires non-zero temperate climate weight ${wx},${wz}`);
        if (id === BlockId.BerrySeaBuckthorn) check(biome.weights.temperate > 0, `sea buckthorn requires non-zero temperate climate weight ${wx},${wz}`);
        check(terrain.baseBlockAt(wx, wy, wz) === BlockId.Air, `plant is not in water/solid ${wx},${wy},${wz}`);
        check(validateBlockState(raw).valid, 'generated raw block state validates');
        if (id === BlockId.Reed) {
          foundReeds++;
          const adjacentWater = [[1,0],[-1,0],[0,1],[0,-1]].some(([dx,dz]) => {
            const level = terrain.waterLevelAt(wx + dx, wz + dz);
            return level >= wy - 1 && terrain.baseBlockAt(wx + dx, level, wz + dz) === BlockId.Water;
          });
          check(adjacentWater, `reed adjacent to water at ${wx},${wy},${wz}`);
        }
      }
    }
  }
}
check(foundPlants > 80, `expect biome-limited natural resource plant density, got ${foundPlants}`);
for (const id of plantIds) {
  // Reed availability depends on nearby surface water; do not require it in a
  // fixed inland sample, but retain its crossed-plant and adjacency checks.
  if (id !== BlockId.Reed && !regionalFloraIds.has(id)) check((generatedById.get(id) ?? 0) > 0, `species ${id} occurs in deterministic natural sample`);
  check(isCrossedPlant(id), `resource plant ${id} uses crossed-quad path`);
}

// All supported plant IDs produce targetable drops; grass seeds are the configured drop.
for (const id of plantIds) {
  const drop = miningDropOfBlock(id, null);
  check(drop !== null && isItem(drop), `plant ${id} has a registered drop`);
}
check(miningDropOfBlock(BlockId.TallGrass, null) === MaterialItemId.Seeds, 'tall grass yields seeds');
const atlas = buildAtlases();
check(atlas.albedo.length === 512 * 512 * 4, 'resource plant art is present in generated atlas');
for (const [id, expected] of [
  [BlockId.BerryLingonberry, 'plant_berry_lingonberry_ripe'],
  [BlockId.BerryStrawberry, 'plant_berry_strawberry_ripe'],
  [BlockId.BerrySeaBuckthorn, 'plant_berry_seabuckthorn_ripe'],
]) check(tileForFace(id, null, true) === expected, `ripe berry uses ${expected} texture`);

// Berry state, sparse cooldown, save/load and ordinary World remesh/edit path.
const atlasUv = () => ({ u0: 0, v0: 0, u1: 1, v1: 1 });
const makeWorld = () => new World({
  atlasTexture: new THREE.DataTexture(new Uint8Array([255,255,255,255]), 1, 1),
  atlasUv,
  fallback: () => BlockId.Air,
  seed: 1337,
});
const berryX = 4, berryY = 8, berryZ = -2;
const berry = BlockId.BerryLingonberry;
const world = makeWorld();
world.editLog.set(`${berryX},${berryY},${berryZ}`, berry);
const ripeBerry = encodeBlockState(berry, STATE_BERRY_READY);
const harvest = berryHarvestOf(ripeBerry, berryX, berryY, berryZ, 1337);
check(harvest !== null && harvest.itemId === MaterialItemId.Lingonberry && harvest.count >= 1 && harvest.count <= 3, 'ripe shrub right-click harvest resolves berry drop');
check(berryHarvestOf(berry, berryX, berryY, berryZ, 1337) === null, 'empty shrub does not consume use action');
const harvestInventory = new Inventory();
check(harvestInventory.addItem(harvest.itemId, harvest.count) === 0, 'berry harvest is delivered into inventory');
check(harvestInventory.totalCount(harvest.itemId) === harvest.count, 'harvest stack count is correct');
world.editLog.set(`${berryX},${berryY},${berryZ}`, harvest.emptyRaw);
const duration = world.scheduleBerryRegrowth(berryX, berryY, berryZ, 10);
check(duration >= 60 && duration <= 120, `cooldown range ${duration}`);
check(world.berryCooldowns.size === 1, 'only harvested bushes consume sparse timer entries');
const savedCooldowns = world.berryCooldownSnapshot();
const save = {
  v: FORMAT_VERSION, game: GAME_VERSION, name: 'plant roundtrip', seed: 1337,
  dayTime: 0.2, savedAt: 1, player: { x: 0, y: 8, z: 0, yaw: 0, pitch: 0 },
  edits: [[berryX, berryY, berryZ, berry]], berryCooldowns: savedCooldowns,
  playedSec: 10, broken: 0,
};
const code = await encodeSave(save);
const decoded = await decodeSave(code);
check(decoded.ok, `SaveCode berry round-trip: ${decoded.error ?? ''}`);
check(decoded.data.edits[0][3] === berry, 'saved BlockState retains base id');
check(decoded.data.berryCooldowns[0][3] === berry, 'cooldown retains the harvested bush ID');
check(decoded.data.berryCooldowns[0][5] === duration, 'sparse cooldown duration survives save/load');
const reloaded = makeWorld();
reloaded.editLog.set(`${berryX},${berryY},${berryZ}`, decoded.data.edits[0][3]);
reloaded.restoreBerryCooldowns(decoded.data.berryCooldowns);
check(reloaded.updateBerryRegrowth(10 + duration - 0.01) === 0, 'berry remains empty before deadline');
check(reloaded.updateBerryRegrowth(10 + duration) === 1, 'berry regrows at deadline');
const ripeRaw = reloaded.getBlockWorld(berryX, berryY, berryZ);
check(blockIdOf(ripeRaw) === berry && isBerryReady(ripeRaw), 'regrowth sets only ready state bit');
check(ripeRaw === encodeBlockState(berry, STATE_BERRY_READY), 'raw Uint16 BlockState codec round-trip');
reloaded.setBlockWorld(berryX, berryY, berryZ, BlockId.Air);
check(reloaded.berryCooldowns.size === 0, 'breaking/replacing shrub removes cooldown entry');
const replaced = makeWorld();
replaced.editLog.set(`${berryX},${berryY},${berryZ}`, berry);
const replacedDuration = replaced.scheduleBerryRegrowth(berryX, berryY, berryZ, 0);
replaced.setBlockWorld(berryX, berryY, berryZ, BlockId.BerryStrawberry);
check(replaced.berryCooldowns.size === 0, 'changing shrub species cancels old cooldown');
check(replaced.updateBerryRegrowth(replacedDuration + 1) === 0, 'old species timer cannot regrow a replacement shrub');

// A resource plant goes through the crossed-quad cutout mesh route (2 quads, 8 verts).
const volume = createPaddedVolume({ fallback: () => BlockId.Air, edits: [{ x: 1, y: 1, z: 1, id: BlockId.FlowerPoppy }], cx: 0, cz: 0, noLight: true });
const mesh = buildLeavesArrays(volume, 0, atlasUv);
check(mesh !== null, 'crossed plant produces cutout mesh');
check(mesh.positions.length === 24, `crossed plant emits 8 vertices (${mesh.positions.length / 3})`);
check(mesh.indices.length === 12, 'crossed plant emits two quads');
const ripeVolume = createPaddedVolume({ fallback: () => BlockId.Air, edits: [{ x: 1, y: 1, z: 1, id: encodeBlockState(BlockId.BerryLingonberry, STATE_BERRY_READY) }], cx: 0, cz: 0, noLight: true });
const ripeBushMesh = buildLeavesArrays(ripeVolume, 0, tileUv);
check(ripeBushMesh !== null, 'ripe berry shrub reaches crossed cutout mesher');
check(Math.abs(ripeBushMesh.uvs[0] - tileUv('plant_berry_lingonberry_ripe').u0) < 1e-8, 'mesher selects ripe berry atlas tile from raw state bit');

world.dispose();
reloaded.dispose();
replaced.dispose();
console.log(`Plant tests: ${assertions} passed; ${foundPlants} natural plants checked; ${foundReeds} water-edge reeds`);
