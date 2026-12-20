import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const getArg = (name, fallback = '') => {
  const prefix = `--${name}=`;
  return process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length) ?? fallback;
};
const tier = getArg('tier', 'low');
assert(['low', 'high'].includes(tier), `Stage E visual check supports low/high, got: ${tier}`);
const timeoutMs = Math.max(25_000, Math.min(300_000, Number(getArg('timeout-ms', '40000')) || 40_000));
const warmupArg = getArg('warmup-ms', '');
const warmupTimeoutOverrideMs = warmupArg === '' ? null
  : Math.max(25_000, Math.min(300_000, Number(warmupArg) || 25_000));
const captureOnly = getArg('capture-only', '0') === '1';
const captureReady = getArg('capture-ready', '0') === '1';
const requireFullReady = getArg('require-full-ready', '0') === '1';
assert(!(captureOnly && captureReady), 'capture-only mesh-ready capture and post-ready capture are separate modes');
assert(!captureReady || (warmupTimeoutOverrideMs !== null && requireFullReady),
  'post-ready capture requires an extended timeout and full-ready assertion');
const dateLocal = getArg('capture-date', process.env.ARENA_CAPTURE_DATE
  ?? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(new Date()));
const outputDir = path.resolve(getArg('output-dir', `docs/qa/phase-5-4-6/stage-e-visual-${dateLocal}`));
const port = await new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const value = server.address().port;
    server.close(() => resolve(value));
  });
});
const base = `http://127.0.0.1:${port}/`;
const viteBin = path.join(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js');
const vite = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'], detached: true,
});
let browser;
const cleanup = async () => {
  await browser?.close().catch(() => {});
  try { process.kill(-vite.pid, 'SIGTERM'); } catch { vite.kill('SIGTERM'); }
};

try {
  let serving = false;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base)).ok) { serving = true; break; } } catch {}
    await delay(200);
  }
  if (!serving) throw new Error('Vite did not start for the Stage E browser check');

  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.stack ?? String(error)));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(({ holdForCapture, holdReadyForCapture, warmupTimeoutMs }) => {
    window.__askaStageECaptureOnly = holdForCapture;
    if (warmupTimeoutMs !== null) window.__askaStageEWarmupTimeoutMs = warmupTimeoutMs;
    if (holdReadyForCapture) window.__askaStageEReadyCaptureHold = { ready: false, release: null };
    HTMLElement.prototype.requestPointerLock = function requestPointerLockDeniedByStageETest() {
      return Promise.reject(new DOMException('Denied by Stage E headless test', 'NotAllowedError'));
    };
    let restorePerformanceNow = null;
    window.__askaStageEFreezeClock = () => {
      if (restorePerformanceNow) return true;
      const ownDescriptor = Object.getOwnPropertyDescriptor(performance, 'now');
      const frozenNow = performance.now();
      try {
        Object.defineProperty(performance, 'now', { configurable: true, writable: true, value: () => frozenNow });
        restorePerformanceNow = () => {
          if (ownDescriptor) Object.defineProperty(performance, 'now', ownDescriptor);
          else delete performance.now;
        };
        return true;
      } catch {
        return false;
      }
    };
    window.__askaStageEReleaseCapture = () => {
      const wasFrozen = !!restorePerformanceNow;
      restorePerformanceNow?.();
      restorePerformanceNow = null;
      return { wasFrozen, performanceNow: performance.now() };
    };
    window.__askaLoadingTransitions = [];
    const previous = new Map();
    const recordCanvas = (canvas) => {
      if (!(canvas instanceof HTMLCanvasElement) || !canvas.matches('.aska-loading-sand') || !canvas.isConnected) return;
      if (!canvas.closest('.aska-loading-layout') || !canvas.closest('.aska-menu.open')) return;
      let columns = [];
      try { columns = JSON.parse(canvas.dataset.sandColumns ?? '[]'); } catch {}
      const enteringMeshReady = columns.some((column) => column.state === 'mesh-ready'
        && previous.get(`${column.cx},${column.cz}`)?.state !== 'mesh-ready');
      if (enteringMeshReady && window.__askaStageECaptureOnly) window.__askaStageEFreezeClock?.();
      const now = performance.now();
      for (const column of columns) {
        const key = `${column.cx},${column.cz}`;
        const state = column.state || '';
        const prior = previous.get(key);
        if (prior?.state === state) continue;
        if (prior?.state === 'mesh-ready' && state !== 'mesh-ready') {
          window.__askaLoadingTransitions.push({ key, from: 'mesh-ready', to: state, startedAt: prior.at, endedAt: now, visibleDwellMs: now - prior.at });
        }
        if (state) window.__askaLoadingTransitions.push({ key, state, at: now, visible: true });
        previous.set(key, { state, at: now });
      }
    };
    const attachTree = (node) => {
      if (node instanceof HTMLCanvasElement) recordCanvas(node);
      if (node instanceof Element) node.querySelectorAll('.aska-loading-sand').forEach(recordCanvas);
    };
    const installObserver = (root) => {
      const observer = new MutationObserver((records) => {
        for (const mutation of records) {
          if (mutation.type === 'attributes') recordCanvas(mutation.target);
          else for (const node of mutation.addedNodes) attachTree(node);
        }
      });
      observer.observe(root, { attributes: true, childList: true, subtree: true, attributeFilter: ['data-sand-columns'] });
      root.querySelectorAll('.aska-loading-sand').forEach(recordCanvas);
    };
    if (document.documentElement) installObserver(document.documentElement);
    else {
      const documentObserver = new MutationObserver(() => {
        if (!document.documentElement) return;
        installObserver(document.documentElement);
        documentObserver.disconnect();
      });
      documentObserver.observe(document, { childList: true, subtree: true });
    }
  }, { holdForCapture: captureOnly, holdReadyForCapture: captureReady, warmupTimeoutMs: warmupTimeoutOverrideMs });

  const light = tier === 'low' ? 'low' : 'high';
  await page.goto(`${base}?tier=${tier}&radius=1&flora=0&light=${light}&backdrop=0&precip=0`, {
    waitUntil: 'domcontentloaded', timeout: 120_000,
  });
  await page.getByRole('button', { name: 'ИГРАТЬ' }).click({ timeout: 30_000 });
  await page.getByRole('button', { name: 'СОЗДАТЬ НОВЫЙ МИР' }).click({ timeout: 30_000 });
  await page.locator('#aska-world-seed').fill('1');
  mkdirSync(outputDir, { recursive: true });
  await page.getByRole('button', { name: 'СОЗДАТЬ И ИГРАТЬ' }).click({ timeout: 180_000, noWaitAfter: true });
  await page.waitForFunction(() => {
    const layout = document.querySelector('.aska-menu.open .aska-loading-layout');
    const sand = document.querySelector('.aska-loading-sand');
    const planned = Number(document.querySelector('[data-loading-counter="planned"] b')?.textContent ?? 0);
    return !!layout && !!sand && planned === 9;
  }, null, { timeout: 120_000 });

  let observedState = null;
  try {
    const stateHandle = await page.waitForFunction(() => {
      const sand = document.querySelector('.aska-loading-sand');
      let columns = [];
      try { columns = JSON.parse(sand?.dataset.sandColumns ?? '[]'); } catch {}
      const applied = Number(document.querySelector('[data-loading-counter="applied"] b')?.textContent?.split('/')[0] ?? 0);
      if (columns.some((column) => column.state === 'mesh-ready')) return 'mesh-ready';
      if (applied > 0) return 'applied';
      if (window.__askaInput?.() === 'PLAYING' || document.querySelector('.aska-loading-error')) return 'terminal';
      return false;
    }, null, { timeout: Math.max(35_000, timeoutMs + 5_000), polling: 50 });
    observedState = await stateHandle.jsonValue();
    await stateHandle.dispose();
  } catch (error) {
    console.log('[STAGE E] no mesh-ready/applied/terminal DOM state before wait timeout', JSON.stringify({ tier, message: error.message }));
  }

  let meshReadySnapshot = null;
  let meshReadyScreenshot = null;
  let appliedSnapshot = null;
  let appliedScreenshot = null;
  let fullReadySnapshot = null;
  let fullReadyScreenshot = null;
  let readyCaptureReleasePerformanceNow = null;
  let readyCaptureHoldMs = null;
  let readyCaptureSnapshot = null;
  let screenshotSnapshot = null;
  let screenshotState = null;
  let capturedScreenshot = null;
  let captureClockResume = null;
  let liveSnapshot = null;
  const captureLiveSnapshot = () => page.evaluate(() => {
    const sand = document.querySelector('.aska-loading-sand');
    let cells = [];
    try { cells = JSON.parse(sand?.dataset.sandColumns ?? '[]'); } catch {}
    return {
      percent: document.querySelector('.aska-loading-percent')?.textContent ?? '',
      phase: document.querySelector('.aska-menu')?.dataset.loadingPhase ?? '',
      stage: document.querySelector('.aska-loading-stage')?.textContent ?? '',
      counters: Object.fromEntries([...document.querySelectorAll('[data-loading-counter]')]
        .map((row) => [row.dataset.loadingCounter, row.querySelector('b')?.textContent ?? ''])),
      cells,
      sand: sand ? {
        applied: sand.dataset.sandApplied,
        settledColumns: sand.dataset.sandSettledColumns,
        generating: sand.dataset.sandGenerating,
        meshReady: sand.dataset.sandMeshReady,
        particles: sand.dataset.sandParticles,
        flowGrains: sand.dataset.sandFlowGrains,
        settledGrains: sand.dataset.sandSettledGrains,
        running: sand.dataset.sandRunning,
        disposed: sand.dataset.sandDisposed,
        phase: sand.dataset.sandPhase,
        ariaLabel: sand.getAttribute('aria-label'),
      } : null,
    };
  });
  if (observedState === 'mesh-ready' || observedState === 'applied') {
    liveSnapshot = await captureLiveSnapshot();
    if (captureOnly) {
      const screenshot = path.join(outputDir, `${tier}-loading-capture.png`);
      await page.screenshot({ path: screenshot, timeout: 240_000, animations: 'disabled' });
      captureClockResume = await page.evaluate(() => window.__askaStageEReleaseCapture?.() ?? null);
      capturedScreenshot = path.basename(screenshot);
      screenshotSnapshot = await captureLiveSnapshot();
      const screenshotCells = screenshotSnapshot.cells ?? [];
      if (screenshotSnapshot.phase === 'ready' && screenshotCells.length > 0
        && screenshotCells.every((column) => column.state === 'applied')) screenshotState = 'ready';
      else if (screenshotCells.some((column) => column.state === 'mesh-ready')) screenshotState = 'mesh-ready';
      else if (screenshotCells.some((column) => column.state === 'applied')) screenshotState = 'applied';
      else if (screenshotSnapshot.counters.planned) screenshotState = 'loading';
      else screenshotState = 'removed-or-playing';
      if (screenshotState === 'ready') {
        fullReadySnapshot = screenshotSnapshot;
        fullReadyScreenshot = capturedScreenshot;
      } else if (screenshotState === 'mesh-ready') {
        meshReadySnapshot = screenshotSnapshot;
        meshReadyScreenshot = capturedScreenshot;
      } else if (screenshotState === 'applied') {
        appliedSnapshot = screenshotSnapshot;
        appliedScreenshot = capturedScreenshot;
      }
      console.log('[STAGE E] screenshot state', JSON.stringify({ tier, observedState, screenshotState, captureClockResume, preCapture: liveSnapshot, postCapture: screenshotSnapshot, screenshot }));
    } else {
      console.log('[STAGE E] direct-entry run: visual screenshot skipped to avoid delaying the natural lifecycle', JSON.stringify({ tier, observedState, liveSnapshot }));
    }
  } else {
    liveSnapshot = await captureLiveSnapshot();
  }

  if (captureReady) {
    await page.waitForFunction(() => window.__askaStageEReadyCaptureHold?.ready === true, null,
      { timeout: Math.max(45_000, timeoutMs + 15_000), polling: 100 });
    readyCaptureSnapshot = await captureLiveSnapshot();
    assert.equal(readyCaptureSnapshot.phase, 'ready', 'post-ready capture is taken from the real ready phase');
    assert.equal(readyCaptureSnapshot.counters.applied, '9/9', 'all nine target columns are applied in the UI');
    assert(readyCaptureSnapshot.cells.length === 9 && readyCaptureSnapshot.cells.every((column) => column.state === 'applied'),
      'all target map cells show applied before screenshot');
    assert.equal(readyCaptureSnapshot.sand?.applied, '9', 'loading-sand renderer reports all nine applied columns');
    const screenshot = path.join(outputDir, `${tier}-full-ready-capture.png`);
    const captureStart = await page.evaluate(() => performance.now());
    await page.screenshot({ path: screenshot, timeout: 300_000, animations: 'disabled' });
    capturedScreenshot = path.basename(screenshot);
    screenshotSnapshot = await captureLiveSnapshot();
    const screenshotCells = screenshotSnapshot.cells ?? [];
    if (screenshotSnapshot.phase === 'ready' && screenshotCells.length === 9
      && screenshotCells.every((column) => column.state === 'applied')) {
      screenshotState = 'ready';
      fullReadySnapshot = screenshotSnapshot;
      fullReadyScreenshot = capturedScreenshot;
    }
    assert.equal(screenshotState, 'ready', 'full-ready loading UI remains visible and truthful for the screenshot');
    readyCaptureReleasePerformanceNow = await page.evaluate(() => {
      const hold = window.__askaStageEReadyCaptureHold;
      const now = performance.now();
      if (hold) {
        hold.releasedAt = now;
        hold.release?.();
        hold.release = null;
      }
      return now;
    });
    readyCaptureHoldMs = readyCaptureReleasePerformanceNow - captureStart;
    console.log('[STAGE E] full-ready screenshot captured', JSON.stringify({ tier, screenshot, readyCaptureHoldMs, readyCaptureSnapshot, screenshotSnapshot }));
  }

  if (captureOnly) {
    if (observedState === 'mesh-ready') {
      await page.waitForFunction(() => (window.__askaLoadingTransitions ?? [])
        .some((item) => item.from === 'mesh-ready'), null, { timeout: 30_000, polling: 50 }).catch(() => {});
    }
  } else {
    await page.waitForFunction(() => window.__askaInput?.() === 'PLAYING'
      || !!document.querySelector('.aska-loading-error'), null, { timeout: Math.max(45_000, timeoutMs + 15_000) });
    const loadingFailure = await page.locator('.aska-loading-error').count();
    if (loadingFailure) throw new Error(`loading blocked: ${await page.locator('.aska-loading-error').innerText()}`);
    await page.waitForFunction(() => !document.querySelector('.aska-menu')?.classList.contains('open')
      && document.querySelectorAll('.aska-loading-layout').length === 0, null, { timeout: 20_000 });
    await page.waitForFunction(() => !document.getElementById('pointer-hint')?.classList.contains('hidden'), null, { timeout: 20_000 });
  }

  const final = await page.evaluate(() => ({
    state: window.__askaInput?.() ?? null,
    menuOpen: !!document.querySelector('.aska-menu.open'),
    loadingLayoutCount: document.querySelectorAll('.aska-loading-layout').length,
    lockOverlayHidden: document.getElementById('lock-overlay')?.classList.contains('hidden') ?? false,
    pointerHintVisible: !document.getElementById('pointer-hint')?.classList.contains('hidden'),
    hudVisible: !document.getElementById('crosshair')?.classList.contains('hidden'),
    progress: window.__askaLastLoadingProgress ?? null,
    transitions: window.__askaLoadingTransitions ?? [],
  }));
  if (!captureOnly) {
    assert.equal(final.state, 'PLAYING', 'loading enters PLAYING directly');
    assert.equal(final.menuOpen, false, 'loading/main menu is closed');
    assert.equal(final.loadingLayoutCount, 0, 'loading DOM is removed on entry');
    assert.equal(final.lockOverlayHidden, true, 'blocking lock/start overlay is hidden');
    assert.equal(final.pointerHintVisible, true, 'pointer-lock denial shows the non-modal fallback hint');
    assert.equal(final.hudVisible, true, 'HUD is visible after direct entry');
    assert(['ready', 'background'].includes(final.progress?.phase), 'warm-up ends ready or on its truthful background path');
    assert(final.progress?.safePlanned > 0 && final.progress.safeApplied === final.progress.safePlanned,
      'safe collision footprint is applied before entry');
    if (final.progress.phase === 'ready') {
      assert.equal(final.progress.percent, 100, '100% is emitted only after full target and renderer warm-up');
      assert.equal(final.progress.applied, final.progress.planned);
      assert.equal(final.progress.warmupFrames, final.progress.warmupRequired);
    } else {
      assert(final.progress.percent < 100, 'timeout/background entry never claims 100%');
    }
    if (requireFullReady) {
      assert.equal(final.progress.phase, 'ready', 'extended Stage E run must complete the full target and renderer warm-up');
      assert.equal(final.progress.fullReady, true);
      assert.equal(final.progress.applied, final.progress.planned);
      assert.equal(final.progress.warmupFrames, final.progress.warmupRequired);
    }
  }
  assert.equal(errors.length, 0, `browser errors: ${errors.join('\n')}`);

  const dwellRecords = final.transitions.filter((item) => item.from === 'mesh-ready');
  const visibleDwellPass = dwellRecords.length > 0 && dwellRecords.every((item) => item.visibleDwellMs >= 120);
  if (requireFullReady) {
    assert.equal(dwellRecords.length, 9, 'every initial target column must traverse mesh-ready before applied');
    assert(visibleDwellPass, 'each initial target column must satisfy the 120 ms visible mesh-ready dwell');
  }
  const report = {
    captureDateLocal: dateLocal,
    tier,
    captureOnly,
    captureReady,
    requireFullReady,
    warmupTimeoutOverrideMs,
    captureKind: captureOnly
      ? 'Headless Chromium + SwiftShader; actual initial load lifecycle; performance.now held only during mesh-ready screenshot capture; not target-GPU performance evidence'
      : captureReady
        ? 'Headless Chromium + SwiftShader; actual first load; real 9/9 applied + 20/20 renderer warm-up; loading UI held only after ready for screenshot; performance.now not frozen; not target-GPU performance evidence'
        : 'Headless Chromium + SwiftShader; actual initial load lifecycle with no capture-time clock hold; not target-GPU performance evidence',
    viewport: [1280, 800],
    devicePixelRatio: 1,
    seed: 1,
    timeoutMs,
    observedState,
    liveSnapshot,
    screenshotState,
    screenshotSnapshot,
    capturedScreenshot,
    captureClockResume,
    meshReadySnapshot,
    meshReadyScreenshot,
    appliedSnapshot,
    appliedScreenshot,
    readyCaptureSnapshot,
    readyCaptureReleasePerformanceNow,
    readyCaptureHoldMs,
    fullReadySnapshot,
    fullReadyScreenshot,
    meshReadyDwellRecords: dwellRecords,
    visibleDwellPass,
    final,
    browserErrors: errors,
    result: {
      directEntry: final.state === 'PLAYING' && !final.menuOpen && final.loadingLayoutCount === 0,
      noBlockingOverlay: final.lockOverlayHidden,
      pointerLockFallback: final.pointerHintVisible,
      truthful100: final.progress?.phase === 'ready' && final.progress.percent === 100,
      fullTargetReady: final.progress?.fullReady === true && final.progress.applied === final.progress.planned,
      rendererWarmupComplete: final.progress?.warmupFrames === final.progress?.warmupRequired,
      partialTimeoutBelow100: final.progress?.phase === 'background' && final.progress.percent < 100,
    },
  };
  const reportPath = path.join(outputDir, `${tier}-stage-e.json`);
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log('[STAGE E] RESULT', JSON.stringify({ tier, report: reportPath, observedState, result: report.result, visibleDwellPass, dwellRecords, finalProgress: final.progress, errors }));
} finally {
  await cleanup();
}
