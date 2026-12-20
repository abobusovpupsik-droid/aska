import assert from 'node:assert/strict';
import { LoadingSandAnimation } from '../src/game/LoadingSand.ts';

const original = {
  window: globalThis.window,
  document: globalThis.document,
  ResizeObserver: globalThis.ResizeObserver,
  requestAnimationFrame: globalThis.requestAnimationFrame,
  cancelAnimationFrame: globalThis.cancelAnimationFrame,
};
const scheduled = new Map();
const listeners = new Map();
let nextFrame = 0;
let observerInstance;
const context = {
  globalAlpha: 1,
  fillStyle: '',
  font: '',
  textBaseline: '',
  setTransform() {}, clearRect() {}, fillRect() {}, fillText() {},
};
class FakeCanvas {
  width = 300;
  height = 150;
  dataset = {};
  attributes = new Map();
  getContext() { return context; }
  getBoundingClientRect() { return { width: 520, height: 390 }; }
  setAttribute(name, value) { this.attributes.set(name, value); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
}
class FakeResizeObserver {
  disconnected = false;
  constructor(callback) { this.callback = callback; observerInstance = this; }
  observe() {}
  disconnect() { this.disconnected = true; }
}

globalThis.window = {
  devicePixelRatio: 1,
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
};
globalThis.document = {
  visibilityState: 'visible',
  addEventListener(type, callback) { listeners.set(type, callback); },
  removeEventListener(type) { listeners.delete(type); },
};
globalThis.ResizeObserver = FakeResizeObserver;
globalThis.requestAnimationFrame = (callback) => {
  const id = ++nextFrame;
  scheduled.set(id, callback);
  return id;
};
globalThis.cancelAnimationFrame = (id) => scheduled.delete(id);

const column = (cx, state, biome = 'temperate', color = '#77c45a') => ({
  cx, cz: 0, biome, biomeLabel: biome, color, state,
});
const snapshot = (columns, overrides = {}) => ({
  percent: 10,
  phase: 'generating',
  phaseLabel: 'Генерация колонок',
  planned: 3,
  pending: columns.filter((item) => item.state === 'pending').length,
  inflight: columns.filter((item) => item.state === 'generating').length,
  workerCompleted: columns.filter((item) => item.state === 'mesh-ready').length,
  applied: columns.filter((item) => item.state === 'applied').length,
  failed: columns.filter((item) => item.state === 'failed').length,
  retries: 0,
  safePlanned: 1,
  safeApplied: 0,
  warmupFrames: 0,
  warmupRequired: 20,
  fullReady: false,
  safeReady: false,
  columns,
  ...overrides,
});
let frameClock = performance.now() + 34;
const runFrames = (count = 1) => {
  for (let frame = 0; frame < count; frame++) {
    const entry = scheduled.entries().next().value;
    assert(entry, 'animation frame should be scheduled while loading is active');
    const [id, callback] = entry;
    scheduled.delete(id);
    callback(frameClock);
    frameClock += 34;
  }
};

try {
  const canvas = new FakeCanvas();
  const sand = new LoadingSandAnimation(canvas);
  const first = snapshot([
    column(0, 'applied', 'snow', '#e8eef2'),
    column(1, 'generating', 'taiga', '#4a746a'),
    column(2, 'pending', 'stone', '#788280'),
  ], { applied: 1, inflight: 1, pending: 1 });
  sand.update(first);
  assert.equal(canvas.dataset.sandApplied, '1');
  assert.equal(canvas.dataset.sandSettledColumns, '1');
  assert.equal(canvas.dataset.sandGenerating, '1');
  assert.equal(JSON.parse(canvas.dataset.sandColumns)[0].biome, 'snow');
  assert.equal(canvas.getAttribute('aria-label').includes('1 применено'), true);
  assert.equal(canvas.dataset.sandFlowGrains, '8', 'only the real generating column gets a visible falling stream');
  assert(Number(canvas.dataset.sandParticles) > 0, 'the first real worker snapshot immediately renders a visible stream');
  runFrames(1);
  const settledBeforeMesh = Number(canvas.dataset.sandSettledGrains);
  assert(settledBeforeMesh > 0, 'already-applied columns seed a persistent pixel-sand layer');
  assert(Number(canvas.dataset.sandParticles) > 0, 'real worker state emits transient grains');
  runFrames(50);
  assert.equal(Number(canvas.dataset.sandSettledGrains), settledBeforeMesh,
    'worker grains accumulate only on the temporary staging shelf');

  const meshReady = snapshot([
    column(0, 'applied', 'snow', '#e8eef2'),
    column(1, 'mesh-ready', 'taiga', '#4a746a'),
    column(2, 'pending', 'stone', '#788280'),
  ], { applied: 1, inflight: 0, workerCompleted: 1, pending: 1 });
  sand.update(meshReady);
  assert.equal(JSON.parse(canvas.dataset.sandStateCounts)['mesh-ready'], 1);
  assert.equal(canvas.dataset.sandSettledColumns, '1', 'mesh-ready must not be counted as settled/applied sand');
  runFrames(12);
  assert.equal(Number(canvas.dataset.sandSettledGrains), settledBeforeMesh,
    'transient worker/mesh-ready particles never enter the permanent pile');

  const applied = snapshot([
    column(0, 'applied', 'snow', '#e8eef2'),
    column(1, 'applied', 'taiga', '#4a746a'),
    column(2, 'pending', 'stone', '#788280'),
  ], { applied: 2, workerCompleted: 0, pending: 1 });
  sand.update(applied);
  assert.equal(canvas.dataset.sandSettledColumns, '2', 'the permanent layer follows the applied state only');
  runFrames(120);
  assert(Number(canvas.dataset.sandSettledGrains) > settledBeforeMesh,
    'only the applied transition drops staged biome sand into the permanent heap');
  assert.equal(canvas.dataset.sandDisposed, 'false');
  assert.equal(canvas.dataset.sandRunning, 'true');
  assert(scheduled.size > 0);

  sand.dispose();
  sand.dispose();
  assert.equal(canvas.dataset.sandDisposed, 'true');
  assert.equal(canvas.dataset.sandRunning, 'false');
  assert.equal(scheduled.size, 0, 'dispose cancels the owned animation frame');
  assert.equal(observerInstance.disconnected, true, 'dispose disconnects resize observation');
  assert.equal(listeners.has('visibilitychange'), false, 'dispose removes document listeners');
  console.log('[LOADING SAND] PASS (only applied columns settle; live states map to canvas; bounded particle pool; animation/observer/listener dispose)');
} finally {
  if (original.window === undefined) delete globalThis.window; else globalThis.window = original.window;
  if (original.document === undefined) delete globalThis.document; else globalThis.document = original.document;
  if (original.ResizeObserver === undefined) delete globalThis.ResizeObserver; else globalThis.ResizeObserver = original.ResizeObserver;
  if (original.requestAnimationFrame === undefined) delete globalThis.requestAnimationFrame; else globalThis.requestAnimationFrame = original.requestAnimationFrame;
  if (original.cancelAnimationFrame === undefined) delete globalThis.cancelAnimationFrame; else globalThis.cancelAnimationFrame = original.cancelAnimationFrame;
}
