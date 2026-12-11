/**
 * ФИНАЛЬНЫЙ РОЛИК — батчевая запись кинематики без перезагрузок.
 *
 * Зачем отдельный скрипт:
 *   Раньше кадры снимались батчами по 180 с перезагрузкой страницы, и каждый
 *   батч начинался с «холодного» мира: тени, SSGI-история и PMREM появляются
 *   только на втором-третьем кадре, а ожидание стриминга (2–4 минуты) двигало
 *   кинематический таймлайн и уводило время суток в ночь. Теперь страница
 *   грузится ОДИН раз, ожидание идёт через __askaPump (таймлайн стоит), и вся
 *   смена кадров идёт подряд.
 *
 * Раскладка времени:
 *   кадров 900 × dt=1/60 → ровно 15.0 с экранного времени при 60 fps.
 *   dt=1/60 значит, что симуляция идёт в реальном времени — никаких «половин
 *   кадров» и рывков.
 *
 * Запуск: node scripts/record-film3.mjs capture [W] [H] [DT] [FROM] [TO]
 *         node scripts/record-film3.mjs encode [W] [H]
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';
import path from 'node:path';

const MODE = process.argv[2] ?? 'capture';
const W = Number(process.argv[3] ?? 640);
const H = Number(process.argv[4] ?? 360);
const DT = Number(process.argv[5] ?? 1 / 60);
const FROM = Number(process.argv[6] ?? 0);
const TO = Number(process.argv[7] ?? 900);
const OUT_W = 1920;
const OUT_H = 1080;
const FPS = 60;
const FRAME_DIR = path.join('screenshots', 'tmp', 'film3');
mkdirSync(FRAME_DIR, { recursive: true });

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}/`;
const vite = spawn(
  process.execPath,
  [path.join('node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  { cwd: process.cwd(), stdio: 'ignore', detached: true },
);
for (let i = 0; i < 80; i++) {
  try { const r = await fetch(BASE); if (r.ok) break; } catch {}
  await delay(300);
}

const browser = await chromium.launch({
  headless: true,
  args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});

async function capture() {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 240)));
  const t0 = Date.now();
  await page.goto(
    `${BASE}/?cinematic=1&record=1&drain&radius=1&warmup=0&pbr=2&clouds=high&framestart=${Math.round(FROM * DT * 60)}`,
    { waitUntil: 'domcontentloaded', timeout: 300000 },
  );

  // Ожидание мира: __askaPump крутит мир, но НЕ двигает кинематический таймлайн
  let ready = false;
  for (let i = 0; i < 9000; i++) {
    ready = await page.evaluate(() => {
      // n=1, render=false: тик гонит стриминг чанков и НЕ рисует кадр
      window.__askaPump?.(1 / 30, 1, false);
      const t = document.getElementById('stats')?.textContent ?? '';
      return /Чанков:\s*[1-9]/.test(t) && /в очереди:\s*0/.test(t);
    });
    if (ready) break;
    await delay(200);
  }
  if (!ready) throw new Error('мир не загрузился');
  console.log(`[cap] мир готов за ${((Date.now() - t0) / 1000).toFixed(0)} с`);
  await page.evaluate(() => document.getElementById('lock-overlay')?.classList.add('hidden'));
  // 1. Догружаем чанки вокруг текущей точки камеры — без рендера
  await page.evaluate(() => window.__askaPump?.(1 / 30, 250, false));
  // 2. Прогрев отрисовки: теневые карты, SSGI-история, PMREM появляются только
  //    на первом-втором нарисованном кадре
  await page.evaluate(() => window.__askaPump?.(1 / 60, 4, true));
  console.log('[cap] прогрев отрисовки готов');

  const t1 = Date.now();
  let lastT = t1;
  for (let i = FROM; i < TO; i++) {
    // Возобновляемость: уже снятые кадры не перерисовываем, но часы мира
    // всё равно прокручиваем — иначе съёмка продолжится не с того кадра
    if (existsSync(path.join(FRAME_DIR, `f${String(i).padStart(5, '0')}.jpg`))) {
      await page.evaluate((dt) => window.__askaSimOnly?.(dt), DT);
      continue;
    }
    const url = await page.evaluate((dt) => {
      window.__askaRecordStep(dt);
      return document.querySelector('canvas').toDataURL('image/jpeg', 0.95);
    }, DT);
    writeFileSync(path.join(FRAME_DIR, `f${String(i).padStart(5, '0')}.jpg`), Buffer.from(url.split(',')[1], 'base64'));
    const n = i - FROM + 1;
    if (n <= 3 || n % 10 === 0) {
      const per = (Date.now() - t1) / 1000 / n;
      console.log(`[cap] ${i + 1}/${TO} · ${per.toFixed(2)} с/кадр · осталось ~${((TO - i - 1) * per / 60).toFixed(0)} мин`);
      lastT = Date.now();
    }
  }
  console.log(`[cap] готово за ${((Date.now() - t1) / 60000).toFixed(1)} мин`);
  await page.close();
}

async function encode() {
  const files = readdirSync(FRAME_DIR).filter((f) => f.endsWith('.jpg')).sort();
  console.log(`[enc] кадров: ${files.length}`);
  const OUT = path.join('screenshots', 'aska-film.webm');
  const partsDir = path.join(FRAME_DIR, '..', 'film3-parts');
  mkdirSync(partsDir, { recursive: true });
  // Кодируем в ОТДЕЛЬНОМ браузере: если на странице уже живёт WebGL-контекст
  // (SwiftShader), VP9-кодер валит рендерер («Target crashed»). Проверено.
  const encBrowser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
  const page = await encBrowser.newPage({ viewport: { width: 480, height: 270 } });
  await page.exposeFunction('__nextFrame', (i) => {
    const f = files[i];
    return f ? readFileSync(path.join(FRAME_DIR, f)).toString('base64') : '';
  });
  // Куски видео отдаём на диск по мере поступления: держать в памяти
  // 15 секунд 1080p (десятки мегабайт base64) — верный OOM рендерера.
  let partNo = 0;
  await page.exposeFunction('__writeChunk', async (b64) => {
    writeFileSync(path.join(partsDir, `p${String(partNo++).padStart(5, '0')}.bin`), Buffer.from(b64, 'base64'));
  });
  await page.goto('about:blank');

  // Кодируем кусками по 90 кадров источника (180 кадров 60 fps). Внутри куска —
  // свой MediaRecorder, и данные СРАЗУ уходят на диск через __writeChunk:
  // держать 900 кадров 1080p в памяти страницы — гарантированный крах
  // рендерера (проверено, «Target crashed»).
  const SLICE = 90;
  const res = { mime: null, frames: 0, slices: 0 };
  for (let off = 0; off < files.length; off += SLICE) {
    const n = Math.min(SLICE, files.length - off);
    const part = await page.evaluate(async ({ off, n, w, h, fps }) => {
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      const stream = canvas.captureStream(fps);
      const mimes = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
      let mime = null;
      for (const m of mimes) if (MediaRecorder.isTypeSupported(m)) { mime = m; break; }
      if (!mime) return { err: 'нет mimeType' };
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 16_000_000 });
      // Каждый кусок уходит на диск сразу — в памяти страницы ничего не копится
      rec.ondataavailable = (e) => {
        if (!e.data?.size) return;
        const fr = new FileReader();
        fr.onload = () => { window.__writeChunk(String(fr.result).split(',')[1]); };
        fr.readAsDataURL(e.data);
      };
      rec.start(500);
      const frameMs = 1000 / fps;
      const tStart = performance.now();
      let done = 0;
      const REPEAT = 2; // источник 30 fps → ролик 60 fps, длительность сохраняется
      for (let i = 0; i < n; i++) {
        const b64 = await window.__nextFrame(off + i);
        if (!b64) break;
        const img = await new Promise((res2, rej) => {
          const im = new Image();
          im.onload = () => res2(im);
          im.onerror = rej;
          im.src = 'data:image/jpeg;base64,' + b64;
        });
        for (let rep = 0; rep < REPEAT; rep++) {
          ctx.drawImage(img, 0, 0, w, h);
          const wait = (done + 1) * frameMs - (performance.now() - tStart);
          if (wait > 0) await new Promise((r) => setTimeout(r, wait));
          done++;
        }
      }
      await new Promise((r) => setTimeout(r, 400));
      await new Promise((r) => { rec.addEventListener('stop', r, { once: true }); rec.stop(); });
      await new Promise((r) => setTimeout(r, 400)); // FileReader успевает дочитать
      return { mime, frames: done };
    }, { off, n, w: OUT_W, h: OUT_H, fps: FPS });
    if (part.err) { res.err = part.err; break; }
    res.mime = part.mime;
    res.frames += part.frames;
    res.slices++;
  }
  if (res.err) throw new Error(res.err);

  // Склеиваем куски: webm — потоковый контейнер, простые куски MediaRecorder
  // склеиваются конкатенацией кластеров от первого заголовка.
  const parts = readdirSync(partsDir).filter((f) => f.endsWith('.bin')).sort();
  const bufs = parts.map((f) => readFileSync(path.join(partsDir, f)));
  const total = bufs.reduce((a, b) => a + b.length, 0);
  writeFileSync(OUT, Buffer.concat(bufs));
  writeFileSync(OUT.replace('.webm', '-slices.txt'), parts.map((f) => `${f} ${bufs[parts.indexOf(f)].length}`).join('\n'));
  console.log(`[enc] ${OUT} · ${(total / 1024 / 1024).toFixed(2)} МБ · ${res.mime} · ${res.frames} кадров @ ${FPS} fps`);
  await encBrowser.close();
}

try {
  if (MODE === 'capture') await capture();
  if (MODE === 'encode') await encode();
  console.log('[film] ГОТОВО');
} catch (e) {
  console.error('[film] ОШИБКА:', e?.stack ?? e);
  process.exitCode = 1;
} finally {
  try { await browser.close(); } catch {}
  vite.kill('SIGTERM');
}
