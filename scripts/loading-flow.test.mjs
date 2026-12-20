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
assert(['low', 'medium', 'high', 'ultra'].includes(tier), `unsupported tier: ${tier}`);
const capturePath = getArg('capture', process.env.LOADING_CAPTURE_PATH ?? '');
const captureOnly = getArg('capture-only', '0') === '1';
const captureDelayMs = Math.max(0, Math.min(5_000, Number(getArg('capture-delay-ms', '0')) || 0));
const captureDateLocal = getArg('capture-date', process.env.ARENA_CAPTURE_DATE
  ?? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(new Date()));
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
  if (!serving) throw new Error('Vite did not start for the loading-flow test');

  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.stack ?? String(error)));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  // Simulate the browser refusing pointer lock even though Play was a user gesture.
  await page.addInitScript(() => {
    HTMLElement.prototype.requestPointerLock = function requestPointerLockDeniedByTest() {
      return Promise.reject(new DOMException('Denied by loading-flow test', 'NotAllowedError'));
    };
  });
  const light = tier === 'low' ? 'low' : 'high';
  await page.goto(`${base}?tier=${tier}&radius=1&flora=0&light=${light}&backdrop=0&precip=0`, {
    waitUntil: 'domcontentloaded', timeout: 120_000,
  });
  await page.getByRole('button', { name: 'ИГРАТЬ' }).click({ timeout: 30_000 });
  await page.getByRole('button', { name: 'СОЗДАТЬ НОВЫЙ МИР' }).click({ timeout: 30_000 });
  await page.locator('#aska-world-seed').fill('1');
  await page.getByRole('button', { name: 'СОЗДАТЬ И ИГРАТЬ' }).click({ timeout: 30_000 });

  await page.waitForFunction(() => {
    const layout = document.querySelector('.aska-menu.open .aska-loading-layout');
    const sand = document.querySelector('.aska-loading-sand');
    const planned = Number(document.querySelector('[data-loading-counter="planned"] b')?.textContent ?? 0);
    return !!layout && !!sand && planned === 9;
  }, null, { timeout: 120_000 });
  await page.waitForFunction(() => {
    const counter = (name) => Number(document.querySelector(`[data-loading-counter="${name}"] b`)?.textContent ?? 0);
    const sand = document.querySelector('.aska-loading-sand');
    const columns = JSON.parse(sand?.dataset.sandColumns ?? '[]');
    return counter('applied') > 0 || counter('inflight') > 0 || counter('workerCompleted') > 0
      || columns.some((column) => column.state === 'generating' || column.state === 'mesh-ready');
  }, null, { timeout: 120_000 });

  if (capturePath && captureDelayMs > 0) await page.waitForTimeout(captureDelayMs);
  const loadingSnapshot = await page.evaluate(() => {
    const sand = document.querySelector('.aska-loading-sand');
    const columns = JSON.parse(sand?.dataset.sandColumns ?? '[]');
    return {
      percent: document.querySelector('.aska-loading-percent')?.textContent ?? '',
      phase: document.querySelector('.aska-menu')?.dataset.loadingPhase ?? '',
      stage: document.querySelector('.aska-loading-stage')?.textContent ?? '',
      counters: Object.fromEntries([...document.querySelectorAll('[data-loading-counter]')]
        .map((row) => [row.dataset.loadingCounter, row.querySelector('b')?.textContent ?? ''])),
      cells: columns.map((column) => ({ state: column.state, biome: column.biomeLabel, color: column.color })),
      sand: sand ? {
        applied: sand.dataset.sandApplied,
        settledColumns: sand.dataset.sandSettledColumns,
        generating: sand.dataset.sandGenerating,
        meshReady: sand.dataset.sandMeshReady,
        particles: sand.dataset.sandParticles,
        flowGrains: sand.dataset.sandFlowGrains,
        settledGrains: sand.dataset.sandSettledGrains,
        running: sand.dataset.sandRunning,
        phase: sand.dataset.sandPhase,
        ariaLabel: sand.getAttribute('aria-label'),
      } : null,
      hotkeys: document.querySelector('.aska-loading-hotkeys')?.textContent ?? '',
    };
  });
  console.log('[LOADING FLOW] live loading snapshot', JSON.stringify({ tier, loadingSnapshot }));
  let reportPath = null;
  if (capturePath) {
    const absoluteCapturePath = path.resolve(capturePath);
    mkdirSync(path.dirname(absoluteCapturePath), { recursive: true });
    await page.screenshot({ path: absoluteCapturePath, timeout: 240_000 });
    reportPath = absoluteCapturePath.replace(/\.(png|jpe?g)$/i, '.json');
    writeFileSync(reportPath, JSON.stringify({
      captureDateLocal,
      captureKind: 'UI layout capture; headless Chromium + SwiftShader; actual in-app loading state; not target-GPU or headed-browser performance evidence',
      tier,
      viewport: [1280, 800],
      devicePixelRatio: 1,
      screenshot: path.basename(absoluteCapturePath),
      loadingSnapshot,
      browserErrors: errors,
    }, null, 2) + '\n');
  }
  if (captureOnly) {
    console.log('[LOADING SCREEN CAPTURE] PASS', JSON.stringify({ tier, loadingSnapshot, screenshot: capturePath || null, report: reportPath, errors }));
  } else {
  await page.waitForFunction(() => window.__askaInput?.() === 'PLAYING'
    || !!document.querySelector('.aska-loading-error'), null, { timeout: 90_000 });
  const loadingFailure = await page.locator('.aska-loading-error').count();
  if (loadingFailure) {
    const message = await page.locator('.aska-loading-error').innerText();
    const failureState = await page.evaluate(() => ({ state: window.__askaInput?.(), progress: window.__askaLastLoadingProgress ?? null }));
    throw new Error(`recoverable load failure: ${message}; ${JSON.stringify(failureState)}`);
  }
  await page.waitForFunction(() => !document.querySelector('.aska-menu')?.classList.contains('open')
    && !document.querySelector('.aska-loading-layout'), null, { timeout: 20_000 });
  await page.waitForFunction(() => !document.getElementById('pointer-hint')?.classList.contains('hidden'), null, { timeout: 20_000 });
  const pointerDebug = await page.evaluate(() => {
    const router = window.__askaMotion?.();
    return {
      locked: !!document.pointerLockElement,
      hintHidden: document.getElementById('pointer-hint')?.classList.contains('hidden') ?? true,
      inputLog: window.__askaInputLog?.() ?? [],
      url: location.search,
      router: router ? {
        state: router.current,
        wantLock: router.wantLock,
        lockAttempts: router.lockAttempts,
        disabled: router.deps?.disabled?.(),
        hasGame: router.deps?.hasGame?.(),
      } : null,
    };
  });
  console.log('[LOADING FLOW] pointer-lock fallback probe', JSON.stringify(pointerDebug));
  const final = await page.evaluate(() => ({
    state: window.__askaInput?.() ?? null,
    menuOpen: !!document.querySelector('.aska-menu.open'),
    loadingLayoutCount: document.querySelectorAll('.aska-loading-layout').length,
    lockOverlayHidden: document.getElementById('lock-overlay')?.classList.contains('hidden') ?? false,
    pointerHintVisible: !document.getElementById('pointer-hint')?.classList.contains('hidden'),
    progress: window.__askaLastLoadingProgress ?? null,
    hudVisible: !document.getElementById('crosshair')?.classList.contains('hidden'),
    sandDispose: (() => {
      const root = document.querySelector('.aska-menu');
      return root ? {
        disposed: root.dataset.loadingSandDisposed === 'true',
        running: root.dataset.loadingSandRunning === 'true',
        ownerCleared: root.dataset.loadingSandOwnerCleared === 'true',
      } : null;
    })(),
  }));

  assert.equal(final.state, 'PLAYING', 'automatic entry reaches PLAYING');
  assert.equal(final.menuOpen, false, 'main/loading menu is closed');
  assert.equal(final.loadingLayoutCount, 0, 'loading DOM is removed after entry');
  assert.equal(final.lockOverlayHidden, true, 'no blocking start-game overlay remains');
  assert.equal(final.pointerHintVisible, true, 'pointer-lock denial shows a non-modal hint');
  assert.equal(final.hudVisible, true, 'HUD is visible after direct entry');
  assert.deepEqual(final.sandDispose, { disposed: true, running: false, ownerCleared: true },
    'loading sand animation is disposed before its canvas leaves the loading DOM');
  assert(['ready', 'background'].includes(final.progress?.phase), 'loading completes or enters the truthful background-streaming path');
  assert(final.progress?.safeApplied === final.progress?.safePlanned && final.progress.safePlanned > 0,
    'direct entry requires the complete collision footprint to be applied');
  if (final.progress?.phase === 'ready') {
    assert.equal(final.progress.percent, 100, '100% is reserved for the full target and renderer warm-up');
    assert.equal(final.progress.planned, final.progress.applied);
    assert.equal(final.progress.warmupFrames, 20);
  } else {
    assert(final.progress.percent < 100, 'timeout partial entry never claims 100%');
  }
  assert(loadingSnapshot.hotkeys.includes('WASD') && loadingSnapshot.hotkeys.includes('Esc') && loadingSnapshot.hotkeys.includes('H'));
  assert.equal(errors.length, 0, `browser errors: ${errors.join('\n')}`);

  console.log('[LOADING FLOW] PASS', JSON.stringify({ tier, loadingSnapshot, final, screenshot: capturePath || null, report: reportPath, errors }));
  }
} finally {
  await cleanup();
}
