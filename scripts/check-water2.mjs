/**
 * Быстрый снимок воды (день/ночь) из ЖИВОЙ игры, с логами по шагам.
 * Отличия от check-water.mjs: каждый шаг пишет в лог, ожидание мира
 * ограничено по времени — провал видно сразу, а не через 20 минут.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';

const OUT = 'screenshots/check';
mkdirSync(OUT, { recursive: true });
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
for (let i = 0; i < 80; i++) {
  try { const r = await fetch(BASE); if (r.ok) break; } catch {}
  await delay(300);
}
log('preview up');

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
page.on('pageerror', (e) => log('[pageerror]', String(e).slice(0, 300)));
page.on('console', (m) => { if (m.type() === 'error') log('[console]', m.text().slice(0, 200)); });

await page.goto(
  `${BASE}/?radius=1&record=1&drain&warmup=0&pbr=2&ssgi=low`,
  { waitUntil: 'domcontentloaded', timeout: 120000 },
);
log('loaded');

// Ждём появления __askaPump (игра создана)
for (let i = 0; i < 300; i++) {
  const ok = await page.evaluate(() => typeof window.__askaPump === 'function');
  if (ok) break;
  await delay(200);
}
log('pump ready');

// Крутим мир без рендера, пока чанки не догрузятся (лимит 6 минут)
let ready = false;
for (let i = 0; i < 1800; i++) {
  ready = await page.evaluate(() => {
    window.__askaPump(1 / 30, 1, false);
    const t = document.getElementById('stats')?.textContent ?? '';
    return /Чанков:\s*[1-9]/.test(t) && /в очереди:\s*0/.test(t);
  });
  if (ready) break;
  await delay(200);
}
log('чанки:', ready ? 'готовы' : 'НЕ готовы (таймаут)');

// Снимаем несколько временем суток, ставя камеру у пруда вручную
const shots = JSON.parse(process.argv[2] ?? '[["day",0.34],["sunset",0.735],["night",0.9]]');
for (const [name, tod] of shots) {
  const data = await page.evaluate(
    ([tod, name]) => {
      const w = window;
      // Камера над прудом (-72, 111), смотрим на воду; время суток — заморожено
      w.__askaDebugCam?.({ x: -72, y: 24, z: 120, yaw: Math.PI, pitch: -0.42, tod });
      w.__askaPump?.(1 / 60, 6, true);
      return document.querySelector('canvas')?.toDataURL('image/jpeg', 0.92) ?? '';
    },
    [tod, name],
  );
  if (!data) { log('shot fail', name); continue; }
  writeFileSync(`${OUT}/water-${name}.jpg`, Buffer.from(data.split(',')[1], 'base64'));
  log('shot', name);
}

await browser.close();
vite.kill('SIGTERM');
log('done');
