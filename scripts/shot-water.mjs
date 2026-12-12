/**
 * БЫСТРЫЙ отладочный кадр воды: 1 кадр + N кадров симуляции, любой waterdebug.
 *   node scripts/shot-water.mjs <out.jpg> <waterdebug> [impulse] [tod] [voxel]
 * Пример: node scripts/shot-water.mjs screenshots/check/w-dbg6.jpg 6
 * Смысл: 1 кадр ≈ 60 с вместо 90–160 с на кадр (лишние тики убраны).
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';

const OUT = process.argv[2] ?? 'screenshots/check/w-dbg.jpg';
const DBG = process.argv[3] ?? '0';
const IMPULSE = process.argv[4] === '1';
const TOD = process.argv[5] ?? '0.62';
const HIDE_VOXEL = process.argv[6] === '1';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const srv = net.createServer();
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const PORT = srv.address().port;
await new Promise((r) => srv.close(r));
const BASE = `http://127.0.0.1:${PORT}/`;
const vite = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  { stdio: 'ignore', detached: true },
);
for (let i = 0; i < 80; i++) { try { const r = await fetch(BASE); if (r.ok) break; } catch {} await delay(300); }

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
page.on('pageerror', (e) => log('[err]', String(e).slice(0, 200)));
await page.goto(
  `${BASE}/?cinematic=1&radius=1&record=1&drain&warmup=0&pbr=2&ssgi=low&waterdebug=${DBG}`,
  { waitUntil: 'domcontentloaded', timeout: 240000 },
);
for (let i = 0; i < 600; i++) {
  if (await page.evaluate(() => typeof window.__askaPump === 'function')) break;
  await delay(200);
}
for (let i = 0; i < 4000; i++) {
  const r = await page.evaluate(() => {
    window.__askaPump(1 / 30, 1, false);
    const t = document.getElementById('stats')?.textContent ?? '';
    return /Чанков:\s*[1-9]/.test(t) && /в очереди:\s*0/.test(t);
  });
  if (r) break;
  await delay(250);
}
log('drained');
log(
  'env',
  JSON.stringify(
    await page.evaluate(() => {
      const g = window.__askaGame ?? {};
      return {
        hasWater: !!window.__askaWater,
        keys: Object.keys(g).slice(0, 12),
      };
    }),
  ),
);
if (HIDE_VOXEL) await page.evaluate(() => window.__askaWorld?.setFluidVisible?.(false));
await page.evaluate(
  ([tod, imp]) => {
    window.__askaDebugCam?.({ x: -61.5, y: 18.9, z: 110.75, yaw: Math.PI / 2, pitch: -0.12, tod });
    window.__askaPump?.(1 / 60, 6, true);
    if (imp) window.__askaSplashShot?.(0.45);
  },
  [Number(TOD), IMPULSE],
);
const b64 = await page.evaluate(() =>
  document.querySelector('canvas').toDataURL('image/jpeg', 0.92),
);
writeFileSync(OUT, Buffer.from(b64.split(',')[1], 'base64'));
log('saved', OUT);
await browser.close();
vite.kill('SIGTERM');
