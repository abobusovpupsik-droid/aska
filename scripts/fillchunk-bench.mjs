import { writeFileSync } from 'node:fs';
import { TerrainGenerator } from '../src/world/TerrainGenerator.ts';
import { clearBiomeNoiseCacheForTests } from '../src/world/biomes.ts';
import { CHUNK_SIZE } from '../src/utils/constants.ts';

const SEED = 1337;
const RADIUS = 6;
const POINTS = [-6, -3, 0, 3, 6];
const coords = POINTS.flatMap((cx) => POINTS.map((cz) => [cx, cz]));
const samples = [];
const buffer = () => new Uint8Array(CHUNK_SIZE ** 3);
const measure = (fn) => { const t = performance.now(); fn(); return performance.now() - t; };
const percentile = (xs, q) => [...xs].sort((a,b) => a-b)[Math.min(xs.length-1, Math.floor((xs.length-1)*q))];

for (const [cx, cz] of coords) {
  clearBiomeNoiseCacheForTests();
  const gen = new TerrainGenerator(SEED);
  const coldMs = measure(() => gen.fillChunk(cx, 0, cz, buffer()));
  const warmMs = measure(() => gen.fillChunk(cx, 0, cz, buffer()));
  samples.push({ cx, cz, coldMs, warmMs });
}
const cold = samples.map((s) => s.coldMs), warm = samples.map((s) => s.warmMs);
const stats = (xs) => ({ median: percentile(xs,0.5), p95: percentile(xs,0.95) });
// Reproduced from the pre-Phase-5.3 commit 65f39a1 with this exact seed,
// coordinate set, one cold fill plus immediate warm refill per fresh generator.
const baseline = { cold: { median: 92.138305, p95: 117.300763 }, warm: { median: 36.212213, p95: 49.438062 } };
const current = { cold: stats(cold), warm: stats(warm) };
const comparison = Object.fromEntries(['cold','warm'].map((kind) => [kind, Object.fromEntries(['median','p95'].map((metric) => [metric, 100 * (current[kind][metric] - baseline[kind][metric]) / baseline[kind][metric]]))]));
const result = { seed: SEED, radius: RADIUS, chunks: samples.length, coordinateRange: `${POINTS[0]}..${POINTS.at(-1)} chunk coords`, baseline, current, growthPercent: comparison, samples };
console.log(JSON.stringify(result, null, 2));
writeFileSync('docs/qa/phase-5-3/fillchunk-bench.json', JSON.stringify(result, null, 2));
