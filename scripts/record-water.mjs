/**
 * Запись 5–10-секундных webm-роликов из живой игры БЕЗ ffmpeg.
 * Схема (headless SwiftShader не отдаёт compositor frames ни captureStream,
 * ни screencast — всё белое):
 *   Pass 1: игра → серия JPEG-скриншотов с фиксированным темпом (скриншот принудительно
 *           рендерит кадр и забирает пиксели — единственный надёжный путь в headless).
 *   Pass 2: во второй странице кадры рисуются на canvas в реальном времени
 *           → canvas.captureStream(fps) → MediaRecorder (video/webm;codecs=vp9) → файл.
 * Результат: screenshots/water-test.webm (утро) и screenshots/sunset-test.webm (закат).
 * Запуск: node scripts/record-water.mjs [all|river|sunset]
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, statSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';
import path from 'node:path';

// Симуляция в фиксированном шаге (dtSim) — волны живут одинаково на любой машине;
// кадр = шаг + скриншот. Итоговый ролик длится frames*dtSim секунд симуляции.
const DT_SIM = 1 / 15;
const SCENES = [
  {
    key: 'river',
    name: 'water-test.webm',
    query: '/?radius=2&shot=river&time=0.31&light=low&drain&fps=0&record=1',
    frames: 78,              // 5.2 с симуляции
    encodeFps: 12,
    impulseFrames: [3, 30],  // сфера падает ~1.9 с; кольца видны до конца ролика
  },
  {
    key: 'sunset',
    name: 'sunset-test.webm',
    query: '/?radius=2&shot=sunsetoverlake&light=low&drain&fps=0&record=1',
    frames: 84,              // 5.6 с симуляции — закат + всплеск + кольца
    encodeFps: 12,
    impulseFrames: [3],
  },
];

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}
mkdirSync('screenshots', { recursive: true });
const PORT = await getFreePort();
const URL = `http://127.0.0.1:${PORT}/`;

const viteBin = path.join(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js');
const vite = spawn(process.execPath, [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
  cwd: process.cwd(),
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
});
async function waitForServer(timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try { const res = await fetch(URL); if (res.ok) return; } catch {}
    await delay(400);
  }
  throw new Error('preview server did not start');
}
await waitForServer();

const browser = await chromium.launch({
  headless: true,
  args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});

async function captureFrames({ query, frames, impulseFrames }) {
  const context = await browser.newContext({ viewport: { width: 640, height: 360 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
  await page.goto(`${URL}${query}`, { waitUntil: 'load', timeout: 300000 });
  // Режим ?record=1 не запускает rAF — кадры выдаём вручную через __askaRecordStep.
  // Прокачиваем шаги, пока мир не загрузится (drain: 20 итераций стриминга за шаг).
  let ready = false;
  for (let i = 0; i < 4000; i++) {
    ready = await page.evaluate(() => {
      window.__askaRecordStep(1 / 20);
      const t = document.getElementById('stats')?.textContent ?? '';
      return /Чанков:\s*[1-9]/.test(t) && /в очереди:\s*0/.test(t);
    });
    if (ready) { console.log(`[capture] world ready after ${i + 1} pump steps`); break; }
    if (i % 25 === 0) console.log(`[capture] pumping world… step ${i}`);
  }
  if (!ready) throw new Error('world did not load');
  await page.evaluate(() => document.getElementById('lock-overlay')?.classList.add('hidden'));
  // Пара кадров «на оседание» воды/света перед записью
  for (let i = 0; i < 10; i++) await page.evaluate((dt) => window.__askaRecordStep(dt), DT_SIM);

  const framesData = [];
  const started = Date.now();
  for (let i = 0; i < frames; i++) {
    if (impulseFrames.includes(i)) {
      await page.keyboard.press('KeyT');
      console.log(`[capture] T impulse at frame ${i}`);
    }
    const t0 = Date.now();
    const dataUrl = await page.evaluate((dt) => {
      window.__askaRecordStep(dt);
      // Капчу кадра делаем прямо с WebGL-канваса в том же таске, пока буфер жив
      const c = document.querySelector('canvas');
      return c.toDataURL('image/jpeg', 0.8);
    }, DT_SIM);
    framesData.push(dataUrl.split(',')[1]);
    if (i % 12 === 0) console.log(`[capture] frame ${i}/${frames} (+${Date.now() - t0} ms)`);
  }
  console.log(`[capture] ${framesData.length} frames in ${Date.now() - started} ms`);
  await context.close();
  return framesData;
}

async function encodeWebm(framesData, fps, outFile) {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  const out = await page.evaluate(async ({ framesData, fps }) => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    // Предзагрузка всех кадров
    const images = await Promise.all(framesData.map((b64) => new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = rej;
      img.src = 'data:image/jpeg;base64,' + b64;
    })));
    const stream = canvas.captureStream(fps);
    const mimes = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    let mime = null;
    for (const m of mimes) if (MediaRecorder.isTypeSupported(m)) { mime = m; break; }
    if (!mime) return { err: 'no webm mimeType' };
    const chunks = [];
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.start(200);
    const frameMs = 1000 / fps;
    for (let i = 0; i < images.length; i++) {
      const t0 = performance.now();
      ctx.drawImage(images[i], 0, 0, canvas.width, canvas.height);
      const wait = frameMs - (performance.now() - t0);
      if (wait > 0) await new Promise(r => setTimeout(r, wait));
    }
    await new Promise(r => setTimeout(r, 400));
    await new Promise(r => { rec.addEventListener('stop', r, { once: true }); rec.stop(); });
    const blob = new Blob(chunks, { type: 'video/webm' });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    }
    return { b64: btoa(bin), bytes: bytes.length, mime, chunks: chunks.length };
  }, { framesData, fps });
  if (out.err) throw new Error(out.err);
  writeFileSync(outFile, Buffer.from(out.b64, 'base64'));
  console.log(`[encode] ${outFile} (${(out.bytes / 1024 / 1024).toFixed(2)} MB, ${out.chunks} chunks, ${out.mime})`);
  await page.close();
}

try {
  const which = process.argv[2] ?? 'all';
  for (const scene of SCENES) {
    if (which !== 'all' && which !== scene.key) continue;
    console.log(`\n=== SCENE ${scene.key} → ${scene.name}`);
    const framesData = await captureFrames(scene);
    await encodeWebm(framesData, scene.encodeFps, path.join('screenshots', scene.name));
  }
  console.log('\n[record] DONE');
} catch (e) {
  console.error('[record] FATAL:', e?.stack ?? e);
  process.exitCode = 1;
} finally {
  try { await browser.close(); } catch {}
  vite.kill('SIGTERM');
}
