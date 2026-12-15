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
  await new Promise((r) => setTimeout(r, 1600));
  const witness = await page.evaluate(() => {
    const g = window.__askaGameRef();
    const ore = g.terrain.blockAt(136, 16, -120);
    const air = g.terrain.blockAt(137, 16, -120);
    if (ore !== 38 || air !== 0) throw new Error(`Natural witness mismatch: ore=${ore}, caveAir=${air}`);
    if (g.world.editLog.has('136,16,-120')) throw new Error('QA witness is manually edited');
    window.__askaSetTimeOfDay?.(0.5);
    // Stand in naturally carved cave air and face naturally generated redstone ore in the wall.
    window.__askaSetCam?.(137.5, 16.38, -119.5, Math.PI / 2, -0.72);
    document.getElementById('lock-overlay')?.classList.add('hidden');
    return { ore, air, editCount: g.world.editLog.size };
  });
  let loaded = false;
  for (let i = 0; i < 240; i++) {
    await page.evaluate(() => window.__askaPump(1 / 60, 4, false));
    await new Promise((r) => setTimeout(r, 200));
    loaded = await page.evaluate(() => {
      const g = window.__askaGameRef();
      return !!g.world.getChunk(Math.floor(136 / 32), 0, Math.floor(-120 / 32));
    });
    if (loaded) break;
  }
  if (!loaded) throw new Error('Cave witness chunk did not load');
  await page.evaluate(() => {
    window.__askaPump(1 / 60, 20, false);
    window.__askaPump(1 / 60, 8, true);
  });
  await new Promise((r) => setTimeout(r, 2000));
  const aim = await page.evaluate(() => {
    const g = window.__askaGameRef();
    return { camera: [g.camera.position.x, g.camera.position.y, g.camera.position.z], hit: g.currentHit && [g.currentHit.x, g.currentHit.y, g.currentHit.z] };
  });
  if (!aim.hit || aim.hit.join(',') !== '136,16,-120') throw new Error(`Raycast did not hit natural ore: ${JSON.stringify(aim)}`);
  console.log('camera/raycast witness', JSON.stringify(aim));
  const shot = await page.evaluate(() => window.__askaGameShot());
  writeFileSync(`${outDir}/04-natural-cave-ore.png`, Buffer.from(shot.split(',')[1], 'base64'));
  console.log('saved', `${outDir}/04-natural-cave-ore.png`, JSON.stringify(witness), '| browser errors:', errors.length ? errors : 'none');
  if (errors.length) process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  vite.kill('SIGTERM');
}
