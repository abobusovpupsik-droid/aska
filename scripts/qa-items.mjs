/**
 * СКРИНШОТЫ QA ДЛЯ Ф5-1 (система предметов, дроп, крафт).
 *   node scripts/qa-items.mjs
 *
 * Кадры:
 *   1) screenshots/qa/f51-craft-drag.jpg     — инвентарь: сетка 3×3, предмет «в руке» (перетаскивание);
 *   2) screenshots/qa/f51-iron-ore-drop.jpg  — выпавшая железная руда лежит на земле перед игроком;
 *   3) screenshots/qa/f51-broken-pickaxe.jpg — кирка с прочностью 1 (красная полоска) и слот после поломки;
 *   4) screenshots/qa/f51-craft-pickaxe.jpg  — крафт каменной кирки: 3 булыжника + 2 палки → результат.
 *
 * Как снимаем:
 *   • мир — __askaGameShot() (один тик + toDataURL, preserveDrawingBuffer включён);
 *   • UI — сначала ЗАМОРАЖИВАЕМ rAF (композитор замирает), затем page.screenshot:
 *     так DOM-оверлей попадает в кадр, а «висящий» скриншот работающей игры не мешает.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';

mkdirSync('screenshots/qa', { recursive: true });

function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
  });
}

const PORT = await freePort();
const vite = spawn(
  process.execPath,
  [path.join(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  { stdio: ['ignore', 'pipe', 'pipe'], detached: true },
);
const t0 = Date.now();
while (Date.now() - t0 < 60000) {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/`);
    if (r.ok) break;
  } catch {
    /* стартует */
  }
  await new Promise((r) => setTimeout(r, 400));
}

const browser = await chromium.launch({
  headless: true,
  args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.setDefaultTimeout(1500000);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));

// t=0.36 — день: дроп руды должен читаться цветом, а не силуэтом
await page.goto(`http://127.0.0.1:${PORT}/?autostart=1&drain&t=0.5`, { waitUntil: 'domcontentloaded', timeout: 300000 });
await page.waitForFunction(() => document.querySelectorAll('canvas').length > 0, undefined, { timeout: 300000, polling: 500 });
await page.waitForFunction(() => {
  const s = document.getElementById('stats')?.textContent ?? '';
  return /Чанков:\s*[1-9]/.test(s) && /в очереди:\s*0/.test(s);
}, undefined, { timeout: 1500000, polling: 2000 });
await new Promise((r) => setTimeout(r, 2500));
await page.evaluate(() => document.getElementById('lock-overlay')?.classList.add('hidden'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Заморозить цикл rAF: композитор перестаёт получать новые кадры */
async function freeze() {
  await page.evaluate(() => {
    window.requestAnimationFrame = () => 0;
  });
  await sleep(1500);
}

/** Снять UI (DOM поверх замороженного canvas) */
async function shotUI(name) {
  const file = `screenshots/qa/${name}.jpg`;
  await page.screenshot({ path: file, timeout: 600000, type: 'jpeg', quality: 92 });
  console.log('  saved', file);
}

/** Снять мир: один тик + toDataURL */
async function shotWorld(name) {
  const data = await page.evaluate(() => window.__askaGameShot());
  const file = `screenshots/qa/${name}.jpg`;
  writeFileSync(file, Buffer.from(data.split(',')[1], 'base64'));
  console.log('  saved', file);
}

async function slotBox(selector, index) {
  const els = await page.$$(selector);
  return els[index].boundingBox();
}

/** Перетащить мышью содержимое слота src в слот dst (реальные события браузера) */
async function drag(srcSel, srcIdx, dstSel, dstIdx) {
  const a = await slotBox(srcSel, srcIdx);
  const b = await slotBox(dstSel, dstIdx);
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2, { steps: 3 });
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
  await sleep(150);
}

// ================== 1) Крафт 3×3 с перетаскиванием ==================
console.log('\n[1] Крафт 3×3 и перетаскивание мышью');
await page.evaluate(() => {
  const g = window.__askaGameRef();
  const inv = g.inventoryScreen.inventory;
  for (let i = 0; i < 9; i++) inv.hotbar[i] = null;
  for (let i = 0; i < 27; i++) inv.main[i] = null;
  for (let i = 0; i < 9; i++) inv.craft[i] = null;
  inv.addItem(8, 24);   // булыжник
  inv.addItem(7, 12);   // доски
  inv.addItem(281, 16); // палки
  inv.addItem(280, 9);  // уголь
  inv.addItem(31, 6);   // железная руда
  inv.addItem(256, 1);  // деревянная кирка
  g.inventoryScreen.open();
  g.inventoryScreen.renderAll();
});
await sleep(500);

// Настоящий drag-and-drop мышью: тянем булыжник из инвентаря в сетку 3×3
await page.mouse.move(5, 5);
await drag('#inv-hotbar .inv-slot', 0, '#inv-craft .inv-slot', 0);
let dragCheck = await page.evaluate(() => {
  const inv = window.__askaGameRef().inventoryScreen.inventory;
  return inv.craft.map((s) => (s ? `${s.id}×${s.count}` : null));
});
if (!dragCheck[0]) {
  // Kotva страховки: клик-взятие/клик-положение (тот же код слотов)
  console.log('  drag не сработал с первого раза, повтор кликом');
  const a = await slotBox('#inv-hotbar .inv-slot', 0);
  await page.mouse.click(a.x + a.width / 2, a.y + a.height / 2);
  await sleep(120);
  const b = await slotBox('#inv-craft .inv-slot', 0);
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await sleep(150);
  dragCheck = await page.evaluate(() => {
    const inv = window.__askaGameRef().inventoryScreen.inventory;
    return inv.craft.map((s) => (s ? `${s.id}×${s.count}` : null));
  });
}
console.log('  после drag по сетке:', JSON.stringify(dragCheck));

// Кадр «перетаскивания»: в сетке уже стоит кирка-заготовка, а доски держим мышью
await page.evaluate(() => {
  const g = window.__askaGameRef();
  const inv = g.inventoryScreen.inventory;
  inv.main[11] = { id: 280, count: 9, durability: 0 };
  inv.main[12] = { id: 31, count: 6, durability: 0 };
  g.inventoryScreen.refreshRecipe();
  g.inventoryScreen.renderAll();
});
// палки — тоже настоящим drag-and-drop (слот 2 инвентаря = палки)
await page.mouse.move(5, 5);
await drag('#inv-hotbar .inv-slot', 2, '#inv-craft .inv-slot', 1);
await page.mouse.move(5, 5);
await drag('#inv-hotbar .inv-slot', 2, '#inv-craft .inv-slot', 2);
const dragResult = await page.evaluate(() => {
  const inv = window.__askaGameRef().inventoryScreen.inventory;
  return inv.craft.map((s) => (s ? `${s.id}×${s.count}` : null));
});
console.log('  сетка после настоящих drag-and-drop:', JSON.stringify(dragResult));
await sleep(300);
const planksSlot = await slotBox('#inv-hotbar .inv-slot', 1);
await page.mouse.move(planksSlot.x + 27, planksSlot.y + 27);
await page.mouse.down();
await page.mouse.up();
await page.mouse.move(720, 420, { steps: 10 });
await sleep(400);
await freeze();
await shotUI('f51-craft-drag');

// ================== 2) Выпавшая железная руда ==================
console.log('\n[2] Выпавшая железная руда (мир)');
// Сначала морозим цикл: rAF заморожен → поза камеры и дропы не «уплывут»
// за те секунды, что SwiftShader рисует кадр.
await freeze();
await page.evaluate(() => {
  const g = window.__askaGameRef();
  g.inventoryScreen.close();
  const cam = g.camera.position;
  // камера смотрит вниз-вперёд, руда лежит в 1.6 м на земле
  const groundY = Math.floor(g.terrain.groundHeightAt(cam.x, cam.z - 1.1) + 1);
  const camY = groundY + 0.85;
  window.__askaSetCam?.(cam.x, camY, cam.z, 0, -0.5);
  g.drops.clear();
  for (let i = 0; i < 3; i++) {
    g.drops.spawn(31, cam.x + (i - 1) * 0.42, groundY + 0.3, cam.z - 1.1 - (i % 2) * 0.3, i === 1 ? 3 : 1);
    g.debugAdvanceDrops(45);
  }
  // инвентарь пуст — магнит ничего не «съест» раньше времени
  const inv = g.inventoryScreen.inventory;
  for (let i = 0; i < 9; i++) inv.hotbar[i] = null;
  for (let i = 0; i < 27; i++) inv.main[i] = null;
  g.inventoryScreen.renderAll();
});
await sleep(300);
await shotWorld('f51-iron-ore-drop');
const dropState = await page.evaluate(() => window.__askaGameRef().drops.snapshot());
console.log('  дропов в мире:', dropState.length, JSON.stringify(dropState.map((d) => `${d.id}×${d.count}`)));

// ================== 3) Сломанная кирка ==================
console.log('\n[3] Кирка с прочностью 1 и её поломка');
await page.evaluate(() => {
  const g = window.__askaGameRef();
  const inv = g.inventoryScreen.inventory;
  for (let i = 0; i < 9; i++) inv.hotbar[i] = null;
  // деревянная кирка на последнем ударе + каменная с половиной прочности
  inv.hotbar[0] = { id: 256, count: 1, durability: 1 };
  inv.hotbar[1] = { id: 259, count: 1, durability: 62 };
  inv.hotbar[2] = { id: 262, count: 1, durability: 250 };
  inv.hotbar[3] = { id: 8, count: 32, durability: 0 };
  inv.setSelected(0);
  g.inventoryScreen.renderAll();
  g.inventoryScreen.open();
});
await sleep(600);
await freeze();
await shotUI('f51-broken-pickaxe');

// Реальная поломка через код игры: 1 удар по камню — кирка исчезает
const breakResult = await page.evaluate(() => {
  const g = window.__askaGameRef();
  const inv = g.inventoryScreen.inventory;
  g.inventoryScreen.close();
  const before = { ...inv.hotbar[0] };
  const broke = g.inventoryScreen.damageSelectedTool();
  return { before, broke, after: inv.hotbar[0] };
});
console.log('  до удара:', JSON.stringify(breakResult.before), '→ сломалась:', breakResult.broke, '→ слот:', JSON.stringify(breakResult.after));

// ================== 4) Процесс крафта каменной кирки ==================
console.log('\n[4] Процесс крафта каменной кирки');
await page.evaluate(() => {
  const g = window.__askaGameRef();
  const inv = g.inventoryScreen.inventory;
  for (let i = 0; i < 9; i++) inv.hotbar[i] = null;
  for (let i = 0; i < 27; i++) inv.main[i] = null;
  for (let i = 0; i < 9; i++) inv.craft[i] = null;
  inv.hotbar[0] = { id: 256, count: 1, durability: 59 }; // кирка с износом
  inv.addItem(8, 12);
  inv.addItem(281, 8);
  // ставим 3 булыжника + 2 палки в сетку 3×3
  inv.craft[0] = { id: 8, count: 12, durability: 0 };
  inv.craft[1] = { id: 8, count: 12, durability: 0 };
  inv.craft[2] = { id: 8, count: 12, durability: 0 };
  inv.craft[4] = { id: 281, count: 8, durability: 0 };
  inv.craft[7] = { id: 281, count: 8, durability: 0 };
  g.inventoryScreen.refreshRecipe();
  g.inventoryScreen.open();
  g.inventoryScreen.renderAll();
});
await sleep(600);
await freeze();
await shotUI('f51-craft-pickaxe');
const recipeState = await page.evaluate(() => {
  const s = document.querySelector('#inv-recipe')?.textContent;
  const hasResult = document.querySelector('#inv-result .inv-slot')?.classList.contains('has-result');
  return { label: s, hasResult };
});
console.log('  слот результата:', JSON.stringify(recipeState));

// Забираем результат — проверяем, что крафт реально работает
const crafted = await page.evaluate(() => {
  const g = window.__askaGameRef();
  const inv = g.inventoryScreen.inventory;
  const before = inv.totalCount(259);
  const el = document.querySelector('#inv-result .inv-slot');
  el.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
  return {
    before,
    after: inv.totalCount(259),
    craftLeft: inv.craft.map((s) => (s ? s.count : 0)),
    hotbar: inv.hotbar.map((s) => (s ? `${s.id}:${s.durability}` : null)),
  };
});
console.log('  каменных кирок было/стало:', crafted.before, '→', crafted.after, '| сетка после:', JSON.stringify(crafted.craftLeft));

console.log('\nошибки страницы:', errors.length ? errors.slice(0, 3) : 'нет');
console.log('готово');
await browser.close();
vite.kill('SIGTERM');
process.exit(0);
