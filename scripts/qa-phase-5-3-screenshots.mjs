import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout } from 'node:timers';
import { createHash } from 'node:crypto';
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

const sceneResults = [];

for (const scene of requested) {
  console.log(`\n=== Capturing ${scene.file} ===`);
  console.log(`  Expected: x=${scene.x}, y=${scene.y}, z=${scene.z}, yaw=${scene.yaw.toFixed(3)}, pitch=${scene.pitch.toFixed(3)}`);

  // Offline witness
  let witness;
  try {
    witness = offlineWitness(scene);
    console.log(`  Witness OK: biome=${witness.biome}, plants=${Object.keys(witness.plants).join(',') || 'none'}, trees=${Object.keys(witness.species).join(',') || 'none'}`);
  } catch (e) {
    console.error(`  Witness FAILED: ${e.message}`);
    errors.add(`Witness failed for ${scene.file}: ${e.message}`);
  }

  // Build URL: drain=1 для ускорения загрузки чанков, radius=8 для покрытия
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
    drain: '1',
    radius: '8',
    _t: String(Date.now()),
  });
  const url = `http://localhost:${port}/index.html?autostart=1&${params}`;

  await page.goto(url, { waitUntil: 'load', timeout: 20000 });

  // 1. Ждём canvas в DOM
  try {
    await page.waitForFunction(() => document.querySelector('canvas') !== null, { timeout: 60000 });
    console.log(`  Canvas found in DOM`);
  } catch (e) {
    console.error(`  Canvas not found: ${e.message}`);
    errors.add(`Canvas not found for ${scene.file}: ${e.message}`);
    sceneResults.push({ file: scene.file, witness, error: 'canvas not found', hudPos: null, positionOk: false, screenshotOk: false });
    continue;
  }

  // 2. Ждём доступности хуков игры
  try {
    await page.waitForFunction(() => window.__askaSetCam !== undefined && window.__game !== undefined, { timeout: 30000 });
    console.log(`  Game hooks ready (__askaSetCam, __game)`);
  } catch (e) {
    console.error(`  Game hooks not available: ${e.message}`);
    errors.add(`Game hooks not available for ${scene.file}: ${e.message}`);
    sceneResults.push({ file: scene.file, witness, error: 'hooks not available', hudPos: null, positionOk: false, screenshotOk: false });
    continue;
  }

  // 3. Скрываем overlay и меню, если они есть
  const hideStatus = await page.evaluate(() => {
    const overlay = document.getElementById('lock-overlay');
    const menu = document.querySelector('.aska-menu');
    let hidden = [];
    if (overlay && !overlay.classList.contains('hidden')) { overlay.classList.add('hidden'); hidden.push('overlay'); }
    if (menu && menu.classList.contains('open')) { menu.classList.remove('open'); hidden.push('menu'); }
    return { hidden, overlayExists: !!overlay, menuExists: !!menu };
  });
  console.log(`  Overlay/menu: ${hideStatus.hidden.length ? 'hidden '+hideStatus.hidden.join(', ') : 'already hidden'} (overlay=${hideStatus.overlayExists}, menu=${hideStatus.menuExists})`);

  // 4. Телепорт + прогрев чанков
  await page.evaluate((pose) => {
    window.__askaSetCam(pose[0], pose[1], pose[2], pose[3], pose[4]);
  }, [scene.x, scene.y, scene.z, scene.yaw, scene.pitch]);
  console.log(`  Teleport sent to (${scene.x}, ${scene.y}, ${scene.z})`);

  // Прогрев: 480 тиков с рендером
  await page.evaluate(() => {
    if (window.__askaPump) { window.__askaPump(1 / 60, 480, true); }
  });
  console.log(`  Pumped 480 ticks`);

  // Читаем начальное кол-во чанков (было до телепорта)
  const initialChunks = await page.evaluate(() => {
    const game = window.__game;
    return game ? game.world.stats.chunks : 0;
  });
  console.log(`  Initial chunks: ${initialChunks}`);

  // 5. Ждём: HUD-координаты совпадают И чанков стало больше
  const expectedPos = { x: scene.x, z: scene.z };
  let positionOk = false;
  try {
    await page.waitForFunction((data) => {
      const { expected, initChunks } = data;
      const game = window.__game;
      if (!game) return false;

      const posEl = document.getElementById('pos');
      if (!posEl) return false;
      const text = posEl.textContent;
      // Формат: "x 600 · y 52 · z -2240"
      const match = text.match(/x\s+([\d.-]+)\s*·\s*y\s+([\d.-]+)\s*·\s*z\s+([\d.-]+)/);
      if (!match) return false;
      const px = parseFloat(match[1]);
      const py = parseFloat(match[2]);
      const pz = parseFloat(match[3]);

      const posOk = Math.abs(px - expected.x) < 1.5 && Math.abs(pz - expected.z) < 1.5;
      const chunksLoaded = game.world.stats.chunks;
      const chunksIncreased = chunksLoaded > initChunks;

      if (posOk && chunksIncreased) {
        console.log(`    [page] POS OK: "${text}" (exp x=${expected.x}, z=${expected.z}), chunks=${chunksLoaded} (was ${initChunks})`);
        return true;
      }
      if (posOk || chunksIncreased) {
        console.log(`    [page] waiting: posOk=${posOk} chunksIncreased=${chunksIncreased} pos="${text}" chunks=${chunksLoaded}`);
      }
      return false;
    }, { expected: expectedPos, initChunks: initialChunks }, { timeout: 120000 });
    positionOk = true;
    console.log(`  ✓ Position OK — HUD совпадает, чанки загружены`);
  } catch (e) {
    console.error(`  ✗ Position/timeout: ${e.message}`);
    errors.add(`Position mismatch for ${scene.file}: ${e.message}`);
  }

  // 7. Читаем финальное состояние для verification
  const verification = await page.evaluate(() => {
    const posEl = document.getElementById('pos');
    const overlay = document.getElementById('lock-overlay');
    const menu = document.querySelector('.aska-menu');
    const game = window.__game;

    let hudPos = 'no pos element';
    let posParsed = null;
    if (posEl) {
      hudPos = posEl.textContent;
      const m = hudPos.match(/x\s+([\d.-]+)\s*·\s*y\s+([\d.-]+)\s*·\s*z\s+([\d.-]+)/);
      if (m) posParsed = { x: parseFloat(m[1]), y: parseFloat(m[2]), z: parseFloat(m[3]) };
    }

    return {
      hudPos,
      posParsed,
      overlayHidden: overlay ? overlay.classList.contains('hidden') : 'no overlay',
      menuOpen: menu ? menu.classList.contains('open') : 'no menu',
      chunksReady: game ? game.streamingProgress?.ready ?? null : null,
      chunkQueue: game ? game.streamingProgress?.queue ?? null : null,
      chunksLoaded: game && game.world ? game.world.stats.chunks : null,
    };
  });
  console.log(`  HUD: ${verification.hudPos}`);
  console.log(`  Parsed: ${verification.posParsed ? `x=${verification.posParsed.x}, y=${verification.posParsed.y}, z=${verification.posParsed.z}` : 'FAILED'}`);
  console.log(`  Overlay hidden: ${verification.overlayHidden}, Menu open: ${verification.menuOpen}`);
  console.log(`  Chunks: ready=${verification.chunksReady}, queue=${verification.chunkQueue}, loaded=${verification.chunksLoaded} (initial was ${initialChunks})`);

  // 8. Снимаем скриншот
  let screenshotPath = path.join(outDir, scene.file);
  let screenshotOk = false;
  try {
    await page.screenshot({ path: screenshotPath, fullPage: false });
    console.log(`  ✓ Screenshot saved: ${scene.file}`);
    screenshotOk = true;
  } catch (e) {
    console.error(`  ✗ Screenshot failed: ${e.message}`);
    errors.add(`Screenshot failure for ${scene.file}: ${e.message}`);
    try { await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => {}); } catch {}
  }

  sceneResults.push({
    file: scene.file,
    witness,
    hudPos: verification.hudPos,
    posParsed: verification.posParsed,
    overlayHidden: verification.overlayHidden,
    menuOpen: verification.menuOpen,
    chunksLoaded: verification.chunksLoaded,
    chunkQueue: verification.chunkQueue,
    chunksReady: verification.chunksReady,
    positionOk,
    screenshotOk,
    initialChunks,
  });

  await delay(300);
}

// Проверка уникальности файлов (хэши)
console.log(`\n=== File uniqueness check ===`);
const hashMap = new Map();
for (const scene of requested) {
  const filePath = path.join(outDir, scene.file);
  try {
    const content = readFileSync(filePath);
    const hash = createHash('sha256').update(content).digest('hex').substring(0, 16);
    const size = content.length;
    if (!hashMap.has(hash)) hashMap.set(hash, []);
    hashMap.get(hash).push({ file: scene.file, size, hash });
  } catch (e) {
    console.error(`  Cannot hash ${scene.file}: ${e.message}`);
  }
}
const duplicateHashes = [...hashMap.entries()].filter(([h, files]) => files.length > 1);
if (duplicateHashes.length > 0) {
  console.error(`  ✗ DUPLICATE FILES FOUND:`);
  for (const [h, files] of duplicateHashes) {
    console.error(`    hash=${h}: ${files.map(f => `${f.file} (${f.size} bytes)`).join(', ')}`);
    errors.add(`Duplicate file hash ${h} for ${files.map(f => f.file).join(', ')}`);
  }
} else {
  console.log(`  ✓ All ${requested.length} screenshots have unique SHA-256 hashes`);
}

// Отчёт
const allErrors = [...errors];
writeFileSync(path.join(outDir, `capture-${chosen}.json`), JSON.stringify({
  group: chosen,
  seed,
  scenes: sceneResults,
  browserErrors: allErrors,
  fileHashCheck: {
    total: requested.length,
    uniqueHashes: hashMap.size,
    duplicates: duplicateHashes.length,
  },
}, null, 2));
console.log(`\nSaved capture-${chosen}.json (${allErrors.length} errors, ${hashMap.size} unique file hashes)`);

await page.close();
await context.close();
await browser.close();
await viteServer.close();
console.log('Done.');
