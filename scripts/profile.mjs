/**
 * ПРОФИЛИРОВЩИК БЮДЖЕТА КАДРА (Б-6).
 *
 * Запускает игру без меню (?autostart=1), ждёт полного стриминга чанков,
 * затем для каждого пресета (low/medium/high/ultra) снимает:
 *   • время по проходам (CPU-таймеры вокруг каждого прохода);
 *   • draw calls / треугольники / геометрию / текстуры / программы;
 *   • медиану кадра и 1% low по реальным интервалам;
 * и печатает таблицу «проход → мс → % бюджета».
 *
 * ЧЕСТНО О ТАЙМЕРАХ. В headless-браузере рендер софтверный (SwiftShader),
 * GPU-таймеры (`EXT_disjoint_timer_query_webgl2`) там не работают, поэтому
 * абсолютные миллисекунды не переносятся на реальный GPU. CPU-время вокруг
 * вызова прохода на CPU-bound софт-рендере всё же упорядочивает проходы по
 * стоимости, а вот draw calls / треугольники / программы — переносимые
 * величины, на них и опираются решения по пресетам.
 *
 *   node scripts/profile.mjs [width] [height]
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { writeFileSync, mkdirSync } from 'node:fs';
import net from 'node:net';

const W = Number(process.argv[2]) || 960;
const H = Number(process.argv[3]) || 540;
const OUT = 'screenshots/profile';
mkdirSync(OUT, { recursive: true });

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

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.on('pageerror', (e) => console.log('PE:', String(e).slice(0, 300)));
page.on('crash', () => console.log('!! СТРАНИЦА УПАЛА (потеря GPU-контекста)'));
console.log('варианты:', { W, H });
page.on('console', (m) => {
  if (m.type() === 'error') console.log('CE:', m.text().slice(0, 200));
});

await page.goto(`${BASE}/?autostart=1&drain&warmup=0`, { waitUntil: 'domcontentloaded', timeout: 240000 });
for (let i = 0; i < 400; i++) {
  if (await page.evaluate(() => typeof window.__askaPump === 'function')) break;
  await delay(200);
}

/** Сколько чанков ещё в очереди на мешинг (-1 — статистики нет) */
const queueLen = () =>
  page.evaluate(() => {
    const s = document.getElementById('stats')?.textContent ?? '';
    const m = s.match(/в очереди: (\d+)/);
    return m ? Number(m[1]) : -1;
  });

// --- стриминг: докачиваем мир без рендера (в 100 раз дешевле) ---
for (let i = 0; i < 120; i++) {
  await page.evaluate(() => window.__askaPump?.(1 / 60, 4, false));
  await delay(400);
  const q = await queueLen();
  if (q === 0) break;
}
console.log('стриминг завершён, очередь:', await queueLen());

const FRAMES = Number(process.env.FRAMES) || 16;
// TIERS=low,medium — прогон по подмножеству: SwiftShader на 2 ГБ физической
// памяти не выдерживает четыре пресета в одном процессе (страница падает
// после medium). Раздельные процессы = честные числа без «закрытой страницы».
const tiers = (process.env.TIERS || 'low,medium,high,ultra').split(',').filter(Boolean);
const results = {};

for (const tier of tiers) {
  // Пресет применяем тем же путём, что меню
  const applied = await page.evaluate((t) => window.__askaSetTier?.(t), tier);

  // Прогрев: 25 кадров с рендером — компиляция шейдеров, прогрев композера,
  // стабилизация воды/теней. Дальность прорисовки меняется на следующем
  // кадре пересборкой чанков, поэтому ждём стриминга ещё раз.
  await page.evaluate(() => window.__askaPump?.(1 / 60, 25, true));
  for (let i = 0; i < 80; i++) {
    await delay(150);
    const q = await queueLen();
    if (q === 0) break;
    await page.evaluate(() => window.__askaPump?.(1 / 60, 4, false));
  }
  await page.evaluate(() => window.__askaPump?.(1 / 60, 10, true));
  await delay(400);

  let shot = null;
  try {
    shot = await page.evaluate((n) => {
      // Прогон кадров с рендером: окно профайлера наполняется, затем снимаем
      window.__askaPump?.(1 / 60, n, true);
      return window.__askaProfile?.(33.3);
    }, FRAMES);
  } catch (e) {
    console.log(`(${tier}) кадры не сняты:`, String(e).slice(0, 160));
    // Страница умерла (кончилась память SwiftShader) — дальше пресеты в этом
    // процессе снять невозможно, честно выходим с тем, что есть.
    writeFileSync('/tmp/profile.json', JSON.stringify(results, null, 2));
    console.log('\nJSON (частично): /tmp/profile.json');
    await browser.close().catch(() => {});
    vite.kill('SIGTERM');
    process.exit(0);
  }
  // Размер буфера сцены и наличие FSR — доказательство, что апскейл реальный
  const raster = await page.evaluate(() => window.__askaRaster?.() ?? null).catch(() => null);
  results[tier] = { settings: applied, stats: shot, raster };
  console.log(`\n=== ${tier.toUpperCase()} ===`);
  console.log(shot?.text ?? '(нет данных)');
  // Скриншоты снимает отдельный скрипт: в профиле важно не ронять браузер
  // (SwiftShader + большой буфер легко упирается в память).
}

writeFileSync('/tmp/profile.json', JSON.stringify(results, null, 2));
console.log('\nJSON: /tmp/profile.json');

await browser.close();
vite.kill('SIGTERM');
