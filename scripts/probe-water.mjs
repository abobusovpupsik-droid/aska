/** Быстрый зонд: где вода + снимок сверху. */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';

const OUT = 'screenshots/check';
mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const srv = net.createServer();
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const PORT = srv.address().port;
await new Promise((r) => srv.close(r));
const BASE = `http://127.0.0.1:${PORT}/`;
const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { stdio: 'ignore', detached: true });
for (let i = 0; i < 80; i++) { try { const r = await fetch(BASE); if (r.ok) break; } catch {} await delay(300); }

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
page.on('pageerror', (e) => log('[pageerror]', String(e).slice(0, 200)));
await page.goto(`${BASE}/?radius=2&record=1&drain&warmup=0&pbr=2&ssgi=medium`, { waitUntil: 'domcontentloaded', timeout: 120000 });
for (let i = 0; i < 400; i++) { if (await page.evaluate(() => typeof window.__askaPump === 'function')) break; await delay(200); }
for (let i = 0; i < 3000; i++) {
  const ok = await page.evaluate(() => {
    window.__askaPump(1 / 30, 1, false);
    const t = document.getElementById('stats')?.textContent ?? '';
    return /Чанков:\s*[1-9]/.test(t) && /в очереди:\s*0/.test(t);
  });
  if (ok) break; else await delay(200);
}
log('scan'); 
const scan = await page.evaluate(() => window.__askaWaterScan?.());
const cells = Array.isArray(scan) ? scan : [];
log('water cells:', cells.length, JSON.stringify(cells.slice(0, 6)));
let cx = -72, cz = 111, cy = 16;
if (cells.length) {
  const sx = cells.reduce((a, c) => a + c[0], 0) / cells.length;
  const sz = cells.reduce((a, c) => a + c[1], 0) / cells.length;
  const maxW = Math.max(...cells.map((c) => c[2]));
  cx = Math.round(sx); cz = Math.round(sz); cy = maxW;
}
log('pond', cx, cy, cz);

const todList = JSON.parse(process.argv[2] ?? '[["day",0.32],["night",0.92]]');
const camZ = JSON.parse(process.argv[3] ?? 'null') ?? [cx, cy + 16, cz + 26, Math.PI, -0.5];
for (const [name, tod] of todList) {
  const data = await page.evaluate(([tod, cam]) => {
    window.__askaDebugCam?.({ x: cam[0], y: cam[1], z: cam[2], yaw: cam[3], pitch: cam[4], tod });
    window.__askaPump?.(1 / 60, 8, true);
    return document.querySelector('canvas')?.toDataURL('image/jpeg', 0.92) ?? '';
  }, [tod, camZ]);
  if (!data) { log('fail', name); continue; }
  writeFileSync(`${OUT}/w-${name}.jpg`, Buffer.from(data.split(',')[1], 'base64'));
  log('shot', name);
}
await browser.close();
vite.kill('SIGTERM');
