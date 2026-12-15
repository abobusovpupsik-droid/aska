/**
 * ЧЕК-ЛИСТ Esc и Pointer Lock (Б-7).
 *
 * Проверяем не «открылось ли меню вообще», а последовательность переходов
 * единого автомата ввода: игра → пауза → игра, инвентарь → игра, потеря
 * фокуса, повторные нажатия. Каждый шаг печатает состояние роутера и то, что
 * видит игрок (открыто ли меню, есть ли pointer lock).
 *
 *   node scripts/esc-test.mjs
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';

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
const page = await browser.newPage({ viewport: { width: 1024, height: 576 } });
page.on('pageerror', (e) => console.log('PE:', String(e).slice(0, 200)));

const log = () => page.evaluate(() => window.__askaInputLog?.() ?? []);
const state = () =>
  page.evaluate(() => {
    const menu = window.__askaMenu;
    const g = window.__askaGameRef?.();
    return {
      router: window.__askaInput?.() ?? null,
      menuOpen: !!menu?.isOpen,
      locked: !!document.pointerLockElement,
      hud: !document.getElementById('crosshair')?.classList.contains('hidden'),
    };
  });

const esc = async () => {
  await page.keyboard.press('Escape');
  await delay(400);
};
const ok = (cond, label, st) => {
  console.log(`${cond ? '✓' : '✗'} ${label}`, JSON.stringify(st));
  return cond;
};

let pass = 0;
let fail = 0;
const check = (cond, label, st) => {
  if (ok(cond, label, st)) pass++;
  else fail++;
};

// В обычной игре мышь не захвачена в headless — pointer lock там почти всегда
// недоступен. Поэтому тест проверяет главное: состояние автомата и меню.
await page.goto(`${BASE}/?tier=low`, { waitUntil: 'domcontentloaded', timeout: 240000 });
await delay(2500);
await page.evaluate(() => {
  // Быстрый старт без ожидания полного стриминга: логика Esc от мира не зависит.
  window.__askaMenu?.close?.();
  window.__askaInput?.();
});
await page.evaluate(() => window.__askaForcePlay?.());
await delay(500);

let st = await state();
check(st.router === 'PLAYING', 'старт: состояние PLAYING', st);

await esc();
st = await state();
check(st.router === 'PAUSE' && st.menuOpen, 'Esc из игры → пауза и меню', st);
check(!st.hud, 'HUD скрыт в паузе', st);

await esc();
st = await state();
check(st.router === 'PLAYING' && !st.menuOpen, 'Esc из паузы → снова игра (с первого раза)', st);
if (st.router !== 'PLAYING') console.log('  журнал:', (await log()).slice(-6).join(' | '));

await esc();
st = await state();
check(st.router === 'PAUSE', 'повторный Esc → пауза (без «двойного нажатия»)', st);

// Инвентарь: E открывает, Esc закрывает и НЕ ставит на паузу.
await page.evaluate(() => window.__askaForcePlay?.());
await delay(300);
await page.evaluate(() => window.__askaInventory?.().open());
await delay(400);
st = await state();
check(st.router === 'INVENTORY', 'E → инвентарь', st);

await esc();
st = await state();
check(st.router === 'PLAYING' && !st.menuOpen, 'Esc в инвентаре → игра, не пауза', st);

// E closes the inventory, and Esc also closes the shared station overlay without pausing.
await page.evaluate(() => window.__askaInventory?.().open());
await delay(300);
await page.evaluate(() => window.__askaInventory?.().close());
await delay(300);
const afterEE = await state();
await page.evaluate(() => window.__askaGameRef?.().inventoryScreen.openWorkbench());
await delay(300);
const stationOpen = await state();
await esc();
st = await state();
check(afterEE.router === 'PLAYING' && stationOpen.router === 'INVENTORY' && st.router === 'PLAYING' && !st.menuOpen,
  'E/E closes inventory; Esc closes Workbench without pausing', st);

console.log(`\nИтог: ${pass} пройдено, ${fail} провалено`);
await browser.close();
vite.kill('SIGTERM');
process.exit(fail === 0 ? 0 : 1);
