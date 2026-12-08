/**
 * Скриншоты Подшага Б-2 «Свет v2»:
 *   screenshots/b21-sunset.png — огненный закат (Preetham + ACES, ?shot=sunset)
 *   screenshots/b21-forest.png — утро, тени CSM 4096/2048 + GGX-блик (?shot=forest)
 *   screenshots/b21-noon.png   — полдень (?time=0.5)
 *   screenshots/b21-cave.png   — пещера, Glowrock (?shot=cave)
 *   screenshots/vista-radius6.png  — дальнозоркий вид, туман Косchmieder прячет край (?radius=6)
 * Запуск: node scripts/shot-b2.mjs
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

// Свой поллинг: устойчив к rAF-голоданию SwiftShader и к полной перезагрузке
// страницы vite (evaluate бросает → ждём и пробуем снова, окно не теряем).
async function waitForStreaming(page, timeoutMs = 600000) {
  const start = Date.now();
  let lastText = '';
  while (Date.now() - start < timeoutMs) {
    try {
      const text = await page.evaluate(
        () => document.getElementById('stats')?.textContent ?? '',
      );
      if (text) lastText = text;
      if (/в очереди:\s*0/.test(text)) return;
    } catch {
      /* контекст уничтожен (перезагрузка) — ждём следующего тика */
    }
    await delay(2000);
  }
  console.warn(`[SHOT] очередь генерации не опустела за ${timeoutMs} мс; последний stats: ${lastText}`);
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

  async function pageAt(url, radiusOctets = 960, height = 540) {
    const page = await browser.newPage({ viewport: { width: radiusOctets, height } });
    attachConsole(page);
    await page.goto(`${URL}${url}`, { waitUntil: 'networkidle', timeout: 90000 });
    await page.waitForSelector('canvas', { timeout: 60000 });
    await delay(2500);
    await hideOverlay(page);
    return page;
  }

  // ===== 1. Закат (огненный) =====
  const p1 = await pageAt('?radius=6&shot=sunset&drain');
  await waitForStreaming(p1, 900000);
  await delay(1000);
  await shot(p1, `${SHOTS}/b21-sunset.png`);
  console.log('[SHOT] sunset done');
  await p1.close();

  // ===== 2. Утро в лесу (тени + блик) =====
  const p2 = await pageAt('?radius=6&shot=forest&drain');
  await waitForStreaming(p2, 900000);
  await delay(1000);
  await shot(p2, `${SHOTS}/b21-forest.png`);
  console.log('[SHOT] forest done');
  await p2.close();

  // ===== 3. Полдень =====
  const p3 = await pageAt('?radius=6&time=0.5&drain');
  await waitForStreaming(p3, 900000);
  await delay(800);
  await shot(p3, `${SHOTS}/b21-noon.png`);
  console.log('[SHOT] noon done');
  await p3.close();

  // ===== 4. Пещера =====
  const p4 = await pageAt('?radius=6&shot=cave&drain');
  await waitForStreaming(p4, 900000);
  await delay(1000);
  await shot(p4, `${SHOTS}/b21-cave.png`);
  console.log('[SHOT] cave done');
  await p4.close();

  // ===== 5. Vista radius=6 (туман Косchmieder) =====
  const p5 = await pageAt('?radius=6&drain');
  await waitForStreaming(p5, 900000);
  await delay(1500);
  await shot(p5, `${SHOTS}/vista-radius6.png`);
  console.log('[SHOT] vista done');
  await p5.close();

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
