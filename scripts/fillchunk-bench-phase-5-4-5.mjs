import { writeFileSync } from 'node:fs';
import { TerrainGenerator } from '../src/world/TerrainGenerator.ts';
import { clearBiomeNoiseCacheForTests } from '../src/world/biomes.ts';
import { CHUNK_SIZE } from '../src/utils/constants.ts';

// Phase 5.4.5-only destination: never redirect this runner into phase-5-3.
const RESULT_PATH = 'docs/qa/phase-5-4-5/fillchunk-bench-phase-5-4-5.json';
const SEED = 1337;
const RADIUS = 6;
const POINTS = [-6, -3, 0, 3, 6];
const coords = POINTS.flatMap((cx) => POINTS.map((cz) => [cx, cz]));
const samples = [];
const buffer = () => new Uint8Array(CHUNK_SIZE ** 3);
const measure = (fn) => { const t = performance.now(); fn(); return performance.now() - t; };
const percentile = (xs, q) => [...xs].sort((a,b) => a-b)[Math.min(xs.length-1, Math.floor((xs.length-1)*q))];
const stats = (xs) => ({ median: percentile(xs,0.5), p95: percentile(xs,0.95) });

for (const [cx, cz] of coords) {
  clearBiomeNoiseCacheForTests();
  const gen = new TerrainGenerator(SEED);
  const coldMs = measure(() => gen.fillChunk(cx, 0, cz, buffer()));
  // Preserve column/noise caches from the cold fill, but explicitly evict only
  // the completed chunk buffer so this measures the real repeated generator.
  gen.invalidateRecentChunkForTests();
  const warmWithoutChunkCacheMs = measure(() => gen.fillChunk(cx, 0, cz, buffer()));
  // Separate the cheap completed-buffer hit; never substitute this for the
  // no-cache warm acceptance metric.
  const warmWithChunkCacheMs = measure(() => gen.fillChunk(cx, 0, cz, buffer()));
  samples.push({ cx, cz, coldMs, warmWithoutChunkCacheMs, warmWithChunkCacheMs });
}

const cold = samples.map((s) => s.coldMs);
const warmWithoutChunkCache = samples.map((s) => s.warmWithoutChunkCacheMs);
const warmWithChunkCache = samples.map((s) => s.warmWithChunkCacheMs);
const baseline = {
  cold: { median: 92.138305, p95: 117.300763 },
  warmWithoutChunkCache: { median: 36.212213, p95: 49.438062 },
};
const ceilings = {
  cold: { median: 119.780, p95: 152.491 },
  warmWithoutChunkCache: { median: 47.076, p95: 64.269 },
};
const current = {
  cold: stats(cold),
  warmWithoutChunkCache: stats(warmWithoutChunkCache),
  warmWithChunkCache: stats(warmWithChunkCache),
};
const growthPercentVsBaseline = Object.fromEntries(['cold','warmWithoutChunkCache'].map((kind) => [kind,
  Object.fromEntries(['median','p95'].map((metric) => [metric,
    100 * (current[kind][metric] - baseline[kind][metric]) / baseline[kind][metric],
  ])),
]));
const gates = Object.fromEntries(['cold','warmWithoutChunkCache'].map((kind) => [kind,
  Object.fromEntries(['median','p95'].map((metric) => [metric,
    current[kind][metric] <= ceilings[kind][metric],
  ])),
]));
const passed = Object.values(gates).every((mode) => Object.values(mode).every(Boolean));
const result = {
  phase: '5.4.5',
  seed: SEED,
  radius: RADIUS,
  chunks: samples.length,
  coordinateRange: `${POINTS[0]}..${POINTS.at(-1)} chunk coords`,
  protocol: '25 fixed coordinates; cold fill after clearing biome hash cache; second fill explicitly invalidates only the completed-chunk buffer while preserving generator column/noise caches; third fill measures the one-entry completed-chunk cache hit',
  baseline,
  ceilings,
  current,
  growthPercentVsBaseline,
  gates,
  acceptanceMetric: 'cold and warmWithoutChunkCache; warmWithChunkCache is reported separately and does not substitute for real warm generation',
  overall: passed ? 'PASS' : 'FAIL — optimize uncached warm generation before acceptance',
  outputPath: RESULT_PATH,
  samples,
};
console.log(JSON.stringify(result, null, 2));
writeFileSync(RESULT_PATH, JSON.stringify(result, null, 2));
if (!passed) process.exitCode = 1;
