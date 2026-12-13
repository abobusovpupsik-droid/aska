/**
 * ПРОВЕРКА МЕНЮ (Б-5): главное меню → создание мира → загрузка → игра → пауза → настройки.
 * Скриншоты на каждом шаге, ловля ошибок консоли.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT = process.env.MENU_OUT ?? 'screenshots/menu';
mkdirSync(OUT, { recursive: true });
const srv = net.createServer();
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const PORT = srv.address().port;
await new Promise((r) => srv.close(r));
const BASE = `http://127.0.0.1:${PORT}/`;
const vite = spawn(process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  { stdio: 'ignore', detached: true });
for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} await delay(300); }

const b = await chromium.launch({ headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
// Меньшее окно = быстрее кадр в софтверном рендере (иначе page.screenshot
// не успевает за таймаут). Размер задаётся через WIDTH/HEIGHT.
const VW = Number(process.env.WIDTH) || 1280;
const VH = Number(process.env.HEIGHT) || 720;
const p = await b.newPage({ viewport: { width: VW, height: VH } });
const errs = [];
p.on('pageerror', (e) => errs.push('PE ' + String(e).slice(0, 200)));
p.on('console', (m) => { if (m.type() === 'error') errs.push('CE ' + m.text().slice(0, 200)); });

// ?tier= — пресет для проверки. SwiftShader (софтверный рендер) на medium
// упирается в ~120 мс/кадр, и page.screenshot таймаутит; меню и раскладку
// это не затрагивает, поэтому аудит UI идёт на low, а игровые кадры — отдельно.
const TIER = process.env.TIER || 'low';
await p.goto(`${BASE}/?tier=${TIER}`, { waitUntil: 'domcontentloaded', timeout: 240000 });
await delay(2500);
await p.screenshot({ path: `${OUT}/1-main.png`, timeout: 120000 });
console.log('1 главное меню');

// Играть → миры
await p.click('.aska-btn:has-text("ИГРАТЬ")');
await delay(800);
await p.screenshot({ path: `${OUT}/2-worlds.png`, timeout: 120000 });
console.log('2 выбор мира');

// Создать новый мир
await p.click('.aska-btn:has-text("СОЗДАТЬ НОВЫЙ МИР")');
await delay(800);
await p.screenshot({ path: `${OUT}/3-create.png`, timeout: 120000 });
console.log('3 создание');

// Поехали (жмём через DOM: кнопка перерисовывается сразу после клика)
await p.evaluate(() => {
  const btns = [...document.querySelectorAll('.aska-btn')];
  btns.find((x) => x.textContent.trim() === 'СОЗДАТЬ И ИГРАТЬ')?.click();
});
// экран загрузки — ловим его через 2 с
await delay(2500);
await p.screenshot({ path: `${OUT}/4-loading.png`, timeout: 120000 });
console.log('4 загрузка');

// ждём, пока меню закроется (мир прогрелся)
let ok = false;
for (let i = 0; i < 90; i++) {
  const open = await p.evaluate(() => document.querySelector('.aska-menu')?.classList.contains('open'));
  if (!open) { ok = true; break; }
  await delay(1000);
}
console.log('5 мир готов:', ok);
await delay(1500);
// Скриншот может не успеть под софтверным рендером — не валим тест
// Кадр самой игры здесь НЕ снимаем: живой rAF + софтверный SwiftShader дают
// кадр по ~200 мс, page.screenshot не дожидается «стабильного кадра» и висит
// до таймаута (а на 1280x720 рендерер вообще падал по памяти). Игровые кадры
// снимает scripts/qa.mjs — там рендер идёт через __askaPump по кадрам, а не
// живым циклом, и берётся ровно нужный кадр.
console.log('5 кадр игры пропущен намеренно (см. scripts/qa.mjs)');

const stats = await p.evaluate(() => document.getElementById('stats')?.textContent ?? '');
console.log('stats:', stats.slice(0, 120));

// Esc → пауза
await p.evaluate(() => {
  const m = window.__askaMenu;
  if (m) m.open('pause');
});
await delay(900);
await p.screenshot({ path: `${OUT}/6-pause.png`, timeout: 180000 });
console.log('6 пауза');

// Настройки
await p.evaluate(() => {
  const btns = [...document.querySelectorAll('.aska-btn')];
  const b = btns.find((x) => x.textContent.trim() === 'НАСТРОЙКИ');
  b?.click();
});
await delay(900);
await p.screenshot({ path: `${OUT}/7-settings.png`, timeout: 180000 });
console.log('7 настройки');

// соскроллить настройки — второй скриншот
await p.evaluate(() => { const i = document.querySelector('.aska-menu__inner'); if (i) i.scrollTop = 900; });
await delay(500);
await p.screenshot({ path: `${OUT}/8-settings2.png`, timeout: 60000 }).catch(() => console.log('8 скрин пропущен'));

console.log('ошибки:', errs.length ? errs.slice(0, 6) : 'нет');
await b.close();
vite.kill('SIGTERM');
