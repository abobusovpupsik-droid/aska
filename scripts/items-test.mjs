/**
 * ТЕСТ УТЕЧЕК И ФИЗИКИ ДРОПОВ (Ф5-1).
 *   node scripts/items-test.mjs
 *
 * Что проверяем в живой игре (headless Chromium + SwiftShader):
 *   1) 500 подборов не растят число геометрий: renderer.info.memory.geometries
 *      до и после совпадает (дропы — один InstancedMesh, capacity фиксирована);
 *   2) дропы реально попадают в инвентарь (счётчик забранного = 500);
 *   3) остаток при переполнении остаётся в мире, а не исчезает;
 *   4) физика: брошенный предмет падает на землю и не проваливается сквозь блок.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';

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
const page = await browser.newPage({ viewport: { width: 1024, height: 576 } });
// Кинематика в headless: setInterval(16) вместо rAF — кадры в SwiftShader идут
// ~1 с/шт, а физике дропов нужны реальные секунды.
await page.addInitScript(() => {
  const realRAF = window.requestAnimationFrame.bind(window);
  const realCancel = window.cancelAnimationFrame.bind(window);
  let timer = 0;
  window.requestAnimationFrame = (cb) => {
    timer = window.setTimeout(() => cb(performance.now()), 16);
    return timer;
  };
  window.cancelAnimationFrame = (id) => {
    clearTimeout(id);
  };
  void realRAF;
  void realCancel;
});
page.setDefaultTimeout(1500000);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });

await page.goto(`http://127.0.0.1:${PORT}/?autostart=1&drain&norender=1`, { waitUntil: 'load', timeout: 300000 });
await page.waitForFunction(() => document.querySelectorAll('canvas').length > 0, undefined, { timeout: 300000, polling: 500 });
await page.waitForFunction(() => {
  const s = document.getElementById('stats')?.textContent ?? '';
  return /Чанков:\s*[1-9]/.test(s) && /в очереди:\s*0/.test(s);
}, undefined, { timeout: 1500000, polling: 2000 });
await new Promise((r) => setTimeout(r, 2000));

let failed = 0;
const check = (name, cond, detail = '') => {
  console.log(`  ${cond ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failed++;
};

// --- Замер до ---
const before = await page.evaluate(() => {
  const g = window.__askaGameRef();
  const r = g.renderer ?? g.rendererRef;
  return {
    geometries: r.info.memory.geometries,
    textures: r.info.memory.textures,
    programs: r.info.programs?.length ?? -1,
    // чистим инвентарь от стартового набора, чтобы было куда подбирать
    cleared: (() => {
      const inv = g.inventoryScreen.inventory;
      for (let i = 0; i < 9; i++) inv.hotbar[i] = null;
      for (let i = 0; i < 27; i++) inv.main[i] = null;
      g.inventoryScreen.renderAll();
      return true;
    })(),
  };
});
console.log('\n[1] Базовый замер');
console.log(`  геометрий: ${before.geometries}, текстур: ${before.textures}, программ: ${before.programs}`);

// --- 500 подборов: спавним пачки прямо над игроком и прокручиваем физику ---
console.log('\n[2] 500 подборов (пачки по 1–8 предметов, магнит 2 м)');
const pickups = await page.evaluate((TOTAL) => {
  const g = window.__askaGameRef();
  const drops = g.drops;
  const cam = g.camera.position;
  const inv = g.inventoryScreen;
  drops.clear();
  let spawned = 0;
  while (spawned < TOTAL) {
    const n = Math.min(TOTAL - spawned, 1 + Math.floor(Math.random() * 8));
    // Чередуем старые блоки и новые материалы Ф5.2: пуля, мясо, порох, кожа, медный слиток.
    const id = [3, 2, 30, 31, 8, 321, 317, 320, 316, 310][spawned % 10];
    drops.spawn(id, cam.x + (Math.random() - 0.5) * 0.6, cam.y + 0.4, cam.z + (Math.random() - 0.5) * 0.6, n);
    spawned += n;
    g.debugAdvanceDrops(20); // ~0.33 с физики: магнит + подбор
  }
  g.debugAdvanceDrops(120);
  return {
    spawnedTotal: drops.spawned,
    pickedTotal: drops.picked,
    live: drops.liveCount,
    inventoryTotal: [2, 3, 8, 30, 31, 321, 317, 320, 316, 310].reduce((n, id) => n + inv.inventory.totalCount(id), 0),
    validate: inv.inventory.validate(),
  };
}, 500);

// --- Замер после ---
const after = await page.evaluate(() => {
  const g = window.__askaGameRef();
  const r = g.renderer ?? g.rendererRef;
  return {
    geometries: r.info.memory.geometries,
    textures: r.info.memory.textures,
    programs: r.info.programs?.length ?? -1,
    instancedCount: g.drops.mesh.count,
  };
});

console.log(`  в мир выдано: ${pickups.spawnedTotal}, подобрано: ${pickups.pickedTotal}, в инвентаре: ${pickups.inventoryTotal}, живых дропов: ${pickups.live}`);
check('все 500 предметов подобраны (spawned = 500)', pickups.spawnedTotal === 500, `${pickups.spawnedTotal}`);
check('подобрано ровно 500', pickups.pickedTotal === 500, `${pickups.pickedTotal}`);
check('в инвентаре ровно 500', pickups.inventoryTotal === 500, `${pickups.inventoryTotal}`);
check('дропов в мире не осталось', pickups.live === 0, `${pickups.live}`);
check('инварианты инвентаря после 500 подборов', pickups.validate.length === 0, pickups.validate.join('; ') || 'ok');
check(
  'геометрий ДО = ПОСЛЕ',
  before.geometries === after.geometries,
  `${before.geometries} → ${after.geometries}`,
);
check(
  'текстур ДО = ПОСЛЕ',
  before.textures === after.textures,
  `${before.textures} → ${after.textures}`,
);

// --- Остаток при переполнении ---
// --- Физика: падение на землю (до забивания инвентаря) ---
console.log('\n[3] Физика дропа (гравитация + коллизия)');
const physics = await page.evaluate(() => {
  const g = window.__askaGameRef();
  const cam = g.camera.position;
  g.drops.clear();
  const x = cam.x + 6, z = cam.z;
  // Spawn above terrain at this column rather than assuming camera height maps to ground.
  const gx = Math.floor(x), gz = Math.floor(z);
  const ground = Math.floor(g.terrain.groundHeightAt(gx, gz));
  // Deterministic collision fixture: don't rely on a generated column that may be water/air.
  g.world.setBlockWorld(gx, ground, gz, 8);
  g.drops.spawn(3, x, ground + 8, z, 1);
  const s0 = g.drops.snapshot();
  g.debugAdvanceDrops(180); // 3 с при 60 Гц
  const s1 = g.drops.snapshot();
  const tracked = s1.find((d) => Math.abs(d.x - x) < 1.5 && Math.abs(d.z - z) < 1.5);
  const below = tracked
    ? g.world.getBlockWorld(Math.floor(tracked.x), Math.floor(tracked.y - 0.13), Math.floor(tracked.z))
    : -1;
  return { s0, tracked, below };
});
const d0 = physics.s0[physics.s0.length - 1];
check('дроп существует после 3 с симуляции', !!physics.tracked);
if (physics.tracked) {
  check('дроп упал (y уменьшился)', physics.tracked.y < d0.y, `${d0.y.toFixed(2)} → ${physics.tracked.y.toFixed(2)}`);
  check('дроп стоит на твёрдом блоке', physics.below !== 0, `блок под ним: id ${physics.below}`);
}

console.log('\n[4] Остаток при переполнении инвентаря');
const overflow = await page.evaluate(() => {
  const g = window.__askaGameRef();
  const inv = g.inventoryScreen.inventory;
  g.drops.clear();
  // забиваем всё 64 блоками земли — камню места нет
  for (let i = 0; i < 9; i++) inv.hotbar[i] = { id: 2, count: 64, durability: 0 };
  for (let i = 0; i < 27; i++) inv.main[i] = { id: 2, count: 64, durability: 0 };
  g.inventoryScreen.renderAll();
  const cam = g.camera.position;
  g.drops.spawn(3, cam.x, cam.y + 0.2, cam.z, 10);
  g.debugAdvanceDrops(240);
  const inventoryStones = inv.totalCount(3);
  return { liveAfter: g.drops.liveCount, snapshot: g.drops.snapshot(), inventoryStones };
});
check('дроп не исчез в полном инвентаре', overflow.liveAfter > 0, `живых дропов ${overflow.liveAfter}`);
const stoneLeft = overflow.snapshot.filter((d) => d.id === 3).reduce((n, d) => n + d.count, 0);
check('остаток камня сохранён полностью', stoneLeft === 10, `камня в мире: ${stoneLeft} (${overflow.snapshot.filter((d) => d.id === 3).map((d) => d.count).join('+') || 0})`);
check('в полном инвентаре камня не появилось', overflow.inventoryStones === 0, `камня в инвентаре: ${overflow.inventoryStones}`);

// --- Интеграция: полный конвейер ломания (время → блок → дроп → износ) ---
console.log('\n[5] Ломание блока: время, дроп, износ инструмента');
const mining = await page.evaluate(() => {
  const g = window.__askaGameRef();
  const cam = g.camera.position;
  const inv = g.inventoryScreen.inventory;
  const out = {};

  const setup = (toolId) => {
    // чистим инвентарь и кладём нужный инструмент в слот 0
    for (let i = 0; i < 9; i++) inv.hotbar[i] = null;
    for (let i = 0; i < 27; i++) inv.main[i] = null;
    const def = g.inventoryScreen;
    def.addItem(toolId, 1);
    inv.setSelected(0);
    def.renderAll();
  };

  // ВАЖНО: у каждого удара своя координата блока. Иначе переносится
  // «незавершённый урон» (breakCarry) с предыдущего теста — механика рабочая, но тест был бы ложным.
  let slotN = 0;
  const mineBlock = (x0, y0, z0, seconds) => {
    const x = x0 + slotN, y = y0, z = z0;
    slotN += 2;
    // ставим камень в воздух перед игроком и бьём его «рукой», подавая кадры
    g.world.setBlockWorld(x, y, z, 3);
    g.drops.clear();
    g.breakHeld = true;
    g.cancelBreak();
    g.breakHeld = true;
    const hit = { x, y, z, nx: 0, ny: 1, nz: 0 };
    g.currentHit = hit;
    const dt = 1 / 60;
    const steps = Math.round(seconds / dt);
    for (let i = 0; i < steps; i++) {
      if (g.world.getBlockWorld(x, y, z) === 0) break;
      g.updateBreaking(dt);
    }
    g.breakHeld = false;
    g.breakCarry = 0;
    g.breakCarryBlock = null;
    return {
      block: g.world.getBlockWorld(x, y, z),
      drops: g.drops.snapshot().map((d) => `${d.id}×${d.count}`),
      durability: inv.hotbar[0]?.durability ?? null,
      toolId: inv.hotbar[0]?.id ?? null,
      hit: g.currentHit === hit,
    };
  };

  const bx = Math.floor(cam.x) + 3;
  const by = Math.floor(cam.y);
  const bz = Math.floor(cam.z);

  // ВАЖНО: каждый замер — на СВОЁМ блоке и с нуля (удар не переносится между блоками,
  // поэтому «добить» соседний блок тем же вызовом нельзя — иначе тест врёт).
  // 1) каменная кирка: камень ломается за 0.6 с — 0.55 с НЕ хватает, 0.70 с хватает
  setup(259);
  out.stonePickaxe = {
    at055: mineBlock(bx, by, bz, 0.55),
    at070: mineBlock(bx, by, bz, 0.7),
  };

  // 2) деревянная кирка: тот же камень требует 1.2 с — 1.0 с НЕ хватает, 1.3 с хватает
  setup(256);
  out.woodPickaxe = {
    at10: mineBlock(bx, by, bz, 1.0),
    at13: mineBlock(bx, by, bz, 1.3),
  };

  return out;
});

const sp = mining.stonePickaxe;
check('каменная кирка: через 0.55 с камень ещё цел', sp.at055.block === 3, `id блока ${sp.at055.block}`);
check('каменная кирка: через 0.70 с камень сломан', sp.at070.block === 0, `id блока ${sp.at070.block}`);
check('из камня выпал булыжник (id 8)', sp.at070.drops.some((d) => d.startsWith('8×')), sp.at070.drops.join(',') || 'дропов нет');
check('прочность каменной кирки −1 (132 → 131)', sp.at070.durability === 131, `осталось ${sp.at070.durability}`);
const wp = mining.woodPickaxe;
check('деревянная кирка: через 1.0 с камень ещё цел', wp.at10.block === 3, `id блока ${wp.at10.block}`);
check('деревянная кирка: через 1.3 с камень сломан', wp.at13.block === 0, `id блока ${wp.at13.block}`);
check('прочность деревянной кирки −1 (60 → 59)', wp.at13.durability === 59, `осталось ${wp.at13.durability}`);

console.log(`\nИТОГ: ${failed === 0 ? 'все проверки пройдены' : `${failed} провалено`}`);
if (errors.length) console.log('ошибки страницы:', errors.slice(0, 3));
await browser.close();
vite.kill('SIGTERM');
process.exit(failed === 0 ? 0 : 1);
