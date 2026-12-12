/**
 * БАТЧ кадров за одну сессию браузера (RAM тут 2 ГБ — второй браузер не влезает).
 *   node scripts/shot-batch.mjs '<json>'
 * json: [{ "out": "...jpg", "dbg": 0, "imp": 0, "tod": 0.62, "hide": 0,
 *          "cam": [x,y,z,yaw,pitch] }]
 * Каждый кадр = 2 тика симуляции + 1 рендер (минимум работы для SwiftShader).
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';

const SHOTS = JSON.parse(process.argv[2]);
const EXTRA = process.argv[3] ?? '';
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
  `${BASE}/?cinematic=1&radius=1&record=1&drain&warmup=0&pbr=2&ssgi=low&waterdebug=0${EXTRA}`,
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
log('drained');

// Точка интереса: центр пруда (куда бьёт импульс из cinematics)
const POND = [-74, 108];

for (const s of SHOTS) {
  const cam = s.cam ?? [-61.5, 18.9, 110.75, Math.PI / 2, -0.12];
  await page.evaluate((n) => { window.__SETTLE = n; }, s.settle ?? 0);
  await page.evaluate(
    ([cam, dbg, imp, tod, hide, pond, ov, hideSurf]) => {
      const u = window.__askaWater?.material?.uniforms;
      if (u?.uDebugMode) u.uDebugMode.value = dbg;
      // Произвольные юниформы: [имя, значение]
      for (const [k, v] of ov) if (u?.[k]) u[k].value = v;
      window.__askaWorld?.setFluidVisible?.(!hide);
      if (window.__askaWater?.mesh) window.__askaWater.mesh.visible = !hideSurf;
      // Импульс в центр пруда — там же, где в ролике
      window.__askaDebugCam?.({ x: cam[0], y: cam[1], z: cam[2], yaw: cam[3], pitch: cam[4], tod });
      // SWE-сетка следует за камерой только через tick; после телепорта её
      // надо пересобрать, иначе пруд оказывается вне симуляции и воды «нет».
      window.__askaRecenterWater?.(pond[0], pond[1]);
      // «Отстой» воды: без него в кадр попадает переходный процесс загрузки
      // (импульсы от пересборки колонок) и кажется, что шумит шейдер.
      const settle = (window.__SETTLE ?? 0) | 0;
      if (settle > 0) window.__askaPump?.(1 / 60, settle, false);
      // ПРОГРЕВ РЕНДЕРА: первые кадры после загрузки приходят «грязными»
      // (буферы нормалей/глубины воды ещё не заполнены) — на воде это
      // рассыпается в «соль с перцем». Три полных кадра убирают артефакт.
      window.__askaPump?.(1 / 60, 3, true);
      if (imp) window.__askaSplashAt?.(pond[0], pond[1], 0.5);
    },
    [cam, s.dbg ?? 0, s.imp ?? 0, s.tod ?? 0.62, s.hide ? 1 : 0, POND, s.ov ?? [], s.hideSurf ? 1 : 0],
  );
  const b64 = await page.evaluate(() => document.querySelector('canvas').toDataURL('image/jpeg', 0.92));
  mkdirSync(s.out.replace(/\/[^/]+$/, ''), { recursive: true });
  writeFileSync(s.out, Buffer.from(b64.split(',')[1], 'base64'));
  log('saved', s.out);
}
await browser.close();
vite.kill('SIGTERM');
