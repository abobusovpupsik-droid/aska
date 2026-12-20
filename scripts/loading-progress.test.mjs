import assert from 'node:assert/strict';
import { estimateLoadingPercent, isMeshReadyDwellComplete, LOADING_TIPS, MIN_MESH_READY_VISIBLE_MS } from '../src/game/loadingProgress.ts';

const estimate = (overrides = {}) => estimateLoadingPercent({
  planned: 4,
  pending: 4,
  inflight: 0,
  workerCompleted: 0,
  applied: 0,
  fullReady: false,
  warmupFrames: 0,
  warmupRequired: 20,
  ...overrides,
});

assert.equal(MIN_MESH_READY_VISIBLE_MS, 120, 'mesh-ready dwell remains the approved 120 ms');
assert.equal(isMeshReadyDwellComplete(undefined, 500), false, 'unpublished worker output is never considered visible');
assert.equal(isMeshReadyDwellComplete(100, 100 + MIN_MESH_READY_VISIBLE_MS - 0.1), false,
  'mesh-ready cannot apply before a full visible dwell');
assert.equal(isMeshReadyDwellComplete(100, 100 + MIN_MESH_READY_VISIBLE_MS), true,
  'mesh-ready may apply exactly at the visible dwell boundary');
assert.equal(estimate({ planned: 0, pending: 0 }), 0, 'an unplanned/read phase stays at 0%');
const pending = estimate({ pending: 4 });
const generating = estimate({ pending: 2, inflight: 2 });
const workerReady = estimate({ pending: 2, workerCompleted: 2 });
const applied = estimate({ pending: 2, applied: 2 });
assert(pending <= generating && generating < workerReady && workerReady < applied,
  'the estimate follows pending → worker → applied progress');
assert(applied < 100, 'applied columns do not claim successful renderer warm-up');
assert.equal(estimate({ planned: 4, applied: 4, fullReady: true, warmupFrames: 0 }), 95);
assert.equal(estimate({ planned: 4, applied: 4, fullReady: true, warmupFrames: 19 }), 99);
assert.equal(estimate({ planned: 4, applied: 4, fullReady: true, warmupFrames: 20 }), 99,
  'even completed warm-up cannot report 100 until completion is confirmed');
assert.equal(estimate({ planned: 4, applied: 4, fullReady: true, warmupFrames: 20, completionConfirmed: true }), 100);
assert(estimate({ planned: 9, applied: 9, fullReady: true, warmupFrames: 4 }) < 100,
  'timeout/partial entry remains below 100%');
assert(LOADING_TIPS.length >= 6, 'loading hints cover the required control groups');
assert(LOADING_TIPS.some((tip) => tip.includes('H')) && LOADING_TIPS.some((tip) => tip.includes('Esc')));

console.log('[LOADING PROGRESS] PASS (120 ms mesh-ready visibility boundary; only confirmed full warm-up reaches 100; tips present)');
