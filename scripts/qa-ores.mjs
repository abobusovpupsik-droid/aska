import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';

const outDir = 'docs/qa/phase-5-2';
mkdirSync(outDir, { recursive: true });
function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}
const port = await freePort();
const vite = spawn(process.execPath, [path.join(process.cwd(), 'node_modules/vite/bin/vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { stdio: 'ignore', detached: true });
let browser;
try {
  const started = Date.now();
  while (Date.now() - started < 60000) {
    try { if ((await fetch(`http://127.0.0.1:${port}/`)).ok) break; } catch { /* startup */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  browser = await chromium.launch({ headless: true, args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(600000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 250)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 250)); });
  await page.goto(`http://127.0.0.1:${port}/?autostart=1&drain&t=0.5`, { waitUntil: 'load', timeout: 300000 });
  await page.waitForFunction(() => document.querySelectorAll('canvas').length > 0, undefined, { timeout: 300000 });
  await page.waitForFunction(() => {
    const s = document.getElementById('stats')?.textContent ?? '';
    return /Чанков:\s*[1-9]/.test(s);
  }, undefined, { timeout: 300000, polling: 500 });
  await page.evaluate(() => document.getElementById('lock-overlay')?.classList.add('hidden'));

  const layout = await page.evaluate(() => {
    const g = window.__askaGameRef();
    const c = g.camera;
    const f = { x: -Math.sin(c.rotation.y), z: -Math.cos(c.rotation.y) };
    const fl = Math.hypot(f.x, f.z) || 1;
    f.x /= fl; f.z /= fl;
    const r = { x: -f.z, z: f.x };
    const centerX = Math.floor(c.position.x + f.x * 7);
    const centerZ = Math.floor(c.position.z + f.z * 7);
    const point = (dist, col) => [Math.floor(centerX + f.x * dist + r.x * col), Math.floor(centerZ + f.z * dist + r.z * col)];
    let groundY = 1;
    for (let y = 48; y > 1; y--) {
      const id = g.world.getBlockWorld(centerX, y, centerZ);
      if (id !== 0 && id !== 12) { groundY = y; break; }
    }
    const baseY = groundY + 1;
    const faceDist = 0;
    // Grounded, gently irregular rock face with a short stone arch and all 11 ore types.
    for (let col = -6; col <= 6; col++) {
      const [x, z] = point(faceDist, col);
      const top = (Math.abs(col) === 6) ? 3 : 4;
      for (let row = 0; row <= top; row++) g.world.setBlockWorld(x, baseY + row, z, 3);
      g.world.setBlockWorld(x, baseY - 1, z, 3);
    }
    for (let row = 0; row <= 4; row++) {
      for (const col of [-7, 7]) {
        const [x, z] = point(faceDist, col);
        g.world.setBlockWorld(x, baseY + row, z, 3);
      }
    }
    const ores = [30, 33, 34, 31, 35, 36, 37, 38, 39, 40, 41];
    ores.forEach((id, i) => {
      const col = i < 6 ? i - 3 : i - 8;
      const row = i < 6 ? 3 : 1;
      const [x, z] = point(faceDist, col);
      g.world.setBlockWorld(x, baseY + row, z, id);
    });
    return {
      camera: [c.position.x, c.position.y, c.position.z],
      center: [centerX, baseY, centerZ],
      chunk: [Math.floor(centerX / 32), Math.floor(baseY / 32), Math.floor(centerZ / 32)],
    };
  });
  await page.waitForFunction(([cx, cy, cz]) => {
    const g = window.__askaGameRef();
    return !!g.world.getChunk(cx, cy, cz);
  }, layout.chunk, { timeout: 180000, polling: 1000 });
  await new Promise((r) => setTimeout(r, 2500));
  const pickup = await page.evaluate(() => {
    const g = window.__askaGameRef();
    const c = g.camera;
    const x = c.position.x - Math.sin(c.rotation.y) * 3;
    const z = c.position.z - Math.cos(c.rotation.y) * 3;
    g.drops.clear();
    g.drops.spawn(280, x, c.position.y - 0.5, z, 1);
    g.drops.spawn(284, x + 0.5, c.position.y - 0.5, z, 1);
    g.drops.spawn(283, x - 0.5, c.position.y - 0.5, z, 1);
    g.drops.spawn(285, x, c.position.y - 0.1, z + 0.5, 1);
    g.__debugAdvanceDrops?.(2);
    return { live: g.drops.liveCount };
  });
  await new Promise((r) => setTimeout(r, 1200));
  const dropShot = await page.evaluate(() => window.__askaGameShot());
  writeFileSync(`${outDir}/03-ore-drops.png`, Buffer.from(dropShot.split(',')[1], 'base64'));
  console.log('saved', `${outDir}/03-ore-drops.png`, pickup, '| browser errors:', errors.length ? errors : 'none');
  if (errors.length) process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  vite.kill('SIGTERM');
}
