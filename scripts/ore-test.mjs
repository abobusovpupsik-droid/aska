import assert from 'node:assert/strict';
import { BlockId, MAX_BLOCK_ID, getBlockDef } from '../src/world/BlockRegistry.ts';
import { PAINTERS } from '../src/world/tileArt.ts';
import { ORE_DEFINITIONS, ORE_BY_BLOCK } from '../src/world/oreDefinitions.ts';
import { TerrainGenerator, SEED } from '../src/world/TerrainGenerator.ts';
import { CHUNK_SIZE } from '../src/utils/constants.ts';
import { MaterialItemId, ToolItemId, isItem, miningDropOfBlock } from '../src/game/items.ts';

let checks = 0;
function check(name, condition) {
  checks++;
  assert.ok(condition, name);
  console.log(`✓ ${name}`);
}

const expected = [
  ['CoalOre', 5, 60], ['CopperOre', 10, 50], ['TinOre', 10, 50], ['IronOre', 15, 60],
  ['GoldOre', 25, 70], ['NiterOre', 15, 55], ['SulfurOre', 20, 60], ['RedstoneOre', 10, 45],
  ['LapisOre', 20, 55], ['DiamondOre', 40, 80], ['EmeraldOre', 40, 80],
];
check('ровно 11 ore definitions', ORE_DEFINITIONS.length === 11);
check('частоты руд нормализованы и оставляют резерв пустым cells', ORE_DEFINITIONS.reduce((sum, ore) => sum + ore.frequency, 0) <= 1 && ORE_DEFINITIONS.every((ore) => ore.frequency > 0));
for (const [key, minY, maxY] of expected) {
  const blockId = BlockId[key];
  const def = ORE_BY_BLOCK.get(blockId);
  check(`${key}: BlockId fits 15-bit state field and depth ${minY}–${maxY}`, blockId <= 0x7fff && def?.minDepth === minY && def?.maxDepth === maxY);
  check(`${key}: drop зарегистрирован как предмет`, Number.isInteger(def.dropId) && isItem(def.dropId));
  const tile = getBlockDef(blockId).tiles.side;
  check(`${key}: atlas painter ${tile} зарегистрирован`, typeof PAINTERS[tile] === 'function');
  const art = PAINTERS[tile]();
  check(`${key}: painter выдаёт RGBA/height 32×32`, art.rgba.length === 32 * 32 * 4 && art.height.length === 32 * 32);
}
check('MAX_BLOCK_ID reserves high state bit 15', MAX_BLOCK_ID === 0x7fff);
check('all base BlockIds fit in 15 bits', Math.max(...Object.values(BlockId)) <= 0x7fff);

const gen = new TerrainGenerator(SEED);
const tierTools = { wood: ToolItemId.WoodPickaxe, stone: ToolItemId.StonePickaxe, iron: ToolItemId.IronPickaxe };
const tierRank = { wood: 0, stone: 1, iron: 2 };
// Every deterministic vein is a unique connected path of 2–6 blocks.
for (let cx = -8; cx <= 8; cx++) {
  for (let cy = 0; cy <= 5; cy++) {
    const ore = gen.oreCellType(cx, cy, cx * 3);
    if (!ore) continue;
    const path = gen.oreCellPath(cx, cy, cx * 3);
    const keySet = new Set(path.map((p) => p.join(',')));
    check(`${ore.name}: жила содержит 2–6 уникальных блоков`, path.length >= 2 && path.length <= 6 && keySet.size === path.length);
    check(`${ore.name}: жила не пересекает соседние ore-cells`, path.every(([x, y, z]) => Math.abs(x - cx * 8) <= 2 && Math.abs(y - cy * 8) <= 2 && Math.abs(z - (cx * 3) * 8) <= 2));
    check(`${ore.name}: жила связна`, path.slice(1).every((p, i) => {
      const prev = path[i];
      return Math.abs(prev[0] - p[0]) + Math.abs(prev[1] - p[1]) + Math.abs(prev[2] - p[2]) === 1;
    }));
    check(`${ore.name}: геометрия жилы детерминирована`, JSON.stringify(path) === JSON.stringify(new TerrainGenerator(SEED).oreCellPath(cx, cy, cx * 3)));
  }
}

for (const ore of ORE_DEFINITIONS) {
  const needed = tierRank[ore.requiredTier];
  for (const [tier, rank] of Object.entries(tierRank)) {
    const result = miningDropOfBlock(ore.blockId, tierTools[tier]);
    check(`${ore.name}: ${tier} pickaxe ${rank < needed ? 'не' : ''} даёт drop`, rank < needed ? result === null : result === ore.dropId);
  }
  check(`${ore.name}: без кирки drop нет`, miningDropOfBlock(ore.blockId, null) === null);
  check(`${ore.name}: топор не выдаёт рудный drop`, miningDropOfBlock(ore.blockId, ToolItemId.WoodAxe) === null);
}
check('уголь падает именно предметом Coal', miningDropOfBlock(BlockId.CoalOre, ToolItemId.WoodPickaxe) === MaterialItemId.Coal);

// Search deterministic ore cells, then verify witnesses through the public terrain query.
// This avoids a giant brute-force scan while exercising the real surface/cave/stone guards.
const witnesses = new Map();
for (let cy = -1; cy <= 12 && witnesses.size < ORE_DEFINITIONS.length; cy++) {
  for (let cz = -200; cz <= 200 && witnesses.size < ORE_DEFINITIONS.length; cz++) {
    for (let cx = -200; cx <= 200 && witnesses.size < ORE_DEFINITIONS.length; cx++) {
      const ore = gen.oreCellType(cx, cy, cz);
      if (!ore || witnesses.has(ore.blockId)) continue;
      for (const [x, y, z] of gen.oreCellPath(cx, cy, cz)) {
        const depth = Math.floor(gen.groundHeightAt(x, z)) - y;
        if (depth < ore.minDepth || depth > ore.maxDepth) continue;
        if (gen.blockAt(x, y, z) === ore.blockId) {
          witnesses.set(ore.blockId, [x, y, z]);
          break;
        }
      }
    }
  }
}
for (const ore of ORE_DEFINITIONS) {
  check(`${ore.name}: реально генерируется в мире`, witnesses.has(ore.blockId));
  if (witnesses.has(ore.blockId)) {
    const [x, y, z] = witnesses.get(ore.blockId);
    const g2 = new TerrainGenerator(SEED);
    check(`${ore.name}: генерация детерминирована`, g2.blockAt(x, y, z) === ore.blockId);
    check(`${ore.name}: глубина в заданном диапазоне`, Math.floor(g2.heightAt(x, z)) - y >= ore.minDepth && Math.floor(g2.heightAt(x, z)) - y <= ore.maxDepth);
  }
}
check('один и тот же seed даёт одинаковый блок', gen.blockAt(17, 20, -31) === new TerrainGenerator(SEED).blockAt(17, 20, -31));

// Seeded seam witness: a sulfur vein crosses X=-64, exactly between adjacent chunks.
// y=0 is now reserved for the accepted, generated Bedrock layer (ID 99).
const boundaryChunkZ = -73;
const left = gen.fillChunk(-3, 0, boundaryChunkZ, new Uint16Array(CHUNK_SIZE ** 3));
const right = gen.fillChunk(-2, 0, boundaryChunkZ, new Uint16Array(CHUNK_SIZE ** 3));
const zWorld = -2336;
const zLocal = zWorld - (boundaryChunkZ * CHUNK_SIZE);
const y = 2;
const leftId = left[31 + CHUNK_SIZE * zLocal + CHUNK_SIZE * CHUNK_SIZE * y];
const rightId = right[0 + CHUNK_SIZE * zLocal + CHUNK_SIZE * CHUNK_SIZE * y];
check('жила не обрывается на границе чанков X=-64', leftId === BlockId.SulfurOre && rightId === BlockId.SulfurOre);
check('fillChunk seam совпадает с точечным запросом', leftId === gen.blockAt(-65, y, zWorld) && rightId === gen.blockAt(-64, y, zWorld));

console.log(`\nOre tests: ${checks} passed`);
