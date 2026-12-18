import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { mkdirSync } from 'node:fs';

const outDir = 'docs/qa/phase-5-2';
mkdirSync(outDir, { recursive: true });
const server = net.createServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
await new Promise((resolve) => server.close(resolve));
const vite = spawn(process.execPath, [path.join(process.cwd(), 'node_modules/vite/bin/vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { stdio: 'ignore', detached: true });
let browser;
try {
  const started = Date.now();
  while (Date.now() - started < 60000) {
    try { if ((await fetch(`http://127.0.0.1:${port}/`)).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  browser = await chromium.launch({ headless: true, args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(300000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  await page.goto(`http://127.0.0.1:${port}/?autostart=1&drain&seed=1337&radius=2&fps=0`, { waitUntil: 'load', timeout: 300000 });
  await page.waitForFunction(() => typeof window.__askaGameRef === 'function' && window.__askaGameRef() && typeof window.__askaPump === 'function', undefined, { timeout: 300000 });
  const qaStarted = Date.now();
  const mark = (label) => console.log(`[qa +${((Date.now() - qaStarted) / 1000).toFixed(1)}s] ${label}`);
  await page.evaluate(() => {
    window.__askaPump(1 / 60, 12, false);
    window.__askaPump(1 / 60, 1, true);
    document.getElementById('lock-overlay')?.classList.add('hidden');
  });
  const capture = async (name) => {
    if (process.env.SKIP_CAPTURE === '1') { mark(`capture skipped: ${name}`); return; }
    await page.evaluate(() => { document.getElementById('lock-overlay')?.classList.add('hidden'); });
    await page.screenshot({ path: `${outDir}/${name}` });
    console.log('saved', `${outDir}/${name}`);
    mark(`captured ${name}`);
  };
  const clearInventory = () => page.evaluate(() => {
    const g = window.__askaGameRef(), inv = g.inventoryScreen.inventory;
    inv.hotbar.fill(null); inv.main.fill(null); inv.craft.fill(null); inv.armor.fill(null); inv.setSelected(0);
    g.inventoryScreen.held = null; g.inventoryScreen.renderAll();
  });
  const clickUI = (selector, shiftKey = false) => page.evaluate(({ selector, shiftKey }) => {
    const target = document.querySelector(selector);
    if (!target) throw new Error(`UI slot missing: ${selector}`);
    const init = { bubbles: true, cancelable: true, button: 0, shiftKey };
    target.dispatchEvent(new MouseEvent('mousedown', init));
    target.dispatchEvent(new MouseEvent('mouseup', init));
  }, { selector, shiftKey });

  // Hand 2x2: preview is a real result stack, then closing returns the log exactly once.
  await clearInventory();
  await page.evaluate(() => {
    const g = window.__askaGameRef(), inv = g.inventoryScreen.inventory, ui = g.inventoryScreen;
    inv.craft[0] = { id: 5, count: 1, durability: 0 };
    ui.open(); ui.refreshRecipe(); ui.renderAll();
    if (document.getElementById('inventory-screen')?.dataset.mode !== 'hand') throw new Error('inventory did not open in hand mode');
    const grid = document.getElementById('inv-craft');
    if (grid?.dataset.gridSize !== '2x2' || grid?.querySelectorAll('[data-slot-area="craft"]:not(.hidden)').length !== 4) throw new Error('hand grid is not 2x2');
    const result = document.querySelector('#inv-result [data-slot-area="result"]');
    if (result?.dataset.resultItemId !== '7' || result?.dataset.resultCount !== '4') throw new Error(`2x2 preview mismatch ${result?.dataset.resultItemId}/${result?.dataset.resultCount}`);
  });
  await capture('12-crafting-2x2-inventory.png');
  const handReturn = await page.evaluate(() => {
    const ui = window.__askaGameRef().inventoryScreen, inv = ui.inventory;
    ui.close();
    return { logs: inv.countOwned(5), craft: inv.craft.filter(Boolean).length };
  });
  assert.deepEqual(handReturn, { logs: 1, craft: 0 }, `hand crafting grid close return ${JSON.stringify(handReturn)}`);

  // Place a Workbench through the existing selected-block placement path.
  const placed = await page.evaluate(() => {
    const g = window.__askaGameRef(), inv = g.inventoryScreen.inventory, ui = g.inventoryScreen;
    const cx = Math.floor(g.camera.position.x), cz = Math.floor(g.camera.position.z);
    const x = cx + 2, z = cz - 3, y = Math.floor(g.terrain.groundHeightAt(x, z)) + 1;
    // Compact cobble pad and cleared air pocket make the placed block legible in evidence.
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      g.world.setBlockWorld(x + dx, y - 1, z + dz, 8);
      for (let dy = 0; dy <= 2; dy++) g.world.setBlockWorld(x + dx, y + dy, z + dz, 0);
    }
    inv.hotbar.fill(null); inv.main.fill(null); inv.craft.fill(null); inv.setSelected(0);
    inv.hotbar[0] = { id: 54, count: 1, durability: 0 };
    g.currentHit = { x, y: y - 1, z, nx: 0, ny: 1, nz: 0, distance: 1 };
    g.placeBlock();
    const actual = g.world.getBlockWorld(x, y, z) & 0x7fff;
    const remaining = inv.countOwned(54);
    g.__qaWorkbench = { x, y, z };
    return { x, y, z, actual, remaining };
  });
  assert.equal(placed.actual, 54, 'placeBlock places Workbench');
  assert.equal(placed.remaining, 0, 'Workbench item consumed exactly once');

  // Compose world screenshot with the placed block clearly in frame.
  await page.evaluate(({ x, y, z }) => {
    const g = window.__askaGameRef();
    if (g.flora) g.flora.group.visible = false;
    window.__askaSetCam?.(x + 0.5, y + 1.7, z + 3.2, 0, -0.31);
    window.__askaPump(1 / 60, 8, false);
    window.__askaPump(1 / 60, 1, true);
  }, placed);
  await capture('14-placed-workbench-world.png');
  await page.evaluate(() => { const g = window.__askaGameRef(); if (g.flora) g.flora.group.visible = true; });

  // The actual station resolver opens the 3x3 UI for the nearest targeted Workbench.
  const openedWorkbench = await page.evaluate(() => {
    const g = window.__askaGameRef(), ui = g.inventoryScreen, p = g.__qaWorkbench;
    g.currentHit = { x: p.x, y: p.y, z: p.z, nx: 0, ny: 1, nz: 0, distance: 2 };
    const handled = g.interactStation();
    const grid = document.getElementById('inv-craft');
    return { handled, mode: document.getElementById('inventory-screen')?.dataset.mode, size: grid?.dataset.gridSize, slots: grid?.querySelectorAll('[data-slot-area="craft"]:not(.hidden)').length };
  });
  assert.deepEqual(openedWorkbench, { handled: true, mode: 'workbench', size: '3x3', slots: 9 });

  // Wood pickaxe preview equals the actual committed output; ingredients decrement by one.
  await page.evaluate(() => {
    const g = window.__askaGameRef(), inv = g.inventoryScreen.inventory, ui = g.inventoryScreen;
    inv.craft.fill(null);
    [0, 1, 2].forEach((i) => { inv.craft[i] = { id: 7, count: 2, durability: 0 }; });
    inv.craft[4] = { id: 281, count: 2, durability: 0 };
    inv.craft[7] = { id: 281, count: 2, durability: 0 };
    ui.refreshRecipe(); ui.renderAll();
    const preview = document.querySelector('#inv-result [data-slot-area="result"]');
    if (preview?.dataset.resultItemId !== '256' || preview?.dataset.resultCount !== '1') throw new Error(`pickaxe preview wrong: ${preview?.dataset.resultItemId}/${preview?.dataset.resultCount}`);
  });
  await capture('13-workbench-3x3-pickaxe-preview.png');
  await clickUI('#inv-result [data-slot-area="result"]');
  const crafted = await page.evaluate(() => {
    const g = window.__askaGameRef(), inv = g.inventoryScreen.inventory;
    return { pickaxes: inv.countOwned(256), planksLeft: [0, 1, 2].map((i) => inv.craft[i]?.count ?? 0), sticksLeft: [4, 7].map((i) => inv.craft[i]?.count ?? 0), preview: document.querySelector('#inv-result [data-slot-area="result"]')?.dataset.resultItemId ?? null };
  });
  assert.deepEqual(crafted, { pickaxes: 1, planksLeft: [1, 1, 1], sticksLeft: [1, 1], preview: '256' }, `craft consumes exactly one of each; preview stays valid ${JSON.stringify(crafted)}`);

  // Close/reopen returns crafting items exactly once, including overflow accounting.
  const returnCheck = await page.evaluate(() => {
    const g = window.__askaGameRef(), ui = g.inventoryScreen, inv = ui.inventory;
    inv.craft.fill(null); inv.craft[0] = { id: 5, count: 3, durability: 0 };
    const before = inv.countOwned(5) + inv.craft.reduce((n, s) => n + (s?.id === 5 ? s.count : 0), 0);
    ui.close();
    const after = inv.countOwned(5) + inv.craft.reduce((n, s) => n + (s?.id === 5 ? s.count : 0), 0);
    return { before, after, craftEmpty: inv.craft.every((s) => !s) };
  });
  assert.deepEqual(returnCheck, { before: 3, after: 3, craftEmpty: true });
  await clearInventory();
  await page.evaluate(() => {
    const ui = window.__askaGameRef().inventoryScreen;
    ui.inventory.craft[0] = { id: 5, count: 3, durability: 0 };
    ui.open(); ui.refreshRecipe(); ui.renderAll();
  });
  await clickUI('#inv-result [data-slot-area="result"]', true);
  const shiftCraft = await page.evaluate(() => {
    const ui = window.__askaGameRef().inventoryScreen, inv = ui.inventory;
    return { planks: inv.countOwned(7), logsLeftInGrid: inv.craft[0]?.count ?? 0, preview: document.querySelector('#inv-result [data-slot-area="result"]')?.dataset.resultItemId ?? null };
  });
  assert.deepEqual(shiftCraft, { planks: 12, logsLeftInGrid: 0, preview: null }, `shift-craft max batches ${JSON.stringify(shiftCraft)}`);
  await page.evaluate(() => window.__askaGameRef().inventoryScreen.close());

  // Place and target a Furnace at a nearby coordinate through normal placement.
  const furnacePos = await page.evaluate(() => {
    const g = window.__askaGameRef(), inv = g.inventoryScreen.inventory;
    const p = g.__qaWorkbench, x = p.x + 2, y = p.y, z = p.z;
    g.world.setBlockWorld(x, y - 1, z, 8); g.world.setBlockWorld(x, y, z, 0);
    inv.hotbar.fill(null); inv.hotbar[0] = { id: 55, count: 1, durability: 0 }; inv.setSelected(0);
    g.currentHit = { x, y: y - 1, z, nx: 0, ny: 1, nz: 0, distance: 1 };
    g.placeBlock();
    const actual = g.world.getBlockWorld(x, y, z) & 0x7fff;
    g.__qaFurnace = { x, y, z };
    g.currentHit = { x, y, z, nx: 0, ny: 1, nz: 0, distance: 2 };
    const opened = g.interactStation();
    return { x, y, z, actual, opened, mode: document.getElementById('inventory-screen')?.dataset.mode };
  });
  assert.equal(furnacePos.actual, 55, 'placeBlock places Furnace');
  assert.equal(furnacePos.opened, true, 'right-click target opens Furnace');
  assert.equal(furnacePos.mode, 'furnace');

  // Load ore + coal through visible UI slots, and verify valid fuel consumption + live progress.
  await page.evaluate(() => {
    const g = window.__askaGameRef(), inv = g.inventoryScreen.inventory, ui = g.inventoryScreen;
    inv.main.fill(null); inv.main[0] = { id: 31, count: 1, durability: 0 }; inv.main[1] = { id: 280, count: 1, durability: 0 };
    ui.renderAll();
  });
  await clickUI('#inventory-screen .inv-grid-main [data-slot-area="main"][data-slot-index="0"]');
  await clickUI('#furnace-input [data-slot-area="furnaceInput"]');
  await clickUI('#inventory-screen .inv-grid-main [data-slot-area="main"][data-slot-index="1"]');
  await clickUI('#furnace-fuel [data-slot-area="furnaceFuel"]');
  const startFurnace = await page.evaluate(() => {
    const g = window.__askaGameRef(), state = g.furnaces.get(g.__qaFurnace.x, g.__qaFurnace.y, g.__qaFurnace.z);
    g.furnaces.update(2);
    g.inventoryScreen.renderAll();
    return { input: state.input?.id, inputCount: state.input?.count, fuel: state.fuel?.id ?? null, progress: state.progress, burnTime: state.burnTime, width: document.getElementById('furnace-progress-fill')?.style.width };
  });
  assert.deepEqual({ input: startFurnace.input, inputCount: startFurnace.inputCount, fuel: startFurnace.fuel }, { input: 31, inputCount: 1, fuel: null }, 'one coal ignites and is consumed only for valid ore');
  assert.ok(startFurnace.progress > 0 && startFurnace.progress < 1 && startFurnace.burnTime > 0 && startFurnace.width !== '0%', `live furnace progress ${JSON.stringify(startFurnace)}`);
  await capture('15-furnace-smelting-progress.png');

  // Reopening the station preserves its machine state; finish the 5 s smelt and collect output.
  const reopenState = await page.evaluate(() => {
    const g = window.__askaGameRef(), p = g.__qaFurnace, ui = g.inventoryScreen;
    const before = g.furnaces.get(p.x, p.y, p.z).progress;
    ui.close(); g.currentHit = { x: p.x, y: p.y, z: p.z, nx: 0, ny: 1, nz: 0, distance: 2 }; g.interactStation();
    const state = g.furnaces.get(p.x, p.y, p.z);
    return { before, after: state.progress, input: state.input?.id };
  });
  assert.equal(reopenState.input, 31);
  assert.ok(Math.abs(reopenState.after - reopenState.before) < 1e-9, `reopening must preserve machine progress: ${JSON.stringify(reopenState)}`);
  const chunkUnload = await page.evaluate(() => {
    const g = window.__askaGameRef(), p = g.__qaFurnace;
    const before = g.furnaces.get(p.x, p.y, p.z);
    const progress = before.progress, inputId = before.input?.id;
    g.world.removeColumn(Math.floor(p.x / 16), Math.floor(p.z / 16));
    const after = g.furnaces.get(p.x, p.y, p.z);
    return { progressBefore: progress, progressAfter: after.progress, inputBefore: inputId, inputAfter: after.input?.id, blockAfterUnload: g.world.getBlockWorld(p.x, p.y, p.z) & 0x7fff };
  });
  assert.deepEqual(chunkUnload, { progressBefore: reopenState.after, progressAfter: reopenState.after, inputBefore: 31, inputAfter: 31, blockAfterUnload: 55 }, `chunk eviction preserves sparse furnace entity ${JSON.stringify(chunkUnload)}`);
  await page.evaluate(() => { const g = window.__askaGameRef(); g.furnaces.update(3); g.inventoryScreen.renderAll(); });
  const finished = await page.evaluate(() => {
    const g = window.__askaGameRef(), p = g.__qaFurnace, state = g.furnaces.get(p.x, p.y, p.z);
    return { input: state.input, output: state.output, progress: state.progress, status: document.getElementById('furnace-status')?.textContent };
  });
  assert.deepEqual(finished.output, { id: 282, count: 1, durability: 0 }, `iron output ${JSON.stringify(finished)}`);
  assert.equal(finished.input, null, 'ore input consumed after completion');
  await capture('16-furnace-output.png');
  await clickUI('#furnace-output [data-slot-area="furnaceOutput"]');
  const collected = await page.evaluate(() => {
    const g = window.__askaGameRef(), p = g.__qaFurnace, state = g.furnaces.get(p.x, p.y, p.z);
    const heldBeforeClose = g.inventoryScreen.heldStack;
    g.inventoryScreen.close(); // cursor stack returns to inventory on station close
    return { ingots: g.inventoryScreen.inventory.countOwned(282), output: state.output, heldBeforeClose, heldAfterClose: g.inventoryScreen.heldStack };
  });
  assert.deepEqual(collected, { ingots: 1, output: null, heldBeforeClose: { id: 282, count: 1, durability: 0 }, heldAfterClose: null }, 'output pickup and close-return are exactly once');

  // 500 open/close cycles across both stations; no Three geometry growth.
  let stress = { cycles: 0, stationOpens: 0, geometryBefore: null, geometryAfter: null };
  if (process.env.SKIP_STRESS !== '1') stress = await page.evaluate(() => {
    const g = window.__askaGameRef(), ui = g.inventoryScreen, toggle = ui.onToggle;
    ui.onToggle = null; // do not request Pointer Lock from a synthetic stress loop
    const renderer = g.renderer;
    const before = renderer.info.memory.geometries;
    const p = g.__qaFurnace;
    const state = g.furnaces.get(p.x, p.y, p.z);
    for (let i = 0; i < 500; i++) {
      ui.openWorkbench(); ui.close();
      ui.openFurnace(state); ui.close();
    }
    ui.onToggle = toggle;
    return { cycles: 500, stationOpens: 1000, geometryBefore: before, geometryAfter: renderer.info.memory.geometries };
  });
  if (process.env.SKIP_STRESS !== '1') assert.equal(stress.geometryAfter, stress.geometryBefore, `geometry leak ${JSON.stringify(stress)}`);
  console.log('crafting browser assertions', JSON.stringify({ placed, openedWorkbench, crafted, handReturn, shiftCraft, furnacePos, startFurnace, reopenState, chunkUnload, finished, collected, stress }));
  console.log('browser errors:', errors.length ? errors : 'none');
  if (errors.length) process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  vite.kill('SIGTERM');
}
