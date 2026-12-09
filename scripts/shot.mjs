/**
 * Универсальный снимок сцены.
 *   node scripts/shot.mjs "<query>" <out.png> [width] [height]
 * Пример: node scripts/shot.mjs "radius=2&shot=sunset&drain" screenshots/tmp/a.png 960 540
 *
 * ВАЖНО: ждём канвас через evaluate, а не waitForSelector — в headless-swiftshader
 * Playwright считает WebGL-канвас «невидимым» и waitForSelector висит вхолостую.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { mkdirSync } from 'node:fs';

function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
  });
}

const q = process.argv[2];
const out = process.argv[3];
const W = Number(process.argv[4] ?? 960);
const H = Number(process.argv[5] ?? 540);
if (!q || !out) { console.error('usage: node scripts/shot.mjs "<query>" <out.png> [w] [h]'); process.exit(1); }
mkdirSync(path.dirname(out), { recursive: true });

const PORT = await freePort();
const vite = spawn(
  process.execPath,
  [path.join(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  { stdio: ['ignore', 'pipe', 'pipe'], detached: true },
);
const t0 = Date.now();
while (Date.now() - t0 < 60000) {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) break; } catch { /* стартует */ }
  await new Promise((r) => setTimeout(r, 400));
}

const browser = await chromium.launch({
  headless: true,
  args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.setDefaultTimeout(1500000);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });

await page.goto(`http://127.0.0.1:${PORT}/?${q}`, { waitUntil: 'load', timeout: 300000 });
await page.waitForFunction(() => document.querySelectorAll('canvas').length > 0, undefined, { timeout: 300000, polling: 500 });
await page.waitForFunction(() => {
  const s = document.getElementById('stats')?.textContent ?? '';
  return /Чанков:\s*[1-9]/.test(s) && /в очереди:\s*0/.test(s);
}, undefined, { timeout: 1500000, polling: 2000 });
await new Promise((r) => setTimeout(r, 2500));
await page.evaluate(() => document.getElementById('lock-overlay')?.classList.add('hidden'));
await page.screenshot({ path: out, timeout: 600000 });
console.log('saved', out, '| errors:', errors.length ? errors.slice(0, 3) : 'none');

await browser.close();
vite.kill('SIGTERM');
process.exit(0);
