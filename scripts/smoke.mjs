/**
 * Smoke-тест (Подшаг А): поднимает Vite, открывает игру в headless Chromium,
 * проверяет консоль на WebGL/shader-ошибки и делает скриншоты:
 *   screenshots/step5-light-forest.png — раннее утро, длинные тени деревьев
 *   screenshots/step5-light-sunset.png — закат, HG-зарево (?shot=sunset)
 *   screenshots/step5-light-cave.png   — пещера, Glowrock освещает стены (?shot=cave)
 * Качество по умолчанию: ?light=high (тени + SSAO на половинном разрешении).
 * Pointer Lock в headless не срабатывает — оверлей прячем принудительно.
 *
 * Запуск: npm run smoke
 * Выход: 0 — ок, 1 — ошибки в консоли / игра не поднялась.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';
import path from 'node:path';

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

const PORT = await getFreePort();
const URL = `http://127.0.0.1:${PORT}/`;
const SHOTS = 'screenshots';
mkdirSync(SHOTS, { recursive: true });

const viteBin = path.join(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js');
const vite = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
  cwd: process.cwd(),
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
});
vite.stdout.on('data', (d) => process.stdout.write(`[vite] ${d}`));
vite.stderr.on('data', (d) => process.stderr.write(`[vite] ${d}`));

async function waitForServer(timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(URL);
      if (res.ok) return;
    } catch { /* ещё не поднялся */ }
    await delay(500);
  }
  throw new Error('Vite server did not start in time');
}

async function hideOverlay(page) {
  await page.evaluate(() => {
    document.getElementById('lock-overlay')?.classList.add('hidden');
  });
}

async function waitForStreaming(page, timeoutMs = 60000) {
  // Ждём, пока очередь генерации опустеет (детерминированные кадры для скриншота)
  try {
    await page.waitForFunction(
      () => /в очереди:\s*0/.test(document.getElementById('stats')?.textContent ?? ''),
      { timeout: timeoutMs },
    );
  } catch {
    console.warn('[SMOKE] очередь генерации не опустела — снимаю как есть');
  }
}

async function shot(page, path) {
  // Таймауты щедрые: в headless-swiftshader кадр 960×540 с мипами и PBR
  // может считаться десятки секунд — это ограничение CPU-рендера, не игры.
  try {
    await page.screenshot({ path, timeout: 180000 });
  } catch (err) {
    console.warn(`[SMOKE] screenshot retry: ${path} (${String(err.message).split('\n')[0]})`);
    await page.screenshot({ path, timeout: 300000 });
  }
}

const consoleErrors = [];
const consoleLogs = [];

function attachConsole(page) {
  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error') consoleErrors.push(text);
    consoleLogs.push(`[${msg.type()}] ${text}`);
  });
  page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));
}

let exitCode = 0;
try {
  await waitForServer();

  const browser = await chromium.launch({
    headless: true,
    args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });

  // ===== Фаза 1: лес ранним утром =====
  const page1 = await browser.newPage({ viewport: { width: 960, height: 540 } });
  attachConsole(page1);
  await page1.goto(`${URL}?radius=2&shot=forest`, { waitUntil: 'networkidle', timeout: 60000 });
  await page1.waitForSelector('canvas', { timeout: 60000 });
  await delay(2500);
  await hideOverlay(page1);
  await waitForStreaming(page1);
  await delay(800);
  await shot(page1, `${SHOTS}/step5-light-forest.png`);
  const statsForest = await page1.textContent('#stats');
  console.log('[SMOKE] HUD forest:', statsForest);
  await page1.close();

  // ===== Фаза 2: закат =====
  const page2 = await browser.newPage({ viewport: { width: 960, height: 540 } });
  attachConsole(page2);
  await page2.goto(`${URL}?radius=2&shot=sunset`, { waitUntil: 'networkidle', timeout: 60000 });
  await page2.waitForSelector('canvas', { timeout: 60000 });
  await delay(2500);
  await hideOverlay(page2);
  await waitForStreaming(page2);
  await delay(800);
  await shot(page2, `${SHOTS}/step5-light-sunset.png`);
  const statsSunset = await page2.textContent('#stats');
  console.log('[SMOKE] HUD sunset:', statsSunset);
  await page2.close();

  // ===== Фаза 3: пещера с Glowrock =====
  const page3 = await browser.newPage({ viewport: { width: 960, height: 540 } });
  attachConsole(page3);
  await page3.goto(`${URL}?radius=2&shot=cave`, { waitUntil: 'networkidle', timeout: 60000 });
  await page3.waitForSelector('canvas', { timeout: 60000 });
  await delay(2500);
  await hideOverlay(page3);
  await waitForStreaming(page3);
  await delay(800);
  await shot(page3, `${SHOTS}/step5-light-cave.png`);
  const statsCave = await page3.textContent('#stats');
  console.log('[SMOKE] HUD cave:', statsCave);
  await page3.close();

  await browser.close();

  // ===== Отчёт =====
  const testLogs = consoleLogs.filter(
    (l) => l.includes('TEST]') || l.includes('[WORLD') || l.includes('[TERRAIN'),
  );
  console.log('\n[SMOKE] === Game self-tests ===');
  for (const l of testLogs) console.log(l);

  const fatal = consoleErrors.filter((e) =>
    /webgl|shader|glsl|three\.js|failed to compile|CONTEXT_LOST|pageerror|uncaught/i.test(e),
  );

  console.log('\n[SMOKE] === Errors ===');
  if (consoleErrors.length === 0) {
    console.log('(none)');
  } else {
    for (const e of consoleErrors) console.log('ERROR:', e);
  }

  const hudOk =
    statsForest && /Чанков:\s*[1-9]/.test(statsForest) &&
    /Чанков:\s*[1-9]/.test(statsSunset ?? '') &&
    /Чанков:\s*[1-9]/.test(statsCave ?? '');
  console.log(`\n[SMOKE] chunks loaded (>=1): ${hudOk ? 'YES' : 'NO'}`);
  console.log(`[SMOKE] fatal WebGL/page errors: ${fatal.length}`);

  if (fatal.length > 0 || !hudOk) {
    exitCode = 1;
    console.error('[SMOKE] RESULT: FAIL');
  } else {
    console.log('[SMOKE] RESULT: PASS');
  }
} catch (err) {
  console.error('[SMOKE] RESULT: FAIL —', err);
  exitCode = 1;
} finally {
  try {
    process.kill(-vite.pid, 'SIGTERM');
  } catch {
    vite.kill('SIGTERM');
  }
  process.exit(exitCode);
}
