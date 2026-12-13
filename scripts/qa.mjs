/**
 * ВИЗУАЛЬНЫЙ АУДИТ ИГРЫ (Б-6): вода, свет, флора — без оверлея «Кликни, чтобы играть».
 *
 * Зачем отдельный скрипт: экран блокировки затемняет кадр (rgba(0,0,0,.55)) и
 * по нему нельзя судить ни о воде, ни о свете. Здесь игра стартует в
 * ?autostart=1 (меню и оверлея нет), время суток фиксируется параметром
 * ?time=, камера ставится на берег водоёма, кадр дожидается полного
 * стриминга чанков и только потом снимается.
 *
 *   node scripts/qa.mjs <tier> [width] [height]
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdirSync } from 'node:fs';
import net from 'node:net';

const TIER = process.argv[2] || 'low';
const W = Number(process.argv[3]) || 1280;
const H = Number(process.argv[4]) || 720;
const OUT = 'screenshots/qa';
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
page.on('pageerror', (e) => console.log('PE:', String(e).slice(0, 240)));
page.on('console', (m) => {
  if (m.type() === 'error') console.log('CE:', m.text().slice(0, 240));
});

/**
 * Времена суток: утро (длинные тени), полдень, закат, ночь.
 * В каждой точке — ДВА ракурса: низкий, почти по касательной к воде (именно
 * там Френель поднимает отражение до предела и вода превращается в «молоко»,
 * если баланс неверный) и более высокий, где видно дно и каустику.
 */
const SHOTS = (process.env.TIMES || '0.31,0.5,0.735,0.92').split(',').map(Number).map((t) => ({
  key: { 0.31: 'morning', 0.5: 'noon', 0.735: 'sunset', 0.92: 'night' }[t] ?? String(t).replace('.', 'p'),
  time: t,
}));

// ?autostart=1 — живая игра без меню (rAF крутится, чанки стримятся сами).
// ?record=1 для съёмки не годится: там цикл кадров не запускается вовсе, и
// мир остаётся пустым — на снимке получался «парящий остров» без чанков.
await page.goto(`${BASE}/?autostart=1&drain&warmup=0&tier=${TIER}${process.env.EXTRA ?? ''}&fps=1&shadowmax=1024`, {
  waitUntil: 'domcontentloaded',
  timeout: 240000,
});
for (let i = 0; i < 300; i++) {
  if (await page.evaluate(() => typeof window.__askaPump === 'function')) break;
  await delay(200);
}

// Мир должен успеть поставить первые чанки в очередь, иначе цикл ожидания
// выйдет на «в очереди: 0» сразу после спавна, и мы снимем пустоту.
await page.evaluate(() => window.__askaPump?.(1 / 60, 3, false));
await delay(4000);

// Полный стриминг: гоняем только мешинг, без рендера (иначе SwiftShader умрёт)
for (let i = 0; i < 120; i++) {
  await page.evaluate(() => window.__askaPump?.(1 / 60, 4, false));
  await delay(250);
  const q = await page.evaluate(() => {
    const s = document.getElementById('stats')?.textContent ?? '';
    const m = s.match(/в очереди: (\d+)/);
    return m ? Number(m[1]) : -1;
  });
  if (q === 0) break;
}
console.log('стриминг:', await page.evaluate(() => document.getElementById('stats')?.textContent));

// Камера на берег: ищем водоём рядом со спавном и ставим точку чуть выше воды.
// Сначала ставим ВРЕМЯ: пока идёт поиск пруда, игра живёт своим rAF-циклом и
// при frozenTime = null солнце успевает уйти с полудня на закат — кадры
// «noon» получались вечерними, а «sunset» вообще ночными.
await page.evaluate((t) => window.__askaSetTimeOfDay?.(t), SHOTS[0].time);
await page.evaluate(() => window.__askaPump?.(1 / 60, 3, true));
await delay(600);

const pose = await page.evaluate(() => {
  const g = window.__game;
  const cam = g.camera;
  const w = window.__askaPond?.(Math.round(cam.position.x), Math.round(cam.position.z), 48);
  const best = w?.best;
  if (best && best.n > 0) {
    // Верхняя точка воды рядом: у пруда уровни в разных колонках отличаются
    // на несколько блоков, и камера, поставленная по среднему, оказывалась
    // ВНУТРИ соседней водной колонки — кадр получался «под водой».
    let maxLevel = best.y;
    for (const c of w?.around ?? []) maxLevel = Math.max(maxLevel, c[2]);
    return {
      base: { x: best.x, z: best.z, y: maxLevel },
      angles: [
        // почти по касательной: проверка «молочности» на Френеле
        { key: 'graze', dx: 5, dy: 3.2, dz: 13, yaw: 0.42, pitch: -0.10 },
        // сверху: видно дно и каустику
        { key: 'top', dx: 4, dy: 9, dz: 10, yaw: 0.5, pitch: -0.62 },
      ],
    };
  }
  return {
    base: { x: cam.position.x, z: cam.position.z, y: cam.position.y },
    angles: [{ key: 'top', dx: 4, dy: 3, dz: 8, yaw: 0.6, pitch: -0.25 }],
  };
});
console.log('поза камеры:', JSON.stringify(pose));

for (const s of SHOTS) {
  for (const a of pose.angles) {
  await page.evaluate(
    (o) => {
      window.__askaSetTimeOfDay?.(o.time);
      window.__askaSetCam?.(o.x, o.y, o.z, o.yaw, o.pitch);
      // Оверлей «Кликни, чтобы играть» затемняет кадр — для аудита картинки
      // он вреден, поэтому прячем его и подсказки HUD.
      document.getElementById('lock-overlay')?.classList.add('hidden');
      // Несколько кадров без рендера: вода и чанки подтягиваются к новой позе
      window.__askaPump?.(1 / 60, 12, false);
      // Затем 6 кадров с рендером: камера, свет, PMREM и вода успевают сойтись
      window.__askaPump?.(1 / 60, 6, true);
    },
    {
      time: s.time,
      x: pose.base.x + a.dx,
      y: pose.base.y + a.dy,
      z: pose.base.z + a.dz,
      yaw: a.yaw,
      pitch: a.pitch,
    },
  );
  await delay(1200);
  await page
    .screenshot({ path: `${OUT}/${TIER}-${W}x${H}-${s.key}-${a.key}.png`, timeout: 240000 })
    .then(() => console.log(`✓ ${TIER}-${W}x${H}-${s.key}-${a.key}`))
    .catch((e) => console.log(`✗ ${s.key}-${a.key}: ${String(e).slice(0, 80)}`));
  }
}

await browser.close();
vite.kill('SIGTERM');
