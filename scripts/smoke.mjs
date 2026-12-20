/**
 * Runtime logic smoke (the visual/perf run is separate): verifies startup,
 * built-in self-tests, worker chunk generation and an empty chunk queue without
 * waiting for SwiftShader screenshots. Optional screenshot output is allowed
 * only under docs/qa/phase-5-3/ via SMOKE_SHOT.
 */
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';

const port = await new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.once('error', reject);
  srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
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
  if (!serving) throw new Error('Vite did not start');

  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  const errors = [];
  const logs = [];
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); const t = msg.text(); if (t.includes('OVERALL:')) logs.push(t); });
  page.on('pageerror', (err) => errors.push(err.stack ?? String(err)));
  await page.goto(`${base}?autostart=1&radius=1&ssgi=off&light=low&precip=0`, { waitUntil: 'domcontentloaded', timeout: 120_000 });

  const timeout = Number(process.env.SMOKE_LOGIC_TIMEOUT_MS) || 240_000;
  await page.waitForFunction(() => typeof window.__askaPump === 'function' && !!window.__game, { timeout });
  const start = Date.now();
  let state = null;
  while (Date.now() - start < timeout) {
    state = await page.evaluate(() => ({
      progress: window.__game?.streamingProgress ?? null,
      chunks: window.__game?.world?.stats?.chunks ?? 0,
      pump: typeof window.__askaPump,
    }));
    if (state.progress?.ready && state.progress.queue === 0 && state.chunks > 0) break;
    await delay(250);
  }
  const ready = state?.pump === 'function';
  const drained = !!state?.progress?.ready && state.progress.queue === 0 && state.chunks > 0;
  console.log('[SMOKE] runtime ready:', ready ? 'PASS' : 'FAIL');
  console.log('[SMOKE] chunks drained:', drained ? 'PASS' : 'FAIL', JSON.stringify(state));
  console.log('[SMOKE] built-in tests:', logs.length ? logs.join(' | ') : 'no OVERALL log observed');

  // The headless context verifies wiring only; its timings are not target-GPU evidence.
  const profilerProbe = await page.evaluate(() => {
    const profile = window.__askaProfile?.(33.3);
    return {
      profile: profile ?? null,
      urlQuery: window.location.search,
      present: !!profile,
      passes: Array.isArray(profile?.passes) ? profile.passes.map((pass) => pass.name) : [],
      averageFps: profile?.averageFps,
      renderer: !!profile?.renderer,
      chain: !!profile?.chain,
      gpuQuerySupport: profile?.gpuQuerySupport ?? null,
      targets: profile?.renderTargetMemoryDetails ?? [],
      estimateComplete: profile?.renderTargetMemoryEstimateComplete ?? null,
    };
  });
  const profilePass = profilerProbe.present && profilerProbe.passes.includes('fx:main')
    && Number.isFinite(profilerProbe.averageFps) && profilerProbe.renderer && profilerProbe.chain
    && profilerProbe.gpuQuerySupport !== null && profilerProbe.estimateComplete === false;
  console.log('[SMOKE] FrameProfiler ordinary composer + metadata:', profilePass ? 'PASS' : 'FAIL', JSON.stringify(profilerProbe));

  const ssaoProbe = await page.evaluate(() => {
    const game = window.__game;
    if (!game || typeof game.buildComposer !== 'function') return null;
    const url = new URL(window.location.href);
    const setQuery = (value) => {
      if (value === null) url.searchParams.delete('ssao');
      else url.searchParams.set('ssao', value);
      window.history.replaceState({}, '', url);
    };
    const inspect = () => window.__askaChain?.() ?? null;

    setQuery(null);
    game.applySettings({ ...game.settings, ssao: true });
    const uiOn = inspect();
    game.applySettings({ ...game.settings, ssao: false });
    const uiOff = inspect();

    setQuery('on');
    game.settings = { ...game.settings, ssao: false };
    game.buildComposer();
    const forcedOn = inspect();

    setQuery('off');
    game.settings = { ...game.settings, ssao: true };
    game.buildComposer();
    const forcedOff = inspect();
    return { forcedOn, forcedOff, uiOn, uiOff };
  });
  const chainHasSsao = (chain, enabled) => !!chain
    && chain.ssao === enabled && chain.ssaoEnabled === enabled
    && chain.normalPass === enabled
    && chain.passes.includes('normal') === enabled;
  const ssaoPass = chainHasSsao(ssaoProbe?.forcedOn, true)
    && chainHasSsao(ssaoProbe?.forcedOff, false)
    && chainHasSsao(ssaoProbe?.uiOn, true)
    && chainHasSsao(ssaoProbe?.uiOff, false);
  console.log('[SMOKE] SSAO query/UI → NormalPass wiring:', ssaoPass ? 'PASS' : 'FAIL', JSON.stringify(ssaoProbe));

  // Validate actual Three.js shadow render targets (not just declared settings)
  // at startup and across preset transitions. Each direct render forces lazy
  // WebGLRenderTarget allocation for the active cascades.
  const shadowProbe = await page.evaluate(() => {
    const game = window.__game;
    if (!game || typeof game.applySettings !== 'function' || !game.cascades) return null;
    const inspect = (label, expected) => {
      const chain = window.__askaChain?.();
      const targets = chain?.shadowTargets ?? [];
      const active = targets.filter((target) => target.active);
      const inactive = targets.filter((target) => !target.active);
      const sizesMatch = active.every((target) =>
        target.configuredSize?.[0] === expected.size
        && target.configuredSize?.[1] === expected.size
        && target.allocatedSize?.[0] === expected.size
        && target.allocatedSize?.[1] === expected.size);
      const inactiveClean = inactive.every((target) => target.allocatedSize === null);
      return {
        label,
        expected,
        settings: { tier: game.settings.tier, size: game.settings.shadowMapSize, cascades: game.settings.shadowCascades },
        shadowPreset: chain?.shadowPreset ?? null,
        targets,
        allocatedActiveCount: active.filter((target) => target.allocatedSize !== null).length,
        pass: !!chain
          && targets.length === 2
          && game.settings.tier === expected.tier
          && game.settings.shadowMapSize === expected.size
          && game.settings.shadowCascades === expected.cascades
          && chain.shadowPreset?.requestedMapSize === expected.size
          && chain.shadowPreset?.effectiveMapSize === expected.size
          && chain.shadowPreset?.activeCascades === expected.cascades
          && active.length === expected.cascades
          && active.every((target) => target.allocatedSize !== null)
          && sizesMatch
          && inactiveClean,
      };
    };
    const forceRender = () => game.renderer.render(game.scene, game.camera);
    const original = { ...game.settings };
    const startupExpected = {
      tier: original.tier,
      size: original.shadowMapSize,
      cascades: original.shadowCascades,
    };
    const startup = (() => { forceRender(); return inspect('startup', startupExpected); })();
    const transitions = [];
    for (const expected of [
      { tier: 'ultra', size: 4096, cascades: 2 },
      { tier: 'low', size: 1024, cascades: 1 },
      { tier: 'medium', size: 2048, cascades: 2 },
      { tier: 'high', size: 2048, cascades: 2 },
      { tier: 'low', size: 1024, cascades: 1 },
      { tier: 'ultra', size: 4096, cascades: 2 },
    ]) {
      game.applySettings({ ...game.settings, tier: expected.tier, shadowMapSize: expected.size, shadowCascades: expected.cascades });
      forceRender();
      transitions.push(inspect(`${expected.tier}-${expected.size}-${expected.cascades}`, expected));
    }
    game.applySettings(original);
    forceRender();
    const restored = inspect('restored-startup-settings', startupExpected);
    return {
      startup,
      transitions,
      restored,
      pass: startup.pass && transitions.every((result) => result.pass) && restored.pass,
    };
  });
  const shadowPass = !!shadowProbe?.pass;
  console.log('[SMOKE] Shadow presets → actual allocated targets/count:', shadowPass ? 'PASS' : 'FAIL', JSON.stringify(shadowProbe));

  const velocityProbe = await page.evaluate(() => {
    const game = window.__game;
    if (!game || typeof game.buildComposer !== 'function') return null;
    const url = new URL(window.location.href);
    const keys = ['velocity', 'ssgi', 'ssao', 'traa'];
    const previous = Object.fromEntries(keys.map((key) => [key, url.searchParams.get(key)]));
    url.searchParams.set('velocity', 'only');
    url.searchParams.set('ssgi', 'off');
    url.searchParams.set('ssao', 'off');
    url.searchParams.set('traa', 'off');
    window.history.replaceState({}, '', url);
    game.buildComposer();
    const diagnostic = window.__askaChain?.() ?? null;
    for (const key of keys) {
      if (previous[key] === null) url.searchParams.delete(key);
      else url.searchParams.set(key, previous[key]);
    }
    window.history.replaceState({}, '', url);
    game.buildComposer();
    return { diagnostic, pass: !!diagnostic?.velocityOnlyDiagnostic && diagnostic.velocity
      && diagnostic.passes.includes('velocity') && !diagnostic.ssgi && !diagnostic.ssao && !diagnostic.traa };
  });
  const velocityPass = !!velocityProbe?.pass;
  console.log('[SMOKE] velocity-only diagnostic (without SSGI/SSAO/TRAA):', velocityPass ? 'PASS' : 'FAIL', JSON.stringify(velocityProbe));
  console.log('[SMOKE] browser errors:', errors.length ? errors.join('\n') : 'none');

  const failedSelfTest = logs.some((line) => /OVERALL:\s*FAIL/i.test(line));
  const inventoryEmpty = await page.evaluate(() => {
    const inv = window.__game?.inventoryScreen?.inventory;
    return !!inv && [...inv.hotbar, ...inv.main, ...inv.craft, ...inv.armor].every((slot) => slot === null);
  });
  const tntInputProbe = await page.evaluate(() => {
    const game = window.__game;
    const inventory = game?.inventoryScreen?.inventory;
    if (!game || !inventory || !game.renderer?.domElement || !game.tntFuses) return { pass: false, reason: 'game or TNT hooks missing' };
    const x = 1_000_000, y = 32, z = -1_000_000;
    const key = `${x},${y},${z}`;
    const previousHit = game.currentHit;
    const previousSlot = inventory.hotbar[0] ? { ...inventory.hotbar[0] } : null;
    const previousSelected = inventory.selected;
    const previousRaw = game.world.editLog.get(key);
    const previousFuses = game.tntFuses.snapshot();
    const lockDescriptor = Object.getOwnPropertyDescriptor(game.player, 'isLocked');
    let result = { pass: false, reason: 'right-click did not arm TNT' };
    try {
      Object.defineProperty(game.player, 'isLocked', { configurable: true, value: true });
      inventory.hotbar[0] = { id: 32, count: 1, durability: 0 }; // Torch; ignition must not consume it.
      inventory.setSelected(0);
      game.world.editLog.set(key, 98); // TNT=98; sparse world edit avoids loading a distant chunk.
      game.currentHit = { x, y, z, nx: 0, ny: 1, nz: 0, distance: 1, point: null };
      const rightClick = () => game.renderer.domElement.dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true, cancelable: true }));
      rightClick();
      const firstRemaining = game.tntFuses.remainingMsAt(x, y, z);
      let detonations = 0;
      game.tntFuses.tick(125, () => true, () => detonations++);
      rightClick(); // A second ignition input must not reset the clock.
      const secondRemaining = game.tntFuses.remainingMsAt(x, y, z);
      const torch = inventory.hotbar[0];
      result = {
        pass: firstRemaining === 3000 && secondRemaining === 2875 && game.tntFuses.size === 1
          && torch?.id === 32 && torch.count === 1 && detonations === 0,
        firstRemaining, secondRemaining, fuseCount: game.tntFuses.size,
        torchCount: torch?.count ?? 0, detonations,
      };
    } catch (error) {
      result = { pass: false, reason: error instanceof Error ? error.message : String(error) };
    } finally {
      if (previousRaw === undefined) game.world.editLog.delete(key);
      else game.world.editLog.set(key, previousRaw);
      game.tntFuses.restore(previousFuses, (fx, fy, fz) => (game.world.getBlockWorld(fx, fy, fz) & 0x7fff) === 98);
      game.currentHit = previousHit;
      inventory.hotbar[0] = previousSlot;
      inventory.setSelected(previousSelected);
      game.inventoryScreen.renderAll();
      game.refreshTntStatus?.();
      if (lockDescriptor) Object.defineProperty(game.player, 'isLocked', lockDescriptor);
      else delete game.player.isLocked;
    }
    return result;
  });
  const tntInputPass = !!tntInputProbe?.pass;
  console.log('[SMOKE] TNT right-click ignition / torch retained / fuse not reset:', tntInputPass ? 'PASS' : 'FAIL', JSON.stringify(tntInputProbe));
  const keyboardFixtureReady = await page.evaluate(() => {
    const screen = window.__game?.inventoryScreen;
    if (!screen || screen.isOpen) return false;
    const inventory = screen.inventory;
    if (![...inventory.hotbar, ...inventory.main, ...inventory.craft, ...inventory.armor].every((slot) => slot === null)) return false;
    inventory.setSlot('main', 0, { id: 1, count: 1, durability: 0 });
    screen.open();
    return true;
  });
  let keyboardItemPicked = false;
  let keyboardItemPlaced = false;
  let keyboardSemanticsPass = false;
  let keyboardCleanupPass = false;
  if (keyboardFixtureReady) {
    const firstSlot = page.locator('#inv-main [data-slot-index="0"]');
    const secondSlot = page.locator('#inv-main [data-slot-index="1"]');
    await firstSlot.focus();
    await page.keyboard.press('Space');
    keyboardItemPicked = await page.evaluate(() => {
      const screen = window.__game?.inventoryScreen;
      return !!screen?.heldStack && screen.heldStack.id === 1 && screen.inventory.main[0] === null;
    });
    await secondSlot.focus();
    await page.keyboard.press('Enter');
    keyboardItemPlaced = await page.evaluate(() => {
      const screen = window.__game?.inventoryScreen;
      return !screen?.heldStack && screen?.inventory.main[1]?.id === 1 && screen.inventory.main[1]?.count === 1;
    });
    keyboardSemanticsPass = await page.evaluate(() => {
      const mainSlot = document.querySelector('#inv-main [data-slot-index="0"]');
      const selectedHotbarSlot = document.querySelector('#hotbar .hotbar-slot[data-slot-index="0"]');
      const unselectedHotbarSlot = document.querySelector('#hotbar .hotbar-slot[data-slot-index="1"]');
      const selectedInventoryHotbarSlot = document.querySelector('#inv-hotbar .inv-slot[data-slot-index="0"]');
      const unselectedInventoryHotbarSlot = document.querySelector('#inv-hotbar .inv-slot[data-slot-index="1"]');
      return mainSlot?.getAttribute('role') === 'button'
        && !mainSlot.hasAttribute('aria-pressed')
        && selectedHotbarSlot?.getAttribute('aria-pressed') === 'true'
        && unselectedHotbarSlot?.getAttribute('aria-pressed') === 'false'
        && selectedHotbarSlot?.getAttribute('aria-keyshortcuts') === '1'
        && selectedInventoryHotbarSlot?.getAttribute('aria-pressed') === 'true'
        && selectedInventoryHotbarSlot.classList.contains('active')
        && unselectedInventoryHotbarSlot?.getAttribute('aria-pressed') === 'false';
    });
  }
  let recipeBookUiProbe = { pass: false, handAutofill: false, furnaceAutofill: false, filters: false };
  if (keyboardFixtureReady) {
    // These controls are inside a large nested scroll panel. Playwright's
    // locator.click() may keep trying to auto-scroll the selected row even
    // when it is already visible; use the real mouse at the checked hit target.
    const clickUiTarget = async (locator) => {
      // Avoid Playwright's stability wait on a nested recipe row: under
      // SwiftShader that row can keep being repainted while the menu animates.
      // An explicit instant DOM scroll is followed by a real center-hit check.
      await locator.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }));
      await page.waitForTimeout(40);
      if (!await locator.isVisible() || !await locator.isEnabled()) throw new Error('UI target is not actionable');
      const box = await locator.boundingBox();
      if (!box) throw new Error('UI target has no rendered box');
      const hit = await locator.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const target = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !!target && (target === el || el.contains(target));
      });
      if (!hit) throw new Error('UI target is covered at its center point');
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    };
    await page.evaluate(() => {
      const screen = window.__game.inventoryScreen;
      const inv = screen.inventory;
      for (const slots of [inv.hotbar, inv.main, inv.craft, inv.armor]) slots.fill(null);
      inv.main[0] = { id: 333, count: 6, durability: 0 }; // TeaLeaf
      screen.renderAll();
    });
    await page.locator('#recipe-book-toggle').click();
    await page.locator('#recipe-book-search').fill('зелёный чай');
    await page.locator('#recipe-book-ingredient').fill('чайный лист');
    await page.locator('[data-recipe-category="food"]').click();
    const teaRow = page.locator('#recipe-book-list [data-recipe-key="craft:hand:334"]');
    const teaRowText = await teaRow.innerText().catch(() => '');
    const filterPass = teaRowText.includes('Инвентарь') && teaRowText.includes('Доступно')
      && await page.locator('#recipe-book-toggle').getAttribute('aria-expanded') === 'true'
      && await page.locator('[data-recipe-category="food"]').getAttribute('aria-pressed') === 'true';
    await clickUiTarget(teaRow);
    await clickUiTarget(page.locator('.recipe-book-autofill'));
    const handAutofill = await page.evaluate(() => {
      const screen = window.__game.inventoryScreen;
      return !screen.recipeBookOpen && screen.currentRecipe?.out.id === 334
        && screen.inventory.craft[0]?.id === 333 && screen.inventory.craft[0]?.count === 6
        && screen.inventory.totalCount(333) === 6;
    });

    const furnaceFixtureReady = await page.evaluate(() => {
      const screen = window.__game.inventoryScreen;
      if (screen.isOpen) screen.close();
      const inv = screen.inventory;
      for (const slots of [inv.hotbar, inv.main, inv.craft, inv.armor]) slots.fill(null);
      inv.addItem(31, 2); // IronOre
      inv.addItem(280, 1); // Coal
      window.__recipeBookFurnaceFixture = { input: null, fuel: null, output: null, progress: 0, burnTime: 0, burnDuration: 0 };
      screen.openFurnace(window.__recipeBookFurnaceFixture);
      return screen.isOpen;
    });
    let furnaceAutofill = false;
    if (furnaceFixtureReady) {
      await page.locator('#recipe-book-toggle').click();
      await page.locator('#recipe-book-search').fill('железный слиток');
      await page.locator('#recipe-book-ingredient').fill('железная руда');
      await page.locator('[data-recipe-category="furnace"]').click();
      const ironRow = page.locator('#recipe-book-list [data-recipe-key="smelt:iron_ingot"]');
      const ironText = await ironRow.innerText().catch(() => '');
      furnaceAutofill = ironText.includes('Печь') && ironText.includes('топливо есть')
        && await page.locator('#recipe-book-station').inputValue() === 'current';
      await clickUiTarget(ironRow);
      await clickUiTarget(page.locator('.recipe-book-autofill'));
      furnaceAutofill = furnaceAutofill && await page.evaluate(() => {
        const screen = window.__game.inventoryScreen;
        const state = window.__recipeBookFurnaceFixture;
        return !screen.recipeBookOpen && state.input?.id === 31 && state.input.count === 2
          && state.fuel?.id === 280 && state.fuel.count === 1
          && screen.inventory.totalCount(31) === 0 && screen.inventory.totalCount(280) === 0;
      });
    }
    recipeBookUiProbe = { pass: filterPass && handAutofill && furnaceAutofill, handAutofill, furnaceAutofill, filters: filterPass };
  }
  keyboardCleanupPass = await page.evaluate(() => {
    const screen = window.__game?.inventoryScreen;
    if (!screen) return false;
    if (screen.isOpen) screen.close();
    for (const slots of [screen.inventory.hotbar, screen.inventory.main, screen.inventory.craft, screen.inventory.armor]) slots.fill(null);
    screen.setSelected(0);
    screen.renderAll();
    return [...screen.inventory.hotbar, ...screen.inventory.main, ...screen.inventory.craft, ...screen.inventory.armor].every((slot) => slot === null);
  });
  const inventoryKeyboardPass = keyboardFixtureReady && keyboardItemPicked && keyboardItemPlaced
    && keyboardSemanticsPass && keyboardCleanupPass;
  await page.keyboard.press('h');
  const helpOpen = await page.locator('#help-panel').evaluate((el) => !el.classList.contains('hidden'));
  const helpExplainsStart = await page.locator('#help-panel').innerText().then((text) =>
    text.includes('Стартовый инвентарь пуст') && text.includes('1 бревно') && text.includes('верстак'));
  await page.keyboard.press('h');
  const helpClosed = await page.locator('#help-panel').evaluate((el) => el.classList.contains('hidden'));
  console.log('[SMOKE] starting inventory/hotbar empty:', inventoryEmpty ? 'PASS' : 'FAIL');
  console.log('[SMOKE] inventory keyboard access / ARIA semantics:', inventoryKeyboardPass ? 'PASS' : 'FAIL', JSON.stringify({ keyboardFixtureReady, keyboardItemPicked, keyboardItemPlaced, keyboardSemanticsPass, keyboardCleanupPass }));
  console.log('[SMOKE] recipe book filters / 2x2 autofill / furnace autofill:', recipeBookUiProbe.pass ? 'PASS' : 'FAIL', JSON.stringify(recipeBookUiProbe));
  console.log('[SMOKE] H tutorial/help, zero-item crafting progression:', helpOpen && helpClosed && helpExplainsStart ? 'PASS' : 'FAIL');
  if (process.env.SMOKE_SHOT) {
    const shotPath = path.resolve(process.env.SMOKE_SHOT);
    const allowedRoot = path.resolve('docs/qa/phase-5-3') + path.sep;
    if (!shotPath.startsWith(allowedRoot)) throw new Error('SMOKE_SHOT must be inside docs/qa/phase-5-3/');
    mkdirSync(path.dirname(shotPath), { recursive: true });
    await page.screenshot({ path: shotPath, timeout: 120_000 });
    console.log('[SMOKE] screenshot:', shotPath);
  }
  const pass = ready && drained && profilerProbe.present && profilePass && ssaoPass && shadowPass && velocityPass
    && tntInputPass && inventoryEmpty && inventoryKeyboardPass && recipeBookUiProbe.pass
    && helpOpen && helpClosed && helpExplainsStart && !errors.length && !failedSelfTest;
  const capturedAt = new Date().toISOString(); // Node host UTC; not Arena user-local date.
  const stamp = capturedAt.replace(/[:.]/g, '-');
  const rawRoot = path.resolve('docs/qa/phase-5-4-6/raw') + path.sep;
  const rawPath = path.resolve(process.env.SMOKE_QA_RAW_OUT
    || `docs/qa/phase-5-4-6/raw/frame-profiler-smoke-swiftshader-${stamp}.json`);
  if (!rawPath.startsWith(rawRoot)) throw new Error('SMOKE_QA_RAW_OUT must stay inside docs/qa/phase-5-4-6/raw/');
  mkdirSync(path.dirname(rawPath), { recursive: true });
  const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const sourceDirty = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim().length > 0;
  writeFileSync(rawPath, JSON.stringify({
    phase: '5.4.6',
    capturedAt,
    captureClock: 'Node host UTC (Arena user-local date is maintained separately in the QA README)',
    sourceCommit,
    sourceDirty,
    version: JSON.parse(readFileSync('package.json', 'utf8')).version,
    captureKind: 'headless Chromium + SwiftShader; harness correctness only, never target-GPU performance acceptance',
    viewport: [800, 600],
    initialUrlQuery: profilerProbe.urlQuery,
    checks: {
      runtimeReady: ready,
      chunksDrained: drained,
      frameProfilerOrdinaryComposerAndMetadata: profilePass,
      ssaoQueryAndUiWiring: ssaoPass,
      shadowPresetActualTargets: shadowPass,
      velocityOnlyDiagnosticChain: velocityPass,
      tntRightClickIgnitionFuseAndTorchRetention: tntInputPass,
      inventoryEmpty,
      inventoryKeyboardAccess: inventoryKeyboardPass,
      recipeBookSearchCategoryIngredientFilters: recipeBookUiProbe.filters,
      recipeBookCraftAutofill2x2: recipeBookUiProbe.handAutofill,
      recipeBookFurnaceAutofill: recipeBookUiProbe.furnaceAutofill,
      helpOpen: helpOpen && helpExplainsStart,
      helpClosed,
      browserErrors: errors,
      selfTestLogs: logs,
      result: pass ? 'PASS' : 'FAIL',
    },
    profiler: profilerProbe.profile,
    ssao: ssaoProbe,
  }, null, 2));
  console.log('[SMOKE] raw evidence:', rawPath);
  console.log(`[SMOKE] RESULT: ${pass ? 'PASS' : 'FAIL'}`);
  await cleanup();
  process.exit(pass ? 0 : 1);
} catch (err) {
  console.error('[SMOKE] RESULT: FAIL —', err?.stack ?? err);
  await cleanup();
  process.exit(1);
}
