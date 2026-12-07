/** Диагностика Б-2: отличить SSAO-шум от PCF-крапинки */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';
import path from 'node:path';

const getFreePort = () => new Promise((res, rej) => {
  const srv = net.createServer();
  srv.once('error', rej);
  srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => res(p)); });
});
const PORT = await getFreePort();
const URL = `http://127.0.0.1:${PORT}/`;
const viteBin = path.join(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js');
const vite = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
  cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'], detached: true,
});
await delay(1500);

const browser = await chromium.launch({
  headless: true,
  args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});

for (const mode of ['med', 'low']) {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`${URL}?radius=2&shot=forest&light=${mode}`, { waitUntil: 'networkidle', timeout: 90000 });
  await page.waitForSelector('canvas', { timeout: 15000 });
  await delay(2500);
  await page.evaluate(() => document.getElementById('lock-overlay')?.classList.add('hidden'));
  try {
    await page.waitForFunction(
      () => /в очереди:\s*0/.test(document.getElementById('stats')?.textContent ?? ''),
      { timeout: 90000 },
    );
  } catch { console.warn('queue not empty'); }
  await delay(800);
  await page.screenshot({ path: `screenshots/b2-forest-${mode}.png`, timeout: 60000 });
  console.log(mode, 'done');
  await page.close();
}
await browser.close();
try { process.kill(-vite.pid, 'SIGTERM'); } catch { vite.kill('SIGTERM'); }
process.exit(0);
