import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';

const OUT = path.resolve(process.env.QA_OUTPUT_DIR ?? 'docs/qa/phase-5-4-5/visual-acceptance-final');
const REPORT = path.join(OUT, '00-empty-start-report.json');
const IMAGE = path.join(OUT, '00-empty-start-help-overlay.png');
const OVERWRITE = process.env.QA_OVERWRITE === '1';
const VERSION = '0.0.0.5-6';
const VIEWPORT = { width: 1280, height: 800 };

const existingEvidence = [REPORT, IMAGE].filter((file) => existsSync(file));
if (existingEvidence.length && !OVERWRITE) {
  throw new Error(`Refusing to overwrite gameplay-start evidence in ${OUT}; set QA_OVERWRITE=1 only for an intentional recapture: ${existingEvidence.map((file) => path.basename(file)).join(', ')}`);
}
mkdirSync(OUT, { recursive: true });

const report = {
  phase: '5.4.5',
  purpose: 'Visual smoke of fresh-game empty inventory, H help panel, and zero-item wood-to-workbench tutorial.',
  version: VERSION,
  capturedAtLocalDate: '2026-12-07',
  viewport: VIEWPORT,
  query: '?autostart=1&seed=1&radius=1&ssgi=off&light=low&precip=0',
  checks: {},
  screenshot: null,
  browserErrors: [],
  result: 'FAIL',
};
let server, browser, page;
try {
  server = await createServer({ root: '.', configFile: 'vite.config.ts', server: { host: '127.0.0.1', port: 0, strictPort: false } });
  await server.listen();
  const address = server.httpServer.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  if (!port) throw new Error('Vite did not bind an ephemeral port');

  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  page.on('console', (message) => { if (message.type() === 'error') report.browserErrors.push(message.text()); });
  page.on('pageerror', (error) => report.browserErrors.push(error.stack ?? String(error)));
  await page.goto(`http://127.0.0.1:${port}/index.html${report.query}`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  await page.waitForFunction(() => typeof window.__askaPump === 'function' && !!window.__game, null, { timeout: 240_000 });
  await page.waitForFunction(() => {
    const p = window.__game?.streamingProgress;
    return !!p?.ready && p.queue === 0 && (window.__game?.world?.stats?.chunks ?? 0) > 0;
  }, null, { timeout: 240_000 });

  report.checks.runtimeReady = true;
  report.checks.lockOverlayInitialState = await page.evaluate(() => {
    const overlay = document.getElementById('lock-overlay');
    if (!overlay) return { exists: false, visible: false };
    const style = getComputedStyle(overlay);
    const bounds = overlay.getBoundingClientRect();
    const visible = !overlay.classList.contains('hidden') && style.display !== 'none'
      && style.visibility !== 'hidden' && Number(style.opacity) > 0
      && bounds.width > 0 && bounds.height > 0;
    return {
      exists: true,
      hiddenClass: overlay.classList.contains('hidden'),
      display: style.display,
      visibility: style.visibility,
      opacity: style.opacity,
      bounds: { x: Math.round(bounds.x), y: Math.round(bounds.y), width: Math.round(bounds.width), height: Math.round(bounds.height) },
      visible,
    };
  });
  report.checks.lockOverlayVisibleOnFreshStart = report.checks.lockOverlayInitialState.visible;
  report.checks.streamingDrained = await page.evaluate(() => ({
    progress: window.__game.streamingProgress,
    chunks: window.__game.world.stats.chunks,
  }));
  report.checks.inventoryEmpty = await page.evaluate(() => {
    const inventory = window.__game?.inventoryScreen?.inventory;
    return !!inventory && [...inventory.hotbar, ...inventory.main, ...inventory.craft, ...inventory.armor].every((slot) => slot === null);
  });
  await page.evaluate(() => {
    document.getElementById('lock-overlay')?.classList.add('hidden');
    for (const id of ['crosshair', 'break-progress', 'fps']) document.getElementById(id)?.classList.add('hidden');
  });
  report.checks.lockOverlayHidden = await page.evaluate(() => {
    const overlay = document.getElementById('lock-overlay');
    return !!overlay && (overlay.classList.contains('hidden') || getComputedStyle(overlay).display === 'none');
  });
  report.checks.captureHudClean = await page.evaluate(() => ['crosshair', 'break-progress', 'fps'].every((id) =>
    document.getElementById(id)?.classList.contains('hidden')));

  await page.keyboard.press('h');
  const panel = page.locator('#help-panel');
  await page.waitForFunction(() => !document.getElementById('help-panel')?.classList.contains('hidden'));
  report.checks.helpVisible = await panel.isVisible();
  report.checks.lockOverlayHiddenAfterHelp = await page.evaluate(() => {
    const overlay = document.getElementById('lock-overlay');
    return !!overlay && (overlay.classList.contains('hidden') || getComputedStyle(overlay).display === 'none');
  });
  report.checks.helpText = (await panel.innerText()).replace(/\s+/g, ' ').trim();
  report.checks.tutorialContent = [
    'Стартовый инвентарь пуст',
    '1 бревно → 4 доски',
    '4 доски → верстак',
    'ЛКМ',
    'ПКМ',
    'Нажми H снова',
  ].every((text) => report.checks.helpText.includes(text));
  report.checks.menuHidden = await page.evaluate(() => {
    const menu = document.querySelector('.aska-menu');
    return !menu || getComputedStyle(menu).display === 'none';
  });
  report.checks.hudPosition = (await page.locator('#pos').textContent())?.trim() ?? '';
  report.checks.hudPositionMatches = /^x\s+-?\d+(?:\.\d+)?\s+·\s+y\s+-?\d+(?:\.\d+)?\s+·\s+z\s+-?\d+(?:\.\d+)?$/.test(report.checks.hudPosition);
  report.checks.panelBounds = await panel.evaluate((element) => {
    const r = element.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height), viewportWidth: innerWidth, viewportHeight: innerHeight };
  });
  report.checks.panelFitsViewport = report.checks.panelBounds.x >= 0 && report.checks.panelBounds.y >= 0
    && report.checks.panelBounds.x + report.checks.panelBounds.width <= VIEWPORT.width
    && report.checks.panelBounds.y + report.checks.panelBounds.height <= VIEWPORT.height;
  await page.waitForTimeout(500);
  await page.screenshot({ path: IMAGE, fullPage: false, animations: 'disabled', timeout: 120_000 });
  const png = readFileSync(IMAGE);
  report.screenshot = { path: path.relative(process.cwd(), IMAGE), bytes: png.length, sha256: createHash('sha256').update(png).digest('hex') };

  await page.keyboard.press('h');
  report.checks.helpClosesOnSecondH = await page.locator('#help-panel').evaluate((element) => element.classList.contains('hidden'));
  report.checks.noBrowserErrors = report.browserErrors.length === 0;
  report.result = report.checks.runtimeReady && report.checks.inventoryEmpty && report.checks.lockOverlayVisibleOnFreshStart
    && report.checks.lockOverlayHidden && report.checks.captureHudClean && report.checks.lockOverlayHiddenAfterHelp
    && report.checks.helpVisible && report.checks.tutorialContent && report.checks.menuHidden
    && report.checks.hudPositionMatches && report.checks.panelFitsViewport
    && report.checks.helpClosesOnSecondH && report.checks.noBrowserErrors ? 'PASS' : 'FAIL';
} catch (error) {
  report.browserErrors.push(`fatal: ${error?.stack ?? error}`);
  report.result = 'FAIL';
} finally {
  writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  await page?.close().catch(() => {});
  await browser?.close().catch(() => {});
  await server?.close().catch(() => {});
}
console.log(JSON.stringify(report, null, 2));
console.log(`Report: ${path.relative(process.cwd(), REPORT)}`);
if (report.result !== 'PASS') process.exitCode = 1;
