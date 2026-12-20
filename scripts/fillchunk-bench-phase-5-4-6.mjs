import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { TerrainGenerator } from '../src/world/TerrainGenerator.ts';
import { clearBiomeNoiseCacheForTests } from '../src/world/biomes.ts';
import { CHUNK_SIZE } from '../src/utils/constants.ts';

const SEED = 1;
const RUNS = 3;
const POINTS = [-6, -3, 0, 3, 6];
const COORDS = POINTS.flatMap((cx) => POINTS.map((cz) => [cx, cz]));
const OUT = process.env.FILLCHUNK_OUT || 'docs/qa/phase-5-4-6/fillchunk-baseline-0.0.0.5-7.json';
if (existsSync(OUT)) throw new Error(`Refusing to overwrite existing QA evidence: ${OUT}. Set FILLCHUNK_OUT to a new path.`);
const measure = (fn) => { const t0 = performance.now(); fn(); return performance.now() - t0; };
const percentile = (xs, q) => {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * q)))];
};
const stats = (xs) => ({
  samples: xs.length,
  meanMs: xs.reduce((sum, x) => sum + x, 0) / Math.max(1, xs.length),
  medianMs: percentile(xs, 0.5),
  p95Ms: percentile(xs, 0.95),
  minMs: Math.min(...xs),
  maxMs: Math.max(...xs),
});

const raw = [];
for (let run = 0; run < RUNS; run++) {
  for (const [cx, cz] of COORDS) {
    clearBiomeNoiseCacheForTests();
    const generator = new TerrainGenerator(SEED);
    const coldMs = measure(() => generator.fillChunk(cx, 0, cz, new Uint16Array(CHUNK_SIZE ** 3)));
    generator.invalidateRecentChunkForTests();
    const warmUncachedMs = measure(() => generator.fillChunk(cx, 0, cz, new Uint16Array(CHUNK_SIZE ** 3)));
    const cachedHitMs = measure(() => generator.fillChunk(cx, 0, cz, new Uint16Array(CHUNK_SIZE ** 3)));
    raw.push({ run: run + 1, cx, cy: 0, cz, coldMs, warmUncachedMs, cachedHitMs });
  }
}

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const result = {
  phase: '5.4.6',
  capturedAt: process.env.PHASE_CAPTURE_AT || new Date().toISOString(),
  captureClock: process.env.PHASE_CAPTURE_AT ? 'operator-supplied PHASE_CAPTURE_AT (ISO 8601 UTC)' : 'Node host UTC system clock; not Arena user-local date',
  baselineVersion: pkg.version,
  sourceCommit: commit,
  seed: SEED,
  chunkSize: CHUNK_SIZE,
  coordinateSet: COORDS.map(([cx, cz]) => ({ cx, cy: 0, cz })),
  protocol: {
    runs: RUNS,
    perRunCoordinates: COORDS.length,
    cold: 'Fresh TerrainGenerator per coordinate, clearBiomeNoiseCacheForTests, one fillChunk into a fresh Uint16Array.',
    warmUncached: 'Same generator/cell after invalidateRecentChunkForTests; column/noise caches retained, completed-chunk result invalidated.',
    cacheHit: 'Immediate third fill on the same generator; reported separately and never substituted for uncached-warm generation.',
    percentile: 'Nearest-rank-like floor index floor((n-1)*q), consistent for before/after; raw timings retained.',
  },
  runtime: {
    node: process.version,
    platform: `${os.platform()}-${os.arch()}`,
    cpuModel: os.cpus()[0]?.model ?? 'unknown',
    cpuCount: os.cpus().length,
    note: 'CPU generator baseline only; this does not represent GTX 1050 or RX 9070 XT GPU performance.',
  },
  summary: {
    cold: stats(raw.map((x) => x.coldMs)),
    warmUncached: stats(raw.map((x) => x.warmUncachedMs)),
    cachedHit: stats(raw.map((x) => x.cachedHitMs)),
  },
  outputPath: OUT,
  raw,
};

mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result.summary, null, 2));
console.log(`Wrote ${OUT} (${raw.length} coordinate/run rows; source ${commit}; version ${pkg.version})`);
