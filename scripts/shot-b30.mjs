/**
 * Скриншоты Подшага Б-3.0 «TRAA»: тот же облёт, что и раньше.
 *   screenshots/traa-sunset.png — закат (?shot=sunset): лесенки на горизонте должны уйти
 *   screenshots/traa-forest.png — утро (?shot=forest)
 *   screenshots/traa-horizon-crop.png — кроп горизонта 2× (nearest) из sunset-кадра
 * Запуск: node scripts/shot-b30.mjs   (960×540, SwiftShader)
 * ВНИМАНИЕ: служит собранный dist/ (vite preview), НЕ dev-сервер — код под логом не меняется.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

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
  ['?radius=6&shot=sunset&drain', 'screenshots/traa-sunset.png'],
  ['?radius=6&shot=forest&drain', 'screenshots/traa-forest.png'],
];
const viteBin = path.join(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js');
const vite = spawn(process.execPath, [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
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
      if (Date.now() - start > 1500000) { console.log('[shot] queue timeout', out); break; }
    } catch {}
    await new Promise(r => setTimeout(r, 2000));
  }
  console.log('[shot] drained in', ((Date.now() - start) / 1000).toFixed(0), 's →', out);
  await new Promise(r => setTimeout(r, 4000));
  await page.evaluate(() => document.getElementById('lock-overlay')?.classList.add('hidden'));
  await page.screenshot({ path: out, timeout: 280000 });
  console.log('[shot] saved:', out, '| errors:', errors.length ? errors : 'none');
  await page.close();
}
await browser.close(); vite.kill('SIGTERM');

// Кроп горизонта из sunset-кадра (нижняя треть, масштаб 2× nearest)
try {
  execFileSync('python3', ['-c', `
from PIL import Image
im = Image.open('screenshots/traa-sunset.png')
w, h = im.size
crop = im.crop((0, int(h*0.55), w, int(h*0.80)))
crop = crop.resize((crop.width*2, crop.height*2), Image.NEAREST)
crop.save('screenshots/traa-horizon-crop.png')
print('crop saved', crop.size)
`]);
} catch (e) {
  console.log('[shot] crop skipped:', String(e).split('\\n')[0]);
}
process.exit(0);
