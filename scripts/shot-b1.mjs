/**
 * Скриншоты Подшага Б-1 (Инвентарь и добыча):
 *   screenshots/b1-empty-hotbar.png    — стартовый вид, ПУСТОЙ хотбар (бесконечных блоков нет)
 *   screenshots/b1-drops.png           — выпавшие предметы на земле (?shot=drops)
 *   screenshots/b1-stock-hotbar.png    — заполненный хотбар со стаками (?shot=stock)
 *   screenshots/b1-inventory-screen.png — экран инвентаря по E (?shot=stock + KeyE)
 * Запуск: node scripts/shot-b1.mjs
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
  try {
    await page.waitForFunction(
      () => /в очереди:\s*0/.test(document.getElementById('stats')?.textContent ?? ''),
      { timeout: timeoutMs },
    );
  } catch {
    console.warn('[SHOT] очередь генерации не опустела — снимаю как есть');
  }
}

async function shot(page, path) {
  try {
    await page.screenshot({ path, timeout: 60000 });
  } catch (err) {
    console.warn(`[SHOT] screenshot retry: ${path} (${String(err.message).split('\n')[0]})`);
    await page.screenshot({ path, timeout: 90000 });
  }
}

const consoleErrors = [];

function attachConsole(page) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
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

  // ===== 1. Пустой хотбар, стартовый ракурс =====
  const page1 = await browser.newPage({ viewport: { width: 960, height: 540 } });
  attachConsole(page1);
  await page1.goto(`${URL}?radius=2`, { waitUntil: 'networkidle', timeout: 60000 });
  await page1.waitForSelector('canvas', { timeout: 15000 });
  await delay(2500);
  await hideOverlay(page1);
  await waitForStreaming(page1);
  await delay(800);
  await shot(page1, `${SHOTS}/b1-empty-hotbar.png`);
  console.log('[SHOT] пустоту хотбара видно:', await page1.evaluate(() => document.querySelectorAll('.hotbar-slot').length), 'слотов');
  await page1.close();

  // ===== 2. Выпавшие предметы (падают, отскакивают, лежат) =====
  const page2 = await browser.newPage({ viewport: { width: 960, height: 540 } });
  attachConsole(page2);
  await page2.goto(`${URL}?radius=2&shot=drops`, { waitUntil: 'networkidle', timeout: 60000 });
  await page2.waitForSelector('canvas', { timeout: 15000 });
  await delay(2500);
  await hideOverlay(page2);
  await waitForStreaming(page2);
  await delay(2500); // дать дропам упасть и успокоиться
  await shot(page2, `${SHOTS}/b1-drops.png`);
  console.log('[SHOT] drops done');
  await page2.close();

  // ===== 3. Заполненный хотбар (стаки, выбор слота) =====
  const page3 = await browser.newPage({ viewport: { width: 960, height: 540 } });
  attachConsole(page3);
  await page3.goto(`${URL}?radius=2&shot=stock`, { waitUntil: 'networkidle', timeout: 60000 });
  await page3.waitForSelector('canvas', { timeout: 15000 });
  await delay(2500);
  await hideOverlay(page3);
  await waitForStreaming(page3);
  await delay(800);
  await shot(page3, `${SHOTS}/b1-stock-hotbar.png`);
  console.log('[SHOT] stock done');
  await page3.close();

  // ===== 4. Экран инвентаря по E (заполненный) =====
  const page4 = await browser.newPage({ viewport: { width: 960, height: 540 } });
  attachConsole(page4);
  await page4.goto(`${URL}?radius=2&shot=stock`, { waitUntil: 'networkidle', timeout: 60000 });
  await page4.waitForSelector('canvas', { timeout: 15000 });
  await delay(2500);
  await hideOverlay(page4);
  await waitForStreaming(page4);
  await page4.keyboard.press('KeyE');
  await delay(600);
  await shot(page4, `${SHOTS}/b1-inventory-screen.png`);
  console.log('[SHOT] inventory screen done, visible:', await page4.evaluate(() => !document.getElementById('inventory-screen')?.classList.contains('hidden')));
  await page4.close();

  await browser.close();

  console.log('\n[SHOT] === Errors ===');
  if (consoleErrors.length === 0) console.log('(none)');
  for (const e of consoleErrors) console.log('ERROR:', e);
  const fatal = consoleErrors.filter((e) =>
    /webgl|shader|glsl|three\.js|failed to compile|CONTEXT_LOST|pageerror|uncaught/i.test(e),
  );
  if (fatal.length > 0) {
    exitCode = 1;
    console.error('[SHOT] RESULT: FAIL');
  } else {
    console.log('[SHOT] RESULT: PASS');
  }
} catch (err) {
  console.error('[SHOT] RESULT: FAIL —', err);
  exitCode = 1;
} finally {
  try {
    process.kill(-vite.pid, 'SIGTERM');
  } catch {
    vite.kill('SIGTERM');
  }
  process.exit(exitCode);
}
