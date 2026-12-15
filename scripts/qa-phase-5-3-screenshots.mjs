import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout } from 'node:timers';
import { TerrainGenerator } from '../src/world/TerrainGenerator.ts';
import { treeAtColumn } from '../src/world/trees.ts';
import { biomeAt } from '../src/world/biomes.ts';
import { blockIdOf } from '../src/world/BlockState.ts';
import { BlockId } from '../src/world/BlockRegistry.ts';
import { CHUNK_SIZE } from '../src/utils/constants.ts';
import { createServer } from 'vite';

const delay = (ms) => new Promise(r => setTimeout(r, ms));

const seed = 1;
const SCENES = {
  taigaSnow: { file: '01-taiga-snow-five-conifers.png', x: 600, z: -2240, y: 50, yaw: 0.5, pitch: -.50, fov: 60, tod: .50, precip: 0, description: 'Тайга с снегом: сосна, кедр, ель, пихта, лиственница — 5 хвойных', requiredBiome: 'taiga', kinds: ['pine','cedar','spruce','fir','larch'], snowCover: true },
  desertPure: { file: '02-desert-open-dunes.png', x: -2840, z: -3000, y: 30, yaw: 0, pitch: -.45, fov: 58, tod: .50, precip: 0, description: 'Открытая пустыня: дюны, песок, кактус — деревьев почти нет', requiredBiome: 'desert', plants: ['Cactus'] },
  savannaPure: { file: '03-savanna-baobab-saxaul-palm.png', x: 2208, z: -408, y: 22, yaw: 1.2, pitch: -.48, fov: 60, tod: .50, precip: 0, description: 'Саванна: баобаб, саксаул, пальма — 3 из 4 деревьев', requiredBiome: 'savanna', kinds: ['baobab','saxaul','palm'] },
  mountain: { file: '04-mountain-cliffs-snow-peaks.png', x: -2640, z: -3000, y: 55, yaw: 0.5, pitch: -.60, fov: 55, tod: .50, precip: 0, description: 'Горы: скалы, снег на вершинах', mountainMin: .60, snowCaps: true },
  forestTaiga: { file: '05-transition-forest-taiga.png', x: -2680, z: -3000, y: 30, yaw: -Math.PI/2, pitch: -.40, fov: 60, tod: .50, precip: 0, description: 'Переход лес → тайга', transition: ['temperate','taiga'] },
  forestSavanna: { file: '06-transition-forest-savanna.png', x: -2728, z: -3000, y: 30, yaw: -Math.PI/2, pitch: -.40, fov: 60, tod: .50, precip: 0, description: 'Переход лес → саванна', transition: ['temperate','savanna'] },
  river: { file: '07-river.png', x: -392, z: -3000, y: 16, yaw: 0, pitch: -.45, fov: 60, tod: .50, precip: 0, description: 'Естественная река', water: 'river' },
  lake: { file: '08-lake.png', x: -2128, z: -3000, y: 25, yaw: 0.5, pitch: -.55, fov: 60, tod: .50, precip: 0, description: 'Естественное озеро', water: 'lake' },
  caveOre: { file: '09-natural-cave-ore.png', x: -624, z: -3000, y: 5, yaw: Math.PI/2, pitch: -.70, fov: 60, tod: .50, precip: 0, description: 'Пещера и руда', caveOre: true },
};
const GROUPS = {
  '1-biomes': ['taigaSnow','desertPure','savannaPure'],
  '2-mountain': ['mountain'],
  '3-transitions': ['forestTaiga','forestSavanna'],
  '4-water-cave': ['river','lake','caveOre'],
  'all': ['taigaSnow','desertPure','savannaPure','mountain','forestTaiga','forestSavanna','river','lake','caveOre'],
};
const chosen = process.argv[2] ?? '1-biomes';
const sceneNames = GROUPS[chosen] ?? chosen.split(',');
const requested = sceneNames.map(name => SCENES[name]).filter(Boolean);
if (!requested.length) throw Error(`Choose group (${Object.keys(GROUPS).join('|')}) or scenes: ${Object.keys(SCENES).join(',')}`);

const outDir = path.resolve('docs/qa/phase-5-3'); mkdirSync(outDir, { recursive: true });
const terrain = new TerrainGenerator(seed);

function offlineWitness(scene) {
  const ccx = Math.floor(scene.x / CHUNK_SIZE), ccz = Math.floor(scene.z / CHUNK_SIZE);
  const minX = (ccx - 1) * CHUNK_SIZE, maxX = (ccx + 2) * CHUNK_SIZE - 1;
  const minZ = (ccz - 1) * CHUNK_SIZE, maxZ = (ccz + 2) * CHUNK_SIZE - 1;
  const species = new Map(), plants = new Map(), snowKinds = new Set();
  const snowLeafIds = new Set([BlockId.LeavesPineSnow,BlockId.LeavesCedarSnow,BlockId.LeavesSpruceSnow,BlockId.LeavesFirSnow,BlockId.LeavesLarchSnow]);
  for (let x = minX; x <= maxX; x++) for (let z = minZ; z <= maxZ; z++) {
    const tree = treeAtColumn(x, z, seed, (a,b)=>terrain.groundHeightAt(a,b), 14, (a,b)=>terrain.waterLevelAt(a,b));
    if (tree && !species.has(tree.kind)) species.set(tree.kind, {x,z,leaves:tree.leaves});
    if(tree&&snowLeafIds.has(tree.leaves))snowKinds.add(tree.kind);
    if (scene.plants || scene.caveOre) {
      const h = terrain.groundHeightAt(x, z);
      for (const y of [h - 1, h + 1]) {
        if (y < 0) continue;
        const id = blockIdOf(terrain.blockAtWithTrees(x, y, z));
        for (const plant of scene.plants ?? []) {
          if (id === BlockId[plant] && !plants.has(plant)) plants.set(plant, {x,y,z});
        }
      }
    }
  }
  const h = terrain.groundHeightAt(scene.x,scene.z), biome = biomeAt(scene.x,scene.z,seed,14);
  const result = { biome: biome.primary, weights: biome.weights, mountain: biome.mountain, snowline: biome.snowline, h, species:Object.fromEntries(species), plants:Object.fromEntries(plants) };
  if(scene.requiredBiome && biome.primary!==scene.requiredBiome)throw Error(`${scene.file}: expected ${scene.requiredBiome}, got ${biome.primary}`);
  if(scene.mountainMin!==undefined&&biome.mountain<scene.mountainMin)throw Error(`${scene.file}: mountain overlay ${biome.mountain.toFixed(2)} below ${scene.mountainMin}`);
  if(scene.transition&&scene.transition.some(id=>biome.weights[id]<.15))throw Error(`${scene.file}: transition weights too abrupt ${JSON.stringify(biome.weights)}`);
  if(scene.snowCover&&biome.snowline<.5)throw Error(`${scene.file}: taiga snowline absent`);
  if (scene.kinds) {
    const missing = scene.kinds.filter(kind => !species.has(kind));
    if (missing.length) throw Error(`${scene.file}: natural tree witness missing ${missing.join(', ')}`);
  }
  if (scene.plants) {
    const missing = scene.plants.filter(kind => !plants.has(kind));
    if (missing.length) throw Error(`${scene.file}: natural plant witness missing ${missing.join(', ')}`);
  }
  if (scene.snowCaps) {
    result.snowCappedKinds = [...snowKinds];
    if (!['spruce','fir'].every(kind=>result.snowCappedKinds.includes(kind)) || biome.snowline < .5) throw Error(`${scene.file}: snow-covered spruce/fir witness missing`);
  }
  if (scene.water) {
    const y = terrain.waterLevelAt(scene.x,scene.z), raw = terrain.blockAtWithTrees(scene.x,y,scene.z), id = blockIdOf(raw), rf=terrain.riverFactor(scene.x,scene.z);
    result.waterWitness = {x:scene.x,y,z:scene.z,id,riverFactor:rf};
    if (id !== BlockId.Water || (scene.water==='river' && rf < .6) || (scene.water==='lake' && rf > .2)) throw Error(`${scene.file}: natural water witness failed`);
  }
  if (scene.caveOre) {
    const caveY = scene.y;
    const oreY = scene.y - 5;
    result.caveOreWitness = {cave: terrain.blockAt(scene.x,caveY,scene.z),ore: terrain.blockAt(scene.x,oreY,scene.z),hit:[scene.x,caveY,scene.z]};
    if (result.caveOreWitness.cave !== BlockId.Air || result.caveOreWitness.ore !== BlockId.RedstoneOre) throw Error(`${scene.file}: terrain witness mismatch`);
  }
  return result;
}

// Start dev server
const viteServer = await createServer({
  root: '.',
  server: { port: 0, host: '0.0.0.0', strictPort: false },
});
await viteServer.listen();
const port = viteServer.httpServer?.address().port ?? 5173;
console.log(`Dev server on port ${port}`);

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
const page = await context.newPage();
const errors = new Set();
page.on('console', (msg) => { if (msg.type() === 'error') errors.add(msg.text()); });
page.on('pageerror', (err) => errors.add(err.message));

for (const scene of requested) {
  console.log(`Capturing ${scene.file}...`);
  try {
    const witness = offlineWitness(scene);
    console.log(`  Witness OK: biome=${witness.biome}, plants=${Object.keys(witness.plants).join(',') || 'none'}, trees=${Object.keys(witness.species).join(',') || 'none'}`);
  } catch (e) {
    console.error(`  Witness FAILED: ${e.message}`);
    errors.add(`Witness failed for ${scene.file}: ${e.message}`);
  }
  const params = new URLSearchParams({
    seed: String(seed),
    x: String(scene.x),
    z: String(scene.z),
    y: String(scene.y),
    yaw: String(scene.yaw),
    pitch: String(scene.pitch),
    fov: String(scene.fov),
    tod: String(scene.tod),
    precip: String(scene.precip),
    _t: String(Date.now()),
  });
  const url = `http://localhost:${port}/index.html?autostart=1&${params}`;
  await page.goto(url, { waitUntil: 'load', timeout: 20000 });
  await delay(15000);
  try {
    await page.waitForFunction(() => document.querySelector('canvas') !== null, { timeout: 60000 });
  } catch (e) {
    console.error(`  Canvas not found: ${e.message}`);
    errors.add(`Canvas not found for ${scene.file}: ${e.message}`);
  }
  let screenshotPath = path.join(outDir, scene.file);
  try {
    await page.screenshot({ path: screenshotPath, fullPage: false });
    console.log(`✓ ${scene.file}`);
  } catch (e) {
    console.error(`✗ ${scene.file}: ${e.message}`);
    errors.add(`Screenshot failure for ${scene.file}: ${e.message}`);
    await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => {});
  }
  await delay(300);
}

const allErrors = [...errors];
writeFileSync(path.join(outDir, `capture-${chosen}.json`), JSON.stringify({
  group: chosen,
  seed,
  scenes: requested.map(s => ({ file: s.file, witness: offlineWitness(s) })),
  browserErrors: allErrors,
}, null, 2));
console.log(`Saved capture-${chosen}.json (${allErrors.length} errors)`);

await page.close();
await context.close();
await browser.close();
await viteServer.close();
console.log('Done.');
