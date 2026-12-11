/**
 * Сборка финального ролика из кадров screenshots/tmp/film3/*.jpg
 *
 * Почему так:
 *   • Один MediaRecorder на весь ролик — webm-контейнер остаётся валидным
 *     (склейка нескольких записей даёт файл без длительности, который нельзя
 *     перематывать).
 *   • Куски видео уходят на диск сразу через __writeChunk: держать 15 с
 *     1080p в памяти страницы — гарантированный крах рендерера.
 *   • Кодируем в ОТДЕЛЬНОМ браузере: рядом с живым WebGL-контекстом
 *     (SwiftShader) VP9-кодер валит страницу.
 *
 * Источник снят с dt=1/30 (450 кадров = 15 с съёмочного времени), поэтому
 * каждый кадр показываем дважды: 900 кадров по 1/60 = ровно 15 с.
 */
import { chromium } from 'playwright';
import { writeFileSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

const FRAME_DIR = path.join('screenshots', 'tmp', 'film3');
const PARTS_DIR = path.join('screenshots', 'tmp', 'film3-parts');
const OUT = path.join('screenshots', 'aska-film.webm');
const OUT_W = 1920;
const OUT_H = 1080;
const FPS = 60;
const REPEAT = 2;

rmSync(PARTS_DIR, { recursive: true, force: true });
mkdirSync(PARTS_DIR, { recursive: true });

const files = readdirSync(FRAME_DIR).filter((f) => f.endsWith('.jpg')).sort();
console.log(`[enc] кадров источника: ${files.length}`);

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage({ viewport: { width: 480, height: 270 } });

await page.exposeFunction('__nextFrame', (i) => {
  const f = files[i];
  return f ? readFileSync(path.join(FRAME_DIR, f)).toString('base64') : '';
});

let partNo = 0;
let totalBytes = 0;
// Куски пишем строго по порядку: цепочка промисов гарантирует, что FileReader
// не переставит соседние куски местами.
let chain = Promise.resolve();
await page.exposeFunction('__writeChunk', (b64) => {
  chain = chain.then(() => {
    const buf = Buffer.from(b64, 'base64');
    totalBytes += buf.length;
    writeFileSync(path.join(PARTS_DIR, `p${String(partNo++).padStart(5, '0')}.bin`), buf);
  });
  return chain;
});

// Отдельная пустая страница на локальном сервере нужна ради канваса
// (about:blank на некоторых сборках не отдаёт 60 fps-поток)
await page.goto('data:text/html,<html><body style="margin:0;background:#000"></body></html>');

const res = await page.evaluate(
  async ({ count, w, h, fps, repeat }) => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const stream = canvas.captureStream(fps);
    const mimes = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    let mime = null;
    for (const m of mimes) if (MediaRecorder.isTypeSupported(m)) {
      mime = m;
      break;
    }
    if (!mime) return { err: 'нет mimeType' };

    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 16_000_000 });
    rec.ondataavailable = (e) => {
      if (!e.data?.size) return;
      const fr = new FileReader();
      fr.onload = () => {
        void window.__writeChunk(String(fr.result).split(',')[1]);
      };
      fr.readAsDataURL(e.data);
    };
    rec.start(1000);

    const frameMs = 1000 / fps;
    const tStart = performance.now();
    let done = 0;
    for (let i = 0; i < count; i++) {
      const b64 = await window.__nextFrame(i);
      if (!b64) break;
      const img = await new Promise((res2, rej) => {
        const im = new Image();
        im.onload = () => res2(im);
        im.onerror = rej;
        im.src = 'data:image/jpeg;base64,' + b64;
      });
      for (let rep = 0; rep < repeat; rep++) {
        ctx.drawImage(img, 0, 0, w, h);
        const wait = (done + 1) * frameMs - (performance.now() - tStart);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        done++;
      }
    }
    await new Promise((r) => setTimeout(r, 1200));
    await new Promise((r) => {
      rec.addEventListener('stop', r, { once: true });
      rec.stop();
    });
    await new Promise((r) => setTimeout(r, 1500)); // FileReader успевает дочитать
    return { mime, frames: done };
  },
  { count: files.length, w: OUT_W, h: OUT_H, fps: FPS, repeat: REPEAT },
);

if (res.err) throw new Error(res.err);

const parts = readdirSync(PARTS_DIR).filter((f) => f.endsWith('.bin')).sort();
const bufs = parts.map((f) => readFileSync(path.join(PARTS_DIR, f)));
writeFileSync(OUT, Buffer.concat(bufs));
console.log(
  `[enc] ${OUT} · ${(totalBytes / 1024 / 1024).toFixed(2)} МБ · ${res.mime} · ${res.frames} кадров @ ${FPS} fps · кусков ${parts.length}`,
);

await browser.close();
