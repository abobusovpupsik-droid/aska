import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { TerrainGenerator } from '../src/world/TerrainGenerator.ts';
import { BlockId, getBlockDef } from '../src/world/BlockRegistry.ts';
import { biomeAt, CLIMATE, mountainPotentialAt, snowlineElevation, valueNoise2D } from '../src/world/biomes.ts';

const root = process.cwd();
const seed = 1, x = 26, z = 84;
const terrain = new TerrainGenerator(seed);
const y = terrain.groundHeightAt(x, z);
const blockId = terrain.baseBlockAt(x, y, z);
const biome = biomeAt(x, z, seed);

// Derive the final overlay weight independently from mountainPotentialAt and
// biomeAt: recompute the two seeded domain warps, final value-noise field, and
// smoothstep interval from CLIMATE constants.
const frequency = CLIMATE.warpFreq * 0.72;
const warpX = (valueNoise2D(x * frequency + 90.2, z * frequency + 31.4, seed + 305) * 2 - 1) * 45;
const warpZ = (valueNoise2D(x * frequency - 44.8, z * frequency + 72.6, seed + 401) * 2 - 1) * 45;
const rawField = valueNoise2D((x + warpX) * 0.0030, (z + warpZ) * 0.0030, seed + 503);
const t = Math.max(0, Math.min(1, (rawField - 0.43) / (0.69 - 0.43)));
const formulaWeight = t * t * (3 - 2 * t);
const directFunctionWeight = mountainPotentialAt(x, z, seed);

const surfaceCounts = {};
for (let sx = 20; sx <= 32; sx++) for (let sz = 78; sz <= 90; sz++) {
  const sy = terrain.groundHeightAt(sx, sz);
  const id = terrain.baseBlockAt(sx, sy, sz);
  const name = getBlockDef(id).name;
  surfaceCounts[name] = (surfaceCounts[name] ?? 0) + 1;
}

const capturePath = path.join(root, 'docs/qa/phase-5-4-6/screenshots/capture-report.json');
const captureReport = JSON.parse(readFileSync(capturePath, 'utf8'));
const screenshot09 = captureReport.screenshots.find((entry) => entry.file.endsWith('09-tnt-water-surface-blast.png'));
assert.ok(screenshot09, 'fresh screenshot 09 must be present in capture report');
const pngBytes = readFileSync(path.join(root, 'docs/qa/phase-5-4-6', screenshot09.file));
const pngHash = createHash('sha256').update(pngBytes).digest('hex');
assert.equal(pngHash, screenshot09.sha256, 'screenshot 09 bytes match reported SHA-256');

assert.equal(blockId, BlockId.Snow, 'seed-1 surface below screenshot camera is natural Snow ID 75');
assert.equal(getBlockDef(blockId).name, 'Snow');
assert.equal(biome.primary, 'temperate');
assert.ok(biome.mountain > 0.2, 'surface qualifies for the mountain overlay cap');
assert.ok(y >= snowlineElevation(biome.snowline), 'surface lies at or above the computed snowline');
assert.ok(Math.abs(formulaWeight - directFunctionWeight) < 1e-12, 'formula and exported mountain-potential helper agree');
assert.ok(Math.abs(formulaWeight - biome.mountain) < 1e-12, 'formula and biome sample agree');
assert.deepEqual({ Snow: surfaceCounts.Snow, Stone: surfaceCounts.Stone }, { Snow: 120, Stone: 49 });
assert.equal(surfaceCounts.Snow + surfaceCounts.Stone, 169);

const waterSurface = screenshot09.notes?.whiteForegroundSurface?.sample
  ? screenshot09.notes.whiteForegroundSurface
  : captureReport.stageG?.waterBlast?.whiteForegroundSurface;
assert.equal(waterSurface?.sample?.blockId, BlockId.Snow, 'capture report classifies the same surface sample');
assert.equal(waterSurface?.sample?.mountainWeight, formulaWeight, 'capture report mountainWeight is independently verified');
assert.equal(waterSurface?.waterFixtureStampedPlatform, false, 'the water blast itself does not stamp a deck at the sampled mountain surface');

const report = {
  phase: '5.4.6 Stage G screenshot 09 surface verification',
  userLocalDate: '2026-12-07',
  status: 'PASS: natural seed-1 mountain snow; mountainWeight independently derived and matches capture report',
  screenshot: { file: screenshot09.file, sha256: pngHash, viewport: screenshot09.viewport, camera: screenshot09.coordinates.camera },
  sample: {
    seed, x, y, z, blockId, block: getBlockDef(blockId).name,
    primaryBiome: biome.primary, mountainWeight: biome.mountain, snowline: biome.snowline,
    snowlineElevation: snowlineElevation(biome.snowline),
  },
  mountainWeightDerivation: {
    formula: 'frequency=CLIMATE.warpFreq*0.72; domain-warp noise using salts seed+305/401; field=valueNoise2D((x+warpX)*0.003,(z+warpZ)*0.003,seed+503); smoothstep(0.43,0.69,field)',
    rawField, formulaWeight, directFunctionWeight, biomeSampleWeight: biome.mountain,
    maxAbsoluteDifference: Math.max(Math.abs(formulaWeight - directFunctionWeight), Math.abs(formulaWeight - biome.mountain)),
  },
  neighborhood: { xRange: [20, 32], zRange: [78, 90], columns: 169, surfaceCounts },
  setup: { waterFixtureStampedPlatform: false, note: 'A separate earlier decorative showcase deck is visible toward the lower-right of frame 09; the white foreground at the sampled camera ground is natural snow.' },
};
writeFileSync(path.join(root, 'docs/qa/phase-5-4-6/stage-g-snow-surface-validation-2026-12-07.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log('[SNOW SURFACE CHECK] PASS', JSON.stringify({ block: report.sample.block, mountainWeight: report.sample.mountainWeight, formulaWeight, surfaceCounts, screenshot: report.screenshot.file, screenshotSha256: pngHash }));
