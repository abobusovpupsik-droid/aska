/**
 * Проверка воды в живой игре: один прогрев, несколько кадров (день/ночь)
 * с одной и той же точки. Нужна, чтобы убедиться, что заплат старой воды
 * нет и что ночью вода не светится сама.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';

const OUT = 'screenshots/check';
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
    const r = await fetch(BASE);
    if (r.ok) break;
  } catch {}
  await delay(300);
}

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
page.on('pageerror', (e) => console.log('[err]', String(e).slice(0, 200)));

// Закат-сцена: камера у пруда, вода в кадре
await page.goto(`${BASE}/?radius=1&cinematic=1&record=1&drain&warmup=0&pbr=2&clouds=high&framestart=330`, {
  waitUntil: 'domcontentloaded',
  timeout: 300000,
});
for (let i = 0; i < 9000; i++) {
  const r = await page.evaluate(() => {
    window.__askaPump(1 / 30, 1, false);
    const t = document.getElementById('stats')?.textContent ?? '';
    return /Чанков:\s*[1-9]/.test(t) && /в очереди:\s*0/.test(t);
  });
  if (r) {
    console.log('мир готов');
    break;
  }
}
await page.evaluate(() => window.__askaPump(1 / 60, 4, true));

const shots = JSON.parse(process.argv[2] ?? '[[0.34,"day"],[0.735,"sunset"],[0.86,"night"]]');
for (const [tod, name] of shots) {
  const d = await page.evaluate(
    ([tod]) => {
      const g = window.__askaGame;
      g.setTimeOfDay(tod);
      window.__askaPump(1 / 60, 3, true);
      return document.querySelector('canvas').toDataURL('image/jpeg', 0.92);
    },
    [tod],
  );
  writeFileSync(`${OUT}/water-${name}.jpg`, Buffer.from(d.split(',')[1], 'base64'));
  console.log('shot', name);
}

await browser.close();
vite.kill('SIGTERM');
