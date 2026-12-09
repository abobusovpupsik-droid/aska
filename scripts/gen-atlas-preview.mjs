/**
 * Превью атласов без запуска игры: рисует albedo/normal/rough в PNG.
 * Нужен, чтобы оценивать текстуры глазами на итерациях (и в CI без GPU).
 *
 *   node scripts/gen-atlas-preview.mjs [zoom]
 *
 * Кладёт в screenshots/tmp/ (папка в .gitignore):
 *   atlas-albedo.png, atlas-normal.png, atlas-rough.png, atlas-tiles-x<zoom>.png
 * Плюс контактный лист всех тайлов в ряд — «сожми вдвое, узнаётся?»
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';

function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
  });
}

const zoom = Number(process.argv[2] ?? 8);
mkdirSync('screenshots/tmp', { recursive: true });

const PORT = await freePort();
const vite = spawn(
  process.execPath,
  [path.join(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  { stdio: ['ignore', 'pipe', 'pipe'], detached: true },
);
const t0 = Date.now();
while (Date.now() - t0 < 60000) {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) break; } catch { /* стартует */ }
  await new Promise((r) => setTimeout(r, 400));
}

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 400)));
await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded', timeout: 120000 });
await new Promise((r) => setTimeout(r, 3000));

const out = await page.evaluate(async (Z) => {
  const { buildAtlases } = await import('/src/world/atlasBuild.ts');
  const { ATLAS_SIZE, TILE, TILE_ORDER } = await import('/src/world/atlasLayout.ts');
  const px = buildAtlases();

  const toCanvas = (data) => {
    const c = document.createElement('canvas');
    c.width = ATLAS_SIZE; c.height = ATLAS_SIZE;
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), ATLAS_SIZE, ATLAS_SIZE), 0, 0);
    return c;
  };
  const scaled = (src, s) => {
    const c = document.createElement('canvas');
    c.width = src.width * s; c.height = src.height * s;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.drawImage(src, 0, 0, c.width, c.height);
    return c;
  };
  const grab = (c) => c.toDataURL('image/png').split(',')[1];

  const aC = toCanvas(px.albedo), nC = toCanvas(px.normal), rC = toCanvas(px.rough);

  // контактный лист: все тайлы в один ряд, с подписями-полосками снизу
  const cols = TILE_ORDER.length;
  const sheet = document.createElement('canvas');
  const cell = TILE * Z;
  sheet.width = cols * cell;
  sheet.height = cell + 18;
  const g = sheet.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.fillStyle = '#101014'; g.fillRect(0, 0, sheet.width, sheet.height);
  TILE_ORDER.forEach((name, i) => {
    // вырезаем тайл из атласа по раскладке
    const C = Math.floor(ATLAS_SIZE / (TILE + 2));
    const ox = (i % C) * (TILE + 2), oy = Math.floor(i / C) * (TILE + 2);
    g.drawImage(aC, ox, oy, TILE, TILE, i * cell, 0, cell, cell);
    g.fillStyle = '#c9c9d4';
    g.font = '10px monospace';
    g.fillText(name.slice(0, 10), i * cell + 2, cell + 13);
  });

  return {
    albedo: grab(scaled(aC, 2)),
    normal: grab(scaled(nC, 2)),
    rough: grab(scaled(rC, 2)),
    sheet: grab(sheet),
  };
}, zoom);

for (const [name, b64] of Object.entries(out)) {
  writeFileSync(`screenshots/tmp/atlas-${name}.png`, Buffer.from(b64, 'base64'));
  console.log('saved screenshots/tmp/atlas-' + name + '.png');
}
await browser.close();
process.exit(0);
