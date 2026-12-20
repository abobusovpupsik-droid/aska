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
 *   • mean/average FPS, median, p95 и 1% low из сохранённых raw frame intervals;
 *   • раздельные CPU wall/GPU query pass timings и валидные sample counts;
 *   • renderer, target sizes, effective settings/chain и полный capture manifest.
 * Это диагностический single-scene runner; acceptance scenes/3×60 s runs живут в bench.mjs.
 *
 *   node scripts/gate.mjs                 # low 1920x1080
 *   node scripts/gate.mjs low 1280 720
 *   TIER=medium node scripts/gate.mjs
 *
 * Выход: код 0 — бюджет соблюдён, 1 — нет (удобно для CI/чек-листа).
 */
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';

const TIER = process.env.TIER || process.argv[2] || 'low';
const W = Number(process.env.W || process.argv[3]) || 1920;
const H = Number(process.env.H || process.argv[4]) || 1080;
const TARGET_FPS = Number(process.env.TARGET_FPS) || 30;
const BUDGET_MS = Number(process.env.BUDGET) || (1000 / TARGET_FPS);
const WARMUP_SECONDS = Number(process.env.WARMUP_SECONDS) || 10;
const SECONDS = Math.max(60, Number(process.env.SECONDS) || 60); // accepted run is never shorter than 60 s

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
const browser = await chromium.launch({
  headless: false,
  args: ['--no-sandbox', '--disable-frame-rate-limit', '--disable-gpu-vsync'],
});
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('PE:', String(e).slice(0, 200)));
await page.goto(`${BASE}/?autostart=1&seed=1&tier=${TIER}&fps=1`, { waitUntil: 'domcontentloaded', timeout: 240000 });
for (let i = 0; i < 300; i++) {
  if (await page.evaluate(() => typeof window.__askaProfile === 'function')) break;
  await delay(200);
}
await page.waitForFunction(
  () => !!window.__game?.streamingProgress?.ready && window.__game.streamingProgress.queue === 0,
  null,
  { timeout: 240000 },
);
const renderer = await page.evaluate(() => {
  const c = document.createElement('canvas');
  const gl = c.getContext('webgl2');
  const dbg = gl?.getExtension('WEBGL_debug_renderer_info');
  return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown';
});
console.log(`устройство: ${renderer}`);
console.log(`пресет: ${TIER} · ${W}×${H} · съёмка ${SECONDS} с`);

// Честный warm-up завершён и initial chunks готовы — capture window начинается после этого.
await delay(WARMUP_SECONDS * 1000);
await page.evaluate(() => window.__askaFrameTimeReset?.());
await delay(SECONDS * 1000);
const frameWindow = await page.evaluate(() => window.__askaFrameTimeStop?.() ?? { times: [] });
const res = await page.evaluate((budget) => window.__askaProfile(budget), BUDGET_MS);
const times = frameWindow.times.filter((value) => Number.isFinite(value) && value > 0);
const sorted = [...times].sort((a, b) => a - b);
const percentile = (q) => sorted.length
  ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * q)))]
  : 0;
const meanMs = times.length ? times.reduce((sum, value) => sum + value, 0) / times.length : 0;
const medianMs = percentile(0.5);
const p95Ms = percentile(0.95);
const slowest = sorted.slice(-Math.max(1, Math.ceil(sorted.length * 0.01)));
const low1Ms = slowest.length ? slowest.reduce((sum, value) => sum + value, 0) / slowest.length : 0;
const averageFps = meanMs > 0 ? 1000 / meanMs : NaN;
const low1Fps = low1Ms > 0 ? 1000 / low1Ms : NaN;
const rows = (res.passes || []).filter((r) => r.cpu > 0.05 || r.gpuSamples > 0).sort((a, b) => b.cpu - a.cpu);
console.log(`\nraw capture: ${times.length} frames / ${SECONDS} s; average ${averageFps.toFixed(2)} FPS (${meanMs.toFixed(3)} ms mean), median ${medianMs.toFixed(3)} ms, p95 ${p95Ms.toFixed(3)} ms, 1% low ${low1Fps.toFixed(2)} FPS (${low1Ms.toFixed(3)} ms)`);
console.log('\nпроходы (CPU wall / asynchronous GPU query, separate columns):');
for (const r of rows) {
  const gpu = r.gpu === null ? 'GPU unavailable' : `${r.gpu.toFixed(3)} ms GPU, ${r.gpuSamples} valid`;
  console.log(`  ${r.name.padEnd(32)} ${r.cpu.toFixed(3)} ms CPU · ${gpu} · ${r.calls} CPU calls / ${r.gpuDropped} dropped`);
}
console.log('\nрастр:', JSON.stringify(await page.evaluate(() => window.__askaRaster?.() ?? null)));
console.log('chain:', JSON.stringify(res.chain));
console.log('renderer:', JSON.stringify(res.renderer));
console.log('query support:', JSON.stringify(res.gpuQuerySupport));
console.log('target estimate:', JSON.stringify({
  MiB: res.renderTargetMemoryEstimateMB,
  complete: res.renderTargetMemoryEstimateComplete,
  details: res.renderTargetMemoryDetails,
}));
console.log('счётчики:', res.text);
const ok = Number.isFinite(averageFps) ? averageFps >= TARGET_FPS : null;
console.log(
  ok === null
    ? 'ВЕРДИКТ: нет raw frame samples'
    : `ВЕРДИКТ: ${ok ? 'PASS' : 'FAIL'} — average ${averageFps.toFixed(2)} FPS против порога ${TARGET_FPS} FPS; 1% low публикуется без отдельного порога`,
);
const capturedAt = new Date().toISOString(); // Node host UTC; Arena user-local date is recorded separately.
const stamp = capturedAt.replace(/[:.]/g, '-');
const rawRoot = path.resolve('docs/qa/phase-5-4-6/raw') + path.sep;
const rawPath = path.resolve(process.env.PHASE_CAPTURE_OUT
  || `docs/qa/phase-5-4-6/raw/gate-${TIER}-seed1-defaultpose-${stamp}.json`);
if (!rawPath.startsWith(rawRoot)) throw new Error('PHASE_CAPTURE_OUT must stay inside docs/qa/phase-5-4-6/raw/');
mkdirSync(path.dirname(rawPath), { recursive: true });
writeFileSync(rawPath, JSON.stringify({
  phase: '5.4.6',
  capturedAt,
  captureClock: 'Node host UTC; not Arena user-local date',
  sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  sourceDirty: execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim().length > 0,
  version: JSON.parse(readFileSync('package.json', 'utf8')).version,
  acceptanceEligible: false,
  reason: 'Diagnostic runner uses the default spawn pose; use the approved seed-1 forest/water/cave manifest and 3×60 s protocol for acceptance.',
  protocol: {
    tier: TIER,
    viewport: [W, H],
    devicePixelRatio: 1,
    vsync: 'disabled with Chromium flags; verify display/driver behavior on target hardware',
    warmupSeconds: WARMUP_SECONDS,
    captureSeconds: SECONDS,
    targetFps: TARGET_FPS,
    headed: true,
    browserVersion: browser.version(),
    query: `?autostart=1&seed=1&tier=${TIER}&fps=1`,
  },
  renderer,
  result: ok === null ? 'BLOCKED' : ok ? 'PASS' : 'FAIL',
  metrics: { frames: times.length, meanMs, averageFps, medianMs, p95Ms, low1Ms, low1Fps },
  frameIntervalsMs: times,
  profile: res,
}, null, 2));
console.log('raw evidence:', rawPath);

await browser.close();
vite.kill('SIGTERM');
process.exit(ok === false ? 1 : 0);
