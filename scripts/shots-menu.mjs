/**
 * СКРИНШОТЫ ЭКРАНОВ МЕНЮ (Б-6, доказательства для отчёта).
 *
 * Отдельно от check-menu.mjs: там один прогон = один размер и упор на «всё
 * открылось». Здесь — только снимки, по размеру окна на процесс, чтобы
 * софтверный рендерер не копил память между разрешениями.
 *
 *   node scripts/shots-menu.mjs 1024x576 1280x720
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdirSync } from 'node:fs';
import net from 'node:net';

const OUT = 'screenshots/qa';
mkdirSync(OUT, { recursive: true });
const SIZES = (process.argv.slice(2).length ? process.argv.slice(2) : ['1280x720']).map((s) => {
  const [w, h] = s.split('x').map(Number);
  return { w, h };
});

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

for (const { w, h } of SIZES) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  // Меню открывается без запуска игры: ?tier=low без autostart.
  await page.goto(`${BASE}/?tier=low`, { waitUntil: 'domcontentloaded', timeout: 240000 });
  await delay(2600);

  const shot = async (name) => {
    await page
      .screenshot({ path: `${OUT}/ui-${w}x${h}-${name}.png`, timeout: 120000 })
      .then(() => console.log(`✓ ui-${w}x${h}-${name}`))
      .catch((e) => console.log(`✗ ui-${w}x${h}-${name}: ${String(e).slice(0, 70)}`));
  };

  await shot('main');

  // Создание мира и список миров — самые плотные экраны, кегли там выросли.
  for (const [label, name] of [['ИГРАТЬ', 'worlds'], ['СОЗДАТЬ МИР', 'create']]) {
    await page.evaluate((t) => {
      const b = [...document.querySelectorAll('.aska-btn')].find((x) => x.textContent.trim() === t);
      b?.click();
    }, label);
    await delay(900);
    await shot(name);
    if (name === 'create') break;
  }
  await page.evaluate(() => window.__askaMenu?.open?.('main'));
  await delay(600);

  // Настройки: клик по «НАСТРОЙКИ» на главном экране.
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('.aska-btn')].find((x) => x.textContent.trim() === 'НАСТРОЙКИ');
    b?.click();
  });
  await delay(900);
  await shot('settings-top');

  // Низ панели: проверяем, что «НАЗАД» закреплён и виден.
  await page.evaluate(() => {
    const s = document.querySelector('.aska-scroll');
    if (s) s.scrollTop = s.scrollHeight;
  });
  await delay(500);
  await shot('settings-bottom');

  // Пауза: она рисуется поверх кадра игры, поэтому проверяем её отдельно —
  // именно здесь раньше «съезжали» кнопки после увеличения кеглей.
  await page.goto(`${BASE}/?autostart=1&tier=low`, { waitUntil: 'domcontentloaded', timeout: 240000 });
  for (let i = 0; i < 120; i++) {
    if (await page.evaluate(() => typeof window.__askaMenu?.open === 'function')) break;
    await delay(300);
  }
  await page.evaluate(() => {
    window.__askaMenu?.open('pause');
    document.getElementById('lock-overlay')?.classList.add('hidden');
  });
  await delay(1200);
  await shot('pause');
  await page.evaluate(() => {
    window.__askaMenu?.open('settings');
  });
  await delay(900);
  await shot('settings-pause');

  await page.close();
}

await browser.close();
vite.kill('SIGTERM');
