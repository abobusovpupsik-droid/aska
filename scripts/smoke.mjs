/**
 * Runtime logic smoke (the visual/perf run is separate): verifies startup,
 * built-in self-tests, worker chunk generation and an empty chunk queue without
 * waiting for SwiftShader screenshots. Optional screenshot output is allowed
 * only under docs/qa/phase-5-3/ via SMOKE_SHOT.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';

const port = await new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.once('error', reject);
  srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
});
const base = `http://127.0.0.1:${port}/`;
const viteBin = path.join(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js');
const vite = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'], detached: true,
});
let browser;
const cleanup = async () => {
  await browser?.close().catch(() => {});
  try { process.kill(-vite.pid, 'SIGTERM'); } catch { vite.kill('SIGTERM'); }
};
try {
  let serving = false;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base)).ok) { serving = true; break; } } catch {}
    await delay(200);
  }
  if (!serving) throw new Error('Vite did not start');

  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  const errors = [];
  const logs = [];
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); const t = msg.text(); if (t.includes('OVERALL:')) logs.push(t); });
  page.on('pageerror', (err) => errors.push(err.stack ?? String(err)));
  await page.goto(`${base}?autostart=1&radius=1&ssgi=off&light=low&precip=0`, { waitUntil: 'domcontentloaded', timeout: 120_000 });

  const timeout = Number(process.env.SMOKE_LOGIC_TIMEOUT_MS) || 240_000;
  await page.waitForFunction(() => typeof window.__askaPump === 'function' && !!window.__game, { timeout });
  const start = Date.now();
  let state = null;
  while (Date.now() - start < timeout) {
    state = await page.evaluate(() => ({
      progress: window.__game?.streamingProgress ?? null,
      chunks: window.__game?.world?.stats?.chunks ?? 0,
      pump: typeof window.__askaPump,
    }));
    if (state.progress?.ready && state.progress.queue === 0 && state.chunks > 0) break;
    await delay(250);
  }
  const ready = state?.pump === 'function';
  const drained = !!state?.progress?.ready && state.progress.queue === 0 && state.chunks > 0;
  console.log('[SMOKE] runtime ready:', ready ? 'PASS' : 'FAIL');
  console.log('[SMOKE] chunks drained:', drained ? 'PASS' : 'FAIL', JSON.stringify(state));
  console.log('[SMOKE] built-in tests:', logs.length ? logs.join(' | ') : 'no OVERALL log observed');
  console.log('[SMOKE] browser errors:', errors.length ? errors.join('\n') : 'none');

  const failedSelfTest = logs.some((line) => /OVERALL:\s*FAIL/i.test(line));
  const inventoryEmpty = await page.evaluate(() => {
    const inv = window.__game?.inventoryScreen?.inventory;
    return !!inv && [...inv.hotbar, ...inv.main, ...inv.craft, ...inv.armor].every((slot) => slot === null);
  });
  await page.keyboard.press('h');
  const helpOpen = await page.locator('#help-panel').evaluate((el) => !el.classList.contains('hidden'));
  const helpExplainsStart = await page.locator('#help-panel').innerText().then((text) =>
    text.includes('Стартовый инвентарь пуст') && text.includes('1 бревно') && text.includes('верстак'));
  await page.keyboard.press('h');
  const helpClosed = await page.locator('#help-panel').evaluate((el) => el.classList.contains('hidden'));
  console.log('[SMOKE] starting inventory/hotbar empty:', inventoryEmpty ? 'PASS' : 'FAIL');
  console.log('[SMOKE] H tutorial/help, zero-item crafting progression:', helpOpen && helpClosed && helpExplainsStart ? 'PASS' : 'FAIL');
  if (process.env.SMOKE_SHOT) {
    const shotPath = path.resolve(process.env.SMOKE_SHOT);
    const allowedRoot = path.resolve('docs/qa/phase-5-3') + path.sep;
    if (!shotPath.startsWith(allowedRoot)) throw new Error('SMOKE_SHOT must be inside docs/qa/phase-5-3/');
    mkdirSync(path.dirname(shotPath), { recursive: true });
    await page.screenshot({ path: shotPath, timeout: 120_000 });
    console.log('[SMOKE] screenshot:', shotPath);
  }
  const pass = ready && drained && inventoryEmpty && helpOpen && helpClosed && helpExplainsStart && !errors.length && !failedSelfTest;
  console.log(`[SMOKE] RESULT: ${pass ? 'PASS' : 'FAIL'}`);
  await cleanup();
  process.exit(pass ? 0 : 1);
} catch (err) {
  console.error('[SMOKE] RESULT: FAIL —', err?.stack ?? err);
  await cleanup();
  process.exit(1);
}
