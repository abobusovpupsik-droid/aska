import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';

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
  page.setDefaultTimeout(600000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 250)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 250)); });
  await page.goto(`http://127.0.0.1:${port}/?autostart=1&drain&seed=1337&radius=2&t=0.5`, { waitUntil: 'load', timeout: 300000 });
  await page.waitForFunction(() => typeof window.__askaPump === 'function', undefined, { timeout: 300000 });
  await page.evaluate(() => window.__askaPump(1 / 60, 4, false));
  await new Promise((r) => setTimeout(r, 1500));

  async function poseAndLoad(x, y, z, yaw, pitch, cx, cz) {
    await page.evaluate((p) => {
      window.__askaSetTimeOfDay?.(0.5);
      window.__askaSetCam?.(p.x, p.y, p.z, p.yaw, p.pitch);
      document.getElementById('lock-overlay')?.classList.add('hidden');
    }, { x, y, z, yaw, pitch });
    for (let i = 0; i < 160; i++) {
      await page.evaluate(() => window.__askaPump(1 / 60, 4, false));
      await new Promise((r) => setTimeout(r, 150));
      const ready = await page.evaluate(({ cx, cz }) => {
        const g = window.__askaGameRef();
        return !!g.world.getChunk(cx, 0, cz) && /в очереди:\s*0/.test(document.getElementById('stats')?.textContent ?? '');
      }, { cx, cz });
      if (ready) break;
    }
    await page.evaluate(() => {
      window.__askaPump(1 / 60, 20, false);
      window.__askaPump(1 / 60, 8, true);
    });
    await new Promise((r) => setTimeout(r, 1600));
  }
  async function capture(name) {
    const shot = await page.evaluate(() => window.__askaGameShot());
    writeFileSync(`${outDir}/${name}`, Buffer.from(shot.split(',')[1], 'base64'));
    console.log('saved', `${outDir}/${name}`);
  }

  // Naturally generated mixed woodland/meadow patch, no plant fixtures in this frame.
  const meadow = await page.evaluate(() => {
    const g = window.__askaGameRef();
    const counts = {};
    for (let x = 96; x < 128; x++) for (let z = -160; z < -128; z++) {
      const y = g.terrain.groundHeightAt(x,z) + 1;
      const id = g.terrain.blockAtWithTrees(x,y,z) & 0x7fff;
      if (id >= 42 && id <= 52) counts[id] = (counts[id] ?? 0) + 1;
    }
    return counts;
  });
  if (Object.keys(meadow).length < 5) throw new Error(`Natural meadow plant diversity too low: ${JSON.stringify(meadow)}`);
  await poseAndLoad(108, 33, -138, 0.02, -0.50, 3, -5);
  await capture('05-resource-meadow.png');

  // Pair of shrubs on naturally generated ground; one ready and one empty state.
  const bushWitness = await page.evaluate(() => {
    const g = window.__askaGameRef();
    const ready = 0x8000 | 43;
    const empty = 42;
    g.world.setBlockWorld(-244, 25, -103, ready);
    g.world.setBlockWorld(-245, 25, -103, empty);
    const actual = [g.world.getBlockWorld(-244,25,-103), g.world.getBlockWorld(-245,25,-103)];
    if (actual[0] !== ready || actual[1] !== empty) throw new Error(`berry Uint16 states ${actual}`);
    return actual;
  });
  await poseAndLoad(-243, 25.2, -100.5, 0.54, -0.44, -8, -4);
  // Isolate the voxel cutout layer for this diagnostic frame; the preceding meadow frame keeps FloraLayer visible.
  await page.evaluate(() => { const g = window.__askaGameRef(); if (g.flora) g.flora.group.visible = false; });
  await page.evaluate(() => window.__askaPump(1 / 60, 8, true));
  await capture('06-berry-ready-empty.png');
  const interaction = await page.evaluate(() => {
    const g = window.__askaGameRef();
    const inv = g.inventoryScreen.inventory;
    inv.hotbar.fill(null); inv.main.fill(null); inv.setSelected(0); g.inventoryScreen.renderAll();
    g.world.setBlockWorld(-245, 25, -103, 42);
    g.currentHit = { x: -245, y: 25, z: -103, nx: 0, ny: 1, nz: 0, distance: 1 };
    const emptyHandled = g.useTargetBlock();
    const emptyRawAfter = g.world.getBlockWorld(-245,25,-103);
    g.world.setBlockWorld(-244, 25, -103, 0x8000 | 43);
    g.currentHit = { x: -244, y: 25, z: -103, nx: 0, ny: 1, nz: 0, distance: 1 };
    const ripeHandled = g.useTargetBlock();
    const emptyState = g.world.getBlockWorld(-244,25,-103);
    const count = inv.totalCount(293);
    const timer = g.world.berryCooldowns.get('-244,25,-103');
    const regrown = timer ? g.world.updateBerryRegrowth(timer.readyAt) : 0;
    const ripeAgain = g.world.getBlockWorld(-244,25,-103);
    return { emptyHandled, emptyRawAfter, ripeHandled, emptyState, count, regrown, ripeAgain };
  });
  if (interaction.emptyHandled || interaction.emptyRawAfter !== 42 || !interaction.ripeHandled || interaction.emptyState !== 43 || interaction.count < 1 || interaction.regrown !== 1 || interaction.ripeAgain !== (0x8000 | 43)) {
    throw new Error(`Berry interaction failed: ${JSON.stringify(interaction)}`);
  }
  const mining = await page.evaluate(() => {
    const g = window.__askaGameRef();
    const hash2D = (x, z, seed) => {
      let h = seed + Math.imul(x, 374761393) + Math.imul(z, 668265263);
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      h ^= h >>> 16;
      return (h >>> 0) / 4294967296;
    };
    let grassCoord = null;
    for (let x = -250; x <= -225 && !grassCoord; x++) for (let z = -120; z <= -97 && !grassCoord; z++) {
      const y = g.terrain.groundHeightAt(x,z) + 1;
      if (hash2D(x,z,1337 ^ y) < 0.28) grassCoord = [x,y,z];
    }
    if (!grassCoord) grassCoord = [-240, g.terrain.groundHeightAt(-240,-102)+1, -102];
    const coords = new Map([[45, grassCoord]]);
    for (const [i,id] of [42,43,44,46,47,48,49,50,51,52].entries()) {
      const x = -240 + i, z = -103;
      coords.set(id, [x, g.terrain.groundHeightAt(x,z)+1, z]);
    }
    const expected = new Map([[42,292],[43,293],[44,294],[45,296],[46,46],[47,47],[48,48],[49,49],[50,295],[51,295],[52,52]]);
    const result = {};
    for (const [id,pos] of coords) {
      if (!pos) { result[id] = 'no deterministic grass witness'; continue; }
      const [x,y,z] = pos;
      const raw = id >= 42 && id <= 44 ? (0x8000 | id) : id;
      g.world.setBlockWorld(x,y,z,raw);
      g.currentHit = { x,y,z,nx:0,ny:1,nz:0,distance:1 };
      g.breakHeld = true; g.breaking = null; g.breakCarry = 0; g.drops.clear();
      g.updateBreaking(0.5);
      g.breakHeld = false;
      const drops = g.drops.snapshot();
      const counts = drops.filter((d) => d.id === expected.get(id)).reduce((n,d) => n+d.count, 0);
      result[id] = { removed: g.world.getBlockWorld(x,y,z) === 0, count: counts };
      if (id !== 45 && (!result[id].removed || counts < 1)) throw new Error(`Plant mining failed ${id}: ${JSON.stringify(result[id])}`);
      if (id === 45 && (!result[id].removed || (grassCoord && counts < 1))) throw new Error(`Tall grass mining failed: ${JSON.stringify(result[id])}`);
    }
    return result;
  });
  await page.evaluate(() => { const g = window.__askaGameRef(); if (g.flora) g.flora.group.visible = true; });
  console.log('berry interaction state test', JSON.stringify(interaction));
  console.log('resource plant mining/drop test', JSON.stringify(mining));

  // Natural reed witness from TerrainGenerator (136,21,-254), adjacent to generated water.
  const reedWitness = await page.evaluate(() => {
    const g = window.__askaGameRef();
    const id = g.terrain.blockAtWithTrees(136, 21, -254) & 0x7fff;
    const water = [[1,0],[-1,0],[0,1],[0,-1]].some(([dx,dz]) => {
      const level = g.terrain.waterLevelAt(136+dx,-254+dz);
      return level >= 20 && g.terrain.blockAt(136+dx,level,-254+dz) === 12;
    });
    if (id !== 52 || !water) throw new Error(`reed witness id=${id}, water=${water}`);
    return { id, water };
  });
  await poseAndLoad(137.5, 21.38, -251.5, 0.46, -0.59, 4, -8);
  // Isolate voxel reeds so the plant-water adjacency is legible in the QA frame.
  await page.evaluate(() => { const g = window.__askaGameRef(); if (g.flora) g.flora.group.visible = false; });
  await page.evaluate(() => window.__askaPump(1 / 60, 8, true));
  await capture('07-reed-water.png');
  console.log('natural plant witness counts', JSON.stringify(meadow), 'berries', JSON.stringify(bushWitness), 'reed', JSON.stringify(reedWitness), '| browser errors:', errors.length ? errors : 'none');
  if (errors.length) process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  vite.kill('SIGTERM');
}
