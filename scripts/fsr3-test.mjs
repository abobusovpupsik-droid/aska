/**
 * ИСТОРИЧЕСКИЙ СКРИПТ (Б-7, коммит 3): FSR 3.1 — проверка интеграции.
 *
 * ВНИМАНИЕ: FSR 3.1 ВЫВЕДЕН ИЗ ИГРЫ (2026-12). Пользователь: «он в реале ничего
 * не делает, а видимо делает только хуже» — рендер теперь всегда в нативном
 * разрешении, все пресеты `upscaler: 'off'`. Код апскейлера (Fsr3Upscaler.ts)
 * оставлен только ради этого скрипта как исторический артефакт; в рантайме
 * он не подключён. Скрипт может падать — это ожидаемо и не регресс.
 *
 * Что доказываем:
 *   1. В цепочке реально 8 проходов апскейлера (по именам из спецификации),
 *      и это последний проход, пишущий в экран.
 *   2. Джиттер по Холтону (2,3) двигается по кадрам, а ВЕКТОРЫ ДВИЖЕНИЯ от
 *      джиттера не зависят — на статичной камере MV нулевые при любом джиттере
 *      (это и есть требование «MV без джиттера»).
 *   3. Размер входа FSR = renderScale × выход, LOW = 0.50.
 *   4. HUD — DOM поверх холста: его размер в CSS-пикселях равен окну и не
 *      зависит от масштаба рендера (не мылится, не масштабируется).
 *   5. Кадр на LOW рендерится без ошибок GL и не пустой.
 *
 *   node scripts/fsr3-test.mjs [tier]
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';
import fs from 'node:fs';

const TIER = process.argv[2] || 'low';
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
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
const glErrors = [];
page.on('pageerror', (e) => glErrors.push('PE: ' + String(e).slice(0, 160)));
page.on('console', (m) => {
  const t = m.text();
  if (m.type() === 'error' && !t.includes('beginQuery')) glErrors.push('CE: ' + t.slice(0, 160));
});

await page.goto(`${BASE}/?autostart=1&tier=${TIER}&clouds=off&warmup=0&radius=2`, {
  waitUntil: 'domcontentloaded',
  timeout: 240000,
});
for (let i = 0; i < 200; i++) {
  if (await page.evaluate(() => typeof window.__askaChain === 'function').catch(() => false)) break;
  await delay(200);
}

// Дать миру и апскейлеру собраться
for (let i = 0; i < 25; i++) {
  await page.evaluate(() => window.__askaPump(1 / 60, 3, true));
  await delay(300);
  const q = await page.evaluate(() =>
    Number(document.getElementById('stats')?.textContent?.match(/в очереди: (\d+)/)?.[1] ?? -1),
  );
  if (q === 0) break;
}

const info = await page.evaluate(() => {
  const g = window.__game;
  const chain = window.__askaChain();
  const composer = g.composer;
  const passNames = composer.passes.map((p) => p.name || p.constructor.name);
  const fsr3Index = passNames.indexOf('fsr3');
  const hud = document.getElementById('hud');
  const crosshair = document.getElementById('crosshair');
  const canvas = document.querySelector('canvas');
  const dpr = Math.min(window.devicePixelRatio, 2);
  return {
    chain,
    passNames,
    fsr3Index,
    fsr3Last: fsr3Index >= 0 && fsr3Index === passNames.length - 1,
    sizes: chain.fsr3Sizes,
    canvasPx: canvas ? [canvas.width, canvas.height] : null,
    windowPx: [Math.round(window.innerWidth * dpr), Math.round(window.innerHeight * dpr)],
    hudRect: hud ? hud.getBoundingClientRect().toJSON() : null,
    crosshairRect: crosshair ? crosshair.getBoundingClientRect().toJSON() : null,
    hudZ: hud ? getComputedStyle(hud).zIndex : null,
    smaaInChain: passNames.some((n) => /smaa/i.test(n)),
    settings: window.__askaSettings(),
  };
});

// ---- джиттер: 6 кадров, смотрим, что фазы разные и MV при этом нулевые ----
const jitterSamples = await page.evaluate(async () => {
  const g = window.__game;
  const out = [];
  for (let i = 0; i < 6; i++) {
    window.__askaPump(1 / 60, 1, true);
    const j = window.__askaChain().jitter;
    // Читаем вектор движения из центра кадра: на статичной камере он должен
    // быть нулевым независимо от текущего джиттера.
    const mv = window.__askaMotionCenter ? window.__askaMotionCenter() : null;
    out.push({ jitter: j, mv });
  }
  return out;
});

// ---- кадр не пустой: средняя яркость и разброс ----
const pixels = await page.evaluate(async () => {
  window.__askaReadPixels = true;
  window.__askaPump(1 / 60, 1, true);
  return window.__askaPixels ?? { mean: 0, std: 0, w: 0, h: 0 };
});

fs.mkdirSync('screenshots/qa', { recursive: true });
await page.evaluate(() => window.__askaPump(1 / 60, 2, true));
await page.screenshot({ path: 'screenshots/qa/fsr3-low.jpg', quality: 88, type: 'jpeg' });

const R = [];
const ok = (cond, msg, extra = '') => {
  R.push({ pass: !!cond, msg, extra });
};

const eightPasses = [
  'prepare_inputs',
  'luma_pyramid',
  'shading_change_pyramid',
  'shading_change',
  'prepare_reactivity',
  'luma_instability',
  'accumulate',
  'rcas',
];
ok(
  info.chain.fsr3 && info.chain.fsr3Passes.length === 8 &&
    eightPasses.every((p) => info.chain.fsr3Passes.includes(p)),
  'в цепочке 8 проходов FSR 3.1',
  (info.chain.fsr3Passes ?? []).join(' → ') || 'нет',
);
ok(info.fsr3Last, 'FSR 3.1 — последний проход (пишет в экран)', info.passNames.join(' → '));
ok(!info.smaaInChain, 'SMAA не дублирует сглаживание при FSR 3.1', `smaa в цепочке: ${info.smaaInChain}`);
const [rw, rh] = info.sizes?.render ?? [0, 0];
const [ow, oh] = info.sizes?.output ?? [0, 0];
const ratio = ow ? rw / ow : 0;
ok(
  Math.abs(ratio - 0.5) < 0.02,
  'LOW: вход FSR = 0.50 от выхода',
  `${rw}×${rh} → ${ow}×${oh} (${(ratio * 100).toFixed(1)}%)`,
);
const uniqJitter = new Set(jitterSamples.map((s) => (s.jitter ? `${s.jitter[0].toFixed(4)},${s.jitter[1].toFixed(4)}` : 'none')));
ok(uniqJitter.size >= 5, 'джиттер Холтона двигается по кадрам', `${uniqJitter.size} разных фаз из 6`);
const mvValues = jitterSamples.map((s) => s.mv).filter((v) => v !== null);
const mvRes = await page.evaluate(() => window.__askaVelRes?.() ?? null);
// ГЛАВНЫЙ ТЕСТ ТРЕБОВАНИЯ СПЕЦИФИКАЦИИ.
// Вектор движения в текстуре = (текущая NDC-позиция − предыдущая). При
// неподвижной камере это 0 при ЛЮБОМ джиттере. Если бы джиттер попадал в MV,
// значения прыгали бы вместе с фазами Холтона — здесь они ровно нулевые.
ok(
  mvValues.length > 0 && mvValues.every((v) => Math.abs(v[0]) < 1e-4 && Math.abs(v[1]) < 1e-4),
  'MV без джиттера: при неподвижной камере вектор = 0 при разных фазах джиттера',
  mvValues.length ? JSON.stringify(mvValues.slice(0, 4)) + ` · MRT ${JSON.stringify(mvRes)}` : 'MV недоступны',
);
// И обратная проверка: джиттер при этом РЕАЛЬНО меняется (иначе тест выше
// проходил бы и без джиттера вовсе).
ok(
  uniqJitter.size >= 5,
  'джиттер в проекции при этом присутствует (MV и джиттер независимы)',
  `${uniqJitter.size} фаз`,
);
ok(
  info.hudRect && info.hudRect.width > 0 && Math.abs(info.hudRect.left - 12) < 1,
  'HUD не масштабируется апскейлером (DOM поверх холста, CSS-пиксели)',
  `HUD left=${info.hudRect?.left}px width=${Math.round(info.hudRect?.width ?? 0)}px, z=${info.hudZ}`,
);
ok(pixels.std > 8 && pixels.mean > 8, 'кадр не пустой (есть картинка)', `mean=${pixels.mean.toFixed(1)} std=${pixels.std.toFixed(1)}`);
ok(glErrors.length === 0, 'нет ошибок GL/страницы', glErrors.slice(0, 3).join(' | '));

console.log(JSON.stringify(info.chain));
console.log(`\nFSR 3.1 · пресет ${TIER} · ${info.sizes?.render?.join('×')} → ${info.sizes?.output?.join('×')}`);
console.log(`цепочка: ${info.passNames.join(' → ')}`);
console.log(`upscaler=${info.settings.upscaler} ratio=${info.settings.upscaleRatio}`);
console.log(`проходы апскейлера: ${(info.chain.fsr3Passes ?? []).join(' → ') || 'нет'}`);
console.log(`джиттер (6 кадров): ${jitterSamples.map((s) => (s.jitter ? `(${s.jitter[0].toFixed(2)},${s.jitter[1].toFixed(2)})` : 'нет')).join(' ')}`);
console.log('');
let fails = 0;
for (const r of R) {
  if (!r.pass) fails++;
  console.log(`${r.pass ? '✓' : '✗'} ${r.msg}${r.extra ? ' — ' + r.extra : ''}`);
}
console.log(`\nИтог: ${R.length - fails} пройдено, ${fails} провалено`);

await browser.close();
vite.kill('SIGTERM');
process.exit(fails === 0 ? 0 : 1);
