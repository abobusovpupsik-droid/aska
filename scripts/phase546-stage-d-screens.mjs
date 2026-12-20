import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const root = process.cwd();
const outDir = path.join(root, '.stage-d-staging');
mkdirSync(outDir, { recursive: true });
const port = await new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const value = server.address().port;
    server.close(() => resolve(value));
  });
});
const base = `http://127.0.0.1:${port}/`;
const vite = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: root, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
});
let browser;
const errors = [];
const captures = [];
const seen = new Set();
const viewport = { width: 1440, height: 900 };

async function stop() {
  await browser?.close().catch(() => {});
  try { process.kill(-vite.pid, 'SIGTERM'); } catch { vite.kill('SIGTERM'); }
}

try {
  let serving = false;
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(base)).ok) { serving = true; break; } } catch {}
    await delay(250);
  }
  assert.ok(serving, 'Vite dev server started');
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

  const menuPage = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  menuPage.setDefaultTimeout(30_000);
  menuPage.on('pageerror', (error) => errors.push(`menu pageerror: ${error.stack ?? String(error)}`));
  menuPage.on('console', (message) => { if (message.type() === 'error') errors.push(`menu console: ${message.text()}`); });
  menuPage.on('requestfailed', (request) => { if (!request.url().startsWith('data:')) errors.push(`menu requestfailed: ${request.url()} ${request.failure()?.errorText ?? ''}`); });
  await menuPage.addInitScript(() => {
    localStorage.setItem('aska.worlds.v1', JSON.stringify([{
      id: 'stage-d-visual-fixture', name: 'Демо-мир: Сосновая долина', seed: 24680,
      savedAt: Date.UTC(2026, 11, 7, 10, 0, 0), code: 'ASKA2.visual-fixture', data: {},
    }]));
  });
  await menuPage.goto(`${base}?backdrop=0`, { waitUntil: 'domcontentloaded' });
  await menuPage.waitForFunction(() => !!window.__askaMenu?.isOpen);
  await menuPage.evaluate(() => document.fonts.ready);
  await delay(250);

  async function clickText(page, text, rootSelector = '.aska-menu') {
    const button = page.locator(`${rootSelector} button`).filter({ hasText: new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }).first();
    assert.equal(await button.count(), 1, `button found: ${text}`);
    await button.click();
    await delay(120);
  }

  async function capture(page, fileName, screen, details = {}) {
    const filePath = path.join(outDir, fileName);
    await page.screenshot({ path: filePath, animations: 'disabled' });
    const bytes = readFileSync(filePath);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    seen.add(sha256);
    captures.push({
      file: fileName,
      screen,
      sha256,
      bytes: statSync(filePath).size,
      viewport: '1440×900 @ DPR 1',
      captureMethod: 'fresh Playwright browser screenshot from current DOM/runtime',
      ...details,
    });
  }

  // Main menu, populated saved-world picker, new-world form, and controls.
  await capture(menuPage, '01-main-menu.png', 'main-menu', { background: 'software-renderer capture with backdrop disabled; UI token/theme review' });
  await clickText(menuPage, 'ИГРАТЬ');
  await menuPage.waitForFunction(() => document.querySelector('.aska-menu h2')?.textContent?.includes('ВЫБОР МИРА'));
  await capture(menuPage, '02-worlds-list.png', 'worlds-list', { worldRows: 1, fixtureOnly: true });
  await clickText(menuPage, 'СОЗДАТЬ НОВЫЙ МИР');
  await menuPage.waitForFunction(() => document.querySelector('.aska-menu h2')?.textContent?.includes('НОВЫЙ МИР'));
  await menuPage.locator('#aska-world-name').fill('Сосновая долина');
  await menuPage.locator('#aska-world-seed').fill('24680');
  await capture(menuPage, '03-new-world-form.png', 'new-world-form', { fixture: { name: 'Сосновая долина', seed: 24680 } });
  await menuPage.evaluate(() => window.__askaMenu.open('main'));
  await clickText(menuPage, 'УПРАВЛЕНИЕ');
  await menuPage.waitForFunction(() => document.querySelector('.aska-menu h2')?.textContent?.includes('УПРАВЛЕНИЕ'));
  await capture(menuPage, '04-controls.png', 'controls', { rows: 11 });

  // Each preset is selected through its real segmented control before capture.
  await menuPage.evaluate(() => window.__askaMenu.open('main'));
  await clickText(menuPage, 'НАСТРОЙКИ');
  await menuPage.waitForFunction(() => document.querySelector('[aria-label="Пресет графики"]'));
  const presetLabels = [
    ['low', 'Низкие'], ['medium', 'Средние'], ['high', 'Высокие'], ['ultra', 'Ультра'],
  ];
  for (const [tier, label] of presetLabels) {
    const preset = menuPage.locator('[aria-label="Пресет графики"] button').filter({ hasText: label });
    assert.equal(await preset.count(), 1, `settings preset button ${label}`);
    await preset.click();
    await menuPage.waitForFunction((name) => {
      const selected = document.querySelector('[aria-label="Пресет графики"] button[aria-pressed="true"]');
      return selected?.textContent?.trim() === name;
    }, label);
    await menuPage.evaluate(() => {
      const outer = document.querySelector('.aska-menu__inner');
      const scroll = document.querySelector('.aska-scroll');
      if (outer) outer.scrollTop = 0;
      if (scroll) scroll.scrollTop = 0;
    });
    await capture(menuPage, `05-settings-${tier}.png`, `settings-${tier}`, { selectedPreset: tier, selectedLabel: label });
  }

  // Pause and the settings page entered from pause use the actual Menu states.
  await menuPage.evaluate(() => window.__askaMenu.open('pause'));
  await menuPage.waitForFunction(() => document.querySelector('.aska-menu h2')?.textContent?.includes('ПАУЗА'));
  await capture(menuPage, '09-pause-menu.png', 'pause-menu', { entry: 'Menu.open(pause)' });
  await clickText(menuPage, 'НАСТРОЙКИ');
  await menuPage.waitForFunction(() => document.querySelector('.aska-menu h2')?.textContent?.includes('НАСТРОЙКИ ГРАФИКИ'));
  await capture(menuPage, '10-pause-settings.png', 'pause-settings', { entry: 'pause → settings', selectedPreset: 'ultra' });
  await menuPage.close();

  // Help/hotkeys are opened by the actual H key in a running game runtime.
  const helpPage = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  helpPage.setDefaultTimeout(240_000);
  helpPage.on('pageerror', (error) => errors.push(`help pageerror: ${error.stack ?? String(error)}`));
  helpPage.on('console', (message) => { if (message.type() === 'error') errors.push(`help console: ${message.text()}`); });
  helpPage.on('requestfailed', (request) => { if (!request.url().startsWith('data:')) errors.push(`help requestfailed: ${request.url()} ${request.failure()?.errorText ?? ''}`); });
  const url = `${base}?autostart=1&seed=1&tier=low&radius=1&flora=0&light=low&ssgi=off&ssao=off&precip=0&fps=0&drain=1&backdrop=0`;
  await helpPage.goto(url, { waitUntil: 'domcontentloaded', timeout: 240_000 });
  await helpPage.waitForFunction(() => !!window.__game, null, { timeout: 240_000 });
  await helpPage.waitForFunction(() => {
    const game = window.__game;
    return !!game?.streamingProgress?.ready && game.streamingProgress.queue === 0;
  }, null, { timeout: 240_000 });
  await helpPage.evaluate(() => {
    window.__askaSetTimeOfDay?.(0.34);
    document.getElementById('lock-overlay')?.classList.add('hidden');
    document.getElementById('pointer-hint')?.classList.add('hidden');
  });
  await helpPage.keyboard.press('h');
  await helpPage.waitForFunction(() => !document.getElementById('help-panel')?.classList.contains('hidden'));
  await delay(200);
  await capture(helpPage, '11-help-hotkeys.png', 'help-hotkeys', { openAction: 'H key', worldSeed: 1, tier: 'low', environment: 'headless Chromium + SwiftShader; visual only' });
  await helpPage.close();

  assert.deepEqual(errors, [], `no browser errors: ${JSON.stringify(errors)}`);
  const manifest = {
    generatedAtUTC: new Date().toISOString(),
    userLocalDate: '2026-12-07',
    viewport: '1440×900 @ DPR 1',
    environment: 'Linux sandbox; headless Chromium + SwiftShader; no physical GPU acceptance implied',
    screenshots: captures,
    browserErrors: errors,
    uniqueness: { count: captures.length, uniqueHashes: seen.size },
    note: 'The 11 fresh menu/help PNGs are staging artifacts. After visual review, package their bytes into an inline-data HTML gallery to preserve the 54-file media-audit count; inventory empty/full/tooltip/focus frames already exist in visual-review-2026-12-19/.',
  };
  writeFileSync(path.join(outDir, 'capture-report.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log('[STAGE D UI CAPTURE] PASS', JSON.stringify({ screenshots: captures.length, uniqueHashes: seen.size, errors }));
} catch (error) {
  console.error('[STAGE D UI CAPTURE] FAIL', error?.stack ?? String(error));
  process.exitCode = 1;
} finally {
  await stop();
}
