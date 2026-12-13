/**
 * ПРЕСЕТЫ: переносимые метрики нагрузки (Б-6).
 *
 * Зачем отдельно от profile.mjs: там в одном процессе идут четыре пресета, и
 * на 2 ГБ памяти SwiftShader страница умирает после medium. Здесь каждый
 * пресет — свой процесс браузера, поэтому числа честные и полные.
 *
 * Что снимаем (и почему именно это):
 *   • draw calls / треугольники / программы — переносимые величины, одинаково
 *     считаются на любом GPU и прямо показывают «кардинальность» пресетов;
 *   • размер холста и буфера сцены — доказательство, что FSR реально апскейлит;
 *   • состав цепочки постобработки (SSGI/velocity/SSAO/FSR);
 *   • медиану кадра и 1% low (в SwiftShader это ВЕРХНЯЯ оценка стоимости:
 *     на реальной GTX 1050 те же проходы стоят кратно дешевле).
 *
 *   TIERS=low,medium node scripts/presets.mjs [width] [height]
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { writeFileSync, mkdirSync } from 'node:fs';
import net from 'node:net';

const W = Number(process.argv[2]) || 640;
const H = Number(process.argv[3]) || 360;
const TIERS = (process.env.TIERS || 'low,medium,high,ultra').split(',').filter(Boolean);
const FRAMES = Number(process.env.FRAMES) || 8;
mkdirSync('screenshots/profile', { recursive: true });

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
for (let i = 0; i < 80; i++) {
  try {
    if ((await fetch(BASE)).ok) break;
  } catch {}
  await delay(300);
}

const out = {};

for (const tier of TIERS) {
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  page.on('crash', () => console.log(`!! ${tier}: страница упала`));
  await page.goto(`${BASE}/?autostart=1&drain&warmup=0&tier=${tier}`, {
    waitUntil: 'domcontentloaded',
    timeout: 240000,
  });
  for (let i = 0; i < 300; i++) {
    if (await page.evaluate(() => typeof window.__askaPump === 'function')) break;
    await delay(200);
  }
  // Стриминг: только мешинг, без рендера — дешево.
  for (let i = 0; i < 60; i++) {
    await page.evaluate(() => window.__askaPump(1 / 60, 4, false));
    await delay(250);
    const q = await page.evaluate(() => {
      const s = document.getElementById('stats')?.textContent ?? '';
      const m = s.match(/в очереди: (\d+)/);
      return m ? Number(m[1]) : -1;
    });
    if (q === 0) break;
  }
  try {
    await page.evaluate(() => window.__askaPump(1 / 60, 6, true)); // прогрев шейдеров
    await delay(500);
    const data = await page.evaluate((n) => {
      window.__askaPump(1 / 60, n, true);
      return {
        profile: window.__askaProfile?.(33.3) ?? null,
        settings: window.__askaSettings?.(),
        raster: window.__askaRaster?.(),
        chain: window.__askaChain?.(),
      };
    }, FRAMES);
    out[tier] = data;
    const p = data.profile;
    console.log(`\n=== ${tier.toUpperCase()} ===`);
    console.log(p?.text ?? '(нет данных)');
    console.log('цепочка:', JSON.stringify(data.chain));
    console.log('растр :', JSON.stringify(data.raster));
  } catch (e) {
    console.log(`\n=== ${tier.toUpperCase()} === не снято: ${String(e).slice(0, 120)}`);
  }
  await browser.close().catch(() => {});
}

writeFileSync('/tmp/presets.json', JSON.stringify(out, null, 2));
console.log('\nJSON: /tmp/presets.json');
vite.kill('SIGTERM');
