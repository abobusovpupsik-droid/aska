/**
 * Бенчмарк ASKA (Подшаг Б-3.0): замеряет FPS на РЕАЛЬНОМ GPU пользователя.
 *
 * Запуск: npm run bench   (= npm run build + этот скрипт)
 *
 * Открывает ИГРОВОЙ билд (dist/) в ОБЫЧНОМ (headed) Chromium — WebGL на
 * настоящей видеокарте (ожидается RX 9070 XT), не в SwiftShader.
 *
 * Сцены (радиус чанков = BENCH_RADIUS, по умолчанию 6):
 *   forest  — раннее утро (t=0.31), низкий ракурс в листве, 20 с орбиты
 *   sunset  — закат (t=0.741), обзор с высоты, 20 с орбиты
 *   cave    — пещера с Glowrock (t=0.52), 20 с орбиты внутри пещеры
 *
 * Пишет fps-report.txt в корень репозитория.
 *
 * Окружение:
 *   BENCH_HEADLESS=1  — headless + SwiftShader (для проверки скрипта; цифры НЕ о железе!)
 *   BENCH_RADIUS=N    — радиус рендера в чанках (по умолчанию 6)
 *   BENCH_SECONDS=S   — длительность замера на сцену (по умолчанию 20)
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const HEADLESS = process.env.BENCH_HEADLESS === '1';
const RADIUS = Number(process.env.BENCH_RADIUS) || 6;
const SECONDS = Number(process.env.BENCH_SECONDS) || 20;
const SCENES = ['forest', 'sunset', 'cave'];

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

if (!existsSync(path.join(process.cwd(), 'dist', 'index.html'))) {
  console.error('[bench] dist/index.html не найден — сначала npm run build');
  process.exit(1);
}
mkdirSync('screenshots', { recursive: true });

const PORT = await getFreePort();
const URL = `http://127.0.0.1:${PORT}/`;
const viteBin = path.join(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js');
const preview = spawn(
  process.execPath,
  [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] },
);
preview.stdout.on('data', (d) => process.stdout.write(`[vite] ${d}`));
preview.stderr.on('data', (d) => process.stderr.write(`[vite] ${d}`));
await new Promise((r) => setTimeout(r, 3000));

const launchOpts = HEADLESS
  ? { headless: true, args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] }
  : { headless: false, args: [] };
console.log(`[bench] mode=${HEADLESS ? 'HEADLESS (SwiftShader, цифры нерелевантны!)' : 'headed (реальный GPU)'} radius=${RADIUS} seconds=${SECONDS}`);

let exitCode = 0;
const report = [];
try {
  const browser = await chromium.launch(launchOpts);
  for (const scene of SCENES) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    const url = `${URL}?radius=${RADIUS}&bench=${scene}`;
    console.log(`\n[bench] === ${scene} → ${url}`);
    await page.goto(url, { waitUntil: 'load', timeout: 90000 });
    await page.waitForSelector('canvas', { timeout: 90000 });

    // Ждём опустошения очереди генерации (чанки radius=6 — это много)
    const start = Date.now();
    for (;;) {
      try {
        const t = await page.evaluate(() => document.getElementById('stats')?.textContent ?? '');
        if (/в очереди:\s*0/.test(t) && /Чанков:\s*[1-9]\d*/.test(t)) break;
        if (Date.now() - start > 1200000) throw new Error('очередь не опустела за 20 минут');
      } catch (err) {
        if (String(err).includes('очередь')) throw err;
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    console.log(`[bench] drained in ${((Date.now() - start) / 1000).toFixed(0)}s — замер ${SECONDS}s…`);

    await page.evaluate(() => document.getElementById('lock-overlay')?.classList.add('hidden'));
    await page.evaluate(() => window.__askaFpsReset?.());
    await new Promise((r) => setTimeout(r, SECONDS * 1000));

    const data = await page.evaluate(() => {
      let gpu = 'unknown';
      try {
        const c = document.createElement('canvas');
        const gl = c.getContext('webgl') || c.getContext('experimental-webgl');
        const ext = gl?.getExtension('WEBGL_debug_renderer_info');
        if (gl && ext) gpu = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
      } catch { /* ignore */ }
      return {
        times: window.__askaFpsSnapshot?.().times ?? [],
        stats: document.getElementById('stats')?.textContent ?? '',
        gpu,
      };
    });

    const shotPath = `screenshots/bench-${scene}.png`;
    await page.screenshot({ path: shotPath, timeout: 60000 });

    const times = data.times.filter((t) => Number.isFinite(t) && t > 0);
    const fps = times.map((t) => 1 / t).sort((a, b) => a - b);
    const pick = (q) => fps[Math.min(fps.length - 1, Math.max(0, Math.floor(q * (fps.length - 1))))];
    const avg = fps.reduce((s, v) => s + v, 0) / Math.max(1, fps.length);
    const worst = [...times].sort((a, b) => b - a).slice(0, Math.max(1, Math.floor(times.length * 0.01)));
    const low1 = 1 / (worst.reduce((s, v) => s + v, 0) / worst.length);
    const tris = (data.stats.match(/Треугольников:\s*([\d\s.,]+)/)?.[1] ?? '?').replace(/[^\d]/g, '');
    const line = {
      scene, gpu: data.gpu, frames: times.length,
      avg, median: pick(0.5), p5: pick(0.05), p95: pick(0.95), min: fps[0] ?? 0, low1,
      tris: tris ? Number(tris) : null,
    };
    report.push(line);
    console.log(`[bench] ${scene}: avg=${avg.toFixed(1)} fps  median=${line.median.toFixed(1)}  p5=${line.p5.toFixed(1)}  min=${line.min.toFixed(1)}  1% low=${low1.toFixed(1)}  frames=${times.length}`);
    if (errors.length) console.log(`[bench] console errors (${errors.length}):`, errors.slice(0, 5));
    await page.close();
  }
  await browser.close();
} catch (err) {
  console.error('[bench] FAILED:', err);
  exitCode = 1;
} finally {
  preview.kill('SIGTERM');
}

const now = new Date().toISOString();
const lines = [
  'ASKA — FPS-отчёт (Подшаг Б-3.0, high path: тени + SSGI + SSAO + TRAA)',
  `Дата: ${now}`,
  `Режим: ${HEADLESS ? 'HEADLESS SwiftShader — цифры НЕ про железо!' : 'headed, реальный GPU'}`,
  `Радиус рендера: ${RADIUS} чанков · Вьюпорт: 1920×1080 · Замер: ${SECONDS}s на сцену`,
  '',
  ...report.flatMap((r) => [
    `=== ${r.scene} ===`,
    `GPU (WEBGL_debug_renderer_info): ${r.gpu}`,
    `Кадров: ${r.frames} · Треугольников: ${r.tris?.toLocaleString('ru-RU') ?? '?'}`,
    `avg ${r.avg.toFixed(1)} fps · median ${r.median.toFixed(1)} · p5 ${r.p5.toFixed(1)} · p95 ${r.p95.toFixed(1)} · min ${r.min.toFixed(1)} · 1% low ${r.low1.toFixed(1)}`,
    `Кадр: ${(1000 / r.avg).toFixed(2)} мс`,
    '',
  ]),
  'Ориентир приёмки: ≥60 fps на high на RX 9070 XT.',
  'Если ниже: ssgi.resolutionScale 0.5 → 0.33, shadows.cascade0 4096 → 2048.',
];
writeFileSync('fps-report.txt', lines.join('\n'), 'utf8');
console.log('\n[bench] fps-report.txt записан');
process.exit(exitCode);
