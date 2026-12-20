import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const root = process.cwd();
const outDir = path.join(root, 'docs/qa/phase-5-4-6/screenshots');
mkdirSync(outDir, { recursive: true });
const port = await new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const value = server.address().port;
    server.close(() => resolve(value));
  });
});
const base = `http://127.0.0.1:${port}/`;
const vite = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: root, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
});
let browser;
const errors = [];
const screenshots = [];
const seenHashes = new Set();
const hostStartedAt = new Date().toISOString();
const packageVersion = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
let sourceCommit = 'unknown';
try { sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch {}
const terminate = async () => {
  await browser?.close().catch(() => {});
  try { process.kill(-vite.pid, 'SIGTERM'); } catch { vite.kill('SIGTERM'); }
};

try {
  let serving = false;
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(base)).ok) { serving = true; break; } } catch {}
    await delay(250);
  }
  if (!serving) throw new Error('Vite did not start');

  browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(300_000);
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.stack ?? String(error)}`));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  page.on('requestfailed', (request) => {
    if (!request.url().startsWith('data:')) errors.push(`requestfailed: ${request.url()} ${request.failure()?.errorText ?? ''}`);
  });
  const url = `${base}?autostart=1&seed=1&tier=low&radius=1&flora=0&light=low&ssgi=off&ssao=off&precip=0&fps=0&drain=1&backdrop=0`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 300_000 });
  await page.waitForFunction(() => typeof window.__askaPump === 'function' && !!window.__game, null, { timeout: 300_000 });
  await page.waitForFunction(() => {
    const game = window.__game;
    return !!game?.streamingProgress?.ready && game.streamingProgress.queue === 0 && game.world.stats.chunks > 0;
  }, null, { timeout: 300_000 });

  const ready = await page.evaluate(() => {
    const game = window.__game;
    const p = game.camera.position;
    return {
      camera: { x: p.x, y: p.y, z: p.z },
      chunks: game.world.stats.chunks,
      stream: game.streamingProgress,
      tier: window.__askaChain?.()?.tier ?? 'low',
      seed: game.world.getSeed(),
    };
  });
  assert.equal(ready.seed, 1, 'capture runtime must use seed 1');
  await page.evaluate(() => {
    window.__askaSetTimeOfDay?.(0.34);
    document.getElementById('lock-overlay')?.classList.add('hidden');
    document.getElementById('pointer-hint')?.classList.add('hidden');
    document.getElementById('help-panel')?.classList.add('hidden');
    document.getElementById('pause-menu')?.classList.add('hidden');
  });

  async function pump(frames = 6, dt = 1 / 60) {
    for (let i = 0; i < frames; i++) {
      await page.evaluate(({ dt }) => window.__askaPump(dt, 1, true), { dt });
      await delay(20);
    }
  }

  async function setCamera(pose) {
    await page.evaluate((p) => {
      const dx = p.tx - p.x, dy = p.ty - p.y, dz = p.tz - p.z;
      const yaw = Math.atan2(-dx, -dz);
      const pitch = Math.atan2(dy, Math.hypot(dx, dz));
      window.__askaSetTimeOfDay?.(0.34);
      window.__askaSetCam?.(p.x, p.y, p.z, yaw, pitch);
      document.getElementById('lock-overlay')?.classList.add('hidden');
      document.getElementById('pointer-hint')?.classList.add('hidden');
      document.getElementById('help-panel')?.classList.add('hidden');
      document.getElementById('pause-menu')?.classList.add('hidden');
      window.__askaPump(1 / 60, 1, true);
    }, pose);
    await delay(80);
  }

  async function waitForEditDrain(timeout = 90_000) {
    await page.waitForFunction(() => {
      const game = window.__game;
      return !!game && game.blastQueue.length === 0
        && game.world.editDirty.size === 0 && game.world.editReady.length === 0;
    }, null, { timeout });
  }

  async function clickVisibleUi(locator) {
    await locator.scrollIntoViewIfNeeded();
    assert.ok(await locator.isVisible() && await locator.isEnabled(), 'UI control must be visible and enabled');
    const box = await locator.boundingBox();
    assert.ok(box, 'UI control must have a rendered box');
    const hit = await locator.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const target = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return !!target && (target === el || el.contains(target));
    });
    assert.ok(hit, 'UI control center must receive the real pointer event');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  }

  async function capture(filename, label, notes = {}) {
    await page.evaluate(() => {
      document.getElementById('lock-overlay')?.classList.add('hidden');
      document.getElementById('pointer-hint')?.classList.add('hidden');
      document.getElementById('help-panel')?.classList.add('hidden');
      document.getElementById('pause-menu')?.classList.add('hidden');
    });
    const file = path.join(outDir, filename);
    // Every manifest entry describes the exact PNG captured from the current
    // live run; never pair an earlier frame with newly measured coordinates.
    await page.screenshot({ path: file, animations: 'disabled' });
    const buffer = readFileSync(file);
    const sha256 = createHash('sha256').update(buffer).digest('hex');
    assert.ok(!seenHashes.has(sha256), `duplicate screenshot hash for ${filename}`);
    seenHashes.add(sha256);
    const state = await page.evaluate(() => {
      const game = window.__game;
      const p = game.camera.position;
      return {
        camera: { x: Number(p.x.toFixed(3)), y: Number(p.y.toFixed(3)), z: Number(p.z.toFixed(3)) },
        player: { x: Number(game.player.position.x.toFixed(3)), y: Number(game.player.position.y.toFixed(3)), z: Number(game.player.position.z.toFixed(3)) },
        inventoryOpen: !!game.inventoryScreen.isOpen,
        hud: {
          hotbarVisible: !!document.getElementById('hotbar') && getComputedStyle(document.getElementById('hotbar')).display !== 'none',
          healthText: document.getElementById('health-value')?.textContent ?? null,
          overlayHidden: document.getElementById('lock-overlay')?.classList.contains('hidden') ?? false,
        },
        tier: window.__askaChain?.()?.tier ?? 'low',
      };
    });
    const entry = {
      file: `screenshots/${filename}`,
      label,
      sha256,
      fileModifiedAtUTC: statSync(file).mtime.toISOString(),
      captureMethod: 'fresh Playwright page screenshot',
      viewport: '1440×900 @ DPR 1',
      seed: 1,
      coordinates: state,
      notes,
    };
    screenshots.push(entry);
    console.log(`[CAPTURE] ${entry.file} ${sha256.slice(0, 12)} camera=${JSON.stringify(state.camera)}`);
    return entry;
  }

  // Inventory proof: every Phase 5.4.6 item/block form plus bronze armor is
  // present in the live InventoryScreen model; the hovered hotbar shows the UI tooltip.
  const inventorySnapshot = await page.evaluate(() => {
    const game = window.__game, ui = game.inventoryScreen, inv = ui.inventory;
    ui.close();
    inv.hotbar.fill(null); inv.main.fill(null); inv.craft.fill(null); inv.armor.fill(null);
    inv.setSelected(0); ui.held = null;
    const hotbar = [334, 335, 336, 337, 338, 339, 340, 341, 102];
    const counts = [8, 12, 16, 24, 18, 14, 9, 6, 5];
    hotbar.forEach((id, i) => { inv.hotbar[i] = { id, count: counts[i], durability: 0 }; });
    const main = [342, 343, 344, 345, 346, 98, 100, 101, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114];
    main.forEach((id, i) => { inv.main[i] = { id, count: id >= 100 && id <= 114 ? 4 : 6, durability: 0 }; });
    [[350, 105], [351, 150], [352, 135], [353, 115]].forEach(([id, durability], i) => {
      inv.armor[i] = { id, count: 1, durability };
    });
    ui.renderAll(); ui.open();
    return {
      hotbar: inv.hotbar.map((s) => s?.id ?? null),
      main: inv.main.filter(Boolean).map((s) => ({ id: s.id, count: s.count })),
      armor: inv.armor.map((s) => s?.id ?? null),
      screenVisible: !document.getElementById('inventory-screen')?.classList.contains('hidden'),
    };
  });
  assert.equal(inventorySnapshot.hotbar.filter((id) => id !== null).length, 9);
  assert.equal(inventorySnapshot.main.length, 20);
  assert.deepEqual(inventorySnapshot.armor, [350, 351, 352, 353]);
  await setCamera({ x: 10.5, y: 39, z: 79.5, tx: 10.5, ty: 35, tz: 70 });
  await page.locator('#inv-hotbar [data-slot-index="0"]').hover();
  await capture('01-new-inventory-hotbar-tooltip.png', 'Inventory/hotbar: new items, stacks, bronze armor, and hovered GreenTea tooltip', {
    tooltipExpected: 'Зелёный чай ×8', hotbarStacks: 9, mainStacks: 20, equippedBronzeArmor: 4,
  });
  const tooltipText = await page.locator('#inv-hotbar [data-slot-index="0"]').getAttribute('data-tooltip');
  assert.equal(tooltipText, 'Зелёный чай ×8', 'new-item tooltip should be readable and backed by the stack');
  await page.evaluate(() => window.__game.inventoryScreen.close());
  await page.evaluate(() => {
    document.getElementById('lock-overlay')?.classList.add('hidden');
    document.getElementById('pointer-hint')?.classList.add('hidden');
  });

  // Live platform fixture. Backing terrain is batched per loaded column; every
  // displayed new block/plant below is placed with Game.placeBlock() and consumed.
  const stage = await page.evaluate(() => {
    const game = window.__game, world = game.world;
    const cx = 29, cz = 65;
    const x0 = cx - 5, x1 = cx + 5, z0 = cz - 3, z1 = cz + 3;
    let maxGround = -1;
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      if (game.terrain.waterLevelAt(x, z) >= 0) throw new Error(`showcase fixture overlaps water at ${x},${z}`);
      maxGround = Math.max(maxGround, Math.floor(game.terrain.groundHeightAt(x, z)));
    }
    const topY = maxGround;
    const edits = [];
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const ground = Math.floor(game.terrain.groundHeightAt(x, z));
      for (let y = ground + 1; y < topY; y++) edits.push([x, y, z, 2]); // Dirt footing
      edits.push([x, topY, z, 7]); // generic Planks showcase deck
      for (let y = topY + 1; y <= topY + 5; y++) edits.push([x, y, z, 0]);
    }
    // Keep a clean camera corridor around this temporary QA platform by
    // removing only natural tree voxels from the fresh, unsaved test world.
    // This changes no generator/source data; the final blocks below are still
    // placed with the actual Game.placeBlock() input path.
    const treeIds = new Set([5, 6, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24,
      56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73,
      87, 88, 90, 91, 92, 93]);
    let clearedTreeVoxels = 0;
    for (let x = cx - 14; x <= cx + 14; x++) for (let z = cz - 14; z <= cz + 14; z++) {
      for (let y = Math.max(1, topY - 24); y < Math.min(128, topY + 45); y++) {
        if (!treeIds.has(world.getBlockWorld(x, y, z) & 0x7fff)) continue;
        edits.push([x, y, z, 0]);
        clearedTreeVoxels++;
      }
    }
    const columns = new Set();
    for (const [x, y, z, id] of edits) {
      const key = `${x},${y},${z}`;
      world.editLog.set(key, id);
      const chunk = world.getChunk(Math.floor(x / 32), Math.floor(y / 32), Math.floor(z / 32));
      if (chunk) chunk.setBlock(x - chunk.originX, y - chunk.originY, z - chunk.originZ, id);
      columns.add(`${Math.floor(x / 32)},${Math.floor(z / 32)}`);
    }
    for (const key of columns) {
      const [qx, qz] = key.split(',').map(Number);
      world.requestRemesh(qx, qz);
    }
    game.flora && (game.flora.group.visible = false);
    const fixture = { centerX: cx, centerZ: cz, topY, floorY: topY, cells: edits.length,
      clearedTreeVoxels, clearedCameraCorridor: true, columns: [...columns] };
    window.__stage = fixture;
    return fixture;
  });
  console.log('[SHOWCASE FIXTURE]', JSON.stringify(stage));
  await waitForEditDrain();

  const showcase = [100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114];
  const placedShowcase = await page.evaluate((ids) => {
    const game = window.__game, inv = game.inventoryScreen.inventory;
    // Clear the earlier inventory proof's duplicate displayed stacks so each
    // showcase placement is backed by exactly one selected item to consume.
    inv.main.fill(null); inv.craft.fill(null); inv.armor.fill(null); inv.hotbar.fill(null);
    const positions = ids.map((id, i) => ({
      id,
      x: stageX() - 4 + (i % 8),
      y: window.__stage.topY + 1,
      z: window.__stage.centerZ + (i < 8 ? -1 : 2),
    }));
    function stageX() { return window.__stage.centerX; }
    for (const p of positions) {
      inv.hotbar.fill(null);
      inv.hotbar[0] = { id: p.id, count: 1, durability: 0 };
      inv.setSelected(0);
      game.currentHit = { x: p.x, y: p.y - 1, z: p.z, nx: 0, ny: 1, nz: 0, distance: 1 };
      game.placeBlock();
      const actual = game.world.getBlockWorld(p.x, p.y, p.z) & 0x7fff;
      if (actual !== p.id || inv.countOwned(p.id) !== 0) throw new Error(`live place/consume failed for ${p.id} at ${p.x},${p.y},${p.z}: ${actual}`);
    }
    inv.hotbar.fill(null); inv.setSelected(0); game.inventoryScreen.renderAll();
    window.__stagePlacements = positions;
    return positions;
  }, showcase);
  await waitForEditDrain();
  await setCamera({ x: stage.centerX - 9, y: stage.topY + 10, z: stage.centerZ - 12,
    tx: stage.centerX, ty: stage.topY + 1.0, tz: stage.centerZ });
  await capture('02-placed-new-blocks-and-plants.png', 'Real placed decorative, light-emitting, and forage blocks/plants', {
    liveGamePlacement: true, consumedItemStacks: true, placedBlockIds: placedShowcase.map((p) => p.id),
    backingDeck: 'Planks; temporary per-column QA fixture in the fresh unsaved world, not a UI mockup',
    clearedTreeVoxels: stage.clearedTreeVoxels,
    cameraCorridorNote: 'Natural tree voxels cleared only around this fixture; game source/generator unchanged.',
  });

  // Add real Workbench and Furnace stations beside the showcase for book/autofill captures.
  const stations = await page.evaluate(() => {
    const game = window.__game, inv = game.inventoryScreen.inventory;
    const y = window.__stage.topY + 1;
    const positions = {
      workbench: { x: window.__stage.centerX + 4, y, z: window.__stage.centerZ - 1 },
      furnace: { x: window.__stage.centerX + 4, y, z: window.__stage.centerZ + 1 },
    };
    for (const [kind, pos, id] of [['workbench', positions.workbench, 54], ['furnace', positions.furnace, 55]]) {
      inv.hotbar.fill(null); inv.hotbar[0] = { id, count: 1, durability: 0 }; inv.setSelected(0);
      game.currentHit = { x: pos.x, y: pos.y - 1, z: pos.z, nx: 0, ny: 1, nz: 0, distance: 1 };
      game.placeBlock();
      if ((game.world.getBlockWorld(pos.x, pos.y, pos.z) & 0x7fff) !== id) throw new Error(`${kind} was not placed through Game.placeBlock`);
    }
    inv.hotbar.fill(null); inv.setSelected(0); game.inventoryScreen.renderAll();
    window.__stageStations = positions;
    return positions;
  });
  await waitForEditDrain();

  // Recipe Book 2×2: select GreenTea in the actual grouped recipe list, then autofill.
  await page.evaluate(() => {
    const game = window.__game, inv = game.inventoryScreen.inventory, ui = game.inventoryScreen;
    ui.close(); inv.hotbar.fill(null); inv.main.fill(null); inv.craft.fill(null); inv.armor.fill(null);
    inv.main[0] = { id: 333, count: 3, durability: 0 };
    ui.open(); document.getElementById('recipe-book-toggle')?.click();
  });
  await page.locator('[data-recipe-key="craft:hand:334"]').scrollIntoViewIfNeeded();
  await clickVisibleUi(page.locator('[data-recipe-key="craft:hand:334"]'));
  await setCamera({ x: stage.centerX - 6, y: stage.topY + 4.5, z: stage.centerZ + 8,
    tx: stage.centerX, ty: stage.topY + 1, tz: stage.centerZ });
  const recipeBookRows = await page.locator('#recipe-book-list [data-recipe-key]').count();
  assert.ok(recipeBookRows > 0 && recipeBookRows <= 49);
  await capture('03-recipe-book-selected-green-tea.png', 'Recipe Book selected new GreenTea entry, grouped recipe list, and ingredient details', {
    selectedRecipeKey: 'craft:hand:334', visibleRows: recipeBookRows, groupedTotal: 49,
  });
  await clickVisibleUi(page.locator('#recipe-book-details [data-recipe-autofill]'));
  const handFill = await page.evaluate(() => {
    const ui = window.__game.inventoryScreen;
    return { mode: document.getElementById('inventory-screen')?.dataset.mode,
      gridSize: document.getElementById('inv-craft')?.dataset.gridSize,
      inputs: ui.inventory.craft.filter(Boolean).map((s) => ({ id: s.id, count: s.count })),
      result: document.querySelector('#inv-result [data-result-item-id]')?.dataset.resultItemId
        ?? document.querySelector('#inv-result [data-slot-area="result"]')?.dataset.resultItemId ?? null };
  });
  assert.equal(handFill.gridSize, '2x2');
  assert.equal(handFill.result, '334');
  await setCamera({ x: stage.centerX - 5.5, y: stage.topY + 4.8, z: stage.centerZ + 7.4,
    tx: stage.centerX, ty: stage.topY + 1, tz: stage.centerZ });
  await capture('04-recipe-book-2x2-green-tea-autofill.png', 'Recipe Book 2×2 autofill: 3 TeaLeaf → GreenTea preview', {
    recipeKey: 'green_tea', gridSize: handFill.gridSize, inputs: handFill.inputs, resultId: Number(handFill.result),
  });
  await page.evaluate(() => window.__game.inventoryScreen.close());

  // Recipe Book 3×3: exact 5 Gunpowder cross + 4 Sand corners, at a live Workbench.
  const workbenchFillStart = await page.evaluate(() => {
    const game = window.__game, inv = game.inventoryScreen.inventory, ui = game.inventoryScreen;
    ui.close(); inv.hotbar.fill(null); inv.main.fill(null); inv.craft.fill(null); inv.armor.fill(null);
    inv.addItem(320, 5); inv.addItem(4, 4); // Gunpowder + Sand (BlockId.Sand = 4)
    const p = window.__stageStations.workbench;
    game.currentHit = { x: p.x, y: p.y, z: p.z, nx: 0, ny: 0, nz: 1, distance: 2 };
    if (!game.interactStation()) throw new Error('actual Workbench interaction did not open 3×3 UI');
    document.getElementById('recipe-book-toggle')?.click();
    return { gridSize: document.getElementById('inv-craft')?.dataset.gridSize, count: inv.countOwned(320) + inv.countOwned(4) };
  });
  assert.equal(workbenchFillStart.gridSize, '3x3');
  await page.locator('[data-recipe-key="craft:workbench:98"]').scrollIntoViewIfNeeded();
  await clickVisibleUi(page.locator('[data-recipe-key="craft:workbench:98"]'));
  await setCamera({ x: stage.centerX - 7, y: stage.topY + 5, z: stage.centerZ + 7.2,
    tx: stage.centerX + 1, ty: stage.topY + 1, tz: stage.centerZ });
  await capture('05-recipe-book-selected-tnt.png', 'Recipe Book selected TNT recipe at the live Workbench', {
    selectedRecipeKey: 'craft:workbench:98', visibleRows: await page.locator('#recipe-book-list [data-recipe-key]').count(),
  });
  await clickVisibleUi(page.locator('#recipe-book-details [data-recipe-autofill]'));
  const workbenchFill = await page.evaluate(() => {
    const ui = window.__game.inventoryScreen;
    return {
      gridSize: document.getElementById('inv-craft')?.dataset.gridSize,
      cells: ui.inventory.craft.map((s) => s?.id ?? null),
      result: document.querySelector('#inv-result [data-slot-area="result"]')?.dataset.resultItemId ?? null,
    };
  });
  assert.equal(workbenchFill.gridSize, '3x3');
  assert.deepEqual(workbenchFill.cells, [4, 320, 4, 320, 320, 320, 4, 320, 4]);
  assert.equal(workbenchFill.result, '98');
  await setCamera({ x: stage.centerX - 6.2, y: stage.topY + 4.7, z: stage.centerZ + 6.6,
    tx: stage.centerX + 1, ty: stage.topY + 1, tz: stage.centerZ });
  await capture('06-recipe-book-3x3-tnt-autofill.png', 'Recipe Book 3×3 autofill: exact TNT shaped layout', {
    recipeKey: 'tnt', station: 'Workbench', gridSize: workbenchFill.gridSize, cells: workbenchFill.cells, resultId: 98,
  });

  // Approved BronzeIngot survival source: live Recipe Book Workbench autofill.
  const bronzeAlloyStart = await page.evaluate(() => {
    const game = window.__game, inv = game.inventoryScreen.inventory, ui = game.inventoryScreen;
    ui.close(); inv.hotbar.fill(null); inv.main.fill(null); inv.craft.fill(null); inv.armor.fill(null);
    inv.addItem(310, 6); inv.addItem(311, 2);
    const p = window.__stageStations.workbench;
    game.currentHit = { x: p.x, y: p.y, z: p.z, nx: 0, ny: 0, nz: 1, distance: 2 };
    if (!game.interactStation()) throw new Error('actual Workbench interaction did not reopen for BronzeIngot alloy QA');
    document.getElementById('recipe-book-toggle')?.click();
    return { gridSize: document.getElementById('inv-craft')?.dataset.gridSize, copper: inv.countOwned(310), tin: inv.countOwned(311) };
  });
  assert.equal(bronzeAlloyStart.gridSize, '3x3');
  assert.equal(bronzeAlloyStart.copper, 6);
  assert.equal(bronzeAlloyStart.tin, 2);
  await page.locator('[data-recipe-key="craft:workbench:312"]').scrollIntoViewIfNeeded();
  await clickVisibleUi(page.locator('[data-recipe-key="craft:workbench:312"]'));
  const bronzeAlloyDetails = await page.locator('#recipe-book-details').innerText();
  assert.match(bronzeAlloyDetails, /3× Медный слиток/);
  assert.match(bronzeAlloyDetails, /1× Оловянный слиток/);
  assert.match(bronzeAlloyDetails, /до 2 крафтов/);
  await clickVisibleUi(page.locator('#recipe-book-details [data-recipe-autofill]'));
  const bronzeAlloyFill = await page.evaluate(() => {
    const ui = window.__game.inventoryScreen;
    return {
      gridSize: document.getElementById('inv-craft')?.dataset.gridSize,
      cells: ui.inventory.craft.slice(0, 9).map((stack) => stack ? { id: stack.id, count: stack.count } : null),
      result: document.querySelector('#inv-result [data-slot-area="result"]')?.dataset.resultItemId ?? null,
      resultCount: document.querySelector('#inv-result [data-slot-area="result"]')?.dataset.resultCount ?? null,
    };
  });
  assert.equal(bronzeAlloyFill.gridSize, '3x3');
  assert.deepEqual(bronzeAlloyFill.cells.slice(0, 2), [{ id: 310, count: 6 }, { id: 311, count: 2 }]);
  assert.equal(bronzeAlloyFill.cells.slice(2).filter(Boolean).length, 0);
  assert.equal(bronzeAlloyFill.result, '312');
  assert.equal(bronzeAlloyFill.resultCount, '4');
  await page.evaluate(() => window.__game.inventoryScreen.close());

  // Furnace autofill through a live placed Furnace and its real sparse block entity.
  await page.evaluate(() => {
    const game = window.__game, inv = game.inventoryScreen.inventory, ui = game.inventoryScreen;
    ui.close(); inv.hotbar.fill(null); inv.main.fill(null); inv.craft.fill(null); inv.armor.fill(null);
    inv.addItem(31, 1); inv.addItem(280, 1);
    const p = window.__stageStations.furnace;
    game.currentHit = { x: p.x, y: p.y, z: p.z, nx: 0, ny: 0, nz: 1, distance: 2 };
    if (!game.interactStation()) throw new Error('actual Furnace interaction did not open furnace UI');
    // Freeze furnace simulation only until the static autofill screenshot is
    // encoded; the original updater is restored immediately afterward.
    window.__phase546OriginalFurnaceUpdate = game.furnaces.update;
    game.furnaces.update = () => {};
    document.getElementById('recipe-book-toggle')?.click();
  });
  await page.locator('[data-recipe-key="smelt:iron_ingot"]').scrollIntoViewIfNeeded();
  await clickVisibleUi(page.locator('[data-recipe-key="smelt:iron_ingot"]'));
  await setCamera({ x: stage.centerX - 8, y: stage.topY + 5.4, z: stage.centerZ + 8,
    tx: stage.centerX + 3, ty: stage.topY + 1, tz: stage.centerZ + 1 });
  await capture('07-recipe-book-selected-furnace.png', 'Recipe Book selected IronIngot smelt entry at the live Furnace', {
    selectedRecipeKey: 'smelt:iron_ingot', station: 'Furnace',
  });
  await clickVisibleUi(page.locator('#recipe-book-details [data-recipe-autofill]'));
  const furnaceFill = await page.evaluate(() => {
    const game = window.__game, ui = game.inventoryScreen;
    const state = game.furnaces.get(window.__stageStations.furnace.x, window.__stageStations.furnace.y, window.__stageStations.furnace.z);
    // Record the actual autofill state for the report and screenshot.
    ui.renderAll();
    return {
      input: state.input ? { id: state.input.id, count: state.input.count } : null,
      fuel: state.fuel ? { id: state.fuel.id, count: state.fuel.count } : null,
      output: state.output ? { id: state.output.id, count: state.output.count } : null,
    };
  });
  assert.deepEqual(furnaceFill.input, { id: 31, count: 1 });
  assert.deepEqual(furnaceFill.fuel, { id: 280, count: 1 });
  await setCamera({ x: stage.centerX - 8.5, y: stage.topY + 5.8, z: stage.centerZ + 7.4,
    tx: stage.centerX + 3, ty: stage.topY + 1, tz: stage.centerZ + 1 });
  await capture('08-recipe-book-furnace-autofill.png', 'Recipe Book furnace autofill: IronOre input and Coal fuel', {
    recipeKey: 'iron_ingot', ...furnaceFill,
  });
  const furnaceUpdaterRestored = await page.evaluate(() => {
    const game = window.__game;
    const original = window.__phase546OriginalFurnaceUpdate;
    if (typeof original === 'function') game.furnaces.update = original;
    const restored = typeof original === 'function' && game.furnaces.update === original;
    delete window.__phase546OriginalFurnaceUpdate;
    game.inventoryScreen.close();
    return restored;
  });
  assert.equal(furnaceUpdaterRestored, true, 'restore the real furnace updater after its static evidence frame');

  // Water blast: real TNT block placement, real Torch right-click input event,
  // 3.0 s bounded fuse through the normal Game tick, water is never edited/dropped.
  const waterPose = { x: 15, z: 72, y: 35, top: 34 };
  const waterSetup = await page.evaluate((p) => {
    const game = window.__game, inv = game.inventoryScreen.inventory, ui = game.inventoryScreen;
    if (ui.isOpen) ui.close();
    inv.hotbar.fill(null); inv.main.fill(null); inv.craft.fill(null); inv.armor.fill(null);
    const ground = Math.floor(game.terrain.groundHeightAt(p.x, p.z));
    if (game.terrain.waterLevelAt(p.x, p.z) >= 0) throw new Error('TNT shoreline placement cell must be dry');
    const support = game.world.getBlockWorld(p.x, ground, p.z) & 0x7fff;
    if ([0, 12, 99].includes(support)) throw new Error(`invalid shoreline TNT support ${support}`);
    inv.hotbar[0] = { id: 98, count: 1, durability: 0 }; inv.setSelected(0);
    game.currentHit = { x: p.x, y: ground, z: p.z, nx: 0, ny: 1, nz: 0, distance: 1 };
    game.placeBlock();
    const blockY = ground + 1;
    const actual = game.world.getBlockWorld(p.x, blockY, p.z) & 0x7fff;
    if (actual !== 98) throw new Error(`actual TNT placement failed: ${actual}`);
    const waterColumns = [];
    for (let x = 14; x <= 22; x++) for (let z = 68; z <= 80; z++) {
      const col = game.getWaterColumn(x + 0.5, z + 0.5);
      if (col) waterColumns.push({ x, z, top: col.top, depth: col.depth });
    }
    const waterAtTarget = (game.world.getBlockWorld(16, 34, 72) & 0x7fff) === 12;
    if (!waterAtTarget) throw new Error('seed-1 water fixture must expose an intact water voxel near the TNT');
    window.__waterTnt = { x: p.x, y: blockY, z: p.z };
    return { support, ground, tnt: window.__waterTnt, waterColumns, waterCount: waterColumns.length, waterAtTarget };
  }, waterPose);
  assert.ok(waterSetup.waterCount > 10, 'water fixture should have a real nearby surface patch');
  await page.evaluate((p) => {
    const game = window.__game;
    const pose = { x: 26, y: 42, z: 84, tx: p.x + 1.5, ty: 35.1, tz: p.z + 1.5 };
    const dx = pose.tx - pose.x, dy = pose.ty - pose.y, dz = pose.tz - pose.z;
    window.__askaSetCam(pose.x, pose.y, pose.z, Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz)));
    game.inventoryScreen.inventory.hotbar.fill(null);
    game.inventoryScreen.inventory.hotbar[0] = { id: 32, count: 1, durability: 0 }; // Torch
    game.inventoryScreen.inventory.setSelected(0);
    game.inventoryScreen.renderAll();
    document.getElementById('lock-overlay')?.classList.add('hidden');
    document.getElementById('pointer-hint')?.classList.add('hidden');
    const events = [];
    const original = game.impacts.onImpact;
    game.impacts.onImpact = (event) => { events.push({ source: event.source, x: event.x, y: event.y, z: event.z, energy: event.energy }); original?.(event); };
    const lockDescriptor = Object.getOwnPropertyDescriptor(game.player, 'isLocked');
    Object.defineProperty(game.player, 'isLocked', { configurable: true, value: true });
    game.currentHit = { ...window.__waterTnt, nx: 0, ny: 1, nz: 0, distance: 1 };
    const canvas = game.renderer.domElement;
    canvas.dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true, cancelable: true }));
    const firstRemaining = game.tntFuses.remainingMsAt(window.__waterTnt.x, window.__waterTnt.y, window.__waterTnt.z);
    const torchBefore = game.inventoryScreen.inventory.getSelected()?.count ?? 0;
    window.__askaPump(0.25, 12, true);
    if (lockDescriptor) Object.defineProperty(game.player, 'isLocked', lockDescriptor);
    else delete game.player.isLocked;
    game.__waterImpactEvents = events;
    game.__waterFuseProbe = {
      firstRemaining, torchBefore,
      torchAfter: game.inventoryScreen.inventory.hotbar[0]?.count ?? 0,
      fusesAfter: game.tntFuses.size,
      tntAfter: game.world.getBlockWorld(window.__waterTnt.x, window.__waterTnt.y, window.__waterTnt.z) & 0x7fff,
    };
  }, waterSetup.tnt);
  const waterImpactProof = await page.evaluate(() => {
    const game = window.__game;
    const p = window.__waterTnt;
    const after = [];
    for (let x = 14; x <= 22; x++) for (let z = 68; z <= 80; z++) {
      const col = game.getWaterColumn(x + 0.5, z + 0.5);
      if (col) after.push({ x, z, top: col.top, depth: col.depth });
    }
    const changed = game.__waterFuseProbe;
    return {
      fuse: changed,
      impactEvents: game.__waterImpactEvents,
      waterColumnsAfter: after,
      waterCountAfter: after.length,
      bedrock: game.world.getBlockWorld(p.x, 0, p.z) & 0x7fff,
      dropsSpawned: game.drops.spawned,
      blastQueue: game.blastQueue.length,
    };
  });
  assert.equal(waterImpactProof.fuse.firstRemaining, 3000);
  assert.equal(waterImpactProof.fuse.torchBefore, 1);
  assert.equal(waterImpactProof.fuse.torchAfter, 1, 'Torch must not be consumed by right-click ignition');
  assert.equal(waterImpactProof.fuse.fusesAfter, 0, 'fuse should expire exactly once');
  assert.equal(waterImpactProof.fuse.tntAfter, 0, 'detonated TNT should be removed');
  assert.ok(waterImpactProof.impactEvents.some((e) => e.source === 'dynamite'), 'real fuse callback must emit a water impact');
  assert.equal(waterImpactProof.bedrock, 99);
  assert.equal(waterImpactProof.dropsSpawned, 0, 'water blast must not create block drops');
  assert.deepEqual(waterImpactProof.waterColumnsAfter, waterSetup.waterColumns, 'existing water surface columns/depths must remain unchanged');
  const snowSurfaceProbe = await page.evaluate(async () => {
    const game = window.__game, terrain = game.terrain;
    const { CLIMATE, biomeAt, mountainPotentialAt, valueNoise2D } = await import('/src/world/biomes.ts');
    const { BlockId, getBlockDef } = await import('/src/world/BlockRegistry.ts');
    const seed = game.world.getSeed(), x = 26, z = 84;
    const y = terrain.groundHeightAt(x, z), blockId = terrain.baseBlockAt(x, y, z);

    // Re-evaluate mountainPotentialAt from its documented warp/noise formula,
    // independent of biomeAt's returned sample, so the report never stores a
    // hand-entered mountainWeight.
    const frequency = CLIMATE.warpFreq * 0.72;
    const warpX = (valueNoise2D(x * frequency + 90.2, z * frequency + 31.4, seed + 305) * 2 - 1) * 45;
    const warpZ = (valueNoise2D(x * frequency - 44.8, z * frequency + 72.6, seed + 401) * 2 - 1) * 45;
    const rawField = valueNoise2D((x + warpX) * 0.0030, (z + warpZ) * 0.0030, seed + 503);
    const t = Math.max(0, Math.min(1, (rawField - 0.43) / (0.69 - 0.43)));
    const formulaWeight = t * t * (3 - 2 * t);
    const directWeight = mountainPotentialAt(x, z, seed);
    const biomeWeight = biomeAt(x, z, seed).mountain;

    const counts = {};
    for (let sx = 20; sx <= 32; sx++) for (let sz = 78; sz <= 90; sz++) {
      const surfaceY = terrain.groundHeightAt(sx, sz);
      const surfaceId = terrain.baseBlockAt(sx, surfaceY, sz);
      const name = getBlockDef(surfaceId).name;
      counts[name] = (counts[name] ?? 0) + 1;
    }
    return {
      seed,
      classification: blockId === BlockId.Snow ? 'natural generated mountain snow' : `unexpected surface ${getBlockDef(blockId).name}`,
      sample: { x, y, z, blockId, block: getBlockDef(blockId).name, mountainWeight: biomeWeight },
      independentMountainCheck: { rawField, formulaWeight, directFunctionWeight: directWeight, biomeSampleWeight: biomeWeight, absoluteDeltas: { formulaVsDirect: Math.abs(formulaWeight - directWeight), formulaVsBiome: Math.abs(formulaWeight - biomeWeight) } },
      surfaceProbe: { xRange: [20, 32], zRange: [78, 90], columns: 169, counts },
      waterFixtureStampedPlatform: false,
    };
  });
  assert.equal(snowSurfaceProbe.seed, 1);
  assert.equal(snowSurfaceProbe.sample.blockId, 75, 'the white foreground directly below the camera is generated Snow ID 75');
  assert.ok(snowSurfaceProbe.independentMountainCheck.absoluteDeltas.formulaVsDirect < 1e-12);
  assert.ok(snowSurfaceProbe.independentMountainCheck.absoluteDeltas.formulaVsBiome < 1e-12);
  assert.equal(snowSurfaceProbe.surfaceProbe.counts.Snow, 120);
  assert.equal(snowSurfaceProbe.surfaceProbe.counts.Stone, 49);
  await pump(5, 0.04);
  await capture('09-tnt-water-surface-blast.png', 'Real TNT fuse at seed-1 shoreline: splash/ripple/foam with intact water and Bedrock', {
    actualGamePath: 'Game.placeBlock → canvas right-click with Torch → 3.0 s TntFuseManager through Game tick → detonateTnt',
    waterColumnsBeforeAfter: waterSetup.waterCount,
    whiteForegroundSurface: {
      ...snowSurfaceProbe,
      note: 'The white foreground directly below the camera is generated mountain snow, not a water-blast test deck. The earlier decorative showcase deck remains separately visible toward the lower-right; this water-blast fixture stamps no platform.',
    },
    waterImpacts: waterImpactProof.impactEvents,
    waterColumnsUnchanged: true, bedrockId: waterImpactProof.bedrock, destroyedBlockDrops: 0,
    torchRetained: waterImpactProof.fuse.torchAfter === 1,
  });

  // Air blast: a QA grass/dirt platform creates readable volume; TNT is placed,
  // ignited through the same right-click input route, and detonated by Game tick.
  const airPlatform = await page.evaluate(() => {
    const game = window.__game, world = game.world, cx = 12, cz = 42;
    let maxGround = -1;
    for (let x = cx - 7; x <= cx + 7; x++) for (let z = cz - 7; z <= cz + 7; z++) {
      if (game.terrain.waterLevelAt(x, z) >= 0) throw new Error(`air blast fixture unexpectedly overlaps water at ${x},${z}`);
      maxGround = Math.max(maxGround, Math.floor(game.terrain.groundHeightAt(x, z)));
    }
    const topY = maxGround;
    const edits = [];
    for (let x = cx - 7; x <= cx + 7; x++) for (let z = cz - 7; z <= cz + 7; z++) {
      const ground = Math.floor(game.terrain.groundHeightAt(x, z));
      for (let y = ground + 1; y < topY - 3; y++) edits.push([x, y, z, 2]);
      for (let y = topY - 3; y < topY; y++) edits.push([x, y, z, 2]);
      edits.push([x, topY, z, 1]);
      for (let y = topY + 1; y <= topY + 5; y++) edits.push([x, y, z, 0]);
    }
    const treeIds = new Set([5, 6, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24,
      56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73,
      87, 88, 90, 91, 92, 93]);
    let clearedTreeVoxels = 0;
    for (let x = cx - 14; x <= cx + 14; x++) for (let z = cz - 14; z <= cz + 14; z++) {
      for (let y = Math.max(1, topY - 24); y < Math.min(128, topY + 45); y++) {
        if (!treeIds.has(world.getBlockWorld(x, y, z) & 0x7fff)) continue;
        edits.push([x, y, z, 0]);
        clearedTreeVoxels++;
      }
    }
    const columns = new Set();
    for (const [x, y, z, id] of edits) {
      world.editLog.set(`${x},${y},${z}`, id);
      const chunk = world.getChunk(Math.floor(x / 32), Math.floor(y / 32), Math.floor(z / 32));
      if (chunk) chunk.setBlock(x - chunk.originX, y - chunk.originY, z - chunk.originZ, id);
      columns.add(`${Math.floor(x / 32)},${Math.floor(z / 32)}`);
    }
    for (const key of columns) {
      const [qx, qz] = key.split(',').map(Number);
      world.requestRemesh(qx, qz);
    }
    return { centerX: cx, centerZ: cz, topY, floorY: topY, cells: edits.length,
      clearedTreeVoxels, clearedCameraCorridor: true, columns: [...columns] };
  });
  await waitForEditDrain();
  const airTnt = await page.evaluate((p) => {
    const game = window.__game, inv = game.inventoryScreen.inventory;
    inv.hotbar.fill(null); inv.main.fill(null); inv.hotbar[0] = { id: 98, count: 1, durability: 0 }; inv.setSelected(0);
    const x = p.centerX, y = p.topY + 1, z = p.centerZ;
    game.currentHit = { x, y: p.topY, z, nx: 0, ny: 1, nz: 0, distance: 1 };
    game.placeBlock();
    if ((game.world.getBlockWorld(x, y, z) & 0x7fff) !== 98) throw new Error('air-blast TNT did not place through Game.placeBlock');
    window.__airTnt = { x, y, z };
    return window.__airTnt;
  }, airPlatform);
  await setCamera({ x: airPlatform.centerX + 8, y: airPlatform.topY + 9, z: airPlatform.centerZ + 11,
    tx: airPlatform.centerX, ty: airPlatform.topY - 1, tz: airPlatform.centerZ });
  const airProof = await page.evaluate(() => {
    const game = window.__game, p = window.__airTnt, inv = game.inventoryScreen.inventory;
    inv.hotbar.fill(null); inv.hotbar[0] = { id: 32, count: 1, durability: 0 }; inv.setSelected(0); game.inventoryScreen.renderAll();
    const lockDescriptor = Object.getOwnPropertyDescriptor(game.player, 'isLocked');
    Object.defineProperty(game.player, 'isLocked', { configurable: true, value: true });
    game.currentHit = { ...p, nx: 0, ny: 1, nz: 0, distance: 1 };
    game.renderer.domElement.dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true, cancelable: true }));
    const fuseMs = game.tntFuses.remainingMsAt(p.x, p.y, p.z);
    const spawnedBefore = game.drops.spawned;
    window.__askaPump(0.25, 12, true);
    if (lockDescriptor) Object.defineProperty(game.player, 'isLocked', lockDescriptor);
    else delete game.player.isLocked;
    return {
      fuseMs, torchAfter: inv.hotbar[0]?.count ?? 0,
      blockAfter: game.world.getBlockWorld(p.x, p.y, p.z) & 0x7fff,
      bedrock: game.world.getBlockWorld(p.x, 0, p.z) & 0x7fff,
      dropsBefore: spawnedBefore, dropsAfter: game.drops.spawned,
      cells: game.blastQueue.length ? game.blastQueue[0].cells.length : 0,
      fusesAfter: game.tntFuses.size,
    };
  });
  assert.equal(airProof.fuseMs, 3000);
  assert.equal(airProof.torchAfter, 1);
  assert.equal(airProof.blockAfter, 0);
  assert.equal(airProof.bedrock, 99);
  assert.equal(airProof.dropsAfter, airProof.dropsBefore, 'air blast must not create item drops');
  assert.equal(airProof.fusesAfter, 0);
  await waitForEditDrain();
  const craterMetrics = await page.evaluate((p) => {
    const game = window.__game, cx = p.centerX, cz = p.centerZ;
    let airVoxels = 0, retainedGrass = 0, retainedDirt = 0;
    for (let x = cx - 5; x <= cx + 5; x++) for (let z = cz - 5; z <= cz + 5; z++) {
      for (let y = p.topY - 5; y <= p.topY; y++) {
        const id = game.world.getBlockWorld(x, y, z) & 0x7fff;
        if (id === 0) airVoxels++;
        if (id === 1) retainedGrass++;
        if (id === 2) retainedDirt++;
      }
    }
    return { airVoxels, retainedGrass, retainedDirt, bedrock: game.world.getBlockWorld(cx, 0, cz) & 0x7fff, dropsSpawned: game.drops.spawned };
  }, airPlatform);
  assert.ok(craterMetrics.airVoxels > 50, 'spherical blast should create a visible crater/funnel in the grass/dirt fixture');
  await pump(4, 0.03);
  await capture('10-tnt-air-crater-no-drops.png', 'Real TNT air blast: crater/funnel, protected Bedrock, zero destroyed-block drops', {
    actualGamePath: 'Game.placeBlock → canvas right-click with Torch → 3.0 s TntFuseManager through Game tick → detonateTnt',
    center: airTnt, destroyedVoxelsObserved: craterMetrics.airVoxels,
    retainedGrass: craterMetrics.retainedGrass, retainedDirt: craterMetrics.retainedDirt,
    bedrockId: craterMetrics.bedrock, dropsSpawned: craterMetrics.dropsSpawned,
    clearedTreeVoxels: airPlatform.clearedTreeVoxels,
    cameraCorridorNote: 'Natural tree voxels cleared only around this temporary unsaved QA fixture; game source/generator unchanged.',
  });

  // Force the live Game's audio context constructor to reject, then verify the
  // same runtime detonation callback remains safe. Close any context lazily
  // created by the two visual captures so each stress detonation exercises the
  // denial path rather than reusing an already-open context.
  const audioHarness = await page.evaluate(async () => {
    const game = window.__game;
    const descriptor = Object.getOwnPropertyDescriptor(window, 'AudioContext');
    window.__qaOriginalAudioDescriptor = descriptor;
    window.__qaDeniedAudioAttempts = 0;
    class DeniedAudioContext {
      constructor() {
        window.__qaDeniedAudioAttempts++;
        throw new Error('autoplay denied by QA harness');
      }
    }
    Object.defineProperty(window, 'AudioContext', { configurable: true, writable: true, value: DeniedAudioContext });
    const prior = game.blastEffects.audioContext;
    if (prior && prior.state !== 'closed') await prior.close().catch(() => {});
    game.blastEffects.audioContext = null;
    return { overridden: true, previousDescriptorPresent: !!descriptor, priorContextClosed: !!prior };
  });

  // Actual runtime fuse→Game.detonateTnt stress, not only repeated standalone
  // effect-spawn calls: 100 separate 3.0 s fuses in one live Game instance.
  const stress = await page.evaluate(() => {
    const game = window.__game, fuseManager = game.tntFuses;
    const x = 22_000, y = 100, z = 22_000;
    const key = `${x},${y},${z}`;
    const prior = game.world.editLog.get(key);
    const before = {
      geometries: game.renderer.info.memory.geometries,
      textures: game.renderer.info.memory.textures,
      programs: game.renderer.info.programs?.length ?? 0,
      drops: game.drops.spawned,
      tntFuses: fuseManager.size,
      blastQueue: game.blastQueue.length,
    };
    let detonations = 0;
    const originalDenyCount = window.__qaDeniedAudioAttempts ?? 0;
    for (let i = 0; i < 100; i++) {
      game.world.editLog.set(key, 98);
      if (!fuseManager.ignite(x, y, z, 32)) throw new Error(`TNT fuse ${i + 1} did not arm`);
      for (let step = 0; step < 12; step++) {
        fuseManager.tick(250,
          (bx, by, bz) => (game.world.getBlockWorld(bx, by, bz) & 0x7fff) === 98,
          (bx, by, bz) => { detonations++; game.detonateTnt(bx, by, bz); });
      }
      game.processBlastBatch();
      for (let step = 0; step < 12; step++) {
        game.blastEffects.update(0.1);
        game.impacts.update(0.1);
      }
      if (game.blastEffects.liveCount > game.blastEffects.capacity || game.impacts.liveParticleCount > game.impacts.particleCapacity) {
        throw new Error(`pool exceeded bounds after detonation ${i + 1}`);
      }
    }
    game.world.editLog.delete(key);
    if (prior !== undefined) game.world.editLog.set(key, prior);
    game.editBucket = null; game.editBucketSize = -1;
    game.blastQueue.length = 0;
    game.tntFuses.clear();
    const after = {
      geometries: game.renderer.info.memory.geometries,
      textures: game.renderer.info.memory.textures,
      programs: game.renderer.info.programs?.length ?? 0,
      drops: game.drops.spawned,
      tntFuses: fuseManager.size,
      blastQueue: game.blastQueue.length,
      blastLive: game.blastEffects.liveCount,
      waterLive: game.impacts.liveParticleCount,
      audioAttempts: window.__qaDeniedAudioAttempts ?? 0,
    };
    return { detonations, before, after, audioAttemptsDuringStress: after.audioAttempts - originalDenyCount };
  });
  assert.equal(stress.detonations, 100);
  assert.ok(stress.audioAttemptsDuringStress >= 100, 'blocked AudioContext should be exercised safely during actual detonation cycles');
  assert.equal(stress.after.geometries, stress.before.geometries);
  assert.equal(stress.after.textures, stress.before.textures);
  assert.equal(stress.after.programs, stress.before.programs);
  assert.equal(stress.after.drops, stress.before.drops);
  assert.equal(stress.after.tntFuses, 0);
  assert.equal(stress.after.blastQueue, 0);
  assert.equal(stress.after.blastLive, 0);
  assert.equal(stress.after.waterLive, 0);

  const audio = await page.evaluate(() => {
    const attempts = window.__qaDeniedAudioAttempts ?? 0;
    const descriptor = window.__qaOriginalAudioDescriptor;
    if (descriptor) Object.defineProperty(window, 'AudioContext', descriptor);
    else Reflect.deleteProperty(window, 'AudioContext');
    delete window.__qaOriginalAudioDescriptor;
    delete window.__qaDeniedAudioAttempts;
    return { deniedAudioAttempts: attempts, restoration: 'original AudioContext property restored', noGameplayException: true };
  });
  assert.ok(errors.length === 0, `browser errors: ${errors.join('\n')}`);

  const rateCensus = await page.evaluate(async () => {
    const { legacyBiomeSideDrops, phase546SupplementalDrops } = await import('/src/game/biomeResourceDrops.ts');
    const { BlockId } = await import('/src/world/BlockRegistry.ts');
    const { MaterialItemId } = await import('/src/game/items.ts');
    const legacySpecs = [
      ['resin', BlockId.LogSpruce, MaterialItemId.Resin, 0.30],
      ['needles', BlockId.LogSpruce, MaterialItemId.PineNeedle, 0.80],
      ['cones', BlockId.LogCedar, MaterialItemId.Cone, 0.40],
      ['baobab fruit', BlockId.LogBaobab, MaterialItemId.BaobabFruit, 0.35],
      ['dates', BlockId.LogPalm, MaterialItemId.Date, 0.50],
      ['palm fiber', BlockId.LogPalm, MaterialItemId.PalmFiber, 0.60],
      ['cactus flesh', BlockId.Cactus, MaterialItemId.CactusFlesh, 0.40],
      ['hay', BlockId.DryGrass, MaterialItemId.Hay, 0.50],
    ];
    const newSpecs = [
      ['SakuraPetal', BlockId.LeavesSakura, 0.35], ['PrismPollen', BlockId.RainbowBloom, 0.35],
      ['BlueberryBush', BlockId.BlueberryBush, 0.65], ['MintPatch', BlockId.MintPatch, 0.70],
      ['AloeVera', BlockId.AloeVera, 0.70], ['SaffronFlower', BlockId.SaffronFlower, 0.45],
    ];
    const n=2048, out=[];
    for (const [name, block, item, target] of legacySpecs) {
      let hits=0;
      for(let i=0;i<n;i++) if(legacyBiomeSideDrops(block,i*17-12000,i%31,i*43-7000,1).some(d=>d.id===item)) hits++;
      out.push({name,blockId:block,itemId:item,target,measured:hits/n,hits,samples:n});
    }
    for (const [name,block,target] of newSpecs) {
      let hits=0;
      for(let i=0;i<n;i++) if(phase546SupplementalDrops(block,i*17-4300,i%13,i*29-9100,1).length) hits++;
      out.push({name,blockId:block,target,measured:hits/n,hits,samples:n});
    }
    return out;
  });
  const genericLogRecipes = await page.evaluate(async () => {
    const { RECIPES } = await import('/src/game/Crafting.ts');
    return RECIPES.filter((r) => r.key.startsWith('planks_from_')).map((r) => ({ key: r.key, inputId: r.shapeless?.[0]?.id, outputId: r.out.id, outputCount: r.out.count }));
  });
  assert.equal(genericLogRecipes.length, 16);
  assert.ok(rateCensus.every((r) => Math.abs(r.measured - r.target) < 0.025));

  const report = {
    phase: '5.4.6',
    captureDateLocal: '2026-12-07',
    hostStartedAtUTC: hostStartedAt,
    hostClockNote: 'Arena user-local capture date is 2026-12-07; sandbox UTC file timestamps are recorded separately and may differ.',
    version: packageVersion,
    sourceCommit: `${sourceCommit} (working tree dirty; captures use current uncommitted source)`,
    runtime: { url: `${base}?autostart=1&seed=1&tier=low&radius=1&flora=0&light=low&ssgi=off&ssao=off&precip=0&fps=0&drain=1&backdrop=0`, viewport: '1440×900 @ DPR 1', backend: 'Headless Chromium + SwiftShader', initialReady: ready },
    counts: {
      addedItemIds337to346: 10, bronzeArmorPieces350to353: 4, blockIds98to114: 17,
      atlas: { baselineTiles: 102, appendedTiles: 34, coreTiles102to108: 7, expansionTiles109to135: 27, totalTiles: 136 },
      recipes: { baselineCrafts: 34, baselineSmelts: 6, appendedCrafts: 24, appendedSmelts: 0, registeredCrafts: 58, registeredSmelts: 6, groupedRecipeBookEntries: 49 },
      bronzeIngotSource: { recipeKey: 'bronze_ingot_alloy', station: 'workbench', input: [{ id: 310, count: 3 }, { id: 311, count: 1 }], output: { id: 312, count: 4 }, shape: 'shapeless' },
    },
    recipeBookEvidence: { visibleRowsHand: recipeBookRows, hand2x2: handFill, workbench3x3: workbenchFill,
      bronzeAlloy: { entryKey: 'craft:workbench:312', station: 'workbench', details: bronzeAlloyDetails, ...bronzeAlloyFill },
      furnace: furnaceFill, furnaceUpdaterRestoredAfterStaticCapture: furnaceUpdaterRestored },
    stageF: { legacyRateCensus: rateCensus.slice(0, 8), newSupplementalRateCensus: rateCensus.slice(8), genericPlanksRecipes: genericLogRecipes },
    stageG: {
      waterBlast: { placement: waterSetup, proof: waterImpactProof },
      airBlast: { platform: airPlatform, tnt: airTnt, fuseAndDrops: airProof, crater: craterMetrics },
      runtimeDetonationStress: stress,
      audioHarness,
      blockedAudio: audio,
      audioAudibility: 'No audible sign-off claimed: sandbox capture is headless/SwiftShader. AudioContext-denial path was exercised safely without page errors.',
    },
    screenshots,
    browserErrors: errors,
    visualReview: 'Pending separate manual pixel review of every saved frame; add conclusions before claiming visual evidence accepted.',
    targetGpu: 'Not run; user-owned GTX 1050 and RX 9070 XT gates remain open.',
  };
  writeFileSync(path.join(outDir, 'capture-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log('[PHASE 5.4.6 EVIDENCE] PASS', JSON.stringify({ screenshots: screenshots.length, legacyRates: rateCensus.slice(0, 8), forageRates: rateCensus.slice(8), genericLogRecipes: genericLogRecipes.length, detonations: stress.detonations, audioDenied: audio.deniedAudioAttempts, errors }));
} catch (error) {
  console.error('[PHASE 5.4.6 EVIDENCE] FAIL', error?.stack ?? String(error));
  process.exitCode = 1;
} finally {
  await terminate();
}
