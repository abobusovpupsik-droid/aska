/**
 * Скриншоты Подшага Б-2.2 «SSGI» (radius=6, очередь досухается):
 *   screenshots/forest-ssgi.png  — утро, SSGI GI (?shot=forest)
 *   screenshots/sunset-ssgi.png  — закат (?shot=sunset)
 * Запуск: node scripts/shot-b22.mjs   (960×540, SwiftShader-friendly)
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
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
mkdirSync('screenshots', { recursive: true });
const SHOTS = [
  ['?radius=6&shot=forest&drain', 'screenshots/forest-ssgi.png'],
  ['?radius=6&shot=sunset&drain', 'screenshots/sunset-ssgi.png'],
];
const viteBin = path.join(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js');
const vite = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise(r => setTimeout(r, 3000));
const browser = await chromium.launch({ headless: true, args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
for (const [query, out] of SHOTS) {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${PORT}/${query}`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('canvas', { timeout: 60000 });
  const start = Date.now();
  for (;;) {
    try {
      const t = await page.evaluate(() => document.getElementById('stats')?.textContent ?? '');
      if (/в очереди:\s*0/.test(t) && /Чанков:\s*[1-9]\d*/.test(t)) break;
      if (Date.now() - start > 900000) { console.log('[shot] queue timeout', out); break; }
    } catch {}
    await new Promise(r => setTimeout(r, 2000));
  }
  console.log('[shot] drained in', ((Date.now() - start) / 1000).toFixed(0), 's →', out);
  await new Promise(r => setTimeout(r, 3000));
  await page.evaluate(() => document.getElementById('lock-overlay')?.classList.add('hidden'));
  await page.screenshot({ path: out, timeout: 280000 });
  console.log('[shot] saved:', out, '| errors:', errors.length ? errors : 'none');
  await page.close();
}
await browser.close(); vite.kill('SIGTERM'); process.exit(0);
