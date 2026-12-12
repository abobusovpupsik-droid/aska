/**
 * РОЛИК ВСПЛЕСКА: камера у пруда, импульс падает в воду, снимаем серию кадров.
 * Нужен, чтобы увидеть в движении исправленную воду: круги, пена, брызги,
 * отражения — и заодно проверить, что ночью вода не светится сама.
 *
 *   node scripts/record-splash.mjs [W] [H] [frames] [fps] [tod]
 *
 * Кадры: screenshots/tmp/splash/f0000.jpg …
 * Сборка: ffmpeg -framerate <fps> -i screenshots/tmp/splash/f%04d.jpg \
 *          -vf "scale=1280:720:flags=lanczos,format=yuv420p" -c:v libx264 \
 *          -crf 20 -pix_fmt yuv420p screenshots/splash.mp4
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';

const W = Number(process.argv[2] ?? 960);
const H = Number(process.argv[3] ?? 540);
const FRAMES = Number(process.argv[4] ?? 90);
const FPS = Number(process.argv[5] ?? 30);
const TOD = Number(process.argv[6] ?? 0.62); // вечерний свет — видно и блик, и пену
const DIR = process.env.SPLASH_DIR ?? 'screenshots/tmp/splash';

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
rmSync(DIR, { recursive: true, force: true });
mkdirSync(DIR, { recursive: true });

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
  try { const r = await fetch(BASE); if (r.ok) break; } catch {}
  await delay(300);
}

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.on('pageerror', (e) => log('[err]', String(e).slice(0, 240)));

await page.goto(
  `${BASE}/?cinematic=1&radius=1&record=1&drain&warmup=0&pbr=2&ssgi=low`,
  { waitUntil: 'domcontentloaded', timeout: 240000 },
);
for (let i = 0; i < 600; i++) {
  if (await page.evaluate(() => typeof window.__askaPump === 'function')) break;
  await delay(200);
}
log('pump ready');

let drained = false;
for (let i = 0; i < 4000; i++) {
  const r = await page.evaluate(() => {
    window.__askaPump(1 / 30, 1, false);
    const t = document.getElementById('stats')?.textContent ?? '';
    return /Чанков:\s*[1-9]/.test(t) && /в очереди:\s*0/.test(t);
  });
  if (r) { drained = true; break; }
  await delay(250);
}
log('drained:', drained);

// Ставим сцену всплеска: камера смотрит на центр пруда, время суток фиксировано
await page.evaluate(
  ([tod]) => {
    window.__askaDebugCam?.({
      x: -61.5, y: 18.9, z: 110.75, yaw: Math.PI / 2, pitch: -0.12, tod,
    });
    // SWE-сетка следует за камерой только через tick — после телепорта её
    // надо пересобрать, иначе пруд оказывается вне симуляции.
    window.__askaRecenterWater?.(-74, 108);
    // Отстой воды + прогрев рендера (первые кадры «грязные»)
    window.__askaPump?.(1 / 60, 90, false);
    window.__askaPump?.(1 / 60, 3, true);
  },
  [TOD],
);
// Прогрев рендера: первые кадры «грязные» (спеклы на воде)
await page.evaluate(() => window.__askaPump?.(1 / 60, 4, true));
await page.evaluate(() => {
  window.__askaImpulsePending = true;
  window.__askaPondX = -74;
  window.__askaPondZ = 108;
});
log('scene ready');

const t0 = Date.now();
for (let i = 0; i < FRAMES; i++) {
  // 0.033 с на кадр: вода живёт в реальном времени, круги успевают разойтись
  const b64 = await page.evaluate(
    ([after]) => {
      // Импульс — один раз через __askaSplashAt (сцена уже стоит), затем
      // каждый кадр просто шагаем симуляцию и рисуем.
      if (window.__askaImpulsePending) {
        window.__askaImpulsePending = false;
        return window.__askaSplashAt(window.__askaPondX, window.__askaPondZ, after);
      }
      return window.__askaFrameStep ? window.__askaFrameStep(after) : '';
    },
    [i === 0 ? 0.05 : 1 / FPS],
  );
  if (!b64) { log('no frame', i); continue; }
  writeFileSync(`${DIR}/f${String(i).padStart(4, '0')}.jpg`, Buffer.from(b64.split(',')[1], 'base64'));
  if (i % 10 === 0) log(`${i + 1}/${FRAMES} · ${((Date.now() - t0) / 1000 / (i + 1)).toFixed(1)} с/кадр`);
}
log('done in', ((Date.now() - t0) / 1000).toFixed(0), 's');
await browser.close();
vite.kill('SIGTERM');
