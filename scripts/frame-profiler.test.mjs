import assert from 'node:assert/strict';
import * as THREE from 'three';
import { FrameProfiler } from '../src/engine/FrameProfiler.ts';

class FakeWebGL2 {
  static disjointEnum = 0x8fbb;
  constructor() {
    this.QUERY_RESULT_AVAILABLE = 0x8867;
    this.QUERY_RESULT = 0x8866;
    this.extension = { TIME_ELAPSED_EXT: 0x88bf, GPU_DISJOINT_EXT: FakeWebGL2.disjointEnum };
    this.disjoint = false;
    this.nextAvailable = true;
    this.nextResultNs = 1_250_000;
    this.nextId = 1;
    this.active = null;
    this.queries = [];
  }
  getExtension(name) { return name === 'EXT_disjoint_timer_query_webgl2' ? this.extension : null; }
  createQuery() {
    const query = { id: this.nextId++, available: false, resultNs: this.nextResultNs, deleted: false };
    this.queries.push(query);
    return query;
  }
  beginQuery(_target, query) {
    if (this.active) throw new Error('TIME_ELAPSED_EXT cannot nest');
    this.active = query;
  }
  endQuery() {
    if (!this.active) throw new Error('no active query');
    this.active.available = this.nextAvailable;
    this.active.resultNs = this.nextResultNs;
    this.lastQuery = this.active;
    this.active = null;
  }
  getParameter(parameter) {
    if (parameter === FakeWebGL2.disjointEnum) return this.disjoint;
    return null;
  }
  getQueryParameter(query, parameter) {
    if (parameter === this.QUERY_RESULT_AVAILABLE) return query.available;
    if (parameter === this.QUERY_RESULT) return query.resultNs;
    return null;
  }
  deleteQuery(query) { query.deleted = true; }
}

globalThis.WebGL2RenderingContext = FakeWebGL2;

const info = {
  render: { calls: 7, triangles: 1234 },
  memory: { geometries: 9, textures: 11 },
  programs: [{}, {}, {}],
};
const attach = (profiler, gl) => profiler.attach({ getContext: () => gl });

// Valid asynchronous result, CPU/GPU metrics are distinct, renderer counters are preserved.
{
  const gl = new FakeWebGL2();
  const profiler = new FrameProfiler();
  attach(profiler, gl);
  profiler.frameStart();
  profiler.measure('fx:main', () => {});
  profiler.frameStart();
  const stats = profiler.snapshot(info, 33.3, [{
    name: 'composer.input',
    target: {
      isWebGLRenderTarget: true,
      width: 100,
      height: 50,
      samples: 0,
      depthBuffer: true,
      texture: { format: THREE.RGBAFormat, type: THREE.HalfFloatType, generateMipmaps: false },
    },
  }], false);
  const main = stats.passes.find((pass) => pass.name === 'fx:main');
  assert.ok(main, 'main pass is reported');
  assert.equal(main.gpu, 1.25, 'GPU query nanoseconds are converted to milliseconds');
  assert.equal(main.gpuSamples, 1);
  assert.ok(main.cpu >= 0, 'CPU wall time is recorded independently');
  assert.equal(stats.gpuTimingAvailable, true);
  assert.equal(stats.gpuValidSamples, 1);
  assert.equal(stats.drawCalls, 7);
  assert.equal(stats.triangles, 1234);
  assert.equal(stats.programs, 3);
  assert.equal(stats.validFrameCount, 1);
  assert.ok(stats.averageFps > 0);
  const expectedMiB = (100 * 50 * (4 * 2 + 4)) / (1024 * 1024);
  assert.ok(Math.abs(stats.renderTargetMemoryEstimateMB - expectedMiB) < 1e-9);
  assert.equal(stats.renderTargetMemoryEstimateComplete, false, 'partial target inventories are not called complete');
  profiler.dispose();
}

// A nested query invalidates the outer GPU sample rather than issuing illegal nested GL timers.
{
  const gl = new FakeWebGL2();
  const profiler = new FrameProfiler();
  attach(profiler, gl);
  profiler.measure('outer', () => profiler.measure('inner', () => {}));
  const stats = profiler.snapshot(info);
  assert.equal(stats.gpuValidSamples, 0);
  assert.equal(stats.gpuDroppedSamples, 2);
  assert.equal(stats.passes.find((pass) => pass.name === 'inner').gpuDropped, 1);
  assert.equal(stats.passes.find((pass) => pass.name === 'outer').gpuDropped, 1);
  profiler.dispose();
}

// GPU_DISJOINT_EXT invalidates pending queries and increments the dropped count.
{
  const gl = new FakeWebGL2();
  const profiler = new FrameProfiler();
  attach(profiler, gl);
  profiler.measure('disjoint', () => {});
  gl.disjoint = true;
  const stats = profiler.snapshot(info);
  const row = stats.passes.find((pass) => pass.name === 'disjoint');
  assert.equal(row.gpu, null);
  assert.equal(row.gpuDropped, 1);
  assert.equal(stats.gpuValidSamples, 0);
  profiler.dispose();
}

// A result arriving after a snapshot survives the records-window reset.
{
  const gl = new FakeWebGL2();
  const profiler = new FrameProfiler();
  attach(profiler, gl);
  gl.nextAvailable = false;
  profiler.measure('late-result', () => {});
  const lateQuery = gl.lastQuery;
  const first = profiler.snapshot(info);
  assert.equal(first.gpuPendingQueries, 1);
  gl.nextAvailable = true;
  lateQuery.available = true;
  profiler.frameStart();
  const second = profiler.snapshot(info);
  const row = second.passes.find((pass) => pass.name === 'late-result');
  assert.ok(row, 'late GPU result is attached to its named pass after the previous snapshot');
  assert.equal(row.calls, 0);
  assert.equal(row.gpuSamples, 1);
  assert.equal(row.gpu, 1.25);
  profiler.dispose();
}

// A reset starts a clean run: pending warm-up queries are discarded, not counted in its GPU averages.
{
  const gl = new FakeWebGL2();
  const profiler = new FrameProfiler();
  attach(profiler, gl);
  gl.nextAvailable = false;
  profiler.measure('warmup-pass', () => {});
  const warmupQuery = gl.lastQuery;
  profiler.resetWindow();
  gl.nextAvailable = true;
  warmupQuery.available = true;
  profiler.frameStart();
  const stats = profiler.snapshot(info);
  assert.equal(stats.gpuValidSamples, 0);
  assert.equal(stats.passes.some((pass) => pass.name === 'warmup-pass'), false);
  assert.equal(warmupQuery.deleted, true);
  profiler.dispose();
}

// CPU-only fallback remains explicit; teardown deletes outstanding query objects.
{
  const cpuProfiler = new FrameProfiler();
  cpuProfiler.attach({ getContext: () => ({}) });
  cpuProfiler.measure('cpu-only', () => {});
  const stats = cpuProfiler.snapshot(info);
  assert.equal(stats.gpuTimingAvailable, false);
  assert.equal(stats.passes[0].gpu, null);
  cpuProfiler.dispose();

  const gl = new FakeWebGL2();
  const profiler = new FrameProfiler();
  attach(profiler, gl);
  gl.nextAvailable = false;
  profiler.measure('pending-at-dispose', () => {});
  const query = gl.lastQuery;
  profiler.dispose();
  assert.equal(query.deleted, true);
}

console.log('[FRAME-PROFILER] RESULT: PASS (valid, nested, disjoint, delayed, reset, CPU fallback, cleanup, target estimate)');
