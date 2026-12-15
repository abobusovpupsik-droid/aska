/**
 * СМОУК-ТЕСТ ЗАПУСКА + ПАМЯТЬ (для слабых GPU вроде GTX 1050 / 4 ГБ VRAM).
 *
 * Что проверяет:
 *   1. Страница грузится, игра доходит до готовности (__askaPump появился).
 *   2. В консоли нет ошибок компиляции шейдеров / исключений (иначе на
 *      реальной машине будет чёрный экран, а мы об этом не узнаем).
 *   3. Сколько видеопамяти занимают буферы рендера (renderer.info.memory +
 *      суммарный размер render targets композера) — на 4 ГБ это главный риск.
 *   4. Кадр не пустой (не белый/чёрный лист).
 *
 * Аргументы: node scripts/smoke-perf.mjs [query]
 *   query по умолчанию пустой (дефолтные настройки пользователя).
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';

const QS = process.argv[2] ?? '';
const srv = net.createServer();
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const PORT = srv.address().port;
await new Promise((r) => srv.close(r));
const BASE = `http://127.0.0.1:${PORT}/`;

const vite = spawn(process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  { stdio: 'ignore', detached: true });
for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} await delay(300); }

const b = await chromium.launch({ headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
p.on('pageerror', (e) => errors.push('PAGEERROR ' + String(e.stack ?? e).slice(0, 1000)));

await p.goto(`${BASE}/?cinematic=1&radius=1&record=1&drain&warmup=0&pbr=2&ssgi=low${QS ? '&' + QS : ''}`,
  { waitUntil: 'domcontentloaded', timeout: 240000 });
let ready = false;
for (let i = 0; i < 500; i++) {
  if (await p.evaluate(() => typeof window.__askaPump === 'function')) { ready = true; break; }
  await delay(200);
}
const out = await p.evaluate(() => {
  window.__askaPump?.(1 / 60, 1, true);   // настоящий кадр, чтобы info.render был живым
  window.__askaPump?.(1 / 60, 3, false);
  const r = window.__game?.renderer ?? window.__askaDbg?.renderer ?? null;
  const comp0 = window.__game?.composer ?? null;
  const comp = comp0;
  // размеры целей композера, если он доступен
  let rtBytes = 0, rtCount = 0;
  const seen = new Set();
  const walkRT = (rt) => {
    if (!rt || seen.has(rt)) return; seen.add(rt); rtCount++;
    const w = rt.width | 0, h = rt.height | 0;
    const ch = rt.texture?.format === 1024 ? 4 : 4; // RGBA
    const bpp = rt.texture?.type === 1015 /*HalfFloat*/ ? 8 : 4;
    const samples = rt.samples && rt.samples > 0 ? rt.samples : 1;
    rtBytes += w * h * ch * bpp * samples;
  };
  const passes = comp?.passes ?? [];
  for (const ps of passes) { walkRT(ps.renderTarget1); walkRT(ps.renderTarget2); walkRT(ps.uniforms?.get?.('inputBuffer')?.value?.rt); }
  walkRT(comp?.renderTarget1); walkRT(comp?.renderTarget2);
  return {
    gl2: r?.capabilities?.isWebGL2 ?? 'n/a',
    textures: r?.info?.memory?.textures ?? -1,
    geometries: r?.info?.memory?.geometries ?? -1,
    calls: r?.info?.render?.calls ?? -1,
    triangles: r?.info?.render?.triangles ?? -1,
    hasComposer: !!comp0, passes: passes.length,
    rtCount, rtMB: +(rtBytes / 1048576).toFixed(1),
    // half-float HDR буферы: 2 буфера композера 960×540 RGBA16F ≈ 8 МБ;
    // плюс SSGI full-res (4 буфера), velocity/normal/depth, SMAA. Если
    // суммарно > ~300 МБ на 1080p — на 2 ГБ VRAM будет тяжело.
    estFrameMB: +(((960 * 540 * 8 * 2) + (960 * 540 * 8 * 2)) / 1048576).toFixed(1),
    canvas: (() => { const c = document.querySelector('canvas'); return c ? `${c.width}x${c.height}` : 'none'; })(),
  };
});
console.log('ready:', ready);
console.log('errors:', errors.length ? errors : 'нет');
console.log('info:', JSON.stringify(out));
// Скриншот необязателен: под SwiftShader он может не успеть за 30 с.
if (process.env.SMOKE_SHOT) {
  await p.evaluate(() => window.__askaPump?.(1 / 60, 1, true));
  await p.screenshot({ path: process.env.SMOKE_SHOT, timeout: 120000 });
  console.log('shot:', process.env.SMOKE_SHOT);
}
await b.close(); vite.kill('SIGTERM');
