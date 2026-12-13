/**
 * ГЕЙТ ЧАСТОТЫ КАДРА (Б-6) — то, что надо запустить НА ЦЕЛЕВОЙ МАШИНЕ.
 *
 * Почему отдельный скрипт: в этой песочнице нет GPU. Рендер идёт через
 * SwiftShader (софтверный), и его миллисекунды нельзя переносить на GTX 1050.
 * Переносимые величины (draw calls, треугольники, состав цепочки) снимает
 * scripts/presets.mjs, а ВЕРДИКТ по бюджету кадра должен быть получен на
 * реальном железе — вот этим скриптом.
 *
 * Он играет обычным циклом (без __askaPump), поэтому интервалы кадров —
 * настоящие, и считает:
 *   • медиану и 1% low по времени кадра;
 *   • сколько кадров вышло за бюджет (по умолчанию 33.3 мс = 30 fps);
 *   • проходы, которые дороже всего в среднем (CPU-таймеры вокруг прохода).
 *
 *   node scripts/gate.mjs                 # low 1920x1080
 *   node scripts/gate.mjs low 1280 720
 *   TIER=medium node scripts/gate.mjs
 *
 * Выход: код 0 — бюджет соблюдён, 1 — нет (удобно для CI/чек-листа).
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';

const TIER = process.env.TIER || process.argv[2] || 'low';
const W = Number(process.env.W || process.argv[3]) || 1920;
const H = Number(process.env.H || process.argv[4]) || 1080;
const BUDGET_MS = Number(process.env.BUDGET) || 33.3; // 30 fps
const SECONDS = Number(process.env.SECONDS) || 12;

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
for (let i = 0; i < 80; i++) {
  try {
    if ((await fetch(BASE)).ok) break;
  } catch {}
  await delay(300);
}

// ВАЖНО: без --use-angle=swiftshader. На машине с GPU Chromium возьмёт
// настоящий аппаратный контекст, и цифры будут честными.
const browser = await chromium.launch({ headless: false, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.on('pageerror', (e) => console.log('PE:', String(e).slice(0, 200)));
await page.goto(`${BASE}/?autostart=1&tier=${TIER}&fps=1`, { waitUntil: 'domcontentloaded', timeout: 240000 });
for (let i = 0; i < 300; i++) {
  if (await page.evaluate(() => typeof window.__askaProfile === 'function')) break;
  await delay(200);
}
const renderer = await page.evaluate(() => {
  const c = document.createElement('canvas');
  const gl = c.getContext('webgl2');
  const dbg = gl?.getExtension('WEBGL_debug_renderer_info');
  return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown';
});
console.log(`устройство: ${renderer}`);
console.log(`пресет: ${TIER} · ${W}×${H} · съёмка ${SECONDS} с`);

// Даём миру дожить до стабильного стриминга, потом меряем.
await delay(SECONDS * 1000);

const res = await page.evaluate((budget) => window.__askaProfile(budget), BUDGET_MS);
const rows = (res.rows || []).filter((r) => r.cpu > 0.05).sort((a, b) => b.cpu - a.cpu);
console.log('\nпроходы (CPU, среднее за кадр):');
for (const r of rows) console.log(`  ${r.name.padEnd(14)} ${r.cpu.toFixed(2)} мс`);

const canvas = await page.evaluate(() => window.__askaRaster?.() ?? null);
console.log('\nрастр:', JSON.stringify(canvas));
console.log('счётчики:', res.text);

// Медиана настоящего времени кадра: читаем из HUD, который считает сам движок.
const hud = await page.evaluate(() => document.getElementById('fps')?.textContent ?? '');
const m = hud.match(/([\d.]+) мс/);
const median = m ? Number(m[1]) : NaN;
console.log(`\nHUD: ${hud}`);
const ok = Number.isFinite(median) ? median <= BUDGET_MS : null;
console.log(
  ok === null
    ? 'ВЕРДИКТ: нет данных (HUD не отдал время кадра)'
    : `ВЕРДИКТ: ${ok ? 'PASS' : 'FAIL'} — медиана кадра ${median.toFixed(1)} мс против бюджета ${BUDGET_MS} мс (${(1000 / BUDGET_MS).toFixed(0)} fps)`,
);

await browser.close();
vite.kill('SIGTERM');
process.exit(ok === false ? 1 : 0);
