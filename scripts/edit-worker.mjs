/**
 * Б-7: правка блока пересобирает геометрию В ФОНЕ и стриминг грузит по курсу.
 *
 * Проверяем:
 *   1. Синхронная часть setBlockWorld < 2 мс (раньше здесь был flood-fill
 *      света по колонне + мешинг).
 *   2. Свет корректен: небо над открытым местом 15, под поставленным блоком
 *      меньше, после снятия — снова 15.
 *   3. Геометрия колонны реально ПЕРЕСОБРАНА (новый BufferGeometry) — и это
 *      происходит в воркере, а не в главном потоке.
 *   4. Приоритет стриминга: колонна по курсу получает меньший score, чем
 *      такая же за спиной.
 *
 *   node scripts/edit-worker.mjs [tier]
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';

const TIER = process.argv[2] || 'low';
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
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
page.on('pageerror', (e) => console.log('PE:', String(e).slice(0, 200)));

await page.goto(`${BASE}/?autostart=1&tier=${TIER}&clouds=off&warmup=0&radius=2`, {
  waitUntil: 'domcontentloaded',
  timeout: 240000,
});
for (let i = 0; i < 200; i++) {
  if (await page.evaluate(() => typeof window.__askaPump === 'function').catch(() => false)) break;
  await delay(200);
}

// Ждём, пока стриминг успокоится: замер не должен конкурировать за память с
// генерацией колонн (SwiftShader + 2 ГБ на песочницу).
let meshes = 0;
for (let i = 0; i < 80; i++) {
  meshes = await page.evaluate(() => window.__game?.world?.meshes?.size ?? 0);
  const queue = await page.evaluate(
    () => Number(document.getElementById('stats')?.textContent?.match(/в очереди: (\d+)/)?.[1] ?? -1),
  );
  if (queue === 0 && meshes > 0) break;
  await page.evaluate(() => window.__askaPump(1 / 60, 4, false));
  await delay(600);
}
console.log(`колонн с геометрией: ${meshes}`);

const res = await page.evaluate(() => {
  const g = window.__game;
  const w = g.world;
  const cam = g.camera.position;
  const bx = Math.round(cam.x);
  const bz = Math.round(cam.z);
  const by = Math.floor(w.groundHeightAtWorld(bx, bz));
  const key = `${Math.floor(bx / 32)},0,${Math.floor(bz / 32)}`;
  const meshIdBefore = w.meshes.get(key)?.uuid ?? null;

  const times = [];
  let lightCells = 0;
  let phase = null;
  // Прогрев: первый вызов включает ленивое создание воркера и JIT-разогрев
  // кода пересчёта/нарезки. В игре первый удар кирки приходится на уже
  // работающий мир, поэтому меряем установившийся режим.
  w.setBlockWorld(bx, by - 1, bz, 0);
  if (w.editReady) w.editReady.length = 0;

  for (let i = 0; i < 8; i++) {
    const t0 = performance.now();
    w.setBlockWorld(bx + (i % 3) - 1, by, bz + Math.floor(i / 3) - 1, 0);
    times.push(performance.now() - t0);
    lightCells += w.lastLightCells.sky;
    if (i === 0) phase = { ...w.lastEditPhases };
  }
  times.sort((a, b) => a - b);

  // Корректность света: навес прямо над игроком
  const air = by + 3;
  const below = by + 1;
  const skyOpen = w.skyAtWorld(bx, below, bz);
  w.setBlockWorld(bx, air, bz, 3);
  const skyShadow = w.skyAtWorld(bx, below, bz);
  w.setBlockWorld(bx, air, bz, 0);
  const skyRestored = w.skyAtWorld(bx, below, bz);

  const cm = g.chunkManager;
  cm.setLookDirection(1, 0);
  return {
    median: times[Math.floor(times.length / 2)],
    p90: times[Math.floor(times.length * 0.9)],
    lightCellsPerEdit: Math.round(lightCells / times.length),
    columnCells: 34 * 34 * 66,
    phase,
    meshIdBefore,
    key,
    puzzle: { skyOpen, skyShadow, skyRestored },
    ahead: cm.priorityForTest(3, 0, 0, 0),
    behind: cm.priorityForTest(-3, 0, 0, 0),
    meshesBefore: w.meshes.size,
  };
});

// Даём воркеру время и кадры на применение мешей
for (let i = 0; i < 10; i++) {
  await page.evaluate(() => window.__askaPump(1 / 60, 6, false));
  await delay(400);
}
const after = await page.evaluate((k) => {
  const w = window.__game.world;
  return {
    meshes: w.meshes.size,
    meshIdAfter: w.meshes.get(k)?.uuid ?? null,
    pending: w.editReady?.length ?? w['editReady'].length,
    dirty: w['editDirty'].size,
  };
}, res.key);

// Небо −1 под одиночным блоком — это ровно один шаг затухания (верное
// поведение для одиночного блока над головой). Тест требует уменьшения и
// полного восстановления, а не «тени на 10 уровней».
const lightOk =
  res.puzzle.skyShadow < res.puzzle.skyOpen && res.puzzle.skyRestored === res.puzzle.skyOpen;
const geometryOk = after.meshIdAfter !== null && after.meshIdAfter !== res.meshIdBefore;

console.log('правка блока, синхронная часть главного потока:');
console.log(`  медиана ${res.median.toFixed(2)} мс · p90 ${res.p90.toFixed(2)} мс`);
console.log(
  `  свет пересчитано: ~${res.lightCellsPerEdit} ячеек на правку против ${res.columnCells.toLocaleString('ru-RU')} (вся колонна)`,
);
const p = res.phase;
console.log(
  `  фазы: свет ${p.light.toFixed(2)} (небо ${p.lightSky.toFixed(2)} + блочный ${p.lightBlock.toFixed(2)}) · задача воркеру ${p.request.toFixed(2)} мс`,
);
console.log(
  `  небо под блоком: открыто ${res.puzzle.skyOpen} → навес ${res.puzzle.skyShadow} → сняли ${res.puzzle.skyRestored}`,
);
console.log(
  `  геометрия пересобрана в фоне: ${geometryOk ? 'да' : 'НЕТ'} (мешей ${res.meshesBefore} → ${after.meshes}, в очереди ${after.pending}, ждут мешинга ${after.dirty})`,
);
console.log(`  приоритет стриминга: впереди ${res.ahead.toFixed(2)}, позади ${res.behind.toFixed(2)}`);

const pass =
  res.median < 2 && res.ahead < res.behind - 1 && lightOk && geometryOk && after.dirty === 0;
console.log(pass ? '\nВЕРДИКТ: PASS' : '\nВЕРДИКТ: FAIL');

await browser.close();
vite.kill('SIGTERM');
process.exit(pass ? 0 : 1);
