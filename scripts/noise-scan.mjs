/**
 * ИЗОЛЯЦИЯ ШУМА: одна сессия, одна сцена, набор вариантов отключения эффектов.
 * Меряем ВЧ-шум (средняя |Δ| соседних пикселей) по областям: листва, вода,
 * берег. Так видно, какой эффект даёт «соль с перцем», а какой — нет.
 *
 *   node scripts/noise-scan.mjs '<json вариантов>'
 *   0 — все эффекты включены; дальше каждый вариант гасит один эффект.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';

const VARIANTS = JSON.parse(process.argv[2] ?? '[]');
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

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
for (let i = 0; i < 80; i++) { try { const r = await fetch(BASE); if (r.ok) break; } catch {} await delay(300); }

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
page.on('pageerror', (e) => log('[err]', String(e).slice(0, 200)));
await page.goto(
  `${BASE}/?cinematic=1&radius=1&record=1&drain&warmup=0&pbr=2&ssgi=low`,
  { waitUntil: 'domcontentloaded', timeout: 240000 },
);
for (let i = 0; i < 600; i++) {
  if (await page.evaluate(() => typeof window.__askaPump === 'function')) break;
  await delay(200);
}
for (let i = 0; i < 4000; i++) {
  const r = await page.evaluate(() => {
    window.__askaPump(1 / 30, 1, false);
    const t = document.getElementById('stats')?.textContent ?? '';
    return /Чанков:\s*[1-9]/.test(t) && /в очереди:\s*0/.test(t);
  });
  if (r) break;
  await delay(250);
}
// Сцена: берег пруда, в кадре и вода, и кроны, и земля
await page.evaluate(() => {
  window.__askaDebugCam?.({
    x: -61.5, y: 18.9, z: 110.75, yaw: Math.PI / 2, pitch: -0.12, tod: 0.62,
  });
  window.__askaRecenterWater?.(-74, 108);
  window.__askaPump(1 / 60, 60, false); // отстой воды + прогрев рендера
});
log('scene ready');

const out = [];
for (const v of VARIANTS) {
  const state = await page.evaluate(
    async ([fx, settle, hideLeaves]) => {
      const st = window.__askaSetFx?.(fx) ?? null;
      window.__askaPump?.(1 / 60, 3, true);
      if (settle) window.__askaPump?.(1 / 60, settle, false);
      window.__askaPump?.(1 / 60, 3, true);
      // Скрыть листву (для изоляции шума на кронах)
      if (hideLeaves) {
        const w = window.__askaWorld;
        const grp = w?.group ?? w?.mesh?.parent;
        const walk = (o) => {
          if (!o) return;
          if (o.name && /leaf|leaves|flora|crown/i.test(o.name)) o.visible = false;
          for (const c of o.children ?? []) walk(c);
        };
        walk(grp);
        window.__askaPump?.(1 / 60, 2, true);
      }
      return { st, img: document.querySelector('canvas').toDataURL('image/jpeg', 0.95) };
    },
    [v.fx ?? {}, v.settle ?? 0, v.hideLeaves ? 1 : 0],
  );
  const path = `screenshots/check/noise-${v.name}.jpg`;
  mkdirSync('screenshots/check', { recursive: true });
  writeFileSync(path, Buffer.from(state.img.split(',')[1], 'base64'));
  out.push({ name: v.name, fx: v.fx, state: state.st, path });
  log('shot', v.name, JSON.stringify(state.st));
}
writeFileSync('/tmp/noise-scan.json', JSON.stringify(out, null, 1));
await browser.close();
vite.kill('SIGTERM');
