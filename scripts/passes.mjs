/**
 * ИНВЕНТАРЬ ЦЕПОЧКИ РЕНДЕРА (Б-6).
 *
 * Зачем отдельно от profile.mjs: SSGI-пресеты в SwiftShader падают по памяти
 * (софтверный рендер), а нам нужна переносимая правда — СКОЛЬКО РАБОТЫ
 * назначено кадру на каждом пресете, независимо от скорости конкретного GPU:
 *   • какие проходы включены и сколько полных отрисовок сцены каждый делает;
 *   • сколько полных проходов сцены за кадр (RenderPass + velocity + normal + refraction);
 *   • размер буфера сцены против размера холста (реальный ли FSR);
 *   • draw calls и треугольники (это одинаково на любом GPU).
 *
 * Рендер не выполняется вообще — только переключение пресетов и разбор
 * композера, поэтому браузер не падает.
 *
 *   node scripts/passes.mjs
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { writeFileSync, mkdirSync } from 'node:fs';
import net from 'node:net';

const OUT = 'screenshots/profile';
mkdirSync(OUT, { recursive: true });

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
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('PE:', String(e).slice(0, 300)));

const TIER = process.argv[2] || 'low';
await page.goto(`${BASE}/?autostart=1&drain&warmup=0&shadowmax=1024&tier=${TIER}`, {
  waitUntil: 'domcontentloaded',
  timeout: 240000,
});
for (let i = 0; i < 300; i++) {
  if (await page.evaluate(() => typeof window.__askaPump === 'function')) break;
  await delay(200);
}

// Мир без рендера: только стриминг чанков
for (let i = 0; i < 90; i++) {
  await page.evaluate(() => window.__askaPump?.(1 / 60, 4, false));
  await delay(300);
  const q = await page.evaluate(() => {
    const s = document.getElementById('stats')?.textContent ?? '';
    const m = s.match(/в очереди: (\d+)/);
    return m ? Number(m[1]) : -1;
  });
  if (q === 0) break;
}

const tiers = [TIER];
const out = {};

const safe = async (fn, args = [], fallback = '(упало)') => {
  try {
    return await page.evaluate(fn, ...args);
  } catch (e) {
    return `${fallback} ${String(e).slice(0, 80)}`;
  }
};

process.on('uncaughtException', (e) => {
  console.log('!! падение:', String(e).slice(0, 200));
  writeFileSync(`/tmp/passes-${TIER}.json`, JSON.stringify(out, null, 2));
  process.exit(1);
});

for (const tier of tiers) {
  const applied = await safe((t) => window.__askaSetTier?.(t), [tier]);
  console.log(`[${tier}] пресет применён`);
  // несколько кадров без рендера: применить настройки, пересобрать чанки
  await safe(() => window.__askaPump?.(1 / 60, 6, false));
  await delay(1200);
  console.log(`[${tier}] буферы перестроены`);

  const info = await safe(() => {
    const g = window.__game;
    const c = g?.composer;
    const passes = (c?.passes ?? []).map((p) => ({
      name: p.name,
      enabled: p.enabled,
      effects: (p.effects ?? []).map((e) => e.constructor.name).join('+') || null,
    }));
    return {
      settings: window.__askaSettings?.(),
      raster: window.__askaRaster?.(),
      passes,
      // Проходы, которые перерисовывают сцену целиком
      scenePasses: passes
        .filter((p) => p.enabled && /^(velocity|main|normal|EffectPass)$/i.test(p.name ?? ''))
        .map((p) => p.name),
      stats: g?.world?.stats ?? null,
      render: g?.renderer?.info?.render ?? null,
    };
  });
  out[tier] = info;
  if (typeof info === 'string') {
    console.log(`\n=== ${tier.toUpperCase()} === ${info}`);
    continue;
  }
  console.log(`\n=== ${tier.toUpperCase()} ===`);
  console.log('растр:', JSON.stringify(info.raster));
  console.log('настройки:', JSON.stringify(info.settings));
  console.log('сцена за кадр:', info.scenePasses.join(' + ') || '(напрямую)');
  for (const p of info.passes) console.log(`  ${p.enabled ? '✓' : '·'} ${p.name}${p.effects ? ` [${p.effects}]` : ''}`);
}

writeFileSync(`/tmp/passes-${TIER}.json`, JSON.stringify(out, null, 2));
console.log(`\nJSON: /tmp/passes-${TIER}.json`);

await browser.close();
vite.kill('SIGTERM');
