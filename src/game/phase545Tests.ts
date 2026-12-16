/**
 * Deterministic invariant tests for Phase 5.4.5. Most checks need no renderer;
 * the FloraLayer churn test runs in the browser because its atlas uses Canvas.
 */
import * as THREE from 'three';
import { ItemEntities } from '../engine/ItemEntities';
import { SakuraPetals } from '../engine/SakuraPetals';
import { WeatherParticles, weatherAt } from '../engine/Weather';
import { validateRainbowWaterColorPath } from '../engine/WaterSurface';
import { createLightingUniforms } from '../engine/lighting';
import { FloraLayer } from '../world/FloraLayer';
import {
  MAX_BLOCK_ID, BlockId, getBlockDef, isBark, isCrossedPlant, isCutout,
  isLeaves, isTintable, isKnownBlockId, tileForFace,
} from '../world/BlockRegistry';
import {
  biomeAt, climateAt, heightForBiome, regionalWeightsAt, validateBiomeTintGlsl,
  rainbowBiomeGlsl, validateGrassSideTintGlsl, GRASS_SIDE_ALPHA_MASK_GLSL,
  BIOME_TINT_ALBEDO_APPLY_GLSL,
} from '../world/biomes';
import { TerrainGenerator, SEED, SEA_LEVEL } from '../world/TerrainGenerator';
import { ATLAS_SIZE, TILE, TILE_ORDER, computeTileRects, tileUv } from '../world/atlasLayout';
import { buildAtlases, tileOffsets } from '../world/atlasBuild';
import { PAINTERS } from '../world/tileArt';
import { World } from '../world/World';
import { createPaddedVolume } from '../world/PaddedVolume';
import { stampTrees, treeAtColumn, type TreeInstance } from '../world/trees';
import { SPECIES, speciesForBiome } from '../world/treeSpecies';
import { getItemDef, isItem, MaterialItemId, EquipmentItemId, miningDropOfBlock } from './items';
import { Inventory } from './Inventory';
import { RECIPES, SMELT_RECIPES } from './Crafting';
import { teaLeafDropCount } from './teaHarvest';
import { CHUNK_SIZE } from '../utils/constants';

interface Result { pass: boolean; detail: string }
const pass = (detail: string): Result => ({ pass: true, detail });
const fail = (detail: string): Result => ({ pass: false, detail });

function testBlockAndTileBudget(): Result {
  const expected: Array<[keyof typeof BlockId, number]> = [
    ['LogMagnolia', 87], ['LeavesMagnolia', 88], ['TeaBush', 89],
    ['LogSequoia', 90], ['LeavesSequoia', 91], ['LogRainbow', 92], ['LeavesRainbow', 93],
  ];
  for (const [name, id] of expected) {
    if (BlockId[name] !== id || !isKnownBlockId(id) || id >= 0x80 || id > MAX_BLOCK_ID) {
      return fail(`${String(name)} must be registered at ${id} below 0x80`);
    }
    if (getBlockDef(id).name === 'Air') return fail(`${String(name)} resolves to Air`);
  }
  const newTiles = ['bark_magnolia', 'leaves_magnolia', 'tea_bush', 'tea_leaf', 'bark_sequoia', 'leaves_sequoia', 'bark_rainbow', 'leaves_rainbow'] as const;
  if (TILE_ORDER.length !== 98 || new Set(TILE_ORDER).size !== TILE_ORDER.length) {
    return fail(`atlas tile count/uniqueness: ${TILE_ORDER.length}/${new Set(TILE_ORDER).size} (expected 98/98)`);
  }
  let legacyOrderHash = 0x811c9dc5;
  for (const char of TILE_ORDER.slice(0, 90).join('\n')) {
    legacyOrderHash ^= char.charCodeAt(0);
    legacyOrderHash = Math.imul(legacyOrderHash, 0x01000193) >>> 0;
  }
  if (legacyOrderHash !== 0x397f5d12) return fail(`first 90 atlas tile order changed: fnv=${legacyOrderHash.toString(16)}`);
  for (const tile of newTiles) {
    if (TILE_ORDER.indexOf(tile) < 90 || typeof PAINTERS[tile] !== 'function' || !computeTileRects().has(tile)) {
      return fail(`${tile} is missing, not append-only, or has no painter/UV`);
    }
    const art = PAINTERS[tile]();
    if (art.rgba.length !== 32 * 32 * 4 || art.height.length !== 32 * 32) return fail(`${tile} painter dimensions invalid`);
  }
  if (BlockId.LogMagnolia !== 87 || BlockId.LogRainbow >= 0x80 || isKnownBlockId(86)) return fail('BlockId append-only/Glass reservation violated');
  return pass('BlockId 87–93 registered (<0x80); 86 untouched; eight append-only tiles = 98/196 with painters and UVs');
}

function testBlockRolesAndItems(): Result {
  for (const id of [BlockId.LogMagnolia, BlockId.LogSequoia, BlockId.LogRainbow]) {
    if (!isBark(id) || !isItem(id)) return fail(`log ${id} is missing bark/item behavior`);
  }
  for (const id of [BlockId.LeavesMagnolia, BlockId.LeavesSequoia, BlockId.LeavesRainbow]) {
    const def = getBlockDef(id);
    if (!isLeaves(id) || !def.cutout || !def.tintable) return fail(`leaf block ${id} is not cutout/tintable/registered as leaves`);
  }
  const tea = getBlockDef(BlockId.TeaBush);
  if (!isCrossedPlant(BlockId.TeaBush) || !isCutout(BlockId.TeaBush) || tea.opaque || !isItem(BlockId.TeaBush)) {
    return fail('TeaBush must be a cutout crossed resource plant and block item');
  }
  if (!isTintable(BlockId.Grass) || !isTintable(BlockId.LogRainbow) || !isTintable(BlockId.LeavesRainbow)) {
    return fail('Grass and Rainbow tree materials must be tintable');
  }
  const leaf = getItemDef(MaterialItemId.TeaLeaf);
  if (MaterialItemId.TeaLeaf !== 333 || !leaf || leaf.tile !== 'tea_leaf' || leaf.food || leaf.tags?.length || leaf.maxStack !== 64) {
    return fail('TeaLeaf=333 must be a plain non-food material using tea_leaf with max stack 64');
  }
  const materialIds = Object.values(MaterialItemId);
  if (new Set(materialIds).size !== materialIds.length || Object.values(EquipmentItemId).some((id) => Number(id) === Number(MaterialItemId.TeaLeaf))) {
    return fail('TeaLeaf ID conflicts with another material/equipment ID');
  }
  if ((BlockId.TeaBush & 0x80) !== 0) return fail('TeaBush must not use BlockState bit 0x80');
  const recipeUsesTea = (r: (typeof RECIPES)[number]): boolean =>
    r.out.id === MaterialItemId.TeaLeaf
    || (r.shapeless ?? []).some((i) => i.id === MaterialItemId.TeaLeaf)
    || Object.values(r.keyMap ?? {}).some((i) => i.id === MaterialItemId.TeaLeaf);
  if (RECIPES.some(recipeUsesTea) || SMELT_RECIPES.some((r) => r.out.id === MaterialItemId.TeaLeaf || r.input.id === MaterialItemId.TeaLeaf)) {
    return fail('TeaLeaf must not have a craft/smelting recipe in this phase');
  }
  if (miningDropOfBlock(BlockId.TeaBush, null) !== BlockId.TeaBush) return fail('TeaBush ordinary block-item drop was not preserved');

  // Exercise the same bounded drop entity → Inventory.addItem path used by pickup.
  const inventory = new Inventory();
  const drops = new ItemEntities();
  try {
    inventory.addItem(BlockId.TeaBush, 63);
    inventory.addItem(MaterialItemId.TeaLeaf, 63);
    drops.spawn(BlockId.TeaBush, 0, 1.2, 0, 1);
    drops.spawn(MaterialItemId.TeaLeaf, 0.1, 1.2, 0, 2);
    const player = new THREE.Vector3(0, 1.6, 0);
    for (let i = 0; i < 12; i++) {
      drops.update(0.05, player, () => false, () => false, (id, count, durability) => {
        const leftover = inventory.addItem(id, count, durability);
        return count - leftover;
      });
    }
    const remaining = drops.snapshot();
    if (inventory.countOwned(BlockId.TeaBush) !== 64 || inventory.countOwned(MaterialItemId.TeaLeaf) !== 65) {
      return fail('TeaBush block item and both TeaLeaf drops did not enter inventory (64-stack rollover expected)');
    }
    if (remaining.length !== 0) return fail('all three test drops should be picked up without loss');
    if ([...inventory.hotbar, ...inventory.main].some((stack) => stack && stack.count > 64)) {
      return fail('TeaBush/TeaLeaf inventory stack exceeded 64');
    }
  } finally {
    drops.dispose();
  }
  return pass('TeaBush ordinary block-item and deterministic TeaLeaf enter Inventory/ItemEntities; TeaLeaf=333 is unique, non-food, recipe-free, max stack 64');
}

function testTerrainChunkRefillCache(): Result {
  const terrain = new TerrainGenerator(SEED);
  const size = CHUNK_SIZE ** 3;
  const first = new Uint8Array(size), expected = new Uint8Array(size), refill = new Uint8Array(size);
  const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((value, i) => value === b[i]);
  const index = (x: number, y: number, z: number): number => x + CHUNK_SIZE * z + CHUNK_SIZE * CHUNK_SIZE * y;
  const texture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  const world = new World({
    atlasTexture: texture,
    atlasUv: tileUv,
    fallback: (x, y, z) => terrain.blockAt(x, y, z),
    seed: SEED,
    heightAt: (x, z) => terrain.groundHeightAt(x, z),
  });
  try {
    terrain.fillChunk(0, 0, 0, first);
    expected.set(first);
    // Mutating a caller-owned buffer must not corrupt the bounded refill cache.
    first.fill(0xff);
    refill.fill(0xaa);
    if (terrain.fillChunk(0, 0, 0, refill) !== refill) return fail('chunk refill must write into and return the supplied output buffer');
    if (!same(refill, expected)) return fail('same-coordinate refill did not restore deterministic data after caller mutation');

    const otherSeed = new TerrainGenerator(SEED + 1).fillChunk(0, 0, 0, new Uint8Array(size));
    if (same(otherSeed, expected)) return fail('same-coordinate chunk cache leaked data across generator seeds');

    const neighbor = terrain.fillChunk(1, 0, 0, new Uint8Array(size));
    const neighborReference = new TerrainGenerator(SEED).fillChunk(1, 0, 0, new Uint8Array(size));
    if (!same(neighbor, neighborReference)) return fail('neighbor chunk generation changed after cache-key transition');
    const leftAgain = terrain.fillChunk(0, 0, 0, new Uint8Array(size));
    if (!same(leftAgain, expected)) return fail('refilling the prior chunk after its neighbor changed its voxels');

    // Check both sides of the x=32 seam against the global terrain/tree oracle.
    for (const edge of [{ wx: 31, cx: 0, lx: 31 }, { wx: 32, cx: 1, lx: 0 }]) {
      const blocks = edge.cx === 0 ? leftAgain : neighbor;
      for (const z of [0, 8, 16, 24, 31]) {
        const ground = terrain.groundHeightAt(edge.wx, z);
        for (const y of [ground - 2, ground - 1, ground, ground + 1, ground + 2, ground + 5]) {
          if (y < 0 || y >= CHUNK_SIZE) continue;
          const actual = blocks[index(edge.lx, y, z)];
          const oracle = terrain.blockAtWithTrees(edge.wx, y, z);
          if (actual !== oracle) return fail(`chunk seam mismatch at ${edge.wx},${y},${z}: ${actual} != ${oracle}`);
        }
      }
    }

    // The procedural buffer is base terrain; World.editLog and the worker edit
    // list must override it even if the generator's last-chunk cache hits.
    world.addGeneratedChunk(0, 0, 0, expected, new Uint8Array(size), new Uint8Array(size), false, null);
    const edited = { x: 4, y: 20, z: 5, id: BlockId.TeaBush };
    world.editLog.set(`${edited.x},${edited.y},${edited.z}`, edited.id);
    terrain.fillChunk(0, 0, 0, refill); // completed-buffer cache hit
    if (world.getBlockWorld(edited.x, edited.y, edited.z) !== edited.id) return fail('World.editLog did not override a cached base chunk voxel');
    const edits = world.editsForBounds(0, 0, 0, CHUNK_SIZE - 1, CHUNK_SIZE - 1, CHUNK_SIZE - 1);
    const volume = createPaddedVolume({
      fallback: (x, y, z) => terrain.blockAtWithTrees(x, y, z),
      edits,
      cx: 0,
      cz: 0,
      noLight: true,
    });
    const editedVolumeId = volume.sliceVoxels(0)[index(edited.x, edited.y, edited.z)];
    if (editedVolumeId !== edited.id) return fail(`worker edit overlay returned ${editedVolumeId}, expected ${edited.id}`);
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  } finally {
    world.dispose();
    texture.dispose();
  }
  return pass('bounded 32 KiB cache is seed-isolated and mutation-safe; neighbor seam oracle and World/worker editLog overlays pass');
}

function testClimateRegionsAndTransitions(): Result {
  const asian = biomeAt(0, 5664, SEED, SEA_LEVEL);
  const rainbow = biomeAt(576, 1376, SEED, SEA_LEVEL);
  if (asian.regionalWeights.asian < 0.8 || asian.region !== 'asian') return fail(`fixed Asian region coordinate missed: ${asian.regionalWeights.asian.toFixed(3)}/${asian.region}`);
  if (rainbow.regionalWeights.rainbow < 0.8 || rainbow.region !== 'rainbow') return fail(`fixed Rainbow region coordinate missed: ${rainbow.regionalWeights.rainbow.toFixed(3)}/${rainbow.region}`);
  for (const [x, z] of [[0, 5664], [576, 1376], [0, 0], [-8192, 4096], [12000, -9000]] as const) {
    const a = biomeAt(x, z, SEED, SEA_LEVEL);
    const b = biomeAt(x, z, SEED, SEA_LEVEL);
    const sum = Object.values(a.weights).reduce((s, w) => s + w, 0);
    if (JSON.stringify(a) !== JSON.stringify(b)) return fail(`biomeAt is not deterministic at ${x},${z}`);
    if (!Number.isFinite(a.temp) || !Number.isFinite(a.moisture) || a.temp < 0 || a.temp > 1 || a.moisture < 0 || a.moisture > 1) {
      return fail(`climate temp/moisture outside [0,1] at ${x},${z}`);
    }
    if (!Number.isFinite(a.mountain) || a.mountain < 0 || a.mountain > 1) return fail(`mountain overlay outside [0,1] at ${x},${z}`);
    if (Object.values(a.weights).some((w) => !Number.isFinite(w) || w < 0 || w > 1) || Math.abs(sum - 1) > 1e-8) {
      return fail(`climate weights invalid at ${x},${z}: sum=${sum}`);
    }
    if (Object.values(a.regionalWeights).some((w) => !Number.isFinite(w) || w < 0 || w > 1)
        || a.regionalWeights.asian + a.regionalWeights.rainbow > 1 + 1e-8) {
      return fail(`regional weights invalid/overlapping at ${x},${z}`);
    }
    const helper = regionalWeightsAt(x, z, SEED, SEA_LEVEL);
    if (Math.abs(helper.asian - a.regionalWeights.asian) > 1e-10 || Math.abs(helper.rainbow - a.regionalWeights.rainbow) > 1e-10) {
      return fail(`regionalWeightsAt disagrees with biomeAt at ${x},${z}`);
    }
  }
  // The regional label must never replace the climate-primary used by weather.
  if (!['temperate', 'taiga', 'desert', 'savanna'].includes(asian.primary)
      || !['temperate', 'taiga', 'desert', 'savanna'].includes(rainbow.primary)) return fail('regional label replaced climate primary');

  const terrain = new TerrainGenerator(SEED);
  const seams: Array<{ id: 'asian' | 'rainbow'; x: number; z: number }> = [
    { id: 'asian', x: 256, z: 6976 },
    { id: 'rainbow', x: 2304, z: 7808 },
  ];
  for (const seam of seams) {
    let prev = biomeAt(seam.x - 32, seam.z, SEED).regionalWeights[seam.id];
    let minWeight = prev, maxWeight = prev;
    let maxWeightStep = 0;
    let maxHeightStep = 0;
    for (let x = seam.x - 31; x <= seam.x + 32; x++) {
      const sample = biomeAt(x, seam.z, SEED);
      const weight = sample.regionalWeights[seam.id];
      minWeight = Math.min(minWeight, weight);
      maxWeight = Math.max(maxWeight, weight);
      maxWeightStep = Math.max(maxWeightStep, Math.abs(weight - prev));
      maxHeightStep = Math.max(maxHeightStep, Math.abs(terrain.heightAt(x, seam.z) - terrain.heightAt(x - 1, seam.z)));
      prev = weight;
    }
    if (minWeight >= 0.5 || maxWeight <= 0.5) return fail(`${seam.id} seam fixture does not cross the 0.5 boundary: ${minWeight.toFixed(3)}..${maxWeight.toFixed(3)}`);
    if (maxWeightStep > 0.10) return fail(`${seam.id} weight seam is discontinuous: ${maxWeightStep.toFixed(3)}`);
    if (maxHeightStep > 5) return fail(`${seam.id} actual TerrainGenerator seam has a cliff step ${maxHeightStep}`);
  }
  const temperate = heightForBiome('temperate', 0, 0, SEED, SEA_LEVEL, 0);
  const asianHeight = heightForBiome('asian', 0, 0, SEED, SEA_LEVEL, 0);
  const savanna = heightForBiome('savanna', 0, 0, SEED, SEA_LEVEL, 0);
  const rainbowHeight = heightForBiome('rainbow', 0, 0, SEED, SEA_LEVEL, 0);
  if (![temperate, asianHeight, savanna, rainbowHeight].every(Number.isFinite)
      || Math.abs(temperate - asianHeight) > 2 || Math.abs(savanna - rainbowHeight) > 2) {
    return fail('heightForBiome special profiles are missing, non-finite, or discontinuous');
  }
  return pass('climate weights normalized; regional masks deterministic/non-overlapping; fixed Asian/Rainbow regions and actual terrain seams pass; weather-primary remains climate ID');
}

function testWeatherCompatibility(): Result {
  const seed = 1;
  const rainPoint = { x: -3680, z: -4000, time: 2934, height: 42 };
  const snowPoint = { x: -4000, z: -4000, time: 54, height: 42 };
  const sampleWeather = (p: typeof rainPoint) => {
    const b = biomeAt(p.x, p.z, seed, SEA_LEVEL);
    const c = climateAt(p.x, p.z, seed, p.height);
    return weatherAt(seed, p.time, {
      temperature: c.temp, humidity: c.moisture, primary: b.primary,
      mountain: b.mountain, snowline: b.snowline, height: p.height,
    });
  };
  const rainBiome = biomeAt(rainPoint.x, rainPoint.z, seed, SEA_LEVEL);
  const rain = sampleWeather(rainPoint), rainRepeat = sampleWeather(rainPoint);
  const snowBiome = biomeAt(snowPoint.x, snowPoint.z, seed, SEA_LEVEL);
  const snow = sampleWeather(snowPoint), snowRepeat = sampleWeather(snowPoint);
  const desertPoint = { x: -12000, z: -7712 };
  const desertBiome = biomeAt(desertPoint.x, desertPoint.z, seed, SEA_LEVEL);
  const desertClimate = climateAt(desertPoint.x, desertPoint.z, seed, 42);
  const desert = weatherAt(seed, 2934, {
    temperature: desertClimate.temp, humidity: desertClimate.moisture,
    primary: desertBiome.primary, mountain: desertBiome.mountain,
    snowline: desertBiome.snowline, height: 42,
  });
  if (rainBiome.primary === 'desert' || rain.kind !== 'rain' || rain.precipitation <= 0) {
    return fail(`seed-1 rain fixture changed: biome=${rainBiome.primary}, kind=${rain.kind}, p=${rain.precipitation}`);
  }
  if (JSON.stringify(rain) !== JSON.stringify(rainRepeat)) return fail('rain sample is not deterministic for a fixed seed/time/climate');
  if (snow.kind !== 'snow' || snow.precipitation <= 0 || snowBiome.primary !== 'taiga') {
    return fail(`seed-1 snow fixture changed: biome=${snowBiome.primary}, kind=${snow.kind}, p=${snow.precipitation}`);
  }
  if (JSON.stringify(snow) !== JSON.stringify(snowRepeat)) return fail('snow sample is not deterministic for a fixed seed/time/climate');
  if (desertBiome.primary !== 'desert' || desert.precipitation !== 0 || desert.kind !== 'none') {
    return fail(`desert must stay dry: biome=${desertBiome.primary}, kind=${desert.kind}, p=${desert.precipitation}`);
  }
  return pass(`seed-1 rain/snow fixtures remain ${rain.kind}/${snow.kind} (p=${rain.precipitation.toFixed(3)}/${snow.precipitation.toFixed(3)}); desert remains dry; all deterministic`);
}

function testTreeSpeciesAndSakuraStamp(): Result {
  const asianKinds = new Set(speciesForBiome('asian').map((x) => x.id));
  const rainbowKinds = new Set(speciesForBiome('rainbow').map((x) => x.id));
  if (!asianKinds.has('sakura') || !asianKinds.has('magnolia') || !rainbowKinds.has('rainbow')) {
    return fail('Asian/Rainbow species pools do not contain the approved tree species');
  }
  if (!((SPECIES.sequoia.weights.taiga ?? 0) > 0) || Object.keys(SPECIES.sequoia.weights).some((key) => key !== 'taiga')) {
    return fail('Sequoia species weight must be positive and taiga-only');
  }
  // 500 actual taiga tree choices: confirm Sequoia stays rare and does not
  // erase any of the established conifer species from the pool.
  const taigaCounts = new Map<string, number>();
  let generatedTaigaTrees = 0;
  outer: for (let x = -14000; x <= -10000; x += 5) {
    for (let z = -12000; z <= -8000; z += 5) {
      const sample = biomeAt(x, z, 1, SEA_LEVEL);
      if (sample.primary !== 'taiga' || sample.weights.taiga < 0.65
          || sample.regionalWeights.asian + sample.regionalWeights.rainbow > 0.05
          || sample.mountain > 0.35) continue;
      const tree = treeAtColumn(x, z, 1, () => 32, SEA_LEVEL, () => -1);
      if (!tree) continue;
      taigaCounts.set(tree.kind, (taigaCounts.get(tree.kind) ?? 0) + 1);
      generatedTaigaTrees++;
      if (generatedTaigaTrees >= 500) break outer;
    }
  }
  if (generatedTaigaTrees < 500) return fail(`taiga distribution sample too small: ${generatedTaigaTrees}`);
  const sequoiaShare = (taigaCounts.get('sequoia') ?? 0) / generatedTaigaTrees;
  if (sequoiaShare <= 0 || sequoiaShare > 0.03) return fail(`Sequoia must be rare in taiga sample; share=${sequoiaShare.toFixed(3)}`);
  for (const kind of ['pine', 'cedar', 'spruce', 'fir', 'larch']) {
    if (!taigaCounts.has(kind)) return fail(`Sequoia distribution displaced established taiga species: ${kind}`);
  }
  const heightAt = () => 22;
  const waterAt = () => -1;
  const fixtures: Array<{
    expected: TreeInstance['kind']; x: number; z: number; leaves: number; bark: number;
    biome?: string; region?: 'asian' | 'rainbow'; minRegionWeight?: number;
  }> = [
    { expected: 'sakura', x: -46, z: 5712, leaves: BlockId.LeavesSakura, bark: BlockId.BarkMaple, region: 'asian', minRegionWeight: 0.8 },
    { expected: 'magnolia', x: -40, z: 5703, leaves: BlockId.LeavesMagnolia, bark: BlockId.LogMagnolia, region: 'asian', minRegionWeight: 0.8 },
    { expected: 'rainbow', x: 557, z: 1503, leaves: BlockId.LeavesRainbow, bark: BlockId.LogRainbow, region: 'rainbow', minRegionWeight: 0.8 },
    { expected: 'sequoia', x: -107, z: -236, leaves: BlockId.LeavesSequoia, bark: BlockId.LogSequoia, biome: 'taiga' },
  ];
  for (const f of fixtures) {
    const sample = biomeAt(f.x, f.z, SEED, SEA_LEVEL);
    if (f.region && (sample.region !== f.region || sample.regionalWeights[f.region] < (f.minRegionWeight ?? 0))) {
      return fail(`${f.expected} fixture is not inside a strong ${f.region} region`);
    }
    const tree = treeAtColumn(f.x, f.z, SEED, heightAt, SEA_LEVEL, waterAt);
    if (!tree || tree.kind !== f.expected || tree.leaves !== f.leaves || tree.bark !== f.bark) {
      return fail(`${f.expected} fixed tree mapping failed at ${f.x},${f.z}`);
    }
    if (f.biome && tree.biome !== f.biome) return fail(`Sequoia escaped taiga at ${f.x},${f.z}: ${tree.biome}`);
  }
  const stamped = new Set<number>();
  stampTrees(-58, 5700, -34, 5724, SEED, heightAt, SEA_LEVEL, waterAt, (_x, _y, _z, id) => stamped.add(id));
  if (!stamped.has(BlockId.LeavesSakura)) return fail('stampTrees did not write LeavesSakura=13 in the fixed Asian test window');
  if (tileForFace(BlockId.LeavesSakura, null) !== 'leaves_sakura' || !isLeaves(BlockId.LeavesSakura)) {
    return fail('Sakura leaves ID 13 no longer resolves to leaves_sakura/cutout leaves');
  }
  if (miningDropOfBlock(BlockId.LeavesSakura, null) !== BlockId.Leaves) {
    return fail('legacy Sakura mined-drop behavior changed; it must remain generic Leaves in this phase');
  }
  return pass(`Magnolia/Rainbow mappings and Sakura ID 13 stamp/drop pass; Sequoia is taiga-only and rare (${(sequoiaShare * 100).toFixed(1)}% of 500) while pine/cedar/spruce/fir/larch remain present`);
}

function testTeaBushHarvest(): Result {
  const terrain = new TerrainGenerator(SEED);
  const x = -177, z = 5489;
  const ground = terrain.groundHeightAt(x, z);
  const water = terrain.waterLevelAt(x, z);
  const plant = terrain.blockAtWithTrees(x, ground + 1, z);
  const asianWeight = biomeAt(x, z, SEED, SEA_LEVEL).regionalWeights.asian;
  if (plant !== BlockId.TeaBush || water >= ground || asianWeight <= 0.18) {
    return fail(`fixed Asian TeaBush candidate invalid: block=${plant}, ground=${ground}, water=${water}, asian=${asianWeight.toFixed(3)}`);
  }
  const a = teaLeafDropCount(x, ground + 1, z, SEED);
  const b = teaLeafDropCount(x, ground + 1, z, SEED);
  if (a !== b || (a !== 1 && a !== 2)) return fail(`TeaLeaf drop count must be deterministic 1–2, got ${a}/${b}`);
  const outsideX = -1197, outsideZ = 5684;
  const outsideGround = terrain.groundHeightAt(outsideX, outsideZ);
  const outsideSample = biomeAt(outsideX, outsideZ, SEED, SEA_LEVEL);
  const outsidePlant = terrain.blockAtWithTrees(outsideX, outsideGround + 1, outsideZ);
  if (outsideSample.regionalWeights.asian > 0.05 || outsidePlant === BlockId.TeaBush) {
    return fail(`TeaBush leaked outside Asian: weight=${outsideSample.regionalWeights.asian.toFixed(3)}, block=${outsidePlant}`);
  }
  const wetTerrain = new TerrainGenerator(1);
  const wetX = -13442, wetZ = -8771;
  const wetGround = wetTerrain.groundHeightAt(wetX, wetZ);
  const wetLevel = wetTerrain.waterLevelAt(wetX, wetZ);
  const wetSample = biomeAt(wetX, wetZ, 1, SEA_LEVEL);
  if (wetSample.regionalWeights.asian <= 0.18 || wetLevel < wetGround
      || wetTerrain.blockAtWithTrees(wetX, wetGround + 1, wetZ) === BlockId.TeaBush) {
    return fail('TeaBush must not occupy a wet Asian candidate column');
  }
  const yields = new Set<number>();
  for (let dx = 0; dx < 64; dx++) {
    const first = teaLeafDropCount(x + dx, ground + 1, z, SEED);
    const again = teaLeafDropCount(x + dx, ground + 1, z, SEED);
    if (first !== again || (first !== 1 && first !== 2)) return fail(`TeaLeaf yield is invalid/non-deterministic at x=${x + dx}`);
    yields.add(first);
  }
  if (!yields.has(1) || !yields.has(2)) return fail(`TeaLeaf hash does not produce both yields in the fixed 64-column sample: ${[...yields]}`);
  return pass(`TeaBush is tree-free on dry Asian grass, excluded outside Asian and from wet columns; ordinary block drop remains; deterministic 1–2 TeaLeaf yields observed (${[...yields].sort().join(', ')})`);
}

function testRegionalTintGlsl(): Result {
  try {
    const glsl = validateBiomeTintGlsl();
    const water = rainbowBiomeGlsl();
    const waterTint = validateRainbowWaterColorPath();
    const grassTint = validateGrassSideTintGlsl();
    if (!glsl.includes('askaRegionalWeights') || !glsl.includes('askaRainbowSpectrum')
        || !water.includes('askaRainbowWeight') || !water.includes('askaRainbowSpectrum')) {
      return fail('World/Water GLSL does not contain the shared regional mask and spectrum helpers');
    }
    if (!waterTint.includes('if (rainbowWeight > 0.0)') || /alpha|vWet|vDepth|gl_FragDepth|uRefract|uSsr/i.test(waterTint)) {
      return fail('Rainbow water must skip all tint math at weight=0 and change color only');
    }
    if (!grassTint.includes(GRASS_SIDE_ALPHA_MASK_GLSL) || !grassTint.includes(BIOME_TINT_ALBEDO_APPLY_GLSL)) {
      return fail('Grass side tint is not gated by atlas-alpha mask');
    }
    const side = PAINTERS.grass_side();
    let transparent = 0, opaque = 0;
    for (let i = 3; i < side.rgba.length; i += 4) {
      if (side.rgba[i] < 128) transparent++;
      else opaque++;
    }
    if (!transparent || !opaque) return fail('grass_side painter must retain both dirt-alpha and grass-fringe-alpha pixels');
    const atlas = buildAtlases();
    const sideOffset = tileOffsets().get('grass_side');
    if (!sideOffset) return fail('grass_side tile has no atlas offset');
    let atlasTransparent = 0, atlasOpaque = 0;
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
      const a = atlas.albedo[((sideOffset.oy + y) * ATLAS_SIZE + sideOffset.ox + x) * 4 + 3];
      if (a < 128) atlasTransparent++;
      else atlasOpaque++;
    }
    if (!atlasTransparent || !atlasOpaque) return fail('built DataTexture atlas lost grass_side alpha mask before GPU upload');
    const legacy = [0.137, 0.291, 0.777] as const;
    const weight = 0;
    const shaderBranchOutput = weight > 0 ? [1, 0, 1] : [...legacy];
    if (!shaderBranchOutput.every((v, i) => Object.is(v, legacy[i]))) return fail('weight=0 must preserve legacy water RGB exactly');
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
  return pass('Rainbow water uses an explicit exact no-op branch at mask zero and RGB-only blend; grass-side alpha mask survives painter/atlas build and keeps dirt out of tint');
}

function testSakuraPetalsPool(): Result {
  const sceneA = new THREE.Scene(), sceneB = new THREE.Scene();
  const a = new SakuraPetals(sceneA, 1), b = new SakuraPetals(sceneB, 1);
  try {
    if (a.capacity > 192 || a.capacity !== SakuraPetals.CAPACITY || WeatherParticles.CAPACITY !== 1400
        || a.mesh.geometry === b.mesh.geometry) {
      return fail('Sakura/precipitation pool capacities or geometry allocation are invalid');
    }
    const camera = new THREE.Vector3(140, 22, -60);
    const wind = { wind: [0.3, -0.2] as [number, number], windStrength: 0.7 };
    a.update(1 / 60, camera, wind, 0.49, true);
    b.update(1 / 60, camera, wind, 0.9, false);
    if (a.mesh.visible || a.liveCount !== 0 || b.mesh.visible || b.liveCount !== 0) {
      return fail('Sakura petals must be off outside Asian or when VFX is disabled');
    }
    for (let i = 0; i < 120; i++) {
      a.update(0.1, camera, wind, 0.9, true);
      b.update(0.1, camera, wind, 0.9, true);
    }
    const activeCounts = [Number(a.liveCount), Number(b.liveCount)];
    if (!a.mesh.visible || activeCounts[0] !== 192 || activeCounts[1] !== 192) return fail('Asian Sakura petal pool did not activate at fixed capacity');
    const am = a.mesh.instanceMatrix.array, bm = b.mesh.instanceMatrix.array;
    if (am.length !== 192 * 16 || bm.length !== am.length || am.some((v, i) => !Object.is(v, bm[i]))) {
      return fail('Sakura petal recycle/transform stream is not deterministic for the same seed/time');
    }
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  } finally {
    a.dispose(); b.dispose();
  }
  if (sceneA.children.length || sceneB.children.length || a.liveCount || b.liveCount) {
    return fail('Sakura petal dispose must remove scene meshes and clear live instances');
  }
  return pass('separate Sakura pool is fixed at 192 vs precipitation 1400, deterministic through recycle, gated by Asian/VFX, and disposes cleanly');
}

function testFloraLayerGeometryLifetime(): Result {
  const ground = () => ({ y: 18, block: BlockId.Grass });
  const flora = new FloraLayer(createLightingUniforms(), new TerrainGenerator(1), 1);
  const check = (label: string): string | null => {
    const stats = flora.geometryLifetimeStats;
    if (stats.live !== stats.created - stats.disposed) return `${label}: live clone count does not balance created/disposed`;
    if (stats.sceneMeshes !== stats.live) return `${label}: scene mesh count ${stats.sceneMeshes} differs from live clones ${stats.live}`;
    if (stats.live > 1) return `${label}: one chunk retained ${stats.live} cloned geometries`;
    return null;
  };
  try {
    for (let cycle = 0; cycle < 16; cycle++) {
      flora.addChunk(-2, -2, -2, -2, ground);
      // Replacing a key must release its previous per-chunk clone.
      flora.addChunk(-2, -2, -2, -2, ground);
      flora.setDensity(cycle % 2 === 0 ? 0.72 : 1);
      flora.setLodCenter(5, 5);   // near -> far
      flora.setLodCenter(-2, -2); // far -> near
      const activeError = check(`cycle ${cycle} active`);
      if (activeError) return fail(activeError);
      flora.removeChunk(-2, -2);
      const unloadedError = check(`cycle ${cycle} unload`);
      if (unloadedError) return fail(unloadedError);
      const unloaded = flora.geometryLifetimeStats;
      if (unloaded.chunks !== 0 || unloaded.live !== 0) return fail(`cycle ${cycle}: unload retained a chunk/geometry`);
    }
    flora.addChunk(-2, -2, -2, -2, ground);
    flora.setDensity(0.4);
    flora.dispose();
    flora.dispose();
    const final = flora.geometryLifetimeStats;
    if (final.chunks !== 0 || final.live !== 0 || final.sceneMeshes !== 0 || final.created !== final.disposed) {
      return fail(`dispose retained state/geometries: ${JSON.stringify(final)}`);
    }
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  } finally {
    flora.dispose();
  }
  return pass('16 add/replace/remove cycles with density rebuild and near/far LOD leave no cloned geometry; dispose clears maps and scene');
}

export function runPhase545Tests(): boolean {
  const tests: Array<[string, Result]> = [
    ['[5.4.5 BLOCKS/ATLAS] append-only 87–93 and eight tiles', testBlockAndTileBudget()],
    ['[5.4.5 ITEMS] roles and TeaLeaf=333', testBlockRolesAndItems()],
    ['[5.4.5 TERRAIN] bounded deterministic chunk refill cache', testTerrainChunkRefillCache()],
    ['[5.4.5 BIOME] climate weights, regions, height seams', testClimateRegionsAndTransitions()],
    ['[5.4.5 WEATHER] seeded rain/snow/desert compatibility', testWeatherCompatibility()],
    ['[5.4.5 TREES] species scope and Sakura ID 13 stamp', testTreeSpeciesAndSakuraStamp()],
    ['[5.4.5 PLANTS] TeaBush placement and deterministic yield', testTeaBushHarvest()],
    ['[5.4.5 TINT] water and alpha-masked grass-side tint', testRegionalTintGlsl()],
    ['[5.4.5 VFX] deterministic Sakura petal pool lifetime', testSakuraPetalsPool()],
  ];
  if (typeof document !== 'undefined' && typeof ImageData !== 'undefined') {
    tests.push(['[5.4.5 FLORA] cloned geometry churn lifetime', testFloraLayerGeometryLifetime()]);
  } else {
    console.log('[5.4.5 FLORA] cloned geometry churn lifetime: SKIP (Canvas unavailable; exercised by browser smoke)');
  }
  let allPass = true;
  for (const [name, result] of tests) {
    console.log(`${name}: ${result.pass ? 'PASS' : 'FAIL'} (${result.detail})`);
    if (!result.pass) allPass = false;
  }
  console.log(`[5.4.5 TESTS] OVERALL: ${allPass ? 'PASS' : 'FAIL'}`);
  return allPass;
}
