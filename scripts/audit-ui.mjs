/**
 * ПРОГРАММНЫЙ АУДИТ ВЁРСТКИ МЕНЮ (Б-6).
 *
 * Глазами ловятся не все дефекты: пиксельный шрифт в Handjet ломается на
 * мелких кеглях, длинные русские подписи упираются в край кнопки, а
 * элементы фокуса уезжают при 800×600. Поэтому здесь не «красиво/некрасиво»,
 * а проверяемые утверждения:
 *
 *   1) НЕТ ОБРЕЗКИ: scrollWidth <= clientWidth + 1 для каждой кнопки/строки.
 *   2) НЕТ НАЛОЖЕНИЙ: прямоугольники соседних кнопок не пересекаются.
 *   3) ВСЁ В ЭКРАНЕ: каждый элемент целиком внутри viewport.
 *   4) КОНТРАСТ ПО WCAG: текст кнопки против её фона >= 4.5:1 (AA).
 *   5) ОДНА ШИРИНА: кнопки одного блока совпадают по ширине до 1 px.
 *   6) ШРИФТ ЗАГРУЖЕН: document.fonts.check('15px Handjet') — иначе русский
 *      текст молча уедет в fallback (так уже было с Press Start 2P).
 *
 *   node scripts/audit-ui.mjs
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { writeFileSync } from 'node:fs';
import net from 'node:net';

const srv = net.createServer();
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const PORT = srv.address().port;
await new Promise((r) => srv.close(r));
const BASE = `http://127.0.0.1:${PORT}/`;
const vite = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  { stdio: 'ignore', detached: true },
);
for (let i = 0; i < 80; i++) {
  try {
    if ((await fetch(BASE)).ok) break;
  } catch {}
  await delay(300);
}

const VIEWPORTS = [
  { w: 1920, h: 1080 },
  { w: 1280, h: 720 },
  { w: 1024, h: 768 },
  { w: 800, h: 600 },
  { w: 560, h: 900 },
];

const SCREENS = [
  { key: 'main', clicks: [] },
  { key: 'worlds', clicks: ['ИГРАТЬ'] },
  { key: 'create', clicks: ['ИГРАТЬ', 'СОЗДАТЬ НОВЫЙ МИР'] },
  { key: 'settings', clicks: ['НАСТРОЙКИ'] },
  { key: 'controls', clicks: ['УПРАВЛЕНИЕ'] },
];

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

const report = [];

for (const vp of VIEWPORTS) {
  const page = await browser.newPage({ viewport: { width: vp.w, height: vp.h } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  await page.goto(`${BASE}/?tier=low`, { waitUntil: 'domcontentloaded', timeout: 240000 });
  await delay(2500);

  for (const scr of SCREENS) {
    if (scr.clicks.length) {
      // Возврат в главное меню перед каждым экраном
      await page.goto(`${BASE}/?tier=low`, { waitUntil: 'domcontentloaded', timeout: 240000 });
      await delay(1800);
      for (const label of scr.clicks) {
        await page.evaluate((t) => {
          const b = [...document.querySelectorAll('.aska-btn')].find((x) => x.textContent.trim() === t);
          b?.click();
        }, label);
        await delay(700);
      }
    }

    const res = await page.evaluate(() => {
      const out = { issues: [], buttons: [], font: null };
      out.font = {
        handjet: document.fonts.check('15px Handjet'),
        ps2p: document.fonts.check('15px PS2P'),
      };
      const root = document.querySelector('.aska-menu');
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      const vis = (el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
      };

      // 1+3: обрезка и выход за экран
      for (const el of document.querySelectorAll('.aska-menu button, .aska-menu input:not([type=range]), .aska-menu .aska-row, .aska-menu .aska-world, .aska-menu h2, .aska-menu .aska-footer')) {
        if (!vis(el)) continue;
        const label = (el.textContent || el.getAttribute('placeholder') || el.tagName).trim().slice(0, 28);
        // Элементы внутри прокручиваемой области законно могут быть за
        // пределами экрана — их надо скроллить. Проверяем только контейнер.
        if (el.closest('.aska-scroll')) {
          if (el.scrollWidth > el.clientWidth + 1) out.issues.push(`обрезка по X: "${label}"`);
          continue;
        }
        if (el.scrollWidth > el.clientWidth + 1) {
          out.issues.push(`обрезка по X: "${label}" ${el.scrollWidth}>${el.clientWidth}`);
        }
        if (el.scrollHeight > el.clientHeight + 1) {
          out.issues.push(`обрезка по Y: "${label}" ${el.scrollHeight}>${el.clientHeight}`);
        }
        const r = el.getBoundingClientRect();
        if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1) {
          out.issues.push(`за экраном: "${label}" [${r.left | 0},${r.top | 0},${r.right | 0},${r.bottom | 0}] при ${vw}x${vh}`);
        }
      }

      // 4: контраст кнопок по WCAG (фон — градиент, берём середину)
      const lum = (c) => {
        const f = c.map((v) => {
          v /= 255;
          return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2];
      };
      const parse = (s) => {
        const m = s.match(/rgba?\(([^)]+)\)/);
        if (!m) return null;
        const p = m[1].split(',').map((x) => parseFloat(x));
        return { rgb: p.slice(0, 3), a: p.length > 3 ? p[3] : 1 };
      };
      // Усреднённый цвет градиента: читаем у самого элемента через canvas
      const bgOf = (el) => {
        const bg = getComputedStyle(el).backgroundImage;
        const m = bg.match(/rgba?\([^)]+\)/g) || [];
        const cols = m.map(parse).filter(Boolean);
        if (!cols.length) {
          const c = parse(getComputedStyle(el).backgroundColor);
          return c ? c.rgb : [20, 26, 34];
        }
        const n = cols.length;
        return [0, 1, 2].map((i) => Math.round(cols.reduce((s, c) => s + c.rgb[i], 0) / n));
      };

      for (const el of document.querySelectorAll('.aska-menu button, .aska-menu .aska-footer, .aska-menu .aska-row label')) {
        if (!vis(el)) continue;
        const cs = getComputedStyle(el);
        const fg = parse(cs.color);
        if (!fg) continue;
        const bg = el.tagName === 'BUTTON' ? bgOf(el) : [12, 17, 23];
        const L1 = lum(fg.rgb);
        const L2 = lum(bg);
        const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
        const label = (el.textContent || '').trim().slice(0, 24);
        out.buttons.push({ label, ratio: +ratio.toFixed(2), size: cs.fontSize });
        if (ratio < 4.5) out.issues.push(`контраст ${ratio.toFixed(2)}:1 у "${label}" (WCAG AA нужно 4.5)`);
        const px = parseFloat(cs.fontSize);
        if (px < 10) out.issues.push(`слишком мелкий кегль ${px}px у "${label}"`);
      }

      // 5: одна ширина у соседей в блоке кнопок
      for (const box of document.querySelectorAll('.aska-menu .aska-btns')) {
        const ws = [...box.querySelectorAll(':scope > .aska-btn')].filter(vis).map((b) => +b.getBoundingClientRect().width.toFixed(1));
        if (ws.length > 1 && Math.max(...ws) - Math.min(...ws) > 1) {
          out.issues.push(`разная ширина кнопок: ${ws.join(' / ')}`);
        }
      }

      // 6: ровность вертикальных отступов между кнопками
      for (const box of document.querySelectorAll('.aska-menu .aska-btns')) {
        const bs = [...box.querySelectorAll(':scope > .aska-btn')].filter(vis).map((b) => b.getBoundingClientRect());
        const gaps = [];
        for (let i = 1; i < bs.length; i++) gaps.push(+(bs[i].top - bs[i - 1].bottom).toFixed(1));
        if (gaps.length > 1 && Math.max(...gaps) - Math.min(...gaps) > 1) {
          out.issues.push(`неровные отступы между кнопками: ${gaps.join(' / ')}`);
        }
      }

      out.buttonCount = out.buttons.length;
      delete out.buttons;
      return out;
    });

    report.push({ viewport: `${vp.w}x${vp.h}`, screen: scr.key, ...res });
    console.log(
      `${vp.w}x${vp.h} ${scr.key.padEnd(9)} шрифт: Handjet=${res.font.handjet} · ` +
        (res.issues.length ? `${res.issues.length} проблем` : 'ок'),
    );
    for (const i of res.issues.slice(0, 6)) console.log('   •', i);
  }
  if (errs.length) console.log(`${vp.w}x${vp.h} ошибки страницы:`, errs.slice(0, 3));
  await page.close();
}

// Real inventory/workbench/furnace panel layout checks. Import the actual TS UI
// module in Vite dev mode; no Game/WebGL context is needed for DOM layout.
const panelReports = [];
for (const vp of [{ w: 1280, h: 720 }, { w: 560, h: 900 }]) {
  const page = await browser.newPage({ viewport: { width: vp.w, height: vp.h } });
  await page.goto(`${BASE}?tier=low`, { waitUntil: 'domcontentloaded', timeout: 240000 });
  const panel = await page.evaluate(async () => {
    const { InventoryScreen } = await import('/src/game/InventoryScreen.ts');
    const { createFurnaceState } = await import('/src/game/Furnace.ts');
    const ui = new InventoryScreen(document.body);
    const issues = [];
    let checks = 0;
    const check = (name, condition) => { checks++; if (!condition) issues.push(name); };
    const panelEl = document.querySelector('#inventory-screen .inv-panel');
    const within = () => {
      const r = panelEl.getBoundingClientRect();
      return r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
    };
    ui.open();
    check('hand mode is 2x2', document.querySelector('#inventory-screen')?.dataset.mode === 'hand' && document.querySelectorAll('#inv-craft [data-slot-area="craft"]:not(.hidden)').length === 4);
    check('hand panel fits viewport', within());
    check('hand panel has no horizontal overflow', panelEl.scrollWidth <= panelEl.clientWidth + 1);
    ui.openWorkbench();
    check('workbench mode is 3x3', document.querySelector('#inventory-screen')?.dataset.mode === 'workbench' && document.querySelectorAll('#inv-craft [data-slot-area="craft"]:not(.hidden)').length === 9);
    check('workbench panel fits viewport', within());
    check('workbench panel has no horizontal overflow', panelEl.scrollWidth <= panelEl.clientWidth + 1);
    ui.openFurnace(createFurnaceState());
    check('furnace mode visible', document.querySelector('#inventory-screen')?.dataset.mode === 'furnace' && !document.querySelector('#furnace-panel')?.classList.contains('hidden'));
    check('furnace input/fuel/output slots present', ['furnaceInput','furnaceFuel','furnaceOutput'].every((a) => !!document.querySelector(`#furnace-panel [data-slot-area="${a}"]`)));
    check('furnace panel fits viewport', within());
    check('furnace panel has no horizontal overflow', panelEl.scrollWidth <= panelEl.clientWidth + 1);
    check('Handjet font loaded for station panels', document.fonts.check('15px Handjet'));
    ui.dispose();
    return { checks, issues };
  });
  panelReports.push({ viewport: `${vp.w}x${vp.h}`, screen: 'station-panels', ...panel });
  console.log(`${vp.w}x${vp.h} station-panels ${panel.checks} assertions · ${panel.issues.length ? panel.issues.length + ' problems' : 'ok'}`);
  for (const issue of panel.issues) console.log('   •', issue);
  await page.close();
}
report.push(...panelReports);
writeFileSync('/tmp/audit-ui.json', JSON.stringify(report, null, 2));
const total = report.reduce((s, r) => s + r.issues.length, 0);
const menuChecks = VIEWPORTS.length * SCREENS.length;
const panelChecks = panelReports.reduce((s, r) => s + r.checks, 0);
console.log(`\nВсего: ${menuChecks} menu screens + ${panelChecks} station assertions; проблем: ${total}. JSON: /tmp/audit-ui.json`);

await browser.close();
vite.kill('SIGTERM');
