import { biomeAt } from '../src/world/biomes';
import { TerrainGenerator, SEA_LEVEL } from '../src/world/TerrainGenerator';
import { WORLD_HEIGHT } from '../src/utils/constants';
import { forEachTree, treeAtColumn } from '../src/world/trees';
import { BlockId } from '../src/world/BlockRegistry';
import { hash2D } from '../src/world/noise';

const seed = 1;
const terrain = new TerrainGenerator(seed);
const heightAt = (x: number, z: number) => terrain.groundHeightAt(x, z);
const waterAt = (x: number, z: number) => terrain.waterLevelAt(x, z);
const found: Record<string, unknown> = {
  sakura: null, magnolia: null, rainbowTree: null, sequoia: null, teaBush: null,
  rainbowWater: null, asianTransitionDry: null, rainbowTransitionDry: null, mountainDry: null, asianWet: null,
  temperatePlant: null, taigaBerry: null, taigaMushroom: null, desertCactus: null,
  desertDryGrass: null, desertDeadBush: null, savannaPlant: null, reed: null,
};

function findTree(
  key: string,
  box: { x0: number; x1: number; z0: number; z1: number },
  accept: (sample: ReturnType<typeof biomeAt>) => boolean,
  kind: string,
): void {
  outer: for (let x = box.x0; x <= box.x1; x += 2) {
    for (let z = box.z0; z <= box.z1; z += 2) {
      const sample = biomeAt(x, z, seed, SEA_LEVEL);
      if (!accept(sample) || hash2D(x, z, seed ^ 0x9e3779b9) > 0.030) continue;
      const candidate = treeAtColumn(x, z, seed, heightAt, SEA_LEVEL, waterAt);
      if (!candidate || candidate.kind !== kind) continue;
      const placedTrees: typeof candidate[] = [];
      forEachTree(x, z, x + 1, z + 1, seed, heightAt, SEA_LEVEL, waterAt, (tree) => {
        if (tree.x === x && tree.z === z && tree.kind === kind) placedTrees.push(tree);
      });
      const placed = placedTrees[0];
      if (!placed) continue;
      found[key] = {
        x, z, treeX: placed.x, treeZ: placed.z, baseY: placed.baseY, ground: heightAt(x, z),
        primary: sample.primary, asianWeight: sample.regionalWeights.asian,
        rainbowWeight: sample.regionalWeights.rainbow, mountain: sample.mountain,
        kind: placed.kind, leaves: placed.leaves, bark: placed.bark,
      };
      break outer;
    }
  }
}

// Search near the core candidates already recorded in the step-0 coordinate set.
findTree('sakura', { x0: -13000, x1: -11000, z0: -10760, z1: -8760 },
  (s) => s.regionalWeights.asian >= 0.72 && s.mountain < 0.35, 'sakura');
findTree('magnolia', { x0: -13000, x1: -11000, z0: -10760, z1: -8760 },
  (s) => s.regionalWeights.asian >= 0.72 && s.mountain < 0.35, 'magnolia');
findTree('rainbowTree', { x0: -13000, x1: -11000, z0: -584, z1: 1416 },
  (s) => s.regionalWeights.rainbow >= 0.72 && s.mountain < 0.35, 'rainbow');
findTree('sequoia', { x0: -13000, x1: -11000, z0: -11784, z1: -9784 },
  (s) => s.primary === 'taiga' && s.weights.taiga >= 0.65
    && s.regionalWeights.asian + s.regionalWeights.rainbow < 0.05 && s.mountain < 0.35, 'sequoia');

// TeaBush is cell-based (one candidate per 6x6 cell); verify the final tree-aware block.
outerTea: for (let cx = Math.floor(-13500 / 6); cx <= Math.floor(-10500 / 6); cx++) {
  for (let cz = Math.floor(-11260 / 6); cz <= Math.floor(-8260 / 6); cz++) {
    const x = cx * 6 + Math.floor(hash2D(cx, cz, seed ^ 0x51a7) * 6);
    const z = cz * 6 + Math.floor(hash2D(cx, cz, seed ^ 0x2e19) * 6);
    const sample = biomeAt(x, z, seed, SEA_LEVEL);
    if (sample.regionalWeights.asian <= 0.18 || sample.mountain >= 0.42) continue;
    const ground = heightAt(x, z);
    if (ground <= SEA_LEVEL + 1 || ground >= WORLD_HEIGHT - 2 || waterAt(x, z) >= ground) continue;
    if (hash2D(cx, cz, seed ^ 0x7b31) >= 0.48 * sample.regionalWeights.asian) continue;
    if (terrain.baseBlockAt(x, ground, z) !== BlockId.Grass) continue;
    if (terrain.blockAtWithTrees(x, ground + 1, z) !== BlockId.TeaBush) continue;
    found.teaBush = {
      x, z, ground, water: waterAt(x, z), asianWeight: sample.regionalWeights.asian,
      primary: sample.primary, block: BlockId.TeaBush, treeAwareBlock: terrain.blockAtWithTrees(x, ground + 1, z),
    };
    break outerTea;
  }
}

// Wet Asian negative control: no TeaBush may occupy an at/under-water column.
let asianWetBest = -1;
for (let cx = Math.floor(-13500 / 6); cx <= Math.floor(-10500 / 6); cx++) {
  for (let cz = Math.floor(-11260 / 6); cz <= Math.floor(-8260 / 6); cz++) {
    const x = cx * 6 + Math.floor(hash2D(cx, cz, seed ^ 0x51a7) * 6);
    const z = cz * 6 + Math.floor(hash2D(cx, cz, seed ^ 0x2e19) * 6);
    const sample = biomeAt(x, z, seed, SEA_LEVEL);
    if (sample.regionalWeights.asian <= 0.18 || sample.mountain >= 0.42) continue;
    const ground = heightAt(x, z), water = waterAt(x, z);
    if (ground <= SEA_LEVEL + 1 || water < ground || sample.regionalWeights.asian <= asianWetBest) continue;
    asianWetBest = sample.regionalWeights.asian;
    found.asianWet = {
      x, z, ground, water, asianWeight: sample.regionalWeights.asian,
      blockAboveGround: terrain.blockAtWithTrees(x, ground + 1, z),
    };
  }
}

// Additional generated old-biome resource-plant fixtures for visual/regression QA.
function findPlant(
  key: string,
  centerX: number,
  centerZ: number,
  radius: number,
  accept: (sample: ReturnType<typeof biomeAt>) => boolean,
  targetIds: number[],
): void {
  outer: for (let cx = Math.floor((centerX - radius) / 6); cx <= Math.floor((centerX + radius) / 6); cx++) {
    for (let cz = Math.floor((centerZ - radius) / 6); cz <= Math.floor((centerZ + radius) / 6); cz++) {
      const x = cx * 6 + Math.floor(hash2D(cx, cz, seed ^ 0x51a7) * 6);
      const z = cz * 6 + Math.floor(hash2D(cx, cz, seed ^ 0x2e19) * 6);
      const sample = biomeAt(x, z, seed, SEA_LEVEL);
      if (!accept(sample)) continue;
      const ground = heightAt(x, z);
      const water = waterAt(x, z);
      if (ground <= SEA_LEVEL + 1 || water >= ground) continue;
      const id = terrain.blockAtWithTrees(x, ground + 1, z);
      if (!targetIds.includes(id)) continue;
      found[key] = { x, z, ground, water, block: id, primary: sample.primary, weights: sample.weights };
      break outer;
    }
  }
}
const noSpecial = (s: ReturnType<typeof biomeAt>) => s.regionalWeights.asian + s.regionalWeights.rainbow < 0.05;
findPlant('temperatePlant', -12000, -10144, 900,
  (s) => s.weights.temperate >= 0.8 && noSpecial(s),
  [BlockId.BerryStrawberry, BlockId.BerrySeaBuckthorn, BlockId.FlowerPoppy, BlockId.FlowerDandelion, BlockId.FlowerChamomile, BlockId.FlowerCornflower, BlockId.MushroomBrown, BlockId.MushroomRed, BlockId.TallGrass]);
findPlant('taigaBerry', -12000, -10784, 1100,
  (s) => s.weights.taiga >= 0.65 && noSpecial(s), [BlockId.BerryLingonberry]);
findPlant('taigaMushroom', -12000, -10784, 1100,
  (s) => s.weights.taiga >= 0.65 && noSpecial(s), [BlockId.MushroomBrown, BlockId.MushroomRed]);
findPlant('desertCactus', -12000, -7712, 1600,
  (s) => s.weights.desert >= 0.8, [BlockId.Cactus]);
findPlant('desertDryGrass', -13298, -7758, 320,
  (s) => s.weights.desert >= 0.8, [BlockId.DryGrass]);
findPlant('desertDeadBush', -12000, -7712, 1600,
  (s) => s.weights.desert >= 0.8, [BlockId.DeadBush]);
findPlant('savannaPlant', -8672, -7584, 1400,
  (s) => s.weights.savanna >= 0.60 && noSpecial(s), [BlockId.DeadBush, BlockId.DryGrass, BlockId.FlowerPoppy]);
findPlant('reed', 1448, -1600, 3000, () => true, [BlockId.Reed]);

// Find the strongest actual water column inside a Rainbow region, not just a wet-level candidate.
let rainbowWaterBest = 0;
for (let z = -2400; z <= 3200; z += 8) {
  for (let x = -14500; x <= -9500; x += 8) {
    const sample = biomeAt(x, z, seed, SEA_LEVEL);
    if (sample.regionalWeights.rainbow <= rainbowWaterBest || sample.regionalWeights.rainbow < 0.55) continue;
    const ground = heightAt(x, z);
    const water = waterAt(x, z);
    if (water <= ground || terrain.blockAtWithTrees(x, water, z) !== BlockId.Water) continue;
    rainbowWaterBest = sample.regionalWeights.rainbow;
    found.rainbowWater = {
      x, z, ground, water, riverFactor: terrain.riverFactor(x, z),
      rainbowWeight: sample.regionalWeights.rainbow, primary: sample.primary,
      waterBlock: terrain.blockAtWithTrees(x, water, z),
    };
  }
}

// Cleaner in-game viewpoints for both 0.5 regional boundaries (dry land, low mountain overlay).
const transitions: Record<string, { error: number; x: number; z: number; weight: number; ground: number; water: number } | null> = {
  asianTransitionDry: null, rainbowTransitionDry: null,
};
for (let x = -12000; x <= 12000; x += 64) {
  for (let z = -12000; z <= 12000; z += 64) {
    const sample = biomeAt(x, z, seed, SEA_LEVEL);
    if (sample.mountain >= 0.25) continue;
    for (const id of ['asian', 'rainbow'] as const) {
      const weight = sample.regionalWeights[id];
      if (weight < 0.40 || weight > 0.60) continue;
      const current = transitions[`${id}TransitionDry`];
      const error = Math.abs(weight - 0.5);
      if (current && error >= current.error) continue;
      const ground = heightAt(x, z), water = waterAt(x, z);
      if (ground <= SEA_LEVEL + 2 || water >= ground) continue;
      transitions[`${id}TransitionDry`] = { error, x, z, weight, ground, water };
    }
  }
}
Object.assign(found, transitions);

// Highest dry mountain overlay suitable for a terrain screenshot.
let mountainScore = -1;
for (let x = -15000; x <= -9000; x += 32) {
  for (let z = -14500; z <= -8500; z += 32) {
    const sample = biomeAt(x, z, seed, SEA_LEVEL);
    if (sample.mountain < 0.75) continue;
    const ground = heightAt(x, z), water = waterAt(x, z);
    if (ground <= SEA_LEVEL + 2 || water >= ground) continue;
    const score = sample.mountain + 0.1 * Math.min(1, (ground - SEA_LEVEL) / 30);
    if (score <= mountainScore) continue;
    mountainScore = score;
    found.mountainDry = {
      x, z, ground, water, mountain: sample.mountain, primary: sample.primary,
      asianWeight: sample.regionalWeights.asian, rainbowWeight: sample.regionalWeights.rainbow,
    };
  }
}

console.log(JSON.stringify({ seed, search: 'tree grid step 2; resource-plant 6x6 candidate cells; Rainbow water grid step 8; dry transitions grid step 64; dry mountain grid step 32', features: found }, null, 2));
