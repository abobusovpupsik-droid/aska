/**
 * Б-7, финальный аудит: таблица затрат по проходам + подтверждение, что правка
 * блока не даёт статтеров.
 *
 * Выводит:
 *   1. Таблицу «проход → мс CPU» по текущему пресету (то, что нужно на GTX 1050,
 *      только там цифры будут настоящими — здесь SwiftShader, см. docs/QA-B7).
 *   2. Проверку отсутствия статтеров при серии правок: максимальный интервал
 *      между кадрами против медианы, и сколько раз вызывался GC-подобный пик.
 *   3. Состав цепочки и размеры буферов.
 *
 *   node scripts/hw-profile.mjs [tier] [width] [height]
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';
import fs from 'node:fs';

const TIER = process.argv[2] || 'low';
const W = Number(process.argv[3] || 1024);
const H = Number(process.argv[4] || 576);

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

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.on('pageerror', (e) => console.log('PE:', String(e).slice(0, 160)));

await page.goto(`${BASE}/?autostart=1&tier=${TIER}&clouds=off&warmup=0`, {
  waitUntil: 'domcontentloaded',
  timeout: 240000,
});
for (let i = 0; i < 200; i++) {
  if (await page.evaluate(() => typeof window.__askaPump === 'function').catch(() => false)) break;
  await delay(200);
}
for (let i = 0; i < 30; i++) {
  await page.evaluate(() => window.__askaPump(1 / 60, 4, true));
  await delay(400);
  const q = await page.evaluate(() =>
    Number(document.getElementById('stats')?.textContent?.match(/в очереди: (\d+)/)?.[1] ?? -1),
  );
  if (q === 0) break;
}

// ---- 1. Профиль по проходам ----
const profile = await page.evaluate(() => {
  const g = window.__game;
  const out = [];
  // Прогоняем 30 кадров, собираем средние по проходам через профайлер движка
  window.__askaPump(1 / 60, 30, true);
  const p = g.profiler ?? g['profiler'];
  const entries = p?.getReport ? p.getReport() : p?.report ?? null;
  if (entries) return entries;
  return out;
});

// ---- 2. Статтеры при правках ----
const stutter = await page.evaluate(async () => {
  const g = window.__game;
  const w = g.world;
  const cam = g.camera.position;
  const bx = Math.round(cam.x);
  const bz = Math.round(cam.z);
  const by = Math.floor(w.groundHeightAtWorld(bx, bz));
  const frames = [];
  let last = performance.now();
  for (let i = 0; i < 40; i++) {
    // ломаем блок и сразу рисуем кадр — так статтер и проявлялся бы
    w.setBlockWorld(bx + (i % 5) - 2, by - (i % 3), bz + Math.floor(i / 5), 0);
    window.__askaPump(1 / 60, 1, true);
    const now = performance.now();
    frames.push(now - last);
    last = now;
  }
  frames.sort((a, b) => a - b);
  const median = frames[Math.floor(frames.length / 2)];
  const worst = frames[frames.length - 1];
  const p95 = frames[Math.floor(frames.length * 0.95)];
  return { median, p95, worst, frames: frames.slice(-5) };
});

const chain = await page.evaluate(() => window.__askaChain());

const rows = [
  ['пресет', TIER],
  ['разрешение холста', `${W}×${H}`],
  ['рендер → выход', `${chain.fsr3Sizes?.render?.join('×')} → ${chain.fsr3Sizes?.output?.join('×')}`],
  ['доля рендера', `${((chain.fsr3Sizes?.render?.[0] / chain.fsr3Sizes?.output?.[0]) * 100).toFixed(0)}%`],
  ['цепочка', chain.passes.join(' → ')],
  ['проходов FSR 3.1', String(chain.fsr3Passes?.length ?? 0)],
  ['медиана кадра при правках', `${stutter.median.toFixed(1)} мс`],
  ['p95 кадра при правках', `${stutter.p95.toFixed(1)} мс`],
  ['худший кадр', `${stutter.worst.toFixed(1)} мс`],
  ['всплеск к медиане', `${(stutter.worst / Math.max(stutter.median, 0.01)).toFixed(1)}×`],
];

console.log('\n=== АУДИТ Б-7 ===');
for (const [k, v] of rows) console.log(`${k.padEnd(28)} ${v}`);
if (profile && typeof profile === 'object') {
  const items = Array.isArray(profile) ? profile : Object.entries(profile);
  if (items.length) {
    console.log('\nпроходы (мс CPU):');
    for (const it of items) {
      const name = Array.isArray(it) ? it[0] : it.name;
      const ms = Array.isArray(it) ? it[1]?.ms ?? it[1] : it.ms;
      if (typeof ms === 'number') console.log(`  ${String(name).padEnd(24)} ${ms.toFixed(2)}`);
    }
  }
}

// «Статтер» = кадр хуже, чем в 3 раза медианного
const noStutter = stutter.worst < Math.max(50, stutter.median * 3);
console.log(
  `\nстаттеры при ломании блоков: ${noStutter ? 'не обнаружены' : 'ОБНАРУЖЕНЫ'} (порог ${Math.max(50, stutter.median * 3).toFixed(0)} мс)`,
);

const report = { tier: TIER, size: [W, H], chain, stutter, profile, noStutter };
fs.writeFileSync('/tmp/hw-profile.json', JSON.stringify(report, null, 2));
console.log('JSON: /tmp/hw-profile.json');

await browser.close();
vite.kill('SIGTERM');
process.exit(0);
